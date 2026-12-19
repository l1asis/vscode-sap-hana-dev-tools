/**
 * Calls of procedures of other files through the workspace schema index (`docs/specs/diagnostics/type-rules.md`
 * §11.2, `docs/specs/diagnostics/workspace-index.md` §4.4): `HANA-LINT-410`, `HANA-LINT-401` – `403`, `HANA-LINT-407`
 * `HANA-LINT-004`, `007` and `008` with the caller and the callee in separate files, library members included.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent, extractSchemaObjects } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex } from '../src/analyzer/schema-index';
import type { AnalyzerOptions } from '../src/analyzer/types';

const ROOT = 'mem://ws';
const CALLER = `${ROOT}/src/p_main.hdbprocedure`;

/** An index of `files`: path -> [language, text]. */
function indexOf(files: Record<string, [string, string]>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [p, [languageId, text]] of Object.entries(files)) {
    index.set(`${ROOT}/${p}`, extractSchemaContent({ text, languageId, file: `${ROOT}/${p}`, root: ROOT, path: p }));
  }
  return index;
}

const LOAD = [
  'PROCEDURE "app::p_load" (IN iv_id INTEGER, IN iv_from DATE DEFAULT CURRENT_DATE,',
  '  OUT et_rows TABLE (id INTEGER, amount DECIMAL(15, 2)), OUT ev_total DECIMAL(15, 2), INOUT cv_count INTEGER)',
  'LANGUAGE SQLSCRIPT AS BEGIN',
  '  et_rows = SELECT id, amount FROM orders WHERE id = :iv_id;',
  '  ev_total = 0;',
  'END',
].join('\n');

const PLAIN = 'PROCEDURE p_plain (IN it_src TABLE (id INTEGER), OUT et_out TABLE (id INTEGER), OUT ev_n INTEGER) AS BEGIN\n  et_out = SELECT * FROM :it_src;\nEND';

const UTIL = [
  'LIBRARY "app::util" LANGUAGE SQLSCRIPT AS BEGIN',
  '  PUBLIC PROCEDURE get_rows (IN iv_n INTEGER, OUT et_rows TABLE (id INTEGER)) AS BEGIN',
  '    et_rows = SELECT 1 AS id FROM dummy;',
  '  END;',
  '  PRIVATE PROCEDURE hidden (IN iv_n INTEGER) AS BEGIN',
  '  END;',
  '  PUBLIC FUNCTION twice (iv_n INTEGER) RETURNS rv INTEGER AS BEGIN',
  '    rv = :iv_n * 2;',
  '  END;',
  'END',
].join('\n');

const FILES: Record<string, [string, string]> = {
  'src/p_load.hdbprocedure': ['hdbprocedure', LOAD],
  'src/p_plain.hdbprocedure': ['hdbprocedure', PLAIN],
  'src/util.hdblibrary': ['hdblibrary', UTIL],
  'src/f_rate.hdbfunction': ['hdbfunction', 'FUNCTION "app::f_rate" (IN iv_x INTEGER) RETURNS rv INTEGER AS BEGIN\n  rv = 1;\nEND'],
  'src/syn.hdbsynonym': [
    'hdbsynonym',
    JSON.stringify({
      'app::p_alias': { target: { object: 'app::p_load' } },
      'app::p_remote': { target: { object: 'P_LOAD', schema: 'OTHER', database: 'DB2' } },
      'app::p_missing': { target: { object: 'app::p_gone' } },
    }),
  ],
};

/** A caller procedure of its own file, whose body is `body`. */
function caller(...body: string[]): string {
  return [
    'PROCEDURE "app::p_main" (IN iv_id INTEGER, IN iv_rate DECIMAL(5, 2))',
    'LANGUAGE SQLSCRIPT AS BEGIN',
    '  USING "app::util" AS u;',
    '  DECLARE lc_max CONSTANT INTEGER = 10;',
    '  DECLARE lv_total DECIMAL(15, 2);',
    '  DECLARE lv_count INTEGER = 0;',
    '  DECLARE lv_day DATE;',
    '  DECLARE lv_time TIME;',
    '  DECLARE lt_keys TABLE (id INTEGER);',
    ...body.map((line) => `  ${line}`),
    'END',
  ].join('\n');
}

function findings(text: string, rule: string, options: Partial<AnalyzerOptions> = {}, languageId = 'hdbprocedure'): string[] {
  return analyzeDocument({ languageId, text, options })
    .filter((d) => d.ruleId === rule)
    .sort((a, b) => a.start - b.start)
    .map((d) => `${text.slice(d.start, d.end)}: ${d.message}`);
}

const withIndex = (index = indexOf(FILES)): Partial<AnalyzerOptions> => ({ schemaIndex: index, schemaIndexFile: CALLER });

// ---------------------------------------------------------------------------
// HANA-LINT-410
// ---------------------------------------------------------------------------

test('HANA-LINT-410: a procedure of another file, through the index', () => {
  const text = caller(
    'CALL "app::p_load"(:iv_id, :lv_day, lt_rows);',
    'CALL "app::p_load"(:iv_id, :lv_day, lt_rows, lv_total, lv_count, 1);',
    'CALL "app::p_load"(iv_id => 1, iv_from => :lv_time, et_rows => lt_rows, ev_total => lv_total, cv_count => lv_count);',
    'CALL "app::p_load"(iv_id => 1, iv_to => 2, et_rows => lt_rows, ev_total => lv_total, cv_count => lv_count);',
    'CALL "app::p_load"(:lt_keys, :lv_day, lt_rows, 0, lv_count);'
  );
  assert.deepEqual(findings(text, 'HANA-LINT-410', withIndex()), [
    `"app::p_load": "app::p_load" needs a value for 'ev_total' and 'cv_count': the parameters have no default.`,
    '1: "app::p_load" has 5 parameters, and this call passes 6 arguments.',
    "lv_time: Cannot pass a TIME value to parameter 'iv_from' of \"app::p_load\", which is declared as DATE: SAP HANA does not convert TIME to DATE.",
    `iv_to: "app::p_load" has no parameter 'iv_to'.`,
    "lt_keys: 'lt_keys' is a table variable, and parameter 'iv_id' of \"app::p_load\" takes a scalar value (INTEGER).",
    `0: OUT parameter 'ev_total' of "app::p_load" needs a variable that receives its value, not 0.`,
  ]);
  // Calls that fit.
  const fits = caller(
    'CALL "app::p_load"(:iv_id, :lv_day, lt_rows, lv_total, lv_count);',
    'CALL "app::p_load"(iv_id => :iv_id, et_rows => lt_rows, ev_total => lv_total, cv_count => lv_count);',
    'CALL p_plain(:lt_keys, lt_out, lv_count);'
  );
  assert.deepEqual(findings(fits, 'HANA-LINT-410', withIndex()), []);
});

test('HANA-LINT-410: without the index, a procedure of another file is unknown', () => {
  const text = caller('CALL "app::p_load"(:iv_id);', 'CALL u:get_rows(1);');
  assert.deepEqual(findings(text, 'HANA-LINT-410'), []);
  assert.equal(findings(text, 'HANA-LINT-410', withIndex()).length, 2);
});

test('HANA-LINT-410: through synonyms; an unresolved synonym is unknown', () => {
  const text = caller('CALL "app::p_alias"(:iv_id);', 'CALL "app::p_remote"(:iv_id);', 'CALL "app::p_missing"(:iv_id);');
  assert.deepEqual(findings(text, 'HANA-LINT-410', withIndex()), [
    `"app::p_alias": "app::p_alias" needs a value for 'et_rows', 'ev_total' and 'cv_count': the parameters have no default.`,
  ]);
});

test('HANA-LINT-410: library members by alias, by name and with a schema; PRIVATE members and functions are silent', () => {
  const text = caller(
    'CALL u:get_rows(1);',
    'CALL "app::util":get_rows(1, lt_rows, 3);',
    'CALL u:get_rows(iv_count => 1, et_rows => lt_rows);',
    'CALL u:hidden(1, 2);',
    'CALL u:twice(1, 2);',
    'CALL u:nothing(1, 2);',
    'CALL u:get_rows(:lv_count, lt_rows);'
  );
  assert.deepEqual(findings(text, 'HANA-LINT-410', withIndex()), [
    "u:get_rows: u:get_rows needs a value for 'et_rows': the parameter has no default.",
    '3: "app::util":get_rows has 2 parameters, and this call passes 3 arguments.',
    "u:get_rows: u:get_rows needs a value for 'iv_n': the parameter has no default.",
    "iv_count: u:get_rows has no parameter 'iv_count'.",
  ]);

  // A library with a schema: the index object has none, so the reference does not match.
  const schema = caller('CALL s."app::util":get_rows(1);');
  assert.deepEqual(findings(schema, 'HANA-LINT-410', withIndex()), []);
  const files = { ...FILES, 'src/util.hdblibrary': ['hdblibrary', UTIL.replace('LIBRARY "app::util"', 'LIBRARY s."app::util"')] as [string, string] };
  assert.deepEqual(findings(schema, 'HANA-LINT-410', withIndex(indexOf(files))), [
    `"app::util":get_rows: "app::util":get_rows needs a value for 'et_rows': the parameter has no default.`,
  ]);
});

test('HANA-LINT-410: a library of the file itself and calls inside a library body are not read from the index', () => {
  const sql = [
    'CREATE LIBRARY "app::util" LANGUAGE SQLSCRIPT AS BEGIN',
    '  PUBLIC PROCEDURE get_rows (IN iv_n INTEGER, IN iv_m INTEGER) AS BEGIN',
    '  END;',
    'END;',
    'DO BEGIN',
    '  USING "app::util" AS u;',
    '  CALL u:get_rows(1);',
    'END;',
  ].join('\n');
  assert.deepEqual(findings(sql, 'HANA-LINT-410', withIndex(), 'hanasql'), []);
  const member = UTIL.replace('    et_rows = SELECT 1 AS id FROM dummy;', '    CALL "app::p_load"(1);\n    et_rows = SELECT 1 AS id FROM dummy;');
  assert.deepEqual(findings(member, 'HANA-LINT-410', withIndex(), 'hdblibrary'), []);
});

test('HANA-LINT-410: one object, or several with one signature; different signatures are unknown', () => {
  const text = caller('CALL "app::p_load"(:iv_id);');
  const same = indexOf({ ...FILES, 'other/p_load.hdbprocedure': ['hdbprocedure', LOAD] });
  assert.equal(findings(text, 'HANA-LINT-410', withIndex(same)).length, 1);
  const other = LOAD.replace('IN iv_id INTEGER, ', 'IN iv_id INTEGER, IN iv_extra INTEGER, ');
  const differ = indexOf({ ...FILES, 'other/p_load.hdbprocedure': ['hdbprocedure', other] });
  assert.deepEqual(findings(text, 'HANA-LINT-410', withIndex(differ)), []);
});

test('HANA-LINT-410: a parameter list the index cannot read in full, and a function, are unknown', () => {
  const text = caller('CALL "app::p_load"(:iv_id);', 'CALL "app::f_rate"(1, 2);');
  const lists = [
    LOAD.replace('IN iv_id INTEGER,', 'IN iv_id INTEGER, ##IF HANA_CLOUD IN iv_x INT, ##ENDIF'),
    LOAD.replace('IN iv_id INTEGER,', 'IN iv_id INTEGER, IN iv_id INTEGER,'),
    LOAD.replace('IN iv_id INTEGER,', 'IN iv_id INTEGER, 42,'),
  ];
  for (const list of lists) {
    const index = indexOf({ ...FILES, 'src/p_load.hdbprocedure': ['hdbprocedure', list] });
    assert.deepEqual(findings(text, 'HANA-LINT-410', withIndex(index)), [], list);
  }
});

test('HANA-LINT-410: a procedure of the file comes first; the index copy of the analyzed file is not read', () => {
  const sql = [
    'CREATE PROCEDURE "app::p_load" (IN iv_id INTEGER) AS BEGIN',
    'END;',
    'DO BEGIN',
    '  CALL "app::p_load"(1);',
    '  CALL "app::p_load"(1, 2);',
    'END;',
  ].join('\n');
  assert.deepEqual(findings(sql, 'HANA-LINT-410', withIndex(), 'hanasql'), ['2: "app::p_load" has 1 parameter, and this call passes 2 arguments.']);
  // A call with a schema of a procedure the file declares without one stays unknown, also when the index has it.
  const schema = sql.replace('CALL "app::p_load"(1, 2);', 'CALL s."app::p_load"(1, 2);');
  assert.deepEqual(findings(schema, 'HANA-LINT-410', withIndex(), 'hanasql'), []);

  // The index still holds an older version of the analyzed file, with a procedure the text no longer declares.
  const stale = indexOf({ ...FILES, 'src/p_main.hdbprocedure': ['hdbprocedure', 'PROCEDURE "app::p_old" (IN a INTEGER) AS BEGIN\nEND'] });
  const text = caller('CALL "app::p_old"(1, 2);');
  assert.deepEqual(findings(text, 'HANA-LINT-410', withIndex(stale)), []);
  assert.equal(findings(text, 'HANA-LINT-410', { schemaIndex: stale }).length, 1);
});

// ---------------------------------------------------------------------------
// HANA-LINT-410: top-level calls of a script (type-rules.md §11.5)
// ---------------------------------------------------------------------------

const SCRIPT = `${ROOT}/scripts/check.sql`;
/** The findings of `lines` as an `.sql` script, with the index (or `index` `null`: without it). */
function scriptFindings(lines: readonly string[], index: SchemaIndex | null = indexOf(FILES)): string[] {
  return findings(lines.join('\n'), 'HANA-LINT-410', index ? { schemaIndex: index, schemaIndexFile: SCRIPT } : {}, 'hanasql');
}

test('HANA-LINT-410: top-level calls of a script, through the index', () => {
  const lines = [
    'CALL "app::p_load"(iv_key => 1, et_rows => ?, ev_total => ?, cv_count => ?);',
    'CALL "app::p_load"(1, CURRENT_DATE, ?, ?, ?, 6);',
    'CALL "app::p_load"(iv_id => 1, iv_id => 2, et_rows => ?, ev_total => ?, cv_count => ?);',
    'CALL "app::p_load"(1, CURRENT_DATE, 0, ?, 5 + 1);',
    'CALL "app::p_load"(1, CURRENT_TIME, ?, ?, ?);',
    "CALL p_plain('orders', ?, ?);",
    'CALL "app::util":get_rows(1);',
    'CALL "app::p_alias"(1);',
  ];
  assert.deepEqual(scriptFindings(lines), [
    `"app::p_load": "app::p_load" needs a value for 'iv_id': the parameter has no default.`,
    `iv_key: "app::p_load" has no parameter 'iv_key'.`,
    '6: "app::p_load" has 5 parameters, and this call passes 6 arguments.',
    `iv_id: 'iv_id' is given twice in this call of "app::p_load".`,
    `0: OUT parameter 'et_rows' of "app::p_load" needs a parameter marker (?) that receives its value, not 0.`,
    `5 + 1: INOUT parameter 'cv_count' of "app::p_load" needs a parameter marker (?) that receives its value, not 5 + 1.`,
    `CURRENT_TIME: Cannot pass a TIME value to parameter 'iv_from' of "app::p_load", which is declared as DATE: SAP HANA does not convert TIME to DATE.`,
    `'orders': This argument is a scalar value (VARCHAR(6)), and parameter 'it_src' of p_plain takes a table.`,
    `"app::util":get_rows: "app::util":get_rows needs a value for 'et_rows': the parameter has no default.`,
    `"app::p_alias": "app::p_alias" needs a value for 'et_rows', 'ev_total' and 'cv_count': the parameters have no default.`,
  ]);
  // Without the index, and in a file that is no script, the same calls are silent.
  assert.deepEqual(scriptFindings(lines, null), []);
  assert.deepEqual(findings(lines.join('\n'), 'HANA-LINT-410', withIndex()), []);
});

test('HANA-LINT-410: what a client passes at the top level is not checked', () => {
  const lines = [
    // parameter markers, defaults left out, a table for an IN table parameter
    'CALL "app::p_load"(?, ?, ?, ?, ?);',
    'CALL "app::p_load"(iv_id => 1, et_rows => ?, ev_total => ?, cv_count => ?);',
    'CALL p_plain(orders, ?, ?);',
    'CALL p_plain("ORDERS", ?, ?);',
    // named parameters of a client, names for the outputs, NULL with WITH OVERVIEW
    'CALL "app::p_load"(:id, :day, :rows, :total, :count);',
    'CALL p_plain(orders, out_rows, ?) WITH OVERVIEW;',
    'CALL p_plain(orders, NULL, ?) WITH OVERVIEW;',
    'CALL "app::p_load"(1, NULL, ?, ?, ?) WITH HINT (NO_INLINE);',
    // placeholders of a client, which may stand for several arguments
    'CALL "app::p_load"(&id, ?, ?, ?);',
    'CALL "app::p_load"(&&id);',
    'CALL "app::p_load"(&1, &2);',
    'CALL "app::p_load"(${id});',
    'CALL &proc(1);',
    // left to the syntax check: an empty argument
    'CALL "app::p_load"(1, , ?, ?, ?, ?);',
    'CALL "app::p_load"(1, ?, ?, ?, );',
    // unknown callees: no object, a function, a PRIVATE member, an unresolved synonym
    'CALL p_nowhere(1);',
    'CALL "app::f_rate"(1, 2);',
    'CALL "app::util":hidden(1, 2);',
    'CALL "app::p_missing"(1);',
    // names in strings and comments
    "SELECT 'CALL \"app::p_load\"(1);' FROM dummy;",
    '-- CALL "app::p_load"(1);',
  ];
  assert.deepEqual(scriptFindings(lines), []);
  // Negative: the same file reports a call that does not fit, and NULL without WITH OVERVIEW.
  assert.deepEqual(scriptFindings([...lines, 'CALL p_plain(orders, NULL, ?);']), [
    `NULL: OUT parameter 'et_out' of p_plain needs a parameter marker (?) that receives its value, not NULL.`,
  ]);
});

test('HANA-LINT-410: a procedure that the script creates, alters, drops or renames is not checked at the top level', () => {
  const call = 'CALL "app::p_load"(1);';
  const changes = [
    'CREATE PROCEDURE "app::p_load" (IN iv_id INTEGER) AS BEGIN\nEND;',
    'CREATE OR REPLACE PROCEDURE s."app::p_load" (IN iv_id INTEGER) AS BEGIN\nEND;',
    'DROP PROCEDURE "app::p_load";',
    'ALTER PROCEDURE "APP::P_LOAD" RECOMPILE;',
    'CREATE PUBLIC SYNONYM "app::p_load" FOR other_p;',
    'DO BEGIN\n  EXEC \'DROP PROCEDURE "app::p_load"\';\nEND;',
  ];
  for (const change of changes) {
    assert.deepEqual(scriptFindings([change, call]), [], change);
    assert.deepEqual(scriptFindings([call, change]), [], change);
  }
  // A library that the script creates.
  assert.deepEqual(scriptFindings(['CREATE LIBRARY "app::util" AS BEGIN\nEND;', 'CALL "app::util":get_rows(1);']), []);
  // Negative: another name changes nothing; a DO block of the script is checked as a routine (§11.2).
  assert.equal(scriptFindings(['DROP PROCEDURE p_other;', call]).length, 1);
  assert.deepEqual(scriptFindings(['DO BEGIN', '  CALL "app::p_load"(1);', 'END;']), [
    `"app::p_load": "app::p_load" needs a value for 'et_rows', 'ev_total' and 'cv_count': the parameters have no default.`,
  ]);
});

test('HANA-LINT-410: after SET SCHEMA, a name without a schema stands for an object of that schema', () => {
  const index = indexOf({
    ...FILES,
    'scripts/a.sql': ['hanasql', 'SET SCHEMA A;\nCREATE PROCEDURE p_two (IN x INTEGER) AS BEGIN\nEND;'],
    'scripts/b.sql': ['hanasql', 'SET SCHEMA B;\nCREATE PROCEDURE p_two (IN x INTEGER, IN y INTEGER) AS BEGIN\nEND;'],
  });
  // Two signatures: unknown, until SET SCHEMA picks one.
  assert.deepEqual(scriptFindings(['CALL p_two(1, 2, 3);'], index), []);
  assert.deepEqual(scriptFindings(['SET SCHEMA A;', 'CALL p_two(1, 2, 3);', 'SET SCHEMA C;', 'CALL p_two(1, 2, 3);'], index), [
    '2, 3: p_two has 1 parameter, and this call passes 3 arguments.',
  ]);
  assert.deepEqual(scriptFindings(['SET SCHEMA A;', 'CALL B.p_two(1);'], index), [`p_two: p_two needs a value for 'y': the parameter has no default.`]);
  // An HDI object has no schema: it may be in any one.
  assert.deepEqual(scriptFindings(['SET SCHEMA "MY_CONTAINER";', 'CALL "app::p_load"(1);'], index).length, 1);
});

// ---------------------------------------------------------------------------
// HANA-LINT-401 – 403, 008, 407
// ---------------------------------------------------------------------------

test('HANA-LINT-401 and 403: a CALL output of a procedure of another file is a write', () => {
  const text = caller('CALL "app::p_load"(:iv_id, :lv_day, lt_rows, iv_rate, lc_max);', 'CALL "app::p_load"(iv_id, iv_from => lv_day, et_rows => lt_rows, ev_total => lv_total, cv_count => lv_count);');
  const options = { ...withIndex(), rules: { 'HANA-LINT-403': 'hint' as const } };
  assert.deepEqual(findings(text, 'HANA-LINT-401', options), ["lc_max: Cannot write to constant 'lc_max': a CONSTANT keeps the value of its declaration."]);
  assert.deepEqual(findings(text, 'HANA-LINT-403', options).map((f) => f.split(':')[0]), ['iv_rate']);
  // Without the index the mode is unknown: no write.
  assert.deepEqual(findings(text, 'HANA-LINT-401', { rules: { 'HANA-LINT-403': 'hint' } }), []);
  assert.deepEqual(findings(text, 'HANA-LINT-403', { rules: { 'HANA-LINT-403': 'hint' } }), []);
  // A library member output is a write too.
  assert.deepEqual(findings(caller('CALL u:get_rows(1, lc_max);'), 'HANA-LINT-401', withIndex()).length, 1);
});

test('HANA-LINT-008: a bare name for an IN parameter of a procedure of another file', () => {
  const text = caller('CALL "app::p_load"(iv_id, lv_day, lt_rows, lv_total, lv_count);', 'CALL u:get_rows(lv_count, lt_rows);');
  assert.deepEqual(findings(text, 'HANA-LINT-008', withIndex()).map((f) => f.split(':')[0]), ['iv_id', 'lv_day', 'lv_count']);
  assert.deepEqual(findings(text, 'HANA-LINT-008'), []);
});

test('HANA-LINT-004: a CALL argument :<name> for an output of a procedure of another file', () => {
  const text = [
    'PROCEDURE "app::p_main" (OUT ov_total DECIMAL(15, 2)) LANGUAGE SQLSCRIPT AS BEGIN',
    '  USING "app::util" AS u;',
    '  DECLARE lv_from DATE;',
    '  DECLARE lv_total DECIMAL(15, 2);',
    '  DECLARE lv_count INTEGER;',
    '  DECLARE lv_sum DECIMAL(15, 2);',
    '  DECLARE lv_seen INTEGER;',
    '  DECLARE lv_n INTEGER;',
    '  CALL "app::p_load"(1, :lv_from, lt_rows, :lv_total, :lv_count);',
    '  CALL "app::p_load"(iv_id => 1, et_rows => lt_rows, ev_total => :lv_sum, cv_count => :lv_seen);',
    '  CALL u:get_rows(:lv_n, lt_more);',
    '  ov_total = :lv_total + :lv_sum + :lv_count + :lv_seen;',
    'END',
  ].join('\n');
  const names = (options: Partial<AnalyzerOptions> = {}) => findings(text, 'HANA-LINT-004', options).map((f) => f.split(':')[0]);
  // IN parameters, by position and of a library member, read the variable; OUT and INOUT, by position and by name, write it.
  assert.deepEqual(names(withIndex()), ['lv_from', 'lv_n']);
  // Without the index the callees are not known: every whole argument may bind an output.
  assert.deepEqual(names(), []);

  // The callee's file changes the mode of a parameter: its name is announced, and the caller analyzed again sees it.
  const changed = LOAD.replace('INOUT cv_count', 'IN cv_count');
  const content = (t: string) => extractSchemaContent({ text: t, languageId: 'hdbprocedure', file: 'f', root: '', path: 'f' });
  assert.deepEqual([...changedSignatureNames(content(LOAD), content(changed))], ['p_load']);
  const index = indexOf({ ...FILES, 'src/p_load.hdbprocedure': ['hdbprocedure', changed] });
  assert.deepEqual(names(withIndex(index)), ['lv_from', 'lv_count', 'lv_seen', 'lv_n']);
});

test('HANA-LINT-007: an output passed as :<name> to an IN parameter of a procedure of another file', () => {
  const text = [
    'PROCEDURE "app::p_main" (OUT ot_keys TABLE (id INTEGER), OUT ov_id INTEGER, OUT ov_total DECIMAL(15, 2),',
    '  OUT ov_count INTEGER, OUT ov_n INTEGER) LANGUAGE SQLSCRIPT AS BEGIN',
    '  USING "app::util" AS u;',
    '  CALL p_plain(:ot_keys, lt_out, lv_n);',
    '  CALL "app::p_load"(iv_id => :ov_id, et_rows => lt_rows, ev_total => :ov_total, cv_count => :ov_count);',
    '  CALL u:get_rows(:ov_n, lt_more);',
    'END',
  ].join('\n');
  const names = (options: Partial<AnalyzerOptions> = {}) => findings(text, 'HANA-LINT-007', options).map((f) => f.split(':')[0]);
  // IN parameters, by position, by name and of a library member, read the output; OUT and INOUT write it.
  assert.deepEqual(names(withIndex()), ['ot_keys', 'ov_id', 'ov_n']);
  // Without the index the callees are not known: every whole argument may bind an output.
  assert.deepEqual(names(), []);
  // The callee's file changes INOUT to IN: the caller analyzed again reports the output it passes there.
  const index = indexOf({ ...FILES, 'src/p_load.hdbprocedure': ['hdbprocedure', LOAD.replace('INOUT cv_count', 'IN cv_count')] });
  assert.deepEqual(names(withIndex(index)), ['ot_keys', 'ov_id', 'ov_count', 'ov_n']);
});

test('HANA-LINT-004 / 007: a bare argument for an IN parameter of a procedure of another file', () => {
  const text = [
    'PROCEDURE "app::p_main" (OUT ot_keys TABLE (id INTEGER), OUT ov_id INTEGER, OUT ov_total DECIMAL(15, 2),',
    '  OUT ov_count INTEGER, OUT ov_n INTEGER) LANGUAGE SQLSCRIPT AS BEGIN',
    '  USING "app::util" AS u;',
    '  DECLARE lv_day DATE;',
    '  DECLARE lv_k INTEGER;',
    '  CALL p_plain(ot_keys, lt_out, lv_n);',
    '  CALL "app::p_load"(iv_id => ov_id, iv_from => lv_day, et_rows => lt_rows, ev_total => ov_total, cv_count => ov_count);',
    '  CALL u:get_rows(ov_n, lt_more);',
    '  CALL u:get_rows(lv_k, lt_next);',
    'END',
  ].join('\n');
  const names = (options: Partial<AnalyzerOptions> = {}) =>
    ['HANA-LINT-004', 'HANA-LINT-007'].flatMap((rule) => findings(text, rule, options).map((f) => `${rule.slice(-3)} ${f.split(':')[0]}`));
  // IN parameters, by position, by name and of a library member, only read; OUT and INOUT write.
  assert.deepEqual(names(withIndex()), ['004 lv_day', '004 lv_k', '007 ot_keys', '007 ov_id', '007 ov_n']);
  // Without the index the callees are not known: every whole argument may bind an output.
  assert.deepEqual(names(), []);
  // The callee's file changes INOUT to IN: the caller analyzed again reports the output it passes there.
  const index = indexOf({ ...FILES, 'src/p_load.hdbprocedure': ['hdbprocedure', LOAD.replace('INOUT cv_count', 'IN cv_count')] });
  assert.deepEqual(names(withIndex(index)), ['004 lv_day', '004 lv_k', '007 ot_keys', '007 ov_id', '007 ov_count', '007 ov_n']);
});

test('HANA-LINT-407: a name a CALL binds is a table only for an OUT table parameter', () => {
  // `t_src` names a table for the IN table parameter: it is no table variable, and `:t_src + 1` is not checked.
  const inParam = caller('CALL p_plain(t_src, lt_out, lv_count);', 'lv_count = :t_src + 1;');
  assert.deepEqual(findings(inParam, 'HANA-LINT-407', withIndex()), []);
  assert.equal(findings(inParam, 'HANA-LINT-407').length, 1, 'without the index the name is taken for a table variable');
  const outParam = caller('CALL p_plain(:lt_keys, lt_out, lv_count);', 'lv_count = :lt_out + 1;');
  assert.equal(findings(outParam, 'HANA-LINT-407', withIndex()).length, 1);
});

// ---------------------------------------------------------------------------
// The index: extraction and changes (workspace-index.md §2.3, §4.4)
// ---------------------------------------------------------------------------

test('index: parameter names as written, and lists that do not read in full', () => {
  const [o] = extractSchemaObjects({ text: LOAD, languageId: 'hdbprocedure', file: 'f', root: '', path: 'f' });
  assert.deepEqual(o.parameters?.map((p) => `${p.name} ${p.written}`), ['IV_ID iv_id', 'IV_FROM iv_from', 'ET_ROWS et_rows', 'EV_TOTAL ev_total', 'CV_COUNT cv_count']);
  assert.equal(o.parametersComplete, undefined);
  const read = (text: string, languageId = 'hdbprocedure') => extractSchemaObjects({ text, languageId, file: 'f', root: '', path: 'f' })[0];
  assert.equal(read('PROCEDURE p (IN a INT, 42) AS BEGIN\nEND').parametersComplete, false);
  assert.equal(read('PROCEDURE p (IN a INT, IN a INT) AS BEGIN\nEND').parametersComplete, false);
  assert.equal(read('PROCEDURE p (IN a INT ##IF X , IN b INT ##ENDIF) AS BEGIN\nEND').parametersComplete, false);
  assert.equal(read('PROCEDURE p AS BEGIN\nEND').parametersComplete, undefined);
  assert.equal(read('PROCEDURE "q"."p" ("x" INT) AS BEGIN\nEND').parameters?.[0].written, 'x');
  const lib = read(UTIL.replace('PRIVATE PROCEDURE hidden (IN iv_n INTEGER)', 'PRIVATE PROCEDURE hidden (IN iv_n)'), 'hdblibrary');
  assert.deepEqual(lib.members?.map((m) => `${m.name} ${m.parametersComplete ?? true}`), ['GET_ROWS true', 'HIDDEN false', 'TWICE true']);
});

test('index: the names whose signatures change, and the synonyms that lead to them', () => {
  const content = (text: string, languageId = 'hdbprocedure') => extractSchemaContent({ text, languageId, file: 'f', root: '', path: 'f' });
  const names = (a: ReturnType<typeof content> | undefined, b: ReturnType<typeof content> | undefined) => [...changedSignatureNames(a, b)].sort();
  const load = content(LOAD);
  assert.deepEqual(names(undefined, load), ['p_load']);
  assert.deepEqual(names(load, undefined), ['p_load']);
  // A change in the body, or in the white space of the header, leaves the signature as it is.
  assert.deepEqual(names(load, content(LOAD.replace('ev_total = 0;', 'ev_total = 1;'))), []);
  assert.deepEqual(names(load, content(`-- note\n${LOAD}`)), []);
  assert.deepEqual(names(load, content(LOAD.replace('DEFAULT CURRENT_DATE', ''))), ['p_load']);
  // A library: its name and the members that change; moving a member's body does not count.
  const util = content(UTIL, 'hdblibrary');
  assert.deepEqual(names(util, content(UTIL.replace('IN iv_n INTEGER, OUT', 'IN iv_n BIGINT, OUT'), 'hdblibrary')), ['GET_ROWS', 'util']);
  assert.deepEqual(names(util, content(UTIL.replace('SELECT 1 AS id', 'SELECT 1   AS id'), 'hdblibrary')), []);
  // Synonyms and configurations.
  const syn = content(FILES['src/syn.hdbsynonym'][1], 'hdbsynonym');
  assert.deepEqual(names(syn, undefined), ['p_alias', 'p_missing', 'p_remote']);
  // A sequence that appears: a reference by its name now has a kind. Its options do not count.
  const sequence = content('SEQUENCE order_no START WITH 1', 'hdbsequence');
  assert.deepEqual(names(undefined, sequence), ['ORDER_NO']);
  assert.deepEqual(names(sequence, content('SEQUENCE order_no START WITH 9', 'hdbsequence')), []);

  const index = indexOf(FILES);
  assert.deepEqual([...index.withSynonymsOf(new Set(['p_load']))].sort(), ['p_alias', 'p_load']);
  const v = index.version;
  index.set('x', content(LOAD));
  assert.notEqual(index.version, v);
});
