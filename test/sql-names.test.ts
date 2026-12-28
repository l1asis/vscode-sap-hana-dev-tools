/**
 * The names of a SQL text: columns, aliases, labels and database objects by their position (src/analyzer/sql-names.ts).
 * Spec: docs/specs/grammars/sql-sqlscript.md §3.4.6, §3.4.7.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { sqlNameStarts } from '../src/sql/sql-tokens';
import { codeTokens } from '../src/analyzer/schema-tokens';
import { readSqlNames } from '../src/analyzer/sql-names';

/** `<word>:<role>` of each name, in text order. */
function names(text: string): string[] {
  const code = codeTokens(text);
  const { names: roles } = readSqlNames(code);
  return code.flatMap((t) => (roles.has(t.start) ? [`${t.text}:${roles.get(t.start)}`] : []));
}

/** The words without a certain role, upper case. */
function others(text: string): string[] {
  const code = codeTokens(text);
  const { names: roles } = readSqlNames(code);
  return code.flatMap((t) => (t.type === 'word' && !roles.has(t.start) ? [t.text.toUpperCase()] : []));
}

/** `<role>=<name>` of each database object. */
const objects = (text: string): string[] => readSqlNames(codeTokens(text)).objects.map((o) => `${o.role}=${o.tokens.map((t) => t.text).join('')}`);

/** `<access>=<name>` of each table, `-` where the statement neither reads nor changes it. */
const access = (text: string): string[] =>
  readSqlNames(codeTokens(text)).objects.map((o) => `${o.access ?? '-'}=${o.tokens.map((t) => t.text).join('')}`);

test('sql names: what a statement does with a table', () => {
  assert.deepEqual(access('INSERT INTO t (a) SELECT a FROM u JOIN v ON u.a = v.a'), ['write=t', 'read=u', 'read=v']);
  assert.deepEqual(access('UPDATE t SET a = (SELECT 1 FROM u) FROM v, w'), ['write=t', 'read=u', 'read=v', 'read=w']);
  assert.deepEqual(access('UPDATE TOP 3 t SET a = 1; UPSERT t VALUES (1) WITH PRIMARY KEY; REPLACE t VALUES (1); TRUNCATE TABLE t'), ['write=t', 'write=t', 'write=t', 'write=t']);
  assert.deepEqual(access('DELETE FROM t WHERE a IN (SELECT a FROM u); DELETE HISTORY FROM h'), ['write=t', 'read=u', 'write=h']);
  assert.deepEqual(access('MERGE INTO t USING u ON t.a = u.a WHEN MATCHED THEN DELETE'), ['write=t', 'read=u']);
  assert.deepEqual(access('LOCK TABLE t IN EXCLUSIVE MODE; CREATE TABLE a (b INT REFERENCES c (d))'), ['-=t', '-=c']);
  assert.deepEqual(access('SELECT * FROM HIERARCHY (SOURCE t)'), ['read=t']);
});

test('sql names: a statement after the options of a block, the conditions of a handler and an annotation', () => {
  assert.deepEqual(access('BEGIN PARALLEL EXECUTION UPDATE t SET a = 1; END'), ['write=t']);
  assert.deepEqual(access('BEGIN SEQUENTIAL EXECUTION REPLACE t VALUES (1); END'), ['write=t']);
  assert.deepEqual(access('BEGIN AUTONOMOUS TRANSACTION UPSERT t VALUES (1); END'), ['write=t']);
  assert.deepEqual(access('DECLARE EXIT HANDLER FOR SQLEXCEPTION UPDATE t SET a = 1;'), ['write=t']);
  assert.deepEqual(access('DECLARE CONTINUE HANDLER FOR SQL_ERROR_CODE 301, failed UPDATE t SET a = 1;'), ['write=t']);
  assert.deepEqual(access("@AnalyzerSuppress('X') UPDATE t SET a = 1;"), ['write=t']);
  // no start of a statement
  assert.deepEqual(access('SELECT a FROM t FOR UPDATE; SELECT REPLACE (a, b) x FROM t; CREATE TRIGGER r AFTER UPDATE ON t FOR EACH ROW BEGIN END'), ['read=t', 'read=t', '-=t']);
});

test('sql names: the operands of every clause of a query', () => {
  assert.deepEqual(names('SELECT type, MAX(date), key + 1 FROM t WHERE text LIKE \'a\' AND NOT comment = 1'), [
    'type:column', 'date:column', 'key:column', 't:object', 'text:column', 'comment:column',
  ]);
  assert.deepEqual(names('SELECT a FROM t GROUP BY type HAVING MIN(key) > 1 ORDER BY date DESC, time'), [
    'a:column', 't:object', 'type:column', 'key:column', 'date:column', 'time:column',
  ]);
  assert.deepEqual(names('SELECT SUM(n) OVER (PARTITION BY type ORDER BY date) FROM t'), ['n:column', 'type:column', 'date:column', 't:object']);
  assert.deepEqual(names('SELECT a FROM t WITHIN GROUP (ORDER BY date) OVER (PARTITION BY class)').slice(-2), ['date:column', 'class:column']);
  // across lines and comments
  assert.deepEqual(names('SELECT\n  type -- c\n  , date\nFROM\n  t'), ['type:column', 'date:column', 't:object']);
  // a query in an expression, in FROM, and after a set operator
  assert.deepEqual(names('SELECT (SELECT type FROM a) FROM (SELECT date FROM b) UNION SELECT key FROM c'), [
    'type:column', 'a:object', 'date:column', 'b:object', 'key:column', 'c:object',
  ]);
});

test('sql names: every argument of a function that repeats its first one', () => {
  for (const fn of ['GREATEST', 'LEAST', 'HASH_MD5', 'HASH_SHA256']) {
    assert.deepEqual(names(`SELECT ${fn}(key, type, date, text) FROM t`), ['key:column', 'type:column', 'date:column', 'text:column', 't:object'], fn);
  }
  assert.deepEqual(names('SELECT ARRAY_AGG(type ORDER BY date DESC NULLS LAST, key, text) FROM t'), ['type:column', 'date:column', 'key:column', 'text:column', 't:object']);
  // the mode of a function may be a keyword
  for (const call of ['ROUND(a, 2, type)', "SERIES_ROUND(a, 'INTERVAL 1 DAY', type)", 'LINEAR_APPROX(a, type)', 'CUBIC_SPLINE_APPROX(a, type, type)']) {
    assert.deepEqual(names(`SELECT ${call} FROM t`), ['a:column', 't:object'], call);
  }
});

test('sql names: the same words as keywords get no role', () => {
  assert.deepEqual(names('CREATE TYPE tt AS TABLE (a INT PRIMARY KEY)'), ['tt:definition', 'a:column']);
  assert.deepEqual(names("SELECT DATE '2020-01-01', CAST(a AS DATE), CAST(f(a) AS DATE) FROM t"), ['a:column', 'a:column', 't:object']);
  assert.deepEqual(names('MERGE INTO t USING s ON t.a = s.a WHEN MATCHED THEN UPDATE SET b = 1 WHEN NOT MATCHED THEN INSERT (b) VALUES (1)'), [
    't:object', 's:object', 't:column', 'a:column', 's:column', 'a:column', 'b:column', 'b:column',
  ]);
  for (const sql of [
    'ALTER AUDIT POLICY p ENABLE;',
    'GRANT SELECT, INSERT, UPDATE ON SCHEMA s TO u',
    'CREATE TABLE t (a INT) PARTITION BY RANGE (a) (PARTITION VALUES = 10, PARTITION OTHERS)',
    "SELECT a FROM t AS OF COMMIT ID 30",
    "UPDATE t FOR PORTION OF APPLICATION_TIME FROM '2018-01-01' TO '2018-02-01' SET a = 1",
    'DO (IN a INT => 1) BEGIN END',
    'ALTER SYSTEM ALTER TABLE PLACEMENT (SCHEMA_NAME => \'S\') UNSET (TABLE_NAME => \'T\')',
    "SELECT JSON_QUERY(j, '$.a' WITH WRAPPER) FROM t",
    'INSERT INTO t VALUES (DEFAULT, 1)',
  ]) {
    for (const word of ['ENABLE', 'INSERT', 'PARTITION', 'OTHERS', 'OF', 'TO', 'INT', 'PLACEMENT', 'WRAPPER', 'DEFAULT']) {
      if (new RegExp(`\\b${word}\\b`).test(sql)) assert.ok(others(sql).includes(word), `${word} in ${sql}`);
    }
  }
});

test('sql names: qualified names, methods and sequence values', () => {
  assert.deepEqual(names('SELECT data.type, t.date.x, s.f(key) FROM t'), [
    'data:column', 'type:column', 't:column', 'date:column', 'x:column', 's:column', 'key:column', 't:object',
  ]);
  assert.deepEqual(names(':lt.type = 1'), ['type:column']);
  assert.deepEqual(names(':lt.DELETE(1)'), []);
  assert.deepEqual(names('SELECT s.seq.NEXTVAL FROM dummy'), ['s:object', 'seq:object', 'dummy:object']);
  assert.deepEqual(objects('SELECT s.seq.NEXTVAL, q.CURRVAL FROM dummy'), ['sequence=s.seq', 'sequence=q', 'relation=dummy']);
  // a reserved word is never a name, however it is written
  assert.deepEqual(names('select.a'), ['a:column']);
});

test('sql names: aliases with and without AS', () => {
  assert.deepEqual(names('SELECT a AS key, SUM(b) type, \'x\' date FROM t source JOIN u AS target ON 1 = 1'), [
    'a:column', 'key:alias', 'b:column', 'type:alias', 'date:alias', 't:object', 'source:alias', 'u:object', 'target:alias',
  ]);
  assert.deepEqual(names('WITH data (type) AS (SELECT a FROM t) SELECT type FROM data'), [
    'data:alias', 'type:column', 'a:column', 't:object', 'type:column', 'data:object',
  ]);
  assert.deepEqual(names('SELECT a FROM (SELECT b FROM t) AS text, :lt date'), ['a:column', 'b:column', 't:object', 'text:alias', 'date:alias']);
  // the last item, whose alias is followed by FROM
  assert.deepEqual(names('SELECT a, type t FROM u'), ['a:column', 'type:column', 't:alias', 'u:object']);
  // a word that continues the clause is no alias
  for (const sql of ['SELECT a FROM t LEFT OUTER JOIN u ON 1 = 1', 'SELECT a FROM t PARTITION (1)', 'SELECT a FROM t FOR UPDATE NOWAIT', 'SELECT a FROM t WITH HINT (NO_INLINE)']) {
    assert.deepEqual(names(sql).filter((n) => n.endsWith(':alias')), [], sql);
  }
});

test('sql names: column lists and definitions', () => {
  assert.deepEqual(names('CREATE COLUMN TABLE s.orders (key INT, date DATE, PRIMARY KEY (key, date))'), [
    's:definition', 'orders:definition', 'key:column', 'date:column', 'key:column', 'date:column',
  ]);
  assert.deepEqual(names('COLUMN TABLE "app::t" (type INT)'), ['"app::t":definition', 'type:column']);
  assert.deepEqual(names('CREATE VIEW v (type) AS SELECT a FROM t'), ['v:definition', 'type:column', 'a:column', 't:object']);
  assert.deepEqual(names('INSERT INTO log (type, date) SELECT a, b FROM t').slice(0, 3), ['log:object', 'type:column', 'date:column']);
  assert.deepEqual(names('UPDATE log SET type = 1, date = NULL WHERE key = 2'), ['log:object', 'type:column', 'date:column', 'key:column']);
  assert.deepEqual(names('CREATE INDEX i ON t (date DESC, type)'), ['i:definition', 't:object', 'date:column', 'type:column']);
  assert.deepEqual(names('CREATE TABLE t (a INT, CHECK (date > 1))').slice(-1), ['date:column']);
  // SUBSCRIPTION and USERGROUP: the grammar does not scope their names, so they are no definitions
  assert.deepEqual(names('CREATE REMOTE SUBSCRIPTION user.s ON t'), ['user:column', 's:column']);
});

test('sql names: labels, search text and call arguments', () => {
  assert.deepEqual(names("ALTER SYSTEM ALTER TABLE PLACEMENT SET (LOCATION => 'worker')"), ['LOCATION:label']);
  assert.deepEqual(names("SELECT SCORE('x' IN content EXACT SEARCH MODE 'text') FROM t"), ['content:column', 't:object']);
  assert.deepEqual(names('CALL p (result, :a, 1, f(x))').slice(0, 2), ['p:object', 'result:object']);
});

test('sql names: values, wildcards, filters and cells', () => {
  assert.deepEqual(names("INSERT INTO t VALUES (type, 'x', date)"), ['t:object', 'type:column', 'date:column']);
  assert.deepEqual(names('SELECT type.*, s.date.* FROM t'), ['type:column', 's:column', 'date:column', 't:object']);
  assert.deepEqual(names('SELECT key[1] FROM t[type < 5]'), ['key:column', 't:object', 'type:column']);
  assert.deepEqual(names('SELECT a FROM t GROUP BY GROUPING SETS ((type), (date, key))').slice(2), ['type:column', 'date:column', 'key:column']);
  assert.deepEqual(names('lt.(key, date).DELETE(1)'), ['lt:object', 'key:column', 'date:column']);
  assert.deepEqual(names('INSERT INTO :lt (key, date) VALUES (1, 2)'), ['key:column', 'date:column']);
});

test('sql names: column lists of JSON_TABLE, ROW, periods, masks and macros', () => {
  assert.deepEqual(names("SELECT a FROM JSON_TABLE(j, '$' COLUMNS (type INT PATH '$.t', key FOR ORDINALITY, NESTED PATH '$.n' COLUMNS (date DATE PATH '$.d')))"), [
    'a:column', 'type:column', 'key:column', 'date:column',
  ]);
  assert.deepEqual(names('DECLARE r ROW (key INT, date DATE)'), ['key:column', 'date:column']);
  assert.deepEqual(names('CREATE PROCEDURE p () DEFAULT SCHEMA test AS BEGIN END').slice(-1), ['test:object']);
  assert.deepEqual(names('DO BEGIN #[NO_INLINE] SELECT 1 FROM t; END').filter((x) => x.startsWith('NO_INLINE')), []);
  // a variable named like a kind of object: its type is no name
  assert.deepEqual(names('DECLARE user VARCHAR(20)').filter((x) => x.startsWith('VARCHAR')), []);
  assert.deepEqual(names('DECLARE type DATE').filter((x) => x.startsWith('DATE')), []);
  // a keyword stands before each path of an adjacency index, but not before the columns of another index
  for (const create of ['CREATE ', '']) assert.deepEqual(names(`${create}ADJACENCY INDEX i ON c (ID "id", SOURCE "a", TARGET "b", TYPE "t")`).filter((x) => /^(?:ID|SOURCE|TARGET|TYPE):/.test(x)), []);
  assert.deepEqual(names('CREATE INDEX i ON c (source, type)').filter((x) => x.endsWith(':column')), ['source:column', 'type:column']);
  assert.deepEqual(names('CREATE TABLE t (PERIOD FOR SYSTEM_TIME (date, time))'), ['t:definition', 'date:column', 'time:column']);
  assert.deepEqual(names("ALTER VIEW v ADD MASK (key USING '*')").slice(-1), ['key:column']);
  assert.deepEqual(names('CREATE VIEW v AS SELECT a FROM t WITH EXPRESSION MACROS (SUM(type) AS key)').slice(-2), ['type:column', 'key:alias']);
  assert.deepEqual(names("CREATE VIEW v COMMENT 'x' (key) (IN date DATE) AS SELECT a FROM t").slice(0, 3), ['v:definition', 'key:column', 'date:column']);
  assert.deepEqual(names('CREATE TABLE t (a INT) PARTITION BY RANGE (YEAR(date)) (PARTITION VALUES = 1)').slice(-1), ['date:column']);
});

test('sql names: the object of DDL, GRANT and trigger statements', () => {
  for (const [sql, name] of [
    ['DROP TABLE type;', 'type'], ['DROP VIEW key CASCADE;', 'key'], ['DROP TABLE IF EXISTS date;', 'date'], ['ALTER TABLE key ADD (a INT);', 'key'],
    ['SET SCHEMA text;', 'text'], ['COMMENT ON TABLE key IS NULL;', 'key'], ['RENAME TABLE a TO key;', 'key'], ['ALTER TABLE GROUP type ADD TABLE t;', 'type'], ['ALTER TABLE t DROP CONSTRAINT key;', 'key'],
    ['DROP PUBLIC SYNONYM date;', 'date'], ['GRANT SELECT ON t TO user, key;', 'key'], ['REVOKE EXECUTE ON date FROM u;', 'date'],
    ['ALTER AUDIT POLICY key DISABLE;', 'key'], ['MERGE DELTA OF key;', 'key'],
  ] as const) {
    assert.ok(names(sql).some((n) => n.startsWith(`${name}:`)), `${name} in ${sql}: ${names(sql).join(' ')}`);
  }
  assert.deepEqual(names('CREATE TRIGGER x AFTER UPDATE ON t REFERENCING NEW ROW key, OLD ROW AS date FOR EACH ROW BEGIN END'), [
    'x:definition', 't:object', 'key:alias', 'date:alias',
  ]);
  assert.deepEqual(objects('CREATE SYNONYM s FOR app.t; SELECT a FROM f(SERIES TABLE u); CREATE TABLE t (a INT)'), ['relation=app.t', 'table-function=f', 'relation=u']);
});

test('sql names: the words of a statement head are no names', () => {
  for (const [sql, word] of [
    ['ALTER TABLE t DROP REPLICA AT ALL LOCATIONS', 'AT'], ['ALTER TABLE t ALTER PRIMARY KEY INVERTED HASH', 'INVERTED'], ['ALTER INDEX i PAGE LOADABLE', 'LOADABLE'],
    ['ALTER SEQUENCE s INCREMENT BY 3', 'INCREMENT'], ['ALTER SEQUENCE s MAXVALUE 100', 'MAXVALUE'], ['ALTER WORKLOAD CLASS ALL DISABLE', 'CLASS'],
    ['ALTER SYSTEM ALTER AUDIT LOG PAGE LOADABLE', 'LOG'], ['CREATE TABLE TYPE t (a INT)', 'TYPE'], ['ALTER TABLE key ADD (a INT)', 'ADD'],
    ['SET TRANSACTION ISOLATION LEVEL READ COMMITTED', 'ISOLATION'], ['CREATE USERGROUP g DISABLE USER ADMIN', 'ADMIN'],
  ] as const) {
    assert.ok(others(sql).includes(word), `${word} in ${sql}: ${names(sql).join(' ')}`);
  }
});

test('sql names: roles, providers, restrictions and schemas of administration statements', () => {
  for (const [sql, expected] of [
    ['GRANT type, s.key TO u', ['type:object', 's:object', 'key:object', 'u:object']],
    ['GRANT EXPORT, IMPORT, ROLE ADMIN, text TO u', ['text:object', 'u:object']],
    ['GRANT SELECT, EXECUTE ON p TO u', ['p:object', 'u:object']],
    ['GRANT OPERATOR ON USERGROUP admin TO u', ['admin:object', 'u:object']],
    ['GRANT CREATE REMOTE SOURCE, CREATE SAML PROVIDER TO enable', ['enable:object']],
    ['GRANT CREATE SCHEMA TO enable', ['enable:object']],
    ['GRANT CREATE ANY ON SCHEMA date TO u', ['date:object', 'u:object']],
    ['GRANT LINKED DATABASE ON REMOTE SOURCE key TO u', ['key:object', 'u:object']],
    ['GRANT STRUCTURED PRIVILEGE type TO u', ['type:object', 'u:object']],
    ['CREATE USER u WITH IDENTITY ANY FOR SAML PROVIDER text', ['u:definition', 'text:object']],
    ['ALTER USERGROUP g DROP CONNECT RESTRICTION a, key', ['g:object', 'a:object', 'key:object']],
    ["ALTER USERGROUP g ADD CONNECT RESTRICTION (IP '1', APPLICATION DENY 'x', application APPLICATION 'x')", ['g:object', 'application:object']],
    ['ALTER USERGROUP g DROP CONNECT RESTRICTION ALL', ['g:object']],
    ['CREATE ROLE r SET ROLEGROUP type', ['r:definition', 'type:object']],
    ['ALTER USER u SET USERGROUP DEFAULT', ['u:object']],
    ['ALTER USER key DEACTIVATE USER NOW', ['key:object']],
    ['CREATE SCHEMA s OWNED BY system', ['s:definition', 'system:object']],
    ['CREATE SCHEMA SYNONYM s FOR system', ['s:object', 'system:object']],
    ['CREATE OR REPLACE SCHEMA SYNONYM type FOR system', ['type:object', 'system:object']],
    ['CONNECT system PASSWORD secret', ['system:object']],
    ['ALTER SYSTEM START KERNEL PROFILER USER system MEMORY LIMIT 1', ['system:object']],
    ["ALTER SYSTEM ALTER TABLE PLACEMENT (SCHEMA_NAME => 'S') UNSET (LOCATION)", ['SCHEMA_NAME:label', 'LOCATION:label']],
    ["BACKUP DATA FOR type USING FILE ('x')", ['type:object']],
    ['BACKUP DATA FOR FULL SYSTEM CREATE SNAPSHOT', []],
    // the words of an audit policy
    ['CREATE AUDIT POLICY p AUDITING ALL CREATE TABLE ON SCHEMA type LEVEL INFO', ['p:object', 'type:object']],
    ['CREATE AUDIT POLICY p AUDITING ALL CREATE SAML PROVIDER, DROP SAML PROVIDER LEVEL INFO', ['p:object']],
    ['CREATE AUDIT POLICY p AUDITING ALL DROP STRUCTURED PRIVILEGE LEVEL INFO', ['p:object']],
    ['CREATE AUDIT POLICY p AUDITING ALL DROP PSE LEVEL INFO TRAIL TYPE TABLE RETENTION 180', ['p:object']],
  ] as const) {
    assert.deepEqual(names(sql), expected, sql);
  }
});

test('sql names: filters, table groups, statistics, partitions and hints', () => {
  for (const [sql, expected] of [
    ['CREATE STRUCTURED FILTER f FOR SELECT ON type, s.key WHERE date = 1', ['f:object', 'type:object', 's:object', 'key:object', 'date:column']],
    ['CREATE STRUCTURED FILTER f FOR SELECT ON v CONDITION PROVIDER text', ['f:object', 'v:object', 'text:object']],
    ['CREATE STRUCTURED COLUMN MASK m FOR SELECT ON v COLUMN PROVIDER text', ['v:object', 'text:object']],
    ['ALTER VIEW v ADD STRUCTURED PRIVILEGE CHECK', ['v:object']],
    ['CREATE TABLE GROUP language ADD TABLE t, key', ['language:object', 't:object', 'key:object']],
    ['ALTER TABLE GROUP g SET MATCH SCHEMA type', ['g:object', 'type:object']],
    ['REFRESH VIEW date ANONYMIZATION', ['date:object']],
    ['REFRESH STATISTICS ON t (a) EXACT, key (type) HAVING TYPE SIMPLE', ['t:object', 'a:column', 'key:object', 'type:column']],
    ['CREATE STATISTICS ON t (a) TYPE SIMPLE REFRESH TYPE MANUAL', ['t:object', 'a:column']],
    ['ALTER TABLE t DROP PARTITION WITH NAME (key)', ['t:object', 'key:column']],
    ['CREATE TABLE t (a INT CLIENTSIDE ENCRYPTION ON WITH key RANDOM)', ['t:definition', 'a:column', 'key:object']],
    ["CREATE VIRTUAL TABLE t AT text.'/lake/' AS PARQUET", ['t:definition', 'text:object']],
    ['LOAD type (key, date); UNLOAD key PARTITION (1)', ['type:object', 'key:column', 'date:column', 'key:object']],
    ['LOAD TABLE t (a)', ['t:definition', 'a:column']],
    ['ALTER TABLE t (a INT) UNLOAD PRIORITY 5', ['t:object', 'a:column']],
    ['SELECT a FROM t WITH HINT (ROUTE_BY(type), ROUTE_TO(1))', ['a:column', 't:object', 'type:object']],
    ['CREATE VIEW v AS SELECT a FROM t WITH ASSOCIATIONS (JOIN u ON u.a = a WITH DEFAULT FILTER type = 1 AND key > 2, JOIN w ON w.a = a)',
      ['v:definition', 'a:column', 't:object', 'u:object', 'u:column', 'a:column', 'a:column', 'type:column', 'key:column', 'w:object', 'w:column', 'a:column', 'a:column']],
  ] as const) {
    assert.deepEqual(names(sql), expected, sql);
  }
  assert.deepEqual(objects('REFRESH STATISTICS ON t (a), s.u (b)'), ['relation=t', 'relation=s.u']);
});

test('sql names: search lists, grouping sets with options, MAP_MERGE and MAP_REDUCE', () => {
  for (const [sql, expected] of [
    ["SELECT GROUP_SCORE('x' IN (text FUZZY MINIMAL SCORE 0.7, key EXACT)) FROM t", ['text:column', 'key:column', 't:object']],
    ['SELECT a FROM t GROUP BY GROUPING SETS BEST 3 LIMIT 2 WITH TOTAL ((type), (b)), key ORDER BY date', ['a:column', 't:object', 'type:column', 'b:column', 'key:column', 'date:column']],
    ['SELECT a FROM t GROUP BY GROUPING SETS STRUCTURED RESULT WITH OVERVIEW PREFIX #p ((type))', ['a:column', 't:object', 'type:column']],
    ['n = :lt.SEARCH((key, date), (1, 2))', ['key:column', 'date:column']],
    ['n = :lt.SEARCH(key, 1)', ['key:column']],
    ['x = MAP_MERGE(:lt, type(:lt.a))', ['type:object', 'a:column']],
    ['x = MAP_REDUCE(:lt, type(:lt.a) GROUP BY day, date AS key, s.text(key.day, key, :n))',
      ['type:object', 'a:column', 'day:column', 'date:column', 'key:alias', 's:object', 'text:object', 'key:column', 'day:column', 'key:alias']],
    ['x = MAP_REDUCE(:lt, type(', ['type:object']],
    ['SELECT a FROM t WHERE b = 1 AND NOT offset = 0', ['a:column', 't:object', 'b:column', 'offset:column']],
  ] as const) {
    assert.deepEqual(names(sql), expected, sql);
  }
});

test('sql names: block labels, cursors and the members of a library', () => {
  assert.deepEqual(names('key: BEGIN a = 1; END key;'), ['key:label', 'key:label']);
  assert.deepEqual(names('UPDATE t SET a = 1 WHERE CURRENT OF type').slice(-1), ['type:object']);
  assert.deepEqual(names('a = date:x').slice(0, 1), ['date:object']);
  for (const text of ['a = date: x', 'a = date : x', 'a = :b + date: x']) assert.deepEqual(names(text).filter((n) => /^(?:date|x):/.test(n)), ['date:object', 'x:object'], text);
  assert.deepEqual(names('CREATE LIBRARY l AS BEGIN PUBLIC VARIABLE key INT = 1; PRIVATE PROCEDURE type () AS BEGIN END; END').slice(-2), ['key:object', 'type:object']);
});

test('sql names: object references, one per name', () => {
  assert.deepEqual(objects('SELECT a FROM s.orders o,\n "S"."app::items" i, tf(1) JOIN\n  u ON 1 = 1'), [
    'relation=s.orders', 'relation="S"."app::items"', 'table-function=tf', 'relation=u',
  ]);
  assert.deepEqual(objects('SELECT a FROM app::orders'), ['relation=app::orders']);
  assert.deepEqual(objects('UPDATE t SET a = u.a FROM t, u'), ['relation=t', 'relation=t', 'relation=u']);
  assert.deepEqual(objects('DELETE FROM t; TRUNCATE TABLE u; UPSERT v (a) VALUES (1)'), ['relation=t', 'relation=u', 'relation=v']);
  assert.deepEqual(objects("CREATE TABLE a LIKE b; EXPORT INTO 'x' FROM c; CREATE TABLE d (e INT REFERENCES f (g))"), ['relation=b', 'relation=c', 'relation=f']);
  assert.deepEqual(objects('CREATE TRIGGER tr AFTER INSERT ON t FOR EACH ROW BEGIN END; GRANT SELECT ON u TO x'), ['relation=t', 'relation=u']);
  assert.deepEqual(objects('SELECT a FROM HIERARCHY_ANCESTORS_AGGREGATE (SOURCE h JOIN t ON h.a = t.a)'), ['relation=h', 'relation=t']);
  assert.deepEqual(objects("SELECT a FROM TM_GET_RELATED_TERMS (TERM 'x' SEARCH NEAREST NEIGHBORS 9 c FROM t RETURN TOP 5)"), ['relation=t']);
  assert.deepEqual(objects('CREATE VIEW v AS SELECT a FROM t WITH ASSOCIATIONS (MANY TO ONE JOIN u AS x ON x.a = a)'), ['relation=t', 'relation=u']);
  assert.deepEqual(objects('CALL s.p (1); USING demo.lib AS l;'), ['procedure=s.p', 'library=demo.lib']);
  assert.deepEqual(objects('CALL lib: p (1); SELECT a FROM lib: f(1) AS b, t'), ['relation=t']);
  assert.deepEqual(objects('WITH c AS (SELECT a FROM t) SELECT a FROM c; SELECT a FROM c'), ['relation=t', 'query=c', 'relation=c']);
});

test('sql names: each association of a list starts at its cardinality, JOIN or name', () => {
  const two = 'MANY TO ONE JOIN u AS x ON x.a = a, ONE TO MANY JOIN s.w y ON y.b = a';
  for (const [sql, before] of [
    [`CREATE TABLE t (a INT) WITH ASSOCIATIONS (${two})`, []],
    [`CREATE VIEW v AS SELECT a FROM t WITH ASSOCIATIONS (${two})`, ['relation=t']],
    [`ALTER VIEW v AS SELECT a FROM t, r WITH ASSOCIATIONS (${two})`, ['relation=t', 'relation=r']],
  ] as const) {
    assert.deepEqual(objects(sql), [...before, 'relation=u', 'relation=s.w'], sql);
    assert.deepEqual(names(sql).filter((n) => /^(?:MANY|TO|ONE|JOIN):/.test(n)), [], sql);
    assert.deepEqual(names(sql).filter((n) => /^[xy]:alias$/.test(n)), ['x:alias', 'y:alias'], sql);
  }
  // without a cardinality, after a default filter and after a call with a comma
  assert.deepEqual(objects('CREATE TABLE t (a INT) WITH ASSOCIATIONS (JOIN u AS x ON x.a = a WITH DEFAULT FILTER b < 3, JOIN w AS y ON y.b = MOD(a, 2), MANY TO MANY JOIN z ON z.a = a)'), [
    'relation=u', 'relation=w', 'relation=z',
  ]);
  // associations that the view passes on name no table
  const passed = 'CREATE VIEW v AS SELECT a FROM t WITH ASSOCIATIONS (type, t.key AS date, s.t.x, MANY TO ONE JOIN u AS n ON n.a = a, t.text)';
  assert.deepEqual(objects(passed), ['relation=t', 'relation=u']);
  assert.deepEqual(names(passed).slice(3), [
    'type:column', 't:column', 'key:column', 'date:alias', 's:column', 't:column', 'x:column', 'u:object', 'n:alias', 'n:column', 'a:column', 'a:column', 't:column', 'text:column',
  ]);
  // an association named like a cardinality
  assert.deepEqual(names('CREATE VIEW v AS SELECT a FROM t WITH ASSOCIATIONS (one, many AS x)').slice(3), ['one:column', 'many:column', 'x:alias']);
  // a list that is still being typed
  assert.deepEqual(objects('CREATE VIEW v AS SELECT a FROM t WITH ASSOCIATIONS (JOIN u AS x ON x.a = a, MANY'), ['relation=t', 'relation=u']);
  // after the list, and a WITH query of that name
  assert.deepEqual(objects('CREATE TABLE t (a INT) WITH ASSOCIATIONS (JOIN u ON u.a = a, JOIN w ON w.a = a); SELECT a FROM b, c'), ['relation=u', 'relation=w', 'relation=b', 'relation=c']);
  assert.deepEqual(objects('WITH associations (a, b) AS (SELECT a, b FROM t, u) SELECT a FROM associations, w'), ['relation=t', 'relation=u', 'query=associations', 'relation=w']);
});

test('sql names: no object where FROM, JOIN and ON mean something else, and none for built-in objects', () => {
  for (const sql of [
    'SELECT EXTRACT(YEAR FROM d), TRIM(LEADING 0 FROM a)',
    'SELECT a WHERE a IS DISTINCT FROM b',
    "IMPORT FROM CSV FILE 'x' INTO t",
    'REVOKE SELECT ON SCHEMA s FROM u',
    'GRANT SELECT ON SCHEMA s TO u',
    'CREATE TABLE t (a INT) WITH SCHEMA FLEXIBILITY (RECLAIM ON)',
    'SELECT a FROM JSON_TABLE(j, \'$\' COLUMNS (a INT PATH \'$.a\'))',
    'SELECT a FROM HIERARCHY (SOURCE (SELECT 1 AS node_id))',
    'USING SQLSCRIPT_PRINT AS p;',
    'CALL SPARQL_EXECUTE(\'x\', \'\', ?, ?)',
    'CALL lib:member(1)',
    'CALL "LIB":member(1)',
    'SELECT a FROM :lt',
    'CREATE VIRTUAL PROCEDURE p () AS BEGIN CALL DATABASE PROCEDURE END',
  ]) {
    assert.deepEqual(objects(sql).filter((o) => o !== 'relation=t'), [], sql);
  }
});

test('sql names: an incomplete statement is read as far as it goes', () => {
  assert.deepEqual(names('SELECT type, date'), ['type:column', 'date:column']);
  assert.deepEqual(names('SELECT a FROM t WHERE (date = 1 AND (type'), ['a:column', 't:object', 'date:column', 'type:column']);
  assert.deepEqual(names('INSERT INTO t (type, date'), ['t:object', 'type:column', 'date:column']);
  assert.deepEqual(names(')) ; SELECT key FROM'), ['key:column']);
  assert.deepEqual(names(''), []);
});

test('sql names: ONE, MANY and EXACT are columns and aliases, but no part of a cardinality is', () => {
  const names = (sql: string): string[] => [...sqlNameStarts(sql)].sort((a, b) => a - b).map((at) => /^\w+/.exec(sql.slice(at))![0]);
  for (const cardinality of ['EXACT ONE TO MANY', 'ONE TO EXACT ONE', 'MANY TO ONE', 'LEFT OUTER EXACT ONE TO ONE']) {
    assert.deepEqual(names(`SELECT a FROM t ${cardinality} JOIN u ON b = c;`), ['a', 't', 'u', 'b', 'c'], cardinality);
    for (const alias of ['one', 'many', 'exact']) {
      if (alias === 'exact' && cardinality.startsWith('ONE')) continue; // `EXACT ONE TO` is one side
      assert.deepEqual(names(`SELECT a FROM t ${alias} ${cardinality} JOIN u ON b = c;`), ['a', 't', alias, 'u', 'b', 'c'], `${alias} ${cardinality}`);
    }
  }
  assert.deepEqual(names('SELECT 1 one, many FROM t exact JOIN u ONE ON b = many;'), ['one', 'many', 't', 'exact', 'u', 'ONE', 'b', 'many']);
});

test('sql names: the conditions, columns, tables and alias of a CASE JOIN', () => {
  const join = "SELECT p.id, key.text FROM parcels p LEFT OUTER MANY TO ONE CASE JOIN WHEN type = 'A' THEN RETURN (text, date) FROM s.depots ON p.a = depots.id WHEN p.b = 1 THEN RETURN text, date FROM hubs source ON source.id = p.a";
  const tables = ['relation=parcels', 'relation=s.depots', 'relation=hubs'];
  for (const end of [' END AS key', ' END key', ' ELSE RETURN (text, date) FROM places ON p.a = places.id END key']) {
    const more = end.includes('ELSE') ? [...tables, 'relation=places'] : tables;
    assert.deepEqual(objects(`${join}${end}`), more);
    assert.deepEqual(objects(`${join}${end} JOIN u ON u.a = key.text WHERE type = 1`), [...more, 'relation=u']);
    assert.deepEqual(names(`${join}${end}`).slice(-1), ['key:alias']);
    assert.deepEqual(names(`${join}${end} WHERE type = 1`).slice(-2), ['key:alias', 'type:column']);
    // the alias of a branch's table, and the columns of the select list and the branches
    const found = names(`${join}${end};`);
    assert.ok(found.includes('source:alias') && found.includes('key:alias'), found.join());
    assert.equal(found.filter((n) => n === 'text:column').length, more.length, found.join());
    assert.equal(found.filter((n) => n === 'date:column').length, more.length - 1, found.join());
  }
  // no alias, a CASE expression in a condition, and a join in a subquery
  assert.deepEqual(others(`${join} END WHERE type = 1`).includes('TYPE'), false);
  assert.deepEqual(names(`${join} END ORDER BY date`).slice(-1), ['date:column']);
  assert.deepEqual(objects('SELECT 1 FROM p MANY TO ONE CASE JOIN WHEN CASE WHEN a = 1 THEN b ELSE c END = 2 THEN RETURN (d) FROM t ON CASE WHEN t.a = 1 THEN 2 END = p.a END k, u'), ['relation=p', 'relation=t', 'relation=u']);
  assert.deepEqual(objects(`SELECT 1 FROM (${join} END key) x, u`), [...tables, 'relation=u']);
});
