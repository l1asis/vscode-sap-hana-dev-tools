import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { REPO_ROOT } from './helpers/conformance';
import { applyTextEdits } from '../src/analyzer/types';

test('HANA-PERF-001 / 002: CE_* operators, mixed SQL, Cloud escalation, and SQL QuickFix', () => {
  const ceProc = `CREATE PROCEDURE "CE_REPORT" (OUT et_res TABLE(ID INT, TOTAL DECIMAL(10, 2)))
  LANGUAGE SQLSCRIPT SQL SECURITY INVOKER READS SQL DATA AS
BEGIN
  lt_active = CE_COLUMN_TABLE("USERS", ["ID", "NAME", "STATUS"]);
  lt_proj = CE_PROJECTION(:lt_active, ["ID", CE_CALC('"PRICE" * "QTY"', DECIMAL(10, 2)) AS "TOTAL"], '"STATUS" = ''A''');
  lt_joined = CE_LEFT_OUTER_JOIN(:lt_proj, :lt_active, ["ID"], ["ID", "NAME", "TOTAL"]);
  lt_union = CE_UNION_ALL(:lt_joined, :lt_joined);
  et_res = SELECT "ID", "TOTAL" FROM :lt_union;
END;`;

  const diags = analyzeDocument({ text: ceProc, languageId: 'hdbprocedure' });
  const perf001 = diags.filter((d) => d.ruleId === 'HANA-PERF-001');
  const perf002 = diags.find((d) => d.ruleId === 'HANA-PERF-002');
  assert.equal(perf001.length, 4);
  assert.ok(perf001.every((d) => d.severity === 'warning'));
  assert.ok(perf002, 'Expected HANA-PERF-002 when mixing CE_* with plain SELECT');

  // Target platform = cloud upgrades HANA-PERF-001 to error
  const cloudDiags = analyzeDocument({
    text: ceProc,
    languageId: 'hdbprocedure',
    options: { targetPlatforms: ['cloud'] },
  });
  assert.ok(cloudDiags.some((d) => d.ruleId === 'HANA-PERF-001' && d.severity === 'error'));

  // Batch QuickFix converts all 4 supported CE_* statements into clean SQL
  const batchFix = perf002.fixes[0];
  assert.ok(batchFix);
  const convertedSql = applyTextEdits(ceProc, batchFix.edits);
  assert.match(convertedSql, /lt_active = SELECT "ID", "NAME", "STATUS" FROM "USERS";/);
  assert.match(
    convertedSql,
    /lt_proj = SELECT "ID", "PRICE" \* "QTY" AS "TOTAL" FROM :lt_active WHERE "STATUS" = 'A';/
  );
  assert.match(
    convertedSql,
    /lt_joined = SELECT "ID", "NAME", "TOTAL" FROM :lt_proj AS L LEFT OUTER JOIN :lt_active AS R ON L\."ID" = R\."ID";/
  );
  assert.match(convertedSql, /lt_union = SELECT \* FROM :lt_joined UNION ALL SELECT \* FROM :lt_joined;/);
  assert.equal(
    analyzeDocument({ text: convertedSql, languageId: 'hdbprocedure' }).some((d) => d.ruleId === 'HANA-PERF-001'),
    false
  );
});

test('HANA-PERF-003 .. 007: cursor loops, SELECT *, DML in loop, DDL/HINT, CARDINALITY/TRACE', () => {
  const perfProc = `CREATE PROCEDURE "PERF_PROBLEMS" ()
  LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS
BEGIN
  DECLARE CURSOR c_ord FOR SELECT * FROM "ORDERS";
  FOR r AS c_ord DO
    UPDATE "ORDERS" SET STATUS = 'DONE' WHERE ID = r.ID;
  END FOR;
  DROP TABLE "TEMP_STAGE";
  lv_cnt = CARDINALITY(:lt_items);
  lt_dbg = TRACE(:lt_items);
  lt_filtered = SELECT "ID" FROM "ORDERS" WITH HINT(NO_INLINE);
END;`;

  const diags = analyzeDocument({ text: perfProc, languageId: 'hdbprocedure' });
  const ids = new Set(diags.map((d) => d.ruleId));
  for (const expected of ['HANA-PERF-003', 'HANA-PERF-004', 'HANA-PERF-005', 'HANA-PERF-006', 'HANA-PERF-007']) {
    assert.ok(ids.has(expected), `Expected ${expected}`);
  }

  // CARDINALITY -> RECORD_COUNT QuickFix
  const cardDiag = diags.find((d) => d.ruleId === 'HANA-PERF-007' && d.fixes[0]?.title.includes('RECORD_COUNT'));
  assert.ok(cardDiag);
  assert.match(applyTextEdits(perfProc, cardDiag.fixes[0].edits), /lv_cnt = RECORD_COUNT\(:lt_items\);/);

  // TRACE -> SELECT * FROM :lt_items QuickFix
  const traceDiag = diags.find((d) => d.ruleId === 'HANA-PERF-007' && d.fixes[0]?.title.includes('TRACE'));
  assert.ok(traceDiag);
  assert.match(applyTextEdits(perfProc, traceDiag.fixes[0].edits), /lt_dbg = SELECT \* FROM :lt_items;/);

  // Negative check: EXISTS (SELECT * ...) should NOT trigger HANA-PERF-004
  const cleanExists = `CREATE PROCEDURE "CLEAN_EXISTS" ()
  LANGUAGE SQLSCRIPT SQL SECURITY INVOKER READS SQL DATA AS
BEGIN
  SELECT "ID" FROM "ORDERS" o WHERE EXISTS (SELECT * FROM "ITEMS" i WHERE i."OID" = o."ID");
END;`;
  assert.equal(
    analyzeDocument({ text: cleanExists, languageId: 'hdbprocedure' }).some((d) => d.ruleId === 'HANA-PERF-004'),
    false
  );
});

test('HANA-LINT-001 / 002: swallowed EXIT HANDLER QuickFix and unreliable ::ROWCOUNT', () => {
  const badHandlerProc = `CREATE PROCEDURE "SWALLOW_ERR" ()
  LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS
BEGIN
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    INSERT INTO "ERR_LOG" VALUES (::SQL_ERROR_CODE, ::SQL_ERROR_MESSAGE);
  END;
  SELECT "ID" FROM "ORDERS";
  lv_rc = ::ROWCOUNT;
END;`;

  const diags = analyzeDocument({ text: badHandlerProc, languageId: 'hdbprocedure' });
  const lint001 = diags.find((d) => d.ruleId === 'HANA-LINT-001');
  const lint002 = diags.find((d) => d.ruleId === 'HANA-LINT-002');
  assert.ok(lint001);
  assert.ok(lint002);

  const fixedHandler = applyTextEdits(badHandlerProc, lint001.fixes[0].edits);
  assert.match(fixedHandler, /RESIGNAL;/);
  assert.equal(
    analyzeDocument({ text: fixedHandler, languageId: 'hdbprocedure' }).some((d) => d.ruleId === 'HANA-LINT-001'),
    false
  );
});

test('Suppressions: @AnalyzerSuppress and hanasql-analyze-disable honor comment pragmas', () => {
  const suppressedProc = `CREATE PROCEDURE "SUPPRESSED" ()
  LANGUAGE SQLSCRIPT SQL SECURITY INVOKER READS SQL DATA AS
BEGIN
  -- @AnalyzerSuppress('SAP.USE_OF_CE_FUNCTIONS.PERFORMANCE')
  lt_a = CE_COLUMN_TABLE("USERS", ["ID"]);
  -- hanasql-analyze-disable HANA-PERF-004
  SELECT * FROM :lt_a;
  SELECT * FROM "UNSUPPRESSED_TABLE";
END;`;

  const diags = analyzeDocument({ text: suppressedProc, languageId: 'hdbprocedure' });
  assert.equal(diags.some((d) => d.ruleId === 'HANA-PERF-001'), false);
  // First SELECT * suppressed, second SELECT * NOT suppressed
  const perf004 = diags.filter((d) => d.ruleId === 'HANA-PERF-004');
  assert.equal(perf004.length, 1);
  assert.ok(perf004[0].start > suppressedProc.indexOf('UNSUPPRESSED_TABLE') - 30);
});

// ---------------------------------------------------------------------------
// Performance Guide rules (performance-rules.md §3, §4)
// ---------------------------------------------------------------------------

const only = (text: string, ruleId: string, languageId = 'sql') =>
  analyzeDocument({ text, languageId }).filter((d) => d.ruleId === ruleId);
const proc = (body: string, header = 'PROCEDURE "app::P" (IN it TABLE (id INT), OUT ot TABLE (id INT))'): string =>
  `${header}\nLANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS\nBEGIN\n${body}\nEND`;

test('HANA-PERF-008: NOT IN with a subquery, not NOT IN with a value list', () => {
  assert.equal(only('SELECT a FROM t WHERE t.k NOT IN (SELECT s.k FROM s);', 'HANA-PERF-008').length, 1);
  assert.equal(only('SELECT a FROM t WHERE t.k NOT IN ((SELECT s.k FROM s));', 'HANA-PERF-008').length, 1);
  assert.equal(only('SELECT a FROM t WHERE t.k NOT IN (1, 2, 3);', 'HANA-PERF-008').length, 0);
  assert.equal(only('SELECT a FROM t WHERE t.k IN (SELECT s.k FROM s);', 'HANA-PERF-008').length, 0);
});

test('HANA-PERF-009: EXISTS / IN subquery next to OR, not inside an AND chain', () => {
  assert.equal(only('SELECT a FROM t WHERE EXISTS (SELECT 1 FROM s WHERE s.k = t.k) OR t.f = 1;', 'HANA-PERF-009').length, 1);
  assert.equal(only('SELECT a FROM t WHERE t.f = 1 OR NOT EXISTS (SELECT 1 FROM s WHERE s.k = t.k);', 'HANA-PERF-009').length, 1);
  assert.equal(only('SELECT a FROM t WHERE t.f = 1 OR t.k IN (SELECT s.k FROM s);', 'HANA-PERF-009').length, 1);
  assert.equal(only('SELECT a FROM t WHERE t.f = 1 OR (t.k, t.j) IN (SELECT s.k, s.j FROM s);', 'HANA-PERF-009').length, 1);
  // OR inside the subquery, or with a value list, is not a disjunctive subquery predicate
  assert.equal(
    only('SELECT a FROM t WHERE t.f = 1 AND EXISTS (SELECT 1 FROM s WHERE s.k = t.k AND (s.a = 1 OR s.b = 2));', 'HANA-PERF-009').length,
    0
  );
  assert.equal(only('SELECT a FROM t WHERE t.f = 1 OR t.k IN (1, 2);', 'HANA-PERF-009').length, 0);
});

test('HANA-PERF-010: UNION gets a non-preferred UNION ALL QuickFix; UNION ALL / DISTINCT are fine', () => {
  const sql = 'SELECT a FROM t UNION SELECT a FROM s;';
  const [d] = only(sql, 'HANA-PERF-010');
  assert.ok(d);
  assert.notEqual(d.fixes[0].isPreferred, true);
  const fixed = applyTextEdits(sql, d.fixes[0].edits);
  assert.equal(fixed, 'SELECT a FROM t UNION ALL SELECT a FROM s;');
  assert.equal(only(fixed, 'HANA-PERF-010').length, 0);
  assert.equal(only('SELECT a FROM t UNION DISTINCT SELECT a FROM s;', 'HANA-PERF-010').length, 0);
});

test('HANA-PERF-011: non-equijoin or OR between join predicates of an outer join', () => {
  assert.equal(only('SELECT * FROM r LEFT OUTER JOIN e ON e.w >= r.lo AND e.w < r.hi;', 'HANA-PERF-011').length, 2);
  assert.equal(only('SELECT * FROM r RIGHT JOIN e ON e.d BETWEEN r.lo AND r.hi;', 'HANA-PERF-011').length, 1);
  assert.equal(only('SELECT * FROM r FULL OUTER JOIN e ON e.k = r.k OR e.k2 = r.k2;', 'HANA-PERF-011').length, 1);
  // inner joins, filter predicates and OR between filters are not reported
  assert.equal(only('SELECT * FROM r JOIN e ON e.w >= r.lo;', 'HANA-PERF-011').length, 0);
  assert.equal(
    only("SELECT * FROM r LEFT JOIN e ON e.k = r.k AND e.qty > 0 AND (e.t = 'X' OR e.t = 'Y');", 'HANA-PERF-011').length,
    0
  );
});

test('HANA-PERF-011 / 012: a subquery is no part of the comparison around it', () => {
  const rules = (sql: string): string[] =>
    analyzeDocument({ text: sql, languageId: 'hanasql' })
      .filter((d) => d.ruleId === 'HANA-PERF-011' || d.ruleId === 'HANA-PERF-012')
      .map((d) => `${d.ruleId}: ${sql.slice(d.start, d.end)}`);
  for (const query of [
    'SELECT id FROM t WHERE id IN (SELECT MAX(p.id) FROM p JOIN q ON p.a = q.a)',
    'SELECT id FROM t WHERE id NOT IN (SELECT p.id FROM p JOIN q ON p.a = q.a WHERE p.b - 1 = 2)',
    'SELECT id FROM t WHERE (id, a) IN ((SELECT p.id, p.a + q.a FROM p JOIN q ON p.a = q.a))',
    'SELECT t.id FROM t WHERE t.id > (SELECT AVG(p.id) FROM p WHERE p.a = t.a)',
    'SELECT t.id FROM t WHERE COALESCE((SELECT MAX(p.id) FROM p WHERE p.a = t.a), t.b) = 1',
    'SELECT t.a FROM t GROUP BY t.a HAVING SUM(t.b) > (SELECT AVG(p.b) FROM p JOIN q ON p.a = q.a)',
    'SELECT t.id FROM t JOIN u ON t.id = (SELECT MAX(p.id) FROM p WHERE p.a = u.a)',
    'SELECT t.id FROM t LEFT JOIN u ON t.id = u.id AND t.x > (SELECT MAX(p.a) FROM p)',
    "SELECT id FROM t WHERE id IN (SELECT p.id FROM p LEFT OUTER MANY TO ONE CASE JOIN WHEN p.k = 'A' THEN RETURN (c) FROM d ON p.a = d.a END x)",
  ]) {
    assert.deepEqual(rules(`${query};`), [], query);
    assert.deepEqual(rules(`DO BEGIN lt = ${query}; END;`), [], query);
  }
  // what stands outside the subquery counts, and so do the conditions inside it
  assert.deepEqual(rules('SELECT a.x FROM a, b WHERE a.x - b.y = (SELECT MAX(p.a) FROM p);'), ['HANA-PERF-012: a.x - b.y = (SELECT MAX(p.a) FROM p)']);
  assert.deepEqual(rules('SELECT id FROM t WHERE id IN (SELECT p.id FROM p JOIN q ON p.a + 1 = q.a);'), ['HANA-PERF-012: p.a + 1 = q.a']);
  assert.deepEqual(rules('SELECT t.id FROM t LEFT JOIN u ON t.id = u.id OR t.x IN (SELECT p.a FROM p);'), ['HANA-PERF-011: t.id = u.id']);
  assert.deepEqual(rules('SELECT id FROM t WHERE id IN (SELECT p.id FROM p LEFT JOIN q ON p.a > q.a);'), ['HANA-PERF-011: p.a > q.a']);
  assert.deepEqual(rules('SELECT t.id FROM t JOIN u ON t.a + (SELECT MAX(p.a) FROM p) = u.a;'), ['HANA-PERF-012: t.a + (SELECT MAX(p.a) FROM p) = u.a']);
});

test('HANA-PERF-011 / 012 / 013: the cardinality of the next join ends an ON condition', () => {
  for (const cardinality of ['', 'MANY TO ONE ', 'EXACT ONE TO MANY ', 'ONE TO EXACT ONE ']) {
    const found = (condition: string): string[] => {
      const sql = `SELECT t.a FROM t LEFT JOIN u ON t.x = u.x AND ${condition} ${cardinality}JOIN v ON v.a = t.a;`;
      return analyzeDocument({ text: sql, languageId: 'hanasql' }).map((d) => `${d.ruleId}: ${sql.slice(d.start, d.end)}`);
    };
    assert.deepEqual(found('u.q > 5'), [], cardinality);
    assert.deepEqual(found('ABS(u.q) = 5'), [], cardinality);
    assert.deepEqual(found('u.q > t.q'), ['HANA-PERF-011: u.q > t.q'], cardinality);
    assert.deepEqual(found("TO_DATE(u.q) = '2026-01-01'"), ['HANA-PERF-013: TO_DATE(u.q)'], cardinality);
  }
});

test('HANA-PERF-012: calculated join predicate and multi-table filter expression', () => {
  assert.equal(only('SELECT * FROM s JOIN c ON ADD_DAYS(s.d, 1) = c.d;', 'HANA-PERF-012').length, 1);
  assert.equal(only('SELECT * FROM s JOIN c ON s.amt + ? = c.target;', 'HANA-PERF-012').length, 1);
  assert.equal(only('SELECT * FROM a, b WHERE a.x - b.y = 1;', 'HANA-PERF-012').length, 1);
  // plain columns, a calculation over one table, and unqualified columns are fine
  assert.equal(only('SELECT * FROM s JOIN c ON s.k = c.k WHERE c.d > ADD_DAYS(CURRENT_DATE, -2);', 'HANA-PERF-012').length, 0);
  assert.equal(only('SELECT * FROM a, b WHERE a.x = b.y + 1;', 'HANA-PERF-012').length, 0);
  assert.equal(only('SELECT * FROM a, b WHERE x - y = 1;', 'HANA-PERF-012').length, 0);
});

test('HANA-PERF-013: conversion of a column compared with a value, not of a value', () => {
  const sql = "SELECT * FROM t WHERE TO_VARCHAR(d, 'YYYY') = '2026' AND ? < CAST(t.n AS INT) AND x LIKE TO_NVARCHAR(:p);";
  const diags = only(sql, 'HANA-PERF-013');
  assert.deepEqual(diags.map((d) => sql.slice(d.start, d.end)), ["TO_VARCHAR(d, 'YYYY')", 'CAST(t.n AS INT)']);
  // a column on both sides is a join predicate, not a value comparison
  assert.equal(only('SELECT * FROM a JOIN b ON TO_DATE(a.d) = b.d;', 'HANA-PERF-013').length, 0);
});

test('HANA-PERF-023: FROM items that no WHERE condition relates (comma form)', () => {
  const spans = (sql: string, languageId = 'sql'): string[] =>
    only(sql, 'HANA-PERF-023', languageId).map((d) => sql.slice(d.start, d.end));
  const sql = "SELECT p.parcel_no, d.depot_name FROM parcels p, depots d WHERE p.weight_kg > 20;";
  const [d] = only(sql, 'HANA-PERF-023');
  assert.equal(d?.severity, 'information');
  assert.equal(d?.category, 'performance');
  assert.equal(sql.slice(d.start, d.end), 'depots d');
  assert.match(d.message, /^'d' is not related to the other FROM items by any WHERE condition/);
  assert.match(d.message, /write CROSS JOIN if the cross product is intended/);

  assert.deepEqual(spans('SELECT * FROM fleet.trucks, fleet.drivers;'), ['fleet.drivers']);
  // one finding per unrelated group, at its first source
  assert.deepEqual(spans('SELECT * FROM a, b, c WHERE a.k = b.k;'), ['c']);
  assert.deepEqual(spans('SELECT * FROM a, b, c, d WHERE a.k = b.k AND c.k = d.k;'), ['c']);
  assert.deepEqual(spans('SELECT * FROM :la, :lb, :lc;'), [':lb', ':lc']);
  // every query level and every operand of a set operation is checked on its own
  assert.deepEqual(spans('SELECT t.n FROM t WHERE t.k IN (SELECT a.k FROM a, b WHERE a.f = 1);'), ['b']);
  assert.deepEqual(spans('SELECT a.n FROM a, b WHERE a.k = b.k UNION ALL SELECT c.n FROM c, d WHERE c.f = 1;'), ['d']);
  // a derived table that groups is not a one-row source
  assert.deepEqual(spans('SELECT * FROM a, (SELECT k, SUM(x) AS s FROM t GROUP BY k) z;'), ['(SELECT k, SUM(x) AS s FROM t GROUP BY k) z']);
  // inside a procedure body
  assert.deepEqual(spans(proc('  ot = SELECT i.id FROM :it i, "app::ROUTES" r WHERE i.id > 0;'), 'hdbprocedure'), ['"app::ROUTES" r']);
  // the words of an operator are no unqualified columns
  for (const condition of ['a.x = 1 OR a.x = 2', 'NOT a.x = 1', 'a.x BETWEEN 1 AND 2', 'a.x IS NOT NULL', 'a.x LIKE :p ESCAPE :e', 'CASE WHEN a.x = 1 THEN 1 ELSE 0 END = 1']) {
    assert.deepEqual(spans(`SELECT * FROM a, b WHERE ${condition};`), ['b'], condition);
  }
});

test('HANA-PERF-023: join condition that does not relate the joined sides (join form)', () => {
  const spans = (sql: string): string[] => only(sql, 'HANA-PERF-023').map((d) => sql.slice(d.start, d.end));
  const [d] = only('SELECT * FROM parcels p INNER JOIN routes r ON 1 = 1;', 'HANA-PERF-023');
  assert.match(d?.message ?? '', /^Join condition does not relate the joined sides/);
  assert.deepEqual(spans('SELECT * FROM parcels p INNER JOIN routes r ON 1 = 1;'), ['ON 1 = 1']);
  assert.deepEqual(spans("SELECT * FROM parcels p JOIN routes r ON p.state = 'NEW';"), ["ON p.state = 'NEW'"]);
  assert.deepEqual(spans("SELECT * FROM parcels p LEFT OUTER JOIN settings s ON s.name = 'X' WHERE p.n > 1;"), ["ON s.name = 'X'"]);
  assert.deepEqual(spans('SELECT * FROM a JOIN b ON a.k = b.k JOIN c ON TRUE;'), ['ON TRUE']);
  // the unrelated group starts at the source joined by the condition
  assert.deepEqual(spans('SELECT * FROM a JOIN b ON a.f = 5 JOIN c ON c.k = b.k;'), ['ON a.f = 5']);
});

test('HANA-PERF-023: a join that is being typed at the end of the text', () => {
  const joins = [
    'JOIN', 'INNER JOIN', 'LEFT JOIN', 'LEFT OUTER JOIN', 'RIGHT OUTER JOIN', 'FULL OUTER JOIN', 'CROSS JOIN', 'NATURAL JOIN',
    'MANY TO ONE JOIN', 'LEFT OUTER MANY TO EXACT ONE JOIN', 'LEFT OUTER CASE JOIN',
  ];
  for (const from of ['a', 'a, b', 'a JOIN b ON a.x = b.x', 'a CROSS JOIN b']) {
    for (const join of joins) {
      const words = join.split(' ');
      for (let n = 1; n <= words.length; n++) {
        // the statement before it keeps its finding, and the other rules read both
        const sql = `SELECT * FROM c, d;\nSELECT * FROM ${from} ${words.slice(0, n).join(' ')}`;
        const found = analyzeDocument({ text: sql, languageId: 'sql' });
        assert.deepEqual(found.filter((d) => d.ruleId === 'HANA-PERF-023').map((d) => sql.slice(d.start, d.end)), ['d'], sql);
        assert.equal(found.filter((d) => d.ruleId === 'HANA-PERF-004').length, 2, sql);
        if (/^(INNER|LEFT|RIGHT|FULL|OUTER|CROSS)$/.test(words[n - 1])) {
          assert.deepEqual(found.filter((d) => d.category === 'syntax').map((d) => d.message), [`Incomplete join: missing 'JOIN' after '${words[n - 1]}'.`], sql);
        }
      }
    }
  }
});

test('HANA-PERF-023: not reported for related, one-row or doubtful sources', () => {
  const none = (sql: string, languageId = 'sql'): void =>
    assert.deepEqual(only(sql, 'HANA-PERF-023', languageId).map((d) => d.message), [], sql);
  // related: directly, through a third table, through a nested subquery, an OR, BETWEEN or a CASE
  none('SELECT * FROM a, b WHERE a.k = b.k;');
  none('SELECT * FROM parcels p, routes r, stops s WHERE p.route_id = r.route_id AND s.route_id = r.route_id;');
  none('SELECT * FROM a, b WHERE EXISTS (SELECT 1 FROM c WHERE c.x = a.x AND c.y = b.y);');
  none('SELECT * FROM a, b WHERE (a.x = b.x OR a.y = b.y) AND a.z = 1;');
  none('SELECT * FROM a, b WHERE a.d BETWEEN b.lo AND b.hi;');
  none('SELECT * FROM a, b WHERE CASE WHEN a.x = 1 AND b.y = 2 THEN 1 ELSE 0 END = 1;');
  none('SELECT * FROM s.a, s.b WHERE a.k = s.b.k;');
  none('DO BEGIN\n  t1 = SELECT 1 AS i FROM DUMMY;\n  t2 = SELECT 1 AS i FROM DUMMY;\n  t3 = SELECT 1 AS j FROM :t1, :t2 WHERE :t1.i = :t2.i;\nEND;');
  // joins: related sides, conditions in WHERE or in a later ON, USING, NATURAL, a ONE cardinality
  none('SELECT * FROM a JOIN b ON a.k = b.k JOIN c ON c.j = b.j;');
  none('SELECT * FROM a JOIN b ON 1 = 1 WHERE a.k = b.k;');
  none('SELECT * FROM a, b JOIN c ON c.x = a.x AND c.y = b.y;');
  none('SELECT * FROM a JOIN b USING (k);');
  none('SELECT * FROM a NATURAL JOIN b;');
  none("SELECT * FROM a LEFT OUTER MANY TO ONE JOIN b ON b.k = 'X';");
  // written on purpose
  none('SELECT * FROM parcels p CROSS JOIN calendar_weeks w;');
  none('SELECT * FROM a CROSS JOIN b, c CROSS JOIN d WHERE a.k = c.k;');
  // one-row and function sources
  none('SELECT * FROM a, DUMMY;');
  none('SELECT * FROM a JOIN SYS.DUMMY ON 1 = 1;');
  none('SELECT * FROM parcels p, (SELECT SUM(weight_kg) AS total FROM parcels) t;');
  none('SELECT * FROM a, (SELECT x FROM t ORDER BY x LIMIT 1) z;');
  none('SELECT * FROM a, (SELECT TOP 1 x FROM t ORDER BY x) z;');
  none("SELECT * FROM a, (SELECT 'X' AS flag FROM DUMMY) z;");
  none('SELECT * FROM a, my_function(1) f;');
  none('SELECT * FROM a, UNNEST(:arr) AS u (v);');
  // correlated and lateral derived tables
  none('SELECT * FROM a, (SELECT * FROM b WHERE b.k = a.k) z;');
  none('SELECT * FROM a, LATERAL (SELECT * FROM b WHERE b.k = a.k) z;');
  // unqualified columns may belong to any source
  none('SELECT * FROM ta, tb WHERE a1 - b1 = 1;');
  none('SELECT * FROM a, b WHERE a.k = k2;');
  none('SELECT * FROM a JOIN b ON k = 1;');
  // forms the rule does not read
  none('SELECT * FROM a JOIN b JOIN c ON c.k = b.k ON 1 = 1;');
  none('SELECT * FROM (a JOIN b ON 1 = 1);');
  none("SELECT * FROM a FOR SYSTEM_TIME AS OF '2026-01-01' x, b;");
  // text that ends inside a source
  none('SELECT * FROM a, b, (SELECT x FROM t');
  none('SELECT * FROM a, b, f(1');
  // a single source, and the rule's setting
  none('SELECT * FROM a WHERE a.k = 1;');
  assert.equal(
    analyzeDocument({ text: 'SELECT * FROM a, b;', languageId: 'sql', options: { performance: false } }).some((d) => d.ruleId === 'HANA-PERF-023'),
    false
  );
});

test('HANA-PERF-014: CREATE TABLE without COLUMN / ROW, with an insert-COLUMN QuickFix', () => {
  const sql = 'CREATE TABLE t (a INT);';
  const [d] = only(sql, 'HANA-PERF-014');
  assert.equal(d?.fixes[0].isPreferred, true);
  assert.equal(applyTextEdits(sql, d.fixes[0].edits), 'CREATE COLUMN TABLE t (a INT);');
  for (const ok of ['CREATE COLUMN TABLE t (a INT);', 'CREATE ROW TABLE t (a INT);', 'CREATE LOCAL TEMPORARY TABLE #t (a INT);']) {
    assert.equal(only(ok, 'HANA-PERF-014').length, 0, ok);
  }
});

test('HANA-PERF-015: UNION accumulation in a loop, with INSERT QuickFix only for UNION ALL of SELECT *', () => {
  const text = proc('  DECLARE i INT;\n  FOR i IN 1 .. 3 DO\n    CALL q(:i, lt_part);\n    ot = SELECT * FROM :ot UNION ALL SELECT * FROM :lt_part;\n  END FOR;');
  const [d] = only(text, 'HANA-PERF-015', 'hdbprocedure');
  assert.equal(d?.severity, 'warning');
  const fixed = applyTextEdits(text, d.fixes[0].edits);
  assert.match(fixed, /\n {4}:ot\.INSERT\(:lt_part\);\n/);
  assert.equal(only(fixed, 'HANA-PERF-015', 'hdbprocedure').length, 0);

  const distinct = proc('  DECLARE i INT;\n  FOR i IN 1 .. 3 DO\n    ot = SELECT id FROM :ot UNION SELECT id FROM :it;\n  END FOR;');
  const diags = analyzeDocument({ text: distinct, languageId: 'hdbprocedure' });
  assert.deepEqual(diags.find((x) => x.ruleId === 'HANA-PERF-015')?.fixes, []);
  assert.equal(diags.some((x) => x.ruleId === 'HANA-PERF-010'), false, 'not reported again as HANA-PERF-010');
  // outside a loop, or without reading itself, it is not accumulation
  assert.equal(only(proc('  ot = SELECT * FROM :ot UNION ALL SELECT * FROM :it;'), 'HANA-PERF-015', 'hdbprocedure').length, 0);
  assert.equal(
    only(proc('  DECLARE i INT;\n  FOR i IN 1 .. 3 DO\n    ot = SELECT * FROM :it UNION ALL SELECT * FROM :it;\n  END FOR;'), 'HANA-PERF-015', 'hdbprocedure').length,
    0
  );
});

test('HANA-PERF-007 / 016: ARRAY_AGG copies of table variable columns; CARDINALITY of real arrays', () => {
  const text = proc('  DECLARE n INT;\n  DECLARE la INT ARRAY;\n  n = CARDINALITY(ARRAY_AGG(:it.id));\n  la = ARRAY_AGG(:it.id);\n  n = CARDINALITY(:la);\n  ot = SELECT :n AS id FROM DUMMY;');
  const diags = analyzeDocument({ text, languageId: 'hdbprocedure' });
  const card = diags.filter((d) => d.ruleId === 'HANA-PERF-007');
  assert.equal(card.length, 1, 'CARDINALITY(:la) of a declared ARRAY is not reported');
  assert.match(applyTextEdits(text, card[0].fixes[0].edits), /n = RECORD_COUNT\(:it\);/);
  const agg = diags.filter((d) => d.ruleId === 'HANA-PERF-016');
  assert.equal(agg.length, 1, 'ARRAY_AGG inside CARDINALITY is reported once, as HANA-PERF-007');
  assert.equal(text.slice(agg[0].start, agg[0].end), 'ARRAY_AGG(:it.id)');
  assert.equal(only(proc('  la = ARRAY_AGG(:lv_values);'), 'HANA-PERF-016', 'hdbprocedure').length, 0);
});

test('HANA-PERF-017: busy waiting on the clock, not a loop on data', () => {
  const busy = proc('  DECLARE t0 TIMESTAMP = CURRENT_TIMESTAMP;\n  WHILE SECONDS_BETWEEN(:t0, NOW()) < 10 DO\n  END WHILE;');
  assert.equal(only(busy, 'HANA-PERF-017', 'hdbprocedure')[0]?.severity, 'warning');
  const data = proc('  DECLARE i INT = 0;\n  WHILE :i < RECORD_COUNT(:it) DO\n    i = :i + 1;\n  END WHILE;');
  assert.equal(only(data, 'HANA-PERF-017', 'hdbprocedure').length, 0);
});

test('HANA-PERF-018: positional CALL arguments inside a body only', () => {
  assert.equal(only(proc('  CALL q(:it, ot);'), 'HANA-PERF-018', 'hdbprocedure')[0]?.severity, 'hint');
  assert.equal(only(proc('  CALL q(a => :it, b => ot);'), 'HANA-PERF-018', 'hdbprocedure').length, 0);
  assert.equal(only(proc('  CALL q(:it);'), 'HANA-PERF-018', 'hdbprocedure').length, 0);
  assert.equal(only('CALL q(1, ?);', 'HANA-PERF-018').length, 0, 'console CALL outside a body');
});

test('HANA-PERF-019: SELECT in a scalar UDF, not in a table UDF', () => {
  const scalar = 'FUNCTION f (a INT) RETURNS r INT LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS\nBEGIN\n  SELECT MAX(x) INTO r FROM t WHERE k = :a;\nEND';
  const [d] = only(scalar, 'HANA-PERF-019', 'hdbfunction');
  assert.equal(d?.sapCode, 'SAP.USE_OF_SELECT_IN_SCALAR_UDF.PERFORMANCE');
  const noSelect = 'FUNCTION f (a INT) RETURNS r INT LANGUAGE SQLSCRIPT AS\nBEGIN\n  r = :a + 1;\nEND';
  assert.equal(only(noSelect, 'HANA-PERF-019', 'hdbfunction').length, 0);
  for (const ret of ['TABLE (x INT)', '"app::TT_OUT"']) {
    const tudf = `FUNCTION g (a INT) RETURNS ${ret} LANGUAGE SQLSCRIPT AS\nBEGIN\n  RETURN SELECT x FROM t WHERE k = :a;\nEND`;
    assert.equal(only(tudf, 'HANA-PERF-019', 'hdbfunction').length, 0, ret);
  }
  // @AnalyzerSuppress with the SAP rule name silences it
  const suppressed = scalar.replace('BEGIN\n', "BEGIN\n  -- @AnalyzerSuppress('SAP.USE_OF_SELECT_IN_SCALAR_UDF.PERFORMANCE')\n");
  assert.equal(only(suppressed, 'HANA-PERF-019', 'hdbfunction').length, 0);
});

test('HANA-LINT-003: SELECT INTO that can raise no data found, and its exemptions', () => {
  const text = proc('  DECLARE n INT;\n  DECLARE s NVARCHAR(10);\n  SELECT id, id INTO n, s FROM :it WHERE id = 1;\n  ot = SELECT :n AS id FROM DUMMY;');
  const [d] = only(text, 'HANA-LINT-003', 'hdbprocedure');
  assert.ok(d);
  assert.notEqual(d.fixes[0].isPreferred, true);
  const fixed = applyTextEdits(text, d.fixes[0].edits);
  assert.match(fixed, /INTO n, s DEFAULT NULL, NULL FROM :it/);
  assert.equal(only(fixed, 'HANA-LINT-003', 'hdbprocedure').length, 0);

  const exempt = [
    '  DECLARE n INT;\n  SELECT COUNT(*) INTO n FROM :it;',
    '  DECLARE n INT;\n  SELECT MAX(id) AS m INTO n FROM :it;',
    '  DECLARE n INT;\n  SELECT 1 INTO n FROM DUMMY;',
    '  DECLARE n INT;\n  DECLARE EXIT HANDLER FOR SQL_ERROR_CODE 1299 n = NULL;\n  SELECT id INTO n FROM :it;',
    '  DECLARE n INT;\n  DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;\n  SELECT id INTO n FROM :it;',
    '  DECLARE n INT;\n  IF NOT IS_EMPTY(:it) THEN\n    SELECT id INTO n FROM :it;\n  END IF;',
  ];
  for (const body of exempt) assert.equal(only(proc(body), 'HANA-LINT-003', 'hdbprocedure').length, 0, body);
  // a query that calls an aggregate function without groups returns one row
  for (const item of ['IFNULL(MAX(id), 0) + 1', 'CASE WHEN COUNT(*) > 0 THEN 1 ELSE 0 END', 'TO_DECIMAL(SUM(id) / 100, 10, 2) AS s', '1 + SUM(id)', 'SUM(SUM(id)) OVER ()']) {
    assert.equal(only(proc(`  DECLARE n INT;\n  SELECT ${item} INTO n FROM :it WHERE id > 1;`), 'HANA-LINT-003', 'hdbprocedure').length, 0, item);
  }
  assert.equal(only(proc('  DECLARE n INT;\n  DECLARE CONTINUE HANDLER FOR SQLEXCEPTION n = 0;\n  SELECT id INTO n FROM :it;'), 'HANA-LINT-003', 'hdbprocedure').length, 0);
  // groups, a window function and a subquery with an aggregate function can return no row
  for (const query of [
    'SELECT MAX(id) INTO n FROM :it GROUP BY id',
    'SELECT MAX(id) INTO n FROM :it HAVING COUNT(*) > 1',
    'SELECT SUM(id) OVER (ORDER BY id) INTO n FROM :it',
    'SELECT (SELECT MAX(id) FROM t) INTO n FROM :it',
    'SELECT IFNULL(id, 0) INTO n FROM :it',
  ]) {
    assert.equal(only(proc(`  DECLARE n INT;\n  ${query};`), 'HANA-LINT-003', 'hdbprocedure').length, 1, query);
  }
});

test('HANA-LINT-001: an error that the handler hands to the caller is information', () => {
  const header = 'PROCEDURE "app::P" (IN iv INT, OUT ov_code INT, INOUT cv_text NVARCHAR(200), OUT ot TABLE (id INT))';
  const swallowed = (body: string): [string, boolean | undefined][] =>
    only(proc(`  DECLARE lv INT;\n  DECLARE EXIT HANDLER FOR SQLEXCEPTION ${body}\n  DELETE FROM t WHERE id = :iv;`, header), 'HANA-LINT-001', 'hdbprocedure').map((d) => [d.severity, d.fixes[0]?.isPreferred]);
  for (const body of [
    'ov_code = ::SQL_ERROR_CODE;',
    'BEGIN\n    ROLLBACK;\n    cv_text = ::SQL_ERROR_MESSAGE;\n  END;',
    'BEGIN SELECT ::SQL_ERROR_CODE, ::SQL_ERROR_MESSAGE INTO "OV_CODE", cv_text FROM DUMMY; END;',
    'SELECT ::SQL_ERROR_CODE, ::SQL_ERROR_MESSAGE FROM DUMMY;',
    'IF ::SQL_ERROR_CODE = 301 THEN ov_code = 1; ELSE lv = 2; END IF;',
    'CALL "app::fail"(::SQL_ERROR_CODE, ov_code);',
    'BEGIN INSERT INTO :ot VALUES (1); END;',
  ]) {
    assert.deepEqual(swallowed(body), [['information', false]], body);
  }
  for (const body of [
    'BEGIN END;',
    'lv = ::SQL_ERROR_CODE;',
    'BEGIN SELECT ::SQL_ERROR_CODE INTO lv FROM DUMMY; END;',
    'INSERT INTO log SELECT ov_code, :iv FROM DUMMY;',
    'CALL "app::log"(::SQL_ERROR_CODE, :iv);',
  ]) {
    assert.deepEqual(swallowed(body), [['warning', true]], body);
  }
  assert.deepEqual(swallowed('BEGIN ov_code = 1; RESIGNAL; END;'), []);
});

test('HANA-PERF-003: one finding for each loop over the rows of a cursor', () => {
  const cursor = '  DECLARE x INT;\n  DECLARE CURSOR c FOR SELECT id FROM :it;\n';
  const at = (body: string): string[] => {
    const text = proc(cursor + body);
    return only(text, 'HANA-PERF-003', 'hdbprocedure').map((d) => text.slice(d.start, d.end));
  };
  assert.deepEqual(at('  FOR r AS c DO\n    x = r.id;\n  END FOR;'), ['FOR r AS']);
  assert.deepEqual(at('  FOR r AS c(:x) DO\n    x = r.id;\n  END FOR;'), ['FOR r AS']);
  assert.deepEqual(at('  OPEN c;\n  FETCH c INTO x;\n  WHILE NOT c::NOTFOUND DO\n    IF x > 1 THEN\n      FETCH c INTO x;\n    ELSE\n      FETCH c INTO x;\n    END IF;\n  END WHILE;\n  CLOSE c;'), ['FETCH c INTO']);
  assert.deepEqual(at('  OPEN c;\n  LOOP\n    FETCH c INTO x;\n    BREAK;\n  END LOOP;\n  LOOP\n    FETCH c INTO x;\n    BREAK;\n  END LOOP;'), ['FETCH c INTO', 'FETCH c INTO'], 'two loops');
  // no loop over a cursor
  assert.deepEqual(at('  OPEN c;\n  FETCH c INTO x;\n  IF NOT c::NOTFOUND THEN\n    x = 1;\n  END IF;\n  CLOSE c;'), []);
  assert.deepEqual(at('  FOR x IN 1 .. 3 DO\n    ot = SELECT :x AS id FROM DUMMY;\n  END FOR;'), []);
});

test('HANA-PERF-004: a * over columns that the text lists', () => {
  const stars = (body: string): string[] => {
    const text = proc(body);
    return only(text, 'HANA-PERF-004', 'hdbprocedure').map((d) => text.slice(d.start, d.end));
  };
  for (const body of [
    '  ot = SELECT * FROM :it;',
    '  ot = SELECT * FROM :it AS a UNION ALL SELECT DISTINCT * FROM :ot;',
    '  ot = SELECT a.*, b.n FROM :it a JOIN t b ON b.id = a.id;',
    '  ot = SELECT * FROM (SELECT id FROM t) d;',
    '  ot = WITH q (id) AS (SELECT no FROM t), "R" AS (SELECT id FROM q) SELECT * FROM q JOIN r ON r.id = q.id;',
    '  ot = SELECT ROW_NUMBER() OVER () AS n, * FROM :it;',
  ]) {
    assert.deepEqual(stars(body), [], body);
  }
  assert.deepEqual(stars('  ot = SELECT * FROM (SELECT * FROM t) d;'), ['SELECT * FROM t) d;'.slice(0, 8)], 'only the inner *');
  assert.deepEqual(stars('  ot = SELECT * FROM :it a, t b;'), ['SELECT *']);
  assert.deepEqual(stars('  ot = SELECT a.*, b.* FROM :it a, t b;'), ['SELECT a.*, b.*']);
  assert.deepEqual(stars('  ot = SELECT * FROM "app::f"(:it);'), ['SELECT *']);
  assert.deepEqual(stars('  ot = WITH q AS (SELECT id FROM t) SELECT * FROM s.q;'), ['SELECT *'], 'a table of a schema');
});

test('HANA-PERF-007: COUNT(*) that RECORD_COUNT can replace', () => {
  const counts = (body: string): number => only(proc(`  DECLARE n INT;\n  ${body}`), 'HANA-PERF-007', 'hdbprocedure').length;
  for (const body of ['SELECT COUNT(*) INTO n FROM :it;', 'SELECT COUNT( * ) AS c INTO n FROM :it AS a;', 'ot = SELECT COUNT(*) AS id FROM :it;']) assert.equal(counts(body), 1, body);
  for (const body of [
    'SELECT COUNT(*) INTO n FROM :it WHERE id > 1;',
    'SELECT COUNT(*) INTO n FROM :it a JOIN t b ON b.id = a.id;',
    'SELECT COUNT(*) INTO n FROM :it, t;',
    'ot = SELECT id, COUNT(*) AS n FROM :it GROUP BY id;',
    'ot = SELECT COUNT(*) AS n FROM :it GROUP BY id;',
    'SELECT COUNT(DISTINCT id) INTO n FROM :it;',
    'ot = SELECT COUNT(*) OVER () AS id FROM :it;',
    'SELECT COUNT(*) INTO n FROM t;',
  ]) {
    assert.equal(counts(body), 0, body);
  }
});

test('HANA-PERF-015: only a branch that copies the table variable accumulates rows', () => {
  const inLoop = (statement: string) => only(proc(`  DECLARE i INT;\n  FOR i IN 1 .. 3 DO\n    ${statement}\n  END FOR;`), 'HANA-PERF-015', 'hdbprocedure');
  for (const statement of [
    'ot = SELECT id FROM t UNION ALL SELECT id FROM :ot;',
    'ot = SELECT o.id FROM :ot AS o UNION ALL SELECT id FROM t UNION ALL SELECT id FROM u;',
    'ot = (SELECT id FROM t) UNION ALL (SELECT id FROM :ot);',
  ]) {
    assert.match(inLoop(statement)[0]?.message ?? '', /MAP_MERGE\.$/, statement);
  }
  for (const statement of ['ot = SELECT id FROM :ot UNION SELECT id FROM t;', 'ot = SELECT DISTINCT id FROM :ot UNION ALL SELECT id FROM t;']) {
    assert.match(inLoop(statement)[0]?.message ?? '', /remove them once, after the loop\.$/, statement);
  }
  for (const statement of [
    'ot = SELECT id FROM :ot WHERE id < :i UNION ALL SELECT id FROM t;',
    'ot = SELECT id + 1 AS id FROM :ot UNION ALL SELECT id FROM t;',
    'ot = SELECT a.id FROM :ot a JOIN t b ON b.id = a.id UNION ALL SELECT id FROM t;',
    'ot = SELECT id FROM t WHERE id IN (SELECT id FROM :ot) UNION ALL SELECT id FROM u;',
    'ot = SELECT id FROM :ot UNION ALL SELECT id FROM t EXCEPT SELECT id FROM u;',
  ]) {
    assert.deepEqual(inLoop(statement), [], statement);
  }
});

test('HANA-PERF-019: one finding for each statement, and a SELECT that reads no table', () => {
  const found = (body: string): string[] =>
    only(`FUNCTION f (a INT) RETURNS r INT LANGUAGE SQLSCRIPT AS\nBEGIN\n${body}\nEND`, 'HANA-PERF-019', 'hdbfunction').map((d) => (/reads no table/.test(d.message) ? 'dummy' : 'table'));
  assert.deepEqual(found('  SELECT MAX(x) INTO r FROM (SELECT x FROM t UNION SELECT x FROM u) WHERE x IN (SELECT y FROM v);'), ['table']);
  assert.deepEqual(found('  SELECT MAX(x) INTO r FROM t;\n  IF EXISTS (SELECT 1 FROM u) THEN\n    r = 1;\n  END IF;'), ['table', 'table']);
  assert.deepEqual(found('  SELECT :a + 1 INTO r FROM DUMMY;'), ['dummy']);
  assert.deepEqual(found('  SELECT x + 1 INTO r FROM (SELECT :a AS x FROM SYS.DUMMY);'), ['dummy']);
  assert.deepEqual(found('  SELECT :a + (SELECT MAX(x) FROM t) INTO r FROM DUMMY;'), ['table']);
});

test('HANA-LINT-004 .. 007: quoted upper-case names, user-defined types, members of a library', () => {
  const at = (text: string): string[] =>
    analyzeDocument({ text, languageId: 'hdbprocedure' })
      .filter((d) => /^HANA-LINT-00[4-7]$/.test(d.ruleId))
      .map((d) => `${d.ruleId.slice(-3)} ${text.slice(d.start, d.end)}`);
  // an unquoted name is stored in upper case
  assert.deepEqual(at('PROCEDURE p (IN "SITE" INT, IN iv_day DATE, OUT "OV_N" INT) AS\nBEGIN\n  DECLARE total INT;\n  SELECT COUNT(*) INTO "TOTAL" FROM t WHERE site = :site AND day = :"IV_DAY";\n  ov_n = :total;\nEND'), []);
  assert.deepEqual(at('PROCEDURE p (IN "site" INT, OUT "ovN" INT) AS\nBEGIN\n  DECLARE total INT;\n  ovn = :site + :"total";\nEND'), ['005 total', '006 "site"', '007 "ovN"']);
  // a variable of a table type starts empty
  assert.deepEqual(at('PROCEDURE p (OUT ot "app::tt") AS\nBEGIN\n  DECLARE a "app::tt";\n  DECLARE b app.tt;\n  DECLARE n INT;\n  ot = SELECT * FROM :a UNION ALL SELECT * FROM :b WHERE id = :n;\nEND'), ['004 n']);
  for (const callee of ['app_lib:"read"', 'app_lib:read', '"app::lib":"read"', 's.app_lib:read']) {
    assert.deepEqual(at(`PROCEDURE p (IN iv INT, OUT ot "app::tt") AS\nBEGIN\n  CALL ${callee}(:iv, :ot);\nEND`), [], callee);
  }
});

test('HANA-LINT-004 / 005: unassigned and unused variables', () => {
  const text = proc(
    [
      '  DECLARE lv_read INT;',
      '  DECLARE lv_unused INT;',
      '  DECLARE lv_dflt INT = 1;',
      '  DECLARE lv_out INT;',
      '  DECLARE lv_dyn NVARCHAR(10);',
      '  DECLARE a, b INT;',
      '  CALL q(:lv_dflt, lv_out);',
      "  EXECUTE IMMEDIATE 'SELECT lv_dyn FROM DUMMY';",
      '  ot = SELECT :lv_read + :lv_out + :lv_dflt + :a AS id FROM DUMMY;',
    ].join('\n')
  );
  const diags = analyzeDocument({ text, languageId: 'hdbprocedure' });
  const name = (d: { start: number; end: number }): string => text.slice(d.start, d.end);
  const unassigned = diags.filter((d) => d.ruleId === 'HANA-LINT-004');
  assert.deepEqual(unassigned.map(name), ['lv_read', 'a']);
  assert.equal(unassigned[0].sapCode, 'SAP.USE_OF_UNASSIGNED_SCALAR_VARIABLE.CONSISTENCY');
  assert.match(applyTextEdits(text, unassigned[0].fixes[0].edits), /DECLARE lv_read INT = NULL;/);
  assert.deepEqual(unassigned[1].fixes, [], 'no QuickFix inside a multi-name DECLARE');

  const unused = diags.filter((d) => d.ruleId === 'HANA-LINT-005');
  assert.deepEqual(unused.map(name), ['lv_unused', 'b']);
  assert.deepEqual(unused[0].tags, ['unnecessary']);
  const removed = applyTextEdits(text, unused[0].fixes[0].edits);
  assert.doesNotMatch(removed, /lv_unused/);
  assert.match(removed, /BEGIN\n {2}DECLARE lv_read INT;\n {2}DECLARE lv_dflt INT = 1;/);
});

test('HANA-LINT-004 / 005, HANA-PERF-003: declarations between AS and BEGIN are routine variables', () => {
  const src = `CREATE PROCEDURE p_codes (OUT o_code NVARCHAR(10)) LANGUAGE SQLSCRIPT SQL SECURITY INVOKER READS SQL DATA AS
  lv_code NVARCHAR(10);
  lv_unused INTEGER;
  lv_never_set INTEGER;
  CURSOR c_codes FOR SELECT code FROM regions;
BEGIN
  OPEN c_codes;
  FETCH c_codes INTO lv_code;
  CLOSE c_codes;
  o_code := :lv_code || :lv_never_set;
END;`;
  const diags = analyzeDocument({ text: src, languageId: 'hanasql' });
  const at = (rule: string): string[] => diags.filter((d) => d.ruleId === rule).map((d) => src.slice(d.start, d.end));
  assert.deepEqual(at('HANA-LINT-005'), ['lv_unused']);
  assert.deepEqual(at('HANA-LINT-004'), ['lv_never_set']);
  assert.deepEqual(at('HANA-PERF-003'), [], 'one FETCH reads one row');

  // The QuickFix removes the whole declaration line.
  const unused = diags.find((d) => d.ruleId === 'HANA-LINT-005');
  assert.ok(unused);
  const fixed = applyTextEdits(src, unused.fixes[0].edits);
  assert.ok(!fixed.includes('lv_unused'));
  assert.ok(fixed.includes('  lv_code NVARCHAR(10);\n  lv_never_set INTEGER;'));

  // Negative: a variable declared there and read in the body is neither unused nor unassigned.
  const used = 'CREATE PROCEDURE p (OUT o INT) AS\n  lv_a INT := 1;\nBEGIN\n  o := :lv_a;\nEND;';
  assert.deepEqual(
    analyzeDocument({ text: used, languageId: 'hanasql' }).filter((d) => d.ruleId === 'HANA-LINT-005' || d.ruleId === 'HANA-LINT-004'),
    []
  );
});

const paramFindings = (text: string, languageId = 'hanasql'): string[] =>
  analyzeDocument({ text, languageId })
    .filter((d) => d.ruleId === 'HANA-LINT-006' || d.ruleId === 'HANA-LINT-007')
    .map((d) => `${d.ruleId} ${text.slice(d.start, d.end)}`);

test('HANA-LINT-006 / 007: unused and never-assigned routine parameters', () => {
  const src = `CREATE PROCEDURE p_stock (
  IN iv_site NVARCHAR(4),
  IN iv_spare INT,
  INOUT cv_untouched INT,
  INOUT cv_passed INT,
  OUT ov_qty INT,
  OUT ov_echo INT,
  OUT "ovMissing" INT,
  OUT ot_rows TABLE (id INT)
) LANGUAGE SQLSCRIPT SQL SECURITY INVOKER READS SQL DATA AS
BEGIN
  SELECT SUM(qty) INTO ov_qty FROM stock WHERE site = :iv_site;
  IF :ov_echo > 0 THEN ov_qty = 0; END IF;
  ot_rows = SELECT id FROM stock;
  cv_passed = :cv_passed;
END;`;
  const diags = analyzeDocument({ text: src, languageId: 'hdbprocedure' });
  assert.deepEqual(paramFindings(src, 'hdbprocedure'), [
    'HANA-LINT-006 iv_spare',
    'HANA-LINT-006 cv_untouched',
    'HANA-LINT-007 ov_echo',
    'HANA-LINT-007 "ovMissing"',
  ]);
  const unused = diags.find((d) => d.ruleId === 'HANA-LINT-006');
  assert.ok(unused);
  assert.equal(unused.severity, 'hint');
  assert.deepEqual(unused.tags, ['unnecessary']);
  assert.equal(unused.sapCode, 'SAP.UNNECESSARY_VARIABLE.CONSISTENCY');
  assert.deepEqual(unused.fixes, [], 'removing a parameter would break callers');
  const unassigned = diags.find((d) => d.ruleId === 'HANA-LINT-007');
  assert.ok(unassigned);
  assert.equal(unassigned.severity, 'warning');
  assert.equal(unassigned.message, "Output parameter 'ov_echo' is never assigned. Assign it in the body, or remove it from the signature.");

  // Functions (parameters without a mode) and quoted names.
  const fn = `CREATE FUNCTION f_rate (iv_base DECIMAL(10, 2), "ivFactor" INT, iv_extra INT)
RETURNS rv DECIMAL(10, 2) AS
BEGIN
  rv = :iv_base * :"ivFactor";
END;`;
  assert.deepEqual(paramFindings(fn, 'hdbfunction'), ['HANA-LINT-006 iv_extra']);

  // A `.hdblibrary` member is checked like a routine.
  const lib = `LIBRARY lib_calc LANGUAGE SQLSCRIPT AS
BEGIN
  PUBLIC PROCEDURE p_double (IN iv_n INT, IN iv_ignored INT, OUT ov_n INT) AS
  BEGIN
    ov_n = :iv_n * 2;
  END;
  PRIVATE FUNCTION f_one (iv_any INT) RETURNS rv INT AS
  BEGIN
    rv = 1;
  END;
END;`;
  assert.deepEqual(paramFindings(lib, 'hdblibrary'), ['HANA-LINT-006 iv_ignored', 'HANA-LINT-006 iv_any']);
});

test('HANA-LINT-006 / 007: writes, exemptions and routines without a SQLScript body', () => {
  // Table outputs written through `:<t>` methods, DML on `:<t>`, nested CALL arguments; scalar outputs via CALL.
  const writes = `CREATE PROCEDURE p_fill (
  OUT ot_a TABLE (n INT), OUT ot_b TABLE (n INT), OUT ot_c TABLE (n INT),
  OUT ot_d TABLE (n INT), OUT ot_e TABLE (n INT), OUT ot_f TABLE (n INT),
  OUT ot_g TABLE (n INT), OUT ov_h INT, OUT ot_i TABLE (n INT) DEFAULT EMPTY
) AS
BEGIN
  :ot_a.INSERT((1));
  :ot_b.(n).UPDATE((2), 1);
  INSERT INTO :ot_c VALUES (3);
  UPDATE :ot_d SET n = 4;
  DELETE FROM :ot_e WHERE n = 5;
  CALL p_source(:ot_f, iv_limit => 10);
  CALL p_source(et_out => :ot_g);
  CALL p_count(ov_h);
END;`;
  assert.deepEqual(paramFindings(writes), []);

  // A name in a dynamic SQL string, a CASE expression before the use (the scope ends at the body's END).
  const scoped = `CREATE PROCEDURE p_case (IN iv_mode INT, IN iv_tab NVARCHAR(30), OUT ov_label NVARCHAR(10)) AS
BEGIN
  lt = SELECT CASE WHEN id > 0 THEN 'A' ELSE 'B' END AS k FROM items;
  CASE :iv_mode WHEN 1 THEN ov_label = 'one'; ELSE ov_label = 'other'; END CASE;
  EXEC 'SELECT COUNT(*) FROM ' || 'iv_tab';
END;`;
  assert.deepEqual(paramFindings(scoped), []);

  // Not checked: HEADER ONLY, AS BUILTIN, another language, placeholder bodies, DO block parameters.
  for (const skipped of [
    'CREATE PROCEDURE p_decl (IN iv_a INT, OUT ov_b INT) AS HEADER ONLY;',
    'CREATE PROCEDURE p_sys (IN iv_a NCLOB, OUT ov_b NCLOB) AS BUILTIN;',
    'CREATE PROCEDURE p_r (IN iv_df "T_IN", OUT ov_df "T_OUT") LANGUAGE RLANG AS\nBEGIN\n  x <- 1\nEND;',
    'CREATE PROCEDURE p_doc (IN iv_a INT, OUT ov_b INT) AS\nBEGIN\n  ...\nEND;',
    'DO (IN iv_a INT => 1, OUT ov_b INT => ?)\nBEGIN\n  SELECT 1 AS x FROM DUMMY;\nEND;',
  ]) {
    assert.deepEqual(paramFindings(skipped), [], skipped);
  }
});

test('HANA-LINT-006 / 007: suppression on the parameter line, and LINT-004 keeps scalar CALL reads', () => {
  const src = `CREATE PROCEDURE p_iface (
  @AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY') IN iv_reserved INT,
  -- hanasql-analyze-disable HANA-LINT-007
  OUT ov_later INT,
  IN iv_flag INT
) AS
BEGIN
  SELECT 1 AS x FROM DUMMY;
END;`;
  assert.deepEqual(paramFindings(src), ['HANA-LINT-006 iv_flag']);

  // `CALL p(:lv_x)` passes a value to an IN parameter: it is a read, so LINT-004 still reports the variable.
  const read = 'CREATE PROCEDURE p_use (IN iv_x INT) AS\nBEGIN\n  SELECT :iv_x AS x FROM DUMMY;\nEND;\n' +
    'CREATE PROCEDURE p (OUT ov INT) AS\nBEGIN\n  DECLARE lv_x INT;\n  CALL p_use(:lv_x);\n  ov = 1;\nEND;';
  const lint004 = analyzeDocument({ text: read, languageId: 'hanasql' }).filter((d) => d.ruleId === 'HANA-LINT-004');
  assert.deepEqual(lint004.map((d) => read.slice(d.start, d.end)), ['lv_x']);
});

test('HANA-LINT-004: a CALL argument :<name> is a write unless it binds a known IN parameter', () => {
  const src = `CREATE PROCEDURE p_count (IN iv_site INT, OUT ov_count INT, INOUT cv_seen INT) AS
BEGIN
  SELECT COUNT(*) INTO ov_count FROM stock WHERE site = :iv_site;
  cv_seen = :cv_seen + 1;
END;

CREATE PROCEDURE p_report (OUT ov_total INT) AS
BEGIN
  DECLARE lv_site INT;
  DECLARE lv_next INT;
  DECLARE lv_out INT;
  DECLARE lv_inout INT;
  DECLARE lv_named_out INT;
  DECLARE lv_named_inout INT;
  DECLARE lv_unknown INT;
  DECLARE lv_unknown_named INT;
  CALL p_count(:lv_site, :lv_out, :lv_inout);
  CALL p_count(iv_site => :lv_next + 1, ov_count => :lv_named_out, cv_seen => :lv_named_inout);
  CALL p_elsewhere(:lv_unknown, ov_x => :lv_unknown_named);
  ov_total = :lv_out + :lv_inout + :lv_named_out + :lv_named_inout + :lv_unknown + :lv_unknown_named;
END;`;
  const lint004 = (text: string) =>
    analyzeDocument({ text, languageId: 'hanasql' }).filter((d) => d.ruleId === 'HANA-LINT-004').map((d) => text.slice(d.start, d.end));
  // An IN parameter and an expression argument read the variable; OUT, INOUT and a callee that is not known may write it.
  assert.deepEqual(lint004(src), ['lv_site', 'lv_next']);
  // Without the callee, every whole argument may bind an output.
  assert.deepEqual(lint004(src.slice(src.indexOf('CREATE PROCEDURE p_report'))), ['lv_next']);
  // Two procedures of that name: the callee is not certain.
  assert.deepEqual(lint004(src.replace('CREATE PROCEDURE p_report', 'CREATE PROCEDURE p_count (IN iv_a INT) AS\nBEGIN\nEND;\nCREATE PROCEDURE p_report')), ['lv_next']);
});

test('HANA-LINT-007: an output passed as :<name> to a known IN parameter is not assigned', () => {
  const src = `CREATE PROCEDURE p_log (IN iv_total INT, IN it_rows TABLE (n INT), OUT ov_done INT, INOUT cv_seen INT) AS
BEGIN
  INSERT INTO audit_log (total, n) SELECT :iv_total, n FROM :it_rows;
  ov_done = 1;
  cv_seen = :cv_seen + 1;
END;

CREATE PROCEDURE p_report (
  OUT ov_pos INT, OUT ot_pos TABLE (n INT), OUT ov_named INT, OUT ot_named TABLE (n INT),
  OUT ov_out INT, OUT ov_inout INT, OUT ov_later INT, OUT ov_unknown INT
) AS
BEGIN
  CALL p_log(:ov_pos, :ot_pos, :ov_out, :ov_inout);
  CALL p_log(iv_total => :ov_named, it_rows => :ot_named, ov_done => :ov_out, cv_seen => :ov_inout);
  CALL p_log(:ov_later, :ot_pos, :ov_out, :ov_inout);
  ov_later = 1;
  CALL p_elsewhere(:ov_unknown, ov_x => :ov_unknown);
END;`;
  const lint007 = (text: string) =>
    analyzeDocument({ text, languageId: 'hanasql' }).filter((d) => d.ruleId === 'HANA-LINT-007').map((d) => text.slice(d.start, d.end));
  // IN parameters, scalar and table, by position and by name, read the output; OUT, INOUT, a later assignment and
  // a callee that is not known may write it.
  assert.deepEqual(lint007(src), ['ov_pos', 'ot_pos', 'ov_named', 'ot_named']);
  // Without the callee, every whole argument may bind an output.
  assert.deepEqual(lint007(src.slice(src.indexOf('CREATE PROCEDURE p_report'))), []);
  // Two procedures of that name: the callee is not certain.
  assert.deepEqual(lint007(src.replace('CREATE PROCEDURE p_report', 'CREATE PROCEDURE p_log (IN iv_a INT) AS\nBEGIN\nEND;\nCREATE PROCEDURE p_report')), []);
});

test('HANA-LINT-004 / 007: a bare CALL argument bound to a known IN parameter is a read', () => {
  const src = `CREATE PROCEDURE p_log (IN iv_total INT, IN it_rows TABLE (n INT), OUT ov_done INT, INOUT cv_seen INT) AS
BEGIN
  INSERT INTO audit_log (total, n) SELECT :iv_total, n FROM :it_rows;
  ov_done = 1;
  cv_seen = :cv_seen + 1;
END;

CREATE PROCEDURE p_report (
  OUT ov_pos INT, OUT ot_pos TABLE (n INT), OUT ov_named INT, OUT ot_named TABLE (n INT),
  OUT ov_out INT, OUT ov_inout INT, OUT ov_later INT, OUT ov_unknown INT
) AS
BEGIN
  DECLARE lv_pos INT;
  DECLARE lv_named INT;
  DECLARE lv_out INT;
  DECLARE lv_unknown INT;
  CALL p_log(ov_pos, ot_pos, ov_out, ov_inout);
  CALL p_log(iv_total => ov_named, it_rows => ot_named, ov_done => lv_out, cv_seen => ov_inout);
  CALL p_log(ov_later, ot_pos, lv_out, ov_inout);
  ov_later = 1;
  CALL p_log(lv_pos, ot_pos, ov_out, ov_inout);
  CALL p_log(iv_total => lv_named, it_rows => ot_pos, ov_done => ov_out, cv_seen => ov_inout);
  CALL p_elsewhere(ov_unknown, lv_unknown);
END;`;
  const unassigned = (text: string) =>
    analyzeDocument({ text, languageId: 'hanasql' })
      .filter((d) => /^HANA-LINT-00[4-7]$/.test(d.ruleId))
      .map((d) => `${d.ruleId} ${text.slice(d.start, d.end)}`);
  // IN parameters, scalar and table, by position and by name, only read; OUT, INOUT, a later assignment and a callee
  // that is not known may write. A variable passed to an IN parameter is used: no HANA-LINT-005.
  assert.deepEqual(unassigned(src), [
    'HANA-LINT-004 lv_pos',
    'HANA-LINT-004 lv_named',
    'HANA-LINT-007 ov_pos',
    'HANA-LINT-007 ot_pos',
    'HANA-LINT-007 ov_named',
    'HANA-LINT-007 ot_named',
  ]);
  // Without the callee, every whole argument may bind an output.
  assert.deepEqual(unassigned(src.slice(src.indexOf('CREATE PROCEDURE p_report'))), []);
});

test('HANA-LINT-005: the routine scope runs past a CASE expression to the END of the body', () => {
  const src = `CREATE PROCEDURE p_grade (OUT ov_hits INT) AS
BEGIN
  DECLARE lv_hits INT = 0;
  lt = SELECT CASE WHEN score > 50 THEN 'pass' ELSE 'fail' END AS grade FROM results;
  lv_hits = RECORD_COUNT(:lt);
  ov_hits = :lv_hits;
END;`;
  const diags = analyzeDocument({ text: src, languageId: 'hanasql' });
  assert.deepEqual(diags.filter((d) => /HANA-LINT-00[4-7]/.test(d.ruleId)).map((d) => d.ruleId), []);
});

// ---------------------------------------------------------------------------
// HANA-LINT-008: variable read without ':' (performance-rules.md)
// ---------------------------------------------------------------------------

type ColonMode = 'off' | 'sql' | 'all';

function colonFindings(body: string, mode?: ColonMode, params = 'IN iv_id INT, OUT ot_res TABLE (id INT)'): Array<{ name: string; severity: string; line: string; preferred: boolean }> {
  const text = `CREATE PROCEDURE demo.p_colon (${params}) AS\nBEGIN\n${body}\nEND;`;
  return analyzeDocument({ text, languageId: 'hdbprocedure', options: mode ? { variableColon: mode } : {} })
    .filter((d) => d.ruleId === 'HANA-LINT-008')
    .map((d) => ({
      name: text.slice(d.start, d.end),
      severity: d.severity,
      line: text.slice(text.lastIndexOf('\n', d.start) + 1, text.indexOf('\n', d.start) === -1 ? undefined : text.indexOf('\n', d.start)).trim(),
      preferred: d.fixes[0]?.isPreferred === true,
    }));
}

test('HANA-LINT-008: bare names inside SQL statements (sql mode, the default)', () => {
  const found = colonFindings([
    '  DECLARE lv_min INT = 10;',
    '  DECLARE "Lv Max" INT = 99;',
    '  ot_res = SELECT id FROM orders WHERE id > lv_min AND id < "Lv Max";',
    '  ot_res = SELECT lv_min AS id FROM DUMMY;',
    '  UPDATE orders SET qty = iv_id WHERE id = :iv_id + 1;',
  ].join('\n'));
  assert.deepEqual(found.map((f) => [f.name, f.severity, f.preferred]), [
    ['lv_min', 'information', false],
    ['"Lv Max"', 'information', false],
    ['lv_min', 'information', false],
  ]);
  // Negative: the SET target is a column, and `iv_id` is also read as ':iv_id' in that UPDATE, so it is the column.
  assert.ok(!found.some((f) => f.line.startsWith('UPDATE')));
});

test('HANA-LINT-008: names that are columns or qualifiers', () => {
  const params = 'IN status INT, IN iv_id INT, OUT ot_res TABLE (id INT)';
  const at = (body: string): string[] => colonFindings(body, 'sql', params).map((f) => f.name);
  const table = '  lt = SELECT id, status, qty FROM orders WHERE id = :iv_id;\n';
  // the tables that the query reads have the column
  assert.deepEqual(at(`${table}  ot_res = SELECT id FROM :lt WHERE qty > 1 AND status = 1;`), ['status'], 'only the first query reads an unknown table');
  assert.deepEqual(at(`${table}  ot_res = SELECT id FROM (SELECT id, status FROM :lt) d WHERE status = 1 AND EXISTS (SELECT 1 FROM :ot_res WHERE id = status);`), ['status']);
  assert.deepEqual(at(`${table}  UPDATE :lt SET qty = 0 WHERE status = 1;\n  DELETE FROM :lt WHERE status = 2;`), ['status']);
  // compared with itself, one side was meant to be the variable
  assert.deepEqual(at(`${table}  ot_res = SELECT id FROM :lt l WHERE status = status;`), ['status', 'status', 'status']);
  assert.deepEqual(at(`${table}  ot_res = SELECT id FROM :lt l WHERE l.status = status;`), ['status', 'status']);
  assert.deepEqual(at(`${table}  ot_res = SELECT id FROM :lt l WHERE status <> l.status;`), ['status', 'status']);
  // no table has a column of the name
  assert.deepEqual(at(`${table}  ot_res = SELECT id FROM :lt WHERE iv_id = 1;`), ['status', 'iv_id']);
  // a qualifier names a table, an alias or a loop row
  assert.deepEqual(at('  DECLARE o INT;\n  DECLARE CURSOR c FOR SELECT id FROM t;\n  o = 1;\n  FOR r AS c DO\n    ot_res = SELECT o.id FROM orders o WHERE o.id = r.id;\n  END FOR;'), []);
});

test('HANA-LINT-008: the QuickFix adds ":" and writes ":\\"Name\\"" for a quoted name', () => {
  const text = 'CREATE PROCEDURE p () AS\nBEGIN\n  DECLARE "Lv Max" INT = 1;\n  SELECT 1 FROM DUMMY WHERE 2 > "Lv Max";\nEND;';
  const d = analyzeDocument({ text, languageId: 'hdbprocedure' }).find((x) => x.ruleId === 'HANA-LINT-008');
  assert.ok(d);
  assert.equal(d.fixes[0].title, "Add ':' prefix");
  const fixed = applyTextEdits(text, d.fixes[0].edits);
  assert.match(fixed, /WHERE 2 > :"Lv Max";/);
  // The fixed text no longer reports the rule and has no syntax finding the original did not have.
  const syntaxOf = (t: string): string[] =>
    analyzeDocument({ text: t, languageId: 'hdbprocedure' }).filter((x) => x.category === 'syntax').map((x) => x.ruleId);
  const after = analyzeDocument({ text: fixed, languageId: 'hdbprocedure' });
  assert.ok(!after.some((x) => x.ruleId === 'HANA-LINT-008'));
  assert.deepEqual(syntaxOf(fixed), syntaxOf(text));
});

test('HANA-LINT-008: writes, aliases, qualified names and labels are never reported', () => {
  const found = colonFindings([
    '  DECLARE lv_n INT;',
    '  DECLARE la INT ARRAY;',
    '  DECLARE lr ROW (c INT);',
    '  DECLARE CURSOR c_o FOR SELECT id FROM orders;',
    '  lv_n = 1;',
    '  la[2] = 3;',
    '  lr.c = 4;',
    '  SELECT COUNT(*) INTO lv_n FROM orders;',
    "  EXEC 'SELECT 1 FROM DUMMY' INTO lv_n;",
    '  FETCH c_o INTO lv_n;',
    '  FOR i IN 1 .. 3 DO BREAK; END FOR;',
    '  ot_res = SELECT o.lv_n AS id FROM orders AS o;',
    '  ot_res = SELECT id lv_n FROM orders o;',
    '  CALL demo.p_other(lv_n => 1);',
    '  CREATE LOCAL TEMPORARY TABLE #t (lv_n INT);',
    '  INSERT INTO #t (lv_n) VALUES (1);',
    '  ot_res = SELECT id FROM orders ORDER BY lv_n;',
  ].join('\n'));
  assert.deepEqual(found, []);
});

test('HANA-LINT-008: SELECT INTO the same name and table positions that fill the variable', () => {
  const found = colonFindings([
    '  DECLARE name NVARCHAR(10);',
    '  DECLARE lt TABLE (id INT);',
    '  SELECT name INTO name FROM customers;',
    '  lt = SELECT * FROM lt;',
    '  ot_res = SELECT * FROM lt;',
    '  ot_res = SELECT * FROM :lt;',
    '  INSERT INTO lt VALUES (1);',
  ].join('\n'));
  assert.deepEqual(found.map((f) => [f.line, f.severity]), [
    ['ot_res = SELECT * FROM lt;', 'warning'],
    ['INSERT INTO lt VALUES (1);', 'warning'],
  ]);
  assert.ok(found.every((f) => !f.preferred));
  // Negative: a scalar variable named like a table is not a table variable.
  assert.deepEqual(colonFindings('  DECLARE orders INT = 1;\n  ot_res = SELECT id FROM orders;'), []);
});

test('HANA-LINT-008: a table parameter in the first statement of a body', () => {
  const found = (text: string): string[] =>
    analyzeDocument({ text, languageId: 'sql' })
      .filter((d) => d.ruleId === 'HANA-LINT-008')
      .map((d) => `${text.slice(d.start, d.end)} ${d.severity}`);
  const func = (body: string, params = 'IN it TABLE (id INT)'): string =>
    `CREATE FUNCTION f (${params}) RETURNS TABLE (id INT) AS\nBEGIN\n  ${body}\nEND;`;

  assert.deepEqual(found(func('RETURN SELECT id FROM it;')), ['it warning']);
  assert.deepEqual(found(func('RETURN SELECT o.id FROM orders AS o JOIN it AS i ON i.id = o.id;')), ['it warning']);
  assert.deepEqual(found(func('RETURN SELECT id FROM it;', 'IN it tt_orders')), ['it warning'], 'a table type');
  assert.deepEqual(found(`DO (IN it TABLE (id INT) => orders, OUT ot TABLE (id INT) => ?)\nBEGIN\n  ot = SELECT id FROM it;\nEND;`), ['it warning']);
  assert.deepEqual(
    found('CREATE LIBRARY l AS\nBEGIN\n  PUBLIC FUNCTION f (IN it TABLE (id INT)) RETURNS TABLE (id INT) AS\n  BEGIN\n    RETURN SELECT id FROM it;\n  END;\nEND;'),
    ['it warning']
  );
  const proc = colonFindings('  ot_res = SELECT id FROM it;\n  ot_res = SELECT id FROM it;', 'sql', 'IN it TABLE (id INT), OUT ot_res TABLE (id INT)');
  assert.deepEqual(proc.map((f) => [f.name, f.severity]), [['it', 'warning'], ['it', 'warning']], 'the first statement like a later one');

  // Negative: the statement fills the variable from the table of the same name, declared by the statement or by the header.
  assert.deepEqual(colonFindings('  lt = SELECT * FROM lt;'), []);
  assert.deepEqual(colonFindings('  ot_res = SELECT * FROM ot_res;'), []);
  // Negative: read with ':', and a scalar parameter with the name of a table.
  assert.deepEqual(found(func('RETURN SELECT id FROM :it;')), []);
  assert.deepEqual(found(func('RETURN SELECT id FROM orders WHERE id = :orders;', 'IN orders INT')), []);
});

test('HANA-LINT-008: a common table expression named like a table parameter', () => {
  const found = (body: string): string[] =>
    colonFindings(`  ${body}`, 'sql', 'IN it TABLE (id INT), OUT ot_res TABLE (id INT)').map((f) => `${f.name} ${f.severity}`);
  for (const body of [
    'ot_res = WITH it AS (SELECT id FROM orders) SELECT id FROM it;',
    'ot_res = WITH it AS (SELECT id FROM :it) SELECT it.id FROM it JOIN orders o ON o.id = it.id;',
    'ot_res = WITH "IT" (id) AS (SELECT id FROM orders) SELECT i.id FROM orders o, it i WHERE i.id = o.id;',
    'ot_res = WITH a AS (SELECT id FROM orders), it AS (SELECT id FROM a) SELECT id FROM a UNION SELECT id FROM it;',
    'ot_res = WITH it AS (SELECT id FROM orders), b AS (SELECT id FROM it) SELECT id FROM b;',
    'DECLARE CURSOR c FOR WITH it AS (SELECT id FROM orders) SELECT id FROM it;',
  ]) {
    assert.deepEqual(found(body), [], body);
  }
  // Positive: a table of the name outside the query that defines it, in its own query, and as the target of the statement.
  for (const body of [
    'ot_res = SELECT q.id FROM (WITH it AS (SELECT id FROM orders) SELECT id FROM it) AS q JOIN it ON 1 = 1;',
    'ot_res = WITH it AS (SELECT id FROM it) SELECT id FROM it;',
    'INSERT INTO it WITH it AS (SELECT id FROM orders) SELECT id FROM it;',
    'WITH it AS (SELECT id FROM orders) SELECT id FROM it; ot_res = SELECT id FROM it;',
    'ot_res = SELECT id FROM it WITH HINT (NO_INLINE);',
  ]) {
    assert.deepEqual(found(body), ['it warning'], body);
  }
});

test('HANA-LINT-008: CALL IN arguments of a routine in the same file, and EXEC ... USING', () => {
  const text = [
    'CREATE PROCEDURE demo.p_sum (IN iv_a INT, OUT ov_sum INT) AS BEGIN ov_sum = :iv_a; END;',
    'CREATE PROCEDURE demo.p_main () AS',
    'BEGIN',
    '  DECLARE lv_a INT = 1;',
    '  DECLARE lv_s INT;',
    '  CALL demo.p_sum(lv_a, lv_s);',
    '  CALL demo.p_sum(ov_sum => lv_s, iv_a => lv_a);',
    '  CALL elsewhere.p_x(lv_a, lv_s);',
    "  EXEC 'SELECT :lv_a FROM DUMMY' USING lv_a;",
    'END;',
  ].join('\n');
  const found = analyzeDocument({ text, languageId: 'sql' }).filter((d) => d.ruleId === 'HANA-LINT-008');
  const line = (d: { start: number }): number => text.slice(0, d.start).split('\n').length;
  assert.deepEqual(found.map((d) => [line(d), text.slice(d.start, d.end), d.fixes[0].isPreferred]), [
    [6, 'lv_a', true],
    [7, 'lv_a', true],
    [9, 'lv_a', true],
  ]);
  // Negative: outputs (lv_s) and a callee outside the file (line 8) are not reported.
  assert.ok(found.every((d) => /IN parameter|USING/.test(d.message)));
});

test('HANA-LINT-008: imperative reads only in all mode; off reports nothing', () => {
  const body = [
    '  DECLARE lv_i INT = 0;',
    '  DECLARE la INT ARRAY;',
    '  WHILE lv_i < 3 DO',
    '    lv_i = lv_i + 1;',
    '    la[lv_i] = lv_i;',
    '  END WHILE;',
    '  IF :lv_i > 2 THEN RETURN; END IF;',
    '  ot_res = SELECT id FROM orders WHERE id = lv_i;',
  ].join('\n');
  assert.deepEqual(colonFindings(body).map((f) => f.name), ['lv_i'], 'sql mode: only the SQL statement');
  const all = colonFindings(body, 'all');
  assert.deepEqual(all.map((f) => [f.line, f.severity]), [
    ['WHILE lv_i < 3 DO', 'hint'],
    ['lv_i = lv_i + 1;', 'hint'],
    ['la[lv_i] = lv_i;', 'hint'],
    ['la[lv_i] = lv_i;', 'hint'],
    ['ot_res = SELECT id FROM orders WHERE id = lv_i;', 'information'],
  ]);
  assert.ok(all.filter((f) => f.severity === 'hint').every((f) => f.preferred));
  assert.deepEqual(colonFindings(body, 'off'), []);
  // The extension pragma silences the rule: above a statement, or for the whole file.
  const stmt = colonFindings(`  -- hanasql-analyze-disable HANA-LINT-008\n  SELECT 1 FROM DUMMY WHERE 1 = iv_id;`);
  assert.deepEqual(stmt, []);
  const whole = `-- hanasql-analyze-disable-file HANA-LINT-008\nCREATE PROCEDURE p (IN iv_id INT) AS\nBEGIN\n${body.replace(/ot_res = /, '')}\nEND;`;
  assert.ok(!analyzeDocument({ text: whole, languageId: 'hdbprocedure', options: { variableColon: 'all' } }).some((d) => d.ruleId === 'HANA-LINT-008'));
  // The performance switch turns it off with the other lint rules.
  const text = `CREATE PROCEDURE p (IN iv INT) AS\nBEGIN\n  SELECT 1 FROM DUMMY WHERE 1 = iv;\nEND;`;
  assert.ok(!analyzeDocument({ text, languageId: 'hdbprocedure', options: { performance: false } }).some((d) => d.ruleId === 'HANA-LINT-008'));
});

// One procedure and one scalar function that together fire every rule carrying an SAP Code Analyzer ID.
const SAP_ID_PROC = `PROCEDURE p_all (IN iv_tab NVARCHAR(30), IN iv_spare INT)
  LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS
BEGIN
  DECLARE lv_unused INT;
  DECLARE lv_never INT;
  DECLARE lv_n INT;
  DECLARE lv_i INT;
  EXEC 'DELETE FROM t WHERE c = ''' || :iv_tab || '''';
  EXECUTE IMMEDIATE :iv_tab;
  EXECUTE IMMEDIATE 'COMMIT';
  EXECUTE IMMEDIATE 'SELECT 1 FROM DUMMY';
  lv_n = ::ROWCOUNT;
  SELECT 1 INTO lv_n FROM DUMMY;
  lv_n = ::ROWCOUNT;
  SELECT a FROM t WITH HINT(NO_INLINE);
  CREATE COLUMN TABLE t2 (a INT);
  FOR lv_i IN 1..3 DO
    INSERT INTO t VALUES (:lv_never);
  END FOR;
  lt = CE_COLUMN_TABLE("USERS", ["ID"]);
  SELECT id FROM :lt;
END`;
const SAP_ID_FN = `FUNCTION f_s (iv INT) RETURNS rv INT AS
BEGIN
  SELECT COUNT(*) INTO rv FROM t WHERE c = :iv;
END`;

/** Rule name -> category, from the SAP rule table in performance-rules.md §5. */
function specSapCategories(): Map<string, string> {
  const spec = fs.readFileSync(path.join(REPO_ROOT, 'docs/specs/diagnostics/performance-rules.md'), 'utf8');
  const section = spec.slice(spec.indexOf('## 5. Official SAP SQLScript Code Analyzer Reference Mapping'));
  const categories = new Map<string, string>();
  for (const m of section.matchAll(/^\| `([A-Z_]+)` \| `([A-Z]+)` \|/gm)) categories.set(m[1], m[2]);
  return categories;
}

test('SAP Code Analyzer IDs: messages leave the ID to the diagnostic code, and each ID ends in its SAP category', () => {
  const diags = [
    ...analyzeDocument({ text: SAP_ID_PROC, languageId: 'hdbprocedure' }),
    ...analyzeDocument({ text: SAP_ID_FN, languageId: 'hdbfunction' }),
  ];
  const withSap = diags.filter((d) => d.sapCode);
  assert.deepEqual([...new Set(withSap.map((d) => d.sapCode))].sort(), [
    'SAP.COMMIT_OR_ROLLBACK_IN_DYNAMIC_SQL.STYLE',
    'SAP.DML_STATEMENTS_IN_LOOPS.PERFORMANCE',
    'SAP.ROW_COUNT_AFTER_DYNAMIC_SQL.BEHAVIOR',
    'SAP.ROW_COUNT_AFTER_SELECT.BEHAVIOR',
    'SAP.UNCHECKED_SQL_INJECTION_SAFETY.SECURITY',
    'SAP.UNNECESSARY_VARIABLE.CONSISTENCY',
    'SAP.USE_OF_CE_FUNCTIONS.PERFORMANCE',
    'SAP.USE_OF_DDL_STATEMENT.INFORMATION',
    'SAP.USE_OF_DYNAMIC_SQL.PERFORMANCE',
    'SAP.USE_OF_SELECT_IN_SCALAR_UDF.PERFORMANCE',
    'SAP.USE_OF_UNASSIGNED_SCALAR_VARIABLE.CONSISTENCY',
    'SAP.USE_OF_WITH_HINT_CLAUSE.INFORMATION',
  ]);

  const categories = specSapCategories();
  for (const d of withSap) {
    const [, rule, category] = /^SAP\.([A-Z_]+)\.([A-Z]+)$/.exec(d.sapCode ?? '') ?? [];
    assert.equal(category, categories.get(rule), `${d.ruleId} reports ${d.sapCode}; the spec's SAP table lists ${rule} as ${categories.get(rule)}`);
  }
  // VS Code prints the code "<rule> (<SAP ID>)" after the message, so the message must not repeat it.
  for (const d of diags) assert.doesNotMatch(d.message, /SAP\.[A-Z_]/, `${d.ruleId}: ${d.message}`);

  // ::ROWCOUNT names only the case that fired.
  const rowcount = diags.filter((d) => d.ruleId === 'HANA-LINT-002' && d.sapCode).map((d) => [d.sapCode, d.message]);
  assert.deepEqual(rowcount, [
    ['SAP.ROW_COUNT_AFTER_DYNAMIC_SQL.BEHAVIOR', 'Use of ::ROWCOUNT after dynamic SQL may yield unreliable counts.'],
    ['SAP.ROW_COUNT_AFTER_SELECT.BEHAVIOR', 'Use of ::ROWCOUNT after SELECT may yield unreliable counts.'],
  ]);
});

test('SAP Code Analyzer IDs: a pragma naming an earlier category still suppresses the rule', () => {
  const src = (pragma: string): string => `PROCEDURE p (IN iv_sql NVARCHAR(100)) LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS
BEGIN
  DECLARE lv INT;
${pragma}
  EXECUTE IMMEDIATE 'SELECT 1 FROM DUMMY';
  SELECT 1 INTO lv FROM DUMMY;
  lv = ::ROWCOUNT;
END`;
  const dynamic = (pragma: string) =>
    analyzeDocument({ text: src(pragma), languageId: 'hdbprocedure' }).filter((d) => d.sapCode === 'SAP.USE_OF_DYNAMIC_SQL.PERFORMANCE');
  assert.equal(dynamic('').length, 1);
  assert.equal(dynamic("  -- @AnalyzerSuppress('SAP.USE_OF_DYNAMIC_SQL.PERFORMANCE')").length, 0);
  assert.equal(dynamic("  -- @AnalyzerSuppress('SAP.USE_OF_DYNAMIC_SQL.SECURITY')").length, 0);
  assert.equal(dynamic("  -- @AnalyzerSuppress('SAP.ROW_COUNT_AFTER_SELECT.BEHAVIOR')").length, 1, 'another rule stays reported');
});

test('HANA-PERF-028: DISTINCT in the subquery of EXISTS or IN', () => {
  const fixed = (sql: string): string[] => only(sql, 'HANA-PERF-028').map((d) => {
    assert.equal(sql.slice(d.start, d.end).toUpperCase(), 'DISTINCT');
    assert.equal(d.severity, 'hint');
    assert.ok(d.fixes[0].isPreferred);
    return applyTextEdits(sql, d.fixes[0].edits);
  });
  assert.deepEqual(fixed('SELECT a FROM t WHERE k IN (SELECT DISTINCT k FROM s);'), ['SELECT a FROM t WHERE k IN (SELECT k FROM s);']);
  assert.deepEqual(fixed('SELECT a FROM t WHERE k NOT IN ((select distinct k FROM s));'), ['SELECT a FROM t WHERE k NOT IN ((select k FROM s));']);
  assert.deepEqual(fixed('SELECT a FROM t WHERE NOT EXISTS (SELECT DISTINCT s.k FROM s WHERE s.k = t.k);'), ['SELECT a FROM t WHERE NOT EXISTS (SELECT s.k FROM s WHERE s.k = t.k);']);
  // a set operation or TOP inside a nested subquery does not matter
  assert.equal(only('SELECT a FROM t WHERE k IN (SELECT DISTINCT k FROM (SELECT TOP 5 k FROM s));', 'HANA-PERF-028').length, 1);
  for (const sql of [
    'SELECT a FROM t WHERE k IN (SELECT DISTINCT TOP 5 k FROM s);',
    'SELECT a FROM t WHERE k IN (SELECT DISTINCT k FROM s LIMIT 5);',
    'SELECT a FROM t WHERE k IN (SELECT DISTINCT k FROM s UNION ALL SELECT k FROM r);',
    'SELECT a FROM t WHERE k IN (SELECT k FROM s);',
    'SELECT a FROM t WHERE k = (SELECT DISTINCT k FROM s);',
    'SELECT DISTINCT a FROM (SELECT DISTINCT a FROM t);',
    'SELECT a FROM t WHERE k IN (SELECT DISTINCT k FROM s',
  ]) assert.deepEqual(only(sql, 'HANA-PERF-028'), [], sql);
});

test('HANA-PERF-029: a row of a table variable written cell by cell', () => {
  const report = (body: string): string[] => {
    const text = proc(body);
    return only(text, 'HANA-PERF-029', 'hdbprocedure').map((d) => `${text.slice(d.start, d.end)} => ${d.fixes.map((f) => `${f.title}: ${applyTextEdits(text, f.edits).split('BEGIN\n')[1].replace('\nEND', '')}`).join()}`);
  };
  assert.deepEqual(report("ot.id[1] = 1; ot.name[1] = 'x';"), ["ot.id[1] = 1; ot.name[1] = 'x'; => Write the cells with one UPDATE: :ot.(id, name).UPDATE((1, 'x'), 1);"]);
  assert.deepEqual(report('"T".id[:i + 1] = :a; "T"."N.1"[:I + 1] = :b * (2 + 1);'), ['"T".id[:i + 1] = :a; "T"."N.1"[:I + 1] = :b * (2 + 1); => Write the cells with one UPDATE: :"T".(id, "N.1").UPDATE((:a, :b * (2 + 1)), :i + 1);']);
  // rows directly after each other: one finding
  assert.deepEqual(report('ot.id[1] = 1; ot.name[1] = 2;\not.id[2] = 3; ot.name[2] = 4;'), [
    'ot.id[1] = 1; ot.name[1] = 2; => Write each row with one UPDATE: :ot.(id, name).UPDATE((1, 2), 1);\n:ot.(id, name).UPDATE((3, 4), 2);',
  ]);
  // the second row reads the table variable
  assert.deepEqual(report('ot.id[1] = 1; ot.name[1] = 2;\not.id[2] = :ot.id[1]; ot.name[2] = 4;'), [
    'ot.id[1] = 1; ot.name[1] = 2; => Write 1 of the 2 rows with one UPDATE each: :ot.(id, name).UPDATE((1, 2), 1);\not.id[2] = :ot.id[1]; ot.name[2] = 4;',
  ]);
  // another statement or table variable between them: two findings
  assert.equal(report('ot.id[1] = 1; ot.name[1] = 2; i = 5; ot.id[2] = 3; ot.name[2] = 4;').length, 2);
  assert.equal(report('ot.id[1] = 1; ot.name[1] = 2; lt.id[1] = 3; lt.name[1] = 4;').length, 2);
  // no fix: a value reads the table variable or a query, a comment would be lost
  for (const body of ['ot.id[1] = 1; ot.name[1] = :ot.id[1];', 'ot.id[1] = 1; ot.name[1] = (SELECT MAX(a) FROM s);', 'ot.id[1] = 1; -- first\not.name[1] = 2;', 'ot.id[1] = /* a */ 1; ot.name[1] = 2;']) {
    const found = report(body);
    assert.equal(found.length, 1, body);
    assert.ok(found[0].endsWith(' => '), body);
  }
  assert.match(report("ot.id[1] = '--'; ot.name[1] = 2;")[0], /UPDATE\(\('--', 2\), 1\);$/);
  for (const body of ['ot.id[1] = 1;', 'ot.id[1] = 1; ot.id[2] = 2;', 'ot.id[1] = 1; ot.name[2] = 2;', 'ot.id[1] = 1; lt.name[1] = 2;', 'ot.id[1] = 1; i = 2; ot.name[1] = 2;', 'la[1] = 1; lb[1] = 2;', 'ot[1] = (1, 2); ot[2] = (3, 4);']) {
    assert.deepEqual(report(body), [], body);
  }
});

test('HANA-PERF-030: a query that reads a table inside a loop', () => {
  const count = (body: string): number => only(proc(body), 'HANA-PERF-030', 'hdbprocedure').length;
  const loop = (body: string): string => `FOR i IN 1 .. 5 DO ${body} END FOR;`;
  assert.equal(count(loop('SELECT a INTO x FROM t WHERE k = :i;')), 1);
  assert.equal(count(loop('lt = SELECT a FROM t WHERE k = :i;')), 1);
  assert.equal(count(loop('lt = SELECT q.a FROM :it p JOIN t q ON q.k = p.id;')), 1);
  assert.equal(count(loop('IF EXISTS (SELECT 1 FROM t WHERE k = :i) THEN x = 1; END IF;')), 1);
  assert.equal(count('WHILE :x < 5 DO SELECT MAX(a) INTO x FROM app.t; END WHILE;'), 1);
  assert.equal(count('LOOP lt = SELECT a FROM get_rows(:x); BREAK; END LOOP;'), 1);
  assert.equal(count(loop('lt = WITH w AS (SELECT a FROM t) SELECT a FROM w;')), 1);
  for (const body of [
    'SELECT a INTO x FROM t WHERE k = 1;',
    `lt = SELECT a FROM t; ${loop('x = :lt.a[:i];')} SELECT a INTO x FROM t;`,
    loop('lt = SELECT id FROM :it WHERE id = :i;'),
    loop('SELECT CURRENT_TIMESTAMP INTO x FROM DUMMY;'),
    loop('SELECT CURRENT_TIMESTAMP INTO x FROM SYS.DUMMY;'),
    loop('INSERT INTO s SELECT a FROM t WHERE k = :i;'),
    loop("EXEC 'SELECT a FROM t';"),
    loop('BEGIN DECLARE EXIT HANDLER FOR SQLEXCEPTION SELECT a INTO x FROM t; x = 1; END;'),
    'DECLARE CURSOR c FOR SELECT a FROM t; FOR r AS c DO x = r.a; END FOR;',
  ]) assert.equal(count(body), 0, body);
});
