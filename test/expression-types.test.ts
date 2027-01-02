/**
 * Tests for the types that SAP HANA 2.0 SPS 08 gives to literals, calculations, `||`, `CASE` and the functions that
 * return one of their arguments. Spec: docs/specs/diagnostics/type-rules.md §6.3, §8.3-§8.5. Every expectation is the
 * answer of a system (test/live/sql-probes.ts asks one again).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PlatformId } from '../src/analyzer/target-platforms';
import { formatSqlType, parseSqlType, typeOfExpressionText } from '../src/analyzer/sqlscript-types';

/** The columns that the expressions read: the name says the type. */
const COLUMNS: Readonly<Record<string, string>> = {
  TI: 'TINYINT', SI: 'SMALLINT', INT: 'INTEGER', BI: 'BIGINT', DEC: 'DECIMAL', D52: 'DECIMAL(5, 2)', D152: 'DECIMAL(15, 2)', D22: 'DECIMAL(2, 2)', D382: 'DECIMAL(38, 2)',
  SD: 'SMALLDECIMAL', RE: 'REAL', DBL: 'DOUBLE', V5: 'VARCHAR(5)', N7: 'NVARCHAR(7)', V5000: 'VARCHAR(5000)', AN: 'ALPHANUM(4)', ST: 'SHORTTEXT(10)', VB: 'VARBINARY(6)', CL: 'CLOB',
  DA: 'DATE', TM: 'TIME', SE: 'SECONDDATE', TS: 'TIMESTAMP', BO: 'BOOLEAN', PT: 'ST_POINT', GE: 'ST_GEOMETRY',
};
const typeIn = (text: string, platforms: readonly PlatformId[]): string =>
  formatSqlType(typeOfExpressionText(text, { platforms, column: (tok) => (COLUMNS[tok.text] ? parseSqlType(COLUMNS[tok.text]) : undefined) }));

/** Each line: an expression, and its type on 2.0 SPS 08. */
function check(rows: readonly (readonly [string, string])[]): void {
  for (const [text, type] of rows) assert.equal(typeIn(text, ['hdi']), type, text);
}

test('literals: numbers', () => {
  check([
    ['0', 'INTEGER'], ['2147483647', 'INTEGER'], ['-2147483648', 'INTEGER'], ['2147483648', 'BIGINT'], ['-2147483649', 'BIGINT'],
    ['9223372036854775807', 'BIGINT'], ['-9223372036854775808', 'BIGINT'], ['9223372036854775808', 'DECIMAL(19, 0)'],
    ['12345678901234567890', 'DECIMAL(20, 0)'], ['1'.repeat(38), 'DECIMAL(38, 0)'], ['1'.repeat(39), 'DECIMAL'],
    ['1.5', 'DECIMAL(2, 1)'], ['-1.5', 'DECIMAL(2, 1)'], ['1.10', 'DECIMAL(3, 2)'], ['0.05', 'DECIMAL(2, 2)'], ['.5', 'DECIMAL(1, 1)'], ['00.50', 'DECIMAL(2, 2)'],
    ['1.', 'DECIMAL(1, 0)'], ['0.0', 'DECIMAL(1, 1)'], ['1E2', 'DECIMAL(3, 0)'], ['1E-3', 'DECIMAL(3, 3)'], ['4.2E1', 'DECIMAL(2, 0)'], ['1E40', 'DECIMAL'],
    ['0x2A', 'INTEGER'], ['0xFFFFFFFFFF', 'BIGINT'],
  ]);
});

test('literals: strings, dates and NULL', () => {
  check([
    ["''", 'VARCHAR(1)'], ["'abc'", 'VARCHAR(3)'], ["N'abc'", 'NVARCHAR(3)'], ["X''", 'VARBINARY(1)'], ["X'00FF'", 'VARBINARY(2)'],
    ["DATE'2024-01-31'", 'DATE'], ["TIME'10:00:00'", 'TIME'], ["TIMESTAMP'2024-01-31 10:00:00'", 'SECONDDATE'], ["TIMESTAMP'2024-01-31 10:00:00.1'", 'TIMESTAMP'],
    ['TRUE', 'BOOLEAN'], ['NULL', 'NULL'],
  ]);
});

test('calculations: integers', () => {
  check([
    ['TI + TI', 'INTEGER'], ['SI * SI', 'INTEGER'], ['INT + INT', 'INTEGER'], ['INT - BI', 'BIGINT'], ['BI * BI', 'BIGINT'],
    ['TI / TI', 'DECIMAL(9, 6)'], ['SI / SI', 'DECIMAL(11, 6)'], ['INT / INT', 'DECIMAL(16, 6)'], ['INT / BI', 'DECIMAL(25, 6)'],
    ['INT / 2', 'DECIMAL(16, 6)'], ['TI / 2', 'DECIMAL(9, 6)'], ['1 / 3', 'DECIMAL(7, 6)'],
    // two constants are worked out at once
    ['1 + 1', 'INTEGER'], ['2147483647 + 1', 'DECIMAL'], ['100000 * 100000', 'BIGINT'], ['3000000000 + 1', 'BIGINT'],
  ]);
});

test('calculations: DECIMAL, with the digits of an integer', () => {
  check([
    ['D52 + D152', 'DECIMAL(16, 2)'], ['D52 - D52', 'DECIMAL(6, 2)'], ['D52 * D152', 'DECIMAL(20, 4)'], ['D52 / D152', 'DECIMAL(23, 18)'],
    ['D52 * TI', 'DECIMAL(8, 2)'], ['D52 * SI', 'DECIMAL(10, 2)'], ['D52 * INT', 'DECIMAL(15, 2)'], ['D52 * BI', 'DECIMAL(24, 2)'],
    ['D52 * 100', 'DECIMAL(8, 2)'], ['D52 * 007', 'DECIMAL(6, 2)'], ['D52 * 1.19', 'DECIMAL(8, 4)'], ['INT * 1.5', 'DECIMAL(12, 1)'],
    ['D52 + INT', 'DECIMAL(13, 2)'], ['D52 / 100', 'DECIMAL(9, 6)'],
    // the result of integers has fewer digits than its type
    ['(TI + 1) * D52', 'DECIMAL(9, 2)'],
    // more than 38 digits
    ['D382 * D52', 'DECIMAL'], ['D382 + 1', 'DECIMAL'],
  ]);
});

test('calculations: other numbers, strings and NULL', () => {
  check([
    ['INT + DEC', 'DECIMAL'], ['D52 + DEC', 'DECIMAL'], ['D52 + SD', 'SMALLDECIMAL'], ['INT * RE', 'REAL'], ['D52 * RE', 'REAL'], ['INT * DBL', 'DOUBLE'], ['RE + DBL', 'DOUBLE'], ['DEC * DBL', 'DOUBLE'],
    ['V5 + 1', 'INTEGER'], ['V5 + BI', 'BIGINT'], ['V5 * D52', 'DECIMAL'], ['V5 + DBL', 'DOUBLE'], ['V5 / INT', 'DECIMAL'], ['V5 + N7', 'DECIMAL'],
    ["INT + '5'", 'INTEGER'], ["D52 * '12.5'", 'DECIMAL(8, 3)'],
    ['INT + NULL', 'INTEGER'], ['D52 + NULL', 'DECIMAL(6, 2)'],
    ['-TI', 'INTEGER'], ['-INT', 'INTEGER'], ['-D52', 'DECIMAL(5, 2)'], ['-V5', 'DECIMAL'], ['+TI', 'TINYINT'], ['+V5', 'VARCHAR(5)'],
  ]);
});

test('calculations: a date, a time, a BOOLEAN, ALPHANUM, VARBINARY and a geometry give no number', () => {
  for (const name of ['DA', 'TM', 'SE', 'TS', 'BO', 'AN', 'VB', 'PT']) {
    for (const text of [`${name} + 1`, `1 * ${name}`, `${name} - ${name}`, `${name} / NULL`, `-${name}`]) assert.equal(typeIn(text, ['hdi']), 'unknown', text);
  }
});

test('concatenation: the lengths add up', () => {
  check([
    ['V5 || V5', 'VARCHAR(10)'], ['V5 || N7', 'NVARCHAR(12)'], ['N7 || N7', 'NVARCHAR(14)'], ["V5 || '-' || N7", 'NVARCHAR(13)'], ['V5000 || V5', 'VARCHAR(5000)'],
    ['V5 || AN', 'VARCHAR(9)'], ['V5 || ST', 'NVARCHAR'], ['V5 || VB', 'VARCHAR(17)'], ['V5 || NULL', 'VARCHAR(6)'], ["V5 || ''", 'VARCHAR(5)'],
    ['V5 || TI', 'VARCHAR(8)'], ['V5 || SI', 'VARCHAR(11)'], ['V5 || INT', 'VARCHAR(16)'], ['V5 || BI', 'VARCHAR(25)'], ['V5 || D52', 'VARCHAR(12)'], ['V5 || D22', 'VARCHAR(10)'],
    ['V5 || DEC', 'VARCHAR(47)'], ['V5 || SD', 'VARCHAR(26)'], ['V5 || RE', 'VARCHAR(19)'], ['V5 || DBL', 'VARCHAR(29)'], ['V5 || BO', 'VARCHAR(12)'],
    ['V5 || DA', 'VARCHAR(15)'], ['V5 || TM', 'VARCHAR(13)'], ['V5 || SE', 'VARCHAR(24)'], ['V5 || TS', 'VARCHAR(32)'],
    ['V5 || 7', 'VARCHAR(6)'], ['V5 || -7', 'VARCHAR(7)'], ['V5 || 001', 'VARCHAR(8)'],
    ['V5 || PT', 'unknown'],
  ]);
});

test('CASE: the type of all its results', () => {
  const rows: readonly (readonly [string, string])[] = [
    ['TI, SI', 'SMALLINT'], ['TI, BI', 'BIGINT'], ['INT, 1', 'INTEGER'], ['1, 2147483648', 'BIGINT'],
    ['D52, D152', 'DECIMAL(15, 2)'], ['D52, INT', 'DECIMAL(12, 2)'], ['D52, 0', 'DECIMAL(5, 2)'], ['1, 2.55', 'DECIMAL(3, 2)'], ['1000, 2.55', 'DECIMAL(6, 2)'],
    ['D52, DEC', 'DECIMAL'], ['D52, SD', 'SMALLDECIMAL'], ['D52, RE', 'REAL'], ['INT, DBL', 'DOUBLE'],
    ['V5, V5', 'VARCHAR(5)'], ["'a', 'bcd'", 'VARCHAR(3)'], ['V5, N7', 'NVARCHAR(7)'], ["N7, 'abcdefghi'", 'NVARCHAR(9)'], ['V5, ST', 'NVARCHAR'],
    ['V5, INT', 'INTEGER'], ['V5, D52', 'DECIMAL'], ["'1.25', D52", 'DECIMAL(5, 2)'], ['V5, DBL', 'DOUBLE'], ['V5, DA', 'DATE'], ['N7, TS', 'TIMESTAMP'], ['V5, TM', 'TIME'],
    ['V5, BO', 'VARCHAR(7)'], ['V5, VB', 'VARCHAR(12)'], ['N7, AN', 'ALPHANUM(7)'],
    ['DA, SE', 'SECONDDATE'], ['DA, TS', 'TIMESTAMP'], ['SE, TS', 'TIMESTAMP'], ['TM, TS', 'TIME'],
    ['BO, BO', 'BOOLEAN'], ['VB, VB', 'VARBINARY(6)'], ['AN, AN', 'ALPHANUM(4)'], ['PT, PT', 'ST_POINT'], ['PT, GE', 'ST_GEOMETRY'],
    ['INT, NULL', 'INTEGER'], ['NULL, V5', 'VARCHAR(5)'], ['D22, NULL', 'DECIMAL(3, 2)'], ['NULL, NULL', 'NULL'],
    // the strings make one of several groups
    ['V5, INT, DA', 'VARCHAR(11)'],
    // error 266
    ['DA, 1', 'unknown'], ['BO, 1', 'unknown'], ['DA, TM', 'unknown'], ['AN, INT', 'unknown'], ['VB, INT', 'unknown'], ['PT, V5', 'unknown'],
  ];
  for (const [list, type] of rows) {
    const values = list.split(', ');
    const text = `CASE ${values.slice(0, -1).map((v, i) => `WHEN INT = ${i} THEN ${v}`).join(' ')} ELSE ${values[values.length - 1]} END`;
    assert.equal(typeIn(text, ['hdi']), type, text);
  }
});

test('functions that return one of their arguments', () => {
  check([
    ['COALESCE(D52, 0)', 'DECIMAL(5, 2)'], ['IFNULL(V5, N7)', 'NVARCHAR(7)'], ["COALESCE(V5, '')", 'VARCHAR(5)'], ['COALESCE(INT, D52, BI)', 'DECIMAL(21, 2)'],
    ["COALESCE(D52, '1.5')", 'DECIMAL'], ["IFNULL(D52, '1.5')", 'DECIMAL(5, 2)'], ['COALESCE(TM, TS)', 'unknown'],
    ['GREATEST(D52, INT)', 'DECIMAL(12, 2)'], ['LEAST(DA, TS)', 'TIMESTAMP'], ['GREATEST(BO, BO)', 'unknown'],
    // without ELSE or a default, the value may be NULL
    ['CASE WHEN INT = 1 THEN .25 END', 'DECIMAL(3, 2)'], ['CASE WHEN INT = 1 THEN .25 ELSE .5 END', 'DECIMAL(2, 2)'], ['CASE INT WHEN 1 THEN D22 WHEN 2 THEN .5 END', 'DECIMAL(3, 2)'], ['CASE WHEN INT = 1 THEN D52 END', 'DECIMAL(5, 2)'], ['CASE WHEN INT = 1 THEN TI END', 'TINYINT'],
    ['MAP(INT, 1, .25)', 'DECIMAL(3, 2)'], ['MAP(INT, 1, .25, 2, .5)', 'DECIMAL(3, 2)'], ['MAP(INT, 1, .25, .5)', 'DECIMAL(2, 2)'],
    ["MAP(INT, 1, 'one', 2, 'three', 'x')", 'VARCHAR(5)'], ['MAP(INT, DA, 1, TS, 2.5)', 'DECIMAL(2, 1)'], ['MAP(INT, 1, TM, TS)', 'TIME'],
    ['NULLIF(INT, 0)', 'INTEGER'], ['NULLIF(TI, SI)', 'INTEGER'], ['NULLIF(D52, 0)', 'DECIMAL(5, 2)'], ["NULLIF(V5, 'abcdefgh')", 'VARCHAR(5)'], ['NULLIF(ST, V5)', 'unknown'],
  ]);
});

test('functions that calculate, and those whose guide says another type', () => {
  check([
    ['CONCAT(V5, N7)', 'NVARCHAR(12)'], ['CONCAT_NAZ(V5, INT)', 'VARCHAR(16)'], ['NDIV0(INT, INT)', 'DECIMAL(16, 6)'],
    ['MOD(TI, 2)', 'INTEGER'], ['MOD(INT, BI)', 'BIGINT'], ['MOD(D52, 2)', 'DECIMAL'], ['MOD(INT, DBL)', 'DOUBLE'], ['MOD(DA, 2)', 'unknown'],
    ['TO_DECIMAL(V5, 10, 2)', 'DECIMAL(10, 2)'], ['TO_DECIMAL(V5)', 'DECIMAL'], ['TO_DECIMAL(V5, INT, 2)', 'DECIMAL'],
    ['CEIL(INT)', 'BIGINT'], ['FLOOR(D52)', 'DECIMAL(5, 2)'], ['CEIL(DBL)', 'DOUBLE'], ['ABS(SI)', 'INTEGER'], ['SQRT(SD)', 'SMALLDECIMAL'], ['SQRT(D52)', 'DOUBLE'],
    ['POWER(DBL, 2)', 'DOUBLE'], ['POWER(INT, 2)', 'unknown'], ['SECOND(TM)', 'INTEGER'], ['SECOND(TS)', 'DECIMAL(9, 7)'], ['EXTRACT(SECOND FROM TS)', 'unknown'], ['EXTRACT(YEAR FROM TS)', 'INTEGER'],
    ['STRING_AGG(V5)', 'VARCHAR(5000)'], ['STRING_AGG(INT)', 'unknown'], ['SOUNDEX(N7)', 'NVARCHAR(4)'], ['ASCII(V5)', 'BIGINT'], ['MEDIAN(D52)', 'DECIMAL(5, 2)'],
  ]);
});

test('SAP HANA Cloud alone: the families that the guides give', () => {
  const rows: readonly (readonly [string, string])[] = [
    ['1', 'numeric'], ['1.5', 'numeric'], ["''", 'VARCHAR(0)'], ["TIMESTAMP'2024-01-31 10:00:00'", 'TIMESTAMP'], ['TI * TI', 'TINYINT'], ['INT + 1', 'numeric'], ['D52 + INT', 'numeric'],
    ['V5 || V5', 'VARCHAR'], ['V5 || 1', 'unknown'], ["CASE WHEN INT = 1 THEN 'a' ELSE 'bcd' END", 'VARCHAR'], ['COALESCE(D52, 0)', 'unknown'], ['NULLIF(INT, 0)', 'unknown'],
    ['CEIL(INT)', 'DECIMAL'], ['POWER(INT, 2)', 'DOUBLE'], ['EXTRACT(SECOND FROM TS)', 'INTEGER'], ['ARRAY(1.5)', 'numeric ARRAY'],
  ];
  for (const [text, type] of rows) {
    assert.equal(typeIn(text, ['cloud']), type, text);
    if (type === 'numeric') assert.notEqual(typeIn(text, ['hdi', 'cloud']), type, `${text}: another target has an answer`);
  }
});
