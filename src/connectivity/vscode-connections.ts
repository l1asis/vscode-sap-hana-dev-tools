/**
 * The connections to SAP HANA databases in VS Code: the commands that add, change, remove, test and select them, and the
 * status bar item for the connection of the active editor (`docs/specs/connectivity/connections.md` §2, §4, §5).
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BindingFiles } from './binding-files';
import { activeConnection, escapeIcons, statusOf, type ActiveConnection } from './connection-choice';
import { ConnectionError, toContainerError } from './connection-error';
import {
  addressOf,
  allConnections,
  asHdiUser,
  credentialKey,
  hdiLoginOf,
  hdiOf,
  loginOf,
  parseConnection,
  readConnections,
  serverOf,
  tlsWarning,
  toSetting,
  updatedSetting,
  usedKeys,
  xsClassicOf,
  type Connection,
  type ConnectionEntry,
  type ConnectionLists,
  type Place,
  type ResolveBinding,
} from './connection-settings';
import { CredentialStore, isEmpty, type Credentials } from './credential-store';
import { readDatabaseInfo } from './database-info';
import { readContainerStatus } from './hdi-container';
import { openConnection } from './open-connection';
import { openRepository, type OpenRepository } from './open-repository';
import { CONSOLE_SCHEME } from './sql-console';
import type { LastingSession, SqlConnection } from './sql';
import { askImport, showImported } from './vscode-connection-import';
import { ConnectionNode } from './vscode-connection-view';
import { askNewConnection, showConnectionForm, type Draft, type FormActions } from './vscode-connection-form';
import { askServiceBinding, BINDING_TITLE, warnAboutGit } from './vscode-service-binding';

const SECTION = 'hanasql';
const LIST = 'connections';
const DEFAULT = 'defaultConnection';
/** The choices per file in the state of the workspace: the name of a connection by URI. */
const CHOICES = 'hanasql.connectionOfFile';
/** Set in the global state once a password was stored, so that the start of the extension reads no secret without need. */
const HAS_PASSWORDS = 'hanasql.hasPasswords';

const TARGET: Readonly<Record<Place, vscode.ConfigurationTarget>> = {
  user: vscode.ConfigurationTarget.Global,
  workspace: vscode.ConfigurationTarget.Workspace,
};

/** An entry of the settings with a valid connection. */
export type PickedConnection = ConnectionEntry & { readonly connection: Connection };

/** A session with the connection that it was opened for, as its service binding is now. */
export interface OpenSession {
  readonly session: SqlConnection;
  readonly connection: Connection;
}

/** As {@link OpenSession}, for {@link Connections.sessionToRun}. */
export interface RunSession extends OpenSession {
  readonly session: LastingSession;
}

/** The user selected a connection for a file. */
export interface Selection {
  readonly uri: vscode.Uri;
  readonly entry: PickedConnection;
}

/** Where the secrets for one login come from, and what happens to them after it. */
interface CredentialSource {
  get(): Promise<Credentials>;
  /** The login worked with these. */
  accept(credentials: Credentials): Promise<void>;
  /** The login was refused because of this one. */
  refuse(which: keyof Credentials): Promise<void>;
}

const REFUSED: Partial<Record<ConnectionError['kind'], keyof Credentials>> = {
  credentials: 'password',
  // the old password would be refused once it is changed
  'password-change': 'password',
  'proxy-login': 'proxyPassword',
  'xsc-login': 'xscPassword',
};

/** The user of the connection, or the one of its HDI container. */
type SqlUser = 'connection' | 'hdi';

/**
 * The secret that a login was refused for. XS Classic says nothing about the password of the database, and the one of a
 * service binding is in its file.
 */
function refusedBy({ kind }: ConnectionError, connection: Connection, by: SqlUser = 'connection'): keyof Credentials | undefined {
  if (kind === 'xsc-login' && !xsClassicOf(connection)?.ownUser) return undefined;
  const refused = REFUSED[kind];
  if (refused !== 'password') return refused;
  if (connection.binding) return undefined;
  return by === 'hdi' && hdiOf(connection)?.ownUser ? 'hdiPassword' : 'password';
}

/** The secrets of a connection with a service binding: the passwords of its users come from the file and are not kept. */
const withFile = (source: CredentialSource, file: Credentials): CredentialSource => ({
  get: async () => ({ ...(await source.get()), ...file }),
  accept: async ({ proxyPassword }) => (proxyPassword ? source.accept({ proxyPassword }) : undefined),
  refuse: (which) => source.refuse(which),
});

/** The paths of the service bindings in one list of the settings, also those of entries with a problem. */
const bindingFilesIn = (list: unknown): string[] =>
  (Array.isArray(list) ? (list as { binding?: { file?: unknown } | null }[]) : []).flatMap((raw) => (typeof raw?.binding?.file === 'string' && raw.binding.file.trim() ? raw.binding.file.trim() : []));

const nameIn = (raw: unknown): unknown => (typeof raw === 'object' && raw !== null && 'name' in raw && typeof raw.name === 'string' ? raw.name.trim() : undefined);

export class Connections implements vscode.Disposable {
  private readonly store: CredentialStore;
  private readonly status = vscode.window.createStatusBarItem('hanasql.connection', vscode.StatusBarAlignment.Right, 100);
  /** The sessions for the repositories, by the key of the secrets. They stay open for the next command. */
  private readonly repositories = new Map<string, OpenRepository>();
  /** The logins under way: a command and the view can need the same one. */
  private readonly openings = new Map<string, Promise<OpenRepository | undefined>>();
  /** The choices for unsaved documents, which end with them. */
  private readonly untitled = new Map<string, string>();
  /** The connections of consoles that got another name since. */
  private readonly renamedConsoles = new Map<string, string>();
  private readonly knownConsoles = new Map<string, vscode.Uri>();
  private readonly files = new BindingFiles(() =>
    (vscode.workspace.workspaceFolders ?? []).filter(({ uri }) => uri.scheme === 'file').map(({ name, uri }) => ({ name, path: uri.fsPath })),
  );
  /** The watchers of the files with service bindings, by their paths. */
  private readonly watchers = new Map<string, vscode.Disposable>();
  /** The files that Git was asked about in this window. */
  private readonly checkedByGit = new Set<string>();
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[];
  /** The entries may be others now. */
  readonly onDidChange = this.changed.event;
  private readonly choiceChanged = new vscode.EventEmitter<void>();
  /** The choice for a file, or the default, may be another one now. */
  readonly onDidChangeChoice = this.choiceChanged.event;
  private readonly selected = new vscode.EventEmitter<Selection>();
  /** After a command that selects a connection for a file. */
  readonly onDidSelect = this.selected.event;
  /** What the tooltip of the status bar says about the catalog of a connection. */
  private catalogText: (entry: PickedConnection) => string | undefined = () => undefined;

  constructor(
    private readonly context: Pick<vscode.ExtensionContext, 'secrets' | 'workspaceState' | 'globalState'>,
    private readonly languages: ReadonlySet<string>,
    private readonly log: (line: string) => void,
  ) {
    this.store = new CredentialStore(context.secrets);
    this.status.name = 'SAP HANA Connection';
    this.status.command = 'hanasql.selectConnection';
    const refresh = (): void => this.showStatus();
    const command = (name: string, run: () => Promise<void>): vscode.Disposable => vscode.commands.registerCommand(`hanasql.${name}`, () => this.report(run));
    const forEntry = this.forEntry.bind(this);
    this.disposables = [
      this.status,
      this.changed,
      this.choiceChanged,
      this.selected,
      command('addConnection', async () => void (await this.add())),
      command('addConnectionFromBinding', async () => void (await this.addFromBinding())),
      command('importConnections', () => this.import()),
      forEntry('editConnection', 'Edit Connection', (entry) => this.edit(entry)),
      forEntry('removeConnection', 'Remove Connection', (entry) => this.remove(entry)),
      forEntry('testConnection', 'Test Connection', (entry) => this.test(entry)),
      forEntry('useConnection', 'Use Connection for Active File', (entry) => this.useForActiveFile(entry)),
      forEntry('copyConnectionAddress', 'Copy Connection Address', async ({ connection }) => vscode.env.clipboard.writeText(serverOf(connection))),
      command('selectConnection', () => this.select()),
      vscode.window.onDidChangeActiveTextEditor(refresh),
      // also after a change of the language of a document
      vscode.workspace.onDidOpenTextDocument(refresh),
      vscode.workspace.onDidCloseTextDocument((document) => this.untitled.delete(document.uri.toString())),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.refresh()),
      // the paths of the files start there
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.refresh()),
      new vscode.Disposable(() => this.watchers.forEach((watcher) => watcher.dispose())),
      vscode.workspace.onDidChangeConfiguration((event) => {
        // changes in the settings by hand as well
        const list = event.affectsConfiguration(`${SECTION}.${LIST}`);
        if (list) for (const key of this.repositories.keys()) if (!this.usedKeys().has(key)) this.repositories.delete(key);
        if (list) this.refresh();
        else if (event.affectsConfiguration(`${SECTION}.${DEFAULT}`)) {
          refresh();
          this.choiceChanged.fire();
        }
      }),
    ];
    this.showStatus();
    this.watchFiles();
    void this.removeOldPasswords().catch((error: unknown) => this.log(`The passwords of removed connections could not be deleted: ${String(error)}`));
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
  }

  /** Registers a command for one connection: the one of the node in the view, or the one that the user picks. */
  forEntry(name: string, title: string, run: (entry: PickedConnection) => Promise<void>): vscode.Disposable {
    return vscode.commands.registerCommand(`hanasql.${name}`, (node?: unknown) =>
      this.report(() => (node instanceof ConnectionNode ? this.runOrOpenSettings(node.entry, run) : this.withPicked(title, run))),
    );
  }

  // ---- settings and choices ---------------------------------------------------------------------------------------

  private lists(): ConnectionLists {
    const inspected = vscode.workspace.getConfiguration(SECTION).inspect<unknown>(LIST);
    return { user: inspected?.globalValue, workspace: inspected?.workspaceValue };
  }

  entries(): ConnectionEntry[] {
    return readConnections(this.lists(), vscode.workspace.isTrusted, this.resolve);
  }

  private readonly resolve: ResolveBinding = (ref, place) => this.files.service(ref, place);

  private usedKeys(): Set<string> {
    return usedKeys(this.lists(), this.resolve);
  }

  /** The entries, or what their files have, are others now. */
  private refresh(): void {
    this.watchFiles();
    this.showStatus();
    this.changed.fire();
  }

  /** Watches the files of the service bindings. A login reads its file anyway, so the watchers serve the view alone. */
  private watchFiles(): void {
    const lists = this.lists();
    const places = vscode.workspace.isTrusted ? (['workspace', 'user'] as const) : (['user'] as const);
    const files = new Set(places.flatMap((place) => bindingFilesIn(lists[place]).flatMap((file) => this.files.pathOf(file, place) ?? [])));
    for (const [file, watcher] of this.watchers) {
      if (files.has(file)) continue;
      watcher.dispose();
      this.watchers.delete(file);
    }
    for (const file of files) {
      if (this.watchers.has(file)) continue;
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.dirname(file)), path.basename(file)));
      const changed = (): void => this.refresh();
      this.watchers.set(file, vscode.Disposable.from(watcher, watcher.onDidCreate(changed), watcher.onDidChange(changed), watcher.onDidDelete(changed)));
    }
  }

  /** Warns once in a window when Git does not ignore the file of a service binding. */
  private checkGit({ binding }: Connection, place: Place): void {
    const file = binding && this.files.pathOf(binding.file, place);
    if (!file || this.checkedByGit.has(file)) return;
    this.checkedByGit.add(file);
    void warnAboutGit(file).catch((error: unknown) => this.log(`Git could not be asked about ${file}: ${String(error)}`));
  }

  private choiceOf(uri: vscode.Uri): string | undefined {
    const key = uri.toString();
    if (uri.scheme === CONSOLE_SCHEME) return this.renamedConsoles.get(key) ?? uri.query;
    return uri.scheme === 'untitled' ? this.untitled.get(key) : this.context.workspaceState.get<Record<string, string>>(CHOICES, {})[key];
  }

  private async choose(uri: vscode.Uri, name: string | undefined): Promise<void> {
    const key = uri.toString();
    if (uri.scheme === 'untitled') {
      if (name === undefined) this.untitled.delete(key);
      else this.untitled.set(key, name);
    } else {
      const { [key]: _, ...others } = this.context.workspaceState.get<Record<string, string>>(CHOICES, {});
      await this.context.workspaceState.update(CHOICES, name === undefined ? others : { ...others, [key]: name });
    }
    this.choiceChanged.fire();
  }

  /** A console keeps its connection when that gets a new name, also while no editor has it. */
  followName(uri: vscode.Uri): void {
    this.knownConsoles.set(uri.toString(), uri);
  }

  /** The connection of a new console was picked: the editor can use its catalog. */
  selectForConsole(uri: vscode.Uri, entry: PickedConnection): void {
    this.selected.fire({ uri, entry });
  }

  /** As {@link choose}, for a command that does only this. */
  private async selectFor(uri: vscode.Uri, name: string): Promise<void> {
    await this.choose(uri, name);
    const entry = this.entryFor(uri);
    if (entry) this.selected.fire({ uri, entry });
  }

  private defaultFor(uri: vscode.Uri): string | undefined {
    const config = vscode.workspace.getConfiguration(SECTION, uri);
    const value = vscode.workspace.isTrusted ? config.get<unknown>(DEFAULT) : config.inspect<unknown>(DEFAULT)?.globalValue;
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  /** The connection that the features use for a file. */
  activeFor(uri: vscode.Uri): ActiveConnection | undefined {
    return activeConnection(this.entries(), this.choiceOf(uri), this.defaultFor(uri));
  }

  /** As {@link activeFor}, with the place of its setting. */
  entryFor(uri: vscode.Uri): PickedConnection | undefined {
    const entries = this.entries();
    const active = activeConnection(entries, this.choiceOf(uri), this.defaultFor(uri));
    return active && entries.find((entry): entry is PickedConnection => entry.connection === active.connection);
  }

  /** Shows `text` about the catalog of a connection in the status bar, or nothing. Call it again when the text changes. */
  showCatalogText(text: (entry: PickedConnection) => string | undefined): void {
    this.catalogText = text;
    this.showStatus();
  }

  private showStatus(): void {
    const document = vscode.window.activeTextEditor?.document;
    if (!document || !this.languages.has(document.languageId) || this.entries().length === 0) {
      this.status.hide();
      return;
    }
    const entry = this.entryFor(document.uri);
    const { text, tooltip, productive } = statusOf(this.activeFor(document.uri), entry && this.catalogText(entry));
    this.status.text = text;
    this.status.tooltip = tooltip;
    this.status.backgroundColor = productive ? new vscode.ThemeColor('statusBarItem.errorBackground') : undefined;
    this.status.accessibilityInformation = { label: tooltip.replace(/\n/g, ', '), role: 'button' };
    this.status.show();
  }

  // ---- secrets ----------------------------------------------------------------------------------------------------

  /** The settings that hold a connection, for the cleanup: those of this computer or remote host, or of this workspace. */
  private scopeOf(place: Place): string {
    if (place === 'user') return `user@${vscode.env.remoteName ?? 'local'}`;
    return `workspace@${(vscode.workspace.workspaceFile ?? vscode.workspace.workspaceFolders?.[0]?.uri)?.toString() ?? ''}`;
  }

  private async keep(connection: Connection, place: Place, credentials: Credentials): Promise<void> {
    if (isEmpty(credentials)) return;
    await this.context.globalState.update(HAS_PASSWORDS, true);
    await this.store.set(credentialKey(connection), this.scopeOf(place), credentials);
  }

  /** Deletes the secrets of a connection that was changed or removed, unless another one has the same key. */
  private async drop(connection: Connection): Promise<void> {
    const key = credentialKey(connection);
    if (this.usedKeys().has(key)) return;
    this.repositories.delete(key);
    await this.store.delete(key);
  }

  /** Deletes the secrets of connections that were removed in the settings by hand. */
  private async removeOldPasswords(): Promise<void> {
    if (!vscode.workspace.isTrusted || !this.context.globalState.get<boolean>(HAS_PASSWORDS)) return;
    await this.store.prune([this.scopeOf('user'), this.scopeOf('workspace')], this.usedKeys());
  }

  private stored(connection: Connection, place: Place): CredentialSource {
    const key = credentialKey(connection);
    return {
      get: () => this.store.get(key),
      accept: (credentials) => this.keep(connection, place, credentials),
      refuse: (which) => this.store.forget(key, which),
    };
  }

  /** The connection and its secrets for a login. Those of a service binding are read from the file now. */
  private ready(connection: Connection, place: Place, source: CredentialSource): { readonly connection: Connection; readonly source: CredentialSource } {
    const { binding, name } = connection;
    if (!binding) return { connection, source };
    this.needTrust(connection);
    const service = this.files.service(binding, place, true);
    if ('problem' in service) throw new ConnectionError('settings', `${name}: ${service.problem}.`);
    const parsed = parseConnection(toSetting(connection), () => service, place);
    if ('problem' in parsed) throw new ConnectionError('settings', `${name}: ${parsed.problem}.`);
    this.checkGit(connection, place);
    return { connection: parsed, source: withFile(source, service.credentials) };
  }

  // ---- opening ----------------------------------------------------------------------------------------------------

  private askPassword(connection: Connection, prompt: string): Thenable<string | undefined> {
    return vscode.window.showInputBox({
      title: `SAP HANA: Connect to ${connection.name}`,
      prompt,
      password: true,
      ignoreFocusOut: true,
      validateInput: (typed) => (typed ? undefined : 'Enter the password.'),
    });
  }

  /**
   * Opens a session of one of the two users with one login, and asks for a missing password first. `undefined` when the
   * user cancels; every other failure is a `ConnectionError`. The caller closes the session. `quiet`: nothing is asked, and
   * a missing password gives `undefined` as well.
   */
  private async login(connection: Connection, source: CredentialSource, by: SqlUser = 'connection', quiet = false, exactValues = false): Promise<LastingSession | undefined> {
    const target = by === 'hdi' ? asHdiUser(connection) : connection;
    const kind = by === 'hdi' && hdiOf(connection)?.ownUser ? 'hdiPassword' : 'password';
    const { user, proxy } = target;
    this.needTrust(connection);
    const known = await source.get();
    if (quiet && (!known[kind] || (proxy?.user && !known.proxyPassword))) return undefined;
    const password = known[kind] ?? (await this.askPassword(connection, `Password of ${user} at ${addressOf(connection)}`));
    if (!password) return undefined;
    const proxyPassword = proxy?.user ? known.proxyPassword ?? (await this.askPassword(connection, `Password of ${proxy.user} for the proxy ${proxy.host}:${proxy.port}`)) : undefined;
    if (proxy?.user && !proxyPassword) return undefined;
    return this.attempt(connection, source, { [kind]: password, proxyPassword }, (_, signal) => openConnection(target, { password, proxyPassword }, { signal, exactValues }), by, quiet);
  }

  /** As {@link login}, for the XS Classic repository of a connection. */
  private async loginToRepository(connection: Connection, source: CredentialSource): Promise<OpenRepository | undefined> {
    const access = xsClassicOf(connection);
    this.needTrust(connection);
    const known = await source.get();
    const kind = access?.ownUser ? 'xscPassword' : 'password';
    const password = known[kind] ?? (await this.askPassword(connection, `Password of ${access?.user} for XS Classic at ${access?.url}`));
    if (!password) return undefined;
    return this.attempt(connection, source, { [kind]: password }, (credentials, signal) => openRepository(connection, credentials, signal));
  }

  /** The XS Classic repository of a connection, with one login for all commands. `undefined` when the user cancels. */
  async repositoryOf({ connection, place }: PickedConnection): Promise<OpenRepository | undefined> {
    this.needTrust(connection);
    const key = credentialKey(connection);
    const known = this.repositories.get(key);
    if (known) return known;
    let opening = this.openings.get(key);
    if (!opening) {
      opening = this.loginToRepository(connection, this.stored(connection, place)).finally(() => this.openings.delete(key));
      this.openings.set(key, opening);
    }
    const open = await opening;
    if (open) this.repositories.set(key, open);
    return open;
  }

  /** The server refused a login that worked before: the next command logs in again, with another password when XS Classic has its own. */
  async refuseRepository(connection: Connection): Promise<void> {
    const key = credentialKey(connection);
    this.repositories.delete(key);
    if (xsClassicOf(connection)?.ownUser) await this.store.forget(key, 'xscPassword');
  }

  /**
   * The connection with XS Classic for a command on files. Asks when no file has one; the answer is kept for a single
   * file. `undefined` when the user cancels.
   */
  xsClassicFor(uris: readonly vscode.Uri[]): Promise<PickedConnection | undefined> {
    return this.connectionFor(uris, (connection) => xsClassicOf(connection) !== undefined, 'Connection for the XS Classic Repository', {
      what: 'an XS Classic address',
      add: 'Add it with SAP HANA: Edit Connection…',
      addFirst: 'Add one with SAP HANA: Add Connection…',
    });
  }

  /** As {@link xsClassicFor}, for the HDI container of a connection. */
  hdiFor(uris: readonly vscode.Uri[]): Promise<PickedConnection | undefined> {
    return this.connectionFor(uris, (connection) => hdiOf(connection) !== undefined, 'Connection with the HDI Container', {
      what: 'an HDI container',
      add: 'Select another one for the file, or add the container with SAP HANA: Add Connection from Service Binding…',
      addFirst: 'Add one with SAP HANA: Add Connection from Service Binding…',
    });
  }

  /** As {@link xsClassicFor}, for a command that works with every connection. */
  anyFor(uris: readonly vscode.Uri[]): Promise<PickedConnection | undefined> {
    return this.connectionFor(uris, () => true, 'Connection for the Database Catalog');
  }

  /** As {@link anyFor}, to run SQL on it. */
  toRunOn(uri: vscode.Uri): Promise<PickedConnection | undefined> {
    return this.connectionFor([uri], () => true, 'Connection to Run SQL On');
  }

  /** Logs in as the user of the HDI container. `undefined` when the user cancels. The caller closes the session. */
  hdiSessionOf(entry: PickedConnection): Promise<OpenSession | undefined> {
    return this.sessionFor(entry, 'hdi');
  }

  /** As {@link hdiSessionOf}, for the user of the connection. `quiet`: `undefined` without a stored password. */
  sessionOf(entry: PickedConnection, quiet = false): Promise<OpenSession | undefined> {
    return this.sessionFor(entry, 'connection', quiet);
  }

  /** As {@link sessionOf}, for SQL whose results the user sees: its values have all digits. */
  sessionToRun(entry: PickedConnection): Promise<RunSession | undefined> {
    return this.sessionFor(entry, 'connection', false, true);
  }

  private async sessionFor({ connection: given, place }: PickedConnection, by: SqlUser, quiet = false, exactValues = false): Promise<RunSession | undefined> {
    const { connection, source } = this.ready(given, place, this.stored(given, place));
    const session = await this.login(connection, source, by, quiet, exactValues);
    return session && { session, connection };
  }

  /** `need`: what `isUsable` asks for, and how to add it. */
  private async connectionFor(uris: readonly vscode.Uri[], isUsable: (connection: Connection) => boolean, title: string, need?: { readonly what: string; readonly add: string; readonly addFirst: string }): Promise<PickedConnection | undefined> {
    const names = [...new Set(uris.flatMap((uri) => this.activeFor(uri)?.connection.name ?? []))];
    if (names.length > 1) throw new Error(`the files have different connections: ${names.join(', ')}. Choose files with the same one.`);
    const entries = this.entries().filter((entry): entry is PickedConnection => entry.connection !== undefined);
    if (names.length) {
      const picked = entries.find(({ connection }) => connection.name === names[0])!;
      if (!isUsable(picked.connection)) throw new Error(`the connection ${names[0]} does not have ${need?.what}. ${need?.add}`);
      return picked;
    }
    const usable = entries.filter(({ connection }) => isUsable(connection));
    if (!usable.length) throw new Error(need ? `no connection has ${need.what}. ${need.addFirst}` : 'there is no connection yet. Add one with SAP HANA: Add Connection….');
    const item = await vscode.window.showQuickPick(this.itemsOf(usable), { title: `SAP HANA: ${title}`, matchOnDescription: true });
    if (!item) return undefined;
    const { entry } = item;
    if (uris.length === 1) {
      await this.choose(uris[0], entry.connection.name);
      this.showStatus();
    }
    return entry;
  }

  private needTrust({ name }: Connection): void {
    if (!vscode.workspace.isTrusted) throw new ConnectionError('settings', `${name}: no connection is opened in Restricted Mode. Trust the workspace first.`);
  }

  /** One login with a progress that can be cancelled. Tells `source` what became of the secrets. */
  private async attempt<T>(
    connection: Connection,
    source: CredentialSource,
    credentials: Credentials,
    open: (credentials: Credentials, signal: AbortSignal) => Promise<T>,
    by: SqlUser = 'connection',
    quiet = false,
  ): Promise<T | undefined> {
    const { name } = connection;
    try {
      const opened = await vscode.window.withProgress(
        { location: quiet ? vscode.ProgressLocation.Window : vscode.ProgressLocation.Notification, title: `Connecting to ${name}…`, cancellable: !quiet },
        async (_progress, token) => {
          const abort = new AbortController();
          const listener = token.onCancellationRequested(() => abort.abort(new vscode.CancellationError()));
          try {
            return await open(credentials, abort.signal);
          } finally {
            listener.dispose();
          }
        },
      );
      await source.accept(credentials);
      return opened;
    } catch (error) {
      if (error instanceof vscode.CancellationError) return undefined;
      if (error instanceof ConnectionError) {
        const cause = error.cause instanceof Error ? error.cause.message : error.message;
        this.log(`Connection ${name}: ${error.kind}: ${cause}`);
        const refused = refusedBy(error, connection, by);
        if (refused) await source.refuse(refused);
      }
      throw error;
    }
  }

  /** Opens and closes a session and shows the result. Every new attempt is a click of the user. */
  private async tryOut(given: Connection, place: Place, secrets: CredentialSource, edit?: () => Promise<void>): Promise<void> {
    /** What the database answered. It is not asked again when only the HDI container or XS Classic fails. */
    let database: string | undefined;
    let container: string | undefined;
    for (;;) {
      try {
        const { connection, source } = this.ready(given, place, secrets);
        if (database === undefined) {
          const session = await this.login(connection, source);
          if (!session) return;
          database = await this.describeDatabase(session);
        }
        if (connection.hdi && container === undefined) {
          const session = await this.login(connection, source, 'hdi');
          container = session ? await this.describeContainer(session, connection) : ' The HDI container was not tested.';
        }
        const opened = connection.xsClassic && (await this.loginToRepository(connection, source));
        this.showResult(connection, database, container ?? '', opened);
        return;
      } catch (error) {
        if (!(error instanceof ConnectionError)) throw error;
        const again = refusedBy(error, given) ? 'Enter Password' : undefined;
        const change = edit ? 'Edit Connection' : undefined;
        const text = `SAP HANA: ${error.message}${database === undefined ? '' : ' The login to the database works.'}`;
        const picked = await vscode.window.showErrorMessage(text, ...[again, change].filter((button) => button !== undefined));
        if (picked === undefined) return;
        if (picked === change) return edit?.();
      }
    }
  }

  /** Reads what the session leads to, and closes it. */
  private async describeDatabase(session: SqlConnection): Promise<string> {
    try {
      const { databaseName, version } = await readDatabaseInfo(session);
      return `database ${databaseName}, version ${version}`;
    } catch (error) {
      return `the version could not be read: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      await session.close();
    }
  }

  /** Calls the API of the HDI container, because a login alone says nothing about its privileges. Closes the session. */
  private async describeContainer(session: SqlConnection, connection: Connection): Promise<string> {
    const { container, user } = hdiOf(connection)!;
    try {
      await readContainerStatus(session, container);
      return ` HDI container ${container} works with ${user}.`;
    } catch (error) {
      throw toContainerError(error, connection);
    } finally {
      await session.close();
    }
  }

  private showResult(connection: Connection, database: string, container: string, opened: OpenRepository | undefined): void {
    const warning = tlsWarning(connection);
    const xsClassic = opened ? ` XS Classic works: SAP HANA REST API ${opened.info.version}.` : connection.xsClassic ? ' XS Classic was not tested.' : '';
    const text = `SAP HANA: ${connection.name} works: ${database}.${container}${xsClassic}`;
    // not awaited: the form goes on
    if (warning) void vscode.window.showWarningMessage(`${text} Warning: ${warning}.`);
    else void vscode.window.showInformationMessage(text);
  }

  // ---- commands ---------------------------------------------------------------------------------------------------

  private async report(run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      void vscode.window.showErrorMessage(`SAP HANA: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private itemsOf<T extends ConnectionEntry>(entries: readonly T[]): (vscode.QuickPickItem & { entry: T })[] {
    return entries.map((entry) => {
      const { connection, label, problem, place } = entry;
      const where = place === 'workspace' ? 'workspace settings' : 'user settings';
      if (!connection) return { label: `$(warning) ${escapeIcons(label)}`, description: `not valid: ${problem}`, detail: `Open the ${where}`, entry };
      const warning = tlsWarning(connection);
      return {
        label: escapeIcons(label),
        description: escapeIcons(`${connection.user} at ${addressOf(connection)}`),
        detail: `${connection.role === 'productive' ? '$(warning) ' : ''}${connection.role}${warning ? ` · $(unlock) ${warning}` : ''} · ${where}`,
        entry,
      };
    });
  }

  /** Lets the user pick a connection. An entry with a problem leads to the settings. */
  private async withPicked(title: string, run: (entry: PickedConnection) => Promise<void>): Promise<void> {
    const entries = this.entries();
    if (entries.length === 0) {
      const add = 'Add Connection';
      if ((await vscode.window.showInformationMessage('SAP HANA: there is no connection yet.', add)) === add) await this.add();
      return;
    }
    const picked = await vscode.window.showQuickPick(this.itemsOf(entries), { title: `SAP HANA: ${title}`, matchOnDescription: true });
    if (picked) await this.runOrOpenSettings(picked.entry, run);
  }

  private async runOrOpenSettings(entry: ConnectionEntry, run: (entry: PickedConnection) => Promise<void>): Promise<void> {
    const { connection } = entry;
    if (connection) await run({ ...entry, connection });
    else await vscode.commands.executeCommand(entry.place === 'user' ? 'workbench.action.openSettingsJson' : 'workbench.action.openWorkspaceSettingsFile');
  }

  /** Writes the list of one place: `after` replaces the connection `before`, is added without one, or removes it when missing. */
  private async write(place: Place, before: Connection | undefined, after: Connection | undefined): Promise<void> {
    const list = this.lists()[place];
    const raw: unknown[] = Array.isArray(list) ? [...(list as unknown[])] : [];
    const at = before ? raw.findIndex((element) => nameIn(element) === before.name) : raw.length;
    if (at < 0) throw new Error(`the connection ${before?.name} is no longer in the settings.`);
    raw.splice(at, 1, ...(after ? [updatedSetting(raw[at], after)] : []));
    await vscode.workspace.getConfiguration(SECTION).update(LIST, raw.length ? raw : undefined, TARGET[place]);
  }

  private formActions(original?: { readonly connection: Connection; readonly stored: Credentials }): FormActions {
    return {
      isTaken: (name, place) => {
        const list = this.lists()[place];
        return name !== original?.connection.name && Array.isArray(list) && list.some((raw) => nameIn(raw) === name);
      },
      test: async (draft) => {
        let result = draft;
        const known = this.storedFor(draft.connection, original);
        const refused = new Set<keyof Credentials>();
        const source: CredentialSource = {
          get: async () => ({
            password: result.password ?? (refused.has('password') ? undefined : known.password),
            proxyPassword: result.proxyPassword ?? (refused.has('proxyPassword') ? undefined : known.proxyPassword),
            xscPassword: result.xscPassword ?? (refused.has('xscPassword') ? undefined : known.xscPassword),
            hdiPassword: result.hdiPassword ?? (refused.has('hdiPassword') ? undefined : known.hdiPassword),
          }),
          accept: async (credentials) => void (result = { ...result, ...credentials }),
          refuse: async (which) => {
            // the stored one was sent only when none was typed
            if (original && !result[which] && known[which]) await this.store.forget(credentialKey(original.connection), which);
            refused.add(which);
            result = { ...result, [which]: undefined };
          },
        };
        await this.report(() => this.tryOut(draft.connection, draft.place, source));
        return result;
      },
      hasPassword: !!original?.stored.password,
      hasXscPassword: !!original?.stored.xscPassword,
      hasHdiPassword: !!original?.stored.hdiPassword,
      problemOf: (connection, place) => {
        const parsed = parseConnection(toSetting(connection), this.resolve, place);
        return 'problem' in parsed ? parsed.problem : undefined;
      },
    };
  }

  /** The stored secrets that still fit a changed connection: the same user and database, the same proxy, and the same XS Classic. */
  private storedFor(connection: Connection, original?: { readonly connection: Connection; readonly stored: Credentials }): Credentials {
    if (!original) return {};
    const sameProxy = JSON.stringify(connection.proxy) === JSON.stringify(original.connection.proxy);
    const [before, after] = [xsClassicOf(original.connection), xsClassicOf(connection)];
    const sameXsClassic = before?.url === after?.url && before?.user === after?.user;
    return {
      password: loginOf(connection) === loginOf(original.connection) ? original.stored.password : undefined,
      proxyPassword: sameProxy ? original.stored.proxyPassword : undefined,
      xscPassword: sameXsClassic ? original.stored.xscPassword : undefined,
      hdiPassword: hdiLoginOf(connection) === hdiLoginOf(original.connection) ? original.stored.hdiPassword : undefined,
    };
  }

  /** Adds a connection and gives its name. */
  private async add(): Promise<string | undefined> {
    const title = 'Add SAP HANA Connection';
    const actions = this.formActions();
    const first = await askNewConnection(title, actions);
    return first && this.addDraft(title, first, actions);
  }

  /** Shows the form for a new connection, and saves it. */
  private async addDraft(title: string, first: Draft, actions: FormActions): Promise<string | undefined> {
    const draft = await showConnectionForm(title, first, true, actions);
    if (!draft) return undefined;
    const { place } = draft;
    const { binding } = draft.connection;
    const connection = binding ? { ...draft.connection, binding: { ...binding, file: this.files.toSetting(binding.file, place) } } : draft.connection;
    await this.write(place, undefined, connection);
    await this.keep(connection, place, draft);
    this.checkGit(connection, place);
    this.showStatus();
    return connection.name;
  }

  /** Adds a connection from a service binding or a service key (`service-bindings.md` §6). */
  private async addFromBinding(): Promise<string | undefined> {
    const first = await askServiceBinding(this.files, this.savedNames());
    return first && this.addDraft(BINDING_TITLE, first, this.formActions());
  }

  /** The names in both places, also those of entries with a problem. */
  private savedNames(): Set<string> {
    const { user, workspace } = this.lists();
    return new Set([user, workspace].flatMap((list) => (Array.isArray(list) ? list.map(nameIn) : [])).filter((name) => typeof name === 'string'));
  }

  /** Adds the systems of an export of SAP HANA studio (§7). It has no passwords, and nothing is opened. */
  private async import(): Promise<void> {
    const result = await askImport({ names: this.savedNames(), connections: allConnections(this.lists(), this.resolve) });
    if (!result) return;
    const list = this.lists()[result.place];
    await vscode.workspace
      .getConfiguration(SECTION)
      .update(LIST, [...(Array.isArray(list) ? (list as unknown[]) : []), ...result.connections.map(toSetting)], TARGET[result.place]);
    for (const line of result.notes) this.log(`Import of connections: ${line}`);
    this.showStatus();
    showImported(result);
  }

  private async edit({ connection, place }: { readonly connection: Connection; readonly place: Place }): Promise<void> {
    const original = { connection, stored: await this.store.get(credentialKey(connection)) };
    const first: Draft = { connection, place };
    const draft = await showConnectionForm('Edit SAP HANA Connection', first, false, this.formActions(original));
    if (!draft) return;
    // read again: a test in the form may have deleted a refused password
    const stored = this.storedFor(draft.connection, { connection, stored: await this.store.get(credentialKey(connection)) });
    await this.write(place, connection, draft.connection);
    await this.keep(draft.connection, place, {
      password: draft.password ?? stored.password,
      proxyPassword: draft.proxyPassword ?? stored.proxyPassword,
      xscPassword: draft.xscPassword ?? stored.xscPassword,
      hdiPassword: draft.hdiPassword ?? stored.hdiPassword,
    });
    await this.drop(connection);
    if (draft.connection.name !== connection.name) await this.rename(connection.name, draft.connection.name);
    this.showStatus();
  }

  /** The choices of this workspace and the default follow a new name. */
  private async rename(before: string, after: string): Promise<void> {
    const follow = ([uri, name]: [string, string]): [string, string] => [uri, name === before ? after : name];
    await this.context.workspaceState.update(CHOICES, Object.fromEntries(Object.entries(this.context.workspaceState.get<Record<string, string>>(CHOICES, {})).map(follow)));
    for (const [uri, name] of this.untitled) if (name === before) this.untitled.set(uri, after);
    for (const [key, uri] of this.knownConsoles) if (this.choiceOf(uri) === before) this.renamedConsoles.set(key, after);
    const config = vscode.workspace.getConfiguration(SECTION);
    const byDefault = config.inspect<unknown>(DEFAULT);
    if (byDefault?.globalValue === before) await config.update(DEFAULT, after, vscode.ConfigurationTarget.Global);
    if (byDefault?.workspaceValue === before) await config.update(DEFAULT, after, vscode.ConfigurationTarget.Workspace);
  }

  private async remove({ connection, place }: { readonly connection: Connection; readonly place: Place }): Promise<void> {
    const button = 'Remove';
    const detail = 'Its password is deleted as well. Nothing changes in the database.';
    if ((await vscode.window.showWarningMessage(`Remove the connection ${connection.name}?`, { modal: true, detail }, button)) !== button) return;
    await this.write(place, connection, undefined);
    await this.drop(connection);
    this.showStatus();
  }

  private async test(entry: PickedConnection): Promise<void> {
    await this.tryOut(entry.connection, entry.place, this.stored(entry.connection, entry.place), () => this.edit(entry));
  }

  /** The file that a connection is selected for. Without one, a message says so. */
  private activeFile(): vscode.Uri | undefined {
    const uri = vscode.window.activeTextEditor?.document.uri;
    if (!uri) void vscode.window.showInformationMessage('SAP HANA: open a file first. A connection is selected for the file in the active editor.');
    if (uri?.scheme !== CONSOLE_SCHEME) return uri;
    void vscode.window.showInformationMessage(`SAP HANA: this console belongs to ${this.choiceOf(uri)}. Open another console for another connection.`);
    return undefined;
  }

  private async useForActiveFile({ connection }: PickedConnection): Promise<void> {
    const uri = this.activeFile();
    if (!uri) return;
    await this.selectFor(uri, connection.name);
    this.showStatus();
  }

  private async select(): Promise<void> {
    const uri = this.activeFile();
    if (!uri) return;
    const entries = this.entries();
    const byDefault = this.defaultFor(uri);
    const add = { label: '$(add) Add Connection…', entry: undefined };
    const clear = { label: byDefault === undefined ? '$(circle-slash) No Connection' : `$(discard) Use the Default, ${escapeIcons(byDefault)}`, entry: undefined };
    const picked = await vscode.window.showQuickPick<vscode.QuickPickItem & { entry?: ConnectionEntry }>(
      [
        ...this.itemsOf(entries),
        { label: '', kind: vscode.QuickPickItemKind.Separator },
        ...(this.choiceOf(uri) === undefined ? [] : [clear]),
        add,
      ],
      { title: `SAP HANA: Select Connection for ${vscode.workspace.asRelativePath(uri)}`, matchOnDescription: true },
    );
    if (!picked) return;
    if (picked === add) {
      const name = await this.add();
      if (name !== undefined) await this.selectFor(uri, name);
    } else if (picked.entry) await this.runOrOpenSettings(picked.entry, ({ connection }) => this.selectFor(uri, connection.name));
    else await this.choose(uri, undefined);
    this.showStatus();
  }
}
