/**
 * Rules from the SAP HANA Troubleshooting Guides: CSV import options, execution engines turned off,
 * transaction control in dynamic SQL and the IGNORE_PLAN_CACHE hint.
 *
 * Spec: docs/specs/diagnostics/performance-rules.md (HANA-PERF-006, HANA-PERF-021, HANA-PERF-022, §8.1),
 * docs/specs/diagnostics/configuration-rules.md (HANA-LINT-201).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, DEFAULT_ANALYZER_OPTIONS, type AnalyzerOptions } from '../src/analyzer/types';

const diags = (languageId: string, text: string, options: Partial<AnalyzerOptions> = {}) =>
  analyzeDocument({ languageId, text, options: { ...DEFAULT_ANALYZER_OPTIONS, ...options } });

const rule = (id: string, languageId: string, text: string, options: Partial<AnalyzerOptions> = {}) =>
  diags(languageId, text, options).filter((d) => d.ruleId === id);

/** Applies the only fix of the only diagnostic of `id`. */
function fixed(id: string, languageId: string, text: string): string {
  const [d] = rule(id, languageId, text);
  assert.ok(d, `${id} expected for: ${text}`);
  assert.equal(d.fixes.length, 1);
  return applyTextEdits(text, d.fixes[0].edits);
}

// ---------------------------------------------------------------------------
// HANA-PERF-021
// ---------------------------------------------------------------------------

test('HANA-PERF-021: CSV import without THREADS or BATCH', () => {
  const text = "IMPORT FROM CSV FILE '/loads/stops.csv' INTO fleet.stops WITH RECORD DELIMITED BY '\\n';";
  const [d] = rule('HANA-PERF-021', 'hanasql', text);
  assert.equal(text.slice(d.start, d.end), 'IMPORT FROM CSV FILE');
  assert.equal(d.severity, 'information');
  assert.equal(
    d.message,
    'CSV import without THREADS and BATCH loads on one thread and commits by default. Set THREADS and BATCH; for a column table, start with THREADS 10 BATCH 10000.'
  );
  assert.equal(d.fixes[0].title, "Add 'THREADS 10 BATCH 10000'");
  assert.equal(d.fixes[0].isPreferred, undefined);
  assert.equal(
    applyTextEdits(text, d.fixes[0].edits),
    "IMPORT FROM CSV FILE '/loads/stops.csv' INTO fleet.stops WITH THREADS 10 BATCH 10000 RECORD DELIMITED BY '\\n';"
  );

  // no WITH: the fix adds one before ';', or at the end of the text
  assert.equal(
    fixed('HANA-PERF-021', 'hanasql', "import from csv file '/loads/stops.csv' into fleet.stops;"),
    "import from csv file '/loads/stops.csv' into fleet.stops WITH THREADS 10 BATCH 10000;"
  );
  assert.equal(
    fixed('HANA-PERF-021', 'hanasql', "IMPORT FROM CSV FILE '/loads/stops.csv' INTO fleet.stops"),
    "IMPORT FROM CSV FILE '/loads/stops.csv' INTO fleet.stops WITH THREADS 10 BATCH 10000"
  );

  // one option set: the other one is named and added
  const threadsOnly = "IMPORT FROM CSV FILE '/loads/stops.csv' INTO fleet.stops WITH THREADS 4;";
  const [batch] = rule('HANA-PERF-021', 'hanasql', threadsOnly);
  assert.match(batch.message, /^CSV import without BATCH loads/);
  assert.equal(batch.fixes[0].title, "Add 'BATCH 10000'");
  assert.equal(fixed('HANA-PERF-021', 'hanasql', threadsOnly), "IMPORT FROM CSV FILE '/loads/stops.csv' INTO fleet.stops WITH BATCH 10000 THREADS 4;");
  const [threads] = rule('HANA-PERF-021', 'hanasql', "IMPORT FROM CSV FILE '/loads/stops.csv' INTO fleet.stops WITH BATCH 20000;");
  assert.equal(threads.fixes[0].title, "Add 'THREADS 10'");

  // column names inside COLUMN LIST (...) are not options
  assert.equal(rule('HANA-PERF-021', 'hanasql', "IMPORT FROM CSV FILE '/loads/q.csv' INTO t WITH COLUMN LIST (threads, batch);").length, 1);
  // inside a procedure body as well
  assert.equal(rule('HANA-PERF-021', 'hdbprocedure', "PROCEDURE p() AS BEGIN IMPORT FROM CSV FILE '/loads/q.csv' INTO t; END").length, 1);
});

test('HANA-PERF-021: not reported for complete options, control files, other file types and with performance off', () => {
  for (const text of [
    "IMPORT FROM CSV FILE '/loads/stops.csv' INTO fleet.stops WITH THREADS 10 BATCH 10000;",
    "IMPORT FROM CSV FILE '/loads/stops.csv' INTO fleet.stops WITH BATCH 10000, THREADS 8, FIELD DELIMITED BY ',';",
    "IMPORT FROM CONTROL FILE '/loads/stops.ctl';",
    "IMPORT FROM '/loads/stops.ctl';",
    "IMPORT FROM PARQUET FILE 'hdlfs://files.example/stops.parquet' INTO fleet.stops;",
    "IMPORT FROM JSON FILE 'hdlfs://files.example/stops.json' INTO fleet.stops;",
    "IMPORT ALL FROM '/exports/fleet';",
    "IMPORT FROM CSV FILE '/loads/sketch' INTO STATISTICS fleet.sketch;",
    "SELECT 'IMPORT FROM CSV FILE' FROM DUMMY;",
  ]) {
    assert.deepEqual(rule('HANA-PERF-021', 'hanasql', text), [], text);
  }
  assert.deepEqual(rule('HANA-PERF-021', 'hanasql', "IMPORT FROM CSV FILE '/l.csv' INTO t;", { performance: false }), []);
});

// ---------------------------------------------------------------------------
// HANA-PERF-022 and HANA-LINT-201
// ---------------------------------------------------------------------------

const config = (entries: string, layer = 'SYSTEM', file = 'indexserver.ini') =>
  `ALTER SYSTEM ALTER CONFIGURATION ('${file}', '${layer}') SET ${entries} WITH RECONFIGURE;`;

test('HANA-PERF-022: ESX or HEX turned off', () => {
  const text = config("('sql', 'esx_level') = '0', ('SQL', 'HEX_ENABLED') = ' False '");
  const found = rule('HANA-PERF-022', 'hanasql', text);
  assert.deepEqual(found.map((d) => text.slice(d.start, d.end)), ["'0'", "' False '"]);
  assert.ok(found.every((d) => d.severity === 'information' && d.category === 'performance' && d.fixes.length === 0));
  assert.equal(
    found[0].message,
    "[sql] esx_level = '0' turns off the Extended SQL Executor (ESX) for every query. Turn it off only for a support case, and UNSET the parameter afterwards; NO_USE_ESX_PLAN avoids it for one query."
  );
  assert.match(found[1].message, /turns off the SAP HANA Execution Engine \(HEX\) .*NO_USE_HEX_PLAN avoids it/);
  assert.equal(rule('HANA-PERF-022', 'hanasql', config("('sql', 'hex_enabled') = 'false'", 'DATABASE', 'INDEXSERVER.INI')).length, 1);
  // runs with the performance rules even when the syntax lint is off
  assert.equal(rule('HANA-PERF-022', 'hanasql', text, { syntax: false }).length, 2);
  // inside a procedure body
  assert.equal(rule('HANA-PERF-022', 'hdbprocedure', `PROCEDURE p() AS BEGIN ${config("('sql', 'esx_level') = '0'")} END`).length, 1);
});

test('HANA-PERF-022: not reported for the defaults, UNSET, other files, a Cloud-only target or with performance off', () => {
  for (const text of [
    config("('sql', 'esx_level') = '1'"),
    config("('sql', 'hex_enabled') = 'true'"),
    "ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'SYSTEM') UNSET ('sql', 'esx_level'), ('sql', 'hex_enabled') WITH RECONFIGURE;",
    config("('sql', 'esx_level') = '0'", 'SYSTEM', 'global.ini'),
    config("('optimizer', 'esx_level') = '0'"),
  ]) {
    assert.deepEqual(rule('HANA-PERF-022', 'hanasql', text), [], text);
  }
  const off = config("('sql', 'esx_level') = '0'");
  assert.deepEqual(rule('HANA-PERF-022', 'hanasql', off, { targetPlatforms: ['cloud'] }), []);
  assert.equal(rule('HANA-PERF-022', 'hanasql', off, { targetPlatforms: ['hdi', 'cloud'] }).length, 1);
  assert.deepEqual(rule('HANA-PERF-022', 'hanasql', off, { performance: false }), []);
});

test('HANA-LINT-201: the engine switches are documented keys, a typo of one is still reported', () => {
  const text = config("('sql', 'esx_level') = '1', ('sql', 'hex_enabled') = 'true'");
  assert.deepEqual(rule('HANA-LINT-201', 'hanasql', text), []);
  // the [sql] section is in the catalog for indexserver.ini, so an unknown key there is reported
  const typo = config("('sql', 'esx_levle') = '1'");
  assert.equal(rule('HANA-LINT-201', 'hanasql', typo).length, 1);
  // with the syntax lint off, HANA-LINT-2xx stay quiet
  assert.deepEqual(rule('HANA-LINT-201', 'hanasql', typo, { syntax: false }), []);
});

// ---------------------------------------------------------------------------
// HANA-PERF-006: COMMIT / ROLLBACK in dynamic SQL
// ---------------------------------------------------------------------------

const COMMIT_MESSAGE =
  'COMMIT or ROLLBACK in dynamic SQL leaves the transaction of the query execution open, so its memory is not freed. Write COMMIT or ROLLBACK as a SQLScript statement.';

const proc = (body: string, header = 'PROCEDURE app_close_day () SQL SECURITY INVOKER AS') => `${header}\nBEGIN\n  UPDATE ledger SET closed = 1;\n  ${body}\nEND`;

test('HANA-PERF-006: EXEC COMMIT / ROLLBACK is replaced with the SQLScript statement', () => {
  const text = proc("EXEC 'COMMIT';");
  const [d] = rule('HANA-PERF-006', 'hdbprocedure', text);
  assert.equal(d.sapCode, 'SAP.COMMIT_OR_ROLLBACK_IN_DYNAMIC_SQL.STYLE');
  assert.equal(d.message, COMMIT_MESSAGE);
  assert.equal(text.slice(d.start, d.end), "EXEC 'COMMIT'");
  assert.equal(d.fixes[0].title, "Replace with 'COMMIT;'");
  assert.equal(d.fixes[0].isPreferred, true);
  const after = applyTextEdits(text, d.fixes[0].edits);
  assert.equal(after, proc('COMMIT;'));
  assert.deepEqual(diags('hdbprocedure', after).filter((x) => x.ruleId === 'HANA-PERF-006' || x.ruleId.startsWith('HANA-SYN')), []);

  assert.equal(fixed('HANA-PERF-006', 'hdbprocedure', proc("EXECUTE IMMEDIATE ' rollback ';")), proc('ROLLBACK;'));
  assert.equal(fixed('HANA-PERF-006', 'hdbprocedure', proc("EXEC 'COM' || 'MIT';")), proc('COMMIT;'));
  // a CREATE PROCEDURE in a console file
  assert.equal(fixed('HANA-PERF-006', 'hanasql', `CREATE ${proc("EXEC 'ROLLBACK';")};`), `CREATE ${proc('ROLLBACK;')};`);
});

test('HANA-PERF-006: no COMMIT rewrite where the SQLScript statement is not allowed or the text is more than the word', () => {
  for (const [lang, text] of [
    ['hdbprocedure', proc("EXEC 'COMMIT';", 'PROCEDURE p () READS SQL DATA AS')],
    ['hdbprocedure', proc("BEGIN PARALLEL EXECUTION INSERT INTO log VALUES (1); END; EXEC 'COMMIT';")],
    ['hdbfunction', "FUNCTION f () RETURNS TABLE (a INT) AS BEGIN EXEC 'COMMIT'; RETURN SELECT 1 AS a FROM DUMMY; END"],
    ['hanasql', "DO BEGIN EXEC 'COMMIT'; END;"],
    ['hdbtrigger', "TRIGGER trg AFTER INSERT ON ledger FOR EACH ROW BEGIN EXEC 'COMMIT'; END"],
    ['hdbprocedure', proc("EXEC 'COMMIT WORK';")],
    ['hdbprocedure', proc("EXEC 'UPDATE ledger SET closed = 2; COMMIT';")],
  ] as const) {
    const found = rule('HANA-PERF-006', lang, text).filter((d) => d.sapCode === 'SAP.COMMIT_OR_ROLLBACK_IN_DYNAMIC_SQL.STYLE');
    assert.equal(found.length, 1, text);
    assert.deepEqual(found[0].fixes, [], text);
  }
  // other dynamic SQL keeps its message
  const [other] = rule('HANA-PERF-006', 'hdbprocedure', proc("EXEC 'TRUNCATE TABLE ledger_tmp';"));
  assert.equal(other.message, 'Dynamic SQL prevents static dependency analysis and statement inlining.');
  assert.deepEqual(other.fixes, []);
});

test('HANA-PERF-006 follows the performance setting, HANA-SEC-001 the security setting', () => {
  const commit = proc("EXEC 'COMMIT';");
  // security off: the COMMIT case is still recognized
  assert.deepEqual(
    rule('HANA-PERF-006', 'hdbprocedure', commit, { security: false }).map((d) => d.sapCode),
    ['SAP.COMMIT_OR_ROLLBACK_IN_DYNAMIC_SQL.STYLE']
  );
  // concatenated SQL with security off: the dynamic SQL note, no injection rule
  const concat = proc("EXEC 'DELETE FROM ledger WHERE id = ' || :iv_id;", 'PROCEDURE p (IN iv_id INT) SQL SECURITY INVOKER AS');
  assert.deepEqual(
    diags('hdbprocedure', concat, { security: false }).filter((d) => d.ruleId === 'HANA-PERF-006' || d.ruleId === 'HANA-SEC-001').map((d) => d.ruleId),
    ['HANA-PERF-006']
  );
  // performance off: no HANA-PERF-006 at all
  assert.deepEqual(rule('HANA-PERF-006', 'hdbprocedure', commit, { performance: false }), []);
  assert.deepEqual(
    diags('hdbprocedure', concat, { performance: false }).filter((d) => d.ruleId === 'HANA-PERF-006' || d.ruleId === 'HANA-SEC-001').map((d) => d.ruleId),
    ['HANA-SEC-001']
  );
});

// ---------------------------------------------------------------------------
// HANA-PERF-006: IGNORE_PLAN_CACHE
// ---------------------------------------------------------------------------

test('HANA-PERF-006: IGNORE_PLAN_CACHE gets its own message', () => {
  const IGNORE =
    'IGNORE_PLAN_CACHE compiles the statement on every execution and keeps it out of the plan cache. Remove the hint once the analysis is done.';
  const GENERIC = 'WITH HINT clause overrides the SQL optimizer plan selection; verify necessity across HANA upgrades.';
  const hint = (hints: string) => rule('HANA-PERF-006', 'hdbprocedure', proc(`et = SELECT id FROM ledger WITH HINT (${hints});`)).map((d) => d.message);
  assert.deepEqual(hint('IGNORE_PLAN_CACHE'), [IGNORE]);
  assert.deepEqual(hint('USE_HEX_PLAN, ignore_plan_cache'), [IGNORE]);
  assert.deepEqual(hint('RESULT_CACHE_MAX_LAG(30), IGNORE_PLAN_CACHE'), [IGNORE]);
  assert.deepEqual(hint('USE_HEX_PLAN'), [GENERIC]);
  assert.deepEqual(hint('RESULT_CACHE_MAX_LAG(30)'), [GENERIC]);
  // a DO block hint
  assert.deepEqual(
    rule('HANA-PERF-006', 'hanasql', 'DO BEGIN SELECT 1 FROM DUMMY; END WITH HINT (IGNORE_PLAN_CACHE);').map((d) => d.message),
    [IGNORE]
  );
});
