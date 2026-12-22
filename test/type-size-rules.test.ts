/**
 * `HANA-LINT-417`: a data type whose length, precision or scale is outside its limits
 * (`docs/specs/diagnostics/type-rules.md` §18).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import type { AnalyzerDiagnostic, AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-417';

const findings = (text: string, options: Partial<AnalyzerOptions> = {}, languageId = 'hanasql'): AnalyzerDiagnostic[] =>
  analyzeDocument({ languageId, text, options }).filter((d) => d.ruleId === RULE);

/** The reported numbers, in text order. */
const sizes = (text: string, options: Partial<AnalyzerOptions> = {}, languageId = 'hanasql'): string[] =>
  findings(text, options, languageId).map((d) => text.slice(d.start, d.end));

const column = (type: string): string => `CREATE COLUMN TABLE t (id INTEGER, c ${type} NOT NULL);`;
const declare = (type: string): string => `DO BEGIN\n  DECLARE v ${type};\nEND;`;

test('HANA-LINT-417: each column type at and past its limits', () => {
  const cases: [string, string | undefined][] = [
    ['NVARCHAR(1)', undefined],
    ['NVARCHAR(5000)', undefined],
    ['NVARCHAR(5001)', 'The length 5001 is outside the range of NVARCHAR (1 to 5000).'],
    ['nvarchar(0)', 'The length 0 is outside the range of NVARCHAR (1 to 5000).'],
    ['VARCHAR(5000)', undefined],
    ['VARCHAR(5001)', 'The length 5001 is outside the range of VARCHAR (1 to 5000).'],
    ['VARCHAR(0)', 'The length 0 is outside the range of VARCHAR (1 to 5000).'],
    ['ALPHANUM(127)', undefined],
    ['ALPHANUM(128)', 'The length 128 is outside the range of ALPHANUM (1 to 127).'],
    ['VARBINARY(5000)', undefined],
    ['VARBINARY(5001)', 'The length 5001 is outside the range of VARBINARY (1 to 5000).'],
    ['BINARY(2000)', undefined],
    ['BINARY(2001)', 'The length 2001 is outside the range of BINARY (1 to 2000).'],
    ['DECIMAL(1)', undefined],
    ['DECIMAL(38)', undefined],
    ['DECIMAL(38, 38)', undefined],
    ['DECIMAL(5, 0)', undefined],
    ['DECIMAL(0)', 'The precision 0 is outside the range of DECIMAL (1 to 38).'],
    ['DECIMAL(39, 2)', 'The precision 39 is outside the range of DECIMAL (1 to 38).'],
    ['DEC(39)', 'The precision 39 is outside the range of DEC (1 to 38).'],
    ['DECIMAL(5, 6)', 'The scale 6 is outside the range of DECIMAL with precision 5 (0 to 5).'],
    ['DECIMAL(5, -1)', 'The scale -1 is outside the range of DECIMAL with precision 5 (0 to 5).'],
    // one finding for a type
    ['DECIMAL(40, 50)', 'The precision 40 is outside the range of DECIMAL (1 to 38).'],
  ];
  for (const [type, message] of cases) {
    const found = findings(column(type));
    assert.deepEqual(found.map((d) => d.message), message ? [message] : [], type);
    for (const d of found) assert.equal(d.severity, 'error');
  }
});

test('HANA-LINT-417: types without a checked size', () => {
  for (const type of ['NVARCHAR', 'DECIMAL', 'CHAR(9000)', 'NCHAR(0)', 'SHORTTEXT(9000)', 'FLOAT(99)', 'REAL_VECTOR(70000)', 'ST_POINT(4326)', '"NVARCHAR"(6000)']) {
    assert.deepEqual(sizes(column(type)), [], type);
  }
});

test('HANA-LINT-417: the target platforms', () => {
  const on = (type: string, ...targetPlatforms: ('xsc' | 'hdi' | 'cloud')[]): number => findings(column(type), { targetPlatforms }).length;
  assert.equal(on('BINARY(2001)', 'cloud'), 1);
  assert.equal(on('BINARY(2001)', 'hdi', 'cloud'), 1);
  assert.equal(on('BINARY(2001)', 'xsc', 'hdi'), 0);
  assert.equal(on('ALPHANUM(128)', 'cloud'), 0);
  assert.equal(on('ALPHANUM(128)', 'hdi'), 1);
  // a synonym of NVARCHAR in SAP HANA Cloud
  for (const p of ['xsc', 'hdi', 'cloud'] as const) assert.equal(on('VARCHAR(5001)', p), 1, p);
});

test('HANA-LINT-417: tables and table types of a script', () => {
  for (const head of [
    'CREATE TABLE t',
    'CREATE COLUMN TABLE "S"."app::t"',
    'CREATE GLOBAL TEMPORARY COLUMN TABLE s.t',
    'CREATE LOCAL TEMPORARY TABLE #t',
    'CREATE TABLE IF NOT EXISTS t',
    'CREATE TYPE tt AS TABLE',
    'ALTER TABLE s.t ADD',
    'ALTER TABLE t ALTER',
  ]) {
    assert.deepEqual(sizes(`SELECT 1 FROM dummy;\n${head} (a NVARCHAR(5000), b NVARCHAR(6000), "c" DECIMAL(39));`), ['6000', '39'], head);
  }
  // the columns of a virtual table, of JSON_TABLE and of a view parameter
  assert.deepEqual(sizes('CREATE VIRTUAL TABLE v (a NVARCHAR(6000)) AT "R"."D"."S"."T";'), []);
  assert.deepEqual(sizes(`SELECT j.a FROM JSON_TABLE(t.doc, '$' COLUMNS (a NVARCHAR(500000) PATH '$.a')) AS j;`), []);
  assert.deepEqual(sizes('CREATE VIEW v (IN p NVARCHAR(6000)) AS SELECT :p AS p FROM dummy;'), []);
  // a string and a comment
  assert.deepEqual(sizes("EXEC 'CREATE TABLE t (a NVARCHAR(6000))';\n-- CREATE TABLE t (a NVARCHAR(6000));"), []);
});

test('HANA-LINT-417: the types of a routine take the SQLScript length', () => {
  for (const type of ['VARCHAR', 'NVARCHAR']) {
    assert.deepEqual(sizes(declare(`${type}(8388607)`)), [], type);
    assert.deepEqual(findings(declare(`${type}(8388608)`)).map((d) => d.message), [`The length 8388608 is outside the range of ${type} (1 to 8388607).`]);
    assert.deepEqual(sizes(declare(`${type}(0)`)), ['0']);
  }
  assert.deepEqual(sizes(declare('VARBINARY(5001)')), ['5001']);
  assert.deepEqual(sizes(declare('DECIMAL(5, 6)')), ['6']);
  assert.deepEqual(sizes(declare('NVARCHAR(8388608) ARRAY')), ['8388608']);
  assert.deepEqual(sizes(declare('TABLE (a NVARCHAR(6000), b NVARCHAR(8388608), c DECIMAL(39, 1))')), ['8388608', '39']);

  const procedure = (type: string): string =>
    `CREATE PROCEDURE p (IN a ${type}, OUT b ${type}, IN c TABLE (x ${type})) LANGUAGE SQLSCRIPT AS\n  h ${type};\nBEGIN\n  DECLARE CURSOR cur (k ${type}) FOR SELECT 1 AS n FROM dummy;\n  b = :a;\nEND;`;
  assert.deepEqual(sizes(procedure('NVARCHAR(6000)')), []);
  assert.deepEqual(sizes(procedure('NVARCHAR(8388608)')), Array(5).fill('8388608'));

  const fn = (returns: string): string => `CREATE FUNCTION f (a INTEGER) RETURNS ${returns} LANGUAGE SQLSCRIPT AS BEGIN\n  RETURN SELECT 1 AS r FROM dummy;\nEND;`;
  assert.deepEqual(sizes(fn('TABLE (r NVARCHAR(6000))')), []);
  assert.deepEqual(sizes(fn('TABLE (r NVARCHAR(8388608), s DECIMAL(39))')), ['8388608', '39']);
  assert.deepEqual(sizes(fn('r DECIMAL(39)')), ['39']);

  // a table that a routine creates has SQL columns
  assert.deepEqual(sizes('DO BEGIN\n  DECLARE v NVARCHAR(6000);\n  CREATE LOCAL TEMPORARY TABLE #t (a NVARCHAR(6000));\nEND;'), ['6000']);
});

test('HANA-LINT-417: CAST', () => {
  assert.deepEqual(sizes('SELECT CAST(a AS NVARCHAR(5001)), CAST(CAST(b AS DECIMAL(39)) AS VARCHAR(10)) FROM t;'), ['5001', '39']);
  assert.deepEqual(sizes('SELECT CAST(a AS NVARCHAR(5000)), CAST(b AS NVARCHAR) FROM t;'), []);
  assert.deepEqual(sizes('CREATE VIEW v AS SELECT CAST(a AS NVARCHAR(6000)) AS a FROM t;'), ['6000']);
  assert.deepEqual(sizes('DO BEGIN\n  SELECT CAST(a AS NVARCHAR(6000)), CAST(a AS DECIMAL(5, 6)) FROM t;\nEND;'), ['6']);
  // names that are no types
  assert.deepEqual(sizes('SELECT decimal, "NVARCHAR" FROM t WHERE a IN (6000);'), []);
});

test('HANA-LINT-417: HDI files', () => {
  assert.deepEqual(sizes('COLUMN TABLE "app::T" (a NVARCHAR(6000), b INTEGER)', {}, 'hdbtable'), ['6000']);
  assert.deepEqual(sizes('TYPE "app::TT" AS TABLE (a NVARCHAR(6000))', {}, 'hdbtabletype'), ['6000']);
  assert.deepEqual(sizes('DROP TABLE "T";\nCREATE TABLE "T" (a NVARCHAR(6000));', {}, 'hdbdropcreatetable'), ['6000']);
  assert.deepEqual(sizes('PROCEDURE "app::P" (IN a DECIMAL(39)) AS BEGIN\n  SELECT :a AS a FROM dummy;\nEND', {}, 'hdbprocedure'), ['39']);
  assert.deepEqual(sizes('VIEW "app::V" AS SELECT CAST(a AS NVARCHAR(6000)) AS a FROM "app::T"', {}, 'hdbview'), ['6000']);
  const migration = '== version = 2\r\nCOLUMN TABLE "T" (a NVARCHAR(6000), b DECIMAL(39))\r\n\r\n== migration = 2\r\nALTER TABLE "T" ADD (b DECIMAL(40));\r\n';
  assert.deepEqual(sizes(migration, {}, 'hdbmigrationtable'), ['6000', '39', '40']);
});

test('HANA-LINT-417: Classic key-value tables', () => {
  const table = (...columns: string[]): string => `table.schemaName = "S";\ntable.columns = [\n${columns.map((c) => `  {name = "C"; ${c}}`).join(',\n')}\n];\n`;
  for (const languageId of ['hdbtable', 'hdbstructure']) {
    const text = table(
      'sqlType = NVARCHAR; length = 5000;',
      'sqlType = NVARCHAR; length = 5001; comment = "length = 9";',
      'length = 0; sqlType = VARCHAR;',
      'sqlType = DECIMAL; precision = 39; scale = 2;',
      'sqlType = DECIMAL; precision = 38; scale = 39;',
      'sqlType = INTEGER; length = 9000;'
    );
    assert.deepEqual(sizes(text, {}, languageId), ['5001', '0', '39', '39'], languageId);
    assert.deepEqual(sizes(text, { targetPlatforms: ['cloud'] }, languageId), ['5001', '0', '39', '39'], languageId);
  }
  // a scale above the precision is not certain to fail in this form
  assert.deepEqual(sizes(table('sqlType = DECIMAL; precision = 2; scale = 3;'), {}, 'hdbtable'), []);
  assert.deepEqual(findings(table('sqlType = DECIMAL; precision = 2; scale = 39;'), {}, 'hdbtable').map((d) => d.message), [
    'The scale 39 is outside the range of DECIMAL (0 to 38).',
  ]);
});

test('HANA-LINT-417: CDS element types are not checked', () => {
  assert.deepEqual(sizes('namespace app;\nentity E { key id : Integer; a : String(6000); b : Decimal(40, 2); };', {}, 'hdbcds'), []);
});

test('HANA-LINT-417: the syntax switch, rule settings and suppression', () => {
  for (const [text, languageId] of [[column('NVARCHAR(6000)'), 'hanasql'], ['TABLE "T" (\n  a NVARCHAR(6000)\n)', 'hdbtable']]) {
    assert.deepEqual(sizes(text, {}, languageId), ['6000']);
    assert.deepEqual(sizes(text, { syntax: false }, languageId), []);
    assert.deepEqual(sizes(text, { rules: { [RULE]: 'off' } }, languageId), []);
    assert.deepEqual(sizes(`-- hanasql-analyze-disable-file ${RULE}\n${text}`, {}, languageId), []);
  }
});

test('HANA-LINT-417: the valid statements of the conformance fixtures are silent', () => {
  const dir = path.join(__dirname, '..', '..', 'test', 'fixtures', 'conformance');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql'))) {
    assert.deepEqual(sizes(fs.readFileSync(path.join(dir, file), 'utf8')), [], file);
  }
});
