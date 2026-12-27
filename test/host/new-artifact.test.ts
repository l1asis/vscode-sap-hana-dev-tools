/**
 * The New Artifact commands (docs/specs/artifacts/artifact-templates.md §1, §4) in a running extension host: the
 * Explorer entry of a folder and of a file, the palette, the files, the tab stops and the warnings. The quick pick, the
 * input box and the messages are answered by the test.
 *
 * Every case works below `artifacts/`, which the last case deletes, so the other host tests see the fixture alone.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { test } from './harness';

const FOLDER = 'artifacts';
const root = (): vscode.Uri => vscode.workspace.workspaceFolders![0].uri;
const uriOf = (relative: string): vscode.Uri => vscode.Uri.joinPath(root(), FOLDER, ...relative.split('/').filter(Boolean));
const write = (relative: string, text: string): void => {
  fs.mkdirSync(path.dirname(uriOf(relative).fsPath), { recursive: true });
  fs.writeFileSync(uriOf(relative).fsPath, text);
};
const read = (relative: string): string => fs.readFileSync(uriOf(relative).fsPath, 'utf8').replace(/\r\n/g, '\n');

interface Answers {
  /** The label of the folder, when the command asks for one. */
  readonly folder?: string;
  /** The label and a part of the description of the kind. */
  readonly kind: readonly [label: string, description: string];
  readonly name?: string;
}

interface Asked {
  /** The labels of the quick picks, separators included. */
  readonly picks: string[][];
  readonly prompts: string[];
  /** What the input box said about the name. */
  readonly problems: unknown[];
  readonly messages: string[];
}

/** Runs `command` with the answers and gives what it asked and said. */
async function run(command: string, args: readonly unknown[], answers: Answers): Promise<Asked> {
  const asked: Asked = { picks: [], prompts: [], problems: [], messages: [] };
  const window = vscode.window as unknown as Record<string, unknown>;
  const message = (text: string): Promise<undefined> => {
    asked.messages.push(text);
    return Promise.resolve(undefined);
  };
  const replaced: Record<string, unknown> = {
    showQuickPick: (items: readonly vscode.QuickPickItem[], options: vscode.QuickPickOptions) => {
      asked.picks.push(items.map((i) => i.label));
      const wanted = options.placeHolder?.includes('folder')
        ? items.find((i) => i.label === answers.folder)
        : items.find((i) => i.label === answers.kind[0] && i.description?.includes(answers.kind[1]));
      assert.ok(wanted, `offered: ${items.map((i) => `${i.label} (${i.description})`).join(', ')}`);
      return Promise.resolve(wanted);
    },
    showInputBox: async (options: vscode.InputBoxOptions) => {
      asked.prompts.push(options.prompt ?? '');
      const problem = await options.validateInput?.(answers.name ?? '');
      asked.problems.push(problem);
      return problem ? undefined : answers.name;
    },
    showWarningMessage: message,
    showErrorMessage: message,
  };
  const before = Object.fromEntries(Object.keys(replaced).map((key) => [key, window[key]]));
  Object.assign(window, replaced);
  try {
    await vscode.commands.executeCommand(command, ...args);
  } finally {
    Object.assign(window, before);
  }
  return asked;
}

const HERE = 'hanasql.newArtifactHere';
const config = (...suffixes: string[]): string =>
  JSON.stringify({ file_suffixes: Object.fromEntries(suffixes.map((s) => [s, { plugin_name: `com.sap.hana.di.${s.slice(3)}` }])) });

test('new artifact: the Explorer entry of a file creates the file beside it, with the namespace of its folder', async () => {
  write('db/src/.hdiconfig', config('hdbtable', 'hdbview'));
  write('db/src/.hdinamespace', '{ "name": "acme.app", "subfolder": "append" }');
  write('db/src/data/ITEMS.hdbtable', 'COLUMN TABLE "acme.app.data::ITEMS" ("ID" INTEGER)\n');

  const asked = await run(HERE, [uriOf('db/src/data/ITEMS.hdbtable')], { kind: ['View', '.hdbview · HDI'], name: 'ITEM_NAMES' });
  assert.deepEqual(asked.problems, [undefined]);
  assert.match(asked.prompts[0], /acme\.app\.data/);
  assert.deepEqual(asked.messages, []);
  assert.equal(read('db/src/data/ITEM_NAMES.hdbview'), 'VIEW "acme.app.data::ITEM_NAMES" AS\nSELECT\n  "ID",\n  "NAME"\nFROM "acme.app.data::MY_TABLE"\n');

  const editor = vscode.window.activeTextEditor!;
  assert.equal(editor.document.uri.toString(), uriOf('db/src/data/ITEM_NAMES.hdbview').toString());
  assert.equal(editor.document.languageId, 'hdbview');
  assert.equal(editor.document.getText(editor.selection), 'ID', 'the first tab stop is selected');
  assert.equal(editor.document.isDirty, false);
});

test('new artifact: the Explorer entry of a folder creates the file in it', async () => {
  await run(HERE, [uriOf('db/src')], { kind: ['Table', '.hdbtable · HDI'], name: 'ORDERS.hdbtable' });
  assert.match(read('db/src/ORDERS.hdbtable'), /^COLUMN TABLE "acme\.app::ORDERS" \(\n/);
  // the first tab stop is in two places, and an active snippet selects both
  const { document, selections } = vscode.window.activeTextEditor!;
  assert.deepEqual(selections.map((s) => document.getText(s)), ['ID', 'ID']);
});

test('new artifact: the diagnostics of the new file are empty', async () => {
  const uri = uriOf('db/src/ORDERS.hdbtable');
  await vscode.commands.executeCommand('vscode.executeCodeActionProvider', uri, new vscode.Range(0, 0, 0, 1));
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.deepEqual(vscode.languages.getDiagnostics(uri).map((d) => d.message), []);
});

test('new artifact: a name that is there already is refused, and the file stays as it is', async () => {
  const before = read('db/src/ORDERS.hdbtable');
  const asked = await run(HERE, [uriOf('db/src')], { kind: ['Table', '.hdbtable · HDI'], name: 'ORDERS' });
  assert.deepEqual(asked.problems, ['ORDERS.hdbtable exists already.']);
  assert.equal(read('db/src/ORDERS.hdbtable'), before);
});

test('new artifact: a suffix that the .hdiconfig leaves out gives a warning, and the file is created', async () => {
  const asked = await run(HERE, [uriOf('db/src/data')], { kind: ['Synonym with Configuration', ''], name: 'EXT' });
  assert.equal(asked.messages.length, 1);
  assert.match(asked.messages[0], /artifacts\/db\/src\/\.hdiconfig has no build plug-in for \.hdbsynonym and \.hdbsynonymconfig/);
  assert.deepEqual(JSON.parse(read('db/src/data/EXT.hdbsynonym')), { 'acme.app.data::EXT': {} });
  assert.equal(vscode.window.activeTextEditor?.document.uri.toString(), uriOf('db/src/data/EXT.hdbsynonymconfig').toString());
});

test('new artifact: an existing CSV file stays as it is', async () => {
  write('db/src/data/items.csv', 'ID;NAME\n1;Bolt\n');
  await run(HERE, [uriOf('db/src/data')], { kind: ['Table Data with CSV File', ''], name: 'items' });
  assert.equal(read('db/src/data/items.csv'), 'ID;NAME\n1;Bolt\n');
  assert.match(read('db/src/data/items.hdbtabledata'), /"file_name": "acme\.app\.data::items\.csv"/);
});

test('new artifact: a .hdinamespace that cannot be read gives a warning', async () => {
  write('broken/.hdinamespace', '{ "name": ');
  const asked = await run(HERE, [uriOf('broken')], { kind: ['Table', '.hdbtable · HDI'], name: 'T' });
  assert.match(asked.messages.join(), /artifacts\/broken\/\.hdinamespace could not be read/);
  assert.match(read('broken/T.hdbtable'), /^COLUMN TABLE "T" \(/);
});

test('new artifact: a file with a fixed name needs no name and is not overwritten', async () => {
  write('classic/.xsapp', '{}');
  const kind = ['Application Access', '.xsaccess'] as const;
  const asked = await run(HERE, [uriOf('classic/.xsapp')], { kind });
  assert.deepEqual(asked.prompts, []);
  assert.deepEqual(asked.picks[0].filter((l) => l.includes('Tables')), ['Tables, Views and Data', 'Tables, Views and Data (other platform)']);
  assert.equal((JSON.parse(read('classic/.xsaccess')) as { force_ssl: boolean }).force_ssl, true);
  const before = read('classic/.xsaccess');
  const again = await run(HERE, [uriOf('classic')], { kind });
  assert.match(again.messages.join(), /classic\/\.xsaccess exists already/);
  assert.equal(read('classic/.xsaccess'), before);
});

test('new artifact [XSC]: the package is the folder path from the root that another file shows', async () => {
  write('repo/.xsapp', '{}');
  write('repo/acme/app/model.hdbdd', "namespace acme.app;\n@Schema: 'S'\nentity Model { key ID : Integer; };\n");
  await vscode.commands.executeCommand('hanasql.rebuildWorkspaceIndex');
  await run(HERE, [uriOf('repo/acme/app/model.hdbdd')], { kind: ['Procedure', 'XS Classic'], name: 'LOAD' });
  assert.match(read('repo/acme/app/LOAD.hdbprocedure'), /^PROCEDURE "MY_SCHEMA"\."acme\.app::LOAD" \(/);
});

test('new artifact [XSC]: the setting for the repository root wins over the namespace of the other file', async () => {
  const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql');
  await settings().update('repositoryRoot', `${FOLDER}/repo/acme`, vscode.ConfigurationTarget.Workspace);
  try {
    await run(HERE, [uriOf('repo/acme/app/model.hdbdd')], { kind: ['Procedure', 'XS Classic'], name: 'LOAD_AGAIN' });
    assert.match(read('repo/acme/app/LOAD_AGAIN.hdbprocedure'), /^PROCEDURE "MY_SCHEMA"\."app::LOAD_AGAIN" \(/);
  } finally {
    await settings().update('repositoryRoot', undefined, vscode.ConfigurationTarget.Workspace);
  }
});

test('new artifact: the palette and New File… ask for the folder; that of the active file comes first', async () => {
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uriOf('db/src/ORDERS.hdbtable')));
  const folder = `${FOLDER}/db/src`;
  const asked = await run('hanasql.newArtifact', [], { folder, kind: ['Index', '.hdbindex'], name: 'IDX' });
  assert.equal(asked.picks[0][0], folder);
  assert.equal(asked.picks[0][asked.picks[0].length - 1], 'Other Folder…');
  assert.equal(read('db/src/IDX.hdbindex'), 'INDEX "acme.app::IDX" ON "acme.app::MY_TABLE" ("NAME")\n');
});

test('new artifact: the test folder is removed', async () => {
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  const edit = new vscode.WorkspaceEdit();
  edit.deleteFile(vscode.Uri.joinPath(root(), FOLDER), { recursive: true });
  assert.ok(await vscode.workspace.applyEdit(edit));
  await vscode.commands.executeCommand('hanasql.rebuildWorkspaceIndex');
  assert.ok(!fs.existsSync(vscode.Uri.joinPath(root(), FOLDER).fsPath));
});
