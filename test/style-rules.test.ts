/**
 * `HANA-STYLE-001` .. `005`: opt-in style consistency rules (`docs/specs/diagnostics/style-rules.md`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { analyzeStyle } from '../src/analyzer/style';
import { formatDocument, SQL_LANGUAGES } from '../src/formatter/dispatch';
import { classifyWords } from '../src/formatter/formatter';
import {
  applyTextEdits,
  type AnalyzerDiagnostic,
  type AnalyzerOptions,
  type StyleConsistencyMode,
  type StylePreferences,
} from '../src/analyzer/types';
import { relativeToRepo, sampleLanguageId, walkSamples } from './helpers/samples';

const ONLY_STYLE: Partial<AnalyzerOptions> = { syntax: false, security: false, performance: false, migration: false };

function style(
  text: string,
  mode: StyleConsistencyMode = 'inconsistent',
  prefs: Partial<StylePreferences> = {},
  languageId = 'hanasql',
  extra: Partial<AnalyzerOptions> = {}
): AnalyzerDiagnostic[] {
  const options: Partial<AnalyzerOptions> = {
    ...ONLY_STYLE,
    styleConsistency: mode,
    stylePreferences: { notEqualOperator: 'preserve', keywordCase: 'upper', functionCase: 'upper', dataTypeCase: 'upper', commaPosition: 'trailing', spaceAfterComma: true, ...prefs },
    ...extra,
  };
  return analyzeDocument({ text, languageId, options }).filter((d) => d.ruleId.startsWith('HANA-STYLE-'));
}

const spans = (text: string, ds: readonly AnalyzerDiagnostic[]): string[] => ds.map((d) => `${d.ruleId} ${text.slice(d.start, d.end)}`);

/** Applies the document-wide fix of every rule (or the QuickFix where a rule has one diagnostic). */
function fixAll(text: string, ds: readonly AnalyzerDiagnostic[]): string {
  const edits = new Map<string, AnalyzerDiagnostic['fixes'][number]>();
  for (const d of ds) {
    const all = d.fixes.find((f) => f.kind === 'refactor');
    if (all) edits.set(d.ruleId, all);
    else edits.set(`${d.ruleId}@${d.start}`, d.fixes[0]);
  }
  return applyTextEdits(text, [...edits.values()].flatMap((f) => f.edits));
}

test('off by default and for mode off: no HANA-STYLE rule runs', () => {
  const text = "select a FROM t WHERE x <> 1 AND y != 2;";
  assert.deepEqual(
    analyzeDocument({ text, languageId: 'hanasql', options: ONLY_STYLE }).filter((d) => d.ruleId.startsWith('HANA-STYLE')),
    []
  );
  assert.deepEqual(style(text, 'off'), []);
});

test('HANA-STYLE-001: the minority not-equal operator, with QuickFix and severity hint', () => {
  const text = "SELECT id FROM orders WHERE status <> 'OPEN' AND region <> 'EU' AND channel != 'WEB';";
  const ds = style(text);
  assert.deepEqual(spans(text, ds), ['HANA-STYLE-001 !=']);
  const [d] = ds;
  assert.deepEqual([d.severity, d.category], ['hint', 'style']);
  assert.equal(d.message, "Not-equal operator '!=' differs from '<>' used elsewhere in this file.");
  assert.deepEqual(d.fixes.map((f) => [f.title, f.kind, f.isPreferred === true]), [["Change '!=' to '<>'", 'quickfix', true]]);
  assert.equal(applyTextEdits(text, d.fixes[0].edits), text.replace('!=', '<>'));
  assert.deepEqual(style(applyTextEdits(text, d.fixes[0].edits)), []);
});

test('HANA-STYLE-001: one form only is consistent; a tie goes to the first form', () => {
  assert.deepEqual(style('SELECT 1 FROM t WHERE a != 1 AND b != 2;'), []);
  const tie = 'SELECT 1 FROM t WHERE a != 1 AND b <> 2;';
  assert.deepEqual(spans(tie, style(tie)), ['HANA-STYLE-001 <>']);
  // '<' and '>' apart, '<=' and '>=' are other operators
  assert.deepEqual(style('SELECT 1 FROM t WHERE a < 1 AND b > 2 AND c <= 3 AND d >= 4 AND e <> 5;'), []);
});

test('HANA-STYLE-001: formatter mode compares with notEqualOperator; preserve falls back to inconsistent', () => {
  const text = 'SELECT 1 FROM t WHERE a <> 1 AND b <> 2;';
  const ds = style(text, 'formatter', { notEqualOperator: '!=' });
  assert.deepEqual(spans(text, ds), ['HANA-STYLE-001 <>', 'HANA-STYLE-001 <>']);
  assert.equal(ds[0].message, "Not-equal operator '<>' differs from hanasql.format.notEqualOperator '!='.");
  assert.deepEqual(ds[0].fixes.map((f) => [f.title, f.kind]), [["Change '<>' to '!='", 'quickfix'], ["Change every '<>' in this file to '!='", 'refactor']]);
  assert.equal(applyTextEdits(text, ds[0].fixes[1].edits), 'SELECT 1 FROM t WHERE a != 1 AND b != 2;');
  assert.deepEqual(style(text, 'formatter', { notEqualOperator: '<>' }), []);
  assert.deepEqual(style(text, 'formatter', { notEqualOperator: 'preserve' }), []);
  const mixed = 'SELECT 1 FROM t WHERE a <> 1 AND b <> 2 AND c != 3;';
  assert.deepEqual(spans(mixed, style(mixed, 'formatter', { notEqualOperator: 'preserve' })), ['HANA-STYLE-001 !=']);
});

test('HANA-STYLE-002: keyword case against the dominant form and against keywordCase', () => {
  const text = 'SELECT region, COUNT(*) AS cnt FROM orders group by region;';
  const ds = style(text);
  assert.deepEqual(spans(text, ds), ['HANA-STYLE-002 group', 'HANA-STYLE-002 by']);
  assert.equal(ds[0].message, "Keyword 'group' is not in upper case like the other keywords in this file.");
  assert.deepEqual(ds[0].fixes.map((f) => f.title), ["Change 'group' to 'GROUP'", 'Change every keyword in this file to upper case']);
  assert.equal(applyTextEdits(text, ds[0].fixes[1].edits), 'SELECT region, COUNT(*) AS cnt FROM orders GROUP BY region;');

  const lower = 'select region from orders group by region;';
  assert.deepEqual(style(lower), []);
  const f = style(lower, 'formatter', { keywordCase: 'upper' });
  assert.deepEqual(spans(lower, f).map((s) => s.split(' ')[1]), ['select', 'from', 'group', 'by']);
  assert.equal(f[0].message, "Keyword 'select' is not in upper case (hanasql.format.keywordCase).");
  assert.equal(applyTextEdits(lower, f[0].fixes[1].edits), 'SELECT region FROM orders GROUP BY region;');
  assert.deepEqual(style(lower, 'formatter', { keywordCase: 'lower' }), []);
});

test('HANA-STYLE-002: mixed-case words are reported but never dominate', () => {
  const text = 'SELECT a FROM t Where a = 1;';
  assert.deepEqual(spans(text, style(text)), ['HANA-STYLE-002 Where']);
  assert.deepEqual(style('Select a From t;'), []);
  assert.deepEqual(spans('Select a From t;', style('Select a From t;', 'formatter', { keywordCase: 'lower' })), [
    'HANA-STYLE-002 Select',
    'HANA-STYLE-002 From',
  ]);
});

test('HANA-STYLE-002: identifiers, quoted names, strings, comments and variables are never checked', () => {
  const text = 'SELECT "select", t.from, :order, \'from\' FROM orders t; -- select from';
  assert.deepEqual(style(text, 'formatter', { keywordCase: 'upper' }), []);
  assert.deepEqual(style('SELECT region FROM orders;', 'formatter', { keywordCase: 'upper' }), []);
});

test('HANA-STYLE-003 and 004: function names and data types follow the formatter word classes', () => {
  const fn = 'SELECT UPPER(name), LENGTH(name), trim(code) FROM customers;';
  const ds = style(fn);
  assert.deepEqual(spans(fn, ds), ['HANA-STYLE-003 trim']);
  assert.equal(ds[0].message, "Function name 'trim' is not in upper case like the other function names in this file.");

  const table = 'COLUMN TABLE "app.sales::ORDER_LINES" (LINE_NO Integer, AMOUNT DECIMAL(15, 2), NOTE NVARCHAR(200))';
  const t = style(table, 'inconsistent', {}, 'hdbtable');
  assert.deepEqual(spans(table, t), ['HANA-STYLE-004 Integer']);
  assert.equal(t[0].message, "Data type 'Integer' is not in upper case like the other data types in this file.");
  assert.equal(applyTextEdits(table, t[0].fixes[0].edits), table.replace('Integer', 'INTEGER'));

  // each class has its own dominant form
  const split = 'select cast(a as decimal(10, 2)), upper(b) from t;';
  assert.deepEqual(style(split), []);
  const f = style(split, 'formatter', { keywordCase: 'lower', functionCase: 'upper', dataTypeCase: 'lower' });
  assert.deepEqual(spans(split, f), ['HANA-STYLE-003 cast', 'HANA-STYLE-003 upper']);
  assert.deepEqual(f[0].fixes.map((x) => x.title), ["Change 'cast' to 'CAST'", 'Change every function name in this file to upper case']);
});

test('classifyWords: matches the word classes the formatter cases', () => {
  const text = 'SELECT CAST(a AS DECIMAL(10)), SUM(b) FROM t WHERE x.select = 1';
  const classes = classifyWords(text);
  const at = (word: string, from = 0) => classes.get(text.indexOf(word, from));
  assert.equal(at('SELECT'), 'keyword');
  assert.equal(at('CAST'), 'function');
  assert.equal(at('DECIMAL'), 'type');
  assert.equal(at('SUM'), 'function');
  assert.equal(at('select'), undefined); // next to '.'
  assert.equal(at('a '), undefined);
  assert.equal(classifyWords('').size, 0);
});

test('HANA-STYLE-005: comma position, both QuickFix directions', () => {
  const text = 'SELECT order_id,\n       customer_id,\n       amount\n     , currency\n  FROM orders;';
  const ds = style(text);
  assert.deepEqual(spans(text, ds), ['HANA-STYLE-005 ,']);
  assert.equal(text.indexOf('\n     ,') + 6, ds[0].start);
  assert.equal(ds[0].message, 'Comma at the start of the line; the other line breaks in this file put the comma at the end of the line.');
  assert.deepEqual(ds[0].fixes.map((f) => f.title), ['Move comma to the end of the previous line']);
  assert.equal(
    applyTextEdits(text, ds[0].fixes[0].edits),
    'SELECT order_id,\n       customer_id,\n       amount,\n       currency\n  FROM orders;'
  );

  const trailing = 'SELECT a,  \n       b, -- note\n       c\n  FROM t;';
  const lead = style(trailing, 'formatter', { commaPosition: 'leading' });
  assert.deepEqual(spans(trailing, lead), ['HANA-STYLE-005 ,', 'HANA-STYLE-005 ,']);
  assert.equal(lead[0].message, "Comma at the end of the line (hanasql.format.commaPosition is 'leading').");
  assert.deepEqual(lead[0].fixes.map((f) => f.title), ['Move comma to the start of the next line', 'Move every comma in this file to the start of the line']);
  // trailing spaces go with the comma; a comment after it stays
  assert.equal(applyTextEdits(trailing, lead[0].fixes[1].edits), 'SELECT a\n     , b -- note\n     , c\n  FROM t;');
  const noSpace = style(trailing, 'formatter', { commaPosition: 'leading', spaceAfterComma: false });
  assert.equal(applyTextEdits(trailing, noSpace[0].fixes[0].edits), 'SELECT a\n      ,b, -- note\n       c\n  FROM t;');
  // no indentation to write over: the comma is inserted
  const flush = 'SELECT a,\nb FROM t;';
  assert.equal(applyTextEdits(flush, style(flush, 'formatter', { commaPosition: 'leading' })[0].fixes[0].edits), 'SELECT a\n, b FROM t;');
  assert.deepEqual(style(trailing, 'formatter', { commaPosition: 'trailing' }), []);
});

test('HANA-STYLE-005: commas without a line break, alone on a line or next to a comma have no position', () => {
  assert.deepEqual(style('SELECT a, b, c FROM t;', 'formatter', { commaPosition: 'leading' }), []);
  assert.deepEqual(style('SELECT a\n,\nb FROM t;', 'formatter', { commaPosition: 'leading' }), []);
  // column 0: the comma and the space after it go
  const col0 = 'SELECT a\n, b\nFROM t;';
  const ds = style(col0, 'formatter', { commaPosition: 'trailing' });
  assert.equal(applyTextEdits(col0, ds[0].fixes[0].edits), 'SELECT a,\nb\nFROM t;');
});

test('guardrails: format-off regions are skipped', () => {
  const text = [
    "SELECT a FROM t WHERE x <> 1 AND y <> 2;",
    '-- hanasql-format off',
    "select a from t where x != 1;",
    '-- hanasql-format on',
    "SELECT b FROM t WHERE x <> 3;",
  ].join('\n');
  assert.deepEqual(style(text), []);
  const open = "SELECT a FROM t WHERE x <> 1;\n/* hanasql-format off */\nselect a from t where x != 1;";
  assert.deepEqual(style(open), []);
  // a comma next to a format-off region is not moved into it
  const edge = 'SELECT a,\n  b,\n  c\n-- hanasql-format off\n, d\n-- hanasql-format on\n, e FROM t;';
  assert.deepEqual(style(edge, 'formatter', { commaPosition: 'trailing' }), []);
});

test('guardrails: analyzer suppressions drop diagnostics, and the document-wide fix skips them', () => {
  const text = [
    'SELECT a FROM t WHERE x <> 1 AND y <> 2 AND z <> 3;',
    'SELECT a FROM t WHERE x != 1;',
    '-- hanasql-analyze-disable-next-line HANA-STYLE-001',
    'SELECT a FROM t WHERE y != 2;',
    'SELECT a FROM t WHERE z != 3;',
  ].join('\n');
  const ds = style(text);
  assert.equal(ds.length, 2);
  const fixed = applyTextEdits(text, ds[0].fixes[1].edits);
  assert.ok(fixed.includes('WHERE y != 2'), 'the suppressed line keeps its operator');
  assert.equal((fixed.match(/!=/g) ?? []).length, 1);

  // the category name works as well
  assert.deepEqual(style(`-- hanasql-analyze-disable-file style\n${text}`), []);
  // one diagnostic left after suppression: no document-wide fix
  const single = style(text.replace('WHERE z != 3', 'WHERE z <> 3'));
  assert.deepEqual(single.map((d) => d.fixes.map((f) => f.kind)), [['quickfix']]);
});

test('guardrails: hanasql.analyze.rules turns single style rules off or changes the severity', () => {
  const text = 'SELECT a FROM t where x <> 1 AND y != 2 AND z <> 3;';
  assert.deepEqual(style(text).map((d) => d.ruleId).sort(), ['HANA-STYLE-001', 'HANA-STYLE-002']);
  assert.deepEqual(style(text, 'inconsistent', {}, 'hanasql', { rules: { 'HANA-STYLE-002': 'off' } }).map((d) => d.ruleId), ['HANA-STYLE-001']);
  const warn = style(text, 'inconsistent', {}, 'hanasql', { rules: { 'HANA-STYLE-001': 'warning' } });
  assert.equal(warn.find((d) => d.ruleId === 'HANA-STYLE-001')?.severity, 'warning');
});

test('guardrails: classic key-value artifacts and LANGUAGE R / GRAPH bodies are skipped', () => {
  const kv = 'table.schemaName = "SALES";\ntable.columns = [\n  {name = "ID"; sqlType = integer;},\n  {name = "N"; sqlType = NVARCHAR;}\n];';
  assert.deepEqual(style(kv, 'formatter', { dataTypeCase: 'upper', keywordCase: 'lower' }, 'hdbtable'), []);
  const view = 'schema = "SALES";\nquery = "select a from t where x != 1 and y <> 2 and z <> 3";';
  assert.deepEqual(style(view, 'inconsistent', {}, 'hdbview'), []);

  const r = [
    'PROCEDURE "app::SCORE" (IN data "app::TT", OUT result "app::TT")',
    '  LANGUAGE RLANG AS',
    'BEGIN',
    '  result <- data[data$x != 0, ]',
    '  if (x <> 1) print(x)',
    'END;',
  ].join('\n');
  const ds = style(r, 'formatter', { notEqualOperator: '<>', keywordCase: 'lower', commaPosition: 'leading' }, 'hdbprocedure');
  assert.ok(ds.length > 0, 'the header is still checked');
  assert.ok(ds.every((d) => d.start < r.indexOf('BEGIN')), spans(r, ds).join('; '));
  const graph = 'PROCEDURE "app::G" (OUT n INT)\n  LANGUAGE GRAPH READS SQL DATA AS\nBEGIN\n  Graph g = Graph("app::WS");\n  n = Count(Vertices(:g)) != 0;\nEND;';
  assert.deepEqual(style(graph, 'formatter', { notEqualOperator: '<>' }, 'hdbprocedure'), []);

  for (const languageId of ['hdbdd', 'hdbcds', 'xsjs', 'hdbmigrationtable', 'hdbgrants']) {
    assert.deepEqual(analyzeStyle({ languageId, text: 'select a from t where x != 1 and y <> 2;', options: { styleConsistency: 'formatter' } }), [], languageId);
  }
});

test('document-wide fixes: one shared fix per rule over every reported occurrence', () => {
  const text = 'select a from t where x <> 1 and y <> 2;';
  const ds = style(text, 'formatter', { keywordCase: 'upper', notEqualOperator: '!=' });
  const kw = ds.filter((d) => d.ruleId === 'HANA-STYLE-002');
  assert.equal(kw.length, 4);
  assert.ok(kw.every((d) => d.fixes[1] === kw[0].fixes[1]), 'shared fix object');
  assert.ok(kw.every((d) => d.fixes[1].isPreferred !== true));
  assert.equal(fixAll(text, ds), 'SELECT a FROM t WHERE x != 1 AND y != 2;');
});

test('every SQL sample: applying the document-wide fixes clears the style rules and adds no syntax error', () => {
  const sqlLanguages = new Set(['sql', ...SQL_LANGUAGES]);
  const opposite: StylePreferences = {
    notEqualOperator: '!=',
    keywordCase: 'lower',
    functionCase: 'lower',
    dataTypeCase: 'lower',
    commaPosition: 'leading',
    spaceAfterComma: true,
  };
  let checked = 0;
  for (const file of walkSamples({ includeBroken: false })) {
    const languageId = sampleLanguageId(file);
    if (!languageId || !sqlLanguages.has(languageId)) continue;
    const text = fs.readFileSync(file, 'utf8');
    const syntax = (t: string) =>
      analyzeDocument({ text: t, languageId, filePath: file }).filter((d) => d.category === 'syntax').map((d) => d.ruleId);
    for (const prefs of [opposite, { ...opposite, keywordCase: 'upper', functionCase: 'upper', dataTypeCase: 'upper', commaPosition: 'trailing', notEqualOperator: '<>' } as StylePreferences]) {
      const ds = style(text, 'formatter', prefs, languageId);
      if (ds.length === 0) continue;
      checked++;
      const fixed = fixAll(text, ds);
      assert.deepEqual(style(fixed, 'formatter', prefs, languageId).map((d) => d.ruleId), [], relativeToRepo(file));
      assert.deepEqual(syntax(fixed), syntax(text), relativeToRepo(file));
    }
  }
  assert.ok(checked > 10, `checked ${checked} samples`);
});

test('every SQL sample: the case and operator fixes change exactly what the formatter changes', () => {
  const sqlLanguages = new Set(['sql', ...SQL_LANGUAGES]);
  const preserve = { keywordCase: 'preserve', functionCase: 'preserve', dataTypeCase: 'preserve', notEqualOperator: 'preserve' } as const;
  let checked = 0;
  for (const file of walkSamples({ includeBroken: false })) {
    const languageId = sampleLanguageId(file);
    if (!languageId || !sqlLanguages.has(languageId)) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const c of ['lower', 'upper'] as const) {
      const target = { keywordCase: c, functionCase: c, dataTypeCase: c, notEqualOperator: c === 'lower' ? '!=' : '<>' } as const;
      const ds = style(text, 'formatter', target, languageId).filter((d) => d.ruleId !== 'HANA-STYLE-005');
      if (ds.length === 0) continue;
      checked++;
      const fixed = fixAll(text, ds);
      const name = `${relativeToRepo(file)} (${c})`;
      // the fixes change nothing the formatter would keep ...
      assert.equal(formatDocument(languageId, fixed, target), formatDocument(languageId, text, target), name);
      // ... and leave nothing it would still change
      assert.equal(formatDocument(languageId, fixed, preserve), formatDocument(languageId, fixed, target), name);
    }
  }
  assert.ok(checked > 10, `checked ${checked} samples`);
});

test('HANA-STYLE-002: a ::SYSVAR name counts as a keyword', () => {
  const text = 'BEGIN\n  DELETE FROM t;\n  SELECT ::rowcount INTO n FROM DUMMY;\nEND;';
  const ds = style(text);
  assert.deepEqual(spans(text, ds), ['HANA-STYLE-002 rowcount']);
  assert.equal(applyTextEdits(text, ds[0].fixes[0].edits), text.replace('::rowcount', '::ROWCOUNT'));
});
