import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, type AnalyzerDiagnostic } from '../src/analyzer/types';

// HANA-PERF-020, HANA-LINT-009 (performance-rules.md) and HANA-SYN-044 (syntax-rules.md).

const ROW_ORDER = new Set(['HANA-PERF-020', 'HANA-LINT-009', 'HANA-SYN-044']);

function rowOrder(text: string, languageId = 'sql', options = {}): AnalyzerDiagnostic[] {
  return analyzeDocument({ text, languageId, options }).filter((d) => ROW_ORDER.has(d.ruleId));
}

/** `<rule>@<covered text>` of each row order diagnostic, in offset order. */
function summary(text: string, languageId = 'sql'): string[] {
  return rowOrder(text, languageId)
    .sort((a, b) => a.start - b.start)
    .map((d) => `${d.ruleId}@${text.slice(d.start, d.end)}`);
}

const proc = (body: string): string =>
  `PROCEDURE p (IN iv_region NVARCHAR(10), OUT et_rows TABLE (id INTEGER)) LANGUAGE SQLSCRIPT READS SQL DATA AS\nBEGIN\n${body}\nEND;`;

const tableFunction = (body: string): string =>
  `FUNCTION f () RETURNS TABLE (id INTEGER) LANGUAGE SQLSCRIPT AS\nBEGIN\n${body}\nEND;`;

test('HANA-PERF-020: ORDER BY in a subquery, CTE, IN subquery and set operation branch', () => {
  assert.deepEqual(summary('SELECT * FROM (SELECT id FROM orders ORDER BY id) AS o;'), ['HANA-PERF-020@ORDER BY']);
  assert.deepEqual(summary('WITH c AS (SELECT id FROM orders ORDER BY id) SELECT id FROM c;'), ['HANA-PERF-020@ORDER BY']);
  assert.deepEqual(summary('SELECT * FROM t WHERE id IN (SELECT id FROM u ORDER BY id);'), ['HANA-PERF-020@ORDER BY']);
  assert.deepEqual(summary('(SELECT a FROM t ORDER BY a) UNION ALL (SELECT a FROM u);'), ['HANA-PERF-020@ORDER BY']);
  const [d] = rowOrder('SELECT * FROM (SELECT id FROM orders ORDER BY id) AS o;');
  assert.equal(d.severity, 'information');
  assert.equal(d.category, 'performance');
});

test('HANA-PERF-020: not reported for an outermost or row-limiting ORDER BY', () => {
  assert.deepEqual(summary('SELECT id FROM orders ORDER BY id;'), []);
  assert.deepEqual(summary('(SELECT id FROM orders ORDER BY id);'), []);
  assert.deepEqual(summary("EXPORT INTO PARQUET FILE 's3://bucket/orders.parquet' FROM (SELECT * FROM orders ORDER BY id);"), []);
  assert.deepEqual(summary('SELECT * FROM (SELECT TOP 5 id FROM orders ORDER BY id) AS o ORDER BY id;'), []);
  assert.deepEqual(summary('SELECT * FROM (SELECT id FROM orders ORDER BY id LIMIT 5) AS o ORDER BY id;'), []);
  assert.deepEqual(summary('SELECT a FROM t UNION ALL SELECT a FROM u ORDER BY a;'), []);
  assert.deepEqual(summary('SELECT id, ROW_NUMBER() OVER (PARTITION BY g ORDER BY id) AS rn FROM t ORDER BY id;'), []);
  assert.deepEqual(summary("SELECT STRING_AGG(name, ',' ORDER BY name) FROM people;"), []);
});

test('HANA-PERF-020: a hierarchy SOURCE keeps its ORDER BY (sibling order)', () => {
  const text = 'SELECT * FROM HIERARCHY (SOURCE (SELECT node_id, parent_id, ord FROM h ORDER BY ord) SIBLING ORDER BY ord);';
  assert.deepEqual(summary(text), []);
});

test('HANA-PERF-020: views, Classic .hdbview query and CDS views', () => {
  assert.deepEqual(summary('CREATE VIEW v AS SELECT id FROM orders ORDER BY id;'), ['HANA-PERF-020@ORDER BY']);
  assert.deepEqual(summary('CREATE VIEW v AS SELECT TOP 10 id FROM orders ORDER BY id;'), []);
  assert.deepEqual(summary('VIEW "app::v" AS SELECT id FROM orders ORDER BY id', 'hdbview'), ['HANA-PERF-020@ORDER BY']);
  const classic = 'schema = "S";\nquery = "SELECT id FROM \\"S\\".\\"ORDERS\\" ORDER BY id";';
  assert.deepEqual(summary(classic, 'hdbview'), ['HANA-PERF-020@ORDER BY']);

  const cds = 'namespace a.b;\ncontext c {\n  view V as select from E { a, b } order by a desc;\n  view W as select from E { a } order by a limit 10;\n};';
  assert.deepEqual(summary(cds, 'hdbcds'), ['HANA-PERF-020@order by']);
  assert.deepEqual(summary(cds, 'hdbdd'), ['HANA-PERF-020@order by']);
  const [d] = rowOrder(cds, 'hdbcds');
  assert.equal(applyTextEdits(cds, d.fixes[0].edits).includes('{ a, b };'), true);
  assert.deepEqual(rowOrder(cds, 'hdbcds', { performance: false }), []);
  // An element named `view` is no view definition.
  assert.deepEqual(summary('entity E { key id : Integer; view : String(10); };', 'hdbcds'), []);
});

test('HANA-PERF-020: INSERT ... SELECT and CREATE TABLE AS store rows without order', () => {
  assert.deepEqual(summary('INSERT INTO archive SELECT * FROM orders ORDER BY id;'), ['HANA-PERF-020@ORDER BY']);
  assert.deepEqual(summary('CREATE COLUMN TABLE t2 AS (SELECT * FROM orders ORDER BY id) WITH DATA;'), ['HANA-PERF-020@ORDER BY']);
  assert.deepEqual(summary('INSERT INTO archive SELECT TOP 100 * FROM orders ORDER BY id;'), []);
});

test('HANA-PERF-020: table variable read only by later queries', () => {
  const text = proc('  lt = SELECT id, ts FROM orders WHERE region = :iv_region ORDER BY ts;\n  et_rows = SELECT id FROM :lt;');
  const diags = rowOrder(text, 'hdbprocedure');
  assert.deepEqual(diags.map((d) => d.ruleId), ['HANA-PERF-020']);
  assert.match(diags[0].message, /^'lt' is only read by later queries/);
  const fixed = applyTextEdits(text, diags[0].fixes[0].edits);
  assert.match(fixed, /lt = SELECT id, ts FROM orders WHERE region = :iv_region;/);
  assert.deepEqual(rowOrder(fixed, 'hdbprocedure'), []);
});

test('HANA-PERF-020: table variable not reported when it is used by position, reassigned, passed on or an output', () => {
  const positional = proc(
    '  DECLARE i INTEGER;\n  lt = SELECT id FROM orders ORDER BY id;\n  FOR i IN 1 .. RECORD_COUNT(:lt) DO\n    et_rows.id[i] = :lt.id[i];\n  END FOR;'
  );
  assert.deepEqual(summary(positional, 'hdbprocedure'), []);
  const search = proc('  DECLARE n INTEGER;\n  lt = SELECT id FROM orders ORDER BY id;\n  n = :lt.SEARCH(id, 5);\n  et_rows = SELECT id FROM :lt;');
  assert.deepEqual(summary(search, 'hdbprocedure'), []);
  const reassigned = proc(
    '  IF :iv_region IS NULL THEN\n    lt = SELECT id FROM orders ORDER BY id;\n  ELSE\n    lt = SELECT id FROM orders;\n  END IF;\n  et_rows = SELECT id FROM :lt;'
  );
  assert.deepEqual(summary(reassigned, 'hdbprocedure'), []);
  const passedOn = proc('  lt = SELECT id FROM orders ORDER BY id;\n  CALL other(:lt, et_rows);');
  assert.deepEqual(summary(passedOn, 'hdbprocedure'), []);
  const output = proc('  et_rows = SELECT id FROM orders ORDER BY id;');
  assert.deepEqual(summary(output, 'hdbprocedure'), []);
  const neverRead = proc('  lt = SELECT id FROM orders ORDER BY id;\n  et_rows = SELECT id FROM orders;');
  assert.deepEqual(summary(neverRead, 'hdbprocedure'), []);
  const cursor = proc('  DECLARE CURSOR c FOR SELECT id FROM orders ORDER BY id;\n  FOR r AS c DO\n  END FOR;\n  et_rows = SELECT id FROM orders;');
  assert.deepEqual(summary(cursor, 'hdbprocedure'), []);
});

test('HANA-LINT-009: a table function returns a sorted query or sorted table variable', () => {
  const direct = tableFunction('  RETURN SELECT id FROM orders ORDER BY id;');
  const diags = rowOrder(direct, 'hdbtablefunction');
  assert.deepEqual(diags.map((d) => `${d.ruleId} ${d.severity} ${d.category}`), ['HANA-LINT-009 warning lint']);
  assert.match(diags[0].message, /^A table function's rows reach the caller in no order/);
  assert.deepEqual(summary(tableFunction('  lt = SELECT id FROM orders ORDER BY id;\n  RETURN :lt;'), 'hdbtablefunction'), ['HANA-LINT-009@ORDER BY']);
  assert.deepEqual(summary(tableFunction('  RETURN SELECT TOP 3 id FROM orders ORDER BY id;'), 'hdbtablefunction'), []);
  assert.deepEqual(summary(tableFunction('  RETURN SELECT id FROM orders;'), 'hdbtablefunction'), []);
});

test('HANA-LINT-009: TOP, LIMIT, STRING_AGG and ROW_NUMBER over a sorted source, with QuickFix', () => {
  const cases: Array<[string, string, string]> = [
    [
      'SELECT TOP 1 order_id FROM (SELECT order_id, placed_at FROM orders ORDER BY placed_at DESC) AS o;',
      'TOP',
      'SELECT TOP 1 order_id FROM (SELECT order_id, placed_at FROM orders ORDER BY placed_at DESC) AS o ORDER BY placed_at DESC;',
    ],
    [
      'WITH c AS (SELECT id, ts FROM orders ORDER BY ts) SELECT id FROM c LIMIT 3;',
      'LIMIT',
      'WITH c AS (SELECT id, ts FROM orders ORDER BY ts) SELECT id FROM c ORDER BY ts LIMIT 3;',
    ],
    [
      "SELECT STRING_AGG(name, ',') FROM (SELECT name FROM people ORDER BY name);",
      'STRING_AGG',
      "SELECT STRING_AGG(name, ',' ORDER BY name) FROM (SELECT name FROM people ORDER BY name);",
    ],
    [
      'SELECT ROW_NUMBER() OVER () AS rn, id FROM (SELECT id FROM t ORDER BY id) AS x;',
      'ROW_NUMBER',
      'SELECT ROW_NUMBER() OVER (ORDER BY id) AS rn, id FROM (SELECT id FROM t ORDER BY id) AS x;',
    ],
  ];
  for (const [text, construct, expected] of cases) {
    const diags = rowOrder(text);
    assert.deepEqual(diags.map((d) => `${d.ruleId}@${text.slice(d.start, d.end)}`), [`HANA-LINT-009@${construct}`], text);
    const fixed = applyTextEdits(text, diags[0].fixes[0].edits);
    assert.equal(fixed, expected);
    // The outer query now sorts; only the inner sort is left, as HANA-PERF-020.
    assert.deepEqual(summary(fixed), ['HANA-PERF-020@ORDER BY'], fixed);
  }
});

test('HANA-LINT-009: a sorted table variable read with TOP', () => {
  const text = proc(
    '  DECLARE lv_id INTEGER;\n  lt = SELECT id, ts FROM orders ORDER BY ts DESC;\n  SELECT TOP 1 id INTO lv_id DEFAULT NULL FROM :lt;\n  et_rows = SELECT id FROM orders WHERE id = :lv_id;'
  );
  const diags = rowOrder(text, 'hdbprocedure');
  assert.deepEqual(diags.map((d) => `${d.ruleId}@${text.slice(d.start, d.end)}`), ['HANA-LINT-009@TOP']);
  assert.match(applyTextEdits(text, diags[0].fixes[0].edits), /FROM :lt ORDER BY ts DESC;/);
});

test('HANA-LINT-009: no QuickFix when the sort column is not returned or the query joins', () => {
  const hidden = 'SELECT TOP 1 id FROM (SELECT id FROM orders ORDER BY placed_at) AS o;';
  assert.deepEqual(rowOrder(hidden)[0].fixes, []);
  const joined = 'SELECT TOP 1 o.id FROM (SELECT id FROM orders ORDER BY id) AS o JOIN c ON c.id = o.id;';
  assert.deepEqual(rowOrder(joined).map((d) => [d.ruleId, d.fixes.length]), [['HANA-LINT-009', 0]]);
  // The outer query sorts on its own: nothing depends on the inner order.
  assert.deepEqual(summary('SELECT TOP 1 id FROM (SELECT id FROM orders ORDER BY id) AS o ORDER BY id DESC;'), ['HANA-PERF-020@ORDER BY']);
});

test('HANA-SYN-044: TOP or ORDER BY in a correlated subquery', () => {
  const scalar = 'SELECT c.id, (SELECT TOP 1 o.total FROM orders AS o WHERE o.customer_id = c.id ORDER BY o.placed_at DESC) AS last_total FROM customers AS c;';
  const diags = rowOrder(scalar);
  assert.deepEqual(diags.map((d) => `${d.ruleId} ${d.severity} ${scalar.slice(d.start, d.end)}`), ['HANA-SYN-044 warning TOP']);
  assert.deepEqual(diags[0].fixes, []);
  const update = 'UPDATE t1 SET v = (SELECT t2.v FROM t2 WHERE t2.k = t1.k ORDER BY t2.ts DESC);';
  assert.deepEqual(summary(update), ['HANA-SYN-044@ORDER BY']);
  const exists = 'SELECT * FROM customers c WHERE EXISTS (SELECT 1 FROM orders o WHERE o.cid = c.id ORDER BY o.id);';
  assert.deepEqual(summary(exists), ['HANA-SYN-044@ORDER BY']);
  assert.deepEqual(rowOrder(scalar, 'sql', { syntax: false }), []);
});

test('HANA-SYN-044: not reported without correlation, for LATERAL, for LIMIT alone, or for schema names', () => {
  assert.deepEqual(summary('SELECT c.id, (SELECT MAX(o.total) FROM orders AS o WHERE o.customer_id = c.id) FROM customers AS c;'), []);
  assert.deepEqual(summary('SELECT c.id FROM customers c WHERE c.id IN (SELECT TOP 5 o.cid FROM orders o ORDER BY o.total DESC);'), []);
  assert.deepEqual(summary('SELECT * FROM c, LATERAL (SELECT TOP 1 o.id FROM o WHERE o.cid = c.id ORDER BY o.id) AS x;'), []);
  assert.deepEqual(summary('SELECT c.id, (SELECT o.total FROM orders o WHERE o.cid = c.id LIMIT 1) FROM customers c;'), []);
  assert.deepEqual(summary('SELECT * FROM s.orders o WHERE o.id IN (SELECT TOP 1 x.id FROM s.items x ORDER BY x.id);'), []);
  // The qualifier is declared inside the subquery as well: it names the inner table.
  assert.deepEqual(summary('SELECT * FROM t o WHERE o.k IN (SELECT TOP 1 o.k FROM u o ORDER BY o.k);'), []);
});

test('row order rules honour the performance setting and suppression pragmas', () => {
  const text = 'SELECT * FROM (SELECT id FROM orders ORDER BY id) AS o;';
  assert.deepEqual(rowOrder(text, 'sql', { performance: false }), []);
  assert.deepEqual(summary(`-- hanasql-analyze-disable HANA-PERF-020\n${text}`), []);
});
