/**
 * `HANA-STYLE-101` .. `103`: opt-in naming convention rules (`docs/specs/diagnostics/naming-conventions.md`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import {
  IMPORT_EXPORT_PREFIXES,
  NAME_KINDS,
  analyzeNamingConventions,
  resolveNamingPrefixes,
  suggestedName,
} from '../src/analyzer/naming-conventions';
import { SQL_LANGUAGES } from '../src/formatter/dispatch';
import { applyTextEdits, type AnalyzerDiagnostic, type AnalyzerOptions } from '../src/analyzer/types';
import { relativeToRepo, sampleLanguageId, walkSamples } from './helpers/samples';

const ONLY_NAMING: Partial<AnalyzerOptions> = { syntax: false, security: false, performance: false, migration: false };

function naming(text: string, languageId = 'hanasql', extra: Partial<AnalyzerOptions> = {}): AnalyzerDiagnostic[] {
  const options: Partial<AnalyzerOptions> = { ...ONLY_NAMING, namingConventions: 'importExport', ...extra };
  return analyzeDocument({ text, languageId, options }).filter((d) => /^HANA-STYLE-10\d$/.test(d.ruleId));
}

const spans = (text: string, ds: readonly AnalyzerDiagnostic[]): string[] => ds.map((d) => `${d.ruleId} ${text.slice(d.start, d.end)}`);

const PROCEDURE = [
  'PROCEDURE "app.sales::TOTAL" (',
  '  IN region NVARCHAR(10),',
  '  IN orders "app.sales::TT_ORDERS",',
  '  IN im_days INTEGER ARRAY,',
  '  IN lines TT_LINES,',
  '  OUT ex_total DECIMAL(15, 2),',
  '  OUT result TABLE (id INT))',
  'AS',
  'BEGIN',
  '  SELECT SUM(amount) INTO ex_total FROM :orders WHERE region = :region;',
  '  result = SELECT 1 AS id FROM DUMMY;',
  'END',
].join('\n');

test('off by default and for mode off; hanasql.analyze.rules cannot turn a rule on', () => {
  const text = 'DO BEGIN DECLARE total INT = 1; SELECT :total AS t FROM DUMMY; END;';
  assert.deepEqual(analyzeDocument({ text, languageId: 'hanasql', options: ONLY_NAMING }).filter((d) => d.ruleId.startsWith('HANA-STYLE')), []);
  assert.deepEqual(naming(text, 'hanasql', { namingConventions: 'off' }), []);
  assert.deepEqual(naming(text, 'hanasql', { namingConventions: 'off', rules: { 'HANA-STYLE-102': 'warning' } }), []);
  // independent of styleConsistency
  assert.equal(naming(text, 'hanasql', { styleConsistency: 'off' }).length, 1);
});

test('HANA-STYLE-101: parameter kinds, table or scalar from the declared type, and no QuickFix', () => {
  const ds = naming(PROCEDURE, 'hdbprocedure');
  assert.deepEqual(spans(PROCEDURE, ds), ['HANA-STYLE-101 region', 'HANA-STYLE-101 orders', 'HANA-STYLE-101 lines', 'HANA-STYLE-101 result']);
  assert.deepEqual(
    ds.map((d) => d.message),
    [
      "IN scalar parameter 'region' does not start with 'im_' (hanasql.analyze.namingConventions).",
      "IN table parameter 'orders' does not start with 'im_' (hanasql.analyze.namingConventions).",
      "IN table parameter 'lines' does not start with 'im_' (hanasql.analyze.namingConventions).",
      "OUT table parameter 'result' does not start with 'ex_' (hanasql.analyze.namingConventions).",
    ]
  );
  assert.deepEqual([ds[0].severity, ds[0].category], ['hint', 'style']);
  assert.ok(ds.every((d) => d.fixes.length === 0), 'parameters get no rename fix');

  // kinds tell scalar from table: a custom convention with different prefixes per shape
  const custom = naming(PROCEDURE, 'hdbprocedure', {
    namingConventions: 'custom',
    namingPrefixes: { inScalarParameter: 'iv_', inTableParameter: 'it_', outScalarParameter: 'ev_', outTableParameter: 'et_' },
  });
  assert.deepEqual(
    custom.map((d) => d.message.split(' does')[0]),
    [
      "IN scalar parameter 'region'",
      "IN table parameter 'orders'",
      "IN scalar parameter 'im_days'", // INTEGER ARRAY is scalar
      "IN table parameter 'lines'", // an undelimited type name is a table type
      "OUT scalar parameter 'ex_total'",
      "OUT table parameter 'result'",
    ]
  );
});

test('HANA-STYLE-101: RETURNS value, INOUT, and parameters of an anonymous block get the rename fix', () => {
  const fn = 'FUNCTION "app::DOUBLE" (IN im_x INT) RETURNS y INT AS BEGIN y = :im_x * 2; END';
  const f = naming(fn, 'hdbscalarfunction');
  assert.deepEqual(spans(fn, f), ['HANA-STYLE-101 y']);
  assert.equal(f[0].message, "Return value 'y' does not start with 'ex_' (hanasql.analyze.namingConventions).");

  const inout = 'PROCEDURE p (INOUT counter INT) AS BEGIN counter = :counter + 1; END';
  assert.deepEqual(naming(inout, 'hdbprocedure'), [], 'importExport sets no INOUT prefix');
  assert.deepEqual(spans(inout, naming(inout, 'hdbprocedure', { namingPrefixes: { inoutParameter: 'ch_' } })), ['HANA-STYLE-101 counter']);

  const block = "DO (IN region NVARCHAR(10) => 'EU') BEGIN SELECT :region AS r FROM DUMMY; END;";
  const b = naming(block);
  assert.deepEqual(b[0].fixes.map((x) => [x.title, x.kind, x.isPreferred]), [["Rename 'region' to 'im_region'", 'quickfix', true]]);
  assert.equal(applyTextEdits(block, b[0].fixes[0].edits), "DO (IN im_region NVARCHAR(10) => 'EU') BEGIN SELECT :im_region AS r FROM DUMMY; END;");
});

test('HANA-STYLE-102: the spec example, renamed with both QuickFixes', () => {
  const text = [
    'DO BEGIN',
    '  DECLARE total DECIMAL(15, 2) = 0;',
    '  items = SELECT amount FROM "app.sales::ORDER_ITEMS";',
    '  SELECT SUM(amount) INTO total FROM :items;',
    'END;',
  ].join('\n');
  const ds = naming(text);
  assert.deepEqual(spans(text, ds), ['HANA-STYLE-102 total', 'HANA-STYLE-102 items']);
  assert.equal(ds[1].message, "Local table variable 'items' does not start with 'lt_' (hanasql.analyze.namingConventions).");
  let fixed = applyTextEdits(text, ds[0].fixes[0].edits);
  fixed = applyTextEdits(fixed, naming(fixed)[0].fixes[0].edits);
  assert.equal(
    fixed,
    [
      'DO BEGIN',
      '  DECLARE lv_total DECIMAL(15, 2) = 0;',
      '  lt_items = SELECT amount FROM "app.sales::ORDER_ITEMS";',
      '  SELECT SUM(amount) INTO lv_total FROM :lt_items;',
      'END;',
    ].join('\n')
  );
  assert.deepEqual(naming(fixed), []);
});

test('HANA-STYLE-102: local kinds; constants and row variables are unchecked by the preset', () => {
  const text = [
    'DO BEGIN',
    '  DECLARE lt_count INT;',
    '  DECLARE MAX_ROWS CONSTANT INT = 10;',
    '  DECLARE r ROW (a INT);',
    '  DECLARE orders TABLE (id INT);',
    '  DECLARE lv_ok TABLE (id INT);',
    '  DECLARE CURSOR cur FOR SELECT 1 AS x FROM DUMMY;',
    '  DECLARE err CONDITION FOR SQL_ERROR_CODE 301;',
    '  FOR i IN 1 .. 3 DO lt_count = :i; END FOR;',
    'END;',
  ].join('\n');
  const ds = naming(text);
  assert.deepEqual(spans(text, ds), ['HANA-STYLE-102 lt_count', 'HANA-STYLE-102 orders', 'HANA-STYLE-102 lv_ok', 'HANA-STYLE-102 cur']);
  // another kind's prefix is swapped, not stacked
  assert.deepEqual(ds.map((d) => d.fixes[0]?.title), [
    "Rename 'lt_count' to 'lv_count'",
    "Rename 'orders' to 'lt_orders'",
    "Rename 'lv_ok' to 'lt_ok'",
    "Rename 'cur' to 'c_cur'",
  ]);
  const custom = naming(text, 'hanasql', { namingPrefixes: { constant: 'lc_', localRowVariable: 'ls_' } });
  assert.deepEqual(
    spans(text, custom).filter((s) => /MAX_ROWS| r$/.test(s)),
    ['HANA-STYLE-102 MAX_ROWS', 'HANA-STYLE-102 r']
  );
  assert.equal(custom.find((d) => text.slice(d.start, d.end) === 'MAX_ROWS')?.fixes[0]?.title, "Rename 'MAX_ROWS' to 'LC_MAX_ROWS'");
});

test('HANA-STYLE-102: the prefix matches regardless of case; quoted names stay quoted', () => {
  assert.deepEqual(naming('DO BEGIN DECLARE LV_TOTAL INT = 1; DECLARE Lv_Sum INT = 2; SELECT :LV_TOTAL + :Lv_Sum AS x FROM DUMMY; END;'), []);
  const text = 'DO BEGIN DECLARE "Items" INT = 2; SELECT :"Items" AS x FROM DUMMY; END;';
  const ds = naming(text);
  assert.deepEqual(spans(text, ds), ['HANA-STYLE-102 "Items"']);
  assert.equal(applyTextEdits(text, ds[0].fixes[0].edits), 'DO BEGIN DECLARE "lv_Items" INT = 2; SELECT :"lv_Items" AS x FROM DUMMY; END;');
});

test('HANA-STYLE-102: no QuickFix when the rename is refused or needs confirmation', () => {
  // a bare name inside SQL may be a column: the rename needs the preview
  const ambiguous = 'DO BEGIN DECLARE amount INT; SELECT amount INTO amount FROM t WHERE amount > 0; END;';
  const a = naming(ambiguous);
  assert.deepEqual(spans(ambiguous, a), ['HANA-STYLE-102 amount']);
  assert.deepEqual(a[0].fixes, []);
  // the new name is already declared in the block
  const clash = 'DO BEGIN DECLARE total INT = 1; DECLARE lv_total INT = 2; SELECT :total + :lv_total AS x FROM DUMMY; END;';
  const c = naming(clash);
  assert.deepEqual(spans(clash, c), ['HANA-STYLE-102 total']);
  assert.deepEqual(c[0].fixes, []);
});

test('HANA-STYLE-103: table type names in .hdbtabletype and CREATE TYPE, without a fix', () => {
  const hdi = 'TYPE "app.sales::ORDER_LINES" AS TABLE (LINE_NO INTEGER, AMOUNT DECIMAL(15, 2))';
  const ds = naming(hdi, 'hdbtabletype');
  assert.deepEqual(spans(hdi, ds), ['HANA-STYLE-103 "app.sales::ORDER_LINES"']);
  assert.equal(ds[0].message, "Table type 'ORDER_LINES' does not start with 'tt_' (hanasql.analyze.namingConventions).");
  assert.deepEqual(ds[0].fixes, []);
  assert.deepEqual(naming('TYPE "app.sales::TT_ORDER_LINES" AS TABLE (LINE_NO INTEGER)', 'hdbtabletype'), []);

  const sql = 'CREATE TYPE "SALES"."ORDER_LINES" AS TABLE (A INT);\nCREATE TYPE tt_ok AS TABLE (A INT);\nCREATE TYPE "SALES"."ADDR" AS TABLE (B INT);';
  assert.deepEqual(spans(sql, naming(sql)), ['HANA-STYLE-103 "ORDER_LINES"', 'HANA-STYLE-103 "ADDR"']);
  // other files and a convention without tableType
  assert.deepEqual(naming('table.columns = [{name = "ID"; sqlType = INTEGER;}];', 'hdbstructure'), []);
  assert.deepEqual(naming(hdi, 'hdbtabletype', { namingPrefixes: { tableType: '' } }), []);
});

test('guardrails: suppression comments and hanasql.analyze.rules', () => {
  const text = [
    'DO BEGIN',
    '  -- hanasql-analyze-disable-next-line HANA-STYLE-102',
    '  DECLARE total INT = 1;',
    '  DECLARE amount INT = 2;',
    '  SELECT :total + :amount AS x FROM DUMMY;',
    'END;',
  ].join('\n');
  assert.deepEqual(spans(text, naming(text)), ['HANA-STYLE-102 amount']);
  assert.deepEqual(naming(`-- hanasql-analyze-disable-file style\n${text}`), []);
  assert.deepEqual(naming(PROCEDURE, 'hdbprocedure', { rules: { 'HANA-STYLE-101': 'off' } }), []);
  assert.equal(naming(PROCEDURE, 'hdbprocedure', { rules: { 'HANA-STYLE-101': 'information' } })[0].severity, 'information');
});

test('settings: preset, overrides, custom mode and the suggested name', () => {
  assert.deepEqual(resolveNamingPrefixes('off', { localScalarVariable: 'v_' }), {});
  assert.deepEqual(resolveNamingPrefixes('importExport', {}), IMPORT_EXPORT_PREFIXES);
  const over = resolveNamingPrefixes('importExport', { localScalarVariable: 'v_', cursor: '' });
  assert.equal(over.localScalarVariable, 'v_');
  assert.equal(over.cursor, undefined);
  assert.deepEqual(resolveNamingPrefixes('custom', { constant: 'lc_', cursor: '' }), { constant: 'lc_' });

  assert.equal(suggestedName('items', 'lt_', ['lv_', 'lt_']), 'lt_items');
  assert.equal(suggestedName('LV_ITEMS', 'lt_', ['lv_']), 'LT_ITEMS');
  assert.equal(suggestedName('lv_', 'lt_', ['lv_']), 'lt_lv_', 'a name that is only a prefix keeps it');
  assert.equal(suggestedName('im_x', 'ex_', ['i_', 'im_']), 'ex_x', 'the longest other prefix goes');

  // every kind is a setting key
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8'));
  const configuration: { properties?: Record<string, { properties: Record<string, unknown>; additionalProperties: boolean }> }[] = [
    pkg.contributes.configuration,
  ].flat();
  const props = configuration.find((c) => c.properties?.['hanasql.analyze.namingPrefixes'])?.properties?.['hanasql.analyze.namingPrefixes'];
  assert.ok(props, 'hanasql.analyze.namingPrefixes is contributed');
  assert.deepEqual(Object.keys(props.properties), [...NAME_KINDS]);
  assert.equal(props.additionalProperties, false);
  assert.ok(analyzeNamingConventions({ text: 'DO BEGIN DECLARE x INT; END;', languageId: 'xsjs', options: { namingConventions: 'importExport' } }).length === 0);
});

/** SQL samples and the conformance fixtures, with their language IDs. */
function sweepFiles(): { file: string; languageId: string }[] {
  const languages = new Set(['sql', 'hdbtabletype', ...SQL_LANGUAGES]);
  const out: { file: string; languageId: string }[] = [];
  for (const file of walkSamples({ includeBroken: false })) {
    const languageId = sampleLanguageId(file);
    if (languageId && languages.has(languageId)) out.push({ file, languageId });
  }
  const fixtures = path.join(__dirname, '..', '..', 'test', 'fixtures', 'conformance');
  for (const f of fs.readdirSync(fixtures)) if (f.endsWith('.sql')) out.push({ file: path.join(fixtures, f), languageId: 'hanasql' });
  return out;
}

test('every SQL sample and conformance fixture: each rename QuickFix adds no syntax error and clears its own diagnostic', () => {
  // only the syntax findings are compared, so the other rules need not run
  const options: Partial<AnalyzerOptions> = { security: false, performance: false, migration: false };
  const syntax = (t: string, languageId: string, filePath: string): string[] =>
    analyzeDocument({ text: t, languageId, filePath, options }).filter((d) => d.category === 'syntax').map((d) => d.ruleId).sort();
  // the preset, and a prefix no sample uses for every kind, so that every symbol is reported and renamed
  const everything: Partial<AnalyzerOptions> = {
    namingConventions: 'custom',
    namingPrefixes: Object.fromEntries(NAME_KINDS.map((k) => [k, 'q_'])),
  };
  const counts = { reported: 0, fixes: 0, everything: 0 };
  for (const { file, languageId } of sweepFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    const before = syntax(text, languageId, file);
    for (const extra of [{}, everything]) {
      const ds = naming(text, languageId, extra);
      if (extra === everything) counts.everything += ds.length;
      else counts.reported += ds.length;
      for (const d of ds) {
        const fix = d.fixes[0];
        if (!fix) continue;
        counts.fixes++;
        const fixed = applyTextEdits(text, fix.edits);
        const name = `${relativeToRepo(file)}: ${fix.title}`;
        assert.deepEqual(syntax(fixed, languageId, file), before, name);
        const newName = /to '(.*)'$/.exec(fix.title)?.[1] ?? '';
        assert.ok(!naming(fixed, languageId, extra).some((x) => fixed.slice(x.start, x.end).replace(/"/g, '') === newName), name);
      }
    }
  }
  assert.ok(counts.reported > 5, `reported ${counts.reported}`);
  assert.ok(counts.everything > 60, `reported ${counts.everything} with a prefix for every kind`);
  assert.ok(counts.fixes > 30, `checked ${counts.fixes} fixes`);
});
