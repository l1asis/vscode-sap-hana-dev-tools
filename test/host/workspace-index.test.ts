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
import * as path from 'node:path';
import * as vscode from 'vscode';
import { sessionSchemaIndex } from '../../src/sql/providers';
import { dropWatcherEvents, reportWatcherEvent } from '../../src/sql/vscode-schema-index';
import { eventually, remove, test } from './harness';

const EXTENSION_ID = 'l1asis.sap-hana-dev-tools';
const FIXTURE_OBJECTS = ['CUSTOMERS', 'INVOICES', 'OPEN_ORDERS', 'ORDERS', 'YEARLY_ORDERS'];

const root = (): vscode.Uri => {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, 'the fixture workspace is open');
  return folder.uri;
};
const fileUri = (relative: string): vscode.Uri => vscode.Uri.joinPath(root(), ...relative.split('/'));
const writeFile = (relative: string, text: string): void => {
  fs.mkdirSync(path.dirname(fileUri(relative).fsPath), { recursive: true });
  fs.writeFileSync(fileUri(relative).fsPath, text);
};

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

/** Go to Symbol in Workspace: the items of the fixture's `db` folder, as `<name> | <container> | <path>`. */
async function workspaceSymbolsOf(query: string): Promise<string[]> {
  const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeWorkspaceSymbolProvider', query);
  // the relative path, since the drive letter of a URI may differ in case from that of the folder
  return symbols
    .map((s) => ({ s, path: vscode.workspace.asRelativePath(s.location.uri, false) }))
    .filter(({ path }) => path.startsWith('db/'))
    .map(({ s, path }) => `${s.name} | ${s.containerName} | ${path}`)
    .sort();
}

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

test('Go to Type Definition opens the table that a declaration names, and a type of the same document', async () => {
  const doc = await sqlDocument('CREATE TYPE TT_OWN AS TABLE (ID INTEGER);\nDO BEGIN\n  DECLARE LT_A TABLE LIKE ORDERS;\n  DECLARE LT_B TT_OWN;\nEND;');
  const target = async (name: string): Promise<string[]> => {
    const at = doc.positionAt(doc.getText().indexOf(name) + 1);
    const found = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeTypeDefinitionProvider', doc.uri, at);
    return Promise.all(found.map(async ({ uri, range }) => `${uri.toString() === doc.uri.toString() ? 'here' : vscode.workspace.asRelativePath(uri)}: ${(await vscode.workspace.openTextDocument(uri)).getText(range)}`));
  };
  assert.deepEqual(await target('LT_A'), ['db/src/ORDERS.hdbtable: ORDERS']);
  assert.deepEqual(await target('LT_B'), ['here: TT_OWN']);
});

test('inlay hints name the parameters of a procedure of a closed file', async () => {
  const doc = await sqlDocument('CALL P_LOAD(1, ?);\nDO BEGIN\n  DECLARE EV_STATUS NVARCHAR(10);\n  CALL P_LOAD(1, EV_STATUS);\nEND;');
  const all = new vscode.Range(0, 0, doc.lineCount, 0);
  const hints = async (): Promise<string[]> => {
    const found = await vscode.commands.executeCommand<vscode.InlayHint[]>('vscode.executeInlayHintProvider', doc.uri, all);
    return found.map(({ position, label }) => `${position.line}:${position.character} ${typeof label === 'string' ? label : label.map((p) => p.value).join('')}`);
  };
  await eventually(async () => assert.deepEqual(await hints(), ['0:12 IV_ORDER:', '0:15 EV_STATUS:', '3:14 IV_ORDER:']));
  const settings = vscode.workspace.getConfiguration('hanasql');
  await settings.update('sql.parameterNameHints', 'none', vscode.ConfigurationTarget.Workspace);
  try {
    await eventually(async () => assert.deepEqual(await hints(), []));
  } finally {
    await settings.update('sql.parameterNameHints', undefined, vscode.ConfigurationTarget.Workspace);
  }
});

test('Name the arguments is the preferred QuickFix of HANA-PERF-018 and a refactor elsewhere, over a closed file', async () => {
  const doc = await sqlDocument('CALL P_LOAD(1, ?);\nDO BEGIN\n  DECLARE LV NVARCHAR(10);\n  CALL P_LOAD(1, LV);\nEND;');
  const actionsAt = async (line: number, character: number, kind?: string): Promise<vscode.CodeAction[]> => {
    const range = new vscode.Range(line, character, line, character);
    const found = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', doc.uri, range, kind);
    return found.filter((a) => a.title === 'Name the arguments');
  };
  const summary = (actions: readonly vscode.CodeAction[]): unknown[] => actions.map((a) => [a.kind?.value, a.isPreferred ?? false]);
  const fix = await eventually(async () => {
    const found = await actionsAt(3, 8);
    assert.deepEqual(summary(found), [[vscode.CodeActionKind.QuickFix.value, true]]);
    return found[0];
  });
  assert.deepEqual(summary(await actionsAt(0, 0)), [[vscode.CodeActionKind.RefactorRewrite.value, false]]);
  assert.deepEqual(summary(await actionsAt(3, 8, vscode.CodeActionKind.RefactorRewrite.value)), [[vscode.CodeActionKind.RefactorRewrite.value, false]]);
  assert.ok(fix.edit && (await vscode.workspace.applyEdit(fix.edit)));
  assert.equal(doc.lineAt(3).text, '  CALL P_LOAD(IV_ORDER => 1, EV_STATUS => LV);');
});

test('in artifact files, Go to Definition, hover and completion reach the table of a closed file', async () => {
  // documents that are no files, so they add nothing to the index; no case before opens INVOICES.hdbtable
  const service = await vscode.workspace.openTextDocument({ language: 'xsodata', content: 'service {\n  "INVOICES" as "Invoices";\n}\n' });
  const name = service.positionAt(service.getText().indexOf('INVOICES') + 2);
  const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', service.uri, name);
  const at = (r: vscode.Range): string => `${r.start.line}:${r.start.character}-${r.end.line}:${r.end.character}`;
  assert.deepEqual(locations.map((l) => `${vscode.workspace.asRelativePath(l.uri)} ${at(l.range)}`), ['db/src/INVOICES.hdbtable 0:13-0:21']);

  const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', service.uri, name);
  const text = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
  assert.match(text, /TABLE INVOICES \(\n {2}INVOICE_ID INTEGER NOT NULL,  -- key/);
  assert.match(text, /_Workspace table_ · `db\/src\/INVOICES\.hdbtable`/);

  const role = await vscode.workspace.openTextDocument({ language: 'hdbrole', content: '{ "role": { "name": "r", "object_privileges": [{ "name": "", "type": "TABLE" }] } }' });
  const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', role.uri, role.positionAt(role.getText().indexOf('""') + 1));
  const invoices = list.items.find((i) => labelOf(i) === 'INVOICES');
  assert.ok(invoices, list.items.map(labelOf).join(', '));
  assert.equal(invoices.detail, 'table · 2 columns · db/src/INVOICES.hdbtable');
  assert.equal(invoices.insertText, 'INVOICES');
});

test('the Generate refactors put the statement after the statement of the name, or in a new document for an artifact', async () => {
  const actionsAt = (doc: vscode.TextDocument, needle: string): Promise<vscode.CodeAction[]> =>
    eventually(async () => {
      const position = doc.positionAt(doc.getText().indexOf(needle) + 1);
      const range = new vscode.Range(position, position);
      const found = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', doc.uri, range, 'refactor.generate');
      assert.deepEqual(
        found.map((a) => a.title),
        ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'UPSERT', 'GRANT', 'REVOKE', 'DROP'].map((k) => `Generate ${k} for ORDERS`)
      );
      return found;
    });
  const run = async (actions: readonly vscode.CodeAction[], title: string): Promise<void> => {
    const command = actions.find((a) => a.title === title)?.command;
    assert.ok(command, title);
    await vscode.commands.executeCommand(command.command, ...(command.arguments ?? []));
  };

  const script = await sqlDocument('SELECT STATUS FROM ORDERS;\nSELECT 1 FROM DUMMY;\n');
  await vscode.window.showTextDocument(script);
  await run(await actionsAt(script, 'ORDERS'), 'Generate DELETE for ORDERS');
  assert.equal(script.getText(), 'SELECT STATUS FROM ORDERS;\nDELETE FROM "<schema>".ORDERS\nWHERE ORDER_ID = ?;\nSELECT 1 FROM DUMMY;\n');
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');

  // the table's own file stays as it is
  const table = await vscode.workspace.openTextDocument(fileUri('db/src/ORDERS.hdbtable'));
  await vscode.window.showTextDocument(table);
  const before = table.getText();
  await run(await actionsAt(table, 'ORDERS'), 'Generate DROP for ORDERS');
  const created = vscode.window.activeTextEditor?.document;
  assert.ok(created && created !== table);
  assert.deepEqual([created.isUntitled, created.languageId, created.getText()], [true, 'hanasql', 'DROP TABLE "<schema>".ORDERS;']);
  assert.equal(table.getText(), before);
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
});

test('Expand * into columns is the preferred QuickFix of HANA-PERF-004, listed once, from anywhere on the warning', async () => {
  const doc = await vscode.workspace.openTextDocument({
    language: 'hdbprocedure',
    content: 'PROCEDURE P_STAR AS\nBEGIN\n  lt = SELECT * FROM ORDERS;\nEND\n',
  });
  await vscode.window.showTextDocument(doc);
  const title = 'Expand * into columns';
  const at = (needle: string): vscode.Range => {
    const position = doc.positionAt(doc.getText().indexOf(needle));
    return new vscode.Range(position, position);
  };
  const actions = (range: vscode.Range, kind?: string): Thenable<vscode.CodeAction[]> =>
    vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', doc.uri, range, kind);

  const fix = await eventually(async () => {
    const found = (await actions(at('SELECT'), vscode.CodeActionKind.QuickFix.value)).filter((a) => a.title === title);
    assert.equal(found.length, 1, 'the QuickFix on SELECT');
    const [action] = found;
    assert.equal(action.kind?.value, vscode.CodeActionKind.QuickFix.value);
    // `vscode.executeCodeActionProvider` returns no `diagnostics` of an action, so they are not checked here
    assert.equal(action.isPreferred, true);
    return action;
  });
  // on the `*` itself, every kind: once, as the QuickFix
  const onStar = (await actions(at('*'))).filter((a) => a.title === title);
  assert.deepEqual(onStar.map((a) => a.kind?.value), [vscode.CodeActionKind.QuickFix.value]);
  // the Refactor menu still lists it
  const refactors = (await actions(at('*'), vscode.CodeActionKind.RefactorRewrite.value)).filter((a) => a.title === title);
  assert.deepEqual(refactors.map((a) => a.kind?.value), [vscode.CodeActionKind.RefactorRewrite.value]);

  assert.ok(fix.edit && (await vscode.workspace.applyEdit(fix.edit)));
  assert.match(doc.getText(), /lt = SELECT\s+ORDER_ID,\s+CUSTOMER_ID,\s+STATUS\s+FROM ORDERS;/);
  await eventually(async () =>
    assert.deepEqual(vscode.languages.getDiagnostics(doc.uri).filter((d) => d.code === 'HANA-PERF-004'), [])
  );
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
});

test('Expand all * into columns is the QuickFix of HANA-PERF-004 on a list with several star items', async () => {
  const doc = await vscode.workspace.openTextDocument({
    language: 'hdbprocedure',
    content: 'PROCEDURE P_STARS AS\nBEGIN\n  lt = SELECT o.*, c.* FROM ORDERS o JOIN CUSTOMERS c ON c.CUSTOMER_ID = o.CUSTOMER_ID;\nEND\n',
  });
  await vscode.window.showTextDocument(doc);
  /** The expansions at `needle`, by title: the order is VS Code's. */
  const expansionsAt = async (needle: string): Promise<vscode.CodeAction[]> => {
    const position = doc.positionAt(doc.getText().indexOf(needle) + needle.length - 1);
    const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', doc.uri, new vscode.Range(position, position));
    return actions.filter((a) => a.title.startsWith('Expand ')).sort((a, b) => a.title.localeCompare(b.title));
  };
  const summary = (actions: readonly vscode.CodeAction[]): unknown[] => actions.map((a) => [a.title, a.kind?.value, a.isPreferred ?? false]);
  // on `o.*`, the end of the warning: the QuickFix for the list and the refactor for `o.*`
  const fix = await eventually(async () => {
    const expansions = await expansionsAt('o.*');
    assert.deepEqual(summary(expansions), [
      ['Expand * into columns', vscode.CodeActionKind.RefactorRewrite.value, false],
      ['Expand all * into columns', vscode.CodeActionKind.QuickFix.value, true],
    ]);
    return expansions[1];
  });
  // on `c.*`, past the warning: both as refactors
  assert.deepEqual(summary(await expansionsAt('c.*')), [
    ['Expand * into columns', vscode.CodeActionKind.RefactorRewrite.value, false],
    ['Expand all * into columns', vscode.CodeActionKind.RefactorRewrite.value, false],
  ]);
  assert.ok(fix.edit && (await vscode.workspace.applyEdit(fix.edit)));
  assert.match(doc.getText(), /lt = SELECT\s+o\.ORDER_ID,\s+o\.CUSTOMER_ID,\s+o\.STATUS,\s+c\.CUSTOMER_ID,\s+c\.NAME\s+FROM ORDERS o/);
  await eventually(async () =>
    assert.deepEqual(vscode.languages.getDiagnostics(doc.uri).filter((d) => d.code === 'HANA-PERF-004'), [])
  );
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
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

test('Go to Symbol in Workspace finds the table of a closed .sql script by a part of its name', async () => {
  await eventually(async () => assert.deepEqual(await workspaceSymbolsOf('yrly'), ['YEARLY_ORDERS | table | db/src/ARCHIVE.sql']));
  const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeWorkspaceSymbolProvider', 'YEARLY_ORDERS');
  const table = symbols.find((s) => s.name === 'YEARLY_ORDERS');
  assert.equal(table?.kind, vscode.SymbolKind.Class);
  // the range is filled in when the item is picked
  assert.equal(table?.location.range, undefined);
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
  remove(fileUri('db/src/PRODUCTS.hdbtable').fsPath);
  await awaitOffered([], ['PRODUCTS']);
});

test('many files created on disk at once are indexed, and deleted at once are removed', async () => {
  const names = Array.from({ length: 300 }, (_, i) => `BULK_${i}`);
  for (const name of names) writeFile(`db/bulk/${name}.hdbtable`, `COLUMN TABLE ${name} (\n  ID INTEGER NOT NULL\n)\n`);
  await awaitOffered(names);
  for (const name of names) remove(fileUri(`db/bulk/${name}.hdbtable`).fsPath);
  await awaitOffered(['ORDERS'], names);
  remove(fileUri('db/bulk').fsPath);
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

  remove(fileUri('db/history').fsPath);
  await awaitOffered(['ORDERS'], ['ARCHIVED_ORDERS', 'ARCHIVED_ITEMS']);
});

/** The `HANA-LINT-50x` findings of a file, as `<rule>: <message>`. */
const tableDataFindings = (uri: vscode.Uri): string[] =>
  vscode.languages
    .getDiagnostics(uri)
    .filter((d) => /^HANA-LINT-50\d/.test(String(d.code)))
    .map((d) => `${String(d.code)}: ${d.message}`)
    .sort();

test('an open .hdbtabledata follows its data file as it is created, changed and deleted on disk', async () => {
  const load = 'db/src/LOAD.hdbtabledata';
  const data = 'db/src/data/orders.csv';
  writeFile(load, '{\n  "format_version": 1,\n  "imports": [{\n    "target_table": "ORDERS",\n    "source_data": { "data_type": "CSV", "file_name": "orders.csv", "has_header": true },\n    "column_mappings": { "ORDER_ID": "id", "STATUS": 2 }\n  }]\n}\n');
  await vscode.window.showTextDocument(fileUri(load));
  const missing = 'HANA-LINT-502: No data file "orders.csv" in the workspace folder. The file must be deployed with the container.';
  await eventually(() => assert.deepEqual(tableDataFindings(fileUri(load)), [missing]));

  writeFile(data, 'id\n1\n');
  await eventually(() => assert.deepEqual(tableDataFindings(fileUri(load)), ['HANA-LINT-505: Column 2 is past the last column of "data/orders.csv", which has 1 column.']));
  writeFile(data, 'ident,status\n1,open\n');
  await eventually(() => assert.deepEqual(tableDataFindings(fileUri(load)), ['HANA-LINT-504: The header of "data/orders.csv" has no column "id".']));

  remove(fileUri('db/src/data').fsPath);
  await eventually(() => assert.deepEqual(tableDataFindings(fileUri(load)), [missing]));
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  remove(fileUri(load).fsPath);
});

test('an open .xsodata follows the columns of its table as they change on disk', async () => {
  const table = 'db/odata/PALLETS.hdbtable';
  const service = 'db/odata/pallets.xsodata';
  writeFile(table, 'COLUMN TABLE PALLETS (PALLET_ID INTEGER, WEIGHT DECIMAL(10, 2))\n');
  writeFile(service, 'service { "PALLETS" keys ("PALLET_ID") concurrencytoken ("MASS"); }\n');
  const findings = (): string[] =>
    vscode.languages.getDiagnostics(fileUri(service)).filter((d) => String(d.code).startsWith('HANA-LINT-70')).map((d) => `${String(d.code)}: ${d.message}`);
  await vscode.window.showTextDocument(fileUri(service));
  await eventually(() => assert.deepEqual(findings(), ['HANA-LINT-701: Table "PALLETS" has no column "MASS".']));
  writeFile(table, 'COLUMN TABLE PALLETS (PALLET_ID INTEGER, MASS DECIMAL(10, 2))\n');
  await eventually(() => assert.deepEqual(findings(), []));
  writeFile(table, 'COLUMN TABLE PALLETS (PALLET_NO INTEGER, MASS DECIMAL(10, 2))\n');
  await eventually(() => assert.equal(findings().length, 1));
  // without the table, nothing is certain
  remove(fileUri(table).fsPath);
  await eventually(() => assert.deepEqual(findings(), []));
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  remove(fileUri('db/odata').fsPath);
});

test('the input parameters of a calculation view are offered, shown and opened from a query', async () => {
  const view = 'db/models/CV_CRATES.hdbcalculationview';
  writeFile(
    view,
    `<Calculation:scenario xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" id="CV_CRATES">
  <localVariables>
    <variable id="IP_YEAR" parameter="true"><variableProperties datatype="NVARCHAR" length="4" mandatory="true"/></variable>
    <variable id="IP_DAY" parameter="true"><variableProperties datatype="DATE"/></variable>
  </localVariables>
</Calculation:scenario>\n`
  );
  await awaitOffered(['CV_CRATES']);
  /** The items whose text starts with the word, in the order of the list. */
  const items = async (content: string): Promise<vscode.CompletionItem[]> => {
    const doc = await sqlDocument(content.replace('|', ''));
    const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', doc.uri, doc.positionAt(content.indexOf('|')));
    return list.items.filter((i) => labelOf(i).includes('$$'));
  };
  const [year, ...rest] = (await items('SELECT * FROM CV_CRATES (PLACEHOLDER."$$IP_DAY$$" => :d, |)')).sort((a, b) => labelOf(a).localeCompare(labelOf(b)));
  assert.equal(rest.length, 0);
  assert.deepEqual([year.insertText, year.detail, year.kind], ['PLACEHOLDER."$$IP_YEAR$$" => ', 'NVARCHAR(4) · mandatory', vscode.CompletionItemKind.Variable]);
  // in quotes the item replaces both of them
  const [name] = await items('SELECT * FROM CV_CRATES (PLACEHOLDER."$$IP_Y|" => 1)');
  const range = name.range instanceof vscode.Range ? name.range : name.range?.replacing;
  assert.deepEqual([name.insertText, range?.start.character, range?.end.character], ['"$$IP_YEAR$$"', 37, 45]);
  assert.equal((await items("SELECT * FROM CV_CRATES ('PLACEHOLDER' = ('|'")).length, 2);

  const query = await sqlDocument('SELECT * FROM CV_CRATES (PLACEHOLDER."$$IP_YEAR$$" => 1)');
  const position = query.positionAt(query.getText().indexOf('IP_YEAR'));
  const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', query.uri, position);
  const text = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
  assert.ok(text.includes('PLACEHOLDER."$$IP_YEAR$$" NVARCHAR(4)  -- mandatory'), text);
  const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', query.uri, position);
  assert.deepEqual(locations.map((l) => vscode.workspace.asRelativePath(l.uri)), [view]);
  assert.equal((await vscode.workspace.openTextDocument(locations[0].uri)).getText(locations[0].range), 'IP_YEAR');

  // through VS Code, which closes the document that the definition opened
  const gone = new vscode.WorkspaceEdit();
  gone.deleteFile(vscode.Uri.joinPath(root(), 'db', 'models'), { recursive: true });
  assert.ok(await vscode.workspace.applyEdit(gone));
  await awaitOffered([], ['CV_CRATES']);
});

test('attribute and analytic views created on disk are found by name and from a file that joins one', async () => {
  const dimension = 'db/depot/AT_DEPOT.attributeview';
  const cube = (uri: string): string =>
    `<Cube:cube xmlns:Cube="http://www.sap.com/ndb/BiModelCube.ecore" id="AN_DEPOT"><privateMeasureGroup id="MeasureGroup"><attributes/><sharedDimensions><logicalJoin associatedObjectUri="${uri}"/></sharedDimensions></privateMeasureGroup></Cube:cube>\n`;
  const uri = '/db.depot/attributeviews/AT_DEPOT';
  writeFile(dimension, '<Dimension:dimension xmlns:Dimension="http://www.sap.com/ndb/BiModelDimension.ecore" id="AT_DEPOT"><attributes/></Dimension:dimension>\n');
  writeFile('db/depot/AN_DEPOT.analyticview', cube(uri));
  await eventually(async () =>
    assert.deepEqual(await workspaceSymbolsOf('_DEPOT'), [
      '_SYS_BIC.db.depot/AN_DEPOT | analytic view | db/depot/AN_DEPOT.analyticview',
      '_SYS_BIC.db.depot/AT_DEPOT | attribute view | db/depot/AT_DEPOT.attributeview',
    ])
  );
  // documents that are no files, so they add nothing to the index
  const doc = await vscode.workspace.openTextDocument({ language: 'analyticview', content: cube(uri) });
  const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', doc.uri, doc.positionAt(doc.getText().indexOf('AT_DEPOT')));
  assert.deepEqual(locations.map((l) => vscode.workspace.asRelativePath(l.uri)), [dimension]);
  const empty = await vscode.workspace.openTextDocument({ language: 'analyticview', content: cube('') });
  const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', empty.uri, empty.positionAt(empty.getText().indexOf('associatedObjectUri="') + 21));
  assert.ok(list.items.some((i) => labelOf(i) === uri), list.items.map(labelOf).join(', '));

  // through VS Code, which closes the document that the definition opened
  const gone = new vscode.WorkspaceEdit();
  gone.deleteFile(fileUri('db/depot'), { recursive: true });
  assert.ok(await vscode.workspace.applyEdit(gone));
  await eventually(async () => assert.deepEqual(await workspaceSymbolsOf('_DEPOT'), []));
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

  remove(fileUri('db/src/shop.hdbcds').fsPath);
  remove(fileUri('db/src/base.hdbcds').fsPath);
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

  // the closed file keeps the result of the editor until its analysis from disk replaces it. A diagnostics change
  // event does not mark that analysis: closing a document also fires one for every collection that deletes its
  // entry, even an empty one, and the extension host merges events only within 50 ms.
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  await eventually(() => {
    assert.equal(isOpenFile(CALLER), false);
    assert.deepEqual(callFindingsAt(CALLER), [MISSING_STATUS]);
  });
});

test('hanasql.sql.workspaceIndex false empties the index, and true builds it again', async () => {
  const config = vscode.workspace.getConfiguration('hanasql');
  await config.update('sql.workspaceIndex', false, vscode.ConfigurationTarget.Workspace);
  try {
    await eventually(async () => assert.deepEqual(await offeredNames(), []));
    assert.deepEqual(await workspaceSymbolsOf('ORDERS'), []);
    // without the index the closed caller's callee is unknown
    await eventually(() => assert.deepEqual(callFindingsAt(CALLER), []));
  } finally {
    await config.update('sql.workspaceIndex', undefined, vscode.ConfigurationTarget.Workspace);
  }
  await awaitOffered(['BILLS', 'CUSTOMERS', 'OPEN_ORDERS', 'ORDERS'], ['INVOICES']);
  assert.equal(isOpenFile(CALLER), false);
  await eventually(() => assert.deepEqual(callFindingsAt(CALLER), [MISSING_STATUS]));
});

test('the files created, changed and deleted right after the build are read again while the watcher does not report yet', async () => {
  const table = (name: string): string => `COLUMN TABLE ${name} (\n  ID INTEGER NOT NULL\n)\n`;
  writeFile('db/late/GONE.hdbtable', table('GONE'));
  writeFile('db/late/CHANGED.hdbtable', table('BEFORE'));
  await awaitOffered(['GONE', 'BEFORE']);
  const config = vscode.workspace.getConfiguration('hanasql');
  // the index creates its watcher again when it is turned on, and this one drops its events
  dropWatcherEvents(true);
  try {
    await config.update('sql.workspaceIndex', false, vscode.ConfigurationTarget.Workspace);
    await eventually(async () => assert.deepEqual(await offeredNames(), []));
    await config.update('sql.workspaceIndex', undefined, vscode.ConfigurationTarget.Workspace);
    await awaitOffered(['ORDERS', 'GONE', 'BEFORE']);

    writeFile('db/late/NEW.hdbtable', table('NEW'));
    writeFile('db/late/CHANGED.hdbtable', table('AFTER'));
    remove(fileUri('db/late/GONE.hdbtable').fsPath);
    await awaitOffered(['NEW', 'AFTER'], ['GONE', 'BEFORE']);
  } finally {
    dropWatcherEvents(false);
  }
  remove(fileUri('db/late').fsPath);
  await awaitOffered(['ORDERS'], ['NEW', 'AFTER']);
});

// Find All References and Rename over files that no editor shows (sql-intellisense.md §8.10)
const readDisk = (relative: string): string => fs.readFileSync(fileUri(relative).fsPath, 'utf8');

/** Saves the edited files until the disk is as `probe` expects: a file is marked as changed a moment after its edit. */
const eventuallySaved = (probe: () => void): Promise<void> =>
  eventually(async () => {
    await vscode.workspace.saveAll(false);
    probe();
  });

/** Opens `relative` and gives the position right after the start of the first `needle`. */
async function positionIn(relative: string, needle: string): Promise<{ doc: vscode.TextDocument; position: vscode.Position }> {
  const doc = await vscode.workspace.openTextDocument(fileUri(relative));
  const at = doc.getText().indexOf(needle);
  assert.ok(at >= 0, needle);
  return { doc, position: doc.positionAt(at + 1) };
}

test('Find All References and Rename reach closed files, and rename the file of the object', async () => {
  fs.mkdirSync(fileUri('db/rename').fsPath);
  writeFile('db/rename/DEPOTS.hdbtable', 'COLUMN TABLE DEPOTS (\n  DEPOT_ID INTEGER NOT NULL\n)\n');
  writeFile('db/rename/V_DEPOTS.hdbview', 'VIEW V_DEPOTS AS\n  SELECT DEPOTS.DEPOT_ID FROM DEPOTS\n');
  writeFile('db/rename/reader.hdbrole', '{ "role": { "name": "reader", "object_privileges": [{ "name": "DEPOTS", "type": "TABLE", "privileges": ["SELECT"] }] } }\n');
  await awaitOffered(['DEPOTS', 'V_DEPOTS']);

  const { doc, position } = await positionIn('db/rename/DEPOTS.hdbtable', 'DEPOTS');
  const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', doc.uri, position);
  assert.deepEqual(
    locations.map((l) => `${vscode.workspace.asRelativePath(l.uri)}:${l.range.start.line}:${l.range.start.character}`).sort(),
    ['db/rename/DEPOTS.hdbtable:0:13', 'db/rename/V_DEPOTS.hdbview:1:30', 'db/rename/V_DEPOTS.hdbview:1:9', 'db/rename/reader.hdbrole:0:62']
  );

  await assert.rejects(async () => vscode.commands.executeCommand('vscode.executeDocumentRenameProvider', doc.uri, position, 'V_DEPOTS'), /'V_DEPOTS' is already defined in db\/rename\/V_DEPOTS\.hdbview/);
  const renamed = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', doc.uri, position, 'SITES');
  // the command returns file operations before text edits; a rename in the editor keeps the order of the provider
  const edit = new vscode.WorkspaceEdit();
  for (const [uri, edits] of renamed.entries()) edit.set(uri, edits);
  edit.renameFile(doc.uri, fileUri('db/rename/SITES.hdbtable'), { overwrite: false });
  assert.ok(await vscode.workspace.applyEdit(edit));
  await eventuallySaved(() => {
    assert.equal(readDisk('db/rename/SITES.hdbtable'), 'COLUMN TABLE SITES (\n  DEPOT_ID INTEGER NOT NULL\n)\n');
    assert.equal(readDisk('db/rename/V_DEPOTS.hdbview'), 'VIEW V_DEPOTS AS\n  SELECT SITES.DEPOT_ID FROM SITES\n');
    assert.match(readDisk('db/rename/reader.hdbrole'), /"name": "SITES"/);
  });
  assert.equal(fs.existsSync(fileUri('db/rename/DEPOTS.hdbtable').fsPath), false);
  await awaitOffered(['SITES'], ['DEPOTS']);
});

test('the Call Hierarchy reaches closed files in both directions', async () => {
  fs.mkdirSync(fileUri('db/hierarchy').fsPath);
  writeFile('db/hierarchy/STOCK.hdbtable', 'COLUMN TABLE STOCK (\n  ITEM_ID INTEGER NOT NULL\n)\n');
  writeFile('db/hierarchy/V_STOCK.hdbview', 'VIEW V_STOCK AS\n  SELECT ITEM_ID FROM STOCK\n');
  writeFile('db/hierarchy/P_STOCK.hdbprocedure', 'PROCEDURE P_STOCK AS\nBEGIN\n  SELECT * FROM V_STOCK;\nEND\n');
  await awaitOffered(['STOCK', 'V_STOCK']);
  await eventually(async () => assert.deepEqual(await workspaceSymbolsOf('P_STOCK'), ['P_STOCK | procedure | db/hierarchy/P_STOCK.hdbprocedure']));

  /** `<name> | <detail> | <path of the ranges>:<line>:<character>` */
  const shown = (item: vscode.CallHierarchyItem, ranges: readonly vscode.Range[], uri = item.uri): string =>
    `${item.name} | ${item.detail} | ${ranges.map((r) => `${vscode.workspace.asRelativePath(uri)}:${r.start.line}:${r.start.character}`).join(', ')}`;
  const { doc, position } = await positionIn('db/hierarchy/STOCK.hdbtable', 'STOCK');
  const [table] = await vscode.commands.executeCommand<vscode.CallHierarchyItem[]>('vscode.prepareCallHierarchy', doc.uri, position);
  assert.equal(shown(table, [table.selectionRange]), 'STOCK | table · db/hierarchy/STOCK.hdbtable | db/hierarchy/STOCK.hdbtable:0:13');

  const views = await vscode.commands.executeCommand<vscode.CallHierarchyIncomingCall[]>('vscode.provideIncomingCalls', table);
  assert.deepEqual(views.map((c) => shown(c.from, c.fromRanges)), ['V_STOCK | view · db/hierarchy/V_STOCK.hdbview | db/hierarchy/V_STOCK.hdbview:1:22']);
  const routines = await vscode.commands.executeCommand<vscode.CallHierarchyIncomingCall[]>('vscode.provideIncomingCalls', views[0].from);
  assert.deepEqual(routines.map((c) => shown(c.from, c.fromRanges)), ['P_STOCK | procedure · db/hierarchy/P_STOCK.hdbprocedure | db/hierarchy/P_STOCK.hdbprocedure:2:16']);

  const read = await vscode.commands.executeCommand<vscode.CallHierarchyOutgoingCall[]>('vscode.provideOutgoingCalls', routines[0].from);
  assert.deepEqual(read.map((c) => shown(c.to, c.fromRanges, routines[0].from.uri)), ['V_STOCK | view · db/hierarchy/V_STOCK.hdbview | db/hierarchy/P_STOCK.hdbprocedure:2:16']);
  const tables = await vscode.commands.executeCommand<vscode.CallHierarchyOutgoingCall[]>('vscode.provideOutgoingCalls', read[0].to);
  assert.deepEqual(tables.map((c) => shown(c.to, c.fromRanges, read[0].to.uri)), ['STOCK | table · db/hierarchy/STOCK.hdbtable | db/hierarchy/V_STOCK.hdbview:1:22']);
});

test('a Classic table named by its file is renamed through a reference', async () => {
  writeFile('db/rename/CARTS.hdbtable', 'table.schemaName = "APP";\ntable.columns = [{name = "ID"; sqlType = INTEGER;}];\n');
  writeFile('db/rename/carts.sql', 'SELECT * FROM "db.rename::CARTS";\n');
  const { doc, position } = await positionIn('db/rename/carts.sql', 'CARTS');
  const edit = await eventually(async () => vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', doc.uri, position, 'BASKETS'));
  assert.ok(await vscode.workspace.applyEdit(edit));
  await eventuallySaved(() => assert.equal(readDisk('db/rename/carts.sql'), 'SELECT * FROM "db.rename::BASKETS";\n'));
  assert.match(readDisk('db/rename/BASKETS.hdbtable'), /^table\.schemaName/);
  assert.equal(fs.existsSync(fileUri('db/rename/CARTS.hdbtable').fsPath), false);
});

test('a calculation view is renamed with its file, its snapshot query and a closed view that reads it', async () => {
  const view = (id: string, body: string): string => `<Calculation:scenario xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" id="${id}">\n${body}\n</Calculation:scenario>\n`;
  const query = (name: string): string => `<query id="Q"><queryString>SELECT * FROM &quot;${name}&quot;</queryString></query>`;
  const source = (name: string): string => `<dataSources><DataSource id="CV_PIERS"><resourceUri>${name}</resourceUri></DataSource></dataSources>`;
  writeFile('db/rename/CV_PIERS.hdbcalculationview', view('CV_PIERS', query('CV_PIERS')));
  writeFile('db/rename/CV_HARBOR.hdbcalculationview', view('CV_HARBOR', source('CV_PIERS')));
  writeFile('db/rename/piers.sql', 'SELECT * FROM "CV_PIERS";\n');
  const { doc, position } = await positionIn('db/rename/piers.sql', 'CV_PIERS');
  const renamed = await eventually(async () => vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', doc.uri, position, 'CV_QUAYS'));
  // the text edits first, as a rename in the editor makes them
  const edit = new vscode.WorkspaceEdit();
  for (const [uri, edits] of renamed.entries()) edit.set(uri, edits);
  edit.renameFile(fileUri('db/rename/CV_PIERS.hdbcalculationview'), fileUri('db/rename/CV_QUAYS.hdbcalculationview'), { overwrite: false });
  assert.ok(await vscode.workspace.applyEdit(edit));
  await eventuallySaved(() => {
    assert.equal(readDisk('db/rename/piers.sql'), 'SELECT * FROM "CV_QUAYS";\n');
    assert.equal(readDisk('db/rename/CV_QUAYS.hdbcalculationview'), view('CV_QUAYS', query('CV_QUAYS')));
    assert.equal(readDisk('db/rename/CV_HARBOR.hdbcalculationview'), view('CV_HARBOR', source('CV_QUAYS')));
  });
  assert.equal(fs.existsSync(fileUri('db/rename/CV_PIERS.hdbcalculationview').fsPath), false);
});

test('a renamed parameter changes the label of a closed caller', async () => {
  writeFile('db/rename/P_STEP.hdbprocedure', 'PROCEDURE P_STEP (IN IV_DAY DATE) AS BEGIN\n  SELECT :IV_DAY AS D FROM DUMMY;\nEND\n');
  writeFile('db/rename/P_ALL.hdbprocedure', 'PROCEDURE P_ALL AS BEGIN\n  CALL P_STEP(IV_DAY => CURRENT_DATE);\nEND\n');
  const { doc, position } = await positionIn('db/rename/P_STEP.hdbprocedure', 'IV_DAY');
  await eventually(async () => {
    const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', doc.uri, position, 'IV_DATE');
    assert.deepEqual(
      edit.entries().map(([uri, edits]) => [vscode.workspace.asRelativePath(uri), edits.length]).sort(),
      [['db/rename/P_ALL.hdbprocedure', 1], ['db/rename/P_STEP.hdbprocedure', 2]]
    );
  });
});

test('a renamed column of a Classic table changes a closed reader, and a property refuses the rename', async () => {
  writeFile('db/rename/SHIPS.hdbtable', 'table.columns = [\n    {name = "SHIP_ID"; sqlType = VARCHAR; nullable = false; length = 20;}];\n');
  writeFile('db/rename/ships.sql', 'SELECT SHIP_ID FROM "db.rename::SHIPS";\n');
  const prepare = (doc: vscode.TextDocument, position: vscode.Position): Thenable<{ range: vscode.Range; placeholder: string }> =>
    vscode.commands.executeCommand('vscode.prepareRename', doc.uri, position);
  const column = await positionIn('db/rename/SHIPS.hdbtable', 'SHIP_ID');
  await eventually(async () => assert.equal((await prepare(column.doc, column.position)).placeholder, 'SHIP_ID'));
  const edit = await eventually(async () => {
    const found = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', column.doc.uri, column.position, 'VESSEL_ID');
    assert.deepEqual(
      found.entries().map(([uri, edits]) => [vscode.workspace.asRelativePath(uri), edits.map((e) => e.newText)]).sort(),
      [['db/rename/SHIPS.hdbtable', ['VESSEL_ID']], ['db/rename/ships.sql', ['VESSEL_ID']]]
    );
    return found;
  });
  assert.ok(edit);
  const property = await positionIn('db/rename/SHIPS.hdbtable', 'nullable');
  await assert.rejects(async () => prepare(property.doc, property.position), /This element can't be renamed\./);
  const reference = await positionIn('db/rename/ships.sql', 'SHIPS');
  await eventually(async () => assert.equal((await prepare(reference.doc, reference.position)).placeholder, 'SHIPS'));
});

test('a renamed column changes the header of a closed data file that a closed import maps by name, and a closed service', async () => {
  writeFile('db/columns/CRATES.hdbtable', 'COLUMN TABLE CRATES (CRATE_ID INTEGER, WEIGHT DECIMAL(10, 2))\n');
  // neither file writes the column: they are read for the table
  writeFile('db/columns/load.hdbtabledata', '{"format_version": 1, "imports": [{"target_table": "CRATES", "source_data": {"data_type": "CSV", "file_name": "crates.csv", "has_header": true}}]}\n');
  writeFile('db/columns/crates.csv', 'CRATE_ID,WEIGHT\n1,2.5\n');
  writeFile('db/columns/crates.xsodata', 'service { "CRATES" keys ("CRATE_ID") concurrencytoken ("WEIGHT"); }\n');
  const column = await positionIn('db/columns/CRATES.hdbtable', 'WEIGHT');
  try {
    await eventually(async () => {
      const found = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', column.doc.uri, column.position);
      assert.deepEqual(found.map((l) => vscode.workspace.asRelativePath(l.uri)).sort(), ['db/columns/CRATES.hdbtable', 'db/columns/crates.csv', 'db/columns/crates.xsodata']);
    });
    await eventually(async () => {
      const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', column.doc.uri, column.position, 'MASS');
      assert.deepEqual(
        edit.entries().map(([uri, edits]) => [vscode.workspace.asRelativePath(uri), edits.map((e) => e.newText)]).sort(),
        [['db/columns/CRATES.hdbtable', ['MASS']], ['db/columns/crates.csv', ['MASS']], ['db/columns/crates.xsodata', ['MASS']]]
      );
    });
  } finally {
    remove(fileUri('db/columns').fsPath);
  }
});

test('a renamed column changes a closed calculation view, its star join and its privilege, and a column of a node only its file', async () => {
  const view = (id: string, body: string): string => `<Calculation:scenario xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" id="${id}">\n${body}\n</Calculation:scenario>\n`;
  const source = '<dataSources><DataSource id="S"><resourceUri>BUOYS</resourceUri></DataSource></dataSources>';
  const node = '<calculationViews><calculationView xsi:type="Calculation:ProjectionView" id="P"><viewAttributes><viewAttribute id="TINT"/></viewAttributes><input node="#S"><mapping target="TINT" source="COLOR"/></input></calculationView></calculationViews>';
  const output = '<attributes><attribute id="SHADE"><keyMapping columnObjectName="P" columnName="TINT"/></attribute></attributes>';
  const join = '<sharedDimensions><logicalJoin associatedObjectUri="CV_BUOYS"><properties/></logicalJoin></sharedDimensions>';
  writeFile('db/columns/BUOYS.hdbtable', 'COLUMN TABLE BUOYS (COLOR NVARCHAR(10))\n');
  writeFile('db/columns/CV_BUOYS.hdbcalculationview', view('CV_BUOYS', `${source}${node}<logicalModel id="P">${output}</logicalModel>`));
  // it does not write the column: it is read for the view
  writeFile('db/columns/CV_BAY.hdbcalculationview', view('CV_BAY', `<logicalModel id="P">${join}</logicalModel>`));
  writeFile('db/columns/AP_BUOYS.hdbanalyticprivilege', '<Privilege:analyticPrivilege id="AP_BUOYS"><securedModels><modelUri>CV_BUOYS</modelUri></securedModels><restriction><filter attributeName="SHADE"/></restriction></Privilege:analyticPrivilege>\n');
  const renames = async (relative: string, name: string, next: string): Promise<[string, string[]][]> => {
    const { doc, position } = await positionIn(relative, name);
    const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', doc.uri, position, next);
    return edit.entries().map(([uri, edits]): [string, string[]] => [vscode.workspace.asRelativePath(uri), edits.map((e) => e.newText)]).sort();
  };
  try {
    await eventually(async () => assert.deepEqual(await renames('db/columns/BUOYS.hdbtable', 'COLOR', 'PAINT'), [['db/columns/BUOYS.hdbtable', ['PAINT']], ['db/columns/CV_BUOYS.hdbcalculationview', ['PAINT']]]));
    await eventually(async () => {
      const [privilege, star, own, ...rest] = await renames('db/columns/CV_BUOYS.hdbcalculationview', 'SHADE', 'HUE');
      assert.deepEqual([privilege, own, rest], [['db/columns/AP_BUOYS.hdbanalyticprivilege', ['HUE']], ['db/columns/CV_BUOYS.hdbcalculationview', ['HUE']], []]);
      assert.equal(star[0], 'db/columns/CV_BAY.hdbcalculationview');
      assert.match(star[1].join(), /<attributeReference attributeName="HUE" alias="SHADE"\/>/);
    });
    assert.deepEqual(await renames('db/columns/CV_BUOYS.hdbcalculationview', 'TINT', 'TONE'), [['db/columns/CV_BUOYS.hdbcalculationview', ['TONE', 'TONE', 'TONE']]]);
  } finally {
    remove(fileUri('db/columns').fsPath);
  }
});

test('the QuickFix of HANA-LINT-301 changes the callers in other files', async () => {
  writeFile('db/rename/P_NEW.hdbprocedure', 'PROCEDURE "APP"."app::P_OLD" () AS BEGIN\n  SELECT 1 AS N FROM DUMMY;\nEND\n');
  writeFile('db/rename/P_USE.hdbprocedure', 'PROCEDURE P_USE AS BEGIN\n  CALL "APP"."app::P_OLD"();\nEND\n');
  const { doc, position } = await positionIn('db/rename/P_NEW.hdbprocedure', 'P_OLD');
  // the one preferred quick fix, which Auto Fix applies, resolved. `editor.action.autoFix` itself acts on the editor
  // that VS Code takes for focused, and while the window has no focus that can stay the output panel of an earlier case
  const fix = await eventually(async () => {
    const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', doc.uri, new vscode.Range(position, position), vscode.CodeActionKind.QuickFix.value, 10);
    const preferred = actions.filter((a) => a.isPreferred);
    assert.deepEqual(preferred.map((a) => a.title), ["Rename object to 'P_NEW'"], actions.map((a) => a.title).join(', '));
    const [found] = preferred;
    assert.deepEqual(
      found.edit?.entries().map(([uri]) => vscode.workspace.asRelativePath(uri)).sort(),
      ['db/rename/P_NEW.hdbprocedure', 'db/rename/P_USE.hdbprocedure']
    );
    return found.edit!;
  });
  assert.ok(await vscode.workspace.applyEdit(fix));
  await eventuallySaved(() => {
    assert.match(readDisk('db/rename/P_NEW.hdbprocedure'), /^PROCEDURE "APP"\."app::P_NEW" \(\)/);
    assert.match(readDisk('db/rename/P_USE.hdbprocedure'), /CALL "APP"\."app::P_NEW"\(\);/);
  });
});

// Renames one after another, and the documents of the editor meanwhile (workspace-index.md §4.2)
interface RenameStep {
  readonly from: vscode.Uri;
  readonly to: vscode.Uri;
}

/**
 * Runs `give` and returns the edit it gives with the file renames in it, which `entries()` leaves out. The API does not
 * read them back, and the private fields have other names in each version of VS Code, so the calls that fill the edit count.
 */
async function withFileRenames(give: () => Thenable<vscode.WorkspaceEdit>): Promise<{ edit: vscode.WorkspaceEdit; files: RenameStep[] }> {
  const files = new Map<vscode.WorkspaceEdit, RenameStep[]>();
  const proto = vscode.WorkspaceEdit.prototype;
  const renameFile = proto.renameFile;
  proto.renameFile = function (this: vscode.WorkspaceEdit, from, to, ...rest) {
    files.set(this, [...(files.get(this) ?? []), { from, to }]);
    return renameFile.call(this, from, to, ...rest);
  };
  try {
    const edit = await give();
    return { edit, files: files.get(edit) ?? [] };
  } finally {
    proto.renameFile = renameFile;
  }
}

/** The text edits and file renames that the rename provider gives for the first `needle` in `relative`. */
async function renameEdits(relative: string, needle: string, name: string): Promise<{ texts: [vscode.Uri, vscode.TextEdit[]][]; files: RenameStep[] }> {
  const { doc, position } = await positionIn(relative, needle);
  const { edit, files } = await withFileRenames(() => vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', doc.uri, position, name));
  return { texts: edit.entries().filter(([, edits]) => edits.length > 0), files };
}

/** Renames as the editor does: the text, then the file, then the changed files are saved. */
async function renameObject(relative: string, needle: string, name: string): Promise<void> {
  const { texts, files } = await renameEdits(relative, needle, name);
  const edit = new vscode.WorkspaceEdit();
  for (const [uri, edits] of texts) edit.set(uri, edits);
  for (const { from, to } of files) edit.renameFile(from, to, { overwrite: false });
  assert.ok(await vscode.workspace.applyEdit(edit, { isRefactoring: true }));
}

async function closeTabs(): Promise<void> {
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
}

const pathsOf = (texts: [vscode.Uri, vscode.TextEdit[]][]): string[] => texts.map(([uri]) => `${uri.scheme}:${vscode.workspace.asRelativePath(uri)}`).sort();

test('a table is renamed there and back, from its definition and from a reference', async () => {
  fs.mkdirSync(fileUri('db/chain').fsPath);
  writeFile('db/chain/CRATES.hdbtable', 'COLUMN TABLE CRATES (\n  ID INTEGER NOT NULL\n)\n');
  writeFile('db/chain/V_CRATES.hdbview', 'VIEW V_CRATES AS SELECT CRATES.ID FROM CRATES\n');
  await awaitOffered(['CRATES', 'V_CRATES']);

  await renameObject('db/chain/CRATES.hdbtable', 'CRATES', 'PALLETS');
  await renameObject('db/chain/PALLETS.hdbtable', 'PALLETS', 'CRATES');
  // the second rename starts before the watcher reports the first one
  await renameObject('db/chain/V_CRATES.hdbview', 'CRATES.ID', 'PALLETS');
  await renameObject('db/chain/V_CRATES.hdbview', 'PALLETS.ID', 'CRATES');
  await eventuallySaved(() => {
    assert.equal(readDisk('db/chain/CRATES.hdbtable'), 'COLUMN TABLE CRATES (\n  ID INTEGER NOT NULL\n)\n');
    assert.equal(readDisk('db/chain/V_CRATES.hdbview'), 'VIEW V_CRATES AS SELECT CRATES.ID FROM CRATES\n');
  });
  await awaitOffered(['CRATES'], ['PALLETS']);
});

/** Opens `relative` as a click in the Explorer does: closing its tab closes the document. */
async function openTab(relative: string): Promise<void> {
  await vscode.commands.executeCommand('vscode.open', fileUri(relative));
  await eventually(() => assert.equal(vscode.window.activeTextEditor?.document.uri.toString(), fileUri(relative).toString()));
}

const awaitClosed = (relative: string): Promise<void> => eventually(() => assert.equal(isOpenFile(relative), false, `${relative} is closed`));

test('a file created or renamed while it is open stays indexed when its tab closes', async () => {
  await closeTabs();
  const create = new vscode.WorkspaceEdit();
  create.createFile(fileUri('db/chain/LABELS.hdbtable'), { contents: new TextEncoder().encode('COLUMN TABLE LABELS (\n  ID INTEGER NOT NULL\n)\n') });
  assert.ok(await vscode.workspace.applyEdit(create));
  await openTab('db/chain/LABELS.hdbtable');
  await awaitOffered(['LABELS']);
  // the events of the watcher for the new file pass while it is open
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await closeTabs();
  await awaitClosed('db/chain/LABELS.hdbtable');
  await new Promise((resolve) => setTimeout(resolve, 500));
  await awaitOffered(['LABELS']);

  await openTab('db/chain/LABELS.hdbtable');
  const move = new vscode.WorkspaceEdit();
  move.renameFile(fileUri('db/chain/LABELS.hdbtable'), fileUri('db/chain/TAGS.hdbtable'));
  assert.ok(await vscode.workspace.applyEdit(move));
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await closeTabs();
  await awaitClosed('db/chain/TAGS.hdbtable');
  await new Promise((resolve) => setTimeout(resolve, 500));
  await eventually(async () => assert.equal((await offered()).get('LABELS')?.detail, 'table · 1 columns · db/chain/TAGS.hdbtable'));
});

test('an open file deleted and created again on disk is indexed again', async () => {
  const text = readDisk('db/chain/TAGS.hdbtable');
  await openTab('db/chain/TAGS.hdbtable');
  remove(fileUri('db/chain/TAGS.hdbtable').fsPath);
  await awaitOffered([], ['LABELS']);
  writeFile('db/chain/TAGS.hdbtable', text);
  await awaitOffered(['LABELS']);
  await closeTabs();
});

test('an open file whose folder goes away and comes back is indexed again', async () => {
  writeFile('db/trip/TRUNKS.hdbtable', 'COLUMN TABLE TRUNKS (\n  ID INTEGER NOT NULL\n)\n');
  await openTab('db/trip/TRUNKS.hdbtable');
  await awaitOffered(['TRUNKS']);
  // a moved folder reports itself, not the files in it
  const folder = fileUri('db/trip').fsPath;
  const away = path.join(root().fsPath, '..', 'trip');
  fs.renameSync(folder, away);
  await awaitOffered([], ['TRUNKS']);
  assert.equal(isOpenFile('db/trip/TRUNKS.hdbtable'), true);
  fs.renameSync(away, folder);
  await awaitOffered(['TRUNKS']);
  await closeTabs();
});

test('a copy of a file under another scheme adds no object and is not edited', async () => {
  const copies = vscode.workspace.registerTextDocumentContentProvider('hanasql-test-copy', { provideTextDocumentContent: (uri) => fs.readFileSync(fileUri(uri.path.slice(1)).fsPath, 'utf8') });
  try {
    for (const file of ['db/chain/CRATES.hdbtable', 'db/chain/V_CRATES.hdbview']) {
      const copy = await vscode.workspace.openTextDocument(vscode.Uri.from({ scheme: 'hanasql-test-copy', path: `/${file}` }));
      assert.match(copy.languageId, /^hdb(?:table|view)$/);
    }
    const { texts } = await renameEdits('db/chain/V_CRATES.hdbview', 'CRATES.ID', 'PALLETS');
    assert.deepEqual(pathsOf(texts), ['file:db/chain/CRATES.hdbtable', 'file:db/chain/V_CRATES.hdbview']);
  } finally {
    copies.dispose();
  }
});

test('a table is renamed from a reference while a Refactor Preview shows its new name', async () => {
  const { texts } = await renameEdits('db/chain/CRATES.hdbtable', 'CRATES', 'PALLETS');
  const edit = new vscode.WorkspaceEdit();
  for (const [uri, edits] of texts) for (const e of edits) edit.replace(uri, e.range, e.newText, { needsConfirmation: true, label: 'Preview' });
  const applied = vscode.workspace.applyEdit(edit, { isRefactoring: true });
  const previews = (): vscode.TextDocument[] => vscode.workspace.textDocuments.filter((d) => /hdbtable$/.test(d.uri.path) && d.uri.scheme.includes('preview'));
  await eventually(() => assert.equal(previews().length, 1, 'the preview holds a copy of the table'));
  try {
    const renamed = await renameEdits('db/chain/V_CRATES.hdbview', 'CRATES.ID', 'BOXES');
    assert.deepEqual(pathsOf(renamed.texts), ['file:db/chain/CRATES.hdbtable', 'file:db/chain/V_CRATES.hdbview']);
    // the name that only the copy of the preview has is free
    const free = await renameEdits('db/chain/V_CRATES.hdbview', 'CRATES.ID', 'PALLETS');
    assert.equal(free.files.length, 1);
  } finally {
    await vscode.commands.executeCommand('refactorPreview.discard');
    await applied;
  }
});

test('a Classic table gets a name in another letter case only where the file system tells the names apart', async () => {
  writeFile('db/chain/TOTES.hdbtable', 'table.schemaName = "APP";\ntable.columns = [{name = "ID"; sqlType = INTEGER;}];\n');
  writeFile('db/chain/totes.sql', 'SELECT * FROM "db.chain::TOTES";\n');
  await eventually(() => renameEdits('db/chain/totes.sql', 'TOTES', 'BAGS'));
  if (!fs.existsSync(fileUri('db/chain/Totes.hdbtable').fsPath)) {
    const { files } = await renameEdits('db/chain/totes.sql', 'TOTES', 'totes');
    assert.equal(vscode.workspace.asRelativePath(files[0].to), 'db/chain/totes.hdbtable');
    return;
  }
  await assert.rejects(() => renameEdits('db/chain/totes.sql', 'TOTES', 'totes'), /The file system doesn't tell 'totes' from 'TOTES'/);
  await renameObject('db/chain/totes.sql', 'TOTES', 'BAGS');
  // VS Code would name the file as it was named first
  await assert.rejects(() => renameEdits('db/chain/totes.sql', 'BAGS', 'totes'), /The file system doesn't tell 'totes' from 'TOTES'/);
  await renameObject('db/chain/totes.sql', 'BAGS', 'TOTES');
  await eventuallySaved(() => assert.equal(readDisk('db/chain/totes.sql'), 'SELECT * FROM "db.chain::TOTES";\n'));
  assert.ok(fs.readdirSync(fileUri('db/chain').fsPath).includes('TOTES.hdbtable'));
});

test('a rename does not write a deleted file again while its tab is open', async () => {
  writeFile('db/gone/BARRELS.hdbtable', 'COLUMN TABLE BARRELS (\n  ID INTEGER NOT NULL\n)\n');
  writeFile('db/gone/V_BARRELS.hdbview', 'VIEW V_BARRELS AS SELECT BARRELS.ID FROM BARRELS\n');
  await awaitOffered(['BARRELS', 'V_BARRELS']);
  await openTab('db/gone/V_BARRELS.hdbview');
  remove(fileUri('db/gone/V_BARRELS.hdbview').fsPath);
  await awaitOffered(['BARRELS'], ['V_BARRELS']);
  await renameObject('db/gone/BARRELS.hdbtable', 'BARRELS', 'CASKS');
  await eventually(() => assert.equal(readDisk('db/gone/CASKS.hdbtable'), 'COLUMN TABLE CASKS (\n  ID INTEGER NOT NULL\n)\n'));
  assert.deepEqual(fs.readdirSync(fileUri('db/gone').fsPath), ['CASKS.hdbtable']);

  // the build does not read the open document either
  assert.equal(isOpenFile('db/gone/V_BARRELS.hdbview'), true);
  await vscode.commands.executeCommand('hanasql.rebuildWorkspaceIndex');
  await awaitOffered(['CASKS'], ['V_BARRELS', 'BARRELS']);

  // unsaved changes are the only copy of their text: they count
  const gone = vscode.workspace.textDocuments.find((d) => d.uri.toString() === fileUri('db/gone/V_BARRELS.hdbview').toString());
  assert.ok(gone);
  const editor = await vscode.window.showTextDocument(gone);
  assert.ok(await editor.edit((e) => e.insert(new vscode.Position(0, 0), '-- kept\n')));
  await awaitOffered(['V_BARRELS']);
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  await closeTabs();
});

/** Waits until the files hold `text` and no document of them has unsaved changes, without the pause of `eventually`. */
async function saved(files: readonly string[], text: string): Promise<void> {
  const unsaved = (file: string): boolean => vscode.workspace.textDocuments.some((d) => d.isDirty && d.uri.toString() === fileUri(file).toString());
  for (let i = 0; i < 1000 && files.some((f) => unsaved(f) || !fs.existsSync(fileUri(f).fsPath) || !readDisk(f).includes(text)); i++) await new Promise((resolve) => setTimeout(resolve, 5));
}

test('a folder deleted right after a rename in it leaves no object', async () => {
  for (let round = 0; round < 3; round++) {
    // its own folder: VS Code may still show the text of a deleted file when a new one takes its place
    const folder = `db/brief${round}`;
    writeFile(`${folder}/KEGS.hdbtable`, 'COLUMN TABLE KEGS (\n  ID INTEGER NOT NULL\n)\n');
    writeFile(`${folder}/V_KEGS.hdbview`, 'VIEW V_KEGS AS SELECT KEGS.ID FROM KEGS\n');
    await awaitOffered(['KEGS', 'V_KEGS']);
    await renameObject(`${folder}/V_KEGS.hdbview`, 'KEGS.ID', 'TUBS');
    await saved([`${folder}/TUBS.hdbtable`, `${folder}/V_KEGS.hdbview`], 'TUBS');
    remove(fileUri(folder).fsPath);
    // longer than the index waits after a change
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await awaitOffered([], ['KEGS', 'TUBS', 'V_KEGS']);
  }
});

test('a file deleted in VS Code right after a change leaves the index at once, though its document is still open', async () => {
  const [file, folder] = ['db/spilled/VIALS.hdbtable', 'db/spilled'];
  writeFile(file, 'COLUMN TABLE VIALS (\n  ID INTEGER NOT NULL\n)\n');
  await awaitOffered(['VIALS']);
  const index = sessionSchemaIndex()!;
  const uri = fileUri(file);
  // the deletion alone tells the index
  dropWatcherEvents(true);
  try {
    const doc = await vscode.workspace.openTextDocument(uri);
    const change = new vscode.WorkspaceEdit();
    change.insert(uri, new vscode.Position(0, 0), '-- changed\n');
    assert.ok(await vscode.workspace.applyEdit(change));
    assert.ok(await doc.save());
    const gone = new vscode.WorkspaceEdit();
    gone.deleteFile(fileUri(folder), { recursive: true });
    assert.ok(await vscode.workspace.applyEdit(gone));
    // as a rename does, which reads the open documents before their pause ends
    await index.whenBuilt();
    index.readOpenDocuments();
    assert.equal(index.index.has(uri.toString()), false, 'the index has the deleted file');
    // longer than the index waits after a change
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(index.index.has(uri.toString()), false, 'the change that waited brings the file back');
  } finally {
    dropWatcherEvents(false);
  }
  await awaitOffered([], ['VIALS']);
});

test('a late event of the watcher does not bring a deleted file back, though its document is still open', async () => {
  const file = 'db/belated/FLASKS.hdbtable';
  const text = 'COLUMN TABLE FLASKS (\n  ID INTEGER NOT NULL\n)\n';
  const uri = fileUri(file);
  const indexed = (): boolean => sessionSchemaIndex()!.index.has(uri.toString());
  writeFile(file, text);
  await awaitOffered(['FLASKS']);
  await openTab(file);
  // only the events that the test reports reach the index
  dropWatcherEvents(true);
  try {
    for (const kind of ['created', 'changed'] as const) {
      remove(uri.fsPath);
      await vscode.commands.executeCommand('hanasql.rebuildWorkspaceIndex');
      await eventually(() => assert.equal(indexed(), false, 'the build leaves the deleted file out'));
      assert.equal(isOpenFile(file), true);

      reportWatcherEvent(kind, uri);
      // longer than the index waits after a change
      await new Promise((resolve) => setTimeout(resolve, 600));
      assert.equal(isOpenFile(file), true);
      assert.equal(indexed(), false, `the ${kind} event brings the deleted file back`);

      // the same event counts when the file is there again
      writeFile(file, text);
      reportWatcherEvent(kind, uri);
      await eventually(() => assert.equal(indexed(), true, `the ${kind} event indexes the file again`));

      // VS Code may report nothing else for a file that is gone, as when its folder is made and moved away at once
      remove(uri.fsPath);
      reportWatcherEvent(kind, uri);
      await eventually(() => assert.equal(indexed(), false, `the ${kind} event removes the file that is gone`));
      assert.equal(isOpenFile(file), true);
      writeFile(file, text);
      reportWatcherEvent(kind, uri);
      await eventually(() => assert.equal(indexed(), true, `the ${kind} event indexes the file once more`));
    }
  } finally {
    dropWatcherEvents(false);
  }
  // closing the tab reads the file again, and Windows keeps a folder while a file in it is read
  remove(fileUri('db/belated').fsPath);
  await closeTabs();
  await awaitOffered([], ['FLASKS']);
});

test('the letter case of a file that VS Code has seen counts after the file is deleted', async () => {
  const classic = 'table.schemaName = "APP";\ntable.columns = [{name = "ID"; sqlType = INTEGER;}];\n';
  for (const name of ['VATS', 'CANS', 'JUGS']) writeFile(`db/letters/${name}.hdbtable`, classic);
  writeFile('db/letters/jugs.sql', 'SELECT * FROM "db.letters::JUGS";\n');
  await eventually(() => renameEdits('db/letters/jugs.sql', 'JUGS', 'POTS'));
  if (!fs.existsSync(fileUri('db/letters/Jugs.hdbtable').fsPath)) return;

  await openTab('db/letters/VATS.hdbtable');
  await closeTabs();
  for (const name of ['VATS', 'CANS']) remove(fileUri(`db/letters/${name}.hdbtable`).fsPath);
  await assert.rejects(() => renameEdits('db/letters/jugs.sql', 'JUGS', 'vats'), /The file system doesn't tell 'vats' from 'VATS'/);
  // a rename that was not applied has been seen, too
  await assert.rejects(() => renameEdits('db/letters/jugs.sql', 'JUGS', 'pots'), /The file system doesn't tell 'pots' from 'POTS'/);
  // no editor has shown this file
  await renameObject('db/letters/jugs.sql', 'JUGS', 'cans');
  await eventuallySaved(() => assert.equal(readDisk('db/letters/jugs.sql'), 'SELECT * FROM "db.letters::cans";\n'));
  assert.ok(fs.readdirSync(fileUri('db/letters').fsPath).includes('cans.hdbtable'));
});

test('Analyze Workspace reports an object of two closed files of a container, and a rename ends both findings', async () => {
  // the folder is part of the fixture: on Linux, VS Code may miss changes in folders that were created just before.
  // The .hdiconfig is not: with it the workspace targets HDI, and the Classic rules of earlier cases stop
  const [table, view] = ['twice/src/CASKS.hdbtable', 'twice/src/CASKS.hdbview'];
  const twice = (file: string): vscode.Diagnostic[] => vscode.languages.getDiagnostics(fileUri(file)).filter((d) => d.code === 'HANA-LINT-801');
  writeFile(
    'twice/src/.hdiconfig',
    '{ "file_suffixes": { "hdbtable": { "plugin_name": "com.sap.hana.di.table" }, "hdbview": { "plugin_name": "com.sap.hana.di.view" } } }\n'
  );
  writeFile(table, 'COLUMN TABLE CASKS (ID INTEGER)\n');
  writeFile(view, 'VIEW CASKS AS SELECT 1 AS ID FROM DUMMY\n');
  await vscode.commands.executeCommand('hanasql.analyzeWorkspace');
  await eventually(() => assert.deepEqual([twice(table).length, twice(view).length], [1, 1]));
  assert.equal(twice(table)[0].severity, vscode.DiagnosticSeverity.Error);
  writeFile(view, 'VIEW OPEN_CASKS AS SELECT 1 AS ID FROM DUMMY\n');
  await eventually(() => assert.deepEqual([twice(table).length, twice(view).length], [0, 0]));
  for (const file of [table, view]) assert.equal(isOpenFile(file), false);
});

/** The findings of `hdi-config-rules.md` §3.1 in a file. */
const unmapped = (uri: vscode.Uri): vscode.Diagnostic[] => vscode.languages.getDiagnostics(uri).filter((d) => d.code === 'HANA-LINT-601');

test('a suffix without a build plug-in is reported, and the QuickFix maps it in the .hdiconfig', async () => {
  writeFile('hdi/src/.hdiconfig', '{\n  "file_suffixes": {\n    "hdbtable": { "plugin_name": "com.sap.hana.di.table" }\n  }\n}\n');
  writeFile('hdi/src/gen/G.hdbrole', '{ "role": { "name": "G" } }\n');
  writeFile('hdi/src/roles/R.hdbrole', '{ "role": { "name": "R" } }\n');
  const role = await vscode.workspace.openTextDocument(fileUri('hdi/src/roles/R.hdbrole'));
  const generated = await vscode.workspace.openTextDocument(fileUri('hdi/src/gen/G.hdbrole'));
  const [diagnostic] = await eventually(() => {
    const list = unmapped(role.uri);
    assert.equal(list.length, 1);
    return list;
  });
  assert.deepEqual(unmapped(generated.uri), [], 'a file of an excluded folder is not checked');

  const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', role.uri, diagnostic.range);
  const fix = actions.find((a) => a.title === 'Map "hdbrole" to com.sap.hana.di.role in hdi/src/.hdiconfig');
  assert.ok(fix?.edit, actions.map((a) => a.title).join(', '));
  assert.ok(await vscode.workspace.applyEdit(fix.edit));
  const config = await vscode.workspace.openTextDocument(fileUri('hdi/src/.hdiconfig'));
  assert.equal(
    config.getText().replace(/\r\n/g, '\n'),
    '{\n  "file_suffixes": {\n    "hdbtable": { "plugin_name": "com.sap.hana.di.table" },\n    "hdbrole": { "plugin_name": "com.sap.hana.di.role" }\n  }\n}\n'
  );
  await eventually(() => assert.deepEqual(unmapped(role.uri), []));
  await config.save();
});
