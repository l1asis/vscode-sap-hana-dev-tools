/**
 * `HANA-LINT-415`: a column name in the select list, the `WHERE` clause or an `ON` condition of a query that none of
 * the tables it may read has, and a column that `INSERT`, `UPDATE`, `UPSERT`, `REPLACE`, `MERGE` or `DELETE` names in
 * the table it changes `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Walks every query of the text with the tables of its `FROM` clause and of the queries around it, and every statement
 * that changes a table with that table. Their columns come from the workspace schema index, the `WITH` queries and
 * subqueries of the statement (`query-columns.ts`), and the table variables (`table-variable-columns.ts`). Stays silent
 * when one table that may have the name is not known in full.
 *
 * The same walk gives `HANA-LINT-420`: a qualifier that names no table of the query, a position of `ORDER BY` past the
 * select list, and the numbers of columns of a union and of a view. It hands every query to `sql-grouping.ts` for
 * `HANA-LINT-419` and the aggregate functions of `HANA-LINT-420`, with what its names stand for. A name without a
 * qualifier that several tables have is `HANA-LINT-421` (`ambiguous-columns.ts`). The values and the query of an
 * `INSERT`, `UPSERT` or `REPLACE`, and what `UPDATE` and `MERGE INTO` write, go to `table-inserts.ts` for
 * `HANA-LINT-412`, and the values of `UPDATE` to `null-writes.ts` for `HANA-LINT-427`.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §16, §21, §22. Pure TypeScript, no `vscode` import.
 */
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { indexFrom } from '../formatter/token-search';
import { ambiguousColumn, certainlyHas, givenAliases, isAmbiguousResult, joinedTables, mergesColumns, type JoinedTables } from './ambiguous-columns';
import { isClauseWordColumn } from './clause-columns';
import { isColumnName, openParen, type Paren } from './column-slots';
import { SYS_FUNCTIONS } from './function-signatures';
import {
  BODY_STATEMENT_WORDS,
  CLOUD_RESERVED,
  COLUMN_SLOT_PREV,
  DDL_KEYWORDS,
  DML_WRITE_KEYWORDS,
  EXPR_PREFIX_WORDS,
  JOIN_STARTERS,
  QUERY_CLAUSES,
  RESERVED_OPERANDS,
  SELECT_PREFIX_OP_WORDS,
  SET_OPERATORS,
} from './keyword-sets';
import { NullWriteChecker, type WrittenTable } from './null-writes';
import { cteColumns, queryColumns, sourceColumns, sourcesNamed, type CteColumns, type QueryShape, type QuerySource, type ResultColumns, type SelectItem, type SelectShape } from './query-columns';
import { fromSources, isAlias, isQuery, readCtes, readQuery, readSelect } from './query-shape';
import { normalizeNamePart, quoteNamePart, type SchemaIndex } from './schema-index';
import { closeOf, isName, readName, splitTop, up } from './schema-tokens';
import { checkGrouping, misplacedAggregates, readClauses, type ColumnReference } from './sql-grouping';
import type { Callees, CalleeSource } from './sqlscript-callees';
import { SqlScriptQueries } from './sqlscript-queries';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import type { SqlScriptSymbolTable } from './sqlscript-symbols';
import { replacementFor } from './sqlscript-type-names';
import { associationsAt } from './schema-relations';
import { TableInsertChecker, type ColumnAssignment } from './table-inserts';
import type { TargetPlatforms } from './target-platforms';
import { viewDefinitionAt } from './table-definitions';
import { namePartDistance } from './typo';
import type { AnalyzerDiagnostic, CodeFixSuggestion } from './types';

const RULE = 'HANA-LINT-415';
const SHAPE_RULE = 'HANA-LINT-420';

/** What the names of an expression are checked for: every rule, or every one but `HANA-LINT-415`. */
type CheckedNames = 'all' | 'tables' | 'none';

/** The tables that a name in one query may read. */
interface Scope {
  readonly sources: readonly QuerySource[];
  readonly ctes: CteColumns;
  /** Names that the select list gives its items, other than the name of the column an item reads. */
  readonly aliases: ReadonlySet<string>;
  /** A statement around a subquery whose tables are not read: it may have any column. */
  readonly open?: true;
  /** A statement that changes its first table: a name without a qualifier in its subqueries may be a column of it. */
  readonly changes?: true;
  /** The clauses of the query do not read: its text may hold names of another statement. */
  readonly unread?: true;
  /** The tokens of the `FROM` clause that `sources` were read from. */
  readonly from?: readonly [number, number];
  /** In an `ON` condition: the tables that it joins. */
  readonly joined?: readonly QuerySource[];
  /** A join of the query makes one column of two: no name is certain to be ambiguous. */
  readonly merges?: boolean;
  /** Every alias of the select list, also one that is the name of the column (`t.c AS c`). */
  readonly given?: ReadonlySet<string>;
  /** In `ORDER BY`: the select list, whose columns a name may mean. */
  readonly sorts?: readonly SelectItem[];
}

/** A query of a set operation, or the only one. */
interface Branch {
  /** Absent when it does not read. */
  readonly shape?: SelectShape | QueryShape;
  /** The index of its `SELECT` or `(`. */
  readonly at: number;
  /** `UNION` stands before it. */
  readonly union: boolean;
}

const NO_CTES: CteColumns = new Map();
const NO_ALIASES: ReadonlySet<string> = new Set();
const openScope = (ctes: CteColumns): Scope => ({ sources: [], ctes, aliases: new Set(), open: true });

/** Words before `INSERT`, `UPDATE`, `DELETE` or `REPLACE` that make it no statement: `CREATE OR REPLACE`, `FOR UPDATE`, triggers, privileges. */
const NO_STATEMENT_AFTER = /^(?:OR|FOR|ON|OF|BEFORE|AFTER|INSTEAD|GRANT|REVOKE)$/;
/**
 * `true` when the word `w` at `j`, on the level of a statement that changes a table and outside `CASE`, starts the next
 * statement: the statement does not end with `;`. Not `FOR PORTION OF`, `USING` of `MERGE`, a call (`REPLACE(...)`) or
 * a branch of `MERGE` (`THEN UPDATE`).
 */
const startsNext = (code: readonly Token[], j: number, w: string): boolean =>
  (BODY_STATEMENT_WORDS.has(w) || DDL_KEYWORDS.has(w)) && w !== 'CASE' && w !== 'FOR' && w !== 'USING' && code[j + 1]?.text !== '(' && up(code[j - 1]) !== 'THEN';
/** Words after the changed table that are no alias of it. */
const NO_TARGET_ALIAS = /^(?:OVERRIDING|HISTORY)$/;

/** Words that stand where an operand may, but are no column when they are not quoted. */
const isKeyword = (w: string): boolean =>
  RESERVED.has(w) ||
  CLOUD_RESERVED.has(w) ||
  RESERVED_OPERANDS.has(w) ||
  EXPR_PREFIX_WORDS.has(w) ||
  SELECT_PREFIX_OP_WORDS.has(w) ||
  COLUMN_SLOT_PREV.has(w) ||
  !!SYS_FUNCTIONS.get(w)?.some((f) => f.kind === 'niladic');

const columns = (count: number): string => (count === 1 ? '1 column' : `${count} columns`);

/** The one of `names` that is closest to the written one, when it is alone and stands in `names` once. */
function closest(written: string, names: readonly string[]): string | undefined {
  let best: { names: string[]; distance: number } | undefined;
  for (const name of new Set(names)) {
    const distance = name.toUpperCase() === written.toUpperCase() ? -1 : namePartDistance(written, name);
    if (distance === undefined || (best && distance > best.distance)) continue;
    if (best?.distance === distance) best.names.push(name);
    else best = { names: [name], distance };
  }
  return best?.names.length === 1 && names.filter((n) => n === best.names[0]).length === 1 ? best.names[0] : undefined;
}

class ColumnNameChecker {
  private readonly code: readonly Token[];
  private readonly callees: Callees;
  private readonly queries: SqlScriptQueries;
  private readonly known = new Map<QuerySource, ResultColumns | undefined>();
  /** The same with the columns of tables that are known in part. */
  private readonly partial = new Map<QuerySource, ResultColumns | undefined>();
  /** The tables next to each subquery of a `FROM` clause around the current one, which it does not read without `LATERAL`. */
  private readonly beside: (readonly QuerySource[])[] = [];
  private readonly inserts: TableInsertChecker;
  private readonly nulls: NullWriteChecker;

  constructor(
    private readonly table: SqlScriptSymbolTable,
    platforms: TargetPlatforms | undefined,
    source: CalleeSource | undefined,
    private readonly out: AnalyzerDiagnostic[]
  ) {
    this.code = table.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
    this.queries = new SqlScriptQueries(table, source);
    this.callees = this.queries.callees;
    const count = (a: number, b: number): number | undefined => this.columnCount(readQuery(this.code, a, b) ?? undefined, NO_CTES);
    this.nulls = new NullWriteChecker(table, this.code, out);
    this.inserts = new TableInsertChecker(table, platforms, this.callees, this.code, { count, end: (k) => this.queryEnd(k) }, this.nulls, out);
  }

  // ---- queries -------------------------------------------------------------------------------------------------------

  run(): void {
    const { code } = this;
    let depth = 0;
    /** The statement at the token changes a table, whose columns its subqueries may read. */
    let changes = false;
    /** The tables of that statement, when it reads, up to the index `until`. */
    let around: Scope | undefined;
    let until = 0;
    for (let k = 0; k < code.length; k++) {
      const t = code[k];
      const set = this.startsSet(k);
      if (t.text === '(' && !set) depth++;
      else if (t.text === ')') depth = Math.max(0, depth - 1);
      else if (t.text === ';') {
        depth = 0;
        changes = false;
      }
      if (k >= until) around = undefined;
      const w = up(t);
      if (!set && (!w || code[k - 1]?.text === '.')) continue;
      if (w === 'VIEW') this.viewColumns(k);
      if (DML_WRITE_KEYWORDS.has(w) && w !== 'INSERT') changes = true;
      const word = depth === 0 ? this.changeAt(k) : '';
      if (word) {
        until = this.statementEnd(k);
        around = this.change(k, until, word);
      }
      if (!set && !this.startsQuery(k)) continue;
      const outer = depth > 0 && changes && up(code[k - 2]) !== 'USING' ? [around ?? openScope(NO_CTES)] : [];
      k = Math.max(k, this.query(k, code.length, outer, NO_CTES) - 1);
    }
  }

  /** `true` when a query in parentheses starts at `k` that a set operator or an `ORDER BY` follows. */
  private startsSet(k: number): boolean {
    const { code } = this;
    if (code[k].text !== '(' || !/^(?:SELECT|WITH|\()$/.test(up(code[k + 1]) || (code[k + 1]?.text ?? ''))) return false;
    const close = closeOf(code, k);
    const after = up(code[close + 1]);
    return (SET_OPERATORS.has(after) || (after === 'ORDER' && up(code[close + 2]) === 'BY')) && isQuery(code, k + 1, close);
  }

  private startsQuery(k: number): boolean {
    const { code } = this;
    const w = up(code[k]);
    // `GRANT SELECT ON t TO u`, `GRANT INSERT, SELECT ON t TO u`
    if (w === 'SELECT') return up(code[k + 1]) !== 'ON' && code[k + 1]?.text !== ',' && code[k - 1]?.text !== ',';
    if (w !== 'WITH' || !isName(code[k + 1])) return false;
    // `WITH HINT (...)` and other options have no `AS (`
    const as = code[k + 2]?.text === '(' ? closeOf(code, k + 2) + 1 : k + 2;
    return up(code[as]) === 'AS' && code[as + 1]?.text === '(';
  }

  /** Checks the query at `i`, up to `end`; returns the index after it. */
  private query(i: number, end: number, outer: readonly Scope[], visible: CteColumns): number {
    const { code } = this;
    let ctes = visible;
    let j = i;
    if (up(code[j]) === 'WITH') {
      const read = readCtes(code, j, end);
      if (!read.value.closed) {
        // without the whole clause, the names of its queries would be taken for tables
        while (j < end && code[j].text !== ';') j++;
        return j;
      }
      let at = j + 1;
      for (const cte of read.value.ctes) {
        let open = at + 1;
        if (code[open].text === '(') open = closeOf(code, open) + 1;
        open++;
        const close = closeOf(code, open);
        this.query(open + 1, close, outer, ctes);
        ctes = cteColumns([cte], ctes, this.queries.read);
        at = close + 2;
      }
      j = read.next;
    }
    const branches: Branch[] = [];
    let orderBy: readonly [number, number] | undefined;
    let union = false;
    for (;;) {
      const at = j;
      if (up(code[j]) === 'SELECT' && j < end) {
        const read = this.select(j, end, outer, ctes);
        branches.push({ ...(read.shape ? { shape: read.shape } : {}), at, union });
        orderBy = read.orderBy;
        j = read.next;
      } else if (code[j]?.text === '(' && j < end) {
        const close = Math.min(closeOf(code, j), end);
        this.query(j + 1, close, outer, ctes);
        const shape = readQuery(code, j + 1, close);
        branches.push({ ...(shape ? { shape } : {}), at, union });
        // `( ... ) ORDER BY ...`
        for (j = close + 1; j < end && !SET_OPERATORS.has(up(code[j])) && code[j].text !== ';' && code[j].text !== ')'; j++) {
          if (code[j].text === '(') j = closeOf(code, j);
        }
        orderBy = readClauses(code, { value: { items: [], sources: [] }, list: [at, at], from: [close + 1, close + 1], next: Math.min(j, end) })?.orderBy;
      } else {
        this.results(branches, undefined, ctes);
        return Math.max(j, i + 1);
      }
      if (j >= end || !SET_OPERATORS.has(up(code[j]))) {
        this.results(branches, orderBy, ctes);
        return Math.min(j, end);
      }
      union = up(code[j]) === 'UNION';
      j++;
      if (up(code[j]) === 'ALL' || up(code[j]) === 'DISTINCT') j++;
    }
  }

  // ---- numbers of columns (§21.2) ------------------------------------------------------------------------------------

  /** The number of columns that a query returns; `undefined` when it is not known. */
  private columnCount(shape: SelectShape | QueryShape | undefined, ctes: CteColumns): number | undefined {
    const result = shape && queryColumns({ branches: [shape] }, ctes, this.queries.read);
    return result?.complete ? result.columns.length : undefined;
  }

  /** Checks the queries of a set operation against its first one, and the positions of the `ORDER BY` items `[a, b)` after the last. */
  private results(branches: readonly Branch[], orderBy: readonly [number, number] | undefined, ctes: CteColumns): void {
    const { code } = this;
    if (branches.length === 0 || (branches.length === 1 && !orderBy) || this.isConditional(branches[0].at)) return;
    const first = this.columnCount(branches[0].shape, ctes);
    if (first === undefined) return;
    for (const { shape, at, union } of branches) {
      const count = union ? this.columnCount(shape, ctes) : undefined;
      if (count === undefined || count === first) continue;
      const select = indexFrom(code, at, (t) => up(t) === 'SELECT');
      const message = `This query returns ${columns(count)}, but the first query of the set operation returns ${first}. The queries of a UNION must return the same number.`;
      this.shape(code[select], code[select], message);
    }
    for (const [s, e] of orderBy ? splitTop(code, ...orderBy) : []) {
      if (!/^\d+$/.test(code[s].text) || (e - s > 1 && !/^(?:ASC|DESC|NULLS|COLLATE)$/.test(up(code[s + 1])))) continue;
      const position = Number(code[s].text);
      if (position < 1 || position > first) this.shape(code[s], code[s], `ORDER BY ${code[s].text} names no column: the query returns ${first}.`);
    }
  }

  /** Checks the column list of the view definition that has `VIEW` at `k` against its query. */
  private viewColumns(k: number): void {
    const { code } = this;
    const view = viewDefinitionAt(code, k);
    if (!view?.columns || associationsAt(code, view.query, view.end) >= 0 || !this.balanced(k, view.end)) return;
    const count = this.columnCount(readQuery(code, view.query, view.end) ?? undefined, NO_CTES);
    if (count === undefined || count === view.columns.length) return;
    const { length } = view.columns;
    this.shape(view.columns[length > count ? count : 0], view.columns[length - 1], `The column list has ${length === 1 ? '1 name' : `${length} names`}, but the query of the view returns ${columns(count)}.`);
  }

  private shape(first: Token, last: Token, message: string, severity: 'error' | 'warning' = 'error', fixes: readonly CodeFixSuggestion[] = []): void {
    this.out.push({ ruleId: SHAPE_RULE, category: 'lint', severity, message, start: first.start, end: last.end, fixes: [...fixes] });
  }

  private isConditional(k: number): boolean {
    const routine = this.queries.routineAt(this.code[k].start);
    return !!routine && this.callees.isConditional(routine);
  }

  /** Checks the `SELECT` at `i`; returns the index of the token after it, and what it reads when it reads. */
  private select(i: number, end: number, outer: readonly Scope[], ctes: CteColumns): { next: number; shape?: SelectShape; orderBy?: readonly [number, number] } {
    const { code } = this;
    const read = readSelect(code, i, end);
    const { value, next, list, from } = read;
    if (!this.balanced(i, next)) return { next };
    const clauses = readClauses(code, read);
    const names = value.items.flatMap((item) => (item.kind === 'column' && item.name !== undefined && item.from?.column !== item.name ? [item.name] : []));
    const scopes: Scope[] = [from ? { sources: value.sources, ctes, aliases: new Set(names), from, merges: mergesColumns(code, ...from), given: givenAliases(value.items), ...(clauses ? {} : { unread: true as const }) } : openScope(ctes), ...outer];
    const checked = !!from && !this.isConditional(i);
    this.expression(list[0], list[1], scopes, checked ? 'all' : 'none', true);
    // `SELECT a, FROM t`: an item is missing
    const whole = code[list[1] - 1].text !== ',';
    if (!from) return { next, ...(whole ? { shape: value } : {}) };
    const setOperation = SET_OPERATORS.has(up(code[next])) || this.followsSetOperator(i);
    if (checked) {
      const isOwn = (c: ColumnReference): boolean => this.isOwn(c, scopes);
      if (clauses) this.out.push(...checkGrouping({ code, text: this.table.text, read, clauses, setOperation, isOwn, isKeyword }, outer.length > 0));
      // `x.*`
      for (const [s, e] of splitTop(code, ...list)) if (e - s === 3 && code[s + 1].text === '.' && code[s + 2].text === '*' && isName(code[s])) this.unknownQualifier(code[s], scopes);
    }
    this.from(from[0], from[1], scopes, outer, checked, joinedTables(code, from[0], from[1], value.sources));
    // the clauses after `FROM`
    for (let k = from[1]; k < next; ) {
      const clause = up(code[k]);
      let stop = k + 1;
      for (let depth = 0; stop < next; stop++) {
        const t = code[stop].text;
        if (t === '(' || t === '[') depth++;
        else if (t === ')' || t === ']') depth--;
        else if (depth === 0 && QUERY_CLAUSES.includes(up(code[stop])) && code[stop - 1].text !== '.' && !isClauseWordColumn(code, stop)) break;
      }
      const sorts = clause === 'ORDER' && !setOperation;
      const tables = clause === 'GROUP' || clause === 'HAVING' || sorts;
      const reads = sorts ? [{ ...scopes[0], sorts: value.items }, ...outer] : scopes;
      this.expression(k + 1, stop, reads, !checked ? 'none' : clause === 'WHERE' ? 'all' : tables ? 'tables' : 'none', false);
      k = stop;
    }
    return { next, ...(whole && clauses ? { shape: value, ...(clauses.orderBy ? { orderBy: clauses.orderBy } : {}) } : {}) };
  }

  /** `true` when a set operator stands before the `SELECT` at `i`. */
  private followsSetOperator(i: number): boolean {
    const before = up(this.code[i - 1]);
    return SET_OPERATORS.has(before === 'ALL' || before === 'DISTINCT' ? up(this.code[i - 2]) : before);
  }

  /** The `FROM` clause `[a, b)`: the `ON` conditions of its joins, whose tables `joins` gives, and the subqueries in it. */
  private from(a: number, b: number, scopes: readonly Scope[], outer: readonly Scope[], checked: boolean, joins: JoinedTables): void {
    const { code } = this;
    for (let k = a; k < b; k++) {
      const t = code[k];
      if (t.text === '(') {
        const close = closeOf(code, k);
        const lateral = up(code[k - 1]) === 'LATERAL';
        if (isQuery(code, k + 1, close)) {
          this.beside.push(lateral ? [] : scopes[0].sources);
          this.query(k + 1, close, lateral ? scopes : outer, scopes[0].ctes);
          this.beside.pop();
        } else if (!lateral && isName(code[k - 1]) && !/^(?:JOIN|FROM)$/.test(up(code[k - 1]))) {
          // the arguments of a table function, the column list of an alias
          this.expression(k + 1, close, [openScope(scopes[0].ctes), ...scopes], 'none', false);
        } else {
          // `(a JOIN b ON ...) AS j`: the condition reads `a` and `b`, which the query does not see
          const named = up(code[close + 1]) === 'AS' || isAlias(code, close + 1);
          const { ctes, aliases, unread, merges, given } = scopes[0];
          const sources = named ? fromSources(code, k + 1, close) : [];
          const inner: readonly Scope[] = named ? [{ sources, ctes, aliases, merges, given, ...(unread ? { unread } : {}) }, ...outer] : scopes;
          this.from(k + 1, close, inner, outer, checked, named ? joinedTables(code, k + 1, close, sources) : joins);
        }
        k = close;
      } else if (up(t) === 'ON' && code[k - 1]?.text !== '.') {
        let stop = k + 1;
        for (let depth = 0; stop < b; stop++) {
          const x = code[stop].text;
          if (x === '(' || x === '[') depth++;
          else if (x === ')' || x === ']') depth--;
          else if (depth === 0 && (x === ',' || (up(code[stop]) === 'ON' && code[stop - 1].text !== '.') || (JOIN_STARTERS.includes(up(code[stop])) && code[stop + 1]?.text !== '(' && code[stop - 1].text !== '.' && !isClauseWordColumn(code, stop)))) break;
        }
        this.expression(k + 1, stop, [{ ...scopes[0], joined: joins.get(k) ?? [] }, ...scopes.slice(1)], checked ? 'all' : 'none', false);
        if (checked && !scopes[0].unread) this.aggregates(k + 1, stop, scopes, 'on');
        k = stop - 1;
      }
    }
  }

  /** The aggregate functions in the condition `[a, b)` of `ON`, or in the `WHERE` or a `SET` value of a statement that changes a table. */
  private aggregates(a: number, b: number, scopes: readonly Scope[], clause: 'on' | 'change' | 'set'): void {
    const isOwn = (c: ColumnReference): boolean => this.isOwn(c, scopes);
    this.out.push(...misplacedAggregates({ code: this.code, isKeyword, ...(scopes.length > 1 ? { isOwn } : {}) }, [a, b], clause));
  }

  // ---- statements that change a table --------------------------------------------------------------------------------

  /** The word at `k` when it starts a statement that changes a table (§16.2), else `''`. */
  private changeAt(k: number): string {
    const { code } = this;
    const w = up(code[k]);
    if (!DML_WRITE_KEYWORDS.has(w)) return '';
    const prev = code[k - 1];
    if (prev?.text === ',' || NO_STATEMENT_AFTER.test(up(prev))) return '';
    const next = code[k + 1];
    // a table name: `GRANT UPDATE ON t`, `THEN UPDATE SET` of `MERGE` have none
    const table = next?.type === 'qident' || (next?.type === 'word' && !RESERVED.has(up(next)));
    const variable = next?.type === 'var' || (next?.text === ':' && code[k + 2]?.type === 'qident');
    switch (w) {
      case 'INSERT':
      case 'MERGE':
        return up(next) === 'INTO' ? w : '';
      case 'DELETE':
        return up(next) === 'FROM' || (up(next) === 'HISTORY' && up(code[k + 2]) === 'FROM') ? w : '';
      case 'UPDATE':
        return table || variable || up(next) === 'TOP' ? w : '';
      default:
        return table ? w : '';
    }
  }

  /** The index of the `;` that ends the statement at `k`, or of the word that starts the next one. */
  private statementEnd(k: number): number {
    const { code } = this;
    let depth = 0;
    let cases = 0;
    for (let j = k + 1; j < code.length; j++) {
      const t = code[j].text;
      if (t === '(' || t === '[') depth++;
      else if ((t === ')' || t === ']') && --depth < 0) return j;
      if (depth !== 0) continue;
      if (t === ';') return j;
      const w = up(code[j]);
      if (!w || code[j - 1].text === '.') continue;
      if (w === 'CASE') cases++;
      else if (w === 'END' && cases > 0) cases--;
      else if (cases === 0 && (w === 'END' || startsNext(code, j, w))) return j;
    }
    return code.length;
  }

  /** The index after the query at `k`: its set operations and the `SELECT` after its `WITH` clause belong to it. */
  private queryEnd(k: number): number {
    const { code } = this;
    // a query in parentheses is read from before the `(`
    let j = this.statementEnd(code[k].text === '(' ? k - 1 : k);
    if (up(code[k]) === 'WITH' && up(code[j]) === 'SELECT') j = this.statementEnd(j);
    while (up(code[j]) === 'SELECT' && this.followsSetOperator(j)) j = this.statementEnd(j);
    return j;
  }

  /** The index of the first `word` in `[a, b)` outside parentheses and `CASE ... END`, or `-1`. */
  private topWord(a: number, b: number, word: string): number {
    const { code } = this;
    let depth = 0;
    let cases = 0;
    for (let j = a; j < b; j++) {
      const t = code[j].text;
      if (t === '(' || t === '[') depth++;
      else if (t === ')' || t === ']') depth--;
      if (depth !== 0 || code[j - 1]?.text === '.') continue;
      const w = up(code[j]);
      if (w === 'CASE') cases++;
      else if (w === 'END' && cases > 0) cases--;
      else if (w === word && cases === 0) return j;
    }
    return -1;
  }

  /**
   * Checks the names of §16.2 that the statement `[k, end)` holds, whose first word is `word`. Returns the scope that
   * its subqueries read, when the statement reads; they are checked by `run`.
   */
  private change(k: number, end: number, word: string): Scope | undefined {
    const { code } = this;
    if (!this.balanced(k, end)) return undefined;
    const checked = !this.isConditional(k);
    switch (word) {
      case 'INSERT':
      case 'UPSERT':
      case 'REPLACE': {
        // `HANA-LINT-412` checks the column list of an insert into a table variable
        const target = this.changed(up(code[k + 1]) === 'INTO' ? k + 2 : k + 1, end, false);
        if (!target) return undefined;
        const scope = this.changing([target.source]);
        if (checked) {
          this.inserts.check({ ...this.written(target.source, scope), start: target.next });
        }
        let j = target.next;
        if (code[j]?.text === '(' && !isQuery(code, j + 1, closeOf(code, j))) {
          if (checked) for (const [a, b] of splitTop(code, j + 1, closeOf(code, j))) this.assigned(a, b, scope);
          j = closeOf(code, j) + 1;
        }
        // `UPSERT t VALUES (...) WHERE <condition>`; the `WHERE` of `UPSERT t SELECT ...` is the query's
        if (word !== 'INSERT' && up(code[j]) === 'VALUES' && code[j + 1]?.text === '(') {
          const where = closeOf(code, j + 1) + 1;
          if (up(code[where]) === 'WHERE') this.condition(where, end, scope, checked);
        }
        return word === 'INSERT' ? undefined : scope;
      }
      case 'UPDATE': {
        const at = up(code[k + 1]) === 'TOP' ? k + 3 : k + 1;
        const set = this.topWord(at, end, 'SET');
        if (set < 0) return undefined;
        const target = this.changed(at, set, true);
        const where = this.topWord(set + 1, end, 'WHERE');
        const hint = this.topWord(set + 1, end, 'WITH');
        const stop = Math.min(...[where, hint, end].filter((i) => i >= 0));
        // `UPDATE t SET ... FROM <sources>`, `UPDATE t FROM <sources> SET ...`: which table a name reads is not settled;
        // not `FOR PORTION OF APPLICATION_TIME FROM` and `IS DISTINCT FROM`
        for (let j = at; j < end; j++) {
          if (code[j].text === '(') j = closeOf(code, j);
          else if (up(code[j]) === 'FROM' && !/^(?:APPLICATION_TIME|DISTINCT)$/.test(up(code[j - 1])) && code[j - 1].text !== '.') {
            const sources = target ? this.updated(target.source, fromSources(code, j + 1, j < set ? set : stop)) : [];
            if (checked) this.assignedValues(set + 1, j < set ? stop : Math.min(j, stop), sources);
            return undefined;
          }
        }
        if (!target) return undefined;
        const scope = this.changing([target.source]);
        this.assignments(set + 1, stop, scope, checked, true);
        if (where >= 0) this.condition(where, end, scope, checked);
        return scope;
      }
      case 'DELETE': {
        const target = this.changed((up(code[k + 1]) === 'HISTORY' ? k + 2 : k + 1) + 1, end, true);
        if (!target) return undefined;
        const scope = this.changing([target.source]);
        const where = this.topWord(target.next, end, 'WHERE');
        if (where >= 0) this.condition(where, end, scope, checked);
        return scope;
      }
      default: {
        // MERGE INTO t USING s ON <condition> WHEN ...; `s` may join tables, whose `ON` conditions come first
        const using = this.topWord(k + 2, end, 'USING');
        const branches: number[] = [];
        for (let when = using < 0 ? -1 : this.topWord(using + 1, end, 'WHEN'); when >= 0; when = this.topWord(when + 1, end, 'WHEN')) branches.push(when);
        let on = -1;
        for (let j = using < 0 ? -1 : this.topWord(using + 1, branches[0] ?? end, 'ON'); j >= 0; j = this.topWord(j + 1, branches[0] ?? end, 'ON')) on = j;
        const target = on < 0 ? undefined : this.changed(k + 2, using, false);
        if (!target) return undefined;
        const scope = this.changing([target.source, ...fromSources(code, using + 1, on)]);
        if (checked) {
          this.expression(on + 1, branches[0] ?? end, [scope], 'all', false, false);
          this.aggregates(on + 1, branches[0] ?? end, [scope], 'on');
        }
        branches.forEach((when, n) => {
          const stop = branches[n + 1] ?? end;
          const then = this.topWord(when + 1, stop, 'THEN');
          if (then < 0) return;
          const operation = up(code[then + 1]);
          if (operation === 'UPDATE' && up(code[then + 2]) === 'SET') this.assignments(then + 3, stop, scope, checked, false);
          else if (operation === 'INSERT' && checked) {
            if (code[then + 2]?.text === '(') for (const [a, b] of splitTop(code, then + 3, closeOf(code, then + 2))) this.assigned(a, b, scope);
            this.inserts.check({ ...this.written(target.source, scope), start: then + 2, merge: true });
          }
        });
        return scope;
      }
    }
  }

  /** The scope of a statement that changes the first of `sources`. */
  private changing(sources: readonly QuerySource[]): Scope {
    return { sources, ctes: NO_CTES, aliases: NO_ALIASES, changes: true };
  }

  /**
   * The table that a statement changes, at `a`: a name, or with `variables` a table variable; its partition and alias,
   * before `end`. Returns the index after it.
   */
  private changed(a: number, end: number, variables: boolean): { source: QuerySource; next: number } | undefined {
    const { code } = this;
    const t = code[a];
    if (!t || a >= end) return undefined;
    let source: QuerySource;
    let j: number;
    const colon = t.text === ':' && code[a + 1]?.type === 'qident';
    if (t.type === 'var' || colon) {
      if (!variables) return undefined;
      const name = colon ? code[a + 1].text : t.text.slice(1);
      source = { variable: t.start, name: normalizeNamePart(name), written: `:${name}` };
      j = a + (colon ? 2 : 1);
    } else {
      const name = readName(code, a);
      if (!name || (t.type === 'word' && RESERVED.has(up(t)))) return undefined;
      const last = code[name.next - 1];
      const written = last.start === name.start ? last.text : quoteNamePart(name.full);
      source = { ref: { ...(name.schema !== undefined ? { schema: name.schema } : {}), name: name.full }, name: name.full, written };
      j = name.next;
    }
    const partition = (): void => {
      // `PARTITION (1)`; `INSERT INTO t PARTITION 1`
      if (up(code[j]) === 'PARTITION') j = code[j + 1]?.text === '(' ? closeOf(code, j + 1) + 1 : j + 2;
    };
    partition();
    const at = up(code[j]) === 'AS' ? j + 1 : j;
    if (at < end && isAlias(code, at) && !NO_TARGET_ALIAS.test(up(code[at]))) {
      source = { ...source, name: normalizeNamePart(code[at].text), written: code[at].text, alias: { start: code[at].start, end: code[at].end } };
      j = at + 1;
      partition();
    }
    return { source, next: j };
  }

  /** The table `source` that a statement writes, with what is certain of it. */
  private written(source: QuerySource, scope: Scope): WrittenTable {
    const shown = source.variable !== undefined ? this.variableLabel(source.variable) : this.label(source);
    return { shown, result: this.columnsOf(source, scope), object: this.queries.tableOf(source) };
  }

  /** The assignments `<column> = <value>, ...` of `SET` in `[a, b)`, each as `[start, index of the =, end)`; not `SET (<query>)`. */
  private assignmentsIn(a: number, b: number): [number, number, number][] {
    const { code } = this;
    return splitTop(code, a, b).flatMap(([s, e]): [number, number, number][] => {
      let eq = s;
      while (eq < e && code[eq].text !== '=') eq++;
      return eq >= e || code[s].text === '(' ? [] : [[s, eq, e]];
    });
  }

  /** The assignments of `SET` in `[a, b)`. `update`: of an `UPDATE`, where the values read the changed table. */
  private assignments(a: number, b: number, scope: Scope, checked: boolean, update: boolean): void {
    if (!checked) return;
    const [target] = scope.sources;
    const written = this.written(target, scope);
    const found: ColumnAssignment[] = [];
    for (const [s, eq, e] of this.assignmentsIn(a, b)) {
      const column = this.assigned(s, eq, scope);
      if (column) found.push({ column, a: eq + 1, b: e });
      if (!update) continue;
      if (column && target.ref) this.nulls.check(written, normalizeNamePart(column.text), column.text, eq + 1, e);
      this.expression(eq + 1, e, [scope], 'all', false, false);
      this.aggregates(eq + 1, e, [scope], 'set');
    }
    this.inserts.assignments(written, found, update);
  }

  /**
   * The assignments of `SET` in `[a, b)` of an `UPDATE ... FROM`, whose names are not checked. `sources`: the changed
   * table and what else the statement calls it; none when it is not certain.
   */
  private assignedValues(a: number, b: number, sources: readonly QuerySource[]): void {
    const scope = this.changing(sources);
    const found: ColumnAssignment[] = [];
    for (const [s, eq, e] of this.assignmentsIn(a, b)) {
      this.aggregates(eq + 1, e, [scope], 'set');
      const column = this.columnOf(s, eq, sources);
      if (column) found.push({ column, a: eq + 1, b: e });
    }
    if (sources.length > 0) this.inserts.assignments(this.written(sources[0], scope), found, true);
  }

  /**
   * The table that `UPDATE <target> ... FROM <from>` changes, followed by the item of `from` that is the same table:
   * `target` is the table itself or the alias of an item. None when it is not certain which (§13.5).
   */
  private updated(target: QuerySource, from: readonly QuerySource[]): QuerySource[] {
    const { ref } = target;
    if (!ref) return [target];
    // an item that is not read may have the alias
    if (from.some((s) => s.name === undefined && !s.query)) return [];
    const called = ref.schema === undefined ? from.filter((s) => s.alias && s.name === ref.name) : [];
    if (called.length > 0) return called.length === 1 && (called[0].ref || called[0].variable !== undefined) && !called[0].call ? called : [];
    const same = from.filter((s) => s.ref?.name === ref.name && s.ref.schema === ref.schema);
    return same.length === 1 ? [target, same[0]] : [target];
  }

  /** The column `[a, b)` of the changed table, which `sources` name: `c`, or `a.c` with the name or alias of the table. */
  private columnOf(a: number, b: number, sources: readonly QuerySource[]): Token | undefined {
    const { code } = this;
    const qualified = b - a === 3 && code[a + 1].text === '.' && isName(code[a]) && isName(code[a + 2]) && sourcesNamed(sources, normalizeNamePart(code[a].text)).length > 0;
    return qualified ? code[a + 2] : b - a === 1 && isName(code[a]) ? code[a] : undefined;
  }

  /** Checks the column `[a, b)` of the changed table; returns its name. */
  private assigned(a: number, b: number, scope: Scope): Token | undefined {
    const [target] = scope.sources;
    const name = this.columnOf(a, b, [target]);
    if (name) this.listed(name, target, scope);
    return name;
  }

  /** The column `name` of the changed table, where nothing but a column of it may stand. */
  private listed(name: Token, target: QuerySource, scope: Scope): void {
    const column = normalizeNamePart(name.text);
    if (column.startsWith('$')) return;
    const result = this.columnsOf(target, scope);
    if (result && !result.columns.some((c) => c.name === column)) this.report(name, column, [{ source: target, result }]);
  }

  /** The condition after the `WHERE` at `where`, up to `end` or a hint, as a query's `WHERE`; not `CURRENT OF <cursor>`. */
  private condition(where: number, end: number, scope: Scope, checked: boolean): void {
    const { code } = this;
    if (!checked || (up(code[where + 1]) === 'CURRENT' && up(code[where + 2]) === 'OF')) return;
    const hint = this.topWord(where + 1, end, 'WITH');
    const stop = hint >= 0 ? hint : end;
    this.expression(where + 1, stop, [scope], 'all', false, false);
    this.aggregates(where + 1, stop, [scope], 'change');
  }

  // ---- names ---------------------------------------------------------------------------------------------------------

  /**
   * The expressions of `[a, b)`: their subqueries, and the names that `checked` says. `list`: they are a select list.
   * `queries`: the subqueries are checked here; the statements that change a table leave them to `run`.
   */
  private expression(a: number, b: number, scopes: readonly Scope[], checked: CheckedNames, list: boolean, queries = true): void {
    const { code } = this;
    const parens: Paren[] = [];
    for (let k = a; k < b; k++) {
      const t = code[k];
      const top = parens[parens.length - 1];
      if (t.text === '(') {
        const close = closeOf(code, k);
        if (isQuery(code, k + 1, close)) {
          if (queries) this.query(k + 1, close, scopes, scopes[0].ctes);
          k = close;
        } else parens.push(openParen(code, k, a, isKeyword));
        continue;
      }
      if (t.text === ')') {
        parens.pop();
        continue;
      }
      if (t.text === ',' && top) top.argument++;
      if (t.text === '[') {
        // `customer[status = 'A'].name`: the names of the filter are columns of another entity, those of an index variables
        let close = k + 1;
        for (let depth = 1; close < b; close++) {
          if (code[close].text === '[') depth++;
          else if (code[close].text === ']' && --depth === 0) break;
        }
        if (queries) this.expression(k + 1, close, scopes, 'none', false);
        k = close;
        continue;
      }
      if (checked === 'none' || !isName(t) || code[k - 1]?.text === '.') {
        if (checked === 'all' && (t.type === 'var' || (t.text === ':' && code[k + 1]?.type === 'qident'))) k = this.variablePath(k, b, scopes);
        continue;
      }
      let last = k;
      while (last + 2 < b && code[last + 1].text === '.' && isName(code[last + 2])) last += 2;
      if (isColumnName(code, [k, last], [a, b], top, list && parens.length === 0, isKeyword)) {
        const parts = (last - k) / 2 + 1;
        if (parts === 1) this.bare(code[k], scopes, checked === 'all');
        else if (parts === 2) {
          const known = checked === 'all' ? this.qualified(normalizeNamePart(code[k].text), code[last], scopes, false) : this.isQualifier(normalizeNamePart(code[k].text), scopes);
          // `f(s.t)`: the argument may be a table
          const table = top?.tables && /^[(,]$/.test(code[k - 1].text) && /^[),]$/.test(code[last + 1]?.text ?? '');
          if (!known && !table) this.unknownQualifier(code[k], scopes);
        }
      }
      k = last;
    }
  }

  /** `:lt.c` at `k`, a column of a table variable of the `FROM` clause; returns the index of its last token. */
  private variablePath(k: number, b: number, scopes: readonly Scope[]): number {
    const { code } = this;
    const name = code[k].type === 'var' ? k : k + 1;
    const column = name + 2;
    if (column >= b || code[name + 1].text !== '.' || !isName(code[column])) return name;
    const next = column + 1 < b ? code[column + 1].text : '';
    // `:lt.c[1]` is a cell, `:lt.f(...)` a method
    if (next !== '[' && next !== '(' && next !== '.') {
      const text = code[name].type === 'var' ? code[name].text.slice(1) : code[name].text;
      this.qualified(normalizeNamePart(text), code[column], scopes, true);
    }
    return column;
  }

  // ---- columns -------------------------------------------------------------------------------------------------------

  private balanced(a: number, b: number): boolean {
    let depth = 0;
    for (let k = a; k < b; k++) {
      const t = this.code[k].text;
      if (t === '(' || t === '[') depth++;
      else if ((t === ')' || t === ']') && --depth < 0) return false;
    }
    return depth === 0;
  }

  /** The columns of an item of a `FROM` clause when every one is known by its name. */
  private columnsOf(source: QuerySource, scope: Scope): ResultColumns | undefined {
    if (!this.known.has(source)) {
      const result = this.partialColumns(source, scope);
      this.known.set(source, result?.complete && result.columns.length > 0 && result.columns.every((c) => c.name !== '') ? result : undefined);
    }
    return this.known.get(source);
  }

  /** The columns of an item of a `FROM` clause that are known, though the list may miss some. */
  private partialColumns(source: QuerySource, scope: Scope): ResultColumns | undefined {
    if (!this.partial.has(source)) this.partial.set(source, sourceColumns(source, scope.ctes, this.queries.read));
    return this.partial.get(source);
  }

  /** `true` when `qualifier` names a table of one of `scopes`, or may name one. */
  private isQualifier(qualifier: string, scopes: readonly Scope[]): boolean {
    return scopes.some((s) => s.open || s.sources.some((x) => x.name === undefined && !x.query) || sourcesNamed(s.sources, qualifier).length > 0);
  }

  /**
   * The column `name` of the table that `qualifier` names, in the innermost query that has one; `false` when none has.
   */
  private qualified(qualifier: string, name: Token, scopes: readonly Scope[], variable: boolean): boolean {
    const column = normalizeNamePart(name.text);
    if (column.startsWith('$')) return true;
    for (const scope of scopes) {
      const named = sourcesNamed(scope.sources, qualifier);
      // `:lt.c` names the variable itself, not a table of that name
      const sources = variable ? named.filter((s) => s.variable !== undefined) : named;
      // an item that is not read may have the name
      if (sources.length === 0 && !scope.open && scope.sources.every((s) => s.name !== undefined || s.query)) continue;
      const result = sources.length === 1 ? this.columnsOf(sources[0], scope) : undefined;
      if (result && !result.columns.some((c) => c.name === column)) this.report(name, column, [{ source: sources[0], result }]);
      return true;
    }
    return false;
  }

  /**
   * Reports the qualifier `name` when no table of `scopes` has the name (§21.2). `name.c` may still be a path through an
   * association, or into a document when the query reads one collection.
   */
  private unknownQualifier(name: Token, scopes: readonly Scope[]): void {
    const qualifier = normalizeNamePart(name.text);
    if (qualifier.startsWith('$') || this.queries.isVariableName(qualifier) || scopes.some((s) => s.unread || this.standsInFrom(qualifier, s)) || this.isQualifier(qualifier, scopes)) return;
    let known = true;
    for (const scope of scopes) {
      for (const source of scope.sources) {
        const starts = this.startsPath(source, qualifier, scope);
        if (starts || (starts === undefined && scope.sources.length === 1 && !source.alias && !source.query)) return;
        known &&= starts === false;
      }
    }
    const severity = known ? 'error' : 'warning';
    const shown = quoteNamePart(qualifier);
    if (this.beside.some((sources) => sourcesNamed(sources, qualifier).length > 0)) {
      this.shape(name, name, `${shown} stands next to this subquery in the FROM clause. A subquery reads the tables next to it only after LATERAL.`, severity);
      return;
    }
    const names = scopes.flatMap((s) => s.sources.flatMap((x) => (x.name !== undefined ? [x.name] : [])));
    const { text, fixes } = this.suggestion(name, qualifier, closest(qualifier, names));
    this.shape(name, name, `No table of this ${scopes[0].changes ? 'statement' : 'query'} is called ${shown}.${text}`, severity, fixes);
  }

  /**
   * `true` when the `FROM` clause of `scope` holds `name` as a word of its own: it may be the alias of a table that is
   * not read (`FROM c UNNEST $."items" AS "i"`, `FROM a JION b`).
   */
  private standsInFrom(name: string, { from }: Scope): boolean {
    const { code } = this;
    if (!from) return false;
    for (let k = from[0]; k < from[1]; k++) {
      if (code[k].text === '(') k = closeOf(code, k);
      else if (isName(code[k]) && code[k + 1]?.text !== '.' && code[k - 1].text !== '.' && normalizeNamePart(code[k].text) === name) return true;
    }
    return false;
  }

  /** `true` when `<name>.<part>` may be a path that starts at `source`, `false` when it is certain that it is none. */
  private startsPath(source: QuerySource, name: string, scope: Scope): boolean | undefined {
    if (source.variable !== undefined) return false;
    const result = this.partialColumns(source, scope);
    const starts = result?.columns.some((c) => c.name === name || c.name.startsWith(`${name}.`) || c.origin?.object.relations?.some((r) => r.name === name));
    return starts || (result?.complete ? false : undefined);
  }

  /**
   * A name without a qualifier, which may be a column of any table of the query or of those around it. `missing`: it is
   * reported when no table has it, not only when several have.
   */
  private bare(name: Token, scopes: readonly Scope[], missing: boolean): void {
    const column = normalizeNamePart(name.text);
    if (column.startsWith('$') || this.queries.mayBeVariable(name)) return;
    const read: { source: QuerySource; result: ResultColumns }[] = [];
    for (const scope of scopes) {
      if (scope.open || scope.aliases.has(column) || (scope.changes && scope !== scopes[0])) return;
      if (this.isAmbiguous(name, column, scopes, scope)) return;
      for (const source of scope.sources) {
        const result = source.name === column ? undefined : this.columnsOf(source, scope);
        if (!result || result.columns.some((c) => c.name === column)) return;
        read.push({ source, result });
      }
    }
    if (missing && read.length > 0) this.report(name, column, read, scopes[0].changes);
  }

  /** Reports `name` when several tables of `scope`, the innermost query that has the column, are certain to have it (§22). */
  private isAmbiguous(name: Token, column: string, scopes: readonly Scope[], scope: Scope): boolean {
    const { sources } = scope;
    if (scope.unread || scope.merges || scope.given?.has(column) || sources.some((s) => s.name === column)) return false;
    const holders = (scope.joined ?? sources).filter((s) => certainlyHas(this.partialColumns(s, scope), column));
    // no qualifier tells two tables of one name apart: `HANA-LINT-418` reports the second one
    if (new Set(holders.map((s) => s.name ?? s)).size < 2) return false;
    const has = (s: QuerySource): boolean | undefined => holders.includes(s) || (this.columnsOf(s, scope) ? false : undefined);
    if (scope.sorts && !isAmbiguousResult(column, scope.sorts, sources, has)) return false;
    const inner = scopes.slice(0, scopes.indexOf(scope));
    const usable = (qualifier: string): boolean => sourcesNamed(sources, qualifier).length === 1 && !this.isQualifier(qualifier, inner);
    this.out.push(ambiguousColumn(name, column, holders, usable));
    return true;
  }

  /** `true` when `reference` is certain to be a column of the first of `scopes`, not of a query around it or a variable. */
  private isOwn({ name, qualifier, variable }: ColumnReference, scopes: readonly Scope[]): boolean {
    const column = normalizeNamePart(name.text);
    if (column.startsWith('$')) return false;
    const [scope, ...outer] = scopes;
    if (qualifier !== undefined) {
      const sources = sourcesNamed(scope.sources, qualifier).filter((s) => !variable || s.variable !== undefined);
      if (sources.length !== 1) return false;
      const result = this.columnsOf(sources[0], scope);
      return !result || result.columns.some((c) => c.name === column);
    }
    if (this.queries.mayBeVariable(name) || scope.sources.some((s) => s.name === column)) return false;
    const results = scope.sources.map((s) => this.columnsOf(s, scope));
    return results.some((r) => r?.columns.some((c) => c.name === column)) || (outer.length === 0 && results.some((r) => !r));
  }

  // ---- findings ------------------------------------------------------------------------------------------------------

  private report(name: Token, column: string, read: readonly { source: QuerySource; result: ResultColumns }[], statement?: true): void {
    const who = read.length === 1 ? this.label(read[0].source) : `No table of this ${statement ? 'statement' : 'query'}`;
    const verb = read.length === 1 ? 'has no' : 'has a';
    const { text, fixes } = this.suggestion(name, column, closest(column, read.flatMap((r) => r.result.columns.map((c) => c.name))));
    this.out.push({
      ruleId: RULE,
      category: 'lint',
      severity: 'error',
      message: `${who} ${verb} column ${quoteNamePart(column)}.${text}`,
      start: name.start,
      end: name.end,
      fixes,
    });
  }

  /** The end of a message about the name `written`, stored as `name`, for which `close` may be meant, and its QuickFix. */
  private suggestion(written: Token, name: string, close: string | undefined): { readonly text: string; readonly fixes: CodeFixSuggestion[] } {
    if (close === undefined) return { text: '', fixes: [] };
    const sameLetters = close.toUpperCase() === name.toUpperCase();
    const why = !sameLetters ? '' : written.type === 'word' ? ' An unquoted name is stored in upper case.' : ' Names in another letter case are different names.';
    const newText = replacementFor(written, close);
    const edits = [{ start: written.start, end: written.end, newText }];
    return {
      text: `${why} Did you mean ${newText}?`,
      fixes: [{ title: `Replace '${written.text}' with '${newText}'`, kind: 'quickfix', isPreferred: true, edits }],
    };
  }

  /** The table variable whose reference starts at `start`, as messages name it. */
  private variableLabel(start: number): string {
    const symbol = this.callees.variables.symbolAt(start);
    return symbol ? `'${this.table.text.slice(symbol.nameStart, symbol.nameEnd)}'` : 'the table variable';
  }

  /** How a message names an item of a `FROM` clause. */
  private label(source: QuerySource): string {
    if (source.variable !== undefined) return `Table variable ${this.variableLabel(source.variable)}`;
    if (source.ref) return quoteNamePart(source.ref.name);
    return source.name !== undefined ? `Subquery ${quoteNamePart(source.name)}` : 'The subquery';
  }
}

/**
 * Adds the `HANA-LINT-415` and `HANA-LINT-419` – `421` findings of `text` to `out` (type-rules.md §16, §20 – §22), and
 * those of `HANA-LINT-412`, `408` and `409` for what a statement writes to a table (§13.4, §13.5) and of
 * `HANA-LINT-427` (§28). `source`: the workspace schema index, for the tables, views and table functions of other files
 * (§6.4).
 */
export function checkColumnNames(text: string, platforms: TargetPlatforms | undefined, out: AnalyzerDiagnostic[], source?: CalleeSource): void {
  if (!/\b(?:select|insert|update|upsert|replace|merge|delete)\b/i.test(text)) return;
  new ColumnNameChecker(sqlScriptSymbolsOf(text), platforms, source, out).run();
}

/**
 * Adds the `HANA-LINT-415` findings that only the catalog of the connected database gives, after those of
 * {@link checkColumnNames} (`docs/specs/connectivity/editor-catalog.md` §7).
 */
export function checkDatabaseColumns(text: string, platforms: TargetPlatforms | undefined, out: AnalyzerDiagnostic[], { index, connection }: { readonly index: SchemaIndex; readonly connection: string }, file?: string): void {
  // a file that is not read yet may define the object
  if (!index.complete) return;
  const found: AnalyzerDiagnostic[] = [];
  checkColumnNames(text, platforms, found, { index, ...(file !== undefined ? { file } : {}) });
  const known = new Set(out.filter((d) => d.ruleId === RULE).map((d) => d.start));
  for (const d of found) if (d.ruleId === RULE && !known.has(d.start)) out.push({ ...d, message: `${d.message} The columns come from the database of the connection ${connection}.` });
}
