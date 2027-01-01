/** The file of an export: its choice, and how it takes the place of an old one (`docs/specs/connectivity/run-sql.md` §4.2). */
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { exportWriter, FORMATS, isTableName, readOptions, type ExportedResult, type ExportOptions, type ExportWriter, type Format } from './export-formats';
import { COUNT_AFTER, ExportProgress } from './export-progress';
import type { ExportRequest } from './sql-run';
import type { Sink } from './zip';

/** The key of the last options of an export. */
const EXPORT_OPTIONS = 'results.export';

export const lastOptions = (memory: vscode.Memento): ExportOptions => readOptions(memory.get(EXPORT_OPTIONS));
export const keepOptions = (memory: vscode.Memento, options: ExportOptions): Thenable<void> => memory.update(EXPORT_OPTIONS, options);

// ---- choice ------------------------------------------------------------------------------------------------------------

export interface ExportTarget {
  readonly uri: vscode.Uri;
  /** The table of the `INSERT` statements. */
  readonly table?: string;
}

/** What the dialogs start with. */
export interface Suggestion {
  /** The name of the file, without its suffix. */
  readonly fileName: string;
  readonly folder?: vscode.Uri;
  /** The table that the rows come from, as SQL writes it. */
  readonly source?: string;
}

const askTable = (source: string | undefined): Thenable<string | undefined> =>
  vscode.window.showInputBox({
    title: 'SAP HANA: Export as INSERT Statements',
    prompt: 'The table to insert into, as SQL writes it',
    placeHolder: 'MY_TABLE or "MY_SCHEMA"."MyTable"',
    ...(source === undefined ? {} : { value: source }),
    validateInput: (text) => (isTableName(text.trim()) ? undefined : 'Enter the name of a table, such as MY_TABLE or "MY_SCHEMA"."MyTable".'),
  });

/** Asks for the file, and for the table of `INSERT` statements. `undefined` when the user leaves one of them. */
export async function chooseTarget(format: Format, { fileName, folder = vscode.workspace.workspaceFolders?.[0]?.uri, source }: Suggestion): Promise<ExportTarget | undefined> {
  const table = format === 'sql' ? (await askTable(source))?.trim() : undefined;
  if (format === 'sql' && table === undefined) return undefined;
  const uri = await vscode.window.showSaveDialog({
    title: `SAP HANA: Export as ${FORMATS[format]}`,
    filters: { [FORMATS[format]]: [format] },
    ...(folder?.scheme === 'file' ? { defaultUri: vscode.Uri.joinPath(folder, `${fileName}.${format}`) } : {}),
  });
  if (!uri) return undefined;
  if (uri.scheme !== 'file') throw new Error('the file has to be in a folder of this computer or of the remote host.');
  return { uri, ...(table === undefined ? {} : { table }) };
}

// ---- file --------------------------------------------------------------------------------------------------------------

/** Lets `token` stop `controller` as well, and gives its signal. */
export function stopWith(token: vscode.CancellationToken, controller: AbortController): AbortSignal {
  if (token.isCancellationRequested) controller.abort();
  token.onCancellationRequested(() => controller.abort());
  return controller.signal;
}

/** Runs a step that Windows refuses while another program has the file open, or when it is read-only. */
async function replacing(step: () => Promise<void>): Promise<void> {
  try {
    await step();
  } catch (error) {
    const isInUse = ['EBUSY', 'EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '');
    throw isInUse ? new Error('the file cannot be replaced. Close it in other programs, or choose another name.', { cause: error }) : error;
  }
}

/** Fails when `file` could not be replaced at the end, and leaves it as it is. Other systems than Windows replace open files. */
async function checkReplaceable(file: string): Promise<void> {
  if (process.platform !== 'win32' || !fs.existsSync(file)) return;
  await replacing(async () => {
    // each of the two finds locks that the other one misses
    await (await fs.promises.open(file, 'r+')).close();
    await fs.promises.rename(file, file);
  });
}

/** Gives `file` the content that `write` sends, once all of it is there. Until then, and when `write` gives `undefined` or is stopped, the file stays as it was. */
async function replaceFile<T>(file: string, signal: AbortSignal, write: (sink: Sink) => Promise<T | undefined>): Promise<T | undefined> {
  await checkReplaceable(file);
  const part = `${file}.${randomUUID()}.part`;
  const output = await fs.promises.open(part, 'wx');
  let isDone = false;
  try {
    let written: T | undefined;
    try {
      written = await write(async (data) => {
        // the file is closed then
        signal.throwIfAborted();
        await output.appendFile(data);
      });
    } finally {
      await output.close();
    }
    if (written === undefined || signal.aborted) return undefined;
    await replacing(() => fs.promises.rename(part, file));
    isDone = true;
    return written;
  } finally {
    if (!isDone) await fs.promises.rm(part, { force: true });
  }
}

export interface Written {
  readonly rows: number;
  /** How the file differs from the result. */
  readonly notes: readonly string[];
}

/** The rows of an export. */
export interface ExportedRows extends Pick<ExportedResult, 'title' | 'columns'> {
  /** Their number, or what finds it out. Only a long export asks for it. */
  readonly rows?: number | ((signal: AbortSignal) => Promise<number | undefined>);
}

/** Writes the rows with the writer that `begin` starts. Gives their number, or `undefined` when it is stopped. */
export type WriteRows = (begin: (exported: ExportedRows) => ExportWriter, request: Required<Pick<ExportRequest, 'signal' | 'progress'>>) => Promise<number | undefined>;

/** The free bytes on the disk of `file`. Not every file system tells them. */
async function freeSpace(file: string): Promise<number | undefined> {
  try {
    const { blocks, bavail, bsize } = await fs.promises.statfs(path.dirname(file));
    return blocks > 0 ? bavail * bsize : undefined;
  } catch {
    return undefined;
  }
}

/** Writes the file while a notification shows the progress, which can also stop `state`. `undefined` when it is stopped. */
export async function writeTarget({ uri, table }: ExportTarget, options: ExportOptions, title: string, state: AbortController, write: WriteRows): Promise<Written | undefined> {
  try {
    return await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Exporting ${title}\u2026`, cancellable: true }, (progress, token) => {
      const signal = stopWith(token, state);
      return replaceFile(uri.fsPath, signal, async (sink) => {
        let writer: ExportWriter | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let size = 0;
        const counting = new AbortController();
        let steps = new ExportProgress();
        const checked: Sink = async (data) => {
          await sink(data);
          size += Buffer.byteLength(data);
          await steps.checkSpace(size, () => freeSpace(uri.fsPath));
        };
        const begin = ({ title, columns, rows }: ExportedRows): ExportWriter => {
          // the time until the first row says nothing about the others
          steps = new ExportProgress();
          if (typeof rows === 'function') timer = setTimeout(() => void rows(counting.signal).then((count) => (steps.total = count)), COUNT_AFTER);
          else steps.total = rows;
          return (writer = exportWriter(options, { title, columns, table, total: () => steps.total }, checked));
        };
        try {
          const rows = await write(begin, { signal, progress: (count) => progress.report(steps.step(count)) });
          return rows === undefined ? undefined : { rows, notes: writer?.notes() ?? [] };
        } finally {
          clearTimeout(timer);
          counting.abort();
        }
      });
    });
  } catch (error) {
    throw new Error(`the export of ${title} failed, and ${path.basename(uri.fsPath)} was not written: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

/** The most columns that a message names. */
const MOST_NAMED = 10;

/** The first names, and the number of the others. */
export const firstNames = (names: readonly string[]): string => `${names.slice(0, MOST_NAMED).join(', ')}${names.length > MOST_NAMED ? ` and ${names.length - MOST_NAMED} more` : ''}`;

/** Says that a file has masks (`catalog.md` §6). Empty without columns that have them. */
export const maskNote = (columns: readonly string[]): string => (columns.length ? `Masks instead of the real values: ${firstNames(columns)}.` : '');

/** Says what was written. `missing`: what the file lacks. */
export function showWritten({ uri }: ExportTarget, { format }: ExportOptions, { rows, notes }: Written, missing = ''): void {
  const isText = format !== 'xlsx' && format !== 'csv.gz';
  const open = isText ? 'Open File' : 'Show in Folder';
  const text = [`SAP HANA: ${rows.toLocaleString('en-US')} ${rows === 1 ? 'row was' : 'rows were'} exported to ${path.basename(uri.fsPath)}.`, missing, ...notes].filter((part) => part).join(' ');
  // not awaited: the message can stay for a long time
  void (missing || notes.length ? vscode.window.showWarningMessage(text, open) : vscode.window.showInformationMessage(text, open)).then((picked) =>
    picked !== open ? undefined : isText ? vscode.window.showTextDocument(uri) : vscode.commands.executeCommand('revealFileInOS', uri),
  );
}
