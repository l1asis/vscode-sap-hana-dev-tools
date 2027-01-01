/**
 * The results of a run in a webview (`docs/specs/connectivity/run-sql.md` §4): sends the state and the rows, copies,
 * opens values and writes files. The view SAP HANA Results and each data preview have one.
 */
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { CODICONS_PATH, pageNonce } from '../diagram/page';
import type { Connection } from './connection-settings';
import { isSortable, operatorsFor } from './data-preview';
import { exportWriter, FORMATS, isTableName, readOptions, type ExportOptions, type ExportWriter } from './export-formats';
import { resultsPage, type ResultsKind } from './results-page';
import type { CellView, FromResults, ResultsRequest, ToResults } from './results-protocol';
import { sourceOf } from './run-statements';
import { isCut, type Cell, type CellRange, type CopyForm, type ExportRequest, type Missing, type Result, type SqlRun } from './sql-run';
import { isNumeric, typeName } from './sql-values';
import type { RepositoryDocuments } from './vscode-repository-documents';
import type { Sink } from './zip';

/** The most characters of a cell that the view gets. */
const CELL_LENGTH = 300;
/** The most rows of one message to the view, and the number of characters that ends it earlier. */
const MESSAGE_ROWS = 1000;
const MESSAGE_LENGTH = 8_000_000;

/** The key of the last options of an export. */
const EXPORT_OPTIONS = 'results.export';

function cellView(cell: Cell): CellView {
  const text = isCut(cell) ? cell.text : cell;
  if (text === null) return null;
  return isCut(cell) || text.length > CELL_LENGTH ? [text.slice(0, CELL_LENGTH)] : text;
}

/** The next rows for the view, which does not get long texts. */
function nextRows(rows: readonly Cell[][], from: number): (readonly CellView[])[] {
  const next: CellView[][] = [];
  for (let [at, length] = [from, 0]; at < rows.length && next.length < MESSAGE_ROWS && length < MESSAGE_LENGTH; at++) {
    const row = rows[at].map(cellView);
    for (const cell of row) length += typeof cell === 'string' ? cell.length : CELL_LENGTH;
    next.push(row);
  }
  return next;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const cutValues = (count: number): string => (count === 1 ? 'One large value has only its beginning.' : `${count.toLocaleString('en-US')} large values have only their beginning.`);

/** What an export would lack, as sentences. */
const missingIn = ({ rows, values, output }: Missing): string =>
  [
    ...(rows ? ['Rows are missing: the result is closed, or an earlier export has read them.'] : []),
    ...(values ? [cutValues(values)] : []),
    ...(output ? ['An output parameter has only its first 50 MB.'] : []),
  ].join(' ');

const WHY_CUT = {
  size: 'It is too large for an editor. The export has all of it.',
  output: 'It is an output parameter, of which only the first 50 MB are read.',
} as const;

/** Lets `token` stop `controller` as well, and gives its signal. */
function stopWith(token: vscode.CancellationToken, controller: AbortController): AbortSignal {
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

interface Written {
  readonly rows: number;
  /** How the file differs from the result. */
  readonly notes: readonly string[];
}

/** A run with what its view needs to know. */
export interface ShownRun {
  readonly id: number;
  readonly sql: SqlRun;
  readonly connection: Connection;
  /** What it belongs to, for the header. */
  readonly name: string;
  /** The file or object that it comes from. */
  readonly source: string;
  /** The line of each statement in its file, from 1. */
  readonly lines: readonly number[];
  /** The number of rows of each result that the view has. */
  sent: number[];
  /** The results of which the view asked for more rows. */
  readonly asked: Set<number>;
  /** The exports that are under way. */
  readonly exports: Set<AbortController>;
  /** Where the dialog for an export starts. */
  readonly folder?: vscode.Uri;
  /** The name of the file for an export, without its suffix. */
  fileName(result: Result): string;
}

export function stopExports({ exports }: Pick<ShownRun, 'exports'>): void {
  for (const state of exports) state.abort();
}

/** What a view asks for that is not about the results. */
export type OtherRequest = Exclude<ResultsRequest, { readonly type: 'more' | 'copy' | 'export' | 'open' }>;

export interface ResultsHost {
  readonly kind: ResultsKind;
  readonly extensionUri: vscode.Uri;
  /** Has the last options of an export. */
  readonly memory: vscode.Memento;
  /** Shows the values that the user opens. */
  readonly values: RepositoryDocuments;
  /** Where a short wait shows. */
  readonly progress: vscode.ProgressOptions['location'];
  /** What the user does to get values again that are lost. */
  readonly again: string;
  /** The page is new, and has got the run: it gets everything else. */
  ready(): void;
  request(request: OtherRequest): Promise<void>;
  /** An export has ended. */
  exported?(): void;
  /** Sees every message to the view. */
  posted?(message: ToResults): void;
}

/** Shows one run in a webview. */
export class ResultsView {
  private webview: vscode.Webview | undefined;
  /** The page listens. */
  private isReady = false;
  private run: ShownRun | undefined;

  constructor(private readonly host: ResultsHost) {}

  get shown(): ShownRun | undefined {
    return this.run;
  }

  /** Puts the page into a webview. `report` handles the errors of a request. */
  attach(webview: vscode.Webview, report: (run: () => Promise<void>) => Promise<void>): void {
    const at = (p: string): vscode.Uri => vscode.Uri.joinPath(this.host.extensionUri, ...p.split('/'));
    this.webview = webview;
    this.isReady = false;
    webview.options = {
      enableScripts: true,
      localResourceRoots: [at('resources/diagram'), at('resources/results'), at('out/src/connectivity/webview'), at(CODICONS_PATH.slice(0, CODICONS_PATH.lastIndexOf('/')))],
    };
    webview.onDidReceiveMessage((message: FromResults) => report(() => this.receive(message)));
    webview.html = resultsPage({ cspSource: webview.cspSource, nonce: pageNonce(), resource: (p) => webview.asWebviewUri(at(p)).toString() }, this.host.kind);
  }

  detach(webview: vscode.Webview): void {
    if (this.webview === webview) this.webview = undefined;
  }

  post(message: ToResults): void {
    this.host.posted?.(message);
    if (this.isReady) void this.webview?.postMessage(message);
  }

  /** Handles a message as the page sends it. */
  async receive(message: FromResults): Promise<void> {
    if (message.type === 'ready') {
      this.isReady = true;
      this.send();
      this.host.ready();
      return;
    }
    // what is not about a run has the number of the last one, or 0
    if (message.run === (this.run?.id ?? 0)) await this.answer(message);
  }

  async answer(request: ResultsRequest): Promise<void> {
    const { run } = this;
    switch (request.type) {
      case 'more':
      case 'copy':
      case 'export':
      case 'open':
        break;
      default:
        return this.host.request(request);
    }
    if (!run) return;
    const { result: id } = request;
    switch (request.type) {
      case 'more':
        run.asked.add(id);
        // an export can have read them already
        if ((run.sql.results[id]?.rows.length ?? 0) > (run.sent[id] ?? 0)) return this.sendState();
        return run.sql.loadMore(id);
      case 'copy':
        return this.copy(run, id, request.range, request.form);
      case 'export':
        return this.exportResult(run, run.sql.results[id], request.options, request.range);
      case 'open':
        return this.openValue(run, run.sql.results[id], request.row, request.column);
    }
  }

  // ---- what the view gets ---------------------------------------------------------------------------------------------

  /** Shows another run. */
  show(run: ShownRun): void {
    this.run = run;
    this.send();
  }

  /** The state of a run is another one. */
  changed(run: ShownRun): void {
    if (this.run === run) this.sendState();
  }

  /** Sends everything about the run: it is another one, or the page is new. */
  private send(): void {
    const { run } = this;
    if (!run) return;
    const { id, name, source, connection } = run;
    run.sent = [];
    this.post({ type: 'run', run: id, connection: name, role: connection.role, file: source, options: readOptions(this.host.memory.get(EXPORT_OPTIONS)) });
    this.sendState();
  }

  private sendState(): void {
    const { run } = this;
    if (!run) return;
    const { sql, lines, sent, asked } = run;
    const isPreview = this.host.kind === 'preview';
    const send = (id: number, rows: readonly Cell[][]): void => {
      const from = sent[id] ?? 0;
      const next = nextRows(rows, from);
      sent[id] = from + next.length;
      this.post({ type: 'rows', result: id, from, rows: next });
    };
    // before the state, which lets the view ask again
    for (const { id, rows } of sql.results) if (asked.has(id) && rows.length > sent[id]) send(id, rows);
    asked.clear();
    const added = sql.results.filter(({ id }) => sent[id] === undefined);
    this.post({
      type: 'state',
      running: sql.running,
      open: sql.open,
      statements: sql.reports.map(({ statement, state, affected, time, error }, i) => ({
        title: statement.text.split(/\r\n|\r|\n/, 1)[0].slice(0, CELL_LENGTH),
        line: lines[i],
        state,
        ...(affected === undefined ? {} : { affected }),
        ...(time === undefined ? {} : { time }),
        ...(error ? { error } : {}),
      })),
      results: sql.results.map(({ id, title, statement, columns, rows, more, full, problem }) => ({
        title,
        statement,
        columns: columns.map(({ name, type }) => ({ name, type: typeName(type), numeric: isNumeric(type), ...(isPreview ? { operators: operatorsFor(type), sortable: isSortable(type) } : {}) })),
        more,
        waiting: sent[id] !== undefined && rows.length > sent[id],
        full,
        ...(problem === undefined ? {} : { problem }),
      })),
    });
    for (const { id, rows } of added) send(id, rows);
  }

  // ---- what the user does with the results --------------------------------------------------------------------------------

  private async copy(run: ShownRun, result: number, range: CellRange, form: CopyForm): Promise<void> {
    const isLong = run.sql.results[result].rows.slice(range.top, range.bottom + 1).some((row) => row.slice(range.left, range.right + 1).some(isCut));
    const options = isLong ? { location: vscode.ProgressLocation.Notification, title: 'Copying large values\u2026', cancellable: true } : { location: this.host.progress };
    const copied = await vscode.window.withProgress(options, (_, token) => run.sql.copy(result, range, form, stopWith(token, new AbortController())));
    if (!copied) return;
    await vscode.env.clipboard.writeText(copied.text);
    if (copied.cut) void vscode.window.showWarningMessage(`SAP HANA: the cells were copied. ${cutValues(copied.cut)} ${this.host.again} to get all of it.`);
  }

  private async openValue({ id, sql }: ShownRun, { title, rows, columns }: Result, row: number, column: number): Promise<void> {
    const cell = rows[row]?.[column];
    if (cell === undefined) return;
    const { text, missing } = await vscode.window.withProgress({ location: this.host.progress }, () => sql.whole(cell, columns[column]));
    if (text === null) return void vscode.window.showInformationMessage('SAP HANA: the value is NULL.');
    // a name can have every character
    const name = `${title}, row ${row + 1}, ${columns[column].name.replace(/[\\/]/g, '_')}.txt`;
    await this.host.values.open({ path: name, title: '', id: String(id), content: new TextEncoder().encode(text) });
    if (missing) void vscode.window.showWarningMessage(`SAP HANA: only the beginning of the value is shown. ${missing === 'session' ? `${this.host.again} to get the whole of it.` : WHY_CUT[missing]}`);
  }

  /** Asks for the table of `INSERT` statements, and starts with the one that the query reads. */
  private async tableFor({ sql }: ShownRun, { statement }: Result): Promise<string | undefined> {
    const source = sourceOf(sql.reports[statement].statement);
    const table = await vscode.window.showInputBox({
      title: 'SAP HANA: Export as INSERT Statements',
      prompt: 'The table to insert into, as SQL writes it',
      placeHolder: 'MY_TABLE or "MY_SCHEMA"."MyTable"',
      ...(source === undefined ? {} : { value: source }),
      validateInput: (text) => (isTableName(text.trim()) ? undefined : 'Enter the name of a table, such as MY_TABLE or "MY_SCHEMA"."MyTable".'),
    });
    return table?.trim();
  }

  private async exportResult(run: ShownRun, result: Result, chosen: ExportOptions, range: CellRange | undefined): Promise<void> {
    const { title } = result;
    const options = readOptions(chosen);
    const { format } = options;
    await this.host.memory.update(EXPORT_OPTIONS, options);
    const lost = run.sql.missing(result.id, range);
    const missing = missingIn(lost);
    const anyway = 'Export Anyway';
    if (missing && (await vscode.window.showWarningMessage(`${title} is not complete.`, { modal: true, detail: `${missing}${lost.rows || lost.values ? ` ${this.host.again} to export all of it.` : ''}` }, anyway)) !== anyway) return;
    const table = format === 'sql' ? await this.tableFor(run, result) : undefined;
    if (format === 'sql' && table === undefined) return;
    const folder = run.folder ?? vscode.workspace.workspaceFolders?.[0]?.uri;
    const suggested = `${run.fileName(result)}.${format}`;
    const target = await vscode.window.showSaveDialog({
      title: `SAP HANA: Export as ${FORMATS[format]}`,
      filters: { [FORMATS[format]]: [format] },
      ...(folder?.scheme === 'file' ? { defaultUri: vscode.Uri.joinPath(folder, suggested) } : {}),
    });
    if (!target) return;
    if (target.scheme !== 'file') throw new Error('the file has to be in a folder of this computer or of the remote host.');
    const name = path.basename(target.fsPath);
    // before the progress starts: another run has to know of it
    const state = new AbortController();
    run.exports.add(state);
    let written: Written | undefined;
    try {
      written = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Exporting ${title}\u2026`, cancellable: true }, (progress, token) => {
        stopWith(token, state);
        const columns = range ? result.columns.slice(range.left, range.right + 1) : result.columns;
        const request = { range, accepted: lost, signal: state.signal, progress: (rows: number) => progress.report({ message: `${rows.toLocaleString('en-US')} rows` }) };
        return writeResult(run.sql, result, target.fsPath, (sink) => exportWriter(options, { title, columns, table }, sink), request);
      });
    } catch (error) {
      throw new Error(`the export of ${title} failed, and ${name} was not written: ${messageOf(error)}`, { cause: error });
    } finally {
      run.exports.delete(state);
      this.host.exported?.();
    }
    if (written === undefined) return;
    const { rows, notes } = written;
    const isText = format !== 'xlsx' && format !== 'csv.gz';
    const open = isText ? 'Open File' : 'Show in Folder';
    const text = [`SAP HANA: ${rows.toLocaleString('en-US')} ${rows === 1 ? 'row was' : 'rows were'} exported to ${name}.`, missing, ...notes].filter((part) => part).join(' ');
    // not awaited: the message can stay for a long time
    void (missing || notes.length ? vscode.window.showWarningMessage(text, open) : vscode.window.showInformationMessage(text, open)).then((picked) =>
      picked !== open ? undefined : isText ? vscode.window.showTextDocument(target) : vscode.commands.executeCommand('revealFileInOS', target),
    );
  }
}

/** Writes an export to `file`, which stays as it was until the last row is there. `undefined` when it is stopped. */
async function writeResult(run: SqlRun, { id }: Result, file: string, start: (sink: Sink) => ExportWriter, request: ExportRequest & { readonly signal: AbortSignal }): Promise<Written | undefined> {
  const { signal } = request;
  await checkReplaceable(file);
  const part = `${file}.${randomUUID()}.part`;
  const output = await fs.promises.open(part, 'wx');
  let isDone = false;
  try {
    let written: Written | undefined;
    try {
      const writer = start(async (data) => {
        // the file is closed then
        signal.throwIfAborted();
        await output.appendFile(data);
      });
      const rows = await run.export(id, writer, request);
      if (rows !== undefined) written = { rows, notes: writer.notes() };
    } finally {
      await output.close();
    }
    if (!written || signal.aborted) return undefined;
    await replacing(() => fs.promises.rename(part, file));
    isDone = true;
    return written;
  } finally {
    if (!isDone) await fs.promises.rm(part, { force: true });
  }
}

/** The commands of the menu of a grid. `viewOf` gives the view with an ID. */
export function registerCopyCommands(viewOf: (webview: string | undefined) => ResultsView | undefined): vscode.Disposable {
  const command = (name: string, form: CopyForm): vscode.Disposable =>
    vscode.commands.registerCommand(`hanasql.${name}`, (context?: { readonly webview?: string }) => viewOf(context?.webview)?.post({ type: 'copy', form }));
  return vscode.Disposable.from(command('copyCells', 'cells'), command('copyCellsWithHeaders', 'headers'), command('copyCellsAsMarkdown', 'markdown'));
}
