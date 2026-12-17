/**
 * Expand `*` into columns `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` (`docs/specs/diagnostics/sql-intellisense.md` §12). Pure:
 * no `vscode` import. The code action provider in `providers.ts` maps the offsets to ranges.
 *
 * A `*` or `<qualifier>.*` item of a select list becomes the list of the columns it stands for. The action is offered
 * only when every column of the table references it reads is known, so that the new list returns the same columns.
 */
import { RESERVED } from '../formatter/keywords';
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
}

export interface StarExpansion {
  readonly title: string;
  readonly edits: readonly TextEditSpan[];
}

export const STAR_EXPANSION_TITLE = 'Expand * into columns';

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

  const edit = layout(text, all, code, { select, first, star }, columns, options);
  return { title: STAR_EXPANSION_TITLE, edits: [edit] };
}

/** The edit that puts `columns` in place of the item (§12.6). */
function layout(
  text: string,
  all: readonly Token[],
  code: readonly Token[],
  { select, first, star }: { select: number; first: number; star: number },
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
  const width = (s: string): number => s.replace(/\t/g, ' '.repeat(options.tabSize)).length;
  const fits = options.maxLineLength <= 0 || width(text.slice(lineStart, itemStart) + inline + text.slice(itemEnd, lineEnd)) <= options.maxLineLength;
  if (columns.length === 1 || (!options.oneItemPerLine && fits)) return { start: itemStart, end: itemEnd, newText: inline };

  const { eol } = options;
  // the column of `SELECT`, as white space
  const selectAt = code[select].start;
  const selectLine = text.lastIndexOf('\n', selectAt - 1) + 1;
  const lead = /^[ \t]*/.exec(text.slice(selectLine, selectAt))?.[0] ?? '';
  const selectColumn = lead + ' '.repeat(selectAt - selectLine - lead.length);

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
    column = selectColumn + options.indentUnit;
    leading = leadingFor(column);
    // the white space before the item goes, a comment before it stays
    const prev = all.filter((t) => t.end <= itemStart).pop();
    from = prev ? prev.end : itemStart;
  }
  const body = options.commaPosition === 'leading' ? columns.join(eol + leading) : columns.join(`,${eol}${column}`);
  let newText = (opens ? '' : eol + column) + body;
  let to = itemEnd;
  // a clause on the same line moves to its own line at the column of `SELECT`
  const next = all.find((t) => t.start >= itemEnd);
  if (next && !isComment(next) && ![',', ')', ';'].includes(next.text) && !/\n/.test(text.slice(itemEnd, next.start))) {
    to = next.start;
    newText += eol + selectColumn;
  }
  return { start: from, end: to, newText };
}
