/**
 * The columns that a query returns, worked out from the columns of the objects it reads
 * (docs/specs/diagnostics/workspace-index.md §3.8). The objects may be in other files, so a file gives the shape of the
 * query of a view, and the index gives the columns. Pure TypeScript, no VS Code dependency.
 */
import type { IndexedColumn, IndexedObject, ObjectReference } from './schema-index';

// ---- the shape of a query ------------------------------------------------------------------------------------------

/** An expression of a select list: its offsets in the text of the query, or in the index its own text. */
export interface SelectExpression {
  readonly text?: string;
  readonly start?: number;
  readonly end?: number;
}

/** One item of a select list, or of the projection list of a CDS view. */
export type SelectItem =
  /** `*` or `<qualifier>.*`. */
  | { readonly kind: 'star'; readonly qualifier?: string; readonly start?: number; readonly end?: number }
  | {
      readonly kind: 'column';
      /** The output name, normalized; absent when the item writes none. */
      readonly name?: string;
      /** The column that an item without an expression reads. */
      readonly from?: { readonly qualifier?: string; readonly column: string };
      /** What an SQL item without `from` calculates. */
      readonly expression?: SelectExpression;
      /** The item writes an alias (`a AS a`): the name of the column does not come from `from`. */
      readonly aliased?: true;
      /** CDS: the item may stand for several columns or none, though it names no column (`office[...].address`). */
      readonly uncertain?: true;
      readonly start?: number;
      readonly end?: number;
    };

/** One item of a `FROM` clause. Without `ref`, `variable` and `query`, its columns are not known. */
export interface QuerySource {
  /** What a qualifier calls the item: its alias, else the last part of its name; normalized. */
  readonly name?: string;
  /** `name` as the query writes it. */
  readonly written?: string;
  /** The alias in the text, when the item has one. */
  readonly alias?: { readonly start: number; readonly end: number };
  /** The built-in table function that the item calls, normalized: its columns are not known. */
  readonly builtin?: string;
  /** An object, or a `WITH` query of that name. */
  readonly ref?: ObjectReference;
  /** `ref` has an argument list: a table function. */
  readonly call?: true;
  /** A SQLScript table variable: the offset where its reference (`:lt`) starts. */
  readonly variable?: number;
  /** A derived table. */
  readonly query?: QueryShape;
  /** The column list after the alias (`AS d (a, b)`). */
  readonly columns?: readonly string[];
}

/** One `SELECT` up to the end of its `FROM` clause. */
export interface SelectShape {
  readonly items: readonly SelectItem[];
  readonly sources: readonly QuerySource[];
  /** `FOR JSON` / `FOR XML`: the result is one document, not the select list. */
  readonly document?: true;
}

/** A `WITH` query. */
export interface QueryCte {
  readonly name: string;
  readonly start?: number;
  readonly end?: number;
  readonly columns?: readonly string[];
  readonly query: QueryShape;
}

/** A query: its `SELECT`s, joined by set operators. */
export interface QueryShape {
  readonly ctes?: readonly QueryCte[];
  readonly branches: readonly (SelectShape | QueryShape)[];
}

/** The most columns SAP HANA allows in a table or view: the columns of a query with more are not known. */
const MAX_COLUMNS = 64000;

// ---- the columns ---------------------------------------------------------------------------------------------------

export interface ResultColumn {
  /** Normalized; `''` when the query gives the column no name. */
  readonly name: string;
  /** The type as the source writes it (a CDS type for a CDS element); `''` when unknown. */
  readonly type: string;
  /** The SQL type, `''` when it is not certain; absent when the item may stand for several columns (§2.4). */
  readonly sqlType?: string;
  /**
   * A column that comes from a system view: the SQL type that the diagnostics rely on, `''` when there is none. A
   * revision of the database may differ from the catalog in the rest (type-rules.md §6.4).
   */
  readonly certainType?: string;
  /** The type is that of an expression, here or in a query that the column comes through. */
  readonly calculated?: true;
  readonly start?: number;
  readonly end?: number;
  /** A `*` does not give the column (`HIDDEN`, §2.1). */
  readonly hidden?: true;
  /**
   * An alias or a column list gives the column its name, here or in a query that it comes through: a column of the same
   * name that `origin` has is no reference to it (sql-intellisense.md §8.10 columns).
   */
  readonly renamed?: true;
  /** The column of an object that this one shows, when it is one. */
  readonly origin?: { readonly object: IndexedObject; readonly column: IndexedColumn };
  /** The hover card of the system view column that this one shows, when it is one (sql-intellisense.md §7.4). */
  readonly card?: () => string;
}

export interface ResultColumns {
  readonly columns: readonly ResultColumn[];
  /** `false` when columns are missed. */
  readonly complete: boolean;
  /** The number of columns before the first missed one: only their positions are certain. */
  readonly leading: number;
  /** `false` when the columns may stand in another order in the catalog (§2.4). */
  readonly ordered: boolean;
  /** The list is that of a system view: a revision of the database may have other columns. */
  readonly revisable?: true;
}

/** A view or table of the reference catalogs, such as `SYS.M_TABLES` (sql-intellisense.md §7). */
export interface SystemView {
  /** With its schema, the view's name quoted when it needs quotes: `SYS.M_TABLES`. */
  readonly name: string;
  /** The schema and the name of the catalog entry, as they are: `SYS`, `M_TABLES`. */
  readonly schema: string;
  readonly view: string;
  /** Absent when the catalog lists no columns, or none of the target platforms has the view. */
  readonly result?: ResultColumns;
  readonly card: () => string;
}

/** Gives the system view that a reference names (sql-intellisense.md §7.3). */
export type SystemViewReader = (ref: ObjectReference) => SystemView | undefined;

/** What the diagnostics rely on of `result`: nothing that a revision of a system view may change (type-rules.md §6.4). */
export function reliableColumns(result: ResultColumns): ResultColumns {
  return {
    ...result,
    complete: result.complete && !result.revisable,
    columns: result.columns.map((c) => (c.certainType === undefined ? c : { ...c, type: c.certainType, sqlType: c.certainType })),
  };
}

/** Gives the columns of what a query reads, or `undefined` when they are not known. */
export interface QueryReader {
  /** The object that a reference names, as `source`. */
  readonly object: (ref: ObjectReference, source: QuerySource) => ResultColumns | undefined;
  /** The table variable whose reference starts at an offset. */
  readonly variable?: (start: number) => ResultColumns | undefined;
  /** The type of an expression, `''` when it is not known. `column` gives the type of a column that it names, both as SQL text. */
  readonly expression?: (e: SelectExpression, column: (name: string, qualifier: string | undefined) => string | undefined) => string;
}

/** The columns of the `WITH` queries that are visible, by name; `undefined` for one whose columns are not known. */
export type CteColumns = ReadonlyMap<string, ResultColumns | undefined>;

/** `o.columns` as the result of reading `o`. `cds`: the types are CDS types. `complete`: the list misses none. */
export function columnsOfObject(o: IndexedObject, cds: boolean, complete: boolean): ResultColumns | undefined {
  if (!o.columns) return undefined;
  const columns = o.columns.map((column): ResultColumn => {
    const sqlType = cds ? column.sqlType : column.type;
    return { name: column.name, type: column.type, ...(sqlType !== undefined ? { sqlType } : {}), ...(column.hidden ? { hidden: true } : {}), ...(column.certainType !== undefined ? { certainType: column.certainType } : {}), origin: { object: o, column } };
  });
  return { columns, complete, leading: complete ? columns.length : 0, ordered: o.columnsOrdered !== false, ...(o.columnsRevisable ? { revisable: true } : {}) };
}

/** The columns of `result` under the names of a column list, which names them by position. */
export function withColumnList(result: ResultColumns | undefined, names: readonly string[] | undefined): ResultColumns | undefined {
  if (!names) return result;
  const columns = names.map((name, i): ResultColumn => {
    const from = result && result.ordered && i < result.leading ? result.columns[i] : undefined;
    return from ? { ...shown(from), name, renamed: true } : { name, type: '', sqlType: '' };
  });
  return { columns, complete: true, leading: columns.length, ordered: true };
}

/** `visible` with the queries of a `WITH` clause, each of which may read those before it. */
export function cteColumns(ctes: readonly QueryCte[], visible: CteColumns, read: QueryReader): CteColumns {
  if (ctes.length === 0) return visible;
  const out = new Map(visible);
  for (const c of ctes) out.set(c.name, withColumnList(queryColumns(c.query, out, read), c.columns));
  return out;
}

/** The columns of one item of a `FROM` clause. */
export function sourceColumns(source: QuerySource, visible: CteColumns, read: QueryReader): ResultColumns | undefined {
  const { ref, query } = source;
  let out: ResultColumns | undefined;
  if (query) out = queryColumns(query, visible, read);
  else if (ref) out = ref.schema === undefined && visible.has(ref.name) ? visible.get(ref.name) : read.object(ref, source);
  else if (source.variable !== undefined) out = read.variable?.(source.variable);
  return withColumnList(out, source.columns);
}

/** The items of `sources` that `qualifier` names: by what the query calls them, else by the name behind an alias. */
export function sourcesNamed<T extends QuerySource>(sources: readonly T[], qualifier: string): T[] {
  const called = sources.filter((s) => s.name === qualifier);
  return called.length > 0 ? called : sources.filter((s) => s.ref?.name === qualifier);
}

/** The columns that the query returns; `undefined` when nothing of them is known. */
export function queryColumns(query: QueryShape, visible: CteColumns, read: QueryReader): ResultColumns | undefined {
  const inner = cteColumns(query.ctes ?? [], visible, read);
  const results = query.branches.map((b) => ('items' in b ? selectColumns(b, inner, read) : queryColumns(b, inner, read)));
  const [first, ...others] = results;
  if (!first || others.length === 0) return first;
  // the first query gives the names; a type is certain when every query has it at the position
  const columns = first.columns.map((c, i): ResultColumn => {
    const same =
      !!c.sqlType && first.ordered && i < first.leading && others.every((o) => o?.ordered && i < o.leading && o.columns[i].sqlType === c.sqlType);
    const { origin, card: _card, certainType: _certain, ...plain } = c;
    // every query reads the same column of an object at the position: the result shows that column
    const shows = same && !!origin && others.every((o) => o!.columns[i].origin?.object === origin.object && o!.columns[i].origin?.column === origin.column);
    const rest: ResultColumn = shows ? { ...plain, origin } : plain;
    if (!same) return { ...rest, type: '', sqlType: '' };
    const read = [c, ...others.map((o) => o!.columns[i])];
    if (read.every((x) => x.certainType === undefined)) return rest;
    const certain = read.map((x) => x.certainType ?? x.sqlType);
    return { ...rest, certainType: certain.every((t) => t === certain[0]) ? certain[0] : '' };
  });
  return { ...first, columns };
}

/** A column that a query names: no longer hidden. */
function shown(column: ResultColumn): ResultColumn {
  const { hidden: _, ...rest } = column;
  return rest;
}

const BY_NAME = new WeakMap<ResultColumns, ReadonlyMap<string, ResultColumn[]>>();

/** The columns of `result` with a name. A query with many expressions looks up many. */
function columnsNamed(result: ResultColumns | undefined, name: string): readonly ResultColumn[] {
  if (!result) return [];
  const known = BY_NAME.get(result);
  if (known) return known.get(name) ?? [];
  const names = new Map<string, ResultColumn[]>();
  for (const c of result.columns) {
    const all = names.get(c.name);
    if (all) all.push(c);
    else names.set(c.name, [c]);
  }
  BY_NAME.set(result, names);
  return names.get(name) ?? [];
}

function selectColumns(select: SelectShape, visible: CteColumns, read: QueryReader): ResultColumns | undefined {
  if (select.document) return undefined;
  const known = new Map<QuerySource, ResultColumns | undefined>();
  const columnsOf = (s: QuerySource): ResultColumns | undefined => {
    if (!known.has(s)) known.set(s, sourceColumns(s, visible, read));
    return known.get(s);
  };
  const columns: ResultColumn[] = [];
  let leading = -1;
  let ordered = true;
  let revisable = false;
  const missed = (): void => {
    if (leading < 0) leading = columns.length;
  };
  /** The column that a name of the select list reads. */
  const columnNamed = (name: string, qualifier: string | undefined): ResultColumn | undefined => {
    const sources = qualifier === undefined ? select.sources : sourcesNamed(select.sources, qualifier);
    // a query that SAP HANA accepts has no ambiguous name, so one source with the column is the one that is read
    const hits = sources.flatMap((s) => columnsNamed(columnsOf(s), name));
    return hits.length === 1 ? shown(hits[0]) : undefined;
  };
  const typeOf = (e: SelectExpression): Pick<ResultColumn, 'type' | 'sqlType' | 'certainType' | 'calculated'> => {
    if (!read.expression) return { type: '', sqlType: '', calculated: true };
    let differs = false;
    const type = read.expression(e, (name, qualifier) => {
      const c = columnNamed(name, qualifier);
      if (c?.certainType !== undefined) differs = true;
      return c?.sqlType;
    });
    if (!differs) return { type, sqlType: type, calculated: true };
    const certain = read.expression(e, (name, qualifier) => {
      const c = columnNamed(name, qualifier);
      return c?.certainType ?? c?.sqlType;
    });
    return { type, sqlType: type, certainType: certain, calculated: true };
  };
  for (const item of select.items) {
    const at = item.start !== undefined ? { start: item.start, end: item.end } : {};
    if (item.kind === 'star') {
      const sources = item.qualifier === undefined ? select.sources : sourcesNamed(select.sources, item.qualifier);
      if (sources.length === 0) missed();
      for (const s of sources) {
        const from = columnsOf(s);
        if (from && !from.ordered) ordered = false;
        if (from?.revisable) revisable = true;
        if (columns.length + (from?.columns.length ?? 0) > MAX_COLUMNS) return undefined;
        for (const c of from?.columns ?? []) if (!c.hidden) columns.push({ ...c, ...at });
        if (!from?.complete) missed();
      }
      continue;
    }
    const from = item.from && columnNamed(item.from.column, item.from.qualifier);
    const single = item.expression ? typeOf(item.expression) : !item.from && !item.uncertain ? { sqlType: '' } : {};
    columns.push({ type: '', ...single, ...from, name: item.name ?? '', ...(item.aliased && from ? { renamed: true as const } : {}), ...at });
  }
  return { columns, complete: leading < 0, leading: leading < 0 ? columns.length : leading, ordered, ...(revisable ? { revisable } : {}) };
}

/** The names of the objects that the query reads, also below its top level; names of `WITH` queries among them. */
export function objectsRead(query: QueryShape): ObjectReference[] {
  const out: ObjectReference[] = [];
  const walk = (q: QueryShape): void => {
    for (const c of q.ctes ?? []) walk(c.query);
    for (const b of q.branches) {
      if (!('items' in b)) walk(b);
      else {
        for (const s of b.sources) {
          if (s.ref) out.push(s.ref);
          if (s.query) walk(s.query);
        }
      }
    }
  };
  walk(query);
  return out;
}

/** The query without offsets and spelling, as JSON: what decides its columns. */
export function queryKey(query: QueryShape): string {
  return JSON.stringify(query, (key, value: unknown) => (key === 'start' || key === 'end' || key === 'written' || key === 'alias' || key === 'variable' ? undefined : value));
}
