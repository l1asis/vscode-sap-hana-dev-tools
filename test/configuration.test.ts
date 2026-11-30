/**
 * Configuration parameter catalog: catalog, `ALTER SYSTEM ALTER CONFIGURATION` IntelliSense and
 * `HANA-LINT-201`..`206`. Spec: docs/specs/diagnostics/configuration-rules.md, docs/specs/SPEC_RULES.md §C.2.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, type AnalyzerDiagnostic, type PlatformId } from '../src/analyzer/types';
import { CONFIG_PARAMETERS } from '../src/sql/config-parameters';
import {
  findParameters,
  parseConfigurationStatements,
  parseRestriction,
  satisfiesRestriction,
  valueProblem,
} from '../src/sql/configuration';
import { getSqlCompletions, getSqlHover } from '../src/sql/intellisense-core';

type Outputs = Record<string, string>;
const script = <T>(rel: string): T => require(path.join(REPO_ROOT, 'scripts', rel)) as T;
const catalogJson = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, 'docs/specs/catalogs/configuration-parameters.json'), 'utf8')
) as { parameters: Array<Record<string, unknown>> };

/** One platform, or every platform for `auto`. */
const setOf = (target: PlatformId | 'auto'): PlatformId[] | undefined => (target === 'auto' ? undefined : [target]);

const HEAD = "ALTER SYSTEM ALTER CONFIGURATION ('global.ini', 'SYSTEM')";

/** Completion labels at the `|` marker. */
const complete = (code: string, target: PlatformId | 'auto' = 'auto'): string[] => {
  const at = code.indexOf('|');
  return getSqlCompletions(code.replace('|', ''), at, { targetPlatforms: setOf(target) }).map((c) => c.label);
};
const completeItems = (code: string, target: PlatformId | 'auto' = 'auto') => {
  const at = code.indexOf('|');
  return getSqlCompletions(code.replace('|', ''), at, { targetPlatforms: setOf(target) });
};
const hover = (code: string, target: PlatformId | 'auto' = 'auto'): string | null => {
  const at = code.indexOf('|');
  return getSqlHover(code.replace('|', ''), at, { targetPlatforms: setOf(target) })?.markdown ?? null;
};
const lint = (code: string, target: PlatformId | 'auto' = 'auto', languageId = 'hanasql'): AnalyzerDiagnostic[] =>
  analyzeDocument({ text: code, languageId, options: { targetPlatforms: setOf(target) } }).filter((d) =>
    /^HANA-LINT-2\d\d$/.test(d.ruleId)
  );
const ids = (ds: readonly AnalyzerDiagnostic[]): string[] => ds.map((d) => d.ruleId);

// ---------------------------------------------------------------------------
// catalog
// ---------------------------------------------------------------------------

test('catalog: src/sql/config-parameters.ts is in sync (npm run build:reference-catalogs is clean)', () => {
  const outputs = script<{ buildReferenceCatalogOutputs(): Outputs }>('build-reference-catalogs.js').buildReferenceCatalogOutputs();
  const stale = Object.entries(outputs)
    .filter(([rel, content]) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').replace(/\r\n/g, '\n') !== content)
    .map(([rel]) => rel);
  assert.deepEqual(stale, [], 'stale generated files: run `npm run build:reference-catalogs`');
});

test('catalog: both references, tagged per platform, with Cloud differences', () => {
  assert.equal(CONFIG_PARAMETERS.length, 1243);
  assert.equal(CONFIG_PARAMETERS.filter((p) => p.platforms.includes('XSC')).length, 1201);
  assert.equal(CONFIG_PARAMETERS.filter((p) => p.platforms.includes('CLOUD')).length, 227);
  for (const p of CONFIG_PARAMETERS) {
    const onPrem = p.platforms.filter((x) => x !== 'CLOUD');
    assert.ok(onPrem.length === 0 || onPrem.join() === 'XSC,XSA,HDI', `${p.section}/${p.key}: ${p.platforms.join()}`);
  }
  const plan = findParameters('global.ini', 'abstract_sql_plan', 'max_entry_count_per_query');
  assert.equal(plan.length, 1);
  assert.equal(plan[0].restrictions, '[[-1,-))');
  assert.equal(plan[0].cloud?.restrictions, '[[1,1000]]');
});

test('catalog: facts only, no SAP description text', () => {
  for (const p of catalogJson.parameters) {
    assert.ok(!('description' in p), `${String(p.section)}/${String(p.key)} has a description`);
  }
  // Cloud prints custom restriction messages in LAYER_RESTRICTIONS: they are not layers.
  for (const p of CONFIG_PARAMETERS) {
    for (const l of [...(p.layers ?? []), ...(p.cloud?.layers ?? [])]) assert.match(l, /^(SYSTEM|HOST|DATABASE)$/);
  }
});

test('catalog: the build rejects invalid entries', () => {
  const { validateConfigParameters } = script<{ validateConfigParameters(c: unknown): void }>('build-reference-catalogs.js');
  const ok = { files: ['global.ini'], section: 's', key: 'k', platforms: ['CLOUD'], type: 'BOOLEAN', restart: false, systemManaged: false };
  assert.doesNotThrow(() => validateConfigParameters({ parameters: [ok] }));
  assert.throws(() => validateConfigParameters({ parameters: [ok, ok] }), /listed twice/);
  assert.throws(() => validateConfigParameters({ parameters: [{ ...ok, platforms: ['HANA'] }] }), /platforms/);
  assert.throws(() => validateConfigParameters({ parameters: [{ ...ok, layers: ['TENANT'] }] }), /layer/);
  assert.throws(() => validateConfigParameters({ parameters: [{ ...ok, key: 'k_*' }] }), /template/);
  assert.throws(() => validateConfigParameters({ parameters: [{ ...ok, description: 'x' }] }), /unknown field/);
});

test('catalog: templates match by pattern, <service>.ini by service file', () => {
  assert.ok(findParameters('indexserver.ini', 'traceprofile_mine', 'enabled').some((p) => p.template));
  assert.ok(findParameters('nameserver.ini', 'trace', 'anycomponent').length > 0);
  assert.ok(findParameters('indexserver.ini', 'sql', 'plan_cache_size').length > 0);
  assert.equal(findParameters('global.ini', 'sql', 'plan_cache_size').length, 0, '<service>.ini never matches global.ini');
  assert.ok(findParameters('GLOBAL.INI', 'ABSTRACT_SQL_PLAN', 'Max_Size').length > 0, 'names are case-insensitive');
});

// ---------------------------------------------------------------------------
// restriction notation
// ---------------------------------------------------------------------------

test('restrictions: lists, inclusive and exclusive ranges, open bounds, doubled brackets', () => {
  const r = (s: string) => parseRestriction(s)!;
  assert.equal(satisfiesRestriction('128', r('[[0,128]]')), true);
  assert.equal(satisfiesRestriction('129', r('[[0,128]]')), false);
  assert.equal(satisfiesRestriction('0', r('((0,2147483647]]')), false);
  assert.equal(satisfiesRestriction('86399', r('[-1,86400)')), true);
  assert.equal(satisfiesRestriction('86400', r('[-1,86400)')), false);
  assert.equal(satisfiesRestriction('99999', r('[[1,-))')), true);
  assert.equal(satisfiesRestriction('-1', r('{-1},[3,-)')), true);
  assert.equal(satisfiesRestriction('2', r('{-1},[3,-)')), false);
  assert.equal(satisfiesRestriction('Warning', r('{{none,warning,error}}')), true);
  assert.equal(satisfiesRestriction('fatal', r('{{none,warning,error}}')), false);
  assert.equal(satisfiesRestriction('sap logon,jwt', r('{{ssl,saml,sap logon,x509,jwt}}')), true);
  assert.equal(satisfiesRestriction('10%', r('[[1,1024]],[2,48]')), undefined, 'a non-number against ranges is undecided');
  assert.equal(parseRestriction('free text'), null);
  assert.equal(parseRestriction('[1,2'), null);
});

test('restrictions: numeric types reject non-numbers, BOOLEAN is not checked', () => {
  assert.match(valueProblem('lots', { type: 'BIGINT', restart: false, systemManaged: false }) ?? '', /expects a number/);
  assert.equal(valueProblem('50%', { type: 'INTEGER UNSIGNED', restart: false, systemManaged: false }), null);
  assert.equal(valueProblem('yes', { type: 'BOOLEAN', restart: false, systemManaged: false }), null);
  assert.equal(valueProblem('', { type: 'BIGINT', restart: false, systemManaged: false }), null);
});

// ---------------------------------------------------------------------------
// parser
// ---------------------------------------------------------------------------

test('parser: header, entries, WITH RECONFIGURE and COMMENT', () => {
  const code = `-- tune the cache
ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'HOST', 'hana01')
  SET ('sql', 'plan_cache_size') = '1073741824', ('sql', 'plan_cache_statistics_enabled') = 'true'
  WITH RECONFIGURE COMMENT 'Bigger cache for the load test';
ALTER SYSTEM ALTER CONFIGURATION ('global.ini', 'SYSTEM') UNSET ('persistence', 'log_mode');
SELECT 'ALTER SYSTEM ALTER CONFIGURATION' FROM DUMMY;`;
  const [a, b, ...rest] = parseConfigurationStatements(code);
  assert.equal(rest.length, 0, 'a literal mentioning the statement is not a statement');
  assert.equal(a.file?.value, 'indexserver.ini');
  assert.equal(a.layer?.value, 'HOST');
  assert.equal(a.layerName?.value, 'hana01');
  assert.equal(a.action, 'SET');
  assert.deepEqual(a.entries.map((e) => [e.section?.value, e.key?.value, e.value?.value]), [
    ['sql', 'plan_cache_size', '1073741824'],
    ['sql', 'plan_cache_statistics_enabled', 'true'],
  ]);
  assert.ok(a.strings.some((s) => s.role === 'comment'));
  assert.equal(b.action, 'UNSET');
  assert.equal(b.entries[0].value, undefined);
});

// ---------------------------------------------------------------------------
// completion
// ---------------------------------------------------------------------------

test('completion: file, layer, section, key and value literals', () => {
  assert.ok(complete("ALTER SYSTEM ALTER CONFIGURATION ('ind|").includes('indexserver.ini'));
  assert.deepEqual(complete("ALTER SYSTEM ALTER CONFIGURATION ('global.ini', '|"), ['SYSTEM', 'HOST', 'DATABASE']);
  assert.deepEqual(complete("ALTER SYSTEM ALTER CONFIGURATION ('global.ini', '|", 'cloud'), ['HOST', 'DATABASE']);
  assert.deepEqual(complete(`${HEAD} SET ('abstract_sql|`), ['abstract_sql_plan']);
  const keys = complete(`${HEAD} SET ('abstract_sql_plan', '|`);
  assert.ok(keys.includes('capture_thread_count') && keys.includes('max_size'));
  assert.deepEqual(complete(`${HEAD} SET ('abstract_sql_plan', 'capture_simple_queries') = '|'`), ['true', 'false']);
  const values = complete(`${HEAD} SET ('auditing configuration', 'alert_audit_trail_type') = '|`, 'cloud');
  assert.deepEqual(values, ['CSVTEXTFILE', 'SYSLOGPROTOCOL', 'CSTABLE', 'PLATFORM']);
});

test('completion: an empty slot inserts a quoted literal and replaces nothing', () => {
  const items = completeItems("ALTER SYSTEM ALTER CONFIGURATION ('global.ini', |");
  assert.equal(items[0].insertText, "'SYSTEM'");
  const inside = completeItems(`${HEAD} SET ('abstract_sql_plan', 'max_s|')`);
  assert.equal(inside[0].insertText, 'max_size');
  assert.equal(inside[0].replaceEnd! - inside[0].replaceStart!, 'max_s'.length);
  assert.ok(complete(`${HEAD} SET (|`).includes('abstract_sql_plan'));
  assert.ok(complete(`${HEAD} SET ('abstract_sql_plan', 'max_size') = |`).length >= 1, 'the default value is offered');
});

test('completion: the template sections and other string literals get nothing', () => {
  assert.ok(!complete(`${HEAD} SET ('|`).some((s) => s.includes('*')));
  assert.deepEqual(complete("SELECT 'glo|' FROM DUMMY"), []);
  assert.deepEqual(complete(`${HEAD} SET ('sql', 'x') = 'y' COMMENT '|`), []);
  assert.deepEqual(complete("ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'HOST', '|"), []);
  assert.deepEqual(complete("-- ALTER SYSTEM ALTER CONFIGURATION ('glo|"), []);
});

// ---------------------------------------------------------------------------
// hover
// ---------------------------------------------------------------------------

test('hover: key and value literals show the parameter card with the Cloud differences', () => {
  const card = hover(`${HEAD} SET ('abstract_sql_plan', 'max_entry_count_per|_query') = '40';`);
  assert.ok(card);
  assert.match(card!, /\[abstract_sql_plan\]\nmax_entry_count_per_query = 30/);
  assert.match(card!, /`\[XSC\]` `\[XSA\]` `\[HDI\]` `\[CLOUD\]`/);
  assert.match(card!, /Allowed: `\[\[-1,-\)\)`/);
  assert.match(card!, /\*\*SAP HANA Cloud:\*\* `default` 50 · `restrictions` \[\[1,1000\]\]/);
  const cloud = hover(`${HEAD} SET ('abstract_sql_plan', 'max_entry_count_per|_query') = '40';`, 'cloud');
  assert.match(cloud!, /max_entry_count_per_query = 50/);
  assert.match(cloud!, /\*\*SAP HANA Platform:\*\*/);
  assert.ok(hover(`${HEAD} SET ('abstract_sql_plan', 'max_size') = '20|48';`));
});

test('hover: file, layer and section cards; nothing for unknown names or other literals', () => {
  assert.match(hover("ALTER SYSTEM ALTER CONFIGURATION ('glob|al.ini', 'SYSTEM')") ?? '', /_Ini file_/);
  assert.match(hover("ALTER SYSTEM ALTER CONFIGURATION ('global.ini', 'SYS|TEM')") ?? '', /Not available in SAP HANA Cloud/);
  assert.match(hover(`${HEAD} SET ('abstract|_sql_plan', 'max_size')`) ?? '', /_Configuration section_/);
  assert.equal(hover(`${HEAD} SET ('abstract_sql_plan', 'no_such|_key') = '1'`), null);
  assert.equal(hover("SELECT 'max|_size' FROM DUMMY"), null);
});

// ---------------------------------------------------------------------------
// rules
// ---------------------------------------------------------------------------

test('HANA-LINT-201: unknown key in a documented section, with a QuickFix', () => {
  const code = `${HEAD}\n  SET ('abstract_sql_plan', 'capture_thread_cont') = '4';`;
  const [d, ...more] = lint(code);
  assert.equal(more.length, 0);
  assert.equal(d.ruleId, 'HANA-LINT-201');
  assert.equal(d.severity, 'hint');
  assert.equal(code.slice(d.start, d.end), "'capture_thread_cont'");
  assert.equal(applyTextEdits(code, d.fixes[0].edits), `${HEAD}\n  SET ('abstract_sql_plan', 'capture_thread_count') = '4';`);
  assert.deepEqual(lint(`${HEAD} SET ('abstract_sql_plan', 'zzzzzzzz') = '4';`)[0].fixes, [], 'no close key, no fix');
});

test('HANA-LINT-201: documented keys, custom sections and templates stay quiet', () => {
  assert.deepEqual(lint(`${HEAD} SET ('abstract_sql_plan', 'CAPTURE_THREAD_COUNT') = '4';`), []);
  assert.deepEqual(lint(`${HEAD} SET ('my_own_section', 'my_key') = 'x';`), []);
  assert.deepEqual(lint("ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'DATABASE') SET ('traceprofile_load', 'enabled') = 'true';"), []);
});

test('HANA-LINT-202: values outside the restriction or not numeric', () => {
  const bad = lint(`${HEAD} SET ('abstract_sql_plan', 'capture_thread_count') = '512';`);
  assert.deepEqual(ids(bad), ['HANA-LINT-202']);
  assert.match(bad[0].message, /allowed: `\[\[0,128\]\]`/);
  assert.deepEqual(ids(lint(`${HEAD} SET ('abstract_sql_plan', 'max_size') = 'big';`)), ['HANA-LINT-202']);
  assert.deepEqual(ids(lint("ALTER SYSTEM ALTER CONFIGURATION ('global.ini', 'SYSTEM') SET ('auditing configuration', 'alert_audit_trail_type') = 'CSV';")), [
    'HANA-LINT-202',
  ]);
});

test('HANA-LINT-202: valid values, either edition under auto, UNSET', () => {
  assert.deepEqual(lint(`${HEAD} SET ('abstract_sql_plan', 'capture_thread_count') = '128';`), []);
  // Platform allows [[-1,-)), Cloud [[1,1000]]: 5000 is valid on Platform only.
  const v = `${HEAD} SET ('abstract_sql_plan', 'max_entry_count_per_query') = '5000';`;
  assert.deepEqual(lint(v), []);
  assert.deepEqual(ids(lint(v.replace("'SYSTEM'", "'DATABASE'"), 'cloud')), ['HANA-LINT-202']);
  assert.deepEqual(lint(`${HEAD} UNSET ('abstract_sql_plan', 'capture_thread_count');`), []);
  assert.deepEqual(lint(`${HEAD} SET ('abstract_sql_plan', 'capture_simple_queries') = 'TRUE';`), []);
});

test('HANA-LINT-203: unknown layer, and SYSTEM on SAP HANA Cloud with a QuickFix', () => {
  assert.deepEqual(ids(lint("ALTER SYSTEM ALTER CONFIGURATION ('global.ini', 'TENANT') SET ('a', 'b') = 'c';")), ['HANA-LINT-203']);
  const code = `${HEAD} SET ('abstract_sql_plan', 'max_size') = '1024';`;
  assert.deepEqual(lint(code), []);
  const [d] = lint(code, 'cloud');
  assert.equal(d.ruleId, 'HANA-LINT-203');
  assert.equal(applyTextEdits(code, d.fixes[0].edits), code.replace("'SYSTEM'", "'DATABASE'"));
  assert.deepEqual(lint(code.replace("'SYSTEM'", "'database'"), 'cloud'), [], 'layers are case-insensitive');
});

test('HANA-LINT-204: parameters missing from the target platform reference', () => {
  const platformOnly = "ALTER SYSTEM ALTER CONFIGURATION ('global.ini', 'DATABASE') SET ('authorization', 'enable_insufficient_privilege_error_details_procedure') = 'true';";
  assert.deepEqual(lint(platformOnly), []);
  assert.deepEqual(lint(platformOnly, 'hdi'), []);
  const [d] = lint(platformOnly, 'cloud');
  assert.equal(d.ruleId, 'HANA-LINT-204');
  assert.equal(d.severity, 'information');
  const cloudOnly = "ALTER SYSTEM ALTER CONFIGURATION ('global.ini', 'DATABASE') SET ('abstract_sql_plan', 'statistics_save_interval') = '300';";
  assert.deepEqual(lint(cloudOnly, 'cloud'), []);
  assert.deepEqual(lint(cloudOnly), []);
  assert.deepEqual(ids(lint(cloudOnly, 'xsc')), ['HANA-LINT-204']);
  // The Platform reference lists this key too (other file list), so a Cloud-only value is reported, not the key.
  const sharedKey = "ALTER SYSTEM ALTER CONFIGURATION ('global.ini', 'DATABASE') SET ('auditing configuration', 'alert_audit_trail_type') = 'PLATFORM';";
  assert.deepEqual(ids(lint(sharedKey, 'xsc')), ['HANA-LINT-202']);
});

test('HANA-LINT-205 / HANA-LINT-206: layer restriction and system-managed parameters', () => {
  const daemon = "ALTER SYSTEM ALTER CONFIGURATION ('daemon.ini', 'SYSTEM') SET ('nameserver', 'instances') = '1';";
  assert.deepEqual(ids(lint(daemon)), ['HANA-LINT-205', 'HANA-LINT-206']);
  assert.deepEqual(ids(lint(daemon.replace("'SYSTEM'", "'HOST', 'hana01'"))), ['HANA-LINT-206']);
  assert.deepEqual(ids(lint(daemon.replace("SET ('nameserver', 'instances') = '1'", "UNSET ('nameserver', 'instances')"))), ['HANA-LINT-205']);
});

test('rules: SQLScript bodies, suppression, the syntax switch and non-SQL languages', () => {
  const body = `CREATE PROCEDURE p AS BEGIN\n  ${HEAD} SET ('abstract_sql_plan', 'capture_thread_count') = '512';\nEND;`;
  assert.deepEqual(ids(lint(body)), ['HANA-LINT-202']);
  assert.deepEqual(ids(lint(body, 'auto', 'hdbprocedure')), ['HANA-LINT-202']);
  assert.deepEqual(lint(`-- hanasql-analyze-disable HANA-LINT-202\n${HEAD} SET ('abstract_sql_plan', 'capture_thread_count') = '512';`), []);
  const off = analyzeDocument({
    text: `${HEAD} SET ('abstract_sql_plan', 'capture_thread_count') = '512';`,
    languageId: 'hanasql',
    options: { syntax: false },
  });
  assert.ok(!off.some((d) => d.ruleId.startsWith('HANA-LINT-2')));
  assert.deepEqual(lint(`/* ${HEAD} SET ('abstract_sql_plan', 'capture_thread_count') = '512'; */`), []);
});
