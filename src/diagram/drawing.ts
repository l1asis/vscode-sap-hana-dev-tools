/**
 * The geometry that the diagram webviews share: the paths of the lines, the zoom and pan, and the box next to another
 * one. Pure, and part of the layout bundle, which hands it to the webview scripts: they load no module of their own.
 * Spec: docs/specs/diagnostics/database-diagram.md §4.4 – §4.6.
 */
import type { LayoutResult, Point, Size, ViewTransform } from './layout';

/** The points without repeats and without points along a straight run. */
export function corners(points: readonly Point[]): Point[] {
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

/** Straight legs with each bend rounded by up to 5 pixels: stepped and straight lines (§4.4). */
export function legsPath(points: readonly Point[]): string {
  const p = corners(points);
  if (p.length === 0) return '';
  let d = `M${p[0].x},${p[0].y}`;
  for (let i = 1; i < p.length - 1; i++) {
    const a = p[i - 1];
    const b = p[i];
    const c = p[i + 1];
    const before = Math.hypot(b.x - a.x, b.y - a.y);
    const after = Math.hypot(c.x - b.x, c.y - b.y);
    const r = Math.min(5, before / 2, after / 2);
    d += ` L${b.x - ((b.x - a.x) / before) * r},${b.y - ((b.y - a.y) / before) * r} Q${b.x},${b.y} ${b.x + ((c.x - b.x) / after) * r},${b.y + ((c.y - b.y) / after) * r}`;
  }
  const last = p[p.length - 1];
  return `${d} L${last.x},${last.y}`;
}

/** The view that shows a whole layout in the middle of a panel, at most 125 % large. */
export function fittedView(layout: Pick<LayoutResult, 'left' | 'top' | 'width' | 'height'> | undefined, panel: Size): ViewTransform {
  if (!layout || layout.width === 0) return { x: 0, y: 0, k: 1 };
  const w = panel.width || 800;
  const h = panel.height || 600;
  const k = Math.min(1.25, Math.max(0.1, Math.min(w / layout.width, h / layout.height)));
  return { k, x: (w - layout.width * k) / 2 - layout.left * k, y: (h - layout.height * k) / 2 - layout.top * k };
}

/** `view` zoomed by `factor`, 5 % to 400 %, with the point `at` of the panel kept in place. */
export function zoomedView(view: ViewTransform, factor: number, at: Point): ViewTransform {
  const k = Math.min(4, Math.max(0.05, view.k * factor));
  return { k, x: at.x - ((at.x - view.x) * k) / view.k, y: at.y - ((at.y - view.y) * k) / view.k };
}

/** The nearest box from `from` in a direction, preferring boxes straight ahead (§4.6); `centers` as the layout gives them. */
export function nearestBox(centers: Readonly<Record<string, Point>>, from: string, dx: number, dy: number): string | undefined {
  const a = centers[from];
  if (!a) return undefined;
  let best: string | undefined;
  let score = Infinity;
  for (const [id, b] of Object.entries(centers)) {
    if (id === from) continue;
    const along = (b.x - a.x) * dx + (b.y - a.y) * dy;
    if (along <= 0) continue;
    const across = Math.abs((b.x - a.x) * dy - (b.y - a.y) * dx);
    const s = along + 2 * across;
    if (s < score) {
      score = s;
      best = id;
    }
  }
  return best;
}
