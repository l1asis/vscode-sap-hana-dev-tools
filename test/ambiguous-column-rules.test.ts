/**
 * `HANA-LINT-421` (`docs/specs/diagnostics/type-rules.md` §22): a column without a qualifier that several tables of the
 * query have.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { applyTextEdits, type AnalyzerDiagnostic, type AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-421';

const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries({
  'orders.hdbtable': 'COLUMN TABLE orders (id INTEGER, customer_id INTEGER, amount INTEGER, region NVARCHAR(10), changed TIMESTAMP)',
  'customers.hdbtable': 'COLUMN TABLE customers (id INTEGER, name NVARCHAR(100), region NVARCHAR(10), changed TIMESTAMP HIDDEN)',
  'items.hdbtable': 'COLUMN TABLE "app::items" (id INTEGER, order_id INTEGER, price DECIMAL(15, 2))',
  'v.hdbview': 'VIEW customer_names AS SELECT id, name FROM customers',
  'part.hdbview': 'VIEW partly AS SELECT *, 1 AS id FROM "other::missing"',
  'sys.hdbview': 'VIEW sys_star AS SELECT * FROM SYS.TABLES',
  'sysname.hdbview': 'VIEW sys_names AS SELECT schema_name FROM SYS.TABLES',
  'names.hdbtable': 'COLUMN TABLE schemas_used (schema_name NVARCHAR(256))',
  'f.hdbfunction': 'FUNCTION "app::f" (IN iv INTEGER) RETURNS TABLE (id INTEGER, total INTEGER) LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT 1 AS id, 2 AS total FROM dummy; END',
  's.hdbsynonym': '{ "app::syn": { "target": { "object": "CUSTOMERS" } } }',
  'm.hdbcds': 'namespace app; entity E { key id : Integer; label : String(10); }; entity F { key id : Integer; };',
  'script.sql': 'CREATE COLUMN TABLE steps (id INTEGER, note NVARCHAR(10));\nDROP TABLE steps;\nCREATE COLUMN TABLE kept (id INTEGER);',
})) {
  INDEX.set(path, extractSchemaContent({ text, languageId: path === 'script.sql' ? 'hanasql' : path.split('.')[1], file: path, root: '', path }));
}
const INDEXED: Partial<AnalyzerOptions> = { schemaIndex: INDEX, schemaIndexFile: 'me.hdbprocedure' };

function diagnostics(text: string, options: Partial<AnalyzerOptions> = INDEXED, languageId = 'hanasql'): AnalyzerDiagnostic[] {
  return analyzeDocument({ languageId, text, options })
    .filter((d) => d.ruleId === RULE)
    .sort((a, b) => a.start - b.start);
}

/** The reported names. */
const names = (text: string, options?: Partial<AnalyzerOptions>, languageId?: string): string[] =>
  diagnostics(text, options, languageId).map((d) => {
    assert.equal(d.severity, 'error');
    assert.equal(d.category, 'lint');
    return text.slice(d.start, d.end);
  });

const silent = (...texts: string[]): void => {
  for (const text of texts) assert.deepEqual(names(text), [], text);
};

/** The titles of the QuickFixes of the only finding. Each fix must leave no finding of the rule. */
function fixes(text: string): string[] {
  const found = diagnostics(text);
  assert.equal(found.length, 1, text);
  return found[0].fixes.map((f) => {
    assert.notEqual(f.isPreferred, true);
    const fixed = applyTextEdits(text, [...f.edits]);
    assert.deepEqual(names(fixed), [], fixed);
    return `${f.title}: ${fixed.slice(f.edits[0].start).split(/[ ,;)]/)[0]}`;
  });
}

const JOIN = 'FROM orders AS o JOIN customers AS c ON c.id = o.customer_id';

// ---------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------

test('message, span and QuickFixes', () => {
  const text = `SELECT id, name, amount ${JOIN};`;
  const [d, ...rest] = diagnostics(text);
  assert.deepEqual(rest, []);
  assert.equal(text.slice(d.start, d.end), 'id');
  assert.equal(d.message, "'id' is ambiguous: o and c have a column ID. Put the name of the table that is meant before it.");
  assert.deepEqual(fixes(text), ["Qualify with 'o': o.id", "Qualify with 'c': c.id"]);
});

test('each clause of a query', () => {
  assert.deepEqual(names(`SELECT UPPER(region) ${JOIN}`), ['region']);
  assert.deepEqual(names(`SELECT id AS id ${JOIN}`), ['id']);
  assert.deepEqual(names(`SELECT id, id AS nr, COUNT(DISTINCT id), ROW_NUMBER() OVER (ORDER BY id) ${JOIN}`), ['id', 'id', 'id', 'id']);
  assert.deepEqual(names(`SELECT name ${JOIN} WHERE id = 1 AND region IN ('N', 'S')`), ['id', 'region']);
  assert.deepEqual(names(`SELECT name FROM orders o LEFT JOIN customers c ON id = customer_id`), ['id']);
  assert.deepEqual(names(`SELECT o.region, COUNT(*) ${JOIN} GROUP BY region`), ['region']);
  assert.deepEqual(names(`SELECT COUNT(*) ${JOIN} GROUP BY GROUPING SETS ((name, region), (name))`), ['region']);
  assert.deepEqual(names(`SELECT COUNT(*) ${JOIN} GROUP BY o.region HAVING MAX(id) > 1`), ['id']);
  assert.deepEqual(names(`SELECT name ${JOIN} ORDER BY region DESC, UPPER(id)`), ['region', 'id']);
});

test('names as SAP HANA stores them', () => {
  assert.deepEqual(names(`SELECT "ID", Id ${JOIN}`), ['"ID"', 'Id']);
  silent(`SELECT "id" ${JOIN}`);
  assert.deepEqual(names('SELECT "id" FROM "app::E" e, "app::F" f'), ['"id"']);
});

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

test('three tables: a QuickFix for each that has the column', () => {
  assert.deepEqual(fixes(`SELECT id ${JOIN} JOIN "app::items" ON order_id = o.id`), [
    "Qualify with 'o': o.id",
    "Qualify with 'c': c.id",
    "Qualify with '\"app::items\"': \"app::items\".id",
  ]);
  assert.match(diagnostics(`SELECT id ${JOIN} JOIN "app::items" i ON order_id = o.id`)[0].message, /: o, c and i have a column ID\./);
  assert.deepEqual(fixes(`SELECT region ${JOIN} JOIN "app::items" i ON order_id = o.id`), ["Qualify with 'o': o.region", "Qualify with 'c': c.region"]);
});

test('a self-join', () => {
  assert.deepEqual(names('SELECT amount FROM orders a JOIN orders b ON a.id = b.customer_id'), ['amount']);
  assert.deepEqual(fixes('SELECT amount FROM orders JOIN orders b ON orders.id = b.customer_id'), ["Qualify with 'orders': orders.amount", "Qualify with 'b': b.amount"]);
  // no qualifier tells the two apart: HANA-LINT-418 reports the second one
  silent('SELECT amount FROM orders, orders');
});

test('views, table functions, synonyms, WITH queries and derived tables', () => {
  assert.deepEqual(names('SELECT id, name FROM orders, customer_names'), ['id']);
  assert.deepEqual(names('SELECT id FROM orders, "app::f"(1)'), ['id']);
  assert.deepEqual(names('SELECT id FROM orders, "app::syn"'), ['id']);
  assert.deepEqual(names('WITH q (id, nr) AS (SELECT amount, customer_id FROM orders) SELECT id, nr FROM q, customers'), ['id']);
  assert.deepEqual(names('SELECT id FROM orders o, (SELECT name AS id FROM customers) d'), ['id']);
  const text = 'SELECT id FROM orders, (SELECT id FROM customers)';
  assert.match(diagnostics(text)[0].message, /: orders and a subquery without an alias have/);
  assert.deepEqual(fixes(text), ["Qualify with 'orders': orders.id"]);
  // the join in parentheses is one table
  silent('SELECT amount FROM (orders AS o JOIN customers AS c ON c.id = o.customer_id) AS j');
  assert.deepEqual(names('SELECT 1 AS one FROM (orders AS o JOIN customers AS c ON id = customer_id) AS j'), ['id']);
  assert.deepEqual(names('SELECT id FROM (orders AS o JOIN customers AS c ON id = customer_id)'), ['id', 'id']);
});

test('table variables, also without the index', () => {
  const proc = (body: string, params = 'IN it TABLE (id INTEGER, qty INTEGER)'): string => `PROCEDURE me (${params})\nLANGUAGE SQLSCRIPT AS\nBEGIN\n${body}\nEND;`;
  const text = proc('lt = SELECT id, qty AS total FROM :it;\nlr = SELECT id, qty, total FROM :it INNER JOIN :lt AS l ON l.id = :it.id;');
  assert.deepEqual(names(text), ['id']);
  assert.deepEqual(names(text, {}), ['id']);
  assert.deepEqual(fixes(text), ["Qualify with ':it': :it.id", "Qualify with 'l': l.id"]);
  // a parameter of that name
  silent(proc('SELECT id INTO id FROM orders, customers;', 'OUT id INTEGER'));
});

test('tables that the text creates, without the index', () => {
  const text = 'CREATE TABLE a (id INTEGER, x INTEGER);\nCREATE TABLE b (id INTEGER, y INTEGER);\nSELECT id, x, y FROM a, b;';
  assert.deepEqual(names(text, {}), ['id']);
});

test('one table that is not known, or known in part, next to two that have the column', () => {
  assert.deepEqual(names(`SELECT id, name ${JOIN} JOIN "other::missing" x ON x.nr = o.id`), ['id']);
  assert.deepEqual(names('SELECT id FROM orders, partly'), ['id']);
});

test('not certain: one table alone, unknown tables, scripts, system views, hidden columns', () => {
  silent(
    'SELECT id FROM orders, "other::missing"',
    'SELECT name FROM orders, customers',
    'SELECT id FROM orders, steps',
    'SELECT changed FROM orders, customers',
    'SELECT schema_name FROM SYS.TABLES, SYS.VIEWS',
    'SELECT schema_name FROM schemas_used, SYS.VIEWS',
    'SELECT schema_name FROM schemas_used, sys_star'
  );
  assert.deepEqual(names('SELECT id FROM orders, kept'), ['id']);
  // the view names the column itself
  assert.deepEqual(names('SELECT schema_name FROM schemas_used, sys_names'), ['schema_name']);
  assert.deepEqual(names(`SELECT id ${JOIN}`, {}), []);
});

// ---------------------------------------------------------------------------
// Joins
// ---------------------------------------------------------------------------

test('an ON condition reads the tables that it joins', () => {
  // `id` of ORDERS alone: whether the condition sees the table after it is not stated
  silent('SELECT 1 AS one FROM orders o JOIN schemas_used s ON id = 1 JOIN customers c ON c.id = o.id');
  assert.deepEqual(names('SELECT 1 AS one FROM orders o JOIN schemas_used s ON 1 = 1 JOIN customers c ON id = 1'), ['id']);
  // the item before the comma is no part of the join
  silent('SELECT 1 AS one FROM orders o, schemas_used s JOIN customers c ON id = 1');
  assert.deepEqual(names('SELECT 1 AS one FROM orders o CROSS JOIN schemas_used s JOIN customers c ON id = 1'), ['id']);
  // nested: the first ON joins the last two tables
  silent('SELECT 1 AS one FROM orders o JOIN schemas_used s JOIN customers c ON id = 1 ON o.id = c.id');
  assert.deepEqual(names('SELECT 1 AS one FROM orders o JOIN schemas_used s JOIN customers c ON c.id = 1 ON id = 2'), ['id']);
  assert.deepEqual(names('SELECT 1 AS one FROM orders o JOIN (schemas_used s JOIN customers c ON id = 1) ON id = 2').length, 1);
});

test('USING and NATURAL JOIN merge the columns', () => {
  silent('SELECT id, region FROM orders JOIN customers USING (id, region)', 'SELECT id FROM orders NATURAL JOIN customers', 'SELECT id FROM orders NATURAL LEFT JOIN customers ORDER BY id');
  // in a subquery they merge nothing of the query around it
  assert.deepEqual(names('SELECT id FROM orders, (SELECT id FROM orders NATURAL JOIN customers) d'), ['id']);
});

// ---------------------------------------------------------------------------
// Aliases
// ---------------------------------------------------------------------------

test('an alias of the select list', () => {
  silent(`SELECT o.id AS id ${JOIN} WHERE id = 1 ORDER BY id`, `SELECT amount AS id ${JOIN} GROUP BY id HAVING id > 1 ORDER BY id`);
  // no alias
  assert.deepEqual(names(`SELECT o.id ${JOIN} WHERE id = 1`), ['id']);
});

test('ORDER BY reads the columns of the result', () => {
  silent(`SELECT o.id ${JOIN} ORDER BY id`, `SELECT o.* ${JOIN} ORDER BY id`, `SELECT x.*, name ${JOIN}, "other::missing" x ORDER BY id`);
  // both tables give the result a column of the name
  assert.deepEqual(names(`SELECT * ${JOIN} ORDER BY id`), ['id']);
  assert.deepEqual(names(`SELECT o.id, c.id ${JOIN} ORDER BY id`), ['id']);
  // the select item is reported
  assert.deepEqual(diagnostics(`SELECT id ${JOIN} ORDER BY id`).map((d) => d.start), [7]);
  // the ORDER BY of a set operation sorts its result
  silent(`SELECT o.region ${JOIN} UNION SELECT name FROM customers ORDER BY region`, `SELECT name ${JOIN} UNION SELECT name FROM customers ORDER BY id`);
});

// ---------------------------------------------------------------------------
// Queries around a query, statements that change a table
// ---------------------------------------------------------------------------

test('a subquery reads the nearest query that has the column', () => {
  silent(
    `SELECT name ${JOIN} WHERE EXISTS (SELECT 1 FROM "app::items" WHERE id = 1)`,
    `SELECT name ${JOIN} WHERE EXISTS (SELECT 1 FROM "other::missing" WHERE region = 'N')`
  );
  const text = `SELECT name ${JOIN} WHERE EXISTS (SELECT 1 FROM "app::items" AS c WHERE region = 'N')`;
  assert.deepEqual(names(text), ['region']);
  // `c` is another table in the subquery
  assert.deepEqual(fixes(text), ["Qualify with 'o': o.region"]);
  assert.deepEqual(names(`SELECT (SELECT MAX(id) FROM orders a, customers b) AS m FROM "app::items"`), ['id']);
});

test('MERGE INTO: the ON condition; other statements read one table', () => {
  const text = 'MERGE INTO orders USING customers AS c ON id = customer_id WHEN MATCHED THEN UPDATE SET amount = 1;';
  assert.deepEqual(fixes(text), ["Qualify with 'orders': orders.id", "Qualify with 'c': c.id"]);
  silent(
    'UPDATE orders SET amount = 1 WHERE id = 1;',
    'UPDATE orders SET amount = 1 WHERE EXISTS (SELECT 1 FROM customers WHERE id = customer_id);',
    'UPDATE orders SET amount = 1 FROM orders, customers WHERE id = 1;'
  );
  assert.deepEqual(names(`INSERT INTO "app::log" SELECT id ${JOIN};`), ['id']);
});

test('a view file', () => {
  assert.deepEqual(names(`VIEW me AS SELECT id, name ${JOIN}`, INDEXED, 'hdbview'), ['id']);
});

test('text that does not read stays silent', () => {
  silent('SELECT id FROM orders, customers SELECT id FROM orders', 'SELECT id FROM (orders, customers', 'SELECT id FROM orders o, "other::missing" id, customers');
});
