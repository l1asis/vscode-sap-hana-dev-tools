/**
 * The target platforms of the workspace follow folders that come and go as a whole
 * (docs/specs/diagnostics/sql-intellisense.md §11.3). VS Code reports such a folder alone, without the marker in it.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { currentTargetPlatforms } from '../../src/analyzer/platform-tracker';
import { eventually, remove, test } from './harness';

const root = (): vscode.Uri => vscode.workspace.workspaceFolders![0].uri;
const fileUri = (relative: string): vscode.Uri => vscode.Uri.joinPath(root(), ...relative.split('/'));

function writeFile(relative: string, text: string): void {
  const file = fileUri(relative).fsPath;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const platforms = (expected: readonly string[], message: string): Promise<void> => eventually(() => assert.deepEqual(currentTargetPlatforms(), expected, message));

const HDI = ['hdi', 'cloud'];
const ALL = ['xsc', 'hdi', 'cloud'];

test('the target platforms follow a folder with a marker file that is created, moved and deleted as a whole', async () => {
  const top = fileUri('platforms').fsPath;
  const outside = path.join(path.dirname(root().fsPath), 'platforms-outside');
  // folder names with a dot are folders, too
  const add = (): void => writeFile('platforms/app.v1/ui/.xsapp', '{}');
  writeFile('platforms-hdi/.hdiconfig', '{ "file_suffixes": {} }\n');
  try {
    await platforms(HDI, 'only HDI markers');
    add();
    await platforms(ALL, 'a new folder with an .xsapp');
    fs.renameSync(top, outside);
    await platforms(HDI, 'moved out of the workspace');
    fs.renameSync(outside, top);
    await platforms(ALL, 'moved back');
    remove(top);
    await platforms(HDI, 'deleted on disk');
    add();
    await platforms(ALL, 'created again');
    await vscode.workspace.fs.delete(vscode.Uri.file(top), { recursive: true });
    await platforms(HDI, 'deleted in VS Code');
  } finally {
    remove(outside, { force: true });
    remove(top, { force: true });
    remove(fileUri('platforms-hdi').fsPath);
  }
});
