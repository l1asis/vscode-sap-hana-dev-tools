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
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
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
  const stats = SYSTEM_VIEWS.filter((v) => v.schema === '_SYS_STATISTICS');
  assert.equal(stats.length, 93);
  assert.equal(stats.filter((v) => v.platforms.includes('XSC')).length, 91);
  assert.equal(stats.filter((v) => v.platforms.includes('CLOUD')).length, 71);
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

const sysView = (name: string) => SYSTEM_VIEWS.find((v) => v.schema === 'SYS' && v.name === name);

test('catalogs: SYS system and monitoring views per edition (sql-intellisense.md §7.2)', () => {
  const sys = SYSTEM_VIEWS.filter((v) => v.schema === 'SYS');
  const views = sys.filter((v) => v.kind === 'view');
  assert.equal(sys.length, 632);
  assert.equal(views.length, 631);
  assert.equal(views.filter((v) => v.name.startsWith('M_')).length, 408);
  assert.equal(views.filter((v) => v.platforms.includes('XSC')).length, 583);
  assert.equal(views.filter((v) => v.platforms.includes('CLOUD')).length, 542);
  assert.equal(views.filter((v) => v.cloudColumns).length, 185);
  assert.deepEqual(sysView('M_TABLES')?.columns?.find((c) => c.name === 'RECORD_COUNT'), { name: 'RECORD_COUNT', type: 'BIGINT' });
  assert.deepEqual(sysView('CDS_ENTITIES')?.platforms, ['XSC', 'XSA', 'HDI'], 'Platform only');
  assert.deepEqual(sysView('ANALYTIC_MODELS')?.platforms, ['CLOUD'], 'Cloud only');
  // Line-break artefacts of the HTML are undone: `ABSTRACT_ SQL_PLAN`, `URL TYPE`.
  assert.ok(sysView('LDAP_PROVIDER_URLS')?.columns?.some((c) => c.name === 'URL_TYPE'));
  // A column the guide prints without a type keeps none.
  assert.deepEqual(sysView('M_KERNEL_PROFILER')?.columns?.find((c) => c.name === 'STATUS'), { name: 'STATUS' });
  // Views of the additional contexts and views for internal use only are not cataloged.
  assert.equal(sysView('CONVERT_INTERNAL_TYPE_INTO_NAME')?.platforms.includes('XSC'), false);
  assert.equal(sysView('REMOTE_PUBLICATIONS'), undefined);
});

test('catalogs: SYS _RESET views, deprecated views and DUMMY', () => {
  const base = sysView('M_BUFFER_CACHE_POOL_STATISTICS')!;
  const reset = sysView('M_BUFFER_CACHE_POOL_STATISTICS_RESET')!;
  assert.deepEqual(reset.columns, [...base.columns!, { name: 'RESET_TIME', type: 'TIMESTAMP' }]);
  // One topic writes its base view `M__ASYNCHRONOUS_TABLE_REPLICAS`.
  assert.deepEqual(sysView('M_ASYNCHRONOUS_TABLE_REPLICAS_RESET')?.columns?.at(-1), { name: 'RESET_TIME', type: 'TIMESTAMP' });
  const columns = sysView('COLUMNS')!;
  assert.equal(columns.deprecated, true);
  assert.equal(columns.columns, undefined, 'the topic only names the replacements');
  assert.equal(sysView('M_VOLUME_IO_STATISTICS')?.deprecated, true);
  assert.equal(sysView('TABLES')?.deprecated, undefined);
  const dummy = sysView('DUMMY')!;
  assert.equal(dummy.kind, 'table');
  assert.deepEqual(dummy.platforms, ['XSC', 'XSA', 'HDI', 'CLOUD']);
  assert.deepEqual(dummy.columns, [{ name: 'DUMMY' }], 'no guide prints its data type');
  assert.match(dummy.note ?? '', /One row/);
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
  assert.throws(() => validateSystemViews({ objects: [{ ...view, schema: 'SYS_DATABASES' }] }), /unknown schema/);
  const sys = { ...view, schema: 'SYS' };
  assert.doesNotThrow(() => validateSystemViews({ objects: [{ ...sys, columns: [{ name: 'C' }] }] }), 'a column without a type');
  assert.throws(() => validateSystemViews({ objects: [{ ...sys, columns: [{ name: 'C', type: 'nvarchar' }] }] }), /bad column/);
  assert.doesNotThrow(() => validateSystemViews({ objects: [{ ...sys, columns: undefined, deprecated: true }] }));
  assert.throws(() => validateSystemViews({ objects: [{ ...sys, columns: undefined }] }), /needs columns/);
  assert.throws(() => validateSystemViews({ objects: [{ ...sys, deprecated: false }] }), /deprecated is true or absent/);
  assert.doesNotThrow(() => validateSystemViews({ objects: [{ ...sys, note: 'One row.' }] }));
  assert.throws(() => validateSystemViews({ objects: [{ ...sys, note: ' ' }] }), /note must be a non-empty string/);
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

/** An index with one `.hdbtable` named `name` (workspace-index.md §2). */
function indexWith(name: string): SchemaIndex {
  const index = new SchemaIndex();
  const file = `mem://ws/db/${name}.hdbtable`;
  const text = `COLUMN TABLE ${name} (ID INTEGER)`;
  index.set(file, extractSchemaContent({ text, languageId: 'hdbtable', file, root: 'mem://ws', path: `db/${name}.hdbtable` }));
  return index;
}

test('completion: SYS objects after SYS. and PUBLIC., merged with the built-in libraries and functions', () => {
  const sys = labels('SELECT * FROM SYS.|');
  assert.ok(sys.includes('M_TABLES') && sys.includes('DUMMY') && sys.includes('TABLE_COLUMNS'));
  assert.ok(sys.includes('SQLSCRIPT_STRING'), 'the built-in libraries stay');
  const sqlscript = labels('SELECT * FROM SYS.SQLSCRIPT_|');
  assert.ok(sqlscript.includes('SQLSCRIPT_ANALYZER_RULES') && sqlscript.includes('SQLSCRIPT_LOGGING'));
  assert.deepEqual(labels('SELECT * FROM sys.m_tables|'), ['M_TABLES']);
  assert.deepEqual(labels('SELECT * FROM "SYS".M_TABLES|'), ['M_TABLES'], 'a quoted schema offers the objects alone');
  assert.deepEqual(labels('SELECT * FROM PUBLIC.DU|'), ['DUMMY']);
  assert.match(complete('SELECT * FROM PUBLIC.DU|')[0].documentation, /Public synonym of `SYS\.DUMMY`\.$/);
  assert.ok(!labels('SELECT * FROM SYS.CDS_|', 'cloud').includes('CDS_ENTITIES'), 'Platform only');
  assert.ok(labels('SELECT * FROM SYS.CDS_|', 'hdi').includes('CDS_ENTITIES'));
  assert.equal(complete('SELECT * FROM SYS.COLUMNS|').find((c) => c.label === 'COLUMNS')?.deprecated, 'Deprecated system view.');
});

test('completion: bare SYS names after FROM, JOIN and a FROM list comma, from two characters', () => {
  const mt = complete('SELECT * FROM M_TAB|');
  assert.ok(mt.some((c) => c.label === 'M_TABLES' && c.sortPrefix === '0~'), 'after the workspace objects, before the keywords');
  assert.ok(labels('SELECT * FROM t JOIN M_TAB|').includes('M_TABLES'));
  assert.ok(labels('SELECT * FROM t, DU|').includes('DUMMY'));
  assert.ok(labels('select 1 from du|').includes('DUMMY'));
  assert.ok(!labels('SELECT * FROM M|').includes('M_TABLES'), 'one character is not enough');
  assert.ok(!labels('SELECT * FROM |').includes('M_TABLES'));
  assert.ok(!labels('SELECT M_TAB| FROM t').includes('M_TABLES'), 'a select list is no relation');
  assert.ok(!labels('INSERT INTO M_TAB|').includes('M_TABLES'), 'writing positions offer no system view');
  assert.ok(!labels('CREATE TABLE M_TAB|').includes('M_TABLES'));
  assert.ok(!labels('SELECT * FROM ANALYTIC_MOD|', 'xsc').includes('ANALYTIC_MODELS'), 'Cloud only');
  assert.ok(!labels('-- SELECT * FROM M_TAB|').includes('M_TABLES'));
  const qualified = getSqlCompletions(...at('SELECT * FROM M_TAB|'), { systemObjects: 'qualified' }).map((c) => c.label);
  assert.ok(!qualified.includes('M_TABLES'));
  const viaSys = getSqlCompletions(...at('SELECT * FROM SYS.M_TAB|'), { systemObjects: 'qualified' }).map((c) => c.label);
  assert.ok(viaSys.includes('M_TABLES'), '`qualified` keeps SYS.');
  // A workspace table named like a system view hides it.
  const ws = getSqlCompletions(...at('SELECT * FROM USER|'), { schemaIndex: indexWith('USERS') });
  assert.equal(ws.filter((c) => c.label.toUpperCase() === 'USERS').length, 1);
  assert.equal(ws.find((c) => c.label.toUpperCase() === 'USERS')?.sortPrefix, '0');
});

// ---------------------------------------------------------------------------
// hover
// ---------------------------------------------------------------------------

test('hover: SYS views with SYS., "SYS"., PUBLIC. and bare names', () => {
  const card = hover('SELECT * FROM SYS.M_TAB|LES;')!;
  assert.match(card, /^```sql\nSYS\.M_TABLES \(\n {2}SCHEMA_NAME NVARCHAR\(256\),/);
  assert.match(card, /_Monitoring view_ · `\[XSC\]` `\[XSA\]` `\[HDI\]` `\[CLOUD\]`/);
  assert.doesNotMatch(card, /Public synonym/);
  assert.match(hover('SELECT * FROM "SYS"."TABLE_COL|UMNS";')!, /_System view_/);
  assert.match(hover('SELECT * FROM PUBLIC.M_TAB|LES;')!, /Public synonym of `SYS\.M_TABLES`\.$/);
  const bare = hover('SELECT * FROM m_tab|les t;')!;
  assert.match(bare, /^```sql\nSYS\.M_TABLES \(/);
  assert.match(bare, /Public synonym of `SYS\.M_TABLES`; an object of this name in the current schema comes first\.$/);
  assert.match(hover('SELECT * FROM a JOIN "M_TAB|LES" b ON 1 = 1;')!, /SYS\.M_TABLES/);
  assert.match(hover('SELECT * FROM a, M_TAB|LES;')!, /SYS\.M_TABLES/);
  assert.match(hover('SELECT * FROM RESULT_CA|CHE;')!, /SYS\.RESULT_CACHE/, 'a hint word in FROM names the view');
});

test('hover: the DUMMY card, deprecated views and the Cloud column types', () => {
  const dummy = hover('SELECT 1 AS one FROM DU|MMY;')!;
  assert.match(dummy, /^```sql\nSYS\.DUMMY \(\n {2}DUMMY\n\)\n```/);
  assert.match(dummy, /_System table_ · `\[XSC\]` `\[XSA\]` `\[HDI\]` `\[CLOUD\]`/);
  assert.match(dummy, /One row whose column `DUMMY` holds `'X'`/);
  assert.match(dummy, /`SYS\.DUMMY` and `PUBLIC\.DUMMY` need a synonym/);
  assert.match(dummy, /Public synonym of `SYS\.DUMMY`; an object of this name/);
  assert.match(hover('SELECT * FROM SYS.COLU|MNS;')!, /^```sql\nSYS\.COLUMNS\n```[\s\S]*\*\*Deprecated\.\*\* The guide lists no columns\./);
  assert.match(hover('SELECT * FROM SYS.M_VOLUME_IO_STATIS|TICS;')!, /\*\*Deprecated\.\*\*$/m);
  assert.match(hover('SELECT * FROM M_KERNEL_PROF|ILER;')!, /\n {2}STATUS\n\)/, 'a column without a type');
  // VARCHAR is NVARCHAR in SAP HANA Cloud: a view without a Cloud list shows it so for `cloud` alone.
  assert.match(hover('SELECT * FROM M_TAB|LES;')!, /IS_COLUMN_TABLE VARCHAR\(5\)/);
  assert.match(hover('SELECT * FROM M_TAB|LES;', 'cloud')!, /IS_COLUMN_TABLE NVARCHAR\(5\)/);
  const adapters = hover('SELECT * FROM SYS.ADAPT|ERS;')!;
  assert.match(adapters, /\*\*SAP HANA Cloud:\*\* adds `OWNER_NAME`, `HAS_OBJECT_PRIVILEGE`\./);
  assert.match(hover('SELECT * FROM SYS.CDS_ENTIT|IES;', 'cloud')!, /Not documented for the target platforms/);
});

test('hover: no SYS card for bare names outside a read position', () => {
  assert.equal(hover('SELECT tab|les FROM t;'), null, 'a column');
  assert.equal(hover('SELECT t.m_tab|les FROM t;'), null, 'a qualified column');
  assert.equal(hover('SELECT * FROM s.m_tab|les;'), null, 'another schema');
  assert.equal(hover('SELECT * FROM m_tab|les.x;'), null, 'a qualifier');
  assert.equal(hover('CREATE COLUMN TABLE us|ers (a INT);'), null, 'a defined name');
  assert.equal(hover('INSERT INTO us|ers VALUES (1);'), null, 'a written table');
  assert.equal(hover('SELECT * FROM m_tab|les(1);'), null, 'a table function');
  assert.equal(hover('WITH tables AS (SELECT 1 AS a FROM DUMMY) SELECT * FROM tab|les;'), null, 'a common table expression');
  assert.equal(hover('WITH x (a) AS (SELECT 1 FROM DUMMY), users AS (SELECT 2 FROM DUMMY) SELECT * FROM x JOIN us|ers ON 1 = 1;'), null);
  assert.equal(hover("SELECT 'FROM m_tab|les' FROM t;"), null, 'a string');
  assert.equal(hover('-- SELECT * FROM m_tab|les'), null, 'a comment');
  assert.equal(hover('SELECT * FROM no_such_vi|ew;'), null);
  // `qualified` turns bare names off and keeps SYS. and PUBLIC.
  const opts = { systemObjects: 'qualified' as const };
  assert.equal(getSqlHover(...at('SELECT * FROM DU|MMY;'), opts), null);
  assert.ok(getSqlHover(...at('SELECT * FROM SYS.DU|MMY;'), opts));
  assert.ok(getSqlHover(...at('SELECT * FROM PUBLIC.DU|MMY;'), opts));
  // A workspace object of the same name comes first.
  const ws = getSqlHover(...at('SELECT * FROM US|ERS;'), { schemaIndex: indexWith('USERS') })!.markdown;
  assert.doesNotMatch(ws, /SYS\.USERS/);
  assert.match(ws, /ID INTEGER/);
});

test('hover: SYS.<name>( is a call, not a view', () => {
  assert.equal(hover('SELECT * FROM SYS.M_TAB|LES(1);'), null);
  assert.match(hover('SELECT * FROM SYS.VALIDATE_USERGROUP_CONNECT_RESTRI|CTION(a);') ?? '', /VALIDATE_USERGROUP_CONNECT_RESTRICTION/);
});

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
