/**
 * A comment of a table, view or column as text on a hover card (docs/specs/diagnostics/workspace-index.md §6.4). Pure
 * TypeScript, no VS Code dependency.
 */

/** The most characters of a comment in the column list of an object. */
const SHORT = 60;

/** `text`, one line, for a Markdown paragraph that shows it as it is: no character of it formats, links or starts HTML. */
export const plainText = (text: string): string => text.replace(/[!-/:-@[-`{-~]/g, '\\$&');

/** `text` for the end of a line of a column list: a long one ends at a space, with `…`. */
export function shortComment(text: string): string {
  const characters = [...text];
  if (characters.length <= SHORT) return text;
  const start = characters.slice(0, SHORT - 1).join('');
  // a space far from the end would leave too little
  const space = characters[SHORT - 1] === ' ' ? start.length : start.lastIndexOf(' ');
  return `${(space >= start.length / 2 ? start.slice(0, space) : start).trimEnd()}…`;
}
