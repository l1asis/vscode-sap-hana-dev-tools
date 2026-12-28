/**
 * The catalog of the connected database in the editor (docs/specs/connectivity/editor-catalog.md §4.1, §5–§8): the
 * extension itself, with a catalog in memory in place of the database.
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { SqlConnection } from '../../src/connectivity/sql';
import { sessionSchemaIndex } from '../../src/sql/providers';
import { catalogStandIn, SHOP, type CatalogStandIn } from '../helpers/catalog-stand-in';
import { withDriver, type Logins } from './driver';
import { eventually, test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';

const root = vscode.workspace.workspaceFolders![0].uri;
const settings = (section = 'hanasql'): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration(section, root);
const set = (name: string, value: unknown): Thenable<void> => settings().update(name, value, vscode.ConfigurationTarget.Workspace);
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
let cases = 0;

interface Own {
  readonly database: CatalogStandIn;
  readonly logins: () => number;
  /** Runs a command with the answers of the user. */
  run(command: string, ...answers: Answer[]): Promise<Prompts>;
  /** The active file. */
  open(text: string, languageId?: string): Promise<vscode.TextEditor>;
}

const credentials = { schema: 'SHOP', host: 'editor.test', port: '30115', user: 'SHOP_RT', password: 'app-Secret-1', hdi_user: 'SHOP_DT', hdi_password: 'deploy-Secret-1' };

/** Runs `body` with the connections `BOUND`, whose password is in a file, and `TYPED`, whose password nobody knows. */
async function withConnections(body: (own: Own) => Promise<void>): Promise<void> {
  const folder = vscode.Uri.joinPath(root, `editor-catalog-${++cases}`);
  await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, '.gitignore'), Buffer.from('*\n'));
  await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, 'default-env.json'), Buffer.from(JSON.stringify({ VCAP_SERVICES: { hana: [{ name: 'shop-db', label: 'hana', credentials }] } })));
  const database = catalogStandIn(SHOP);
  // another object for each case, because the extension stays
  const counted: SqlConnection = { ...database, query: (sql, parameters) => database.query(sql, parameters) };
  await set('connections', [
    { name: 'BOUND', role: 'development', binding: { file: `editor-catalog-${cases}/default-env.json`, service: 'shop-db' } },
    { name: 'TYPED', host: `typed-${cases}.test`, port: 30015, user: 'TESTER', role: 'development' },
  ]);
  await vscode.extensions.getExtension('l1asis.sap-hana-dev-tools')!.activate();
  await sessionSchemaIndex()!.whenBuilt();
  const seen: Logins = { logins: [], calls: [] };
  try {
    await withDriver(
      async () => {
        await body({
          database,
          logins: () => seen.logins.length,
          run: (command, ...answers) => answering(answers, () => vscode.commands.executeCommand(`hanasql.${command}`)),
          open: async (content, language = 'hanasql') => vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content, language })),
        });
        return {};
      },
      undefined,
      counted,
      seen,
    );
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await set('connections', undefined);
    const edit = new vscode.WorkspaceEdit();
    edit.deleteFile(folder, { recursive: true });
    await vscode.workspace.applyEdit(edit);
  }
}

const itemsAt = async ({ document }: vscode.TextEditor, offset: number, resolve = 0): Promise<vscode.CompletionItem[]> =>
  (await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, document.positionAt(offset), undefined, resolve)).items;
const hoverAt = async ({ document }: vscode.TextEditor, word: string): Promise<string> =>
  (await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, document.positionAt(document.getText().indexOf(word) + 1)))
    .flatMap(({ contents }) => contents.map((c) => (typeof c === 'string' ? c : c.value)))
    .join('\n');
const unknownColumns = ({ document }: vscode.TextEditor): string[] =>
  vscode.languages.getDiagnostics(document.uri).filter(({ code }) => (typeof code === 'object' ? code.value : code) === 'HANA-LINT-415').map(({ message }) => message);
const labelOf = ({ label }: vscode.CompletionItem): string => (typeof label === 'string' ? label : label.label);
const ofDatabase = (items: readonly vscode.CompletionItem[]): string[] => items.filter(({ detail }) => /· (?:BOUND|TYPED)$/.test(detail ?? '')).map((item) => `${labelOf(item)} ${item.detail}`);

test('editor catalog: it logs in once the user selects the connection, and the open file shows the database', () =>
  withConnections(async ({ database, logins, run, open }) => {
    // a file of the workspace has a table ORDERS without a schema, so the check does not take the one of the database
    const text = 'SELECT AMUONT FROM SHOP.V_OPEN;\nSELECT * FROM SHOP.O';
    const editor = await open(text);
    // the default connection alone opens nothing
    await set('defaultConnection', 'BOUND');
    try {
      assert.deepEqual(ofDatabase(await itemsAt(editor, text.length)), []);
      assert.doesNotMatch(await hoverAt(editor, 'V_OPEN'), /BOUND/);
      await pause(500);
      assert.deepEqual([unknownColumns(editor), logins()], [[], 0]);
    } finally {
      await set('defaultConnection', undefined);
    }

    const selected = await run('selectConnection', 'BOUND');
    assert.deepEqual([selected.prompts, selected.messages], [[], []]);
    const [message] = await eventually(() => {
      const found = unknownColumns(editor);
      assert.equal(found.length, 1);
      return found;
    });
    assert.match(message, /AMUONT.+ The columns come from the database of the connection BOUND\.$/);
    assert.equal(logins(), 1);

    await eventually(async () => assert.deepEqual(ofDatabase(await itemsAt(editor, text.length)), ['ORDERS table · BOUND']));
    const [item] = (await itemsAt(editor, text.length, 100)).filter(({ detail }) => detail?.endsWith('BOUND'));
    assert.match((item.documentation as vscode.MarkdownString).value, /_Database table_ · connection BOUND$/, 'the card comes with the look at the item');
    // the first hover waits for the database
    const other = await open('SELECT * FROM _SYS_BIC."shop.models/CV_SALES";\nCALL SHOP.P_CLOSE();');
    await run('selectConnection', 'BOUND');
    assert.match(await hoverAt(other, '"shop'), /_Database view_ · connection BOUND/);
    const help = await vscode.commands.executeCommand<vscode.SignatureHelp>('vscode.executeSignatureHelpProvider', other.document.uri, other.document.positionAt(other.document.getText().indexOf('()') + 1), '(');
    assert.equal(help.signatures[0].parameters.length, 4);
    assert.equal(logins(), 1, 'one session for all files');

    // another connection for the file, whose catalog nobody opened
    await vscode.window.showTextDocument(editor.document);
    await run('selectConnection', 'TYPED');
    await eventually(() => assert.deepEqual(unknownColumns(editor), []));
    assert.equal(logins(), 1);
    await run('selectConnection', 'BOUND');
    await eventually(() => assert.equal(unknownColumns(editor).length, 1));

    // off, and on again
    const { length } = database.statements;
    await set('sql.databaseCatalog', false);
    try {
      await eventually(() => assert.deepEqual(unknownColumns(editor), []));
      assert.deepEqual(ofDatabase(await itemsAt(editor, text.length)), []);
      assert.deepEqual((await run('refreshEditorCatalog')).messages, ['SAP HANA: the editor does not use the catalog of a database (hanasql.sql.databaseCatalog and hanasql.sql.enableIntelliSense).']);
      assert.equal(database.statements.length, length);
    } finally {
      await set('sql.databaseCatalog', undefined);
    }
    await eventually(() => assert.equal(unknownColumns(editor).length, 1));
  }));

test('editor catalog: without a stored password only the command asks for it, and reads the database again', () =>
  withConnections(async ({ database, logins, run, open }) => {
    const text = 'SELECT AMUONT FROM SHOP.V_OPEN;';
    const editor = await open(text);
    assert.deepEqual((await run('selectConnection', 'TYPED')).prompts, []);
    await pause(500);
    assert.deepEqual([logins(), unknownColumns(editor)], [0, []]);

    const refreshed = await run('refreshEditorCatalog', 'typed-Secret-1');
    assert.equal(refreshed.prompts.length, 1);
    await eventually(() => assert.equal(unknownColumns(editor).length, 1));

    // the view has the column in the meantime
    const columns = SHOP.views.VIEW_COLUMNS;
    const added = { ...columns.find((row) => row.VIEW_NAME === 'V_OPEN')!, COLUMN_NAME: 'AMUONT', POSITION: 7 };
    (columns as object[]).push(added);
    try {
      const before = database.statements.length;
      assert.deepEqual((await run('refreshEditorCatalog')).prompts, []);
      await eventually(() => assert.deepEqual(unknownColumns(editor), []));
      assert.ok(database.statements.length > before);
      assert.equal(logins(), 1);
    } finally {
      (columns as object[]).pop();
    }
  }));

test('editor catalog: the list opens again with the names that a query still had to read', () =>
  withConnections(async ({ database, run, open }) => {
    const text = 'SELECT * FROM BIG.T0999';
    const editor = await open(text);
    await run('selectConnection', 'BOUND');
    await eventually(() => assert.ok(database.statements.some(({ sql }) => sql.includes('SYS.SCHEMAS'))));
    // sees how often VS Code asks, and keeps a list open meanwhile
    let asked = 0;
    const counter = vscode.languages.registerCompletionItemProvider('hanasql', { provideCompletionItems: () => (asked++, [new vscode.CompletionItem('T0999_OTHER')]) });
    try {
      editor.selection = new vscode.Selection(editor.document.positionAt(text.length), editor.document.positionAt(text.length));
      await vscode.commands.executeCommand('editor.action.triggerSuggest');
      await eventually(() => assert.equal(asked, 2), 5000);
      await vscode.commands.executeCommand('hideSuggestWidget');
      assert.equal(ofDatabase(await itemsAt(editor, text.length)).length, 10);
      // until the longer list is there, the names of the shorter one are not all
      const { document } = editor;
      await editor.edit((edit) => edit.delete(new vscode.Range(document.positionAt(text.length - 3), document.positionAt(text.length))));
      const shorter = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, document.positionAt(text.length - 3));
      assert.deepEqual([ofDatabase(shorter.items).length, shorter.isIncomplete], [500, true]);

      // the user went on typing
      await editor.edit((edit) => edit.insert(document.positionAt(text.length), '\nSELECT * FROM ARCHIVE.O'));
      const end = editor.document.getText().length;
      editor.selection = new vscode.Selection(editor.document.positionAt(end), editor.document.positionAt(end));
      asked = 0;
      await itemsAt(editor, end);
      await editor.edit((edit) => edit.insert(editor.document.positionAt(end), ';'));
      const { length } = database.statements;
      await eventually(() => assert.ok(database.statements.length > length || database.statements.some(({ parameters }) => parameters.includes('ARCHIVE'))));
      await pause(500);
      assert.ok(asked <= 1, 'no list for a text that is gone');
    } finally {
      counter.dispose();
    }
  }));
