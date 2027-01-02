/**
 * Reads the shape of a SQL query from its tokens: the select items, the items of the `FROM` clauses and the `WITH`
 * queries (docs/specs/diagnostics/workspace-index.md §3.8). The workspace schema index reads the query of a view with
 * it, completion and hover the query around the cursor, which may be incomplete: a part that does not read is left out
 * or unknown. Pure TypeScript, no VS Code dependency.
 */
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { endsOperand, isClauseWordColumn } from './clause-columns';
import { SYS_FUNCTIONS } from './function-signatures';
import { HIERARCHY_CLAUSE_FUNCTIONS, NON_ALIAS, QUERY_CLAUSES, SELECT_STOP_CLAUSES, SET_OPERATORS } from './keyword-sets';
import type { QueryCte, QueryShape, QuerySource, SelectItem, SelectShape } from './query-columns';
import { normalizeNamePart, quoteNamePart } from './schema-index';
import { closeOf, findTop, isName, readName, splitTop, tokText, up } from './schema-tokens';
import { tokenRange } from './sql-lexical';

/** A part of a query with the index after it. */
interface Read<T> {
  readonly value: T;
  readonly next: number;
}

/** `FOR` starts a clause of a table reference (`t FOR SYSTEM_TIME AS OF ...`) or one of the query. */
const PERIOD = /^(?:SYSTEM_TIME|APPLICATION_TIME)$/;

/** `true` when the token at `i`, where an alias may stand, is one: no reserved word, and no word that starts or continues a clause there. */
export function isAlias(code: readonly Token[], i: number): boolean {
  const t = code[i];
  if (!isName(t)) return false;
  return t.type === 'qident' || (!RESERVED.has(up(t)) && (!NON_ALIAS.has(up(t)) || isClauseWordColumn(code, i)));
}

/** `true` when the token at `i` is the alias of a table; `t AS OF UTCTIMESTAMP ...` reads an earlier state of `t`. */
export const isTableAlias = (code: readonly Token[], i: number): boolean =>
  isAlias(code, i) && !(up(code[i]) === 'OF' && up(code[i - 1]) === 'AS' && /^(?:UTCTIMESTAMP|COMMIT)$/.test(up(code[i + 1])));

/** A word that ends a `FROM` clause: also `SET` of an `UPDATE`, whose `FROM` comes first. */
export function endsFrom(code: readonly Token[], i: number): boolean {
  const w = up(code[i]);
  if (isClauseWordColumn(code, i)) return false;
  if (w === 'FOR') return !PERIOD.test(up(code[i + 1]));
  return w === 'SET' || (w !== 'FROM' && QUERY_CLAUSES.includes(w));
}

/** `true` when `[a, b)` is a query, also in parentheses; `(t1 JOIN t2 ON ...)` is none. */
export function isQuery(code: readonly Token[], a: number, b: number): boolean {
  const w = up(code[a]);
  if (w === 'SELECT' || w === 'WITH') return a < b;
  if (code[a]?.text !== '(' || a >= b) return false;
  const close = closeOf(code, a);
  return isQuery(code, a + 1, Math.min(close, b)) && (close + 1 >= b || SET_OPERATORS.has(up(code[close + 1])) || endsFrom(code, close + 1));
}

/** The query that starts at `i`, up to the token `end` or the `;` or `)` that ends it. */
export function readQuery(code: readonly Token[], i: number, end = code.length): QueryShape | null {
  let j = i;
  let ctes: readonly QueryCte[] = [];
  if (up(code[j]) === 'WITH') {
    const read = readCtes(code, j, end);
    if (!read.value.closed) return null;
    ctes = read.value.ctes;
    j = read.next;
  }
  const branches: (SelectShape | QueryShape)[] = [];
  for (;;) {
    if (up(code[j]) === 'SELECT' && j < end) {
      const read = readSelect(code, j, end);
      branches.push(read.value);
      j = read.next;
    } else if (code[j]?.text === '(' && j < end) {
      const close = Math.min(closeOf(code, j), end);
      const inner = readQuery(code, j + 1, close);
      if (!inner) return null;
      branches.push(inner);
      // `( ... ) ORDER BY ...`: up to the next set operator
      for (j = close + 1; j < end && !SET_OPERATORS.has(up(code[j])) && code[j].text !== ';' && code[j].text !== ')'; j++) {
        if (code[j].text === '(') j = closeOf(code, j);
      }
    } else return null;
    if (j >= end || !SET_OPERATORS.has(up(code[j]))) break;
    j++;
    if (up(code[j]) === 'ALL' || up(code[j]) === 'DISTINCT') j++;
  }
  return { ...(ctes.length > 0 ? { ctes } : {}), branches };
}

/**
 * The queries of the `WITH` clause at `i` that end before `end`, and the index after the clause. `closed` is `false`
 * when the clause goes on at `end` or does not read as `WITH <name> [(<columns>)] AS (<query>) {, ...}`.
 */
export function readCtes(code: readonly Token[], i: number, end: number): Read<{ readonly ctes: readonly QueryCte[]; readonly closed: boolean }> {
  const ctes: QueryCte[] = [];
  let j = i + 1;
  for (;;) {
    const name = code[j];
    if (j >= end || !isName(name)) return { value: { ctes, closed: false }, next: j };
    const list = code[j + 1]?.text === '(' ? nameList(code, j + 1) : undefined;
    const as = list ? closeOf(code, j + 1) + 1 : j + 1;
    if (up(code[as]) !== 'AS' || code[as + 1]?.text !== '(') return { value: { ctes, closed: false }, next: j };
    const close = closeOf(code, as + 1);
    if (close >= end) return { value: { ctes, closed: false }, next: as };
    ctes.push({
      name: normalizeNamePart(name.text),
      start: name.start,
      end: name.end,
      ...(list ? { columns: list } : {}),
      query: readQuery(code, as + 2, close) ?? { branches: [{ items: [], sources: [], document: true }] },
    });
    j = close + 1;
    if (code[j]?.text !== ',') return { value: { ctes, closed: true }, next: j };
    j++;
  }
}

/** The names of the list `(` `open` ... `)`, normalized; `undefined` when an item is no name. */
function nameList(code: readonly Token[], open: number): string[] | undefined {
  const items = splitTop(code, open + 1, closeOf(code, open));
  return items.every(([a, b]) => b - a === 1 && isName(code[a])) ? items.map(([a]) => normalizeNamePart(code[a].text)) : undefined;
}

/** A `SELECT` with the tokens `[list[0], list[1])` of its select list, whose items `splitTop` gives in the order of `value.items`. */
export interface SelectRead extends Read<SelectShape> {
  readonly list: readonly [number, number];
  /** The tokens of its `FROM` clause after `FROM`; absent without one. */
  readonly from?: readonly [number, number];
}

/**
 * The first `SELECT` of the query at `i`, at the token `select`, which names the columns of the query: that of the first
 * query of a set operation, read through parentheses and after `WITH`. `ctes`: the `WITH` queries that it may read.
 */
export function firstSelect(code: readonly Token[], i: number, end: number): (SelectRead & { readonly select: number; readonly ctes: readonly QueryCte[] }) | null {
  const ctes: QueryCte[] = [];
  let j = i;
  let stop = end;
  while (j < stop) {
    const w = up(code[j]);
    if (w === 'SELECT') return { ...readSelect(code, j, stop), select: j, ctes };
    if (w === 'WITH') {
      const read = readCtes(code, j, stop);
      if (!read.value.closed) return null;
      ctes.push(...read.value.ctes);
      j = read.next;
    } else if (code[j].text === '(') {
      stop = Math.min(closeOf(code, j), stop);
      j++;
    } else return null;
  }
  return null;
}

/** The `SELECT` at `i`; the next index is that of the set operator, `;` or `)` after it, or `end`. */
export function readSelect(code: readonly Token[], i: number, end = code.length): SelectRead {
  let j = i + 1;
  if (up(code[j]) === 'TOP') j += 2;
  if (up(code[j]) === 'DISTINCT' || up(code[j]) === 'ALL') j++;
  if (up(code[j]) === 'TOP') j += 2;
  let listEnd = -1;
  let from = -1;
  let fromEnd = -1;
  let document = false;
  let depth = 0;
  /** Open `CASE` expressions at depth 0: their `WHEN`, `THEN`, `ELSE` do not end the list. */
  let cases = 0;
  let k = j;
  for (; k < end; k++) {
    const t = code[k].text;
    if (t === '(' || t === '[') depth++;
    else if (t === ')' || t === ']') {
      if (depth === 0) break;
      depth--;
    }
    if (depth > 0) continue;
    if (t === ';') break;
    const w = up(code[k]);
    // `t.DATE`; but `t. FROM` while a column is typed
    if (!w || (code[k - 1].text === '.' && code[k - 1].end === code[k].start)) continue;
    // `SELECT a, offset, b FROM t`
    if (isClauseWordColumn(code, k)) continue;
    if (w === 'CASE') cases++;
    else if (w === 'END' && cases > 0) cases--;
    if (cases > 0) continue;
    if (SET_OPERATORS.has(w)) break;
    if (w === 'GROUP' && up(code[k - 1]) === 'WITHIN') continue;
    if (listEnd < 0 && SELECT_STOP_CLAUSES.has(w)) listEnd = k;
    if (from < 0 && w === 'FROM') from = k;
    else if (from >= 0 && fromEnd < 0 && endsFrom(code, k)) fromEnd = k;
    if (w === 'FOR' && /^(?:JSON|XML)$/.test(up(code[k + 1]))) document = true;
  }
  if (listEnd < 0) listEnd = k;
  const stop = fromEnd >= 0 ? fromEnd : k;
  const value: SelectShape = {
    items: splitTop(code, j, listEnd).map(([s, e]) => selectItem(code, s, e)),
    sources: from >= 0 ? fromSources(code, from + 1, stop) : [],
    ...(document ? { document: true as const } : {}),
  };
  return { value, next: k, list: [j, listEnd], ...(from >= 0 ? { from: [from + 1, stop] as const } : {}) };
}

/** The longest text of an expression that the index keeps. */
const MAX_EXPRESSION = 2000;

/** `query`, read from `code`, as the index keeps it: with the text of its expressions. */
export function withExpressions(query: QueryShape, code: readonly Token[]): QueryShape {
  const item = (x: SelectItem): SelectItem => {
    if (x.kind !== 'column' || !x.expression) return x;
    const { expression, ...rest } = x;
    const [a, b] = tokenRange(code, expression.start!, expression.end!);
    if (code[b - 1].end - code[a].start > MAX_EXPRESSION) return rest;
    return { ...rest, expression: { text: tokText(code, a, b) } };
  };
  const source = (s: QuerySource): QuerySource => (s.query ? { ...s, query: withExpressions(s.query, code) } : s);
  return {
    ...query,
    ...(query.ctes ? { ctes: query.ctes.map((c) => ({ ...c, query: withExpressions(c.query, code) })) } : {}),
    branches: query.branches.map((b) => ('items' in b ? { ...b, items: b.items.map(item), sources: b.sources.map(source) } : withExpressions(b, code))),
  };
}

/** The select item `[s, e)`. */
function selectItem(code: readonly Token[], s: number, e: number): SelectItem {
  const last = e > s ? code[e - 1] : undefined;
  if (!last) return { kind: 'column' };
  const plain = (b: number): boolean => {
    if ((b - s) % 2 === 0) return false;
    for (let i = s; i < b; i++) if ((i - s) % 2 === 0 ? !isName(code[i]) : code[i].text !== '.') return false;
    return true;
  };
  if (last.text === '*' && (e - s === 1 || (code[e - 2].text === '.' && plain(e - 2)))) {
    return { kind: 'star', ...(e - s > 1 ? { qualifier: normalizeNamePart(code[e - 3].text) } : {}), start: last.start, end: last.end };
  }
  const column = (b: number): Pick<SelectItem & { kind: 'column' }, 'from'> =>
    plain(b)
      ? { from: { ...(b - s > 1 ? { qualifier: normalizeNamePart(code[b - 3].text) } : {}), column: normalizeNamePart(code[b - 1].text) } }
      : {};
  // `CURRENT_DATE` and `NULL` are values: no column has the name of a reserved word without quotes
  const reads = (b: number): Pick<SelectItem & { kind: 'column' }, 'from' | 'expression'> =>
    plain(b) && !(b === s + 1 && RESERVED.has(up(code[s]))) ? column(b) : b > s ? { expression: { start: code[s].start, end: code[b - 1].end } } : {};
  const named = { name: normalizeNamePart(last.text), start: last.start, end: last.end };
  if (e - s >= 2 && up(code[e - 2]) === 'AS' && isName(last)) return { kind: 'column', ...named, ...reads(e - 2), aliased: true };
  if (plain(e)) return { kind: 'column', ...named, ...reads(e) };
  if (e - s >= 2 && isAlias(code, e - 1) && endsOperand(code[e - 2])) return { kind: 'column', ...named, ...reads(e - 1), aliased: true };
  return { kind: 'column', ...reads(e) };
}

/**
 * The token ranges of the items of the `FROM` clause `[a, b)`, split at its `,` and `JOIN`; each ends with the condition
 * after the item. `caseJoin`: a `CASE JOIN` follows, whose tables are not read.
 */
export function fromItems(code: readonly Token[], a: number, b: number): { readonly items: readonly (readonly [number, number])[]; readonly caseJoin: boolean } {
  const items: [number, number][] = [];
  let depth = 0;
  let start = a;
  for (let i = a; i < b; i++) {
    const t = code[i].text;
    if (t === '(' || t === '[') depth++;
    else if (t === ')' || t === ']') depth--;
    if (depth > 0) continue;
    const join = up(code[i]) === 'JOIN';
    if (t !== ',' && !join) continue;
    if (i > start) items.push([start, i]);
    start = i + 1;
    // `LEFT OUTER MANY TO ONE CASE JOIN WHEN ... THEN RETURN ... FROM ... ON ... END`
    if (join && up(code[i - 1]) === 'CASE') return { items, caseJoin: true };
  }
  if (b > start) items.push([start, b]);
  return { items, caseJoin: false };
}

/** The items of the `FROM` clause `[a, b)`; a parenthesized join gives its own items. */
export function fromSources(code: readonly Token[], a: number, b: number): QuerySource[] {
  const { items, caseJoin } = fromItems(code, a, b);
  const out = items.flatMap(([s, e]) => readSource(code, s, e));
  return caseJoin ? [...out, {}] : out;
}

/** The alias at `i` with its column list. */
function readAlias(code: readonly Token[], i: number, end: number): Pick<QuerySource, 'name' | 'written' | 'alias' | 'columns'> {
  const at = up(code[i]) === 'AS' ? i + 1 : i;
  const alias = at < end ? code[at] : undefined;
  if (!alias || !isTableAlias(code, at)) return {};
  const columns = at + 1 < end && code[at + 1].text === '(' ? nameList(code, at + 1) : undefined;
  return { name: normalizeNamePart(alias.text), written: alias.text, alias: { start: alias.start, end: alias.end }, ...(columns ? { columns } : {}) };
}

/** The table reference at `s`, before `end`: one item, or the items of a parenthesized join. */
export function readSource(code: readonly Token[], s: number, end: number): QuerySource[] {
  const first = up(code[s]) === 'LATERAL' ? s + 1 : s;
  const t = code[first];
  if (!t || first >= end) return [];
  if (t.text === '(') {
    const close = Math.min(closeOf(code, first), end);
    const alias = readAlias(code, close + 1, end);
    if (!isQuery(code, first + 1, close)) {
      const sources = fromSources(code, first + 1, close);
      return alias.name === undefined ? sources : [{ ...alias, query: { branches: [{ items: [{ kind: 'star' }], sources }] } }];
    }
    const query = readQuery(code, first + 1, close);
    return [{ ...alias, ...(query ? { query } : {}) }];
  }
  // `:lt`, `:"lt"`: a table variable; without an alias its columns are written `:lt.c`
  const colon = t.text === ':' && code[first + 1]?.type === 'qident';
  if (t.type === 'var' || colon) {
    const name = colon ? code[first + 1].text : t.text.slice(1);
    const alias = readAlias(code, first + (colon ? 2 : 1), end);
    return [{ variable: t.start, name: normalizeNamePart(name), written: `:${name}`, ...alias }];
  }
  if (!isName(t) || (t.type === 'word' && RESERVED.has(up(t)))) return [{}];
  const name = readName(code, first)!;
  let j = name.next;
  let known = true;
  let builtin: string | undefined;
  const call = j < end && code[j].text === '(';
  if (call) {
    const bare = name.schema === undefined ? t.type === 'word' : name.schema === 'SYS';
    if (bare && (SYS_FUNCTIONS.has(name.full) || HIERARCHY_CLAUSE_FUNCTIONS.has(name.full))) {
      known = false;
      builtin = name.full;
    }
    j = closeOf(code, j) + 1;
  }
  // `t[<condition>]:<association>`: the target of the association
  if (j < end && (code[j].text === '[' || code[j].text === ':' || code[j].type === 'var')) {
    known = false;
    builtin = undefined;
    const as = findTop(code, j, end, 'AS');
    j = as >= 0 ? as : end;
  }
  for (let moved = true; moved && j < end; ) {
    moved = false;
    if (up(code[j]) === 'PARTITION' && code[j + 1]?.text === '(') {
      j = closeOf(code, j + 1) + 1;
      moved = true;
    } else if (up(code[j]) === 'FOR' && PERIOD.test(up(code[j + 1]))) {
      // `AS OF <t>`, `FROM <t> TO <t>`, `BETWEEN <t> AND <t>`
      j += up(code[j + 2]) === 'AS' ? 5 : 6;
      moved = true;
    }
  }
  const alias = readAlias(code, j, end);
  const ref = { ...(name.schema !== undefined ? { schema: name.schema } : {}), name: name.full };
  // `demo.app::Orders` without quotes is several tokens
  const last = code[name.next - 1];
  const written = last.start === name.start ? last.text : quoteNamePart(name.full);
  return [{ ...(known ? { ref } : {}), ...(builtin !== undefined ? { builtin } : {}), ...(call ? { call } : {}), name: name.full, written, ...alias }];
}
