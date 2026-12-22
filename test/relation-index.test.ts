/**
 * Relations of the workspace schema index: foreign keys, associations and the objects that a view reads, per artifact,
 * and their resolution to indexed objects and key columns.
 * Spec: docs/specs/diagnostics/workspace-index.md §1.3, §2.8, §3.4.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import {
  changedSignatureNames,
  SchemaIndex,
  type ExternalRelation,
  type FileSchemaContent,
  type IndexedRelation,
  type RelationCardinality,
  type ResolvedRelation,
} from '../src/analyzer/schema-index';

const ROOT = 'mem://ws';
const content = (languageId: string, text: string, path = `x.${languageId}`, root = ROOT): FileSchemaContent =>
  extractSchemaContent({ text, languageId, file: `${root}/${path}`, root, path });

/** Every relation of a file: of its objects, then its own. */
const relations = (languageId: string, text: string): (IndexedRelation | ExternalRelation)[] => {
  const c = content(languageId, text);
  return [...c.objects.flatMap((o) => o.relations ?? []), ...(c.relations ?? [])];
};

const target = (r: IndexedRelation): string => (r.target.schema !== undefined ? `${r.target.schema}.` : '') + r.target.name;
const ends = (a: readonly string[] | undefined, b: readonly string[] | undefined): string => `(${a?.join(', ') ?? '?'}) -> (${b?.join(', ') ?? '?'})`;
/** `<name> (<source columns>) -> (<target columns>) <target>`. */
const line = (r: IndexedRelation): string => `${r.name ?? '-'} ${ends(r.sourceColumns, r.targetColumns)} ${target(r)}`;
const lines = (languageId: string, text: string): string[] => relations(languageId, text).map(line);

const sources = (languageId: string, text: string): string[] =>
  relations(languageId, text).filter((r) => r.kind === 'view-source').map(target);
const viewSources = (query: string): string[] => sources('hdbview', `VIEW v AS ${query}`);

/** An index of `files`: path -> [language, text]. */
function indexOf(files: Record<string, [string, string]>, root = ROOT, index = new SchemaIndex()): SchemaIndex {
  for (const [p, [languageId, text]] of Object.entries(files)) index.set(`${root}/${p}`, content(languageId, text, p, root));
  return index;
}

const resolved = (r: ResolvedRelation): string =>
  `${r.source?.name ?? '?'} ${ends(r.sourceColumns, r.targetColumns)} ${r.target ? `${r.target.name}${r.via.length ? ` via ${r.via.map((s) => s.name).join(', ')}` : ''}` : `external ${r.relation.written}`}`;

// ---------------------------------------------------------------------------
// foreign keys
// ---------------------------------------------------------------------------

test('foreign keys: of a column and of the table, named and unnamed, with columns and actions', () => {
  const text = `COLUMN TABLE "shop::Orders" (
    ID BIGINT PRIMARY KEY,
    CUSTOMER_ID INTEGER NOT NULL REFERENCES "shop::Customers" (ID) ON DELETE CASCADE,
    "regionCode" NVARCHAR(4) CONSTRAINT orders_region REFERENCES geo.regions,
    PLANT INTEGER,
    BIN INTEGER,
    CONSTRAINT "fk_bin" FOREIGN KEY (PLANT, BIN) REFERENCES bins (plant_no, "binNo") ON UPDATE SET NULL ON DELETE RESTRICT NOT ENFORCED,
    FOREIGN KEY (BIN) REFERENCES spare_bins
  )`;
  const all = relations('hdbtable', text);
  assert.deepEqual(all.map(line), [
    '- (CUSTOMER_ID) -> (ID) shop::Customers',
    'ORDERS_REGION (regionCode) -> (?) GEO.REGIONS',
    'fk_bin (PLANT, BIN) -> (PLANT_NO, binNo) BINS',
    '- (BIN) -> (?) SPARE_BINS',
  ]);
  assert.ok(all.every((r) => r.kind === 'foreign-key' && r.cardinality === undefined && r.condition === undefined));
  assert.deepEqual(all.map((r) => [r.onUpdate, r.onDelete]), [
    [undefined, 'CASCADE'],
    [undefined, undefined],
    ['SET NULL', 'RESTRICT'],
    [undefined, undefined],
  ]);
  assert.deepEqual(all.map((r) => r.written), ['"shop::Customers"', 'geo.regions', 'bins', 'spare_bins']);
  assert.deepEqual(all.map((r) => text.slice(r.start, r.end)), [
    'REFERENCES "shop::Customers" (ID) ON DELETE CASCADE',
    'CONSTRAINT orders_region REFERENCES geo.regions',
    'CONSTRAINT "fk_bin" FOREIGN KEY (PLANT, BIN) REFERENCES bins (plant_no, "binNo") ON UPDATE SET NULL ON DELETE RESTRICT NOT ENFORCED',
    'FOREIGN KEY (BIN) REFERENCES spare_bins',
  ]);
});

test('foreign keys: an attribute after REFERENCES is not part of it; SET DEFAULT', () => {
  const text = `TABLE t (a INT REFERENCES u (b) ON UPDATE SET DEFAULT INITIALLY DEFERRED COMMENT 'REFERENCES x', c INT)`;
  const [fk] = relations('hdbtable', text);
  assert.equal(fk.onUpdate, 'SET DEFAULT');
  assert.equal(text.slice(fk.start, fk.end), 'REFERENCES u (b) ON UPDATE SET DEFAULT INITIALLY DEFERRED');
});

test('foreign keys: other constraints, columns with such names, table types and Classic tables give none', () => {
  assert.deepEqual(lines('hdbtable', `TABLE t ("REFERENCES" INT, "FOREIGN" INT DEFAULT 1, PRIMARY KEY (a), UNIQUE (b), CONSTRAINT c CHECK (a > 0))`), []);
  assert.deepEqual(lines('hdbtable', 'TABLE t AS (SELECT * FROM u)'), []);
  assert.deepEqual(lines('hdbtabletype', 'TYPE tt AS TABLE (a INT)'), []);
  assert.deepEqual(
    lines('hdbtable', 'table.schemaName = "S"; table.columns = [{name = "CUSTOMER_ID"; sqlType = INTEGER;}]; table.primaryKey.pkcolumns = ["CUSTOMER_ID"];'),
    []
  );
  assert.equal(content('hdbtable', 'TABLE t (a INT)').objects[0].relations, undefined);
});

test('foreign keys: broken declarations give none and do not throw', () => {
  for (const tail of ['a INT REFERENCES', 'a INT REFERENCES (b)', 'FOREIGN KEY', 'FOREIGN KEY (a)', 'FOREIGN KEY () REFERENCES u (a)', 'CONSTRAINT c', 'FOREIGN KEY (a) u (a)']) {
    assert.deepEqual(lines('hdbtable', `TABLE t (${tail})`), [], tail);
  }
  assert.doesNotThrow(() => relations('hdbtable', 'TABLE t (FOREIGN KEY (a REFERENCES u (b'));
});

test('.hdbconstraint: the relation of a table of another file', () => {
  const text = `CONSTRAINT "shop::FK_ITEM_ORDER"\nON "shop::Items" FOREIGN KEY (ORDER_ID, "lineNo")\nREFERENCES sales."shop::Orders" (ID, "no") ON UPDATE CASCADE`;
  const c = content('hdbconstraint', text, 'db/src/fk.hdbconstraint');
  assert.deepEqual(c.objects, []);
  assert.deepEqual(c.relations, [
    {
      kind: 'foreign-key',
      name: 'shop::FK_ITEM_ORDER',
      target: { schema: 'SALES', name: 'shop::Orders' },
      written: 'sales."shop::Orders"',
      sourceColumns: ['ORDER_ID', 'lineNo'],
      targetColumns: ['ID', 'no'],
      onUpdate: 'CASCADE',
      start: 0,
      end: text.length,
      source: { name: 'shop::Items' },
      file: `${ROOT}/db/src/fk.hdbconstraint`,
      root: ROOT,
      path: 'db/src/fk.hdbconstraint',
      language: 'hdbconstraint',
    },
  ]);
});

test('.hdbconstraint: other statements give no relation', () => {
  for (const text of ['', 'CONSTRAINT c', 'CONSTRAINT c ON t', 'CONSTRAINT c ON t UNIQUE (a)', 'ON t FOREIGN KEY (a) REFERENCES u (a)', 'INDEX i ON t (a)']) {
    assert.deepEqual(content('hdbconstraint', text), { objects: [] }, text);
  }
});

// ---------------------------------------------------------------------------
// WITH ASSOCIATIONS
// ---------------------------------------------------------------------------

test('WITH ASSOCIATIONS: of a table, with cardinality, alias, default filter and condition', () => {
  const text = `COLUMN TABLE "shop::Orders" (ID INT, CUSTOMER_ID INT) WITH ASSOCIATIONS (
    MANY TO ONE JOIN "shop::Customers" AS "buyer" ON "buyer".ID = CUSTOMER_ID,
    ONE TO MANY JOIN items ON items.order_id = "shop::Orders".id AND items.kind = 'A' WITH DEFAULT FILTER items.open = 1
  ) UNLOAD PRIORITY 5`;
  const all = relations('hdbtable', text);
  assert.deepEqual(all.map(line), ['buyer (CUSTOMER_ID) -> (ID) shop::Customers', 'ITEMS (ID) -> (ORDER_ID) ITEMS']);
  assert.ok(all.every((r) => r.kind === 'unmanaged-association'));
  assert.deepEqual(all.map((r) => r.cardinality), [
    { sourceMax: '*', targetMax: 1 },
    { sourceMax: 1, targetMax: '*' },
  ]);
  assert.deepEqual(all.map((r) => r.condition), ['"buyer".ID = CUSTOMER_ID', `items.order_id = "shop::Orders".id AND items.kind = 'A'`]);
});

test('WITH ASSOCIATIONS: of a view, after its sources; a passed-on association gives no relation', () => {
  const all = relations(
    'hdbview',
    `VIEW v_orders AS SELECT id, customer_id FROM orders o WHERE o.open = 1
     WITH ASSOCIATIONS (JOIN customers buyer ON (buyer.id = customer_id), orders.items AS lines, region)`
  );
  assert.deepEqual(all.map((r) => `${r.kind} ${line(r)}`), [
    'view-source - (?) -> (?) ORDERS',
    'unmanaged-association BUYER (CUSTOMER_ID) -> (ID) CUSTOMERS',
  ]);
  assert.equal(all[1].cardinality, undefined);
});

test('WITH ASSOCIATIONS: only certain comparisons give columns', () => {
  const pairs = (condition: string): string => {
    const [r] = relations('hdbtable', `TABLE t (a INT) WITH ASSOCIATIONS (JOIN u AS x ON ${condition})`);
    assert.ok(r.condition, condition);
    return ends(r.sourceColumns, r.targetColumns);
  };
  assert.equal(pairs('a = x.b AND (x.c = d)'), '(A, D) -> (B, C)');
  assert.equal(pairs('a = x.b AND (x.c = d OR x.c IS NULL)'), '(A) -> (B)');
  assert.equal(pairs('a = x.b OR x.c = d'), '(?) -> (?)');
  assert.equal(pairs('a = b'), '(?) -> (?)');
  assert.equal(pairs('a = "A" AND x.c = d'), '(A, D) -> (A, C)', 'one name on both sides');
  assert.equal(pairs('a = "a"'), '(?) -> (?)', 'two names');
  assert.equal(pairs('t.a = a'), '(?) -> (?)');
  assert.equal(pairs('x.a = x.b'), '(?) -> (?)');
  assert.equal(pairs('other.a = x.b'), '(?) -> (?)');
  assert.equal(pairs('UPPER(a) = x.b'), '(?) -> (?)');
  assert.equal(pairs('a < x.b'), '(?) -> (?)');
  assert.equal(pairs('NOT a = x.b'), '(?) -> (?)');
});

test('associations: a condition that its pairs match only in part is marked', () => {
  const sql = (rest: string): (false | undefined)[] => relations('hdbtable', `TABLE t (a INT) WITH ASSOCIATIONS (JOIN u AS x ON ${rest})`).map((r) => r.pairsComplete);
  for (const whole of ['a = x.b', '(a = x.b)', 'a = x.b AND (x.c = d AND ID = ID)']) assert.deepEqual(sql(whole), [undefined], whole);
  for (const part of ["a = x.b AND x.c = 'A'", 'a = x.b AND x.c IS NULL', 'a = x.b AND (x.c = d OR x.c = a)', 'a = x.b AND x.c < d', 'a = x.b AND c = d', 'a = x.b WITH DEFAULT FILTER x.c = 1']) {
    assert.deepEqual(sql(part), [false], part);
  }
  assert.deepEqual(sql('a = x.b OR x.c = d'), [undefined], 'no pairs at all');
  const cds = (on: string): (false | undefined)[] =>
    relations('hdbcds', `entity E { key id : Integer; x : Integer; a : Association to F on ${on}; m : Association to F; }; `).map((r) => r.pairsComplete);
  assert.deepEqual(cds('a.id = x and (a.no = id)'), [undefined, undefined]);
  for (const part of ["a.id = x and a.kind = 'A'", 'a.id = x and a.no <> id', 'a.id = x and not a.no = id', 'a.id = x and a.no = 1']) assert.deepEqual(cds(part), [false, undefined], part);
});

// ---------------------------------------------------------------------------
// the objects a view reads
// ---------------------------------------------------------------------------

test('view sources: joins, lists, unions, derived tables and subqueries, each object once', () => {
  assert.deepEqual(viewSources('SELECT * FROM a JOIN s.b AS x ON a.id = x.id LEFT OUTER MANY TO ONE JOIN "n::C" ON 1 = 1, d, e AS f WHERE a.x IN (1, 2)'), [
    'A', 'S.B', 'n::C', 'D', 'E',
  ]);
  assert.deepEqual(viewSources(`SELECT * FROM a FOR SYSTEM_TIME AS OF '2020-01-01', b ORDER BY c, d`), ['A', 'B']);
  assert.deepEqual(viewSources('SELECT x, y FROM a UNION ALL (SELECT x, y FROM b) EXCEPT SELECT x, y FROM a ORDER BY x, y'), ['A', 'B']);
  assert.deepEqual(viewSources('(SELECT x FROM a) UNION ((SELECT x FROM b) UNION SELECT x FROM c)'), ['A', 'B', 'C']);
  assert.deepEqual(viewSources('SELECT * FROM (SELECT * FROM a) p, (b JOIN c ON b.i = c.i), LATERAL (SELECT * FROM d) q'), ['A', 'B', 'C', 'D']);
  assert.deepEqual(viewSources('SELECT (SELECT MAX(n) FROM a) AS m FROM b WHERE EXISTS (SELECT 1 FROM c) AND k IN (SELECT k FROM d) GROUP BY e, f'), ['A', 'B', 'C', 'D']);
});

test('view sources: the source range is the name', () => {
  const text = 'VIEW v AS SELECT * FROM sales."n::Orders" o';
  const [r] = relations('hdbview', text);
  assert.equal(text.slice(r.start, r.end), 'sales."n::Orders"');
  assert.equal(r.written, 'sales."n::Orders"');
});

test('view sources: WITH queries are no objects where they are visible', () => {
  assert.deepEqual(viewSources('WITH c AS (SELECT * FROM a), d (x, y) AS (SELECT x, y FROM c JOIN b ON 1 = 1) SELECT * FROM c, d, e'), ['A', 'B', 'E']);
  assert.deepEqual(viewSources('WITH a AS (SELECT * FROM a) SELECT * FROM a'), ['A'], 'the definition reads the object');
  assert.deepEqual(viewSources('SELECT * FROM (WITH c AS (SELECT * FROM a) SELECT * FROM c) JOIN c ON 1 = 1'), ['A', 'C'], 'not visible outside');
  assert.deepEqual(viewSources('WITH c AS (SELECT * FROM a) SELECT * FROM s.c'), ['A', 'S.C'], 'a schema names an object');
});

test('view sources: FROM inside a call, table variables and built-in table functions are none; other functions are', () => {
  assert.deepEqual(viewSources(`SELECT EXTRACT(YEAR FROM d), TRIM(LEADING '0' FROM code) FROM a`), ['A']);
  assert.deepEqual(viewSources('SELECT * FROM SERIES_GENERATE_INTEGER(1, 0, 10), a'), ['A']);
  assert.deepEqual(viewSources(`SELECT * FROM JSON_TABLE(a.doc, '$' COLUMNS (x INT PATH '$.x')) j`), []);
  assert.deepEqual(viewSources('SELECT * FROM "n::open_lines"(5, (SELECT MAX(i) FROM a)), my_lines(1) m, b'), ['n::open_lines', 'A', 'MY_LINES', 'B']);
  assert.deepEqual(viewSources('SELECT * FROM HIERARCHY (SOURCE nodes SIBLING ORDER BY pos) h JOIN b ON 1 = 1'), ['NODES', 'B']);
  assert.deepEqual(viewSources('SELECT * FROM HIERARCHY (SOURCE (SELECT * FROM nodes) START WHERE parent_id IS NULL)'), ['NODES']);
  assert.deepEqual(viewSources('SELECT 1 AS one'), []);
});

test('view sources: a Classic query; its range is the file', () => {
  const text = 'schema = "RETAIL"; query = "SELECT * FROM \\"RETAIL\\".\\"retail.model::Shops\\" s JOIN regions r ON s.r = r.r";';
  const all = relations('hdbview', text);
  assert.deepEqual(all.map(target), ['RETAIL.retail.model::Shops', 'REGIONS']);
  assert.deepEqual([all[0].start, all[0].end], [0, text.length]);
  assert.deepEqual(sources('hdbview', 'schema = "RETAIL";'), []);
});

// ---------------------------------------------------------------------------
// CDS
// ---------------------------------------------------------------------------

const ENTITIES = (elements: string): string => `namespace shop;
  context Model {
    entity Customer { key id : Integer; name : String(40); };
    entity Order { key id : Integer; customerId : Integer; ${elements} };
  };`;
const association = (element: string): IndexedRelation => {
  const all = relations('hdbcds', ENTITIES(element));
  assert.equal(all.length, 1, element);
  return all[0];
};

test('CDS: managed associations with the columns they generate', () => {
  const r = association('customer : Association[1] to Customer { id };');
  assert.equal(r.kind, 'managed-association');
  assert.equal(line(r), 'customer (customer.id) -> (id) shop::Model.Customer');
  assert.equal(r.key, undefined);
  assert.equal(line(association('home : association to Customer { address.city as town, address.zip } not null;')), 'home (home.town, home.address.zip) -> (address.city, address.zip) shop::Model.Customer');
  assert.equal(line(association('"the customer" : Association to Customer;')), 'the customer (?) -> (?) shop::Model.Customer');
  assert.equal(association('key customer : Association to Customer;').key, true);
  const text = ENTITIES('@Comment: \'x\' customer : Association to Customer { id };');
  const [named] = relations('hdbcds', text);
  assert.equal(text.slice(named.start, named.end), 'customer : Association to Customer { id }');
});

test('CDS: unmanaged associations with their condition', () => {
  const r = association('customer : Association[0..1] to Customer on customer.id = customerId;');
  assert.equal(r.kind, 'unmanaged-association');
  assert.equal(line(r), 'customer (customerId) -> (id) shop::Model.Customer');
  assert.equal(r.condition, 'customer.id = customerId');
  assert.equal(line(association(`c : Association[*] to Customer on (c.id = customerId and c.name = head.name) and c.kind = 'A';`)), 'c (customerId, head.name) -> (id, name) shop::Model.Customer');
  assert.equal(line(association('c : Association to Customer on c.id = customerId or c.id = 0;')), 'c (?) -> (?) shop::Model.Customer');
  assert.equal(line(association('c : Association to Customer on c.id - customerId < 7;')), 'c (?) -> (?) shop::Model.Customer');
  assert.equal(line(association('c : Association to Customer on id = id;')), 'c (?) -> (?) shop::Model.Customer', 'both are elements of the source');
  const via = association('tags : Association[*] to Customer via entity OrderTag;');
  assert.deepEqual([via.kind, via.sourceColumns, via.condition], ['unmanaged-association', undefined, undefined]);
});

test('CDS: cardinality, composition', () => {
  const card = (brackets: string): RelationCardinality | undefined => association(`c : Association${brackets} to Customer { id };`).cardinality;
  assert.equal(card(''), undefined);
  assert.deepEqual(card('[1]'), { targetMin: 0, targetMax: 1 });
  assert.deepEqual(card('[0..1]'), { targetMin: 0, targetMax: 1 });
  assert.deepEqual(card('[1..1]'), { targetMin: 1, targetMax: 1 });
  assert.deepEqual(card('[ 2 .. 7 ]'), { targetMin: 2, targetMax: 7 });
  assert.deepEqual(card('[*]'), { targetMin: 0, targetMax: '*' });
  assert.deepEqual(card('[]'), { targetMin: 0, targetMax: '*' });
  assert.deepEqual(card('[1, 0..*]'), { sourceMax: 1, targetMin: 0, targetMax: '*' });
  assert.deepEqual(card('[*, 1]'), { sourceMax: '*', targetMin: 0, targetMax: 1 });
  const items = association('items : Composition[*] to Customer on items.id = id;');
  assert.equal(items.composition, true);
  assert.equal(association('c : Association to Customer;').composition, undefined);
});

test('CDS: names of the file, of outer contexts, of using and of the catalog', () => {
  const all = relations(
    'hdbdd',
    `namespace shop.model;
     using shop.common::Geo.Region;
     using shop.common::Geo as geo;
     using shop.common::People.Person as P;
     @Schema: 'SHOP'
     context Sales {
       entity Customer { key id : Integer; };
       context Inner {
         entity Customer { key id : Integer; };
         entity Order {
           key id : Integer;
           near  : Association to Customer;
           far   : Association to Sales.Customer;
           later : Association to Stock;
           a     : Association to Region;
           b     : Association to geo.Country;
           c     : Association to P;
           d     : Association to shop.other::Ctx.Thing;
           e     : Association to NATIVE_TABLE;
         };
       };
       entity Stock { key id : Integer; };
     };`
  );
  assert.deepEqual(all.map((r) => `${r.name} ${target(r)}`), [
    'near shop.model::Sales.Inner.Customer',
    'far shop.model::Sales.Customer',
    'later shop.model::Sales.Stock',
    'a shop.common::Geo.Region',
    'b shop.common::Geo.Country',
    'c shop.common::People.Person',
    'd shop.other::Ctx.Thing',
    'e SHOP.NATIVE_TABLE',
  ]);
  assert.equal(all[4].written, 'geo.Country');
});

test('CDS: types, plain and virtual elements give no relation', () => {
  assert.deepEqual(lines('hdbcds', 'context M { type T { c : Association to E; }; entity E { key id : Integer; association : String(10); virtual v : Association to E; }; };'), []);
});

test('CDS: view sources with joins, unions, association paths and native tables', () => {
  const views = (view: string): string[] => sources('hdbcds', `namespace n; context M { entity E { key id : Integer; f : Association to F; }; entity F { key id : Integer; }; ${view} };`);
  assert.deepEqual(views('view V as select from E { id, f.id as fid } where id > 1 order by id;'), ['n::M.E']);
  assert.deepEqual(views('view V as select from E as A join (F as X full outer join GG as G on (X.id = G.id)) on A.id = X.id { A.id };'), ['n::M.E', 'n::M.F', 'GG']);
  assert.deepEqual(views('view V as select from E { id } union all select from F { id } union select from E distinct { id };'), ['n::M.E', 'n::M.F']);
  assert.deepEqual(views('view V as select from E.f { id };'), ['n::M.E']);
  assert.deepEqual(views('view V with parameters p : Integer as select from E[id = :p] TOP 10 { id };'), ['n::M.E']);
});

test('CDS: associations of a mixin are relations of the view and no columns', () => {
  const c = content(
    'hdbcds',
    `namespace n; context M { entity E { key id : Integer; b : Integer; }; view VF as select from E { id as vy };
     view VE as select from E mixin { f : Association[1] to VF on f.vy = $projection.vb; g : Association to VF on g.vy = b; } into { id as va, b as vb, f, g as vg }; };`
  );
  const view = c.objects.find((o) => o.name === 'M.VE')!;
  assert.deepEqual(view.columns?.map((x) => x.name), ['va', 'vb']);
  assert.equal(view.columnsComplete, true);
  assert.deepEqual(view.relations?.map((r) => `${r.kind} ${line(r)}`), [
    'view-source - (?) -> (?) n::M.E',
    'unmanaged-association f (vb) -> (vy) n::M.VF',
    'unmanaged-association g (?) -> (?) n::M.VF',
  ]);
});

test('CDS: broken associations do not throw', () => {
  for (const element of ['a : Association', 'a : Association[', 'a : Association to', 'a : Association to ;', 'a : Association[1 to X', 'a : Association to Customer on', 'a : Association to Customer {', 'a : Composition of Customer;']) {
    assert.doesNotThrow(() => relations('hdbcds', ENTITIES(element)), element);
  }
});

// ---------------------------------------------------------------------------
// resolution
// ---------------------------------------------------------------------------

test('resolution: targets in the index, through synonyms, and external ones', () => {
  const index = indexOf({
    'fk.hdbconstraint': ['hdbconstraint', 'CONSTRAINT c ON orders FOREIGN KEY (rid) REFERENCES regions (id)'],
    'lost.hdbconstraint': ['hdbconstraint', 'CONSTRAINT c2 ON missing FOREIGN KEY (rid) REFERENCES regions (id)'],
    'orders.hdbtable': ['hdbtable', 'TABLE orders (id INT PRIMARY KEY, cid INT REFERENCES cust_syn, rid INT, x INT REFERENCES "Ext"."T" (k), y INT REFERENCES ext_syn (k))'],
    'customers.hdbtable': ['hdbtable', 'TABLE "shop::Customers" (id INT PRIMARY KEY)'],
    'regions.hdbtable': ['hdbtable', 'TABLE regions (id INT PRIMARY KEY)'],
    's.hdbsynonym': ['hdbsynonym', '{ "CUST_SYN": { "target": { "object": "shop::Customers" } }, "EXT_SYN": { "target": { "object": "T", "schema": "ERP" } } }'],
    'v.hdbview': ['hdbview', 'VIEW v AS SELECT * FROM orders, lines_of(1), DUMMY'],
    'f.hdbfunction': ['hdbfunction', 'FUNCTION lines_of (i INT) RETURNS TABLE (a INT) AS BEGIN RETURN SELECT 1 AS a FROM dummy; END'],
  });
  const model = new Set(['foreign-key', 'view-source'] as const);
  assert.deepEqual(index.relations(model).map(resolved), [
    'ORDERS (RID) -> (ID) REGIONS',
    '? (RID) -> (ID) REGIONS',
    'ORDERS (CID) -> (ID) Customers via CUST_SYN',
    'ORDERS (X) -> (k) external "Ext"."T"'.replace('(k)', '(K)'),
    'ORDERS (Y) -> (K) EXT_SYN',
    'V (?) -> (?) ORDERS',
    'V (?) -> (?) LINES_OF',
    'V (?) -> (?) external DUMMY',
  ]);
});

test('resolution: a routine or table type of the target name is no target', () => {
  const index = indexOf({
    'p.hdbprocedure': ['hdbprocedure', 'PROCEDURE target (IN a INT) AS BEGIN END'],
    'f.hdbfunction': ['hdbfunction', 'FUNCTION target () RETURNS TABLE (a INT) AS BEGIN RETURN SELECT 1 AS a FROM dummy; END'],
    'tt.hdbtabletype': ['hdbtabletype', 'TYPE target AS TABLE (a INT)'],
    't.hdbtable': ['hdbtable', 'TABLE t (a INT REFERENCES target (a))'],
  });
  assert.deepEqual(index.relations(new Set(['foreign-key'])).map(resolved), ['T (A) -> (A) external target']);
});

test('resolution: a foreign key without columns refers to the key in key order', () => {
  const target = (fk: string, pk: string): string =>
    resolved(indexOf({ 'a.hdbtable': ['hdbtable', `TABLE a (x INT, y INT, ${fk})`], 'b.hdbtable': ['hdbtable', `TABLE b (p INT, q INT, r INT${pk})`] }).relations()[0]);
  assert.equal(target('FOREIGN KEY (x, y) REFERENCES b', ', PRIMARY KEY (q, p)'), 'A (X, Y) -> (Q, P) B');
  assert.equal(target('FOREIGN KEY (x) REFERENCES b', ', PRIMARY KEY (q, p)'), 'A (X) -> (?) B', 'another number of columns');
  assert.equal(target('FOREIGN KEY (x) REFERENCES b', ''), 'A (X) -> (?) B', 'no key');
  assert.equal(target('FOREIGN KEY (x) REFERENCES b (r)', ', PRIMARY KEY (q)'), 'A (X) -> (R) B');
  const classic = content('hdbtable', 'table.columns = [{name = "A"; sqlType = INTEGER;}, {name = "B"; sqlType = INTEGER;}]; table.primaryKey.pkcolumns = ["B", "A"];');
  assert.deepEqual(classic.objects[0].primaryKey, ['B', 'A']);
});

test('resolution: managed associations use the key of the target, also through key associations', () => {
  const index = indexOf({
    'geo.hdbcds': [
      'hdbcds',
      `namespace n; context Geo {
         entity Country { key code : String(3); name : String(40); };
         entity Region { key toCountry : Association[1] to Country; key no : Integer; };
       };`,
    ],
    'org.hdbcds': [
      'hdbcds',
      `namespace n; using n::Geo.Region; context Org {
         entity Site {
           key id : Integer;
           region  : Association to Region;
           country : Association to Region { toCountry };
           land    : Association to Region { toCountry as l };
           path    : Association to Region { no, toCountry.code };
           lost    : Association to Missing;
         };
         view Regions as select from Region.toCountry { code };
       };`,
    ],
  });
  assert.deepEqual(index.relations().map(resolved), [
    'Geo.Region (toCountry.code) -> (code) Geo.Country',
    'Org.Site (region.toCountry.code, region.no) -> (toCountry.code, no) Geo.Region',
    'Org.Site (country.toCountry.code) -> (toCountry.code) Geo.Region',
    'Org.Site (land.l.code) -> (toCountry.code) Geo.Region',
    'Org.Site (path.no, path.toCountry.code) -> (no, toCountry.code) Geo.Region',
    'Org.Site (?) -> (?) external Missing',
    'Org.Regions (?) -> (?) Geo.Region',
  ]);
});

test('resolution: associations whose keys form a cycle keep no columns', () => {
  const index = indexOf({
    'c.hdbcds': ['hdbcds', 'context C { entity A { key b : Association to B; }; entity B { key a : Association to A; }; entity S { key s : Association to S; }; };'],
  });
  assert.deepEqual(index.relations().map(resolved), ['C.A (?) -> (?) C.B', 'C.B (?) -> (?) C.A', 'C.S (?) -> (?) C.S']);
});

test('resolution: the file comes first, then the workspace folder', () => {
  const files: Record<string, [string, string]> = {
    'parent.hdbtable': ['hdbtable', 'TABLE parent (id INT PRIMARY KEY)'],
    'child.hdbtable': ['hdbtable', 'TABLE child (p INT REFERENCES parent)'],
    'fk.hdbconstraint': ['hdbconstraint', 'CONSTRAINT c ON child FOREIGN KEY (p) REFERENCES parent'],
    'm.hdbcds': ['hdbcds', 'context M { entity A { key id : Integer; }; entity B { key id : Integer; a : Association to A; }; };'],
    'm_copy.hdbcds': ['hdbcds', 'context M { entity A { key id : Integer; }; entity B { key id : Integer; a : Association to A; }; };'],
  };
  const index = indexOf(files, 'mem://copy', indexOf(files));
  const all = index.relations();
  assert.equal(all.length, 8);
  for (const r of all) {
    const at = r.relation as Partial<ExternalRelation>;
    assert.equal(r.target?.root, at.root ?? r.source?.root);
    if (r.source?.language === 'hdbcds') assert.equal(r.target?.file, r.source.file);
    assert.equal(r.source?.root, r.target?.root);
  }
});

test('resolution: several matches with different columns are uncertain', () => {
  const uncertain = (...targets: string[]): (true | undefined)[] => {
    const index = indexOf({ 'a.hdbtable': ['hdbtable', 'TABLE a (x INT REFERENCES b (id))'], 'v.hdbview': ['hdbview', 'VIEW v AS SELECT * FROM b'] });
    targets.forEach((text, i) => index.set(`${ROOT}/b${i}`, content('hdbtable', text, `b${i}.hdbtable`)));
    return index.relations().map((r) => r.uncertain);
  };
  assert.deepEqual(uncertain('TABLE b (id INT)'), [undefined, undefined]);
  assert.deepEqual(uncertain('TABLE b (id INT)', 'TABLE s.b (id INT)'), [undefined, undefined]);
  assert.deepEqual(uncertain('TABLE b (id INT)', 'TABLE s.b (id INT, n INT)'), [true, undefined], 'a view source has no such mark');
  const source = indexOf({
    'fk.hdbconstraint': ['hdbconstraint', 'CONSTRAINT c ON a FOREIGN KEY (x) REFERENCES b (id)'],
    'a.hdbtable': ['hdbtable', 'TABLE a (x INT)'],
    'a2.hdbtable': ['hdbtable', 'TABLE s.a (x INT, y INT)'],
    'b.hdbtable': ['hdbtable', 'TABLE b (id INT)'],
  });
  assert.deepEqual(source.relations().map((r) => r.uncertain), [true]);
});

test('resolution: relationsOf gives the foreign keys and associations from and to an object, for the current files', () => {
  const index = indexOf({
    'a.hdbtable': ['hdbtable', 'TABLE a (id INT PRIMARY KEY, up INT REFERENCES a, b INT REFERENCES b)'],
    'b.hdbtable': ['hdbtable', 'TABLE b (id INT PRIMARY KEY)'],
    'v.hdbview': ['hdbview', 'VIEW v AS SELECT * FROM b'],
  });
  const of = (name: string): string[] => index.relationsOf(index.resolve({ name })!.object).map(resolved);
  assert.deepEqual(of('A'), ['A (UP) -> (ID) A', 'A (B) -> (ID) B']);
  assert.deepEqual(of('B'), ['A (B) -> (ID) B']);
  assert.deepEqual(of('V'), []);
  index.set(`${ROOT}/a.hdbtable`, content('hdbtable', 'TABLE a (id INT PRIMARY KEY)', 'a.hdbtable'));
  assert.deepEqual(of('B'), []);
});

test('resolution: a changed relation announces no name', () => {
  const before = content('hdbtable', 'TABLE a (x INT, y INT)');
  assert.deepEqual([...changedSignatureNames(before, content('hdbtable', 'TABLE a (x INT REFERENCES b, y INT)'))], []);
  assert.deepEqual([...changedSignatureNames(before, content('hdbtable', 'TABLE a (x INT REFERENCES b, z INT)'))], ['A']);
});
