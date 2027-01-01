/** The SQL consoles in VS Code: their editors, commands, status bar item and the questions at the end (`docs/specs/connectivity/sql-console.md`). */
import * as vscode from 'vscode';
import { escapeIcons } from './connection-choice';
import { loginOf, type Connection } from './connection-settings';
import { findStatements } from './run-statements';
import type { SqlConnection } from './sql';
import { CONSOLE_SCHEME, gapAfter, KeptTexts, SqlConsole, type HistoryEntry } from './sql-console';
import type { RunAccess } from './sql-run';
import type { Connections, PickedConnection } from './vscode-connections';

const KEEP_TEXT = 'console.keepText';
/** The console in the active editor does not commit by itself. */
const MANUAL_COMMIT = 'hanasql.consoleManualCommit';
/** VS Code writes a backup to the disk 1000 ms after a change that is not saved. */
const SAVE_MS = 300;
/** The same for a text that VS Code would trim at the cursor: most users type on before that. */
const SAVE_TRIMMED_MS = 700;
/** An editor that moves to another group or window is there again before this time. */
const MOVE_MS = 100;
/** The most characters of a statement in the history. */
const HISTORY_LENGTH = 120;
const OUTCOMES = { done: 'check', failed: 'error', cancelled: 'circle-slash', running: 'sync' } as const;

/** The end of a statement ends its transaction (§2.2). */
export const ROLLS_BACK = 'The database also rolls back the earlier changes that are not committed.';

const END_SESSION = 'End Session';

/** What the runs of a console do. */
export interface ConsoleRuns {
  activityOf(entry: OpenConsole): 'running' | 'exporting' | undefined;
  /** Ends a statement and the exports, and resolves once the run is over. */
  stop(entry: OpenConsole): Promise<void>;
  /** The session ended: the results have no more rows. */
  release(entry: OpenConsole): void;
}

export interface OpenConsole {
  readonly uri: vscode.Uri;
  /** `DEV 1` */
  readonly name: string;
  readonly sql: SqlConsole;
  /** As it was when the session opened. */
  connection?: Connection;
}

interface MemoryFile {
  readonly content: Uint8Array;
  readonly mtime: number;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const isConsole = ({ scheme }: vscode.Uri): boolean => scheme === CONSOLE_SCHEME;
const consoleTabs = (): { readonly tab: vscode.Tab; readonly uri: vscode.Uri }[] =>
  vscode.window.tabGroups.all.flatMap(({ tabs }) => tabs.flatMap((tab) => (tab.input instanceof vscode.TabInputText && isConsole(tab.input.uri) ? [{ tab, uri: tab.input.uri }] : [])));

/** The consoles whose text is being saved without the user. */
const beingSaved = new Set<string>();

/** Whether the formatter has to leave the text alone: a console saves itself while the user types (§1.1). */
export const savesItself = ({ uri }: vscode.TextDocument): boolean => beingSaved.has(uri.toString());

/** VS Code would take away the spaces or empty lines in front of a cursor when it saves the text. */
function isTrimmedAtCursor({ document, selections }: vscode.TextEditor): boolean {
  const settings = vscode.workspace.getConfiguration('files', document);
  const [spaces, lines] = [settings.get<boolean>('trimTrailingWhitespace'), settings.get<boolean>('trimFinalNewlines')];
  if (!spaces && !lines) return false;
  const text = document.getText();
  // one empty line stays at the end
  const last = document.positionAt(text.trimEnd().length).line + 1;
  return selections.some(({ active }) => (spaces && active.character > document.lineAt(active).text.trimEnd().length) || (lines && active.line > last));
}

/** The files of the consoles, which are nowhere but in memory (§1.1). */
class ConsoleFiles implements vscode.FileSystemProvider {
  private readonly files = new Map<string, MemoryFile>();
  private readonly changed = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile = this.changed.event;

  constructor(private readonly written: (uri: vscode.Uri, text: string) => void) {}

  has(uri: vscode.Uri): boolean {
    return this.files.has(uri.toString());
  }

  set(uri: vscode.Uri, text: string): void {
    this.files.set(uri.toString(), { content: new TextEncoder().encode(text), mtime: Date.now() });
  }

  drop(uri: vscode.Uri): void {
    this.files.delete(uri.toString());
  }

  /**
   * Takes the text of an editor before it is saved: closing the editor reads the file again. With another time of the
   * change, VS Code would find a conflict when it saves the text.
   */
  draft(uri: vscode.Uri, text: string): void {
    const file = this.files.get(uri.toString());
    if (file) this.files.set(uri.toString(), { ...file, content: new TextEncoder().encode(text) });
  }

  textOf(uri: vscode.Uri): string | undefined {
    const file = this.files.get(uri.toString());
    return file && new TextDecoder().decode(file.content);
  }

  private file(uri: vscode.Uri): MemoryFile {
    const file = this.files.get(uri.toString());
    if (!file) throw vscode.FileSystemError.FileNotFound(uri);
    return file;
  }

  watch(): vscode.Disposable {
    return new vscode.Disposable(() => undefined);
  }

  stat(uri: vscode.Uri): vscode.FileStat {
    if (uri.path === '/') return { type: vscode.FileType.Directory, ctime: 0, mtime: 0, size: 0 };
    const { content, mtime } = this.file(uri);
    return { type: vscode.FileType.File, ctime: 0, mtime, size: content.length };
  }

  readFile(uri: vscode.Uri): Uint8Array {
    return this.file(uri).content;
  }

  writeFile(uri: vscode.Uri, content: Uint8Array): void {
    this.files.set(uri.toString(), { content, mtime: Date.now() });
    this.written(uri, new TextDecoder().decode(content));
  }

  readDirectory(): [string, vscode.FileType][] {
    return [];
  }

  createDirectory(uri: vscode.Uri): void {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  delete(uri: vscode.Uri): void {
    throw vscode.FileSystemError.NoPermissions(uri);
  }

  rename(uri: vscode.Uri): void {
    throw vscode.FileSystemError.NoPermissions(uri);
  }
}

export class SqlConsoles implements vscode.Disposable {
  private readonly files = new ConsoleFiles((uri, text) => this.kept.set(uri.toString(), text));
  /** By URI, also those that were closed: they can be opened again. */
  private readonly consoles = new Map<string, OpenConsole>();
  private readonly status = vscode.window.createStatusBarItem('hanasql.console', vscode.StatusBarAlignment.Right, 99);
  private readonly kept: KeptTexts;
  private readonly saving = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly disposables: vscode.Disposable[];
  private readonly sessionEnded = new vscode.EventEmitter<OpenConsole>();
  /** The session of a console is gone. */
  readonly onDidEndSession = this.sessionEnded.event;
  private runs: ConsoleRuns = { activityOf: () => undefined, stop: async () => undefined, release: () => undefined };
  /** The questions about closed consoles come one after the other. */
  private closing: Promise<void> = Promise.resolve();

  constructor(
    private readonly connections: Pick<Connections, 'forEntry' | 'entryFor' | 'sessionToRun' | 'sessionOf' | 'selectForConsole' | 'followName'>,
    state: vscode.Memento,
    private readonly log: (line: string) => void,
  ) {
    this.kept = new KeptTexts(state, () => vscode.workspace.getConfiguration('hanasql').get<boolean>(KEEP_TEXT, false));
    this.status.name = 'SAP HANA SQL Console';
    this.status.command = 'hanasql.showConsoleActions';
    /** A command for the console in the active editor, or the one whose title was clicked. */
    const command = (name: string, run: (entry: OpenConsole) => unknown): vscode.Disposable =>
      vscode.commands.registerCommand(`hanasql.${name}`, (clicked?: unknown) =>
        this.report(async () => {
          const entry = clicked instanceof vscode.Uri ? this.of(clicked) : this.active();
          if (!entry) throw new Error('open an SQL console first.');
          await run(entry);
        }),
      );
    this.disposables = [
      this.status,
      vscode.workspace.registerFileSystemProvider(CONSOLE_SCHEME, this.files, { isCaseSensitive: true }),
      connections.forEntry('openConsole', 'Open SQL Console', (entry) => this.openWith(entry)),
      command('commitConsole', (entry) => this.endTransaction(entry, 'COMMIT')),
      command('rollBackConsole', (entry) => this.endTransaction(entry, 'ROLLBACK')),
      command('toggleAutoCommit', (entry) => this.toggleAutoCommit(entry)),
      command('showConsoleHistory', (entry) => this.showHistory(entry)),
      command('renewConsoleSession', (entry) => this.renew(entry)),
      command('showConsoleActions', (entry) => this.showActions(entry)),
      vscode.window.onDidChangeActiveTextEditor(() => this.show()),
      vscode.window.tabGroups.onDidChangeTabs(({ opened, closed }) => {
        // closing it deleted the text that is kept
        for (const { input } of opened) if (input instanceof vscode.TabInputText && this.files.has(input.uri)) this.kept.set(input.uri.toString(), this.files.textOf(input.uri)!);
        for (const { input } of closed) if (input instanceof vscode.TabInputText && isConsole(input.uri)) this.closed(input.uri);
      }),
      vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
        if (!isConsole(document.uri) || !contentChanges.length) return;
        this.files.draft(document.uri, document.getText());
        this.saveSoon(document);
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration(`hanasql.${KEEP_TEXT}`)) this.keepAll();
      }),
    ];
    this.restore();
    this.show();
  }

  dispose(): void {
    for (const timer of this.saving.values()) clearTimeout(timer);
    for (const { sql } of this.consoles.values()) void sql.close().catch(() => undefined);
    for (const disposable of this.disposables) disposable.dispose();
    this.sessionEnded.dispose();
  }

  /** Tells what the runs of the consoles do. */
  use(runs: ConsoleRuns): void {
    this.runs = runs;
  }

  private async report(run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      if (error instanceof vscode.CancellationError) return;
      this.log(`SQL console: ${messageOf(error)}`);
      void vscode.window.showErrorMessage(`SAP HANA: ${messageOf(error)}`);
    }
  }

  // ---- editors (§1) -------------------------------------------------------------------------------------------------

  /** The console of a document, also of one that VS Code restored. */
  of(uri: vscode.Uri): OpenConsole | undefined {
    if (!isConsole(uri)) return undefined;
    const key = uri.toString();
    const known = this.consoles.get(key);
    if (known) return known;
    const name = uri.path.slice(1).replace(/\.sql$/, '');
    const entry: OpenConsole = {
      uri,
      name,
      sql: new SqlConsole({
        open: async () => {
          const opened = await this.connections.sessionToRun(this.connectionOf(entry));
          if (opened) entry.connection = opened.connection;
          return opened?.session;
        },
        openSecond: () => this.openSecond(entry),
        mayEnd: (reason) => this.mayEnd(entry, reason),
        offerEnd: () => this.offerEnd(entry),
        changed: () => this.show(),
        lost: (hadChanges) => {
          this.sessionEnded.fire(entry);
          this.runs.release(entry);
          if (hadChanges) void vscode.window.showWarningMessage(`SAP HANA: the session of ${name} has ended. The database rolls back the changes that were not committed.`);
        },
      }),
    };
    this.consoles.set(key, entry);
    return entry;
  }

  private active(): OpenConsole | undefined {
    const uri = vscode.window.activeTextEditor?.document.uri;
    return uri && this.of(uri);
  }

  private connectionOf({ uri, name }: OpenConsole): PickedConnection {
    const entry = this.connections.entryFor(uri);
    if (!entry) throw new Error(`the connection of ${name} is no longer in the settings.`);
    return entry;
  }

  /** Opens a console of the connection with `text` in it. */
  async openWith(connection: PickedConnection, text = ''): Promise<void> {
    const { name } = connection.connection;
    const pathOf = (n: number): vscode.Uri => vscode.Uri.from({ scheme: CONSOLE_SCHEME, path: `/${name.replace(/[\\/]/g, '_')} ${n}.sql`, query: name });
    let n = 1;
    // an editor of the window before can still be there
    while (this.files.has(pathOf(n)) || consoleTabs().some(({ uri }) => uri.toString() === pathOf(n).toString())) n++;
    const uri = pathOf(n);
    // from now on, the name is taken
    this.files.set(uri, text);
    const entry = this.of(uri)!;
    let isOpen = false;
    try {
      isOpen = await entry.sql.connect();
    } finally {
      if (!isOpen) this.forget(entry);
    }
    if (!isOpen) return;
    this.connections.followName(uri);
    this.connections.selectForConsole(uri, connection);
    try {
      await this.reveal(entry);
    } catch (error) {
      // nobody could close it
      await entry.sql.close();
      this.forget(entry);
      throw error;
    }
  }

  private forget({ uri }: OpenConsole): void {
    this.consoles.delete(uri.toString());
    this.files.drop(uri);
  }

  private async reveal({ uri }: OpenConsole): Promise<vscode.TextEditor> {
    const document = await vscode.workspace.openTextDocument(uri);
    // another extension can have taken the suffix
    if (document.languageId !== 'hanasql') await vscode.languages.setTextDocumentLanguage(document, 'hanasql');
    const viewColumn = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString())?.viewColumn;
    return vscode.window.showTextDocument(document, { preview: false, viewColumn });
  }

  // ---- text (§1.1) --------------------------------------------------------------------------------------------------

  private saveSoon(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    const start = (ms: number, run: () => void): void => {
      clearTimeout(this.saving.get(key));
      this.saving.set(key, setTimeout(() => {
        this.saving.delete(key);
        if (document.isDirty && !document.isClosed) run();
      }, ms));
    };
    const save = (): void => void this.save(document);
    start(SAVE_MS, () => (this.isTrimmed(document) ? start(SAVE_TRIMMED_MS - SAVE_MS, save) : save()));
  }

  /** The user is in the document, and saving it would change what was just typed. */
  private isTrimmed(document: vscode.TextDocument): boolean {
    const editor = vscode.window.activeTextEditor;
    return editor?.document === document && isTrimmedAtCursor(editor);
  }

  /** Saves the text, and leaves what the user is typing as it is. */
  private async save(document: vscode.TextDocument): Promise<void> {
    const key = document.uri.toString();
    // The command leaves out all actions on save. It has no parameter for the file and saves the active one, whatever that
    // is when it arrives: it is only used when nothing else keeps the text.
    if (this.isTrimmed(document)) {
      await vscode.commands.executeCommand('workbench.action.files.saveWithoutFormatting');
      if (vscode.window.activeTextEditor?.document === document) return;
    }
    if (!document.isDirty || document.isClosed || this.saving.has(key)) return;
    beingSaved.add(key);
    try {
      await document.save();
    } finally {
      beingSaved.delete(key);
    }
  }

  private keepAll(): void {
    this.kept.replace(consoleTabs().map(({ uri }) => [uri.toString(), this.files.textOf(uri) ?? '']));
  }

  /** Gives the editors that VS Code restored their text, and closes those that have none. */
  private restore(): void {
    const stale: vscode.Tab[] = [];
    for (const { tab, uri } of consoleTabs()) {
      // only the extension was started again: the editor still has its text
      const document = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
      const text = document?.getText() ?? this.kept.of(uri.toString());
      if (text === undefined) {
        stale.push(tab);
        continue;
      }
      this.files.set(uri, text);
      this.connections.followName(uri);
    }
    this.keepAll();
    if (stale.length) void vscode.window.tabGroups.close(stale, true);
  }

  // ---- session (§2) -------------------------------------------------------------------------------------------------

  /** The session for a run. Asks before it replaces one that was lost. `undefined`: nothing runs, also when the console was closed meanwhile. */
  async sessionFor(entry: OpenConsole, forPlans = false): Promise<{ readonly session: RunAccess; readonly connection: Connection } | undefined> {
    const { sql, name } = entry;
    if (sql.state === 'lost') {
      const button = 'Open New Session and Run';
      const detail = 'Its temporary tables and session variables are gone, and changes that were not committed are rolled back. The new session starts without them.';
      if ((await vscode.window.showWarningMessage(`The session of ${name} has ended.`, { modal: true, detail }, button)) !== button) return undefined;
    }
    if (this.isGone(entry.uri) || !(await sql.connect()) || this.isGone(entry.uri)) return undefined;
    return { session: forPlans ? sql.forPlans() : sql.forRun(), connection: this.asSetNow(entry) };
  }

  /** The connection of the session, with the role that the settings have now. */
  private asSetNow({ uri, connection }: OpenConsole): Connection {
    const now = this.connections.entryFor(uri)?.connection;
    // for another system, the role says nothing about this one
    return now && loginOf(now) === loginOf(connection!) ? { ...connection!, role: now.role } : connection!;
  }

  private async openSecond(entry: OpenConsole): Promise<SqlConnection> {
    const now = this.connectionOf(entry);
    // the number of the session means another one there
    if (loginOf(now.connection) !== loginOf(entry.connection!)) throw new Error('the settings of the connection are other ones now.');
    const opened = await this.connections.sessionOf(now, true);
    if (!opened) throw new Error('the password of the connection is not stored.');
    return opened.session;
  }

  /** What the end of the session takes away. */
  private lossOf({ sql }: OpenConsole): string {
    return `Temporary tables, session variables${sql.hasChanges ? ' and the changes that are not committed' : ''} are lost then.`;
  }

  private async offerEnd(entry: OpenConsole): Promise<boolean> {
    // not modal: the statement can end at any moment
    const text = `SAP HANA: the database has not cancelled the statement in ${entry.name} yet. You can wait, or end the session of the console. ${this.lossOf(entry)}`;
    return (await vscode.window.showWarningMessage(text, END_SESSION)) === END_SESSION;
  }

  private async mayEnd(entry: OpenConsole, reason: unknown): Promise<boolean> {
    const detail = `It needs a second session of the same user: ${messageOf(reason)}\n\nEnding the session of the console stops the statement as well. ${this.lossOf(entry)}`;
    const picked = await vscode.window.showWarningMessage(`The statement in ${entry.name} could not be cancelled alone.`, { modal: true, detail }, END_SESSION);
    if (picked !== END_SESSION) throw new vscode.CancellationError();
    return true;
  }

  private async renew(entry: OpenConsole): Promise<void> {
    if (!(await this.end(entry, 'Renew'))) return;
    await entry.sql.connect();
  }

  /** Asks about a statement that runs and about changes, and ends the session. `false`: it goes on. */
  private async end(entry: OpenConsole, why: 'Close' | 'Renew'): Promise<boolean> {
    const { name, sql } = entry;
    const activity = this.runs.activityOf(entry);
    if (activity) {
      const button = `Stop It and ${why}`;
      const text = activity === 'running' ? `SQL is still running in ${name}.` : `A result of ${name} is still being exported.`;
      if ((await vscode.window.showWarningMessage(text, { modal: true, detail: activity === 'running' && sql.hasChanges ? ROLLS_BACK : undefined }, button)) !== button) return false;
      await this.runs.stop(entry);
    }
    if (sql.hasChanges && !(await this.settleChanges(entry, 'The session ends after that.'))) return false;
    this.runs.release(entry);
    await sql.close();
    this.sessionEnded.fire(entry);
    return true;
  }

  // ---- debugger (`sqlscript-debugger.md` §2) -------------------------------------------------------------------------

  /** The console with this name, or the active one without a name. */
  find(name?: string): OpenConsole | undefined {
    return name === undefined ? this.active() : this.opened().find((entry) => entry.name === name);
  }

  /** The consoles that have an editor. */
  opened(): OpenConsole[] {
    return consoleTabs().flatMap(({ uri }) => this.of(uri) ?? []);
  }

  /** The session of a console for the debugger, which needs sessions of the same user next to it. `undefined`: the user cancelled. */
  async toDebug(entry: OpenConsole): Promise<{ readonly id: string; readonly connection: PickedConnection } | undefined> {
    if (!(await this.sessionFor(entry))) return undefined;
    const connection = this.connectionOf(entry);
    if (loginOf(connection.connection) !== loginOf(entry.connection!)) throw new Error('the settings of the connection are other ones now. Open a new session for the console first.');
    const { id } = entry.sql;
    return id === undefined ? undefined : { id, connection };
  }

  // ---- transactions (§3) --------------------------------------------------------------------------------------------

  /** Asks what to do with the changes that are not committed. `false`: nothing was done. */
  private async settleChanges({ name, sql }: OpenConsole, detail: string): Promise<boolean> {
    const [commit, rollBack] = ['Commit', 'Roll Back'];
    const picked = await vscode.window.showWarningMessage(`${name} has changes that are not committed.`, { modal: true, detail }, commit, rollBack);
    if (picked === undefined) return false;
    // the session can end while the question is open, and the database rolls back then
    if (picked === rollBack && !sql.hasChanges) return true;
    await sql.endTransaction(picked === commit ? 'COMMIT' : 'ROLLBACK');
    return true;
  }

  private needIdle(entry: OpenConsole): void {
    if (this.runs.activityOf(entry) === 'running') throw new Error(`a statement still runs in ${entry.name}.`);
  }

  private async endTransaction(entry: OpenConsole, how: 'COMMIT' | 'ROLLBACK'): Promise<void> {
    this.needIdle(entry);
    await entry.sql.endTransaction(how);
    vscode.window.setStatusBarMessage(`$(check) ${escapeIcons(entry.name)}: ${how === 'COMMIT' ? 'committed' : 'rolled back'}`, 3000);
  }

  private async toggleAutoCommit(entry: OpenConsole): Promise<void> {
    const { sql } = entry;
    this.needIdle(entry);
    if (sql.hasChanges && !(await this.settleChanges(entry, 'Auto-commit is turned on after that.'))) return;
    sql.setAutoCommit(!sql.autoCommit);
  }

  private show(): void {
    const entry = this.active();
    void vscode.commands.executeCommand('setContext', MANUAL_COMMIT, entry !== undefined && !entry.sql.autoCommit);
    if (!entry) return this.status.hide();
    const { state, schema, hasChanges, autoCommit } = entry.sql;
    const mode = hasChanges ? 'Not Committed' : autoCommit ? 'Auto-Commit' : 'Manual Commit';
    this.status.text = state === 'open' ? `${escapeIcons(schema ?? '')} \u00b7 ${mode}` : state === 'lost' ? 'Session Ended' : 'No Session';
    const about = {
      new: 'The next run opens a session.',
      lost: 'The session has ended. The next run asks for a new one.',
      open: `Current schema: ${schema}\n${hasChanges ? 'There are changes that are not committed.' : autoCommit ? 'The database commits each statement.' : 'Changes wait for a commit.'}`,
    }[state];
    this.status.tooltip = `SAP HANA SQL console ${entry.name}\n${about}`;
    this.status.accessibilityInformation = { label: this.status.tooltip.replace(/\n/g, ', '), role: 'button' };
    this.status.backgroundColor = hasChanges || state === 'lost' ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    this.status.show();
  }

  private async showActions(entry: OpenConsole): Promise<void> {
    const { sql } = entry;
    const manual = sql.state === 'open' && !sql.autoCommit;
    const actions = [
      ...(manual ? [{ label: '$(check) Commit', command: 'commitConsole' }, { label: '$(discard) Roll Back', command: 'rollBackConsole' }] : []),
      { label: sql.autoCommit ? '$(unlock) Turn Auto-Commit Off' : '$(lock) Turn Auto-Commit On', command: 'toggleAutoCommit' },
      { label: '$(debug-alt) Debug', command: 'debugConsole' },
      { label: '$(history) Show History\u2026', command: 'showConsoleHistory' },
      { label: '$(debug-disconnect) Open New Session', command: 'renewConsoleSession' },
    ];
    const picked = await vscode.window.showQuickPick(actions, { title: `SAP HANA: ${entry.name}` });
    if (picked) await vscode.commands.executeCommand(`hanasql.${picked.command}`, entry.uri);
  }

  // ---- closing (§3.2) -----------------------------------------------------------------------------------------------

  private isGone(uri: vscode.Uri): boolean {
    return !consoleTabs().some((other) => other.uri.toString() === uri.toString());
  }

  private closed(uri: vscode.Uri): void {
    // an editor without a text was only left over
    const entry = this.files.has(uri) ? this.of(uri) : undefined;
    if (!entry) return;
    this.closing = this.closing.then(() =>
      this.report(async () => {
        // a move to another group closes it there first
        await new Promise((resolve) => setTimeout(resolve, MOVE_MS));
        if (!this.isGone(uri)) return;
        let isEnded = false;
        try {
          isEnded = await this.end(entry, 'Close');
        } finally {
          if (isEnded) this.kept.drop(uri.toString());
          else await this.reveal(entry);
        }
      }),
    );
  }

  // ---- history (§4) -------------------------------------------------------------------------------------------------

  private async showHistory(entry: OpenConsole): Promise<void> {
    const { history } = entry.sql;
    if (!history.length) return void vscode.window.showInformationMessage(`SAP HANA: nothing ran in ${entry.name} yet.`);
    const items = history.map((h: HistoryEntry) => ({
      label: `$(${OUTCOMES[h.state as keyof typeof OUTCOMES]}) ${escapeIcons(h.text.replace(/\s+/g, ' ').slice(0, HISTORY_LENGTH))}`,
      description: `${h.at.toLocaleTimeString()}${h.time === undefined ? '' : ` \u00b7 ${Math.round(h.time).toLocaleString('en-US')} ms`}`,
      text: h.text,
    }));
    const picked = await vscode.window.showQuickPick(items, { title: `SAP HANA: Statements of ${entry.name}`, placeHolder: 'Choose a statement to select it in the console', matchOnDescription: true });
    if (picked) await this.selectStatement(entry, picked.text);
  }

  /** Selects a statement in the console, and adds it at the end when it is not there. */
  private async selectStatement(entry: OpenConsole, statement: string): Promise<void> {
    const editor = await this.reveal(entry);
    const { document } = editor;
    // as the document writes its line ends
    const text = statement.replace(/\r\n|\r|\n/g, document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n');
    const all = document.getText();
    // the same text can be a part of a longer statement
    let start = findStatements(all).statements.filter((s) => s.text === text).pop()?.start;
    if (start === undefined) {
      const end = document.positionAt(all.trimEnd().length);
      await editor.edit((edit) => edit.replace(new vscode.Range(end, document.positionAt(all.length)), `${gapAfter(all)}${text};\n`));
      start = document.getText().lastIndexOf(text);
    }
    editor.selection = new vscode.Selection(document.positionAt(start), document.positionAt(start + text.length));
    editor.revealRange(editor.selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }
}
