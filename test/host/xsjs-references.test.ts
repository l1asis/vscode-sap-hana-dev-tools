/**
 * Find All References and Rename of database objects in XSJS code, in a running extension host
 * (docs/specs/diagnostics/xsjs-language-service.md §9.6): a name in a SQL string reaches our providers, a JavaScript
 * variable stays with VS Code's TypeScript service.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vscode from 'vscode';
import { eventually, test } from './harness';

const fileUri = (relative: string): vscode.Uri => vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, ...relative.split('/'));

const CODE = [
  'var total = 1;',
  'total = total + 1;',
  "var rs = conn.executeQuery('SELECT * FROM PARCELS WHERE ID = ?', total);",
  'var Parcel = XSDS.$defineEntity("Parcel", "\\"PARCELS\\"");',
  '',
].join('\n');

/** The edits of a rename by file, as `<path>:<line>:<character> <new text>`. */
function shown(edit: vscode.WorkspaceEdit): string[] {
  return edit
    .entries()
    .flatMap(([uri, edits]) => edits.map((e) => `${vscode.workspace.asRelativePath(uri)}:${e.range.start.line}:${e.range.start.character} ${e.newText}`))
    .sort();
}

async function positionIn(relative: string, needle: string): Promise<{ doc: vscode.TextDocument; position: vscode.Position }> {
  const doc = await vscode.workspace.openTextDocument(fileUri(relative));
  const at = doc.getText().indexOf(needle);
  assert.ok(at >= 0, needle);
  return { doc, position: doc.positionAt(at + 1) };
}

test('XSJS: Rename and Find All References of a table start in a SQL string and in its definition', async () => {
  fs.mkdirSync(fileUri('db/xsjs').fsPath, { recursive: true });
  fs.mkdirSync(fileUri('web').fsPath, { recursive: true });
  fs.writeFileSync(fileUri('db/xsjs/PARCELS.hdbtable').fsPath, 'COLUMN TABLE PARCELS (ID INTEGER)\n');
  fs.writeFileSync(fileUri('web/parcels.xsjs').fsPath, CODE);
  const expected = ['db/xsjs/PARCELS.hdbtable:0:13 HAMPERS', 'web/parcels.xsjs:2:42 HAMPERS', 'web/parcels.xsjs:3:45 HAMPERS'];

  const { doc, position } = await positionIn('web/parcels.xsjs', 'PARCELS');
  const prepared = await eventually(async () => vscode.commands.executeCommand<{ range: vscode.Range; placeholder: string }>('vscode.prepareRename', doc.uri, position));
  assert.equal(prepared.placeholder, 'PARCELS');
  const fromString = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', doc.uri, position, 'HAMPERS');
  assert.deepEqual(shown(fromString), expected);
  const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', doc.uri, position);
  const ours = locations.map((l) => `${vscode.workspace.asRelativePath(l.uri)}:${l.range.start.line}:${l.range.start.character}`);
  // a reference spans the quotes of a delimited name; TypeScript adds the string literal itself
  for (const at of ['db/xsjs/PARCELS.hdbtable:0:13', 'web/parcels.xsjs:2:42', 'web/parcels.xsjs:3:43']) assert.ok(ours.includes(at), `${at}: ${ours.join(', ')}`);

  // from the definition, with the XSJS file closed
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  const table = await positionIn('db/xsjs/PARCELS.hdbtable', 'PARCELS');
  assert.deepEqual(shown(await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', table.doc.uri, table.position, 'HAMPERS')), expected);
});

test('XSJS: Rename of a column starts in a SQL string and reaches it from the table', async () => {
  const expected = ['db/xsjs/PARCELS.hdbtable:0:22 PARCEL_ID', 'web/parcels.xsjs:2:56 PARCEL_ID'];
  const { doc, position } = await positionIn('web/parcels.xsjs', 'ID =');
  const prepared = await eventually(async () => vscode.commands.executeCommand<{ range: vscode.Range; placeholder: string }>('vscode.prepareRename', doc.uri, position));
  assert.equal(prepared.placeholder, 'ID');
  assert.deepEqual(shown(await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', doc.uri, position, 'PARCEL_ID')), expected);

  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  const table = await positionIn('db/xsjs/PARCELS.hdbtable', 'ID INTEGER');
  assert.deepEqual(shown(await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', table.doc.uri, table.position, 'PARCEL_ID')), expected);
});

test('XSJS: a JavaScript variable still renames through TypeScript', async () => {
  const { doc, position } = await positionIn('web/parcels.xsjs', 'total');
  await vscode.window.showTextDocument(doc);
  const edit = await eventually(async () => {
    const found = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', doc.uri, position, 'sum');
    assert.ok(found && found.size > 0);
    return found;
  }, 45_000);
  assert.deepEqual(shown(edit), ['web/parcels.xsjs:0:4 sum', 'web/parcels.xsjs:1:0 sum', 'web/parcels.xsjs:1:8 sum', 'web/parcels.xsjs:2:65 sum']);
  const prepared = await vscode.commands.executeCommand<{ range: vscode.Range; placeholder: string }>('vscode.prepareRename', doc.uri, position);
  assert.equal(prepared.placeholder, 'total');
});
