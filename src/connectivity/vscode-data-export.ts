/** Writes all rows of a table or view to a file (`docs/specs/connectivity/data-export.md`). */
import * as vscode from 'vscode';
import { catalogName, keyOf } from './catalog';
import { allRowsSql, countSql, previewProblem, queryStatement } from './data-preview';
import { readOptions, type ExportOptions } from './export-formats';
import { countIn } from './export-progress';
import type { FieldView, FromResults, ResultsRequest, ToResults } from './results-protocol';
import { SqlRun, unlessStopped, type RunHost } from './sql-run';
import { isSameForm, markedFields, parameterArguments, parameterFields, type ViewParameter } from './view-parameters';
import { catalogKey } from './vscode-catalog-access';
import { iconOf, labelOf } from './vscode-catalog-tree';
import type { Connections } from './vscode-connections';
import { fileNameOf, reporting, type DataObject, type DataObjects } from './vscode-data-object';
import { chooseTarget, keepOptions, lastOptions, maskNote, showWritten, writeTarget, type ExportTarget } from './vscode-export-file';
import { openPage } from './vscode-results';

const EXPORT_VIEW = 'hanasql.export';
const TITLE = 'Export Data';

/** The query of an export has no `?` and changes nothing. */
const NO_QUESTIONS: RunHost = { ask: async () => undefined, confirm: async () => false, changed: () => undefined };

/** What the user wants to have in a file. */
interface Wanted {
  readonly sql: string;
  /** The query for the number of its rows. */
  readonly count: string;
  readonly options: ExportOptions;
  readonly target: ExportTarget;
  /** The columns that show the user masks. */
  readonly masks: Promise<readonly string[]>;
}

/** The values for the parameters of a view. */
interface Entered {
  readonly parameters: readonly ViewParameter[];
  readonly values: readonly (string | null)[];
}

interface FormHost {
  readonly extensionUri: vscode.Uri;
  /** Has the last options of an export. */
  readonly memory: vscode.Memento;
  /** What was entered for the last export of the object. */
  readonly entered: () => Entered | undefined;
  /** Handles the errors of what the user does. */
  report(run: () => Promise<void>): Promise<void>;
  posted(message: ToResults): void;
  closed(): void;
  masks(): Promise<readonly string[]>;
  start(wanted: Wanted, entered: Entered): Promise<void>;
}

/** The tab with the form for one object (§2). */
class ExportForm {
  private readonly panel: vscode.WebviewPanel;
  private parameters: readonly ViewParameter[] | undefined;
  private fields: readonly FieldView[] = [];
  private options: ExportOptions;
  /** The page listens. */
  private isReady = false;
  /** What the form shows, for a page that listens only later. */
  private shown: ToResults | undefined;
  private masks: Promise<readonly string[]> = Promise.resolve([]);
  /** What the page shows of them. */
  private shownMasks: ToResults | undefined;
  private isClosed = false;
  /** A dialog for the file is open. */
  private isAsking = false;

  constructor(
    private readonly host: FormHost,
    private readonly data: DataObject,
  ) {
    const { extensionUri, memory } = host;
    const { object } = data;
    this.options = lastOptions(memory);
    this.panel = vscode.window.createWebviewPanel(EXPORT_VIEW, `Export ${labelOf(object).label}`, vscode.ViewColumn.Active, { retainContextWhenHidden: true });
    this.panel.iconPath = iconOf(extensionUri, object.kind);
    this.panel.onDidDispose(() => {
      this.isClosed = true;
      host.closed();
    });
    openPage(this.panel.webview, extensionUri, 'export', (message) => host.report(() => this.receive(message)));
  }

  dispose(): void {
    if (!this.isClosed) this.panel.dispose();
  }

  /** `parameters`: those that the view has now. What was typed stays when it fits them. */
  show(parameters: readonly ViewParameter[]): void {
    this.panel.reveal();
    void this.readMasks();
    if (this.parameters && isSameForm(this.parameters, parameters)) return;
    this.parameters = parameters;
    const entered = this.host.entered();
    this.fields = parameterFields(parameters, entered && isSameForm(entered.parameters, parameters) ? entered.values : undefined);
    this.send();
  }

  /** The form does not wait for them. */
  private async readMasks(): Promise<void> {
    const masks = (this.masks = this.host.masks());
    const columns = await masks;
    // the form was opened again in the meantime
    if (this.masks !== masks || this.isClosed || (!columns.length && !this.shownMasks)) return;
    this.shownMasks = { type: 'masks', user: this.data.entry.connection.user, columns };
    this.host.posted(this.shownMasks);
    if (this.isReady) void this.panel.webview.postMessage(this.shownMasks);
  }

  private send(): void {
    const { object, entry } = this.data;
    const { name, role } = entry.connection;
    this.shown = { type: 'export', object: catalogName(object), connection: name, role, options: this.options, fields: this.fields };
    this.host.posted(this.shown);
    if (this.isReady) void this.panel.webview.postMessage(this.shown);
  }

  private async receive(message: FromResults): Promise<void> {
    if (message.type !== 'ready') return this.answer(message);
    this.isReady = true;
    for (const shown of [this.shown, this.shownMasks]) if (shown) void this.panel.webview.postMessage(shown);
  }

  async answer(request: ResultsRequest): Promise<void> {
    if (request.type === 'cancel') this.dispose();
    else if (request.type === 'exportData') await this.submit(request.options, request.values);
  }

  private async submit(chosen: ExportOptions, values: readonly (string | null)[]): Promise<void> {
    const { parameters = [], data, host } = this;
    if (this.isAsking || this.isClosed || values.length !== parameters.length) return;
    this.options = readOptions(chosen);
    await keepOptions(host.memory, this.options);
    const passed = parameterArguments(parameters, values);
    const hadProblems = this.fields.some(({ problem }) => problem !== undefined);
    this.fields = markedFields(parameters, values, 'problems' in passed ? passed.problems : []);
    if (hadProblems || 'problems' in passed) this.send();
    if ('problems' in passed) return;
    const { object } = data;
    this.isAsking = true;
    let target: ExportTarget | undefined;
    try {
      target = await chooseTarget(this.options.format, { fileName: fileNameOf(object), source: catalogName(object) });
    } finally {
      this.isAsking = false;
    }
    if (!target || this.isClosed) return;
    this.dispose();
    await host.start({ sql: allRowsSql(object, passed.arguments), count: countSql(object, passed.arguments), options: this.options, target, masks: this.masks }, { parameters, values });
  }
}

let current: DataExports | undefined;
const messageListeners = new Set<(message: ToResults) => void>();

/** Reports every message to the forms: the host tests read them. */
export function onExportMessage(listener: (message: ToResults) => void): vscode.Disposable {
  messageListeners.add(listener);
  return new vscode.Disposable(() => messageListeners.delete(listener));
}

/** Hands a request to the form that was shown last, as its page sends it: the host tests use it. */
export const exportRequest = async (request: ResultsRequest): Promise<void> => current?.shownLast?.answer(request);

export class DataExports implements vscode.Disposable {
  private readonly forms = new Map<string, ExportForm>();
  /** What was entered for each view, until the window closes. */
  private readonly entered = new Map<string, Entered>();
  private readonly running = new Set<AbortController>();
  private readonly commands: vscode.Disposable;
  shownLast: ExportForm | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly connections: Pick<Connections, 'sessionOf' | 'sessionToRun'>,
    private readonly objects: DataObjects,
    private readonly memory: vscode.Memento,
    private readonly log: (line: string) => void,
  ) {
    current = this;
    this.commands = objects.register(TITLE, { file: 'hanasql.exportData', node: 'hanasql.exportCatalogData' }, log, (found) => this.open(found));
  }

  dispose(): void {
    this.commands.dispose();
    for (const form of [...this.forms.values()]) form.dispose();
    for (const state of this.running) state.abort();
  }

  private async open(data: DataObject): Promise<void> {
    const { entry, object } = data;
    const parameters = await this.objects.ask(entry, (catalog) => catalog.previewParameters(object));
    // the user left the login
    if (!parameters) return;
    const key = `${catalogKey(entry)} ${keyOf(object)}`;
    const form = this.forms.get(key) ?? this.newForm(key, data);
    this.shownLast = form;
    form.show(parameters);
  }

  private newForm(key: string, data: DataObject): ExportForm {
    const form: ExportForm = new ExportForm(
      {
        extensionUri: this.extensionUri,
        memory: this.memory,
        entered: () => this.entered.get(key),
        report: (run) => reporting(TITLE, this.log, run),
        posted: (message) => messageListeners.forEach((listener) => listener(message)),
        closed: () => {
          this.forms.delete(key);
          if (this.shownLast === form) this.shownLast = undefined;
        },
        masks: () => this.objects.masksOf(data, this.log),
        start: (wanted, entered) => {
          this.entered.set(key, entered);
          return this.write(data, wanted);
        },
      },
      data,
    );
    this.forms.set(key, form);
    return form;
  }

  /** Reads the rows in a session of their own, straight into the file (§3). */
  private async write({ entry, object }: DataObject, { sql, count, options, target, masks }: Wanted): Promise<void> {
    const opened = await this.connections.sessionToRun(entry);
    // the user left the login
    if (!opened) return;
    const { session } = opened;
    const rows = (signal: AbortSignal): Promise<number | undefined> => countIn(async () => (await this.connections.sessionOf(entry, true))?.session, count, signal);
    const state = new AbortController();
    this.running.add(state);
    try {
      const written = await writeTarget(target, options, catalogName(object), state, async (begin, request) => {
        const run = new SqlRun(session, [queryStatement(sql)], NO_QUESTIONS, undefined, 0);
        await unlessStopped(run.start(), request.signal);
        if (request.signal.aborted) return undefined;
        const [{ error }] = run.reports;
        if (error) throw new Error(previewProblem(error, object, entry.connection, 'Write the query in an SQL console, and export its result.'));
        const [{ id, columns }] = run.results;
        return run.export(id, begin({ title: labelOf(object).label, columns, rows }), request);
      });
      if (written) showWritten(target, options, written, maskNote(await masks));
    } finally {
      this.running.delete(state);
      void session.close();
    }
  }
}
