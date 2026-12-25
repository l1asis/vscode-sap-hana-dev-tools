/**
 * `HANA-PERF-024`: a comparison that makes SAP HANA convert a string column for every row `[XSC]` `[XSA]` `[HDI]`
 * `[CLOUD]`. The types of columns come from the workspace schema index and from the text (`type-rules.md` §8.2, and those
 * of `sql-joins.ts` in a join); a comparison with a side whose type is not certain is not reported.
 *
 * Spec: `docs/specs/diagnostics/performance-rules.md` §3. Pure TypeScript, no `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import { forEachJoinQuery, inNestedQuery, type JoinQuery } from './sql-joins';
import { nameKey } from './sql-order-by';
import { comparisons, conditions, isPlainColumn, splitTop, type PerfStatement } from './sql-performance';
import { calleesOf, type CalleeSource } from './sqlscript-callees';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { createSqlScriptTyper, formatSqlType, type SqlScalarType, type SqlScriptTyper, type SqlType } from './sqlscript-types';
import type { TargetPlatforms } from './target-platforms';
import type { AnalyzerDiagnostic, CodeFixSuggestion } from './types';

const up = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');
const isString = (t: SqlType | undefined): t is SqlScalarType => t?.kind === 'scalar' && (t.name === 'VARCHAR' || t.name === 'NVARCHAR');
/** Numbers and datetime values have a higher precedence than strings (`type-rules.md` §7.4). */
const converts = (t: SqlType): t is SqlScalarType => t.kind === 'scalar' && (t.family === 'numeric' || t.family === 'datetime');

/** The values that the right side of a comparison holds: the bounds of `BETWEEN`, the list of `IN`. */
function operands(op: string, right: readonly Token[]): (readonly Token[])[] {
  if (op === 'BETWEEN') return splitTop(right, (t) => up(t) === 'AND');
  if (op !== 'IN') return [right];
  const first = up(right[1]);
  return first === 'SELECT' || first === 'WITH' || right[1]?.text === '(' ? [] : splitTop(right.slice(1, -1), (t) => t.text === ',');
}

/** The types of the columns in the `ON` and `WHERE` conditions of joins, by the start of their name token. */
function joinColumnTypes(queries: readonly JoinQuery[]): ReadonlyMap<number, SqlType> {
  const out = new Map<number, SqlType>();
  forEachJoinQuery(queries, (query) => {
    if (!query.statement || query.joins.sources.length < 2) return;
    const { toks, tree, level, names, columns } = query;
    if (!columns) return;
    const { joins, where } = query.joins;
    for (const [a, b] of [...joins.flatMap(({ on }) => (on ? [on] : [])), ...where]) {
      for (let i = a; i <= b; i++) {
        if ((toks[i].type !== 'word' && toks[i].type !== 'qident') || inNestedQuery(tree, i, level)) continue;
        const owner = names.ownerOf(i, columns);
        const type = owner === undefined ? undefined : columns.typeOf(owner, nameKey(toks[i]));
        if (type && type.kind !== 'unknown') out.set(toks[i].start, type);
      }
    }
  });
  return out;
}

export function checkImplicitConversions(
  text: string,
  statements: readonly PerfStatement[],
  queries: readonly JoinQuery[],
  platforms: TargetPlatforms | undefined,
  out: AnalyzerDiagnostic[],
  source?: CalleeSource
): void {
  let typer: SqlScriptTyper | undefined;
  let inJoins: ReadonlyMap<number, SqlType> | undefined;
  const typeOf = (side: readonly Token[]): SqlType => {
    const column = columnType(side);
    if (column) return column;
    typer ??= createSqlScriptTyper(sqlScriptSymbolsOf(text), platforms, calleesOf(sqlScriptSymbolsOf(text), source));
    return typer.typeOfRange(side[0].start, side[side.length - 1].end);
  };
  /** The type of a side that is only a column, not a variable. */
  const columnType = (side: readonly Token[]): SqlType | undefined =>
    isPlainColumn(side)
      ? ((inJoins ??= joinColumnTypes(queries)).get(side[side.length - 1].start) ??
        calleesOf(sqlScriptSymbolsOf(text), source).types.columnType(side[side.length - 1]))
      : undefined;

  for (const { tokens } of statements) {
    for (const condition of conditions(tokens)) {
      for (const { op, left, right } of comparisons(condition.tokens)) {
        if (op === 'LIKE' || left.length === 0 || right.length === 0) continue;
        const values = operands(op, right);
        const pairs = [...values.map((v) => [left, v] as const), ...(values.length === 1 && op !== 'IN' ? [[right, left] as const] : [])];
        for (const [column, value] of pairs) {
          if (value.length === 0) continue;
          const type = columnType(column);
          if (!isString(type)) continue;
          const other = typeOf(value);
          if (!converts(other)) continue;
          const name = column.map((t) => t.text).join('');
          const numbers = (op === '=' ? [value] : op === 'IN' ? values : []).filter((v) => v.length === 1 && /^\d+$/.test(v[0].text));
          const fixes: CodeFixSuggestion[] =
            numbers.length > 0
              ? [{
                  title: numbers.length > 1 ? 'Compare with strings (match this spelling only)' : `Compare with the string '${numbers[0][0].text}' (matches this spelling only)`,
                  kind: 'quickfix',
                  edits: numbers.map(([n]) => ({ start: n.start, end: n.end, newText: `'${n.text}'` })),
                }]
              : [];
          const what = other.literal && other.family === 'numeric' ? 'a number' : columnType(value) ? `a column of type ${formatSqlType(other)}` : `a value of type ${formatSqlType(other)}`;
          out.push({
            ruleId: 'HANA-PERF-024',
            category: 'performance',
            severity: 'information',
            message: `Column '${name}' of type ${formatSqlType(type)} is compared with ${what}, so SAP HANA converts the column for every row. Compare values of the column's type, or give both sides the same type.`,
            start: column[0].start,
            end: column[column.length - 1].end,
            fixes,
          });
          break;
        }
      }
    }
  }
}
