/**
 * `HANA-LINT-405` for `FOR <name> IN <a> .. <b> DO`: the loop does not declare its variable
 * (`docs/specs/diagnostics/type-rules.md` §5).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, type AnalyzerDiagnostic, type AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-405';
const all = (text: string, languageId = 'hanasql', options: Partial<AnalyzerOptions> = {}): AnalyzerDiagnostic[] => analyzeDocument({ languageId, text, options });
const loops = (text: string, languageId = 'hanasql', options: Partial<AnalyzerOptions> = {}): AnalyzerDiagnostic[] => all(text, languageId, options).filter((d) => d.ruleId === RULE);
const LOOP = 'FOR i IN 1..3 DO CONTINUE; END FOR;';

/** The one finding of `text` on `name`, whose QuickFix gives `fixed` without a finding. */
function fixes(text: string, fixed: string, name = 'i', languageId = 'hanasql'): void {
  const found = loops(text, languageId);
  assert.deepEqual(found.map((d) => text.slice(d.start, d.end)), [name], text);
  assert.deepEqual(found[0].fixes.map((f) => [f.title, f.isPreferred]), [[`Add 'DECLARE ${name} INTEGER;'`, true]]);
  const after = applyTextEdits(text, found[0].fixes[0].edits);
  assert.equal(after, fixed);
  assert.deepEqual(all(after, languageId).filter((d) => d.severity === 'error').map((d) => `${d.ruleId} ${d.message}`), [], after);
}

test('a loop over a range whose variable is not declared is an error', () => {
  const text = 'DO BEGIN\n  FOR i IN 1..3 DO\n    SELECT :i FROM DUMMY;\n  END FOR;\nEND;';
  assert.deepEqual(
    all(text).map((d) => [d.ruleId, d.severity, text.slice(d.start, d.end), d.message]),
    [[RULE, 'error', 'i', "'i' is not declared: a FOR loop over a range does not declare its variable. Declare it with DECLARE before the loop."]]
  );
  for (const reported of [
    'DO BEGIN FOR i IN REVERSE 1..3 DO CONTINUE; END FOR; END;',
    `CREATE PROCEDURE p AS BEGIN ${LOOP} END;`,
    `CREATE FUNCTION f () RETURNS r INT AS BEGIN ${LOOP} r = 1; END;`,
    `CREATE TRIGGER t AFTER INSERT ON orders BEGIN ${LOOP} END;`,
    // a declaration in the loop, in a block that has ended, or of another name
    'DO BEGIN FOR i IN 1..3 DO DECLARE i INT; CONTINUE; END FOR; END;',
    `DO BEGIN BEGIN DECLARE i INT; END; ${LOOP} END;`,
    `DO BEGIN DECLARE "i" INT; ${LOOP} END;`,
    // the row of a cursor loop that has ended
    `DO BEGIN DECLARE CURSOR c FOR SELECT 1 AS n FROM DUMMY; FOR i AS c DO CONTINUE; END FOR; ${LOOP} END;`,
  ]) {
    assert.equal(loops(reported).length, 1, reported);
  }
  // every loop has its own finding
  assert.equal(loops(`DO BEGIN ${LOOP} ${LOOP} END;`).length, 2);
});

test('a warning when SAP HANA Cloud is the only target platform', () => {
  const severity = (targetPlatforms: AnalyzerOptions['targetPlatforms']): string[] => loops(`DO BEGIN ${LOOP} END;`, 'hanasql', { targetPlatforms }).map((d) => d.severity);
  assert.deepEqual(severity(['cloud']), ['warning']);
  assert.deepEqual(severity(['hdi', 'cloud']), ['error']);
  assert.deepEqual(severity(['xsc']), ['error']);
});

test('declared variables, parameters and cursor loops are silent', () => {
  for (const text of [
    `DO BEGIN DECLARE i INT; ${LOOP} END;`,
    `DO BEGIN DECLARE I INT; ${LOOP} END;`,
    'DO BEGIN DECLARE "I" INT; FOR i IN REVERSE 1..3 DO CONTINUE; END FOR; END;',
    `DO BEGIN DECLARE i INT; IF 1 = 1 THEN BEGIN ${LOOP} END; END IF; END;`,
    `DO BEGIN DECLARE i INT; FOR i IN 1..3 DO ${LOOP} END FOR; END;`,
    `DO (IN i INT => 1) BEGIN ${LOOP} END;`,
    `CREATE PROCEDURE p (IN i INT) AS BEGIN ${LOOP} END;`,
    `CREATE PROCEDURE p AS i INT; BEGIN ${LOOP} END;`,
    `CREATE FUNCTION f () RETURNS i INT AS BEGIN ${LOOP} END;`,
    'DO BEGIN DECLARE CURSOR c FOR SELECT 1 AS n FROM DUMMY; FOR r AS c DO CONTINUE; END FOR; END;',
    // SAP HANA rejects these with another error
    `DO BEGIN DECLARE i INT ARRAY; ${LOOP} END;`,
    `DO BEGIN i = SELECT 1 AS n FROM DUMMY; ${LOOP} END;`,
  ]) {
    assert.deepEqual(loops(text), [], text);
  }
  const library = 'LIBRARY "l" LANGUAGE SQLSCRIPT AS\nBEGIN\n  PUBLIC VARIABLE i INT;\n  PUBLIC PROCEDURE a() AS\n  BEGIN\n    FOR i IN 1..3 DO CONTINUE; END FOR;\n  END;\nEND';
  assert.deepEqual(loops(library, 'hdblibrary'), []);
});

test('unfinished routines and other findings: no second finding', () => {
  for (const text of [
    `DO BEGIN ${LOOP}`,
    // the declaration after a missing `;` is part of the statement before it
    `DO BEGIN\n  DECLARE x INT = 1\n  DECLARE i INT;\n  ${LOOP}\nEND;`,
    `DO BEGIN\n  DECLARE i INT\n  ${LOOP}\nEND;`,
    'DO BEGIN FOR where IN 1..3 DO CONTINUE; END FOR; END;',
    'DO BEGIN FOR IN 1..3 DO CONTINUE; END FOR; END;',
    `CREATE PROCEDURE p AS BEGIN\n##IF SPS > 5\n  DECLARE i INT;\n##ENDIF\n  ${LOOP}\nEND;`,
  ]) {
    assert.deepEqual(loops(text), [], text);
  }
});

test('QuickFix: the declaration goes after the last one of the block, before its handlers', () => {
  const loop = '  FOR i IN 1..3 DO\n    CONTINUE;\n  END FOR;\nEND;';
  fixes(`DO BEGIN\n${loop}`, `DO BEGIN\n  DECLARE i INTEGER;\n${loop}`);
  fixes(`DO BEGIN\n\n  -- all of them\n${loop}`, `DO BEGIN\n  DECLARE i INTEGER;\n\n  -- all of them\n${loop}`);
  fixes(`DO BEGIN SEQUENTIAL EXECUTION -- in order\n${loop}`, `DO BEGIN SEQUENTIAL EXECUTION -- in order\n  DECLARE i INTEGER;\n${loop}`);
  const cursor = '  DECLARE CURSOR c FOR\n    SELECT 1 AS n FROM DUMMY; /* one */ -- row\n';
  const handler = '  DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;\n';
  fixes(`DO BEGIN\n  DECLARE e CONDITION;\n${cursor}${handler}${loop}`, `DO BEGIN\n  DECLARE e CONDITION;\n${cursor}  DECLARE i INTEGER;\n${handler}${loop}`);
  // on the line of the code around it
  fixes(`DO BEGIN ${LOOP} END;`, `DO BEGIN DECLARE i INTEGER; ${LOOP} END;`);
  fixes(`DO BEGIN DECLARE e CONDITION; ${LOOP} END;`, `DO BEGIN DECLARE e CONDITION; DECLARE i INTEGER; ${LOOP} END;`);
  fixes(`DO BEGIN DECLARE e CONDITION;\n${loop}`, `DO BEGIN DECLARE e CONDITION; DECLARE i INTEGER;\n${loop}`);
  // CRLF and tabs
  const crlf = (text: string): string => text.replaceAll('\n', '\r\n').replaceAll('  ', '\t');
  fixes(crlf(`DO BEGIN\n  DECLARE e CONDITION; -- c\n${loop}`), crlf(`DO BEGIN\n  DECLARE e CONDITION; -- c\n  DECLARE i INTEGER;\n${loop}`));
});

test('QuickFix: the declaration goes into the innermost BEGIN ... END', () => {
  const nested = (declaration: string): string => `DO BEGIN\n  DECLARE x INT = 1;\n  BEGIN${declaration}\n    IF :x = 1 THEN\n      FOR "Row" IN 1..3 DO\n        x = :"Row";\n      END FOR;\n    END IF;\n  END;\nEND;`;
  fixes(nested(''), nested('\n    DECLARE "Row" INTEGER;'), '"Row"');
  const library = (declaration: string): string => `LIBRARY "l" LANGUAGE SQLSCRIPT AS\nBEGIN\n  PUBLIC PROCEDURE a() AS\n  BEGIN${declaration}\n    ${LOOP}\n  END;\nEND`;
  fixes(library(''), library('\n    DECLARE i INTEGER;'), 'i', 'hdblibrary');
  const handler = (declaration: string): string => `DO BEGIN\n  DECLARE EXIT HANDLER FOR SQLEXCEPTION\n  BEGIN${declaration}\n    ${LOOP}\n    RESIGNAL;\n  END;\nEND;`;
  fixes(handler(''), handler('\n    DECLARE i INTEGER;'));
});

test('QuickFix: several loops, each with the place in its own block', () => {
  const text = `DO BEGIN\n  DECLARE x INT = 1;\n  FOR a IN 1..:x DO CONTINUE; END FOR;\n  BEGIN\n    DECLARE e CONDITION;\n    FOR b IN 1..3 DO CONTINUE; END FOR;\n  END;\n  FOR c IN 1..3 DO CONTINUE; END FOR;\nEND;`;
  assert.deepEqual(
    loops(text).map((d) => applyTextEdits(text, d.fixes[0].edits)),
    [
      text.replace('= 1;', '= 1;\n  DECLARE a INTEGER;'),
      text.replace('CONDITION;', 'CONDITION;\n    DECLARE b INTEGER;'),
      text.replace('= 1;', '= 1;\n  DECLARE c INTEGER;'),
    ]
  );
});

test('QuickFix: none when the block has the name later', () => {
  const found = loops(`DO BEGIN ${LOOP} i = SELECT 1 AS n FROM DUMMY; SELECT n FROM :i; END;`);
  assert.deepEqual(found.map((d) => d.fixes), [[]]);
});
