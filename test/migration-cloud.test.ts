/**
 * Migration to SAP HANA Cloud: `HANA-MIG-030`, `LANGUAGE R | RLANG` procedures.
 * Spec: docs/specs/diagnostics/migration-xsc-to-hdi.md §4.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import type { PlatformId } from '../src/analyzer/target-platforms';
import type { AnalyzerDiagnostic, AnalyzerOptions } from '../src/analyzer/types';

const R_PROC = [
  'CREATE PROCEDURE sales.score_orders (IN orders sales.t_orders, OUT scores sales.t_scores)',
  'LANGUAGE RLANG READS SQL DATA AS',
  'BEGIN',
  "  # it's a model; keep rows where amount > 0",
  '  m <- glm(paid ~ amount, data = orders[orders$amount > 0, ], family = binomial)',
  '  scores <- data.frame(id = orders$id, p = predict(m, orders, type = "response"))',
  'END;',
].join('\n');

function mig030(text: string, options: Partial<AnalyzerOptions> = {}, languageId = 'hanasql'): Array<[string, string]> {
  return analyzeDocument({ text, languageId, options })
    .filter((d: AnalyzerDiagnostic) => d.ruleId === 'HANA-MIG-030')
    .map((d) => [d.severity, text.slice(d.start, d.end)]);
}

const on = (platforms: PlatformId[]): Partial<AnalyzerOptions> => ({ targetPlatforms: platforms });

test('HANA-MIG-030: error for cloud alone, warning beside another target, nothing without cloud', () => {
  assert.deepEqual(mig030(R_PROC, on(['cloud'])), [['error', 'LANGUAGE RLANG']]);
  for (const mixed of [['hdi', 'cloud'], ['xsc', 'cloud'], ['xsc', 'hdi', 'cloud']] as PlatformId[][]) {
    assert.deepEqual(mig030(R_PROC, on(mixed)), [['warning', 'LANGUAGE RLANG']], mixed.join());
  }
  // no option and an empty set count as every platform
  assert.deepEqual(mig030(R_PROC), [['warning', 'LANGUAGE RLANG']]);
  assert.deepEqual(mig030(R_PROC, on([])), [['warning', 'LANGUAGE RLANG']]);
  for (const onPremise of [['xsc'], ['hdi'], ['xsc', 'hdi']] as PlatformId[][]) {
    assert.deepEqual(mig030(R_PROC, on(onPremise)), [], onPremise.join());
  }
  assert.deepEqual(mig030(R_PROC, { targetPlatforms: ['cloud'], migration: false }), []);
});

test('HANA-MIG-030: message, category and no QuickFix', () => {
  const [d] = analyzeDocument({ text: R_PROC, languageId: 'hanasql', options: on(['cloud']) }).filter(
    (x) => x.ruleId === 'HANA-MIG-030'
  );
  assert.equal(d.category, 'migration');
  assert.equal(
    d.message,
    'SAP HANA Cloud has no R integration, so a LANGUAGE RLANG procedure cannot be deployed there. Implement this logic another way.'
  );
  assert.deepEqual(d.fixes, []);
});

test('HANA-MIG-030: LANGUAGE R in any case, headerless HDI roots, ALTER and OR REPLACE', () => {
  const cloud = on(['cloud']);
  assert.deepEqual(
    mig030('PROCEDURE "app.ml::FIT" (IN t "app.ml::T") language r SQL SECURITY INVOKER AS\nBEGIN\n  x <- t\nEND', cloud, 'hdbprocedure'),
    [['error', 'language r']]
  );
  assert.deepEqual(mig030('CREATE OR REPLACE PROCEDURE p LANGUAGE Rlang AS BEGIN\n  x <- 1\nEND;', cloud), [['error', 'LANGUAGE Rlang']]);
  assert.deepEqual(mig030('ALTER PROCEDURE p LANGUAGE R AS BEGIN\n  x <- 1\nEND;', cloud), [['error', 'LANGUAGE R']]);
  // LANGUAGE after the parameter list's own parentheses, also with a table type in it
  assert.deepEqual(
    mig030('CREATE PROCEDURE p (IN t TABLE (a INT, b NVARCHAR(10))) LANGUAGE RLANG AS BEGIN\n  x <- t\nEND;', cloud),
    [['error', 'LANGUAGE RLANG']]
  );
  // A header-only declaration still names the language
  assert.deepEqual(mig030('CREATE PROCEDURE p (IN a INT) LANGUAGE RLANG AS HEADER ONLY;', cloud), [['error', 'LANGUAGE RLANG']]);
});

test('HANA-MIG-030: each R procedure of a file; R comments and strings hide no later procedure', () => {
  const two = `${R_PROC}\n\nCREATE PROCEDURE sales.refit LANGUAGE R AS\nBEGIN\n  s <- "END;"\n  y <- 2\nEND;\n`;
  assert.deepEqual(mig030(two, on(['cloud'])), [
    ['error', 'LANGUAGE RLANG'],
    ['error', 'LANGUAGE R'],
  ]);
  // An END without `;` after the body still ends the statement for the next one
  const noSemi = 'CREATE PROCEDURE p LANGUAGE R AS\nBEGIN\n  x <- 1\nEND\n';
  assert.deepEqual(mig030(noSemi, on(['cloud'])), [['error', 'LANGUAGE R']]);
});

test('HANA-MIG-030 negatives: other languages, other statements, names, comments and strings', () => {
  const cloud = on(['cloud']);
  for (const src of [
    'CREATE PROCEDURE p LANGUAGE SQLSCRIPT AS BEGIN SELECT 1 AS r FROM dummy; END;',
    'CREATE PROCEDURE p AS BEGIN\n  DECLARE r INT = 1;\nEND;',
    'DO LANGUAGE GRAPH BEGIN\n  INTEGER i = 0;\nEND;',
    'CREATE PROCEDURE "R" (IN rlang INT) AS BEGIN SELECT :rlang AS r FROM dummy; END;',
    "SELECT * FROM docs WHERE CONTAINS(body, 'r', LANGUAGE 'en');",
    'CREATE FULLTEXT INDEX idx ON docs (body) LANGUAGE COLUMN r;',
    '-- CREATE PROCEDURE p LANGUAGE RLANG AS BEGIN END;\nSELECT 1 FROM dummy;',
    "SELECT 'CREATE PROCEDURE p LANGUAGE RLANG AS' AS ddl FROM dummy;",
    // a column named LANGUAGE with the alias r: in a body after AS, and in a query
    'CREATE PROCEDURE p AS BEGIN\n  SELECT language r FROM docs;\nEND;',
    'SELECT language r FROM docs;',
  ]) {
    assert.deepEqual(mig030(src, cloud), [], src);
  }
});

test('HANA-MIG-030: hanasql-analyze-disable-next-line suppresses it', () => {
  const src = `-- hanasql-analyze-disable-next-line HANA-MIG-030\n${R_PROC.replace('\nLANGUAGE RLANG READS SQL DATA AS', ' LANGUAGE RLANG AS')}`;
  assert.deepEqual(mig030(src, on(['cloud'])), []);
});
