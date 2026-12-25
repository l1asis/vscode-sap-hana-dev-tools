/**
 * The block that `END`, `ELSE`, `ELSEIF`, `WHEN` and `THEN` belong to, for their hover cards: `IF :lv_count > 0`, line 12
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`. The statement walker recovers from a missing `END` by a guess, so a statement with a
 * block out of balance has no answer at all.
 *
 * Spec: `docs/specs/diagnostics/sql-intellisense.md` §2.12. Pure, no `vscode` import.
 */
import { up } from '../analyzer/schema-tokens';
import { isGeneratedRowEnd, isIdentityCaseAt } from '../analyzer/sql-lexical';
import { sqlFunctionBlocks, startsHandlerAction, type StatementBlock } from '../analyzer/sql-statements';
import type { Token } from '../formatter/tokenizer';
import { nameEnd } from './keyword-forms';
import { readStructure, type SqlStructure } from './sql-structure';

type Tokens = readonly Token[];

/** The words with an answer; a kind of block (`IF`) only as the second word of its `END`. */
const WORD = /(?:END|ELSE|ELSEIF|THEN|WHEN|IF|WHILE|FOR|LOOP|CASE)(?![A-Za-z0-9_$#])/iy;
const NEXT_ROUTINE = /^[ \t]*(?:CREATE|ALTER|DROP)\s+(?:OR\s+REPLACE\s+)?(?:PROCEDURE|FUNCTION)\b/im;
const MAX_START = 80;

/** A `CASE` expression or `CASE JOIN`: its `WHEN`, `THEN` and `ELSE` words and its `END`. */
interface CaseExpression {
  readonly start: number;
  readonly end: number;
  readonly words: readonly number[];
}

/** The source of the tokens `[a, b)` without comments, on one line, cut to {@link MAX_START} characters. */
function source(code: Tokens, a: number, b: number): string {
  // `l:BEGIN` and `l :BEGIN` as `l: BEGIN`
  const label = code[a + 1]?.text === ':' && code[a + 2]?.type === 'word';
  const spaced = (k: number): boolean => (label && k <= a + 2 ? k === a + 2 : code[k].start > code[k - 1].end);
  let out = code[a].text;
  for (let k = a + 1; k < b && out.length <= MAX_START; k++) out += (spaced(k) ? ' ' : '') + code[k].text;
  out = out.replace(/\s+/g, ' ');
  return out.length > MAX_START ? `${out.slice(0, MAX_START - 1)}…` : out;
}

/** `text` as inline code; a backtick in it needs a longer delimiter. */
const inlineCode = (text: string): string => (text.includes('`') ? `\`\` ${text.replace(/`{2,}/g, '`')} \`\`` : `\`${text}\``);

/**
 * The `CASE` expressions, and the tokens out of balance: a block or `CASE` without its `END`, an `END` that closes
 * nothing, and a branch after `ELSE`.
 */
function pairWords({ code, blocks, parts, foreign }: SqlStructure, text: string): { readonly cases: readonly CaseExpression[]; readonly unbalanced: readonly number[] } {
  type Kind = 'block' | 'case' | 'paren';
  const cases: CaseExpression[] = [];
  const unbalanced = blocks.filter((b) => !b.closed).map((b) => b.start);
  // a body in R or GraphScript without its `END` runs into the routine after it
  for (const f of foreign) if (NEXT_ROUTINE.test(text.slice(f.start, f.end))) unbalanced.push(code.findIndex((t) => t.start >= f.end));
  const closed = blocks.filter((b) => b.closed);
  const starts = new Set(closed.map((b) => b.start));
  const ends = new Set(closed.map((b) => b.end));
  const statements = new Set(blocks.map((b) => b.start));
  const stack: { readonly start: number; readonly kind: Kind; readonly words: number[] }[] = [];
  const top = (): Kind | undefined => stack[stack.length - 1]?.kind;
  const open = (start: number, kind: Kind): number => stack.push({ start, kind, words: [] });
  /** Closes the innermost entry of `kind` at `k`; the entries inside it have no end. */
  const close = (kind: Kind, k: number): void => {
    while (stack.length > 0) {
      const { start, kind: found, words } = stack.pop()!;
      if (found === kind) {
        if (kind === 'case') cases.push({ start, end: k, words });
        return;
      }
      unbalanced.push(start);
    }
    unbalanced.push(k);
  };
  code.forEach((t, k) => {
    const w = code[k - 1]?.text === '.' ? '' : up(t);
    if (starts.has(k)) open(k, 'block');
    else if (ends.has(k)) close('block', k);
    else if (t.text === '(' || t.text === '[') open(k, 'paren');
    else if (t.text === ')' || t.text === ']') close('paren', k);
    else if (t.text === ';') while (top() === 'case') unbalanced.push(stack.pop()!.start);
    else if (w === 'CASE' && !statements.has(k) && !ends.has(k - 1) && !isIdentityCaseAt(code, k)) open(k, 'case');
    else if (w === 'END' && !isGeneratedRowEnd(code, k)) {
      if (top() === 'case') close('case', k);
      else unbalanced.push(k);
    } else if (top() === 'case' && /^(?:WHEN|THEN|ELSE)$/.test(w)) stack[stack.length - 1].words.push(k);
  });
  unbalanced.push(...stack.map((s) => s.start));

  for (const { words } of cases) unbalanced.push(...words.slice(0, -1).filter((k) => up(code[k]) === 'ELSE'));
  const complete = new Set<number>();
  for (const p of parts) {
    if (p.owner === undefined) continue;
    if (complete.has(p.owner)) unbalanced.push(p.start);
    if (p.keyword === 'ELSE') complete.add(p.owner);
  }
  return { cases, unbalanced };
}

/**
 * `true` when the top-level statement around the token `at` is out of balance. An `END` too many at the top level counts back
 * to the `CREATE`, `ALTER` or `DO` of the routine before it: the lost `BEGIN` may stand anywhere in between.
 */
function isUnbalanced({ code, blocks }: SqlStructure, unbalanced: readonly number[], at: number): boolean {
  if (unbalanced.length === 0) return false;
  const last = code.map((_, k) => k);
  for (const b of blocks) last[b.start] = Math.max(last[b.start], b.end);
  // the number of the top-level statement of each token
  const statement: number[] = [];
  let n = 0;
  for (let k = 0, inside = -1; k < code.length; k++) {
    inside = Math.max(inside, last[k]);
    statement.push(n);
    if (code[k].text === ';' && inside <= k) n++;
  }
  const routines = blocks.filter((b) => b.head < b.start && /^(?:CREATE|ALTER|DO)$/.test(up(code[b.head]))).map((b) => statement[b.head]);
  return unbalanced.some((k) => {
    const first = up(code[k]) === 'END' ? Math.max(0, ...routines.filter((r) => r <= statement[k])) : statement[k];
    return first <= statement[at] && statement[at] <= statement[k];
  });
}

/** The start of `block` as its card quotes it, as a range of tokens; `null` when its header is not complete. */
function startOf({ code, conditions, parts }: SqlStructure, { start, head }: StatementBlock): readonly [number, number] | null {
  const word = (k: number): string => up(code[k]);
  const header = (k: number, next: string): number | undefined => parts.find((p) => p.kind === 'header' && p.start === k && word(p.end) === next)?.end;
  let end: number | undefined;
  switch (word(start)) {
    case 'IF':
    case 'WHILE':
      end = conditions.find(([a]) => a === start + 1)?.[1];
      break;
    case 'FOR':
      end = header(start, 'DO');
      break;
    case 'CASE':
      end = word(start + 1) === 'WHEN' ? header(start + 2, 'THEN') : header(start + 1, 'WHEN');
      break;
    case 'LOOP':
      return [start, start + 1];
    default:
      return blockStart(code, start, head);
  }
  return end === undefined ? null : [start, end];
}

/** The start of the block at the `BEGIN` `begin`: its routine, handler or `SQL FUNCTION`, or the `BEGIN` with its label. */
function blockStart(code: Tokens, begin: number, head: number): readonly [number, number] {
  const word = (k: number): string => up(code[k]);
  if (head < begin) {
    let noun = head;
    while (noun < begin && !/^(?:PROCEDURE|FUNCTION|LIBRARY|TRIGGER)$/.test(word(noun))) noun++;
    // an anonymous block has none
    return [head, noun < begin - 1 && word(head) !== 'DO' ? nameEnd(code, noun + 1) + 1 : head + 1];
  }
  const query = sqlFunctionBlocks(code).byBegin.get(begin);
  if (query) return [query.header, query.header + 2];
  if (startsHandlerAction(code, begin)) {
    let k = begin - 1;
    while (k > 0 && word(k) !== 'DECLARE') k--;
    return [k, begin];
  }
  return [code[begin - 1]?.text === ':' && code[begin - 2]?.type === 'word' ? begin - 2 : begin, begin + 1];
}

/** The structure of `text`, with the `SQL FUNCTION` blocks in conditions, which the statement walker passes over. */
function readBlocks(text: string, languageId: string): SqlStructure {
  const doc = readStructure(text, languageId);
  const known = new Set(doc.blocks.map((b) => b.start));
  const embedded = [...sqlFunctionBlocks(doc.code).byBegin.values()].filter((b) => !known.has(b.begin));
  return { ...doc, blocks: [...doc.blocks, ...embedded.map(({ begin, end }) => ({ start: begin, end, closed: true, head: begin }))] };
}

/**
 * The line of the hover card that names the block of the word at `offset`, its first character: `Closes` for `END` and
 * the word after it, `Belongs to` for a branch. `null` for any other word, and where the block is not certain.
 */
export function blockLineAt(text: string, offset: number, languageId = 'hanasql'): string | null {
  WORD.lastIndex = offset;
  if (!WORD.test(text)) return null;
  const doc = readBlocks(text, languageId);
  const { code, blocks, parts, conditions } = doc;
  const k = code.findIndex((t) => t.start === offset);
  if (k < 0 || code[k].type !== 'word' || code[k - 1]?.text === '.') return null;

  const { cases, unbalanced } = pairWords(doc, text);
  const word = up(code[k]);
  // the branch of a statement whose `THEN` the word is, or that it starts
  const condition =
    word === 'THEN' ? (conditions.find(([, end]) => end === k) ?? parts.filter((p) => p.kind === 'header' && p.end === k).map((p) => [p.start])[0]) : undefined;
  const branch = word === 'THEN' ? condition && condition[0] - 1 : k;
  const owner = parts.find((p) => p.owner !== undefined && p.start === branch && p.owner !== k)?.owner;
  const closing = (b: StatementBlock): boolean => b.closed && (b.end === k || (b.end === k - 1 && up(code[b.start]) === word));
  const block = blocks.find((b) => (owner === undefined ? closing(b) : b.start === owner));

  let start: readonly [number, number] | null = null;
  if (block) {
    start = startOf(doc, block);
  } else {
    const found = cases.find((c) => c.end === k || c.words.includes(k));
    if (found && /^(?:WHEN THEN ?)+(?:ELSE)?$/.test(found.words.map((w) => up(code[w])).join(' '))) {
      start = [found.start, found.words[found.words[0] === found.start + 1 ? 1 : 0]];
    }
  }
  if (!start || isUnbalanced(doc, unbalanced, k)) return null;
  const line = text.slice(0, code[start[0]].start).split('\n').length;
  const closes = block ? owner === undefined : word === 'END';
  return `${closes ? 'Closes' : 'Belongs to'} ${inlineCode(source(code, ...start))}, line ${line}.`;
}
