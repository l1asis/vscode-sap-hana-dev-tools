/**
 * Turns the syntax line of a catalog word into code: `ALTER TABLE <table> ADD [COLUMN] ...` -> `ALTER TABLE x ADD`.
 * Spec: `docs/specs/diagnostics/sql-intellisense.md` §2.11.
 */

type Part = string | { readonly optional: boolean; readonly choices: readonly (readonly Part[])[] };

/** The code for a `<placeholder>`; `x` when none of the patterns has it. */
const PLACEHOLDERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:n|m|minutes|seconds|milliseconds|days|rows|bytes|id|ids|code|position|percent|srid|ratio|0 to 9|partition IDs|numbers?|0\.0 to 1\.0|volume_id|start_no)$/, '1'],
  [/^condition/, 'a = 1'],
  [/^(?:query|subquery|query or table)$/, 'SELECT a FROM t'],
  [/^statements$/, 'y = 1;'],
  [/^statement$/, 'SELECT a FROM t;'],
  [/^(?:type|SQL type)$/, 'INT'],
  [/^(?:from|low|start)$/, '1'],
  [/^(?:to|high|end)$/, '2'],
  [/^operator$/, '='],
  [/^(?:characters?|pattern|file|host|timestamp|(?:.*_)?string)$/, "'x'"],
  [/^object kind$/, 'VIEW'],
];

const valueOf = (placeholder: string): string => PLACEHOLDERS.find(([re]) => re.test(placeholder))?.[1] ?? 'x';

function parse(line: string): readonly Part[] {
  // a quoted text, a placeholder, a bracket, a bar or anything else up to one of them
  const tokens = line.match(/'[^']*'|"[^"]*"|<[A-Za-z0-9][^<>]*>|[[\]{}|]|[^'"<[\]{}|]+|./g) ?? [];
  let i = 0;
  const choices = (close: string): Part[][] => {
    const all: Part[][] = [[]];
    while (i < tokens.length && tokens[i] !== close) {
      const t = tokens[i++];
      if (t === '[' || t === '{') all[all.length - 1].push({ optional: t === '[', choices: choices(t === '[' ? ']' : '}') });
      else if (t === '|') all.push([]);
      else all[all.length - 1].push(/^<[A-Za-z0-9]/.test(t) ? valueOf(t.slice(1, -1)) : /^['"]/.test(t) ? t.replace(/[<>]/g, '') : t.replace(/\.\.\./g, ' '));
    }
    i++;
    return all;
  };
  return choices('').at(0) ?? [];
}

/** The examples of a syntax line: with and without its optional parts, and with each choice of its `{ | }`. */
export function syntaxExamples(line: string): readonly string[] {
  const parts = parse(line);
  const write = (list: readonly Part[], optional: boolean, choice: number): string =>
    list.map((p) => (typeof p === 'string' ? p : p.optional && !optional ? '' : write(p.choices[Math.min(choice, p.choices.length - 1)], optional, choice))).join('');
  const examples = new Set<string>();
  for (const optional of [false, true]) for (let choice = 0; choice < 6; choice++) examples.add(write(parts, optional, choice).replace(/[ \t]+/g, ' ').trim());
  return [...examples];
}
