/**
 * `HANA-LINT-419`: a column that a query with `GROUP BY` or an aggregate function reads for each group, though it is
 * neither grouped nor inside an aggregate function, and the aggregate functions of `HANA-LINT-420`: in `WHERE`, `ON`
 * and `GROUP BY`, and inside one another `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Checks one `SELECT`. The walk over the queries of a text, and what a name in one of them stands for, belong to
 * `sql-column-names.ts`, which calls it.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §20, §21. Pure TypeScript, no `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import { isClauseWordColumn } from './clause-columns';
import { isColumnName, openParen, type Paren } from './column-slots';
import { SYS_FUNCTIONS } from './function-signatures';
import { AGGREGATE_FUNCTIONS, CLAUSE_SYNTAX_CALLS, QUERY_CLAUSES } from './keyword-sets';
import { isQuery, type SelectRead } from './query-shape';
import { normalizeNamePart } from './schema-index';
import { closeOf, findTop, isName, splitTop, up } from './schema-tokens';
import type { AnalyzerDiagnostic, CodeFixSuggestion } from './types';

/** A column as the query names it: `c`, `t.c`, or `:lt.c` of a table variable. */
export interface ColumnReference {
  /** The token of its own name. */
  readonly name: Token;
  /** The name before it, normalized; absent without one. */
  readonly qualifier?: string;
  /** `:lt.c`. */
  readonly variable: boolean;
}

type Range = readonly [number, number];

/** The clauses of a `SELECT` after its `FROM` clause, each as the tokens after its first words. */
export interface SelectClauses {
  readonly where?: Range;
  readonly groupBy?: Range;
  readonly having?: Range;
  readonly orderBy?: Range;
}

/** What the checks need to know about the `SELECT`. */
export interface GroupingContext {
  readonly code: readonly Token[];
  readonly text: string;
  readonly read: SelectRead;
  readonly clauses: SelectClauses;
  /** The `SELECT` is part of a set operation: an `ORDER BY` after it sorts the result of all of them. */
  readonly setOperation: boolean;
  /** `true` when `reference` is certain to be a column of the tables of this query, and of none around it. */
  readonly isOwn: (reference: ColumnReference) => boolean;
  /** Words that are no column when they are not quoted. */
  readonly isKeyword: (word: string) => boolean;
}

/** A name or a token of an expression, in the form in which two expressions are compared. */
interface Unit {
  readonly key: string;
  /** The index after its last token. */
  readonly end: number;
  /** It is a name that is not called. */
  readonly name: boolean;
}

/** A column with its tokens `[start, end)`. */
interface Place extends ColumnReference {
  readonly start: number;
  readonly end: number;
}

interface Grouped {
  readonly columns: readonly ColumnReference[];
  /** The keys of each grouped expression that is no column. */
  readonly expressions: readonly (readonly string[])[];
  /** The names in those expressions. */
  readonly inside: ReadonlySet<string>;
}

/** `true` for a function that returns one value for each group: also the spatial ones (`ST_UnionAggr`). */
const isAggregate = (word: string): boolean => AGGREGATE_FUNCTIONS.has(word) || (/^ST_\w+AGGR$/.test(word) && SYS_FUNCTIONS.has(word));

/** `true` for a function that reads the rows of a group and is no aggregate function of the guides: the columns in its call need no `GROUP BY`. */
const readsRows = (word: string): boolean => CLAUSE_SYNTAX_CALLS.has(word) || word === 'ST_ASMVT';

const isVariable = (code: readonly Token[], k: number): boolean => code[k]?.type === 'var' || (code[k]?.text === ':' && code[k + 1]?.type === 'qident');

/** `true` when `GROUPING SETS`, `ROLLUP` or `CUBE` starts at `k`; all of them are reserved words. */
function isGroupingSet(code: readonly Token[], k: number): boolean {
  const word = up(code[k]);
  return word === 'ROLLUP' || word === 'CUBE' || (word === 'GROUPING' && up(code[k + 1]) === 'SETS');
}

/** `true` when an aggregate function is called at `k`, which may be a window function. */
const isAggregateCall = (code: readonly Token[], k: number): boolean => code[k + 1]?.text === '(' && code[k - 1]?.text !== '.' && isAggregate(up(code[k]));

/** The index after the window specification of the call at `k`; `-1` when it has none. */
function windowEnd(code: readonly Token[], k: number): number {
  let j = closeOf(code, k + 1) + 1;
  if (up(code[j]) === 'WITHIN' && up(code[j + 1]) === 'GROUP' && code[j + 2]?.text === '(') j = closeOf(code, j + 2) + 1;
  if (up(code[j + 1]) === 'NULLS') j += 2;
  if (up(code[j]) !== 'OVER') return -1;
  return code[j + 1]?.text === '(' ? closeOf(code, j + 1) + 1 : j + 2;
}

/** `true` when a `BY` in `[a, end)` follows neither `GROUP` nor `ORDER`: `GROP BY c` may group. */
function isMisspelledBy(code: readonly Token[], a: number, end: number): boolean {
  for (let k = findTop(code, a, end, 'BY'); k >= 0; k = findTop(code, k + 1, end, 'BY')) {
    if (!/^(?:GROUP|ORDER|CLUSTER)$/.test(up(code[k - 1])) && code[k - 1].text !== '.') return true;
  }
  return false;
}

/**
 * The clauses of a `SELECT` with a `FROM` clause; `undefined` when they do not read: the next statement follows without
 * a `;`, a word before `BY` is misspelled, or the query groups in a way that is not read (`GROUP CLUSTER BY`).
 */
export function readClauses(code: readonly Token[], { from, next: end }: SelectRead): SelectClauses | undefined {
  if (!from || findTop(code, from[0], end, 'SELECT') >= 0 || isMisspelledBy(code, from[0], end)) return undefined;
  const out: { where?: Range; groupBy?: Range; having?: Range; orderBy?: Range } = {};
  for (let k = from[1]; k < end; ) {
    const clause = up(code[k]);
    const by = up(code[k + 1]) === 'BY';
    let stop = k + 1;
    for (; stop < end; stop++) {
      if (clause === 'GROUP' && isGroupingSet(code, stop)) {
        // the options before the list may be words that start a clause: `ROLLUP LIMIT 2 WITH SUBTOTAL (a, b)`
        while (stop < end && code[stop].text !== '(') stop++;
      }
      if (code[stop]?.text === '(') stop = closeOf(code, stop);
      else if (QUERY_CLAUSES.includes(up(code[stop])) && code[stop - 1].text !== '.' && !isClauseWordColumn(code, stop)) break;
    }
    stop = Math.min(stop, end);
    if (clause === 'GROUP') {
      if (!by || out.groupBy) return undefined;
      out.groupBy = [k + 2, stop];
    } else if (clause === 'WHERE') out.where = [k + 1, stop];
    else if (clause === 'HAVING') out.having = [k + 1, stop];
    else if (clause === 'ORDER' && by) out.orderBy = [k + 2, stop];
    k = stop;
  }
  return out;
}

/** What reading the aggregate functions of an expression needs. */
type AggregateContext = Pick<GroupingContext, 'code' | 'isKeyword'> & {
  /** `true` when `reference` is certain to be a column of the query itself; absent when no query is around it. */
  readonly isOwn?: GroupingContext['isOwn'];
};

/**
 * The aggregate functions in `[a, b)` outside of subqueries: the index of each name with the names of the aggregate
 * functions around it. Left out: window functions, and one that may read a column of a query around this one, to which
 * it then belongs.
 */
function aggregateCalls(ctx: AggregateContext, a: number, b: number, around: readonly string[] = []): { readonly at: number; readonly around: readonly string[] }[] {
  const { code } = ctx;
  const out: { at: number; around: readonly string[] }[] = [];
  for (let k = a; k < b; k++) {
    if (code[k].text === '(' && isQuery(code, k + 1, closeOf(code, k))) k = closeOf(code, k);
    else if (code[k + 1]?.text === '(' && isName(code[k]) && windowEnd(code, k) >= 0) {
      const end = windowEnd(code, k);
      out.push(...aggregateCalls(ctx, k + 1, end));
      k = end - 1;
    } else if (isAggregateCall(code, k)) {
      const close = closeOf(code, k + 1);
      if (ownColumns(ctx, k + 2, close)) out.push({ at: k, around });
      out.push(...aggregateCalls(ctx, k + 2, close, [...around, up(code[k])]));
      k = close;
    }
  }
  return out;
}

/** `true` when every column in `[a, b)` is certain to be one of the query itself. */
function ownColumns({ code, isKeyword, isOwn }: AggregateContext, a: number, b: number): boolean {
  if (!isOwn) return true;
  for (let k = a; k < b; k++) {
    if (!isName(code[k]) || (code[k].type === 'word' && isKeyword(up(code[k])))) continue;
    let last = k;
    while (code[last + 1]?.text === '.' && isName(code[last + 2])) last += 2;
    if (code[last + 1]?.text !== '(' || last > k) {
      const qualifier = last > k ? { qualifier: normalizeNamePart(code[last - 2].text) } : {};
      if (last - k > 2 || !isOwn({ name: code[last], ...qualifier, variable: code[k - 1].text === ':' })) return false;
    }
    k = last;
  }
  return true;
}

/** `true` when an operand follows another one in `[a, b)`, as after a misspelled clause (`a = 1 HAVNG SUM(b) > 1`). */
function hasStrayWord({ code, isKeyword }: AggregateContext, a: number, b: number): boolean {
  const names = (t: Token): boolean => t.type === 'qident' || (t.type === 'word' && !isKeyword(up(t)));
  for (let k = a + 1; k < b; k++) {
    const prev = code[k - 1];
    if (names(code[k]) && (names(prev) || prev.type === 'number' || prev.type === 'string' || prev.text === ')')) return true;
  }
  return false;
}

const aggregateFinding = (t: Token, why: string): AnalyzerDiagnostic => ({
  ruleId: 'HANA-LINT-420',
  category: 'lint',
  severity: 'error',
  message: `'${up(t)}' ${why}`,
  start: t.start,
  end: t.end,
  fixes: [],
});

const NO_AGGREGATE = {
  where: 'cannot stand in WHERE, which picks the rows before they are grouped. A condition on a group belongs in HAVING.',
  change: 'cannot stand in WHERE, which picks single rows. Compute the value in a subquery.',
  set: 'cannot stand in SET, which computes a value for each row. Compute the value in a subquery.',
  on: 'cannot stand in an ON condition, which matches single rows. Compute the value in a subquery.',
  groupBy: 'cannot stand in GROUP BY, which forms the groups that aggregate functions read.',
} as const;

/** The aggregate functions of `[a, b)`, a clause where none may stand (§21.2); `change`: the `WHERE` of a statement that changes a table, `set`: a value of its `SET`. */
export function misplacedAggregates(ctx: AggregateContext, [a, b]: Range, clause: keyof typeof NO_AGGREGATE): AnalyzerDiagnostic[] {
  const calls = aggregateCalls(ctx, a, b).filter((c) => c.around.length === 0);
  return calls.length === 0 || hasStrayWord(ctx, a, b) ? [] : calls.map((c) => aggregateFinding(ctx.code[c.at], NO_AGGREGATE[clause]));
}

class GroupingChecker {
  readonly out: AnalyzerDiagnostic[] = [];
  private readonly code: readonly Token[];
  private grouped: Grouped = { columns: [], expressions: [], inside: new Set() };

  constructor(private readonly ctx: GroupingContext) {
    this.code = ctx.code;
  }

  run(): void {
    const { read, setOperation } = this.ctx;
    const { groupBy, having, orderBy } = this.ctx.clauses;
    if (!groupBy && !this.hasAggregate(read.list) && !(having && this.hasAggregate(having))) return;
    if (groupBy) {
      const grouped = this.readGroups(groupBy);
      if (!grouped) return;
      this.grouped = grouped;
    }
    this.selectList();
    if (having) this.expression(having, false, this.aliases());
    if (orderBy && !setOperation) this.sortItems(orderBy);
  }

  /** The aggregate functions in `WHERE` and `GROUP BY`, and those inside one another (§21.2). */
  aggregates(outer: boolean): void {
    const { code, isKeyword, isOwn, read } = this.ctx;
    const { where, groupBy, having, orderBy } = this.ctx.clauses;
    const ctx: AggregateContext = { code, isKeyword, ...(outer ? { isOwn } : {}) };
    if (where) this.out.push(...misplacedAggregates(ctx, where, 'where'));
    for (const item of (groupBy && this.groupItems(groupBy)) ?? []) this.out.push(...misplacedAggregates(ctx, item, 'groupBy'));
    // whether one function may stand in another when the query groups is not certain
    const least = groupBy ? 2 : 1;
    for (const range of [read.list, having, orderBy]) {
      if (!range) continue;
      for (const { at, around } of aggregateCalls(ctx, ...range)) {
        if (around.length < least) continue;
        this.out.push(aggregateFinding(code[at], `stands inside the aggregate function '${around[around.length - 1]}'. Compute the inner value in a subquery.`));
      }
    }
  }

  // ---- aggregate functions -------------------------------------------------------------------------------------------

  /** `true` when `[a, b)` calls an aggregate function that is no window function, outside of subqueries. */
  private hasAggregate([a, b]: Range): boolean {
    const { code } = this;
    for (let k = a; k < b; k++) {
      if (code[k].text === '(' && isQuery(code, k + 1, closeOf(code, k))) k = closeOf(code, k);
      else if (isAggregateCall(code, k) && windowEnd(code, k) < 0) return true;
    }
    return false;
  }

  /**
   * The index after the call at `k` when its columns are read from the rows of a group: an aggregate or window function,
   * or an unknown function with the syntax of one (`LIST(c ORDER BY d)`). Else the index after its name.
   */
  private rowsEnd(k: number): number {
    const { code } = this;
    const window = windowEnd(code, k);
    if (window >= 0) return window;
    const close = closeOf(code, k + 1);
    if (up(code[close + 1]) === 'WITHIN' && code[close + 3]?.text === '(') return closeOf(code, close + 3) + 1;
    return isAggregateCall(code, k) || readsRows(up(code[k])) || findTop(code, k + 2, close, 'ORDER') >= 0 ? close + 1 : k + 1;
  }

  // ---- GROUP BY ------------------------------------------------------------------------------------------------------

  /** What the `GROUP BY` list `[a, b)` groups; `undefined` when an item is missing or its meaning is not certain. */
  private readGroups([a, b]: Range): Grouped | undefined {
    const columns: ColumnReference[] = [];
    const expressions: string[][] = [];
    const inside = new Set<string>();
    const add = ([s, e]: Range): void => {
      const column = this.columnAt(s, e);
      if (column?.end === e) {
        columns.push(column);
        return;
      }
      const units = this.units(s, e);
      expressions.push(units.map((u) => u.key));
      for (const u of units) if (u.name) inside.add(u.key);
    };
    const items = a < b ? this.groupItems([a, b]) : undefined;
    if (!items) return undefined;
    for (const item of items) {
      add(item);
      // the guides do not say whether the name may be that of a select item
      const named = item[1] - item[0] === 1 ? this.selectItemNamed(this.code[item[0]]) : undefined;
      if (named) add(named);
    }
    return { columns, expressions, inside };
  }

  /** The grouped columns and expressions of the list `[a, b)`, through parentheses and grouping sets. */
  private groupItems([a, b]: Range): Range[] | undefined {
    const { code } = this;
    const out: Range[] = [];
    let start = a;
    const items: Range[] = [];
    // not `splitTop`, which leaves an empty item out
    for (let k = a; k <= b; k++) {
      if (k < b && code[k].text === '(') k = closeOf(code, k);
      else if (k === b || code[k].text === ',') {
        if (k === start) return undefined;
        items.push([start, k]);
        start = k + 1;
      }
    }
    for (const [s, e] of items) {
      let open = s;
      if (isGroupingSet(code, s)) while (open < e && code[open].text !== '(') open++;
      if (open >= e) return undefined;
      if (code[open].text === '(' && closeOf(code, open) === e - 1) {
        // `()` is the set of all rows
        if (open + 1 === e - 1) continue;
        // `((a, b) ORDER BY a)`
        const order = findTop(code, open + 1, e - 1, 'ORDER');
        const inner = this.groupItems([open + 1, order >= 0 ? order : e - 1]);
        if (!inner) return undefined;
        out.push(...inner);
      } else if (!this.readsAsItem(s, e)) return undefined;
      else out.push([s, e]);
    }
    return out;
  }

  /**
   * `false` for a number, which may be a constant or a position, for a keyword alone, and for a column that no operator
   * follows, such as one before a misspelled clause (`GROUP BY c HAVNG ...`).
   */
  private readsAsItem(s: number, e: number): boolean {
    const t = this.code[s];
    if (t.type === 'word' && this.ctx.isKeyword(up(t))) return e - s > 1;
    const column = this.columnAt(s, e);
    if (!column) return e - s > 1;
    return column.end === e || this.code[column.end].type === 'op' || /^[([.:]$/.test(this.code[column.end].text);
  }

  /** The expression of the select item that has the alias `name`, without the alias. */
  private selectItemNamed(name: Token): Range | undefined {
    if (!isName(name)) return undefined;
    const { value, list } = this.ctx.read;
    const key = normalizeNamePart(name.text);
    const n = value.items.findIndex((item) => item.kind === 'column' && item.aliased && item.name === key);
    if (n < 0) return undefined;
    const [s, e] = splitTop(this.code, ...list)[n];
    const end = up(this.code[e - 2]) === 'AS' ? e - 2 : e - 1;
    return end > s ? [s, end] : undefined;
  }

  // ---- expressions as text -------------------------------------------------------------------------------------------

  /** The name, function or token at `k`. Qualifiers are left out: `UPPER(t.c)` and `upper("C")` are one expression. */
  private unit(k: number): Unit {
    const { code } = this;
    const t = code[k];
    if (t.type !== 'word' && t.type !== 'qident') return { key: t.text === '!=' ? '<>' : t.text, end: k + 1, name: false };
    let last = k;
    while (code[last + 1]?.text === '.' && isName(code[last + 2])) last += 2;
    if (code[last + 1]?.text !== '(') return { key: normalizeNamePart(code[last].text), end: last + 1, name: true };
    // a call: `shape.ST_X()` keeps the column before it
    return { key: normalizeNamePart(t.text), end: k + 1, name: last > k };
  }

  private units(a: number, b: number): Unit[] {
    const out: Unit[] = [];
    for (let k = a; k < b; k = out[out.length - 1].end) out.push(this.unit(k));
    return out;
  }

  /** The index after the grouped expression that stands at `k`, before `b`; `-1` without one. */
  private groupedExpressionEnd(k: number, b: number): number {
    if (this.code[k - 1]?.text === '.') return -1;
    let best = -1;
    for (const keys of this.grouped.expressions) {
      let at = k;
      const same = keys.every((key) => {
        if (at >= b) return false;
        const unit = this.unit(at);
        at = unit.end;
        return unit.key === key;
      });
      if (same && at <= b) best = Math.max(best, at);
    }
    return best;
  }

  /** The column at `k`, before `b`: a name or a table variable with a name. */
  private columnAt(k: number, b: number): Place | undefined {
    const { code } = this;
    if (isVariable(code, k)) {
      const at = code[k].type === 'var' ? k : k + 1;
      if (at + 2 >= b || code[at + 1].text !== '.' || !isName(code[at + 2])) return undefined;
      const text = at === k ? code[k].text.slice(1) : code[at].text;
      return { name: code[at + 2], qualifier: normalizeNamePart(text), variable: true, start: k, end: at + 3 };
    }
    if (k >= b || !isName(code[k])) return undefined;
    let last = k;
    while (last + 2 < b && code[last + 1].text === '.' && isName(code[last + 2])) last += 2;
    return { name: code[last], ...(last > k ? { qualifier: normalizeNamePart(code[last - 2].text) } : {}), variable: false, start: k, end: last + 1 };
  }

  // ---- checked places ------------------------------------------------------------------------------------------------

  /** The names that the select list gives to something other than the column of that name. */
  private aliases(): ReadonlySet<string> {
    const { items } = this.ctx.read.value;
    return new Set(items.flatMap((item) => (item.kind === 'column' && item.name !== undefined && item.from?.column !== item.name ? [item.name] : [])));
  }

  private selectList(): void {
    const { value, list } = this.ctx.read;
    splitTop(this.code, ...list).forEach((range, n) => {
      const item = value.items[n];
      if (item.kind === 'star') {
        // with a `GROUP BY`, every column of the star may be grouped
        if (!this.ctx.clauses.groupBy) this.report('*', range[0], range[1]);
        return;
      }
      this.expression(range, true, new Set(), item.from !== undefined);
    });
  }

  private sortItems(range: Range): void {
    const { items } = this.ctx.read.value;
    const star = items.some((item) => item.kind === 'star');
    // a name of the result: the select list is checked
    const names = new Set(items.flatMap((item) => (item.kind === 'column' && item.name !== undefined ? [item.name] : [])));
    for (const [s, e] of splitTop(this.code, ...range)) {
      const column = this.columnAt(s, e);
      const alone = !!column && (column.end === e || /^(?:ASC|DESC|NULLS|COLLATE)$/.test(up(this.code[column.end])));
      this.expression([s, e], false, star ? undefined : names, alone);
    }
  }

  /**
   * Reports the columns of the expression `[a, b)` that are neither grouped nor aggregated. `list`: it is a select item,
   * which may end with an alias. `silent`: names without a qualifier that are not checked; `undefined`: all of them.
   * `alone`: the expression is a column and nothing else.
   */
  private expression([a, b]: Range, list: boolean, silent: ReadonlySet<string> | undefined, alone = false): void {
    const { code, ctx } = this;
    const parens: Paren[] = [];
    for (let k = a; k < b; k++) {
      const same = this.groupedExpressionEnd(k, b);
      if (same > 0) {
        k = same - 1;
        continue;
      }
      const t = code[k];
      const top = parens[parens.length - 1];
      if (t.text === '(') {
        // a subquery is checked as a query of its own
        if (isQuery(code, k + 1, closeOf(code, k))) k = closeOf(code, k);
        else parens.push(openParen(code, k, a, ctx.isKeyword));
        continue;
      }
      if (t.text === ')') {
        parens.pop();
        continue;
      }
      if (t.text === ',' && top) top.argument++;
      if (code[k - 1]?.text === '.') continue;
      if (up(t) && code[k + 1]?.text === '(') {
        k = this.rowsEnd(k) - 1;
        continue;
      }
      const column = this.columnAt(k, b);
      if (!column) continue;
      const last = column.end - 1;
      const next = column.end < b ? code[column.end].text : '';
      const certain = column.variable
        ? next !== '[' && next !== '(' && next !== '.'
        : last - k <= 2 && isColumnName(code, [k, last], [a, b], top, list && parens.length === 0, ctx.isKeyword);
      if (certain && this.isUngrouped(column, silent, alone)) this.report(this.written(column), k, column.end);
      k = last;
    }
  }

  private isUngrouped(column: ColumnReference, silent: ReadonlySet<string> | undefined, alone: boolean): boolean {
    const { columns, inside } = this.grouped;
    const name = normalizeNamePart(column.name.text);
    if (column.qualifier === undefined && (!silent || silent.has(name))) return false;
    // `UPPER(c)` is grouped: another spelling of the same expression may be accepted, `c` itself is not
    if (!alone && inside.has(name)) return false;
    const same = (c: ColumnReference): boolean =>
      normalizeNamePart(c.name.text) === name && (c.qualifier === undefined || column.qualifier === undefined || c.qualifier === column.qualifier);
    return !columns.some(same) && this.ctx.isOwn(column);
  }

  private written({ start, end }: Place): string {
    return this.ctx.text.slice(this.code[start].start, this.code[end - 1].end);
  }

  private report(written: string, a: number, b: number): void {
    const { code } = this;
    const { groupBy } = this.ctx.clauses;
    const fixes: CodeFixSuggestion[] = [];
    let message = `'${written}' is not inside an aggregate function. The query has aggregate functions and no GROUP BY, so it returns one row for all rows.`;
    if (groupBy) {
      message = `'${written}' is neither in GROUP BY nor inside an aggregate function, so it has no single value for a group.`;
      const at = code[groupBy[1] - 1].end;
      fixes.push({ title: `Add '${written}' to GROUP BY`, kind: 'quickfix', edits: [{ start: at, end: at, newText: `, ${written}` }] });
    }
    this.out.push({ ruleId: 'HANA-LINT-419', category: 'lint', severity: 'error', message, start: code[a].start, end: code[b - 1].end, fixes });
  }
}

/** The findings of `HANA-LINT-419`, and those of `HANA-LINT-420` on aggregate functions, in one `SELECT`. `outer`: a query is around it. */
export function checkGrouping(ctx: GroupingContext, outer: boolean): AnalyzerDiagnostic[] {
  const checker = new GroupingChecker(ctx);
  checker.run();
  checker.aggregates(outer);
  return checker.out;
}
