/** Finds the table or view that the user means, for its preview, its export and an import (`docs/specs/connectivity/data-preview.md` §1). */
import * as vscode from 'vscode';
import { fullNameOf, PUBLIC_SCHEMA, SCRIPT_LANGUAGE, type IndexedObject, type ObjectReference } from '../analyzer/schema-index';
import { statementObjectAt } from '../sql/statement-generator';
import type { WorkspaceSchemaIndex } from '../sql/vscode-schema-index';
import { nameAround } from '../sql/workspace-intellisense';
import { catalogName, type Catalog } from './catalog';
import { canPreview, type CatalogKind, type CatalogObject } from './catalog-objects';
import { ConnectionError } from './connection-error';
import { noPrivilege } from './data-preview';
import { builtIndex, findDefined, pickDefined, pickSchema } from './vscode-catalog';
import type { CatalogAccess } from './vscode-catalog-access';
import { CatalogNode, labelOf } from './vscode-catalog-tree';
import type { Connections, PickedConnection } from './vscode-connections';
import { info } from './vscode-repository-access';
import type { SqlConsoles } from './vscode-sql-consoles';

/** The languages where a name that no file defines can be one of the database. */
const SQL = new Set([SCRIPT_LANGUAGE, 'hdbprocedure', 'hdbfunction', 'hdbtablefunction', 'hdbscalarfunction', 'hdblibrary', 'hdbview', 'hdbprojectionview']);

/** The objects that a command is for. */
export interface ObjectChoice {
  /** As a message names them. */
  readonly noun: string;
  readonly kinds: readonly CatalogKind[];
  /** Whether the command takes an object of the catalog. */
  readonly fits: (object: CatalogObject) => boolean;
}
const WITH_ROWS: ObjectChoice = { noun: 'table or view', kinds: ['table', 'view', 'synonym'], fits: canPreview };

/** What the user means. */
type Wanted =
  /** An object that a file defines. */
  | { readonly defined: IndexedObject; readonly name: string }
  /** A name that only the database can know, and what counts when it does not. */
  | { readonly written: ObjectReference; readonly otherwise?: { readonly defined: IndexedObject; readonly name: string } };

/** An object of a database whose rows can be read. */
export interface DataObject {
  readonly entry: PickedConnection;
  readonly object: CatalogObject;
}

/** The name of a file for its rows, without a suffix. */
export const fileNameOf = (object: CatalogObject): string => labelOf(object).label.replace(/[\\/:*?"<>|]+/g, '_');

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Runs a command, and shows and logs its error. `what` names it in the log. */
export async function reporting(what: string, log: (line: string) => void, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    if (error instanceof vscode.CancellationError) return;
    log(`${what}: ${error instanceof ConnectionError && error.cause instanceof Error ? error.cause.message : messageOf(error)}`);
    void vscode.window.showErrorMessage(`SAP HANA: ${messageOf(error)}`);
  }
}

export class DataObjects {
  constructor(
    private readonly connections: Pick<Connections, 'anyFor'>,
    private readonly access: Pick<CatalogAccess, 'use' | 'useQuietly'>,
    private readonly consoles: Pick<SqlConsoles, 'of'>,
    private readonly workspaceIndex: () => WorkspaceSchemaIndex | undefined,
  ) {}

  /** `undefined` when the user cancels the login. */
  ask<T>(entry: PickedConnection, run: (catalog: Catalog) => Promise<T>): Thenable<T | undefined> {
    return vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `Reading the catalog of ${entry.connection.name}\u2026` }, () => this.access.use(entry, run));
  }

  /** The columns that show the user masks instead of values (`catalog.md` §6). Asks for nothing, and never fails: nothing waits for the answer. */
  async masksOf({ entry, object }: DataObject, log: (line: string) => void): Promise<readonly string[]> {
    try {
      const unfinished = (asked: number, all: number): void => log(`Masks of ${catalogName(object)}: only ${asked} of ${all} columns were checked for masks below the view, the likely ones first.`);
      return (await this.access.useQuietly(entry, (catalog) => catalog.masksFor(object, unfinished))) ?? [];
    } catch (error) {
      log(`Masks of ${catalogName(object)}: ${messageOf(error)}`);
      return [];
    }
  }

  /** Registers the commands for a file or a place in it, and for a node of the catalog. `title` names them in a list. */
  register(title: string, { file, node }: { readonly file: string; readonly node: string }, log: (line: string) => void, open: (found: DataObject) => Promise<void>, choice = WITH_ROWS): vscode.Disposable {
    const command = (name: string, find: (...given: unknown[]) => Promise<DataObject | undefined>): vscode.Disposable =>
      vscode.commands.registerCommand(name, (...given: unknown[]) =>
        reporting(title, log, async () => {
          const found = await find(...given);
          if (found) await open(found);
        }),
      );
    return vscode.Disposable.from(
      command(file, (uri, selected) => this.inFile(uri instanceof vscode.Uri ? uri : undefined, Array.isArray(selected), title, choice)),
      command(node, async (given) => (given instanceof CatalogNode && given.subject.object && choice.fits(given.subject.object) ? { entry: given.entry, object: given.subject.object } : undefined)),
    );
  }

  /** `isFile`: the user chose the file and not a place in it. */
  private async inFile(given: vscode.Uri | undefined, isFile: boolean, title: string, choice: ObjectChoice): Promise<DataObject | undefined> {
    const editor = vscode.window.activeTextEditor;
    const uri = given ?? editor?.document.uri;
    if (!uri) return void info(`open a file first. Put the cursor on the name of a ${choice.noun}.`);
    const wanted = await this.wantedIn(uri, !isFile && editor?.document.uri.toString() === uri.toString() ? editor : undefined, title, choice);
    if (!wanted) return undefined;
    const entry = await this.connections.anyFor([uri]);
    if (!entry) return undefined;
    const object = await this.find(entry, wanted, this.consoles.of(uri)?.sql.schema, choice);
    return object && { entry, object };
  }

  private async wantedIn(uri: vscode.Uri, editor: vscode.TextEditor | undefined, title: string, { noun, kinds }: ObjectChoice): Promise<Wanted | undefined> {
    const hasRows = ({ kind }: Pick<IndexedObject, 'kind'>): boolean => kinds.includes(kind);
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
      const picked = await pickDefined(index!, own, title);
      return picked && named(picked);
    }
    const file = uri.path.split('/').pop();
    info(editor ? `put the cursor on the name of a ${noun}.` : index ? `${file} defines no ${noun} of the workspace index.` : 'this needs the workspace index (hanasql.sql.workspaceIndex and hanasql.sql.enableIntelliSense).');
    return undefined;
  }

  /** The object in the database, or a message why there is none. `current`: the schema of the console. */
  private async find(entry: PickedConnection, wanted: Wanted, current: string | undefined, choice: ObjectChoice): Promise<CatalogObject | undefined> {
    if ('written' in wanted) {
      const { schema, name } = wanted.written;
      const found = await this.ask(entry, async (catalog) => {
        const schemas = schema === undefined ? [...new Set([...(current === undefined ? [] : [current]), ...(await catalog.ownSchemas()).map((own) => own.name), PUBLIC_SCHEMA])] : [schema];
        const objects = (await catalog.named(schemas.map((one) => ({ schema: one, name })))).filter(choice.fits);
        return [schemas.map((one) => objects.find((o) => o.schema === one)).find((o) => o !== undefined)];
      });
      if (!found) return undefined;
      if (found[0]) return found[0];
      return wanted.otherwise ? this.find(entry, wanted.otherwise, current, choice) : this.explain(entry, wanted.written, current, choice);
    }
    const { defined, name } = wanted;
    const found = await this.ask(entry, (catalog) => findDefined(catalog, defined, name));
    if (!found) return undefined;
    const picked = await pickSchema(found, name);
    return picked === null ? this.explain(entry, { name, ...(defined.schema === null ? {} : { schema: defined.schema }) }, current, choice) : picked;
  }

  /** Says why the catalog has no such object (§1.4), or gives the one that it did not show. */
  private async explain(entry: PickedConnection, { schema: written, name }: ObjectReference, current: string | undefined, { noun }: ObjectChoice): Promise<CatalogObject | undefined> {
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
    info(`there is no ${noun} ${name} on ${connection}: ${where}. Objects of a file are there only after its deployment or activation.`);
    return undefined;
  }
}
