/**
 * The layout of the database diagram (docs/specs/diagnostics/database-diagram.md §4.2): the layered engine of
 * `@mermaid-js/core` places the boxes in layers from left to right and routes the lines around them.
 * `scripts/build-diagram-layout.js` bundles this module with the engine into the script that the webview and its
 * worker run; the tests pass the engine themselves.
 */

/** How the lines run between their boxes. */
export type Routing = 'curved' | 'stepped' | 'straight';

export interface LayoutInput {
  /** Echoed in the result: the webview draws only the last layout it asked for. */
  readonly seq: number;
  readonly routing?: Routing;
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

/** The part of the engine's graph that the diagram fills in (`@mermaid-js/core/layout`, `LayoutGraph`). */
export interface EngineGraph {
  direction: 'LR';
  nodes: { id: string; width: number; height: number }[];
  edges: { id: string; source: string; target: string; minLen: number; label?: { width: number; height: number } }[];
  groups: never[];
  spacing: { node: number; rank: number; edge: number };
  diagramPadding: number;
  routing: Routing;
  headRoom: number;
}

/** What the engine gives back (`LayoutModel`), as far as the diagram reads it. */
export interface EngineModel {
  width: number;
  height: number;
  nodes: ReadonlyMap<string, { x: number; y: number }>;
  edges: ReadonlyMap<string, { points: readonly Point[]; label?: Point }>;
}

/** The layered engine: `layered` of `@mermaid-js/core/layout`. */
export type LayeredEngine = (graph: EngineGraph) => EngineModel;

/** Spacing, margin and the room of an arrowhead, in pixels. */
const SPACING = { node: 28, rank: 90, edge: 16 };
const PADDING = 24;
const HEAD_ROOM = 10;

/** Lays out a diagram with `engine`. */
export function computeLayout(engine: LayeredEngine, input: LayoutInput): LayoutResult {
  const model = engine({
    direction: 'LR',
    nodes: input.nodes.map((n) => ({ id: n.id, width: n.width, height: n.height })),
    edges: input.edges.map((e) => ({
      id: e.id,
      source: e.from,
      target: e.to,
      minLen: 1,
      ...(e.width > 0 ? { label: { width: e.width, height: e.height } } : {}),
    })),
    groups: [],
    spacing: SPACING,
    diagramPadding: PADDING,
    routing: input.routing ?? 'curved',
    headRoom: HEAD_ROOM,
  });
  const nodes: Record<string, Point> = {};
  for (const n of input.nodes) {
    const p = model.nodes.get(n.id);
    if (p) nodes[n.id] = { x: p.x, y: p.y };
  }
  const edges: Record<string, { points: Point[]; label?: Point }> = {};
  for (const e of input.edges) {
    const route = model.edges.get(e.id);
    if (!route) continue;
    edges[e.id] = {
      points: route.points.map((p) => ({ x: p.x, y: p.y })),
      ...(route.label ? { label: { x: route.label.x, y: route.label.y } } : {}),
    };
  }
  return { seq: input.seq, width: model.width, height: model.height, nodes, edges };
}

/** Answers the layout requests of the page, in the worker that runs the bundled script. */
export function startLayoutWorker(layout: (input: LayoutInput) => LayoutResult): void {
  const scope = self as unknown as { onmessage: ((e: MessageEvent<LayoutInput>) => void) | null; postMessage(m: unknown): void };
  scope.onmessage = (e) => {
    try {
      scope.postMessage(layout(e.data));
    } catch (err) {
      scope.postMessage({ seq: e.data.seq, error: String(err) });
    }
  };
}

/** What the bundled script sets as `globalThis.databaseDiagramLayout`, for the page and its worker. */
export interface LayoutModule {
  layout(input: LayoutInput): LayoutResult;
  /** Starts answering layout requests: called in the worker. */
  startWorker(): void;
}
