/**
 * The view with the connections (docs/specs/connectivity/connections.md §6) in a running extension host: its nodes, their
 * commands, and that it opens no session. The case with nodes of another feature has a provider of its own, because
 * nothing gives the one of the extension.
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { readConnections } from '../../src/connectivity/connection-settings';
import { ConnectionNode, ConnectionView, type ConnectionSource, type ViewNode } from '../../src/connectivity/vscode-connection-view';
import type { Connections } from '../../src/connectivity/vscode-connections';
import { withDriver, type Logins } from './driver';
import { eventually, test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';

const DEV = { name: 'DEV', host: 'dev.test', port: 30015, user: 'TESTER', role: 'development' };
const PRD = { ...DEV, name: 'PRD', host: 'prd.test', role: 'productive' };
const PASSWORD = 'Correct-Horse-8';

const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql');
const setUser = (list: unknown): Thenable<void> => settings().update('connections', list, vscode.ConfigurationTarget.Global);
const setWorkspace = (list: unknown): Thenable<void> => settings().update('connections', list, vscode.ConfigurationTarget.Workspace);
const entries = (): ReturnType<typeof readConnections> => {
  const inspected = settings().inspect<unknown>('connections');
  return readConnections({ user: inspected?.globalValue, workspace: inspected?.workspaceValue }, true);
};

/** A view over the settings, and how often it asked VS Code to read it again. */
function viewOf(): { view: ConnectionView; changes: () => number; change: () => void; dispose: () => void } {
  const changed = new vscode.EventEmitter<void>();
  const connections: Pick<Connections, 'entries' | 'onDidChange'> = { entries, onDidChange: changed.event };
  const view = new ConnectionView(connections);
  let changes = 0;
  const listener = view.onDidChangeTreeData(() => changes++);
  return { view, changes: () => changes, change: () => changed.fire(), dispose: () => [listener, view, changed].forEach((d) => d.dispose()) };
}

/** The labels of all nodes, those below another one in brackets. */
async function labels(view: ConnectionView, node?: ViewNode): Promise<string> {
  const nodes = await view.getChildren(node);
  return (await Promise.all(nodes.map(async (n) => {
    const below = n.children ? `[${await labels(view, n)}]` : '';
    return `${String(n.item.label)}${below}`;
  }))).join(' ');
}

const nodeOf = (name: string): ConnectionNode => new ConnectionNode(entries().find(({ label }) => label === name)!);
const run = (command: string, node: ConnectionNode, answers: Answer[] = []): Promise<Prompts & Logins> =>
  withDriver(() => answering(answers, () => vscode.commands.executeCommand(`hanasql.${command}`, node)));

test('connections view: it follows the settings, keeps their order and tells the places apart', async () => {
  const { view, dispose } = viewOf();
  try {
    assert.deepEqual(await view.getChildren(), []);
    await setUser([PRD, DEV, { name: 'BAD' }]);
    assert.equal(await labels(view), 'PRD DEV BAD');
    await setWorkspace([{ ...DEV, host: 'team.test' }]);
    assert.equal(await labels(view), 'Workspace Settings[DEV] User Settings[PRD BAD]');
    const [prd, bad] = await view.getChildren((await view.getChildren())[1]);
    assert.deepEqual([prd.item.contextValue, prd.item.collapsibleState], ['connection', vscode.TreeItemCollapsibleState.None]);
    // Enter or a click on an entry with a problem leads to the settings
    assert.deepEqual([bad.item.contextValue, bad.item.command?.command], ['invalidConnection', 'hanasql.editConnection']);
    for (const { item } of [prd, bad]) assert.ok(item.accessibilityInformation?.label);
  } finally {
    dispose();
    await setWorkspace(undefined);
    await setUser(undefined);
  }
});

test('connections view: the commands take the connection of a node without asking for it', async () => {
  await setUser([PRD, DEV]);
  const file = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, 'view.sql');
  await vscode.workspace.fs.writeFile(file, Buffer.from('-- a file of this case\n'));
  try {
    const tested = await run('testConnection', nodeOf('DEV'), [PASSWORD]);
    assert.deepEqual([tested.logins, tested.picks], [[`TESTER:${PASSWORD}@dev.test:30015`], []]);

    await run('copyConnectionAddress', nodeOf('PRD'));
    assert.equal(await vscode.env.clipboard.readText(), 'prd.test:30015');

    await vscode.window.showTextDocument(file);
    await run('useConnection', nodeOf('PRD'));
    const list = await answering([undefined], () => vscode.commands.executeCommand('hanasql.selectConnection'));
    assert.ok(list.picks[0].some((row) => row.includes('No Connection')), 'the file has a choice now');

    await run('editConnection', nodeOf('PRD'), ['Name', 'PRD2', 'Save']);
    assert.deepEqual(entries().map(({ label }) => label), ['PRD2', 'DEV']);
    for (const name of ['PRD2', 'DEV']) await run('removeConnection', nodeOf(name), ['Remove']);
    assert.deepEqual(entries(), []);
  } finally {
    await setUser(undefined);
    // this closes its document as well: the tests of the workspace index start without one
    const edit = new vscode.WorkspaceEdit();
    edit.deleteFile(file);
    await vscode.workspace.applyEdit(edit);
  }
});

test('connections view: showing it opens no session', async () => {
  await setUser([DEV, { ...PRD, xsClassic: {} }]);
  try {
    const seen = await withDriver(() =>
      answering([], async () => {
        await vscode.commands.executeCommand('hanasql.connections.focus');
        await setUser([PRD, DEV]);
        // time for VS Code to read the nodes
        await new Promise((resolve) => setTimeout(resolve, 500));
      }),
    );
    assert.deepEqual([seen.logins, seen.prompts, seen.messages], [[], [], []]);
  } finally {
    await vscode.commands.executeCommand('workbench.view.explorer');
    await setUser(undefined);
  }
});

test('connections view: a feature adds nodes below a connection, which are read when the user expands it', async () => {
  const { view, changes, change, dispose } = viewOf();
  const changed = new vscode.EventEmitter<void>();
  let read = 0;
  const source: ConnectionSource = {
    hasNodes: ({ connection }) => connection.role === 'development',
    nodes: async ({ connection }) => {
      read++;
      return [{ item: new vscode.TreeItem(`package of ${connection.name}`) }];
    },
    onDidChange: changed.event,
  };
  await setUser([DEV, PRD]);
  // takes the view from the extension until the window closes, so this is the last case of the file
  const tree = vscode.window.createTreeView('hanasql.connections', { treeDataProvider: view });
  try {
    const added = view.add(source);
    await vscode.commands.executeCommand('hanasql.connections.focus');
    await eventually(() => assert.ok(tree.visible));
    const [dev, prd] = await view.getChildren();
    assert.deepEqual([dev, prd].map(({ item }) => item.collapsibleState), [vscode.TreeItemCollapsibleState.Collapsed, vscode.TreeItemCollapsibleState.None]);
    assert.equal(read, 0, 'showing the view reads no nodes');
    assert.equal(await labels(view), 'DEV[package of DEV] PRD');
    assert.equal(read, 1);

    const before = changes();
    changed.fire();
    change();
    assert.equal(changes(), before + 2);
    added.dispose();
    assert.equal(await labels(view), 'DEV PRD');
    changed.fire();
    assert.equal(changes(), before + 3);
  } finally {
    tree.dispose();
    changed.dispose();
    dispose();
    await vscode.commands.executeCommand('workbench.view.explorer');
    await setUser(undefined);
  }
});
