/** The files that a result is exported to (`docs/specs/connectivity/run-sql.md` §4.3). Pure, no `vscode` import. */
import * as zlib from 'node:zlib';
import { delimited, type SqlColumn, type SqlType } from './sql';
import { csvValue, inQuotes, kindOf, typeName } from './sql-values';
import { XlsxWriter } from './xlsx';
import { compressing, type Sink } from './zip';

/** The formats by the ending of their files. */
export const FORMATS = {
  csv: 'CSV',
  'csv.gz': 'Compressed CSV',
  xlsx: 'Excel Workbook',
  json: 'JSON',
  jsonl: 'JSON Lines',
  sql: 'SQL INSERT Statements',
} as const;
export type Format = keyof typeof FORMATS;

const DELIMITERS = [',', ';', '\t', '|'] as const;

export interface ExportOptions {
  readonly format: Format;
  /** The others are for CSV only. */
  readonly delimiter: (typeof DELIMITERS)[number];
  /** The file starts with a byte order mark. */
  readonly mark: boolean;
  readonly header: boolean;
  /** Stands for `NULL`. */
  readonly nullText: string;
}

/** What was stored as the last options, with the default for everything that does not fit. */
export function readOptions(stored: unknown): ExportOptions {
  const { format, delimiter, mark, header, nullText } = (typeof stored === 'object' && stored !== null ? stored : {}) as { readonly [K in keyof ExportOptions]?: unknown };
  return {
    format: typeof format === 'string' && Object.hasOwn(FORMATS, format) ? (format as Format) : 'csv',
    delimiter: DELIMITERS.find((d) => d === delimiter) ?? ',',
    mark: mark !== false,
    header: header !== false,
    nullText: typeof nullText === 'string' ? nullText : '',
  };
}

/** Takes a value part by part. */
export interface InParts {
  open(): void;
  part(text: string): void;
  close(): void;
}

/** Writes rows to a file. What is added waits until `flush`. */
export interface ExportWriter {
  /** The number of characters that wait. */
  readonly waiting: number;
  startRow(): void;
  /** Adds the value of the next column. */
  value(text: string | null): void;
  /** Takes a large value as the next column, or says how many characters of one are enough for `value`. */
  readonly large: InParts | number;
  endRow(): void;
  flush(): Promise<void>;
  /** Writes what is left and the end of the file. */
  end(): Promise<void>;
  /** How the file differs from the result, as sentences. */
  notes(): readonly string[];
}

/** The texts around and in the values of a column. */
interface ColumnForm {
  /** What stands before the value. */
  readonly before: string;
  /** A value that is there as a whole; `null` for `NULL`. */
  readonly whole: (text: string | null) => string;
  /** The start and the end of a value that arrives in parts. */
  readonly open: string;
  readonly part: (text: string) => string;
  readonly close: string;
}

interface FileForm {
  readonly start: string;
  /** Before a row, between two rows, and after a row. */
  readonly before: string;
  readonly between: string;
  readonly after: string;
  readonly end: string;
  readonly columns: readonly ColumnForm[];
  readonly notes?: readonly string[];
}

class TextWriter implements ExportWriter {
  private text: string;
  private column = 0;
  private isFirst = true;

  constructor(
    private readonly form: FileForm,
    private readonly write: Sink,
    private readonly finish: () => Promise<void> = async () => undefined,
  ) {
    this.text = form.start;
  }

  get waiting(): number {
    return this.text.length;
  }

  startRow(): void {
    const { before, between } = this.form;
    this.text += this.isFirst ? before : between + before;
    this.isFirst = false;
    this.column = 0;
  }

  value(text: string | null): void {
    const { before, whole } = this.form.columns[this.column++];
    this.text += before + whole(text);
  }

  readonly large: InParts = {
    open: () => {
      const { before, open } = this.form.columns[this.column];
      this.text += before + open;
    },
    part: (text) => void (this.text += this.form.columns[this.column].part(text)),
    close: () => void (this.text += this.form.columns[this.column++].close),
  };

  endRow(): void {
    this.text += this.form.after;
  }

  async flush(): Promise<void> {
    const { text } = this;
    this.text = '';
    if (text) await this.write(text);
  }

  async end(): Promise<void> {
    this.text += this.form.end;
    await this.flush();
    await this.finish();
  }

  notes(): readonly string[] {
    return this.form.notes ?? [];
  }
}

const CRLF = '\r\n';

function csvForm(columns: readonly SqlColumn[], { delimiter, mark, header, nullText }: ExportOptions): FileForm {
  const value = (text: string): string => csvValue(text, delimiter, nullText);
  const none = nullText && csvValue(nullText, delimiter);
  return {
    start: `${mark ? '\ufeff' : ''}${header ? columns.map(({ name }) => csvValue(name, delimiter)).join(delimiter) + CRLF : ''}`,
    before: '',
    between: '',
    after: CRLF,
    end: '',
    columns: columns.map((_, i) => ({ before: i ? delimiter : '', whole: (text) => (text === null ? none : value(text)), open: '"', part: inQuotes, close: '"' })),
  };
}

const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

/** A value as JSON has it. A number keeps all of its digits. */
function jsonValue(text: string | null, type: SqlType): string {
  if (text === null) return 'null';
  switch (kindOf(type)) {
    case 'integer':
    case 'decimal':
    case 'real':
    case 'double':
      return JSON_NUMBER.test(text) ? text : JSON.stringify(text);
    case 'boolean':
      return text.toLowerCase();
    case 'vector':
      return text;
    default:
      return JSON.stringify(text);
  }
}

/** The names of the columns, with a number after one that was there before: an object has each key once. */
export function uniqueNames(columns: readonly SqlColumn[]): string[] {
  const all = new Set(columns.map(({ name }) => name));
  const used = new Set<string>();
  return columns.map(({ name }) => {
    let own = name;
    for (let i = 2; used.has(own); i++) if (!all.has(`${name}_${i}`)) own = `${name}_${i}`;
    used.add(own);
    return own;
  });
}

function jsonForm(columns: readonly SqlColumn[], isLines: boolean): FileForm {
  const names = uniqueNames(columns);
  return {
    ...(isLines ? { start: '', between: '', after: '}\n', end: '' } : { start: '[\n', between: ',\n', after: '}', end: '\n]\n' }),
    before: '{',
    columns: columns.map(({ type }, i) => ({
      before: `${i ? ',' : ''}${JSON.stringify(names[i])}:`,
      whole: (text) => jsonValue(text, type),
      open: '"',
      part: (text) => JSON.stringify(text).slice(1, -1),
      close: '"',
    })),
  };
}

/** A part of a string literal. SAP HANA ends the statement at a NUL. */
const inLiteral = (text: string): string => text.replace(/'/g, "''").replace(/\0/g, "' || CHAR(0) || '");
const isGeometry = (type: SqlType): boolean => typeName(type).startsWith('ST_');

/** What stands around the text of a value in a literal of `type`; `undefined` for a type whose values stand alone. */
function literalMarks(type: SqlType): readonly [string, string] | undefined {
  switch (kindOf(type)) {
    case 'integer':
    case 'decimal':
    case 'real':
    case 'double':
    case 'boolean':
      return undefined;
    case 'date':
      return ["DATE'", "'"];
    case 'time':
      return ["TIME'", "'"];
    case 'timestamp':
      return ["TIMESTAMP'", "'"];
    case 'binary':
      return isGeometry(type) ? ["ST_GeomFromWKB(X'", "')"] : ["X'", "'"];
    case 'vector':
      return ["TO_REAL_VECTOR('", "')"];
    default:
      return ["'", "'"];
  }
}

/** A value as the grid shows it, as SQL writes it. */
export function sqlLiteral(text: string, type: SqlType): string {
  const [open, close] = literalMarks(type) ?? ['', ''];
  // the grid shows 1e300 with all of its zeros
  return ['real', 'double'].includes(kindOf(type)) ? String(Number(text)) : open + inLiteral(text) + close;
}

function sqlForm(columns: readonly SqlColumn[], table: string): FileForm {
  return {
    start: '',
    before: `INSERT INTO ${table} (${columns.map(({ name }) => delimited(name)).join(', ')}) VALUES (`,
    between: '',
    after: ');\n',
    end: '',
    columns: columns.map(({ type }, i) => {
      const [open, close] = literalMarks(type) ?? ['', ''];
      return { before: i ? ', ' : '', whole: (text) => (text === null ? 'NULL' : sqlLiteral(text, type)), open, part: inLiteral, close };
    }),
    notes: columns.some(({ type }) => isGeometry(type)) ? ['The geometries have no coordinate system, because the database does not give it with them.'] : [],
  };
}

const NAME = String.raw`(?:"(?:[^"]|"")+"|[\p{L}_#][\p{L}\p{N}_#$]*)`;
const TABLE = new RegExp(String.raw`^${NAME}(?:\s*\.\s*${NAME}){0,2}$`, 'u');
/** `text` is the name of a table as SQL writes it, also with its schema. */
export const isTableName = (text: string): boolean => TABLE.test(text);

export interface ExportedResult {
  readonly title: string;
  readonly columns: readonly SqlColumn[];
  /** The table of the `INSERT` statements, as SQL writes it. */
  readonly table?: string;
  /** Gives the number of rows, if the database tells it. Only a large workbook asks. */
  readonly countRows?: () => Promise<number | undefined>;
}

/** Starts a file of `options.format`. */
export function exportWriter(options: ExportOptions, { title, columns, table = '"TABLE"', countRows }: ExportedResult, sink: Sink): ExportWriter {
  switch (options.format) {
    case 'csv':
      return new TextWriter(csvForm(columns, options), sink);
    case 'csv.gz': {
      const { write, end } = compressing(zlib.createGzip(), sink);
      return new TextWriter(csvForm(columns, options), write, end);
    }
    case 'json':
    case 'jsonl':
      return new TextWriter(jsonForm(columns, options.format === 'jsonl'), sink);
    case 'sql':
      return new TextWriter(sqlForm(columns, table), sink);
    case 'xlsx':
      return new XlsxWriter(title, columns, sink, countRows);
  }
}
