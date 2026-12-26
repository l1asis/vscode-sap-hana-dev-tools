/**
 * The columns of the system views of the reference catalogs in completion and hover
 * (`docs/specs/diagnostics/sql-intellisense.md` §7.3, §7.4). Without VS Code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import type { PlatformId } from '../src/analyzer/target-platforms';
import { getSqlCompletions, getSqlHover, NO_INDEX, type SqlCompletionCandidate, type SqlIntelliSenseOptions } from '../src/sql/intellisense-core';
import { SYSTEM_VIEWS } from '../src/sql/schema-objects';
import { findWorkspaceDefinitions } from '../src/sql/workspace-intellisense';

const FILES: Record<string, string> = {
  't.hdbtable': 'COLUMN TABLE my_tables (id INTEGER, table_name NVARCHAR(10), note NVARCHAR(20))',
  'u.hdbtable': 'COLUMN TABLE users (id INTEGER, login NVARCHAR(20))',
  'r.hdbview': 'VIEW roles AS SELECT * FROM missing',
  'p.hdbprocedure': 'PROCEDURE schemas (IN x INT) AS BEGIN END',
  's.hdbsynonym': JSON.stringify({
    MY_TABLES_MON: { target: { object: 'M_TABLES', schema: 'SYS' } },
    'app::ONE_ROW': { target: { object: 'DUMMY', schema: 'PUBLIC' } },
    SCHEDULE: { target: { object: 'STATISTICS_SCHEDULE', schema: '_SYS_STATISTICS' } },
    CHAIN: { target: { object: 'MY_TABLES_MON' } },
    CONFIGURED: {},
    REPLACED: { target: { object: 'M_TABLES', schema: 'SYS' } },
    ENTITIES: { target: { object: 'CDS_ENTITIES', schema: 'SYS' } },
    // none of these names a system view
    OBJECTS: { target: { object: 'OBJECTS' } },
    DUMMY: {},
    ERP: { target: { object: 'M_TABLES', schema: 'ERP' } },
    OTHER_DB: { target: { object: 'M_TABLES', schema: 'SYS', database: 'DB2' } },
    LOGICAL: { target: { object: 'M_TABLES', logical_schema: 'SYS' } },
    FAR: { target: { object: 'M_TABLES', schema: 'SYS', remote: 'SRC' } },
    UNKNOWN: { target: { object: 'NO_SUCH_VIEW', schema: 'SYS' } },
  }),
  'c.hdbsynonymconfig': JSON.stringify({
    CONFIGURED: { target: { object: 'M_TABLES', schema: 'SYS' } },
    REPLACED: { target: { object: 'DUMMY', schema: 'SYS' } },
  }),
};
const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries(FILES)) {
  INDEX.set(path, extractSchemaContent({ text, languageId: path.split('.')[1], file: path, root: '', path }));
}

const on = (...targetPlatforms: PlatformId[]): SqlIntelliSenseOptions => ({ targetPlatforms });
const items = (code: string, options: SqlIntelliSenseOptions = {}): SqlCompletionCandidate[] =>
  getSqlCompletions(code.replace('|', ''), code.indexOf('|'), options).filter((c) => c.kind === 'field');
/** The inserted texts of the columns at `|`. */
const at = (code: string, options?: SqlIntelliSenseOptions): string[] => items(code, options).map((c) => c.insertText);
const hover = (code: string, options: SqlIntelliSenseOptions = {}): string =>
  getSqlHover(code.replace('|', ''), code.indexOf('|'), options)?.markdown ?? '';

const view = (name: string) => SYSTEM_VIEWS.find((v) => v.name === name)!;
const names = (name: string): string[] => view(name).columns!.map((c) => c.name);
const M_TABLES = names('M_TABLES');
const INDEXED: SqlIntelliSenseOptions = { schemaIndex: INDEX };

// ---------------------------------------------------------------------------
// Completion
// ---------------------------------------------------------------------------

test('completion: each way to write a system view, with and without a qualifier', () => {
  for (const code of [
    'SELECT | FROM M_TABLES',
    'select | from m_tables',
    'SELECT | FROM "M_TABLES"',
    'SELECT | FROM SYS.M_TABLES',
    'SELECT | FROM "SYS"."M_TABLES"',
    'SELECT | FROM PUBLIC.M_TABLES',
    'SELECT t.| FROM M_TABLES AS t',
    'SELECT t.| FROM SYS.M_TABLES t',
    'SELECT M_TABLES.| FROM PUBLIC.M_TABLES',
    'SELECT SYS.M_TABLES.| FROM SYS.M_TABLES',
    'SELECT x FROM M_TABLES WHERE |',
    'SELECT x FROM M_TABLES GROUP BY |',
    'SELECT x FROM M_TABLES ORDER BY |',
    'SELECT x FROM M_TABLES t, LATERAL (SELECT t.| FROM DUMMY)',
  ]) {
    assert.deepEqual(at(code), M_TABLES, code);
  }
  assert.deepEqual(at('SELECT | FROM DUMMY'), ['DUMMY']);
  assert.deepEqual(at('SELECT | FROM _SYS_STATISTICS.HOST_CS_UNLOADS', on('xsc')), names('HOST_CS_UNLOADS'));
  assert.deepEqual(at('SELECT u.| FROM _SYS_STATISTICS.HOST_CS_UNLOADS u', on('xsc')), names('HOST_CS_UNLOADS'));
  assert.deepEqual(at('SELECT table_n| FROM M_TABLES'), ['TABLE_NAME']);
  assert.deepEqual(at('SELECT "TABLE_N| FROM M_TABLES'), ['"TABLE_NAME"']);
});

test('completion: the item has the type and the reference, after a qualifier the view', () => {
  const [plain] = items('SELECT TABLE_N| FROM M_TABLES AS t');
  assert.equal(plain.detail, 'NVARCHAR(256) · t');
  assert.equal(plain.sortPrefix, '0');
  assert.match(plain.documentation, /^```hanasql\nTABLE_NAME NVARCHAR\(256\)\n```\n\n_Column of `SYS\.M_TABLES`_ · `\[XSC\]`/);
  assert.equal(items('SELECT t.TABLE_N| FROM PUBLIC.M_TABLES AS t')[0].detail, 'NVARCHAR(256) · SYS.M_TABLES');
  assert.equal(items('SELECT k.STAT| FROM M_KERNEL_PROFILER k')[0].detail, 'SYS.M_KERNEL_PROFILER', 'the catalog has no type');
});

test('completion: a name that several references have is qualified, catalog views included', () => {
  assert.deepEqual(at('SELECT TABLE_N| FROM my_tables AS o JOIN M_TABLES AS m ON 1 = 1', INDEXED), ['o.TABLE_NAME', 'm.TABLE_NAME']);
  assert.deepEqual(at('SELECT TABLE_N| FROM TABLES JOIN M_TABLES ON 1 = 1'), ['TABLES.TABLE_NAME', 'M_TABLES.TABLE_NAME']);
  assert.deepEqual(at('SELECT | FROM my_tables, SYS.DUMMY', INDEXED), ['ID', 'TABLE_NAME', 'NOTE', 'DUMMY']);
  // the columns of these views are not known, so every name may be ambiguous
  assert.deepEqual(at('SELECT | FROM DUMMY AS d, COLUMNS'), ['d.DUMMY']);
  assert.deepEqual(at('SELECT | FROM DUMMY AS d, CDS_ENTITIES', on('cloud')), ['d.DUMMY']);
});

test('completion: WITH queries, derived tables, subqueries and table variables', () => {
  assert.deepEqual(at('WITH q AS (SELECT * FROM M_TABLES) SELECT | FROM q'), M_TABLES);
  assert.deepEqual(at('WITH q AS (SELECT table_name AS n FROM M_TABLES) SELECT q.| FROM q'), ['N']);
  assert.equal(items('WITH q AS (SELECT table_name AS n FROM M_TABLES) SELECT | FROM q')[0].detail, 'NVARCHAR(256) · q');
  assert.deepEqual(at('SELECT | FROM (SELECT d.* FROM DUMMY d) AS x'), ['DUMMY']);
  assert.deepEqual(at('SELECT 1 FROM my_tables o WHERE EXISTS (SELECT 1 FROM SYS.DUMMY WHERE |)', INDEXED), ['DUMMY', 'ID', 'TABLE_NAME', 'NOTE']);
  assert.deepEqual(at('DO BEGIN lt = SELECT table_name, 1 AS n FROM M_TABLES; SELECT | FROM :lt; END;'), ['TABLE_NAME', 'N']);
  // the catalog does not say in which order the database has the columns
  assert.equal(items('WITH q (a) AS (SELECT * FROM DUMMY) SELECT | FROM q')[0].detail, 'q');
  assert.equal(items('WITH q (a) AS (SELECT * FROM TABLES) SELECT | FROM q')[0].detail, 'q');
});

test('completion: statements that read a system view beside the table they change', () => {
  assert.deepEqual(at('INSERT INTO my_tables (id) SELECT | FROM SYS.DUMMY', INDEXED), ['DUMMY']);
  assert.deepEqual(at('UPDATE my_tables SET id = 1 WHERE note IN (SELECT d.| FROM SYS.DUMMY d)', INDEXED), ['DUMMY']);
  assert.deepEqual(at('MERGE INTO my_tables t USING PUBLIC.DUMMY d ON d.|', INDEXED), ['DUMMY']);
  assert.deepEqual(at('UPDATE _SYS_STATISTICS.STATISTICS_SCHEDULE SET |'), names('STATISTICS_SCHEDULE'));
});

test('completion: the columns follow the target platform set', () => {
  const { columns, cloudColumns } = view('EFFECTIVE_PRIVILEGES');
  const platform = columns!.map((c) => c.name);
  const cloud = cloudColumns!.map((c) => c.name);
  const union = [...platform, ...cloud.filter((n) => !platform.includes(n))];
  assert.ok(union.length > platform.length && union.length > cloud.length, 'each edition has columns of its own');
  const code = 'SELECT | FROM EFFECTIVE_PRIVILEGES';
  assert.deepEqual(at(code, on('xsc')), platform);
  assert.deepEqual(at(code, on('hdi')), platform);
  assert.deepEqual(at(code, on('xsc', 'hdi')), platform);
  assert.deepEqual(at(code, on('cloud')), cloud);
  assert.deepEqual(at(code, on('hdi', 'cloud')), union);
  assert.deepEqual(at(code), union);
  const type = (options?: SqlIntelliSenseOptions): string => items('SELECT IS_COLUMN_TABLE| FROM M_TABLES', options)[0].detail;
  assert.equal(type(on('hdi', 'cloud')), 'VARCHAR(5) · M_TABLES');
  assert.equal(type(on('cloud')), 'NVARCHAR(5) · M_TABLES');
});

test('completion: a view of another platform and a view without columns give none', () => {
  assert.deepEqual(at('SELECT | FROM SYS.CDS_ENTITIES', on('cloud')), []);
  assert.deepEqual(at('SELECT c.| FROM CDS_ENTITIES c', on('cloud')), []);
  assert.deepEqual(at('SELECT | FROM ANALYTIC_MODELS', on('xsc')), []);
  assert.notDeepEqual(at('SELECT | FROM ANALYTIC_MODELS', on('cloud')), []);
  assert.deepEqual(at('SELECT | FROM SYS.COLUMNS'), []);
  assert.deepEqual(at('SELECT | FROM NO_SUCH_VIEW'), []);
  assert.deepEqual(at('SELECT | FROM other.M_TABLES'), []);
  assert.deepEqual(at('SELECT | FROM HOST_CS_UNLOADS'), [], 'no public synonym');
  assert.deepEqual(at('SELECT | FROM "m_tables"'), [], 'a quoted name is case-sensitive');
});

test('completion: a WITH query, then a workspace object, hides the system view', () => {
  assert.deepEqual(at('WITH m_tables AS (SELECT 1 AS n FROM DUMMY) SELECT | FROM m_tables', INDEXED), ['N']);
  assert.deepEqual(at('WITH users AS (SELECT 1 AS n FROM DUMMY) SELECT u.| FROM users u', INDEXED), ['N']);
  assert.deepEqual(at('SELECT | FROM USERS', INDEXED), ['ID', 'LOGIN']);
  assert.deepEqual(at('SELECT u.| FROM USERS u', INDEXED), ['ID', 'LOGIN']);
  assert.deepEqual(at('SELECT | FROM SYS.USERS', INDEXED), at('SELECT | FROM USERS'));
  // also when its columns are not known, and for a routine
  assert.deepEqual(at('SELECT | FROM ROLES', INDEXED), []);
  assert.deepEqual(at('SELECT | FROM SCHEMAS', INDEXED), []);
  assert.deepEqual(at('SELECT | FROM OBJECTS', INDEXED), [], 'a synonym of an object of the container');
});

test('completion: `qualified` keeps the columns to SYS., PUBLIC. and _SYS_STATISTICS.', () => {
  const options = { systemObjects: 'qualified' as const };
  for (const code of ['SELECT | FROM DUMMY', 'SELECT d.| FROM DUMMY d', 'WITH q AS (SELECT * FROM DUMMY) SELECT | FROM q']) {
    assert.deepEqual(at(code, options), [], code);
  }
  assert.deepEqual(at('SELECT | FROM SYS.DUMMY', options), ['DUMMY']);
  assert.deepEqual(at('SELECT d.| FROM PUBLIC.DUMMY d', options), ['DUMMY']);
  assert.notDeepEqual(at('SELECT | FROM _SYS_STATISTICS.HOST_CS_UNLOADS', options), []);
});

test('completion: no columns for a changed table, a table function, and in comments and strings', () => {
  for (const code of [
    'INSERT INTO USERS (|)',
    'INSERT INTO USERS VALUES (USERS.|)',
    'UPDATE USERS SET |',
    'UPDATE USERS u SET x = u.|',
    'DELETE FROM USERS WHERE |',
    'MERGE INTO USERS u USING t ON u.|',
    'SELECT | FROM OBJECTS(1)',
    'SELECT o.| FROM OBJECTS(1) o',
    'SELECT x FROM t, OBJECTS(1) o, LATERAL (SELECT o.| FROM t)',
    "SELECT '|' FROM DUMMY",
    '-- SELECT | FROM DUMMY',
    'SELECT x AS | FROM DUMMY',
  ]) {
    assert.deepEqual(at(code), [], code);
  }
});

// ---------------------------------------------------------------------------
// Synonyms
// ---------------------------------------------------------------------------

test('synonyms: the columns of the system view that the target names', () => {
  for (const code of [
    'SELECT | FROM my_tables_mon',
    'SELECT m.| FROM MY_TABLES_MON AS m',
    'SELECT my_tables_mon.| FROM my_tables_mon',
    'SELECT | FROM chain',
    'SELECT | FROM configured',
    'WITH q AS (SELECT * FROM my_tables_mon) SELECT | FROM q',
    'SELECT x FROM my_tables_mon t, LATERAL (SELECT t.| FROM SYS.DUMMY)',
  ]) {
    assert.deepEqual(at(code, INDEXED), M_TABLES, code);
    assert.deepEqual(at(code, { ...INDEXED, systemObjects: 'qualified' }), M_TABLES, `qualified: ${code}`);
  }
  assert.deepEqual(at('SELECT | FROM "app::ONE_ROW"', INDEXED), ['DUMMY']);
  assert.deepEqual(at('SELECT r.| FROM "app::ONE_ROW" r', INDEXED), ['DUMMY']);
  assert.deepEqual(at('SELECT | FROM replaced', INDEXED), ['DUMMY'], 'the configuration wins');
  assert.deepEqual(at('SELECT TABLE_N| FROM my_tables o JOIN my_tables_mon m ON 1 = 1', INDEXED), ['o.TABLE_NAME', 'm.TABLE_NAME']);
  assert.deepEqual(at('DO BEGIN lt = SELECT table_name FROM my_tables_mon; SELECT | FROM :lt; END;', INDEXED), ['TABLE_NAME']);
  assert.equal(items('SELECT TABLE_N| FROM my_tables_mon', INDEXED)[0].detail, 'NVARCHAR(256) · my_tables_mon');
  assert.equal(items('SELECT m.TABLE_N| FROM my_tables_mon m', INDEXED)[0].detail, 'NVARCHAR(256) · SYS.M_TABLES');
  // a target with a schema is certain, so it may also be the changed table
  assert.deepEqual(at('UPDATE schedule SET |', INDEXED), names('STATISTICS_SCHEDULE'));
  assert.deepEqual(at('DELETE FROM schedule WHERE schedule.|', INDEXED), names('STATISTICS_SCHEDULE'));
});

test('synonyms: no columns for any other target, and no system view of the same name', () => {
  for (const name of ['OBJECTS', 'DUMMY', 'ERP', 'OTHER_DB', 'LOGICAL', 'FAR', 'UNKNOWN']) {
    assert.deepEqual(at(`SELECT | FROM ${name}`, INDEXED), [], name);
    assert.deepEqual(at(`SELECT x.| FROM ${name} AS x`, INDEXED), [], name);
    assert.doesNotMatch(hover(`SELECT * FROM |${name}`, INDEXED), /_(?:Monitoring view|System view|System table)_/, name);
  }
  assert.deepEqual(at('SELECT | FROM my_tables_mon(1)', INDEXED), [], 'a table function');
  assert.deepEqual(at('SELECT | FROM entities', { ...INDEXED, ...on('cloud') }), [], 'a view of another platform');
  assert.deepEqual(at('SELECT | FROM my_tables_mon'), [], 'without the index');
});

test('synonyms: the card of the synonym ends with that of the view, and a column has its card', () => {
  const card = hover('SELECT * FROM my_tables_|mon', INDEXED);
  assert.match(card, /^```hanasql\nSYNONYM MY_TABLES_MON FOR SYS\.M_TABLES\n```\n\n_Workspace synonym_ · `s\.hdbsynonym`\n\n```hanasql\nSYS\.M_TABLES \(\n {2}SCHEMA_NAME NVARCHAR\(256\),/);
  assert.match(card, /_Monitoring view_ · `\[XSC\]`/);
  assert.doesNotMatch(card, /Public synonym/);
  assert.match(hover('SELECT * FROM cha|in', INDEXED), /SYNONYM CHAIN FOR MY_TABLES_MON[\s\S]*SYNONYM MY_TABLES_MON FOR[\s\S]*SYS\.M_TABLES \(/);
  assert.match(hover('SELECT * FROM "app::ONE|_ROW"', INDEXED), /Public synonym of `SYS\.DUMMY`\.$/);
  assert.match(hover('SELECT * FROM enti|ties', { ...INDEXED, ...on('cloud') }), /SYS\.CDS_ENTITIES \([\s\S]*Not documented for the target platforms/);
  const item = getSqlCompletions('SELECT * FROM MY_TABLES_M', 25, INDEXED).find((c) => c.label === 'MY_TABLES_MON');
  assert.match(item!.documentation, /SYS\.M_TABLES \(/);
  assert.match(hover('SELECT m.table_n|ame FROM my_tables_mon m', INDEXED), /TABLE_NAME NVARCHAR\(256\)\n```\n\n_Column of `SYS\.M_TABLES`_/);
  assert.match(hover('SELECT schema_n|ame FROM entities', { ...INDEXED, ...on('cloud') }), /`SYS\.CDS_ENTITIES`_[\s\S]*Not documented/);
  const definitions = findWorkspaceDefinitions('SELECT table_name FROM my_tables_mon', 10, INDEX);
  assert.deepEqual(definitions, [], 'no file defines the column');
});

// ---------------------------------------------------------------------------
// Hover
// ---------------------------------------------------------------------------

test('hover: name, type, unit and view of a column', () => {
  const card = '```hanasql\nTABLE_NAME NVARCHAR(256)\n```\n\n_Column of `SYS.M_TABLES`_ · `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`';
  for (const code of [
    'SELECT table_n|ame FROM m_tables',
    'SELECT "TABLE_N|AME" FROM SYS.M_TABLES',
    'SELECT t.table_n|ame FROM PUBLIC.M_TABLES AS t',
    'SELECT SYS.M_TABLES.TABLE_N|AME FROM SYS.M_TABLES',
    'SELECT x FROM M_TABLES WHERE table_n|ame = 1',
    'WITH q AS (SELECT * FROM M_TABLES) SELECT table_n|ame FROM q',
    'WITH q AS (SELECT table_name AS n FROM M_TABLES) SELECT q.|n FROM q',
    'SELECT x FROM M_TABLES t, LATERAL (SELECT t.table_n|ame FROM DUMMY)',
    'DO BEGIN lt = SELECT * FROM M_TABLES; SELECT table_n|ame FROM :lt; END;',
  ]) {
    assert.equal(hover(code), card, code);
  }
  assert.match(hover('SELECT dura|tion FROM _SYS_STATISTICS.HOST_SAVEPOINTS'), /^```hanasql\nDURATION BIGINT {2}-- Microsecond\n```\n\n_Column of `_SYS_STATISTICS\.HOST_SAVEPOINTS`_ · /);
  assert.match(hover('SELECT sta|tus FROM M_KERNEL_PROFILER'), /^```hanasql\nSTATUS\n```/, 'a column without a type');
  assert.match(hover('SELECT du|mmy FROM dummy'), /_Column of `SYS\.DUMMY`_/);
});

test('hover: the badges name the edition of a column, and a note what the targets do not have', () => {
  const site = 'SELECT site_|id FROM _SYS_STATISTICS.HOST_CS_UNLOADS';
  assert.match(hover(site), /_ · `\[CLOUD\]`$/);
  assert.match(hover(site, on('cloud')), /_ · `\[CLOUD\]`$/);
  assert.match(hover(site, on('xsc')), /_ · `\[CLOUD\]`\n\n_Not documented for the target platforms_/);
  assert.match(hover('SELECT * FROM SYS.CDS_ENTITIES WHERE schema_n|ame = 1', on('cloud')), /Not documented for the target platforms/);
  assert.match(hover('SELECT is_column_t|able FROM M_TABLES', on('cloud')), /IS_COLUMN_TABLE NVARCHAR\(5\)/);
  // the Cloud-only column does not make the name ambiguous on another platform
  const joined = 'SELECT site_|id FROM _SYS_STATISTICS.HOST_CS_UNLOADS u JOIN (SELECT 1 AS site_id FROM DUMMY) AS s ON 1 = 1';
  assert.match(hover(joined, on('xsc')), /_Column of `s`_/);
  assert.equal(hover(joined), '');
});

test('hover: the same names hide a system view, and `qualified` turns bare names off', () => {
  assert.match(hover('SELECT i|d FROM users', INDEXED), /_Column of USERS_ · `u\.hdbtable`/);
  assert.equal(hover('SELECT user_n|ame FROM users', INDEXED), '');
  assert.match(hover('SELECT user_n|ame FROM users'), /_Column of `SYS\.USERS`_/);
  assert.equal(hover('WITH users AS (SELECT 1 AS n FROM DUMMY) SELECT user_n|ame FROM users'), '');
  assert.equal(hover('SELECT table_n|ame FROM my_tables o JOIN M_TABLES m ON 1 = 1', INDEXED), '', 'two references have the name');
  assert.match(hover('SELECT m.table_n|ame FROM my_tables o JOIN M_TABLES m ON 1 = 1', INDEXED), /SYS\.M_TABLES/);
  const qualified = { systemObjects: 'qualified' as const };
  assert.equal(hover('SELECT table_n|ame FROM M_TABLES', qualified), '');
  assert.match(hover('SELECT table_n|ame FROM SYS.M_TABLES', qualified), /SYS\.M_TABLES/);
  assert.equal(hover('DELETE FROM users WHERE user_n|ame = 1'), '', 'a changed table');
  assert.equal(hover('SELECT no_such_c|olumn FROM M_TABLES'), '');
});

test('definition: a column of a system view has none, and stays out of the way of the others', () => {
  const definitions = (code: string, index = INDEX): string[] =>
    findWorkspaceDefinitions(code.replace('|', ''), code.indexOf('|'), index).map((d) => d.file ?? 'here');
  assert.deepEqual(definitions('SELECT table_n|ame FROM M_TABLES'), []);
  assert.deepEqual(definitions('SELECT t.table_n|ame FROM SYS.M_TABLES t', NO_INDEX), []);
  assert.deepEqual(definitions('SELECT o.table_n|ame FROM my_tables o JOIN M_TABLES m ON 1 = 1'), ['t.hdbtable']);
});
