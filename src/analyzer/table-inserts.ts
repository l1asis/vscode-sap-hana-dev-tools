/**
 * `HANA-LINT-412` for a table `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: an `INSERT`, `UPSERT` or `REPLACE` whose values or
 * query do not fit the column list or the table: a column named twice, more or fewer values than columns, a query that
 * returns another number of columns, and a value of known type that does not convert to its column's type. A literal
 * value is `HANA-LINT-408` / `409`'s, a `NULL` for a required column `HANA-LINT-427`'s (`null-writes.ts`).
 *
 * The same for the `INSERT` of `MERGE INTO`, and for the values of `SET` in `UPDATE` and `MERGE INTO` (§13.5).
 *
 * `sql-column-names.ts` finds the statements and their table. A column list decides alone what the statement must give;
 * without one, the table must be known, with the order of its columns. A column that the table does not have is
 * `HANA-LINT-415`. An insert into a table variable is `sqlscript-inserts.ts`.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §13.4, §13.5. Pure TypeScript, no `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import type { NullWriteChecker, WrittenTable } from './null-writes';
import type { ResultColumn } from './query-columns';
import { firstSelect, isAlias, isQuery } from './query-shape';
import { normalizeNamePart } from './schema-index';
import { closeOf, isName, splitTop, up } from './schema-tokens';
import { isPlaceholder } from './script-calls';
import type { Callees } from './sqlscript-callees';
import { countMessage, insertFinding, repeatedColumn, valueCountFinding, valueFinding, type InsertCount } from './sqlscript-inserts';
import { LiteralChecker } from './sqlscript-literals';
import type { SqlScriptSpan, SqlScriptSymbolTable } from './sqlscript-symbols';
import { createSqlScriptTyper, sqlColumns, type SqlColumnType, type SqlScriptTyper } from './sqlscript-types';
import { platformSet, type TargetPlatforms } from './target-platforms';
import type { AnalyzerDiagnostic } from './types';

/** Reads the queries of the text, by the indices of their code tokens. */
export interface InsertQueries {
  /** The number of columns that the query `[a, b)` returns, when it is known. */
  readonly count: (a: number, b: number) => number | undefined;
  /** The index after the query at `k`. */
  readonly end: (k: number) => number;
}

/** A string with a client's placeholder in it (`'&zone'`, `'${zone}'`), whose text is not known. */
const PLACEHOLDER_IN_STRING = /^\w?'[^]*(?:&\w|\$\{)/;

/** The columns that a statement fills, in the order of its values. */
interface FilledColumns extends InsertCount {
  /** The names that `n` values go to, when it is certain. */
  readonly names: (n: number) => readonly string[] | undefined;
}

const inList = (listed: readonly Token[]): FilledColumns => ({ min: listed.length, max: listed.length, names: () => listed.map((t) => normalizeNamePart(t.text)) });

/** An `INSERT`, `UPSERT` or `REPLACE` of a table, or the `INSERT` of `MERGE INTO`. */
export interface TableInsert extends WrittenTable {
  /** The first token after the table, or after the `INSERT` of `MERGE INTO`. */
  readonly start: number;
  /** A branch of `MERGE INTO`: it takes no query, and `HANA-LINT-427` does not read it (§28.3). */
  readonly merge?: true;
}

/** An assignment of a `SET` clause: the column of the changed table, and its value `[a, b)`. */
export interface ColumnAssignment {
  readonly column: Token;
  readonly a: number;
  readonly b: number;
}

/**
 * `true` when an operand of the item `[a, b)` stands right after another one (`2 30`): a `,` is missing, which the
 * syntax rules report, and the number of items is not certain. `names`: also a name after an operand, which no alias is.
 */
function lacksComma(code: readonly Token[], a: number, b: number, names: boolean): boolean {
  for (let i = a + 1; i < b; i++) {
    const prev = code[i - 1];
    const t = code[i];
    // `a.id b.id`
    if (names && isAlias(code, i - 1) && isAlias(code, i)) return true;
    if (!/^(?:number|string|var|qident)$/.test(prev.type) && prev.text !== ')') continue;
    if (/^(?:number|string|var)$/.test(t.type) || (names && isAlias(code, i))) return true;
  }
  return false;
}

export class TableInsertChecker {
  private readonly platforms: TargetPlatforms;
  private typer: SqlScriptTyper | undefined;
  private literals: LiteralChecker | undefined;

  constructor(
    private readonly table: SqlScriptSymbolTable,
    platforms: TargetPlatforms | undefined,
    private readonly callees: Callees,
    private readonly code: readonly Token[],
    private readonly queries: InsertQueries,
    private readonly nulls: NullWriteChecker,
    private readonly out: AnalyzerDiagnostic[]
  ) {
    this.platforms = platformSet(platforms);
  }

  check(insert: TableInsert): void {
    const { code } = this;
    const { start, shown, result } = insert;
    let k = start;
    let listed: readonly Token[] | undefined;
    if (code[k]?.text === '(' && !isQuery(code, k + 1, closeOf(code, k))) {
      listed = this.columnList(k + 1, closeOf(code, k));
      if (!listed || this.isRepeated(listed, shown)) return;
      const names = listed.map((t) => normalizeNamePart(t.text));
      // a column that the table does not have is HANA-LINT-415's
      if (result && !names.every((n) => result.columns.some((c) => c.name === n))) return;
      k = closeOf(code, k) + 1;
    }
    if (up(code[k]) === 'VALUES' && code[k + 1]?.text === '(') this.values(insert, listed, k + 1);
    else if (!insert.merge) {
      if (up(code[k]) === 'OVERRIDING') k += 3;
      this.query(insert, listed, k);
    }
  }

  /** Rows 5 and 7 of §13.3 for the assignments of one `SET` clause (§13.5); `update`: of `UPDATE`, not of `MERGE INTO`. */
  assignments(table: WrittenTable, assignments: readonly ColumnAssignment[], update: boolean): void {
    const { code } = this;
    const types = table.result && sqlColumns(table.result).columns;
    const seen = new Set<string>();
    for (const { column, a, b } of assignments) {
      const name = normalizeNamePart(column.text);
      if (seen.has(name)) this.out.push(insertFinding(column.start, column.end, `Column ${column.text} is set twice in this SET clause.`));
      seen.add(name);
      const type = types?.find((c) => c.name === name);
      if (type && a < b) this.value(table, type, column.text, { start: code[a].start, end: code[b - 1].end }, true, update);
    }
  }

  /** Row 5 of §13.3 and `HANA-LINT-408` / `409`: the value at `span` for `column`, which the message calls `shown`. */
  private value(table: WrittenTable, column: SqlColumnType, shown: string, span: SqlScriptSpan, set: boolean, update = false): void {
    this.literals ??= new LiteralChecker(this.table, this.platforms, this.callees, this.out);
    if (!PLACEHOLDER_IN_STRING.test(this.table.text.slice(span.start, span.end))) this.literals.check(column.type, span, update ? 'update' : 'sql');
    const finding = valueFinding(this.table, this.types(), this.platforms, { value: span, column, shown }, table.shown, set, update);
    if (finding) this.out.push(finding);
  }

  private types(): SqlScriptTyper {
    return (this.typer ??= createSqlScriptTyper(this.table, this.platforms, this.callees));
  }

  /** A client's placeholder in `[a, b)`, which may stand for several values, or the `{` of a JSON document. */
  private hasPlaceholder(a: number, b: number): boolean {
    for (let k = a; k < b; k++) if (isPlaceholder(this.code[k])) return true;
    return false;
  }

  /** The names of the column list `[a, b)`, each without its qualifier; `undefined` when an item is no name. */
  private columnList(a: number, b: number): Token[] | undefined {
    const { code } = this;
    const names: Token[] = [];
    if (this.hasPlaceholder(a, b)) return undefined;
    for (const [s, e] of splitTop(code, a, b)) {
      for (let i = s; i < e; i++) if ((i - s) % 2 === 0 ? !isName(code[i]) : code[i].text !== '.') return undefined;
      if ((e - s) % 2 === 0) return undefined;
      names.push(code[e - 1]);
    }
    return names.length > 0 && code[b - 1].text !== ',' ? names : undefined;
  }

  /** Row 2 of §13.3: reports each column that the list names again. */
  private isRepeated(listed: readonly Token[], shown: string): boolean {
    const seen = new Set<string>();
    for (const t of listed) {
      const name = normalizeNamePart(t.text);
      if (seen.has(name)) this.out.push(insertFinding(t.start, t.end, repeatedColumn(t.text, shown)));
      seen.add(name);
    }
    return seen.size < listed.length;
  }

  /**
   * The columns that a statement without a column list fills. `VALUES` gives none for a hidden column. A column that
   * the database fills, and a hidden one of a query, may have a value or none (§13.4).
   */
  private columnsInOrder({ object, result }: TableInsert, query: boolean): FilledColumns | undefined {
    if (!object?.columns || !result?.ordered) return undefined;
    const generated = new Set(object.columns.filter((c) => c.generated).map((c) => c.name));
    const all = result.columns.filter((c) => query || !c.hidden);
    const optional = (c: ResultColumn): boolean => generated.has(c.name) || c.hidden === true;
    const needed = all.filter((c) => !optional(c));
    const kinds = [...new Set(all.filter(optional).map((c) => (generated.has(c.name) ? 'generated' : 'hidden')))];
    const names = (n: number): string[] | undefined => (n === all.length ? all : n === needed.length ? needed : undefined)?.map((c) => c.name);
    return { min: needed.length, max: all.length, ...(kinds.length > 0 && { without: kinds.join(' or ') }), names };
  }

  /** Rows 3 – 5 of §13.3 for the value list that opens at `open`. */
  private values(insert: TableInsert, listed: readonly Token[] | undefined, open: number): void {
    const { code } = this;
    const close = closeOf(code, open);
    const items = splitTop(code, open + 1, close);
    if (items.length === 0 || this.hasPlaceholder(open, close) || items.some(([a, b]) => a >= b || lacksComma(code, a, b, true)) || code[close - 1].text === ',' || isQuery(code, open + 1, close)) return;
    const values = items.map(([a, b]): SqlScriptSpan => ({ start: code[a].start, end: code[b - 1].end }));
    const typer = this.types();
    // `VALUES (:row)`: how many values a row variable stands for is not stated
    if (values.some((v) => /^(?:row|table)$/.test(typer.typeOfRange(v.start, v.end).kind))) return;
    const want = listed ? inList(listed) : this.columnsInOrder(insert, false);
    if (!want) return;
    const count = valueCountFinding(values, { start: code[open].start, end: code[close].end }, want, listed ? undefined : insert.shown);
    if (count) {
      this.out.push(count);
      return;
    }
    const names = want.names(values.length);
    if (!insert.result || !names) return;
    const types = sqlColumns(insert.result).columns;
    values.forEach((value, i) => {
      const column = types.find((c) => c.name === names[i]);
      if (!column) return;
      const shown = listed ? listed[i].text : names[i];
      if (!insert.merge) this.nulls.check(insert, names[i], shown, ...items[i]);
      this.value(insert, column, shown, value, false);
    });
  }

  /** Row 6 of §13.3: the query at `k`, when there is one, returns another number of columns. */
  private query(insert: TableInsert, listed: readonly Token[] | undefined, k: number): void {
    const { code } = this;
    const want = listed ? inList(listed) : this.columnsInOrder(insert, true);
    if (!want || k >= code.length) return;
    const end = this.queries.end(k);
    if (!isQuery(code, k, end) || this.hasPlaceholder(k, end)) return;
    const first = firstSelect(code, k, end);
    // `SELECT a, FROM t`: an item is missing
    if (!first || first.list[1] <= first.list[0] || code[first.list[1] - 1].text === ',' || lacksComma(code, ...first.list, false)) return;
    const got = this.queries.count(k, end);
    if (got === undefined || (got >= want.min && got <= want.max)) return;
    const select = code[first.select];
    this.out.push(insertFinding(select.start, select.end, countMessage(want, listed ? undefined : insert.shown, `query returns ${got}`)));
  }
}
