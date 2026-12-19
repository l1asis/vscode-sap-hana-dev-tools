/**
 * Data files of `.hdbtabledata` imports `[XSA]` `[HDI]` `[CLOUD]` (docs/specs/diagnostics/tabledata-rules.md §2.3,
 * §2.4; workspace-index.md §2.13): what the index keeps of a file, the fields of its first line, and the file that a
 * `file_name` names.
 */
import type { IndexedDataFile, SchemaIndex } from './schema-index';

/** The language that the index reads a data file as: no VS Code language, a file is one by its name. */
export const DATA_FILE_LANGUAGE = 'hana-data-file';

const DATA_FILE_RE = /\.(?:csv|properties|tags)$/i;

/** `true` for a path whose file name ends in `.csv`, `.properties` or `.tags`, in any letter case. */
export const isDataFilePath = (path: string): boolean => DATA_FILE_RE.test(path);

/** The most characters of a first line the index keeps. */
export const MAX_FIRST_LINE = 65536;

const BOM = '\uFEFF';

/** What the index keeps of a data file's text (workspace-index.md §2.13). */
export function dataFileFacts(text: string): { firstLine?: string; multiKey?: true } {
  const body = text.startsWith(BOM) ? text.slice(1) : text;
  const end = body.search(/[\r\n]/);
  const line = end < 0 ? body : body.slice(0, end);
  const known = end >= 0 ? end <= MAX_FIRST_LINE : body.length <= MAX_FIRST_LINE;
  const multiKey = /^[ \t]*#.*multi_key_separator/m.test(body);
  return { ...(known ? { firstLine: line } : {}), ...(multiKey ? { multiKey: true as const } : {}) };
}

/** The CSV settings of an import (`source_data.type_config`). */
export interface CsvDialect {
  readonly delimiter?: string;
  readonly doQuote?: boolean;
  readonly quoteCharacter?: string;
  readonly lineTerminator?: string;
}

/**
 * The fields of the first line of a CSV file, or `undefined` when they are not certain (tabledata-rules.md §2.4): a
 * delimiter or quote character of another length than one, a line terminator other than `\n`, `\r`, `\r\n`, a quoted
 * field that the line does not close. `[]` for an empty line.
 */
export function csvFields(line: string, dialect: CsvDialect = {}): string[] | undefined {
  const delimiter = dialect.delimiter ?? ',';
  const quote = dialect.quoteCharacter ?? '"';
  const doQuote = dialect.doQuote ?? true;
  if (delimiter.length !== 1 || (doQuote && (quote.length !== 1 || quote === delimiter))) return undefined;
  if (dialect.lineTerminator !== undefined && !['\n', '\r', '\r\n'].includes(dialect.lineTerminator)) return undefined;
  if (line === '') return [];
  const fields: string[] = [];
  let i = 0;
  for (;;) {
    let field = '';
    if (doQuote && line.slice(i).trimStart().startsWith(quote)) {
      i = line.indexOf(quote, i) + 1;
      for (;;) {
        const close = line.indexOf(quote, i);
        if (close < 0) return undefined;
        field += line.slice(i, close);
        if (line[close + 1] === quote) {
          field += quote;
          i = close + 2;
        } else {
          i = close + 1;
          break;
        }
      }
    }
    const next = line.indexOf(delimiter, i);
    field += line.slice(i, next < 0 ? line.length : next);
    fields.push(field);
    if (next < 0) return fields;
    i = next + 1;
  }
}

/** A field of a header line: its name without white space at its ends, and where the line writes it. */
export interface CsvHeaderField {
  readonly name: string;
  /** The text of the name, without white space at its ends; inside the quotes of a quoted field. */
  readonly start: number;
  readonly end: number;
  readonly quoted: boolean;
}

/**
 * The fields of a header line as {@link csvFields} reads them, with their places (sql-intellisense.md §8.10, header of
 * a data file). A quoted field with text after its closing quote has no place of its own and is left out.
 */
export function csvHeaderFields(line: string, dialect: CsvDialect = {}): CsvHeaderField[] | undefined {
  if (!csvFields(line, dialect)) return undefined;
  if (line === '') return [];
  const delimiter = dialect.delimiter ?? ',';
  const quote = dialect.quoteCharacter ?? '"';
  const doQuote = dialect.doQuote ?? true;
  const out: CsvHeaderField[] = [];
  for (let i = 0; ; ) {
    if (doQuote && line.slice(i).trimStart().startsWith(quote)) {
      const open = line.indexOf(quote, i);
      let name = '';
      let j = open + 1;
      let close = j;
      for (;;) {
        close = line.indexOf(quote, j);
        name += line.slice(j, close);
        if (line[close + 1] !== quote) break;
        name += quote;
        j = close + 2;
      }
      const next = line.indexOf(delimiter, close + 1);
      const rest = line.slice(close + 1, next < 0 ? line.length : next);
      if (rest.trim() === '') {
        const inner = line.slice(open + 1, close);
        const start = open + 1 + inner.length - inner.trimStart().length;
        out.push({ name: name.trim(), start, end: close - (inner.length - inner.trimEnd().length), quoted: true });
      }
      if (next < 0) return out;
      i = next + 1;
      continue;
    }
    const next = line.indexOf(delimiter, i);
    const text = line.slice(i, next < 0 ? line.length : next);
    const name = text.trim();
    const start = i + text.length - text.trimStart().length;
    out.push({ name, start, end: start + name.length, quoted: false });
    if (next < 0) return out;
    i = next + 1;
  }
}

/** A `file_name` split at its last `::` (tabledata-rules.md §2.3). */
export function splitDataFileName(name: string): { namespace: string; path: string } {
  const at = name.lastIndexOf('::');
  return at < 0 ? { namespace: '', path: name } : { namespace: name.slice(0, at), path: name.slice(at + 2) };
}

/** The parts of a relative path, without empty and `.` parts. */
const partsOf = (path: string): string[] => path.split(/[/\\]/).filter((p) => p !== '' && p !== '.');

/** The end of the folder part of a key: a URI, or a file path of a command-line analyzer with `\` on Windows. */
const lastSeparator = (key: string): number => Math.max(key.lastIndexOf('/'), key.lastIndexOf('\\'));

/** The key `key` without its last `n` path parts. */
export function parentOf(key: string, n: number): string {
  let out = key;
  for (let i = 0; i < n; i++) out = out.slice(0, Math.max(0, lastSeparator(out)));
  return out;
}

/** The workspace folder (`root`) that holds the file `key`: the longest root of the index's files that it is below. */
export function rootOf(index: SchemaIndex, key: string): string | undefined {
  let best: string | undefined;
  for (const root of index.roots()) {
    if (root && (key.startsWith(`${root}/`) || key.startsWith(`${root}\\`)) && root.length > (best?.length ?? -1)) best = root;
  }
  return best;
}

export interface DataFileMatch {
  /** The data files of the workspace folder whose path ends with the name's path. */
  readonly candidates: readonly IndexedDataFile[];
  /** The file of the name, when one candidate wins (§2.3 item 3). */
  readonly file?: IndexedDataFile;
  /** The data files of the workspace folder whose path ends with it in another letter case. */
  readonly otherCase: readonly IndexedDataFile[];
  /** `false` when the `.hdbtabledata` file is in no workspace folder that the index holds a file of. */
  readonly inWorkspace: boolean;
}

/** `true` when the parts of `path` end with `tail` (letter case counts unless `ignoreCase`). */
function endsWithParts(path: readonly string[], tail: readonly string[], ignoreCase = false): boolean {
  if (tail.length === 0 || tail.length > path.length) return false;
  const off = path.length - tail.length;
  return tail.every((t, i) => (ignoreCase ? t.toLowerCase() === path[off + i].toLowerCase() : t === path[off + i]));
}

/**
 * The data files that the `file_name` value `name` of the `.hdbtabledata` file `from` (its index key) may name, and the
 * one it names (tabledata-rules.md §2.3).
 */
export function findDataFile(index: SchemaIndex, from: string, name: string): DataFileMatch {
  const root = rootOf(index, from);
  const { namespace, path } = splitDataFileName(name);
  const tail = partsOf(path);
  if (root === undefined || tail.length === 0) return { candidates: [], otherCase: [], inWorkspace: root !== undefined };
  const own = index.dataFiles().filter((d) => d.root === root);
  const candidates = own.filter((d) => endsWithParts(partsOf(d.path), tail));
  const otherCase = candidates.length > 0 ? [] : own.filter((d) => endsWithParts(partsOf(d.path), tail, true));
  return { candidates, otherCase, inWorkspace: true, ...pick(candidates, from, namespace, tail.length) };
}

function pick(candidates: readonly IndexedDataFile[], from: string, namespace: string, depth: number): { file?: IndexedDataFile } {
  const folder = parentOf(from, 1);
  const beside = candidates.find((d) => parentOf(d.file, depth) === folder);
  if (beside) return { file: beside };
  if (namespace) {
    const parts = namespace.split('.');
    const score = (d: IndexedDataFile): number => {
      const folders = partsOf(d.path).slice(0, -depth);
      let n = 0;
      while (n < parts.length && n < folders.length && parts[parts.length - 1 - n] === folders[folders.length - 1 - n]) n++;
      return n;
    };
    const scored = candidates.map((d) => ({ d, n: score(d) })).sort((a, b) => b.n - a.n);
    if (scored.length > 0 && scored[0].n > 0) return scored.length === 1 || scored[1].n < scored[0].n ? { file: scored[0].d } : {};
  }
  return candidates.length === 1 ? { file: candidates[0] } : {};
}
