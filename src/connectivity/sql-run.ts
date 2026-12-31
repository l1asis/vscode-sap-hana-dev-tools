/** A run of statements with its results (`docs/specs/connectivity/run-sql.md` §2, §4). Pure, no `vscode` import. */
import { countsRows, type RunStatement } from './run-statements';
import { isLargeValue, SqlError, type LargeValue, type SqlColumn, type SqlPage, type SqlParameter, type SqlSession } from './sql';
import { bytesFor, csvHeader, csvLine, csvValue, inQuotes, lobReader, lobText, tabbed, valueText } from './sql-values';

/** The most rows, values and characters that the grid keeps. */
export const MAX_ROWS = 100_000;
const MAX_VALUES = 2_000_000;
export const MAX_LENGTH = 50_000_000;
/** What a cell with a large value takes besides its text, in characters. */
const CUT_CELL_LENGTH = 500;
/** The longest text that is read of one large value, in bytes. VS Code opens no file over 50 MB for an extension. */
const MAX_BYTES = 48 * 1024 * 1024;
/** The most characters that go to the clipboard. */
const MAX_COPY = 50_000_000;
/** An export writes about this many characters at once. */
const PART_LENGTH = 1_000_000;
/** An open cursor keeps old versions of rows alive in the database. */
const IDLE_MS = 10 * 60_000;
const CRLF = '\r\n';

export type StatementState = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled' | 'skipped';

export interface StatementReport {
  readonly statement: RunStatement;
  state: StatementState;
  affected?: number;
  /** In milliseconds. */
  time?: number;
  error?: { readonly message: string; readonly code?: number };
}

/** The beginning of a value that has more. */
export interface CutCell {
  readonly text: string;
  readonly large: LargeValue;
}
export type Cell = string | null | CutCell;

export const isCut = (cell: Cell | undefined): cell is CutCell => typeof cell === 'object' && cell !== null;

export interface Result {
  readonly id: number;
  /** The index of its statement. */
  readonly statement: number;
  readonly title: string;
  readonly columns: readonly SqlColumn[];
  /** The rows of the grid. */
  readonly rows: Cell[][];
  /** The database has more rows. */
  more: boolean;
  /** The grid takes no more rows. */
  full: boolean;
  /** Why the next rows could not be read. */
  problem?: string;
}

export interface CellRange {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

/** What an export can no longer get. */
export interface Missing {
  /** Rows are missing. */
  readonly rows: boolean;
  /** The number of large values of which only the beginning is there. */
  readonly values: number;
  /** The end of an output parameter is missing, and another run would not give it. */
  readonly output: boolean;
}

/** The text of a cell, and why it is not all of it: it is too large, the session has ended, or it is an output parameter whose end was not read. */
export interface WholeValue {
  readonly text: string | null;
  readonly missing?: 'size' | 'session' | 'output';
}

/** Where the rows of a result come from. */
interface Source {
  readonly next: () => Promise<SqlPage>;
  /** The database has no more rows. */
  isEnded: boolean;
  /** The rows of the last page that the grid did not take. They wait for an export. */
  rest: readonly Cell[][];
  /** The characters of the rows in the grid. */
  length: number;
  /** An export wrote rows that the grid did not take. */
  isDropped: boolean;
}

/** An export was stopped by the user. */
class Stopped extends Error {}

/** The session of a run. */
export interface RunAccess extends Pick<SqlSession, 'execute'> {
  /** Ends what the run has open: the session, or only its results when the session goes on. */
  close(): Promise<void>;
  /** Ends the statement that runs, and keeps the session. Without it, a cancelled run closes the session. */
  cancel?(): Promise<void>;
}

export interface RunHost {
  /** Asks the user for the values of the parameters. */
  ask(statement: RunStatement, parameters: readonly SqlParameter[]): Promise<readonly unknown[] | undefined>;
  /** Whether a statement that changes something may run. */
  confirm(statement: RunStatement): Promise<boolean>;
  /** The state of a statement, a result or the session is another one. */
  changed(): void;
}

/** What `work` gives, or `undefined` as soon as `signal` stops it. The work itself goes on: nobody can take a request back. */
async function unlessStopped<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T | undefined> {
  if (!signal) return work;
  let stop = (): void => undefined;
  const stopped = new Promise<undefined>((resolve) => (stop = () => resolve(undefined)));
  if (signal.aborted) stop();
  signal.addEventListener('abort', stop, { once: true });
  try {
    return await Promise.race([work, stopped]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class SqlRun {
  readonly reports: readonly StatementReport[];
  readonly results: Result[] = [];
  private readonly sources = new Map<Result, Source>();
  /** The reading of each result: one page after the other. */
  private readonly reading = new Map<Result, Promise<unknown>>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The exports that are under way. */
  private exports = 0;
  private isCancelled = false;
  private isRunning = true;
  private isOpen = true;

  constructor(
    private readonly session: RunAccess,
    statements: readonly RunStatement[],
    private readonly host: RunHost,
    private readonly idle = IDLE_MS,
  ) {
    this.reports = statements.map((statement) => ({ statement, state: 'waiting' }));
  }

  get running(): boolean {
    return this.isRunning;
  }

  get cancelled(): boolean {
    return this.isCancelled;
  }

  /** The session can still give rows and values. */
  get open(): boolean {
    return this.isOpen;
  }

  /** Runs the statements until the first that does not end well. */
  async start(): Promise<void> {
    for (const [i, report] of this.reports.entries()) {
      report.state = 'running';
      this.host.changed();
      const state = await this.run(report, i);
      report.state = state;
      if (state !== 'done' || this.isCancelled) break;
    }
    for (const report of this.reports) if (report.state === 'waiting') report.state = 'skipped';
    this.isRunning = false;
    const isNeeded = this.results.some((result) => !this.sources.get(result)!.isEnded || this.cutCells(result).length > 0);
    if (isNeeded && !this.isCancelled) this.wait();
    else await this.close();
    this.host.changed();
  }

  /** Runs one statement and gives the state that it ends with. */
  private async run(report: StatementReport, index: number): Promise<StatementState> {
    const { statement } = report;
    const { text, kind, verb, placeholders } = statement;
    const left = (): StatementState => (this.isCancelled ? 'cancelled' : 'skipped');
    const isAllowed = async (): Promise<boolean> => (kind !== 'change' || (await this.host.confirm(statement))) && !this.isCancelled;
    let start = performance.now();
    const bind = async (parameters: readonly SqlParameter[]): Promise<readonly unknown[] | undefined> => {
      const values = parameters.length ? await this.host.ask(statement, parameters) : [];
      if (!values || this.isCancelled || !(await isAllowed())) return undefined;
      start = performance.now();
      return values;
    };
    try {
      if (!placeholders.length) {
        if (!(await isAllowed())) return left();
        start = performance.now();
      }
      const execution = await this.session.execute(text, placeholders.length ? bind : undefined);
      if (!execution) return left();
      // nothing says whether a block has done all of its work, and nobody waits for the rows of a query any more
      if (this.isCancelled && (kind === 'read' || verb === 'DO' || verb === 'CALL')) return 'cancelled';
      report.time = performance.now() - start;
      if (execution.affected !== undefined && countsRows(statement)) report.affected = execution.affected;
      const { output, results } = execution;
      const added = [
        ...(output ? [this.add(index, 'Output', output.columns, async () => ({ rows: [output.row], more: false }))] : []),
        ...results.map((set) => this.add(index, undefined, set.columns, () => set.next())),
      ];
      for (const result of added) await this.take(result);
      return this.isCancelled && added.length ? 'cancelled' : 'done';
    } catch (error) {
      if (this.isCancelled) return 'cancelled';
      report.error = { message: messageOf(error), ...(error instanceof SqlError ? { code: error.code } : {}) };
      return 'failed';
    }
  }

  private add(statement: number, title: string | undefined, columns: readonly SqlColumn[], next: () => Promise<SqlPage>): Result {
    const number = this.results.filter((result) => result.title !== 'Output').length + 1;
    const result: Result = { id: this.results.length, statement, title: title ?? `Result ${number}`, columns, rows: [], more: true, full: false };
    this.results.push(result);
    this.sources.set(result, { next, isEnded: false, rest: [], length: 0, isDropped: false });
    return result;
  }

  /** The large values among the rows that were read and are still there. */
  private cutCells(result: Result): CutCell[] {
    return [result.rows, this.sources.get(result)!.rest].flatMap((rows) => rows.flatMap((row) => row.filter(isCut)));
  }

  /** Runs `action` when no other one reads the rows of `result`. */
  private queued<T>(result: Result, action: () => Promise<T>): Promise<T> {
    const next = (this.reading.get(result) ?? Promise.resolve()).then(action);
    this.reading.set(result, next.catch(() => undefined));
    return next;
  }

  /** Reads the next page. The grid gets the rows that it still takes, and the others wait for an export. */
  private async take(result: Result): Promise<void> {
    const source = this.sources.get(result)!;
    let page: SqlPage;
    try {
      page = await source.next();
    } catch (error) {
      result.more = false;
      result.problem = this.isCancelled ? 'cancelled' : messageOf(error);
      throw error;
    }
    source.isEnded = !page.more;
    const rows = page.rows.map((row) => row.map((value, i) => this.cellOf(value, result.columns[i])));
    const most = Math.min(MAX_ROWS, Math.floor(MAX_VALUES / Math.max(result.columns.length, 1)));
    const hasRoom = (): boolean => result.rows.length < most && source.length < MAX_LENGTH;
    let kept = 0;
    for (; !result.full && kept < rows.length && hasRoom(); kept++) {
      result.rows.push(rows[kept]);
      for (const cell of rows[kept]) source.length += isCut(cell) ? cell.text.length + cell.large.start.length + CUT_CELL_LENGTH : cell?.length ?? 0;
    }
    source.rest = rows.slice(kept);
    result.full = source.rest.length > 0 || !hasRoom();
    result.more = page.more || source.rest.length > 0;
  }

  private cellOf(value: unknown, { type }: SqlColumn): Cell {
    if (!isLargeValue(value)) return valueText(value, type);
    const text = lobText(value.start, type, !value.complete);
    return value.complete ? text : { text, large: value };
  }

  /** Closes the session after a time without a request. */
  private wait(): void {
    clearTimeout(this.timer);
    if (!this.isOpen || this.isRunning || this.exports) return;
    this.timer = setTimeout(() => void this.close().then(() => this.host.changed()), this.idle);
    this.timer.unref?.();
  }

  /** Reads the next rows for the grid. */
  async loadMore(id: number): Promise<void> {
    const result = this.results[id];
    if (!result) return;
    await this.queued(result, async () => {
      if (!result.more || result.full || !this.isOpen) return;
      this.wait();
      // the result has the reason
      await this.take(result).catch(() => undefined);
    });
    this.host.changed();
  }

  /** The whole text of a cell, or its beginning when it is too large or the session has ended. */
  async whole(cell: Cell, { type }: SqlColumn): Promise<WholeValue> {
    if (!isCut(cell)) return { text: cell };
    if (this.isOpen) {
      this.wait();
      try {
        const { bytes, complete } = await cell.large.read(bytesFor(MAX_BYTES, type));
        return { text: lobText(bytes, type, !complete), ...(complete ? {} : { missing: cell.large.isShort ? 'output' : 'size' }) };
      } catch {
        // the session has ended meanwhile
      }
    }
    return { text: cell.text, missing: 'session' };
  }

  /**
   * The cells of `range` for the clipboard, and the number of large values of which only the beginning is there.
   * `undefined` as soon as it is stopped.
   */
  async copy(id: number, { top, bottom, left, right }: CellRange, headers: boolean, signal?: AbortSignal): Promise<{ readonly text: string; readonly cut: number } | undefined> {
    const { rows, columns: all } = this.results[id];
    const columns = all.slice(left, right + 1);
    let [cut, length] = [0, 0];
    const lines: (string | null)[][] = headers ? [columns.map(({ name }) => name)] : [];
    for (const row of rows.slice(top, bottom + 1)) {
      const line: (string | null)[] = [];
      for (const [i, cell] of row.slice(left, right + 1).entries()) {
        const whole = isCut(cell) ? await unlessStopped(this.whole(cell, columns[i]), signal) : { text: cell };
        if (!whole || signal?.aborted) return undefined;
        const { text, missing }: WholeValue = whole;
        length += (text?.length ?? 0) + 1;
        if ((missing && missing !== 'session') || length > MAX_COPY) throw new Error('the cells are too large for the clipboard. Export the result instead.');
        if (missing) cut++;
        line.push(text);
      }
      lines.push(line);
    }
    // one value goes as it is, also with a line break in it
    const only = lines.length === 1 && lines[0].length === 1 && !headers ? lines[0][0] ?? '' : undefined;
    return { text: only ?? tabbed(lines), cut };
  }

  /** What an export of the result would lack. */
  missing(id: number): Missing {
    const result = this.results[id];
    const { isEnded, isDropped } = this.sources.get(result)!;
    const cut = this.cutCells(result);
    return { rows: isDropped || result.problem !== undefined || (!isEnded && !this.isOpen), values: this.isOpen ? 0 : cut.length, output: this.isOpen && cut.some(({ large }) => large.isShort) };
  }

  /**
   * Writes all rows as CSV, also those that the grid does not have, and gives their number, or `undefined` as soon as
   * it is stopped, also when the database does not answer. `write` is not called after that. `progress` gets the number of
   * the rows that are written. Only what is `accepted` can be missing: the export fails when more is lost, before it starts
   * or meanwhile.
   */
  exportCsv(id: number, write: (text: string) => Promise<void>, signal?: AbortSignal, progress: (rows: number) => void = () => undefined, accepted: Missing = this.missing(id)): Promise<number | undefined> {
    const result = this.results[id];
    const source = this.sources.get(result)!;
    const { columns } = result;
    const isStopped = (): boolean => signal?.aborted === true;
    let isWhole = true;
    let [text, written] = [`\ufeff${csvHeader(columns)}${CRLF}`, 0];
    const flush = async (): Promise<void> => {
      if (isStopped()) throw new Stopped();
      const part = text;
      text = '';
      if (part) await write(part);
      progress(written);
    };
    const add = async (cell: CutCell, { type }: SqlColumn): Promise<void> => {
      if (!isWhole) {
        text += csvValue(cell.text);
        return;
      }
      const read = lobReader(type);
      text += '"';
      await cell.large.stream(async (part) => {
        text += inQuotes(read(part));
        // also without anything to write: a long value has to stop as well
        if (isStopped() || text.length >= PART_LENGTH) await flush();
      });
      text += `${inQuotes(read())}"`;
    };
    const addRows = async (rows: readonly Cell[][]): Promise<void> => {
      for (const row of rows) {
        if (row.some(isCut)) {
          for (const [i, cell] of row.entries()) {
            if (i) text += ',';
            if (isCut(cell)) await add(cell, columns[i]);
            else text += csvValue(cell);
          }
        } else text += csvLine(row as (string | null)[]);
        text += CRLF;
        written++;
        if (text.length >= PART_LENGTH) await flush();
      }
      if (isStopped()) throw new Stopped();
    };
    const run = async (): Promise<number | undefined> => {
      try {
        // another export of the result can have come first, and the session can have ended
        const missing = this.missing(id);
        if ((missing.rows && !accepted.rows) || missing.values > accepted.values || (missing.output && !accepted.output)) throw new Error('a part of the result was lost before it started. Export it again to see what is missing.');
        isWhole = this.isOpen;
        // the array grows while the next pages are read
        await addRows(result.rows.slice());
        for (;;) {
          await addRows(source.rest);
          if (source.rest.length) source.isDropped = true;
          source.rest = [];
          result.more = !source.isEnded && result.problem === undefined;
          if (!result.more) break;
          if (!this.isOpen) {
            if (isWhole) throw new Error('the result was closed.');
            break;
          }
          const before = result.rows.length;
          await this.take(result);
          await addRows(result.rows.slice(before));
        }
        await flush();
        return written;
      } catch (error) {
        if (error instanceof Stopped || isStopped()) return undefined;
        throw error;
      }
    };
    this.exports++;
    clearTimeout(this.timer);
    // a page that is still on its way keeps its place in the queue, and its rows stay
    return unlessStopped(this.queued(result, run), signal).finally(() => {
      this.exports--;
      this.wait();
      this.host.changed();
    });
  }

  get exporting(): boolean {
    return this.exports > 0;
  }

  /** Ends the statement that runs. The database rolls it back. */
  async cancel(): Promise<void> {
    if (!this.isRunning) return;
    this.isCancelled = true;
    await (this.session.cancel ? this.session.cancel() : this.close());
  }

  async close(): Promise<void> {
    clearTimeout(this.timer);
    if (!this.isOpen) return;
    this.isOpen = false;
    await this.session.close();
  }
}
