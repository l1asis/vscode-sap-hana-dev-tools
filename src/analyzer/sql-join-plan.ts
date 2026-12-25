/**
 * Joins that the column engine does not run as one column search `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`:
 *
 * - `HANA-PERF-025`: a constant, a calculated value that replaces `NULL`, or a filter over several tables in a subquery
 *   on the optional side of an outer join;
 * - `HANA-PERF-026`: an outer join that closes a cycle of join conditions;
 * - `HANA-PERF-027`: tables that only a range or inequality comparison relates.
 *
 * Token-based and offline. A condition whose columns are not certain is never reported; with the workspace schema index,
 * columns without a qualifier are read, too.
 *
 * Spec: `docs/specs/diagnostics/performance-rules.md` §3. Pure TypeScript, no `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import { readSelect } from './query-shape';
import { splitTop } from './schema-tokens';
import {
  conjuncts,
  forEachJoinQuery,
  isUnqualifiedColumn,
  isWord,
  JoinQuery,
  UnionFind,
  upper,
  type JoinTree,
  type StatementColumns,
} from './sql-joins';
import { isOneRowQuery, type Level, type LevelTree } from './sql-order-by';
import type { AnalyzerDiagnostic } from './types';

type Range = readonly [number, number];

const COLUMN_MESSAGE = (name: string): string =>
  `${name} is a constant or calculated value in the subquery of an outer join, so the subquery is materialized before the join. Calculate it in the outer select list, for example with CASE WHEN <key of the subquery> IS NOT NULL.`;
const FILTER_MESSAGE =
  'This filter compares several tables in the subquery of an outer join, so the subquery is materialized before the join. Filter each table on its own columns, or keep the compared columns in one table.';
const CYCLE_MESSAGE = (right: string, a: string, b: string): string =>
  `Outer join relates '${right}' to both '${a}' and '${b}', which are joined to each other (cyclic join). The column engine cannot run a cycle with an outer join, so an intermediate result is materialized. Take the compared columns from one table if possible.`;
const RANGE_MESSAGE = (a: string, b: string): string =>
  `Only a range or inequality comparison relates '${a}' and '${b}'. The column engine joins on equality, so the inputs are materialized for a row engine join. Add an equality condition if possible, for example on a precomputed column.`;

const push = (out: AnalyzerDiagnostic[], ruleId: string, message: string, start: Token, end: Token): void => {
  out.push({ ruleId, category: 'performance', severity: 'information', message, start: start.start, end: end.end, fixes: [] });
};

/** The names, columns and conditions of one query. */
class JoinConditions {
  readonly joinTree: JoinTree;

  constructor(readonly query: JoinQuery) {
    this.joinTree = query.joins;
    query.markOneRowSources();
  }

  /** The conjuncts of `[from, to]`, also those in parentheses. */
  conjuncts(from: number, to: number): Range[] {
    const { toks, tree } = this.query;
    return conjuncts(toks, tree, from, to).flatMap(([a, b]): Range[] => {
      const group = tree.byOpen.get(a);
      return group && group.close === b && !group.isQuery ? this.conjuncts(a + 1, b - 1) : [[a, b]];
    });
  }

  /** The sources that `[a, b]` refers to; `undefined` when a column is not certain or a subquery is in it. */
  sourcesOf([a, b]: Range): number[] | undefined {
    const { tree } = this.query;
    for (let i = a; i <= b; i++) if (tree.byOpen.get(i)?.isQuery) return undefined;
    const { names, columns } = this.query;
    const out = new Set(names.qualified(a, b));
    for (const i of names.unqualified(a, b, false)) {
      const owner = columns?.ownerOf(i);
      if (owner === undefined) return undefined;
      out.add(owner);
    }
    return [...out];
  }

  /** The kind of comparison that the conjunct `[a, b]` is. */
  comparison([a, b]: Range): 'equality' | 'range' | undefined {
    const { toks } = this.query;
    let kind: 'range' | undefined;
    for (let i = a; i <= b; i++) {
      const t = toks[i];
      if (t.text === '=' || isWord(t, 'IN') || isWord(t, 'CASE') || isWord(t, 'OR')) return t.text === '=' ? 'equality' : undefined;
      if ((t.type === 'op' && /^(?:<>|!=|<=?|>=?)$/.test(t.text)) || isWord(t, 'BETWEEN') || isWord(t, 'LIKE')) kind = 'range';
    }
    return kind;
  }
}

/** The tables that the optional side of an outer join joins: their rows may be missing in the result. */
function optionalSources({ joins }: JoinTree): Set<number> {
  const out = new Set<number>();
  for (const { left, right, outer } of joins) {
    if (outer === 'LEFT' || outer === 'FULL') out.add(right);
    if (outer === 'RIGHT' || outer === 'FULL') for (const k of left) out.add(k);
  }
  return out;
}

// ---- HANA-PERF-025 -------------------------------------------------------------------------------------------------

/** The expression of the select item `[s, e)`, without its alias. */
function expressionEnd(toks: readonly Token[], s: number, e: number, aliased: boolean): number {
  if (!aliased) return e;
  return isWord(toks[e - 2], 'AS') && e - 2 > s ? e - 2 : e - 1;
}

/** `true` when the expression `[s, e)` has a value though every column it reads is `NULL`. */
function valueWithoutRow(toks: readonly Token[], tree: LevelTree, s: number, e: number): boolean {
  let column = false;
  let replaces = false;
  let isNull = false;
  for (let i = s; i < e; i++) {
    if (tree.byOpen.get(i)?.isQuery) return false;
    const w = toks[i].type === 'word' ? upper(toks[i]) : '';
    if (w === 'CASE' || ((w === 'COALESCE' || w === 'IFNULL') && toks[i + 1]?.text === '(')) replaces = true;
    else if (w === 'NULL') isNull = true;
    if (toks[i + 1]?.text === '.' || toks[i - 1]?.text === '.' || isUnqualifiedColumn(toks, i)) column = true;
  }
  return replaces || (!column && !isNull);
}

/** `true` when the query of the level `l` collects its rows in any case: grouped, distinct, limited or a set operation. */
function collectsRows(toks: readonly Token[], tree: LevelTree, l: Level): boolean {
  if (l.setOp || l.topIdx >= 0 || l.limitIdx >= 0 || isOneRowQuery(toks, tree, l)) return true;
  if (l.direct.some((i) => isWord(toks[i], 'DISTINCT') || (isWord(toks[i], 'GROUP') && isWord(toks[i + 1], 'BY')) || isWord(toks[i], 'HAVING'))) return true;
  for (let i = l.open + 1; i < l.close; i++) if (isWord(toks[i], 'OVER') && toks[i + 1]?.text === '(') return true;
  return false;
}

function checkOptionalSubquery(toks: readonly Token[], tree: LevelTree, l: Level, statement: StatementColumns | undefined, out: AnalyzerDiagnostic[]): void {
  const select = l.direct.find((i) => isWord(toks[i], 'SELECT'));
  const from = l.direct.find((i) => isWord(toks[i], 'FROM'));
  if (select === undefined || from === undefined || select > from || l.close >= toks.length || collectsRows(toks, tree, l)) return;

  const { value, list } = readSelect(toks, select, l.close);
  const items = splitTop(toks, list[0], list[1]);
  for (let k = 0; k < items.length; k++) {
    const [s, e] = items[k];
    const item = value.items[k];
    if (item?.kind !== 'column') continue;
    const stop = expressionEnd(toks, s, e, item.aliased === true);
    if (!valueWithoutRow(toks, tree, s, stop)) continue;
    const label = item.name !== undefined && item.aliased ? `'${toks[e - 1].text}'` : 'This column';
    push(out, 'HANA-PERF-025', COLUMN_MESSAGE(label), toks[s], toks[e - 1]);
    break;
  }

  forEachJoinQuery([new JoinQuery(toks, tree, l, select, l.close, from, statement)], (query) => {
    if (query.joins.sources.length >= 2) checkOptionalFilter(new JoinConditions(query), out);
  });
}

/** The first filter of a subquery that compares columns of several tables, and is no join condition. */
function checkOptionalFilter(conditions: JoinConditions, out: AnalyzerDiagnostic[]): void {
  const { joinTree, query: { toks, tree } } = conditions;
  for (const range of joinTree.where.flatMap(([a, b]) => conditions.conjuncts(a, b))) {
    const several = (conditions.sourcesOf(range) ?? []).length >= 2;
    const [a, b] = range;
    const either = tree.levelOf[a].direct.some((i) => i >= a && i <= b && isWord(toks[i], 'OR'));
    if (!several || (!either && conditions.comparison(range) !== 'range')) continue;
    push(out, 'HANA-PERF-025', FILTER_MESSAGE, toks[a], toks[b]);
    break;
  }
}

// ---- HANA-PERF-026 -------------------------------------------------------------------------------------------------

function checkCycles(conditions: JoinConditions, out: AnalyzerDiagnostic[]): void {
  const { toks } = conditions.query;
  const { sources, joins, where } = conditions.joinTree;
  joins.forEach((join, n) => {
    if (!join.outer || !join.on) return;
    const partners: number[] = [];
    for (const range of conditions.conjuncts(join.on[0] + 1, join.on[1])) {
      const refs = conditions.sourcesOf(range) ?? [];
      const others = refs.filter((k) => k !== join.right && join.left.includes(k));
      if (refs.length === 2 && others.length === 1 && !partners.includes(others[0])) partners.push(others[0]);
    }
    if (partners.length < 2) return;
    // the conditions that relate the tables of the left side to each other
    const uf = new UnionFind(sources.length);
    const relate = (range: Range): void => {
      const refs = conditions.sourcesOf(range) ?? [];
      if (refs.every((k) => join.left.includes(k))) uf.union(refs);
    };
    for (const before of joins.slice(0, n)) {
      if (!before.on) {
        if (!before.cross && before.left.length === 1) uf.union([...before.left, before.right]);
      } else for (const range of conditions.conjuncts(before.on[0] + 1, before.on[1])) relate(range);
    }
    for (const [a, b] of where) for (const range of conditions.conjuncts(a, b)) relate(range);
    for (let x = 0; x < partners.length; x++) {
      const y = partners.findIndex((k, i) => i > x && uf.find(k) === uf.find(partners[x]));
      if (y < 0) continue;
      push(out, 'HANA-PERF-026', CYCLE_MESSAGE(sources[join.right].label, sources[partners[x]].label, sources[partners[y]].label), toks[join.on[0]], toks[join.on[1]]);
      return;
    }
  });
}

// ---- HANA-PERF-027 -------------------------------------------------------------------------------------------------

function checkRangeJoins(conditions: JoinConditions, out: AnalyzerDiagnostic[]): void {
  const { toks } = conditions.query;
  const { sources, joins, where } = conditions.joinTree;
  const uf = new UnionFind(sources.length);
  const ranges: Array<{ readonly range: Range; readonly refs: readonly number[] }> = [];
  /** `false` when the condition may relate tables by an equality that is not certain. */
  const read = (from: number, to: number, reported: boolean): boolean => {
    for (const range of conditions.conjuncts(from, to)) {
      const refs = conditions.sourcesOf(range);
      if (!refs) return false;
      if (refs.length < 2) continue;
      if (conditions.comparison(range) === 'range' && refs.length === 2) {
        if (reported) ranges.push({ range, refs });
      } else uf.union(refs);
    }
    return true;
  };
  for (const { left, right, on, outer, cross } of joins) {
    if (on) {
      if (!read(on[0] + 1, on[1], !outer)) return;
    } else if (!cross) uf.union([...left, right]); // `NATURAL JOIN` and `USING` compare with `=`
  }
  for (const [a, b] of where) if (!read(a, b, true)) return;
  for (const { range, refs } of ranges) {
    const [x, y] = refs;
    if (sources[x].kind !== 'table' || sources[y].kind !== 'table' || uf.find(x) === uf.find(y)) continue;
    uf.union(refs); // one finding for `a >= b AND a < c`
    push(out, 'HANA-PERF-027', RANGE_MESSAGE(sources[x].label, sources[y].label), toks[range[0]], toks[range[1]]);
  }
}

/**
 * Runs `HANA-PERF-025` - `027` over the queries of a text; appends to `out`.
 */
export function analyzeJoinPlans(queries: readonly JoinQuery[], out: AnalyzerDiagnostic[]): void {
  forEachJoinQuery(queries, (query) => {
    const joinTree = query.joins;
    if (joinTree.sources.length < 2) return;
    const conditions = new JoinConditions(query);
    for (const k of optionalSources(joinTree)) {
      const { inner, kind } = joinTree.sources[k];
      const level = inner && kind !== 'function' ? query.tree.byOpen.get(inner[0]) : undefined;
      if (level?.isQuery) checkOptionalSubquery(query.toks, query.tree, level, query.statement, out);
    }
    checkCycles(conditions, out);
    checkRangeJoins(conditions, out);
  });
}
