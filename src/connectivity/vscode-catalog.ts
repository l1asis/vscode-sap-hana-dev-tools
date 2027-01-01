/** The commands on the catalog of a connected database (`docs/specs/connectivity/catalog.md` §5). */
import * as vscode from 'vscode';
import { fullNameOf, REPOSITORY_SCHEMA, type IndexedObject, type SchemaIndex } from '../analyzer/schema-index';
import { format } from '../formatter/formatter';
import { generateStatements, objectLabel, sqlName, statementObjectAt } from '../sql/statement-generator';
import type { WorkspaceSchemaIndex } from '../sql/vscode-schema-index';
import { formatOptions, insertInNewDocument, KIND_LABELS, pickStatement } from '../sql/vscode-statement-generator';
import { catalogName, type Catalog } from './catalog';
import { describeCatalogObject, type CatalogObject } from './catalog-objects';
import { ConnectionError } from './connection-error';
import { hashOf } from './version-store';
import type { CatalogAccess } from './vscode-catalog-access';
import { CatalogNode, labelOf, type CatalogTree } from './vscode-catalog-tree';
import type { ConnectionView } from './vscode-connection-view';
import type { Connections, PickedConnection } from './vscode-connections';
import { info } from './vscode-repository-access';
import { RepositoryDocuments } from './vscode-repository-documents';

type ObjectNode = CatalogNode & { readonly subject: { readonly object: CatalogObject } };

const onObject = (node: CatalogNode): node is ObjectNode => node.subject.object !== undefined;

/** The definitions of the workspace with the kind and the full name of a catalog object (§5.1). */
export function definitionsOf(index: SchemaIndex, { kind, schema, name }: CatalogObject): IndexedObject[] {
  // what belongs to a view of XS Classic has more parts than the package and the view
  const names = schema === REPOSITORY_SCHEMA ? [...new Set([name, name.split('/').slice(0, 2).join('/')])] : [name];
  for (const full of names) {
    const same = index.lookup({ schema, name: full }).filter((o) => o.kind === kind);
    const found = same.length ? same : index.lookup({ name: full }).filter((o) => o.kind === kind && o.schema === null);
    if (found.length) return found;
  }
  return [];
}

/** The objects of the catalog that a definition can stand for: the one of the schema that wins, or all. */
export async function findDefined(catalog: Catalog, { kind, schema }: Pick<IndexedObject, 'kind' | 'schema'>, name: string): Promise<CatalogObject[]> {
  const found = await catalog.find(kind, name, schema ?? undefined);
  if (found.length < 2) return found;
  const own = await catalog.ownSchemas();
  const first = own.map((s) => found.find((o) => o.schema === s.name)).find((o) => o !== undefined);
  return first ? [first] : found;
}

/** `null` when there is none, `undefined` when the user cancels. */
export async function pickSchema(found: readonly CatalogObject[], name: string): Promise<CatalogObject | null | undefined> {
  if (found.length < 2) return found[0] ?? null;
  const items = found.map((object) => ({ label: object.schema, description: object.comment, object }));
  return (await vscode.window.showQuickPick(items, { title: `SAP HANA: Schemas With ${name}`, placeHolder: 'The schema' }))?.object;
}

/** One of the objects that a file defines. */
export async function pickDefined(index: SchemaIndex, objects: readonly IndexedObject[], title: string): Promise<IndexedObject | undefined> {
  if (objects.length < 2) return objects[0];
  const items = objects.map((object) => ({ label: fullNameOf(object, index.namespaceOf(object)), description: KIND_LABELS[object.kind], object }));
  return (await vscode.window.showQuickPick(items, { title: `SAP HANA: ${title}`, placeHolder: 'The database object', matchOnDescription: true }))?.object;
}

/** The workspace index when it is on, once it is built. */
export async function builtIndex(host: WorkspaceSchemaIndex | undefined): Promise<WorkspaceSchemaIndex | undefined> {
  if (!host?.isEnabled()) return undefined;
  host.readOpenDocuments();
  await host.whenBuilt();
  return host;
}

export class CatalogCommands implements vscode.Disposable {
  private readonly documents = new RepositoryDocuments('hanasql-catalog');
  private readonly disposables: vscode.Disposable[];

  constructor(
    private readonly connections: Pick<Connections, 'anyFor'>,
    private readonly access: Pick<CatalogAccess, 'use'>,
    private readonly tree: CatalogTree,
    private readonly view: Pick<ConnectionView, 'nodeOf' | 'reveal'>,
    private readonly workspaceIndex: () => WorkspaceSchemaIndex | undefined,
    private readonly log: (line: string) => void,
  ) {
    /** A command of the menus and nodes, which give their node. */
    const command = (name: string, run: (node: CatalogNode) => Thenable<void> | void): vscode.Disposable =>
      vscode.commands.registerCommand(`hanasql.${name}`, (node?: unknown) => (node instanceof CatalogNode ? this.report(async () => run(node)) : undefined));
    const objectCommand = (name: string, run: (node: ObjectNode) => Thenable<void>): vscode.Disposable => command(name, (node) => (onObject(node) ? run(node) : undefined));
    this.disposables = [
      this.documents,
      objectCommand('openCatalogDefinition', (node) => this.openDefinition(node)),
      objectCommand('openCatalogSource', (node) => this.openSource(node)),
      objectCommand('generateCatalogStatement', (node) => this.generateStatement(node)),
      command('copyCatalogName', ({ subject: { object, name } }) => vscode.env.clipboard.writeText(object ? catalogName(object) : sqlName(name ?? ''))),
      command('filterCatalog', (node) => this.filter(node)),
      command('clearCatalogFilter', (node) => tree.setFilter(node, undefined)),
      command('refreshCatalog', (node) => tree.refresh(node)),
      command('loadMoreCatalog', (node) => this.busy(() => tree.loadMore(node))),
      vscode.commands.registerCommand('hanasql.showInCatalog', (uri?: unknown, selected?: unknown) => this.report(() => this.show(uri instanceof vscode.Uri ? uri : undefined, Array.isArray(selected)))),
    ];
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
  }

  private async report(run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      if (error instanceof ConnectionError) this.log(`Catalog: ${text}`);
      void vscode.window.showErrorMessage(`SAP HANA: ${text}`);
    }
  }

  /** Shows in the view that something runs. */
  private busy<T>(run: () => Promise<T>): Thenable<T> {
    return vscode.window.withProgress({ location: { viewId: 'hanasql.connections' } }, run);
  }

  private ask<T>(entry: PickedConnection, run: (catalog: Catalog) => Promise<T>): Thenable<T | undefined> {
    return this.busy(() => this.access.use(entry, run));
  }

  // ---- on an object -----------------------------------------------------------------------------------------------

  private async openDefinition({ entry, subject: { object } }: ObjectNode): Promise<void> {
    const uri = await this.definitionOf(entry, object);
    if (uri) await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { preview: true });
  }

  /** The document with the definition of an object. `undefined` when the user cancels the login. */
  async definitionOf(entry: PickedConnection, object: CatalogObject): Promise<vscode.Uri | undefined> {
    const definition = await this.ask(entry, (catalog) => catalog.definition(object));
    if (!definition) return undefined;
    const text = definition.generated ? format(definition.text, formatOptions(undefined), {}) : definition.text;
    const content = new TextEncoder().encode(text);
    // another version of the definition gets a document of its own
    return this.documents.keep({ path: `${object.schema}/${object.name}.sql`, title: entry.connection.name, id: hashOf(content), content });
  }

  private async openSource({ subject: { object } }: ObjectNode): Promise<void> {
    const host = await this.readIndex();
    if (!host) return;
    const files = new Map<string, IndexedObject>();
    for (const o of definitionsOf(host.index, object)) if (!files.has(o.file)) files.set(o.file, o);
    if (!files.size) return info(`no file of the workspace defines ${labelOf(object).label}.`);
    const items = [...files.values()].map((o) => ({ label: o.path, object: o }));
    const picked = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { title: `SAP HANA: Files That Define ${labelOf(object).label}` });
    if (!picked) return;
    const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(picked.object.file));
    const { nameStart, nameEnd } = picked.object;
    await vscode.window.showTextDocument(document, { selection: new vscode.Range(document.positionAt(nameStart), document.positionAt(nameEnd)) });
  }

  private async generateStatement({ entry, subject: { object } }: ObjectNode): Promise<void> {
    const details = await this.ask(entry, (catalog) => catalog.read(object));
    if (!details) return;
    const description = describeCatalogObject(details);
    const statement = await pickStatement(generateStatements(description, formatOptions(undefined)), objectLabel(description));
    if (statement) await insertInNewDocument(statement.snippet);
  }

  private async filter(node: CatalogNode): Promise<void> {
    const { schema } = node.subject;
    const what = schema === undefined ? 'Schemas' : schema === 'PUBLIC' ? 'Public Synonyms' : `Objects of ${schema}`;
    const typed = await vscode.window.showInputBox({
      title: `SAP HANA: Filter the ${what}`,
      prompt: 'A part of the name. * stands for any characters. Leave it empty for all.',
      value: this.tree.filterOf(node),
    });
    if (typed !== undefined) this.tree.setFilter(node, typed.trim() || undefined);
  }

  // ---- from a file ------------------------------------------------------------------------------------------------

  /** The workspace index when it is on, once it is built. */
  private async readIndex(): Promise<WorkspaceSchemaIndex | undefined> {
    const host = await builtIndex(this.workspaceIndex());
    if (!host) info('this needs the workspace index (hanasql.sql.workspaceIndex and hanasql.sql.enableIntelliSense).');
    return host;
  }

  /** `isFile`: the user chose the file and not a place in it. */
  private async show(given: vscode.Uri | undefined, isFile: boolean): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const uri = given ?? editor?.document.uri;
    if (!uri) return info('open a file first. Its objects are shown in the catalog.');
    const host = await this.readIndex();
    if (!host) return;
    const { index } = host;
    const key = uri.toString();
    const atCursor = !isFile && editor?.document.uri.toString() === key ? statementObjectAt(editor.document.getText(), editor.document.offsetAt(editor.selection.active), index, key) : undefined;
    const object = atCursor ?? (await this.pickObject(index, index.objectsOf(key), uri));
    if (!object) return;
    const entry = await this.connections.anyFor([uri]);
    if (!entry) return;
    const name = fullNameOf(object, index.namespaceOf(object));
    const found = await this.ask(entry, (catalog) => findDefined(catalog, object, name));
    if (!found) return;
    const shown = await pickSchema(found, name);
    if (shown === null) return info(`${object.schema === null ? name : `${object.schema}.${name}`} is not in the catalog of ${entry.connection.name}, or ${entry.connection.user} may not see it.`);
    if (!shown) return;
    await this.busy(async () => this.view.reveal(await this.tree.nodeFor(entry, await this.view.nodeOf(entry), shown)));
  }

  private async pickObject(index: SchemaIndex, objects: readonly IndexedObject[], uri: vscode.Uri): Promise<IndexedObject | undefined> {
    if (!objects.length) return void info(`${uri.path.split('/').pop()} defines no database object of the workspace index.`);
    return pickDefined(index, objects, 'Show in Catalog');
  }
}
