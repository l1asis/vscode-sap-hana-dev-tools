/**
 * The database diagram of a connected database (docs/specs/connectivity/catalog-diagram.md §1, §4, §5) in a running
 * extension host, against a catalog in memory.
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { catalogPanelMessage } from '../../src/connectivity/vscode-catalog-diagram';
import type { Diagram } from '../../src/diagram/database-diagram';
import type { DiagramEdit, ToWebview } from '../../src/diagram/protocol';
import { onDiagramMessage } from '../../src/diagram/vscode-diagram';
import { catalogStandIn, type CatalogStandIn } from '../helpers/catalog-stand-in';
import { DIAGRAM } from '../helpers/diagram-catalog';
import { withCatalog, type Own } from './catalog-view';
import { eventually, remove, test } from './harness';

type Drawn = Extract<ToWebview, { type: 'diagram' }>;

interface OwnDiagram extends Own {
  /** What the page got. */
  readonly messages: ToWebview[];
  readonly drawn: () => Drawn;
  readonly statuses: () => string[];
  /** Runs `step`, and waits for the drawing that it leads to. */
  after(step: () => unknown): Promise<Drawn>;
  edit(edit: DiagramEdit): Promise<Drawn>;
}

const names = ({ nodes }: Pick<Diagram, 'nodes'>): string[] => nodes.map(({ fullName }) => fullName).sort();
const titles = (): string[] => vscode.window.tabGroups.all.flatMap(({ tabs }) => tabs).map(({ label }) => label).filter((label) => label.startsWith('Database Diagram: '));
const idOf = ({ diagram }: Drawn, name: string): string => diagram.nodes.find((n) => n.fullName === name)?.id ?? assert.fail(`no ${name} in ${names(diagram).join(', ')}`);
const edgeOf = ({ diagram }: Drawn, kind: string, from: string, to: string): string => {
  const label = (id: string): string | undefined => diagram.nodes.find((n) => n.id === id)?.fullName;
  return diagram.edges.find((e) => e.kind === kind && label(e.from) === from && label(e.to) === to)?.id ?? assert.fail(`no ${kind} ${from} -> ${to}`);
};

const withDiagram = (body: (own: OwnDiagram) => Promise<void>): Promise<void> =>
  withCatalog(async (own) => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const database = catalogStandIn(DIAGRAM);
    own.login = async () => database;
    const messages: ToWebview[] = [];
    const listener = onDiagramMessage((message, mode) => mode === 'catalog' && messages.push(message));
    const drawings = (): Drawn[] => messages.filter((m) => m.type === 'diagram');
    const after = async (step: () => unknown): Promise<Drawn> => {
      const { length } = drawings();
      await step();
      return eventually(async () => drawings()[length] ?? assert.fail('not drawn'));
    };
    try {
      await body({
        ...own,
        get login() {
          return own.login;
        },
        set login(next) {
          own.login = next;
        },
        database,
        messages,
        drawn: () => drawings().at(-1) ?? assert.fail('not drawn'),
        statuses: () => messages.flatMap((m) => (m.type === 'status' ? [m.text] : [])),
        after,
        edit: (edit) => after(() => catalogPanelMessage({ type: 'edit', edit, placed: {} })),
      });
    } finally {
      listener.dispose();
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    }
  });

/** Shows a node, and waits for the page. */
const showing = async (own: OwnDiagram, ...labels: string[]): Promise<Drawn> => {
  const node = await own.at(...labels);
  return own.after(async () => assert.ok((await own.diagram(node)).shown));
};

const writes = ({ statements }: CatalogStandIn): readonly string[] => statements.map(({ sql }) => sql).filter((sql) => !/^(?:SELECT|WITH|CALL SYS\.GET_OBJECT_DEFINITION)/i.test(sql));

test('catalog diagram: a schema, with the filter that it has in the view', () =>
  withDiagram(async (own) => {
    const all = await showing(own, 'APP');
    assert.deepEqual([all.mode, all.focus, all.filter.name, all.folders, titles()], ['catalog', false, '', [], ['Database Diagram: APP · DEV']]);
    for (const name of ['ORDERS', 'V_OPEN', 'TT_LINES', 'F_VIEWED', 'app.db::CV_SALES']) assert.ok(names(all.diagram).includes(name), name);
    assert.ok(!names(all.diagram).includes('P_CLOSE'), 'no routines without the filter');

    const schema = await own.at('APP');
    await own.run('filterCatalog', schema, ['ORD*']);
    const some = await showing(own, 'APP');
    assert.equal(some.filter.name, 'ORD*');
    assert.deepEqual(names(some.diagram).filter((name) => name.startsWith('V_')), []);
    assert.deepEqual(titles(), ['Database Diagram: APP · DEV'], 'one panel');
    assert.deepEqual(writes(own.database), [], 'only metadata is read');
  }));

test('catalog diagram: an object, its neighbours, the whole schema, and the way back', () =>
  withDiagram(async (own) => {
    const close = await showing(own, 'APP', 'Procedures', 'P_CLOSE');
    assert.deepEqual([close.focus, close.filter.kinds.includes('routine'), titles()], [true, true, ['Database Diagram: P_CLOSE · DEV']]);
    assert.ok(names(close.diagram).includes('CUSTOMERS'));

    const more = await own.edit({ kind: 'expand', id: idOf(close, 'CUSTOMERS') });
    assert.ok(names(more.diagram).includes('V_OPEN'));
    const moved = await own.edit({ kind: 'move', positions: { [idOf(more, 'ORDERS')]: { x: 10, y: 20 } } });
    assert.deepEqual(Object.values(moved.arrangement.positions), [{ x: 10, y: 20 }]);

    const schema = await own.edit({ kind: 'showWorkspace' });
    assert.deepEqual([schema.focus, titles()], [false, ['Database Diagram: APP · DEV']]);
    assert.ok(names(schema.diagram).includes('app.db::CV_SALES'));
    const { length } = own.database.statements;
    const back = await own.after(() => catalogPanelMessage({ type: 'undo' }));
    assert.deepEqual([back.focus, names(back.diagram), titles()], [true, names(moved.diagram), ['Database Diagram: P_CLOSE · DEV']]);
    assert.equal(own.database.statements.length, length, 'what was read is kept');

    const again = await own.after(() => catalogPanelMessage({ type: 'refresh' }));
    assert.ok(own.database.statements.length > length, 'Refresh reads it again');
    assert.deepEqual(again.arrangement.positions, moved.arrangement.positions);
    const node = await own.at('APP');
    await own.after(() => own.run('refreshCatalog', node));
  }));

test('catalog diagram: the definition of a box, a column and a line, at their places', () =>
  withDiagram(async (own) => {
    const close = await showing(own, 'APP', 'Procedures', 'P_CLOSE');
    const selected = async (message: Parameters<typeof catalogPanelMessage>[0]): Promise<string> => {
      await catalogPanelMessage(message);
      return eventually(async () => {
        const [editor] = vscode.window.visibleTextEditors.filter(({ document }) => document.uri.scheme === 'hanasql-catalog');
        assert.ok(editor, own.statuses().at(-1));
        return editor.document.getText(editor.selection);
      });
    };
    assert.match(await selected({ type: 'open', id: idOf(close, 'P_CLOSE'), preview: true }), /^P_CLOSE$/);
    assert.ok(titles().length === 1 && vscode.window.tabGroups.activeTabGroup.activeTab?.label === titles()[0], 'the diagram keeps the focus');
    assert.match(await selected({ type: 'open', id: idOf(close, 'P_CLOSE'), column: 'TOTAL', preview: true }), /^TOTAL$/);
    assert.match(await selected({ type: 'openEdge', id: edgeOf(close, 'writes', 'P_CLOSE', 'ORDERS'), preview: true }), /^ORDERS$/);
    assert.match(await selected({ type: 'openEdge', id: edgeOf(close, 'reads', 'P_CLOSE', 'CUSTOMERS'), preview: true }), /^SY_CUSTOMERS$/);

    await catalogPanelMessage({ type: 'columns', ids: [edgeOf(close, 'writes', 'P_CLOSE', 'ORDERS')] });
    const columns = own.messages.find((m) => m.type === 'columns');
    assert.ok(columns?.type === 'columns' && columns.columns.title.includes('STATUS'));
  }));

test('catalog diagram: an object that the workspace defines has a mark, and a click opens its file', async () => {
  const file = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, 'db', 'live', 'PARTNERS.hdbtable');
  /** Through VS Code, which closes the document of the file, too: later cases expect none. */
  const deleteFile = async (): Promise<void> => {
    const edit = new vscode.WorkspaceEdit();
    edit.deleteFile(file, { ignoreIfNotExists: true });
    await vscode.workspace.applyEdit(edit);
    await eventually(() => assert.ok(!vscode.workspace.textDocuments.some(({ uri }) => uri.toString() === file.toString()), 'the file is closed'));
  };
  await vscode.workspace.fs.writeFile(file, new TextEncoder().encode('COLUMN TABLE PARTNERS (ID INTEGER PRIMARY KEY)\n'));
  await vscode.commands.executeCommand('hanasql.rebuildWorkspaceIndex');
  try {
    await withDiagram(async (own) => {
      await showing(own, 'CRM', 'Tables', 'PARTNERS');
      const marked = await eventually(async () => {
        assert.equal(own.drawn().diagram.nodes.find((n) => n.fullName === 'PARTNERS')?.workspace, 'db/live/PARTNERS.hdbtable');
        return own.drawn();
      });
      await catalogPanelMessage({ type: 'open', id: idOf(marked, 'PARTNERS'), column: 'ID', preview: false });
      const editor = vscode.window.activeTextEditor;
      assert.deepEqual([editor?.document.uri.toString(), editor?.document.getText(editor.selection)], [file.toString(), 'ID']);

      // the mark goes with the file, and nothing is read for it
      const { length } = own.database.statements;
      await own.after(async () => {
        await deleteFile();
        await vscode.commands.executeCommand('hanasql.rebuildWorkspaceIndex');
      });
      assert.equal(own.drawn().diagram.nodes.find((n) => n.fullName === 'PARTNERS')?.workspace, undefined);
      assert.equal(own.database.statements.length, length);
    });
  } finally {
    await deleteFile();
    remove(vscode.Uri.joinPath(file, '..').fsPath, { force: true });
  }
});

test('catalog diagram: a synonym shows what it stands for, or says why not', () =>
  withDiagram(async (own) => {
    const customers = await showing(own, 'APP', 'Synonyms', 'SY_TWICE');
    assert.deepEqual([titles(), customers.diagram.nodes.filter((n) => n.focus).map((n) => n.fullName)], [['Database Diagram: CUSTOMERS · DEV'], ['CUSTOMERS']]);
    const message = async (name: string): Promise<readonly string[]> => (await own.diagram(await own.at('APP', 'Synonyms', name))).messages;
    assert.deepEqual(await message('SY_ELSEWHERE'), ['SAP HANA: SY_ELSEWHERE stands for an object of the database OTHER. The diagram shows one database.']);
    assert.deepEqual(await message('SY_SEQUENCE'), ['SAP HANA: SY_SEQUENCE stands for a sequence, which has no place in the diagram.']);
  }));

test('catalog diagram: a large schema is only counted, until Show All', () =>
  withDiagram(async (own) => {
    const node = await own.at('BIG');
    const big = await own.after(() => own.diagram(node));
    assert.equal(big.diagram.tooMany?.count, 1200);
    const all = await own.after(() => catalogPanelMessage({ type: 'showAll' }));
    assert.equal(all.diagram.nodes.length, 1200);
    assert.ok(own.statuses().some((text) => text === 'Reading the catalog of DEV… 1200 objects'), own.statuses().join('\n'));
  }));

test('catalog diagram: Refresh tries a first read again that failed', () =>
  withDiagram(async (own) => {
    const node = await own.at('APP');
    const { login } = own;
    own.login = async () => undefined;
    own.replace({ name: 'DEV', host: 'dev.test', port: 30015, user: 'OTHER', role: 'development' });
    assert.equal((await own.diagram(node)).shown, undefined);
    await eventually(async () => assert.ok(own.messages.some((m) => m.type === 'status' && m.clear && m.text === 'The diagram cannot be read: not connected.'), own.statuses().join('\n')));
    own.login = login;
    assert.ok((await own.after(() => catalogPanelMessage({ type: 'refresh' }))).diagram.nodes.length > 0);
  }));

test('catalog diagram: a failure keeps the drawing and nothing logs in by itself', () =>
  withDiagram(async (own) => {
    const orders = await showing(own, 'APP', 'Tables', 'ORDERS');
    const logins = own.logins();
    // the connection has another user now, and its login fails
    own.login = async () => {
      throw new Error('the login failed');
    };
    own.replace({ name: 'DEV', host: 'dev.test', port: 30015, user: 'OTHER', role: 'development' });
    const before = own.messages.length;
    await catalogPanelMessage({ type: 'refresh' });
    await eventually(async () => assert.ok(own.statuses().includes('The diagram cannot be read: the login failed'), own.statuses().join('\n')));
    assert.ok(own.messages.slice(before).every((m) => m.type !== 'diagram' && !(m.type === 'status' && m.clear)), 'the drawing stays');
    assert.equal(own.logins(), logins + 1);

    // a change of the settings draws without a login
    const config = vscode.workspace.getConfiguration('hanasql');
    await own.after(() => config.update('diagram.lines', 'curved', vscode.ConfigurationTarget.Global));
    await config.update('diagram.lines', undefined, vscode.ConfigurationTarget.Global);
    assert.deepEqual([names(own.drawn().diagram), own.logins()], [names(orders.diagram), logins + 1]);

    own.login = async () => catalogStandIn(DIAGRAM);
    const again = await own.after(() => catalogPanelMessage({ type: 'refresh' }));
    assert.deepEqual(names(again.diagram), names(orders.diagram));
  }));
