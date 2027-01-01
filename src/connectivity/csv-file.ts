/** Reads a CSV file as a stream of rows, and finds out how it is written (`docs/specs/connectivity/data-import.md` §2). Pure, no `vscode` import. */
import * as fs from 'node:fs';
import { pipeline, Readable } from 'node:stream';
import * as zlib from 'node:zlib';

/** The encodings by the names that `TextDecoder` has for them. */
export const ENCODINGS = {
  'utf-8': 'UTF-8',
  'utf-16le': 'UTF-16 LE',
  'utf-16be': 'UTF-16 BE',
  'windows-1252': 'Western (Windows 1252)',
  'windows-1250': 'Central European (Windows 1250)',
  'windows-1251': 'Cyrillic (Windows 1251)',
  'iso-8859-15': 'Western (ISO 8859-15)',
  shift_jis: 'Japanese (Shift JIS)',
  gb18030: 'Chinese (GB 18030)',
  big5: 'Chinese (Big5)',
  'euc-kr': 'Korean (EUC-KR)',
} as const;
export type Encoding = keyof typeof ENCODINGS;

const DELIMITERS = [',', ';', '\t', '|'] as const;
export type Delimiter = (typeof DELIMITERS)[number];

/** How the text of a file becomes rows. */
export interface CsvForm {
  readonly encoding: Encoding;
  readonly delimiter: Delimiter;
  /** Stands for `NULL` when it has no quotes. */
  readonly nullText: string;
}

/** What a page or a test sent, when it fits. */
export const isCsvForm = ({ encoding, delimiter, nullText }: { readonly [K in keyof CsvForm]?: unknown }): boolean =>
  typeof encoding === 'string' && Object.hasOwn(ENCODINGS, encoding) && DELIMITERS.some((one) => one === delimiter) && typeof nullText === 'string';

export interface CsvRow {
  /** Where the row starts in the file, from 1. */
  readonly line: number;
  readonly values: (string | null)[];
  /** What is wrong with its quotes. */
  problem?: string;
}

/** A file that cannot be read any further. */
export class CsvError extends Error {}

/** The longest value. A text of JavaScript cannot be much longer. */
const MAX_VALUE = 256 * 1024 * 1024;

// ---- rows --------------------------------------------------------------------------------------------------------------

const [QUOTE, CR, LF] = ['"', '\r', '\n'].map((c) => c.charCodeAt(0));

/** Cuts a text that arrives in parts into rows. */
export class CsvParser {
  private line = 1;
  private row: CsvRow = { line: 1, values: [] };
  /** The beginning of the value that is read. */
  private value = '';
  /** Where the parser is: before a value, in one without quotes, in one with quotes, or after a quote in such a one. */
  private state: 'start' | 'plain' | 'quoted' | 'quote' = 'start';
  /** The value has quotes, so it is never `NULL`. */
  private isQuoted = false;
  /** The last character was a CR: an LF after it belongs to the same line break. */
  private isAfterReturn = false;
  private readonly delimiter: number;

  constructor(
    delimiter: string,
    private readonly nullText = '',
  ) {
    this.delimiter = delimiter.charCodeAt(0);
  }

  /** The rows that end in `text`. */
  push(text: string): CsvRow[] {
    const rows: CsvRow[] = [];
    let from = 0;
    const keep = (to: number): void => {
      if (to > from) this.value += text.slice(from, to);
      if (this.value.length > MAX_VALUE) throw new CsvError(`The value that starts in the row of line ${this.row.line} is too long. Check the quotes there.`);
    };
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (this.state === 'quoted') {
        const end = text.indexOf('"', i);
        const to = end < 0 ? text.length : end;
        this.countLines(text, i, to);
        keep(to);
        if (end < 0) return rows;
        this.state = 'quote';
        i = end;
        from = end + 1;
        continue;
      }
      if (this.isAfterReturn) {
        this.isAfterReturn = false;
        if (c === LF) {
          from = i + 1;
          continue;
        }
      }
      if (c === this.delimiter || c === LF || c === CR) {
        keep(i);
        from = i + 1;
        this.endValue();
        if (c === this.delimiter) continue;
        this.isAfterReturn = c === CR;
        this.line++;
        this.endRow(rows);
      } else if (c === QUOTE && this.state === 'start') {
        this.state = 'quoted';
        this.isQuoted = true;
        from = i + 1;
      } else if (c === QUOTE && this.state === 'quote') {
        // a doubled quote: the second one belongs to the value
        this.state = 'quoted';
        from = i;
        keep(i + 1);
        from = i + 1;
      } else if (this.state === 'quote') {
        this.row.problem ??= 'There is text after the closing quote of a value.';
        this.state = 'plain';
      } else this.state = 'plain';
    }
    if (this.state !== 'quote') keep(text.length);
    return rows;
  }

  /** The last row, when the file does not end with a line break. */
  end(): CsvRow[] {
    const rows: CsvRow[] = [];
    if (this.state === 'quoted') this.row.problem ??= 'The quotes of a value are not closed.';
    if (this.state === 'start' && !this.row.values.length) return rows;
    this.endValue();
    this.endRow(rows);
    return rows;
  }

  /** The line breaks inside quotes: LF, CR, or both as one. */
  private countLines(text: string, from: number, to: number): void {
    for (let i = from; i < to; i++) {
      const c = text.charCodeAt(i);
      if (c === CR || (c === LF && !this.isAfterReturn)) this.line++;
      this.isAfterReturn = c === CR;
    }
    if (to < text.length) this.isAfterReturn = false;
  }

  private endValue(): void {
    this.row.values.push(!this.isQuoted && this.value === this.nullText ? null : this.value);
    this.value = '';
    this.isQuoted = false;
    this.state = 'start';
  }

  private endRow(rows: CsvRow[]): void {
    rows.push(this.row);
    this.row = { line: this.line, values: [] };
  }
}

/** A line without anything in it. With one column, it is a value. */
export const isBlank = ({ values, problem }: CsvRow): boolean => values.length === 1 && !values[0] && problem === undefined;

// ---- text --------------------------------------------------------------------------------------------------------------

const MARK = '\ufeff';

/** Gives the text of bytes that arrive in parts, without a byte order mark. `undefined` stands for the end. */
function decoder(encoding: Encoding): (part: Buffer | undefined) => string {
  const text = new TextDecoder(encoding, { fatal: encoding === 'utf-8', ignoreBOM: true });
  let isFirst = true;
  return (part) => {
    const decoded = part ? text.decode(part, { stream: true }) : text.decode();
    if (!isFirst || !decoded) return decoded;
    isFirst = false;
    return decoded.startsWith(MARK) ? decoded.slice(1) : decoded;
  };
}

interface Opened {
  /** The content, unpacked when the file starts as gzip does. */
  readonly content: Readable;
  /** The number of bytes of the file that were read. */
  readonly done: () => number;
}

async function open(file: string, signal?: AbortSignal): Promise<Opened> {
  const handle = await fs.promises.open(file, 'r');
  let isPacked = false;
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(2), 0, 2, 0);
    isPacked = bytesRead === 2 && buffer[0] === 0x1f && buffer[1] === 0x8b;
  } finally {
    await handle.close();
  }
  const bytes = fs.createReadStream(file, { highWaterMark: 256 * 1024, signal });
  // the reader of the last stream gets the errors of both
  return { content: isPacked ? pipeline(bytes, zlib.createGunzip(), () => undefined) : bytes, done: () => bytes.bytesRead };
}

/** Gives the rows of a file in groups, in the order of the file. `read`: gets the number of bytes of the file that were read. */
export async function* readRows(file: string, { encoding, delimiter, nullText }: CsvForm, signal?: AbortSignal, read: (bytes: number) => void = () => undefined): AsyncGenerator<readonly CsvRow[]> {
  const decode = decoder(encoding);
  const parser = new CsvParser(delimiter, nullText);
  let line = 1;
  const rowsOf = (part: Buffer | undefined): CsvRow[] => {
    let text: string;
    try {
      text = decode(part);
    } catch {
      throw new CsvError(`After line ${line}, the file has bytes that are not ${ENCODINGS[encoding]}. Choose another encoding.`);
    }
    const rows = parser.push(text);
    return part ? rows : [...rows, ...parser.end()];
  };
  const { content, done } = await open(file, signal);
  for await (const part of content) {
    const rows = rowsOf(part as Buffer);
    read(done());
    if (!rows.length) continue;
    line = rows[rows.length - 1].line;
    yield rows;
  }
  const rest = rowsOf(undefined);
  if (rest.length) yield rest;
}

// ---- how a file is written (§2.2) ----------------------------------------------------------------------------------------

/** The bytes at the beginning that tell how the file is written. */
const SAMPLE_BYTES = 256 * 1024;
/** The rows that tell the delimiter. */
const SAMPLE_ROWS = 50;

/** The beginning of a file. */
export interface CsvSample {
  readonly bytes: Buffer;
  /** These are all bytes of the file. */
  readonly isWhole: boolean;
}

export async function readSample(file: string): Promise<CsvSample> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of (await open(file)).content) {
    parts.push(part as Buffer);
    size += (part as Buffer).length;
    if (size > SAMPLE_BYTES) return { bytes: Buffer.concat(parts).subarray(0, SAMPLE_BYTES), isWhole: false };
  }
  return { bytes: Buffer.concat(parts), isWhole: true };
}

/** UTF-8 when the bytes are that, and else the encoding of most old Windows programs in the West. */
function encodingOf({ bytes, isWhole }: CsvSample): Encoding {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: !isWhole });
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}

/** The rows at the beginning. The last one counts only when it is there as a whole, or alone. */
export function sampleRows({ bytes, isWhole }: CsvSample, { encoding, delimiter, nullText }: CsvForm): CsvRow[] {
  const parser = new CsvParser(delimiter, nullText);
  // wrong bytes show as such here, and the check reports them
  const text = new TextDecoder(encoding, { ignoreBOM: true }).decode(bytes, { stream: !isWhole });
  const rows = parser.push(text.startsWith(MARK) ? text.slice(1) : text);
  if (isWhole || !rows.length) rows.push(...parser.end());
  return widthOf(rows) === 1 ? rows : rows.filter((row) => !isBlank(row));
}

/** The number of values in a row, as the first one says that is not blank. */
export const widthOf = (rows: readonly CsvRow[]): number => rows.find((row) => !isBlank(row))?.values.length ?? 1;

/** The delimiter that gives most rows the same number of values, and the most values. */
function delimiterOf(sample: CsvSample, encoding: Encoding): Delimiter {
  const scored = DELIMITERS.map((delimiter) => {
    const rows = sampleRows(sample, { encoding, delimiter, nullText: '' }).slice(0, SAMPLE_ROWS);
    const width = widthOf(rows);
    const same = rows.filter(({ values }) => values.length === width).length / Math.max(rows.length, 1);
    return { delimiter, score: width > 1 ? same + width / 1e6 : 0 };
  });
  return scored.reduce((best, one) => (one.score > best.score ? one : best)).delimiter;
}

export function formOf(sample: CsvSample): CsvForm {
  const encoding = encodingOf(sample);
  return { encoding, delimiter: delimiterOf(sample, encoding), nullText: '' };
}
