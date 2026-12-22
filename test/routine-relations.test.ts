/**
 * Relations of procedures, functions and libraries in the workspace schema index: what a body reads, writes and calls,
 * and their resolution to indexed objects.
 * Spec: docs/specs/diagnostics/workspace-index.md §2.14, §3.4.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex, type FileSchemaContent, type IndexedObject, type IndexedRelation } from '../src/analyzer/schema-index';
import { systemViewReader } from '../src/sql/object-intellisense';

const content = (languageId: string, text: string, path = `x.${languageId}`): FileSchemaContent =>
  extractSchemaContent({ text, languageId, file: `mem://ws/${path}`, root: 'mem://ws', path });
const objectOf = (languageId: string, text: string): IndexedObject => content(languageId, text).objects[0];

const target = (r: IndexedRelation): string => (r.target.schema !== undefined ? `${r.target.schema}.` : '') + r.target.name;
const list = (o: IndexedObject): string[] => (o.relations ?? []).map((r) => `${r.kind} ${target(r)}`);
/** `<kind> <target>` of each relation of a routine or library. */
const uses = (languageId: string, text: string): string[] => list(objectOf(languageId, text));

const procedure = (body: string): string => `PROCEDURE p (IN a INTEGER) AS\nBEGIN\n${body}\nEND`;
/** The relations of a procedure with the statements `body`. */
const inBody = (body: string): string[] => uses('hdbprocedure', procedure(body));
/** The text of the file that each relation covers. */
const covered = (languageId: string, text: string): string[] => (objectOf(languageId, text).relations ?? []).map((r) => text.slice(r.start, r.end));

/** An index of `files`: name -> text; the ending is the language. */
function indexOf(files: Record<string, string>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [path, text] of Object.entries(files)) {
    const suffix = path.split('.').pop()!;
    index.set(`mem://ws/${path}`, content(suffix === 'sql' ? 'hanasql' : suffix, text, path));
  }
  return index;
}

/** `<source> <kind> <target> [via <synonyms>] [uncertain]`; a target outside the index as `external <written>`. */
const resolved = (index: SchemaIndex): string[] =>
  index.relations().map(
    ({ relation, source, target: to, via, uncertain }) =>
      `${source?.name} ${relation.kind} ${to?.name ?? `external ${relation.written}`}` +
      (via.length > 0 ? ` via ${via.map((s) => s.name).join(', ')}` : '') +
      (uncertain ? ' uncertain' : '')
  );

test('reads: the objects of a query at every level', () => {
  assert.deepEqual(inBody('lt = SELECT * FROM orders AS o LEFT JOIN sales.customers c ON c.id = o.cid, "app::regions";'), [
    'reads ORDERS', 'reads SALES.CUSTOMERS', 'reads app::regions',
  ]);
  assert.deepEqual(inBody('SELECT (SELECT MAX(x) FROM t1) INTO a FROM (SELECT * FROM t2 UNION SELECT * FROM t3) WHERE b IN (SELECT b FROM t4);'), [
    'reads T1', 'reads T2', 'reads T3', 'reads T4',
  ]);
  assert.deepEqual(inBody('DECLARE CURSOR c FOR SELECT * FROM orders; IF EXISTS (SELECT 1 FROM items) THEN a = 1; END IF;'), ['reads ORDERS', 'reads ITEMS']);
  assert.deepEqual(inBody('SELECT * FROM HIERARCHY (SOURCE (SELECT id AS node_id FROM tree));'), ['reads TREE']);
  assert.deepEqual(uses('hdbfunction', 'FUNCTION f () RETURNS TABLE (a INTEGER) AS BEGIN RETURN SELECT a FROM t; END'), ['reads T']);
  assert.deepEqual(uses('hdbfunction', 'FUNCTION f () RETURNS r INTEGER AS BEGIN SELECT MAX(a) INTO r FROM t; END'), ['reads T']);
});

test('writes: the table that each statement changes', () => {
  assert.deepEqual(inBody('INSERT INTO t VALUES (1);'), ['writes T']);
  assert.deepEqual(inBody('INSERT INTO t (a) SELECT a FROM u;'), ['writes T', 'reads U']);
  assert.deepEqual(inBody('UPDATE t SET b = 1;'), ['writes T']);
  assert.deepEqual(inBody('UPDATE TOP 5 t SET b = (SELECT MAX(b) FROM u);'), ['writes T', 'reads U']);
  assert.deepEqual(inBody('DELETE FROM t WHERE b = 1;'), ['writes T']);
  assert.deepEqual(inBody('UPSERT t VALUES (1) WITH PRIMARY KEY;'), ['writes T']);
  assert.deepEqual(inBody('REPLACE t SELECT * FROM u;'), ['writes T', 'reads U']);
  assert.deepEqual(inBody('TRUNCATE TABLE t;'), ['writes T']);
  assert.deepEqual(inBody('MERGE INTO t USING u ON t.a = u.a WHEN MATCHED THEN UPDATE SET t.b = u.b WHEN NOT MATCHED THEN INSERT VALUES (u.a, u.b);'), ['writes T', 'reads U']);
  assert.deepEqual(inBody('MERGE INTO t USING (SELECT a FROM u JOIN v ON u.x = v.x) AS q ON t.a = q.a WHEN MATCHED THEN DELETE;'), ['writes T', 'reads U', 'reads V']);
  // in a nested block, a handler and a loop
  assert.deepEqual(inBody('DECLARE EXIT HANDLER FOR SQLEXCEPTION INSERT INTO errors VALUES (1); BEGIN AUTONOMOUS TRANSACTION UPDATE log SET n = 1; END; WHILE a < 3 DO DELETE FROM t; END WHILE;'), [
    'writes ERRORS', 'writes LOG', 'writes T',
  ]);
});

test('writes: UPDATE names its table by the alias of the FROM clause', () => {
  const text = procedure('UPDATE o SET b = 1 FROM sales.orders AS o, items i WHERE i.id = o.id;');
  assert.deepEqual(uses('hdbprocedure', text), ['writes SALES.ORDERS', 'reads SALES.ORDERS', 'reads ITEMS']);
  assert.deepEqual(covered('hdbprocedure', text), ['o', 'sales.orders', 'items']);
  assert.equal(objectOf('hdbprocedure', text).relations![0].written, 'sales.orders');
  // an alias of a subquery is none of the changed table
  assert.deepEqual(inBody('UPDATE orders SET b = (SELECT MAX(b) FROM items AS orders);'), ['writes ORDERS', 'reads ITEMS']);
});

test('one relation per kind, at the first place', () => {
  const text = procedure('SELECT * FROM orders; INSERT INTO orders SELECT * FROM ORDERS; DELETE FROM "ORDERS"; CALL q(); CALL q();');
  assert.deepEqual(uses('hdbprocedure', text), ['reads ORDERS', 'writes ORDERS', 'calls Q']);
  const [first, second] = objectOf('hdbprocedure', text).relations!;
  assert.equal(first.start, text.indexOf('orders'));
  assert.equal(second.start, text.indexOf('orders', text.indexOf('INSERT')));
  assert.deepEqual(Object.keys(first).sort(), ['end', 'kind', 'start', 'target', 'written']);
});

test('no relation: table variables, WITH names, temporary tables, parameters and variables', () => {
  assert.deepEqual(inBody('lt = SELECT * FROM :a; SELECT * FROM :lt; INSERT INTO :lt VALUES (1);'), []);
  assert.deepEqual(inBody('WITH q AS (SELECT * FROM t) SELECT * FROM q JOIN q AS q2 ON 1 = 1;'), ['reads T']);
  assert.deepEqual(inBody('WITH t AS (SELECT * FROM t) SELECT * FROM t;'), ['reads T'], 'the table in the query of the same name');
  assert.deepEqual(inBody('INSERT INTO #work SELECT * FROM t; SELECT * FROM #work;'), ['reads T']);
  assert.deepEqual(inBody('DECLARE arr INTEGER ARRAY; DECLARE x INTEGER = :arr[1] + CARDINALITY(:arr); arr[2] = 1;'), []);
  // without `:` the name is the database table
  assert.deepEqual(inBody('orders = SELECT 1 AS a FROM t; SELECT * FROM orders;'), ['reads T', 'reads ORDERS']);
});

test('no relation: other statements, built-in objects and words of the grammar', () => {
  assert.deepEqual(inBody('LOCK TABLE t IN EXCLUSIVE MODE; ALTER TABLE t ADD (b INTEGER); COMMIT;'), []);
  assert.deepEqual(inBody("DECLARE v tt; DECLARE w TABLE LIKE t; DECLARE x NVARCHAR(10) = SUBSTR(TO_NVARCHAR(:a), 1, 2) || COALESCE(:a, 1);"), []);
  assert.deepEqual(inBody("USING SQLSCRIPT_STRING AS s; a = s:split('a,b', ','); CALL SQLSCRIPT_SYNC:SLEEP_SECONDS(1);"), []);
  assert.deepEqual(inBody('@pushscope(@AnalyzerSuppress(\'X\')) SELECT SHAPE.ST_Area() FROM t WITH HINT (RESULT_LAG(\'r\', 10)); @popscope() a = 1;'), ['reads T']);
  assert.deepEqual(inBody('SELECT * FROM SERIES_GENERATE_INTEGER(1, 0, 10); SELECT * FROM JSON_TABLE(:a, \'$\' COLUMNS (b INTEGER PATH \'$.b\'));'), []);
  assert.deepEqual(inBody('SELECT a FROM t TABLESAMPLE SYSTEM (10) GROUP BY GROUPING SETS ((a), (b)); SELECT a FROM t WHERE CONTAINS(a, \'x\', FUZZY(0.8), WEIGHT(0.5)) AND f(1) = 1;'), ['reads T', 'calls F']);
  assert.deepEqual(inBody("SELECT ST_PointFromGeoHash('u33') FROM t WHERE CONTAINS((a, b), pick(1)) AND f(1) = 1;"), ['reads T', 'calls PICK', 'calls F']);
  assert.deepEqual(inBody('CREATE COLUMN TABLE #w (a INTEGER, PRIMARY KEY (a)) PARTITION BY HASH (a) PARTITIONS 4; CREATE INDEX i ON #w (a);'), []);
  assert.deepEqual(inBody("ALTER TABLE t PARTITION BY RANGE (a) (USING DEFAULT STORAGE (PARTITION 1 <= VALUES < 5)); CREATE VIEW v AS SELECT a FROM t WITH DEFAULT MASK (a USING 'x');"), ['reads T']);
  assert.deepEqual(inBody("-- CALL q();\n/* FROM t */ a = 'SELECT * FROM t';"), []);
});

test('calls: procedures and user-defined functions', () => {
  assert.deepEqual(inBody('CALL q(:a); CALL sales."app::run"(a => 1);'), ['calls Q', 'calls SALES.app::run']);
  assert.deepEqual(inBody('a = rate(:a) + sales.fee(1); SELECT tax(b) FROM t WHERE "app::ok"(b) = 1;'), ['calls RATE', 'calls SALES.FEE', 'calls TAX', 'reads T', 'calls app::ok']);
  assert.deepEqual(inBody('DECLARE x INTEGER DEFAULT f1(1); IF f2(1) = 1 AND NOT f3(1) = 2 THEN a = CASE WHEN f4(1) = 1 THEN f5(1) ELSE f6(1) END; END IF; x = -f7(f8(2));'), [
    'calls F1', 'calls F2', 'calls F3', 'calls F4', 'calls F5', 'calls F6', 'calls F7', 'calls F8',
  ]);
  assert.deepEqual(uses('hdbfunction', 'FUNCTION f () RETURNS INTEGER AS BEGIN RETURN g(1); END'), ['calls G']);
  assert.deepEqual(inBody('SELECT * FROM lines_of(1);'), ['reads LINES_OF', 'calls LINES_OF']);
  assert.deepEqual(inBody("SELECT * FROM cv('PLACEHOLDER' = ('$$P$$', '1')); SELECT * FROM cw(PLACEHOLDER.\"$$P$$\" => :a);"), ['reads CV', 'reads CW'], 'views with parameters');
  assert.deepEqual(inBody('CALL p(:a);'), ['calls P'], 'the routine itself');
});

test('calls: a library member is a call of the library', () => {
  const text = procedure('USING "app::tools" AS t; CALL t:run(1); a = util:next(1); a = "x.y::lib":go();');
  assert.deepEqual(uses('hdbprocedure', text), ['calls app::tools', 'calls UTIL', 'calls x.y::lib']);
  assert.deepEqual(covered('hdbprocedure', text), ['t', 'util', '"x.y::lib"']);
  assert.equal(objectOf('hdbprocedure', text).relations![0].written, '"app::tools"');
  assert.deepEqual(inBody('a = util:limit;'), [], 'a variable of a library');
});

test('a library has the relations of its members, without the calls between them', () => {
  const library = `LIBRARY tools AS
BEGIN
  PUBLIC VARIABLE top INTEGER = 10;
  PRIVATE FUNCTION half (IN v INTEGER) RETURNS r INTEGER AS BEGIN r = :v / 2; END;
  PUBLIC FUNCTION open_lines () RETURNS tt_lines AS BEGIN RETURN SELECT * FROM lines; END;
  PUBLIC PROCEDURE run (IN it tt_orders) AS
  BEGIN
    DECLARE x INTEGER = half(4) + outside(1);
    CALL tools:run(:it);
    INSERT INTO log SELECT * FROM :it;
  END;
END`;
  assert.deepEqual(uses('hdblibrary', library), ['parameter-type TT_LINES', 'reads LINES', 'parameter-type TT_ORDERS', 'calls OUTSIDE', 'writes LOG']);
});

test('parameter types: table types, TABLE LIKE and the returned table', () => {
  assert.deepEqual(uses('hdbprocedure', 'PROCEDURE p (IN a tt_in, OUT b sales."app::tt", INOUT c TABLE LIKE orders, d NVARCHAR(10), e TABLE (x INTEGER), f tt_in) AS BEGIN END'), [
    'parameter-type TT_IN', 'parameter-type SALES.app::tt', 'parameter-type ORDERS',
  ]);
  assert.deepEqual(uses('hdbfunction', 'FUNCTION f (a tt_in) RETURNS tt_out AS BEGIN RETURN SELECT * FROM :a; END'), ['parameter-type TT_IN', 'parameter-type TT_OUT']);
  assert.deepEqual(uses('hdbprocedure', 'PROCEDURE p (IN a INTEGER, OUT b DECIMAL(5, 2), IN c ST_GEOMETRY) AS BEGIN END'), []);
});

test('sequences', () => {
  assert.deepEqual(inBody('INSERT INTO t VALUES (ids.NEXTVAL); SELECT sales."s.x::ids".CURRVAL INTO a FROM t;'), [
    'writes T', 'uses-sequence IDS', 'uses-sequence SALES.s.x::ids', 'reads T',
  ]);
  assert.deepEqual(inBody('SELECT o.id FROM t AS o;'), ['reads T']);
});

test('dynamic SQL: static text is read, built text marks the routine', () => {
  const text = procedure("EXEC 'INSERT INTO t SELECT * ' || 'FROM u'; EXECUTE IMMEDIATE 'CALL \"it''s\"()';");
  const routine = objectOf('hdbprocedure', text);
  assert.deepEqual(list(routine), ['writes T', 'reads U', "calls it's"]);
  assert.deepEqual(covered('hdbprocedure', text), ['t', 'u', "\"it''s\""]);
  assert.equal(routine.dynamicSql, undefined);
  for (const built of ["EXEC 'DROP TABLE t' || :a;", 'EXECUTE IMMEDIATE :a;', 'EXEC a;', "IF a = 1 THEN EXEC 'SELECT * FROM ' || t; END IF;"]) {
    const o = objectOf('hdbprocedure', procedure(`SELECT * FROM r; ${built}`));
    assert.equal(o.dynamicSql, true, built);
    assert.deepEqual(list(o), ['reads R'], built);
  }
  assert.equal(objectOf('hdblibrary', 'LIBRARY l AS BEGIN PUBLIC PROCEDURE q (IN a NCLOB) AS BEGIN EXEC :a; END; END').dynamicSql, true);
});

test('the declarations before BEGIN belong to the body; a body in another language does not', () => {
  assert.deepEqual(uses('hdbprocedure', 'PROCEDURE p () AS\n  CURSOR c FOR SELECT * FROM t;\nBEGIN SELECT * FROM u; END'), ['reads T', 'reads U']);
  assert.deepEqual(uses('hdbprocedure', 'PROCEDURE p (IN a tt_in, OUT b tt_out) LANGUAGE RLANG AS\nBEGIN\n  b <- merge(a, load("from t"))\nEND'), ['parameter-type TT_IN', 'parameter-type TT_OUT']);
  assert.deepEqual(uses('hdbprocedure', 'PROCEDURE p (IN a tt_in) LANGUAGE LLANG AS BEGIN export Void main() { f(1); } END'), ['parameter-type TT_IN']);
});

test('scripts: the routines of an .sql file, with offsets in the script', () => {
  const text = `CREATE TABLE t (a INTEGER);
CREATE PROCEDURE p (IN x tt) AS BEGIN INSERT INTO t SELECT * FROM :x; END;
CREATE OR REPLACE FUNCTION f () RETURNS TABLE (a INTEGER) AS BEGIN RETURN SELECT a FROM t; END;
SELECT * FROM outside;`;
  const objects = content('hanasql', text).objects;
  assert.deepEqual(objects.map((o) => [o.name, list(o)]), [['T', []], ['P', ['parameter-type TT', 'writes T']], ['F', ['reads T']]]);
  const [read] = objects[2].relations!;
  assert.equal(text.slice(read.start, read.end), 't');
  assert.equal(read.start, text.lastIndexOf('FROM t') + 5);
});

test('incomplete bodies are read as far as they go', () => {
  assert.deepEqual(inBody('INSERT INTO t SELECT * FROM'), ['writes T']);
  assert.deepEqual(uses('hdbprocedure', 'PROCEDURE p (IN a tt'), []);
  for (const text of ['PROCEDURE p () AS BEGIN CALL', 'PROCEDURE p () AS BEGIN UPDATE', 'PROCEDURE p () AS BEGIN EXEC', 'PROCEDURE p () AS BEGIN USING l AS', 'PROCEDURE p () AS BEGIN f(', "PROCEDURE p () AS BEGIN SELECT 1 FROM t WHERE CONTAINS(a, 'x', FUZZY("]) {
    assert.doesNotThrow(() => content('hdbprocedure', text), text);
  }
});

test('resolution: objects of the index, synonyms, system views and unknown names', () => {
  const index = indexOf({
    'orders.hdbtable': 'COLUMN TABLE orders (id INTEGER PRIMARY KEY)',
    's.hdbsynonym': '{ "ORDERS_SYN": { "target": { "object": "ORDERS" } }, "EXT": { "target": { "object": "T", "schema": "ERP" } } }',
    'ids.hdbsequence': 'SEQUENCE ids START WITH 1',
    'tt.hdbtabletype': 'TYPE tt AS TABLE (id INTEGER)',
    'tools.hdblibrary': 'LIBRARY tools AS BEGIN PUBLIC PROCEDURE run () AS BEGIN END; END',
    'q.hdbprocedure': 'PROCEDURE q (IN it tt) AS BEGIN END',
    'p.hdbprocedure': `PROCEDURE p () AS BEGIN
      INSERT INTO orders_syn SELECT ids.NEXTVAL FROM dummy; SELECT * FROM ext; SELECT * FROM sys.tables; SELECT * FROM lost;
      CALL q(:x); CALL tools:run(); CALL gone(); CALL orders(); INSERT INTO q VALUES (1); END`,
  });
  const relations = index.relations().filter((r) => r.source?.name === 'P');
  assert.deepEqual(resolved(index), [
    'Q parameter-type TT',
    'P writes ORDERS via ORDERS_SYN',
    'P uses-sequence IDS',
    'P reads external dummy',
    'P reads EXT',
    'P reads external sys.tables',
    'P reads external lost',
    'P calls Q',
    'P calls TOOLS',
    'P calls external gone',
    'P writes external q',
  ]);
  index.useSystemViews(systemViewReader(['cloud'], 'all'));
  const system = relations.filter((r) => !r.target && index.systemView(r.relation.target)).map((r) => r.relation.written);
  assert.deepEqual(system, ['dummy', 'sys.tables']);
});

test('resolution: a view with parameters after FROM is read, not called', () => {
  const index = indexOf({
    'v.hdbview': 'VIEW v (IN a INTEGER) AS SELECT 1 AS b FROM t',
    'f.hdbfunction': 'FUNCTION f (a INTEGER) RETURNS TABLE (b INTEGER) AS BEGIN RETURN SELECT 1 AS b FROM t; END',
    'p.hdbprocedure': 'PROCEDURE p () AS BEGIN SELECT * FROM v(1); SELECT * FROM f(1); SELECT * FROM lost(1); END',
  });
  assert.deepEqual(resolved(index).filter((r) => r.startsWith('P')), ['P reads V', 'P reads F', 'P calls F', 'P reads external lost', 'P calls external lost']);
});

test('resolution: several different objects of one name are uncertain', () => {
  const table = (columns: string): string => `COLUMN TABLE t (${columns})`;
  const body = 'PROCEDURE p () AS BEGIN SELECT * FROM t; END';
  assert.deepEqual(resolved(indexOf({ 'a/t.hdbtable': table('a INTEGER'), 'b/t.hdbtable': table('b INTEGER'), 'p.hdbprocedure': body })), ['P reads T uncertain']);
  assert.deepEqual(resolved(indexOf({ 'a/t.hdbtable': table('a INTEGER'), 'b/t.hdbtable': table('a INTEGER'), 'p.hdbprocedure': body })), ['P reads T']);
  const both = indexOf({ 'a/q.hdbprocedure': 'PROCEDURE q (IN a INTEGER) AS BEGIN END', 'b/q.hdbprocedure': 'PROCEDURE q () AS BEGIN END', 'p.hdbprocedure': 'PROCEDURE p () AS BEGIN CALL q(); END' });
  assert.deepEqual(resolved(both), ['P calls Q uncertain']);
});

test('the relations of routines change no signature and join no tables', () => {
  const before = content('hdbprocedure', procedure('SELECT * FROM t;'));
  const after = content('hdbprocedure', procedure("INSERT INTO u VALUES (1); CALL q(); EXEC 'x' || :a;"));
  assert.deepEqual([...changedSignatureNames(before, after)], []);
  const index = indexOf({ 't.hdbtable': 'COLUMN TABLE t (a INTEGER)', 'p.hdbprocedure': procedure('SELECT * FROM t;') });
  assert.deepEqual(index.objects().map((o) => index.relationsOf(o).length), [0, 0]);
  assert.deepEqual(index.relations(new Set(['view-source'])), []);
  assert.equal(index.relations(new Set(['reads'])).length, 1);
});
