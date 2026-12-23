/**
 * The layout of an arranged database diagram (docs/specs/diagnostics/database-diagram-file.md §6): the boxes stand
 * where the user put them, new boxes are placed next to their neighbours, and the lines are routed around the
 * boxes. The layered engine cannot keep a box in place, so this module routes the lines itself. Pure, and part of
 * the layout bundle that the webview's worker runs.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface BoxInput {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

export interface EdgeEnds {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  /** The places of the ends at columns, from the top of their boxes (`database-diagram.md` §4.4). */
  readonly ports?: { readonly source?: number; readonly target?: number };
}

/** A grid of cells that finds the things near a rectangle fast. */
export class Cells<T> {
  private readonly cells = new Map<string, T[]>();
  constructor(private readonly size = 64) {}
  private keys(r: Rect): string[] {
    const out: string[] = [];
    for (let x = Math.floor(r.x0 / this.size); x <= Math.floor(r.x1 / this.size); x++) {
      for (let y = Math.floor(r.y0 / this.size); y <= Math.floor(r.y1 / this.size); y++) out.push(`${x},${y}`);
    }
    return out;
  }
  add(r: Rect, item: T): void {
    for (const k of this.keys(r)) {
      const list = this.cells.get(k);
      if (list) list.push(item);
      else this.cells.set(k, [item]);
    }
  }
  near(r: Rect): Set<T> {
    const out = new Set<T>();
    for (const k of this.keys(r)) for (const item of this.cells.get(k) ?? []) out.add(item);
    return out;
  }
}

const rectOf = (p: Point, b: BoxInput): Rect => ({ x0: p.x, y0: p.y, x1: p.x + b.width, y1: p.y + b.height });
const inflate = (r: Rect, d: number): Rect => ({ x0: r.x0 - d, y0: r.y0 - d, x1: r.x1 + d, y1: r.y1 + d });
const overlap = (a: Rect, b: Rect): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

// ---------------------------------------------------------------------------
// placing new boxes (§6.2)
// ---------------------------------------------------------------------------

/** Between a new box and its neighbour, between rows, and the room kept around the other boxes. */
const PLACE_GAP = 90;
const PLACE_STEP = 28;
const PLACE_ROOM = 14;
/** Between the boxes of a row, and between rows: room for a line and its label. */
const ROW_GAP = 60;
const ROW_WIDTH = 1200;
/** The room around the boxes of a group, and above them for its title (`database-diagram-file.md` §6.4). */
export const GROUP_PAD = 12;
export const GROUP_TITLE = 24;

/**
 * The top left corner of every box: those of `positions`, and for the others a free place next to a placed
 * neighbour, `gap` away (§6.2), else in rows under the rest. A new box keeps out of the frames of the groups it is not in.
 */
export function placeNewBoxes(
  boxes: readonly BoxInput[],
  edges: readonly EdgeEnds[],
  positions: Readonly<Record<string, Point>>,
  groups: readonly { readonly members: readonly string[] }[] = [],
  gap = PLACE_GAP
): Record<string, Point> {
  const out: Record<string, Point> = {};
  const placed = new Cells<Rect>(128);
  const size = new Map(boxes.map((b) => [b.id, b]));
  const put = (b: BoxInput, p: Point): void => {
    out[b.id] = p;
    placed.add(rectOf(p, b), rectOf(p, b));
  };
  for (const b of boxes) if (positions[b.id]) put(b, positions[b.id]);
  // the frames of the groups, around their placed boxes
  const frames: { rect: Rect; members: ReadonlySet<string> }[] = [];
  for (const g of groups) {
    const rects = g.members.filter((m) => out[m] && size.has(m)).map((m) => rectOf(out[m], size.get(m)!));
    if (rects.length === 0) continue;
    frames.push({
      rect: {
        x0: Math.min(...rects.map((r) => r.x0)) - GROUP_PAD,
        y0: Math.min(...rects.map((r) => r.y0)) - GROUP_PAD - GROUP_TITLE,
        x1: Math.max(...rects.map((r) => r.x1)) + GROUP_PAD,
        y1: Math.max(...rects.map((r) => r.y1)) + GROUP_PAD,
      },
      members: new Set(g.members),
    });
  }
  const free = (id: string, r: Rect): boolean => {
    const room = inflate(r, PLACE_ROOM);
    for (const o of placed.near(room)) if (overlap(room, o)) return false;
    return !frames.some((f) => !f.members.has(id) && overlap(room, f.rect));
  };
  for (let progress = true; progress; ) {
    progress = false;
    for (const b of boxes) {
      if (out[b.id]) continue;
      const e = edges.find((x) => x.from !== x.to && ((x.to === b.id && out[x.from]) || (x.from === b.id && out[x.to])));
      if (!e) continue;
      const other = e.to === b.id ? e.from : e.to;
      const n = rectOf(out[other], size.get(other)!);
      const x = e.to === b.id ? n.x1 + gap : n.x0 - gap - b.width;
      let at: Point = { x, y: n.y0 };
      for (let i = 0; i < 400; i++) {
        const y = n.y0 + (i % 2 === 1 ? 1 : -1) * Math.ceil(i / 2) * PLACE_STEP;
        if (free(b.id, rectOf({ x, y }, b))) {
          at = { x, y };
          break;
        }
      }
      put(b, at);
      progress = true;
    }
  }
  const rest = boxes.filter((b) => !out[b.id]);
  if (rest.length > 0) {
    const all = Object.entries(out).map(([id, p]) => rectOf(p, size.get(id)!));
    const left = all.length > 0 ? Math.min(...all.map((r) => r.x0)) : 0;
    let y = all.length > 0 ? Math.max(...all.map((r) => r.y1)) + gap : 0;
    let x = left;
    let row = 0;
    for (const b of rest) {
      if (x > left && x + b.width > left + ROW_WIDTH) {
        x = left;
        y += row + ROW_GAP;
        row = 0;
      }
      put(b, { x, y });
      x += b.width + ROW_GAP;
      row = Math.max(row, b.height);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// routing (§6.3)
// ---------------------------------------------------------------------------

type Side = 'left' | 'right' | 'top' | 'bottom';
const NORMAL: Readonly<Record<Side, Point>> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } };
/** The four directions of a search step: +x, -x, +y, -y. */
const DIRS: readonly Point[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];
const dirOf = (p: Point): number => (p.x > 0 ? 0 : p.x < 0 ? 1 : p.y > 0 ? 2 : 3);

/** What a bend costs, in pixels of length, and the steps a search may take before it gives up. */
const BEND = 40;
const MAX_STEPS = 40000;
/** A search first looks this far around the two ends, in this many steps. */
const WINDOW = 400;
const WINDOW_STEPS = 8000;
/** Tracks of sides that face the same way are one when they are closer than this. */
const MERGE = 4;
/** How far apart parallel tracks, and the lines between the same two fixed places, run (the edge spacing of the layered layout). */
const LINE_GAP = 16;
/** How much the search trusts its distance estimate: a little over 1 finds a route sooner, rarely a longer one. */
const GREED = 1.05;
/** The room an end keeps from the corners of its side. */
const CORNER = 12;
/** How close a route may pass a box it does not end at. */
const CLEARANCE = 4;
/** The shortest first stretch of a route on the tracks. */
const SHORTEST = CLEARANCE + 2;
/** The longest step next to an end that a route loses (`database-diagram.md` §4.2, Steps at the ends). */
const JOG = 10;

export interface RouteOptions {
  readonly routing: 'curved' | 'stepped' | 'straight';
  /** Between two ends on one side, and between a box and the first bend. */
  readonly portPitch: number;
  readonly trackMargin: number;
}

export interface ArrangedRoute {
  readonly points: readonly Point[];
  readonly label?: Point;
}

/** A small binary heap of numbers ordered by a key. */
class Heap {
  private readonly items: number[] = [];
  private readonly keys: number[] = [];
  get size(): number {
    return this.items.length;
  }
  push(item: number, key: number): void {
    const { items, keys } = this;
    let i = items.length;
    items.push(item);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      items[i] = items[p];
      keys[i] = keys[p];
      i = p;
    }
    items[i] = item;
    keys[i] = key;
  }
  pop(): number {
    const { items, keys } = this;
    const top = items[0];
    const item = items.pop()!;
    const key = keys.pop()!;
    if (items.length > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= items.length) break;
        if (c + 1 < items.length && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= key) break;
        items[i] = items[c];
        keys[i] = keys[c];
        i = c;
      }
      items[i] = item;
      keys[i] = key;
    }
    return top;
  }
}

/**
 * The sides a line leaves and enters by (§6.3 Sides); a line with an end at a column only the left and right ones.
 * `fits`: whether the line has room between these sides in a gap under twice the margin (§6.3 Narrow gaps).
 */
function sidesOf(s: Rect, t: Rect, margin: number, rows: boolean, fits: (from: Side, to: Side) => boolean): [Side, Side] {
  if (t.x0 - s.x1 >= 2 * margin) return ['right', 'left'];
  if (s.x0 - t.x1 >= 2 * margin) return ['left', 'right'];
  if (!rows && t.y0 - s.y1 >= 2 * margin) return ['bottom', 'top'];
  if (!rows && s.y0 - t.y1 >= 2 * margin) return ['top', 'bottom'];
  if (t.x0 > s.x1 && fits('right', 'left')) return ['right', 'left'];
  if (s.x0 > t.x1 && fits('left', 'right')) return ['left', 'right'];
  return ['right', 'right'];
}

/** The places of a line's ends at columns; none for a self-reference, which keeps its loop. */
const portsOf = (e: EdgeEnds): { source?: number; target?: number } => (e.from === e.to ? {} : (e.ports ?? {}));

/** The point where the line from the center of `r` toward `to` leaves `r`. */
function exitPoint(r: Rect, to: Point): Point {
  const c = { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 };
  const dx = to.x - c.x;
  const dy = to.y - c.y;
  if (dx === 0 && dy === 0) return { x: r.x1, y: c.y };
  const t = Math.min(dx !== 0 ? (r.x1 - r.x0) / 2 / Math.abs(dx) : Infinity, dy !== 0 ? (r.y1 - r.y0) / 2 / Math.abs(dy) : Infinity);
  return { x: c.x + dx * t, y: c.y + dy * t };
}

/** The point `length` from `p` along the normal `n`. */
const outBy = (p: Point, n: Point, length: number): Point => ({ x: p.x + n.x * length, y: p.y + n.y * length });

/** The points without repeats and without points along a straight run. */
function simplify(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2];
      const cross = (last.x - a.x) * (p.y - last.y) - (last.y - a.y) * (p.x - last.x);
      const dot = (last.x - a.x) * (p.x - last.x) + (last.y - a.y) * (p.y - last.y);
      if (Math.abs(cross) < 1e-6 && dot > 0) out.pop();
    }
    out.push(p);
  }
  return out;
}

/** The middle of the longest leg, not counting the legs at the boxes when there are others: where a label sits. */
function middleOf(points: readonly Point[]): Point | undefined {
  let best: Point | undefined;
  let length = -1;
  const inner = points.length > 3 ? 1 : 0;
  for (let i = 1 + inner; i < points.length - inner; i++) {
    const a = points[i - 1];
    const b = points[i];
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l > length) {
      length = l;
      best = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
  }
  return best;
}

/**
 * The place of the track of each of `sides`, which all face up the axis (§6.3 Tracks): `margin` from the side, moved
 * on until it is the line spacing from the tracks before it and from `others`. A track with no room for that is one
 * with the next track it can reach, else it stays. No track passes one of `walls`, the places where a box begins, so
 * every way between the boxes stays open.
 */
function spreadTracks(sides: readonly number[], walls: readonly number[], margin: number, others: readonly number[]): number[] {
  interface Track {
    at: number;
    /** The first wall: as far as the track may move. */
    limit: number;
    /** The indexes of its sides. */
    readonly of: number[];
  }
  const tracks: Track[] = [];
  const sorted = [...walls].sort((a, b) => a - b);
  let wall = 0;
  let first = 0;
  for (const i of sides.map((_, k) => k).sort((a, b) => sides[a] - sides[b])) {
    const at = sides[i] + margin;
    const last = tracks[tracks.length - 1];
    if (last && at - first < MERGE && at <= last.limit) {
      last.at = at;
      last.of.push(i);
      continue;
    }
    while (wall < sorted.length && sorted[wall] < at) wall++;
    tracks.push({ at, limit: sorted[wall] ?? Infinity, of: [i] });
    first = at;
  }
  const rest = [...others].sort((a, b) => a - b);
  let next = 0;
  /** The outermost track so far: the next one keeps its distance from it. */
  let last: Track | undefined;
  const out: Track[] = [];
  /** Makes `t` one with the outermost track, at `at`. */
  const joinLast = (t: Track, at: number): void => {
    last!.at = at;
    last!.limit = Math.min(last!.limit, t.limit);
    last!.of.push(...t.of);
  };
  for (const t of tracks) {
    while (next < rest.length && rest[next] < t.at) next++;
    const ahead = rest[next] ?? Infinity;
    const to = Math.max(t.at, (last?.at ?? -Infinity) + LINE_GAP, (rest[next - 1] ?? -Infinity) + LINE_GAP);
    if (to <= t.limit && ahead - to >= LINE_GAP) t.at = to;
    else if (last && last.at >= t.at && last.at <= Math.min(t.limit, ahead)) {
      joinLast(t, last.at);
      continue;
    } else if (ahead <= t.limit && ahead < Infinity) t.at = ahead;
    else if (last && last.at < t.at && t.at - last.at < LINE_GAP && t.at <= last.limit) {
      joinLast(t, t.at);
      continue;
    }
    out.push(t);
    if (!last || t.at > last.at) last = t;
  }
  const places: number[] = [];
  for (const t of out) for (const i of t.of) places[i] = t.at;
  return places;
}

/** The first index whose value is at least `v`, or more than `v` when `strict`. */
function bound(a: readonly number[], v: number, strict: boolean): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (strict ? a[mid] <= v : a[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The tracks of a diagram and the stretches between their crossings: horizontal ones at `j * nx + i` (from `i` to
 * `i + 1`), vertical ones at `i * ny + j` (from `j` to `j + 1`).
 */
interface Grid {
  readonly X: readonly number[];
  readonly Y: readonly number[];
  readonly nx: number;
  readonly ny: number;
  readonly xAt: ReadonlyMap<number, number>;
  readonly yAt: ReadonlyMap<number, number>;
  /** The stretches that run through a box or close to it. */
  readonly hBlocked: Uint8Array;
  readonly vBlocked: Uint8Array;
  /** The stretches that a route already uses: sharing one costs half its length again. */
  readonly hUsed: Uint8Array;
  readonly vUsed: Uint8Array;
}

function gridOf(X: readonly number[], Y: readonly number[], boxes: readonly Rect[]): Grid {
  const nx = X.length;
  const ny = Y.length;
  const hBlocked = new Uint8Array(nx * ny);
  const vBlocked = new Uint8Array(nx * ny);
  for (const r of boxes) {
    const o = inflate(r, CLEARANCE);
    const rows = [bound(Y, o.y0, true), bound(Y, o.y1, false) - 1];
    const runs = [Math.max(0, bound(X, o.x0, true) - 1), Math.min(nx - 2, bound(X, o.x1, false) - 1)];
    for (let j = rows[0]; j <= rows[1]; j++) for (let i = runs[0]; i <= runs[1]; i++) hBlocked[j * nx + i] = 1;
    const cols = [bound(X, o.x0, true), bound(X, o.x1, false) - 1];
    const legs = [Math.max(0, bound(Y, o.y0, true) - 1), Math.min(ny - 2, bound(Y, o.y1, false) - 1)];
    for (let i = cols[0]; i <= cols[1]; i++) for (let j = legs[0]; j <= legs[1]; j++) vBlocked[i * ny + j] = 1;
  }
  const [xAt, yAt] = [new Map(X.map((v, i) => [v, i])), new Map(Y.map((v, i) => [v, i]))];
  return { X, Y, nx, ny, xAt, yAt, hBlocked, vBlocked, hUsed: new Uint8Array(nx * ny), vUsed: new Uint8Array(nx * ny) };
}

/** Marks the stretches of a grid that a route uses. */
function remember({ nx, ny, xAt, yAt, hUsed, vUsed }: Grid, points: readonly Point[]): void {
  for (let k = 1; k < points.length; k++) {
    const [a, b] = [points[k - 1], points[k]];
    if (a.y === b.y && yAt.has(a.y) && xAt.has(a.x) && xAt.has(b.x)) {
      const j = yAt.get(a.y)!;
      const [i0, i1] = [xAt.get(a.x)!, xAt.get(b.x)!].sort((p, q) => p - q);
      for (let i = i0; i < i1; i++) hUsed[j * nx + i] = 1;
    } else if (a.x === b.x && xAt.has(a.x) && yAt.has(a.y) && yAt.has(b.y)) {
      const i = xAt.get(a.x)!;
      const [j0, j1] = [yAt.get(a.y)!, yAt.get(b.y)!].sort((p, q) => p - q);
      for (let j = j0; j < j1; j++) vUsed[i * ny + j] = 1;
    }
  }
}

/**
 * The tracks between close boxes (§6.3), next to `tracks`: halfway between a side and the box in front of it that is
 * less than twice the margin away. `low` and `high` are the sides on this axis, `from` and `to` those on the other.
 */
function closeTracks(tracks: readonly number[], low: readonly number[], high: readonly number[], from: readonly number[], to: readonly number[], margin: number): number[] {
  const out = new Set(tracks);
  low.forEach((_, i) => {
    let [below, above] = [Infinity, Infinity];
    for (let k = 0; k < low.length; k++) {
      if (from[k] - CLEARANCE >= to[i] || to[k] + CLEARANCE <= from[i]) continue;
      if (low[k] >= high[i]) above = Math.min(above, low[k] - high[i]);
      if (high[k] <= low[i]) below = Math.min(below, low[i] - high[k]);
    }
    const place = (gap: number): number | undefined => (gap < 2 * margin && gap >= SHORTEST + CLEARANCE ? Math.max(SHORTEST, gap / 2) : undefined);
    const [a, b] = [place(above), place(below)];
    if (a !== undefined) out.add(high[i] + a);
    if (b !== undefined) out.add(low[i] - b);
  });
  return [...out].sort((p, q) => p - q);
}

/** The tracks along one axis, in order, and the place of the track of the lower and of the upper side of each box. */
interface Tracks {
  readonly at: readonly number[];
  readonly low: readonly number[];
  readonly high: readonly number[];
}

/** The tracks beside boxes that reach from `low` to `high`: those above them first, then those below, clear of the first. */
function tracksOf(low: readonly number[], high: readonly number[], margin: number): Tracks {
  const minus = (values: readonly number[]): number[] => values.map((v) => 0 - v);
  const above = spreadTracks(high, low.map((v) => v - CLEARANCE), margin, []);
  const below = minus(spreadTracks(minus(low), high.map((v) => -v - CLEARANCE), margin, minus(above)));
  return { at: [...new Set([...above, ...below])].sort((a, b) => a - b), low: below, high: above };
}

/**
 * Routes every line of an arranged diagram (§6.3). `boxes` are the top left corners; the result holds the points
 * of each route, from the source box to the target box, and the middle of its longest leg.
 */
export function routeArranged(
  boxes: readonly BoxInput[],
  positions: Readonly<Record<string, Point>>,
  edges: readonly EdgeEnds[],
  options: RouteOptions
): Record<string, ArrangedRoute> {
  const rects = new Map<string, Rect>();
  for (const b of boxes) if (positions[b.id]) rects.set(b.id, rectOf(positions[b.id], b));
  const margin = options.trackMargin;
  const routes: Record<string, ArrangedRoute> = {};
  const routable = edges.filter((e) => rects.has(e.from) && rects.has(e.to));

  if (options.routing === 'straight') {
    for (const e of routable) {
      const s = rects.get(e.from)!;
      const t = rects.get(e.to)!;
      if (e.from === e.to) {
        routes[e.id] = loopOf(s, margin);
        continue;
      }
      const sc = { x: (s.x0 + s.x1) / 2, y: (s.y0 + s.y1) / 2 };
      const tc = { x: (t.x0 + t.x1) / 2, y: (t.y0 + t.y1) / 2 };
      // an end at a column is at its row, on the side toward the other box's center
      const rowAt = (r: Rect, c: Point, other: Point, offset: number | undefined): Point | undefined =>
        offset === undefined ? undefined : { x: other.x >= c.x ? r.x1 : r.x0, y: r.y0 + offset };
      const sp = rowAt(s, sc, tc, portsOf(e).source);
      const tp = rowAt(t, tc, sc, portsOf(e).target);
      const points = [sp ?? exitPoint(s, tp ?? tc), tp ?? exitPoint(t, sp ?? sc)];
      routes[e.id] = { points, label: middleOf(points) };
    }
    return separateRepeats(routable, rects, routes, options, (e) => portsOf(e).source !== undefined && portsOf(e).target !== undefined);
  }

  const all = [...rects.values()];
  // the tracks: the lines at the margin around every box, the line spacing apart (§6.3 Tracks)
  const across = tracksOf(all.map((r) => r.x0), all.map((r) => r.x1), margin);
  const down = tracksOf(all.map((r) => r.y0), all.map((r) => r.y1), margin);
  const nearBoxes = new Cells<{ readonly box: Rect; readonly room: Rect }>(96);
  for (const box of all) {
    const room = inflate(box, CLEARANCE);
    nearBoxes.add(room, { box, room });
  }
  /** Whether an axis-aligned leg keeps clear of every box. */
  const clear = (a: Point, b: Point): boolean => {
    const r = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
    for (const { room: o } of nearBoxes.near(r)) {
      if (a.y === b.y ? o.y0 < a.y && a.y < o.y1 && r.x0 < o.x1 && r.x1 > o.x0 : o.x0 < a.x && a.x < o.x1 && r.y0 < o.y1 && r.y1 > o.y0) return false;
    }
    return true;
  };
  /**
   * How many boxes a run of right-angled legs runs through, and how many it passes closer than the clearance, those
   * included. The first leg may start at `own[0]` and the last one end at `own[1]`.
   */
  const boxesMet = (points: readonly Point[], own?: readonly [Rect, Rect]): BoxesMet => {
    const through = new Set<Rect>();
    const close = new Set<Rect>();
    for (let k = 1; k < points.length; k++) {
      const [a, b] = [points[k - 1], points[k]];
      const r = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
      for (const { box, room } of nearBoxes.near(r)) {
        if (overlap(r, box)) through.add(box);
        else if ((k === 1 && box === own?.[0]) || (k === points.length - 1 && box === own?.[1])) continue;
        if (overlap(r, room)) close.add(box);
      }
    }
    return { through: through.size, close: close.size };
  };
  /** How far the next box in front of an end is, less `room`. */
  const freeAhead = (at: Point, side: Side, room: number): number => {
    const n = NORMAL[side];
    let free = Infinity;
    for (const r of all) {
      const o = inflate(r, room);
      if (n.x !== 0 ? at.y > o.y0 && at.y < o.y1 : at.x > o.x0 && at.x < o.x1) {
        const d = n.x > 0 ? o.x0 - at.x : n.x < 0 ? at.x - o.x1 : n.y > 0 ? o.y0 - at.y : at.y - o.y1;
        if (d >= 0) free = Math.min(free, d);
      }
    }
    return free;
  };
  const outFrom = (at: Point, side: Side, length: number): Point => outBy(at, NORMAL[side], length);
  /** An end moved out from its side by the margin, or halfway to a box in the way: where a route leaves the box. */
  const stubOf = (at: Point, side: Side): Point => outFrom(at, side, Math.max(SHORTEST, Math.min(margin, freeAhead(at, side, CLEARANCE) / 2)));
  /**
   * The step across in a gap under twice the margin (§6.3 Narrow gaps), between two ends on facing sides: the points the
   * end room from the ends, and the place on `axis` between them, nearest the middle, where the step is clear of the
   * boxes: a track that runs closer than the line spacing to the middle first. Undefined when the line does not fit.
   */
  const narrowStep = (s: Point, from: Side, t: Point, to: Side): { from: Point; to: Point; middle: number; axis: 'x' | 'y' } | undefined => {
    const axis = NORMAL[from].x !== 0 ? 'x' : 'y';
    const length = options.portPitch;
    if ((t[axis] - s[axis]) * NORMAL[from][axis] < 2 * length + CLEARANCE) return undefined;
    if (Math.min(freeAhead(s, from, CLEARANCE), freeAhead(t, to, CLEARANCE)) < length) return undefined;
    const [a, b] = [outFrom(s, from, length), outFrom(t, to, length)];
    const [first, last] = [Math.min(a[axis], b[axis]), Math.max(a[axis], b[axis])];
    const middle = (s[axis] + t[axis]) / 2;
    const edges = [...nearBoxes.near({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) })].flatMap(({ room }) =>
      axis === 'x' ? [room.x0, room.x1] : [room.y0, room.y1]
    );
    const inGap = (places: readonly number[]): number[] => places.filter((v) => v >= first && v <= last).sort((p, q) => Math.abs(p - middle) - Math.abs(q - middle) || p - q);
    const tracks = inGap((axis === 'x' ? across : down).at).filter((v) => Math.abs(v - middle) < LINE_GAP);
    const at = [...tracks, middle, ...inGap(edges)].find((v) => {
      const [p, q] = [{ ...a, [axis]: v }, { ...b, [axis]: v }];
      return clear(a, p) && clear(p, q) && clear(q, b);
    });
    return at === undefined ? undefined : { from: a, to: b, middle: at, axis };
  };

  // the ends on each side of each box, in the order of the other ends (§6.3 Ends)
  interface End {
    edge: string;
    source: boolean;
    side: Side;
    other: Point;
    at?: Point;
    /** The ends of its side in their order, itself among them, and the room the spread left between them. */
    list?: End[];
    room?: number;
    /** An end at a column: at its row, never moved. */
    fixed?: true;
  }
  const sideEnds = new Map<string, End[]>();
  const endsOf = new Map<string, [End, End]>();
  for (const e of routable) {
    if (e.from === e.to) continue;
    const s = rects.get(e.from)!;
    const t = rects.get(e.to)!;
    const ports = portsOf(e);
    /** Where an end is before the ends are spread: at its row, or in the middle of the side. */
    const placeOn = (r: Rect, side: Side, offset: number | undefined): Point => ({ x: side === 'left' ? r.x0 : r.x1, y: offset === undefined ? (r.y0 + r.y1) / 2 : r.y0 + offset });
    const fits = (from: Side, to: Side): boolean => narrowStep(placeOn(s, from, ports.source), from, placeOn(t, to, ports.target), to) !== undefined;
    const [ss, ts] = sidesOf(s, t, margin, ports.source !== undefined || ports.target !== undefined, fits);
    /** The end at the row of a column, on the left or right side. */
    const row = (r: Rect, side: Side, offset: number | undefined): Pick<End, 'at' | 'fixed'> =>
      offset === undefined ? {} : { at: { x: side === 'left' ? r.x0 : r.x1, y: r.y0 + offset }, fixed: true };
    const pair: [End, End] = [
      { edge: e.id, source: true, side: ss, other: { x: (t.x0 + t.x1) / 2, y: (t.y0 + t.y1) / 2 }, ...row(s, ss, ports.source) },
      { edge: e.id, source: false, side: ts, other: { x: (s.x0 + s.x1) / 2, y: (s.y0 + s.y1) / 2 }, ...row(t, ts, ports.target) },
    ];
    endsOf.set(e.id, pair);
    for (const [node, end] of [[e.from, pair[0]], [e.to, pair[1]]] as const) {
      const k = `${node}|${end.side}`;
      const list = sideEnds.get(k);
      if (list) list.push(end);
      else sideEnds.set(k, [end]);
    }
  }
  for (const [k, all] of sideEnds) {
    const node = k.slice(0, k.lastIndexOf('|'));
    const r = rects.get(node)!;
    const side = all[0].side;
    const vertical = side === 'left' || side === 'right';
    // the ends at columns are at their rows; the others are spread among themselves the end room apart, or share one
    // place when they do not fit (`database-diagram.md` §4.2 Crowded sides)
    const list = all.filter((end) => !end.fixed);
    list.sort((a, b) => (vertical ? a.other.y - b.other.y : a.other.x - b.other.x));
    const length = vertical ? r.y1 - r.y0 : r.x1 - r.x0;
    const middle = vertical ? (r.y0 + r.y1) / 2 : (r.x0 + r.x1) / 2;
    const crowded = list.length > 1 && (length - 2 * CORNER) / (list.length - 1) < options.portPitch - 1e-6;
    /** How many places the spread ends take. */
    const n = crowded ? 1 : list.length;
    const pitch = n > 1 ? options.portPitch : 0;
    // the spread moves along the side, as little as keeps the end room from the ends at columns
    const fixed = all.filter((end) => end.fixed).map((end) => (vertical ? end.at!.y : end.at!.x));
    const lowest = (vertical ? r.y0 : r.x0) + CORNER;
    const highest = (vertical ? r.y1 : r.x1) - CORNER;
    let shift = 0;
    if (fixed.length > 0 && n > 0) {
      const fits = (d: number): boolean => {
        const first = middle - ((n - 1) / 2) * pitch + d;
        const last = middle + ((n - 1) / 2) * pitch + d;
        if (first < lowest - 1e-6 || last > highest + 1e-6) return false;
        return Array.from({ length: n }, (_, i) => first + i * pitch).every((at) => fixed.every((f) => Math.abs(at - f) >= options.portPitch - 1e-6));
      };
      for (let d = 0; d <= length; d++) {
        if (fits(d) || fits(-d)) {
          shift = fits(d) ? d : -d;
          break;
        }
      }
    }
    list.forEach((end, i) => {
      const along = middle + ((crowded ? 0 : i) - (n - 1) / 2) * pitch + shift;
      end.at =
        side === 'left' ? { x: r.x0, y: along } : side === 'right' ? { x: r.x1, y: along } : side === 'top' ? { x: along, y: r.y0 } : { x: along, y: r.y1 };
      // a shared place of a crowded side does not move
      if (crowded) end.fixed = true;
    });
    // every end of the side, in its order along it
    const ordered = list.length === all.length ? list : [...all].sort((a, b) => (vertical ? a.at!.y - b.at!.y : a.at!.x - b.at!.x));
    for (const end of ordered) {
      end.list = ordered;
      // a lone spread end keeps the end room from the ends at columns
      end.room = n > 1 || (list.length === all.length && !crowded) ? pitch : options.portPitch;
    }
  }

  /** The axis along a side: where its ends are spread. */
  const alongOf = (side: Side): 'x' | 'y' => (side === 'left' || side === 'right' ? 'y' : 'x');
  /** Whether two sides face each other: a line between them leaves and enters in one direction. */
  const opposite = (a: Side, b: Side): boolean => NORMAL[a].x === -NORMAL[b].x && NORMAL[a].y === -NORMAL[b].y;
  /** The room around an end that its neighbours on the side leave, in their order: from `lo` to `hi`. */
  const roomOf = (end: End, lo: number, hi: number): [number, number] => {
    const axis = alongOf(end.side);
    const list = end.list!;
    const i = list.indexOf(end);
    if (i > 0) lo = Math.max(lo, list[i - 1].at![axis] + Math.max(end.room!, 1));
    if (i < list.length - 1) hi = Math.min(hi, list[i + 1].at![axis] - Math.max(end.room!, 1));
    return [lo, hi];
  };

  // ends that meet (§6.3): the two ends of a line between facing sides that overlap move to one place, when the
  // straight line there is clear; the lines in their order, each seeing where the ends before it went
  for (const e of routable) {
    if (e.from === e.to) continue;
    const [s, t] = endsOf.get(e.id)!;
    if (!opposite(s.side, t.side) || (s.fixed && t.fixed)) continue;
    const axis = alongOf(s.side);
    const [sr, tr] = [rects.get(e.from)!, rects.get(e.to)!];
    const [lo0, hi0] = axis === 'y' ? [Math.max(sr.y0, tr.y0), Math.min(sr.y1, tr.y1)] : [Math.max(sr.x0, tr.x0), Math.min(sr.x1, tr.x1)];
    // an end at a column stays: the other end comes to its place
    const [lo1, hi1] = s.fixed ? [lo0 + CORNER, hi0 - CORNER] : roomOf(s, lo0 + CORNER, hi0 - CORNER);
    const [lo, hi] = t.fixed ? [lo1, hi1] : roomOf(t, lo1, hi1);
    if (lo > hi) continue;
    const fixedAt = s.fixed ? s.at![axis] : t.fixed ? t.at![axis] : undefined;
    if (fixedAt !== undefined && (fixedAt < lo || fixedAt > hi)) continue;
    const v = fixedAt ?? Math.min(hi, Math.max(lo, (s.at![axis] + t.at![axis]) / 2));
    const sa = { ...s.at!, [axis]: v };
    const ta = { ...t.at!, [axis]: v };
    if (!clear(stubOf(sa, s.side), stubOf(ta, t.side))) continue;
    s.at = sa;
    t.at = ta;
  }

  /**
   * The route from `end` (its first point) without the small step next to that end (§6.3 Steps at the ends): a leg off
   * the side, a step across of at most `JOG`, and a leg on in the same direction become one leg, when the end stays
   * 12 pixels from the corners and the room of the spread from the other ends of its side, and the new leg is clear.
   */
  const straighten = (points: Point[], end: End, box: Rect): Point[] => {
    if (points.length < 4 || end.fixed) return points;
    const [p0, p1, p2, p3] = points;
    const along = alongOf(end.side);
    const across = along === 'y' ? 'x' : 'y';
    const flat = (a: Point, b: Point, axis: 'x' | 'y'): boolean => Math.abs(a[axis] - b[axis]) < 0.5;
    if (!flat(p0, p1, along) || !flat(p1, p2, across) || !flat(p2, p3, along)) return points;
    if (Math.sign(p3[across] - p2[across]) !== Math.sign(p1[across] - p0[across])) return points;
    const step = Math.abs(p2[along] - p1[along]);
    if (step < 0.5 || step > JOG) return points;
    const to = p2[along];
    const [lo, hi] = along === 'y' ? [box.y0 + CORNER, box.y1 - CORNER] : [box.x0 + CORNER, box.x1 - CORNER];
    if (to < lo || to > hi) return points;
    if (end.list!.some((q) => q !== end && Math.abs(q.at![along] - to) < Math.max(end.room!, 1))) return points;
    const at = { ...p0, [along]: to };
    const n = NORMAL[end.side];
    if (!clear({ x: at.x + n.x * CLEARANCE, y: at.y + n.y * CLEARANCE }, p2)) return points;
    end.at = at;
    return simplify([at, ...points.slice(2)]);
  };

  const indexOf = new Map(all.map((r, i) => [r, i]));
  /** Where a route leaves an end for the tracks: its stub, run on to the track of its side when that one has moved. */
  const onTrack = (stub: Point, side: Side, box: Rect): Point => {
    const i = indexOf.get(box)!;
    if (side === 'left') return stub.x === box.x0 - margin ? { ...stub, x: across.low[i] } : stub;
    if (side === 'right') return stub.x === box.x1 + margin ? { ...stub, x: across.high[i] } : stub;
    if (side === 'top') return stub.y === box.y0 - margin ? { ...stub, y: down.low[i] } : stub;
    return stub.y === box.y1 + margin ? { ...stub, y: down.high[i] } : stub;
  };
  const grid = gridOf(across.at, down.at, all);
  /** The routes found so far, and the grid with the tracks between close boxes, made for the first route that needs it. */
  const found: (readonly Point[])[] = [];
  let closeGrid: Grid | undefined;
  const withCloseTracks = (): Grid => {
    if (!closeGrid) {
      const [x0, x1, y0, y1] = [all.map((r) => r.x0), all.map((r) => r.x1), all.map((r) => r.y0), all.map((r) => r.y1)];
      closeGrid = gridOf(closeTracks(across.at, x0, x1, y0, y1, margin), closeTracks(down.at, y0, y1, x0, x1, margin), all);
      for (const points of found) remember(closeGrid, points);
    }
    return closeGrid;
  };

  /**
   * The ways from a point onto the tracks, leaving along `dir`: to the first track across, then along it to the
   * tracks on either side. `d` is the direction of the last step onto the crossing, `via` the points after `p`.
   */
  interface Access {
    readonly i: number;
    readonly j: number;
    readonly d: number;
    readonly cost: number;
    readonly via: readonly Point[];
  }
  const accessOf = ({ X, Y, xAt, yAt }: Grid, p: Point, dir: Point): Access[] => {
    const horizontal = dir.x !== 0;
    const [along, across] = horizontal ? [X, Y] : [Y, X];
    const pa = horizontal ? p.x : p.y;
    const pc = horizontal ? p.y : p.x;
    const forward = (horizontal ? dir.x : dir.y) > 0;
    const k = forward ? bound(along, pa, false) : bound(along, pa, true) - 1;
    if (k < 0 || k >= along.length) return [];
    const at = (a: number, c: number): Point => (horizontal ? { x: a, y: c } : { x: c, y: a });
    const corner = at(along[k], pc);
    if (!clear(p, corner)) return [];
    const run = Math.abs(along[k] - pa);
    const cell = (c: number): [number, number] => (horizontal ? [k, c] : [c, k]);
    const exact = (horizontal ? yAt : xAt).get(pc);
    if (exact !== undefined) {
      const [i, j] = cell(exact);
      return [{ i, j, d: dirOf(dir), cost: run, via: [corner] }];
    }
    const out: Access[] = [];
    for (const c of [bound(across, pc, false) - 1, bound(across, pc, true)]) {
      if (c < 0 || c >= across.length) continue;
      const end = at(along[k], across[c]);
      if (!clear(corner, end)) continue;
      const [i, j] = cell(c);
      const step = horizontal ? { x: 0, y: across[c] - pc } : { x: across[c] - pc, y: 0 };
      out.push({ i, j, d: dirOf(step), cost: run + Math.abs(across[c] - pc) + BEND, via: [corner, end] });
    }
    return out;
  };

  /**
   * The cheapest right-angled way from `from` (leaving along `out`) to `to` (arriving along `into`) over the tracks,
   * of `tracks`, within the window of track indexes `[i0, i1] × [j0, j1]`.
   */
  const search = (tracks: Grid, from: Point, out: Point, to: Point, into: Point, window: readonly [number, number, number, number], budget: number): Point[] | undefined => {
    const { X, Y, nx, ny, hBlocked, vBlocked, hUsed, vUsed } = tracks;
    const starts = accessOf(tracks, from, out);
    const goals = new Map<number, { access: Access; dir: number }[]>();
    for (const a of accessOf(tracks, to, { x: -into.x, y: -into.y })) {
      const c = a.j * nx + a.i;
      // the route reaches the crossing going the other way than the access leaves it
      const list = goals.get(c);
      const goal = { access: a, dir: a.d ^ 1 };
      if (list) list.push(goal);
      else goals.set(c, [goal]);
    }
    if (starts.length === 0 || goals.size === 0) return undefined;
    const [wi0, wi1, wj0, wj1] = window;
    const g = new Map<number, number>();
    const parent = new Map<number, number>();
    const startOf = new Map<number, Access>();
    // a finished route is an entry of its own, keyed below zero
    const finished: { state: number; goal: Access }[] = [];
    const heap = new Heap();
    const estimate = (i: number, j: number): number => (Math.abs(to.x - X[i]) + Math.abs(to.y - Y[j])) * GREED;
    const reach = (state: number, cost: number): void => {
      const c = state >> 2;
      for (const goal of goals.get(c) ?? []) {
        finished.push({ state, goal: goal.access });
        heap.push(-finished.length, cost + goal.access.cost + ((state & 3) === goal.dir ? 0 : BEND));
      }
    };
    for (const a of starts) {
      const state = (a.j * nx + a.i) * 4 + a.d;
      if (a.cost >= (g.get(state) ?? Infinity)) continue;
      g.set(state, a.cost);
      startOf.set(state, a);
      heap.push(state, a.cost + estimate(a.i, a.j));
      reach(state, a.cost);
    }
    for (let steps = 0; heap.size > 0 && steps < budget; steps++) {
      const s = heap.pop();
      if (s < 0) {
        const { state, goal } = finished[-s - 1];
        const cells: Point[] = [];
        let k: number | undefined = state;
        let first = state;
        for (; k !== undefined; k = parent.get(k)) {
          const c = k >> 2;
          cells.push({ x: X[c % nx], y: Y[Math.floor(c / nx)] });
          first = k;
        }
        return [from, ...startOf.get(first)!.via, ...cells.reverse(), ...[...goal.via].reverse(), to];
      }
      const d = s & 3;
      const cell = s >> 2;
      const i = cell % nx;
      const j = (cell - i) / nx;
      const here = g.get(s)!;
      for (let nd = 0; nd < 4; nd++) {
        // never straight back
        if ((nd ^ 1) === d) continue;
        let ni = i;
        let nj = j;
        let blocked: number;
        let used: number;
        if (nd === 0) {
          ni = i + 1;
          blocked = hBlocked[j * nx + i];
          used = hUsed[j * nx + i];
        } else if (nd === 1) {
          ni = i - 1;
          blocked = ni < 0 ? 1 : hBlocked[j * nx + ni];
          used = ni < 0 ? 0 : hUsed[j * nx + ni];
        } else if (nd === 2) {
          nj = j + 1;
          blocked = vBlocked[i * ny + j];
          used = vUsed[i * ny + j];
        } else {
          nj = j - 1;
          blocked = nj < 0 ? 1 : vBlocked[i * ny + nj];
          used = nj < 0 ? 0 : vUsed[i * ny + nj];
        }
        if (blocked || ni < wi0 || nj < wj0 || ni > wi1 || nj > wj1) continue;
        const length = Math.abs(X[ni] - X[i]) + Math.abs(Y[nj] - Y[j]);
        const cost = here + length + (nd !== d ? BEND : 0) + (used ? length / 2 : 0);
        const next = (nj * nx + ni) * 4 + nd;
        if (cost >= (g.get(next) ?? Infinity)) continue;
        g.set(next, cost);
        parent.set(next, s);
        heap.push(next, cost + estimate(ni, nj));
        reach(next, cost);
      }
    }
    return undefined;
  };

  /**
   * A leg of a route found so far, between its first and its last one. `own` is the place it was meant for: the middle
   * of its gap for a step across that moved, else where it is.
   */
  interface Leg {
    readonly at: number;
    readonly own: number;
    readonly lo: number;
    readonly hi: number;
  }
  /** The upright legs (`x`) and the level ones (`y`). */
  const legs: Record<'x' | 'y', Leg[]> = { x: [], y: [] };
  const keepLegs = (points: readonly Point[], own?: number): void => {
    for (let k = 2; k < points.length - 1; k++) {
      const [a, b] = [points[k - 1], points[k]];
      if (a.x === b.x) legs.x.push({ at: a.x, own: own ?? a.x, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) });
      else legs.y.push({ at: a.y, own: own ?? a.y, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) });
    }
  };
  /**
   * The one step across between two facing sides (§6.3), from `from` to `to`: at `middle` on `axis`, or moved on until
   * it is the line spacing from the legs beside it. A step meant for the place of one of those legs is one with it, and
   * so is a step without room in the gap. Undefined when no such step is clear of the boxes.
   */
  const stepAcross = (from: Point, to: Point, middle: number, axis: 'x' | 'y'): Point[] | undefined => {
    const [first, last] = [Math.min(from[axis], to[axis]), Math.max(from[axis], to[axis])];
    const pathAt = (at: number): Point[] | undefined => {
      if (at < first || at > last) return undefined;
      const [a, b] = [{ ...from, [axis]: at }, { ...to, [axis]: at }];
      return clear(from, a) && clear(a, b) && clear(b, to) ? [from, a, b, to] : undefined;
    };
    const along = axis === 'x' ? 'y' : 'x';
    const [lo, hi] = [Math.min(from[along], to[along]), Math.max(from[along], to[along])];
    const beside = legs[axis].filter((l) => l.lo < hi && l.hi > lo);
    const near = (at: number): Leg | undefined => beside.find((l) => Math.abs(l.at - at) < LINE_GAP - 1e-6);
    const same = beside.find((l) => Math.abs(l.own - middle) < MERGE);
    const one = same && pathAt(same.at);
    if (one) return one;
    const by = near(middle);
    if (!by) return pathAt(middle);
    const away = middle >= by.own ? 1 : -1;
    for (const sign of [away, -away]) {
      let at = middle;
      for (let l: Leg | undefined = by; l && at >= first && at <= last; l = near(at)) at = l.at + sign * LINE_GAP;
      const path = pathAt(at);
      if (path) return path;
    }
    return pathAt(by.at) ?? pathAt(middle);
  };

  /** The track indexes around two points, `reach` pixels beyond them. */
  const windowAround = ({ X, Y, nx, ny }: Grid, a: Point, b: Point, reach: number): [number, number, number, number] => [
    Math.max(0, bound(X, Math.min(a.x, b.x) - reach, false) - 1),
    Math.min(nx - 1, bound(X, Math.max(a.x, b.x) + reach, true)),
    Math.max(0, bound(Y, Math.min(a.y, b.y) - reach, false) - 1),
    Math.min(ny - 1, bound(Y, Math.max(a.y, b.y) + reach, true)),
  ];

  /** The route between two ends that no tracks join (§6.3 Last resort): the one through the fewest boxes. */
  const lastResort = (s: End, t: End, sr: Rect, tr: Rect): Point[] => {
    const from = outFrom(s.at!, s.side, Math.min(margin, freeAhead(s.at!, s.side, 0) / 2));
    const to = outFrom(t.at!, t.side, Math.min(margin, freeAhead(t.at!, t.side, 0) / 2));
    const xs = [from.x, to.x, (from.x + to.x) / 2, Math.min(sr.x0, tr.x0) - margin, Math.max(sr.x1, tr.x1) + margin];
    const ys = [from.y, to.y, (from.y + to.y) / 2, Math.min(sr.y0, tr.y0) - margin, Math.max(sr.y1, tr.y1) + margin];
    const paths = [
      ...xs.map((x) => [from, { x, y: from.y }, { x, y: to.y }, to]),
      ...ys.map((y) => [from, { x: from.x, y }, { x: to.x, y }, to]),
    ];
    const ranked = paths.map((path) => {
      const points = simplify([s.at!, ...path, t.at!]);
      const length = points.reduce((sum, p, k) => (k === 0 ? 0 : sum + Math.abs(p.x - points[k - 1].x) + Math.abs(p.y - points[k - 1].y) + BEND), 0);
      return { path, length, ...boxesMet(points, [sr, tr]) };
    });
    return ranked.sort((a, b) => a.through - b.through || a.close - b.close || a.length - b.length)[0].path;
  };

  for (const e of routable) {
    if (e.from === e.to) {
      routes[e.id] = loopOf(rects.get(e.from)!, margin);
      continue;
    }
    const [s, t] = endsOf.get(e.id)!;
    const from = stubOf(s.at!, s.side);
    const to = stubOf(t.at!, t.side);
    const out = NORMAL[s.side];
    const into = { x: -NORMAL[t.side].x, y: -NORMAL[t.side].y };
    // straight across when the two ends face each other on one line; else near the two ends first, then anywhere
    const facing = out.x === into.x && out.y === into.y && (out.x !== 0 ? from.y === to.y && (to.x - from.x) * out.x > 0 : from.x === to.x && (to.y - from.y) * out.y > 0);
    let path: Point[] | undefined = facing && clear(from, to) ? [from, to] : undefined;
    let own: number | undefined;
    if (!path && opposite(s.side, t.side)) {
      // one step across, in the gap between the two sides
      const axis = alongOf(s.side) === 'y' ? 'x' : 'y';
      const narrow = Math.abs(t.at![axis] - s.at![axis]) < 2 * margin;
      const step = narrow ? narrowStep(s.at!, s.side, t.at!, t.side) : { from, to, middle: (s.at![axis] + t.at![axis]) / 2 };
      path = step && stepAcross(step.from, step.to, step.middle, axis);
      if (path) own = step!.middle;
    }
    if (!path) {
      const start = onTrack(from, s.side, rects.get(e.from)!);
      const goal = onTrack(to, t.side, rects.get(e.to)!);
      const searchOn = (g: Grid): Point[] | undefined =>
        search(g, start, out, goal, into, windowAround(g, start, goal, WINDOW), WINDOW_STEPS) ?? search(g, start, out, goal, into, [0, g.nx - 1, 0, g.ny - 1], MAX_STEPS);
      path = searchOn(grid) ?? searchOn(withCloseTracks()) ?? lastResort(s, t, rects.get(e.from)!, rects.get(e.to)!);
    }
    let points = simplify([s.at!, ...path, t.at!]);
    points = straighten(points, s, rects.get(e.from)!);
    points = straighten([...points].reverse(), t, rects.get(e.to)!).reverse();
    found.push(points);
    remember(grid, points);
    if (closeGrid) remember(closeGrid, points);
    keepLegs(points, own);
    routes[e.id] = { points, label: middleOf(points) };
  }
  // the lines whose two ends are fixed: at columns, or at the shared places of crowded sides
  return separateRepeats(routable, rects, routes, options, (e) => !!endsOf.get(e.id)?.every((end) => end.fixed), boxesMet);
}

/** How many boxes a run goes through, and how many it passes closer than the clearance, those included. */
interface BoxesMet {
  readonly through: number;
  readonly close: number;
}

/** How many places a line between the same fixed places as an earlier one tries. */
const REPEAT_TRIES = 6;

/**
 * The lines whose two ends are at the same fixed places as an earlier line's, at columns or at the shared places of
 * crowded sides (§6.3 Shared ends), run on a parallel track: past the trunk at each end, the line steps across by the
 * line spacing for each earlier one and runs on, every leg moved across by as much. The legs next to the ends leave
 * along the sides' normals. With `boxesMet`, the line takes the first of the next places that passes no box too close and
 * runs nowhere closer than the line spacing beside another line, else the one that does so for the shortest length; when
 * every place passes a box too close, the one through the fewest boxes, then the one that passes the fewest too close.
 */
function separateRepeats(
  edges: readonly EdgeEnds[],
  rects: ReadonlyMap<string, Rect>,
  routes: Record<string, ArrangedRoute>,
  options: RouteOptions,
  fixedEnds: (e: EdgeEnds) => boolean,
  boxesMet?: (points: readonly Point[]) => BoxesMet
): Record<string, ArrangedRoute> {
  /** How many line spacings the last line between the same places stepped across. */
  const seen = new Map<string, number>();
  const at = (p: Point): string => `${Math.round(p.x * 2)},${Math.round(p.y * 2)}`;
  for (const e of edges) {
    const r = routes[e.id];
    if (!r || e.from === e.to || !fixedEnds(e) || r.points.length < 2) continue;
    const p = r.points[0];
    const q = r.points[r.points.length - 1];
    const key = `${e.from}|${at(p)}|${e.to}|${at(q)}`;
    const before = seen.get(key);
    seen.set(key, before ?? 0);
    if (before === undefined) continue;
    /** The normal of the side a point is on. */
    const normal = (point: Point, box: Rect): Point =>
      Math.abs(point.x - box.x0) < 0.5 ? NORMAL.left : Math.abs(point.x - box.x1) < 0.5 ? NORMAL.right : Math.abs(point.y - box.y0) < 0.5 ? NORMAL.top : NORMAL.bottom;
    const [np, nq] = [normal(p, rects.get(e.from)!), normal(q, rects.get(e.to)!)];
    // the trunk of each end stays shared; the line steps across after it, along the side
    // but not past the first turn of the route, which is sooner between close boxes
    const trunkTo = (a: Point, n: Point, b: Point): number =>
      options.routing === 'straight' ? options.portPitch : Math.max(0, Math.min(options.portPitch, (b.x - a.x) * n.x + (b.y - a.y) * n.y));
    const trunkP = outBy(p, np, trunkTo(p, np, r.points[1]));
    const trunkQ = outBy(q, nq, trunkTo(q, nq, r.points[r.points.length - 2]));
    const middle = options.routing === 'straight' ? [] : r.points.slice(1, -1);
    /** The line between its trunks, `d` pixels across. */
    const runAt = (d: number): Point[] => {
      const step = (n: Point): Point => (n.x !== 0 ? { x: 0, y: d } : { x: d, y: 0 });
      const [sp, sq] = [step(np), step(nq)];
      // each leg between moves across by as much: along the sides of both ends, and along the normal of an end where
      // both ends have it, away from the first box, unless that turns a leg next to an end back
      const beyond = (v: Point): boolean =>
        middle.length === 0 ||
        ((middle[0].x + v.x - trunkP.x) * np.x + (middle[0].y + v.y - trunkP.y) * np.y > 0 &&
          (middle[middle.length - 1].x + v.x - trunkQ.x) * nq.x + (middle[middle.length - 1].y + v.y - trunkQ.y) * nq.y > 0);
      const across = { x: Math.max(sp.x, sq.x), y: Math.max(sp.y, sq.y) };
      const away = { x: across.x === 0 ? np.x * d : across.x, y: across.y === 0 ? np.y * d : across.y };
      const shift = beyond(away) ? away : across;
      return [
        { x: trunkP.x + sp.x, y: trunkP.y + sp.y },
        ...middle.map((v) => ({ x: v.x + shift.x, y: v.y + shift.y })),
        { x: trunkQ.x + sq.x, y: trunkQ.y + sq.y },
      ];
    };
    let steps = before + 1;
    if (boxesMet) {
      const others = edges.filter((o) => o.id !== e.id && o.from !== o.to && routes[o.id]).map((o) => routes[o.id].points);
      let best = { through: Infinity, close: Infinity, beside: Infinity };
      // the places past the last line's, the nearest first, then those on the other side of the first line
      const places = Array.from({ length: 2 * REPEAT_TRIES }, (_, k) => (k < REPEAT_TRIES ? before + 1 + k : REPEAT_TRIES - 1 - k));
      for (const n of places) {
        if (best.close === 0 && best.beside === 0) break;
        // the steps across at the trunks count too: between close boxes they may lie on the first line
        const run = [trunkP, ...runAt(n * LINE_GAP), trunkQ];
        const met = boxesMet(run);
        if ((met.through - best.through || met.close - best.close) > 0) continue;
        const beside = others.reduce((sum, o) => sum + lengthBeside(run, o), 0);
        if (met.through === best.through && met.close === best.close && beside >= best.beside) continue;
        [best, steps] = [{ ...met, beside }, n];
      }
    }
    seen.set(key, Math.max(before, steps));
    const points = simplify([p, trunkP, ...runAt(steps * LINE_GAP), trunkQ, q]);
    routes[e.id] = { points, label: middleOf(points) };
  }
  return routes;
}

/** For how long the legs of `run` are closer than the line spacing beside the legs of `route` between its first and last ones. */
function lengthBeside(run: readonly Point[], route: readonly Point[]): number {
  let length = 0;
  for (let k = 2; k < route.length - 1; k++) {
    const [c, d] = [route[k - 1], route[k]];
    const [across, along] = c.x === d.x ? (['x', 'y'] as const) : (['y', 'x'] as const);
    for (let i = 1; i < run.length; i++) {
      const [a, b] = [run[i - 1], run[i]];
      if (a[across] !== b[across] || Math.abs(a[across] - c[across]) >= LINE_GAP - 1e-6) continue;
      length += Math.max(0, Math.min(Math.max(a[along], b[along]), Math.max(c[along], d[along])) - Math.max(Math.min(a[along], b[along]), Math.min(c[along], d[along])));
    }
  }
  return length;
}

/** A loop out of the right side and into the top (§6.3 Self-reference). */
function loopOf(r: Rect, margin: number): ArrangedRoute {
  const ya = r.y0 + Math.min(20, (r.y1 - r.y0) / 2);
  const xb = r.x1 - Math.min(30, (r.x1 - r.x0) / 3);
  const out = Math.max(margin, 24);
  const points = [
    { x: r.x1, y: ya },
    { x: r.x1 + out, y: ya },
    { x: r.x1 + out, y: r.y0 - out },
    { x: xb, y: r.y0 - out },
    { x: xb, y: r.y0 },
  ];
  return { points, label: { x: (r.x1 + out + xb) / 2, y: r.y0 - out } };
}
