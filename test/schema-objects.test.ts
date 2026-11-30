/**
 * Reference catalogs: `_SYS_STATISTICS` system views, PAL / APL / BFL procedures (completion, hover,
 * signature help), and the XS JavaScript Reference cross-check (`xsa` notes, `HANA-MIG-020`).
 * Spec: docs/specs/diagnostics/sql-intellisense.md §2.6, §7; docs/specs/SPEC_RULES.md §C.3, §C.4.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { getSqlCompletions, getSqlHover, getSqlSignatureHelp } from '../src/sql/intellisense-core';
import { AFL_PROCEDURES, SYSTEM_VIEWS } from '../src/sql/schema-objects';
import { getXsjsCompletions, getXsjsHover } from '../src/xsjs/intellisense-core';
import { XSJS_CATALOG } from '../src/xsjs/xsjs-catalog';
import type { PlatformId } from '../src/analyzer/types';

type Outputs = Record<string, string>;
const script = <T>(rel: string): T => require(path.join(REPO_ROOT, 'scripts', rel)) as T;
const readCatalog = <T>(name: string): T =>
  JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/specs/catalogs', name), 'utf8')) as T;

const at = (code: string): [string, number] => [code.replace('|', ''), code.indexOf('|')];
const complete = (code: string, target: PlatformId | 'auto' = 'auto') =>
  getSqlCompletions(...at(code), { targetPlatforms: target === 'auto' ? undefined : [target] });
const labels = (code: string, target: PlatformId | 'auto' = 'auto'): string[] =>
  complete(code, target).map((c) => c.label);
const hover = (code: string, target: PlatformId | 'auto' = 'auto'): string | null =>
  getSqlHover(...at(code), { targetPlatforms: target === 'auto' ? undefined : [target] })?.markdown ?? null;
const signature = (code: string) => getSqlSignatureHelp(...at(code));

// ---------------------------------------------------------------------------
// catalogs
// ---------------------------------------------------------------------------

test('catalogs: src/sql/schema-objects.ts is in sync (npm run build:reference-catalogs is clean)', () => {
  const outputs = script<{ buildReferenceCatalogOutputs(): Outputs }>('build-reference-catalogs.js').buildReferenceCatalogOutputs();
  const stale = Object.entries(outputs)
    .filter(([rel, content]) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').replace(/\r\n/g, '\n') !== content)
    .map(([rel]) => rel);
  assert.deepEqual(stale, []);
});

test('catalogs: _SYS_STATISTICS views per edition, facts only', () => {
  assert.equal(SYSTEM_VIEWS.length, 93);
  assert.equal(SYSTEM_VIEWS.filter((v) => v.platforms.includes('XSC')).length, 91);
  assert.equal(SYSTEM_VIEWS.filter((v) => v.platforms.includes('CLOUD')).length, 71);
  const unloads = SYSTEM_VIEWS.find((v) => v.name === 'HOST_CS_UNLOADS');
  assert.ok(unloads?.columns?.some((c) => c.name === 'TABLE_NAME'));
  assert.ok(unloads?.cloudColumns?.some((c) => c.name === 'SITE_ID'), 'the Cloud reference adds SITE_ID');
  assert.ok(!unloads?.columns?.some((c) => c.name === 'SITE_ID'));
  // Editions spell one view differently; both are cataloged as printed.
  assert.deepEqual(SYSTEM_VIEWS.find((v) => v.name === 'HOST_PERSISTENT_MEMORY_VOLUME_STATISTICS')?.platforms, ['XSC', 'XSA', 'HDI']);
  assert.deepEqual(SYSTEM_VIEWS.find((v) => v.name === 'HOST_PERSISTENT_MEMORY_VOLUMES_STATISTICS')?.platforms, ['CLOUD']);
  const savepoints = SYSTEM_VIEWS.find((v) => v.name === 'HOST_SAVEPOINTS')!;
  assert.equal(savepoints.columns!.filter((c) => c.name === 'STATE').length, 1, 'a column printed twice is kept once');
  const raw = readCatalog<{ objects: Array<{ columns?: Array<Record<string, unknown>> } & Record<string, unknown>> }>('system-views.json');
  for (const o of raw.objects) {
    assert.ok(!('description' in o));
    for (const c of o.columns ?? []) assert.ok(!('description' in c));
  }
});

test('catalogs: PAL, APL and BFL procedures with ordered parameters', () => {
  const by = (lib: string) => AFL_PROCEDURES.filter((p) => p.library === lib);
  assert.equal(by('PAL').length, 279);
  assert.equal(by('APL').length, 102);
  assert.equal(by('BFL').length, 49);
  const kmeans = AFL_PROCEDURES.find((p) => p.name === 'PAL_KMEANS')!;
  assert.deepEqual(kmeans.signatures![0].map((a) => `${a.direction} ${a.name}`), [
    'IN DATA', 'IN PARAMETER', 'OUT RESULT', 'OUT CENTERS', 'OUT MODEL', 'OUT STATISTICS', 'OUT PLACEHOLDER',
  ]);
  // Headings written `_AFL_SYS.PAL_HGBT` (sic) are read too.
  assert.ok(AFL_PROCEDURES.find((p) => p.name === 'PAL_HGBT')?.signatures);
  // APL: DATASET in and DATASET out keep their own direction; the PROCEDURE technique's names are scalars.
  const apply = AFL_PROCEDURES.find((p) => p.schema === '_SYS_AFL' && p.name === 'APL_APPLY_MODEL')!;
  assert.deepEqual(apply.signatures![0].filter((a) => a.name === 'DATASET').map((a) => a.direction), ['IN', 'OUT']);
  const proc = AFL_PROCEDURES.find((p) => p.schema === 'SAP_PA_APL' && p.name === 'sap.pa.apl.base::APPLY_MODEL')!;
  assert.equal(proc.signatures![0].find((a) => a.name === 'INPUT_DATASET_NAME')?.kind, 'scalar');
  // BFL: table order of the Signature section, scalar flags included.
  const cumulate = AFL_PROCEDURES.find((p) => p.name === 'AFLBFL_CUMULATE_DECUMULATE_PROC')!;
  assert.deepEqual(cumulate.signatures![0].map((a) => `${a.direction} ${a.kind}`), ['IN table', 'OUT table', 'IN scalar']);
  assert.deepEqual(cumulate.platforms, ['XSC', 'XSA', 'HDI']);
  assert.deepEqual(kmeans.platforms, ['XSC', 'XSA', 'HDI', 'CLOUD']);
});

test('catalogs: the build rejects invalid entries', () => {
  const { validateSystemViews, validateAflProcedures } = script<{
    validateSystemViews(c: unknown): void;
    validateAflProcedures(c: unknown): void;
  }>('build-reference-catalogs.js');
  const view = { schema: '_SYS_STATISTICS', name: 'V', kind: 'view', platforms: ['CLOUD'], columns: [{ name: 'C', type: 'BIGINT' }], source: 's' };
  assert.doesNotThrow(() => validateSystemViews({ objects: [view] }));
  assert.throws(() => validateSystemViews({ objects: [view, view] }), /listed twice/);
  assert.throws(() => validateSystemViews({ objects: [{ ...view, columns: [] }] }), /needs columns/);
  assert.throws(() => validateSystemViews({ objects: [{ ...view, kind: 'synonym' }] }), /unknown kind/);
  assert.throws(() => validateSystemViews({ objects: [{ ...view, description: 'x' }] }), /unknown field/);
  const proc = { library: 'PAL', schema: '_SYS_AFL', name: 'PAL_X', platforms: ['CLOUD'], signatures: [[{ name: 'DATA', direction: 'IN', kind: 'table' }]], source: 's' };
  assert.doesNotThrow(() => validateAflProcedures({ procedures: [proc] }));
  assert.throws(() => validateAflProcedures({ procedures: [{ ...proc, library: 'R' }] }), /unknown library/);
  assert.throws(() => validateAflProcedures({ procedures: [{ ...proc, signatures: [[{ name: 'Data Table', direction: 'IN', kind: 'table' }]] }] }), /bad parameter/);
  assert.throws(() => validateAflProcedures({ procedures: [{ ...proc, signatures: [[{ name: 'D', direction: 'IN', kind: 'cursor' }]] }] }), /bad parameter/);
});

// ---------------------------------------------------------------------------
// completion
// ---------------------------------------------------------------------------

test('completion: objects after a cataloged schema, quoted or not', () => {
  assert.deepEqual(labels('SELECT * FROM _SYS_STATISTICS.HOST_CS_|'), ['HOST_CS_INDEXES', 'HOST_CS_LOB_SPACE_RECLAIMS', 'HOST_CS_UNLOADS']);
  assert.ok(labels('SELECT * FROM "_SYS_STATISTICS".host_sql|').includes('HOST_SQL_PLAN_CACHE'));
  assert.ok(labels('CALL _SYS_AFL.PAL_KME|').includes('PAL_KMEANS'));
  assert.ok(labels('CALL _SYS_AFL.AFLBFL_PAY|').includes('AFLBFL_PAYMENT_PROC'));
  assert.ok(labels('CALL "_SYS_AFL"."APL_APPLY_|').includes('APL_APPLY_MODEL__OVERLOAD_4_3'));
  const inQuotes = complete('CALL "SAP_PA_APL"."sap.pa.apl.base::APPLY_|');
  assert.ok(inQuotes.some((c) => c.insertText === 'sap.pa.apl.base::APPLY_MODEL'));
  const bare = complete('CALL SAP_PA_APL.|');
  assert.ok(bare.some((c) => c.insertText === '"sap.pa.apl.base::APPLY_MODEL"'), 'a name that needs quotes is inserted quoted');
  const item = complete('SELECT * FROM _SYS_STATISTICS.HOST_CS_UNLO|')[0];
  assert.equal(item.replaceEnd! - item.replaceStart!, 'HOST_CS_UNLO'.length);
});

test('completion: platform filter, case of quoted names, and unrelated qualifiers', () => {
  assert.deepEqual(labels('SELECT * FROM _SYS_STATISTICS.TEL_|', 'cloud'), [], 'the TEL_ views are Platform only');
  assert.ok(labels('SELECT * FROM _SYS_STATISTICS.TEL_|', 'hdi').includes('TEL_LICENSE'));
  assert.deepEqual(labels('CALL _SYS_AFL.AFLBFL_|', 'cloud'), [], 'BFL is Platform only');
  assert.deepEqual(labels('CALL "SAP_PA_APL"."SAP.PA|'), [], 'a quoted name is case-sensitive');
  assert.deepEqual(labels('SELECT * FROM my_schema.|'), []);
  assert.deepEqual(labels('SELECT t.| FROM _SYS_STATISTICS.HOST_CS_UNLOADS t'), []);
  assert.deepEqual(labels("SELECT '_SYS_AFL.PAL_|' FROM DUMMY"), []);
  assert.deepEqual(labels('-- CALL _SYS_AFL.PAL_|'), []);
  assert.deepEqual(labels('SELECT "my col|" FROM t'), [], 'other quoted identifiers stay suppressed');
});

// ---------------------------------------------------------------------------
// hover
// ---------------------------------------------------------------------------

test('hover: view card with columns, units and edition differences', () => {
  const card = hover('SELECT * FROM _SYS_STATISTICS.HOST_CS_UNLO|ADS;')!;
  assert.match(card, /^```sql\n_SYS_STATISTICS\.HOST_CS_UNLOADS \(\n {2}SNAPSHOT_ID TIMESTAMP,/);
  assert.match(card, /_Embedded statistics service view_ · `\[XSC\]` `\[XSA\]` `\[HDI\]` `\[CLOUD\]`/);
  assert.match(card, /\*\*SAP HANA Cloud:\*\* adds `SITE_ID`\./);
  const cloud = hover('SELECT * FROM _SYS_STATISTICS.HOST_CS_UNLO|ADS;', 'cloud')!;
  assert.match(cloud, /SITE_ID/);
  assert.match(cloud, /\*\*SAP HANA Platform:\*\* has no `SITE_ID`\./);
  assert.match(hover('SELECT * FROM _SYS_STATISTICS.HOST_SAVE|POINTS;')!, /DURATION BIGINT, {2}-- Microsecond/);
  assert.match(hover('CALL _SYS_STATISTICS.SHARED_ALTER_DEFAULT_LOAD|ABLE;')!, /CALL _SYS_STATISTICS\.SHARED_ALTER_DEFAULT_LOADABLE;/);
});

test('hover: procedure cards, quoted names, and nothing outside the name', () => {
  assert.match(hover('CALL _SYS_AFL.PAL_KM|EANS(a, b);')!, /CALL _SYS_AFL\.PAL_KMEANS\(IN DATA, IN PARAMETER, OUT RESULT/);
  const apl = hover('CALL "SAP_PA_APL"."sap.pa.apl.base::APPLY|_MODEL"(a);')!;
  assert.match(apl, /CALL SAP_PA_APL\."sap\.pa\.apl\.base::APPLY_MODEL"\(IN FUNC_HEADER/);
  assert.match(apl, /_Automated Predictive Library \(APL\) procedure_/);
  assert.match(hover('CALL _SYS_AFL.PAL_MASSIVE_KM|EANS(a);')!, /prints no parameter table/);
  assert.equal(hover('CALL _SYS_AFL.PAL_NO_SUCH|_PROC(a);'), null);
  assert.equal(hover('SELECT * FROM other.HOST_CS_UNLO|ADS;'), null);
  assert.equal(hover("SELECT '_SYS_AFL.PAL_KM|EANS' FROM DUMMY"), null);
});

// ---------------------------------------------------------------------------
// signature help
// ---------------------------------------------------------------------------

test('signature help: AFL procedure parameters by comma position', () => {
  const k = signature('CALL _SYS_AFL.PAL_KMEANS(:data, :params, |')!;
  assert.equal(k.signatures.length, 1);
  assert.equal(k.activeParameter, 2);
  assert.equal(k.signatures[0].parameters[2].label, 'OUT RESULT');
  assert.equal(k.signatures[0].parameters[2].documentation, 'Output table');
  const apl = signature('CALL "SAP_PA_APL"."sap.pa.apl.base::APPLY_MODEL"(h, m, c, |')!;
  assert.equal(apl.signatures[0].parameters[3].label, 'IN INPUT_DATASET_SCHEMA');
  assert.equal(apl.signatures[0].parameters[3].documentation, 'Input value');
  assert.equal(signature('CALL _SYS_AFL.PAL_MASSIVE_KMEANS(|'), null, 'no parameter table, no signature');
  assert.equal(signature('CALL my_schema.PAL_KMEANS(|'), null);
  assert.ok(signature('SELECT ROUND(|'), 'built-in functions keep their signature help');
});

// ---------------------------------------------------------------------------
// XS JavaScript Reference cross-check
// ---------------------------------------------------------------------------

test('xsa notes: catalog tags from the @sap/xsjs differences', () => {
  const session = XSJS_CATALOG['$.Session'];
  const tag = (name: string) => [...session.members, ...session.methods].find((m) => m.name === name)?.xsa?.support;
  assert.equal(tag('getTimeout'), 'none');
  assert.equal(tag('hasSystemPrivilege'), 'none');
  assert.equal(tag('hasAppPrivilege'), 'partial');
  assert.equal(tag('getUsername'), undefined, 'supported APIs carry no tag');
  const dts = fs.readFileSync(path.join(REPO_ROOT, 'resources/xsjs.d.ts'), 'utf8');
  assert.match(dts, /\[XSA\] Not supported in XS Advanced \(@sap\/xsjs\)\./);
});

test('xsa notes: hover and completion show the XS Advanced line', () => {
  const h = (code: string) => getXsjsHover(...at(code))?.markdown ?? '';
  assert.match(h('var t = $.session.getTi|meout();'), /\*\*`\[XSA\]`\*\* Not supported in XS Advanced \(`@sap\/xsjs`\)\./);
  assert.match(h('$.session.hasAppPri|vilege("a::b");'), /Differs in XS Advanced \(`@sap\/xsjs`\): Checks an XSUAA scope/);
  assert.match(h('var z = new $.util.Zi|p();'), /No password-protected archives/);
  assert.doesNotMatch(h('var u = $.session.getUser|name();'), /\[XSA\]/);
  const code = 'var p = new $.util.SAXParser();\np.';
  const items = getXsjsCompletions(code, code.length);
  assert.match(items.find((c) => c.label === 'currentLineNumber')?.documentation ?? '', /Not supported in XS Advanced/);
  // The property card puts `readonly` before the name.
  assert.match(h('$.response.status = $.net.http.O|K;'), /\(property\) readonly \$\.net\.http\.OK: number/);
});

test('HANA-MIG-020: unsupported $.session members from the catalog, scope message for app privileges', () => {
  const code = `var s = $.repo.createActiveSession();
if ($.session.hasSystemPrivilege("X") && $.session.hasAppPrivilege("app::read")) {
  var who = $.session.getUsername();
  var left = $.session.getTimeout();
  var lang = $.session.language;
}`;
  const mig = analyzeDocument({ text: code, languageId: 'xsjs' }).filter((d) => d.ruleId === 'HANA-MIG-020');
  assert.deepEqual(mig.map((d) => code.slice(d.start, d.end)), [
    '$.repo',
    '$.session.hasSystemPrivilege',
    '$.session.hasAppPrivilege',
    '$.session.getTimeout',
  ]);
  assert.match(mig[0].message, /is not supported in XS Advanced \(@sap\/xsjs\)\. Remove it before migrating\./);
  assert.match(mig[2].message, /checks an XSUAA scope in XS Advanced/);
  assert.deepEqual(
    analyzeDocument({ text: code, languageId: 'xsjs', options: { migration: false } }).filter((d) => d.ruleId === 'HANA-MIG-020'),
    []
  );
});
