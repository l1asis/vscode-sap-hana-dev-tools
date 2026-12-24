/**
 * The calculation view graph in a running extension host (docs/specs/diagnostics/calculation-view-graph.md §1, §7,
 * §8): the command, the selection that the graph and the text editor share, edits, damaged XML, and the analyzer's
 * findings. The case creates its file and deletes it at the end: the other host tests list the open documents.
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
