/** Finds the table or view that the user means, and shows its rows in a tab (`docs/specs/connectivity/data-preview.md` §1, §5). */
import * as vscode from 'vscode';
import { fullNameOf, PUBLIC_SCHEMA, SCRIPT_LANGUAGE, type IndexedObject, type ObjectReference } from '../analyzer/schema-index';
import { statementObjectAt } from '../sql/statement-generator';
import type { WorkspaceSchemaIndex } from '../sql/vscode-schema-index';
import { nameAround } from '../sql/workspace-intellisense';
import { keyOf, type Catalog } from './catalog';
import { canPreview, type CatalogObject } from './catalog-objects';
import { ConnectionError } from './connection-error';
import { noPrivilege } from './data-preview';
import type { ResultsRequest, ToResults } from './results-protocol';
import { builtIndex, findDefined, pickDefined, pickSchema } from './vscode-catalog';
import { catalogKey, type CatalogAccess } from './vscode-catalog-access';
import { CatalogNode } from './vscode-catalog-tree';
import type { Connections, PickedConnection } from './vscode-connections';
import { PreviewTab, type PreviewHost } from './vscode-preview-tab';
import { info } from './vscode-repository-access';
import type { RepositoryDocuments } from './vscode-repository-documents';
import type { ResultsView } from './vscode-results';
import type { SqlConsoles } from './vscode-sql-consoles';

/** The languages where a name that no file defines can be one of the database. */
const SQL = new Set([SCRIPT_LANGUAGE, 'hdbprocedure', 'hdbfunction', 'hdbtablefunction', 'hdbscalarfunction', 'hdblibrary', 'hdbview', 'hdbprojectionview']);
const KINDS: ReadonlySet<string> = new Set(['table', 'view', 'synonym']);
const hasRows = ({ kind }: Pick<IndexedObject, 'kind'>): boolean => KINDS.has(kind);

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** What the user wants to see. */
type Wanted =
  /** An object that a file defines. */
  | { readonly defined: IndexedObject; readonly name: string }
  /** A name that only the database can know, and what counts when it does not. */
  | { readonly written: ObjectReference; readonly otherwise?: { readonly defined: IndexedObject; readonly name: string } };

let previews: DataPreviews | undefined;
const messageListeners = new Set<(message: ToResults) => void>();

/** Reports every message to the tabs: the host tests read them. */
export function onPreviewMessage(listener: (message: ToResults) => void): vscode.Disposable {
  messageListeners.add(listener);
  return new vscode.Disposable(() => messageListeners.delete(listener));
}

/** Hands a request to the tab that was shown last, as its page sends it: the host tests use it. */
export const previewRequest = async (request: ResultsRequest): Promise<void> => previews?.shownLast?.view.answer(request);

export class DataPreviews implements vscode.Disposable {
  private readonly tabs = new Map<string, PreviewTab>();
  /** The objects that are on their way to a tab. */
  private readonly opening = new Set<string>();
  private readonly disposables: vscode.Disposable[];
  shownLast: PreviewTab | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly connections: Pick<Connections, 'anyFor' | 'sessionToRun'>,
    private readonly access: Pick<CatalogAccess, 'use'>,
    private readonly consoles: Pick<SqlConsoles, 'openWith' | 'of'>,
    private readonly workspaceIndex: () => WorkspaceSchemaIndex | undefined,
    private readonly memory: vscode.Memento,
    private readonly values: RepositoryDocuments,
    private readonly log: (line: string) => void,
  ) {
    previews = this;
    this.disposables = [
      vscode.commands.registerCommand('hanasql.previewData', (uri?: unknown, selected?: unknown) => this.report(() => this.previewFile(uri instanceof vscode.Uri ? uri : undefined, Array.isArray(selected)))),
      vscode.commands.registerCommand('hanasql.previewCatalogData', (node?: unknown) =>
        this.report(async () => {
          if (node instanceof CatalogNode && node.subject.object && canPreview(node.subject.object)) await this.open(node.entry, node.subject.object);
        }),
      ),
    ];
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
    for (const tab of [...this.tabs.values()]) tab.dispose();
  }

  /** The results of the tab that has the focus. */
  get activeView(): ResultsView | undefined {
    return [...this.tabs.values()].find(({ isActive }) => isActive)?.view;
  }

  private async report(run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      if (error instanceof vscode.CancellationError) return;
      this.log(`Data preview: ${error instanceof ConnectionError && error.cause instanceof Error ? error.cause.message : messageOf(error)}`);
      void vscode.window.showErrorMessage(`SAP HANA: ${messageOf(error)}`);
    }
  }

  private ask<T>(entry: PickedConnection, run: (catalog: Catalog) => Promise<T>): Thenable<T | undefined> {
    return vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `Reading the catalog of ${entry.connection.name}\u2026` }, () => this.access.use(entry, run));
  }

  private async open(entry: PickedConnection, object: CatalogObject): Promise<void> {
    const key = `${catalogKey(entry)} ${keyOf(object)}`;
    if (this.opening.has(key)) return;
    this.opening.add(key);
    let tab: PreviewTab | undefined;
    let parameters;
    try {
      parameters = await this.ask(entry, (catalog) => catalog.previewParameters(object));
      // the user left the login
      if (!parameters) return;
      tab = this.tabs.get(key);
      if (!tab) {
        const host: PreviewHost = {
          extensionUri: this.extensionUri,
          connections: this.connections,
          consoles: this.consoles,
          memory: this.memory,
          values: this.values,
          report: (run) => this.report(run),
          posted: (message) => messageListeners.forEach((listener) => listener(message)),
          closed: () => {
            this.tabs.delete(key);
            if (this.shownLast === tab) this.shownLast = undefined;
          },
        };
        tab = new PreviewTab(host, entry, object);
        this.tabs.set(key, tab);
      }
    } finally {
      this.opening.delete(key);
    }
    this.shownLast = tab;
    await tab.show(parameters);
  }

  // ---- from a file (§1) -----------------------------------------------------------------------------------------------

  /** `isFile`: the user chose the file and not a place in it. */
  private async previewFile(given: vscode.Uri | undefined, isFile: boolean): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const uri = given ?? editor?.document.uri;
    if (!uri) return info('open a file first. Put the cursor on the name of a table or view.');
    const wanted = await this.wantedIn(uri, !isFile && editor?.document.uri.toString() === uri.toString() ? editor : undefined);
    if (!wanted) return;
    const entry = await this.connections.anyFor([uri]);
    if (!entry) return;
    const object = await this.find(entry, wanted, this.consoles.of(uri)?.sql.schema);
    if (object) await this.open(entry, object);
  }

  private async wantedIn(uri: vscode.Uri, editor: vscode.TextEditor | undefined): Promise<Wanted | undefined> {
    const host = await builtIndex(this.workspaceIndex());
    const index = host?.index;
    const key = uri.toString();
    const named = (defined: IndexedObject): { defined: IndexedObject; name: string } => ({ defined, name: fullNameOf(defined, index!.namespaceOf(defined)) });
    const own = index?.objectsOf(key).filter(hasRows) ?? [];
    if (editor) {
      const { document, selection } = editor;
      const [text, offset] = [document.getText(), document.offsetAt(selection.active)];
      const known = index && statementObjectAt(text, offset, index, key);
      if (known && hasRows(known)) return named(known);
      const around = own.filter(({ start, end }) => start <= offset && offset <= end).sort((a, b) => a.end - a.start - (b.end - b.start))[0];
      const written = known || !SQL.has(document.languageId) ? undefined : nameAround(text, offset);
      const isScript = document.languageId === SCRIPT_LANGUAGE;
      if (written) return { written, ...(around || (own[0] && !isScript) ? { otherwise: named(around ?? own[0]) } : {}) };
      if (around) return named(around);
    }
    if (own.length) {
      const picked = await pickDefined(index!, own, 'Preview Data');
      return picked && named(picked);
    }
    const file = uri.path.split('/').pop();
    info(editor ? 'put the cursor on the name of a table or view.' : index ? `${file} defines no table or view of the workspace index.` : 'this needs the workspace index (hanasql.sql.workspaceIndex and hanasql.sql.enableIntelliSense).');
    return undefined;
  }

  /** The object in the database, or a message why there is none. `current`: the schema of the console. */
  private async find(entry: PickedConnection, wanted: Wanted, current: string | undefined): Promise<CatalogObject | undefined> {
    if ('written' in wanted) {
      const { schema, name } = wanted.written;
      const found = await this.ask(entry, async (catalog) => {
        const schemas = schema === undefined ? [...new Set([...(current === undefined ? [] : [current]), ...(await catalog.ownSchemas()).map((own) => own.name), PUBLIC_SCHEMA])] : [schema];
        const objects = (await catalog.named(schemas.map((one) => ({ schema: one, name })))).filter(canPreview);
        return [schemas.map((one) => objects.find((o) => o.schema === one)).find((o) => o !== undefined)];
      });
      if (!found) return undefined;
      if (found[0]) return found[0];
      return wanted.otherwise ? this.find(entry, wanted.otherwise, current) : this.explain(entry, wanted.written, current);
    }
    const { defined, name } = wanted;
    const found = await this.ask(entry, (catalog) => findDefined(catalog, defined, name));
    if (!found) return undefined;
    const picked = await pickSchema(found, name);
    return picked === null ? this.explain(entry, { name, ...(defined.schema === null ? {} : { schema: defined.schema }) }, current) : picked;
  }

  /** Says why the catalog has no such object (§1.4), or gives the one that it did not show. */
  private async explain(entry: PickedConnection, { schema: written, name }: ObjectReference, current: string | undefined): Promise<CatalogObject | undefined> {
    const { name: connection, user } = entry.connection;
    const found = await this.ask(entry, async (catalog) => {
      const schema = written ?? current ?? (await catalog.ownSchemas())[0]?.name;
      return { schema, access: schema === undefined ? ('missing' as const) : await catalog.accessTo({ schema, name }) };
    });
    if (!found) return undefined;
    const { schema, access } = found;
    if (schema !== undefined && access === 'allowed') return { kind: 'view', schema, name };
    if (schema !== undefined && access === 'denied') throw new Error(noPrivilege(user, connection, { schema, name }));
    const where = written === undefined ? `no schema that the user ${user} may see has it` : `the schema ${written} does not have it, or is missing`;
    info(`there is no table or view ${name} on ${connection}: ${where}. Objects of a file are there only after its deployment or activation.`);
    return undefined;
  }
}
