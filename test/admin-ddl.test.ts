/**
 * User group DDL and EXPLAIN PLAN in the consuming clause parser (`docs/specs/grammars/sql-sqlscript.md` §4.13),
 * and the narrowed `SET` assignment context of the operator heuristic (`HANA-SYN-024`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, DEFAULT_ANALYZER_OPTIONS, type AnalyzerDiagnostic } from '../src/analyzer/types';

function syntaxDiags(text: string, languageId = 'hanasql'): AnalyzerDiagnostic[] {
  return analyzeDocument({
    languageId,
    text,
    options: { ...DEFAULT_ANALYZER_OPTIONS, security: false, performance: false, migration: false, calculationView: false, syntax: true },
  }).filter((d) => d.category === 'syntax');
}

const blamed = (src: string): string[] => syntaxDiags(src).map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}`);

test('usergroup and EXPLAIN PLAN: valid statements stay free of syntax diagnostics', () => {
  const valid = [
    "CREATE USERGROUP analysts CONNECT RESTRICTION (lan_only IP ('10.20.0.0/16') APPLICATION ('reporting_app'));",
    "CREATE USERGROUP auditors SET PARAMETER 'minimal_password_length' = '12', 'force_first_password_change' = 'TRUE' ENABLE PARAMETER SET 'password policy';",
    "CREATE USERGROUP g NO GRANT TO CREATOR DISABLE CLIENT CONNECT CONNECT RESTRICTION r1 AUTHENTICATION ('password', 'saml') IP '1.2.3.4';",
    'CREATE USERGROUP g DISABLE USER ADMIN NO GRANT TO CREATOR;',
    "ALTER USERGROUP g ADD CONNECT RESTRICTION (\"jumphost\" IP ('1.2.3.4'), r2 IP ('9.9.9.9', '8.8.8.8') APPLICATION DENY ('hdbsql'));",
    'ALTER USERGROUP g ENABLE CONNECT RESTRICTION r1, r2;',
    'ALTER USERGROUP g DISABLE CONNECT RESTRICTION ALL;',
    'ALTER USERGROUP g DROP CONNECT RESTRICTION r1;',
    "ALTER USERGROUP g DISABLE PARAMETER SET 'password policy';",
    "ALTER USERGROUP g CLEAR PARAMETER 'minimal_password_length';",
    'ALTER USERGROUP g ENABLE USER ADMIN;',
    "EXPLAIN PLAN SET STATEMENT_NAME = 'emp_scan' FOR SELECT * FROM employees;",
    'EXPLAIN PLAN FOR SELECT a FROM t WHERE b = 1;',
    "EXPLAIN RECOMPILED PLAN SET STATEMENT_NAME = 'x' FOR SELECT DISTINCT a FROM t WHERE b = ?;",
    "EXPLAIN PLAN SET STATEMENT_NAME = 'p' FOR CALL proc_p1(1);",
    "EXPLAIN PLAN SET STATEMENT_NAME = 'MY_PLAN' FOR SQL PLAN CACHE ENTRY 12345678 VARIANT 2;",
  ];
  for (const src of valid) assert.deepEqual(blamed(src), [], src);
});

test('usergroup and EXPLAIN PLAN: missing commas, typos and stray tokens', () => {
  const cases: Array<[string, string, string]> = [
    ["CREATE USERGROUP g CONNECT RESTRICTION (r1 IP ('1.2.3.4') r2 APPLICATION ('a'));", 'HANA-SYN-023:r2', "Expected ',' before connect restriction 'r2'."],
    ["CREATE USERGROUP g SET PARAMETR 'a' = 'b';", 'HANA-SYN-021:PARAMETR', "Unknown keyword 'PARAMETR' after 'SET'. Did you mean 'PARAMETER'?"],
    ["CREATE USERGROUP g ENABLE PARAMETER SET 'password policy' junk;", 'HANA-SYN-042:junk', "Unexpected 'junk' after user group clause; expected 'ADD', 'ALTER', 'CLEAR', 'CONNECT', 'DISABLE', 'DROP', 'ENABLE', 'NO', 'SET', ';'."],
    ["EXPLAIN PLAN SET STATEMENT_NAME = 'x' FRO SELECT a FROM t;", 'HANA-SYN-021:FRO', "Unknown keyword 'FRO' after ''x''. Did you mean 'FOR'?"],
    ['EXPLAIN RECOMPLED PLAN FOR SELECT a FROM t;', 'HANA-SYN-021:RECOMPLED', "Unknown keyword 'RECOMPLED' after 'EXPLAIN'. Did you mean 'RECOMPILED'?"],
    ["EXPLAIN PLAN SETT STATEMENT_NAME = 'x' FOR SELECT a FROM t;", 'HANA-SYN-021:SETT', "Unknown keyword 'SETT' after 'PLAN'. Did you mean 'SET'?"],
    ["EXPLAIN PLAN SET STATEMENT_NAME = 'x' FOR SELECT a FROM t WHEREE b = 1;", 'HANA-SYN-021:WHEREE', "Unknown keyword 'WHEREE' after table reference 't'. Did you mean 'WHERE'?"],
  ];
  for (const [src, expected, message] of cases) {
    const d = syntaxDiags(src);
    assert.deepEqual(d.map((x) => `${x.ruleId}:${src.slice(x.start, x.end)}`), [expected], src);
    assert.equal(d[0].message, message);
    if (d[0].fixes.length) assert.deepEqual(blamed(applyTextEdits(src, d[0].fixes[0].edits)), [], `after the QuickFix: ${src}`);
  }
});

test('usergroup and EXPLAIN PLAN: a missing header keyword is HANA-SYN-025 on the committing word', () => {
  // [source, span, message, text after the preferred `Insert` QuickFix]
  const cases: Array<[string, string, string, string]> = [
    ["ALTER USERGROUP g SET 'k' = 'v';", 'SET', "Incomplete user group: missing 'PARAMETER' after 'SET'.", "ALTER USERGROUP g SET PARAMETER 'k' = 'v';"],
    ["ALTER USERGROUP g CLEAR 'k';", 'CLEAR', "Incomplete user group: missing 'PARAMETER' after 'CLEAR'.", "ALTER USERGROUP g CLEAR PARAMETER 'k';"],
    ['ALTER USERGROUP g ENABLE RESTRICTION ALL;', 'ENABLE', "Incomplete user group: missing 'CONNECT' after 'ENABLE'.", 'ALTER USERGROUP g ENABLE CONNECT RESTRICTION ALL;'],
    ["ALTER USERGROUP g ADD RESTRICTION r1 IP '1.2.3.4';", 'ADD', "Incomplete user group: missing 'CONNECT' after 'ADD'.", "ALTER USERGROUP g ADD CONNECT RESTRICTION r1 IP '1.2.3.4';"],
    ["EXPLAIN SET STATEMENT_NAME = 'x' FOR SELECT a FROM t;", 'EXPLAIN', "Incomplete EXPLAIN PLAN statement: missing 'PLAN' after 'EXPLAIN'.", "EXPLAIN PLAN SET STATEMENT_NAME = 'x' FOR SELECT a FROM t;"],
    ["EXPLAIN PLAN SET = 'x' FOR SELECT a FROM t;", 'SET', "Incomplete EXPLAIN PLAN statement: missing 'STATEMENT_NAME' after 'SET'.", "EXPLAIN PLAN SET STATEMENT_NAME = 'x' FOR SELECT a FROM t;"],
    ['EXPLAIN PLAN SELECT a FROM t;', 'PLAN', "Incomplete EXPLAIN PLAN statement: missing 'FOR' after 'PLAN'.", 'EXPLAIN PLAN FOR SELECT a FROM t;'],
    ["EXPLAIN PLAN SET STATEMENT_NAME = 'x' SELECT a FROM t;", "'x'", "Incomplete EXPLAIN PLAN statement: missing 'FOR' after ''x''.", "EXPLAIN PLAN SET STATEMENT_NAME = 'x' FOR SELECT a FROM t;"],
  ];
  for (const [src, span, message, fixed] of cases) {
    const d = syntaxDiags(src);
    assert.deepEqual(d.map((x) => `${x.ruleId}:${src.slice(x.start, x.end)}`), [`HANA-SYN-025:${span}`], src);
    assert.equal(d[0].message, message);
    assert.equal(d[0].fixes.length, 1, src);
    assert.equal(applyTextEdits(src, d[0].fixes[0].edits), fixed);
    assert.deepEqual(blamed(fixed), [], `after the QuickFix: ${src}`);
  }
  // `ENABLE` / `DISABLE` alone: a closed choice, each continuation offered, none preferred
  const [choice] = syntaxDiags('ALTER USERGROUP g DISABLE;');
  assert.equal(choice.message, "Incomplete user group: missing 'PARAMETER', 'CLIENT', 'USER' or 'CONNECT' after 'DISABLE'.");
  assert.deepEqual(
    choice.fixes.map((f) => `${f.title}${f.isPreferred ? ' *' : ''}`),
    ["Insert 'PARAMETER'", "Insert 'CLIENT'", "Insert 'USER'", "Insert 'CONNECT'"]
  );
});

test('HANA-SYN-025: a statement on a new line after a user group is a missing semicolon', () => {
  // [source, text after `Insert ';'`]
  const cases: Array<[string, string]> = [
    ['CREATE USERGROUP g\nDROP USERGROUP g;', 'CREATE USERGROUP g;\nDROP USERGROUP g;'],
    ['CREATE USERGROUP g\nALTER VIEW v AS SELECT a FROM t;', 'CREATE USERGROUP g;\nALTER VIEW v AS SELECT a FROM t;'],
    ['ALTER USERGROUP g ENABLE CONNECT RESTRICTION r1\nDROP COLUMN TABLE t;', 'ALTER USERGROUP g ENABLE CONNECT RESTRICTION r1;\nDROP COLUMN TABLE t;'],
    // a block statement: the block rule does not count a DDL verb after a DDL statement, the committed slot does
    ['DO BEGIN\nCREATE USERGROUP g\nDROP USERGROUP g;\nEND;', 'DO BEGIN\nCREATE USERGROUP g;\nDROP USERGROUP g;\nEND;'],
  ];
  for (const [src, fixed] of cases) {
    const d = syntaxDiags(src);
    const kw = src.split('\n').find((line, n) => n > 0 && /^(DROP|ALTER) /.test(line))!.split(' ')[0];
    assert.deepEqual(d.map((x) => `${x.ruleId}:${src.slice(x.start, x.end)}`), [`HANA-SYN-025:${kw}`], src);
    assert.equal(d[0].message, `Missing ';' at end of preceding statement before '${kw}'.`);
    assert.equal(applyTextEdits(src, d[0].fixes[0].edits), fixed);
    assert.deepEqual(blamed(fixed), [], `after the QuickFix: ${src}`);
  }
  // one statement over two lines: the clause keyword starts the line
  assert.deepEqual(blamed('ALTER USERGROUP g\nDROP CONNECT RESTRICTION ALL;'), []);
  assert.deepEqual(blamed("ALTER USERGROUP g\nALTER CONNECT RESTRICTION r1 IP '1.2.3.4';"), []);
  assert.deepEqual(blamed('DO BEGIN\nALTER USERGROUP g\nDROP CONNECT RESTRICTION ALL;\nEND;'), []);
  // no object noun after the verb, or no new line: still the missing clause keyword
  assert.deepEqual(blamed('ALTER USERGROUP g\nDROP RESTRICTION ALL;'), ['HANA-SYN-025:DROP']);
  assert.equal(syntaxDiags('ALTER USERGROUP g\nDROP RESTRICTION ALL;')[0].message, "Incomplete user group: missing 'CONNECT' after 'DROP'.");
  assert.equal(syntaxDiags('ALTER USERGROUP g DROP USERGROUP h;')[0].message, "Incomplete user group: missing 'CONNECT' after 'DROP'.");
});

test('HANA-SYN-024: SET opens an assignment only after UPDATE, MERGE ... UPDATE and SIGNAL', () => {
  // still checked
  assert.deepEqual(blamed('UPDATE t SET a = 1 b = 2;'), ['HANA-SYN-024:b']);
  assert.deepEqual(blamed('UPDATE t AS x SET a = 1 + WHERE b = 1;'), ['HANA-SYN-024:+']);
  assert.deepEqual(blamed("DO BEGIN SIGNAL SQL_ERROR_CODE 10001 SET MESSAGE_TEXT = 'a' 'b'; END;"), ["HANA-SYN-024:'b'"]);
  assert.deepEqual(blamed('MERGE INTO t USING u ON t.id = u.id WHEN MATCHED THEN UPDATE SET t.a = u.a WHEN NOT MATCHED THEN INSERT VALUES (u.id, u.a);'), []);
  assert.deepEqual(blamed('UPDATE t SET a = 1 WITH HINT (NO_CS_JOIN);'), []);
  // not an assignment
  for (const src of [
    "ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'SYSTEM') SET ('sql', 'plan_cache_size') = '4000000' WITH RECONFIGURE;",
    "SET 'APPLICATION' = 'reporting_app';",
    "CREATE USER u PASSWORD \"Secret1234\" SET PARAMETER CLIENT = '001';",
    'CREATE COLUMN TABLE t (a INT REFERENCES u (x) ON UPDATE SET NULL ON DELETE SET DEFAULT, b INT);',
  ]) {
    assert.deepEqual(blamed(src), [], src);
  }
});
