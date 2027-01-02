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

/** The types of expressions over `from`: those of the columns that `CREATE TABLE ... AS` makes of them. */
const types = (expected: Readonly<Record<string, string>>, from = 'DUMMY'): readonly (readonly [string, Answer])[] => {
  const shown = "CASE WHEN DATA_TYPE_NAME = 'DECIMAL' AND SCALE IS NOT NULL THEN DATA_TYPE_NAME || '(' || LENGTH || ',' || SCALE || ')' WHEN DATA_TYPE_NAME IN ('VARCHAR', 'NVARCHAR', 'VARBINARY') THEN DATA_TYPE_NAME || '(' || LENGTH || ')' ELSE DATA_TYPE_NAME END";
  return [
    [`CREATE COLUMN TABLE @TYPES AS (SELECT ${Object.keys(expected).map((expression, i) => `${expression} AS C${i}`).join(', ')} FROM ${from})`, 'ok'],
    [`SELECT COLUMN_NAME AS C, ${shown} AS T FROM SYS.TABLE_COLUMNS WHERE SCHEMA_NAME = CURRENT_SCHEMA AND TABLE_NAME = '@TYPES' ORDER BY POSITION`, Object.values(expected).map((T, i) => ({ C: `C${i}`, T }))],
  ];
};
/** One column per type, named after it. */
const VALUES: readonly (readonly [string, Answer])[] = [
  ['CREATE COLUMN TABLE @VALUES (T TINYINT, I INTEGER, B BIGINT, D DECIMAL(5, 2), F DOUBLE, V VARCHAR(5), N NVARCHAR(7), A DATE, H TIME, S TIMESTAMP, O BOOLEAN)', 'ok'],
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
  {
    name: 'the types of literals',
    spec: 'type-rules.md §6.3',
    statements: types({
      '42': 'INTEGER', '-42': 'INTEGER', '2147483647': 'INTEGER', '2147483648': 'BIGINT', '12345678901234567890': 'DECIMAL(20,0)',
      '4.2': 'DECIMAL(2,1)', '1.10': 'DECIMAL(3,2)', '.5': 'DECIMAL(1,1)', '1.': 'DECIMAL(1,0)', '4.2E1': 'DECIMAL(2,0)', '1E-3': 'DECIMAL(3,3)',
      '0x2A': 'INTEGER', '0xFFFFFFFFFF': 'BIGINT', "'abc'": 'VARCHAR(3)', "''": 'VARCHAR(1)', "N'abc'": 'NVARCHAR(3)', "X'00FF'": 'VARBINARY(2)', TRUE: 'BOOLEAN',
      "DATE'2024-01-31'": 'DATE', "TIME'10:30:00'": 'TIME', "TIMESTAMP'2024-01-31 10:30:00'": 'SECONDDATE', "TIMESTAMP'2024-01-31 10:30:00.5'": 'TIMESTAMP', NULL: 'VARCHAR(1)',
      '-2147483648': 'INTEGER', '-2147483649': 'BIGINT', '0.05': 'DECIMAL(2,2)', '007': 'INTEGER',
    }),
  },
  {
    name: 'the types of arithmetic and concatenation',
    spec: 'type-rules.md §8.3',
    statements: [
      ...VALUES,
      ...types({
        'T + T': 'INTEGER', 'I + 1': 'INTEGER', 'I * B': 'BIGINT', 'I + D': 'DECIMAL(13,2)', 'I * D': 'DECIMAL(15,2)', 'I / D': 'DECIMAL(18,6)', 'D / I': 'DECIMAL(16,13)',
        'T / T': 'DECIMAL(9,6)', 'I / 2': 'DECIMAL(16,6)', 'B / I': 'DECIMAL(25,6)', 'I + 1.5': 'DECIMAL(12,1)', 'D * 1.5': 'DECIMAL(7,3)', 'I + F': 'DOUBLE', 'MOD(I, 2)': 'INTEGER',
        '-T': 'INTEGER', '-D': 'DECIMAL(5,2)', '-V': 'DECIMAL', 'T * T * 1.5': 'DECIMAL(8,1)', '5 * 1.5': 'DECIMAL(3,1)', 'MOD(D, 2)': 'DECIMAL', 'NDIV0(I, D)': 'DECIMAL(18,6)',
        'V || D': 'VARCHAR(12)', 'V || O': 'VARCHAR(12)', 'V || S': 'VARCHAR(32)', 'V || F': 'VARCHAR(29)', "V || 42": 'VARCHAR(7)', 'B + V': 'BIGINT', 'I / V': 'DECIMAL',
        "I + '1'": 'INTEGER', "D + '1'": 'DECIMAL(6,2)', 'D + V': 'DECIMAL', "'1' + '1'": 'DECIMAL', 'V || N': 'NVARCHAR(12)', 'V || I': 'VARCHAR(16)', 'V || A': 'VARCHAR(15)',
      }, '@VALUES'),
      // two literals whose result is no INTEGER: fine alone, an error in a new table with other columns
      ['CREATE COLUMN TABLE @SUM AS (SELECT 2147483647 + 1 AS X FROM DUMMY)', 'ok'],
      ['CREATE COLUMN TABLE @PRODUCT AS (SELECT 2147483647 * 2 AS X FROM DUMMY)', 'ok'],
      ["SELECT DATA_TYPE_NAME AS T FROM SYS.TABLE_COLUMNS WHERE SCHEMA_NAME = CURRENT_SCHEMA AND TABLE_NAME IN ('@SUM', '@PRODUCT') ORDER BY TABLE_NAME DESC", [{ T: 'DECIMAL' }, { T: 'BIGINT' }]],
      ['CREATE COLUMN TABLE @BOTH AS (SELECT 2147483647 + 1 AS X, I + 1 AS Y FROM @VALUES)', 314],
      ['SELECT 2147483647 + 1 AS X, I + 1 AS Y FROM @VALUES', []],
      ...['A + 1', 'A - A', 'S - A', "A + '1'", 'A + NULL', 'H - 60', 'S - S', 'A * 2', 'O + 1', 'O * 1', '-A', 'TO_ALPHANUM(V) + 1', 'TO_BINARY(V) + 1', "NEW ST_Point('POINT(1 2)') + 1"].map((expression) => [`SELECT ${expression} AS X FROM @VALUES`, 266] as const),
      // in SQLScript, too
      ...[':d + 1', ':d - :d', ':b + 1', '-:d'].map((expression) => [block('DECLARE d DATE = CURRENT_DATE;', 'DECLARE b BOOLEAN = TRUE;', 'DECLARE v NVARCHAR(50);', `v = ${expression};`), 266] as const),
    ],
  },
  {
    name: 'the type of a choice between values',
    spec: 'type-rules.md §8.5',
    statements: [
      ...VALUES,
      ...types({
        ...Object.fromEntries(
          [['T', 'I', 'INTEGER'], ['I', 'B', 'BIGINT'], ['I', 'D', 'DECIMAL(12,2)'], ['D', 'F', 'DOUBLE'], ['V', 'N', 'NVARCHAR(7)'], ['I', "'1'", 'INTEGER'], ['A', 'S', 'TIMESTAMP'], ['O', 'V', 'VARCHAR(7)']]
            .flatMap(([a, b, type]) => [[`CASE WHEN I = 1 THEN ${a} ELSE ${b} END`, type], [`COALESCE(${a}, ${b})`, type]])
        ),
        'NULLIF(T, I)': 'INTEGER', 'NULLIF(D, I)': 'DECIMAL(5,2)', 'GREATEST(I, D)': 'DECIMAL(12,2)',
        'IFNULL(D, 1000)': 'DECIMAL(6,2)', 'MAP(I, 1, D, B)': 'DECIMAL(21,2)', 'COALESCE(D, V)': 'DECIMAL', "COALESCE(A, I, V)": 'VARCHAR(11)', 'CASE WHEN I = 1 THEN H ELSE S END': 'TIME', 'CASE WHEN I = 1 THEN .25 END': 'DECIMAL(3,2)', 'CASE WHEN I = 1 THEN .25 ELSE NULL END': 'DECIMAL(3,2)', 'CASE WHEN I = 1 THEN .25 ELSE .5 END': 'DECIMAL(2,2)', 'MAP(I, 1, .25)': 'DECIMAL(3,2)', 'MAP(I, 1, .25, .5)': 'DECIMAL(2,2)',
        'COALESCE(A, NULL)': 'DATE',
      }, '@VALUES'),
      ...['I, A', 'O, I', 'A, H'].flatMap((values) => ['COALESCE', 'IFNULL', 'GREATEST'].map((name) => [`SELECT ${name}(${values}) AS X FROM @VALUES`, 266] as const)),
      ['SELECT CASE WHEN I = 1 THEN A ELSE I END AS X FROM @VALUES', 266],
      ['SELECT MAP(I, 1, A, 2, B) AS X FROM @VALUES', 266],
      // a TIME and a TIMESTAMP
      ['SELECT COALESCE(H, S) AS X FROM @VALUES', 316],
      ['SELECT GREATEST(H, S) AS X FROM @VALUES', 264],
      ['SELECT IFNULL(H, S) AS X FROM @VALUES', 266],
    ],
  },
  {
    name: 'the types of functions that differ from their topics',
    spec: 'type-rules.md §8.4',
    statements: [
      ...VALUES,
      ...types({
        'ABS(T)': 'INTEGER', 'CEIL(I)': 'BIGINT', 'FLOOR(D)': 'DECIMAL(5,2)', 'SQRT(I)': 'DOUBLE', 'SQRT(D)': 'DOUBLE', 'POWER(F, 2)': 'DOUBLE', 'ASCII(V)': 'BIGINT', 'UNICODE(N)': 'BIGINT', 'SECOND(H)': 'INTEGER', 'SECOND(S)': 'DECIMAL(9,7)',
        'INITCAP(N)': 'NVARCHAR(5000)', 'SOUNDEX(V)': 'VARCHAR(4)', 'ISOWEEK(A)': 'VARCHAR(8)', 'QUARTER(A, 1)': 'VARCHAR(7)', 'TO_DECIMAL(V, 9, 3)': 'DECIMAL(9,3)',
      }, '@VALUES'),
    ],
  },
  {
    name: 'an AUTO variable keeps the name of the type only',
    spec: 'type-rules.md §6.2',
    statements: [
      ['CREATE COLUMN TABLE @AUTO (D DECIMAL(9, 3), V NVARCHAR(9))', 'ok'],
      [block('DECLARE d DECIMAL(5, 1) = 1.5;', 'DECLARE a AUTO = :d;', "DECLARE s AUTO = 'a';", 'a = 12.345;', "s = 'abcdef';", 'INSERT INTO @AUTO VALUES (:a, :s);'), 'ok'],
      ['SELECT D, V FROM @AUTO', [{ D: '12.345', V: 'abcdef' }]],
    ],
  },
  {
    name: 'spatial values without a conversion function',
    spec: 'type-rules.md §7.5',
    statements: [
      ['CREATE COLUMN TABLE @SHAPES (P ST_POINT, G ST_GEOMETRY, V NVARCHAR(100))', 'ok'],
      ["INSERT INTO @SHAPES (P) VALUES (NEW ST_Point('POINT(1 2)'))", 'ok'],
      ['INSERT INTO @SHAPES (G) SELECT P FROM @SHAPES', 'ok'],
      ["INSERT INTO @SHAPES (P) VALUES ('POINT(1 2)')", 266],
      ['INSERT INTO @SHAPES (V) SELECT P FROM @SHAPES', 266],
      ['SELECT CAST(P AS NVARCHAR(100)) AS X FROM @SHAPES', 'ok'],
      ['SELECT CAST(P AS VARBINARY(100)) AS X FROM @SHAPES', 266],
      ["SELECT CAST('POINT(1 2)' AS ST_POINT) AS X FROM DUMMY", 'ok'],
      [block('DECLARE v ST_GEOMETRY;'), 'ok'],
      [block('DECLARE v ST_POINT;'), 7],
      [block('DECLARE v ST_GEOMETRY(4326);'), 7],
    ],
  },
  {
    name: 'values that a type takes',
    spec: 'type-rules.md §10.2',
    statements: [
      ['CREATE COLUMN TABLE @VALUE (D DECIMAL(5, 2), I INTEGER, T TIME, S SECONDDATE, B BOOLEAN)', 'ok'],
      // digits after the decimal point are cut off
      ["INSERT INTO @VALUE (D) VALUES (1.239)", 'ok'],
      ["INSERT INTO @VALUE (D) VALUES ('-1.235')", 'ok'],
      [block('DECLARE d DECIMAL(5, 2) = 999.995;', 'INSERT INTO @VALUE (D) VALUES (:d);'), 'ok'],
      ['SELECT D FROM @VALUE ORDER BY D', [{ D: '-1.23' }, { D: '1.23' }, { D: '999.99' }]],
      ['INSERT INTO @VALUE (D) VALUES (1000)', 314],
      ...["''", "' '", "'0x1F'", "'12.5'"].flatMap((text) => [[`INSERT INTO @VALUE (I) VALUES (${text})`, 339] as const, [block(`DECLARE i INTEGER = ${text};`), 339] as const]),
      ["INSERT INTO @VALUE (I) VALUES (' 12 ')", 'ok'],
      ["INSERT INTO @VALUE (T) VALUES ('24:00:00')", 'ok'],
      ["INSERT INTO @VALUE (T) VALUES ('24:00:01')", 303],
      ["INSERT INTO @VALUE (S) VALUES ('2024-01-31 24:00:00')", 'ok'],
      ["SELECT TO_NVARCHAR(S) AS S FROM @VALUE WHERE S IS NOT NULL", [{ S: '2024-02-01 00:00:00' }]],
      // BOOLEAN
      ...['1', "'true'"].flatMap((value) => [
        [`INSERT INTO @VALUE (B) VALUES (${value})`, 266] as const,
        [block(`DECLARE b BOOLEAN = ${value};`), 1291] as const,
        [`CREATE PROCEDURE @FLAG (IN b BOOLEAN DEFAULT ${value}) LANGUAGE SQLSCRIPT AS BEGIN COMMIT; END`, 336] as const,
      ]),
      [block('DECLARE i INTEGER = TRUE;'), 1291],
      [block('DECLARE v NVARCHAR(5) = TRUE;'), 'ok'],
      ['SELECT CAST(5 AS BOOLEAN) AS B FROM DUMMY', 339],
    ],
  },
  {
    name: 'values that one place converts and an assignment does not',
    spec: 'type-rules.md §7.5',
    statements: [
      ['CREATE COLUMN TABLE @PLACE (T TIME, D DATE, R REAL, F DOUBLE, N DECIMAL(5, 2), B BOOLEAN)', 'ok'],
      ['CREATE ROW TABLE @ROW_PLACE (T TIME, D DATE, R REAL)', 'ok'],
      ["INSERT INTO @PLACE (T, D) VALUES ('10:00:00', '2024-01-31')", 'ok'],
      ["INSERT INTO @ROW_PLACE (T, D) VALUES ('10:00:00', '2024-01-31')", 'ok'],
      // UPDATE of a column table
      ['UPDATE @PLACE SET T = D', 'ok'],
      ['SELECT TO_NVARCHAR(T) AS T FROM @PLACE', [{ T: '00:00:00' }]],
      ['UPDATE @PLACE SET T = CURRENT_DATE', 264],
      ['UPDATE @ROW_PLACE SET T = D', 264],
      ["UPDATE @PLACE SET R = '0x1F', F = '0x1F'", 'ok'],
      ["UPDATE @PLACE SET N = '0x1F'", 339],
      ["UPDATE @ROW_PLACE SET R = '0x1F'", 339],
      // a CLOB variable
      [block("DECLARE c NCLOB = '1';", 'INSERT INTO @PLACE (N) VALUES (:c);'), 'ok'],
      [block("DECLARE c NCLOB = 'true';", 'INSERT INTO @PLACE (B) VALUES (:c);'), 'ok'],
      // the parameter of a function and of a procedure
      ['CREATE FUNCTION @FLAG (IN b BOOLEAN) RETURNS r INTEGER LANGUAGE SQLSCRIPT AS BEGIN r = 1; END', 'ok'],
      ['SELECT @FLAG(1) AS R FROM DUMMY', [{ R: 1 }]],
      ['CREATE FUNCTION @TEXT (IN s NVARCHAR(10)) RETURNS r INTEGER LANGUAGE SQLSCRIPT AS BEGIN r = 1; END', 'ok'],
      [block("DECLARE b BLOB = X'31'; DECLARE n INTEGER;", 'n = @TEXT(:b);'), 'ok'],
      [block('DECLARE n INTEGER;', "n = @TEXT(TO_BLOB(X'31'));"), 266],
      ["SELECT @TEXT(TO_BLOB(X'31')) AS R FROM DUMMY", 266],
      ['CREATE PROCEDURE @SET_FLAG (IN b BOOLEAN) LANGUAGE SQLSCRIPT AS BEGIN COMMIT; END', 'ok'],
      ['CALL @SET_FLAG(1)', 266],
      ["CALL @SET_FLAG('true')", 266],
      ['CALL @SET_FLAG(TRUE)', 'ok'],
      // what an OUT parameter returns
      ["CREATE PROCEDURE @GIVE (OUT b BOOLEAN, OUT s NVARCHAR(10), OUT c CLOB) LANGUAGE SQLSCRIPT AS BEGIN b = TRUE; s = '1'; c = '1'; END", 'ok'],
      [block('DECLARE b BOOLEAN; DECLARE s NVARCHAR(10); DECLARE c CLOB;', 'CALL @GIVE(b, s, c);'), 'ok'],
      [block('DECLARE b NVARCHAR(10); DECLARE s NVARCHAR(10); DECLARE c CLOB;', 'CALL @GIVE(b, s, c);'), 266],
      [block('DECLARE b BOOLEAN; DECLARE s BLOB; DECLARE c CLOB;', 'CALL @GIVE(b, s, c);'), 266],
      [block('DECLARE b BOOLEAN; DECLARE s NVARCHAR(10); DECLARE c INTEGER;', 'CALL @GIVE(b, s, c);'), 266],
    ],
  },
  {
    name: 'comparisons of LOB values, and of a time with a timestamp',
    spec: 'type-rules.md §7.5',
    statements: [
      ['CREATE COLUMN TABLE @LOBS (T TIME, S TIMESTAMP, C CLOB, N NCLOB, B BLOB)', 'ok'],
      // also without a row
      ['SELECT COUNT(*) AS N FROM @LOBS WHERE T = S', 2],
      ["INSERT INTO @LOBS VALUES ('10:00:00', '2024-01-31 10:00:00', 'abc', 'abc', X'616263')", 'ok'],
      ['SELECT COUNT(*) AS N FROM @LOBS WHERE T = S', 2],
      ["SELECT COUNT(*) AS N FROM @LOBS WHERE N = 'abc'", 266],
      ["SELECT COUNT(*) AS N FROM @LOBS WHERE C IN ('abc')", 266],
      ["SELECT COUNT(*) AS N FROM @LOBS WHERE B = X'616263'", 266],
      ["SELECT COUNT(*) AS N FROM @LOBS WHERE N LIKE 'a%' AND C IS NOT NULL AND TO_NVARCHAR(N) = 'abc'", [{ N: 1 }]],
      [block("DECLARE c NCLOB = 'abc'; DECLARE n INTEGER;", "IF :c = 'abc' THEN n = 1; END IF;"), 'ok'],
      [block("DECLARE b BLOB = X'31'; DECLARE n INTEGER;", "IF :b = X'31' THEN n = 1; END IF;"), 'ok'],
      [block('DECLARE c NCLOB; DECLARE n INTEGER;', 'IF :c = 5 THEN n = 1; END IF;'), 2],
      // every form of a comparison
      ...["T = 5", '5 <> T', 'T > 5', 'T BETWEEN 5 AND 6', "T IN ('10:00:00', 5)", 'NOT (T = 5)', 'CASE T WHEN 5 THEN 1 ELSE 2 END = 1'].map((condition) => [`SELECT COUNT(*) AS N FROM @LOBS WHERE ${condition}`, 266] as const),
    ],
  },
  {
    name: 'dates in another format of the session',
    spec: 'type-rules.md §10.2',
    statements: [
      ['CREATE COLUMN TABLE @DAYS (D DATE)', 'ok'],
      ...["'31.01.2024'", "'2024.01.31'", "'2024-01'", "'2024'", "' 2024-01-31'"].map((day) => [`INSERT INTO @DAYS VALUES (${day})`, 'ok'] as const),
      ...["'02/03/2024'", "'03-02-2024'", "'Jan 31, 2024'", "'2024-01-31 '", "'2024-01-31Z'", "'20240100'", "'2024-00'"].map((day) => [`INSERT INTO @DAYS VALUES (${day})`, 303] as const),
      // SQLScript reads the same strings in the default format
      ...["'31.01.2024'", "'2024.01/31'", "'2024-01'", "'202401'", "'20240000'", "' 2024-01-31'", "''", "'2024-01-31 10:30:00Z'"].map((day) => [block(`DECLARE d DATE = ${day};`), 'ok'] as const),
      ...["'02/03/2024'", "'2024-01-31 '", "'2024-01-31Z'", "'20240100'", "'10:30:00'"].map((day) => [block(`DECLARE d DATE = ${day};`), 303] as const),
      ...["'10:30'", "'10 PM'", "'24:00:00'", "'2024-01-31 10:30:00'"].map((time) => [block(`DECLARE t TIME = ${time};`), 'ok'] as const),
      ...["'13:00 PM'", "'24:00:01'", "'2024-01-31'"].map((time) => [block(`DECLARE t TIME = ${time};`), 303] as const),
      [block("DECLARE s TIMESTAMP = '10:30:00';"), 303],
      ["SET 'DATE_FORMAT' = 'YYYY-DD-MM'", 'ok'],
      ["INSERT INTO @DAYS VALUES ('2024-13-12')", 'ok'],
      [block("INSERT INTO @DAYS VALUES ('2024-13-12');"), 'ok'],
      [block("DECLARE t NVARCHAR(10) = '2024-13-12';", 'DECLARE d DATE = :t;'), 'ok'],
      // read in the default format when the routine is created
      ["CREATE PROCEDURE @DAY LANGUAGE SQLSCRIPT AS BEGIN DECLARE d DATE = '2024-13-12'; END", 303],
      ["SET 'DATE_FORMAT' = 'DD.MM.YYYY'", 'ok'],
      ["SELECT DATE'2024-02-03' AS D FROM DUMMY", 303],
      ["SELECT DATE'03.02.2024' AS D FROM DUMMY", 'ok'],
      ["UNSET 'DATE_FORMAT'", 'ok'],
      ["SELECT DATE'2024-02-03' AS D FROM DUMMY", 'ok'],
    ],
  },
  {
    name: 'typed literals in expressions of SQLScript',
    spec: 'type-rules.md §29.2',
    statements: [
      ['CREATE COLUMN TABLE @DAYS (D DATE)', 'ok'],
      ...["DECLARE d DATE = DATE'2024-01-31';", "DECLARE t TIME = TIME'10:00:00';", "DECLARE s TIMESTAMP = TIMESTAMP'2024-01-31 10:00:00';", "DECLARE d DATE; d = DATE'2024-01-31';", "DECLARE d DATE; SELECT DATE'2024-01-31' INTO d FROM DUMMY;", "DECLARE n INTEGER = YEAR(DATE'2024-01-31');", "DECLARE n INTEGER = 0; IF CURRENT_DATE < DATE'2024-01-31' THEN n = 1; END IF;", "DECLARE n INTEGER = 0; IF :n = 1 THEN n = YEAR(DATE'2024-01-31'); END IF;", "DECLARE a DATE ARRAY; a[1] = DATE'2024-01-31';"].map(
        (body) => [block(body), 7] as const
      ),
      // creating the routine works
      ["CREATE PROCEDURE @DAY LANGUAGE SQLSCRIPT AS BEGIN DECLARE d DATE = DATE'2024-01-31'; END", 'ok'],
      ['CALL @DAY()', 7],
      [block("INSERT INTO @DAYS VALUES (DATE'2024-01-31');", "DELETE FROM @DAYS WHERE D = DATE'2024-01-31';"), 'ok'],
      [block("DECLARE n INTEGER; DECLARE CURSOR c FOR SELECT D FROM @DAYS WHERE D > DATE'2024-01-31';", "SELECT COUNT(*) INTO n FROM @DAYS WHERE D > DATE'2024-01-31';", 'OPEN c; CLOSE c;'), 'ok'],
      ["CREATE PROCEDURE @DEFAULT (IN d DATE DEFAULT DATE'2024-01-31') LANGUAGE SQLSCRIPT AS BEGIN COMMIT; END", 'ok'],
      ['CALL @DEFAULT()', 'ok'],
    ],
  },
  {
    name: 'a name declared twice in different groups',
    spec: 'type-rules.md §5 HANA-LINT-404',
    statements: [
      [block('DECLARE a INTEGER;', 'DECLARE a INTEGER;'), 1285],
      [block('DECLARE a INTEGER;', 'DECLARE CURSOR a FOR SELECT 1 AS N FROM DUMMY;'), 1285],
      [block('DECLARE a INTEGER;', 'DECLARE a CONDITION;'), 1285],
      ['CREATE PROCEDURE @TWICE (IN a INTEGER, IN a INTEGER) LANGUAGE SQLSCRIPT AS BEGIN COMMIT; END', 1284],
      ['CREATE FUNCTION @TWICE (IN a INTEGER) RETURNS a INTEGER LANGUAGE SQLSCRIPT AS BEGIN a = 1; END', 1284],
      ['CREATE PROCEDURE @TWICE LANGUAGE SQLSCRIPT AS a INTEGER; BEGIN DECLARE a INTEGER; END', 1285],
      ['CREATE COLUMN TABLE @LOG (V INTEGER)', 'ok'],
      ['CREATE PROCEDURE @HIDDEN (IN a INTEGER) LANGUAGE SQLSCRIPT AS BEGIN DECLARE a INTEGER = 7; INSERT INTO @LOG VALUES (:a); END', 'ok'],
      ['CALL @HIDDEN(3)', 'ok'],
      ...log(7),
    ],
  },
  {
    name: 'names from around an SQL FUNCTION block, and names that are no condition',
    spec: 'type-rules.md §5 HANA-LINT-405, HANA-LINT-406',
    statements: [
      ...[
        ['DECLARE v INTEGER = 1;', 'RETURN SELECT :v AS N FROM DUMMY;', 1287],
        ['DECLARE v INTEGER = 1;', 'v = 2; RETURN SELECT 1 AS N FROM DUMMY;', 1287],
        ['lt = SELECT 1 AS N FROM DUMMY;', 'RETURN SELECT N FROM :lt;', 1337],
        ['DECLARE v INTEGER = 1;', 'RETURN SELECT 1 AS N FROM DUMMY;', 'ok'],
      ].map(([before, body, answer]) => [block(`${before}`, `lt_out = SELECT N FROM SQL FUNCTION RETURNS TABLE (N INTEGER) BEGIN ${body} END;`, 'SELECT N FROM :lt_out;'), answer as Answer] as const),
      ...['SIGNAL v;', 'BEGIN DECLARE EXIT HANDLER FOR v COMMIT; COMMIT; END;'].map((statement) => [block('DECLARE v INTEGER = 1;', statement), 1293] as const),
      [block('SIGNAL nope;'), 1287],
    ],
  },
  {
    name: 'a query as a default, and predicates on tables and arrays',
    spec: 'type-rules.md §9.4',
    statements: [
      [block('DECLARE n INTEGER = (SELECT 1 FROM DUMMY);'), 257],
      [block('DECLARE n INTEGER = (SELECT 1 FROM DUMMY) + 1;'), 'ok'],
      [block('DECLARE lt TABLE (N INTEGER) = SELECT 1 AS N FROM DUMMY;'), 'ok'],
      ...[':lt IS NULL', ':lt IN (1)', ':a IN (1)', ':a BETWEEN 1 AND 2'].map((condition) => [block(ARRAYS, 'lt = SELECT 1 AS N FROM DUMMY;', `IF ${condition} THEN n = 1; END IF;`), 266] as const),
      [block(ARRAYS, 'IF :a IS NULL THEN n = 1; END IF;'), 403],
      [block('DECLARE v NCLOB;', 'DECLARE w INTEGER;', 'w = :v[1];'), 1291],
      // a table variable by its name
      [block('DECLARE l2 TABLE (N INTEGER);', 'lt = SELECT 1 AS N FROM DUMMY;', 'l2 = :lt;'), 7],
      [block('lt = SELECT 1 AS N FROM DUMMY;', 'l2 = :lt;', 'SELECT N FROM :l2;'), 1337],
    ],
  },
  {
    name: 'positional arguments and defaults',
    spec: 'type-rules.md §11.1',
    statements: [
      ['CREATE COLUMN TABLE @LOG (V INTEGER)', 'ok'],
      ['CREATE PROCEDURE @SUMS (IN a INTEGER, IN b INTEGER DEFAULT 20, IN c INTEGER DEFAULT 300) LANGUAGE SQLSCRIPT AS BEGIN INSERT INTO @LOG VALUES (:a + :b + :c); END', 'ok'],
      ['CALL @SUMS(1)', 'ok'],
      ['CALL @SUMS(1, 30)', 'ok'],
      ['CALL @SUMS(1, c => 400)', 'ok'],
      ...log(321, 331, 421),
      ['CALL @SUMS()', 1281],
      ['CALL @SUMS(1, a => 2)', 1281],
      ['CALL @SUMS(b => 2, 1)', 257],
    ],
  },
  {
    name: 'queries that are assigned to a table variable',
    spec: 'type-rules.md §6.5, §15.1',
    statements: [
      ...TABLES,
      ...['M, N', 'N', 'N, M, 1 AS X', 'N, M AS "m"'].map((items) => [block('DECLARE lt TABLE (N INTEGER, M INTEGER);', `lt = SELECT ${items} FROM @ONE;`), 1306] as const),
      [block('DECLARE lt TABLE (N DATE);', 'lt = SELECT N FROM @ONE;'), 1306],
      [block('DECLARE lt TABLE (N NVARCHAR(5));', 'lt = SELECT N FROM @ONE;'), 'ok'],
      // without a declaration the first query counts
      [block('lt = SELECT N FROM @ONE;', 'lt = SELECT M FROM @ONE;'), 1306],
      [block('IF 1 = 1 THEN lt = SELECT N FROM @ONE; ELSE lt = SELECT M FROM @ONE; END IF;'), 1306],
      [block('BEGIN lt = SELECT N FROM @ONE; END;', 'BEGIN lt = SELECT M FROM @ONE; END;'), 1306],
      [block('lt = SELECT N, M AS N FROM @ONE;'), 1326],
      ['SELECT D.M FROM (SELECT N, N AS N, M FROM @ONE) AS D', 'ok'],
      ['SELECT D.N FROM (SELECT N, N AS N, M FROM @ONE) AS D', 268],
      ['WITH w AS (SELECT 1 AS N FROM DUMMY), w AS (SELECT 2 AS M FROM DUMMY) SELECT 1 AS X FROM DUMMY', 290],
    ],
  },
  {
    name: 'the names of items without an alias',
    spec: 'type-rules.md §15.3',
    statements: [
      ...TABLES,
      [
        "SELECT 1 + 1, (N), n * 2, sum(M), 'a', CAST(N AS BIGINT), (SELECT 5 AS X FROM DUMMY) FROM @ONE GROUP BY N",
        [{ '1+1': 2, '(N)': 1, 'N*2': 2, 'SUM(M)': 2, "'a'": 'a', 'CAST(N AS BIGINT)': 1, '(SELECT5ASXFROMDUMMY)': 5 }],
      ],
      ['CREATE FUNCTION @NAMED () RETURNS TABLE ("SUM(N)" INTEGER, "1" INTEGER) LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT SUM(N), 1 FROM @ONE; END', 'ok'],
      // a table variable knows the column itself
      [block('DECLARE lt TABLE (N INTEGER);', 'lt = SELECT (N) FROM @ONE;'), 'ok'],
      [block('DECLARE v INTEGER = 1;', 'lt = SELECT :v FROM DUMMY;'), 7],
    ],
  },
  {
    name: 'an alias of the select list in each clause',
    spec: 'type-rules.md §16.1, §20.1, §22.1',
    statements: [
      ...TABLES,
      ...[
        'SELECT N + 1 AS X, X + 1 AS Y FROM @ONE', 'SELECT N + 1 AS X FROM @ONE WHERE X = 2', 'SELECT N + 1 AS X FROM @ONE JOIN @TWO ON X = 2',
        'SELECT N + 1 AS X, ROW_NUMBER() OVER (ORDER BY X) AS R FROM @ONE', 'SELECT N + 1 AS X FROM @ONE GROUP BY X', 'SELECT SUM(N) AS X FROM @ONE HAVING X = 1',
      ].map((query) => [query, 260] as const),
      ['SELECT N + 1 AS X FROM @ONE ORDER BY X + 1', 'ok'],
      // the column of the name, not the alias
      ['SELECT N + 1 AS M FROM @ONE GROUP BY M', 277],
      ['SELECT N FROM @ONE GROUP BY 1', 277],
      // ORDER BY reads the result first
      ['INSERT INTO @ONE VALUES (2, 1)', 'ok'],
      ['SELECT N, -N AS M FROM @ONE ORDER BY M', [{ N: 2, M: -2 }, { N: 1, M: -1 }]],
      ['SELECT N, -N AS M FROM @ONE ORDER BY @ONE.M DESC', [{ N: 1, M: -1 }, { N: 2, M: -2 }]],
    ],
  },
  {
    name: 'the tables that ON, UPDATE ... FROM and MERGE read',
    spec: 'type-rules.md §16.1, §21.1, §22.1',
    statements: [
      ['CREATE COLUMN TABLE @A (ID INTEGER, X INTEGER)', 'ok'],
      ['CREATE COLUMN TABLE @B (ID INTEGER, Y INTEGER)', 'ok'],
      ['CREATE COLUMN TABLE @C (ID INTEGER, Z INTEGER HIDDEN)', 'ok'],
      ['CREATE COLUMN TABLE @H (Z INTEGER)', 'ok'],
      ['SELECT 1 AS N FROM @A JOIN @B ON Z = 1 JOIN @C ON 1 = 1', 260],
      ['SELECT 1 AS N FROM @C, @A JOIN @B ON @C.ID = 1', 260],
      ['SELECT Z FROM @C, @H', 268],
      ['UPDATE @A SET X = Y FROM @A, @B WHERE @A.ID = @B.ID', 'ok'],
      ['UPDATE @A SET X = Y FROM @A, @B WHERE ID = 1', 268],
      ['UPDATE @A SET X = Z FROM @A, @B', 260],
      ['UPDATE @A SET Y = 1 FROM @A, @B', 260],
      ['UPDATE @A SET X = 1 FROM @B', 259],
      ['UPDATE @A SET X = SUM(Y) FROM @A, @B', 275],
      ...([
        ['WHEN MATCHED AND X < Y THEN UPDATE SET X = Y', 'ok'],
        ['WHEN MATCHED THEN UPDATE SET X = ID', 268],
        ['WHEN MATCHED THEN UPDATE SET X = SUM(Y)', 275],
        ['WHEN NOT MATCHED THEN INSERT VALUES (s.ID, Y)', 'ok'],
        ['WHEN NOT MATCHED THEN INSERT VALUES (ID, Y)', 268],
        ['WHEN NOT MATCHED THEN INSERT VALUES (s.ID, t.X)', 383],
        ['WHEN NOT MATCHED THEN INSERT VALUES (s.ID, NOPE)', 260],
      ] as const).map(([branch, answer]) => [`MERGE INTO @A AS t USING @B AS s ON t.ID = s.ID ${branch}`, answer] as const),
    ],
  },
  {
    name: 'expressions that GROUP BY makes single',
    spec: 'type-rules.md §20.1, §20.3',
    statements: [
      ...TABLES,
      ...([
        ['@ONE.n+1', 'N + 1', 'ok'],
        ['(N + 1) * 2', 'N + 1', 'ok'],
        ['TO_BIGINT(N)', 'CAST(N AS BIGINT)', 'ok'],
        ['1 + N', 'N + 1', 277],
        ['N', 'N + 1', 277],
        ['N + 2', 'N + 1', 277],
        ['M', 'N', 277],
      ] as const).map(([item, group, answer]) => [`SELECT ${item} AS X, COUNT(*) AS C FROM @ONE GROUP BY ${group}`, answer] as const),
      ['SELECT N, COUNT(*) AS C FROM @ONE', 260],
      ['SELECT * FROM @ONE GROUP BY N, M', 'ok'],
      ['SELECT * FROM @ONE GROUP BY N', 260],
      ['SELECT @ONE.* FROM @ONE GROUP BY N', 277],
      ['SELECT MAX(COUNT(*)) AS X FROM @ONE', 279],
      ['SELECT MAX(COUNT(*)) AS X FROM @ONE GROUP BY N', 279],
      ['SELECT SUM(COUNT(*)) OVER () AS X FROM @ONE GROUP BY N', 'ok'],
    ],
  },
  {
    name: 'set operators with different columns',
    spec: 'type-rules.md §21.1',
    statements: [
      ...TABLES,
      ...['UNION', 'UNION ALL', 'INTERSECT', 'EXCEPT', 'MINUS'].map((operator) => [`SELECT N, M FROM @ONE ${operator} SELECT K FROM @TWO`, 426] as const),
      ['SELECT N FROM @ONE UNION SELECT CURRENT_DATE FROM DUMMY', 266],
      ['CREATE VIEW @SHORT (A, B) AS SELECT N FROM @ONE', 293],
      ['CREATE VIEW @TWICE AS SELECT N, M AS N FROM @ONE', 272],
    ],
  },
  {
    name: 'data types with a large size',
    spec: 'type-rules.md §18.1',
    statements: [
      ...['NVARCHAR', 'VARCHAR', 'VARBINARY'].flatMap((type) => [
        [`SELECT CAST(NULL AS ${type}(9000)) AS X FROM DUMMY`, 'ok'] as const,
        [block(`DECLARE v ${type}(2147483647);`), 'ok'] as const,
        [block(`DECLARE v ${type}(0);`), 338] as const,
        [`CREATE COLUMN TABLE @WIDE (C ${type}(5001))`, 267] as const,
      ]),
      ...['NVARCHAR(0)', 'NVARCHAR(-1)', 'VARBINARY(0)', 'ALPHANUM(0)', 'NVARCHAR(2147483647)', 'VARBINARY(2147483647)'].map((type) => [`SELECT CAST('a' AS ${type}) AS X FROM DUMMY`, 'ok'] as const),
      ["SELECT CAST('a' AS NVARCHAR(2147483648)) AS X FROM DUMMY", 314],
      ["SELECT CAST('a' AS ALPHANUM(128)) AS X FROM DUMMY", 384],
      ['SELECT CAST(1 AS DECIMAL(39, 2)) AS X FROM DUMMY', 318],
      ['SELECT CAST(1 AS DECIMAL(5, 6)) AS X FROM DUMMY', 319],
    ],
  },
  {
    name: 'the largest length at each position of a routine',
    spec: 'type-rules.md §18.1',
    statements: ([['NVARCHAR', 1073741823, 1073741823], ['VARCHAR', 1073741823, 1073741823], ['VARBINARY', 5000, 2147483647]] as const).flatMap(([type, column, element]): (readonly [string, Answer])[] => [
      ...[`TABLE (C ${type}(#))`, `ROW (C ${type}(#))`].flatMap((declared): [string, Answer][] => [
        [block(`DECLARE v ${declared.replace('#', String(column))};`), 'ok'],
        [block(`DECLARE v ${declared.replace('#', String(column + 1))};`), 267],
      ]),
      [block(`DECLARE v ${type}(${element}) ARRAY;`), 'ok'],
      ...(element < 2147483647 ? [[block(`DECLARE v ${type}(${element + 1}) ARRAY;`), 267] as const] : []),
      [`CREATE PROCEDURE @P${type} (IN a ${type}(2147483647), OUT b ${type}(2147483647)) LANGUAGE SQLSCRIPT AS BEGIN b = :a; END`, 'ok'],
      [`CREATE FUNCTION @S${type} () RETURNS r ${type}(2147483647) LANGUAGE SQLSCRIPT AS BEGIN r = NULL; END`, 'ok'],
      [`CREATE FUNCTION @T${type} () RETURNS TABLE (C ${type}(${column + 1})) LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT NULL AS C FROM DUMMY; END`, 267],
      [`CREATE LIBRARY @L${type} LANGUAGE SQLSCRIPT AS BEGIN PUBLIC VARIABLE v ${type}(5000); END`, type === 'VARBINARY' ? 7 : 'ok'],
      [`CREATE LIBRARY @M${type} LANGUAGE SQLSCRIPT AS BEGIN PUBLIC VARIABLE v ${type}(5001); END`, type === 'VARBINARY' ? 7 : 267],
    ]),
  },
  {
    name: 'long columns of a table variable that a statement changes',
    spec: 'type-rules.md §18.1',
    statements: ([['NVARCHAR', 65535, 'ok'], ['VARCHAR', 65534, 2]] as const).flatMap(([type, max, last]) => {
      const changed = (length: number, statement: string): string => block(`DECLARE lt TABLE (C ${type}(${length}));`, statement);
      return [
        ...["INSERT INTO :lt VALUES ('a');", "UPDATE :lt SET C = 'a';", 'DELETE FROM :lt;'].flatMap((statement) => [[changed(max, statement), 'ok'] as const, [changed(65535, statement), last] as const, [changed(65536, statement), 7] as const]),
        ...[":lt.INSERT(('a'));", ':lt.DELETE();', "lt.C[1] = 'a';", "lt = SELECT 'a' AS C FROM DUMMY;"].map((statement) => [changed(65536, statement), 'ok'] as const),
      ];
    }),
  },
  {
    name: 'a CLOB for another LOB type, by the value that gives it',
    spec: 'type-rules.md §7.5',
    statements: [
      ['CREATE COLUMN TABLE @FILES (ID INTEGER, B BLOB, C CLOB, N NCLOB)', 'ok'],
      ['INSERT INTO @FILES (ID) VALUES (1)', 'ok'],
      ['CREATE PROCEDURE @PUT (IN v BLOB) LANGUAGE SQLSCRIPT AS BEGIN DECLARE x INTEGER = 1; END', 'ok'],
      ["CREATE PROCEDURE @GET (OUT v CLOB) LANGUAGE SQLSCRIPT AS BEGIN v = 'a'; END", 'ok'],
      ['CREATE FUNCTION @SIZE (v BLOB) RETURNS r INTEGER LANGUAGE SQLSCRIPT AS BEGIN r = 1; END', 'ok'],
      ...([[':c', 'ok'], [":c || 'x'", 'ok'], ["IFNULL(:c, 'x')", 'ok'], ["TO_CLOB('a')", 266], ['CAST(:c AS CLOB)', 266]] as const).flatMap(([value, answer]) =>
        ['INSERT INTO @FILES (B) VALUES (#);', 'INSERT INTO @FILES (N) VALUES (#);', 'UPDATE @FILES SET B = #;', 'CALL @PUT(#);', 'x = @SIZE(#);'].map(
          (statement) => [block("DECLARE c CLOB = 'a'; DECLARE x INTEGER;", statement.replace('#', value)), answer] as const
        )
      ),
      ...['INSERT INTO :lt VALUES (:c);', ':lt.INSERT((:c));'].map((statement) => [block("DECLARE c CLOB = 'a'; DECLARE lt TABLE (B BLOB);", statement), 'ok'] as const),
      [block('DECLARE n NCLOB;', 'CALL @GET(n);'), 'ok'],
      [block('DECLARE b BLOB;', 'CALL @GET(b);'), 266],
      ...['INSERT INTO @FILES (B) SELECT C FROM @FILES', 'UPDATE @FILES SET N = C', 'SELECT @SIZE(C) AS X FROM @FILES'].map((statement) => [statement, 266] as const),
    ],
  },
  {
    name: 'foreign keys and the keys that they name',
    spec: 'type-rules.md §23.1',
    statements: [
      ['CREATE COLUMN TABLE @KEYS (A INTEGER, B INTEGER, C INTEGER, D DATE UNIQUE, PRIMARY KEY (A, B))', 'ok'],
      ['CREATE UNIQUE INDEX @BY_C ON @KEYS (C)', 'ok'],
      ['CREATE COLUMN TABLE @PLAIN (A INTEGER)', 'ok'],
      ...([
        ['X INTEGER, Y INTEGER, FOREIGN KEY (X, Y) REFERENCES @KEYS (B, A)', 365],
        ['X INTEGER, Y INTEGER, FOREIGN KEY (Y, X) REFERENCES @KEYS (A, B)', 'ok'],
        ['X INTEGER REFERENCES @KEYS', 365],
        ['X INTEGER, Y INTEGER, FOREIGN KEY (X, Y) REFERENCES @KEYS (A)', 367],
        ['X INTEGER REFERENCES @PLAIN', 7],
        ['X INTEGER REFERENCES @KEYS (C)', 'ok'],
        ['X BIGINT REFERENCES @KEYS (C)', 'ok'],
        ['X NVARCHAR(10) REFERENCES @KEYS (C)', 'ok'],
        ['X INTEGER REFERENCES @KEYS (D)', 266],
      ] as const).map(([columns, answer], i) => [`CREATE COLUMN TABLE @FK${i} (${columns})`, answer] as const),
    ],
  },
  {
    name: 'the number of columns in an index and a constraint',
    spec: 'type-rules.md §24.1',
    statements: ([['ROW', 16], ['COLUMN', 1000]] as const).flatMap(([store, limit]): (readonly [string, Answer])[] => {
      const names = Array.from({ length: limit + 1 }, (_, i) => `C${i}`);
      const columns = names.map((name) => `${name} INTEGER`).join(', ');
      return [
        [`CREATE ${store} TABLE @${store}S (${columns})`, 'ok'],
        [`CREATE INDEX @${store}I ON @${store}S (${names.join(', ')})`, 363],
        [`CREATE INDEX @${store}J ON @${store}S (${names.slice(1).join(', ')})`, 'ok'],
        ...['UNIQUE', 'PRIMARY KEY'].flatMap((constraint, i) => [
          [`CREATE ${store} TABLE @${store}L${i} (${columns}, ${constraint} (${names.join(', ')}))`, 363] as const,
          [`CREATE ${store} TABLE @${store}M${i} (${columns}, ${constraint} (${names.slice(1).join(', ')}))`, 'ok'] as const,
        ]),
      ];
    }),
  },
  {
    name: 'the character of a code',
    spec: 'sql-intellisense.md §6.1',
    statements: [
      ["SELECT CHAR(72) AS A, CHAR('72') AS B FROM DUMMY", [{ A: 'H', B: 'H' }]],
      // no function of SAP HANA, with the error of any other unknown name
      ...['CHR(72)', '"CHR"(72)', 'SYS.CHR(72)', 'CHR(1)', 'NOSUCHFUNCTION(72)'].map((call) => [`SELECT ${call} FROM DUMMY`, 328] as const),
    ],
  },
  {
    name: 'NULL for identity columns and the columns of a dropped key',
    spec: 'type-rules.md §28.1',
    statements: [
      ['CREATE COLUMN TABLE @IDS (I INTEGER NOT NULL GENERATED BY DEFAULT AS IDENTITY, N INTEGER)', 'ok'],
      ['INSERT INTO @IDS (I, N) VALUES (NULL, 1)', 287],
      ['CREATE COLUMN TABLE @MAYBE (I INTEGER GENERATED BY DEFAULT AS IDENTITY, N INTEGER)', 'ok'],
      ['INSERT INTO @MAYBE (I, N) VALUES (NULL, 1)', 'ok'],
      ['SELECT I FROM @MAYBE', [{ I: null }]],
      ['CREATE COLUMN TABLE @FIXED (I INTEGER GENERATED ALWAYS AS IDENTITY, N INTEGER)', 'ok'],
      ['INSERT INTO @FIXED (I, N) VALUES (NULL, 1)', 406],
      ['INSERT INTO @FIXED VALUES (1, 1)', 269],
      ['INSERT INTO @FIXED VALUES (1)', 'ok'],
      ['CREATE COLUMN TABLE @KEYED (A INTEGER, B INTEGER NOT NULL, PRIMARY KEY (A, B))', 'ok'],
      ['ALTER TABLE @KEYED DROP PRIMARY KEY', 'ok'],
      ['INSERT INTO @KEYED VALUES (NULL, 1)', 'ok'],
      ['INSERT INTO @KEYED VALUES (1, NULL)', 287],
    ],
  },
  {
    name: 'the debug token of a session and of a call',
    spec: 'sqlscript-debugger.md §1, §6',
    statements: [
      ["SET 'DEBUG_TOKEN' = 'vsc-probe'", 'ok'],
      ["SELECT SESSION_CONTEXT('DEBUG_TOKEN') AS T FROM DUMMY", [{ T: 'vsc-probe' }]],
      ["UNSET 'DEBUG_TOKEN'", 'ok'],
      ['CREATE PROCEDURE @DEBUGGED LANGUAGE SQLSCRIPT AS BEGIN DECLARE k INTEGER = 1; END', 'ok'],
      ['CALL @DEBUGGED()', 'ok'],
      ["CALL @DEBUGGED() WITH DEBUG TOKEN 'vsc-probe'", 257],
      ["SELECT PARAMETER_NAME AS P, PARAMETER_TYPE AS I, DATA_TYPE_NAME AS T FROM SYS.PROCEDURE_PARAMETERS WHERE SCHEMA_NAME = 'SYS' AND PROCEDURE_NAME = 'DEBUG' ORDER BY POSITION", [{ P: 'INPUT', I: 'IN', T: 'NCLOB' }, { P: 'OUTPUT', I: 'OUT', T: 'NCLOB' }]],
    ],
  },
  {
    name: 'the cardinality of an association that is written without one',
    spec: 'database-diagram.md §2.5',
    statements: [
      ['CREATE COLUMN TABLE @TARGET (ID INTEGER PRIMARY KEY)', 'ok'],
      [
        `CREATE COLUMN TABLE @COLUMNS (ID INTEGER) WITH ASSOCIATIONS (JOIN @TARGET AS A_PLAIN ON A_PLAIN.ID = ID, ${['MANY TO MANY', 'MANY TO ONE', 'ONE TO MANY', 'ONE TO ONE'].map((c, i) => `${c} JOIN @TARGET AS B_${i} ON B_${i}.ID = ID`).join(', ')})`,
        'ok',
      ],
      ['CREATE ROW TABLE @ROWS (ID INTEGER) WITH ASSOCIATIONS (JOIN @TARGET AS A_PLAIN ON A_PLAIN.ID = ID)', 'ok'],
      ['CREATE COLUMN TABLE @ALTERED (ID INTEGER)', 'ok'],
      ['ALTER TABLE @ALTERED ADD ASSOCIATION (JOIN @TARGET AS A_PLAIN ON A_PLAIN.ID = ID)', 'ok'],
      ['CREATE VIEW @VIEWED AS SELECT ID FROM @COLUMNS WITH ASSOCIATIONS (JOIN @TARGET AS A_PLAIN ON A_PLAIN.ID = ID, MANY TO MANY JOIN @TARGET AS B_0 ON B_0.ID = ID)', 'ok'],
      [
        "SELECT SUBSTR_AFTER(OBJECT_NAME, LEFT('@X', LENGTH('@X') - 1)) AS O, ASSOCIATION_NAME AS A, JOIN_CARDINALITY AS C FROM SYS.ASSOCIATIONS WHERE SCHEMA_NAME = CURRENT_SCHEMA AND LEFT(OBJECT_NAME, LENGTH('@X') - 1) = LEFT('@X', LENGTH('@X') - 1) ORDER BY O, A",
        [
          { O: 'ALTERED', A: 'A_PLAIN', C: 'MANY TO ONE' },
          { O: 'COLUMNS', A: 'A_PLAIN', C: 'MANY TO ONE' },
          { O: 'COLUMNS', A: 'B_0', C: 'MANY TO MANY' },
          { O: 'COLUMNS', A: 'B_1', C: 'MANY TO ONE' },
          { O: 'COLUMNS', A: 'B_2', C: 'ONE TO MANY' },
          { O: 'COLUMNS', A: 'B_3', C: 'ONE TO ONE' },
          { O: 'ROWS', A: 'A_PLAIN', C: 'MANY TO ONE' },
          { O: 'VIEWED', A: 'A_PLAIN', C: 'MANY TO ONE' },
          { O: 'VIEWED', A: 'B_0', C: 'MANY TO MANY' },
        ],
      ],
    ],
  },
];
