/**
 * The columns that a routine reads and writes in the objects that it uses, over the files of a workspace
 * (`docs/specs/diagnostics/workspace-index.md` §3.10).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { referenceKey, routineColumns, type UsedColumns } from '../src/sql/routine-columns';
import { ALL_PLATFORMS, type TargetPlatforms } from '../src/analyzer/target-platforms';
import { systemViewReader } from '../src/sql/object-intellisense';

const TABLES = {
  'orders.hdbtable': 'COLUMN TABLE ORDERS (ID INTEGER PRIMARY KEY, CUSTOMER_ID INTEGER, STATUS NVARCHAR(10), AMOUNT DECIMAL(15, 2))',
  'customers.hdbtable': 'COLUMN TABLE CUSTOMERS (ID INTEGER PRIMARY KEY, NAME NVARCHAR(50), CITY NVARCHAR(50))',
  'archive.hdbtable': 'COLUMN TABLE ARCHIVE (ID INTEGER, AMOUNT DECIMAL(15, 2))',
  's_customers.hdbsynonym': '{ "S_CUSTOMERS": { "target": { "object": "CUSTOMERS" } } }',
  'top_orders.hdbfunction': 'FUNCTION TOP_ORDERS (N INTEGER) RETURNS TABLE (ID INTEGER, TOTAL INTEGER) LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT ID, AMOUNT AS TOTAL FROM ORDERS; END',
};

const shown = (u: UsedColumns): string => [u.every ? '*' : '', u.names.join(', '), u.unsure ? '?' : ''].filter((p) => p !== '').join(' ');

/** `<name>: reads <columns>; writes <columns>` for each object of the routine `name`: `*` is every column, `?` an incomplete list. */
function used(text: string, files: Record<string, string> = {}, name = 'P'): string[] {
  const index = new SchemaIndex();
  index.useSystemViews(systemViewReader(ALL_PLATFORMS, 'all'));
  for (const [path, content] of Object.entries({ ...TABLES, ...files, 'p.hdbprocedure': text })) {
    const languageId = path.slice(path.lastIndexOf('.') + 1).replace(/^sql$/, 'hanasql');
    index.set(`mem://ws/${path}`, extractSchemaContent({ file: `mem://ws/${path}`, root: 'mem://ws', path, languageId, text: content }));
  }
  const routine = index.objects().find((o) => o.file === 'mem://ws/p.hdbprocedure' && o.name === name);
  assert.ok(routine, 'the routine is in the index');
  const columns = routineColumns(text, routine.start, routine.end, index);
  // every name is that of a relation of the index, by which the diagram finds it
  const relations = new Set(index.relations(new Set(['reads', 'writes'])).map((r) => referenceKey(r.relation.target)));
  for (const key of columns.keys()) assert.ok(relations.has(key), key);
  return [...columns].map(([key, { reads, writes }]) => {
    const parts = [shown(reads) && `reads ${shown(reads)}`, shown(writes) && `writes ${shown(writes)}`].filter((p) => p);
    return `${(JSON.parse(key) as (string | null)[]).filter((p) => p !== null).join('.')}: ${parts.join('; ')}`;
  });
}
const body = (statements: string, files?: Record<string, string>): string[] => used(`PROCEDURE P (IN IV_ID INTEGER, OUT ET_ROWS TABLE (ID INTEGER)) LANGUAGE SQLSCRIPT AS\nBEGIN\n${statements}\nEND`, files);

// ---------------------------------------------------------------------------
// What is read
// ---------------------------------------------------------------------------

test('reads: every clause of a query, with and without an alias, in the order of the first places', () => {
  assert.deepEqual(body("SELECT STATUS, SUM(o.AMOUNT) INTO a, b FROM ORDERS AS o WHERE o.CUSTOMER_ID = :IV_ID GROUP BY STATUS HAVING MAX(ID) > 1 ORDER BY STATUS;"), [
    'ORDERS: reads STATUS, AMOUNT, CUSTOMER_ID, ID',
  ]);
  assert.deepEqual(body('lt = SELECT "STATUS", "ORDERS"."ID" FROM "ORDERS";'), ['ORDERS: reads STATUS, ID']);
});

test('reads: a name without a qualifier belongs to the table of another file that has it', () => {
  assert.deepEqual(body('lt = SELECT NAME, AMOUNT FROM ORDERS AS o JOIN CUSTOMERS AS c ON c.ID = o.CUSTOMER_ID WHERE CITY = STATUS;'), [
    'CUSTOMERS: reads NAME, ID, CITY',
    'ORDERS: reads AMOUNT, CUSTOMER_ID, STATUS',
  ]);
});

test('reads: subqueries read their own tables and those around them', () => {
  assert.deepEqual(body('lt = SELECT c.NAME FROM CUSTOMERS AS c WHERE EXISTS (SELECT 1 FROM ORDERS AS o WHERE o.CUSTOMER_ID = c.ID AND STATUS = CITY);'), [
    'CUSTOMERS: reads NAME, ID, CITY',
    'ORDERS: reads CUSTOMER_ID, STATUS',
  ]);
});

test('reads: WITH queries, derived tables and table variables count for the tables that they read, not for their readers', () => {
  assert.deepEqual(body('WITH q AS (SELECT ID, NAME FROM CUSTOMERS) SELECT q.NAME, ID INTO a, b FROM q;'), ['CUSTOMERS: reads ID, NAME']);
  assert.deepEqual(body('lt = SELECT d.S FROM (SELECT STATUS AS S, ID FROM ORDERS) AS d WHERE d.ID = 1;'), ['ORDERS: reads STATUS, ID']);
  assert.deepEqual(body('lt = SELECT ID FROM ORDERS; lt2 = SELECT ID, :lt.AMOUNT[1] AS A FROM :lt WHERE ID > 1;'), ['ORDERS: reads ID']);
});

test('reads: the query of a cursor', () => {
  assert.deepEqual(body('DECLARE CURSOR c FOR SELECT ID, STATUS FROM ORDERS; FOR r AS c DO a = r.AMOUNT; END FOR;'), ['ORDERS: reads ID, STATUS']);
});

test('reads: a synonym, a table function and a system view have the columns of what they lead to', () => {
  assert.deepEqual(body('lt = SELECT NAME, s.CITY FROM S_CUSTOMERS AS s;'), ['S_CUSTOMERS: reads NAME, CITY']);
  assert.deepEqual(body('lt = SELECT TOTAL, t.ID FROM TOP_ORDERS(3) AS t JOIN ORDERS AS o ON STATUS = t.ID;'), ['TOP_ORDERS: reads TOTAL, ID', 'ORDERS: reads STATUS']);
  assert.deepEqual(body("SELECT TABLE_NAME INTO a FROM SYS.TABLES WHERE SCHEMA_NAME = 'X';"), ['SYS.TABLES: reads TABLE_NAME, SCHEMA_NAME']);
  // a bare name is a variable, as the one column of DUMMY is DUMMY
  assert.deepEqual(body('SELECT a + 1 INTO b FROM DUMMY;'), []);
});

test('reads: a schema as qualifier, and one object by two names', () => {
  assert.deepEqual(body('lt = SELECT APP.ORDERS.ID FROM APP.ORDERS; lt2 = SELECT STATUS FROM ORDERS;'), ['APP.ORDERS: reads ID', 'ORDERS: reads STATUS']);
});

test('reads: * stands for every column of its tables, but not under EXISTS', () => {
  const orders = 'ID, CUSTOMER_ID, STATUS, AMOUNT';
  assert.deepEqual(body('lt = SELECT * FROM ORDERS;'), [`ORDERS: reads * ${orders}`]);
  assert.deepEqual(body('lt = SELECT o.*, c.NAME FROM ORDERS AS o JOIN CUSTOMERS AS c ON 1 = 1;'), [`ORDERS: reads * ${orders}`, 'CUSTOMERS: reads NAME']);
  assert.deepEqual(body('lt = SELECT c.NAME FROM CUSTOMERS AS c WHERE EXISTS (SELECT * FROM ORDERS AS o WHERE o.ID = c.ID);'), ['CUSTOMERS: reads NAME, ID', 'ORDERS: reads ID']);
  // a table that the workspace does not define
  assert.deepEqual(body('lt = SELECT * FROM ELSEWHERE;'), ['ELSEWHERE: reads *']);
  assert.deepEqual(body('SELECT COUNT(*) INTO a FROM ORDERS;'), []);
});

// ---------------------------------------------------------------------------
// What is written
// ---------------------------------------------------------------------------

test('writes: the column list of INSERT, UPSERT and REPLACE, or every column without one', () => {
  assert.deepEqual(body("INSERT INTO ORDERS (ID, STATUS) VALUES (1, 'A');"), ['ORDERS: writes ID, STATUS']);
  assert.deepEqual(body('INSERT INTO ARCHIVE (ID, AMOUNT) SELECT ID, AMOUNT FROM ORDERS;'), ['ARCHIVE: writes ID, AMOUNT', 'ORDERS: reads ID, AMOUNT']);
  for (const statement of ['INSERT INTO ARCHIVE VALUES (1, 2);', 'UPSERT ARCHIVE VALUES (1, 2) WITH PRIMARY KEY;', 'REPLACE ARCHIVE VALUES (1, 2);']) {
    assert.deepEqual(body(statement), ['ARCHIVE: writes * ID, AMOUNT'], statement);
  }
  assert.deepEqual(body('INSERT INTO ARCHIVE SELECT ID, AMOUNT FROM ORDERS;'), ['ARCHIVE: writes * ID, AMOUNT', 'ORDERS: reads ID, AMOUNT']);
  assert.deepEqual(body('INSERT INTO ARCHIVE (SELECT ID, AMOUNT FROM ORDERS);'), ['ARCHIVE: writes * ID, AMOUNT', 'ORDERS: reads ID, AMOUNT']);
  assert.deepEqual(body('UPSERT ARCHIVE (ID) VALUES (1) WHERE AMOUNT = 2;'), ['ARCHIVE: reads AMOUNT; writes ID']);
  // a table variable is no object
  assert.deepEqual(body('INSERT INTO :lt (ID) VALUES (1);'), []);
});

test('writes: UPDATE writes the left side of SET and reads the rest, also by the alias of its FROM', () => {
  assert.deepEqual(body("UPDATE ORDERS SET AMOUNT = AMOUNT + CUSTOMER_ID, STATUS = 'X' WHERE ID = :IV_ID;"), ['ORDERS: reads AMOUNT, CUSTOMER_ID, ID; writes AMOUNT, STATUS']);
  assert.deepEqual(body('UPDATE o SET o.STATUS = c.CITY FROM ORDERS AS o JOIN CUSTOMERS AS c ON c.ID = o.CUSTOMER_ID;'), [
    'ORDERS: reads CUSTOMER_ID; writes STATUS',
    'CUSTOMERS: reads CITY, ID',
  ]);
});

test('writes: DELETE and TRUNCATE write no column', () => {
  assert.deepEqual(body("DELETE FROM ORDERS WHERE STATUS = 'X';"), ['ORDERS: reads STATUS']);
  assert.deepEqual(body('DELETE FROM ORDERS; TRUNCATE TABLE ARCHIVE;'), []);
});

test('writes: MERGE, with and without a column list', () => {
  const merge = (insert: string): string[] =>
    body(`MERGE INTO ORDERS AS o USING CUSTOMERS AS c ON o.CUSTOMER_ID = c.ID WHEN MATCHED THEN UPDATE SET o.STATUS = c.NAME WHEN NOT MATCHED THEN INSERT ${insert};`);
  assert.deepEqual(merge('(ID, STATUS) VALUES (c.ID, c.CITY)'), ['ORDERS: reads CUSTOMER_ID; writes STATUS, ID', 'CUSTOMERS: reads ID, NAME, CITY']);
  assert.deepEqual(merge('VALUES (c.ID, c.ID, c.CITY, 0)'), ['ORDERS: reads CUSTOMER_ID; writes * STATUS, ID, CUSTOMER_ID, AMOUNT', 'CUSTOMERS: reads ID, NAME, CITY']);
  assert.deepEqual(body('MERGE INTO ORDERS AS o USING CUSTOMERS AS c ON o.ID = c.ID WHEN MATCHED THEN DELETE;'), ['ORDERS: reads ID', 'CUSTOMERS: reads ID']);
});

// ---------------------------------------------------------------------------
// Names that are no columns, and lists that may miss one
// ---------------------------------------------------------------------------

test('no column: variables, parameters, functions, and aliases of the select list', () => {
  assert.deepEqual(body('lt = SELECT ID AS X, UPPER(STATUS) AS S, :IV_ID AS V FROM ORDERS ORDER BY X, S;'), ['ORDERS: reads ID, STATUS']);
  assert.deepEqual(body('DECLARE LV_ID INTEGER; LV_ID = 1; IF LV_ID = 1 THEN SELECT STATUS INTO a FROM ORDERS WHERE ID = LV_ID; END IF;'), ['ORDERS: reads STATUS, ID']);
});

test('unsure: a name that several tables have marks these tables alone', () => {
  assert.deepEqual(body('lt = SELECT ID, NAME FROM ORDERS JOIN CUSTOMERS ON 1 = 1 JOIN TOP_ORDERS(1) AS t ON TOTAL = 1;'), ['ORDERS: reads ?', 'CUSTOMERS: reads NAME ?', 'TOP_ORDERS: reads TOTAL ?']);
  assert.deepEqual(body('lt = SELECT AMOUNT FROM ORDERS JOIN ARCHIVE ON 1 = 1 JOIN CUSTOMERS ON CITY = 1;'), ['ORDERS: reads ?', 'ARCHIVE: reads ?', 'CUSTOMERS: reads CITY']);
});

test('unsure: a table that the workspace does not define, or whose columns are not all known', () => {
  assert.deepEqual(body('lt = SELECT u.A, WHAT, STATUS FROM ELSEWHERE AS u JOIN CUSTOMERS AS c ON c.ID = u.B;'), ['ELSEWHERE: reads A, B ?', 'CUSTOMERS: reads ID']);
  const files = { 'copy.sql': 'CREATE COLUMN TABLE COPY AS (SELECT F(1) FROM X);' };
  assert.deepEqual(body('lt = SELECT WHAT FROM COPY JOIN CUSTOMERS ON NAME = 1;', files).at(0), 'COPY: reads ?');
  // one table, and the name is certain to be a column
  assert.deepEqual(body('UPDATE ELSEWHERE SET A = 1 WHERE B = 2;')[0].replace(/reads .*; /, ''), 'ELSEWHERE: writes A');
});

test('unsure: a table of a subquery in front of the outer table that has the name', () => {
  assert.deepEqual(body('lt = SELECT NAME FROM CUSTOMERS WHERE ID IN (SELECT u.X FROM ELSEWHERE AS u WHERE CITY = 1);'), ['CUSTOMERS: reads NAME, ID, CITY', 'ELSEWHERE: reads X ?']);
});

// ---------------------------------------------------------------------------
// Texts
// ---------------------------------------------------------------------------

test('texts: SQL in a string literal counts, SQL built at run time does not', () => {
  assert.deepEqual(body("EXEC 'UPDATE ORDERS SET STATUS = ''X'' ' || 'WHERE ID = 1';"), ['ORDERS: reads ID; writes STATUS']);
  assert.deepEqual(body("EXEC 'UPDATE ORDERS SET STATUS = ' || :IV_ID;"), []);
});

test('texts: a routine has its own statements alone, a library those of its members', () => {
  const table = 'CREATE TABLE ORDERS (ID INTEGER, STATUS NVARCHAR(10));\n';
  const script = table + 'CREATE PROCEDURE A () AS BEGIN SELECT ID INTO a FROM ORDERS; END;\nCREATE PROCEDURE P () AS BEGIN SELECT STATUS INTO a FROM ORDERS; END;';
  const index = new SchemaIndex();
  index.set('mem://ws/s.sql', extractSchemaContent({ file: 'mem://ws/s.sql', root: 'mem://ws', path: 's.sql', languageId: 'hanasql', text: script }));
  const p = index.objects().find((o) => o.name === 'P')!;
  assert.deepEqual([...routineColumns(script, p.start, p.end, index)].map(([, c]) => c.reads.names), [['STATUS']]);
  const library = `LIBRARY P LANGUAGE SQLSCRIPT AS BEGIN
  PUBLIC PROCEDURE A () AS BEGIN DELETE FROM ORDERS WHERE ID = 1; END;
  PRIVATE PROCEDURE B () AS BEGIN UPDATE ORDERS SET STATUS = 'X'; END;
END`;
  const libraries = new SchemaIndex();
  libraries.set('mem://ws/t.sql', extractSchemaContent({ file: 'mem://ws/t.sql', root: 'mem://ws', path: 't.sql', languageId: 'hanasql', text: table }));
  libraries.set('mem://ws/l.hdblibrary', extractSchemaContent({ file: 'mem://ws/l.hdblibrary', root: 'mem://ws', path: 'l.hdblibrary', languageId: 'hdblibrary', text: library }));
  const l = libraries.objects().find((o) => o.name === 'P')!;
  const [[, uses]] = routineColumns(library, l.start, l.end, libraries);
  assert.deepEqual([uses.reads.names, uses.writes.names], [['ID'], ['STATUS']]);
});

test('texts: a query with a thousand columns is read once, not once for each of its names', () => {
  const names = Array.from({ length: 1000 }, (_, i) => `C${i}`);
  const files = { 'wide.hdbtable': `COLUMN TABLE WIDE (${names.map((n) => `${n} INTEGER`).join(', ')})` };
  const start = performance.now();
  const [wide] = body(`lt = SELECT ${names.join(', ')} FROM WIDE;`, files);
  assert.equal(wide, `WIDE: reads ${names.join(', ')}`);
  // 0.7 s on the machine of the spec; reading the query for each name took four times as long
  assert.ok(performance.now() - start < 20_000);
});
