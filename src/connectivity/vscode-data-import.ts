/** Imports a CSV file into a table (`docs/specs/connectivity/data-import.md`). */
import * as path from 'node:path';
import * as vscode from 'vscode';
import { catalogName, keyOf } from './catalog';
import { canImport, type ImportTable } from './catalog-objects';
import { formOf, isCsvForm, readSample, sampleRows, widthOf, type CsvRow, type CsvSample } from './csv-file';
import { checkFile, hasHeader, isNeeded, matchColumns, planProblem, sendRows, type ImportCheck, type ImportOptions, type ImportPlan, type ImportProblem, type Matches } from './data-import';
import type { FromImport, ImportRequest, ImportView, ToImport } from './import-protocol';
import { importPage } from './import-page';
import { catalogKey } from './vscode-catalog-access';
import { iconOf, labelOf } from './vscode-catalog-tree';
import type { Connections, PickedConnection } from './vscode-connections';
import { reporting, type DataObject, type DataObjects } from './vscode-data-object';
import { firstNames, stopWith } from './vscode-export-file';
import { confirm } from './vscode-repository-access';
import { servePage } from './vscode-results';

const IMPORT_VIEW = 'hanasql.import';
const TITLE = 'Import Data';
/** The rows that the form shows, and the longest beginning of a value there. */
const SHOWN_ROWS = 3;
const SHOWN_LENGTH = 200;
/** The form gets the number of rows at most this often, in milliseconds. */
const PROGRESS_MS = 200;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const counted = (n: number, word: string): string => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

interface FormHost {
  readonly extensionUri: vscode.Uri;
  readonly connections: Pick<Connections, 'sessionToRun'>;
  log(line: string): void;
  /** Handles the errors of what the user does. */
  report(run: () => Promise<void>): Promise<void>;
  posted(message: ToImport): void;
  closed(): void;
  preview(data: DataObject): Promise<void>;
}

/** The file of a form, and how its rows are read. */
interface ChosenFile {
  readonly path: string;
  readonly sample: CsvSample;
  options: ImportOptions;
  rows: readonly CsvRow[];
  matches: Matches;
}

/** The tab with the form for one table (§5). */
class ImportForm {
  private readonly panel: vscode.WebviewPanel;
  private chosen: ChosenFile | undefined;
  private state: ImportView['state'] = 'ready';
  private problem: string | undefined;
  private problems: readonly ImportProblem[] = [];
  /** The page listens. */
  private isReady = false;
  /** What the form shows, for a page that listens only later. */
  private shown: ToImport | undefined;
  private isClosed = false;
  /** Ends the check or the import that runs. */
  private running: AbortController | undefined;
  private shownAt = 0;

  constructor(
    private readonly host: FormHost,
    private readonly entry: PickedConnection,
    /** As it is in the database now. */
    private table: ImportTable,
  ) {
    const { extensionUri } = host;
    const { object } = table;
    this.panel = vscode.window.createWebviewPanel(IMPORT_VIEW, `Import ${labelOf(object).label}`, vscode.ViewColumn.Active, { retainContextWhenHidden: true });
    this.panel.iconPath = iconOf(extensionUri, object.kind);
    this.panel.onDidDispose(() => {
      this.isClosed = true;
      // rows that are on their way have a notification of their own
      if (this.state === 'checking') this.running?.abort();
      host.closed();
    });
    servePage(this.panel.webview, extensionUri, importPage, (message: FromImport) => host.report(() => this.receive(message)));
  }

  /** A check or an import runs. */
  get isBusy(): boolean {
    return this.state !== 'ready';
  }

  reveal(): void {
    this.panel.reveal();
  }

  /** The extension ends. */
  dispose(): void {
    this.running?.abort();
    this.close();
  }

  private close(): void {
    if (!this.isClosed) this.panel.dispose();
  }

  // ---- file (§2.2, §3.1) --------------------------------------------------------------------------------------------------

  async take(file: string, table: ImportTable): Promise<void> {
    const sample = await readSample(file);
    if (this.isBusy || this.isClosed) return;
    const form = formOf(sample);
    const rows = sampleRows(sample, form);
    if (!rows.length) throw new Error(`${path.basename(file)} is empty.`);
    this.table = table;
    const header = hasHeader(rows, table.columns);
    this.chosen = { path: file, sample, options: { ...form, header, mode: 'insert' }, rows, matches: matchColumns(table.columns, rows[0].values, header) };
    [this.problem, this.problems] = [undefined, []];
    this.reveal();
    this.send();
  }

  /** What the page sent, when it can be used. */
  private accept(chosen: ChosenFile, options: ImportOptions, matches: Matches): void {
    const isKnown = isCsvForm(options) && typeof options.header === 'boolean' && ['insert', 'upsert'].includes(options.mode);
    const width = widthOf(chosen.rows);
    const fits = matches.length === this.table.columns.length && matches.every((at) => at === null || (Number.isInteger(at) && at >= 0 && at < width));
    if (!isKnown || !fits) throw new Error('the form sent something that is not understood.');
    const names = JSON.stringify(this.namesOf(chosen));
    chosen.matches = matches;
    chosen.options = options;
    chosen.rows = sampleRows(chosen.sample, options);
    // other columns than before
    if (JSON.stringify(this.namesOf(chosen)) !== names) chosen.matches = matchColumns(this.table.columns, chosen.rows[0]?.values ?? [], options.header);
  }

  private namesOf({ rows, options: { header } }: ChosenFile): string[] {
    const first = rows[0]?.values ?? [];
    return Array.from({ length: widthOf(rows) }, (_, i) => (header && first[i]) || `Column ${i + 1}`);
  }

  // ---- what the user does ---------------------------------------------------------------------------------------------------

  private async receive(message: FromImport): Promise<void> {
    if (message.type !== 'ready') return this.answer(message);
    this.isReady = true;
    if (this.shown) void this.panel.webview.postMessage(this.shown);
  }

  async answer(request: ImportRequest): Promise<void> {
    const { chosen } = this;
    if (request.type === 'cancel') return this.running ? this.running.abort() : this.isBusy ? undefined : this.close();
    if (!chosen || this.isBusy) return;
    this.accept(chosen, request.options, request.matches);
    [this.problem, this.problems] = [undefined, []];
    if (request.type === 'submit') await this.start(chosen);
    else this.send();
  }

  private async start({ path: file, options, matches, rows }: ChosenFile): Promise<void> {
    const plan: ImportPlan = { file, options, matches, table: this.table, width: widthOf(rows) };
    this.problem = planProblem(plan);
    if (this.problem !== undefined) return this.send();
    try {
      const checked = await this.check(plan);
      if (checked && (await this.isWanted(plan, checked))) await this.import(plan, checked);
    } catch (error) {
      this.fail(messageOf(error));
    } finally {
      this.running = undefined;
      this.state = 'ready';
      this.send();
    }
  }

  /** Reads the whole file before anything is sent (§3.3). `undefined` when the import does not go on. */
  private async check(plan: ImportPlan): Promise<ImportCheck | undefined> {
    this.state = 'checking';
    this.running = new AbortController();
    this.send();
    const checked = await checkFile(plan, this.running.signal, (rows) => this.sendProgress(rows));
    this.running = undefined;
    if (!checked || this.isClosed) return undefined;
    const { rows, problems, problemCount } = checked;
    if (!rows) this.fail('The file has no rows.');
    else if (problemCount) {
      this.problems = problems;
      this.fail(`${counted(problemCount, 'problem')} in the file. Nothing was sent.${problemCount > problems.length ? ` These are the first ${problems.length}.` : ''}`);
    } else return checked;
    return undefined;
  }

  /** Asks before rows go to a productive system, before digits are lost, and before masks can replace values. */
  private async isWanted({ options: { mode }, matches, table }: ImportPlan, { rows, cutCount, firstCut }: ImportCheck): Promise<boolean> {
    const { name, role, user } = this.entry.connection;
    const masked = mode === 'upsert' ? table.columns.filter((column, i) => column.masked && matches[i] !== null).map((column) => column.name) : [];
    const detail = [
      ...(role === 'productive' ? [`${name} is a productive system.${mode === 'upsert' ? ' Rows with the same key are replaced.' : ''}`] : []),
      ...(firstCut ? [`${counted(cutCount, 'number')} ${cutCount === 1 ? 'has' : 'have'} more digits than the column keeps, and the database cuts them. The first one: line ${firstCut.line}, ${firstCut.column}, ${firstCut.value}.`] : []),
      ...(masked.length ? [`The user ${user} gets masks instead of the real values: ${firstNames(masked)}. If the file has them too, they replace the real values.`] : []),
    ];
    return !detail.length || confirm(`Import ${counted(rows, 'row')} into ${catalogName(this.table.object)} on ${name}?`, detail.join('\n\n'), 'Import');
  }

  /** Sends the rows in a session of their own (§4). */
  private async import(plan: ImportPlan, checked: ImportCheck): Promise<void> {
    const { table, entry } = this;
    const name = catalogName(table.object);
    this.state = 'sending';
    this.send();
    const opened = await this.host.connections.sessionToRun(entry);
    // the user left the login
    if (!opened) return;
    const { session } = opened;
    const state = (this.running = new AbortController());
    let isDone: boolean;
    try {
      isDone = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Importing into ${name}\u2026`, cancellable: true }, (progress, token) => {
        let before = 0;
        return sendRows(session, plan, checked, stopWith(token, state), (rows) => {
          progress.report({ message: `${rows.toLocaleString('en-US')} of ${counted(checked.rows, 'row')}`, increment: ((rows - before) / checked.rows) * 100 });
          before = rows;
          this.sendProgress(rows);
        });
      });
    } finally {
      void session.close();
    }
    if (!isDone) {
      this.problem = 'The import was cancelled. Nothing was imported.';
      return;
    }
    this.close();
    const open = 'Preview Data';
    // not awaited: the message can stay for a long time
    void vscode.window
      .showInformationMessage(`SAP HANA: ${counted(checked.rows, 'row')} ${checked.rows === 1 ? 'was' : 'were'} imported into ${name}.`, open)
      .then((picked) => (picked === open ? this.host.preview({ entry, object: table.object }) : undefined));
  }

  /** Shows a failure in the form, and in a message when the user does not see the form. */
  private fail(problem: string): void {
    const name = catalogName(this.table.object);
    this.host.log(`${TITLE}: ${name}: ${problem}`);
    this.problem = problem;
    if (!this.isClosed && this.panel.visible) return;
    const open = 'Show Form';
    void vscode.window.showErrorMessage(`SAP HANA: the import into ${name}: ${problem}`, ...(this.isClosed ? [] : [open])).then((picked) => {
      if (picked === open && !this.isClosed) this.reveal();
    });
  }

  // ---- what the page gets ---------------------------------------------------------------------------------------------------

  private post(message: ToImport): void {
    if (this.isClosed) return;
    this.host.posted(message);
    if (this.isReady) void this.panel.webview.postMessage(message);
  }

  private sendProgress(rows: number): void {
    if (performance.now() - this.shownAt < PROGRESS_MS) return;
    this.shownAt = performance.now();
    this.post({ type: 'progress', rows });
  }

  private send(): void {
    const { chosen, table, entry, state, problem, problems } = this;
    if (!chosen) return;
    const { options, rows, matches } = chosen;
    const { name, role, user } = entry.connection;
    const first = rows.slice(options.header ? 1 : 0).slice(0, SHOWN_ROWS);
    this.shown = {
      type: 'import',
      object: catalogName(table.object),
      connection: name,
      user,
      role,
      file: path.basename(chosen.path),
      options,
      columns: table.columns.map((column) => ({ name: column.name, type: column.type, key: column.key, needed: isNeeded(column), masked: column.masked })),
      others: table.others,
      canReplace: table.columns.some(({ key }) => key),
      sources: this.namesOf(chosen),
      rows: first.map(({ values }) => values.map((value) => (value !== null && value.length > SHOWN_LENGTH ? `${value.slice(0, SHOWN_LENGTH)}\u2026` : value))),
      matches,
      state,
      ...(problem === undefined ? {} : { problem }),
      problems,
    };
    this.post(this.shown);
  }
}

let current: DataImports | undefined;
const messageListeners = new Set<(message: ToImport) => void>();

/** Reports every message to the forms: the host tests read them. */
export function onImportMessage(listener: (message: ToImport) => void): vscode.Disposable {
  messageListeners.add(listener);
  return new vscode.Disposable(() => messageListeners.delete(listener));
}

/** Hands a request to the form that was shown last, as its page sends it: the host tests use it. */
export const importRequest = async (request: ImportRequest): Promise<void> => current?.shownLast?.answer(request);

export class DataImports implements vscode.Disposable {
  private readonly forms = new Map<string, ImportForm>();
  private readonly commands: vscode.Disposable;
  shownLast: ImportForm | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly connections: Pick<Connections, 'sessionToRun'>,
    private readonly objects: DataObjects,
    private readonly preview: (data: DataObject) => Promise<void>,
    private readonly log: (line: string) => void,
  ) {
    current = this;
    this.commands = objects.register(TITLE, { file: 'hanasql.importData', node: 'hanasql.importCatalogData' }, log, (found) => this.open(found), { noun: 'table', kinds: ['table', 'synonym'], fits: canImport });
  }

  dispose(): void {
    this.commands.dispose();
    for (const form of [...this.forms.values()]) form.dispose();
  }

  private async open({ entry, object }: DataObject): Promise<void> {
    const found = await this.objects.ask(entry, async (catalog) => [await catalog.importTable(object)]);
    // the user left the login
    if (!found) return;
    const [table] = found;
    if (!table) throw new Error(`rows can only be imported into a table, and ${catalogName(object)} is none that the user ${entry.connection.user} may see.`);
    if (!table.columns.length) throw new Error(`no column of ${catalogName(table.object)} takes a value from a file.`);
    const key = `${catalogKey(entry)} ${keyOf(table.object)}`;
    const open = this.forms.get(key);
    if (open?.isBusy) return open.reveal();
    const [file] =
      (await vscode.window.showOpenDialog({
        title: `SAP HANA: Import into ${catalogName(table.object)}`,
        openLabel: 'Choose',
        defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
        filters: { CSV: ['csv', 'tsv', 'txt', 'gz'], 'All Files': ['*'] },
      })) ?? [];
    if (!file) return this.forms.get(key)?.reveal();
    if (file.scheme !== 'file') throw new Error('the file has to be in a folder of this computer or of the remote host.');
    const form = this.forms.get(key) ?? this.newForm(key, entry, table);
    this.shownLast = form;
    try {
      await form.take(file.fsPath, table);
    } catch (error) {
      if (!open) form.dispose();
      throw error;
    }
  }

  private newForm(key: string, entry: PickedConnection, table: ImportTable): ImportForm {
    const form: ImportForm = new ImportForm(
      {
        extensionUri: this.extensionUri,
        connections: this.connections,
        log: this.log,
        report: (run) => reporting(TITLE, this.log, run),
        posted: (message) => messageListeners.forEach((listener) => listener(message)),
        closed: () => {
          this.forms.delete(key);
          if (this.shownLast === form) this.shownLast = undefined;
        },
        preview: this.preview,
      },
      entry,
      table,
    );
    this.forms.set(key, form);
    return form;
  }
}
