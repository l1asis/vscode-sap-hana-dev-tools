/** Types and values as text, text as values, and rows as CSV. Spec: docs/specs/connectivity/run-sql.md §3, §4. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { csvLine, decodeText, encodeText, isNumeric, lobText, tabbed, typedValue, typeName, valueText } from '../src/connectivity/sql-values';
import type { SqlType } from '../src/connectivity/sql';

const type = (code: number, length = 0, fraction = 0): SqlType => ({ code, length, fraction });
const [INTEGER, BIGINT, DECIMAL, REAL, DOUBLE, NVARCHAR, VARBINARY, TIMESTAMP, NCLOB, BLOB, BOOLEAN, SECONDDATE, DATE, TIME] =
  [type(3), type(4), type(5, 10, 2), type(6), type(7), type(11, 20), type(13, 4), type(61), type(26), type(27), type(28), type(62), type(63), type(64)];

test('types: named as SQL writes them', () => {
  assert.deepEqual([INTEGER, DECIMAL, type(5, 34, 32767), NVARCHAR, VARBINARY, TIMESTAMP, NCLOB, type(77)].map(typeName), ['INTEGER', 'DECIMAL(10,2)', 'DECIMAL', 'NVARCHAR(20)', 'VARBINARY(4)', 'TIMESTAMP', 'NCLOB', 'unknown type']);
  assert.deepEqual([INTEGER, DECIMAL, REAL, NVARCHAR, DATE].map(isNumeric), [true, true, true, false, false]);
});

test('values: NULL is no text, and an empty string is an empty one', () => {
  assert.deepEqual([valueText(null, NVARCHAR), valueText(undefined, NVARCHAR), valueText('', NVARCHAR)], [null, null, '']);
});

test('values: numbers have no exponent, and a REAL is the shortest one', () => {
  const cases: [unknown, SqlType, string][] = [
    ['-1.50', DECIMAL, '-1.50'], ['1.5E+3', DECIMAL, '1500'], ['1.5e-7', DECIMAL, '0.00000015'], ['-12.34e1', DECIMAL, '-123.4'], ['9007199254740993', BIGINT, '9007199254740993'],
    [Math.fround(1.1), REAL, '1.1'], [Math.fround(16777217), REAL, '16777216'], [1e-7, DOUBLE, '0.0000001'], [1e21, DOUBLE, '1000000000000000000000'], [0.1, DOUBLE, '0.1'],
  ];
  for (const [value, kind, text] of cases) assert.equal(valueText(value, kind), text, String(value));
});

test('values: booleans, times and bytes', () => {
  assert.deepEqual([valueText(true, BOOLEAN), valueText(false, BOOLEAN)], ['TRUE', 'FALSE']);
  assert.equal(valueText('2024-02-03T04:05:06.123456700', TIMESTAMP), '2024-02-03 04:05:06.1234567');
  assert.equal(valueText('2024-02-03T04:05:06', SECONDDATE), '2024-02-03 04:05:06');
  assert.equal(valueText('T 1', NVARCHAR), 'T 1');
  assert.equal(valueText(Buffer.from([0, 255]), VARBINARY), '00FF');
});

test('text of a LOB: CESU-8 and back, also when it is cut inside a character', () => {
  const text = 'a\u00e9\u4e2d\u{1f600}z\u{1f601}';
  const bytes = encodeText(text);
  assert.equal(bytes.length, 1 + 2 + 3 + 6 + 1 + 6);
  assert.equal(decodeText(bytes), text);
  assert.equal(decodeText(Buffer.from(text, 'utf8')), text);
  const whole = ['', 'a', 'a\u00e9', 'a\u00e9\u4e2d', 'a\u00e9\u4e2d\u{1f600}', 'a\u00e9\u4e2d\u{1f600}z', text];
  for (let end = 0; end <= bytes.length; end++) assert.ok(whole.includes(decodeText(bytes.subarray(0, end), true)), String(end));
  assert.deepEqual([lobText(Buffer.from('AB'), NCLOB), lobText(Buffer.from('AB'), BLOB)], ['AB', '4142']);
});

test('typed values: checked against the type', () => {
  const good: [string, SqlType, unknown][] = [
    [' 7 ', INTEGER, '7'], ['+7', INTEGER, '7'], ['-9223372036854775808', BIGINT, '-9223372036854775808'], ['1.5e3', DECIMAL, '1.5e3'], ['.5', DOUBLE, '.5'],
    ['TRUE', BOOLEAN, 'true'], ['0', BOOLEAN, 'false'], ['2024-02-03', DATE, '2024-02-03'], ['23:59:59', TIME, '23:59:59'],
    ['2024-02-03', TIMESTAMP, '2024-02-03 00:00:00'], ['2024-02-03T04:05:06.1234567', TIMESTAMP, '2024-02-03 04:05:06.1234567'],
    ['', NVARCHAR, ''], [' a ', NVARCHAR, ' a '],
  ];
  for (const [typed, kind, value] of good) assert.deepEqual(typedValue(typed, kind), { value }, typed);
  assert.deepEqual(typedValue('0aFF', VARBINARY), { value: Buffer.from([10, 255]) });
  assert.deepEqual(typedValue('\u{1f600}', NCLOB), { value: encodeText('\u{1f600}') });
  assert.deepEqual(typedValue(null, INTEGER), { value: null });
  const bad: [string, SqlType][] = [
    ['', INTEGER], ['1.5', INTEGER], ['2147483648', INTEGER], ['1,5', DECIMAL], ['yes', BOOLEAN], ['03.02.2024', DATE], ['2024-13-01', DATE], ['24:00:00', TIME],
    ['2024-02-03 04:05', TIMESTAMP], ['2024-02-03 04:05:06.12345678', TIMESTAMP], ['2024-02-03 04:05:06.1', SECONDDATE], ['abc', VARBINARY],
  ];
  for (const [typed, kind] of bad) assert.ok('problem' in typedValue(typed, kind), `${typed} as ${typeName(kind)}`);
});

test('CSV: quotes where they are needed, and NULL differs from an empty string', () => {
  assert.equal(csvLine(['a', null, '', 'b,c', 'say "x"', 'two\nlines', ' space', '1.5']), 'a,,"","b,c","say ""x""","two\nlines"," space",1.5');
});

test('clipboard: tabs between the columns, quotes only around tabs, line breaks and quotes', () => {
  assert.equal(tabbed([['a', null, 'b, c'], ['t\tb', 'l\nb', 'q"']]), 'a\t\tb, c\n"t\tb"\t"l\nb"\t"q"""');
});
