/**
 * `HANA-SYN-046`: data types that SAP HANA does not have, where only a built-in type can stand
 * (`docs/specs/diagnostics/syntax-rules.md`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { UNCERTAIN_TYPES, UNLISTED_TYPES } from '../src/analyzer/keyword-sets';
import { OTHER_DATABASE_TYPES, SQL_DATA_TYPES, TYPE_ALIASES } from '../src/analyzer/type-catalog';
import { applyTextEdits, DEFAULT_ANALYZER_OPTIONS, type AnalyzerDiagnostic } from '../src/analyzer/types';
import { TYPES } from '../src/formatter/keywords';

const RULE = 'HANA-SYN-046';

const errors = (text: string, languageId = 'hanasql'): AnalyzerDiagnostic[] =>
  analyzeDocument({ languageId, text, options: DEFAULT_ANALYZER_OPTIONS }).filter((d) => d.category === 'syntax');

/** The words that the rule reports. */
const unknown = (text: string, languageId?: string): string[] =>
  errors(text, languageId)
    .filter((d) => d.ruleId === RULE)
    .map((d) => text.slice(d.start, d.end));

/** `<rule>:<text>` of every syntax finding. */
const found = (text: string, languageId?: string): string[] => errors(text, languageId).map((d) => `${d.ruleId}:${text.slice(d.start, d.end)}`);

const block = (body: string): string => `DO BEGIN\n  ${body}\nEND;`;

test('HANA-SYN-046: columns of tables and table types', () => {
  const cases: Array<[string, string, string[]]> = [
    ['hanasql', 'CREATE COLUMN TABLE invoices (id INTEGER, total MONEY);', ['MONEY']],
    ['hanasql', 'CREATE TABLE t (a money NOT NULL, b UUID DEFAULT x, c XML ARRAY, d ENUM(\'x\', \'y\'), e BIT PRIMARY KEY);', ['money', 'UUID', 'XML', 'ENUM', 'BIT']],
    ['hanasql', 'CREATE GLOBAL TEMPORARY TABLE t (a MONEY);', ['MONEY']],
    ['hanasql', 'CREATE COLUMN TABLE t (a MONEY CS_FIXED(19, 4), b UUID DDIC_CHAR);', ['MONEY', 'UUID']],
    ['hanasql', 'ALTER TABLE invoices ADD (token UUID);', ['UUID']],
    ['hanasql', 'ALTER TABLE invoices ALTER (token UUID NULL);', ['UUID']],
    ['hanasql', 'CREATE TYPE tt AS TABLE (a INTEGER, b MONEY);', ['MONEY']],
    ['hanasql', block('CREATE TABLE t (a MONEY);'), ['MONEY']],
    ['hanasql', block("EXEC 'CREATE TABLE t (a MONEY)';"), ['MONEY']],
    ['hdbtable', 'COLUMN TABLE "app::invoices" ("total" MONEY)', ['MONEY']],
    ['hdbtabletype', 'TYPE "app::lines" AS TABLE ("done" BIT)', ['BIT']],
    ['hdbmigrationtable', '== version=1\nCOLUMN TABLE "app::invoices" ("total" MONEY)', ['MONEY']],
  ];
  for (const [languageId, text, expected] of cases) assert.deepEqual(found(text, languageId), expected.map((w) => `${RULE}:${w}`), text);
  const [d] = errors('CREATE TABLE t (a MONEY);');
  assert.equal(d.severity, 'error');
  assert.equal(d.message, "Unknown data type 'MONEY' in column definition: SAP HANA has no type of this name (SQL error 264).");
  assert.deepEqual(d.fixes, []);
});

test('HANA-SYN-046: inline table types and CAST', () => {
  const cases: Array<[string, string, string[]]> = [
    ['hanasql', 'CREATE PROCEDURE p (IN a TABLE (x MONEY, y INTEGER, z UUID)) AS BEGIN END;', ['MONEY', 'UUID']],
    ['hdbprocedure', 'PROCEDURE "p" (OUT a TABLE (x BIT)) LANGUAGE SQLSCRIPT AS BEGIN a = SELECT 1 AS x FROM DUMMY; END', ['BIT']],
    ['hanasql', 'CREATE FUNCTION f () RETURNS TABLE (a MONEY) AS BEGIN RETURN SELECT 1 AS a FROM DUMMY; END;', ['MONEY']],
    ['hanasql', 'CREATE PROCEDURE p () AS lt TABLE (a MONEY); BEGIN lt = SELECT 1 AS a FROM DUMMY; SELECT a FROM :lt; END;', ['MONEY']],
    ['hanasql', block('DECLARE lt TABLE (a MONEY);\n  lt = SELECT 1 AS a FROM DUMMY;\n  SELECT a FROM :lt;'), ['MONEY']],
    ['hanasql', 'SELECT CAST(total AS MONEY) FROM invoices;', ['MONEY']],
    ['hanasql', 'SELECT CAST(a AS XML), CAST(b AS SMALLMONEY) FROM t WHERE CAST(c AS BIT) = 1;', ['XML', 'SMALLMONEY', 'BIT']],
  ];
  for (const [languageId, text, expected] of cases) assert.deepEqual(unknown(text, languageId), expected, text);
  const [d] = errors('SELECT CAST(total AS MONEY) FROM invoices;');
  assert.equal(d.message, "Unknown data type 'MONEY': SAP HANA has no type of this name (SQL error 264).");
});

test('HANA-SYN-046: every type of the catalogs is known', () => {
  const names = new Set([...TYPES, ...SQL_DATA_TYPES.map((t) => t.name), ...TYPE_ALIASES.map((t) => t.name), ...UNLISTED_TYPES, ...UNCERTAIN_TYPES]);
  assert.ok(names.size > 60, String(names.size));
  for (const name of [...names, 'CS_INT', 'DDIC_CHAR']) {
    for (const type of [name, name.toLowerCase(), `${name}(10)`]) {
      const text = `CREATE TABLE t (a ${type});\nCREATE TYPE tt AS TABLE (a ${type});\nSELECT CAST(a AS ${type}) FROM t;\nCREATE PROCEDURE p (IN a TABLE (x ${type})) AS BEGIN END;`;
      assert.deepEqual(unknown(text), [], type);
    }
  }
});

test('HANA-SYN-046: positions and names that stay silent', () => {
  const clean = [
    // the name may be a table type of the database
    'CREATE PROCEDURE p (IN a money, OUT b money) AS BEGIN b = :a; END;',
    'CREATE FUNCTION f () RETURNS money AS BEGIN RETURN SELECT 1 AS a FROM DUMMY; END;',
    'CREATE VIEW v (IN p money) AS SELECT a FROM t WHERE a = :p;',
    block('DECLARE lt money;'),
    block('DECLARE r ROW (a money);'),
    block('DECLARE CURSOR c (p money) FOR SELECT a FROM t WHERE a = :p;'),
    // quoted and qualified names
    'CREATE TABLE t (a "MONEY", b s.money, c "S"."MONEY", d s."MONEY");',
    'SELECT CAST(a AS "MONEY"), CAST(b AS s.money) FROM t;',
    // more than one word, or a name list
    'CREATE TABLE t (a LONG VARCHAR, b CHARACTER VARYING(10), c UNSIGNED INT);',
    'CREATE TABLE t (a, money) AS (SELECT 1, 2 FROM DUMMY);',
    // other statements
    'CREATE VIRTUAL TABLE v (a MONEY) AT "R"."D"."S"."T";',
    'SELECT money FROM t AS money;',
  ];
  for (const text of clean) assert.deepEqual(unknown(text), [], text);
  assert.deepEqual(unknown('entity E { key id : Integer; total : Money; };', 'hdbcds'), []);
});

test('HANA-SYN-046: unfinished definitions stay silent', () => {
  const full = 'CREATE TABLE t (a INTEGER, total MONEY';
  for (let n = full.indexOf('('); n <= full.length; n++) assert.deepEqual(unknown(full.slice(0, n)), [], full.slice(0, n));
  for (const text of ['SELECT CAST(a AS', 'SELECT CAST(a AS mon', 'ALTER TABLE t ADD (a mon', 'CREATE TABLE t (a mon;\nSELECT 1 FROM DUMMY;', 'CREATE TABLE t (a )', 'SELECT CAST(a AS ) FROM t;'])
    assert.deepEqual(unknown(text), [], text);
});

test('HANA-SYN-046: a QuickFix only for a type with exactly one counterpart, without arguments', () => {
  assert.ok(OTHER_DATABASE_TYPES.size >= 8);
  for (const [name, type] of OTHER_DATABASE_TYPES) {
    for (const text of [`CREATE TABLE t (a ${name});`, `SELECT CAST(a AS ${name}) FROM t;`, `CREATE PROCEDURE p (IN a TABLE (x ${name})) AS BEGIN END;`]) {
      const [d, ...rest] = errors(text);
      assert.deepEqual([d.ruleId, rest.length], [RULE, 0], text);
      assert.deepEqual(d.fixes.map((f) => [f.title, f.isPreferred]), [[`Replace '${name}' with '${type}'`, true]]);
      const fixed = applyTextEdits(text, d.fixes[0].edits);
      assert.equal(fixed, text.replace(name, type));
      assert.deepEqual(found(fixed), []);
    }
  }
  assert.deepEqual(errors('CREATE TABLE t (a IMAGE(10));')[0].fixes, []);
});

test('HANA-SYN-046: the rest of the statement is still checked', () => {
  // a typo of a built-in type stays HANA-SYN-021
  assert.deepEqual(found('CREATE TABLE t (a MONEY, b INTEGR);').sort(), ['HANA-SYN-021:INTEGR', `${RULE}:MONEY`]);
  assert.deepEqual(found('CREATE TABLE t (a MONEY, b INT NOT);').sort(), ['HANA-SYN-025:NOT', `${RULE}:MONEY`]);
  // the missing `;` after the statement
  assert.deepEqual(found('CREATE TABLE t (a MONEY)\nCREATE TABLE u (b INT);').sort(), ['HANA-SYN-025:CREATE', `${RULE}:MONEY`]);
  assert.deepEqual(found(block('CREATE TABLE t (a MONEY)')).sort(), ['HANA-SYN-025:END', `${RULE}:MONEY`]);
  // the rules of the routine body run although its header has the finding
  const routine = (type: string): string[] =>
    analyzeDocument({ languageId: 'hanasql', text: `CREATE PROCEDURE p (IN a TABLE (x ${type})) AS BEGIN DECLARE unused INT; SELECT x FROM :a; END;`, options: DEFAULT_ANALYZER_OPTIONS })
      .map((d) => d.ruleId)
      .filter((id) => id !== RULE);
  assert.deepEqual(routine('MONEY'), routine('INTEGER'));
  assert.ok(routine('INTEGER').length > 0);
});

test('HANA-SYN-046: a data lake script turns the rule off', () => {
  assert.deepEqual(unknown('-- hanasql-analyze-disable-file HANA-SYN-046\nCREATE TABLE t (a MONEY);'), []);
});
