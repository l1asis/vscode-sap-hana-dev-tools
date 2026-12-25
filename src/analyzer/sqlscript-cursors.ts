/**
 * The use of SQLScript cursors `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`. `HANA-LINT-425`: `OPEN`, `FETCH`, `CLOSE` or a `FOR` loop
 * over a name that is no cursor, a `FETCH` into another number of variables than the cursor's query has columns, and a
 * cursor that is declared for something else than a query.
 * `HANA-LINT-426`: `OPEN` of a cursor that is open on every path to it, `FETCH` from one that is open on none.
 *
 * Reads the steps that the SQLScript resolver notes for each routine body (`cursorFlows` of `sqlscript-symbols.ts`).
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §26, §27. Pure TypeScript, no `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import { RESERVED } from '../formatter/keywords';
import { tokensWithin } from '../formatter/token-search';
import { SQLSCRIPT_STATEMENT_STARTERS, SQL_STATEMENT_STARTERS } from './keyword-sets';
import { firstSelect } from './query-shape';
import { namesErrorCode } from './sqlscript-handlers';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import {
  normalizeSqlScriptName,
  sqlCodeTokens,
  symbolGuard,
  hasConditionalCompilation,
  type SqlScriptCursorFlow,
  type SqlScriptCursorUse,
  type SqlScriptOccurrence,
  type SqlScriptSpan,
  type SqlScriptSymbol,
  type SqlScriptSymbolTable,
} from './sqlscript-symbols';
import { closestSymbolFix } from './sqlscript-writes';
import { createSqlScriptTyper, type SqlScriptTyper } from './sqlscript-types';
import type { AnalyzerDiagnostic } from './types';

/** What is known of a cursor at a place of the body: the same on every path to it, or `UNKNOWN`. */
const CLOSED = 0;
const OPEN = 1;
const UNKNOWN = 2;

/** The states of the cursors of a body, by their index; `null` where no path leads. */
type States = Uint8Array | null;

/** An open block or handler. */
interface Frame {
  readonly block: 'root' | 'begin' | 'if' | 'loop' | 'while' | 'for' | 'handler';
  /** The states before it; for an `IF`, before the branch that comes next. */
  entry: States;
  /** The cursors that it opens or closes. */
  readonly changed: Uint8Array | undefined;
  /** `IF`: the states after the branches that are read. */
  after: States;
  /** `IF`: it has an `ELSE`. */
  last: boolean;
  /** The block declares an `EXIT` handler: an error leaves it from any of its statements. */
  exits: boolean;
  /** The block declares a `CONTINUE` handler: the statement after a failed one runs. */
  continues: boolean;
  /** The cursor that a `FOR` loop reads, or -1. */
  readonly cursor: number;
  /** A `BREAK` leaves the loop. */
  breaks: boolean;
}

const copy = (s: States): States => s && s.slice();

/** The states where two paths meet. */
function join(a: States, b: States): States {
  if (!a || !b) return a ?? b;
  return a.map((x, k) => (x === b[k] ? x : UNKNOWN));
}

/** `states` with the cursors `changed` unknown. */
function forget(states: States, changed: Uint8Array | undefined): States {
  return states && changed ? states.map((x, k) => (changed[k] ? UNKNOWN : x)) : copy(states);
}

/** The cursors that each block and handler of `flow` opens or closes, by the index of its step. */
function changedCursors({ steps }: SqlScriptCursorFlow, index: ReadonlyMap<SqlScriptSymbol, number>): ReadonlyMap<number, Uint8Array> {
  const changed = new Map<number, Uint8Array>();
  const open: number[] = [];
  const add = (at: number, k: number): void => {
    let set = changed.get(at);
    if (!set) changed.set(at, (set = new Uint8Array(index.size)));
    set[k] = 1;
  };
  steps.forEach((step, i) => {
    const use = step.kind === 'use' ? step.use : step.kind === 'block' ? step.cursor : undefined;
    const k = use?.symbol && use.verb !== 'FETCH' ? index.get(use.symbol) : undefined;
    // the loop over a cursor changes it for the blocks around it
    if (k !== undefined && open.length > 0) add(open[open.length - 1], k);
    if (step.kind === 'block' || step.kind === 'handler') open.push(i);
    else if (step.kind === 'end') {
      const inner = changed.get(open.pop() ?? -1);
      const outer = open[open.length - 1];
      if (inner && outer !== undefined) inner.forEach((x, n) => x && add(outer, n));
    }
  });
  return changed;
}

/** Follows the body `flow` and gives each `OPEN`, `FETCH` and `FOR` with the state of its cursor, when it is known. */
function followCursors(flow: SqlScriptCursorFlow, found: (use: SqlScriptCursorUse, open: boolean) => void): void {
  const index = new Map<SqlScriptSymbol, number>();
  for (const step of flow.steps) {
    const symbol = step.kind === 'use' ? step.use.symbol : step.kind === 'block' ? step.cursor?.symbol : undefined;
    if (symbol?.kind === 'cursor' && !index.has(symbol)) index.set(symbol, index.size);
  }
  if (index.size === 0) return;
  const changed = changedCursors(flow, index);
  const indexOf = (symbol: SqlScriptSymbol | undefined): number => (symbol && index.get(symbol)) ?? -1;

  let now: States = new Uint8Array(index.size);
  const frames: Frame[] = [];
  const push = (block: Frame['block'], i: number, cursor = -1): Frame => {
    const frame: Frame = { block, entry: copy(now), changed: changed.get(i), after: null, last: false, exits: false, continues: false, cursor, breaks: false };
    frames.push(frame);
    return frame;
  };
  const root = push('root', -1);
  /** The open blocks with a `CONTINUE` handler: in them, a statement that changes a cursor may have failed. */
  let continuing = 0;
  const set = (k: number, state: number): void => {
    if (now && k >= 0) now[k] = continuing > 0 ? UNKNOWN : state;
  };
  const report = (use: SqlScriptCursorUse, k: number): void => {
    if (now && k >= 0 && now[k] !== UNKNOWN) found(use, now[k] === OPEN);
  };

  flow.steps.forEach((step, i) => {
    const top = frames[frames.length - 1];
    switch (step.kind) {
      case 'declare':
        if (now && index.has(step.cursor)) now[indexOf(step.cursor)] = CLOSED;
        break;
      case 'attribute': {
        // `IF c::ISCLOSED THEN`: a branch may never run in the state that the paths to it give
        const k = indexOf(step.cursor);
        if (now && k >= 0 && (step.name === 'ISCLOSED' || now[k] === CLOSED)) now[k] = UNKNOWN;
        break;
      }
      case 'use': {
        const k = indexOf(step.use.symbol);
        if (step.use.verb !== 'CLOSE') report(step.use, k);
        if (step.use.verb !== 'FETCH') set(k, step.use.verb === 'OPEN' ? OPEN : CLOSED);
        // one finding for a missing `OPEN`, not one for each `FETCH`
        else if (now && k >= 0 && now[k] === CLOSED) now[k] = UNKNOWN;
        break;
      }
      case 'leave': {
        const loop = step.word === 'BREAK' ? frames.map((f) => /^(?:loop|while|for)$/.test(f.block)).lastIndexOf(true) : -1;
        if (now && loop >= 0) frames[loop].breaks = true;
        // a `CONTINUE` handler may catch what a `SIGNAL` raises
        if (continuing === 0 || !/^(?:RE)?SIGNAL$/.test(step.word)) now = null;
        break;
      }
      case 'branch':
        top.after = join(top.after, now);
        top.last = step.last;
        now = copy(top.entry);
        break;
      case 'then':
        // the branches after an `ELSEIF` come after its condition, too
        top.entry = copy(now);
        break;
      case 'block': {
        const k = indexOf(step.cursor?.symbol);
        if (step.cursor) report(step.cursor, k);
        const frame = push(step.block, i, k);
        if (step.block !== 'begin' && step.block !== 'if') now = forget(now, frame.changed);
        if (now && k >= 0 && !frame.changed?.[k]) now[k] = OPEN;
        break;
      }
      case 'handler': {
        if (step.continues) {
          if (!top.continues) continuing++;
          top.continues = true;
          now = forget(now, changed.get(i));
        } else {
          top.exits = true;
        }
        push('handler', i);
        now = new Uint8Array(index.size).fill(UNKNOWN);
        break;
      }
      case 'end': {
        const frame = frames.length > 1 ? frames.pop()! : root;
        if (frame.continues) continuing--;
        if (frame.block === 'handler') now = frame.entry;
        else if (frame.block === 'if' && !frame.exits) now = frame.last ? join(frame.after, now) : join(join(frame.after, now), frame.entry);
        else if (frame.block !== 'begin' || frame.exits) now = forget(frame.entry, frame.changed);
        if (frame.cursor >= 0) set(frame.cursor, frame.breaks || frame.changed?.[frame.cursor] ? UNKNOWN : CLOSED);
        break;
      }
    }
  });
}

/** `true` for a word that starts a statement of SQL or SQLScript that is no query. `VALUES` alone is in no guide. */
const startsOtherStatement = (word: string): boolean =>
  (SQL_STATEMENT_STARTERS.has(word) || SQLSCRIPT_STATEMENT_STARTERS.has(word)) && !/^(?:SELECT|WITH|VALUES)$/.test(word);

/** `true` when `code` is one name and nothing else: `t`, `:lt`, `"s"."t"`, `app.db::t`. */
function isNameAlone(code: readonly Token[]): boolean {
  if (code.length === 0 || (code.length === 1 && code[0].type === 'word' && RESERVED.has(code[0].text.toUpperCase()))) return false;
  let dot = true;
  for (const t of code) {
    if (t.text === '.') {
      if (dot) return false;
      dot = true;
    } else if (t.type === 'sysvar' ? dot : !dot || !/^(?:word|qident|var)$/.test(t.type)) {
      return false;
    } else {
      dot = false;
    }
  }
  return !dot;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

class CursorChecker {
  private readonly text: string;
  private readonly code: readonly Token[];
  private readonly certain: (symbol: SqlScriptSymbol) => boolean;
  private readonly targets = new Map<number, SqlScriptOccurrence>();
  private readonly columns = new Map<SqlScriptSymbol, number | undefined>();
  private typer: SqlScriptTyper | undefined;

  constructor(
    private readonly table: SqlScriptSymbolTable,
    private readonly out: AnalyzerDiagnostic[]
  ) {
    this.text = table.text;
    this.code = sqlCodeTokens(table);
    this.certain = symbolGuard(table);
    for (const o of table.occurrences) if (o.via === 'FETCH ... INTO') this.targets.set(o.tokenStart, o);
  }

  run(): void {
    this.declarations();
    for (const flow of this.table.cursorFlows) {
      if (hasConditionalCompilation(this.table, flow.routine)) continue;
      const unread = flow.sound ? this.unreadNames(flow) : undefined;
      const uses = flow.steps.flatMap((step) => (step.kind === 'use' ? step.use : step.kind === 'block' && step.cursor ? step.cursor : []));
      for (const use of uses) this.use(use, unread !== undefined && !unread.has(use.name));
      // after a wrong name, the state of the cursor that is meant is not known
      if (!unread || !uses.every((use) => use.symbol?.kind === 'cursor')) continue;
      followCursors(flow, (use, open) => {
        if (use.symbol && this.certain(use.symbol) && !unread.has(use.name)) this.state(flow, use, open);
      });
    }
  }

  private add(ruleId: string, severity: AnalyzerDiagnostic['severity'], { start, end }: SqlScriptSpan, message: string, fixes: AnalyzerDiagnostic['fixes'] = []): void {
    this.out.push({ ruleId, category: 'lint', severity, message, start, end, fixes });
  }

  /**
   * The names that the body uses or declares as a cursor in a statement that the resolver does not read as one: after a
   * missing `;`, the statement before holds it.
   */
  private unreadNames({ routine, steps }: SqlScriptCursorFlow): ReadonlySet<string> {
    const read = new Set<number>();
    for (const step of steps) {
      const use = step.kind === 'use' ? step.use : step.kind === 'block' ? step.cursor : step.kind === 'declare' ? step.cursor : undefined;
      if (use) read.add(use.start);
    }
    for (const s of this.table.symbols) if (s.kind === 'cursor') read.add(s.start);
    const names = new Set<string>();
    const code = tokensWithin(this.code, routine.start, routine.end);
    for (let k = 0; k + 1 < code.length; k++) {
      const name = code[k + 1];
      if (code[k].type !== 'word' || !/^(?:OPEN|FETCH|CLOSE|CURSOR)$/i.test(code[k].text)) continue;
      if ((name.type === 'word' || name.type === 'qident') && !read.has(name.start)) names.add(normalizeSqlScriptName(name));
    }
    return names;
  }

  // ---- HANA-LINT-425 (§26) -----------------------------------------------------------------------------------------

  /** The cursors that are declared for another statement than a query, or for a name. */
  private declarations(): void {
    for (const cursor of this.table.symbols) {
      const other = cursor.kind === 'cursor' ? this.otherThanQuery(cursor) : undefined;
      if (!other || hasConditionalCompilation(this.table, cursor.routine)) continue;
      const written = this.text.slice(other.start, other.end);
      const what = other.statement ? `${/^[aeiou]/i.test(written) ? 'an' : 'a'} ${written.toUpperCase()} statement` : `the name '${written}'`;
      this.add('HANA-LINT-425', 'error', other, `Cursor '${this.text.slice(cursor.start, cursor.end)}' needs a query after FOR, not ${what}.`);
    }
  }

  /** What stands after `FOR` instead of a query: the first word of another statement, or a name alone. */
  private otherThanQuery({ detail: { definition } }: SqlScriptSymbol): (SqlScriptSpan & { readonly statement: boolean }) | undefined {
    if (!definition) return undefined;
    const code = tokensWithin(this.code, definition.start, definition.end);
    let k = 0;
    while (code[k]?.text === '(') k++;
    const first = code[k];
    if (first?.type === 'word' && startsOtherStatement(first.text.toUpperCase()) && !/^[.(]$/.test(code[k + 1]?.text ?? '')) {
      return { start: first.start, end: first.end, statement: true };
    }
    return isNameAlone(code) ? { start: code[0].start, end: code[code.length - 1].end, statement: false } : undefined;
  }

  /** `declared`: a name that no symbol has is certain to have no declaration. */
  private use(use: SqlScriptCursorUse, declared: boolean): void {
    const { symbol } = use;
    const written = this.text.slice(use.start, use.end);
    if (!symbol) {
      if (!declared) return;
      const fix = closestSymbolFix(this.text, use, use.visible ?? []);
      this.add('HANA-LINT-425', 'error', use, `Cursor '${written}' is not declared: declare it with DECLARE CURSOR ${written} FOR <query>.`, fix);
    } else if (!this.certain(symbol)) {
      return;
    } else if (symbol.kind === 'cursor') {
      this.count(use, symbol, written);
    } else if (!this.isForeignCursor(symbol)) {
      this.add('HANA-LINT-425', 'error', use, `'${written}' is not a cursor: ${use.verb === 'FOR' ? 'FOR ... AS' : use.verb} needs a name that DECLARE CURSOR declares.`);
    }
  }

  /** `DECLARE <name> CURSOR FOR <query>`, the form of other databases: the resolver reads a variable. */
  private isForeignCursor({ detail: { type } }: SqlScriptSymbol): boolean {
    return !!type && /^CURSOR\b/i.test(this.text.slice(type.start, type.end));
  }

  /** The number of variables of a `FETCH`, when each one takes a single value. */
  private count({ into }: SqlScriptCursorUse, cursor: SqlScriptSymbol, written: string): void {
    if (!into || into.length === 0) return;
    const columns = this.columnCount(cursor);
    if (columns === undefined || columns === into.length || !into.every((t) => this.isSingleValue(t))) return;
    const extra = into.length > columns ? into[columns] : into[0];
    const span = { start: extra.start, end: into[into.length - 1].end };
    this.add('HANA-LINT-425', 'error', span, `Cursor '${written}' returns ${plural(columns, 'column')}, and this FETCH has ${plural(into.length, 'variable')}.`);
  }

  /** The number of columns of the cursor's query; `undefined` with a `*`, for one document, and without a query. */
  private columnCount(cursor: SqlScriptSymbol): number | undefined {
    const { definition } = cursor.detail;
    if (definition && !this.columns.has(cursor) && !this.otherThanQuery(cursor)) {
      const code = tokensWithin(this.code, definition.start, definition.end);
      const select = firstSelect(code, 0, code.length)?.value;
      const items = select?.document ? [] : (select?.items ?? []);
      this.columns.set(cursor, items.length > 0 && items.every((item) => item.kind === 'column') ? items.length : undefined);
    }
    return this.columns.get(cursor);
  }

  /** `true` for a scalar variable, a field of a row, and an element of an array: a row variable takes a whole row. */
  private isSingleValue({ start, end }: SqlScriptSpan): boolean {
    const target = this.targets.get(start);
    if (!target || !this.certain(target.symbol)) return false;
    this.typer ??= createSqlScriptTyper(this.table);
    const { kind } = this.typer.typeOfSymbol(target.symbol);
    const rest = this.text.slice(target.end, end).trim();
    if (rest === '') return kind === 'scalar';
    return kind === 'array' ? rest.startsWith('[') : kind === 'row' && rest.startsWith('.');
  }

  // ---- HANA-LINT-426 (§27) -----------------------------------------------------------------------------------------

  private state(flow: SqlScriptCursorFlow, use: SqlScriptCursorUse, open: boolean): void {
    if (open === (use.verb === 'FETCH') || namesErrorCode(this.code, flow.routine, open ? '1304' : '1354')) return;
    const name = this.text.slice(use.start, use.end);
    if (use.verb === 'FETCH') this.add('HANA-LINT-426', 'error', use, `Cursor '${name}' is not open at this FETCH: open it first with OPEN ${name}.`);
    else if (use.verb === 'OPEN') this.add('HANA-LINT-426', 'error', use, `Cursor '${name}' is already open at this OPEN: close it first with CLOSE ${name}.`);
    else this.add('HANA-LINT-426', 'warning', use, `Cursor '${name}' is already open, and this FOR loop opens it, too: remove the OPEN, or close the cursor first.`);
  }
}

/** Adds the `HANA-LINT-425` and `426` findings of `text` to `out` (type-rules.md §26, §27). */
export function checkCursors(text: string, out: AnalyzerDiagnostic[]): void {
  const table = sqlScriptSymbolsOf(text);
  if (table.symbols.some((s) => s.kind === 'cursor') || table.cursorFlows.length > 0) new CursorChecker(table, out).run();
}

/**
 * `findings` without those of `HANA-LINT-425` about the text after the `FOR` of a declaration in which `syntax` has an
 * error: the statement that is meant is not certain (type-rules.md §26.3).
 */
export function dropCursorsWithSyntaxErrors(text: string, findings: AnalyzerDiagnostic[], syntax: readonly AnalyzerDiagnostic[]): AnalyzerDiagnostic[] {
  if (!findings.some((d) => d.ruleId === 'HANA-LINT-425')) return findings;
  const broken = sqlScriptSymbolsOf(text).symbols.flatMap(({ kind, detail: { definition } }) =>
    kind === 'cursor' && definition && syntax.some((d) => d.severity === 'error' && d.start <= definition.end && d.end >= definition.start) ? definition : []
  );
  return findings.filter((d) => d.ruleId !== 'HANA-LINT-425' || !broken.some(({ start, end }) => d.start >= start && d.end <= end));
}
