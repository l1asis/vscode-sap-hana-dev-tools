/**
 * Committed conformance fixture suite.
 *
 * Every case in `test/fixtures/conformance/*.sql` is valid SQL / SQLScript and must produce zero
 * `HANA-SYN-*` diagnostics, satisfy the formatter invariants (safety and layout), leave no catalog keyword unscoped by
 * the grammar, and leave no name with a keyword scope once the semantic tokens apply. A case marked `-- @todo <check> <reason>` is a known failure: it is reported
 * as a TODO while it still fails, and fails the suite as soon as it passes, so the marker is removed
 * in the same PR that fixes it.
 *
 * Fixture format and invariants: docs/specs/diagnostics/conformance-harness.md
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  CONFORMANCE_CHECKS,
  FIXTURE_DIR,
  FORMATTER_PROFILES,
  blockHash,
  definedNames,
  evaluate,
  extractSqlBlocks,
  foreignBodies,
  formatOffRegions,
  formatterViolations,
  isTemplate,
  parseFixture,
  problems,
  unknownCalls,
  keywordScopesOf,
  type ConformanceCheck,
} from './helpers/conformance';
import { layoutProblems } from './helpers/layout-drill';

const fixtureFiles = fs.readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.sql')).sort();
const allCases = fixtureFiles.flatMap((f) => parseFixture(f, fs.readFileSync(path.join(FIXTURE_DIR, f), 'utf8')));

test('conformance fixtures: suite is seeded and well-formed', () => {
  assert.ok(fixtureFiles.length >= 6, `expected one fixture file per statement family, found ${fixtureFiles.length}`);
  assert.ok(allCases.length >= 60, `expected >= 60 conformance cases, found ${allCases.length}`);
  const seen = new Map<string, string>();
  for (const c of allCases) {
    const key = `${c.file}::${c.title}`;
    assert.ok(!seen.has(key), `duplicate case title "${c.title}" in ${c.file}`);
    seen.set(key, key);
  }
  // The analyzer false positives once seeded as `@todo syntax` cases are all fixed; the cases stay as
  // regular fixtures, so no `@todo` is required any more.
});

for (const c of allCases) {
  const name = `conformance ${c.file}:${c.line} ${c.title}`;
  const result = evaluate(c.text, c.languageId);
  const layout = layoutProblems({ id: name, text: c.text, languageId: c.languageId });
  const problemsOf = (check: ConformanceCheck): string[] => [...problems(result, check, c.text), ...(check === 'formatter' ? layout : [])];
  const enforced = CONFORMANCE_CHECKS.filter((check) => !c.todo.has(check));
  // Every check without a known-failure marker must pass.
  test(name, () => {
    assert.deepEqual(
      enforced.flatMap(problemsOf),
      [],
      `\n${c.text}\n`
    );
  });
  // A known failure is reported as TODO while it fails, and fails the suite once it passes.
  for (const [check, reason] of c.todo) {
    const found = problemsOf(check);
    if (found.length === 0) {
      test(`${name} [${check} todo]`, () => {
        assert.fail(`known ${check} failure (${reason}) now passes: remove its "-- @todo ${check}" marker from ${c.file}:${c.line}`);
      });
    } else {
      // The problems are in the todo message. The body must not throw: node's reporter would list the case under
      // "failing tests" with a stack trace, so a green run (exit 0, fail 0) would read as a failing one.
      test(`${name} [${check} todo]`, { todo: `${reason} | ${found.join(' | ')}` }, () => {});
    }
  }
}

// ---------------------------------------------------------------------------
// The harness checks themselves (positive and negative cases)
// ---------------------------------------------------------------------------

test('harness: extractSqlBlocks takes only ```sql fences, trimmed, CRLF-normalized', () => {
  const md = '# T\n```sql\r\nSELECT 1 FROM DUMMY;\r\n```\n```ebnf\n<a> ::= b\n```\n```sql\n\n```\n```sql\nSELECT 2 FROM DUMMY;\n```\n';
  assert.deepEqual(extractSqlBlocks(md), ['SELECT 1 FROM DUMMY;', 'SELECT 2 FROM DUMMY;']);
});

test('harness: isTemplate flags placeholders, choices and ellipses, not comparison operators', () => {
  assert.equal(isTemplate('CREATE TABLE <table_name> (<column_list>);'), true);
  assert.equal(isTemplate('ALTER SYSTEM REMOVE STATIC RESULT CACHE ENTRY <cache-ID>;'), true);
  assert.equal(isTemplate('ALTER SYSTEM { ENABLE | DISABLE } ALL TABLE REPLICAS;'), true);
  assert.equal(isTemplate('SELECT a, b, ... FROM t;'), true);
  assert.equal(isTemplate("SELECT '{ A | B }', a || b FROM t;"), false);
  assert.equal(isTemplate('SELECT a - b FROM t WHERE a<b-c;'), false);
  assert.equal(isTemplate('SELECT * FROM t WHERE a <> b AND c <= d AND e < f AND g > h;'), false);
  assert.equal(isTemplate("SELECT '<not a placeholder>' FROM DUMMY;"), false);
  assert.equal(isTemplate('FOR i IN 1..10 DO x = :i; END FOR;'), false);
});

test('harness: blockHash is stable across line endings and surrounding whitespace', () => {
  assert.equal(blockHash('SELECT 1\r\nFROM DUMMY;'), blockHash('  SELECT 1\nFROM DUMMY;\n'));
  assert.notEqual(blockHash('SELECT 1 FROM DUMMY;'), blockHash('SELECT 2 FROM DUMMY;'));
  assert.match(blockHash('x'), /^[0-9a-f]{16}$/);
});

test('harness: formatter invariants pass on clean input and detect format-off regions', () => {
  assert.deepEqual(formatterViolations('select a,b from t where x=1;'), []);
  assert.deepEqual(formatterViolations('-- lead\nselect a /* mid */ from t; -- tail'), []);
  const off = '-- hanasql-format off\nselect   a,b   from t;\n-- hanasql-format on\nselect 1 from dummy;';
  assert.deepEqual(formatOffRegions(off), ['-- hanasql-format off\nselect   a,b   from t;\n-- hanasql-format on']);
  assert.deepEqual(formatterViolations(off), []);
  // Negative: an unterminated off region runs to the end of the text.
  assert.equal(formatOffRegions('select 1 from dummy;\n-- hanasql-format off\nselect  2;').length, 1);
});

test('harness: formatter invariants also run with a short maxLineLength', () => {
  assert.deepEqual(FORMATTER_PROFILES.map((p) => p.name), ['default', 'narrow']);
  assert.equal(FORMATTER_PROFILES[1].options.maxLineLength, 40);
  // Ends at exactly 40 columns in an unterminated literal, which used to absorb the final newline
  // on pass 2 and wrap only under the narrow profile.
  const atLimit = "CALL p_rename (USER1.TITLES_XY, 'BOOKS);";
  assert.equal(atLimit.length, 40);
  assert.deepEqual(formatterViolations(atLimit), []);
  assert.deepEqual(formatterViolations('SELECT first_column, second_column FROM t WHERE x = 1;'), []);
});

test('harness: the layout of a fixture is checked under every profile of the layout drill', () => {
  const layoutOf = (text: string): string[] => layoutProblems({ id: 'x', text, languageId: 'hanasql' });
  assert.deepEqual(layoutOf('select a, b from t where x = 1 and y in (1, 2);'), []);
  // the region is kept as written, so its own layout is no violation, but the text around it is checked
  assert.deepEqual(layoutOf('-- hanasql-format off\n   select   1;\n-- hanasql-format on\nselect 1 from dummy;'), []);
});

test('harness: keywordScopesOf ignores strings, comments, quoted and dotted names', () => {
  const none = { gaps: [], split: [], falsePositives: [], uncorrected: [] };
  assert.deepEqual(keywordScopesOf("SELECT 'RANGE' AS \"RANGE\", t.RANGE FROM t; -- RANGE"), none);
  assert.deepEqual(keywordScopesOf('SELECT a FROM HIERARCHY (SOURCE t) WITH HINT (NO_INLINE);'), none);
});

test('harness: keywordScopesOf tells a keyword without a scope from a name', () => {
  // a column: no gap
  assert.deepEqual(keywordScopesOf('SELECT a FROM t WHERE source = 1;').gaps, []);
  // a keyword that no phrase of the grammar takes here
  assert.deepEqual(keywordScopesOf('ALTER TABLE t THRESHOLD;').gaps, ['THRESHOLD']);
  // a phrase over a line break or a comment: the grammar cannot see it, the semantic tokens do
  const split = keywordScopesOf('SELECT a FROM t ORDER BY a NULLS\nLAST;');
  assert.deepEqual([split.gaps, split.split], [[], ['LAST', 'NULLS']]);
});

test('harness: keywordScopesOf counts names that the grammar scopes as keywords', () => {
  const r = keywordScopesOf('SELECT type, t.date AS key, n FROM t ORDER BY enable;');
  assert.deepEqual(r.falsePositives, ['DATE', 'ENABLE', 'KEY', 'TYPE']);
  assert.deepEqual(r.uncorrected, [], 'a semantic token corrects each');
  // the same words as keywords
  assert.deepEqual(keywordScopesOf('ALTER AUDIT POLICY p ENABLE;\nCREATE TYPE tt AS TABLE (a DATE PRIMARY KEY);').falsePositives, []);
});

test('harness: unknownCalls skips catalog functions and declared object names', () => {
  assert.deepEqual(unknownCalls('SELECT UPPER(a), COUNT(*) FROM t;'), []);
  assert.deepEqual(unknownCalls('CREATE TABLE my_tab (a INT); INSERT INTO my_tab (a) VALUES (1);'), []);
  assert.deepEqual(unknownCalls('SELECT my_udf(a) FROM t;'), ['MY_UDF']);
});

test('harness: unknownCalls skips cursors, aliases, CTE lists, annotations and names other blocks define', () => {
  const body = 'DO BEGIN DECLARE CURSOR c_open (p INT) FOR SELECT a FROM t WHERE a = :p; OPEN c_open(1); CLOSE c_open; END;';
  assert.deepEqual(unknownCalls(body, 'source.hanasql', definedNames(body)), []);
  assert.deepEqual(unknownCalls('INSERT INTO orders o_alias (o_alias.id) VALUES (1);'), []);
  assert.deepEqual(unknownCalls('WITH q1 (c1, c2) AS (SELECT a, b FROM t) SELECT * FROM q1;'), []);
  assert.deepEqual(unknownCalls("DO BEGIN @CustomMarker('x') SELECT 1 FROM DUMMY; END;"), []);
  // a routine another block creates
  const defined = definedNames('CREATE OR REPLACE FUNCTION app.f_rate (x INT) RETURNS r INT AS BEGIN r = :x; END;');
  assert.deepEqual([...defined], ['F_RATE']);
  assert.deepEqual(unknownCalls('SELECT f_rate(a), g_rate(b) FROM t;', 'source.hanasql', defined), ['G_RATE']);
  // an association of WITH ASSOCIATIONS, called with its parameters
  const view = 'CREATE VIEW v AS SELECT * FROM t WITH ASSOCIATIONS (MANY TO ONE JOIN "TEXTS" AS "TX" ON id = "TX"."ID");';
  assert.deepEqual([...definedNames(view)].sort(), ['TX', 'V']);
});

test('harness: routine bodies in R and GraphScript must come out verbatim (F6)', () => {
  const r = 'CREATE PROCEDURE p LANGUAGE RLANG AS\nBEGIN\n  m <- lm(y ~ x)   # fit; keep\nEND;';
  assert.deepEqual(foreignBodies(r), ['  m <- lm(y ~ x)   # fit; keep']);
  assert.deepEqual(formatterViolations(r), []);
  const g = 'DO LANGUAGE GRAPH\nBEGIN\n  IF (TRUE) {\n    END TRAVERSE;\n  }\nEND;';
  assert.deepEqual(foreignBodies(g), ['  IF (TRUE) {\n    END TRAVERSE;\n  }']);
  // Negative: a SQLScript body is no foreign body
  assert.deepEqual(foreignBodies('CREATE PROCEDURE p LANGUAGE SQLSCRIPT AS\nBEGIN\n  x = 1;\nEND;'), []);
});
