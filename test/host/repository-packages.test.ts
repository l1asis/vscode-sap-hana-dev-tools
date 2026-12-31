/**
 * Packages of the XS Classic repository in the views, and their download and comparison
 * (docs/specs/connectivity/xsc-repository.md §9) in a running extension host, against a stand-in server on this computer.
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { Repository } from '../../src/connectivity/repository';
import { readConnections } from '../../src/connectivity/connection-settings';
import type { ViewNode } from '../../src/connectivity/vscode-connection-view';
import type { PickedConnection } from '../../src/connectivity/vscode-connections';
import { RepositoryAccess } from '../../src/connectivity/vscode-repository-access';
import { ComparedNode, sessionComparison } from '../../src/connectivity/vscode-repository-comparison';
import { PendingDownload } from '../../src/connectivity/vscode-pending-download';
import { PackageFinder } from '../../src/connectivity/vscode-repository-files';
import { PackageCommands } from '../../src/connectivity/vscode-repository-packages';
import { PackageNode, RepositoryFileNode, RepositoryTree } from '../../src/connectivity/vscode-repository-tree';
import { eventually, test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';
import { FOLDER, put, read, root, run, settings, uriOf, withServer } from './repository-workspace';

const exists = (path: string): Thenable<boolean> => vscode.workspace.fs.stat(uriOf(path)).then(() => true, () => false);

async function activate(repository: Repository, contents: Readonly<Record<string, string | Uint8Array>>): Promise<void> {
  const files = Object.keys(contents).map((path) => ({ package: path.slice(0, path.lastIndexOf('/')).replace(/\//g, '.'), name: path.slice(path.lastIndexOf('/') + 1) }));
  for (const [i, content] of Object.values(contents).entries()) await repository.write(files[i], content);
  assert.equal((await repository.activate(files)).ok, true);
}

/** The view as `<status>: <file>, …` per group. */
function compared(): string[] {
  const view = sessionComparison();
  return view.getChildren().map((group) => `${String(group.item.label)}: ${view.getChildren(group).map(({ item }) => String(item.label)).join(', ')}`);
}
function nodeOf(name: string): ComparedNode {
  const view = sessionComparison();
  const node = view.getChildren().flatMap((group) => view.getChildren(group)).find(({ item }) => item.label === name);
  assert.ok(node instanceof ComparedNode, `${name} is not in the view`);
  return node;
}
const runOn = (command: string, node?: unknown, answers: Answer[] = [], selected?: readonly unknown[]): Promise<Prompts> => answering(answers, () => vscode.commands.executeCommand(`hanasql.${command}`, node, selected));
const diffTab = (): vscode.TabInputTextDiff => {
  const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  assert.ok(tab instanceof vscode.TabInputTextDiff);
  return tab;
};
const textOf = async (uri: vscode.Uri): Promise<string> => (await vscode.workspace.openTextDocument(uri)).getText();
const entryOf = (): PickedConnection => readConnections({ user: undefined, workspace: settings().inspect('connections')?.workspaceValue }, true)[0] as PickedConnection;

test('repository packages: a package is downloaded, and only selected files are overwritten', async () => {
  await withServer({ packages: ['unit', 'unit.sub'] }, async (server, other) => {
    const bytes = new Uint8Array([0, 255, 13, 10, 7]);
    await activate(other, { 'unit/a.hdbrole': 'role unit::a {}\n', 'unit/b.txt': 'b\n', 'unit/sub/pic.png': bytes });
    // nothing is there yet, so nothing is asked
    await vscode.workspace.fs.createDirectory(uriOf('unit'));
    const first = await run('downloadPackage', ['unit']);
    assert.deepEqual(first.messages, ['SAP HANA: 3 files are downloaded from XSC.']);
    assert.deepEqual([await read('unit/a.hdbrole'), new Uint8Array(await vscode.workspace.fs.readFile(uriOf('unit/sub/pic.png')))], ['role unit::a {}\n', bytes]);
    assert.match((await run('downloadPackage', ['unit'])).messages[0], /nothing to download/);
    // the record knows the files: an activation needs no question
    await put('unit/b.txt', 'b2\n');
    assert.deepEqual((await run('activateInRepository', ['unit/b.txt'])).messages, ['SAP HANA: b.txt is active on XSC.']);

    await activate(other, { 'unit/a.hdbrole': 'role unit::a { x; }\n', 'unit/b.txt': 'theirs\n', 'unit/c.txt': 'c\n' });
    await put('unit/b.txt', 'mine\r\n');
    await put('unit/a.hdbrole', 'role unit::a {}\r\n');
    const left = await run('downloadPackage', ['unit'], [undefined]);
    assert.deepEqual(left.picks, [['a.hdbrole|changed in the repository', 'b.txt|$(warning) changed on both sides, your changes would be lost']]);
    assert.equal(await exists('unit/c.txt'), false, 'leaving the list downloads nothing');
    // the edited file is not selected at first
    assert.deepEqual((await run('downloadPackage', ['unit'], ['*'])).messages, ['SAP HANA: 2 files are downloaded from XSC.']);
    assert.deepEqual([await read('unit/a.hdbrole'), await read('unit/b.txt'), await read('unit/c.txt')], ['role unit::a { x; }\r\n', 'mine\r\n', 'c\n']);
    assert.equal(server.log.filter((line) => line.endsWith('login')).length, 2, 'one login for the window, and one for the other user');
  });
});

test('repository packages: a folder is compared, and its files are settled one by one', async () => {
  await withServer({ packages: ['unit', 'unit.sub'] }, async (server, other) => {
    await activate(other, { 'unit/both.txt': '1', 'unit/there.txt': '1', 'unit/here.txt': '1', 'unit/gone.txt': '1', 'unit/same.txt': '1\n' });
    await vscode.workspace.fs.createDirectory(uriOf('unit'));
    await run('downloadPackage', ['unit']);
    assert.match((await run('compareWithRepository', ['unit'])).messages[0], /unit is the same on XSC: 5 files/);
    assert.equal(sessionComparison().comparison, undefined, 'without a difference the view stays away');

    await activate(other, { 'unit/both.txt': '2', 'unit/there.txt': '2', 'unit/sub/new.txt': 'n' });
    await other.delete({ package: 'unit', name: 'gone.txt' }, { activate: true });
    await put('unit/both.txt', 'mine');
    await put('unit/here.txt', 'mine');
    await put('unit/local.txt', 'mine');
    await put('unit/same.txt', '1\r\n');
    assert.deepEqual((await run('compareWithRepository', ['unit'])).messages, []);
    assert.deepEqual(compared(), ['Changed on Both Sides: both.txt', 'Changed in the Repository: gone.txt, there.txt', 'Changed in the Workspace: here.txt', 'Only in the Repository: new.txt', 'Only in the Workspace: local.txt']);

    // a click shows the difference, or the only version
    await runOn('openRepositoryFile', nodeOf('there.txt'));
    assert.deepEqual([await textOf(diffTab().original), diffTab().modified.toString()], ['2', uriOf('unit/there.txt').toString()]);
    await runOn('openRepositoryFile', nodeOf('gone.txt'));
    assert.equal(await textOf(diffTab().original), '');
    await runOn('openRepositoryFile', nodeOf('new.txt'));
    assert.deepEqual([vscode.window.activeTextEditor?.document.getText(), vscode.window.activeTextEditor?.document.uri.scheme], ['n', 'hanasql-repository']);
    await runOn('openRepositoryFile', nodeOf('local.txt'));
    assert.equal(vscode.window.activeTextEditor?.document.uri.toString(), uriOf('unit/local.txt').toString());

    // commands on several files of the view
    await runOn('activateInRepository', nodeOf('here.txt'), [], [nodeOf('here.txt'), nodeOf('local.txt')]);
    assert.deepEqual([server.active('unit/here.txt'), server.active('unit/local.txt')], ['mine', 'mine']);
    assert.deepEqual(compared(), ['Changed on Both Sides: both.txt', 'Changed in the Repository: gone.txt, there.txt', 'Only in the Repository: new.txt']);
    const chosen = await runOn('downloadRepositoryFiles', nodeOf('both.txt'), ['both.txt']);
    assert.deepEqual(chosen.picks, [['both.txt|$(warning) changed on both sides, your changes would be lost']]);
    assert.equal(await read('unit/both.txt'), '2');

    // a deletion is not selected at first
    const updated = await runOn('updateComparison', undefined, ['*']);
    assert.deepEqual(updated.picks, [['new.txt|new', 'gone.txt|$(trash) deleted in the repository, and would be deleted here', 'there.txt|changed in the repository']]);
    assert.deepEqual([await read('unit/there.txt'), await read('unit/sub/new.txt'), await exists('unit/gone.txt')], ['2', 'n', true]);
    assert.deepEqual(compared(), ['Changed in the Repository: gone.txt']);
    assert.deepEqual((await runOn('updateFromRepository', uriOf('unit'), ['gone.txt'])).messages, ['SAP HANA: gone.txt is deleted in the workspace.']);
    assert.equal(await exists('unit/gone.txt'), false);
    await runOn('refreshComparison');
    assert.deepEqual([compared(), sessionComparison().comparison?.total], [[], 6]);
    assert.match((await run('updateFromRepository', ['unit'])).messages[0], /has no updates/);

    // a version that is saved but not active stays in the view
    await put('unit/same.txt', 'mine');
    await runOn('refreshComparison');
    await runOn('saveToRepository', nodeOf('same.txt'));
    assert.deepEqual(compared(), ['Saved, Not Active: same.txt']);
    await runOn('refreshComparison');
    assert.deepEqual(compared(), ['Saved, Not Active: same.txt']);
    await runOn('closeComparison');
    assert.equal(sessionComparison().comparison, undefined);
  });
});

test('repository packages: a file that changes while the list is open is kept', async () => {
  await withServer({}, async (_server, other) => {
    await activate(other, { 'unit/a.txt': '1', 'unit/b.txt': '1' });
    await vscode.workspace.fs.createDirectory(uriOf('unit'));
    await run('downloadPackage', ['unit']);
    await activate(other, { 'unit/a.txt': '2', 'unit/b.txt': '2', 'unit/c.txt': '2' });
    const window = vscode.window as unknown as { showQuickPick: (items: { picked: boolean }[]) => unknown };
    const seen = await answering([], async () => {
      window.showQuickPick = async (items) => {
        await put('unit/a.txt', 'written meanwhile');
        await put('unit/c.txt', 'made meanwhile');
        return items;
      };
      await vscode.commands.executeCommand('hanasql.downloadPackage', uriOf('unit'));
    });
    assert.deepEqual([await read('unit/a.txt'), await read('unit/b.txt'), await read('unit/c.txt')], ['written meanwhile', '2', 'made meanwhile']);
    assert.match(seen.messages[0], /b\.txt is downloaded from XSC\..*a\.txt changed in the workspace in the meantime and was kept/);
    assert.match(seen.messages[0], /c\.txt changed in the workspace/);
  });
});

test('repository packages: a cancelled download keeps complete files only', async () => {
  await withServer({}, async (_server, other) => {
    await activate(other, Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`unit/f${i}.txt`, 'x'.repeat(1000)])));
    await vscode.workspace.fs.createDirectory(uriOf('unit'));
    const window = vscode.window as unknown as { withProgress: unknown };
    const { withProgress } = window;
    window.withProgress = async (options: { title: string }, task: (progress: unknown, token: vscode.CancellationToken) => Promise<unknown>) => {
      const source = new vscode.CancellationTokenSource();
      return task({ report: () => options.title.includes('Downloading') && source.cancel() }, source.token);
    };
    try {
      const { messages } = await run('downloadPackage', ['unit']);
      const [, done] = /the download was cancelled\. (\d+) of 120 files are in the workspace/.exec(messages[0]) ?? [];
      const files = await vscode.workspace.fs.readDirectory(uriOf('unit'));
      assert.equal(messages.length, 1);
      assert.ok(files.length > 0 && files.length === Number(done), `${files.length} files, and the message says ${done}`);
      for (const [name] of files) assert.equal((await read(`unit/${name}`)).length, 1000);
    } finally {
      window.withProgress = withProgress;
    }
  });
});

test('repository packages: a file is compared with one of its versions', async () => {
  await withServer({}, async (_server, other) => {
    await activate(other, { 'unit/a.txt': 'one', 'unit/pic.png': new Uint8Array([0, 1]) });
    await vscode.workspace.fs.createDirectory(uriOf('unit'));
    await run('downloadPackage', ['unit']);
    // one version: no question
    await run('compareWithRepository', ['unit/a.txt']);
    assert.equal(await textOf(diffTab().original), 'one');
    await activate(other, { 'unit/a.txt': 'two' });
    await put('unit/a.txt', 'mine');
    await run('saveToRepository', ['unit/a.txt'], ['Overwrite']);
    const { picks } = await run('compareWithRepository', ['unit/a.txt'], ['Version 1']);
    assert.deepEqual(picks[0].map((row) => row.replace(/ · \D.*/, '')), ['Your inactive version|', 'Active version|version 2', 'Version 1|version 1']);
    assert.equal(await textOf(diffTab().original), 'one');
    await run('compareWithRepository', ['unit/a.txt'], ['Your inactive version']);
    assert.equal(await textOf(diffTab().original), 'mine');
    assert.match((await run('compareWithRepository', ['unit/pic.png'])).messages[0], /pic\.png is not a text.*is the same as your file/);
    await put('unit/none.txt', 'x');
    assert.match((await run('compareWithRepository', ['unit/none.txt'])).messages[0], /unit\/none\.txt is not in the repository of XSC/);
  });
});

test('repository packages: the view reads a package when it is expanded, and tries a failed login only again when asked', async () => {
  await withServer({ packages: ['unit', 'unit.sub', 'unit.Alpha'] }, async (server, other) => {
    await activate(other, { 'unit/b.txt': 'b', 'unit/a.hdbrole': 'a', 'unit/sub/c.txt': 'c' });
    const entry = entryOf();
    const repository = other;
    let opened = 0;
    let answer: 'cancel' | 'fail' | 'work' = 'cancel';
    const changed = new vscode.EventEmitter<PickedConnection['connection']>();
    const access: Pick<RepositoryAccess, 'open' | 'use' | 'onDidChange'> = {
      onDidChange: changed.event,
      open: async () => {
        opened++;
        if (answer === 'fail') throw new Error('made up');
        return answer === 'cancel' ? undefined : { entry, connection: entry.connection, user: 'OTHER', repository, store: { get: () => undefined, set: () => undefined } };
      },
      use: (_target, body) => body(),
    };
    const tree = new RepositoryTree(access);
    const labels = async (node: ViewNode): Promise<string[]> => ((await node.children?.()) ?? []).map(({ item }) => String(item.label));
    try {
      assert.equal(tree.hasNodes({ ...entry, connection: { ...entry.connection, xsClassic: undefined } }), false);
      assert.equal(tree.hasNodes(entry), true);
      const [packages] = await tree.nodes(entry);
      assert.deepEqual([packages.item.label, packages.item.collapsibleState, opened], ['Packages', vscode.TreeItemCollapsibleState.Collapsed, 0]);
      assert.deepEqual([await labels(packages), await labels((await tree.nodes(entry))[0]), opened], [['Not connected'], ['Not connected'], 1]);
      answer = 'fail';
      tree.refresh(entry.connection);
      assert.deepEqual([await labels(packages), await labels(packages), opened], [['made up'], ['made up'], 2]);
      answer = 'work';
      const [retry] = await packages.children!();
      assert.equal(retry.item.command?.command, 'hanasql.refreshRepository');
      tree.refresh(entry.connection);
      const [unit] = await packages.children!();
      assert.ok(unit instanceof PackageNode);
      assert.deepEqual([unit.name, unit.item.contextValue], ['unit', 'repositoryPackage']);
      assert.deepEqual(await labels(unit), ['Alpha', 'sub', 'a.hdbrole', 'b.txt']);
      const requests = server.log.length;
      await labels(unit);
      assert.equal(server.log.length, requests, 'a package is read once');
      changed.fire(entry.connection);
      await labels(unit);
      assert.equal(server.log.length, requests + 1);
      for (const { item } of await unit.children()) assert.ok(item.accessibilityInformation?.label && item.id);

      // the commands take the package and the connection of a node
      await runOn('compareWithRepository', unit);
      assert.deepEqual(compared(), ['Only in the Repository: c.txt, a.hdbrole, b.txt']);
      const file = (await unit.children()).find(({ item }) => item.label === 'b.txt');
      await runOn('openRepositoryFile', file);
      assert.equal(vscode.window.activeTextEditor?.document.getText(), 'b');
      assert.deepEqual((await runOn('downloadRepositoryFiles', file)).messages, ['SAP HANA: b.txt is downloaded from XSC.']);
      assert.equal(await read('unit/b.txt'), 'b');
      await put('unit/b.txt', 'mine');
      await runOn('compareWithRepository', file);
      assert.equal(await textOf(diffTab().original), 'b');
      await runOn('downloadRepositoryFiles', file, ['b.txt']);
      assert.equal(await read('unit/b.txt'), 'b');
      await runOn('closeComparison');
    } finally {
      tree.dispose();
      changed.dispose();
    }
  });
});

test('repository packages: the folder where they start is asked for when nothing says it', async () => {
  await withServer({ packages: ['unit', 'unit.sub'] }, async (_server, other) => {
    await activate(other, { 'unit/a.txt': 'a' });
    await vscode.workspace.fs.createDirectory(uriOf('unit'));
    // the folder of the packages, and the one above it, stand for all packages with a folder
    for (const folder of [uriOf(''), root]) {
      const { messages } = await answering([], () => vscode.commands.executeCommand('hanasql.compareWithRepository', folder));
      assert.deepEqual(messages, []);
      assert.deepEqual(sessionComparison().comparison?.names, ['unit']);
    }
    await runOn('closeComparison');
    const finder = new PackageFinder(() => undefined);
    await settings().update('repositoryRoot', undefined, vscode.ConfigurationTarget.WorkspaceFolder);
    let place: Awaited<ReturnType<typeof finder.start>>;
    const { picks } = await answering([FOLDER], async () => (place = await finder.start('unit')));
    assert.ok(picks[0].includes(`${FOLDER}|the package unit is the folder ${FOLDER}/unit`));
    assert.deepEqual([place?.start, settings().get('repositoryRoot')], [[FOLDER], FOLDER]);

    await settings().update('repositoryRoot', undefined, vscode.ConfigurationTarget.WorkspaceFolder);
    let placed: Awaited<ReturnType<typeof finder.placeFolder>>;
    await answering(['the packages start here'], async () => (placed = await finder.placeFolder(uriOf(''))));
    assert.deepEqual([placed?.name, placed?.place.start], ['', [FOLDER]]);
    assert.deepEqual((await finder.placeFolder(uriOf('unit/sub')))?.name, 'unit.sub');
    await assert.rejects(finder.placeFolder(vscode.Uri.joinPath(root, 'src')), /outside of the folder where the packages start/);
  });
});

/** Nodes as the view has them, for the connection of the case. */
const packageNode = (name: string, entry = entryOf()): PackageNode => new PackageNode(entry, name, async () => []);
const fileNode = (folder: string, name: string, deleted = false): RepositoryFileNode => new RepositoryFileNode(entryOf(), { package: folder, name }, { active: !deleted, deleted });

test('repository packages: selected packages and files are one download', async () => {
  await withServer({ packages: ['unit', 'unit.one', 'unit.one.low', 'unit.two', 'unit.three'] }, async (server, other) => {
    await activate(other, { 'unit/a.txt': 'a', 'unit/b.txt': 'b', 'unit/one/c.txt': 'c', 'unit/one/low/d.txt': 'd', 'unit/two/e.txt': 'e', 'unit/three/f.txt': 'f' });
    await put('unit/one/c.txt', 'mine');
    await put('unit/two/e.txt', 'mine');
    const nodes = [packageNode('unit.one.low'), packageNode('unit.one'), packageNode('unit.two'), fileNode('unit', 'a.txt'), fileNode('unit.one', 'c.txt'), fileNode('unit', 'gone.txt', true), packageNode('')];
    const requests = server.log.length;
    const first = await runOn('downloadRepositoryFiles', nodes[0], ['e.txt'], nodes);
    assert.deepEqual(first.picks, [['c.txt|$(warning) changed on both sides, your changes would be lost, not known which one is newer', 'e.txt|$(warning) changed on both sides, your changes would be lost, not known which one is newer']]);
    assert.deepEqual(first.messages, ['SAP HANA: 3 files are downloaded from XSC.']);
    assert.deepEqual([await read('unit/a.txt'), await read('unit/one/c.txt'), await read('unit/one/low/d.txt'), await read('unit/two/e.txt')], ['a', 'mine', 'd', 'e']);
    assert.deepEqual([await exists('unit/b.txt'), await exists('unit/three')], [false, false]);
    assert.equal(server.log.slice(requests).filter((line) => line.includes('depth=')).length, 3, 'a list for each of the two packages, and one for the file');

    // the arrow at a package of the selection means the selection too; a missing package does not stop the others
    const second = await runOn('downloadPackage', packageNode('unit.three'), [], [packageNode('unit.three'), packageNode('unit.none')]);
    assert.deepEqual(second.messages, ['SAP HANA: f.txt is downloaded from XSC. unit.none is not in the repository of XSC, or you may not read it.']);
    assert.match((await runOn('downloadPackage', packageNode('unit.three'))).messages[0], /nothing to download for unit\.three/);
    assert.match((await runOn('downloadPackage', packageNode('unit.none'))).messages[0], /unit\.none is not in the repository/);
    assert.match((await runOn('downloadRepositoryFiles', fileNode('unit', 'none.txt'))).messages[0], /unit\/none\.txt is not in the repository of XSC any more/);

    // two connections would share the folders
    const { connection, ...entry } = entryOf();
    const elsewhere = packageNode('unit.two', { ...entry, connection: { ...connection, host: 'elsewhere' } });
    assert.match((await runOn('downloadPackage', nodes[1], [], [nodes[1], elsewhere])).messages[0], /several connections/);
    // the other commands work on the node that was clicked
    await runOn('compareWithRepository', nodes[1], [], [nodes[1], nodes[2]]);
    assert.deepEqual(sessionComparison().comparison?.names, ['unit.one']);
    await runOn('closeComparison');
  });
});

test('repository packages: all packages are downloaded from a list without the content of SAP', async () => {
  const packages = ['unit', 'unit.sub', 'other', 'sap', 'sap.hana', 'sap.hana.mine', 'hidden'];
  await withServer({ packages, rights: { TESTER: ['unit', 'other', 'sap.hana.mine'], OTHER: ['unit', 'other', 'sap', 'hidden'] } }, async (_server, other) => {
    await activate(other, { 'unit/sub/a.txt': 'a', 'other/b.txt': 'b', 'sap/hana/c.txt': 'c', 'sap/hana/mine/d.txt': 'd', 'hidden/e.txt': 'e' });
    await vscode.workspace.fs.createDirectory(uriOf(''));
    const left = await runOn('downloadPackages', packageNode(''), [undefined]);
    assert.deepEqual([left.picks, left.messages], [[['other|', 'sap|the content that SAP delivers', 'unit|']], []]);
    // without a node, the connection of the files counts
    assert.deepEqual((await runOn('downloadPackages', undefined, ['*'])).messages, ['SAP HANA: 2 files are downloaded from XSC.']);
    assert.deepEqual([await read('unit/sub/a.txt'), await read('other/b.txt'), await exists('sap')], ['a', 'b', false]);
    const { messages } = await runOn('downloadPackage', packageNode(''), ['sap']);
    assert.deepEqual(messages, ['SAP HANA: d.txt is downloaded from XSC. You may not read sap, sap.hana: only packages below them are included.']);
    assert.deepEqual([await read('sap/hana/mine/d.txt'), await exists('sap/hana/c.txt')], ['d', false]);
  });
});

test('repository packages: a cancelled download of several packages keeps complete files only', async () => {
  await withServer({ packages: ['unit', 'unit.one', 'unit.two'] }, async (_server, other) => {
    // more requests than run at a time, so that some have not started when the user cancels
    for (const sub of ['one', 'two']) await activate(other, Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`unit/${sub}/f${i}.txt`, 'x'.repeat(1000)])));
    await vscode.workspace.fs.createDirectory(uriOf('unit'));
    const window = vscode.window as unknown as { withProgress: unknown };
    const { withProgress } = window;
    let progresses = 0;
    window.withProgress = async (options: { title: string }, task: (progress: unknown, token: vscode.CancellationToken) => Promise<unknown>) => {
      const source = new vscode.CancellationTokenSource();
      if (options.title.includes('Downloading')) progresses++;
      return task({ report: () => options.title.includes('Downloading') && source.cancel() }, source.token);
    };
    try {
      const nodes = [packageNode('unit.one'), packageNode('unit.two')];
      const { messages } = await runOn('downloadPackage', nodes[0], [], nodes);
      const [, done] = /the download was cancelled\. (\d+) of 400 files are in the workspace/.exec(messages[0]) ?? [];
      const files = await vscode.workspace.findFiles(new vscode.RelativePattern(uriOf('unit'), '**/*.txt'));
      assert.deepEqual([messages.length, progresses], [1, 1]);
      assert.ok(files.length > 0 && files.length < 400 && files.length === Number(done), `${files.length} files, and the message says ${done}`);
      for (const uri of files) assert.equal((await vscode.workspace.fs.readFile(uri)).length, 1000);
    } finally {
      window.withProgress = withProgress;
    }
  });
});

const activeFile = (): string | undefined => vscode.window.activeTextEditor?.document.uri.toString();

test('repository packages: a file is edited in the workspace, and a local file is never written', async () => {
  await withServer({}, async (_server, other) => {
    await activate(other, { 'unit/a.txt': 'one\n', 'unit/b.txt': 'b\n', 'unit/own.txt': 'active\n' });
    await vscode.workspace.fs.createDirectory(uriOf('unit'));
    const node = fileNode('unit', 'a.txt');
    const local = uriOf('unit/a.txt').toString();

    // selecting it still writes nothing; the title of the read-only editor has the command too
    await runOn('openRepositoryFile', node);
    const shown = vscode.window.activeTextEditor!.document.uri;
    assert.deepEqual([shown.scheme, await exists('unit/a.txt')], ['hanasql-repository', false]);
    assert.deepEqual((await runOn('editRepositoryFile', shown)).messages, ['SAP HANA: a.txt is downloaded from XSC.']);
    assert.deepEqual([activeFile(), await read('unit/a.txt')], [local, 'one\n']);
    const readOnly = (): string[] => vscode.window.tabGroups.all.flatMap(({ tabs }) => tabs).flatMap(({ input }) => (input instanceof vscode.TabInputText && input.uri.scheme === 'hanasql-repository' ? [input.uri.path] : []));
    assert.deepEqual(readOnly(), [], 'the preview gives way to the file');
    await runOn('openRepositoryFile', node);
    await vscode.commands.executeCommand('workbench.action.keepEditor');
    await runOn('editRepositoryFile');
    assert.deepEqual([activeFile(), readOnly()], [local, ['/unit/a.txt']], 'a tab that the user keeps stays');
    // as from the Command Palette
    await runOn('openRepositoryFile', fileNode('unit', 'b.txt'));
    await runOn('editRepositoryFile');
    assert.deepEqual([activeFile(), await read('unit/b.txt')], [uriOf('unit/b.txt').toString(), 'b\n']);
    assert.match((await runOn('editRepositoryFile')).messages[0], /open the file under Packages/);

    // the same as in the repository: no message
    assert.deepEqual((await runOn('editRepositoryFile', node)).messages, []);
    assert.equal(activeFile(), local);

    // changes of the user alone
    await put('unit/a.txt', 'mine\n');
    const mine = await runOn('editRepositoryFile', node, ['Compare']);
    assert.deepEqual(mine.messages, ['SAP HANA: a.txt has changes that are not in the repository of XSC.']);
    assert.deepEqual([await textOf(diffTab().original), diffTab().modified.toString(), await read('unit/a.txt')], ['one\n', local, 'mine\n']);

    // another version in the repository, and changes that are not saved
    await activate(other, { 'unit/a.txt': 'two\n' });
    const document = await vscode.workspace.openTextDocument(uriOf('unit/a.txt'));
    // VS Code would drop an edit that comes before the new text of the file
    await eventually(() => assert.equal(document.getText(), 'mine\n'));
    const change = new vscode.WorkspaceEdit();
    change.insert(document.uri, new vscode.Position(0, 0), 'not saved ');
    await vscode.workspace.applyEdit(change);
    assert.equal(document.isDirty, true);
    const both = await runOn('editRepositoryFile', node, [undefined]);
    assert.deepEqual(both.messages, ['SAP HANA: The repository of XSC has a newer version of a.txt. It was activated by OTHER. Your file was opened as it is.']);
    assert.deepEqual([activeFile(), document.isDirty, document.getText().trim(), await read('unit/a.txt')], [local, true, 'not saved mine', 'mine\n']);
    await vscode.window.showTextDocument(document);
    await vscode.commands.executeCommand('workbench.action.files.revert');

    // the version of the user that is not active
    await put('unit/own.txt', 'inactive\n');
    await run('saveToRepository', ['unit/own.txt'], ['Overwrite']);
    const own = fileNode('unit', 'own.txt');
    assert.deepEqual((await runOn('editRepositoryFile', own)).messages, []);
    await vscode.workspace.fs.delete(uriOf('unit/own.txt'));
    assert.deepEqual((await runOn('editRepositoryFile', own)).messages, ['SAP HANA: own.txt is downloaded from XSC.']);
    assert.equal(await read('unit/own.txt'), 'inactive\n');
    await put('unit/own.txt', 'later\n');
    await runOn('editRepositoryFile', own, ['Compare']);
    assert.equal(await textOf(diffTab().original), 'inactive\n');

    // gone in the meantime: with a local file, without one, and one that was never there
    await other.delete({ package: 'unit', name: 'b.txt' }, { activate: true });
    assert.deepEqual((await runOn('editRepositoryFile', fileNode('unit', 'b.txt'))).messages, ['SAP HANA: b.txt was deleted in the repository of XSC.']);
    assert.deepEqual([activeFile(), await read('unit/b.txt')], [uriOf('unit/b.txt').toString(), 'b\n']);
    await put('unit/local.txt', 'x');
    assert.match((await runOn('editRepositoryFile', fileNode('unit', 'local.txt'))).messages[0], /unit\/local\.txt is not in the repository of XSC any more/);
    assert.match((await runOn('editRepositoryFile', fileNode('unit', 'none.txt'))).messages[0], /unit\/none\.txt is not in the repository of XSC any more/);
    // a name that leads out of the package
    assert.match((await runOn('editRepositoryFile', fileNode('unit', '../out.txt'))).messages[0], /cannot be on this computer/);
  });
});

test('repository packages: a local file is opened to be edited also when the login fails', async () => {
  await withServer({}, async (server) => {
    await put('unit/a.txt', 'mine\n');
    await server.close();
    const { messages } = await runOn('editRepositoryFile', fileNode('unit', 'a.txt'));
    assert.deepEqual([messages.length, activeFile(), await read('unit/a.txt')], [1, uriOf('unit/a.txt').toString(), 'mine\n']);
  });
});

test('repository packages: without an open folder, the download goes on in the folder that the user chooses', async () => {
  await withServer({ packages: ['unit', 'unit.sub'] }, async (_server, other) => {
    await activate(other, { 'unit/a.txt': 'a', 'unit/sub/b.txt': 'b' });
    await vscode.workspace.fs.createDirectory(uriOf('unit'));
    const stored = new Map<string, unknown>();
    const storage = { get: (key: string): unknown => stored.get(key), update: async (key: string, value: unknown): Promise<void> => void (value === undefined ? stored.delete(key) : stored.set(key, JSON.parse(JSON.stringify(value)))) } as unknown as vscode.Memento;
    const entry = entryOf();
    const access = {
      connections: { entries: () => [entry], onDidChange: () => new vscode.Disposable(() => undefined), xsClassicFor: async () => entry },
      report: RepositoryAccess.prototype.report,
      locked: (body: () => Promise<unknown>) => body(),
      open: async () => ({ entry, connection: entry.connection, user: 'OTHER', repository: other, store: { get: () => undefined, set: () => undefined } }),
      use: (_target: unknown, body: () => Promise<unknown>) => body(),
      saveDocuments: async () => undefined,
    } as unknown as RepositoryAccess;
    /** The commands as a start of the extension registers them. */
    const start = (): Map<string, (...args: unknown[]) => Promise<void>> => {
      const handlers = new Map<string, (...args: unknown[]) => Promise<void>>();
      const { registerCommand } = vscode.commands;
      const commands = vscode.commands as { registerCommand: unknown };
      commands.registerCommand = (name: string, run: (...args: unknown[]) => Promise<void>) => (handlers.set(name, run), new vscode.Disposable(() => undefined));
      try {
        new PackageCommands(access, new PackageFinder(() => undefined), undefined as never, undefined as never, sessionComparison(), new PendingDownload(storage), () => undefined);
      } finally {
        commands.registerCommand = registerCommand;
      }
      return handlers;
    };
    const opened: string[] = [];
    let folders: readonly vscode.WorkspaceFolder[] | undefined = [];
    const own = Object.getOwnPropertyDescriptor(vscode.workspace, 'workspaceFolders')!;
    const window = vscode.window as unknown as { showOpenDialog: unknown };
    const commands = vscode.commands as unknown as { executeCommand: unknown };
    const { showOpenDialog } = window;
    const { executeCommand } = commands;
    let chosen: vscode.Uri[] | undefined;
    window.showOpenDialog = async () => chosen;
    commands.executeCommand = async (name: string, ...args: unknown[]) => (name === 'vscode.openFolder' ? void opened.push(String(args[0])) : (executeCommand as (...all: unknown[]) => unknown)(name, ...args));
    Object.defineProperty(vscode.workspace, 'workspaceFolders', { configurable: true, get: () => folders });
    try {
      const handlers = start();
      const download = (answers: Answer[], ...args: unknown[]): Promise<Prompts> => answering(answers, () => handlers.get('hanasql.downloadPackage')!(...args));
      // nothing is kept when the user leaves a dialog
      const left = await download([undefined], packageNode('unit'));
      assert.match(left.messages[0], /needs an open folder/);
      assert.match(left.details[0], /trust it.*open the SAP HANA view/i);
      await download(['Choose Folder…'], packageNode('unit'));
      assert.deepEqual([stored.size, opened], [0, []]);

      chosen = [root];
      const nodes = [packageNode('unit.sub'), fileNode('unit', 'a.txt')];
      assert.deepEqual((await download(['Choose Folder…'], nodes[0], nodes)).messages.length, 1);
      assert.deepEqual([stored.size, opened], [1, [root.toString()]]);
      assert.doesNotMatch(JSON.stringify([...stored]), /secret/);
      // a start in another folder leaves it, and the one in its folder continues once
      await answering([], start);
      assert.equal(stored.size, 1);
      folders = own.get ? (own.get.call(vscode.workspace) as readonly vscode.WorkspaceFolder[]) : (own.value as readonly vscode.WorkspaceFolder[]);
      const window = vscode.window as unknown as { showInformationMessage: unknown };
      await answering([], async (seen) => {
        const { showInformationMessage } = window;
        const ended = new Promise<void>((resolve) => {
          window.showInformationMessage = (...args: unknown[]) => ((showInformationMessage as (...all: unknown[]) => unknown)(...args), resolve());
        });
        start();
        await ended;
        assert.deepEqual(seen.messages, ['SAP HANA: 2 files are downloaded from XSC.']);
      });
      assert.deepEqual([stored.size, await read('unit/a.txt'), await read('unit/sub/b.txt')], [0, 'a', 'b']);

      // a file to be edited: the one that is there already is only opened
      folders = [];
      const edited = handlers.get('hanasql.editRepositoryFile')!;
      await activate(other, { 'unit/c.txt': 'c' });
      await put('unit/a.txt', 'mine');
      for (const [name, text, message] of [['c.txt', 'c', /c\.txt is downloaded from XSC/], ['a.txt', 'mine', /another version of a\.txt.*Your file was opened as it is/]] as const) {
        folders = [];
        await answering(['Choose Folder…'], () => edited(fileNode('unit', name)));
        folders = own.get ? (own.get.call(vscode.workspace) as readonly vscode.WorkspaceFolder[]) : (own.value as readonly vscode.WorkspaceFolder[]);
        await answering(name === 'a.txt' ? [undefined] : [], async (seen) => {
          start();
          await eventually(() => {
            assert.match(seen.messages.join(), message);
            assert.equal(activeFile(), uriOf(`unit/${name}`).toString());
          });
        });
        assert.deepEqual([stored.size, await read(`unit/${name}`)], [0, text]);
      }
      opened.length = 1;

      // the name that was typed, all packages, a connection that is gone, and a download that is too old
      folders = [];
      await download(['unit', 'Choose Folder…'], undefined);
      assert.deepEqual((stored.get('hanasql.pendingDownload') as { names: string[] }).names, ['unit']);
      await answering(['unit', 'Choose Folder…'], () => handlers.get('hanasql.downloadPackages')!());
      assert.equal(opened.length, 3);
      folders = own.get ? (own.get.call(vscode.workspace) as readonly vscode.WorkspaceFolder[]) : (own.value as readonly vscode.WorkspaceFolder[]);
      const pending = new PendingDownload(storage);
      const kept = stored.get('hanasql.pendingDownload') as object;
      await assert.rejects(pending.take([]), /the connection XSC is not in the settings/);
      assert.equal(stored.size, 0);
      stored.set('hanasql.pendingDownload', { ...kept, until: Date.now() - 1 });
      assert.deepEqual([await pending.take([entry]), stored.size], [undefined, 0]);
    } finally {
      Object.defineProperty(vscode.workspace, 'workspaceFolders', own);
      window.showOpenDialog = showOpenDialog;
      commands.executeCommand = executeCommand;
    }
  });
});
