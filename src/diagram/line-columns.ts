/**
 * The columns that a routine reads and writes in the object that a line of the database diagram leads to: the lines that
 * they add to its tooltip, and the rows that hovering it highlights (docs/specs/diagnostics/database-diagram.md §2.7).
 * Pure: imports no `vscode` API.
 */
import { referenceKey, type ObjectColumns, type RoutineColumns } from '../sql/routine-columns';
import type { DiagramEdge, SchemaGraph } from './database-diagram';

/** What the webview shows of the columns of one line. */
export interface LineColumns {
  /** The tooltip of the line with its columns. */
  readonly title: string;
  readonly reads: readonly string[];
  readonly writes: readonly string[];
}

/** The most columns that a tooltip names. */
const MAX_NAMES = 12;

const listed = (names: readonly string[]): string => {
  const word = names.length === 1 ? 'the column' : 'the columns';
  // one more name is shorter than the words for it
  if (names.length <= MAX_NAMES + 1) return `${word} ${names.join(', ')}`;
  return `${word} ${names.slice(0, MAX_NAMES).join(', ')} and ${names.length - MAX_NAMES} more`;
};

/** The columns of `edge`, a line of `graph` whose routine has `columns` (§2.7). */
export function lineColumns(edge: DiagramEdge, graph: SchemaGraph, columns: RoutineColumns): LineColumns {
  const uses = (graph.usedNames?.get(`${edge.from}->${edge.to}`) ?? []).map((ref) => columns.get(referenceKey(ref))).filter((u) => u !== undefined);
  const all = (kind: keyof ObjectColumns): string[] => [...new Set(uses.flatMap((u) => u[kind].names))];
  const some = (kind: keyof ObjectColumns, what: 'every' | 'unsure'): boolean => uses.some((u) => u[kind][what]);
  const writing = edge.kind === 'writes';
  const reads = all('reads');
  const writes = writing ? all('writes') : [];
  const unsure = some('reads', 'unsure') || (writing && some('writes', 'unsure'));
  const dynamic = graph.nodes.find((n) => n.id === edge.from)?.dynamicSql === true;

  const lines = [edge.title];
  if (some('reads', 'every')) lines.push('Reads every column (*)');
  else if (reads.length > 0) lines.push(`Reads ${listed(reads)}`);
  else if (!unsure && (edge.kind === 'reads' || edge.label?.split(', ').includes('reads'))) lines.push('Reads rows, and no column by its name');
  if (writing) {
    if (some('writes', 'every')) lines.push('Writes every column (rows without a column list)');
    else lines.push(writes.length > 0 ? `Writes ${listed(writes)}` : 'Deletes rows, and writes no column by its name');
  }
  if (unsure) lines.push('Columns may be missing: some names could not be matched to an object.');
  if (dynamic) lines.push('Columns may be missing: the routine also builds SQL at run time.');
  return { title: lines.join('\n'), reads, writes };
}
