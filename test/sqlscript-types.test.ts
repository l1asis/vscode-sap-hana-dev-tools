/**
 * The SQLScript type model, the conversion catalog and the expression typer
 * (`docs/specs/diagnostics/type-rules.md` §6 – §8, `docs/specs/SPEC_RULES.md` §C.5). No diagnostic is built on them yet.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { resolveSqlScriptSymbols } from '../src/analyzer/sqlscript-symbols';
import {
  conversionFailure,
  conversionMode,
  failsOnTargets,
  neverCompares,
  createSqlScriptTyper,
  dataType,
  formatSqlType,
  parseSqlType,
  typeLimits,
  typeOfExpressionText,
  type SqlScalarType,
  type SqlType,
  type SqlTypeScope,
} from '../src/analyzer/sqlscript-types';
import { ARRAY_TYPE, SQL_DATA_TYPES, TYPE_ALIASES, TYPE_CONVERSIONS, TYPE_PRECEDENCE } from '../src/analyzer/type-catalog';
import type { PlatformId } from '../src/analyzer/types';

type Outputs = Record<string, string>;
interface Catalog {
  types: Array<Record<string, unknown> & { name: string; platforms: string[] }>;
  aliases: unknown[];
  conversionTables: Array<{ id: string; platforms: string[]; targets: string[]; rows: Record<string, string[]> }>;
  conversions: Array<Record<string, unknown>>;
  confirmedTables: Array<{ release: string; platforms: string[]; targets: string[]; rows: Record<string, string[]>; [k: string]: unknown }>;
  confirmedComparisons: Array<{ release: string; platforms: string[]; groups: string[][]; neverInSql: string[]; [k: string]: unknown }>;
  confirmedLengths: Array<{ release: string; platforms: string[]; types: Record<string, Record<string, number>>; [k: string]: unknown }>;
  confirmedSizes: Array<{ release: string; platforms: string[]; digits: Record<string, number>; characters: Record<string, number>; [k: string]: unknown }>;
  [k: string]: unknown;
}
const script = <T>(rel: string): T => require(path.join(REPO_ROOT, 'scripts', rel)) as T;
const readCatalog = (): Catalog =>
  JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/specs/catalogs/type-conversions.json'), 'utf8')) as Catalog;

const fmt = (t: SqlType): string => formatSqlType(t);
const declared = (text: string): string => fmt(parseSqlType(text));
const expr = (text: string, scope?: SqlTypeScope): string => fmt(typeOfExpressionText(text, scope));
const literal = (text: string): string => {
  const t = typeOfExpressionText(text);
  return t.kind === 'scalar' && t.literal ? `${fmt(t)} ${t.literal.form} ${t.literal.value}` : `${fmt(t)} (no literal)`;
};
const mode = (from: string, to: string, platform: PlatformId) => conversionMode(parseSqlType(from), parseSqlType(to), platform);

// ---------------------------------------------------------------------------
// catalog
// ---------------------------------------------------------------------------

test('type catalog: src/analyzer/type-catalog.ts is in sync (npm run build:reference-catalogs is clean)', () => {
  const outputs = script<{ buildReferenceCatalogOutputs(): Outputs }>('build-reference-catalogs.js').buildReferenceCatalogOutputs();
  const rel = 'src/analyzer/type-catalog.ts';
  assert.equal(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').replace(/\r\n/g, '\n'), outputs[rel]);
});

test('type catalog: types, limits and synonyms per platform', () => {
  const byName = (n: string) => SQL_DATA_TYPES.find((t) => t.name === n)!;
  assert.deepEqual([byName('TINYINT').min, byName('TINYINT').max], ['0', '255']);
  assert.deepEqual([byName('BIGINT').min, byName('BIGINT').max], ['-9223372036854775808', '9223372036854775807']);
  assert.deepEqual(byName('DECIMAL').precision, { min: 1, max: 38 });
  assert.equal(byName('DECIMAL').scale?.max, 'precision');
  assert.deepEqual(byName('SMALLDECIMAL').floating?.precision, { min: 1, max: 16 });
  assert.equal(byName('NVARCHAR').length?.sqlscriptMax, 8388607);
  assert.deepEqual(byName('VARCHAR').platforms, ['XSC', 'XSA', 'HDI']);
  assert.deepEqual(byName('REAL_VECTOR').platforms, ['CLOUD']);
  assert.ok(byName('CHAR').legacy);
  // SECONDDATE ends at 24:00:00 in the Platform guide and at 23:59:59 in the Cloud guide.
  const sd = parseSqlType('SECONDDATE') as SqlScalarType;
  assert.equal(typeLimits(sd, 'hdi')?.range?.max, '9999-12-31 24:00:00');
  assert.equal(typeLimits(sd, 'cloud')?.range?.max, '9999-12-31 23:59:59');
  assert.equal(typeLimits(parseSqlType('ALPHANUM(10)') as SqlScalarType, 'cloud'), undefined, 'no ALPHANUM in SAP HANA Cloud');
  assert.equal(dataType('int')?.name, 'INTEGER');
  assert.deepEqual(
    TYPE_ALIASES.filter((a) => a.platforms.length === 1).map((a) => `${a.name}=${a.type}`),
    ['VARCHAR=NVARCHAR', 'CLOB=NCLOB']
  );
  assert.deepEqual(ARRAY_TYPE.cardinality, { min: 1, max: 2147483646 });
  assert.ok(!ARRAY_TYPE.elementTypes.includes('TEXT'));
  assert.deepEqual(TYPE_PRECEDENCE.map((p) => p.platforms.join(',')), ['XSC,XSA,HDI', 'CLOUD']);
  // The catalog holds facts only: no texts of its own beyond notes on how a cell is read.
  for (const t of readCatalog().types) assert.ok(!('description' in t), t.name);
});

test('type catalog: the Cloud tables repeat the Platform cells for the types both guides list', () => {
  const tables = readCatalog().conversionTables;
  for (const id of ['numeric', 'datetime', 'character']) {
    const platform = tables.find((t) => t.id === id && t.platforms.includes('XSC'))!;
    const cloud = tables.find((t) => t.id === id && t.platforms.includes('CLOUD'))!;
    for (const [row, cells] of Object.entries(cloud.rows)) {
      cloud.targets.forEach((target, i) => {
        if (id === 'character' && row === 'NVARCHAR' && target === 'NVARCHAR') return;
        const j = platform.targets.indexOf(target);
        assert.equal(cells[i], platform.rows[row][j], `${id}: ${row} -> ${target}`);
      });
    }
  }
});

test('type catalog: the build rejects invalid entries', () => {
  const { validateTypeConversions } = script<{ validateTypeConversions(c: unknown): void }>('build-reference-catalogs.js');
  const good = readCatalog();
  assert.doesNotThrow(() => validateTypeConversions(good));
  const variant = (change: (c: Catalog) => void): Catalog => {
    const c = JSON.parse(JSON.stringify(good)) as Catalog;
    change(c);
    return c;
  };
  assert.throws(() => validateTypeConversions(variant((c) => c.types.push({ ...c.types[0] }))), /listed twice/);
  assert.throws(() => validateTypeConversions(variant((c) => (c.types[0].family = 'number'))), /unknown family/);
  assert.throws(() => validateTypeConversions(variant((c) => (c.types[0].description = 'x'))), /unknown field/);
  assert.throws(() => validateTypeConversions(variant((c) => (c.types[0].min = 'zero'))), /number in a string/);
  assert.throws(() => validateTypeConversions(variant((c) => c.conversionTables[0].rows.TINYINT.pop())), /cells for/);
  assert.throws(() => validateTypeConversions(variant((c) => (c.conversionTables[0].rows.TINYINT[1] = 'YES'))), /bad cell/);
  // A cell may name only its own column's type (`TIME` under `TIME`).
  assert.throws(() => validateTypeConversions(variant((c) => (c.conversionTables[1].rows.SECONDDATE[0] = 'DATE'))), /bad cell/);
  // VARCHAR is no type of SAP HANA Cloud: a Cloud table cannot use it.
  assert.throws(() => validateTypeConversions(variant((c) => (c.conversionTables[3].targets[9] = 'VARCHAR'))), /unknown target VARCHAR/);
  assert.throws(() => validateTypeConversions(variant((c) => (c.conversions[0].mode = 'implicit'))), /unknown mode/);
  assert.throws(() => validateTypeConversions(variant((c) => delete c.conversions[0].source)), /source are required/);
  // A confirmed table names its release, and has one cell for each pair of its types.
  const confirmed = (change: (t: Catalog['confirmedTables'][number]) => void) => () => validateTypeConversions(variant((c) => change(c.confirmedTables[0])));
  assert.throws(confirmed((t) => (t.source = 'x')), /unknown field/);
  assert.throws(confirmed((t) => (t.release = '')), /release are required/);
  assert.throws(confirmed((t) => t.rows.TINYINT.pop()), /cells for/);
  assert.throws(confirmed((t) => (t.rows.TINYINT[0] = 'A')), /bad cell/);
  assert.throws(confirmed((t) => (t.rows.TINYINT[1] = '=')), /bad cell/);
  assert.throws(confirmed((t) => (t.rows.TINYINT[1] = 'CA')), /bad cell/);
  assert.throws(confirmed((t) => (t.targets[0] = 'NUMBER')), /unknown type NUMBER/);
  assert.throws(confirmed((t) => t.targets.reverse()), /in the same order/);
  // Confirmed comparisons: every type once, and no type that the platforms do not have.
  const compared = (change: (t: Catalog['confirmedComparisons'][number]) => void) => () => validateTypeConversions(variant((c) => change(c.confirmedComparisons[0])));
  assert.throws(compared((t) => (t.source = 'x')), /unknown field/);
  assert.throws(compared((t) => (t.release = '')), /release are required/);
  assert.throws(compared((t) => t.groups[0].push('DATE')), /DATE listed twice/);
  assert.throws(compared((t) => t.neverInSql.push('JSON')), /unknown type JSON/);
  // Confirmed lengths: a type with a length, once per platform, at the positions of the spec.
  const lengths = (change: (l: Catalog['confirmedLengths'][number]) => void) => () => validateTypeConversions(variant((c) => change(c.confirmedLengths[0])));
  assert.throws(lengths((l) => (l.source = 'x')), /unknown field/);
  assert.throws(lengths((l) => (l.release = '')), /release are required/);
  assert.throws(lengths((l) => (l.types.INTEGER = { cast: 1 })), /INTEGER is no type with a length/);
  assert.throws(lengths((l) => (l.types.VARCHAR.column = 1)), /unknown position column/);
  assert.throws(lengths((l) => (l.types.VARCHAR.cast = 0)), /bad length/);
  assert.throws(() => validateTypeConversions(variant((c) => c.confirmedLengths.push(c.confirmedLengths[0]))), /VARCHAR listed twice on XSC/);
  // Confirmed sizes: types of the platforms, and whole numbers.
  const sizes = (change: (s: Catalog['confirmedSizes'][number]) => void) => () => validateTypeConversions(variant((c) => change(c.confirmedSizes[0])));
  assert.throws(sizes((s) => (s.source = 'x')), /unknown field/);
  assert.throws(sizes((s) => (s.release = '')), /release are required/);
  assert.throws(sizes((s) => (s.digits.JSON = 3)), /unknown type JSON/);
  assert.throws(sizes((s) => (s.characters.DATE = 0)), /DATE: bad size/);
});

test('type catalog: conversions are resolved per platform, entries over table cells', () => {
  const pair = (from: string, to: string) =>
    TYPE_CONVERSIONS.filter((c) => c.from === from && c.to === to).map((c) => `${c.mode}:${c.platforms.join(',')}`);
  assert.deepEqual(pair('SMALLINT', 'TINYINT'), ['check:XSC,XSA,HDI,CLOUD']);
  assert.deepEqual(pair('NVARCHAR', 'VARCHAR'), ['ok:XSC,XSA,HDI'], 'VARCHAR is NVARCHAR in SAP HANA Cloud');
  assert.deepEqual(pair('TIME', 'TIMESTAMP'), ['none:XSC,XSA,HDI', 'explicit:CLOUD'], 'an entry replaces the table cell');
  assert.deepEqual(pair('VARBINARY', 'NVARCHAR'), ['check:XSC,XSA,HDI,CLOUD'], 'Binary Data Types replaces the table cell');
  assert.deepEqual(pair('SECONDDATE', 'TIME'), ['truncate:XSC,XSA,HDI,CLOUD']);
  assert.deepEqual(pair('DECIMAL(p,s)', 'DECIMAL(p,s)'), ['check:XSC,XSA,HDI,CLOUD']);
  assert.deepEqual(pair('ARRAY', 'REAL_VECTOR'), ['check:CLOUD']);
  assert.deepEqual(pair('TINYINT', 'TINYINT'), [], 'a type with itself is no conversion');
  assert.deepEqual(pair('CLOB', 'NCLOB'), ['variable:XSC,XSA,HDI']);
  assert.deepEqual(pair('NCLOB', 'BLOB'), ['variable:XSC,XSA,HDI', 'none:CLOUD']);
  assert.deepEqual(pair('BLOB', 'CLOB'), ['none:XSC,XSA,HDI']);
});

test('type catalog: no pair that an assignment converts is one that the rules reject', () => {
  const [{ targets, rows }] = readCatalog().confirmedTables;
  const type = (name: string): string => name.replace('(p,s)', '(9, 2)');
  for (const [from, cells] of Object.entries(rows)) {
    cells.forEach((cell, i) => {
      const found = mode(type(from), type(targets[i]), 'hdi');
      if (cell.includes('A')) assert.ok(found !== 'none' && found !== 'explicit', `${from} to ${targets[i]}: ${found}`);
      if (found === 'explicit') assert.ok(cell.includes('C'), `${from} to ${targets[i]}: no CAST`);
    });
  }
});

test('conversions: a check fails when no target platform passes it, and SAP HANA Cloud alone may have no answer', () => {
  assert.equal(failsOnTargets(['xsc', 'cloud'], [true, undefined]), true);
  assert.equal(failsOnTargets(['xsc', 'hdi'], [true, true]), true);
  assert.equal(failsOnTargets(['cloud'], [undefined]), false);
  assert.equal(failsOnTargets(['xsc', 'cloud'], [undefined, true]), false);
  assert.equal(failsOnTargets(['xsc', 'cloud'], [true, false]), false);
  const fails = (from: string, to: string, platforms: PlatformId[]) => conversionFailure(typeOfExpressionText(from), parseSqlType(to), platforms, () => false);
  // a number without a type: every numeric type must fail
  assert.match(fails('1', 'BOOLEAN', ['hdi', 'cloud']) ?? '', /^SAP HANA converts a number to BOOLEAN only with CAST/);
  assert.equal(fails('1', 'BOOLEAN', ['cloud']), undefined);
  assert.equal(fails('1', 'NVARCHAR(5)', ['hdi']), undefined);
  assert.equal(fails('1', 'DECIMAL(5, 2)', ['hdi']), undefined);
});

test('comparisons: types of one group, and strings with every type', () => {
  const never = (a: string, b: string, platforms: PlatformId[] = ['xsc', 'hdi', 'cloud']) => neverCompares(parseSqlType(a), parseSqlType(b), platforms);
  const groups = [['INTEGER', 'DECIMAL(9, 2)', 'DOUBLE'], ['ALPHANUM(5)'], ['VARBINARY(5)'], ['DATE', 'SECONDDATE', 'TIMESTAMP'], ['TIME'], ['BOOLEAN']];
  groups.forEach((left, i) =>
    groups.forEach((right, k) => {
      for (const a of left) for (const b of right) assert.equal(never(a, b), i !== k, `${a} with ${b}`);
    })
  );
  for (const type of groups.flat()) assert.equal(never(type, 'NVARCHAR(5)'), false, type);
  assert.equal(never('DATE', 'INTEGER', ['cloud']), false);
  for (const type of ['ST_POINT', 'NCLOB', 'tt_orders', 'INTEGER ARRAY']) assert.equal(never(type, 'INTEGER'), false, type);
});

// ---------------------------------------------------------------------------
// declared types (§6.2)
// ---------------------------------------------------------------------------

test('declared types: built-in types, synonyms and arguments', () => {
  assert.equal(declared('INT'), 'INTEGER');
  assert.equal(declared('integer not null'), 'INTEGER');
  assert.equal(declared('DEC(5, 2)'), 'DECIMAL(5, 2)');
  assert.equal(declared('DECIMAL(7)'), 'DECIMAL(7, 0)', 'the scale is 0 when not given');
  assert.equal(declared('DECIMAL'), 'DECIMAL', 'the floating decimal has no precision');
  assert.equal(declared('FLOAT(24)'), 'REAL');
  assert.equal(declared('FLOAT(25)'), 'DOUBLE');
  assert.equal(declared('FLOAT'), 'DOUBLE');
  assert.equal(declared('FLOAT(54)'), 'unknown');
  assert.equal(declared('DAYDATE'), 'DATE');
  assert.equal(declared('LONGDATE'), 'TIMESTAMP');
  assert.equal(declared('NVARCHAR(20)'), 'NVARCHAR(20)');
  assert.equal(declared('VARCHAR'), 'VARCHAR', 'no length given');
  assert.equal(declared('VARBINARY(16)'), 'VARBINARY(16)');
  assert.equal(declared('REAL_VECTOR(3)'), 'REAL_VECTOR(3)');
  assert.equal(declared('ST_GEOMETRY(4326)'), 'ST_GEOMETRY', 'the SRID is no length');
  const vc = parseSqlType('VARCHAR(10)') as SqlScalarType;
  assert.deepEqual([vc.family, vc.length], ['character', 10]);
});

test('declared types: arrays, tables, rows, named and unknown types', () => {
  assert.equal(declared('NVARCHAR(20) ARRAY'), 'NVARCHAR(20) ARRAY');
  assert.equal(declared('TABLE (id INT, "Name" NVARCHAR(10) NOT NULL)'), 'TABLE (ID INTEGER, Name NVARCHAR(10))');
  assert.equal(declared('TABLE (id INT) SEARCH KEY (id)'), 'TABLE (ID INTEGER)');
  // Constraints of the declaration: no column, and no part of a column's type.
  assert.equal(declared('TABLE (a INT PRIMARY KEY, b INT NOT NULL PRIMARY KEY, c DATE)'), 'TABLE (A INTEGER, B INTEGER, C DATE)');
  assert.equal(declared('TABLE (a INT, b INT, c INT NOT NULL, PRIMARY KEY (a, b))'), 'TABLE (A INTEGER, B INTEGER, C INTEGER)');
  assert.equal(declared('ROW (a INT, b DATE)'), 'ROW (A INTEGER, B DATE)');
  assert.equal(declared('TABLE LIKE :lt_src'), 'TABLE');
  assert.equal(declared('ROW LIKE :cur'), 'ROW');
  assert.equal(declared('tt_orders'), 'TT_ORDERS');
  assert.deepEqual(parseSqlType('app.tt_orders'), { kind: 'unknown', typeName: 'APP.TT_ORDERS' });
  assert.deepEqual(parseSqlType('LIKE orders.amount'), { kind: 'unknown' });
  assert.deepEqual(parseSqlType('AUTO'), { kind: 'unknown' });
  assert.deepEqual(parseSqlType('INTEGER DEFAULT 1'), { kind: 'unknown' }, 'text after the type');
  assert.deepEqual(parseSqlType('DECIMAL(p, s)'), { kind: 'unknown' });
  assert.deepEqual(parseSqlType('TABLE (id)'), { kind: 'unknown' }, 'a column without a type');
});

// ---------------------------------------------------------------------------
// literals (§6.3)
// ---------------------------------------------------------------------------

test('literals: every form with its value', () => {
  assert.equal(literal('42'), 'INTEGER integer 42');
  assert.equal(literal('-42'), 'INTEGER integer -42');
  assert.equal(literal('+42'), 'INTEGER integer 42');
  assert.equal(literal('- -42'), 'INTEGER integer 42');
  assert.equal(literal('(-4.25)'), 'DECIMAL(3, 2) decimal -4.25');
  assert.equal(literal('.5'), 'DECIMAL(1, 1) decimal .5');
  assert.equal(literal('4.2E1'), 'DECIMAL(2, 0) float 4.2E1');
  assert.equal(literal('1e-3'), 'DECIMAL(3, 3) float 1e-3');
  assert.equal(literal('0x2A'), 'INTEGER hex 0x2A');
  assert.equal(literal("'it''s'"), "VARCHAR(4) string it's");
  assert.equal(literal("''"), 'VARCHAR(1) string ');
  assert.equal(literal("N'größe'"), 'NVARCHAR(5) unicode größe');
  assert.equal(literal("X'00FF1'"), 'VARBINARY(3) binary 00FF1');
  assert.equal(literal("DATE'2024-01-31'"), 'DATE date 2024-01-31');
  assert.equal(literal("time '10:30:00'"), 'TIME time 10:30:00');
  assert.equal(literal("TIMESTAMP'2024-01-31 10:30:00'"), 'SECONDDATE timestamp 2024-01-31 10:30:00');
  assert.equal(literal("TIMESTAMP'2024-01-31 10:30:00.5'"), 'TIMESTAMP timestamp 2024-01-31 10:30:00.5');
  assert.equal(literal('TRUE'), 'BOOLEAN boolean TRUE');
  assert.equal(literal('false'), 'BOOLEAN boolean FALSE');
  assert.equal(literal('UNKNOWN'), 'BOOLEAN boolean UNKNOWN');
  assert.equal(literal('NULL'), 'NULL (no literal)');
  assert.equal(literal("DATE N'2024-01-31'"), 'unknown (no literal)', 'a typed literal takes a plain string');
  assert.equal(literal("-'5'"), 'DECIMAL (no literal)', 'a sign before a string');
});

test('literals: an operation, a function and a cast drop the literal', () => {
  assert.equal(literal('1 + 2'), 'INTEGER (no literal)');
  assert.equal(literal("'a' || 'b'"), 'VARCHAR(2) (no literal)');
  assert.equal(literal('ABS(-5)'), 'INTEGER (no literal)');
  assert.equal(literal('CAST(5 AS INT)'), 'INTEGER (no literal)');
});

// ---------------------------------------------------------------------------
// expressions (§8)
// ---------------------------------------------------------------------------

test('expressions: arithmetic by precision table and data type precedence', () => {
  assert.equal(expr('CAST(1 AS DECIMAL(5, 2)) + CAST(1 AS DECIMAL(10, 4))'), 'DECIMAL(11, 4)');
  assert.equal(expr('CAST(1 AS DECIMAL(5, 2)) - CAST(1 AS DECIMAL(5, 2))'), 'DECIMAL(6, 2)');
  assert.equal(expr('CAST(1 AS DECIMAL(5, 2)) * CAST(1 AS DECIMAL(4, 1))'), 'DECIMAL(9, 3)');
  assert.equal(expr('CAST(1 AS DECIMAL(5, 2)) / CAST(1 AS DECIMAL(4, 1))'), 'DECIMAL(11, 7)');
  assert.equal(expr('CAST(1 AS DECIMAL(5, 0)) / CAST(1 AS DECIMAL(2, 0))'), 'DECIMAL(11, 6)', 'a scale of at least 6');
  assert.equal(expr('CAST(1 AS DECIMAL(30, 2)) * CAST(1 AS DECIMAL(20, 2))'), 'DECIMAL', 'precision above 38');
  assert.equal(expr('CAST(1 AS INT) + CAST(1 AS BIGINT)'), 'BIGINT');
  assert.equal(expr('CAST(1 AS TINYINT) * CAST(1 AS TINYINT)'), 'INTEGER');
  assert.equal(expr('TO_DOUBLE(1) / CAST(2 AS INT)'), 'DOUBLE');
  assert.equal(expr('CAST(1 AS INT) + CAST(1 AS DECIMAL(5, 2))'), 'DECIMAL(13, 2)', 'an INTEGER counts with 10 digits');
  assert.equal(expr('CAST(1 AS INT) + 1'), 'INTEGER');
  // SMALLDECIMAL wins over DECIMAL(p,s) in the Platform list, loses in the Cloud list.
  const mixed = 'CAST(1 AS SMALLDECIMAL) + CAST(1 AS DECIMAL(5, 2))';
  assert.equal(expr(mixed, { platforms: ['hdi'] }), 'SMALLDECIMAL');
  assert.equal(expr(mixed, { platforms: ['cloud'] }), 'numeric');
  assert.equal(expr(mixed), 'SMALLDECIMAL', 'SAP HANA Cloud is not the only target');
  assert.equal(expr('1 + 2 * 3'), 'INTEGER');
  assert.equal(expr('CAST(1 AS INT) % 2'), 'unknown');
  assert.equal(expr("'5' + 1"), 'INTEGER');
  assert.equal(expr('CURRENT_DATE + 1'), 'unknown');
});

test('expressions: concatenation of strings and arrays', () => {
  assert.equal(expr("'a' || 'b'"), 'VARCHAR(2)');
  assert.equal(expr("'a' || N'b'"), 'NVARCHAR(2)');
  assert.equal(expr("CAST('a' AS ALPHANUM(3)) || 'b'"), 'VARCHAR(4)');
  assert.equal(expr("1 || 'b'"), 'VARCHAR(2)');
  assert.equal(expr('ARRAY(1, 2) || ARRAY(3)'), 'INTEGER ARRAY');
  assert.equal(expr("'a' || CAST(1 AS INT) + 2"), 'VARCHAR(12)', '|| binds weaker than +');
});

test('expressions: CAST, CASE, ARRAY, NEW and parentheses', () => {
  assert.equal(expr('CAST(:x AS NVARCHAR(10))'), 'NVARCHAR(10)');
  assert.equal(expr('CAST(:x AS tt_orders)'), 'TT_ORDERS');
  assert.equal(expr("CASE WHEN :a > 1 THEN 'Y' ELSE 'N' END"), 'VARCHAR(1)');
  assert.equal(expr("CASE :a WHEN 1 THEN 'one' WHEN 2 THEN 'two' END"), 'VARCHAR(3)');
  assert.equal(expr("CASE :a WHEN 1 THEN 'one' WHEN 3 THEN 'three' END"), 'VARCHAR(5)', 'the longest one');
  assert.equal(expr("CASE WHEN :a > 1 THEN 'a' ELSE N'bb' END"), 'NVARCHAR(2)');
  assert.equal(expr("CASE WHEN :a > 1 THEN 1 ELSE 'x' END"), 'unknown');
  assert.equal(expr('CASE WHEN :a > 1 THEN NULL ELSE 2.5 END'), 'DECIMAL(2, 1)');
  assert.equal(expr('CASE WHEN :a > 1 THEN NULL END'), 'NULL');
  assert.equal(expr("CASE WHEN :a > 1 THEN CASE WHEN :b = 1 THEN 'x' ELSE 'y' END ELSE 'z' END"), 'VARCHAR(1)');
  assert.equal(expr('CASE WHEN :a > 1 THEN :a END'), 'unknown', 'a result of unknown type');
  assert.equal(expr("ARRAY('a', 'b')"), 'VARCHAR ARRAY', 'an element has no certain length');
  assert.equal(expr('ARRAY(1, 2.5)'), 'DECIMAL ARRAY', 'the floating DECIMAL');
  assert.equal(expr('ARRAY(1, 2147483648)'), 'BIGINT ARRAY');
  assert.equal(expr('ARRAY(SELECT id FROM t)'), 'unknown ARRAY');
  assert.equal(expr('NEW ST_Point(1, 2)'), 'ST_POINT');
  assert.equal(expr('((CAST(1 AS INT)))'), 'INTEGER');
  assert.equal(expr('(SELECT MAX(id) FROM t)'), 'unknown');
});

test('expressions: built-in functions by their catalog return type', () => {
  assert.equal(expr("LENGTH('abc')"), 'INTEGER');
  assert.equal(expr('CURRENT_DATE'), 'DATE', 'called without parentheses');
  assert.equal(expr('CURRENT_TIMESTAMP'), 'TIMESTAMP');
  assert.equal(expr('current_timestamp(3)'), 'TIMESTAMP');
  assert.equal(expr("ADD_DAYS(DATE'2024-01-31', 1)"), 'DATE', 'type of <date>');
  assert.equal(expr("UPPER(N'abc')"), 'NVARCHAR', 'type of <string>, no length');
  assert.equal(expr("SUBSTRING('abcdef', 1, 3)"), 'VARCHAR');
  assert.equal(expr('MEMBER_AT(ARRAY(1.5, 2.5), 1)'), 'DECIMAL', 'element type of <array_or_vector>');
  assert.equal(expr('MEMBER_AT(1, 1)'), 'unknown');
  assert.equal(expr('COUNT(*) OVER (PARTITION BY a)'), 'BIGINT');
  assert.equal(expr('UNNEST(:la)'), 'TABLE');
  assert.equal(expr('SUM(:a)'), 'unknown', 'an input of unknown type');
    assert.equal(expr('my_func(1)'), 'unknown');
  assert.equal(expr('app.my_func(1)'), 'unknown');
  assert.equal(expr("SQLSCRIPT_STRING:SPLIT_TO_TABLE('a,b', ',')"), 'unknown');
  assert.equal(expr('LENGTH'), 'unknown', 'a function that takes arguments, without them');
});

test('expressions: the result of a function takes the type of an argument only when it is certain', () => {
  // converted first
  for (const text of ["ADD_DAYS('2024-01-31', 1)", 'LEFT(CURRENT_DATE, 4)', 'UPPER(TO_INTEGER(1))', "ABS('5')", "UPPER(ARRAY(N'a'))"]) {
    assert.equal(expr(text), 'unknown', text);
  }
  assert.equal(expr('ADD_MONTHS(CURRENT_TIMESTAMP, 1)'), 'TIMESTAMP');
  assert.equal(expr('BITAND(TO_INTEGER(1), 2)'), 'INTEGER');
  // a length or dimension may change, a precision does not
  assert.equal(expr("LPAD(CAST('a' AS NVARCHAR(3)), 10)"), 'NVARCHAR');
  assert.equal(expr('SUBVECTOR(CAST(:a AS REAL_VECTOR(3)), 1, 2)'), 'REAL_VECTOR');
  assert.equal(expr('ABS(CAST(1 AS DECIMAL(5, 2)))'), 'DECIMAL(5, 2)');
  // an optional group before the argument
  assert.equal(expr('MAX(TO_DATE(:a))'), 'DATE');
  assert.equal(expr('MIN(TO_DATE(:a)) OVER (PARTITION BY :b)'), 'DATE');
  assert.equal(expr('MAX(DISTINCT TO_DATE(:a))'), 'DATE');
  assert.equal(expr('min(all TO_DATE(:a))'), 'DATE');
  assert.equal(expr('MAX(DISTINCT)'), 'unknown');
  assert.equal(expr('ABS(DISTINCT TO_INTEGER(1))'), 'unknown', 'no DISTINCT in the signature');
  assert.equal(expr("TRIM(N'a')"), 'NVARCHAR');
  assert.equal(expr("TRIM(LEADING 'x' FROM N'a')"), 'unknown');
  // one of several values
  assert.equal(expr("MAP(1, 2, N'a')"), 'NVARCHAR(1)');
  assert.equal(expr("MAP(1, 2, N'a', 'bcd')"), 'NVARCHAR(3)');
  assert.equal(expr("MAP(1, 2, N'a', 3, N'bc', :a)"), 'unknown');
});

test('expressions: aggregate functions by the type of their input', () => {
  const inputs = ['TINYINT', 'SMALLINT', 'INTEGER', 'BIGINT', 'DECIMAL(10, 2)', 'DECIMAL(18, 2)', 'DECIMAL(19, 2)', 'DECIMAL(29, 2)', 'DECIMAL', 'REAL', 'DOUBLE'];
  const results = (name: string): string[] => inputs.map((type) => expr(`${name}(CAST(:a AS ${type}))`));
  const wide = ['DECIMAL(18, 2)', 'DECIMAL(18, 2)', 'DECIMAL(28, 2)', 'DECIMAL(38, 2)', 'DECIMAL', 'REAL', 'DOUBLE'];
  const means = ['DECIMAL(9, 6)', 'DECIMAL(11, 6)', 'DECIMAL(16, 6)', 'DECIMAL(25, 6)'];
  assert.deepEqual(results('SUM'), ['INTEGER', 'INTEGER', 'INTEGER', 'BIGINT', ...wide]);
  assert.deepEqual(results('AVG'), [...means, ...inputs.slice(4)]);
  for (const name of ['STDDEV', 'STDDEV_POP', 'STDDEV_SAMP', 'VAR', 'VAR_POP', 'VAR_SAMP']) assert.deepEqual(results(name), [...means, ...wide], name);

  assert.equal(expr('SUM(DISTINCT CAST(:a AS DECIMAL(10, 2)))'), 'DECIMAL(18, 2)');
  assert.equal(expr('SUM(1)'), 'INTEGER');
  assert.equal(expr('SUM(1.5)'), 'DECIMAL(18, 1)');
  assert.equal(expr('SUM(TO_INTEGER(:a) + 1)'), 'INTEGER');
  assert.equal(expr('SUM(ALL TO_INTEGER(:a))'), 'INTEGER');
  assert.equal(expr('SUM(TO_INTEGER(:a)) OVER (PARTITION BY :b)'), 'INTEGER');
  assert.equal(expr('SUM(CAST(:a AS FLOAT))'), 'DOUBLE', 'a synonym');
  assert.equal(expr('SUM(CAST(:a AS DECIMAL(5)))'), 'DECIMAL(18, 0)', 'without a scale');
  // no row in the guides, or no certain input type
  for (const text of ['SUM(CAST(:a AS SMALLDECIMAL))', "SUM('5')", 'AVG(CAST(:a AS NVARCHAR(5)))', 'SUM(TO_DATE(:a))', 'SUM(NULL)', 'STDDEV_POP(DISTINCT TO_INTEGER(:a))']) {
    assert.equal(expr(text), 'unknown', text);
  }
});

test('expressions: IFNULL has the type of higher precedence', () => {
  assert.equal(expr("IFNULL(CAST(NULL AS DATE), '2024-01-31')"), 'DATE');
  assert.equal(expr("IFNULL('2024-01-31', CURRENT_TIMESTAMP)"), 'TIMESTAMP');
  assert.equal(expr('IFNULL(TO_INTEGER(1), TO_DOUBLE(1))'), 'DOUBLE');
  assert.equal(expr('IFNULL(CAST(1 AS DECIMAL(5, 2)), CAST(1 AS DECIMAL(5, 2)))'), 'DECIMAL(5, 2)');
  assert.equal(expr('IFNULL(TO_INTEGER(1), CAST(1 AS DECIMAL(5, 2)))'), 'DECIMAL(12, 2)');
  assert.equal(expr('IFNULL(TO_INTEGER(1), 1)'), 'INTEGER');
  assert.equal(expr('IFNULL(TO_INTEGER(1), NULL)'), 'INTEGER');
  assert.equal(expr('IFNULL(NULL, NULL)'), 'NULL');
  assert.equal(expr('IFNULL(TO_INTEGER(1), :a)'), 'unknown');
  assert.equal(expr("IFNULL('a', N'b')", { platforms: ['hdi'] }), 'NVARCHAR(1)');
});

test('expressions: conditions and unknown operands are unknown', () => {
  for (const text of ['1 = 1', ':a > 1 AND :b < 2', ':a IS NULL', 'NOT :a', ':a BETWEEN 1 AND 2', ":a LIKE 'x%'", ':a IN (1, 2)', 'EXISTS (SELECT 1 FROM t)']) {
    assert.equal(expr(text), 'unknown', text);
  }
  for (const text of ['amount', 'o.amount', '::ROWCOUNT', '?', ':unknown_var', 'amount + 1', ':x[1]', '', '(', '1 +', 'CAST(1)']) {
    assert.equal(expr(text), 'unknown', text);
  }
});

// ---------------------------------------------------------------------------
// symbols
// ---------------------------------------------------------------------------

const ROUTINE = `CREATE PROCEDURE p_types (
  IN iv_rate DECIMAL(5, 2),
  IN it_orders TABLE (id INT, amount DECIMAL(15, 2), placed DATE) SEARCH KEY (id),
  IN ia_codes NVARCHAR(3) ARRAY,
  IN iv_typed app.tt_orders,
  OUT ev_total DOUBLE)
AS
  lv_header INT = 1;
BEGIN
  DECLARE lv_qty INT = 5;
  DECLARE lv_price DECIMAL(10, 2) = 25;
  DECLARE lv_auto AUTO = :iv_rate * :lv_price;
  DECLARE lv_text NVARCHAR(50) = 'Qty ' || :ia_codes[1];
  DECLARE lv_flag VARCHAR(1) = CASE WHEN :lv_qty > 3 THEN 'Y' ELSE 'N' END;
  DECLARE lv_day DATE = ADD_DAYS(CURRENT_DATE, :lv_qty);
  DECLARE lv_sum BIGINT = :lv_qty + 1;
  DECLARE lv_mixed DOUBLE = :lv_qty * TO_DOUBLE(:lv_price);
  DECLARE lr_row ROW (id INT, note NVARCHAR(20));
  DECLARE CURSOR c_orders FOR SELECT id FROM orders;
  DECLARE e_bad CONDITION FOR SQL_ERROR_CODE 10001;
  lt_copy = SELECT * FROM :it_orders;
  FOR i IN 1 .. 3 DO
    lv_qty = :i;
  END FOR;
  lv_qty = :it_orders.amount[1] + :lr_row.id + lv_header;
  ev_total = :lv_mixed;
END;`;

test('symbol typer: declared types of every symbol kind', () => {
  const table = resolveSqlScriptSymbols(ROUTINE);
  const typer = createSqlScriptTyper(table);
  const types = Object.fromEntries(table.symbols.map((s) => [s.name, fmt(typer.typeOfSymbol(s))]));
  assert.deepEqual(types, {
    IV_RATE: 'DECIMAL(5, 2)',
    IT_ORDERS: 'TABLE (ID INTEGER, AMOUNT DECIMAL(15, 2), PLACED DATE)',
    IA_CODES: 'NVARCHAR(3) ARRAY',
    IV_TYPED: 'APP.TT_ORDERS',
    EV_TOTAL: 'DOUBLE',
    LV_HEADER: 'INTEGER',
    LV_QTY: 'INTEGER',
    LV_PRICE: 'DECIMAL(10, 2)',
    LV_AUTO: 'DECIMAL',
    LV_TEXT: 'NVARCHAR(50)',
    LV_FLAG: 'VARCHAR(1)',
    LV_DAY: 'DATE',
    LV_SUM: 'BIGINT',
    LV_MIXED: 'DOUBLE',
    LR_ROW: 'ROW (ID INTEGER, NOTE NVARCHAR(20))',
    C_ORDERS: 'CURSOR',
    E_BAD: 'unknown',
    LT_COPY: 'TABLE',
    I: 'unknown',
  });
  const typed = table.symbols.find((s) => s.name === 'IV_TYPED')!;
  assert.deepEqual(typer.typeOfSymbol(typed), { kind: 'unknown', typeName: 'APP.TT_ORDERS' });
});

test('symbol typer: the initializers of the type-rules.md §8.6 example', () => {
  const table = resolveSqlScriptSymbols(ROUTINE);
  const typer = createSqlScriptTyper(table);
  const init = (name: string): string => {
    const s = table.symbols.find((x) => x.name === name)!;
    return fmt(typer.typeOfRange(s.detail.initializer!.value.start, s.detail.initializer!.value.end));
  };
  assert.equal(init('LV_QTY'), 'INTEGER');
  assert.equal(init('LV_AUTO'), 'DECIMAL(15, 4)');
  assert.equal(init('LV_TEXT'), 'NVARCHAR(7)');
  assert.equal(init('LV_FLAG'), 'VARCHAR(1)');
  assert.equal(init('LV_DAY'), 'DATE');
  assert.equal(init('LV_SUM'), 'INTEGER');
  assert.equal(init('LV_MIXED'), 'DOUBLE');
  const lit = typer.typeOfRange(...span(ROUTINE, 'lv_price DECIMAL(10, 2) = ', '25'));
  assert.equal(lit.kind === 'scalar' && lit.literal?.value, '25');
});

/** Offsets of `what`, found after `after`. */
function span(text: string, after: string, what: string): [number, number] {
  const start = text.indexOf(what, text.indexOf(after) + after.length);
  return [start, start + what.length];
}

test('symbol typer: element, cell and field access, bare names and the loop variable', () => {
  const table = resolveSqlScriptSymbols(ROUTINE);
  const typer = createSqlScriptTyper(table);
  assert.equal(fmt(typer.typeOfRange(...span(ROUTINE, "'Qty ' || ", ':ia_codes[1]'))), 'NVARCHAR(3)');
  assert.equal(fmt(typer.typeOfRange(...span(ROUTINE, 'lv_qty = ', ':it_orders.amount[1]'))), 'DECIMAL(15, 2)');
  assert.equal(fmt(typer.typeOfRange(...span(ROUTINE, '[1] + ', ':lr_row.id'))), 'INTEGER');
  assert.equal(fmt(typer.typeOfRange(...span(ROUTINE, ':lr_row.id + ', 'lv_header'))), 'INTEGER', 'a bare name the resolver links');
  assert.equal(fmt(typer.typeOfRange(...span(ROUTINE, 'lv_qty = ', ':it_orders.amount[1] + :lr_row.id'))), 'DECIMAL(16, 2)');
  assert.equal(fmt(typer.typeOfRange(...span(ROUTINE, 'lv_qty = ', ':i'))), 'unknown', 'the loop variable');
  assert.equal(fmt(typer.typeOfRange(...span(ROUTINE, 'FROM ', ':it_orders'))), 'TABLE (ID INTEGER, AMOUNT DECIMAL(15, 2), PLACED DATE)');
  // A column of a table variable without an index is no value; a column name of no table is unknown.
  const extra = 'DO BEGIN DECLARE lt TABLE (c INT); DECLARE la INT ARRAY; DECLARE x INT = :lt.c; DECLARE y INT = :lt.d[1]; DECLARE z INT = :la[1][2]; END;';
  const t2 = resolveSqlScriptSymbols(extra);
  const typer2 = createSqlScriptTyper(t2);
  for (const name of ['X', 'Y', 'Z']) {
    const s = t2.symbols.find((x) => x.name === name)!;
    assert.equal(fmt(typer2.typeOfRange(s.detail.initializer!.value.start, s.detail.initializer!.value.end)), 'unknown', name);
  }
});

test('symbol typer: AUTO of an AUTO, and an AUTO that reads itself, stay finite', () => {
  const text = 'DO BEGIN DECLARE a AUTO = 1.5; DECLARE b AUTO = :a; DECLARE c AUTO = :c + 1; DECLARE d AUTO = CAST(:a AS INT); END;';
  const table = resolveSqlScriptSymbols(text);
  const typer = createSqlScriptTyper(table);
  const types = Object.fromEntries(table.symbols.map((s) => [s.name, typer.typeOfSymbol(s)]));
  assert.deepEqual(types.A, { kind: 'scalar', family: 'numeric', name: 'DECIMAL' }, 'a variable keeps no literal, and AUTO no digits');
  assert.deepEqual(types.B, { kind: 'scalar', family: 'numeric', name: 'DECIMAL' });
  const cloud = createSqlScriptTyper(table, ['cloud']);
  assert.deepEqual(cloud.typeOfSymbol(table.symbols[0]), { kind: 'scalar', family: 'numeric' });
  assert.equal(fmt(types.C), 'unknown');
  assert.equal(fmt(types.D), 'INTEGER');
});

// ---------------------------------------------------------------------------
// conversions (§7.3)
// ---------------------------------------------------------------------------

test('conversions: lookup by platform, synonyms and same types', () => {
  assert.equal(mode('VARCHAR(5)', 'INTEGER', 'hdi'), 'check');
  assert.equal(mode('INTEGER', 'BIGINT', 'cloud'), 'ok');
  assert.equal(mode('INT', 'INTEGER', 'xsc'), 'same');
  assert.equal(mode('VARCHAR(3)', 'VARCHAR(10)', 'xsc'), 'same', 'lengths are checked by the rules');
  assert.equal(mode('VARCHAR(3)', 'NVARCHAR(10)', 'xsc'), 'ok');
  assert.equal(mode('VARCHAR(3)', 'NVARCHAR(10)', 'cloud'), 'same', 'VARCHAR is NVARCHAR in SAP HANA Cloud');
  assert.equal(mode('DATE', 'TIME', 'cloud'), 'none');
  assert.equal(mode('TIMESTAMP', 'DATE', 'hdi'), 'truncate');
  assert.equal(mode('TIME', 'TIMESTAMP', 'hdi'), 'none');
  assert.equal(mode('TIME', 'TIMESTAMP', 'cloud'), 'explicit');
  assert.equal(mode('CLOB', 'NCLOB', 'xsc'), 'variable');
  assert.equal(mode('CLOB', 'NCLOB', 'cloud'), 'same');
  assert.equal(mode('NCLOB', 'NVARCHAR(10)', 'cloud'), 'check');
  assert.equal(mode('DECIMAL(5, 2)', 'DECIMAL(3, 1)', 'xsc'), 'check');
  assert.equal(mode('DECIMAL', 'DECIMAL(3, 1)', 'xsc'), 'check');
  assert.equal(mode('DECIMAL', 'DECIMAL', 'xsc'), 'same');
  assert.equal(mode('VARBINARY(10)', 'NVARCHAR(10)', 'xsc'), 'check');
  assert.equal(mode('ST_POINT', 'NVARCHAR(100)', 'xsc'), 'explicit');
  assert.equal(mode('ST_POINT', 'NVARCHAR(100)', 'cloud'), undefined);
  assert.equal(mode('INTEGER ARRAY', 'REAL_VECTOR', 'cloud'), 'check');
  assert.equal(mode('REAL_VECTOR(3)', 'NVARCHAR', 'xsc'), undefined, 'no vector types outside SAP HANA Cloud');
});

test('conversions: unknown types and pairs are undefined, NULL converts', () => {
  assert.equal(mode('tt_orders', 'INTEGER', 'hdi'), undefined);
  assert.equal(mode('INTEGER', 'TABLE (a INT)', 'hdi'), undefined);
  // the guides have no answer, and 2.0 SPS 08 does
  assert.equal(mode('BOOLEAN', 'INTEGER', 'hdi'), 'explicit');
  assert.equal(mode('INTEGER', 'DATE', 'xsc'), 'explicit');
  assert.equal(mode('DATE', 'INTEGER', 'hdi'), 'none');
  assert.equal(mode('CLOB', 'INTEGER', 'hdi'), 'variable');
  for (const to of ['BOOLEAN', 'DATE']) assert.equal(mode('INTEGER', to, 'cloud'), undefined, 'not known for SAP HANA Cloud');
  assert.equal(conversionMode(typeOfExpressionText('1'), parseSqlType('INTEGER'), 'hdi'), 'same');
  assert.equal(conversionMode(typeOfExpressionText('1', { platforms: ['cloud'] }), parseSqlType('INTEGER'), 'cloud'), undefined, 'a number literal has no name');
  assert.equal(conversionMode(typeOfExpressionText('NULL'), parseSqlType('DATE'), 'hdi'), 'ok');
  assert.equal(conversionMode(typeOfExpressionText('NULL'), parseSqlType('tt'), 'hdi'), undefined);
  assert.equal(conversionMode(typeOfExpressionText("'x'"), parseSqlType('DATE'), 'cloud'), 'check');
});

// ---------------------------------------------------------------------------
// no diagnostics yet
// ---------------------------------------------------------------------------

test('type model: no rule reports on it yet', () => {
  const ids = analyzeDocument({ languageId: 'hanasql', text: ROUTINE, options: {} }).map((d) => d.ruleId);
  assert.ok(!ids.some((id) => /^HANA-LINT-4(0[7-9]|[1-9]\d)$/.test(id)), ids.join(', '));
});
