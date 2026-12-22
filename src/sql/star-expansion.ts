/**
 * Expand `*` into columns `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` (`docs/specs/diagnostics/sql-intellisense.md` §12). Pure:
 * no `vscode` import. The code action provider in `providers.ts` maps the offsets to ranges.
 *
 * A `*` or `<qualifier>.*` item of a select list becomes the list of the columns it stands for. The action is offered
 * only when every column of the table references it reads is known, so that the new list returns the same columns.
 */
import { WRAP_BINARY } from '../formatter/formatter';
import { NON_VALUE, RESERVED } from '../formatter/keywords';
import type { EmbeddedQueryLayout, ResolvedFormatterOptions } from '../formatter/options';
import { tokenize, type Token } from '../formatter/tokenizer';
import { readSelect } from '../analyzer/query-shape';
import { sourcesNamed } from '../analyzer/query-columns';
import { normalizeNamePart, type SchemaIndex } from '../analyzer/schema-index';
import { isName, up } from '../analyzer/schema-tokens';
import type { TextEditSpan } from '../analyzer/types';
import { columnPlaceAt, visibleSources, type VisibleSource } from './column-scope';
import { tableVariablesOf } from './workspace-intellisense';

export interface StarExpansionOptions {
  /** One indent level of the SQL formatter: a tab or `indentWidth` spaces. */
  readonly indentUnit: string;
  /** The width of a tab, for `maxLineLength`. */
  readonly tabSize: number;
  /** The document's line break. */
  readonly eol: string;
  /** `hanasql.format.spaceAfterComma`. */
  readonly spaceAfterComma: boolean;
  /** `hanasql.format.commaPosition`. */
  readonly commaPosition: 'trailing' | 'leading';
  /** `hanasql.format.oneItemPerLine` holds `select`. */
  readonly oneItemPerLine: boolean;
  /** `hanasql.format.maxLineLength`; `0`: no limit. */
  readonly maxLineLength: number;
  /** `hanasql.format.embeddedQueryLayout`. */
  readonly embeddedQueryLayout: EmbeddedQueryLayout;
}

/** The options of the action from the resolved formatter options and the editor's tab size (§12.6). */
export function starExpansionOptions(o: ResolvedFormatterOptions, tabSize: number = o.indentWidth): StarExpansionOptions {
  return {
    indentUnit: o.useTabs ? '\t' : ' '.repeat(o.indentWidth),
    tabSize,
    eol: o.eol,
    spaceAfterComma: o.spaceAfterComma,
    commaPosition: o.commaPosition,
    oneItemPerLine: o.listCtx.has('select'),
    maxLineLength: o.maxLineLength,
    embeddedQueryLayout: o.embeddedQueryLayout,
  };
}

export interface StarExpansion {
  readonly title: string;
  readonly edits: readonly TextEditSpan[];
  /** The offset of the expanded `*`; for `Expand all * into columns`, of the first `*` of the list. */
  readonly star: number;
}

/** An action of `starExpansionActions`: the QuickFix of a diagnostic or the refactor at the cursor (§12.2). */
export interface StarExpansionAction extends StarExpansion {
  readonly kind: 'quickfix' | 'refactor';
  /** For a QuickFix: the index of its diagnostic in `diagnosed`. */
  readonly diagnostic?: number;
}

export const STAR_EXPANSION_TITLE = 'Expand * into columns';
export const STAR_EXPANSION_ALL_TITLE = 'Expand all * into columns';

const PLAIN = /^[A-Z_][A-Z0-9_#$]*$/;
const isComment = (t: Token): boolean => t.type === 'lineComment' || t.type === 'blockComment';
/** A name that may be written without quotes. */
const bare = (name: string): boolean => PLAIN.test(name) && !RESERVED.has(name);

/** The star item at the cursor or selection `[start, end)`: the index of its first token and of its `*`. */
function starAt(code: readonly Token[], start: number, end: number): { first: number; star: number } | null {
  for (let star = 0; star < code.length; star++) {
    if (code[star].text !== '*') continue;
    let first = star;
    while (code[first - 1]?.text === '.' && isName(code[first - 2])) first -= 2;
    if (code[first].start <= start && end <= code[star].end) return { first, star };
    if (code[first].start > end) break;
  }
  return null;
}

/** The `SELECT` whose select list may hold the token `k`: the nearest one before it on its parenthesis level. */
function selectBefore(code: readonly Token[], k: number): number {
  let depth = 0;
  for (let i = k - 1; i >= 0; i--) {
    const t = code[i].text;
    if (t === ')' || t === ']') depth++;
    else if (t === '(' || t === '[') {
      if (depth === 0) return -1;
      depth--;
    } else if (depth === 0) {
      if (t === ';') return -1;
      if (up(code[i]) === 'SELECT' && code[i - 1]?.text !== '.') return i;
    }
  }
  return -1;
}

/** The code tokens of the statement around `[first, last]` (§12.4). */
function statementOf(code: readonly Token[], first: number, last: number): readonly Token[] {
  let a = first;
  while (a > 0 && code[a - 1].text !== ';' && up(code[a - 1]) !== 'BEGIN') a--;
  let b = last;
  while (b < code.length && code[b].text !== ';') b++;
  return code.slice(a, b);
}

/** What a qualifier calls the token `t`, normalized: `:lt` reads as `LT`. */
function calledBy(t: Token): string | undefined {
  if (t.type === 'var') return normalizeNamePart(t.text.slice(1));
  return isName(t) ? normalizeNamePart(t.text) : undefined;
}

/** `true` when the statement writes `<name>.<column>` or `<name>.*`. */
function qualifies(stmt: readonly Token[], name: string): boolean {
  return stmt.some((t, i) => stmt[i + 1]?.text === '.' && (isName(stmt[i + 2]) || stmt[i + 2]?.text === '*') && calledBy(t) === name);
}

/** `true` when the statement has a quoted name that would be valid without quotes (§12.5). */
const quotesNames = (stmt: readonly Token[]): boolean => stmt.some((t) => t.type === 'qident' && bare(normalizeNamePart(t.text)));

/** The visible column names of a reference, or `null` when they are not all known or cannot be named (§12.3). */
function namesOf(source: VisibleSource): string[] | null {
  const result = source.result;
  if (!result || !result.complete || result.revisable) return null;
  const names = result.columns.filter((c) => !c.hidden).map((c) => c.name);
  if (names.length === 0 || names.includes('') || new Set(names).size !== names.length) return null;
  return names;
}

/** `Expand * into columns` for the cursor or selection `[start, end)` (§12.2), or `null`. */
export function expandStarRefactor(
  text: string,
  start: number,
  end: number,
  index: SchemaIndex,
  options: StarExpansionOptions
): StarExpansion | null {
  const all = tokenize(text, { collapseFormatOff: false });
  const code = all.filter((t) => !isComment(t));
  const at = starAt(code, start, end);
  if (!at) return null;
  const { first, star } = at;
  const select = selectBefore(code, first);
  if (select < 0) return null;
  const read = readSelect(code, select);
  const [listStart, listEnd] = read.list;
  if (first < listStart || star >= listEnd) return null;
  if (!read.value.items.some((item) => item.kind === 'star' && item.start === code[star].start)) return null;

  // the references of the query, with their columns (§12.3)
  const place = columnPlaceAt(code, first, false);
  if (!place) return null;
  const [scope] = visibleSources(place, index, tableVariablesOf(text, index, undefined), code[star].start);
  if (!scope || scope.length !== read.value.sources.length) return null;

  const stmt = statementOf(code, first, star);
  const quoteAll = quotesNames(stmt);
  const write = (name: string): string => (!quoteAll && bare(name) ? name : `"${name.replace(/"/g, '""')}"`);

  const columns: string[] = [];
  if (first < star) {
    // `<qualifier>.*` (§12.4)
    const qualifier = normalizeNamePart(code[star - 2].text);
    const named = sourcesNamed(scope.map((v) => v.source), qualifier);
    const source = named.length === 1 ? scope.find((v) => v.source === named[0]) : undefined;
    const names = source && namesOf(source);
    if (!names) return null;
    const prefix = code.slice(first, star).map((t) => t.text).join('');
    columns.push(...names.map((n) => prefix + write(n)));
  } else {
    if (scope.length === 0) return null;
    const called = scope.map((v) => v.source.name);
    const several = scope.length > 1;
    if (several && (called.some((n) => n === undefined) || new Set(called).size !== called.length)) return null;
    for (const source of scope) {
      const names = namesOf(source);
      if (!names) return null;
      const { name, written } = source.source;
      const qualified = several || (name !== undefined && qualifies(stmt, name));
      if (qualified && written === undefined) return null;
      const prefix = qualified ? `${written}.` : '';
      columns.push(...names.map((n) => prefix + write(n)));
    }
  }

  const edit = layout(text, all, code, { select, first, star, listEnd }, columns, options);
  return { title: STAR_EXPANSION_TITLE, edits: [edit], star: code[star].start };
}

/** The offset of the `SELECT` whose select list holds the `*` at `at`, or `-1`. */
function selectOfStar(text: string, at: number): number {
  const code = tokenize(text, { collapseFormatOff: false }).filter((t) => !isComment(t));
  const star = code.findIndex((t) => t.start === at && t.text === '*');
  if (star < 0) return -1;
  let first = star;
  while (code[first - 1]?.text === '.' && isName(code[first - 2])) first -= 2;
  const select = selectBefore(code, first);
  return select < 0 ? -1 : code[select].start;
}

/** The offsets of the `*` of every star item of the select list of the `SELECT` at offset `selectAt`. */
function starsOfSelect(text: string, selectAt: number): number[] {
  const code = tokenize(text, { collapseFormatOff: false }).filter((t) => !isComment(t));
  const select = code.findIndex((t) => t.start === selectAt && up(t) === 'SELECT');
  if (select < 0) return [];
  return readSelect(code, select).value.items.flatMap((item) => (item.kind === 'star' && item.start !== undefined ? [item.start] : []));
}

/**
 * `Expand all * into columns` for the select list that holds the `*` at offset `at` (§12.2), or `null` when the list
 * has fewer than two star items or one of them cannot be expanded. The items are expanded from left to right, each on
 * the text that the items before it give; the result is one edit.
 */
export function expandAllStarsRefactor(text: string, at: number, index: SchemaIndex, options: StarExpansionOptions): StarExpansion | null {
  const selectAt = selectOfStar(text, at);
  const stars = selectAt < 0 ? [] : starsOfSelect(text, selectAt);
  if (stars.length < 2 || !stars.includes(at)) return null;
  let out = text;
  for (let n = stars.length; n > 0; n--) {
    // an edit may lay out the rest of the list again, but never changes the text before the `SELECT`: the next star
    // item is the first one that is left
    const [next] = starsOfSelect(out, selectAt);
    if (next === undefined) return null;
    const one = expandStarRefactor(out, next, next + 1, index, options);
    if (!one || one.star !== next) return null;
    for (const e of [...one.edits].sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.newText + out.slice(e.end);
  }
  if (starsOfSelect(out, selectAt).length > 0) return null;
  let head = 0;
  while (head < text.length && head < out.length && text[head] === out[head]) head++;
  let tail = 0;
  while (tail < text.length - head && tail < out.length - head && text[text.length - 1 - tail] === out[out.length - 1 - tail]) tail++;
  return {
    title: STAR_EXPANSION_ALL_TITLE,
    edits: [{ start: head, end: text.length - tail, newText: out.slice(head, out.length - tail) }],
    star: stars[0],
  };
}

/**
 * The actions for the cursor or selection `[start, end)` (§12.2). For each range of `diagnosed` (the `HANA-PERF-004`
 * diagnostics of the request), a QuickFix: `Expand all * into columns` for its list when that list has several star
 * items that can all be expanded, otherwise `Expand * into columns` for the `*` its range ends with. Then the refactors
 * at the cursor, `Expand * into columns` and `Expand all * into columns`, without those whose edit a QuickFix makes.
 * `kinds`: the kinds the request accepts.
 */
export function starExpansionActions(
  text: string,
  start: number,
  end: number,
  diagnosed: readonly { readonly start: number; readonly end: number }[],
  kinds: { readonly quickfix: boolean; readonly refactor: boolean },
  index: SchemaIndex,
  options: StarExpansionOptions
): StarExpansionAction[] {
  const actions: StarExpansionAction[] = [];
  /** The `*` that a one-star QuickFix expands. */
  const fixedStars = new Set<number>();
  /** The first `*` of the lists that an all-star QuickFix expands. */
  const fixedLists = new Set<number>();
  if (kinds.quickfix) {
    diagnosed.forEach((d, diagnostic) => {
      const at = d.end - 1;
      // a range of an older analysis may no longer end at the `*`
      if (at < d.start || text[at] !== '*' || fixedStars.has(at)) return;
      const all = expandAllStarsRefactor(text, at, index, options);
      if (all) {
        if (fixedLists.has(all.star)) return;
        fixedLists.add(all.star);
        actions.push({ ...all, kind: 'quickfix', diagnostic });
        return;
      }
      const fix = expandStarRefactor(text, at, d.end, index, options);
      if (!fix || fix.star !== at) return;
      fixedStars.add(at);
      actions.push({ ...fix, kind: 'quickfix', diagnostic });
    });
  }
  if (kinds.refactor) {
    const refactor = expandStarRefactor(text, start, end, index, options);
    if (refactor) {
      if (!fixedStars.has(refactor.star)) actions.push({ ...refactor, kind: 'refactor' });
      const all = expandAllStarsRefactor(text, refactor.star, index, options);
      if (all && !fixedLists.has(all.star)) actions.push({ ...all, kind: 'refactor' });
    }
  }
  return actions;
}

/** Words after which a statement starts. */
const STATEMENT_FOLLOWS = /^(?:BEGIN|THEN|ELSE|DO|LOOP)$/;

/**
 * `true` when the `SELECT` at `select` is the query of `<target> =`, `<target> :=` or `RETURN`, as the formatter reads
 * an embedded query (`sql-formatting.md` §5.1): the statement before it is `RETURN`, or at most three tokens that end
 * with `=` or `:=`.
 */
function isEmbedded(code: readonly Token[], select: number): boolean {
  const starts = (i: number): boolean => i < 0 || code[i].text === ';' || STATEMENT_FOLLOWS.test(up(code[i]));
  if (up(code[select - 1]) === 'RETURN') return starts(select - 2);
  if (code[select - 1]?.text !== '=' && code[select - 1]?.text !== ':=') return false;
  // `lt =`, `:lt =`, `lt :=`; `:"lt" =` is three tokens
  return starts(select - 3) || starts(select - 4);
}

/** The edit that puts `columns` in place of the item (§12.6). */
function layout(
  text: string,
  all: readonly Token[],
  code: readonly Token[],
  { select, first, star, listEnd }: { select: number; first: number; star: number; listEnd: number },
  columns: readonly string[],
  options: StarExpansionOptions
): TextEditSpan {
  const itemStart = code[first].start;
  const itemEnd = code[star].end;
  const lineStart = text.lastIndexOf('\n', itemStart - 1) + 1;
  let lineEnd = text.indexOf('\n', itemEnd);
  if (lineEnd < 0) lineEnd = text.length;
  if (text[lineEnd - 1] === '\r') lineEnd--;
  const inline = columns.join(options.spaceAfterComma ? ', ' : ',');
  const fits = options.maxLineLength <= 0 || widthOf(text.slice(lineStart, itemStart) + inline + text.slice(itemEnd, lineEnd), options) <= options.maxLineLength;
  const inlineEdit = { start: itemStart, end: itemEnd, newText: inline };
  if (options.oneItemPerLine ? columns.length === 1 : fits) return inlineEdit;
  if (!options.oneItemPerLine) {
    const filled = fill(text, all, code, { select, first, star, listEnd }, inline, options);
    if (filled) return filled;
    if (columns.length === 1) return inlineEdit;
  }

  const { eol } = options;
  const base = clauseBase(text, code, select, listEnd, options);

  const before = text.slice(lineStart, itemStart);
  const opens = /^[ \t]*(?:,[ \t]*)?$/.test(before);
  let from = itemStart;
  let column: string;
  let leading: string;
  const leadingFor = (c: string): string => (c.endsWith('  ') ? `${c.slice(0, -2)}, ` : `${c}, `);
  if (opens) {
    column = before.replace(',', ' ');
    leading = before.includes(',') ? before : leadingFor(column);
  } else {
    column = base + options.indentUnit;
    leading = leadingFor(column);
    // the white space before the item goes, a comment before it stays
    const prev = all.filter((t) => t.end <= itemStart).pop();
    from = prev ? prev.end : itemStart;
  }
  const body = options.commaPosition === 'leading' ? columns.join(eol + leading) : columns.join(`,${eol}${column}`);
  let newText = (opens ? '' : eol + column) + body;
  let to = itemEnd;
  // a clause on the same line moves to its own line at the clause column
  const next = all.find((t) => t.start >= itemEnd);
  if (next && !isComment(next) && ![',', ')', ';'].includes(next.text) && !/\n/.test(text.slice(itemEnd, next.start))) {
    to = next.start;
    newText += eol + base;
  }
  return { start: from, end: to, newText };
}

/** The width of `s`, a tab counted as the editor's tab size. */
export const widthOf = (s: string, options: { readonly tabSize: number }): number => s.replace(/\t/g, ' '.repeat(options.tabSize)).length;

/** A token of the line that `fill` cuts: its text, a space before it, and its parenthesis depth. */
interface FillToken {
  readonly text: string;
  readonly space: boolean;
  readonly depth: number;
  /** Its break priority (`sql-formatting.md` §4.6): 1 after `,`, 2 before `AND` / `OR`, 3 before a binary operator. */
  readonly priority: number;
}

/** What the token does to the parenthesis depth. */
const parenthesis = (text: string): number => (text === '(' || text === '[' ? 1 : text === ')' || text === ']' ? -1 : 0);

/** Keeps `open`, an entry for each open parenthesis: `indent`, that of the line that holds it. */
function trackOpen(open: string[], text: string, indent: string): void {
  const change = parenthesis(text);
  if (change > 0) open.push(indent);
  else if (change < 0) open.pop();
}

/** `true` when an operator after `t` is binary, as the formatter reads it. */
function valueLike(t: Token | undefined): boolean {
  if (!t) return false;
  if (t.type === 'number' || t.type === 'string' || t.type === 'qident' || t.type === 'var' || t.type === 'sysvar' || t.type === 'param') return true;
  if (t.text === ')' || t.text === ']') return true;
  return t.type === 'word' && !NON_VALUE.has(up(t));
}

/**
 * The edit that lays out the select list in filled lines, as the formatter wraps a long line (§12.6,
 * `sql-formatting.md` §4.6): from the start of the line of the item to the end of the list, with the item replaced by
 * `inline` and the line breaks joined, cut where a token would pass `maxLineLength`. The lines before it stay: the
 * formatter fills a line from its start, so on code it laid out they come out the same. Before a `CASE`, which the
 * formatter may lay out in lines of its own, the part ends with the line of the item. `null` when the part holds a
 * comment.
 */
function fill(
  text: string,
  all: readonly Token[],
  code: readonly Token[],
  { select, first, star, listEnd }: { select: number; first: number; star: number; listEnd: number },
  inline: string,
  options: StarExpansionOptions
): TextEditSpan | null {
  const itemStart = code[first].start;
  const itemEnd = code[star].end;
  const selectLine = lineOf(text, code[select].start);
  const lineStart = lineOf(text, itemStart);
  /** The item is on the line of `SELECT`, not on a continuation line. */
  const onSelectLine = lineStart === selectLine;
  const rest = code.slice(star + 1, listEnd);
  let listStop = code[listEnd - 1].end;
  if (rest.some((t) => t.type === 'word' && up(t) === 'CASE')) {
    const lineBreak = text.indexOf('\n', itemEnd);
    const lineEnd = lineBreak < 0 ? text.length : lineBreak;
    listStop = Math.max(itemEnd, ...rest.filter((t) => t.start < lineEnd).map((t) => t.end));
  }
  if (all.some((t) => isComment(t) && t.end > lineStart && t.start < listStop)) return null;
  const lead = /^[ \t]*/.exec(text.slice(lineStart))?.[0] ?? '';

  // the tokens of the part, the columns in place of the item
  const inserted = tokenize(inline, { collapseFormatOff: false });
  const pieces: { readonly token: Token; readonly space: boolean }[] = [];
  /** The white space between two tokens of the line: a line break after `,` becomes the space of `spaceAfterComma`. */
  const spaceBetween = (prev: Token, gap: string): boolean => gap !== '' && !(gap.includes('\n') && prev.text === ',' && !options.spaceAfterComma);
  let prev: Token | undefined;
  let prevEnd = lineStart;
  const add = (token: Token, gap: string): void => {
    pieces.push({ token, space: prev !== undefined && spaceBetween(prev, gap) });
    prev = token;
  };
  for (const t of code) {
    if (t.end <= lineStart || t.start >= listStop) continue;
    if (t.start === itemStart) {
      inserted.forEach((c, i) => add(c, i === 0 ? text.slice(prevEnd, itemStart) : inline.slice(inserted[i - 1].end, c.start)));
      prevEnd = itemEnd;
      continue;
    }
    if (t.start > itemStart && t.end <= itemEnd) continue;
    add(t, text.slice(prevEnd, t.start));
    prevEnd = t.end;
  }
  // The line that the formatter wraps starts at `SELECT`, or at the last line before the item that starts with the `END`
  // of a `CASE` or a `)`; `base` is what its continuation lines are relative to.
  const clauseColumn = clauseBase(text, code, select, listEnd, options);
  let wrapped = code[select].end;
  let base = clauseColumn;
  for (const t of code) {
    if (t.start < wrapped || t.start >= itemStart || !(t.text === ')' || (t.type === 'word' && up(t) === 'END')) || !startsLine(text, t.start)) continue;
    wrapped = t.start;
    base = columnOf(text, t.start);
  }
  const wrappedLine = lineOf(text, wrapped);
  // the parentheses open at the start of the part, each as the indent of the line that holds it
  const openBefore: string[] = [];
  let depth = 0;
  for (const t of code) {
    if (t.start < wrapped || t.end > lineStart) continue;
    depth += parenthesis(t.text);
    const line = lineOf(text, t.start);
    trackOpen(openBefore, t.text, line === wrappedLine ? base : (/^[ \t]*/.exec(text.slice(line))?.[0] ?? ''));
  }
  const tokens: FillToken[] = [];
  let from = 0;
  if (onSelectLine) {
    // the text up to `SELECT` is one token, so that it stays as it is, and no break goes before it
    const selectAt = pieces.findIndex((p) => p.token.start === code[select].start && p.token.text === code[select].text);
    if (selectAt < 0) return null;
    tokens.push({ text: text.slice(lineStart + lead.length, code[select].end), space: false, depth: 0, priority: 0 });
    from = selectAt + 1;
  }
  /** The open `BETWEEN`s per depth: their `AND` is no break point. */
  const between = new Map<number, number>();
  for (let j = from; j < pieces.length; j++) {
    const { token: t, space } = pieces[j];
    const before = pieces[j - 1]?.token;
    const word = t.type === 'word' ? up(t) : '';
    let priority = 0;
    if (word === 'AND' && (between.get(depth) ?? 0) > 0) between.set(depth, (between.get(depth) ?? 0) - 1);
    else if (!before || t.text === ')' || t.text === ';') priority = 0;
    else if (before.text === ',') priority = 1;
    else if (word === 'AND' || word === 'OR') priority = 2;
    else if (t.type === 'op' && WRAP_BINARY.has(t.text) && valueLike(before)) priority = 3;
    if (word === 'BETWEEN') between.set(depth, (between.get(depth) ?? 0) + 1);
    tokens.push({ text: t.text, space, depth, priority });
    depth += parenthesis(t.text);
  }

  // cut greedily, as the formatter does
  const max = options.maxLineLength;
  /** The indent of each line. What is nested on the line of `SELECT` is relative to `base`. */
  const indents: string[] = [lineStart === wrappedLine ? base : lead];
  /** The indent of a line that starts at token `next`, after the lines so far (`sql-formatting.md` §4.6). */
  const indentAt = (next: number): string => {
    const open = [...openBefore];
    let s = 0;
    for (let j = 0; j < next; j++) {
      if (starts[s + 1] === j) s++;
      trackOpen(open, tokens[j].text, indents[s]);
    }
    const byDepth = base + options.indentUnit.repeat(1 + open.length);
    const inside = (open[open.length - 1] ?? base) + options.indentUnit;
    return inside.length > byDepth.length ? inside : byDepth;
  };
  const w = (j: number, starts: boolean): number => (starts ? 0 : tokens[j].space ? 1 : 0) + tokens[j].text.length;
  const starts: number[] = [0];
  let segStart = 0;
  let segW = widthOf(lead, options);
  for (let j = 0; j < tokens.length; j++) {
    for (;;) {
      const width = w(j, j === segStart);
      if (segW + width <= max || j === segStart) {
        segW += width;
        break;
      }
      let best = -1;
      for (let c = segStart + 1; c <= j; c++) {
        const t = tokens[c];
        if (!t.priority) continue;
        const b = tokens[best];
        if (best < 0 || t.depth < b.depth || (t.depth === b.depth && t.priority <= b.priority)) best = c;
      }
      if (best < 0) {
        segW += width;
        break;
      }
      const indent = indentAt(best);
      starts.push(best);
      indents.push(indent);
      segStart = best;
      segW = widthOf(indent, options);
      for (let m = segStart; m < j; m++) segW += w(m, m === segStart);
    }
  }
  starts.push(tokens.length);
  const lines: string[] = [];
  for (let s = 0; s + 1 < starts.length; s++) {
    let line = s === 0 ? lead : indents[s];
    for (let j = starts[s]; j < starts[s + 1]; j++) line += (j === starts[s] ? '' : tokens[j].space ? ' ' : '') + tokens[j].text;
    lines.push(line.replace(/\s+$/, ''));
  }
  let newText = lines.join(options.eol);
  let to = listStop;
  // a clause on the same line moves to its own line at the clause column
  const next = all.find((t) => t.start >= listStop);
  if (next && !isComment(next) && ![',', ')', ';'].includes(next.text) && !/\n/.test(text.slice(listStop, next.start))) {
    to = next.start;
    newText += options.eol + clauseColumn;
  }
  return trimmed(text, { start: lineStart, end: to, newText });
}

/** `edit` without the text at its start and end that it leaves as it is. */
function trimmed(text: string, edit: TextEditSpan): TextEditSpan {
  let { start, end, newText } = edit;
  while (start < end && newText.length > 0 && text[start] === newText[0]) {
    start++;
    newText = newText.slice(1);
  }
  while (end > start && newText.length > 0 && text[end - 1] === newText[newText.length - 1]) {
    end--;
    newText = newText.slice(0, -1);
  }
  return { start, end, newText };
}

/** The offset where the line of `offset` starts. */
const lineOf = (text: string, offset: number): number => text.lastIndexOf('\n', offset - 1) + 1;
/** `true` when only white space stands before `offset` on its line. */
const startsLine = (text: string, offset: number): boolean => /^[ \t]*$/.test(text.slice(lineOf(text, offset), offset));
/** The column of `offset` as white space: the indent of its line, then a space for every other character. */
function columnOf(text: string, offset: number): string {
  const line = lineOf(text, offset);
  const lead = /^[ \t]*/.exec(text.slice(line, offset))?.[0] ?? '';
  return lead + ' '.repeat(offset - line - lead.length);
}

/**
 * The column of the clauses of the query of the `SELECT` at `select`, as white space (§12.6): where the formatter puts
 * `FROM`, `WHERE` and the set operators, one indent unit before the items of a broken select list.
 */
function clauseBase(text: string, code: readonly Token[], select: number, listEnd: number, options: StarExpansionOptions): string {
  const selectAt = code[select].start;
  if (startsLine(text, selectAt)) return columnOf(text, selectAt);
  // the query is laid out already: the clause after the list starts its line
  const clause = code[listEnd];
  if (clause && clause.text !== ')' && clause.text !== ';' && startsLine(text, clause.start)) return columnOf(text, clause.start);
  const indent = /^[ \t]*/.exec(text.slice(lineOf(text, selectAt)))?.[0] ?? '';
  if (isEmbedded(code, select)) {
    // `aligned` falls back to `hanging` with tabs and past half of the line length (`sql-formatting.md` §5.1)
    const at = selectAt - lineOf(text, selectAt);
    const aligned =
      options.embeddedQueryLayout === 'aligned' && options.indentUnit !== '\t' && !(options.maxLineLength > 0 && at > Math.floor(options.maxLineLength / 2));
    return aligned ? columnOf(text, selectAt) : indent + options.indentUnit;
  }
  // a subquery in parentheses is one level deeper than its line
  return code[select - 1]?.text === '(' ? indent + options.indentUnit : indent;
}
