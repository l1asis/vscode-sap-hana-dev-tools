/**
 * `HANA-PERF-023`: cross product without a relating condition (`performance-rules.md` §3)
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Token-based and offline. Per query level, the sources of the `FROM` clause are grouped by the conditions that relate
 * them; a group that nothing relates to the main group is reported once. A `FROM` clause of a form the rule does not
 * read, or a `WHERE` conjunct with an unqualified column, silences the whole level.
 *
 * With the workspace schema index, an unqualified column belongs to the source that has it, and a source whose key is
 * compared with values is one row.
 */
import { conjuncts, forEachJoinQuery, UnionFind, type JoinQuery, type Source } from './sql-joins';
import type { AnalyzerDiagnostic } from './types';

const COMMA_MESSAGE = (label: string): string =>
  `'${label}' is not related to the other FROM items by any WHERE condition, so every row is paired with every row of the others (cross product). Add the join condition, or write CROSS JOIN if the cross product is intended.`;
const JOIN_MESSAGE =
  'Join condition does not relate the joined sides, so every row is paired with every row of the other side (cross product). Compare columns of both sides, or write CROSS JOIN if the cross product is intended.';

/** A join whose `ON` condition decides whether its sides are related. */
interface OnJoin {
  readonly left: readonly number[];
  readonly right: number;
  readonly start: number;
  readonly end: number;
  /** `LEFT`, `RIGHT` or `FULL` of an outer join. */
  readonly outer?: string;
}

function checkSelect(query: JoinQuery, out: AnalyzerDiagnostic[]): void {
  const { toks, tree } = query;
  const { sources, joins, where } = query.joins;
  const onJoins: OnJoin[] = [];
  const onOf = new Map<Source, readonly [number, number]>();
  /** Sources related by a `CROSS` / `NATURAL` / `USING` join or a join cardinality of `ONE`. */
  const linked: number[][] = [];
  for (const { left, right, on, oneCard, outer } of joins) {
    if (!on || oneCard) linked.push([...left, right]);
    else {
      onJoins.push({ left, right, start: on[0] + 1, end: on[1], ...(outer ? { outer } : {}) });
      onOf.set(sources[right], on);
    }
  }
  const severalTables = (): boolean => sources.filter((s) => s.kind === 'table').length >= 2;
  if (!severalTables()) return;

  const { names: sourceNames, columns } = query;
  const qualifiedRefs = (from: number, to: number): number[] => sourceNames.qualified(from, to);
  const unqualified = (from: number, to: number, nested: boolean): number[] => sourceNames.unqualified(from, to, nested);
  const onConjuncts = onJoins.map((join) => conjuncts(toks, tree, join.start, join.end));
  const names = [...where, ...onConjuncts.flat()].flatMap(([a, b]) => unqualified(a, b, false));
  const owners = new Map(names.map((i) => [i, columns?.ownerOf(i)]));
  const unknownOwner = (from: number, to: number): boolean => names.some((i) => i >= from && i <= to && owners.get(i) === undefined);
  const refsIn = (from: number, to: number): number[] => {
    const refs = qualifiedRefs(from, to);
    if (!columns) return refs;
    // without the index, a level with an unqualified column stays silent: only what is certain may open it
    for (const i of unqualified(from, to, true)) refs.push(...columns.nestedOwners(i, names.length > 0));
    for (const i of unqualified(from, to, false)) {
      const owner = owners.has(i) ? owners.get(i) : columns.ownerOf(i);
      if (owner !== undefined) refs.push(owner);
    }
    return refs;
  };

  const uf = new UnionFind(sources.length);
  for (const group of linked) uf.union(group);

  // WHERE conjuncts
  for (const [a, b] of where) {
    if (unknownOwner(a, b)) return;
    uf.union(refsIn(a, b));
  }
  // ON conjuncts
  onJoins.forEach((join, n) => {
    for (const [a, b] of onConjuncts[n]) {
      if (unknownOwner(a, b)) uf.union([...join.left, join.right]);
      uf.union(refsIn(a, b));
    }
  });
  // Correlated derived tables and call arguments
  sources.forEach((s, k) => {
    if (s.inner) uf.union([k, ...(s.kind === 'function' ? refsIn : qualifiedRefs)(s.inner[0], s.inner[1])]);
  });

  if (columns) {
    query.markOneRowSources();
    if (!severalTables()) return;
  }

  const mainIdx = sources.findIndex((s) => s.kind === 'table');
  const reported = new Set<number>([uf.find(mainIdx)]);
  for (const s of sources) {
    if (s.kind !== 'table') continue;
    const root = uf.find(sources.indexOf(s));
    if (reported.has(root)) continue;
    reported.add(root);
    const on = onOf.get(s);
    const diag = on
      ? { message: JOIN_MESSAGE, start: toks[on[0]].start, end: toks[on[1]].end }
      : { message: COMMA_MESSAGE(s.label), start: toks[s.first].start, end: toks[s.last].end };
    out.push({ ruleId: 'HANA-PERF-023', category: 'performance', severity: 'information', fixes: [], ...diag });
  }
}

/** Runs `HANA-PERF-023` over the queries of a text; appends to `out`. */
export function analyzeCrossProducts(queries: readonly JoinQuery[], out: AnalyzerDiagnostic[]): void {
  forEachJoinQuery(queries, (query) => checkSelect(query, out));
}
