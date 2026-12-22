/**
 * Where a line that is longer than `maxLineLength` breaks. Used by the formatter, and by the refactorings that fill
 * lines as the formatter does.
 *
 * Spec: `docs/specs/artifacts/sql-formatting.md` §4.6. Pure, no `vscode` import.
 */
import { KEEPS_NEXT } from './keywords';

/** The binary operators that a long line may break before. */
const WRAP_BINARY: ReadonlySet<string> = new Set(['||', '+', '-', '*', '/', '%']);

export interface WrapToken {
  readonly text: string;
  /** A space goes before the token when it does not start a line. */
  readonly space: boolean;
  /** An unquoted word in upper case that is no part of a qualified name, else `''`. */
  readonly word: string;
  /** The token owns the `(` after it: a word, a quoted name or a `:variable`. */
  readonly names: boolean;
  /** The word is a data type. */
  readonly type: boolean;
  /** An operator with an operand on both sides. */
  readonly binary: boolean;
  /** The `AND` of a `BETWEEN`. */
  readonly noBreak: boolean;
  /** `CASE`, `WHEN`, `THEN`, `ELSE` and `END`: the word is one of a `CASE` expression, not of a statement. */
  readonly caseExpr: boolean;
  /** No break goes next to a comment. It has a width only inside a line (`columnsUpTo`). */
  readonly comment: boolean;
}

export interface WrapLayout<Indent> {
  /** `maxLineLength`. */
  readonly max: number;
  /** The indent of the first line, and the column its text starts at. */
  readonly first: Indent;
  readonly firstColumn: number;
  /** No break goes before the tokens up to this index. */
  readonly fixed: number;
  /** The indent of a line that starts at token `next`, after the lines so far. */
  indentAt(next: number, starts: readonly number[], indents: readonly Indent[]): Indent;
  /** The column that text with this indent starts at. */
  columnOf(indent: Indent): number;
}

export interface WrappedLines<Indent> {
  /** The first token of each line. */
  readonly starts: readonly number[];
  readonly indents: readonly Indent[];
}

/** The priorities of the breaks. The one before the owner of a group counts only when it keeps the group whole. */
const COMMA = 1;
const BRANCH = 2;
const BRANCH_END = 3;
const LOGICAL = 4;
const OPERATOR = 5;
const OWNER = 6;

/** The parentheses and `CASE` expressions of a line. Indexes are those of the tokens; `-1` stands for none. */
class Groups {
  /** The number of parentheses and `CASE` expressions open before each token. */
  readonly depth: number[] = [];
  /** The innermost parenthesis open before each token. */
  readonly around: number[] = [];
  /** For each opening parenthesis, the one that closes it, and the other way round. */
  readonly close = new Map<number, number>();
  readonly open = new Map<number, number>();

  constructor(tokens: readonly WrapToken[]) {
    const open: number[] = [];
    let depth = 0; // below zero after a `)` or an `END` of an earlier line
    tokens.forEach(({ text, word, caseExpr }, j) => {
      this.depth.push(depth);
      this.around.push(open[open.length - 1] ?? -1);
      if (text === '(' || text === '[') {
        open.push(j);
        depth++;
      } else if (text === ')' || text === ']') {
        const from = open.pop();
        if (from !== undefined) {
          this.close.set(from, j);
          this.open.set(j, from);
        }
        depth--;
      } else if (caseExpr && word === 'CASE') depth++;
      else if (caseExpr && word === 'END') depth--;
    });
  }

  /** The parenthesis at `depth` that token `j` is inside of, or that it opens. */
  at(depth: number, j: number, text: string): number {
    let open = text === '(' || text === '[' ? j : this.around[j];
    while (open >= 0 && this.depth[open] > depth) open = this.around[open];
    return open >= 0 && this.depth[open] === depth ? open : -1;
  }
}

/** The first token of the phrase that owns the `(` at `open`, or `-1` when no break goes before it. */
function ownerStart(tokens: readonly WrapToken[], groups: Groups, open: number): number {
  if (!tokens[open - 1]?.names) return -1;
  let s = open - 1;
  while (s > 0) {
    const before = tokens[s - 1];
    if (before.comment) return -1;
    const attached = !tokens[s].space && !['(', '[', ','].includes(before.text) && !before.binary;
    if (!attached && !KEEPS_NEXT.has(before.word)) break;
    // over the arguments of a call that the name is a method of
    s = groups.open.get(s - 1) ?? s - 1;
  }
  if (s === 0 || tokens[s].noBreak || tokens[s].word === 'AND' || tokens[s].word === 'OR') return -1;
  const before = tokens[s - 1];
  return before.text === ',' || (before.binary && WRAP_BINARY.has(before.text)) ? -1 : s;
}

/** The priority of a break before `t`, a word of a `CASE` expression, or `0`: none. */
function casePriority(t: WrapToken, before: WrapToken): number {
  if (!t.caseExpr) return 0;
  // the first `WHEN` of a searched `CASE` stays on its line
  if (t.word === 'ELSE' || (t.word === 'WHEN' && !(before.caseExpr && before.word === 'CASE'))) return BRANCH;
  return t.word === 'THEN' || t.word === 'END' ? BRANCH_END : 0;
}

/**
 * The columns up to each token, on one line, and up to its end. A comment counts when code follows it. A trailing comment
 * does not, and neither does one over several lines.
 */
function columnsUpTo(tokens: readonly WrapToken[]): number[] {
  let codeEnd = tokens.length;
  while (codeEnd > 0 && tokens[codeEnd - 1].comment) codeEnd--;
  const upTo: number[] = [0];
  tokens.forEach((t, j) => {
    const counts = !t.comment || (j < codeEnd && !t.text.includes('\n'));
    upTo.push(upTo[j] + (counts ? t.text.length + (t.space && j > 0 ? 1 : 0) : 0));
  });
  return upTo;
}

/** The width of a line that is not cut. */
export function lineWidth(tokens: readonly WrapToken[]): number {
  return columnsUpTo(tokens)[tokens.length];
}

/** Cuts a line greedily: a token that would pass the limit ends the line at the best candidate before it. */
export function wrapLine<Indent>(tokens: readonly WrapToken[], layout: WrapLayout<Indent>): WrappedLines<Indent> {
  const { max } = layout;
  const starts: number[] = [0];
  const indents: Indent[] = [layout.first];
  const groups = new Groups(tokens);

  const upTo = columnsUpTo(tokens);
  /** The width of the tokens `from` to `to` (excluded) at the start of a line. */
  const widthOf = (from: number, to: number): number => upTo[to] - upTo[from] - (from > 0 && tokens[from].space && !tokens[from].comment ? 1 : 0);
  if (max <= 0 || layout.firstColumn + widthOf(0, tokens.length) <= max) return { starts, indents };

  /** The priority of each candidate; `0`: none. */
  const priority = tokens.map((t, j): number => {
    if (j === 0 || j <= layout.fixed) return 0;
    const before = tokens[j - 1];
    if (t.comment || before.comment || t.text === ')' || t.text === ';') return 0;
    if (before.text === ',') return COMMA;
    if ((t.word === 'AND' || t.word === 'OR') && !t.noBreak) return LOGICAL;
    return t.binary && WRAP_BINARY.has(t.text) ? OPERATOR : casePriority(t, before);
  });
  /** For the candidate before an owner, the `)` of its group. */
  const owned = new Map<number, number>();
  /** The first token of each type with arguments, by its `(`. */
  const types = new Map<number, number>();
  tokens.forEach((t, open) => {
    if (t.text !== '(') return;
    // `NEW ST_POINT(1, 2)` is a call
    if (tokens[open - 1]?.type && tokens[open - 2]?.word !== 'NEW') types.set(open, open - 1);
    const close = groups.close.get(open);
    if (close === undefined) return; // the group goes on in other lines
    const s = ownerStart(tokens, groups, open);
    if (s <= layout.fixed || priority[s] !== 0) return;
    priority[s] = OWNER;
    owned.set(s, close);
  });

  const columnAt = (j: number): number => layout.columnOf(layout.indentAt(j, starts, indents));

  /** A candidate inside the arguments of a type that fit on one line. */
  const splitsType = (c: number): boolean => {
    for (let open = groups.around[c]; open >= 0; open = groups.around[open]) {
      const from = types.get(open);
      const close = groups.close.get(open);
      if (from !== undefined && close !== undefined && columnAt(from) + widthOf(from, close + 1) <= max) return true;
    }
    return false;
  };

  /** Everything from `c` up to the next candidate after `last`, at `depth` or lower, fits on a continuation line. */
  const fitsUpTo = (c: number, last: number, depth: number): boolean => {
    if (widthOf(c, last + 1) > max) return false;
    const room = max - columnAt(c);
    let end = last + 1;
    while (end < tokens.length && (priority[end] === 0 || groups.depth[end] > depth) && widthOf(c, end) <= room) end++;
    return widthOf(c, end) <= room;
  };

  /** A break before the owner at `c` keeps its group whole, and the group that token `j` is in at the same depth. */
  const savesGroup = (c: number, j: number): boolean => {
    const depth = groups.depth[c];
    const around = groups.at(depth, j, tokens[j].text);
    const close = around < 0 ? j : groups.close.get(around);
    return close !== undefined && fitsUpTo(c, Math.max(j, close, owned.get(c)!), depth);
  };

  let start = 0;
  /** The best candidate for a line that token `j` does not fit on, or `-1`. */
  const bestBefore = (j: number): number => {
    let best = -1;
    let spare = -1; // an owner whose group is broken later, but whose line fits
    for (let c = j; c > start; c--) {
      const pr = priority[c];
      if (pr === 0) continue;
      const depth = groups.depth[c];
      const better = (than: number): boolean =>
        than < 0 || depth < groups.depth[than] || (depth === groups.depth[than] && pr < priority[than]);
      if (!better(best)) continue;
      if (pr < OWNER) {
        if (!splitsType(c)) best = c;
      } else if (savesGroup(c, j)) best = c;
      else if (better(spare) && fitsUpTo(c, j, Infinity)) spare = c;
    }
    return best >= 0 ? best : spare;
  };

  let column = layout.firstColumn;
  for (let j = 0; j < tokens.length; j++) {
    while (j > start && column + widthOf(start, j + 1) > max) {
      const next = bestBefore(j);
      if (next < 0) break;
      const indent = layout.indentAt(next, starts, indents);
      starts.push(next);
      indents.push(indent);
      start = next;
      column = layout.columnOf(indent);
    }
  }
  return { starts, indents };
}
