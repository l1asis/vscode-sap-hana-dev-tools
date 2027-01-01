/**
 * The export of a whole table or view (docs/specs/connectivity/data-export.md) in a running extension host: the form, the
 * query without a limit, the file, and what is left after a failure or a cancellation. The driver gives a client of the
 * test, so no case needs a system.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import * as vscode from 'vscode';
import { readConnections } from '../../src/connectivity/connection-settings';
import type { CatalogObject } from '../../src/connectivity/catalog-objects';
import { readOptions, type ExportOptions } from '../../src/connectivity/export-formats';
import type { ExportView, ResultsRequest, ToResults } from '../../src/connectivity/results-protocol';
import { CatalogNode } from '../../src/connectivity/vscode-catalog-tree';
import type { ViewNode } from '../../src/connectivity/vscode-connection-view';
import { exportRequest, onExportMessage } from '../../src/connectivity/vscode-data-export';
import type { SqlConnection, SqlRow } from '../../src/connectivity/sql';
import { sessionSchemaIndex } from '../../src/sql/providers';
import { catalogStandIn, column, placed, SHOP, table, type CatalogContent } from '../helpers/catalog-stand-in';
import { fakeResult, type RunStandIn, type SessionStandIn } from '../helpers/hdb-client';
import { withDriver, type Logins } from './driver';
import { eventually, pause, remove, test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';

const root = vscode.workspace.workspaceFolders![0].uri;
const folder = vscode.Uri.joinPath(root, 'catalog-export');
const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql');
const CSV = readOptions(undefined);
const COUNT = 'SELECT COUNT(*)';

const PEOPLE_KEY = { SCHEMA_NAME: 'SHOP', TABLE_NAME: 'PEOPLE' };
const CONTENT: CatalogContent = {
  ...SHOP,
  currentSchema: 'SHOP',
  access: { 'HR.SALARIES': 258 },
  views: {
    ...SHOP.views,
    TABLES: [...SHOP.views.TABLES, table('SHOP', 'Odd "table"'), table('SHOP', 'PEOPLE')],
    TABLE_COLUMNS: [...SHOP.views.TABLE_COLUMNS, ...placed([column(PEOPLE_KEY, 'ID', 'INTEGER'), column(PEOPLE_KEY, 'TAX_NO', 'NVARCHAR(20)', { IS_MASKED: 'TRUE' })])],
    VIEWS: [...SHOP.views.VIEWS, { SCHEMA_NAME: 'SHOP', VIEW_NAME: 'V_SINCE', VIEW_TYPE: 'ROW', COMMENTS: null, DEFINITION: null }],
    VIEW_PARAMETERS: [{ SCHEMA_NAME: 'SHOP', VIEW_NAME: 'V_SINCE', PARAMETER_NAME: 'P_FROM', DATA_TYPE_NAME: 'DATE', LENGTH: 10, SCALE: null, HAS_DEFAULT_VALUE: 'FALSE', POSITION: 1 }],
  },
};
const FILES: Readonly<Record<string, string>> = {
  'orders.hdbtable': 'COLUMN TABLE "ORDERS" ("ID" BIGINT)',
  'gone.hdbtable': 'COLUMN TABLE "GONE" ("ID" BIGINT)',
  'salaries.sql': 'CREATE COLUMN TABLE HR.SALARIES (ID BIGINT);\n',
  'read.hdbprocedure': 'PROCEDURE "P_READ" () LANGUAGE SQLSCRIPT AS\nBEGIN\n  SELECT * FROM "Odd ""table""";\nEND',
};
const ORDERS: CatalogObject = { kind: 'table', schema: 'SHOP', name: 'ORDERS' };
const V_SINCE: CatalogObject = { kind: 'view', schema: 'SHOP', name: 'V_SINCE', type: 'ROW' };

interface Own {
  readonly seen: Prompts;
  /** The queries of the exports. */
  readonly sent: string[];
  /** The forms as they were shown. */
  readonly forms: ExportView[];
  readonly request: (request: ResultsRequest) => Promise<void>;
  readonly submit: (options?: ExportOptions, ...values: (string | null)[]) => Promise<void>;
  /** From the Explorer, or at a name in the editor. */
  readonly ofFile: (file: string, name?: string) => Promise<void>;
  readonly ofNode: (object: CatalogObject) => Promise<void>;
  readonly dialogs: vscode.SaveDialogOptions[];
  /** What the dialog for the file gives; by default, the file that it suggests. */
  choose: (suggested: vscode.Uri) => vscode.Uri | undefined;
}

let isReady: Promise<void> | undefined;
const prepared = (): Promise<void> =>
  (isReady ??= (async () => {
    await vscode.extensions.getExtension('l1asis.sap-hana-dev-tools')!.activate();
    for (const [name, text] of Object.entries(FILES)) await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, name), Buffer.from(text));
    await eventually(() => assert.equal(sessionSchemaIndex()!.index.keysUnder(folder.toString()).length, Object.keys(FILES).length));
  })());

const tabs = (): string[] => vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter(({ input }) => input instanceof vscode.TabInputWebview && input.viewType.endsWith('hanasql.export')).map(({ label }) => label);
/** The tabs are known a moment after they open or close. */
const tabsAre = (...expected: string[]): Promise<void> => eventually(() => assert.deepEqual(tabs(), expected));
const window = vscode.window as unknown as Record<string, unknown>;

/** Every case has a connection of its own, and a folder for its files, which has to be without temporary ones at the end. */
async function withExport(connection: string, answers: Answer[], runs: RunStandIn, body: (own: Own, target: string) => Promise<void>, sessions?: SessionStandIn[]): Promise<Prompts & Logins> {
  await prepared();
  const setting = { name: connection, host: `${connection.toLowerCase()}.test`, port: 30015, user: 'TESTER', role: 'development' };
  await settings().update('connections', [setting], vscode.ConfigurationTarget.Global);
  await settings().update('defaultConnection', connection, vscode.ConfigurationTarget.Global);
  const [read] = readConnections({ user: [setting], workspace: undefined }, true);
  const entry = { ...read, connection: read.connection! };
  const target = path.join(root.fsPath, `exports-${connection}`);
  fs.mkdirSync(target);
  const sent: string[] = [];
  const forms: ExportView[] = [];
  const listener = onExportMessage((message: ToResults) => message.type === 'export' && forms.push(message));
  const { showSaveDialog } = window;
  const execute: RunStandIn['execute'] = (sql, values) => (sent.push(sql), runs.execute(sql, values));
  const catalog = catalogStandIn(CONTENT);
  // the count of an export comes as a query of its own
  const database: SqlConnection = { ...catalog, query: async (sql, values) => (sql.startsWith(COUNT) ? ((await execute(sql))[0] as SqlRow[]) : catalog.query(sql, values)) };
  try {
    const seen = await withDriver(
      () =>
        answering(['Correct-Horse-9', ...answers], async (prompts) => {
          const parent: ViewNode = { item: Object.assign(new vscode.TreeItem('P'), { id: 'p' }) };
          const own: Own = {
            seen: prompts,
            sent,
            forms,
            dialogs: [],
            request: exportRequest,
            submit: (options = CSV, ...values) => exportRequest({ type: 'exportData', options, values }),
            ofFile: async (file, name) => {
              const uri = vscode.Uri.joinPath(folder, file);
              if (name === undefined) return void (await vscode.commands.executeCommand('hanasql.exportData', uri, [uri]));
              const editor = await vscode.window.showTextDocument(uri);
              const at = editor.document.positionAt(editor.document.getText().indexOf(name) + 1);
              editor.selection = new vscode.Selection(at, at);
              await vscode.commands.executeCommand('hanasql.exportData');
            },
            ofNode: async (object) => void (await vscode.commands.executeCommand('hanasql.exportCatalogData', new CatalogNode(entry, parent, 'O', { label: 'O' }, { schema: object.schema, object }))),
            choose: (suggested) => vscode.Uri.file(path.join(target, path.basename(suggested.fsPath))),
          };
          window.showSaveDialog = async (options: vscode.SaveDialogOptions) => (own.dialogs.push(options), own.choose(options.defaultUri!));
          await body(own, target);
        }),
      undefined,
      database,
      undefined,
      { ...runs, execute },
      sessions,
    );
    assert.deepEqual(fs.readdirSync(target).filter((name) => name.endsWith('.part')), []);
    return seen;
  } finally {
    window.showSaveDialog = showSaveDialog;
    listener.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    remove(target);
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Global);
    await settings().update('defaultConnection', undefined, vscode.ConfigurationTarget.Global);
  }
}

test('data export: all rows of the table of a file, beyond the limit of a preview, with the options of the last export', () => {
  const sessions: SessionStandIn[] = [];
  return withExport('EXPORT_TABLE', [undefined, undefined], { execute: async () => [fakeResult(['ID', 'NAME'], 25_000, (i) => [`${i}`, i ? 'x' : null])] }, async ({ ofFile, ofNode, submit, sent, forms, dialogs }, target) => {
    await ofFile('orders.hdbtable');
    assert.deepEqual([forms.length, forms[0].object, forms[0].connection, forms[0].fields, sent], [1, 'SHOP.ORDERS', 'EXPORT_TABLE', [], []]);
    await tabsAre('Export ORDERS');
    // the first login of a profile writes to the state of the extension. About half a second later, VS Code puts that copy
    // back for a moment, without the options that were kept since then
    await pause(1500);
    // the same table has one form
    await ofNode(ORDERS);
    assert.equal(forms.length, 1);
    await tabsAre('Export ORDERS');
    await submit({ ...CSV, mark: false, delimiter: ';', nullText: '-' });
    assert.deepEqual(sent, ['SELECT * FROM SHOP.ORDERS']);
    const lines = fs.readFileSync(path.join(target, 'ORDERS.csv'), 'utf8').split('\r\n');
    assert.deepEqual([lines.length, ...lines.slice(0, 3), lines[25_000]], [25_002, 'ID;NAME', '0;-', '1;x', '24999;x']);
    await tabsAre();
    assert.deepEqual([sessions.length, sessions[0].isClosed], [2, false], 'the catalog keeps its own');
    await eventually(() => assert.equal(sessions[1].isClosed, true));
    await ofNode(ORDERS);
    assert.deepEqual([forms[1].options.delimiter, forms[1].options.nullText], [';', '-']);
    await submit({ ...CSV, format: 'xlsx' });
    assert.equal(fs.readFileSync(path.join(target, 'ORDERS.xlsx')).subarray(0, 2).toString(), 'PK');
    assert.deepEqual(dialogs.map(({ title }) => title), ['SAP HANA: Export as CSV', 'SAP HANA: Export as Excel Workbook']);
  }, sessions).then(({ messages }) => assert.deepEqual(messages, ['SAP HANA: 25,000 rows were exported to ORDERS.csv.', 'SAP HANA: 25,000 rows were exported to ORDERS.xlsx.']));
});

test('data export: a name that needs quotes, in the query, in the statements and in the name of the file', () =>
  withExport('EXPORT_NAMES', ['SHOP."Odd ""table"""', undefined, undefined], { execute: async () => [fakeResult(['a "b"'], 1, () => ["it's"])] }, async ({ ofFile, submit, sent, dialogs, seen }, target) => {
    const { showInputBox } = window;
    let start: string | undefined;
    window.showInputBox = (options: vscode.InputBoxOptions) => ((start = options.value), (showInputBox as typeof vscode.window.showInputBox)(options));
    try {
      await ofFile('read.hdbprocedure', 'Odd');
      await submit({ ...CSV, format: 'sql' });
      assert.deepEqual([start, sent], ['SHOP."Odd ""table"""', ['SELECT * FROM SHOP."Odd ""table"""']]);
      assert.equal(path.basename(dialogs[0].defaultUri!.fsPath), 'Odd _table_.sql');
      assert.equal(fs.readFileSync(path.join(target, 'Odd _table_.sql'), 'utf8'), `INSERT INTO SHOP."Odd ""table""" ("a ""b""") VALUES ('it''s');\n`);
      // without a table, the form stays
      await ofFile('read.hdbprocedure', 'Odd');
      await submit({ ...CSV, format: 'sql' });
      assert.deepEqual([dialogs.length, sent.length], [1, 1]);
      await tabsAre('Export Odd "table"');
    } finally {
      window.showInputBox = showInputBox;
    }
    assert.deepEqual(seen.messages, ['SAP HANA: 1 row was exported to Odd _table_.sql.']);
  }));

test('data export: the input parameters of a view, which the next form starts with', () =>
  withExport('EXPORT_VIEW', [undefined], { execute: async () => [fakeResult(['ID'], 2, (i) => [`${i}`])] }, async (own, target) => {
    const { ofNode, submit, request, sent, forms, dialogs } = own;
    const last = (): unknown[] => forms.at(-1)!.fields.map(({ name, value, problem }) => [name, value, problem !== undefined]);
    await ofNode(V_SINCE);
    assert.deepEqual(last(), [['P_FROM', '', false]]);
    await submit(CSV, 'soon');
    assert.deepEqual([last(), dialogs.length], [[['P_FROM', 'soon', true]], 0]);
    await tabsAre('Export V_SINCE');
    // the user leaves the dialog: the form stays, without the mark
    const { choose } = own;
    own.choose = () => undefined;
    await submit(CSV, '2026-01-31');
    assert.deepEqual([last(), sent], [[['P_FROM', '2026-01-31', false]], []]);
    await tabsAre('Export V_SINCE');
    own.choose = choose;
    await submit(CSV, '2026-01-31');
    assert.deepEqual([sent, fs.readFileSync(path.join(target, 'V_SINCE.csv'), 'utf8')], [["SELECT * FROM SHOP.V_SINCE(P_FROM => DATE'2026-01-31')"], '\ufeffID\r\n0\r\n1\r\n']);
    await ofNode(V_SINCE);
    assert.deepEqual(last(), [['P_FROM', '2026-01-31', false]]);
    await request({ type: 'cancel' });
    await tabsAre();
  }));

test('data export: the form and the message name the columns with masks', () =>
  withExport('EXPORT_MASKS', [undefined, undefined], { execute: async () => [fakeResult(['ID', 'TAX_NO'], 1, () => ['1', 'XXXX'])] }, async ({ ofNode, submit }) => {
    const masks: ToResults[] = [];
    const listener = onExportMessage((message) => message.type === 'masks' && masks.push(message));
    try {
      await ofNode(ORDERS);
      await submit();
      assert.deepEqual(masks, []);
      await ofNode({ ...ORDERS, name: 'PEOPLE' });
      await eventually(() => assert.deepEqual(masks, [{ type: 'masks', user: 'TESTER', columns: ['TAX_NO'] }]));
      await submit();
    } finally {
      listener.dispose();
    }
  }).then(({ messages }) => assert.deepEqual(messages, ['SAP HANA: 1 row was exported to ORDERS.csv.', 'SAP HANA: 1 row was exported to PEOPLE.csv. Masks instead of the real values: TAX_NO.'])));

test('data export: an object that is not there and a missing privilege open no form, or leave the old file', async () => {
  let error: Error & { code?: number } = Object.assign(new Error('insufficient privilege: Detailed info'), { code: 258 });
  const seen = await withExport('EXPORT_GONE', [], { execute: () => Promise.reject(error) }, async ({ ofFile, ofNode, submit }, target) => {
    await ofFile('gone.hdbtable');
    await ofFile('salaries.sql');
    assert.deepEqual(tabs(), []);
    const old = path.join(target, 'ORDERS.csv');
    fs.writeFileSync(old, 'old');
    const failing = async (object: CatalogObject): Promise<string> => {
      await ofNode(object);
      const failure = await submit().then(() => assert.fail('it did not fail'), (e: Error) => e.message);
      assert.equal(fs.readFileSync(old, 'utf8'), 'old');
      return failure;
    };
    assert.equal(await failing(ORDERS), 'the export of SHOP.ORDERS failed, and ORDERS.csv was not written: The user TESTER of EXPORT_GONE has no SELECT privilege on SHOP.ORDERS.');
    error = Object.assign(new Error('feature not supported'), { code: 7 });
    assert.match(await failing({ kind: 'view', schema: 'SHOP', name: 'ORDERS', type: 'OLAP' }), /was not written: feature not supported \(7\)\. An analytic view needs .* in an SQL console, and export its result\.$/);
  });
  assert.equal(seen.messages.length, 2);
  assert.match(seen.messages[0], /there is no table or view GONE on EXPORT_GONE/);
  assert.equal(seen.messages[1], 'SAP HANA: the user TESTER of EXPORT_GONE has no SELECT privilege on HR.SALARIES.');
});

test('data export: a long one counts its rows in a session of its own, and ends when the rest does not fit on the disk', async () => {
  const sessions: SessionStandIn[] = [];
  const steps: { readonly message: string; readonly increment?: number }[] = [];
  // about 70 MB, before the rows wait for the count
  const [early, long] = [1000, 'x'.repeat(70_000)];
  let counted = (): void => undefined;
  let isCounted = new Promise<void>((resolve) => (counted = resolve));
  const runs: RunStandIn = {
    execute: async (sql) => {
      if (sql.startsWith(COUNT)) {
        setTimeout(counted, 200);
        return [[{ N: 2000 }]];
      }
      return [
        {
          ...fakeResult(['A'], 2000, () => []),
          createArrayStream: () =>
            Readable.from(
              (async function* () {
                for (let i = 0; i < 2000; i += 100) {
                  if (i > early) await isCounted;
                  yield Array.from({ length: 100 }, () => [long]);
                }
              })(),
              { highWaterMark: 1 },
            ),
        },
      ];
    },
  };
  const { withProgress } = window;
  const { statfs } = fs.promises;
  let free = 1e12;
  window.withProgress = async (options: vscode.ProgressOptions, task: (progress: object, token: vscode.CancellationToken) => Promise<unknown>) =>
    options.location === vscode.ProgressLocation.Notification && options.title?.startsWith('Exporting')
      ? task({ report: (step: { readonly message: string }) => steps.push(step) }, new vscode.CancellationTokenSource().token)
      : (withProgress as typeof vscode.window.withProgress)(options, task as never);
  Object.assign(fs.promises, { statfs: async () => ({ blocks: 1e9, bavail: free, bsize: 1 }) });
  try {
    const seen = await withExport('EXPORT_LONG', [undefined], runs, async ({ ofNode, submit, sent }, target) => {
      await ofNode(ORDERS);
      await submit();
      assert.deepEqual(sent, ['SELECT * FROM SHOP.ORDERS', 'SELECT COUNT(*) AS N FROM SHOP.ORDERS']);
      assert.match(steps[0].message, /^[\d,]+ rows$/);
      const shares = steps.filter(({ message }) => /^1,\d{3} rows \([5-9]\d%\), less than a minute left$/.test(message));
      assert.ok(shares.length > 5, steps.map(({ message }) => message).join('\n'));
      assert.deepEqual([steps.at(-1)!.message, steps.every(({ increment = 0 }) => increment >= 0)], ['2,000 rows', true]);
      await eventually(() => assert.deepEqual(sessions.map(({ isClosed }) => isClosed), [false, true, true]));
      // the rest needs about 70 MB
      free = 1_000_000;
      isCounted = new Promise((resolve) => (counted = resolve));
      const file = path.join(target, 'ORDERS.csv');
      fs.writeFileSync(file, 'old');
      await ofNode(ORDERS);
      const failure = await submit().then(() => assert.fail('it did not fail'), (error: Error) => error.message);
      assert.match(failure, /^the export of SHOP\.ORDERS failed, and ORDERS\.csv was not written: the rest of the file needs about 0\.0\d+ GB, and its disk has only 0\.001 GB free\. Free some space, or choose another disk\.$/);
      assert.equal(fs.readFileSync(file, 'utf8'), 'old');
      await eventually(() => assert.deepEqual(sessions.map(({ isClosed }) => isClosed), [false, true, true, true, true]));
    }, sessions);
    assert.deepEqual(seen.messages, ['SAP HANA: 2,000 rows were exported to ORDERS.csv.']);
  } finally {
    window.withProgress = withProgress;
    Object.assign(fs.promises, { statfs });
  }
});

test('data export: cancelling ends the session and leaves the old file, before the first row and between two', async () => {
  const sessions: SessionStandIn[] = [];
  let isSlowQuery = true;
  const runs: RunStandIn = {
    execute: () =>
      isSlowQuery
        ? new Promise(() => undefined)
        : Promise.resolve([
            {
              ...fakeResult(['A'], 1_000_000, () => []),
              createArrayStream: () =>
                Readable.from(
                  (async function* () {
                    for (let i = 0; i < 15; i++) yield Array.from({ length: 100 }, () => ['x']);
                    await new Promise(() => undefined);
                  })(),
                  { highWaterMark: 1 },
                ),
            },
          ]),
  };
  const { withProgress } = window;
  const seen = await withExport('EXPORT_CANCEL', [], runs, async ({ ofNode, submit, sent }, target) => {
    const old = path.join(target, 'ORDERS.csv');
    fs.writeFileSync(old, 'old');
    for (const slow of [true, false]) {
      isSlowQuery = slow;
      await ofNode(ORDERS);
      const user = new vscode.CancellationTokenSource();
      window.withProgress = async (options: vscode.ProgressOptions, task: (progress: object, token: vscode.CancellationToken) => Promise<unknown>) =>
        options.location === vscode.ProgressLocation.Notification && options.title?.startsWith('Exporting') ? task({ report: () => undefined }, user.token) : (withProgress as typeof vscode.window.withProgress)(options, task as never);
      try {
        const exporting = submit();
        const count = sent.length;
        await eventually(() => assert.equal(sent.length, count + 1));
        assert.equal(fs.readdirSync(target).filter((name) => name.endsWith('.part')).length, 1);
        user.cancel();
        await exporting;
      } finally {
        window.withProgress = withProgress;
      }
      assert.equal(fs.readFileSync(old, 'utf8'), 'old');
      await eventually(() => assert.equal(sessions.at(-1)!.isClosed, true));
    }
    assert.equal(sessions.length, 3, 'one for the catalog, and one for each export');
  }, sessions);
  assert.deepEqual(seen.messages, []);
  const edit = new vscode.WorkspaceEdit();
  edit.deleteFile(folder, { recursive: true });
  await vscode.workspace.applyEdit(edit);
});
