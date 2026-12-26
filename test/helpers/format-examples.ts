/** Reads the formatting examples of the user guide, so that a test can run the formatter on them. */

export interface FormatExample {
  /** The text of the heading above, without the marks of code. */
  heading: string;
  /** The line of the block that shows the result, counted from 1. */
  line: number;
  /** The settings of the example, by their full names. */
  settings: Record<string, unknown>;
  /** Whether the text says that this value is the default. */
  isDefault: boolean;
  input: string;
  expected: string;
}

/**
 * The examples of a page. The line above each `sql` block says what it is:
 *
 * - "Before:" is the code that the next results of the section start from. Without it, they start from the first of them;
 * - "With `<value>`:" is the result with this value of the setting that the heading names, "(default)" after a default;
 * - "After:" is the result with the settings of the `jsonc` block above it.
 *
 * `unread` has the lines of the `sql` blocks that are none of these.
 */
export const formatExamples = (markdown: string): { examples: FormatExample[]; unread: number[] } => {
  const examples: FormatExample[] = [];
  const unread: number[] = [];
  const lines = markdown.split(/\r?\n/);
  let heading = '';
  let settings: Record<string, unknown> = {};
  let input: string | undefined;
  let label = '';
  for (let i = 0; i < lines.length; i++) {
    const fence = /^```(\w*)$/.exec(lines[i]);
    if (!fence) {
      const title = /^#{1,6} (.+)$/.exec(lines[i])?.[1];
      if (title) [heading, settings, input] = [title.replace(/`/g, ''), {}, undefined];
      if (lines[i].trim()) label = lines[i];
      continue;
    }
    const start = i + 1;
    for (i++; i < lines.length && lines[i] !== '```'; i++);
    const code = `${lines.slice(start, i).join('\n')}\n`;
    if (fence[1] === 'jsonc') settings = JSON.parse(code) as Record<string, unknown>;
    if (fence[1] !== 'sql') continue;
    const value = /^With `(.+)`( \(default\))?:$/.exec(label);
    if (label === 'Before:') input = code;
    else if (value) {
      input ??= code;
      const shown = { [heading]: JSON.parse(value[1]) as unknown };
      examples.push({ heading, line: start + 1, settings: shown, isDefault: value[2] !== undefined, input, expected: code });
    } else if (label === 'After:' && input !== undefined) {
      examples.push({ heading, line: start + 1, settings, isDefault: false, input, expected: code });
    } else unread.push(start + 1);
    label = '';
  }
  return { examples, unread };
};
