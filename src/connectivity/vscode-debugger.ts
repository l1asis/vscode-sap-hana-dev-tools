/** The SQLScript debugger in VS Code: its configurations, the questions before it attaches, and the files (`docs/specs/connectivity/sqlscript-debugger.md`). */
import * as vscode from 'vscode';
import type { SchemaIndex } from '../analyzer/schema-index';
import { hdiOf } from './connection-settings';
import { DebugAdapter, type DebugHost, type DebugTarget, type ProtocolMessage } from './debug-adapter';
import { DebugClient, type AttachFilter, type DebugObject } from './debug-client';
import type { Connections, PickedConnection } from './vscode-connections';
import { confirm } from './vscode-repository-access';
import type { OpenConsole, SqlConsoles } from './vscode-sql-consoles';

export const DEBUG_TYPE = 'hanasql';
/** The most sessions that wait at the same time, for a filter that fits several. */
const MANY = 10;

/** What a configuration can attach to, in `launch.json`. */
const FILTERS: Readonly<Record<string, AttachFilter['type']>> = {
  connectionId: 'CONNECTION_ID',
  debugToken: 'DEBUG_TOKEN',
  applicationUser: 'APPLICATION_USER_NAME',
  user: 'USER_NAME',
};

type Configuration = Readonly<Record<string, unknown>>;

const textIn = (configuration: Configuration, key: string): string | undefined => {
  const value = configuration[key];
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  return text || undefined;
};

/** What the sessions are chosen by; `undefined` for a console. */
export function filterOf(configuration: Configuration): AttachFilter | undefined {
  const given = Object.keys(FILTERS).filter((key) => textIn(configuration, key) !== undefined);
  const named = [...given, ...(textIn(configuration, 'console') === undefined ? [] : ['console'])];
  // the application user narrows the user down, and the database has one filter
  const only = named.filter((key) => key !== 'user' || !given.includes('applicationUser'));
  if (only.length > 1) throw new Error(`The configuration can have only one of ${only.join(' and ')}.`);
  const [key] = only;
  return key === undefined || key === 'console' ? undefined : { type: FILTERS[key], value: textIn(configuration, key)! };
}

/** The adapter as VS Code starts it, inside of the extension. */
class InlineAdapter implements vscode.DebugAdapter {
  private readonly sent = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
  readonly onDidSendMessage = this.sent.event;
  private readonly adapter: DebugAdapter;

  constructor(host: DebugHost) {
    this.adapter = new DebugAdapter(host, (message) => this.sent.fire(message));
  }

  handleMessage(message: vscode.DebugProtocolMessage): void {
    void this.adapter.handle(message as unknown as ProtocolMessage);
  }

  dispose(): void {
    void this.adapter.end().finally(() => this.sent.dispose());
  }
}

/** VS Code gives the path of a file, and the URI of everything else. */
const uriOf = (path: string): vscode.Uri => (/^[a-z][\w+.-]+:/i.test(path) ? vscode.Uri.parse(path, true) : vscode.Uri.file(path));
const pathOf = (uri: vscode.Uri): string => (uri.scheme === 'file' ? uri.fsPath : uri.toString());

export class SqlScriptDebugger implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[];

  constructor(
    private readonly connections: Pick<Connections, 'entries' | 'sessionOf' | 'sessionToRun' | 'anyFor'>,
    private readonly consoles: Pick<SqlConsoles, 'find' | 'opened' | 'toDebug' | 'onDidEndSession'>,
    private readonly index: () => { readonly index: SchemaIndex } | undefined,
    private readonly log: (line: string) => void,
  ) {
    this.disposables = [
      vscode.debug.registerDebugAdapterDescriptorFactory(DEBUG_TYPE, { createDebugAdapterDescriptor: () => new vscode.DebugAdapterInlineImplementation(new InlineAdapter(this.host())) }),
      vscode.debug.registerDebugConfigurationProvider(DEBUG_TYPE, { resolveDebugConfiguration: (_folder, configuration) => this.resolve(configuration) }),
      vscode.commands.registerCommand('hanasql.debugConsole', (clicked?: unknown) => this.debugConsole(clicked instanceof vscode.Uri ? clicked : undefined)),
    ];
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
  }

  private async debugConsole(clicked: vscode.Uri | undefined): Promise<void> {
    const entry = clicked ? this.consoles.opened().find(({ uri }) => uri.toString() === clicked.toString()) : this.consoles.find();
    // the panel shows the results of the console, and the Debug Console would cover them
    const configuration = { type: DEBUG_TYPE, request: 'attach', name: entry ? `Debug ${entry.name}` : 'Debug SQL Console', ...(entry ? { console: entry.name } : {}), internalConsoleOptions: 'neverOpen' };
    // the debugger reads the text of the editors: without this, VS Code asks for a file name for an unsaved script
    await vscode.debug.startDebugging(undefined, configuration, { suppressSaveBeforeStart: true });
  }

  /** Completes a configuration before it starts. Without a `launch.json`, it is the console. */
  private async resolve(configuration: vscode.DebugConfiguration): Promise<vscode.DebugConfiguration | undefined> {
    const complete = configuration.type ? configuration : { type: DEBUG_TYPE, request: 'attach', name: 'Debug SQL Console' };
    try {
      if (filterOf(complete) || textIn(complete, 'console')) return complete;
      const entry = this.consoles.find() ?? (await this.pickConsole());
      return entry && { ...complete, console: entry.name };
    } catch (error) {
      void vscode.window.showErrorMessage(`SAP HANA: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }

  private async pickConsole(): Promise<OpenConsole | undefined> {
    const opened = this.consoles.opened();
    if (!opened.length) throw new Error('open an SQL console first. The debugger stops in what the console runs.');
    if (opened.length === 1) return opened[0];
    const picked = await vscode.window.showQuickPick(opened.map((entry) => ({ label: entry.name, entry })), { title: 'SAP HANA: Debug SQL Console', placeHolder: 'The console whose calls you want to debug' });
    return picked?.entry;
  }

  /** One host per debug session. */
  private host(): DebugHost {
    return {
      open: (configuration) => this.open(configuration),
      textOf: async (path) => (await vscode.workspace.openTextDocument(uriOf(path))).getText(),
      filesOf: (object) => this.filesOf(object),
    };
  }

  /** The files of the workspace that define a routine of this name. */
  private filesOf({ namespace, name }: DebugObject): string[] {
    const at = name.lastIndexOf('::');
    const found = (this.index()?.index.named(at < 0 ? name : name.slice(at + 2)) ?? []).filter(({ kind, schema, namespace: folder }) => (kind === 'procedure' || kind === 'function' || kind === 'library') && (schema === null || schema === namespace) && (folder === null || folder === (at < 0 ? '' : name.slice(0, at))));
    return [...new Set(found.map(({ file }) => pathOf(vscode.Uri.parse(file))))];
  }

  private async open(configuration: Configuration): Promise<DebugTarget | undefined> {
    const filter = filterOf(configuration);
    const name = textIn(configuration, 'console');
    if (filter) {
      const entry = await this.connectionOf(textIn(configuration, 'connection'));
      if (!entry || !(await this.mayAttach(entry, filter))) return undefined;
      return this.start(entry, filter, filter.type === 'CONNECTION_ID' ? 1 : MANY);
    }
    const console = this.consoles.find(name);
    if (!console) throw new Error(name === undefined ? 'Open an SQL console first.' : `There is no SQL console ${name}.`);
    const session = await this.consoles.toDebug(console);
    if (!session) return undefined;
    const own: AttachFilter = { type: 'CONNECTION_ID', value: session.id };
    if (!(await this.mayAttach(session.connection, own))) return undefined;
    const target = await this.start(session.connection, own, 1);
    if (!target) return undefined;
    // the next session of the console has another number
    const listener = this.consoles.onDidEndSession((entry) => {
      if (entry === console) void target.client.end();
    });
    target.client.onEnd(() => listener.dispose());
    return target;
  }

  private async connectionOf(name: string | undefined): Promise<PickedConnection | undefined> {
    if (name === undefined) return this.connections.anyFor([]);
    const entry = this.connections.entries().find((other): other is PickedConnection => other.connection?.name === name);
    if (!entry) throw new Error(`There is no connection ${name} in the settings.`);
    return entry;
  }

  /** Asks before sessions of others or of a productive system can wait. */
  private async mayAttach({ connection }: PickedConnection, { type, value }: AttachFilter): Promise<boolean> {
    const isWide = type === 'USER_NAME' || type === 'APPLICATION_USER_NAME';
    const isProductive = connection.role === 'productive';
    if (!isWide && !isProductive) return true;
    const detail = [
      ...(isProductive ? [`${connection.name} is a productive system.`] : []),
      ...(isWide ? [`Every session of ${value} stops at your breakpoints, also those of other programs.`] : []),
      'A session that waits keeps its locks until you go on.',
    ];
    return confirm(`Debug on ${connection.name}?`, detail.join('\n\n'), 'Debug');
  }

  private async start(entry: PickedConnection, filter: AttachFilter, most: number): Promise<DebugTarget | undefined> {
    // it reads the rows of table variables, with all digits
    const main = await this.connections.sessionToRun(entry);
    if (!main) return undefined;
    const events = await this.connections.sessionOf(entry).catch(async (error: unknown) => {
      await main.session.close();
      throw error;
    });
    if (!events) {
      await main.session.close();
      return undefined;
    }
    const client = await DebugClient.start(main.session, events.session);
    try {
      const [row] = await client.connection.query('SELECT CURRENT_SCHEMA AS SCHEMA FROM DUMMY');
      const schema = String(row.SCHEMA);
      const container = hdiOf(main.connection)?.container;
      this.log(`SQLScript debugger: started on ${main.connection.name}.`);
      return { client, filter, most, schema, schemas: [schema, ...(container === undefined || container === schema ? [] : [container])] };
    } catch (error) {
      await client.end();
      throw error;
    }
  }
}
