/**
 * Runs SQL of an editor on the connection of its file (`docs/specs/connectivity/run-sql.md`), or in the session of its
 * console (`docs/specs/connectivity/sql-console.md`): the commands, the view with the results, and the errors in the file.
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import { ConnectionError } from './connection-error';
import { explainAt, explainSelected, hasStatements } from './explain-statements';
import type { Connection } from './connection-settings';
import { rangeOfSqlError } from './finding-position';
import type { PlanNode } from './query-plan';
import type { FieldView, FormView, ResultsRequest, ToResults } from './results-protocol';
import { findStatements, selectedStatements, statementAt, type RunStatement } from './run-statements';
import type { SqlParameter } from './sql';
import { planAccess, SqlRun, type RunAccess, type RunHost } from './sql-run';
import { typedValue, typeName } from './sql-values';
import type { Connections } from './vscode-connections';
import type { RepositoryDocuments } from './vscode-repository-documents';
import { ResultsView, stopExports, type OtherRequest, type ShownRun } from './vscode-results';
import { ROLLS_BACK, type OpenConsole, type SqlConsoles } from './vscode-sql-consoles';

export const RESULTS_VIEW = 'hanasql.results';
/** The language whose files hold statements to run. The other SQL files hold definitions for a deployment. */
const LANGUAGE = 'hanasql';
/** The view is there from the first run on. */
const HAS_RUN = 'hanasql.hasRun';
const IS_RUNNING = 'hanasql.isRunning';
/** The most lines and characters of a statement in a question. */
const QUESTION_LINES = 20;
const QUESTION_LENGTH = 1500;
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
interface FileRun extends ShownRun {
  readonly owner: Owner;
  readonly document: vscode.TextDocument;
  /** The version of the document that the statements are of. */
  readonly version: number;
  /** Where each statement started in it. */
  readonly places: readonly vscode.Position[];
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

/** What a command does: runs the statement at the cursor or the selection, runs the file, or asks for the plan of the former. */
type Wanted = 'statement' | 'file' | 'plan';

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

const messageListeners = new Set<(message: ToResults) => void>();

/** Reports every message to the view: the host tests read them. */
export function onResultsMessage(listener: (message: ToResults) => void): vscode.Disposable {
  messageListeners.add(listener);
  return new vscode.Disposable(() => messageListeners.delete(listener));
}

let runner: SqlRunner | undefined;

/** Hands a request to the run that the view shows, as the view sends it: the host tests use it. */
export const resultsRequest = async (request: ResultsRequest): Promise<void> => runner?.view.answer(request);

export class SqlRunner implements vscode.Disposable, vscode.WebviewViewProvider {
  private readonly errors = vscode.languages.createDiagnosticCollection('hanasql-run');
  readonly view: ResultsView;
  /** What the user entered for the parameters of a statement, until the window closes. */
  private readonly entered = new Map<string, readonly (string | null)[]>();
  private readonly disposables: vscode.Disposable[];
  /** The run that the view shows. */
  private current: FileRun | undefined;
  /** The last run of each console and of the files. */
  private readonly last = new Map<Owner, FileRun>();
  /** Those that get ready for a run: the last one ends, or a login is under way. */
  private readonly opening = new Set<Owner>();
  private runs = 0;

  constructor(
    extensionUri: vscode.Uri,
    private readonly connections: RunConnections,
    private readonly consoles: SqlConsoles,
    memory: vscode.Memento,
    values: RepositoryDocuments,
    private readonly log: (line: string) => void,
  ) {
    const command = (name: string, run: (...args: unknown[]) => unknown): vscode.Disposable => vscode.commands.registerCommand(`hanasql.${name}`, (...args: unknown[]) => this.report(async () => void (await run(...args))));
    runner = this;
    this.view = new ResultsView({
      kind: 'results',
      extensionUri,
      memory,
      values,
      progress: { viewId: RESULTS_VIEW },
      again: 'Run the statement again',
      ready: () => this.current?.form && this.sendForm(),
      request: async (request) => this.current && this.answer(this.current, request),
      posted: (message) => messageListeners.forEach((listener) => listener(message)),
    });
    consoles.use({
      activityOf: (owner) => {
        const run = this.last.get(owner);
        return run?.sql.running ? 'running' : run?.exports.size ? 'exporting' : undefined;
      },
      stop: (owner) => this.stop(this.last.get(owner)),
      release: (owner) => {
        const run = this.last.get(owner);
        // a statement that runs fails by itself
        if (run && !run.sql.running) void run.sql.close().then(() => this.view.changed(run));
      },
    });
    this.disposables = [
      this.errors,
      command('runStatement', () => this.runEditor('statement')),
      command('runFile', () => this.runEditor('file')),
      command('explainStatement', () => this.runEditor('plan')),
      command('cancelRun', () => this.cancelByUser(this.current)),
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

  /** The statements whose plan is asked for, or why there is none (`query-plan.md` §1). */
  private toExplain({ document, selection, selections }: vscode.TextEditor): readonly RunStatement[] | string {
    const text = document.getText();
    const selected = selections.filter(({ isEmpty }) => !isEmpty).sort((a, b) => a.start.compareTo(b.start));
    if (!selected.length && !hasStatements(document.languageId)) return 'select the SQL to explain. Without a selection, only files of the language SAP HANA SQL and those of procedures, functions and libraries have a statement at the cursor.';
    const found = selected.length
      ? selected.map((range) => {
          const offset = document.offsetAt(range.start);
          const { statements, problems } = explainSelected(document.getText(range));
          return { statements: statements.map((s) => ({ ...s, start: s.start + offset, end: s.end + offset })), problems };
        })
      : [explainAt(text, document.offsetAt(selection.active), document.languageId)];
    const statements = found.flatMap((one) => one.statements);
    const problems = found.flatMap((one) => one.problems);
    if (!statements.length) return problems[0];
    if (problems.length) void vscode.window.showWarningMessage(`SAP HANA: ${problems.length === 1 ? 'one statement of the selection was' : `${problems.length} statements of the selection were`} left out: ${problems[0]}`);
    return statements;
  }

  private async runEditor(what: Wanted): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const { document } = editor;
    if (this.opening.has(this.ownerOf(document))) return;
    const explains = what === 'plan';
    const statements = explains ? this.toExplain(editor) : this.statementsOf(editor, what === 'file');
    if (typeof statements === 'string') return void vscode.window.showWarningMessage(`SAP HANA: ${statements}`);
    await this.runIn(document, statements, explains);
  }

  /** Explains one statement of a document as the command does. `undefined` when there is no plan: the view and a message say why. */
  async explain(document: vscode.TextDocument, statement: RunStatement): Promise<{ readonly connection: Connection; readonly nodes: readonly PlanNode[] } | undefined> {
    let run: FileRun | undefined;
    await this.report(async () => void (run = await this.runIn(document, [statement], true)));
    const nodes = run?.sql.plans[0]?.nodes;
    return run && nodes && { connection: run.connection, nodes };
  }

  private ownerOf({ uri }: vscode.TextDocument): Owner {
    return this.consoles.of(uri) ?? FILES;
  }

  /** Runs or explains statements of a document. Resolves at the end of the run, or without one when the user does not want it. */
  private async runIn(document: vscode.TextDocument, statements: readonly RunStatement[], explains: boolean): Promise<FileRun | undefined> {
    const owner = this.ownerOf(document);
    if (this.opening.has(owner)) return undefined;
    // the text can change while the connection opens
    const source = { document, version: document.version, places: statements.map(({ start }) => document.positionAt(start)) };
    // from the question about the last run on: a second request would end in two runs at the same time
    this.opening.add(owner);
    let started: Promise<void>;
    let run: FileRun;
    try {
      if (!(await this.endLast(owner))) return undefined;
      const opened = owner === FILES ? await this.openFor(document.uri, explains) : await this.consoles.sessionFor(owner, explains);
      if (!opened) return undefined;
      await this.last.get(owner)?.sql.close();
      run = this.prepare(owner, opened, statements, source, explains);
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
    return run;
  }

  private async openFor(uri: vscode.Uri, explains: boolean): Promise<Opened | undefined> {
    const entry = await this.connections.toRunOn(uri);
    const opened = entry && (await this.connections.sessionToRun(entry));
    return opened && explains ? { ...opened, session: planAccess(opened.session) } : opened;
  }

  /** Asks whether to cancel the last run or its exports, when they are under way. `false`: they go on. */
  private async endLast(owner: Owner): Promise<boolean> {
    const last = this.last.get(owner);
    if (!last) return true;
    const button = 'Stop It and Run';
    if (last.exports.size) {
      const picked = await vscode.window.showWarningMessage(`A result of ${last.name} is still being exported.`, { modal: true, detail: 'A new run closes the result that the export reads from. No file is written then.' }, button);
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

  private prepare(owner: Owner, { session, connection }: Opened, statements: readonly RunStatement[], source: Pick<FileRun, 'document' | 'version' | 'places'>, explains: boolean): FileRun {
    const { document, places } = source;
    const host: RunHost = {
      ask: (statement, parameters) => this.ask(run, statement, parameters, places[statements.indexOf(statement)].line),
      confirm: async (statement) => connection.role !== 'productive' || this.confirm(connection, statement, statements, document),
      changed: () => this.view.changed(run),
    };
    const run: FileRun = {
      id: ++this.runs,
      owner,
      sql: new SqlRun(session, statements, host),
      connection,
      ...source,
      name: owner === FILES ? connection.name : owner.name,
      source: vscode.workspace.asRelativePath(document.uri),
      lines: places.map(({ line }) => line + 1),
      sent: [],
      asked: new Set(),
      ...(explains ? { explains } : {}),
      exports: new Set(),
      folder: vscode.workspace.getWorkspaceFolder(document.uri)?.uri,
      fileName: ({ title }) => `${path.posix.basename(document.uri.path).replace(/\.\w+$/, '')} ${title}`,
      over: Promise.resolve(),
    };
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
      if (owner !== FILES && !run.explains) {
        owner.sql.remember(sql.reports);
        // a CALL can change it as well
        if (sql.reports.some(({ statement, state }) => statement.kind !== 'read' && state !== 'skipped')) await owner.sql.refresh();
      }
    }
  }

  /** Lets the view show another run. */
  private show(run: FileRun): void {
    this.current = run;
    void this.showRunning();
    this.view.show(run);
    if (run.form) this.sendForm();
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
    const { webview } = view;
    view.onDidDispose(() => this.view.detach(webview));
    this.view.attach(webview, (run) => this.report(run));
  }

  private async answer(run: FileRun, request: OtherRequest): Promise<void> {
    switch (request.type) {
      case 'cancel':
        return this.cancelByUser(run);
      case 'values':
        return this.takeValues(run, request.values);
      case 'reveal':
        return this.reveal(run, request.statement);
    }
  }

  private sendForm(): void {
    const form = this.current?.form;
    this.view.post({ type: 'form', ...(form ? { form: form.view } : {}) });
  }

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
}
