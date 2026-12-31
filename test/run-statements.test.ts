/** The statements that can be run, their class and the names of their placeholders. Spec: docs/specs/connectivity/run-sql.md §1, §3. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { countsRows, findStatements, selectedStatements, statementAt } from '../src/connectivity/run-statements';
import { validSqlTexts } from './helpers/sql-texts';

const texts = (sql: string): string[] => findStatements(sql).statements.map(({ text }) => text);
/** The text with `|` for the cursor, and the statement there. */
const at = (marked: string): string | undefined => {
  const found = statementAt(marked.replace('|', ''), marked.indexOf('|'));
  return typeof found === 'object' ? found.text : found;
};

test('statements: end at a ; outside of blocks, strings and comments', () => {
  assert.deepEqual(texts('SELECT 1 FROM DUMMY; /* a; b */ SELECT \';\' AS ";" FROM DUMMY -- c;\n;;\nCOMMIT'), ['SELECT 1 FROM DUMMY', 'SELECT \';\' AS ";" FROM DUMMY', 'COMMIT']);
  const procedure = 'CREATE PROCEDURE P (IN A INTEGER) AS\nBEGIN\n  DECLARE B INTEGER = 1;\n  IF :A = 1 THEN\n    B = 2;\n  END IF;\nEND';
  const block = 'DO BEGIN\n  SELECT 1 FROM DUMMY;\nEND';
  assert.deepEqual(texts(`${procedure};\n${block};\nSELECT 2 FROM DUMMY;`), [procedure, block, 'SELECT 2 FROM DUMMY']);
  assert.deepEqual(texts(' -- nothing\n;;'), []);
  const [, second] = findStatements('-- first\nCOMMIT;\n-- second\nROLLBACK ;').statements;
  assert.deepEqual([second.start, second.end, second.text], [27, 35, 'ROLLBACK']);
});

test('statements: a missing ; joins two statements, and never makes two of one', () => {
  assert.deepEqual(texts('DELETE FROM T\nWHRE ID = 1;'), ['DELETE FROM T\nWHRE ID = 1']);
  assert.deepEqual(texts('SELECT 1 FROM DUMMY\nSELECT 2 FROM DUMMY'), ['SELECT 1 FROM DUMMY\nSELECT 2 FROM DUMMY']);
});

test('statements: nothing runs from a block, string or name on that does not close', () => {
  const first = 'COMMIT;\n';
  for (const open of ['CREATE PROCEDURE P AS BEGIN DELETE FROM T;\nDELETE FROM U;', 'DO BEGIN IF 1 = 1 THEN DELETE FROM T; END;', "SELECT 'open FROM DUMMY;\nDELETE FROM T;", 'SELECT "open FROM DUMMY;\nDELETE FROM T;', 'END;\nDELETE FROM T;']) {
    const { statements, unclearFrom } = findStatements(first + open);
    assert.deepEqual([statements.map(({ text }) => text), unclearFrom], [['COMMIT'], first.length], open);
    assert.equal(statementAt(first + open, (first + open).indexOf('DELETE')), 'unclear', open);
  }
});

test('statements: every valid script of the fixtures and samples has certain ends', () => {
  const texts = validSqlTexts().filter(({ languageId }) => languageId === 'hanasql');
  assert.ok(texts.length > 100);
  for (const { name, text } of texts) {
    const { statements, unclearFrom } = findStatements(text);
    assert.equal(unclearFrom, undefined, `${name}: ${unclearFrom === undefined ? '' : text.slice(unclearFrom, unclearFrom + 80)}`);
    for (const { text: sql, start, end } of statements) assert.equal(text.slice(start, end), sql);
  }
});

test('the statement at the cursor: in it, at its end, on its line, or below its comment', () => {
  const [a, b] = ['SELECT 1 FROM DUMMY', 'SELECT 2 FROM DUMMY'];
  assert.equal(at(`|${a};\n${b};`), a);
  assert.equal(at(`${a};|\n${b};`), a);
  assert.equal(at(`${a}; |  -- why\n${b};`), a);
  assert.equal(at(`${a};${b.slice(0, 5)}|${b.slice(5)};`), b);
  assert.equal(at(`${a};\n-- ab|out\n-- the second\n${b};`), b);
  assert.equal(at(`${a};\n|\n${b};`), undefined);
  assert.equal(at(`${a};\n-- lo|st\n\n${b};`), undefined);
  assert.equal(at(`${a};\n\n|`), undefined);
});

test('a selection: its statements, or all of it when their ends are not certain', () => {
  assert.deepEqual(selectedStatements(' COMMIT; ROLLBACK').map(({ text, start }) => [text, start]), [['COMMIT', 1], ['ROLLBACK', 9]]);
  const [only, ...others] = selectedStatements('\n  BEGIN SELECT 1 FROM DUMMY; \n');
  assert.deepEqual([only.text, only.start, only.kind, others.length], ['BEGIN SELECT 1 FROM DUMMY;', 3, 'change', 0]);
  assert.deepEqual(selectedStatements(' -- nothing\n'), []);
});

test('classes: only what surely changes nothing in the database runs without a question', () => {
  const kinds: Record<string, string[]> = {
    read: ['SELECT 1 FROM DUMMY', '(SELECT 1 FROM DUMMY) UNION (SELECT 2 FROM DUMMY)', 'WITH A AS (SELECT 1 FROM DUMMY) SELECT * FROM A', 'SELECT S.CURRVAL FROM DUMMY', "SELECT 'FOR UPDATE' FROM DUMMY"],
    session: ['SET SCHEMA A', 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED', "SET 'A' = 'B'", "UNSET 'A'", 'COMMIT', 'ROLLBACK'],
    change: [
      'SELECT * FROM T FOR UPDATE', 'SELECT * FROM T FOR SHARE LOCK', 'SELECT S.NEXTVAL FROM DUMMY', 'INSERT INTO T VALUES (1)', 'UPDATE T SET A = 1', 'DELETE FROM T', 'UPSERT T VALUES (1) WITH PRIMARY KEY',
      'TRUNCATE TABLE T', 'DROP TABLE T', 'CALL P()', 'DO BEGIN SELECT 1 FROM DUMMY; END', 'EXPLAIN PLAN FOR SELECT * FROM T', 'SET SYSTEM LICENSE \'x\'', "ALTER SYSTEM ALTER CONFIGURATION ('a.ini', 'SYSTEM') SET ('a', 'b') = 'c'", 'GRANT SELECT ON T TO U', 'SOMETHING NEW',
    ],
  };
  for (const [kind, statements] of Object.entries(kinds)) for (const sql of statements) assert.deepEqual(selectedStatements(sql).map((s) => s.kind), [kind], sql);
});

test('affected rows: only of statements that change rows', () => {
  const counts = (sql: string): boolean => countsRows(selectedStatements(sql)[0]);
  assert.deepEqual(['DELETE FROM T', 'MERGE INTO T USING U ON T.A = U.A WHEN MATCHED THEN DELETE', 'MERGE DELTA OF T', 'LOAD T ALL', 'CREATE TABLE T (A INTEGER)'].map(counts), [true, true, false, false, false]);
});

test('placeholders: named by the column list or by the comparison', () => {
  const names = (sql: string): readonly (string | undefined)[] => findStatements(sql).statements[0].placeholders;
  assert.deepEqual(names('INSERT INTO "S"."T" (id, "Mixed ""Name""", C, D) VALUES (?, ?, UPPER(?), ?)'), ['ID', 'Mixed "Name"', undefined, 'D']);
  assert.deepEqual(names('SELECT * FROM T WHERE T.A = ? AND "b" LIKE ? AND C IN (?, ?) AND D BETWEEN ? AND ?'), ['A', 'b', undefined, undefined, undefined, undefined]);
  assert.deepEqual(names('UPDATE T SET NAME = ? WHERE ID >= ?'), ['NAME', 'ID']);
  assert.deepEqual(names('INSERT INTO T VALUES (?, ?)'), [undefined, undefined]);
  assert.deepEqual(names("SELECT '?' AS \"?\" FROM DUMMY -- ?"), []);
});
