/**
 * The catalog below a connection (docs/specs/connectivity/catalog.md §4, §5) in a running extension host, against a
 * catalog in memory. Most cases have a view of their own, because nothing gives the one of the extension.
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { BindingFiles } from '../../src/connectivity/binding-files';
import { readConnections, type Place } from '../../src/connectivity/connection-settings';
import { CatalogCommands } from '../../src/connectivity/vscode-catalog';
import { CatalogAccess } from '../../src/connectivity/vscode-catalog-access';
import { CatalogNode, CatalogTree } from '../../src/connectivity/vscode-catalog-tree';
import { ConnectionView, type ViewNode } from '../../src/connectivity/vscode-connection-view';
import type { PickedConnection } from '../../src/connectivity/vscode-connections';
import { sessionSchemaIndex } from '../../src/sql/providers';
import { BIG_TABLES, catalogStandIn, SHOP, type CatalogStandIn } from '../helpers/catalog-stand-in';
import { withDriver } from './driver';
import { eventually, test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';

const extension = vscode.extensions.getExtension('l1asis.sap-hana-dev-tools')!;
const root = vscode.workspace.workspaceFolders![0].uri;
const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql', root);
const DEV = { name: 'DEV', host: 'dev.test', port: 30015, user: 'TESTER', role: 'development' };

const picked = (setting: object, place: Place = 'user'): PickedConnection => {
  const [entry] = readConnections({ user: undefined, workspace: undefined, [place]: [setting] }, true);
  assert.ok(entry.connection, entry.problem);
  return { ...entry, connection: entry.connection };
};

interface Own {
  readonly database: CatalogStandIn;
  readonly view: ConnectionView;
  /** The logins so far. */
  readonly logins: () => number;
  /** What the next logins do. */
  login: () => Promise<CatalogStandIn | undefined>;
  /** Puts another connection into the settings. */
  replace(setting: object, place?: Place): void;
  run(command: string, node: ViewNode | vscode.Uri | undefined, answers?: Answer[], ...more: unknown[]): Promise<Prompts>;
  /** The node at the end of the labels, from **Catalog** on. */
  at(...labels: string[]): Promise<ViewNode>;
  /** The nodes below it, as `<label>|<description>`. */
  below(...labels: string[]): Promise<string[]>;
}

/** A view with the catalog alone, and its commands. */
async function withCatalog(body: (own: Own) => Promise<void>, setting: object = DEV, limits?: { idle: number; timeout: number }): Promise<void> {
  let entry = picked(setting);
  let logins = 0;
  const changed = new vscode.EventEmitter<void>();
  const connections = {
    entries: () => [entry],
    onDidChange: changed.event,
    anyFor: async () => entry,
    sessionOf: async () => {
      logins++;
      const session = await own.login();
      return session && { session, connection: entry.connection };
    },
  };
  const access = new CatalogAccess(connections, limits);
  const tree = new CatalogTree(extension.extensionUri, access, connections);
  const view = new ConnectionView(connections);
  view.add(tree);
  // the extension has registered the commands already
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const api = vscode.commands as unknown as Record<string, unknown>;
  const register = api.registerCommand;
  api.registerCommand = (name: string, handler: (...args: unknown[]) => unknown) => {
    handlers.set(name, handler);
    return new vscode.Disposable(() => undefined);
  };
  let commands: CatalogCommands;
  try {
    commands = new CatalogCommands(connections, access, tree, view, sessionSchemaIndex, () => undefined);
  } finally {
    api.registerCommand = register;
  }
  const labelOf = ({ item }: ViewNode): string => String(item.label);
  const own: Own = {
    database: catalogStandIn(SHOP),
    view,
    logins: () => logins,
    login: async () => own.database,
    replace: (next, place) => {
      entry = picked(next, place);
      changed.fire();
    },
    run: (command, node, answers = [], ...more) => answering(answers, () => handlers.get(`hanasql.${command}`)!(node, ...more)),
    at: async (...labels) => {
      let [node] = await view.getChildren(await view.nodeOf(entry));
      for (const label of labels) {
        const nodes = await view.getChildren(node);
        const found = nodes.find((n) => labelOf(n) === label);
        assert.ok(found, `${label} is not one of ${nodes.map(labelOf).slice(0, 20).join(', ')}`);
        node = found;
      }
      return node;
    },
    below: async (...labels) => (await view.getChildren(await own.at(...labels))).map((n) => `${labelOf(n)}|${typeof n.item.description === 'string' ? n.item.description : ''}`),
  };
  try {
    await body(own);
  } finally {
    [commands, view, tree, access, changed].forEach((d) => d.dispose());
  }
}

test('catalog: it opens a session only when the user expands it, and one for all nodes', () =>
  withCatalog(async ({ view, logins, below, at, database }) => {
    const [connection] = await view.getChildren();
    assert.equal(connection.item.collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
    assert.deepEqual((await view.getChildren(connection)).map(({ item }) => item.label), ['Catalog']);
    assert.equal(logins(), 0);

    // the first look of several nodes at once logs in once
    await Promise.all([below(), below()]);
    assert.deepEqual(await below(), ['TESTER|current schema', 'ARCHIVE|', 'BIG|', 'SHOP|', 'SHOP_100%|', '_SYS_BIC|', 'Public Synonyms|']);
    assert.deepEqual(await below('SHOP'), ['Tables|', 'Views|', 'Procedures|', 'Functions|', 'Libraries|', 'Sequences|', 'Synonyms|', 'Table Types|', 'Triggers|']);
    assert.deepEqual(await below('SHOP', 'Tables'), ['ORDERS|Orders of the shop', 'app.db::Customers|']);
    assert.deepEqual(await below('SHOP', 'Tables', 'ORDERS'), ['Columns|', 'Keys|', 'Indexes|', 'Triggers|']);
    assert.deepEqual(await below('SHOP', 'Tables', 'ORDERS', 'Columns'), [
      'ID|BIGINT · primary key · generated',
      'REGION|NVARCHAR(3) · primary key',
      'Customer|INTEGER',
      'AMOUNT|DECIMAL(15,2) · net',
      'WEIGHT|DECIMAL',
      'NOTE|NCLOB · hidden',
    ]);
    assert.deepEqual(await below('SHOP', 'Tables', 'ORDERS', 'Keys'), ['REGION, ID|primary key', 'U_NOTE|AMOUNT · unique', 'FK_CUSTOMER|Customer · → SHOP."app.db::Customers"']);
    assert.deepEqual(await below('SHOP', 'Tables', 'ORDERS', 'Triggers'), ['TR_ORDERS|on ORDERS']);
    assert.deepEqual(await below('SHOP', 'Procedures', 'P_CLOSE'), ['DAY|IN DATE · optional', 'ITEMS|IN "SHOP"."TT_ITEMS"', 'RESULT|OUT TABLE ("ID" BIGINT, "SUM" DECIMAL(15,2))', 'TOTAL|INOUT DECIMAL'], 'one sort alone has no group');
    assert.deepEqual(await below('SHOP', 'Functions', 'F_RATE'), ['Parameters|', 'Returns|']);
    assert.deepEqual(await below('SHOP', 'Libraries', 'L_TOOLS'), ['DIGITS|variable · private', 'ROUNDED|function · public']);
    assert.deepEqual(await below('SHOP', 'Synonyms'), ['SY_FAR|→ OTHER.SHOP.ORDERS', 'SY_HIDDEN|→ HR.SECRET', 'SY_ORDERS|→ SHOP.ORDERS', 'SY_TYPE|→ SHOP.TT_ITEMS']);
    assert.deepEqual(await below('SHOP', 'Synonyms', 'SY_ORDERS'), ['ORDERS|Orders of the shop']);
    assert.deepEqual(await below('SHOP', 'Synonyms', 'SY_ORDERS', 'ORDERS', 'Keys'), await below('SHOP', 'Tables', 'ORDERS', 'Keys'));
    assert.deepEqual([await below('SHOP', 'Synonyms', 'SY_FAR'), await below('SHOP', 'Synonyms', 'SY_HIDDEN')], [['In the database OTHER|'], ['You may not see its target|']]);
    assert.deepEqual(await below('ARCHIVE', 'Views'), ['No views|']);
    // the user sees the table, and none of its columns
    assert.deepEqual(await below('ARCHIVE', 'Tables', 'ORDERS'), ['You may not see its columns|']);
    assert.deepEqual(await below('Public Synonyms'), ['DUMMY|→ SYS.DUMMY']);

    // the view and its package, also for what belongs to the view
    assert.deepEqual(await below('_SYS_BIC', 'Views'), ['CV_SALES|shop.models', 'CV_SALES/olap|shop.models']);
    assert.match(String((await at('_SYS_BIC', 'Views', 'CV_SALES/olap')).item.tooltip), /^_SYS_BIC\.shop\.models\/CV_SALES\/olap\nolap view\nPackage shop\.models, view CV_SALES$/);

    const { length } = database.statements;
    await below('SHOP', 'Tables', 'ORDERS');
    assert.deepEqual([database.statements.length, logins()], [length, 1], 'what was read is kept');
  }));

test('catalog: a column with a mask is marked, also for the owner of the table', () =>
  withCatalog(async (own) => {
    const TABLE_COLUMNS = SHOP.views.TABLE_COLUMNS.map((row) => (row.TABLE_NAME === 'ORDERS' && ['ID', 'AMOUNT'].includes(String(row.COLUMN_NAME)) ? { ...row, IS_MASKED: 'TRUE' } : row));
    const database = catalogStandIn({ ...SHOP, user: 'SHOP', views: { ...SHOP.views, TABLE_COLUMNS, SCHEMAS: SHOP.views.SCHEMAS.map((row) => ({ ...row, SCHEMA_OWNER: row.SCHEMA_NAME })) } });
    own.login = async () => database;
    const columns = await own.below('SHOP', 'Tables', 'ORDERS', 'Columns');
    assert.deepEqual(columns.slice(0, 4), ['ID|BIGINT · primary key · generated · masked', 'REGION|NVARCHAR(3) · primary key', 'Customer|INTEGER', 'AMOUNT|DECIMAL(15,2) · masked · net']);
  }));

test('catalog: an object has the icon of its file type, and everything else a theme icon', () =>
  withCatalog(async ({ at }) => {
    const { languages } = extension.packageJSON.contributes as { languages: { id: string; icon?: { light: string; dark: string } }[] };
    const objects: [string, string, string][] = [
      ['Tables', 'ORDERS', 'hdbtable'],
      ['Views', 'V_OPEN', 'hdbview'],
      ['Procedures', 'P_CLOSE', 'hdbprocedure'],
      ['Functions', 'F_RATE', 'hdbfunction'],
      ['Libraries', 'L_TOOLS', 'hdblibrary'],
      ['Sequences', 'S_ORDERS', 'hdbsequence'],
      ['Synonyms', 'SY_ORDERS', 'hdbsynonym'],
      ['Table Types', 'TT_ITEMS', 'hdbtabletype'],
      ['Triggers', 'TR_ORDERS', 'hdbtrigger'],
    ];
    for (const [folder, name, id] of objects) {
      const { light, dark } = (await at('SHOP', folder, name)).item.iconPath as { light: vscode.Uri; dark: vscode.Uri };
      const file = languages.find((language) => language.id === id)!.icon!;
      const uri = (path: string): string => vscode.Uri.joinPath(extension.extensionUri, path).toString();
      assert.deepEqual([light.toString(), dark.toString()], [uri(file.light), uri(file.dark)], name);
      await Promise.all([light, dark].map((icon) => vscode.workspace.fs.stat(icon)));
    }
    const themeIcon = async (...labels: string[]): Promise<string | undefined> => {
      const { iconPath } = (await at(...labels)).item;
      assert.ok(iconPath === undefined || iconPath instanceof vscode.ThemeIcon, labels.join(' > '));
      return iconPath?.id;
    };
    assert.deepEqual(
      [await themeIcon(), await themeIcon('SHOP'), await themeIcon('Public Synonyms'), await themeIcon('SHOP', 'Tables')],
      ['book', 'symbol-namespace', 'references', undefined],
    );
    assert.deepEqual(
      [await themeIcon('SHOP', 'Tables', 'ORDERS', 'Columns', 'Customer'), await themeIcon('SHOP', 'Libraries', 'L_TOOLS', 'DIGITS'), await themeIcon('SHOP', 'Libraries', 'L_TOOLS', 'ROUNDED')],
      ['symbol-field', 'symbol-variable', 'symbol-function'],
    );
  }));

test('catalog: the schema of the HDI container comes first', () =>
  withCatalog(async ({ below }) => {
    assert.deepEqual((await below()).slice(0, 3), ['SHOP|HDI container', 'TESTER|current schema', 'ARCHIVE|']);
  }, { ...DEV, hdi: { container: 'SHOP' } }));

test('catalog: a schema with 10,000 tables loads page by page, and the database filters it', () =>
  withCatalog(async ({ below, at, run, database }) => {
    const rows = await below('BIG', 'Tables');
    assert.deepEqual([rows.length, rows[499], rows[500]], [501, 'T00499|', 'Load More…|']);
    const [more, sent] = [await at('BIG', 'Tables', 'Load More…'), database.statements.length];
    await Promise.all([run('loadMoreCatalog', more), run('loadMoreCatalog', more)]);
    assert.equal(database.statements.length, sent + 1, 'two clicks read one page');
    assert.deepEqual([(await below('BIG', 'Tables')).length, (await below('BIG', 'Tables'))[999]], [1001, 'T00999|']);

    const { prompts } = await run('filterCatalog', await at('BIG', 'Tables'), [String(BIG_TABLES - 1)]);
    assert.match(prompts[0], /\* stands for any characters/);
    assert.deepEqual(await below('BIG', 'Tables'), ['T09999|']);
    assert.deepEqual(await below('BIG', 'Views'), [`No views for the filter ${BIG_TABLES - 1}|`]);
    assert.ok((await below()).includes('BIG|filter: 9999'));
    assert.equal((await at('BIG', 'Tables')).item.contextValue, 'catalogFolderFiltered');
    await run('clearCatalogFilter', await at('BIG'));
    assert.equal((await below('BIG', 'Tables')).length, 501);
    assert.ok((await below()).includes('BIG|'));

    await run('filterCatalog', await at(), ['shop']);
    assert.deepEqual(await below(), ['SHOP|', 'SHOP_100%|', 'Public Synonyms|']);
    // leaving the box keeps the filter, and an empty text ends it
    await run('filterCatalog', await at(), [undefined]);
    assert.equal((await below()).length, 3);
    await run('filterCatalog', await at(), ['']);
    assert.equal((await below()).length, 7);
  }));

test('catalog: a login that fails or is cancelled is repeated only when the user asks for it', () =>
  withCatalog(async (own) => {
    const { below, at, logins, run, database } = own;
    own.login = async () => undefined;
    assert.deepEqual(await below(), ['Not connected|Select to try again']);
    own.login = async () => {
      throw new Error('DEV: the password is wrong');
    };
    assert.deepEqual([await below(), logins()], [['Not connected|Select to try again'], 1]);
    const retry = async (): Promise<void> => {
      const { command } = (await at('Not connected').catch(() => at('DEV: the password is wrong'))).item;
      assert.equal(command?.command, 'hanasql.refreshCatalog');
      await run('refreshCatalog', command.arguments![0] as ViewNode);
    };
    await retry();
    assert.deepEqual([await below(), logins()], [['DEV: the password is wrong|Select to try again'], 2]);
    own.login = async () => database;
    await retry();
    assert.equal((await below()).length, 7);

    // an error of the database is shown where it happens, and the rest stays
    await below('SHOP', 'Tables');
    database.failure = new Error('a made-up problem');
    assert.deepEqual(await below('SHOP', 'Views'), ['a made-up problem|Select to try again']);
    assert.equal((await below('SHOP', 'Tables')).length, 2);
    database.failure = undefined;
    await run('refreshCatalog', await at('SHOP'));
    assert.deepEqual([await below('SHOP', 'Views'), logins()], [['V_OPEN|'], 3]);
  }));

test('catalog: a lost session is opened again once, and an idle or outdated one is closed', () =>
  withCatalog(async (own) => {
    const { below, logins, replace, run, at } = own;
    let closed = 0;
    const session = (): CatalogStandIn => ({ ...catalogStandIn(SHOP), close: async () => void closed++ });
    const lost = Object.assign(new Error('Connection closed'), { code: 'EHDBCLOSE' });
    const first = session();
    own.login = async () => first;
    await below('SHOP', 'Tables');
    first.query = () => Promise.reject(lost);
    own.login = async () => session();
    assert.deepEqual([await below('SHOP', 'Views'), logins(), closed], [['V_OPEN|'], 2, 1]);

    // the new one is lost as well: no login after the other
    own.login = async () => ({ ...session(), query: () => Promise.reject(lost) });
    await eventually(() => assert.equal(closed, 2), 5000);
    await run('refreshCatalog', await at('SHOP'));
    const [failed] = await below('SHOP', 'Views');
    assert.match(failed, /^DEV: dev\.test:30015 answers, but not as a SAP HANA database/);
    assert.equal(logins(), 3);

    // a statement without an answer
    own.login = async () => ({ ...session(), query: () => new Promise(() => undefined) });
    await run('refreshCatalog', await at('SHOP'));
    assert.deepEqual(await below('SHOP', 'Views'), ['DEV: the database did not answer within 1 seconds.|Select to try again']);

    own.login = async () => session();
    await run('refreshCatalog', await at('SHOP'));
    await below('SHOP', 'Views');
    const before = closed;
    replace({ ...DEV, schema: 'SHOP' });
    await eventually(() => assert.equal(closed, before + 1), 200);
    await below();
    assert.equal(logins(), 6);
  }, DEV, { idle: 300, timeout: 1000 }));

test('catalog: the commands on an object', () =>
  withCatalog(async ({ at, run }) => {
    const copied = async (...labels: string[]): Promise<string> => {
      await run('copyCatalogName', await at(...labels));
      return vscode.env.clipboard.readText();
    };
    assert.equal(await copied('SHOP', 'Tables', 'app.db::Customers'), 'SHOP."app.db::Customers"');
    assert.equal(await copied('SHOP', 'Tables', 'ORDERS', 'Columns', 'Customer'), '"Customer"');
    assert.equal(await copied('SHOP_100%'), '"SHOP_100%"');
    assert.equal(await copied('Public Synonyms', 'DUMMY'), 'DUMMY');

    const { picks } = await run('generateCatalogStatement', await at('SHOP', 'Tables', 'ORDERS'), ['DELETE']);
    assert.ok(picks[0].some((row) => row.startsWith('SELECT|')));
    assert.match(vscode.window.activeTextEditor!.document.getText(), /DELETE FROM\s+SHOP\.ORDERS/);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');

    // the object of a file: the schema of the file wins over a file without one
    const folder = vscode.Uri.joinPath(root, 'catalog-source');
    const files = { 'customers.hdbtable': 'COLUMN TABLE "app.db::Customers" ("ID" INTEGER)', 'archive.sql': 'CREATE TABLE ARCHIVE.ORDERS (ID BIGINT);\n' };
    for (const [name, text] of Object.entries(files)) await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, name), Buffer.from(text));
    try {
      await eventually(() => assert.equal(sessionSchemaIndex()!.index.keysUnder(folder.toString()).length, 2));
      const opened = async (...labels: string[]): Promise<string> => {
        await run('openCatalogSource', await at(...labels));
        const { document, selection } = vscode.window.activeTextEditor!;
        return `${document.uri.path.split('/').pop()}: ${document.getText(selection)}`;
      };
      assert.equal(await opened('ARCHIVE', 'Tables', 'ORDERS'), 'archive.sql: ORDERS');
      assert.equal(await opened('SHOP', 'Tables', 'app.db::Customers'), 'customers.hdbtable: "app.db::Customers"');
      const { messages } = await run('openCatalogSource', await at('SHOP', 'Sequences', 'S_ORDERS'));
      assert.deepEqual(messages, ['SAP HANA: no file of the workspace defines S_ORDERS.']);
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      const edit = new vscode.WorkspaceEdit();
      edit.deleteFile(folder, { recursive: true });
      await vscode.workspace.applyEdit(edit);
    }
  }));

test('catalog: the extension reads with the application user of a service binding, and shows a definition read-only', async () => {
  const folder = vscode.Uri.joinPath(root, 'catalog-binding');
  const file = vscode.Uri.joinPath(folder, 'default-env.json');
  const credentials = { schema: 'SHOP', host: 'bound.test', port: '30115', user: 'SHOP_RT', password: 'app-Secret-1', hdi_user: 'SHOP_DT', hdi_password: 'deploy-Secret-1' };
  await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, '.gitignore'), Buffer.from('*\n'));
  await vscode.workspace.fs.writeFile(file, Buffer.from(JSON.stringify({ VCAP_SERVICES: { hana: [{ name: 'shop-db', label: 'hana', credentials }] } })));
  const setting = { name: 'BOUND', role: 'development', binding: { file: 'catalog-binding/default-env.json', service: 'shop-db' } };
  await settings().update('connections', [setting], vscode.ConfigurationTarget.Workspace);
  try {
    // as the extension reads it, whose session belongs to exactly this connection
    const files = new BindingFiles(() => [{ name: 'workspace', path: root.fsPath }]);
    const [read] = readConnections({ user: undefined, workspace: [setting] }, true, (ref, place) => files.service(ref, place));
    assert.ok(read.connection, read.problem);
    const entry: PickedConnection = { ...read, connection: read.connection };
    const parent: ViewNode = { item: Object.assign(new vscode.TreeItem('BOUND'), { id: 'bound' }) };
    const nodeOf = (name: string): CatalogNode => new CatalogNode(entry, parent, name, { label: name }, { schema: 'SHOP', object: { kind: name === 'F_RATE' ? 'function' : 'table', schema: 'SHOP', name } });
    const seen = await withDriver(
      () =>
        answering([], async () => {
          await vscode.commands.executeCommand('hanasql.openCatalogDefinition', nodeOf('ORDERS'));
          const { document } = vscode.window.activeTextEditor!;
          assert.deepEqual([document.uri.scheme, document.uri.path, document.languageId], ['hanasql-catalog', '/SHOP/ORDERS.sql', 'hanasql']);
          assert.ok(document.lineCount > 3, 'what the database wrote on one line is formatted');
          await vscode.commands.executeCommand('hanasql.openCatalogDefinition', nodeOf('F_RATE'));
          assert.match(vscode.window.activeTextEditor!.document.getText(), /^create function f_rate/, 'the text of an author stays');
        }),
      undefined,
      catalogStandIn(SHOP),
    );
    assert.deepEqual([seen.logins, seen.prompts, seen.messages], [['SHOP_RT:app-Secret-1@bound.test:30115'], [], []]);
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.deepEqual(vscode.languages.getDiagnostics().filter(([uri, found]) => uri.scheme === 'hanasql-catalog' && found.length), []);
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Workspace);
    const edit = new vscode.WorkspaceEdit();
    edit.deleteFile(folder, { recursive: true });
    await vscode.workspace.applyEdit(edit);
  }
});

test('catalog: the object of a file is selected in the view, also behind a filter or a page', () =>
  // takes the view from the extension until the window closes, so this is the last case of the file
  withCatalog(async (own) => {
    const { view, run, at, below, database } = own;
    // its node is below another one
    own.replace(DEV, 'workspace');
    const folder = vscode.Uri.joinPath(root, 'catalog-show');
    const uriOf = (name: string): vscode.Uri => vscode.Uri.joinPath(folder, name);
    const files = {
      'orders.hdbtable': 'COLUMN TABLE "ORDERS" ("ID" BIGINT)',
      'big.sql': 'CREATE TABLE BIG.T09000 (ID INTEGER);\nCREATE TABLE BIG.T00001 (ID INTEGER);\n',
      'gone.hdbsequence': 'SEQUENCE "S_GONE"',
    };
    for (const [name, text] of Object.entries(files)) await vscode.workspace.fs.writeFile(uriOf(name), Buffer.from(text));
    const registered = view.register();
    const tree = (view as unknown as { tree: vscode.TreeView<ViewNode> }).tree;
    const selected = (): Promise<string> => eventually(() => {
      assert.equal(tree.selection.length, 1);
      return String(tree.selection[0].item.id).split('/:catalog/')[1];
    });
    try {
      await eventually(() => assert.equal(sessionSchemaIndex()!.index.keysUnder(folder.toString()).length, 3));
      await run('filterCatalog', await at('SHOP'), ['nothing']);
      // two schemas have the table, and none of them is the one of the user
      const { picks, messages } = await run('showInCatalog', uriOf('orders.hdbtable'), ['SHOP'], [uriOf('orders.hdbtable')]);
      assert.deepEqual([picks[0], messages], [['ARCHIVE|', 'SHOP|Orders of the shop'], []]);
      assert.equal(await selected(), 'SHOP/table/ORDERS');
      assert.deepEqual(await below('SHOP', 'Tables'), ['No tables for the filter nothing|', 'ORDERS|Orders of the shop']);

      // the object at the cursor, whose page is not loaded
      const editor = await vscode.window.showTextDocument(uriOf('big.sql'));
      editor.selection = new vscode.Selection(0, 20, 0, 20);
      await run('showInCatalog', undefined);
      await eventually(async () => assert.equal(await selected(), 'BIG/table/T09000'));
      const rows = await below('BIG', 'Tables');
      assert.deepEqual(rows.slice(499), ['T00499|', 'T09000|', 'Load More…|']);
      assert.ok(database.statements.length < 20, 'the pages before it are not read');

      // the same file from the Explorer: its objects, and not the cursor
      await run('showInCatalog', uriOf('big.sql'), ['T00001'], [uriOf('big.sql')]);
      await eventually(async () => assert.equal(await selected(), 'BIG/table/T00001'));

      const gone = await run('showInCatalog', uriOf('gone.hdbsequence'), [], [uriOf('gone.hdbsequence')]);
      assert.deepEqual(gone.messages, ['SAP HANA: S_GONE is not in the catalog of DEV, or TESTER may not see it.']);
    } finally {
      registered.dispose();
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await vscode.commands.executeCommand('workbench.view.explorer');
      const edit = new vscode.WorkspaceEdit();
      edit.deleteFile(folder, { recursive: true });
      await vscode.workspace.applyEdit(edit);
    }
  }));
