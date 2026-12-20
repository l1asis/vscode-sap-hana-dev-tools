/**
 * The database diagram in a running extension host (docs/specs/diagnostics/database-diagram.md §1, §9): the commands
 * read the workspace schema index of the fixture workspace and return the diagram they show. The cases create their
 * files and delete them at the end: the other host tests list the objects of the workspace.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Diagram } from '../../src/diagram/database-diagram';
import { eventually, test } from './harness';

const root = (): vscode.Uri => {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, 'the fixture workspace is open');
  return folder.uri;
};
const fileUri = (relative: string): vscode.Uri => vscode.Uri.joinPath(root(), ...relative.split('/'));

const LINES = 'db/src/LINES.hdbtable';
/** In a folder of its own, for the folder filter. */
const SHIPMENTS = 'db/diagram/SHIPMENTS.hdbtable';
const LINES_TEXT = `COLUMN TABLE LINES (
  ORDER_ID INTEGER NOT NULL REFERENCES ORDERS (ORDER_ID),
  LINE_NO INTEGER NOT NULL,
  PRIMARY KEY (ORDER_ID, LINE_NO)
)
`;

const openDiagram = (uri?: vscode.Uri): Thenable<Diagram | undefined> =>
  vscode.commands.executeCommand<Diagram | undefined>('hanasql.openDatabaseDiagram', ...(uri ? [uri] : []));

const shown = (d: Diagram | undefined): string[] =>
  (d?.nodes ?? []).map((n) => `${n.fullName}${n.focus ? ' focus' : ''}${n.hidden ? ` +${n.hidden}` : ''}`).sort();
const edges = (d: Diagram | undefined): string[] => {
  const name = new Map((d?.nodes ?? []).map((n) => [n.id, n.fullName]));
  return (d?.edges ?? []).map((e) => `${e.kind} ${name.get(e.from)} -> ${name.get(e.to)}`).sort();
};

test('database diagram: Open Database Diagram shows the tables, views and relations of the workspace', async () => {
  await vscode.extensions.getExtension('l1asis.sap-hana-dev-tools')?.activate();
  const d = await eventually(async () => {
    const result = await openDiagram();
    assert.ok(shown(result).includes('INVOICES'));
    return result;
  });
  // the table of db/gen is excluded from the index; the script's table is a node
  assert.deepEqual(shown(d), ['CUSTOMERS', 'INVOICES', 'OPEN_ORDERS', 'ORDERS', 'YEARLY_ORDERS']);
  assert.deepEqual(edges(d), ['foreign-key INVOICES -> ORDERS', 'view-source OPEN_ORDERS -> ORDERS']);
});

test('database diagram: Save Diagram writes the shown objects to a file and opens it in the diagram editor', async () => {
  await openDiagram();
  // outside any src/ folder: the HDI Deployer would deploy a file there
  const target = fileUri('diagrams/orders.hanadiagram.json');
  fs.mkdirSync(path.dirname(target.fsPath), { recursive: true });
  try {
    const saved = await vscode.commands.executeCommand<vscode.Uri | undefined>('hanasql.saveDatabaseDiagram', target);
    assert.equal(saved?.toString(), target.toString());
    const data = JSON.parse(fs.readFileSync(target.fsPath, 'utf8')) as { version: number; filter: { folder: string }; objects: Record<string, unknown> };
    assert.equal(data.version, 1);
    assert.equal(data.filter.folder, '');
    assert.deepEqual(Object.keys(data.objects), ['CUSTOMERS', 'INVOICES', 'OPEN_ORDERS', 'ORDERS', 'YEARLY_ORDERS']);
    await eventually(() => {
      const input = vscode.window.tabGroups.all
        .flatMap((g) => g.tabs)
        .map((t) => t.input)
        .find((i): i is vscode.TabInputCustom => i instanceof vscode.TabInputCustom && i.uri.toString() === target.toString());
      assert.equal(input?.viewType, 'hanasql.databaseDiagramFile');
    });
    // the panel closed: there is no diagram to save
    assert.equal(await vscode.commands.executeCommand('hanasql.saveDatabaseDiagram', target), undefined);
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    // the index test that follows checks that no file of the workspace is open
    await eventually(() => assert.ok(!vscode.workspace.textDocuments.some((d) => d.uri.toString() === target.toString()), 'the diagram file is closed'), 60_000);
    fs.rmSync(path.dirname(target.fsPath), { recursive: true, force: true });
  }
});

test('database diagram: a file added to the index is in the next diagram, and the folder of the Explorer filters it', async () => {
  fs.writeFileSync(fileUri(LINES).fsPath, LINES_TEXT);
  fs.mkdirSync(path.dirname(fileUri(SHIPMENTS).fsPath), { recursive: true });
  fs.writeFileSync(fileUri(SHIPMENTS).fsPath, 'COLUMN TABLE SHIPMENTS (ID INTEGER PRIMARY KEY, ORDER_ID INTEGER, LINE_NO INTEGER, FOREIGN KEY (ORDER_ID, LINE_NO) REFERENCES LINES)\n');
  // the diagram reads the index; the watcher is the index's to test (and it misses files made right after a build
  // starts, which this case, the first after activation, would be), so the index is built again
  await vscode.commands.executeCommand('hanasql.rebuildWorkspaceIndex');
  const d = await eventually(async () => {
    const result = await openDiagram();
    assert.ok(shown(result).includes('LINES'));
    return result;
  });
  assert.ok(edges(d).includes('foreign-key LINES -> ORDERS'));
  assert.ok(edges(d).includes('foreign-key SHIPMENTS -> LINES'));
  const lines = d?.nodes.find((n) => n.fullName === 'LINES');
  assert.deepEqual(
    lines?.columns.map((c) => `${c.name}${c.key ? ' PK' : ''}${c.foreignKey ? ' FK' : ''}`),
    ['ORDER_ID PK FK', 'LINE_NO PK']
  );

  // the folder of SHIPMENTS alone; its neighbour LINES is hidden
  const folder = await openDiagram(fileUri('db/diagram'));
  assert.deepEqual(shown(folder), ['SHIPMENTS +1']);
  assert.deepEqual(edges(folder), []);
});

test('database diagram: Show in Database Diagram shows the object of the editor and its neighbours', async () => {
  // an untitled document: a file of the workspace would stay among the open documents that later cases count
  const text = 'COLUMN TABLE RETURNS_LOG (\n  ORDER_ID INTEGER REFERENCES ORDERS (ORDER_ID),\n  REASON NVARCHAR(40)\n)\n';
  const doc = await vscode.workspace.openTextDocument({ language: 'hdbtable', content: text });
  const editor = await vscode.window.showTextDocument(doc);
  const at = doc.positionAt(text.indexOf('REASON'));
  editor.selection = new vscode.Selection(at, at);
  try {
    const d = await vscode.commands.executeCommand<Diagram | undefined>('hanasql.showInDatabaseDiagram');
    assert.deepEqual(shown(d), ['ORDERS +3', 'RETURNS_LOG focus']);
    assert.deepEqual(edges(d), ['foreign-key RETURNS_LOG -> ORDERS']);
  } finally {
    // revert first: closing an untitled document with text would ask to save it
    await vscode.window.showTextDocument(doc);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  }
  await eventually(() => assert.ok(doc.isClosed, 'the untitled document is closed'));

  // from the Explorer: every object of the file, which stays closed
  // the untitled document leaves the index when it closes
  await eventually(async () => {
    const fromExplorer = await vscode.commands.executeCommand<Diagram | undefined>('hanasql.showInDatabaseDiagram', fileUri('db/src/ORDERS.hdbtable'));
    assert.deepEqual(shown(fromExplorer), ['INVOICES', 'LINES +1', 'OPEN_ORDERS', 'ORDERS focus']);
  });
  assert.ok(!vscode.workspace.textDocuments.some((d) => d.uri.path.endsWith('/ORDERS.hdbtable')));
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
});

test('database diagram: no diagram while the workspace index is off', async () => {
  const config = vscode.workspace.getConfiguration('hanasql');
  await config.update('sql.workspaceIndex', false, vscode.ConfigurationTarget.Workspace);
  try {
    assert.equal(await openDiagram(), undefined);
  } finally {
    await config.update('sql.workspaceIndex', undefined, vscode.ConfigurationTarget.Workspace);
  }
  fs.rmSync(fileUri(LINES).fsPath, { force: true });
  fs.rmSync(path.dirname(fileUri(SHIPMENTS).fsPath), { recursive: true, force: true });
  await eventually(async () => assert.deepEqual(shown(await openDiagram()), ['CUSTOMERS', 'INVOICES', 'OPEN_ORDERS', 'ORDERS', 'YEARLY_ORDERS']));
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
});
