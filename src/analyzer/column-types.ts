/**
 * The type of a column that a condition of a query, `UPDATE`, `DELETE` or `MERGE INTO` names, for `HANA-PERF-013`
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`. The columns come from the workspace schema index, the tables that the text creates
 * itself, its table variables, and the subqueries and `WITH` queries of the statement.
 *
 * Spec: `docs/specs/diagnostics/performance-rules.md` §3 `HANA-PERF-013`, _LOB columns_. Pure TypeScript, no `vscode`
 * import.
 */
import type { Token } from '../formatter/tokenizer';
import { columnPlaceAt } from '../sql/column-scope';
import { cteColumns, sourceColumns, sourcesNamed, type QuerySource, type ResultColumns } from './query-columns';
import { normalizeNamePart } from './schema-index';
import type { CalleeSource } from './sqlscript-callees';
import { SqlScriptQueries } from './sqlscript-queries';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { sqlColumns, type SqlType } from './sqlscript-types';

/** A table reference with its columns, which are absent when they are not known. */
interface Table {
  readonly source: QuerySource;
  readonly result: ResultColumns | undefined;
}

/** What the names of one condition may read. */
interface ConditionScope {
  /** The tables of the statement, then those of the queries around it. */
  readonly tables: readonly (readonly Table[])[];
  /** Names that the select list gives its items, where a name may mean one of them. */
  readonly aliases: ReadonlySet<string>;
  /** The types that are read already, by the name as written. */
  readonly types: Map<string, SqlType | undefined>;
}

/** The type of `<column>` or `<qualifier>.<column>`, whose normalized names are given. */
function typeIn(tables: ConditionScope['tables'], column: string, qualifier: string | undefined): SqlType | undefined {
  for (const all of tables) {
    const named = qualifier === undefined ? undefined : new Set(sourcesNamed(all.map((t) => t.source), qualifier));
    const read = named ? all.filter((t) => named.has(t.source)) : all;
    const owners = read.filter((t) => t.result?.columns.some((c) => c.name === column));
    // SAP HANA rejects an ambiguous name, so a table whose columns are not known does not have it, too
    if (owners.length === 1) {
      const type = sqlColumns(owners[0].result!).columns.find((c) => c.name === column)?.type;
      return type?.kind === 'unknown' ? undefined : type;
    }
    // the name means a column of a query around this one only when no table here may have it
    if (owners.length > 1 || read.some((t) => !t.result?.complete)) return undefined;
    if (named && (named.size > 0 || all.some((t) => t.source.name === undefined && !t.source.query))) return undefined;
  }
  return undefined;
}

/**
 * Reads the type of `column`, the tokens of `<column>` or `<qualifier>.<column>` in the condition that starts at the
 * offset `condition`, outside its subqueries; `undefined` when it is not certain which column the name means, or which
 * type the column has.
 */
export function columnTypeReader(text: string, source: CalleeSource | undefined): (column: readonly Token[], condition: number) => SqlType | undefined {
  const table = sqlScriptSymbolsOf(text);
  const queries = new SqlScriptQueries(table, source);
  const code = table.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const indexOf = new Map(code.map((t, i) => [t.start, i]));
  // every name of a condition reads the same tables
  const scopes = new Map<number, ConditionScope | null>();

  const scopeAt = (start: number): ConditionScope | null => {
    const at = indexOf.get(start);
    const place = at === undefined ? null : columnPlaceAt(code, at);
    if (!place) return null;
    const ctes = cteColumns(place.ctes, new Map(), queries.read);
    return {
      tables: place.scopes.map((s) => s.sources.map((x) => ({ source: x, result: sourceColumns(x, ctes, queries.read) }))),
      aliases: place.clause === 'HAVING' ? place.scopes[0].aliases : new Set(),
      types: new Map(),
    };
  };

  return (column, condition) => {
    if (column.length !== 1 && column.length !== 3) return undefined;
    const name = column[column.length - 1];
    if (column.length === 1 && queries.mayBeVariable(name)) return undefined;
    let scope = scopes.get(condition);
    if (scope === undefined) scopes.set(condition, (scope = scopeAt(column[0].start)));
    if (!scope) return undefined;
    const written = normalizeNamePart(name.text);
    if (column.length === 1 && scope.aliases.has(written)) return undefined;
    const key = column.map((t) => t.text).join('');
    if (!scope.types.has(key)) scope.types.set(key, typeIn(scope.tables, written, column.length === 3 ? normalizeNamePart(column[0].text) : undefined));
    return scope.types.get(key);
  };
}
