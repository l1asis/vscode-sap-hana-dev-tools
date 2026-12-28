/** The catalog of a database: its queries and the mapping to the workspace index (docs/specs/connectivity/catalog.md §1–§3). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Catalog, catalogName, PAGE_SIZE, patternOf } from '../src/connectivity/catalog';
import { describeCatalogObject, typeOf, type CatalogDetails, type CatalogKind } from '../src/connectivity/catalog-objects';
import { SqlError } from '../src/connectivity/sql';
import { resolveOptions } from '../src/formatter/options';
import { generateStatements } from '../src/sql/statement-generator';
import { BIG_TABLES, catalogStandIn, SHOP } from './helpers/catalog-stand-in';

const shop = (container?: string): Catalog => new Catalog(catalogStandIn(SHOP), container);

async function details(kind: CatalogKind, name: string, schema = 'SHOP'): Promise<CatalogDetails> {
  const catalog = shop();
  const [object] = await catalog.find(kind, name, schema);
  assert.ok(object, `${kind} ${schema}.${name}`);
  return catalog.read(object);
}

const statement = (found: CatalogDetails, kind: string): string | undefined =>
  generateStatements(describeCatalogObject(found), resolveOptions({}, { tabSize: 2, insertSpaces: true, eol: '\n' }))
    .find((s) => s.kind === kind)
    ?.text.replace(/\s+/g, ' ');

test('catalog: the own schemas come first, and the filter runs in the database', async () => {
  assert.deepEqual((await shop('SHOP').schemas()).items, [{ name: 'SHOP', own: 'container' }, { name: 'TESTER', own: 'current' }, { name: 'ARCHIVE' }, { name: 'BIG' }, { name: 'SHOP_100%' }, { name: '_SYS_BIC' }]);
  // a container that the user does not see is no error
  assert.deepEqual((await shop('NOT_THERE').ownSchemas()), [{ name: 'TESTER', own: 'current' }]);
  const names = async (filter: string): Promise<string[]> => (await shop('SHOP').schemas({ filter })).items.map(({ name }) => name);
  assert.deepEqual(await names('shop'), ['SHOP', 'SHOP_100%']);
  assert.deepEqual(await names('0%'), ['SHOP_100%'], 'a % stands for itself');
  assert.deepEqual(await names('s*c'), ['_SYS_BIC'], 'a * stands for any characters');
  assert.deepEqual(await names('_'), ['SHOP_100%', '_SYS_BIC']);
  assert.deepEqual(await names('nothing'), []);
  assert.equal(patternOf('a\\b%c_*d'), '%a\\\\b\\%c\\_%d%');
});

test('catalog: a schema with 10,000 tables comes in pages, each table once', async () => {
  const connection = catalogStandIn(SHOP);
  const catalog = new Catalog(connection);
  const names: string[] = [];
  let after: string | undefined;
  let pages = 0;
  do {
    const page = await catalog.objects('table', 'BIG', { after });
    assert.ok(page.items.length <= PAGE_SIZE);
    names.push(...page.items.map(({ name }) => name));
    after = page.next;
    pages++;
  } while (after !== undefined);
  assert.deepEqual([names.length, new Set(names).size, pages], [BIG_TABLES, BIG_TABLES, BIG_TABLES / PAGE_SIZE]);
  assert.ok(connection.statements.every(({ sql }) => sql.endsWith(` LIMIT ${PAGE_SIZE + 1}`)));
  const filtered = await catalog.objects('table', 'BIG', { filter: 't0999' });
  assert.deepEqual([filtered.items.length, filtered.next], [10, undefined]);
});

test('catalog: each kind has its own list, and what a user does not see is missing', async () => {
  const catalog = shop();
  const names = async (kind: CatalogKind, schema = 'SHOP'): Promise<string[]> => (await catalog.objects(kind, schema)).items.map(({ name }) => name);
  assert.deepEqual(await names('table'), ['ORDERS', 'app.db::Customers']);
  assert.deepEqual(await names('tableType'), ['TT_ITEMS']);
  assert.deepEqual(await names('view', '_SYS_BIC'), ['shop.models/CV_SALES', 'shop.models/CV_SALES/olap']);
  assert.deepEqual(await names('trigger'), ['TR_ORDERS'], 'without those of the database');
  assert.deepEqual(await names('table', 'NOT_THERE'), []);
  assert.deepEqual((await catalog.objects('synonym', 'SHOP', { filter: 'far' })).items[0].target, { schema: 'SHOP', object: 'ORDERS', type: 'TABLE', database: 'OTHER' });
  assert.deepEqual((await catalog.find('table', 'ORDERS')).map(({ schema }) => schema), ['ARCHIVE', 'SHOP']);
  assert.deepEqual((await catalog.objects('table', 'SHOP')).items[0], { kind: 'table', schema: 'SHOP', name: 'ORDERS', comment: 'Orders of the shop', type: 'COLUMN' });
});

test('catalog: a table becomes an object of the workspace index', async () => {
  const { object, indexes, triggers } = await details('table', 'ORDERS');
  assert.deepEqual(object.columns, [
    { name: 'ID', type: 'BIGINT', key: true, notNull: true, generated: true },
    { name: 'REGION', type: 'NVARCHAR(3)', key: true, notNull: true },
    { name: 'Customer', type: 'INTEGER', key: false, notNull: false },
    { name: 'AMOUNT', type: 'DECIMAL(15,2)', key: false, notNull: false, comment: 'net' },
    { name: 'WEIGHT', type: 'DECIMAL', key: false, notNull: false },
    { name: 'NOTE', type: 'NCLOB', key: false, notNull: false, hidden: true },
  ]);
  assert.deepEqual([object.primaryKey, object.uniqueKeys, object.comment], [['REGION', 'ID'], [['AMOUNT']], 'Orders of the shop']);
  assert.deepEqual(object.relations?.map(({ kind, name, target, sourceColumns, targetColumns, onDelete }) => ({ kind, name, target, sourceColumns, targetColumns, onDelete })), [
    { kind: 'foreign-key', name: 'FK_CUSTOMER', target: { schema: 'SHOP', name: 'app.db::Customers' }, sourceColumns: ['Customer'], targetColumns: ['ID'], onDelete: 'CASCADE' },
  ]);
  assert.deepEqual(indexes, [
    { name: '', kind: 'primary', columns: ['REGION', 'ID'] },
    { name: 'A_CUSTOMER', kind: 'index', columns: ['Customer'] },
    { name: 'U_NOTE', kind: 'unique', columns: ['AMOUNT'] },
  ]);
  assert.deepEqual(triggers.map(({ name }) => name), ['TR_ORDERS']);
  const spaced = (await details('table', 'app.db::Customers')).object;
  assert.deepEqual([spaced.namespace, spaced.name], ['app.db', 'Customers']);
});

test('catalog: the parameters and results of routines, with their table types', async () => {
  const { object, others } = await details('procedure', 'P_CLOSE');
  assert.deepEqual(object.parameters?.map(({ name, mode, type, hasDefault }) => [name, mode, type, hasDefault]), [
    ['DAY', 'IN', 'DATE', true],
    ['ITEMS', 'IN', '"SHOP"."TT_ITEMS"', false],
    ['RESULT', 'OUT', 'TABLE ("ID" BIGINT, "SUM" DECIMAL(15,2))', false],
    ['TOTAL', 'INOUT', 'DECIMAL', false],
  ]);
  assert.deepEqual(others.map(({ kind, schema, name, columns }) => [kind, schema, name, columns?.map((c) => c.name)]), [['tableType', 'SHOP', 'TT_ITEMS', ['ORDER_ID', 'ITEM']]]);

  const table = (await details('function', 'F_BY_DAY')).object;
  assert.deepEqual([table.returns, table.returnTableType, table.columns?.map((c) => c.name), table.parameters?.map((p) => p.name)], ['TABLE', { schema: 'SHOP', name: 'TT_ITEMS' }, ['ORDER_ID', 'ITEM'], ['DAY']]);
  const scalar = await details('function', 'F_RATE');
  assert.deepEqual([scalar.object.returns, scalar.returns, scalar.object.columns], ['DECIMAL(9,4)', [{ name: 'RATE', type: 'DECIMAL(9,4)' }], undefined]);

  const tools = (await details('library', 'L_TOOLS')).object;
  assert.deepEqual([tools.members?.map(({ kind, name, access }) => [kind, name, access]), tools.variables?.map(({ name, access }) => [name, access])], [[['function', 'ROUNDED', 'PUBLIC']], [['DIGITS', 'PRIVATE']]]);
});

test('catalog: the view of a package in _SYS_BIC keeps its whole name', async () => {
  const { object } = await details('view', 'shop.models/CV_SALES', '_SYS_BIC');
  assert.deepEqual([object.namespace, object.name, object.parameters?.map(({ name, hasDefault }) => [name, hasDefault])], ['', 'shop.models/CV_SALES', [['P_YEAR', true]]]);
});

test('catalog: the statements of the generator work on the objects', async () => {
  assert.equal(statement(await details('table', 'ORDERS'), 'delete'), 'DELETE FROM SHOP.ORDERS WHERE REGION = ? AND ID = ?;');
  assert.match(statement(await details('table', 'ORDERS'), 'select')!, /^SELECT ID, REGION, "Customer", AMOUNT, WEIGHT FROM SHOP\.ORDERS;$/);
  assert.match(statement(await details('procedure', 'P_CLOSE'), 'call')!, /^CALL SHOP\.P_CLOSE\(DAY => \?, ITEMS => "<table>", RESULT => \?, TOTAL => \?\);$/);
  assert.match(statement(await details('function', 'F_BY_DAY'), 'select')!, /^SELECT ORDER_ID, ITEM FROM SHOP\.F_BY_DAY\(\?\);$/);
  assert.match(statement(await details('synonym', 'SY_ORDERS'), 'select')!, /FROM SHOP\.SY_ORDERS;$/);
  assert.equal(statement(await details('synonym', 'SY_FAR'), 'select'), undefined, 'the columns in another database are not known');
});

test('catalog: a synonym leads to its target, when the user sees it', async () => {
  const catalog = shop();
  const target = async (name: string): Promise<string | undefined> => {
    const [found] = await catalog.find('synonym', name, 'SHOP');
    const object = await catalog.targetOf(found);
    return object && `${object.kind} ${object.schema}.${object.name}`;
  };
  assert.deepEqual([await target('SY_ORDERS'), await target('SY_TYPE'), await target('SY_FAR'), await target('SY_HIDDEN')], ['table SHOP.ORDERS', 'tableType SHOP.TT_ITEMS', undefined, undefined]);
});

test('catalog: a definition comes from the procedure, or else from the view of its kind', async () => {
  const catalog = shop();
  const definition = async (kind: CatalogKind, name: string): Promise<string> => {
    const { text, generated } = await catalog.definition({ kind, schema: 'SHOP', name });
    return `${generated ? 'generated ' : ''}${text}`;
  };
  assert.match(await definition('table', 'ORDERS'), /^generated CREATE COLUMN TABLE/);
  assert.match(await definition('function', 'F_RATE'), /^create function f_rate/, 'the text of the author');
  assert.equal(await definition('view', 'V_OPEN'), 'CREATE VIEW SHOP.V_OPEN AS\nSELECT ID FROM SHOP.ORDERS');
  await assert.rejects(definition('procedure', 'P_CLOSE'), /does not show the definition of SHOP\.P_CLOSE.*CATALOG READ/);
  await assert.rejects(definition('sequence', 'S_ORDERS'), /does not show the definition/);
  await assert.rejects(definition('table', 'GONE'), /SHOP\.GONE does not exist any more/);

  const connection = catalogStandIn(SHOP);
  connection.failure = new SqlError(131, 'transaction rolled back by lock wait timeout');
  await assert.rejects(new Catalog(connection).definition({ kind: 'table', schema: 'SHOP', name: 'ORDERS' }), /lock wait/);
});

test('catalog: a database without the procedure for definitions (328)', async () => {
  const catalog = new Catalog(catalogStandIn({ ...SHOP, definitions: { 'SHOP.V_OPEN': 328 } }));
  assert.match((await catalog.definition({ kind: 'view', schema: 'SHOP', name: 'V_OPEN' })).text, /^CREATE VIEW SHOP\.V_OPEN AS/);
});

test('catalog: names are quoted where SQL needs it', () => {
  assert.deepEqual(
    [['SHOP', 'ORDERS'], ['SHOP', 'app.db::Customers'], ['_SYS_BIC', 'p/CV'], ['S', 'a"b'], ['PUBLIC', 'DUMMY']].map(([schema, name]) => catalogName({ schema, name })),
    ['SHOP.ORDERS', 'SHOP."app.db::Customers"', '_SYS_BIC."p/CV"', 'S."a""b"', 'DUMMY'],
  );
});

test('catalog: types as SQL writes them', () => {
  const type = (DATA_TYPE_NAME: string, LENGTH: number, SCALE: number | null): string => typeOf({ DATA_TYPE_NAME, LENGTH, SCALE });
  assert.deepEqual([type('INTEGER', 10, 0), type('VARBINARY', 5, null), type('DECIMAL', 5, 0), type('DECIMAL', 34, null), type('DECIMAL', 65535, 0), type('TIMESTAMP', 27, 7)], ['INTEGER', 'VARBINARY(5)', 'DECIMAL(5,0)', 'DECIMAL', 'DECIMAL', 'TIMESTAMP']);
});
