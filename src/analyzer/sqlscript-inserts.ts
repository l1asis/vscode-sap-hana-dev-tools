/**
 * `HANA-LINT-412`: an insert of a row of values into a table variable that does not fit its columns `[XSC]` `[XSA]`
 * `[HDI]` `[CLOUD]`: more or fewer values than columns, a column list that names a column the table variable does not
 * have or names one twice, and a value of known type that does not convert to its column's type.
 *
 * An insert into a table is `table-inserts.ts`, with the messages of this file.
 *
 * Reads `INSERT INTO :lt [(<columns>)] VALUES (...)` and `:lt[.(<columns>)].INSERT((...) [, <index>])` from the
 * SQLScript resolver, and checks only a table variable whose columns the typer knows (§6.2, §6.4). A literal value is
 * `HANA-LINT-408` / `409`'s (`sqlscript-literals.ts`), which take their target column from `insertTargets`.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §13.
 */
import { calleesOf, type CalleeSource } from './sqlscript-callees';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { symbolGuard, type SqlScriptSpan, type SqlScriptSymbolTable, type SqlScriptTableInsert } from './sqlscript-symbols';
import { conversionFailure, createSqlScriptTyper, formatSqlType, namesVariable, typeWord, withArticle, type SqlColumnType, type SqlScriptTyper, type SqlType } from './sqlscript-types';
import { platformSet, type TargetPlatforms } from './target-platforms';
import type { AnalyzerDiagnostic } from './types';

const RULE = 'HANA-LINT-412';

/** A value of an insert and the column it goes into. */
export interface InsertTarget {
  readonly value: SqlScriptSpan;
  readonly column: SqlColumnType;
  /** The column as the statement or the declaration names it. */
  readonly shown: string;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A finding of the rule. */
export const insertFinding = (start: number, end: number, message: string): AnalyzerDiagnostic => ({ ruleId: RULE, category: 'lint', severity: 'error', message, start, end, fixes: [] });

/** Row 2 of §13.3: the column `written` stands twice in the column list. `into`: the table as the message names it. */
export const repeatedColumn = (written: string, into: string): string => `Column ${written} is named twice in this insert into ${into}.`;

/** How many values an insert may give: a table may have columns that need none (§13.4). */
export interface InsertCount {
  readonly min: number;
  readonly max: number;
  /** What the columns are that need no value, as the message names them: `generated`. */
  readonly without?: string;
}

/** Rows 3, 4 and 6 of §13.3. `table`: what has the `want` columns, when no column list names them. */
export const countMessage = ({ min, max, without }: InsertCount, table: string | undefined, got: string): string =>
  `${table === undefined ? 'The column list names' : `${table} has`} ${plural(max, 'column')}, ${without ? `${max - min} of them ${without}, ` : ''}and this ${got}.`;

/** Rows 3 and 4 of §13.3: more or fewer `values` than `want`; `list` is the value list. */
export function valueCountFinding(values: readonly SqlScriptSpan[], list: SqlScriptSpan, want: InsertCount, table: string | undefined): AnalyzerDiagnostic | undefined {
  const got = values.length;
  if (got >= want.min && got <= want.max) return undefined;
  const message = countMessage(want, table, `insert gives ${plural(got, 'value')}`);
  return got > want.max ? insertFinding(values[want.max].start, values[got - 1].end, message) : insertFinding(list.start, list.end, message);
}

/**
 * Row 5 of §13.3: a value of known type that converts to the column's type on no target platform. `set`: a `SET`
 * clause gives the value (§13.5); `update`: the one of `UPDATE`, not of `MERGE INTO`.
 */
export function valueFinding(table: SqlScriptSymbolTable, typer: SqlScriptTyper, platforms: TargetPlatforms, { value: span, column, shown }: InsertTarget, into: string, set = false, update = false): AnalyzerDiagnostic | undefined {
  const target = column.type;
  if (target.kind !== 'scalar' || !target.name) return undefined;
  const value = typer.typeOfRange(span.start, span.end);
  // A literal is HANA-LINT-408's (§10.1).
  if (value.kind !== 'scalar' || value.literal) return undefined;
  // `UPDATE` sets a `TIME` column to 00:00:00 for a date (§13.5)
  if (update && value.name === 'DATE' && target.name === 'TIME') return undefined;
  const ofVariable = namesVariable(table, span);
  // A statement converts a CLOB variable to every type, also where an assignment does not (§13.3)
  if (ofVariable && (value.name === 'CLOB' || value.name === 'NCLOB')) return undefined;
  const why = conversionFailure(value, target, platforms, () => ofVariable);
  if (!why) return undefined;
  const what = set ? `Cannot set column ${shown} of ${into} to ${withArticle(typeWord(value))} value: it` : `Cannot insert ${withArticle(typeWord(value))} value into column ${shown} of ${into}, which`;
  return insertFinding(span.start, span.end, `${what} is declared as ${formatSqlType(target)}${set ? '. ' : ': '}${why}`);
}

/** The columns of the table variable an insert writes, when the typer knows them all. */
function columnsOf(typer: SqlScriptTyper, insert: SqlScriptTableInsert): readonly SqlColumnType[] | undefined {
  const t: SqlType = typer.typeOfSymbol(insert.symbol);
  return t.kind === 'table' && t.columns && t.columns.length > 0 && t.columnsComplete !== false ? t.columns : undefined;
}

/**
 * The column of every value of `insert` (type-rules.md §13.2), or `undefined` when they are not certain: the columns
 * of the table variable are not known, the column list is not read or names a column twice or one the table variable
 * does not have, the number of values differs from the number of columns, or there is no column list and the order of
 * the columns is not certain.
 */
export function insertTargets(text: string, typer: SqlScriptTyper, insert: SqlScriptTableInsert): InsertTarget[] | undefined {
  const columns = columnsOf(typer, insert);
  if (!columns || (insert.hasColumnList && !insert.columns)) return undefined;
  const t = typer.typeOfSymbol(insert.symbol);
  if (!insert.columns && t.kind === 'table' && t.columnsOrdered === false) return undefined;
  const targets: Array<{ column: SqlColumnType; shown: string }> = [];
  if (insert.columns) {
    const seen = new Set<string>();
    for (const c of insert.columns) {
      const column = columns.find((k) => k.name === c.name);
      if (!column || seen.has(c.name)) return undefined;
      seen.add(c.name);
      targets.push({ column, shown: text.slice(c.start, c.end) });
    }
  } else {
    for (const column of columns) targets.push({ column, shown: column.name });
  }
  if (targets.length !== insert.values.length) return undefined;
  return targets.map((t, i) => ({ value: insert.values[i], ...t }));
}

class InsertChecker {
  private readonly typer: SqlScriptTyper;
  private readonly platforms: TargetPlatforms;

  constructor(
    private readonly table: SqlScriptSymbolTable,
    platforms: TargetPlatforms | undefined,
    typerSource: CalleeSource | undefined,
    private readonly out: AnalyzerDiagnostic[]
  ) {
    this.platforms = platformSet(platforms);
    this.typer = createSqlScriptTyper(table, this.platforms, calleesOf(table, typerSource));
  }

  run(): void {
    const certain = symbolGuard(this.table);
    for (const insert of this.table.tableInserts) {
      if (!certain(insert.symbol)) continue;
      const columns = columnsOf(this.typer, insert);
      if (!columns || (insert.hasColumnList && !insert.columns)) continue;
      const name = `'${this.table.text.slice(insert.start, insert.end)}'`;
      if (this.columnList(insert, columns, name)) continue;
      const want = insert.columns?.length ?? columns.length;
      const count = valueCountFinding(insert.values, insert.list, { min: want, max: want }, insert.columns ? undefined : `Table variable ${name}`);
      if (count) {
        this.out.push(count);
        continue;
      }
      for (const t of insertTargets(this.table.text, this.typer, insert) ?? []) {
        const value = valueFinding(this.table, this.typer, this.platforms, t, name);
        if (value) this.out.push(value);
      }
    }
  }

  /** Rows 1 and 2 of §13.3: a column the table variable does not have, a column named twice. `true` on a finding. */
  private columnList(insert: SqlScriptTableInsert, columns: readonly SqlColumnType[], name: string): boolean {
    let found = false;
    const seen = new Set<string>();
    for (const c of insert.columns ?? []) {
      const written = this.table.text.slice(c.start, c.end);
      if (!columns.some((k) => k.name === c.name)) {
        this.out.push(insertFinding(c.start, c.end, `Table variable ${name} has no column ${written}.`));
        found = true;
      } else if (seen.has(c.name)) {
        this.out.push(insertFinding(c.start, c.end, repeatedColumn(written, name)));
        found = true;
      }
      seen.add(c.name);
    }
    return found;
  }
}

/**
 * Adds the `HANA-LINT-412` findings of `text` to `out` (type-rules.md §13). `source`: the workspace schema index, for
 * the columns of table types, tables and views of other files (§6.4).
 */
export function checkTableInserts(text: string, platforms: TargetPlatforms | undefined, out: AnalyzerDiagnostic[], source?: CalleeSource): void {
  const table = sqlScriptSymbolsOf(text);
  if (table.tableInserts.length === 0) return;
  new InsertChecker(table, platforms, source, out).run();
}
