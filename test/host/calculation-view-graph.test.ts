/**
 * The calculation view graph in a running extension host (docs/specs/diagnostics/calculation-view-graph.md §1, §7,
 * §8): the commands, the selection that the graph and the text editor share, edits, damaged XML, the analyzer's
 * findings, renames, the panel that follows the active editor and the lock. Every case creates its files and deletes
 * them at the end: the other host tests list the open documents.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
// the module the extension runs: the test hands its panel the messages of a click, and hears what it sends
import { graphMessage, onGraphMessage, type ShownGraph } from '../../src/diagram/vscode-calculation-view-graph';
import type { Diagram } from '../../src/diagram/database-diagram';
import type { ToGraphView } from '../../src/diagram/graph-protocol';
import { eventually, remove, test } from './harness';

const root = (): vscode.Uri => {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, 'the fixture workspace is open');
  return folder.uri;
};
const TEXT = `<?xml version="1.0" encoding="UTF-8"?>
<Calculation:scenario xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" id="lake::BOATS" dataCategory="DIMENSION" applyPrivilegeType="NONE">
  <dataSources>
    <DataSource id="BOATS" type="DATA_BASE_TABLE"><resourceUri>lake::BOATS</resourceUri></DataSource>
  </dataSources>
  <calculationViews>
    <calculationView xsi:type="Calculation:ProjectionView" id="boats_afloat">
      <viewAttributes><viewAttribute id="NAME"/></viewAttributes>
      <input node="#BOATS"/>
      <filter>&quot;AFLOAT&quot; = 1</filter>
    </calculationView>
  </calculationViews>
  <logicalModel id="boats_afloat"/>
</Calculation:scenario>
`;

const open = (uri?: vscode.Uri): Thenable<ShownGraph | undefined> => vscode.commands.executeCommand('hanasql.openCalculationViewGraph', ...(uri ? [uri] : []));
/** Waits until the workspace index has dropped the view of a deleted file, which the watcher reports a moment later. */
const forgotten = (): Promise<void> =>
  eventually(async () => {
    const d = await vscode.commands.executeCommand<Diagram | undefined>('hanasql.openDatabaseDiagram');
    assert.ok(d && !d.nodes.some((n) => n.fullName.startsWith('lake::')), 'the index has no object of the test');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
const parts = (g: ShownGraph | undefined): string[] => (g?.graph.parts ?? []).map((p) => p.id);

test('calculation view graph: opens beside the file, shares its selection, and follows edits, XML errors and findings', async () => {
  await vscode.extensions.getExtension('l1asis.sap-hana-dev-tools')?.activate();
  const uri = vscode.Uri.joinPath(root(), 'db', 'graph', 'BOATS.hdbcalculationview');
  fs.mkdirSync(path.dirname(uri.fsPath), { recursive: true });
  fs.writeFileSync(uri.fsPath, TEXT);
  const messages: ToGraphView[] = [];
  const listening = onGraphMessage((m, of) => {
    if (of.toString() === uri.toString()) messages.push(m);
  });
  const lastGraph = (): ShownGraph => {
    const m = messages.flatMap((x) => (x.type === 'graph' ? [x] : [])).at(-1);
    assert.ok(m, 'a graph was sent');
    return m;
  };
  const current = (): string | undefined => messages.flatMap((m) => (m.type === 'current' ? [m] : [])).at(-1)?.id;
  const graphTabs = (): vscode.Tab[] =>
    vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.input instanceof vscode.TabInputWebview && t.input.viewType.endsWith('hanasql.calculationViewGraph'));
  // a function: an assertion on the property would narrow it for the rest of the case
  const active = (): vscode.TextEditor | undefined => vscode.window.activeTextEditor;
  try {
    // from the Explorer: the file gets an editor, and the graph opens beside it without the focus
    const first = await open(uri);
    assert.deepEqual(parts(first), ['source:BOATS', 'node:boats_afloat', 'semantics']);
    assert.equal(first?.stale, false);
    const editor = active();
    assert.equal(editor?.document.uri.toString(), uri.toString());
    await eventually(() => assert.deepEqual(graphTabs().map((t) => t.label), ['Graph: BOATS.hdbcalculationview']));
    assert.notEqual(graphTabs()[0].group.viewColumn, editor?.viewColumn);
    const document = editor!.document;
    const at = (needle: string): number => document.getText().indexOf(needle);

    // the page has loaded once the cursor is followed
    const select = (needle: string): void => {
      const p = document.positionAt(at(needle));
      editor!.selection = new vscode.Selection(p, p);
    };
    await eventually(() => {
      select('lake::BOATS</resourceUri>');
      assert.equal(current(), 'source:BOATS');
    });
    select('<input node');
    await eventually(() => assert.equal(current(), 'node:boats_afloat'));
    select('<dataSources>');
    await eventually(() => assert.equal(current(), undefined));

    // a click on a box and on a line selects the element, with the cursor at its start
    const selected = (): string => document.getText(editor!.selection);
    assert.ok(await graphMessage(uri, { type: 'open', id: 'node:boats_afloat', preview: true }), 'the graph takes the message');
    assert.match(selected(), /^<calculationView [\s\S]*<\/calculationView>$/);
    assert.equal(document.offsetAt(editor!.selection.active), at('<calculationView '));
    await eventually(() => assert.equal(current(), 'node:boats_afloat'));
    const line = lastGraph().graph.lines[0];
    await graphMessage(uri, { type: 'open', id: line.id, preview: true });
    assert.equal(selected(), '<input node="#BOATS"/>');
    // so does one on an entry of the details; the message of the graph has its lineage
    const column = 'node:boats_afloat/column:NAME';
    await graphMessage(uri, { type: 'open', id: column, preview: true });
    assert.equal(selected(), '<viewAttribute id="NAME"/>');
    assert.deepEqual(lastGraph().details.columns[column].reads, [{ column: 'source:BOATS/column:NAME', lines: [line.id] }]);
    // the column of the data source has the filter that uses it, which is an entry too
    const [use] = lastGraph().details.columns['source:BOATS/column:AFLOAT'].uses;
    assert.deepEqual([use.label, use.detail, use.lines], ['Filter', 'in boats_afloat', [line.id]]);
    await graphMessage(uri, { type: 'open', id: use.id, preview: true });
    assert.equal(selected(), '<filter>&quot;AFLOAT&quot; = 1</filter>');
    await graphMessage(uri, { type: 'open', id: column, preview: true });
    // one the text does not have changes nothing
    await graphMessage(uri, { type: 'open', id: 'node:GONE', preview: false });
    assert.equal(selected(), '<viewAttribute id="NAME"/>');
    await graphMessage(uri, { type: 'open', id: 'semantics', preview: false });
    assert.equal(active()?.document, document);
    assert.equal(selected(), '<logicalModel id="boats_afloat"/>');

    // the command again shows the same panel
    await vscode.window.showTextDocument(document);
    assert.deepEqual(parts(await open()), parts(first));
    await eventually(() => assert.equal(graphTabs().length, 1));

    // an edit: the input names nothing any more, and the analyzer's finding is on the node
    const replace = async (from: string, to: string): Promise<void> => {
      const edit = new vscode.WorkspaceEdit();
      edit.replace(uri, new vscode.Range(document.positionAt(at(from)), document.positionAt(at(from) + from.length)), to);
      assert.ok(await vscode.workspace.applyEdit(edit));
    };
    await replace('node="#BOATS"', 'node="#SHIPS"');
    await eventually(() => {
      assert.deepEqual(parts(lastGraph()), ['source:BOATS', 'node:boats_afloat', 'missing:SHIPS', 'semantics']);
      assert.ok(lastGraph().findings['node:boats_afloat']?.some((f) => f.text.startsWith('HANA-LINT-102: ')), JSON.stringify(lastGraph().findings));
    });
    await replace('node="#SHIPS"', 'node="#BOATS"');
    await eventually(() => {
      assert.deepEqual(parts(lastGraph()), parts(first));
      assert.ok(!(lastGraph().findings['node:boats_afloat'] ?? []).some((f) => f.text.startsWith('HANA-LINT-102')));
    });

    // XML that breaks keeps the last graph, faded; the repaired text draws again
    await replace('</calculationViews>', '</torn');
    await eventually(() => {
      assert.equal(lastGraph().stale, true);
      assert.deepEqual(parts(lastGraph()), parts(first));
      assert.match(lastGraph().note ?? '', /^XML error in line \d+: this is the last graph before it$/);
    });
    await graphMessage(uri, { type: 'open', id: 'source:BOATS', preview: true });
    assert.match(selected(), /^<DataSource /);
    assert.ok(lastGraph().details.columns[column], 'the details of the last graph stay with it');
    await graphMessage(uri, { type: 'open', id: column, preview: true });
    assert.equal(selected(), '<viewAttribute id="NAME"/>');
    await replace('</torn', '</calculationViews>');
    await eventually(() => {
      assert.equal(lastGraph().stale, false);
      assert.equal(lastGraph().note, undefined);
    });
  } finally {
    listening.dispose();
    await vscode.commands.executeCommand('workbench.action.files.revert');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    // deleted through VS Code, which closes the document at once: the index tests list the open ones
    const edit = new vscode.WorkspaceEdit();
    edit.deleteFile(uri, { ignoreIfNotExists: true });
    await vscode.workspace.applyEdit(edit);
    remove(path.dirname(uri.fsPath), { force: true });
    await eventually(() => assert.ok(!vscode.workspace.textDocuments.some((d) => d.uri.toString() === uri.toString()), 'the file is closed'));
    await forgotten();
  }
  assert.equal(await graphMessage(uri, { type: 'ready' }), false, 'a closed panel is gone');
});

test('calculation view graph: a column that leaves its table on disk is reported and marked until it comes back', async () => {
  const at = (name: string): vscode.Uri => vscode.Uri.joinPath(root(), 'db', 'lake', name);
  const [view, table] = [at('AFLOAT.hdbcalculationview'), at('BOATS.hdbtable')];
  const column = (name: string): void => fs.writeFileSync(table.fsPath, `COLUMN TABLE "lake::BOATS" (ID INTEGER, ${name} NVARCHAR(20))\n`);
  fs.mkdirSync(path.dirname(view.fsPath), { recursive: true });
  fs.writeFileSync(view.fsPath, TEXT.replace('id="lake::BOATS"', 'id="lake::AFLOAT"'));
  column('NAME');
  let graph: ShownGraph | undefined;
  const listening = onGraphMessage((m, of) => {
    if (m.type === 'graph' && of.toString() === view.toString()) graph = m;
  });
  const none = 'Table "lake::BOATS" has no column "NAME"';
  const findings = (): string[] => vscode.languages.getDiagnostics(view).filter((d) => d.code === 'HANA-LINT-108').map((d) => d.message);
  /** What the graph says of the column of the node and of the one of the data source. */
  const marks = (): (string | undefined)[] => {
    const entries = Object.values(graph?.details.parts ?? {}).flatMap((s) => s.flatMap((x) => x.entries));
    return ['node:boats_afloat/column:NAME', 'source:BOATS/column:NAME'].map((id) => entries.find((e) => e.id === id)?.problem);
  };
  const analysis = vscode.workspace.getConfiguration('hanasql.analyze');
  try {
    await open(view);
    await eventually(() => assert.deepEqual([findings(), marks()], [[], [undefined, undefined]]));
    column('TITLE');
    await eventually(() => {
      assert.deepEqual([findings(), marks()], [[`${none}.`], [none, none]]);
      assert.deepEqual(graph?.findings['node:boats_afloat']?.map((f) => f.text), [`HANA-LINT-108: ${none}.`]);
    });
    column('NAME');
    await eventually(() => assert.deepEqual([findings(), marks()], [[], [undefined, undefined]]));
    // the marks do not need the rule
    await analysis.update('calculationView', false, vscode.ConfigurationTarget.Global);
    column('TITLE');
    await eventually(() => assert.deepEqual([findings(), marks()], [[], [none, none]]));
    // without the table, nothing is certain
    remove(table.fsPath);
    await eventually(() => assert.deepEqual(marks(), [undefined, undefined]));
  } finally {
    listening.dispose();
    await analysis.update('calculationView', undefined, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const edit = new vscode.WorkspaceEdit();
    edit.deleteFile(view, { ignoreIfNotExists: true });
    await vscode.workspace.applyEdit(edit);
    remove(path.dirname(view.fsPath), { force: true });
    await eventually(() => assert.ok(!vscode.workspace.textDocuments.some((d) => d.uri.toString() === view.toString()), 'the file is closed'));
    await forgotten();
  }
});

test('calculation view graph: goes on with a file that is renamed, and with one in a renamed folder', async () => {
  const at = (folder: string, name: string): vscode.Uri => vscode.Uri.joinPath(root(), 'db', folder, name);
  const [first, second, third] = [at('graphs', 'BOATS.hdbcalculationview'), at('graphs', 'SHIPS.hdbcalculationview'), at('graphs2', 'SHIPS.hdbcalculationview')];
  const folder = (uri: vscode.Uri): vscode.Uri => vscode.Uri.joinPath(uri, '..');
  fs.mkdirSync(path.dirname(first.fsPath), { recursive: true });
  fs.writeFileSync(first.fsPath, TEXT);
  const graphs: { uri: string; graph: ShownGraph }[] = [];
  const listening = onGraphMessage((m, uri) => {
    if (m.type === 'graph') graphs.push({ uri: uri.toString(), graph: m });
  });
  const titles = (): string[] =>
    vscode.window.tabGroups.all.flatMap((g) => g.tabs).flatMap((t) => (t.input instanceof vscode.TabInputWebview && t.input.viewType.endsWith('hanasql.calculationViewGraph') ? [t.label] : []));
  const rename = async (from: vscode.Uri, to: vscode.Uri): Promise<void> => {
    const edit = new vscode.WorkspaceEdit();
    edit.renameFile(from, to);
    assert.ok(await vscode.workspace.applyEdit(edit));
  };
  /** The graph follows the file `uri`: its messages, a click in it, and an edit of its text. */
  const follows = async (uri: vscode.Uri, old: vscode.Uri, id: string, next: string): Promise<void> => {
    await eventually(() => assert.equal(graphs.at(-1)?.uri, uri.toString()));
    assert.equal(graphs.at(-1)?.graph.stale, false);
    assert.equal(graphs.at(-1)?.graph.file, graphs[0].graph.file, 'the page keeps its view');
    assert.equal(await graphMessage(old, { type: 'open', id: 'semantics', preview: true }), false, 'the old name has no graph');
    assert.ok(await graphMessage(uri, { type: 'open', id: `node:${id}`, preview: true }));
    const editor = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
    assert.match(editor?.document.getText(editor.selection) ?? '', /^<calculationView /);
    const text = editor!.document.getText();
    const edit = new vscode.WorkspaceEdit();
    edit.replace(uri, new vscode.Range(editor!.document.positionAt(0), editor!.document.positionAt(text.length)), text.replaceAll(id, next));
    assert.ok(await vscode.workspace.applyEdit(edit));
    await eventually(() => assert.deepEqual(parts(graphs.at(-1)?.graph), ['source:BOATS', `node:${next}`, 'semantics']));
    await editor!.document.save();
  };
  try {
    assert.deepEqual(parts(await open(first)), ['source:BOATS', 'node:boats_afloat', 'semantics']);
    await rename(first, second);
    await follows(second, first, 'boats_afloat', 'ships_afloat');
    await eventually(() => assert.deepEqual(titles(), ['Graph: SHIPS.hdbcalculationview']));
    await rename(folder(second), folder(third));
    await follows(third, second, 'ships_afloat', 'ships_at_sea');
    // the command finds the same panel under the new name
    await open(third);
    await eventually(() => assert.equal(titles().length, 1));
  } finally {
    listening.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const edit = new vscode.WorkspaceEdit();
    for (const uri of [first, second, third]) edit.deleteFile(uri, { ignoreIfNotExists: true });
    await vscode.workspace.applyEdit(edit);
    for (const uri of [first, third]) remove(path.dirname(uri.fsPath), { force: true });
    await eventually(() => assert.ok(!vscode.workspace.textDocuments.some((d) => [first, second, third].some((u) => u.toString() === d.uri.toString())), 'the files are closed'));
    await forgotten();
  }
});

/** What the cases of the panel that follows share: their files, the graph tabs, and what the panels send. */
class Views {
  readonly sent: { readonly uri: string; readonly m: ToGraphView }[] = [];
  private readonly listening = onGraphMessage((m, uri) => this.sent.push({ uri: uri.toString(), m }));
  private readonly folder = vscode.Uri.joinPath(root(), 'db', 'follow');
  private readonly files: vscode.Uri[] = [];

  /** A calculation view that reads the table `name`, or the file `name` with `text`. */
  add(name: string, text?: string): vscode.Uri {
    const uri = this.at(text === undefined ? `${name}.hdbcalculationview` : name);
    fs.mkdirSync(this.folder.fsPath, { recursive: true });
    fs.writeFileSync(uri.fsPath, text ?? TEXT.replaceAll('BOATS', name));
    return uri;
  }
  at(name: string): vscode.Uri {
    const uri = vscode.Uri.joinPath(this.folder, name);
    this.files.push(uri);
    return uri;
  }
  tabs(): vscode.Tab[] {
    return vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.input instanceof vscode.TabInputWebview && t.input.viewType.endsWith('hanasql.calculationViewGraph'));
  }
  async titled(...names: string[]): Promise<void> {
    await eventually(() => assert.deepEqual(this.tabs().map((t) => t.label).sort(), names.map((n) => `Graph: ${n}`).sort()));
  }
  /** The last graph that a panel sent, and the part at the cursor that it marked after it. */
  last(): { readonly uri: string; readonly graph: ShownGraph; readonly current: string | undefined } | undefined {
    const i = this.sent.map(({ m }) => m.type).lastIndexOf('graph');
    if (i < 0) return undefined;
    const current = this.sent.slice(i).flatMap(({ m }) => (m.type === 'current' ? [m] : [])).at(-1)?.id;
    return { uri: this.sent[i].uri, graph: this.sent[i].m as GraphMessage, current };
  }
  /** Waits until the graph of `uri` is the last one drawn, and its tab the only one. */
  async drawn(uri: vscode.Uri): Promise<ShownGraph> {
    await this.titled(path.posix.basename(uri.path));
    return eventually(() => {
      assert.equal(this.last()?.uri, uri.toString());
      return this.last()!.graph;
    });
  }
  async close(): Promise<void> {
    this.listening.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const edit = new vscode.WorkspaceEdit();
    for (const uri of this.files) edit.deleteFile(uri, { ignoreIfNotExists: true });
    await vscode.workspace.applyEdit(edit);
    // Windows can keep the folder locked for longer than `remove` tries (seen on VS Code 1.82)
    await eventually(() => remove(this.folder.fsPath, { force: true }));
    await eventually(() => assert.ok(!vscode.workspace.textDocuments.some((d) => this.files.some((u) => u.toString() === d.uri.toString())), 'the files are closed'));
    await forgotten();
  }
}
type GraphMessage = Extract<ToGraphView, { type: 'graph' }>;
/** Longer than a graph waits after a change: what has not come by then does not come. */
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 700));
const read = (uri: vscode.Uri, viewColumn = vscode.ViewColumn.One): Thenable<vscode.TextEditor> => vscode.window.showTextDocument(uri, { viewColumn, preview: false });
const activeTab = (): vscode.Tab | undefined => vscode.window.tabGroups.activeTabGroup.activeTab;
const toggleLock = (): Thenable<void> => vscode.commands.executeCommand('hanasql.toggleCalculationViewGraphLock');

test('calculation view graph: one panel follows the active text editor, and starts afresh with each view', async () => {
  const views = new Views();
  const [boats, ships] = [views.add('BOATS'), views.add('SHIPS')];
  const torn = views.add('TORN.hdbcalculationview', TEXT.replaceAll('BOATS', 'TORN').replace('</calculationViews>', '</torn'));
  const notes = views.add('notes.sql', 'SELECT 1 FROM DUMMY;\n');
  const partsOf = (name: string): string[] => [`source:${name}`, 'node:boats_afloat', 'semantics'];
  /** Puts the cursor in the semantics node, which every view has under the same identity. */
  const atSemantics = (editor: vscode.TextEditor): void => {
    const p = editor.document.positionAt(editor.document.getText().indexOf('<logicalModel') + 1);
    editor.selection = new vscode.Selection(p, p);
  };
  try {
    await read(boats);
    const first = await open(boats);
    assert.deepEqual(parts(first), partsOf('BOATS'));
    assert.equal(activeTab()?.label, 'BOATS.hdbcalculationview', 'the text editor keeps the focus');

    // another view: the same panel has its graph and its name, and hears of its cursor
    atSemantics(await read(ships));
    const second = await views.drawn(ships);
    assert.deepEqual(parts(second), partsOf('SHIPS'));
    assert.notEqual(second.file, first?.file);
    await eventually(() => assert.equal(views.last()?.current, 'semantics'));
    atSemantics(await read(boats));
    await views.drawn(boats);
    await eventually(() => assert.equal(views.last()?.current, 'semantics', 'the same identity in another file is marked again'));

    // a file of another language changes nothing, and the way back to the same view keeps the page as it is
    const { file } = views.last()!.graph;
    await read(notes);
    await settled();
    assert.equal((await views.drawn(boats)).file, file);
    await read(boats);
    await settled();
    assert.equal((await views.drawn(boats)).file, file);
    await read(notes);
    await read(ships);
    await views.drawn(ships);

    // the command again gives the graph the focus, which changes nothing either
    await open(ships);
    await eventually(() => assert.equal(activeTab()?.label, 'Graph: SHIPS.hdbcalculationview', 'the graph has the focus'));
    await settled();
    await views.drawn(ships);
    await read(boats);
    await views.drawn(boats);

    // a diff editor has another view on its right side
    await vscode.commands.executeCommand('vscode.diff', boats, ships, 'BOATS and SHIPS');
    await eventually(() => assert.ok(activeTab()?.input instanceof vscode.TabInputTextDiff));
    await settled();
    await views.drawn(boats);

    // a view with XML errors does not get the graph of the one before, faded
    await read(torn);
    const damaged = await views.drawn(torn);
    assert.equal(damaged.stale, false);
    assert.ok(parts(damaged).includes('source:TORN') && !parts(damaged).includes('source:BOATS'), parts(damaged).join());
    assert.match(damaged.note ?? '', /parts of the graph may be missing$/);

    // from the Explorer, on a view without an editor: the same panel, and its editor has the focus
    await vscode.window.tabGroups.close(vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => !(t.input instanceof vscode.TabInputWebview)));
    await eventually(() => assert.equal(vscode.window.tabGroups.all.flatMap((g) => g.tabs).length, 1));
    const view = views.last()?.uri === ships.toString() ? boats : ships;
    await open(view);
    await views.titled(path.posix.basename(view.path));
    await eventually(() => assert.equal(activeTab()?.label, path.posix.basename(view.path)));
    await eventually(() => assert.ok(views.tabs()[0].isActive && !views.tabs()[0].group.isActive, 'the graph is beside the text, which it would cover in its group'));
  } finally {
    await views.close();
  }
});

test('calculation view graph: a hidden panel takes the name of the active view, and draws it when it is shown', async () => {
  const views = new Views();
  const [boats, ships] = [views.add('BOATS'), views.add('SHIPS')];
  const notes = views.add('notes.sql', 'SELECT 1 FROM DUMMY;\n');
  try {
    await read(boats);
    await open(boats);
    await views.drawn(boats);
    await read(notes, views.tabs()[0].group.viewColumn);
    await eventually(() => assert.equal(views.tabs()[0].isActive, false, 'the graph is hidden'));
    await read(ships);
    await views.titled('SHIPS.hdbcalculationview');
    await settled();
    assert.equal(views.last()?.uri, boats.toString(), 'nothing is drawn yet');
    // no calculation view is active when the panel shows: it has the last one that was
    await read(notes);
    const cover = vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => t.group.viewColumn !== vscode.ViewColumn.One && t.input instanceof vscode.TabInputText);
    assert.ok(cover);
    await vscode.window.tabGroups.close(cover);
    assert.deepEqual(parts(await views.drawn(ships)), ['source:SHIPS', 'node:boats_afloat', 'semantics']);
  } finally {
    await views.close();
  }
});

test('calculation view graph: a locked panel stays with its file, and one panel at most follows', async () => {
  const views = new Views();
  const [boats, ships, rafts] = [views.add('BOATS'), views.add('SHIPS'), views.add('RAFTS')];
  /** Makes the graph with this title the active tab: the panels are in the second group. */
  const focusGraph = async (name: string): Promise<void> => {
    await vscode.commands.executeCommand('workbench.action.focusSecondEditorGroup');
    await eventually(async () => {
      if (activeTab()?.label !== `Graph: ${name}`) await vscode.commands.executeCommand('workbench.action.nextEditorInGroup');
      assert.equal(activeTab()?.label, `Graph: ${name}`);
    });
  };
  const [B, S, R] = ['BOATS', 'SHIPS', 'RAFTS'].map((n) => `${n}.hdbcalculationview`);
  try {
    await read(boats);
    await open(boats);
    await focusGraph(B);
    await toggleLock();
    await views.titled(`${B} (locked)`);
    await read(ships);
    await settled();
    await views.titled(`${B} (locked)`);

    // the command on another view opens a panel that follows
    assert.deepEqual(parts(await open(ships)), ['source:SHIPS', 'node:boats_afloat', 'semantics']);
    await views.titled(`${B} (locked)`, S);
    await read(rafts);
    await views.titled(`${B} (locked)`, R);

    // unlocked, it follows in place of the other one, which is locked to its file
    await focusGraph(`${B} (locked)`);
    await toggleLock();
    await views.titled(B, `${R} (locked)`);
    // also the view that was active before the graph
    await read(rafts);
    await views.titled(R, `${R} (locked)`);
    await read(ships);
    await views.titled(S, `${R} (locked)`);

    // the one that follows also shows the file of the locked one, which the command prefers
    await read(rafts);
    await views.titled(R, `${R} (locked)`);
    await open(rafts);
    await eventually(() => assert.equal(activeTab()?.label, `Graph: ${R} (locked)`));
    // locked to that file as well, it takes the place of the older one
    await focusGraph(R);
    await toggleLock();
    await views.titled(`${R} (locked)`);
  } finally {
    await views.close();
  }
});

test('calculation view graph: a renamed file keeps its locked panel and the one that follows, and never two locked ones', async () => {
  const views = new Views();
  const [boats, ships, rafts] = [views.add('BOATS'), views.add('SHIPS'), views.at('RAFTS.hdbcalculationview')];
  const [B, S, R] = ['BOATS', 'SHIPS', 'RAFTS'].map((n) => `${n}.hdbcalculationview`);
  const rename = async (from: vscode.Uri, to: vscode.Uri): Promise<void> => {
    const edit = new vscode.WorkspaceEdit();
    edit.renameFile(from, to, { overwrite: true });
    assert.ok(await vscode.workspace.applyEdit(edit));
  };
  const lock = async (uri: vscode.Uri): Promise<void> => {
    await open(uri);
    await eventually(() => assert.equal(activeTab()?.label, `Graph: ${path.posix.basename(uri.path)}`));
    await toggleLock();
  };
  try {
    // locked to SHIPS, and another one that goes from BOATS to SHIPS
    await read(ships);
    await open(ships);
    await lock(ships);
    await read(boats);
    await open(boats);
    await views.titled(B, `${S} (locked)`);
    await read(ships);
    await views.titled(S, `${S} (locked)`);
    await rename(ships, rafts);
    await views.titled(R, `${R} (locked)`);
    await read(boats);
    await views.titled(B, `${R} (locked)`);

    // both locked: the renamed file takes the place of the other one, whose panel stays
    await lock(boats);
    await views.titled(`${B} (locked)`, `${R} (locked)`);
    await rename(boats, rafts);
    await views.titled(`${R} (locked)`);
    await eventually(() => assert.deepEqual([views.last()?.uri, parts(views.last()?.graph)[0]], [rafts.toString(), 'source:BOATS']));
  } finally {
    await views.close();
  }
});
