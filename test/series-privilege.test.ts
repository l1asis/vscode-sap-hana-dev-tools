/**
 * Parser-backed leftovers: `SERIES TABLE <t>` arguments of series functions (`sql-sqlscript.md` §4.7), `BEGIN <modifier>`
 * block headers in the missing-`;` check (`HANA-SYN-025`), and the merged privilege-`SELECT` rule.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, DEFAULT_ANALYZER_OPTIONS, type AnalyzerDiagnostic } from '../src/analyzer/types';

function syntaxDiags(text: string): AnalyzerDiagnostic[] {
  return analyzeDocument({
    languageId: 'hanasql',
    text,
    options: { ...DEFAULT_ANALYZER_OPTIONS, security: false, performance: false, migration: false, calculationView: false, syntax: true },
  }).filter((d) => d.category === 'syntax');
}

const blamed = (src: string): string[] => syntaxDiags(src).map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}`);

test('series functions: SERIES TABLE <t> is one argument', () => {
  for (const src of [
    'SELECT * FROM SERIES_GENERATE(SERIES TABLE sales_series);',
    "SELECT * FROM SERIES_GENERATE_TIMESTAMP(SERIES TABLE s.my_series, '2020-01-01', '2021-01-01');",
    'SELECT SERIES_ROUND(ts, SERIES TABLE sales_series, ROUND_DOWN) FROM t;',
    'SELECT SERIES_DISAGGREGATE_TIMESTAMP(SERIES TABLE a, SERIES TABLE b) FROM t;',
    'SELECT * FROM SERIES_GENERATE_INTEGER(1, 0, 10);',
  ]) {
    assert.deepEqual(blamed(src), [], src);
  }
  const cases: Array<[string, string]> = [
    ["SELECT * FROM SERIES_GENERATE(SERIES TABLE sales_series '2020-01-01');", "'2020-01-01'"],
    ['SELECT SERIES_DISAGGREGATE_TIMESTAMP(SERIES TABLE a SERIES TABLE b) FROM t;', 'SERIES'],
    ['SELECT * FROM SERIES_GENERATE_INTEGER(1 0, 10);', '0'],
  ];
  for (const [src, at] of cases) {
    const d = syntaxDiags(src);
    assert.deepEqual(d.map((x) => `${x.ruleId}:${src.slice(x.start, x.end)}`), [`HANA-SYN-023:${at}`], src);
    assert.deepEqual(blamed(applyTextEdits(src, d[0].fixes[0].edits)), [], `after the QuickFix: ${src}`);
  }
});

test('HANA-SYN-025: a BEGIN <modifier> header is not a statement before the first body statement', () => {
  for (const modifier of ['AUTONOMOUS TRANSACTION', 'PARALLEL EXECUTION', 'SEQUENTIAL EXECUTION']) {
    const src = `DO BEGIN\n  BEGIN ${modifier}\n    INSERT INTO a VALUES (1);\n  END;\nEND;`;
    assert.deepEqual(blamed(src), [], src);
  }
  // a missing `;` inside the block is still reported
  assert.deepEqual(blamed('DO BEGIN\n  BEGIN AUTONOMOUS TRANSACTION\n    INSERT INTO a VALUES (1)\n    INSERT INTO a VALUES (2);\n  END;\nEND;'), [
    'HANA-SYN-025:INSERT',
  ]);
});

test('SELECT is a privilege name when ON (or a privilege list ending in ON) follows it', () => {
  const privilege = [
    'GRANT SELECT ON employees TO reporting;',
    'GRANT SELECT, INSERT ON employees TO reporting;',
    'GRANT INSERT, SELECT ON employees TO reporting;',
    'GRANT INSERT, SELECT, UPDATE ON SCHEMA s TO r WITH GRANT OPTION;',
    'REVOKE SELECT ON employees FROM reporting;',
    'REVOKE UPDATE, SELECT ON employees FROM reporting;',
    'CREATE AUDIT POLICY p AUDITING ALL SELECT ON t LEVEL INFO;',
    'CREATE AUDIT POLICY p AUDITING SUCCESSFUL INSERT, SELECT ON t LEVEL INFO;',
    'CREATE STRUCTURED PRIVILEGE sp FOR SELECT ON v WHERE a = 1;',
  ];
  for (const src of privilege) assert.deepEqual(blamed(src), [], src);
  // queries stay queries, so their mistakes are still reported
  const query: Array<[string, string]> = [
    ['SELECT a b c FROM t;', 'HANA-SYN-023:c'],
    ['SELECT FROM t;', 'HANA-SYN-025:SELECT'],
    ['SELECT a FROM t UNION ALL SELECT FROM u;', 'HANA-SYN-025:SELECT'],
    ['DO BEGIN DECLARE CURSOR c FOR SELECT FROM t; END;', 'HANA-SYN-025:SELECT'],
    ['SELECT a, b FROM t JOIN u ON t.x = u.x WHERE a = 1 b = 2;', 'HANA-SYN-024:b'],
  ];
  for (const [src, expected] of query) assert.ok(blamed(src).includes(expected), `${src}\n${blamed(src).join('\n')}`);
});
