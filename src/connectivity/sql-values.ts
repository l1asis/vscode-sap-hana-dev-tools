/** Types and values of the driver as text, and text as values (`docs/specs/connectivity/run-sql.md` §3, §4). Pure, no `vscode` import. */
import type { SqlColumn, SqlType } from './sql';

export type Kind = 'integer' | 'decimal' | 'real' | 'double' | 'boolean' | 'date' | 'time' | 'timestamp' | 'binary' | 'vector' | 'text';

interface TypeInfo {
  readonly name: string;
  readonly kind: Kind;
  /** The name has the length, as in `NVARCHAR(10)`. */
  readonly sized?: true;
  /** The first and the last value of a type of whole numbers. */
  readonly range?: readonly [bigint, bigint];
  /** A LOB holds text in UTF-8 or CESU-8, or bytes. */
  readonly lob?: 'text' | 'bytes';
}

const whole = (name: string, min: bigint, max: bigint): TypeInfo => ({ name, kind: 'integer', range: [min, max] });
const VARCHAR: TypeInfo = { name: 'VARCHAR', kind: 'text', sized: true };
const NVARCHAR: TypeInfo = { name: 'NVARCHAR', kind: 'text', sized: true };
const VARBINARY: TypeInfo = { name: 'VARBINARY', kind: 'binary', sized: true };
const DECIMAL: TypeInfo = { name: 'DECIMAL', kind: 'decimal' };
const TEXT: TypeInfo = { name: 'TEXT', kind: 'text', lob: 'text' };

/** By the code of the type in the protocol. */
const TYPES: Readonly<Record<number, TypeInfo>> = {
  1: whole('TINYINT', 0n, 255n),
  2: whole('SMALLINT', -(2n ** 15n), 2n ** 15n - 1n),
  3: whole('INTEGER', -(2n ** 31n), 2n ** 31n - 1n),
  4: whole('BIGINT', -(2n ** 63n), 2n ** 63n - 1n),
  5: DECIMAL,
  6: { name: 'REAL', kind: 'real' },
  7: { name: 'DOUBLE', kind: 'double' },
  8: { name: 'CHAR', kind: 'text', sized: true },
  9: VARCHAR,
  10: { name: 'NCHAR', kind: 'text', sized: true },
  11: NVARCHAR,
  12: { name: 'BINARY', kind: 'binary', sized: true },
  13: VARBINARY,
  14: { name: 'DATE', kind: 'date' },
  15: { name: 'TIME', kind: 'time' },
  16: { name: 'TIMESTAMP', kind: 'timestamp' },
  25: { name: 'CLOB', kind: 'text', lob: 'text' },
  26: { name: 'NCLOB', kind: 'text', lob: 'text' },
  27: { name: 'BLOB', kind: 'binary', lob: 'bytes' },
  28: { name: 'BOOLEAN', kind: 'boolean' },
  29: VARCHAR,
  30: NVARCHAR,
  31: { name: 'BLOB', kind: 'binary', lob: 'bytes' },
  32: { name: 'NCLOB', kind: 'text', lob: 'text' },
  33: VARBINARY,
  35: VARCHAR,
  51: TEXT,
  52: { name: 'SHORTTEXT', kind: 'text', sized: true },
  53: { name: 'BINTEXT', kind: 'text', lob: 'text' },
  55: { name: 'ALPHANUM', kind: 'text', sized: true },
  61: { name: 'TIMESTAMP', kind: 'timestamp' },
  62: { name: 'SECONDDATE', kind: 'timestamp' },
  63: { name: 'DATE', kind: 'date' },
  64: { name: 'TIME', kind: 'time' },
  74: { name: 'ST_GEOMETRY', kind: 'binary' },
  75: { name: 'ST_POINT', kind: 'binary' },
  76: DECIMAL,
  81: DECIMAL,
  82: DECIMAL,
  96: { name: 'REAL_VECTOR', kind: 'vector' },
};
const UNKNOWN: TypeInfo = { name: 'unknown type', kind: 'text' };
/** A `DECIMAL` without a scale has a larger number there. */
const MAX_SCALE = 38;

const infoOf = ({ code }: SqlType): TypeInfo => TYPES[code] ?? UNKNOWN;

/** The type as SQL writes it. */
export function typeName(type: SqlType): string {
  const { name, sized } = infoOf(type);
  if (name === 'DECIMAL') return type.fraction <= MAX_SCALE ? `DECIMAL(${type.length},${type.fraction})` : name;
  return sized && type.length > 0 ? `${name}(${type.length})` : name;
}

/** The type that {@link typeName} or the catalog writes as `name`. An unknown one is a text. */
export function typeNamed(name: string): SqlType {
  const [, word = '', length, scale] = /^(\w+)(?:\((\d+)(?:,\s*(\d+))?\))?$/.exec(name.trim()) ?? [];
  const code = Object.keys(TYPES).find((key) => TYPES[Number(key)].name === word.toUpperCase());
  return { code: Number(code ?? 0), length: Number(length ?? 0), fraction: length === undefined ? MAX_SCALE + 1 : Number(scale ?? 0) };
}

export const kindOf = (type: SqlType): Kind => infoOf(type).kind;

export const isNumeric = (type: SqlType): boolean => ['integer', 'decimal', 'real', 'double'].includes(kindOf(type));

// ---- values as text ------------------------------------------------------------------------------------------------

/** `1.5e+3` without its exponent. */
function plainNumber(text: string): string {
  const [, sign, digits, fraction = '', exponent] = /^(-?)(\d+)(?:\.(\d*))?e([+-]?\d+)$/i.exec(text) ?? [];
  if (digits === undefined) return text;
  const all = digits + fraction;
  const point = digits.length + Number(exponent);
  const before = point <= 0 ? '0' : all.slice(0, point).padEnd(point, '0');
  const after = (point < 0 ? '0'.repeat(-point) : '') + all.slice(Math.max(point, 0));
  return sign + (before.replace(/^0+(?=\d)/, '') + (after ? `.${after}` : ''));
}

/** The shortest number that is the same with the 24 bits of a `REAL`. */
function shortReal(value: number): string {
  for (let digits = 6; digits < 9; digits++) {
    const short = Number(value.toPrecision(digits));
    if (Math.fround(short) === value) return String(short);
  }
  return String(value);
}

/** The length of `bytes` without a character at the end that is not complete. */
function wholeCharacters(bytes: Buffer): number {
  let end = bytes.length;
  let start = end;
  while (start > 0 && end - start < 3 && (bytes[start - 1] & 0xc0) === 0x80) start--;
  const lead = bytes[start - 1] ?? 0;
  const wanted = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
  if (end - start + 1 < wanted) end = start - 1;
  // the first half of a pair
  return end >= 3 && bytes[end - 3] === 0xed && bytes[end - 2] >= 0xa0 && bytes[end - 2] < 0xb0 ? end - 3 : end;
}

/**
 * The text of `bytes`, which the driver gives in CESU-8: a character outside the BMP is a pair of surrogates with three
 * bytes each. UTF-8 is read as well. `cut`: the bytes can end inside a character, which is left out.
 */
export function decodeText(bytes: Buffer, cut = false): string {
  const end = cut ? wholeCharacters(bytes) : bytes.length;
  const parts: string[] = [];
  let from = 0;
  for (let i = bytes.indexOf(0xed); i >= 0 && i + 5 < end; i = bytes.indexOf(0xed, i + 1)) {
    if (i < from || bytes[i + 1] < 0xa0 || bytes[i + 1] >= 0xb0 || bytes[i + 3] !== 0xed || bytes[i + 4] < 0xb0) continue;
    const half = (at: number): number => 0xd000 | ((bytes[at + 1] & 0x3f) << 6) | (bytes[at + 2] & 0x3f);
    parts.push(bytes.toString('utf8', from, i), String.fromCharCode(half(i), half(i + 3)));
    from = i + 6;
  }
  parts.push(bytes.toString('utf8', from, end));
  return parts.join('');
}

/** `text` as {@link decodeText} reads it. SAP HANA refuses a character with four bytes in the text of a LOB. */
export function encodeText(text: string): Buffer {
  const bytes = (unit: number): number[] => [0xe0 | (unit >> 12), 0x80 | ((unit >> 6) & 0x3f), 0x80 | (unit & 0x3f)];
  const parts = text.split(/([\ud800-\udbff][\udc00-\udfff])/);
  return Buffer.concat(parts.map((part, i) => (i % 2 ? Buffer.from([...bytes(part.charCodeAt(0)), ...bytes(part.charCodeAt(1))]) : Buffer.from(part, 'utf8'))));
}

const hex = (bytes: Buffer): string => bytes.toString('hex').toUpperCase();

/** The bytes of a LOB as text. `cut`: there are more. */
export const lobText = (bytes: Buffer, type: SqlType, cut = false): string => (infoOf(type).lob === 'text' ? decodeText(bytes, cut) : hex(bytes));

/** The text of a LOB that arrives in parts, which can end inside a character. Without a part, it gives what is left. */
export function lobReader(type: SqlType): (part?: Buffer) => string {
  if (infoOf(type).lob !== 'text') return (part) => (part ? hex(part) : '');
  let rest: Buffer = Buffer.alloc(0);
  return (part) => {
    if (!part) return decodeText(rest);
    const bytes = rest.length ? Buffer.concat([rest, part]) : part;
    const end = wholeCharacters(bytes);
    // a copy: the part belongs to a larger reply
    rest = Buffer.from(bytes.subarray(end));
    return decodeText(bytes.subarray(0, end));
  };
}

/** The most bytes of a LOB whose text is no longer than `length` bytes. */
export const bytesFor = (length: number, type: SqlType): number => (infoOf(type).lob === 'text' ? length : Math.floor(length / 2));

/** The bytes of a LOB that have at least `length` characters of its text, if it has so many: one takes at most three, and the last ones can be cut. */
export const enoughBytes = (length: number): number => (length + 2) * 3;

/** A value that is no LOB as the grid shows it; `null` for `NULL`. */
export function valueText(value: unknown, type: SqlType): string | null {
  if (value === null || value === undefined) return null;
  if (Buffer.isBuffer(value)) return hex(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return plainNumber(infoOf(type).kind === 'real' ? shortReal(value) : String(value));
  const text = typeof value === 'string' ? value : typeof value === 'object' ? JSON.stringify(value) : String(value);
  const { kind } = infoOf(type);
  if (kind === 'decimal' || kind === 'double') return plainNumber(text);
  // the driver writes nine digits, and the type has seven
  return kind === 'timestamp' ? text.replace('T', ' ').replace(/(\.\d{7})\d+$/, '$1') : text;
}

// ---- text as values ------------------------------------------------------------------------------------------------

export type Typed = { readonly value: unknown } | { readonly problem: string };

const DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;

/** The calendar has the day of `text`, which has the form of a date. */
const isDay = (text: string): boolean => {
  const [year, month, day] = text.split('-').map(Number);
  // the year 0 of every 400 years has the same days, and Date reads 0 to 99 as 19xx
  return year > 0 && day <= new Date(Date.UTC(2000 + (year % 400), month, 0)).getUTCDate();
};

const noDay = (date: string): Typed => ({ problem: `There is no day ${date}.` });

/** What the user typed for a parameter, as the driver takes it. `null` stands for `NULL`. */
export function typedValue(typed: string | null, type: SqlType): Typed {
  if (typed === null) return { value: null };
  const { kind, range, lob } = infoOf(type);
  const name = typeName(type);
  const text = typed.trim();
  switch (kind) {
    case 'integer': {
      if (!/^[+-]?\d+$/.test(text)) return { problem: `Enter a whole number for ${name}.` };
      const number = BigInt(text.replace('+', ''));
      return range && (number < range[0] || number > range[1]) ? { problem: `${name} goes from ${range[0]} to ${range[1]}.` } : { value: String(number) };
    }
    case 'decimal':
    case 'real':
    case 'double':
      return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? { value: text } : { problem: `Enter a number for ${name}, with a point for the decimals.` };
    case 'boolean':
      return /^(?:true|false|1|0)$/i.test(text) ? { value: String(/^(?:true|1)$/i.test(text)) } : { problem: 'Enter true or false.' };
    case 'date':
      if (!DATE.test(text)) return { problem: 'Enter a date as YYYY-MM-DD.' };
      return isDay(text) ? { value: text } : noDay(text);
    case 'time':
      return TIME.test(text) ? { value: text } : { problem: 'Enter a time as HH:MM:SS.' };
    case 'timestamp': {
      const [date, time = '00:00:00', ...others] = text.split(/[T ]/);
      const [seconds, fraction] = time.split('.');
      const fits = !others.length && DATE.test(date) && TIME.test(seconds) && (fraction === undefined || (name === 'TIMESTAMP' && /^\d{1,7}$/.test(fraction)));
      if (fits) return isDay(date) ? { value: `${date} ${time}` } : noDay(date);
      return { problem: `Enter the time as YYYY-MM-DD HH:MM:SS${name === 'TIMESTAMP' ? ', with up to 7 digits after a point' : ''}.` };
    }
    case 'binary':
      return /^(?:[\da-f]{2})*$/i.test(text) ? { value: Buffer.from(text, 'hex') } : { problem: `Enter pairs of hexadecimal digits for ${name}.` };
    default:
      // the driver would write the text of a CLOB as ASCII
      return { value: lob ? encodeText(typed) : typed };
  }
}

// ---- rows as text --------------------------------------------------------------------------------------------------

/** `text` as a part of a value that is in quotes. */
export const inQuotes = (text: string): string => text.replace(/"/g, '""');
const quoted = (text: string): string => `"${inQuotes(text)}"`;

/**
 * A value of a CSV file. A text that could be read as something else is in quotes: an empty one, and the one that stands
 * for `NULL`.
 */
export const csvValue = (value: string, delimiter: string, nullText = ''): string =>
  value === '' || value === nullText || value.includes(delimiter) || /["\r\n]|^\s|\s$/.test(value) ? quoted(value) : value;

/** Rows for the clipboard, as spreadsheets take them. */
export const tabbed = (rows: readonly (readonly (string | null)[])[]): string =>
  rows.map((row) => row.map((value) => (value === null ? '' : /["\t\r\n]/.test(value) ? quoted(value) : value)).join('\t')).join('\n');

/** Rows for the clipboard as a Markdown table, with the names of the columns above them. */
export function markdownTable(columns: readonly SqlColumn[], rows: readonly (readonly (string | null)[])[]): string {
  const cell = (text: string): string => text.replace(/[\\|<&`*[\]~]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\$&').replace(/\r\n|\r|\n/g, '<br>');
  const line = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
  return [line(columns.map(({ name }) => cell(name))), line(columns.map(({ type }) => (isNumeric(type) ? '---:' : ':---'))), ...rows.map((row) => line(row.map((value) => (value === null ? 'NULL' : cell(value)))))].join('\n');
}
