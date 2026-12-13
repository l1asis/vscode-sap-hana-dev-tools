/**
 * The names of a SQL text: columns, aliases, labels and database objects by their position (src/analyzer/sql-names.ts).
 * Spec: docs/specs/grammars/sql-sqlscript.md §3.4.6, §3.4.7.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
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
  assert.deepEqual(names("ALTER SYSTEM ALTER TABLE PLACEMENT SET (LOCATION => 'worker')"), ['LOCATION:parameter']);
  assert.deepEqual(names("SELECT SCORE('x' IN content EXACT SEARCH MODE 'text') FROM t"), ['content:column', 't:object']);
  assert.deepEqual(names('CALL p (result, :a, 1, f(x))').slice(0, 2), ['p:object', 'result:object']);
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
  assert.deepEqual(objects('SELECT a FROM HIERARCHY_ANCESTORS_AGGREGATE (SOURCE h JOIN t ON h.a = t.a)'), ['relation=t']);
  assert.deepEqual(objects("SELECT a FROM TM_GET_RELATED_TERMS (TERM 'x' SEARCH NEAREST NEIGHBORS 9 c FROM t RETURN TOP 5)"), ['relation=t']);
  assert.deepEqual(objects('CREATE VIEW v AS SELECT a FROM t WITH ASSOCIATIONS (MANY TO ONE JOIN u AS x ON x.a = a)'), ['relation=t', 'relation=u']);
  assert.deepEqual(objects('CALL s.p (1); USING demo.lib AS l;'), ['procedure=s.p', 'library=demo.lib']);
  assert.deepEqual(objects('WITH c AS (SELECT a FROM t) SELECT a FROM c; SELECT a FROM c'), ['relation=t', 'query=c', 'relation=c']);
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
