/**
 * SQLScript local symbols: resolver, Rename, Find All References, Go to Definition, Document Highlight.
 *
 * Spec: docs/specs/diagnostics/sql-intellisense.md §8 (rows of the §8.3 occurrence table, refusals of §8.4).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveSqlScriptSymbols,
  type SqlScriptOccurrence,
  type SqlScriptSymbolTable,
} from '../src/analyzer/sqlscript-symbols';
import {
  RENAME_MESSAGES,
  findSqlScriptDefinition,
  findSqlScriptHighlights,
  findSqlScriptReferences,
  prepareSqlScriptRename,
  renameSqlScriptSymbol,
  type SqlScriptRenameEdit,
} from '../src/analyzer/sqlscript-rename';

/** Offset of the `nth` (0-based) `needle` in `text`, plus `delta`. */
function at(text: string, needle: string, nth = 0, delta = 0): number {
  let i = -1;
  for (let n = 0; n <= nth; n++) {
    i = text.indexOf(needle, i + 1);
    assert.ok(i >= 0, `'${needle}' #${nth} not found`);
  }
  return i + delta;
}

/** The occurrence whose name starts at the `nth` `needle` (the `:` of `:name` skipped). */
function occ(table: SqlScriptSymbolTable, needle: string, nth = 0): SqlScriptOccurrence | undefined {
  const offset = at(table.text, needle, nth, needle.startsWith(':') ? 1 : 0);
  return table.occurrences.find((o) => o.nameStart === offset || o.start === offset);
}

function expectOcc(
  table: SqlScriptSymbolTable,
  needle: string,
  nth: number,
  row: number,
  kind: SqlScriptOccurrence['kind'],
  access: SqlScriptOccurrence['access']
): SqlScriptOccurrence {
  const o = occ(table, needle, nth);
  assert.ok(o, `no occurrence at '${needle}' #${nth}`);
  assert.deepEqual({ row: o.row, kind: o.kind, access: o.access }, { row, kind, access }, `'${needle}' #${nth}`);
  return o;
}

function expectNone(table: SqlScriptSymbolTable, needle: string, nth = 0): void {
  assert.equal(occ(table, needle, nth), undefined, `'${needle}' #${nth} must not be an occurrence`);
}

const proc = (body: string, params = ''): string => `CREATE PROCEDURE demo.p_x (${params}) AS\nBEGIN\n${body}\nEND;`;

function applyEdits(text: string, edits: readonly SqlScriptRenameEdit[]): string {
  let out = '';
  let last = 0;
  for (const e of [...edits].sort((a, b) => a.start - b.start)) {
    out += text.slice(last, e.start) + e.newText;
    last = e.end;
  }
  return out + text.slice(last);
}

function renamed(text: string, offset: number, newName: string): { text: string; edits: readonly SqlScriptRenameEdit[] } {
  const r = renameSqlScriptSymbol(text, offset, newName);
  assert.ok(r && 'edits' in r, `rename refused: ${r && 'error' in r ? r.error : 'null'}`);
  return { text: applyEdits(text, r.edits), edits: r.edits };
}

function refused(text: string, offset: number, newName: string): string {
  const r = renameSqlScriptSymbol(text, offset, newName);
  assert.ok(r && 'error' in r, 'rename was expected to be refused');
  return r.error;
}

// ---------------------------------------------------------------------------
// §8.2 symbols and scopes
// ---------------------------------------------------------------------------

test('symbols: every declaring form of §8.2 is a symbol of its kind', () => {
  const text = [
    'CREATE FUNCTION demo.f_x (IN iv_a INT, OUT ov_b INT, INOUT io_c INT) RETURNS rv_d INT, rv_e INT AS',
    '  lv_head INT;',
    'BEGIN',
    '  DECLARE lv_one, lv_two NVARCHAR(10);',
    '  DECLARE CURSOR c_rows (cp_min INT) FOR SELECT id FROM orders WHERE id > :cp_min;',
    '  DECLARE e_bad CONDITION FOR SQL_ERROR_CODE 10001;',
    '  FOR r_i IN 1 .. 3 DO',
    '    lt_tmp = SELECT * FROM orders;',
    '  END FOR;',
    '  CALL demo.p_load(:iv_a, lt_out);',
    'END;',
  ].join('\n');
  const table = resolveSqlScriptSymbols(text);
  const kinds = Object.fromEntries(table.symbols.map((s) => [s.name, s.kind]));
  assert.deepEqual(kinds, {
    IV_A: 'parameter',
    OV_B: 'parameter',
    IO_C: 'parameter',
    RV_D: 'parameter',
    RV_E: 'parameter',
    LV_HEAD: 'header-declaration',
    LV_ONE: 'variable',
    LV_TWO: 'variable',
    CP_MIN: 'cursor-parameter',
    C_ROWS: 'cursor',
    E_BAD: 'condition',
    R_I: 'loop-variable',
    LT_TMP: 'table-variable',
    LT_OUT: 'table-variable',
  });
  // The cursor parameter is read in the cursor's subquery only.
  expectOcc(table, ':cp_min', 0, 2, 'definite', 'read');
});

test('symbols: anonymous blocks, triggers and library members each have a body', () => {
  const doBlock = 'DO (IN iv_n INT => 5, OUT ov_t TABLE (v INT) => ?) BEGIN\n  ov_t = SELECT :iv_n AS v FROM DUMMY;\nEND;';
  const t1 = resolveSqlScriptSymbols(doBlock);
  assert.deepEqual(t1.symbols.map((s) => `${s.name}:${s.kind}`), ['IV_N:parameter', 'OV_T:parameter']);
  expectOcc(t1, 'ov_t', 1, 4, 'definite', 'write');
  expectNone(t1, 'v', 0); // a column of the TABLE type

  const trigger = 'CREATE TRIGGER demo.t_x AFTER INSERT ON demo.orders FOR EACH ROW\nBEGIN\n  DECLARE lv_n INT;\n  lv_n = 1;\nEND;';
  const t2 = resolveSqlScriptSymbols(trigger);
  expectOcc(t2, 'lv_n', 1, 4, 'definite', 'write');

  const library = [
    'CREATE LIBRARY demo.l_x LANGUAGE SQLSCRIPT AS BEGIN',
    '  PUBLIC VARIABLE gv_count INT;',
    '  PUBLIC PROCEDURE p_a (IN iv_k INT) AS BEGIN',
    '    DECLARE lv_k INT = :iv_k;',
    '  END;',
    '  PRIVATE FUNCTION f_b (IN iv_k INT) RETURNS rv INT AS BEGIN',
    '    rv = :iv_k;',
    '  END;',
    'END;',
  ].join('\n');
  const t3 = resolveSqlScriptSymbols(library);
  assert.equal(t3.routines.length, 2);
  const first = expectOcc(t3, ':iv_k', 0, 2, 'definite', 'read');
  const second = expectOcc(t3, ':iv_k', 1, 2, 'definite', 'read');
  assert.notEqual(first.symbol, second.symbol, 'each member has its own parameter');
  assert.equal(t3.symbols.find((s) => s.name === 'GV_COUNT')?.kind, 'library-variable');
  assert.deepEqual(t3.routines.map((r) => [r.name, r.inLibrary]), [['P_A', true], ['F_B', true]], 'the library itself is no routine');
});

test('symbols: names compare normalized (§8.2)', () => {
  const text = proc('  DECLARE lv_sum INT;\n  LV_SUM = :"LV_SUM" + :Lv_Sum;\n  "lv_sum" = 1;');
  const table = resolveSqlScriptSymbols(text);
  const decl = occ(table, 'lv_sum')!;
  for (const [needle, nth] of [['LV_SUM', 0], ['"LV_SUM"', 0], [':Lv_Sum', 0]] as const) {
    assert.equal(occ(table, needle, nth)?.symbol, decl.symbol, needle);
  }
  expectNone(table, '"lv_sum"'); // a different, undeclared name
});

test('scopes: an inner block hides an outer declaration until its END', () => {
  const text = proc([
    '  DECLARE lv_x INT = 1;',
    '  BEGIN',
    '    DECLARE lv_x INT = 2;',
    '    lv_x = :lv_x + 1;',
    '  END;',
    '  lv_x = :lv_x;',
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  const outer = occ(table, 'lv_x', 0)!.symbol;
  const inner = occ(table, 'lv_x', 1)!.symbol;
  assert.notEqual(outer, inner);
  assert.equal(occ(table, 'lv_x', 2)!.symbol, inner);
  assert.equal(occ(table, ':lv_x', 0)!.symbol, inner);
  assert.equal(occ(table, 'lv_x', 4)!.symbol, outer);
  assert.equal(occ(table, ':lv_x', 1)!.symbol, outer);
});

test('scopes: IF branches, LOOP and WHILE bodies each open a scope', () => {
  const text = proc([
    '  IF 1 = 1 THEN',
    '    DECLARE lv_b INT = 1;',
    '    lv_b = 2;',
    '  ELSEIF 2 = 2 THEN',
    '    DECLARE lv_b INT = 3;',
    '    lv_b = 4;',
    '  ELSE',
    '    lv_b = 5;',
    '  END IF;',
    '  LOOP',
    '    DECLARE lv_l INT;',
    '    BREAK;',
    '  END LOOP;',
    '  WHILE 1 = 0 DO',
    '    DECLARE lv_w INT;',
    '  END WHILE;',
    '  lv_l = 1;',
    '  lv_w = 1;',
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  const thenB = occ(table, 'lv_b', 0)!.symbol;
  const elseifB = occ(table, 'lv_b', 2)!.symbol;
  assert.notEqual(thenB, elseifB);
  assert.equal(occ(table, 'lv_b', 1)!.symbol, thenB);
  assert.equal(occ(table, 'lv_b', 3)!.symbol, elseifB);
  expectNone(table, 'lv_b', 4); // ELSE branch: no visible declaration
  expectNone(table, 'lv_l', 1); // after END LOOP
  expectNone(table, 'lv_w', 1); // after END WHILE
});

test('scopes: a handler body sees the declarations of its block', () => {
  const text = proc([
    '  DECLARE lv_err NVARCHAR(500);',
    '  DECLARE EXIT HANDLER FOR SQLEXCEPTION',
    '    BEGIN',
    '      lv_err = ::SQL_ERROR_MESSAGE;',
    '    END;',
    '  DECLARE CONTINUE HANDLER FOR SQL_ERROR_CODE 301 lv_err = \'dup\';',
    '  SELECT 1 FROM DUMMY;',
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  const decl = occ(table, 'lv_err', 0)!.symbol;
  assert.equal(expectOcc(table, 'lv_err', 1, 4, 'definite', 'write').symbol, decl);
  assert.equal(expectOcc(table, 'lv_err', 2, 4, 'definite', 'write').symbol, decl);
});

test('scopes: a loop variable named like a visible symbol is that symbol (§8.2)', () => {
  const linked = proc('  DECLARE i INT = 0;\n  FOR i IN 1 .. 3 DO\n    lv = :i;\n  END FOR;\n  RETURN;', '');
  const t1 = resolveSqlScriptSymbols(linked);
  const decl = occ(t1, 'i INT')!.symbol;
  assert.equal(expectOcc(t1, 'i IN 1', 0, 4, 'definite', 'write').symbol, decl);
  assert.equal(occ(t1, ':i')!.symbol, decl);
  assert.ok(!t1.symbols.some((s) => s.kind === 'loop-variable'));

  const own = proc('  FOR i IN 1 .. 3 DO\n    SELECT :i FROM DUMMY;\n  END FOR;\n  SELECT :i FROM DUMMY;');
  const t2 = resolveSqlScriptSymbols(own);
  assert.equal(expectOcc(t2, 'i IN 1', 0, 1, 'definite', 'write').symbol.kind, 'loop-variable');
  expectOcc(t2, ':i', 0, 2, 'definite', 'read');
  expectNone(t2, ':i', 1); // after END FOR
});

test('scopes: several routines in one file keep their own symbols', () => {
  const text = `${proc('  DECLARE lv_a INT;\n  lv_a = 1;')}\n${proc('  lv_a = 2;')}`;
  const table = resolveSqlScriptSymbols(text);
  assert.equal(table.routines.length, 2);
  expectOcc(table, 'lv_a', 1, 4, 'definite', 'write');
  expectNone(table, 'lv_a', 2);
});

test('scopes: routines without a SQLScript body have no symbols', () => {
  for (const text of [
    'CREATE PROCEDURE demo.p_r (IN a INT) LANGUAGE R AS BEGIN\n  x <- a\nEND;',
    'CREATE PROCEDURE demo.p_h (IN a INT) AS HEADER ONLY;',
    'SELECT a FROM t WHERE b = :c;',
  ]) {
    const table = resolveSqlScriptSymbols(text);
    assert.equal(table.routines.length, 0, text);
    assert.equal(table.occurrences.length, 0, text);
  }
});

// ---------------------------------------------------------------------------
// §8.3 occurrences, row by row
// ---------------------------------------------------------------------------

test('row 1: the declaring token is a write declaration', () => {
  const table = resolveSqlScriptSymbols(proc('  DECLARE lv_x INT;', 'IN iv_id INT'));
  assert.equal(expectOcc(table, 'iv_id', 0, 1, 'definite', 'write').declaration, true);
  assert.equal(expectOcc(table, 'lv_x', 0, 1, 'definite', 'write').declaration, true);
  // Negative: the type and the routine name are not symbols.
  expectNone(table, 'INT');
  expectNone(table, 'p_x');
});

test('row 2: variable references are reads, quoted ones included', () => {
  const text = proc('  DECLARE "Lv X" INT;\n  DECLARE lr ROW (lv_f INT);\n  lv = :"Lv X" + :lr.lv_f;', '');
  const table = resolveSqlScriptSymbols(`${text}`);
  expectOcc(table, ':"Lv X"', 0, 2, 'definite', 'read');
  expectOcc(table, ':lr', 0, 2, 'definite', 'read');
  // Negative: a row field after `.`, and the column of the ROW type.
  expectNone(table, 'lv_f', 1);
  expectNone(table, 'lv_f', 0);
});

test('row 3: writes through a table variable reference', () => {
  const text = proc([
    '  DECLARE lt TABLE (c1 INT, c2 INT);',
    '  INSERT INTO :lt VALUES (1, 2);',
    '  UPDATE :lt SET c1 = 3;',
    '  DELETE FROM :lt WHERE c1 = 3;',
    '  :lt.INSERT((4, 5), 1);',
    '  :lt.(c1).DELETE(1);',
    '  SELECT * FROM :lt;',
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  for (let n = 0; n < 5; n++) expectOcc(table, ':lt', n, 3, 'definite', 'write');
  // Negative: a query over the table variable only reads it.
  expectOcc(table, ':lt', 5, 2, 'definite', 'read');
  expectNone(table, 'c1', 1); // a column in SET
});

test('row 4: assignment targets are writes', () => {
  const text = proc([
    '  DECLARE lv_x INT;',
    '  DECLARE la_arr INT ARRAY;',
    '  DECLARE lr_row ROW (c1 INT);',
    '  DECLARE lt TABLE (c1 INT);',
    '  lv_x = 1;',
    '  lv_x := 2;',
    '  la_arr[2] = 3;',
    '  lr_row.c1 = 4;',
    '  lt = SELECT 1 AS c1 FROM DUMMY;',
    '  (lv_x, lv_x) = demo.f_two();',
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  expectOcc(table, 'lv_x', 1, 4, 'definite', 'write');
  expectOcc(table, 'lv_x', 2, 4, 'definite', 'write');
  expectOcc(table, 'la_arr', 1, 4, 'definite', 'write');
  expectOcc(table, 'lr_row', 1, 4, 'definite', 'write');
  expectOcc(table, 'lt =', 0, 4, 'definite', 'write');
  expectOcc(table, 'lv_x', 3, 4, 'definite', 'write');
  expectOcc(table, 'lv_x', 4, 4, 'definite', 'write');
  // Negative: the row field of the target.
  expectNone(table, 'c1 = 4');
});

test('row 5: INTO lists of SELECT, FETCH and EXEC are writes', () => {
  const text = proc([
    '  DECLARE lv_a INT;',
    '  DECLARE lv_b INT;',
    '  DECLARE CURSOR c FOR SELECT 1 AS v FROM DUMMY;',
    '  SELECT 1, 2 INTO lv_a, lv_b FROM DUMMY;',
    '  FETCH c INTO lv_a;',
    "  EXEC 'SELECT 1 FROM DUMMY' INTO lv_b;",
    '  INSERT INTO lv_a VALUES (1);',
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  expectOcc(table, 'lv_a', 1, 5, 'definite', 'write');
  expectOcc(table, 'lv_b', 1, 5, 'definite', 'write');
  expectOcc(table, 'lv_a', 2, 5, 'definite', 'write');
  expectOcc(table, 'lv_b', 2, 5, 'definite', 'write');
  // Negative: the target of INSERT INTO is a table.
  expectNone(table, 'lv_a', 3);
  assert.equal(table.roles.get(at(text, 'lv_a', 3)), 'object');
});

test('row 6: bare names in imperative expressions are reads', () => {
  const text = proc([
    '  DECLARE lv_x INT = 1;',
    "  DECLARE lv_msg NVARCHAR(100) = 'x';",
    '  DECLARE e_c CONDITION FOR SQL_ERROR_CODE 10001;',
    '  IF lv_x > 0 THEN lv_x = lv_x - 1; END IF;',
    '  WHILE lv_x < 9 DO lv_x = lv_x + 1; END WHILE;',
    '  FOR i IN 1 .. lv_x DO BREAK; END FOR;',
    '  SIGNAL e_c SET MESSAGE_TEXT = lv_msg;',
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  expectOcc(table, 'lv_x', 1, 6, 'definite', 'read');
  expectOcc(table, 'lv_x', 3, 6, 'definite', 'read');
  expectOcc(table, 'lv_x', 4, 6, 'definite', 'read');
  expectOcc(table, 'lv_x', 6, 6, 'definite', 'read');
  expectOcc(table, 'lv_x', 7, 6, 'definite', 'read');
  expectOcc(table, 'lv_msg', 1, 6, 'definite', 'read');
  const ret = resolveSqlScriptSymbols('CREATE FUNCTION demo.f (IN iv INT) RETURNS rv INT AS BEGIN\n  rv = iv;\n  RETURN iv;\nEND;');
  expectOcc(ret, 'iv', 1, 6, 'definite', 'read');
  // Negative: a built-in function call and a keyword are not names.
  const fn = resolveSqlScriptSymbols(proc('  DECLARE upper INT;\n  upper = UPPER(1);'));
  expectNone(fn, 'UPPER');
});

test('row 7: bare whole arguments of CALL and EXEC ... USING are writes', () => {
  const text = proc([
    '  DECLARE lt_in TABLE (v INT);',
    '  DECLARE lv_out INT;',
    '  CALL demo.p_y(lt_in, lv_out);',
    '  CALL demo.p_y(x => lv_out);',
    "  EXEC 'SELECT 1 FROM DUMMY' USING lv_out;",
    '  CALL demo.p_y(lv_out => :lt_in, lv_out + 1);',
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  expectOcc(table, 'lt_in', 1, 7, 'definite', 'write');
  expectOcc(table, 'lv_out', 1, 7, 'definite', 'write');
  expectOcc(table, 'lv_out', 2, 7, 'definite', 'write');
  expectOcc(table, 'lv_out', 3, 7, 'definite', 'write');
  // Negative: the left side of `=>` is the callee's parameter; `:name` stays a read (row 2); part of an expression is a read (row 6).
  expectNone(table, 'lv_out', 4);
  assert.equal(table.roles.get(at(text, 'lv_out', 4)), 'object');
  expectOcc(table, ':lt_in', 0, 2, 'definite', 'read');
  expectOcc(table, 'lv_out', 5, 6, 'definite', 'read');
  // The callee is a database object.
  assert.equal(table.roles.get(at(text, 'p_y')), 'object');
});

test('row 7: the output tables of a MAP_REDUCE statement are writes', () => {
  for (const hint of ['', ' WITH HINT (MAP_REDUCE_CONCURRENCY(2))']) {
    const text = proc(
      [
        '  DECLARE g INT = 1;',
        '  MAP_REDUCE(calls, split_calls(calls.day, :g) GROUP BY day AS g, demo.sum_calls(g.day, g, iv_min, ot_days, lt_new))' + hint + ';',
        '  ot_rest = SELECT day FROM :lt_new;',
      ].join('\n'),
      'IN iv_min INT, OUT ot_days TABLE (day DATE), OUT ot_rest TABLE (day DATE)'
    );
    const table = resolveSqlScriptSymbols(text);
    expectOcc(table, 'ot_days', 1, 7, 'definite', 'write');
    // Not declared: the statement binds it, as `CALL` does
    expectOcc(table, 'lt_new', 0, 1, 'definite', 'write');
    expectOcc(table, ':lt_new', 0, 2, 'definite', 'read');
    // A reducer has no scalar outputs
    expectOcc(table, 'iv_min', 1, 6, 'definite', 'read');
    // Negative: the input table and the reducer are database objects, and `g` is the group, not the variable
    expectNone(table, 'calls,');
    expectNone(table, 'sum_calls');
    assert.equal(table.roles.get(at(text, 'sum_calls')), 'object');
    for (const group of ['g, demo', 'g.day', 'g, iv_min']) expectNone(table, group);
    expectOcc(table, ':g)', 0, 2, 'definite', 'read');
  }
  // The assigned form has a table function as the reducer: its arguments are read
  const assigned = proc('  ot_days = MAP_REDUCE(calls, split_calls(calls.day) GROUP BY day AS g, f_sum(g.day, g, iv_min));', 'IN iv_min INT, OUT ot_days TABLE (day DATE)');
  expectOcc(resolveSqlScriptSymbols(assigned), 'iv_min', 1, 6, 'definite', 'read');
});

test('row 8: cursor names', () => {
  const text = proc([
    '  DECLARE CURSOR c_o FOR SELECT id FROM orders;',
    '  DECLARE lv INT;',
    '  OPEN c_o;',
    '  FETCH c_o INTO lv;',
    '  IF c_o::NOTFOUND THEN lv = 0; END IF;',
    '  CLOSE c_o;',
    '  FOR r AS c_o DO lv = r.id; END FOR;',
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  for (let n = 1; n <= 5; n++) expectOcc(table, 'c_o', n, 8, 'definite', 'read');
  // Negative: a field of the cursor loop row.
  expectNone(table, 'id;');
  expectOcc(table, 'r.id', 0, 6, 'definite', 'read');
});

test('row 9: condition names', () => {
  const text = proc([
    '  DECLARE e_dup CONDITION FOR SQL_ERROR_CODE 10001;',
    '  DECLARE EXIT HANDLER FOR e_dup RESIGNAL e_dup;',
    "  SIGNAL e_dup SET MESSAGE_TEXT = 'x';",
    "  SIGNAL SQL_ERROR_CODE 10002 SET MESSAGE_TEXT = 'y';",
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  for (let n = 1; n <= 3; n++) expectOcc(table, 'e_dup', n, 9, 'definite', 'read');
  // Negative: an error code and the message text are not names.
  expectNone(table, 'MESSAGE_TEXT');
});

test('row 10: bare names inside SQL statements are ambiguous', () => {
  const text = proc([
    '  DECLARE lv_id INT = 1;',
    '  DECLARE lt TABLE (id INT);',
    '  SELECT id FROM orders WHERE id = lv_id;',
    '  lt = SELECT id FROM orders WHERE id > lv_id;',
    '  DECLARE CURSOR c FOR SELECT id FROM orders WHERE id < lv_id;',
    '  UPDATE orders SET id = lv_id WHERE id = :lv_id;',
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  for (let n = 1; n <= 4; n++) expectOcc(table, 'lv_id', n, 10, 'ambiguous', null);
  // Negative: `:lv_id` inside the statement is definite; the table is an object.
  expectOcc(table, ':lv_id', 0, 2, 'definite', 'read');
  expectNone(table, 'orders');
});

test('row 11: dynamic SQL placeholders bound by USING or INTO', () => {
  const text = proc([
    '  DECLARE lv_x INT = 1;',
    '  DECLARE lv_y INT;',
    "  EXEC 'SELECT :lv_x FROM DUMMY WHERE '':lv_x'' <> :lv_y' INTO lv_y USING :lv_x;",
    "  EXEC 'SELECT :lv_x FROM DUMMY';",
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  const strings = table.occurrences.filter((o) => o.kind === 'string');
  assert.deepEqual(
    strings.map((o) => `${o.symbol.name}@${o.start}`),
    [`LV_X@${at(text, ':lv_x', 0, 1)}`, `LV_Y@${at(text, ':lv_y', 0, 1)}`],
    'the nested literal and the unbound EXEC hold no placeholder'
  );
  assert.ok(strings.every((o) => o.row === 11 && o.access === null));
});

test('row 11: the literals of one EXEC are one SQL text for nested literals', () => {
  const placeholders = (exec: string): string[] => {
    const text = proc(['  DECLARE lv_x NVARCHAR(9) = 1;', '  DECLARE lv_y INT;', `  ${exec}`].join('\n'));
    return resolveSqlScriptSymbols(text)
      .occurrences.filter((o) => o.kind === 'string')
      .map((o) => `${o.symbol.name}@${o.start - text.indexOf('EXEC')}`);
  };
  // a quoted value concatenated in: the nested literal closes in the second literal
  const quoted = "EXEC 'SELECT c FROM t WHERE a = ''' || :lv_x || ''' AND b = :lv_y' INTO lv_y;";
  assert.deepEqual(placeholders(quoted), [`LV_Y@${quoted.indexOf(':lv_y') + 1}`]);
  // a split inside a nested literal
  const split = "EXEC 'SELECT c FROM t WHERE a = ''ab' || 'c'' AND b = :lv_y' INTO lv_y;";
  assert.deepEqual(placeholders(split), [`LV_Y@${split.indexOf(':lv_y') + 1}`]);
  // negative: a nested literal that spans two literals holds no placeholder
  assert.deepEqual(placeholders("EXEC 'SELECT ''a' || ' :lv_y'' FROM DUMMY' INTO lv_y;"), []);
});

test('never an occurrence: fields, =>, type columns, keywords, comments, objects', () => {
  const text = proc([
    '  DECLARE lv_x INT;',
    '  DECLARE lt TABLE (lv_x INT);',
    '  -- lv_x in a comment',
    '  /* :lv_x */',
    '  SELECT t.lv_x FROM orders AS t;',
    '  CALL demo.p_z(lv_x => 1);',
    '  INSERT INTO orders (lv_x) VALUES (1);',
    '  SELECT * FROM lv_x;',
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  const decl = occ(table, 'lv_x')!;
  assert.equal(table.occurrences.filter((o) => o.symbol === decl.symbol).length, 1);
  assert.equal(table.roles.get(at(text, 'lv_x', 1)), 'column');
  assert.equal(table.roles.get(at(text, 'lv_x', 4)), 'column');
  assert.equal(table.roles.get(at(text, 'lv_x', 5)), 'object');
  assert.equal(table.roles.get(at(text, 'lv_x', 6)), 'column');
  assert.equal(table.roles.get(at(text, 'lv_x', 7)), 'object');
});

// ---------------------------------------------------------------------------
// §8.4 prepareRename
// ---------------------------------------------------------------------------

test('prepareRename: range without : and quotes, placeholder is the name', () => {
  const text = proc('  DECLARE "Lv X" INT;\n  lv = :"Lv X";\n  DECLARE lv_y INT;\n  lv = :lv_y;');
  assert.deepEqual(prepareSqlScriptRename(text, at(text, ':"Lv X"', 0, 3)), { start: at(text, 'Lv X', 1), end: at(text, 'Lv X', 1, 4), placeholder: 'Lv X' });
  assert.deepEqual(prepareSqlScriptRename(text, at(text, ':lv_y')), { start: at(text, ':lv_y', 0, 1), end: at(text, ':lv_y', 0, 5), placeholder: 'lv_y' });
});

test('prepareRename: each refusal of §8.4', () => {
  const text = proc([
    '  DECLARE lv_id INT;',
    '  DECLARE lt TABLE (c_col INT);',
    '  SELECT o.amount FROM orders AS o WHERE id = lv_id; -- note',
    "  lv_id = ::ROWCOUNT + LENGTH('abc');",
    '  lv_id = lv_nope;',
  ].join('\n'));
  const refusal = (needle: string, nth = 0, delta = 0): string | undefined => {
    const r = prepareSqlScriptRename(text, at(text, needle, nth, delta));
    assert.ok(r && 'error' in r, `'${needle}' must be refused`);
    return r.error;
  };
  assert.equal(refusal('lv_id', 1), RENAME_MESSAGES.ambiguous('lv_id'));
  assert.equal(refusal('amount'), RENAME_MESSAGES.column);
  assert.equal(refusal('c_col'), RENAME_MESSAGES.column);
  assert.equal(refusal('orders'), RENAME_MESSAGES.object);
  assert.equal(refusal('p_x'), RENAME_MESSAGES.object);
  assert.equal(refusal('SELECT'), RENAME_MESSAGES.element);
  assert.equal(refusal('LENGTH'), RENAME_MESSAGES.element);
  assert.equal(refusal('INT'), RENAME_MESSAGES.element);
  assert.equal(refusal('::ROWCOUNT', 0, 3), RENAME_MESSAGES.element);
  assert.equal(refusal("'abc'", 0, 2), RENAME_MESSAGES.element);
  assert.equal(refusal('note'), RENAME_MESSAGES.element);
  assert.equal(refusal('lv_nope'), RENAME_MESSAGES.undeclared('lv_nope'));
  // Positive: the declaration and a definite use can be renamed.
  assert.ok(!('error' in (prepareSqlScriptRename(text, at(text, 'lv_id')) ?? { error: '' })));
  assert.ok(!('error' in (prepareSqlScriptRename(text, at(text, 'lv_id', 2)) ?? { error: '' })));
});

test('prepareRename and the other features return nothing outside a body', () => {
  const text = 'SELECT lv_x FROM orders;\n' + proc('  DECLARE lv_x INT;');
  const offset = at(text, 'lv_x');
  assert.equal(prepareSqlScriptRename(text, offset), null);
  assert.equal(renameSqlScriptSymbol(text, offset, 'lv_y'), null);
  assert.deepEqual(findSqlScriptReferences(text, offset, true), []);
  assert.equal(findSqlScriptDefinition(text, offset), null);
  assert.deepEqual(findSqlScriptHighlights(text, offset), []);
});

// ---------------------------------------------------------------------------
// §8.4 new name, edits, conflicts
// ---------------------------------------------------------------------------

test('rename: the new name is written as typed, quoted at every occurrence', () => {
  const text = proc('  DECLARE lv_a INT;\n  lv_a = :lv_a + 1;');
  assert.equal(renamed(text, at(text, 'lv_a'), 'lvTotal').text, proc('  DECLARE lvTotal INT;\n  lvTotal = :lvTotal + 1;'));
  assert.equal(renamed(text, at(text, 'lv_a'), '"New Name"').text, proc('  DECLARE "New Name" INT;\n  "New Name" = :"New Name" + 1;'));
  // A quoted old name is replaced with its quotes.
  const quoted = proc('  DECLARE "Old" INT;\n  "Old" = :"Old";');
  assert.equal(renamed(quoted, at(quoted, 'Old'), 'lv_new').text, proc('  DECLARE lv_new INT;\n  lv_new = :lv_new;'));
});

test('rename: invalid new names are refused', () => {
  const text = proc('  DECLARE lv_a INT;');
  for (const bad of ['lv a', '1abc', 'SELECT', 'begin', '"', 'a-b']) {
    assert.equal(refused(text, at(text, 'lv_a'), bad), RENAME_MESSAGES.invalid(bad), bad);
  }
});

test('rename: confirmation labels for ambiguous, placeholder and parameter edits', () => {
  const text = proc([
    '  SELECT id FROM orders WHERE id = iv_id;',
    "  EXEC 'SELECT :iv_id FROM DUMMY' USING :iv_id;",
    '  lv = :iv_id;',
  ].join('\n'), 'IN iv_id INT');
  const { edits } = renamed(text, at(text, 'iv_id'), 'iv_key');
  assert.deepEqual(
    edits.map((e) => [text.slice(e.start, e.end), e.confirmation ?? null]),
    [
      ['iv_id', "Changes the routine signature: callers that pass 'iv_id =>' are not updated"],
      ['iv_id', "May be a column with the same name (no ':' prefix)"],
      ['iv_id', 'Dynamic SQL placeholder'],
      ['iv_id', null],
      ['iv_id', null],
    ]
  );
  // A rename of a local variable with only definite occurrences needs no confirmation.
  const plain = proc('  DECLARE lv_a INT;\n  lv_a = 1;');
  assert.ok(renamed(plain, at(plain, 'lv_a'), 'lv_b').edits.every((e) => e.confirmation === undefined));
});

test('rename: spec §8.5 example', () => {
  const text = [
    'CREATE PROCEDURE p_tally (IN iv_limit INT, OUT ov_sum INT) AS',
    'BEGIN',
    '  DECLARE lv_sum INT = 0;',
    '  FOR i IN 1 .. :iv_limit DO',
    '    DECLARE lv_sum INT = 10;',
    '    lv_sum = :lv_sum + :i;',
    '  END FOR;',
    '  SELECT COUNT(*) INTO lv_sum',
    '    FROM orders WHERE lv_sum > 0;',
    '  ov_sum = :lv_sum;',
    'END;',
  ].join('\n');
  const a = at(text, 'lv_sum', 0);
  const b = at(text, 'lv_sum', 1);
  const { text: out, edits } = renamed(text, a, 'lv_total');
  assert.equal(edits.filter((e) => e.confirmation).length, 1, 'the WHERE occurrence needs confirmation');
  assert.equal(out.split('\n')[5], '    lv_sum = :lv_sum + :i;', 'the loop lines keep lv_sum');
  assert.match(out, /INTO lv_total\n {4}FROM orders WHERE lv_total > 0;\n {2}ov_sum = :lv_total;/);
  assert.equal(refused(text, a, 'i'), RENAME_MESSAGES.loopVariable('i', 4));
  assert.equal(refused(text, b, 'i'), RENAME_MESSAGES.hidesOuter('i', 6));
  const inner = renamed(text, b, 'lv_total');
  assert.deepEqual(inner.edits.map((e) => text.slice(0, e.start).split('\n').length), [5, 6, 6]);
});

test('rename: conflicts of §8.4', () => {
  // Same block.
  const same = proc('  DECLARE lv_a INT;\n  DECLARE lv_b INT;', 'IN iv_c INT');
  assert.equal(refused(same, at(same, 'lv_a'), 'LV_B'), RENAME_MESSAGES.sameBlock('LV_B'));
  assert.equal(refused(same, at(same, 'lv_a'), 'iv_c'), RENAME_MESSAGES.sameBlock('iv_c'), 'parameters share the body scope');
  // Positive: a case-only rename, and a name declared only in another block.
  assert.ok(renamed(same, at(same, 'lv_a'), 'LV_A').edits.length === 1);

  // An inner block declares the new name and would capture a use of the renamed symbol.
  const inner = proc('  DECLARE lv_a INT;\n  BEGIN\n    DECLARE lv_n INT;\n    lv_n = :lv_a;\n  END;');
  assert.equal(refused(inner, at(inner, 'lv_a'), 'lv_n'), RENAME_MESSAGES.innerHides('lv_n', 6));

  // The renamed symbol would hide an outer one that is used inside its scope.
  const hides = proc('  DECLARE lv_o INT;\n  BEGIN\n    DECLARE lv_a INT;\n    lv_a = :lv_o;\n  END;');
  assert.equal(refused(hides, at(hides, 'lv_a'), 'lv_o'), RENAME_MESSAGES.hidesOuter('lv_o', 6));
  // Positive: shadowing that changes no use is fine.
  const quiet = proc('  DECLARE lv_o INT;\n  BEGIN\n    DECLARE lv_a INT;\n    lv_a = 1;\n  END;\n  lv_o = 2;');
  assert.ok(renamed(quiet, at(quiet, 'lv_a'), 'lv_o').edits.length === 2);

  // An unreserved keyword in a keyword position changes how the code parses.
  const misread = proc('  DECLARE lv_a INT = 0;\n  WHILE lv_a < 3 DO\n    lv_a = lv_a + 1;\n  END WHILE;');
  assert.equal(refused(misread, at(misread, 'lv_a'), 'DO'), RENAME_MESSAGES.misread('DO', 4));
});

// ---------------------------------------------------------------------------
// §8.1 References, Definition, Highlight
// ---------------------------------------------------------------------------

/** The result of a rename, after a check that the whole text gives the same as the routine alone (§8.6). */
function sameEitherWay(text: string, offset: number, newName: string): string {
  const own = renameSqlScriptSymbol(text, offset, newName);
  assert.deepEqual(own, renameSqlScriptSymbol(text, offset, newName, { wholeText: true }), `${newName} at ${offset}`);
  return own === null ? 'none' : 'error' in own ? own.error : 'edits';
}

test('rename: the check of the routine alone gives the same as that of the whole text (§8.6)', () => {
  const first = proc('  DECLARE lv_a INT = 1;\n  lv_a = :lv_a + 1;');
  const second = [
    'CREATE PROCEDURE demo.p_y (IN iv_a INT, OUT ov_b INT) AS',
    'BEGIN',
    '  DECLARE lv_a INT = :iv_a;',
    '  DECLARE lv_c INT = 0;',
    '  FOR i IN 1 .. 3 DO',
    '    DECLARE lv_d INT = :lv_a;',
    '    lv_c = :lv_c + :i + :lv_d + :lv_a;',
    '  END FOR;',
    '  WHILE :lv_c > 5 DO lv_c = :lv_c - 1; END WHILE;',
    '  SELECT COUNT(*) INTO ov_b FROM orders WHERE lv_c > :lv_a;',
    'END;',
  ].join('\n');
  const block = 'DO (IN p INT => 1) BEGIN DECLARE q INT = :p; SELECT :q FROM DUMMY; END;';
  const query = 'SELECT SQL FUNCTION (IN a INT => 1) RETURNS r INT BEGIN DECLARE s INT = :a; r = :s; END FROM DUMMY;';
  const text = [first, second, block, query].join('\n');

  const outcomes = new Set<string>();
  const table = resolveSqlScriptSymbols(text);
  assert.ok(table.symbols.length > 10);
  for (const s of table.symbols) {
    for (const name of ['q_new', '"New Name"', 'DO', 'BEGIN', ...table.symbols.map((x) => x.name)]) outcomes.add(sameEitherWay(text, s.nameStart, name).replace(/'[^']*'/g, '<name>'));
  }
  // the lines are those of the whole text: the second procedure starts at line 6
  assert.equal(sameEitherWay(text, at(text, 'lv_a INT = :iv_a'), 'lv_d'), RENAME_MESSAGES.innerHides('lv_d', 12));
  assert.equal(sameEitherWay(text, at(text, 'lv_c INT'), 'i'), RENAME_MESSAGES.loopVariable('i', 10));
  assert.equal(sameEitherWay(text, at(text, 'lv_d INT'), 'i'), RENAME_MESSAGES.hidesOuter('i', 12));
  for (const part of ['edits', 'already declared', 'in an inner block', 'would hide', 'loop variable', 'not a valid']) {
    assert.ok([...outcomes].some((o) => o.includes(part)), `no rename with: ${part}`);
  }
});

test('rename: library members are checked with the whole library (§8.6)', () => {
  const text = [
    'LIBRARY demo.lib AS BEGIN',
    '  PUBLIC VARIABLE v_rate INT = 1;',
    '  PUBLIC PROCEDURE p_one (OUT ov_x INT) AS',
    '  BEGIN',
    '    DECLARE lv_x INT = 2;',
    '    ov_x = :v_rate + :lv_x;',
    '  END;',
    'END;',
  ].join('\n');
  // the variable of the library is only visible in the procedure because of the text around it
  assert.equal(sameEitherWay(text, at(text, 'lv_x INT'), 'v_rate'), RENAME_MESSAGES.hidesOuter('v_rate', 6));
  assert.equal(sameEitherWay(text, at(text, 'v_rate'), 'lv_x'), RENAME_MESSAGES.innerHides('lv_x', 6));
  assert.equal(sameEitherWay(text, at(text, 'lv_x INT'), 'lv_y'), 'edits');
});

test('rename: an unclosed body and broken code before a routine (§8.6)', () => {
  const open = 'CREATE PROCEDURE p_open () AS\nBEGIN\n  DECLARE lv_a INT = 1;\n  DECLARE lv_b INT = :lv_a;\n  IF :lv_b > 1 THEN';
  const broken = `SELECT FROM (;\n${open}`;
  for (const text of [open, broken]) {
    assert.equal(sameEitherWay(text, at(text, 'lv_a'), 'lv_new'), 'edits');
    assert.equal(sameEitherWay(text, at(text, 'lv_a'), 'lv_b'), RENAME_MESSAGES.sameBlock('lv_b'));
  }
});

test('rename: the words that open or close a block are no new names, so a rename keeps the end of the routine (§8.6)', () => {
  const text = proc('  DECLARE lv_a INT = 1;');
  for (const word of ['BEGIN', 'CASE', 'END', 'IF', 'FOR', 'WHILE', 'LOOP']) {
    assert.equal(refused(text, at(text, 'lv_a'), word), RENAME_MESSAGES.invalid(word));
  }
});

test('references, definition and highlights of a symbol', () => {
  const text = proc('  DECLARE lv_a INT;\n  lv_a = 1;\n  SELECT lv_a FROM DUMMY;\n  lv = :lv_a;');
  const use = at(text, ':lv_a', 0, 2);
  const names = (rs: Array<{ start: number }>): number[] => rs.map((r) => text.slice(0, r.start).split('\n').length);
  assert.deepEqual(names(findSqlScriptReferences(text, use, true)), [3, 4, 6]);
  assert.deepEqual(names(findSqlScriptReferences(text, use, false)), [4, 6], 'the declaration and the ambiguous use are left out');
  assert.deepEqual(findSqlScriptDefinition(text, use), { start: at(text, 'lv_a'), end: at(text, 'lv_a', 0, 4) });
  assert.deepEqual(
    findSqlScriptHighlights(text, at(text, 'lv_a')).map((h) => h.kind),
    ['write', 'write', 'read']
  );
  // Negative: an ambiguous occurrence is no entry point.
  assert.deepEqual(findSqlScriptReferences(text, at(text, 'lv_a', 2), true), []);
  assert.equal(findSqlScriptDefinition(text, at(text, 'lv_a', 2)), null);
});

test('resolver: a stray ELSE or ELSEIF outside an IF does not stop the walk', () => {
  const text = proc('  DECLARE lv_a INT;\n  ELSE\n  ELSEIF lv_a = 1 THEN\n  lv_a = 2;');
  const table = resolveSqlScriptSymbols(text);
  expectOcc(table, 'lv_a', 1, 4, 'definite', 'write');
});

test('resolver: a loop with a broken head opens its block, and the body goes on after it (§8.2)', () => {
  const body = (loop: string): string => proc(`  DECLARE lv INT;\n  ${loop}\n  lv = :lv + 1;`);
  for (const head of ['FOR i 1 .. 3 DO', 'FOR IN 1 .. 3 DO', 'FOR i DO', 'FOR DO', 'FOR']) {
    const text = body(`${head}\n    lv = 1;\n  END FOR;`);
    assert.equal(renamed(text, at(text, 'lv'), 'lv_new').text, text.replace(/\blv\b/g, 'lv_new'), head);
  }
  // The head gives the loop variable, which ends with the loop.
  const named = resolveSqlScriptSymbols(body('FOR i 1 .. 3 DO\n    lv = :i;\n  END FOR;\n  lv = :i;'));
  assert.equal(expectOcc(named, ':i', 0, 2, 'definite', 'read').symbol.kind, 'loop-variable');
  expectNone(named, ':i', 1);
  // Without IN, AS and DO, the name after FOR is the first statement of the loop.
  const bare = resolveSqlScriptSymbols(body('FOR\n    lv = 1;\n  END FOR;'));
  assert.deepEqual(bare.symbols.map((s) => s.name), ['LV']);
  expectOcc(bare, 'lv', 1, 4, 'definite', 'write');
});

test('resolver: the cursor in a broken loop head is read as a cursor (§8.3 row 8)', () => {
  for (const head of ['FOR r c DO', 'FOR AS c DO']) {
    const table = resolveSqlScriptSymbols(proc(`  DECLARE CURSOR c FOR SELECT 1 AS n FROM DUMMY;\n  ${head}\n    BREAK;\n  END FOR;`));
    assert.equal(expectOcc(table, 'c DO', 0, 8, 'definite', 'read').symbol.kind, 'cursor', head);
  }
  // Any other name there is a value.
  expectOcc(resolveSqlScriptSymbols(proc('  DECLARE lv INT;\n  FOR i lv DO\n  END FOR;')), 'lv DO', 0, 6, 'definite', 'read');
});

test('resolver: END <kind> closes the blocks of its kind only (§8.2)', () => {
  // A stray one closes nothing, at the top level of the body and inside another block.
  for (const kind of ['IF', 'FOR', 'WHILE', 'LOOP']) {
    const top = proc(`  DECLARE lv INT;\n  lv = 1;\n  END ${kind};\n  lv = :lv + 1;`);
    assert.equal(renamed(top, at(top, 'lv'), 'lv_new').text, top.replace(/\blv\b/g, 'lv_new'), kind);
    const inner = resolveSqlScriptSymbols(proc(`  BEGIN\n    DECLARE lv INT;\n    END ${kind};\n    lv = :lv;\n  END;\n  x = :lv;`));
    expectOcc(inner, ':lv', 0, 2, 'definite', 'read');
    expectNone(inner, ':lv', 1);
  }
  const broken = resolveSqlScriptSymbols(proc('  IF 1 = 1 THEN\n    DECLARE lv INT;\n    FOR i 1 .. 3 DO\n    END FOR;\n    lv = :lv;\n  END IF;\n  x = :lv;'));
  expectOcc(broken, ':lv', 0, 2, 'definite', 'read');
  expectNone(broken, ':lv', 1);
  // An unclosed block ends with the block around it.
  const unclosed = resolveSqlScriptSymbols(proc('  FOR i IN 1 .. 3 DO\n    IF :i = 1 THEN\n      DECLARE lv INT;\n  END FOR;\n  x = :lv + :i;'));
  expectNone(unclosed, ':lv', 0);
  expectNone(unclosed, ':i', 1);
});

test('resolver: an unclosed body (still being typed) reaches its last token', () => {
  const text = 'CREATE PROCEDURE demo.p_x (IN iv_id INT) AS\nBEGIN\n  SELECT * FROM t WHERE id = :iv_id';
  const table = resolveSqlScriptSymbols(text);
  expectOcc(table, ':iv_id', 0, 2, 'definite', 'read');
  assert.equal(table.routines[0].end, text.length);
});

test('resolver: aliases, SET targets and DDL column lists are columns, not occurrences', () => {
  const text = proc([
    '  DECLARE lv INT;',
    '  SELECT a AS lv, b lv FROM orders lv;',
    '  UPDATE orders SET lv = 1, qty = 2;',
    '  CREATE LOCAL TEMPORARY TABLE #t (lv INT);',
    '  UPSERT orders (lv) VALUES (1);',
    '  SELECT 1 FROM DUMMY WHERE 1 = lv;',
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  for (let n = 1; n <= 6; n++) {
    expectNone(table, 'lv', n);
    assert.equal(table.roles.get(at(text, 'lv', n)), 'column', `lv #${n}`);
  }
  // Positive: a bare name compared in a WHERE stays ambiguous.
  expectOcc(table, 'lv', 7, 10, 'ambiguous', null);
});

test('resolver: pragmas, calls without CALL, indexes and implicit table variables', () => {
  const text = proc([
    '  DECLARE a INT = 1;',
    "  @pushscope(@AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY'))",
    '  IF a < 2 THEN',
    '    DECLARE b INT;',
    '    @popscope()',
    '  END IF;',
    '  demo.p_load(:a, lt_out);',
    '  DECLARE la INT ARRAY;',
    '  SELECT :la[a] FROM DUMMY;',
    '  lt_copy = SELECT * FROM lt_copy;',
  ].join('\n'));
  const table = resolveSqlScriptSymbols(text);
  // The pragma no longer swallows the IF: its condition is imperative, and `b` lives in the branch.
  expectOcc(table, 'a < 2', 0, 6, 'definite', 'read');
  // `demo.p_load(...)` is a CALL: the bare output binds an implicit table variable.
  assert.equal(expectOcc(table, 'lt_out', 0, 1, 'definite', 'write').symbol.kind, 'table-variable');
  assert.equal(table.roles.get(at(text, 'p_load')), 'object');
  // An index inside SQL is a value.
  expectOcc(table, 'a]', 0, 6, 'definite', 'read');
  // The implicit table variable is not visible in its own value: `FROM lt_copy` is a table, and no table name hit.
  expectNone(table, 'lt_copy', 1);
  assert.ok(!table.tableNames.some((t) => text.slice(t.start, t.end) === 'lt_copy'));
});

test('resolver: table positions naming a visible symbol are recorded apart', () => {
  const text = proc('  DECLARE lt TABLE (id INT);\n  SELECT * FROM lt JOIN demo.lt ON 1 = 1;\n  DELETE FROM :lt;');
  const table = resolveSqlScriptSymbols(text);
  assert.deepEqual(table.tableNames.map((t) => [t.keyword, t.start]), [['FROM', at(text, 'lt', 1)]]);
  expectNone(table, 'lt', 1);
});

test('resolver: a common table expression hides a symbol of its name where its query sees it (§8.3)', () => {
  const text = proc(
    '  DECLARE id INT;\n  ot = WITH it (id) AS (SELECT n FROM it) SELECT it.n FROM it AS i, it WHERE it.id = :id AND EXISTS (SELECT n FROM :it);\n  SELECT it FROM orders;',
    'IN it TABLE (n INT), OUT ot TABLE (n INT)'
  );
  const table = resolveSqlScriptSymbols(text);
  const names = table.occurrences.filter((o) => o.symbol.name === 'IT').map((o) => [o.row, text.slice(o.tokenStart, o.end)]);
  // the declaration, the reference with ':', and the bare name of the next statement
  assert.deepEqual(names, [[1, 'it'], [2, ':it'], [10, 'it']]);
  assert.deepEqual(table.occurrences.filter((o) => o.symbol.name === 'ID').map((o) => [o.row, text.slice(o.tokenStart, o.end)]), [[1, 'id'], [2, ':id']]);
  assert.deepEqual(table.tableNames.map((t) => t.start), [at(text, 'FROM it', 0, 5)], 'only the query of the expression itself reads a table');

  // Rename leaves the expression alone and does not offer it as a possible column.
  const query = proc('  ot = WITH it AS (SELECT n FROM :it) SELECT it.n FROM it;', 'IN it TABLE (n INT), OUT ot TABLE (n INT)');
  const r = renamed(query, at(query, 'it TABLE'), 'it_rows');
  assert.equal(r.text, proc('  ot = WITH it AS (SELECT n FROM :it_rows) SELECT it.n FROM it;', 'IN it_rows TABLE (n INT), OUT ot TABLE (n INT)'));
  assert.ok(!r.edits.some((e) => e.confirmation?.startsWith('May be a column')));

  // A clause that is still being typed does not stop the walk.
  for (const part of ['WITH', 'WITH it', 'WITH it (', 'WITH it (id', 'WITH it AS (', 'WITH it AS (SELECT n FROM orders),']) {
    assert.doesNotThrow(() => resolveSqlScriptSymbols(proc(`  ot = ${part}`, 'IN it TABLE (n INT)')), part);
    assert.doesNotThrow(() => resolveSqlScriptSymbols(`CREATE PROCEDURE p (IN it TABLE (n INT)) AS\nBEGIN\n  ot = ${part}`), part);
  }
});

test('resolver: repeated declarations and undeclared assignment targets (type-rules.md §5)', () => {
  const text = [
    'CREATE PROCEDURE p (IN a INT) AS',
    'BEGIN',
    '  DECLARE x INT;',
    '  DECLARE x INT;',
    '  DECLARE x INT;',
    '  zz = 1;',
    '  lt = SELECT 1 AS n FROM dummy;',
    'END;',
  ].join('\n');
  const table = resolveSqlScriptSymbols(text);
  // each later declaration points at the first one of its scope
  assert.deepEqual(
    table.duplicates.map((d) => [d.symbol.start, d.previous.start]),
    [
      [at(text, 'x', 1), at(text, 'x', 0)],
      [at(text, 'x', 2), at(text, 'x', 0)],
    ]
  );
  assert.deepEqual(table.undeclaredWrites.map((w) => [w.name, w.start, w.routine.inLibrary]), [['ZZ', at(text, 'zz'), false]]);
  // rename still sees the last declaration as the visible one: `x` is three symbols, each its own declaration
  assert.equal(table.symbols.filter((s) => s.name === 'X').length, 3);
});

test('undeclared conditions: a condition name that names no visible symbol, with the conditions visible there', () => {
  const text = [
    'DO BEGIN',
    '  DECLARE c_outer CONDITION;',
    '  DECLARE c_hidden CONDITION;',
    '  BEGIN',
    '    DECLARE c_hidden INT;',
    '    DECLARE c_inner CONDITION;',
    '    SIGNAL c_mising;',
    '  END;',
    '  DECLARE EXIT HANDLER FOR c_outer, c_gone RESIGNAL;',
    'END;',
  ].join('\n');
  const table = resolveSqlScriptSymbols(text);
  assert.deepEqual(
    table.undeclaredConditions.map((c) => [c.name, c.start, c.visible.map((v) => v.name)]),
    [
      // the inner variable hides the outer condition of its name
      ['C_MISING', at(text, 'c_mising'), ['C_INNER', 'C_OUTER']],
      ['C_GONE', at(text, 'c_gone'), ['C_OUTER', 'C_HIDDEN']],
    ]
  );
  // a resolved condition name is a row 9 occurrence
  assert.equal(occ(table, 'c_outer', 1)?.row, 9);
});

test('resolver: a block label opens a block and is no symbol', () => {
  const text = proc('DECLARE lv INT = 0;\nload: BEGIN\n  DECLARE inner_v INT = 1;\n  lv = :inner_v;\nEND load;\nlv = :lv + 1;');
  const table = resolveSqlScriptSymbols(text);
  expectOcc(table, 'lv', 1, 4, 'definite', 'write');
  expectOcc(table, ':inner_v', 0, 2, 'definite', 'read');
  expectOcc(table, 'lv', 2, 4, 'definite', 'write');
  expectOcc(table, ':lv', 0, 2, 'definite', 'read');
  expectNone(table, 'load', 0);
  expectNone(table, 'load', 1);
  // a rename reaches the references after the block
  const edits = renameSqlScriptSymbol(text, at(text, 'lv'), 'total');
  assert.ok(edits && 'edits' in edits);
  assert.equal(applyEdits(text, edits.edits), text.replace(/\blv\b/g, 'total'));
  assert.ok(edits.edits.every((e) => e.confirmation === undefined), 'every reference is certain');
});

test('resolver: the declarations after BEGIN SEQUENTIAL EXECUTION of a routine', () => {
  for (const option of ['SEQUENTIAL EXECUTION', 'PARALLEL EXECUTION', 'AUTONOMOUS TRANSACTION']) {
    const table = resolveSqlScriptSymbols(`CREATE PROCEDURE p () AS BEGIN ${option}\nDECLARE lv INT;\nlv = 1;\nEND;`);
    assert.deepEqual(table.symbols.map((s) => s.name), ['LV'], option);
    expectOcc(table, 'lv', 1, 4, 'definite', 'write');
  }
});

test('resolver: the cursor of WHERE CURRENT OF', () => {
  const text = proc('DECLARE CURSOR c FOR SELECT id FROM t FOR UPDATE;\nUPDATE t SET id = 1 WHERE CURRENT OF c;\nDELETE FROM t WHERE CURRENT OF c;');
  const table = resolveSqlScriptSymbols(text);
  for (const needle of ['OF c', 'OF c']) assert.ok(table.occurrences.some((o) => o.start === at(text, needle, 0, 3) && o.row === 8 && o.kind === 'definite'));
  assert.equal(table.occurrences.filter((o) => o.symbol.name === 'C').length, 3);
  // a name that is no cursor stays alone
  assert.equal(resolveSqlScriptSymbols(proc('DECLARE v INT;\nUPDATE t SET id = 1 WHERE CURRENT OF v;')).occurrences.length, 1);
});

// ---------------------------------------------------------------------------
// §8.2 SQL embedded functions
// ---------------------------------------------------------------------------

/** Renames the name at the `nth` `needle` to `x_new`, and expects the names between `<` and `>` of `marked` to change. */
function expectRenamed(marked: string, needle: string, nth = 0): void {
  const text = marked.split(/<([a-z]+)>/).join('');
  const r = renamed(text, at(text, needle, nth), 'x_new');
  assert.equal(r.text, marked.replace(/<[a-z]+>/g, 'x_new'));
  assert.ok(r.edits.every((e) => e.confirmation === undefined), 'every reference is certain');
}

/** A `DO` block and an `SQL FUNCTION` in it that both declare `n`; `outer` and `inner` write the names of each. */
const hidingBlock = (outer: string, inner: string): string => `DO BEGIN
  DECLARE ${outer} INTEGER = 5;
  lt = SELECT a FROM SQL FUNCTION (IN p INTEGER => :${outer}) RETURNS TABLE (a INTEGER)
    BEGIN
      DECLARE ${inner} INTEGER = 1;
      ${inner} = :${inner} + :p;
      RETURN SELECT :${inner} AS a FROM dummy;
    END;
  ${outer} = :${outer} + 1;
END;`;

test('SQL FUNCTION: a name of the block hides that of the routine until the END', () => {
  expectRenamed(hidingBlock('<n>', 'n'), 'n INTEGER = 5');
  expectRenamed(hidingBlock('n', '<n>'), 'n INTEGER = 1');
  const text = hidingBlock('n', 'n');
  assert.equal(findSqlScriptReferences(text, at(text, 'n INTEGER = 5'), true).length, 4);
  assert.equal(findSqlScriptReferences(text, at(text, 'n INTEGER = 1'), true).length, 4);
  assert.deepEqual(findSqlScriptDefinition(text, at(text, ':n AS a', 0, 1)), { start: at(text, 'n INTEGER = 1'), end: at(text, 'n INTEGER = 1') + 1 });
  // a name that only the routine declares is seen in the block with `:`
  const table = resolveSqlScriptSymbols(proc('DECLARE n INT = 1;\nlt = SELECT a FROM SQL FUNCTION RETURNS TABLE (a INT) BEGIN n = 2; RETURN SELECT :n AS a, n AS b FROM dummy; END;'));
  expectOcc(table, ':n', 0, 2, 'definite', 'read');
  expectNone(table, 'n = 2');
  expectNone(table, 'n AS b');
  // the name after the END is an alias
  expectNone(resolveSqlScriptSymbols(proc('DECLARE n INT = 1;\nlt = SELECT a FROM SQL FUNCTION RETURNS TABLE (a INT) BEGIN RETURN SELECT 1 AS a FROM dummy; END n;')), 'n;');
});

test('SQL FUNCTION: parameters in a query outside a routine', () => {
  const query = (p: string, tail = ''): string =>
    `SELECT a FROM SQL FUNCTION (IN ${p} INTEGER => 10, IN q INTEGER => 1) RETURNS TABLE (a INTEGER)\nBEGIN\n  RETURN SELECT :${p} * :q AS a FROM dummy;\nEND${tail};`;
  expectRenamed(query('<p>'), 'p INTEGER');
  expectRenamed(`${query('p')}\n${query('<p>', ' x ORDER BY x.a')}`, ':p *', 1);
  expectRenamed(`CREATE VIEW v AS ${query('<p>')}`, 'p INTEGER');
  // in parentheses, and beside a routine with the same name
  expectRenamed(`DO BEGIN DECLARE p INTEGER = 1; p = :p; END;\nSELECT a FROM (${query('<p>').slice(0, -1)}) x;`, 'p INTEGER => ');
  assert.equal(prepareSqlScriptRename(query('p'), 2), null, 'outside the block');
  const other = `${query('p')} `;
  assert.equal(refused(other, at(other, 'p INTEGER'), 'q'), RENAME_MESSAGES.sameBlock('q'));
  assert.deepEqual(resolveSqlScriptSymbols(query('p')).routines, []);
});

test('SQL FUNCTION: variables, loops, cursors and RETURNS names of the block', () => {
  const table = resolveSqlScriptSymbols(`SELECT r FROM SQL FUNCTION (IN p TABLE (c INT) => tt) RETURNS r INTEGER, s "S"."t" BEGIN
  DECLARE v INTEGER = 1;
  DECLARE CURSOR c1 FOR SELECT c FROM :p;
  FOR i IN 1 .. :v DO v = :v + :i; END FOR;
  IF :v > 1 THEN DECLARE w INTEGER = :v; r = :w; END IF;
  lt = SELECT c FROM :p;
  SELECT COUNT(*) INTO v FROM :lt;
END v;`);
  assert.deepEqual(table.symbols.map((s) => `${s.name} ${s.kind}`), [
    'P parameter', 'R parameter', 'S parameter', 'V variable', 'C1 cursor', 'I loop-variable', 'W variable', 'LT table-variable',
  ]);
  assert.equal(table.occurrences.filter((o) => o.symbol.name === 'V').length, 7);
  // a type alone is no name
  for (const type of ['INTEGER', 'DECIMAL(10, 2)', 'INTEGER ARRAY', '"S"."tt"', 'tt']) {
    assert.deepEqual(resolveSqlScriptSymbols(`SELECT a FROM SQL FUNCTION RETURNS ${type} BEGIN RETURN 1; END;`).symbols, [], type);
  }
});

test('SQL FUNCTION: a table variable and a loop variable of the block are its own', () => {
  const body = (outer: string, inner: string): string => `DO BEGIN
  DECLARE i INTEGER = 1;
  ${outer} = SELECT 1 AS a FROM dummy;
  lt_all = SELECT a FROM SQL FUNCTION RETURNS TABLE (a INTEGER)
    BEGIN
      FOR i IN 1 .. 3 DO ${inner} = SELECT :i AS a FROM dummy; END FOR;
      RETURN :${inner};
    END;
  i = :i + RECORD_COUNT(:${outer});
END;`;
  expectRenamed(body('<lt>', 'lt'), 'lt = ');
  expectRenamed(body('lt', '<lt>'), 'lt = ', 1);
  const text = body('lt', 'lt');
  assert.equal(findSqlScriptReferences(text, at(text, 'i INTEGER'), true).length, 3);
  assert.equal(findSqlScriptReferences(text, at(text, 'i IN 1'), true).length, 2);
});

test('SQL FUNCTION: a nested one opens a scope in that of the block', () => {
  const nested = (outer: string, inner: string): string => `SELECT a FROM SQL FUNCTION (IN ${outer} INTEGER => 1) RETURNS TABLE (a INTEGER)
BEGIN
  DECLARE m INTEGER = :${outer};
  RETURN SELECT a FROM (SELECT a FROM SQL FUNCTION (IN ${inner} INTEGER => :${outer}) RETURNS TABLE (a INTEGER)
    BEGIN
      RETURN SELECT :${inner} + :m AS a FROM dummy;
    END) x WHERE x.a > :${outer};
END;`;
  expectRenamed(nested('<n>', 'n'), 'n INTEGER');
  expectRenamed(nested('n', '<n>'), 'n INTEGER', 1);
  const text = nested('n', 'n');
  assert.equal(findSqlScriptReferences(text, at(text, 'm INTEGER'), true).length, 2);
  // the inner name would hide the renamed one
  assert.match(refused(text, at(text, 'm INTEGER'), 'k9; '), /not a valid/);
  assert.equal(refused(text, at(text, 'n INTEGER', 1), 'm'), RENAME_MESSAGES.hidesOuter('m', 6));
});
