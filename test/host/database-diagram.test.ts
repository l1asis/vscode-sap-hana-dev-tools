/**
 * The database diagram in a running extension host (docs/specs/diagnostics/database-diagram.md §1, §9): the commands
 * read the workspace schema index of the fixture workspace and return the diagram they show. The cases create their
 * files and delete them at the end: the other host tests list the objects of the workspace.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import * as vscode from 'vscode';
import type { Diagram } from '../../src/diagram/database-diagram';
// the module the extension runs: the test hands its panel the messages of a click, and hears what its views send
import { onDiagramMessage, panelMessage } from '../../src/diagram/vscode-diagram';
import type { ToWebview } from '../../src/diagram/protocol';
import { sessionSchemaIndex } from '../../src/sql/providers';
import { eventually, remove, test } from './harness';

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

/** Tables of their own for the show and open case: it deletes them, which closes their documents at once. */
const PARTS = 'db/preview/PARTS.hdbtable';
const PART_STOCK = 'db/preview/PART_STOCK.hdbtable';
const PART_STOCK_TEXT = `COLUMN TABLE PART_STOCK (
  PART_ID INTEGER NOT NULL REFERENCES PARTS (PART_ID),
  QUANTITY INTEGER
)
`;

test('database diagram: a click shows the source in a preview editor and keeps the focus, a double-click opens it', async () => {
  fs.mkdirSync(path.dirname(fileUri(PARTS).fsPath), { recursive: true });
  fs.writeFileSync(fileUri(PARTS).fsPath, 'COLUMN TABLE PARTS (PART_ID INTEGER PRIMARY KEY, LABEL NVARCHAR(40))\n');
  fs.writeFileSync(fileUri(PART_STOCK).fsPath, PART_STOCK_TEXT);
  // the watcher is the index's to test: the index is built again
  await vscode.commands.executeCommand('hanasql.rebuildWorkspaceIndex');
  const partsUri = fileUri(PARTS).toString();
  const stockUri = fileUri(PART_STOCK).toString();
  const tabOf = (uri: string): vscode.Tab | undefined =>
    vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => t.input instanceof vscode.TabInputText && t.input.uri.toString() === uri);
  const panelActive = (): boolean => {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    return input instanceof vscode.TabInputWebview && input.viewType.endsWith('hanasql.databaseDiagram');
  };
  // a function: an assertion on the property would narrow it for the rest of the case
  const active = (): vscode.TextEditor | undefined => vscode.window.activeTextEditor;
  const editorOf = (uri: string): vscode.TextEditor | undefined => vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri);
  try {
    const d = await eventually(async () => {
      const result = await openDiagram(fileUri('db/preview'));
      assert.deepEqual(shown(result), ['PARTS', 'PART_STOCK']);
      return result;
    });
    const stock = d?.nodes.find((n) => n.fullName === 'PART_STOCK');
    const edge = d?.edges[0];
    assert.ok(stock && edge);
    // the tabs reach the extension host after the panel
    await eventually(() => assert.ok(panelActive(), 'the panel is active'));

    // a click on a column row: a preview editor beside the panel, at the column; the panel keeps the focus
    assert.ok(await panelMessage({ type: 'open', id: stock.id, column: 'QUANTITY', preview: true }), 'the panel takes the message');
    assert.equal(active(), undefined, 'no editor takes the focus');
    const shownEditor = editorOf(stockUri);
    assert.equal(shownEditor && shownEditor.document.getText(shownEditor.selection), 'QUANTITY');
    assert.notEqual(shownEditor?.viewColumn, vscode.ViewColumn.One);
    await eventually(() => assert.equal(tabOf(stockUri)?.isPreview, true));
    assert.ok(panelActive(), 'the panel keeps the focus');

    // a click on the line: its declaration, in the same preview editor
    await panelMessage({ type: 'openEdge', id: edge.id, preview: true });
    const declaration = editorOf(stockUri);
    assert.equal(declaration && declaration.document.offsetAt(declaration.selection.start), edge.start);
    assert.equal(active(), undefined);

    // a double-click on the header, or Enter: a kept editor at the name, which takes the focus
    await panelMessage({ type: 'open', id: stock.id, preview: false });
    const opened = active();
    assert.equal(opened?.document.uri.toString(), stockUri);
    assert.equal(opened && opened.document.getText(opened.selection), 'PART_STOCK');
    await eventually(() => assert.equal(tabOf(stockUri)?.isPreview, false));
    await eventually(() => assert.ok(!panelActive(), 'the editor is active'));
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    // a document the extension opened stays open for minutes after its editor closes, unless its file is deleted
    // through VS Code; the index test that follows checks that no file of the workspace is open
    const edit = new vscode.WorkspaceEdit();
    for (const file of [PARTS, PART_STOCK]) edit.deleteFile(fileUri(file), { ignoreIfNotExists: true });
    await vscode.workspace.applyEdit(edit);
    remove(path.dirname(fileUri(PARTS).fsPath), { force: true });
    await eventually(() => assert.ok(!vscode.workspace.textDocuments.some((doc) => [partsUri, stockUri].includes(doc.uri.toString())), 'the tables are closed'));
    await eventually(async () => assert.deepEqual(shown(await openDiagram()), ['CUSTOMERS', 'INVOICES', 'OPEN_ORDERS', 'ORDERS', 'YEARLY_ORDERS']));
  }
});

test('database diagram: Export writes SVG, Mermaid or Markdown by the type of the chosen file', async () => {
  await openDiagram();
  const folder = fileUri('exports');
  fs.mkdirSync(folder.fsPath, { recursive: true });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>';
  const exported = async (name: string): Promise<string> => {
    // the file stands in for the save dialog
    assert.ok(await panelMessage({ type: 'export', svg, width: 10, height: 10 }, vscode.Uri.joinPath(folder, name)), 'the panel takes the message');
    return fs.readFileSync(path.join(folder.fsPath, name), 'utf8');
  };
  try {
    assert.equal(await exported('diagram.svg'), svg);
    const mermaid = await exported('diagram.mmd');
    assert.match(mermaid, /^erDiagram\n/);
    for (const name of ['CUSTOMERS', 'INVOICES', 'OPEN_ORDERS', 'ORDERS', 'YEARLY_ORDERS']) assert.match(mermaid, new RegExp(`^ {4}${name}\\b`, 'm'));
    assert.equal(await exported('diagram.md'), `\`\`\`mermaid\n${mermaid}\`\`\`\n`);
    assert.equal(await exported('ORDERS.MMD'), mermaid);
    // a name without an extension gets the SVG and `.svg`
    await panelMessage({ type: 'export', svg, width: 10, height: 10 }, vscode.Uri.joinPath(folder, 'picture'));
    assert.equal(fs.readFileSync(path.join(folder.fsPath, 'picture.svg'), 'utf8'), svg);
    assert.ok(!fs.existsSync(path.join(folder.fsPath, 'picture')));
  } finally {
    remove(folder.fsPath, { force: true });
  }
});

/** The width, height and first pixel of a PNG file, read from its header and its first row. */
function readPng(bytes: Uint8Array): { width: number; height: number; first: string } {
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'the PNG signature');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = (at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4));
  assert.equal(type(12), 'IHDR');
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  assert.equal(bytes[24], 8, '8 bits a channel');
  assert.ok(bytes[25] === 2 || bytes[25] === 6, `color type ${bytes[25]}: RGB or RGBA`);
  const data: Uint8Array[] = [];
  for (let at = 8; at < bytes.length; ) {
    const length = view.getUint32(at);
    if (type(at + 4) === 'IDAT') data.push(bytes.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const compressed = new Uint8Array(data.reduce((n, d) => n + d.length, 0));
  data.reduce((at, d) => (compressed.set(d, at), at + d.length), 0);
  // every filter leaves the first pixel of the first row as it is: it has no pixel left of it or above it
  const rows = zlib.inflateSync(compressed);
  const first = [...rows.subarray(1, 4)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { width, height, first };
}

test('database diagram: Export draws a PNG in the webview, twice the size of the SVG or within the limits of a canvas', async () => {
  await openDiagram();
  const folder = fileUri('exports-png');
  fs.mkdirSync(folder.fsPath, { recursive: true });
  const picture = (width: number, height: number): string =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="${width}" height="${height}" fill="#336699"/><text x="4" y="20" font-family="sans-serif" fill="#ffffff">ORDERS</text></svg>`;
  const exported = (name: string, width: number, height: number): Promise<ReturnType<typeof readPng>> =>
    // the webview of the panel draws the image once it is ready
    eventually(async () => {
      const file = vscode.Uri.joinPath(folder, name);
      assert.ok(await panelMessage({ type: 'export', svg: picture(width, height), width, height }, file), 'the panel takes the message');
      return readPng(new Uint8Array(fs.readFileSync(file.fsPath)));
    });
  try {
    assert.deepEqual(await exported('diagram.png', 120, 80), { width: 240, height: 160, first: '336699' });
    // too wide for twice its size: the long side at the limit
    const wide = await exported('wide.PNG', 20000, 40);
    assert.deepEqual([wide.width, wide.height], [16384, 32]);
  } finally {
    remove(folder.fsPath, { force: true });
  }
});

/** The last `history` that a view of `mode` sent its webview: Undo and Redo, as the toolbar shows them. */
function watchHistory(mode: 'panel' | 'file'): { last(): string | undefined; dispose(): void } {
  let last: string | undefined;
  const listener = onDiagramMessage((m, from) => {
    if (m.type === 'history' && from === mode) last = `undo ${m.undo ? 'on' : 'off'}, redo ${m.redo ? 'on' : 'off'}`;
  });
  return { last: () => last, dispose: () => listener.dispose() };
}

test('database diagram: a box whose columns open or close keeps its place on the screen', async () => {
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  /** The views of the diagrams that the panel sent its webview. */
  const views: unknown[] = [];
  const listener = onDiagramMessage((m, from) => {
    if (m.type === 'diagram' && from === 'panel') views.push(m.view);
  });
  try {
    const d = await eventually(async () => {
      const result = await openDiagram();
      assert.ok(result && result.nodes.length > 0, 'the diagram shows objects');
      return result;
    });
    // the webview is ready: it has the diagram
    await eventually(() => assert.ok(views.length > 0, 'the webview has the diagram'));
    const id = d.nodes[0].id;
    // the webview sends where the box's corner is: the next drawing puts it back there
    const anchor = { id, x: 120.5, y: 64 };
    views.length = 0;
    assert.ok(await panelMessage({ type: 'edit', edit: { kind: 'columns', ids: [id], value: 'all' }, placed: {}, anchor }), 'the panel takes the message');
    assert.deepEqual(views, [{ anchor }]);
    // an edit without an anchor keeps the view
    views.length = 0;
    await panelMessage({ type: 'edit', edit: { kind: 'columns', ids: [id] }, placed: {} });
    assert.deepEqual(views, [{ keep: true }]);
  } finally {
    listener.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
});

test('database diagram: Undo and Redo of the panel act only when its history has an arrangement for them', async () => {
  // a new panel
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  const history = watchHistory('panel');
  try {
    await openDiagram();
    // the webview asks for the diagram once it is ready
    await eventually(() => assert.equal(history.last(), 'undo off, redo off'));
    const edit = (): Promise<boolean> => panelMessage({ type: 'edit', edit: { kind: 'autoLayout' }, placed: {} });
    await edit();
    assert.equal(history.last(), 'undo on, redo off');
    await panelMessage({ type: 'undo' });
    assert.equal(history.last(), 'undo off, redo on');
    // nothing to undo: the key changes nothing
    await panelMessage({ type: 'undo' });
    assert.equal(history.last(), 'undo off, redo on');
    await edit();
    assert.equal(history.last(), 'undo on, redo off');
    await edit();
    await panelMessage({ type: 'undo' });
    assert.equal(history.last(), 'undo on, redo on');
    await panelMessage({ type: 'redo' });
    assert.equal(history.last(), 'undo on, redo off');
    // another diagram in the panel starts a new history
    await openDiagram();
    assert.equal(history.last(), 'undo off, redo off');
  } finally {
    history.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
});

test('database diagram: the panel sends positions after a move and its undone Auto Layout, and none for a new diagram', async () => {
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  /** How many boxes of the panel's last diagram have a position: Auto Layout is disabled at 0. */
  let placed: number | undefined;
  const listener = onDiagramMessage((m, from) => {
    if (m.type === 'diagram' && from === 'panel') placed = Object.keys(m.arrangement.positions).length;
  });
  try {
    const d = await openDiagram();
    assert.ok(d && d.nodes.length > 0, 'the diagram shows objects');
    await eventually(() => assert.equal(placed, 0));
    await panelMessage({ type: 'edit', edit: { kind: 'move', positions: { [d.nodes[0].id]: { x: 40, y: 30 } } }, placed: {} });
    assert.equal(placed, 1);
    await panelMessage({ type: 'edit', edit: { kind: 'autoLayout' }, placed: {} });
    assert.equal(placed, 0);
    await panelMessage({ type: 'undo' });
    assert.equal(placed, 1);
    await panelMessage({ type: 'redo' });
    assert.equal(placed, 0);
  } finally {
    listener.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
});

test('database diagram: Show All ignores the limit until the panel closes, and Change the Limit opens the setting', async () => {
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql');
  /** The last diagram each kind of view sent its webview. */
  const last: { panel?: Extract<ToWebview, { type: 'diagram' }>; file?: Extract<ToWebview, { type: 'diagram' }> } = {};
  const listener = onDiagramMessage((m, from) => {
    if (m.type === 'diagram' && from !== 'catalog') last[from] = m;
  });
  const EXTRA = 'db/limit/EXTRA.hdbtable';
  const target = fileUri('diagrams/limit.hanadiagram.json');
  const all = ['CUSTOMERS', 'INVOICES', 'OPEN_ORDERS', 'ORDERS', 'YEARLY_ORDERS'];
  try {
    await config().update('diagram.maxNodes', 2, vscode.ConfigurationTarget.Workspace);
    const d = await openDiagram();
    assert.deepEqual([d?.nodes, d?.tooMany], [[], { count: 5, limit: 2 }]);
    await eventually(() => assert.deepEqual(last.panel?.diagram.tooMany, { count: 5, limit: 2 }));

    await panelMessage({ type: 'showAll' });
    assert.deepEqual(shown(last.panel?.diagram), all);
    assert.deepEqual(last.panel?.view, { fit: true });
    // a filter change and back
    const filter = last.panel!.filter;
    await panelMessage({ type: 'edit', edit: { kind: 'filter', filter: { ...filter, name: 'orders' } }, placed: {} });
    assert.deepEqual(shown(last.panel?.diagram).map((n) => n.split(' ')[0]), ['OPEN_ORDERS', 'ORDERS', 'YEARLY_ORDERS']);
    await panelMessage({ type: 'edit', edit: { kind: 'filter', filter }, placed: {} });
    assert.deepEqual(shown(last.panel?.diagram), all);
    // an index change
    fs.mkdirSync(path.dirname(fileUri(EXTRA).fsPath), { recursive: true });
    fs.writeFileSync(fileUri(EXTRA).fsPath, 'COLUMN TABLE EXTRA (ID INTEGER PRIMARY KEY)\n');
    await vscode.commands.executeCommand('hanasql.rebuildWorkspaceIndex');
    await eventually(() => assert.deepEqual(shown(last.panel?.diagram), [...all, 'EXTRA'].sort()));

    // the file does not hold it: its editor is over the limit, and has a Show All of its own
    fs.mkdirSync(path.dirname(target.fsPath), { recursive: true });
    await vscode.commands.executeCommand('hanasql.saveDatabaseDiagram', target);
    const data = JSON.parse(fs.readFileSync(target.fsPath, 'utf8')) as object;
    assert.deepEqual(Object.keys(data).sort(), ['filter', 'objects', 'version']);
    await eventually(() => assert.deepEqual(last.file?.diagram.tooMany, { count: 6, limit: 2 }));

    // the panel closed with Save Diagram: the next one has the limit again
    const next = await openDiagram();
    assert.deepEqual(next?.tooMany, { count: 6, limit: 2 });
    await eventually(() => assert.equal(last.panel?.diagram.tooMany?.count, 6));
    // a higher limit draws the diagram, fitted: nothing was drawn before
    await config().update('diagram.maxNodes', 6, vscode.ConfigurationTarget.Workspace);
    await eventually(() => assert.equal(last.panel?.diagram.nodes.length, 6));
    assert.deepEqual(last.panel?.view, { fit: true });

    await panelMessage({ type: 'changeLimit' });
    await eventually(() => assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab?.label, 'Settings'));
  } finally {
    listener.dispose();
    await config().update('diagram.maxNodes', undefined, vscode.ConfigurationTarget.Workspace);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await eventually(() => assert.ok(!vscode.workspace.textDocuments.some((x) => x.uri.toString() === target.toString()), 'the diagram file is closed'), 60_000);
    remove(path.dirname(target.fsPath), { force: true });
    remove(path.dirname(fileUri(EXTRA).fsPath), { force: true });
    await vscode.commands.executeCommand('hanasql.rebuildWorkspaceIndex');
    await eventually(async () => assert.deepEqual(shown(await openDiagram()), all));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
});

test('database diagram: Save Diagram writes the shown objects to a file and opens it in the diagram editor', async () => {
  await openDiagram();
  // VS Code undoes the file's text: its editor keeps Undo and Redo on
  const history = watchHistory('file');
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
    await eventually(() => assert.equal(history.last(), 'undo on, redo on'));
    // the panel closed: there is no diagram to save
    assert.equal(await vscode.commands.executeCommand('hanasql.saveDatabaseDiagram', target), undefined);
  } finally {
    history.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    // the index test that follows checks that no file of the workspace is open
    await eventually(() => assert.ok(!vscode.workspace.textDocuments.some((d) => d.uri.toString() === target.toString()), 'the diagram file is closed'), 60_000);
    remove(path.dirname(target.fsPath), { force: true });
  }
});

test('database diagram: a file added to the index is in the next diagram, and the folder of the Explorer filters it', async () => {
  fs.writeFileSync(fileUri(LINES).fsPath, LINES_TEXT);
  fs.mkdirSync(path.dirname(fileUri(SHIPMENTS).fsPath), { recursive: true });
  fs.writeFileSync(fileUri(SHIPMENTS).fsPath, 'COLUMN TABLE SHIPMENTS (ID INTEGER PRIMARY KEY, ORDER_ID INTEGER, LINE_NO INTEGER, FOREIGN KEY (ORDER_ID, LINE_NO) REFERENCES LINES)\n');
  // the diagram reads the index; the watcher is the index's to test, so the index is built again, which is also faster
  // than waiting for the watcher's events and reads both files at once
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

test('database diagram: Show in Database Diagram on a procedure shows it with the objects it uses', async () => {
  const filters: (readonly string[])[] = [];
  const heard = onDiagramMessage((m) => {
    if (m.type === 'diagram') filters.push(m.filter.kinds);
  });
  try {
    const before = await openDiagram();
    assert.ok(!shown(before).includes('P_LOAD'), 'the data model alone by default');
    await eventually(() => assert.ok(filters.length > 0 && !filters.at(-1)!.includes('routine')));
    const d = await vscode.commands.executeCommand<Diagram | undefined>('hanasql.showInDatabaseDiagram', fileUri('db/src/P_LOAD.hdbprocedure'));
    assert.deepEqual(edges(d), ['reads P_LOAD -> ORDERS']);
    assert.ok(shown(d).includes('P_LOAD focus'));
    // the checkbox of the panel is checked now
    await eventually(() => assert.ok(filters.at(-1)!.includes('routine')));
  } finally {
    heard.dispose();
    // the panel goes, and its filters with it
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
});

test('database diagram: the panel answers with the columns that a procedure uses, also in a file that is not saved', async () => {
  // a file of its own: a document stays open after its editor closes, unless its file is deleted (as above)
  const procedure = fileUri('db/columns/P_STATUS.hdbprocedure');
  fs.mkdirSync(path.dirname(procedure.fsPath), { recursive: true });
  fs.writeFileSync(procedure.fsPath, 'PROCEDURE P_STATUS (IN IV_ORDER INTEGER, OUT EV_STATUS NVARCHAR(10))\nLANGUAGE SQLSCRIPT AS BEGIN\n  SELECT STATUS INTO EV_STATUS FROM ORDERS WHERE ORDER_ID = :IV_ORDER;\nEND\n');
  await vscode.commands.executeCommand('hanasql.rebuildWorkspaceIndex');
  const titles: string[] = [];
  let drawings = 0;
  const heard = onDiagramMessage((m) => {
    if (m.type === 'columns') titles.push(m.columns.title);
    if (m.type === 'diagram') drawings++;
  });
  const show = (): Thenable<Diagram | undefined> => vscode.commands.executeCommand<Diagram | undefined>('hanasql.showInDatabaseDiagram', procedure);
  /**
   * Asks for the columns of the line from the procedure, as the webview does when the pointer comes to it. After a late
   * change of the index there is no answer: the diagram is drawn again, and the webview asks again.
   */
  const ask = async (): Promise<void> => {
    titles.length = 0;
    const edge = (await show())?.edges.find((e) => e.kind === 'reads');
    assert.ok(edge, 'the line from the procedure');
    assert.ok(await panelMessage({ type: 'columns', ids: [edge.id, 'no such line'] }), 'the panel takes the message');
  };
  try {
    await show();
    await eventually(() => assert.ok(drawings > 0, 'the webview has the diagram'));
    await eventually(async () => {
      await ask();
      assert.deepEqual(titles, ['P_STATUS reads ORDERS\nReads the columns STATUS, ORDER_ID']);
    });

    const document = await vscode.workspace.openTextDocument(procedure);
    const editor = await vscode.window.showTextDocument(document);
    await editor.edit((e) => e.insert(document.positionAt(document.getText().indexOf(' WHERE')), ' AS o JOIN ORDERS AS p ON p.CUSTOMER_ID = 1'));
    await eventually(async () => {
      await ask();
      assert.match(titles.at(-1) ?? '', /\nReads the column[^\n]* CUSTOMER_ID/);
    });
  } finally {
    heard.dispose();
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(procedure));
    await vscode.commands.executeCommand('workbench.action.files.revert');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const edit = new vscode.WorkspaceEdit();
    edit.deleteFile(procedure, { ignoreIfNotExists: true });
    await vscode.workspace.applyEdit(edit);
    remove(path.dirname(procedure.fsPath), { force: true });
    await eventually(() => assert.ok(!vscode.workspace.textDocuments.some((doc) => doc.uri.toString() === procedure.toString()), 'the procedure is closed'));
    await eventually(() => assert.deepEqual(sessionSchemaIndex()!.index.keysUnder(fileUri('db/columns').toString()), [], 'the index has forgotten it'));
  }
});

test('database diagram: no diagram while the workspace index is off', async () => {
  const config = vscode.workspace.getConfiguration('hanasql');
  await config.update('sql.workspaceIndex', false, vscode.ConfigurationTarget.Workspace);
  try {
    assert.equal(await openDiagram(), undefined);
  } finally {
    await config.update('sql.workspaceIndex', undefined, vscode.ConfigurationTarget.Workspace);
  }
  // while the index is built again, Windows may refuse to delete the folder for longer than `remove` tries
  await eventually(() => {
    remove(fileUri(LINES).fsPath, { force: true });
    remove(path.dirname(fileUri(SHIPMENTS).fsPath), { force: true });
  });
  await eventually(async () => assert.deepEqual(shown(await openDiagram()), ['CUSTOMERS', 'INVOICES', 'OPEN_ORDERS', 'ORDERS', 'YEARLY_ORDERS']));
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
});
