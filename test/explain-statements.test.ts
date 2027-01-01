/** Which statements have a plan, and what is sent for those of SQLScript. Spec: docs/specs/connectivity/query-plan.md §1. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { explainAt, explainSelected, hasStatements, hasUnknowns, type ToExplain } from '../src/connectivity/explain-statements';

/** What is sent for a cursor at the `|` in `text`, or the message. The place of the statement has to be the one in the file. */
function at(marked: string, languageId = 'hanasql'): string {
  const offset = marked.indexOf('|');
  const text = marked.slice(0, offset) + marked.slice(offset + 1);
  return shown(text, explainAt(text, offset, languageId))[0];
}
const selected = (text: string): string[] => shown(text, explainSelected(text));

function shown(text: string, { statements, problems }: ToExplain): string[] {
  for (const { text: own, start, end, sent, kind, placeholders } of statements) {
    assert.equal(text.slice(start, end), own);
    // so that the position of an error is the one in the file
    assert.equal(sent!.length, own.length);
    assert.deepEqual([...sent!].flatMap((c, i) => (c === '\n' ? [i] : [])), [...own].flatMap((c, i) => (c === '\n' ? [i] : [])));
    assert.deepEqual([kind, placeholders], ['read', []]);
  }
  return [...statements.map(({ sent }) => sent!.replace(/ +/g, ' ').replace(/ (?=[,)])/g, '').trim()), ...problems.map((problem) => `! ${problem}`)];
}

test('statements: queries and changes have a plan, and an EXPLAIN PLAN the one of its statement', () => {
  for (const text of ['SELECT A FROM T', '(SELECT 1 FROM T) UNION (SELECT 2 FROM T)', 'WITH q AS (SELECT 1 AS A FROM T) SELECT * FROM q', 'INSERT INTO T VALUES (1)', 'UPDATE T SET A = ?', 'DELETE FROM T', 'UPSERT T VALUES (1) WITH PRIMARY KEY', 'REPLACE T VALUES (1)', 'MERGE INTO T USING U ON T.A = U.A WHEN MATCHED THEN UPDATE SET T.B = 1']) {
    assert.deepEqual(selected(text), [text]);
    assert.equal(at(`SELECT 1 FROM X;\n${text.slice(0, 3)}|${text.slice(3)};`), text);
  }
  assert.equal(at("EXPLAIN PLAN SET STATEMENT_NAME = 'x' FOR SEL|ECT A FROM T"), 'SELECT A FROM T');
  assert.equal(at('EXPLAIN |RECOMPILED PLAN FOR DELETE FROM T'), 'DELETE FROM T');
  assert.equal(at('EXPLAIN PLAN FOR SQL PLAN CACHE ENTRY 12|'), 'SQL PLAN CACHE ENTRY 12');
});

test('statements: a message says why there is no plan', () => {
  assert.equal(at('CREATE| TABLE T (A INTEGER)'), '! "CREATE TABLE T (A INTEGER)" has no plan. Queries, INSERT, UPDATE, DELETE, UPSERT, REPLACE and MERGE INTO have one.');
  // only the first line, and not all of a long one
  assert.match(at(`MERGE DELTA| OF T_${'X'.repeat(100)}\nWITH PARAMETERS ('A' = 'B')`), /^! "MERGE DELTA OF T_X{43}\u2026" has no plan\./);
  assert.match(at('CALL P(|1)'), /^! SAP HANA gives no estimates for CALL\. /);
  assert.match(at('EXPLAIN PLAN FOR CALL| P()'), /has no plan/);
  assert.equal(at(' -- nothing |'), '! there is no statement at the cursor.');
  assert.deepEqual(selected('-- nothing'), ['! the selection has no statement.']);
  assert.deepEqual(selected('COMMIT; SELECT 1 FROM T; SET SCHEMA S').map((s) => s.slice(0, 12)), ['SELECT 1 FRO', '! "COMMIT" ha', '! "SET SCHEMA'].map((s) => s.slice(0, 12)));
});

const BODY = (query: string): string => `PROCEDURE "P" (IN x INTEGER)\n  LANGUAGE SQLSCRIPT AS\nBEGIN\n  DECLARE n INTEGER;\n  ${query}\n  CALL "Q"(:n);\nEND`;

test('SQLScript: the query of an assignment, a RETURN, a cursor and a SELECT INTO', () => {
  assert.equal(at(BODY('lt = SELECT A| FROM T WHERE A > :x;'), 'hdbprocedure'), 'SELECT A FROM T WHERE A > ?');
  assert.equal(at(BODY('SELECT COUNT(*) INTO n DEFAULT 0| FROM T;'), 'hdbprocedure'), 'SELECT COUNT(*) FROM T');
  assert.equal(at(BODY('SELECT A BULK COLLECT INTO a| FROM T;'), 'hdbprocedure'), 'SELECT A FROM T');
  assert.equal(at(BODY('DECLARE CURSOR c (y INTEGER) FOR SELECT A FROM T |WHERE A = :y;'), 'hdbprocedure'), 'SELECT A FROM T WHERE A = ?');
  assert.equal(at('FUNCTION "F" () RETURNS TABLE (A INTEGER) AS\nBEGIN\n  RETURN SELECT| A FROM T;\nEND', 'hdbfunction'), 'SELECT A FROM T');
  // the next statement is not the one at the cursor, and a CALL has no estimates
  assert.match(at(BODY('SELECT A FROM T;').replace('CALL', 'CA|LL'), 'hdbprocedure'), /^! SAP HANA gives no estimates for CALL/);
  assert.match(at(BODY('SELECT A FROM T;').replace('DECLARE n', 'DECLARE |n'), 'hdbprocedure'), /^! "DECLARE n INTEGER" has no plan/);
  // in SQL, the whole statement comes first, then the one of the body
  assert.equal(at('DO BEGIN\n  lt = SELECT A| FROM T;\nEND'), 'SELECT A FROM T');
  assert.deepEqual(selected('lt = SELECT A FROM T WHERE A = :x;\nRETURN SELECT B FROM U'), ['SELECT A FROM T WHERE A = ?', 'SELECT B FROM U']);
});

test('SQLScript: a scalar variable is a ?, in every form', () => {
  assert.deepEqual(selected('SELECT :x + :"My x" + :r.f + :a[:i + 1] + ::ROWCOUNT FROM T WHERE B IN (:y, :z)'), ['SELECT ? + ? + ? + ? + ? FROM T WHERE B IN (?, ?)']);
  assert.deepEqual(selected("SELECT ':x', \":y\" -- :z\nFROM T"), ["SELECT ':x', \":y\" -- :z\nFROM T"]);
  // this FROM has no tables
  assert.deepEqual(selected("SELECT TRIM(' ' FROM :x), EXTRACT(YEAR FROM :d) FROM T"), ["SELECT TRIM(' ' FROM ?), EXTRACT(YEAR FROM ?) FROM T"]);
  assert.deepEqual(selected('SELECT A, :x FROM T ORDER BY B, :y'), ['SELECT A, ? FROM T ORDER BY B, ?']);
});

test('SQLScript: a table variable has no rows to estimate, so nothing is sent', () => {
  for (const text of ['SELECT * FROM :lt', 'SELECT * FROM T, :lt', 'SELECT * FROM T INNER JOIN :lt AS l ON T.A = l.A', 'SELECT * FROM T WHERE A IN (SELECT A FROM :lt)', 'MERGE INTO T USING :lt AS l ON T.A = l.A WHEN MATCHED THEN UPDATE SET B = 1']) {
    assert.deepEqual(selected(text), ['! :lt is a table variable, which has its rows only while the routine runs. Explain the query that fills it, or one without it.'], text);
  }
  assert.match(selected('SELECT * FROM :"My lt"')[0], /^! :"My lt" is a table variable/);
});

test('languages with statements, and statements with values that nobody knows', () => {
  assert.deepEqual(['hanasql', 'hdbprocedure', 'hdblibrary', 'hdbview', 'plaintext'].map(hasStatements), [true, true, true, false, false]);
  assert.deepEqual(['SELECT ? FROM T', "SELECT '?' FROM T -- ?"].map(hasUnknowns), [true, false]);
});
