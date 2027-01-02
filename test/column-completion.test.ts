/**
 * Columns without a qualifier from the workspace schema index, and the columns of `WITH` queries and derived tables:
 * completion, hover and definition (`docs/specs/diagnostics/workspace-index.md` §6.2 – §6.4, §6.6). Without VS Code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { getSqlCompletions, getSqlHover, type SqlCompletionCandidate } from '../src/sql/intellisense-core';
import { findWorkspaceDefinitions } from '../src/sql/workspace-intellisense';

const FILES: Record<string, string> = {
  'o.hdbtable': 'COLUMN TABLE "shop::Orders" (id BIGINT PRIMARY KEY, customer INTEGER, "Total" DECIMAL(15, 2))',
  'c.hdbtable': 'COLUMN TABLE customers (id INTEGER PRIMARY KEY, name NVARCHAR(60))',
  'v.hdbview': 'VIEW big AS SELECT c.*, "Total" * 2 AS twice FROM customers AS c, "shop::Orders"',
  'tf.hdbfunction': 'FUNCTION open_days (x INT) RETURNS TABLE (day DATE) AS BEGIN RETURN SELECT CURRENT_DATE AS day FROM dummy; END',
  'part.hdbview': 'VIEW part AS SELECT p.*, 1 AS flag FROM missing AS p',
  's.hdbsynonym': '{ "KUNDEN": { "target": { "object": "CUSTOMERS" } } }',
};
const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries(FILES)) {
  INDEX.set(path, extractSchemaContent({ text, languageId: path.split('.')[1], file: path, root: '', path }));
}

const complete = (code: string): readonly SqlCompletionCandidate[] => getSqlCompletions(code.replace('|', ''), code.indexOf('|'), { schemaIndex: INDEX });
/** The inserted texts of the columns at `|`. */
const at = (code: string): string[] => complete(code).filter((c) => c.kind === 'field').map((c) => c.insertText);

const CUSTOMERS = ['ID', 'NAME'];
const ORDERS = ['ID', 'CUSTOMER', '"Total"'];
const JOINED = ['o.ID', 'CUSTOMER', '"Total"', 'c.ID', 'NAME'];
const JOIN = 'FROM "shop::Orders" AS o JOIN customers c';

// ---------------------------------------------------------------------------
// Completion
// ---------------------------------------------------------------------------

test('completion: every clause of a query that reads columns, with the tables after the cursor', () => {
  for (const code of [
    'SELECT | FROM customers',
    'SELECT id, | FROM customers',
    'SELECT DISTINCT | FROM customers',
    'SELECT TOP 5 | FROM customers',
    'SELECT id + | FROM customers',
    'SELECT id * | FROM customers',
    'SELECT UPPER(|) FROM customers',
    'SELECT COUNT(DISTINCT |) FROM customers',
    'SELECT REPLACE(name, |) FROM customers',
    'SELECT EXTRACT(YEAR FROM |) FROM customers',
    'SELECT CASE WHEN | THEN 1 END FROM customers',
    'SELECT CASE WHEN id = 1 THEN | END FROM customers',
    'SELECT SUM(id) OVER (PARTITION BY |) FROM customers',
    'SELECT * FROM customers WHERE |',
    'SELECT * FROM customers WHERE (|)',
    'SELECT * FROM customers WHERE id IN (|)',
    'SELECT * FROM customers WHERE name LIKE |',
    'SELECT * FROM customers WHERE id BETWEEN 1 AND | ORDER BY id',
    'SELECT * FROM customers WHERE NOT | ORDER BY id',
    'SELECT * FROM customers GROUP BY |',
    'SELECT * FROM customers GROUP BY id HAVING |',
    'SELECT * FROM customers ORDER BY id DESC, |',
    'SELECT | FROM kunden',
  ]) {
    assert.deepEqual(at(code), CUSTOMERS, code);
  }
  assert.deepEqual(at('SELECT na| FROM customers'), ['NAME']);
  assert.deepEqual(at('SELECT n|ame FROM customers'), ['NAME']);
  assert.deepEqual(at('SELECT x| FROM customers'), []);
});

test('completion: a column of several references is offered once for each, qualified as the query writes it', () => {
  assert.deepEqual(at(`SELECT | ${JOIN} ON o.customer = c.id`), JOINED);
  assert.deepEqual(at(`SELECT * ${JOIN} ON |`), JOINED);
  assert.deepEqual(at('SELECT * FROM ("shop::Orders" AS o JOIN customers c ON |)'), JOINED);
  assert.deepEqual(at('SELECT i| FROM "shop::Orders", Customers'), ['"shop::Orders".ID', 'Customers.ID']);
  assert.deepEqual(at('SELECT n| FROM customers a, customers b'), ['a.NAME', 'b.NAME']);
  const [id, customer] = complete(`SELECT | ${JOIN} ON o.customer = c.id`);
  assert.deepEqual([id.label, id.filterText, id.detail, id.sortPrefix], ['o.ID', 'ID', 'BIGINT · o', '0']);
  assert.deepEqual([customer.label, customer.detail], ['CUSTOMER', 'INTEGER · o']);
  assert.match(customer.documentation, /CUSTOMER INTEGER[\s\S]*Column of "shop::Orders"/);
});

test('completion: a name is qualified when a reference whose columns are not all known may have it, too', () => {
  for (const other of ['missing AS m', ':lt_none AS m', 'part AS m']) {
    assert.deepEqual(at(`SELECT | FROM ${other} JOIN customers c ON 1 = 1`).slice(-2), ['c.ID', 'c.NAME'], other);
  }
  assert.deepEqual(at('SELECT | FROM customers, missing'), ['customers.ID', 'customers.NAME']);
  // The name of an inner query hides that of a query around it, never the other way round.
  assert.deepEqual(at('SELECT * FROM customers c WHERE EXISTS (SELECT | FROM missing)'), ['c.ID', 'c.NAME']);
  assert.deepEqual(at('SELECT * FROM missing m WHERE EXISTS (SELECT | FROM customers)'), CUSTOMERS);
  assert.deepEqual(at('SELECT | FROM customers c WHERE EXISTS (SELECT 1 FROM missing)'), CUSTOMERS);
  assert.deepEqual(at('UPDATE c SET | FROM customers AS c, missing AS m WHERE c.id = m.id'), CUSTOMERS);
});

test('completion: inside an open quote, with and without its end', () => {
  for (const code of ['SELECT "To|" FROM "shop::Orders"', 'SELECT "To| FROM "shop::Orders"']) {
    const items = complete(code);
    assert.deepEqual(items.map((c) => [c.insertText, c.filterText]), [['"Total"', '"Total']], code);
    assert.equal(items[0].replaceStart, 7);
  }
  assert.deepEqual(at('SELECT "I|" FROM "shop::Orders" o, customers'), ['o."ID"', 'customers."ID"']);
});

test('completion: subqueries read the queries around them, and never the other way round', () => {
  assert.deepEqual(at('SELECT * FROM customers c WHERE EXISTS (SELECT 1 FROM "shop::Orders" o WHERE |)'), JOINED);
  assert.deepEqual(at('SELECT | FROM customers c WHERE EXISTS (SELECT 1 FROM "shop::Orders" o WHERE o.id = 1)'), CUSTOMERS);
  assert.deepEqual(at('SELECT (SELECT MAX(|) FROM "shop::Orders" o) FROM customers c'), JOINED);
  // A derived table does not read the other items of its FROM clause.
  assert.deepEqual(at('SELECT * FROM customers c, (SELECT | FROM "shop::Orders") d'), ORDERS);
  assert.deepEqual(at('INSERT INTO customers (id) SELECT | FROM "shop::Orders"'), ORDERS);
  assert.deepEqual(at('SELECT id FROM customers UNION ALL SELECT | FROM "shop::Orders"'), ORDERS);
  // the query in parentheses is no column list: a name of two tables needs its qualifier
  assert.deepEqual(at(`INSERT INTO customers (SELECT | ${JOIN})`), JOINED);
  assert.deepEqual(at(`INSERT INTO customers (id) (SELECT | ${JOIN})`), JOINED);
});

test('completion: WITH queries and derived tables have the columns of their queries', () => {
  assert.deepEqual(at('WITH q AS (SELECT id AS k, name FROM customers) SELECT | FROM q'), ['K', 'NAME']);
  assert.deepEqual(at('WITH q (a, b) AS (SELECT * FROM customers) SELECT * FROM q WHERE |'), ['A', 'B']);
  assert.deepEqual(at('WITH q AS (SELECT id AS k FROM customers), r AS (SELECT | FROM q) SELECT * FROM r'), ['K']);
  assert.deepEqual(at('WITH q AS (SELECT | FROM customers) SELECT * FROM q'), CUSTOMERS);
  assert.deepEqual(at('WITH q AS (SELECT id AS k FROM customers) SELECT * FROM (SELECT | FROM q) d'), ['K']);
  assert.deepEqual(at('SELECT | FROM (SELECT name AS n, COUNT(*) AS total FROM customers) d, "shop::Orders"'), ['N', 'TOTAL', ...ORDERS]);
  // The WITH name hides the table of the index.
  assert.deepEqual(at('WITH customers AS (SELECT 1 AS one FROM dummy) SELECT | FROM customers'), ['ONE']);
  assert.deepEqual(at('WITH customers AS (SELECT 1 AS one FROM dummy) SELECT customers.| FROM customers'), ['ONE']);
  const [k] = complete('WITH q AS (SELECT id AS k FROM customers) SELECT q.| FROM q');
  assert.deepEqual([k.label, k.detail], ['K', 'INTEGER · q']);
});

test('completion: views with a star, and table functions', () => {
  assert.deepEqual(at('SELECT | FROM big'), ['ID', 'NAME', 'TWICE']);
  assert.equal(complete('SELECT n| FROM big').find((c) => c.kind === 'field')!.detail, 'NVARCHAR(60) · big');
  assert.deepEqual(at('SELECT | FROM open_days(1)'), ['DAY']);
});

test('completion: a qualifier means the reference of the innermost query', () => {
  assert.deepEqual(at('SELECT x.| FROM customers x WHERE id IN (SELECT x.customer FROM "shop::Orders" x)'), CUSTOMERS);
  assert.deepEqual(at('SELECT x.id FROM customers x WHERE id IN (SELECT x.| FROM "shop::Orders" x)'), ORDERS);
  assert.deepEqual(at('SELECT * FROM customers c WHERE EXISTS (SELECT 1 FROM "shop::Orders" WHERE c.|)'), CUSTOMERS);
});

test('completion: DML statements', () => {
  assert.deepEqual(at('UPDATE customers SET |'), CUSTOMERS);
  assert.deepEqual(at('UPDATE customers SET id = 1, |'), CUSTOMERS);
  assert.deepEqual(at('UPDATE customers SET id = 1 WHERE |'), CUSTOMERS);
  // Left of `=` the changed table alone, right of it every table; the changed table may be an alias of FROM.
  assert.deepEqual(at('UPDATE c SET | FROM customers AS c, "shop::Orders" AS o WHERE c.id = o.customer'), CUSTOMERS);
  assert.deepEqual(at('UPDATE c SET name = | FROM customers AS c, "shop::Orders" AS o WHERE c.id = o.customer'), ['c.ID', 'NAME', 'o.ID', 'CUSTOMER', '"Total"']);
  assert.deepEqual(at('DELETE FROM customers WHERE |'), CUSTOMERS);
  for (const code of [
    'INSERT INTO customers (|) VALUES (1)',
    'INSERT INTO customers (id, |',
    'INSERT INTO customers AS c (|) SELECT 1 FROM "shop::Orders"',
    'INSERT INTO customers PARTITION (1) (|) VALUES (1)',
    'UPSERT customers (|) VALUES (1) WITH PRIMARY KEY',
    'REPLACE customers (|) VALUES (1) WITH PRIMARY KEY',
    "UPSERT customers VALUES (1, 'a') WHERE |",
  ]) {
    assert.deepEqual(at(code), CUSTOMERS, code);
  }
});

test('completion: MERGE', () => {
  const merge = 'MERGE INTO customers t USING "shop::Orders" s ON';
  const both = ['t.ID', 'NAME', 's.ID', 'CUSTOMER', '"Total"'];
  assert.deepEqual(at(`${merge} |`), both);
  assert.deepEqual(at(`${merge} t.id = s.id WHEN MATCHED AND | THEN DELETE`), both);
  assert.deepEqual(at(`${merge} t.id = s.id WHEN MATCHED THEN UPDATE SET |`), CUSTOMERS);
  assert.deepEqual(at(`${merge} t.id = s.id WHEN MATCHED THEN UPDATE SET name = |`), both);
  assert.deepEqual(at(`${merge} t.id = s.id WHEN NOT MATCHED THEN INSERT (|) VALUES (s.id)`), CUSTOMERS);
  assert.deepEqual(at(`${merge} t.id = s.id WHEN NOT MATCHED THEN INSERT (id) VALUES (|)`), ORDERS);
  assert.deepEqual(at(`${merge} t.id = s.id WHEN MATCHED THEN |`), []);
});

test('completion: SQLScript bodies and the query of a view', () => {
  const body = (text: string): string => `CREATE PROCEDURE p (IN iv_id INTEGER) AS BEGIN DECLARE n INT; ${text} END;`;
  assert.deepEqual(at(body('SELECT | INTO n FROM customers; SELECT 1 FROM "shop::Orders";')), CUSTOMERS);
  assert.deepEqual(at(body('IF :iv_id > 1 THEN lt = SELECT id FROM customers WHERE |; END IF;')), CUSTOMERS);
  assert.deepEqual(at(body('lt = SELECT id FROM customers; n = |;')), []);
  assert.deepEqual(at(body('lt = SELECT id FROM customers; IF :iv_id = 1 THEN | END IF;')), []);
  assert.deepEqual(at('VIEW v AS SELECT | FROM customers'), CUSTOMERS);
});

test('completion: no column where none is valid', () => {
  for (const code of [
    'SELECT |',
    'SELECT * FROM |',
    'SELECT id | FROM customers',
    'SELECT * | FROM customers',
    'SELECT id AS | FROM customers',
    'SELECT CAST(id AS |) FROM customers',
    'SELECT CAST(id AS DECIMAL(|)) FROM customers',
    'SELECT CAST(id AS DECIMAL(10, |)) FROM customers',
    'SELECT SUM(id) OVER (|) FROM customers',
    'SELECT * FROM customers |',
    'SELECT * FROM customers, |',
    'SELECT * FROM customers ORDER |',
    'SELECT * FROM customers LIMIT |',
    'SELECT * FROM customers WHERE id = 1 |',
    'SELECT * FROM customers WHERE EXISTS (|)',
    'SELECT id FROM customers UNION SELECT id FROM "shop::Orders" ORDER BY |',
    'SELECT id INTO | FROM customers',
    'WITH q (|) AS (SELECT id FROM customers) SELECT * FROM q',
    'INSERT INTO customers (id) VALUES (|)',
    'INSERT INTO customers VALUES (|)',
    'CREATE TABLE t (a INTEGER, |)',
    'VIEW v (|) AS SELECT id FROM customers',
    'SELECT | FROM missing',
    'SELECT | FROM :lt_rows',
    "SELECT '|' FROM customers",
    'SELECT /* | */ 1 FROM customers',
    'SELECT id FROM customers; SELECT |',
  ]) {
    assert.deepEqual(at(code), [], code);
  }
  assert.ok(!getSqlCompletions('SELECT  FROM customers', 7).some((c) => c.kind === 'field'), 'without the index');
});

test('completion: keywords and functions stay in the list, after the columns', () => {
  const items = complete('SELECT | FROM customers');
  assert.equal(items[0].insertText, 'ID');
  for (const label of ['CASE', 'DISTINCT', 'COUNT']) assert.ok(items.some((c) => c.label === label && c.sortPrefix > '0'), label);
  // In a declaration LIKE names a type.
  assert.ok(complete('DECLARE lt TABLE LIKE |').some((c) => c.label === 'CUSTOMERS' && c.kind === 'view'));
});

// ---------------------------------------------------------------------------
// Hover and definition
// ---------------------------------------------------------------------------

const hover = (code: string): string => getSqlHover(code.replace('|', ''), code.indexOf('|'), { schemaIndex: INDEX })?.markdown ?? '';
const definition = (code: string): string =>
  findWorkspaceDefinitions(code.replace('|', ''), code.indexOf('|'), INDEX)
    .map((d) => (d.file === undefined ? `here: ${code.replace('|', '').slice(d.start, d.end)}` : `${d.file}: ${FILES[d.file].slice(d.start, d.end)}`))
    .join(', ');

test('hover and definition: a column that one table of the query has', () => {
  assert.match(hover('SELECT na|me FROM customers'), /NAME NVARCHAR\(60\)[\s\S]*Column of CUSTOMERS_ · `c\.hdbtable`/);
  assert.match(hover(`SELECT cust|omer ${JOIN} ON o.id = c.id`), /CUSTOMER INTEGER/);
  assert.match(hover('SELECT "Tot|al" FROM "shop::Orders"'), /"Total" DECIMAL\(15, 2\)/);
  assert.match(hover('UPDATE customers SET na|me = 1'), /Column of CUSTOMERS/);
  assert.match(hover('INSERT INTO customers (i|d) VALUES (1)'), /ID INTEGER[\s\S]*key, not null/);
  assert.equal(definition('SELECT na|me FROM customers'), 'c.hdbtable: name');
  assert.equal(definition('SELECT na|me FROM big'), 'v.hdbview: *');
  assert.equal(definition('SELECT twi|ce FROM big'), 'v.hdbview: twice');
});

test('hover: the innermost query that has the name counts', () => {
  assert.match(hover('SELECT * FROM customers WHERE id IN (SELECT i|d FROM "shop::Orders")'), /ID BIGINT/);
  assert.match(hover('SELECT * FROM customers WHERE EXISTS (SELECT 1 FROM "shop::Orders" WHERE na|me = 1)'), /Column of CUSTOMERS/);
});

test('hover: no card for a name in two tables or none, an alias, a call and a reserved word', () => {
  for (const code of [
    `SELECT i|d ${JOIN} ON o.customer = c.id`,
    'SELECT mis|sing FROM customers',
    'SELECT name AS na|me FROM customers',
    'SELECT id na|me FROM customers',
    'SELECT UPPER(name) AS name FROM customers ORDER BY na|me',
    'SELECT na|me(1) FROM customers',
    'SELECT na|me FROM :lt_rows',
  ]) {
    assert.equal(hover(code), '', code);
    assert.equal(definition(code), '', code);
  }
  // The alias of the column itself still reads it.
  assert.match(hover('SELECT name FROM customers ORDER BY na|me'), /NVARCHAR\(60\)/);
  assert.match(hover('SELECT id FROM customers WHERE NO|T id = 1'), /keyword/);
});

test('hover and definition: columns of WITH queries and derived tables', () => {
  const q = 'WITH q AS (SELECT id AS k, COUNT(*) AS n FROM customers GROUP BY id) SELECT';
  assert.match(hover(`${q} |k, n FROM q`), /ID INTEGER[\s\S]*Column of CUSTOMERS/);
  assert.equal(definition(`${q} q.|k FROM q`), 'c.hdbtable: id');
  assert.equal(hover(`${q} k, |n FROM q`), '```hanasql\nN BIGINT\n```\n\n_Column of `q`_');
  assert.equal(definition(`${q} k, |n FROM q`), 'here: n');
  assert.equal(hover(`${q} q.|x FROM q`), '');
});
