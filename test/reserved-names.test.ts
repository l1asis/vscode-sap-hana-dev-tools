import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, DEFAULT_ANALYZER_OPTIONS, type AnalyzerDiagnostic } from '../src/analyzer/types';

function diags(languageId: string, text: string, lint = false): AnalyzerDiagnostic[] {
  return analyzeDocument({
    languageId,
    text,
    options: { ...DEFAULT_ANALYZER_OPTIONS, security: false, performance: lint, migration: false, calculationView: false, syntax: true },
  });
}

/** `RULE:blamed-text` for every syntax diagnostic. */
function blamed(text: string, lang = 'hanasql'): string[] {
  return diags(lang, text)
    .filter((d) => d.category === 'syntax')
    .map((d) => `${d.ruleId}:${text.slice(d.start, d.end)}`);
}

const doBlock = (body: string): string => `DO BEGIN\n${body}\nEND;`;

test('HANA-SYN-045: a reserved word in each declaration slot', () => {
  const cases: Array<[string, string, string, string?]> = [
    ['CREATE COLUMN TABLE t (where INT, b INT);', 'where', 'column'],
    ['CREATE TYPE tt AS TABLE (a INT, from NVARCHAR(10));', 'from', 'column'],
    ['ALTER TABLE t ADD (order INT);', 'order', 'column'],
    ['CREATE PROCEDURE p (IN where INT) AS BEGIN SELECT 1 FROM DUMMY; END;', 'where', 'parameter'],
    ['CREATE PROCEDURE p (where INT) AS BEGIN SELECT 1 FROM DUMMY; END;', 'where', 'parameter'],
    ['CREATE PROCEDURE p (OUT from TABLE (a INT)) AS BEGIN from = SELECT 1 AS a FROM DUMMY; END;', 'from', 'parameter'],
    ['CREATE FUNCTION f () RETURNS TABLE (where INT) AS BEGIN RETURN SELECT 1 AS a FROM DUMMY; END;', 'where', 'column'],
    ['DO (IN where INT => 1) BEGIN SELECT 1 FROM DUMMY; END;', 'where', 'parameter'],
    [doBlock('  DECLARE where INT;'), 'where', 'variable'],
    [doBlock('  DECLARE c CONSTANT INT = 1;\n  DECLARE a, where INT;'), 'where', 'variable'],
    [doBlock('  DECLARE from TABLE (a INT);'), 'from', 'variable'],
    [doBlock('  DECLARE x TABLE (select INT);'), 'select', 'column'],
    [doBlock('  DECLARE where CONDITION FOR SQL_ERROR_CODE 10001;'), 'where', 'condition'],
    [doBlock('  DECLARE CURSOR where FOR SELECT 1 FROM DUMMY;'), 'where', 'cursor'],
    [doBlock('  DECLARE where CURSOR FOR SELECT 1 FROM DUMMY;'), 'where', 'cursor'],
    [doBlock('  DECLARE CURSOR c (where INT) FOR SELECT 1 FROM DUMMY;'), 'where', 'parameter'],
    [doBlock('  FOR where IN 1..3 DO\n  END FOR;'), 'where', 'loop variable'],
    [doBlock('  DECLARE CURSOR c FOR SELECT 1 AS a FROM DUMMY;\n  FOR where AS c DO\n  END FOR;'), 'where', 'loop variable'],
  ];
  for (const [src, word, kind, lang] of cases) {
    // The reserved word is the only syntax diagnostic: the cascade (`FOR where IN 1..3` read as a condition) is dropped.
    assert.deepEqual(blamed(src, lang), [`HANA-SYN-045:${word}`], src);
    const d = diags(lang ?? 'hanasql', src).find((x) => x.ruleId === 'HANA-SYN-045')!;
    const upper = word.toUpperCase();
    assert.equal(d.message, `'${upper}' is a reserved word and cannot be used as a ${kind} name without double quotes.`);
    assert.equal(d.severity, 'error');
    assert.deepEqual(d.fixes.map((f) => [f.title, f.isPreferred]), [[`Quote as "${upper}"`, true]]);
    assert.deepEqual(blamed(applyTextEdits(src, d.fixes[0].edits), lang), [], `fixed: ${src}`);
  }
});

test('HANA-SYN-045: the name after the pragmas of a parameter', () => {
  const src = "PROCEDURE p (@AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY') IN where INT) AS BEGIN SELECT 1 FROM DUMMY; END";
  assert.ok(blamed(src, 'hdbprocedure').includes('HANA-SYN-045:where'), blamed(src, 'hdbprocedure').join('\n'));
});

test('HANA-SYN-045: names that are not reserved words, or not in a declaration slot', () => {
  const clean = [
    doBlock('  DECLARE "WHERE" INT;\n  DECLARE name INT;\n  SELECT :"WHERE", :name FROM DUMMY;'),
    doBlock('  DECLARE value, type NVARCHAR(10);\n  DECLARE a INT ARRAY;\n  DECLARE c CONSTANT INT = 1;'),
    doBlock('  DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;\n  SELECT 1 FROM DUMMY;'),
    'CREATE COLUMN TABLE t (a INT, b INT, PRIMARY KEY (a), UNIQUE (b));',
    'CREATE TABLE t AS (SELECT a FROM u);',
    'CREATE PROCEDURE p (IN "FROM" INT, OUT o TABLE (a INT)) AS BEGIN o = SELECT :"FROM" AS a FROM DUMMY; END;',
    'SELECT COUNT(DISTINCT date) FROM t FOR UPDATE;',
    doBlock('  DECLARE CURSOR c FOR SELECT 1 AS a FROM DUMMY;\n  FOR r AS c DO\n  END FOR;'),
  ];
  for (const src of clean) assert.deepEqual(blamed(src), [], src);
  // A mode word is never the name (`IN @t` is a foreign parameter syntax, reported on its own).
  assert.ok(!blamed('CREATE PROCEDURE p (IN @t VARCHAR(30)) AS BEGIN SELECT 1 FROM DUMMY; END;').some((b) => b.startsWith('HANA-SYN-045')));
});

test('HANA-SYN-045: a missing semicolon after the declaration stays reported', () => {
  assert.deepEqual(blamed(doBlock('  DECLARE where INT\n  SELECT 1 FROM DUMMY;')).sort(), ['HANA-SYN-025:SELECT', 'HANA-SYN-045:where']);
});

test('HANA-SYN-045: the unused-variable and unused-parameter hints skip the reserved name', () => {
  const lintOf = (src: string): string[] =>
    diags('hanasql', src, true)
      .filter((d) => d.ruleId.startsWith('HANA-LINT-'))
      .map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}:${d.fixes.length}`);
  assert.deepEqual(lintOf(doBlock('  DECLARE where INT;')), []);
  assert.deepEqual(lintOf(doBlock('  DECLARE from TABLE (a INT);')), []);
  // The other name of the list keeps its hint, without the statement-removing fix that would delete `where` too.
  assert.deepEqual(lintOf(doBlock('  DECLARE a, where INT;')), ['HANA-LINT-005:a:0']);
  assert.deepEqual(lintOf('CREATE PROCEDURE p (IN where INT, OUT from INT) AS BEGIN SELECT 1 FROM DUMMY; END;'), []);
});

test('HANA-SYN-045: words reserved on SAP HANA Cloud only count in a Cloud-only workspace', () => {
  /** `RULE:blamed-text|message|fixes` for every syntax diagnostic under `targetPlatforms`. */
  const rows = (text: string, targetPlatforms?: Array<'xsc' | 'hdi' | 'cloud'>): string[] =>
    analyzeDocument({
      languageId: 'hanasql',
      text,
      options: { ...DEFAULT_ANALYZER_OPTIONS, security: false, performance: false, migration: false, calculationView: false, syntax: true, targetPlatforms },
    })
      .filter((d) => d.category === 'syntax')
      .map((d) => `${d.ruleId}:${text.slice(d.start, d.end)}|${d.message}|${d.fixes.map((f) => f.title).join(', ')}`);
  const cloud: Array<[string, string[]]> = [
    [
      'CREATE COLUMN TABLE t (no INT, row NVARCHAR(10));',
      [
        `HANA-SYN-045:no|'NO' is a reserved word and cannot be used as a column name without double quotes.|Quote as "NO"`,
        `HANA-SYN-045:row|'ROW' is a reserved word and cannot be used as a column name without double quotes.|Quote as "ROW"`,
      ],
    ],
    [doBlock('  DECLARE window INT;'), [`HANA-SYN-045:window|'WINDOW' is a reserved word and cannot be used as a variable name without double quotes.|Quote as "WINDOW"`]],
    ['CREATE PROCEDURE p (IN by INT) AS BEGIN SELECT 1 FROM DUMMY; END;', [`HANA-SYN-045:by|'BY' is a reserved word and cannot be used as a parameter name without double quotes.|Quote as "BY"`]],
    // `NOT` and `OVER` are reserved there: operators in every slot
    ['SELECT SUM(a) over FROM t;', ["HANA-SYN-025:over|Incomplete window function: missing window specification after 'OVER'.|"]],
    ['SELECT NOT FROM t;', ["HANA-SYN-025:NOT|Incomplete condition: missing operand after 'NOT'.|"]],
  ];
  for (const [src, expected] of cloud) {
    assert.deepEqual(rows(src, ['cloud']), expected, `cloud: ${src}`);
    // Another target accepts the names: the default set, on-premise and mixed sets keep the shared list
    for (const set of [undefined, ['hdi'], ['xsc'], ['hdi', 'cloud']] as const) assert.deepEqual(rows(src, set ? [...set] : undefined), [], `${set ?? 'default'}: ${src}`);
  }
  // Quoted names and `EXISTS`, reserved on neither platform, stay valid on Cloud
  for (const src of ['CREATE COLUMN TABLE t ("NO" INT, "ROW" NVARCHAR(10));', 'SELECT exists FROM t;', doBlock('  DECLARE a INT ARRAY;\n  DECLARE t TABLE (b INT);')]) {
    assert.deepEqual(rows(src, ['cloud']), [], src);
  }
});
