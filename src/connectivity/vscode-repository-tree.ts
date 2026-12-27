/** The packages of the XS Classic repository below a connection in the view (`docs/specs/connectivity/xsc-repository.md` §9.5). */
import * as vscode from 'vscode';
import { nodeText } from './connection-node';
import { credentialKey, xsClassicOf, type Connection } from './connection-settings';
import type { FileState, PackageContent } from './repository';
import { fileKey, type RepositoryFile } from './repository-names';
import type { ConnectionSource, ViewNode } from './vscode-connection-view';
import type { PickedConnection } from './vscode-connections';
import type { RepositoryAccess } from './vscode-repository-access';

const { Collapsed } = vscode.TreeItemCollapsibleState;
const byName = new Intl.Collator('en', { sensitivity: 'variant' }).compare;

/** A package, or all of them when the name is empty. */
export class PackageNode implements ViewNode {
  readonly item: vscode.TreeItem;

  constructor(
    readonly entry: PickedConnection,
    readonly name: string,
    readonly children: () => Promise<readonly ViewNode[]>,
  ) {
    const label = name.slice(name.lastIndexOf('.') + 1) || 'Packages';
    this.item = new vscode.TreeItem(label, Collapsed);
    this.item.id = `${nodeText(entry).id}/${name}`;
    this.item.iconPath = new vscode.ThemeIcon('package');
    this.item.tooltip = name || `Packages of the XS Classic repository of ${entry.connection.name}`;
    this.item.accessibilityInformation = { label: name ? `Package ${name}` : this.item.tooltip };
    this.item.contextValue = name ? 'repositoryPackage' : 'repositoryPackages';
  }
}

export class RepositoryFileNode implements ViewNode {
  readonly item: vscode.TreeItem;

  constructor(
    readonly entry: PickedConnection,
    readonly file: RepositoryFile,
    readonly state: FileState,
  ) {
    const about = state.deleted ? 'deleted, not active' : state.active ? '' : 'inactive';
    const item = new vscode.TreeItem(file.name);
    item.id = `${nodeText(entry).id}/${fileKey(file)}`;
    // for the icon of the file; nothing opens this address
    item.resourceUri = vscode.Uri.from({ scheme: 'hanasql-repository', path: `/${fileKey(file)}` });
    item.iconPath = vscode.ThemeIcon.File;
    item.description = about;
    item.tooltip = [fileKey(file), ...(about ? [`Your version is ${about}`] : []), ...(state.activatedBy ? [`Activated by ${state.activatedBy}`] : [])].join('\n');
    item.accessibilityInformation = { label: [file.name, ...(about ? [about] : [])].join(', ') };
    item.contextValue = state.deleted ? 'repositoryDeletion' : 'repositoryFile';
    if (!state.deleted) item.command = { command: 'hanasql.openRepositoryFile', title: 'Open', arguments: [this] };
    this.item = item;
  }
}

export class RepositoryTree implements ConnectionSource, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  /** What was read, by the key of the connection and the package. A failure stays, so that nothing logs in again by itself. */
  private readonly read = new Map<string, Map<string, Promise<readonly ViewNode[]>>>();
  private readonly listener: vscode.Disposable;
  readonly onDidChange = this.changed.event;

  constructor(private readonly access: Pick<RepositoryAccess, 'open' | 'use' | 'onDidChange'>) {
    this.listener = access.onDidChange((connection) => this.refresh(connection));
  }

  dispose(): void {
    this.listener.dispose();
    this.changed.dispose();
  }

  hasNodes({ connection }: PickedConnection): boolean {
    return xsClassicOf(connection) !== undefined;
  }

  async nodes(entry: PickedConnection): Promise<readonly ViewNode[]> {
    return [this.packageNode(entry, '')];
  }

  /** Reads the packages again: `name` and those below it, or all of the connection. */
  refresh(connection: Connection, name = ''): void {
    const known = this.read.get(credentialKey(connection));
    if (!known?.size) return;
    for (const key of [...known.keys()]) if (name === '' || key === name || key.startsWith(`${name}.`)) known.delete(key);
    this.changed.fire();
  }

  private packageNode(entry: PickedConnection, name: string): PackageNode {
    return new PackageNode(entry, name, () => {
      const key = credentialKey(entry.connection);
      let known = this.read.get(key);
      if (!known) this.read.set(key, (known = new Map()));
      let nodes = known.get(name);
      if (!nodes) known.set(name, (nodes = this.load(entry, name)));
      return nodes;
    });
  }

  private async load(entry: PickedConnection, name: string): Promise<readonly ViewNode[]> {
    let content: PackageContent;
    try {
      const target = await this.access.open(entry);
      if (!target) return [this.retryNode(entry, name, 'Not connected')];
      content = await this.access.use(target, () => target.repository.list(name));
    } catch (error) {
      return [this.retryNode(entry, name, error instanceof Error ? error.message : String(error))];
    }
    const files = [...content.files].sort((a, b) => byName(a.name, b.name));
    return [...[...content.packages].sort(byName).map((below) => this.packageNode(entry, below)), ...files.map((file) => new RepositoryFileNode(entry, { package: file.package, name: file.name }, file))];
  }

  /** Says why there are no packages. Selecting it tries again. */
  private retryNode(entry: PickedConnection, name: string, reason: string): ViewNode {
    const item = new vscode.TreeItem(reason);
    item.description = 'Select to try again';
    item.tooltip = reason;
    item.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('list.warningForeground'));
    item.accessibilityInformation = { label: `${reason}. Select to try again` };
    item.command = { command: 'hanasql.refreshRepository', title: 'Try Again', arguments: [this.packageNode(entry, name)] };
    return { item };
  }
}
