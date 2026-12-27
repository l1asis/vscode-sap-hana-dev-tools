/**
 * `HANA-LINT-418`: a name that one statement gives twice (`docs/specs/diagnostics/type-rules.md` §19).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import type { AnalyzerDiagnostic, AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-418';

const findings = (text: string, languageId = 'hanasql', options: Partial<AnalyzerOptions> = {}): AnalyzerDiagnostic[] =>
  analyzeDocument({ languageId, text, options }).filter((d) => d.ruleId === RULE);

/** `<severity> <text before the span>|<span>` of each finding: the span with the characters that tell which name it is. */
const at = (text: string, languageId = 'hanasql'): string[] =>
  findings(text, languageId).map((d) => `${d.severity} ${text.slice(Math.max(0, d.start - 5), d.start)}|${text.slice(d.start, d.end)}`);

const silent = (cases: readonly string[], languageId = 'hanasql'): void => {
  for (const text of cases) assert.deepEqual(at(text, languageId), [], text);
};

const messages = (text: string, languageId = 'hanasql'): string[] => findings(text, languageId).map((d) => d.message);

test('HANA-LINT-418: aliases of one FROM clause', () => {
  const cases: [string, string[]][] = [
    ['SELECT 1 FROM orders o JOIN items O ON o.id = O.id;', ['error tems |O']],
    ['SELECT 1 FROM orders AS o, items AS "O";', ['warning s AS |"O"']],
    ['SELECT 1 FROM orders AS o, (SELECT id FROM items) AS o;', ['error ) AS |o']],
    ['SELECT 1 FROM orders AS o, LATERAL (SELECT 1 AS n FROM DUMMY) o;', ['error MMY) |o']],
    ['SELECT 1 FROM orders AS f, open_days(1) AS f;', ['warning ) AS |f']],
    ['SELECT 1 FROM a x JOIN b x ON 1 = 1 JOIN c x ON 1 = 1;', ['warning IN b |x', 'warning IN c |x']],
    // a join in parentheses belongs to the clause around it
    ['SELECT 1 FROM (a x JOIN b y ON 1 = 1) JOIN c x ON 1 = 1;', ['warning IN c |x']],
    ['SELECT 1 FROM (a x JOIN b x ON 1 = 1) AS j;', ['warning IN b |x']],
    ['UPDATE orders SET state = 1 FROM orders, items i JOIN stock i ON 1 = 1 WHERE orders.id = 1;', ['error tock |i']],
    // each query is read, at any depth
    ['SELECT (SELECT MAX(x.a) FROM a x, b x) AS m FROM c x;', ['error x, b |x']],
    ['WITH q AS (SELECT x.a FROM a x, b x) SELECT a FROM q x;', ['error x, b |x']],
    ['SELECT a FROM t x UNION ALL SELECT x.a FROM t x, u x;', ['error x, u |x']],
  ];
  for (const [text, expected] of cases) assert.deepEqual(at(text), expected, text);
});

test('HANA-LINT-418: an alias or table twice is an error where a column carries the name', () => {
  const cases: [string, string[]][] = [
    ['SELECT id, code FROM orders AS o, items AS o;', ['warning s AS |o']],
    ['SELECT o.* FROM orders AS o, items AS o;', ['error s AS |o']],
    ['SELECT id FROM orders AS o, items AS o ORDER BY o.id;', ['error s AS |o']],
    ['SELECT orders.id FROM orders, orders;', ['error ers, |orders']],
    ['SELECT id FROM items, orders, orders WHERE items.id = 1;', ['warning ers, |orders']],
    // the schema of a table is no qualifier
    ['SELECT id FROM o.orders AS o, o.items AS o;', ['warning s AS |o']],
    // another query
    ['SELECT id FROM orders AS o, items AS o WHERE EXISTS (SELECT o.id FROM stock AS o);', ['warning s AS |o']],
    ['SELECT id FROM orders AS o, items AS o; SELECT o.id FROM stock AS o;', ['warning s AS |o']],
    // a subquery that comes second
    ['SELECT id FROM (SELECT id FROM items) AS o, orders AS o;', ['warning s AS |o']],
    ['SELECT id FROM orders AS o, (SELECT code FROM items) AS o;', ['error ) AS |o']],
  ];
  for (const [text, expected] of cases) assert.deepEqual(at(text), expected, text);
});

test('HANA-LINT-418: aliases that differ or stand in different FROM clauses', () => {
  silent([
    'SELECT 1 FROM orders o JOIN items "o" ON o.id = "o".id;',
    'SELECT 1 FROM orders o WHERE EXISTS (SELECT 1 FROM items o WHERE o.id = 1);',
    'SELECT 1 FROM (SELECT x.a FROM a x) x JOIN (SELECT x.a FROM b x) y ON x.a = y.a;',
    'SELECT 1 FROM (a x JOIN b y ON x.i = y.i) AS x;',
    'WITH p AS (SELECT a FROM t x), q AS (SELECT a FROM u x) SELECT x.a FROM p x JOIN q y ON x.a = y.a;',
    'SELECT a FROM t x UNION ALL SELECT a FROM t x;',
    'UPDATE t x SET a = 1 FROM t x, u y WHERE x.i = y.i;',
    // an alias and the name of another table
    'SELECT 1 FROM orders, items AS orders;',
    // words of the join are no aliases
    'SELECT 1 FROM t LEFT OUTER MANY TO ONE JOIN u ON t.i = u.i LEFT OUTER MANY TO ONE JOIN v ON v.i = u.i;',
    'SELECT 1 FROM t CROSS JOIN u CROSS JOIN v NATURAL JOIN w NATURAL JOIN x;',
    // FROM and UPDATE that start no FROM clause
    'SELECT EXTRACT(YEAR FROM d), EXTRACT(MONTH FROM d), TRIM(BOTH FROM e) FROM t;',
    'REVOKE SELECT, UPDATE ON t FROM u;',
    'SELECT id FROM t WHERE id = 1 FOR UPDATE;',
    // the next query, while its semicolon is missing
    'SELECT a FROM t x\nSELECT a, b FROM u x;',
  ]);
});

test('HANA-LINT-418: a table named twice without an alias', () => {
  const cases: [string, string[]][] = [
    ['SELECT 1 FROM orders, ORDERS;', ['warning ers, |ORDERS']],
    ['SELECT 1 FROM app.orders JOIN "APP"."ORDERS" ON 1 = 1;', ['warning JOIN |"APP"."ORDERS"']],
    ['SELECT 1 FROM "app::orders" JOIN items i ON 1 = 1 JOIN "app::orders" ON 1 = 1;', ['warning JOIN |"app::orders"']],
    ['WITH q AS (SELECT 1 AS n FROM DUMMY) SELECT 1 FROM q, q;', ['warning M q, |q']],
    ['DO BEGIN lt = SELECT id FROM t; SELECT 1 FROM :lt, :lt; END;', ['warning :lt, |:lt']],
  ];
  for (const [text, expected] of cases) assert.deepEqual(at(text), expected, text);
  silent([
    'SELECT 1 FROM orders, orders AS o;',
    'SELECT 1 FROM orders AS a, orders AS b;',
    'SELECT 1 FROM app.orders, crm.orders;',
    'SELECT 1 FROM app.orders, orders;',
    'SELECT 1 FROM "orders", orders;',
    'SELECT 1 FROM open_days(1), open_days(2);',
    'SELECT 1 FROM orders WHERE id IN (SELECT id FROM orders);',
  ]);
});

test('HANA-LINT-418: columns of tables, table types and TABLE (...)', () => {
  const cases: [string, string[]][] = [
    ['CREATE COLUMN TABLE t (id INT, "Id" INT, "ID" INT);', ['error INT, |"ID"']],
    ['CREATE TABLE IF NOT EXISTS t (id INT, ID INT);', ['error INT, |ID']],
    ['CREATE LOCAL TEMPORARY TABLE #t (id INT, ID INT);', ['error INT, |ID']],
    ['ALTER TABLE t ADD (a INT, a DATE);', ['error INT, |a']],
    ['CREATE TYPE tt AS TABLE (a INT, b INT, A INT);', ['error INT, |A']],
    ['CREATE TABLE t (a, A) AS (SELECT 1, 2 FROM DUMMY);', ['error  (a, |A']],
    ['CREATE TABLE t AS (SELECT a, b AS a FROM u);', ['error b AS |a']],
    ['CREATE PROCEDURE p (IN it TABLE (a INT, a INT)) AS BEGIN DECLARE lt TABLE (c INT, C INT); END;', ['error INT, |a', 'error INT, |C']],
    ['CREATE FUNCTION f () RETURNS TABLE (a INT, a INT) AS BEGIN RETURN SELECT 1 AS a, 2 AS a FROM DUMMY; END;', ['error INT, |a']],
  ];
  for (const [text, expected] of cases) assert.deepEqual(at(text), expected, text);
  silent([
    'CREATE TABLE t (a INT, "a" INT, b INT);',
    'CREATE TABLE t (a INT); CREATE TABLE u (a INT);',
    'CREATE TABLE t (a INT, b INT, PRIMARY KEY (a), UNIQUE (a, b), UNIQUE (b, a), CHECK (a > 0), CHECK (b > 0));',
    'CREATE TABLE t (a INT, b INT',
    'DO BEGIN DECLARE x TABLE (a INT); DECLARE y TABLE (a INT); END;',
  ]);
});

test('HANA-LINT-418: columns of views', () => {
  const cases: [string, string[]][] = [
    ['CREATE VIEW v AS SELECT o.id, i.id FROM orders o, items i;', ['error d, i.|id']],
    ['CREATE OR REPLACE VIEW v AS SELECT id, name AS "ID" FROM t;', ['error e AS |"ID"']],
    ['CREATE VIEW v AS SELECT id, MAX(b) id FROM t GROUP BY id;', ['error X(b) |id']],
    ['CREATE VIEW v AS (WITH q AS (SELECT a, a FROM t) SELECT x, 1 AS x FROM q);', ['error 1 AS |x']],
    ['CREATE VIEW v AS SELECT a, a FROM t UNION SELECT b, b FROM t;', ['error T a, |a']],
    ['CREATE VIEW v (x, y, X) AS SELECT a, b, c FROM t;', ['error , y, |X']],
    ['CREATE VIEW v (x, X) (IN p INT) AS SELECT a, b FROM t WHERE a = :p;', ['error  (x, |X']],
    ['CREATE VIEW v (IN p INT) AS SELECT a, b AS a FROM t WHERE a = :p;', ['error b AS |a']],
    ['ALTER VIEW v AS SELECT a, a FROM t;', ['error T a, |a']],
  ];
  for (const [text, expected] of cases) assert.deepEqual(at(text), expected, text);
  silent([
    'CREATE VIEW v AS SELECT o.id, i.id AS item_id FROM orders o, items i;',
    'CREATE VIEW v AS SELECT id, "id" FROM t;',
    // the view names its columns
    'CREATE VIEW v (x, y) AS SELECT a, a FROM t;',
    // unknown names: behind a star, of an expression, of a constant
    'CREATE VIEW v AS SELECT o.*, i.* FROM orders o, items i;',
    'CREATE VIEW v AS SELECT *, id FROM t;',
    'CREATE VIEW v AS SELECT MAX(a), MAX(a), NULL, NULL, CURRENT_DATE, CURRENT_DATE FROM t;',
    // no view: the result may repeat a name
    'SELECT id, id FROM t;',
    'SELECT x.id FROM (SELECT id, id FROM t) x;',
    'CREATE VIEW v AS SELECT x.a FROM (SELECT a, a FROM t) x;',
  ]);
});

test('HANA-LINT-418: constraints and associations', () => {
  const cases: [string, string[]][] = [
    ['CREATE TABLE t (a INT CONSTRAINT c UNIQUE, b INT, CONSTRAINT C CHECK (b > 0));', ['error AINT |C']],
    ['CREATE TABLE t (a INT, CONSTRAINT c PRIMARY KEY (a), CONSTRAINT "C" FOREIGN KEY (a) REFERENCES u (a));', ['error AINT |"C"']],
    ['CREATE TABLE t (a INT) WITH ASSOCIATIONS (JOIN u AS x ON x.a = a, MANY TO ONE JOIN w AS X ON x.b = a);', ['error w AS |X']],
    ['CREATE TABLE t (a INT) WITH ASSOCIATIONS (JOIN u ON u.a = 1, JOIN u ON u.b = a);', ['error JOIN |u']],
    ['CREATE VIEW v AS SELECT a FROM u WITH ASSOCIATIONS (u.x, MANY TO ONE JOIN w AS x ON x.a = a);', ['error w AS |x']],
  ];
  for (const [text, expected] of cases) assert.deepEqual(at(text), expected, text);
  silent([
    'CREATE TABLE t (a INT CONSTRAINT c UNIQUE, b INT CONSTRAINT "c" UNIQUE);',
    'CREATE TABLE t (a INT CONSTRAINT c UNIQUE); CREATE TABLE u (a INT CONSTRAINT c UNIQUE);',
    'CREATE TABLE t (c INT CONSTRAINT c UNIQUE);',
    'CREATE TABLE t (a INT) WITH ASSOCIATIONS (JOIN u AS x ON x.a = a, JOIN u AS y ON y.a = a);',
  ]);
});

test('HANA-LINT-418: HDI and Classic files', () => {
  assert.deepEqual(at('COLUMN TABLE "app::t" ("A" INT, "a" INT, "A" INT)', 'hdbtable'), ['error INT, |"A"']);
  assert.deepEqual(at('TYPE "app::tt" AS TABLE (a INT, A INT)', 'hdbtabletype'), ['error INT, |A']);
  assert.deepEqual(at('VIEW "app::v" AS SELECT x.a, y.a FROM t x, u y', 'hdbview'), ['error a, y.|a']);
  assert.deepEqual(at('PROJECTION VIEW "app::v" AS SELECT a, b AS a FROM t', 'hdbprojectionview'), ['error b AS |a']);
  assert.deepEqual(at('PROCEDURE "app::p" AS BEGIN SELECT x.a FROM t x, u x; END', 'hdbprocedure'), ['error x, u |x']);
  assert.deepEqual(
    at('== version = 2\nCOLUMN TABLE t (a INT, a INT)\n== migration = 2\nALTER TABLE t ADD (b INT, B INT);\n', 'hdbmigrationtable'),
    ['error INT, |a', 'error INT, |B']
  );
  const columns = 'table.columns = [{name = "A"; sqlType = INTEGER;}, {name = "a"; sqlType = INTEGER;}, {name = "A"; sqlType = DATE;}];';
  assert.deepEqual(at(columns, 'hdbtable'), ['error me = |"A"']);
  assert.deepEqual(messages(columns, 'hdbstructure'), ["Duplicate column 'A': column 1 of the list has the same name."]);
  const query = 'schema = "S";\nquery = "SELECT o.\\"id\\", i.\\"id\\" FROM orders o, items i";';
  assert.deepEqual(at(query, 'hdbview'), ['error ", i.|\\"id\\"']);
  silent([columns.replace(/"A"; sqlType = DATE/, '"B"; sqlType = DATE')], 'hdbtable');
});

test('HANA-LINT-418: messages name the first one', () => {
  const cases: [string, string][] = [
    ['SELECT 1 FROM app.orders o, items O;', "Duplicate alias 'O': 'app.orders' in this FROM clause already has it."],
    ['SELECT 1 FROM (SELECT 1 AS n FROM DUMMY) o, items O;', "Duplicate alias 'O': an item in parentheses in this FROM clause already has it."],
    ['SELECT 1 FROM t, t;', "'t' is named twice in this FROM clause without an alias, so its columns are ambiguous. Give one of the two an alias."],
    ['CREATE TABLE t (a INT, id INT, "ID" INT);', "Duplicate column '\"ID\"': column 2 of the list, 'id', has the same name."],
    ['CREATE VIEW v AS SELECT o.id, i.id FROM orders o, items i;', "Duplicate column 'id': 'o.id' in the select list of this view already gives the name. Give one of the two another alias."],
    ['CREATE TABLE t AS (SELECT a, b AS a FROM u);', "Duplicate column 'a': 'a' in the select list of this table already gives the name. Give one of the two another alias."],
    ['CREATE TABLE t (a INT CONSTRAINT c UNIQUE, CONSTRAINT C CHECK (a > 0));', "Duplicate constraint name 'C': an earlier constraint of this table, 'c', has the same name."],
    ['CREATE TABLE t (a INT) WITH ASSOCIATIONS (JOIN u AS x ON x.a = a, JOIN w AS X ON x.b = a);', "Duplicate association 'X': an earlier association, 'x', has the same name."],
  ];
  for (const [text, message] of cases) assert.deepEqual(messages(text), [message], text);
});

test('HANA-LINT-418: switch, suppression and rule settings', () => {
  const text = 'SELECT 1 FROM a x, b x;';
  assert.equal(findings(text, 'hanasql', { syntax: false }).length, 0);
  assert.equal(findings('TABLE t (a INT, a INT)', 'hdbtable', { syntax: false }).length, 0);
  assert.equal(findings(text, 'hanasql', { rules: { [RULE]: 'off' } }).length, 0);
  assert.equal(findings(`-- hanasql-analyze-disable-next-line ${RULE}\n${text}`).length, 0);
});
