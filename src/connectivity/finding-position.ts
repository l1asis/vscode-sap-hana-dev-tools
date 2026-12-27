/** Where in a file an error of the repository is (`docs/specs/connectivity/xsc-repository.md` §8.4). */
import type { Finding } from './repository';

/** A part of one line, in characters. Everything counts from 0. */
export interface FindingRange {
  readonly line: number;
  readonly start: number;
  readonly end: number;
}

interface Form {
  readonly pattern: RegExp;
  /** The column of the first character. */
  readonly base: 0 | 1;
  /** The column counts the bytes of UTF-8. */
  readonly bytes?: true;
  /** The suffixes of the files that have the form. In others, it is a position in a generated statement. */
  readonly suffixes?: ReadonlySet<string>;
}

const FORMS: readonly Form[] = [
  { pattern: /\bline (\d+) position (\d+)/i, base: 1 },
  { pattern: /\bline: (\d+), column: (\d+)/i, base: 1 },
  { pattern: /\bline (\d+) col (\d+)/i, base: 1, suffixes: new Set(['hdbprocedure', 'hdbscalarfunction', 'hdbtablefunction']) },
  { pattern: /\brow: (\d+) column: (\d+)/i, base: 0, bytes: true },
  { pattern: /\blineNumber=(\d+) columnNumber: (\d+)/i, base: 0 },
];
const SQL_POSITION = /\bline \d+ col \d+/i;
const LINE_ONLY = /\bline (\d+)\b/i;

const WORD = /[\p{L}\p{N}_$#]/u;

/** The line without the white space around it; an empty line keeps its first character. */
function wholeLine(lines: readonly string[], line: number): FindingRange {
  const at = Math.max(0, Math.min(line, lines.length - 1));
  const text = lines[at] ?? '';
  const start = text.length - text.trimStart().length;
  return text.trim() ? { line: at, start, end: text.trimEnd().length } : { line: at, start: 0, end: text.length };
}

/** The word that has `column` in it, or that ends there; else the character there. */
function wordAt(lines: readonly string[], line: number, column: number): FindingRange {
  const text = lines[line];
  if (text === undefined || column < 0 || column > text.length || !text.trim()) return wholeLine(lines, line);
  let [start, end] = [column, column];
  while (start > 0 && WORD.test(text[start - 1])) start--;
  while (end < text.length && WORD.test(text[end])) end++;
  if (start < end) return { line, start, end };
  return column < text.length && text[column].trim() ? { line, start: column, end: column + 1 } : wholeLine(lines, line);
}

/** The names in a message, the likeliest first: quoted ones, then those that look like the name of an object. */
function namesIn(message: string): string[] {
  const quoted = [...message.matchAll(/"[^"]+"(?:\."[^"]+")+|"([^"]+)"|'([^']+)'/g)].flatMap(([whole, double, single]) => {
    const name = double ?? single;
    // of a name with a schema, the last part says the most
    return name === undefined ? [whole, ...whole.slice(1, -1).split('"."').reverse()] : [name];
  });
  const plain = message.match(/[\w.$#]*(?:::|_)[\w.$#:]*\w/g) ?? [];
  return [...quoted, ...plain.flatMap((name) => [name, name.slice(name.lastIndexOf('.') + 1)])].filter((name) => /\w{2}/.test(name));
}

/** The only place of `name` in the text, as a whole word. */
function onlyPlace(lines: readonly string[], name: string): FindingRange | undefined {
  let found: FindingRange | undefined;
  for (const [line, text] of lines.entries()) {
    for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
      const end = at + name.length;
      if ((WORD.test(name[0]) && WORD.test(text[at - 1] ?? '')) || (WORD.test(name.at(-1)!) && WORD.test(text[end] ?? ''))) continue;
      if (found) return undefined;
      found = { line, start: at, end };
    }
  }
  return found;
}

/** The place of `finding` in the file `name` with the content `text`. */
export function rangeOfFinding({ location, message }: Pick<Finding, 'location' | 'message'>, name: string, text: string): FindingRange {
  const lines = text.split(/\r\n|\r|\n/);
  const suffix = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  for (const source of [location, message]) {
    for (const { pattern, base, bytes, suffixes } of FORMS) {
      const match = suffixes && !suffixes.has(suffix) ? undefined : pattern.exec(source);
      if (!match) continue;
      const line = Number(match[1]) - 1;
      const column = Number(match[2]) - base;
      const before = bytes && lines[line] !== undefined ? Buffer.from(lines[line]).subarray(0, column).toString().length : column;
      return wordAt(lines, line, before);
    }
    const line = SQL_POSITION.test(source) ? undefined : LINE_ONLY.exec(source);
    if (line) return wholeLine(lines, Number(line[1]) - 1);
  }
  for (const candidate of namesIn(message)) {
    const place = onlyPlace(lines, candidate);
    if (place) return place;
  }
  return wholeLine(lines, 0);
}
