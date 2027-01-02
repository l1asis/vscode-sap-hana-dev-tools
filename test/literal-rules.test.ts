/**
 * `HANA-LINT-408`: a literal that its target type cannot hold; `HANA-LINT-409`: a literal that fits only through an
 * implicit conversion (`docs/specs/diagnostics/type-rules.md` §10).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, type AnalyzerDiagnostic, type AnalyzerOptions, type RuleSetting } from '../src/analyzer/types';

const HINT_ON: Readonly<Record<string, RuleSetting>> = { 'HANA-LINT-409': 'hint' };

function findings(text: string, options: Partial<AnalyzerOptions> = {}, languageId = 'hanasql'): AnalyzerDiagnostic[] {
  return analyzeDocument({ languageId, text, options })
    .filter((d) => d.ruleId === 'HANA-LINT-408' || d.ruleId === 'HANA-LINT-409')
    .sort((a, b) => a.start - b.start);
}

/** `<rule> <literal>` for every finding with `HANA-LINT-409` turned on, in text order. */
function literals(text: string, options: Partial<AnalyzerOptions> = { rules: HINT_ON }, languageId = 'hanasql'): string[] {
  return findings(text, options, languageId).map((d) => `${d.ruleId.slice(-3)} ${text.slice(d.start, d.end)}`);
}

/** The findings of `DECLARE v <type> = <literal>;` in an anonymous block, as `<rule>: <message>`. */
function declared(type: string, literal: string, options: Partial<AnalyzerOptions> = { rules: HINT_ON }): string[] {
  return findings(`DO BEGIN\n  DECLARE v ${type} = ${literal};\nEND;`, options).map((d) => `${d.ruleId.slice(-3)}: ${d.message}`);
}

const silent = (type: string, ...values: string[]): void => {
  for (const v of values) assert.deepEqual(declared(type, v), [], `${type} = ${v}`);
};

test('HANA-LINT-408: a number outside the range of an integer type or of DOUBLE', () => {
  assert.deepEqual(declared('TINYINT', '300'), ['408: 300 is outside the range of TINYINT (0 to 255).']);
  assert.deepEqual(declared('TINYINT', '-1'), ['408: -1 is outside the range of TINYINT (0 to 255).']);
  assert.deepEqual(declared('SMALLINT', '32768'), ['408: 32768 is outside the range of SMALLINT (-32768 to 32767).']);
  assert.deepEqual(declared('INT', '-2147483649'), ['408: -2147483649 is outside the range of INTEGER (-2147483648 to 2147483647).']);
  assert.deepEqual(declared('BIGINT', '9223372036854775808'), [
    '408: 9223372036854775808 is outside the range of BIGINT (-9223372036854775808 to 9223372036854775807).',
  ]);
  assert.deepEqual(declared('INTEGER', '3E10'), ['408: 3E10 is outside the range of INTEGER (-2147483648 to 2147483647).']);
  assert.deepEqual(declared('TINYINT', '256.5'), ['408: 256.5 is outside the range of TINYINT (0 to 255).']);
  assert.deepEqual(declared('TINYINT', '0x100'), ['408: 0x100 is outside the range of TINYINT (0 to 255).']);
  assert.deepEqual(declared('DOUBLE', '1E309'), ['408: 1E309 is outside the range of DOUBLE (-1.7976931348623157E308 to 1.7976931348623157E308).']);
  assert.deepEqual(declared('SMALLINT', '(-40000)'), ['408: (-40000) is outside the range of SMALLINT (-32768 to 32767).']);
  // The limits themselves, values cut off toward 0, and types without limits in the guides.
  silent('TINYINT', '0', '255', '255.9', '-0.5', '0xFF', '2.55E2');
  silent('SMALLINT', '-32768', '32767');
  silent('INTEGER', '-2147483648', '2147483647', '1E9', '+5');
  silent('BIGINT', '-9223372036854775808', '9223372036854775807');
  silent('DOUBLE', '1.7976931348623157E308', '-1E308', '1E-400', '0.1');
  silent('REAL', '1E300');
  silent('DECIMAL', '1E300');
  silent('SMALLDECIMAL', '12345678901234567890');
  silent('FLOAT(10)', '1E300');
});

test('HANA-LINT-408: digits before the decimal point of a fixed-point DECIMAL', () => {
  assert.deepEqual(declared('DECIMAL(5, 2)', '12345.6'), ['408: 12345.6 has 5 digits before the decimal point, and DECIMAL(5, 2) holds 3.']);
  assert.deepEqual(declared('DECIMAL(5, 2)', '-1000'), ['408: -1000 has 4 digits before the decimal point, and DECIMAL(5, 2) holds 3.']);
  assert.deepEqual(declared('DEC(3)', '1234'), ['408: 1234 has 4 digits before the decimal point, and DECIMAL(3, 0) holds 3.']);
  assert.deepEqual(declared('DECIMAL(2, 2)', '1.5'), ['408: 1.5 has 1 digit before the decimal point, and DECIMAL(2, 2) holds 0.']);
  assert.deepEqual(declared('DECIMAL(5, 2)', '1E3'), ['408: 1E3 has 4 digits before the decimal point, and DECIMAL(5, 2) holds 3.']);
  // Decimal places are rounded, also when rounding may add a digit.
  silent('DECIMAL(5, 2)', '999.99', '-999.99', '0.123456', '999.995', '0', '9.99E2');
  silent('DECIMAL(2, 2)', '0.5', '.99');
  silent('DECIMAL(38, 0)', '99999999999999999999999999999999999999');
});

test('HANA-LINT-408: a string for a numeric target', () => {
  assert.deepEqual(declared('INTEGER', "'many'"), ["408: 'many' is no number and cannot become INTEGER."]);
  assert.deepEqual(declared('DECIMAL(5, 2)', "N'1,5'"), ["408: N'1,5' is no number and cannot become DECIMAL(5, 2)."]);
  assert.deepEqual(declared('DOUBLE', "'1e'"), ["408: '1e' is no number and cannot become DOUBLE."]);
  assert.deepEqual(declared('BIGINT', "' 12 a '"), ["408: ' 12 a ' is no number and cannot become BIGINT."]);
  assert.deepEqual(declared('INTEGER', "'12.5'"), [
    "408: '12.5' has decimal places and cannot become INTEGER: a string converts to an integer type only as a whole number.",
  ]);
  assert.deepEqual(declared('TINYINT', "'256'"), ["408: '256' is outside the range of TINYINT (0 to 255)."]);
  assert.deepEqual(declared('DECIMAL(5, 2)', "'12345.6'"), ["408: '12345.6' has 5 digits before the decimal point, and DECIMAL(5, 2) holds 3."]);
  // No number either: an empty string, a blank one, a hexadecimal form. Blanks around a number do not matter.
  for (const type of ['INTEGER', 'DECIMAL(5, 2)', 'DOUBLE']) {
    for (const value of ["''", "'  '", "'0x1F'"]) assert.deepEqual(declared(type, value), [`408: ${value} is no number and cannot become ${type}.`]);
  }
  silent('INTEGER', "' 12 '");
  silent('DECIMAL(5, 2)', "' 1.5'");
  // Only 2.0 SPS 08 has answered.
  for (const value of ["''", "'  '", "'0x1F'"]) assert.deepEqual(declared('INTEGER', value, { targetPlatforms: ['cloud'] }), []);
});

test('HANA-LINT-408: a string or binary string longer than the declared length', () => {
  assert.deepEqual(declared('VARCHAR(3)', "'ABCD'"), ["408: 'ABCD' has 4 characters, and VARCHAR(3) holds 3."]);
  assert.deepEqual(declared('NVARCHAR(1)', "N'ab'"), ["408: N'ab' has 2 characters, and NVARCHAR(1) holds 1."]);
  assert.deepEqual(declared('ALPHANUM(2)', "'A01'"), ["408: 'A01' has 3 characters, and ALPHANUM(2) holds 2."]);
  assert.deepEqual(declared('NVARCHAR(3)', "'it''s'"), ["408: 'it''s' has 4 characters, and NVARCHAR(3) holds 3."]);
  assert.deepEqual(declared('VARBINARY(2)', "X'0011FF'"), ["408: X'0011FF' has 3 bytes, and VARBINARY(2) holds 2."]);
  assert.deepEqual(declared('VARBINARY(1)', "x'0A0B'"), ["408: x'0A0B' has 2 bytes, and VARBINARY(1) holds 1."]);
  const long = `'${'x'.repeat(60)}'`;
  assert.deepEqual(declared('VARCHAR(10)', long), [`408: ${long.slice(0, 39)}… has 60 characters, and VARCHAR(10) holds 10.`]);
  silent('VARCHAR(3)', "'ABC'", "''", "'a''b'", "N'äöü'");
  silent('NVARCHAR(5)', "'\u{1F600}abcd'"); // one character outside the basic plane counts once
  silent('VARCHAR', "'no length declared'");
  silent('NVARCHAR', "'no length declared'");
  silent('NCLOB', "'a long text'");
  silent('VARBINARY(2)', "X'00FF'", "X''");
  silent('VARBINARY', "X'0011223344'");
});

test('HANA-LINT-408: a date, time or timestamp that is none', () => {
  assert.deepEqual(declared('DATE', "'2024-13-45'"), ["408: '2024-13-45' is no valid date and cannot become DATE."]);
  assert.deepEqual(declared('DATE', "'2023-02-29'"), ["408: '2023-02-29' is no valid date and cannot become DATE."]);
  assert.deepEqual(declared('DATE', "'2024/04/31'"), ["408: '2024/04/31' is no valid date and cannot become DATE."]);
  assert.deepEqual(declared('DATE', "'20241345'"), ["408: '20241345' is no valid date and cannot become DATE."]);
  assert.deepEqual(declared('DAYDATE', "'0000-01-01'"), ["408: '0000-01-01' is no valid date and cannot become DATE."]);
  assert.deepEqual(declared('DATE', "'tomorrow'"), ["408: 'tomorrow' holds no date or time and cannot become DATE."]);
  assert.deepEqual(declared('DATE', "DATE'2024-13-45'"), ["408: DATE'2024-13-45' is no valid date."]);
  assert.deepEqual(declared('NVARCHAR(20)', "DATE'2024-02-30'"), ["408: DATE'2024-02-30' is no valid date."]);
  assert.deepEqual(declared('TIME', "'10:75:00'"), ["408: '10:75:00' is no valid time and cannot become TIME."]);
  assert.deepEqual(declared('TIME', "'30:40:50'"), ["408: '30:40:50' is no valid time and cannot become TIME."]);
  assert.deepEqual(declared('TIME', "TIME'10:30:99'"), ["408: TIME'10:30:99' is no valid time."]);
  assert.deepEqual(declared('TIME', "'noon'"), ["408: 'noon' holds no date or time and cannot become TIME."]);
  assert.deepEqual(declared('TIMESTAMP', "'2024-02-30 10:00:00'"), ["408: '2024-02-30 10:00:00' is no valid date and cannot become TIMESTAMP."]);
  assert.deepEqual(declared('TIMESTAMP', "'2024-02-28 10:61:00'"), ["408: '2024-02-28 10:61:00' is no valid time and cannot become TIMESTAMP."]);
  assert.deepEqual(declared('TIMESTAMP', "'10:75:00'"), ["408: '10:75:00' is no valid time and cannot become TIMESTAMP."]);
  assert.deepEqual(declared('SECONDDATE', "'2024-06-31'"), ["408: '2024-06-31' is no valid date and cannot become SECONDDATE."]);
  assert.deepEqual(declared('LONGDATE', "TIMESTAMP'2024-01-31 99:00:00'"), ["408: TIMESTAMP'2024-01-31 99:00:00' is no valid time."]);

  silent('DATE', "'2024-02-29'", "'2024/2/9'", "'2024/02-09'", "'20240229'", "'45-6-13'", "''", "'0000-00-00'", "'00000000'", "DATE'2024-01-31'");
  silent('DATE', "'31.01.2024'", "'2024.01.31'", "'2024-01'", "'2024'", "' 2024-01-31'", "'  '", "'2024-01-31 10:00:00'");
  silent('TIME', "'10:30:00'", "'9:9:9 AM'", "'23:59'", "'24:00:00'", "TIME'11:00:00.001'", "'2024-01-31 10:30:00'");
  silent('TIMESTAMP', "'2024-01-31 10:30:00'", "'2024-01-31T10:30:00.1234567'", "'2024-01-31T10:30:00Z'", "'2024-01-31'", "TIMESTAMP'2024-12-31 23:59:59'", "DATE'2024-01-31'");
  silent('SECONDDATE', "'2024-01-31 24:00:00'", "TIMESTAMP'2024-01-31 10:00:00'");
});

test('HANA-LINT-408: a literal of a type that does not convert to the target', () => {
  assert.deepEqual(declared('DATE', "TIME'12:00:00'"), ["408: Cannot assign TIME'12:00:00' to a DATE target: SAP HANA does not convert TIME to DATE."]);
  assert.deepEqual(declared('TIME', "DATE'2024-01-31'"), ["408: Cannot assign DATE'2024-01-31' to a TIME target: SAP HANA does not convert DATE to TIME."]);
  assert.deepEqual(declared('SECONDDATE', "TIME'12:00:00'"), [
    "408: Cannot assign TIME'12:00:00' to a SECONDDATE target: SAP HANA does not convert TIME to SECONDDATE.",
  ]);
  assert.deepEqual(declared('TIMESTAMP', "TIME'12:00:00'"), [
    "408: Cannot assign TIME'12:00:00' to a TIMESTAMP target: SAP HANA does not convert TIME to TIMESTAMP.",
  ]);
  assert.deepEqual(declared('ALPHANUM(8)', "X'00FF'", { rules: HINT_ON, targetPlatforms: ['hdi'] }), [
    "408: Cannot assign X'00FF' to an ALPHANUM target: SAP HANA does not convert VARBINARY to ALPHANUM.",
  ]);
  // ALPHANUM is no type of SAP HANA Cloud: one target platform that fails is enough, but not Cloud alone.
  assert.equal(declared('ALPHANUM(8)', "X'00FF'").length, 1);
  assert.deepEqual(declared('ALPHANUM(8)', "X'00FF'", { targetPlatforms: ['cloud'] }), []);
  // Pairs that only a system answers.
  assert.deepEqual(declared('INTEGER', "DATE'2024-01-31'"), ["408: Cannot assign DATE'2024-01-31' to an INTEGER target: SAP HANA does not convert DATE to INTEGER."]);
  assert.deepEqual(declared('INTEGER', "X'00FF'"), ["408: Cannot assign X'00FF' to an INTEGER target: SAP HANA converts VARBINARY to INTEGER only with CAST or a conversion function."]);
  assert.deepEqual(declared('DATE', '20240131'), ['408: Cannot assign 20240131 to a DATE target: SAP HANA converts a number to DATE only with CAST or a conversion function.']);
  assert.deepEqual(declared('NCLOB', '5'), ['408: Cannot assign 5 to a NCLOB target: SAP HANA converts a number to NCLOB only with CAST or a conversion function.']);
  // Pairs the conversion tables convert.
  silent('TIMESTAMP', "DATE'2024-01-31'");
  silent('DATE', "TIMESTAMP'2024-01-31 10:00:00'");
  silent('NVARCHAR(30)', "DATE'2024-01-31'", "TIME'10:00:00'", "X'00FF'");
  silent('VARBINARY(10)', "'abc'");
});

test('HANA-LINT-408: BOOLEAN takes no number and no string, and a number no BOOLEAN', () => {
  const only = 'only with CAST or a conversion function.';
  for (const value of ['1', '0', '-1', '1.5']) {
    assert.deepEqual(declared('BOOLEAN', value), [`408: Cannot assign ${value} to a BOOLEAN target: SAP HANA converts a number to BOOLEAN ${only}`]);
  }
  assert.deepEqual(declared('BOOLEAN', "'true'"), [`408: Cannot assign 'true' to a BOOLEAN target: SAP HANA converts VARCHAR to BOOLEAN ${only}`]);
  assert.deepEqual(declared('INTEGER', 'TRUE'), [`408: Cannot assign TRUE to an INTEGER target: SAP HANA converts BOOLEAN to INTEGER ${only}`]);
  assert.deepEqual(declared('DOUBLE', 'FALSE'), ['408: Cannot assign FALSE to a DOUBLE target: SAP HANA does not convert BOOLEAN to DOUBLE.']);
  for (const value of ['1', "'true'"]) assert.deepEqual(declared('BOOLEAN', value, { targetPlatforms: ['cloud'] }), []);
  // the default of a table column is no target
  assert.deepEqual(literals('CREATE COLUMN TABLE t (a INTEGER DEFAULT TRUE);'), []);
});

test('HANA-LINT-408: strings in a format that SQLScript does not read', () => {
  const unread = (type: string, format: string, ...values: string[]): void => {
    for (const value of values) assert.deepEqual(declared(type, `'${value}'`), [`408: '${value}' is in no format that SQLScript reads as ${type}. Write it as ${format}.`]);
  };
  unread('DATE', 'YYYY-MM-DD', '02/03/2024', '03-02-2024', 'Jan 31, 2024', '2024-01-31Z', '2024-01-31 ', '2024-13', '240131', '10:30:00');
  unread('TIME', 'HH24:MI:SS', '10.30.00', '10:30:00Z', '13:00 PM', 'T10:30:00', '2024-01-31');
  unread('TIMESTAMP', 'YYYY-MM-DD HH24:MI:SS', '2024-01-31  10:30:00', '20240131 10:30:00', '02/03/2024 10:30:00');
  // day and month in the wrong order, and a time after the end of the day
  assert.deepEqual(declared('DATE', "'2024-13-12'"), ["408: '2024-13-12' is no valid date and cannot become DATE."]);
  assert.deepEqual(declared('TIME', "'24:00:01'"), ["408: '24:00:01' is no valid time and cannot become TIME."]);
  assert.deepEqual(declared('TIMESTAMP', "'2024-01-31 24:30:00'"), ["408: '2024-01-31 24:30:00' is no valid time and cannot become TIMESTAMP."]);

  // every place that SQLScript reads when it creates the routine
  const text = [
    "CREATE PROCEDURE p (IN iv DATE DEFAULT '02/03/2024')", // 1
    'AS',
    "  lv_head DATE := '02/03/2024';", // 3
    'BEGIN',
    '  DECLARE lv_day DATE;',
    '  DECLARE la_days DATE ARRAY;',
    '  DECLARE lt TABLE (d DATE);',
    "  lv_day = '02/03/2024';", // 8
    "  la_days[1] = '02/03/2024';", // 9
    "  lt.d[1] = '02/03/2024';", // 10
    "  :lt.INSERT(('02/03/2024'));", // the format of the session decides
    "  INSERT INTO items (changed) VALUES ('02/03/2024');",
    "  UPDATE items SET changed = '2024-13-12';",
    'END;',
    'CREATE COLUMN TABLE items (changed DATE);',
    "DO (IN p DATE => '02/03/2024') BEGIN", // 16
    'END;',
  ].join('\n');
  const lines = (options: Partial<AnalyzerOptions>): number[] => findings(text, options).map((d) => text.slice(0, d.start).split('\n').length);
  assert.deepEqual(lines({}), [1, 3, 8, 9, 10, 16]);
  assert.deepEqual(lines({ targetPlatforms: ['cloud'] }), []);
});

test('HANA-LINT-408: a value that is no literal and does not convert', () => {
  const body = (...statements: string[]): string[] =>
    findings(['DO BEGIN', '  DECLARE n INTEGER;', '  DECLARE d DATE;', '  DECLARE t TIME;', '  DECLARE b BOOLEAN;', '  DECLARE s NVARCHAR(50);', '  DECLARE c CLOB;', ...statements, 'END;'].join('\n'), {}).map((d) => d.message);
  assert.deepEqual(body('n = CURRENT_DATE;'), ['Cannot assign a DATE value to an INTEGER target: SAP HANA does not convert DATE to INTEGER.']);
  assert.deepEqual(body('d = :n + 1;'), ['Cannot assign a numeric value to a DATE target: SAP HANA converts a number to DATE only with CAST or a conversion function.']);
  assert.deepEqual(body('b = :n;'), ['Cannot assign an INTEGER value to a BOOLEAN target: SAP HANA converts INTEGER to BOOLEAN only with CAST or a conversion function.']);
  assert.deepEqual(body('DECLARE x INTEGER = CURRENT_TIME;'), ['Cannot assign a TIME value to an INTEGER target: SAP HANA does not convert TIME to INTEGER.']);
  assert.deepEqual(body("n = TO_CLOB('5');"), ['Cannot assign a CLOB value to an INTEGER target: SAP HANA converts CLOB to INTEGER only from a variable.']);
  assert.deepEqual(body('s = :b;', 's = CURRENT_DATE;', 'n = :s;', 'n = :c;', 'd = CURRENT_TIMESTAMP;', 'DECLARE a AUTO = CURRENT_DATE;', 'n = TO_INT(:b);', 'b = :n > 1;', 'n = (SELECT CURRENT_DATE FROM dummy);'), []);
});

test('HANA-LINT-408: the open cases stay silent', () => {
  silent('BOOLEAN', 'TRUE', 'FALSE', 'UNKNOWN', 'NULL');
  silent('INTEGER', 'NULL');
  silent('NVARCHAR(2)', 'TRUE', 'NULL');
  silent('ST_GEOMETRY', "'POINT (1 2)'");
  silent('REAL_VECTOR(3)', "'[1, 2, 3]'");
  silent('tt_orders', "'abc'");
  // Not a literal: an operation, a function, a variable.
  silent('TINYINT', '200 + 100', 'ABS(-300)', "TO_INT('many')", ':v');
  silent('VARCHAR(3)', "'AB' || 'CD'", "UPPER('abcd')");
  silent('DATE', "TO_DATE('2024-13-45')", 'CURRENT_DATE');
});

test('HANA-LINT-409: off by default, a hint for a quoted number and for a number as a string', () => {
  const text = [
    'DO BEGIN', // 1
    "  DECLARE lv_step INTEGER = '10';",
    "  DECLARE lv_rate DECIMAL(5, 2) = N'-1.5';",
    "  DECLARE lv_big DOUBLE = '1.5E3';",
    '  DECLARE lv_label NVARCHAR(10) = 42;',
    '  DECLARE lv_code VARCHAR(4) = -1.5;',
    '  DECLARE lv_hex VARCHAR(4) = 0x1F;',
    "  DECLARE lv_day DATE = '2024-01-31';", // no finding: the usual way to write a date
    "  DECLARE lv_pad INTEGER = ' 10 ';", // no finding: spaces
    "  DECLARE lv_name NVARCHAR(10) = '42';",
    '  DECLARE lv_n INTEGER = 42;',
    'END;',
  ].join('\n');
  assert.deepEqual(literals(text, {}), []);
  assert.deepEqual(literals(text), ["409 '10'", "409 N'-1.5'", "409 '1.5E3'", '409 42', '409 -1.5', '409 0x1F']);
  const on = findings(text, { rules: HINT_ON });
  assert.deepEqual(
    on.map((d) => [d.category, d.severity]),
    on.map(() => ['lint', 'hint'])
  );
  assert.equal(on[0].message, "'10' is a string: SAP HANA converts it to INTEGER when the routine runs. Write the number without quotes.");
  assert.equal(on[3].message, '42 is a number: SAP HANA converts it to a string for NVARCHAR(10). Write it in quotes if a string is meant.');
  assert.deepEqual(findings(text, { rules: { 'HANA-LINT-409': 'warning' } }).map((d) => d.severity), ['warning', 'warning', 'warning', 'warning', 'warning', 'warning']);

  // QuickFix: only for a quoted number, and only when the value is one string token.
  assert.deepEqual(
    on.map((d) => d.fixes.map((f) => [f.title, f.isPreferred])),
    [[['Remove the quotes: 10', true]], [['Remove the quotes: -1.5', true]], [['Remove the quotes: 1.5E3', true]], [], [], []]
  );
  let fixed = text;
  for (const d of [...on].reverse()) for (const f of d.fixes) fixed = applyTextEdits(fixed, f.edits);
  assert.ok(fixed.includes('lv_step INTEGER = 10;') && fixed.includes('lv_rate DECIMAL(5, 2) = -1.5;') && fixed.includes('lv_big DOUBLE = 1.5E3;'), fixed);
  assert.deepEqual(literals(fixed), ['409 42', '409 -1.5', '409 0x1F']);
  assert.deepEqual(findings("DO BEGIN\n  DECLARE v INTEGER = ('10');\nEND;", { rules: HINT_ON }).map((d) => d.fixes.length), [0]);
  // An error takes the place of the hint.
  assert.deepEqual(literals("DO BEGIN\n  DECLARE v TINYINT = '300';\nEND;"), ["408 '300'"]);
});

test('HANA-LINT-408 / 409: defaults of parameters, constants and header declarations, and assignments', () => {
  const text = [
    "CREATE PROCEDURE p_targets (IN iv_limit TINYINT DEFAULT 300, IN iv_code VARCHAR(2) DEFAULT 'ABC', IN it_rows TABLE (id INT) DEFAULT EMPTY, OUT ev_n INT)", // 1
    'AS',
    "  lv_head SMALLINT = 40000;", // 3 a header declaration
    'BEGIN',
    "  DECLARE lc_max CONSTANT TINYINT DEFAULT 256;", // 5
    "  DECLARE lv_a, lv_b VARCHAR(1) := 'xy';", // 6 one finding for two names
    "  DECLARE lv_ok INTEGER NOT NULL = 1;",
    '  DECLARE la_codes NVARCHAR(2) ARRAY;',
    '  DECLARE lr_row ROW (id TINYINT, name NVARCHAR(3));',
    '  DECLARE lt_rows TABLE (id TINYINT, day DATE);',
    '  DECLARE lv_auto AUTO = 1;',
    "  lv_ok = 'x';", // 12
    '  lv_ok := 99999999999;', // 13
    "  la_codes[1] = 'ABC';", // 14 an array element
    '  lr_row.id = 999;', // 15 a row field
    "  lr_row.name = 'four';", // 16
    "  lt_rows.day[1] = '2024-02-31';", // 17 a table cell
    '  lt_rows.id[2] = -1;', // 18
    "  ev_n = '7';", // 19 a hint
    '  lv_auto = 99999999999;', // no finding: AUTO takes the type of its value
    "  la_codes = 'ABC';", // no finding: an array as a whole (HANA-LINT-407)
    "  lr_row.other = 'unknown field';",
    "  lt_rows.id = 999;", // no finding: a column without an index is no cell
    "  ev_n = 7;",
    'END;',
  ].join('\n');
  assert.deepEqual(literals(text), [
    '408 300',
    "408 'ABC'",
    '408 40000',
    '408 256',
    "408 'xy'",
    "408 'x'",
    '408 99999999999',
    "408 'ABC'",
    '408 999',
    "408 'four'",
    "408 '2024-02-31'",
    '408 -1',
    "409 '7'",
  ]);
  // An anonymous block binds its parameters with =>.
  assert.deepEqual(literals("DO (IN iv_n TINYINT => 256, IN iv_s NVARCHAR(2) => 'abc', OUT ev_n INT => ?)\nBEGIN\n  ev_n = :iv_n;\nEND;"), ['408 256', "408 'abc'"]);
});

test('HANA-LINT-408: routine kinds, HDI artifacts, the syntax switch, suppression and unknown scopes', () => {
  const fn = ["CREATE FUNCTION f_code (iv_n TINYINT DEFAULT 999)", 'RETURNS rv_code VARCHAR(2) AS', 'BEGIN', "  rv_code = 'ABC';", 'END;'].join('\n');
  assert.deepEqual(literals(fn), ['408 999', "408 'ABC'"]);
  const hdi = ['PROCEDURE "app::p_code" (OUT ev_code VARCHAR(2))', '  LANGUAGE SQLSCRIPT AS', 'BEGIN', "  ev_code = 'ABC';", "  \"EV_CODE\" = 'XYZ';", 'END'].join('\n');
  assert.deepEqual(literals(hdi, {}, 'hdbprocedure'), ["408 'ABC'", "408 'XYZ'"]);
  const library = ['CREATE LIBRARY lib_codes AS BEGIN', '  PUBLIC PROCEDURE p_code (OUT ev_code VARCHAR(2)) AS BEGIN', "    ev_code = 'ABC';", "    gv_code = 'ABC';", '  END;', 'END;'].join('\n');
  assert.deepEqual(literals(library), ["408 'ABC'"]);

  const text = ['DO BEGIN', '  DECLARE lv_n TINYINT = 300;', 'END;'].join('\n');
  assert.deepEqual(literals(text), ['408 300']);
  assert.deepEqual(literals(text, { syntax: false }), []);
  assert.deepEqual(literals(text, { rules: { 'HANA-LINT-408': 'off' } }), []);
  assert.deepEqual(findings(text, { rules: { 'HANA-LINT-408': 'warning' } }).map((d) => d.severity), ['warning']);
  assert.deepEqual(literals(text.replace('  DECLARE', '  -- hanasql-analyze-disable-next-line HANA-LINT-408\n  DECLARE')), []);

  // Conditional compilation and two symbols of one name in one scope: the target is not certain.
  assert.deepEqual(literals(['DO BEGIN', '  DECLARE lv_n TINYINT;', '  ##IF debug', '  lv_n = 300;', '  ##END IF', 'END;'].join('\n')), []);
  assert.deepEqual(literals(['DO BEGIN', '  DECLARE lv_n TINYINT;', '  DECLARE lv_n VARCHAR(2);', "  lv_n = 300;", 'END;'].join('\n')), []);
  // A hidden variable takes the type of the inner declaration.
  assert.deepEqual(literals(['DO BEGIN', '  DECLARE lv_n TINYINT;', '  BEGIN', '    DECLARE lv_n INTEGER;', '    lv_n = 300;', '  END;', '  lv_n = 300;', 'END;'].join('\n')), ['408 300']);
});

test('HANA-LINT-408 / 409: the valid literal forms of the conformance fixtures are silent', () => {
  const dir = path.join(__dirname, '..', '..', 'test', 'fixtures', 'conformance');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql'))) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    assert.deepEqual(literals(text), [], file);
  }
});
