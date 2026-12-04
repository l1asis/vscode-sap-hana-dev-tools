/**
 * `HANA-LINT-401` – `403`: writes to constants and `IN` parameters (`docs/specs/diagnostics/type-rules.md`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { type AnalyzerOptions, type RuleSetting } from '../src/analyzer/types';

/** `<rule> <name>@<line>` for every HANA-LINT-40x finding, in text order. */
function writes(text: string, options: Partial<AnalyzerOptions> = {}, languageId = 'hanasql'): string[] {
  return analyzeDocument({ languageId, text, options })
    .filter((d) => /^HANA-LINT-40\d$/.test(d.ruleId))
    .sort((a, b) => a.start - b.start)
    .map((d) => `${d.ruleId.slice(-3)} ${text.slice(d.start, d.end)}@${text.slice(0, d.start).split('\n').length}`);
}

const ALL_ON: Readonly<Record<string, RuleSetting>> = { 'HANA-LINT-403': 'hint' };

// A procedure of the same file: its parameter modes decide whether a CALL argument is a write.
const CALLEE = 'CREATE PROCEDURE p_fill (IN iv_in INT, OUT ev_out INT, INOUT cv_io INT) AS BEGIN ev_out = :iv_in; END;\n';

test('HANA-LINT-401: every kind of write to a constant is an error', () => {
  const text =
    CALLEE +
    [
      'DO BEGIN',
      "  DECLARE lc_n CONSTANT INT = 1;",
      "  DECLARE lc_s CONSTANT NVARCHAR(10) DEFAULT 'a';",
      '  DECLARE lc_a CONSTANT INT ARRAY = ARRAY(1, 2);',
      '  DECLARE lc_r CONSTANT ROW (id INT) = ROW(1);',
      '  DECLARE lc_t CONSTANT TABLE (id INT) = SELECT 1 AS id FROM dummy;',
      '  DECLARE CURSOR c_rows FOR SELECT id FROM orders;',
      '  lc_n = 2;', // 9 assignment
      "  lc_s := 'b';", // 10 assignment with :=
      '  lc_a[1] = 3;', // 11 array element
      '  lc_r.id = 4;', // 12 row field
      '  lc_t.id[1] = 5;', // 13 table cell
      '  (lc_n, lc_s) = f_pair(1);', // 14 multiple assignment
      '  SELECT MAX(id) INTO lc_n FROM orders;', // 15 SELECT ... INTO
      '  OPEN c_rows;',
      '  FETCH c_rows INTO lc_n;', // 17 FETCH ... INTO
      '  CLOSE c_rows;',
      "  EXEC 'SELECT 1 FROM dummy' INTO lc_n;", // 19 EXEC ... INTO
      '  :lc_t.INSERT((2));', // 20 table variable method
      '  :lc_t.(id).DELETE(1);', // 21 method with a column list
      '  UPDATE :lc_t SET id = 3;', // 22 UPDATE :t
      '  DELETE FROM :lc_t;', // 23 DELETE FROM :t
      '  INSERT INTO :lc_t VALUES (4);', // 24 INSERT INTO :t
      '  CALL p_fill(1, lc_n, cv_io => lc_s);', // 25 OUT by position, INOUT by name
      'END;',
    ].join('\n');
  assert.deepEqual(writes(text), [
    '401 lc_n@9',
    '401 lc_s@10',
    '401 lc_a@11',
    '401 lc_r@12',
    '401 lc_t@13',
    '401 lc_n@14',
    '401 lc_s@14',
    '401 lc_n@15',
    '401 lc_n@17',
    '401 lc_n@19',
    '401 lc_t@20',
    '401 lc_t@21',
    '401 lc_t@22',
    '401 lc_t@23',
    '401 lc_t@24',
    '401 lc_n@25',
    '401 lc_s@25',
  ]);
  const d = analyzeDocument({ languageId: 'hanasql', text }).find((x) => x.ruleId === 'HANA-LINT-401');
  assert.equal(d?.severity, 'error');
  assert.equal(d?.category, 'lint');
  assert.equal(d?.message, "Cannot write to constant 'lc_n': a CONSTANT keeps the value of its declaration.");
  assert.deepEqual(d?.fixes, []);
});

test('HANA-LINT-401: reads, declarations, inputs and unknown callees are no writes', () => {
  const text =
    CALLEE +
    [
      'DO BEGIN',
      '  DECLARE lc_n CONSTANT INT = 1;',
      '  DECLARE lc_t CONSTANT TABLE (id INT) = SELECT 1 AS id FROM dummy;',
      '  DECLARE lv_n INT = :lc_n + 1;',
      '  DECLARE lv_t TABLE (id INT);',
      '  lv_n = :lc_n * 2;', // read
      '  lv_t = SELECT * FROM :lc_t WHERE id = :lc_n;', // reads
      '  lv_n = :lc_t.id[1];', // cell read
      '  lv_n = RECORD_COUNT(:lc_t);',
      '  CALL p_fill(lc_n, lv_n, cv_io => lv_n);', // bare name for an IN parameter
      '  CALL p_other(lc_n);', // callee not in the file: unknown
      "  EXEC 'SELECT :x FROM dummy' USING lc_n;", // USING passes a value
      '  FOR lc_n IN 1 .. 3 DO', // loop over a visible name: not known to write it
      '    lv_n = :lv_n + 1;',
      '  END FOR;',
      '  BEGIN',
      '    DECLARE lc_n INT;', // hides the constant
      '    lc_n = 5;',
      '    SELECT 1 INTO lc_n FROM dummy;',
      '  END;',
      '  lv_n = 1;', // a variable without CONSTANT
      '  :lv_t.INSERT((1));',
      'END;',
    ].join('\n');
  assert.deepEqual(writes(text), []);
});

test('HANA-LINT-401: a constant of a procedure, a function and a header declaration', () => {
  const proc = [
    'CREATE PROCEDURE p_rate (OUT ev_rate DECIMAL(5, 2)) AS',
    'BEGIN',
    '  DECLARE lc_rate CONSTANT DECIMAL(5, 2) = 0.19;',
    '  lc_rate = 0.2;',
    '  ev_rate = :lc_rate;',
    'END;',
  ].join('\n');
  assert.deepEqual(writes(proc), ['401 lc_rate@4']);
  const fn = [
    'CREATE FUNCTION f_rate (iv_net DECIMAL(15, 2)) RETURNS rv_gross DECIMAL(15, 2) AS',
    'BEGIN',
    '  DECLARE lc_rate CONSTANT DECIMAL(5, 2) = 0.19;',
    '  lc_rate = 0.2;',
    '  rv_gross = :iv_net * (1 + :lc_rate);', // RETURNS name: written as it should be
    'END;',
  ].join('\n');
  assert.deepEqual(writes(fn), ['401 lc_rate@4']);
  const header = [
    'CREATE PROCEDURE p_head (OUT ev_n INT) AS',
    '  lc_n CONSTANT INT = 3;',
    'BEGIN',
    '  lc_n = 4;',
    '  ev_n = :lc_n;',
    'END;',
  ].join('\n');
  assert.deepEqual(writes(header), ['401 lc_n@4']);
});

test('HANA-LINT-401: delimited names, HDI artifacts and the syntax switch', () => {
  const text = 'DO BEGIN\n  DECLARE "Rate" CONSTANT INT = 1;\n  "Rate" = 2;\n  SELECT 3 INTO "Rate" FROM dummy;\nEND;';
  assert.deepEqual(writes(text), ['401 "Rate"@3', '401 "Rate"@4']);
  const hdi = 'PROCEDURE "app::p_rate" (OUT ev INT) AS\nBEGIN\n  DECLARE lc CONSTANT INT = 1;\n  lc = 2;\n  ev = :lc;\nEND';
  assert.deepEqual(writes(hdi, {}, 'hdbprocedure'), ['401 lc@4']);
  assert.deepEqual(writes(hdi, { syntax: false }, 'hdbprocedure'), []);
  assert.deepEqual(writes(hdi, { rules: { 'HANA-LINT-401': 'off' } }, 'hdbprocedure'), []);
  assert.deepEqual(writes('-- hanasql-analyze-disable-file HANA-LINT-401\n' + text), []);
});

test('HANA-LINT-402: a write to an IN parameter with a search key is an error', () => {
  const text = [
    'CREATE PROCEDURE p_rank (',
    '  IN it_orders TABLE (id INT, amount DECIMAL(15, 2)) SEARCH KEY (id),',
    '  IN it_typed tt_orders SEARCH KEY (id),',
    '  OUT ev_n INT)',
    'AS BEGIN',
    '  :it_orders.DELETE(1);',
    '  it_orders.amount[1] = 0;',
    '  it_typed = SELECT * FROM :it_orders;',
    '  ev_n = RECORD_COUNT(:it_orders);', // read
    '  ev_n = :it_orders.SEARCH((id), (2));', // read
    'END;',
  ].join('\n');
  assert.deepEqual(writes(text, { rules: ALL_ON }), ['402 it_orders@6', '402 it_orders@7', '402 it_typed@8']);
  const d = analyzeDocument({ languageId: 'hanasql', text }).filter((x) => x.ruleId.startsWith('HANA-SYN') || x.ruleId === 'HANA-LINT-402');
  assert.deepEqual(
    d.map((x) => `${x.ruleId} ${x.severity}`),
    ['HANA-LINT-402 error', 'HANA-LINT-402 error', 'HANA-LINT-402 error'],
    'a search key in a parameter is no missing comma (HANA-SYN-023)'
  );
  assert.equal(d[0].message, "Cannot modify 'it_orders': an IN parameter with a SEARCH KEY is a sorted table and is read-only in the routine.");
  // A local sorted table variable may be modified.
  const local = 'DO BEGIN\n  DECLARE lt TABLE (id INT) SEARCH KEY (id);\n  :lt.INSERT((1));\nEND;';
  assert.deepEqual(writes(local, { rules: ALL_ON }), []);
});

test('HANA-LINT-403: off by default, a hint when turned on, for every IN parameter', () => {
  const text =
    CALLEE +
    [
      'CREATE PROCEDURE p_total (IN iv_rate DECIMAL(5, 2), iv_day DATE, IN it_rows TABLE (id INT), OUT ev_total INT, INOUT cv_n INT)',
      'AS BEGIN',
      '  iv_rate = COALESCE(:iv_rate, 0.19);', // 4 scalar
      '  iv_day = CURRENT_DATE;', // 5 no mode: IN
      '  it_rows.id[1] = 5;', // 6 table cell
      '  :it_rows.INSERT((2));', // 7 table method
      '  it_rows = SELECT 1 AS id FROM dummy;', // 8 table assignment
      '  SELECT 1 INTO iv_rate FROM dummy;', // 9 INTO
      '  CALL p_fill(1, iv_day, cv_io => cv_n);', // 10 OUT argument
      '  ev_total = 1;', // OUT: fine
      '  cv_n = :cv_n + 1;', // INOUT: fine
      'END;',
      'DO (IN iv_x INT => 5) BEGIN',
      '  iv_x = 6;', // 15 DO block input
      'END;',
      'CREATE FUNCTION f_net (iv_gross DECIMAL(15, 2)) RETURNS rv_net DECIMAL(15, 2) AS',
      'BEGIN',
      '  iv_gross = :iv_gross / 1.19;', // 19 function input
      '  rv_net = :iv_gross;',
      'END;',
    ].join('\n');
  assert.deepEqual(writes(text), [], 'off by default');
  assert.deepEqual(writes(text, { rules: { 'HANA-LINT-403': 'off' } }), []);
  const on = ['403 iv_rate@4', '403 iv_day@5', '403 it_rows@6', '403 it_rows@7', '403 it_rows@8', '403 iv_rate@9', '403 iv_day@10', '403 iv_x@15', '403 iv_gross@19'];
  assert.deepEqual(writes(text, { rules: ALL_ON }), on);
  const warned = analyzeDocument({ languageId: 'hanasql', text, options: { rules: { 'HANA-LINT-403': 'warning' } } }).filter(
    (d) => d.ruleId === 'HANA-LINT-403'
  );
  assert.equal(warned.length, on.length);
  assert.ok(warned.every((d) => d.severity === 'warning'));
  assert.equal(
    warned[0].message,
    "'iv_rate' is an IN parameter: this write changes only the routine's copy, and the caller does not see it. Use a local variable, or an OUT parameter to return a value."
  );
  const hinted = analyzeDocument({ languageId: 'hanasql', text, options: { rules: ALL_ON } }).find((d) => d.ruleId === 'HANA-LINT-403');
  assert.equal(hinted?.severity, 'hint');
});

test('HANA-LINT-403: an IN parameter that is only read, or hidden by a local variable, is silent', () => {
  const text = [
    'CREATE PROCEDURE p_read (IN iv_n INT, OUT ev_n INT) AS',
    'BEGIN',
    '  ev_n = :iv_n + 1;',
    '  BEGIN',
    '    DECLARE iv_n INT;',
    '    iv_n = 2;',
    '  END;',
    'END;',
  ].join('\n');
  assert.deepEqual(writes(text, { rules: ALL_ON }), []);
});
