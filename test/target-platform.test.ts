/**
 * The target platform set: settings, workspace markers, rule predicates and IntelliSense filtering.
 * Spec: docs/specs/diagnostics/sql-intellisense.md §11.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { DEFAULT_ANALYZER_OPTIONS, type AnalyzerOptions } from '../src/analyzer/types';
import {
  ALL_PLATFORMS,
  availableOn,
  detectPlatforms,
  hasMarkerAt,
  isOutsideMarkerSearch,
  needsMarkers,
  onlyPlatform,
  PLATFORM_MARKER_GLOB,
  readPlatformList,
  readSinglePlatform,
  resolveTargetPlatforms,
  targetsOnPremise,
  targetsPlatform,
  unavailableNote,
  type TargetPlatforms,
} from '../src/analyzer/target-platforms';
import { getSqlCompletions, getSqlHover, getSqlSignatureHelp } from '../src/sql/intellisense-core';

// ---------------------------------------------------------------------------
// §11.1 settings
// ---------------------------------------------------------------------------

test('readPlatformList: known values in canonical order, xsa as hdi, unknown values and duplicates dropped', () => {
  assert.deepEqual(readPlatformList(['xsc', 'xsa']), ['xsc', 'hdi']);
  assert.deepEqual(readPlatformList(['cloud', 'hdi', 'xsa', 'cloud']), ['hdi', 'cloud']);
  assert.deepEqual(readPlatformList(['xsc', 'hdi', 'cloud']), ALL_PLATFORMS);

  // Negative: anything that is not a known value never reaches the rules
  assert.deepEqual(readPlatformList(['XSC', 'onprem', '', 3, null]), []);
  for (const raw of [undefined, null, 'hdi', {}, 3]) {
    assert.deepEqual(readPlatformList(raw), [], JSON.stringify(raw));
  }
  assert.deepEqual(readPlatformList(['constructor', '__proto__']), []);
});

test('readSinglePlatform: one platform, xsa as hdi; auto and unknown values give nothing', () => {
  assert.deepEqual(readSinglePlatform('xsc'), ['xsc']);
  assert.deepEqual(readSinglePlatform('xsa'), ['hdi']);
  assert.deepEqual(readSinglePlatform('hdi'), ['hdi']);
  assert.deepEqual(readSinglePlatform('cloud'), ['cloud']);
  for (const raw of ['auto', 'Hdi', 'XSA', '', undefined, null, ['hdi']]) {
    assert.deepEqual(readSinglePlatform(raw), [], JSON.stringify(raw));
  }
});

// ---------------------------------------------------------------------------
// §11.2 resolution, §11.3 markers
// ---------------------------------------------------------------------------

test('resolveTargetPlatforms: list, then single value, then markers, then every platform', () => {
  const markers = ['/ws/app/.xsaccess'];
  assert.deepEqual(resolveTargetPlatforms({ list: ['hdi', 'cloud'], single: 'xsc', markers }), ['hdi', 'cloud']);
  assert.deepEqual(resolveTargetPlatforms({ list: [], single: 'cloud', markers }), ['cloud'], 'single value when the list is empty');
  assert.deepEqual(resolveTargetPlatforms({ list: ['bogus'], single: 'xsa', markers }), ['hdi'], 'a list of unknown values is empty');
  assert.deepEqual(resolveTargetPlatforms({ list: [], single: 'auto', markers }), ['xsc'], 'auto reads the markers');
  assert.deepEqual(resolveTargetPlatforms({ single: 'nonsense', markers }), ['xsc'], 'an unknown single value is auto');
  assert.deepEqual(resolveTargetPlatforms({ list: [], single: 'auto', markers: [] }), ALL_PLATFORMS, 'no marker: every platform');
  assert.deepEqual(resolveTargetPlatforms({}), ALL_PLATFORMS);

  assert.equal(needsMarkers({ list: [], single: 'auto' }), true);
  assert.equal(needsMarkers({ list: ['xsc'], single: 'auto' }), false);
  assert.equal(needsMarkers({ list: [], single: 'hdi' }), false);
});

test('single-value fallback: every former hanasql.analyze.targetPlatform value keeps its meaning', () => {
  const resolve = (single: string) => resolveTargetPlatforms({ list: [], single, markers: [] });
  assert.deepEqual(resolve('auto'), ALL_PLATFORMS);
  assert.deepEqual(resolve('xsc'), ['xsc']);
  assert.deepEqual(resolve('xsa'), resolve('hdi'));
  assert.deepEqual(resolve('cloud'), ['cloud']);
});

test('detectPlatforms: XS Classic and HDI markers, nested paths, both separators', () => {
  assert.deepEqual(detectPlatforms(['/ws/pkg/.xsapp']), ['xsc']);
  assert.deepEqual(detectPlatforms(['C:\\ws\\pkg\\.xsaccess']), ['xsc']);
  assert.deepEqual(detectPlatforms(['/ws/db/src/.hdiconfig']), ['hdi', 'cloud']);
  assert.deepEqual(detectPlatforms(['mta.yaml']), ['hdi', 'cloud']);
  assert.deepEqual(detectPlatforms(['/ws/old/.xsaccess', '/ws/new/db/src/.hdiconfig']), ALL_PLATFORMS, 'a migration workspace');

  // Negative: names that only contain a marker, other descriptors, other cases
  assert.deepEqual(detectPlatforms(['/ws/x.xsaccess', '/ws/.hdiconfig.bak', '/ws/mta.yml', '/ws/MTA.YAML', '/ws/xs-app.json']), []);
  assert.deepEqual(detectPlatforms([]), []);
  assert.equal(PLATFORM_MARKER_GLOB, '**/{.xsapp,.xsaccess,.hdiconfig,mta.yaml}');
});

test('hasMarkerAt: a deleted marker, or a folder with one below it', () => {
  const markers = ['/ws/app/ui/.xsapp', '/ws/db/src/.hdiconfig'];
  for (const path of ['/ws/app/ui/.xsapp', '/ws/app/ui', '/ws/app', '/ws/db']) assert.equal(hasMarkerAt(markers, path), true, path);
  for (const path of ['/ws/ap', '/ws/app/ui/.xs', '/ws/app/other', '/ws/data', '/ws/db/src/.hdiconfig/x']) assert.equal(hasMarkerAt(markers, path), false, path);
  assert.equal(hasMarkerAt([], '/ws'), false);

  for (const path of ['/ws/node_modules', '/ws/a/node_modules/x/mta.yaml']) assert.equal(isOutsideMarkerSearch(path), true, path);
  for (const path of ['/ws/node_modules_old/mta.yaml', '/ws/a']) assert.equal(isOutsideMarkerSearch(path), false, path);
});

// ---------------------------------------------------------------------------
// §11.4 predicates
// ---------------------------------------------------------------------------

test('predicates: an empty or missing set counts as every platform', () => {
  for (const set of [undefined, [] as TargetPlatforms, ALL_PLATFORMS]) {
    assert.equal(onlyPlatform(set, 'xsc'), false);
    assert.equal(onlyPlatform(set, 'cloud'), false);
    assert.equal(targetsPlatform(set, 'xsc'), true);
    assert.equal(targetsOnPremise(set), true);
    assert.equal(availableOn(['CLOUD'], set), true);
  }
  assert.equal(onlyPlatform(['cloud'], 'cloud'), true);
  assert.equal(onlyPlatform(['hdi', 'cloud'], 'cloud'), false);
  assert.equal(targetsOnPremise(['cloud']), false);
  assert.equal(availableOn(['XSA', 'HDI'], ['hdi']), true);
  assert.equal(availableOn(['XSC', 'XSA', 'HDI'], ['cloud']), false);
  assert.equal(availableOn(['CLOUD'], ['xsc', 'hdi']), false);
  assert.equal(unavailableNote(['CLOUD'], ['xsc']), '_Not documented for the target platforms_ `[XSC]`');
  assert.equal(unavailableNote(['XSC', 'XSA', 'HDI', 'CLOUD'], ['xsc']), undefined);
});

const ruleIds = (text: string, languageId: string, options: Partial<AnalyzerOptions> = {}, filePath?: string): string[] =>
  analyzeDocument({ text, languageId, filePath, options })
    .map((d) => d.ruleId)
    .sort();

const ROUTINE = `PROCEDURE "fleet.db::PARK_TRUCK" ( IN iv_bay INT )
  LANGUAGE SQLSCRIPT
  SQL SECURITY INVOKER
  DEFAULT SCHEMA "FLEET" AS
BEGIN
  SELECT "PLATE" FROM "_SYS_BIC"."fleet.views/CV_BAYS" WHERE "BAY" = :iv_bay;
END;`;
const CLASSIC_TABLE = `table.schemaName = "FLEET";
table.tableType = COLUMNSTORE;
table.columns = [ {name = "PLATE"; sqlType = NVARCHAR; length = 12;} ];`;
const CE_ROUTINE = `PROCEDURE "fleet.db::BAYS" (OUT ot_bays TABLE (BAY INT))
  LANGUAGE SQLSCRIPT AS
BEGIN
  lt_bays = CE_COLUMN_TABLE("FLEET"."BAYS", ["BAY"]);
  ot_bays = CE_PROJECTION(:lt_bays, ["BAY"]);
END;`;
const CONFIG = "ALTER SYSTEM ALTER CONFIGURATION ('global.ini', 'SYSTEM') SET ('memorymanager', 'global_allocation_limit') = '0';";

test('the full set, an empty set and no option give the same diagnostics', () => {
  assert.deepEqual(DEFAULT_ANALYZER_OPTIONS.targetPlatforms, ALL_PLATFORMS);
  for (const [text, languageId] of [
    [ROUTINE, 'hdbprocedure'],
    [CLASSIC_TABLE, 'hdbtable'],
    [CE_ROUTINE, 'hdbprocedure'],
    [CONFIG, 'hanasql'],
  ] as const) {
    const none = ruleIds(text, languageId);
    assert.deepEqual(ruleIds(text, languageId, { targetPlatforms: ['xsc', 'hdi', 'cloud'] }), none, languageId);
    assert.deepEqual(ruleIds(text, languageId, { targetPlatforms: [] }), none, languageId);
  }
});

test('xsa resolves to hdi: same diagnostics, unlike xsc', () => {
  const hdi = readPlatformList(['hdi']);
  const xsa = readPlatformList(['xsa']);
  for (const [text, languageId] of [
    [ROUTINE, 'hdbprocedure'],
    [CLASSIC_TABLE, 'hdbtable'],
  ] as const) {
    const ids = ruleIds(text, languageId, { targetPlatforms: hdi });
    assert.ok(ids.some((id) => id.startsWith('HANA-MIG-')), `${languageId}: hdi reports migration hints`);
    assert.deepEqual(ruleIds(text, languageId, { targetPlatforms: xsa }), ids, `${languageId}: xsa equals hdi`);
    assert.notDeepEqual(ruleIds(text, languageId, { targetPlatforms: ['xsc'] }), ids, `${languageId}: xsc differs`);
  }
});

test('mixed set xsc + xsa: migration hints stay on, XS Classic naming applies to XS Classic files', () => {
  const migration = readPlatformList(['xsc', 'xsa']);
  const mig = (set: TargetPlatforms) => ruleIds(ROUTINE, 'hdbprocedure', { targetPlatforms: set }).filter((id) => id.startsWith('HANA-MIG-'));
  assert.deepEqual(mig(migration), mig(ALL_PLATFORMS));
  assert.ok(mig(migration).length > 0);
  assert.deepEqual(mig(['xsc']), [], 'xsc alone hides them');

  // HANA-LINT-301 for a routine with XS Classic markers named unlike its file (naming-rules.md §2.3)
  const naming = (set: TargetPlatforms) =>
    ruleIds(ROUTINE, 'hdbprocedure', { targetPlatforms: set }, '/ws/src/OTHER.hdbprocedure').filter((id) => id.startsWith('HANA-LINT-30'));
  assert.deepEqual(naming(migration), ['HANA-LINT-301']);
  assert.deepEqual(naming(['hdi', 'cloud']), [], 'without xsc the markers are migration findings, not naming ones');
});

test('mixed set hdi + cloud: CE_* stay warnings; cloud alone makes them errors', () => {
  const ce = (set: TargetPlatforms) =>
    analyzeDocument({ text: CE_ROUTINE, languageId: 'hdbprocedure', options: { targetPlatforms: set } })
      .filter((d) => d.ruleId === 'HANA-PERF-001')
      .map((d) => d.severity);
  assert.ok(ce(['hdi', 'cloud']).length > 0);
  assert.ok(ce(['hdi', 'cloud']).every((s) => s === 'warning'));
  assert.ok(ce(ALL_PLATFORMS).every((s) => s === 'warning'));
  assert.ok(ce(['cloud']).every((s) => s === 'error'));

  // HANA-LINT-203: SYSTEM is reported only when no on-premise platform is a target
  const layer = (set: TargetPlatforms) => ruleIds(CONFIG, 'hanasql', { targetPlatforms: set }).filter((id) => id === 'HANA-LINT-203');
  assert.deepEqual(layer(['cloud']), ['HANA-LINT-203']);
  assert.deepEqual(layer(['hdi', 'cloud']), []);
});

// ---------------------------------------------------------------------------
// §11.5 IntelliSense
// ---------------------------------------------------------------------------

const labels = (code: string, targetPlatforms?: TargetPlatforms): string[] => {
  const at = code.indexOf('|');
  return getSqlCompletions(code.replace('|', ''), at, { targetPlatforms }).map((c) => c.label);
};
const hover = (code: string, targetPlatforms?: TargetPlatforms): string => {
  const at = code.indexOf('|');
  return getSqlHover(code.replace('|', ''), at, { targetPlatforms })?.markdown ?? '';
};

test('completion: xsc hides Cloud-only functions, types, libraries and schema objects', () => {
  const xsc: TargetPlatforms = ['xsc'];
  assert.ok(labels('SELECT L2DIST|')?.includes('L2DISTANCE'));
  assert.ok(!labels('SELECT L2DIST|', xsc).includes('L2DISTANCE'));
  assert.ok(!labels('CREATE TABLE T (V REAL_VEC|', xsc).includes('REAL_VECTOR'));
  assert.ok(labels('CREATE TABLE T (V LONGD|', xsc).includes('LONGDATE'));
  assert.ok(!labels('DO BEGIN USING SQLSCRIPT_LOG|', xsc).includes('SQLSCRIPT_LOGGING'));
  assert.ok(labels('DO BEGIN USING SQLSCRIPT_STR|', xsc).includes('SQLSCRIPT_STRING'));
  assert.ok(!labels('SELECT * FROM _SYS_STATISTICS.HOST_JOBEXECUTOR|', xsc).includes('HOST_JOBEXECUTOR_WORKER_GROUPS'));
  assert.ok(labels('SELECT * FROM _SYS_STATISTICS.HOST_JOBEXECUTOR|', ['cloud']).includes('HOST_JOBEXECUTOR_WORKER_GROUPS'));
});

test('completion: cloud hides XS Classic-only functions and on-premise types; hdi hides XS Classic-only functions', () => {
  assert.ok(labels('lt = CE_JOIN_V|').includes('CE_JOIN_VIEW'));
  assert.ok(labels('lt = CE_JOIN_V|', ['xsc']).includes('CE_JOIN_VIEW'));
  assert.ok(!labels('lt = CE_JOIN_V|', ['hdi']).includes('CE_JOIN_VIEW'));
  assert.ok(!labels('lt = CE_PROJ|', ['cloud']).includes('CE_PROJECTION'));
  assert.ok(!labels('CREATE TABLE T (V SHORTT|', ['cloud']).includes('SHORTTEXT'));
  assert.ok(labels('CREATE TABLE T (V LONGD|', ['cloud']).includes('LONGDATE'), 'documented by the SAP HANA Cloud guide');
  assert.ok(labels('CREATE TABLE T (V REAL_VEC|', ['cloud']).includes('REAL_VECTOR'));
});

test('completion: a mixed set offers the union and marks CE_* deprecated when cloud is a target', () => {
  const mixed: TargetPlatforms = ['hdi', 'cloud'];
  const got = labels('SELECT |', mixed);
  for (const name of ['L2DISTANCE', 'REAL_VECTOR', 'LONGDATE']) assert.ok(got.includes(name), name);
  const ce = getSqlCompletions('lt = CE_PROJ', 12, { targetPlatforms: mixed }).find((c) => c.label === 'CE_PROJECTION');
  assert.ok(ce?.deprecated, 'cloud in the set: deprecated tag');
  const onPrem = getSqlCompletions('lt = CE_PROJ', 12, { targetPlatforms: ['xsc', 'hdi'] }).find((c) => c.label === 'CE_PROJECTION');
  assert.ok(onPrem && !onPrem.deprecated, 'no cloud target: no tag');
});

test('hover and signature help: an entry outside the set keeps its card with a note', () => {
  const cloudFn = hover('SELECT L2DIST|ANCE(:a, :b) FROM DUMMY;', ['xsc']);
  assert.match(cloudFn, /`\[CLOUD\]`/);
  assert.match(cloudFn, /_Not documented for the target platforms_ `\[XSC\]`/);
  assert.doesNotMatch(hover('SELECT L2DIST|ANCE(:a, :b) FROM DUMMY;', ['cloud']), /Not documented/);
  assert.doesNotMatch(hover('SELECT L2DIST|ANCE(:a, :b) FROM DUMMY;'), /Not documented/, 'every platform: no note');

  assert.match(hover('CREATE TABLE T (V REAL_VEC|TOR(3));', ['xsc', 'hdi']), /_Not documented for the target platforms_ `\[XSC\]` `\[HDI\]`/);
  assert.match(hover('SELECT * FROM _SYS_STATISTICS.HOST_JOBEXECUTOR_WORKER|_GROUPS;', ['hdi']), /Not documented for the target platforms/);
  assert.match(hover('DO BEGIN USING SQLSCRIPT_LOG|GING AS LOG; END;', ['xsc']), /Not documented for the target platforms/);

  const sig = getSqlSignatureHelp('SELECT L2DISTANCE(', 18, { targetPlatforms: ['xsc'] });
  assert.ok(sig?.signatures[0].documentation.includes('Not documented for the target platforms'));
  const fine = getSqlSignatureHelp('SELECT L2DISTANCE(', 18, { targetPlatforms: ['cloud'] });
  assert.ok(fine && !fine.signatures[0].documentation.includes('Not documented'));
});
