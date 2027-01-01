/**
 * VS Code side of the database diagram (docs/specs/diagnostics/database-diagram.md §1, §4, §5;
 * database-diagram-file.md §4, §5): the commands, the webview panel and the editor of diagram files, their updates
 * from the workspace schema index, the arrangement of the user with its undo, opening sources, and the exports.
 */
import * as vscode from 'vscode';
import type { IndexedObject } from '../analyzer/schema-index';
import { decodeFileText } from '../analyzer/workspace-files';
import { routineColumns, type RoutineColumns } from '../sql/routine-columns';
import type { WorkspaceSchemaIndex } from '../sql/vscode-schema-index';
import {
  DEFAULT_MAX_NODES,
  EXPORT_FILE_TYPES,
  diagramFolders,
  diagramToMermaid,
  exportFormat,
  kindsForFocus,
  nodesOfFile,
  pngSize,
  schemaGraph,
  type Diagram,
  type DiagramNode,
  type SchemaGraph,
} from './database-diagram';
import {
  DIAGRAM_FILE_SUFFIX,
  MISSING_PREFIX,
  clearPositions,
  drawnMissing,
  emptyDiagramFile,
  groupObjects,
  hideObjects,
  nodeKeys,
  parseDiagramFile,
  placeObjects,
  removeKeys,
  renameGroup,
  resetExpansion,
  resolveDiagramFile,
  setColumns,
  setPositions,
  showHidden,
  showWorkspace,
  stringifyDiagramFile,
  syncObjects,
  ungroupObjects,
  withExpanded,
  withFilter,
  type DiagramFile,
  type ParsedDiagramFile,
  type ResolvedDiagramFile,
} from './diagram-file';
import type { Point } from './layout';
import { lineColumns } from './line-columns';
import { CODICONS_PATH, DIAGRAM_ICON, diagramPage, pageNonce } from './page';
import type { BoxAnchor, DiagramArrangement, DiagramEdit, DiagramMode, DiagramStyle, FromWebview, ToWebview } from './protocol';

export const OPEN_DIAGRAM_COMMAND = 'hanasql.openDatabaseDiagram';
export const SHOW_IN_DIAGRAM_COMMAND = 'hanasql.showInDatabaseDiagram';
export const SAVE_DIAGRAM_COMMAND = 'hanasql.saveDatabaseDiagram';
const VIEW_TYPE = 'hanasql.databaseDiagram';
/** The editor of diagram files (`database-diagram-file.md` §5). */
export const FILE_VIEW_TYPE = 'hanasql.databaseDiagramFile';
const MAX_NODES_SETTING = 'diagram.maxNodes';
/** The pause after an index change before the diagram is drawn again (§4.5). */
const UPDATE_DELAY_MS = 400;
/** The arrangements a panel keeps for undo (`database-diagram-file.md` §4.4). */
const HISTORY = 100;
/** How long Save Diagram waits for the positions of the boxes. */
const COLLECT_MS = 2000;
/** How long a PNG export waits for the webview to draw the image (§5.3). */
const PNG_MS = 30_000;

const INDEX_OFF = 'The database diagram reads the workspace schema index, which is turned off (hanasql.sql.workspaceIndex).';
const NEWER_FILE = 'The file was written by a newer version of the extension; the diagram is read-only.';
const PNG_FAILED = 'The diagram could not be drawn as PNG.';

/** The path a node shows: the workspace folder's name first when several are open (§2.1). */
export function displayPath(o: Pick<IndexedObject, 'root' | 'path'>): string {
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
const LINE_ENDS: readonly DiagramStyle['lineEnds'][] = ['box', 'column'];

/** The line style of the settings (§6), with their defaults for a value they do not know. */
const diagramStyle = (): DiagramStyle => {
  const config = vscode.workspace.getConfiguration('hanasql.diagram');
  const lines = config.get<DiagramStyle['lines']>('lines', 'stepped');
  const cardinality = config.get<DiagramStyle['cardinality']>('cardinality', 'symbols');
  const lineEnds = config.get<DiagramStyle['lineEnds']>('lineEnds', 'box');
  return {
    lines: LINES.includes(lines) ? lines : 'stepped',
    cardinality: CARDINALITY.includes(cardinality) ? cardinality : 'symbols',
    lineEnds: LINE_ENDS.includes(lineEnds) ? lineEnds : 'box',
  };
};

export const maxNodes = (): number => {
  const value = vscode.workspace.getConfiguration('hanasql').get<number>(MAX_NODES_SETTING, DEFAULT_MAX_NODES);
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : DEFAULT_MAX_NODES;
};

export type ViewMove = Extract<ToWebview, { type: 'diagram' }>['view'];
type History = Omit<Extract<ToWebview, { type: 'history' }>, 'type'>;
type MessageListener = (m: ToWebview, mode: DiagramMode) => void;

/** Who hears the messages of every diagram view (`onDiagramMessage`). */
const listeners = new Set<MessageListener>();

/** Reports every message a diagram view sends its webview, with the view's mode: the host tests read them. */
export function onDiagramMessage(listener: MessageListener): vscode.Disposable {
  listeners.add(listener);
  return new vscode.Disposable(() => listeners.delete(listener));
}

/** The text of a file as the index reads it: that of its open document first; `undefined` when it cannot be read. */
async function textOf(file: string): Promise<string | undefined> {
  const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === file);
  if (open) return open.getText();
  try {
    const decoded = decodeFileText(await vscode.workspace.fs.readFile(vscode.Uri.parse(file)));
    return 'text' in decoded ? decoded.text : undefined;
  } catch {
    return undefined;
  }
}

/** The arrangement of a resolved file, as the webview reads it. */
const arrangementOf = (r: ResolvedDiagramFile): DiagramArrangement => ({
  positions: r.positions,
  columns: r.columns,
  groups: r.groups,
  hidden: r.hiddenCount,
  missing: drawnMissing(r).map((m) => ({ id: m.id, key: m.key, x: m.x!, y: m.y! })),
  missingCount: r.missing.length,
});

/**
 * A webview that shows a diagram of a `DiagramFile` (§4): the panel of the commands, the editor of a file, or the panel of
 * a connected database. It draws the file against the index and turns what the user does into edits of the file.
 */
export abstract class DiagramView {
  protected readonly disposables: vscode.Disposable[] = [];
  private cached: { index: object; version: number; folders: number; graph: SchemaGraph } | undefined;
  /** The columns that the routines of a graph use, worked out when a line of theirs is looked at (§2.7). */
  private readonly columns = new WeakMap<SchemaGraph, Map<string, Promise<RoutineColumns | undefined>>>();
  protected resolved: ResolvedDiagramFile | undefined;
  protected nextView: ViewMove = { fit: true };
  protected ready = false;
  /** Show All (§3.4): this view ignores the limit until it closes. The diagram file does not hold it. */
  protected unlimited = false;
  private stale = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private collecting: ((placed: Readonly<Record<string, Point>> | undefined) => void) | undefined;
  private drawing: ((data: string | undefined) => void) | undefined;
  /** The workspace index was built when the view opened. */
  protected readonly built: Promise<void>;
  protected abstract readonly mode: DiagramMode;

  constructor(
    protected readonly panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    protected readonly host: () => WorkspaceSchemaIndex | undefined,
    connection?: string
  ) {
    const at = (p: string): vscode.Uri => vscode.Uri.joinPath(extensionUri, ...p.split('/'));
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [at('resources/diagram'), at('out/src/diagram/webview'), at(CODICONS_PATH.slice(0, CODICONS_PATH.lastIndexOf('/')))],
    };
    // also in a diagram file's tab, where it takes the place of the file icon theme's (`database-diagram-file.md` §5)
    panel.iconPath = { light: at(DIAGRAM_ICON.light), dark: at(DIAGRAM_ICON.dark) };
    panel.webview.html = diagramPage({
      cspSource: panel.webview.cspSource,
      nonce: pageNonce(),
      resource: (p) => panel.webview.asWebviewUri(at(p)).toString(),
      ...(connection !== undefined ? { connection } : {}),
    });
    const h = host();
    this.built = h?.isEnabled() ? h.whenBuilt() : Promise.resolve();
    this.disposables.push(
      panel.onDidDispose(() => this.dispose()),
      panel.webview.onDidReceiveMessage((m: FromWebview) => void this.receive(m)),
      panel.onDidChangeViewState(() => {
        if (panel.visible && this.stale) this.refresh();
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('hanasql.diagram') || e.affectsConfiguration('hanasql.sql.workspaceIndex')) this.refresh();
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.indexChanged())
    );
    if (h) this.disposables.push(h.onDidChange(() => this.indexChanged()));
  }

  /** The file the view shows, or why it cannot be read. */
  protected abstract state(): ParsedDiagramFile;
  /** Keeps `file` as the next state of the diagram; the view moves as `view` says. */
  protected abstract commit(file: DiagramFile, view: ViewMove): Promise<void>;
  protected abstract undo(): Promise<void>;
  protected abstract redo(): Promise<void>;
  /** Whether Undo and Redo can act (`database-diagram-file.md` §4.4). */
  protected abstract history(): History;
  /** Save Diagram from the toolbar, with the positions the layout gave. */
  protected abstract saveFromToolbar(placed: Readonly<Record<string, Point>>): Promise<void>;
  /** Whole Workspace (§4.6). */
  protected abstract showWorkspace(file: DiagramFile): Promise<void>;

  protected dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.collecting?.(undefined);
    this.drawing?.(undefined);
    for (const d of this.disposables) d.dispose();
  }

  /** The graph of the current index, built once per state of it. */
  graph(): SchemaGraph | undefined {
    const h = this.host();
    if (!h) return undefined;
    const index = h.index;
    const folders = vscode.workspace.workspaceFolders?.length ?? 0;
    const c = this.cached;
    if (c && c.index === index && c.version === index.version && c.folders === folders) return c.graph;
    const graph = schemaGraph(index, { displayPath });
    this.cached = { index, version: index.version, folders, graph };
    return graph;
  }

  /** Sends the columns of the lines `ids` (§2.7), each as soon as it is known. */
  protected async sendColumns(ids: readonly string[]): Promise<void> {
    const at = this.cached;
    const index = this.host()?.index;
    // after a change of the index the diagram is drawn again, and the webview asks again
    const current = (): boolean => at !== undefined && this.cached === at && at.index === index && at.version === index.version;
    if (!at || !index || !current()) return;
    let known = this.columns.get(at.graph);
    if (!known) this.columns.set(at.graph, (known = new Map()));
    const edges = new Map(this.resolved?.diagram.edges.map((e) => [e.id, e]));
    const nodes = new Map(this.resolved?.diagram.nodes.map((n) => [n.id, n]));
    for (const id of ids) {
      const edge = edges.get(id);
      const routine = edge && nodes.get(edge.from);
      if (!edge || !routine?.file) continue;
      const { file, start = 0, end = 0 } = routine;
      let columns = known.get(routine.id);
      if (!columns) {
        columns = textOf(file).then((text) => (text === undefined || !current() ? undefined : routineColumns(text, start, end, index)));
        known.set(routine.id, columns);
      }
      const used = await columns;
      if (!current()) return;
      if (used) this.post({ type: 'columns', id, columns: lineColumns(edge, at.graph, used) });
      // a table that hundreds of routines use must not hold up the other features
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  private indexChanged(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.panel.visible) this.indexRead();
      else this.stale = true;
    }, UPDATE_DELAY_MS);
  }

  /** The index has other objects than when the diagram was drawn. */
  protected indexRead(): void {
    this.refresh();
  }

  /** Draws the file against the index again, keeping the view unless a step above set another. */
  protected refresh(): Diagram | undefined {
    this.stale = false;
    const h = this.host();
    if (!h || !h.isEnabled()) {
      this.resolved = undefined;
      this.post({ type: 'status', text: INDEX_OFF, clear: true });
      return undefined;
    }
    const state = this.state();
    if ('error' in state) {
      this.resolved = undefined;
      this.post({ type: 'status', text: `The diagram file cannot be read: ${state.error}. Reopen it with the text editor to fix it.`, clear: true });
      return undefined;
    }
    const graph = this.graph()!;
    return this.draw(state.file, graph, resolveDiagramFile(graph, state.file, this.limit), !!state.readOnly);
  }

  /** The most objects that the view shows now (§3.4). */
  protected get limit(): number {
    return this.unlimited ? Infinity : maxNodes();
  }

  /** Draws what `file` shows of a graph. */
  protected draw(file: DiagramFile, graph: SchemaGraph, r: ResolvedDiagramFile, readOnly = false): Diagram {
    // nothing was drawn, so there is no view to keep (§4.5)
    if (this.resolved?.diagram.tooMany && !r.diagram.tooMany && 'keep' in this.nextView) this.nextView = { fit: true };
    this.resolved = r;
    if (this.ready) {
      this.post({
        type: 'diagram',
        diagram: r.diagram,
        filter: file.filter,
        folders: diagramFolders(graph),
        focus: !!file.focus,
        expanded: (file.expanded ?? []).length > 0,
        view: this.nextView,
        style: diagramStyle(),
        arrangement: this.arrangementOf(r),
        mode: this.mode,
        readOnly,
      });
      this.post({ type: 'history', ...this.history() });
      if (readOnly) this.post({ type: 'status', text: NEWER_FILE });
      this.nextView = { keep: true };
    }
    return r.diagram;
  }

  protected arrangementOf(r: ResolvedDiagramFile): DiagramArrangement {
    return arrangementOf(r);
  }

  /** Before the first drawing of a page. */
  protected untilReadable(): Promise<void> {
    return this.built;
  }

  /** Draws again after something that the user did. */
  protected changed(): void {
    this.refresh();
  }

  /** Refresh of a connected database. */
  protected reload(): void {
    this.changed();
  }

  status(text: string): void {
    if (this.ready) this.post({ type: 'status', text });
  }

  protected post(m: ToWebview): void {
    void this.panel.webview.postMessage(m);
    for (const listener of listeners) listener(m, this.mode);
  }

  /** The positions of the boxes the layout placed, from the webview; `undefined` when it does not answer. */
  protected collect(): Promise<Readonly<Record<string, Point>> | undefined> {
    if (!this.ready) return Promise.resolve(undefined);
    this.collecting?.(undefined);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.collecting = undefined;
        resolve(undefined);
      }, COLLECT_MS);
      this.collecting = (placed) => {
        clearTimeout(timer);
        resolve(placed);
      };
      this.post({ type: 'collect' });
    });
  }

  /** The PNG of `svg`, `width` by `height` pixels, that the webview draws (§5.3); `undefined` when it cannot. */
  protected drawPng(svg: string, width: number, height: number): Promise<Uint8Array | undefined> {
    if (!this.ready) return Promise.resolve(undefined);
    this.drawing?.(undefined);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.drawing = undefined;
        resolve(undefined);
      }, PNG_MS);
      this.drawing = (data) => {
        clearTimeout(timer);
        this.drawing = undefined;
        resolve(data === undefined ? undefined : new Uint8Array(Buffer.from(data, 'base64')));
      };
      this.post({ type: 'png', svg, width, height });
    });
  }

  /** The current key of a box: of its node, or of a missing object. */
  protected keyOf(id: string): string | undefined {
    if (id.startsWith(MISSING_PREFIX)) return id.slice(MISSING_PREFIX.length);
    return this.resolved?.keyOf.get(id);
  }

  protected keyed(byId: Readonly<Record<string, Point>>): Map<string, Point> {
    const out = new Map<string, Point>();
    for (const [id, p] of Object.entries(byId)) {
      const k = this.keyOf(id);
      if (k !== undefined) out.set(k, p);
    }
    return out;
  }

  /** The file brought in line with the diagram, with the placed boxes kept (§3.4, §4.2). */
  protected current(placed: Readonly<Record<string, Point>>, force: boolean): DiagramFile | undefined {
    const state = this.state();
    if ('error' in state || state.readOnly || !this.resolved) return undefined;
    return placeObjects(syncObjects(state.file, this.resolved), this.keyed(placed), force);
  }

  /** Applies one action of the user (`database-diagram-file.md` §4.1, §4.3). */
  private async edit(edit: DiagramEdit, placed: Readonly<Record<string, Point>>, anchor?: BoxAnchor): Promise<void> {
    // ask for names first: the file may change while the input box is open
    let name: string | undefined;
    if (edit.kind === 'group') {
      const groups = [...(this.stateFile()?.groups.keys() ?? [])];
      name = await vscode.window.showInputBox({
        prompt: 'Name of the group',
        placeHolder: groups.length > 0 ? `A new name, or one of ${groups.join(', ')}` : 'Sales',
        validateInput: (v) => (v.trim() ? undefined : 'A group needs a name.'),
      });
      if (!name?.trim()) return;
    } else if (edit.kind === 'renameGroup') {
      name = await vscode.window.showInputBox({
        prompt: 'New name of the group',
        value: edit.name,
        validateInput: (v) =>
          !v.trim() ? 'A group needs a name.' : v.trim() !== edit.name && this.stateFile()?.groups.has(v.trim()) ? 'Another group has this name.' : undefined,
      });
      if (!name?.trim()) return;
    }
    const file = this.current(placed, edit.kind === 'move');
    if (!file) {
      // a file that cannot change: the toolbar shows the diagram as it is again
      this.refresh();
      return;
    }
    const keys = (ids: readonly string[]): string[] => ids.map((id) => this.keyOf(id)).filter((k): k is string => k !== undefined);
    const missing = new Set(this.resolved?.missing.map((m) => m.key));
    // a box whose columns open or close stays where it was on the screen
    let view: ViewMove = anchor ? { anchor } : { keep: true };
    let next: DiagramFile | undefined;
    switch (edit.kind) {
      case 'move':
        next = setPositions(file, this.keyed(edit.positions));
        break;
      case 'hide':
        next = hideObjects(file, keys(edit.ids), missing);
        break;
      case 'showHidden':
        next = showHidden(file);
        break;
      case 'columns':
        next = setColumns(file, keys(edit.ids), edit.value);
        break;
      case 'group':
        next = groupObjects(file, keys(edit.ids), name!.trim());
        break;
      case 'ungroup':
        next = ungroupObjects(file, keys(edit.ids));
        break;
      case 'renameGroup':
        next = renameGroup(file, edit.name, name!.trim());
        if (!next) void vscode.window.showWarningMessage(`Another group is named ${name!.trim()}.`);
        break;
      case 'autoLayout':
        next = clearPositions(file);
        view = { fit: true };
        break;
      case 'removeMissing':
        next = removeKeys(file, [...missing]);
        break;
      case 'filter':
        next = withFilter(file, edit.filter);
        view = { fit: true };
        break;
      case 'expand': {
        const k = this.keyOf(edit.id);
        if (k !== undefined) next = withExpanded(file, k);
        view = { center: edit.id };
        break;
      }
      case 'resetExpansion':
        next = resetExpansion(file);
        view = { fit: true };
        break;
      case 'showWorkspace':
        await this.showWorkspace(file);
        return;
    }
    if (next) await this.commit(next, view);
  }

  private stateFile(): DiagramFile | undefined {
    const s = this.state();
    return 'file' in s ? s.file : undefined;
  }

  /**
   * A message of the webview; `panelMessage` sends one too. `exportTo` is the file an export writes, in place of the
   * file the save dialog gives (the host tests).
   */
  async receive(m: FromWebview, exportTo?: vscode.Uri): Promise<void> {
    switch (m.type) {
      case 'ready':
        this.ready = true;
        // a new page fits the diagram itself; one shown again keeps its view
        this.nextView = { keep: true };
        await this.untilReadable();
        this.refresh();
        break;
      case 'edit':
        await this.edit(m.edit, m.placed, m.anchor);
        break;
      case 'undo':
        await this.undo();
        break;
      case 'redo':
        await this.redo();
        break;
      case 'showAll':
        this.unlimited = true;
        this.changed();
        break;
      case 'refresh':
        this.reload();
        break;
      case 'changeLimit':
        await vscode.commands.executeCommand('workbench.action.openSettings', `@id:hanasql.${MAX_NODES_SETTING}`);
        break;
      case 'save':
        if (this.collecting) {
          const done = this.collecting;
          this.collecting = undefined;
          done(m.placed);
        } else await this.saveFromToolbar(m.placed);
        break;
      case 'open':
        await this.open(m.id, m.column, m.preview);
        break;
      case 'openEdge':
        await this.openEdge(m.id, m.preview);
        break;
      case 'columns':
        await this.sendColumns(m.ids);
        break;
      case 'export':
        await exportDiagram(m, this.resolved, (svg, width, height) => this.drawPng(svg, width, height), exportTo);
        break;
      case 'png':
        this.drawing?.(m.data);
        break;
    }
  }

  /** Shows or opens the definition of an object or of one of its columns (§4.6). */
  protected async open(id: string, column: string | undefined, preview: boolean): Promise<void> {
    const node = this.resolved?.diagram.nodes.find((n) => n.id === id);
    if (!node?.file) return;
    const c = column !== undefined ? node.columns.find((x) => x.name === column) : undefined;
    if (c?.nameStart !== undefined) await this.reveal(node.file, c.nameStart, c.nameEnd ?? c.nameStart, preview);
    else await this.reveal(node.file, node.nameStart ?? 0, node.nameEnd ?? 0, preview);
  }

  /** Shows or opens the declaration of a relation (§4.6). */
  protected async openEdge(id: string, preview: boolean): Promise<void> {
    const edge = this.resolved?.diagram.edges.find((e) => e.id === id);
    if (edge?.file) await this.reveal(edge.file, edge.start, edge.end, preview);
  }

  /**
   * Shows a range of a file in the other editor group (§4.6): in a preview editor, as `workbench.editor.enablePreview`
   * has it, with the focus kept in the diagram; or, to open it, in a kept editor that takes the focus.
   *
   * `showTextDocument` with `preserveFocus` leaves the panel's group active; `vscode.open` would activate the other
   * group, and its editor would take the keys.
   */
  protected async reveal(file: string, start: number, end: number, preview: boolean): Promise<void> {
    try {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(file));
      const selection = new vscode.Range(doc.positionAt(start), doc.positionAt(end));
      const column = this.panel.viewColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
      // without `preview`, VS Code follows the setting
      const how: vscode.TextDocumentShowOptions = preview ? { preserveFocus: true } : { preview: false };
      await vscode.window.showTextDocument(doc, { viewColumn: column, selection, ...how });
    } catch {
      void vscode.window.showWarningMessage('The file of this object cannot be opened.');
    }
  }
}

/** A diagram whose file lives in memory, with an undo history of its own (`database-diagram-file.md` §4.4). */
export abstract class MemoryDiagramView extends DiagramView {
  protected file: DiagramFile = emptyDiagramFile();
  private past: DiagramFile[] = [];
  private future: DiagramFile[] = [];

  protected state(): ParsedDiagramFile {
    return { file: this.file };
  }

  /** A new diagram, fitted to the window, with a new history. */
  protected start(file: DiagramFile): void {
    this.file = file;
    this.past = [];
    this.future = [];
    this.nextView = { fit: true };
  }

  protected async commit(file: DiagramFile, view: ViewMove): Promise<void> {
    this.past.push(this.file);
    if (this.past.length > HISTORY) this.past.shift();
    this.future = [];
    this.file = file;
    this.nextView = view;
    this.changed();
  }

  protected async undo(): Promise<void> {
    const before = this.past.pop();
    if (!before) return;
    this.future.push(this.file);
    this.file = before;
    this.changed();
  }

  protected async redo(): Promise<void> {
    const after = this.future.pop();
    if (!after) return;
    this.past.push(this.file);
    this.file = after;
    this.changed();
  }

  protected history(): History {
    return { undo: this.past.length > 0, redo: this.future.length > 0 };
  }
}

/** The panel of Open and Show in Database Diagram. */
class DiagramPanel extends MemoryDiagramView {
  private static current: DiagramPanel | undefined;
  protected readonly mode = 'panel' as const;
  private title: string | undefined;

  /** The panel of the session, opened when there is none. */
  static show(extensionUri: vscode.Uri, host: () => WorkspaceSchemaIndex | undefined, column: vscode.ViewColumn): DiagramPanel {
    if (DiagramPanel.current) {
      DiagramPanel.current.panel.reveal(undefined, false);
      return DiagramPanel.current;
    }
    const panel = vscode.window.createWebviewPanel(VIEW_TYPE, 'Database Diagram', column, { enableScripts: true });
    DiagramPanel.current = new DiagramPanel(panel, extensionUri, host);
    return DiagramPanel.current;
  }

  static get open(): DiagramPanel | undefined {
    return DiagramPanel.current;
  }

  protected override dispose(): void {
    if (DiagramPanel.current === this) DiagramPanel.current = undefined;
    super.dispose();
  }

  /** Shows `scope`, fitted to the window: a new diagram, with a new history. */
  setScope(scope: { focus?: readonly DiagramNode[]; title?: string; folder?: string }): Diagram | undefined {
    const keys = scope.focus ? nodeKeys(this.graph() ?? { nodes: [], edges: [] }) : undefined;
    const focus = scope.focus?.map((n) => keys!.get(n.id)).filter((k): k is string => k !== undefined);
    // a routine is of a kind that the filter hides by default
    const kinds = kindsForFocus(this.file.filter.kinds, scope.focus ?? []);
    this.start(emptyDiagramFile({ ...this.file.filter, kinds, folder: scope.folder ?? '', name: '' }, focus));
    this.title = scope.title;
    this.panel.title = scope.title ? `Database Diagram: ${scope.title}` : 'Database Diagram';
    return this.refresh();
  }

  protected async showWorkspace(): Promise<void> {
    this.setScope({});
  }

  protected async saveFromToolbar(placed: Readonly<Record<string, Point>>): Promise<void> {
    await this.save(undefined, placed);
  }

  /** Save Diagram (`database-diagram-file.md` §5): writes the file, opens it in its editor and closes the panel. */
  async save(target?: vscode.Uri, placed?: Readonly<Record<string, Point>>): Promise<vscode.Uri | undefined> {
    const positions = placed ?? (await this.collect()) ?? {};
    const file = this.current(positions, true);
    if (!file) return undefined;
    const uri = target ?? (await chooseTarget(this.title, file.filter.folder));
    if (!uri) return undefined;
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(stringifyDiagramFile(file)));
    const column = this.panel.viewColumn ?? vscode.ViewColumn.Active;
    await vscode.commands.executeCommand('vscode.openWith', uri, FILE_VIEW_TYPE, column);
    this.panel.dispose();
    void vscode.window.showInformationMessage(`Saved the diagram to ${uri.path.split('/').pop()}.`);
    return uri;
  }
}

/** The editor of a diagram file (`database-diagram-file.md` §5): every edit is an edit of the text document. */
class DiagramFileEditor extends DiagramView {
  protected readonly mode = 'file' as const;

  constructor(
    panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    host: () => WorkspaceSchemaIndex | undefined,
    private readonly document: vscode.TextDocument
  ) {
    super(panel, extensionUri, host);
    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document === document && e.contentChanges.length > 0) this.refresh();
      })
    );
  }

  protected state(): ParsedDiagramFile {
    return parseDiagramFile(this.document.getText());
  }

  protected async commit(file: DiagramFile, view: ViewMove): Promise<void> {
    const doc = this.document;
    const old = doc.getText();
    const lf = stringifyDiagramFile(file);
    const text = doc.eol === vscode.EndOfLine.CRLF ? lf.replace(/\n/g, '\r\n') : lf;
    this.nextView = view;
    if (text === old) {
      this.refresh();
      return;
    }
    // the smallest edit: the text between the common start and the common end
    let start = 0;
    while (start < old.length && start < text.length && old[start] === text[start]) start++;
    let end = 0;
    while (end < old.length - start && end < text.length - start && old[old.length - 1 - end] === text[text.length - 1 - end]) end++;
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, new vscode.Range(doc.positionAt(start), doc.positionAt(old.length - end)), text.slice(start, text.length - end));
    await vscode.workspace.applyEdit(edit);
  }

  protected async undo(): Promise<void> {
    await vscode.commands.executeCommand('undo');
  }

  protected async redo(): Promise<void> {
    await vscode.commands.executeCommand('redo');
  }

  /** Both: VS Code does not tell an extension whether the document has anything to undo or redo. */
  protected history(): History {
    return { undo: true, redo: true };
  }

  protected async showWorkspace(file: DiagramFile): Promise<void> {
    await this.commit(showWorkspace(file), { fit: true });
  }

  protected async saveFromToolbar(): Promise<void> {
    await vscode.commands.executeCommand('workbench.action.files.save');
  }
}

/**
 * The folder `src` or `cfg` of an HDI database module that holds `file`, as a workspace path: the HDI Deployer
 * deploys what is there (`database-diagram-file.md` §1).
 */
async function hdiFolderOf(file: vscode.Uri): Promise<string | undefined> {
  let dir = vscode.Uri.joinPath(file, '..');
  for (let i = 0; i < 64; i++) {
    const parent = vscode.Uri.joinPath(dir, '..');
    if (parent.path === dir.path) return undefined;
    const name = dir.path.split('/').pop();
    if (name === 'src' || name === 'cfg') {
      try {
        await vscode.workspace.fs.stat(vscode.Uri.joinPath(parent, 'src', '.hdiconfig'));
        return vscode.workspace.asRelativePath(dir);
      } catch {
        // no database module here
      }
    }
    dir = parent;
  }
  return undefined;
}

/** Asks where to save a diagram (`database-diagram-file.md` §1). */
async function chooseTarget(title: string | undefined, folderFilter: string): Promise<vscode.Uri | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  let base = folders[0]?.uri;
  if (folders.length > 1 && folderFilter) base = folders.find((f) => f.name === folderFilter.split('/')[0])?.uri ?? base;
  const name = (title ?? '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'database-diagram';
  for (;;) {
    const chosen = await vscode.window.showSaveDialog({
      ...(base ? { defaultUri: vscode.Uri.joinPath(base, `${name}${DIAGRAM_FILE_SUFFIX}`) } : {}),
      filters: { 'Database Diagram': ['json'] },
      saveLabel: 'Save Diagram',
    });
    if (!chosen) return undefined;
    const uri = chosen.path.endsWith(DIAGRAM_FILE_SUFFIX)
      ? chosen
      : chosen.with({ path: `${chosen.path.replace(/(\.hanadiagram)?(\.json)?$/i, '')}${DIAGRAM_FILE_SUFFIX}` });
    const hdi = await hdiFolderOf(uri);
    if (!hdi) return uri;
    const choice = await vscode.window.showWarningMessage(
      `The HDI Deployer deploys the files of ${hdi}/. Save the diagram there anyway?`,
      { modal: true },
      'Save',
      'Choose Another Folder'
    );
    if (choice === 'Save') return uri;
    if (choice !== 'Choose Another Folder') return undefined;
  }
}

/**
 * Export… (§5): asks for a file, one file type per format, and writes the format that the file's extension picks:
 * the SVG of the webview, its PNG that `drawPng` has the webview draw, or the Mermaid text of the diagram with the
 * columns its boxes show, bare or in a Markdown code fence. `target` stands in for the dialog.
 */
async function exportDiagram(
  { svg, width, height }: { readonly svg: string; readonly width: number; readonly height: number },
  resolved: Pick<ResolvedDiagramFile, 'diagram' | 'columns'> | undefined,
  drawPng: (svg: string, width: number, height: number) => Promise<Uint8Array | undefined>,
  target?: vscode.Uri
): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  const chosen =
    target ??
    (await vscode.window.showSaveDialog({
      ...(folder ? { defaultUri: vscode.Uri.joinPath(folder, 'database-diagram.svg') } : {}),
      filters: Object.fromEntries(EXPORT_FILE_TYPES.map((t) => [t.name, [...t.extensions]])),
      saveLabel: 'Export',
    }));
  if (!chosen) return;
  const { format, path } = exportFormat(chosen.path);
  const uri = chosen.with({ path });
  const name = path.split('/').pop();
  if (format === 'png') {
    const size = pngSize(width, height);
    const png = await drawPng(svg, size.width, size.height);
    if (!png) {
      void vscode.window.showWarningMessage(PNG_FAILED);
      return;
    }
    await vscode.workspace.fs.writeFile(uri, png);
    const percent = Math.floor(size.scale * 100);
    void vscode.window.showInformationMessage(
      size.scale < 1
        ? `Exported the diagram to ${name} at ${percent} % of its size, the largest image that a canvas holds.`
        : `Exported the diagram to ${name}.`
    );
    return;
  }
  let text = svg;
  if (format !== 'svg') {
    if (!resolved) return;
    const mermaid = diagramToMermaid(resolved.diagram, resolved.columns);
    text = format === 'markdown' ? `\`\`\`mermaid\n${mermaid}\`\`\`\n` : mermaid;
  }
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(text));
  void vscode.window.showInformationMessage(`Exported the diagram to ${name}.`);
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
 * Hands the panel of Open and Show in Database Diagram a message as its webview sends it, and resolves when the
 * panel has handled it: the host tests click with it. An `export` writes `exportTo` without a save dialog. `false`
 * when there is no panel.
 */
export async function panelMessage(m: FromWebview, exportTo?: vscode.Uri): Promise<boolean> {
  const panel = DiagramPanel.open;
  await panel?.receive(m, exportTo);
  return panel !== undefined;
}

/**
 * Registers the commands and the file editor of the database diagram. `host` gives the workspace schema index of
 * the session. The commands return the diagram they show, or the file they save, for the tests.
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
    const panel = DiagramPanel.show(extensionUri, host, vscode.ViewColumn.Active);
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
      void vscode.window.showInformationMessage('The file defines no table, view, table type or routine of the workspace schema index.');
      return undefined;
    }
    const panel = DiagramPanel.show(extensionUri, host, vscode.ViewColumn.Beside);
    const title = nodes.length === 1 ? nodes[0].label : `${nodes[0].label} and ${nodes.length - 1} more`;
    return panel.setScope({ focus: nodes, title });
  };

  const saveDiagram = async (target?: vscode.Uri): Promise<vscode.Uri | undefined> => {
    const panel = DiagramPanel.open;
    if (!panel) {
      void vscode.window.showInformationMessage('Open a database diagram first: SAP HANA: Open Database Diagram.');
      return undefined;
    }
    return panel.save(target instanceof vscode.Uri ? target : undefined);
  };

  const provider: vscode.CustomTextEditorProvider = {
    resolveCustomTextEditor(document, panel) {
      new DiagramFileEditor(panel, extensionUri, host, document);
    },
  };

  return [
    vscode.commands.registerCommand(OPEN_DIAGRAM_COMMAND, openDiagram),
    vscode.commands.registerCommand(SHOW_IN_DIAGRAM_COMMAND, showInDiagram),
    vscode.commands.registerCommand(SAVE_DIAGRAM_COMMAND, saveDiagram),
    vscode.window.registerCustomEditorProvider(FILE_VIEW_TYPE, provider, { supportsMultipleEditorsPerDocument: true }),
  ];
}

