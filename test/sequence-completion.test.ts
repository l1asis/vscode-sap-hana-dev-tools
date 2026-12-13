/**
 * Completion of the names of sequences where `NEXTVAL` may stand (`docs/specs/diagnostics/workspace-index.md` §6.2,
 * §6.9). Without VS Code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { getSqlCompletions, type SqlCompletionCandidate, type SqlIntelliSenseOptions } from '../src/sql/intellisense-core';

const FILES: Record<string, string> = {
  'db/invoice.hdbsequence': 'SEQUENCE "shop.billing::InvoiceNo" START WITH 100',
  'repo/acme/PARCEL_NO.hdbsequence': 'schema = "DEPOT";\nstart_with = 1;\n',
  'setup.sql': `CREATE SEQUENCE order_no;
CREATE SYNONYM next_order FOR order_no;
CREATE SYNONYM clients FOR customers;
CREATE SEQUENCE app.item_no;
CREATE SYNONYM app.next_item FOR app.item_no;
CREATE TABLE app.items (id INTEGER);`,
  'o.hdbtable': 'COLUMN TABLE orders (id BIGINT PRIMARY KEY, order_date DATE, customer INTEGER)',
  'c.hdbtable': 'COLUMN TABLE customers (id INTEGER PRIMARY KEY, name NVARCHAR(60))',
};
const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries(FILES)) {
  const languageId = path.endsWith('.sql') ? 'hanasql' : path.split('.').pop()!;
  INDEX.set(path, extractSchemaContent({ text, languageId, file: path, root: '', path }));
}

const complete = (code: string, options: SqlIntelliSenseOptions = { schemaIndex: INDEX }): readonly SqlCompletionCandidate[] =>
  getSqlCompletions(code.replace('|', ''), code.indexOf('|'), options);
const isSequence = (c: SqlCompletionCandidate): boolean => /^(?:sequence|synonym) · /.test(c.detail) && c.kind === 'variable';
/** The inserted texts of the sequences at `|`. */
const at = (code: string, options?: SqlIntelliSenseOptions): string[] => complete(code, options).filter(isSequence).map((c) => c.insertText);
/** `code` after the first sequence at `|` is taken. */
function accepted(code: string): string | undefined {
  const text = code.replace('|', '');
  const item = complete(code).find(isSequence);
  return item && text.slice(0, item.replaceStart) + item.insertText + text.slice(item.replaceEnd);
}

const ALL = ['"shop.billing::InvoiceNo".NEXTVAL', '"repo.acme::PARCEL_NO".NEXTVAL', 'ORDER_NO.NEXTVAL', 'NEXT_ORDER.NEXTVAL', 'ITEM_NO.NEXTVAL', 'NEXT_ITEM.NEXTVAL'].sort();

/** One statement for each position, `#` for the name. */
const POSITIONS = [
  'SELECT # FROM dummy',
  'INSERT INTO orders SELECT #, order_date, customer FROM orders',
  'INSERT INTO orders VALUES (#, CURRENT_DATE, 1)',
  'UPDATE orders SET id = # WHERE id = 1',
];

// ---------------------------------------------------------------------------
// The positions, and what can be typed at each
// ---------------------------------------------------------------------------

test('each position offers the sequences and their synonyms, and no table, view or other synonym', () => {
  for (const code of POSITIONS) assert.deepEqual(at(code.replace('#', '|')).sort(), ALL, code);
});

test('each position: a typed word, a namespaced name, a Classic sequence, one of a script and a synonym', () => {
  for (const code of POSITIONS) {
    const typed = (word: string): string[] => at(code.replace('#', `${word}|`));
    assert.deepEqual(typed('ord'), ['ORDER_NO.NEXTVAL'], code);
    assert.deepEqual(typed('inv'), ['"shop.billing::InvoiceNo".NEXTVAL'], code);
    assert.deepEqual(typed('shop'), ['"shop.billing::InvoiceNo".NEXTVAL'], code);
    assert.deepEqual(typed('parcel'), ['"repo.acme::PARCEL_NO".NEXTVAL'], code);
    assert.deepEqual(typed('next_o'), ['NEXT_ORDER.NEXTVAL'], code);
    assert.deepEqual(typed('client'), [], code);
    assert.deepEqual(typed('zzz'), [], code);
  }
});

test('each position: an open quote, with and without the closing one', () => {
  for (const code of POSITIONS) {
    const [before, after] = code.split('#');
    for (const close of ['"', '']) {
      const quoted = (typed: string): string | undefined => accepted(`${before}"${typed}|${close}${after}`);
      assert.equal(quoted('shop.bill'), `${before}"shop.billing::InvoiceNo".NEXTVAL${after}`);
      assert.equal(quoted('repo.acme::P'), `${before}"repo.acme::PARCEL_NO".NEXTVAL${after}`);
      assert.equal(quoted('ORD'), `${before}ORDER_NO.NEXTVAL${after}`);
      assert.equal(quoted('NEXT_O'), `${before}NEXT_ORDER.NEXTVAL${after}`);
      assert.equal(quoted('ord'), undefined, 'the letter case counts');
    }
  }
});

test('more places of the four positions', () => {
  for (const code of [
    // a query of its own
    'SELECT id, | FROM orders',
    'SELECT TOP 5 | FROM orders',
    'SELECT ALL | FROM orders',
    'SELECT TO_NVARCHAR(|) FROM dummy',
    'SELECT CASE WHEN id = 1 THEN | END FROM orders',
    'SELECT 1 - | FROM dummy',
    'SELECT STRING_AGG(name) WITHIN GROUP (ORDER BY name), | FROM customers',
    'SELECT | FROM orders WHERE id IN (SELECT DISTINCT id FROM customers GROUP BY id)',
    '(SELECT | FROM dummy)',
    'WITH c AS (SELECT DISTINCT id FROM customers) SELECT | FROM c',
    'WITH c AS (SELECT 1 AS a FROM dummy), d (x) AS (SELECT 1 FROM dummy) SELECT | FROM c',
    'SELECT 1 FROM dummy UNION SELECT 2 FROM dummy; SELECT | FROM dummy',
    'SELECT |',
    // SQLScript
    'CREATE PROCEDURE p AS BEGIN SELECT | INTO x FROM dummy; END',
    'DO BEGIN SEQUENTIAL EXECUTION SELECT | FROM dummy; END',
    'DO BEGIN BEGIN AUTONOMOUS TRANSACTION SELECT | FROM dummy; END; END',
    'DO BEGIN IF 1 = 1 THEN SELECT | FROM dummy; END IF; END',
    'DO BEGIN lt = SELECT | FROM dummy; END',
    'DO BEGIN DECLARE CURSOR c FOR SELECT | FROM dummy; END',
    // INSERT
    'INSERT INTO orders (id, customer) SELECT | FROM customers',
    'INSERT INTO orders (id, customer) (SELECT | FROM customers)',
    'INSERT INTO orders WITH c AS (SELECT id FROM customers) SELECT | FROM c',
    'INSERT INTO orders (id) VALUES (|',
    'INSERT INTO orders VALUES (1, |)',
    'INSERT INTO orders VALUES (1 + |)',
    'INSERT INTO orders VALUES (TO_BIGINT(|))',
    'CREATE TRIGGER t AFTER UPDATE ON customers FOR EACH ROW BEGIN INSERT INTO orders VALUES (|); END',
    // UPDATE
    'UPDATE orders SET customer = 1, id = |',
    'UPDATE orders SET id = customer + | WHERE id = 1',
    'UPDATE orders SET id = GREATEST(1, |)',
    'UPDATE orders SET (id, customer) = (|, 1)',
    'UPDATE o SET id = | FROM orders AS o',
  ]) {
    assert.deepEqual(at(code).sort(), ALL, code);
  }
});

// ---------------------------------------------------------------------------
// What the position rules out
// ---------------------------------------------------------------------------

test('no sequence where the value is not allowed', () => {
  for (const code of [
    // other clauses
    'SELECT * FROM orders WHERE |',
    'SELECT * FROM orders WHERE id = |',
    'SELECT * FROM |',
    'SELECT * FROM orders AS o JOIN customers AS c ON |',
    'SELECT * FROM orders GROUP BY |',
    'SELECT * FROM orders GROUP BY id HAVING |',
    'SELECT * FROM orders ORDER BY |',
    'SELECT id | FROM orders',
    'SELECT id AS | FROM orders',
    'SELECT CAST(id AS DECIMAL(|)) FROM orders',
    'SELECT SUM(id) OVER (PARTITION BY |) FROM orders',
    'SELECT ROW_NUMBER() OVER (ORDER BY |) FROM orders',
    "SELECT STRING_AGG(customer, ',' ORDER BY |) FROM orders",
    // DISTINCT, GROUP BY, set operators
    'SELECT DISTINCT | FROM orders',
    'SELECT TOP 5 DISTINCT | FROM orders',
    'SELECT DISTINCT id, | FROM orders',
    'SELECT | FROM orders GROUP BY id',
    'SELECT | FROM orders UNION SELECT 1 FROM dummy',
    'SELECT 1 FROM dummy UNION ALL SELECT | FROM orders',
    'SELECT 1 FROM dummy INTERSECT SELECT | FROM orders',
    'SELECT 1 FROM dummy MINUS SELECT | FROM orders',
    'SELECT 1 FROM dummy EXCEPT SELECT | FROM orders',
    '(SELECT | FROM orders) UNION (SELECT 1 FROM dummy)',
    '(SELECT 1 FROM dummy) UNION ALL (SELECT | FROM orders)',
    'WITH c AS (SELECT 1 AS a FROM dummy) SELECT | FROM c UNION SELECT 1 FROM dummy',
    'INSERT INTO orders SELECT DISTINCT | FROM orders',
    'INSERT INTO orders SELECT 1 FROM dummy UNION ALL SELECT | FROM orders',
    // subqueries
    'SELECT * FROM (SELECT | FROM orders)',
    'SELECT (SELECT | FROM dummy) FROM orders',
    'SELECT * FROM orders WHERE id IN (SELECT | FROM customers)',
    'SELECT * FROM orders WHERE EXISTS (SELECT | FROM customers)',
    'WITH c AS (SELECT | FROM orders) SELECT * FROM c',
    'WITH c AS (SELECT 1 AS a FROM dummy), d AS (SELECT | FROM orders) SELECT * FROM d',
    'INSERT INTO orders WITH c AS (SELECT | FROM customers) SELECT * FROM c',
    'INSERT INTO orders SELECT * FROM (SELECT | FROM orders)',
    'INSERT INTO orders VALUES ((SELECT | FROM dummy))',
    'UPDATE orders SET id = (SELECT | FROM dummy)',
    'DELETE FROM orders WHERE id = (SELECT | FROM dummy)',
    'DO BEGIN IF 1 = (SELECT | FROM dummy) THEN COMMIT; END IF; END',
    // the left side of SET, the column list, and the WHERE of an UPDATE
    'UPDATE orders SET |',
    'UPDATE orders SET id = 1, |',
    'UPDATE orders SET (|) = (SELECT 1 FROM dummy)',
    'UPDATE orders SET id = 1 WHERE id = |',
    'INSERT INTO orders (|) VALUES (1)',
    'INSERT INTO orders VALUES |',
    // other statements
    'DELETE FROM orders WHERE id = |',
    'UPSERT orders VALUES (|)',
    'UPSERT orders SELECT | FROM orders',
    'REPLACE orders VALUES (|)',
    'REPLACE orders SELECT | FROM orders',
    'MERGE INTO orders AS o USING customers AS c ON o.id = c.id WHEN MATCHED THEN UPDATE SET id = |',
    'MERGE INTO orders AS o USING customers AS c ON o.id = c.id WHEN NOT MATCHED THEN INSERT VALUES (|)',
    'CALL p (|)',
    // definitions
    'CREATE VIEW v AS SELECT | FROM orders',
    'VIEW v AS SELECT | FROM orders',
    'VIEW v AS WITH c AS (SELECT 1 AS a FROM dummy) SELECT | FROM c',
    'CREATE TABLE t AS (SELECT | FROM orders)',
    'CREATE TABLE t (id INTEGER DEFAULT |)',
    'ALTER TABLE orders ADD (no INTEGER DEFAULT |)',
    'SEQUENCE s RESET BY SELECT | FROM orders',
    'FUNCTION f RETURNS TABLE (a INTEGER) AS BEGIN RETURN SELECT | FROM orders; END',
    'DO BEGIN x = |; END',
    // no code
    '-- SELECT |',
    "SELECT '|' FROM dummy",
  ]) {
    assert.deepEqual(at(code), [], code);
  }
});

test('nothing inside a word, and nothing without the index', () => {
  assert.deepEqual(at('SELECT ord|er FROM dummy'), []);
  assert.deepEqual(at('INSERT INTO orders VALUES (ord|er_no.NEXTVAL)'), []);
  for (const code of POSITIONS) assert.deepEqual(at(code.replace('#', '|'), {}), [], code);
});

// ---------------------------------------------------------------------------
// The item
// ---------------------------------------------------------------------------

test('the name alone before a dot, and NEXTVAL in the letter case of the keywords', () => {
  assert.equal(accepted('SELECT ord|.CURRVAL FROM dummy'), 'SELECT ORDER_NO.CURRVAL FROM dummy');
  assert.equal(accepted('INSERT INTO orders VALUES ("shop|".NEXTVAL)'), 'INSERT INTO orders VALUES ("shop.billing::InvoiceNo".NEXTVAL)');
  assert.deepEqual(at('SELECT ord| FROM dummy', { schemaIndex: INDEX, keywordCase: 'lower' }), ['ORDER_NO.nextval']);
});

test('the label, the detail and the card; after the columns and before the keywords', () => {
  const items = complete('UPDATE orders SET id = ord|');
  const [sequence] = items.filter(isSequence);
  assert.deepEqual([sequence.label, sequence.detail, sequence.sortPrefix], ['ORDER_NO.NEXTVAL', 'sequence · setup.sql', '0~']);
  assert.match(sequence.documentation, /SEQUENCE ORDER_NO/);
  assert.match(complete('SELECT next_o| FROM dummy').find(isSequence)!.documentation, /SYNONYM NEXT_ORDER FOR ORDER_NO[\s\S]*SEQUENCE ORDER_NO/);
  const sortText = (c: SqlCompletionCandidate): string => `${c.sortPrefix}_${c.label}`;
  const order = [...items].sort((a, b) => (sortText(a) < sortText(b) ? -1 : 1)).map((c) => c.label);
  assert.deepEqual(order.slice(0, 2), ['ORDER_DATE', 'ORDER_NO.NEXTVAL']);
  assert.ok(order.length > 2, 'the keywords stay in the list');
});

test('after a schema: the value at the four positions, no sequence elsewhere in a query, the name in other statements', () => {
  const schema = (code: string): string[] => complete(code).map((c) => c.insertText).sort();
  for (const code of POSITIONS) assert.deepEqual(schema(code.replace('#', 'APP.|')), ['ITEMS', 'ITEM_NO.NEXTVAL', 'NEXT_ITEM.NEXTVAL'].sort(), code);
  assert.equal(accepted('INSERT INTO orders VALUES (DEPOT.par|)'), 'INSERT INTO orders VALUES (DEPOT."repo.acme::PARCEL_NO".NEXTVAL)');
  assert.deepEqual(schema('SELECT * FROM orders WHERE id = APP.|'), ['ITEMS']);
  assert.deepEqual(schema('SELECT DISTINCT APP.| FROM orders'), ['ITEMS']);
  assert.deepEqual(schema('DROP SEQUENCE APP.|'), ['ITEMS', 'ITEM_NO', 'NEXT_ITEM'].sort());
  assert.deepEqual(schema('SELECT * FROM APP.it|'), ['ITEMS']);
});
