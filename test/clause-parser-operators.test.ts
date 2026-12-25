/**
 * Comma, operator and clause mistakes inside statements the consuming parser checks (`HANA-SYN-023` / `024` / `025`,
 * `docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-042`, *Parser-reported comma, operator and clause mistakes* and
 * *Parser-backed statement families*) `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { macroBranches } from '../src/analyzer/macro-branches';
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
  // The parser does not read a parenthesized join tree: the heuristic reports the dangling operator.
  const merge = 'MERGE INTO t USING (u JOIN v ON u.id = v.id) ON t.id = u.id + WHEN MATCHED THEN DELETE;';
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

test('parser: a query without its join condition, keyword, list or operand (HANA-SYN-025)', () => {
  const cases: Array<[string, string]> = [
    ['SELECT a FROM t JOIN u WHERE a = 1;', "HANA-SYN-025:u|Incomplete join: missing 'ON' after 'u'.|Insert 'ON'*"],
    ['SELECT a FROM t LEFT OUTER JOIN u x;', "HANA-SYN-025:x|Incomplete join: missing 'ON' after 'x'.|Insert 'ON'*"],
    ['SELECT a FROM t JOIN u JOIN v ON u.b = v.b ORDER BY a;', "HANA-SYN-025:u|Incomplete join: missing 'ON' after 'u'.|Insert 'ON'*"],
    ['SELECT a FROM t JOIN u ON WHERE a = 1;', "HANA-SYN-025:ON|Incomplete join: missing join condition after 'ON'.|"],
    ['SELECT a FROM t WHERE EXISTS;', "HANA-SYN-025:EXISTS|Incomplete EXISTS predicate: missing subquery after 'EXISTS'.|"],
    ['SELECT a FROM t WHERE NOT;', "HANA-SYN-025:NOT|Incomplete condition: missing operand after 'NOT'.|"],
    ['SELECT a FROM t WHERE a = 1 AND NOT ORDER BY a;', "HANA-SYN-025:NOT|Incomplete condition: missing operand after 'NOT'.|"],
    ['SELECT CAST(a INT) FROM t;', "HANA-SYN-025:a|Incomplete CAST call: missing 'AS' after 'a'.|Insert 'AS'*"],
    ['SELECT a FROM t LIMIT;', "HANA-SYN-025:LIMIT|Incomplete LIMIT clause: missing row count after 'LIMIT'.|"],
    ['SELECT a FROM t LIMIT 10 OFFSET;', "HANA-SYN-025:OFFSET|Incomplete LIMIT clause: missing row offset after 'OFFSET'.|"],
    ['SELECT a FROM t ORDER BY;', "HANA-SYN-025:ORDER BY|Incomplete ORDER BY clause: missing sort expression after 'BY'.|"],
    ['SELECT a FROM t GROUP BY HAVING COUNT(*) > 1;', "HANA-SYN-025:GROUP BY|Incomplete GROUP BY clause: missing grouping expression after 'BY'.|"],
    ['SELECT RANK() OVER (ORDER BY) FROM t;', "HANA-SYN-025:ORDER BY|Incomplete ORDER BY clause: missing sort expression after 'BY'.|"],
    ['SELECT a FROM t UNION;', "HANA-SYN-025:UNION|Incomplete set operation: missing query after 'UNION'.|"],
    ['SELECT a FROM (SELECT a FROM t UNION ALL) x;', "HANA-SYN-025:UNION ALL|Incomplete set operation: missing query after 'ALL'.|"],
    ['WITH c (SELECT 1 FROM DUMMY) SELECT * FROM c;', "HANA-SYN-025:c|Incomplete common table expression: missing 'AS' after 'c'.|Insert 'AS'*"],
    ['WITH c (x) (SELECT 1 FROM DUMMY) SELECT * FROM c;', "HANA-SYN-025:)|Incomplete common table expression: missing 'AS' after ')'.|Insert 'AS'*"],
    ['SELECT a FROM (FROM t);', "HANA-SYN-025:(|Incomplete subquery: missing 'SELECT' and its select list after '('.|"],
    ['SELECT () FROM t;', "HANA-SYN-025:()|Incomplete expression: missing expression after '('.|"],
    ['SELECT a FROM t WHERE a IN ();', "HANA-SYN-025:()|Incomplete IN list: missing value after '('.|"],
    ['SELECT ROW_NUMBER() OVER FROM t;', "HANA-SYN-025:OVER|Incomplete window function: missing window specification after 'OVER'.|"],
  ];
  for (const [src, expected] of cases) {
    assert.deepEqual(rows(src), [expected], src);
    assert.deepEqual(rows(block(`  ${src}`)), [expected], `block: ${src}`);
  }
  // A cursor query is checked the same way
  assert.deepEqual(rows('DO BEGIN\n  DECLARE CURSOR c FOR SELECT a FROM t UNION;\nEND;'), ["HANA-SYN-025:UNION|Incomplete set operation: missing query after 'UNION'.|"]);
});

/** A query at the end of the text, before `;` and in a routine body. */
const placements = (query: string): string[] => [query, `${query};`, block(`  ${query};`), `CREATE PROCEDURE p AS\nBEGIN\n  ${query};\n  SELECT 1 AS x FROM DUMMY;\nEND;`];

test('parser: a join cardinality without one of its parts (HANA-SYN-025 item 7)', () => {
  const missing = (word: string, after: string): string => `HANA-SYN-025:${after}|Incomplete join: missing '${word}' after '${after}'.|Insert '${word}'*`;
  const side = "HANA-SYN-025:TO|Incomplete join: missing 'MANY', 'ONE' or 'EXACT ONE' after 'TO'.|Insert 'MANY', Insert 'ONE', Insert 'EXACT ONE'";
  const cases: Array<[string, string]> = [
    ['a LEFT OUTER MANY', missing('TO', 'MANY')],
    ['a LEFT OUTER MANY TO', side],
    ['a LEFT OUTER MANY TO ONE', missing('JOIN', 'ONE')],
    ['a LEFT OUTER MANY TO ONE c ON a.x = c.x', missing('JOIN', 'ONE')],
    ['a LEFT OUTER MANY JOIN c ON a.x = c.x', missing('TO', 'MANY')],
    ['a LEFT OUTER EXACT', missing('ONE', 'EXACT')],
    ['a MANY TO', side],
    ['a MANY TO JOIN c ON a.x = c.x', side],
    ['a MANY TO EXACT JOIN c ON a.x = c.x', missing('ONE', 'EXACT')],
    ['a EXACT ONE TO MANY c ON a.x = c.x', missing('JOIN', 'MANY')],
    // The table has its alias already, so the word is no alias
    ['a x MANY JOIN c ON x.x = c.x', missing('TO', 'MANY')],
    // An alias before the cardinality
    ['a MANY MANY TO ONE c ON MANY.x = c.x', missing('JOIN', 'ONE')],
    // After the condition of another join: no operands of that condition
    ['a JOIN b ON a.x = b.x MANY TO', side],
    ['a JOIN b ON a.x = b.x MANY TO ONE', missing('JOIN', 'ONE')],
    ['a JOIN b ON a.x = b.x MANY TO ONE c ON a.x = c.x', missing('JOIN', 'ONE')],
    ['a JOIN b ON a.x = b.x MANY TO ONE "S"."c" AS d ON (a.x = d.x) WHERE a.x = 1', missing('JOIN', 'ONE')],
    ['a JOIN b ON a.x = b.x MANY TO c ON a.x = c.x', side],
    ['a JOIN b ON a.x = b.x MANY JOIN c ON a.x = c.x', missing('TO', 'MANY')],
    ['a MANY TO ONE JOINN c ON a.x = c.x', "HANA-SYN-021:JOINN|Unknown keyword 'JOINN' after 'ONE'. Did you mean 'JOIN'?|Replace 'JOINN' with 'JOIN'*"],
    ['a JOIN b ON a.x = b.x MANY TO ONE JOINN c ON a.x = c.x', "HANA-SYN-021:JOINN|Unknown keyword 'JOINN' after 'ONE'. Did you mean 'JOIN'?|Replace 'JOINN' with 'JOIN'*"],
  ];
  for (const [from, expected] of cases) {
    for (const src of placements(`SELECT a.x FROM ${from}`)) assert.deepEqual(rows(src), [expected], src);
  }
  // A mistake after the broken join is still reported
  assert.deepEqual(rows('SELECT a.x FROM a JOIN b ON a.x = b.x MANY TO ONE c ON a.x = c.x WHERE a.x 1;').sort(), [
    "HANA-SYN-024:1|Missing operator between 'x' and '1'.|",
    missing('JOIN', 'ONE'),
  ]);
  // The preferred QuickFix completes the join
  for (const src of ['SELECT a.x FROM a LEFT OUTER MANY TO ONE c ON a.x = c.x;', 'SELECT a.x FROM a LEFT OUTER MANY TO JOIN c ON a.x = c.x;', 'SELECT a.x FROM a MANY TO EXACT JOIN c ON a.x = c.x;']) {
    const fixes = syntaxDiags(src)[0].fixes;
    assert.deepEqual(rows(applyTextEdits(src, (fixes.find((x) => x.isPreferred) ?? fixes[2]).edits)), [], src);
  }
});

test('parser: a join condition without an operand before a join cardinality (HANA-SYN-025 item 7)', () => {
  const missing: Array<[string, string]> = [
    ['ON', "HANA-SYN-025:ON|Incomplete join: missing join condition after 'ON'.|"],
    ['ON NOT', "HANA-SYN-025:NOT|Incomplete condition: missing operand after 'NOT'.|"],
    ['ON a.x = b.x AND NOT', "HANA-SYN-025:NOT|Incomplete condition: missing operand after 'NOT'.|"],
    ['ON EXISTS', "HANA-SYN-025:EXISTS|Incomplete EXISTS predicate: missing subquery after 'EXISTS'.|"],
  ];
  const sides = ['MANY', 'ONE', 'EXACT ONE'];
  for (const [condition, expected] of missing) {
    for (const left of sides) {
      for (const right of sides) {
        for (const next of ['JOIN c ON a.x = c.x', "CASE JOIN WHEN a.k = 'A' THEN RETURN (y) FROM c ON a.x = c.x END d"]) {
          for (const src of placements(`SELECT a.x FROM a JOIN b ${condition} ${left} TO ${right} ${next}`)) assert.deepEqual(rows(src), [expected], src);
        }
      }
    }
  }
  // Without the `TO` the word is a column
  assert.deepEqual(rows('SELECT a.x FROM a JOIN b ON one = b.x;'), []);
  assert.deepEqual(rows('SELECT a.x FROM a JOIN b ON NOT many = b.x;'), []);
});

test('parser: a JOIN or a comma of a FROM clause without a table (HANA-SYN-025 item 7)', () => {
  const join = "HANA-SYN-025:JOIN|Incomplete join: missing table reference after 'JOIN'.|";
  const comma = "HANA-SYN-025:,|Incomplete 'FROM' clause: missing table reference after ','.|Remove trailing ','*";
  const cases: Array<[string, string]> = [
    ['a JOIN', join],
    ['a CROSS JOIN', join],
    ['a JOIN WHERE a.x = 1', join],
    ['a JOIN ON a.x = 1', join],
    ['a JOIN USING (x)', join],
    ['a JOIN LEFT JOIN b ON a.x = b.x', join],
    ['a JOIN MANY TO ONE JOIN b ON a.x = b.x', join],
    ['a JOIN, b', join],
    ['a JOIN b ON a.x = b.x MANY TO ONE JOIN', join],
    ['a JOIN b ON a.x = b.x MANY TO ONE JOIN WHERE a.x = 1', join],
    ['(SELECT x FROM a JOIN) c', join],
    ['a, WHERE a.x = 1', comma],
    ['a, ORDER BY a.x', comma],
    ['a, LEFT JOIN b ON a.x = b.x', comma],
    ['a JOIN b ON a.x = b.x, WHERE a.x = 1', comma],
    ['(SELECT x FROM a, WHERE x = 1) c', comma],
  ];
  for (const [from, expected] of cases) {
    for (const src of placements(`SELECT a.x FROM ${from}`)) assert.deepEqual(rows(src), [expected], src);
  }
  assert.deepEqual(rows('UPDATE t SET a = 1 FROM t, WHERE t.a = 2;'), [comma]);
  assert.deepEqual(rows('UPDATE t SET a = 1 FROM t JOIN WHERE t.a = 2;'), [join]);
  // The next statement of a block is no table
  assert.deepEqual(rows(block('  SELECT x FROM t JOIN\n  a = 1;')), [join]);
  assert.deepEqual(rows(block('  SELECT x FROM t,\n  a = 1;')), [comma]);
  // A comma right before the end is a trailing comma, two in a row are consecutive ones (HANA-SYN-024)
  assert.deepEqual(rows('SELECT a FROM t,'), ["HANA-SYN-024:,|Unexpected trailing ',' before 'EOF'.|Remove trailing ','*"]);
  assert.deepEqual(rows('SELECT a FROM t,;'), ["HANA-SYN-024:,|Trailing ',' before ';'.|Remove trailing ','*"]);
  assert.deepEqual(rows('SELECT a FROM t, , u;'), ["HANA-SYN-024:,|Consecutive ',' separators; missing list element.|Remove extra ','*"]);
});

test('parser: complete join cardinalities, and tables and aliases named like their words, stay clean (negative)', () => {
  const sides = ['MANY', 'ONE', 'EXACT ONE'];
  const valid: string[] = [];
  for (const type of ['', 'INNER ', 'LEFT ', 'LEFT OUTER ', 'RIGHT OUTER ', 'FULL OUTER ']) {
    for (const left of sides) for (const right of sides) valid.push(`a ${type}${left} TO ${right} JOIN c ON a.x = c.x`);
  }
  valid.push(
    'a JOIN b ON a.x = b.x MANY TO ONE JOIN c ON a.x = c.x',
    'a ONE',
    'a EXACT',
    'a AS MANY',
    'a MANY WHERE MANY.x = 1',
    'a ONE, b MANY',
    'a ONE JOIN b ON ONE.x = b.x',
    'a JOIN b ONE ON a.x = ONE.x',
    'a MANY MANY TO ONE JOIN b ON MANY.x = b.x',
    'a ONE LEFT OUTER MANY TO ONE JOIN b MANY ON ONE.x = MANY.x',
    'one',
    'many m WHERE m.x = 1',
    'one JOIN many ON one.x = many.x',
    'a, exact WHERE a.x = 1',
    'a JOIN offset ON a.x = offset.x',
    'a, offset o',
    'a, LATERAL (SELECT x FROM b) c',
    'a JOIN (SELECT x FROM b) c ON a.x = c.x',
  );
  for (const from of valid) {
    for (const src of placements(`SELECT 1 AS x FROM ${from}`)) assert.deepEqual(rows(src), [], src);
  }
  // Statements that the parser does not model: a cardinality ends the condition before it
  for (const left of sides) {
    for (const right of sides) {
      const src = `ALTER VIEW v AS SELECT a.x FROM a JOIN b ON a.x = b.x ${left} TO ${right} JOIN c ON (a.x = c.x) WHERE a.x = 1;`;
      assert.deepEqual(rows(src), [], src);
    }
  }
  // A column after a complete condition is a missing operator, not a cardinality
  assert.deepEqual(rows('SELECT a.x FROM a JOIN b ON a.x = b.x one = 1;'), ["HANA-SYN-024:one|Missing logical or comparison operator before 'one'.|"]);
});

/** `FROM parcels p` with a `CASE JOIN` of these branches. */
const caseJoin = (branches: string, rest = ' AS d'): string => `parcels p LEFT OUTER MANY TO ONE CASE JOIN ${branches} END${rest}`;
const DEPOTS = "WHEN p.kind = 'A' THEN RETURN (city) FROM depots ON p.depot_id = depots.id";
const HUBS = 'WHEN p.kind IN (1, 2) AND p.zone > 3 THEN RETURN city, zip FROM "S"."hubs" AS h ON p.hub_id = h.id AND h.open = 1';
const OTHER = 'ELSE RETURN (name, zip) FROM places pl ON p.place_id = pl.id';

test('parser: a CASE JOIN and the clauses after its END stay clean (negative)', () => {
  const valid = [
    caseJoin(DEPOTS),
    caseJoin(HUBS),
    caseJoin(`${DEPOTS} ${HUBS}`),
    caseJoin(`${DEPOTS} ${OTHER}`),
    caseJoin(`${DEPOTS} ${HUBS} ${OTHER}`, ' d'),
    caseJoin(DEPOTS, ''),
    caseJoin(DEPOTS, ' "D"'),
    caseJoin(DEPOTS, ' WHERE p.id > 1'),
    caseJoin(`${DEPOTS} ${OTHER}`, ' ORDER BY p.id'),
    caseJoin(DEPOTS, ' AS d WHERE d.city = 1 GROUP BY p.id HAVING COUNT(*) > 1 ORDER BY p.id LIMIT 5'),
    caseJoin(DEPOTS, ' AS d INNER JOIN q ON d.city = q.city MANY TO ONE JOIN r ON q.id = r.id'),
    caseJoin(DEPOTS, ' LEFT JOIN q ON p.id = q.id'),
    caseJoin(DEPOTS, ` AS d LEFT OUTER MANY TO ONE CASE JOIN ${HUBS} END AS e WHERE p.id = 1`),
    caseJoin(DEPOTS, ' AS d, others o WHERE o.id = p.id'),
    caseJoin(DEPOTS, ' AS d UNION ALL SELECT 2 AS x FROM parcels'),
    `(SELECT p.id FROM ${caseJoin(`${DEPOTS} ${OTHER}`, ' AS d WHERE p.id = 2')}) s WHERE s.id > 1`,
    // The WHEN, THEN, ELSE and END of a CASE expression in a condition
    caseJoin('WHEN CASE WHEN p.a = 1 THEN 2 ELSE 3 END = 2 THEN RETURN (c) FROM t ON p.id = CASE WHEN t.a = 1 THEN t.b ELSE 0 END'),
    caseJoin('WHEN p.a = 1 THEN RETURN (c) FROM (SELECT id, c FROM z WHERE a = 1) t ON p.id = t.id'),
    // Every keyword on a line of its own: no statement of a block starts there
    caseJoin(`\n${DEPOTS} ${HUBS} ${OTHER}`.replace(/ (WHEN|THEN|RETURN|FROM|ON|ELSE) /g, '\n$1 '), '\nAS d\nWHERE p.id = 1').replace(' END', '\nEND'),
  ];
  for (const from of valid) {
    const query = `SELECT 1 AS x FROM ${from}`;
    // `ALTER VIEW`: a statement that the parser does not model
    for (const src of [...placements(query), `CREATE VIEW v AS ${query};`, `ALTER VIEW v AS ${query};`]) assert.deepEqual(rows(src), [], src);
  }
});

test('parser: mistakes in the branches of a CASE JOIN and after its END (HANA-SYN-023, 024, 025)', () => {
  const operator = (span: string, message: string): string => `HANA-SYN-024:${span}|${message}|`;
  // These are found in statements that the parser does not model, too
  const everywhere: Array<[string, string]> = [
    [caseJoin('WHEN p.kind = THEN RETURN (city) FROM t ON p.a = t.a'), operator('=', "Dangling operator '=' before 'THEN'.")],
    [caseJoin("WHEN p.kind 'A' THEN RETURN (city) FROM t ON p.a = t.a"), operator("'A'", "Missing operator between 'kind' and ''A''.")],
    [caseJoin('WHEN p.kind = 1 p.x = 1 THEN RETURN (city) FROM t ON p.a = t.a'), operator('p', "Missing logical or comparison operator before 'p'.")],
    [caseJoin('WHEN p.kind = 1 THEN RETURN (city) FROM t ON p.a ='), operator('=', "Dangling operator '=' before 'END'.")],
    [caseJoin('WHEN p.kind = 1 THEN RETURN (city) FROM t ON p.a t.a'), operator('t', "Missing operator between 'a' and 't'.")],
    [caseJoin(`WHEN p.kind = 1 THEN RETURN (city) FROM t ON p.a = t.a AND ${DEPOTS}`), operator('AND', "Dangling operator 'AND' before 'WHEN'.")],
    [caseJoin(`${DEPOTS} ELSE RETURN (city) FROM t ON p.a t.a`), operator('t', "Missing operator between 'a' and 't'.")],
    [caseJoin(DEPOTS, ' AS d WHERE p.id 1'), operator('1', "Missing operator between 'id' and '1'.")],
    [caseJoin(DEPOTS, ' WHERE p.id 1'), operator('1', "Missing operator between 'id' and '1'.")],
    [caseJoin(DEPOTS, ' AS d JOIN q ON d.a q.b'), operator('q', "Missing operator between 'a' and 'q'.")],
  ];
  for (const [from, expected] of everywhere) {
    const query = `SELECT 1 AS x FROM ${from}`;
    for (const src of [...placements(query), `ALTER VIEW v AS ${query};`]) assert.deepEqual(rows(src), [expected], src);
  }
  const missing = (production: string, word: string, after: string): string =>
    `HANA-SYN-025:${after}|Incomplete ${production}: missing '${word}' after '${after}'.|Insert '${word}'*`;
  const parsed: Array<[string, string]> = [
    [caseJoin('p.a = 1 THEN RETURN (city) FROM t ON p.a = t.a'), missing('CASE JOIN', 'WHEN', 'JOIN')],
    [caseJoin('WHEN p.a = 1 RETURN (city) FROM t ON p.a = t.a'), missing('CASE JOIN', 'THEN', '1')],
    [caseJoin('WHEN p.a = 1 THEN (city) FROM t ON p.a = t.a'), missing('CASE JOIN', 'RETURN', 'THEN')],
    [caseJoin(`WHEN p.a = 1 THEN RETURN (city) FROM t ON p.a = t.b ${DEPOTS.slice('WHEN '.length)}`), missing('CASE JOIN', 'WHEN', 'b')],
    [caseJoin(`${DEPOTS} ELSE (city) FROM t ON p.a = t.a`), missing('CASE JOIN', 'RETURN', 'ELSE')],
    [caseJoin('WHEN p.a = 1 THEN RETURN (city) FROM t'), missing('join', 'ON', 't')],
    [caseJoin(`WHEN p.a = 1 THEN RETURN (city) FROM t ${DEPOTS}`), missing('join', 'ON', 't')],
    [`parcels p LEFT OUTER MANY TO ONE CASE ${DEPOTS} END AS d`, missing('join', 'JOIN', 'CASE')],
    [caseJoin('WHEN p.a = 1 THEN RETRUN (city) FROM t ON p.a = t.a'), "HANA-SYN-021:RETRUN|Unknown keyword 'RETRUN' after 'THEN'. Did you mean 'RETURN'?|Replace 'RETRUN' with 'RETURN'*"],
    [caseJoin('WHEN p.a = 1 THEN RETURN (city zip) FROM t ON p.a = t.a'), "HANA-SYN-023:zip|Expected ',' before 'zip'.|Insert ','*"],
    [caseJoin('WHEN p.a = 1 THEN RETURN (city) FROM t ON'), "HANA-SYN-025:ON|Incomplete join: missing join condition after 'ON'.|"],
    [caseJoin(DEPOTS, ' AS d WHEREE p.id = 1'), "HANA-SYN-021:WHEREE|Unknown keyword 'WHEREE' after FROM item. Did you mean 'WHERE'?|Replace 'WHEREE' with 'WHERE'*"],
  ];
  for (const [from, expected] of parsed) {
    for (const src of placements(`SELECT 1 AS x FROM ${from}`)) assert.deepEqual(rows(src), [expected], src);
  }
  // Without its END, only the open block is reported
  assert.deepEqual(rows(`SELECT 1 AS x FROM parcels p LEFT OUTER MANY TO ONE CASE JOIN ${DEPOTS};`), ["HANA-SYN-020:CASE|Unclosed 'CASE' block; expected 'END'.|"]);
});

test('parser: EXISTS and NOT without an operand at the start of an IF, ELSEIF or WHILE condition (HANA-SYN-025)', () => {
  const exists = "HANA-SYN-025:EXISTS|Incomplete EXISTS predicate: missing subquery after 'EXISTS'.|";
  const not = "HANA-SYN-025:NOT|Incomplete condition: missing operand after 'NOT'.|";
  for (const [word, expected] of [['EXISTS', exists], ['NOT', not], ['NOT EXISTS', exists], ['/* c */ EXISTS', exists], ['EXISTS AND a = 1', exists], ['NOT OR a = 1', not]]) {
    for (const src of [`IF ${word} THEN a = 1; END IF;`, `IF a = 1 THEN a = 2; ELSEIF ${word} THEN a = 1; END IF;`, `WHILE ${word} DO a = 1; END WHILE;`]) {
      assert.deepEqual(rows(block(`  ${src}`)), [expected], src);
    }
  }
  for (const src of [
    'IF EXISTS (SELECT 1 FROM u) THEN a = 1; ELSEIF NOT EXISTS (SELECT 1 FROM v) THEN a = 2; END IF;',
    'WHILE EXISTS (SELECT 1 FROM u) DO a = 1; END WHILE;',
    'IF NOT a = 1 THEN a = 1; ELSEIF NOT (a = 2) THEN a = 2; END IF;',
    'WHILE NOT a = 1 DO a = 1; END WHILE;',
    // not reserved: a variable may have the name
    'IF exists = 1 THEN a = 1; END IF;',
    'DROP TABLE t IF EXISTS;',
    'CREATE TABLE t IF NOT EXISTS (a INT);',
    'CREATE TABLE IF NOT EXISTS t (a INT);',
  ]) {
    assert.deepEqual(rows(block(`  ${src}`)), [], src);
    if (!/^(IF|WHILE)/.test(src)) assert.deepEqual(rows(src), [], src);
  }
});

test('parser: IN without parentheses, repeated and conflicting modifiers (HANA-SYN-024)', () => {
  const cases: Array<[string, string]> = [
    ['SELECT a FROM t WHERE a IN 1, 2;', "HANA-SYN-024:1|Expected '(' before '1': the values after 'IN' are enclosed in parentheses.|Enclose the IN list in parentheses*"],
    ['SELECT a FROM t WHERE a IN 1, 2 ORDER BY a;', "HANA-SYN-024:1|Expected '(' before '1': the values after 'IN' are enclosed in parentheses.|Enclose the IN list in parentheses*"],
    // The list may go on after `AND`: no QuickFix
    ['SELECT a FROM t WHERE a IN 1, 2 AND b = 1;', "HANA-SYN-024:1|Expected '(' before '1': the values after 'IN' are enclosed in parentheses.|"],
    ['SELECT DISTINCT DISTINCT a FROM t;', "HANA-SYN-024:DISTINCT|Unexpected 'DISTINCT' after 'DISTINCT'.|Remove duplicate 'DISTINCT'*"],
    ['SELECT DISTINCT ALL a FROM t;', "HANA-SYN-024:ALL|Unexpected 'ALL' after 'DISTINCT'.|Remove 'ALL'"],
    ['SELECT COUNT(DISTINCT DISTINCT a) FROM t;', "HANA-SYN-024:DISTINCT|Unexpected 'DISTINCT' after 'DISTINCT'.|Remove duplicate 'DISTINCT'*"],
    ['SELECT a FROM t ORDER BY a ASC DESC;', "HANA-SYN-024:DESC|Unexpected 'DESC' after 'ASC'.|Remove 'DESC'"],
    ['SELECT a FROM t ORDER BY a DESC DESC;', "HANA-SYN-024:DESC|Unexpected 'DESC' after 'DESC'.|Remove duplicate 'DESC'*"],
    ['SELECT RANK() OVER (ORDER BY a ASC DESC) FROM t;', "HANA-SYN-024:DESC|Unexpected 'DESC' after 'ASC'.|Remove 'DESC'"],
  ];
  for (const [src, expected] of cases) {
    assert.deepEqual(rows(src), [expected], src);
    assert.deepEqual(rows(block(`  ${src}`)), [expected], `block: ${src}`);
  }
});

test('parser: QuickFixes for a missing ON, AS or IN parentheses and a repeated modifier', () => {
  const fixed = (src: string, title: string): string => {
    const fix = syntaxDiags(src).flatMap((d) => d.fixes).find((f) => f.title === title);
    assert.ok(fix, `${src}: no '${title}'`);
    return applyTextEdits(src, fix.edits);
  };
  assert.equal(fixed('SELECT a FROM t JOIN u WHERE a = 1;', "Insert 'ON'"), 'SELECT a FROM t JOIN u ON WHERE a = 1;');
  assert.equal(fixed('WITH c (SELECT 1 FROM DUMMY) SELECT * FROM c;', "Insert 'AS'"), 'WITH c AS (SELECT 1 FROM DUMMY) SELECT * FROM c;');
  assert.equal(fixed('SELECT CAST(a INT) FROM t;', "Insert 'AS'"), 'SELECT CAST(a AS INT) FROM t;');
  assert.equal(fixed('SELECT a FROM t WHERE a IN 1, 2 ORDER BY a;', 'Enclose the IN list in parentheses'), 'SELECT a FROM t WHERE a IN (1, 2) ORDER BY a;');
  assert.equal(fixed('SELECT a FROM t WHERE a IN 1, 2;', 'Enclose the IN list in parentheses'), 'SELECT a FROM t WHERE a IN (1, 2);');
  assert.equal(fixed('SELECT DISTINCT DISTINCT a FROM t;', "Remove duplicate 'DISTINCT'"), 'SELECT DISTINCT a FROM t;');
  assert.equal(fixed('SELECT a FROM t ORDER BY a ASC DESC;', "Remove 'DESC'"), 'SELECT a FROM t ORDER BY a ASC;');
  // The deterministic fixes leave a clean statement
  for (const src of ['WITH c (SELECT 1 FROM DUMMY) SELECT * FROM c;', 'SELECT CAST(a INT) FROM t;', 'SELECT a FROM t WHERE a IN 1, 2;', 'SELECT DISTINCT DISTINCT a FROM t;']) {
    const d = syntaxDiags(src)[0];
    assert.deepEqual(rows(applyTextEdits(src, d.fixes.find((f) => f.isPreferred)!.edits)), [], src);
  }
});

test('parser: complete joins, lists, casts and windows stay clean (negative)', () => {
  const valid = [
    'SELECT a FROM t CROSS JOIN u WHERE a = 1;',
    'SELECT a FROM t NATURAL JOIN u;',
    'SELECT a FROM t INNER JOIN u USING (a);',
    'SELECT a FROM t JOIN u JOIN v ON u.b = v.b ON t.a = u.a;',
    'SELECT a FROM t JOIN u CROSS JOIN v ON t.a = u.a;',
    "SELECT a FROM t JOIN u FOR SYSTEM_TIME AS OF '2020-01-01' ON t.a = u.a;",
    'SELECT a FROM t WHERE a IN (SELECT b FROM u) AND b IN (:lt) AND c IN :lt;',
    "SELECT CAST(a AS INT), CAST(NULL AS VARCHAR(10)), CAST(a + 1 AS DECIMAL(10, 2)) FROM t;",
    'SELECT a FROM t LIMIT 10 OFFSET 5;',
    'SELECT a FROM t UNION ALL SELECT b FROM u UNION DISTINCT SELECT c FROM v;',
    'WITH c AS (SELECT 1 AS x FROM DUMMY) SELECT * FROM c;',
    'WITH c (x, y) AS (SELECT 1, 2 FROM DUMMY) SELECT * FROM c;',
    'SELECT ROW_NUMBER() OVER () FROM t;',
    'SELECT ROW_NUMBER() OVER (PARTITION BY a ORDER BY b DESC NULLS LAST) FROM t;',
    'SELECT a FROM t WHERE NOT EXISTS (SELECT 1 FROM u) AND NOT a = 1;',
    'SELECT DISTINCT a FROM t ORDER BY a ASC, b DESC;',
    // `NOT`, `EXISTS` and `OVER` are not reserved: a column or alias outside a predicate slot
    'SELECT exists FROM t;',
    'SELECT a AS over, SUM(b) over FROM t GROUP BY a;',
    // `IN` inside a call takes a plain operand
    "SELECT OCCURRENCES_REGEXPR('a' IN s), SUBSTR_REGEXPR('[0-9]+' IN s) FROM t;",
  ];
  for (const src of valid) {
    assert.deepEqual(rows(src), [], src);
    assert.deepEqual(rows(block(`  ${src}`)), [], `block: ${src}`);
  }
  // A view parameter after a missing `,` is not an IN list
  assert.deepEqual(rows("CREATE VIEW v (IN p1 NVARCHAR(10) DEFAULT '' IN p2 INT) AS SELECT 1 AS x FROM DUMMY;"), [
    "HANA-SYN-023:IN|Expected ',' before parameter 'IN'.|Insert ','*",
  ]);
});

test('parser: incomplete UPDATE, INSERT, DELETE and MERGE statements (HANA-SYN-025 item 8)', () => {
  const cases: Array<[string, string]> = [
    ['UPDATE orders SET;', "HANA-SYN-025:SET|Incomplete UPDATE statement: missing an assignment after 'SET'.|"],
    ['UPDATE orders SET WHERE id = 1;', "HANA-SYN-025:SET|Incomplete UPDATE statement: missing an assignment after 'SET'.|"],
    ['UPDATE orders SET FROM t WHERE a = 1;', "HANA-SYN-025:SET|Incomplete UPDATE statement: missing an assignment after 'SET'.|"],
    ['UPDATE orders SET WITH HINT (NO_CS_JOIN);', "HANA-SYN-025:SET|Incomplete UPDATE statement: missing an assignment after 'SET'.|"],
    ['UPDATE orders SET , b = 2;', "HANA-SYN-025:SET|Incomplete UPDATE statement: missing an assignment after 'SET'.|"],
    ['UPDATE orders;', "HANA-SYN-025:orders|Incomplete UPDATE statement: missing a SET clause after 'orders'.|"],
    ['UPDATE orders o WHERE o.id = 1;', "HANA-SYN-025:o|Incomplete UPDATE statement: missing a SET clause after 'o'.|"],
    ['UPDATE orders a = 1 WHERE b = 2;', "HANA-SYN-025:orders|Incomplete UPDATE statement: missing 'SET' after 'orders'.|Insert 'SET'*"],
    ['UPDATE orders AS o o.a = 1;', "HANA-SYN-025:o|Incomplete UPDATE statement: missing 'SET' after 'o'.|Insert 'SET'*"],
    ['INSERT INTO t VALUES 1, 2;', "HANA-SYN-025:VALUES|Incomplete INSERT statement: missing '(' after 'VALUES'.|Enclose the VALUES list in parentheses*"],
    ['INSERT INTO t VALUES;', "HANA-SYN-025:VALUES|Incomplete INSERT statement: missing a value list after 'VALUES'.|"],
    ['UPSERT t VALUES 1 WITH PRIMARY KEY;', "HANA-SYN-025:VALUES|Incomplete UPSERT statement: missing '(' after 'VALUES'.|Enclose the VALUES list in parentheses*"],
    ['INSERT INTO t (a, b) (1, 2);', "HANA-SYN-025:)|Incomplete INSERT statement: missing 'VALUES' after ')'.|Insert 'VALUES'*"],
    ['INSERT INTO t (1, 2);', "HANA-SYN-025:t|Incomplete INSERT statement: missing 'VALUES' after 't'.|Insert 'VALUES'*"],
    ["REPLACE t (2, 'x') WHERE a = 2;", "HANA-SYN-025:t|Incomplete REPLACE statement: missing 'VALUES' after 't'.|Insert 'VALUES'*"],
    ['INSERT INTO t (a, b);', "HANA-SYN-025:)|Incomplete INSERT statement: missing a VALUES list or a query after ')'.|"],
    ['INSERT INTO VALUES (1);', "HANA-SYN-025:INTO|Incomplete INSERT statement: missing table name after 'INTO'.|"],
    ['INSERT INTO (a) VALUES (1);', "HANA-SYN-025:INTO|Incomplete INSERT statement: missing table name after 'INTO'.|"],
    ['UPSERT VALUES (1);', "HANA-SYN-025:UPSERT|Incomplete UPSERT statement: missing table name after 'UPSERT'.|"],
    ['DELETE FROM WHERE a = 1;', "HANA-SYN-025:FROM|Incomplete DELETE statement: missing table name after 'FROM'.|"],
    ['DELETE FROM;', "HANA-SYN-025:FROM|Incomplete DELETE statement: missing table name after 'FROM'.|"],
    ['DELETE WHERE a = 1;', "HANA-SYN-025:DELETE|Incomplete DELETE statement: missing table name after 'DELETE'.|"],
    ['DELETE HISTORY FROM WHERE a = 1;', "HANA-SYN-025:FROM|Incomplete DELETE statement: missing table name after 'FROM'.|"],
    ['MERGE INTO t ON t.a = s.a WHEN MATCHED THEN UPDATE SET a = 1;', "HANA-SYN-025:ON|Incomplete MERGE statement: missing 'USING <source>' before 'ON'.|"],
    ['MERGE INTO t AS x s ON x.a = s.a WHEN MATCHED THEN DELETE;', "HANA-SYN-025:s|Incomplete MERGE statement: missing 'USING <source>' before 's'.|"],
    ['MERGE INTO t (SELECT a FROM u) s ON t.a = s.a WHEN MATCHED THEN DELETE;', "HANA-SYN-025:(|Incomplete MERGE statement: missing 'USING <source>' before '('.|"],
    ['MERGE INTO USING s ON t.a = s.a WHEN MATCHED THEN DELETE;', "HANA-SYN-025:INTO|Incomplete MERGE statement: missing table name after 'INTO'.|"],
    ['MERGE INTO t USNG s ON t.a = s.a WHEN MATCHED THEN DELETE;', "HANA-SYN-021:USNG|Unknown keyword 'USNG' after MERGE target. Did you mean 'USING'?|Replace 'USNG' with 'USING'*"],
  ];
  for (const [src, expected] of cases) {
    assert.deepEqual(rows(src), [expected], src);
    assert.deepEqual(rows(block(`  ${src}`)), [expected], `block: ${src}`);
  }
  // Before the END of a block: the missing assignment only, not the missing `;` as well
  assert.deepEqual(rows('DO BEGIN\n  UPDATE orders SET\nEND;'), ["HANA-SYN-025:SET|Incomplete UPDATE statement: missing an assignment after 'SET'.|"]);
  assert.deepEqual(rows('DO BEGIN\n  UPDATE orders\nEND;'), ["HANA-SYN-025:orders|Incomplete UPDATE statement: missing a SET clause after 'orders'.|"]);
});

test('parser: QuickFixes for a missing SET, VALUES or value list parentheses', () => {
  const fixed = (src: string): string => {
    const fix = syntaxDiags(src).flatMap((d) => d.fixes).find((f) => f.isPreferred);
    assert.ok(fix, `${src}: no preferred fix`);
    return applyTextEdits(src, fix.edits);
  };
  const cases: Array<[string, string]> = [
    ['UPDATE orders a = 1 WHERE b = 2;', 'UPDATE orders SET a = 1 WHERE b = 2;'],
    ['UPDATE orders AS o o.a = 1;', 'UPDATE orders AS o SET o.a = 1;'],
    ['INSERT INTO t (a, b) (1, 2);', 'INSERT INTO t (a, b) VALUES (1, 2);'],
    ['INSERT INTO t(1, 2);', 'INSERT INTO t VALUES(1, 2);'],
    ["INSERT INTO t VALUES 1, 'x' WITH NOWAIT;", "INSERT INTO t VALUES (1, 'x') WITH NOWAIT;"],
    ['INSERT INTO t VALUES 1, f(2, 3);', 'INSERT INTO t VALUES (1, f(2, 3));'],
    ['UPSERT t VALUES 1 WITH PRIMARY KEY;', 'UPSERT t VALUES (1) WITH PRIMARY KEY;'],
  ];
  for (const [src, expected] of cases) {
    const out = fixed(src);
    assert.equal(out, expected, src);
    // The deterministic fixes leave a clean statement
    assert.deepEqual(rows(out), [], out);
  }
});

test('parser: complete UPDATE, INSERT, DELETE and MERGE statements stay clean (negative)', () => {
  const valid = [
    'UPDATE t SET a = 1, b = 2 WHERE c = 1;',
    'UPDATE t SET a = t2.b FROM t, t2 WHERE t.id = t2.id;',
    'UPDATE t AS x SET a = 1;',
    'UPDATE TOP 10 t SET a = 1;',
    'UPDATE t PARTITION (1) SET a = 1;',
    "UPDATE t FOR PORTION OF APPLICATION_TIME FROM '2020-01-01' TO '2021-01-01' SET a = 1;",
    'UPDATE t SET (WITH c AS (SELECT 1 AS a FROM DUMMY) SELECT a FROM c);',
    'UPDATE t FROM t, u SET a = u.a WHERE t.id = u.id;',
    'INSERT INTO t VALUES (1, 2);',
    'INSERT INTO t (a, b) SELECT a, b FROM u;',
    'INSERT INTO t (a, b) (SELECT a, b FROM u);',
    'INSERT INTO t WITH c AS (SELECT 1 AS a FROM DUMMY) SELECT a FROM c;',
    'INSERT INTO t PARTITION 1 VALUES (1);',
    'DELETE FROM t;',
    'DELETE t WHERE a = 1;',
    'DELETE HISTORY FROM t WHERE a = 1;',
    'DELETE WHERE CURRENT OF c;',
    'MERGE INTO t USING s ON t.a = s.a WHEN MATCHED THEN UPDATE SET a = s.a;',
    'MERGE INTO t PARTITION (1) AS x USING s ON x.a = s.a WHEN MATCHED THEN DELETE;',
    'MERGE DELTA OF t;',
    'UPSERT t VALUES (1) WITH PRIMARY KEY;',
    "REPLACE t VALUES (2, 'x') WHERE a = 2;",
  ];
  for (const src of valid) assert.deepEqual(rows(src), [], src);
  const body = [
    '  DECLARE lt TABLE (a INT);',
    '  DECLARE ls TABLE (a INT);',
    '  INSERT INTO :lt VALUES (1);',
    '  :lt.INSERT((2));',
    '  UPDATE t SET a = 1 WHERE CURRENT OF c;',
    '  MERGE INTO :lt AS x USING :ls s ON x.a = s.a WHEN NOT MATCHED THEN INSERT VALUES (s.a);',
  ].join('\n');
  assert.deepEqual(rows(block(body)), [], body);
});

test('parser and walker: incomplete SQLScript statements (HANA-SYN-025 item 9)', () => {
  const inBlock: Array<[string, string]> = [
    ['  DECLARE x INT DEFAULT;', "HANA-SYN-025:DEFAULT|Incomplete variable declaration: missing a value after 'DEFAULT'.|"],
    ['  DECLARE e CONDITION FOR SQL_ERROR_CODE;', "HANA-SYN-025:SQL_ERROR_CODE|Incomplete condition declaration: missing error code after 'SQL_ERROR_CODE'.|"],
    ['  DECLARE e CONDITION FOR;', "HANA-SYN-025:FOR|Incomplete condition declaration: missing 'SQL_ERROR_CODE <n>' after 'FOR'.|"],
    ['  DECLARE e CONDITION FOR SQL_ERROR_CODE :a;', "HANA-SYN-042::a|Unexpected ':a' after 'SQL_ERROR_CODE'; expected an integer error code.|"],
    ['  DECLARE e CONDITION FOR SQL_EROR_CODE 1;', "HANA-SYN-021:SQL_EROR_CODE|Unknown keyword 'SQL_EROR_CODE' after 'FOR'. Did you mean 'SQL_ERROR_CODE'?|Replace 'SQL_EROR_CODE' with 'SQL_ERROR_CODE'*"],
    ['  DECLARE CURSOR d SELECT x FROM t;', "HANA-SYN-025:d|Incomplete cursor declaration: missing 'FOR' after 'd'.|Insert 'FOR'*"],
    ['  DECLARE d CURSOR WITH w AS (SELECT 1 AS x FROM DUMMY) SELECT x FROM w;', "HANA-SYN-025:CURSOR|Incomplete cursor declaration: missing 'FOR' after 'CURSOR'.|Insert 'FOR'*"],
    ['  DECLARE CURSOR d (p INT) SELECT :p AS x FROM DUMMY;', "HANA-SYN-025:)|Incomplete cursor declaration: missing 'FOR' after ')'.|Insert 'FOR'*"],
    ['  DECLARE CURSOR d;', "HANA-SYN-025:d|Incomplete cursor declaration: missing 'FOR <query>' after 'd'.|"],
    ['  DECLARE CURSOR d FOR;', "HANA-SYN-025:FOR|Incomplete cursor declaration: missing query after 'FOR'.|"],
    ['  OPEN;', "HANA-SYN-025:OPEN|Incomplete OPEN statement: missing cursor name after 'OPEN'.|"],
    ['  CLOSE;', "HANA-SYN-025:CLOSE|Incomplete CLOSE statement: missing cursor name after 'CLOSE'.|"],
    ['  FETCH;', "HANA-SYN-025:FETCH|Incomplete FETCH statement: missing cursor name after 'FETCH'.|"],
    ['  FETCH c a;', "HANA-SYN-025:c|Incomplete FETCH statement: missing 'INTO' after 'c'.|Insert 'INTO'*"],
    ['  FETCH c INTO;', "HANA-SYN-025:INTO|Incomplete FETCH statement: missing a variable after 'INTO'.|"],
    ['  FETCH c INTO a b;', "HANA-SYN-023:b|Expected ',' before 'b'.|Insert ','*"],
    ['  FETCH c INOT a;', "HANA-SYN-021:INOT|Unknown keyword 'INOT' after cursor 'c'. Did you mean 'INTO'?|Replace 'INOT' with 'INTO'*"],
    ['  IF THEN a = 1; END IF;', "HANA-SYN-025:IF|Incomplete IF statement: missing condition after 'IF'.|"],
    ['  IF :a > 1 THEN a = 1; ELSEIF THEN a = 2; END IF;', "HANA-SYN-025:ELSEIF|Incomplete IF statement: missing condition after 'ELSEIF'.|"],
    ['  WHILE DO a = 1; END WHILE;', "HANA-SYN-025:WHILE|Incomplete WHILE statement: missing condition after 'WHILE'.|"],
    ['  FOR IN 1..3 DO a = 1; END FOR;', "HANA-SYN-025:FOR|Incomplete FOR loop: missing loop variable after 'FOR'.|"],
    ['  FOR AS c DO a = 1; END FOR;', "HANA-SYN-025:FOR|Incomplete FOR loop: missing loop variable after 'FOR'.|"],
    ['  FOR i 1..3 DO a = :i; END FOR;', "HANA-SYN-025:i|Incomplete FOR loop: missing 'IN' after 'i'.|Insert 'IN'*"],
    ['  FOR i REVERSE :a..:b DO a = :i; END FOR;', "HANA-SYN-025:i|Incomplete FOR loop: missing 'IN' after 'i'.|Insert 'IN'*"],
    ['  FOR r c DO a = 1; END FOR;', "HANA-SYN-025:r|Incomplete FOR loop: missing 'AS' after 'r'.|Insert 'AS'*"],
    ['  FOR r DO a = 1; END FOR;', "HANA-SYN-025:r|Incomplete FOR loop: missing 'IN <range>' or 'AS <cursor>' after 'r'.|"],
    ['  FOR i IN DO a = 1; END FOR;', "HANA-SYN-025:IN|Incomplete FOR loop: missing range after 'IN'.|"],
    ['  FOR i IN REVERSE DO a = 1; END FOR;', "HANA-SYN-025:REVERSE|Incomplete FOR loop: missing range after 'REVERSE'.|"],
    ['  FOR i IN 1 3 DO a = :i; END FOR;', "HANA-SYN-025:IN|Incomplete FOR loop: missing '..' in the range after 'IN'.|"],
    ['  FOR i IN ..3 DO a = :i; END FOR;', "HANA-SYN-025:..|Incomplete FOR loop: missing lower bound before '..'.|"],
    ['  FOR i IN 1.. DO a = :i; END FOR;', "HANA-SYN-025:..|Incomplete FOR loop: missing upper bound after '..'.|"],
    ['  FOR r AS DO a = 1; END FOR;', "HANA-SYN-025:AS|Incomplete FOR loop: missing cursor name after 'AS'.|"],
  ];
  for (const [body, expected] of inBlock) assert.deepEqual(rows(block(body)), [expected], body);
  // Before the END of a block: the missing value only, not the missing `;` as well
  assert.deepEqual(rows('DO BEGIN\n  DECLARE x INT DEFAULT\nEND;'), ["HANA-SYN-025:DEFAULT|Incomplete variable declaration: missing a value after 'DEFAULT'.|"]);
  // `FETCH c` + newline + the next statement: the missing `;`
  assert.deepEqual(rows(block('  FETCH c\n  CLOSE c;')), ["HANA-SYN-025:CLOSE|Missing ';' at end of preceding statement before 'CLOSE'.|Insert ';'*"]);
});

test('parser: the bounds of a FOR range are expressions (HANA-SYN-024 / 025)', () => {
  const loop = (range: string): string => block(`  FOR i IN ${range} DO a = :i; END FOR;`);
  /** A broken bound, its diagnostic before `..` / `DO`, and the bound after the preferred QuickFix. */
  const bounds: Array<[string, (next: string) => string, string?]> = [
    ['CASE a = 0 THEN 1 ELSE 2 END', () => "HANA-SYN-025:CASE|Incomplete CASE expression: missing 'WHEN' after 'CASE'.|Insert 'WHEN'*", 'CASE WHEN a = 0 THEN 1 ELSE 2 END'],
    ['CASE WHEN a = 0 1 ELSE 2 END', () => "HANA-SYN-025:0|Incomplete CASE expression: missing 'THEN' after '0'.|Insert 'THEN'*", 'CASE WHEN a = 0 THEN 1 ELSE 2 END'],
    ['a +', (next) => `HANA-SYN-024:+|Dangling operator '+' before '${next}'.|`],
    ['* 2', () => "HANA-SYN-024:*|Unexpected leading operator '*'.|"],
    ['a b', () => "HANA-SYN-024:b|Missing operator between 'a' and 'b'.|"],
    // The `DO` is there: `dd` is no typo of it
    ['a dd', () => "HANA-SYN-024:dd|Missing operator between 'a' and 'dd'.|"],
    ['fn(1 2)', () => "HANA-SYN-023:2|Expected ',' before '2'.|Insert ','*", 'fn(1, 2)'],
    ['a, b', (next) => `HANA-SYN-042:,|Unexpected ',' after FOR range bound; expected '${next}'.|`],
  ];
  for (const reverse of ['', 'REVERSE ']) {
    for (const [bound, expected, fixedBound] of bounds) {
      for (const [src, next, fixed] of [
        [loop(`${reverse}${bound} .. 9`), '..', loop(`${reverse}${fixedBound} .. 9`)],
        [loop(`${reverse}1 .. ${bound}`), 'DO', loop(`${reverse}1 .. ${fixedBound}`)],
      ]) {
        assert.deepEqual(rows(src), [expected(next)], src);
        const fix = syntaxDiags(src).flatMap((d) => d.fixes).find((f) => f.isPreferred);
        assert.equal(fix && applyTextEdits(src, fix.edits), fixedBound && fixed, src);
      }
    }
  }
  // Each bound is checked on its own; a header error leaves both unchecked
  assert.deepEqual(rows(loop('a + .. b *')), ["HANA-SYN-024:+|Dangling operator '+' before '..'.|", "HANA-SYN-024:*|Dangling operator '*' before 'DO'.|"]);
  assert.deepEqual(rows(loop('a + ..')), ["HANA-SYN-025:..|Incomplete FOR loop: missing upper bound after '..'.|"]);
  assert.deepEqual(rows(block('  FOR i a + .. 9 DO a = :i; END FOR;')), ["HANA-SYN-025:i|Incomplete FOR loop: missing 'IN' after 'i'.|Insert 'IN'*"]);
  // The body is checked as before
  assert.deepEqual(rows(block('  FOR i IN 1..a b DO a = :i +; END FOR;')), [
    "HANA-SYN-024:b|Missing operator between 'a' and 'b'.|",
    "HANA-SYN-024:+|Dangling operator '+' before ';'.|",
  ]);
  for (const range of [
    '1..a',
    '-1..-:a',
    ':a + 1 .. :b * 2 - 1',
    'REVERSE 1..RECORD_COUNT(:t) - 1',
    '1..CARDINALITY(:arr)',
    ':arr[1]..:t.c[:a]',
    '1..(SELECT COUNT(*) FROM t WHERE x = 1)',
    'CASE a WHEN 0 THEN 1 ELSE 2 END..CASE WHEN b = 0 THEN 1 ELSE 2 END',
    '1..?',
  ]) {
    assert.deepEqual(rows(loop(range)), [], range);
  }
});

test('header parser: routine parameters without a type and table types without columns (HANA-SYN-025 item 9)', () => {
  const cases: Array<[string, string]> = [
    ['CREATE PROCEDURE p (IN a, OUT o INT) AS BEGIN END;', "HANA-SYN-025:a|Incomplete parameter: missing data type after 'a'.|"],
    ['CREATE PROCEDURE p (a) AS BEGIN END;', "HANA-SYN-025:a|Incomplete parameter: missing data type after 'a'.|"],
    ['CREATE PROCEDURE p (IN a DEFAULT 1) AS BEGIN END;', "HANA-SYN-025:a|Incomplete parameter: missing data type after 'a'.|"],
    ["CREATE PROCEDURE p (@AnalyzerSuppress('HANA-LINT-005') IN a) AS BEGIN END;", "HANA-SYN-025:a|Incomplete parameter: missing data type after 'a'.|"],
    ['CREATE PROCEDURE p (IN a INT, OUT o TABLE) AS BEGIN END;', "HANA-SYN-025:TABLE|Incomplete parameter: missing column list after 'TABLE'.|"],
    ['CREATE PROCEDURE p (OUT o TABLE ()) AS BEGIN END;', "HANA-SYN-025:(|Incomplete table type: missing column definition after '('.|"],
    ['CREATE FUNCTION f () RETURNS TABLE () AS BEGIN RETURN SELECT 1 AS a FROM DUMMY; END;', "HANA-SYN-025:(|Incomplete table type: missing column definition after '('.|"],
    ['DO (IN a => 5) BEGIN SELECT :a FROM DUMMY; END;', "HANA-SYN-025:a|Incomplete parameter: missing data type after 'a'.|"],
    ['CREATE LIBRARY l AS BEGIN PUBLIC PROCEDURE m (IN a) AS BEGIN END; END;', "HANA-SYN-025:a|Incomplete parameter: missing data type after 'a'.|"],
  ];
  for (const [src, expected] of cases) assert.deepEqual(rows(src), [expected], src);
});

test('walker: an end label names the label of its block (HANA-SYN-020)', () => {
  assert.deepEqual(rows('DO BEGIN\n  BEGIN\n  END lbl;\nEND;'), ["HANA-SYN-020:lbl|Unexpected label 'lbl' after 'END': the block has no label.|Remove label 'lbl'*"]);
  assert.deepEqual(rows('DO BEGIN\n  lbl: BEGIN\n  END other;\nEND;'), ["HANA-SYN-020:other|Label 'other' after 'END' does not match the block label 'lbl'.|Replace 'other' with 'lbl'*"]);
  // The block of an exception handler has no label either
  assert.deepEqual(rows('DO BEGIN\n  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN\n    RESIGNAL;\n  END h;\nEND;'), [
    "HANA-SYN-020:h|Unexpected label 'h' after 'END': the block has no label.|Remove label 'h'*",
  ]);
});

/** Between the name of a cursor and its `FOR`. */
const CURSOR_HEADS = ['', '(p INT)', 'WITH HOLD', 'WITHOUT HOLD', '(p INT) WITH HOLD', '(p INT, q NVARCHAR(5)) without hold'];

/** Each form of a declaration of the cursor `d`, with `rest` after its name. */
const cursorForms = (rest: string): string[] => [
  block(`  DECLARE CURSOR d ${rest};`),
  block(`  DECLARE d CURSOR ${rest};`),
  `CREATE PROCEDURE p AS\n  CURSOR d ${rest};\nBEGIN\n  OPEN d;\nEND;`,
];

test('parser: the query of a cursor with parameters and a HOLD clause', () => {
  const cases: Array<[string, string]> = [
    ['SELECT id FROM parcels ORDER id', "HANA-SYN-025:ORDER|Incomplete query: missing 'BY' after 'ORDER'.|Insert 'BY'*"],
    ['SELECT id FROM parcels GROUP id', "HANA-SYN-025:GROUP|Incomplete query: missing 'BY' after 'GROUP'.|Insert 'BY'*"],
    ['SELCT id FROM parcels', "HANA-SYN-021:SELCT|Unknown keyword 'SELCT' after 'FOR'. Did you mean 'SELECT'?|Replace 'SELCT' with 'SELECT'*"],
    ['', "HANA-SYN-025:FOR|Incomplete cursor declaration: missing query after 'FOR'.|"],
  ];
  for (const head of CURSOR_HEADS) {
    for (const [query, expected] of cases) for (const src of cursorForms(`${head} FOR ${query}`)) assert.deepEqual(rows(src), [expected], src);
    for (const src of cursorForms(`${head} FOR SELECT id FORM parcels`)) {
      assert.ok(rows(src).includes("HANA-SYN-021:FORM|Unknown keyword 'FORM' after select item. Did you mean 'FROM'?|Replace 'FORM' with 'FROM'*"), src);
    }
    for (const query of [
      'SELECT id FROM parcels ORDER BY id',
      'WITH q AS (SELECT id FROM parcels) SELECT id FROM q',
      '(SELECT id FROM parcels)',
      '(WITH q AS (SELECT id FROM parcels) SELECT id FROM q)',
      '((SELECT id FROM parcels) UNION (SELECT id FROM arrivals))',
      'SELECT id FROM parcels FOR UPDATE',
    ]) {
      for (const src of cursorForms(`${head} FOR ${query}`)) assert.deepEqual(rows(src), [], src);
    }
  }
});

test('parser: a cursor declaration that ends or continues with a query after its HOLD clause', () => {
  const missingFor = "HANA-SYN-025:HOLD|Incomplete cursor declaration: missing 'FOR' after 'HOLD'.|Insert 'FOR'*";
  const cases: Array<[string, string]> = [
    ['WITH HOLD', "HANA-SYN-025:HOLD|Incomplete cursor declaration: missing 'FOR <query>' after 'HOLD'.|"],
    ['(p INT) WITHOUT HOLD SELECT x FROM t', missingFor],
    ['WITH HOLD (SELECT x FROM t)', missingFor],
    ['WITH HOLD WITH q AS (SELECT x FROM t) SELECT x FROM q', missingFor],
    ['WITH HOLD FRO SELECT x FROM t', "HANA-SYN-021:FRO|Unknown keyword 'FRO' after 'HOLD'. Did you mean 'FOR'?|Replace 'FRO' with 'FOR'*"],
    // a common table expression with the name `hold`
    ['WITH hold AS (SELECT 1 AS x FROM DUMMY) SELECT x FROM hold', "HANA-SYN-025:d|Incomplete cursor declaration: missing 'FOR' after 'd'.|Insert 'FOR'*"],
    ['WITH hold (x) AS (SELECT 1 FROM DUMMY) SELECT x FROM hold', "HANA-SYN-025:d|Incomplete cursor declaration: missing 'FOR' after 'd'.|Insert 'FOR'*"],
  ];
  for (const [rest, expected] of cases) assert.deepEqual(rows(block(`  DECLARE CURSOR d ${rest};`)), [expected], rest);
});

test('parser: the parentheses of a cursor declaration are its parameters or a query', () => {
  const both = (rest: string): string[] => [block(`  DECLARE CURSOR d ${rest};`), block(`  DECLARE d CURSOR ${rest};`)];
  // a query without the FOR before it
  for (const query of ['(SELECT x FROM t)', '(WITH q AS (SELECT x FROM t) SELECT x FROM q)', '((SELECT x FROM t) UNION (SELECT x FROM u))']) {
    const [named, first] = both(query);
    assert.deepEqual(rows(named), ["HANA-SYN-025:d|Incomplete cursor declaration: missing 'FOR' after 'd'.|Insert 'FOR'*"], named);
    assert.deepEqual(rows(first), ["HANA-SYN-025:CURSOR|Incomplete cursor declaration: missing 'FOR' after 'CURSOR'.|Insert 'FOR'*"], first);
  }
  const mistakes: Array<[string, string]> = [
    ['(p INT q INT) FOR SELECT x FROM t', "HANA-SYN-023:q|Expected ',' before parameter 'q'.|Insert ','*"],
    ['(where INT) FOR SELECT x FROM t', "HANA-SYN-045:where|'WHERE' is a reserved word and cannot be used as a parameter name without double quotes.|Quote as \"WHERE\"*"],
    ['FOR (SELECT x FROM t ORDER x)', "HANA-SYN-025:ORDER|Incomplete query: missing 'BY' after 'ORDER'.|Insert 'BY'*"],
    ['FOR (SELECT x y z FROM t)', "HANA-SYN-023:z|Expected ',' before 'z' in SELECT list.|Insert ','*"],
  ];
  for (const [rest, expected] of mistakes) for (const src of both(rest)) assert.deepEqual(rows(src), [expected], src);
  // a cursor with the name "FOR", and one whose name is missing
  assert.deepEqual(rows(block('  DECLARE CURSOR "FOR" (p INT) FOR SELECT x FROM t;')), []);
  assert.deepEqual(rows(block('  DECLARE CURSOR FOR (SELECT x FROM t);')).map((r) => r.split('|')[0]), ['HANA-SYN-045:FOR']);
});

test('parser: a misspelled SELECT after the FOR of a cursor', () => {
  const typos = (query: string): string[] => rows(block(`  DECLARE CURSOR d FOR ${query};`)).filter((r) => r.startsWith('HANA-SYN-021'));
  for (const query of [
    'SELEC * FROM t',
    'selct\n    x\n  FROM t',
    'SELETC DISTINCT x FROM t',
    "SLECT 'x' FROM DUMMY",
    'SELCT :a FROM DUMMY',
    'SELCT ::ROWCOUNT AS n FROM DUMMY',
    'SELCT (x + y) AS n FROM t',
    'SELCT (SELECT 1 FROM DUMMY) AS n FROM t',
    // one finding, by the check of a word after `(`
    '(SELCT x FROM t)',
  ]) {
    assert.equal(typos(query).length, 1, query);
  }
  // names, calls and words that are not close to SELECT
  for (const query of ['selct', '(selct)', 'selct.parcels', 'selct AS p', 'selct(1)', 'selct((1), 2)', '"SELCT" x', ':selct', "'SELCT x FROM t'", 'parcels p', 'fn_parcels(1)']) {
    assert.deepEqual(typos(query), [], query);
  }
  // the statement after a missing `;` is no select list
  assert.deepEqual(rows(block('  DECLARE CURSOR d FOR selct\n  OPEN d;')), ["HANA-SYN-025:OPEN|Missing ';' at end of preceding statement before 'OPEN'.|Insert ';'*"]);
});

test('parser: QuickFixes for a missing FOR, INTO, IN, AS or end label', () => {
  const fixed = (src: string): string => {
    const fix = syntaxDiags(src).flatMap((d) => d.fixes).find((f) => f.isPreferred);
    assert.ok(fix, `${src}: no preferred fix`);
    return applyTextEdits(src, fix.edits);
  };
  const cases: Array<[string, string]> = [
    [block('  DECLARE CURSOR d SELECT x FROM t;'), block('  DECLARE CURSOR d FOR SELECT x FROM t;')],
    [block('  DECLARE CURSOR d (SELECT x FROM t);'), block('  DECLARE CURSOR d FOR (SELECT x FROM t);')],
    [block('  DECLARE CURSOR d WITH HOLD SELECT x FROM t;'), block('  DECLARE CURSOR d WITH HOLD FOR SELECT x FROM t;')],
    [block('  DECLARE CURSOR d WITHOUT HOLD FOR SELCT x FROM t;'), block('  DECLARE CURSOR d WITHOUT HOLD FOR SELECT x FROM t;')],
    [block('  FETCH c a;'), block('  FETCH c INTO a;')],
    [block('  FOR i 1..3 DO a = :i; END FOR;'), block('  FOR i IN 1..3 DO a = :i; END FOR;')],
    [block('  FOR r c DO a = 1; END FOR;'), block('  FOR r AS c DO a = 1; END FOR;')],
    [block('  lbl: BEGIN\n    a = 1;\n  END other;'), block('  lbl: BEGIN\n    a = 1;\n  END lbl;')],
    [block('  BEGIN\n    a = 1;\n  END lbl;'), block('  BEGIN\n    a = 1;\n  END;')],
  ];
  for (const [src, expected] of cases) {
    const out = fixed(src);
    assert.equal(out, expected, src);
    assert.deepEqual(rows(out), [], out);
  }
});

test('parser and walker: complete SQLScript statements and parameters stay clean (negative)', () => {
  const valid = [
    'CREATE PROCEDURE p (IN a INT, b INT, OUT o TABLE (x INT), OUT o2 tt_orders, INOUT d DECIMAL(10, 2), IN d2 DECIMAL(10, 2) DEFAULT 1, IN arr INT ARRAY, IN e TABLE (x INT) DEFAULT EMPTY) AS BEGIN END;',
    "CREATE PROCEDURE p (@AnalyzerSuppress('HANA-LINT-005') IN q NVARCHAR(10), IN \"Q\" INT) AS BEGIN END;",
    'CREATE FUNCTION f (a INT) RETURNS TABLE (x INT) AS BEGIN RETURN SELECT 1 AS x FROM DUMMY; END;',
    'DO (IN a INT => 5, OUT o TABLE (x INT) => ?) BEGIN o = SELECT :a AS x FROM DUMMY; END;',
    'CREATE PROCEDURE p2 AS BEGIN SELECT 1 FROM DUMMY; END p2;',
  ];
  for (const src of valid) assert.deepEqual(rows(src), [], src);
  const body = [
    '  DECLARE x INT DEFAULT 0;',
    '  DECLARE e1 CONDITION;',
    '  DECLARE e2 CONDITION FOR SQL_ERROR_CODE 10001;',
    '  DECLARE CURSOR d (p INT) FOR SELECT x FROM t WHERE x = :p;',
    '  DECLARE d2 CURSOR FOR WITH w AS (SELECT 1 AS x FROM DUMMY) SELECT x FROM w;',
    '  DECLARE CURSOR d3 FOR (SELECT 1 AS x FROM DUMMY);',
    '  DECLARE open INT;',
    '  OPEN d(1);',
    '  FETCH d INTO a, b;',
    '  CLOSE d;',
    '  open = 1;',
    // data lake Relational Engine: no INTO, a scroll orientation
    '  FETCH c;',
    '  FETCH NEXT c INTO a;',
    '  FETCH PRIOR c INTO a;',
    '  FOR r AS c DO a = 1; END FOR;',
    '  FOR r AS d(1) DO a = 1; END FOR;',
    '  FOR i IN REVERSE 1..3 DO a = :i; END FOR;',
    '  FOR i IN :a .. :b + 1 DO a = :i; END FOR;',
    '  lbl: BEGIN',
    '    a = 1;',
    '  END lbl;',
    '  Lbl2: BEGIN',
    '  END LBL2;',
    '  BEGIN',
    '    a = 2;',
    '  END;',
    '  IF NOT EXISTS (SELECT 1 FROM DUMMY) THEN a = 1; ELSEIF :a > 1 THEN a = 2; END IF;',
    '  WHILE :a < 3 DO a = :a + 1; END WHILE;',
  ].join('\n');
  assert.deepEqual(rows(block(body)), [], body);
});

test('walker and parser: a missing THEN, DO or WHEN is named after the condition (HANA-SYN-025 items 8 and 9)', () => {
  const inBlock: Array<[string, string]> = [
    ['  IF :a > 1\n    a = 0;\n  END IF;', "HANA-SYN-025:1|Incomplete IF statement: missing 'THEN' after '1'.|Insert 'THEN'*"],
    ['  IF :a > 1 THEN a = 1;\n  ELSEIF :a > 0 a = 2;\n  END IF;', "HANA-SYN-025:0|Incomplete IF statement: missing 'THEN' after '0'.|Insert 'THEN'*"],
    ['  IF :a > 1 AND :b < 2\n    OR :a IS NULL\n    a = 0;\n  END IF;', "HANA-SYN-025:NULL|Incomplete IF statement: missing 'THEN' after 'NULL'.|Insert 'THEN'*"],
    ['  IF EXISTS (SELECT 1 FROM DUMMY)\n    a = 1;\n  END IF;', "HANA-SYN-025:)|Incomplete IF statement: missing 'THEN' after ')'.|Insert 'THEN'*"],
    ['  IF :a > 1\n    BEGIN a = 1; END;\n  END IF;', "HANA-SYN-025:1|Incomplete IF statement: missing 'THEN' after '1'.|Insert 'THEN'*"],
    ['  WHILE :a < 3\n    a = :a + 1;\n  END WHILE;', "HANA-SYN-025:3|Incomplete WHILE statement: missing 'DO' after '3'.|Insert 'DO'*"],
    ['  FOR i IN 1 .. 3\n    a = :i;\n  END FOR;', "HANA-SYN-025:3|Incomplete FOR loop: missing 'DO' after '3'.|Insert 'DO'*"],
    ['  FOR r AS c\n    a = r.x;\n  END FOR;', "HANA-SYN-025:c|Incomplete FOR loop: missing 'DO' after 'c'.|Insert 'DO'*"],
    ['  FOR r AS c(1)\n    a = r.x;\n  END FOR;', "HANA-SYN-025:)|Incomplete FOR loop: missing 'DO' after ')'.|Insert 'DO'*"],
    ['  a = CASE WHEN :a > 0 1 ELSE 2 END;', "HANA-SYN-025:0|Incomplete CASE expression: missing 'THEN' after '0'.|Insert 'THEN'*"],
    // no `END IF` follows: the IF opens no block, and only the missing THEN is reported
    ['  IF :a > 1', "HANA-SYN-025:1|Incomplete IF statement: missing 'THEN' after '1'.|Insert 'THEN'*"],
  ];
  for (const [body, expected] of inBlock) assert.deepEqual(rows(block(body)), [expected], body);
  const top: Array<[string, string]> = [
    ["SELECT CASE WHEN a > 1 'x' ELSE 'y' END FROM t;", "HANA-SYN-025:1|Incomplete CASE expression: missing 'THEN' after '1'.|Insert 'THEN'*"],
    ["SELECT CASE g WHEN 'A' 1 WHEN 'B' THEN 2 END FROM t;", "HANA-SYN-025:'A'|Incomplete CASE expression: missing 'THEN' after ''A''.|Insert 'THEN'*"],
    ["SELECT CASE a > 1 THEN 'x' END FROM t;", "HANA-SYN-025:CASE|Incomplete CASE expression: missing 'WHEN' after 'CASE'.|Insert 'WHEN'*"],
    ["SELECT CASE WHEN a = 1 THEN 'x' a = 2 THEN 'y' END FROM t;", "HANA-SYN-025:'x'|Incomplete CASE expression: missing 'WHEN' after ''x''.|Insert 'WHEN'*"],
    // a THEN follows in the branch: the operator between the operands is missing
    ["SELECT CASE WHEN a 1 THEN 'x' END FROM t;", "HANA-SYN-024:1|Missing operator between 'a' and '1'.|"],
    ['MERGE INTO t USING s ON t.id = s.id\n  WHEN MATCHED UPDATE SET t.v = s.v;', "HANA-SYN-025:UPDATE|Incomplete MERGE statement: missing 'THEN' before 'UPDATE'.|Insert 'THEN'*"],
    ['MERGE INTO t USING s ON t.id = s.id\n  WHEN MATCHED AND s.v > 0 DELETE;', "HANA-SYN-025:DELETE|Incomplete MERGE statement: missing 'THEN' before 'DELETE'.|Insert 'THEN'*"],
    ['MERGE INTO t USING s ON t.id = s.id\n  MATCHED THEN DELETE;', "HANA-SYN-025:MATCHED|Incomplete MERGE statement: missing 'WHEN' before 'MATCHED'.|Insert 'WHEN'*"],
    [
      'MERGE INTO t USING s ON t.id = s.id\n  WHEN MATCHED THEN UPDATE SET t.v = s.v\n  NOT MATCHED THEN INSERT VALUES (s.id, s.v);',
      "HANA-SYN-025:NOT|Incomplete MERGE statement: missing 'WHEN' before 'NOT'.|Insert 'WHEN'*",
    ],
  ];
  for (const [src, expected] of top) assert.deepEqual(rows(src), [expected], src);
  // The QuickFix inserts the keyword, and the result is clean
  for (const src of [block('  IF :a > 1\n    a = 0;\n  END IF;'), block('  FOR r AS c\n    a = r.x;\n  END FOR;'), "SELECT CASE a > 1 THEN 'x' END FROM t;", 'MERGE INTO t USING s ON t.id = s.id\n  MATCHED THEN DELETE;']) {
    const fix = syntaxDiags(src).flatMap((d) => d.fixes).find((f) => f.isPreferred);
    assert.ok(fix, src);
    assert.deepEqual(rows(applyTextEdits(src, fix.edits)), [], src);
  }
});

test('parser: a missing WHEN or THEN of a CASE in a MERGE is named (HANA-SYN-025 item 8)', () => {
  /** A merge with `on` in its ON condition, `and` in the condition of a branch and `set` in its assignment. */
  const merge = (on: string, and: string, set: string): string =>
    `MERGE INTO stock t USING deliveries s\nON t.id = ${on}\nWHEN MATCHED AND s.qty > ${and} THEN UPDATE SET\n    qty = ${set}\nWHEN NOT MATCHED THEN INSERT (id, qty) VALUES (s.id, s.qty);`;
  const complete = "CASE WHEN s.kind = 'A' THEN s.qty ELSE 0 END";
  const missingThen = "HANA-SYN-025:'A'|Incomplete CASE expression: missing 'THEN' after ''A''.|Insert 'THEN'*";
  const missingWhen = "HANA-SYN-025:CASE|Incomplete CASE expression: missing 'WHEN' after 'CASE'.|Insert 'WHEN'*";
  const cases: Array<[string, string]> = [
    ["CASE WHEN s.kind = 'A' s.qty ELSE 0 END", missingThen],
    ["CASE s.kind = 'A' THEN 1 ELSE 0 END", missingWhen],
    ["CASE WHEN s.kind = 'A' THEN 1 s.kind = 'B' THEN 2 END", "HANA-SYN-025:1|Incomplete CASE expression: missing 'WHEN' after '1'.|Insert 'WHEN'*"],
    ["COALESCE(CASE s.kind = 'A' THEN 1 ELSE 0 END, 0)", missingWhen],
    ["CASE WHEN s.qty = CASE WHEN s.kind = 'A' 1 ELSE 0 END THEN 1 END", missingThen],
  ];
  for (const [broken, expected] of cases) {
    for (const src of [merge(broken, '0', '1'), merge('s.id', broken, '1'), merge('s.id', '0', broken), merge(complete, complete, broken)]) {
      assert.deepEqual(rows(src), [expected], src);
      assert.deepEqual(rows(block(src)), [expected], `in a block: ${src}`);
      const fix = syntaxDiags(src)[0].fixes[0];
      assert.deepEqual(rows(applyTextEdits(src, fix.edits)), [], src);
    }
  }
  assert.deepEqual(rows(merge(complete, complete, complete)), []);
  // A mistake before the CASE keeps its own diagnostic
  assert.deepEqual(rows(merge('s.id +', '0', cases[0][0]).replace('AND s.qty > 0 ', '')), ["HANA-SYN-024:+|Dangling operator '+' before 'WHEN'.|", missingThen]);
  assert.deepEqual(rows(merge('s.id +', '0 +', '1')), ["HANA-SYN-024:+|Dangling operator '+' before 'WHEN'.|", "HANA-SYN-024:+|Dangling operator '+' before 'THEN'.|"]);
  // The WHEN and THEN of a CASE belong to no branch
  assert.deepEqual(rows(merge('CASE WHEN s.id = matched THEN 1 ELSE 0 END', '0', '1')), []);
  assert.deepEqual(rows(merge('s.id', complete, '1').replace('END THEN', 'END')), ["HANA-SYN-025:UPDATE|Incomplete MERGE statement: missing 'THEN' before 'UPDATE'.|Insert 'THEN'*"]);
  assert.deepEqual(rows(merge(complete, '0', complete).replace('WHEN MATCHED', 'MATCHED')), ["HANA-SYN-025:MATCHED|Incomplete MERGE statement: missing 'WHEN' before 'MATCHED'.|Insert 'WHEN'*"]);
});

test('parser: the source and the ON condition of a MERGE (HANA-SYN-025 item 8)', () => {
  const branch = 'WHEN MATCHED THEN UPDATE SET o.state = 1;';
  const merge = (rest: string, target = 'orders o'): string => `MERGE INTO ${target} USING ${rest}\n${branch}`;
  const joinOn = (after: string): string => `HANA-SYN-025:${after}|Incomplete join: missing 'ON' after '${after}'.|Insert 'ON'*`;
  const mergeOn = (after: string): string => `HANA-SYN-025:${after}|Incomplete MERGE statement: missing 'ON' after '${after}'.|Insert 'ON'*`;
  const noTable = "HANA-SYN-025:USING|Incomplete MERGE statement: missing table reference after 'USING'.|";
  const noCondition = "HANA-SYN-025:ON|Incomplete MERGE statement: missing condition after 'ON'.|";
  const noJoinCondition = "HANA-SYN-025:ON|Incomplete join: missing join condition after 'ON'.|";
  const cases: Array<[string, string]> = [
    // One ON for two conditions: a condition that names the target is the statement's
    [merge('staged s INNER JOIN customers c ON c.order_id = o.id'), joinOn('c')],
    [merge('staged s INNER JOIN customers c ON c.order_id = O.id'), joinOn('c')],
    [merge('staged s INNER JOIN customers c ON c.order_id = orders.id', 'orders'), joinOn('c')],
    [merge('staged s INNER JOIN customers c ON c.order_id = "ORDERS".id', 'sales.orders PARTITION (1)'), joinOn('c')],
    [merge('staged s LEFT JOIN customers ON order_id = o.id AND customers.changed = 1'), joinOn('customers')],
    [merge('staged s JOIN customers c ON s.cid = c.id JOIN regions r ON c.order_id = o.id'), joinOn('r')],
    [merge('staged s JOIN customers c JOIN regions r ON c.rid = r.id ON c.order_id = o.id'), joinOn('c')],
    [merge('staged s JOIN customers c CROSS JOIN regions r ON c.order_id = o.id'), joinOn('c')],
    // Any other condition is the join's
    [merge('staged s JOIN customers c ON s.cid = c.id'), mergeOn('id')],
    [merge('staged s JOIN customers c ON s.cid = c.id JOIN regions r USING (rid)'), mergeOn(')')],
    // The alias hides the name of the target
    [merge('orders JOIN customers c ON orders.cid = c.id'), mergeOn('id')],
    // No ON at all
    [merge('staged s JOIN customers c'), joinOn('c')],
    [merge('staged s'), mergeOn('s')],
    [merge('staged s CROSS JOIN customers c'), mergeOn('c')],
    [merge('(SELECT id FROM staged)'), mergeOn(')')],
    ['MERGE INTO orders o USING staged s;', mergeOn('s')],
    // No condition
    [merge('staged s JOIN customers c ON ON c.order_id = o.id'), noJoinCondition],
    [merge('staged s JOIN customers c ON s.cid = c.id ON'), noCondition],
    [merge('staged s ON'), noCondition],
    ['MERGE INTO orders o USING staged s ON;', noCondition],
    // No table
    [merge('ON s.id = o.id'), noTable],
    [merge(''), noTable],
    ['MERGE INTO orders o USING;', noTable],
    [merge('staged s JOIN ON s.id = o.id'), "HANA-SYN-025:JOIN|Incomplete join: missing table reference after 'JOIN'.|"],
    // The other mistakes of a FROM item and a condition
    [merge('(SELECT a.id FROM staged a JOIN customers b) s ON s.id = o.id'), joinOn('b')],
    [merge('staged s JOINN customers c ON s.id = o.id'), "HANA-SYN-021:JOINN|Unknown keyword 'JOINN' after MERGE source. Did you mean 'JOIN'?|Replace 'JOINN' with 'JOIN'*"],
    [merge('staged s s.id = o.id'), "HANA-SYN-042:s|Unexpected 's' after MERGE source; expected 'ON', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS'.|"],
    [merge('staged s ON s.id = o.id s.kind = 1'), "HANA-SYN-024:s|Missing logical or comparison operator before 's'.|"],
  ];
  for (const [src, expected] of cases) {
    assert.deepEqual(rows(src), [expected], src);
    assert.deepEqual(rows(block(`  ${src}`)), [expected], `block: ${src}`);
  }
  // A branch without its WHEN is reported before the source
  assert.deepEqual(rows('MERGE INTO orders o USING staged s JOIN customers c\nMATCHED THEN DELETE;'), ["HANA-SYN-025:MATCHED|Incomplete MERGE statement: missing 'WHEN' before 'MATCHED'.|Insert 'WHEN'*"]);
  // The QuickFix leaves the condition to write
  const src = merge('staged s JOIN customers c ON c.order_id = o.id');
  const fixed = applyTextEdits(src, syntaxDiags(src)[0].fixes[0].edits);
  assert.equal(fixed, merge('staged s JOIN customers c ON ON c.order_id = o.id'));
  assert.deepEqual(rows(fixed), [noJoinCondition]);
});

test('parser: the condition and the operation of a MERGE branch (HANA-SYN-025 item 8)', () => {
  const head = 'MERGE INTO orders o USING staged s ON s.id = o.id\n';
  const incomplete = (at: string, what: string, fix = ''): string => `HANA-SYN-025:${at}|Incomplete MERGE statement: missing ${what} after '${at}'.|${fix}`;
  const cases: Array<[string, string]> = [
    ['WHEN MATCHED AND THEN DELETE', incomplete('AND', 'condition')],
    ['WHEN MATCHED AND s.v > 0 + THEN DELETE', "HANA-SYN-024:+|Dangling operator '+' before 'THEN'.|"],
    ['WHEN MATCHED AND s.v 0 THEN DELETE', "HANA-SYN-024:0|Missing operator between 'v' and '0'.|"],
    ['WHEN MATCHED THEN', incomplete('THEN', "'UPDATE' or 'DELETE'")],
    ['WHEN NOT MATCHED THEN', incomplete('THEN', "'INSERT'")],
    ['WHEN MATCHED THEN UPDTE SET v = 1', "HANA-SYN-021:UPDTE|Unknown keyword 'UPDTE' after 'THEN'. Did you mean 'UPDATE'?|Replace 'UPDTE' with 'UPDATE'*"],
    ['WHEN MATCHED THEN UPDATE v = 1', incomplete('UPDATE', "'SET'", "Insert 'SET'*")],
    ['WHEN MATCHED THEN\n  UPDATE o.v = 1', incomplete('UPDATE', "'SET'", "Insert 'SET'*")],
    ['WHEN MATCHED THEN UPDATE SET', incomplete('SET', 'an assignment')],
    ['WHEN MATCHED THEN UPDATE SET v = 1 w = 2', "HANA-SYN-023:w|Expected ',' before 'w' in SET list.|Insert ','*"],
    ['WHEN MATCHED THEN UPDATE SET v = s.v s.w', "HANA-SYN-024:s|Missing operator between 'v' and 's'.|"],
    ['WHEN MATCHED THEN DELETE x', "HANA-SYN-042:x|Unexpected 'x' after MERGE operation; expected ';'.|"],
    ['WHEN NOT MATCHED THEN INSERT (a, b) (1, 2)', incomplete(')', "'VALUES'", "Insert 'VALUES'*")],
    ['WHEN NOT MATCHED THEN INSERT (1, 2)', incomplete('INSERT', "'VALUES'", "Insert 'VALUES'*")],
    ['WHEN NOT MATCHED THEN INSERT (a, b)', incomplete(')', 'a VALUES list')],
    ['WHEN NOT MATCHED THEN INSERT VALUES', incomplete('VALUES', 'a value list')],
    ['WHEN NOT MATCHED THEN INSERT VALUES 1, 2', incomplete('VALUES', "'('", 'Enclose the VALUES list in parentheses*')],
    ['WHEN NOT MATCHED THEN INSERT (a b) VALUES (1, 2)', "HANA-SYN-023:b|Expected ',' before 'b'.|Insert ','*"],
  ];
  for (const [branch, expected] of cases) {
    // Alone, in a block, and before another branch: a mistake does not hide the next one
    assert.deepEqual(rows(`${head}${branch};`), [expected], branch);
    assert.deepEqual(rows(block(`  ${head}${branch};`)), [expected], `block: ${branch}`);
    const next = `${head}${branch}\nWHEN MATCHED THEN UPDATE SET v = 2 + ;`;
    const spans = rows(next).map((row) => row.split('|')[0]);
    assert.deepEqual(spans.sort(), [expected.split('|')[0], 'HANA-SYN-024:+'].sort(), next);
  }
  // The deterministic fixes leave a clean statement
  for (const branch of ['WHEN MATCHED THEN UPDATE v = 1, w = 2', 'WHEN NOT MATCHED THEN INSERT (a, b) (1, 2)', 'WHEN NOT MATCHED THEN INSERT VALUES 1, 2']) {
    const src = `${head}${branch}\nWHEN MATCHED THEN DELETE;`;
    assert.deepEqual(rows(applyTextEdits(src, syntaxDiags(src)[0].fixes[0].edits)), [], src);
  }
  // One issue in each part
  assert.deepEqual(rows('MERGE INTO orders o USING staged s JOIN customers c ON c.order_id = o.id\nWHEN MATCHED AND s.v > THEN DELETE\nWHEN NOT MATCHED INSERT VALUES (1);'), [
    "HANA-SYN-025:c|Incomplete join: missing 'ON' after 'c'.|Insert 'ON'*",
    "HANA-SYN-024:>|Dangling operator '>' before 'THEN'.|",
    "HANA-SYN-025:INSERT|Incomplete MERGE statement: missing 'THEN' before 'INSERT'.|Insert 'THEN'*",
  ]);
});

test('parser: complete MERGE branches stay clean (negative)', () => {
  const branches = [
    'WHEN MATCHED THEN DELETE',
    'WHEN MATCHED AND (s.v > 0 OR s.w IS NULL) AND NOT EXISTS (SELECT 1 FROM z WHERE z.id = o.id) THEN DELETE',
    'WHEN MATCHED AND s.kind = (CASE WHEN s.matched = 1 THEN 1 ELSE 0 END) THEN DELETE',
    'WHEN MATCHED THEN UPDATE SET v = s.v, o.w = s.w + 1, "sales"."orders"."x" = COALESCE(s.x, \'-\')',
    'WHEN MATCHED THEN UPDATE SET v = (SELECT MAX(v) FROM z), w = CASE WHEN s.a = 1 THEN 1 END, y = NULL',
    'WHEN MATCHED THEN UPDATE SET v = DEFAULT',
    'WHEN NOT MATCHED THEN INSERT VALUES (s.id, DEFAULT, NULL, CURRENT_TIMESTAMP, seq.NEXTVAL)',
    'WHEN NOT MATCHED AND s.v > 0 THEN INSERT (id, "v") VALUES (s.id, -1)',
    // Not modelled, or valid in data lake Relational Engine: left alone
    'WHEN MATCHED THEN UPDATE SET (v, w) = (SELECT v, w FROM z)',
    'WHEN MATCHED THEN UPDATE',
    'WHEN NOT MATCHED THEN INSERT',
  ];
  for (const branch of branches) {
    for (const src of [`MERGE INTO orders o USING staged s ON s.id = o.id ${branch};`, `MERGE INTO orders o USING staged s ON s.id = o.id\n${branch}\nWHEN MATCHED THEN DELETE;`]) {
      assert.deepEqual(rows(src), [], src);
      assert.deepEqual(rows(block(`  IF :a = 1 THEN\n    ${src}\n  END IF;`)), [], `block: ${src}`);
    }
  }
});

test('parser: complete MERGE sources stay clean (negative)', () => {
  const on = 'ON s.id = o.id';
  const sources = [
    'staged s',
    'sales.staged AS s',
    '"sales"."staged" "s"',
    '(SELECT id FROM staged) AS s',
    '(SELECT id FROM staged UNION ALL SELECT id FROM archive ORDER BY id LIMIT 5) s',
    '(WITH w AS (SELECT id FROM staged) SELECT id FROM w) s',
    'staged_since(7) AS s',
    '"sales"."app::staged_since"(7, days => 3) s',
    'staged s JOIN customers c ON s.cid = c.id',
    'staged s LEFT OUTER MANY TO ONE JOIN customers c ON s.cid = c.id',
    'staged s JOIN customers c ON s.cid = c.id JOIN regions r ON c.rid = r.id AND r.a BETWEEN 1 AND 2',
    'staged s JOIN customers c JOIN regions r ON c.rid = r.id ON s.cid = c.id',
    'staged s JOIN customers c CROSS JOIN regions r ON s.cid = c.id',
    'staged s JOIN customers c USING (cid)',
    'staged s JOIN customers c JOIN regions r USING (rid) ON s.cid = c.id',
    'staged s CROSS JOIN customers c',
    'staged s NATURAL JOIN customers c',
    '(SELECT id FROM staged) s JOIN f(1) c ON s.cid = c.id',
    'staged s LEFT OUTER MANY TO ONE CASE JOIN WHEN s.a = 1 THEN RETURN (x) FROM u ON s.b = u.b ELSE RETURN (x) FROM v ON s.b = v.b END AS c',
    // Not modelled: left alone
    '(staged s JOIN customers c ON s.cid = c.id)',
    "staged FOR SYSTEM_TIME AS OF '2020-01-01' s",
  ];
  const branches = 'WHEN MATCHED AND s.v > CASE WHEN s.a = 1 THEN 0 ELSE 1 END THEN DELETE\nWHEN NOT MATCHED THEN INSERT VALUES (s.id, 1);';
  for (const source of sources) {
    const src = `MERGE INTO orders o USING ${source} ${on}\n${branches}`;
    assert.deepEqual(rows(src), [], src);
    assert.deepEqual(rows(block(`  ${src}`)), [], `block: ${src}`);
    // A CASE of the branches is checked after every source
    assert.deepEqual(rows(src.replace('= 1 THEN 0', '= 1 0')), ["HANA-SYN-025:1|Incomplete CASE expression: missing 'THEN' after '1'.|Insert 'THEN'*"], src);
  }
  const variable = `  MERGE INTO orders o USING :lt AS s JOIN :lc AS c ON s.cid = c.id ${on}\n  ${branches}`;
  assert.deepEqual(rows(block(variable)), [], variable);
  for (const condition of ['(s.a, s.b) = (o.a, o.b)', 's.id = o.id AND EXISTS (SELECT 1 FROM z WHERE z.a = o.a)', "s.id = o.id AND s.kind IN ('A', 'B') OR NOT s.name LIKE 'x%'"]) {
    const src = `MERGE INTO orders o USING staged s ON ${condition}\n${branches}`;
    assert.deepEqual(rows(src), [], src);
  }
});

test('walker and parser: complete IF, loops, CASE and MERGE branches stay clean (negative)', () => {
  const body = [
    '  IF :a > 1\n    AND :b > 1\n  THEN\n    a = 0;\n  END IF;',
    '  IF NOT EXISTS (SELECT 1 FROM DUMMY) THEN a = 1; ELSEIF :a > 1 THEN a = 2; ELSE a = 3; END IF;',
    '  WHILE :a < 3\n  DO\n    a = :a + 1;\n  END WHILE;',
    '  FOR i IN REVERSE 1 .. 3 DO a = :i; END FOR;',
    '  FOR r AS c(1) DO a = r.x; END FOR;',
    '  a = CASE WHEN CASE WHEN :a = 1 THEN 1 END = 1 THEN 2 ELSE 3 END;',
    '  CASE WHEN :a > 0 THEN a = 1; ELSE a = 2; END CASE;',
  ].join('\n');
  assert.deepEqual(rows(block(body)), [], body);
  for (const src of [
    "SELECT CASE WHEN a > 1 THEN 'x' WHEN a > 0 THEN 'y' ELSE 'z' END, CASE b WHEN 1 THEN 2 END FROM t;",
    'MERGE INTO t USING s ON t.matched = s.id\n  WHEN MATCHED AND s.v > 0 THEN UPDATE SET t.v = s.v\n  WHEN MATCHED THEN DELETE\n  WHEN NOT MATCHED THEN INSERT VALUES (s.id, s.v);',
  ]) {
    assert.deepEqual(rows(src), [], src);
  }
});

test('parser: a missing comma before CASE, in type arguments and in a SET list (HANA-SYN-023)', () => {
  const cases: Array<[string, string]> = [
    ['SELECT a CASE WHEN b = 1 THEN 1 ELSE 0 END AS c FROM t;', "HANA-SYN-023:CASE|Expected ',' before 'CASE' in SELECT list.|Insert ','*"],
    ['SELECT a AS x\n  CASE WHEN b = 1 THEN 1 END AS c FROM t;', "HANA-SYN-023:CASE|Expected ',' before 'CASE' in SELECT list.|Insert ','*"],
    ['SELECT COALESCE(a CASE WHEN b = 1 THEN 1 END) FROM t;', "HANA-SYN-023:CASE|Expected ',' before 'CASE'.|Insert ','*"],
    ['CREATE COLUMN TABLE t (budget DECIMAL(15 2));', "HANA-SYN-023:2|Expected ',' before '2'.|Insert ','*"],
    ["UPDATE t SET a = a * 2 b = 'EU' WHERE id = 1;", "HANA-SYN-023:b|Expected ',' before 'b' in SET list.|Insert ','*"],
    ['UPDATE t SET a = 1 t.b = 2;', "HANA-SYN-023:t|Expected ',' before 't' in SET list.|Insert ','*"],
  ];
  for (const [src, expected] of cases) {
    assert.deepEqual(rows(src), [expected], src);
    const fix = syntaxDiags(src).flatMap((d) => d.fixes).find((f) => f.isPreferred);
    assert.ok(fix, src);
    assert.deepEqual(rows(applyTextEdits(src, fix.edits)), [], src);
  }
  assert.deepEqual(rows(block('  SELECT a, b CASE WHEN b = 1 THEN 1 END AS c INTO a, b FROM t;')).map((r) => r.split('|')[0]), ['HANA-SYN-023:CASE']);
  // negative
  for (const src of [
    'SELECT a, CASE WHEN b = 1 THEN 1 END AS c, d FROM t;',
    'SELECT CASE WHEN a = 1 THEN 1 END "CASE" FROM t;',
    'UPDATE t SET a = CASE WHEN b = 1 THEN 1 END, b = 1 WHERE c = 1;',
    'UPDATE t SET a = 1 WHERE b = 2;',
    'CREATE COLUMN TABLE t (a DECIMAL(15, 2), b NVARCHAR(10), c ST_GEOMETRY(4326), d s.tt_udt);',
  ]) {
    assert.deepEqual(rows(src), [], src);
  }
});

test('parser: a FROM without its source (HANA-SYN-025 item 4)', () => {
  const cases: Array<[string, string]> = [
    ['DO BEGIN\n  lt = SELECT a FROM\n  lt2 = SELECT 1 AS a FROM DUMMY;\nEND;', "HANA-SYN-025:FROM|Incomplete 'FROM' clause: missing table reference before 'lt2'.|"],
    ['SELECT a FROM JOIN u ON 1 = 1;', "HANA-SYN-025:FROM|Incomplete 'FROM' clause: missing table reference before 'JOIN'.|"],
    ['SELECT a FROM LEFT JOIN u ON 1 = 1;', "HANA-SYN-025:FROM|Incomplete 'FROM' clause: missing table reference before 'LEFT'.|"],
    ['SELECT a FROM , u;', "HANA-SYN-025:FROM|Incomplete 'FROM' clause: missing table reference before ','.|"],
    ['SELECT a FROM WITH HINT (NO_INLINE);', "HANA-SYN-025:FROM|Incomplete 'FROM' clause: missing table reference before 'WITH'.|"],
    ['SELECT a FROM\nFOR UPDATE;', "HANA-SYN-025:FROM|Incomplete 'FROM' clause: missing table reference before 'FOR'.|"],
    ['UPDATE t SET a = 1 FROM WHERE a = 1;', "HANA-SYN-025:FROM|Incomplete 'FROM' clause: missing table reference before 'WHERE'.|"],
    ["EXPORT INTO PARQUET FILE '/out/' FROM WITH REPLACE;", "HANA-SYN-025:FROM|Incomplete EXPORT statement: missing table, view or query after 'FROM'.|"],
  ];
  for (const [src, expected] of cases) assert.deepEqual(rows(src), [expected], src);
  // negative
  for (const src of [
    'SELECT a FROM t JOIN u ON t.a = u.a, v WHERE a = 1;',
    'SELECT a FROM LEFT_T;',
    'SELECT a FROM t\nWITH HINT (NO_INLINE);',
    'UPDATE t SET a = 1 FROM t, u WHERE t.a = u.a;',
    "EXPORT INTO '/out/x.csv' FROM s.t WITH REPLACE;",
    "EXPORT s.\"*\" AS CSV INTO '/out' WITH REPLACE;",
    'DO BEGIN\n  lt = SELECT a FROM t;\n  lt2 = SELECT a FROM :lt;\nEND;',
  ]) {
    assert.deepEqual(rows(src), [], src);
  }
});

test('parser: GRANT and REVOKE without ON, a comma or a grantee (HANA-SYN-023, HANA-SYN-025 item 10)', () => {
  const cases: Array<[string, string]> = [
    ['GRANT SELECT, INSERT t TO r;', "HANA-SYN-025:t|Incomplete GRANT statement: missing 'ON' before 't'.|Insert 'ON'*"],
    ['GRANT SELECT t TO r;', "HANA-SYN-025:t|Incomplete GRANT statement: missing 'ON' before 't'.|Insert 'ON'*"],
    ['REVOKE INSERT s.t FROM r;', "HANA-SYN-025:s|Incomplete REVOKE statement: missing 'ON' before 's'.|Insert 'ON'*"],
    ['GRANT SELECT TO r;', "HANA-SYN-025:SELECT|Incomplete GRANT statement: missing 'ON <object>' after 'SELECT'.|"],
    ['GRANT INSERT SELECT ON t TO r;', "HANA-SYN-023:SELECT|Expected ',' before privilege 'SELECT'.|Insert ','*"],
    ['REVOKE UPDATE SELECT ON t FROM r;', "HANA-SYN-023:SELECT|Expected ',' before privilege 'SELECT'.|Insert ','*"],
    ['GRANT SELECT METADATA INSERT ON SCHEMA s TO r;', "HANA-SYN-023:INSERT|Expected ',' before privilege 'INSERT'.|Insert ','*"],
    ['GRANT SELECT ON t TO;', "HANA-SYN-025:TO|Incomplete GRANT statement: missing grantee after 'TO'.|"],
    ['REVOKE INSERT ON t FROM;', "HANA-SYN-025:FROM|Incomplete REVOKE statement: missing grantee after 'FROM'.|"],
    ['GRANT r TO WITH ADMIN OPTION;', "HANA-SYN-025:TO|Incomplete GRANT statement: missing grantee after 'TO'.|"],
    ['GRANT STRUCTURED PRIVILEGE p TO;', "HANA-SYN-025:TO|Incomplete GRANT statement: missing grantee after 'TO'.|"],
    ['REVOKE SELECT ON t r;', "HANA-SYN-025:t|Incomplete REVOKE statement: missing 'FROM' after 't'.|Insert 'FROM'*"],
    ['REVOKE SELECT ON t FORM r;', "HANA-SYN-021:FORM|Unknown keyword 'FORM' after the REVOKE object. Did you mean 'FROM'?|Replace 'FORM' with 'FROM'*"],
  ];
  for (const [src, expected] of cases) {
    assert.deepEqual(rows(src), [expected], src);
    const fix = syntaxDiags(src).flatMap((d) => d.fixes).find((f) => f.isPreferred);
    if (fix) assert.deepEqual(rows(applyTextEdits(src, fix.edits)), [], src);
  }
  // negative: system privileges, roles, data lake system privileges, multi-word privileges, the other grant forms
  for (const src of [
    'GRANT CATALOG READ, DATA ADMIN TO u WITH ADMIN OPTION;',
    'GRANT r1, s.r2 TO u;',
    'GRANT r TO u USING GROUP;',
    'REVOKE r FROM u GRANTED BY g;',
    'GRANT SELECT ANY TABLE, EXECUTE ANY PROCEDURE TO u;',
    'GRANT UPDATE PUBLIC DATABASE VARIABLE TO u;',
    'GRANT SELECT METADATA, DEBUG MODIFY, SELECT CDS METADATA ON SCHEMA s TO u;',
    'GRANT REMOTE EXECUTE, DROP ON REMOTE SOURCE rs TO u;',
    'GRANT INSERT, UPDATE, DELETE ON s.t TO u WITH GRANT OPTION;',
    'GRANT STRUCTURED PRIVILEGE p TO u;',
    'GRANT USAGE ON CLIENTSIDE ENCRYPTION COLUMN KEY k TO u;',
    'DO BEGIN\n  GRANT SELECT ON t TO r WITH GRANT OPTION;\n  lt = SELECT a, b FROM t;\nEND;',
  ]) {
    assert.deepEqual(rows(src), [], src);
  }
});

test('comma check: clauses whose parts have no comma between them (HANA-SYN-023, Keyword lists)', () => {
  const series = 'SERIES (PERIOD FOR SERIES (d) EQUIDISTANT INCREMENT BY INTERVAL 1 DAY)';
  const valid = [
    "ALTER VIEW v WITH ANNOTATIONS (UNSET 'a', 'b' SET 'c' = 'x', 'd' = 'y' COLUMN c1 SET 'e' = 'z' PARAMETER p1 UNSET 'f');",
    "ALTER TABLE t WITH ANNOTATIONS (COLUMN \"C 1\" SET 'e' = 'z');",
    "CREATE COLUMN TABLE t (a INT) WITH SCHEMA FLEXIBILITY (RECLAIM NO DEFAULT DATA TYPE AUTO DATA TYPE PROMOTION);",
    `SELECT AUTO_CORR(v, 8 ${series}) FROM t;`,
    `SELECT DFT(v, 4 ${series}).REAL FROM t;`,
    "SELECT a FROM t WITH HINT (VECTOR_INDEX (s.t.c OPTIONS '{}'), COLUMN_VIEW_ESTIMATION (RECORD COUNT));",
    "SELECT * FROM XMLTABLE (XMLNAMESPACE ('u' AS 'a', 'w' AS 'b' DEFAULT 'x'), '/r' PASSING t.c COLUMNS a INT PATH 'a') AS x;",
    'INSERT INTO t VALUES ({a: 1, b: {c: :v, d:w}, "e": [1, 2]});',
    'INSERT INTO t VALUES({a:1,b:NULL});',
    block('  :lt.DELETE(:a + 1 .. :b);\n  :lt.DELETE(1..2);'),
    'CREATE VIRTUAL TABLE v (a INT AUDIT READ, b DECIMAL(3, 2) AUDIT NONE, audit INT) AT "s"."d"."o"."t";',
  ];
  for (const src of valid) assert.deepEqual(rows(src), [], src);

  const missing = (at: string, name = ''): string => `HANA-SYN-023:${at}|Expected ',' before ${name}'${at}'.|Insert ','*`;
  const broken: Array<[string, string]> = [
    ["ALTER VIEW v WITH ANNOTATIONS (SET 'a' = 'x' 'b' = 'y');", missing("'b'")],
    ["ALTER VIEW v WITH ANNOTATIONS (UNSET 'a' 'b');", missing("'b'")],
    [`SELECT AUTO_CORR(v 8 ${series}) FROM t;`, missing('8')],
    ['SELECT a FROM t WITH HINT (COLUMN_VIEW_ESTIMATION (RECORD COUNT) NO_CS_JOIN);', missing('NO_CS_JOIN')],
    ['SELECT a FROM t WITH HINT (ROUTE_TO (1 2));', missing('2')],
    ["SELECT * FROM XMLTABLE (XMLNAMESPACE ('u' AS 'a' 'w' AS 'b'), '/r' PASSING t.c COLUMNS a INT PATH 'a') AS x;", missing("'w'")],
    ['INSERT INTO t VALUES ({a: 1 b: 2});', missing('b')],
    ['INSERT INTO t VALUES ({a: 1} {a: 2});', missing('{')],
    ['CREATE VIRTUAL TABLE v (a INT AUDIT READ b INT) AT "s"."d"."o"."t";', missing('b', 'column ')],
    ['CREATE VIRTUAL TABLE v (a INT audit INT) AT "s"."d"."o"."t";', missing('audit', 'column ')],
  ];
  for (const [src, expected] of broken) assert.deepEqual(rows(src), [expected], src);
});

test('administration statements: conditions, options and points in time (HANA-SYN-020, HANA-SYN-024, HANA-SYN-025)', () => {
  const valid = [
    "CREATE SAML PROVIDER p WITH SUBJECT 'a' ISSUER 'b' CASE SENSITIVE IDENTITY;\nSELECT a FROM t;",
    'ALTER JWT PROVIDER p SET CASE INSENSITIVE IDENTITY;\nBEGIN\n  SELECT CASE WHEN a = 1 THEN 2 END AS b FROM t;\nEND;',
    "EXPORT s.t WHERE a > 1 AND b = 'x', s.u WHERE c < 3 AS CSV INTO '/p' WITH REPLACE;",
    "EXPORT ALL HAVING schema_name = 'S' AS BINARY INTO '/p';",
    'SELECT CASE sensitive WHEN 1 THEN 2 END AS b FROM t;',
    'DROP STATISTICS ON t (a) HAVING TYPE HISTOGRAM;',
    "RECOVER DATABASE FOR d UNTIL TIMESTAMP '2026-01-31 10:00:00' CLEAR LOG USING CATALOG PATH ('/c') CHECK ACCESS ALL;",
    'RECOVER DATABASE UNTIL LOG POSITION 4711 AT VOLUME 2;',
    'ALTER SYSTEM ADD STATEMENT HINT (NO_USE_OLAP_PLAN) FOR SELECT a FROM t WHERE b = $$?$$ AND c IN ($$LIST$$);',
  ];
  for (const src of valid) assert.deepEqual(rows(src), [], src);

  const reports: Array<[string, string[]]> = [
    ['ALTER JWT PROVIDER p SET CASE SENSITIVE IDENTITY;\nBEGIN\n  SELECT a FROM t;', ["HANA-SYN-020:BEGIN|Unclosed 'BEGIN' block; expected 'END'."]],
    ["EXPORT s.t WHERE a > AS CSV INTO '/p';", ["HANA-SYN-024:>|Dangling operator '>' before 'AS'."]],
    ["EXPORT s.t WHERE AS CSV INTO '/p';", ["HANA-SYN-025:WHERE|Incomplete 'WHERE' clause: missing condition predicate before 'AS'."]],
    ["EXPORT ALL HAVING AS CSV INTO '/p';", ["HANA-SYN-025:HAVING|Incomplete 'HAVING' clause: missing condition predicate before 'AS'."]],
    ["EXPORT s.t WHERE a 1 AS CSV INTO '/p';", ["HANA-SYN-024:1|Missing operator between 'a' and '1'."]],
  ];
  for (const [src, expected] of reports) assert.deepEqual(rows(src).map((r) => r.split('|').slice(0, 2).join('|')), expected, src);
});

test('clause order: clauses after a set operation whose last query is in parentheses (HANA-SYN-027)', () => {
  const valid = [
    'SELECT a FROM t UNION ALL (SELECT a FROM u) ORDER BY a LIMIT 5 OFFSET 2;',
    'SELECT a FROM t UNION ALL (SELECT a FROM u) WITH HINT (NO_USE_OLAP_PLAN);',
    '(SELECT a FROM t) UNION (SELECT a FROM u) EXCEPT (SELECT a FROM v) FOR JSON;',
    'SELECT a FROM t UNION (SELECT a FROM u) MINUS SELECT a FROM v WHERE a = 1 ORDER BY a;',
  ];
  for (const src of valid) assert.deepEqual(rows(src), [], src);

  const reports: Array<[string, string]> = [
    ['SELECT a FROM t UNION ALL (SELECT a FROM u) WHERE a = 1;', "HANA-SYN-027:WHERE|'WHERE' clause must appear after 'FROM' clause in SELECT query."],
    ['SELECT a FROM t UNION ALL (SELECT a FROM u) LIMIT 1 ORDER BY a;', "HANA-SYN-027:ORDER|Unexpected 'ORDER BY' clause after 'LIMIT' in SELECT query."],
    ['SELECT a FROM t UNION ALL (SELECT a FROM u) ORDER BY a ORDER BY a;', "HANA-SYN-027:ORDER|Duplicate 'ORDER BY' clause in SELECT query."],
    ['SELECT a FROM t UNION ALL (SELECT a FROM u) ORDER BY a UNION SELECT a FROM v;', "HANA-SYN-027:UNION|'UNION' cannot follow 'ORDER BY' at the same query level unless the preceding branch is wrapped in parentheses."],
  ];
  for (const [src, expected] of reports) assert.deepEqual(rows(src).map((r) => r.split('|').slice(0, 2).join('|')), [expected], src);
});

test('set operation without its next query before another set operator (HANA-SYN-025)', () => {
  assert.deepEqual(rows('SELECT a FROM t UNION EXCEPT (SELECT a FROM u);'), ["HANA-SYN-025:UNION|Incomplete set operation: missing query after 'UNION'.|"]);
  assert.deepEqual(rows('SELECT a FROM t UNION ALL MINUS SELECT a FROM u;'), ["HANA-SYN-025:UNION ALL|Incomplete set operation: missing query after 'ALL'.|"]);
});

test('HANA_CLOUD macro: the text of each platform is checked (syntax-rules.md §1 item 7)', () => {
  const macro = (cloud: string, onPremise?: string): string => `\n##ifdef HANA_CLOUD\n${cloud}\n${onPremise === undefined ? '' : `##else\n${onPremise}\n`}##endif\n`;
  const valid = [
    `CREATE TABLE t (a${macro('NVARCHAR(5000)', 'TEXT')});`,
    `CREATE TABLE t (a INT${macro(', b REAL_VECTOR(3)')}, c DATE);`,
    `SELECT * FROM${macro('t', 'u')};`,
    `SELECT a FROM t WHERE b = 1${macro('AND c = 2')}ORDER BY a;`,
    `${macro('CREATE TABLE t (a INT);', 'CREATE COLUMN TABLE t (a INT);')}SELECT a FROM t;`,
    block(`  x = 1;${macro('  x = 2;', '  x = 3;')}`),
    `SELECT${macro('1', '2').toUpperCase()}AS a FROM DUMMY;`,
  ];
  for (const src of valid) assert.deepEqual(rows(src), [], src);

  // a mistake outside the macro is reported once, one in a branch where it is
  const reports: Array<[string, string[]]> = [
    [`CREATE TABLE t (a INT b${macro('NVARCHAR(5000)', 'TEXT')});`, ['HANA-SYN-023:b']],
    [`SELECT a FROM t${macro('WHERE', 'WHERE a = 1')};`, ['HANA-SYN-025:WHERE']],
    [`SELECT a FROM t${macro('WHERE a = 1', 'WHERE a 1')};`, ['HANA-SYN-024:1']],
    [block(`${macro('  x = 1', '  x = 2;')}  y = 1;`), ['HANA-SYN-025:y']],
  ];
  for (const [src, expected] of reports) assert.deepEqual(rows(src).map((r) => r.split('|')[0]), expected, src);

  // macros do not nest, and a macro line starts with its word: the text is read as it stands
  assert.equal(macroBranches(macro(macro('a'))), null);
  assert.equal(macroBranches('SELECT 1 ##ifdef HANA_CLOUD\n##endif'), null);
  assert.equal(macroBranches('##ifdef HANA_CLOUD\n'), null);
  assert.equal(macroBranches("SELECT '##ifdef' FROM t; -- ##endif"), null);
  assert.deepEqual(macroBranches('a\r\n##ifdef X\r\nb\r\n##else\r\nc\r\n##endif\r\nd'), [
    'a\r\n         \r\nb\r\n      \r\n \r\n       \r\nd',
    'a\r\n         \r\n \r\n      \r\nc\r\n       \r\nd',
  ]);
});
