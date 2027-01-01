/**
 * `HANA-PERF-023`: cross product without a relating condition (`performance-rules.md` §3)
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Token-based and offline. Per query level, the sources of the `FROM` clause are grouped by the conditions that relate
 * them; a group that nothing relates to the main group is reported once. A `FROM` clause of a form the rule does not
 * read, or a `WHERE` conjunct with an unqualified column, silences the whole level.
 *
 * With the workspace schema index, an unqualified column belongs to the source that has it, and a source whose key is
 * compared with values is one row. With the catalog of the connected database, this holds for the tables that no file
 * defines, too.
 */
import type { SchemaIndex } from './schema-index';
import { conjuncts, forEachJoinQuery, joinQueries, UnionFind, type JoinQuery, type Source } from './sql-joins';
import type { PerfStatement } from './sql-performance';
import type { AnalyzerDiagnostic } from './types';

const RULE = 'HANA-PERF-023';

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

  /** The names of the tables whose group is `root`, or is not. A subquery and a table variable have none. */
  const tablesOf = (root: number, isOwn: boolean): string[] => [
    ...new Set(sources.flatMap((s, k) => (s.kind === 'table' && s.name !== undefined && (uf.find(k) === root) === isOwn ? [s.name] : []))),
  ];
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
    const crossed = { own: tablesOf(root, true), others: tablesOf(root, false) };
    out.push({ ruleId: RULE, category: 'performance', severity: 'information', fixes: [], ...diag, crossed });
  }
}

/** Runs `HANA-PERF-023` over the queries of a text; appends to `out`. */
export function analyzeCrossProducts(queries: readonly JoinQuery[], out: AnalyzerDiagnostic[]): void {
  forEachJoinQuery(queries, (query) => checkSelect(query, out));
}

/**
 * Runs the rule again with the catalog of the connected database (`docs/specs/connectivity/editor-catalog.md` §7), whose
 * result takes the place of the one in `out`: a key can also take a finding away. `file`: the key of the document.
 */
export function checkDatabaseCrossProducts(
  text: string,
  statements: readonly PerfStatement[],
  out: AnalyzerDiagnostic[],
  { index, connection }: { readonly index: SchemaIndex; readonly connection: string },
  file?: string
): void {
  // a file that is not read yet may define the table
  if (!index.complete) return;
  const found: AnalyzerDiagnostic[] = [];
  analyzeCrossProducts(joinQueries(text, statements, { index, ...(file !== undefined ? { file } : {}) }), found);
  const known = new Set<number>();
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].ruleId !== RULE) continue;
    if (found.some((d) => d.start === out[i].start)) known.add(out[i].start);
    else out.splice(i, 1);
  }
  for (const d of found) if (!known.has(d.start)) out.push({ ...d, message: `${d.message} The columns come from the database of the connection ${connection}.` });
}
