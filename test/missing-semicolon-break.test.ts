/**
 * A missing `;` before `BREAK;`, `CONTINUE;` and a nested `BEGIN` on the next line (docs/specs/diagnostics/syntax-rules.md,
 * `HANA-SYN-025` item 2a).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import type { AnalyzerDiagnostic } from '../src/analyzer/types';

const BLOCK = 'BEGIN\nx = 3;\nEND;';

/** `code` in a loop of a block; its first line is line 4. */
const inLoop = (code: string): string => `DO BEGIN\nDECLARE x INT = 0;\nLOOP\n${code}\nEND LOOP;\nEND;`;

const syntax = (text: string): AnalyzerDiagnostic[] => analyzeDocument({ text, languageId: 'hanasql' }).filter((d) => d.ruleId.startsWith('HANA-SYN'));

const findings = (text: string): string[] => syntax(text).map((d) => `${d.ruleId}:${text.slice(0, d.start).split('\n').length}:${d.message}`);

const missing = (word: string, line = 5): string[] => [`HANA-SYN-025:${line}:Missing ';' at end of preceding statement before '${word}'.`];

/** Statements that end where no name can follow. */
const COMPLETE: readonly string[] = [
  'x = 1',
  'x = NULL',
  'x = CURRENT_DATE',
  'x = :x + 1',
  'x = CASE WHEN :x = 1 THEN 2 END',
  'DECLARE y INT',
  'DECLARE y INT = 1',
  'DECLARE y, z NVARCHAR(10)',
  'CALL p',
  'CALL p(1)',
  'COMMIT',
  ':lt.DELETE(1)',
  'OPEN c',
  'FETCH c INTO x',
  "EXEC 'COMMIT'",
  'DROP TABLE t',
  'SELECT a INTO x FROM t u',
  'SELECT a INTO x FROM t AS u',
  'SELECT a INTO x FROM v, t AS u',
  'SELECT a INTO x FROM v JOIN w ON v.a = w.a, t u',
  'SELECT a INTO x FROM (SELECT a FROM t) u',
  'SELECT a INTO x FROM t WHERE a = 1',
  'SELECT a INTO x FROM t WHERE a IS NULL',
  'SELECT a INTO x FROM t JOIN u ON t.a = u.a',
  'SELECT a INTO x FROM t ORDER BY a DESC',
  'SELECT a INTO x FROM t LIMIT 1',
  'SELECT a INTO x FROM t FOR UPDATE',
  'lt = SELECT a FROM t GROUP BY a',
  'UPDATE t SET a = 1',
  'UPDATE t SET a = 1 WHERE b = 2',
  'DELETE FROM t WHERE a = 1',
  'INSERT INTO t VALUES (1)',
  'IF :x = 1 THEN x = 2; END IF',
  'BEGIN x = 1; END',
];

/** Statements that end with a table, which the next word can give an alias. */
const ENDS_WITH_TABLE: readonly string[] = [
  'SELECT a INTO x FROM t',
  'SELECT a INTO x FROM s.t',
  'SELECT a INTO x FROM u AS v, t',
  'SELECT a INTO x FROM u CROSS JOIN t',
  'SELECT a INTO x FROM u JOIN v ON u.a = v.a, t',
  'SELECT a INTO x FROM u, LATERAL (SELECT a FROM t)',
  'SELECT a INTO x FROM (SELECT a FROM t)',
  'SELECT a INTO x FROM f(1)',
  "SELECT a INTO x FROM t FOR SYSTEM_TIME AS OF '2026-01-01'",
  'lt = SELECT a FROM t',
  'INSERT INTO v SELECT a FROM t',
  'DELETE FROM t',
];

test("missing ';' before BREAK, CONTINUE and a nested BEGIN: one finding, and its QuickFix", () => {
  for (const statement of COMPLETE) {
    for (const next of ['BREAK;', 'CONTINUE;', 'break;', BLOCK]) {
      const text = inLoop(`${statement}\n${next}`);
      const word = /^\w+/.exec(next)![0];
      assert.deepEqual(findings(text), missing(word), text);
      const { title, edits } = syntax(text)[0].fixes![0];
      assert.equal(title, "Insert ';'");
      const fixed = text.slice(0, edits[0].start) + edits[0].newText + text.slice(edits[0].end);
      assert.equal(fixed, inLoop(`${statement};\n${next}`));
      assert.deepEqual(findings(fixed), [], fixed);
    }
  }
});

test("missing ';' after a query: BREAK and CONTINUE can be the alias of its last table, BEGIN cannot", () => {
  for (const statement of ENDS_WITH_TABLE) {
    assert.deepEqual(findings(inLoop(`${statement}\nBREAK;`)), [], statement);
    assert.deepEqual(findings(inLoop(`${statement}\ncontinue;`)), [], statement);
    assert.deepEqual(findings(inLoop(`${statement}\n${BLOCK}`)), missing('BEGIN'), statement);
  }
});

test("missing ';' in a branch, a handler and a nested block", () => {
  assert.deepEqual(findings(inLoop('IF :x = 1 THEN\nx = 1\nBREAK;\nEND IF;')), missing('BREAK', 6));
  assert.deepEqual(findings(inLoop('IF :x = 1 THEN x = 2;\nELSE\nx = 1\nCONTINUE;\nEND IF;')), missing('CONTINUE', 7));
  assert.deepEqual(findings(inLoop(`BEGIN\nx = 1\n${BLOCK}\nEND;`)), missing('BEGIN', 6));
  assert.deepEqual(findings(`DO BEGIN\nDECLARE x INT;\nDECLARE EXIT HANDLER FOR SQLEXCEPTION x = 1\n${BLOCK}\nEND;`), missing('BEGIN', 4));
  // the block after it is checked in its own scope
  assert.deepEqual(findings(`DO BEGIN\nDECLARE x INT;\nx = 1\nBEGIN\nBREAK;\nEND l;\nEND;`), [
    ...missing('BEGIN', 4),
    "HANA-SYN-029:5:'BREAK' is only allowed inside a 'LOOP', 'WHILE', or 'FOR' statement.",
    "HANA-SYN-020:6:Unexpected label 'l' after 'END': SQLScript has no labels for blocks and loops.",
  ]);
});

test('names called break and continue get no finding', () => {
  for (const code of [
    'SELECT break, continue INTO x, x FROM t AS break;',
    'SELECT a,\nbreak\nINTO x, x FROM t;',
    'SELECT a INTO x FROM t ORDER BY\nbreak;',
    'SELECT a INTO x FROM t WHERE a =\nbreak;',
    'SELECT a INTO x FROM t AS\nbreak;',
    'x =\nbreak;',
    'x = :x +\ncontinue;',
    'CALL\nbreak;',
    'CALL s.\nbreak;',
    'OPEN\nbreak;',
    'CLOSE\nbreak;',
    'DROP TABLE\nbreak;',
    'SET SCHEMA\nbreak;',
    'DECLARE y\nbreak;',
    'DECLARE y INT DEFAULT\nbreak;',
    'DECLARE break INT;\nbreak = 1;',
  ]) {
    assert.deepEqual(findings(inLoop(code)), [], code);
  }
});

test('every other BEGIN gets no finding', () => {
  const body = 'BEGIN\nx = 1;\nEND;';
  for (const text of [
    `DO\n${BLOCK.replace('x = 3', 'COMMIT')}`,
    'DO (IN x INT => 1)\nBEGIN\nCOMMIT;\nEND;',
    'CREATE PROCEDURE p (OUT x INT)\nAS\nBEGIN\nx = 1;\nEND;',
    'CREATE PROCEDURE p (OUT x INT) LANGUAGE SQLSCRIPT AS\nv INT;\nBEGIN\nx = 1;\nEND;',
    'CREATE TRIGGER tr AFTER INSERT ON t FOR EACH ROW\nBEGIN\nDECLARE x INT;\nx = 1;\nEND;',
    'CREATE LIBRARY l AS\nBEGIN\nPUBLIC PROCEDURE p (OUT x INT)\nAS\nBEGIN\nx = 1;\nEND;\nEND;',
    inLoop('SELECT a INTO x FROM SQL FUNCTION RETURNS TABLE (a INT)\nBEGIN\nRETURN SELECT 1 AS a FROM dummy;\nEND;'),
    inLoop('SELECT a INTO x FROM (SELECT a FROM SQL FUNCTION (IN b INT => 1) RETURNS TABLE (a INT)\nBEGIN\nRETURN SELECT :b AS a FROM dummy;\nEND) AS u;'),
    inLoop('IF :x = 1 THEN\nBEGIN\nx = 1;\nEND;\nEND IF;'),
    `DO BEGIN\nDECLARE x INT;\nDECLARE EXIT HANDLER FOR SQLEXCEPTION\n${body}\nEND;`,
    `DO BEGIN\nDECLARE x INT;\nDECLARE c CONDITION FOR SQL_ERROR_CODE 10001;\nDECLARE EXIT HANDLER FOR SQL_ERROR_CODE 301, c\n${body}\nEND;`,
    `DO BEGIN\nDECLARE x INT;\n@AnalyzerSuppress('X')\n${body}\nEND;`,
    `DO BEGIN SEQUENTIAL EXECUTION\n${BLOCK.replace('x = 3', 'COMMIT')}\nEND;`,
  ]) {
    assert.deepEqual(findings(text), [], text);
  }
});

test('a header without its THEN, DO or FOR: only the missing word', () => {
  const only = (code: string, message: string): void => assert.deepEqual(syntax(inLoop(code)).map((d) => d.message), [message], code);
  for (const next of ['BREAK;', BLOCK]) {
    only(`IF :x = 1\n${next}\nEND IF;`, "Incomplete IF statement: missing 'THEN' after '1'.");
    only(`WHILE :x = 1\n${next}\nEND WHILE;`, "Incomplete WHILE statement: missing 'DO' after '1'.");
    only(`FOR i IN 1..3\n${next}\nEND FOR;`, "Incomplete FOR loop: missing 'DO' after '3'.");
  }
  only(`DECLARE EXIT HANDLER\n${BLOCK}`, "Incomplete exception handler: missing 'FOR' after 'HANDLER'.");
});
