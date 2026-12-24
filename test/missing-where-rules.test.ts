/**
 * `HANA-LINT-012`: `UPDATE` and `DELETE` without `WHERE`, off by default.
 * Spec: docs/specs/diagnostics/performance-rules.md §4.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import type { AnalyzerDiagnostic, RuleSetting } from '../src/analyzer/types';

const RULE = 'HANA-LINT-012';
const HINT_ON: Readonly<Record<string, RuleSetting>> = { [RULE]: 'hint' };

function findings(text: string, languageId = 'hanasql', options: object = { rules: HINT_ON }): AnalyzerDiagnostic[] {
  return analyzeDocument({ text, languageId, options }).filter((d) => d.ruleId === RULE);
}

const spans = (text: string, languageId?: string): string[] => findings(text, languageId).map((d) => text.slice(d.start, d.end));

const routine = (body: string): string => `CREATE PROCEDURE sort_parcels (IN iv_id INTEGER) LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS\nBEGIN\n${body}\nEND;`;

/** Each statement reports `span`, alone and in a routine body. */
function reports(cases: readonly (readonly [string, string])[]): void {
  for (const [sql, span] of cases) {
    assert.deepEqual(spans(`${sql};`), [span], sql);
    assert.deepEqual(spans(sql), [span], `${sql} at the end of the text`);
    assert.deepEqual(spans(routine(`  ${sql};`)), [span], `${sql} in a routine`);
  }
}

function silent(cases: readonly string[]): void {
  for (const sql of cases) {
    assert.deepEqual(spans(`${sql};`), [], sql);
    assert.deepEqual(spans(routine(`  ${sql};`)), [], `${sql} in a routine`);
  }
}

test('HANA-LINT-012: off by default, a hint once turned on, and off with the performance switch', () => {
  const sql = "UPDATE parcels SET zone = 'N';\nDELETE FROM parcel_staging;";
  assert.deepEqual(findings(sql, 'hanasql', {}), []);
  assert.deepEqual(findings(sql, 'hanasql', { rules: { [RULE]: 'off' } }), []);
  assert.deepEqual(findings(sql, 'hanasql', { rules: HINT_ON, performance: false }), []);
  assert.deepEqual(
    findings(sql).map((d) => [d.severity, d.category, d.message, d.fixes.length]),
    [
      ['hint', 'lint', 'UPDATE without WHERE changes every row of the table. Add a WHERE clause unless this is intended.', 0],
      ['hint', 'lint', 'DELETE without WHERE deletes every row of the table. Add a WHERE clause unless this is intended.', 0],
    ]
  );
  assert.deepEqual(findings(sql, 'hanasql', { rules: { [RULE]: 'warning' } }).map((d) => d.severity), ['warning', 'warning']);
});

test('HANA-LINT-012: statements without WHERE', () => {
  reports([
    ['DELETE FROM parcels', 'DELETE FROM parcels'],
    ['delete from app.parcels', 'delete from app.parcels'],
    ['DELETE FROM "app.db::parcels" WITH HINT (NO_USE_OLAP_PLAN)', 'DELETE FROM "app.db::parcels"'],
    ['DELETE FROM parcels AS p', 'DELETE FROM parcels'],
    ['DELETE FROM app.parcels "P" WITH HINT (NO_USE_OLAP_PLAN)', 'DELETE FROM app.parcels'],
    ['DELETE FROM parcels -- WHERE id = 7\n', 'DELETE FROM parcels'],
    ["UPDATE parcels SET zone = 'N', weight = weight + 1", 'UPDATE parcels'],
    ["UPDATE app.parcels AS p SET p.zone = 'N'", 'UPDATE app.parcels'],
    ["UPDATE parcels p SET zone = 'N' WITH HINT (NO_USE_OLAP_PLAN)", 'UPDATE parcels'],
    ["UPDATE parcels SET zone = 'N' /* WHERE id = 7 */", 'UPDATE parcels'],
    ["UPDATE parcels SET zone = CASE WHEN weight > 5 THEN 'H' ELSE 'L' END", 'UPDATE parcels'],
    ['UPDATE parcels SET there = 1, zone = there', 'UPDATE parcels'],
  ]);
});

test('HANA-LINT-012: a WHERE or ON in a subquery does not choose the rows', () => {
  reports([
    ['UPDATE parcels SET zone = (SELECT z.code FROM zones AS z WHERE z.id = parcels.zone_id)', 'UPDATE parcels'],
    ['UPDATE parcels SET (zone, depot) = (SELECT z.code, d.id FROM zones AS z INNER JOIN depots AS d ON d.zone = z.id)', 'UPDATE parcels'],
    ['UPDATE parcels SET zone = IFNULL((SELECT MAX(z.code) FROM zones AS z WHERE (z.id > 1)), 0)', 'UPDATE parcels'],
  ]);
  silent([
    'UPDATE parcels SET zone = (SELECT z.code FROM zones AS z WHERE z.id = parcels.zone_id) WHERE zone IS NULL',
    'DELETE FROM parcels WHERE zone_id IN (SELECT id FROM zones)',
  ]);
});

test('HANA-LINT-012: UPDATE ... FROM is limited by WHERE or a join condition', () => {
  reports([
    ['UPDATE parcels SET zone = z.code FROM parcels, zones AS z', 'UPDATE parcels'],
    ['UPDATE p SET zone = z.code FROM parcels AS p, zones AS z', 'UPDATE p'],
    ['UPDATE p SET zone = z.code FROM parcels AS p, (SELECT a.code FROM zones AS a INNER JOIN depots AS d ON d.zone = a.id) AS z', 'UPDATE p'],
  ]);
  silent([
    'UPDATE parcels SET zone = z.code FROM parcels, zones AS z WHERE z.id = parcels.zone_id',
    'UPDATE p SET zone = z.code FROM parcels AS p INNER JOIN zones AS z ON z.id = p.zone_id',
    'UPDATE p SET zone = z.code FROM (parcels AS p INNER JOIN zones AS z ON z.id = p.zone_id)',
    'UPDATE p SET zone = z.code FROM parcels AS p LEFT OUTER JOIN zones AS z ON z.id = p.zone_id',
    'UPDATE p FROM parcels AS p INNER JOIN zones AS z ON z.id = p.zone_id SET zone = z.code',
  ]);
});

test('HANA-LINT-012: statements with WHERE or another limit, temporary tables and table variables', () => {
  silent([
    'DELETE FROM parcels WHERE id = 7',
    'DELETE FROM parcels AS p WHERE p.id = 7',
    "UPDATE parcels SET zone = 'N' WHERE id = 7",
    "UPDATE parcels SET zone = 'N' WHERE CURRENT OF c_parcels",
    "UPDATE TOP 1000 parcels SET zone = 'N'",
    "UPDATE parcels PARTITION (1) SET zone = 'N'",
    'DELETE FROM parcels PARTITION (1)',
    "UPDATE parcels FOR PORTION OF APPLICATION_TIME FROM '2026-01-01' TO '2026-02-01' SET zone = 'N'",
    "DELETE FROM parcels FOR PORTION OF APPLICATION_TIME FROM '2026-01-01' TO '2026-02-01'",
    'DELETE HISTORY FROM parcels',
    'DELETE FROM #parcels',
    'DELETE FROM "#parcels"',
    "UPDATE #parcels SET zone = 'N'",
    'UPDATE p SET zone = z.code FROM #parcels AS p, zones AS z',
    'TRUNCATE TABLE parcels',
    "UPDATE :lt_parcels SET zone = 'N'",
    'DELETE FROM :lt_parcels',
    ':lt_parcels.DELETE()',
    'EXPLAIN PLAN FOR DELETE FROM parcels',
  ]);
});

test('HANA-LINT-012: other uses of the words', () => {
  for (const sql of [
    'MERGE INTO parcels AS p USING stops AS s ON p.id = s.parcel_id WHEN MATCHED THEN UPDATE SET p.zone = s.zone;',
    'MERGE INTO parcels AS p USING stops AS s ON p.id = s.parcel_id WHEN MATCHED THEN DELETE;',
    'SELECT id FROM parcels FOR UPDATE;',
    'SELECT id FROM parcels FOR UPDATE OF zone;',
    'GRANT UPDATE, DELETE ON parcels TO app_user;',
    'CREATE COLUMN TABLE stops (id INTEGER, parcel_id INTEGER, FOREIGN KEY (parcel_id) REFERENCES parcels (id) ON UPDATE CASCADE ON DELETE CASCADE);',
    'CREATE TRIGGER t_parcels AFTER UPDATE OF zone ON parcels REFERENCING NEW ROW n FOR EACH ROW BEGIN DECLARE lv INTEGER; lv = 1; END;',
    "SELECT 'DELETE FROM parcels' AS s FROM DUMMY;",
  ]) {
    assert.deepEqual(spans(sql), [], sql);
  }
});

test('HANA-LINT-012: every place of a routine, and files of every kind', () => {
  const body = [
    '  DECLARE EXIT HANDLER FOR SQLEXCEPTION DELETE FROM a;',
    '  IF :iv_id = 1 THEN\n    DELETE FROM b;\n  ELSE\n    UPDATE c SET id = 1;\n  END IF;',
    '  FOR i IN 1 .. 3 DO\n    DELETE FROM d;\n    DELETE FROM kept WHERE id = :i;\n  END FOR;',
    '  BEGIN AUTONOMOUS TRANSACTION\n    DELETE FROM e;\n  END;',
  ].join('\n');
  const expected = ['DELETE FROM a', 'DELETE FROM b', 'UPDATE c', 'DELETE FROM d', 'DELETE FROM e'];
  assert.deepEqual(spans(routine(body)), expected);
  assert.deepEqual(spans(routine(body).replace('CREATE ', ''), 'hdbprocedure'), expected);
  assert.deepEqual(spans('TRIGGER t_parcels AFTER INSERT ON parcels FOR EACH STATEMENT\nBEGIN\n  DELETE FROM parcel_cache;\nEND', 'hdbtrigger'), ['DELETE FROM parcel_cache']);
  assert.deepEqual(spans('CREATE PROCEDURE fit (IN a TT_A) LANGUAGE RLANG AS\nBEGIN\n  DELETE FROM parcels;\nEND;'), []);
});

test('HANA-LINT-012: static dynamic SQL is checked in its literal, built SQL is not', () => {
  const text = routine("  EXEC 'DELETE FROM parcels';\n  EXECUTE IMMEDIATE 'UPDATE parcels ' || 'SET zone = ''N''';\n  EXEC 'DELETE FROM parcels WHERE zone = ''N''';");
  assert.deepEqual(spans(text), ['DELETE FROM parcels', 'UPDATE parcels']);
  assert.deepEqual(spans(routine("  EXEC 'DELETE FROM parcels' || :iv_id;")), []);
  assert.deepEqual(spans(routine("  EXEC 'DELETE FROM parcels ' || 'WHERE id = 7';")), []);
});

test('HANA-LINT-012: comments keep an intended statement silent', () => {
  assert.deepEqual(spans(`-- hanasql-analyze-disable-next-line ${RULE}\nDELETE FROM parcels;\nDELETE FROM stops;`), ['DELETE FROM stops']);
});

test('HANA-LINT-012: statements that do not read are left to the syntax rules', () => {
  silent([
    'DELETE FROM',
    'DELETE FROM parcels WEHRE id = 7',
    'DELETE FROM parcels id = 7',
    'UPDATE parcels',
    'UPDATE parcels SET',
    "UPDATE parcels SET zone = 'N' WEHRE id = 7",
    'UPDATE p SET zone = z.code FROM parcels AS p, zones AS z WHER z.id = p.zone_id',
    'UPDATE parcels SET zone = (SELECT code FROM zones',
    'UPDATE parcels SET zone = 1) + 2',
    'UPDATE parcels SET zone = 1 UPDATE stops SET zone = 2 WHERE id = 7',
    'DELETE FROM parcels DELETE FROM stops WHERE id = 7',
  ]);
  for (const sql of ['UPDATE', 'DELETE', 'DELETE FROM a.', 'UPDATE a AS', 'UPDATE a AS b', 'UPDATE a SET (', 'UPDATE a SET )', "EXEC 'UPDATE'", 'FOR UPDATE']) {
    assert.doesNotThrow(() => findings(sql), sql);
  }
});
