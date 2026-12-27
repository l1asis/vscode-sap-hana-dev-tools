/** The view with the files that differ between the workspace and the XS Classic repository (`docs/specs/connectivity/xsc-repository.md` §9.5). */
import * as vscode from 'vscode';
import { credentialKey, type Connection } from './connection-settings';
import { STATUSES, type FileDifference, type FileStatus } from './repository-packages';
import type { PickedConnection } from './vscode-connections';
import type { PackagePlace } from './vscode-repository-files';

const VIEW = 'hanasql.repositoryComparison';

const LABEL: Readonly<Record<FileStatus, string>> = {
  'changed-both': 'Changed on Both Sides',
  'changed-remote': 'Changed in the Repository',
  'changed-local': 'Changed in the Workspace',
  remote: 'Only in the Repository',
  local: 'Only in the Workspace',
  inactive: 'Saved, Not Active',
};

const NOTE = {
  'deleted-remote': 'deleted in the repository',
  'deleted-local': 'deleted in the workspace',
  unknown: 'not known which one is newer',
} as const;

/** What a list says about a file next to its name. */
export const noteOf = ({ status, note, ownInactive }: FileDifference): string =>
  [...(note ? [NOTE[note]] : []), ...(ownInactive && status !== 'inactive' ? ['your version there is not active'] : [])].join(', ');

export interface Comparison {
  readonly entry: PickedConnection;
  readonly place: PackagePlace;
  /** What was compared, for the text of the view. */
  readonly names: readonly string[];
  readonly total: number;
  readonly differences: readonly FileDifference[];
}

export class ComparedNode {
  readonly item: vscode.TreeItem;

  constructor(
    readonly comparison: Comparison,
    readonly difference: FileDifference,
    /** The local file, or where it would be. */
    readonly uri: vscode.Uri,
  ) {
    const { file, key, status, note } = difference;
    const about = noteOf(difference);
    const item = new vscode.TreeItem(file.name);
    item.id = `${status} ${key}`;
    // the icon of the file, also when it is not in the workspace
    item.resourceUri = uri;
    item.iconPath = vscode.ThemeIcon.File;
    item.description = [file.package, ...(about ? [about] : [])].join(' · ');
    item.tooltip = `${file.package}/${file.name}\n${LABEL[status]}${about ? `: ${about}` : ''}`;
    item.accessibilityInformation = { label: [file.name, file.package, LABEL[status], ...(about ? [about] : [])].join(', ') };
    item.contextValue = note === 'deleted-remote' ? 'deleted' : status;
    item.command = { command: 'hanasql.openRepositoryFile', title: 'Open', arguments: [this] };
    this.item = item;
  }
}

class StatusNode {
  readonly item: vscode.TreeItem;

  constructor(
    status: FileStatus,
    readonly children: readonly ComparedNode[],
  ) {
    this.item = new vscode.TreeItem(LABEL[status], vscode.TreeItemCollapsibleState.Expanded);
    this.item.id = status;
    this.item.description = String(children.length);
    this.item.accessibilityInformation = { label: `${LABEL[status]}, ${children.length} ${children.length === 1 ? 'file' : 'files'}` };
    this.item.contextValue = 'status';
  }
}

export class ComparisonView implements vscode.TreeDataProvider<StatusNode | ComparedNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  private view: vscode.TreeView<StatusNode | ComparedNode> | undefined;
  private shown: Comparison | undefined;
  readonly onDidChangeTreeData = this.changed.event;

  /** Shows the view in the activity bar once there is a comparison. */
  register(): vscode.Disposable {
    this.view = vscode.window.createTreeView(VIEW, { treeDataProvider: this, canSelectMany: true });
    return this;
  }

  dispose(): void {
    this.view?.dispose();
    this.changed.dispose();
  }

  get comparison(): Comparison | undefined {
    return this.shown;
  }

  /** Shows a comparison in place of the one before; `undefined` closes the view. */
  async show(comparison: Comparison | undefined): Promise<void> {
    this.set(comparison);
    await vscode.commands.executeCommand('setContext', VIEW, comparison !== undefined);
    if (comparison) await vscode.commands.executeCommand(`${VIEW}.focus`);
  }

  /** The local files are `status` now, or the same as in the repository without one. */
  settle(connection: Connection, keys: Iterable<string>, status?: FileStatus): void {
    const { shown } = this;
    if (!shown || credentialKey(shown.entry.connection) !== credentialKey(connection)) return;
    const settled = new Set(keys);
    const differences = shown.differences.flatMap((entry): FileDifference[] => {
      if (!settled.has(entry.key)) return [entry];
      return status ? [{ ...entry, status, ownInactive: status === 'inactive', note: undefined, ...(status === 'local' ? { base: undefined } : {}) }] : [];
    });
    this.set({ ...shown, differences });
  }

  private set(comparison: Comparison | undefined): void {
    this.shown = comparison;
    if (this.view) {
      this.view.description = comparison && `${comparison.names.join(', ')} · ${comparison.entry.connection.name}`;
      this.view.message = comparison && (comparison.differences.length ? `${comparison.differences.length} of ${comparison.total} files differ or are not active.` : 'No differences.');
    }
    this.changed.fire();
  }

  getTreeItem({ item }: StatusNode | ComparedNode): vscode.TreeItem {
    return item;
  }

  getChildren(node?: StatusNode | ComparedNode): (StatusNode | ComparedNode)[] {
    if (node) return node instanceof StatusNode ? [...node.children] : [];
    const { shown } = this;
    if (!shown) return [];
    return STATUSES.flatMap((status) => {
      const files = shown.differences.filter((entry) => entry.status === status);
      return files.length ? [new StatusNode(status, files.map((entry) => new ComparedNode(shown, entry, vscode.Uri.parse(entry.key))))] : [];
    });
  }
}

let session: ComparisonView | undefined;
/** The view of this window. */
export const sessionComparison = (): ComparisonView => (session ??= new ComparisonView());
