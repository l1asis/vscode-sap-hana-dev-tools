/**
 * `HANA-LINT-419`: a column that is neither grouped nor inside an aggregate function
 * (`docs/specs/diagnostics/type-rules.md` §20).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import type { AnalyzerDiagnostic, AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-419';

const findings = (text: string, languageId = 'hanasql', options: Partial<AnalyzerOptions> = {}): AnalyzerDiagnostic[] =>
  analyzeDocument({ languageId, text, options }).filter((d) => d.ruleId === RULE);

/** The text of each finding. */
const at = (text: string, languageId = 'hanasql'): string[] => findings(text, languageId).map((d) => text.slice(d.start, d.end));

const check = (cases: readonly (readonly [string, readonly string[]])[], languageId = 'hanasql'): void => {
  for (const [text, expected] of cases) assert.deepEqual(at(text, languageId), expected, text);
};

const silent = (cases: readonly string[], languageId = 'hanasql'): void => check(cases.map((text) => [text, []] as const), languageId);

/** The text after the QuickFix of the first finding. */
const fixed = (text: string, languageId = 'hanasql'): string => {
  const [fix] = findings(text, languageId)[0].fixes;
  const [edit] = fix.edits;
  return text.slice(0, edit.start) + edit.newText + text.slice(edit.end);
};

test('HANA-LINT-419: the select list', () => {
  check([
    ['SELECT a, b, COUNT(*) FROM t GROUP BY a;', ['b']],
    ['SELECT DISTINCT TOP 5 a, b FROM t GROUP BY a;', ['b']],
    ['SELECT x.a, x.b AS c, y.d e FROM t x JOIN u y ON x.i = y.i GROUP BY x.a;', ['x.b', 'y.d']],
    ['SELECT a, b + 1, c || d AS e FROM t GROUP BY a;', ['b', 'c', 'd']],
    ['SELECT a, CASE WHEN b > 1 THEN c ELSE d END FROM t GROUP BY a;', ['b', 'c', 'd']],
    ['SELECT a, CASE b WHEN 1 THEN 2 END, CAST(c AS INT), EXTRACT(YEAR FROM d), COALESCE(e, f) FROM t GROUP BY a;', ['b', 'c', 'd', 'e', 'f']],
    ['SELECT a, ROUND(SUM(b) / c, 2) FROM t GROUP BY a;', ['c']],
    ['SELECT a, "b", "B" FROM t GROUP BY a, b;', ['"b"']],
    ['SELECT a, offset FROM t GROUP BY a;', ['offset']],
  ]);
});

test('HANA-LINT-419: an aggregate function without GROUP BY', () => {
  check([
    ['SELECT a, COUNT(*) FROM t;', ['a']],
    ['SELECT a, ROUND(AVG(b), 2) FROM t;', ['a']],
    ['SELECT a FROM t HAVING COUNT(*) > 1;', ['a']],
    ['SELECT COUNT(*) FROM t ORDER BY a;', ['a']],
    ['SELECT *, COUNT(*) FROM t;', ['*']],
    ['SELECT x.*, MAX(x.a) FROM t x;', ['x.*']],
    ['SELECT a, ST_UnionAggr(shape) FROM t;', ['a']],
    ['SELECT a, SUM(SUM(b)) OVER () FROM t;', ['a']],
  ]);
  silent([
    'SELECT COUNT(*), MAX(a), STRING_AGG(b, \',\' ORDER BY c) FROM t;',
    'SELECT 1, \'x\', NULL, CURRENT_DATE, CURRENT_USER, ?, COUNT(*) FROM t;',
    'SELECT a, b FROM t ORDER BY c;',
    'SELECT a FROM t ORDER BY COUNT(*);',
    'SELECT a, max FROM t;',
  ]);
});

test('HANA-LINT-419: HAVING and ORDER BY', () => {
  check([
    ['SELECT a FROM t GROUP BY a HAVING b > 1 AND SUM(c) > d;', ['b', 'd']],
    ['SELECT a FROM t GROUP BY a ORDER BY b DESC, a, UPPER(c);', ['b', 'c']],
    ['SELECT a FROM t AS x GROUP BY a ORDER BY x.b NULLS LAST LIMIT 5;', ['x.b']],
    // reported once, in the select list
    ['SELECT a, b FROM t GROUP BY a ORDER BY b;', ['b']],
  ]);
  silent([
    'SELECT a, SUM(b) AS total FROM t GROUP BY a HAVING SUM(b) > 1 ORDER BY total DESC, 2, SUM(b), a;',
    'SELECT a AS x, COUNT(*) FROM t GROUP BY a ORDER BY x || \'1\';',
    'SELECT a, COUNT(*) AS n FROM t GROUP BY a HAVING n > 1;',
    'SELECT a FROM t GROUP BY a ORDER BY a LIMIT 5 OFFSET 5;',
    'SELECT a FROM t GROUP BY a WITH HINT (NO_USE_OLAP_PLAN);',
  ]);
});

test('HANA-LINT-419: grouping sets', () => {
  check([
    ['SELECT a, b, c, SUM(d) FROM t GROUP BY GROUPING SETS ((a, b), (a), ());', ['c']],
    ['SELECT a, b, c FROM t GROUP BY a, ROLLUP(b);', ['c']],
    ['SELECT a, b, c FROM t GROUP BY CUBE(a, b) ORDER BY d;', ['c', 'd']],
    // options that start with the words of other clauses
    ['SELECT a, b, c FROM t GROUP BY GROUPING SETS BEST 1 LIMIT 2 OFFSET 1 WITH SUBTOTAL WITH TOTAL ((a), (b)) HAVING d > 1;', ['c', 'd']],
    ['SELECT a, b, c FROM t GROUP BY ROLLUP STRUCTURED RESULT WITH OVERVIEW PREFIX \'#x\' (a, b);', ['c']],
    ['SELECT a, b, c FROM t GROUP BY GROUPING SETS (((a, b) ORDER BY a), (b));', ['c']],
  ]);
  silent([
    'SELECT a, b, GROUPING(a), GROUPING_ID(a, b), COUNT(*) FROM t GROUP BY GROUPING SETS ((a), (b));',
    'SELECT a, b, c FROM t GROUP BY a, GROUPING SETS ((b), (c)), CUBE(a);',
    'SELECT a, b FROM t GROUP BY (a, b);',
  ]);
});

test('HANA-LINT-419: names of grouped columns', () => {
  silent([
    'SELECT a, A, "A", t.a FROM t GROUP BY a;',
    'SELECT a FROM t GROUP BY t.a;',
    'SELECT x.a, a FROM t x GROUP BY x."A";',
    'SELECT s.t.a FROM s.t GROUP BY s.t.a;',
  ]);
  // a join does not make the two one column
  check([['SELECT x.a, y.a FROM t x JOIN u y ON x.a = y.a GROUP BY x.a;', ['y.a']]]);
});

test('HANA-LINT-419: grouped expressions', () => {
  silent([
    'SELECT UPPER(a), COUNT(*) FROM t GROUP BY UPPER(a);',
    'SELECT upper( x."A" ) || \'!\' AS k FROM t x GROUP BY UPPER(a) ORDER BY UPPER(a);',
    'SELECT a + b, (a + b) * 2 FROM t GROUP BY a + b;',
    'SELECT CASE WHEN a > 1 THEN b END FROM t GROUP BY CASE WHEN a > 1 THEN b END;',
    'SELECT YEAR(d), MONTH(d), COUNT(*) FROM t GROUP BY YEAR(d), MONTH(d) HAVING YEAR(d) <> 2020;',
    // another spelling may be the same expression
    'SELECT SUBSTR(a, 1, 3) FROM t GROUP BY SUBSTRING(a, 1, 3);',
    'SELECT g.ST_X() FROM t GROUP BY g.ST_X();',
  ]);
  check([
    ['SELECT a, UPPER(a) FROM t GROUP BY UPPER(a);', ['a']],
    ['SELECT a AS k FROM t GROUP BY UPPER(a) ORDER BY a DESC;', ['a', 'a']],
    ['SELECT UPPER(a), LOWER(b) FROM t GROUP BY UPPER(a);', ['b']],
  ]);
});

test('HANA-LINT-419: GROUP BY items whose meaning is not certain', () => {
  silent([
    // a position or a constant, an alias
    'SELECT a, b FROM t GROUP BY 1;',
    'SELECT a + 1 AS k, COUNT(*) FROM t GROUP BY k;',
    'SELECT a AS k, COUNT(*) FROM t GROUP BY k;',
    // while it is typed
    'SELECT a, COUNT(*) FROM t GROUP BY ;',
    'SELECT a, b, COUNT(*) FROM t GROUP BY a, ;',
    'SELECT a, COUNT(*) FROM t GROUP BY a HAVNG COUNT(*) > 1;',
    'SELECT a, COUNT(*) FROM t GROUP',
    'SELECT a, COUNT(*) FROM t WHERE b = 1 GROP BY a;',
    'SELECT a, COUNT(*) FROM t GROUP BY a ORDR BY a;',
    'SELECT COUNT(*) FROM t\nSELECT a FROM u GROUP BY b;',
    // spatial clusters
    'SELECT ST_ClusterID(), a, COUNT(*) FROM t GROUP CLUSTER BY g USING KMEANS CLUSTERS 3;',
    // the star may stand for the grouped columns alone
    'SELECT * FROM t GROUP BY a;',
  ]);
});

test('HANA-LINT-419: window functions and functions that read the rows of a group', () => {
  silent([
    'SELECT a, COUNT(*) OVER (PARTITION BY b) FROM t;',
    'SELECT a, RANK() OVER (ORDER BY SUM(b) DESC), SUM(SUM(b)) OVER (PARTITION BY c) FROM t GROUP BY a;',
    'SELECT a, LAG(b, 1) OVER w FROM t GROUP BY a WINDOW w AS (ORDER BY c);',
    'SELECT a, PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY b) OVER (PARTITION BY c) FROM t GROUP BY a;',
    'SELECT a, FIRST_VALUE(b ORDER BY c), ST_CollectAggr(g).ST_AsText() FROM t GROUP BY a;',
    'SELECT a, GROUP_SCORE(\'x y\' IN (b, c) EXACT) FROM t GROUP BY a;',
  ]);
});

test('HANA-LINT-419: subqueries', () => {
  silent([
    // columns of the query around, or perhaps of it
    'SELECT c.id, (SELECT MAX(o.v) + c.credit FROM orders o WHERE o.cid = c.id) FROM customers c;',
    'SELECT id FROM customers WHERE credit > (SELECT MAX(v) + bonus FROM orders);',
    'UPDATE t SET a = (SELECT MAX(b) + c FROM u);',
    'SELECT x.a, l.m FROM t x, LATERAL (SELECT MAX(u.b) + x.a AS m FROM u) l;',
    // an aggregate function of the subquery alone
    'SELECT a, (SELECT MAX(b) FROM u) FROM t;',
    'SELECT a FROM t WHERE b IN (SELECT c FROM u GROUP BY c);',
  ]);
  check([
    ['SELECT id, (SELECT MAX(o.v) + o.w FROM orders o) FROM customers;', ['o.w']],
    ['SELECT q.a FROM (SELECT a, b, COUNT(*) AS n FROM t GROUP BY a) q;', ['b']],
    ['SELECT a, (SELECT MAX(b) FROM u) FROM t GROUP BY c;', ['a']],
    // a table of the subquery is known to have the column
    ['WITH q AS (SELECT 1 AS v, 2 AS w FROM DUMMY) SELECT a FROM t WHERE a > (SELECT MAX(v) + w FROM q);', ['w']],
  ]);
});

test('HANA-LINT-419: set operations and WITH queries', () => {
  check([
    ['SELECT a, COUNT(*) FROM t UNION ALL SELECT b, c FROM u GROUP BY b;', ['a', 'c']],
    ['WITH q AS (SELECT a, b FROM t GROUP BY a), r AS (SELECT a, MAX(b) AS m FROM q) SELECT a FROM r;', ['b', 'a']],
    ['(SELECT a FROM t GROUP BY a ORDER BY b) UNION (SELECT c FROM u);', ['b']],
  ]);
  // the names of the result
  silent([
    'SELECT a AS k FROM t UNION SELECT b FROM u GROUP BY b ORDER BY k;',
    'SELECT a AS k, b FROM t UNION ALL SELECT c, COUNT(*) FROM u GROUP BY c ORDER BY k, b;',
  ]);
});

test('HANA-LINT-419: routines, views and embedded SQL', () => {
  const body = 'BEGIN DECLARE lv INT; lt = SELECT a, b, lv, iv, :lv AS x, COUNT(*) AS n FROM t GROUP BY a; SELECT :lt.a, :lt.b FROM :lt GROUP BY :lt.a; END';
  check([[`PROCEDURE "p" (IN iv INT) AS ${body}`, ['b', ':lt.b']]], 'hdbprocedure');
  check([['FUNCTION "f" () RETURNS TABLE (a INT, n INT) AS BEGIN RETURN SELECT a, COUNT(*) AS n FROM t; END', ['a']]], 'hdbtablefunction');
  check([['VIEW "v" AS SELECT a, b, SUM(c) AS s FROM t GROUP BY a', ['b']]], 'hdbview');
  check([['CREATE VIEW v AS SELECT a, SUM(c) AS s FROM t GROUP BY b WITH READ ONLY;', ['a']]]);
  check([['INSERT INTO s SELECT a, b, COUNT(*) FROM t GROUP BY a;', ['b']]]);
  const classic = 'schema = "S";\nquery = "SELECT \\"a\\", \\"b\\", COUNT(*) FROM t GROUP BY \\"a\\"";';
  check([[classic, ['\\"b\\"']]], 'hdbview');
  assert.ok(fixed(classic, 'hdbview').endsWith('GROUP BY \\"a\\", \\"b\\"";'));
  // conditional compilation may leave parts of a statement out
  silent(['PROCEDURE "p" AS BEGIN\n##IF x = 1 THEN\nSELECT a, COUNT(*) FROM t;\n##END IF\nEND'], 'hdbprocedure');
});

test('HANA-LINT-419: messages and QuickFix', () => {
  const [grouped] = findings('SELECT a, t.b FROM t GROUP BY a;');
  assert.equal(grouped.severity, 'error');
  assert.equal(grouped.category, 'lint');
  assert.equal(grouped.message, "'t.b' is neither in GROUP BY nor inside an aggregate function, so it has no single value for a group.");
  assert.deepEqual(grouped.fixes.map((f) => [f.title, f.isPreferred]), [["Add 't.b' to GROUP BY", undefined]]);
  const [single] = findings('SELECT a, COUNT(*) FROM t;');
  assert.equal(single.message, "'a' is not inside an aggregate function. The query has aggregate functions and no GROUP BY, so it returns one row for all rows.");
  assert.deepEqual(single.fixes, []);

  const cases: [string, string][] = [
    ['SELECT a, t.b FROM t GROUP BY a;', 'SELECT a, t.b FROM t GROUP BY a, t.b;'],
    ['SELECT a, b FROM t GROUP BY a -- note\nHAVING COUNT(*) > 1;', 'SELECT a, b FROM t GROUP BY a, b -- note\nHAVING COUNT(*) > 1;'],
    ['SELECT a, b, c FROM t GROUP BY ROLLUP(a, b) ORDER BY a;', 'SELECT a, b, c FROM t GROUP BY ROLLUP(a, b), c ORDER BY a;'],
    ['SELECT a, UPPER(a) FROM t GROUP BY UPPER(a);', 'SELECT a, UPPER(a) FROM t GROUP BY UPPER(a), a;'],
  ];
  for (const [text, expected] of cases) {
    assert.equal(fixed(text), expected);
    silent([expected]);
  }
});

test('HANA-LINT-419: switch, suppression and rule settings', () => {
  const text = 'SELECT a, COUNT(*) FROM t;';
  assert.equal(findings(text, 'hanasql', { syntax: false }).length, 0);
  assert.equal(findings(text, 'hanasql', { rules: { [RULE]: 'off' } }).length, 0);
  assert.equal(findings(`-- hanasql-analyze-disable-next-line ${RULE}\n${text}`).length, 0);
});
