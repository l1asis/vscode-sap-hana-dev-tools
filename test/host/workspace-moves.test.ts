/**
 * The references to files that are renamed or moved (docs/specs/diagnostics/sql-intellisense.md §8.10, files renamed or
 * moved in VS Code) in a running extension host: VS Code asks the extension for the edits before it renames a file, and
 * makes them without a question in a test. The files that refer to the moved ones are closed.
 *
 * The edits leave documents open, so this file runs after `workspace-index.test.ts`, which starts without any. Each case
 * has a folder of its own: a watcher may miss the files of a folder that is deleted and made again.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { sessionObjectReferences, sessionSchemaIndex } from '../../src/sql/providers';
import { OWN_RENAME_MS } from '../../src/sql/vscode-object-references';
import { eventually, test } from './harness';

let folder = '';
let count = 0;
const TABLE = 'table.schemaName = "S";\ntable.columns = [ { name = "ID"; sqlType = INTEGER; } ];\n';

const fileUri = (relative: string): vscode.Uri => {
  const root = vscode.workspace.workspaceFolders?.[0];
  assert.ok(root, 'the fixture workspace is open');
  return vscode.Uri.joinPath(root.uri, folder, ...relative.split('/'));
};
const isIndexed = (relative: string): boolean => sessionSchemaIndex()!.index.has(fileUri(relative).toString());

/** Writes the files into a new folder, indexes them, runs `fn`, and deletes the folder. */
async function withFiles(files: Record<string, string>, fn: () => Promise<void>): Promise<void> {
  folder = `moves${++count}`;
  for (const [relative, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(fileUri(relative).fsPath), { recursive: true });
    fs.writeFileSync(fileUri(relative).fsPath, text);
  }
  try {
    await vscode.commands.executeCommand('hanasql.rebuildWorkspaceIndex');
    for (const relative of Object.keys(files)) if (/\.hdb(?:table|view)$/.test(relative)) assert.ok(isIndexed(relative), `${relative} is indexed`);
    await fn();
  } finally {
    await vscode.workspace.saveAll();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    // VS Code lets go of a folder that its Explorer shows
    const edit = new vscode.WorkspaceEdit();
    edit.deleteFile(fileUri(''), { recursive: true });
    assert.ok(await vscode.workspace.applyEdit(edit));
    await vscode.commands.executeCommand('hanasql.rebuildWorkspaceIndex');
  }
}

/** Renames files as an edit does, which asks the extensions first, like the Explorer. */
async function rename(...files: [string, string][]): Promise<void> {
  const edit = new vscode.WorkspaceEdit();
  for (const [from, to] of files) edit.renameFile(fileUri(from), fileUri(to));
  assert.ok(await vscode.workspace.applyEdit(edit));
}

const textOf = async (relative: string): Promise<string> => (await vscode.workspace.openTextDocument(fileUri(relative))).getText();

test('a renamed Classic table file changes a closed reader, a role and a service', async () => {
  await withFiles(
    {
      'demo/sales/CARTS.hdbtable': TABLE,
      'demo/P.hdbprocedure': 'PROCEDURE "S"."demo::P" AS BEGIN\n  SELECT * FROM "S"."demo.sales::CARTS";\nEND;\n',
      'demo/R.hdbrole': 'role demo::R { sql object demo.sales:CARTS.hdbtable: SELECT; }\n',
      'demo/s.xsodata': 'service { "demo.sales::CARTS"; }\n',
    },
    async () => {
      await rename(['demo/sales/CARTS.hdbtable', 'demo/sales/BASKETS.hdbtable']);
      assert.ok(fs.existsSync(fileUri('demo/sales/BASKETS.hdbtable').fsPath));
      assert.equal(await textOf('demo/P.hdbprocedure'), 'PROCEDURE "S"."demo::P" AS BEGIN\n  SELECT * FROM "S"."demo.sales::BASKETS";\nEND;\n');
      assert.equal(await textOf('demo/R.hdbrole'), 'role demo::R { sql object demo.sales:BASKETS.hdbtable: SELECT; }\n');
      assert.equal(await textOf('demo/s.xsodata'), 'service { "demo.sales::BASKETS" as "CARTS"; }\n');
    }
  );
});

test('a renamed folder changes the package in closed files, also in one that moves with it', async () => {
  const view = (pkg: string): string => `schema = "S";\nquery = "SELECT ID FROM \\"${pkg}::CARTS\\"";\n`;
  await withFiles({ 'demo/sales/CARTS.hdbtable': TABLE, 'demo/sales/V.hdbview': view('demo.sales'), 'demo/a.sql': 'SELECT * FROM "demo.sales::CARTS", "demo.sales::V";\n' }, async () => {
    await rename(['demo/sales', 'demo/shop']);
    assert.equal(await textOf('demo/a.sql'), 'SELECT * FROM "demo.shop::CARTS", "demo.shop::V";\n');
    assert.equal(await textOf('demo/shop/V.hdbview'), view('demo.shop'));
    assert.ok(!fs.existsSync(fileUri('demo/sales').fsPath), 'no edit writes a file at the old place again');
  });
});

test('a file cut and pasted in the Explorer changes the package in a closed reader', async () => {
  await withFiles({ 'demo/sales/CARTS.hdbtable': TABLE, 'demo/shop/ITEMS.hdbtable': TABLE, 'demo/a.sql': 'SELECT * FROM "demo.sales::CARTS";\n' }, async () => {
    // the Explorer lists new files a moment later
    await eventually(async () => {
      if (fs.existsSync(fileUri('demo/shop/CARTS.hdbtable').fsPath)) return;
      await vscode.commands.executeCommand('revealInExplorer', fileUri('demo/sales/CARTS.hdbtable'));
      await vscode.commands.executeCommand('filesExplorer.cut');
      await vscode.commands.executeCommand('revealInExplorer', fileUri('demo/shop/ITEMS.hdbtable'));
      await vscode.commands.executeCommand('filesExplorer.paste');
      assert.ok(fs.existsSync(fileUri('demo/shop/CARTS.hdbtable').fsPath), 'the file is moved');
    });
    assert.ok(!fs.existsSync(fileUri('demo/sales/CARTS.hdbtable').fsPath));
    assert.equal(await textOf('demo/a.sql'), 'SELECT * FROM "demo.shop::CARTS";\n');
  });
});

test('hanasql.sql.updateReferencesOnFileRename false leaves the references', async () => {
  const config = vscode.workspace.getConfiguration('hanasql');
  const view = '<Calculation:scenario id="a::CV"/>\n';
  await withFiles({ 'demo/CARTS.hdbtable': TABLE, 'demo/CV.hdbcalculationview': view, 'demo/a.sql': 'SELECT * FROM "demo::CARTS";\n' }, async () => {
    await config.update('sql.updateReferencesOnFileRename', false, vscode.ConfigurationTarget.Workspace);
    try {
      await rename(['demo/CARTS.hdbtable', 'demo/BASKETS.hdbtable'], ['demo/CV.hdbcalculationview', 'demo/NEW.hdbcalculationview']);
    } finally {
      await config.update('sql.updateReferencesOnFileRename', undefined, vscode.ConfigurationTarget.Workspace);
    }
    assert.equal(await textOf('demo/a.sql'), 'SELECT * FROM "demo::CARTS";\n');
    assert.equal(await textOf('demo/NEW.hdbcalculationview'), view);
  });
});

test('Rename Symbol makes the edits of its file rename itself', async () => {
  await withFiles({ 'demo/CARTS.hdbtable': TABLE, 'demo/a.sql': 'SELECT * FROM "demo::CARTS";\n' }, async () => {
    const references = sessionObjectReferences()!;
    const edits: (vscode.WorkspaceEdit | undefined)[] = [];
    const moveEdits = references.moveEdits.bind(references);
    references.moveEdits = async (...args) => {
      const edit = await moveEdits(...args);
      edits.push(edit);
      return edit;
    };
    try {
      const doc = await vscode.workspace.openTextDocument(fileUri('demo/a.sql'));
      const at = doc.positionAt(doc.getText().indexOf('CARTS') + 1);
      const rename = (name: string): Thenable<vscode.WorkspaceEdit> => vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', doc.uri, at, name);
      assert.ok(await vscode.workspace.applyEdit(await rename('BASKETS')));
      assert.equal(doc.getText(), 'SELECT * FROM "demo::BASKETS";\n');
      assert.deepEqual(edits, [undefined]);
      // a rename that was only computed does not hide the same rename of the file in the Explorer, also after other changes
      await eventually(() => assert.ok(isIndexed('demo/BASKETS.hdbtable')));
      await rename('TROLLEYS');
      await new Promise((resolve) => setTimeout(resolve, OWN_RENAME_MS));
      const note = new vscode.WorkspaceEdit();
      note.insert(doc.uri, doc.positionAt(doc.getText().length), '-- note\n');
      assert.ok(await vscode.workspace.applyEdit(note));
    } finally {
      references.moveEdits = moveEdits;
    }
    await rename(['demo/BASKETS.hdbtable', 'demo/TROLLEYS.hdbtable']);
    assert.equal(await textOf('demo/a.sql'), 'SELECT * FROM "demo::TROLLEYS";\n-- note\n');
  });
});

const cv = (id: string, body = ''): string => `<Calculation:scenario xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" id="${id}">\n${body}</Calculation:scenario>\n`;
const readsView = (uri: string): string => cv('TOP', `<dataSources><DataSource id="CV"><resourceUri>${uri}</resourceUri></DataSource></dataSources>\n`);

/** Whether the command `undo` reaches the editor: in a window without the focus it does not even undo a typed text. */
async function takesUndo(): Promise<boolean> {
  const editor = await vscode.window.showTextDocument(fileUri('demo/note.txt'));
  await editor.edit((edit) => edit.insert(new vscode.Position(0, 0), 'x'));
  await vscode.commands.executeCommand('undo');
  try {
    await eventually(() => assert.equal(editor.document.getText(), ''), 1000);
    return true;
  } catch {
    return false;
  }
}

const secures = (uri: string): string => `<Privilege:analyticPrivilege id="AP"><securedModels><modelUri>${uri}</modelUri></securedModels></Privilege:analyticPrivilege>`;

const loads = (table: string): string => `<flowgraph:ContainerNode name="FG"><nodes name="T" catalogObjectName="${table}"/></flowgraph:ContainerNode>`;

test('a renamed and moved calculation view and table of the repository change closed readers', async () => {
  await withFiles(
    {
      'demo/sales/CV.calculationview': cv('CV'),
      'demo/shop/AT.hdbtable': TABLE,
      'demo/TOP.calculationview': readsView('/demo.sales/calculationviews/CV'),
      'demo/AP.analyticprivilege': secures('/demo.sales/calculationviews/CV'),
      'demo/a.sql': 'SELECT * FROM "_SYS_BIC"."demo.sales/CV";\n',
      'demo/sales/T.hdbtable': TABLE,
      'demo/load.hdbflowgraph': loads('demo.sales::T'),
    },
    async () => {
      await rename(['demo/sales/CV.calculationview', 'demo/shop/NEW.calculationview'], ['demo/sales/T.hdbtable', 'demo/shop/U.hdbtable']);
      assert.ok(!fs.existsSync(fileUri('demo/sales/CV.calculationview').fsPath), 'no edit writes the file at the old place again');
      assert.equal(await textOf('demo/shop/NEW.calculationview'), cv('NEW'));
      assert.equal(await textOf('demo/TOP.calculationview'), readsView('/demo.shop/calculationviews/NEW'));
      assert.equal(await textOf('demo/AP.analyticprivilege'), secures('/demo.shop/calculationviews/NEW'));
      assert.equal(await textOf('demo/load.hdbflowgraph'), loads('demo.shop::U'));
      assert.equal(await textOf('demo/a.sql'), 'SELECT * FROM "_SYS_BIC"."demo.shop/NEW";\n');
    }
  );
});

test('a renamed calculation view of a container, and one undo for everything', async () => {
  const files = (name: string): Record<string, string> => ({ 'demo/TOP.hdbcalculationview': readsView(`a::${name}`), 'demo/a.sql': `SELECT * FROM "a::${name}";\n` });
  await withFiles({ 'demo/CV.hdbcalculationview': cv('a::CV'), 'demo/note.txt': '', ...files('CV') }, async () => {
    await rename(['demo/CV.hdbcalculationview', 'demo/NEW.hdbcalculationview']);
    assert.equal(await textOf('demo/NEW.hdbcalculationview'), cv('a::NEW'));
    for (const [relative, text] of Object.entries(files('NEW'))) assert.equal(await textOf(relative), text);
    if (!(await takesUndo())) {
      console.log('skipped - the undo of the rename: the window does not have the focus');
      return;
    }
    await vscode.window.showTextDocument(fileUri('demo/NEW.hdbcalculationview'));
    await vscode.commands.executeCommand('undo');
    await eventually(() => assert.ok(fs.existsSync(fileUri('demo/CV.hdbcalculationview').fsPath), 'the file has its old name'));
    assert.ok(!fs.existsSync(fileUri('demo/NEW.hdbcalculationview').fsPath));
    assert.equal(await textOf('demo/CV.hdbcalculationview'), cv('a::CV'));
    for (const [relative, text] of Object.entries(files('CV'))) assert.equal(await textOf(relative), text);
  });
});

test('Rename Symbol on a calculation view makes the edits of its file rename itself', async () => {
  await withFiles({ 'demo/CV.hdbcalculationview': cv('a::CV'), 'demo/a.sql': 'SELECT * FROM "a::CV";\n' }, async () => {
    const references = sessionObjectReferences()!;
    const edits: (vscode.WorkspaceEdit | undefined)[] = [];
    const moveEdits = references.moveEdits.bind(references);
    references.moveEdits = async (...args) => {
      const edit = await moveEdits(...args);
      edits.push(edit);
      return edit;
    };
    try {
      const doc = await vscode.workspace.openTextDocument(fileUri('demo/a.sql'));
      const at = doc.positionAt(doc.getText().indexOf('CV') + 1);
      const given = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', doc.uri, at, 'NEW');
      // the text edits first, as a rename in the editor makes them
      const edit = new vscode.WorkspaceEdit();
      for (const [uri, edits] of given.entries()) edit.set(uri, edits);
      edit.renameFile(fileUri('demo/CV.hdbcalculationview'), fileUri('demo/NEW.hdbcalculationview'));
      assert.ok(await vscode.workspace.applyEdit(edit));
      assert.deepEqual(edits, [undefined]);
      assert.equal(doc.getText(), 'SELECT * FROM "a::NEW";\n');
      assert.equal(await textOf('demo/NEW.hdbcalculationview'), cv('a::NEW'));
    } finally {
      references.moveEdits = moveEdits;
    }
  });
});
