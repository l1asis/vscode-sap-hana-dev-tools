/** Rows as an Excel workbook, written as a stream (`docs/specs/connectivity/run-sql.md` §4.4). Pure, no `vscode` import. */
import type { ExportWriter } from './export-formats';
import type { SqlColumn, SqlType } from './sql';
import { kindOf, typeName } from './sql-values';
import { MAX_SIZE, ZipWriter, type Sink } from './zip';

/** What a sheet and a cell can have. */
const MAX_ROWS = 1_048_576;
const MAX_COLUMNS = 16_384;
const MAX_TEXT = 32_767;
const MAX_DIGITS = 15;
const MAX_NUMBER = 9.99999999999999e307;
const MIN_NUMBER = 2.2250738585072014e-308;
/** The most characters of a sheet, so that its size in bytes fits into a ZIP file. */
const MAX_LENGTH = 1_000_000_000;
/** The size of a file from which on its rows are counted. */
const LARGE_FILE = 64 * 1024 * 1024;
/** The most digits after the point that a format of a cell shows. */
const MAX_SCALE = 30;

const DAY_MS = 86_400_000;
/** The day 0 of the calendar, for all days from March 1900 on: Excel has a 29 February 1900 before them. */
const DAY_0 = Date.UTC(1899, 11, 30);
const FIRST_DAY = '1900-03-01';

const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELATIONS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

const ENTITIES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
/** `text` in XML. Excel writes a character that XML does not have as `_x0001_`, so a text that looks like that needs a mark as well. */
const xmlText = (text: string): string =>
  text
    .replace(/_(?=x[\da-f]{4}_)/gi, '_x005F_')
    .replace(/[&<>"]/g, (c) => ENTITIES[c])
    // eslint-disable-next-line no-control-regex
    .replace(/[\0-\x08\x0b-\x1f\ufffe\uffff]/g, (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`);

/** `A` for 0, `AA` for 26. */
function columnName(index: number): string {
  let name = '';
  for (let i = index; i >= 0; i = Math.floor(i / 26) - 1) name = String.fromCharCode(65 + (i % 26)) + name;
  return name;
}

/** The number of a day, or `undefined` for one that Excel does not have. */
const dayOf = (date: string): number | undefined => (/^\d{4}-\d\d-\d\d$/.test(date) && date >= FIRST_DAY ? (Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) - DAY_0) / DAY_MS : undefined);
/** The part of a day, to the millisecond. */
function timeOf(time: string): number | undefined {
  const [, h, m, s, ms = ''] = /^([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d{1,3})\d*)?$/.exec(time) ?? [];
  return h === undefined ? undefined : (((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(ms.padEnd(3, '0'))) / DAY_MS;
}

/** The value of a cell that holds a number or a time, or `undefined` for one that only a text can hold. */
function numberOf(text: string, type: SqlType): number | string | undefined {
  switch (kindOf(type)) {
    case 'integer':
    case 'decimal': {
      const digits = text.replace(/^-?[0.]*|\./g, '').replace(/0+$/, '');
      return digits.length <= MAX_DIGITS && Math.abs(Number(text)) <= MAX_NUMBER ? text : undefined;
    }
    case 'real':
    case 'double': {
      const size = Math.abs(Number(text));
      return size === 0 || (size >= MIN_NUMBER && size <= MAX_NUMBER) ? Number(text) : undefined;
    }
    case 'date':
      return dayOf(text);
    case 'time':
      return timeOf(text);
    case 'timestamp': {
      const [day, time] = [dayOf(text.slice(0, 10)), timeOf(text.slice(11))];
      return day === undefined || time === undefined ? undefined : day + time;
    }
    default:
      return undefined;
  }
}

/** The format of the cells of a column, and its first width in characters. */
function looksOf({ name, type }: SqlColumn): { readonly format?: string; readonly width: number } {
  const looks = (): { readonly format?: string; readonly width: number } => {
    switch (kindOf(type)) {
      case 'integer':
        return { format: '0', width: Math.max(type.length, 10) + 2 };
      case 'decimal':
        return type.fraction <= MAX_SCALE ? { format: type.fraction ? `0.${'0'.repeat(type.fraction)}` : '0', width: Math.min(type.length + 3, 24) } : { width: 16 };
      case 'date':
        return { format: 'yyyy-mm-dd', width: 12 };
      case 'time':
        return { format: 'hh:mm:ss', width: 10 };
      case 'timestamp':
        return typeName(type) === 'SECONDDATE' ? { format: 'yyyy-mm-dd hh:mm:ss', width: 20 } : { format: 'yyyy-mm-dd hh:mm:ss.000', width: 24 };
      case 'text':
        return { width: Math.min(type.length || 40, 40) + 2 };
      default:
        return { width: 16 };
    }
  };
  const { format, width } = looks();
  return { ...(format ? { format } : {}), width: Math.max(width, Math.min(name.length + 2, 40)) };
}

export interface WorkbookLimits {
  readonly rows: number;
  readonly size: number;
  /** The size from which on the rows are counted. */
  readonly large: number;
}

/** Rows as sheets of a workbook. A new sheet starts when the last one is full. */
export class XlsxWriter implements ExportWriter {
  /** One more than fits says that a value is cut. */
  readonly large = MAX_TEXT + 1;
  waiting = 0;
  private readonly zip: ZipWriter;
  /** What waits: the texts of a sheet, and a new sheet before all but the first one of them. */
  private sheets: string[] = [''];
  private readonly names: readonly string[];
  private readonly formats: readonly string[];
  /** For each column, the number of its style. */
  private readonly styles: readonly number[];
  private readonly head: string;
  private sheetCount = 0;
  /** The first sheet is in the file. */
  private isStarted = false;
  private row = 0;
  /** The rows of all sheets, without their headers. */
  private rows = 0;
  /** The number of rows that the file gets, once it was asked for. */
  private total: Promise<number | undefined> | undefined;
  private readonly limits: WorkbookLimits;
  private column = 0;
  /** The characters of the sheet. */
  private length = 0;
  private cut = 0;
  private digits = 0;

  constructor(
    private readonly title: string,
    private readonly columns: readonly SqlColumn[],
    sink: Sink,
    /** Gives the number of rows that the file gets, if somebody knows it. */
    private readonly countRows?: () => Promise<number | undefined>,
    limits: Partial<WorkbookLimits> = {},
  ) {
    this.limits = { rows: MAX_ROWS, size: MAX_SIZE, large: LARGE_FILE, ...limits };
    if (columns.length > MAX_COLUMNS) throw new Error('Excel has at most 16,384 columns. Choose another format.');
    this.zip = new ZipWriter(sink);
    this.names = columns.map((_, i) => columnName(i));
    const looks = columns.map(looksOf);
    this.formats = [...new Set(looks.flatMap(({ format }) => format ?? []))];
    // 0 is a cell without a format, and 1 the header
    this.styles = looks.map(({ format }) => (format ? this.formats.indexOf(format) + 2 : 0));
    const widths = looks.map(({ width }, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join('');
    this.head =
      `${DECLARATION}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
      `${widths ? `<cols>${widths}</cols>` : ''}<sheetData>`;
    this.startSheet();
  }

  private add(text: string): void {
    this.sheets[this.sheets.length - 1] += text;
    this.waiting += text.length;
    this.length += text.length;
  }

  private cell(content: string, attributes = ''): void {
    this.add(`<c r="${this.names[this.column]}${this.row}"${attributes}>${content}</c>`);
  }

  private text(text: string, attributes = ''): void {
    this.cell(`<is><t xml:space="preserve">${xmlText(text)}</t></is>`, `${attributes} t="inlineStr"`);
  }

  private startSheet(): void {
    this.sheetCount++;
    [this.row, this.length] = [1, 0];
    this.add(`${this.head}<row r="1">`);
    for (this.column = 0; this.column < this.columns.length; this.column++) this.text(this.columns[this.column].name.slice(0, MAX_TEXT), ' s="1"');
    this.add('</row>');
  }

  startRow(): void {
    if (this.row === this.limits.rows || this.length > MAX_LENGTH) {
      this.add('</sheetData></worksheet>');
      this.sheets.push('');
      this.startSheet();
    }
    this.row++;
    this.rows++;
    this.column = 0;
    this.add(`<row r="${this.row}">`);
  }

  value(text: string | null): void {
    // the cell of a NULL is missing
    if (text !== null) this.addValue(text);
    this.column++;
  }

  private addValue(text: string): void {
    const { type } = this.columns[this.column];
    const kind = kindOf(type);
    if (kind === 'boolean') return this.cell(`<v>${text === 'TRUE' ? 1 : 0}</v>`, ' t="b"');
    const number = numberOf(text, type);
    if (number !== undefined) return this.cell(`<v>${number}</v>`, this.styles[this.column] ? ` s="${this.styles[this.column]}"` : '');
    if (['integer', 'decimal', 'real', 'double'].includes(kind)) this.digits++;
    if (text.length <= MAX_TEXT) return this.text(text);
    this.cut++;
    // not between the two halves of a character
    this.text(text.slice(0, /[\ud800-\udbff]/.test(text[MAX_TEXT - 1]) ? MAX_TEXT - 1 : MAX_TEXT));
  }

  endRow(): void {
    this.add('</row>');
  }

  async flush(): Promise<void> {
    const { sheets } = this;
    this.sheets = [''];
    this.waiting = 0;
    const first = this.sheetCount - sheets.length + 1;
    for (const [i, text] of sheets.entries()) {
      if (i || !this.isStarted) await this.zip.start(`xl/worksheets/sheet${first + i}.xml`);
      this.isStarted = true;
      if (text) await this.zip.write(text);
    }
    await this.checkSize();
  }

  /** Fails when the file will be too large. The estimate has to be the clearer, the less of the file is there. */
  private async checkSize(): Promise<void> {
    const { size } = this.zip;
    const { size: most, large } = this.limits;
    if (!this.countRows || size < large) return;
    const total = await (this.total ??= this.countRows());
    if (total === undefined) return;
    const expected = (size / this.rows) * total;
    if (expected > most * (2 - size / most)) throw new Error(`a workbook with all ${total.toLocaleString('en-US')} rows would have about ${(expected / 1e9).toLocaleString('en-US', { maximumSignificantDigits: 2 })} GB, and 4 GB is the most for this format. Export them as CSV instead.`);
  }

  async end(): Promise<void> {
    this.add('</sheetData></worksheet>');
    await this.flush();
    for (const [name, text] of Object.entries(this.others())) {
      await this.zip.start(name);
      await this.zip.write(DECLARATION + text);
    }
    await this.zip.end();
  }

  /** The files that belong to the sheets. */
  private others(): Readonly<Record<string, string>> {
    const sheets = Array.from({ length: this.sheetCount }, (_, i) => i + 1);
    const styles = this.formats.map((_, i) => `<xf numFmtId="${164 + i}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`);
    const formats = this.formats.map((format, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xmlText(format)}"/>`);
    const relation = (id: string, type: string, target: string): string => `<Relationship Id="${id}" Type="${RELATIONS}/${type}" Target="${target}"/>`;
    return {
      'xl/styles.xml':
        `<styleSheet xmlns="${MAIN}">${formats.length ? `<numFmts count="${formats.length}">${formats.join('')}</numFmts>` : ''}` +
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        `<cellXfs count="${styles.length + 2}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>${styles.join('')}</cellXfs>` +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
      'xl/workbook.xml':
        `<workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}"><sheets>` +
        `${sheets.map((n) => `<sheet name="${xmlText(n > 1 ? `${this.title} (${n})` : this.title)}" sheetId="${n}" r:id="rId${n}"/>`).join('')}</sheets></workbook>`,
      'xl/_rels/workbook.xml.rels':
        `<Relationships xmlns="${PACKAGE}/relationships">${sheets.map((n) => relation(`rId${n}`, 'worksheet', `worksheets/sheet${n}.xml`)).join('')}` +
        `${relation(`rId${sheets.length + 1}`, 'styles', 'styles.xml')}</Relationships>`,
      '_rels/.rels': `<Relationships xmlns="${PACKAGE}/relationships">${relation('rId1', 'officeDocument', 'xl/workbook.xml')}</Relationships>`,
      '[Content_Types].xml':
        `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/>` +
        `${sheets.map((n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="${TYPE}.worksheet+xml"/>`).join('')}</Types>`,
    };
  }

  notes(): readonly string[] {
    const count = (n: number, one: string, many: string): string => (n === 1 ? `One ${one}` : `${n.toLocaleString('en-US')} ${many}`);
    return [
      ...(this.sheetCount > 1 ? [`The rows are on ${this.sheetCount} sheets, because a sheet of Excel has at most ${MAX_ROWS.toLocaleString('en-US')} rows.`] : []),
      ...(this.cut ? [`${count(this.cut, 'value was', 'values were')} cut after 32,767 characters, the most that a cell of Excel holds.`] : []),
      ...(this.digits ? [`${count(this.digits, 'number is a text', 'numbers are texts')}, because Excel keeps only 15 digits. A sum in Excel leaves texts out.`] : []),
    ];
  }
}
