/**
 * Anonymization views in the consuming clause parser (`docs/specs/grammars/sql-sqlscript.md` §4.14):
 * `[CREATE] VIEW ... WITH ANONYMIZATION (...)`, `ALTER VIEW ... WITH ANONYMIZATION (...)` and
 * `REFRESH VIEW ... ANONYMIZATION`. Our own examples, not SAP's.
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

const blamed = (src: string, languageId = 'hanasql'): string[] =>
  syntaxDiags(src, languageId).map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}`);

const KANON = `CREATE VIEW visits_anon (visit_id, region, age_band, diagnosis) AS
  SELECT visit_id, region, age_band, diagnosis FROM clinic_visits
  WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY'
    PARAMETERS '{"k": 3, "loss": 0.1}'
    COLUMN visit_id PARAMETERS '{"is_sequence": true}'
    COLUMN region PARAMETERS '{"is_quasi_identifier": true, "hierarchy": {"schema": "ANON", "view": "REGION_TREE"}}'
    COLUMN age_band PARAMETERS '{"is_quasi_identifier": true, "hierarchy": {"embedded": [["20-29", "20+"], ["30-39", "20+"]]}}');`;

test('anonymization: valid views, ALTER VIEW and REFRESH VIEW stay free of syntax diagnostics', () => {
  const valid = [
    KANON,
    `CREATE VIEW pay_noise (row_id, pay) AS SELECT row_id, pay FROM payroll
       WITH ANONYMIZATION (ALGORITHM 'DIFFERENTIAL_PRIVACY'
         COLUMN row_id PARAMETERS '{"is_sequence": true}'
         COLUMN pay PARAMETERS '{"is_sensitive": true, "epsilon": 0.5, "sensitivity": 5000}');`,
    `CREATE VIEW ldiv AS SELECT a, b, c FROM t WITH ANONYMIZATION (ALGORITHM 'L-DIVERSITY' PARAMETERS '{"k": 4, "l": 2}');`,
    "CREATE VIEW lower_case AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'k-anonymity');",
    "ALTER VIEW visits_anon WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' PARAMETERS '{\"k\": 5}' COLUMN visit_id PARAMETERS '{\"is_sequence\": true}');",
    'REFRESH VIEW visits_anon ANONYMIZATION;',
    'REFRESH VIEW "ANON"."visits_anon" ANONYMIZATION;',
    // a plain OR REPLACE view, and other view options, are untouched
    'CREATE OR REPLACE VIEW v AS SELECT a FROM t;',
    'CREATE VIEW v AS SELECT a FROM t WITH READ ONLY;',
    // other ALTER VIEW ... WITH clauses are long tail
    'ALTER VIEW v WITH READ ONLY;',
    'ALTER VIEW v WITH NO STRUCTURED FILTER CHECK;',
    'SELECT algorithm, anonymization FROM settings;',
  ];
  for (const src of valid) assert.deepEqual(blamed(src), [], src);
  // headerless HDI view
  assert.deepEqual(blamed("VIEW v AS SELECT a, b FROM t WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' PARAMETERS '{\"k\": 2}')", 'hdbview'), []);
});

test('anonymization: typos, wrong algorithm names and misplaced clauses', () => {
  const cases: Array<[string, string, string, string?]> = [
    [
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITM 'K-ANONYMITY');",
      'HANA-SYN-021:ALGORITM',
      "Unknown keyword 'ALGORITM' after '('. Did you mean 'ALGORITHM'?",
    ],
    [
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'K-ANONIMITY');",
      "HANA-SYN-042:'K-ANONIMITY'",
      "Unknown anonymization algorithm 'K-ANONIMITY'; expected 'K-ANONYMITY', 'L-DIVERSITY', 'DIFFERENTIAL_PRIVACY'. Did you mean 'K-ANONYMITY'?",
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY');",
    ],
    [
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'DIFFERENTIAL-PRIVACY');",
      "HANA-SYN-042:'DIFFERENTIAL-PRIVACY'",
      "Unknown anonymization algorithm 'DIFFERENTIAL-PRIVACY'; expected 'K-ANONYMITY', 'L-DIVERSITY', 'DIFFERENTIAL_PRIVACY'. Did you mean 'DIFFERENTIAL_PRIVACY'?",
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'DIFFERENTIAL_PRIVACY');",
    ],
    [
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'MASKING');",
      "HANA-SYN-042:'MASKING'",
      "Unknown anonymization algorithm 'MASKING'; expected 'K-ANONYMITY', 'L-DIVERSITY', 'DIFFERENTIAL_PRIVACY'.",
    ],
    [
      'CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM K);',
      'HANA-SYN-042:K',
      "Unexpected 'K' after 'ALGORITHM'; expected an algorithm name string ('K-ANONYMITY', 'L-DIVERSITY', 'DIFFERENTIAL_PRIVACY').",
    ],
    [
      'CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION ();',
      'HANA-SYN-025:(',
      "Incomplete anonymization clause: missing 'ALGORITHM <name>' after '('.",
    ],
    [
      "CREATE OR REPLACE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY');",
      'HANA-SYN-042:OR REPLACE',
      "'OR REPLACE' cannot be combined with 'WITH ANONYMIZATION'; drop the view and create it again.",
    ],
    [
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' COLUMN a PARAMETERS '{}' PARAMETERS '{\"k\": 2}');",
      'HANA-SYN-042:PARAMETERS',
      "View-level 'PARAMETERS' must come before the first 'COLUMN' of an anonymization clause.",
    ],
    [
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' COLUMN a PARAMETRS '{}');",
      'HANA-SYN-021:PARAMETRS',
      "Unknown keyword 'PARAMETRS' after 'a'. Did you mean 'PARAMETERS'?",
    ],
    [
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' COLUMN a);",
      'HANA-SYN-025:a',
      "Incomplete anonymization clause: missing 'PARAMETERS <json>' after 'a'.",
    ],
    [
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' PARAMETERS 3);",
      'HANA-SYN-042:3',
      "Unexpected '3' after 'PARAMETERS'; expected a JSON parameter string.",
    ],
    [
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' COLUMN a PARAMETERS '{}' COLUM b PARAMETERS '{}');",
      'HANA-SYN-021:COLUM',
      "Unknown keyword 'COLUM' after anonymization parameters. Did you mean 'COLUMN'?",
    ],
    [
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' 'x');",
      "HANA-SYN-042:'x'",
      "Unexpected ''x'' after anonymization parameters; expected 'COLUMN'.",
    ],
    ['REFRESH VIEW v ANONYMISATION;', 'HANA-SYN-021:ANONYMISATION', "Unknown keyword 'ANONYMISATION' after 'v'. Did you mean 'ANONYMIZATION'?"],
    // `ALTER VIEW <name> WITH (`: only ANONYMIZATION takes a parenthesis after WITH
    [
      "ALTER VIEW v WITH (ALGORITHM 'K-ANONYMITY');",
      'HANA-SYN-025:WITH',
      "Incomplete anonymization clause: missing 'ANONYMIZATION' after 'WITH'.",
      "ALTER VIEW v WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY');",
    ],
    ['REFRESH VIEW v;', 'HANA-SYN-025:v', "Incomplete REFRESH VIEW statement: missing 'ANONYMIZATION' after 'v'.", 'REFRESH VIEW v ANONYMIZATION;'],
    // committed slots: the word or name before the gap leaves one continuation (Insert '<keyword>')
    [
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION ('K-ANONYMITY' COLUMN a PARAMETERS '{}');",
      'HANA-SYN-025:(',
      "Incomplete anonymization clause: missing 'ALGORITHM' after '('.",
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' COLUMN a PARAMETERS '{}');",
    ],
    [
      "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (COLUMN a PARAMETERS '{}');",
      'HANA-SYN-025:(',
      "Incomplete anonymization clause: missing 'ALGORITHM <name>' after '('.",
    ],
    [
      "ALTER VIEW v WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' COLUMN a '{\"is_sequence\": true}');",
      'HANA-SYN-025:a',
      "Incomplete anonymization clause: missing 'PARAMETERS' after 'a'.",
      "ALTER VIEW v WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' COLUMN a PARAMETERS '{\"is_sequence\": true}');",
    ],
    ['REFRESH VIEW v ANONYMIZATION extra;', 'HANA-SYN-042:extra', "Unexpected 'extra' after REFRESH VIEW statement; expected ';'."],
  ];
  for (const [src, expected, message, fixed] of cases) {
    const d = syntaxDiags(src);
    assert.deepEqual(d.map((x) => `${x.ruleId}:${src.slice(x.start, x.end)}`), [expected], src);
    assert.equal(d[0].message, message, src);
    if (fixed !== undefined) {
      assert.equal(d[0].fixes.length, 1, `one QuickFix: ${src}`);
      assert.equal(applyTextEdits(src, d[0].fixes[0].edits), fixed);
    }
    if (d[0].fixes.length) assert.deepEqual(blamed(applyTextEdits(src, d[0].fixes[0].edits)), [], `after the QuickFix: ${src}`);
  }
  // the qualified name is read whole: the slot after it is committed, and the span is its last part
  assert.deepEqual(blamed('REFRESH VIEW s.v x;'), ['HANA-SYN-025:v']);
});

test('a misspelled clause word before its parenthesis is a typo, not a call with a missing comma', () => {
  const cases: Array<[string, string, string]> = [
    ["CREATE VIEW v AS SELECT a FROM t WITH ANONYMISATION (ALGORITHM 'K-ANONYMITY');", 'ANONYMISATION', 'ANONYMIZATION'],
    ["ALTER VIEW v WITH ANONYMISATION (ALGORITHM 'K-ANONYMITY' COLUMN a PARAMETERS '{}');", 'ANONYMISATION', 'ANONYMIZATION'],
    ['CREATE VIEW v AS SELECT a FROM t WITH ASSOCIATONS (JOIN u AS x ON x.id = a);', 'ASSOCIATONS', 'ASSOCIATIONS'],
    ["CREATE USERGROUP g CONNECT RESTRICTON (r1 IP ('1.2.3.4') APPLICATION ('a'));", 'RESTRICTON', 'RESTRICTION'],
  ];
  for (const [src, typo, word] of cases) {
    const d = syntaxDiags(src);
    assert.deepEqual(d.map((x) => `${x.ruleId}:${src.slice(x.start, x.end)}`), [`HANA-SYN-021:${typo}`], src);
    assert.match(d[0].message, new RegExp(`Did you mean '${word}'\\?$`));
    assert.deepEqual(blamed(applyTextEdits(src, d[0].fixes[0].edits)), [], `after the QuickFix: ${src}`);
  }
  // a common table expression or a call with a similar name keeps its comma check
  assert.deepEqual(blamed('WITH anonymisation (a b) AS (SELECT 1, 2 FROM DUMMY) SELECT a FROM anonymisation;'), ['HANA-SYN-023:b']);
  assert.deepEqual(blamed('SELECT restrictions(a b) FROM t;'), ['HANA-SYN-023:b']);
});

test('anonymization: the comma heuristic leaves the clause to the parser', () => {
  // Regression: `ANONYMIZATION ( ALGORITHM '...'` was once read as a call with a missing comma (HANA-SYN-023)
  assert.ok(!blamed(KANON).some((b) => b.startsWith('HANA-SYN-023')));
});
