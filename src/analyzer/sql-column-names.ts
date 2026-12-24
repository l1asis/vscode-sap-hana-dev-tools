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
 * Hands every query to `sql-grouping.ts` for `HANA-LINT-419`, with what its names stand for.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §16. Pure TypeScript, no `vscode` import.
 */
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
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
import { cteColumns, sourceColumns, sourcesNamed, type CteColumns, type QuerySource, type ResultColumns } from './query-columns';
import { fromSources, isAlias, isQuery, readCtes, readSelect, readSource } from './query-shape';
import { normalizeNamePart, quoteNamePart } from './schema-index';
import { closeOf, isName, readName, splitTop, up } from './schema-tokens';
import { checkGrouping, type ColumnReference } from './sql-grouping';
import type { Callees, CalleeSource } from './sqlscript-callees';
import { SqlScriptQueries } from './sqlscript-queries';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import type { SqlScriptSymbolTable } from './sqlscript-symbols';
import { replacementFor } from './sqlscript-type-names';
import { namePartDistance } from './typo';
import type { AnalyzerDiagnostic, CodeFixSuggestion } from './types';

const RULE = 'HANA-LINT-415';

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

class ColumnNameChecker {
  private readonly code: readonly Token[];
  private readonly callees: Callees;
  private readonly queries: SqlScriptQueries;
  private readonly known = new Map<QuerySource, ResultColumns | undefined>();

  constructor(
    private readonly table: SqlScriptSymbolTable,
    source: CalleeSource | undefined,
    private readonly out: AnalyzerDiagnostic[]
  ) {
    this.code = table.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
    this.queries = new SqlScriptQueries(table, source);
    this.callees = this.queries.callees;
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
      if (t.text === '(') depth++;
      else if (t.text === ')') depth = Math.max(0, depth - 1);
      else if (t.text === ';') {
        depth = 0;
        changes = false;
      }
      if (k >= until) around = undefined;
      const w = up(t);
      if (!w || code[k - 1]?.text === '.') continue;
      if (DML_WRITE_KEYWORDS.has(w) && w !== 'INSERT') changes = true;
      const word = depth === 0 ? this.changeAt(k) : '';
      if (word) {
        until = this.statementEnd(k);
        around = this.change(k, until, word);
      }
      if (!this.startsQuery(k)) continue;
      const outer = depth > 0 && changes && up(code[k - 2]) !== 'USING' ? [around ?? openScope(NO_CTES)] : [];
      k = Math.max(k, this.query(k, code.length, outer, NO_CTES) - 1);
    }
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
    for (;;) {
      if (up(code[j]) === 'SELECT' && j < end) j = this.select(j, end, outer, ctes);
      else if (code[j]?.text === '(' && j < end) {
        const close = Math.min(closeOf(code, j), end);
        this.query(j + 1, close, outer, ctes);
        // `( ... ) ORDER BY ...`
        for (j = close + 1; j < end && !SET_OPERATORS.has(up(code[j])) && code[j].text !== ';' && code[j].text !== ')'; j++) {
          if (code[j].text === '(') j = closeOf(code, j);
        }
      } else return Math.max(j, i + 1);
      if (j >= end || !SET_OPERATORS.has(up(code[j]))) return Math.min(j, end);
      j++;
      if (up(code[j]) === 'ALL' || up(code[j]) === 'DISTINCT') j++;
    }
  }

  /** Checks the `SELECT` at `i`; returns the index of the token after it. */
  private select(i: number, end: number, outer: readonly Scope[], ctes: CteColumns): number {
    const { code } = this;
    const read = readSelect(code, i, end);
    const { value, next, list, from } = read;
    if (!this.balanced(i, next)) return next;
    const names = value.items.flatMap((item) => (item.kind === 'column' && item.name !== undefined && item.from?.column !== item.name ? [item.name] : []));
    const scopes: Scope[] = [from ? { sources: value.sources, ctes, aliases: new Set(names) } : openScope(ctes), ...outer];
    const routine = this.queries.routineAt(code[i].start);
    const checked = !!from && !(routine && this.callees.isConditional(routine));
    this.expression(list[0], list[1], scopes, checked, true);
    if (!from) return next;
    if (checked) {
      const setOperation = SET_OPERATORS.has(up(code[next])) || this.followsSetOperator(i);
      const isOwn = (c: ColumnReference): boolean => this.isOwn(c, scopes);
      this.out.push(...checkGrouping({ code, text: this.table.text, read, setOperation, isOwn, isKeyword }));
    }
    this.from(from[0], from[1], scopes, outer, checked);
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
      this.expression(k + 1, stop, scopes, checked && clause === 'WHERE', false);
      k = stop;
    }
    return next;
  }

  /** `true` when a set operator stands before the `SELECT` at `i`. */
  private followsSetOperator(i: number): boolean {
    const before = up(this.code[i - 1]);
    return SET_OPERATORS.has(before === 'ALL' || before === 'DISTINCT' ? up(this.code[i - 2]) : before);
  }

  /** The `FROM` clause `[a, b)`: the `ON` conditions of its joins and the subqueries in it. */
  private from(a: number, b: number, scopes: readonly Scope[], outer: readonly Scope[], checked: boolean): void {
    const { code } = this;
    for (let k = a; k < b; k++) {
      const t = code[k];
      if (t.text === '(') {
        const close = closeOf(code, k);
        const lateral = up(code[k - 1]) === 'LATERAL';
        if (isQuery(code, k + 1, close)) this.query(k + 1, close, lateral ? scopes : outer, scopes[0].ctes);
        else if (!lateral && isName(code[k - 1]) && !/^(?:JOIN|FROM)$/.test(up(code[k - 1]))) {
          // the arguments of a table function, the column list of an alias
          this.expression(k + 1, close, [openScope(scopes[0].ctes), ...scopes], false, false);
        } else {
          // `(a JOIN b ON ...) AS j`: the condition reads `a` and `b`, which the query does not see
          const named = up(code[close + 1]) === 'AS' || isAlias(code[close + 1]);
          const inner = named ? [{ sources: fromSources(code, k + 1, close), ctes: scopes[0].ctes, aliases: scopes[0].aliases }, ...outer] : scopes;
          this.from(k + 1, close, inner, outer, checked);
        }
        k = close;
      } else if (up(t) === 'ON' && code[k - 1]?.text !== '.') {
        let stop = k + 1;
        for (let depth = 0; stop < b; stop++) {
          const x = code[stop].text;
          if (x === '(' || x === '[') depth++;
          else if (x === ')' || x === ']') depth--;
          else if (depth === 0 && (x === ',' || (JOIN_STARTERS.includes(up(code[stop])) && code[stop + 1]?.text !== '(' && code[stop - 1].text !== '.'))) break;
        }
        this.expression(k + 1, stop, scopes, checked, false);
        k = stop - 1;
      }
    }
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
    const routine = this.queries.routineAt(code[k].start);
    const checked = !(routine && this.callees.isConditional(routine));
    switch (word) {
      case 'INSERT':
      case 'UPSERT':
      case 'REPLACE': {
        // `HANA-LINT-412` checks the column list of an insert into a table variable
        const target = this.changed(up(code[k + 1]) === 'INTO' ? k + 2 : k + 1, end, false);
        if (!target) return undefined;
        const scope = this.changing([target.source]);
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
        // `UPDATE t FROM <sources> SET ...`: which table a name reads is not settled; `FOR PORTION OF APPLICATION_TIME FROM`
        for (let j = at; j < set; j++) {
          if (code[j].text === '(') j = closeOf(code, j);
          else if (up(code[j]) === 'FROM' && up(code[j - 1]) !== 'APPLICATION_TIME') return undefined;
        }
        const target = this.changed(at, set, true);
        if (!target) return undefined;
        const scope = this.changing([target.source]);
        const where = this.topWord(set + 1, end, 'WHERE');
        const hint = this.topWord(set + 1, end, 'WITH');
        this.assignments(set + 1, Math.min(...[where, hint, end].filter((i) => i >= 0)), scope, checked, true);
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
        // MERGE INTO t USING s ON <condition> WHEN ...
        const using = this.topWord(k + 2, end, 'USING');
        const on = using < 0 ? -1 : this.topWord(using + 1, end, 'ON');
        const target = on < 0 ? undefined : this.changed(k + 2, using, false);
        if (!target) return undefined;
        const [source] = readSource(code, using + 1, on);
        const scope = this.changing(source ? [target.source, source] : [target.source]);
        const branches: number[] = [];
        for (let when = this.topWord(on + 1, end, 'WHEN'); when >= 0; when = this.topWord(when + 1, end, 'WHEN')) branches.push(when);
        if (checked) this.expression(on + 1, branches[0] ?? end, [scope], true, false, false);
        branches.forEach((when, n) => {
          const stop = branches[n + 1] ?? end;
          const then = this.topWord(when + 1, stop, 'THEN');
          if (then < 0) return;
          const operation = up(code[then + 1]);
          if (operation === 'UPDATE' && up(code[then + 2]) === 'SET') this.assignments(then + 3, stop, scope, checked, false);
          else if (operation === 'INSERT' && code[then + 2]?.text === '(' && checked) {
            for (const [a, b] of splitTop(code, then + 3, closeOf(code, then + 2))) this.assigned(a, b, scope);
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
      source = { ref: { ...(name.schema !== undefined ? { schema: name.schema } : {}), name: name.full }, name: name.full };
      j = name.next;
    }
    const partition = (): void => {
      // `PARTITION (1)`; `INSERT INTO t PARTITION 1`
      if (up(code[j]) === 'PARTITION') j = code[j + 1]?.text === '(' ? closeOf(code, j + 1) + 1 : j + 2;
    };
    partition();
    const at = up(code[j]) === 'AS' ? j + 1 : j;
    if (at < end && isAlias(code[at]) && !NO_TARGET_ALIAS.test(up(code[at]))) {
      source = { ...source, name: normalizeNamePart(code[at].text), written: code[at].text };
      j = at + 1;
      partition();
    }
    return { source, next: j };
  }

  /** The assignments `<column> = <value>, ...` of `SET` in `[a, b)`; `values`: the values are checked as well. */
  private assignments(a: number, b: number, scope: Scope, checked: boolean, values: boolean): void {
    const { code } = this;
    if (!checked) return;
    for (const [s, e] of splitTop(code, a, b)) {
      let eq = s;
      while (eq < e && code[eq].text !== '=') eq++;
      // `SET (<query>)`
      if (eq >= e || code[s].text === '(') continue;
      this.assigned(s, eq, scope);
      if (values) this.expression(eq + 1, e, [scope], true, false, false);
    }
  }

  /** The column `[a, b)` of the changed table: `c`, or `a.c` with the name or alias of the table. */
  private assigned(a: number, b: number, scope: Scope): void {
    const { code } = this;
    const [target] = scope.sources;
    if (b - a === 3 && code[a + 1].text === '.' && isName(code[a]) && isName(code[a + 2])) {
      if (sourcesNamed([target], normalizeNamePart(code[a].text)).length === 1) this.listed(code[a + 2], target, scope);
    } else if (b - a === 1 && isName(code[a])) this.listed(code[a], target, scope);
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
    this.expression(where + 1, hint >= 0 ? hint : end, [scope], true, false, false);
  }

  // ---- names ---------------------------------------------------------------------------------------------------------

  /**
   * The expressions of `[a, b)`: their subqueries, and with `checked` the column names. `list`: they are a select list.
   * `queries`: the subqueries are checked here; the statements that change a table leave them to `run`.
   */
  private expression(a: number, b: number, scopes: readonly Scope[], checked: boolean, list: boolean, queries = true): void {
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
      if (!checked || !isName(t) || code[k - 1]?.text === '.') {
        if (checked && (t.type === 'var' || (t.text === ':' && code[k + 1]?.type === 'qident'))) k = this.variablePath(k, b, scopes);
        continue;
      }
      let last = k;
      while (last + 2 < b && code[last + 1].text === '.' && isName(code[last + 2])) last += 2;
      if (isColumnName(code, [k, last], [a, b], top, list && parens.length === 0, isKeyword)) {
        const parts = (last - k) / 2 + 1;
        if (parts === 1) this.bare(code[k], scopes);
        else if (parts === 2) this.qualified(normalizeNamePart(code[k].text), code[last], scopes, false);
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
      const result = sourceColumns(source, scope.ctes, this.queries.read);
      this.known.set(source, result?.complete && result.columns.length > 0 && result.columns.every((c) => c.name !== '') ? result : undefined);
    }
    return this.known.get(source);
  }

  /** The column `name` of the table that `qualifier` names, in the innermost query that has one. */
  private qualified(qualifier: string, name: Token, scopes: readonly Scope[], variable: boolean): void {
    const column = normalizeNamePart(name.text);
    if (column.startsWith('$')) return;
    for (const scope of scopes) {
      const named = sourcesNamed(scope.sources, qualifier);
      // `:lt.c` names the variable itself, not a table of that name
      const sources = variable ? named.filter((s) => s.variable !== undefined) : named;
      // an item that is not read may have the name
      if (sources.length === 0 && !scope.open && scope.sources.every((s) => s.name !== undefined || s.query)) continue;
      const result = sources.length === 1 ? this.columnsOf(sources[0], scope) : undefined;
      if (result && !result.columns.some((c) => c.name === column)) this.report(name, column, [{ source: sources[0], result }]);
      return;
    }
  }

  /** A name without a qualifier, which may be a column of any table of the query or of those around it. */
  private bare(name: Token, scopes: readonly Scope[]): void {
    const column = normalizeNamePart(name.text);
    if (column.startsWith('$') || this.queries.mayBeVariable(name)) return;
    const read: { source: QuerySource; result: ResultColumns }[] = [];
    for (const scope of scopes) {
      if (scope.open || scope.aliases.has(column) || (scope.changes && scope !== scopes[0])) return;
      for (const source of scope.sources) {
        const result = source.name === column ? undefined : this.columnsOf(source, scope);
        if (!result || result.columns.some((c) => c.name === column)) return;
        read.push({ source, result });
      }
    }
    if (read.length > 0) this.report(name, column, read, scopes[0].changes);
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
    const close = this.closest(column, read.map((r) => r.result));
    const sameLetters = close !== undefined && close.toUpperCase() === column.toUpperCase();
    const why = !sameLetters ? '' : name.type === 'word' ? ' An unquoted name is stored in upper case.' : ' Names in another letter case are different names.';
    const fixes: CodeFixSuggestion[] = [];
    let hint = '';
    if (close !== undefined) {
      const text = replacementFor(name, close);
      hint = ` Did you mean ${text}?`;
      fixes.push({ title: `Replace '${name.text}' with '${text}'`, kind: 'quickfix', isPreferred: true, edits: [{ start: name.start, end: name.end, newText: text }] });
    }
    this.out.push({
      ruleId: RULE,
      category: 'lint',
      severity: 'error',
      message: `${who} ${verb} column ${quoteNamePart(column)}.${why}${hint}`,
      start: name.start,
      end: name.end,
      fixes,
    });
  }

  /** The column closest to the written one, when it is one column alone and one table has it. */
  private closest(column: string, results: readonly ResultColumns[]): string | undefined {
    const count = new Map<string, number>();
    for (const r of results) for (const c of r.columns) count.set(c.name, (count.get(c.name) ?? 0) + 1);
    let best: { names: string[]; distance: number } | undefined;
    for (const name of count.keys()) {
      const distance = name.toUpperCase() === column.toUpperCase() ? -1 : namePartDistance(column, name);
      if (distance === undefined || (best && distance > best.distance)) continue;
      if (best?.distance === distance) best.names.push(name);
      else best = { names: [name], distance };
    }
    return best?.names.length === 1 && count.get(best.names[0]) === 1 ? best.names[0] : undefined;
  }

  /** How a message names an item of a `FROM` clause. */
  private label(source: QuerySource): string {
    if (source.variable !== undefined) {
      const symbol = this.callees.variables.symbolAt(source.variable)!;
      return `Table variable '${this.table.text.slice(symbol.nameStart, symbol.nameEnd)}'`;
    }
    if (source.ref) return quoteNamePart(source.ref.name);
    return source.name !== undefined ? `Subquery ${quoteNamePart(source.name)}` : 'The subquery';
  }
}

/**
 * Adds the `HANA-LINT-415` and `HANA-LINT-419` findings of `text` to `out` (type-rules.md §16, §20). `source`: the workspace schema index, for
 * the tables, views and table functions of other files (§6.4).
 */
export function checkColumnNames(text: string, out: AnalyzerDiagnostic[], source?: CalleeSource): void {
  if (!/\b(?:select|insert|update|upsert|replace|merge|delete)\b/i.test(text)) return;
  new ColumnNameChecker(sqlScriptSymbolsOf(text), source, out).run();
}
