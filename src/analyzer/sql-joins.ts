/**
 * Reads the tables, joins and conditions of one query `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`, for the rules that look at how
 * the tables of a query are joined: `HANA-PERF-023` (`sql-cross-product.ts`) and `HANA-PERF-025` - `027`
 * (`sql-join-plan.ts`). With the workspace schema index, an unqualified column belongs to the source that has it.
 *
 * Spec: `docs/specs/diagnostics/performance-rules.md` §3 `HANA-PERF-023`. Pure TypeScript, no `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import { RESERVED, TYPES } from '../formatter/keywords';
import { isClauseWordColumn } from './clause-columns';
import { EXPR_INFIX_DIRECT, JOIN_STARTERS, QUERY_CLAUSES, RESERVED_OPERANDS, SET_OPERATORS, WORD_OPERATORS } from './keyword-sets';
import { cteColumns, sourceColumns, type CteColumns, type QuerySource, type ResultColumns } from './query-columns';
import { isAlias, readCtes, readSelect, readSource } from './query-shape';
import { buildLevels, isOneRowQuery, nameKey, type Level, type LevelTree } from './sql-order-by';
import type { PerfStatement } from './sql-performance';
import type { CalleeSource } from './sqlscript-callees';
import { SqlScriptQueries } from './sqlscript-queries';
import { sqlColumns, type SqlType } from './sqlscript-types';
import { sqlScriptSymbolsOf } from './sqlscript-rename';

export const upper = (t: Token | undefined): string => (t ? t.text.toUpperCase() : '');
export const isWord = (t: Token | undefined, kw?: string): boolean =>
  !!t && t.type === 'word' && (kw === undefined || t.text.toUpperCase() === kw);
export const isIdent = (t: Token | undefined): boolean => !!t && (t.type === 'word' || t.type === 'qident');
const JOIN_WORDS: ReadonlySet<string> = new Set(JOIN_STARTERS);
/** Words that end a `FROM` clause or a `WHERE` condition of a query level. */
const CLAUSE_ENDS: ReadonlySet<string> = new Set(QUERY_CLAUSES);
export const endsClause = (toks: readonly Token[], i: number): boolean => toks[i].type === 'word' && CLAUSE_ENDS.has(upper(toks[i])) && !isClauseWordColumn(toks, i);

/** Thrown when a `FROM` clause has a form the rule does not read: the level stays silent. */
export const BAIL = Symbol('bail');

export interface Source {
  readonly first: number;
  readonly last: number;
  /** Names the source answers to: its alias, or its name and last name part. */
  readonly keys: readonly string[];
  readonly label: string;
  /** The last part of the name of a table or view. */
  readonly name?: string;
  kind: 'table' | 'one-row' | 'function';
  /** Token range `[open, close]` of a derived table or of a call's arguments. */
  readonly inner: readonly [number, number] | null;
}

/** Whether a token is inside a query level nested in `l` (not directly in `l` or in its non-query parentheses). */
export function inNestedQuery(tree: LevelTree, i: number, l: Level): boolean {
  for (let x: Level | null = tree.levelOf[i]; x && x !== l; x = x.parent) if (x.isQuery) return true;
  return false;
}

/** A column reference without a qualifier: not a function name, keyword, type, typed literal or variable. */
export function isUnqualifiedColumn(toks: readonly Token[], i: number): boolean {
  const t = toks[i];
  if (!isIdent(t)) return false;
  const prev = toks[i - 1];
  const next = toks[i + 1];
  if (prev?.text === '.' || prev?.text === ':' || next?.text === '.' || next?.text === '(') return false;
  if (t.type === 'qident') return true;
  const u = upper(t);
  if (RESERVED.has(u) || TYPES.has(u) || RESERVED_OPERANDS.has(u) || WORD_OPERATORS.has(u) || EXPR_INFIX_DIRECT.has(u) || u === 'THEN') return false;
  if (next?.type === 'string') return false; // DATE '2026-01-01'
  if (isWord(prev, 'AS')) return false; // CAST(x AS <type>)
  return true;
}

/** Qualifiers of the `<q>.<column>` references in `[from, to]` (`:<table_variable>.<column>` too), each as its dotted name key. */
export function qualifierKeys(toks: readonly Token[], from: number, to: number): string[] {
  const out: string[] = [];
  for (let i = from; i <= to; i++) {
    if (!(isIdent(toks[i]) || toks[i].type === 'var') || toks[i - 1]?.text === '.' || toks[i - 1]?.text === ':') continue;
    const parts = [nameKey(toks[i])];
    let j = i;
    while (j + 2 <= to && toks[j + 1]?.text === '.' && isIdent(toks[j + 2])) {
      parts.push(nameKey(toks[j + 2]));
      j += 2;
    }
    if (parts.length > 1 && toks[j + 1]?.text !== '(') out.push(parts.slice(0, -1).join('.'));
    i = j;
  }
  return out;
}

/** Splits `[from, to]` at the top-level `AND`s of a condition (not the `AND` of `BETWEEN`, not inside `CASE`). */
export function conjuncts(toks: readonly Token[], tree: LevelTree, from: number, to: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = from;
  let between = false;
  let caseDepth = 0;
  for (let i = from; i <= to; i++) {
    const t = toks[i];
    if (t.text === '(') {
      const c = tree.byOpen.get(i);
      if (c) i = c.close;
      continue;
    }
    const u = t.type === 'word' ? upper(t) : '';
    if (u === 'CASE') caseDepth++;
    else if (u === 'END' && caseDepth > 0) caseDepth--;
    else if (u === 'BETWEEN') between = true;
    else if (u === 'AND' && caseDepth === 0) {
      if (between) between = false;
      else {
        if (i > start) out.push([start, i - 1]);
        start = i + 1;
      }
    }
  }
  if (to >= start) out.push([start, to]);
  return out;
}

const has = (columns: ResultColumns | undefined, name: string): boolean => !!columns?.columns.some((c) => c.name === name);

/** The columns that the queries of one statement read, from the workspace schema index and from the text. */
export class StatementColumns {
  /** By the index of a `WITH`: what its first query, its first two queries, ... add to the queries around it. */
  private readonly ctes = new Map<number, readonly CteColumns[]>();
  private readonly nested = new Map<number, readonly (ResultColumns | undefined)[]>();

  constructor(
    private readonly toks: readonly Token[],
    readonly tree: LevelTree,
    readonly queries: SqlScriptQueries
  ) {}

  /** The `WITH` queries that the token at `i`, directly in `l`, may read. */
  ctesAt(l: Level, i: number): CteColumns {
    let out: CteColumns = l.parent ? this.ctesAt(l.parent, l.open) : new Map();
    for (const w of l.direct) {
      if (w >= i) break;
      if (!isWord(this.toks[w], 'WITH')) continue;
      let steps = this.ctes.get(w);
      if (!steps) {
        let columns = out;
        steps = readCtes(this.toks, w, l.close).value.ctes.map((c) => (columns = cteColumns([c], columns, this.queries.read)));
        this.ctes.set(w, steps);
      }
      const before = l.children.filter((c) => c.open > w && c.close < i && isWord(this.toks[c.open - 1], 'AS')).length;
      out = steps[Math.min(before, steps.length) - 1] ?? out;
    }
    return out;
  }

  /** The columns of each source of the query directly in `l` that holds the token at `i`. */
  around(l: Level, i: number): readonly (ResultColumns | undefined)[] {
    const select = l.direct.filter((k) => k < i && isWord(this.toks[k], 'SELECT')).pop();
    if (select === undefined) return [];
    let out = this.nested.get(select);
    if (!out) {
      const ctes = this.ctesAt(l, select);
      out = readSelect(this.toks, select, l.close).value.sources.map((s) => sourceColumns(s, ctes, this.queries.read));
      this.nested.set(select, out);
    }
    return out;
  }
}

/** The columns and keys of the sources of one query. */
export class LevelColumns {
  private readonly items: readonly QuerySource[];
  private readonly columns: readonly (ResultColumns | undefined)[];
  private readonly ctes: CteColumns;
  /** Names that the select list gives its items, other than the name of the column an item reads. */
  private readonly aliases: ReadonlySet<string>;

  constructor(
    private readonly statement: StatementColumns,
    private readonly toks: readonly Token[],
    private readonly l: Level,
    select: number,
    end: number,
    sources: readonly Source[]
  ) {
    this.ctes = statement.ctesAt(l, select);
    this.items = sources.map((s) => readSource(toks, s.first, s.last + 1)[0] ?? {});
    this.columns = this.items.map((s) => sourceColumns(s, this.ctes, statement.queries.read));
    const { items } = readSelect(toks, select, end).value;
    this.aliases = new Set(items.flatMap((i) => (i.kind === 'column' && i.name !== undefined && i.from?.column !== i.name ? [i.name] : [])));
  }

  /**
   * The source that the unqualified column at `i` belongs to: the only one that has it. SAP HANA rejects an ambiguous
   * name, so a source whose columns are not known does not have it.
   */
  ownerOf(i: number): number | undefined {
    const name = nameKey(this.toks[i]);
    if (this.aliases.has(name) || this.statement.queries.mayBeVariable(this.toks[i])) return undefined;
    const owners = this.columns.flatMap((c, k) => (has(c, name) ? [k] : []));
    return owners.length === 1 ? owners[0] : undefined;
  }

  /**
   * The sources that the unqualified name at `i`, in a query nested in the level, refers to: those that have the column
   * when no table of the nested query has it. `doubt`: also those that may have it.
   */
  nestedOwners(i: number, doubt: boolean): number[] {
    const name = nameKey(this.toks[i]);
    let certain = true;
    for (let x: Level | null = this.statement.tree.levelOf[i]; x && x !== this.l; x = x.parent) {
      for (const c of x.isQuery ? this.statement.around(x, i) : []) {
        if (has(c, name)) return [];
        if (!c?.complete) certain = false;
      }
    }
    return this.columns.flatMap((c, k) => (has(c, name) ? certain || doubt : doubt && !c?.complete) ? [k] : []);
  }

  /** The type of the column `name` of source `k`, when it is certain (`type-rules.md` §6.4). */
  typeOf(k: number, name: string): SqlType | undefined {
    const columns = this.columns[k];
    const hits = columns ? sqlColumns(columns).columns.filter((c) => c.name === name) : [];
    return hits.length === 1 ? hits[0].type : undefined;
  }

  /** The keys of the table that source `k` is. */
  keysOf(k: number): readonly (readonly string[])[] {
    const item = this.items[k];
    return item.ref && item.ref.schema === undefined && this.ctes.has(item.ref.name) ? [] : this.statement.queries.uniqueKeys(item);
  }
}

/** Index of the token after the end of a condition that starts at `from` (a terminator, or `end`). */
export function conditionEnd(toks: readonly Token[], tree: LevelTree, from: number, end: number, stops: (i: number) => boolean): number {
  let i = from;
  while (i < end) {
    if (toks[i].text === '(') {
      const c = tree.byOpen.get(i);
      i = c ? c.close + 1 : end;
      continue;
    }
    if (toks[i].text === ';' || stops(i)) return i;
    i++;
  }
  return end;
}

/** A join of a `FROM` clause. Without `on`, it is a `CROSS`, `NATURAL` or `USING` join. */
export interface Join {
  /** The sources that the left side joins. */
  readonly left: readonly number[];
  readonly right: number;
  /** `ON` and the last token of its condition. */
  readonly on?: readonly [number, number];
  readonly outer?: 'LEFT' | 'RIGHT' | 'FULL';
  readonly cross?: true;
  /** The join has a cardinality of `ONE` or `EXACT ONE` on either side. */
  readonly oneCard: boolean;
}

export interface JoinTree {
  readonly sources: readonly Source[];
  readonly joins: readonly Join[];
  /** The conjuncts of the `WHERE` clause. */
  readonly where: readonly (readonly [number, number])[];
}

/** The tables, joins and `WHERE` clause of the query whose `FROM` is at `fromIdx` and that ends before `end`. Throws `BAIL`. */
function readJoins(toks: readonly Token[], tree: LevelTree, fromIdx: number, end: number): JoinTree {
  const sources: Source[] = [];
  const joins: Join[] = [];
  let j = fromIdx + 1;

  const isJoinStart = (i: number): boolean =>
    toks[i]?.type === 'word' && JOIN_WORDS.has(upper(toks[i])) && toks[i + 1]?.text !== '(' && !isClauseWordColumn(toks, i);

  const source = (): number => {
    const t = toks[j];
    if (!t || j >= end || isWord(t, 'LATERAL')) throw BAIL;
    const first = j;
    let keys: string[] = [];
    let name: string | undefined;
    let label = t.text;
    let kind: Source['kind'] = 'table';
    let inner: [number, number] | null = null;
    if (t.text === '(') {
      const c = tree.byOpen.get(j);
      if (!c || !c.isQuery || c.close >= toks.length) throw BAIL; // parenthesized join tree, a missing `)`
      if (isOneRowQuery(toks, tree, c)) kind = 'one-row';
      inner = [c.open, c.close];
      label = '(subquery)';
      j = c.close + 1;
    } else if (t.type === 'var') {
      keys = [nameKey(t)];
      j++;
    } else if (isIdent(t) && !(t.type === 'word' && RESERVED.has(upper(t)))) {
      const parts = [nameKey(t)];
      while (toks[j + 1]?.text === '.' && isIdent(toks[j + 2])) {
        parts.push(nameKey(toks[j + 2]));
        j += 2;
      }
      label = toks.slice(first, j + 1).map((x) => x.text).join('');
      j++;
      if (toks[j]?.text === '(') {
        const call = tree.byOpen.get(j);
        if (!call || call.close >= toks.length) throw BAIL;
        kind = 'function';
        inner = [call.open, call.close];
        j = call.close + 1;
      } else if (parts[parts.length - 1] === 'DUMMY' && (parts.length === 1 || (parts.length === 2 && parts[0] === 'SYS'))) {
        kind = 'one-row';
      }
      if (toks[j]?.text === '[' || toks[j]?.text === ':' || toks[j]?.type === 'sysvar') throw BAIL;
      if (kind === 'table') name = parts[parts.length - 1];
      keys = [...new Set([parts[parts.length - 1], parts.join('.')])];
      for (;;) {
        const w = upper(toks[j]);
        if ((w === 'PARTITION' || w === 'TABLESAMPLE') && toks[j].type === 'word') {
          j++;
          if (isWord(toks[j], 'BERNOULLI') || isWord(toks[j], 'SYSTEM')) j++;
          const g = toks[j]?.text === '(' ? tree.byOpen.get(j) : undefined;
          if (!g || g.close >= toks.length) throw BAIL;
          j = g.close + 1;
        } else if (w === 'WITH' && isWord(toks[j + 1], 'ORDINALITY')) {
          j += 2;
        } else if ((w === 'FOR' && (isWord(toks[j + 1], 'SYSTEM_TIME') || isWord(toks[j + 1], 'APPLICATION_TIME'))) || (w === 'AS' && isWord(toks[j + 1], 'OF'))) {
          throw BAIL;
        } else {
          break;
        }
      }
    } else {
      throw BAIL;
    }
    let alias: Token | undefined;
    if (isWord(toks[j], 'AS') && isIdent(toks[j + 1])) {
      alias = toks[j + 1];
      j += 2;
    } else if (j < end && isAlias(toks, j)) {
      if (j === toks.length - 1 && JOIN_WORDS.has(upper(toks[j]))) throw BAIL; // `FROM a, b MANY`: maybe a join that is being typed
      alias = toks[j];
      j++;
    }
    if (alias) {
      keys = [nameKey(alias)];
      label = alias.text;
    }
    sources.push({ first, last: j - 1, keys, label, ...(name !== undefined ? { name } : {}), kind, inner });
    return sources.length - 1;
  };

  const fromEnds = (i: number): boolean =>
    i >= end || toks[i].text === ';' || endsClause(toks, i);

  // FROM clause: `item (, item)*`, an item being `source (join source [ON ... | USING (...)])*`.
  for (;;) {
    const item: number[] = [source()];
    while (isJoinStart(j)) {
      let conditionless: 'NATURAL' | 'CROSS' | undefined;
      let oneCard = false;
      let outer: Join['outer'];
      for (;;) {
        if (j >= end) throw BAIL; // the text ends before `JOIN`
        const w = upper(toks[j]);
        if (w === 'NATURAL' || w === 'CROSS') conditionless = w;
        else if (w === 'ONE') oneCard = true;
        else if (w === 'JOIN') break;
        else if (w === 'LEFT' || w === 'RIGHT' || w === 'FULL') outer = w;
        else if (toks[j].type !== 'word' || !(JOIN_WORDS.has(w) || w === 'OUTER' || w === 'TO')) throw BAIL; // CASE JOIN, APPLY
        j++;
      }
      j++;
      const right = source();
      let on: Join['on'];
      if (isWord(toks[j], 'ON')) {
        if (conditionless) throw BAIL;
        const onIdx = j;
        const stop = conditionEnd(toks, tree, j + 1, end, (i) => toks[i].text === ',' || isJoinStart(i) || endsClause(toks, i) || isWord(toks[i], 'ON'));
        if (isWord(toks[stop], 'ON') || stop === onIdx + 1) throw BAIL; // `a JOIN b JOIN c ON ... ON ...`
        on = [onIdx, stop - 1];
        j = stop;
      } else if (isWord(toks[j], 'USING') && toks[j + 1]?.text === '(') {
        j = (tree.byOpen.get(j + 1)?.close ?? end) + 1;
      } else if (!conditionless) {
        throw BAIL; // nested join without its condition here
      }
      joins.push({ left: [...item], right, oneCard, ...(outer ? { outer } : {}), ...(on ? { on } : {}), ...(conditionless === 'CROSS' ? { cross: true } : {}) });
      item.push(right);
    }
    if (toks[j]?.text === ',' && j < end) {
      j++;
      continue;
    }
    if (!fromEnds(j)) throw BAIL;
    if (isWord(toks[j], 'FOR') && (isWord(toks[j + 1], 'SYSTEM_TIME') || isWord(toks[j + 1], 'APPLICATION_TIME'))) throw BAIL;
    break;
  }
  const where: Array<[number, number]> = [];
  if (isWord(toks[j], 'WHERE')) {
    const stop = conditionEnd(toks, tree, j + 1, end, (i) => endsClause(toks, i));
    where.push(...conjuncts(toks, tree, j + 1, stop - 1));
  }
  return { sources, joins, where };
}

/** What the names of the conditions of one query refer to. */
export class SourceNames {
  private readonly byKey = new Map<string, number[]>();

  constructor(
    private readonly toks: readonly Token[],
    private readonly tree: LevelTree,
    private readonly l: Level,
    sources: readonly Source[]
  ) {
    sources.forEach((s, k) => {
      for (const key of s.keys) this.byKey.set(key, [...(this.byKey.get(key) ?? []), k]);
    });
  }

  /** The sources that answer to a qualifier; `undefined` when none of the query does. */
  named(qualifier: string): readonly number[] | undefined {
    return this.byKey.get(qualifier);
  }

  /** The one source that the column whose name token is at `i` belongs to; `undefined` when it is not certain. */
  ownerOf(i: number, columns: LevelColumns): number | undefined {
    const { toks } = this;
    if (toks[i - 1]?.text !== '.') return isUnqualifiedColumn(toks, i) ? columns.ownerOf(i) : undefined;
    let first = i;
    while (toks[first - 1]?.text === '.' && isIdent(toks[first - 2])) first -= 2;
    const found = first < i ? this.byKey.get(qualifierKeys(toks, first, i)[0]) : undefined;
    return found?.length === 1 ? found[0] : undefined;
  }

  /** The sources that the qualified names of `[from, to]` refer to. */
  qualified(from: number, to: number): number[] {
    return [...new Set(qualifierKeys(this.toks, from, to).flatMap((q) => this.byKey.get(q) ?? []))];
  }

  /** The columns without a qualifier in `[from, to]`: those of the query, or with `nested` those of the queries in it. */
  unqualified(from: number, to: number, nested: boolean): number[] {
    const at: number[] = [];
    for (let i = from; i <= to; i++) if (isUnqualifiedColumn(this.toks, i) && inNestedQuery(this.tree, i, this.l) === nested) at.push(i);
    return at;
  }
}

/** A comparison `<column> = <value>` that every row of the level meets. */
interface Equality {
  readonly source: number;
  readonly column: string;
  /** The source whose column the value is; absent for a value that is the same for every row. */
  readonly by?: number;
}

export class UnionFind {
  private readonly parent: number[];
  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
  }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }
  union(xs: readonly number[]): void {
    for (let k = 1; k < xs.length; k++) this.parent[this.find(xs[k])] = this.find(xs[0]);
  }
}

/**
 * Turns each table whose key the conditions compare with fixed values into a `one-row` source (`performance-rules.md`
 * `HANA-PERF-023`, with the workspace index, item 3).
 */
function markOneRowSources(
  toks: readonly Token[],
  tree: LevelTree,
  sources: readonly Source[],
  where: readonly (readonly [number, number])[],
  joins: readonly Join[],
  names: SourceNames,
  columns: LevelColumns
): void {
  const equalities: Equality[] = [];
  /** The operand `[a, b]` of a comparison: a column, `'value'` when it is the same for every row, else `undefined`. */
  const operand = (a: number, b: number): Pick<Equality, 'source' | 'column'> | 'value' | undefined => {
    while (toks[a]?.text === '(' && tree.byOpen.get(a)?.close === b && !tree.byOpen.get(a)!.isQuery) {
      a++;
      b--;
    }
    if (a > b) return undefined;
    let last = a;
    while (last + 2 <= b && toks[last + 1].text === '.' && isIdent(toks[last + 2])) last += 2;
    if (last === b && (b > a || isUnqualifiedColumn(toks, a))) {
      const found = b > a ? names.named(qualifierKeys(toks, a, b)[0]) : [columns.ownerOf(a)];
      // a qualifier that names no source of the level: a row variable, a query around this one
      if (!found) return 'value';
      const [source] = found;
      return found.length === 1 && source !== undefined ? { source, column: nameKey(toks[b]) } : undefined;
    }
    for (let i = a; i <= b; i++) if (isUnqualifiedColumn(toks, i) || tree.byOpen.get(i)?.isQuery) return undefined;
    return names.qualified(a, b).length === 0 ? 'value' : undefined;
  };
  /** Adds the comparisons of the condition `[from, to]`, which leaves only rows of `filtered` that meet it. */
  const collect = (from: number, to: number, filtered: readonly number[]): void => {
    for (const [a, b] of conjuncts(toks, tree, from, to)) {
      const group = tree.byOpen.get(a);
      if (group && group.close === b && !group.isQuery) {
        collect(a + 1, b - 1, filtered);
        continue;
      }
      const ops: number[] = [];
      for (let i = a; i <= b; i++) {
        if (tree.byOpen.has(i)) i = tree.byOpen.get(i)!.close;
        else if (toks[i].text === '=' || (toks[i].type === 'word' && WORD_OPERATORS.has(upper(toks[i])))) ops.push(i);
      }
      if (ops.length !== 1 || toks[ops[0]].text !== '=') continue;
      const left = operand(a, ops[0] - 1);
      const right = operand(ops[0] + 1, b);
      for (const [column, value] of [[left, right], [right, left]]) {
        if (!column || column === 'value' || !value || !filtered.includes(column.source)) continue;
        equalities.push({ ...column, ...(value === 'value' ? {} : { by: value.source }) });
      }
    }
  };
  const all = sources.map((_, k) => k);
  for (const [a, b] of where) collect(a, b, all);
  for (const { left, right, on, oneCard, outer } of joins) {
    if (!on || oneCard) continue;
    // an outer join keeps the rows of its other side that do not meet the condition
    collect(on[0] + 1, on[1], outer === 'LEFT' ? [right] : outer === 'RIGHT' ? left : outer === 'FULL' ? [] : all);
  }
  const isOneRow = (k: number): boolean => {
    const fixed = new Set(equalities.filter((e) => e.source === k && (e.by === undefined || sources[e.by].kind === 'one-row')).map((e) => e.column));
    return fixed.size > 0 && columns.keysOf(k).some((key) => key.length > 0 && key.every((c) => fixed.has(c)));
  };
  for (let found = true; found; ) {
    found = false;
    sources.forEach((s, k) => {
      if (s.kind !== 'table' || !isOneRow(k)) return;
      s.kind = 'one-row';
      found = true;
    });
  }
}

/** One `SELECT` with a `FROM` clause. What the rules read from it is read once. */
export class JoinQuery {
  private tree_: JoinTree | undefined;
  private names_: SourceNames | undefined;
  private columns_: LevelColumns | undefined;

  constructor(
    readonly toks: readonly Token[],
    readonly tree: LevelTree,
    readonly level: Level,
    readonly select: number,
    /** The query ends before this token. */
    readonly end: number,
    readonly from: number,
    /** With the workspace schema index only. */
    readonly statement: StatementColumns | undefined
  ) {}

  /** The sources and conditions; throws `BAIL` for a `FROM` clause that `readJoins` cannot read. */
  get joins(): JoinTree {
    return (this.tree_ ??= readJoins(this.toks, this.tree, this.from, this.end));
  }

  get names(): SourceNames {
    return (this.names_ ??= new SourceNames(this.toks, this.tree, this.level, this.joins.sources));
  }

  get columns(): LevelColumns | undefined {
    return (this.columns_ ??= this.statement && new LevelColumns(this.statement, this.toks, this.level, this.select, this.end, this.joins.sources));
  }

  /** Marks the sources that a key reduces to one row; needs the workspace schema index. */
  markOneRowSources(): void {
    const { sources, where, joins } = this.joins;
    if (this.columns) markOneRowSources(this.toks, this.tree, sources, where, joins, this.names, this.columns);
  }
}

/**
 * Every `SELECT` with a `FROM` clause that may join tables. `source`: the workspace schema index, for the columns and keys
 * of the tables.
 */
export function joinQueries(text: string, statements: readonly PerfStatement[], source: CalleeSource | undefined): JoinQuery[] {
  const out: JoinQuery[] = [];
  let queries: SqlScriptQueries | undefined;
  for (const { tokens: toks } of statements) {
    if (!toks.some((t) => isWord(t, 'SELECT')) || !toks.some((t) => t.text === ',' || isWord(t, 'JOIN'))) continue;
    const tree = buildLevels(toks);
    const statement = source && new StatementColumns(toks, tree, (queries ??= new SqlScriptQueries(sqlScriptSymbolsOf(text), source)));
    for (const level of tree.all) {
      if (!level.isQuery) continue;
      const d = level.direct;
      for (let k = 0; k < d.length; k++) {
        if (!isWord(toks[d[k]], 'SELECT')) continue;
        // The query of this SELECT ends at the next set operator or SELECT of the level.
        let e = k + 1;
        while (e < d.length && !isWord(toks[d[e]], 'SELECT') && !(toks[d[e]].type === 'word' && SET_OPERATORS.has(upper(toks[d[e]])))) e++;
        const end = e < d.length ? d[e] : level.close;
        const from = d.slice(k + 1, e).find((i) => isWord(toks[i], 'FROM'));
        if (from !== undefined) out.push(new JoinQuery(toks, tree, level, d[k], end, from, statement));
      }
    }
  }
  return out;
}

/** Calls `check` for every query; one that it cannot read (`BAIL`) is left out. */
export function forEachJoinQuery(queries: readonly JoinQuery[], check: (query: JoinQuery) => void): void {
  for (const query of queries) {
    try {
      check(query);
    } catch (err) {
      if (err !== BAIL) throw err;
    }
  }
}
