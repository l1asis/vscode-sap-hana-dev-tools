/**
 * `HANA-LINT-410`: a `CALL` of a procedure of the same file whose arguments do not fit its parameters
 * (`docs/specs/diagnostics/type-rules.md` §11).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import type { AnalyzerDiagnostic, AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-410';

function findings(text: string, options: Partial<AnalyzerOptions> = {}, languageId = 'hanasql'): AnalyzerDiagnostic[] {
  return analyzeDocument({ languageId, text, options })
    .filter((d) => d.ruleId === RULE)
    .sort((a, b) => a.start - b.start);
}

/** `<span>: <message>` for every finding. */
function calls(text: string, options: Partial<AnalyzerOptions> = {}, languageId = 'hanasql'): string[] {
  return findings(text, options, languageId).map((d) => `${text.slice(d.start, d.end)}: ${d.message}`);
}

/** The spans of the findings. */
function spans(text: string, options: Partial<AnalyzerOptions> = {}): string[] {
  return findings(text, options).map((d) => text.slice(d.start, d.end));
}

/** A procedure `p_load` and a caller whose body is `body`. */
const LOAD = [
  'CREATE PROCEDURE p_load (IN iv_id INTEGER, IN iv_from DATE DEFAULT CURRENT_DATE,',
  '  IN it_keys TABLE (id INTEGER) DEFAULT EMPTY, OUT et_rows TABLE (id INTEGER, amount DECIMAL(15, 2)),',
  '  OUT ev_total DECIMAL(15, 2), INOUT cv_count INTEGER)',
  'AS BEGIN',
  '  et_rows = SELECT id, amount FROM orders WHERE id = :iv_id;',
  '  ev_total = 0;',
  'END;',
].join('\n');

function caller(...body: string[]): string {
  return [
    LOAD,
    'CREATE PROCEDURE p_main (IN iv_id INTEGER)',
    'AS BEGIN',
    '  DECLARE lv_total DECIMAL(15, 2);',
    '  DECLARE lv_count INTEGER = 0;',
    '  DECLARE lv_day DATE;',
    '  DECLARE lv_time TIME;',
    '  DECLARE lv_stamp TIMESTAMP;',
    '  DECLARE la_ids INTEGER ARRAY;',
    '  DECLARE lt_keys TABLE (id INTEGER);',
    ...body.map((line) => `  ${line}`),
    'END;',
  ].join('\n');
}

test('HANA-LINT-410: too many and too few arguments by position', () => {
  assert.deepEqual(calls(caller('CALL p_load(:iv_id, :lv_day, :lt_keys, lt_rows, lv_total, lv_count, 1, 2);')), [
    '1, 2: p_load has 6 parameters, and this call passes 8 arguments.',
  ]);
  assert.deepEqual(calls(caller('CALL p_load(:iv_id, :lv_day, :lt_keys, lt_rows);')), [
    "p_load: p_load needs a value for 'ev_total' and 'cv_count': the parameters have no default.",
  ]);
  assert.deepEqual(calls(caller('CALL p_load();')), [
    "p_load: p_load needs a value for 'iv_id', 'et_rows', 'ev_total' and 'cv_count': the parameters have no default.",
  ]);
  // Every argument given: no finding.
  assert.deepEqual(calls(caller('CALL p_load(:iv_id, :lv_day, :lt_keys, lt_rows, lv_total, lv_count);')), []);

  const none = ['CREATE PROCEDURE p_none AS BEGIN', '  SELECT 1 FROM dummy;', 'END;', 'CREATE PROCEDURE p_one (IN a INT) AS BEGIN', '  CALL p_none(1);', '  CALL p_one(1, 2);', '  CALL p_none();', 'END;'].join('\n');
  assert.deepEqual(calls(none), ['1: p_none has no parameters, and this call passes 1 argument.', '2: p_one has 1 parameter, and this call passes 2 arguments.']);
});

test('HANA-LINT-410: defaults may be left out, also DEFAULT EMPTY of IN and OUT table parameters', () => {
  // Trailing parameters with a default, left out by position: not reported (type-rules.md §11.1).
  const trailing = ['CREATE PROCEDURE p_opt (IN a INT, IN b INT DEFAULT 1, OUT et TABLE (i INT) DEFAULT EMPTY) AS BEGIN', 'END;', 'DO BEGIN', '  CALL p_opt(1);', '  CALL p_opt(a => 1);', '  CALL p_opt();', 'END;'].join('\n');
  assert.deepEqual(calls(trailing), ["p_opt: p_opt needs a value for 'a': the parameter has no default."]);
  // By name: the default of iv_from and the DEFAULT EMPTY of it_keys.
  assert.deepEqual(calls(caller('CALL p_load(iv_id => :iv_id, et_rows => lt_rows, ev_total => lv_total, cv_count => lv_count);')), []);
  assert.deepEqual(calls(caller('CALL p_load(cv_count => lv_count, ev_total => lv_total, et_rows => lt_rows, iv_id => 1);')), []);
  assert.deepEqual(calls(caller('CALL p_load(iv_id => :iv_id, et_rows => lt_rows);')), [
    "p_load: p_load needs a value for 'ev_total' and 'cv_count': the parameters have no default.",
  ]);
});

test('HANA-LINT-410: named arguments the procedure does not have, or given twice', () => {
  assert.deepEqual(calls(caller('CALL p_load(iv_id => 1, iv_to => :lv_day, et_rows => lt_rows, ev_total => lv_total, cv_count => lv_count);')), [
    "iv_to: p_load has no parameter 'iv_to'.",
  ]);
  assert.deepEqual(calls(caller('CALL p_load(iv_id => 1, IV_ID => 2, et_rows => lt_rows, ev_total => lv_total, cv_count => lv_count);')), [
    "IV_ID: 'IV_ID' is given twice in this call of p_load.",
  ]);
  // A quoted name keeps its case: "iv_id" is no parameter of p_load.
  assert.deepEqual(spans(caller('CALL p_load("iv_id" => 1, IV_ID => 2, et_rows => lt_rows, ev_total => lv_total, cv_count => lv_count);')), ['"iv_id"']);
});

test('HANA-LINT-410: positional and named arguments in one call check only the named ones', () => {
  assert.deepEqual(calls(caller('CALL p_load(:iv_id, et_rows => lt_rows);')), []);
  assert.deepEqual(spans(caller('CALL p_load(:iv_id, iv_to => 1);')), ['iv_to']);
  assert.deepEqual(spans(caller('CALL p_load(:iv_id, ev_total => 0);')), ['0']);
  assert.deepEqual(spans(caller('CALL p_load(1, 2, 3, 4, 5, 6, iv_id => 7);')), ['iv_id => 7']);
});

test('HANA-LINT-410: OUT and INOUT parameters take a variable', () => {
  assert.deepEqual(calls(caller('CALL p_load(:iv_id, :lv_day, :lt_keys, lt_rows, 0, lv_count);')), [
    "0: OUT parameter 'ev_total' of p_load needs a variable that receives its value, not 0.",
  ]);
  assert.deepEqual(calls(caller('CALL p_load(:iv_id, :lv_day, :lt_keys, lt_rows, lv_total, :lv_count + 1);')), [
    ":lv_count + 1: INOUT parameter 'cv_count' of p_load needs a variable that receives its value, not :lv_count + 1.",
  ]);
  assert.deepEqual(spans(caller("CALL p_load(:iv_id, :lv_day, :lt_keys, lt_rows, NULL, 'x');")), ['NULL', "'x'"]);
  assert.deepEqual(spans(caller('CALL p_load(:iv_id, :lv_day, :lt_keys, (lt_rows), lv_total, lv_count);')), ['(lt_rows)']);
  // A long value is cut after 40 characters.
  assert.match(calls(caller('CALL p_load(:iv_id, :lv_day, :lt_keys, lt_rows, lv_total, :lv_count + :lv_count + :lv_count + :lv_count);'))[0], /not :lv_count \+ :lv_count \+ :lv_count \+ :lv…\.$/);
  // A variable, a :<name> (the guides pass :ott to an OUT table parameter), a new name and a parameter marker.
  assert.deepEqual(calls(caller('CALL p_load(:iv_id, :lv_day, :lt_keys, :lt_rows, :lv_total, lv_count);')), []);
  assert.deepEqual(calls(caller('CALL p_load(:iv_id, :lv_day, :lt_keys, lt_new, lv_total, ?);')), []);
  // Literals and expressions for IN parameters are values.
  assert.deepEqual(calls(caller("CALL p_load(:iv_id + 1, '2024-01-31', :lt_keys, lt_rows, lv_total, lv_count);")), []);
});

test('HANA-LINT-410: a table for a scalar parameter, a scalar or array for a table parameter', () => {
  assert.deepEqual(calls(caller('CALL p_load(:lt_keys, :lv_day, :lt_keys, lt_rows, lv_total, lv_count);')), [
    "lt_keys: 'lt_keys' is a table variable, and parameter 'iv_id' of p_load takes a scalar value (INTEGER).",
  ]);
  assert.deepEqual(calls(caller('CALL p_load(:iv_id, :lv_day, :lv_count, lt_rows, lv_total, lv_count);')), [
    "lv_count: 'lv_count' is declared as INTEGER, and parameter 'it_keys' of p_load takes a table.",
  ]);
  assert.deepEqual(calls(caller('CALL p_load(:iv_id, :lv_day, :la_ids, lv_total, lv_total, lv_count);')), [
    "la_ids: 'la_ids' is an array, and parameter 'it_keys' of p_load takes a table.",
    "lv_total: 'lv_total' is declared as DECIMAL(15, 2), and parameter 'et_rows' of p_load takes a table.",
  ]);
  assert.deepEqual(calls(caller('CALL p_load(:la_ids, :lv_day, :lt_keys, lt_rows, lt_keys, la_ids);')), [
    "la_ids: 'la_ids' is an array, and parameter 'iv_id' of p_load takes a scalar value (INTEGER).",
    "lt_keys: 'lt_keys' is a table variable, and parameter 'ev_total' of p_load takes a scalar value (DECIMAL(15, 2)).",
    "la_ids: 'la_ids' is an array, and parameter 'cv_count' of p_load takes a scalar value (INTEGER).",
  ]);
  // A value that is no single name: its kind by its type.
  assert.deepEqual(calls(caller('CALL p_load(:iv_id, :lv_day, ARRAY(1, 2), lt_rows, lv_total, lv_count);')), [
    'ARRAY(1, 2): This argument is an array (INTEGER ARRAY), and parameter \'it_keys\' of p_load takes a table.',
  ]);
  // A bare name for an IN parameter may name a table or view: not checked.
  assert.deepEqual(calls(caller('CALL p_load(:iv_id, :lv_day, lv_count, lt_rows, lv_total, lv_count);')), []);

  // Array parameters, and the any table type TABLE (...).
  const arrays = [
    'CREATE PROCEDURE p_ids (IN ia_ids INTEGER ARRAY, IN it_any TABLE (...), OUT ea_ids INTEGER ARRAY) AS BEGIN',
    '  ea_ids = :ia_ids;',
    'END;',
    'DO BEGIN',
    '  DECLARE la_ids INTEGER ARRAY;',
    '  DECLARE lv_n INTEGER;',
    '  lt_any = SELECT 1 AS c FROM dummy;',
    '  CALL p_ids(:la_ids, :lt_any, la_ids);',
    '  CALL p_ids(:lv_n, :lv_n, lv_n);',
    'END;',
  ].join('\n');
  assert.deepEqual(calls(arrays), [
    "lv_n: 'lv_n' is declared as INTEGER, and parameter 'ia_ids' of p_ids takes an array (INTEGER ARRAY).",
    "lv_n: 'lv_n' is declared as INTEGER, and parameter 'it_any' of p_ids takes a table.",
    "lv_n: 'lv_n' is declared as INTEGER, and parameter 'ea_ids' of p_ids takes an array (INTEGER ARRAY).",
  ]);
});

test('HANA-LINT-410: an array and a vector convert in SAP HANA Cloud', () => {
  const text = [
    'CREATE PROCEDURE p_vec (IN iv_vec REAL_VECTOR(3)) AS BEGIN',
    'END;',
    'DO BEGIN',
    '  DECLARE la_vals REAL ARRAY;',
    '  CALL p_vec(:la_vals);',
    'END;',
  ].join('\n');
  assert.deepEqual(spans(text, { targetPlatforms: ['cloud'] }), []);
  assert.deepEqual(spans(text), []);
  // Without SAP HANA Cloud the pair is not converted (as for HANA-LINT-407, type-rules.md §9.4 row 6).
  assert.deepEqual(spans(text, { targetPlatforms: ['hdi'] }), ['la_vals']);
});

test('HANA-LINT-410: scalar types that do not convert', () => {
  assert.deepEqual(calls(caller('CALL p_load(:iv_id, :lv_time, :lt_keys, lt_rows, lv_total, lv_count);')), [
    "lv_time: Cannot pass a TIME value to parameter 'iv_from' of p_load, which is declared as DATE: SAP HANA does not convert TIME to DATE.",
  ]);
  assert.deepEqual(calls(caller("CALL p_load(:iv_id, TIME'10:00:00', :lt_keys, lt_rows, lv_total, lv_count);")), [
    "TIME'10:00:00': Cannot pass a TIME value to parameter 'iv_from' of p_load, which is declared as DATE: SAP HANA does not convert TIME to DATE.",
  ]);
  const out = [
    'CREATE PROCEDURE p_time (OUT ev_time TIME, INOUT cv_day DATE, IN iv_start TIMESTAMP) AS BEGIN',
    'END;',
    'DO BEGIN',
    '  DECLARE lv_stamp TIMESTAMP;',
    '  DECLARE lv_time TIME;',
    '  DECLARE lv_text NVARCHAR(20);',
    '  CALL p_time(lv_stamp, lv_time, :lv_time);',
    '  CALL p_time(lv_time, lv_stamp, :lv_text);',
    'END;',
  ].join('\n');
  // The second call is silent: INOUT DATE and TIMESTAMP convert both ways (TIMESTAMP to DATE truncates), and
  // NVARCHAR converts to TIMESTAMP when the value is valid.
  assert.deepEqual(calls(out), [
    "lv_stamp: OUT parameter 'ev_time' of p_time is declared as TIME, and 'lv_stamp' is declared as TIMESTAMP: SAP HANA does not convert TIME to TIMESTAMP.",
    "lv_time: INOUT parameter 'cv_day' of p_time is declared as DATE, and 'lv_time' is declared as TIME: SAP HANA does not convert DATE to TIME.",
    "lv_time: Cannot pass a TIME value to parameter 'iv_start' of p_time, which is declared as TIMESTAMP: SAP HANA does not convert TIME to TIMESTAMP.",
  ]);
  // Strings and NULL are silent.
  assert.deepEqual(calls(caller("CALL p_load('1', '2024-01-31', :lt_keys, lt_rows, lv_total, lv_count);")), []);
  assert.deepEqual(calls(caller('CALL p_load(NULL, NULL, :lt_keys, lt_rows, lv_total, lv_count);')), []);
  // Pairs that only a system answers, and a number without a type.
  assert.deepEqual(calls(caller('CALL p_load(:lv_day, 20240131, :lt_keys, lt_rows, lv_total, lv_count);')), [
    "lv_day: Cannot pass a DATE value to parameter 'iv_id' of p_load, which is declared as INTEGER: SAP HANA does not convert DATE to INTEGER.",
    "20240131: Cannot pass an INTEGER value to parameter 'iv_from' of p_load, which is declared as DATE: SAP HANA converts a number to DATE only with CAST or a conversion function.",
  ]);
  assert.deepEqual(calls(caller('CALL p_load(:lv_day, 20240131, :lt_keys, lt_rows, lv_total, lv_count);'), { targetPlatforms: ['cloud'] }), []);
});

test('HANA-LINT-410: which calls are checked', () => {
  const body = 'CALL p_load(1);';
  assert.equal(spans(caller(body)).length, 1);
  // A call written without CALL.
  assert.deepEqual(spans(['CREATE PROCEDURE app.p_q (IN a INT) AS BEGIN', 'END;', 'DO BEGIN', '  app.p_q();', 'END;'].join('\n')), ['p_q']);
  // Schemas: the same on both sides, or none on both.
  const qualified = (decl: string, call: string): string[] =>
    spans([`CREATE PROCEDURE ${decl} (IN a INT) AS BEGIN`, 'END;', 'DO BEGIN', `  CALL ${call}();`, 'END;'].join('\n'));
  assert.deepEqual(qualified('app.p_q', 'app.p_q'), ['p_q']);
  assert.deepEqual(qualified('app.p_q', 'APP.P_Q'), ['P_Q']);
  assert.deepEqual(qualified('app.p_q', 'other.p_q'), []);
  assert.deepEqual(qualified('app.p_q', 'p_q'), []);
  assert.deepEqual(qualified('p_q', 'app.p_q'), []);
  assert.deepEqual(qualified('"p_q"', 'p_q'), []);
  assert.deepEqual(qualified('"P_Q"', 'p_q'), ['p_q']);

  // Another file, a function, a library member, two procedures of one name.
  assert.deepEqual(spans(['DO BEGIN', '  CALL p_other(1, 2, 3);', 'END;'].join('\n')), []);
  assert.deepEqual(spans(['CREATE FUNCTION f_one (a INT) RETURNS r INT AS BEGIN', '  r = :a;', 'END;', 'DO BEGIN', '  CALL f_one();', 'END;'].join('\n')), []);
  const library = ['CREATE LIBRARY lib AS BEGIN', '  PUBLIC PROCEDURE p_mem (IN a INT) AS BEGIN', '  END;', 'END;', 'DO BEGIN', '  CALL lib:p_mem();', 'END;'].join('\n');
  assert.deepEqual(spans(library), []);
  const twice = ['CREATE PROCEDURE a.p_two (IN x INT) AS BEGIN', 'END;', 'CREATE PROCEDURE a.p_two AS BEGIN', 'END;', 'DO BEGIN', '  CALL a.p_two();', 'END;'].join('\n');
  assert.deepEqual(spans(twice), []);
  // A parameter list with a name twice, a call with an empty argument, a top-level CALL outside a routine.
  assert.deepEqual(spans(['CREATE PROCEDURE p_dup (IN a INT, IN a INT) AS BEGIN', 'END;', 'DO BEGIN', '  CALL p_dup();', 'END;'].join('\n')), []);
  assert.deepEqual(spans(caller('CALL p_load(1, , 2);')), []);
  assert.deepEqual(spans(`${LOAD}\nCALL p_load(1);`), []);
  // Conditional compilation in the caller or in the procedure.
  assert.deepEqual(spans(caller('##IF debug', 'CALL p_load(1);', '##END IF')), []);
  // A recursive call is checked.
  assert.deepEqual(spans(['CREATE PROCEDURE p_rec (IN n INT) AS BEGIN', '  IF :n > 0 THEN', '    CALL p_rec();', '  END IF;', 'END;'].join('\n')), ['p_rec']);
});

test('HANA-LINT-410: HDI procedures, the syntax switch, rule settings and suppression', () => {
  const hdi = ['PROCEDURE "app.db::p_rec" (IN iv_n INTEGER)', '  LANGUAGE SQLSCRIPT AS', 'BEGIN', '  CALL "app.db::p_rec"(:iv_n, 1);', 'END'].join('\n');
  assert.deepEqual(calls(hdi, {}, 'hdbprocedure'), ['1: "app.db::p_rec" has 1 parameter, and this call passes 2 arguments.']);

  const text = caller('CALL p_load(1);');
  assert.equal(findings(text)[0].severity, 'error');
  assert.deepEqual(findings(text, { syntax: false }), []);
  assert.deepEqual(findings(text, { rules: { [RULE]: 'off' } }), []);
  assert.deepEqual(findings(text, { rules: { [RULE]: 'warning' } }).map((d) => d.severity), ['warning']);
  assert.deepEqual(findings(text.replace('  CALL', `  -- hanasql-analyze-disable-next-line ${RULE}\n  CALL`)), []);
});

test('HANA-LINT-410: the conformance fixtures are silent', () => {
  const dir = path.join(__dirname, '..', '..', 'test', 'fixtures', 'conformance');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql'))) {
    assert.deepEqual(calls(fs.readFileSync(path.join(dir, file), 'utf8')), [], file);
  }
});
