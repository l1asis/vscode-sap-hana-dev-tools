/**
 * Folding ranges and Expand Selection of SQL and SQLScript (`docs/specs/diagnostics/sql-intellisense.md` §17). Without
 * VS Code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { isDesignTimeConfigOrKvMode } from '../src/sql/artifact-intellisense';
import { SQL_INTELLISENSE_LANGUAGES } from '../src/sql/intellisense-core';
import { sqlFoldingRanges, sqlSelectionRanges } from '../src/sql/sql-structure';
import { sampleLanguageId, walkSamples } from './helpers/samples';

/** The folding ranges of the lines, as `<first line>-<last line>` and the kind, counted from 0. */
function folds(lines: readonly string[], languageId = 'sql'): string[] {
  return sqlFoldingRanges(lines.join('\n'), languageId).map((f) => `${f.start}-${f.end}${f.kind ? ` ${f.kind}` : ''}`);
}

/** The steps of Expand Selection from the `|` in `marked`, with each run of blanks as one space. */
function steps(marked: string, languageId = 'sql'): string[] {
  const offset = marked.indexOf('|');
  const text = marked.slice(0, offset) + marked.slice(offset + 1);
  return sqlSelectionRanges(text, languageId, [offset])[0].map((r) => text.slice(r.start, r.end).replace(/\s+/g, ' '));
}

// ---- folding -------------------------------------------------------------------------------------------------------

test('a routine and its body fold to the line before END', () => {
  assert.deepEqual(folds(['CREATE PROCEDURE p (IN a INT)', 'AS', 'BEGIN', '  DECLARE x INT;', '  x = 1;', 'END;']), ['0-4', '2-4']);
  assert.deepEqual(folds(['PROCEDURE p AS BEGIN', '  SELECT 1 FROM dummy;', 'END'], 'hdbprocedure'), ['0-1']);
  assert.deepEqual(folds(['DO', 'BEGIN', '  CALL p;', 'END;']), ['0-2', '1-2']);
});

test('nested blocks fold whatever their indentation', () => {
  const lines = ['DO BEGIN', 'BEGIN', 'CALL p;', 'BEGIN', 'CALL q;', 'END;', 'END;', 'END;'];
  assert.deepEqual(folds(lines), ['0-6', '1-5', '3-4']);
});

test('the branches of an IF fold one by one', () => {
  const lines = ['DO BEGIN', 'IF a = 1', '  AND b = 2 THEN', 'CALL p;', 'ELSEIF a = 2 THEN', 'CALL q;', 'ELSE', 'CALL r;', 'END IF;', 'END;'];
  assert.deepEqual(folds(lines), ['0-8', '1-3', '4-5', '6-7']);
});

test('an IF on a double-quoted variable folds: the `:` makes no label', () => {
  const lines = ['DO BEGIN', 'IF :"a" = 1 THEN', 'CALL p;', 'ELSE', 'CALL q;', 'END IF;', 'END;'];
  assert.deepEqual(folds(lines), ['0-5', '1-2', '3-4']);
  assert.deepEqual(folds(['DO BEGIN', 'l: BEGIN', 'CALL p;', 'END l;', 'END;']), ['0-3', '1-2']);
});

test('FOR, WHILE and LOOP fold', () => {
  const lines = ['DO BEGIN', 'FOR i IN 1..3 DO', 'CALL p;', 'END FOR;', 'WHILE i < 3 DO', 'CALL p;', 'END WHILE;', 'LOOP', 'BREAK;', 'END LOOP;', 'END;'];
  assert.deepEqual(folds(lines), ['0-9', '1-2', '4-5', '7-8']);
});

test('a CASE statement folds with its branches, a CASE expression as a whole', () => {
  const statement = ['DO BEGIN', 'CASE :x', 'WHEN 1 THEN', 'CALL p;', 'ELSE', 'CALL q;', 'END CASE;', 'END;'];
  assert.deepEqual(folds(statement), ['0-6', '1-5', '2-3', '4-5']);
  assert.deepEqual(folds(['SELECT', '  CASE a', '    WHEN 1 THEN 2', '    ELSE 3', '  END AS b,', '  c', 'FROM t;']), ['0-6', '1-3']);
});

test('an exception handler folds with its block', () => {
  assert.deepEqual(folds(['DO BEGIN', 'DECLARE EXIT HANDLER FOR SQLEXCEPTION', 'BEGIN', 'CALL p;', 'END;', 'CALL q;', 'END;']), ['0-5', '1-3', '2-3']);
});

test('the members of a library fold', () => {
  const lines = ['LIBRARY l LANGUAGE SQLSCRIPT AS', 'BEGIN', '  PUBLIC PROCEDURE a AS', '  BEGIN', '    CALL p;', '  END;', '  PUBLIC VARIABLE v INT = 1;', 'END'];
  assert.deepEqual(folds(lines, 'hdblibrary'), ['0-6', '1-6', '2-4', '3-4']);
});

test('statements over several lines fold, those on one line do not', () => {
  assert.deepEqual(folds(['UPDATE t SET a = 1', '  WHERE b = 2;', 'COMMIT;', 'DROP TABLE t;']), ['0-1']);
  assert.deepEqual(folds(['CREATE TABLE t (', '  a INT', ');', 'CREATE VIEW v AS SELECT a FROM t;']), ['0-1']);
  assert.deepEqual(folds(['SELECT 1 FROM dummy; SELECT 2 FROM dummy;', 'DO BEGIN CALL p; END;']), []);
});

test('a last line that more code follows stays visible', () => {
  assert.deepEqual(folds(['SELECT a', 'FROM t', 'WHERE b = 1; COMMIT;']), ['0-1']);
  assert.deepEqual(folds(['SELECT a', 'FROM t; COMMIT;']), []);
});

test('a clause folds when that hides two lines', () => {
  const lines = ['SELECT a', 'FROM t', '  JOIN u', '    ON t.a = u.a', 'WHERE b = 1', '  AND c = 2', 'GROUP BY', '  a,', '  b;'];
  assert.deepEqual(folds(lines), ['0-8', '1-3', '6-8']);
  assert.deepEqual(folds(['UPDATE t', 'SET a = 1,', '  b = 2,', '  c = 3', 'WHERE d = 4;']), ['0-4', '1-3']);
  assert.deepEqual(
    folds(['MERGE INTO t USING u ON t.a = u.a', 'WHEN MATCHED THEN UPDATE', '  SET t.b = u.b,', '  t.c = u.c', 'WHEN NOT MATCHED THEN INSERT', '  (a, b)', '  VALUES (u.a, u.b);']),
    ['0-6', '1-3', '4-6']
  );
});

test('subqueries, WITH queries and the queries of a set operation fold', () => {
  assert.deepEqual(folds(['SELECT a FROM t', 'WHERE a IN (', '  SELECT b', '  FROM u', ') AND c = 1;']), ['0-4', '1-4']);
  assert.deepEqual(folds(['WITH', 'x AS (', '  SELECT 1 AS a', '  FROM dummy', '),', 'y AS (SELECT 2 AS a FROM dummy)', 'SELECT * FROM x;']), ['0-6', '1-3']);
  assert.deepEqual(folds(['SELECT 1 FROM dummy', 'UNION ALL', 'SELECT 2', 'FROM dummy', 'WHERE 1 = 1;']), ['0-4', '2-4']);
});

test('columns named like clause words start no clause', () => {
  assert.deepEqual(folds(['SELECT', '  a,', '  offset,', '  b,', '  c', 'FROM t;']), ['0-5']);
});

test('block comments, runs of line comments and regions fold with their kind', () => {
  const lines = ['/* a', '   b */', '-- one', '-- two', '', '-- alone', 'COMMIT; -- after code', '-- region x', '-- in it', '-- so is this', '--#region y', 'COMMIT;', '-- #endregion', '-- endregion'];
  assert.deepEqual(folds(lines), ['0-1 comment', '2-3 comment', '7-13 region', '8-9 comment', '10-12 region']);
  assert.deepEqual(folds(['/* a', '', 'b */ COMMIT;']), ['0-1 comment']);
  assert.deepEqual(folds(["SELECT '", '/* a', '*/', "-- region' FROM dummy;", '-- region', 'COMMIT;']), ['0-3']);
});

test('the versions of a migration table fold', () => {
  const lines = ['== version = 2', 'COLUMN TABLE t (', '  a INT', ')', '', '== migration = 2', 'ALTER TABLE t', '  ADD (b INT);', ''];
  assert.deepEqual(folds(lines, 'hdbmigrationtable'), ['0-3', '1-2', '5-7', '6-7']);
});

test('the brackets of an R or GraphScript body fold', () => {
  const r = ['PROCEDURE p (OUT o TABLE (a INT)) LANGUAGE RLANG AS', 'BEGIN', "f <- function(x) { # it's {", '  x', '}', 'END'];
  assert.deepEqual(folds(r, 'hdbprocedure'), ['0-4', '1-4', '2-3']);
  const graph = ['PROCEDURE p (OUT n INT) LANGUAGE GRAPH AS', 'BEGIN', '  IF (1 > 0) {', '    n = 1; // }', '  }', 'END'];
  assert.deepEqual(folds(graph, 'hdbprocedure'), ['0-4', '1-4', '2-3']);
});

test('a block without its END does not fold, the blocks around it do', () => {
  assert.deepEqual(folds(['DO BEGIN', 'IF a = 1 THEN', 'CALL p;', 'CALL q;', 'END;', 'SELECT a', 'FROM t;']), ['0-3', '5-6']);
  assert.deepEqual(folds(['DO BEGIN', 'IF a = 1 THEN', 'CALL p;', 'ELSE', 'CALL q;', 'END;']), ['0-4', '1-2']);
  assert.deepEqual(folds(['DO BEGIN', 'WHILE a = 1 DO', 'LOOP', 'CALL p;', 'END WHILE;', 'END;']), ['0-4', '1-3']);
  assert.deepEqual(folds(['DO BEGIN', 'CALL p;', 'CALL q;']), []);
});

test('an END IF without its IF closes nothing', () => {
  assert.deepEqual(folds(['DO BEGIN', 'CALL p;', 'END IF;', 'CALL q;', 'END;', 'SELECT a', 'FROM t;']), ['0-3', '5-6']);
});

test('an open parenthesis ends at its statement, an open string or comment has no range', () => {
  assert.deepEqual(folds(['DO BEGIN', 'x = f(1;', 'CALL p(', '  1', ');', 'END;', 'SELECT a)', 'FROM t;']), ['0-4', '2-3', '6-7']);
  assert.deepEqual(folds(['SELECT a', 'FROM t;', "SELECT 'a", 'FROM t', 'WHERE b = 1;', 'COMMIT;']), ['0-1']);
  assert.deepEqual(folds(['SELECT a', 'FROM t;', '/* a', 'COMMIT;']), ['0-1']);
});

test('texts without code have no ranges', () => {
  for (const text of ['', '\n\n', ';', '-- a', ')', 'END;']) assert.deepEqual(sqlFoldingRanges(text, 'sql'), []);
});

// ---- selection -----------------------------------------------------------------------------------------------------

test('from a name to the expression, the item, the clause and the statement', () => {
  assert.deepEqual(steps('SELECT o.id, SUM(i.pr|ice * i.pieces) AS total FROM orders o;'), [
    'price',
    'i.price',
    'i.price * i.pieces',
    '(i.price * i.pieces)',
    'SUM(i.price * i.pieces)',
    'SUM(i.price * i.pieces) AS total',
    'o.id, SUM(i.price * i.pieces) AS total',
    'SELECT o.id, SUM(i.price * i.pieces) AS total',
    'SELECT o.id, SUM(i.price * i.pieces) AS total FROM orders o',
    'SELECT o.id, SUM(i.price * i.pieces) AS total FROM orders o;',
  ]);
});

test('operations by the precedence of their operators', () => {
  assert.deepEqual(steps('SELECT 1 FROM t WHERE NOT a = -|b * 2 + c + d AND e BETWEEN 1 AND 2 OR f IS NULL').slice(0, 8), [
    'b',
    '-b',
    '-b * 2',
    '-b * 2 + c + d',
    'a = -b * 2 + c + d',
    'NOT a = -b * 2 + c + d',
    'NOT a = -b * 2 + c + d AND e BETWEEN 1 AND 2',
    'NOT a = -b * 2 + c + d AND e BETWEEN 1 AND 2 OR f IS NULL',
  ]);
  assert.deepEqual(steps('SELECT 1 FROM t WHERE x NOT LIKE |a ESCAPE b AND c = 1').slice(0, 3), ['a', 'x NOT LIKE a', 'x NOT LIKE a ESCAPE b']);
  assert.deepEqual(steps('SELECT 1 FROM t WHERE e BETWEEN 1 AND |2 AND c = 1').slice(0, 3), ['2', 'e BETWEEN 1 AND 2', 'e BETWEEN 1 AND 2 AND c = 1']);
});

test('strings, quoted names and variables', () => {
  assert.deepEqual(steps("SELECT 'it|''s' FROM dummy").slice(0, 2), ["it''s", "'it''s'"]);
  assert.deepEqual(steps('SELECT * FROM "S"."my |T" x').slice(0, 4), ['my T', '"my T"', '"S"."my T"', '"S"."my T" x']);
  assert.deepEqual(steps('DO BEGIN a = :lt|.id[1]; END').slice(0, 4), [':lt', ':lt.id', ':lt.id[1]', 'a = :lt.id[1];']);
});

test('joins, windows, CASE expressions and named arguments', () => {
  assert.deepEqual(steps('SELECT 1 FROM a LEFT JOIN b ON a.x| = b.x JOIN c ON 1 = 1').slice(1, 5), [
    'a.x',
    'a.x = b.x',
    'LEFT JOIN b ON a.x = b.x',
    'a LEFT JOIN b ON a.x = b.x JOIN c ON 1 = 1',
  ]);
  assert.deepEqual(steps('SELECT SUM(a) OVER (PARTITION BY b ORDER BY |c) FROM t').slice(0, 4), [
    'c',
    'ORDER BY c',
    '(PARTITION BY b ORDER BY c)',
    'SUM(a) OVER (PARTITION BY b ORDER BY c)',
  ]);
  assert.deepEqual(steps('SELECT CASE WHEN a = 1 THEN |b ELSE c END FROM t').slice(0, 3), ['b', 'WHEN a = 1 THEN b', 'CASE WHEN a = 1 THEN b ELSE c END']);
  assert.deepEqual(steps('CALL p(a => |1, b => 2);'), ['1', 'a => 1', 'a => 1, b => 2', '(a => 1, b => 2)', 'p(a => 1, b => 2)', 'CALL p(a => 1, b => 2);']);
});

test('from a subquery to the query around it', () => {
  assert.deepEqual(steps('SELECT a FROM t WHERE b IN (SELECT |c FROM u) UNION SELECT 1 FROM dummy'), [
    'c',
    'SELECT c',
    'SELECT c FROM u',
    '(SELECT c FROM u)',
    'b IN (SELECT c FROM u)',
    'WHERE b IN (SELECT c FROM u)',
    'SELECT a FROM t WHERE b IN (SELECT c FROM u)',
    'SELECT a FROM t WHERE b IN (SELECT c FROM u) UNION SELECT 1 FROM dummy',
  ]);
});

test('from a statement to its branch, block and routine', () => {
  const branch = 'ELSE x = 2; y = 3;';
  const whole = `IF a = 1 THEN x = 1; ${branch} END IF;`;
  assert.deepEqual(steps(`CREATE PROCEDURE p AS BEGIN ${whole.replace('2', '|2')} CALL q; END;`), [
    '2',
    'x = 2;',
    'x = 2; y = 3;',
    branch,
    whole,
    `${whole} CALL q;`,
    `BEGIN ${whole} CALL q; END`,
    `CREATE PROCEDURE p AS BEGIN ${whole} CALL q; END;`,
  ]);
  assert.deepEqual(steps('DO BEGIN l1: LOOP BR|EAK; END LOOP; END').slice(0, 5), ['BREAK', 'BREAK;', 'LOOP BREAK; END LOOP;', 'l1: LOOP BREAK; END LOOP;', 'BEGIN l1: LOOP BREAK; END LOOP; END']);
});

test('comments, and a cursor between two tokens', () => {
  assert.deepEqual(steps('-- one\n-- t|wo\nCOMMIT;'), ['two', '-- two', '-- one -- two']);
  assert.deepEqual(steps('SELECT a /* b| */ FROM t').slice(0, 3), ['b', '/* b */', 'SELECT a /* b */ FROM t']);
  assert.deepEqual(steps('SELECT f|(a) FROM t').slice(0, 2), ['f', 'f(a)']);
  assert.deepEqual(steps('SELECT f(|a) FROM t').slice(0, 2), ['a', '(a)']);
  assert.deepEqual(steps('COMMIT;\n|\nCOMMIT;'), []);
});

test('the brackets of an R body', () => {
  assert.deepEqual(steps('PROCEDURE p LANGUAGE RLANG AS BEGIN\nx <- f(a[|1], 2)\nEND', 'hdbprocedure').slice(0, 5), ['1', '[1]', 'a[1], 2', '(a[1], 2)', 'x <- f(a[1], 2)']);
});

test('several cursors have steps of their own', () => {
  const found = sqlSelectionRanges('SELECT a, b FROM t', 'sql', [7, 10]);
  assert.deepEqual(found.map((r) => r[0]), [{ start: 7, end: 8 }, { start: 10, end: 11 }]);
});

// ---- samples -------------------------------------------------------------------------------------------------------

test('in every sample, whole and cut off, folding ranges never cross and each step contains the one before', () => {
  const languages = new Set(SQL_INTELLISENSE_LANGUAGES);
  let checked = 0;
  for (const file of walkSamples({ includeBroken: true })) {
    const languageId = sampleLanguageId(file);
    if (languageId === undefined || !languages.has(languageId)) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (isDesignTimeConfigOrKvMode(languageId, text)) continue;
    checked++;
    for (const part of [text, text.slice(0, Math.floor(text.length * 0.6))]) {
      const lineCount = part.split('\n').length;
      const open: number[] = [];
      let previous = -1;
      for (const f of sqlFoldingRanges(part, languageId)) {
        assert.ok(f.start > previous && f.start < f.end && f.end < lineCount, `${file}: ${f.start}-${f.end}`);
        while (open.length > 0 && open[open.length - 1] < f.start) open.pop();
        assert.ok(open.length === 0 || f.end <= open[open.length - 1], `${file}: ${f.start}-${f.end} crosses the range around it`);
        open.push(f.end);
        previous = f.start;
      }
      const offsets = Array.from({ length: 20 }, (_, k) => Math.floor((part.length * k) / 19));
      sqlSelectionRanges(part, languageId, offsets).forEach((ranges, k) => {
        ranges.forEach((r, j) => {
          assert.ok(r.start <= offsets[k] && offsets[k] <= r.end, `${file}: offset ${offsets[k]}`);
          const inner = ranges[j - 1];
          assert.ok(!inner || (r.start <= inner.start && inner.end <= r.end), `${file}: offset ${offsets[k]}`);
        });
      });
    }
  }
  assert.ok(checked > 30);
});
