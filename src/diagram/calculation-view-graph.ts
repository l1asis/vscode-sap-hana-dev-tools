/**
 * The graph of a calculation view: its data sources, view nodes and semantics node as boxes, and what each of them
 * reads as lines, taken from the node and edge model of the analyzer. Pure: imports no `vscode` API.
 * Spec: docs/specs/diagnostics/calculation-view-graph.md §2, §3.
 */
import type { CalculationViewDataSource, CalculationViewModel, CalculationViewNode, CalculationViewPlace, CalculationViewSharedDimension } from '../analyzer/calculationview-model';
import type { DiagnosticSeverityLevel } from '../analyzer/types';

/**
 * `rows`: a node that changes the rows of one input; `combine`: one that brings inputs together; `code`: a script or a
 * function; `dimension`: a shared dimension of a star join; `missing`: an `id` that an input names and nothing in the
 * file has.
 */
export type GraphPartKind = 'source' | 'rows' | 'combine' | 'code' | 'semantics' | 'dimension' | 'missing';

export interface GraphPart {
  /** Stays while the part keeps its `id` in the file. */
  readonly id: string;
  readonly kind: GraphPartKind;
  readonly label: string;
  /** The second line of the box: what the part is. */
  readonly detail: string;
  /** Tooltip lines. */
  readonly title: string;
  /** The XML element: of a missing part, the first `<input>` that names it. */
  readonly start: number;
  readonly end: number;
  /** The place that the modeler saved in the file. */
  readonly place?: CalculationViewPlace;
  /** The part whose row it takes when that has a saved place: of a shared dimension, the output node. */
  readonly beside?: string;
}

/** What one part reads: data runs from `from` up to `to`. */
export interface GraphLine {
  /** Stays while its two parts keep theirs. */
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly title: string;
  /** Several parts have the `id` that the input names: a line leads to each. */
  readonly uncertain?: true;
  /** The join of a shared dimension: no column of the model goes along it. */
  readonly dimension?: true;
  readonly start: number;
  readonly end: number;
}

export interface CalculationViewGraph {
  readonly parts: readonly GraphPart[];
  readonly lines: readonly GraphLine[];
}

/** A finding of the analyzer, as the graph shows it. */
export interface GraphFinding {
  readonly severity: DiagnosticSeverityLevel;
  /** The rule and its message: `HANA-LINT-102: Unresolved ...`. */
  readonly text: string;
}

const NODE_TYPES: Readonly<Record<string, readonly [GraphPartKind, string]>> = {
  ProjectionView: ['rows', 'projection'],
  AggregationView: ['rows', 'aggregation'],
  RankView: ['rows', 'rank'],
  WindowFunctionView: ['rows', 'window function'],
  AnonymizationView: ['rows', 'anonymization'],
  HierarchyView: ['rows', 'hierarchy'],
  JoinView: ['combine', 'join'],
  NonEquiJoinView: ['combine', 'non-equi join'],
  StarJoinView: ['combine', 'star join'],
  UnionView: ['combine', 'union'],
  IntersectView: ['combine', 'intersect'],
  MinusView: ['combine', 'minus'],
  TableFunctionView: ['code', 'table function'],
  GraphView: ['code', 'graph'],
  ScriptView: ['code', 'script'],
  SqlScriptView: ['code', 'script'],
};

const SOURCE_TYPES: Readonly<Record<string, string>> = {
  DATA_BASE_TABLE: 'table',
  CALCULATION_VIEW: 'calculation view',
  ANALYTIC_VIEW: 'analytic view',
  TABLE_FUNCTION: 'table function',
};

const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);
const UNNAMED = '(no id)';

/** Kind and words of an `xsi:type`; a type that the spec does not list keeps its own name. */
function nodeType(type: string): readonly [GraphPartKind, string] {
  const name = type.replace(/^Calculation:/, '');
  return own(NODE_TYPES, name) ?? ['rows', name || 'node without a type'];
}

/** `leftOuter`: `left outer`. */
export const joinTypeWords = (type: string): string => (type === 'textTable' ? 'text' : type.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());
/** `CN_1`: `n..1`. */
export function cardinalityWords(cardinality: string): string {
  const sides = /^C([1N])_([1N])$/.exec(cardinality);
  return sides ? `${sides[1]}..${sides[2]}`.toLowerCase() : cardinality;
}

/** The name of the view of a shared dimension, without its namespace or its package. */
const dimensionLabel = (uri: string): string => /[^/:]*$/.exec(uri)![0] || uri || '(no view)';

/** The type, the cardinality and the columns of the join of a shared dimension, one per line. */
function dimensionJoin({ element, joins }: CalculationViewSharedDimension, label: string): string[] {
  const properties = element.children.find((c) => c.tagName === 'properties')?.attrMap;
  const type = properties?.get('joinType')?.value;
  const cardinality = properties?.get('cardinality')?.value;
  return [
    [...(type ? [joinTypeWords(type)] : []), cardinality ? cardinalityWords(cardinality) : 'cardinality not set'].join(', '),
    ...joins.map((j) => `${j.column || '?'} = ${j.dimensionColumn ? `${label}.${j.dimensionColumn}` : '?'}`),
  ];
}

/** Gives each `id` once: with a number from its second use on. `taken` are in use. */
export function uniqueIds(taken: Iterable<string> = []): (id: string) => string {
  const ids = new Set(taken);
  return (id) => {
    let out = id;
    for (let n = 2; ids.has(out); n++) out = `${id}#${n}`;
    ids.add(out);
    return out;
  };
}

/** The graph of `view` (§2). Empty without a `<Calculation:scenario>`. */
export function calculationViewGraph(view: CalculationViewModel): CalculationViewGraph {
  const parts: GraphPart[] = [];
  const lines: GraphLine[] = [];
  const unique = uniqueIds();
  const idOf = new Map<CalculationViewDataSource | CalculationViewNode, string>();

  for (const source of view.dataSources) {
    const { id, element, objects, place } = source;
    const type = own(SOURCE_TYPES, element.attrMap.get('type')?.value ?? '') ?? 'data source';
    const object = objects[0];
    const schema = object?.kind === 'columnObject' ? object.target?.schema : undefined;
    const name = object && (schema ? `${schema}.${object.name}` : object.name);
    const key = unique(`source:${id}`);
    idOf.set(source, key);
    parts.push({
      id: key,
      kind: 'source',
      label: id || UNNAMED,
      detail: object && object.name !== id ? `${type} · ${object.name}` : type,
      title: [id || UNNAMED, type, ...(name ? [name] : [])].join('\n'),
      start: element.start,
      end: element.end,
      ...(place ? { place } : {}),
    });
  }
  for (const node of view.nodes) {
    const { id, type, element, inputs, place } = node;
    const [kind, words] = nodeType(type);
    const key = unique(`node:${id}`);
    idOf.set(node, key);
    parts.push({
      id: key,
      kind,
      label: id || UNNAMED,
      detail: words,
      title: [id || UNNAMED, words, `${inputs.length} input${inputs.length === 1 ? '' : 's'}`].join('\n'),
      start: element.start,
      end: element.end,
      ...(place ? { place } : {}),
    });
  }

  const missing = new Map<string, string>();
  /** Lines from everything that has the `id` `name` to the part `to`; the element that says so is `start` – `end`. */
  const read = (to: string, toLabel: string, name: string, targets: readonly (CalculationViewDataSource | CalculationViewNode)[], start: number, end: number): void => {
    const add = (from: string, uncertain: boolean): void => {
      const title = `${toLabel} reads ${name}`;
      lines.push({
        id: unique(`line:${from} ${to}`),
        from,
        to,
        title: uncertain ? `${title}\nSeveral parts of the file have this id.` : title,
        ...(uncertain ? { uncertain: true as const } : {}),
        start,
        end,
      });
    };
    if (targets.length > 0) {
      for (const t of targets) add(idOf.get(t)!, targets.length > 1);
      return;
    }
    let key = missing.get(name);
    if (key === undefined) {
      missing.set(name, (key = unique(`missing:${name}`)));
      parts.push({ id: key, kind: 'missing', label: name, detail: 'not in the file', title: `${name}\nNo data source or node of the file has this id.`, start, end });
    }
    add(key, false);
  };
  for (const node of view.nodes) {
    // an input that names nothing has no other end: its finding is on the node
    for (const { element, targetId, targets } of node.inputs) {
      if (targetId) read(idOf.get(node)!, node.id || UNNAMED, targetId, targets, element.start, element.end);
    }
  }

  if (view.semantics) {
    const { id, element, sharedDimensions } = view.semantics;
    // a view without nodes has a saved place for the output alone, which places nothing (§4.1)
    const place = parts.some((p) => p.place) ? view.semantics.place : undefined;
    const category = view.root?.attrMap.get('dataCategory')?.value;
    const name = view.root?.attrMap.get('id')?.value;
    const key = unique('semantics');
    parts.push({
      id: key,
      kind: 'semantics',
      label: 'Semantics',
      detail: category ? `output · ${category}` : 'output',
      title: ['Semantics', 'The output of the view', ...(name ? [name] : [])].join('\n'),
      start: element.start,
      end: element.end,
      ...(place ? { place } : {}),
    });
    // a view without nodes reads its data source
    const targets = [...view.dataSources, ...view.nodes].filter((p) => p.id === id);
    if (id) read(key, 'Semantics', id, targets, element.start, element.openTagEnd);
    const beside = targets[0] && idOf.get(targets[0]);
    for (const dimension of sharedDimensions) {
      const { uri, element: join } = dimension;
      const from = unique(`dimension:${uri}`);
      const label = dimensionLabel(uri);
      const range = { start: join.start, end: join.end };
      parts.push({ id: from, kind: 'dimension', label, detail: 'shared dimension', title: [label, 'shared dimension', ...(uri ? [uri] : [])].join('\n'), ...range, ...(beside ? { beside } : {}) });
      lines.push({ id: unique(`line:${from} ${key}`), from, to: key, title: [`Semantics joins ${label}`, ...dimensionJoin(dimension, label)].join('\n'), dimension: true, ...range });
    }
  }
  return { parts, lines };
}

/** The part whose XML element holds `offset`, the innermost when they are nested (§3.1). */
export function partAt(graph: CalculationViewGraph, offset: number): GraphPart | undefined {
  let best: GraphPart | undefined;
  for (const p of graph.parts) {
    if (p.kind === 'missing' || offset < p.start || offset >= p.end) continue;
    if (!best || p.end - p.start < best.end - best.start) best = p;
  }
  return best;
}

/**
 * The findings of each part, by its `id` (§3.2). One outside every data source and node concerns the view as a whole:
 * it goes to the semantics node, and to `''` when the file has none.
 */
export function findingsByPart(graph: CalculationViewGraph, findings: readonly (GraphFinding & { readonly start: number })[]): Record<string, GraphFinding[]> {
  const semantics = graph.parts.find((p) => p.kind === 'semantics')?.id ?? '';
  const out = new Map<string, GraphFinding[]>();
  for (const { severity, text, start } of findings) {
    const id = partAt(graph, start)?.id ?? semantics;
    out.set(id, [...(out.get(id) ?? []), { severity, text }]);
  }
  return Object.fromEntries(out);
}
