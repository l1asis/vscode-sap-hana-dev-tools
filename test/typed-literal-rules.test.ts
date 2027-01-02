/** `HANA-LINT-428`: typed date and time literals in expressions of SQLScript (docs/specs/diagnostics/type-rules.md §29). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, type AnalyzerDiagnostic, type AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-428';
const DATE = "DATE'2024-01-31'";
const findings = (text: string, options: Partial<AnalyzerOptions> = {}, languageId = 'hanasql'): AnalyzerDiagnostic[] =>
  analyzeDocument({ languageId, text, options }).filter((d) => d.ruleId === RULE);
const body = (...statements: string[]): string =>
  ['DO BEGIN', '  DECLARE d DATE;', '  DECLARE n INTEGER;', '  DECLARE s NVARCHAR(50);', '  DECLARE a DATE ARRAY;', '  DECLARE lt TABLE (d DATE);', ...statements, 'END;'].join('\n');
/** What the QuickFix writes in place of each literal that is reported. */
const written = (text: string, options?: Partial<AnalyzerOptions>, languageId?: string): string[] => findings(text, options, languageId).map((d) => d.fixes[0].edits[0].newText);

test('HANA-LINT-428: the message, the span and the QuickFix', () => {
  const text = body(`  d = ${DATE};`);
  const [finding, ...rest] = findings(text);
  assert.equal(rest.length, 0);
  assert.equal(finding.severity, 'error');
  assert.equal(finding.message, "SQLScript does not support the literal DATE'2024-01-31' in an expression: the routine fails when it runs. Write '2024-01-31'.");
  assert.equal(text.slice(finding.start, finding.end), DATE);
  assert.deepEqual(finding.fixes.map((f) => [f.title, f.isPreferred]), [["Replace with '2024-01-31'", true]]);
  assert.ok(applyTextEdits(text, finding.fixes[0].edits).includes("  d = '2024-01-31';"));
});

test('HANA-LINT-428: a string for the whole value of a date or time variable, else a conversion function', () => {
  const string = "'2024-01-31'";
  const call = `TO_DATE(${string})`;
  const cases: Array<[string, string]> = [
    [`DECLARE e DATE = ${DATE};`, string],
    [`DECLARE e CONSTANT TIMESTAMP DEFAULT ${DATE};`, string],
    [`a[1] = ${DATE};`, string],
    [`lt.d[1] = ${DATE};`, string],
    [`DECLARE e AUTO = ${DATE};`, call],
    [`s = ${DATE};`, call],
    [`d = ADD_DAYS(${DATE}, 1);`, call],
    [`IF :d = ${DATE} THEN n = 1; END IF;`, call],
    [`WHILE :d > ${DATE} DO n = 1; END WHILE;`, call],
    [`n = CASE WHEN :d > ${DATE} THEN 1 ELSE 2 END;`, call],
    [`CALL p_load(${DATE});`, call],
    [`CALL p_load(iv_day => ${DATE});`, call],
    [`a = ARRAY(${DATE});`, call],
    [`:lt.INSERT((${DATE}));`, call],
    [`EXEC 'INSERT INTO t VALUES (?)' USING ${DATE};`, call],
    [`FOR i IN 1..DAYS_BETWEEN(${DATE}, :d) DO n = 1; END FOR;`, call],
    [`IF EXISTS (SELECT 1 AS x FROM t WHERE c = ${DATE}) AND :d > ${DATE} THEN n = 1; END IF;`, call],
    [`SELECT ${DATE} INTO d FROM DUMMY;`, call],
    [`SELECT TOP 1 ADD_DAYS(${DATE}, 1), 2 INTO d, n FROM SYS.DUMMY AS x;`, call],
  ];
  for (const [statement, text] of cases) assert.deepEqual(written(body(statement)), [text], statement);
  assert.deepEqual(written(body("s = TIME '10:00:00';", "s = TIMESTAMP'2024-01-31 10:00:00';")), ["TO_TIME('10:00:00')", "TO_TIMESTAMP('2024-01-31 10:00:00')"]);
});

test('HANA-LINT-428: SQL statements read typed literals', () => {
  for (const statement of [
    `INSERT INTO t VALUES (${DATE});`,
    `UPDATE t SET c = ${DATE} WHERE c > ${DATE};`,
    `DELETE FROM t WHERE c = ${DATE};`,
    `MERGE INTO t USING u ON t.c = ${DATE} WHEN MATCHED THEN UPDATE SET c = ${DATE};`,
    `lt = SELECT ${DATE} AS d FROM DUMMY;`,
    `SELECT ${DATE} AS d FROM DUMMY;`,
    `SELECT c INTO d FROM t WHERE c = ${DATE};`,
    `SELECT MAX(${DATE}) INTO d FROM DUMMY;`,
    `SELECT ${DATE} INTO d FROM DUMMY WHERE 1 = 1;`,
    `lt = SELECT * FROM f_days(${DATE});`,
    `IF EXISTS (SELECT 1 AS x FROM t WHERE c = ${DATE}) THEN n = 1; END IF;`,
    `INSERT INTO :lt VALUES (${DATE});`,
    "d = '2024-01-31';",
    "d = TO_DATE('2024-01-31');",
  ])
    assert.deepEqual(written(body(statement)), [], statement);
  assert.deepEqual(written(`SELECT ${DATE} FROM DUMMY;\nCALL p_load(${DATE});\nCREATE COLUMN TABLE t (c DATE DEFAULT ${DATE});`), []);
  assert.deepEqual(written(`DO (IN p DATE => ${DATE}) BEGIN\nEND;`), []);
  assert.deepEqual(written(`DO BEGIN\n  DECLARE CURSOR c FOR SELECT ${DATE} AS d FROM DUMMY;\nEND;`), []);
});

test('HANA-LINT-428: declarations, libraries, functions, and what stays silent', () => {
  const procedure = `PROCEDURE p (IN a DATE DEFAULT ${DATE}) AS\n  lv_day DATE := ${DATE};\nBEGIN\n  lv_day = CURRENT_DATE;\nEND`;
  const [only, ...rest] = findings(procedure, {}, 'hdbprocedure');
  assert.equal(rest.length, 0, 'the default of a parameter is read');
  assert.equal(procedure.slice(0, only.start).split('\n').length, 2);
  const library = `LIBRARY lib LANGUAGE SQLSCRIPT AS BEGIN\n  PUBLIC VARIABLE first CONSTANT DATE = ${DATE};\n  PUBLIC PROCEDURE m (IN a DATE DEFAULT ${DATE}) AS BEGIN\n    DECLARE x DATE = ${DATE};\n  END;\nEND`;
  assert.deepEqual(findings(library, {}, 'hdblibrary').map((d) => library.slice(0, d.start).split('\n').length), [2, 4]);
  assert.deepEqual(written(`FUNCTION f () RETURNS DATE AS BEGIN\n  RETURN ${DATE};\nEND`, {}, 'hdbscalarfunction'), ["TO_DATE('2024-01-31')"]);
  assert.deepEqual(written(`SELECT * FROM SQL FUNCTION (IN p DATE => ${DATE}) RETURNS TABLE (d DATE) BEGIN DECLARE x DATE = ${DATE}; RETURN SELECT :x AS d FROM DUMMY; END;`), ["'2024-01-31'"]);

  const text = body(`d = ${DATE};`);
  assert.deepEqual(written(text, { targetPlatforms: ['cloud'] }), [], 'not known for SAP HANA Cloud');
  assert.equal(written(text, { targetPlatforms: ['hdi', 'cloud'] }).length, 1);
  assert.deepEqual(written(text, { syntax: false }), []);
  assert.deepEqual(written(text, { rules: { [RULE]: 'off' } }), []);
  assert.deepEqual(written(text.replace('BEGIN\n', 'BEGIN\n##IF debug\n##END IF\n')), []);
  // another rule reports the value: one finding
  const ids = (statement: string): string[] => analyzeDocument({ languageId: 'hanasql', text: body(statement), options: {} }).map((d) => d.ruleId).filter((id) => id.startsWith('HANA-LINT-4'));
  assert.deepEqual(ids("d = TIME'10:00:00';"), ['HANA-LINT-408']);
  assert.deepEqual(ids(`IF :n = ${DATE} THEN n = 1; END IF;`), ['HANA-LINT-429']);
});
