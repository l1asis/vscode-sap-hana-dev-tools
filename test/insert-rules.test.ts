/**
 * `HANA-LINT-412`: an insert of a row of values into a table variable that does not fit its columns, and the values of
 * such an insert as targets of `HANA-LINT-408` / `409` (`docs/specs/diagnostics/type-rules.md` §10.1, §13). The table
 * variables of other files are in `test/index-types.test.ts`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { resolveSqlScriptSymbols } from '../src/analyzer/sqlscript-symbols';
import type { AnalyzerOptions } from '../src/analyzer/types';

/** `<rule> <span>: <message>` of the rules `rules`, in text order. */
function findings(text: string, rules: readonly string[] = ['HANA-LINT-412'], options: Partial<AnalyzerOptions> = {}, languageId = 'hanasql'): string[] {
  return analyzeDocument({ languageId, text, options })
    .filter((d) => rules.includes(d.ruleId))
    .sort((a, b) => a.start - b.start)
    .map((d) => `${d.ruleId.slice(-3)} ${text.slice(d.start, d.end)}: ${d.message}`);
}

/** An anonymous block with two typed table variables and a TIME variable. */
const block = (...body: string[]): string =>
  [
    'DO BEGIN',
    '  DECLARE lt_orders TABLE (id INTEGER, label NVARCHAR(3), created_on DATE);',
    '  DECLARE lt_keys TABLE (a INT, b INT, c INT NOT NULL, PRIMARY KEY (a, b));',
    '  DECLARE lv_time TIME = CURRENT_TIME;',
    ...body.map((line) => `  ${line}`),
    'END;',
  ].join('\n');

test('resolver: inserts of values into table variables, with their column lists and values', () => {
  const text = block(
    "INSERT INTO :lt_orders VALUES (1, 'a', CURRENT_DATE);",
    'INSERT INTO :lt_orders (id, "Label") VALUES (1, 2);',
    "INSERT INTO :lt_orders (o.id) VALUES (1);",
    ":lt_orders.INSERT((1, 'a', NULL), 2);",
    ':lt_orders.(id).INSERT((1));',
    'INSERT INTO :lt_orders SELECT 1, NULL, NULL FROM dummy;',
    ':lt_orders.INSERT(:lt_orders);',
    "UPSERT :lt_orders VALUES (1, 'a', NULL) WITH PRIMARY KEY;",
    "INSERT INTO orders VALUES (1, 'a', NULL);"
  );
  const table = resolveSqlScriptSymbols(text);
  const show = (start: number, end: number) => text.slice(start, end);
  assert.deepEqual(
    table.tableInserts.map((i) => [
      i.form,
      show(i.start, i.end),
      i.hasColumnList,
      i.columns?.map((c) => c.name) ?? null,
      i.values.map((v) => show(v.start, v.end)),
      show(i.list.start, i.list.end),
    ]),
    [
      ['INSERT INTO', 'lt_orders', false, null, ['1', "'a'", 'CURRENT_DATE'], "(1, 'a', CURRENT_DATE)"],
      ['INSERT INTO', 'lt_orders', true, ['ID', 'Label'], ['1', '2'], '(1, 2)'],
      ['INSERT INTO', 'lt_orders', true, null, ['1'], '(1)'],
      ['INSERT operator', 'lt_orders', false, null, ['1', "'a'", 'NULL'], "(1, 'a', NULL)"],
      ['INSERT operator', 'lt_orders', true, ['ID'], ['1'], '(1)'],
    ]
  );
});

test('HANA-LINT-412: more or fewer values than columns', () => {
  const text = block(
    'INSERT INTO :lt_orders VALUES (1, NULL, CURRENT_DATE, 4, 5);',
    'INSERT INTO :lt_orders VALUES (1, NULL);',
    'INSERT INTO :lt_orders (id, label) VALUES (1);',
    ':lt_orders.INSERT((1, NULL));',
    ':lt_orders.INSERT((1, NULL, NULL, 4), 1);',
    ':lt_orders.(id).INSERT((1, 2));',
    'INSERT INTO :lt_keys VALUES (1, 2);'
  );
  assert.deepEqual(findings(text), [
    "412 4, 5: Table variable 'lt_orders' has 3 columns, and this insert gives 5 values.",
    "412 (1, NULL): Table variable 'lt_orders' has 3 columns, and this insert gives 2 values.",
    '412 (1): The column list names 2 columns, and this insert gives 1 value.',
    "412 (1, NULL): Table variable 'lt_orders' has 3 columns, and this insert gives 2 values.",
    "412 4: Table variable 'lt_orders' has 3 columns, and this insert gives 4 values.",
    '412 2: The column list names 1 column, and this insert gives 2 values.',
    "412 (1, 2): Table variable 'lt_keys' has 3 columns, and this insert gives 2 values.",
  ]);
  const severity = analyzeDocument({ languageId: 'hanasql', text, options: {} }).find((d) => d.ruleId === 'HANA-LINT-412')?.severity;
  assert.equal(severity, 'error');
  assert.deepEqual(findings(text, ['HANA-LINT-412'], { rules: { 'HANA-LINT-412': 'off' } }), []);
  assert.deepEqual(findings(text, ['HANA-LINT-412'], { syntax: false }), []);
});

test('HANA-LINT-412: a column the table variable does not have, or named twice; no count then', () => {
  const text = block(
    'INSERT INTO :lt_orders (id, amt) VALUES (1, 2);',
    'INSERT INTO :lt_orders (id, ID) VALUES (1, 2, 3);',
    ':lt_orders.(id, "label").INSERT((1, 2));',
    ':lt_orders.(id, label).INSERT((1, 2));'
  );
  assert.deepEqual(findings(text), [
    "412 amt: Table variable 'lt_orders' has no column amt.",
    "412 ID: Column ID is named twice in this insert into 'lt_orders'.",
    `412 "label": Table variable 'lt_orders' has no column "label".`,
  ]);
});

test('HANA-LINT-412: a value whose type does not convert to its column', () => {
  const text = block(
    'DECLARE lv_day DATE = CURRENT_DATE;',
    'DECLARE lt_stamps TABLE (at TIMESTAMP);',
    'INSERT INTO :lt_orders VALUES (1, NULL, :lv_time);',
    'INSERT INTO :lt_orders (created_on, id) VALUES (:lv_time, 1);',
    ':lt_orders.INSERT((1, NULL, CURRENT_TIME));',
    ':lt_stamps.INSERT((:lv_time));',
    // no finding: DATE converts to TIMESTAMP, a string to DATE, NULL to every type
    ':lt_stamps.INSERT((:lv_day));',
    "INSERT INTO :lt_orders VALUES (1, 'abc', '2024-01-31');",
    'INSERT INTO :lt_orders VALUES (NULL, NULL, NULL);',
    // no finding: a value of unknown type, and a TIME literal (HANA-LINT-408)
    'INSERT INTO :lt_orders VALUES (1, NULL, (SELECT MAX(t) FROM times));',
    "INSERT INTO :lt_orders VALUES (1, NULL, TIME'10:00:00');"
  );
  const date = 'SAP HANA does not convert TIME to DATE.';
  assert.deepEqual(findings(text), [
    `412 :lv_time: Cannot insert a TIME value into column CREATED_ON of 'lt_orders', which is declared as DATE: ${date}`,
    `412 :lv_time: Cannot insert a TIME value into column created_on of 'lt_orders', which is declared as DATE: ${date}`,
    `412 CURRENT_TIME: Cannot insert a TIME value into column CREATED_ON of 'lt_orders', which is declared as DATE: ${date}`,
    "412 :lv_time: Cannot insert a TIME value into column AT of 'lt_stamps', which is declared as TIMESTAMP: SAP HANA converts TIME to TIMESTAMP only with CAST or a conversion function.",
  ]);
  assert.deepEqual(findings(text, ['HANA-LINT-408']), [
    "408 TIME'10:00:00': Cannot assign TIME'10:00:00' to a DATE target: SAP HANA does not convert TIME to DATE.",
  ]);
});

test('HANA-LINT-408 / 409: literal values of an insert are checked against their columns', () => {
  const text = block(
    "INSERT INTO :lt_orders VALUES ('many', 'abcd', '2024-13-45');",
    ":lt_orders.(label, id).INSERT(('ok', 300000000000));",
    ":lt_orders.INSERT(('12', 42, NULL));",
    // the columns are not certain: no literal finding
    "INSERT INTO :lt_orders VALUES ('many');",
    "INSERT INTO :lt_orders (id, nope) VALUES ('many', 1);"
  );
  assert.deepEqual(findings(text, ['HANA-LINT-408', 'HANA-LINT-409'], { rules: { 'HANA-LINT-409': 'hint' } }), [
    "408 'many': 'many' is no number and cannot become INTEGER.",
    "408 'abcd': 'abcd' has 4 characters, and NVARCHAR(3) holds 3.",
    "408 '2024-13-45': '2024-13-45' is no valid date and cannot become DATE.",
    '408 300000000000: 300000000000 is outside the range of INTEGER (-2147483648 to 2147483647).',
    "409 '12': '12' is a string: SAP HANA converts it to INTEGER when the routine runs. Write the number without quotes.",
    '409 42: 42 is a number: SAP HANA converts it to a string for NVARCHAR(3). Write it in quotes if a string is meant.',
  ]);
});

test('HANA-LINT-412: table variables without known columns, uncertain symbols and other statements are silent', () => {
  const text = [
    'CREATE PROCEDURE p_ok (IN it_any TABLE (...), IN it_named tt_orders) AS BEGIN',
    '  DECLARE lt_like TABLE LIKE orders;',
    '  lt_query = SELECT 1 AS n FROM dummy;',
    '  INSERT INTO :it_any VALUES (1, 2, 3);',
    '  INSERT INTO :it_named VALUES (1, 2, 3);',
    '  INSERT INTO :lt_like VALUES (1);',
    '  INSERT INTO :lt_query VALUES (1, 2);',
    '  INSERT INTO :lt_none VALUES (1, 2);',
    '  INSERT INTO orders VALUES (1);',
    'END;',
    'CREATE PROCEDURE p_cond () AS BEGIN',
    '  DECLARE lt TABLE (a INT);',
    '  ##IF HANA_VERSION_ID > 2',
    '  INSERT INTO :lt VALUES (1, 2);',
    '  ##ENDIF',
    'END;',
  ].join('\n');
  assert.deepEqual(findings(text, ['HANA-LINT-412', 'HANA-LINT-408']), []);
  // A table variable that a CALL binds to an OUT table parameter of the same file takes its columns.
  const bound = [
    'CREATE PROCEDURE p_load (OUT et TABLE (id INT, at DATE)) AS BEGIN',
    '  et = SELECT 1 AS id, CURRENT_DATE AS at FROM dummy;',
    'END;',
    'CREATE PROCEDURE p_main () AS BEGIN',
    '  CALL p_load(lt_rows);',
    '  :lt_rows.INSERT((1));',
    'END;',
  ].join('\n');
  assert.deepEqual(findings(bound), ["412 (1): Table variable 'lt_rows' has 2 columns, and this insert gives 1 value."]);
});

test('HANA-LINT-412: the valid inserts of the conformance fixture are silent', () => {
  const file = fs.readFileSync(path.join(__dirname, '..', '..', 'test', 'fixtures', 'conformance', 'sqlscript.sql'), 'utf8');
  const start = file.indexOf('-- @case rows added to typed table variables');
  assert.ok(start >= 0);
  const text = file.slice(start, file.indexOf('END;', start) + 4);
  const errors = analyzeDocument({ languageId: 'hanasql', text, options: {} }).filter((d) => d.ruleId.startsWith('HANA-LINT-4') && d.severity === 'error');
  assert.deepEqual(errors.map((d) => `${d.ruleId} ${text.slice(d.start, d.end)}`), []);
});
