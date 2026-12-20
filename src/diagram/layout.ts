/**
 * The layout of the database diagram (docs/specs/diagnostics/database-diagram.md §4.2): dagre places the boxes in
 * layers from left to right and routes the lines. The webview loads this file as a script and runs
 * {@link computeLayout} in a worker; the tests import it as a module.
 */

export interface LayoutInput {
  /** Echoed in the result: the webview draws only the last layout it asked for. */
  readonly seq: number;
  readonly nodes: readonly { readonly id: string; readonly width: number; readonly height: number }[];
  /** `width` and `height` are those of the label, `0` without one. */
  readonly edges: readonly { readonly id: string; readonly from: string; readonly to: string; readonly width: number; readonly height: number }[];
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface LayoutResult {
  readonly seq: number;
  readonly width: number;
  readonly height: number;
  /** The center of each box. */
  readonly nodes: Readonly<Record<string, Point>>;
  readonly edges: Readonly<Record<string, { readonly points: readonly Point[]; readonly label?: Point }>>;
}

interface DagreGraph {
  setGraph(label: object): void;
  setDefaultEdgeLabel(fn: () => object): void;
  setNode(id: string, label: object): void;
  setEdge(v: string, w: string, label: object, name: string): void;
  node(id: string): { x: number; y: number };
  edge(v: string, w: string, name: string): { points: Point[]; x?: number; y?: number };
  graph(): { width?: number; height?: number };
}

/** The part of dagre's API the layout uses. */
export interface DagreLib {
  readonly graphlib: { readonly Graph: new (options: { multigraph: boolean }) => DagreGraph };
  layout(g: DagreGraph): void;
}

/** Lays out a diagram. Self-contained: the worker runs its source text, so it reads nothing outside itself. */
export function computeLayout(dagre: DagreLib, input: LayoutInput): LayoutResult {
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: 'LR', nodesep: 28, ranksep: 90, edgesep: 16, marginx: 24, marginy: 24 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of input.nodes) g.setNode(n.id, { width: n.width, height: n.height });
  for (const e of input.edges) g.setEdge(e.from, e.to, { width: e.width, height: e.height, labelpos: 'c' }, e.id);
  dagre.layout(g);
  const nodes: Record<string, Point> = {};
  for (const n of input.nodes) {
    const p = g.node(n.id);
    nodes[n.id] = { x: p.x, y: p.y };
  }
  const edges: Record<string, { points: Point[]; label?: Point }> = {};
  for (const e of input.edges) {
    const l = g.edge(e.from, e.to, e.id);
    edges[e.id] = {
      points: l.points.map((p) => ({ x: p.x, y: p.y })),
      ...(e.width > 0 && l.x !== undefined && l.y !== undefined ? { label: { x: l.x, y: l.y } } : {}),
    };
  }
  const size = g.graph();
  return { seq: input.seq, width: size.width ?? 0, height: size.height ?? 0, nodes, edges };
}

/**
 * The body of the layout worker, run as `(layoutWorker)(computeLayout)` after dagre's script, whose global `dagre` it
 * reads. Self-contained like {@link computeLayout}.
 */
export function layoutWorker(compute: typeof computeLayout): void {
  const scope = self as unknown as {
    onmessage: ((e: MessageEvent<LayoutInput>) => void) | null;
    postMessage(m: unknown): void;
    dagre: DagreLib;
  };
  scope.onmessage = (e) => {
    try {
      scope.postMessage(compute(scope.dagre, e.data));
    } catch (err) {
      scope.postMessage({ seq: e.data.seq, error: String(err) });
    }
  };
}

/** What the webview script reads from this file. */
export interface LayoutModule {
  readonly computeLayout: typeof computeLayout;
  readonly layoutWorker: typeof layoutWorker;
}

(globalThis as unknown as { databaseDiagramLayout?: LayoutModule }).databaseDiagramLayout = { computeLayout, layoutWorker };
