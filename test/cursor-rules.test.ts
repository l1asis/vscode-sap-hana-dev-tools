/**
 * `HANA-LINT-425` and `HANA-LINT-426`: the use of SQLScript cursors (`docs/specs/diagnostics/type-rules.md` §26, §27).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, type AnalyzerDiagnostic } from '../src/analyzer/types';

const findings = (text: string, rule: string, languageId = 'hanasql'): AnalyzerDiagnostic[] =>
  analyzeDocument({ languageId, text }).filter((d) => d.ruleId === rule);

/** A block that declares two cursors and some variables around `body`. */
const block = (body: string): string => `DO BEGIN
  DECLARE a, b, n INTEGER;
  DECLARE lr ROW (x INTEGER, y INTEGER);
  DECLARE la INTEGER ARRAY;
  DECLARE CURSOR c FOR SELECT id, qty FROM stock;
  DECLARE CURSOR d (p INTEGER) FOR SELECT id FROM stock WHERE id = :p;
  ${body}
END;`;

/** `<verb> <name>` of each `HANA-LINT-426` finding with its place among the same words of the text: `FETCH c 2`. */
const states = (text: string, languageId?: string): string[] =>
  findings(text, 'HANA-LINT-426', languageId).map((d) => {
    const before = text.slice(0, d.end).replace(/\s+/g, ' ');
    const at = /(?:\w+) \S+$/.exec(before)![0];
    return `${at} ${before.split(at).length - 1}`;
  });

const names = (body: string): string[] => {
  const text = block(body);
  return findings(text, 'HANA-LINT-425').map((d) => text.slice(d.start, d.end));
};

// ---- HANA-LINT-425 ---------------------------------------------------------------------------------------------------

test('HANA-LINT-425: a name that is no cursor', () => {
  for (const [statement, verb] of [
    ['OPEN a;', 'OPEN'],
    ['FETCH a INTO b;', 'FETCH'],
    ['CLOSE a;', 'CLOSE'],
    ['FOR r AS a DO n = 1; END FOR;', 'FOR ... AS'],
  ]) {
    const text = block(statement);
    const [found, ...more] = findings(text, 'HANA-LINT-425');
    assert.equal(found?.message, `'a' is not a cursor: ${verb} needs a name that DECLARE CURSOR declares.`, statement);
    assert.equal(found.severity, 'error');
    assert.equal(text.slice(found.start, found.end), 'a');
    assert.deepEqual([more, found.fixes], [[], []]);
  }
  assert.deepEqual(names('lt = SELECT 1 AS x FROM DUMMY; OPEN lt;'), ['lt']);
  assert.deepEqual(names('DECLARE e CONDITION; OPEN e;'), ['e']);
  assert.deepEqual(names('FOR i IN 1 .. 2 DO CLOSE i; END FOR;'), ['i']);
  // a parameter of the cursor is visible only in its query
  assert.deepEqual(names('CLOSE p;'), ['p']);
  // an inner declaration hides the cursor
  assert.deepEqual(names('BEGIN DECLARE c INTEGER; OPEN c; END; OPEN c; CLOSE "C";'), ['c']);
});

test('HANA-LINT-425: a name that is not declared, with a fix for a close one', () => {
  const text = `CREATE PROCEDURE p AS
BEGIN
  DECLARE n INTEGER;
  DECLARE CURSOR c_orders FOR SELECT id FROM orders;
  OPEN c_ordrs;
  FETCH c_orders INTO n;
  CLOSE x_other;
END;`;
  const [typo, other, ...more] = findings(text, 'HANA-LINT-425');
  assert.deepEqual(more, []);
  assert.equal(typo.message, "Cursor 'c_ordrs' is not declared: declare it with DECLARE CURSOR c_ordrs FOR <query>.");
  assert.deepEqual(typo.fixes.map((f) => f.title), ["Replace 'c_ordrs' with 'c_orders'"]);
  assert.match(applyTextEdits(text, typo.fixes[0].edits), /OPEN c_orders;/);
  assert.equal(text.slice(other.start, other.end), 'x_other');
  assert.deepEqual(other.fixes, []);
  // a cursor of an inner block is not visible after it
  assert.deepEqual(names('BEGIN DECLARE CURSOR e FOR SELECT id FROM stock; OPEN e; END; CLOSE e;'), ['e']);
  // the state is not checked before the name is right
  assert.deepEqual(states(text), []);
});

test('HANA-LINT-425: names that may be declared, and statements of other databases', () => {
  // the declaration follows a missing `;`
  assert.deepEqual(names('DECLARE z INTEGER\n DECLARE CURSOR e FOR SELECT id FROM stock;\n OPEN e;'), []);
  // a missing END IF moves the end of the blocks after it
  assert.deepEqual(names('IF :a = 1 THEN BEGIN DECLARE CURSOR e FOR SELECT id FROM stock; END IF; OPEN e; END;'), []);
  assert.deepEqual(names('DECLARE e CURSOR FOR SELECT id FROM stock; OPEN e; FETCH e INTO a; CLOSE e;'), []);
  assert.deepEqual(names('FETCH NEXT e INTO a;'), []);
  assert.deepEqual(names('OPEN e WITH HOLD;'), []);
  assert.deepEqual(names('##IF X\n OPEN e;\n ##ENDIF'), []);
  // words of cursor statements as names
  assert.deepEqual(names('DECLARE open, close INTEGER = 0; open = 1; close = :open;'), []);
});

test('HANA-LINT-425: the number of variables of a FETCH', () => {
  const count = (into: string, open = 'c'): string[] => findings(block(`OPEN ${open}; FETCH ${open.replace(/\(.*/, '')} INTO ${into};`), 'HANA-LINT-425').map((d) => d.message);
  assert.deepEqual(count('a, b'), []);
  assert.deepEqual(count('a'), ["Cursor 'c' returns 2 columns, and this FETCH has 1 variable."]);
  assert.deepEqual(count('a, b, n'), ["Cursor 'c' returns 2 columns, and this FETCH has 3 variables."]);
  assert.deepEqual(count('a, b', 'd(1)'), ["Cursor 'd' returns 1 column, and this FETCH has 2 variables."]);
  assert.deepEqual(count('lr.x, la[1]'), []);
  assert.equal(count('lr.x, la[1], a').length, 1);
  // a row variable takes the row; an unknown or undeclared variable may be one
  assert.deepEqual(count('lr'), []);
  assert.deepEqual(count('unknown'), []);
  assert.deepEqual(count('la'), []);
  // the variables past the last column, or all of them
  assert.deepEqual(names('OPEN c; FETCH c INTO a, b, n, a; FETCH c INTO b;'), ['n, a', 'b']);
});

test('HANA-LINT-425: the columns of the cursor', () => {
  const count = (query: string): number => findings(`DO BEGIN DECLARE a, b INTEGER; DECLARE CURSOR c FOR ${query}; OPEN c; FETCH c INTO a, b; END;`, 'HANA-LINT-425').length;
  for (const query of [
    'SELECT x, y FROM t',
    'SELECT * FROM t',
    'SELECT t.* FROM t',
    'SELECT x, y, t.* FROM t',
    'SELECT DISTINCT x, CASE WHEN y IN (1, 2) THEN 1 ELSE 2 END AS z FROM t FOR UPDATE',
    'WITH q AS (SELECT x, y, z FROM t) SELECT x, y FROM q',
    '(SELECT x, y FROM t) UNION ALL SELECT x, y FROM u ORDER BY 1',
    'SELECT x, y, z FROM t FOR JSON',
  ]) {
    assert.equal(count(query), 0, query);
  }
  for (const query of ['SELECT x FROM t', 'SELECT x, y, z FROM t', 'SELECT COUNT(x, y) FROM t', 'WITH q AS (SELECT x, y FROM t) SELECT x FROM q', 'SELECT x FROM t UNION SELECT x FROM u']) {
    assert.equal(count(query), 1, query);
  }
});

/** The messages about `DECLARE CURSOR c <between> FOR <after>`, with the text of each finding. */
const declared = (after: string, between = ''): string[] => {
  const text = `DO BEGIN DECLARE CURSOR c ${between} FOR ${after}; OPEN c; CLOSE c; END;`;
  return findings(text, 'HANA-LINT-425').map((d) => `${text.slice(d.start, d.end)}: ${d.message}`);
};

test('HANA-LINT-425: a cursor for another statement than a query', () => {
  for (const [statement, article] of [
    ['DELETE FROM parcels', 'a'],
    ["UPDATE parcels SET zone = 'N'", 'an'],
    ['INSERT INTO parcels VALUES (1)', 'an'],
    ['INSERT INTO parcels SELECT id FROM arrivals', 'an'],
    ['UPSERT parcels VALUES (1) WITH PRIMARY KEY', 'an'],
    ['REPLACE parcels VALUES (1) WITH PRIMARY KEY', 'a'],
    ['MERGE INTO parcels AS p USING arrivals AS a ON p.id = a.id WHEN MATCHED THEN DELETE', 'a'],
    ['CALL list_parcels()', 'a'],
    ["EXEC 'SELECT id FROM parcels'", 'an'],
    ["EXECUTE IMMEDIATE 'SELECT id FROM parcels'", 'an'],
    ['TRUNCATE TABLE parcels', 'a'],
    ['CREATE TABLE parcels (id INTEGER)', 'a'],
  ]) {
    const word = statement.split(' ')[0];
    const want = [`${word}: Cursor 'c' needs a query after FOR, not ${article} ${word} statement.`];
    for (const between of ['', '(p INTEGER)', 'WITH HOLD', 'WITHOUT HOLD', '(p INTEGER, q NVARCHAR(5)) WITH HOLD']) {
      assert.deepEqual(declared(statement, between), want, `${between} ${statement}`);
    }
    assert.deepEqual(declared(`/* old */ (${statement})`), want);
  }
  assert.deepEqual(declared('delete from parcels'), ["delete: Cursor 'c' needs a query after FOR, not a DELETE statement."]);
  const [found] = findings('DO BEGIN DECLARE CURSOR c FOR DELETE FROM parcels; END;', 'HANA-LINT-425');
  assert.deepEqual([found.severity, found.fixes], ['error', []]);
});

test('HANA-LINT-425: a cursor for a name', () => {
  for (const name of ['lt_parcels', ':lt_parcels', '"app.db::PARCELS"', 'depot.parcels', '"depot"."parcels"']) {
    assert.deepEqual(declared(name, 'WITH HOLD'), [`${name}: Cursor 'c' needs a query after FOR, not the name '${name}'.`]);
  }
  // no name, and no word of a statement
  for (const other of ['fn_parcels(1)', "'SELECT id FROM parcels'", 'NULL', 'parcels AS p', 'VALUES (1)', 'load.parcels(1)']) assert.deepEqual(declared(other), [], other);
});

test('HANA-LINT-425: a word close to SELECT is a name or a misspelling, never both', () => {
  for (const between of ['', '(p INTEGER)', 'WITH HOLD', '(p INTEGER) WITHOUT HOLD']) {
    const rules = (after: string): string[] =>
      analyzeDocument({ languageId: 'hanasql', text: `DO BEGIN DECLARE CURSOR c ${between} FOR ${after}; OPEN c; CLOSE c; END;` })
        .filter((d) => d.severity === 'error')
        .map((d) => d.ruleId);
    assert.deepEqual(rules('selct'), ['HANA-LINT-425'], between);
    assert.deepEqual(rules('selct.parcels'), ['HANA-LINT-425'], between);
    assert.deepEqual(rules('SELCT id FROM parcels'), ['HANA-SYN-021'], between);
    assert.deepEqual(rules('SELCT ::ROWCOUNT'), ['HANA-SYN-021'], between);
  }
});

test('HANA-LINT-425: each form of a query', () => {
  for (const query of [
    'SELECT id FROM parcels',
    'select id from parcels',
    '(SELECT id FROM parcels)',
    '((SELECT id FROM parcels) UNION ALL (SELECT id FROM arrivals)) ORDER BY 1',
    'WITH q AS (SELECT id FROM parcels) SELECT id FROM q',
    'SELECT id FROM parcels FOR UPDATE',
    'SELECT id FROM parcels FOR UPDATE OF parcels.id NOWAIT',
    'SELECT * FROM :lt_parcels',
    "SELECT REPLACE(zone, 'N', 'S') FROM parcels",
    '/* DELETE */ SELECT id FROM parcels -- UPDATE\n',
  ]) {
    for (const between of ['', '(p INTEGER)', 'WITH HOLD', '(p INTEGER) WITHOUT HOLD']) assert.deepEqual(declared(query, between), [], `${between} ${query}`);
  }
});

test('HANA-LINT-425: declarations of cursors in routines of every kind', () => {
  for (const [text, languageId] of [
    ['CREATE PROCEDURE p AS CURSOR c FOR DELETE FROM parcels; BEGIN OPEN c; END;', 'hanasql'],
    // no statement uses the cursor
    ['PROCEDURE "app::p" AS BEGIN DECLARE CURSOR c FOR CALL "app::q"(); END', 'hdbprocedure'],
    ['FUNCTION "app::f" () RETURNS n INTEGER AS BEGIN DECLARE CURSOR c FOR :lt; n = 1; END;', 'hdbfunction'],
    ['LIBRARY "app::l" AS BEGIN PUBLIC PROCEDURE p () AS BEGIN DECLARE CURSOR c FOR DELETE FROM parcels; END; END;', 'hdblibrary'],
  ]) {
    assert.equal(findings(text, 'HANA-LINT-425', languageId).length, 1, text);
  }
});

test('HANA-LINT-405: the parameters of a cursor are declared for its query alone', () => {
  for (const head of ['CURSOR e (p INTEGER, q INTEGER)', 'e CURSOR (p INTEGER, q INTEGER)', 'e CURSOR (p INTEGER, q INTEGER) WITH HOLD']) {
    const undeclared = (rest: string): string[] => {
      const text = `DO BEGIN DECLARE n INTEGER; DECLARE ${head} FOR SELECT id FROM stock WHERE id = :p AND qty > :${rest}; END;`;
      return findings(text, 'HANA-LINT-405').map((d) => text.slice(d.start, d.end));
    };
    assert.deepEqual(undeclared('q'), [], head);
    assert.deepEqual(undeclared('x'), ['x'], head);
    assert.deepEqual(undeclared('q; OPEN e(1, 2); n = :p'), ['p'], head);
  }
  // the columns of the query are no variables, with or without parameters and a FOR
  for (const head of ['CURSOR e', 'e CURSOR', 'e CURSOR WITH HOLD', 'e CURSOR (p INTEGER)']) {
    for (const query of ['FOR SELECT id FROM stock WHERE id = qty AND zone = bin', 'FOR (SELECT id FROM stock WHERE id = qty)', '(SELECT id FROM stock WHERE id = qty)']) {
      if (/\(p/.test(head) && !query.startsWith('FOR')) continue;
      assert.deepEqual(findings(`DO BEGIN DECLARE ${head} ${query}; END;`, 'HANA-LINT-405'), [], `${head} ${query}`);
    }
  }
});

test('HANA-LINT-425: declarations that stay silent', () => {
  const count = (text: string): number => findings(text, 'HANA-LINT-425').length;
  // a syntax error in the statement
  for (const broken of ['DELETE FROM parcels WHERE', 'INSERT INTO parcels (id', '']) assert.equal(count(`DO BEGIN DECLARE CURSOR c FOR ${broken}; OPEN c; END;`), 0, broken);
  assert.equal(count('DO BEGIN DECLARE CURSOR c FOR DELETE FROM parcels\n OPEN c; END;'), 0);
  // an error in another statement does not matter
  assert.equal(count('DO BEGIN DECLARE CURSOR c FOR DELETE FROM parcels; OPEN c; SELECT id FROM parcels WHERE; END;'), 1);
  assert.equal(count('DO BEGIN ##IF X\n DECLARE CURSOR c FOR DELETE FROM parcels;\n ##ENDIF\n END;'), 0);
  assert.equal(count('DO BEGIN DECLARE c CURSOR FOR DELETE FROM parcels; END;'), 0);
  // the columns of the query in the INSERT are not those of the cursor
  assert.equal(count('DO BEGIN DECLARE n INTEGER; DECLARE CURSOR c FOR INSERT INTO parcels SELECT id, zone FROM arrivals; OPEN c; FETCH c INTO n; END;'), 1);
});

// ---- HANA-LINT-426 ---------------------------------------------------------------------------------------------------

test('HANA-LINT-426: messages, severities and spans', () => {
  const text = block('FETCH c INTO a, b; OPEN c; OPEN c; FOR r AS c DO n = 1; END FOR;');
  assert.deepEqual(
    findings(text, 'HANA-LINT-426').map((d) => [d.severity, d.message, text.slice(d.start, d.end), d.fixes.length]),
    [
      ['error', "Cursor 'c' is not open at this FETCH: open it first with OPEN c.", 'c', 0],
      ['warning', "Cursor 'c' is already open: this OPEN fails, or starts again at the first row. Close the cursor first with CLOSE c.", 'c', 0],
    ]
  );
});

/** Bodies with the findings that they give. */
const flows = (cases: readonly (readonly [string, string[]])[]): void => {
  for (const [body, want] of cases) assert.deepEqual(states(block(body)), want, body);
};

test('HANA-LINT-426: statements in a row', () => {
  flows([
    ['OPEN c; FETCH c INTO a, b; CLOSE c;', []],
    ['OPEN c; CLOSE c; OPEN c; CLOSE c;', []],
    ['OPEN c; CLOSE c; FETCH c INTO a, b;', ['FETCH c 1']],
    // one finding for a missing OPEN
    ['FETCH c INTO a, b; FETCH c INTO a, b; OPEN c;', ['FETCH c 1']],
    ['OPEN d(1); OPEN c; OPEN d(2);', ['OPEN d 2']],
    // CLOSE of a closed cursor is not reported
    ['CLOSE c; CLOSE c; OPEN c;', []],
    // a transaction that ends does not close the cursor
    ['OPEN c; COMMIT; OPEN c;', ['OPEN c 2']],
  ]);
});

test('HANA-LINT-426: branches', () => {
  flows([
    ['IF :n = 1 THEN OPEN c; END IF; FETCH c INTO a, b;', []],
    ['IF :n = 1 THEN OPEN c; ELSE OPEN c; END IF; OPEN c;', ['OPEN c 3']],
    ['IF :n = 1 THEN OPEN c; ELSEIF :n = 2 THEN OPEN c; END IF; OPEN c;', []],
    ['IF :n = 1 THEN OPEN c; ELSEIF :n = 2 THEN CLOSE c; ELSE OPEN c; END IF; OPEN c; FETCH c INTO a, b;', []],
    ['OPEN c; IF :n = 1 THEN CLOSE c; END IF; OPEN c;', []],
    ['OPEN c; IF :n = 1 THEN OPEN c; END IF;', ['OPEN c 2']],
    ['IF :n = 1 THEN a = 1; ELSE FETCH c INTO a, b; END IF;', ['FETCH c 1']],
    ['BEGIN OPEN c; END; BEGIN OPEN c; END;', ['OPEN c 2']],
    // a branch that leaves does not count
    ['IF :n = 1 THEN RETURN; ELSE OPEN c; END IF; OPEN c;', ['OPEN c 2']],
    ['OPEN c; IF :n = 1 THEN CLOSE c; RETURN; END IF; OPEN c;', ['OPEN c 2']],
    ["OPEN c; IF :n = 1 THEN CLOSE c; SIGNAL SQL_ERROR_CODE 10001 SET MESSAGE_TEXT = 'x'; END IF; OPEN c;", ['OPEN c 2']],
    ['RETURN; FETCH c INTO a, b;', []],
    ['IF :n = 1 THEN RETURN; ELSE RETURN; END IF; FETCH c INTO a, b;', []],
  ]);
});

test('HANA-LINT-426: loops', () => {
  flows([
    ['WHILE :n < 3 DO FETCH c INTO a, b; END WHILE;', ['FETCH c 1']],
    ['OPEN c; WHILE NOT c::NOTFOUND DO FETCH c INTO a, b; END WHILE; OPEN c;', ['OPEN c 2']],
    ['LOOP OPEN c; FETCH c INTO a, b; CLOSE c; END LOOP;', []],
    ['LOOP FETCH c INTO a, b; OPEN c; END LOOP;', []],
    ['LOOP OPEN c; OPEN c; CLOSE c; END LOOP;', ['OPEN c 2']],
    ['OPEN c; LOOP FETCH c INTO a, b; IF c::NOTFOUND THEN CLOSE c; BREAK; END IF; END LOOP; OPEN c;', []],
    ['FOR i IN 1 .. 3 DO OPEN c; END FOR; FETCH c INTO a, b;', []],
    ['LOOP LOOP OPEN c; BREAK; END LOOP; FETCH c INTO a, b; BREAK; END LOOP; FETCH c INTO a, b;', []],
    // declared anew in each round
    ['LOOP DECLARE CURSOR e FOR SELECT id FROM stock; FETCH e INTO a; OPEN e; END LOOP;', ['FETCH e 1']],
    ['LOOP IF :n = 1 THEN CONTINUE; END IF; OPEN c; OPEN c; END LOOP;', ['OPEN c 2']],
  ]);
});

test('HANA-LINT-426: FOR loops over a cursor', () => {
  flows([
    ['FOR r AS c DO n = r.id; END FOR; FOR r AS c DO n = r.id; END FOR; OPEN c;', []],
    ['FOR r AS c DO n = r.id; END FOR; FETCH c INTO a, b;', ['FETCH c 1']],
    ['FOR r AS c DO FETCH c INTO a, b; END FOR;', []],
    ['FOR r AS c DO OPEN c; END FOR;', []],
    ['FOR r AS d(1) DO FOR s AS d(2) DO n = 1; END FOR; END FOR;', []],
    // the loop starts an open cursor again, and closes it
    ['OPEN d(1); FOR r AS d(1) DO n = 1; END FOR;', []],
    ['OPEN c; FOR r AS c DO n = 1; END FOR; FETCH c INTO a, b;', ['FETCH c 1']],
    ['OPEN c; CLOSE c; FOR r AS c DO n = 1; END FOR;', []],
    // left before the last row
    ['FOR r AS c DO BREAK; END FOR; FETCH c INTO a, b;', []],
    ['FOR r AS c DO LOOP BREAK; END LOOP; END FOR; FETCH c INTO a, b;', ['FETCH c 1']],
    // another cursor in the loop
    ['FOR r AS c DO OPEN d(1); CLOSE d; END FOR; FETCH d INTO a;', []],
    ['FOR r AS c DO FETCH d INTO a; END FOR;', ['FETCH d 1']],
  ]);
});

test('HANA-LINT-426: handlers', () => {
  flows([
    ['DECLARE EXIT HANDLER FOR SQLEXCEPTION CLOSE c; OPEN c; OPEN c;', ['OPEN c 2']],
    ['DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN FETCH c INTO a, b; OPEN c; END; FETCH c INTO a, b;', ['FETCH c 2']],
    ['DECLARE EXIT HANDLER FOR SQLEXCEPTION IF :n = 1 THEN OPEN c; ELSE CLOSE c; END IF; OPEN c; OPEN c;', ['OPEN c 3']],
    // the block may end before its last statement
    ['BEGIN DECLARE EXIT HANDLER FOR SQLEXCEPTION n = 1; OPEN c; END; OPEN c;', []],
    ['BEGIN DECLARE EXIT HANDLER FOR SQLEXCEPTION n = 1; n = 2; RETURN; END; FETCH c INTO a, b;', ['FETCH c 1']],
    ['OPEN c; BEGIN DECLARE EXIT HANDLER FOR SQLEXCEPTION CLOSE c; n = 2; END; OPEN c;', []],
    ['IF :n = 1 THEN DECLARE EXIT HANDLER FOR SQLEXCEPTION n = 1; OPEN c; ELSE OPEN c; END IF; OPEN c;', []],
    // the statement after a failed one runs
    ['DECLARE CONTINUE HANDLER FOR SQLEXCEPTION n = 1; OPEN c; OPEN c; FETCH c INTO a, b;', []],
    ['DECLARE CONTINUE HANDLER FOR SQLEXCEPTION n = 1; FETCH c INTO a, b;', ['FETCH c 1']],
    ['DECLARE CONTINUE HANDLER FOR SQLEXCEPTION OPEN c; FETCH c INTO a, b;', []],
    ['OPEN c; BEGIN DECLARE CONTINUE HANDLER FOR SQLEXCEPTION n = 1; IF :n = 1 THEN CLOSE c; SIGNAL SQL_ERROR_CODE 10001; END IF; OPEN c; END;', []],
    ['BEGIN DECLARE CONTINUE HANDLER FOR SQLEXCEPTION n = 1; n = 2; END; OPEN c; OPEN c;', ['OPEN c 2']],
    // the routine expects the error
    ['DECLARE EXIT HANDLER FOR SQL_ERROR_CODE 1354 n = 1; FETCH c INTO a, b; OPEN c; OPEN c;', ['OPEN c 2']],
    ['DECLARE twice CONDITION FOR SQL_ERROR_CODE 1304; OPEN c; OPEN c;', []],
  ]);
});

test('HANA-LINT-426: the attributes of a cursor test its state', () => {
  flows([
    ['OPEN c; IF c::ISCLOSED THEN OPEN c; END IF;', []],
    ['IF NOT c::ISCLOSED THEN FETCH c INTO a, b; END IF;', []],
    ['IF NOT c::NOTFOUND THEN FETCH c INTO a, b; END IF;', []],
    ['OPEN c; IF c::NOTFOUND THEN n = c::ROWCOUNT; END IF; OPEN c;', ['OPEN c 2']],
    ['IF :n = 1 THEN a = 1; ELSEIF c::ISCLOSED THEN a = 2; ELSE FETCH c INTO a, b; END IF; FETCH c INTO a, b;', []],
    ['OPEN d(1); IF c::ISCLOSED THEN OPEN d(1); END IF;', ['OPEN d 2']],
  ]);
});

test('HANA-LINT-426: routines of every kind, each cursor in its scope', () => {
  const fetch = 'DECLARE CURSOR c FOR SELECT id FROM stock; FETCH c INTO n;';
  for (const [text, languageId] of [
    [`CREATE PROCEDURE p AS BEGIN DECLARE n INTEGER; ${fetch} END;`, 'hanasql'],
    [`CREATE PROCEDURE p AS n INTEGER; CURSOR c FOR SELECT id FROM stock; BEGIN FETCH c INTO n; END;`, 'hanasql'],
    [`PROCEDURE "app::p" AS BEGIN DECLARE n INTEGER; ${fetch} END`, 'hdbprocedure'],
    [`FUNCTION "app::f" () RETURNS n INTEGER AS BEGIN ${fetch} END;`, 'hdbfunction'],
    [`LIBRARY "app::l" AS BEGIN PUBLIC PROCEDURE p () AS BEGIN DECLARE n INTEGER; ${fetch} END; END;`, 'hdblibrary'],
    [`CREATE TRIGGER t AFTER INSERT ON stock FOR EACH ROW BEGIN DECLARE n INTEGER; ${fetch} END;`, 'hanasql'],
  ]) {
    assert.deepEqual(states(text, languageId), ['FETCH c 1'], text);
  }
  // the inner cursor of the name is another one
  flows([['OPEN c; BEGIN DECLARE CURSOR c FOR SELECT id FROM stock; OPEN c; CLOSE c; END; FETCH c INTO a, b; OPEN c;', ['OPEN c 3']]]);
  // one body does not see the statements of another
  const p = (name: string): string => `CREATE PROCEDURE ${name} AS BEGIN DECLARE CURSOR c FOR SELECT id FROM stock; OPEN c; END;`;
  assert.deepEqual(states(`${p('p1')}\n${p('p2')}`), []);
  assert.deepEqual(findings('OPEN c;\nFETCH c INTO n;', 'HANA-LINT-425'), []);
});

test('HANA-LINT-426: broken code stays silent', () => {
  flows([
    // CLOSE is part of the statement before it
    ['OPEN c;\n n = 1\n CLOSE c;\n OPEN c;', []],
    ['OPEN c;\n FETCH c INTO a, b\n CLOSE c;\n OPEN c;', []],
    ['OPEN c; IF :n = 1 THEN CLOSE c; OPEN c; OPEN c;', []],
    ['ELSE OPEN c; OPEN c;', []],
    ['END LOOP; OPEN c; OPEN c;', []],
    ['##IF X\n OPEN c;\n ##ELSE\n OPEN c;\n ##ENDIF', []],
    ['DECLARE CURSOR c FOR SELECT id FROM stock; OPEN c; OPEN c;', []],
  ]);
  const text = block('OPEN c; OPEN c;');
  for (let end = 0; end < text.length; end += 7) assert.doesNotThrow(() => analyzeDocument({ languageId: 'hanasql', text: text.slice(0, end) }));
});
