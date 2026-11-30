/**
 * `HANA-LINT-301` / `HANA-LINT-302`: object name versus file name (`docs/specs/diagnostics/naming-rules.md`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { analyzeObjectFileName, rootObjectName } from '../src/analyzer/object-name';
import { applyTextEdits, renamedPath, type AnalyzerContext, type AnalyzerOptions } from '../src/analyzer/types';

const BS = String.fromCharCode(92);

function lint(languageId: string, text: string, filePath: string | undefined, options: Partial<AnalyzerOptions> = {}) {
  const ctx: AnalyzerContext = { languageId, text, filePath, options };
  return analyzeObjectFileName(ctx);
}

const XSC_PROC = 'PROCEDURE "SALES"."app.sales::IMPORT_ORDERS" (IN iv_day DATE)\n  LANGUAGE SQLSCRIPT AS\nBEGIN\nEND;';

test('rootObjectName: reads the name after CREATE [OR REPLACE], modifiers and the noun (§2.1)', () => {
  const cases: [string, string, string, boolean, string][] = [
    ['hdbprocedure', XSC_PROC, 'app.sales', true, 'IMPORT_ORDERS'],
    ['hdbprocedure', 'CREATE OR REPLACE PROCEDURE "app::P" AS BEGIN END;', 'app', false, 'P'],
    ['hdbfunction', '/* c */ -- c\nFUNCTION "a.b::f_net" (x INT) RETURNS INT AS BEGIN END;', 'a.b', false, 'f_net'],
    ['hdbtable', 'COLUMN TABLE "app::ITEMS" (ID INT)', 'app', false, 'ITEMS'],
    ['hdbtable', 'GLOBAL TEMPORARY TABLE tmp_rows (ID INT)', '', false, 'TMP_ROWS'],
    ['hdbview', 'VIEW "app::V" AS SELECT 1 FROM DUMMY', 'app', false, 'V'],
    ['hdbtabletype', 'TYPE "app::TT" AS TABLE (ID INT)', 'app', false, 'TT'],
    ['hdbtrigger', 'TRIGGER "app::TRG" AFTER INSERT ON "app::T" FOR EACH ROW BEGIN END', 'app', false, 'TRG'],
    ['hdbprocedure', 'PROCEDURE "a""b::P" AS BEGIN END;', 'a"b', false, 'P'],
  ];
  for (const [lang, text, namespace, schemaQualified, object] of cases) {
    const r = rootObjectName(text, lang);
    assert.ok(r, `${lang}: ${text}`);
    assert.deepEqual([r.namespace, r.schemaQualified, r.object], [namespace, schemaQualified, object], text);
  }
  assert.equal(rootObjectName('SELECT 1 FROM DUMMY;', 'hdbprocedure'), null);
  assert.equal(rootObjectName('', 'hdbprocedure'), null);
  assert.equal(rootObjectName('PROCEDURE "app::P" AS BEGIN END;', 'hdbcds'), null);
});

test('HANA-LINT-301: an XS Classic routine named unlike its file, with both QuickFixes', () => {
  const ds = lint('hdbprocedure', XSC_PROC, '/repo/app/sales/orders_import.hdbprocedure');
  assert.equal(ds.length, 1);
  const [d] = ds;
  assert.deepEqual([d.ruleId, d.severity, d.category], ['HANA-LINT-301', 'warning', 'lint']);
  assert.equal(XSC_PROC.slice(d.start, d.end), '"app.sales::IMPORT_ORDERS"');
  assert.match(d.message, /'IMPORT_ORDERS' differs from the file name 'orders_import'/);
  assert.deepEqual(
    d.fixes.map((f) => [f.title, f.isPreferred === true]),
    [["Rename object to 'orders_import'", true], ["Rename file to 'IMPORT_ORDERS.hdbprocedure'", false]]
  );
  assert.ok(applyTextEdits(XSC_PROC, d.fixes[0].edits).startsWith('PROCEDURE "SALES"."app.sales::orders_import" ('));
  assert.deepEqual(d.fixes[1].edits, []);
  assert.deepEqual(d.fixes[1].rename, { toBaseName: 'IMPORT_ORDERS' });
  // Either fix removes the diagnostic
  assert.deepEqual(lint('hdbprocedure', applyTextEdits(XSC_PROC, d.fixes[0].edits), '/repo/orders_import.hdbprocedure'), []);
  assert.deepEqual(lint('hdbprocedure', XSC_PROC, renamedPath('/repo/orders_import.hdbprocedure', d.fixes[1].rename!)), []);
});

test('HANA-LINT-301: compares case-sensitively, and covers scalar and table functions', () => {
  assert.equal(lint('hdbprocedure', XSC_PROC, '/r/import_orders.hdbprocedure')[0]?.ruleId, 'HANA-LINT-301');
  assert.deepEqual(lint('hdbprocedure', XSC_PROC, `C:${BS}r${BS}IMPORT_ORDERS.hdbprocedure`), []);
  const fn = 'FUNCTION "S"."app::NET" (x INT) RETURNS y INT AS BEGIN y = :x; END;';
  assert.equal(lint('hdbscalarfunction', fn, '/r/GROSS.hdbscalarfunction')[0]?.ruleId, 'HANA-LINT-301');
  assert.equal(lint('hdbtablefunction', fn, '/r/GROSS.hdbtablefunction')[0]?.ruleId, 'HANA-LINT-301');
  assert.deepEqual(lint('hdbscalarfunction', fn, '/r/NET.hdbscalarfunction'), []);
});

test('HANA-LINT-301: platform selection (§2.3)', () => {
  const hdiStyle = 'PROCEDURE "app::LOAD" AS BEGIN END;';
  // the target platform set xsc checks a name without schema too
  assert.equal(lint('hdbprocedure', hdiStyle, '/r/x.hdbprocedure', { targetPlatforms: ['xsc'] })[0]?.ruleId, 'HANA-LINT-301');
  // auto without schema, or hdi / cloud: never HANA-LINT-301
  assert.deepEqual(lint('hdbprocedure', hdiStyle, '/r/x.hdbprocedure'), []);
  assert.deepEqual(lint('hdbprocedure', XSC_PROC, '/r/x.hdbprocedure', { targetPlatforms: ['hdi'] }), []);
  assert.deepEqual(lint('hdbprocedure', XSC_PROC, '/r/x.hdbprocedure', { targetPlatforms: ['cloud'], fileNameConvention: true }), []);
  // a schema-qualified table under auto gets neither rule
  assert.deepEqual(lint('hdbtable', 'COLUMN TABLE "S"."app::T" (ID INT)', '/r/x.hdbtable', { fileNameConvention: true }), []);
});

test('HANA-LINT-301: a DEFAULT SCHEMA clause marks a name without schema as XS Classic (§2.3)', () => {
  const withClause =
    'PROCEDURE "app.sales::IMPORT_ORDERS" (IN iv_day DATE)\n  LANGUAGE SQLSCRIPT\n  DEFAULT SCHEMA SALES\n  READS SQL DATA AS\nBEGIN\nEND;';
  const r = rootObjectName(withClause, 'hdbprocedure');
  assert.deepEqual([r?.schemaQualified, r?.defaultSchema], [false, true]);
  const [d] = lint('hdbprocedure', withClause, '/r/orders_import.hdbprocedure');
  assert.deepEqual([d?.ruleId, d?.severity], ['HANA-LINT-301', 'warning']);
  assert.deepEqual(lint('hdbprocedure', withClause, '/r/IMPORT_ORDERS.hdbprocedure'), []);
  // XS Classic markers keep HANA-LINT-302 away, also on HDI targets
  assert.deepEqual(lint('hdbprocedure', withClause, '/r/x.hdbprocedure', { targetPlatforms: ['hdi'], fileNameConvention: true }), []);

  // A parameter DEFAULT is not the clause, and the scan stops at AS
  const paramDefault = 'PROCEDURE "app::P" (IN iv_schema NVARCHAR(10) DEFAULT \'SCHEMA\', IN n INT DEFAULT 1) AS BEGIN END;';
  assert.equal(rootObjectName(paramDefault, 'hdbprocedure')?.defaultSchema, false);
  assert.deepEqual(lint('hdbprocedure', paramDefault, '/r/x.hdbprocedure'), []);
  const inBody = 'PROCEDURE "app::P" AS BEGIN DECLARE x INT DEFAULT 0; END;';
  assert.equal(rootObjectName(inBody, 'hdbprocedure')?.defaultSchema, false);
  const tableDefault = 'COLUMN TABLE "app::T" (ID INT DEFAULT 0)';
  assert.equal(rootObjectName(tableDefault, 'hdbtable')?.defaultSchema, false);
  // A parameter DEFAULT leaves the file HDI: HANA-LINT-302 with the setting, nothing without
  assert.equal(lint('hdbprocedure', paramDefault, '/r/x.hdbprocedure', { fileNameConvention: true })[0]?.ruleId, 'HANA-LINT-302');
});

test('HANA-LINT-301: object fix quoting and fix conditions', () => {
  // An undelimited name stays unquoted only for an upper-case undelimited file name
  const unq = 'CREATE PROCEDURE S.load_x AS BEGIN END;';
  const upper = lint('hdbprocedure', unq, '/r/LOAD_Y.hdbprocedure')[0];
  assert.equal(applyTextEdits(unq, upper.fixes[0].edits), 'CREATE PROCEDURE S.LOAD_Y AS BEGIN END;');
  const mixed = lint('hdbprocedure', unq, '/r/Load.hdbprocedure')[0];
  assert.equal(applyTextEdits(unq, mixed.fixes[0].edits), 'CREATE PROCEDURE S."Load" AS BEGIN END;');
  assert.equal(mixed.fixes[1].title, "Rename file to 'LOAD_X.hdbprocedure'");
  // No object fix for a file name with a quote; no file fix for an object name a file system rejects
  assert.deepEqual(lint('hdbprocedure', XSC_PROC, '/r/a"b.hdbprocedure')[0].fixes.map((f) => f.title), [
    "Rename file to 'IMPORT_ORDERS.hdbprocedure'",
  ]);
  const bad = 'PROCEDURE "S"."app::a/b" AS BEGIN END;';
  assert.deepEqual(lint('hdbprocedure', bad, '/r/ab.hdbprocedure')[0].fixes.map((f) => f.title), ["Rename object to 'ab'"]);
  const dot = 'PROCEDURE "S"."app::load." AS BEGIN END;';
  assert.deepEqual(lint('hdbprocedure', dot, '/r/ab.hdbprocedure')[0].fixes.map((f) => f.title), ["Rename object to 'ab'"]);
});

test('HANA-LINT-302: off by default; with fileNameConvention, compares HDI names ignoring case', () => {
  const table = '-- items\nCOLUMN TABLE "app.sales::ORDER_ITEMS" (ID INTEGER PRIMARY KEY)';
  assert.deepEqual(lint('hdbtable', table, '/db/orders_import.hdbtable'), []);
  const on = { fileNameConvention: true };
  const [d] = lint('hdbtable', table, '/db/orders_import.hdbtable', on);
  assert.deepEqual([d.ruleId, d.severity, d.category], ['HANA-LINT-302', 'information', 'lint']);
  assert.match(d.message, /'ORDER_ITEMS' differs from the file name 'orders_import' \(hanasql\.analyze\.fileNameConvention\)/);
  assert.equal(
    applyTextEdits(table, d.fixes[0].edits),
    '-- items\nCOLUMN TABLE "app.sales::orders_import" (ID INTEGER PRIMARY KEY)'
  );
  assert.equal(d.fixes[1].title, "Rename file to 'ORDER_ITEMS.hdbtable'");
  assert.deepEqual(lint('hdbtable', table, '/db/order_items.hdbtable', on), []);
  assert.deepEqual(lint('hdbtable', table, '/db/orders_import.hdbtable', { ...on, targetPlatforms: ['xsc'] }), []);
  for (const [lang, text] of [
    ['hdbprocedure', 'PROCEDURE "app::LOAD" AS BEGIN END;'],
    ['hdbfunction', 'FUNCTION "app::LOAD" () RETURNS INT AS BEGIN RETURN 1; END;'],
    ['hdblibrary', 'LIBRARY "app::LOAD" LANGUAGE SQLSCRIPT AS BEGIN END;'],
    ['hdbview', 'VIEW "app::LOAD" AS SELECT 1 FROM DUMMY'],
    ['hdbsequence', 'SEQUENCE "app::LOAD" START WITH 1'],
    ['hdbtabletype', 'TYPE "app::LOAD" AS TABLE (ID INT)'],
    ['hdbtrigger', 'TRIGGER "app::LOAD" AFTER INSERT ON "app::T" FOR EACH ROW BEGIN END'],
  ]) {
    assert.equal(lint(lang, text, `/db/other.${lang}`, on)[0]?.ruleId, 'HANA-LINT-302', lang);
    assert.deepEqual(lint(lang, text, `/db/load.${lang}`, on), [], lang);
  }
});

test('HANA-LINT-301 / 302: skipped without a path, for other artifacts, Classic KV files and CDS', () => {
  const on = { fileNameConvention: true };
  assert.deepEqual(lint('hdbprocedure', XSC_PROC, undefined), []);
  assert.deepEqual(lint('hanasql', XSC_PROC, '/r/x.sql'), []);
  assert.deepEqual(lint('hdbcds', 'namespace app;\nentity ORDERS { key ID : Integer; };', '/r/x.hdbcds', on), []);
  assert.deepEqual(lint('hdbview', 'schema = "S";\nquery = "SELECT 1 FROM DUMMY";', '/r/x.hdbview', on), []);
  assert.deepEqual(lint('hdbprocedure', 'SELECT 1 FROM DUMMY;', '/r/x.hdbprocedure', on), []);
});

test('HANA-LINT-301: suppression comments and analyzeDocument wiring', () => {
  // suppression runs once in analyzeDocument (rule-suppression.md §1)
  const suppressed = `-- hanasql-analyze-disable-file HANA-LINT-301\n${XSC_PROC}`;
  const left = analyzeDocument({ languageId: 'hdbprocedure', text: suppressed, filePath: '/r/x.hdbprocedure' });
  assert.equal(left.some((d) => d.ruleId === 'HANA-LINT-301'), false);
  const ids = analyzeDocument({ languageId: 'hdbprocedure', text: XSC_PROC, filePath: '/r/x.hdbprocedure' }).map((d) => d.ruleId);
  assert.ok(ids.includes('HANA-LINT-301'), JSON.stringify(ids));
});

test('renamedPath: replaces the base name and / or the suffix, never the folder', () => {
  assert.equal(renamedPath('/a/b/old.name.hdbprocedure', { toBaseName: 'NEW' }), '/a/b/NEW.hdbprocedure');
  assert.equal(renamedPath('/a/f.searchruleset', { toExtension: '.hdbsearchruleset' }), '/a/f.hdbsearchruleset');
  assert.equal(renamedPath(`C:${BS}a${BS}x.hdbtable`, { toBaseName: 'Y' }), `C:${BS}a${BS}Y.hdbtable`);
  assert.equal(renamedPath('/a/x.hdbtable', { toBaseName: 'Y', toExtension: '.hdbview' }), '/a/Y.hdbview');
});
