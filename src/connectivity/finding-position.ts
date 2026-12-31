/** Where in a file an error of the repository (`docs/specs/connectivity/xsc-repository.md` §8.4), of an HDI container (`docs/specs/connectivity/hdi-deployment.md` §5.2) or of a statement (`docs/specs/connectivity/run-sql.md` §2.3) is. */
import { codeTokens, isName, readName, up } from '../analyzer/schema-tokens';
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

/** Where `name` starts in the text, as a whole word. */
function placesOf(text: string, name: string): number[] {
  const found: number[] = [];
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const isPart = (WORD.test(name[0]) && WORD.test(text[at - 1] ?? '')) || (WORD.test(name.at(-1)!) && WORD.test(text[at + name.length] ?? ''));
    if (!isPart) found.push(at);
  }
  return found;
}

/** The only place of `name` in the text, as a whole word. */
function onlyPlace(lines: readonly string[], name: string): FindingRange | undefined {
  const [found, ...others] = lines.flatMap((text, line) => placesOf(text, name).map((start) => ({ line, start, end: start + name.length })));
  return others.length ? undefined : found;
}

const linesOf = (text: string): string[] => text.split(/\r\n|\r|\n/);

/** The only place of the first name in a message that has one. */
function placeByName(lines: readonly string[], message: string): FindingRange | undefined {
  for (const candidate of namesIn(message)) {
    const place = onlyPlace(lines, candidate);
    if (place) return place;
  }
  return undefined;
}

const HDI_LOCATION = /^(\d+):(\d+)(?:-(\d+))?$/;
const HDI_STATEMENT = /\bline (\d+) col (\d+)/i;

/** The quoted name that starts at `column`, else as {@link wordAt}. */
function nameAt(lines: readonly string[], line: number, column: number): FindingRange {
  const quoted = /^"(?:[^"]|"")+"/.exec(lines[line]?.slice(Math.max(column, 0)) ?? '');
  return quoted ? { line, start: column, end: column + quoted[0].length } : wordAt(lines, line, column);
}

/** The place of a message of an HDI container in a file with the content `text`. */
export function rangeOfHdiMessage({ location, message }: { readonly location: string; readonly message: string }, text: string): FindingRange {
  const lines = linesOf(text);
  const [, line, start, end] = (HDI_LOCATION.exec(location) ?? []).map(Number);
  if (line > 0) {
    const inLine = end > start && end - 1 <= (lines[line - 1]?.length ?? 0);
    return inLine ? { line: line - 1, start: start - 1, end: end - 1 } : nameAt(lines, line - 1, start - 1);
  }
  const statement = HDI_STATEMENT.exec(message);
  if (statement) {
    const words = message.slice(0, statement.index);
    // the statement has one line more than the file
    for (const at of [Number(statement[1]) - 2, Number(statement[1]) - 1]) {
      if (at < 0 || at >= lines.length) continue;
      const place = nameAt(lines, at, Number(statement[2]) - 1);
      const name = lines[at].slice(place.start, place.end).replace(/^"(.*)"$/, '$1');
      if (name && placesOf(words, name).length) return place;
    }
  }
  return placeByName(lines, message) ?? wholeLine(lines, 0);
}

/** The first position in an error of SQL, with the name of the routine that it is in. */
const SQL_ERROR = /(?:"(?:[^"]|"")+"\."((?:[^"]|"")+)": )?\bline (\d+) col (\d+)/;

/** The place of the error `message` in the statement `text`. */
export function rangeOfSqlError(message: string, text: string): FindingRange {
  const lines = linesOf(text);
  const [, routine, line, column] = SQL_ERROR.exec(message) ?? [];
  const isHere = line !== undefined && (routine === undefined || routine === '(DO statement)');
  return isHere ? nameAt(lines, Number(line) - 1, Number(column) - 1) : wholeLine(lines, 0);
}

/** An object that a routine uses and that does not exist, as `<schema>.<object>` without quotes. */
const MISSING_OBJECT = /: SqlScript; (.+): symbol not found/;
/** The words before the name of a table. */
const BEFORE_TABLE = /^(?:FROM|JOIN|INTO|TABLE|UPDATE|UPSERT|USING)$/;

/** The place in SQL of the missing object `name`: with its schema, else as a table, else its only place. */
function placeOfObject(text: string, name: string): FindingRange | undefined {
  // the name of a schema seldom has a dot, the one of an object often
  const object = name.slice(name.indexOf('.') + 1);
  const code = codeTokens(text);
  const plain: { start: number; end: number; table: boolean }[] = [];
  const place = (start: number, end: number): FindingRange => {
    const before = linesOf(text.slice(0, start));
    const column = before.at(-1)!.length;
    return { line: before.length - 1, start: column, end: column + end - start };
  };
  for (let i = 0; i < code.length; i++) {
    const read = isName(code[i]) ? readName(code, i) : null;
    if (!read) continue;
    if (read.schema !== undefined && `${read.schema}.${read.full}` === name) {
      const { start } = code[i];
      return place(/[\r\n]/.test(text.slice(start, read.end)) ? read.start : start, read.end);
    }
    if (read.schema === undefined && read.full === object) plain.push({ ...read, table: BEFORE_TABLE.test(up(code[i - 1])) });
    i = read.next - 1;
  }
  const found = plain.find(({ table }) => table) ?? (plain.length === 1 ? plain[0] : undefined);
  return found && place(found.start, found.end);
}

/** The place of `finding` in the file `name` with the content `text`. */
export function rangeOfFinding({ location, message }: Pick<Finding, 'location' | 'message'>, name: string, text: string): FindingRange {
  const lines = linesOf(text);
  const missing = MISSING_OBJECT.exec(message);
  // a search for parts of the name would find another object
  if (missing) return placeOfObject(text, missing[1]) ?? wholeLine(lines, 0);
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
  return placeByName(lines, message) ?? wholeLine(lines, 0);
}
