/** How far an export is, and whether the rest fits on the disk (`docs/specs/connectivity/data-export.md` §3.1). Pure, no `vscode` import. */
import type { SqlConnection } from './sql';
import { unlessStopped } from './sql-run';

/** From this size on, the rows of a file say enough about those to come. */
export const LARGE_FILE = 64 * 1024 * 1024;
/** Fewer rows say nothing about the size of the others, however large they are. */
const ENOUGH_ROWS = 1000;
/** The milliseconds after which an export counts its rows, and the most that the count may take. */
export const COUNT_AFTER = 5000;
const COUNT_LIMIT = 60_000;
/** The speed is that of the last one or two of these times. */
const PERIOD = 30_000;

const MINUTE = 60_000;

export const gigabytes = (bytes: number): string => `${(bytes / 1e9).toLocaleString('en-US', { maximumSignificantDigits: 2 })} GB`;

function timeLeft(ms: number): string {
  if (ms < MINUTE) return 'less than a minute left';
  const minutes = Math.ceil(ms / MINUTE);
  if (minutes < 60) return `about ${minutes} min left`;
  const rounded = Math.ceil(minutes / 10) * 10;
  return `about ${Math.floor(rounded / 60).toLocaleString('en-US')} h${rounded % 60 ? ` ${rounded % 60} min` : ''} left`;
}

/** What the notification of an export shows next. */
export interface ProgressStep {
  readonly message: string;
  /** The percentage that is added to the bar. */
  readonly increment?: number;
}

interface Mark {
  readonly at: number;
  readonly rows: number;
}

export class ExportProgress {
  /** The number of rows that the file gets, once it is known. */
  total: number | undefined;
  private rows = 0;
  /** The percentage that the bar shows. */
  private shown = 0;
  /** Two moments with a period between them. The speed is measured from the first one. */
  private marks: readonly [Mark, Mark];
  private nextCheck = LARGE_FILE;

  /** `now`: the time in milliseconds. */
  constructor(private readonly now: () => number = () => performance.now()) {
    const start = { at: now(), rows: 0 };
    this.marks = [start, start];
  }

  /** `rows` are written. */
  step(rows: number): ProgressStep {
    const { total, now } = this;
    this.rows = rows;
    const at = now();
    const [, recent] = this.marks;
    if (at - recent.at >= PERIOD) this.marks = [recent, { at, rows }];
    const text = `${rows.toLocaleString('en-US')} rows`;
    // other sessions can add rows after the count
    if (total === undefined || rows >= total) return { message: text };
    const percent = (rows / total) * 100;
    const increment = percent - this.shown;
    this.shown = percent;
    const [from] = this.marks;
    const left = rows > from.rows ? `, ${timeLeft(((total - rows) * (at - from.at)) / (rows - from.rows))}` : '';
    return { message: `${text} (${Math.floor(percent)}%)${left}`, increment };
  }

  /** Fails when the rest of a file, which has `size` bytes so far, is clearly too large for its disk. `free` gives the space there, if somebody knows it. */
  async checkSpace(size: number, free: () => Promise<number | undefined>): Promise<void> {
    const { total, rows } = this;
    if (size < this.nextCheck || total === undefined || rows < ENOUGH_ROWS || rows >= total) return;
    this.nextCheck = size + LARGE_FILE;
    const space = await free();
    if (space === undefined) return;
    const rest = (size / rows) * (total - rows);
    if (rest > space * (2 - rows / total)) throw new Error(`the rest of the file needs about ${gigabytes(rest)}, and its disk has only ${gigabytes(space)} free. Free some space, or choose another disk.`);
  }
}

/** The number `N` that `sql` gives in a session of its own. `undefined` when it fails, when `signal` stops it, or after `limit` milliseconds. */
export async function countIn(open: () => Promise<SqlConnection | undefined>, sql: string, signal: AbortSignal, limit = COUNT_LIMIT): Promise<number | undefined> {
  if (signal.aborted) return undefined;
  const ended = new AbortController();
  const end = (): void => ended.abort();
  const timer = setTimeout(end, limit);
  signal.addEventListener('abort', end, { once: true });
  const opening = open();
  try {
    const session = await unlessStopped(opening, ended.signal);
    const rows = session && (await unlessStopped(session.query(sql), ended.signal));
    return rows && Number(rows[0].N);
  } catch {
    // the export works without it as well
    return undefined;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', end);
    // also a session whose login is still under way
    void opening.then((session) => session?.close()).catch(() => undefined);
  }
}
