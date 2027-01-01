/**
 * The catalog of a connected database in the editor (docs/specs/connectivity/editor-catalog.md): the queries, the cache,
 * the names of a file, and what completion, hover, signature help and `HANA-LINT-415` make of them.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { Catalog, type CatalogKey } from '../src/connectivity/catalog';
import { CatalogCache, FileCatalog } from '../src/connectivity/editor-catalog';
import { SqlError } from '../src/connectivity/sql';
import { getSqlCompletions, getSqlHover, getSqlSignatureHelp } from '../src/sql/intellisense-core';
import { objectCard } from '../src/sql/workspace-intellisense';
import { BIG_TABLES, catalogStandIn, SHOP, type CatalogContent, type CatalogStandIn } from './helpers/catalog-stand-in';

const { views } = SHOP;
const table = (schema: string, name: string, columns: readonly string[], more: object = {}) => ({
  table: { ...views.TABLES[0], COMMENTS: null, SCHEMA_NAME: schema, TABLE_NAME: name, ...more },
  columns: columns.map((column, i) => ({ ...views.TABLE_COLUMNS[0], COMMENTS: null, IS_HIDDEN: 'FALSE', GENERATION_TYPE: null, SCHEMA_NAME: schema, TABLE_NAME: name, COLUMN_NAME: column, DATA_TYPE_NAME: 'INTEGER', POSITION: i + 1 })),
});
const synonym = (schema: string, name: string, toSchema: string, to: string) => ({ ...views.SYNONYMS[0], SCHEMA_NAME: schema, SYNONYM_NAME: name, OBJECT_SCHEMA: toSchema, OBJECT_NAME: to });
const MORE = [
  table('TESTER', 'NOTES', ['ID', 'BODY']),
  table('TESTER', 'STOCK', ['ID', 'QTY']),
  table('SHOP', 'STOCK', ['ID', 'PLACE']),
  table('SHOP', 'FLEX', ['ID'], { HAS_SCHEMA_FLEXIBILITY: 'TRUE' }),
  table('ARCHIVE', 'OLD_ITEMS', ['ID', 'YEAR']),
];
/** The shop with a few more tables, and public synonyms for its own objects. */
const CONTENT: CatalogContent = {
  ...SHOP,
  views: {
    ...views,
    TABLES: [...views.TABLES, ...MORE.map((t) => t.table)],
    TABLE_COLUMNS: [...views.TABLE_COLUMNS, ...MORE.flatMap((t) => t.columns)],
    SYNONYMS: [
      ...views.SYNONYMS,
      synonym('PUBLIC', 'OLD_ITEMS', 'ARCHIVE', 'OLD_ITEMS'),
      synonym('PUBLIC', 'STOCK', 'ARCHIVE', 'OLD_ITEMS'),
      synonym('TESTER', 'TWICE', 'SHOP', 'SY_ORDERS'),
      synonym('TESTER', 'ROUND_1', 'TESTER', 'ROUND_2'),
      synonym('TESTER', 'ROUND_2', 'TESTER', 'ROUND_1'),
    ],
  },
};

/** A cache with a database in memory, and what it told its host. */
function cacheOf(content: CatalogContent = CONTENT, container?: string) {
  const database: CatalogStandIn = catalogStandIn(content);
  const catalog = new Catalog(database, container);
  const seen = { changed: 0, refused: [] as string[], stopped: [] as unknown[], runs: 0 };
  const time = { now: 0 };
  /** `held`: the database answers only after it. */
  const session: { open: boolean; held?: Promise<void> } = { open: true };
  const cache = new CatalogCache(
    'DEV',
    {
      run: async (work) => {
        seen.runs++;
        await session.held;
        return session.open ? work(catalog) : undefined;
      },
      changed: () => void seen.changed++,
      refused: (error) => void seen.refused.push(error.message),
      stopped: (error) => void seen.stopped.push(error),
    },
    { together: 1, fresh: 1000 },
    () => time.now,
  );
  return { cache, database, seen, time, session };
}

const indexOf = (files: Readonly<Record<string, string>> = {}): SchemaIndex => {
  const index = new SchemaIndex();
  for (const [path, text] of Object.entries(files)) index.set(path, extractSchemaContent({ text, languageId: path.endsWith('.sql') ? 'hanasql' : path.split('.')[1], file: path, root: '', path }));
  index.markComplete();
  return index;
};

interface Place {
  readonly files?: Readonly<Record<string, string>>;
  readonly languageId?: string;
  readonly container?: string;
  readonly content?: CatalogContent;
}

/** What `look` gives once nothing is missing any more. */
async function settled<T>(text: string, { files, languageId = 'hanasql', container, content }: Place, certain: boolean, look: (database: FileCatalog, index: SchemaIndex) => T): Promise<T> {
  const { cache } = cacheOf(content, container);
  cache.start();
  const index = indexOf(files);
  for (;;) {
    const database = new FileCatalog(cache, { text, languageId }, certain);
    const found = look(database, index);
    if (!database.missing) return found;
    await cache.whenIdle();
  }
}

/** `code` without its `|`, and where that was. */
const cursor = (code: string): [string, number] => [code.replace('|', ''), code.indexOf('|')];

const completions = (code: string, place: Place = {}) => {
  const [text, offset] = cursor(code);
  return settled(text, place, false, (database, index) => getSqlCompletions(text, offset, { schemaIndex: index.withCatalog(database), database, languageId: place.languageId ?? 'hanasql' }));
};
/** The items of the database and of the files, as `<inserted> <detail>`. */
const offered = async (code: string, place?: Place): Promise<string[]> =>
  (await completions(code, place)).filter(({ detail }) => /· (?:DEV|[\w./]+\.\w+)$/.test(detail)).map(({ insertText, detail }) => `${insertText} ${detail}`);
const columns = async (code: string, place?: Place): Promise<string[]> => (await completions(code, place)).filter(({ kind }) => kind === 'field').map(({ insertText }) => insertText);

const hover = async (code: string, place: Place = {}): Promise<string | undefined> => {
  const [text, offset] = cursor(code);
  return settled(text, place, false, (database, index) => getSqlHover(text, offset, { schemaIndex: index.withCatalog(database), database })?.markdown);
};

/** The findings about unknown columns, as `<column>: <message>`. */
const findings = (text: string, place: Place = {}): Promise<string[]> =>
  settled(text, place, true, (database, index) => {
    const { languageId = 'hanasql' } = place;
    const found = analyzeDocument({ text, languageId, options: { schemaIndex: index, database: { index: index.withCatalog(database), connection: database.connection } } });
    return found.filter(({ ruleId }) => ruleId === 'HANA-LINT-415').sort((a, b) => a.start - b.start).map((d) => `${text.slice(d.start, d.end)}: ${d.message}`);
  });
const unknown = async (text: string, place?: Place): Promise<string[]> => (await findings(text, place)).map((line) => line.slice(0, line.indexOf(':')));

// ---- queries (§3) ----------------------------------------------------------------------------------------------------

test('editor catalog: the names of several schemas are read in one statement, their parts in one for each view', async () => {
  const database = catalogStandIn(CONTENT);
  const catalog = new Catalog(database);
  const keys: CatalogKey[] = [
    { schema: 'SHOP', name: 'ORDERS' },
    { schema: 'TESTER', name: 'NOTES' },
    { schema: 'SHOP', name: 'P_CLOSE' },
    { schema: 'SHOP', name: 'SY_FAR' },
    { schema: 'SHOP', name: 'NOTES' },
  ];
  const found = await catalog.named(keys);
  assert.equal(database.statements.length, 1);
  // ARCHIVE.ORDERS and SHOP.NOTES are not among them
  assert.deepEqual(found.map(({ kind, schema, name }) => `${kind} ${schema}.${name}`).sort(), ['procedure SHOP.P_CLOSE', 'synonym SHOP.SY_FAR', 'table SHOP.ORDERS', 'table TESTER.NOTES']);
  assert.equal(found.find(({ kind }) => kind === 'synonym')?.target?.database, 'OTHER');

  const described = await catalog.describe(found);
  // the columns, the keys and the flexible tables, and the two views of the procedure
  assert.equal(database.statements.length, 1 + 3 + 2);
  const [orders] = described.filter(({ details: { object } }) => object.name === 'ORDERS');
  const [read] = await catalog.find('table', 'ORDERS', 'SHOP');
  // the relations are for diagrams, which do not read the database
  const { relations, ...same } = (await catalog.read(read)).object;
  assert.equal(relations?.length, 1);
  assert.deepEqual(orders.details.object, same, 'the same object as in the view');
});

test('editor catalog: a list has the names that the text starts, also their last part', async () => {
  const catalog = new Catalog(catalogStandIn(CONTENT));
  const names = async (schema: string, typed: string): Promise<string[]> => (await catalog.starting(schema, typed)).objects.map(({ name }) => name).sort();
  assert.deepEqual(await names('SHOP', 'cust'), ['app.db::Customers']);
  assert.deepEqual(await names('_SYS_BIC', 'CV_'), ['shop.models/CV_SALES', 'shop.models/CV_SALES/olap']);
  assert.deepEqual(await names('SHOP', 'S_'), ['S_ORDERS'], 'an underscore stands for itself');
  assert.deepEqual(await names('PUBLIC', ''), ['OLD_ITEMS', 'STOCK'], 'without the synonyms of SYS');
  const big = await catalog.starting('BIG', '');
  assert.deepEqual([big.objects.length, big.more], [500, true]);
  assert.deepEqual((await catalog.starting('BIG', `T0${BIG_TABLES - 1}`)).more, false);
});

test('editor catalog: a database without flexible tables is asked for them once', async () => {
  const database = catalogStandIn({ ...CONTENT, unknownColumns: ['HAS_SCHEMA_FLEXIBILITY'] });
  const catalog = new Catalog(database);
  const found = await catalog.named([{ schema: 'SHOP', name: 'FLEX' }]);
  for (let i = 0; i < 2; i++) assert.deepEqual((await catalog.describe(found)).map(({ flexible }) => flexible), [false]);
  assert.equal(database.statements.filter(({ sql }) => sql.includes('HAS_SCHEMA_FLEXIBILITY')).length, 1);
});

// ---- the cache (§4) --------------------------------------------------------------------------------------------------

test('editor catalog: a lookup never waits, and names asked for together go into one query', async () => {
  const { cache, database, seen, session } = cacheOf();
  assert.equal(cache.named('SHOP', 'ORDERS'), undefined);
  assert.deepEqual([cache.busy, seen.runs], [false, 0], 'nothing is asked before the start');

  cache.start();
  await cache.whenIdle();
  const before = database.statements.length;
  for (const name of ['ORDERS', 'V_OPEN', 'NOT_THERE', 'ORDERS']) assert.equal(cache.named('SHOP', name), undefined);
  assert.equal(cache.busy, true);
  // a name that is read right now is not asked for again
  const { runs } = seen;
  let answer!: () => void;
  session.held = new Promise((resolve) => (answer = resolve));
  while (seen.runs === runs) await new Promise((resolve) => setTimeout(resolve, 1));
  assert.equal(cache.named('SHOP', 'ORDERS'), undefined);
  answer();
  await cache.whenIdle();
  assert.equal(database.statements.slice(before).filter(({ sql }) => sql.includes("'table' AS KIND")).length, 1);
  assert.deepEqual([cache.named('SHOP', 'ORDERS')?.length, cache.named('SHOP', 'NOT_THERE')], [1, []]);
  assert.equal(cache.busy, false, 'what is not there is kept as well');
  assert.deepEqual(cache.named('SHOP', '#SESSION'), [], 'a temporary table is never asked for');
});

test('editor catalog: an old answer counts until the new one is there, and only a changed object is told', async () => {
  const content = { ...CONTENT, views: { ...CONTENT.views } };
  const { cache, seen, time } = cacheOf(content);
  cache.start();
  cache.named('TESTER', 'NOTES');
  await cache.whenIdle();
  const told = seen.changed;
  const names = (): string[] | undefined => cache.named('TESTER', 'NOTES')?.[0].columns?.map(({ name }) => name);
  time.now = 1001;
  assert.deepEqual([names(), cache.busy], [['ID', 'BODY'], true]);
  await cache.whenIdle();
  assert.equal(seen.changed, told);

  (content.views as Record<string, unknown>).TABLE_COLUMNS = table('TESTER', 'NOTES', ['ID', 'BODY', 'TITLE']).columns;
  assert.deepEqual([names(), cache.busy], [['ID', 'BODY'], false]);
  time.now = 2002;
  assert.deepEqual(names(), ['ID', 'BODY']);
  await cache.whenIdle();
  assert.deepEqual([names(), seen.changed], [['ID', 'BODY', 'TITLE'], told + 1]);

  cache.clear();
  assert.equal(names(), undefined);
});

test('editor catalog: a complete list serves every longer text, and only the last list of a schema is read', async () => {
  const { cache, database } = cacheOf();
  cache.start();
  await cache.whenIdle();
  const sent = database.statements.length;
  assert.equal(cache.starting('TESTER', 'no').known, true, 'the current schema was read at the start');
  assert.equal(database.statements.length, sent);

  assert.deepEqual(cache.starting('BIG', 't'), { objects: [], known: false });
  await cache.whenIdle();
  const all = database.statements.length;
  // the first names stay as long as the longer list is read
  for (const typed of ['t0', 't09', 't099']) assert.deepEqual([cache.starting('BIG', typed).objects.length, cache.starting('BIG', typed).known], [500, false]);
  await cache.whenIdle();
  assert.equal(database.statements.length, all + 1);
  assert.deepEqual([cache.starting('BIG', 't099').objects.length, cache.starting('BIG', 't0999').known], [100, true]);
});

test('editor catalog: a refused statement is told once, and a lost session turns the catalog off', async () => {
  const { cache, database, seen, session } = cacheOf();
  cache.start();
  await cache.whenIdle();
  database.failure = new SqlError(258, 'insufficient privilege');
  cache.named('SHOP', 'ORDERS');
  await cache.whenIdle();
  assert.deepEqual([cache.named('SHOP', 'ORDERS'), cache.busy, seen.refused, cache.on], [undefined, false, ['insufficient privilege'], true]);

  database.failure = new Error('the connection is lost');
  cache.named('SHOP', 'V_OPEN');
  await cache.whenIdle();
  assert.deepEqual([cache.on, seen.stopped.map(String)], [false, ['Error: the connection is lost']]);
  const { runs } = seen;
  cache.named('SHOP', 'P_CLOSE');
  assert.deepEqual([cache.busy, seen.runs], [false, runs], 'nothing is asked until the next start');

  database.failure = undefined;
  session.open = false;
  cache.start();
  await cache.whenIdle();
  assert.deepEqual([cache.on, seen.stopped.length, seen.stopped[1]], [false, 2, undefined]);
});

test('editor catalog: an answer to a question from before a refresh is dropped', async () => {
  const { cache, seen } = cacheOf();
  cache.start();
  cache.named('SHOP', 'ORDERS');
  // the query runs already
  while (!seen.runs) await new Promise((resolve) => setTimeout(resolve, 1));
  cache.clear();
  await cache.whenIdle();
  assert.equal(cache.named('SHOP', 'ORDERS'), undefined);
  await cache.whenIdle(0);
  cache.stop();
  await cache.whenIdle();
  assert.deepEqual(seen.stopped, []);
});

// ---- names without a schema (§2) ----------------------------------------------------------------------------------------

test('editor catalog: a name without a schema is that of the current schema, the container or a public synonym', async () => {
  const names = (text: string, place: Place = {}) => columns(`${text.replace('*', '|')}`, place);
  assert.deepEqual(await names('SELECT * FROM stock'), ['ID', 'QTY'], 'the current schema, before the public synonym');
  assert.deepEqual(await names('SELECT * FROM old_items'), ['ID', 'YEAR'], 'the public synonym');
  assert.deepEqual(await names('SELECT * FROM stock', { container: 'SHOP' }), ['ID', 'QTY'], 'a script runs in the current schema');
  assert.deepEqual(await names('VIEW v AS SELECT * FROM stock', { container: 'SHOP', languageId: 'hdbview' }), ['ID', 'PLACE'], 'a file of the container');
  assert.deepEqual(await names('SET SCHEMA shop; SELECT * FROM stock'), ['ID', 'PLACE']);
  assert.deepEqual(await names('SET SCHEMA shop; SELECT * FROM notes'), [], 'the current schema does not count any more');
  assert.deepEqual(await names('SET SCHEMA shop; SELECT * FROM old_items'), ['ID', 'YEAR']);
  assert.deepEqual(await names('PROCEDURE p LANGUAGE SQLSCRIPT DEFAULT SCHEMA "SHOP" AS BEGIN SELECT * FROM stock; END', { languageId: 'hdbprocedure' }), ['ID', 'PLACE']);
});

test('editor catalog: a workspace file wins, and its synonym leads into the database', async () => {
  const files = { 'notes.hdbtable': 'COLUMN TABLE notes (id INTEGER, title NVARCHAR(10))' };
  assert.deepEqual(await columns('SELECT | FROM notes', { files }), ['ID', 'TITLE']);
  assert.deepEqual(await columns('SELECT | FROM notes'), ['ID', 'BODY']);
  // the target, and one that only the deployed synonym knows
  const synonyms = {
    'a.hdbsynonym': '{ "OLD": { "target": { "object": "OLD_ITEMS", "schema": "ARCHIVE" } } }',
    'b.hdbsynonym': '{ "TWICE": {} }',
  };
  assert.deepEqual(await columns('SELECT | FROM old', { files: synonyms }), ['ID', 'YEAR']);
  assert.deepEqual((await columns('SELECT | FROM twice', { files: synonyms })).slice(0, 2), ['ID', 'REGION']);
  assert.deepEqual(await columns('SELECT | FROM round_1'), [], 'a circle of synonyms ends');
});

// ---- completion (§5) ---------------------------------------------------------------------------------------------------

test('editor catalog: completion offers the objects and schemas of the database after those of the files', async () => {
  const files = { 'notes.hdbtable': 'COLUMN TABLE notes (id INTEGER)' };
  assert.deepEqual((await offered('SELECT * FROM |', { files })).filter((line) => !line.includes('_SYS')), [
    'NOTES table · 1 columns · notes.hdbtable',
    'STOCK table · DEV',
    'ROUND_1 synonym · DEV',
    'ROUND_2 synonym · DEV',
    'TWICE synonym · DEV',
    'OLD_ITEMS synonym · DEV',
    ...['ARCHIVE', 'BIG', 'SHOP', '"SHOP_100%"', 'TESTER'].map((name) => `${name} schema · DEV`),
  ]);
  assert.deepEqual(await offered('SELECT * FROM shop.o|'), ['ORDERS table · DEV']);
  assert.deepEqual(await offered('SELECT * FROM shop.cust|'), ['"app.db::Customers" table · DEV']);
  assert.deepEqual(await offered('SELECT * FROM "SHOP"."app|"'), ['"app.db::Customers" table · DEV']);
  assert.deepEqual(await offered('CALL shop.|'), ['P_CLOSE procedure · DEV']);
  assert.deepEqual(await offered('SELECT * FROM shop.f_|'), ['F_BY_DAY function · DEV'], 'a scalar function gives no table');
  assert.deepEqual(await offered('SELECT * FROM "_SYS_BIC".cv|'), ['"shop.models/CV_SALES" view · DEV', '"shop.models/CV_SALES/olap" view · DEV']);
  const [item] = (await completions('SELECT * FROM shop.o|')).filter(({ databaseObject }) => databaseObject);
  assert.deepEqual([item.databaseObject?.connection, item.documentation], ['DEV', '']);
});

test('editor catalog: completion offers the columns of a table of the database', async () => {
  assert.deepEqual(await columns('SELECT | FROM shop.orders'), ['ID', 'REGION', '"Customer"', 'AMOUNT', 'WEIGHT', 'NOTE']);
  assert.deepEqual(await columns('SELECT o.| FROM shop.sy_orders AS o JOIN notes AS n ON n.id = o.id'), ['ID', 'REGION', '"Customer"', 'AMOUNT', 'WEIGHT', 'NOTE']);
  assert.deepEqual(await columns('SELECT | FROM shop.sy_far'), [], 'another database');
});

// ---- hover and signature help (§6) ---------------------------------------------------------------------------------------

test('editor catalog: a card names the connection, and a column too', async () => {
  const card = await hover('SELECT * FROM shop.ord|ers');
  assert.match(card!, /^Orders of the shop\n/);
  assert.match(card!, /SHOP\.ORDERS/);
  assert.match(card!, /_Database table_ · connection DEV$/);
  assert.match((await hover('SELECT amo|unt FROM shop.orders'))!, /_Column of SHOP\.ORDERS_ · connection DEV$/);
  assert.match((await hover('SELECT * FROM no|tes', { files: { 'notes.hdbtable': 'COLUMN TABLE notes (id INTEGER)' } }))!, /_Workspace table_ · `notes\.hdbtable`$/);
  assert.equal(await hover('SELECT * FROM shop.not_|there'), undefined);
  // the members of a library come without their parameters
  const library = await settled('', {}, false, (database, index) => database.lookup({ schema: 'SHOP', name: 'L_TOOLS' }, false).map((o) => objectCard(index, o)));
  assert.match(library[0], /PUBLIC FUNCTION ROUNDED\n/);
});

test('editor catalog: signature help has the parameters of a routine of the database', async () => {
  const signature = async (code: string) => {
    const [text, offset] = cursor(code);
    return settled(text, {}, false, (database, index) => getSqlSignatureHelp(text, offset, { schemaIndex: index.withCatalog(database), database }));
  };
  const help = await signature('CALL shop.p_close(|');
  assert.deepEqual(help?.signatures.map(({ parameters }) => parameters.length), [4]);
  assert.match(help.signatures[0].documentation, /_Database procedure_ · connection DEV$/);
  assert.equal(await signature('CALL shop.not_there(|'), null);
});

// ---- the check (§7) ------------------------------------------------------------------------------------------------------

test('editor catalog: an unknown column of a table that only the database has is a finding', async () => {
  const [finding, ...more] = await findings('SELECT id, titel FROM notes;');
  assert.match(finding, /^titel: .+ The columns come from the database of the connection DEV\.$/);
  assert.deepEqual(more, []);
  assert.deepEqual(await unknown('SELECT o.amount, o.amuont FROM shop.orders AS o;'), ['amuont']);
  assert.deepEqual(await unknown('SELECT x FROM shop.sy_orders;'), ['x'], 'through a synonym');
  assert.deepEqual(await unknown('INSERT INTO shop.stock (id, qty) VALUES (1, 2);'), ['qty']);
  assert.deepEqual(await unknown('VIEW v AS SELECT qty, place FROM stock', { languageId: 'hdbview', container: 'SHOP' }), ['qty']);
  assert.deepEqual(await unknown('PROCEDURE p LANGUAGE SQLSCRIPT DEFAULT SCHEMA SHOP AS BEGIN SELECT qty FROM stock; END', { languageId: 'hdbprocedure' }), ['qty']);
});

test('editor catalog: a file wins over the database, and a difference is no finding', async () => {
  const files = { 'notes.hdbtable': 'COLUMN TABLE notes (id INTEGER, title NVARCHAR(10))' };
  assert.deepEqual(await findings('SELECT title FROM notes;', { files }), []);
  const [body, ...more] = await findings('SELECT body FROM notes;', { files });
  assert.match(body, /^body: /);
  assert.doesNotMatch(body, /database/);
  assert.deepEqual(more, []);
  // a file without a schema may have the newer version
  assert.deepEqual(await unknown('SELECT title FROM tester.notes;', { files }), []);
  // both in one query
  assert.deepEqual(await unknown('SELECT n.title, n.body, o.year, o.yaer FROM notes AS n, archive.old_items AS o;', { files }), ['body', 'yaer']);
});

test('editor catalog: the check is silent when the object is not certain', async () => {
  for (const [text, place] of [
    ['SELECT x FROM old_items;'],
    ['SET SCHEMA shop; SELECT x FROM stock;'],
    ["CONNECT other PASSWORD \"Secret-1\"; SELECT x FROM stock;"],
    ['CREATE PROCEDURE p LANGUAGE SQLSCRIPT DEFAULT SCHEMA shop AS BEGIN SELECT x FROM stock; END;'],
    ['CREATE TABLE notes (x INTEGER); SELECT x FROM notes;'],
    ['ALTER TABLE notes ADD (x INTEGER); SELECT x FROM notes;'],
    ['CREATE SYNONYM notes FOR shop.orders; SELECT x FROM notes;'],
    ['SELECT x FROM shop.flex;'],
    // the user sees none of its columns
    ['SELECT x FROM archive.orders;'],
    ['SELECT x FROM shop.sy_hidden;'],
    ['SELECT x FROM not_there;'],
    ['VIEW v AS SELECT x FROM stock', { languageId: 'hdbview' }],
    ['PROCEDURE p LANGUAGE SQLSCRIPT AS BEGIN SELECT x FROM stock; END', { languageId: 'hdbprocedure' }],
  ] as const satisfies readonly (readonly [string, Place?])[]) assert.deepEqual(await findings(text, place), [], text);
});

test('editor catalog: without a complete index or an answer the results are those without a connection', async () => {
  const { cache } = cacheOf();
  cache.start();
  const text = 'SELECT titel FROM notes;\nSELECT x FROM known;';
  const analyze = (index: SchemaIndex): string[] => {
    const database = new FileCatalog(cache, { text, languageId: 'hanasql' }, true);
    return analyzeDocument({ text, languageId: 'hanasql', options: { schemaIndex: index, database: { index: index.withCatalog(database), connection: 'DEV' } } }).map(({ ruleId, start }) => `${ruleId} ${start}`);
  };
  const index = indexOf({ 'known.hdbtable': 'COLUMN TABLE known (id INTEGER)' });
  const alone = analyzeDocument({ text, languageId: 'hanasql', options: { schemaIndex: index } }).map(({ ruleId, start }) => `${ruleId} ${start}`);
  assert.deepEqual(analyze(index), alone);
  while (cache.busy) {
    await cache.whenIdle();
    analyze(index);
  }
  assert.equal(analyze(index).length, alone.length + 1);
  index.markComplete(false);
  assert.equal(analyze(index).length, alone.length);

  // the index of the files is the same as before
  assert.deepEqual(index.resolveAll({ name: 'NOTES' }), []);
  const overlay = index.withCatalog(new FileCatalog(cache, { text, languageId: 'hanasql' }, false));
  assert.equal(overlay.resolveAll({ name: 'NOTES' }).length, 1);
  assert.deepEqual([overlay.version, overlay.complete, overlay.schemas()], [index.version, index.complete, index.schemas()]);
});

// ---- cross products (§7, performance-rules.md `HANA-PERF-023`) -------------------------------------------------------------

/** Three tables that no file declares. */
const MARKET: CatalogContent = {
  ...CONTENT,
  views: {
    ...CONTENT.views,
    ...(() => {
      const own = [table('TESTER', 'SALES', ['ID', 'REGION', 'AMOUNT']), table('TESTER', 'REGIONS', ['CODE', 'TITLE', 'AREA', 'PLACE']), table('SHOP', 'SETTINGS', ['NAME', 'VALUE']), table('TESTER', 'LOOSE', ['LID', 'WIDTH'], { HAS_SCHEMA_FLEXIBILITY: 'TRUE' })];
      const index = (schema: string, name: string, kind: string | null, ...columns: string[]) => columns.map((column, i) => ({ SCHEMA_NAME: schema, TABLE_NAME: name, INDEX_NAME: `${name}_${columns.join('_')}`, CONSTRAINT: kind, COLUMN_NAME: column, POSITION: i + 1 }));
      return {
        TABLES: [...CONTENT.views.TABLES, ...own.map((t) => t.table)],
        TABLE_COLUMNS: [...CONTENT.views.TABLE_COLUMNS, ...own.flatMap((t) => t.columns)],
        INDEX_COLUMNS: [...CONTENT.views.INDEX_COLUMNS, ...index('SHOP', 'SETTINGS', 'PRIMARY KEY', 'NAME'), ...index('TESTER', 'REGIONS', 'UNIQUE', 'AREA', 'PLACE'), ...index('TESTER', 'REGIONS', null, 'CODE')],
        SYNONYMS: [...CONTENT.views.SYNONYMS, synonym('TESTER', 'SET_SYN', 'SHOP', 'SETTINGS')],
      };
    })(),
  },
};

const crossProducts = (text: string, place: Place = {}) =>
  settled(text, { content: MARKET, ...place }, true, (database, index) => {
    const { languageId = 'hanasql' } = place;
    const run = (options: object) => analyzeDocument({ text, languageId, options: { schemaIndex: index, ...options } }).filter(({ ruleId }) => ruleId === 'HANA-PERF-023').sort((a, b) => a.start - b.start);
    return { alone: run({}), found: run({ database: { index: index.withCatalog(database), connection: database.connection } }) };
  });
/** The spans without and with the catalog. */
const spans = async (text: string, place?: Place): Promise<[string[], string[]]> => {
  const { alone, found } = await crossProducts(text, place);
  return [alone.map((d) => text.slice(d.start, d.end)), found.map((d) => text.slice(d.start, d.end))];
};

test('editor catalog: the columns of the database say which tables a condition relates', async () => {
  const { found, alone } = await crossProducts('SELECT title FROM sales, regions r WHERE amount > 0;');
  assert.deepEqual(alone, []);
  assert.deepEqual(found.map(({ severity, crossed }) => [severity, crossed]), [['information', { own: ['REGIONS'], others: ['SALES'] }]]);
  assert.match(found[0].message, /^'r' is not related .+ The columns come from the database of the connection DEV\.$/);
  assert.deepEqual(await spans('SELECT title FROM sales, regions WHERE region = code AND amount > 0;'), [[], []]);
  // a column that two tables may have, or none
  assert.deepEqual(await spans('SELECT 1 FROM sales, regions WHERE nope > 0;'), [[], []]);
  assert.deepEqual(await spans('SELECT 1 FROM sales a, sales b WHERE amount > 0;'), [[], []]);
  // a known column of a flexible table
  assert.deepEqual(await spans('SELECT 1 FROM sales, loose WHERE width > 0;'), [[], ['loose']]);
  // a finding that needs no catalog keeps its text
  const both = await crossProducts('SELECT 1 FROM sales s, regions r WHERE s.amount > 0;');
  assert.deepEqual(both.found, both.alone);
  assert.equal(both.found.length, 1);
});

test('editor catalog: a lookup by a key of the database is no cross product', async () => {
  assert.deepEqual(await spans("SELECT s.id, t.value FROM sales s, shop.settings t WHERE t.name = 'CURRENCY';"), [['shop.settings t'], []]);
  assert.deepEqual(await spans("SELECT s.id, t.value FROM sales s, set_syn t WHERE t.name = 'CURRENCY';"), [['set_syn t'], []], 'through a synonym');
  assert.deepEqual(await spans("SELECT s.id FROM sales s, regions r WHERE r.area = 'N' AND r.place = ?;"), [['regions r'], []], 'a unique index of two columns');
  assert.deepEqual(await spans("SELECT s.id FROM sales s INNER JOIN regions r ON r.area = 'N' AND r.place = 1;"), [["ON r.area = 'N' AND r.place = 1"], []]);
  // only a part of a key, another column, and an index that is not unique
  for (const condition of ["r.area = 'N'", "r.title = 'N'", 'r.code = 1']) assert.deepEqual(await spans(`SELECT s.id FROM sales s, regions r WHERE ${condition};`), [['regions r'], ['regions r']], condition);
  const body = (schema: string): string => `PROCEDURE p (IN x NVARCHAR(9), OUT t TABLE (id INTEGER)) LANGUAGE SQLSCRIPT${schema} AS BEGIN t = SELECT s.id FROM other s, settings c WHERE c.name = :x; END`;
  assert.deepEqual(await spans(body(' DEFAULT SCHEMA shop'), { languageId: 'hdbprocedure' }), [['settings c'], []]);
  // without a schema, nobody knows which table it is
  assert.deepEqual(await spans(body(''), { languageId: 'hdbprocedure' }), [['settings c'], ['settings c']]);
});

test('editor catalog: for a cross product, the file counts when the database has the table with other keys and columns', async () => {
  const files = { 'settings.hdbtable': 'COLUMN TABLE settings (name NVARCHAR(20), amount INTEGER)', 'regions.hdbtable': 'COLUMN TABLE regions (code INTEGER PRIMARY KEY, title NVARCHAR(9))' };
  assert.deepEqual(await spans("SELECT s.id FROM sales s, shop.settings t WHERE t.name = 'X';", { files }), [['shop.settings t'], ['shop.settings t']]);
  assert.deepEqual(await spans('SELECT s.id FROM sales s, regions r WHERE r.code = 1;', { files }), [[], []]);
  assert.deepEqual(await spans("SELECT s.id FROM sales s, regions r WHERE r.area = 'N' AND r.place = 1;", { files }), [['regions r'], ['regions r']]);
  // the column of the database is not one of the file
  assert.deepEqual(await spans('SELECT s.id FROM sales s, regions r WHERE place > 1;', { files }), [[], []]);
  // a table that the text changes
  assert.deepEqual(await spans('ALTER TABLE regions DROP PRIMARY KEY; SELECT s.id FROM sales s, regions r WHERE r.area = 1 AND r.place = 1;'), [['regions r'], ['regions r']]);
});

test('editor catalog: cross products are those without a connection until the index is complete, and with the rule or the group off', async () => {
  const text = "SELECT s.id FROM sales s, regions r WHERE r.area = 'N' AND r.place = 1;\nSELECT title FROM sales, regions WHERE amount > 0;";
  const count = (options: object): Promise<number> =>
    settled(text, { content: MARKET }, true, (database, index) => analyzeDocument({ text, languageId: 'hanasql', options: { schemaIndex: index, database: { index: index.withCatalog(database), connection: 'DEV' }, ...options } }).filter(({ ruleId }) => ruleId === 'HANA-PERF-023').length);
  assert.deepEqual([await count({}), await count({ performance: false }), await count({ rules: { 'HANA-PERF-023': 'off' } })], [1, 0, 0]);
  const incomplete = await settled(text, { content: MARKET }, true, (database, index) => {
    index.markComplete(false);
    const run = (more: object) => analyzeDocument({ text, languageId: 'hanasql', options: { schemaIndex: index, ...more } }).filter(({ ruleId }) => ruleId === 'HANA-PERF-023');
    return [run({ database: { index: index.withCatalog(database), connection: 'DEV' } }), run({})];
  });
  assert.deepEqual(incomplete[0], incomplete[1]);
});
