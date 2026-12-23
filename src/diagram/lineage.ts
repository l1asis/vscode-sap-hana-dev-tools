/**
 * The path of a column of a calculation view down to the columns of its data sources, over the columns that the message
 * of the graph carries (docs/specs/diagnostics/calculation-view-graph.md §10.1). Pure, and part of the layout bundle,
 * which hands it to the webview script.
 */
import type { GraphColumn } from './calculation-view-details';

export interface Lineage {
  /** The parts of the path from the top down, each with the `id`s of its columns on the path as they are met. */
  readonly parts: readonly { readonly part: string; readonly columns: readonly string[] }[];
  /** The lines of the graph on the path. */
  readonly lines: readonly string[];
  /** The path comes back to a column that it went through. */
  readonly cycle: boolean;
}

/**
 * The items that `start` leads to. `found`: as they are met, in the order of `next`; `topDown`: each after everything
 * that leads to it, as far as there is no cycle.
 */
function walk(start: string, next: (id: string) => readonly string[]): { readonly found: string[]; readonly topDown: string[]; readonly cycle: boolean } {
  const done: string[] = [];
  const state = new Map<string, 'open' | 'done'>([[start, 'open']]);
  let cycle = false;
  // no recursion: a path can be as long as the file has columns
  const stack = [{ id: start, rest: [...next(start)].reverse() }];
  while (stack.length > 0) {
    const { id, rest } = stack[stack.length - 1];
    const to = rest.pop();
    if (to === undefined) {
      state.set(id, 'done');
      done.push(id);
      stack.pop();
    } else if (!state.has(to)) {
      state.set(to, 'open');
      stack.push({ id: to, rest: [...next(to)].reverse() });
    } else if (state.get(to) === 'open') cycle = true;
  }
  return { found: [...state.keys()], topDown: done.reverse(), cycle };
}

/** The path of the column `id`; `undefined` when `columns` has none with it. */
export function traceColumn(columns: Readonly<Record<string, GraphColumn>>, id: string): Lineage | undefined {
  if (!Object.hasOwn(columns, id)) return undefined;
  const { found, cycle } = walk(id, (c) => columns[c].reads.map((r) => r.column));
  const byPart = new Map<string, string[]>();
  const below = new Map<string, Set<string>>();
  const lines = new Set<string>();
  for (const c of found) {
    const { part, reads, ends } = columns[c];
    byPart.set(part, [...(byPart.get(part) ?? []), c]);
    if (!below.has(part)) below.set(part, new Set());
    for (const r of reads) if (columns[r.column].part !== part) below.get(part)!.add(columns[r.column].part);
    for (const step of [...reads, ...ends]) for (const line of step.lines) lines.add(line);
  }
  // the parts by themselves: a column can come first whose part another one of the path reads later
  const parts = walk(columns[id].part, (p) => [...below.get(p)!]).topDown;
  return { parts: parts.map((part) => ({ part, columns: byPart.get(part)! })), lines: [...lines], cycle };
}
