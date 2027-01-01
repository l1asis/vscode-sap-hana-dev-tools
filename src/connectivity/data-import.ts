/** Checks the rows of a CSV file against the columns of a table, and sends them in one transaction (`docs/specs/connectivity/data-import.md` §3, §4). Pure, no `vscode` import. */
import * as fs from 'node:fs';
import { sqlName } from '../sql/statement-generator';
import { catalogName } from './catalog';
import type { ImportColumn, ImportTable } from './catalog-objects';
import { isBlank, readRows, type CsvForm, type CsvRow } from './csv-file';
import { BatchError, SqlError, type LastingSession, type SqlBatch, type SqlType } from './sql';
import { unlessStopped } from './sql-run';
import { kindOf, typedValue, typeNamed } from './sql-values';

/** Adds all rows, or replaces those with the same key. */
export type ImportMode = 'insert' | 'upsert';

export interface ImportOptions extends CsvForm {
  /** The first row has the names of the columns. */
  readonly header: boolean;
  readonly mode: ImportMode;
}

/** For each column of the table, the place of its values in the file; `null` leaves it out. */
export type Matches = readonly (number | null)[];

/** A column that the database refuses to leave empty. */
export const isNeeded = ({ notNull, hasDefault }: ImportColumn): boolean => notNull && !hasDefault;

// ---- match (§3.1) --------------------------------------------------------------------------------------------------------

/** `Order ID`, `order_id` and `OrderId` are the same. */
const loose = (name: string): string => name.toUpperCase().replace(/[\s_-]+/g, '');

/** The columns with the same name, or without a header those in the same place. */
export function matchColumns(columns: readonly ImportColumn[], names: readonly (string | null)[], header: boolean): (number | null)[] {
  if (!header) return columns.map((_, i) => (i < names.length ? i : null));
  const found = columns.map(({ name }) => names.indexOf(name));
  const taken = new Set(found);
  return found.map((exact, i) => {
    if (exact >= 0) return exact;
    const near = names.findIndex((name, at) => name !== null && !taken.has(at) && loose(name) === loose(columns[i].name));
    taken.add(near);
    return near < 0 ? null : near;
  });
}

/** The first row has the name of a column, or a text where the second one has a value that fits. A number or date that fits makes it a row of data. */
export function hasHeader([first, second]: readonly CsvRow[], columns: readonly ImportColumn[]): boolean {
  if (!first) return true;
  if (matchColumns(columns, first.values, true).some((at) => at !== null)) return true;
  const fits = (row: CsvRow, i: number): boolean => !('problem' in fitted(row.values[i], columns[i]));
  const both = second === undefined ? [] : columns.slice(0, Math.min(first.values.length, second.values.length));
  if (both.some((column, i) => first.values[i] && !isText(column) && fits(first, i))) return false;
  return both.some((_, i) => !fits(first, i) && fits(second, i));
}

// ---- values (§3.2) -------------------------------------------------------------------------------------------------------

/** `cut`: the database drops digits of it. */
export type Fitted = { readonly value: unknown; readonly cut?: true } | { readonly problem: string };

/** The digits that a `DECIMAL` without a scale keeps. */
const MOST_DIGITS = { DECIMAL: 34, SMALLDECIMAL: 16 } as const;

/** Whether the digits of `text` fit a `DECIMAL`. The database cuts those behind the scale without a word. */
function decimalFit(text: string, { name, type }: Pick<ImportColumn, 'name' | 'type'>, { length, fraction }: SqlType): 'fits' | 'cut' | 'large' {
  const [, whole, digits = '', exponent = '0'] = /^[+-]?(\d*)\.?(\d*)(?:e([+-]?\d+))?$/i.exec(text.trim()) ?? [];
  const all = `${whole}${digits}`;
  const first = all.search(/[1-9]/);
  if (first < 0) return 'fits';
  const significant = all.slice(first).replace(/0+$/, '').length;
  /** The digits before the point. */
  const before = whole.length + Number(exponent) - first;
  if (type in MOST_DIGITS) return significant > MOST_DIGITS[type as keyof typeof MOST_DIGITS] ? 'cut' : 'fits';
  if (before > length - fraction) return 'large';
  return significant - before > fraction ? 'cut' : 'fits';
}

const sqlTypeOf = ({ type }: ImportColumn): SqlType => typeNamed(type === 'SMALLDECIMAL' ? 'DECIMAL' : type);
const isText = (column: ImportColumn): boolean => kindOf(sqlTypeOf(column)) === 'text';

/** A value of the file as the driver takes it. */
export function fitted(text: string | null | undefined, column: ImportColumn): Fitted {
  const { type, notNull } = column;
  const sql = sqlTypeOf(column);
  const kind = kindOf(sql);
  // programs that put quotes around everything have them around a missing number too
  const isMissing = text === null || text === undefined || (text === '' && kind !== 'text' && kind !== 'binary');
  if (isMissing) return notNull ? { problem: 'The column takes no NULL.' } : { value: null };
  const typed = typedValue(text, sql);
  if ('problem' in typed) return typed;
  const isSized = /^\w+\(\d+\)$/.test(type);
  const size = Buffer.isBuffer(typed.value) ? typed.value.length : text.length;
  if (isSized && size > sql.length) return { problem: `${type} is too short for ${size.toLocaleString('en-US')} ${kind === 'binary' ? 'bytes' : 'characters'}.` };
  if (kind === 'decimal') {
    const fit = decimalFit(text, column, sql);
    if (fit === 'large') return { problem: `The number is too large for ${type}.` };
    if (fit === 'cut') return { value: typed.value, cut: true };
  }
  if ((kind === 'real' && !Number.isFinite(Math.fround(Number(text)))) || (kind === 'double' && !Number.isFinite(Number(text)))) return { problem: `The number is too large for ${type}.` };
  return typed;
}

// ---- rows ----------------------------------------------------------------------------------------------------------------

/** What an import does. */
export interface ImportPlan {
  readonly file: string;
  readonly options: ImportOptions;
  readonly table: ImportTable;
  readonly matches: Matches;
  /** The number of values in a row. */
  readonly width: number;
}

export interface ImportProblem {
  readonly line: number;
  /** Missing when the whole row is wrong. */
  readonly column?: string;
  readonly value?: string;
  readonly problem: string;
}

/** A row of the file, as the statement takes it. */
interface PlannedRow {
  readonly line: number;
  readonly values: readonly unknown[];
  readonly problems: readonly ImportProblem[];
  /** The values that lose digits. */
  readonly cuts: readonly ImportProblem[];
  /** About the characters in it. */
  readonly size: number;
}

/** What a value takes besides its characters, so that many empty ones make a batch full as well. */
const VALUE_SIZE = 8;

/** The longest beginning of a value that a message shows. */
const SHOWN = 100;
const shown = (text: string): string => (text.length > SHOWN ? `${text.slice(0, SHOWN)}\u2026` : text);

/** The columns that get values. */
const filled = ({ table, matches }: Pick<ImportPlan, 'table' | 'matches'>): { readonly column: ImportColumn; readonly at: number }[] =>
  table.columns.flatMap((column, i) => {
    const at = matches[i];
    return at === null || at === undefined ? [] : [{ column, at }];
  });

async function* plannedRows(plan: ImportPlan, signal?: AbortSignal, read?: (bytes: number) => void): AsyncGenerator<readonly PlannedRow[]> {
  const columns = filled(plan);
  const { width } = plan;
  let isHeader = plan.options.header;
  for await (const rows of readRows(plan.file, plan.options, signal, read)) {
    const planned: PlannedRow[] = [];
    for (const row of rows) {
      const { line, values } = row;
      if (isBlank(row) && width !== 1) continue;
      if (isHeader) {
        isHeader = false;
        continue;
      }
      const whole = row.problem ?? (values.length === width ? undefined : `The row has ${values.length} ${values.length === 1 ? 'value' : 'values'} instead of ${width}.`);
      if (whole) {
        planned.push({ line, values: [], problems: [{ line, problem: whole }], cuts: [], size: 0 });
        continue;
      }
      const [problems, cuts, sent]: [ImportProblem[], ImportProblem[], unknown[]] = [[], [], []];
      let size = 0;
      for (const { column, at } of columns) {
        const text = values[at];
        const fit = fitted(text, column);
        const found = (problem: string): ImportProblem => ({ line, column: column.name, ...(text === null ? {} : { value: shown(text) }), problem });
        size += (text?.length ?? 0) + VALUE_SIZE;
        if ('problem' in fit) problems.push(found(fit.problem));
        else {
          sent.push(fit.value);
          if (fit.cut) cuts.push(found(`${column.type} keeps fewer digits.`));
        }
      }
      planned.push({ line, values: sent, problems, cuts, size });
    }
    yield planned;
  }
}

// ---- check (§3.3) ----------------------------------------------------------------------------------------------------------

/** The most problems that the form lists. */
const MOST_PROBLEMS = 100;

/** Tells whether a file changed since. */
export interface FileStamp {
  readonly size: number;
  readonly changed: number;
}
export const stampOf = async (file: string): Promise<FileStamp> => {
  const { size, mtimeMs } = await fs.promises.stat(file);
  return { size, changed: mtimeMs };
};

export interface ImportCheck {
  readonly rows: number;
  /** The first ones. */
  readonly problems: readonly ImportProblem[];
  readonly problemCount: number;
  /** The number of values that lose digits, and the first of them. */
  readonly cutCount: number;
  readonly firstCut?: ImportProblem;
  /** The file that was checked. */
  readonly stamp: FileStamp;
}

/** The most parameters of a statement. The database needs a long time before it refuses more. */
const MOST_COLUMNS = 32_767;

/** What keeps the import from starting, apart from the rows. */
export function planProblem({ table, matches, options }: Pick<ImportPlan, 'table' | 'matches' | 'options'>): string | undefined {
  const listed = (columns: readonly ImportColumn[]): string => columns.map(({ name }) => name).join(', ');
  const left = table.columns.filter((_, i) => (matches[i] ?? null) === null);
  if (left.length === table.columns.length) return 'Choose the values for at least one column.';
  const needed = left.filter(isNeeded);
  if (needed.length) return `${needed.length === 1 ? 'This column needs' : 'These columns need'} a value: ${listed(needed)}.`;
  const count = table.columns.length - left.length;
  if (count > MOST_COLUMNS) return `An import can fill at most ${MOST_COLUMNS.toLocaleString('en-US')} columns, and this one would fill ${count.toLocaleString('en-US')}. Remove columns from the file, or leave them out.`;
  if (options.mode === 'insert') return undefined;
  if (!table.columns.some(({ key }) => key)) return 'The table has no primary key that tells which rows to replace.';
  const keys = left.filter(({ key }) => key);
  return keys.length ? `To replace rows, the file needs the whole primary key. Missing: ${listed(keys)}.` : undefined;
}

/** Reads the whole file, and sends nothing. `undefined` as soon as it is stopped. */
export async function checkFile(plan: ImportPlan, signal: AbortSignal, progress: (rows: number, bytes: number) => void = () => undefined): Promise<ImportCheck | undefined> {
  const stamp = await stampOf(plan.file);
  const problems: ImportProblem[] = [];
  let [rows, problemCount, cutCount, bytes] = [0, 0, 0, 0];
  let firstCut: ImportProblem | undefined;
  try {
    for await (const group of plannedRows(plan, signal, (read) => (bytes = read))) {
      for (const row of group) {
        rows++;
        problemCount += row.problems.length;
        cutCount += row.cuts.length;
        firstCut ??= row.cuts[0];
        for (const problem of row.problems) if (problems.length < MOST_PROBLEMS) problems.push(problem);
      }
      if (signal.aborted) return undefined;
      progress(rows, bytes);
    }
  } catch (error) {
    if (signal.aborted) return undefined;
    throw error;
  }
  return { rows, problems, problemCount, cutCount, ...(firstCut ? { firstCut } : {}), stamp };
}

// ---- transaction (§4) --------------------------------------------------------------------------------------------------------

/** The most rows and characters of one batch. */
const BATCH_ROWS = 5000;
const BATCH_LENGTH = 4_000_000;
/** The driver sends large values in many small requests, so that the next number of rows would take too long. */
const BATCH_LOB_LENGTH = 500_000;

/** The statement for one row. */
export function importSql(plan: Pick<ImportPlan, 'table' | 'matches' | 'options'>): string {
  const names = filled(plan).map(({ column }) => sqlName(column.name));
  const isUpsert = plan.options.mode === 'upsert';
  return `${isUpsert ? 'UPSERT' : 'INSERT INTO'} ${catalogName(plan.table.object)} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})${isUpsert ? ' WITH PRIMARY KEY' : ''}`;
}

const isLarge = ({ type }: ImportColumn): boolean => /^(?:N?CLOB|BLOB|TEXT)$/.test(type);

/** How long a stopped import waits for the answer to its commit, in milliseconds. */
const COMMIT_MS = 5000;

const NO_PRIVILEGE = 258;
const NOT_UNIQUE = 301;
const LOCKED = 131;
const DEADLOCK = 133;
/** Errors that no row causes: no memory, a transaction that the database ended, and locks. Another try would wait for a lock again. */
const NOT_BY_ROWS: ReadonlySet<number> = new Set([4, 129, LOCKED, 132, DEADLOCK, 138, 139, 146]);

/** What else a message about an error says. */
function helpFor(code: number, mode: ImportMode): string {
  switch (code) {
    case NOT_UNIQUE:
      return mode === 'insert' ? ' A row with the same key, or with the same values in a unique index, is in the table or earlier in the file.' : ' Another row has the same values in a unique index.';
    case LOCKED:
      return ' Another session has changed these rows or locked the table, and did not end its transaction in time.';
    case DEADLOCK:
      return ' Another session changes the same rows. Import the file again once it is done.';
    default:
      return '';
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Why the database refused the rows of `lines`. */
function refusal(error: unknown, lines: readonly number[], { table: { object }, options: { mode } }: ImportPlan): string {
  if (!(error instanceof SqlError)) return messageOf(error);
  if (error.code === NO_PRIVILEGE) return `The user needs the ${mode === 'upsert' ? 'INSERT and UPDATE privileges' : 'INSERT privilege'} on ${catalogName(object)}.`;
  const rows = error instanceof BatchError ? error.rows?.map((i) => lines[i]) : undefined;
  const named = (all: readonly number[]): string => (all.length === 1 ? `Line ${all[0]}` : `Lines ${all.slice(0, 5).join(', ')}${all.length > 5 ? ` and ${(all.length - 5).toLocaleString('en-US')} more` : ''}`);
  const where = rows?.length ? `${named(rows)}: ` : lines.length ? `In lines ${lines[0]} to ${lines[lines.length - 1]}: ` : '';
  return `${where}${error.message} (${error.code}).${helpFor(error.code, mode)}`;
}

/** The session of an import. */
export type ImportSession = Pick<LastingSession, 'prepare' | 'query' | 'setAutoCommit'>;

/**
 * Finds the row of a refused batch by halves, because the database names rows only for some errors. Nothing of it stays.
 * `undefined` when a part fails in another way, or when no row fails alone.
 */
async function refusedRow(session: ImportSession, batch: SqlBatch, rows: readonly (readonly unknown[])[], code: number, signal: AbortSignal): Promise<readonly number[] | undefined> {
  const failureOf = async (from: number, to: number): Promise<unknown> => {
    const failure = await unlessStopped(batch.run(rows.slice(from, to)), signal).then(() => undefined, (error: unknown) => error);
    if (!signal.aborted) await session.query('ROLLBACK').catch(() => undefined);
    return failure;
  };
  let [from, to] = [0, rows.length];
  while (!signal.aborted) {
    const middle = Math.ceil((from + to) / 2);
    const failure = await failureOf(from, middle);
    if (failure && !(failure instanceof BatchError && failure.code === code)) return undefined;
    if (to - from === 1) return failure ? [from] : undefined;
    if (failure) to = middle;
    else from = middle;
  }
  return undefined;
}

/** Commits. Once it is stopped, it waits only a little longer for the answer: a network that is gone may never give one. */
async function commit(session: ImportSession, signal: AbortSignal, patience: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = (): void => undefined;
  const late = new Promise<never>((_, reject) => (wait = () => (timer = setTimeout(() => reject(new Error('the database does not answer')), patience))));
  if (signal.aborted) wait();
  else signal.addEventListener('abort', wait, { once: true });
  try {
    await Promise.race([session.query('COMMIT'), late]);
  } finally {
    signal.removeEventListener('abort', wait);
    clearTimeout(timer);
  }
}

/**
 * Sends all rows in one transaction. Gives `false` when it is stopped: the caller closes the session, and the database
 * takes back what arrived. A failure takes it back before it is reported.
 */
export async function sendRows(session: ImportSession, plan: ImportPlan, { rows: expected, stamp }: Pick<ImportCheck, 'rows' | 'stamp'>, signal: AbortSignal, progress: (rows: number) => void = () => undefined, patience = COMMIT_MS): Promise<boolean> {
  const most = filled(plan).some(({ column }) => isLarge(column)) ? BATCH_LOB_LENGTH : BATCH_LENGTH;
  let batch: SqlBatch | undefined;
  let [waiting, size, sent]: [PlannedRow[], number, number] = [[], 0, 0];
  const changed = (): Error => new Error('The file changed since it was checked.');
  const send = async (): Promise<void> => {
    if (!waiting.length || signal.aborted) return;
    await unlessStopped(batch!.run(waiting.map(({ values }) => values)), signal);
    if (signal.aborted) return;
    sent += waiting.length;
    [waiting, size] = [[], 0];
    progress(sent);
  };
  try {
    session.setAutoCommit(false);
    batch = await unlessStopped(session.prepare(importSql(plan)), signal);
    for await (const group of plannedRows(plan, signal)) {
      for (const row of group) {
        if (row.problems.length) throw changed();
        waiting.push(row);
        size += row.size;
        if (waiting.length >= BATCH_ROWS || size >= most) await send();
        if (signal.aborted) return false;
      }
    }
    await send();
    if (signal.aborted) return false;
    const now = await stampOf(plan.file);
    if (sent !== expected || now.size !== stamp.size || now.changed !== stamp.changed) throw changed();
    if (signal.aborted) return false;
  } catch (error) {
    if (signal.aborted) return false;
    // a session that is lost is taken back by the database
    await session.query('ROLLBACK').catch(() => undefined);
    let reason = error;
    if (error instanceof BatchError && !error.rows && !NOT_BY_ROWS.has(error.code)) {
      const rows = await refusedRow(session, batch!, waiting.map(({ values }) => values), error.code, signal);
      if (signal.aborted) return false;
      reason = new BatchError(error.code, error.message, rows);
    }
    throw new Error(`${refusal(reason, waiting.map(({ line }) => line), plan).replace(/\.?$/, '.')} Nothing was imported.`, { cause: error });
  } finally {
    if (!signal.aborted) batch?.close();
  }
  // from here on, nobody can stop it: the answer tells whether the rows are there
  try {
    await commit(session, signal, patience);
  } catch (error) {
    if (error instanceof SqlError) throw new Error(`${refusal(error, [], plan)} Nothing was imported.`, { cause: error });
    throw new Error(`The connection was lost during the commit: ${messageOf(error)}. Look into the table to see whether the rows are there.`, { cause: error });
  }
  return true;
}
