/**
 * The import of a CSV file into a table (docs/specs/connectivity/data-import.md) in a running extension host: the form, the
 * questions, the transaction, and what is left after a failure or a cancellation. The driver gives a client of the test,
 * so no case needs a system.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { readConnections } from '../../src/connectivity/connection-settings';
import type { CatalogObject } from '../../src/connectivity/catalog-objects';
import type { ImportOptions, Matches } from '../../src/connectivity/data-import';
import type { ImportView } from '../../src/connectivity/import-protocol';
import { CatalogNode } from '../../src/connectivity/vscode-catalog-tree';
import type { ViewNode } from '../../src/connectivity/vscode-connection-view';
import { importRequest, onImportMessage } from '../../src/connectivity/vscode-data-import';
import { sessionSchemaIndex } from '../../src/sql/providers';
import { catalogStandIn, SHOP, type CatalogContent } from '../helpers/catalog-stand-in';
import { fakeResult, type RunStandIn, type SessionStandIn } from '../helpers/hdb-client';
import { withDriver, type Logins } from './driver';
import { eventually, remove, test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';

const root = vscode.workspace.workspaceFolders![0].uri;
const folder = vscode.Uri.joinPath(root, 'catalog-import');
const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql');
const FILES: Readonly<Record<string, string>> = {
  'orders.hdbtable': 'COLUMN TABLE "ORDERS" ("ID" BIGINT)',
  'open.hdbview': 'VIEW "V_OPEN" AS SELECT "ID" FROM "ORDERS"',
};
const ORDERS: CatalogObject = { kind: 'table', schema: 'SHOP', name: 'ORDERS', type: 'COLUMN' };
const INSERT = 'INSERT INTO SHOP.ORDERS (ID, REGION, "Customer") VALUES (?, ?, ?)';

interface Own {
  readonly seen: Prompts;
  /** The rows of all batches. */
  readonly rows: (readonly unknown[])[];
  /** What the page got. */
  readonly views: ImportView[];
  readonly last: () => ImportView;
  /** Starts the import with what the form shows, and other choices. */
  readonly submit: (options?: Partial<ImportOptions>, matches?: Matches) => Promise<void>;
  readonly ofNode: (object?: CatalogObject) => Promise<void>;
  readonly ofFile: (file: string) => Promise<void>;
  /** Writes the file that the dialog gives from now on. */
  readonly write: (content: string | Buffer) => void;
  /** What the dialog gives. */
  chosen: vscode.Uri | undefined;
  readonly dialogs: vscode.OpenDialogOptions[];
}

let isReady: Promise<void> | undefined;
const prepared = (): Promise<void> =>
  (isReady ??= (async () => {
    await vscode.extensions.getExtension('l1asis.sap-hana-dev-tools')!.activate();
    for (const [name, text] of Object.entries(FILES)) await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, name), Buffer.from(text));
    await eventually(() => assert.equal(sessionSchemaIndex()!.index.keysUnder(folder.toString()).length, Object.keys(FILES).length));
  })());

const tabs = (): string[] => vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter(({ input }) => input instanceof vscode.TabInputWebview && input.viewType.endsWith('hanasql.import')).map(({ label }) => label);
/** The tabs are known a moment after they open or close. */
const tabsAre = (...expected: string[]): Promise<void> => eventually(() => assert.deepEqual(tabs(), expected));
const window = vscode.window as unknown as Record<string, unknown>;

interface Setup {
  readonly answers?: Answer[];
  readonly runs?: Partial<RunStandIn>;
  readonly sessions?: SessionStandIn[];
  readonly role?: 'development' | 'productive';
  readonly database?: CatalogContent;
}

/** Every case has a connection of its own, and a folder for its file. */
async function withImport(connection: string, { answers = [], runs = {}, sessions, role = 'development', database = SHOP }: Setup, body: (own: Own) => Promise<void>): Promise<Prompts & Logins> {
  await prepared();
  const setting = { name: connection, host: `${connection.toLowerCase()}.test`, port: 30015, user: 'TESTER', role };
  await settings().update('connections', [setting], vscode.ConfigurationTarget.Global);
  await settings().update('defaultConnection', connection, vscode.ConfigurationTarget.Global);
  const [read] = readConnections({ user: [setting], workspace: undefined }, true);
  const entry = { ...read, connection: read.connection! };
  // outside of the workspace, where VS Code does not watch the file
  const source = fs.mkdtempSync(path.join(os.tmpdir(), 'hanasql-import-'));
  const rows: (readonly unknown[])[] = [];
  const views: ImportView[] = [];
  const listener = onImportMessage((message) => message.type === 'import' && views.push(message));
  const { showOpenDialog } = window;
  const standIn: RunStandIn = {
    execute: async () => [fakeResult(['ID'], 1, () => ['1'])],
    ...runs,
    batch: async (sql, given) => {
      await runs.batch?.(sql, given);
      rows.push(...given);
    },
  };
  try {
    return await withDriver(
      () =>
        answering(['Correct-Horse-9', ...answers], async (seen) => {
          const parent: ViewNode = { item: Object.assign(new vscode.TreeItem('P'), { id: 'p' }) };
          const own: Own = {
            seen,
            rows,
            views,
            last: () => views.at(-1)!,
            submit: (options = {}, matches = views.at(-1)!.matches) => importRequest({ type: 'submit', options: { ...views.at(-1)!.options, ...options }, matches }),
            ofNode: async (object = ORDERS) => void (await vscode.commands.executeCommand('hanasql.importCatalogData', new CatalogNode(entry, parent, 'O', { label: 'O' }, { schema: object.schema, object }))),
            ofFile: async (file) => {
              const uri = vscode.Uri.joinPath(folder, file);
              await vscode.commands.executeCommand('hanasql.importData', uri, [uri]);
            },
            write: (content) => {
              own.chosen = vscode.Uri.file(path.join(source, 'orders.csv'));
              fs.writeFileSync(own.chosen.fsPath, content);
            },
            chosen: undefined,
            dialogs: [],
          };
          window.showOpenDialog = async (options: vscode.OpenDialogOptions) => (own.dialogs.push(options), own.chosen && [own.chosen]);
          await body(own);
        }),
      undefined,
      catalogStandIn({ ...database, currentSchema: 'SHOP' }),
      undefined,
      standIn,
      sessions,
    );
  } finally {
    window.showOpenDialog = showOpenDialog;
    listener.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    remove(source);
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Global);
    await settings().update('defaultConnection', undefined, vscode.ConfigurationTarget.Global);
  }
}

test('data import: the rows of a file go into the table of a design-time file, in one transaction', async () => {
  const sessions: SessionStandIn[] = [];
  const { messages } = await withImport('IMPORT_TABLE', { answers: ['Preview Data'], sessions }, async ({ ofFile, ofNode, write, submit, rows, views, last, dialogs }) => {
    write(`id;Region;customer;More\n${Array.from({ length: 12_000 }, (_, i) => `${i};EU;;x`).join('\n')}\n`);
    await ofFile('orders.hdbtable');
    const { object, connection, role, file, options, sources, matches, others, canReplace, state } = last();
    assert.deepEqual([views.length, object, connection, role, file, state], [1, 'SHOP.ORDERS', 'IMPORT_TABLE', 'development', 'orders.csv', 'ready']);
    assert.deepEqual([options, sources, matches, others, canReplace], [{ delimiter: ';', encoding: 'utf-8', nullText: '', header: true, mode: 'insert' }, ['id', 'Region', 'customer', 'More'], [0, 1, 2, null, null], [], true]);
    assert.deepEqual(last().columns.map(({ name, key, needed }) => [name, key, needed]), [['ID', true, false], ['REGION', true, true], ['Customer', false, false], ['AMOUNT', false, false], ['WEIGHT', false, false]]);
    assert.deepEqual(last().rows[0], ['0', 'EU', null, 'x']);
    assert.equal(dialogs[0].title, 'SAP HANA: Import into SHOP.ORDERS');
    await tabsAre('Import ORDERS');
    // the same table has one form
    await ofNode();
    assert.equal(views.length, 2);
    await tabsAre('Import ORDERS');
    assert.equal(sessions.length, 1, 'only the catalog was asked');
    await submit();
    assert.deepEqual([sessions.length, sessions[1].sent], [2, [`${INSERT} (5000)`, `${INSERT} (5000)`, `${INSERT} (2000)`, 'COMMIT']]);
    assert.deepEqual([rows.length, rows[11_999]], [12_000, ['11999', 'EU', null]]);
    await eventually(() => assert.equal(sessions[1].isClosed, true));
    await tabsAre();
    await eventually(() => assert.ok(sessions.some(({ sent }) => sent.some((sql) => /^SELECT \* FROM SHOP\.ORDERS\b/.test(sql)))));
  });
  assert.deepEqual(messages, ['SAP HANA: 12,000 rows were imported into SHOP.ORDERS.']);
});

test('data import: the form reads the file again with other options, and columns can be matched by hand', async () => {
  await withImport('IMPORT_OPTIONS', { answers: [undefined] }, async ({ ofNode, write, submit, rows, last }) => {
    // windows-1251
    write(Buffer.from([...Buffer.from('1,'), 0xc4, 0xe0, ...Buffer.from(',-\n2,'), 0xcd, 0xe5, ...Buffer.from(',3\n')]));
    await ofNode();
    assert.deepEqual([last().options.encoding, last().options.header, last().sources, last().matches], ['windows-1252', false, ['Column 1', 'Column 2', 'Column 3'], [0, 1, 2, null, null]]);
    const options: ImportOptions = { ...last().options, encoding: 'windows-1251', nullText: '-' };
    await importRequest({ type: 'options', options, matches: [0, 1, null, 2, null] });
    // the same columns keep what the user chose
    assert.deepEqual([last().rows, last().matches], [[['1', '\u0414\u0430', null], ['2', '\u041d\u0435', '3']], [0, 1, null, 2, null]]);
    await importRequest({ type: 'options', options: { ...options, header: true }, matches: [0, 1, null, 2, null] });
    assert.deepEqual([last().sources, last().rows.length, last().matches], [['1', '\u0414\u0430', 'Column 3'], 1, [null, null, null, null, null]]);
    await submit();
    assert.equal(last().problem, 'Choose the values for at least one column.');
    await submit({}, [0, null, null, null, null]);
    assert.equal(last().problem, 'This column needs a value: REGION.');
    await importRequest({ type: 'options', options, matches: last().matches });
    assert.equal(last().problem, undefined);
    await submit({ mode: 'upsert' }, [0, 1, null, 2, null]);
    assert.deepEqual(rows, [['1', '\u0414\u0430', null], ['2', '\u041d\u0435', '3']]);
  });
});

test('data import: a file with values that do not fit sends nothing, and another one can take its place', async () => {
  const sessions: SessionStandIn[] = [];
  await withImport('IMPORT_CHECK', { answers: [undefined], sessions }, async ({ ofNode, write, submit, rows, last, seen }) => {
    write('ID,REGION,Customer\n1,EU,x\n2,LONG,1\n3,EU\n');
    await ofNode();
    await submit();
    assert.equal(last().problem, '3 problems in the file. Nothing was sent.');
    assert.deepEqual(last().problems.map(({ line, column, value }) => [line, column, value]), [[2, 'Customer', 'x'], [3, 'REGION', 'LONG'], [4, undefined, undefined]]);
    assert.deepEqual([last().state, sessions.length, seen.messages], ['ready', 1, []]);
    write('ID,REGION,Customer\n');
    await ofNode();
    await submit();
    assert.deepEqual([last().problem, last().problems], ['The file has no rows.', []]);
    write('ID,REGION,Customer\n1,EU,4\n');
    await ofNode();
    assert.equal(last().problem, undefined);
    await submit();
    assert.deepEqual(rows, [['1', 'EU', '4']]);
  });
});

test('data import: a productive system and lost digits are asked for before a row is sent', async () => {
  const sessions: SessionStandIn[] = [];
  const { messages, details } = await withImport('IMPORT_ASKS', { answers: [undefined, 'Import', undefined], sessions, role: 'productive' }, async ({ ofNode, write, submit, rows, last }) => {
    write('ID,REGION,AMOUNT\n1,EU,1.50\n2,EU,1.239\n');
    await ofNode();
    await submit({ mode: 'upsert' });
    assert.deepEqual([last().state, last().problem, sessions.length], ['ready', undefined, 1]);
    await submit({ mode: 'upsert' });
    assert.deepEqual([rows, sessions[1].sent], [[['1', 'EU', '1.50'], ['2', 'EU', '1.239']], ['UPSERT SHOP.ORDERS (ID, REGION, AMOUNT) VALUES (?, ?, ?) WITH PRIMARY KEY (2)', 'COMMIT']]);
  });
  const question = 'Import 2 rows into SHOP.ORDERS on IMPORT_ASKS?';
  assert.deepEqual(messages, [question, question, 'SAP HANA: 2 rows were imported into SHOP.ORDERS.']);
  assert.equal(details[0], 'IMPORT_ASKS is a productive system. Rows with the same key are replaced.\n\n1 number has more digits than the column keeps, and the database cuts them. The first one: line 3, AMOUNT, 1.239.');
});

test('data import: masks that can replace values are asked for, unless their column is left out', async () => {
  const TABLE_COLUMNS = SHOP.views.TABLE_COLUMNS.map((row) => (row.TABLE_NAME === 'ORDERS' && row.COLUMN_NAME === 'Customer' ? { ...row, IS_MASKED: 'TRUE' } : row));
  const database = { ...SHOP, views: { ...SHOP.views, TABLE_COLUMNS } };
  const { messages, details } = await withImport('IMPORT_MASKS', { answers: [undefined, undefined, undefined], database }, async ({ ofNode, write, submit, rows, last }) => {
    write('ID,REGION,Customer\n1,EU,7\n');
    await ofNode();
    assert.deepEqual([last().user, last().columns.filter(({ masked }) => masked).map(({ name }) => name)], ['TESTER', ['Customer']]);
    await submit({ mode: 'upsert' });
    assert.deepEqual([rows, last().state], [[], 'ready']);
    // the values stay
    await submit({ mode: 'upsert' }, [0, 1, null, null, null]);
    await ofNode();
    // no value is replaced
    await submit();
    assert.deepEqual(rows, [['1', 'EU'], ['1', 'EU', '7']]);
  });
  const done = 'SAP HANA: 1 row was imported into SHOP.ORDERS.';
  assert.deepEqual([messages, details[0]], [['Import 1 row into SHOP.ORDERS on IMPORT_MASKS?', done, done], 'The user TESTER gets masks instead of the real values: Customer. If the file has them too, they replace the real values.']);
});

test('data import: a refused row is named in the form, or in a message when the form is hidden', async () => {
  const sessions: SessionStandIn[] = [];
  const refuse = async (_: string, rows: readonly (readonly unknown[])[]): Promise<void> => {
    if (rows.some(([id]) => id === '3')) throw Object.assign(new Error('inserted value too large'), { code: 274 });
  };
  const { messages } = await withImport('IMPORT_REFUSED', { answers: ['Show Form', undefined], runs: { batch: refuse }, sessions }, async ({ ofNode, write, submit, last, seen }) => {
    write('ID,REGION\n1,EU\n2,EU\n3,EU\n4,EU\n');
    await ofNode();
    const problem = 'Line 4: inserted value too large (274). Nothing was imported.';
    await submit();
    assert.deepEqual([last().problem, last().state, seen.messages], [problem, 'ready', []]);
    assert.deepEqual([sessions[1].sent.at(-1), sessions[1].sent.includes('COMMIT')], ['ROLLBACK', false]);
    await eventually(() => assert.equal(sessions[1].isClosed, true));
    await vscode.window.showTextDocument(vscode.Uri.joinPath(folder, 'orders.hdbtable'));
    const active = (): string | undefined => vscode.window.tabGroups.activeTabGroup.activeTab?.label;
    await eventually(() => assert.equal(active(), 'orders.hdbtable'));
    await submit();
    await eventually(() => assert.equal(active(), 'Import ORDERS'));
    write('ID,REGION\n5,EU\n');
    await ofNode();
    await submit();
  });
  assert.deepEqual(messages, ['SAP HANA: the import into SHOP.ORDERS: Line 4: inserted value too large (274). Nothing was imported.', 'SAP HANA: 1 row was imported into SHOP.ORDERS.']);
});

test('data import: cancelling closes the session without a commit, and a closed form lets the import go on', async () => {
  const sessions: SessionStandIn[] = [];
  let go: (() => void) | undefined;
  const runs: RunStandIn = { execute: async () => [], batch: () => new Promise((resolve) => (go = resolve)) };
  const { messages } = await withImport('IMPORT_CANCEL', { answers: [undefined], runs, sessions }, async ({ ofNode, write, submit, views, last }) => {
    write('ID,REGION\n1,EU\n');
    await ofNode();
    const cancelled = submit();
    await eventually(() => assert.ok(go));
    assert.equal(last().state, 'sending');
    // a form that is busy takes no other file
    const shown = views.length;
    await ofNode();
    assert.equal(views.length, shown);
    await importRequest({ type: 'cancel' });
    await cancelled;
    assert.deepEqual([last().state, last().problem], ['ready', 'The import was cancelled. Nothing was imported.']);
    assert.deepEqual([sessions.length, sessions[1].sent.includes('COMMIT')], [2, false]);
    await eventually(() => assert.equal(sessions[1].isClosed, true));
    go = undefined;
    const importing = submit();
    await eventually(() => assert.ok(go));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await tabsAre();
    go!();
    await importing;
    assert.equal(sessions[2].sent.at(-1), 'COMMIT');
  });
  assert.deepEqual(messages, ['SAP HANA: 1 row was imported into SHOP.ORDERS.']);
});

test('data import: no form opens without a file, for an empty file, or for a view', async () => {
  const { messages } = await withImport('IMPORT_NOTHING', {}, async (own) => {
    await own.ofNode();
    assert.equal(own.dialogs.length, 1);
    own.write('');
    await own.ofNode();
    await tabsAre();
    await own.ofFile('open.hdbview');
    await own.ofNode({ kind: 'view', schema: 'SHOP', name: 'V_OPEN', type: 'ROW' });
    assert.deepEqual([own.dialogs.length, own.views], [2, []]);
    // leaving the form
    own.write('ID,REGION\n1,EU\n');
    await own.ofNode();
    await tabsAre('Import ORDERS');
    await importRequest({ type: 'cancel' });
    await tabsAre();
  });
  assert.deepEqual(messages, ['SAP HANA: orders.csv is empty.', 'SAP HANA: open.hdbview defines no table of the workspace index.']);
  const edit = new vscode.WorkspaceEdit();
  edit.deleteFile(folder, { recursive: true });
  await vscode.workspace.applyEdit(edit);
});
