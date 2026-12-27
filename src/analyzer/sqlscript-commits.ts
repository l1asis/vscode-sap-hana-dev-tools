/**
 * What the DML statements of a routine change, and the `COMMIT` that leaves the work of a procedure half done when a
 * later statement fails `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Spec: `docs/specs/diagnostics/performance-rules.md` `HANA-LINT-002` (missing handler) and `HANA-PERF-005`. Pure
 * TypeScript, no `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import { DML_KEYWORDS } from './keyword-sets';
import { isLabelAt, sqlFunctionBlocks } from './sql-statements';

const up = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');

/** What a DML statement changes: a database table, a local temporary table (`#t`) or a table variable (`:t`). */
export type DmlTarget = 'table' | 'temporary' | 'variable';

/** The target of the DML statement whose keyword is at `at`: `INSERT INTO`, `UPDATE [TOP <n>]`, `DELETE FROM`, ... */
export function dmlTarget(tokens: readonly Token[], at: number): DmlTarget {
  let k = at + 1;
  while (/^(?:INTO|FROM|HISTORY|TOP)$/.test(up(tokens[k])) || (tokens[k]?.type === 'number' && up(tokens[k - 1]) === 'TOP')) k++;
  const name = tokens[k]?.text ?? '';
  if (tokens[k]?.type === 'var') return 'variable';
  return /^"?#/.test(name) ? 'temporary' : 'table';
}

interface Block {
  readonly kind: 'begin' | 'autonomous' | 'if' | 'loop';
  readonly id: number;
  /** The branch of an `IF`: counts `ELSEIF` and `ELSE`. */
  branch: number;
}

/** A statement that the check reads, with the blocks around it. */
interface Step {
  readonly kind: 'change' | 'commit' | 'leave';
  readonly start: number;
  readonly end: number;
  readonly order: number;
  readonly path: readonly Readonly<Block>[];
}

/** `COMMIT` as a string of dynamic SQL. */
const DYNAMIC_COMMIT = /^'\s*COMMIT\b/i;

/** The changes of database tables, the commits and the exits of the body `[begin, end]`, without autonomous blocks. */
function stepsOf(code: readonly Token[], begin: number, end: number): Step[] {
  const steps: Step[] = [];
  const blocks: Block[] = [];
  let ids = 0;
  let paren = 0;
  let cases = 0;
  /** The token starts a statement. */
  let atStart = true;
  /** The first word of the statement. */
  let first = '';
  const push = (kind: Block['kind']): void => {
    blocks.push({ kind, id: ids++, branch: 0 });
  };
  const close = (kind: Block['kind'][]): void => {
    for (let k = blocks.length - 1; k >= 0; k--) {
      if (!kind.includes(blocks[k].kind)) continue;
      blocks.length = k;
      return;
    }
  };
  const add = (kind: Step['kind'], from: number, to: number): void => {
    if (blocks.some((b) => b.kind === 'autonomous')) return;
    steps.push({ kind, start: code[from].start, end: code[to].end, order: from, path: blocks.map((b) => ({ ...b })) });
  };

  const functions = sqlFunctionBlocks(code);
  for (let i = begin; i <= end && i < code.length; i++) {
    // The block of an `SQL FUNCTION` reads only, and its `RETURN` does not leave the routine
    i = functions.byBegin.get(i)?.end ?? i;
    if (functions.byEnd.has(i)) continue;
    const text = code[i].text;
    if (text === '(') paren++;
    else if (text === ')') paren = Math.max(0, paren - 1);
    if (paren > 0) {
      atStart = false;
      continue;
    }
    if (text === ';') {
      atStart = true;
      cases = 0;
      continue;
    }
    // `l: LOOP`: the statement starts after its label
    if (atStart && isLabelAt(code, i)) {
      i++;
      continue;
    }
    const w = up(code[i]);
    const next = up(code[i + 1]);
    const starts = atStart;
    atStart = false;
    if (starts) first = w;

    if (w === 'CASE') cases++;
    else if (w === 'END' && cases > 0) {
      cases--;
      if (next === 'CASE') i++;
    } else if (cases > 0) continue;
    else if (w === 'BEGIN') {
      push(next === 'AUTONOMOUS' ? 'autonomous' : 'begin');
      if (next === 'AUTONOMOUS' || next === 'SEQUENTIAL' || next === 'PARALLEL') i += 2;
      atStart = true;
    } else if (w === 'END') {
      if (next === 'IF') close(['if']);
      else if (next === 'FOR' || next === 'WHILE' || next === 'LOOP') close(['loop']);
      else close(['begin', 'autonomous']);
      if (/^(?:IF|FOR|WHILE|LOOP)$/.test(next)) i++;
    } else if (w === 'DO' || (w === 'LOOP' && starts)) {
      push('loop');
      atStart = true;
    } else if (starts && w === 'IF') push('if');
    else if (starts && (w === 'ELSE' || w === 'ELSEIF')) {
      const open = blocks[blocks.length - 1];
      if (open?.kind === 'if') open.branch++;
      atStart = w === 'ELSE';
    } else if (w === 'THEN' && (first === 'IF' || first === 'ELSEIF')) atStart = true;
    else if (!starts) continue;
    else if (DML_KEYWORDS.has(w)) {
      if (dmlTarget(code, i) === 'table') add('change', i, i);
    } else if (w === 'COMMIT') add('commit', i, i);
    else if (w === 'EXEC' || (w === 'EXECUTE' && next === 'IMMEDIATE')) {
      const sql = w === 'EXEC' ? i + 1 : i + 2;
      if (code[sql]?.type === 'string' && DYNAMIC_COMMIT.test(code[sql].text)) add('commit', i, sql);
    } else if (w === 'RETURN' || w === 'SIGNAL' || w === 'RESIGNAL') add('leave', i, i);
  }
  return steps;
}

/** `true` when every block around `outer` is around `inner` too, in the same branch. */
const encloses = (outer: Step, inner: Step): boolean =>
  outer.path.every((b, k) => inner.path[k]?.id === b.id && inner.path[k].branch === b.branch);

/** `true` when `b` may run after `a`: in a loop around both, or further down with no other branch or exit between. */
function mayFollow(a: Step, b: Step, steps: readonly Step[]): boolean {
  if (a.path.some((x) => x.kind === 'loop' && b.path.some((y) => y.id === x.id))) return true;
  if (a.order >= b.order) return false;
  if (a.path.some((x) => b.path.some((y) => y.id === x.id && y.branch !== x.branch))) return false;
  return !steps.some((s) => s.kind === 'leave' && s.order > a.order && s.order < b.order && encloses(s, a));
}

/**
 * The first `COMMIT` of the procedure body `[begin, end]` with a change of a database table before and after it, when the
 * procedure, whose declarations start at `scope`, declares no handler; `undefined` without one.
 */
export function unhandledCommit(code: readonly Token[], scope: number, begin: number, end: number): { readonly start: number; readonly end: number } | undefined {
  for (let i = scope; i <= end && i < code.length; i++) {
    if (up(code[i]) === 'HANDLER' && /^(?:EXIT|CONTINUE)$/.test(up(code[i - 1]))) return undefined;
  }
  const steps = stepsOf(code, begin, end);
  const changes = steps.filter((s) => s.kind === 'change');
  return steps.find((c) => c.kind === 'commit' && changes.some((d) => mayFollow(d, c, steps)) && changes.some((d) => mayFollow(c, d, steps)));
}
