/**
 * Find All References and Rename of database objects in OData services and table data, in a running extension host
 * (docs/specs/diagnostics/sql-intellisense.md §8.10): the files are read while closed, an entity set keeps its name,
 * and both features start in the service.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vscode from 'vscode';
import { eventually, test } from './harness';

const fileUri = (relative: string): vscode.Uri => vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, ...relative.split('/'));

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

test('OData and table data: Rename and Find All References of a table reach closed files and start in a service', async () => {
  fs.mkdirSync(fileUri('db/services').fsPath, { recursive: true });
  fs.writeFileSync(fileUri('db/services/tables.hdbtable').fsPath, 'COLUMN TABLE "acme.depot::CRATES" (ID INTEGER)\n');
  fs.writeFileSync(fileUri('db/services/depot.xsodata').fsPath, 'service {\n  "acme.depot::CRATES";\n  "acme.depot::CRATES" as "Boxes";\n}\n');
  fs.writeFileSync(fileUri('db/services/depot.hdbtabledata').fsPath, '{ "format_version": 1, "imports": [{ "target_table": "acme.depot::CRATES" }] }\n');
  const expected = [
    'db/services/depot.hdbtabledata:0:66 BINS',
    'db/services/depot.xsodata:1:15 BINS" as "CRATES"',
    'db/services/depot.xsodata:2:15 BINS',
    'db/services/tables.hdbtable:0:26 BINS',
  ];

  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  const table = await positionIn('db/services/tables.hdbtable', 'CRATES');
  const edit = await eventually(async () => {
    const found = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', table.doc.uri, table.position, 'BINS');
    assert.deepEqual(shown(found), expected);
    return found;
  });
  assert.deepEqual(shown(edit), expected);

  const service = await positionIn('db/services/depot.xsodata', 'CRATES";');
  const prepared = await vscode.commands.executeCommand<{ range: vscode.Range; placeholder: string }>('vscode.prepareRename', service.doc.uri, service.position);
  assert.equal(prepared.placeholder, 'CRATES');
  assert.deepEqual(shown(await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', service.doc.uri, service.position, 'BINS')), expected);
  const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', service.doc.uri, service.position);
  assert.deepEqual(locations.map((l) => `${vscode.workspace.asRelativePath(l.uri)}:${l.range.start.line}:${l.range.start.character}`).sort(), [
    'db/services/depot.hdbtabledata:0:53',
    'db/services/depot.xsodata:1:2',
    'db/services/depot.xsodata:2:2',
    'db/services/tables.hdbtable:0:13',
  ]);
});
