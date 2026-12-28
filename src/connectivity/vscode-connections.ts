/**
 * The connections to SAP HANA databases in VS Code: the commands that add, change, remove, test and select them, and the
 * status bar item for the connection of the active editor (`docs/specs/connectivity/connections.md` §2, §4, §5).
 */
import * as vscode from 'vscode';
import { activeConnection, escapeIcons, statusOf, type ActiveConnection } from './connection-choice';
import { ConnectionError } from './connection-error';
import {
  addressOf,
  credentialKey,
  loginOf,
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
} from './connection-settings';
import { CredentialStore, isEmpty, type Credentials } from './credential-store';
import { readDatabaseInfo } from './database-info';
import { openConnection } from './open-connection';
import { openRepository, type OpenRepository } from './open-repository';
import type { SqlConnection } from './sql';
import { askImport, showImported } from './vscode-connection-import';
import { ConnectionNode } from './vscode-connection-view';
import { askNewConnection, showConnectionForm, type Draft, type FormActions } from './vscode-connection-form';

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

/** The secret that a login was refused for. XS Classic says nothing about the password of the database. */
const refusedBy = ({ kind }: ConnectionError, connection: Connection): keyof Credentials | undefined =>
  kind === 'xsc-login' && !xsClassicOf(connection)?.ownUser ? undefined : REFUSED[kind];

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
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[];
  /** The entries may be others now. */
  readonly onDidChange = this.changed.event;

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
    /** A command for one connection: the one of the node in the view, or the one that the user picks. */
    const forEntry = (name: string, title: string, run: (entry: PickedConnection) => Promise<void>): vscode.Disposable =>
      vscode.commands.registerCommand(`hanasql.${name}`, (node?: unknown) =>
        this.report(() => (node instanceof ConnectionNode ? this.runOrOpenSettings(node.entry, run) : this.withPicked(title, run))),
      );
    this.disposables = [
      this.status,
      this.changed,
      command('addConnection', async () => void (await this.add())),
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
      vscode.workspace.onDidGrantWorkspaceTrust(() => {
        refresh();
        this.changed.fire();
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        // changes in the settings by hand as well
        const list = event.affectsConfiguration(`${SECTION}.${LIST}`);
        if (list) for (const key of this.repositories.keys()) if (!usedKeys(this.lists()).has(key)) this.repositories.delete(key);
        if (list || event.affectsConfiguration(`${SECTION}.${DEFAULT}`)) refresh();
        if (list) this.changed.fire();
      }),
    ];
    this.showStatus();
    void this.removeOldPasswords().catch((error: unknown) => this.log(`The passwords of removed connections could not be deleted: ${String(error)}`));
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
  }

  // ---- settings and choices ---------------------------------------------------------------------------------------

  private lists(): ConnectionLists {
    const inspected = vscode.workspace.getConfiguration(SECTION).inspect<unknown>(LIST);
    return { user: inspected?.globalValue, workspace: inspected?.workspaceValue };
  }

  entries(): ConnectionEntry[] {
    return readConnections(this.lists(), vscode.workspace.isTrusted);
  }

  private choiceOf(uri: vscode.Uri): string | undefined {
    const key = uri.toString();
    return uri.scheme === 'untitled' ? this.untitled.get(key) : this.context.workspaceState.get<Record<string, string>>(CHOICES, {})[key];
  }

  private async choose(uri: vscode.Uri, name: string | undefined): Promise<void> {
    const key = uri.toString();
    if (uri.scheme === 'untitled') {
      if (name === undefined) this.untitled.delete(key);
      else this.untitled.set(key, name);
      return;
    }
    const { [key]: _, ...others } = this.context.workspaceState.get<Record<string, string>>(CHOICES, {});
    await this.context.workspaceState.update(CHOICES, name === undefined ? others : { ...others, [key]: name });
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

  private showStatus(): void {
    const document = vscode.window.activeTextEditor?.document;
    if (!document || !this.languages.has(document.languageId) || this.entries().length === 0) {
      this.status.hide();
      return;
    }
    const { text, tooltip, productive } = statusOf(this.activeFor(document.uri));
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
    if (usedKeys(this.lists()).has(key)) return;
    this.repositories.delete(key);
    await this.store.delete(key);
  }

  /** Deletes the secrets of connections that were removed in the settings by hand. */
  private async removeOldPasswords(): Promise<void> {
    if (!vscode.workspace.isTrusted || !this.context.globalState.get<boolean>(HAS_PASSWORDS)) return;
    await this.store.prune([this.scopeOf('user'), this.scopeOf('workspace')], usedKeys(this.lists()));
  }

  private stored(connection: Connection, place: Place): CredentialSource {
    const key = credentialKey(connection);
    return {
      get: () => this.store.get(key),
      accept: (credentials) => this.keep(connection, place, credentials),
      refuse: (which) => this.store.forget(key, which),
    };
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
   * Opens a session with one login, and asks for a missing password first. `undefined` when the user cancels; every other
   * failure is a `ConnectionError`. The caller closes the session.
   */
  private async login(connection: Connection, source: CredentialSource): Promise<SqlConnection | undefined> {
    const { user, proxy } = connection;
    this.needTrust(connection);
    const known = await source.get();
    const password = known.password ?? (await this.askPassword(connection, `Password of ${user} at ${addressOf(connection)}`));
    if (!password) return undefined;
    const proxyPassword = proxy?.user ? known.proxyPassword ?? (await this.askPassword(connection, `Password of ${proxy.user} for the proxy ${proxy.host}:${proxy.port}`)) : undefined;
    if (proxy?.user && !proxyPassword) return undefined;
    return this.attempt(connection, source, { password, proxyPassword }, (credentials, signal) => openConnection(connection, credentials, { signal }));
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
  async xsClassicFor(uris: readonly vscode.Uri[]): Promise<PickedConnection | undefined> {
    const names = [...new Set(uris.flatMap((uri) => this.activeFor(uri)?.connection.name ?? []))];
    if (names.length > 1) throw new Error(`the files have different connections: ${names.join(', ')}. Choose files with the same one.`);
    const entries = this.entries().filter((entry): entry is PickedConnection => entry.connection !== undefined);
    if (names.length) {
      const picked = entries.find(({ connection }) => connection.name === names[0])!;
      if (!xsClassicOf(picked.connection)) throw new Error(`${names[0]} has no XS Classic address. Add it with SAP HANA: Edit Connection…`);
      return picked;
    }
    const usable = entries.filter(({ connection }) => xsClassicOf(connection));
    if (!usable.length) throw new Error('no connection has an XS Classic address. Add one with SAP HANA: Add Connection…');
    const item = await vscode.window.showQuickPick(this.itemsOf(usable), { title: 'SAP HANA: Connection for the XS Classic Repository', matchOnDescription: true });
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
  ): Promise<T | undefined> {
    const { name } = connection;
    try {
      const opened = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `Connecting to ${name}…`, cancellable: true },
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
        const refused = refusedBy(error, connection);
        if (refused) await source.refuse(refused);
      }
      throw error;
    }
  }

  /** Opens and closes a session and shows the result. Every new attempt is a click of the user. */
  private async tryOut(connection: Connection, source: CredentialSource, edit?: () => Promise<void>): Promise<void> {
    /** What the database answered. It is not asked again when only XS Classic fails. */
    let database: string | undefined;
    for (;;) {
      try {
        if (database === undefined) {
          const session = await this.login(connection, source);
          if (!session) return;
          database = await this.describeDatabase(session);
        }
        const opened = connection.xsClassic && (await this.loginToRepository(connection, source));
        this.showResult(connection, database, opened);
        return;
      } catch (error) {
        if (!(error instanceof ConnectionError)) throw error;
        const again = refusedBy(error, connection) ? 'Enter Password' : undefined;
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

  private showResult(connection: Connection, database: string, opened: OpenRepository | undefined): void {
    const warning = tlsWarning(connection);
    const xsClassic = opened ? ` XS Classic works: SAP HANA REST API ${opened.info.version}.` : connection.xsClassic ? ' XS Classic was not tested.' : '';
    const text = `SAP HANA: ${connection.name} works: ${database}.${xsClassic}`;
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
          }),
          accept: async (credentials) => void (result = { ...result, ...credentials }),
          refuse: async (which) => {
            // the stored one was sent only when none was typed
            if (original && !result[which] && known[which]) await this.store.forget(credentialKey(original.connection), which);
            refused.add(which);
            result = { ...result, [which]: undefined };
          },
        };
        await this.report(() => this.tryOut(draft.connection, source));
        return result;
      },
      hasPassword: !!original?.stored.password,
      hasXscPassword: !!original?.stored.xscPassword,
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
    };
  }

  /** Adds a connection and gives its name. */
  private async add(): Promise<string | undefined> {
    const title = 'Add SAP HANA Connection';
    const actions = this.formActions();
    const first = await askNewConnection(title, actions);
    const draft = first && (await showConnectionForm(title, first, true, actions));
    if (!draft) return undefined;
    await this.write(draft.place, undefined, draft.connection);
    await this.keep(draft.connection, draft.place, draft);
    this.showStatus();
    return draft.connection.name;
  }

  /** Adds the systems of an export of SAP HANA studio (§7). It has no passwords, and nothing is opened. */
  private async import(): Promise<void> {
    const { user, workspace } = this.lists();
    // also the connections that another one with their name hides
    const saved = [user, workspace].flatMap((list) => readConnections({ user: list, workspace: undefined }, true));
    const names = [user, workspace].flatMap((list) => (Array.isArray(list) ? list.map(nameIn) : [])).filter((name) => typeof name === 'string');
    const result = await askImport({ names: new Set(names), connections: saved.flatMap(({ connection }) => connection ?? []) });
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
    await this.tryOut(entry.connection, this.stored(entry.connection, entry.place), () => this.edit(entry));
  }

  /** The file that a connection is selected for. Without one, a message says so. */
  private activeFile(): vscode.Uri | undefined {
    const uri = vscode.window.activeTextEditor?.document.uri;
    if (!uri) void vscode.window.showInformationMessage('SAP HANA: open a file first. A connection is selected for the file in the active editor.');
    return uri;
  }

  private async useForActiveFile({ connection }: PickedConnection): Promise<void> {
    const uri = this.activeFile();
    if (!uri) return;
    await this.choose(uri, connection.name);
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
      if (name !== undefined) await this.choose(uri, name);
    } else if (picked.entry) await this.runOrOpenSettings(picked.entry, ({ connection }) => this.choose(uri, connection.name));
    else await this.choose(uri, undefined);
    this.showStatus();
  }
}
