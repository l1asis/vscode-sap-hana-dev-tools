/** The tab with the rows of one table or view (`docs/specs/connectivity/data-preview.md` §3.1, §4). */
import * as vscode from 'vscode';
import { format } from '../formatter/formatter';
import { formatOptions } from '../sql/vscode-statement-generator';
import { catalogName } from './catalog';
import type { CatalogObject } from './catalog-objects';
import { previewProblem, PreviewSession, previewSql, queryStatement } from './data-preview';
import type { FilterView, FormView, SortView, ToResults } from './results-protocol';
import type { SqlColumn } from './sql';
import { SqlRun, type StatementReport } from './sql-run';
import { iconOf, labelOf } from './vscode-catalog-tree';
import type { Connections, PickedConnection } from './vscode-connections';
import { fileNameOf } from './vscode-data-object';
import type { RepositoryDocuments } from './vscode-repository-documents';
import { ResultsView, stopExports, type OtherRequest, type ShownRun } from './vscode-results';
import type { SqlConsoles } from './vscode-sql-consoles';
import { isSameForm, markedFields, parameterArguments, parameterFields, type ViewParameter } from './view-parameters';

export const PREVIEW_VIEW = 'hanasql.preview';
export const ROW_LIMIT = 'preview.rowLimit';
/** As many as the grid keeps. */
const MOST_ROWS = 100_000;

export interface PreviewHost {
  readonly extensionUri: vscode.Uri;
  readonly connections: Pick<Connections, 'sessionToRun'>;
  readonly consoles: Pick<SqlConsoles, 'openWith'>;
  readonly memory: vscode.Memento;
  readonly values: RepositoryDocuments;
  /** Handles the errors of what the user does. */
  report(run: () => Promise<void>): Promise<void>;
  posted(message: ToResults): void;
  closed(): void;
  /** The columns that show the user masks instead of values. */
  masks(): Promise<readonly string[]>;
}

const rowLimit = (): number => {
  const limit = vscode.workspace.getConfiguration('hanasql').get<number>(ROW_LIMIT, 1000);
  return Number.isInteger(limit) ? Math.max(1, Math.min(MOST_ROWS, limit)) : 1000;
};

export class PreviewTab {
  readonly view: ResultsView;
  private readonly panel: vscode.WebviewPanel;
  private readonly session: PreviewSession;
  private parameters: readonly ViewParameter[] = [];
  /** What the user entered for them last. */
  private entered: readonly (string | null)[] | undefined;
  private arguments: readonly string[] | undefined;
  private form: FormView | undefined;
  private filters: readonly FilterView[] = [];
  private order: readonly SortView[] = [];
  private limit = rowLimit();
  /** The last query that was sent. */
  private sql: string | undefined;
  private columns: readonly SqlColumn[] = [];
  /** The query that runs. */
  private running: SqlRun | undefined;
  /** A query runs, or a question comes before it. */
  private isBusy = false;
  private last: Pick<StatementReport, 'state' | 'time'> & { readonly problem?: string } = { state: 'waiting' };
  private isClosed = false;
  private runs = 0;
  private masks: readonly string[] = [];
  /** The question for them that counts. */
  private asking: Promise<readonly string[]> | undefined;

  constructor(
    private readonly host: PreviewHost,
    private readonly entry: PickedConnection,
    private readonly object: CatalogObject,
  ) {
    const { extensionUri, connections, memory, values } = host;
    this.session = new PreviewSession(async () => (await connections.sessionToRun(entry))?.session);
    this.panel = vscode.window.createWebviewPanel(PREVIEW_VIEW, labelOf(object).label, vscode.ViewColumn.Active, { retainContextWhenHidden: true });
    this.panel.iconPath = iconOf(extensionUri, object.kind);
    this.view = new ResultsView({
      kind: 'preview',
      extensionUri,
      memory,
      values,
      progress: vscode.ProgressLocation.Window,
      again: 'Refresh the preview',
      ready: () => this.sendAll(),
      request: (request) => this.answer(request),
      exported: () => this.isClosed && this.endSession(),
      masks: () => this.masks,
      posted: (message) => host.posted(message),
    });
    const { webview } = this.panel;
    this.panel.onDidDispose(() => {
      // the panel does not give it any more
      this.view.detach(webview);
      this.close();
    });
    this.view.attach(webview, (run) => host.report(run));
  }

  get isActive(): boolean {
    return this.panel.active;
  }

  dispose(): void {
    if (!this.isClosed) this.panel.dispose();
  }

  /** The tab is gone. An export goes on until its file is written. */
  private close(): void {
    this.isClosed = true;
    this.host.closed();
    void this.running?.cancel();
    this.endSession();
  }

  private endSession(): void {
    if (!this.view.shown?.exports.size) void this.session.close();
  }

  /** Shows the tab with the rows as they are now. `parameters`: those that the view has now. */
  async show(parameters: readonly ViewParameter[]): Promise<void> {
    this.panel.reveal();
    if (this.isBusy) return;
    const isSame = isSameForm(parameters, this.parameters);
    this.parameters = parameters;
    if (!isSame) [this.entered, this.arguments] = [undefined, undefined];
    void this.readMasks();
    if (parameters.length && !this.arguments) this.openForm();
    else await this.query(this.filters, this.order);
  }

  // ---- what the user does ---------------------------------------------------------------------------------------------

  private async answer(request: OtherRequest): Promise<void> {
    switch (request.type) {
      case 'query':
        // a refresh
        if (JSON.stringify([request.filters, request.order]) === JSON.stringify([this.filters, this.order])) void this.readMasks();
        return this.query(request.filters, request.order);
      case 'parameters':
        return this.isBusy ? undefined : this.openForm();
      case 'values':
        return this.takeValues(request.values);
      case 'cancel':
        return this.cancel();
      case 'openQuery':
        return this.openQuery();
      case 'limit':
        return void (await vscode.commands.executeCommand('workbench.action.openSettings', `hanasql.${ROW_LIMIT}`));
    }
  }

  private async cancel(): Promise<void> {
    if (this.running) return this.running.cancel();
    if (!this.form) return;
    // nothing to go back to
    if (!this.sql) return this.panel.dispose();
    this.form = undefined;
    this.sendForm();
    this.sendState();
  }

  private async openQuery(): Promise<void> {
    const built = this.sql === undefined ? this.build([], []) : { sql: this.sql };
    if (!('sql' in built)) return;
    await this.host.consoles.openWith(this.entry, `${format(this.session.textFor(built.sql), formatOptions(undefined), {}).trimEnd().replace(/;$/, '')};\n`);
  }

  // ---- input parameters (§3.1) --------------------------------------------------------------------------------------------

  private openForm(): void {
    this.form = { object: catalogName(this.object), fields: parameterFields(this.parameters, this.entered) };
    this.sendState();
    this.sendForm();
  }

  private async takeValues(values: readonly (string | null)[]): Promise<void> {
    const { form, parameters } = this;
    if (!form || values.length !== parameters.length) return;
    const passed = parameterArguments(parameters, values);
    if ('problems' in passed) {
      this.form = { ...form, fields: markedFields(parameters, values, passed.problems) };
      return this.sendForm();
    }
    this.entered = values;
    this.arguments = passed.arguments;
    this.form = undefined;
    this.sendForm();
    await this.query(this.filters, this.order);
  }

  // ---- query (§2, §4.1) -----------------------------------------------------------------------------------------------------

  private build(filters: readonly FilterView[], order: readonly SortView[]): ReturnType<typeof previewSql> {
    return previewSql({ object: this.object, arguments: this.arguments ?? [], filters, order, limit: this.limit }, this.columns);
  }

  private async query(filters: readonly FilterView[], order: readonly SortView[]): Promise<void> {
    if (this.isBusy || this.form || this.isClosed) return;
    this.limit = rowLimit();
    const built = this.build(filters, order);
    if ('problems' in built) return this.view.post({ type: 'problems', problems: built.problems });
    this.isBusy = true;
    try {
      if (!(await this.endExport()) || this.isClosed) return;
      [this.filters, this.order, this.sql] = [filters, order, built.sql];
      await this.view.shown?.sql.close();
      await this.run(built.sql);
    } finally {
      this.isBusy = false;
      this.running = undefined;
      if (this.isClosed) await this.session.close();
    }
  }

  private async run(text: string): Promise<void> {
    const { object } = this;
    const { connection } = this.entry;
    const sql = new SqlRun(this.session.forQuery(), [queryStatement(text)], { ask: async () => undefined, confirm: async () => false, changed: () => this.view.changed(run) });
    const run: ShownRun = {
      id: ++this.runs,
      sql,
      connection,
      name: connection.name,
      source: catalogName(object),
      lines: [1],
      sent: [],
      asked: new Set(),
      exports: new Set(),
      fileName: () => fileNameOf(object),
    };
    this.running = sql;
    this.last = { state: 'running' };
    this.sendState();
    await sql.start();
    this.running = undefined;
    if (this.isClosed) return;
    const [{ state, time, error }] = sql.reports;
    // the user left the login
    if (state === 'skipped' && !this.view.shown) return this.panel.dispose();
    this.last = { state: state === 'skipped' ? 'cancelled' : state, time, ...(error ? { problem: previewProblem(error, object, connection) } : {}) };
    this.sendState();
    if (state !== 'done') return;
    this.columns = sql.results[0]?.columns ?? [];
    this.view.show(run);
  }

  /** Asks whether to stop an export of the rows, which a new query closes. `false`: it goes on. */
  private async endExport(): Promise<boolean> {
    const { shown } = this.view;
    if (!shown?.exports.size) return true;
    const button = 'Stop It and Continue';
    const picked = await vscode.window.showWarningMessage(`The rows of ${catalogName(this.object)} are still being exported.`, { modal: true, detail: 'The next query closes the result that the export reads from. No file is written then.' }, button);
    if (picked !== button) return false;
    stopExports(shown);
    return true;
  }

  // ---- masks (`catalog.md` §6) ------------------------------------------------------------------------------------------------

  /** The rows do not wait for them. */
  private async readMasks(): Promise<void> {
    const asking = (this.asking = this.host.masks());
    const columns = await asking;
    if (this.asking !== asking || this.isClosed || (!columns.length && !this.masks.length)) return;
    this.masks = columns;
    this.sendMasks();
  }

  private sendMasks(): void {
    this.view.post({ type: 'masks', user: this.entry.connection.user, columns: this.masks });
  }

  // ---- what the page gets ---------------------------------------------------------------------------------------------------

  private sendAll(): void {
    this.sendState();
    if (this.masks.length) this.sendMasks();
    if (this.form) this.sendForm();
  }

  private sendForm(): void {
    this.view.post({ type: 'form', ...(this.form ? { form: this.form } : {}) });
  }

  private sendState(): void {
    const { name, role } = this.entry.connection;
    const { state, time, problem } = this.last;
    this.view.post({
      type: 'preview',
      object: catalogName(this.object),
      connection: name,
      role,
      state,
      ...(time === undefined ? {} : { time }),
      ...(problem === undefined ? {} : { problem }),
      filters: this.filters,
      order: this.order,
      limit: this.limit,
      parameters: this.parameters.length > 0,
    });
  }
}
