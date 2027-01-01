/**
 * The catalog of the connected database in the editor: which connection a file reads from, when its session opens, and
 * the command that reads it again (`docs/specs/connectivity/editor-catalog.md` §4.1, §8).
 */
import * as vscode from 'vscode';
import { CatalogCache, FileCatalog } from './editor-catalog';
import { CONSOLE_SCHEME } from './sql-console';
import { catalogKey, type CatalogAccess } from './vscode-catalog-access';
import type { CatalogTree } from './vscode-catalog-tree';
import type { Connections, PickedConnection } from './vscode-connections';

const SETTINGS = ['hanasql.sql.databaseCatalog', 'hanasql.sql.enableIntelliSense'];
/** How long a hover or a signature waits for the database. */
export const PATIENCE = 1500;

export const isDatabaseCatalogEnabled = (): boolean => SETTINGS.every((name) => vscode.workspace.getConfiguration().get<boolean>(name, true));

/** The texts of the features themselves come from a system that may not be the one of the file. */
export const isOfSystem = ({ scheme }: vscode.Uri): boolean => scheme.startsWith('hanasql-') && scheme !== CONSOLE_SCHEME;

export class EditorCatalog implements vscode.Disposable {
  private readonly caches = new Map<string, CatalogCache>();
  /** The connection by the URI of a document: reading the settings takes too long for every key. */
  private readonly entries = new Map<string, PickedConnection | undefined>();
  private readonly changed = new vscode.EventEmitter<(uri: vscode.Uri) => boolean>();
  private readonly disposables: vscode.Disposable[];
  /** What a name in some files stands for has changed. The function says for which ones. */
  readonly onDidChange = this.changed.event;

  constructor(
    private readonly connections: Pick<Connections, 'entries' | 'entryFor' | 'anyFor' | 'showCatalogText' | 'onDidChange' | 'onDidChangeChoice' | 'onDidSelect'>,
    private readonly access: Pick<CatalogAccess, 'use' | 'useQuietly' | 'onDidUse'>,
    tree: Pick<CatalogTree, 'onDidRefresh'>,
    private readonly log: (line: string) => void,
  ) {
    const forget = (): void => {
      this.entries.clear();
      const used = new Set(connections.entries().flatMap(({ connection, ...entry }) => (connection ? [catalogKey({ ...entry, connection })] : [])));
      for (const [key, cache] of this.caches) {
        if (used.has(key)) continue;
        cache.stop();
        this.caches.delete(key);
      }
      this.changed.fire(() => true);
    };
    this.disposables = [
      this.changed,
      connections.onDidChange(forget),
      connections.onDidChangeChoice(forget),
      connections.onDidSelect(({ entry }) => {
        if (isDatabaseCatalogEnabled()) this.start(entry);
      }),
      access.onDidUse((entry) => this.start(entry)),
      tree.onDidRefresh((entry) => this.caches.get(catalogKey(entry))?.clear()),
      vscode.workspace.onDidCloseTextDocument(({ uri }) => void this.entries.delete(uri.toString())),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (!SETTINGS.some((name) => event.affectsConfiguration(name))) return;
        this.showState();
        this.changed.fire(() => true);
      }),
      vscode.commands.registerCommand('hanasql.refreshEditorCatalog', () => this.refresh()),
    ];
    this.showState();
  }

  dispose(): void {
    for (const cache of this.caches.values()) cache.stop();
    for (const disposable of this.disposables) disposable.dispose();
  }

  /** The catalog for one look at a document. `undefined` when the editor does not use one for it. `certain`: for a check. */
  of({ uri, languageId }: vscode.TextDocument, text: string, certain = false): FileCatalog | undefined {
    const cache = this.cacheFor(uri);
    return cache && new FileCatalog(cache, { text, languageId }, certain);
  }

  /** Resolves once the answers for a document are there, or after `limit` milliseconds. */
  async settled(uri: vscode.Uri, limit: number): Promise<void> {
    await this.cacheFor(uri)?.whenIdle(limit);
  }

  private cacheFor(uri: vscode.Uri): CatalogCache | undefined {
    if (!this.caches.size || isOfSystem(uri) || !isDatabaseCatalogEnabled()) return undefined;
    const key = uri.toString();
    if (!this.entries.has(key)) this.entries.set(key, this.connections.entryFor(uri));
    const entry = this.entries.get(key);
    const cache = entry && this.caches.get(catalogKey(entry));
    return cache?.on ? cache : undefined;
  }

  private start(entry: PickedConnection): void {
    const key = catalogKey(entry);
    let cache = this.caches.get(key);
    if (cache?.on) return;
    if (!cache) {
      const { name } = entry.connection;
      cache = new CatalogCache(name, {
        run: (work) => this.access.useQuietly(entry, work),
        changed: () => this.changed.fire((uri) => this.cacheFor(uri) === cache),
        refused: (error) => this.log(`Catalog of ${name} in the editor: ${error.message}`),
        stopped: (error) => {
          if (error) this.log(`Catalog of ${name} in the editor: ${error instanceof Error ? error.message : String(error)}`);
          this.showState();
          this.changed.fire(() => true);
        },
      });
      this.caches.set(key, cache);
    }
    cache.start();
    this.showState();
    this.changed.fire(() => true);
  }

  private showState(): void {
    this.connections.showCatalogText((entry) => {
      if (!isDatabaseCatalogEnabled()) return undefined;
      return this.caches.get(catalogKey(entry))?.on ? 'The editor uses the catalog of the database' : 'The editor does not use the catalog of the database yet';
    });
  }

  private async refresh(): Promise<void> {
    try {
      const uri = vscode.window.activeTextEditor?.document.uri;
      if (!uri) throw new Error('open a file first. The catalog of its connection is read.');
      if (!isDatabaseCatalogEnabled()) throw new Error('the editor does not use the catalog of a database (hanasql.sql.databaseCatalog and hanasql.sql.enableIntelliSense).');
      const entry = await this.connections.anyFor([uri]);
      if (!entry) return;
      this.caches.get(catalogKey(entry))?.clear();
      // logs in when needed, and starts the cache
      const schema = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `Reading the catalog of ${entry.connection.name}…` }, () => this.access.use(entry, (catalog) => catalog.currentSchema()));
      if (schema !== undefined) vscode.window.setStatusBarMessage(`$(database) The editor uses the catalog of ${entry.connection.name}.`, 5000);
    } catch (error) {
      void vscode.window.showErrorMessage(`SAP HANA: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
