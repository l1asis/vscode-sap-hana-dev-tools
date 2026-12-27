/**
 * `HANA-LINT-424`: names longer than SAP HANA allows (`docs/specs/diagnostics/type-rules.md` §25).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import type { AnalyzerDiagnostic, AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-424';

const findings = (text: string, languageId = 'hanasql', options: Partial<AnalyzerOptions> = {}): AnalyzerDiagnostic[] =>
  analyzeDocument({ languageId, text, options }).filter((d) => d.ruleId === RULE);

/** The reported names, in text order. */
const reported = (text: string, languageId?: string): string[] => findings(text, languageId).map((d) => text.slice(d.start, d.end));

const name = (n: number): string => 'n'.repeat(n);
const q = (text: string): string => `"${text}"`;

test('HANA-LINT-424: at and past 127 characters', () => {
  const statements: ((n: string) => string)[] = [
    (n) => `CREATE COLUMN TABLE ${n} (id INTEGER);`,
    (n) => `CREATE TABLE s.t (${n} INTEGER);`,
    (n) => `CREATE TABLE t (id INTEGER, ${n} INTEGER, CONSTRAINT c UNIQUE (id));`,
    (n) => `CREATE TABLE t (id INTEGER, CONSTRAINT ${n} UNIQUE (id));`,
    (n) => `ALTER TABLE t ADD (${n} INTEGER);`,
    (n) => `CREATE INDEX ${n} ON t (id);`,
    (n) => `CREATE VIEW ${n} AS SELECT id FROM t;`,
    (n) => `SELECT id FROM ${n};`,
    (n) => `SELECT t.${n} FROM t;`,
    (n) => `DROP TABLE ${n};`,
  ];
  for (const statement of statements) {
    for (const quote of [(n: string): string => n, q]) {
      assert.deepEqual(reported(statement(quote(name(127)))), [], statement('<127>'));
      const long = quote(name(128));
      const text = statement(long);
      const found = findings(text);
      assert.deepEqual(found.map((d) => text.slice(d.start, d.end)), [long], statement('<128>'));
      assert.equal(found[0].message, 'This name has 128 characters. SAP HANA allows at most 127.');
      assert.equal(found[0].severity, 'error');
    }
  }
});

test('HANA-LINT-424: what counts as a character', () => {
  // a doubled quote stands for one, and the delimiters do not count
  assert.deepEqual(reported(`DROP TABLE "${name(126)}""";`), []);
  assert.deepEqual(reported(`DROP TABLE "${name(127)}""";`), [`"${name(127)}"""`]);
  // a character outside the basic plane is one, but has six bytes
  assert.deepEqual(reported(`DROP TABLE "${'😀'.repeat(21)}";`), []);
  assert.match(findings(`DROP TABLE "${'😀'.repeat(22)}";`)[0].message, /^This name has 22 characters, but 132 bytes\./);
  assert.equal(findings(`DROP TABLE "${'😀'.repeat(127)}";`)[0].severity, 'warning');
  assert.equal(findings(`DROP TABLE "${'😀'.repeat(128)}";`)[0].severity, 'error');
});

test('HANA-LINT-424: 127 bytes are a warning, except for Cloud alone', () => {
  const table = (n: string): string => `CREATE TABLE "${n}" (id INTEGER);`;
  // 'ü' has two bytes, '表' three
  assert.deepEqual(findings(table('ü'.repeat(63) + 'x')), []);
  const [found] = findings(table('ü'.repeat(64)));
  assert.equal(found.severity, 'warning');
  assert.equal(found.message, 'This name has 64 characters, but 128 bytes. SAP HANA Platform allows at most 127 bytes in most names.');
  assert.deepEqual(findings(table('表'.repeat(42))), []);
  assert.equal(findings(table('表'.repeat(43)))[0].severity, 'warning');
  assert.equal(findings(table('表'.repeat(128)))[0].severity, 'error');
  assert.deepEqual(findings(table('ü'.repeat(127)), 'hanasql', { targetPlatforms: ['cloud'] }), []);
  assert.equal(findings(table('ü'.repeat(128)), 'hanasql', { targetPlatforms: ['cloud'] })[0].severity, 'error');
  assert.equal(findings(table('ü'.repeat(127)), 'hanasql', { targetPlatforms: ['hdi', 'cloud'] })[0].severity, 'warning');
});

test('HANA-LINT-424: an alias has 128 characters', () => {
  const forms: ((n: string) => string)[] = [
    (n) => `SELECT id AS ${n} FROM t;`,
    (n) => `SELECT id ${n} FROM t;`,
    (n) => `SELECT SUM(id) ${n} FROM t;`,
    (n) => `SELECT CASE WHEN id = 1 THEN 2 END ${n} FROM t;`,
    (n) => `SELECT 'x' ${n} FROM t;`,
    (n) => `SELECT 1 FROM t AS ${n};`,
    (n) => `SELECT 1 FROM t ${n};`,
  ];
  for (const form of forms) {
    assert.deepEqual(reported(form(q(name(128)))), [], form('<128>'));
    const [found, ...more] = findings(form(q(name(129))));
    assert.equal(found?.message, 'This alias has 129 characters. The limit is 128.', form('<129>'));
    assert.equal(found.severity, 'warning');
    assert.deepEqual(more, []);
    // the limit of an alias has no bytes
    assert.deepEqual(reported(form(q('ü'.repeat(128)))), [], form('<ü>'));
  }
  // its uses, quoted or not
  assert.deepEqual(reported(`SELECT ${name(128)}.id FROM t AS ${name(128)} ORDER BY "${name(128).toUpperCase()}".id;`), []);
});

test('HANA-LINT-424: routines, variables and namespaces', () => {
  assert.deepEqual(reported(`CREATE PROCEDURE ${name(128)} () AS BEGIN SELECT 1 FROM dummy; END;`), [name(128)]);
  assert.deepEqual(reported(`DO BEGIN\n  DECLARE ${name(128)} INTEGER = 1;\n  SELECT :${name(128)} FROM dummy;\nEND;`), [name(128), name(128)]);
  // SAP HANA accepts a longer variable
  const variable = findings(`DO BEGIN\n  DECLARE ${name(128)} INTEGER = 1;\n  ${name(128)} = 2;\nEND;`);
  assert.deepEqual(variable.map((d) => [d.severity, d.message]), [0, 1].map(() => ['warning', 'This name has 128 characters. The limit is 127.']));
  // a name with its namespace is one name
  const inSpace = `app.db::${name(119)}`;
  assert.deepEqual(reported(`TABLE "${inSpace}" ("ID" INTEGER)`, 'hdbtable'), []);
  assert.deepEqual(reported(`TABLE "${inSpace}x" ("ID" INTEGER)`, 'hdbtable'), [`"${inSpace}x"`]);
  assert.deepEqual(reported(`SELECT id FROM ${inSpace}x;`), [`${inSpace}x`]);
  assert.deepEqual(reported(`SELECT id FROM ${inSpace};`), []);
});

test('HANA-LINT-424: no names', () => {
  const long = name(200);
  for (const text of [
    `SELECT '${long}' FROM dummy;`,
    `-- ${long}\nSELECT 1 FROM dummy; /* ${long} */`,
    `CREATE VIRTUAL TABLE v AT "src"."db"."owner"."${long}";`,
    `CREATE USER u PASSWORD "${long}";`,
    `INSERT INTO c VALUES ({"${long}": 1, "b": {"${long}": :x}});`,
    // an open quote is an error of its own
    `SELECT "${long} FROM t;`,
    `SELECT "a, b\n${long}" FROM t;`,
  ]) assert.deepEqual(reported(text), [], text.slice(0, 60));
});

test('HANA-LINT-424: HDI and Classic files', () => {
  const long = name(128);
  assert.deepEqual(reported(`COLUMN TABLE "T" ("${long}" INTEGER)`, 'hdbtable'), [q(long)]);
  assert.deepEqual(reported(`INDEX "I" ON "T" ("${long}")`, 'hdbindex'), [q(long)]);
  assert.deepEqual(reported(`VIEW "V" AS SELECT "${long}" FROM "T"`, 'hdbview'), [q(long)]);
  assert.deepEqual(reported(`TYPE "TT" AS TABLE ("${long}" INTEGER)`, 'hdbtabletype'), [q(long)]);
  assert.deepEqual(reported(`== version = 1\nCOLUMN TABLE "T" ("${long}" INTEGER)\n`, 'hdbmigrationtable'), [q(long)]);
  assert.deepEqual(reported(`SEQUENCE "${long}" START WITH 1`, 'hdbsequence'), [q(long)]);
  const classic = (n: string): string =>
    `table.schemaName = "S";\ntable.columns = [{name = "${n}"; sqlType = INTEGER; comment = "${name(200)}";}];\ntable.primaryKey.pkcolumns = ["${n}"];\n`;
  assert.deepEqual(reported(classic(long), 'hdbtable'), [long, long]);
  assert.deepEqual(reported(classic(name(127)), 'hdbtable'), []);
  assert.deepEqual(reported(`schema="S";\nquery="SELECT \\"${long}\\" FROM \\"T\\"";\n`, 'hdbview').length, 1);
});

test('HANA-LINT-424: switch, suppression and rule settings', () => {
  const text = `DROP TABLE ${name(128)};`;
  assert.deepEqual(findings(text, 'hanasql', { syntax: false }), []);
  assert.deepEqual(findings(`INDEX "${name(128)}" ON "T" ("A")`, 'hdbindex', { syntax: false }), []);
  assert.deepEqual(findings(text, 'hanasql', { rules: { [RULE]: 'off' } }), []);
  assert.deepEqual(findings(`-- hanasql-analyze-disable-next-line ${RULE}\n${text}`), []);
});
