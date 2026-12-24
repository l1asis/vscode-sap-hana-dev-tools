/**
 * `HANA-LINT-011`: conditions that a literal `NULL` keeps from being true.
 * Spec: docs/specs/diagnostics/performance-rules.md §4.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, type AnalyzerDiagnostic } from '../src/analyzer/types';

const RULE = 'HANA-LINT-011';

function findings(text: string, languageId = 'hanasql'): AnalyzerDiagnostic[] {
  return analyzeDocument({ text, languageId }).filter((d) => d.ruleId === RULE);
}

const spans = (text: string, languageId?: string): string[] => findings(text, languageId).map((d) => text.slice(d.start, d.end));

/** The text with the fix of its only finding, which must leave none. */
function fixed(text: string, languageId?: string): string {
  const found = findings(text, languageId);
  assert.equal(found.length, 1, text);
  assert.equal(found[0].fixes.length, 1, text);
  assert.equal(found[0].fixes[0].isPreferred, true);
  const out = applyTextEdits(text, found[0].fixes[0].edits);
  assert.deepEqual(spans(out, languageId), [], out);
  return out;
}

const routine = (body: string): string =>
  `CREATE PROCEDURE sort_parcels (IN iv_zone NVARCHAR(4), OUT ev_n INTEGER) LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS\nBEGIN\n  DECLARE lv_zone NVARCHAR(4) = :iv_zone;\n  ev_n = 0;\n${body}\nEND;`;

test('HANA-LINT-011: each place of a condition', () => {
  for (const sql of [
    'SELECT id FROM parcels WHERE zone = NULL;',
    'SELECT id FROM parcels WHERE id > 1 AND zone = NULL ORDER BY id;',
    'SELECT id FROM parcels WHERE id > 1 OR (zone = NULL AND id < 9);',
    'SELECT id FROM parcels WHERE NOT zone = NULL;',
    'SELECT id FROM parcels WHERE NOT (zone = NULL);',
    'SELECT p.id FROM parcels AS p INNER JOIN zones AS z ON z.id = p.zone_id AND z.closed_on = NULL;',
    'SELECT p.id FROM parcels AS p LEFT OUTER JOIN zones AS z ON z.closed_on = NULL;',
    'SELECT zone, COUNT(*) AS n FROM parcels GROUP BY zone HAVING MAX(weight) = NULL;',
    "SELECT CASE WHEN zone = NULL THEN 'none' ELSE zone END AS z FROM parcels;",
    'SELECT id FROM parcels WHERE id IN (SELECT parcel_id FROM stops WHERE left_at = NULL);',
    'UPDATE parcels SET zone = NULL WHERE zone = NULL;',
    'DELETE FROM parcels WHERE zone = NULL;',
    'MERGE INTO parcels AS p USING stops AS s ON p.id = s.parcel_id WHEN MATCHED AND s.zone = NULL THEN UPDATE SET p.zone = NULL;',
    routine('  IF :lv_zone = NULL THEN\n    ev_n = 1;\n  END IF;'),
    routine('  IF :ev_n = 1 THEN\n    ev_n = 2;\n  ELSEIF :lv_zone = NULL THEN\n    ev_n = 3;\n  END IF;'),
    routine('  WHILE :lv_zone = NULL DO\n    lv_zone = NULL;\n  END WHILE;'),
  ]) {
    assert.deepEqual(spans(sql), ['= NULL'], sql);
  }
});

test('HANA-LINT-011: severity, category, messages and the performance switch', () => {
  const sql = 'SELECT id FROM parcels WHERE zone = NULL AND depot != NULL AND id <> NULL;';
  const found = findings(sql);
  assert.deepEqual(
    found.map((d) => [d.severity, d.category, d.message]),
    [
      ['warning', 'lint', "A comparison with NULL by '=' is never true, not even for NULL. Use IS NULL."],
      ['warning', 'lint', "A comparison with NULL by '!=' is never true, whatever the value. Use IS NOT NULL."],
      ['warning', 'lint', "A comparison with NULL by '<>' is never true, whatever the value. Use IS NOT NULL."],
    ]
  );
  assert.equal(
    analyzeDocument({ text: sql, languageId: 'hanasql', options: { performance: false } }).some((d) => d.ruleId === RULE),
    false
  );
});

test('HANA-LINT-011: the operand may be any expression, and NULL may stand on either side', () => {
  const where = (condition: string): string => `SELECT id FROM parcels AS p WHERE ${condition}`;
  for (const [before, after] of [
    ['zone = NULL', 'zone IS NULL'],
    ['zone=null', 'zone IS NULL'],
    ['zone <> NULL', 'zone IS NOT NULL'],
    ['zone != (NULL)', 'zone IS NOT NULL'],
    ['zone = ((NULL)) AND id = 1', 'zone IS NULL AND id = 1'],
    ['NULL = zone', 'zone IS NULL'],
    ['(NULL)<>zone AND id = 1', 'zone IS NOT NULL AND id = 1'],
    ['(NULL = p.zone)', '(p.zone IS NULL)'],
    ['NULL = UPPER(p.zone) || :lv_x ORDER BY id', 'UPPER(p.zone) || :lv_x IS NULL ORDER BY id'],
    ['p."Zone" = NULL', 'p."Zone" IS NULL'],
    ['UPPER(TRIM(zone)) = NULL', 'UPPER(TRIM(zone)) IS NULL'],
    ['LEFT(zone, 2) = NULL', 'LEFT(zone, 2) IS NULL'],
    ['"app::norm"(zone).code = NULL', '"app::norm"(zone).code IS NULL'],
    ['weight * -1 + 2 = NULL', 'weight * -1 + 2 IS NULL'],
    ['-weight = NULL', '-weight IS NULL'],
    ['(weight + 1) = NULL', '(weight + 1) IS NULL'],
    ["CASE WHEN id = 1 THEN zone ELSE 'x' END = NULL", "CASE WHEN id = 1 THEN zone ELSE 'x' END IS NULL"],
    ['(SELECT MAX(s.id) FROM stops AS s) = NULL', '(SELECT MAX(s.id) FROM stops AS s) IS NULL'],
    ["DATE'2026-01-01' = NULL", "DATE'2026-01-01' IS NULL"],
    [':lt_zones.id[1] = NULL', ':lt_zones.id[1] IS NULL'],
    [':"lv" = NULL', ':"lv" IS NULL'],
    ['? = NULL', '? IS NULL'],
    ['CURRENT_USER = NULL', 'CURRENT_USER IS NULL'],
  ]) {
    assert.equal(fixed(where(before)), where(after));
  }
});

test('HANA-LINT-011: NOT IN and IN lists', () => {
  const where = (condition: string): string => `SELECT id FROM parcels WHERE ${condition};`;
  for (const [before, after] of [
    ["zone NOT IN ('N', NULL)", "zone NOT IN ('N')"],
    ["zone NOT IN (NULL, 'N')", "zone NOT IN ('N')"],
    ["zone NOT IN ('N', NULL, 'S')", "zone NOT IN ('N', 'S')"],
    ["zone NOT IN (NULL, (NULL), 'N', NULL, 'S', NULL)", "zone NOT IN ('N', 'S')"],
    ["NOT zone IN ('N', NULL)", "NOT zone IN ('N')"],
    ['zone NOT IN (NULL)', 'zone IS NOT NULL'],
    ['zone IN (NULL)', 'zone IS NULL'],
    ['zone IN(NULL, NULL) AND id = 1', 'zone IS NULL AND id = 1'],
  ]) {
    assert.equal(fixed(where(before)), where(after));
  }
  const messages = (condition: string): string[] => findings(where(condition)).map((d) => d.message);
  assert.deepEqual(messages("zone NOT IN ('N', NULL)"), ['NOT IN is never true when the list holds NULL. Remove NULL from the list.']);
  assert.deepEqual(messages('zone NOT IN (NULL)'), ['NOT IN (NULL) is never true. Use IS NOT NULL.']);
  assert.deepEqual(messages('zone IN (NULL)'), ['IN (NULL) is never true, not even for NULL. Use IS NULL.']);
  for (const condition of [
    "zone IN ('N', NULL)", // the other values match
    'zone NOT IN (SELECT NULL FROM DUMMY)',
    "zone NOT IN ('N', COALESCE(depot, NULL))",
    '(zone, depot) NOT IN ((1, NULL))',
    "zone NOT IN ('N', 'NULL')",
  ]) {
    assert.deepEqual(spans(where(condition)), [], condition);
  }
});

test('HANA-LINT-011: WHEN NULL of a simple CASE', () => {
  const select = (expression: string): string => `SELECT ${expression} AS z FROM parcels;`;
  for (const [before, after] of [
    ["CASE zone WHEN NULL THEN 'none' ELSE zone END", "CASE WHEN zone IS NULL THEN 'none' ELSE zone END"],
    ["CASE p.zone WHEN 'N' THEN 1 WHEN NULL THEN 0 END", "CASE WHEN p.zone = 'N' THEN 1 WHEN p.zone IS NULL THEN 0 END"],
    ['CASE UPPER(zone) WHEN NULL THEN 0 END', 'CASE WHEN UPPER(zone) IS NULL THEN 0 END'],
    [
      'CASE zone WHEN NULL THEN CASE depot WHEN 1 THEN 2 END ELSE 3 END',
      'CASE WHEN zone IS NULL THEN CASE depot WHEN 1 THEN 2 END ELSE 3 END',
    ],
  ]) {
    assert.equal(fixed(select(before)), select(after));
  }
  assert.deepEqual(spans(select('CASE zone WHEN NULL THEN 0 END')), ['NULL']);
  // a call may return another value each time
  const calls = findings(select('CASE next_zone() WHEN NULL THEN 0 WHEN 1 THEN 2 END'));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].fixes, []);
  for (const expression of ['CASE zone WHEN 1 THEN NULL ELSE NULL END', 'CASE WHEN zone IS NULL THEN NULL END', "CASE zone WHEN 'NULL' THEN 1 END"]) {
    assert.deepEqual(spans(select(expression)), [], expression);
  }
});

test('HANA-LINT-011: assignments and other uses of = are not reported', () => {
  for (const sql of [
    'UPDATE parcels SET zone = NULL, depot = NULL WHERE id = 7;',
    'UPDATE parcels SET (zone, depot) = (NULL, NULL) WHERE id = 7;',
    'UPDATE parcels SET depot = CASE WHEN id = 1 THEN 2 END, zone = NULL;',
    'MERGE INTO parcels AS p USING stops AS s ON p.id = s.parcel_id WHEN MATCHED THEN UPDATE SET p.zone = NULL WHEN NOT MATCHED THEN INSERT VALUES (s.id, NULL);',
    'INSERT INTO parcels (id, zone) VALUES (1, NULL);',
    'CREATE COLUMN TABLE parcels (id INTEGER NOT NULL, zone NVARCHAR(4) DEFAULT NULL);',
    "SET 'zone' = NULL;",
    'CALL sort_parcels(iv_zone => NULL, ev_n => ?);',
    'SELECT id FROM parcels WHERE zone IS NULL AND depot IS NOT NULL;',
    routine('  lv_zone = NULL;\n  lv_zone := NULL;'),
    routine('  IF :ev_n = 1 THEN\n    lv_zone = NULL;\n  ELSE\n    lv_zone = NULL;\n  END IF;'),
    routine('  WHILE :ev_n = 1 DO\n    lv_zone = NULL;\n    ev_n = 2;\n  END WHILE;'),
    routine('  BEGIN\n    DECLARE lv_a INTEGER = NULL;\n    DECLARE lv_b INTEGER NOT NULL = 5;\n    DECLARE lv_c INTEGER NOT NULL := 5;\n    ev_n = :lv_a + :lv_b + :lv_c;\n  END;'),
    routine('  BEGIN\n    DECLARE EXIT HANDLER FOR SQLEXCEPTION lv_zone = NULL;\n    ev_n = 1;\n  END;'),
  ]) {
    assert.deepEqual(spans(sql), [], sql);
  }
});

test('HANA-LINT-011: a missing ; does not turn an assignment into a condition', () => {
  for (const body of [
    '  DELETE FROM parcels WHERE id = 1\n  lv_zone = NULL;',
    '  DELETE FROM parcels WHERE id = :ev_n\n  lv_zone = NULL;',
    '  DELETE FROM parcels WHERE archived\n  lv_zone = NULL;',
    '  DELETE FROM parcels WHERE id IN (1, 2)\n  lv_zone = NULL;',
  ]) {
    assert.deepEqual(spans(routine(body)), [], body);
  }
});

test('HANA-LINT-011: NULL as a part of an operand, in rows, and other operators', () => {
  for (const condition of [
    "zone = NULL || 'x'",
    'zone = CAST(NULL AS NVARCHAR(4))',
    'zone = COALESCE(NULL, depot)',
    '(zone, depot) = (1, NULL)',
    '(zone, depot) = NULL',
    'zone = ANY (NULL, 1)',
    'NULL = ANY (1, 2)',
    'zone > NULL',
    'zone LIKE NULL',
    'zone BETWEEN NULL AND 3',
    'zone = "NULL"',
    'zone = p.null',
    'zone = :null_zone',
  ]) {
    const sql = `SELECT id FROM parcels AS p WHERE ${condition};`;
    assert.deepEqual(spans(sql), [], sql);
  }
});

test('HANA-LINT-011: strings and comments', () => {
  for (const sql of [
    "SELECT 'WHERE zone = NULL' AS s FROM DUMMY;",
    '-- WHERE zone = NULL\nSELECT id FROM parcels /* WHERE zone = NULL */;',
    "SELECT id FROM parcels WHERE zone = 'NULL';",
  ]) {
    assert.deepEqual(spans(sql), [], sql);
  }
  assert.equal(fixed('SELECT id FROM parcels WHERE zone /* a */ = NULL -- b\n;'), 'SELECT id FROM parcels WHERE zone /* a */ IS NULL -- b\n;');
  const commented = findings('SELECT id FROM parcels WHERE zone = /* none */ NULL;');
  assert.equal(commented.length, 1);
  assert.deepEqual(commented[0].fixes, []);
});

test('HANA-LINT-011: static dynamic SQL is checked in its literal, built SQL is not', () => {
  const text = routine("  EXEC 'UPDATE parcels SET zone = NULL WHERE zone = NULL AND id <> ''x''';");
  assert.deepEqual(spans(text), ['= NULL']);
  assert.ok(findings(text)[0].start > text.indexOf('WHERE zone'));
  assert.equal(fixed(text), text.replace('WHERE zone = NULL', 'WHERE zone IS NULL'));
  assert.equal(
    fixed(routine("  EXECUTE IMMEDIATE 'DELETE FROM parcels ' || 'WHERE zone NOT IN (''N'', NULL)';")),
    routine("  EXECUTE IMMEDIATE 'DELETE FROM parcels ' || 'WHERE zone NOT IN (''N'')';")
  );
  assert.deepEqual(spans(routine("  EXEC 'DELETE FROM parcels WHERE zone = NULL AND ' || :lv_zone;")), []);
});

test('HANA-LINT-011: views, triggers, functions and incomplete input', () => {
  assert.deepEqual(spans('VIEW "open_parcels" AS SELECT id FROM parcels WHERE zone = NULL', 'hdbview'), ['= NULL']);
  assert.deepEqual(spans('schema = "APP";\nquery = "SELECT \\"id\\" FROM \\"APP\\".\\"parcels\\" WHERE \\"zone\\" = NULL";', 'hdbview'), ['= NULL']);
  assert.deepEqual(
    spans('TRIGGER t_parcels BEFORE UPDATE ON parcels REFERENCING NEW ROW mynew FOR EACH ROW WHEN (:mynew.zone = NULL)\nBEGIN\n  mynew.zone = NULL;\nEND', 'hdbtrigger'),
    ['= NULL']
  );
  const r = "CREATE PROCEDURE fit (IN a TT_A, OUT b TT_B) LANGUAGE RLANG AS\nBEGIN\n  if (x != NULL) b <- a\nEND;";
  assert.deepEqual(spans(r), []);
  for (const sql of ['= NULL', 'NULL =', 'SELECT * FROM t WHERE a = (NULL', 'SELECT * FROM t WHERE NULL = (', 'SELECT * FROM t WHERE a) = NULL', 'a NOT IN (NULL', 'CASE a WHEN NULL', 'CASE WHEN', 'WHERE a] = NULL', 'WHERE NULL = a[1', 'END = NULL', 'WHERE - = NULL']) {
    assert.doesNotThrow(() => findings(sql), sql);
  }
});
