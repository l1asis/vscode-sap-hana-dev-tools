/** The database diagram of a connected database: its command and its panel (`docs/specs/connectivity/catalog-diagram.md` §1, §4, §5). */
import * as vscode from 'vscode';
import type { IndexedObject } from '../analyzer/schema-index';
import { kindsForFocus, type Diagram } from '../diagram/database-diagram';
import { emptyDiagramFile, showWorkspace, type DiagramFile, type ResolvedDiagramFile } from '../diagram/diagram-file';
import type { DiagramArrangement, DiagramFilter, FromWebview } from '../diagram/protocol';
import { readingText } from '../diagram/page';
import { displayPath, MemoryDiagramView } from '../diagram/vscode-diagram';
import type { WorkspaceSchemaIndex } from '../sql/vscode-schema-index';
import { PUBLIC_SCHEMA, type Catalog } from './catalog';
import { CatalogGraph, createdIn, placeOf, RequestStopped, type CatalogDrawing, type Sought } from './catalog-diagram';
import { fileOf, type CatalogObject } from './catalog-objects';
import { ConnectionError } from './connection-error';
import { definitionsOf } from './vscode-catalog';
import { catalogKey, type CatalogAccess } from './vscode-catalog-access';
import { CatalogNode, labelOf, type CatalogTree } from './vscode-catalog-tree';
import type { PickedConnection } from './vscode-connections';
import { info } from './vscode-repository-access';

export const SHOW_CATALOG_IN_DIAGRAM_COMMAND = 'hanasql.showCatalogInDiagram';
const VIEW_TYPE = 'hanasql.catalogDiagram';

/** What the panel needs of the extension. */
export interface CatalogDiagramServices {
  readonly extensionUri: vscode.Uri;
  readonly access: Pick<CatalogAccess, 'use'>;
  readonly workspaceIndex: () => WorkspaceSchemaIndex | undefined;
  /** The document with the definition of an object. `undefined` when the user cancels the login. */
  readonly definitionOf: (entry: PickedConnection, object: CatalogObject) => Promise<vscode.Uri | undefined>;
  readonly log: (line: string) => void;
}

/** What the command shows. */
interface Subject {
  readonly entry: PickedConnection;
  readonly schema: string;
  /** Missing for the whole schema. */
  readonly object?: CatalogObject;
  /** The name filter. */
  readonly name?: string;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

class CatalogDiagramPanel extends MemoryDiagramView {
  private static current: CatalogDiagramPanel | undefined;
  protected readonly mode = 'catalog' as const;
  private subject!: Subject;
  private source!: CatalogGraph;
  /** The last drawing with the graph that it came from. */
  private shown: (CatalogDrawing & { readonly source: CatalogGraph }) | undefined;
  /** Why the last request failed. It stays, so that nothing logs in again by itself. */
  private failure: string | undefined;
  /** Counts the requests. Only the newest one draws. */
  private request = 0;
  /** The request that runs. */
  private running: Promise<Diagram | undefined> | undefined;
  /** Counts the definitions that were asked for. */
  private asked = 0;
  private indexed = false;
  /** The workspace files at the boxes of the drawing. */
  private marks = '';

  constructor(
    panel: vscode.WebviewPanel,
    private readonly services: CatalogDiagramServices,
    entry: PickedConnection,
  ) {
    super(panel, services.extensionUri, services.workspaceIndex, entry.connection.name);
    void this.built.then(() => {
      this.indexed = true;
      this.indexRead();
    });
  }

  static get open(): CatalogDiagramPanel | undefined {
    return CatalogDiagramPanel.current;
  }

  /** Shows `subject` in the panel of the window. Gives the diagram once it is drawn. */
  static show(services: CatalogDiagramServices, subject: Subject): Promise<Diagram | undefined> {
    const known = CatalogDiagramPanel.current;
    if (known) known.panel.reveal(undefined, false);
    else {
      const panel = vscode.window.createWebviewPanel(VIEW_TYPE, 'Database Diagram', vscode.ViewColumn.Active, { enableScripts: true });
      CatalogDiagramPanel.current = new CatalogDiagramPanel(panel, services, subject.entry);
    }
    return CatalogDiagramPanel.current!.showSubject(subject);
  }

  protected override dispose(): void {
    if (CatalogDiagramPanel.current === this) CatalogDiagramPanel.current = undefined;
    this.request++;
    super.dispose();
  }

  // ---- what is shown ----------------------------------------------------------------------------------------------

  private showSubject(subject: Subject): Promise<Diagram | undefined> {
    const { object, name } = subject;
    const filter = this.file.filter;
    const isTableFunction = object?.kind === 'function' && object.type === 'TABLE';
    const kinds = object && ['procedure', 'function', 'library'].includes(object.kind) ? kindsForFocus(filter.kinds, [{ kind: isTableFunction ? 'function' : 'routine' }]) : filter.kinds;
    this.subject = subject;
    this.shown = undefined;
    this.resolved = undefined;
    this.unlimited = false;
    this.start(emptyDiagramFile({ ...filter, kinds, folder: '', name: name ?? '' }, object ? [fileOf(object.kind, object.schema, object.name)] : undefined));
    if (this.ready) this.post({ type: 'status', text: readingText(subject.entry.connection.name), clear: true });
    return this.readAgain();
  }

  /** Forgets what was read. */
  private readAgain(): Promise<Diagram | undefined> {
    const { entry } = this.subject;
    const { access } = this.services;
    this.source = new CatalogGraph({
      connection: entry.connection.name,
      ask: async <T>(run: (catalog: Catalog) => Promise<T>): Promise<T> => {
        const answer = await access.use(entry, run);
        if (answer === undefined) throw new Error('not connected.');
        return answer;
      },
      systemView: (ref) => this.host()?.index.systemView(ref),
      workspaceOf: (object) => {
        const own = this.definedAs(object);
        return own && displayPath(own);
      },
    });
    // a request for the objects of before has nothing to do with the new one
    this.running = undefined;
    return this.update();
  }

  /** The object of the workspace with the name of one of the catalog. */
  private definedAs(object: CatalogObject): IndexedObject | undefined {
    const host = this.host();
    return this.indexed && host?.isEnabled() ? definitionsOf(host.index, object)[0] : undefined;
  }

  isOf(entry: PickedConnection): boolean {
    return catalogKey(entry) === catalogKey(this.subject.entry);
  }

  /** Reads what the diagram misses, and draws it. `undefined` when it cannot be read, or a newer request took its place. */
  private update(): Promise<Diagram | undefined> {
    this.failure = undefined;
    const { entry, schema, object } = this.subject;
    const label = this.file.focus && object ? labelOf(object).label : schema;
    this.panel.title = `Database Diagram: ${label} · ${entry.connection.name}`;
    const own = ++this.request;
    const before = this.running;
    const running = (async () => {
      // one after the other: both may miss the same
      await before;
      return this.read(own);
    })();
    this.running = running;
    return running;
  }

  private async read(own: number): Promise<Diagram | undefined> {
    const { source } = this;
    const { entry, schema } = this.subject;
    const stopped = (): boolean => own !== this.request;
    if (stopped()) return undefined;
    const { limit, file } = this;
    try {
      const drawing = await source.draw({ file, schema, limit }, (objects) => {
        if (stopped()) throw new RequestStopped();
        this.status(`${readingText(entry.connection.name)}${objects ? ` ${objects} object${objects === 1 ? '' : 's'}` : ''}`);
      });
      if (stopped()) return undefined;
      // the setting was changed in the meantime
      if (limit !== this.limit) return await this.read(own);
      this.shown = { ...drawing, source };
      return this.redraw();
    } catch (error) {
      if (stopped()) return undefined;
      this.failure = messageOf(error);
      if (error instanceof ConnectionError) this.services.log(`Catalog: ${this.failure}`);
      this.showFailure();
      return undefined;
    } finally {
      if (!stopped()) this.running = undefined;
    }
  }

  private redraw(): Diagram {
    const { graph, resolved } = this.shown!;
    this.marks = this.marksOfShown();
    return this.draw(this.file, graph, resolved);
  }

  private marksOfShown(): string {
    const { source, resolved } = this.shown!;
    return JSON.stringify(resolved.diagram.nodes.map((n) => {
      const object = source.objectOf(n);
      const own = object && this.definedAs(object);
      return own ? displayPath(own) : '';
    }));
  }

  private showFailure(): void {
    if (!this.ready) return;
    this.post({ type: 'history', ...this.history() });
    this.post({ type: 'status', text: `The diagram cannot be read: ${this.failure}`, ...(this.shown ? {} : { clear: true as const }) });
  }

  /** A new page, or a change of the settings or of the workspace index. */
  protected override refresh(): Diagram | undefined {
    // the request that runs draws
    if (this.running) return undefined;
    if (this.failure === undefined) void this.update();
    else {
      if (this.shown) this.redraw();
      this.showFailure();
    }
    return undefined;
  }

  protected override indexRead(): void {
    if (this.shown && !this.running && this.marksOfShown() !== this.marks) this.refresh();
  }

  protected override untilReadable(): Promise<void> {
    return Promise.resolve();
  }

  protected override changed(): void {
    void this.update();
  }

  override reload(): void {
    void this.readAgain();
  }

  // ---- differences from the diagram of the workspace --------------------------------------------------------------

  /** An object that is gone leaves the diagram. */
  protected override arrangementOf(r: ResolvedDiagramFile): DiagramArrangement {
    return { ...super.arrangementOf(r), missing: [], missingCount: 0 };
  }

  protected async showWorkspace(file: DiagramFile): Promise<void> {
    const filter: DiagramFilter = { ...file.filter, name: '' };
    await this.commit({ ...showWorkspace(file), filter }, { fit: true });
  }

  protected async saveFromToolbar(): Promise<void> {
    // the page has no Save Diagram
  }

  protected override async sendColumns(ids: readonly string[]): Promise<void> {
    const { shown } = this;
    if (!shown) return;
    const edges = new Map(shown.resolved.diagram.edges.map((e) => [e.id, e]));
    for (const id of ids) {
      const edge = edges.get(id);
      if (!edge) continue;
      try {
        const columns = await shown.source.columnsOf(edge, shown);
        if (this.shown !== shown) return;
        if (columns) this.post({ type: 'columns', id, columns });
      } catch (error) {
        this.status(`The columns cannot be read: ${messageOf(error)}`);
        return;
      }
      // a table that hundreds of routines use must not hold up the other features
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  // ---- definitions (§5) -------------------------------------------------------------------------------------------

  protected override async open(id: string, column: string | undefined, preview: boolean): Promise<void> {
    const { shown } = this;
    const node = shown?.resolved.diagram.nodes.find((n) => n.id === id);
    const object = node && shown!.source.objectOf(node);
    if (object) await this.show(object, column !== undefined ? { column } : {}, preview);
  }

  protected override async openEdge(id: string, preview: boolean): Promise<void> {
    const { shown } = this;
    const edge = shown?.resolved.diagram.edges.find((e) => e.id === id);
    const object = edge && shown!.source.objectOf(edge);
    if (object) await this.show(object, shown!.source.soughtOf(edge, shown!), preview);
  }

  /** Shows a definition at what is sought: in the file of the workspace, or the one of the database. */
  private async show(object: CatalogObject, sought: Sought, preview: boolean): Promise<void> {
    const own = ++this.asked;
    const defined = this.definedAs(object);
    if (defined) {
      const { start, end } = placeOf(defined, sought);
      return this.reveal(defined.file, start, end, preview);
    }
    try {
      const uri = await this.services.definitionOf(this.subject.entry, object);
      // the user clicked on something else in the meantime
      if (!uri || own !== this.asked) return;
      const text = (await vscode.workspace.openTextDocument(uri)).getText();
      const created = createdIn(text, new Set([object.kind]));
      const { start, end } = created ? placeOf(created, sought) : { start: 0, end: 0 };
      await this.reveal(uri.toString(), start, end, preview);
    } catch (error) {
      this.status(`The definition of ${labelOf(object).label} cannot be read: ${messageOf(error)}`);
    }
  }
}

/** Hands the panel a message as its webview sends it: the host tests click with it. `false` when there is no panel. */
export async function catalogPanelMessage(m: FromWebview, exportTo?: vscode.Uri): Promise<boolean> {
  const panel = CatalogDiagramPanel.open;
  await panel?.receive(m, exportTo);
  return panel !== undefined;
}

/** What the command shows for a node of the view. `undefined` after a message. */
async function subjectOf(node: CatalogNode, tree: Pick<CatalogTree, 'filterOf'>, access: Pick<CatalogAccess, 'use'>): Promise<Subject | undefined> {
  const { entry, subject: { schema, object } } = node;
  if (!object) return schema === undefined || schema === PUBLIC_SCHEMA ? undefined : { entry, schema, name: tree.filterOf(node) };
  let shown: CatalogObject | undefined = object;
  if (object.kind === 'synonym') {
    const found = await vscode.window.withProgress({ location: { viewId: 'hanasql.connections' } }, () => access.use(entry, async (catalog) => ({ target: await catalog.behind(object) })));
    if (!found) return undefined;
    shown = found.target;
  }
  const { target, name } = object;
  if (!shown) return void info(target?.database ? `${name} stands for an object of the database ${target.database}. The diagram shows one database.` : `the object that ${name} stands for is not in the catalog of ${entry.connection.name}, or you may not see it.`);
  if (shown.kind === 'sequence' || shown.kind === 'trigger') return void info(`${name} stands for a ${shown.kind}, which has no place in the diagram.`);
  return { entry, schema: shown.schema, object: shown };
}

/** Registers the command. It gives the diagram that it shows, for the tests. */
export function registerCatalogDiagram(services: CatalogDiagramServices, tree: Pick<CatalogTree, 'filterOf' | 'onDidRefresh'>): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand(SHOW_CATALOG_IN_DIAGRAM_COMMAND, async (node?: unknown): Promise<Diagram | undefined> => {
      if (!(node instanceof CatalogNode)) return undefined;
      try {
        const subject = await subjectOf(node, tree, services.access);
        return subject && (await CatalogDiagramPanel.show(services, subject));
      } catch (error) {
        const text = messageOf(error);
        if (error instanceof ConnectionError) services.log(`Catalog: ${text}`);
        void vscode.window.showErrorMessage(`SAP HANA: ${text}`);
        return undefined;
      }
    }),
    tree.onDidRefresh((entry) => {
      const panel = CatalogDiagramPanel.open;
      if (panel?.isOf(entry)) panel.reload();
    }),
  ];
}
