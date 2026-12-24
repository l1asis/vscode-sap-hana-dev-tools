/**
 * VS Code side of the calculation view graph (docs/specs/diagnostics/calculation-view-graph.md §1, §5 – §9): the
 * command, a panel per file, its updates from the text document and the analyzer's findings, and the selection that
 * the graph and the text editor share.
 */
import * as vscode from 'vscode';
import { readCalculationView, type CalculationViewModel } from '../analyzer/calculationview-model';
import { calculationViewNames, certainSources } from '../analyzer/calculationview-sources';
import type { SchemaIndex } from '../analyzer/schema-index';
import type { DiagnosticSeverityLevel } from '../analyzer/types';
import { DIAGNOSTIC_SOURCE } from '../analyzer/vscode-provider';
import { readsAny } from '../analyzer/workspace-analysis';
import type { WorkspaceSchemaIndex } from '../sql/vscode-schema-index';
import { calculationViewDetails, type CalculationViewDetails } from './calculation-view-details';
import { calculationViewGraph, findingsByPart, partAt, type CalculationViewGraph, type GraphFinding } from './calculation-view-graph';
import { GRAPH_ICON, graphPage } from './graph-page';
import type { FromGraphView, ToGraphView } from './graph-protocol';
import { CODICONS_PATH, pageNonce } from './page';

export const OPEN_GRAPH_COMMAND = 'hanasql.openCalculationViewGraph';
const PANEL_TYPE = 'hanasql.calculationViewGraph';
const LANGUAGES: readonly string[] = ['calculationview', 'hdbcalculationview'];
/** After the last change of the text (§8); the analyzer waits 200 ms, so its findings come with the graph. */
const UPDATE_DELAY_MS = 300;

type GraphMessage = Extract<ToGraphView, { type: 'graph' }>;
/** The message of an update as the webview gets it, and the file it is of: the result of the command, for the tests. */
export type ShownGraph = Omit<GraphMessage, 'type'>;

const SEVERITIES: Readonly<Record<vscode.DiagnosticSeverity, DiagnosticSeverityLevel>> = {
  [vscode.DiagnosticSeverity.Error]: 'error',
  [vscode.DiagnosticSeverity.Warning]: 'warning',
  [vscode.DiagnosticSeverity.Information]: 'information',
  [vscode.DiagnosticSeverity.Hint]: 'hint',
};

/** What a text gives to draw. */
interface Drawn {
  readonly graph: CalculationViewGraph;
  readonly details: CalculationViewDetails;
}
const EMPTY: Drawn = { graph: { parts: [], lines: [] }, details: { parts: {}, columns: {} } };

const listeners = new Set<(m: ToGraphView, uri: vscode.Uri) => void>();

/** Reports every message a graph sends its webview, with the graph's file: the host tests read them. */
export function onGraphMessage(listener: (m: ToGraphView, uri: vscode.Uri) => void): vscode.Disposable {
  listeners.add(listener);
  return new vscode.Disposable(() => listeners.delete(listener));
}

/** Hands the graph of `uri` a message as its webview sends it, and resolves when it is handled; `false` without a graph. */
export async function graphMessage(uri: vscode.Uri, m: FromGraphView): Promise<boolean> {
  const panel = GraphPanel.of(uri);
  await panel?.receive(m);
  return panel !== undefined;
}

/** The place of `uri` after a rename of it or of a folder around it; `undefined` when the rename is of something else. */
function renamed(uri: vscode.Uri, from: vscode.Uri, to: vscode.Uri): vscode.Uri | undefined {
  if (uri.toString() === from.toString()) return to;
  const folder = from.path.endsWith('/') ? from.path : `${from.path}/`;
  const inside = uri.scheme === from.scheme && uri.authority === from.authority && uri.path.startsWith(folder);
  return inside ? vscode.Uri.joinPath(to, uri.path.slice(folder.length)) : undefined;
}

const titleOf = (uri: vscode.Uri): string => `Graph: ${uri.path.slice(uri.path.lastIndexOf('/') + 1)}`;

/** The graph of one file. */
class GraphPanel {
  private static readonly open = new Map<string, GraphPanel>();
  private readonly disposables: vscode.Disposable[] = [];
  /** Reports changes of the file on the disk. */
  private watcher: vscode.Disposable | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private ready = false;
  /** Something changed while the panel was hidden. */
  private outdated = false;
  /** The graph of one version of the text, with the columns checked against one state of the index. */
  private read: { readonly document: vscode.TextDocument; readonly version: number; readonly index: SchemaIndex | undefined; readonly indexVersion: number | undefined; readonly model: CalculationViewModel; readonly shown: Drawn } | undefined;
  /** The graph of the last text without XML errors (§3.3). */
  private good: Drawn | undefined;
  private current: string | undefined;

  static of(uri: vscode.Uri): GraphPanel | undefined {
    return GraphPanel.open.get(uri.toString());
  }

  /** The panel of `uri`, shown again, or a new one beside the active editor, which keeps the focus. */
  static show(extensionUri: vscode.Uri, uri: vscode.Uri, schemaIndex: WorkspaceSchemaIndex | undefined): GraphPanel {
    const existing = GraphPanel.of(uri);
    if (existing) {
      existing.panel.reveal(undefined, false);
      return existing;
    }
    const panel = vscode.window.createWebviewPanel(PANEL_TYPE, titleOf(uri), { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true });
    return new GraphPanel(panel, extensionUri, uri, schemaIndex);
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    /** The file; another one after a rename. */
    private uri: vscode.Uri,
    private readonly schemaIndex: WorkspaceSchemaIndex | undefined
  ) {
    const at = (p: string): vscode.Uri => vscode.Uri.joinPath(extensionUri, ...p.split('/'));
    GraphPanel.open.set(uri.toString(), this);
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [at('resources/diagram'), at('out/src/diagram/webview'), at(CODICONS_PATH.slice(0, CODICONS_PATH.lastIndexOf('/')))],
    };
    panel.iconPath = { light: at(GRAPH_ICON.light), dark: at(GRAPH_ICON.dark) };
    panel.webview.html = graphPage({
      cspSource: panel.webview.cspSource,
      nonce: pageNonce(),
      resource: (p) => panel.webview.asWebviewUri(at(p)).toString(),
    });
    const own = (other: vscode.Uri): boolean => other.toString() === this.uri.toString();
    this.disposables.push(
      panel.onDidDispose(() => this.dispose()),
      panel.webview.onDidReceiveMessage((m: FromGraphView) => void this.receive(m)),
      panel.onDidChangeViewState(() => {
        if (panel.visible && this.outdated) void this.update();
      }),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (own(e.document.uri) && e.contentChanges.length > 0) this.schedule();
      }),
      vscode.languages.onDidChangeDiagnostics((e) => {
        if (e.uris.some(own)) this.schedule();
      }),
      // the marks of columns follow the tables, also while the rule that reports them is off
      ...(schemaIndex
        ? [
            schemaIndex.onDidChangeSignatures((names) => {
              if (this.read && readsAny(calculationViewNames(this.read.document.getText()), names)) this.schedule();
            }),
          ]
        : []),
      vscode.window.onDidChangeTextEditorSelection((e) => {
        if (own(e.textEditor.document.uri)) this.followCursor(e.textEditor);
      }),
      vscode.window.onDidChangeActiveTextEditor((e) => {
        if (e && own(e.document.uri)) this.followCursor(e);
      }),
      vscode.workspace.onDidRenameFiles(({ files }) => {
        for (const { oldUri, newUri } of files) {
          const now = renamed(this.uri, oldUri, newUri);
          if (now) return this.follow(now);
        }
      })
    );
    this.watch();
  }

  /** Watches the file on the disk: one that no editor has open changes there alone. */
  private watch(): void {
    this.watcher?.dispose();
    this.watcher = undefined;
    if (this.uri.scheme !== 'file') return;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.joinPath(this.uri, '..'), '*'), true, false, true);
    watcher.onDidChange((changed) => {
      if (changed.toString() === this.uri.toString()) this.schedule();
    });
    this.watcher = watcher;
  }

  /** Goes on with the file under its new name (§8). */
  private follow(uri: vscode.Uri): void {
    // the renamed file took the place of one that has a graph of its own, which now shows this file
    const existing = GraphPanel.of(uri);
    if (existing) {
      existing.schedule();
      this.panel.dispose();
      return;
    }
    GraphPanel.open.delete(this.uri.toString());
    GraphPanel.open.set(uri.toString(), this);
    this.uri = uri;
    this.panel.title = titleOf(uri);
    this.watch();
    this.schedule();
  }

  private dispose(): void {
    GraphPanel.open.delete(this.uri.toString());
    if (this.timer) clearTimeout(this.timer);
    this.watcher?.dispose();
    for (const d of this.disposables) d.dispose();
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.panel.visible) void this.update();
      else this.outdated = true;
    }, UPDATE_DELAY_MS);
  }

  /** The graph of the text as it is now, read once per version of the text and of the index. */
  private graphOf(document: vscode.TextDocument): NonNullable<GraphPanel['read']> {
    const index = this.schemaIndex?.isEnabled() ? this.schemaIndex.index : undefined;
    if (this.read?.document !== document || this.read.version !== document.version || this.read.index !== index || this.read.indexVersion !== index?.version) {
      const text = document.getText();
      const model = readCalculationView(text);
      const graph = calculationViewGraph(model);
      const details = calculationViewDetails(text, model, graph, certainSources(model, index, this.uri.toString()));
      this.read = { document, version: document.version, index, indexVersion: index?.version, model, shown: { graph, details } };
    }
    return this.read;
  }

  /** Reads the text and the findings, and draws them (§3, §8). */
  async update(): Promise<ShownGraph | undefined> {
    this.outdated = false;
    let document: vscode.TextDocument;
    try {
      document = await vscode.workspace.openTextDocument(this.uri);
    } catch {
      return this.draw({ ...(this.good ?? EMPTY), findings: {}, stale: true, note: 'The file cannot be read' });
    }
    const { model, shown: read } = this.graphOf(document);
    const { graph } = read;
    const broken = model.errors.length > 0;
    if (!broken) this.good = graph.parts.length > 0 ? read : undefined;
    const stale = broken && this.good !== undefined;
    const shown = stale ? this.good! : read;
    const line = broken ? document.positionAt(model.errors[0].start).line + 1 : 0;
    const note = stale
      ? `XML error in line ${line}: this is the last graph before it`
      : broken
        ? `XML error in line ${line}: ${graph.parts.length > 0 ? 'parts of the graph may be missing' : 'there is no graph to show'}`
        : graph.parts.length === 0
          ? 'The file has no calculation scenario with a data source or a node'
          : undefined;
    const drawn = this.draw({ ...shown, findings: this.findings(document, graph, shown.graph), stale, ...(note ? { note } : {}) });
    const editor = this.editor();
    if (editor) this.followCursor(editor);
    return drawn;
  }

  private draw(m: ShownGraph): ShownGraph {
    this.post({ type: 'graph', ...m });
    return m;
  }

  /** The analyzer's findings by the part of `shown` that has them; `graph` is that of the text (§3.2). */
  private findings(document: vscode.TextDocument, graph: CalculationViewGraph, shown: CalculationViewGraph): Record<string, readonly GraphFinding[]> {
    const own = vscode.languages.getDiagnostics(this.uri).filter((d) => d.source === DIAGNOSTIC_SOURCE);
    const found = findingsByPart(
      graph,
      own.map((d) => {
        const code = typeof d.code === 'object' ? d.code.value : d.code;
        return { severity: SEVERITIES[d.severity], text: code === undefined ? d.message : `${code}: ${d.message}`, start: document.offsetAt(d.range.start) };
      })
    );
    if (shown === graph) return found;
    const ids = new Set(shown.parts.map((p) => p.id));
    const out: Record<string, GraphFinding[]> = {};
    for (const [id, list] of Object.entries(found)) (out[ids.has(id) ? id : ''] ??= []).push(...list);
    return out;
  }

  /** A text editor that shows the file, the active one first. */
  private editor(): vscode.TextEditor | undefined {
    const own = (e: vscode.TextEditor | undefined): boolean => e?.document.uri.toString() === this.uri.toString();
    return own(vscode.window.activeTextEditor) ? vscode.window.activeTextEditor : vscode.window.visibleTextEditors.find(own);
  }

  /** Marks the part at the cursor (§7.2). After a change of the text the update that follows does it. */
  private followCursor(editor: vscode.TextEditor): void {
    const { document, selection } = editor;
    if (!this.ready || !this.panel.visible || (this.timer && this.read?.version !== document.version)) return;
    const id = partAt(this.graphOf(document).shown.graph, document.offsetAt(selection.active))?.id;
    if (id === this.current) return;
    this.current = id;
    this.post({ type: 'current', ...(id !== undefined ? { id } : {}) });
  }

  async receive(m: FromGraphView): Promise<void> {
    if (m.type === 'ready') {
      // a new page knows nothing yet
      this.ready = true;
      this.current = undefined;
      await this.update();
      return;
    }
    await this.reveal(m.id, m.preview);
  }

  /**
   * Selects the XML element of a part, a line or an entry of the details in the text editor (§7.1, §9.3), with the cursor at its start, so that its
   * first line shows and the cursor is in it. `preview`: the graph keeps the focus.
   */
  private async reveal(id: string, preview: boolean): Promise<void> {
    try {
      const document = await vscode.workspace.openTextDocument(this.uri);
      const { graph, details } = this.graphOf(document).shown;
      const entries = Object.values(details.parts).flatMap((sections) => sections.flatMap((s) => s.entries));
      const uses = Object.values(details.columns).flatMap((c) => c.uses);
      const target = [...graph.parts, ...graph.lines, ...entries, ...uses].find((x) => x.id === id);
      // a faded graph can show a part that the text no longer has
      if (!target) return;
      const editor = await vscode.window.showTextDocument(document, { viewColumn: this.editorColumn(), preserveFocus: preview, preview: false });
      const [start, end] = [document.positionAt(target.start), document.positionAt(target.end)];
      editor.selection = new vscode.Selection(end, start);
      editor.revealRange(new vscode.Range(start, start), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    } catch {
      void vscode.window.showWarningMessage('The file of this graph cannot be opened.');
    }
  }

  /** The group that has the file open, else the one next to the graph. */
  private editorColumn(): vscode.ViewColumn {
    const visible = this.editor()?.viewColumn;
    if (visible !== undefined) return visible;
    const group = vscode.window.tabGroups.all.find((g) => g.tabs.some((t) => t.input instanceof vscode.TabInputText && t.input.uri.toString() === this.uri.toString()));
    return group?.viewColumn ?? (this.panel.viewColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One);
  }

  private post(m: ToGraphView): void {
    if (this.ready) void this.panel.webview.postMessage(m);
    for (const listener of listeners) listener(m, this.uri);
  }
}

/** Registers the command of the calculation view graph. It returns the graph it shows, for the tests. */
export function registerCalculationViewGraph(extensionUri: vscode.Uri, schemaIndex: () => WorkspaceSchemaIndex | undefined): vscode.Disposable[] {
  const openGraph = async (target?: vscode.Uri): Promise<ShownGraph | undefined> => {
    const active = vscode.window.activeTextEditor?.document;
    const uri = target instanceof vscode.Uri ? target : active?.uri;
    const document = uri && (await vscode.workspace.openTextDocument(uri));
    if (!document || !LANGUAGES.includes(document.languageId)) {
      void vscode.window.showInformationMessage('Open a calculation view first: a .calculationview or .hdbcalculationview file.');
      return undefined;
    }
    // from the Explorer the file may have no editor yet: the graph opens beside it
    if (!vscode.window.visibleTextEditors.some((e) => e.document === document)) await vscode.window.showTextDocument(document);
    return GraphPanel.show(extensionUri, document.uri, schemaIndex()).update();
  };
  return [vscode.commands.registerCommand(OPEN_GRAPH_COMMAND, openGraph)];
}
