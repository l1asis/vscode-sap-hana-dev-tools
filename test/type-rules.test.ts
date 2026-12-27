/**
 * `HANA-LINT-401` – `406`: writes to constants and `IN` parameters, declarations and conditions
 * (`docs/specs/diagnostics/type-rules.md`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { resolveSqlScriptSymbols } from '../src/analyzer/sqlscript-symbols';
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

test('HANA-LINT-404: a name declared twice in one block, declaration section, parameter or RETURNS list', () => {
  const text = [
    'CREATE PROCEDURE p_dup (IN iv_id INT, OUT ev_n INT, IN "iv_id" INT, IN IV_ID INT)', // 1 the third: same normalized name
    'AS lv_h INT; lv_h NVARCHAR(5);', // 2 header declarations
    'BEGIN',
    '  DECLARE lv_a INT;',
    '  DECLARE lv_a DECIMAL(15, 2);', // 5
    '  DECLARE lv_b, lv_b INT;', // 6 one DECLARE
    '  DECLARE lv_c INT;',
    '  DECLARE lv_c INT;', // 8
    '  DECLARE lv_c INT;', // 9 each later declaration
    '  IF :iv_id > 0 THEN',
    '    DECLARE lv_i INT;',
    '    DECLARE lv_i INT;', // 12 in an IF branch
    '  END IF;',
    'END;',
    'DO (IN a INT => 1, IN a INT => 2) BEGIN END;', // 15
    'CREATE FUNCTION f_dup (iv INT) RETURNS r1 INT, r1 INT AS BEGIN r1 = :iv; END;', // 16
  ].join('\n');
  assert.deepEqual(writes(text), ['404 IV_ID@1', '404 lv_h@2', '404 lv_a@5', '404 lv_b@6', '404 lv_c@8', '404 lv_c@9', '404 lv_i@12', '404 a@15', '404 r1@16']);
  const messages = analyzeDocument({ languageId: 'hanasql', text, options: {} })
    .filter((d) => d.ruleId === 'HANA-LINT-404')
    .map((d) => `${d.severity} ${d.message}`);
  assert.deepEqual([...new Set(messages)].sort(), [
    "error Duplicate declaration of 'lv_a': this block already declares it.",
    "error Duplicate declaration of 'lv_b': this block already declares it.",
    "error Duplicate declaration of 'lv_c': this block already declares it.",
    "error Duplicate declaration of 'lv_h': the declaration section already declares it.",
    "error Duplicate declaration of 'lv_i': this block already declares it.",
    "error Duplicate parameter 'IV_ID': the parameter list already has it.",
    "error Duplicate parameter 'a': the parameter list already has it.",
    "error Duplicate return value 'r1': the RETURNS list already has it.",
  ]);
});

test('HANA-LINT-404: hiding in nested scopes, IF branches, loops and names of two groups are silent', () => {
  const text = [
    'CREATE PROCEDURE p_scopes (IN iv_n INT, OUT ev_n INT) AS lv_h INT; BEGIN',
    '  DECLARE lv_a INT;',
    '  DECLARE i INT;',
    '  DECLARE iv_n INT;', // a parameter's name: not decided by the reference
    '  DECLARE lv_h INT;', // a header declaration's name: not decided either
    '  DECLARE CURSOR c_rows FOR SELECT id FROM orders;',
    '  DECLARE e_fail CONDITION FOR SQL_ERROR_CODE 10001;',
    '  BEGIN',
    '    DECLARE lv_a INT;', // hides the outer one
    '  END;',
    '  IF :iv_n > 0 THEN',
    '    DECLARE lv_b INT;',
    '  ELSEIF :iv_n < 0 THEN',
    '    DECLARE lv_b INT;',
    '  ELSE',
    '    DECLARE lv_b INT;',
    '  END IF;',
    '  FOR i IN 1 .. 3 DO',
    '    DECLARE i INT;', // hides the variable of the loop
    '    DECLARE lv_a INT;',
    '  END FOR;',
    '  WHILE :ev_n < 3 DO',
    '    DECLARE lv_a INT;',
    '    ev_n = :ev_n + 1;',
    '  END WHILE;',
    '  lt = SELECT 1 AS n FROM dummy;',
    '  lt = SELECT 2 AS n FROM dummy;', // an implicit table variable assigned again
    'END;',
    'CREATE FUNCTION f_ret (r INT) RETURNS r INT AS BEGIN END;', // a RETURNS name that is a parameter's: not decided
  ].join('\n');
  assert.deepEqual(writes(text), []);
});

test('HANA-LINT-405: a value that is no table assigned to an undeclared name', () => {
  const issue = ['CREATE PROCEDURE p (OUT b INT) AS', 'BEGIN', '  DECLARE x INT;', '  DECLARE x INT;', '  zz = 1;', '  b = :x;', 'END;'].join('\n');
  assert.deepEqual(writes(issue), ['404 x@4', '405 zz@5']);
  const zz = analyzeDocument({ languageId: 'hanasql', text: issue, options: {} }).find((d) => d.ruleId === 'HANA-LINT-405');
  assert.equal(zz?.severity, 'error');
  assert.equal(zz?.message, "'zz' is not declared: declare it with DECLARE before assigning a value to it.");

  const text = [
    'DO (IN iv INT => 1) BEGIN',
    '  DECLARE lv INT;',
    "  lv_s = 'a';", // 3 literal
    '  lv_m := :lv + 1;', // 4 operator, :=
    '  lv_k = ABS(:lv);', // 5 built-in scalar function
    '  lv_d = CURRENT_DATE;', // 6
    '  la[1] = 5;', // 7 array element
    '  lv_q = CASE WHEN :lv > 1 THEN 1 ELSE 0 END;', // 8
    '  lv_c = CAST(:lv AS NVARCHAR(10));', // 9
    '  lv_r = RECORD_COUNT(:la);', // 10
    '  "lv_x" = NULL;', // 11 delimited
    '  BEGIN',
    '    DECLARE lv_inner INT;',
    '  END;',
    '  lv_inner = 2;', // 15 its block has ended
    '  FOR i IN 1 .. 3 DO',
    '    lv = :i;',
    '  END FOR;',
    '  i = 4;', // 19 the loop has ended
    'END;',
  ].join('\n');
  assert.deepEqual(writes(text), ['405 lv_s@3', '405 lv_m@4', '405 lv_k@5', '405 lv_d@6', '405 la@7', '405 lv_q@8', '405 lv_c@9', '405 lv_r@10', '405 "lv_x"@11', '405 lv_inner@15', '405 i@16', '405 i@19']);
  assert.deepEqual(writes(text, { rules: { 'HANA-LINT-405': 'off' } }), []);
  assert.deepEqual(writes(text, { syntax: false }), []);
  // headerless HDI procedure
  assert.deepEqual(writes('PROCEDURE p () AS BEGIN lv = 1; END;', {}, 'hdbprocedure'), ['405 lv@1']);
  // an operator around a call, a qualified name or a library member call gives a scalar
  const around = [
    'DO BEGIN',
    '  lv_a = my_f(1) + 1;',
    '  lv_b = s.my_f(1) * 2;',
    "  lv_c = lib:f(1) || 'x';",
    '  lv_d = s.c - 1;',
    '  lv_e = "my_f"(1) / 2;',
    '  lt_a = my_f(1);',
    '  lt_b = s.c;',
    '  lt_c = my_f(1) WITH HINT (NO_INLINE);',
    'END;',
  ].join('\n');
  assert.deepEqual(writes(around), ['405 lv_a@2', '405 lv_b@3', '405 lv_c@4', '405 lv_d@5', '405 lv_e@6']);
});

test('HANA-LINT-405: a MAP_REDUCE statement binds the output tables of its reducer, not its input', () => {
  const block = (input: string, output: string): string =>
    `DO BEGIN\n  MAP_REDUCE(${input}, split_calls(${input}.day) GROUP BY day AS g, sum_calls(g.day, g, ${output}));\n  SELECT day FROM :lt_days;\nEND;`;
  const reported = (text: string): string[] =>
    analyzeDocument({ languageId: 'hanasql', text, options: {} }).filter((d) => d.ruleId === 'HANA-LINT-405').map((d) => text.slice(d.start, d.end));
  assert.deepEqual(reported(block('calls', 'lt_days')), []);
  assert.deepEqual(reported(block('calls', ':lt_days')), []);
  assert.deepEqual(reported(block(':lt_calls', 'lt_days')), ['lt_calls', 'lt_calls']);
});

test('HANA-LINT-405: declared names, implicit table variables, fields and library members are silent', () => {
  const text = [
    'CREATE PROCEDURE p_ok (IN iv INT, OUT ev INT, OUT et TABLE (n INT), INOUT cv INT) AS lv_h INT; BEGIN',
    '  DECLARE lv INT;',
    '  DECLARE i INT;',
    '  DECLARE la INT ARRAY;',
    '  DECLARE lr ROW (n INT);',
    '  DECLARE CURSOR c_rows FOR SELECT n FROM t;',
    '  iv = 1;',
    '  ev = 2;',
    '  cv = 3;',
    '  lv_h = 4;',
    '  la[1] = 5;',
    '  lr.n = 6;',
    '  new_row.n = 7;', // a row field: not a symbol of the resolver
    '  BEGIN',
    '    lv = 8;', // an outer declaration is visible
    '  END;',
    '  FOR i IN 1 .. 3 DO',
    '    i = :i;',
    '  END FOR;',
    '  FOR r AS c_rows DO',
    '    lv = r.n;',
    '  END FOR;',
    '  lt1 = SELECT n FROM t;',
    '  lt2 = :lt1;',
    '  lt3 = lt1;',
    '  lt4 = UNNEST(:la) AS (n);',
    '  lt5 = CE_COLUMN_TABLE("T");',
    '  lt6 = APPLY_FILTER(t, :lv);',
    '  lt7 = SERIES_GENERATE_INTEGER(1, 1, 10);',
    '  lt8 = my_tf(:iv);',
    "  lt9 = SQLSCRIPT_STRING:SPLIT_TO_TABLE('a,b', ',');",
    '  lt10 = s.tf(:iv);',
    '  lt11 = "my_tf"(:iv);',
    '  CALL p_other(:iv, lt12);',
    '  lt12 = SELECT n FROM :lt12;',
    '  lt1 = SELECT n FROM t WHERE n > 1;',
    '  SELECT n INTO lv FROM t;',
    '  (lv, lv_h) = f_pair(1);',
    '  et = SELECT n FROM :lt1;',
    'END;',
    'CREATE FUNCTION f_ok (a INT) RETURNS r INT AS BEGIN r = :a; END;',
    'CREATE FUNCTION f_quoted (a INT) RETURNS "rText" NVARCHAR(10), "R_N" INT AS BEGIN "rText" = :a || \'x\'; r_n = LENGTH(:"rText") + 1; END;',
    'CREATE LIBRARY lib LANGUAGE SQLSCRIPT AS BEGIN',
    '  PUBLIC VARIABLE cnt INT;',
    '  PUBLIC PROCEDURE m () AS BEGIN cnt = 1; END;',
    'END;',
  ].join('\n');
  assert.deepEqual(writes(text), []);
  // a member routine of an .hdblibrary sees the library variable; without its declaration, and in a DO block, the name is reported
  const member = 'PUBLIC PROCEDURE m () AS BEGIN cnt = 1; END;';
  assert.deepEqual(writes(`LIBRARY "app::LIB" LANGUAGE SQLSCRIPT AS BEGIN\n  PUBLIC VARIABLE cnt INT;\n  ${member}\nEND;`, {}, 'hdblibrary'), []);
  assert.deepEqual(writes(`LIBRARY "app::LIB" LANGUAGE SQLSCRIPT AS BEGIN\n  ${member}\nEND;`, {}, 'hdblibrary'), ['405 cnt@2']);
  assert.deepEqual(writes('DO BEGIN cnt = 1; END;'), ['405 cnt@1']);
});

test('HANA-LINT-406: a condition name that no declaration in scope has', () => {
  const issue = ['PROCEDURE p () AS BEGIN', '  DECLARE EXIT HANDLER FOR no_data RESIGNAL;', '  SIGNAL no_dat;', 'END;'].join('\n');
  assert.deepEqual(writes(issue, {}, 'hdbprocedure'), ['406 no_data@2', '406 no_dat@3']);
  const d = analyzeDocument({ languageId: 'hdbprocedure', text: issue, options: {} }).find((x) => x.ruleId === 'HANA-LINT-406');
  assert.equal(d?.severity, 'error');
  assert.equal(d?.message, "Condition 'no_data' is not declared: declare it with DECLARE no_data CONDITION before signaling or handling it.");
  assert.deepEqual(d?.fixes, []);

  const text = [
    'CREATE PROCEDURE p_signal (IN iv INT) AS c_head CONDITION; BEGIN',
    '  DECLARE no_data CONDITION FOR SQL_ERROR_CODE 10001;',
    '  DECLARE EXIT HANDLER FOR no_data, c_hed RESIGNAL;', // 3 typo of the declaration section's condition
    '  BEGIN',
    '    DECLARE too_large CONDITION;',
    '    SIGNAL too_large;',
    '  END;',
    "  SIGNAL no_dat SET MESSAGE_TEXT = 'x';", // 8 typo
    '  RESIGNAL too_large;', // 9 its block has ended
    '  SIGNAL "no_Data";', // 10 delimited: the case differs
    '  SIGNAL x_y;', // 11 short: no fix
    'END;',
  ].join('\n');
  assert.deepEqual(writes(text), ['406 c_hed@3', '406 no_dat@8', '406 too_large@9', '406 "no_Data"@10', '406 x_y@11']);
  const fixes = analyzeDocument({ languageId: 'hanasql', text, options: {} })
    .filter((x) => x.ruleId === 'HANA-LINT-406')
    .map((x) => x.fixes.map((f) => `${f.title} ${f.isPreferred} ${f.edits.map((e) => `${text.slice(e.start, e.end)}->${e.newText}`).join()}`));
  assert.deepEqual(fixes, [
    ["Replace 'c_hed' with 'c_head' true c_hed->c_head"],
    ["Replace 'no_dat' with 'no_data' true no_dat->no_data"],
    [],
    ["Replace '\"no_Data\"' with 'no_data' true \"no_Data\"->no_data"],
    [],
  ]);
  assert.deepEqual(writes(text, { rules: { 'HANA-LINT-406': 'off' } }), []);
  assert.deepEqual(writes(text, { syntax: false }), []);
  // two conditions equally close: no fix
  const tie = 'DO BEGIN DECLARE err_a CONDITION; DECLARE err_b CONDITION; SIGNAL err_c; END;';
  assert.deepEqual(analyzeDocument({ languageId: 'hanasql', text: tie, options: {} }).find((x) => x.ruleId === 'HANA-LINT-406')?.fixes, []);
});

// Each section of the ##IF closes the inner block itself.
const COMPILED = [
  'DO BEGIN',
  '  BEGIN',
  '    DECLARE c_v CONDITION;',
  '##IF ::CURRENT_VERSION >= 2',
  '    SIGNAL c_v;',
  '  END;',
  '##ELSE',
  '    SELECT 1 FROM dummy;',
  '    SIGNAL c_v;',
  '  END;',
  '##ENDIF',
  'END;',
].join('\n');

test('HANA-LINT-406: declared conditions, error codes and unknown scopes are silent', () => {
  const text = [
    'CREATE PROCEDURE p_ok (IN iv INT) AS c_head CONDITION FOR SQL_ERROR_CODE 10002; BEGIN',
    '  DECLARE lv INT;',
    '  DECLARE c_outer CONDITION;',
    '  DECLARE EXIT HANDLER FOR c_head, c_outer, SQLEXCEPTION, SQL_ERROR_CODE 301 RESIGNAL;',
    '  BEGIN',
    '    DECLARE CONTINUE HANDLER FOR SQLEXCEPTION RESIGNAL;',
    '    SIGNAL c_outer;', // declared in an outer block
    '  END;',
    "  SIGNAL SQL_ERROR_CODE 10001 SET MESSAGE_TEXT = 'x';",
    '  SIGNAL "C_OUTER";', // the same name, delimited
    '  SIGNAL lv;', // a variable of that name: not decided
    'END;',
    'DO BEGIN',
    '  DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;',
    "  RESIGNAL SET MESSAGE_TEXT = 'y';",
    'END;',
    COMPILED,
  ].join('\n');
  assert.deepEqual(writes(text), []);
  // a library variable is a symbol, so an unknown name in a member routine is no condition either
  assert.deepEqual(writes('CREATE LIBRARY lib AS BEGIN\n  PUBLIC PROCEDURE m () AS BEGIN SIGNAL c_lib; END;\nEND;'), ['406 c_lib@2']);
  // the resolver reads both sections of the ##IF one after the other: the second SIGNAL looks outside its block
  assert.deepEqual(
    resolveSqlScriptSymbols(COMPILED).undeclaredConditions.map((c) => c.name),
    ['C_V']
  );
  // a missing `;` after RESIGNAL / SIGNAL <name>: the next statement's first word is no condition name
  assert.deepEqual(writes('DO BEGIN\n  DECLARE EXIT HANDLER FOR SQLEXCEPTION\n    RESIGNAL\n  CALL p();\nEND;'), []);
  assert.deepEqual(writes('DO BEGIN\n  DECLARE c_e CONDITION;\n  SIGNAL c_e\n  CALL p();\nEND;'), []);
  assert.deepEqual(writes('DO BEGIN\n  SIGNAL c_x\n  CALL p();\nEND;'), []);
  // outside any routine body, no scope is known
  assert.deepEqual(writes('SIGNAL c_none;'), []);
  assert.deepEqual(writes('DO BEGIN SIGNAL c_lib; END;'), ['406 c_lib@1']);
});

test('HANA-LINT-405: the block of an SQL FUNCTION has its own declarations, and the routine goes on after it', () => {
  const block = 'SQL FUNCTION RETURNS TABLE (a INTEGER) BEGIN DECLARE n INTEGER = 1; IF n = 1 THEN n = 2; END IF; RETURN SELECT :n AS a FROM dummy; END';
  const hints = (text: string): string[] => analyzeDocument({ languageId: 'hanasql', text }).map((d) => d.ruleId).filter((r) => /^HANA-(?:LINT-00[458]|PERF-006)$/.test(r));
  for (const query of [`SELECT a FROM ${block}`, `SELECT a FROM (SELECT a FROM ${block}) x`, `SELECT a FROM ${block} FOR JSON`, `SELECT a FROM ${block} WHERE a > 0`]) {
    assert.deepEqual(writes(`DO BEGIN\n  lt = ${query};\nEND;`), []);
    assert.deepEqual(writes(`DO BEGIN\n  lt = ${query};\n  zz = 1;\nEND;`), ['405 zz@3']);
    // the variable of the block is not the one of the routine
    const text = `CREATE PROCEDURE p (OUT o INTEGER) AS\nBEGIN\n  DECLARE n INTEGER = 1;\n  lt = ${query};\n  o = :n;\nEND;\nCREATE PROCEDURE q () AS\nBEGIN\n  yy = 1;\nEND;`;
    assert.deepEqual(writes(text), ['405 yy@9']);
    assert.deepEqual(hints(text), []);
  }
  // a variable that only the block reads is used
  assert.deepEqual(hints(`CREATE PROCEDURE p () AS\nBEGIN\n  DECLARE u INTEGER = 1;\n  lt = SELECT a FROM ${block.replace(':n', ':u')};\nEND;`), []);
});
