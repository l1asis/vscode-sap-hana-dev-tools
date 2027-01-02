/**
 * The columns of views in the workspace schema index (`docs/specs/diagnostics/workspace-index.md` §3.8): the types of
 * the columns a view reads from other files, the columns that a `*` stands for, the names that a change of a source
 * announces, and the findings of `HANA-LINT-411` and `412` over a view.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex, type FileSchemaContent, type IndexedObject } from '../src/analyzer/schema-index';
import { workspaceDocumentSymbols } from '../src/sql/workspace-intellisense';
import type { PlatformId } from '../src/analyzer/target-platforms';

const ROOT = 'mem://ws';
const read = (p: string, text: string, root = ROOT): FileSchemaContent =>
  extractSchemaContent({ text, languageId: p.slice(p.lastIndexOf('.') + 1), file: `${root}/${p}`, root, path: p });

/** An index of `files`: path -> text; a path that starts with `mem://` names its own workspace folder. */
function indexOf(files: Record<string, string>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [key, text] of Object.entries(files)) {
    const other = /^(mem:\/\/\w+)\/(.*)$/.exec(key);
    const [root, p] = other ? [other[1], other[2]] : [ROOT, key];
    index.set(`${root}/${p}`, read(p, text, root));
  }
  return index;
}
const objectOf = (index: SchemaIndex, name: string): IndexedObject => {
  const o = index.lookup({ name })[0];
  assert.ok(o, `${name} is not in the index`);
  return o;
};
/** `<name> <type>` per column, and `...` when the list misses some. */
const show = (index: SchemaIndex, name: string): string[] => {
  const o = objectOf(index, name);
  return [...(o.columns ?? []).map((c) => `${c.name} ${c.type || '?'}`), ...(index.hasAllColumns(o) ? [] : ['...'])];
};

const TABLES: Record<string, string> = {
  'src/orders.hdbtable': 'COLUMN TABLE "app::orders" (id INTEGER PRIMARY KEY, customer INTEGER NOT NULL, status NVARCHAR(10), "netAmount" DECIMAL(15, 2))',
  'src/customers.hdbtable': 'COLUMN TABLE customers (id INTEGER PRIMARY KEY, name NVARCHAR(60), city NVARCHAR(40))',
};
/** The columns of `VIEW v <text>` next to the tables and `more` files. */
const columns = (text: string, more: Record<string, string> = {}): string[] => show(indexOf({ 'src/v.hdbview': `VIEW v ${text}`, ...TABLES, ...more }), 'V');

const ORDERS = ['ID INTEGER', 'CUSTOMER INTEGER', 'STATUS NVARCHAR(10)', 'netAmount DECIMAL(15, 2)'];
const CUSTOMERS = ['ID INTEGER', 'NAME NVARCHAR(60)', 'CITY NVARCHAR(40)'];

// ---------------------------------------------------------------------------
// Plain columns
// ---------------------------------------------------------------------------

test('columns: plain names, aliases and qualifiers take the type of the column they read', () => {
  assert.deepEqual(columns('AS SELECT id, status AS state, "netAmount" net, t.customer FROM "app::orders" AS t'), [
    'ID INTEGER', 'STATE NVARCHAR(10)', 'NET DECIMAL(15, 2)', 'CUSTOMER INTEGER',
  ]);
  assert.deepEqual(columns('AS SELECT "app::orders".status, SYS."app::orders".id AS a FROM "app::orders"'), ['STATUS NVARCHAR(10)', 'A INTEGER']);
  assert.deepEqual(columns('AS SELECT DISTINCT TOP 3 city FROM customers WHERE id > 1 GROUP BY city ORDER BY city LIMIT 5'), ['CITY NVARCHAR(40)']);
});

test('columns: an expression and a call have a type, another letter case and an unknown name have none', () => {
  assert.deepEqual(columns('AS SELECT id + 1 AS a, UPPER(name) AS b, "Name" AS c, none AS d, CURRENT_DATE AS e, CASE WHEN id = 1 THEN city ELSE name END f, NULL AS g FROM customers'), [
    'A INTEGER', 'B NVARCHAR', 'C ?', 'D ?', 'E DATE', 'F NVARCHAR(60)', 'G VARCHAR(1)',
  ]);
  assert.deepEqual(columns('AS SELECT id + customer, status FROM "app::orders"'), ['STATUS NVARCHAR(10)', '...']);
});

test('columns: calculations, strings and choices have the types of SAP HANA 2.0', () => {
  const tables = { 'src/prices.hdbtable': 'COLUMN TABLE prices (id INTEGER, net DECIMAL(15, 2), rate DECIMAL(5, 2), code NVARCHAR(5), made DATE)' };
  const types = (items: string, platforms?: readonly PlatformId[]): string[] => {
    const index = indexOf({ ...tables, 'src/v.hdbview': `VIEW v AS SELECT ${items} FROM prices AS p` });
    if (platforms) index.usePlatforms(platforms);
    return show(index, 'V');
  };
  assert.deepEqual(types("net * (1 + rate / 100) AS gross, p.net /* x */ * 2 AS twice, code || '-' || id AS label, COALESCE(net, 0) AS n, CASE WHEN id > 1 THEN 'yes' ELSE 'no' END AS flag"), [
    'GROSS DECIMAL(25, 8)', 'TWICE DECIMAL(16, 2)', 'LABEL NVARCHAR(17)', 'N DECIMAL(15, 2)', 'FLAG VARCHAR(3)',
  ]);
  assert.deepEqual(types('SUM(net) AS s, MAX(made) AS m, ROW_NUMBER() OVER (ORDER BY id) AS r, CAST(id AS NVARCHAR(10)) AS c, TO_DECIMAL(code, 9, 3) AS d'), [
    'S DECIMAL(18, 2)', 'M DATE', 'R BIGINT', 'C NVARCHAR(10)', 'D DECIMAL(9, 3)',
  ]);
  // an error, a subquery, a function of the workspace, and a text that the index does not keep
  assert.deepEqual(types(`made + 1 AS a, (SELECT MAX(id) FROM prices) AS b, "app::f"(id) AS c, ${'id + '.repeat(500)}id AS d`), ['A ?', 'B ?', 'C ?', 'D ?']);
  // the types are not confirmed for SAP HANA Cloud
  assert.deepEqual(types('id + 1 AS a, id AS b', ['cloud']), ['A ?', 'B INTEGER']);
  assert.deepEqual(types('id + 1 AS a', ['hdi', 'cloud']), ['A INTEGER']);
});

test('columns: a join reads a bare name from the one source that has it', () => {
  const join = 'FROM "app::orders" AS o LEFT OUTER MANY TO ONE JOIN customers c ON o.customer = c.id AND c.id IN (1, 2)';
  assert.deepEqual(columns(`AS SELECT o.id, c.id AS cid, status, name, id AS either ${join}`), [
    'ID INTEGER', 'CID INTEGER', 'STATUS NVARCHAR(10)', 'NAME NVARCHAR(60)', 'EITHER ?',
  ]);
  assert.deepEqual(columns('AS SELECT name, x.n, x.name AS m FROM customers, missing AS x'), ['NAME NVARCHAR(60)', 'N ?', 'M ?']);
  assert.deepEqual(columns('AS SELECT status, name FROM ("app::orders" o INNER JOIN customers c ON o.customer = c.id)'), ['STATUS NVARCHAR(10)', 'NAME NVARCHAR(60)']);
  assert.deepEqual(columns('AS SELECT status, PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY id) AS m, customer FROM "app::orders" GROUP BY status'), [
    'STATUS NVARCHAR(10)', 'M ?', 'CUSTOMER INTEGER',
  ]);
});

test('columns: a column list names the columns by position', () => {
  assert.deepEqual(columns('(a, b, c) AS SELECT name, id * 2, city FROM customers'), ['A NVARCHAR(60)', 'B INTEGER', 'C NVARCHAR(40)']);
  assert.deepEqual(columns('(a, b, c) AS SELECT * FROM customers'), ['A INTEGER', 'B NVARCHAR(60)', 'C NVARCHAR(40)']);
  // After a `*` that is not known the positions are not certain.
  assert.deepEqual(columns('(a, b, c) AS SELECT name, x.*, id FROM customers, missing AS x'), ['A NVARCHAR(60)', 'B ?', 'C ?']);
});

// ---------------------------------------------------------------------------
// `*`
// ---------------------------------------------------------------------------

test('star: the columns of every source, of one source, and between other items', () => {
  assert.deepEqual(columns('AS SELECT * FROM "app::orders"'), ORDERS);
  assert.deepEqual(columns('AS SELECT * FROM customers AS c, "app::orders" AS o'), [...CUSTOMERS, ...ORDERS]);
  assert.deepEqual(columns('AS SELECT o.id AS oid, c.*, o.status FROM "app::orders" AS o JOIN customers AS c ON o.customer = c.id'), [
    'OID INTEGER', ...CUSTOMERS, 'STATUS NVARCHAR(10)',
  ]);
  assert.deepEqual(columns('AS SELECT COUNT(*) AS n, id * id AS square FROM customers'), ['N BIGINT', 'SQUARE INTEGER']);
});

test('star: the list stays in part for a source that is not known, or known in part', () => {
  assert.deepEqual(columns('AS SELECT * FROM customers, missing'), [...CUSTOMERS, '...']);
  assert.deepEqual(columns('AS SELECT name, x.* FROM customers'), ['NAME NVARCHAR(60)', '...']);
  assert.deepEqual(columns('AS SELECT * FROM w', { 'src/w.hdbview': 'VIEW w AS SELECT id, id + 1 FROM customers' }), ['ID INTEGER', '...']);
  assert.deepEqual(columns('AS SELECT * FROM :lt_rows'), ['...']);
});

test('star: a column opens the star, and the outline lists it', () => {
  const text = 'VIEW v AS SELECT status, c.* FROM "app::orders", customers AS c';
  const index = indexOf({ ...TABLES, 'src/v.hdbview': text });
  const name = objectOf(index, 'V').columns!.find((c) => c.name === 'NAME')!;
  assert.equal(text.slice(name.nameStart, name.nameEnd), '*');
  assert.deepEqual([name.key, name.notNull, objectOf(index, 'V').columns![1].key], [false, false, false]);
  const outline = (content?: FileSchemaContent): string[] =>
    workspaceDocumentSymbols(index.objectsOf(`${ROOT}/src/v.hdbview`, content)).flatMap((s) => s.children.map((c) => `${c.name} ${c.detail}`));
  assert.deepEqual(outline(), ['STATUS NVARCHAR(10)', ...CUSTOMERS]);
  // A document ahead of the index: its own state counts, and nothing of it goes into the index.
  assert.deepEqual(outline(read('src/v.hdbview', 'VIEW v AS SELECT city, customer FROM customers, "app::orders"')), ['CITY NVARCHAR(40)', 'CUSTOMER INTEGER']);
  assert.deepEqual(outline(), ['STATUS NVARCHAR(10)', ...CUSTOMERS]);
  // What the file contributes keeps the declared columns.
  assert.deepEqual(index.contentOf(`${ROOT}/src/v.hdbview`)!.objects[0].columns!.map((c) => c.name), ['STATUS']);
});

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

test('sources: WITH queries and derived tables', () => {
  assert.deepEqual(columns('AS WITH q AS (SELECT id AS k, name FROM customers), r (a, b) AS (SELECT * FROM q) SELECT r.*, q.name FROM r JOIN q ON r.a = q.k'), [
    'A INTEGER', 'B NVARCHAR(60)', 'NAME NVARCHAR(60)',
  ]);
  // A WITH name hides the table, but not in its own query.
  assert.deepEqual(columns('AS WITH customers AS (SELECT city AS id FROM customers) SELECT * FROM customers'), ['ID NVARCHAR(40)']);
  assert.deepEqual(columns('AS SELECT d.n, k, d2.* FROM (SELECT name AS n, id AS k FROM customers) AS d, (SELECT status, COUNT(*) FROM "app::orders" GROUP BY status) AS d2 (s, total)'), [
    'N NVARCHAR(60)', 'K INTEGER', 'S NVARCHAR(10)', 'TOTAL BIGINT',
  ]);
  assert.deepEqual(columns('AS SELECT n FROM ((SELECT name AS n FROM customers) UNION ALL (SELECT name FROM customers)) AS u'), ['N NVARCHAR(60)']);
});

test('sources: set operators keep the type that every query has', () => {
  assert.deepEqual(columns('AS SELECT id, name, city AS c FROM customers UNION ALL SELECT customer, status, city FROM "app::orders", customers'), [
    'ID INTEGER', 'NAME ?', 'C NVARCHAR(40)',
  ]);
  assert.deepEqual(columns('AS SELECT * FROM customers EXCEPT SELECT * FROM customers WHERE id = 1'), CUSTOMERS);
  assert.deepEqual(columns('AS SELECT * FROM customers UNION SELECT * FROM missing'), ['ID ?', 'NAME ?', 'CITY ?']);
});

test('sources: views, table functions and synonyms', () => {
  const more = {
    'src/inner.hdbview': 'VIEW inner_v AS SELECT id AS k, city FROM customers',
    'src/outer.hdbview': 'VIEW outer_v AS SELECT * FROM inner_v',
    'src/tf.hdbfunction': 'FUNCTION "app::tf" (x INT) RETURNS TABLE (day DATE, n INTEGER) AS BEGIN RETURN SELECT CURRENT_DATE AS day, 1 AS n FROM dummy; END',
    'src/tt.hdbtabletype': 'TYPE "app::tt" AS TABLE (slot TIME)',
    'src/tf2.hdbfunction': 'FUNCTION "app::tf2" () RETURNS "app::tt" AS BEGIN RETURN SELECT CURRENT_TIME AS slot FROM dummy; END',
    'src/s.hdbsynonym': '{ "app::kunden": { "target": { "object": "CUSTOMERS" } } }',
  };
  assert.deepEqual(columns('AS SELECT o.*, i.city AS c FROM outer_v AS o JOIN inner_v AS i ON o.k = i.k', more), ['K INTEGER', 'CITY NVARCHAR(40)', 'C NVARCHAR(40)']);
  assert.deepEqual(columns('AS SELECT f.*, slot FROM "app::tf"(1) AS f, "app::tf2"() AS g', more), ['DAY DATE', 'N INTEGER', 'SLOT TIME']);
  assert.deepEqual(columns('AS SELECT name FROM "app::kunden"', more), ['NAME NVARCHAR(60)']);
  assert.deepEqual(columns('AS SELECT * FROM SERIES_GENERATE_DATE(\'INTERVAL 1 DAY\', \'2024-01-01\', \'2024-02-01\')'), ['...']);
});

test('sources: clauses of a table reference, and forms whose columns are not known', () => {
  assert.deepEqual(columns('AS SELECT a.name, b.city FROM customers PARTITION (1, 2) AS a JOIN customers FOR SYSTEM_TIME AS OF \'2024-01-01\' AS b ON a.id = b.id'), [
    'NAME NVARCHAR(60)', 'CITY NVARCHAR(40)',
  ]);
  assert.deepEqual(columns('AS SELECT * FROM "app::orders"[id > 1]:customer AS c'), ['...']);
  assert.deepEqual(columns('AS SELECT j.name FROM (SELECT name FROM customers FOR JSON) AS j'), ['NAME ?']);
  assert.equal(objectOf(indexOf({ 'v.hdbview': 'VIEW v AS SELECT name FROM customers FOR XML' }), 'V').columns!.length, 0);
  assert.deepEqual(
    columns('AS SELECT id, n FROM "app::orders" LEFT OUTER MANY TO ONE CASE JOIN WHEN status = \'A\' THEN RETURN name AS n FROM customers ON customer = id END'),
    ['ID INTEGER', 'N ?']
  );
});

test('sources: an object of several files counts when its files agree; the file and the folder come first', () => {
  const copy = (type: string): Record<string, string> => ({ 'gen/customers.hdbtable': `COLUMN TABLE customers (id INTEGER, name ${type}, city NVARCHAR(40))` });
  assert.deepEqual(columns('AS SELECT name FROM customers', copy('NVARCHAR(60)')), ['NAME NVARCHAR(60)']);
  assert.deepEqual(columns('AS SELECT name FROM customers', copy('NVARCHAR(99)')), ['NAME ?']);
  assert.deepEqual(columns('AS SELECT name FROM customers', { 'mem://other/customers.hdbtable': 'COLUMN TABLE customers (name NVARCHAR(99))' }), ['NAME NVARCHAR(60)']);
  const foreign = indexOf({ 'v.hdbview': 'VIEW v AS SELECT name FROM customers', 'mem://other/customers.hdbtable': 'COLUMN TABLE customers (name NVARCHAR(99))' });
  assert.deepEqual(show(foreign, 'V'), ['NAME NVARCHAR(99)']);
});

test('sources: views that read each other end', () => {
  const index = indexOf({ ...TABLES, 'a.hdbview': 'VIEW a AS SELECT b.*, city FROM b, customers', 'b.hdbview': 'VIEW b AS SELECT a.id, a.* FROM a' });
  for (const name of ['A', 'B']) assert.equal(show(index, name).pop(), '...', name);
  assert.deepEqual(show(indexOf({ 'a.hdbview': 'VIEW a AS SELECT *, 1 AS n FROM a' }), 'A'), ['N INTEGER', '...']);
});

test('classic: the query of an XS Classic view', () => {
  const index = indexOf({
    'acme/data/T.hdbtable': 'table.schemaName = "S"; table.columns = [{name = "ID"; sqlType = INTEGER;}, {name = "TEXT"; sqlType = NVARCHAR; length = 20;}];',
    'acme/data/V.hdbview': 'schema = "S"; query = "SELECT T.\\"TEXT\\" AS LABEL, * FROM \\"S\\".\\"acme.data::T\\" AS T";',
  });
  const view = objectOf(index, 'acme.data::V');
  assert.deepEqual(view.columns!.map((c) => `${c.name} ${c.type}`), ['LABEL NVARCHAR(20)', 'ID INTEGER', 'TEXT NVARCHAR(20)']);
  assert.ok(view.columns!.every((c) => c.nameStart === undefined && c.nameEnd === undefined));
});

// ---------------------------------------------------------------------------
// CDS
// ---------------------------------------------------------------------------

const CDS = `namespace app;
context m {
  type Address { street : String(30); };
  entity Person { key id : Integer; name : String(40); home : Address; boss : Association to Person; seen : LocalTime; };
  entity Desk { key code : String(4); room : hana.SMALLINT; };
  view People as select from Person as p inner join Desk as d on p.id = d.room {
    p.id, name as label, home.street, boss.id as bossId, d.code, seen
  };
  view Open as select from Person { id, home, boss as chief, boss.name as bossName, boss[id = 1].seen as bossSeen };
  view Values_ as select from Person { id + 1 as next, count(id) as n, seen as at : LocalTime, 'x' as c };
  view Both as select from Person { id, name } union select from Desk { room, code };
  view Through as select from Person.boss { name };
  view Ad as select from Person mixin { own : Association to Desk on own.room = $projection.id; } into { id, own };
};`;

test('CDS: the items of a view take the CDS and the SQL type of the element', () => {
  const index = indexOf({ 'src/m.hdbcds': CDS });
  const sql = (name: string): string[] => {
    const o = objectOf(index, `app::m.${name}`);
    return [...o.columns!.map((c) => `${c.name}: ${c.type || '?'} = ${c.sqlType ?? 'several?'}`), ...(index.knowsEveryColumn(o) ? [] : ['...'])];
  };
  assert.deepEqual(sql('People'), [
    'id: Integer = INTEGER', 'label: String(40) = NVARCHAR(40)', 'street: String(30) = NVARCHAR(30)', 'bossId: Integer = INTEGER',
    'code: String(4) = NVARCHAR(4)', 'seen: LocalTime = TIME',
  ]);
  // A structure, an association, and paths through one: how many columns they are is not certain.
  assert.deepEqual(sql('Open'), [
    'id: Integer = INTEGER', 'home: ? = several?', 'chief: ? = several?', 'bossName: ? = several?', 'bossSeen: ? = several?', '...',
  ]);
  assert.deepEqual(sql('Values_'), ['next: ? = ', 'n: ? = ', 'at: ? = ', 'c: ? = ']);
  assert.deepEqual(sql('Both'), ['id: ? = ', 'name: ? = ']);
  assert.deepEqual(sql('Through'), ['name: ? = several?', '...']);
  assert.deepEqual(sql('Ad'), ['id: Integer = INTEGER']);
});

test('CDS: a SQL view over an entity or a CDS view has SQL types, and a CDS view over a SQL table its types', () => {
  const index = indexOf({
    ...TABLES,
    'src/m.hdbcds': CDS,
    'src/v.hdbview': 'VIEW v AS SELECT d.*, p."label", "street" FROM "app::m.Desk" AS d, "app::m.People" AS p',
    'src/o.hdbview': 'VIEW o AS SELECT * FROM "app::m.Open"',
    'src/w.hdbcds': 'namespace app; using CUSTOMERS as C; view W as select from C { ID as id, NAME };',
  });
  assert.deepEqual(show(index, 'V'), ['code NVARCHAR(4)', 'room SMALLINT', 'label NVARCHAR(40)', 'street NVARCHAR(30)']);
  // The table of an entity may have its columns in another order.
  assert.equal(objectOf(index, 'V').columnsOrdered, false);
  assert.equal(show(index, 'O').pop(), '...');
  assert.deepEqual(objectOf(index, 'app::W').columns!.map((c) => [c.name, c.type, c.sqlType]), [['id', 'INTEGER', 'INTEGER'], ['NAME', 'NVARCHAR(60)', 'NVARCHAR(60)']]);
});

// ---------------------------------------------------------------------------
// Changes and diagnostics
// ---------------------------------------------------------------------------

test('announced names: a changed source announces the views that read it, at any depth, and their synonyms', () => {
  const files: Record<string, string> = {
    ...TABLES,
    'src/a.hdbview': 'VIEW a AS WITH q AS (SELECT * FROM (SELECT name FROM customers) AS d) SELECT * FROM q',
    'src/b.hdbview': 'VIEW b AS SELECT * FROM "app::a_syn"',
    'src/c.hdbview': 'VIEW c AS SELECT status FROM "app::orders"',
    'src/s.hdbsynonym': '{ "app::a_syn": { "target": { "object": "A" } } }',
  };
  const names = (p: string, change: (text: string) => string): string[] => {
    const index = indexOf(files);
    const [key, types] = [`${ROOT}/${p}`, index.cdsTypes()];
    const before = index.contentOf(key);
    index.set(key, read(p, change(files[p])));
    return [...index.dependentsOf(changedSignatureNames(before, index.contentOf(key)), types)].sort();
  };
  assert.deepEqual(names('src/customers.hdbtable', (t) => t.replace('NVARCHAR(60)', 'NVARCHAR(80)')), ['A', 'B', 'CUSTOMERS', 'a_syn']);
  assert.deepEqual(names('src/customers.hdbtable', (t) => `${t} COMMENT 'x'`), []);
  assert.deepEqual(names('src/orders.hdbtable', (t) => t.replace('NVARCHAR(10)', 'INTEGER')), ['C', 'orders']);
  // The query counts, not its offsets and spelling.
  assert.deepEqual(names('src/c.hdbview', (t) => t.replace('status', 'customer AS status')), ['C']);
  assert.deepEqual(names('src/c.hdbview', (t) => t.replace('SELECT status', 'select\n  Status')), []);
});

test('HANA-LINT-411 and 412 read the columns of a view', () => {
  const index = indexOf({
    'src/t.hdbtable': 'COLUMN TABLE "app::t" (id INTEGER, made TIME)',
    'src/v.hdbview': 'VIEW "app::v" AS SELECT t.*, id + 1 AS next FROM "app::t" AS t',
    'src/u.hdbview': 'VIEW "app::u" AS SELECT t.*, x.* FROM "app::t" AS t, "app::missing" AS x',
  });
  const findings = (body: string[], rule: string): string[] => {
    const text = ['PROCEDURE "app::p" (OUT ev_stamp TIMESTAMP)', 'LANGUAGE SQLSCRIPT AS BEGIN', ...body, 'END'].join('\n');
    return analyzeDocument({ languageId: 'hdbprocedure', text, options: { schemaIndex: index, schemaIndexFile: `${ROOT}/src/p.hdbprocedure` } })
      .filter((d) => d.ruleId === rule)
      .map((d) => text.slice(d.start, d.end));
  };
  const stamp = (column: string, name: string): string => `SELECT ADD_NANO100(${column}, 1) INTO ev_stamp FROM "${name}";`;
  assert.deepEqual(findings([stamp('made', 'app::v'), stamp('made', 'app::u'), stamp('next', 'app::v')], 'HANA-LINT-411'), ['made', 'made', 'next']);
  const insert = (name: string): string[] => [`DECLARE lt TABLE LIKE "${name}";`, 'INSERT INTO :lt VALUES (1);'];
  assert.equal(findings(insert('app::v'), 'HANA-LINT-412').length, 1);
  assert.deepEqual(findings(insert('app::u'), 'HANA-LINT-412'), []);
});
