/**
 * `HANA-LINT-407`: a table variable, array or cursor where a scalar is expected, a scalar where a table is
 * expected, and an index on a value that takes none (`docs/specs/diagnostics/type-rules.md` §9).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { resolveSqlScriptSymbols } from '../src/analyzer/sqlscript-symbols';
import { type AnalyzerDiagnostic, type AnalyzerOptions } from '../src/analyzer/types';

function findings(text: string, options: Partial<AnalyzerOptions> = {}, languageId = 'hanasql'): AnalyzerDiagnostic[] {
  return analyzeDocument({ languageId, text, options })
    .filter((d) => d.ruleId === 'HANA-LINT-407')
    .sort((a, b) => a.start - b.start);
}

/** `<blamed text>@<line>` for every HANA-LINT-407 finding, in text order. */
function kinds(text: string, options: Partial<AnalyzerOptions> = {}, languageId = 'hanasql'): string[] {
  return findings(text, options, languageId).map((d) => `${text.slice(d.start, d.end)}@${text.slice(0, d.start).split('\n').length}`);
}

/** The message of the finding on `line`. */
function messageAt(text: string, line: number): string {
  const hit = findings(text).filter((d) => text.slice(0, d.start).split('\n').length === line);
  assert.equal(hit.length, 1, `line ${line}: ${JSON.stringify(hit.map((d) => d.message))}`);
  return hit[0].message;
}

const DECLARATIONS = [
  'DO BEGIN', // 1
  '  DECLARE lt_orders TABLE (id INTEGER, amount DECIMAL(15, 2));',
  '  DECLARE la_ids INTEGER ARRAY;',
  '  DECLARE la_more INTEGER ARRAY;',
  '  DECLARE lv_count INTEGER;',
  "  DECLARE lv_name NVARCHAR(20) = 'a';",
  '  DECLARE lv_flag BOOLEAN;',
  '  DECLARE CURSOR c_orders (p_id INTEGER) FOR SELECT id, amount FROM orders WHERE id = :p_id;', // 8
];

const body = (...lines: string[]): string => [...DECLARATIONS, ...lines, 'END;'].join('\n');

test('HANA-LINT-407: a table variable next to an operator, as a condition and as a scalar argument', () => {
  const text = body(
    '  IF :lt_orders > 0 THEN lv_count = 1; END IF;', // 9 comparison
    '  lv_count = :lt_orders + 1;', // 10 arithmetic, left
    '  lv_count = 2 * :lt_orders;', // 11 arithmetic, right
    "  lv_name = 'n=' || :lt_orders;", // 12 concatenation
    '  IF :lt_orders THEN lv_count = 1; END IF;', // 13 a condition by itself
    '  WHILE :lv_count < 3 AND :lt_orders DO lv_count = :lv_count + 1; END WHILE;', // 14 after AND
    '  lv_count = ABS(:lt_orders);', // 15 a scalar function
    '  lv_name = COALESCE(:lv_name, :lt_orders);', // 16 the second argument
    '  SELECT COUNT(:lt_orders) INTO lv_count FROM dummy;', // 17 an aggregate
    '  UPDATE totals SET amount = :lt_orders WHERE id = 1;', // 18 a column value
    '  IF lt_orders <> 0 THEN lv_count = 1; END IF;', // 19 a bare name
    '  lt_implicit = SELECT id FROM :lt_orders;',
    '  lv_count = :lt_implicit - 1;' // 21 an implicit table variable
  );
  assert.deepEqual(kinds(text), [
    'lt_orders@9',
    'lt_orders@10',
    'lt_orders@11',
    'lt_orders@12',
    'lt_orders@13',
    'lt_orders@14',
    'lt_orders@15',
    'lt_orders@16',
    'lt_orders@17',
    'lt_orders@18',
    'lt_orders@19',
    'lt_implicit@21',
  ]);
  assert.equal(
    messageAt(text, 9),
    "'lt_orders' is a table variable and cannot be used as a scalar value. Read a cell with :lt_orders.<column>[<index>], or use RECORD_COUNT(:lt_orders) or IS_EMPTY(:lt_orders)."
  );
  assert.equal(messageAt(text, 15), "ABS takes no table: 'lt_orders' is a table variable.");
  const [first] = findings(text);
  assert.deepEqual([first.category, first.severity, first.fixes.length], ['lint', 'error', 0]);
});

test('HANA-LINT-407: an array next to an operator, as a condition and as a scalar argument', () => {
  const text = body(
    '  lv_count = :la_ids + 1;', // 9 arithmetic
    '  IF :la_ids = :la_more THEN lv_count = 1; END IF;', // 10 `=` in a condition, both sides
    '  IF :lv_count = 1 OR :la_ids = 2 THEN lv_count = 1; END IF;', // 11 after OR
    '  SELECT id INTO lv_count FROM orders WHERE :lv_count <> :la_ids;', // 12 a comparison with a scalar in a query
    '  SELECT id INTO lv_count FROM orders WHERE :la_ids = 1;', // 13 the same with a literal
    '  IF :la_ids THEN lv_count = 1; END IF;', // 14 a condition by itself
    '  lv_count = LENGTH(:la_ids);', // 15 a scalar function
    '  lv_count = CASE WHEN :la_ids > 0 THEN 1 ELSE 0 END;' // 16 a comparison in CASE
  );
  assert.deepEqual(kinds(text), ['la_ids@9', 'la_ids@10', 'la_more@10', 'la_ids@11', 'la_ids@12', 'la_ids@13', 'la_ids@14', 'la_ids@15', 'la_ids@16']);
  assert.equal(
    messageAt(text, 9),
    "'la_ids' is an array and cannot be used as a scalar value. Read an element with :la_ids[<index>], or use CARDINALITY(:la_ids)."
  );
  assert.equal(messageAt(text, 15), "LENGTH takes no array: 'la_ids' is an array.");
});

test('HANA-LINT-407: a SQL statement compares arrays, an expression of SQLScript does not', () => {
  const text = body(
    '  SELECT id INTO lv_count FROM orders WHERE :la_ids = :la_more;',
    '  SELECT id INTO lv_count FROM orders WHERE ids <> :la_ids AND o.ids = :la_ids;', // a column may be an array
    '  SELECT CASE WHEN :la_ids = :la_more THEN 1 ELSE 0 END INTO lv_count FROM dummy;',
    '  DELETE FROM orders WHERE ids = :la_ids;',
    '  UPDATE orders SET id = 1 WHERE :la_ids = ids;',
    '  IF EXISTS (SELECT 1 FROM orders WHERE ids = :la_ids) THEN lv_count = 1; END IF;'
  );
  assert.deepEqual(kinds(text), []);
  const failing = body(
    '  WHILE :la_ids = :la_more DO lv_count = 1; END WHILE;', // 9
    '  IF (SELECT COUNT(*) FROM orders) > 1 AND :la_ids <> :la_more THEN lv_count = 1; END IF;', // 10 after a query
    '  IF :lv_count = 1 THEN lv_count = CASE WHEN :la_ids = :la_more THEN 1 ELSE 0 END; END IF;', // 11
    '  SELECT id INTO lv_count FROM orders WHERE ids = :la_ids + 1;' // 12 arithmetic
  );
  assert.deepEqual(kinds(failing), ['la_ids@9', 'la_more@9', 'la_ids@10', 'la_more@10', 'la_ids@11', 'la_more@11', 'la_ids@12']);
});

test('HANA-LINT-407: what the guides allow for a table variable and an array is silent', () => {
  const text = body(
    '  DECLARE lr_order ROW (id INTEGER, amount DECIMAL(15, 2));',
    '  lt_copy = :lt_orders;',
    '  lt_orders = SELECT id, amount FROM :lt_copy AS c INNER JOIN :lt_orders AS o ON c.id = o.id;',
    '  lt_pair = UNNEST(:la_ids, :la_more) AS (a, b);',
    '  lt_rows = UNNEST(:lt_orders) AS ((id));',
    '  lt_some = APPLY_FILTER(:lt_orders, :lv_name);',
    '  lt_seen = TRACE(:lt_orders);',
    '  lt_all = MAP_MERGE(:lt_orders, f_split(:lt_orders.id));',
    '  lv_count = RECORD_COUNT(:lt_orders) + CARDINALITY(:la_ids);',
    '  IF IS_EMPTY(:lt_orders) OR :lv_count > 0 AND NOT IS_EMPTY(:lt_copy) THEN lv_count = 1; END IF;',
    '  la_more = :la_ids || :la_more;',
    '  la_more = CONCAT(:la_ids, :la_more);',
    '  la_more = TRIM_ARRAY(:la_ids, 1);',
    '  la_more = SUBARRAY(:la_ids, 1, 2);',
    '  la_more = :la_ids;',
    '  la_more = ARRAY_AGG(:lt_orders.id ORDER BY id);',
    '  la_ids[1] = :la_ids[2] + MEMBER_AT(:la_more, 1);',
    '  lv_count = :lt_orders.id[1] + :la_ids[:lv_count];',
    '  lt_orders.amount[2] = 5;',
    '  lt_orders[1] = (1, 2.5);',
    '  :lt_orders.INSERT((2, 3.5));',
    '  :lt_orders.DELETE(:la_ids);',
    '  SELECT :la_ids FROM dummy;',
    '  INSERT INTO order_lists VALUES (1, :la_ids);',
    '  UPDATE order_lists SET ids = :la_ids, n = 1 WHERE id = :lv_count;',
    '  SELECT COUNT(*) INTO lv_count FROM :lt_orders WHERE id IN (SELECT id FROM :lt_copy);',
    '  IF :lv_count MEMBER OF :la_ids AND :lv_count > 0 THEN lv_count = 2; END IF;',
    '  DELETE FROM :lt_orders WHERE id = :lv_count;',
    '  CALL p_other(:lt_orders, :la_ids, lt_result);',
    '  lv_count = f_count(:lt_orders, :la_ids);',
    '  lt_lib = my_lib:rows(:lt_orders, :la_ids);',
    '  lv_count = app.f_count(:lt_orders);',
    '  lv_count = (SELECT COUNT(*) FROM :lt_orders) + 1;',
    '  SELECT id, amount INTO lr_order FROM :lt_orders WHERE id = 1;',
    '  lr_order = ROW(1, 2.5);',
    '  lv_count = :lr_order.id + 1;'
  );
  assert.deepEqual(kinds(text), []);
});

test('HANA-LINT-407: a scalar or an array where a table is expected', () => {
  const text = body(
    '  lt_a = SELECT * FROM :lv_count;', // 9 FROM
    '  lt_b = SELECT o.id FROM orders AS o INNER JOIN :lv_name AS n ON o.id = n.id;', // 10 JOIN
    '  DELETE FROM :lv_count WHERE id = 1;', // 11 DELETE FROM
    '  lt_c = SELECT * FROM :la_ids;', // 12 an array
    '  lt_d = UNNEST(:lv_count);', // 13 an array or a table
    '  lt_e = UNNEST(:la_ids, :lv_count, :lv_name);', // 14 the repeated argument
    '  lv_count = RECORD_COUNT(:lv_name);', // 15 a table
    '  IF IS_EMPTY(:lv_count) THEN lv_count = 1; END IF;', // 16
    '  la_more = TRIM_ARRAY(:lv_count, 1);', // 17 an array
    '  lt_f = APPLY_FILTER(:lv_count, :lv_name);', // 18 only the first argument
    '  la_more = TRIM_ARRAY(:la_ids, :lv_count);', // no finding: the second argument is a number
    '  lv_count = EXTRACT(YEAR FROM :lv_name);',
    "  lv_name = TRIM(BOTH 'x' FROM :lv_name);",
    '  SELECT id INTO lv_count FROM orders WHERE amount IS DISTINCT FROM :lv_count;',
    '  lv_count = CARDINALITY(:lv_count);' // no finding: the parameter also takes a vector
  );
  assert.deepEqual(kinds(text), ['lv_count@9', 'lv_name@10', 'lv_count@11', 'la_ids@12', 'lv_count@13', 'lv_count@14', 'lv_name@14', 'lv_name@15', 'lv_count@16', 'lv_count@17', 'lv_count@18']);
  assert.equal(messageAt(text, 9), "'lv_count' is declared as INTEGER and cannot be read as a table after FROM.");
  assert.equal(messageAt(text, 10), "'lv_name' is declared as NVARCHAR(20) and cannot be read as a table after JOIN.");
  assert.equal(messageAt(text, 12), "'la_ids' is an array and cannot be read as a table after FROM. UNNEST(:la_ids) turns it into a table.");
  assert.equal(messageAt(text, 13), "UNNEST takes an array or a table here: 'lv_count' is declared as INTEGER.");
  assert.equal(messageAt(text, 15), "RECORD_COUNT takes a table here: 'lv_name' is declared as NVARCHAR(20).");
  assert.equal(messageAt(text, 17), "TRIM_ARRAY takes an array here: 'lv_count' is declared as INTEGER.");
});

test('HANA-LINT-407: an assignment or a default whose target and value are of two kinds', () => {
  const text = body(
    '  DECLARE lv_first INTEGER = :lt_orders;', // 9 a default
    '  DECLARE lt_first TABLE (id INTEGER) = :lv_count;', // 10
    '  lv_count = :lt_orders;', // 11 a table variable to a scalar
    '  lv_count = (SELECT COUNT(*) FROM orders);', // 12 a query to a scalar
    '  lv_count = SELECT COUNT(*) FROM orders;', // 13 without parentheses
    '  lv_count = APPLY_FILTER(:lt_orders, :lv_name);', // 14 a table expression
    '  lv_count = :la_ids;', // 15 an array to a scalar
    '  lv_count = TRIM_ARRAY(:la_ids, 1);', // 16 an array expression
    '  lt_orders = :lv_count;', // 17 a scalar to a table variable
    '  lt_orders = 5;', // 18 a literal
    '  lt_orders = :lv_count + 1;', // 19 an expression
    '  lt_orders = :la_ids;', // 20 an array to a table variable
    '  la_ids = :lv_count;', // 21 a scalar to an array
    '  la_ids = :lt_orders;', // 22 a table variable to an array
    '  lv_count := :lt_orders;' // 23 with :=
  );
  assert.deepEqual(kinds(text), [
    'lt_orders@9',
    'lv_count@10',
    'lt_orders@11',
    'SELECT@12',
    'SELECT@13',
    'APPLY_FILTER(:lt_orders, :lv_name)@14',
    'la_ids@15',
    'TRIM_ARRAY(:la_ids, 1)@16',
    'lv_count@17',
    '5@18',
    ':lv_count + 1@19',
    'la_ids@20',
    'lv_count@21',
    'lt_orders@22',
    'lt_orders@23',
  ]);
  assert.equal(
    messageAt(text, 11),
    "Cannot assign table variable 'lt_orders' to 'lv_count', which is declared as INTEGER. Read a cell with :lt_orders.<column>[<index>], or select one value INTO lv_count."
  );
  assert.equal(
    messageAt(text, 12),
    "Cannot assign a query to 'lv_count', which is declared as INTEGER: such an assignment binds a table variable. Use SELECT ... INTO lv_count."
  );
  assert.equal(messageAt(text, 14), "Cannot assign a table to 'lv_count', which is declared as INTEGER. Select one value INTO lv_count.");
  assert.equal(messageAt(text, 15), "Cannot assign an array to 'lv_count', which is declared as INTEGER. Read one element with an index.");
  assert.equal(messageAt(text, 17), "Cannot assign a scalar value to table variable 'lt_orders': it takes a query, a table variable or a table function.");
  assert.equal(messageAt(text, 20), "Cannot assign an array to table variable 'lt_orders': UNNEST turns an array into a table.");
  assert.equal(
    messageAt(text, 21),
    "Cannot assign a scalar value to array 'la_ids': set one element with la_ids[<index>] = <value>, or build the array with ARRAY(...)."
  );
  assert.equal(messageAt(text, 22), "Cannot assign a table to array 'la_ids': ARRAY_AGG(:<table>.<column>) turns a column into an array.");
});

test('HANA-LINT-407: assignments of one kind, of NULL and of unknown values are silent', () => {
  const text = body(
    '  DECLARE lv_other INTEGER = :lv_count;',
    '  DECLARE lt_other TABLE (id INTEGER) = SELECT id FROM orders;',
    '  DECLARE la_other INTEGER ARRAY = ARRAY(1, 2);',
    '  DECLARE lv_sub INTEGER = (SELECT COUNT(*) FROM orders);', // a default: the guides do not show it
    '  lv_count = NULL;',
    '  lt_orders = NULL;',
    '  lv_count = f_count(:lv_count);',
    '  lt_orders = f_rows(:lv_count);',
    '  lv_count = (SELECT COUNT(*) FROM orders) + 1;',
    '  lv_count = 1 + (SELECT MAX(id) FROM orders);',
    '  lt_orders = (SELECT id, amount FROM orders);',
    '  la_ids = ARRAY(1, 2, 3);',
    '  la_ids = ARRAY_AGG(:lt_orders.id);',
    '  lv_count = :lt_orders.id[1];',
    '  lv_count = :la_ids[1];',
    '  lv_name = CURRENT_USER;',
    '  (lv_count, lv_name) = f_pair(1);'
  );
  assert.deepEqual(kinds(text), []);
});

test('HANA-LINT-407: an index on a scalar, and on a table variable that is read', () => {
  const text = body(
    '  DECLARE lr_order ROW (id INTEGER);',
    '  lv_count = :lv_count[1];', // 10 a scalar that is read
    '  lv_count[2] = 5;', // 11 a scalar that is written
    '  lv_name = :lv_name[1] || :lv_flag[2];', // 12 a string and a boolean
    '  lv_count = :lt_orders[1];', // 13 a table variable without a column
    '  lt_orders[1] = (1, 2.5);', // no finding: a row written by position
    '  lv_count = :la_ids[1] + :lt_orders.id[1];',
    '  la_ids[1] = 5;',
    '  lr_order.id = 1;'
  );
  assert.deepEqual(kinds(text), ['lv_count@10', 'lv_count@11', 'lv_name@12', 'lv_flag@12', 'lt_orders@13']);
  assert.equal(messageAt(text, 10), "'lv_count' is declared as INTEGER and takes no index: only an array element or a table cell is read by position.");
  assert.equal(messageAt(text, 13), "Table variable 'lt_orders' takes no index without a column: read a cell with :lt_orders.<column>[<index>].");
});

test('HANA-LINT-407: a cursor read as a value', () => {
  const text = body(
    '  DECLARE lr_order ROW LIKE :c_orders;', // no finding: the row type of the cursor
    '  lv_count = :c_orders;', // 10
    '  lv_count = c_orders + 1;', // 11 a bare name in an expression
    '  IF :c_orders IS NULL THEN lv_count = 0; END IF;', // 12
    '  OPEN c_orders(:lv_count);',
    '  FETCH c_orders INTO lr_order;',
    '  IF c_orders::NOTFOUND OR c_orders::ISCLOSED THEN lv_count = c_orders::ROWCOUNT; END IF;',
    '  CLOSE c_orders;',
    '  FOR r AS c_orders(1) DO lv_count = :lv_count + r.id; END FOR;',
    '  UPDATE orders SET amount = 0 WHERE CURRENT OF c_orders;',
    '  SELECT c_orders INTO lv_count FROM orders;' // no finding: a column of that name takes precedence
  );
  assert.deepEqual(kinds(text), ['c_orders@10', 'c_orders@11', 'c_orders@12']);
  assert.equal(
    messageAt(text, 10),
    "'c_orders' is a cursor and cannot be used as a value: use it in OPEN, FETCH, CLOSE or FOR ... AS c_orders, or read an attribute such as c_orders::NOTFOUND."
  );
});

test('HANA-LINT-407: named table types, library members and other unknown kinds are silent', () => {
  // A parameter of a table type the file does not define, an AUTO variable, a loop variable, a row.
  const named = [
    'CREATE PROCEDURE p_named (IN it_orders tt_orders, IN it_other app.tt_orders, IN iv_like LIKE orders.id, OUT ev_n INTEGER)',
    'AS BEGIN',
    '  DECLARE lt_typed tt_orders;',
    '  DECLARE lv_auto AUTO = f_any();',
    '  DECLARE lr_row ROW (id INTEGER);',
    '  ev_n = :it_orders + :it_other + :iv_like + :lt_typed + :lv_auto + :lr_row;',
    '  ev_n = :it_orders[1] + :lv_auto[1];',
    '  ev_n = :it_orders;',
    '  lt_x = SELECT * FROM :iv_like;',
    '  FOR i IN 1 .. 3 DO ev_n = :ev_n + :i[1]; END FOR;',
    'END;',
  ].join('\n');
  assert.deepEqual(kinds(named), []);

  // An implicit table variable bound to one name is a table only when that name is one.
  const implicit = [
    'CREATE PROCEDURE p_implicit (IN it_orders tt_orders, IN it_known TABLE (id INTEGER), OUT ev_n INTEGER)',
    'AS BEGIN',
    '  lt_unknown = :it_orders;',
    '  lt_known = :it_known;',
    '  lt_chain = :lt_known;',
    '  ev_n = :lt_unknown + 1;', // no finding
    '  ev_n = :lt_known + 1;', // 7
    '  ev_n = :lt_chain + 1;', // 8
    '  CALL p_fill(lt_bound);',
    '  ev_n = :lt_bound + 1;', // 10: bound as an output of CALL
    'END;',
  ].join('\n');
  assert.deepEqual(kinds(implicit), ['lt_known@7', 'lt_chain@8', 'lt_bound@10']);

  // In a library, a name bound to a library variable is no table.
  const library = [
    'CREATE LIBRARY lib_orders AS BEGIN',
    '  PUBLIC VARIABLE gv_total INTEGER;',
    '  PUBLIC PROCEDURE p_sum (IN it_rows TABLE (amount INTEGER), OUT ev_n INTEGER) AS BEGIN',
    '    gv_copy = :gv_total;',
    '    ev_n = :gv_copy + 1;', // no finding: gv_copy is bound to a scalar
    '    ev_n = :it_rows + 1;', // 6: a declared table parameter
    '    ev_n = lib_orders:f_count(:it_rows);',
    '  END;',
    'END;',
  ].join('\n');
  assert.deepEqual(kinds(library), ['it_rows@6']);
  assert.equal(resolveSqlScriptSymbols(library).routines[0].inLibrary, true);

  // Conditional compilation shifts the scopes; two symbols of one name in one scope are ambiguous.
  const conditional = ['DO BEGIN', '  DECLARE lt_a TABLE (id INTEGER);', '  DECLARE lv_n INTEGER;', '  ##IF debug', '  lv_n = :lt_a + 1;', '  ##END IF', 'END;'].join('\n');
  assert.deepEqual(kinds(conditional), []);
  const ambiguous = ['DO BEGIN', '  DECLARE c_data INTEGER;', '  DECLARE CURSOR c_data FOR SELECT id FROM orders;', '  DECLARE lv_n INTEGER;', '  lv_n = :c_data;', 'END;'].join('\n');
  assert.deepEqual(kinds(ambiguous), []);
});

test('HANA-LINT-407: an array where a vector is taken depends on the target platforms', () => {
  const text = [
    'DO BEGIN',
    '  DECLARE la_values REAL ARRAY;',
    '  DECLARE lv_vector REAL_VECTOR(3);',
    '  DECLARE lv_norm DOUBLE;',
    '  lv_norm = L2NORM(:la_values);', // 5
    '  lv_vector = :la_values;', // 6
    '  lv_vector = TO_REAL_VECTOR(:la_values);',
    'END;',
  ].join('\n');
  // SAP HANA Cloud converts an array to a vector.
  assert.deepEqual(kinds(text, { targetPlatforms: ['cloud'] }), []);
  assert.deepEqual(kinds(text), []);
  assert.deepEqual(kinds(text, { targetPlatforms: ['hdi'] }), ['la_values@5', 'la_values@6']);
});

test('HANA-LINT-407: routine kinds, HDI artifacts, the syntax switch and suppression', () => {
  const fn = ['CREATE FUNCTION f_sum (it_rows TABLE (amount INTEGER))', 'RETURNS rv_sum INTEGER AS', '  lt_copy TABLE (amount INTEGER);', 'BEGIN', '  rv_sum = :it_rows + :lt_copy;', 'END;'].join('\n');
  assert.deepEqual(kinds(fn), ['it_rows@5', 'lt_copy@5']);

  const hdi = ['PROCEDURE "app::p_sum" (IN it_rows TABLE (amount INTEGER), OUT ev_n INTEGER)', '  LANGUAGE SQLSCRIPT AS', 'BEGIN', '  ev_n = :it_rows;', '  ev_n = "IT_ROWS" + 1;', 'END'].join('\n');
  assert.deepEqual(kinds(hdi, {}, 'hdbprocedure'), ['it_rows@4', '"IT_ROWS"@5']);

  const text = ['DO BEGIN', '  DECLARE lt_a TABLE (id INTEGER);', '  DECLARE lv_n INTEGER;', '  lv_n = :lt_a;', 'END;'].join('\n');
  assert.deepEqual(kinds(text), ['lt_a@4']);
  assert.deepEqual(kinds(text, { syntax: false }), []);
  assert.deepEqual(kinds(text, { rules: { 'HANA-LINT-407': 'off' } }), []);
  assert.deepEqual(findings(text, { rules: { 'HANA-LINT-407': 'warning' } }).map((d) => d.severity), ['warning']);
  assert.deepEqual(kinds(text.replace('  lv_n = :lt_a;', '  -- hanasql-analyze-disable-next-line HANA-LINT-407\n  lv_n = :lt_a;')), []);
  // Outside a routine body nothing is known.
  assert.deepEqual(kinds('SELECT * FROM :lv_n WHERE :lt_a > 0;'), []);
});

test('resolver: assignments list their target, operator and value', () => {
  const text = ['DO BEGIN', '  DECLARE lv INT;', '  lv = 1 + 2;', '  la[2] := :lv;', '  lr.c = 3;', '  lt.c[1] = 4;', '  zz = 5;', '  (lv, zz) = f(1);', 'END;'].join('\n');
  const table = resolveSqlScriptSymbols(text);
  assert.deepEqual(
    table.assignments.map((a) => [
      text.slice(a.start, a.end),
      a.symbol?.name ?? null,
      a.indexed,
      a.fields,
      text.slice(a.operator.start, a.operator.end),
      text.slice(a.value.start, a.value.end),
    ]),
    [
      ['lv', 'LV', false, [], '=', '1 + 2'],
      ['la', null, true, [], ':=', ':lv'],
      ['lr', null, false, ['C'], '=', '3'],
      ['lt', null, true, ['C'], '=', '4'],
      ['zz', null, false, [], '=', '5'],
    ]
  );
});

test('HANA-LINT-407: the cursor of a loop whose head lacks AS or the loop variable is no value', () => {
  assert.deepEqual(kinds(body('  FOR r c_orders DO', '    lv_count = 1;', '  END FOR;', '  FOR AS c_orders DO', '    lv_count = 1;', '  END FOR;')), []);
  // The body is read on after the loop.
  assert.deepEqual(kinds(body('  FOR r c_orders DO', '  END FOR;', '  lv_count = :lt_orders + 1;')), ['lt_orders@11']);
});
