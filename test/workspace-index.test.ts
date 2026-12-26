/**
 * Workspace schema index: extraction per artifact, names and synonyms, the store, the per-document cache, and the
 * completion, hover, signature help, definition and document symbol features.
 * Spec: docs/specs/diagnostics/workspace-index.md.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';
import { DocumentCache, defineSlot } from '../src/analyzer/document-cache';
import { extractSchemaContent, extractSchemaObjects, INDEX_LANGUAGES } from '../src/analyzer/schema-extract';
import { normalizeNamePart, referenceText, SchemaIndex, type IndexedObject } from '../src/analyzer/schema-index';
import { getSqlCompletions, getSqlHover, getSqlSignatureHelp } from '../src/sql/intellisense-core';
import {
  findWorkspaceDefinitions,
  getWorkspaceCompletions,
  workspaceDocumentSymbols,
} from '../src/sql/workspace-intellisense';
import { createLanguageIndex, discoverFiles, type LanguageContribution } from '../src/analyzer/workspace-files';
import { nodeDirectoryReader } from '../src/analyzer/workspace-node-fs';
import { createExcludeMatcher } from '../src/analyzer/workspace-files';

const ROOT = 'mem://ws';
const extract = (languageId: string, text: string, file = `x.${languageId}`): IndexedObject[] => [
  ...extractSchemaObjects({ text, languageId, file: `${ROOT}/${file}`, root: ROOT, path: file }),
];
const one = (languageId: string, text: string, file?: string): IndexedObject => {
  const objects = extract(languageId, text, file);
  assert.equal(objects.length, 1, `one object from ${languageId}`);
  return objects[0];
};
const cols = (o: IndexedObject): string[] =>
  (o.columns ?? []).map((c) => `${c.name} ${c.type}${c.key ? ' key' : ''}${c.notNull ? ' notnull' : ''}`.trim());

/** An index of `files`: path -> [language, text]. */
function indexOf(files: Record<string, [string, string]>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [p, [languageId, text]] of Object.entries(files)) {
    index.set(`${ROOT}/${p}`, extractSchemaContent({ text, languageId, file: `${ROOT}/${p}`, root: ROOT, path: p }));
  }
  return index;
}

const at = (code: string): [string, number] => [code.replace('|', ''), code.indexOf('|')];

// ---------------------------------------------------------------------------
// extraction (§2)
// ---------------------------------------------------------------------------

test('extract: DDL table with types, inline and table keys, NOT NULL', () => {
  const o = one(
    'hdbtable',
    `COLUMN TABLE "shop.data::Orders" (
       ID BIGINT NOT NULL,
       "Status" NVARCHAR(10) DEFAULT 'NEW',
       AMOUNT DECIMAL(15, 2) CS_FIXED,
       TAGS NVARCHAR(20) ARRAY,
       LINE INTEGER,
       PRIMARY KEY (ID, LINE)
     ) UNLOAD PRIORITY 5`
  );
  assert.equal(o.kind, 'table');
  assert.equal(o.namespace, 'shop.data');
  assert.equal(o.name, 'Orders');
  assert.equal(o.schema, null);
  assert.deepEqual(cols(o), ['ID BIGINT key notnull', 'Status NVARCHAR(10)', 'AMOUNT DECIMAL(15, 2)', 'TAGS NVARCHAR(20) ARRAY', 'LINE INTEGER key notnull']);
  assert.equal(o.columnsComplete, true);
  assert.equal(o.nameStart, 13);
});

test('extract: inline PRIMARY KEY, CONSTRAINT name, schema-qualified name, CREATE', () => {
  const o = one('hdbtable', 'CREATE ROW TABLE sales.items (item_no INT PRIMARY KEY, CONSTRAINT u1 UNIQUE (item_no), qty SMALLINT NOT NULL)');
  assert.equal(o.schema, 'SALES');
  assert.equal(o.namespace, '');
  assert.equal(o.name, 'ITEMS');
  assert.deepEqual(cols(o), ['ITEM_NO INT key notnull', 'QTY SMALLINT notnull']);
});

test('extract: AS SELECT and LIKE tables have no columns', () => {
  assert.equal(one('hdbtable', 'COLUMN TABLE copy_a AS (SELECT * FROM a)').columns, undefined);
  assert.equal(one('hdbtable', 'COLUMN TABLE copy_b LIKE b WITH NO DATA').columns, undefined);
});

test('extract: table type and view columns (list, aliases, plain names, *, expressions, WITH)', () => {
  const tt = one('hdbtabletype', 'TYPE "app::TT_LINE" AS TABLE (pos INTEGER, text NVARCHAR(40))');
  assert.equal(tt.kind, 'tableType');
  assert.deepEqual(cols(tt), ['POS INTEGER', 'TEXT NVARCHAR(40)']);

  const listed = one('hdbview', 'VIEW v_listed (a, "b") AS SELECT x, y FROM t');
  assert.deepEqual(cols(listed), ['A', 'b']);

  const v = one('hdbview', 'VIEW "app::V_ORDERS" AS SELECT o.id, o.amount AS total, UPPER(o.code) code_up, o.amount * 2 FROM "app::Orders" o');
  assert.deepEqual(cols(v), ['ID', 'TOTAL', 'CODE_UP']);
  assert.equal(v.columnsComplete, false);

  const star = one('hdbview', 'VIEW v_star AS WITH c AS (SELECT 1 AS one FROM dummy) SELECT DISTINCT c.*, CASE WHEN 1 = 1 THEN 1 END FROM c');
  assert.deepEqual(cols(star), []);
  assert.equal(star.columnsComplete, false);
});

test('extract: Classic key-value table, structure and view are named by their file', () => {
  const t = one(
    'hdbtable',
    `table.schemaName = "RETAIL";
     table.columns = [
       {name = "ShopId"; sqlType = NVARCHAR; length = 8; nullable = false;},
       {name = "Revenue"; sqlType = DECIMAL; precision = 17; scale = 3;}];
     table.primaryKey.pkcolumns = ["ShopId"];`,
    'retail/model/Shops.hdbtable'
  );
  assert.equal(t.namespace, null);
  assert.equal(t.name, 'Shops');
  assert.equal(t.schema, 'RETAIL');
  assert.deepEqual(cols(t), ['ShopId NVARCHAR(8) key notnull', 'Revenue DECIMAL(17, 3)']);

  const s = one('hdbstructure', 'table.schemaName = "RETAIL"; table.columns = [{name = "K"; sqlType = INTEGER;}];', 'retail/Line.hdbstructure');
  assert.equal(s.kind, 'tableType');

  const v = one('hdbview', 'schema = "RETAIL"; query = "SELECT s.\\"ShopId\\", s.region FROM \\"RETAIL\\".\\"retail.model::Shops\\" s";', 'retail/V.hdbview');
  assert.equal(v.kind, 'view');
  assert.deepEqual(cols(v), ['ShopId', 'REGION']);
  assert.equal(v.columns?.[0].nameStart, undefined);
});

test('extract: procedure and function parameters, returns', () => {
  const p = one(
    'hdbprocedure',
    `PROCEDURE "app::book_order" (IN order_id BIGINT, OUT result "app::TT_LINE", INOUT counter INT, IN note NVARCHAR(20) DEFAULT 'x')
     LANGUAGE SQLSCRIPT AS BEGIN SELECT 1 FROM dummy; END`
  );
  assert.equal(p.kind, 'procedure');
  assert.deepEqual(
    p.parameters?.map((x) => `${x.mode} ${x.name} ${x.type}${x.hasDefault ? ' =' : ''}`),
    ['IN ORDER_ID BIGINT', 'OUT RESULT "app::TT_LINE"', 'INOUT COUNTER INT', 'IN NOTE NVARCHAR(20) =']
  );

  const tf = one('hdbfunction', 'FUNCTION "app::open_lines" (IN since DATE) RETURNS TABLE (pos INT, qty DECIMAL(5, 1)) LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT 1 AS pos, 2 AS qty FROM dummy; END');
  assert.equal(tf.returns, 'TABLE');
  assert.deepEqual(cols(tf), ['POS INT', 'QTY DECIMAL(5, 1)']);

  const sf = one('hdbscalarfunction', 'FUNCTION "app::twice" (x INT) RETURNS y INT LANGUAGE SQLSCRIPT AS BEGIN y := :x * 2; END');
  assert.equal(sf.returns, 'y INT');
  assert.equal(sf.parameters?.[0].mode, 'IN');
});

test('extract: library members and access modes', () => {
  const lib = one(
    'hdblibrary',
    `LIBRARY "app::tools" LANGUAGE SQLSCRIPT AS BEGIN
       PUBLIC VARIABLE pv INT := 1;
       PUBLIC PROCEDURE log_line (IN msg NVARCHAR(100)) AS BEGIN SELECT :msg FROM dummy; END;
       PRIVATE FUNCTION helper (a INT) RETURNS INT AS BEGIN RETURN :a; END;
       PUBLIC FUNCTION add_one (a INT) RETURNS r INT AS BEGIN r = :a + 1; END;
     END`
  );
  assert.equal(lib.kind, 'library');
  assert.deepEqual(
    lib.members?.map((m) => `${m.access} ${m.kind} ${m.name}(${m.parameters.map((p) => p.name).join(',')})`),
    ['PUBLIC procedure LOG_LINE(MSG)', 'PRIVATE function HELPER(A)', 'PUBLIC function ADD_ONE(A)']
  );
});

test('extract: library variables, not the variables of members', () => {
  const text = `LIBRARY l AS BEGIN
    PUBLIC VARIABLE pv CONSTANT INT = 1;
    PRIVATE VARIABLE "Count" INT;
    VARIABLE bare INT;
    PUBLIC PROCEDURE p () AS BEGIN DECLARE local INT; VARIABLE = 1; END;
    PUBLIC VARIABLE late INT;
  END`;
  const lib = one('hdblibrary', text);
  assert.deepEqual(
    lib.variables?.map((v) => `${v.access} ${v.name} ${text.slice(v.nameStart, v.nameEnd)}`),
    ['PUBLIC PV pv', 'PRIVATE Count "Count"', 'null BARE bare', 'PUBLIC LATE late']
  );
  assert.equal(one('hdbprocedure', 'PROCEDURE p AS BEGIN END').variables, undefined);
});

test('extract: CDS contexts, entities, views, @Schema; virtual elements and associations skipped', () => {
  const objects = extract(
    'hdbdd',
    `namespace shop.model;
     @Schema: 'SHOP'
     context Sales {
       type Money : Decimal(15, 2);
       context Master {
         @Catalog.tableType : #COLUMN
         entity Customer {
           key id : Integer;
           name : String(60) not null;
           virtual score : Integer;
           owner : Association[0..1] to Customer on owner.id = id;
         } technical configuration { column store; };
       };
       view CustomerNames as select from Master.Customer { id, name as label, upper(name) };
     };`
  );
  assert.deepEqual(objects.map((o) => `${o.kind} ${o.namespace}::${o.name} ${o.schema}`), [
    'table shop.model::Sales.Master.Customer SHOP',
    'view shop.model::Sales.CustomerNames SHOP',
  ]);
  assert.deepEqual(cols(objects[0]), ['id Integer key notnull', 'name String(60) notnull']);
  assert.deepEqual(cols(objects[1]), ['id', 'label']);
  assert.equal(objects[1].columnsComplete, false);
});

test('CDS: a technical configuration behind a series clause belongs to the entity', () => {
  const text = 'entity Reading { key at : UTCTimestamp; code : Integer; } series ( period for series (at) ) technical configuration { unique index i on (code); };';
  const [entity] = extract('hdbcds', text);
  assert.deepEqual(entity.uniqueKeys, [['code']]);
  assert.equal(text.slice(entity.start, entity.end).trimEnd().replace(/;$/, ''), text.slice(0, -1));
});

test('extract: CDS definitions with define and temporary', () => {
  const objects = extract(
    'hdbcds',
    `namespace n;
     define context M {
       define type T : String(3);
       define entity A { key id : Integer; }
       define temporary entity B { key id : Integer; };
       temporary entity C { key id : Integer; };
       define view V as select from A { id };
     };`
  );
  assert.deepEqual(objects.map((o) => `${o.kind} ${o.name}`), ['table M.A', 'table M.B', 'table M.C', 'view M.V']);
  assert.deepEqual(objects[3].relations?.map((r) => r.target.name), ['n::M.A']);
});

test('extract: synonyms with every target field, configuration override', () => {
  const syn = extract(
    'hdbsynonym',
    `{
       "app::DUAL": {},
       "app::ERP_ORDERS": { "target": { "object": "ORDERS", "schema": "ERP" } },
       "app::REMOTE_X": { "target": { "object": "X", "database": "DB2" } },
       "app::LOGICAL_Y": { "target": { "object": "Y", "logical_schema": "LS" } },
       "app::FAR_Z": { "target": { "object": "Z", "schema": "SZ", "remote": "SRC" } },
       "legacy::S": { "target": { "object": "T", "schema": "OLD" }, "schema": "APP_SCHEMA" }
     }`
  );
  assert.deepEqual(syn.map((o) => `${o.name} ${JSON.stringify(o.target ?? null)} ${o.schema}`), [
    'DUAL null null',
    'ERP_ORDERS {"object":"ORDERS","schema":"ERP"} null',
    'REMOTE_X {"object":"X","database":"DB2"} null',
    'LOGICAL_Y {"object":"Y","logicalSchema":"LS"} null',
    'FAR_Z {"object":"Z","schema":"SZ","remote":"SRC"} null',
    'S {"object":"T","schema":"OLD"} APP_SCHEMA',
  ]);
  const index = indexOf({
    'src/syn.hdbsynonym': ['hdbsynonym', '{ "app::DUAL": {}, "app::T2": { "target": { "object": "A" } } }'],
    'cfg/syn.hdbsynonymconfig': ['hdbsynonymconfig', '{ "app::DUAL": { "target": { "object": "DUMMY", "schema": "SYS" } }, "app::T2": { "target": { "object": "B" } } }'],
  });
  const [dual, t2] = index.objects();
  assert.deepEqual(index.synonymTarget(dual), { object: 'DUMMY', schema: 'SYS' });
  assert.deepEqual(index.synonymTarget(t2), { object: 'B' });
});

test('extract: broken and empty files give no objects and do not throw', () => {
  for (const languageId of INDEX_LANGUAGES) {
    for (const text of ['', '   ', 'garbage ( ( {', '{ "unclosed": ', 'TABLE', 'PROCEDURE ("x"']) {
      assert.doesNotThrow(() => extract(languageId, text));
    }
  }
  assert.deepEqual(extract('hdbtable', 'SELECT 1 FROM dummy'), []);
  assert.deepEqual(extract('hdbprocedure', 'SELECT 1 FROM dummy'), []);
  assert.deepEqual(extract('hdbsynonym', '[1, 2]'), []);
  assert.deepEqual(extract('hdbcds', 'namespace a;'), []);
  assert.deepEqual(extract('hdbrole', '{ "role": {} }'), []);
});

// ---------------------------------------------------------------------------
// names and the store (§1.2, §3)
// ---------------------------------------------------------------------------

test('names: normalization, namespace and schema matching', () => {
  assert.equal(normalizeNamePart('orders'), 'ORDERS');
  assert.equal(normalizeNamePart('"a""b"'), 'a"b');
  const index = indexOf({
    'db/orders.hdbtable': ['hdbtable', 'COLUMN TABLE "shop::Orders" (id INT)'],
    'db/items.hdbtable': ['hdbtable', 'COLUMN TABLE items (id INT)'],
    'db/legacy.hdbtable': ['hdbtable', 'COLUMN TABLE erp.legacy (id INT)'],
  });
  const names = (ref: { schema?: string; name: string }): string[] => index.lookup(ref).map((o) => o.name);
  assert.deepEqual(names({ name: 'shop::Orders' }), ['Orders']);
  assert.deepEqual(names({ name: 'shop::ORDERS' }), []);
  assert.deepEqual(names({ name: 'Orders' }), []);
  assert.deepEqual(names({ name: 'other::Orders' }), []);
  assert.deepEqual(names({ name: 'ITEMS' }), ['ITEMS']);
  assert.deepEqual(names({ schema: 'ERP', name: 'LEGACY' }), ['LEGACY']);
  assert.deepEqual(names({ schema: 'OTHER', name: 'LEGACY' }), []);
  assert.deepEqual(names({ schema: 'ANY', name: 'ITEMS' }), []);
});

test('names: objects named by their file match by folder suffix; the package comes from a declaring file', () => {
  const index = indexOf({
    'src/acme/sales/Orders.hdbtable': ['hdbtable', 'table.schemaName = "S"; table.columns = [{name = "ID"; sqlType = INTEGER;}];'],
    'src/acme/sales/model.hdbdd': ['hdbdd', 'namespace acme.sales; context M { entity E { key id : Integer; }; };'],
  });
  assert.equal(index.lookup({ name: 'acme.sales::Orders' }).length, 1);
  assert.equal(index.lookup({ name: 'sales::Orders' }).length, 1);
  assert.equal(index.lookup({ name: 'src.acme.sales::Orders' }).length, 1);
  assert.equal(index.lookup({ name: 'Orders' }).length, 0);
  assert.equal(index.lookup({ name: 'other::Orders' }).length, 0);
  const orders = index.objects()[0];
  assert.equal(referenceText(index, orders), '"acme.sales::Orders"');

  const noEvidence = indexOf({ 'pkg/T.hdbtable': ['hdbtable', 'table.columns = [];'] });
  assert.equal(referenceText(noEvidence, noEvidence.objects()[0]), '"pkg::T"');
});

test('names: synonyms resolve to indexed targets; chains stop at cycles and external targets', () => {
  const index = indexOf({
    'db/t.hdbtable': ['hdbtable', 'COLUMN TABLE "app::T" (id INT)'],
    'db/syn.hdbsynonym': [
      'hdbsynonym',
      `{ "app::S1": { "target": { "object": "app::T" } },
         "app::S2": { "target": { "object": "app::S1" } },
         "app::LOOP_A": { "target": { "object": "app::LOOP_B" } },
         "app::LOOP_B": { "target": { "object": "app::LOOP_A" } },
         "app::EXT": { "target": { "object": "T", "schema": "ERP" } },
         "app::REMOTE": { "target": { "object": "app::T", "database": "D" } },
         "app::SOURCE": { "target": { "object": "app::T", "remote": "SRC" } } }`,
    ],
  });
  const resolved = (name: string): string | undefined => index.resolve({ name })?.object.name;
  assert.equal(resolved('app::S1'), 'T');
  assert.equal(resolved('app::S2'), 'T');
  assert.equal(index.resolve({ name: 'app::S2' })?.via.length, 2);
  assert.ok(['LOOP_A', 'LOOP_B'].includes(resolved('app::LOOP_A') ?? ''));
  assert.equal(resolved('app::EXT'), 'EXT');
  assert.equal(resolved('app::REMOTE'), 'REMOTE');
  assert.equal(resolved('app::SOURCE'), 'SOURCE', 'an object of a remote source');
});

test('names: a synonym with the name of its target leads to it, whatever the order of the files', () => {
  const table: [string, string] = ['hdbtable', 'COLUMN TABLE "User" ("Id" INTEGER)'];
  const synonym = (target = '"object": "User"'): [string, string] => ['hdbsynonym', `{ "User": { "target": { ${target} } } }`];
  const ends = (files: Record<string, [string, string]>): string[] => {
    const index = indexOf(files);
    return index.lookup({ name: 'User' }).map((o) => `${o.path} -> ${index.follow(o).object.path}`);
  };
  assert.deepEqual(ends({ 'a/s.hdbsynonym': synonym(), 'b/t.hdbtable': table }), ['a/s.hdbsynonym -> b/t.hdbtable', 'b/t.hdbtable -> b/t.hdbtable']);
  assert.deepEqual(ends({ 'b/t.hdbtable': table, 'c/s.hdbsynonym': synonym() }), ['b/t.hdbtable -> b/t.hdbtable', 'c/s.hdbsynonym -> b/t.hdbtable']);
  // more containers with the same synonym than a chain has steps
  const many = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((d) => [`${d}/s.hdbsynonym`, synonym()]));
  assert.ok(ends({ ...many, 'z/t.hdbtable': table }).every((e) => e.endsWith('-> z/t.hdbtable')));
  // a table that only a script creates
  assert.deepEqual(ends({ 'a/s.hdbsynonym': synonym(), 'b/t.sql': ['hanasql', 'CREATE TABLE "User" ("Id" INTEGER);'] }), ['a/s.hdbsynonym -> b/t.sql']);
  // without the table, each stays itself
  assert.deepEqual(ends({ 'a/s.hdbsynonym': synonym(), 'b/s.hdbsynonym': synonym() }), ['a/s.hdbsynonym -> a/s.hdbsynonym', 'b/s.hdbsynonym -> b/s.hdbsynonym']);
  assert.deepEqual(ends({ 'a/s.hdbsynonym': synonym('"object": "User", "schema": "ERP"'), 'b/t.hdbtable': table })[0], 'a/s.hdbsynonym -> a/s.hdbsynonym');
});

test('store: set replaces, delete and deleteUnder remove, objects keep file order', () => {
  const index = new SchemaIndex();
  const put = (p: string, text: string): void =>
    index.set(`${ROOT}/${p}`, extractSchemaContent({ text, languageId: 'hdbtable', file: `${ROOT}/${p}`, root: ROOT, path: p }));
  put('a/one.hdbtable', 'COLUMN TABLE one (x INT)');
  put('b/two.hdbtable', 'COLUMN TABLE two (x INT)');
  put('a/one.hdbtable', 'COLUMN TABLE uno (x INT)');
  assert.deepEqual(index.objects().map((o) => o.name), ['UNO', 'TWO']);
  assert.equal(index.lookup({ name: 'ONE' }).length, 0);
  index.deleteUnder(`${ROOT}/a`);
  assert.deepEqual(index.objects().map((o) => o.name), ['TWO']);
  assert.equal(index.delete(`${ROOT}/b/two.hdbtable`), true);
  assert.equal(index.objects().length, 0);
});

// ---------------------------------------------------------------------------
// per-document cache (§5)
// ---------------------------------------------------------------------------

test('cache: one computation per version, a new version recomputes, the size limit, delete', () => {
  let calls = 0;
  const slot = defineSlot('len', (text) => {
    calls++;
    return text.length;
  });
  const cache = new DocumentCache(2);
  const doc = (uri: string, version: number, text: string) => ({ uri, version, languageId: 'hdbtable', getText: () => text });
  assert.equal(cache.get(doc('a', 1, 'xx'), slot), 2);
  assert.equal(cache.get(doc('a', 1, 'changed but same version'), slot), 2);
  assert.equal(calls, 1);
  assert.equal(cache.get(doc('a', 2, 'xxx'), slot), 3);
  assert.equal(calls, 2);
  cache.get(doc('b', 1, 'b'), slot);
  cache.get(doc('c', 1, 'c'), slot);
  assert.equal(cache.count, 2);
  cache.get(doc('a', 2, 'xxx'), slot);
  assert.equal(calls, 5, 'a was evicted');
  cache.delete('a');
  assert.equal(cache.count, 1);
});

// ---------------------------------------------------------------------------
// features (§6)
// ---------------------------------------------------------------------------

const WS = indexOf({
  'db/src/Orders.hdbtable': ['hdbtable', 'COLUMN TABLE "shop::Orders" (ID BIGINT PRIMARY KEY, STATUS NVARCHAR(10), "Total" DECIMAL(15, 2))'],
  'db/src/Customers.hdbtable': ['hdbtable', 'COLUMN TABLE CUSTOMERS (ID INT PRIMARY KEY, NAME NVARCHAR(60))'],
  'db/src/V.hdbview': ['hdbview', 'VIEW "shop::V_OPEN" AS SELECT ID, STATUS FROM "shop::Orders"'],
  'db/src/TT.hdbtabletype': ['hdbtabletype', 'TYPE "shop::TT_IDS" AS TABLE (ID BIGINT)'],
  'db/src/book.hdbprocedure': ['hdbprocedure', 'PROCEDURE "shop::book" (IN order_id BIGINT, IN qty INT DEFAULT 1, OUT lines "shop::TT_IDS") AS BEGIN SELECT 1 FROM dummy; END'],
  'db/src/tf.hdbfunction': ['hdbfunction', 'FUNCTION "shop::open_ids" (IN since DATE) RETURNS TABLE (ID BIGINT) AS BEGIN RETURN SELECT 1 AS ID FROM dummy; END'],
  'db/src/sf.hdbfunction': ['hdbfunction', 'FUNCTION "shop::twice" (x INT) RETURNS INT AS BEGIN RETURN :x * 2; END'],
  'db/src/tools.hdblibrary': ['hdblibrary', 'LIBRARY "shop::tools" AS BEGIN PUBLIC PROCEDURE log_line (IN msg NVARCHAR(100), IN lvl INT) AS BEGIN END; PRIVATE PROCEDURE hidden () AS BEGIN END; END'],
  'db/src/syn.hdbsynonym': ['hdbsynonym', '{ "shop::ORDERS_SYN": { "target": { "object": "shop::Orders" } } }'],
  'xsc/acme/Legacy.hdbtable': ['hdbtable', 'table.schemaName = "LEGACY"; table.columns = [{name = "CODE"; sqlType = NVARCHAR; length = 4;}];'],
});

const labels = (code: string, index = WS): string[] =>
  getSqlCompletions(...at(code), { schemaIndex: index }).filter((c) => c.sortPrefix === '0').map((c) => c.label);

test('completion: objects after FROM, JOIN, a FROM-list comma, UPDATE, INTO; procedures after CALL; libraries after USING', () => {
  const relations = ['shop::Orders', 'CUSTOMERS', 'shop::V_OPEN', 'shop::open_ids', 'shop::ORDERS_SYN', 'xsc.acme::Legacy'];
  assert.deepEqual(labels('SELECT * FROM |'), relations);
  assert.deepEqual(labels('SELECT * FROM a JOIN |'), relations);
  assert.deepEqual(labels('SELECT * FROM a, |'), relations);
  assert.deepEqual(labels('UPDATE cu|'), ['CUSTOMERS']);
  assert.deepEqual(labels('INSERT INTO |'), relations);
  assert.deepEqual(labels('CALL |'), ['shop::book', 'shop::ORDERS_SYN']);
  assert.equal(labels('DO BEGIN USING |')[0], 'shop::tools', 'workspace libraries before the built-in ones');
  // the keywords still follow
  assert.ok(getSqlCompletions(...at('SELECT * FROM |'), { schemaIndex: WS }).some((c) => c.label === 'LATERAL' || c.sortPrefix === '1'));
});

test('completion: insert text quotes names that need it; prefix filters by name and full name', () => {
  const items = getSqlCompletions(...at('SELECT * FROM ord|'), { schemaIndex: WS }).filter((c) => c.sortPrefix === '0');
  assert.deepEqual(items.map((c) => [c.label, c.insertText, c.replaceStart, c.replaceEnd]), [
    ['shop::Orders', '"shop::Orders"', 14, 17],
    ['shop::ORDERS_SYN', '"shop::ORDERS_SYN"', 14, 17],
  ]);
  assert.equal(items[0].detail, 'table · 3 columns · db/src/Orders.hdbtable');
  assert.match(items[0].documentation, /TABLE "shop::Orders" \(\n {2}ID BIGINT NOT NULL,  -- key\n {2}STATUS NVARCHAR\(10\),\n {2}"Total" DECIMAL\(15, 2\)\n\)/);
  assert.deepEqual(labels('SELECT * FROM shop|'), ['shop::Orders', 'shop::V_OPEN', 'shop::open_ids', 'shop::ORDERS_SYN']);
});

test('completion: inside an open quote, case-sensitive, replacing the quotes', () => {
  const [code, offset] = at('SELECT * FROM "shop::O|"');
  const items = getSqlCompletions(code, offset, { schemaIndex: WS });
  assert.deepEqual(items.map((c) => [c.label, c.insertText, c.filterText, c.replaceStart, c.replaceEnd]), [
    ['shop::Orders', '"shop::Orders"', '"shop::Orders', 14, offset + 1],
    ['shop::ORDERS_SYN', '"shop::ORDERS_SYN"', '"shop::ORDERS_SYN', 14, offset + 1],
  ]);
  assert.deepEqual(labels('SELECT * FROM "SHOP::|'), []);
});

test('completion: columns after an alias, a table name and through a synonym; schema objects', () => {
  assert.deepEqual(labels('SELECT o.| FROM "shop::Orders" AS o'), ['ID', 'STATUS', 'Total']);
  assert.deepEqual(labels('SELECT c.| FROM CUSTOMERS c JOIN "shop::Orders" o ON o.ID = c.ID'), ['ID', 'NAME']);
  assert.deepEqual(labels('SELECT CUSTOMERS.na| FROM CUSTOMERS'), ['NAME']);
  assert.deepEqual(labels('SELECT s.| FROM "shop::ORDERS_SYN" s'), ['ID', 'STATUS', 'Total']);
  assert.deepEqual(labels('SELECT x.| FROM "shop::Orders" o'), []);
  assert.deepEqual(labels('SELECT * FROM LEGACY.|'), ['xsc.acme::Legacy']);
  const total = getSqlCompletions(...at('SELECT o.T| FROM "shop::Orders" o'), { schemaIndex: WS })[0];
  assert.equal(total.insertText, '"Total"');
  assert.equal(total.kind, 'field');
});

test('completion: nothing from the index outside object positions, in comments, in strings, or without the index', () => {
  assert.deepEqual(labels('SELECT |'), []);
  assert.deepEqual(labels('SELECT EXTRACT(YEAR FROM |'), []);
  assert.deepEqual(labels('SELECT a, |'), []);
  assert.deepEqual(labels('-- FROM |'), []);
  assert.deepEqual(labels("SELECT 'FROM |'"), []);
  assert.ok(!getSqlCompletions(...at('SELECT * FROM |')).some((c) => c.label === 'CUSTOMERS'));
  assert.equal(getWorkspaceCompletions('SELECT 1', 8, WS, false), null);
});

test('hover: objects in object positions and with ::, qualified columns, synonyms with their target', () => {
  const hover = (code: string): string | undefined => getSqlHover(...at(code), { schemaIndex: WS })?.markdown;
  assert.match(hover('SELECT * FROM "shop::Ord|ers"') ?? '', /^```hanasql\nTABLE "shop::Orders" \(/);
  assert.match(hover('SELECT * FROM "shop::Ord|ers"') ?? '', /_Workspace table_ · `db\/src\/Orders.hdbtable`/);
  assert.match(hover('SELECT * FROM CUSTO|MERS') ?? '', /TABLE CUSTOMERS/);
  assert.equal(hover('SELECT CUSTO|MERS FROM t'), undefined);
  assert.match(hover('SELECT o.STA|TUS FROM "shop::Orders" o') ?? '', /^```hanasql\nSTATUS NVARCHAR\(10\)\n```\n\n_Column of "shop::Orders"_/);
  const syn = hover('CALL x; SELECT * FROM "shop::ORDERS_|SYN"') ?? '';
  assert.match(syn, /SYNONYM "shop::ORDERS_SYN" FOR "shop::Orders"/);
  assert.match(syn, /TABLE "shop::Orders"/);
  assert.match(hover('CALL "shop::bo|ok"(1)') ?? '', /PROCEDURE "shop::book"\(IN ORDER_ID BIGINT, IN QTY INT, OUT LINES "shop::TT_IDS"\)/);
  assert.match(hover('DO BEGIN USING "shop::to|ols" AS t; END') ?? '', /LIBRARY "shop::tools"\n {2}PUBLIC PROCEDURE LOG_LINE\(IN MSG NVARCHAR\(100\), IN LVL INT\)\n```/);
});

test('signature help: procedures with positional and named arguments, functions, library members', () => {
  const help = (code: string) => getSqlSignatureHelp(...at(code), { schemaIndex: WS });
  const call = help('CALL "shop::book"(1, |');
  assert.equal(call?.signatures[0].label, '"shop::book"(IN ORDER_ID BIGINT, IN QTY INT, OUT LINES "shop::TT_IDS")');
  assert.equal(call?.activeParameter, 1);
  assert.equal(call?.signatures[0].parameters[1].documentation, 'Has a default value');
  assert.equal(help('CALL "shop::book"(lines => |')?.activeParameter, 2);
  assert.equal(help('SELECT * FROM "shop::open_ids"(|')?.signatures[0].label, '"shop::open_ids"(IN SINCE DATE)');
  const member = help('DO BEGIN USING "shop::tools" AS t; CALL t:log_line(\'x\', |');
  assert.equal(member?.signatures[0].label, '"shop::tools":LOG_LINE(IN MSG NVARCHAR(100), IN LVL INT)');
  assert.equal(member?.activeParameter, 1);
  assert.equal(help('DO BEGIN USING "shop::tools" AS t; CALL t:hidden(|'), null);
  // a built-in function keeps its own signature
  assert.match(help('SELECT UPPER(|')?.signatures[0].label ?? '', /^UPPER/);
});

test('definition: objects, synonyms with their target, columns', () => {
  const defs = (code: string) => findWorkspaceDefinitions(...at(code), WS).map((d) => `${d.file!.slice(ROOT.length + 1)}@${d.start}-${d.end}`);
  assert.deepEqual(defs('SELECT * FROM "shop::Or|ders"'), ['db/src/Orders.hdbtable@13-27']);
  assert.deepEqual(defs('SELECT * FROM "shop::ORDERS|_SYN"'), ['db/src/syn.hdbsynonym@2-20', 'db/src/Orders.hdbtable@13-27']);
  assert.deepEqual(defs('SELECT o.STA|TUS FROM "shop::Orders" o'), ['db/src/Orders.hdbtable@52-58']);
  assert.deepEqual(defs('SELECT * FROM "acme::Leg|acy"'), ['xsc/acme/Legacy.hdbtable@0-0']);
  assert.deepEqual(defs('SELECT nothing|_here FROM t'), []);
});

test('table function returning a named table type: extraction, relation completion, columns, hover, definition', () => {
  const tf = one(
    'hdbtablefunction',
    'FUNCTION "SALES"."acme.sales::tf_open" (IN since DATE) RETURNS "SALES"."acme.sales::tt_order" LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT 1 AS order_id FROM dummy; END'
  );
  assert.equal(tf.returns, 'TABLE');
  assert.deepEqual(tf.returnTableType, { schema: 'SALES', name: 'acme.sales::tt_order' });
  assert.equal(tf.columns, undefined);
  assert.deepEqual(
    one('hdbfunction', 'FUNCTION tf_plain () RETURNS tt_plain AS BEGIN RETURN SELECT 1 AS a FROM dummy; END').returnTableType,
    { name: 'TT_PLAIN' }
  );
  // a scalar function keeps its return as written and has no table type
  const sf = one('hdbfunction', 'FUNCTION f_plain () RETURNS INT AS BEGIN END');
  assert.equal(sf.returns, 'INT');
  assert.equal(sf.returnTableType, undefined);

  const ws = indexOf({
    'db/src/tt_order.hdbtabletype': ['hdbtabletype', 'TYPE "acme.sales::tt_order" AS TABLE (ORDER_ID INTEGER, AMOUNT DECIMAL(15, 2))'],
    'db/src/tf_open.hdbtablefunction': [
      'hdbtablefunction',
      'FUNCTION "acme.sales::tf_open" (IN since DATE) RETURNS "acme.sales::tt_order" LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT 1 AS order_id, 2 AS amount FROM dummy; END',
    ],
    'db/src/tf_lost.hdbtablefunction': [
      'hdbtablefunction',
      'FUNCTION "acme.sales::tf_lost" () RETURNS "acme.sales::tt_missing" LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT 1 AS a FROM dummy; END',
    ],
  });
  // a table function in a relation position
  assert.deepEqual(labels('SELECT * FROM "acme.sales::tf_|', ws), ['acme.sales::tf_open', 'acme.sales::tf_lost']);
  // its columns are the table type's
  assert.deepEqual(labels('SELECT o.| FROM "acme.sales::tf_open"(CURRENT_DATE) AS o', ws), ['ORDER_ID', 'AMOUNT']);
  assert.deepEqual(labels('SELECT x.| FROM "acme.sales::tf_lost"() AS x', ws), []);
  const hover = (code: string): string | undefined => getSqlHover(...at(code), { schemaIndex: ws })?.markdown;
  assert.match(hover('SELECT * FROM "acme.sales::tf_o|pen"(CURRENT_DATE)') ?? '', /FUNCTION "acme.sales::tf_open"\(IN SINCE DATE\) RETURNS "acme.sales::tt_order"/);
  assert.match(hover('SELECT o.AMO|UNT FROM "acme.sales::tf_open"(CURRENT_DATE) o') ?? '', /AMOUNT DECIMAL\(15, 2\)\n```\n\n_Column of "acme.sales::tt_order"_/);
  const defs = findWorkspaceDefinitions(...at('SELECT o.ORDER|_ID FROM "acme.sales::tf_open"(CURRENT_DATE) o'), ws);
  assert.deepEqual(defs.map((d) => d.file!.slice(ROOT.length + 1)), ['db/src/tt_order.hdbtabletype']);
});

test('document symbols: objects with columns, parameters and library members', () => {
  const symbols = workspaceDocumentSymbols(WS.objectsOf(`${ROOT}/db/src/book.hdbprocedure`));
  assert.deepEqual(
    symbols.map((s) => [s.name, s.kind, s.children.map((c) => `${c.kind} ${c.name} ${c.detail}`)]),
    [['shop::book', 'function', ['variable ORDER_ID IN BIGINT', 'variable QTY IN INT', 'variable LINES OUT "shop::TT_IDS"']]]
  );
  const lib = workspaceDocumentSymbols(WS.objectsOf(`${ROOT}/db/src/tools.hdblibrary`))[0];
  assert.deepEqual(lib.children.map((c) => `${c.kind} ${c.name} ${c.detail}`), ['method LOG_LINE public procedure', 'method HIDDEN private procedure']);
  const table = workspaceDocumentSymbols(WS.objectsOf(`${ROOT}/db/src/Orders.hdbtable`))[0];
  assert.equal(table.kind, 'class');
  assert.deepEqual(table.children.map((c) => c.name), ['ID', 'STATUS', 'Total']);
  assert.deepEqual(workspaceDocumentSymbols([]), []);
});

// ---------------------------------------------------------------------------
// samples
// ---------------------------------------------------------------------------

test('samples: every indexed sample is read without exceptions; tables, views and CDS entities are found', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    contributes: { languages: LanguageContribution[] };
  };
  const root = path.join(REPO_ROOT, 'samples');
  const discovery = await discoverFiles(nodeDirectoryReader(root), {
    languageOf: createLanguageIndex(pkg.contributes.languages, { analyzerLanguages: INDEX_LANGUAGES }),
    exclude: createExcludeMatcher([{ broken: true }]),
    maxFiles: 10000,
  });
  const index = new SchemaIndex();
  for (const f of discovery.files) {
    const text = fs.readFileSync(path.join(root, f.path), 'utf8');
    index.set(f.path, extractSchemaContent({ text, languageId: f.languageId, file: f.path, root: 'samples', path: f.path }));
  }
  const kinds = new Set(index.objects().map((o) => o.kind));
  for (const kind of ['table', 'view', 'tableType', 'procedure', 'function', 'synonym'] as const) assert.ok(kinds.has(kind), kind);
  assert.ok(index.lookup({ name: 'acme.com.app1::Model.Employee' }).length >= 1);
  assert.ok(index.lookup({ name: 'com.mycompany.apps::sample_table' }).length >= 1);
});
