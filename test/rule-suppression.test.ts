/**
 * Per-rule settings, comment directives, native SQLScript pragmas and suppression QuickFixes
 * (`docs/specs/diagnostics/rule-suppression.md`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import {
  applyRuleSettings,
  DEFAULT_OFF_RULES,
  commentFamily,
  filterSuppressedDiagnostics,
  resolveRuleSettings,
  suppressionFixes,
} from '../src/analyzer/suppression';
import { applyTextEdits, type AnalyzerDiagnostic, type DiagnosticCategory } from '../src/analyzer/types';

/** A diagnostic of `ruleId` at the first occurrence of `marker` in `text` (the `n`-th with `nth`). */
function at(text: string, marker: string, ruleId = 'HANA-PERF-004', nth = 0, extra: Partial<AnalyzerDiagnostic> = {}): AnalyzerDiagnostic {
  let start = -1;
  for (let k = 0; k <= nth; k++) start = text.indexOf(marker, start + 1);
  assert.ok(start >= 0, `marker ${marker} #${nth} not found`);
  const category: DiagnosticCategory = ruleId.startsWith('HANA-SEC') ? 'security' : ruleId.startsWith('HANA-SYN') ? 'syntax' : 'performance';
  return { ruleId, category, severity: 'warning', message: 'm', start, end: start + marker.length, fixes: [], ...extra };
}

/** Markers of the diagnostics that stay reported. */
function kept(text: string, languageId: string, diags: AnalyzerDiagnostic[]): string[] {
  return filterSuppressedDiagnostics(text, languageId, diags).map((d) => `${d.ruleId}@${text.slice(d.start, d.end)}`);
}

// ---------------------------------------------------------------------------------------------------------------
// §2 hanasql.analyze.rules

test('rules setting: off drops a rule, a severity re-grades it, bad entries are ignored', () => {
  const rules = resolveRuleSettings({ 'hana-perf-004': 'OFF', 'HANA-SEC-001': 'error', 'HANA-LINT-005': 'loud', 'HANA-LINT-006': 3 });
  assert.deepEqual(rules, { 'HANA-PERF-004': 'off', 'HANA-SEC-001': 'error' });
  assert.deepEqual(resolveRuleSettings(['HANA-PERF-004']), {});
  assert.deepEqual(resolveRuleSettings(undefined), {});

  const text = 'SELECT * FROM t; EXEC x;';
  const diags = [at(text, '*'), at(text, 'EXEC', 'HANA-SEC-001'), at(text, 'x', 'HANA-PERF-006')];
  const out = applyRuleSettings(diags, rules);
  assert.deepEqual(out.map((d) => `${d.ruleId}:${d.severity}`), ['HANA-SEC-001:error', 'HANA-PERF-006:warning']);
  assert.equal(diags[1].severity, 'warning', 'the input is not mutated');
  assert.equal(applyRuleSettings(diags, {}).length, 3);
});

test('rules setting: a rule off by default reports only with a severity', () => {
  assert.ok(DEFAULT_OFF_RULES.has('HANA-LINT-403'));
  const text = 'iv = 1;';
  const diags = [{ ...at(text, 'iv', 'HANA-LINT-403'), severity: 'hint' as const }];
  assert.equal(applyRuleSettings(diags, undefined).length, 0);
  assert.equal(applyRuleSettings(diags, {}).length, 0);
  assert.equal(applyRuleSettings(diags, { 'HANA-LINT-403': 'off' }).length, 0);
  assert.deepEqual(applyRuleSettings(diags, { 'HANA-LINT-403': 'hint' }).map((d) => d.severity), ['hint']);
  assert.deepEqual(applyRuleSettings(diags, { 'HANA-LINT-403': 'error' }).map((d) => d.severity), ['error']);
});

test('rules setting: applied by analyzeDocument after the category switches', () => {
  const proc = 'CREATE PROCEDURE p AS\nBEGIN\n  SELECT * FROM "ORDERS";\nEND;';
  const perf = (options: object) =>
    analyzeDocument({ text: proc, languageId: 'hdbprocedure', options }).filter((d) => d.ruleId === 'HANA-PERF-004');
  assert.equal(perf({}).length, 1);
  assert.equal(perf({ rules: { 'HANA-PERF-004': 'off' } }).length, 0);
  assert.deepEqual(perf({ rules: { 'HANA-PERF-004': 'error' } }).map((d) => d.severity), ['error']);
  // a switched-off category stays off
  assert.equal(perf({ performance: false, rules: { 'HANA-PERF-004': 'error' } }).length, 0);
});

// ---------------------------------------------------------------------------------------------------------------
// §3 comment directives

test('disable-next-line: covers the next code line only, across stacked comment lines', () => {
  const text = [
    'SELECT * FROM a; -- hanasql-analyze-disable-next-line HANA-PERF-004',
    '-- hanasql-analyze-disable-next-line HANA-SEC-001',
    '',
    '/* another note */',
    'SELECT * FROM b;',
    'SELECT * FROM c;',
  ].join('\n');
  const diags = [at(text, '* FROM a'), at(text, '* FROM b'), at(text, '* FROM c')];
  // the directive on line 1 does not cover its own line; it covers `b` (comment and blank lines skipped)
  assert.deepEqual(kept(text, 'hanasql', diags), ['HANA-PERF-004@* FROM a', 'HANA-PERF-004@* FROM c']);
});

test('disable ... enable: a block per rule; enable without a list closes all', () => {
  const text = [
    '-- hanasql-analyze-disable HANA-PERF-004, HANA-SEC-001',
    'SELECT * FROM a;',
    'SELECT * FROM b;',
    '-- hanasql-analyze-enable HANA-PERF-004',
    'SELECT * FROM c;',
    '-- hanasql-analyze-enable',
    'SELECT * FROM d;',
  ].join('\n');
  const diags = [
    at(text, '* FROM b'),
    at(text, '* FROM c'),
    at(text, 'SELECT * FROM c', 'HANA-SEC-001'),
    at(text, 'SELECT * FROM d', 'HANA-SEC-001'),
  ];
  assert.deepEqual(kept(text, 'hanasql', diags), ['HANA-PERF-004@* FROM c', 'HANA-SEC-001@SELECT * FROM d']);
});

test('disable without enable: its own line and the next code line (compatible meaning)', () => {
  const text = 'SELECT * FROM a; -- hanasql-analyze-disable HANA-PERF-004\nSELECT * FROM b;\nSELECT * FROM c;';
  const diags = [at(text, '* FROM a'), at(text, '* FROM b'), at(text, '* FROM c')];
  assert.deepEqual(kept(text, 'hanasql', diags), ['HANA-PERF-004@* FROM c']);
});

test('disable-file, empty lists, categories, SAP IDs and a reason', () => {
  const body = 'SELECT * FROM a;\nEXEC x;';
  const diags = (text: string) => [at(text, '*'), at(text, 'EXEC', 'HANA-SEC-001', 0, { sapCode: 'SAP.USE_OF_DYNAMIC_SQL.SECURITY' })];
  const run = (header: string) => {
    const text = `${body}\n${header}`; // a disable-file comment may stand anywhere
    return kept(text, 'hanasql', diags(text));
  };
  assert.deepEqual(run('-- hanasql-analyze-disable-file'), []);
  assert.deepEqual(run('-- hanasql-analyze-disable-file all'), []);
  assert.deepEqual(run('-- hanasql-analyze-disable-file performance'), ['HANA-SEC-001@EXEC']);
  assert.deepEqual(run('-- hanasql-analyze-disable-file SAP.USE_OF_DYNAMIC_SQL.PERFORMANCE'), ['HANA-PERF-004@*']);
  assert.deepEqual(run('-- HANASQL-ANALYZE-DISABLE-FILE hana-perf-004 -- HANA-SEC-001 is only the reason'), ['HANA-SEC-001@EXEC']);
  assert.deepEqual(run('/*\n * hanasql-analyze-disable-file HANA-SEC-001\n */'), ['HANA-PERF-004@*']);
  // not at the start of the comment: no directive
  assert.deepEqual(run('-- see hanasql-analyze-disable-file'), ['HANA-PERF-004@*', 'HANA-SEC-001@EXEC']);
});

test('a SAP rule name maps to its HANA rules, whatever the category part', () => {
  const text = "-- hanasql-analyze-disable-next-line SAP.UNNECESSARY_VARIABLE.CONSISTENCY\nDECLARE a INT; DECLARE b INT;";
  assert.deepEqual(kept(text, 'hanasql', [at(text, 'a INT', 'HANA-LINT-005'), at(text, 'b INT', 'HANA-LINT-006')]), []);
  assert.deepEqual(kept(text, 'hanasql', [at(text, 'DECLARE', 'HANA-LINT-007')]), ['HANA-LINT-007@DECLARE']);
});

test('directives inside string literals and quoted identifiers are text', () => {
  const text = [
    "SELECT '-- hanasql-analyze-disable-file' AS a FROM DUMMY;",
    'SELECT "/* hanasql-analyze-disable-file */" FROM DUMMY;',
    "SELECT 'it''s -- hanasql-analyze-disable-next-line' FROM DUMMY;",
    'SELECT * FROM t;',
  ].join('\n');
  assert.deepEqual(kept(text, 'hanasql', [at(text, '* FROM t')]), ['HANA-PERF-004@* FROM t']);
  // a multi-line string: the second line does not start a comment
  const multi = "SELECT 'line one\n-- hanasql-analyze-disable-file' FROM DUMMY;\nSELECT * FROM t;";
  assert.deepEqual(kept(multi, 'hanasql', [at(multi, '* FROM t')]), ['HANA-PERF-004@* FROM t']);
});

test('JavaScript: comments suppress, strings, templates and regex literals do not', () => {
  const text = [
    "var a = '// hanasql-analyze-disable-file';",
    'var b = `/* hanasql-analyze-disable-file ${x} */`;',
    'var c = /\\/\\/ hanasql-analyze-disable-file/;',
    '// hanasql-analyze-disable-next-line HANA-SEC-011',
    'var conn = $.db.getConnection();',
    'var other = $.db.getConnection();',
  ].join('\n');
  const diags = [at(text, '$.db', 'HANA-SEC-011'), at(text, '$.db', 'HANA-SEC-011', 1)];
  assert.deepEqual(filterSuppressedDiagnostics(text, 'xsjs', diags).map((d) => d.start), [diags[1].start]);
});

test('XML: comments suppress; attribute values, CDATA and the comment family are respected', () => {
  const text = [
    '<?xml version="1.0"?>',
    '<root note="<!-- hanasql-analyze-disable-file -->">',
    '  <![CDATA[ <!-- hanasql-analyze-disable-file --> ]]>',
    '  <!-- hanasql-analyze-disable-next-line HANA-LINT-105 -->',
    '  <a id="X"/>',
    '  <a id="X"/>',
    '</root>',
  ].join('\n');
  const diags = [at(text, '<a', 'HANA-LINT-105'), at(text, '<a', 'HANA-LINT-105', 1)];
  assert.deepEqual(filterSuppressedDiagnostics(text, 'hdbcalculationview', diags).map((d) => d.start), [diags[1].start]);
});

test('other families: C-like KV, CGUL, properties and JSON comments', () => {
  const kv = 'table.schemaName = "S"; // hanasql-analyze-disable HANA-MIG-001\ntable.x = "// hanasql-analyze-disable-file";\nother = 1;';
  assert.deepEqual(kept(kv, 'hdbtable', [at(kv, 'table.schemaName', 'HANA-MIG-001'), at(kv, 'other', 'HANA-MIG-001')]), ['HANA-MIG-001@other']);

  const cgul = '! hanasql-analyze-disable-next-line HANA-SYN-003\n#group A: <x\n#group B: \\! hanasql-analyze-disable-file\n#group C: <y';
  assert.deepEqual(kept(cgul, 'hdbtextrule', [at(cgul, '<x', 'HANA-SYN-003'), at(cgul, '<y', 'HANA-SYN-003')]), ['HANA-SYN-003@<y']);

  const props = 'key = value \\\n# hanasql-analyze-disable-file\n# hanasql-analyze-disable-next-line HANA-MIG-013\nother = 1';
  assert.deepEqual(kept(props, 'hdbtextbundle', [at(props, 'key', 'HANA-MIG-013'), at(props, 'other', 'HANA-MIG-013')]), ['HANA-MIG-013@key']);

  const json = '{\n  "a": "// hanasql-analyze-disable-file",\n  // hanasql-analyze-disable-next-line HANA-SEC-021\n  "b": 1,\n  "c": 2\n}';
  assert.deepEqual(kept(json, 'xsaccess', [at(json, '"b"', 'HANA-SEC-021'), at(json, '"c"', 'HANA-SEC-021')]), ['HANA-SEC-021@"c"']);
});

test('commentFamily: one family per language (spec §3.3)', () => {
  assert.equal(commentFamily('hdbprocedure', ''), 'sql');
  assert.equal(commentFamily('hdbtable', 'table.schemaName = "S";'), 'clike');
  assert.equal(commentFamily('hdbtable', 'COLUMN TABLE T (A INT)'), 'sql');
  assert.equal(commentFamily('hdbrole', '// note\n{ "role": {} }'), 'hdi-json');
  assert.equal(commentFamily('hdbrole', 'role a::b { }'), 'clike');
  assert.equal(commentFamily('xsaccess', '{}'), 'xsc-json');
  assert.equal(commentFamily('hdbgrants', '{}'), 'hdi-json');
  // the repository refuses a comment in a view cache, so none is ever written
  assert.equal(commentFamily('hdbviewcache', '{}'), 'hdi-json');
  assert.equal(commentFamily('xsjslib', ''), 'js');
  assert.equal(commentFamily('calculationview', ''), 'xml');
  assert.equal(commentFamily('hdbtextlexicon', ''), 'cgul');
  assert.equal(commentFamily('hdbtextbundle', ''), 'properties');
  assert.equal(commentFamily('hdbremotesource', ''), 'none');
});

test('embedded SQL of a Classic .hdbview honors the comments of the SQL itself', () => {
  const view = 'schema = "S";\nquery = "SELECT * FROM \\"S\\".\\"T\\" -- hanasql-analyze-disable HANA-PERF-004\n";';
  const ids = analyzeDocument({ text: view, languageId: 'hdbview' }).map((d) => d.ruleId);
  assert.equal(ids.includes('HANA-PERF-004'), false, JSON.stringify(ids));
  const plain = analyzeDocument({ text: view.replace(' -- hanasql-analyze-disable HANA-PERF-004', ''), languageId: 'hdbview' });
  assert.ok(plain.some((d) => d.ruleId === 'HANA-PERF-004'));
});

// ---------------------------------------------------------------------------------------------------------------
// §4 native SQLScript pragmas

test('single @AnalyzerSuppress: the whole next statement, not the one after', () => {
  const text = [
    'DO BEGIN',
    "  @AnalyzerSuppress('SAP.USE_OF_CE_FUNCTIONS.PERFORMANCE')",
    "  @AnalyzerSuppress('HANA-PERF-004')",
    '  SELECT *',
    '    FROM CE_X(1);',
    '  SELECT * FROM CE_Y(2);',
    'END;',
  ].join('\n');
  const diags = [at(text, 'CE_X', 'HANA-PERF-001'), at(text, '*'), at(text, 'CE_Y', 'HANA-PERF-001'), at(text, '*', 'HANA-PERF-004', 1)];
  assert.deepEqual(kept(text, 'hanasql', diags), ['HANA-PERF-001@CE_Y', 'HANA-PERF-004@*']);
});

test('@pushscope / @popscope: everything in between, nested, unclosed to the end of the file', () => {
  const text = [
    'DO BEGIN',
    "  @pushscope(@AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY'), @Other('x'))",
    '  DECLARE a INT;',
    "  @pushScope(@AnalyzerSuppress('HANA-PERF-004'))",
    '  IF 1 = 1 THEN DECLARE b INT; SELECT * FROM t1; END IF;',
    '  @popscope()',
    '  SELECT * FROM t2;',
    '  @POPSCOPE()',
    '  DECLARE c INT;',
    "  @pushscope(@AnalyzerSuppress('HANA-SEC-001'))",
    '  EXEC :s;',
    'END;',
  ].join('\n');
  const diags = [
    at(text, 'a INT', 'HANA-LINT-005'),
    at(text, 'b INT', 'HANA-LINT-005'),
    at(text, '* FROM t1'),
    at(text, '* FROM t2'),
    at(text, 'c INT', 'HANA-LINT-005'),
    at(text, 'EXEC', 'HANA-SEC-001'),
  ];
  assert.deepEqual(kept(text, 'hanasql', diags), ['HANA-PERF-004@* FROM t2', 'HANA-LINT-005@c INT']);
});

test('block statements: IF covers its condition, BEGIN / LOOP never their contents', () => {
  const text = [
    'DO BEGIN',
    "  @AnalyzerSuppress('HANA-LINT-008')",
    '  IF CASE WHEN x = 1 THEN 1 END = lv THEN',
    '    SELECT * FROM t1;',
    '  END IF;',
    "  @AnalyzerSuppress('HANA-PERF-004')",
    '  BEGIN',
    '    SELECT * FROM t2;',
    '  END;',
    "  @AnalyzerSuppress('HANA-PERF-004')",
    '  WHILE :i < 3 DO SELECT * FROM t3; END WHILE;',
    "  @AnalyzerSuppress('HANA-PERF-005')",
    '  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN INSERT INTO log VALUES (1); END;',
    'END;',
  ].join('\n');
  const diags = [
    at(text, 'lv', 'HANA-LINT-008'),
    at(text, '* FROM t1', 'HANA-LINT-008'),
    at(text, '* FROM t2'),
    at(text, '* FROM t3'),
    at(text, 'SQLEXCEPTION', 'HANA-PERF-005'),
    at(text, 'INSERT', 'HANA-PERF-005'),
  ];
  assert.deepEqual(kept(text, 'hanasql', diags), [
    'HANA-LINT-008@* FROM t1',
    'HANA-PERF-004@* FROM t2',
    'HANA-PERF-004@* FROM t3',
    'HANA-PERF-005@INSERT',
  ]);
});

test('parameter pragmas cover their parameter only', () => {
  const text = "CREATE PROCEDURE p (\n  @AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY') IN a INT, IN b DECIMAL(10, 2), IN c INT) AS\nBEGIN\nEND;";
  const diags = [at(text, 'a INT', 'HANA-LINT-006'), at(text, 'b DEC', 'HANA-LINT-006'), at(text, 'c INT', 'HANA-LINT-006')];
  assert.deepEqual(kept(text, 'hanasql', diags), ['HANA-LINT-006@b DEC', 'HANA-LINT-006@c INT']);
  const last = "CREATE PROCEDURE p (IN a INT, @AnalyzerSuppress('HANA-LINT-006') IN b DECIMAL(10, 2)) AS\nBEGIN\n  SELECT 1 FROM DUMMY;\nEND;";
  assert.deepEqual(kept(last, 'hanasql', [at(last, 'b DEC', 'HANA-LINT-006'), at(last, 'SELECT', 'HANA-LINT-006')]), ['HANA-LINT-006@SELECT']);
});

test('pragma text inside a string or a comment is no pragma scope', () => {
  const text = "DO BEGIN\n  SELECT '@pushscope(@AnalyzerSuppress(''HANA-PERF-004''))' FROM DUMMY;\n  SELECT * FROM t;\nEND;";
  assert.deepEqual(kept(text, 'hanasql', [at(text, '* FROM t')]), ['HANA-PERF-004@* FROM t']);
  // the comment form covers its own line and the next code line only
  const comment = "DO BEGIN\n  -- @AnalyzerSuppress('HANA-PERF-004')\n  SELECT * FROM a;\n  SELECT * FROM b;\nEND;";
  assert.deepEqual(kept(comment, 'hanasql', [at(comment, '* FROM a'), at(comment, '* FROM b')]), ['HANA-PERF-004@* FROM b']);
});

test('native pragmas end to end: no syntax diagnostics, suppressed rules', () => {
  const proc = [
    'CREATE PROCEDURE p AS',
    'BEGIN',
    "  @pushscope(@AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY'))",
    '  DECLARE lv_unused INT;',
    '  @popscope()',
    "  @AnalyzerSuppress('SAP.USE_OF_CE_FUNCTIONS.PERFORMANCE')",
    '  lt = CE_COLUMN_TABLE("USERS", ["ID"]);',
    '  SELECT * FROM "USERS";',
    'END;',
  ].join('\n');
  const ids = analyzeDocument({ text: proc, languageId: 'hanasql' }).map((d) => d.ruleId);
  assert.equal(ids.some((id) => id.startsWith('HANA-SYN')), false, JSON.stringify(ids));
  assert.equal(ids.includes('HANA-PERF-001'), false, JSON.stringify(ids));
  assert.equal(ids.includes('HANA-LINT-005'), false, JSON.stringify(ids));
  assert.ok(ids.includes('HANA-PERF-004'), JSON.stringify(ids));
});

// ---------------------------------------------------------------------------------------------------------------
// §5 QuickFixes

function fixed(text: string, languageId: string, ruleId: string, marker: string, title: RegExp): string | undefined {
  const fix = suppressionFixes(text, languageId, ruleId, text.indexOf(marker)).find((f) => title.test(f.title));
  return fix ? applyTextEdits(text, fix.edits) : undefined;
}

test('QuickFix: suppress on this line, in SQL, with the line indent, and the edit suppresses', () => {
  const text = 'CREATE PROCEDURE p AS\nBEGIN\n  SELECT * FROM "ORDERS";\nEND;';
  const fixes = suppressionFixes(text, 'hdbprocedure', 'HANA-PERF-004', text.indexOf('*'));
  assert.deepEqual(fixes.map((f) => [f.title, f.kind, f.isPreferred]), [
    ['Suppress HANA-PERF-004 on this line', 'quickfix', undefined],
    ['Suppress HANA-PERF-004 in this file', 'quickfix', undefined],
  ]);
  const line = applyTextEdits(text, fixes[0].edits);
  assert.equal(line, 'CREATE PROCEDURE p AS\nBEGIN\n  -- hanasql-analyze-disable-next-line HANA-PERF-004\n  SELECT * FROM "ORDERS";\nEND;');
  assert.equal(applyTextEdits(text, fixes[1].edits), `-- hanasql-analyze-disable-file HANA-PERF-004\n${text}`);
  for (const result of [line, applyTextEdits(text, fixes[1].edits)]) {
    assert.equal(analyzeDocument({ text: result, languageId: 'hdbprocedure' }).some((d) => d.ruleId === 'HANA-PERF-004'), false);
  }
});

test('QuickFix: appends to an existing directive, keeps commas, CRLF and a reason', () => {
  const text = 'BEGIN\r\n  -- hanasql-analyze-disable-next-line HANA-SEC-001 -- reviewed\r\n  SELECT * FROM t;\r\nEND;';
  assert.equal(
    fixed(text, 'hanasql', 'HANA-PERF-004', '*', /line/),
    'BEGIN\r\n  -- hanasql-analyze-disable-next-line HANA-SEC-001 HANA-PERF-004 -- reviewed\r\n  SELECT * FROM t;\r\nEND;'
  );
  const file = '-- hanasql-analyze-disable-file HANA-SEC-001, HANA-SEC-003\r\nSELECT * FROM t;';
  assert.equal(fixed(file, 'hanasql', 'HANA-PERF-004', '*', /file/), '-- hanasql-analyze-disable-file HANA-SEC-001, HANA-SEC-003, HANA-PERF-004\r\nSELECT * FROM t;');
  // already listed or all rules: nothing to add
  assert.equal(fixed('-- hanasql-analyze-disable-file\nSELECT * FROM t;', 'hanasql', 'HANA-PERF-004', '*', /file/), undefined);
  // a new line goes in with CRLF
  assert.equal(fixed('BEGIN\r\n\tSELECT * FROM t;\r\nEND;', 'hanasql', 'HANA-PERF-004', '*', /line/), 'BEGIN\r\n\t-- hanasql-analyze-disable-next-line HANA-PERF-004\r\n\tSELECT * FROM t;\r\nEND;');
});

test('QuickFix: no line fix inside a multi-line string or comment', () => {
  const str = "EXEC 'SELECT *\n  FROM ' || :t;";
  assert.equal(fixed(str, 'hanasql', 'HANA-SEC-001', 'FROM', /line/), undefined);
  assert.ok(fixed(str, 'hanasql', 'HANA-SEC-001', 'FROM', /file/));
  const block = '/* open\nSELECT * FROM t; */\nSELECT 1 FROM DUMMY;';
  assert.equal(fixed(block, 'hanasql', 'HANA-SYN-002', 'SELECT *', /line/), undefined);
});

test('QuickFix: XML after the declaration, never between attributes or before the declaration', () => {
  const text = '<?xml version="1.0" encoding="UTF-8"?>\n<root>\n  <a id="X"\n     type="Y"/>\n</root>';
  assert.equal(
    fixed(text, 'hdbcalculationview', 'HANA-LINT-105', '<a', /line/),
    '<?xml version="1.0" encoding="UTF-8"?>\n<root>\n  <!-- hanasql-analyze-disable-next-line HANA-LINT-105 -->\n  <a id="X"\n     type="Y"/>\n</root>'
  );
  assert.equal(fixed(text, 'hdbcalculationview', 'HANA-LINT-105', 'type=', /line/), undefined);
  assert.equal(fixed(text, 'hdbcalculationview', 'HANA-LINT-101', '<?xml', /line/), undefined);
  assert.equal(
    fixed(text, 'hdbcalculationview', 'HANA-LINT-105', '<a', /file/),
    '<?xml version="1.0" encoding="UTF-8"?>\n<!-- hanasql-analyze-disable-file HANA-LINT-105 -->\n<root>\n  <a id="X"\n     type="Y"/>\n</root>'
  );
  const bom = String.fromCharCode(0xfeff);
  const noDecl = `${bom}<root/>`;
  assert.equal(fixed(noDecl, 'hdbflowgraph', 'HANA-SYN-003', '<root', /file/), `${bom}<!-- hanasql-analyze-disable-file HANA-SYN-003 -->\n<root/>`);
});

test('QuickFix: comment markers per family, and none for HDI JSON or files without comments', () => {
  assert.equal(fixed('var c = $.db.getConnection();', 'xsjs', 'HANA-SEC-011', '$.db', /line/), '// hanasql-analyze-disable-next-line HANA-SEC-011\nvar c = $.db.getConnection();');
  assert.equal(fixed('#group A: <x', 'hdbtextrule', 'HANA-SYN-003', '<x', /line/), '! hanasql-analyze-disable-next-line HANA-SYN-003\n#group A: <x');
  assert.equal(fixed('a = 1', 'hdbtextbundle', 'HANA-MIG-013', 'a', /file/), '# hanasql-analyze-disable-file HANA-MIG-013\na = 1');
  assert.equal(fixed('{\n  "exposed": true\n}', 'xsaccess', 'HANA-SEC-020', '"exposed"', /line/), '{\n  // hanasql-analyze-disable-next-line HANA-SEC-020\n  "exposed": true\n}');
  assert.deepEqual(suppressionFixes('{ "role": { "name": "r" } }', 'hdbrole', 'HANA-SEC-030', 2), []);
  assert.deepEqual(suppressionFixes('{ "x": {} }', 'hdbgrants', 'HANA-SEC-031', 2), []);
  assert.deepEqual(suppressionFixes('anything', 'hdbmrjob', 'HANA-MIG-013', 0), []);
  // a continued properties value
  assert.equal(fixed('a = one \\\n  two', 'hdbtextbundle', 'HANA-MIG-013', 'two', /line/), undefined);
});
