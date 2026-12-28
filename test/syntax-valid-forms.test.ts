import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaObjects } from '../src/analyzer/schema-extract';
import { applyTextEdits, DEFAULT_ANALYZER_OPTIONS, type AnalyzerDiagnostic } from '../src/analyzer/types';
import { formatDocument } from '../src/formatter/dispatch';

const check = (languageId: string, text: string): AnalyzerDiagnostic[] =>
  analyzeDocument({
    languageId,
    text,
    options: { ...DEFAULT_ANALYZER_OPTIONS, security: false, performance: false, migration: false, calculationView: false, syntax: true },
  }).filter((d) => d.category === 'syntax');

const rules = (languageId: string, text: string): string[] => check(languageId, text).map((d) => `${d.ruleId} ${d.message}`);
const valid = (languageId: string, ...texts: string[]): void => {
  for (const text of texts) assert.deepEqual(rules(languageId, text), [], text);
};
const reported = (languageId: string, text: string, message: string): void =>
  assert.ok(rules(languageId, text).includes(message), `${text}\n${rules(languageId, text).join('\n')}`);

/** The formatter's output, which formats to itself. */
const format = (languageId: string, text: string): string => {
  const out = formatDocument(languageId, text);
  assert.equal(formatDocument(languageId, out), out);
  return out;
};
const body = (statements: string): string => `PROCEDURE "p" () AS BEGIN\n${statements}\nEND`;

test('HANA-SYN-026: a CDS element may have the name of a keyword', () => {
  for (const languageId of ['hdbdd', 'hdbcds']) {
    valid(
      languageId,
      'type Contact { TYPE : String(30); entity : type of Person.ID; };',
      'entity E { key Type : Integer; virtual entity : Integer; element type : String(3) not null; };',
      'type T { type : array of { a : Integer; }; b : Integer; };'
    );
    // Declarations inside a context are no elements
    valid(languageId, 'context c { type Type : String(3); entity Entity { key id : Integer; }; type Rec { a : Integer; }; };');
    reported(languageId, 'type T { TYPE String(30); };', "HANA-SYN-026 Expected ':' after CDS field 'TYPE' before 'String'.");
    reported(languageId, 'type T { TYPE : ; };', "HANA-SYN-026 Expected type specification after ':' for CDS field 'TYPE'.");
    reported(languageId, 'entity E { key entity Integer; };', "HANA-SYN-026 Expected ':' after CDS field 'entity' before 'Integer'.");
    reported(languageId, 'entity E {\n type : Integer\n b : Integer;\n};', "HANA-SYN-026 Missing ';' at end of CDS member 'type' before 'b'.");
  }
});

test('the elements named like a CDS keyword are columns of the entity', () => {
  const text = 'entity Contact { key ID : Integer; TYPE : String(30); entity : Integer; };';
  const [entity] = extractSchemaObjects({ file: 'Contact.hdbcds', root: '', path: 'Contact.hdbcds', languageId: 'hdbcds', text });
  assert.deepEqual(entity.columns?.map((c) => c.name), ['ID', 'TYPE', 'entity']);
});

test("HANA-SYN-026: 'nullable' before a CDS element is reported once and moved after the type", () => {
  const message = (old: string, now: string): string =>
    `HANA-SYN-026 '${old}' before a CDS element is not valid since SAP HANA 1.0 SPS 07; write '${now}' after the type.`;
  const cases: [string, string, string][] = [
    ['nullable hour : Integer;', 'hour : Integer null;', message('nullable', 'null')],
    ['not nullable hour : Integer;', 'hour : Integer not null;', message('not nullable', 'not null')],
    ['nullable hour : Integer null;', 'hour : Integer null;', message('nullable', 'null')],
    ['not nullable hour : Decimal(5, 2) ;', 'hour : Decimal(5, 2) not null ;', message('not nullable', 'not null')],
  ];
  for (const [old, now, expected] of cases) {
    const text = `entity E { key id : Integer; ${old} };`;
    const found = check('hdbdd', text);
    assert.deepEqual(found.map((d) => `${d.ruleId} ${d.message}`), [expected]);
    const fixed = applyTextEdits(text, found[0].fixes[0].edits);
    assert.equal(fixed, `entity E { key id : Integer; ${now} };`);
    valid('hdbdd', fixed);
  }
  valid('hdbdd', 'entity E { key id : Integer; nullable : Integer; };');
  reported('hdbdd', 'entity E { nullable hour Integer; };', "HANA-SYN-026 Expected ':' after CDS field 'nullable' before 'hour'.");
  // No QuickFix where the end of the element is unknown
  assert.deepEqual(check('hdbdd', 'entity E { nullable hour : Integer };')[0].fixes, []);
});

test('HANA-SYN-024: a number may end with its point', () => {
  valid('hanasql', 'SELECT (1.+ 0.05 * x), 1.*2, (2.), 1.E3, 1.e-3, .5 FROM t WHERE a > 1. AND b < 3.;');
  valid('hdbprocedure', body('FOR i IN 1..3 DO x = 1.; END FOR;'));
  reported('hanasql', 'SELECT 1.a FROM t;', "HANA-SYN-024 Stray '.' separator; missing name part before '.'.");
  reported('hanasql', 'SELECT t. + 1 FROM t;', "HANA-SYN-024 Stray '.' separator; missing name part after '.'.");
  assert.ok(check('hanasql', 'SELECT 1..2 FROM t;').length > 0);
  assert.equal(format('hanasql', 'select 1.+ x, 1.*2, 1.E3 from t;'), 'SELECT\n    1. + x,\n    1. * 2,\n    1.E3\nFROM t;\n');
  // a point after a keyword and a space starts a number
  valid('hanasql', 'SELECT .5, CASE WHEN a > .5 THEN .25 ELSE .75 END FROM t WHERE a BETWEEN .5 AND .7;');
  assert.equal(format('hanasql', 'select .5 from t where a between .5 and .7;'), 'SELECT .5\nFROM t\nWHERE a BETWEEN .5 AND .7;\n');
});

test('HANA-SYN-041 / HANA-SYN-025: SEQUENTIAL EXECUTION at the start of a branch or loop body', () => {
  valid(
    'hdbprocedure',
    body('IF :a = 1 THEN SEQUENTIAL EXECUTION\n  DELETE FROM t;\nELSEIF :a = 2 THEN SEQUENTIAL EXECUTION\n  x = 1;\nELSE SEQUENTIAL EXECUTION\n  IF :b = 1 THEN x = 2; END IF;\nEND IF;'),
    body('WHILE :a < 3 DO SEQUENTIAL EXECUTION\n  DECLARE v INT;\n  a = :a + 1;\nEND WHILE;'),
    body('DECLARE CURSOR c FOR SELECT a FROM t;\nFOR r AS c DO\n  SEQUENTIAL EXECUTION\n  DELETE FROM t2;\nEND FOR;\nFOR i IN 1..3 DO SEQUENTIAL EXECUTION x = :i; END FOR;'),
    body('LOOP SEQUENTIAL EXECUTION\n  BREAK;\nEND LOOP;')
  );
  // The other block modifiers belong to BEGIN, and a statement needs its `;` after the modifier too
  reported('hdbprocedure', body('LOOP PARALLEL EXECUTION\n  BREAK;\nEND LOOP;'), "HANA-SYN-028 'PARALLEL EXECUTION' is only valid on a 'BEGIN' block.");
  assert.ok(rules('hdbprocedure', body('LOOP SEQUENTIAL\n  BREAK;\nEND LOOP;')).some((r) => r.startsWith('HANA-SYN-041')));
  reported('hdbprocedure', body('LOOP SEQUENTIAL EXECUTION\n  DELETE FROM t WHERE a = 1\n  INSERT INTO t VALUES (1);\nEND LOOP;'), "HANA-SYN-025 Missing ';' at end of preceding statement before 'INSERT'.");
});

test('HANA-SYN-041: START TASK is a statement, START alone is none', () => {
  valid('hanasql', "START TASK \"SALES\".\"load::orders\" ASYNC ('region' => '''EU''', day => 3);", 'START TASK sync_orders PROCEDURE PARAMETERS (a, b);\nSELECT 1 FROM DUMMY;');
  valid('hdbprocedure', body('START TASK sync_orders;'), body("EXEC 'START TASK sync_orders';"));
  reported('hanasql', 'START sync_orders;', "HANA-SYN-041 Invalid statement start: unexpected identifier 'START'; expected a SQL statement.");
  assert.ok(rules('hdbprocedure', body('START TASKS sync_orders;')).some((r) => r.startsWith('HANA-SYN-041')));
});

test('HANA-SYN-024: a library member with blanks around the colon', () => {
  const D = 'DECLARE x INT;\nDECLARE y INT;\n';
  const forms = [
    'x = @v;', 'x = :y + @v;', 'x = @v + :y;', 'x = @f(1);', 'x = -@v;', "x = @v || 'a';", 'x = ABS(@v) * (@v);', 'DECLARE z INT = @v;',
    'SELECT @v INTO x FROM DUMMY;', 'SELECT DISTINCT @v AS a, @f(1) b FROM DUMMY;', 'SELECT n FROM t WHERE 1 = @v;', 'SELECT n FROM t WHERE @v = 1 AND n = 2;',
    'SELECT n FROM t WHERE n BETWEEN 1 AND @v;', 'SELECT n FROM t WHERE n IN (1, @v);', 'SELECT n FROM t WHERE @v IS NOT NULL;', 'SELECT n FROM t GROUP BY n HAVING MAX(n) > @v ORDER BY @v;',
    'INSERT INTO t VALUES (@v, 1);', 'UPDATE t SET n = @v WHERE n = @v;', 'IF @v = 1 THEN x = 1; ELSEIF @v > 2 THEN x = 2; END IF;', 'WHILE @v < 3 DO x = 1; END WHILE;',
    'FOR i IN 1..@v DO x = 1; END FOR;', 'x = CASE @v WHEN 1 THEN @v ELSE @v END;', 'x = CASE :y WHEN @v THEN 1 END;', 'CALL p(@v);', 'CALL p(1, @v, a => @v);', 'CALL @p(@v);',
    'EXEC @v;', 'EXECUTE IMMEDIATE @v INTO x USING @v;', 'SELECT a.n FROM @tf(1) AS a INNER JOIN @tf(2) AS b ON a.n = b.n;', '@v = @v;',
  ];
  for (const library of ['lib', '"app::Lib"', 'sch.lib', '"S"."Lib"']) {
    for (const colon of [':', ': ', ' :', ' : ', ':\n', ' /* c */ : ']) {
      for (const form of forms) {
        const text = body(D + form.replace(/@/g, () => library + colon));
        valid('hdbprocedure', text);
        valid('hdbprocedure', format('hdbprocedure', text));
      }
    }
  }
  valid('hdbprocedure', body(`${D}x = lib: "V";\nx = lib :"V";\nx = lib: load;\nx = lib :commit;\nx = load: v;\nx = date: v;`));
  // a name that an alias of `USING` declares, and one named like a variable of another routine
  valid('hdbprocedure', 'PROCEDURE "p" () AS BEGIN USING "app::lib" AS u; DECLARE x INT = u: v; x = u :f(:x); END');
  // an alias may be a word that is a keyword or a function without it
  for (const alias of ['source', 'load', 'date', 'max', 'round', 'week']) {
    valid('hdbprocedure', `PROCEDURE "p" () AS BEGIN USING "app::lib" AS ${alias}; DECLARE x INT; x = ${alias} :v; x = :x + ${alias} :f(1); END`);
    assert.notDeepEqual(rules('hdbprocedure', `PROCEDURE "p" () AS BEGIN USING "app::lib" AS lib; DECLARE x INT; DECLARE v INT; x = ${alias} :v; END`), [], alias);
  }
});

test('HANA-SYN-024: a missing operator before a variable is no library member', () => {
  const D = 'DECLARE a INT;\nDECLARE b INT;\nDECLARE x INT;\n';
  for (const statement of [
    // variables, a parameter of the call, columns
    'x = a :b;', 'x = :a + b :x;', 'CALL p(a :b);', 'SELECT a :b INTO x FROM DUMMY;', 'IF a :b = 1 THEN x = 1; END IF;', 'x = a : b;',
    'SELECT t.n :b FROM t;', 'SELECT z.n :b FROM t AS z;', 'SELECT n FROM t WHERE n :b = 1;',
    // whole conditions
    'SELECT n FROM t WHERE m :b;', 'IF m :b THEN x = 1; END IF;', 'IF (m :b) THEN x = 1; END IF;', 'SELECT n FROM t WHERE n = 1 AND m :b;',
    // a keyword, a function, a field of a row
    'x = source :b;', 'x = round :b;', 'SELECT m :b.n FROM t;',
  ]) {
    assert.notDeepEqual(rules('hdbprocedure', body(D + statement)), [], statement);
  }
  reported('hdbprocedure', body(`${D}x = a :b;`), "HANA-SYN-042 Unexpected ':b' after assignment; expected ';'.");
  reported('hdbprocedure', body(`${D}CALL p(a :b);`), "HANA-SYN-023 Expected ',' before ':b'.");
  reported('hdbprocedure', body(`${D}lt = APPLY_FILTER(orders :b);`), "HANA-SYN-023 Expected ',' before ':b'.");
  // the table is created in the same text
  assert.notDeepEqual(rules('hanasql', 'CREATE TABLE t (n INT, m INT);\nDO BEGIN DECLARE v INT; SELECT n :v FROM t; END;'), []);
  for (const statement of ['x = lib: select;', 'x = lib: ;']) assert.notDeepEqual(rules('hdbprocedure', body(D + statement)), [], statement);
});

test('format: blanks around the colon of a library member', () => {
  const lines = (statements: string): string[] => format('hdbprocedure', body(statements)).split('\n').slice(3, -2).map((l) => l.trim());
  assert.deepEqual(lines('x = lib:v; x = lib: v; x = lib : v; x = lib :v; x = lib: f(1); x = lib :f(1); x = "Lib" : "V";'), [
    'x = lib:v;', 'x = lib: v;', 'x = lib: v;', 'x = lib :v;', 'x = lib: f(1);', 'x = lib :f(1);', 'x = "Lib": "V";',
  ]);
  // the names keep their case, also where they are keywords
  assert.deepEqual(lines('x = Load: Commit; call Tools: Open(1);'), ['x = Load: Commit;', 'CALL Tools: Open(1);']);
});

test('HANA-SYN-024: a library member with a quoted name', () => {
  valid(
    'hdbprocedure',
    body('b = lib:"get_rate"(1);'),
    body('b = lib:"get_rate"(1) + 2;'),
    body('DECLARE b INT = lib:"app::get_rate"(1);'),
    body('lib:"print_all"(:a);\nCALL lib:"print_all"(:a);'),
    body('b = lib:"rate count";')
  );
  reported('hdbprocedure', body('b = lib:"get_rate"(1) 2;'), "HANA-SYN-042 Unexpected '2' after assignment; expected ';'.");
  assert.equal(
    format('hdbprocedure', body('b = lib:"get_rate"(1); call "lib":run(1); c = lib:rowcount + lib:"rate count" + :"my var";')),
    'PROCEDURE "p" ()\nAS\nBEGIN\n    b = lib:"get_rate"(1);\n    CALL "lib":run(1);\n    c = lib:rowcount + lib:"rate count" + :"my var";\nEND\n'
  );
});

test('HANA-SYN-024: a quoted function in the arguments of MAP_MERGE and MAP_REDUCE', () => {
  valid('hdbprocedure', body('o = MAP_MERGE(:lt, "f_map" (:lt."A.B"));'));
  valid('hdbprocedure', body('o = MAP_REDUCE(:lt, "f_map" (:lt.id) GROUP BY id AS g, "f_reduce" (g.id));'));
  // The heuristic, where the parser stops at an unknown clause
  valid('hdbprocedure', body('o = MAP_MERGE(:lt, "f_map" (:lt.id));\nCALL p() IN DEBUG MODE;'));
  reported('hdbprocedure', body('o = SELECT "PRICE" (1.0 + :tax) FROM t;'), `HANA-SYN-024 Missing operator between "PRICE" and '('.`);
});

test('HANA-SYN-042: a value may be a set operation of parenthesized queries', () => {
  const fn = (value: string): string => `FUNCTION "f" () RETURNS TABLE (a INT) AS BEGIN\n  RETURN ${value};\nEND`;
  valid(
    'hdbfunction',
    fn('(SELECT a FROM t) UNION (SELECT a FROM u)'),
    fn('(SELECT a FROM t) UNION ALL (SELECT a FROM u) ORDER BY a'),
    fn('((SELECT a FROM t) INTERSECT (SELECT a FROM u)) LIMIT 3')
  );
  valid('hanasql', 'SELECT a FROM t WHERE a IN ((SELECT a FROM u) UNION (SELECT a FROM w)) AND b = (((SELECT 1 FROM u) EXCEPT (SELECT 2 FROM u)) LIMIT 1);');
  valid('hdbprocedure', body('lt = (SELECT a FROM t) EXCEPT (SELECT a FROM u);\nn = (SELECT COUNT(*) FROM t) + 1;'));
  assert.ok(check('hdbfunction', fn('(SELECT a FROM t) UNION')).length > 0);
  assert.ok(check('hdbfunction', fn('(SELECT a FROM t) (SELECT a FROM u)')).length > 0);
  assert.ok(check('hdbfunction', fn('(1 + a) UNION (SELECT a FROM u)')).length > 0);
});

test('HANA-SYN-024: a comma ends the condition of a join', () => {
  valid(
    'hdbview',
    'VIEW "v" AS SELECT t.a FROM t JOIN u ON t.a = u.a, (SELECT b FROM w WHERE b = 1) AS x WITH READ ONLY',
    'VIEW "v" AS SELECT t.a FROM t JOIN u ON t.a = f(u.a, 1), x AS y WHERE y.a = 1 WITH READ ONLY'
  );
  assert.ok(check('hdbview', 'VIEW "v" AS SELECT t.a FROM t JOIN u ON t.a = , x AS y WITH READ ONLY').length > 0);
});

test('tables: quoted constraint names, GLOBAL TEMPORARY in .hdbdropcreatetable, names with a line break', () => {
  valid('hdbtable', 'COLUMN TABLE "t" ("A" INT, "B" INT, CONSTRAINT "U1" UNIQUE ("A"), CONSTRAINT "U2" UNIQUE ("A", "B"), PRIMARY KEY ("A"))');
  assert.ok(check('hdbtable', 'COLUMN TABLE "t" ("A" INT, CONSTRAINT "U1" UNIQUE ("A",))').length > 0);
  valid('hdbdropcreatetable', 'GLOBAL TEMPORARY ROW TABLE "t" ("A" INT)', 'GLOBAL TEMPORARY COLUMN TABLE "t" ("A" INT)');
  reported('hdbdropcreatetable', 'VIEW "v" AS SELECT 1 AS a FROM DUMMY', "HANA-SYN-004 Unexpected 'VIEW' at root of '.hdbdropcreatetable' artifact; expected COLUMN / ROW / GLOBAL / LOCAL / TEMPORARY / TABLE / CREATE / HISTORY / VIRTUAL / DROP.");
  for (const eol of ['\n', '\r\n', '\r\r\n']) valid('hdbtable', `COLUMN TABLE "t" ("Quantity (Unit)${eol}" INT, "B" INT)`);
  // A name that lost its closing quote
  assert.ok(rules('hdbtable', 'COLUMN TABLE "t" ("A INT,\n"B" INT)').some((r) => r.startsWith('HANA-SYN-001')));
  assert.ok(rules('hdbtable', 'COLUMN TABLE "t" ("A\nB" INT)').some((r) => r.startsWith('HANA-SYN-001')));
});

test('HANA-SYN-040: DO with LANGUAGE SQLSCRIPT', () => {
  valid('hanasql', 'DO (IN a INT => 1) LANGUAGE SQLSCRIPT BEGIN SELECT :a FROM DUMMY; END;', 'DO LANGUAGE SQLSCRIPT BEGIN SELECT 1 FROM DUMMY; END;');
  reported('hanasql', 'DO () LANGUAGE LLVM BEGIN SELECT 1 FROM DUMMY; END;', "HANA-SYN-040 Expected 'BEGIN' after 'DO' block parameters.");
});

test("Classic key-value files: \\' is an escaped quote", () => {
  const view = `schema = "S";\nquery = "SELECT \\'open\\' AS state FROM \\"T\\" WHERE a = \\'x\\'";\n`;
  valid('hdbview', view);
  assert.equal(format('hdbview', view), `schema = "S";\nquery = "\n    SELECT 'open' AS state\n    FROM \\"T\\"\n    WHERE a = 'x'\n";\n`);
  reported('hdbview', 'schema = "S";\nquery = "SELECT a FROM t WHERE b = \\q";', "HANA-SYN-005 Unexpected character '\\' in SQL.");
});

test('HANA-SYN-034: prefix ++ / -- and labels are no missing operators', () => {
  valid(
    'xsjs',
    'for (var i = 0; i < 3; ++i) { --n; }\nvar id = ++k + "";\nif (n > 0) ++k;\nvar a = [++k, --n];\nf(++k, k++);',
    'outer: for (;;) { for (;;) { if (a) { break outer; } continue outer; } }',
    'a = b\n++c;'
  );
  for (const text of ['var x = a b;', 'var x = a++ b;', 'var x = ++a b;', 'var x = list[1]-- b;', 'f(a++ b);']) {
    assert.ok(rules('xsjs', text).some((r) => /^HANA-SYN-03[34]/.test(r)), text);
  }
});

test('a lone carriage return ends a line in every language', () => {
  const lines = ['// it\'s a comment', 'var a = 1;', 'var b = a;'];
  valid('xsjslib', lines.join('\r'));
  valid('hanasql', ["-- it's a comment", 'SELECT 1 FROM DUMMY;'].join('\r'));
  // The offsets are those of the text
  const text = ["-- it's a comment", 'SELECT 1 +;'].join('\r');
  const [found] = check('hanasql', text);
  assert.equal(text.slice(found.start, found.end), '+');
});
