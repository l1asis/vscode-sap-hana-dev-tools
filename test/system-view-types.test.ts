/**
 * System views behind the workspace schema index: the columns of workspace views that read one
 * (`docs/specs/diagnostics/workspace-index.md` §3.8), and what the diagnostics rely on (`type-rules.md` §6.4).
 * Without VS Code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex, type IndexedObject } from '../src/analyzer/schema-index';
import { ALL_PLATFORMS, type TargetPlatforms } from '../src/analyzer/target-platforms';
import { getSqlCompletions, getSqlHover } from '../src/sql/intellisense-core';
import { systemViewReader, type SystemObjectsMode } from '../src/sql/object-intellisense';
import { SYSTEM_VIEWS } from '../src/sql/schema-objects';

const FILES: Record<string, string> = {
  's.hdbsynonym': JSON.stringify({
    TABLES_SYN: { target: { object: 'TABLES', schema: 'SYS' } },
    MON: { target: { object: 'M_TABLES', schema: 'SYS' } },
    RESTRICTIONS: { target: { object: 'USERGROUP_CONNECT_RESTRICTIONS', schema: 'SYS' } },
    LOCAL: { target: { object: 'M_TABLES' } },
  }),
  't.hdbtable': 'COLUMN TABLE stock (id INTEGER, label NVARCHAR(256), since TIME)',
  'named.hdbview': 'VIEW v_named AS SELECT schema_name, t.table_name AS title, record_count, 1 + 1 AS two FROM mon AS t',
  'all.hdbview': 'VIEW v_all AS SELECT * FROM mon',
  'direct.hdbview': 'VIEW v_direct AS SELECT create_time FROM SYS.TABLES',
  'bare.hdbview': 'VIEW v_bare AS SELECT create_time FROM TABLES',
  'list.hdbview': 'VIEW v_list (a, b) AS SELECT time_from, usergroup_name FROM restrictions',
  'over.hdbview': 'VIEW v_over AS SELECT a AS opened FROM v_list',
  'union.hdbview': 'VIEW v_union AS SELECT time_from AS at, usergroup_name AS n FROM restrictions UNION ALL SELECT since, label FROM stock',
  'local.hdbview': 'VIEW v_local AS SELECT * FROM local',
  'own.hdbview': 'VIEW objects AS SELECT * FROM objects',
  'call.hdbview': 'VIEW v_call AS SELECT * FROM SYS.TABLES(1)',
};

function indexOf(target: TargetPlatforms = ALL_PLATFORMS, mode: SystemObjectsMode = 'all', files = FILES): SchemaIndex {
  const index = new SchemaIndex();
  for (const [path, text] of Object.entries(files)) {
    index.set(path, extractSchemaContent({ text, languageId: path.split('.')[1], file: path, root: '', path }));
  }
  index.useSystemViews(systemViewReader(target, mode));
  return index;
}
const INDEX = indexOf();
const object = (name: string, index = INDEX): IndexedObject => index.lookup({ name })[0];
const typed = (name: string, index = INDEX): string[] => (object(name, index).columns ?? []).map((c) => `${c.name} ${c.type}`.trim());
const M_TABLES = SYSTEM_VIEWS.find((v) => v.name === 'M_TABLES')!.columns!.map((c) => `${c.name} ${c.type}`);

// ---------------------------------------------------------------------------
// Workspace views
// ---------------------------------------------------------------------------

test('views: the columns of a system view, by name and with a *', () => {
  assert.deepEqual(typed('V_NAMED'), ['SCHEMA_NAME NVARCHAR(256)', 'TITLE NVARCHAR(256)', 'RECORD_COUNT BIGINT', 'TWO INTEGER']);
  assert.deepEqual(typed('V_ALL'), M_TABLES);
  assert.deepEqual(typed('V_DIRECT'), ['CREATE_TIME TIMESTAMP']);
  assert.deepEqual(typed('V_BARE'), ['CREATE_TIME TIMESTAMP']);
  assert.deepEqual(typed('V_LIST'), ['A TIME', 'B NVARCHAR(256)']);
  assert.deepEqual(typed('V_OVER'), ['OPENED TIME'], 'a view over the view');
  assert.deepEqual(typed('V_UNION'), ['AT TIME', 'N NVARCHAR(256)']);
  assert.equal(object('V_ALL').columnsComplete, true);
  assert.equal(object('V_ALL').columnsRevisable, true);
  assert.equal(object('V_NAMED').columnsRevisable, undefined);
});

test('views: no system view for an object of the container, the view itself, a call, and without a reader', () => {
  for (const name of ['V_LOCAL', 'OBJECTS', 'V_CALL']) {
    assert.deepEqual(typed(name), [], name);
    assert.equal(object(name).columnsComplete, false, name);
  }
  const index = indexOf();
  const version = index.version;
  index.useSystemViews(undefined);
  assert.ok(index.version > version, 'what was read from the index is out of date');
  assert.deepEqual(typed('V_NAMED', index), ['SCHEMA_NAME', 'TITLE', 'RECORD_COUNT', 'TWO INTEGER']);
  assert.deepEqual(typed('V_ALL', index), []);
});

test('views: the target platforms and `qualified`', () => {
  const flag = (index: SchemaIndex): string => typed('V_ALL', index).find((c) => c.startsWith('IS_COLUMN_TABLE '))!;
  assert.equal(flag(INDEX), 'IS_COLUMN_TABLE VARCHAR(5)');
  assert.equal(flag(indexOf(['cloud'])), 'IS_COLUMN_TABLE NVARCHAR(5)');
  const qualified = indexOf(ALL_PLATFORMS, 'qualified');
  assert.deepEqual(typed('V_BARE', qualified), ['CREATE_TIME']);
  assert.deepEqual(typed('V_DIRECT', qualified), ['CREATE_TIME TIMESTAMP']);
});

test('views: completion and hover show the types in full', () => {
  const text = 'SELECT v. FROM v_named v';
  const items = getSqlCompletions(text, 9, { schemaIndex: INDEX }).map((c) => `${c.label} · ${c.detail}`);
  assert.deepEqual(items, ['SCHEMA_NAME · NVARCHAR(256) · V_NAMED', 'TITLE · NVARCHAR(256) · V_NAMED', 'RECORD_COUNT · BIGINT · V_NAMED', 'TWO · INTEGER · V_NAMED']);
  const card = getSqlHover('SELECT * FROM v_all', 16, { schemaIndex: INDEX })!.markdown;
  assert.match(card, /^```hanasql\nVIEW V_ALL \(\n {2}SCHEMA_NAME NVARCHAR\(256\),/);
  assert.doesNotMatch(card, /more columns/);
  assert.match(getSqlHover('SELECT title FROM v_named', 8, { schemaIndex: INDEX })!.markdown, /TITLE NVARCHAR\(256\)\n```\n\n_Column of V_NAMED_/);
  const ahead = extractSchemaContent({ text: 'VIEW v_all AS SELECT table_name FROM mon', languageId: 'hdbview', file: 'all.hdbview', root: '', path: 'all.hdbview' });
  assert.deepEqual(INDEX.objectsOf('all.hdbview', ahead)[0].columns?.map((c) => c.type), ['NVARCHAR(256)'], 'the outline of a document that is ahead');
});

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

const RULES = /^HANA-LINT-4(?:0[78]|1[0-4])$/;
function findings(body: string, index: SchemaIndex | null = INDEX, header = 'OUT ev_stamp TIMESTAMP'): string[] {
  const text = `PROCEDURE p (${header}) LANGUAGE SQLSCRIPT AS BEGIN\n${body}\nEND;`;
  return analyzeDocument({ languageId: 'hdbprocedure', text, options: { ...(index ? { schemaIndex: index } : {}), schemaIndexFile: 'p.hdbprocedure' } })
    .filter((d) => RULES.test(d.ruleId))
    .map((d) => `${d.ruleId.slice(-3)} ${text.slice(d.start, d.end)}`);
}

test('diagnostics: the type of a column of a system view', () => {
  for (const from of ['SYS.USERGROUP_CONNECT_RESTRICTIONS', 'PUBLIC.USERGROUP_CONNECT_RESTRICTIONS', 'restrictions']) {
    assert.deepEqual(findings(`SELECT ADD_NANO100(time_from, 1) INTO ev_stamp FROM ${from};`), ['411 time_from'], from);
    assert.deepEqual(findings(`SELECT ADD_NANO100(r.time_from, 1) INTO ev_stamp FROM ${from} AS r;`), ['411 r.time_from'], from);
    assert.deepEqual(findings(`lt = SELECT time_from AS t FROM ${from}; ev_stamp = ADD_NANO100(:lt.t[1], 1);`), ['411 :lt.t[1]'], from);
    assert.deepEqual(findings(`DECLARE t LIKE ${from}.time_from; ev_stamp = ADD_NANO100(:t, 1);`), ['411 t'], from);
    assert.deepEqual(findings(`DECLARE lt TABLE LIKE ${from}; ev_stamp = ADD_NANO100(:lt.time_from[1], 1);`), ['411 :lt.time_from[1]'], from);
  }
  assert.deepEqual(findings("DECLARE d LIKE SYS.TABLES.CREATE_TIME = 'never';"), ["408 'never'"]);
});

test('diagnostics: the type of a view column that comes from a system view', () => {
  assert.deepEqual(findings('SELECT ADD_NANO100(a, 1) INTO ev_stamp FROM v_list;'), ['411 a']);
  assert.deepEqual(findings('SELECT ADD_NANO100(opened, 1) INTO ev_stamp FROM v_over;'), ['411 opened']);
  assert.deepEqual(findings('SELECT ADD_NANO100(at, 1) INTO ev_stamp FROM v_union;'), ['411 at'], 'both branches agree');
});

test('diagnostics: nothing that a revision of the database may change', () => {
  // the length of a type
  const long = `'${'x'.repeat(300)}'`;
  assert.deepEqual(findings(`DECLARE n LIKE SYS.TABLES.TABLE_NAME = ${long};`), []);
  assert.deepEqual(findings(`DECLARE n LIKE v_named.title = ${long};`), []);
  assert.deepEqual(findings(`DECLARE n LIKE v_union.n = ${long};`), [], 'one branch is a system view');
  assert.deepEqual(findings(`DECLARE n LIKE stock.label = ${long};`).length, 1, 'a workspace table keeps its length');
  // an integer type that may be widened
  const port = SYSTEM_VIEWS.find((v) => v.name === 'M_SERVICES')!.columns!.find((c) => c.name === 'PORT');
  assert.equal(port?.type, 'INTEGER');
  assert.deepEqual(findings('DECLARE n LIKE SYS.M_SERVICES.PORT = 3000000000;'), []);
  // the columns of the view
  assert.deepEqual(findings('DECLARE lt TABLE LIKE SYS.DUMMY; INSERT INTO :lt VALUES (1, 2); INSERT INTO :lt (other) VALUES (1);'), []);
  assert.deepEqual(findings('et = SELECT * FROM SYS.DUMMY;', INDEX, 'OUT et TABLE (id INTEGER)'), []);
  assert.deepEqual(findings('et = SELECT * FROM v_all;', INDEX, 'OUT et TABLE (id INTEGER)'), []);
  assert.deepEqual(findings('lt = SELECT * FROM mon; et = :lt;', INDEX, 'OUT et TABLE (id INTEGER)'), []);
  assert.deepEqual(findings('et = SELECT * FROM v_named;', INDEX, 'OUT et TABLE (id INTEGER)').length, 1, 'the view names its columns');
});

test('diagnostics: a bare name may be a table that no file declares', () => {
  assert.deepEqual(findings('SELECT ADD_NANO100(time_from, 1) INTO ev_stamp FROM USERGROUP_CONNECT_RESTRICTIONS;'), []);
  assert.deepEqual(findings("DECLARE d LIKE TABLES.CREATE_TIME = 'never';"), []);
  assert.deepEqual(findings("DECLARE d LIKE v_bare.create_time = 'never';"), []);
  assert.deepEqual(findings("DECLARE d LIKE v_direct.create_time = 'never';"), ["408 'never'"]);
  assert.deepEqual(findings("DECLARE d LIKE v_direct.create_time = 'never';", null), [], 'without the index');
});

test('catalog: the types that the diagnostics rely on agree in both editions and have no length', () => {
  const reader = systemViewReader(ALL_PLATFORMS, 'all', true);
  const types = new Set<string>();
  for (const v of SYSTEM_VIEWS) {
    const result = reader({ schema: v.schema, name: v.name })?.result;
    for (const c of result?.columns ?? []) types.add(c.certainType!);
  }
  assert.deepEqual([...types].sort(), [
    '', 'BIGINT', 'BLOB', 'BOOLEAN', 'CHAR', 'CLOB', 'DATE', 'DECIMAL', 'DOUBLE', 'NCLOB', 'NVARCHAR', 'REAL', 'TIME', 'TIMESTAMP', 'VARBINARY', 'VARCHAR',
  ]);
  const certain = (name: string, column: string): string | undefined => reader({ schema: 'SYS', name })!.result!.columns.find((c) => c.name === column)?.certainType;
  assert.equal(certain('APPLICATION_CONNECTION_HISTORY', 'CONNECT_DATE'), 'DATE', 'DAYDATE is another name of DATE');
  assert.equal(reader({ name: 'TABLES' })!.result!.columns[0].certainType, '', 'a bare name');
});
