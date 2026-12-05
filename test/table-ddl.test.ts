/**
 * Table DDL in the consuming clause parser (`docs/specs/grammars/sql-sqlscript.md` §4.12): column
 * definitions, table constraints, index / statistics column lists, partition column lists, window specifications
 * and graph workspace column lists.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, DEFAULT_ANALYZER_OPTIONS, type AnalyzerDiagnostic } from '../src/analyzer/types';

const REPO_ROOT = fs.existsSync(path.join(__dirname, '..', 'package.json')) ? path.join(__dirname, '..') : path.join(__dirname, '..', '..');

function syntaxDiags(languageId: string, text: string): AnalyzerDiagnostic[] {
  return analyzeDocument({
    languageId,
    text,
    options: { ...DEFAULT_ANALYZER_OPTIONS, security: false, performance: false, migration: false, calculationView: false, syntax: true },
  }).filter((d) => d.category === 'syntax');
}

const blamed = (lang: string, src: string): string[] => syntaxDiags(lang, src).map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}`);

/** Exactly one `HANA-SYN-023` at `at`, whose `Insert ','` QuickFix makes the text clean. */
function assertMissingComma(lang: string, src: string, at: string): void {
  const diags = syntaxDiags(lang, src);
  assert.deepEqual(
    diags.map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}`),
    [`HANA-SYN-023:${at}`],
    `${lang}: ${src}`
  );
  const fix = diags[0].fixes.find((f) => f.title === "Insert ','");
  assert.ok(fix, `${src}: no Insert ',' QuickFix`);
  const fixed = applyTextEdits(src, fix.edits);
  assert.deepEqual(blamed(lang, fixed), [], `after the QuickFix: ${fixed}`);
}

/** Removes the `,` that ends line `line` (1-based) of `text`. */
const dropCommaAtLineEnd = (text: string, line: number): string =>
  text
    .split('\n')
    .map((l, k) => (k === line - 1 ? l.replace(/,(\s*)$/, '$1') : l))
    .join('\n');

test('a missing comma after a column attribute is HANA-SYN-023 (samples/test.hdbtable)', () => {
  const sample = fs.readFileSync(path.join(REPO_ROOT, 'samples', 'test.hdbtable'), 'utf8').replace(/\r\n/g, '\n');
  assert.deepEqual(blamed('hdbtable', sample), []);
  // after `CS_INT NOT NULL`, `DEFAULT CURRENT_TIMESTAMP`, `DEFAULT TRUE` (before `PRIMARY KEY ("ID")`)
  assertMissingComma('hdbtable', dropCommaAtLineEnd(sample, 2), '"NAME"');
  assertMissingComma('hdbtable', dropCommaAtLineEnd(sample, 6), '"IS_ACTIVE"');
  assertMissingComma('hdbtable', dropCommaAtLineEnd(sample, 7), 'PRIMARY');
});

test('missing commas in table types, ALTER TABLE and migration tables', () => {
  assertMissingComma('hdbtabletype', 'TYPE "TT" AS TABLE ("A" INTEGER "B" NVARCHAR(10))', '"B"');
  assertMissingComma('hdbstructure', 'TYPE "TT" AS TABLE ("A" INTEGER DEFAULT 0 "B" NVARCHAR(10))', '"B"');
  assertMissingComma('hanasql', 'CREATE TYPE tt AS TABLE (a INT, b NVARCHAR(10) c INT);', 'c');
  assertMissingComma('hanasql', 'ALTER TABLE t ADD (a INT DEFAULT 0 NOT NULL, b NVARCHAR(10) c INT);', 'c');
  assertMissingComma('hanasql', 'ALTER TABLE t ALTER (a NVARCHAR(20) COMMENT \'x\' b INT);', 'b');
  assertMissingComma('hanasql', 'ALTER TABLE t ALTER (c1 ALTER PAGE LOADABLE c2 ALTER COLUMN LOADABLE);', 'c2');
  assertMissingComma(
    'hdbmigrationtable',
    '== version=2\nCOLUMN TABLE "T" ("ID" INTEGER NOT NULL, "NAME" NVARCHAR(100) "EMAIL" NVARCHAR(120), PRIMARY KEY ("ID"))\n== migration=2\nALTER TABLE "T" ADD ("EMAIL" NVARCHAR(120));',
    '"EMAIL"'
  );
  assertMissingComma('hdbmigrationtable', '== version=2\nCOLUMN TABLE "T" ("ID" INTEGER NOT NULL PRIMARY KEY ("ID"))', 'PRIMARY');
  assertMissingComma('hanasql', 'CREATE LOCAL TEMPORARY TABLE #t (a, b) ADD (id INT x INT) AS (SELECT * FROM u);', 'x');
});

test('missing commas in index, statistics, partition, window and graph workspace column lists', () => {
  assertMissingComma('hdbindex', 'INDEX "IDX" ON "T" ("A" "B")', '"B"');
  assertMissingComma('hdbindex', 'UNIQUE INVERTED VALUE INDEX "IDX" ON "T" ("A" ASC "B" DESC)', '"B"');
  assertMissingComma('hanasql', 'CREATE INDEX idx ON t (a b);', 'b');
  assertMissingComma('hdbstatistics', 'STATISTICS "ST" ON "T" ("A" "B")', '"B"');
  assertMissingComma('hanasql', 'CREATE STATISTICS ON t (a b) TYPE HISTOGRAM;', 'b');
  assertMissingComma('hdbcollectionindex', 'HASH INDEX "IDX" ON "C" ($."a" $."b")', '$');
  assertMissingComma('hanasql', 'CREATE COLUMN TABLE e (a INT, b INT) PARTITION BY HASH (a b) PARTITIONS 4;', 'b');
  assertMissingComma('hdbtable', 'COLUMN TABLE "E" ("A" INT, "B" INT) PARTITION BY HASH ("A") PARTITIONS 2, RANGE ("A" "B") (PARTITION OTHERS)', '"B"');
  assertMissingComma('hanasql', 'SELECT ROW_NUMBER() OVER (PARTITION BY a b ORDER BY c) FROM t;', 'b');
  assertMissingComma('hanasql', 'SELECT RANK() OVER (ORDER BY a DESC b) FROM t;', 'b');
  assertMissingComma(
    'hdbgraphworkspace',
    'GRAPH WORKSPACE "G" EDGE TABLE "E" SOURCE COLUMN "A" "B" TARGET COLUMN "T" KEY COLUMN "K" VERTEX TABLE "V" KEY COLUMN "VK"',
    '"B"'
  );
  const msg = syntaxDiags('hdbcollectionindex', 'HASH INDEX "IDX" ON "C" ($."a" $."b")')[0].message;
  assert.equal(msg, `Expected ',' before index column '$."b"'.`);
});

test('valid table DDL stays free of syntax diagnostics', () => {
  const valid: Array<[string, string]> = [
    ['hanasql', 'CREATE COLUMN TABLE codes (code_id INT PRIMARY KEY, code_key INT UNIQUE BTREE);'],
    ['hanasql', 'CREATE ROW TABLE r (a INT PRIMARY KEY CPBTREE, b INT UNIQUE INVERTED HASH, c INT NOT NULL UNIQUE);'],
    ['hanasql', 'CREATE COLUMN TABLE documents (doc_id INT, body TEXT FAST PREPROCESS OFF LANGUAGE DETECTION (\'EN\', \'DE\'));'],
    [
      'hanasql',
      "CREATE COLUMN TABLE d (c TEXT ASYNC FLUSH QUEUE EVERY 5 MINUTES OR AFTER 10 DOCUMENTS MIME TYPE COLUMN m LANGUAGE COLUMN l PHRASE INDEX RATIO 0.5 SEARCH ONLY OFF TEXT ANALYSIS ON TOKEN SEPARATORS '.' CONFIGURATION 'x', m NVARCHAR(20), l NVARCHAR(2));",
    ],
    [
      'hanasql',
      "CREATE COLUMN TABLE t (a INT, b INT CONSTRAINT fk REFERENCES u (x) ON UPDATE SET NULL ON DELETE CASCADE, c INT GENERATED ALWAYS AS a + b, d NVARCHAR(10) FUZZY SEARCH INDEX ON FUZZY SEARCH MODE 'alphanum', e INT PAGE LOADABLE, f INT NUMA NODE ('1') IMMEDIATE, g CLOB MEMORY THRESHOLD 1000, h INT HIDDEN, i INT DEFAULT 1 NOT NULL COMMENT 'i', j INT AUDIT READ, k NVARCHAR(10) CS_STRING DDIC_CHAR);",
    ],
    ['hanasql', 'CREATE COLUMN TABLE t (id BIGINT GENERATED BY DEFAULT AS IDENTITY (START WITH 1 INCREMENT BY 1), v TIMESTAMP NOT NULL GENERATED ALWAYS AS ROW START COMMIT);'],
    ['hanasql', 'CREATE COLUMN TABLE t (a INT, b INT, CONSTRAINT pk PRIMARY KEY (a, b), FOREIGN KEY (b) REFERENCES u (x) NOT ENFORCED INITIALLY DEFERRED, CHECK (a > 0), UNIQUE BTREE (b));'],
    ['hanasql', 'CREATE COLUMN TABLE t (a INT, text NVARCHAR(10), language NVARCHAR(2), comment NVARCHAR(10), hidden BOOLEAN, page INT);'],
    ['hanasql', 'CREATE COLUMN TABLE t ("A" INT CONSTRAINT "PK" PRIMARY KEY, "B" INT REFERENCES "U" ("X"), "C" TEXT LANGUAGE COLUMN "L", "L" NVARCHAR(2));'],
    ['hanasql', 'CREATE ROW TABLE t7 (id INT PRIMARY KEY, name NVARCHAR(32) CLIENTSIDE ENCRYPTION ON WITH my_cek RANDOM);'],
    ['hanasql', 'CREATE GLOBAL TEMPORARY COLUMN TABLE g (a INT); CREATE LOCAL TEMPORARY TABLE #l (a INT, b NVARCHAR(10)); CREATE HISTORY COLUMN TABLE h (a INT);'],
    ['hanasql', "CREATE COLUMN TABLE p (a INT, y DATE) PARTITION BY HASH (a) PARTITIONS 4, RANGE (YEAR(y)) (PARTITION '2020' <= VALUES < '2025', PARTITION OTHERS);"],
    ['hanasql', 'CREATE COLUMN TABLE p (a INT) PARTITION BY RANGE (a AS INT) (PARTITION 1 <= VALUES < 10, PARTITION OTHERS DYNAMIC THRESHOLD 3);'],
    ['hdbtable', 'COLUMN TABLE "T" ("ID" INTEGER, "N" NVARCHAR(10)) PARTITION BY HASH ("ID") PARTITIONS GET_NUM_SERVERS() UNLOAD PRIORITY 5 AUTO MERGE'],
    ['hanasql', 'CREATE COLUMN TABLE c AS (SELECT * FROM d) WITH NO DATA;'],
    ['hanasql', 'CREATE TABLE c (a, b) AS (SELECT x, y FROM d);'],
    ['hanasql', 'CREATE LOCAL TEMPORARY TABLE #t (a, b) ADD (id INT GENERATED ALWAYS AS IDENTITY (START WITH 1 INCREMENT BY 1)) AS (SELECT * FROM u);'],
    ['hanasql', 'CREATE TABLE c LIKE d WITH NO DATA;'],
    ['hanasql', 'ALTER TABLE t ADD (a INT DEFAULT 0 NOT NULL, b NVARCHAR(10));'],
    ['hanasql', 'ALTER TABLE t ALTER (c1 INT DEFAULT LOADABLE, c2 INT AUDIT READ, c3 ALTER CLIENTSIDE ENCRYPTION OFF);'],
    ['hanasql', 'ALTER TABLE t DROP (a, b);'],
    ['hanasql', 'ALTER TABLE t ADD CONSTRAINT pk PRIMARY KEY (a, b);'],
    ['hanasql', 'ALTER TABLE t PARTITION BY HASH (a) PARTITIONS 3;'],
    ['hanasql', 'CREATE UNIQUE INDEX i ON t (a ASC, b DESC) ONLINE;'],
    ['hanasql', 'CREATE FULLTEXT INDEX i ON t (content) ASYNC FAST PREPROCESS OFF;'],
    ['hanasql', 'CREATE STATISTICS ON t (a, b) TYPE HISTOGRAM;'],
    ['hdbstatistics', 'STATISTICS "ST" ON "T" ("A", "B") TYPE HISTOGRAM'],
    ['hdbindex', 'UNIQUE INVERTED VALUE INDEX "IDX" ON "T" ("A" ASC, "B")'],
    ['hdbcollectionindex', 'HASH INDEX "IDX" ON "C" ($."a", $."b".c)'],
    ['hdbfulltextindex', 'FULLTEXT INDEX "I" ON "T" ("C") FAST PREPROCESS OFF'],
    ['hdbtabletype', 'TYPE "TT" AS TABLE ("A" INTEGER, "B" NVARCHAR(10))'],
    [
      'hdbgraphworkspace',
      'GRAPH WORKSPACE "G" EDGE TABLE "E" SOURCE COLUMN "A", "B" REFERENCES "V" TARGET "T" KEY "K" LABEL \'e\' VERTEX TABLE "V" KEY COLUMN "VK" WITH DYNAMIC CACHE',
    ],
    ['hanasql', 'SELECT SUM(x) OVER (PARTITION BY a, b ORDER BY c DESC NULLS LAST ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) FROM t;'],
    ['hanasql', 'SELECT RANK() OVER (ORDER BY a) r, ROW_NUMBER() OVER (PARTITION BY "A" ORDER BY "B" ASC) FROM t;'],
    ['hanasql', 'DO BEGIN DECLARE lt TABLE (a INT, b INT); CREATE LOCAL TEMPORARY TABLE #x (a INT, b INT); END;'],
  ];
  for (const [lang, src] of valid) assert.deepEqual(blamed(lang, src), [], `${lang}: ${src}`);
});

test('misspelled column attribute keywords are HANA-SYN-021 with a QuickFix', () => {
  const cases: Array<[string, string, string]> = [
    ['CREATE COLUMN TABLE t (a INT NOT NULL DEFALT 1);', 'DEFALT', 'DEFAULT'],
    ['CREATE TABLE mytab (i INTEGER PRIMARYKEY);', 'PRIMARYKEY', 'PRIMARY KEY'],
    ['CREATE TABLE mytab (i INTEGER NOTNULL);', 'NOTNULL', 'NOT NULL'],
  ];
  for (const [src, typo, fix] of cases) {
    const d = syntaxDiags('hanasql', src);
    assert.deepEqual(d.map((x) => `${x.ruleId}:${src.slice(x.start, x.end)}`), [`HANA-SYN-021:${typo}`], src);
    assert.equal(d[0].message, `Unknown keyword '${typo}' in column definition. Did you mean '${fix}'?`);
    assert.deepEqual(blamed('hanasql', applyTextEdits(src, d[0].fixes[0].edits)), []);
  }
});

test('statements before a LANGUAGE RLANG / GRAPH routine are still checked', () => {
  const src = 'CREATE COLUMN TABLE t (a INT b INT);\nCREATE PROCEDURE p () LANGUAGE RLANG AS\nBEGIN\n  x <- 1\nEND;';
  assertMissingComma('hanasql', src, 'b');
  // The routine's own parameter list stays with the heuristic, which still reports it.
  assert.ok(blamed('hanasql', 'CREATE PROCEDURE p (IN a INT b INT) LANGUAGE RLANG AS\nBEGIN\n  x <- 1\nEND;').includes('HANA-SYN-023:b'));
});

/** `RULE:span|message|fix titles (preferred marked with *)` for every syntax diagnostic. */
const rows = (lang: string, src: string): string[] =>
  syntaxDiags(lang, src).map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}|${d.message}|${d.fixes.map((f) => f.title + (f.isPreferred ? '*' : '')).join(', ')}`);

test('incomplete DDL statements: a missing name, keyword, list, size or value (HANA-SYN-025 item 10)', () => {
  const cases: Array<[string, string]> = [
    ['CREATE TABLE t ();', "HANA-SYN-025:(|Incomplete table definition: missing column definition after '('.|"],
    ['CREATE TABLE (a INT);', "HANA-SYN-025:TABLE|Incomplete table definition: missing table name after 'TABLE'.|"],
    ['CREATE COLUMN TABLE;', "HANA-SYN-025:TABLE|Incomplete table definition: missing table name after 'TABLE'.|"],
    ['DROP TABLE;', "HANA-SYN-025:TABLE|Incomplete DROP statement: missing object name after 'TABLE'.|"],
    ['DROP PUBLIC SYNONYM;', "HANA-SYN-025:SYNONYM|Incomplete DROP statement: missing object name after 'SYNONYM'.|"],
    ['CREATE TABLE t (a VARCHAR());', "HANA-SYN-025:(|Incomplete data type: missing the size of 'VARCHAR' after '('.|"],
    ['CREATE TABLE t (a INT PRIMARY);', "HANA-SYN-025:PRIMARY|Incomplete column definition: missing 'KEY' after 'PRIMARY'.|Insert 'KEY'*"],
    ['CREATE TABLE t (a INT NOT);', "HANA-SYN-025:NOT|Incomplete column definition: missing 'NULL' or 'HIDDEN' after 'NOT'.|Insert 'NULL'*, Insert 'HIDDEN'"],
    ['CREATE TABLE t (a INT NOT NUL);', "HANA-SYN-021:NUL|Unknown keyword 'NUL' after 'NOT'. Did you mean 'NULL'?|Replace 'NUL' with 'NULL'*"],
    ['CREATE TABLE t (a INT DEFAULT);', "HANA-SYN-025:DEFAULT|Incomplete column definition: missing a value after 'DEFAULT'.|"],
    ['CREATE TABLE t (a INT DEFAULT, b INT);', "HANA-SYN-025:DEFAULT|Incomplete column definition: missing a value after 'DEFAULT'.|"],
    ['CREATE TABLE t (a INT, FOREIGN KEY (a) u (a));', "HANA-SYN-025:)|Incomplete table constraint: missing 'REFERENCES' after ')'.|Insert 'REFERENCES'*"],
    ['CREATE TABLE t (a INT, PRIMARY KEY ());', "HANA-SYN-025:(|Incomplete column list: missing column name after '('.|"],
    ['CREATE VIEW v SELECT a FROM t;', "HANA-SYN-025:v|Incomplete view definition: missing 'AS' after 'v'.|Insert 'AS'*"],
    ['CREATE VIEW v (a) SELECT a FROM t;', "HANA-SYN-025:)|Incomplete view definition: missing 'AS' after ')'.|Insert 'AS'*"],
    ['CREATE VIEW v AS;', "HANA-SYN-025:AS|Incomplete view definition: missing query after 'AS'.|"],
    ['CREATE VIEW AS SELECT a FROM t;', "HANA-SYN-025:VIEW|Incomplete view definition: missing view name after 'VIEW'.|"],
    ['CREATE INDEX i t (a);', "HANA-SYN-025:i|Incomplete index definition: missing 'ON' after 'i'.|Insert 'ON'*"],
    ['CREATE INDEX i ON t;', "HANA-SYN-025:t|Incomplete index definition: missing column list after 't'.|"],
    ['CREATE INDEX ON t (a);', "HANA-SYN-025:INDEX|Incomplete index definition: missing index name after 'INDEX'.|"],
    ['CREATE INDEX i ON t ();', "HANA-SYN-025:(|Incomplete column list: missing index column name after '('.|"],
    ['CREATE SEQUENCE;', "HANA-SYN-025:SEQUENCE|Incomplete sequence: missing sequence name after 'SEQUENCE'.|"],
    ['CREATE TYPE AS TABLE (a INT);', "HANA-SYN-025:TYPE|Incomplete type definition: missing type name after 'TYPE'.|"],
    ['CREATE TYPE tt AS TABLE ();', "HANA-SYN-025:(|Incomplete type definition: missing column definition after '('.|"],
    ['GRANT SELECT ON t r;', "HANA-SYN-025:t|Incomplete GRANT statement: missing 'TO' after 't'.|Insert 'TO'*"],
    ['GRANT SELECT ON SCHEMA s r WITH GRANT OPTION;', "HANA-SYN-025:s|Incomplete GRANT statement: missing 'TO' after 's'.|Insert 'TO'*"],
    ['GRANT USAGE ON REMOTE SOURCE rs;', "HANA-SYN-025:rs|Incomplete GRANT statement: missing 'TO <grantee>' after 'rs'.|"],
    ['GRANT SELECT ON t TOO r;', "HANA-SYN-021:TOO|Unknown keyword 'TOO' after the GRANT object. Did you mean 'TO'?|Replace 'TOO' with 'TO'*"],
    ['ALTER TABLE t ADD c INT;', "HANA-SYN-025:ADD|Incomplete ALTER TABLE statement: missing '(' after 'ADD'.|Enclose the column definitions in parentheses*"],
    ['ALTER TABLE t ADD c INT b INT;', "HANA-SYN-025:ADD|Incomplete ALTER TABLE statement: missing '(' after 'ADD'.|"],
    ['ALTER TABLE t ADD ();', "HANA-SYN-025:(|Incomplete ALTER TABLE statement: missing column definition after '('.|"],
    ['ALTER TABLE t ADD PRIMARY (a);', "HANA-SYN-025:PRIMARY|Incomplete table constraint: missing 'KEY' after 'PRIMARY'.|Insert 'KEY'*"],
    ['ALTER TABLE t DROP ();', "HANA-SYN-025:(|Incomplete column list: missing column name after '('.|"],
    ['ALTER TABLE;', "HANA-SYN-025:TABLE|Incomplete ALTER TABLE statement: missing table name after 'TABLE'.|"],
    ['CREATE COLUMN TABLE t (a INT) PARTITION BY HASH () PARTITIONS 2;', "HANA-SYN-025:(|Incomplete column list: missing partitioning column name after '('.|"],
  ];
  for (const [src, expected] of cases) assert.deepEqual(rows('hanasql', src), [expected], src);
  // In a block, before its END: the incomplete statement only, not also the missing `;`
  assert.deepEqual(rows('hanasql', 'DO BEGIN\n  DROP TABLE\nEND;'), ["HANA-SYN-025:TABLE|Incomplete DROP statement: missing object name after 'TABLE'.|"]);
  assert.deepEqual(rows('hanasql', 'DO BEGIN\n  CREATE TABLE t ();\nEND;'), ["HANA-SYN-025:(|Incomplete table definition: missing column definition after '('.|"]);
  // Headerless HDI artifacts
  assert.deepEqual(rows('hdbtable', 'COLUMN TABLE t (a INT NOT)'), ["HANA-SYN-025:NOT|Incomplete column definition: missing 'NULL' or 'HIDDEN' after 'NOT'.|Insert 'NULL'*, Insert 'HIDDEN'"]);
  assert.deepEqual(rows('hdbindex', 'INDEX i t (a)'), ["HANA-SYN-025:i|Incomplete index definition: missing 'ON' after 'i'.|Insert 'ON'*"]);
  assert.deepEqual(rows('hdbview', 'VIEW v SELECT a FROM t'), ["HANA-SYN-025:v|Incomplete view definition: missing 'AS' after 'v'.|Insert 'AS'*"]);
});

test('misspelled column data types (HANA-SYN-021 item 8)', () => {
  const cases: Array<[string, string, string]> = [
    ['CREATE TABLE t (a INTEGR);', 'INTEGR', 'INTEGER'],
    ['CREATE TABLE t (a NVARCHR(10));', 'NVARCHR', 'NVARCHAR'],
    ['CREATE TABLE t (a TIMESTAP NOT NULL);', 'TIMESTAP', 'TIMESTAMP'],
    ['ALTER TABLE t ADD (a DECIMEL(10, 2));', 'DECIMEL', 'DECIMAL'],
    ['TYPE tt AS TABLE (a smalint)', 'smalint', 'SMALLINT'],
  ];
  for (const [src, typo, fix] of cases) {
    const lang = src.startsWith('TYPE') ? 'hdbtabletype' : 'hanasql';
    assert.deepEqual(rows(lang, src), [`HANA-SYN-021:${typo}|Unknown data type '${typo}' in column definition. Did you mean '${fix}'?|Replace '${typo}' with '${fix}'*`], src);
  }
  // User-defined types: a word that is no close typo, a short word, a quoted or qualified name
  assert.deepEqual(rows('hanasql', 'CREATE TABLE t (a my_type, b "INTEGR", c s.INTEGR, d DATS, e TIMS, f amount_t);'), []);
  // A short word before `(` cannot name a user-defined type
  assert.deepEqual(rows('hanasql', 'CREATE TABLE t (a CHR(10));'), ["HANA-SYN-021:CHR|Unknown data type 'CHR' in column definition. Did you mean 'CHAR'?|Replace 'CHR' with 'CHAR'*"]);
});

test('misspelled data types of parameters, RETURNS, DECLARE, inline table types and CAST (HANA-SYN-021 item 8)', () => {
  const typo = (word: string, fix: string): string => `HANA-SYN-021:${word}|Unknown data type '${word}'. Did you mean '${fix}'?|Replace '${word}' with '${fix}'*`;
  const cases: Array<[string, string[]]> = [
    ['CREATE PROCEDURE p (IN a INTEGR, OUT b NVARCHR(10)) AS BEGIN b = :a; END;', [typo('INTEGR', 'INTEGER'), typo('NVARCHR', 'NVARCHAR')]],
    ['CREATE PROCEDURE p (OUT o TABLE (n INTEGR)) AS BEGIN o = SELECT 1 AS n FROM DUMMY; END;', [typo('INTEGR', 'INTEGER')]],
    ['CREATE PROCEDURE p (IN a INT) AS lv TIMESTAP; BEGIN SELECT :lv FROM DUMMY; END;', [typo('TIMESTAP', 'TIMESTAMP')]],
    ['CREATE VIEW v (IN p INTEGR) AS SELECT a FROM t WHERE a = :p;', [typo('INTEGR', 'INTEGER')]],
    ['CREATE FUNCTION f () RETURNS r INTEGR AS BEGIN r = 1; END;', [typo('INTEGR', 'INTEGER')]],
    ['CREATE FUNCTION f () RETURNS DECIMEL(10, 2) LANGUAGE SQLSCRIPT AS BEGIN END;', [typo('DECIMEL', 'DECIMAL')]],
    ['CREATE FUNCTION f () RETURNS TABLE (a INT, b smalint) AS BEGIN RETURN SELECT 1 AS a, 2 AS b FROM DUMMY; END;', [typo('smalint', 'SMALLINT')]],
    ['DO (IN a INTEGR => 1) BEGIN SELECT :a FROM DUMMY; END;', [typo('INTEGR', 'INTEGER')]],
    ['DO BEGIN\n  DECLARE x INTEGR = 1;\nEND;', [typo('INTEGR', 'INTEGER')]],
    ['DO BEGIN\n  DECLARE c CONSTANT BOOLEN = TRUE;\nEND;', [typo('BOOLEN', 'BOOLEAN')]],
    // `(` after the word: no user-defined type, so not the HANA-SYN-042 of the `(`
    ['DO BEGIN\n  DECLARE y NVARCHR(10) = \'a\';\nEND;', [typo('NVARCHR', 'NVARCHAR')]],
    ['DO BEGIN\n  DECLARE lt TABLE (n INTEGR);\nEND;', [typo('INTEGR', 'INTEGER')]],
    ['DO BEGIN\n  DECLARE r ROW (id INT, d NVARCHR(20));\nEND;', [typo('NVARCHR', 'NVARCHAR')]],
    ['DO BEGIN\n  DECLARE CURSOR c (p INTEGR) FOR SELECT a FROM t WHERE a = :p;\nEND;', [typo('INTEGR', 'INTEGER')]],
    ['SELECT CAST(a AS INTEGR) FROM t;', [typo('INTEGR', 'INTEGER')]],
    ['SELECT CAST(a AS NVARCHR(10)), CAST(b AS VARCHAR(5)) FROM t;', [typo('NVARCHR', 'NVARCHAR')]],
  ];
  for (const [src, expected] of cases) {
    assert.deepEqual(rows('hanasql', src), expected, src);
    let fixed = src;
    for (const d of syntaxDiags('hanasql', src).reverse()) fixed = applyTextEdits(fixed, d.fixes.find((f) => f.isPreferred)!.edits);
    assert.deepEqual(rows('hanasql', fixed), [], `after the QuickFixes: ${fixed}`);
  }
  const clean = [
    // user-defined, quoted and qualified type names, inline table types
    'CREATE PROCEDURE p (IN a my_tt, IN b "S"."TT", IN c s.tt, IN d TABLE (x INT, y "INTEGR"), IN e my_tt ARRAY) AS BEGIN END;',
    'CREATE VIEW v (IN p amount_t, IN q "INTEGR") AS SELECT a FROM t WHERE a = :p AND b = :q;',
    'CREATE FUNCTION f () RETURNS r my_type AS BEGIN END;',
    'CREATE FUNCTION f () RETURNS TABLE (a s.tt, b INT ARRAY) AS BEGIN RETURN SELECT 1 AS a, 2 AS b FROM DUMMY; END;',
    'DO BEGIN\n  DECLARE a ROW (x INT);\n  DECLARE b TABLE (x INT, y NVARCHAR(5));\n  DECLARE c ROW LIKE :b;\n  DECLARE d AUTO = 1;\n  DECLARE e INT ARRAY;\n  DECLARE f my_tt;\n  DECLARE g "S"."TT";\n  DECLARE k TABLE LIKE t;\n  DECLARE m CS_INT;\n  DECLARE CURSOR c (p my_type) FOR SELECT a FROM t WHERE a = :p;\nEND;',
    'SELECT CAST(a AS my_type), CAST(b AS "INTEGR"), CAST(c AS DECIMAL(10, 2)), CAST(d AS VARCHAR) FROM t;',
    // words under five letters without `(` may name user-defined types (and are type names of other engines)
    'CREATE PROCEDURE p (IN a DATS, IN b TIMS, IN c BOOL) AS BEGIN DECLARE x DATS; SELECT CAST(:a AS BOOL) FROM DUMMY; END;',
  ];
  for (const src of clean) assert.deepEqual(rows('hanasql', src), [], src);
});

test('incomplete DDL statements: the preferred QuickFix completes the statement', () => {
  const cases: Array<[string, string]> = [
    ['CREATE TABLE t (a INT PRIMARY);', 'CREATE TABLE t (a INT PRIMARY KEY);'],
    ['CREATE TABLE t (a INT NOT, b INT);', 'CREATE TABLE t (a INT NOT NULL, b INT);'],
    ['CREATE TABLE t (a INT, FOREIGN KEY (a) u (a));', 'CREATE TABLE t (a INT, FOREIGN KEY (a) REFERENCES u (a));'],
    ['CREATE VIEW v SELECT a FROM t;', 'CREATE VIEW v AS SELECT a FROM t;'],
    ['CREATE INDEX i t (a);', 'CREATE INDEX i ON t (a);'],
    ['GRANT SELECT ON s.t r WITH GRANT OPTION;', 'GRANT SELECT ON s.t TO r WITH GRANT OPTION;'],
    ['ALTER TABLE t ADD a INT, b NVARCHAR(10) NOT NULL;', 'ALTER TABLE t ADD (a INT, b NVARCHAR(10) NOT NULL);'],
    ['CREATE TABLE t (a INTEGR);', 'CREATE TABLE t (a INTEGER);'],
  ];
  for (const [src, expected] of cases) {
    const fix = syntaxDiags('hanasql', src).flatMap((d) => d.fixes).find((f) => f.isPreferred);
    assert.ok(fix, `${src}: no preferred fix`);
    const out = applyTextEdits(src, fix.edits);
    assert.equal(out, expected, src);
    assert.deepEqual(rows('hanasql', out), [], out);
  }
});

test('complete DDL statements stay clean (negative)', () => {
  const valid = [
    'CREATE TABLE t (a INT NOT NULL, b INT NOT HIDDEN, c INT DEFAULT 0 NOT NULL, d INT PRIMARY KEY, e NVARCHAR(10) DEFAULT \'x\');',
    'CREATE TABLE t (a INT, FOREIGN KEY (a) REFERENCES u (a) ON DELETE CASCADE NOT ENFORCED);',
    'CREATE TABLE t (a INT DEFAULT NOT NULL);',
    'CREATE TABLE t (a REAL_VECTOR, b DECIMAL(10, 2), c VARCHAR(10), d my_type());',
    'CREATE TABLE GROUP g ADD TABLE t1, t2;',
    'ALTER TABLE GROUP g SET MATCH SCHEMA u;',
    'CREATE VIEW v (a, b) AS SELECT 1, 2 FROM DUMMY;',
    "CREATE VIEW v COMMENT 'x' AS SELECT 1 AS a FROM DUMMY;",
    'CREATE VIEW v (IN p INT) AS SELECT :p AS a FROM DUMMY;',
    'CREATE STATISTICS ON t (a);',
    'CREATE STATISTICS s ON t (a) TYPE HISTOGRAM;',
    'CREATE UNIQUE INDEX i ON t (a DESC);',
    'CREATE FULLTEXT INDEX i ON t (c) FAST PREPROCESS OFF;',
    'CREATE SEQUENCE s START WITH 1;',
    'DROP TABLE t CASCADE;',
    'DROP TABLE GROUP g;',
    'DROP PUBLIC SYNONYM s;',
    'DROP AUDIT POLICY p;',
    'GRANT SELECT ON SCHEMA s TO r WITH GRANT OPTION;',
    'GRANT USAGE ON REMOTE SOURCE rs TO r;',
    'GRANT OPERATOR ON USERGROUP g TO u;',
    'GRANT CREATE ANY ON SCHEMA s TO u;',
    'GRANT r TO u;',
    'ALTER TABLE t ADD CONSTRAINT c PRIMARY KEY (a);',
    'ALTER TABLE t ADD PRIMARY KEY (a);',
    'ALTER TABLE t ADD PERIOD FOR APPLICATION_TIME (a, b);',
    'ALTER TABLE t DROP PRIMARY KEY;',
    'ALTER TABLE t ALTER (a VARCHAR(10));',
    'CREATE TYPE tt AS TABLE (a INT);',
    'UPSERT t VALUES (1) WITH PRIMARY KEY;',
  ];
  for (const src of valid) assert.deepEqual(rows('hanasql', src), [], src);
  // data lake Relational Engine: `DROP TABLE IF EXISTS`; variables named like statement verbs
  assert.deepEqual(rows('hanasql', 'DROP TABLE IF EXISTS t;'), []);
  assert.deepEqual(rows('hanasql', 'DO BEGIN\n  DECLARE drop INT;\n  drop = 1;\n  view = SELECT 1 AS a FROM DUMMY;\nEND;'), []);
});

test('tables created with IF NOT EXISTS (data lake Relational Engine) are checked like other tables', () => {
  for (const src of [
    'CREATE TABLE IF NOT EXISTS t (a INT);',
    'CREATE TABLE IF NOT EXISTS t (a INT, b NVARCHAR(10) DEFAULT 1 NOT NULL);',
    'CREATE COLUMN TABLE IF NOT EXISTS s.t (a INT PRIMARY KEY, b INT, FOREIGN KEY (b) REFERENCES u (b));',
    'DROP TABLE IF EXISTS t;',
  ]) {
    assert.deepEqual(rows('hanasql', src), [], src);
  }
  // A mistake in the element list is reported once, by the parser
  assertMissingComma('hanasql', 'CREATE TABLE IF NOT EXISTS t (a INT b INT);', 'b');
  assert.deepEqual(rows('hanasql', 'CREATE TABLE IF NOT EXISTS t (a INT PRIMARY);'), [
    "HANA-SYN-025:PRIMARY|Incomplete column definition: missing 'KEY' after 'PRIMARY'.|Insert 'KEY'*",
  ]);
  assert.deepEqual(rows('hanasql', 'CREATE TABLE IF NOT EXISTS (a INT);'), ["HANA-SYN-025:EXISTS|Incomplete table definition: missing table name after 'EXISTS'.|"]);
});
