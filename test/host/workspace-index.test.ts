/**
 * The VS Code side of the workspace schema index (docs/specs/diagnostics/workspace-index.md §4, §6.6, §6.7, §9) in a
 * running extension host: discovery through `vscode.workspace.fs`, open-document updates, the file watcher, the
 * setting, the definition and document symbol providers, and the index in the workspace analysis of closed files. The workspace is a temporary copy of
 * `test/fixtures/host-workspace/` (`run.ts`).
 *
 * A file that a case opens stays among `workspace.textDocuments`, and the index ignores disk events for open
 * documents (§4.2), so the disk cases use files no case opens.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vscode from 'vscode';
import { eventually, test } from './harness';

const EXTENSION_ID = 'l1asis.sap-hana-dev-tools';
const FIXTURE_OBJECTS = ['CUSTOMERS', 'INVOICES', 'OPEN_ORDERS', 'ORDERS', 'YEARLY_ORDERS'];

const root = (): vscode.Uri => {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, 'the fixture workspace is open');
  return folder.uri;
};
const fileUri = (relative: string): vscode.Uri => vscode.Uri.joinPath(root(), ...relative.split('/'));
const writeFile = (relative: string, text: string): void => fs.writeFileSync(fileUri(relative).fsPath, text);

const labelOf = (item: vscode.CompletionItem): string => (typeof item.label === 'string' ? item.label : item.label.label);

/** A `hanasql` editor that is not a file, so it adds nothing to the index. */
const sqlDocument = (content: string): Thenable<vscode.TextDocument> =>
  vscode.workspace.openTextDocument({ language: 'hanasql', content });

let query: vscode.TextDocument | undefined;

/** The `SELECT * FROM ` query; closing editors may close it, so it is opened again when needed. */
async function queryDocument(): Promise<vscode.TextDocument> {
  if (!query || query.isClosed) query = await sqlDocument('SELECT * FROM ');
  return query;
}

/** The workspace objects completion offers at the end of the query: items whose detail ends in a path. */
async function offered(): Promise<Map<string, vscode.CompletionItem>> {
  const query = await queryDocument();
  const list = await vscode.commands.executeCommand<vscode.CompletionList>(
    'vscode.executeCompletionItemProvider',
    query.uri,
    query.positionAt(query.getText().length)
  );
  const out = new Map<string, vscode.CompletionItem>();
  for (const item of list.items) if (item.detail && /\.(?:hdb\w+|sql)$/.test(item.detail)) out.set(labelOf(item), item);
  return out;
}

const offeredNames = async (): Promise<string[]> => [...(await offered()).keys()].sort();

/** Waits until completion offers every name of `present` and none of `absent`. */
const awaitOffered = (present: readonly string[], absent: readonly string[] = []): Promise<string[]> =>
  eventually(async () => {
    const names = await offeredNames();
    for (const name of present) assert.ok(names.includes(name), `${name} is offered: ${names.join(', ')}`);
    for (const name of absent) assert.ok(!names.includes(name), `${name} is not offered: ${names.join(', ')}`);
    return names;
  });

test('the extension activates', async () => {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, `${EXTENSION_ID} is loaded`);
  await extension.activate();
  assert.equal(extension.isActive, true);
  assert.equal((await queryDocument()).languageId, 'hanasql');
});

test('after activation the build fills the index from files that were never opened', async () => {
  const names = await awaitOffered(FIXTURE_OBJECTS);
  assert.deepEqual(names, FIXTURE_OBJECTS, 'the table under the excluded gen folder is not indexed');
  const open = vscode.workspace.textDocuments.filter((d) => d.uri.scheme === 'file').map((d) => d.uri.path);
  assert.deepEqual(open, [], 'no fixture file is open, so every object came from the disk');
});

test('completion after FROM lists a fixture table with its kind, columns and path', async () => {
  const orders = (await offered()).get('ORDERS');
  assert.ok(orders);
  assert.equal(orders.kind, vscode.CompletionItemKind.Struct);
  assert.equal(orders.detail, 'table · 3 columns · db/src/ORDERS.hdbtable');
  const view = (await offered()).get('OPEN_ORDERS');
  assert.equal(view?.detail, 'view · 2 columns · db/src/OPEN_ORDERS.hdbview');
  const archive = (await offered()).get('YEARLY_ORDERS');
  assert.equal(archive?.detail, 'table · 2 columns · db/src/ARCHIVE.sql');
});

test('completion after ON and JOIN offers the condition of a foreign key before everything else', async () => {
  const first = async (content: string): Promise<[string, vscode.CompletionItem]> => {
    const doc = await sqlDocument(content);
    const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', doc.uri, doc.positionAt(content.length));
    const order = (item: vscode.CompletionItem): string => item.sortText ?? labelOf(item);
    const item = list.items.reduce((a, b) => (order(b) < order(a) ? b : a));
    return [labelOf(item), item];
  };
  const [condition, item] = await first('SELECT * FROM INVOICES i JOIN ORDERS o ON ');
  assert.equal(condition, 'o.ORDER_ID = i.ORDER_ID');
  assert.equal(item.kind, vscode.CompletionItemKind.Reference);
  assert.equal(item.detail, 'foreign key FK_INVOICE_ORDER · db/src/INVOICES.hdbtable');
  assert.equal((await first('SELECT * FROM INVOICES i JOIN '))[0], 'ORDERS ON ORDERS.ORDER_ID = i.ORDER_ID');
});

test('Go to Definition opens the defining file at the object name', async () => {
  const doc = await sqlDocument('SELECT * FROM ORDERS');
  const locations = await vscode.commands.executeCommand<vscode.Location[]>(
    'vscode.executeDefinitionProvider',
    doc.uri,
    doc.positionAt(doc.getText().indexOf('ORDERS') + 2)
  );
  assert.equal(locations.length, 1);
  const [location] = locations;
  assert.equal(vscode.workspace.asRelativePath(location.uri), 'db/src/ORDERS.hdbtable');
  const editor = await vscode.window.showTextDocument(location.uri, { selection: location.range });
  assert.equal(editor.document.getText(location.range), 'ORDERS');
  assert.equal(editor.document.getText(editor.selection), 'ORDERS');
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
});

test('the outline of a .hdbtable lists the table and its columns', async () => {
  const doc = await vscode.workspace.openTextDocument(fileUri('db/src/ORDERS.hdbtable'));
  const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', doc.uri);
  assert.deepEqual(
    symbols.map((s) => [s.name, s.kind]),
    [['ORDERS', vscode.SymbolKind.Class]]
  );
  assert.deepEqual(
    symbols[0].children.map((c) => [c.name, c.kind]),
    [
      ['ORDER_ID', vscode.SymbolKind.Field],
      ['CUSTOMER_ID', vscode.SymbolKind.Field],
      ['STATUS', vscode.SymbolKind.Field],
    ]
  );
});

test('editing an open file updates completion without saving; reverting and closing it restores the file', async () => {
  const editor = await vscode.window.showTextDocument(fileUri('db/src/CUSTOMERS.hdbtable'));
  const at = editor.document.getText().indexOf('CUSTOMERS');
  const range = new vscode.Range(editor.document.positionAt(at), editor.document.positionAt(at + 'CUSTOMERS'.length));
  assert.ok(await editor.edit((edit) => edit.replace(range, 'CLIENTS')));
  assert.equal(editor.document.isDirty, true);
  await awaitOffered(['CLIENTS'], ['CUSTOMERS']);
  assert.equal((await offered()).get('CLIENTS')?.detail, 'table · 2 columns · db/src/CUSTOMERS.hdbtable');

  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  await awaitOffered(['CUSTOMERS'], ['CLIENTS']);
});

test('a closed file changed on disk is read again', async () => {
  writeFile('db/src/INVOICES.hdbtable', 'COLUMN TABLE BILLS (\n  BILL_ID INTEGER NOT NULL\n)\n');
  await awaitOffered(['BILLS'], ['INVOICES']);
});

test('a file created on disk is indexed, and deleting it removes its objects', async () => {
  writeFile('db/src/PRODUCTS.hdbtable', 'COLUMN TABLE PRODUCTS (\n  PRODUCT_ID INTEGER NOT NULL\n)\n');
  await awaitOffered(['PRODUCTS']);
  fs.rmSync(fileUri('db/src/PRODUCTS.hdbtable').fsPath);
  await awaitOffered([], ['PRODUCTS']);
});

test('a folder created with files in it, renamed and deleted updates the index', async () => {
  // written right after the folder is made: on Linux these files may report no event of their own
  fs.mkdirSync(fileUri('db/archive/2020').fsPath, { recursive: true });
  writeFile('db/archive/ARCHIVED_ORDERS.hdbtable', 'COLUMN TABLE ARCHIVED_ORDERS (\n  ORDER_ID INTEGER NOT NULL\n)\n');
  writeFile('db/archive/2020/ARCHIVED_ITEMS.hdbtable', 'COLUMN TABLE ARCHIVED_ITEMS (\n  ITEM_ID INTEGER NOT NULL\n)\n');
  await awaitOffered(['ARCHIVED_ORDERS', 'ARCHIVED_ITEMS']);

  // a renamed folder reports itself, not the files in it
  fs.renameSync(fileUri('db/archive').fsPath, fileUri('db/history').fsPath);
  await eventually(async () => {
    const items = await offered();
    assert.equal(items.get('ARCHIVED_ORDERS')?.detail, 'table · 1 columns · db/history/ARCHIVED_ORDERS.hdbtable');
    assert.equal(items.get('ARCHIVED_ITEMS')?.detail, 'table · 1 columns · db/history/2020/ARCHIVED_ITEMS.hdbtable');
  });

  fs.rmSync(fileUri('db/history').fsPath, { recursive: true });
  await awaitOffered(['ORDERS'], ['ARCHIVED_ORDERS', 'ARCHIVED_ITEMS']);
});

/** The `HANA-LINT-410` messages of a document. */
const callFindings = (doc: vscode.TextDocument): string[] =>
  vscode.languages
    .getDiagnostics(doc.uri)
    .filter((d) => String(d.code).startsWith('HANA-LINT-410'))
    .map((d) => d.message)
    .sort();

const CALLEE = 'db/src/P_LOAD.hdbprocedure';

test('a CALL of a procedure of another file is checked through the index', async () => {
  const doc = await sqlDocument('DO BEGIN\n  DECLARE lv_status NVARCHAR(10);\n  CALL P_LOAD(1);\n  CALL P_LOAD(1, lv_status);\nEND;\n');
  await eventually(() => assert.deepEqual(callFindings(doc), ["P_LOAD needs a value for 'EV_STATUS': the parameter has no default."]));
});

test('an open caller is analyzed again when its callee changes on disk or in an editor', async () => {
  const original = fs.readFileSync(fileUri(CALLEE).fsPath, 'utf8');
  const doc = await sqlDocument('DO BEGIN\n  DECLARE lv_status NVARCHAR(10);\n  CALL P_LOAD(1, lv_status);\n  CALL P_LOAD();\nEND;\n');
  await eventually(() => assert.deepEqual(callFindings(doc), ["P_LOAD needs a value for 'IV_ORDER' and 'EV_STATUS': the parameters have no default."]));

  // a parameter added on disk: the call misses it
  writeFile(CALLEE, original.replace('OUT EV_STATUS NVARCHAR(10)', 'OUT EV_STATUS NVARCHAR(10), IN IV_MODE INTEGER'));
  await eventually(() => assert.deepEqual(callFindings(doc), [
    "P_LOAD needs a value for 'IV_MODE': the parameter has no default.",
    "P_LOAD needs a value for 'IV_ORDER', 'EV_STATUS' and 'IV_MODE': the parameters have no default.",
  ]));

  // the callee opened and edited without saving: a default makes the call fit again
  const editor = await vscode.window.showTextDocument(fileUri(CALLEE));
  const at = editor.document.getText().indexOf('IN IV_MODE INTEGER') + 'IN IV_MODE INTEGER'.length;
  assert.ok(await editor.edit((edit) => edit.insert(editor.document.positionAt(at), ' DEFAULT 0')));
  await eventually(() => assert.deepEqual(callFindings(doc), ["P_LOAD needs a value for 'IV_ORDER' and 'EV_STATUS': the parameters have no default."]));

  // reverting and closing it restores the file on disk
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  await eventually(() => assert.equal(callFindings(doc).length, 2));
  writeFile(CALLEE, original);
  await eventually(() => assert.equal(callFindings(doc).length, 1));
});

// Workspace analysis of a closed caller (workspace-analysis.md §3, §4): the caller is a file on disk that no case
// opens before the last of these cases.
const CALLER = 'db/src/P_BATCH.hdbprocedure';
const MISSING_STATUS = "P_LOAD needs a value for 'EV_STATUS': the parameter has no default.";

const isOpenFile = (relative: string): boolean => {
  const key = fileUri(relative).toString();
  return vscode.workspace.textDocuments.some((d) => d.uri.toString() === key);
};

/** The `HANA-LINT-410` messages of the file at `relative`, open or not. */
const callFindingsAt = (relative: string): string[] =>
  vscode.languages
    .getDiagnostics(fileUri(relative))
    .filter((d) => String(d.code).startsWith('HANA-LINT-410'))
    .map((d) => d.message)
    .sort();

test('an open file that reads a CDS entity is analyzed again when a type of the entity changes in another file', async () => {
  const types = (code: string): string => `namespace host; context base { type Code : ${code}; };`;
  writeFile('db/src/base.hdbcds', types('String(8)'));
  writeFile('db/src/shop.hdbcds', 'namespace host; using host::base.Code; context shop { entity Run { key id : Integer; code : Code; }; };');
  await awaitOffered(['host::shop.Run']);
  const doc = await sqlDocument('DO BEGIN\n  DECLARE lv_code LIKE "host::shop.Run"."code";\n  lv_code = \'EXPRESS\';\nEND;\n');
  const found = (): string[] => vscode.languages.getDiagnostics(doc.uri).filter((d) => d.code === 'HANA-LINT-408').map((d) => d.message);

  // only the file of the type changes: the entity and the open file stay as they are
  writeFile('db/src/base.hdbcds', types('String(4)'));
  await eventually(() => assert.deepEqual(found(), ["'EXPRESS' has 7 characters, and NVARCHAR(4) holds 4."]));
  writeFile('db/src/base.hdbcds', types('String(8)'));
  await eventually(() => assert.deepEqual(found(), []));

  fs.rmSync(fileUri('db/src/shop.hdbcds').fsPath);
  fs.rmSync(fileUri('db/src/base.hdbcds').fsPath);
  await awaitOffered([], ['host::shop.Run']);
});

test('Analyze Workspace reports HANA-LINT-410 for a closed caller of a procedure of another file', async () => {
  writeFile(CALLER, 'PROCEDURE P_BATCH (OUT EV_STATUS NVARCHAR(10))\nLANGUAGE SQLSCRIPT AS BEGIN\n  CALL P_LOAD(1);\nEND\n');
  await vscode.commands.executeCommand('hanasql.analyzeWorkspace');
  assert.equal(isOpenFile(CALLER), false);
  assert.deepEqual(callFindingsAt(CALLER), [MISSING_STATUS]);
});

test('a change of the callee on disk updates the workspace result of the closed caller', async () => {
  const original = fs.readFileSync(fileUri(CALLEE).fsPath, 'utf8');
  writeFile(CALLEE, original.replace('OUT EV_STATUS NVARCHAR(10)', 'OUT EV_STATUS NVARCHAR(10), IN IV_MODE INTEGER'));
  await eventually(() =>
    assert.deepEqual(callFindingsAt(CALLER), ["P_LOAD needs a value for 'EV_STATUS' and 'IV_MODE': the parameters have no default."])
  );
  writeFile(CALLEE, original);
  await eventually(() => assert.deepEqual(callFindingsAt(CALLER), [MISSING_STATUS]));
  assert.equal(isOpenFile(CALLER), false);
});

test('a caller edited and closed keeps the HANA-LINT-410 finding of its file on disk', async () => {
  // opened by the workbench, not through the API, so that closing the editor closes the document
  await vscode.commands.executeCommand('vscode.open', fileUri(CALLER));
  const editor = vscode.window.activeTextEditor;
  assert.ok(editor);
  assert.equal(editor.document.uri.toString(), fileUri(CALLER).toString());
  const at = editor.document.getText().indexOf('CALL P_LOAD(1);');
  assert.ok(await editor.edit((edit) => edit.insert(editor.document.positionAt(at), 'CALL P_LOAD();\n  ')));
  await eventually(() => assert.equal(callFindingsAt(CALLER).length, 2));

  // the result the closed file gets from disk, not the last one of the editor
  let analyzedClosed = false;
  const key = fileUri(CALLER).toString();
  const sub = vscode.languages.onDidChangeDiagnostics((e) => {
    if (e.uris.some((u) => u.toString() === key) && !isOpenFile(CALLER)) analyzedClosed = true;
  });
  try {
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    await eventually(() => assert.ok(analyzedClosed, 'the closed caller is analyzed again from disk'));
  } finally {
    sub.dispose();
  }
  assert.deepEqual(callFindingsAt(CALLER), [MISSING_STATUS]);
});

test('hanasql.sql.workspaceIndex false empties the index, and true builds it again', async () => {
  const config = vscode.workspace.getConfiguration('hanasql');
  await config.update('sql.workspaceIndex', false, vscode.ConfigurationTarget.Workspace);
  try {
    await eventually(async () => assert.deepEqual(await offeredNames(), []));
    // without the index the closed caller's callee is unknown
    await eventually(() => assert.deepEqual(callFindingsAt(CALLER), []));
  } finally {
    await config.update('sql.workspaceIndex', undefined, vscode.ConfigurationTarget.Workspace);
  }
  await awaitOffered(['BILLS', 'CUSTOMERS', 'OPEN_ORDERS', 'ORDERS'], ['INVOICES']);
  assert.equal(isOpenFile(CALLER), false);
  await eventually(() => assert.deepEqual(callFindingsAt(CALLER), [MISSING_STATUS]));
});
