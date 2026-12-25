/**
 * Columns that are named like a clause word (`OFFSET`, `WINDOW`, ...): no syntax finding on them, the mistakes next to
 * the real clauses stay, and a view keeps all its columns.
 * Spec: docs/specs/diagnostics/syntax-rules.md `HANA-SYN-024`, *Columns named like clause words*.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { isClauseWordColumn } from '../src/analyzer/clause-columns';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { CLAUSE_OR_COLUMN_WORDS } from '../src/analyzer/keyword-sets';
import { extractSchemaObjects } from '../src/analyzer/schema-extract';
import { codeTokens } from '../src/analyzer/schema-tokens';
import { DEFAULT_ANALYZER_OPTIONS } from '../src/analyzer/types';
import { syntaxErrors } from './helpers/conformance';

const findings = (sql: string): string[] => syntaxErrors(`${sql};`).map((d) => `${d.ruleId} ${d.message}`);

/** `#` stands for the column. */
const VALID = [
  'SELECT # FROM t',
  'SELECT #, a FROM t',
  'SELECT a, # FROM t',
  'SELECT a, #, b FROM t',
  'SELECT a, # o FROM t',
  'SELECT a, # AS o, b FROM t',
  'SELECT a AS #, b FROM t',
  'SELECT DISTINCT #, a + #, # + 1, MAX(#) FROM t',
  'SELECT t.# FROM t ORDER BY t.#',
  'SELECT a FROM t WHERE # = 1 AND # > 2 OR a = #',
  'SELECT a FROM t WHERE # IN (1, 2) AND # BETWEEN 1 AND 2 AND # IS NOT NULL AND NOT # = 1',
  'SELECT a FROM t JOIN u ON # = 1',
  'SELECT a FROM t JOIN u ON a = # MANY TO ONE JOIN v ON b = # LEFT OUTER MANY TO ONE JOIN w ON c = 1',
  'SELECT a #, b FROM t',
  'SELECT MAX(a) # FROM t',
  'SELECT a FROM t GROUP BY #',
  'SELECT a FROM t GROUP BY a, # HAVING # > 1',
  'SELECT a FROM t ORDER BY #',
  'SELECT a FROM t ORDER BY a, #',
  'SELECT a FROM t ORDER BY a, # DESC NULLS LAST, b',
  'SELECT a FROM t ORDER BY # LIMIT 5 OFFSET 5',
  'SELECT SUM(a) OVER (PARTITION BY # ORDER BY a, # ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) FROM t',
  'SELECT CASE WHEN # = 1 THEN # ELSE # END FROM t',
  'INSERT INTO t (a, #) SELECT a, # FROM u',
  'UPDATE t SET # = 1, a = # WHERE # = 2',
  'SELECT a, # FROM t UNION SELECT a, # FROM u',
  'DO BEGIN lt = SELECT a, # FROM t ORDER BY a, #; END',
];

test('clause words as columns: no syntax finding wherever a column may stand', () => {
  assert.deepEqual([...CLAUSE_OR_COLUMN_WORDS].sort(), ['BULK', 'EXACT', 'MANY', 'NULLS', 'OFFSET', 'ONE', 'OPTION', 'RETURNING', 'WINDOW']);
  for (const word of CLAUSE_OR_COLUMN_WORDS) {
    for (const sql of VALID) assert.deepEqual(findings(sql.replace(/#/g, word.toLowerCase())), [], `${word}: ${sql}`);
  }
});

test('clause words as columns: the statement after the word is checked', () => {
  for (const word of ['offset', 'one', 'many', 'exact']) {
    for (const [sql, message] of [
      ['SELECT a FROM t WHERE # = 1 GROUP BY', /^HANA-SYN-025 Incomplete GROUP BY clause/],
      ['SELECT a FROM t WHERE #.b = 1 GROUP BY', /^HANA-SYN-025 Incomplete GROUP BY clause/],
      ['SELECT #, b FROM t GROUP BY', /^HANA-SYN-025 Incomplete GROUP BY clause/],
      ['SELECT m.id FROM # JOIN k m ON #.id = m.id LEFT JOIN hubs h', /^HANA-SYN-025 Incomplete join: missing 'ON' after 'h'/],
      ['SELECT a FROM t JOIN u ON a = # MANY TO ONE JOIN v', /^HANA-SYN-025 Incomplete join: missing 'ON' after 'v'/],
    ] as const) {
      const found = findings(sql.replace(/#/g, word));
      assert.equal(found.length, 1, `${word}: ${sql}`);
      assert.match(found[0], message, `${word}: ${sql}`);
    }
  }
});

test('clause words as columns: the words of a join cardinality keep their meaning', () => {
  for (const sql of [
    'SELECT a FROM t JOIN u ON a = b EXACT ONE TO MANY JOIN v ON a = c',
    "SELECT a FROM t WHERE CONTAINS(city, 'north', EXACT) AND a = 1",
    "SELECT SCORE('north' IN city EXACT SEARCH MODE 'text') AS s FROM t",
    'CREATE VIEW v AS SELECT a FROM t WITH ASSOCIATIONS (MANY TO ONE JOIN u AS x ON x.a = a)',
  ]) {
    assert.deepEqual(findings(sql), [], sql);
  }
  assert.deepEqual(findings('SELECT a FROM t JOIN u ON a = EXACT ONE TO MANY JOIN v ON a = c'), ["HANA-SYN-024 Dangling operator '=' before 'EXACT'."]);
  assert.deepEqual(findings('SELECT a FROM t x MANY JOIN u ON a = b'), ["HANA-SYN-025 Incomplete join: missing 'TO' after 'MANY'."]);
  assert.match(findings('SELECT a one FROM t GROUP BY')[0], /^HANA-SYN-025 Incomplete GROUP BY clause/);
  assert.deepEqual(findings('SELECT a one.b FROM t'), ["HANA-SYN-023 Expected ',' before 'one' in SELECT list."]);
});

test('clause words as columns: the mistakes before a clause stay reported', () => {
  const expected: Record<string, RegExp> = {
    'SELECT a, FROM t': /^HANA-SYN-024 Unexpected trailing ',' before 'FROM'/,
    'SELECT a, offset, FROM t': /^HANA-SYN-024 Unexpected trailing ',' before 'FROM'/,
    'SELECT a FROM t ORDER BY a, LIMIT 5': /^HANA-SYN-024 Unexpected trailing ',' before 'LIMIT'/,
    'SELECT a FROM t ORDER BY a, NULLS LAST': /^HANA-SYN-024 Unexpected trailing ',' before 'NULLS'/,
    'SELECT a FROM t ORDER BY a, OFFSET 5': /^HANA-SYN-027 'OFFSET' clause must follow 'LIMIT'/,
    'SELECT a FROM t ORDER BY a LIMIT 5 OFFSET': /^HANA-SYN-025 Incomplete LIMIT clause/,
    'SELECT a FROM t WHERE OFFSET 5': /^HANA-SYN-025 Incomplete 'WHERE' clause/,
    'SELECT a FROM t WHERE a = OFFSET 5': /^HANA-SYN-024 Dangling operator '=' before 'OFFSET'/,
    'SELECT a FROM t ORDER BY a, WINDOW w AS (ORDER BY a)': /^HANA-SYN-027 Unexpected 'WINDOW' clause/,
    'SELECT offset, , b FROM t': /^HANA-SYN-024 Consecutive ','/,
  };
  for (const [sql, message] of Object.entries(expected)) assert.match(findings(sql)[0] ?? 'no finding', message, sql);
});

test('clause words as columns: WINDOW stays a clause word when SAP HANA Cloud is the only platform', () => {
  const cloud = (sql: string, targetPlatforms: readonly ('hdi' | 'cloud')[]): string[] =>
    analyzeDocument({ languageId: 'hanasql', text: sql, options: { ...DEFAULT_ANALYZER_OPTIONS, targetPlatforms } }).filter((d) => d.category === 'syntax').map((d) => d.ruleId);
  assert.deepEqual(cloud('SELECT a, window FROM t;', ['cloud']), ['HANA-SYN-024']);
  assert.deepEqual(cloud('SELECT a, window FROM t;', ['hdi', 'cloud']), []);
  assert.deepEqual(cloud('SELECT a, offset FROM t;', ['cloud']), []);
});

test('clause words as columns: the word itself, by its neighbours', () => {
  const columns = (sql: string): number => {
    const code = codeTokens(sql);
    return code.filter((_, k) => isClauseWordColumn(code, k)).length;
  };
  assert.equal(columns('SELECT offset, a AS window FROM t WHERE a = offset ORDER BY offset LIMIT 5 OFFSET 5'), 4);
  assert.equal(columns('SELECT a FROM t ORDER BY a NULLS FIRST LIMIT 5 OFFSET :o'), 0);
  assert.equal(columns("SELECT JSON_VALUE(j, '$.a' RETURNING INT) FROM t"), 0);
  // reserved words, and quoted names, are never in question
  assert.equal(columns('SELECT limit, "OFFSET" FROM t'), 0);
});

test('clause words as columns: a view with such columns is indexed with all of them', () => {
  const view = (text: string): (string | undefined)[] | undefined =>
    extractSchemaObjects({ text, languageId: 'hdbview', file: 'f', root: '', path: 'f' })[0].columns?.map((c) => c.name);
  assert.deepEqual(view('VIEW v AS SELECT a, offset, b FROM t'), ['A', 'OFFSET', 'B']);
  assert.deepEqual(view('VIEW v AS SELECT a, window AS w, b AS option FROM t WHERE offset = 1 ORDER BY a LIMIT 5 OFFSET 5'), ['A', 'W', 'OPTION']);
});

test('clause words as columns: every rule finds what it finds with another column name', () => {
  const script = (column: string): string =>
    `CREATE TABLE t (a INT, # INT);
CREATE TABLE u (a INT, # INT);
CREATE PROCEDURE p (OUT o TABLE (a INT, # INT)) AS
BEGIN
  DECLARE lv INT;
  o = SELECT t.a, t.# FROM t, u WHERE t.# = u.#;
  o = SELECT t.a, t.# FROM t, u WHERE t.# = 1;
  o = SELECT t.a, t.# FROM t JOIN (SELECT a FROM u) AS v ON t.a = v.a AND # = 1;
  lt = SELECT a, # FROM t ORDER BY #;
  SELECT a, # FROM :lt WHERE # = 1 AND bad = 2;
  SELECT a FROM (SELECT a, # FROM u ORDER BY a, #) WHERE worse = 1;
  UPDATE t SET # = # + 1 WHERE TO_VARCHAR(#) = 'x';
END;`.replace(/#/g, column);
  /** The findings with `column` in the script; `word` is `#` in their messages, as `merges into one statement` holds it too. */
  const all = (column: string, word: string): string[] =>
    analyzeDocument({ languageId: 'hanasql', text: script(column), options: DEFAULT_ANALYZER_OPTIONS }).map((d) =>
      `${d.ruleId} ${d.message}`.replace(new RegExp(`\\b(?:${column}|${word})\\b`, 'gi'), '#')
    );
  const expected = all('qty', 'qty');
  for (const rule of ['HANA-PERF-023', 'HANA-PERF-020', 'HANA-LINT-415']) assert.ok(expected.some((d) => d.startsWith(rule)), rule);
  for (const word of CLAUSE_OR_COLUMN_WORDS) assert.deepEqual(all(word.toLowerCase(), word), all('qty', word), word);
});
