/**
 * Folders with an XSJS library or a `jsconfig.json` that come and go as a whole, in a running extension host
 * (docs/specs/diagnostics/xsjs-language-service.md §5.4, §8.2). VS Code may report such a folder without its files.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { projectSetsLib } from '../../src/xsjs/ts7-contribution';
import { eventually, remove, test } from './harness';

const root = (): vscode.Uri => vscode.workspace.workspaceFolders![0].uri;
const fileUri = (relative: string): vscode.Uri => vscode.Uri.joinPath(root(), ...relative.split('/'));
const outside = (name: string): string => path.join(path.dirname(root().fsPath), name);

function writeFile(relative: string, text: string): void {
  const file = fileUri(relative).fsPath;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** Creates the folder `top`, moves it out of the workspace and back, and deletes it on disk and in VS Code. */
async function comesAndGoes(top: string, create: () => void, expect: (there: boolean, step: string) => Promise<void>): Promise<void> {
  const inside = fileUri(top).fsPath;
  const away = outside(`${top}-outside`);
  try {
    await expect(false, 'at the start');
    create();
    await expect(true, 'created in one go');
    fs.renameSync(inside, away);
    await expect(false, 'moved out of the workspace');
    fs.renameSync(away, inside);
    await expect(true, 'moved back');
    remove(inside);
    await expect(false, 'deleted on disk');
    create();
    await expect(true, 'created again');
    await vscode.workspace.fs.delete(fileUri(top), { recursive: true });
    await expect(false, 'deleted in VS Code');
  } finally {
    remove(away, { force: true });
    remove(inside, { force: true });
  }
}

test('XSJS: a library is found and missed as its folder comes and goes', async () => {
  writeFile('web/tolls.xsjs', 'var lib = $.import("tolls.util", "rates");\nlib.rate(1);\n');
  const doc = await vscode.workspace.openTextDocument(fileUri('web/tolls.xsjs'));
  const library = doc.positionAt(doc.getText().indexOf('rates') + 1);
  await comesAndGoes(
    'tolls',
    () => writeFile('tolls/util/rates.xsjslib', 'function rate(a) { return a; }\n'),
    (there, step) =>
      eventually(async () => {
        const missing = vscode.languages.getDiagnostics(doc.uri).some((d) => d.code === 'HANA-LINT-010');
        assert.equal(missing, !there, `HANA-LINT-010, ${step}`);
        const targets = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', doc.uri, library);
        const found = targets.some((t) => ('uri' in t ? t.uri : t.targetUri).path.endsWith('/tolls/util/rates.xsjslib'));
        assert.equal(found, there, `Go to Definition, ${step}`);
      })
  );
});

test('XSJS: the lib setting of a project follows the folder of its jsconfig.json', async () => {
  const file = fileUri('toll-app/src/web/main.xsjs').fsPath;
  const config = (lib: boolean): void => writeFile('toll-app/src/jsconfig.json', JSON.stringify({ compilerOptions: lib ? { lib: ['es2018'] } : {} }));
  const expect = (there: boolean, step: string): Promise<void> => eventually(() => assert.equal(projectSetsLib(file), there, step));
  await comesAndGoes('toll-app', () => config(true), expect);

  config(true);
  await expect(true, 'created once more');
  config(false);
  await expect(false, 'changed later in the new folder');
  remove(fileUri('toll-app').fsPath);
});
