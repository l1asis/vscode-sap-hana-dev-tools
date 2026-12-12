/**
 * Join conditions from the foreign keys and associations of the workspace schema index, after `ON` and after `JOIN`
 * (`docs/specs/diagnostics/workspace-index.md` §6.8). Without VS Code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { getSqlCompletions, type SqlCompletionCandidate, type SqlIntelliSenseOptions } from '../src/sql/intellisense-core';

/** An index of `files`: path -> text; the extension is the language, the first folder the workspace folder. */
function indexOf(files: Record<string, string>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [path, text] of Object.entries(files)) {
    index.set(path, extractSchemaContent({ text, languageId: path.split('.').pop()!, file: path, root: path.split('/')[0], path }));
  }
  return index;
}

const INDEX = indexOf({
  'db/customers.hdbtable': 'COLUMN TABLE customers (id INTEGER PRIMARY KEY, name NVARCHAR(60))',
  'db/orders.hdbtable': `COLUMN TABLE orders (id BIGINT PRIMARY KEY, customer_id INTEGER, plant INTEGER, bin INTEGER,
    CONSTRAINT fk_customer FOREIGN KEY (customer_id) REFERENCES customers (id),
    FOREIGN KEY (plant, bin) REFERENCES bins)`,
  'db/bins.hdbtable': 'COLUMN TABLE bins (no INTEGER, "plantNo" INTEGER, PRIMARY KEY ("plantNo", no))',
  'db/items.hdbtable': 'COLUMN TABLE "shop::Items" (order_id BIGINT, pos INTEGER, "productId" INTEGER)',
  'db/fk_items.hdbconstraint': 'CONSTRAINT "shop::FK_ITEM" ON "shop::Items" FOREIGN KEY (order_id) REFERENCES orders (id)',
  'db/emp.hdbtable': 'COLUMN TABLE emp (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES emp (id))',
  'db/s.hdbsynonym': '{ "KUNDEN": { "target": { "object": "CUSTOMERS" } }, "EXT": { "target": { "object": "T", "schema": "ERP" } } }',
  'db/notes.hdbtable': 'COLUMN TABLE notes (id INTEGER, ext_id INTEGER REFERENCES ext (key_no))',
  'db/alone.hdbtable': 'COLUMN TABLE alone (id INTEGER PRIMARY KEY, customer_id INTEGER)',
  'db/v.hdbview': 'VIEW v_orders AS SELECT id, customer_id FROM orders WITH ASSOCIATIONS (MANY TO ONE JOIN customers AS buyer ON buyer.id = customer_id)',
});

const complete = (code: string, index: SchemaIndex | undefined = INDEX, options: SqlIntelliSenseOptions = {}): readonly SqlCompletionCandidate[] =>
  getSqlCompletions(code.replace('|', ''), code.indexOf('|'), { schemaIndex: index, ...options });
const relations = (code: string, index?: SchemaIndex, options?: SqlIntelliSenseOptions): SqlCompletionCandidate[] =>
  complete(code, index, options).filter((c) => c.kind === 'relation');
/** The inserted texts of the join conditions at `|`. */
const at = (code: string, index?: SchemaIndex, options?: SqlIntelliSenseOptions): string[] => relations(code, index, options).map((c) => c.insertText);

const ON = 'SELECT * FROM orders o JOIN customers c ON |';

// ---------------------------------------------------------------------------
// after ON
// ---------------------------------------------------------------------------

test('after ON: a foreign key in both directions, with aliases and with plain names', () => {
  assert.deepEqual(at(ON), ['c.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('SELECT * FROM customers c LEFT OUTER JOIN orders AS o ON |'), ['c.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('SELECT * FROM Orders INNER MANY TO ONE JOIN CUSTOMERS ON |'), ['CUSTOMERS.ID = Orders.CUSTOMER_ID']);
  assert.deepEqual(at('SELECT * FROM orders JOIN customers "Buyer" ON | WHERE 1 = 1'), ['"Buyer".ID = orders.CUSTOMER_ID']);
});

test('after ON: the item comes before all other candidates and names the relation and its file', () => {
  const all = complete(ON);
  const [item] = all;
  assert.deepEqual(
    [item.label, item.filterText, item.kind, item.detail, item.sortPrefix],
    ['c.ID = o.CUSTOMER_ID', 'c.ID = o.CUSTOMER_ID', 'relation', 'foreign key FK_CUSTOMER · db/orders.hdbtable', '00']
  );
  assert.match(item.documentation, /c\.ID = o\.CUSTOMER_ID[\s\S]*foreign key FK_CUSTOMER of ORDERS_ · `db\/orders\.hdbtable`/);
  assert.ok(all.slice(1).every((c) => `${item.sortPrefix}_` < `${c.sortPrefix}_`));
  assert.ok(all.some((c) => c.insertText === 'c.ID'), 'the columns stay in the list');
  assert.ok(all.some((c) => c.insertText === 'EXISTS'), 'the keywords stay in the list');
});

test('after ON: a composite key, the key of the target in key order, quoted columns, a .hdbconstraint', () => {
  assert.deepEqual(at('SELECT * FROM orders o JOIN bins b ON |'), ['b."plantNo" = o.PLANT AND b.NO = o.BIN']);
  assert.equal(relations('SELECT * FROM orders o JOIN bins b ON |')[0].detail, 'foreign key · db/orders.hdbtable');
  assert.deepEqual(at('SELECT * FROM "shop::Items" JOIN orders o ON |'), ['o.ID = "shop::Items".ORDER_ID']);
  assert.equal(relations('SELECT * FROM "shop::Items" i JOIN orders o ON |')[0].detail, 'foreign key shop::FK_ITEM · db/fk_items.hdbconstraint');
});

test('after ON: the keyword case of the user', () => {
  assert.deepEqual(at('SELECT * FROM orders o JOIN bins b ON |', INDEX, { keywordCase: 'lower' }), ['b."plantNo" = o.PLANT and b.NO = o.BIN']);
  assert.deepEqual(at('SELECT * FROM orders o JOIN cust|', INDEX, { keywordCase: 'lower' }), ['CUSTOMERS on CUSTOMERS.ID = o.CUSTOMER_ID']);
});

test('after ON: both readings of a self-join', () => {
  assert.deepEqual(at('SELECT * FROM emp c JOIN emp p ON |').sort(), ['c.ID = p.PARENT_ID', 'p.ID = c.PARENT_ID']);
  assert.deepEqual(at('SELECT * FROM emp JOIN emp p ON |').sort(), ['emp.ID = p.PARENT_ID', 'p.ID = emp.PARENT_ID']);
});

test('after ON: synonyms, also one whose target the index does not hold', () => {
  assert.deepEqual(at('SELECT * FROM orders o JOIN kunden k ON |'), ['k.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('SELECT * FROM notes n JOIN ext e ON |'), ['e.KEY_NO = n.EXT_ID']);
});

test('after ON: a third table joins the first or the second', () => {
  assert.deepEqual(at('SELECT * FROM orders o JOIN customers c ON c.id = o.customer_id JOIN "shop::Items" i ON |'), ['o.ID = i.ORDER_ID']);
  assert.deepEqual(at('SELECT * FROM customers c JOIN orders o ON c.id = o.customer_id JOIN "shop::Items" i ON |'), ['o.ID = i.ORDER_ID']);
  assert.deepEqual(at('SELECT * FROM orders o JOIN orders p ON o.id = p.id JOIN customers c ON |'), ['c.ID = o.CUSTOMER_ID', 'c.ID = p.CUSTOMER_ID']);
  for (const left of ['alone a CROSS JOIN orders o', 'orders o CROSS JOIN alone a']) {
    assert.deepEqual(at(`SELECT * FROM ${left} JOIN customers c ON |`), ['c.ID = o.CUSTOMER_ID'], left);
  }
});

test('after ON: the operands of nested and parenthesized joins', () => {
  // The first ON belongs to the inner join, the second one to the outer join.
  assert.deepEqual(at('SELECT * FROM customers c JOIN "shop::Items" i JOIN orders o ON |'), ['o.ID = i.ORDER_ID']);
  assert.deepEqual(at('SELECT * FROM customers c JOIN "shop::Items" i JOIN orders o ON o.id = i.order_id ON |'), ['c.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('SELECT * FROM (orders o JOIN customers c ON |)'), ['c.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('SELECT * FROM customers c JOIN (orders o JOIN "shop::Items" i ON o.id = i.order_id) ON |'), ['c.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('SELECT * FROM customers c JOIN (orders o JOIN "shop::Items" i ON |)'), ['o.ID = i.ORDER_ID']);
  assert.deepEqual(at('SELECT * FROM alone, orders o JOIN customers c ON |'), ['c.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('SELECT * FROM orders o JOIN customers c ON |, alone'), ['c.ID = o.CUSTOMER_ID']);
  const caseJoin = 'LEFT OUTER MANY TO ONE CASE JOIN WHEN o.id = 1 THEN RETURN (id) FROM alone ON o.id = alone.id END AS x';
  assert.deepEqual(at(`SELECT * FROM orders o ${caseJoin} JOIN customers c ON |`), ['c.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at("SELECT * FROM orders FOR SYSTEM_TIME AS OF '2020-01-01' o JOIN customers c ON |"), ['c.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('SELECT * FROM orders o JOIN alone a ON CASE WHEN a.id = 1 THEN 1 ELSE 2 END = o.id JOIN customers c ON |'), ['c.ID = o.CUSTOMER_ID']);
});

test('after ON: in DML, views, subqueries and SQLScript', () => {
  assert.deepEqual(at('UPDATE o SET plant = 1 FROM orders o JOIN customers c ON |'), ['c.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('INSERT INTO alone SELECT o.id, c.id FROM orders o JOIN customers c ON |'), ['c.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('MERGE INTO alone a USING (SELECT * FROM orders o JOIN customers c ON |) s ON a.id = s.id'), ['c.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('CREATE VIEW v AS SELECT * FROM orders o JOIN customers c ON |'), ['c.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('SELECT * FROM alone a WHERE EXISTS (SELECT * FROM orders o JOIN customers c ON |)'), ['c.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('PROCEDURE p AS BEGIN\n  lt_a = SELECT * FROM orders o JOIN customers c ON |\n  lt_b = SELECT 1 AS a FROM dummy;\nEND'), ['c.ID = o.CUSTOMER_ID']);
});

test('after ON: a typed word matches the start of a name in the condition; an open quote a quoted one', () => {
  for (const typed of ['c', 'C', 'i', 'cust', 'o']) assert.deepEqual(at(`SELECT * FROM orders o JOIN customers c ON ${typed}|`), ['c.ID = o.CUSTOMER_ID'], typed);
  assert.deepEqual(at('SELECT * FROM orders o JOIN customers c ON x|'), []);
  const quoted = 'SELECT * FROM orders o JOIN bins b ON "pla|"';
  const [item] = relations(quoted);
  assert.equal(item.insertText, 'b."plantNo" = o.PLANT AND b.NO = o.BIN');
  assert.deepEqual([item.replaceStart, item.replaceEnd], [quoted.indexOf('"'), quoted.length - 1]);
  assert.deepEqual(at('SELECT * FROM orders o JOIN customers c ON "c|"'), []);
});

test('after ON: nothing when the condition is written already', () => {
  for (const tail of ['|c.id = o.customer_id', 'c|.id = 1', '| = o.customer_id', '| (c.id = 1)', 'c|x', '| NOT c.id = 1']) {
    assert.deepEqual(at(`SELECT * FROM orders o JOIN customers c ON ${tail}`), [], tail);
  }
  for (const tail of ['|;', '| AND c.id > 5', '| LEFT JOIN alone a ON 1 = 1', '| ORDER BY o.id', '|\n  lt = SELECT']) {
    assert.deepEqual(at(`SELECT * FROM orders o JOIN customers c ON ${tail}`), ['c.ID = o.CUSTOMER_ID'], tail);
  }
});

// ---------------------------------------------------------------------------
// associations
// ---------------------------------------------------------------------------

const CDS = indexOf({
  'db/m.hdbcds': `namespace app; context M {
    type Spot { hall : Integer; rack : Integer; };
    entity Customer { key id : Integer; name : String(40); orders : Association[*] to Order on orders.customerId = id; };
    entity Order {
      key id : Integer; customerId : Integer; kind : String(1); spot : Spot;
      customer : Association to Customer;
      buyer    : Association to Customer on buyer.id = customerId;
      vip      : Association to Customer on vip.id = customerId and vip.name = 'A';
      place    : Association to Place;
      open     : Association to Place on open.origin = spot;
      zip      : Association to Place { origin.hall };
    };
    entity Place { key origin : Spot; note : String(10); };
  };`,
});

test('associations: managed and unmanaged, of SQL and CDS objects', () => {
  assert.deepEqual(at('SELECT * FROM v_orders v JOIN customers c ON |'), ['c.ID = v.CUSTOMER_ID']);
  assert.equal(relations('SELECT * FROM v_orders v JOIN customers c ON |')[0].detail, 'association BUYER · db/v.hdbview');
  const items = relations('SELECT * FROM "app::M.Order" o JOIN "app::M.Customer" c ON |', CDS);
  assert.deepEqual(items.map((c) => [c.insertText, c.detail]), [
    ['c."id" = o."customer.id"', 'association customer · db/m.hdbcds'],
    ['o."customerId" = c."id"', 'association orders · db/m.hdbcds'],
  ]);
  assert.match(items[1].documentation, /association orders of "app::M\.Customer"[\s\S]*association buyer of "app::M\.Order"/, 'one item for both');
});

test('associations: a structured key is compared by its columns; a structured element has no column of its own', () => {
  assert.deepEqual(at('SELECT * FROM "app::M.Order" o JOIN "app::M.Place" p ON |', CDS), [
    'p."origin.hall" = o."place.origin.hall" AND p."origin.rack" = o."place.origin.rack"',
  ]);
});

test('associations: a condition that is only partly matched is left out', () => {
  const one = (condition: string): string[] =>
    at('SELECT * FROM a JOIN b ON |', indexOf({
      'db/a.hdbtable': `TABLE a (x INT, y INT, kind INT) WITH ASSOCIATIONS (JOIN b AS t ON ${condition})`,
      'db/b.hdbtable': 'TABLE b (x INT, y INT, kind INT)',
    }));
  assert.deepEqual(one('t.x = y'), ['b.X = a.Y']);
  assert.deepEqual(one('(t.x = y) AND (t.y = x AND t.y = x)'), ['b.X = a.Y AND b.Y = a.X']);
  for (const condition of [
    't.x = y AND t.kind = 1', 't.x = y AND kind = 2', 't.x = y AND (t.y = x OR t.y IS NULL)', 't.x = y AND t.y <> x', 't.x = y AND NOT t.y = x',
    't.x = y OR t.y = x', 't.x = y AND t.y BETWEEN x AND kind', 't.x = y AND UPPER(t.y) = x', 't.x = y WITH DEFAULT FILTER t.kind = 1',
  ]) {
    assert.deepEqual(one(condition), [], condition);
  }
});

test('one condition from a foreign key and an association is offered once, named after the foreign key', () => {
  const index = indexOf({
    'db/a.hdbtable': 'TABLE a (x INT, CONSTRAINT fk FOREIGN KEY (x) REFERENCES b (id)) WITH ASSOCIATIONS (JOIN b AS t ON t.id = x)',
    'db/b.hdbtable': 'TABLE b (id INT PRIMARY KEY) WITH ASSOCIATIONS (JOIN a AS r ON r.x = id)',
  });
  const items = relations('SELECT * FROM a JOIN b ON |', index);
  assert.deepEqual(items.map((c) => [c.insertText, c.detail]), [['b.ID = a.X', 'foreign key FK · db/a.hdbtable']]);
  for (const name of ['foreign key FK', 'association T', 'association R']) assert.ok(items[0].documentation.includes(name), name);
});

// ---------------------------------------------------------------------------
// after JOIN
// ---------------------------------------------------------------------------

test('after JOIN: the related objects with their conditions, then every object', () => {
  const all = complete('SELECT * FROM orders o JOIN |');
  const related = all.filter((c) => c.kind === 'relation');
  assert.deepEqual(related.map((c) => c.insertText).sort(), [
    '"shop::Items" ON o.ID = "shop::Items".ORDER_ID',
    'BINS ON BINS."plantNo" = o.PLANT AND BINS.NO = o.BIN',
    'CUSTOMERS ON CUSTOMERS.ID = o.CUSTOMER_ID',
    'KUNDEN ON KUNDEN.ID = o.CUSTOMER_ID',
  ]);
  const plain = all.filter((c) => c.kind === 'view' && c.sortPrefix === '0').map((c) => c.insertText);
  for (const name of ['ALONE', 'CUSTOMERS', 'ORDERS', '"shop::Items"']) assert.ok(plain.includes(name), name);
  const customers = related.find((c) => c.insertText.startsWith('CUSTOMERS'))!;
  assert.deepEqual([customers.filterText, customers.detail, customers.sortPrefix], ['CUSTOMERS CUSTOMERS', 'foreign key FK_CUSTOMER · db/orders.hdbtable', '00']);
  assert.match(customers.documentation, /foreign key FK_CUSTOMER[\s\S]*TABLE CUSTOMERS \(/);
});

test('after JOIN: a typed name, an open quote, a schema', () => {
  assert.deepEqual(at('SELECT * FROM orders o JOIN cu|'), ['CUSTOMERS ON CUSTOMERS.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('SELECT * FROM orders o JOIN "shop::I|"'), ['"shop::Items" ON o.ID = "shop::Items".ORDER_ID']);
  const index = indexOf({
    'db/a.hdbtable': 'TABLE s.a (x INT REFERENCES s.b (id))',
    'db/b.hdbtable': 'TABLE s.b (id INT PRIMARY KEY)',
    'db/b2.hdbtable': 'TABLE r.b (id INT PRIMARY KEY, other INT)',
  });
  assert.deepEqual(at('SELECT * FROM s.a JOIN s.|', index), ['B ON B.ID = a.X']);
  assert.deepEqual(at('SELECT * FROM s.a JOIN r.|', index), []);
  assert.deepEqual(at('SELECT * FROM s.a JOIN |', index), [], 'B alone may be either table');
});

test('after JOIN: a self-join, and names that the query has already', () => {
  assert.deepEqual(at('SELECT * FROM emp e JOIN em|').sort(), ['EMP ON EMP.ID = e.PARENT_ID', 'EMP ON e.ID = EMP.PARENT_ID']);
  assert.deepEqual(at('SELECT * FROM emp JOIN |'), []);
  assert.deepEqual(at('SELECT * FROM orders customers JOIN cust|'), []);
  assert.deepEqual(at('SELECT * FROM customers, orders o JOIN cust|'), []);
  assert.deepEqual(at('WITH customers AS (SELECT 1 AS id FROM dummy) SELECT * FROM orders o JOIN cust|'), []);
});

test('after JOIN: only the left operand of the join counts', () => {
  assert.deepEqual(at('SELECT * FROM orders o, alone a JOIN |'), []);
  assert.deepEqual(at('SELECT * FROM alone a JOIN orders o ON 1 = 1 JOIN cu|'), ['CUSTOMERS ON CUSTOMERS.ID = o.CUSTOMER_ID']);
  assert.deepEqual(at('SELECT * FROM orders o WHERE EXISTS (SELECT * FROM alone a JOIN |)'), []);
});

test('after JOIN: no condition for CROSS JOIN, and none when an alias or ON follows', () => {
  for (const code of [
    'orders o CROSS JOIN |', 'orders o NATURAL JOIN |', 'orders o LEFT OUTER MANY TO ONE CASE JOIN |', 'orders o JOIN | c ON c.id = 1',
    'orders o JOIN | ON 1 = 1', 'orders o JOIN |\n  ON 1 = 1', 'orders o JOIN | AS c', 'orders o JOIN cust|omers',
    'orders o JOIN cu| FOR SYSTEM_TIME AS OF 1', 'JOIN |',
  ]) {
    assert.deepEqual(at(`SELECT * FROM ${code}`), [], code);
  }
  for (const tail of [';', ' WHERE o.id = 1', ' LEFT JOIN alone a ON 1 = 1', ')', '\nSELECT 1 FROM dummy']) {
    assert.deepEqual(at(`SELECT * FROM orders o JOIN cu|${tail}`), ['CUSTOMERS ON CUSTOMERS.ID = o.CUSTOMER_ID'], tail);
  }
});

// ---------------------------------------------------------------------------
// no condition that may be wrong
// ---------------------------------------------------------------------------

test('no condition without a relation, with unknown columns, or with columns the tables do not have', () => {
  assert.deepEqual(at('SELECT * FROM alone a JOIN customers c ON |'), [], 'the column names alone say nothing');
  assert.deepEqual(at('SELECT * FROM orders o JOIN v_orders v ON |'), [], 'a view reads the table');
  const pair = (a: string, b: string): string[] => at('SELECT * FROM a JOIN b ON |', indexOf({ 'db/a.hdbtable': a, 'db/b.hdbtable': b }));
  assert.deepEqual(pair('TABLE a (x INT REFERENCES b)', 'TABLE b (id INT)'), [], 'no key');
  assert.deepEqual(pair('TABLE a (x INT REFERENCES b)', 'TABLE b (id INT, no INT, PRIMARY KEY (id, no))'), [], 'another number of columns');
  assert.deepEqual(pair('TABLE a (x INT REFERENCES b (gone))', 'TABLE b (id INT PRIMARY KEY)'), [], 'no such column');
  assert.deepEqual(pair('TABLE a (x INT REFERENCES b (id))', 'TABLE b LIKE c'), ['b.ID = a.X'], 'the declaration names the column');
  const missing = indexOf({ 'db/m.hdbcds': 'context M { entity A { key id : Integer; b : Association to B; t : Lost; c : Association to B on c.t = t; }; entity B { key t : Lost; }; };' });
  assert.deepEqual(at('SELECT * FROM "M.A" a JOIN "M.B" b ON |', missing), [], 'an element of an unknown type');
});

test('no condition when a name matches different objects; copies of one project do not matter', () => {
  const A = 'TABLE a (x INT REFERENCES b)';
  const B = 'TABLE b (id INT PRIMARY KEY)';
  const code = 'SELECT * FROM a JOIN b ON |';
  assert.deepEqual(at(code, indexOf({ 'one/a.hdbtable': A, 'one/b.hdbtable': B, 'two/a.hdbtable': A, 'two/b.hdbtable': B })), ['b.ID = a.X']);
  assert.deepEqual(at(code, indexOf({ 'one/a.hdbtable': A, 'one/b.hdbtable': B, 'one/copy/b.hdbtable': B })), ['b.ID = a.X']);
  assert.deepEqual(at(code, indexOf({ 'one/a.hdbtable': A, 'one/b.hdbtable': B, 'two/b.hdbtable': 'TABLE b (id INT PRIMARY KEY, y INT)' })), []);
  const second = indexOf({ 'one/b.hdbtable': B, 'two/a.hdbtable': A, 'two/b.hdbtable': B });
  assert.deepEqual(at(code, second), ['b.ID = a.X']);
  assert.deepEqual(at('SELECT * FROM a JOIN |', second), ['B ON B.ID = a.X'], 'the relation leads to the second copy');
  // The query names the table, the foreign key does not say which one it means.
  const other = indexOf({ 'db/a.hdbtable': A, 'db/b.hdbtable': 'TABLE s.b (id INT PRIMARY KEY)', 'db/c.hdbtable': 'TABLE r.b (no INT PRIMARY KEY)' });
  assert.deepEqual(at('SELECT * FROM a JOIN s.b ON |', other), []);
});

test('no condition for items of the FROM clause that are no object, or that share a name', () => {
  for (const code of [
    'WITH customers AS (SELECT 1 AS id FROM dummy) SELECT * FROM orders o JOIN customers c ON |',
    'SELECT * FROM orders o JOIN (SELECT * FROM customers) c ON |',
    'SELECT * FROM orders o JOIN :customers c ON |',
    'SELECT * FROM orders o JOIN customers AS c (a, b) ON |',
    'SELECT * FROM orders o JOIN v_orders:buyer c ON |',
    'SELECT * FROM orders x JOIN customers x ON |',
    'SELECT * FROM emp JOIN emp ON |',
    'SELECT * FROM orders o JOIN customers c ON |, alone c',
  ]) {
    assert.deepEqual(at(code), [], code);
  }
});

test('no condition from a table that the ON cannot name', () => {
  assert.deepEqual(at('SELECT * FROM orders o, alone a JOIN customers c ON |'), []);
  assert.deepEqual(at('SELECT * FROM orders o WHERE EXISTS (SELECT * FROM alone a JOIN customers c ON |)'), []);
  assert.deepEqual(at('SELECT * FROM orders o JOIN (SELECT * FROM alone a JOIN customers c ON |) d ON 1 = 1'), []);
  assert.deepEqual(at('SELECT * FROM orders o UNION SELECT * FROM alone a JOIN customers c ON |'), []);
  assert.deepEqual(at('SELECT * FROM alone a JOIN customers c ON | JOIN orders o ON 1 = 1'), []);
});

test('no condition after an ON outside a join, in a comment or a string', () => {
  for (const code of [
    'MERGE INTO orders o USING customers c ON |',
    'CREATE INDEX i ON |',
    'SELECT * FROM orders o JOIN customers c\nCREATE INDEX i ON |',
    'ALTER TABLE orders ADD FOREIGN KEY (customer_id) REFERENCES customers ON |',
    'CREATE TRIGGER t AFTER UPDATE ON |',
    'GRANT SELECT ON |',
    'SELECT * FROM orders o CROSS JOIN customers c ON |',
    'SELECT * FROM orders o ON |',
    'VIEW v AS SELECT * FROM orders o WITH ASSOCIATIONS (JOIN customers c ON |)',
    'VIEW v AS SELECT * FROM orders o WITH ASSOCIATIONS (MANY TO ONE JOIN customers c ON |)',
    'SELECT * FROM orders o LEFT OUTER MANY TO ONE CASE JOIN WHEN 1 = 1 THEN RETURN (id) FROM customers c ON | END AS x',
    'SELECT * FROM orders o JOIN customers c -- ON |',
    'SELECT * FROM orders o JOIN customers c /* ON | */',
    "SELECT * FROM orders o JOIN customers c ON ' | '",
    'SELECT * FROM orders o JOIN customers c ON c.|',
    'SELECT * FROM orders o JOIN customers c ON 1 = 1 AND |',
  ]) {
    assert.deepEqual(at(code), [], code);
  }
});

test('no condition from the words before a JOIN without a left operand', () => {
  const index = indexOf({ 'db/m.hdbtable': 'TABLE many (x INT REFERENCES b)', 'db/b.hdbtable': 'TABLE s.b (id INT PRIMARY KEY)' });
  assert.deepEqual(at('SELECT * FROM many JOIN b ON |', index), ['b.ID = many.X']);
  assert.deepEqual(at('VIEW v AS SELECT * FROM b WITH ASSOCIATIONS (MANY TO ONE JOIN b AS c ON |)', index), []);
  assert.deepEqual(at('VIEW v AS SELECT * FROM other WITH ASSOCIATIONS (MANY TO ONE JOIN |)', index), []);
  assert.deepEqual(at('VIEW v AS SELECT * FROM other WITH ASSOCIATIONS (MANY TO ONE JOIN s.|)', index), []);
});

test('without the index there are no join conditions; broken text does not throw', () => {
  assert.deepEqual(getSqlCompletions(ON.replace('|', ''), ON.indexOf('|'), {}).filter((c) => c.kind === 'relation'), []);
  assert.deepEqual(at(ON, new SchemaIndex()), []);
  const code = 'SELECT * FROM (orders o JOIN customers c ON (c.id = o.id) JOIN bins b ON b.no = 1)) JOIN "x ON CASE END ] ) ON JOIN ON';
  for (let i = 0; i <= code.length; i++) assert.doesNotThrow(() => complete(`${code.slice(0, i)}|${code.slice(i)}`), String(i));
});
