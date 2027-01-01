/**
 * The preview of a table or view (docs/specs/connectivity/data-preview.md) in a running extension host: the object that a
 * file, a name or the catalog means, the query for it, the form for input parameters, and the tab. The driver gives a
 * client of the test, so no case needs a system.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vscode from 'vscode';
import { readConnections } from '../../src/connectivity/connection-settings';
import type { CatalogObject } from '../../src/connectivity/catalog-objects';
import type { FilterView, PreviewView, ResultsRequest, SortView, ToResults } from '../../src/connectivity/results-protocol';
import type { SqlRow } from '../../src/connectivity/sql';
import { CatalogNode } from '../../src/connectivity/vscode-catalog-tree';
import type { ViewNode } from '../../src/connectivity/vscode-connection-view';
import type { PickedConnection } from '../../src/connectivity/vscode-connections';
import { onPreviewMessage, previewRequest } from '../../src/connectivity/vscode-data-preview';
import { sessionSchemaIndex } from '../../src/sql/providers';
import { catalogStandIn, SHOP, table, type CatalogContent } from '../helpers/catalog-stand-in';
import { fakeResult, type RunStandIn, type SessionStandIn } from '../helpers/hdb-client';
import { withDriver, type Logins } from './driver';
import { eventually, test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';

const root = vscode.workspace.workspaceFolders![0].uri;
const folder = vscode.Uri.joinPath(root, 'catalog-preview');
const fileOf = (name: string): vscode.Uri => vscode.Uri.joinPath(folder, name);
const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql');
const PASSWORD = 'Correct-Horse-9';

const viewRow = (schema: string, name: string, type: string): SqlRow => ({ SCHEMA_NAME: schema, VIEW_NAME: name, VIEW_TYPE: type, COMMENTS: null, DEFINITION: null });
const parameterRow = (view: string, name: string, type: string, position: number, hasDefault: boolean): SqlRow => ({ SCHEMA_NAME: 'SHOP', VIEW_NAME: view, PARAMETER_NAME: name, DATA_TYPE_NAME: type, LENGTH: 10, SCALE: null, HAS_DEFAULT_VALUE: hasDefault ? 'TRUE' : 'FALSE', POSITION: position });
const variable = (schema: string, view: string, name: string, own: SqlRow): SqlRow => ({ SCHEMA_NAME: schema, QUALIFIED_NAME: view, VARIABLE_NAME: name, COLUMN_SQL_TYPE: 'NVARCHAR(10)', MANDATORY: 0, MULTILINE: 0, ORDER: 1, DEFAULT_VALUE: '', DESCRIPTION: name, VARIABLE_TYPE: 'IP', ...own });

/** The shop with the objects of {@link FILES}. */
const CONTENT: CatalogContent = {
  ...SHOP,
  currentSchema: 'SHOP',
  access: { 'HR.SALARIES': 258 },
  views: {
    ...SHOP.views,
    TABLES: [...SHOP.views.TABLES.slice(0, 4), table('SHOP', 'app.preview::Shop.Buyers'), table('SHOP', 'Odd "table"'), table('ARCHIVE', 'PARCELS'), table('BIG', 'PARCELS')],
    VIEWS: [...SHOP.views.VIEWS, viewRow('SHOP', 'V_SINCE', 'ROW'), viewRow('_SYS_BIC', 'catalog-preview/CV_TREES', 'CALC'), viewRow('SHOP', 'app.preview::CV_TREES', 'CALC')],
    VIEW_PARAMETERS: [parameterRow('V_SINCE', 'P_FROM', 'DATE', 1, false), parameterRow('V_SINCE', 'Most', 'INTEGER', 2, true)],
    BIMC_ALL_VARIABLES_VIEW: [
      variable('_SYS_BIC', 'catalog-preview::CV_TREES', 'IP_YEAR', { DEFAULT_VALUE: '2026', MANDATORY: 1, COLUMN_SQL_TYPE: 'INTEGER', VARIABLE_TYPE: null }),
      variable('_SYS_BIC', 'catalog-preview::CV_TREES', 'VAR_KIND', { VARIABLE_TYPE: null }),
      variable('SHOP', 'app.preview::CV_TREES', 'IP_KIND', { MULTILINE: 1, DEFAULT_VALUE: "'oak','elm'" }),
    ],
    BIMC_VARIABLE_VIEW: [variable('_SYS_BIC', 'catalog-preview::CV_TREES', 'VAR_KIND', { PLACEHOLDER_NAME: null })],
  },
};
const calculationView = (id: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<Calculation:scenario xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" id="${id}" applyPrivilegeType="NONE" dataCategory="DIMENSION" schemaVersion="2.3" outputViewType="Projection">\n  <dataSources/>\n  <calculationViews/>\n  <logicalModel id="Projection_1"/>\n</Calculation:scenario>\n`;
const FILES: Readonly<Record<string, string>> = {
  'orders.hdbtable': 'COLUMN TABLE "ORDERS" ("ID" BIGINT)',
  'parcels.hdbtable': 'COLUMN TABLE "PARCELS" ("ID" BIGINT)',
  'gone.hdbtable': 'COLUMN TABLE "GONE" ("ID" BIGINT)',
  'salaries.sql': 'CREATE COLUMN TABLE HR.SALARIES (ID BIGINT);\nCREATE COLUMN TABLE SHOP.ORDERS (ID BIGINT);\n',
  'Shop.hdbdd': "namespace app.preview;\n\n@Schema: 'SHOP'\ncontext Shop {\n  entity Buyers {\n    key ID : Integer;\n  };\n};\n",
  'CV_TREES.calculationview': calculationView('CV_TREES'),
  'hdi/.hdinamespace': '{ "name": "app.preview", "subfolder": "ignore" }',
  'hdi/CV_TREES.hdbcalculationview': calculationView('app.preview::CV_TREES'),
  'read.hdbprocedure': 'PROCEDURE "P_READ" () LANGUAGE SQLSCRIPT AS\nBEGIN\n  SELECT * FROM "Odd ""table""";\nEND',
  'work.sql': 'SELECT * FROM SY_ORDERS;\nSELECT * FROM NOT_THERE;\n',
};

interface Own {
  readonly seen: Prompts;
  readonly messages: ToResults[];
  /** The queries of the previews. */
  readonly sent: string[];
  /** What the tab shows besides the rows. */
  readonly shown: () => PreviewView;
  readonly request: (request: ResultsRequest) => Promise<void>;
  /** Previews the object at `name` in a file, or the file as the Explorer gives it. */
  readonly preview: (file: string, name?: string) => Promise<void>;
  readonly entry: PickedConnection;
}

let isReady: Promise<void> | undefined;
const prepared = (): Promise<void> =>
  (isReady ??= (async () => {
    await vscode.extensions.getExtension('l1asis.sap-hana-dev-tools')!.activate();
    for (const [name, text] of Object.entries(FILES)) await vscode.workspace.fs.writeFile(fileOf(name), Buffer.from(text));
    await eventually(() => assert.equal(sessionSchemaIndex()!.index.keysUnder(folder.toString()).length, Object.keys(FILES).length - 1));
  })());

const rowsOf = (...names: string[]): RunStandIn => ({ execute: async () => [fakeResult(names, 2, (i) => names.map((name) => `${name}${i}`))] });
const tabs = (): string[] => vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter(({ input }) => input instanceof vscode.TabInputWebview && input.viewType.endsWith('hanasql.preview')).map(({ label }) => label);
const closeAll = async (): Promise<void> => void (await vscode.commands.executeCommand('workbench.action.closeAllEditors'));

/** Every case has a connection of its own, so that its catalog is new. */
async function withPreview(connection: string, answers: Answer[], runs: RunStandIn, body: (own: Own) => Promise<void>, options: { readonly sessions?: SessionStandIn[]; readonly database?: CatalogContent } = {}): Promise<Prompts & Logins> {
  await prepared();
  const setting = { name: connection, host: `${connection.toLowerCase()}.test`, port: 30015, user: 'TESTER', role: 'development' };
  await settings().update('connections', [setting], vscode.ConfigurationTarget.Global);
  await settings().update('defaultConnection', connection, vscode.ConfigurationTarget.Global);
  const [read] = readConnections({ user: [setting], workspace: undefined }, true);
  const messages: ToResults[] = [];
  const sent: string[] = [];
  const listener = onPreviewMessage((message) => messages.push(message));
  try {
    return await withDriver(
      () =>
        answering([PASSWORD, ...answers], (seen) =>
          body({
            seen,
            messages,
            sent,
            entry: { ...read, connection: read.connection! },
            request: previewRequest,
            shown: () => messages.filter((m) => m.type === 'preview').at(-1) ?? assert.fail(`no preview. ${seen.messages.join(' ')}`),
            preview: async (file, name) => {
              if (name === undefined) return void (await vscode.commands.executeCommand('hanasql.previewData', fileOf(file), [fileOf(file)]));
              const editor = await vscode.window.showTextDocument(fileOf(file));
              const at = editor.document.positionAt(editor.document.getText().indexOf(name) + 1);
              editor.selection = new vscode.Selection(at, at);
              await vscode.commands.executeCommand('hanasql.previewData');
            },
          }),
        ),
      undefined,
      catalogStandIn(options.database ?? CONTENT),
      undefined,
      { ...runs, execute: (sql, values) => (sent.push(sql), runs.execute(sql, values)) },
      options.sessions,
    );
  } finally {
    listener.dispose();
    await closeAll();
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Global);
    await settings().update('defaultConnection', undefined, vscode.ConfigurationTarget.Global);
  }
}

test('data preview: from a file, the name at the cursor or the object around it, in the database under its full name', () =>
  withPreview('PREVIEW_FILES', ['BIG'], rowsOf('ID', 'NAME'), async ({ preview, sent, messages, shown }) => {
    const query = async (file: string, name?: string): Promise<string | undefined> => (await preview(file, name), sent.at(-1));
    // a file without a schema: the one of the connection
    assert.equal(await query('orders.hdbtable'), 'SELECT * FROM SHOP.ORDERS LIMIT 1000');
    assert.deepEqual([shown().object, shown().connection, shown().role, shown().state, shown().limit, shown().parameters], ['SHOP.ORDERS', 'PREVIEW_FILES', 'development', 'done', 1000, false]);
    assert.deepEqual(messages.flatMap((m) => (m.type === 'rows' ? m.rows : [])), [['ID0', 'NAME0'], ['ID1', 'NAME1']]);
    const columns = messages.flatMap((m) => (m.type === 'state' ? m.results : []))[0].columns;
    assert.deepEqual([columns[0].sortable, columns[0].operators?.includes('contains')], [true, true]);
    assert.equal(await query('parcels.hdbtable', 'PARCELS'), 'SELECT * FROM BIG.PARCELS LIMIT 1000', 'the schema that the user picked');
    // a CDS entity, at its name and in its body
    assert.equal(await query('Shop.hdbdd', 'Buyers'), 'SELECT * FROM SHOP."app.preview::Shop.Buyers" LIMIT 1000');
    assert.equal(await query('Shop.hdbdd', 'ID :'), 'SELECT * FROM SHOP."app.preview::Shop.Buyers" LIMIT 1000');
    // a name that only the database knows: with quotes, and a synonym
    assert.equal(await query('read.hdbprocedure', 'Odd'), 'SELECT * FROM SHOP."Odd ""table""" LIMIT 1000');
    assert.equal(await query('work.sql', 'SY_ORDERS'), 'SELECT * FROM SHOP.SY_ORDERS LIMIT 1000');
    await eventually(() => assert.deepEqual(tabs(), ['ORDERS', 'PARCELS', 'app.preview::Shop.Buyers', 'Odd "table"', 'SY_ORDERS']));
  }).then(({ messages, picks, logins }) => {
    assert.deepEqual([messages, picks], [[], [['ARCHIVE|', 'BIG|']]]);
    assert.equal(logins.length, 6, 'one for the catalog, and one for each tab');
  }));

test('data preview: the columns with masks come after the rows, and again with a refresh', () => {
  const TABLE_COLUMNS = SHOP.views.TABLE_COLUMNS.map((row) => (row.TABLE_NAME === 'ORDERS' && row.COLUMN_NAME === 'REGION' ? { ...row, IS_MASKED: 'TRUE' } : row));
  const EFFECTIVE_PRIVILEGES: SqlRow[] = [];
  const database = { ...CONTENT, views: { ...CONTENT.views, TABLE_COLUMNS, EFFECTIVE_PRIVILEGES } };
  return withPreview('PREVIEW_MASKS', [], rowsOf('ID', 'REGION'), async ({ preview, request, messages }) => {
    const masks = (): (readonly string[])[] => messages.flatMap((m) => (m.type === 'masks' ? [m.columns] : []));
    await preview('orders.hdbtable');
    await eventually(() => assert.deepEqual(masks(), [['REGION']]));
    // the user gets the privilege
    EFFECTIVE_PRIVILEGES.push({ USER_NAME: 'TESTER', PRIVILEGE: 'UNMASKED', IS_VALID: 'TRUE', SCHEMA_NAME: 'SHOP', OBJECT_NAME: 'ORDERS', OBJECT_TYPE: 'TABLE', GRANTEE: 'TESTER' });
    await request({ type: 'query', filters: [], order: [{ column: 'ID', descending: false }] });
    assert.equal(masks().length, 1);
    await request({ type: 'query', filters: [], order: [{ column: 'ID', descending: false }] });
    await eventually(() => assert.deepEqual(masks(), [['REGION'], []]));
  }, { database }).then(({ messages }) => assert.deepEqual(messages, []));
});

test('data preview: an object that is not there, a missing privilege, and a file without one', async () => {
  const seen = await withPreview('PREVIEW_GONE', ['SALARIES'], { execute: async (sql) => assert.fail(sql) }, async ({ preview }) => {
    await preview('gone.hdbtable');
    await preview('work.sql', 'NOT_THERE');
    await preview('salaries.sql');
    await preview('work.sql', ';');
    await preview('work.sql');
    assert.deepEqual(tabs(), []);
  });
  assert.equal(seen.messages.length, 5);
  assert.match(seen.messages[0], /there is no table or view GONE on PREVIEW_GONE: .* TESTER .* deployment or activation/);
  assert.match(seen.messages[1], /there is no table or view NOT_THERE on PREVIEW_GONE/);
  assert.equal(seen.messages[2], 'SAP HANA: the user TESTER of PREVIEW_GONE has no SELECT privilege on HR.SALARIES.');
  assert.match(seen.messages[3], /put the cursor on the name of a table or view/);
  assert.match(seen.messages[4], /work\.sql defines no table or view/);
});

test('data preview: the input parameters of an SQL view and of calculation views of both platforms', () =>
  withPreview('PREVIEW_PARAMETERS', [], rowsOf('ID'), async ({ preview, entry, sent, messages, shown, request, seen }) => {
    const form = (): Extract<ToResults, { type: 'form' }>['form'] => messages.filter((m) => m.type === 'form').at(-1)?.form;
    const view: CatalogObject = { kind: 'view', schema: 'SHOP', name: 'V_SINCE', type: 'ROW' };
    const parent: ViewNode = { item: Object.assign(new vscode.TreeItem('P'), { id: 'p' }) };
    await vscode.commands.executeCommand('hanasql.previewCatalogData', new CatalogNode(entry, parent, 'V', { label: 'V' }, { schema: 'SHOP', object: view }));
    assert.deepEqual([form(), sent, shown().state, shown().parameters], [
      { object: 'SHOP.V_SINCE', fields: [{ name: 'P_FROM', type: 'DATE', value: '' }, { name: 'Most', type: 'INTEGER', value: null, box: 'default' }] },
      [], 'waiting', true,
    ]);
    await request({ type: 'values', values: ['soon', null] });
    assert.deepEqual([form()?.fields.map(({ value, problem }) => [value, problem !== undefined]), sent], [[['soon', true], [null, false]], []]);
    await request({ type: 'values', values: ['2026-01-31', null] });
    assert.deepEqual([form(), sent], [undefined, ["SELECT * FROM SHOP.V_SINCE(P_FROM => DATE'2026-01-31') LIMIT 1000"]]);
    // again, with what was entered last, and back without a change
    await request({ type: 'parameters' });
    assert.deepEqual(form()?.fields.map(({ value }) => value), ['2026-01-31', null]);
    await request({ type: 'cancel' });
    assert.deepEqual([form(), sent.length, shown().state], [undefined, 1, 'done']);

    await preview('CV_TREES.calculationview');
    assert.deepEqual(form(), { object: '_SYS_BIC."catalog-preview/CV_TREES"', fields: [{ name: 'IP_YEAR', type: 'INTEGER', value: '2026', box: 'none' }] });
    await request({ type: 'values', values: ['2026'] });
    assert.equal(sent.at(-1), `SELECT * FROM _SYS_BIC."catalog-preview/CV_TREES"(PLACEHOLDER."$$IP_YEAR$$" => '2026') LIMIT 1000`);

    await preview('hdi/CV_TREES.hdbcalculationview', 'scenario');
    assert.deepEqual(seen.messages, [], 'it is found');
    assert.deepEqual(form()?.fields.map(({ name, value }) => [name, value]), [['IP_KIND', 'oak\nelm']]);
    await request({ type: 'values', values: ['oak\nelm'] });
    assert.equal(sent.at(-1), `SELECT * FROM SHOP."app.preview::CV_TREES"(PLACEHOLDER."$$IP_KIND$$" => '''oak'', ''elm''') LIMIT 1000`);

    // a form without rows behind it closes the tab
    const count = tabs().length;
    await vscode.commands.executeCommand('hanasql.previewCatalogData', new CatalogNode(entry, parent, 'V', { label: 'V' }, { schema: 'SHOP', object: { ...view, schema: 'SHOP', name: 'V_SINCE' } }));
    assert.equal(tabs().length, count, 'the same object has one tab');
    assert.equal(sent.at(-1), sent[0], 'and reads again with the same values');
  }));

test('data preview: conditions and order go to the database, and the query goes on in a console', () =>
  withPreview('PREVIEW_FILTER', [], { execute: async (sql) => (sql.includes('FAIL') ? Promise.reject(Object.assign(new Error('broken'), { code: 7 })) : [fakeResult(['ID', 'NAME'], sql.includes('WHERE') ? 1 : 2, (i) => [`${i}`, 'x'])]) }, async ({ preview, sent, shown, request, messages }) => {
    await settings().update('preview.rowLimit', 2, vscode.ConfigurationTarget.Global);
    try {
      await preview('orders.hdbtable');
      const filters: FilterView[] = [{ column: 'NAME', operator: 'contains', value: "50% o'" }];
      const order: SortView[] = [{ column: 'ID', descending: true }];
      await request({ type: 'query', filters, order });
      const query = String.raw`SELECT * FROM SHOP.ORDERS WHERE UPPER(NAME) LIKE UPPER('%50\% o''%') ESCAPE '\' ORDER BY ID DESC LIMIT 2 WITH HINT(NO_USE_HEX_PLAN)`;
      assert.deepEqual([sent, shown().filters, shown().order, shown().limit], [['SELECT * FROM SHOP.ORDERS LIMIT 2', query], filters, order, 2]);
      await request({ type: 'query', filters: [{ column: 'NAME', operator: 'starts', value: '' }], order });
      assert.deepEqual([messages.at(-1)?.type, sent.length], ['problems', 2]);
      // the rows before stay, and the reason is shown
      await request({ type: 'query', filters: [{ column: 'NAME', operator: '=', value: 'FAIL' }], order: [] });
      assert.deepEqual([shown().state, shown().problem], ['failed', 'broken (7)']);
      await request({ type: 'query', filters, order });
      await preview('orders.hdbtable');
      assert.deepEqual([sent.at(-1), shown().state, tabs()], [query, 'done', ['ORDERS']], 'another preview of it keeps the conditions');

      await request({ type: 'openQuery' });
      const { document } = vscode.window.activeTextEditor!;
      assert.equal(document.uri.scheme, 'hanasql-console');
      assert.equal(document.getText().replace(/\s+/g, ' ').trim(), `${query.replace(/\s+/g, ' ')};`);
      assert.ok(document.lineCount > 3, 'it is formatted');
      assert.equal(sent.length, 5, 'nothing runs');
    } finally {
      await settings().update('preview.rowLimit', undefined, vscode.ConfigurationTarget.Global);
    }
  }));

test('data preview: a query can be cancelled, and a closed tab ends its session', () => {
  const sessions: SessionStandIn[] = [];
  let isSlow = true;
  let lost: Error | undefined;
  const runs: RunStandIn = {
    execute: () => {
      const error = lost;
      lost = undefined;
      return isSlow ? new Promise(() => undefined) : error ? Promise.reject(error) : Promise.resolve([fakeResult(['ID'], 1, () => ['1'])]);
    },
  };
  return withPreview('PREVIEW_CANCEL', [], runs, async ({ preview, shown, request, sent }) => {
    const running = preview('orders.hdbtable');
    await eventually(() => assert.equal(sent.length, 1));
    assert.equal(shown().state, 'running');
    // one query at a time
    await request({ type: 'query', filters: [], order: [] });
    assert.equal(sent.length, 1);
    await request({ type: 'cancel' });
    await running;
    assert.equal(shown().state, 'cancelled');
    isSlow = false;
    await request({ type: 'query', filters: [], order: [] });
    assert.deepEqual([shown().state, sessions.length, sessions.map(({ isClosed }) => isClosed)], ['done', 3, [false, true, false]]);
    // the database has ended the session: the next query opens another one
    lost = Object.assign(new Error('Connection closed by server'), { code: 'EHDBCLOSE' });
    await request({ type: 'query', filters: [], order: [] });
    assert.deepEqual([shown().state, sessions.length], ['done', 4]);
    await closeAll();
    await eventually(() => assert.equal(sessions[3].isClosed, true));
    assert.equal(sessions[0].isClosed, false, 'the catalog keeps its own');
  }, { sessions });
});

test('data preview: a privilege that is missing only for the rows is named in the tab', () =>
  withPreview('PREVIEW_DENIED', [], { execute: () => Promise.reject(Object.assign(new Error('insufficient privilege: Detailed info'), { code: 258 })) }, async ({ preview, shown }) => {
    await preview('orders.hdbtable');
    assert.deepEqual([shown().state, shown().problem], ['failed', 'The user TESTER of PREVIEW_DENIED has no SELECT privilege on SHOP.ORDERS.']);
  }).then(async () => {
    const edit = new vscode.WorkspaceEdit();
    edit.deleteFile(folder, { recursive: true });
    await vscode.workspace.applyEdit(edit);
    assert.equal(fs.existsSync(folder.fsPath), false);
  }));
