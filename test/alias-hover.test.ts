/**
 * Table aliases and table names that qualify a column: hover and Go to Definition
 * (`docs/specs/diagnostics/workspace-index.md` §6.4, §6.6). Without VS Code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { getSqlHover, type SqlIntelliSenseOptions } from '../src/sql/intellisense-core';
import { findWorkspaceDefinitions } from '../src/sql/workspace-intellisense';
import { entityTargetAt } from '../src/xsjs/entity-intellisense';

const FILES: Record<string, string> = {
  'o.hdbtable': 'COLUMN TABLE "shop::Orders" (id BIGINT PRIMARY KEY, customer INTEGER)',
  'c.hdbtable': 'COLUMN TABLE customers (id INTEGER PRIMARY KEY, name NVARCHAR(60))',
  'i.hdbtable': 'COLUMN TABLE items (id INTEGER PRIMARY KEY, price DECIMAL(10, 2))',
  'g.hdbtable': 'COLUMN TABLE shop.goods (id INTEGER PRIMARY KEY)',
  'v.hdbview': 'VIEW big AS SELECT id FROM customers',
  's.hdbsynonym': '{ "KUNDEN": { "target": { "object": "CUSTOMERS" } } }',
  'n.hdbsequence': 'SEQUENCE numbers START WITH 1',
};
const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries(FILES)) {
  INDEX.set(path, extractSchemaContent({ text, languageId: path.split('.')[1], file: path, root: '', path }));
}

const WITH_INDEX: SqlIntelliSenseOptions = { schemaIndex: INDEX };
const hover = (code: string, options = WITH_INDEX): string => getSqlHover(code.replace('|', ''), code.indexOf('|'), options)?.markdown ?? '';
/** `here <n>: <text>` for a place in the code itself, `<file>: <text>` for one of the index. */
const definition = (code: string): string => {
  const text = code.replace('|', '');
  return findWorkspaceDefinitions(text, code.indexOf('|'), INDEX)
    .map((d) => (d.file === undefined ? `here ${d.start}: ${text.slice(d.start, d.end)}` : `${d.file}: ${FILES[d.file].slice(d.start, d.end)}`))
    .join(', ');
};
/** The definition is the alias that starts at `alias`, a text that the code has once. */
const goesTo = (code: string, alias: string): void => {
  const text = code.replace('|', '');
  assert.equal(text.split(alias).length, 2, `${alias} once in ${code}`);
  const start = text.indexOf(alias) + alias.search(/\S+$/);
  assert.equal(definition(code), `here ${start}: ${alias.slice(alias.search(/\S+$/))}`, code);
};

const CUSTOMERS = /^_Alias of CUSTOMERS_\n\n```hanasql\nTABLE CUSTOMERS \([\s\S]*NAME NVARCHAR\(60\)[\s\S]*_Workspace table_ · `c\.hdbtable`$/;
const ORDERS = /^_Alias of "shop::Orders"_\n\n```hanasql\nTABLE "shop::Orders" \(/;
const ITEMS = /^_Alias of ITEMS_\n\n```hanasql\nTABLE ITEMS \(/;

test('alias of a table: declared and used, with and without AS, quoted, before a star', () => {
  for (const code of [
    'SELECT c|.name FROM customers c',
    'SELECT |c.name FROM customers c',
    'SELECT c.name FROM customers c|',
    'SELECT c.name FROM customers AS |c',
    'SELECT c|.* FROM customers c',
    'SELECT "c c|".name FROM customers AS "c c"',
    'SELECT "c c".name FROM customers "c| c"',
    'SELECT C|.name FROM customers "C"',
    'SELECT * FROM customers c WHERE c|.id = 1 ORDER BY c.name',
    'SELECT * FROM customers c ORDER BY c.id, c|.name',
    'SELECT * FROM customers c JOIN customers d ON c|.id = d.id',
    'SELECT * FROM customers c JOIN customers d| ON c.id = d.id',
    'SELECT * FROM items i, customers c| WHERE i.id = c.id',
    'SELECT * FROM items i WHERE EXISTS (SELECT 1 FROM customers c WHERE c|.id = i.id)',
    'SELECT c|.unknown FROM customers c',
    'SELECT c|. FROM customers c',
  ]) assert.match(hover(code), CUSTOMERS, code);
  assert.match(hover('SELECT o|.id FROM "shop::Orders" AS o JOIN customers c ON c.id = o.customer'), ORDERS);
  assert.match(hover('SELECT o.id FROM "shop::Orders" AS o JOIN customers c ON c|.id = o.customer'), CUSTOMERS);
  // The column keeps its own card.
  assert.match(hover('SELECT c.|name FROM customers c'), /_Column of CUSTOMERS_/);
});

test('alias: from a use to the declaration, and from there to the object', () => {
  goesTo('SELECT c|.name FROM customers AS c', 'AS c');
  goesTo('SELECT c|.* FROM customers AS c', 'AS c');
  goesTo('SELECT * FROM customers c JOIN customers d ON c.id = d|.id', 'customers d');
  assert.equal(definition('SELECT c.name FROM customers c|'), 'c.hdbtable: customers');
  assert.equal(definition('SELECT k.name FROM kunden k|').split(', ').length, 2);
  assert.equal(definition('SELECT x.d FROM missing x|'), 'here 24: x');
});

test('alias of a view, a synonym and a system view', () => {
  assert.match(hover('SELECT b|.id FROM big b'), /^_Alias of BIG_\n\n```hanasql\nVIEW BIG/);
  assert.match(hover('SELECT k|.id FROM kunden k'), /^_Alias of KUNDEN_\n\n```hanasql\nSYNONYM KUNDEN FOR CUSTOMERS[\s\S]*TABLE CUSTOMERS/);
  assert.match(hover('SELECT s|.view_name FROM sys.views s'), /^_Alias of SYS\.VIEWS_\n\n```hanasql\nSYS\.VIEWS \(/);
  assert.match(hover('SELECT s.view_name FROM views s|'), /^_Alias of VIEWS_\n\n```hanasql\nSYS\.VIEWS \([\s\S]*Public synonym/);
  assert.equal(hover('SELECT s|.view_name FROM views s', { ...WITH_INDEX, systemObjects: 'qualified' }), '_Alias of VIEWS_');
});

test('alias of a query of the statement shows its columns', () => {
  const derived = '_Alias of a derived table_\n\n```hanasql\nTABLE (\n  D INTEGER\n)\n```';
  assert.equal(hover('SELECT x|.d FROM (SELECT 1 AS d FROM dummy) x'), derived);
  assert.equal(hover('SELECT x.d FROM (SELECT 1 AS d FROM dummy) AS x|'), derived);
  assert.equal(hover('SELECT x|.d FROM (SELECT 1 FROM dummy) AS x (d)'), derived);
  assert.match(hover('SELECT x|.d FROM (SELECT 1 AS d, m.* FROM missing m) x'), /  D INTEGER,\n  -- more columns not listed\n\)/);
  goesTo('SELECT x|.d FROM (SELECT 1 AS d FROM dummy) AS x', 'AS x');
  assert.equal(definition('SELECT x.d FROM (SELECT 1 AS d FROM dummy) x|'), 'here 43: x');

  const q = 'WITH q AS (SELECT name FROM customers) SELECT';
  const columns = '```hanasql\nWITH Q (\n  NAME NVARCHAR(60)\n)\n```';
  assert.equal(hover(`${q} a|.name FROM q a`), `_Alias of Q_\n\n${columns}`);
  assert.equal(hover(`${q} a.name FROM q a|`), `_Alias of Q_\n\n${columns}`);
  assert.equal(hover(`${q} q|.name FROM q`), `${columns}\n\n_Query of the WITH clause_`);
  assert.equal(definition(`${q} q|.name FROM q`), 'here 5: q');
  assert.equal(definition(`${q} a.name FROM q a|`), 'here 5: q');
  // It hides an object of the same name.
  assert.match(hover('WITH items AS (SELECT name FROM customers) SELECT i|.name FROM items i'), /WITH ITEMS \(\n  NAME/);
});

test('alias in SQLScript: a table variable, and a variable with the name of the alias', () => {
  const body = 'DO BEGIN lt = SELECT * FROM customers;';
  const card = '_Alias of `:lt`_\n\n```hanasql\nTABLE (\n  ID INTEGER,\n  NAME NVARCHAR(60)\n)\n```';
  assert.equal(hover(`${body} SELECT t|.name FROM :lt t; END`), card);
  assert.equal(hover(`${body} SELECT t.name FROM :lt t|; END`), card);
  assert.equal(hover(`${body} SELECT lt|.name FROM :lt AS lt; END`), card);
  goesTo(`${body} SELECT lt|.name FROM :lt AS lt; END`, 'AS lt');
  assert.match(hover('DO BEGIN DECLARE c INT; x = SELECT c|.name FROM customers c; END'), CUSTOMERS);
  // Without the alias, and as a definite occurrence, the variable keeps its card.
  assert.match(hover(`${body} SELECT lt|.name FROM :lt; END`), /^```hanasql\n\(TABLE VARIABLE\) :lt/);
  assert.match(hover(`${body} SELECT lt.name FROM :l|t AS lt; END`), /^```hanasql\n\(TABLE VARIABLE\) :lt/);
  assert.match(hover('DO BEGIN DECLARE c INT; x = SELECT :c| FROM customers c; END'), /^```hanasql\n\(DECLARE\) :c INT/);
});

test('alias at two query levels, and one with the name of another table', () => {
  const nested = (a: string, b: string): string => `SELECT ${a}.id FROM items c WHERE c.id IN (SELECT ${b}.id FROM customers c)`;
  assert.match(hover(nested('c|', 'c')), ITEMS);
  assert.match(hover(nested('c', 'c|')), CUSTOMERS);
  goesTo(nested('c|', 'c'), 'items c');
  goesTo(nested('c', 'c|'), 'customers c');
  const union = (a: string, b: string): string => `SELECT ${a}.id FROM items x UNION ALL SELECT ${b}.id FROM customers x`;
  assert.match(hover(union('x|', 'x')), ITEMS);
  assert.match(hover(union('x', 'x|')), CUSTOMERS);
  assert.match(hover('SELECT items|.name FROM customers items'), CUSTOMERS);
  assert.match(hover('SELECT items|.name FROM customers items, items i'), CUSTOMERS);
});

test('alias of the tables of UPDATE, DELETE and MERGE', () => {
  for (const code of [
    'UPDATE customers c SET c|.name = 1 WHERE c.id = 1',
    'UPDATE customers c| SET c.name = 1',
    'UPDATE customers AS c SET name = 1 WHERE c|.id = 1',
    'DELETE FROM customers c WHERE c|.id = 1',
    'DELETE FROM customers c| WHERE c.id = 1',
    'MERGE INTO customers c USING items i ON c|.id = i.id WHEN MATCHED THEN UPDATE SET c.name = 1',
    'MERGE INTO customers AS c| USING items i ON c.id = i.id WHEN MATCHED THEN DELETE',
    'MERGE INTO customers c USING items i ON c.id = i.id WHEN MATCHED THEN UPDATE SET c|.name = 1',
    'UPDATE c| SET c.name = 1 FROM customers c',
    'UPDATE c SET c|.name = 1 FROM customers c',
    'UPDATE c SET c.name = 1 FROM customers c| JOIN items i ON c.id = i.id',
    'UPDATE c SET c.name = 1 FROM customers c|, items i WHERE c.id = i.id',
    'UPDATE items| SET items.name = 1 FROM customers items',
  ]) assert.match(hover(code), CUSTOMERS, code);
  const merge = 'MERGE INTO customers c USING items i ON c.id = i.id WHEN NOT MATCHED THEN INSERT VALUES (i|.id, 1)';
  assert.match(hover(merge), ITEMS);
  goesTo(merge, 'items i');
  goesTo('UPDATE c| SET name = 1 FROM customers AS c', 'AS c');
  assert.match(hover('UPDATE customers| SET name = 1'), /^```hanasql\nTABLE CUSTOMERS/);
});

test('table name as a qualifier: the card of the table, and Go to Definition to it', () => {
  for (const code of [
    'SELECT customers|.name FROM customers',
    'SELECT customers|.* FROM customers',
    'SELECT * FROM customers c WHERE customers|.id = 1',
    'UPDATE customers SET customers|.name = 1',
  ]) {
    assert.match(hover(code), /^```hanasql\nTABLE CUSTOMERS \(/, code);
    assert.equal(definition(code), 'c.hdbtable: customers', code);
  }
  assert.match(hover('SELECT shop.goods|.id FROM shop.goods'), /^```hanasql\nTABLE GOODS/);
  assert.equal(hover('SELECT shop|.goods.id FROM shop.goods'), '');
  assert.match(hover('SELECT orders|.id FROM "shop::Orders" AS orders'), ORDERS);
  assert.equal(hover('SELECT missing|.id FROM missing'), '');
  assert.equal(definition('SELECT missing|.id FROM missing'), '');
});

test('an object outside the index and a built-in table function: the line of the alias alone', () => {
  assert.equal(hover('SELECT m|.id FROM s.missing m'), '_Alias of S.MISSING_');
  assert.equal(hover('SELECT m.id FROM "Miss" m|'), '_Alias of "Miss"_');
  assert.equal(hover("SELECT g|.element_number FROM SERIES_GENERATE_INTEGER(1, 0, 9) g"), '_Alias of SERIES_GENERATE_INTEGER_');
  goesTo('SELECT m|.id FROM missing AS m', 'AS m');
});

test('without the index: aliases of queries and system views, else the line alone', () => {
  assert.equal(hover('SELECT c|.name FROM customers c', {}), '_Alias of CUSTOMERS_');
  assert.match(hover('SELECT x|.d FROM (SELECT 1 AS d FROM dummy) x', {}), /TABLE \(\n  D INTEGER\n\)/);
  assert.match(hover('SELECT s|.view_name FROM sys.views s', {}), /^_Alias of SYS\.VIEWS_\n\n```hanasql\nSYS\.VIEWS \(/);
  assert.equal(hover('SELECT customers|.name FROM customers', {}), '');
});

test('no alias: other words, column aliases, schemas, calls, comments and strings', () => {
  for (const code of [
    'SELECT 1 AS c| FROM customers c',
    'SELECT c.name n| FROM customers c',
    'SELECT z|.name FROM customers c',
    'SELECT c|.f(1) FROM customers c',
    'SELECT * FROM c|.customers c',
    'SELECT c.name /* c|.name */ FROM customers c',
    "SELECT 'c|.name' FROM customers c",
    'SELECT c.name -- c|.name\nFROM customers c',
    'SELECT c|.name FROM customers; SELECT 1 FROM customers c',
    'CALL c|.proc(1)',
  ]) assert.doesNotMatch(hover(code), /Alias of/, code);
  for (const code of ['SELECT * FROM customers WHERE| id = 1', 'SELECT * FROM customers LEFT| JOIN items i ON 1 = 1', 'SELECT * FROM customers LIMIT| 1', 'SELECT * FROM customers FOR| UPDATE']) {
    assert.doesNotMatch(hover(code), /Alias of/, code);
    assert.equal(definition(code), '', code);
  }
  // A word after the name of a table that is no alias.
  for (const code of [
    'ALTER TABLE customers ADD| (x INT)',
    'DROP TABLE customers CASCADE|',
    'TRUNCATE TABLE customers x|',
    "IMPORT FROM CSV FILE| 'x.csv' INTO customers",
    'DO BEGIN DECLARE lt TABLE LIKE "shop::Orders|"; END',
    'CREATE OR REPLACE PUBLIC SYNONYM| s FOR customers',
    'CREATE OR REPLACE PROCEDURE p| (IN x INT) AS BEGIN SELECT 1 FROM dummy; END',
    'CREATE TRIGGER t AFTER UPDATE ON customers| BEGIN DECLARE a INT; END',
    'CREATE TRIGGER t AFTER UPDATE OF| name ON customers BEGIN DECLARE a INT; END',
    'GRANT UPDATE ON SCHEMA s| TO peter',
    "SELECT * FROM customers AS OF| UTCTIMESTAMP '2026-01-01'",
    'UPDATE customers RENAME| $."a" TO $."b"',
    'SELECT ST_ClusterID() FROM customers GROUP CLUSTER BY id USING DBSCAN EPS| 42 MINPTS 4',
  ]) assert.doesNotMatch(hover(code), /Alias of/, code);
  assert.match(hover('INSERT INTO customers AS c| (id) VALUES (1)'), CUSTOMERS);
  assert.match(hover('SELECT numbers|.NEXTVAL FROM customers numbers'), /^```hanasql\nSEQUENCE NUMBERS/);
});

test('aliases in the SQL strings of XSJS code', () => {
  const at = (code: string) => entityTargetAt(code.replace('|', ''), code.indexOf('|'), INDEX);
  const use = `conn.prepareStatement('SELECT c|.name FROM customers c');`;
  assert.match(at(use)?.markdown ?? '', CUSTOMERS);
  const text = use.replace('|', '');
  assert.deepEqual(at(use)?.locations, [{ start: text.lastIndexOf('c\''), end: text.lastIndexOf('c\'') + 1 }]);
});
