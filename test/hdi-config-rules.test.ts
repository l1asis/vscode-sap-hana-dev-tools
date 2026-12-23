/**
 * `HANA-LINT-601` – `603`: the build plug-in mapping of HDI design-time files
 * (docs/specs/diagnostics/hdi-config-rules.md).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { HDI_PLUGIN_NAMES, HDI_SUFFIX_PLUGINS } from '../src/analyzer/hdi-plugins';
import { extractSchemaContent, indexedByName } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex } from '../src/analyzer/schema-index';
import { applyTextEdits, type AnalyzerDiagnostic, type AnalyzerOptions } from '../src/analyzer/types';
import { analyzeWorkspaceFile, indexNames, readsAny } from '../src/analyzer/workspace-analysis';
import { DEFAULT_ANALYZER_OPTIONS } from '../src/analyzer/types';
import { HDI_PLUGIN_VALUES } from '../src/sql/artifact-intellisense';
import { REPO_ROOT } from './helpers/samples';

const ROOT = 'file:///ws';
const VIEW = 'VIEW "V" AS SELECT 1 AS "ONE" FROM DUMMY\n';

const configContent = (rel: string, text: string) =>
  extractSchemaContent({ text, languageId: indexedByName(rel)!, file: `${ROOT}/${rel}`, root: ROOT, path: rel });

function indexOf(configs: Readonly<Record<string, string>>, complete = true): SchemaIndex {
  const index = new SchemaIndex();
  for (const [rel, text] of Object.entries(configs)) index.set(`${ROOT}/${rel}`, configContent(rel, text));
  if (complete) index.markComplete();
  return index;
}

const ours = (diags: readonly AnalyzerDiagnostic[]): AnalyzerDiagnostic[] => diags.filter((d) => /^HANA-LINT-60\d$/.test(d.ruleId));

function check(rel: string, index: SchemaIndex, options: Partial<AnalyzerOptions> = {}, languageId = path.extname(rel).slice(1), text = VIEW): AnalyzerDiagnostic[] {
  return ours(analyzeDocument({ text, languageId, filePath: `/ws/${rel}`, options: { schemaIndex: index, schemaIndexFile: `${ROOT}/${rel}`, ...options } }));
}

const config = (...suffixes: string[]): string =>
  JSON.stringify({ file_suffixes: Object.fromEntries(suffixes.map((s) => [s, { plugin_name: HDI_SUFFIX_PLUGINS.get(s)?.plugin ?? 'com.sap.hana.di.copyonly' }])) });

/** The `.hdiconfig` after the QuickFix for a `.hdbview` below it. */
function fixed(text: string): string {
  const [d] = check('db/src/V.hdbview', indexOf({ 'db/src/.hdiconfig': text }));
  assert.equal(d?.ruleId, 'HANA-LINT-601');
  const [fix] = d.fixes;
  assert.deepEqual(fix.inFile, { file: `${ROOT}/db/src/.hdiconfig`, text });
  const out = applyTextEdits(text, fix.edits);
  assert.deepEqual(check('db/src/V.hdbview', indexOf({ 'db/src/.hdiconfig': out })), [], out);
  return out;
}

test('the suffix table is that of the artifact registry', () => {
  const md = fs.readFileSync(path.join(REPO_ROOT, 'docs/specs/artifacts/artifact-registry.md'), 'utf8');
  const rows = (from: string, to: string): string[][] =>
    md
      .slice(md.indexOf(`\n${from}`), md.indexOf(`\n${to}`))
      .split(/\r?\n/)
      .filter((l) => l.startsWith('| `'))
      .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
  const expected = new Map<string, unknown>();
  const cells = [...rows('## 2.', '## 3.').map((c) => [c[0], c[2], c[4]]), ...rows('## 3.', '## 4.').map((c) => [c[0], c[1], c[2]])];
  for (const [suffix, platforms, plugin] of cells) {
    const name = /com\.sap\.hana\.di\.[\w.]+/.exec(plugin)?.[0];
    if (name) expected.set(suffix.replace(/[`.]/g, ''), { plugin: name, platforms: ['XSA', 'HDI', 'CLOUD'].filter((p) => platforms.includes(`[${p}]`)) });
  }
  assert.ok(expected.size > 60);
  assert.deepEqual(new Map([...HDI_SUFFIX_PLUGINS].sort()), new Map([...expected].sort() as never));
  for (const { value } of HDI_PLUGIN_VALUES) assert.ok(HDI_PLUGIN_NAMES.has(value), value);
});

test('HANA-LINT-601: a suffix the .hdiconfig does not map, on the first line', () => {
  const [d, ...more] = check('db/src/views/V.hdbview', indexOf({ 'db/src/.hdiconfig': config('hdbtable') }));
  assert.deepEqual(more, []);
  assert.deepEqual([d.ruleId, d.severity, d.category, d.start, d.end], ['HANA-LINT-601', 'warning', 'lint', 0, VIEW.length - 1]);
  assert.equal(d.message, "No build plug-in for '.hdbview': db/src/.hdiconfig does not map the suffix, so the file cannot be deployed.");
  assert.deepEqual(d.fixes.map((f) => f.title), ['Map "hdbview" to com.sap.hana.di.view in db/src/.hdiconfig']);
  // languages the index does not read otherwise
  assert.equal(check('db/src/R.hdbrole', indexOf({ 'db/src/.hdiconfig': config('hdbtable') }), {}, 'hdbrole', '{ "role": { "name": "R" } }').length, 1);
});

test('HANA-LINT-601: mapped suffixes, letter case, `*` and an empty mapping', () => {
  for (const text of [config('hdbview'), config('HDBVIEW'), config('*')]) assert.deepEqual(check('db/src/V.hdbview', indexOf({ 'db/src/.hdiconfig': text })), [], text);
  assert.equal(check('db/src/V.hdbview', indexOf({ 'db/src/.hdiconfig': '{ "file_suffixes": {} }' })).length, 1);
});

test('HANA-LINT-601: the nearest .hdiconfig replaces the ones above it', () => {
  const index = indexOf({
    'db/.hdiconfig': config('hdbview', 'hdbtable'),
    'db/src/strict/.hdiconfig': config('hdbtable'),
    'db/src/more/.hdiconfig': config('hdbview', 'hdbsequence'),
  });
  assert.deepEqual(check('db/src/V.hdbview', index), []);
  const [restricted] = check('db/src/strict/deep/V.hdbview', index);
  assert.ok(restricted.message.includes('db/src/strict/.hdiconfig'));
  assert.equal(check('db/src/S.hdbsequence', index, {}, 'hdbsequence', 'SEQUENCE "S"').length, 1);
  assert.deepEqual(check('db/src/more/S.hdbsequence', index, {}, 'hdbsequence', 'SEQUENCE "S"'), []);
  // a folder whose name starts alike is another folder
  assert.deepEqual(check('db/src/strictly/V.hdbview', index), []);
});

test('HANA-LINT-601: files outside a module, and a module without any .hdiconfig', () => {
  const index = indexOf({ 'db/src/.hdiconfig': config('hdbtable') });
  for (const rel of ['V.hdbview', 'db/V.hdbview', 'classic/V.hdbview']) assert.deepEqual(check(rel, index), [], rel);
  assert.deepEqual(check('db/src/V.hdbview', indexOf({})), []);
  // only the exact file name configures a folder
  assert.equal(indexedByName('db/src/old.hdiconfig'), undefined);
});

test('HANA-LINT-601: files without a build plug-in of their own', () => {
  const index = indexOf({ 'db/src/.hdiconfig': '{ "file_suffixes": {} }' });
  for (const [rel, language] of [['load.sql', 'hanasql'], ['a.hdbgrants', 'hdbgrants'], ['.hdinamespace', 'hdinamespace'], ['f.hdbtablefunction', 'hdbtablefunction'], ['x.xsjs', 'xsjs']]) {
    assert.deepEqual(check(`db/src/${rel}`, index, {}, language, ''), [], rel);
  }
});

test('HANA-LINT-601: stays silent when the mapping is not certain', () => {
  for (const text of ['', '[]', '{ "plugin_version": "4.0.0.0" }', '{ "file_suffixes": [] }', '{ "file_suffixes": { "hdbtable": { } ']) {
    assert.deepEqual(check('db/src/V.hdbview', indexOf({ 'db/src/.hdiconfig': text })), [], text);
  }
  const text = config('hdbtable');
  assert.deepEqual(check('db/src/V.hdbview', indexOf({ 'db/src/.hdiconfig': text }, false)), [], 'incomplete index');
  assert.deepEqual(check('db/src/V.hdbview', indexOf({ 'db/src/.hdiconfig': text }), { schemaIndexCovers: false }), [], 'excluded folder');
  const unread = indexOf({ 'db/.hdiconfig': text });
  unread.set(`${ROOT}/db/src/.hdiconfig`, { objects: [], hdiConfig: { file: `${ROOT}/db/src/.hdiconfig`, root: ROOT, path: 'db/src/.hdiconfig' } });
  assert.deepEqual(check('db/src/V.hdbview', unread), [], 'a nearer file that was not read');
  assert.deepEqual(ours(analyzeDocument({ text: VIEW, languageId: 'hdbview', filePath: '/ws/db/src/V.hdbview' })), [], 'no index');
});

test('HANA-LINT-601: settings, suppression and target platforms', () => {
  const index = indexOf({ 'db/src/.hdiconfig': config('hdbtable') });
  assert.deepEqual(check('db/src/V.hdbview', index, { syntax: false }), []);
  assert.deepEqual(check('db/src/V.hdbview', index, { targetPlatforms: ['xsc'] }), []);
  assert.deepEqual(check('db/src/V.hdbview', index, {}, 'hdbview', `-- hanasql-analyze-disable-file HANA-LINT-601\n${VIEW}`), []);
  const cds = check('db/src/M.hdbcds', index, { targetPlatforms: ['cloud'] }, 'hdbcds', 'context M {};');
  assert.ok(cds[0].message.endsWith('com.sap.hana.di.cds is not available on SAP HANA Cloud.'));
  assert.deepEqual(cds[0].fixes, []);
  assert.equal(check('db/src/M.hdbcds', index, { targetPlatforms: ['hdi', 'cloud'] }, 'hdbcds', 'context M {};')[0].fixes.length, 1);
});

test('QuickFix: a version for all plug-ins leaves the entry without one', () => {
  assert.equal(
    fixed('{\n    "plugin_version": "4.0.0.0",\n    "file_suffixes": {\n        "hdbtable": { "plugin_name": "com.sap.hana.di.table" }\n    }\n}\n'),
    '{\n    "plugin_version": "4.0.0.0",\n    "file_suffixes": {\n        "hdbtable": { "plugin_name": "com.sap.hana.di.table" },\n        "hdbview": { "plugin_name": "com.sap.hana.di.view" }\n    }\n}\n'
  );
});

test('QuickFix: a version for each plug-in gives the entry the most frequent one', () => {
  const entry = (suffix: string, version?: string): string =>
    `"${suffix}": { "plugin_name": "com.sap.hana.di.x"${version ? `, "plugin_version": "${version}"` : ''} }`;
  const text = (...entries: string[]): string => `{\n  "file_suffixes": {\n    ${entries.join(',\n    ')}\n  }\n}`;
  const added = (out: string): string => /"hdbview".*/.exec(out)![0];
  assert.equal(added(fixed(text(entry('a', '2.0.30.0'), entry('b', '2.0.30.0'), entry('c', '4.0.0.0')))), '"hdbview": { "plugin_name": "com.sap.hana.di.view", "plugin_version": "2.0.30.0" }');
  assert.match(added(fixed(text(entry('a', '2.0.30.0'), entry('b', '4.0.0.0')))), /"4\.0\.0\.0"/);
  assert.equal(added(fixed(text(entry('a', '2.0.30.0'), entry('b')))), '"hdbview": { "plugin_name": "com.sap.hana.di.view" }');
});

test('QuickFix: one line, an empty object, comments and CRLF', () => {
  const view = '"hdbview": { "plugin_name": "com.sap.hana.di.view" }';
  assert.equal(fixed('{"file_suffixes":{"a":{"plugin_name":"b"}}}'), `{"file_suffixes":{"a":{"plugin_name":"b"}, ${view}}}`);
  assert.equal(fixed('{\n  "file_suffixes": {}\n}'), `{\n  "file_suffixes": {\n    ${view}\n  }\n}`);
  assert.equal(fixed('{\n  "file_suffixes": {\n    // none, yet\n  }\n}'), `{\n  "file_suffixes": {\n    // none, yet\n    ${view}\n  }\n}`);
  assert.equal(
    fixed('{\n  "file_suffixes": {\n    "a": { "plugin_name": "b" } // x, y\n  }\n}'),
    `{\n  "file_suffixes": {\n    "a": { "plugin_name": "b" }, // x, y\n    ${view}\n  }\n}`
  );
  assert.equal(
    fixed('{\r\n  "file_suffixes": {\r\n    "a": { "plugin_name": "b" }\r\n  }\r\n}'),
    `{\r\n  "file_suffixes": {\r\n    "a": { "plugin_name": "b" },\r\n    ${view}\r\n  }\r\n}`
  );
});

// ---- in .hdiconfig --------------------------------------------------------------------------------------------------

function inConfig(suffix: string, plugin: string, options: Partial<AnalyzerOptions> = {}): { diags: AnalyzerDiagnostic[]; text: string } {
  const text = `{ "file_suffixes": { "${suffix}": { "plugin_name": "${plugin}" } } }`;
  return { text, diags: ours(analyzeDocument({ text, languageId: 'hdiconfig', filePath: '/ws/.hdiconfig', options })) };
}

test('HANA-LINT-602: the build plug-in of another suffix', () => {
  const { text, diags } = inConfig('hdbview', 'com.sap.hana.di.table');
  assert.deepEqual(diags.map((d) => [d.ruleId, d.severity, d.message]), [['HANA-LINT-602', 'warning', 'The build plug-in of "hdbview" is com.sap.hana.di.view, not com.sap.hana.di.table.']]);
  assert.equal(text.slice(diags[0].start, diags[0].end), '"com.sap.hana.di.table"');
  assert.equal(diags[0].fixes[0].title, 'Change to com.sap.hana.di.view');
  assert.equal(applyTextEdits(text, diags[0].fixes[0].edits), inConfig('hdbview', 'com.sap.hana.di.view').text);
  assert.equal(inConfig('hdbmigrationtable', 'com.sap.hana.di.migrationtable').diags.length, 1);
  assert.equal(inConfig('csv', 'com.sap.hana.di.tabledata.csv').diags.length, 1);
});

test('HANA-LINT-602: pairs that are right or not known to be wrong', () => {
  for (const [suffix, { plugin }] of HDI_SUFFIX_PLUGINS) assert.deepEqual(inConfig(suffix, plugin).diags, [], suffix);
  for (const [suffix, plugin] of [
    ['hdbview', 'com.sap.hana.di.copyonly'],
    ['hdbtabledata', 'com.sap.hana.di.tabledata.properties'],
    ['hdbroleconfig', 'com.sap.hana.di.roleconfig'],
    ['csv', 'com.sap.hana.di.tabledata.properties'],
    ['txt', 'com.example.plugin'],
    ['md', 'com.sap.hana.di.view'],
    ['*', 'com.sap.hana.di.copyonly'],
  ]) {
    assert.deepEqual(inConfig(suffix, plugin).diags, [], suffix);
  }
  assert.deepEqual(inConfig('hdbview', 'com.sap.hana.di.table', { syntax: false }).diags, []);
});

test('HANA-LINT-603: a build plug-in that no target platform has', () => {
  const messages = (suffix: string, targetPlatforms: AnalyzerOptions['targetPlatforms']): string[] =>
    inConfig(suffix, HDI_SUFFIX_PLUGINS.get(suffix)!.plugin, { targetPlatforms }).diags.map((d) => `${d.ruleId} ${d.message}`);
  assert.deepEqual(messages('hdbcds', ['cloud']), ['HANA-LINT-603 com.sap.hana.di.cds is not available on SAP HANA Cloud.']);
  assert.deepEqual(messages('hdbcollectionindex', ['xsc', 'hdi']), ['HANA-LINT-603 com.sap.hana.di.collection.index is available on SAP HANA Cloud only.']);
  assert.deepEqual(messages('hdbcds', ['hdi', 'cloud']), []);
  assert.deepEqual(messages('jar', ['cloud']), []);
});

// ---- updates (§4) ---------------------------------------------------------------------------------------------------

test('a changed .hdiconfig reaches the files with a build plug-in', () => {
  const rel = 'db/src/.hdiconfig';
  const before = configContent(rel, config('hdbtable'));
  const after = configContent(rel, config('hdbtable', 'hdbview'));
  assert.deepEqual([...changedSignatureNames(before, after)], ['.hdiconfig']);
  assert.deepEqual([...changedSignatureNames(before, undefined)], ['.hdiconfig']);
  assert.deepEqual([...changedSignatureNames(before, before)], []);
  for (const language of ['hdbview', 'hdbrole']) assert.ok(readsAny(indexNames('', language, `/ws/a.${language}`), new Set(['.hdiconfig'])), language);
  assert.equal(indexNames('', 'xsjs', '/ws/a.xsjs'), undefined);

  const index = indexOf({ [rel]: config('hdbtable') });
  const run = () => analyzeWorkspaceFile({ text: VIEW, languageId: 'hdbview', filePath: '/ws/db/src/V.hdbview', file: `${ROOT}/db/src/V.hdbview`, options: DEFAULT_ANALYZER_OPTIONS, index });
  assert.equal(ours(run().diagnostics).length, 1);
  index.set(`${ROOT}/${rel}`, after);
  assert.equal(ours(run().diagnostics).length, 0);
});
