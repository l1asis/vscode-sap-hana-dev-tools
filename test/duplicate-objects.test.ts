/**
 * `HANA-LINT-801` and `HANA-LINT-802`: objects that two files or one script define twice, and added columns that a
 * table has (`docs/specs/diagnostics/workspace-index.md` §4.5).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex } from '../src/analyzer/schema-index';
import type { AnalyzerOptions } from '../src/analyzer/types';
import { indexNames } from '../src/analyzer/workspace-analysis';

const ROOT = 'mem://ws';
const RULE = /^HANA-LINT-80[12]$/;

const languageOf = (path: string): string => (path.endsWith('.sql') ? 'hanasql' : path.slice(path.lastIndexOf('.') + 1));
const extract = (path: string, text: string, root = ROOT) =>
  extractSchemaContent({ text, languageId: languageOf(path), file: `${root || 'mem://out'}/${path}`, root, path });

function indexOf(files: Readonly<Record<string, string>>, root = ROOT): SchemaIndex {
  const index = new SchemaIndex();
  for (const [path, text] of Object.entries(files)) index.set(`${root || 'mem://out'}/${path}`, extract(path, text, root));
  return index;
}

/** `<severity> <span>: <message>` of the rules in the file `path` of `files`. */
function findings(files: Readonly<Record<string, string>>, path: string, options: Partial<AnalyzerOptions> = {}, root = ROOT): string[] {
  const text = files[path];
  const schemaIndex = indexOf(files, root);
  return analyzeDocument({ languageId: languageOf(path), text, options: { schemaIndex, schemaIndexFile: `${root || 'mem://out'}/${path}`, ...options } })
    .filter((d) => RULE.test(d.ruleId))
    .sort((a, b) => a.start - b.start)
    .map((d) => {
      assert.deepEqual(d.fixes, []);
      return `${d.ruleId.slice(-3)} ${d.severity} ${text.slice(d.start, d.end)}: ${d.message}`;
    });
}

const allSilent = (files: Readonly<Record<string, string>>, options?: Partial<AnalyzerOptions>, root?: string): void => {
  for (const path of Object.keys(files)) assert.deepEqual(findings(files, path, options, root), [], path);
};

/** The findings in a script without the index. */
const script = (text: string, languageId = 'hanasql'): string[] =>
  analyzeDocument({ languageId, text })
    .filter((d) => RULE.test(d.ruleId))
    .sort((a, b) => a.start - b.start)
    .map((d) => {
      assert.equal(d.severity, 'warning');
      return `${d.ruleId.slice(-3)} ${text.slice(d.start, d.end)}@${text.slice(0, d.start).split('\n').length}: ${d.message}`;
    });

const CONFIG = JSON.stringify({
  file_suffixes: Object.fromEntries(
    Object.entries({ hdbtable: 'table', hdbview: 'view', hdbsynonym: 'synonym', hdbprocedure: 'procedure', hdbsequence: 'sequence' }).map(([s, p]) => [s, { plugin_name: `com.sap.hana.di.${p}` }])
  ),
});
const TABLE = 'COLUMN TABLE pallets (id INTEGER)';
const VIEW = 'VIEW pallets AS SELECT 1 AS n FROM dummy';
const CONTAINER = 'An HDI container has one object of a name, whatever its kind.';

test('HANA-LINT-801: two files of one container, whatever the kinds and the folders', () => {
  const files = { 'db/src/.hdiconfig': CONFIG, 'db/src/a/PALLETS.hdbtable': TABLE, 'db/src/b/pallets.hdbview': VIEW };
  assert.deepEqual(findings(files, 'db/src/a/PALLETS.hdbtable'), [`801 error pallets: PALLETS is also defined in db/src/b/pallets.hdbview, as a view. ${CONTAINER}`]);
  assert.deepEqual(findings(files, 'db/src/b/pallets.hdbview'), [`801 error pallets: PALLETS is also defined in db/src/a/PALLETS.hdbtable, as a table. ${CONTAINER}`]);
  assert.deepEqual(findings(files, 'db/src/b/pallets.hdbview', { syntax: false }), []);
  assert.deepEqual(findings(files, 'db/src/b/pallets.hdbview', { schemaIndexCovers: false }), []);
  assert.deepEqual(findings(files, 'db/src/b/pallets.hdbview', { schemaIndexFile: 'mem://ws/db/src/new.hdbview' }), [], 'the index does not hold the file');

  const more = { ...files, 'db/src/c.hdbsynonym': '{ "PALLETS": { "target": { "object": "X" } } }', 'db/cfg/.hdiconfig': CONFIG, 'db/cfg/p.hdbsequence': 'SEQUENCE pallets' };
  assert.match(findings(more, 'db/src/a/PALLETS.hdbtable')[0], /, and in 2 more files\. An HDI/);
  assert.match(findings(more, 'db/cfg/p.hdbsequence')[0], /^801 error pallets: /);
  assert.match(findings(more, 'db/src/c.hdbsynonym')[0], /^801 error "?PALLETS"?: /);
});

test('HANA-LINT-801: namespaces and letter case make other names', () => {
  allSilent({
    'db/src/.hdiconfig': CONFIG,
    'db/src/a.hdbtable': 'COLUMN TABLE "app::pallets" (id INTEGER)',
    'db/src/b.hdbtable': 'COLUMN TABLE "wms::pallets" (id INTEGER)',
    'db/src/c.hdbtable': 'COLUMN TABLE pallets (id INTEGER)',
    'db/src/d.hdbtable': 'COLUMN TABLE "pallets" (id INTEGER)',
  });
  const same = { 'db/src/.hdiconfig': CONFIG, 'db/src/a.hdbtable': 'COLUMN TABLE "app::pallets" (id INTEGER)', 'db/src/b.hdbview': 'VIEW "app::pallets" AS SELECT 1 AS n FROM dummy' };
  assert.deepEqual(findings(same, 'db/src/a.hdbtable'), [`801 error "app::pallets": "app::pallets" is also defined in db/src/b.hdbview, as a view. ${CONTAINER}`]);
});

test('HANA-LINT-801: two containers, and files that are not deployed', () => {
  allSilent({ 'one/src/.hdiconfig': CONFIG, 'one/src/a.hdbtable': TABLE, 'two/src/.hdiconfig': CONFIG, 'two/src/b.hdbview': VIEW });
  allSilent({ 'db/src/a.hdbtable': TABLE, 'db/src/b.hdbview': VIEW });
  const mapped = (suffixes: object) => JSON.stringify({ file_suffixes: suffixes });
  const table = { plugin_name: 'com.sap.hana.di.table' };
  const copy = { plugin_name: 'com.sap.hana.di.copyonly' };
  for (const config of [mapped({ hdbtable: table }), mapped({ hdbtable: table, hdbview: copy }), mapped({ hdbtable: table, '*': copy }), '{ "file_suffixes": ']) {
    allSilent({ 'db/src/.hdiconfig': config, 'db/src/a.hdbtable': TABLE, 'db/src/b.hdbview': VIEW });
  }
  // the nearest .hdiconfig decides on the plug-ins, the topmost folder of the module on the container
  const nested = { 'db/src/.hdiconfig': CONFIG, 'db/src/x/src/.hdiconfig': CONFIG, 'db/src/x/src/a.hdbtable': TABLE, 'db/lib/.hdiconfig': CONFIG, 'db/lib/b.hdbview': VIEW };
  assert.equal(findings(nested, 'db/lib/b.hdbview').length, 1);
  // a module without the usual folders
  assert.equal(findings({ 'm/.hdiconfig': CONFIG, 'm/t/a.hdbtable': TABLE, 'm/v/b.hdbview': VIEW }, 'm/v/b.hdbview').length, 1);
});

test('HANA-LINT-801: the two schemas of zero-downtime maintenance', () => {
  allSilent({ 'db/src/.hdiconfig': CONFIG, 'db/src/data/a.hdbtable': TABLE, 'db/src/access/b.hdbview': VIEW });
  const same = { 'db/src/.hdiconfig': CONFIG, 'db/src/data/a.hdbtable': TABLE, 'db/src/data/x/b.hdbview': VIEW };
  assert.equal(findings(same, 'db/src/data/a.hdbtable').length, 1);
});

test('HANA-LINT-801: the files of a Classic package', () => {
  const classic = (schema: string) => `table.schemaName = "${schema}";\ntable.columns = [{name = "ID"; sqlType = INTEGER;}];\n`;
  const view = (schema: string) => `schema = "${schema}";\nquery = "SELECT 1 AS N FROM DUMMY";\n`;
  const files = { 'app/data/PALLETS.hdbtable': classic('SHOP'), 'app/data/PALLETS.hdbview': view('SHOP') };
  const [found] = findings(files, 'app/data/PALLETS.hdbtable');
  assert.equal(found, '801 error table.schemaName = "SHOP";: "app.data::PALLETS" is also defined in app/data/PALLETS.hdbview, as a view. A schema has one object of a name, whatever its kind.');
  assert.equal(findings(files, 'app/data/PALLETS.hdbview').length, 1);

  allSilent({ 'app/data/PALLETS.hdbtable': classic('SHOP'), 'app/data/PALLETS.hdbview': view('WMS') });
  allSilent({ 'app/data/PALLETS.hdbtable': classic('SHOP'), 'app/more/PALLETS.hdbview': view('SHOP') });
  allSilent(files, {}, '');
});

test('HANA-LINT-801: a rename in one file ends the finding in the other, which reads the name', () => {
  const files = { 'db/src/.hdiconfig': CONFIG, 'db/src/a.hdbtable': TABLE, 'db/src/b.hdbview': VIEW };
  const renamed = { ...files, 'db/src/b.hdbview': VIEW.replace('pallets', 'open_pallets') };
  assert.equal(findings(files, 'db/src/a.hdbtable').length, 1);
  allSilent(renamed);
  const changed = changedSignatureNames(extract('db/src/b.hdbview', files['db/src/b.hdbview']), extract('db/src/b.hdbview', renamed['db/src/b.hdbview']));
  assert.ok(changed.has('PALLETS') && changed.has('OPEN_PALLETS'));
  assert.ok(indexNames(TABLE, 'hdbtable', 'C:\\ws\\db\\src\\a.hdbtable')?.has('PALLETS'));
  assert.ok(indexNames('table.schemaName = "S";\ntable.columns = [{name = "ID"; sqlType = INTEGER;}];', 'hdbtable', 'C:\\ws\\app\\CRATES.hdbtable')?.has('CRATES'));
});

test('HANA-LINT-801: a script never repeats an artifact or another script', () => {
  allSilent({ 'db/src/.hdiconfig': CONFIG, 'db/src/a.hdbtable': TABLE, 'db/src/a.sql': 'CREATE TABLE pallets (id INTEGER);', 'db/src/b.sql': 'CREATE TABLE pallets (id INTEGER);' });
});

const REPEATED = (line: number, name = 'PALLETS') => `${name} is created in line ${line} of this script already, so this statement fails when the script runs as a whole.`;

test('HANA-LINT-801: a name that a script creates twice', () => {
  const create = 'CREATE TABLE pallets (id INTEGER);\n';
  for (const languageId of ['hanasql', 'sql']) assert.deepEqual(script(`${create}CREATE VIEW pallets AS SELECT 1 AS n FROM dummy;`, languageId), [`801 pallets@2: ${REPEATED(1)}`]);
  assert.deepEqual(script(`${create}${create}${create}`), [`801 pallets@2: ${REPEATED(1)}`, `801 pallets@3: ${REPEATED(1)}`]);
  assert.equal(script(`CREATE TABLE IF NOT EXISTS pallets (id INTEGER);\n${create}`).length, 1);
  assert.equal(script(`SET SCHEMA wms;\n${create}CREATE SEQUENCE wms.pallets;`).length, 1);
  assert.equal(script('CREATE PUBLIC SYNONYM p FOR wms.p;\nCREATE PUBLIC SYNONYM p FOR shop.p;').length, 1);
});

test('HANA-LINT-801: statements that may free the name in between', () => {
  const create = 'CREATE TABLE pallets (id INTEGER);\n';
  for (const between of [
    'DROP TABLE pallets;',
    'DROP TABLE wms.pallets CASCADE;',
    'RENAME TABLE pallets TO old_pallets;',
    'DROP SCHEMA wms CASCADE;',
    'DROP USER wms;',
    'DO BEGIN EXEC \'DROP TABLE pallets\'; END;',
    'CALL reset();',
    'EXECUTE IMMEDIATE \'DROP TABLE pallets\';',
    'CONNECT wms PASSWORD "Abc123";',
    'ROLLBACK;',
    '\\connect other;',
    'SET SCHEMA wms;',
  ]) {
    assert.deepEqual(script(`${create}${between}\n${create}`), [], between);
  }
  for (const later of ['CREATE OR REPLACE VIEW pallets AS SELECT 1 AS n FROM dummy;', 'CREATE TABLE IF NOT EXISTS pallets (id INTEGER);', 'CREATE TABLE wms.pallets (id INTEGER);', 'CREATE TABLE "pallets" (id INTEGER);']) {
    assert.deepEqual(script(create + later), [], later);
  }
  assert.deepEqual(script('CREATE LOCAL TEMPORARY TABLE #t (id INTEGER);\nCREATE LOCAL TEMPORARY TABLE #t (id INTEGER);'), []);
});

const HAS = (column: string, where: string, table = 'PALLETS') => `${table} has the column ${column} already (${where}), so this statement fails.`;

test('HANA-LINT-802: columns that a script adds to its own table twice', () => {
  const create = 'CREATE TABLE pallets (\n  id INTEGER,\n  height INTEGER\n);\n';
  assert.deepEqual(script(`${create}ALTER TABLE pallets ADD (height DECIMAL(5, 2));`), [`802 height@5: ${HAS('HEIGHT', 'line 3')}`]);
  assert.deepEqual(script(`${create}ALTER TABLE pallets ADD (width INTEGER);\nALTER TABLE pallets ADD (width INTEGER, id INTEGER);`), [
    `802 width@6: ${HAS('WIDTH', 'line 5')}`,
    `802 id@6: ${HAS('ID', 'line 2')}`,
  ]);
  // the statement that fails adds none of its columns
  assert.equal(script(`${create}ALTER TABLE pallets ADD (id INTEGER, width INTEGER);\nALTER TABLE pallets ADD (width INTEGER);`).length, 1);
  assert.deepEqual(script(`${create}RENAME TABLE pallets TO crates;\nALTER TABLE crates ADD (id INTEGER);`), [`802 id@6: ${HAS('ID', 'line 2', 'CRATES')}`]);
  for (const silent of [
    `${create}ALTER TABLE pallets ADD (width INTEGER);`,
    `${create}ALTER TABLE pallets ADD ("height" INTEGER);`,
    `${create}ALTER TABLE pallets DROP (height);\nALTER TABLE pallets ADD (height INTEGER);`,
    `${create}CALL migrate();\nALTER TABLE pallets ADD (height INTEGER);`,
    `${create.replace('TABLE', 'TABLE IF NOT EXISTS')}ALTER TABLE pallets ADD (height INTEGER);`,
    `${create}DROP TABLE pallets;\nALTER TABLE pallets ADD (height INTEGER);`,
  ]) {
    assert.deepEqual(script(silent), [], silent);
  }
});

test('HANA-LINT-802: columns that a script adds to the table of an artifact', () => {
  const add = 'ALTER TABLE pallets ADD (id BIGINT, width INTEGER);';
  const files = { 'db/src/a.hdbtable': TABLE, 'x.sql': add };
  assert.deepEqual(findings(files, 'x.sql'), [`802 warning id: ${HAS('ID', 'db/src/a.hdbtable')}`]);
  for (const silent of [
    'ALTER TABLE pallets ADD (width INTEGER);',
    'ALTER TABLE pallets DROP (id);\nALTER TABLE pallets ADD (id BIGINT);',
    'CALL migrate();\nALTER TABLE pallets ADD (id BIGINT);',
    'CREATE TABLE IF NOT EXISTS pallets (id INTEGER);\nALTER TABLE pallets ADD (id BIGINT);',
  ]) {
    assert.deepEqual(findings({ ...files, 'x.sql': silent }, 'x.sql'), [], silent);
  }
  // a second table of the name without the column, a virtual table, a table of a script
  assert.deepEqual(findings({ ...files, 'db2/src/b.hdbtable': 'COLUMN TABLE pallets (nr INTEGER)' }, 'x.sql'), []);
  assert.deepEqual(findings({ 'v.hdbvirtualtable': 'VIRTUAL TABLE pallets (id INTEGER) AT "s"."d"."o"."t"', 'x.sql': add }, 'x.sql'), []);
  assert.deepEqual(findings({ 'c.sql': 'CREATE TABLE pallets (id INTEGER);', 'x.sql': add }, 'x.sql'), []);
  // the schema of the script
  const classic = { 'app/PALLETS.hdbtable': 'table.schemaName = "SHOP";\ntable.columns = [{name = "ID"; sqlType = INTEGER;}];' };
  const target = 'ALTER TABLE "app::PALLETS" ADD (id INTEGER);';
  assert.equal(findings({ ...classic, 'x.sql': `SET SCHEMA shop;\n${target}` }, 'x.sql').length, 1);
  assert.deepEqual(findings({ ...classic, 'x.sql': `SET SCHEMA wms;\n${target}` }, 'x.sql'), []);
});
