/**
 * Comma, operator and clause mistakes inside statements the consuming parser checks (`HANA-SYN-023` / `024` / `025`,
 * `docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-042`, *Parser-reported comma, operator and clause mistakes* and
 * *Parser-backed statement families*) `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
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

/** `RULE:span|message|fix titles (preferred marked with *)` for every diagnostic. */
function rows(text: string, languageId = 'hanasql'): string[] {
  return syntaxDiags(text, languageId).map(
    (d) => `${d.ruleId}:${text.slice(d.start, d.end)}|${d.message}|${d.fixes.map((f) => f.title + (f.isPreferred ? '*' : '')).join(', ')}`
  );
}

const block = (body: string): string => `DO BEGIN\n  DECLARE CURSOR c FOR SELECT 1 AS x FROM DUMMY;\n  DECLARE a INT;\n  DECLARE b INT;\n${body}\nEND;`;

test('parser: operator slots report dangling, doubled and leading operators (HANA-SYN-024)', () => {
  const cases: Array<[string, string]> = [
    ['SELECT a + FROM t;', "HANA-SYN-024:+|Dangling operator '+' before 'FROM'.|"],
    ['SELECT a FROM t WHERE a > 1 AND;', "HANA-SYN-024:AND|Dangling operator 'AND' before ';'.|"],
    ['SELECT a FROM t WHERE a = = 1;', "HANA-SYN-024:=|Unexpected operator '=' after '='.|Remove duplicate '='*"],
    ['SELECT a FROM t WHERE a * / b > 1;', "HANA-SYN-024:/|Unexpected operator '/' after '*'.|Remove '*', Remove '/'"],
    ['SELECT a FROM t WHERE = 1;', "HANA-SYN-024:=|Unexpected leading operator '='.|"],
    ['SELECT * * FROM t;', "HANA-SYN-024:*|Dangling operator '*' before 'FROM'.|"],
    ['SELECT a FROM t WHERE "PRICE" (1.0 + :tax) > 1;', `HANA-SYN-024:(|Missing operator between "PRICE" and '('.|`],
    ['UPDATE t SET a = WHERE b = 1;', "HANA-SYN-024:=|Dangling operator '=' before 'WHERE'.|"],
    [block('  IF c:ISCLOSED THEN a := 1; END IF;'), "HANA-SYN-024::ISCLOSED|Cursor attribute 'ISCLOSED' of cursor 'c' is written with '::' ('c::ISCLOSED').|Replace ':' with '::'*"],
  ];
  for (const [src, expected] of cases) assert.deepEqual(rows(src), [expected], src);
});

test('parser: an operand after a complete expression is a missing operator or a missing comma by context', () => {
  const cases: Array<[string, string]> = [
    ['SELECT a FROM t WHERE a = 1 b = 2;', "HANA-SYN-024:b|Missing logical or comparison operator before 'b'.|"],
    ['SELECT a FROM t WHERE a b;', "HANA-SYN-024:b|Missing operator between 'a' and 'b'.|"],
    ['SELECT a FROM t1 JOIN t2 ON t1.id = t2.id t2.x = 1;', "HANA-SYN-024:t2|Missing logical or comparison operator before 't2'.|"],
    ['SELECT a FROM t WHERE a ANY (SELECT b FROM u);', "HANA-SYN-024:ANY|Missing operator between 'a' and 'ANY'.|"],
    ['SELECT a FROM t WHERE a = 1 ANDD b = 2;', "HANA-SYN-021:ANDD|Unknown keyword 'ANDD' in condition. Did you mean 'AND'?|Replace 'ANDD' with 'AND'*"],
    [block('  a := :a :b;'), "HANA-SYN-024::b|Missing operator between ':a' and ':b'.|"],
    [block('  IF :a > 1 :b THEN a := 1; END IF;'), "HANA-SYN-024::b|Missing logical or comparison operator before ':b'.|"],
    ['SELECT a b c FROM t;', "HANA-SYN-023:c|Expected ',' before 'c' in SELECT list.|Insert ','*"],
    ['SELECT "NAME" "PRICE" * 1.1 FROM t;', `HANA-SYN-023:"PRICE"|Expected ',' before '"PRICE"' in SELECT list.|Insert ','*`],
    ['SELECT a AS x * FROM t;', "HANA-SYN-023:*|Expected ',' before '*' in SELECT list.|Insert ','*"],
    ["SELECT a 'x' FROM t;", "HANA-SYN-023:'x'|Expected ',' before ''x'' in SELECT list.|Insert ','*"],
    ['SELECT f(a b) FROM t;', "HANA-SYN-023:b|Expected ',' before 'b'.|Insert ','*"],
    ['INSERT INTO t VALUES (1 2);', "HANA-SYN-023:2|Expected ',' before '2'.|Insert ','*"],
    ['INSERT INTO t (a b) VALUES (1, 2);', "HANA-SYN-023:b|Expected ',' before 'b'.|Insert ','*"],
    ['SELECT a FROM t WHERE a IN (1 2);', "HANA-SYN-023:2|Expected ',' before '2'.|Insert ','*"],
  ];
  for (const [src, expected] of cases) assert.deepEqual(rows(src), [expected], src);
});

test('parser: trailing commas, empty clauses and missing semicolons (HANA-SYN-024 / 025)', () => {
  const cases: Array<[string, string]> = [
    ['SELECT a, FROM t;', "HANA-SYN-024:,|Unexpected trailing ',' before 'FROM'.|Remove trailing ','*"],
    ['SELECT f(a,) FROM t;', "HANA-SYN-024:,|Unexpected trailing ',' before ')'.|Remove trailing ','*"],
    ['SELECT a FROM t ORDER BY a, LIMIT 1;', "HANA-SYN-024:,|Unexpected trailing ',' before 'LIMIT'.|Remove trailing ','*"],
    ['UPDATE t SET a = 1, WHERE b = 1;', "HANA-SYN-024:,|Unexpected trailing ',' before 'WHERE'.|Remove trailing ','*"],
    ['SELECT FROM t;', "HANA-SYN-025:SELECT|Incomplete 'SELECT' clause: missing projection expression before 'FROM'.|"],
    ['SELECT DISTINCT FROM t;', "HANA-SYN-025:SELECT|Incomplete 'SELECT' clause: missing projection expression before 'FROM'.|"],
    ['SELECT a FROM WHERE b = 1;', "HANA-SYN-025:FROM|Incomplete 'FROM' clause: missing table reference before 'WHERE'.|"],
    ['SELECT a FROM t WHERE;', "HANA-SYN-025:WHERE|Incomplete 'WHERE' clause: missing condition predicate before ';'.|"],
    ['DELETE FROM t WHERE;', "HANA-SYN-025:WHERE|Incomplete 'WHERE' clause: missing condition predicate before ';'.|"],
    [block('  a := 1\n  b := 2;'), "HANA-SYN-025:b|Missing ';' at end of preceding statement before 'b'.|Insert ';'*"],
    [block('  SELECT 1 INTO a FROM DUMMY\n  CALL p(:a);'), "HANA-SYN-025:CALL|Missing ';' at end of preceding statement before 'CALL'.|Insert ';'*"],
    [block('  CALL p(:a)\n  b := 2;'), "HANA-SYN-025:b|Missing ';' at end of preceding statement before 'b'.|Insert ';'*"],
  ];
  for (const [src, expected] of cases) assert.deepEqual(rows(src), [expected], src);
});

test('parser: the preferred QuickFix of every deterministic case leaves no syntax diagnostic', () => {
  const cases = [
    'SELECT a FROM t WHERE a = = 1;',
    'SELECT a FROM t WHERE a = 1 ANDD b = 2;',
    'SELECT a b c FROM t;',
    'INSERT INTO t (a b) VALUES (1 2);',
    'SELECT a, FROM t;',
    'SELECT f(a,) FROM t;',
    block('  a := 1\n  b := 2;'),
    block('  IF c:ISCLOSED THEN a := 1; END IF;'),
  ];
  for (const src of cases) {
    let text = src;
    for (let round = 0; round < 3; round++) {
      const d = syntaxDiags(text).find((x) => x.fixes.some((f) => f.isPreferred));
      if (!d) break;
      text = applyTextEdits(text, d.fixes.find((f) => f.isPreferred)!.edits);
    }
    assert.deepEqual(rows(text), [], `${src}\n->\n${text}`);
  }
});

test('parser: valid statements stay clean (negative)', () => {
  const valid = [
    'SELECT a b, c AS d, COUNT(*) cnt FROM t GROUP BY a, c ORDER BY a DESC, c;',
    "SELECT a FROM t WHERE a = 1 AND LEFT(b, 2) = 'x' OR c IS NOT NULL;",
    'SELECT a FROM t WHERE a BETWEEN 1 AND 5 AND b NOT IN (1, 2) AND c LIKE \'%x%\';',
    'SELECT CASE WHEN a > 1 THEN (a + 1) * 2 ELSE -a END AS v FROM t;',
    "SELECT CAST(a AS INT), TRIM(BOTH ' ' FROM b), EXTRACT(YEAR FROM d) FROM t;",
    "SELECT JSON_VALUE(doc, '$.a' RETURNING DECIMAL(10, 2) ERROR ON ERROR) AS v FROM t;",
    "SELECT LOCALTOUTC(ts, 'EST', 'sap' NULL ON ERROR), UTCTOLOCAL(ts, 'CET', 'sap' DEFAULT '1970-01-01 00:00:00' ON ERROR) FROM t;",
    "SELECT GROUP_SCORE('harbor' IN (addr FUZZY MINIMAL SCORE 0.7, city EXACT)) AS s FROM depots;",
    'INSERT INTO t (a, b) VALUES (1, 2);',
    'INSERT INTO t\nSELECT a, b FROM u;',
    'UPDATE t SET a = a * 2, b = 1 WHERE c IN (1, 2, 3);',
    'CALL p(1) ASYNC;',
    block('  a := 1;\n  b := :a + 1;\n  IF :a > 1 AND :b < 3 THEN\n    a := 2;\n  END IF;'),
    block('  DECLARE t1 TABLE (x INT);\n  t1 =\n    SELECT 1 AS x FROM DUMMY;'),
    'DO BEGIN\n  DECLARE EXIT HANDLER FOR SQLEXCEPTION\n    RESIGNAL;\n  INSERT INTO t VALUES (1, 2);\nEND;',
    'DO BEGIN\n  DECLARE a INT;\n  DECLARE CONTINUE HANDLER FOR SQL_ERROR_CODE 301, SQL_ERROR_CODE 1299\n    a := 1;\n  INSERT INTO t VALUES (1, 2);\nEND;',
  ];
  for (const src of valid) assert.deepEqual(rows(src), [], src);
});

test('parser: a keyword is never read as a typo of a follow keyword', () => {
  // `of` would be one edit away from `OR`, but it is a keyword; the missing operator is still reported.
  const r = rows('SELECT a FROM t WHERE a = 1 of b = 2;');
  assert.ok(!r.some((x) => x.startsWith('HANA-SYN-021')), r.join('\n'));
  assert.ok(r.some((x) => x.startsWith('HANA-SYN-024:of|')), r.join('\n'));
});

test('ownership: the heuristics still report where the parser does not decide', () => {
  // The parser does not run in a section with an unbalanced delimiter: the heuristic reports the missing operator.
  assert.ok(rows('SELECT a FROM t WHERE a b;\nSELECT (1 FROM DUMMY;').some((x) => x.startsWith("HANA-SYN-024:b|Missing operator between 'a' and 'b'.")));
  // `MERGE INTO` is not modelled by the parser (it bails): the heuristic reports the dangling operator.
  const merge = 'MERGE INTO t USING u ON t.id = u.id WHEN MATCHED THEN UPDATE SET t.a = u.a + ;';
  assert.ok(rows(merge).some((x) => x.startsWith('HANA-SYN-024:+|Dangling operator')), rows(merge).join('\n'));
  // The type of a DECLARE is skipped by the parser: the declaration-list heuristic checks it.
  assert.ok(rows(block('  DECLARE t1 TABLE (x INT y INT);')).some((x) => x.startsWith("HANA-SYN-023:y|Expected ',' before column 'y'.")));
  // `END IF` without `;` before the next statement: reported at the statement's first token.
  assert.deepEqual(rows(block('  IF :a > 1 THEN\n    a := 2;\n  END IF\n  CALL p(:a);')), ["HANA-SYN-025:CALL|Missing ';' at end of preceding statement before 'CALL'.|Insert ';'*"]);
});

test('ownership: one diagnostic per mistake, in source order', () => {
  // Parser and heuristic would both report `b`: one diagnostic. The second mistake of the statement, after the one the
  // parser stopped at, is still reported (by the heuristic).
  const src = 'SELECT a AS x b FROM t WHERE c 1;';
  assert.deepEqual(rows(src), ["HANA-SYN-023:b|Expected ',' before 'b' in SELECT list.|Insert ','*", "HANA-SYN-024:1|Missing operator between 'c' and '1'.|"]);
});
