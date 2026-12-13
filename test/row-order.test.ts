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

test('HANA-LINT-009: no QuickFix that sorts a DISTINCT or grouped query by a column it may not return', () => {
  const source = '(SELECT region, placed_at FROM orders ORDER BY placed_at)';
  for (const query of [
    `SELECT DISTINCT TOP 1 region FROM ${source} AS o;`,
    `SELECT region FROM ${source} AS o GROUP BY region LIMIT 1;`,
    `SELECT TOP 1 COUNT(*) FROM ${source} AS o;`,
  ]) {
    assert.deepEqual(rowOrder(query).map((d) => [d.ruleId, d.fixes.length]), [['HANA-LINT-009', 0]], query);
  }
  // A window is no aggregation, and the order inside STRING_AGG is not that of the rows.
  assert.equal(rowOrder(`SELECT TOP 1 region, COUNT(*) OVER () AS n FROM ${source} AS o;`)[0].fixes.length, 1);
  assert.equal(rowOrder(`SELECT region, STRING_AGG(region) AS r FROM ${source} AS o GROUP BY region;`)[0].fixes.length, 1);
});

// ---- HANA-LINT-009 trigger 3: positional reads ---------------------------------------------------------------------

/** A procedure that fills `lt` from a sorted table variable `ls` and reads it with `body`. */
const positional = (body: string, fill = '  lt = SELECT id, ts FROM :ls;'): string =>
  proc(`  DECLARE lv_id INTEGER;\n  DECLARE i INTEGER;\n  ls = SELECT id, ts FROM orders ORDER BY ts DESC;\n${fill}\n${body}`);

test('HANA-LINT-009: a fixed row of a table variable that a sorted source of the same file fills', () => {
  const sources: Array<[string, string, string, string]> = [
    ['lt = SELECT id, ts FROM (SELECT id, ts FROM orders ORDER BY ts DESC) AS o;', 'the subquery', 'ts DESC', 'AS o ORDER BY ts DESC;'],
    ['lt = WITH c AS (SELECT id, ts FROM orders ORDER BY ts) SELECT id FROM c;', "'c'", 'ts', 'FROM c ORDER BY ts;'],
    ['ls = SELECT id, ts FROM orders ORDER BY ts DESC;\n  lt = SELECT id FROM :ls WHERE id > 0;', "'ls'", 'ts DESC', 'WHERE id > 0 ORDER BY ts DESC;'],
    ['ls = SELECT TOP 9 id FROM orders ORDER BY id;\n  lt = (SELECT id FROM :ls);', "'ls'", 'id', '(SELECT id FROM :ls ORDER BY id);'],
    ['lt = SELECT id FROM (SELECT id FROM orders ORDER BY id) AS o WITH HINT (NO_INLINE);', 'the subquery', 'id', 'AS o ORDER BY id WITH HINT (NO_INLINE);'],
  ];
  for (const [fill, label, items, fixed] of sources) {
    const text = proc(`  DECLARE lv_id INTEGER;\n  ${fill}\n  lv_id = :lt.id[1];`);
    const [d, ...rest] = rowOrder(text, 'hdbprocedure');
    // The finding explains the source's ORDER BY: no HANA-PERF-020.
    assert.deepEqual(rest, [], fill);
    assert.equal(`${d.ruleId} ${d.severity} ${d.category}`, 'HANA-LINT-009 warning lint');
    assert.equal(text.slice(d.start, d.end), ':lt.id[1]');
    assert.equal(
      d.message,
      `:lt.id[1] picks a row by its position, but the query that fills 'lt' does not keep the ORDER BY of ${label}. Add ORDER BY to that query.`
    );
    assert.equal(d.fixes[0].title, `Add 'ORDER BY ${items}'`);
    const after = applyTextEdits(text, d.fixes[0].edits);
    assert.ok(after.includes(fixed), after);
    assert.ok(!summary(after, 'hdbprocedure').some((s) => s.startsWith('HANA-LINT-009')), after);
  }
});

test('HANA-LINT-009: the fixed indexes, and one finding for each table variable', () => {
  const reported: Array<[string, string]> = [
    ['lv_id = :lt.id[1];', ':lt.id[1]'],
    ['lv_id = :lt.id[ 2 ];', ':lt.id[ 2 ]'],
    ['lv_id = :lt.id[RECORD_COUNT(:lt)];', ':lt.id[RECORD_COUNT(:lt)]'],
    ['lv_id = :"LT"."ID"[record_count(:lt)];', ':"LT"."ID"[record_count(:lt)]'],
    ['IF NOT IS_EMPTY(:lt) AND :lt.id[1] > 5 THEN\n    lv_id = 1;\n  END IF;', ':lt.id[1]'],
    ['IF RECORD_COUNT(:lt) > 0 THEN\n    lv_id = :lt.id[1];\n  END IF;', ':lt.id[1]'],
    ['lv_id = :lt.id[1] + :lt.id[2];\n  lv_id = :lt.id[RECORD_COUNT(:lt)];', ':lt.id[1]'],
    ['FOR i IN 1 .. RECORD_COUNT(:lt) DO\n    lv_id = :lt.id[:i] - :lt.id[1];\n  END FOR;', ':lt.id[1]'],
    ['DECLARE r ROW LIKE :lt;\n  r = :lt[1];', ':lt[1]'],
  ];
  for (const [body, read] of reported) {
    assert.deepEqual(summary(positional(`  ${body}`), 'hdbprocedure'), [`HANA-LINT-009@${read}`], body);
  }
});

test('HANA-LINT-009: no finding for an index that does not pick a fixed row', () => {
  for (const body of [
    'FOR i IN 1 .. RECORD_COUNT(:lt) DO\n    lv_id = :lt.id[:i];\n  END FOR;',
    'FOR i IN 1 .. RECORD_COUNT(:lt) DO\n    lv_id = :lt.id[i];\n  END FOR;',
    'i = :lt.SEARCH(id, 5);\n  lv_id = :lt.id[:i];',
    'i = :lt.SEARCH(id, 5, 1);',
    'lv_id = :lt.id[:lt.SEARCH(id, 5)];',
    'lv_id = :lt.id[RECORD_COUNT(:lt) - 1];',
    'lv_id = :lt.id[RECORD_COUNT(:ls)];',
    // The routine handles a result of more than one row.
    'IF RECORD_COUNT(:lt) = 1 THEN\n    lv_id = :lt.id[1];\n  END IF;',
    'IF RECORD_COUNT(:lt) > 1 THEN\n    SIGNAL SQL_ERROR_CODE 10001;\n  END IF;\n  lv_id = :lt.id[1];',
  ]) {
    const found = summary(positional(`  ${body}`), 'hdbprocedure');
    assert.ok(!found.some((s) => s.startsWith('HANA-LINT-009')), `${body}: ${found.join()}`);
  }
});

test('HANA-LINT-009: no finding for a table variable that has its own order or another write', () => {
  const read = '  lv_id = :lt.id[1];';
  const silent: Array<[string, string]> = [
    ['own ORDER BY', positional(read, '  lt = SELECT id, ts FROM :ls ORDER BY ts DESC;')],
    ['no ordered source', positional(read, '  lt = SELECT id, ts FROM orders;')],
    ['second assignment', positional(read, '  lt = SELECT id, ts FROM :ls;\n  IF lv_id = 1 THEN\n    lt = SELECT id, ts FROM orders;\n  END IF;')],
    ['cell write', positional(`  lt.id[1] = 7;\n${read}`)],
    ['INSERT operator', positional(`  :lt.INSERT((7, NULL), 1);\n${read}`)],
    ['DELETE operator', positional(`${read}\n  :lt.DELETE(1);`)],
    ['DML statement', positional(`  DELETE FROM :lt WHERE id = 5;\n${read}`)],
    ['CALL output', positional(`  CALL fill_rows(lt);\n${read}`)],
    ['initial value', positional(read, '  DECLARE lt TABLE (id INTEGER, ts DATE) = SELECT id, ts FROM orders;\n  lt = SELECT id, ts FROM :ls;')],
    ['read before the assignment', positional('', `${read}\n  lt = SELECT id, ts FROM :ls;`)],
    ['one row: aggregate', positional('  lv_id = :lt.n[1];', '  lt = SELECT COUNT(*) AS n FROM :ls;')],
    ['sorted variable', positional(read, '  DECLARE lt TABLE (id INTEGER, ts DATE) SEARCH KEY (id);\n  lt = SELECT id, ts FROM :ls;')],
    ['sorted variable of a type', positional(read, '  DECLARE lt tt_rows SEARCH KEY (id);\n  lt = SELECT id, ts FROM :ls;')],
    ['type that is not known', positional(read, '  DECLARE lt tt_rows;\n  lt = SELECT id, ts FROM :ls;')],
    ['another variable of an inner block', positional('  BEGIN\n    DECLARE lt TABLE (id INTEGER);\n    lv_id = :lt.id[1];\n  END;')],
  ];
  for (const [name, text] of silent) {
    const found = summary(text, 'hdbprocedure');
    assert.ok(!found.some((s) => s.startsWith('HANA-LINT-009')), `${name}: ${found.join()}`);
  }
});

test('HANA-LINT-009: positional reads of declared variables, outputs, joins, groups and limited queries', () => {
  const read = '  lv_id = :lt.id[1];';
  const declared = positional(read, '  DECLARE lt TABLE (id INTEGER, ts DATE);\n  lt = SELECT id, ts FROM :ls;');
  assert.deepEqual(summary(declared, 'hdbprocedure'), ['HANA-LINT-009@:lt.id[1]']);
  const output = positional('  lv_id = :et_rows.id[1];', '  et_rows = SELECT id FROM :ls;');
  assert.deepEqual(summary(output, 'hdbprocedure'), ['HANA-LINT-009@:et_rows.id[1]']);
  // Reported without a fix: which order to add is not certain.
  for (const fill of [
    'lt = SELECT o.id FROM :ls AS o JOIN c ON c.id = o.id;',
    'lt = SELECT id FROM :ls UNION ALL SELECT id FROM orders;',
    'lt = SELECT DISTINCT id FROM :ls;',
    'lt = SELECT id, COUNT(*) AS n FROM :ls GROUP BY id;',
  ]) {
    assert.deepEqual(rowOrder(positional(read, `  ${fill}`), 'hdbprocedure').map((d) => [d.ruleId, d.fixes.length]), [['HANA-LINT-009', 0]], fill);
  }
  // TOP is the cause, and its fix also orders `lt`.
  const limited = positional(read, '  lt = SELECT TOP 3 id FROM :ls;');
  assert.deepEqual(summary(limited, 'hdbprocedure'), ['HANA-LINT-009@TOP']);
  const fixed = applyTextEdits(limited, rowOrder(limited, 'hdbprocedure')[0].fixes[0].edits);
  assert.deepEqual(summary(fixed, 'hdbprocedure').filter((s) => s.startsWith('HANA-LINT-009')), []);
  // An anonymous block, and a table function.
  const block = 'DO BEGIN\n  DECLARE n INTEGER;\n  ls = SELECT id FROM orders ORDER BY id;\n  lt = SELECT id FROM :ls;\n  n = :lt.id[1];\nEND;';
  assert.deepEqual(summary(block), ['HANA-LINT-009@:lt.id[1]']);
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
