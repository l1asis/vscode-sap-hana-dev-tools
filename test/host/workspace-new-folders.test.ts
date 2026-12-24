/**
 * Files in nested folders that were created in one go (docs/specs/diagnostics/workspace-index.md §4.2, New folders on
 * Linux): VS Code on Linux reports the top folder only and nothing below it afterwards.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { currentTargetPlatforms } from '../../src/analyzer/platform-tracker';
import { eventually, remove, test } from './harness';

const fileUri = (relative: string): vscode.Uri => vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, ...relative.split('/'));

function writeFile(relative: string, text: string): void {
  const file = fileUri(relative).fsPath;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** Go to Symbol in Workspace finds the object, or finds it no more. */
const isIndexed = (name: string, expected: boolean): Promise<void> =>
  eventually(async () => {
    const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeWorkspaceSymbolProvider', name);
    assert.equal(symbols.some((s) => s.name === name), expected, `${name} in the index`);
  });

const codesOf = (relative: string): string[] => vscode.languages.getDiagnostics(fileUri(relative)).map((d) => String(d.code));

test('later changes in nested folders that were created in one go reach the index, the workspace results and the platforms', async () => {
  const [table, view] = ['late/db/src/a/KILNS.hdbtable', 'late/db/src/b/KILNS.hdbview'];
  writeFile('late/db/src/.hdiconfig', '{ "file_suffixes": { "hdbtable": { "plugin_name": "com.sap.hana.di.table" }, "hdbview": { "plugin_name": "com.sap.hana.di.view" } } }\n');
  writeFile(table, 'COLUMN TABLE KILNS (ID INTEGER)\n');
  writeFile(view, 'VIEW KILNS AS SELECT 1 AS ID FROM DUMMY\n');
  try {
    await isIndexed('KILNS', true);
    await vscode.commands.executeCommand('hanasql.analyzeWorkspace');
    const twice = (expected: boolean): Promise<void> =>
      eventually(() => assert.deepEqual([table, view].map((f) => codesOf(f).includes('HANA-LINT-801')), [expected, expected]));
    await twice(true);

    writeFile(view, 'VIEW COLD_KILNS AS SELECT 1 AS ID FROM DUMMY\n');
    await isIndexed('COLD_KILNS', true);
    await twice(false);
    // a change that no name of the index tells: the result of the file itself
    assert.deepEqual(codesOf(table).filter((c) => c.startsWith('HANA-SYN')), []);
    writeFile(table, 'COLUMN TABLE KILNS (ID INTEGER\n');
    await eventually(() => assert.ok(codesOf(table).some((c) => c.startsWith('HANA-SYN')), codesOf(table).join()));

    writeFile('late/db/src/b/more/SPARE_KILNS.hdbtable', 'COLUMN TABLE SPARE_KILNS (ID INTEGER)\n');
    await isIndexed('SPARE_KILNS', true);
    fs.renameSync(fileUri('late/db/src/b/more').fsPath, fileUri('late/db/src/b/moved').fsPath);
    writeFile('late/db/src/b/moved/SPARE_KILNS.hdbtable', 'COLUMN TABLE USED_KILNS (ID INTEGER)\n');
    await isIndexed('USED_KILNS', true);
    await isIndexed('SPARE_KILNS', false);
    remove(fileUri('late/db/src/b/moved').fsPath);
    await isIndexed('USED_KILNS', false);

    const classic = (expected: boolean): Promise<void> => eventually(() => assert.equal(currentTargetPlatforms().includes('xsc'), expected));
    await classic(false);
    writeFile('late/db/ui/app/.xsapp', '{}');
    await classic(true);
    remove(fileUri('late/db/ui/app/.xsapp').fsPath);
    await classic(false);
  } finally {
    remove(fileUri('late').fsPath);
  }
  await isIndexed('KILNS', false);
});

/** The folders that this process watches, as Linux counts them. */
function watchedFolders(): number {
  let count = 0;
  for (const fd of fs.readdirSync('/proc/self/fdinfo')) {
    try {
      count += (fs.readFileSync(`/proc/self/fdinfo/${fd}`, 'utf8').match(/^inotify wd:/gm) ?? []).length;
    } catch {
      // closed meanwhile
    }
  }
  return count;
}

test('folders added to an excluded folder get no watcher', async () => {
  if (process.platform !== 'linux') return; // VS Code reports all changes there, so the extension watches no folder
  fs.mkdirSync(fileUri('node_modules').fsPath);
  try {
    writeFile('room/one/FIRST_GLAZE.hdbview', 'VIEW FIRST_GLAZE AS SELECT 1 AS ID FROM DUMMY\n');
    await isIndexed('FIRST_GLAZE', true);
    const before = watchedFolders();
    for (let k = 0; k < 40; k++) writeFile(`node_modules/package${k}/lib/index.js`, '');
    // a folder that comes after them, and the change that only its own watcher reports
    const view = 'room2/a/b/GLAZE.hdbview';
    writeFile(view, 'VIEW SECOND_GLAZE AS SELECT 1 AS ID FROM DUMMY\n');
    await isIndexed('SECOND_GLAZE', true);
    writeFile(view, 'VIEW THIRD_GLAZE AS SELECT 1 AS ID FROM DUMMY\n');
    await isIndexed('THIRD_GLAZE', true);
    assert.equal(watchedFolders() - before, 3, 'room2, room2/a and room2/a/b');
  } finally {
    for (const folder of ['node_modules', 'room', 'room2']) remove(fileUri(folder).fsPath);
  }
  await isIndexed('THIRD_GLAZE', false);
});
