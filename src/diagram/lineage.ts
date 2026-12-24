/**
 * The path of a column of a calculation view, down to the columns of its data sources or up to those that are made from
 * it, over the columns that the message of the graph carries (docs/specs/diagnostics/calculation-view-graph.md §10.1,
 * §10.2). Pure, and part of the layout bundle, which hands it to the webview script.
 */
import type { GraphColumn } from './calculation-view-details';

/** `down`: what a column is made from; `up`: what is made from it. */
export type LineageDirection = 'down' | 'up';

export interface Lineage {
  /** The parts of the path from that of the column on, each with the `id`s of its columns on the path as they are met. */
  readonly parts: readonly { readonly part: string; readonly columns: readonly string[] }[];
  /** The lines of the graph on the path. */
  readonly lines: readonly string[];
  /** The path comes back to a column that it went through. */
  readonly cycle: boolean;
}

/**
 * The items that `start` leads to. `found`: as they are met, in the order of `next`; `inOrder`: each after everything
 * that leads to it, as far as there is no cycle.
 */
function walk(start: string, next: (id: string) => readonly string[]): { readonly found: string[]; readonly inOrder: string[]; readonly cycle: boolean } {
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
  return { found: [...state.keys()], inOrder: done.reverse(), cycle };
}

type Steps = GraphColumn['reads'];

/** The reads of all columns the other way round: by a column, those that read it. */
function readersOf(columns: Readonly<Record<string, GraphColumn>>): ReadonlyMap<string, Steps> {
  const readers = new Map<string, Steps[number][]>();
  for (const [reader, { reads }] of Object.entries(columns)) {
    for (const { column, lines } of reads) {
      const list = readers.get(column);
      if (list) list.push({ column: reader, lines });
      else readers.set(column, [{ column: reader, lines }]);
    }
  }
  return readers;
}

/** The path of the column `id` in one direction; `undefined` when `columns` has none with it. */
export function traceColumn(columns: Readonly<Record<string, GraphColumn>>, id: string, direction: LineageDirection = 'down'): Lineage | undefined {
  if (!Object.hasOwn(columns, id)) return undefined;
  const readers = direction === 'up' ? readersOf(columns) : undefined;
  const stepsOf = (c: string): Steps => (readers ? (readers.get(c) ?? []) : columns[c].reads);
  const { found, cycle } = walk(id, (c) => stepsOf(c).map((s) => s.column));
  const byPart = new Map<string, string[]>();
  const next = new Map<string, Set<string>>();
  const lines = new Set<string>();
  for (const c of found) {
    const { part, ends, uses } = columns[c];
    const steps = stepsOf(c);
    byPart.set(part, [...(byPart.get(part) ?? []), c]);
    if (!next.has(part)) next.set(part, new Set());
    for (const s of steps) if (columns[s.column].part !== part) next.get(part)!.add(columns[s.column].part);
    // where the path stops: a read without a source, or a use that makes no column
    for (const step of [...steps, ...(readers ? uses : ends)]) for (const line of step.lines) lines.add(line);
  }
  // the parts by themselves: a column can come first whose part another one of the path leads to later
  const parts = walk(columns[id].part, (p) => [...next.get(p)!]).inOrder;
  return { parts: parts.map((part) => ({ part, columns: byPart.get(part)! })), lines: [...lines], cycle };
}
