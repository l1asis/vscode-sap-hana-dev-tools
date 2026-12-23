/**
 * The layout of the database diagram (docs/specs/diagnostics/database-diagram.md §4.2): the layered engine of
 * `@mermaid-js/core` places the boxes in layers from left to right and routes the lines around them.
 * `scripts/build-diagram-layout.js` bundles this module with the engine into the script that the webview and its
 * worker run; the tests pass the engine themselves. A diagram whose boxes have positions is laid out by `route.ts`
 * instead (docs/specs/diagnostics/database-diagram-file.md §6).
 */
import type { corners, fittedView, legsPath, nearestBox, zoomedView } from './drawing';
import type { traceColumn } from './lineage';
import { Cells, GROUP_PAD, GROUP_TITLE, placeNewBoxes, routeArranged } from './route';
import { layoutUpward } from './upward';

/** How the lines run between their boxes. */
export type Routing = 'curved' | 'stepped' | 'straight';

export interface LayoutInput {
  /** Echoed in the result: the webview draws only the last layout it asked for. */
  readonly seq: number;
  readonly routing?: Routing;
  /** The room a mark takes at the end of a line, along it; default 10. */
  readonly headRoom?: number;
  /**
   * Room for what the ends of the lines show (§4.2): between two line ends on one side of a box (`portPitch`), and
   * between a box and the first bend of a line (`trackMargin`). Read only with the engine's own metrics.
   */
  readonly endRoom?: { readonly portPitch: number; readonly trackMargin: number };
  readonly nodes: readonly { readonly id: string; readonly width: number; readonly height: number }[];
  readonly edges: readonly LayoutEdgeInput[];
  /** The top left corners the user gave boxes: with any, the arranged layout runs (`database-diagram-file.md` §6.1). */
  readonly positions?: Readonly<Record<string, Point>>;
  /** With `direction`: boxes that take the row of another one that has a position (`calculation-view-graph.md` §4.2). */
  readonly beside?: Readonly<Record<string, string>>;
  /** Named groups of boxes, each framed with room for its title. */
  readonly groups?: readonly LayoutGroupInput[];
  /**
   * From the bottom to the top, for the calculation view graph, which has no groups and no ends at columns
   * (`calculation-view-graph.md` §4); left to right without it.
   */
  readonly direction?: 'BT';
  /** Between two layers, and between a box and one placed next to it; default 90. */
  readonly rankGap?: number;
  /** The width-to-height ratio that the packing of the parts aims at (§4.2); default 16:10. */
  readonly screen?: number;
}

export interface LayoutGroupInput {
  readonly name: string;
  readonly members: readonly string[];
  /** The width of the title. */
  readonly titleWidth: number;
}

/** A rectangle by its top left corner. */
export interface Frame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface LayoutEdgeInput {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  /** `width` and `height` are those of the label in the middle, `0` without one. */
  readonly width: number;
  readonly height: number;
  /** The texts at the source and the target end. */
  readonly startLabel?: Size;
  readonly endLabel?: Size;
  /** Marks at both ends take room, not only at the target. */
  readonly bothHeads?: true;
  /**
   * Line ends at the columns (§4.4): where each end that meets a column meets its box, measured from the top of the
   * box (`columnPort`). An end without one meets the box anywhere on its side.
   */
  readonly ports?: { readonly source?: number; readonly target?: number };
  /** The room that a mark in front of the source's cardinality mark takes along the line: a composition's diamond. */
  readonly startMarker?: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface LayoutResult {
  readonly seq: number;
  /** The drawing spans `left` to `left + width`: an arranged diagram may start left of or above `0, 0`. */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** The frame of each group that has a shown box. */
  readonly groups: Readonly<Record<string, Frame>>;
  /** The center of each box. */
  readonly nodes: Readonly<Record<string, Point>>;
  readonly edges: Readonly<Record<string, LayoutRoute>>;
  /** The trunks of the ends that several lines share (§4.4); absent when no end is shared. */
  readonly trunks?: readonly LayoutTrunk[];
}

export interface LayoutRoute {
  /** The whole route, from the source box to the target box. */
  readonly points: readonly Point[];
  /** The centers of the labels. */
  readonly label?: Point;
  readonly startLabel?: Point;
  readonly endLabel?: Point;
  /** The part of the route that is the line's own when an end is shared (§4.4): from where it leaves the trunk. */
  readonly branch?: readonly Point[];
  /** Where the cardinality mark of a shared end starts, in place of the end of the route. */
  readonly startMark?: MarkPlace;
  readonly endMark?: MarkPlace;
}

/** Where a mark starts, and a point one pixel further along its line, away from its box. */
export interface MarkPlace {
  readonly at: Point;
  readonly toward: Point;
}

/** The trunk of an end that several lines share (§4.4). */
export interface LayoutTrunk {
  /** The lines that share the end, in input order. */
  readonly edges: readonly string[];
  /** Each line from the end to where it leaves the trunk: drawn together, they are the trunk. */
  readonly paths: readonly (readonly Point[])[];
}

/** The part of the engine's graph that the diagram fills in (`@mermaid-js/core/layout`, `LayoutGraph`). */
export interface EngineGraph {
  direction: 'LR';
  nodes: { id: string; width: number; height: number; parent?: string }[];
  edges: {
    id: string;
    source: string;
    target: string;
    minLen: number;
    label?: Size;
    startLabel?: Size;
    endLabel?: Size;
    heads?: { source: boolean; target: boolean };
    ports?: { source?: EnginePort; target?: EnginePort };
  }[];
  groups: { id: string; padding: { top: number; right: number; bottom: number; left: number }; title?: Size }[];
  spacing: { node: number; rank: number; edge: number };
  diagramPadding: number;
  routing: Routing;
  headRoom: number;
  /** The engine's own metrics (`pxProfile.engine`), with the room of `LayoutInput.endRoom`. */
  metrics?: EngineMetrics;
}

/** Where an end meets its box (`EdgePort`): from the top of the box, on the side that faces the other box. */
export interface EnginePort {
  offset: number;
  side: 'facing';
}

/** The metrics of the engine (`LayoutMetrics`): the diagram sets two of them and passes the others on. */
export interface EngineMetrics {
  readonly portPitch: number;
  readonly trackMargin: number;
  readonly [other: string]: number;
}

/** What the engine gives back (`LayoutModel`), as far as the diagram reads it. */
export interface EngineModel {
  width: number;
  height: number;
  nodes: ReadonlyMap<string, { x: number; y: number }>;
  edges: ReadonlyMap<string, { points: readonly Point[]; label?: Point; startLabel?: Point; endLabel?: Point }>;
}

/** The layered engine: `layered` of `@mermaid-js/core/layout`. */
export type LayeredEngine = (graph: EngineGraph) => EngineModel;

/** Spacing, margin and the room of an arrowhead, in pixels (§4.2). */
const SPACING = { node: 28, rank: 90, edge: 16 };
const PADDING = 24;
const HEAD_ROOM = 10;
const groupId = (name: string): string => `group:${name}`;

/**
 * Lays out a diagram with `engine`. `metrics` are the engine's own (`pxProfile.engine`), which `input.endRoom`
 * changes; without them the engine uses its defaults.
 */
export function computeLayout(engine: LayeredEngine, input: LayoutInput, metrics?: EngineMetrics): LayoutResult {
  if (input.direction === 'BT') return layoutUpward(input, (turned) => computeLayout(engine, turned, metrics));
  if (input.positions && input.nodes.some((n) => input.positions![n.id])) return arrangedLayout(input);
  const parts = partsOf(input);
  const placed = parts.length <= 1 ? layeredLayout(engine, input, metrics) : packedLayout(engine, input, parts, metrics);
  const { nodes, edges } = placed;
  if ((input.routing ?? 'curved') === 'stepped') straightenEnds(input, nodes, edges);
  const shared = shareEnds(input, nodes, edges);
  placeEndTexts(input, nodes, edges, shared.texts);
  return {
    seq: input.seq,
    left: 0,
    top: 0,
    width: placed.width,
    height: placed.height,
    nodes,
    edges,
    groups: groupFrames(input, nodes),
    ...(shared.trunks.length > 0 ? { trunks: shared.trunks } : {}),
  };
}

/** The ends of a line that meet a column (§4.4); none for a self-reference, which keeps its loop. */
const portsOf = (e: LayoutEdgeInput): { source?: number; target?: number } => (e.from === e.to ? {} : (e.ports ?? {}));
/** Whether some line of the input ends at a column. */
const hasColumnEnds = (input: LayoutInput): boolean =>
  input.edges.some((e) => portsOf(e).source !== undefined || portsOf(e).target !== undefined);
/** How long the trunk of a shared end is (§4.4): the room between two ends on a side. */
const trunkLength = (input: LayoutInput): number => input.endRoom?.portPitch ?? 16;

/** Boxes and routes before the end texts, from the top left corner `0, 0`. */
interface Placed {
  width: number;
  height: number;
  nodes: Record<string, Point>;
  edges: Record<string, LayoutRoute>;
}

/** The ids of a part's boxes, in graph order; `layered` when it has a relation or a group. */
interface Part {
  readonly ids: readonly string[];
  readonly layered: boolean;
}

/** The groups of the input that have a shown box, and the group each shown box is in (the first that names it). */
function shownGroups(input: LayoutInput): { groups: LayoutGroupInput[]; parent: Map<string, string> } {
  const shown = new Set(input.nodes.map((n) => n.id));
  const groups = (input.groups ?? []).filter((g) => g.members.some((m) => shown.has(m)));
  const parent = new Map<string, string>();
  for (const g of groups) for (const m of g.members) if (shown.has(m) && !parent.has(m)) parent.set(m, g.name);
  return { groups, parent };
}

/**
 * The connected parts of the diagram (§4.2): the boxes joined by a relation, and those of one group, are one part.
 * Parts are in the graph order of their first box.
 */
function partsOf(input: LayoutInput): Part[] {
  const index = new Map(input.nodes.map((n, i) => [n.id, i]));
  const up = input.nodes.map((_, i) => i);
  const find = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  const join = (a: number, b: number): void => {
    const [x, y] = [find(a), find(b)];
    // the root is the box that comes first, so a part keeps the place of its first box
    if (x !== y) up[Math.max(x, y)] = Math.min(x, y);
  };
  const layered = new Set<number>();
  for (const e of input.edges) {
    const [a, b] = [index.get(e.from), index.get(e.to)];
    if (a === undefined || b === undefined) continue;
    join(a, b);
    layered.add(a);
  }
  for (const g of input.groups ?? []) {
    const members = g.members.map((m) => index.get(m)).filter((i) => i !== undefined);
    for (const i of members) {
      layered.add(i);
      join(members[0], i);
    }
  }
  const byRoot = new Map<number, string[]>();
  input.nodes.forEach((n, i) => {
    const root = find(i);
    const ids = byRoot.get(root);
    if (ids) ids.push(n.id);
    else byRoot.set(root, [n.id]);
  });
  return [...byRoot.values()].map((ids) => ({ ids, layered: ids.some((id) => layered.has(index.get(id)!)) }));
}

/** The layered layout of the whole input by the engine (§4.2). */
function layeredLayout(engine: LayeredEngine, input: LayoutInput, metrics?: EngineMetrics): Placed {
  const { groups, parent } = shownGroups(input);
  // a branch runs on past the trunk of a shared end with room for its mark (§4.2 Column ends)
  const grow = hasColumnEnds(input) ? trunkLength(input) : 0;
  const port = (offset: number | undefined): EnginePort | undefined => (offset === undefined ? undefined : { offset, side: 'facing' });
  const model = engine({
    direction: 'LR',
    nodes: input.nodes.map((n) => ({ id: n.id, width: n.width, height: n.height, ...(parent.has(n.id) ? { parent: groupId(parent.get(n.id)!) } : {}) })),
    edges: input.edges.map((e) => {
      const source = port(portsOf(e).source);
      const target = port(portsOf(e).target);
      return {
        id: e.id,
        source: e.from,
        target: e.to,
        minLen: 1,
        ...(e.width > 0 ? { label: { width: e.width, height: e.height } } : {}),
        ...(e.startLabel ? { startLabel: { width: e.startLabel.width, height: e.startLabel.height } } : {}),
        ...(e.endLabel ? { endLabel: { width: e.endLabel.width, height: e.endLabel.height } } : {}),
        ...(e.bothHeads ? { heads: { source: true, target: true } } : {}),
        ...(source || target ? { ports: { ...(source ? { source } : {}), ...(target ? { target } : {}) } } : {}),
      };
    }),
    groups: groups.map((g) => ({
      id: groupId(g.name),
      padding: { top: GROUP_PAD + GROUP_TITLE, right: GROUP_PAD, bottom: GROUP_PAD, left: GROUP_PAD },
      title: { width: g.titleWidth, height: 16 },
    })),
    spacing: { ...SPACING, rank: input.rankGap ?? SPACING.rank },
    diagramPadding: PADDING,
    routing: input.routing ?? 'curved',
    headRoom: input.headRoom ?? HEAD_ROOM,
    ...(metrics && (input.endRoom || grow > 0)
      ? {
          metrics: {
            ...metrics,
            portPitch: Math.max(metrics.portPitch, input.endRoom?.portPitch ?? 0),
            trackMargin: Math.max(metrics.trackMargin, input.endRoom?.trackMargin ?? 0) + grow,
          },
        }
      : {}),
  });
  const nodes: Record<string, Point> = {};
  for (const n of input.nodes) {
    const p = model.nodes.get(n.id);
    if (p) nodes[n.id] = { x: p.x, y: p.y };
  }
  const edges: Record<string, LayoutRoute> = {};
  const at = (p: Point | undefined): Point | undefined => (p ? { x: p.x, y: p.y } : undefined);
  for (const e of input.edges) {
    const route = model.edges.get(e.id);
    if (!route) continue;
    const label = at(route.label);
    const startLabel = at(route.startLabel);
    const endLabel = at(route.endLabel);
    edges[e.id] = {
      points: route.points.map((p) => ({ x: p.x, y: p.y })),
      ...(label ? { label } : {}),
      ...(startLabel ? { startLabel } : {}),
      ...(endLabel ? { endLabel } : {}),
    };
  }
  return { width: model.width, height: model.height, nodes, edges };
}

/**
 * The parts laid out each on its own and packed in rows (§4.2): each part in the rectangle of its layout, margin
 * included, so the rectangles touch and the boxes of two parts stay twice the margin apart.
 */
function packedLayout(engine: LayeredEngine, input: LayoutInput, parts: readonly Part[], metrics?: EngineMetrics): Placed {
  const size = new Map(input.nodes.map((n) => [n.id, n]));
  const laid = parts.map((part): Placed => {
    if (!part.layered) {
      const n = size.get(part.ids[0])!;
      return { width: n.width + 2 * PADDING, height: n.height + 2 * PADDING, nodes: { [n.id]: { x: PADDING + n.width / 2, y: PADDING + n.height / 2 } }, edges: {} };
    }
    const ids = new Set(part.ids);
    return layeredLayout(engine, {
      ...input,
      nodes: input.nodes.filter((n) => ids.has(n.id)),
      edges: input.edges.filter((e) => ids.has(e.from)),
      ...(input.groups ? { groups: input.groups.filter((g) => g.members.some((m) => ids.has(m))) } : {}),
    }, metrics);
  });
  const packing = packRects(laid, input.screen ?? SCREEN);
  const nodes: Record<string, Point> = {};
  const edges: Record<string, LayoutRoute> = {};
  laid.forEach((p, i) => {
    const { x: dx, y: dy } = packing.at[i];
    const move = (q: Point): Point => ({ x: q.x + dx, y: q.y + dy });
    for (const [id, c] of Object.entries(p.nodes)) nodes[id] = move(c);
    for (const [id, r] of Object.entries(p.edges)) {
      edges[id] = {
        points: r.points.map(move),
        ...(r.label ? { label: move(r.label) } : {}),
        ...(r.startLabel ? { startLabel: move(r.startLabel) } : {}),
        ...(r.endLabel ? { endLabel: move(r.endLabel) } : {}),
      };
    }
  });
  return { width: packing.width, height: packing.height, nodes, edges };
}

/** The width-to-height ratio of the screen that a packing is chosen for (§4.2). */
const SCREEN = 16 / 10;

/**
 * Packs rectangles in rows (§4.2): tallest first, then widest, then in their order. The first rectangle of a row
 * sets its height, the next ones stack in columns down to it, and a row ends where its next column would pass the
 * row width. Of the row widths that change the packing, the one kept is the packing that a 16:10 screen shows
 * largest, the narrowest on a tie. Gives the top left corner of each rectangle.
 */
function packRects(rects: readonly Size[], ratio: number): { at: Point[]; width: number; height: number } {
  const order = rects.map((_, i) => i).sort((a, b) => rects[b].height - rects[a].height || rects[b].width - rects[a].width || a - b);
  /** The packing at a row width, and the least width that would let one more column into a row. */
  const pack = (limit: number): { at: Point[]; width: number; height: number; next: number } => {
    const at: Point[] = [];
    let [width, top, rowHeight, colLeft, colWidth, colBottom] = [0, 0, 0, 0, 0, 0];
    let next = Infinity;
    for (const i of order) {
      const r = rects[i];
      const under = rowHeight > 0 && colBottom + r.height <= rowHeight;
      // a shorter rectangle may be wider than its column, which then widens
      if (under && colLeft + r.width > limit) next = Math.min(next, colLeft + r.width);
      if (under && colLeft + r.width <= limit) {
        // under the last one of the column
        at[i] = { x: colLeft, y: top + colBottom };
        colBottom += r.height;
        colWidth = Math.max(colWidth, r.width);
      } else if (rowHeight > 0 && colLeft + colWidth + r.width <= limit) {
        // a new column to the right
        colLeft += colWidth;
        at[i] = { x: colLeft, y: top };
        [colWidth, colBottom] = [r.width, r.height];
      } else {
        // a new row
        if (rowHeight > 0) next = Math.min(next, colLeft + colWidth + r.width);
        top += rowHeight;
        at[i] = { x: 0, y: top };
        [rowHeight, colLeft, colWidth, colBottom] = [r.height, 0, r.width, r.height];
      }
      width = Math.max(width, colLeft + colWidth);
    }
    return { at, width, height: top + rowHeight, next };
  };
  /** The area of the rectangle of the screen's ratio around a packing. */
  const screen = (p: { width: number; height: number }): number => Math.max(p.width, p.height * ratio) * Math.max(p.height, p.width / ratio);
  let limit = Math.max(0, ...rects.map((r) => r.width));
  let best = pack(limit);
  for (let p = best; p.next < Infinity; ) {
    limit = p.next;
    p = pack(limit);
    if (screen(p) < screen(best)) best = p;
  }
  return { at: best.at, width: best.width, height: best.height };
}

/** The frame of each group around its shown boxes (`database-diagram-file.md` §6.4). */
function groupFrames(input: LayoutInput, nodes: Readonly<Record<string, Point>>): Record<string, Frame> {
  const size = new Map(input.nodes.map((n) => [n.id, n]));
  const out: Record<string, Frame> = {};
  for (const g of input.groups ?? []) {
    const boxes = g.members.filter((m) => nodes[m] && size.has(m)).map((m) => boxAt(nodes[m], size.get(m)!));
    if (boxes.length === 0) continue;
    const x0 = Math.min(...boxes.map((b) => b.x0)) - GROUP_PAD;
    const y0 = Math.min(...boxes.map((b) => b.y0)) - GROUP_PAD - GROUP_TITLE;
    const x1 = Math.max(...boxes.map((b) => b.x1), x0 + g.titleWidth + 2 * GROUP_PAD) + GROUP_PAD;
    const y1 = Math.max(...boxes.map((b) => b.y1)) + GROUP_PAD;
    out[g.name] = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }
  return out;
}

/**
 * The layout of an arranged diagram (`database-diagram-file.md` §6): every box at its position, the new ones placed
 * next to their neighbours, the lines routed around the boxes, and the end texts placed as the layered layout does.
 */
function arrangedLayout(input: LayoutInput): LayoutResult {
  const routing = input.routing ?? 'curved';
  const corners = placeNewBoxes(input.nodes, input.edges, input.positions ?? {}, input.groups, input.rankGap);
  const routes = routeArranged(input.nodes, corners, input.edges, {
    routing,
    portPitch: input.endRoom?.portPitch ?? 16,
    // a branch runs on past the trunk of a shared end with room for its mark (§6.3 Column ends)
    trackMargin: (input.endRoom?.trackMargin ?? 20) + (hasColumnEnds(input) ? trunkLength(input) : 0),
  });
  const nodes: Record<string, Point> = {};
  for (const n of input.nodes) nodes[n.id] = { x: corners[n.id].x + n.width / 2, y: corners[n.id].y + n.height / 2 };
  const edges: Record<string, LayoutRoute> = {};
  for (const e of input.edges) {
    const r = routes[e.id];
    if (!r) continue;
    edges[e.id] = { points: r.points, ...(e.width > 0 && r.label ? { label: r.label } : {}) };
  }
  const shared = shareEnds(input, nodes, edges, true);
  placeEndTexts(input, nodes, edges, shared.texts);
  const groups = groupFrames(input, nodes);
  // the drawing spans every box, frame, route and text, with the margin
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number): void => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  for (const n of input.nodes) {
    add(corners[n.id].x, corners[n.id].y);
    add(corners[n.id].x + n.width, corners[n.id].y + n.height);
  }
  for (const f of Object.values(groups)) {
    add(f.x, f.y);
    add(f.x + f.width, f.y + f.height);
  }
  for (const e of input.edges) {
    const r = edges[e.id];
    for (const p of r?.points ?? []) add(p.x, p.y);
    for (const [at, size] of [[r?.label, e.width > 0 ? { width: e.width, height: e.height } : undefined], [r?.startLabel, e.startLabel], [r?.endLabel, e.endLabel]] as const) {
      if (at && size) {
        add(at.x - size.width / 2, at.y - size.height / 2);
        add(at.x + size.width / 2, at.y + size.height / 2);
      }
    }
  }
  if (x0 === Infinity) [x0, y0, x1, y1] = [0, 0, 0, 0];
  return {
    seq: input.seq,
    left: x0 - PADDING,
    top: y0 - PADDING,
    width: x1 - x0 + 2 * PADDING,
    height: y1 - y0 + 2 * PADDING,
    nodes,
    edges,
    groups,
    ...(shared.trunks.length > 0 ? { trunks: shared.trunks } : {}),
  };
}

interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

const boxAt = (c: Point, s: Size, pad = 0): Box => ({ x0: c.x - s.width / 2 - pad, x1: c.x + s.width / 2 + pad, y0: c.y - s.height / 2 - pad, y1: c.y + s.height / 2 + pad });
const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Whether the segment `a` – `b` crosses the box (Liang–Barsky clipping). */
function crosses(a: Point, b: Point, r: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [
    [-dx, a.x - r.x0],
    [dx, r.x1 - a.x],
    [-dy, a.y - r.y0],
    [dy, r.y1 - a.y],
  ] as const) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

/** The longest step next to an end that `straightenEnds` takes out, and the room it keeps on the side of a box. */
const JOG = 10;
const CORNER = 12;
const PITCH = 8;

/**
 * Takes out the small step that a stepped line makes right after it leaves a box or before it enters one (§4.2): the
 * engine spreads the ends on a side and lines each up with its track a little further on. The end moves along the
 * side to where its line runs on, when it stays clear of the corners and of the other ends of that side.
 */
function straightenEnds(input: LayoutInput, nodes: Record<string, Point>, edges: Record<string, LayoutRoute>): void {
  const size = new Map(input.nodes.map((n) => [n.id, n]));
  const flat = (a: Point, b: Point, axis: 'x' | 'y'): boolean => Math.abs(a[axis] - b[axis]) < 0.5;
  /** The ends of every line, by the box they are on. */
  const endsOf = new Map<string, Point[]>();
  for (const e of input.edges) {
    const p = edges[e.id]?.points;
    if (!p || p.length < 2) continue;
    for (const [id, at] of [[e.from, p[0]], [e.to, p[p.length - 1]]] as const) {
      const list = endsOf.get(id);
      if (list) list.push(at);
      else endsOf.set(id, [at]);
    }
  }
  for (const e of input.edges) {
    const route = edges[e.id];
    if (!route || e.from === e.to) continue;
    let points = route.points.map((p) => ({ x: p.x, y: p.y }));
    for (const [node, reversed] of [[e.from, false], [e.to, true]] as const) {
      // an end at a column stays at its row
      if ((reversed ? portsOf(e).target : portsOf(e).source) !== undefined) continue;
      const p = reversed ? [...points].reverse() : points;
      const box = size.get(node);
      const c = nodes[node];
      if (!box || !c || p.length < 4) continue;
      const [p0, p1, p2, p3] = p;
      const own = reversed ? route.points[route.points.length - 1] : route.points[0];
      // a leg off the side, a short step across, and a leg on in the same direction
      for (const [along, across] of [['y', 'x'], ['x', 'y']] as const) {
        if (!flat(p0, p1, along) || !flat(p1, p2, across) || !flat(p2, p3, along)) continue;
        const step = p2[along] - p1[along];
        if (Math.abs(step) < 0.5 || Math.abs(step) > JOG) continue;
        const to = p2[along];
        const half = (along === 'y' ? box.height : box.width) / 2;
        const middle = c[along];
        if (to < middle - half + CORNER || to > middle + half - CORNER) continue;
        const others = (endsOf.get(node) ?? []).filter((q) => q !== own && Math.abs(q[across] - p0[across]) < 0.5);
        if (others.some((q) => Math.abs(q[along] - to) < PITCH)) continue;
        p0[along] = to;
        p1[along] = to;
      }
      if (reversed) points = p.reverse();
    }
    edges[e.id] = { ...route, points };
    // the moved ends are what the next lines keep their distance from
    const list = endsOf.get(e.from);
    if (list) list[list.indexOf(route.points[0])] = points[0];
    const back = endsOf.get(e.to);
    if (back) back[back.indexOf(route.points[route.points.length - 1])] = points[points.length - 1];
  }
}

/** Room between an end text and the box, along the line, and between the text and its line. */
const TEXT_ALONG = 4;
const TEXT_ACROSS = 4;
/** Room kept around the lines, boxes and texts that an end text must not touch. */
const CLEARANCE = 2;
/** The furthest an end text moves out along its line to find room. */
const MAX_PUSH = 40;

/**
 * Places the texts at the ends of the lines (§4.2) where they touch nothing: beside the last leg of their line, on
 * either side, as close to the box as the boxes, the lines, the middle labels and the texts placed before leave room
 * for. A text that cannot be free of all of them takes the place that touches the fewest. The engine's own place
 * avoids boxes and texts, not lines.
 */
function placeEndTexts(input: LayoutInput, nodes: Record<string, Point>, edges: Record<string, LayoutRoute>, branches: ReadonlyMap<string, BranchEnds> = new Map()): void {
  const ends = input.edges.filter((e) => edges[e.id] && (e.startLabel || e.endLabel));
  if (ends.length === 0) return;
  const boxes = new Cells<Box>();
  for (const n of input.nodes) if (nodes[n.id]) boxes.add(boxAt(nodes[n.id], n, CLEARANCE), boxAt(nodes[n.id], n, CLEARANCE));
  const legs = new Cells<readonly [Point, Point]>();
  for (const e of input.edges) {
    const p = edges[e.id]?.points ?? [];
    for (let i = 1; i < p.length; i++) {
      const [a, b] = [p[i - 1], p[i]];
      legs.add({ x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y) }, [a, b]);
    }
  }
  const taken = new Cells<Box>();
  const take = (r: Box): void => taken.add(r, r);
  for (const e of input.edges) {
    const label = edges[e.id]?.label;
    if (label && e.width > 0) take(boxAt(label, { width: e.width, height: e.height }, CLEARANCE));
  }
  const place = (points: readonly Point[], size: Size): Point | undefined => {
    const p = points[0];
    const q = points.find((x) => Math.hypot(x.x - p.x, x.y - p.y) > 0.5);
    if (!q) return undefined;
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    const dx = (q.x - p.x) / length;
    const dy = (q.y - p.y) / length;
    // the half extents of the text along the leg and across it
    const along = (Math.abs(dx) * size.width + Math.abs(dy) * size.height) / 2;
    const across = (Math.abs(dy) * size.width + Math.abs(dx) * size.height) / 2;
    // the side the line does not turn to first, as the engine prefers
    const turn = points.find((x) => Math.abs((x.x - p.x) * -dy + (x.y - p.y) * dx) > 1e-6);
    const lean = turn ? Math.sign((turn.x - p.x) * -dy + (turn.y - p.y) * dx) : 1;
    let best: { at: Point; cost: number } | undefined;
    // along its leg and a little past its bend, but never far from its end: a text far out reads as another line's
    const reach = Math.min(Math.max(0, length - 2 * along - TEXT_ALONG) + 12, MAX_PUSH);
    for (const side of [-lean, lean]) {
      for (let push = 0; push <= reach; push += 2) {
        const out = TEXT_ALONG + along + push;
        const off = side * (TEXT_ACROSS + across);
        const at = { x: p.x + dx * out - dy * off, y: p.y + dy * out + dx * off };
        const r = boxAt(at, size);
        let cost = push + (side === lean ? 1 : 0);
        for (const b of boxes.near(r)) if (overlaps(r, b)) cost += 1000;
        for (const t of taken.near(r)) if (overlaps(r, t)) cost += 500;
        const padded = boxAt(at, size, CLEARANCE);
        for (const [a, b] of legs.near(padded)) if (crosses(a, b, padded)) cost += 200;
        if (!best || cost < best.cost) best = { at, cost };
        if (cost < 2) break;
      }
    }
    return best?.at;
  };
  for (const e of ends) {
    const route = edges[e.id];
    const set = (key: 'startLabel' | 'endLabel', points: readonly Point[], size: Size): void => {
      const at = place(points, size);
      if (!at) return;
      edges[e.id] = { ...edges[e.id], [key]: at };
      take(boxAt(at, size, CLEARANCE));
    };
    // at a shared end, beside its branch where its mark would start (§4.2 End texts)
    const own = branches.get(e.id);
    if (e.startLabel) set('startLabel', own?.start ?? route.points, e.startLabel);
    if (e.endLabel) set('endLabel', own?.end ?? [...route.points].reverse(), e.endLabel);
  }
}

// ---------------------------------------------------------------------------
// line ends at the columns (§4.4)
// ---------------------------------------------------------------------------

/** The rows of a box as the webview draws them (§4.3): the header, then one row per shown column 4 pixels below it. */
const BOX_HEADER = 42;
const BOX_ROWS_TOP = BOX_HEADER + 4;
const BOX_ROW = 18;

/** What a box shows of its columns, for `columnPort`. */
export interface BoxRows {
  /** The columns in its rows, in their order. */
  readonly shown: readonly string[];
  /** A `▸` row follows them, which stands for the columns the box hides. */
  readonly more: boolean;
  /** The box shows its header alone, though its object has columns. */
  readonly headerOnly: boolean;
}

/**
 * Where an end that meets `columns` meets its box (§4.4), measured from the top of the box: the middle of the row of
 * the first of them that the box shows, else of its `▸` row, else of its header when the box shows its header alone.
 * `undefined` when the end meets the box anywhere: no columns, or none that the box shows or hides.
 */
export function columnPort(rows: BoxRows, columns: readonly string[]): number | undefined {
  if (columns.length === 0) return undefined;
  if (rows.headerOnly) return BOX_HEADER / 2;
  for (const c of columns) {
    const i = rows.shown.indexOf(c);
    if (i >= 0) return BOX_ROWS_TOP + i * BOX_ROW + BOX_ROW / 2;
  }
  return rows.more ? BOX_ROWS_TOP + rows.shown.length * BOX_ROW + BOX_ROW / 2 : undefined;
}

/** The points of a line from where the texts of its shared ends start, outward. */
interface BranchEnds {
  readonly start?: readonly Point[];
  readonly end?: readonly Point[];
}

/** How wide a mark is across its line, half of it, and the room it keeps from the other lines of its shared end. */
const MARK_HALF_WIDTH = 6;
const MARK_CLEARANCE = 2;
/** The steps in which a mark moves out along its branch. */
const MARK_STEP = 2;

const lengthOf = (points: readonly Point[]): number => {
  let l = 0;
  for (let i = 1; i < points.length; i++) l += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  return l;
};

/** The point at `d` along a polyline, with the index of the leg it is on. */
function along(points: readonly Point[], d: number): { at: Point; leg: number } {
  let left = Math.max(0, d);
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= l || i === points.length - 1) {
      const t = l > 0 ? Math.min(1, left / l) : 0;
      return { at: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, leg: i };
    }
    left -= l;
  }
  return { at: points[0], leg: 1 };
}

/** The part of a polyline from `d0` to `d1` along it. */
function cut(points: readonly Point[], d0: number, d1: number): Point[] {
  const a = along(points, d0);
  const b = along(points, Math.max(d0, d1));
  return [a.at, ...points.slice(a.leg, b.leg), b.at];
}

/** How far two polylines from one point run together: along the same legs, in the same direction. */
function together(p: readonly Point[], q: readonly Point[]): number {
  let [i, j] = [1, 1];
  let [a, b] = [p[0], q[0]];
  let length = 0;
  while (i < p.length && j < q.length) {
    const [lp, lq] = [Math.hypot(p[i].x - a.x, p[i].y - a.y), Math.hypot(q[j].x - b.x, q[j].y - b.y)];
    if (lp < 1e-6) {
      a = p[i++];
      continue;
    }
    if (lq < 1e-6) {
      b = q[j++];
      continue;
    }
    const [dp, dq] = [{ x: (p[i].x - a.x) / lp, y: (p[i].y - a.y) / lp }, { x: (q[j].x - b.x) / lq, y: (q[j].y - b.y) / lq }];
    if (Math.abs(dp.x * dq.y - dp.y * dq.x) > 1e-3 || dp.x * dq.x + dp.y * dq.y < 0) break;
    const step = Math.min(lp, lq);
    length += step;
    a = lp - step < 1e-6 ? p[i++] : { x: a.x + dp.x * step, y: a.y + dp.y * step };
    b = lq - step < 1e-6 ? q[j++] : { x: b.x + dq.x * step, y: b.y + dq.y * step };
  }
  return length;
}

/** The least distance between the segments `a` – `b` and `c` – `d`. */
function segmentGap(a: Point, b: Point, c: Point, d: Point): number {
  const toSegment = (p: Point, s: Point, t: Point): number => {
    const [dx, dy] = [t.x - s.x, t.y - s.y];
    const l = dx * dx + dy * dy;
    const k = l > 0 ? Math.max(0, Math.min(1, ((p.x - s.x) * dx + (p.y - s.y) * dy) / l)) : 0;
    return Math.hypot(p.x - (s.x + dx * k), p.y - (s.y + dy * k));
  };
  const side = (p: Point, s: Point, t: Point): number => Math.sign((t.x - s.x) * (p.y - s.y) - (t.y - s.y) * (p.x - s.x));
  if (side(a, c, d) * side(b, c, d) < 0 && side(c, a, b) * side(d, a, b) < 0) return 0;
  return Math.min(toSegment(a, c, d), toSegment(b, c, d), toSegment(c, a, b), toSegment(d, a, b));
}

/**
 * The distances along a route at which a mark may start (§4.2 Shared ends), in order: every `MARK_STEP` pixels from
 * `split` to `length`, and each later bend, `ends` being where the legs end. One at a time: nearly every mark takes
 * one of the first, while a long route has tens of thousands.
 */
function* markPlaces(split: number, length: number, ends: readonly number[]): Generator<number> {
  const steps = Math.floor(Math.max(0, length - split) / MARK_STEP);
  let bend = 0;
  for (let k = 0; k <= steps; k++) {
    const step = split + k * MARK_STEP;
    for (; bend < ends.length && ends[bend] <= step; bend++) if (ends[bend] > split && ends[bend] < step) yield ends[bend];
    yield step;
  }
  for (; bend < ends.length; bend++) if (ends[bend] > split) yield ends[bend];
}

/** Whether two segments are more than `gap` apart along an axis, and so in any direction: cheaper than `segmentGap`. */
const farApart = (a: Point, b: Point, c: Point, d: Point, gap: number): boolean =>
  Math.min(c.x, d.x) - Math.max(a.x, b.x) > gap ||
  Math.min(a.x, b.x) - Math.max(c.x, d.x) > gap ||
  Math.min(c.y, d.y) - Math.max(a.y, b.y) > gap ||
  Math.min(a.y, b.y) - Math.max(c.y, d.y) > gap;

/**
 * The trunks of the ends that several lines share (§4.2 Shared ends, Crowded sides; §4.4): the ends of lines at one place
 * of one box, at a column or on a side too crowded to spread them.
 * Each route that does not leave the place along the side's normal for the trunk length gets a bend there, so the
 * routes run together; a route leaves the trunk where it stops running with the last other route. Sets the branch of
 * each such line and where the marks of its shared ends start, and gives the points from there for the end texts.
 */
function shareEnds(input: LayoutInput, nodes: Readonly<Record<string, Point>>, edges: Record<string, LayoutRoute>, arranged = false): { trunks: LayoutTrunk[]; texts: Map<string, BranchEnds> } {
  const trunks: LayoutTrunk[] = [];
  const texts = new Map<string, BranchEnds>();
  const size = new Map(input.nodes.map((n) => [n.id, n]));
  const trunk = trunkLength(input);
  const room = input.headRoom ?? HEAD_ROOM;
  interface End {
    readonly edge: LayoutEdgeInput;
    readonly source: boolean;
  }
  /** The route from the end outward. */
  const outward = (end: End): Point[] => {
    const p = edges[end.edge.id].points;
    return end.source ? [...p] : [...p].reverse();
  };
  const groups = new Map<string, End[]>();
  for (const e of input.edges) {
    const route = edges[e.id];
    // a self-reference keeps its loop
    if (!route || route.points.length < 2 || e.from === e.to) continue;
    for (const source of [true, false]) {
      const at = source ? route.points[0] : route.points[route.points.length - 1];
      const key = `${source ? e.from : e.to}|${Math.round(at.x * 2)}|${Math.round(at.y * 2)}`;
      const list = groups.get(key);
      if (list) list.push({ edge: e, source });
      else groups.set(key, [{ edge: e, source }]);
    }
  }
  /** Whether every route of a group is the same from end to end: none of them leaves the others. */
  const same = (group: readonly End[]): boolean => {
    const [first, ...rest] = group.map(outward);
    return rest.every((p) => p.length === first.length && p.every((q, i) => Math.hypot(q.x - first[i].x, q.y - first[i].y) < 0.5));
  };
  // the ends at a column, or that a crowded side gives one place (§4.2 Crowded sides)
  const shared = [...groups.values()].filter((g) => g.length > 1 && !same(g));
  // the trunk: each route leaves the place along the side's normal for the trunk length
  for (const group of shared) {
    const { edge, source } = group[0];
    const id = source ? edge.from : edge.to;
    const c = nodes[id];
    const box = size.get(id);
    if (!c || !box) continue;
    const p = outward(group[0])[0];
    const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.5;
    const normal = near(p.x, c.x - box.width / 2)
      ? { x: -1, y: 0 }
      : near(p.x, c.x + box.width / 2)
        ? { x: 1, y: 0 }
        : near(p.y, c.y - box.height / 2)
          ? { x: 0, y: -1 }
          : near(p.y, c.y + box.height / 2)
            ? { x: 0, y: 1 }
            : undefined;
    if (!normal) continue;
    for (const end of group) {
      const points = outward(end);
      const q = points.find((x) => Math.hypot(x.x - p.x, x.y - p.y) > 0.5);
      if (!q) continue;
      const l = Math.hypot(q.x - p.x, q.y - p.y);
      const straight = Math.abs((q.x - p.x) / l - normal.x) < 1e-3 && Math.abs((q.y - p.y) / l - normal.y) < 1e-3;
      if (straight && l >= trunk - 0.5) continue;
      // an arranged route that turns sooner, between close boxes, keeps its turn: the trunk is shorter there, and there
      // is none where the route runs along the side, between boxes that touch
      const alongSide = Math.abs((q.x - p.x) * normal.x + (q.y - p.y) * normal.y) < 1e-3;
      if (arranged && input.routing !== 'straight' && (straight || alongSide)) continue;
      points.splice(1, 0, { x: p.x + normal.x * trunk, y: p.y + normal.y * trunk });
      const route = edges[end.edge.id];
      edges[end.edge.id] = { ...route, points: end.source ? points : points.reverse() };
    }
  }
  // where each line leaves its trunks, and where the marks of its shared ends start
  const splits = new Map<string, { start?: number; end?: number }>();
  for (const group of shared) {
    const routes = group.map(outward);
    const paths: Point[][] = [];
    /** The middle lines of the marks placed so far at this end. */
    const placed: (readonly [Point, Point])[] = [];
    group.forEach((end, i) => {
      const points = routes[i];
      const others = routes.filter((_, j) => j !== i);
      const split = Math.max(...others.map((o) => together(points, o)));
      paths.push(cut(points, 0, split));
      // the first place along the branch where the mark lies on one leg, clear of the other lines of the end and of
      // the marks placed before it: branches that run close together get their marks one after the other
      const length = lengthOf(points);
      const mark = room + (end.source ? (end.edge.startMarker ?? 0) : 0);
      // the distance along the route at which each leg ends; the places tried: every 2 pixels and each bend
      const ends: number[] = [];
      for (let k = 1, d = 0; k < points.length; k++) ends.push((d += Math.hypot(points[k].x - points[k - 1].x, points[k].y - points[k - 1].y)));
      let start = split;
      search: for (const t of markPlaces(split, length, ends)) {
        if (t + mark > length + 1e-6) break;
        // on one leg
        const leg = ends.findIndex((d) => t < d - 1e-6);
        if (leg < 0 || t + mark > ends[leg] + 1e-6) continue;
        const a = along(points, t);
        const b = along(points, t + mark);
        const dx = (b.at.x - a.at.x) / mark;
        const dy = (b.at.y - a.at.y) / mark;
        const from = { x: a.at.x - dx * MARK_CLEARANCE, y: a.at.y - dy * MARK_CLEARANCE };
        const to = { x: b.at.x + dx * MARK_CLEARANCE, y: b.at.y + dy * MARK_CLEARANCE };
        for (const o of others) {
          for (let k = 1; k < o.length; k++) {
            if (farApart(from, to, o[k - 1], o[k], MARK_HALF_WIDTH + MARK_CLEARANCE + 1e-6)) continue;
            if (segmentGap(from, to, o[k - 1], o[k]) < MARK_HALF_WIDTH + MARK_CLEARANCE) continue search;
          }
        }
        for (const [p, q] of placed) if (segmentGap(a.at, b.at, p, q) < 2 * MARK_HALF_WIDTH + MARK_CLEARANCE) continue search;
        start = t;
        break;
      }
      const at = along(points, start);
      const next = along(points, Math.min(length, start + 1));
      placed.push([at.at, along(points, Math.min(length, start + mark)).at]);
      const place: MarkPlace = { at: at.at, toward: next.at };
      const route = edges[end.edge.id];
      edges[end.edge.id] = { ...route, [end.source ? 'startMark' : 'endMark']: place };
      const s = splits.get(end.edge.id) ?? {};
      splits.set(end.edge.id, { ...s, [end.source ? 'start' : 'end']: split });
      texts.set(end.edge.id, { ...texts.get(end.edge.id), [end.source ? 'start' : 'end']: cut(points, start, length) });
    });
    trunks.push({ edges: [...new Set(group.map((end) => end.edge.id))], paths });
  }
  for (const [id, s] of splits) {
    const route = edges[id];
    const length = lengthOf(route.points);
    const from = s.start ?? 0;
    edges[id] = { ...route, branch: cut(route.points, from, Math.max(from, length - (s.end ?? 0))) };
  }
  return { trunks, texts };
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

/** The frame of each box of a layout, as drawn: `nodes` gives the sizes, `result` the centers. */
export function boxFrames(nodes: LayoutInput['nodes'], result: Pick<LayoutResult, 'nodes'>): Record<string, Frame> {
  const out: Record<string, Frame> = {};
  for (const n of nodes) {
    const c = result.nodes[n.id];
    if (c) out[n.id] = { x: c.x - n.width / 2, y: c.y - n.height / 2, width: n.width, height: n.height };
  }
  return out;
}

/**
 * What a selection rectangle or Select All picks (`database-diagram-file.md` §4.1): every box, or the boxes wholly
 * inside the rectangle from `from` to `to`, any two opposite corners, alone or added to `selected`.
 */
export type BoxPick = { readonly all: true } | { readonly from: Point; readonly to: Point; readonly add: boolean };

/** The selection after a pick: the ids of `frames` in their order, after those of `selected` that it keeps. */
export function pickBoxes(frames: Readonly<Record<string, Frame>>, selected: Iterable<string>, pick: BoxPick): string[] {
  if ('all' in pick) return Object.keys(frames);
  const x0 = Math.min(pick.from.x, pick.to.x);
  const x1 = Math.max(pick.from.x, pick.to.x);
  const y0 = Math.min(pick.from.y, pick.to.y);
  const y1 = Math.max(pick.from.y, pick.to.y);
  const out = new Set(pick.add ? selected : []);
  for (const [id, f] of Object.entries(frames)) {
    if (f.x >= x0 && f.y >= y0 && f.x + f.width <= x1 && f.y + f.height <= y1) out.add(id);
  }
  return [...out];
}

/** The zoom and pan of the diagram: a point `p` of the diagram is at `p * k + (x, y)` on the panel. */
export interface ViewTransform {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

/** How close to the left and top edges of the panel `anchoredView` lets a box's corner come (`database-diagram.md` §4.5). */
export const ANCHOR_MARGIN = 8;

/**
 * The view after the columns of a box opened or closed (`database-diagram.md` §4.5): at the zoom of `view`, the top
 * left corner of `box` (in the new layout) at `at` on a panel of `panel`'s size. Then, along each axis, a box that fits
 * comes wholly into view by the least pan; one that does not gets its corner `ANCHOR_MARGIN` from the edge when it was
 * farther in, so that it shows as far as the panel allows from its header.
 */
export function anchoredView(view: ViewTransform, box: Frame, at: Point, panel: { readonly width: number; readonly height: number }): ViewTransform {
  const { k } = view;
  /** Where the corner goes along one axis. */
  const place = (corner: number, size: number, room: number): number => {
    const last = room - size * k;
    return last >= ANCHOR_MARGIN ? Math.min(Math.max(corner, ANCHOR_MARGIN), last) : Math.min(corner, ANCHOR_MARGIN);
  };
  return { k, x: place(at.x, box.width, panel.width) - box.x * k, y: place(at.y, box.height, panel.height) - box.y * k };
}

/** What the bundled script sets as `globalThis.databaseDiagramLayout`, for the page and its worker. */
export interface LayoutModule {
  layout(input: LayoutInput): LayoutResult;
  boxFrames: typeof boxFrames;
  pickBoxes: typeof pickBoxes;
  anchoredView: typeof anchoredView;
  columnPort: typeof columnPort;
  corners: typeof corners;
  legsPath: typeof legsPath;
  fittedView: typeof fittedView;
  zoomedView: typeof zoomedView;
  nearestBox: typeof nearestBox;
  /** For the calculation view graph (`calculation-view-graph.md` §10.1). */
  traceColumn: typeof traceColumn;
  /** Starts answering layout requests: called in the worker. */
  startWorker(): void;
}
