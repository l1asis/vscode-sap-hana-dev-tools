/**
 * The files that a rename does not read in full, for its notifications (docs/specs/diagnostics/sql-intellisense.md
 * §8.10). Pure: no `vscode` import.
 */

/** Matches `name` as a whole word in its letter case. */
export const wholeWord = (name: string): RegExp => new RegExp(`(?<![\\w#$])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w#$])`);

/** Up to three of `paths`, and how many more there are. */
export const pathList = (paths: readonly string[]): string => (paths.length > 3 ? `${paths.slice(0, 3).join(', ')}, and ${paths.length - 3} more` : paths.join(', '));

/** The notification of flowgraphs that keep `names`. */
export function flowgraphMessage(names: readonly string[], paths: readonly string[]): string {
  const subject = names.slice(0, 3).map((n) => `'${n}'`).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');
  const [files, places] = paths.length === 1 ? ['1 flowgraph', 'a place'] : [`${paths.length} flowgraphs`, 'places'];
  return `${subject} still ${names.length === 1 ? 'appears' : 'appear'} in ${files}, in ${places} that the rename doesn't change: ${pathList(paths)}.`;
}
