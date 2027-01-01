/**
 * Runs SQL of an editor on the connection of its file (`docs/specs/connectivity/run-sql.md`), or in the session of its
 * console (`docs/specs/connectivity/sql-console.md`): the commands, the view with the results, the errors in the file,
 * and the files that the user exports.
 */
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { CODICONS_PATH, pageNonce } from '../diagram/page';
import { ConnectionError } from './connection-error';
import type { Connection } from './connection-settings';
import { exportWriter, FORMATS, isTableName, readOptions, type ExportOptions, type ExportWriter } from './export-formats';
import { rangeOfSqlError } from './finding-position';
import { resultsPage } from './results-page';
import type { CellView, FieldView, FormView, FromResults, ResultsRequest, ToResults } from './results-protocol';
import { findStatements, selectedStatements, sourceOf, statementAt, type RunStatement } from './run-statements';
import type { SqlParameter } from './sql';
import { isCut, SqlRun, type Cell, type CellRange, type ExportRequest, type Missing, type Result, type RunAccess, type RunHost } from './sql-run';
import { isNumeric, typedValue, typeName } from './sql-values';
import type { Connections } from './vscode-connections';
import { RepositoryDocuments } from './vscode-repository-documents';
import { ROLLS_BACK, type OpenConsole, type SqlConsoles } from './vscode-sql-consoles';
import type { Sink } from './zip';

export const RESULTS_VIEW = 'hanasql.results';
/** The language whose files hold statements to run. The other SQL files hold definitions for a deployment. */
const LANGUAGE = 'hanasql';
/** The view is there from the first run on. */
const HAS_RUN = 'hanasql.hasRun';
const IS_RUNNING = 'hanasql.isRunning';
/** The most characters of a cell that the view gets. */
const CELL_LENGTH = 300;
/** The most rows of one message to the view, and the number of characters that ends it earlier. */
const MESSAGE_ROWS = 1000;
const MESSAGE_LENGTH = 8_000_000;
/** The most lines and characters of a statement in a question. */
const QUESTION_LINES = 20;
const QUESTION_LENGTH = 1500;
/** The key of the last options of an export. */
const EXPORT_OPTIONS = 'results.export';
/** The most statements whose values are remembered. */
const REMEMBERED = 50;

/** A connection to run on, as {@link Connections} has it. */
export type RunConnections = Pick<Connections, 'toRunOn' | 'sessionToRun'>;

/** All files share one run, and each console has one of its own. */
const FILES = 'files';
type Owner = OpenConsole | typeof FILES;

/** The session of a run and its connection. */
interface Opened {
  readonly session: RunAccess;
  readonly connection: Connection;
}

/** A run with what the view and the errors need to know about its file. */
interface FileRun {
  readonly id: number;
  readonly owner: Owner;
  readonly sql: SqlRun;
  readonly connection: Connection;
  readonly document: vscode.TextDocument;
  /** The version of the document that the statements are of. */
  readonly version: number;
  /** Where each statement started in it. */
  readonly places: readonly vscode.Position[];
  /** The number of rows of each result that the view has. */
  sent: number[];
  /** The results of which the view asked for more rows. */
  readonly asked: Set<number>;
  /** The exports that are under way. */
  readonly exports: Set<AbortController>;
  /** The form for the values that the run waits for. */
  form?: Form;
  /** Resolves once no statement runs any more. */
  over: Promise<unknown>;
}

/** The form that is open. */
interface Form {
  readonly statement: RunStatement;
  readonly parameters: readonly SqlParameter[];
  view: FormView;
  /** `undefined`: the run is cancelled. */
  readonly answer: (values: readonly unknown[] | undefined) => void;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The first lines of a statement for a question, and how much is missing. */
function forQuestion(text: string): string {
  const lines = text.split(/\r\n|\r|\n/);
  const shown = lines.slice(0, QUESTION_LINES).join('\n').slice(0, QUESTION_LENGTH);
  const missing = lines.length - shown.split('\n').length;
  return missing > 0 ? `${shown}\n\u2026 and ${missing} more ${missing === 1 ? 'line' : 'lines'}` : shown.length < text.length && lines.length === 1 ? `${shown}\u2026` : shown;
}

/** The names of the fields, by the first source that has one (§3). */
const nameOf = ({ placeholders }: RunStatement, { name }: SqlParameter, i: number): string => name ?? placeholders[i] ?? `Parameter ${i + 1}`;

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
  session: 'Run the statement again to get the whole of it.',
  output: 'It is an output parameter, of which only the first 50 MB are read.',
} as const;

const messageListeners = new Set<(message: ToResults) => void>();

/** Reports every message to the view: the host tests read them. */
export function onResultsMessage(listener: (message: ToResults) => void): vscode.Disposable {
  messageListeners.add(listener);
  return new vscode.Disposable(() => messageListeners.delete(listener));
}

let runner: SqlRunner | undefined;

/** Hands a request to the run that the view shows, as the view sends it: the host tests use it. */
export const resultsRequest = async (request: ResultsRequest): Promise<void> => runner?.request(request);

export class SqlRunner implements vscode.Disposable, vscode.WebviewViewProvider {
  private readonly errors = vscode.languages.createDiagnosticCollection('hanasql-run');
  private readonly values = new RepositoryDocuments('hanasql-value');
  /** What the user entered for the parameters of a statement, until the window closes. */
  private readonly entered = new Map<string, readonly (string | null)[]>();
  private readonly disposables: vscode.Disposable[];
  private view: vscode.WebviewView | undefined;
  /** The page of the view listens. */
  private isReady = false;
  /** The run that the view shows. */
  private current: FileRun | undefined;
  /** The last run of each console and of the files. */
  private readonly last = new Map<Owner, FileRun>();
  /** Those that get ready for a run: the last one ends, or a login is under way. */
  private readonly opening = new Set<Owner>();
  private runs = 0;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly connections: RunConnections,
    private readonly consoles: SqlConsoles,
    private readonly memory: vscode.Memento,
    private readonly log: (line: string) => void,
  ) {
    const command = (name: string, run: (...args: unknown[]) => unknown): vscode.Disposable => vscode.commands.registerCommand(`hanasql.${name}`, (...args: unknown[]) => this.report(async () => void (await run(...args))));
    runner = this;
    consoles.use({
      activityOf: (owner) => {
        const run = this.last.get(owner);
        return run?.sql.running ? 'running' : run?.exports.size ? 'exporting' : undefined;
      },
      stop: (owner) => this.stop(this.last.get(owner)),
      release: (owner) => {
        const run = this.last.get(owner);
        // a statement that runs fails by itself
        if (run && !run.sql.running) void run.sql.close().then(() => this.changed(run));
      },
    });
    this.disposables = [
      this.errors,
      this.values,
      command('runStatement', () => this.runEditor(false)),
      command('runFile', () => this.runEditor(true)),
      command('cancelRun', () => this.cancelByUser(this.current)),
      command('copyCells', () => this.post({ type: 'copy', form: 'cells' })),
      command('copyCellsWithHeaders', () => this.post({ type: 'copy', form: 'headers' })),
      command('copyCellsAsMarkdown', () => this.post({ type: 'copy', form: 'markdown' })),
      vscode.window.registerWebviewViewProvider(RESULTS_VIEW, this, { webviewOptions: { retainContextWhenHidden: true } }),
      vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
        if (contentChanges.length) this.errors.delete(document.uri);
      }),
      vscode.workspace.onDidCloseTextDocument(({ uri }) => this.errors.delete(uri)),
      vscode.window.onDidChangeActiveTextEditor((editor) => this.follow(editor)),
    ];
  }

  dispose(): void {
    for (const run of this.last.values()) {
      run.form?.answer(undefined);
      stopExports(run);
      void run.sql.close();
    }
    for (const disposable of this.disposables) disposable.dispose();
  }

  private async report(run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      if (error instanceof vscode.CancellationError) return;
      this.log(`Running SQL: ${error instanceof ConnectionError && error.cause instanceof Error ? error.cause.message : messageOf(error)}`);
      void vscode.window.showErrorMessage(`SAP HANA: ${messageOf(error)}`);
    }
  }

  // ---- what runs (§1) -----------------------------------------------------------------------------------------------

  /** The statements of the editor, or why there is none. */
  private statementsOf({ document, selection, selections }: vscode.TextEditor, all: boolean): readonly RunStatement[] | string {
    const text = document.getText();
    const selected = selections.filter(({ isEmpty }) => !isEmpty).sort((a, b) => a.start.compareTo(b.start));
    if (!all && selected.length) {
      const statements = selected.flatMap((range) => {
        const offset = document.offsetAt(range.start);
        return selectedStatements(document.getText(range)).map((s) => ({ ...s, start: s.start + offset, end: s.end + offset }));
      });
      return statements.length ? statements : 'the selection has no statement.';
    }
    if (document.languageId !== LANGUAGE) return 'select the SQL to run. Without a selection, only files of the language SAP HANA SQL run.';
    const { statements, unclearFrom } = findStatements(text);
    const at = all ? undefined : statementAt(text, document.offsetAt(selection.active));
    if (at === 'unclear' || (all && unclearFrom !== undefined)) {
      const line = document.positionAt(unclearFrom ?? 0).line + 1;
      return `nothing was run. From line ${line} on, it is not certain where the statements end: a block, a string or a quoted name can be open. Select the SQL to run it as it is.`;
    }
    if (all) return statements.length ? statements : 'the file has no statement.';
    return at ? [at] : 'there is no statement at the cursor.';
  }

  private async runEditor(all: boolean): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const { document } = editor;
    const owner = this.consoles.of(document.uri) ?? FILES;
    if (this.opening.has(owner)) return;
    const statements = this.statementsOf(editor, all);
    if (typeof statements === 'string') return void vscode.window.showWarningMessage(`SAP HANA: ${statements}`);
    // the text can change while the connection opens
    const source = { document, version: document.version, places: statements.map(({ start }) => document.positionAt(start)) };
    // from the question about the last run on: a second request would end in two runs at the same time
    this.opening.add(owner);
    let started: Promise<void>;
    try {
      if (!(await this.endLast(owner))) return;
      const opened = owner === FILES ? await this.openFor(document.uri) : await this.consoles.sessionFor(owner);
      if (!opened) return;
      await this.last.get(owner)?.sql.close();
      const run = this.prepare(owner, opened, statements, source);
      this.errors.delete(document.uri);
      this.show(run);
      await this.open(true);
      started = this.start(run);
      run.over = started.catch(() => undefined);
    } finally {
      // from here on, another run asks whether to stop this one
      this.opening.delete(owner);
    }
    await started;
  }

  private async openFor(uri: vscode.Uri): Promise<Opened | undefined> {
    const entry = await this.connections.toRunOn(uri);
    return entry && this.connections.sessionToRun(entry);
  }

  /** Asks whether to cancel the last run or its exports, when they are under way. `false`: they go on. */
  private async endLast(owner: Owner): Promise<boolean> {
    const last = this.last.get(owner);
    if (!last) return true;
    const button = 'Stop It and Run';
    if (last.exports.size) {
      const picked = await vscode.window.showWarningMessage(`A result of ${runName(last)} is still being exported.`, { modal: true, detail: 'A new run closes the result that the export reads from. No file is written then.' }, button);
      if (picked !== button) return false;
      stopExports(last);
    }
    if (!last.sql.running) return true;
    const [text, detail] =
      owner === FILES
        ? [`SQL is still running on ${last.connection.name}.`, 'One run of a file is possible at a time. The database rolls back the statement that runs. Earlier ones are committed.']
        : [`SQL is still running in ${owner.name}.`, `One run is possible at a time in a console. ${owner.sql.hasChanges ? ROLLS_BACK : 'Its session goes on.'}`];
    if ((await vscode.window.showWarningMessage(text, { modal: true, detail }, button)) !== button) return false;
    await this.stop(last);
    return true;
  }

  /** Ends what a run does. */
  private async stop(run: FileRun | undefined): Promise<void> {
    if (!run) return;
    stopExports(run);
    if (!run.sql.running) return;
    await this.cancel(run);
    // the session of a console has to be free for what comes next
    if (run.owner !== FILES) await run.over;
  }

  // ---- a run (§2) -----------------------------------------------------------------------------------------------------

  private prepare(owner: Owner, { session, connection }: Opened, statements: readonly RunStatement[], source: Pick<FileRun, 'document' | 'version' | 'places'>): FileRun {
    const { document, places } = source;
    const host: RunHost = {
      ask: (statement, parameters) => this.ask(run, statement, parameters, places[statements.indexOf(statement)].line),
      confirm: async (statement) => connection.role !== 'productive' || this.confirm(connection, statement, statements, document),
      changed: () => this.changed(run),
    };
    const run: FileRun = { id: ++this.runs, owner, sql: new SqlRun(session, statements, host), connection, ...source, sent: [], asked: new Set(), exports: new Set(), over: Promise.resolve() };
    this.last.set(owner, run);
    return run;
  }

  private async start(run: FileRun): Promise<void> {
    const { owner, sql } = run;
    try {
      await sql.start();
    } finally {
      if (this.current === run) await this.showRunning();
      if (this.last.get(owner) === run) this.showError(run);
      if (owner !== FILES) {
        owner.sql.remember(sql.reports);
        // a CALL can change it as well
        if (sql.reports.some(({ statement, state }) => statement.kind !== 'read' && state !== 'skipped')) await owner.sql.refresh();
      }
    }
  }

  private changed(run: FileRun): void {
    if (this.current === run) this.sendState();
  }

  /** Lets the view show another run. */
  private show(run: FileRun): void {
    this.current = run;
    void this.showRunning();
    this.sendRun();
  }

  private showRunning(): Thenable<unknown> {
    return vscode.commands.executeCommand('setContext', IS_RUNNING, this.current?.sql.running ?? false);
  }

  /** The view shows the last run of the active editor, or stays as it is. */
  private follow(editor: vscode.TextEditor | undefined): void {
    if (!editor) return;
    const run = this.last.get(this.consoles.of(editor.document.uri) ?? FILES);
    if (run && run !== this.current && run.document === editor.document) this.show(run);
  }

  /** Shows the view. `preserveFocus`: the editor keeps the focus. */
  private async open(preserveFocus: boolean): Promise<void> {
    await vscode.commands.executeCommand('setContext', HAS_RUN, true);
    await vscode.commands.executeCommand(`${RESULTS_VIEW}.focus`, { preserveFocus });
  }

  private async confirm({ name }: Connection, statement: RunStatement, all: readonly RunStatement[], document: vscode.TextDocument): Promise<boolean> {
    const button = 'Run';
    const file = path.posix.basename(document.uri.path);
    const which = all.length > 1 ? `Statement ${all.indexOf(statement) + 1} of ${all.length} in ${file}` : file;
    const picked = await vscode.window.showWarningMessage(`Run this statement on the productive system ${name}?`, { modal: true, detail: `${which}:\n\n${forQuestion(statement.text)}` }, button);
    return picked === button;
  }

  /** As {@link cancel}, after a question when more is lost than the statement (`sql-console.md` §2.2). */
  private async cancelByUser(run: FileRun | undefined): Promise<void> {
    if (!run?.sql.running) return;
    const { owner } = run;
    // while the run waits for values, no statement runs
    if (owner !== FILES && !run.form && owner.sql.hasChanges) {
      const button = 'Cancel and Roll Back';
      const text = `${owner.name} has changes that are not committed.`;
      if ((await vscode.window.showWarningMessage(text, { modal: true, detail: 'The database rolls them back together with a statement that is cancelled.' }, button)) !== button) return;
    }
    await this.cancel(run);
  }

  private async cancel(run: FileRun): Promise<void> {
    const cancelled = run.sql.cancel();
    run.form?.answer(undefined);
    await cancelled;
  }

  /** Marks the place of the error, as long as the text is the one that ran. */
  private showError({ sql, document, version, places }: FileRun): void {
    const failed = sql.reports.find(({ state }) => state === 'failed');
    if (!failed?.error || document.version !== version || document.isClosed) return;
    const { statement, error } = failed;
    const { line, start, end } = rangeOfSqlError(error.message, statement.text);
    const first = places[sql.reports.indexOf(failed)];
    const shift = line === 0 ? first.character : 0;
    const diagnostic = new vscode.Diagnostic(new vscode.Range(first.line + line, start + shift, first.line + line, end + shift), error.message, vscode.DiagnosticSeverity.Error);
    diagnostic.source = 'SAP HANA';
    if (error.code !== undefined) diagnostic.code = error.code;
    this.errors.set(document.uri, [diagnostic]);
  }

  // ---- values for `?` (§3) ----------------------------------------------------------------------------------------------

  private async ask(run: FileRun, statement: RunStatement, parameters: readonly SqlParameter[], line: number): Promise<readonly unknown[] | undefined> {
    const known = this.entered.get(statement.text);
    const fields = parameters.map((parameter, i): FieldView => ({ name: nameOf(statement, parameter, i), type: typeName(parameter.type), value: known?.length === parameters.length ? known[i] : '' }));
    try {
      return await new Promise<readonly unknown[] | undefined>((answer) => {
        run.form = { statement, parameters, answer, view: { statement: statement.text, line: line + 1, fields } };
        if (this.current === run) this.sendForm();
        else this.show(run);
        void this.open(false);
      });
    } finally {
      run.form = undefined;
      if (this.current === run) this.sendForm();
    }
  }

  private takeValues({ form }: FileRun, values: readonly (string | null)[]): void {
    if (!form || values.length !== form.parameters.length) return;
    const typed = form.parameters.map(({ type }, i) => typedValue(values[i], type));
    if (typed.some((t) => 'problem' in t)) {
      const fields = form.view.fields.map(({ name, type }, i): FieldView => ({ name, type, value: values[i], ...('problem' in typed[i] ? { problem: typed[i].problem } : {}) }));
      form.view = { ...form.view, fields };
      return this.sendForm();
    }
    const { text } = form.statement;
    this.entered.delete(text);
    this.entered.set(text, values);
    if (this.entered.size > REMEMBERED) this.entered.delete(this.entered.keys().next().value!);
    form.answer(typed.map((t) => ('value' in t ? t.value : null)));
  }

  // ---- view (§4) --------------------------------------------------------------------------------------------------------

  resolveWebviewView(view: vscode.WebviewView): void {
    const at = (p: string): vscode.Uri => vscode.Uri.joinPath(this.extensionUri, ...p.split('/'));
    const { webview } = view;
    this.view = view;
    this.isReady = false;
    webview.options = {
      enableScripts: true,
      localResourceRoots: [at('resources/diagram'), at('resources/results'), at('out/src/connectivity/webview'), at(CODICONS_PATH.slice(0, CODICONS_PATH.lastIndexOf('/')))],
    };
    webview.onDidReceiveMessage((message: FromResults) => this.report(() => this.receive(message)));
    view.onDidDispose(() => {
      if (this.view === view) this.view = undefined;
    });
    webview.html = resultsPage({ cspSource: webview.cspSource, nonce: pageNonce(), resource: (p) => webview.asWebviewUri(at(p)).toString() });
  }

  /** Handles a message as the view sends it. */
  async receive(message: FromResults): Promise<void> {
    if (message.type === 'ready') {
      this.isReady = true;
      this.sendRun();
      return;
    }
    const { current } = this;
    if (current && message.run === current.id) await this.answer(current, message);
  }

  async request(request: ResultsRequest): Promise<void> {
    if (this.current) await this.answer(this.current, request);
  }

  private async answer(run: FileRun, request: ResultsRequest): Promise<void> {
    switch (request.type) {
      case 'cancel':
        return this.cancelByUser(run);
      case 'more': {
        const { result } = request;
        run.asked.add(result);
        // an export can have read them already
        if ((run.sql.results[result]?.rows.length ?? 0) > (run.sent[result] ?? 0)) return this.sendState();
        return run.sql.loadMore(result);
      }
      case 'values':
        return this.takeValues(run, request.values);
      case 'reveal':
        return this.reveal(run, request.statement);
      case 'copy': {
        const { result, range, form } = request;
        const isLong = run.sql.results[result].rows.slice(range.top, range.bottom + 1).some((row) => row.slice(range.left, range.right + 1).some(isCut));
        const options = isLong ? { location: vscode.ProgressLocation.Notification, title: 'Copying large values\u2026', cancellable: true } : { location: { viewId: RESULTS_VIEW } };
        const copied = await vscode.window.withProgress(options, (_, token) => run.sql.copy(result, range, form, stopWith(token, new AbortController())));
        if (!copied) return;
        await vscode.env.clipboard.writeText(copied.text);
        if (copied.cut) void vscode.window.showWarningMessage(`SAP HANA: the cells were copied. ${cutValues(copied.cut)} Run the statement again to get all of it.`);
        return;
      }
      case 'export':
        return this.exportResult(run, run.sql.results[request.result], request.options, request.range);
      case 'open':
        return this.openValue(run, run.sql.results[request.result], request.row, request.column);
    }
  }

  private post(message: ToResults): void {
    for (const listener of messageListeners) listener(message);
    if (this.isReady) void this.view?.webview.postMessage(message);
  }

  /** Sends everything about the run: it is another one, or the page is new. */
  private sendRun(): void {
    const { current } = this;
    if (!current) return;
    const { id, connection, document } = current;
    current.sent = [];
    this.post({ type: 'run', run: id, connection: runName(current), role: connection.role, file: vscode.workspace.asRelativePath(document.uri), options: readOptions(this.memory.get(EXPORT_OPTIONS)) });
    this.sendState();
    if (current.form) this.sendForm();
  }

  private sendState(): void {
    const { current } = this;
    if (!current) return;
    const { sql, places, sent, asked } = current;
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
        line: places[i].line + 1,
        state,
        ...(affected === undefined ? {} : { affected }),
        ...(time === undefined ? {} : { time }),
        ...(error ? { error } : {}),
      })),
      results: sql.results.map(({ id, title, statement, columns, rows, more, full, problem }) => ({
        title,
        statement,
        columns: columns.map(({ name, type }) => ({ name, type: typeName(type), numeric: isNumeric(type) })),
        more,
        waiting: sent[id] !== undefined && rows.length > sent[id],
        full,
        ...(problem === undefined ? {} : { problem }),
      })),
    });
    for (const { id, rows } of added) send(id, rows);
  }

  private sendForm(): void {
    const form = this.current?.form;
    this.post({ type: 'form', ...(form ? { form: form.view } : {}) });
  }

  // ---- what the user does with the results --------------------------------------------------------------------------------

  /** Selects a statement in the editor, also after changes elsewhere in the text. */
  private async reveal({ document, sql }: FileRun, index: number): Promise<void> {
    const statement = sql.reports[index]?.statement;
    if (!statement) return;
    const viewColumn = vscode.window.visibleTextEditors.find((e) => e.document === document)?.viewColumn;
    const editor = await vscode.window.showTextDocument(document.uri, { preview: false, viewColumn });
    const text = editor.document.getText();
    const start = text.startsWith(statement.text, statement.start) ? statement.start : text.indexOf(statement.text);
    if (start < 0) return void vscode.window.showInformationMessage('SAP HANA: the statement was changed since it ran.');
    editor.selection = new vscode.Selection(editor.document.positionAt(start), editor.document.positionAt(start + statement.text.length));
    editor.revealRange(editor.selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  private async openValue({ id, sql }: FileRun, { title, rows, columns }: Result, row: number, column: number): Promise<void> {
    const cell = rows[row]?.[column];
    if (cell === undefined) return;
    const { text, missing } = await vscode.window.withProgress({ location: { viewId: RESULTS_VIEW } }, () => sql.whole(cell, columns[column]));
    if (text === null) return void vscode.window.showInformationMessage('SAP HANA: the value is NULL.');
    // a name can have every character
    const name = `${title}, row ${row + 1}, ${columns[column].name.replace(/[\\/]/g, '_')}.txt`;
    await this.values.open({ path: name, title: '', id: String(id), content: new TextEncoder().encode(text) });
    if (missing) void vscode.window.showWarningMessage(`SAP HANA: only the beginning of the value is shown. ${WHY_CUT[missing]}`);
  }

  /** Asks for the table of `INSERT` statements, and starts with the one that the query reads. */
  private async tableFor({ sql }: FileRun, { statement }: Result): Promise<string | undefined> {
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

  private async exportResult(run: FileRun, result: Result, chosen: ExportOptions, range: CellRange | undefined): Promise<void> {
    const { title } = result;
    const options = readOptions(chosen);
    const { format } = options;
    await this.memory.update(EXPORT_OPTIONS, options);
    const lost = run.sql.missing(result.id, range);
    const missing = missingIn(lost);
    const anyway = 'Export Anyway';
    if (missing && (await vscode.window.showWarningMessage(`${title} is not complete.`, { modal: true, detail: `${missing}${lost.rows || lost.values ? ' To export all of it, run the statement again.' : ''}` }, anyway)) !== anyway) return;
    const table = format === 'sql' ? await this.tableFor(run, result) : undefined;
    if (format === 'sql' && table === undefined) return;
    const folder = vscode.workspace.getWorkspaceFolder(run.document.uri)?.uri ?? vscode.workspace.workspaceFolders?.[0]?.uri;
    const suggested = `${path.posix.basename(run.document.uri.path).replace(/\.\w+$/, '')} ${title}.${format}`;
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

/** What a run belongs to: the name of a console, or the connection of a file. */
const runName = ({ owner, connection }: FileRun): string => (owner === FILES ? connection.name : owner.name);

function stopExports({ exports }: FileRun): void {
  for (const state of exports) state.abort();
}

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
