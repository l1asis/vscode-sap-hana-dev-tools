/**
 * Statements that show what SAP HANA does where the guides say nothing, or two things. Each one holds the answer of
 * SAP HANA 2.0 SPS 08 `[XSC]` `[XSA]` `[HDI]`, which the rules in the section named by `spec` build on.
 * How they run: `docs/specs/connectivity/live-access.md` §6.1.
 */

/** An error code, the rows of a query, or `'ok'` for a statement that only has to work. */
export type Answer = number | 'ok' | readonly Readonly<Record<string, unknown>>[];

export interface Probe {
  /** The question. */
  readonly name: string;
  /** Where the specs state the answer. */
  readonly spec: string;
  /** The statements in order. `@NAME` is an object of the probe: a table, view, routine, library or trigger. */
  readonly statements: readonly (readonly [sql: string, answer: Answer])[];
}

const block = (...lines: string[]): string => `DO BEGIN ${lines.join(' ')} END`;
/** A block that writes the value `<value>` to `@LOG`; a block returns no rows. */
const logged = (value: string, ...lines: string[]): string => block(...lines, `INSERT INTO @LOG VALUES (${value});`);
const LOG = ['CREATE COLUMN TABLE @LOG (V INTEGER)', 'ok'] as const;
/** The rows of `@LOG`, which is empty afterwards. */
const log = (...values: number[]): [string, Answer][] => [
  ['SELECT V FROM @LOG ORDER BY V', values.map((V) => ({ V }))],
  ['DELETE FROM @LOG', 'ok'],
];

const ARRAYS = 'DECLARE a INTEGER ARRAY = ARRAY(1, 2); DECLARE b INTEGER ARRAY = ARRAY(1, 2); DECLARE n INTEGER;';
const CURSOR = 'DECLARE v INTEGER = 0; DECLARE w INTEGER; DECLARE CURSOR c FOR SELECT N FROM @NUMBERS ORDER BY N;';
const LABEL_VARIABLES = 'DECLARE v INTEGER = 0; DECLARE lt TABLE (N INTEGER);';
const EXPRESSION_VARIABLES = 'DECLARE v INTEGER = 0; DECLARE w INTEGER = 1;';
const NUMBERS: readonly (readonly [string, Answer])[] = [
  ['CREATE COLUMN TABLE @NUMBERS (N INTEGER)', 'ok'],
  ['INSERT INTO @NUMBERS VALUES (1)', 'ok'],
  ['INSERT INTO @NUMBERS VALUES (2)', 'ok'],
];
const TABLES: readonly (readonly [string, Answer])[] = [
  ['CREATE COLUMN TABLE @ONE (N INTEGER, M INTEGER)', 'ok'],
  ['CREATE COLUMN TABLE @TWO (K INTEGER)', 'ok'],
  ['INSERT INTO @ONE VALUES (1, 2)', 'ok'],
  ['INSERT INTO @TWO VALUES (1)', 'ok'],
];

export const SQL_PROBES: readonly Probe[] = [
  {
    name: 'a word right after a number',
    spec: 'sql-sqlscript.md §2',
    statements: [
      ['SELECT 1.5AS A, .5AS B, 1.5e2AS C, 1e+2AS D, 1.e-2AS E, .5e-2AS F FROM DUMMY', [{ A: '1.5', B: '0.5', C: '150', D: '100', E: '0.01', F: '0.005' }]],
      // no suffix of the number, but the alias
      ['SELECT 1.5f, .5d, 1.5e2x, 1e+2_a FROM DUMMY', [{ F: '1.5', D: '0.5', X: '150', _A: '100' }]],
      ['SELECT 1 AS A FROM DUMMY WHERE 1.5=1.5and 0 < .5ORDER BY 1', [{ A: 1 }]],
      ...['1AS A', '1f', '1abc', '1e2AS A', '1e2f', '0x1Fx', '1.AS A'].map((item) => [`SELECT ${item} FROM DUMMY`, 257] as const),
      ['SELECT 1.f FROM DUMMY', 260],
      ['SELECT 1.e2f FROM DUMMY', 260],
      // a quoted name, a string, and a word that starts with another character
      ['SELECT 1"A", 1.5"B", 1e2"C", 0x1F"D" FROM DUMMY', [{ A: 1, B: '1.5', C: '100', D: 31 }]],
      ["SELECT 1.5'a' FROM DUMMY", 257],
      ['SELECT 1.5#a FROM DUMMY', 257],
      ['SELECT 1.5é FROM DUMMY', 257],
    ],
  },
  {
    name: 'labels of blocks and loops',
    spec: 'syntax-rules.md HANA-SYN-020 Labels',
    statements: [
      [block('BEGIN COMMIT; END;', 'LOOP BREAK; END LOOP;'), 'ok'],
      ...['l: BEGIN COMMIT; END;', 'BEGIN COMMIT; END l;', 'l: LOOP BREAK; END LOOP;', 'LOOP BREAK; END LOOP l;', '"My l": LOOP BREAK; END LOOP;', 'LOOP BREAK; END LOOP "My l";'].map(
        (statement) => [block(statement), 257] as const
      ),
      ...['l: FOR i IN 1..2 DO CONTINUE; END FOR;', 'FOR i IN 1..2 DO CONTINUE; END FOR l;', 'l: WHILE :i < 2 DO i = 2; END WHILE;', 'WHILE :i < 2 DO i = 2; END WHILE l;'].map(
        (loop) => [block('DECLARE i INTEGER = 0;', loop), 257] as const
      ),
      // the body of a routine, a trigger, a library and an anonymous block
      ['DO l: BEGIN COMMIT; END', 257],
      ['DO BEGIN COMMIT; END l', 257],
      ['CREATE PROCEDURE @LABELED LANGUAGE SQLSCRIPT AS l: BEGIN COMMIT; END', 257],
      ['CREATE PROCEDURE @LABELED LANGUAGE SQLSCRIPT AS BEGIN COMMIT; END @LABELED', 257],
      ['CREATE FUNCTION @LABELED () RETURNS r INTEGER LANGUAGE SQLSCRIPT AS BEGIN r = 1; END @LABELED', 257],
      ['CREATE LIBRARY @LABELED LANGUAGE SQLSCRIPT AS BEGIN PUBLIC PROCEDURE m () AS BEGIN COMMIT; END; END @LABELED', 257],
      ['CREATE COLUMN TABLE @CHANGED (N INTEGER)', 'ok'],
      ['CREATE TRIGGER @LABELED AFTER INSERT ON @CHANGED FOR EACH ROW l: BEGIN DECLARE n INTEGER; n = 1; END', 257],
      ['CREATE TRIGGER @LABELED AFTER INSERT ON @CHANGED FOR EACH ROW BEGIN DECLARE n INTEGER; n = 1; END @LABELED', 257],
    ],
  },
  {
    name: 'labels of other statements',
    spec: 'syntax-rules.md HANA-SYN-020 Labels',
    statements: [
      ['CREATE COLUMN TABLE @ROWS (N INTEGER)', 'ok'],
      ['CREATE PROCEDURE @CALLED LANGUAGE SQLSCRIPT AS BEGIN COMMIT; END', 'ok'],
      ...[
        'IF :v = 0 THEN v = 1; END IF;',
        'SELECT N FROM @ROWS;',
        'SELECT COUNT(*) INTO v FROM @ROWS;',
        'CALL @CALLED;',
        'INSERT INTO @ROWS VALUES (1);',
        'COMMIT;',
        'lt = SELECT N FROM @ROWS;',
        'lt.N[1] = 1;',
        ':lt.INSERT((1));',
        'DECLARE w INTEGER;',
      ].flatMap((statement) => [
        [block(LABEL_VARIABLES, statement), 'ok'] as const,
        [block(LABEL_VARIABLES, `l: ${statement}`), 257] as const,
      ]),
      ...['l:IF :v = 0 THEN v = 1; END IF;', '"My l": IF :v = 0 THEN v = 1; END IF;', 'IF :v = 0 THEN v = 1; END IF l;', 'IF :v = 0 THEN v = 1; END IF "My l";', 'step:SELECT N FROM @ROWS;', 'a: b: LOOP BREAK; END LOOP;'].map(
        (statement) => [block(LABEL_VARIABLES, statement), 257] as const
      ),
      ['l: SELECT N FROM @ROWS', 257],
    ],
  },
  {
    name: 'the member of a library as the target of a statement, with blanks around the colon',
    spec: 'sql-sqlscript.md §4.1b',
    statements: [
      // no label: the name before the colon is a library, also when there is none
      [block(LABEL_VARIABLES, 'step: v = 1;'), 724],
      [
        'CREATE LIBRARY @TOOLS LANGUAGE SQLSCRIPT AS BEGIN PUBLIC VARIABLE v INTEGER; PUBLIC VARIABLE load INTEGER; PUBLIC PROCEDURE commit () AS BEGIN COMMIT; END; END',
        'ok',
      ],
      ...['@TOOLS:v = 1;', '@TOOLS: v = 1;', '@TOOLS :v = 1;', '@TOOLS : v := 1;', '"@TOOLS":v = 1;', '"@TOOLS": "V" = 1;', '@TOOLS: v = (SELECT 1 FROM DUMMY);', '@TOOLS: load = 1;', '@TOOLS: commit();', '@TOOLS :commit();', 'CALL @TOOLS: commit();', 'v = @TOOLS: v;'].map(
        (statement) => [block(LABEL_VARIABLES, statement), 'ok'] as const
      ),
      [block(LABEL_VARIABLES, '@TOOLS: v = SELECT 1 AS N FROM DUMMY;'), 257],
      [block(LABEL_VARIABLES, '@TOOLS: v[1] = 1;'), 257],
    ],
  },
  {
    name: 'the member of a library in an expression, with blanks around the colon',
    spec: 'sql-sqlscript.md §4.1b',
    statements: [
      [
        'CREATE LIBRARY @LIB LANGUAGE SQLSCRIPT AS BEGIN PUBLIC VARIABLE v INTEGER; PUBLIC FUNCTION f (IN i INTEGER) RETURNS r INTEGER AS BEGIN r = :i; END; PUBLIC FUNCTION tf (IN i INTEGER) RETURNS TABLE (N INTEGER) AS BEGIN RETURN SELECT :i AS N FROM DUMMY; END; END',
        'ok',
      ],
      ['CREATE COLUMN TABLE @NUMBERS (N INTEGER, M INTEGER)', 'ok'],
      ['CREATE PROCEDURE @TAKE (IN a INTEGER) LANGUAGE SQLSCRIPT AS BEGIN DECLARE k INTEGER; k = :a; END', 'ok'],
      ...[
        'v = @LIB:v;',
        'v = @LIB: v;',
        'v = @LIB :v;',
        'v = @LIB : v;',
        'v = "@LIB": "V";',
        'v = :w + @LIB: v;',
        'v = @LIB: f(1);',
        'v = @LIB :f(1);',
        'SELECT @LIB: v INTO v FROM DUMMY;',
        'IF @LIB: v = 1 THEN v = 1; END IF;',
        'SELECT N INTO v DEFAULT 0 FROM @NUMBERS WHERE 1 = @LIB: v;',
        'SELECT N INTO v DEFAULT 0 FROM @NUMBERS WHERE N BETWEEN 1 AND @LIB :v;',
        'CALL @TAKE(@LIB: v);',
        'CALL @TAKE(a => @LIB: v);',
        'v = CASE @LIB: v WHEN 1 THEN @LIB: v ELSE @LIB :v END;',
        'SELECT N FROM @LIB: tf(1);',
      ].map((statement) => [block(EXPRESSION_VARIABLES, statement), 'ok'] as const),
      // a variable or a column before the colon is read as a library, too
      [block(EXPRESSION_VARIABLES, 'v = w :v;'), 724],
      [block(EXPRESSION_VARIABLES, 'DECLARE @LIB INTEGER = 1;', 'v = @LIB :v;'), 2870],
      [block(EXPRESSION_VARIABLES, 'SELECT N :v FROM @NUMBERS;'), 724],
      ...[
        'v = : w;',
        'v = source :w;',
        'v = round :w;',
        'v = @LIB: select;',
        'IF @LIB: v THEN v = 1; END IF;',
        'SELECT N FROM @NUMBERS WHERE @LIB :v;',
        'SELECT 1 INTO @LIB: v FROM DUMMY;',
        'SELECT N FROM @NUMBERS LIMIT @LIB: v;',
        'lt = APPLY_FILTER(@NUMBERS :v);',
      ].map((statement) => [block(EXPRESSION_VARIABLES, statement), 257] as const),
      // a keyword before a variable names a library when it is an alias, or with a blank after the colon
      ['DO BEGIN USING @LIB AS source; DECLARE v INTEGER; v = source :v; v = source :f(1); END', 'ok'],
      ['DO BEGIN USING @LIB AS round; DECLARE v INTEGER; v = round :v; END', 'ok'],
      ['DO BEGIN USING @LIB AS l; DECLARE v INTEGER; v = source :v; END', 257],
      [block(EXPRESSION_VARIABLES, 'v = source: w;'), 724],
    ],
  },
  {
    name: 'a string longer than the declared length of a variable',
    spec: 'type-rules.md §10.2',
    statements: [
      [block("DECLARE v VARCHAR(3) = 'ABCD';"), 359],
      [block('DECLARE v NVARCHAR(3);', "v = 'ABCD';"), 359],
      [block("DECLARE v NVARCHAR(3) = 'ABC ';"), 359],
      [block('DECLARE v NVARCHAR(3);', "SELECT 'ABCD' INTO v FROM DUMMY;"), 359],
      [block("DECLARE v VARBINARY(2) = X'001122';"), 359],
      [block("DECLARE v ALPHANUM(3) = 'ABCD';"), 359],
      ["CREATE PROCEDURE @DEFAULTS (IN i NVARCHAR(3) DEFAULT 'ABCD') LANGUAGE SQLSCRIPT AS BEGIN SELECT :i AS I FROM DUMMY; END", 336],
      ['CREATE COLUMN TABLE @SHORT (A NVARCHAR(3))', 'ok'],
      ["INSERT INTO @SHORT VALUES ('ABCD')", 274],
    ],
  },
  {
    name: 'a row of a table variable, read by position',
    spec: 'type-rules.md §9.1',
    statements: [
      [block('lt = SELECT 1 AS A FROM DUMMY;', 'SELECT :lt[1] FROM DUMMY;'), 1291],
      [block('DECLARE v INTEGER;', 'lt = SELECT 1 AS A FROM DUMMY;', 'v = :lt[1];'), 1291],
      [block('DECLARE lt TABLE (A INTEGER);', 'DECLARE r ROW LIKE :lt;', 'lt[1] = (1);', 'r = :lt[1];'), 1291],
      [block('DECLARE v INTEGER;', 'lt = SELECT 1 AS A FROM DUMMY;', 'v = :lt.A[1];'), 'ok'],
    ],
  },
  {
    name: 'two arrays compared, and an array in a function that takes any type',
    spec: 'type-rules.md §9.1',
    statements: [
      LOG,
      ['CREATE COLUMN TABLE @LISTS (I INTEGER, X INTEGER ARRAY)', 'ok'],
      ['INSERT INTO @LISTS VALUES (1, ARRAY(1, 2))', 'ok'],
      [block(ARRAYS, 'IF :a = :b THEN n = 1; END IF;'), 7],
      [block(ARRAYS, 'n = CASE WHEN :a = :b THEN 1 ELSE 0 END;'), 7],
      [block(ARRAYS, 'IF :a = 1 THEN n = 1; END IF;'), 266],
      [block(ARRAYS, 'a = COALESCE(:a, :b);'), 266],
      [block(ARRAYS, 'a = IFNULL(:a, :b);'), 266],
      // a SQL statement compares them
      [logged(':n', ARRAYS, 'SELECT COUNT(*) INTO n FROM DUMMY WHERE :a = :b;'), 'ok'],
      ...log(1),
      [logged(':n', ARRAYS, 'SELECT COUNT(*) INTO n FROM DUMMY WHERE :a <> :b;'), 'ok'],
      ...log(0),
      [logged(':n', ARRAYS, 'SELECT COUNT(*) INTO n FROM @LISTS WHERE X = :a;'), 'ok'],
      ...log(1),
      [block(ARRAYS, 'SELECT COUNT(*) INTO n FROM @LISTS WHERE I = :a;'), 266],
    ],
  },
  {
    name: 'returned columns with the declared names in another order',
    spec: 'type-rules.md §15.1',
    statements: [
      ['CREATE FUNCTION @ROWS () RETURNS TABLE (A INTEGER, B INTEGER) LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT 1 AS B, 2 AS A FROM DUMMY; END', 1306],
      ['CREATE FUNCTION @ROWS () RETURNS TABLE (A INTEGER, B INTEGER) LANGUAGE SQLSCRIPT AS BEGIN lt = SELECT 1 AS B, 2 AS A FROM DUMMY; RETURN :lt; END', 1306],
      ['CREATE PROCEDURE @OUTPUT (OUT r TABLE (A INTEGER, B INTEGER)) LANGUAGE SQLSCRIPT AS BEGIN r = SELECT 1 AS B, 2 AS A FROM DUMMY; END', 1306],
      [block('DECLARE lt TABLE (A INTEGER, B INTEGER);', 'lt = SELECT 1 AS B, 2 AS A FROM DUMMY;'), 1306],
      // the first query of a set operation names the columns
      ['CREATE FUNCTION @ROWS () RETURNS TABLE (A INTEGER, B INTEGER) LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT 1 AS A, 2 AS B FROM DUMMY UNION ALL SELECT 3 AS B, 4 AS A FROM DUMMY; END', 'ok'],
      ['SELECT A, B FROM @ROWS() ORDER BY A', [{ A: 1, B: 2 }, { A: 3, B: 4 }]],
    ],
  },
  {
    name: 'a column that no table of the statement has',
    spec: 'type-rules.md §16.1',
    statements: [
      ...TABLES,
      ['SELECT NOPE FROM @ONE', 260],
      ['SELECT N FROM @ONE WHERE NOPE = 1', 260],
      ['SELECT N FROM @ONE AS o JOIN @TWO AS t ON o.N = t.NOPE', 260],
      [block('lt = SELECT 1 AS N FROM DUMMY;', 'SELECT NOPE FROM :lt;'), 260],
      ['INSERT INTO @ONE (NOPE) VALUES (1)', 260],
      ['UPDATE @ONE SET NOPE = 1', 260],
      ['DELETE FROM @ONE WHERE NOPE = 1', 260],
      ['MERGE INTO @ONE AS o USING @TWO AS t ON o.NOPE = t.K WHEN MATCHED THEN UPDATE SET o.N = 1', 260],
      ['MERGE INTO @ONE AS o USING @TWO AS t ON o.N = t.K WHEN MATCHED THEN UPDATE SET o.NOPE = 1', 260],
      ['MERGE INTO @ONE AS o USING @TWO AS t ON o.N = t.K WHEN NOT MATCHED THEN INSERT (NOPE) VALUES (1)', 260],
      // also where the routine never gets to
      ['CREATE PROCEDURE @UNREACHED LANGUAGE SQLSCRIPT AS BEGIN IF 1 = 2 THEN SELECT NOPE FROM @ONE; END IF; END', 260],
      // a qualifier that names no table
      ['SELECT x.N FROM @ONE AS o', 260],
    ],
  },
  {
    name: 'a subquery in FROM that reads the table next to it',
    spec: 'type-rules.md §16.1',
    statements: [
      ...TABLES,
      ['SELECT * FROM @ONE AS o, (SELECT K FROM @TWO WHERE K = N) AS d', 260],
      ['SELECT * FROM @ONE AS o, (SELECT K FROM @TWO WHERE K = o.N) AS d', 260],
      ['SELECT * FROM @ONE AS o JOIN (SELECT K FROM @TWO WHERE K = o.N) AS d ON 1 = 1', 260],
      ['SELECT * FROM @ONE AS o, LATERAL (SELECT K FROM @TWO WHERE K = o.N) AS d', [{ N: 1, M: 2, K: 1 }]],
      ['SELECT N FROM @ONE AS o WHERE EXISTS (SELECT 1 FROM (SELECT K FROM @TWO WHERE K = o.N) AS d)', [{ N: 1 }]],
    ],
  },
  {
    name: 'one name for two tables of a FROM clause',
    spec: 'type-rules.md §19.1',
    statements: [
      ...TABLES,
      ['SELECT COUNT(*) AS C FROM @ONE, @ONE', [{ C: 1 }]],
      ['SELECT N FROM @ONE, @ONE', 268],
      ['SELECT @ONE.N FROM @ONE, @ONE', 387],
      ['SELECT N, K FROM @ONE AS x, @TWO AS x', [{ N: 1, K: 1 }]],
      ['SELECT x.N FROM @ONE AS x, @TWO AS x', 387],
      ['SELECT N FROM @ONE AS x JOIN @TWO AS x ON x.N = x.K', 387],
      ['SELECT N FROM @ONE AS x, @TWO AS x ORDER BY x.N', 387],
      ['SELECT N FROM @ONE AS x, (SELECT K FROM @TWO) AS x', 271],
      ['SELECT N, K FROM (SELECT N FROM @ONE) AS x, @TWO AS x', [{ N: 1, K: 1 }]],
      ['UPDATE @ONE SET N = 1 FROM @ONE, @TWO AS x, @TWO AS x', 271],
    ],
  },
  {
    name: 'a column that one statement sets twice',
    spec: 'type-rules.md §13.5',
    statements: [
      ...TABLES,
      ['UPDATE @ONE SET N = 7, N = 8', 272],
      ['UPDATE @ONE AS o SET o.N = 7, N = 7', 272],
      ['UPDATE @ONE SET N = 7, N = 8 FROM @ONE, @TWO WHERE N = K', 272],
      ['MERGE INTO @ONE AS o USING @TWO AS t ON o.N = t.K WHEN MATCHED THEN UPDATE SET o.M = 7, o.M = 8', 272],
      [block('DECLARE lt TABLE (N INTEGER);', 'INSERT INTO :lt VALUES (1);', 'UPDATE :lt SET N = 1, N = 2;'), 272],
      ['INSERT INTO @ONE (N, N) VALUES (1, 2)', 272],
    ],
  },
  {
    name: 'a NULL that a BEFORE trigger replaces',
    spec: 'type-rules.md §28.1',
    statements: [
      ['CREATE COLUMN TABLE @PARCELS (ID INTEGER PRIMARY KEY, Z NVARCHAR(5) NOT NULL)', 'ok'],
      ['INSERT INTO @PARCELS VALUES (1, NULL)', 287],
      ["INSERT INTO @PARCELS VALUES (NULL, 'a')", 287],
      ["CREATE TRIGGER @FILL BEFORE INSERT ON @PARCELS REFERENCING NEW ROW r FOR EACH ROW BEGIN IF :r.Z IS NULL THEN r.Z = 'new'; END IF; IF :r.ID IS NULL THEN r.ID = 9; END IF; END", 'ok'],
      ['INSERT INTO @PARCELS VALUES (1, NULL)', 'ok'],
      ["INSERT INTO @PARCELS VALUES (NULL, 'a')", 'ok'],
      ['UPDATE @PARCELS SET Z = NULL', 287],
      ["CREATE TRIGGER @REFILL BEFORE UPDATE ON @PARCELS REFERENCING NEW ROW r FOR EACH ROW BEGIN IF :r.Z IS NULL THEN r.Z = 'set'; END IF; END", 'ok'],
      ['UPDATE @PARCELS SET Z = NULL WHERE ID = 1', 'ok'],
      ['SELECT ID, Z FROM @PARCELS ORDER BY ID', [{ ID: 1, Z: 'set' }, { ID: 9, Z: 'a' }]],
    ],
  },
  {
    name: 'a cursor that is open already, or not open',
    spec: 'type-rules.md §27.1',
    statements: [
      LOG,
      ...NUMBERS,
      // a loop starts at the first row and closes the cursor
      [logged(':v', CURSOR, 'OPEN c;', 'FETCH c INTO w;', 'FOR r AS c DO v = :v * 10 + r.N; END FOR;'), 'ok'],
      ...log(12),
      [logged(':v', CURSOR, 'OPEN c;', 'FOR r AS c DO v = 1; END FOR;', 'IF c::ISCLOSED THEN v = 2; END IF;'), 'ok'],
      ...log(2),
      // so does a second OPEN
      [logged(':v', CURSOR, 'OPEN c;', 'FETCH c INTO w;', 'OPEN c;', 'FETCH c INTO v;'), 'ok'],
      ...log(1),
      [block(CURSOR, 'CLOSE c;', 'OPEN c;', 'CLOSE c;', 'CLOSE c;'), 'ok'],
      [block(CURSOR, 'FETCH c INTO v;'), 1354],
      [block(CURSOR, 'FOR r AS c DO FOR s AS c DO v = 1; END FOR; END FOR;'), 1354],
    ],
  },
  {
    name: 'the variable of a loop over a range',
    spec: 'type-rules.md §5',
    statements: [
      LOG,
      [block('FOR i IN 1..3 DO BREAK; END FOR;'), 1287],
      [block('FOR i IN REVERSE 1..3 DO BREAK; END FOR;'), 1287],
      ['CREATE PROCEDURE @UNDECLARED AS BEGIN FOR i IN 1..3 DO BREAK; END FOR; END', 1287],
      // no declaration before the loop
      [block('FOR i IN 1..3 DO DECLARE i INTEGER; BREAK; END FOR;'), 1287],
      [block('BEGIN DECLARE i INTEGER; END;', 'FOR i IN 1..3 DO BREAK; END FOR;'), 1287],
      [block('DECLARE "i" INTEGER;', 'FOR i IN 1..3 DO BREAK; END FOR;'), 1287],
      // a declaration in the same block or one around it, a parameter, a cursor loop
      [block('DECLARE i INTEGER;', 'IF 1 = 1 THEN FOR i IN 1..3 DO BREAK; END FOR; END IF;'), 'ok'],
      ['CREATE PROCEDURE @PARAMETER (IN i INTEGER) AS BEGIN FOR i IN 1..3 DO BREAK; END FOR; END', 'ok'],
      ['CREATE PROCEDURE @SECTION AS i INTEGER; BEGIN FOR i IN 1..3 DO BREAK; END FOR; END', 'ok'],
      [block('DECLARE CURSOR c FOR SELECT 1 AS n FROM DUMMY;', 'FOR r AS c DO BREAK; END FOR;'), 'ok'],
      // the places of a declaration
      [block('DECLARE x INTEGER = 1;', 'x = 2;', 'DECLARE i INTEGER;', 'FOR i IN 1..3 DO BREAK; END FOR;'), 257],
      [block('DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;', 'DECLARE i INTEGER;', 'FOR i IN 1..3 DO BREAK; END FOR;'), 257],
      [block('DECLARE x INTEGER = 1;', 'x = 2;', 'BEGIN DECLARE i INTEGER; FOR i IN 1..3 DO BREAK; END FOR; END;'), 'ok'],
      // the loop writes the declared variable
      [logged(':i', 'DECLARE i INTEGER = 7;', 'FOR i IN 1..3 DO CONTINUE; END FOR;'), 'ok'],
      ...log(3),
      [logged(':i', 'DECLARE i INTEGER = 7;', 'FOR i IN 1..3 DO i = 9; END FOR;'), 'ok'],
      ...log(9),
    ],
  },
  {
    name: 'names without a schema in a procedure with DEFAULT SCHEMA',
    spec: 'editor-catalog.md §2',
    statements: [
      ['CREATE COLUMN TABLE @OWN (N INTEGER)', 'ok'],
      ['CREATE PROCEDURE @CURRENT AS BEGIN SELECT N FROM @OWN; END', 'ok'],
      // the current schema does not count
      ['CREATE PROCEDURE @OTHER LANGUAGE SQLSCRIPT DEFAULT SCHEMA SYS AS BEGIN SELECT N FROM @OWN; END', 259],
      // a name that only a public synonym has
      ['CREATE PROCEDURE @PUBLIC LANGUAGE SQLSCRIPT DEFAULT SCHEMA _SYS_BIC AS BEGIN SELECT TYPE_NAME FROM DATA_TYPES; END', 'ok'],
    ],
  },
  {
    name: 'an unknown column of a flexible table',
    spec: 'editor-catalog.md §3',
    statements: [
      ['CREATE COLUMN TABLE @FLEX (N INTEGER) WITH SCHEMA FLEXIBILITY', 'ok'],
      ['CREATE COLUMN TABLE @FIXED (N INTEGER)', 'ok'],
      ['SELECT M FROM @FLEX', []],
      ['SELECT M FROM @FIXED', 260],
      ['INSERT INTO @FLEX (N, L) VALUES (1, 2)', 'ok'],
      ['INSERT INTO @FIXED (N, L) VALUES (1, 2)', 260],
      ["SELECT COUNT(*) AS C FROM SYS.TABLES WHERE TABLE_NAME = '@FLEX' AND HAS_SCHEMA_FLEXIBILITY = 'TRUE'", [{ C: 1 }]],
      ["SELECT COUNT(*) AS C FROM SYS.TABLES WHERE TABLE_NAME = '@FIXED' AND HAS_SCHEMA_FLEXIBILITY = 'TRUE'", [{ C: 0 }]],
    ],
  },
  {
    name: 'the length of names',
    spec: 'type-rules.md §25.1',
    statements: [
      ...TABLES,
      [`CREATE COLUMN TABLE @LONG1 ("${'A'.repeat(127)}" INTEGER)`, 'ok'],
      [`CREATE COLUMN TABLE @LONG2 ("${'A'.repeat(128)}" INTEGER)`, 286],
      // 126 and 128 bytes; an emoji has six
      [`CREATE COLUMN TABLE @LONG3 ("${'é'.repeat(63)}" INTEGER)`, 'ok'],
      [`CREATE COLUMN TABLE @LONG4 ("${'é'.repeat(64)}" INTEGER)`, 129],
      [`CREATE COLUMN TABLE @LONG5 ("${'😀'.repeat(21)}" INTEGER)`, 'ok'],
      [`CREATE COLUMN TABLE @LONG6 ("${'😀'.repeat(22)}" INTEGER)`, 129],
      [`CREATE COLUMN TABLE "@LONG${'é'.repeat(60)}" (N INTEGER)`, 286],
      [`CREATE TABLE @LONG7 AS (SELECT K AS "${'é'.repeat(64)}" FROM @TWO)`, 286],
      [`CREATE VIEW @LONG8 AS SELECT K AS "${'é'.repeat(64)}" FROM @TWO`, 8],
      // aliases and variables
      [`SELECT K AS "${'A'.repeat(200)}" FROM @TWO`, 'ok'],
      [`SELECT K FROM @TWO AS "${'é'.repeat(127)}"`, 'ok'],
      [`SELECT K FROM @TWO AS "${'A'.repeat(128)}"`, 286],
      [block(`DECLARE ${'A'.repeat(200)} INTEGER = 1;`), 'ok'],
    ],
  },
];
