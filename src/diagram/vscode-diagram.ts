/**
 * VS Code side of the database diagram (docs/specs/diagnostics/database-diagram.md §1, §4, §5): the commands, the
 * webview panel, its updates from the workspace schema index, opening sources, and the exports.
 */
import * as vscode from 'vscode';
import type { IndexedObject, SchemaIndex } from '../analyzer/schema-index';
import type { WorkspaceSchemaIndex } from '../sql/vscode-schema-index';
import {
  DEFAULT_MAX_NODES,
  NODE_KINDS,
  RELATION_KINDS,
  diagramFolders,
  diagramToMermaid,
  nodesOfFile,
  schemaGraph,
  selectDiagram,
  type Diagram,
  type DiagramNode,
  type SchemaGraph,
} from './database-diagram';
import { diagramPage } from './page';
import type { DiagramFilter, DiagramStyle, FromWebview, ToWebview } from './protocol';

export const OPEN_DIAGRAM_COMMAND = 'hanasql.openDatabaseDiagram';
export const SHOW_IN_DIAGRAM_COMMAND = 'hanasql.showInDatabaseDiagram';
const VIEW_TYPE = 'hanasql.databaseDiagram';
const MAX_NODES_SETTING = 'diagram.maxNodes';
/** The pause after an index change before the diagram is drawn again (§4.5). */
const UPDATE_DELAY_MS = 400;

const INDEX_OFF = 'The database diagram reads the workspace schema index, which is turned off (hanasql.sql.workspaceIndex).';

/** The path a node shows: the workspace folder's name first when several are open (§2.1). */
function displayPath(o: Pick<IndexedObject, 'root' | 'path'>): string {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length <= 1 || !o.root) return o.path;
  const folder = folders.find((f) => f.uri.toString() === o.root);
  return folder ? `${folder.name}/${o.path}` : o.path;
}

/** The folder filter for an Explorer folder: its shown path (§1); `''` for a workspace folder of a single-folder workspace. */
function folderFilterOf(uri: vscode.Uri): string {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (!folder) return '';
  const rel = uri.path.slice(folder.uri.path.length).replace(/^\/+|\/+$/g, '');
  if (folders.length <= 1) return rel;
  return rel ? `${folder.name}/${rel}` : folder.name;
}

const LINES: readonly DiagramStyle['lines'][] = ['stepped', 'curved', 'straight'];
const CARDINALITY: readonly DiagramStyle['cardinality'][] = ['symbols', 'text'];

/** The line style of the settings (§6), with their defaults for a value they do not know. */
const diagramStyle = (): DiagramStyle => {
  const config = vscode.workspace.getConfiguration('hanasql.diagram');
  const lines = config.get<DiagramStyle['lines']>('lines', 'stepped');
  const cardinality = config.get<DiagramStyle['cardinality']>('cardinality', 'symbols');
  return { lines: LINES.includes(lines) ? lines : 'stepped', cardinality: CARDINALITY.includes(cardinality) ? cardinality : 'symbols' };
};

const maxNodes = (): number => {
  const value = vscode.workspace.getConfiguration('hanasql').get<number>(MAX_NODES_SETTING, DEFAULT_MAX_NODES);
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : DEFAULT_MAX_NODES;
};

const nonce = (): string => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 32; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
};

/** What the panel shows (§3). */
interface PanelScope {
  focus?: string[];
  /** The panel's title after `Database Diagram`. */
  title?: string;
  expanded: string[];
  filter: DiagramFilter;
}

const allKinds = (): DiagramFilter => ({ folder: '', name: '', kinds: [...NODE_KINDS], relations: [...RELATION_KINDS] });

class DiagramPanel {
  private static current: DiagramPanel | undefined;

  private readonly disposables: vscode.Disposable[] = [];
  private scope: PanelScope = { expanded: [], filter: allKinds() };
  private cached: { index: SchemaIndex; version: number; folders: number; graph: SchemaGraph } | undefined;
  private shown: Diagram = { nodes: [], edges: [] };
  private nextView: Extract<ToWebview, { type: 'diagram' }>['view'] = { fit: true };
  private ready = false;
  private stale = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** The panel of the session, opened when there is none. */
  static show(extensionUri: vscode.Uri, host: WorkspaceSchemaIndex, column: vscode.ViewColumn): DiagramPanel {
    if (DiagramPanel.current) {
      DiagramPanel.current.panel.reveal(undefined, false);
      return DiagramPanel.current;
    }
    const panel = vscode.window.createWebviewPanel(VIEW_TYPE, 'Database Diagram', column, {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(extensionUri, 'resources', 'diagram'),
        vscode.Uri.joinPath(extensionUri, 'out', 'src', 'diagram', 'webview'),
      ],
    });
    DiagramPanel.current = new DiagramPanel(panel, extensionUri, host);
    return DiagramPanel.current;
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    private readonly host: WorkspaceSchemaIndex
  ) {
    panel.webview.html = diagramPage({
      cspSource: panel.webview.cspSource,
      nonce: nonce(),
      resource: (p) => panel.webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, ...p.split('/'))).toString(),
    });
    this.disposables.push(
      panel.onDidDispose(() => this.dispose()),
      panel.webview.onDidReceiveMessage((m: FromWebview) => void this.receive(m)),
      panel.onDidChangeViewState(() => {
        if (panel.visible && this.stale) this.refresh();
      }),
      host.onDidChange(() => this.indexChanged()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('hanasql.diagram')) this.refresh();
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.indexChanged())
    );
  }

  private dispose(): void {
    if (DiagramPanel.current === this) DiagramPanel.current = undefined;
    if (this.timer) clearTimeout(this.timer);
    for (const d of this.disposables) d.dispose();
  }

  /** The graph of the current index, built once per state of it. */
  graph(): SchemaGraph {
    const index = this.host.index;
    const folders = vscode.workspace.workspaceFolders?.length ?? 0;
    const c = this.cached;
    if (c && c.index === index && c.version === index.version && c.folders === folders) return c.graph;
    const graph = schemaGraph(index, { displayPath });
    this.cached = { index, version: index.version, folders, graph };
    return graph;
  }

  /** Shows `scope`, fitted to the window. */
  setScope(scope: { focus?: string[]; title?: string; folder?: string }): Diagram {
    this.scope = {
      ...(scope.focus ? { focus: scope.focus } : {}),
      ...(scope.title ? { title: scope.title } : {}),
      expanded: [],
      filter: { ...this.scope.filter, folder: scope.folder ?? '', name: '' },
    };
    this.panel.title = scope.title ? `Database Diagram: ${scope.title}` : 'Database Diagram';
    this.nextView = { fit: true };
    return this.refresh();
  }

  private indexChanged(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.panel.visible) this.refresh();
      else this.stale = true;
    }, UPDATE_DELAY_MS);
  }

  /** Selects the diagram again and sends it to the webview, keeping the view unless a step above set another. */
  private refresh(): Diagram {
    this.stale = false;
    const graph = this.graph();
    const { focus, expanded, filter } = this.scope;
    this.shown = selectDiagram(graph, { ...(focus ? { focus } : {}), expanded, ...filter }, maxNodes());
    if (this.ready) {
      this.post({
        type: 'diagram',
        diagram: this.shown,
        filter,
        folders: diagramFolders(graph),
        focus: !!focus,
        expanded: expanded.length > 0,
        view: this.nextView,
        style: diagramStyle(),
      });
      this.nextView = { keep: true };
    }
    return this.shown;
  }

  status(text: string): void {
    if (this.ready) this.post({ type: 'status', text });
  }

  private post(m: ToWebview): void {
    void this.panel.webview.postMessage(m);
  }

  private async receive(m: FromWebview): Promise<void> {
    switch (m.type) {
      case 'ready':
        this.ready = true;
        // a new page fits the diagram itself; one shown again keeps its view
        this.nextView = { keep: true };
        this.refresh();
        break;
      case 'filter':
        this.scope.filter = m.filter;
        this.nextView = { fit: true };
        this.refresh();
        break;
      case 'expand':
        if (!this.scope.expanded.includes(m.id)) this.scope.expanded.push(m.id);
        this.nextView = { center: m.id };
        this.refresh();
        break;
      case 'resetExpansion':
        this.scope.expanded = [];
        this.nextView = { fit: true };
        this.refresh();
        break;
      case 'showWorkspace':
        this.setScope({});
        break;
      case 'open':
        await this.open(m.id, m.column);
        break;
      case 'openEdge': {
        const edge = this.shown.edges.find((e) => e.id === m.id);
        if (edge?.file) await this.reveal(edge.file, edge.start, edge.end);
        break;
      }
      case 'exportMermaid':
        await exportText(diagramToMermaid(this.shown), 'mermaid');
        break;
      case 'exportSvg':
        await exportText(m.svg, 'svg');
        break;
    }
  }

  /** Opens the definition of an object or of one of its columns (§4.6). */
  private async open(id: string, column?: string): Promise<void> {
    const node = this.shown.nodes.find((n) => n.id === id);
    if (!node?.file) return;
    const c = column !== undefined ? node.columns.find((x) => x.name === column) : undefined;
    if (c?.nameStart !== undefined) await this.reveal(node.file, c.nameStart, c.nameEnd ?? c.nameStart);
    else await this.reveal(node.file, node.nameStart ?? 0, node.nameEnd ?? 0);
  }

  private async reveal(file: string, start: number, end: number): Promise<void> {
    try {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(file));
      const selection = new vscode.Range(doc.positionAt(start), doc.positionAt(end));
      const column = this.panel.viewColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
      await vscode.window.showTextDocument(doc, { viewColumn: column, selection });
    } catch {
      void vscode.window.showWarningMessage('The file of this object cannot be opened.');
    }
  }

  static get open(): DiagramPanel | undefined {
    return DiagramPanel.current;
  }
}

/** Asks where to save an export and writes it (§5). */
async function exportText(content: string, format: 'svg' | 'mermaid'): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  const name = format === 'svg' ? 'database-diagram.svg' : 'database-diagram.mmd';
  const target = await vscode.window.showSaveDialog({
    ...(folder ? { defaultUri: vscode.Uri.joinPath(folder, name) } : {}),
    filters: format === 'svg' ? { SVG: ['svg'] } : { Mermaid: ['mmd'], Markdown: ['md'] },
    saveLabel: 'Export',
  });
  if (!target) return;
  const text = format === 'mermaid' && /\.md$/i.test(target.path) ? `\`\`\`mermaid\n${content}\`\`\`\n` : content;
  await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(text));
  void vscode.window.showInformationMessage(`Exported the diagram to ${target.path.split('/').pop()}.`);
}

/** The objects a command shows from an editor or a file of the Explorer (§1). */
async function objectsToShow(graph: () => SchemaGraph, uri: vscode.Uri | undefined): Promise<DiagramNode[] | undefined> {
  const editor = vscode.window.activeTextEditor;
  const target = uri ?? editor?.document.uri;
  if (!target) return undefined;
  const nodes = nodesOfFile(graph(), target.toString());
  if (nodes.length <= 1 || !editor || editor.document.uri.toString() !== target.toString()) return nodes;
  const offset = editor.document.offsetAt(editor.selection.active);
  const at = nodes.filter((n) => n.start !== undefined && n.end !== undefined && n.start <= offset && offset <= n.end);
  if (at.length > 0) return [at[at.length - 1]];
  const picked = await vscode.window.showQuickPick(
    nodes.map((n) => ({ label: n.fullName, description: n.detail, node: n })),
    { placeHolder: 'Show which object in the database diagram?' }
  );
  return picked ? [picked.node] : [];
}

/**
 * Registers the commands of the database diagram. `host` gives the workspace schema index of the session. The
 * commands return the diagram they show, for the tests.
 */
export function registerDatabaseDiagram(extensionUri: vscode.Uri, host: () => WorkspaceSchemaIndex | undefined): vscode.Disposable[] {
  const indexOrMessage = (): WorkspaceSchemaIndex | undefined => {
    const h = host();
    if (!h || !h.isEnabled()) {
      void vscode.window.showInformationMessage(INDEX_OFF);
      return undefined;
    }
    return h;
  };

  const openDiagram = async (uri?: vscode.Uri): Promise<Diagram | undefined> => {
    const h = indexOrMessage();
    if (!h) return undefined;
    const folder = uri instanceof vscode.Uri ? folderFilterOf(uri) : '';
    const panel = DiagramPanel.show(extensionUri, h, vscode.ViewColumn.Active);
    panel.status('Reading the workspace…');
    await h.whenBuilt();
    return panel.setScope({ ...(folder ? { folder, title: folder } : {}) });
  };

  const showInDiagram = async (uri?: vscode.Uri): Promise<Diagram | undefined> => {
    const h = indexOrMessage();
    if (!h) return undefined;
    h.readOpenDocuments();
    await h.whenBuilt();
    const graph = (): SchemaGraph => DiagramPanel.open?.graph() ?? schemaGraph(h.index, { displayPath });
    const nodes = await objectsToShow(graph, uri instanceof vscode.Uri ? uri : undefined);
    if (!nodes) return undefined;
    if (nodes.length === 0) {
      void vscode.window.showInformationMessage('The file defines no table, view or table type of the workspace schema index.');
      return undefined;
    }
    const panel = DiagramPanel.show(extensionUri, h, vscode.ViewColumn.Beside);
    const title = nodes.length === 1 ? nodes[0].label : `${nodes[0].label} and ${nodes.length - 1} more`;
    return panel.setScope({ focus: nodes.map((n) => n.id), title });
  };

  return [
    vscode.commands.registerCommand(OPEN_DIAGRAM_COMMAND, openDiagram),
    vscode.commands.registerCommand(SHOW_IN_DIAGRAM_COMMAND, showInDiagram),
  ];
}
