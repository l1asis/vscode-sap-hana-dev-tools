/** A run of statements with its results (`docs/specs/connectivity/run-sql.md` §2, §4). Pure, no `vscode` import. */
import { countsRows, type RunStatement } from './run-statements';
import { isLargeValue, SqlError, type LargeValue, type SqlColumn, type SqlPage, type SqlParameter, type SqlSession } from './sql';
import { csvHeader, csvLine, lobText, tabbed, valueText } from './sql-values';

/** The most rows and values that the grid keeps. */
export const MAX_ROWS = 100_000;
const MAX_VALUES = 2_000_000;
/** The most bytes that are read of one large value. */
const MAX_BYTES = 50 * 1024 * 1024;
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
  /** The rows that an export read and the grid did not keep. */
  dropped: number;
  /** Why the next rows could not be read. */
  problem?: string;
}

export interface CellRange {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

/** What was written or copied, and whether something is missing. */
export interface Written {
  readonly rows: number;
  /** Rows are missing. */
  readonly partial: boolean;
  /** The number of large values of which only the beginning is there. */
  readonly cut: number;
}

export interface RunHost {
  /** Asks the user for the values of the parameters. */
  ask(statement: RunStatement, parameters: readonly SqlParameter[]): Promise<readonly unknown[] | undefined>;
  /** Whether a statement that changes something may run. */
  confirm(statement: RunStatement): Promise<boolean>;
  /** The state of a statement, a result or the session is another one. */
  changed(): void;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class SqlRun {
  readonly reports: readonly StatementReport[];
  readonly results: Result[] = [];
  private readonly sources = new Map<Result, () => Promise<SqlPage>>();
  /** The reading of each result: one page after the other. */
  private readonly reading = new Map<Result, Promise<unknown>>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private isCancelled = false;
  private isRunning = true;
  private isOpen = true;

  constructor(
    private readonly session: SqlSession,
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
      if (state !== 'done') break;
    }
    for (const report of this.reports) if (report.state === 'waiting') report.state = 'skipped';
    this.isRunning = false;
    const isNeeded = this.results.some((result) => result.more || result.rows.some((row) => row.some(isCut)));
    if (isNeeded && !this.isCancelled) this.wait();
    else await this.close();
    this.host.changed();
  }

  /** Runs one statement and gives the state that it ends with. */
  private async run(report: StatementReport, index: number): Promise<StatementState> {
    const { statement } = report;
    const { text, kind, placeholders } = statement;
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
      report.time = performance.now() - start;
      if (execution.affected !== undefined && countsRows(statement)) report.affected = execution.affected;
      const { output, results } = execution;
      const added = [
        ...(output ? [this.add(index, 'Output', output.columns, async () => ({ rows: [output.row], more: false }))] : []),
        ...results.map((set) => this.add(index, undefined, set.columns, () => set.next())),
      ];
      for (const result of added) await this.take(result);
      return this.isCancelled ? 'cancelled' : 'done';
    } catch (error) {
      if (this.isCancelled) return 'cancelled';
      report.error = { message: messageOf(error), ...(error instanceof SqlError ? { code: error.code } : {}) };
      return 'failed';
    }
  }

  private add(statement: number, title: string | undefined, columns: readonly SqlColumn[], next: () => Promise<SqlPage>): Result {
    const number = this.results.filter((result) => result.title !== 'Output').length + 1;
    const result: Result = { id: this.results.length, statement, title: title ?? `Result ${number}`, columns, rows: [], more: true, full: false, dropped: 0 };
    this.results.push(result);
    this.sources.set(result, next);
    return result;
  }

  /** Runs `action` when no other one reads the rows of `result`. */
  private queued<T>(result: Result, action: () => Promise<T>): Promise<T> {
    const next = (this.reading.get(result) ?? Promise.resolve()).then(action);
    this.reading.set(result, next.catch(() => undefined));
    return next;
  }

  /** Reads the next page, and keeps its rows as long as the grid takes them. */
  private async take(result: Result): Promise<Cell[][]> {
    let page: SqlPage;
    try {
      page = await this.sources.get(result)!();
    } catch (error) {
      result.more = false;
      result.problem = this.isCancelled ? 'cancelled' : messageOf(error);
      throw error;
    }
    const rows = page.rows.map((row) => row.map((value, i) => this.cellOf(value, result.columns[i])));
    const room = Math.max(0, Math.min(MAX_ROWS, Math.floor(MAX_VALUES / Math.max(result.columns.length, 1))) - result.rows.length);
    for (const row of rows.slice(0, room)) result.rows.push(row);
    result.dropped += Math.max(0, rows.length - room);
    result.more = page.more;
    result.full = rows.length >= room;
    return rows;
  }

  private cellOf(value: unknown, { type }: SqlColumn): Cell {
    if (!isLargeValue(value)) return valueText(value, type);
    const text = lobText(value.start, type, !value.complete);
    return value.complete ? text : { text, large: value };
  }

  /** Closes the session after a time without a request. */
  private wait(): void {
    clearTimeout(this.timer);
    if (!this.isOpen) return;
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

  /** The whole text of a cell, or its beginning when the session has ended. */
  async whole(cell: Cell, { type }: SqlColumn): Promise<{ readonly text: string | null; readonly complete: boolean }> {
    if (!isCut(cell)) return { text: cell, complete: true };
    if (this.isOpen) {
      if (!this.isRunning) this.wait();
      try {
        const { bytes, complete } = await cell.large.read(MAX_BYTES);
        return { text: lobText(bytes, type, !complete), complete };
      } catch {
        // the session has ended meanwhile
      }
    }
    return { text: cell.text, complete: false };
  }

  /** The texts of `cells`, which are those of `columns`. */
  private async texts(cells: readonly Cell[], columns: readonly SqlColumn[], cut: () => void): Promise<(string | null)[]> {
    const texts: (string | null)[] = [];
    for (const [i, cell] of cells.entries()) {
      const { text, complete } = await this.whole(cell, columns[i]);
      if (!complete) cut();
      texts.push(text);
    }
    return texts;
  }

  /** The cells of `range` for the clipboard. */
  async copy(id: number, { top, bottom, left, right }: CellRange, headers: boolean): Promise<Written & { readonly text: string }> {
    const { rows, columns: all } = this.results[id];
    const columns = all.slice(left, right + 1);
    let cut = 0;
    const lines: (string | null)[][] = headers ? [columns.map(({ name }) => name)] : [];
    for (const row of rows.slice(top, bottom + 1)) lines.push(await this.texts(row.slice(left, right + 1), columns, () => cut++));
    // one value goes as it is, also with a line break in it
    const only = lines.length === 1 && lines[0].length === 1 && !headers ? lines[0][0] ?? '' : undefined;
    return { text: only ?? tabbed(lines), rows: lines.length - (headers ? 1 : 0), partial: false, cut };
  }

  /** Writes all rows as CSV, also those that the grid does not have, until `isStopped`. `progress` gets the number of those that are written. */
  exportCsv(id: number, write: (text: string) => Promise<void>, isStopped: () => boolean = () => false, progress: (rows: number) => void = () => undefined): Promise<Written> {
    const result = this.results[id];
    return this.queued(result, async () => {
      const { columns } = result;
      let [written, cut] = [0, 0];
      const lost = result.dropped;
      const writeRows = async (rows: readonly Cell[][]): Promise<void> => {
        let text = '';
        for (const row of rows) {
          if (isStopped()) break;
          text += csvLine(await this.texts(row, columns, () => cut++)) + CRLF;
          written++;
        }
        if (text) await write(text);
        progress(written);
      };
      await write(`\ufeff${csvHeader(columns)}${CRLF}`);
      for (let at = 0; at < result.rows.length && !isStopped(); at += 1000) await writeRows(result.rows.slice(at, at + 1000));
      while (result.more && this.isOpen && !isStopped()) {
        if (!this.isRunning) this.wait();
        await writeRows(await this.take(result));
      }
      this.host.changed();
      return { rows: written, partial: lost > 0 || result.more || result.problem !== undefined, cut };
    });
  }

  /** Ends the statement that runs. The database rolls it back. */
  async cancel(): Promise<void> {
    if (!this.isRunning) return;
    this.isCancelled = true;
    await this.close();
  }

  async close(): Promise<void> {
    clearTimeout(this.timer);
    if (!this.isOpen) return;
    this.isOpen = false;
    await this.session.close();
  }
}
