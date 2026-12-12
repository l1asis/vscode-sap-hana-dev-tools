/**
 * `HANA-LINT-002` for a `COMMIT` in the middle of the work of a procedure without a handler, and the targets of DML that
 * `HANA-LINT-002` and `HANA-PERF-005` do not count (`docs/specs/diagnostics/performance-rules.md`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';

/** The findings of `rule` as `<line of the body>: <text>`. */
function found(rule: string, text: string, languageId = 'hdbprocedure'): string[] {
  return analyzeDocument({ languageId, text })
    .filter((d) => d.ruleId === rule && !d.sapCode?.includes('ROW_COUNT'))
    .map((d) => `${text.slice(0, d.start).split('\n').length - 2}: ${text.slice(d.start, d.end)}`);
}
/** A procedure with one statement per line. */
const procedure = (...body: string[]): string => ['PROCEDURE "app::p" (IN iv INTEGER)', 'LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS BEGIN', ...body, 'END'].join('\n');
const commits = (...body: string[]): string[] => found('HANA-LINT-002', procedure(...body));

test('HANA-LINT-002: a COMMIT with changes before and after it, and no handler', () => {
  const text = procedure('UPDATE accounts SET amount = 0;', 'COMMIT;', 'DELETE FROM bookings;');
  const [d, ...more] = analyzeDocument({ languageId: 'hdbprocedure', text }).filter((x) => x.ruleId === 'HANA-LINT-002');
  assert.equal(more.length, 0);
  assert.equal(d.severity, 'information');
  assert.equal(text.slice(d.start, d.end), 'COMMIT');
  assert.equal(
    d.message,
    'An error after this COMMIT leaves the work of the procedure half done: the rollback does not undo what is committed. Declare an EXIT HANDLER FOR SQLEXCEPTION, or commit once at the end.'
  );
  // Every kind of change; only the first COMMIT is reported.
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', 'COMMIT;', 'MERGE INTO a USING b ON a.id = b.id WHEN MATCHED THEN UPDATE SET a.x = b.x;', 'COMMIT;', 'UPSERT a VALUES (1) WITH PRIMARY KEY;'), ['2: COMMIT']);
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', "EXEC 'COMMIT';", 'UPDATE TOP 5 a SET x = 1;'), ["2: EXEC 'COMMIT'"]);
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', "EXECUTE IMMEDIATE 'commit work';", 'DELETE FROM "S"."a";'), ["2: EXECUTE IMMEDIATE 'commit work'"]);
});

test('HANA-LINT-002: silent where the rollback undoes everything', () => {
  // No COMMIT: an unhandled error rolls the whole work back.
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', 'DELETE FROM b;'), []);
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', 'COMMIT;'), []);
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', 'COMMIT;', 'SELECT * FROM a;'), []);
  assert.deepEqual(commits('COMMIT;', 'INSERT INTO a VALUES (1);'), []);
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', 'ROLLBACK;', 'INSERT INTO a VALUES (2);'), []);
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', "EXEC 'DELETE FROM commit_log';", 'INSERT INTO a VALUES (2);'), []);
});

test('HANA-LINT-002: a change of a table variable or a local temporary table is no change of the database', () => {
  for (const change of [
    'INSERT INTO :lt VALUES (1);', 'INSERT INTO :lt (a) VALUES (1);', 'UPDATE :lt SET a = 1;', 'DELETE FROM :lt WHERE a = 1;', ':lt.INSERT((1));',
    'MERGE INTO :lt USING b ON a = b.a WHEN MATCHED THEN UPDATE SET a = 1 WHEN NOT MATCHED THEN INSERT VALUES (1);',
    'INSERT INTO #t VALUES (1);', 'DELETE FROM "#t";',
  ]) {
    assert.deepEqual(commits('INSERT INTO a VALUES (1);', 'COMMIT;', change), [], change);
    assert.deepEqual(commits(change, 'COMMIT;', 'INSERT INTO a VALUES (1);'), [], change);
  }
  // A table variable as the source of a change of a table.
  assert.deepEqual(commits('INSERT INTO a SELECT * FROM :lt;', 'COMMIT;', 'INSERT INTO b SELECT * FROM :lt;'), ['2: COMMIT']);
});

test('HANA-LINT-002: any handler of the procedure silences it, also between AS and BEGIN', () => {
  for (const handler of ['DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;', 'DECLARE CONTINUE HANDLER FOR SQL_ERROR_CODE 301 x = 1;']) {
    assert.deepEqual(commits(handler, 'INSERT INTO a VALUES (1);', 'COMMIT;', 'INSERT INTO a VALUES (2);'), [], handler);
  }
  const header = 'PROCEDURE p ()\nAS\nDECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;\nBEGIN\nINSERT INTO a VALUES (1); COMMIT; INSERT INTO a VALUES (2);\nEND;';
  assert.deepEqual(found('HANA-LINT-002', header), []);
});

test('HANA-LINT-002: loops, in which a change runs before and after the COMMIT', () => {
  assert.deepEqual(commits('FOR i IN 1..9 DO', 'DELETE FROM a WHERE id = :i;', 'COMMIT;', 'END FOR;'), ['3: COMMIT']);
  assert.deepEqual(commits('WHILE :i < 9 DO', 'COMMIT;', 'DELETE FROM a WHERE id = :i;', 'END WHILE;'), ['2: COMMIT']);
  assert.deepEqual(commits('LOOP', 'DELETE FROM a;', 'IF :i > 5 THEN', 'COMMIT;', 'END IF;', 'END LOOP;'), ['4: COMMIT']);
  // After the loop, and a loop that changes nothing.
  assert.deepEqual(commits('FOR i IN 1..9 DO', 'DELETE FROM a WHERE id = :i;', 'END FOR;', 'COMMIT;'), []);
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', 'FOR i IN 1..9 DO', 'x = :i;', 'COMMIT;', 'END FOR;'), []);
});

test('HANA-LINT-002: branches and exits', () => {
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', 'IF :iv = 1 THEN', 'COMMIT;', 'END IF;', 'DELETE FROM b;'), ['3: COMMIT']);
  // The other branch does not run.
  assert.deepEqual(commits('IF :iv = 1 THEN', 'INSERT INTO a VALUES (1);', 'COMMIT;', 'ELSE', 'DELETE FROM b;', 'END IF;'), []);
  assert.deepEqual(commits('IF :iv = 1 THEN', 'INSERT INTO a VALUES (1);', 'COMMIT;', 'ELSEIF :iv = 2 THEN', 'DELETE FROM b;', 'END IF;'), []);
  assert.deepEqual(commits('IF :iv = 1 THEN INSERT INTO a VALUES (1); ELSE DELETE FROM b; END IF;', 'COMMIT;', 'DELETE FROM c;'), ['2: COMMIT']);
  // Nothing runs after the COMMIT.
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', 'IF :iv = 1 THEN', 'COMMIT;', 'RETURN;', 'END IF;', 'DELETE FROM b;'), []);
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', 'IF :iv = 1 THEN', 'COMMIT;', 'END IF;', 'RETURN;', 'DELETE FROM b;'), []);
  // A RETURN that another condition guards does not count.
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', 'COMMIT;', 'IF :iv = 1 THEN RETURN; END IF;', 'DELETE FROM b;'), ['2: COMMIT']);
  // CASE expressions are no blocks, and do not end one.
  assert.deepEqual(commits('IF :iv = 1 THEN', "x = CASE WHEN :iv = 1 THEN 'a' ELSE 'b' END;", 'INSERT INTO a VALUES (1);', 'COMMIT;', 'ELSE', 'DELETE FROM b;', 'END IF;'), []);
});

test('HANA-LINT-002: an autonomous transaction is not the transaction of the procedure', () => {
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', 'BEGIN AUTONOMOUS TRANSACTION', 'INSERT INTO log VALUES (1);', 'COMMIT;', 'INSERT INTO log VALUES (2);', 'END;', 'DELETE FROM b;'), []);
  assert.deepEqual(commits('INSERT INTO a VALUES (1);', 'BEGIN AUTONOMOUS TRANSACTION', 'INSERT INTO log VALUES (1);', 'END;', 'COMMIT;', 'DELETE FROM b;'), ['5: COMMIT']);
  assert.deepEqual(commits('BEGIN SEQUENTIAL EXECUTION', 'INSERT INTO a VALUES (1);', 'END;', 'COMMIT;', 'DELETE FROM b;'), ['4: COMMIT']);
});

test('HANA-LINT-002: each procedure of a file on its own', () => {
  const one = (name: string, body: string): string => `CREATE PROCEDURE ${name} () LANGUAGE SQLSCRIPT AS BEGIN ${body} END;`;
  const script = [
    '-- a script', '',
    one('reads', 'SELECT * FROM a;'),
    one('works', 'INSERT INTO a VALUES (1); COMMIT; DELETE FROM b;'),
    one('handles', 'DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL; INSERT INTO a VALUES (1); COMMIT; DELETE FROM b;'),
    one('starts', 'INSERT INTO a VALUES (1); COMMIT;'),
    one('goes_on', 'DELETE FROM b;'),
    'INSERT INTO a VALUES (1);',
  ].join('\n');
  assert.deepEqual(found('HANA-LINT-002', script, 'sql'), ['2: COMMIT']);
});

test('HANA-LINT-002: an unfinished body does not throw', () => {
  for (const body of ['IF', 'INSERT', 'INSERT INTO', 'UPDATE TOP', 'BEGIN AUTONOMOUS', 'END END END', 'ELSE COMMIT;', 'EXEC', 'CASE', 'LOOP COMMIT']) {
    assert.doesNotThrow(() => commits(body), body);
  }
});

test('HANA-PERF-005: DML on a table variable in a loop is not reported', () => {
  const inLoop = (statement: string): string[] => found('HANA-PERF-005', procedure('FOR i IN 1..3 DO', statement, 'END FOR;'));
  assert.deepEqual(inLoop('INSERT INTO a VALUES (:i);'), ['2: INSERT']);
  assert.deepEqual(inLoop('INSERT INTO a SELECT * FROM :lt;'), ['2: INSERT']);
  assert.deepEqual(inLoop('INSERT INTO #t VALUES (:i);'), ['2: INSERT']);
  for (const statement of ['INSERT INTO :lt VALUES (:i);', 'UPDATE :lt SET a = :i;', 'DELETE FROM :lt WHERE a = :i;', 'MERGE INTO :lt USING b ON a = b.a WHEN MATCHED THEN UPDATE SET a = 1;']) {
    assert.deepEqual(inLoop(statement), [], statement);
  }
});
