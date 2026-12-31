/** The view with the connections in the activity bar (`docs/specs/connectivity/connections.md` §6). */
import * as vscode from 'vscode';
import { groupsOf, nodeText } from './connection-node';
import type { ConnectionEntry, Place } from './connection-settings';
import type { Connections, PickedConnection } from './vscode-connections';

const VIEW = 'hanasql.connections';

export interface ViewNode {
  readonly item: vscode.TreeItem;
  /** The node above. Missing at the top, and on nodes that are never revealed. */
  readonly parent?: ViewNode;
  /** Runs when the user expands the node, and again after a change while it is expanded. */
  children?(): Promise<readonly ViewNode[]>;
}

/** A feature with nodes below the connections (§6.3). */
export interface ConnectionSource {
  /** Whether the connection can be expanded. Opens no session. */
  hasNodes(entry: PickedConnection): boolean;
  /** The nodes below a connection, whose node is `parent`. After a failed or cancelled login, it logs in again only when the user asks for it. */
  nodes(entry: PickedConnection, parent: ViewNode): Promise<readonly ViewNode[]>;
  /** The nodes changed. */
  readonly onDidChange?: vscode.Event<void>;
}

const PLACE: Readonly<Record<Place, { readonly label: string; readonly spoken: string }>> = {
  workspace: { label: 'Workspace Settings', spoken: 'Connections in the workspace settings' },
  user: { label: 'User Settings', spoken: 'Connections in the user settings' },
};

/** An entry of the settings in the view, which its commands get as their argument. */
export class ConnectionNode implements ViewNode {
  readonly item: vscode.TreeItem;
  readonly children?: () => Promise<readonly ViewNode[]>;

  constructor(
    readonly entry: ConnectionEntry,
    sources: Iterable<ConnectionSource> = [],
    readonly parent?: ViewNode,
  ) {
    const { connection } = entry;
    const text = nodeText(entry);
    const item = new vscode.TreeItem(text.label);
    item.id = text.id;
    item.description = text.description;
    item.tooltip = text.tooltip;
    item.accessibilityInformation = { label: text.spoken };
    item.iconPath = new vscode.ThemeIcon(text.icon, text.color && new vscode.ThemeColor(text.color));
    item.contextValue = connection ? 'connection' : 'invalidConnection';
    if (connection) {
      const picked = { ...entry, connection };
      const own = [...sources].filter((source) => source.hasNodes(picked));
      if (own.length) {
        item.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        this.children = async () => (await Promise.all(own.map((source) => source.nodes(picked, this)))).flat();
      }
    } else item.command = { command: 'hanasql.editConnection', title: 'Open the Settings', arguments: [this] };
    this.item = item;
  }
}

function placeNode(place: Place, below: (parent: ViewNode) => readonly ConnectionNode[]): ViewNode {
  const item = new vscode.TreeItem(PLACE[place].label, vscode.TreeItemCollapsibleState.Expanded);
  item.id = place;
  item.accessibilityInformation = { label: PLACE[place].spoken };
  item.contextValue = 'place';
  const node: ViewNode = { item, children: async () => below(node) };
  return node;
}

export class ConnectionView implements vscode.TreeDataProvider<ViewNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly sources = new Set<ConnectionSource>();
  private readonly disposables: vscode.Disposable[];
  private tree: vscode.TreeView<ViewNode> | undefined;
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly connections: Pick<Connections, 'entries' | 'onDidChange'>) {
    this.disposables = [this.changed, connections.onDidChange(() => this.changed.fire())];
  }

  /** Shows the view in the activity bar. */
  register(): vscode.Disposable {
    this.tree = vscode.window.createTreeView(VIEW, { treeDataProvider: this, canSelectMany: true });
    return this.tree;
  }

  /** Shows the view with the node selected. */
  async reveal(node: ViewNode): Promise<void> {
    await this.tree?.reveal(node, { select: true, focus: true });
  }

  /** The node of a connection, for the `parent` of nodes to reveal. */
  async nodeOf(entry: ConnectionEntry): Promise<ViewNode> {
    const { id } = nodeText(entry);
    const top = await this.getChildren();
    for (const node of top) {
      const found = node instanceof ConnectionNode ? [node] : await this.getChildren(node);
      const own = found.find(({ item }) => item.id === id);
      if (own) return own;
    }
    throw new Error(`the connection ${entry.label} is no longer in the settings.`);
  }

  /** Shows the nodes of a feature below the connections. */
  add(source: ConnectionSource): vscode.Disposable {
    this.sources.add(source);
    const listener = source.onDidChange?.(() => this.changed.fire());
    this.changed.fire();
    return new vscode.Disposable(() => {
      listener?.dispose();
      this.sources.delete(source);
      this.changed.fire();
    });
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
  }

  getTreeItem({ item }: ViewNode): vscode.TreeItem {
    return item;
  }

  getParent({ parent }: ViewNode): ViewNode | undefined {
    return parent;
  }

  async getChildren(node?: ViewNode): Promise<ViewNode[]> {
    if (node) return [...((await node.children?.()) ?? [])];
    return groupsOf(this.connections.entries()).flatMap(({ place, entries }) => {
      const nodes = (parent?: ViewNode): ConnectionNode[] => entries.map((entry) => new ConnectionNode(entry, this.sources, parent));
      return place ? [placeNode(place, nodes)] : nodes();
    });
  }
}
