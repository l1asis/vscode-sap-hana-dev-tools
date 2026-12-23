/**
 * The bottom-to-top layout of the calculation view graph (docs/specs/diagnostics/calculation-view-graph.md §4). The
 * layout and the routes of `layout.ts` and `route.ts` run from left to right: the graph is turned by a quarter, laid
 * out, and turned back, so that all their rules hold for it too. Pure, and part of the layout bundle.
 */
import type { Frame, LayoutInput, LayoutResult, Point, Size } from './layout';

/** The room that a stretched place keeps between boxes: for a line above and below, and side by side (§4.2). */
const GAP_BELOW = 44;
const GAP_BESIDE = 28;
/** Boxes of a modeler are about 30 pixels tall: places closer than this are in one row. */
const ROW = 30;
/** Places that need more than this would tear the graph apart: it is laid out automatically. */
const MAX_STRETCH = 4;
/** The room around a layout, as the other diagrams have it. */
const MARGIN = 24;
/** The least width that the rows of boxes without lines may fill. */
const ROW_WIDTH = 900;

const overlap = (a0: number, a1: number, b0: number, b1: number): boolean => a0 < b1 && b0 < a1;

/**
 * The saved places, stretched along each axis by the least factor that gives the boxes room (§4.2): those of a modeler
 * are made for its own, smaller boxes. `undefined` when no such factor is small enough, as for boxes at one place.
 * Boxes side by side also get the room of what goes below them without a place, their data sources, if that fits.
 */
export function stretchPlaces(nodes: LayoutInput['nodes'], edges: LayoutInput['edges'], places: Readonly<Record<string, Point>>): Record<string, Point> | undefined {
  const boxes = nodes.filter((n) => places[n.id]).map((n) => ({ ...n, ...places[n.id] }));
  const joined = new Set(edges.flatMap((e) => [JSON.stringify([e.from, e.to]), JSON.stringify([e.to, e.from])]));
  const pairs = boxes.flatMap((a, i) => boxes.slice(i + 1).map((b) => [a, b] as const));
  let down = 1;
  for (const [a, b] of pairs) {
    const [upper, lower] = a.y <= b.y ? [a, b] : [b, a];
    const distance = lower.y - upper.y;
    if (distance < ROW) continue;
    if (joined.has(JSON.stringify([a.id, b.id])) || overlap(a.x, a.x + a.width, b.x, b.x + b.width)) down = Math.max(down, (upper.height + GAP_BELOW) / distance);
  }
  const factor = (widthOf: (box: (typeof boxes)[number]) => number): number => {
    let across = 1;
    for (const [a, b] of pairs) {
      const [upper, lower] = a.y <= b.y ? [a, b] : [b, a];
      if ((lower.y - upper.y) * down >= upper.height + GAP_BESIDE) continue;
      const [left, right] = a.x <= b.x ? [a, b] : [b, a];
      across = Math.max(across, (widthOf(left) + GAP_BESIDE) / (right.x - left.x));
    }
    return across;
  };
  /** The width of the boxes that go below each box. */
  const below = new Map<string, number>();
  for (const n of nodes) {
    const reader = places[n.id] ? undefined : edges.find((e) => e.from === n.id && places[e.to])?.to;
    if (reader !== undefined) below.set(reader, (below.get(reader) ?? -GAP_BESIDE) + n.width + GAP_BESIDE);
  }
  const roomy = factor((b) => Math.max(b.width, below.get(b.id) ?? 0));
  const across = roomy <= MAX_STRETCH ? roomy : factor((b) => b.width);
  if (Math.max(down, across) > MAX_STRETCH) return undefined;
  return Object.fromEntries(boxes.map((b) => [b.id, { x: Math.round(b.x * across), y: Math.round(b.y * down) }]));
}

/**
 * Adds the boxes of `beside` to the stretched places: each in the row of its box, in the next free room to the right
 * (§4.2). Not where the row is no place below what reads the box: such a box is placed like the others.
 */
function placeBeside({ nodes, edges, beside = {} }: LayoutInput, places: Readonly<Record<string, Point>>): Record<string, Point> {
  const size = new Map(nodes.map((n) => [n.id, n]));
  const frames = Object.entries(places).map(([id, p]): Frame => ({ ...size.get(id)!, ...p }));
  const out: Record<string, Point> = { ...places };
  for (const n of nodes) {
    const row = places[n.id] ? undefined : places[beside[n.id]];
    if (!row || !edges.every((e) => e.from !== n.id || (places[e.to] && places[e.to].y + size.get(e.to)!.height + GAP_BESIDE <= row.y))) continue;
    let { x } = row;
    /** The box in the way at `x`, with the room around it. */
    const inTheWay = (): Frame | undefined =>
      frames.find((f) => overlap(x, x + n.width + GAP_BESIDE, f.x, f.x + f.width + GAP_BESIDE) && overlap(row.y, row.y + n.height + GAP_BESIDE, f.y, f.y + f.height + GAP_BESIDE));
    for (let f = inTheWay(); f; f = inTheWay()) x = f.x + f.width + GAP_BESIDE;
    out[n.id] = { x, y: row.y };
    frames.push({ ...n, x, y: row.y });
  }
  return out;
}

const turnedSize = <T extends Size>(s: T): T => ({ ...s, width: s.height, height: s.width });
/** From the turned diagram back: its right is up, its down is right. */
const back = (p: Point): Point => ({ x: p.y, y: -p.x });

/**
 * Lays `input` out from the bottom to the top with `leftToRight`, the layout of the other diagrams. Boxes without a
 * line or a place stand in rows under the rest (§4.1): most are data sources that nothing reads.
 */
export function layoutUpward(input: LayoutInput, leftToRight: (input: LayoutInput) => LayoutResult): LayoutResult {
  const joined = new Set(input.edges.flatMap((e) => [e.from, e.to]));
  const alone = input.nodes.filter((n) => !joined.has(n.id) && !input.positions?.[n.id]);
  if (alone.length === 0 || alone.length === input.nodes.length) return turnedLayout(input, leftToRight);
  const r = turnedLayout({ ...input, nodes: input.nodes.filter((n) => !alone.includes(n)) }, leftToRight);
  const nodes: Record<string, Point> = { ...r.nodes };
  const start = r.left + MARGIN;
  const end = r.left + Math.max(r.width, ROW_WIDTH) - MARGIN;
  let [x, y, row, right] = [start, r.top + r.height + MARGIN, 0, r.left + r.width];
  for (const n of alone) {
    if (x > start && x + n.width > end) [x, y, row] = [start, y + row + GAP_BESIDE, 0];
    nodes[n.id] = { x: x + n.width / 2, y: y + n.height / 2 };
    right = Math.max(right, x + n.width + MARGIN);
    row = Math.max(row, n.height);
    x += n.width + GAP_BESIDE;
  }
  return { ...r, nodes, width: right - r.left, height: y + row + MARGIN - r.top };
}

function turnedLayout(input: LayoutInput, leftToRight: (input: LayoutInput) => LayoutResult): LayoutResult {
  const { direction: _, positions, groups: __, beside = {}, ...rest } = input;
  // the boxes beside another one need no room below what reads them
  const stretched = positions && stretchPlaces(input.nodes.filter((n) => !positions[beside[n.id]]), input.edges, positions);
  const places = stretched && placeBeside(input, stretched);
  const size = new Map(input.nodes.map((n) => [n.id, n]));
  const turned: LayoutInput = {
    ...rest,
    nodes: input.nodes.map(turnedSize),
    edges: input.edges.map(({ ports: _ports, startLabel, endLabel, ...e }) => ({
      ...turnedSize(e),
      ...(startLabel ? { startLabel: turnedSize(startLabel) } : {}),
      ...(endLabel ? { endLabel: turnedSize(endLabel) } : {}),
    })),
    ...(places ? { positions: Object.fromEntries(Object.entries(places).map(([id, p]) => [id, { x: -(p.y + size.get(id)!.height), y: p.x }])) } : {}),
    screen: 10 / 16,
  };
  const r = leftToRight(turned);
  return {
    seq: r.seq,
    left: r.top,
    top: -(r.left + r.width),
    width: r.height,
    height: r.width,
    groups: {},
    nodes: Object.fromEntries(Object.entries(r.nodes).map(([id, p]) => [id, back(p)])),
    edges: Object.fromEntries(
      Object.entries(r.edges).map(([id, e]) => [
        id,
        {
          points: e.points.map(back),
          ...(e.label ? { label: back(e.label) } : {}),
          ...(e.startLabel ? { startLabel: back(e.startLabel) } : {}),
          ...(e.endLabel ? { endLabel: back(e.endLabel) } : {}),
        },
      ])
    ),
  };
}
