/**
 * `HANA-LINT-420`: queries that SAP HANA rejects by their shape (`docs/specs/diagnostics/type-rules.md` §21).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { applyTextEdits, type AnalyzerDiagnostic, type AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-420';

const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries({
  'items.hdbtable': 'COLUMN TABLE items (id INTEGER, price DECIMAL(15, 2), changed TIMESTAMP HIDDEN, PRIMARY KEY (id))',
  'orders.hdbtable': 'COLUMN TABLE orders (id INTEGER, item_id INTEGER) WITH ASSOCIATIONS (MANY TO ONE JOIN items AS item ON item.id = item_id)',
  'm.hdbcds': 'namespace app; context c { entity A { key id : Integer; }; entity B { key id : Integer; a : Association to A; size { width : Integer; }; }; };',
})) {
  INDEX.set(path, extractSchemaContent({ text, languageId: path.split('.')[1], file: path, root: '', path }));
}
const INDEXED: Partial<AnalyzerOptions> = { schemaIndex: INDEX, schemaIndexFile: 'me.sql' };

const findings = (text: string, languageId = 'hanasql', options: Partial<AnalyzerOptions> = {}): AnalyzerDiagnostic[] =>
  analyzeDocument({ languageId, text, options })
    .filter((d) => d.ruleId === RULE)
    .sort((a, b) => a.start - b.start);

/** The text of each finding; a warning starts with `?`. */
const at = (text: string, languageId = 'hanasql', options?: Partial<AnalyzerOptions>): string[] =>
  findings(text, languageId, options).map((d) => (d.severity === 'warning' ? '?' : '') + text.slice(d.start, d.end));

type Cases = readonly (readonly [string, readonly string[]])[];
const check = (cases: Cases, languageId = 'hanasql', options?: Partial<AnalyzerOptions>): void => {
  for (const [text, expected] of cases) assert.deepEqual(at(text, languageId, options), expected, text);
};
const silent = (cases: readonly string[], languageId = 'hanasql', options?: Partial<AnalyzerOptions>): void =>
  check(cases.map((text) => [text, []] as const), languageId, options);

const messages = (text: string, options?: Partial<AnalyzerOptions>): string[] => findings(text, 'hanasql', options).map((d) => d.message);

// ---------------------------------------------------------------------------
// Qualifiers
// ---------------------------------------------------------------------------

test('HANA-LINT-420: a qualifier that no table of the query has', () => {
  check([
    ['SELECT o.id, c.name FROM orders AS o JOIN customers AS cu ON cu.id = c.id;', ['?c', '?c']],
    ['SELECT x.* FROM orders o;', ['?x']],
    ['SELECT o.id FROM orders o WHERE x.a = 1 GROUP BY o.id, y.b HAVING MAX(z.c) > 1 ORDER BY w.d;', ['?x', '?y', '?z', '?w']],
    ['WITH q AS (SELECT 1 AS a FROM dummy) SELECT q.a, r.a FROM q;', ['r']],
    ['SELECT o.id FROM (SELECT id FROM orders o) x;', ['o']],
    ['SELECT o.id FROM (SELECT * FROM orders o) x;', ['?o']],
    ['SELECT CASE WHEN x.a = 1 THEN 1 END, SUM(y.b) OVER (PARTITION BY z.c) FROM orders o;', ['?x', '?y', '?z']],
  ]);
  silent([
    'SELECT o.id, "O".id, orders.id FROM orders o;',
    'SELECT orders.id FROM s.orders WHERE orders.id = 1;',
    'SELECT o.id FROM orders o WHERE EXISTS (SELECT 1 FROM items i WHERE i.oid = o.id AND EXISTS (SELECT 1 FROM t WHERE t.a = o.b));',
    'SELECT a FROM t UNION SELECT u.b FROM u ORDER BY t.a;',
    'SELECT x.a;',
    'SELECT f(s.t), x.y.z, sq.NEXTVAL, x."$rowid$", x.g.ST_X() FROM orders o;',
    'SELECT * FROM f(a => x.b) o;',
    'SELECT id FROM orders o WITH HINT (ROUTE_BY(x.y));',
  ]);
});

test('HANA-LINT-420: a qualifier that may be a path', () => {
  silent([
    // a document of a collection, an association
    'SELECT "address"."city" FROM customers WHERE "address"."zip" = 1 ORDER BY "address"."city";',
    'SELECT o.id FROM orders o JOIN t ON t.id = o.id WHERE o.city IN (SELECT "address"."city" FROM customers);',
    // an alias in a FROM clause that is not read
    'SELECT "t"."time", "t"."value" FROM readings UNNEST $."values" AS "t" WHERE "t"."value" > 1;',
    'SELECT o.id FROM orders o JION customers c ON o.customer_id = c.id;',
  ]);
  check(
    [
      ['SELECT x.id FROM items;', ['x']],
      ['SELECT item.price, x.price FROM orders;', ['x']],
      ['SELECT i.id, x.id FROM items i JOIN missing m ON m.id = i.id;', ['?x']],
      ['SELECT "a"."id", "size"."width", "b"."id" FROM "app::c.B";', ['"b"']],
    ],
    'hanasql',
    INDEXED
  );
});

test('HANA-LINT-420: subqueries and LATERAL', () => {
  const joined = (lateral: string): string => `SELECT d.total FROM customers AS c, ${lateral}(SELECT SUM(amount) AS total FROM orders AS o WHERE o.customer_id = c.id) AS d;`;
  silent([joined('LATERAL ')]);
  check([[joined(''), ['?c']]]);
  assert.deepEqual(messages(joined('')), ['C stands next to this subquery in the FROM clause. A subquery reads the tables next to it only after LATERAL.']);
  // a WITH query reads none of the query after it
  check([['WITH q AS (SELECT u.a FROM t v WHERE v.b = u.b) SELECT u.a FROM u JOIN q ON q.a = u.a;', ['?u', '?u']]]);
});

test('HANA-LINT-420: qualifiers in statements that change a table', () => {
  check([
    ['UPDATE orders o SET a = x.b WHERE y.c = 1;', ['?x', '?y']],
    ['DELETE FROM orders o WHERE o.id IN (SELECT i.id FROM items i WHERE i.a = o.a AND i.b = x.b);', ['?x']],
    ['MERGE INTO t USING u ON t.id = x.id WHEN MATCHED THEN DELETE;', ['?x']],
    ['MERGE INTO t USING u AS a INNER JOIN v AS b ON a.id = b.id ON t.id = b.id AND t.no = x.no WHEN MATCHED THEN DELETE;', ['?x']],
  ]);
  silent(['UPDATE t SET a = u.b FROM t, u WHERE t.id = u.id;', 'UPDATE t a SET val = b.val FROM t a, u b WHERE a.id = b.id;', 'UPDATE t FROM t, u SET a = u.b WHERE t.id = u.id;', 'DELETE FROM orders WHERE x.a = 1;']);
  assert.deepEqual(messages('DELETE FROM orders o WHERE x.a = 1;'), ['No table of this statement is called X.']);
});

// ---------------------------------------------------------------------------
// Aggregate functions
// ---------------------------------------------------------------------------

test('HANA-LINT-420: aggregate functions in WHERE, ON and GROUP BY', () => {
  check([
    ['SELECT a FROM t WHERE SUM(b) > 1 GROUP BY a;', ['SUM']],
    ["SELECT a FROM t WHERE a IS NOT NULL AND b LIKE 'x' AND NOT (MAX(c) BETWEEN 1 AND count(*));", ['MAX', 'count']],
    ['SELECT a FROM t JOIN u ON t.a = MAX(u.a) LEFT JOIN v ON v.a = MIN(u.b);', ['MAX', 'MIN']],
    ['SELECT a FROM t GROUP BY a, SUM(b);', ['SUM']],
    ['SELECT a FROM t GROUP BY GROUPING SETS ((a, COUNT(b)), (a));', ['COUNT']],
    ['SELECT a FROM t WHERE ST_UnionAggr(g) IS NOT NULL;', ['ST_UnionAggr']],
    ['UPDATE t SET a = 1 WHERE SUM(b) > 1;', ['SUM']],
    ['DELETE FROM t WHERE b = MAX(b);', ['MAX']],
    ['MERGE INTO t USING u ON t.a = MAX(u.a) WHEN MATCHED THEN DELETE;', ['MAX']],
  ]);
  silent([
    'SELECT a, SUM(b) FROM t WHERE c = 1 GROUP BY a HAVING SUM(b) > 1 ORDER BY MAX(c);',
    'SELECT a FROM t WHERE b = (SELECT MAX(b) FROM t);',
    'SELECT max FROM t WHERE max > 1 AND s.max(1) = 1;',
    'SELECT a FROM t WHERE SUM(b) OVER (PARTITION BY c) > 1;',
    'SELECT a, b FROM t GROUP BY GROUPING SETS BEST 1 (((a, b) ORDER BY SUM(c)), (a));',
    // a misspelled clause, a missing semicolon
    'SELECT a FROM t WHERE a = 1 HAVNG SUM(b) > 1;',
    'SELECT a FROM t GROUP BY a HAVNG SUM(b) > 1;',
    'SELECT a FROM t WHERE a = 1\nSELECT MAX(b) FROM u;',
  ]);
});

test('HANA-LINT-420: an aggregate function that may belong to the query around', () => {
  silent(['SELECT a FROM t GROUP BY a HAVING EXISTS (SELECT 1 FROM u WHERE u.x = SUM(t.b));', 'SELECT a FROM t GROUP BY a HAVING EXISTS (SELECT 1 FROM u WHERE u.x = SUM(b));']);
  check([['SELECT a FROM t GROUP BY a HAVING EXISTS (SELECT 1 FROM u WHERE u.x = SUM(u.b) OR u.y = COUNT(*));', ['SUM', 'COUNT']]]);
});

test('HANA-LINT-420: nested aggregate functions', () => {
  check([
    ['SELECT MAX(SUM(a)) FROM t;', ['SUM']],
    ['SELECT ROUND(AVG(COALESCE(COUNT(*), 0)), 2) FROM t;', ['COUNT']],
    ['SELECT 1 FROM t HAVING MAX(SUM(a)) > 1 ORDER BY MIN(SUM(b));', ['SUM', 'SUM']],
    ['SELECT SUM(MAX(COUNT(*))) FROM t GROUP BY a;', ['COUNT']],
    ['WITH q AS (SELECT MAX(SUM(a)) AS m FROM t) SELECT m FROM q;', ['SUM']],
  ]);
  silent([
    // not certain with GROUP BY
    'SELECT MAX(SUM(a)) FROM t GROUP BY b;',
    'SELECT SUM(SUM(a)) OVER (ORDER BY MAX(b)) FROM t;',
    'SELECT RANK() OVER (ORDER BY SUM(a)) FROM t;',
    'SELECT MAX(SUM(a) OVER ()) FROM t;',
    'SELECT MAX((SELECT MIN(b) FROM u)) FROM t;',
  ]);
});

// ---------------------------------------------------------------------------
// Numbers of columns
// ---------------------------------------------------------------------------

test('HANA-LINT-420: a position of ORDER BY', () => {
  check([
    ['SELECT a, b FROM t ORDER BY 1, 3 DESC, 0;', ['3', '0']],
    ['SELECT a FROM t ORDER BY 2 COLLATE GERMAN ASC NULLS LAST LIMIT 5;', ['2']],
    ['SELECT a, b FROM t UNION ALL SELECT c, d FROM u ORDER BY 3;', ['3']],
    ['(SELECT a FROM t) UNION (SELECT b FROM u) ORDER BY 2;', ['2']],
    ['SELECT * FROM (SELECT a, b FROM t) ORDER BY 3;', ['3']],
    ['SELECT a FROM t WHERE b IN (SELECT c FROM u ORDER BY 2);', ['2']],
  ]);
  silent([
    'SELECT a, b FROM t ORDER BY 2, 1 DESC;',
    'SELECT * FROM t ORDER BY 7;',
    'SELECT a, u.* FROM t, u ORDER BY 7;',
    'SELECT a FROM t ORDER BY 2 + 1, -1, 2.5, ?;',
    'SELECT ROW_NUMBER() OVER (ORDER BY 5) FROM t;',
    'SELECT a, FROM t ORDER BY 2;',
  ]);
  check([['SELECT * FROM items ORDER BY 2, 3;', ['3']], ['SELECT * FROM items i, missing m ORDER BY 9;', []]], 'hanasql', INDEXED);
});

test('HANA-LINT-420: the queries of a UNION', () => {
  check([
    ['SELECT a, b FROM t UNION ALL SELECT a FROM u UNION SELECT c, d FROM v;', ['SELECT']],
    ['(SELECT a FROM t) UNION DISTINCT (SELECT a, b FROM u);', ['SELECT']],
    ['SELECT a FROM t WHERE b IN (SELECT 1 FROM u UNION SELECT 1, 2 FROM v);', ['SELECT']],
    ['WITH q AS (SELECT a, b FROM t) SELECT * FROM q UNION SELECT a FROM u;', ['SELECT']],
  ]);
  silent([
    'SELECT a, b FROM t UNION SELECT c, d FROM u;',
    'SELECT a, b FROM t UNION SELECT * FROM u;',
    // the guides state no rule
    'SELECT a, b FROM t EXCEPT SELECT a FROM u;',
    'SELECT a, b FROM t INTERSECT SELECT a FROM u;',
  ]);
  const [finding] = findings('SELECT a, b FROM t UNION SELECT a FROM u;');
  assert.equal(finding.start, 'SELECT a, b FROM t UNION '.length);
});

test('HANA-LINT-420: the column list of a view', () => {
  check([
    ['CREATE VIEW v (a, b, c, d) AS SELECT x, y FROM t;', ['c, d']],
    ['CREATE OR REPLACE VIEW s.v (a, b) AS (SELECT x, y, z FROM t) WITH READ ONLY;', ['a, b']],
    ["CREATE VIEW v COMMENT 'x' (a COMMENT 'y') AS WITH q AS (SELECT 1 AS x, 2 AS y FROM dummy) SELECT * FROM q;", ['a']],
    ['CREATE VIEW v (a) (IN p INTEGER) AS SELECT x, y FROM t WHERE x = :p;', ['a']],
    ['ALTER VIEW v (a, b) AS SELECT x FROM t UNION SELECT y FROM u;', ['b']],
  ]);
  silent([
    'CREATE VIEW v (a, b) AS SELECT x, y FROM t;',
    'CREATE VIEW v (a) AS SELECT * FROM t;',
    'CREATE VIEW v (IN p INTEGER) AS SELECT x, y FROM t;',
    'CREATE VIEW v (a, b) AS SELECT x, y, city FROM t WITH ASSOCIATIONS (JOIN cities AS city ON city.id = x);',
    'CREATE VIEW v AS SELECT x FROM t;',
  ]);
  check([['VIEW "v" ("A", "B") AS SELECT "A" FROM "t"', ['"B"']]], 'hdbview');
  check([['CREATE VIEW v (a, b, c) AS SELECT * FROM items;', ['c']]], 'hanasql', INDEXED);
});

// ---------------------------------------------------------------------------
// Routines, messages, QuickFix, settings
// ---------------------------------------------------------------------------

test('HANA-LINT-420: routines and embedded SQL', () => {
  const body = 'BEGIN DECLARE CURSOR c FOR SELECT a FROM :it ORDER BY 2; FOR r AS c DO ot = SELECT r.a, it.a, x.a FROM :it; END FOR; END';
  check([[`PROCEDURE "p" (IN it TABLE (a INTEGER), OUT ot TABLE (a INTEGER)) AS ${body}`, ['2', 'x']]], 'hdbprocedure');
  check([['query = "SELECT \\"a\\" FROM t AS x WHERE z.b = 1 ORDER BY 2";', ['?z', '2']]], 'hdbview');
  silent(['PROCEDURE "p" AS BEGIN\n##IF x = 1 THEN\nSELECT x.a FROM t o WHERE SUM(b) > 1 ORDER BY 2;\n##END IF\nEND'], 'hdbprocedure');
  for (const text of ['SELECT a FROM t ORDER BY', '(SELECT', '(SELECT a FROM t) UNION', 'SELECT a FROM t UNION', 'CREATE VIEW v (', 'CREATE VIEW v (a) AS', 'SELECT MAX(SUM( FROM t', 'SELECT x. FROM t o', 'UPDATE t SET a = b FROM']) {
    assert.doesNotThrow(() => findings(text), text);
  }
});

test('HANA-LINT-420: messages', () => {
  const cases: [string, string][] = [
    ['SELECT x.a FROM t o;', 'No table of this query is called X.'],
    ['SELECT a FROM t WHERE SUM(b) > 1;', "'SUM' cannot stand in WHERE, which picks the rows before they are grouped. A condition on a group belongs in HAVING."],
    ['DELETE FROM t WHERE SUM(b) > 1;', "'SUM' cannot stand in WHERE, which picks single rows. Compute the value in a subquery."],
    ['SELECT a FROM t JOIN u ON SUM(b) > 1;', "'SUM' cannot stand in an ON condition, which matches single rows. Compute the value in a subquery."],
    ['SELECT 1 FROM t GROUP BY SUM(b);', "'SUM' cannot stand in GROUP BY, which forms the groups that aggregate functions read."],
    ['SELECT MAX(SUM(b)) FROM t;', "'SUM' stands inside the aggregate function 'MAX'. Compute the inner value in a subquery."],
    ['SELECT a, b FROM t ORDER BY 3;', 'ORDER BY 3 names no column: the query returns 2.'],
    ['SELECT a, b FROM t UNION SELECT a FROM u;', 'This query returns 1 column, but the first query of the set operation returns 2. The queries of a UNION must return the same number.'],
    ['CREATE VIEW v (a, b, c) AS SELECT x, y FROM t;', 'The column list has 3 names, but the query of the view returns 2 columns.'],
  ];
  for (const [text, message] of cases) assert.deepEqual(messages(text), [message], text);
});

test('HANA-LINT-420: the QuickFix for a qualifier', () => {
  const cases: [string, string, string][] = [
    ['SELECT ordres.id FROM orders JOIN items i ON i.id = 1;', 'No table of this query is called ORDRES. Did you mean orders?', 'SELECT orders.id FROM orders JOIN items i ON i.id = 1;'],
    ['SELECT x.a FROM t AS "x";', 'No table of this query is called X. An unquoted name is stored in upper case. Did you mean "x"?', 'SELECT "x".a FROM t AS "x";'],
  ];
  for (const [text, message, expected] of cases) {
    const [finding, ...others] = findings(text);
    assert.equal(others.length, 0);
    assert.equal(finding.message, message);
    assert.equal(finding.fixes[0].isPreferred, true);
    const out = applyTextEdits(text, [...finding.fixes[0].edits]);
    assert.equal(out, expected);
    silent([out]);
  }
  assert.deepEqual(findings('SELECT x.a FROM t o;')[0].fixes, []);
});

test('HANA-LINT-420: switch, suppression and rule settings', () => {
  const text = 'SELECT a FROM t ORDER BY 2;';
  assert.equal(findings(text, 'hanasql', { syntax: false }).length, 0);
  assert.equal(findings(text, 'hanasql', { rules: { [RULE]: 'off' } }).length, 0);
  assert.equal(findings(`-- hanasql-analyze-disable-next-line ${RULE}\n${text}`).length, 0);
});
