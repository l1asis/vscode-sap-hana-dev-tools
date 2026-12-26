/**
 * Completion of SQLScript variables after `:` (`docs/specs/diagnostics/sql-intellisense.md` §8.9): the symbols visible
 * at the cursor, also while the text is incomplete.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { getSqlScriptSymbolHover } from '../src/analyzer/sqlscript-hover';
import { getSqlCompletions, type SqlCompletionCandidate } from '../src/sql/intellisense-core';

/** The candidates at the cursor `|`. */
function complete(marked: string): readonly SqlCompletionCandidate[] {
  const offset = marked.indexOf('|');
  assert.ok(offset >= 0 && marked.indexOf('|', offset + 1) < 0, 'one cursor');
  return getSqlCompletions(marked.slice(0, offset) + marked.slice(offset + 1), offset);
}

/** The sorted labels at the cursor `|`. */
const labels = (marked: string): string[] => complete(marked).map((c) => c.label).sort();

/** The text after the candidate `label` is accepted at the cursor `|`. */
function accept(marked: string, label: string): string {
  const text = marked.replace('|', '');
  const item = complete(marked).find((c) => c.label === label);
  assert.ok(item, `${label} is offered`);
  return text.slice(0, item.replaceStart) + item.insertText + text.slice(item.replaceEnd);
}

const procedure = (body: string, params = 'iv_a INT'): string => `CREATE PROCEDURE p (${params}) AS\nBEGIN\n${body}\nEND;`;

test('variable completion: every declaring form that can be read with `:`', () => {
  assert.deepEqual(labels(procedure('  lt = SELECT * FROM orders;\n  SELECT * FROM :|;')), [':iv_a', ':lt'], 'implicit table variable');
  assert.deepEqual(labels(procedure('  CALL load(:iv_a, lt_out);\n  SELECT * FROM :|;')), [':iv_a', ':lt_out'], 'output table of a CALL');
  assert.deepEqual(
    labels('CREATE PROCEDURE p () AS\n  lv_n INT = 1;\n  CURSOR cur FOR SELECT id FROM orders;\nBEGIN\n  lv_n = :|;\nEND;'),
    [':lv_n'],
    'declaration between AS and BEGIN'
  );
  assert.deepEqual(labels(procedure('  x = :|;', 'a INT, IN b INT, OUT c INT, INOUT d INT')), [':a', ':b', ':c', ':d'], 'parameters, with a mode or none');
  assert.deepEqual(labels('CREATE FUNCTION f (a INT) RETURNS r INT AS\nBEGIN\n  r = :a;\n  r = :|;\nEND;'), [':a', ':r'], 'return value of a scalar function');
  assert.deepEqual(labels(procedure('  FOR i IN 1 .. 9 DO\n    x = :|;\n  END FOR;')), [':i', ':iv_a'], 'loop variable');
  assert.deepEqual(labels('DO (IN k INT => 5) BEGIN\n  DECLARE a, b INT;\n  a = :|;\nEND;'), [':a', ':b', ':k'], 'anonymous block');
  assert.deepEqual(
    labels('CREATE TRIGGER t AFTER UPDATE ON orders REFERENCING NEW ROW new_row, OLD TABLE AS old_tab FOR EACH ROW\nBEGIN\n  DECLARE n INT = :|;\nEND;'),
    [':new_row', ':old_tab'],
    'transition row and table'
  );
  assert.deepEqual(
    labels('CREATE LIBRARY l AS BEGIN\n  PUBLIC VARIABLE max_rows CONSTANT INT = 9;\n  PRIVATE VARIABLE hits INT;\n  PUBLIC PROCEDURE a (IN other INT) AS BEGIN END;\n  PUBLIC FUNCTION m (i INT) RETURNS r INT AS BEGIN\n    r = :|;\n  END;\nEND;'),
    [':hits', ':i', ':max_rows', ':r'],
    'library variables, but not the parameter of another member'
  );
});

test('variable completion: only what is visible at the cursor', () => {
  assert.deepEqual(labels(procedure('  BEGIN\n    DECLARE lv_in INT;\n  END;\n  IF :iv_a > 0 THEN\n    DECLARE lv_if INT;\n  ELSE\n    x = :|;\n  END IF;')), [':iv_a'], 'a block that has ended');
  assert.deepEqual(labels(`${procedure('  DECLARE lv_1 INT;', 'IN a INT')}\n${procedure('  x = :|;', 'IN b INT')}\n${procedure('  DECLARE lv_3 INT;', 'IN c INT')}`), [':b'], 'other routines of the file');
  const named = [
    '  DECLARE c_e CONDITION FOR SQL_ERROR_CODE 301;',
    '  DECLARE CURSOR cur FOR SELECT id FROM orders;',
    '  DECLARE EXIT HANDLER FOR c_e x = 1;',
  ].join('\n');
  assert.deepEqual(labels(procedure(`${named}\n  x = :|;`)), [':iv_a'], 'no condition and no cursor, also not as :CURSOR');
  assert.deepEqual(labels(procedure(`${named}\n  DECLARE lr ROW LIKE :|;`)), [':cur', ':iv_a'], 'a cursor after ROW LIKE');
  assert.deepEqual(labels(procedure('  x = :|;\n  lt = SELECT * FROM orders;\n  DECLARE y INT;')), [':iv_a'], 'declared after the cursor');
  assert.deepEqual(labels(procedure('  SELECT * FROM orders WHERE id = 1; -- :|')), [], 'comment');
  assert.deepEqual(labels(procedure("  x = ' :|';")), [], 'string');
});

test('variable completion: a hidden name is offered once, with the inner declaration', () => {
  const items = complete(procedure('  DECLARE lv INT;\n  BEGIN\n    DECLARE LV NVARCHAR(10);\n    x = :l|;\n  END;'));
  assert.deepEqual(items.map((c) => [c.label, c.detail]), [[':LV', 'DECLARE NVARCHAR(10)']]);
  // A cursor hides the variable of its name, which can then not be read.
  assert.deepEqual(labels(procedure('  DECLARE lv INT;\n  BEGIN\n    DECLARE CURSOR lv FOR SELECT 1 AS n FROM DUMMY;\n    x = :|;\n  END;')), [':iv_a']);
  // A loop variable linked to a declared one is that variable.
  assert.deepEqual(complete(procedure('  DECLARE i INT;\n  FOR i IN 1 .. 9 DO\n    x = :i|;\n  END FOR;')).filter((c) => c.label === ':i').map((c) => c.detail), ['DECLARE INT']);
});

test('variable completion: a name is not offered in the statement that declares it', () => {
  assert.deepEqual(labels(procedure('  DECLARE lv_new INT = :|;')), [':iv_a']);
  assert.deepEqual(labels(procedure('  lt = SELECT * FROM orders WHERE id = :|;')), [':iv_a']);
  assert.deepEqual(labels(procedure('  FOR i IN 1 .. :| DO\n  END FOR;')), [':iv_a']);
  assert.deepEqual(labels(procedure('  CALL load(lt_out, :|);')), [':iv_a']);
  assert.deepEqual(labels(procedure('  DECLARE CURSOR cur (c_id INT) FOR SELECT * FROM orders WHERE id = :|;')), [':c_id', ':iv_a'], 'cursor parameter in its subquery');
  assert.deepEqual(labels(procedure('  DECLARE CURSOR cur (c_id INT) FOR SELECT * FROM orders;\n  OPEN cur(:|);')), [':iv_a'], '... and only there');
});

test('variable completion: incomplete text', () => {
  const declared = '  DECLARE lv INT;\n  lt = SELECT * FROM orders;\n';
  const all = [':iv_a', ':lt', ':lv'];
  const open = `CREATE PROCEDURE p (iv_a INT) AS\nBEGIN\n${declared}`;
  for (const statement of [
    'x = :|',
    'x = :lv + :|',
    'IF :|',
    'IF :lv = 1 AND :|',
    'WHILE :|',
    'FOR i IN 1 .. :|',
    'FOR i IN :|',
    'DECLARE y INT = :|',
    'RETURN :|',
    'SELECT * FROM :|',
    'SELECT * FROM orders WHERE id = :|',
    'SELECT * FROM orders WHERE id IN (SELECT id FROM :|',
    'SELECT id INTO lv FROM orders WHERE id = :|',
    'INSERT INTO :|',
    'INSERT INTO orders VALUES (1, :|',
    'CALL load(:|',
    'CALL load(a => :|',
    'demo.load(1, :|',
    "EXEC 'SELECT 1 FROM DUMMY' USING :|",
    "EXEC 'SELECT 1 FROM DUMMY' INTO :|",
    'x = CASE WHEN :|',
    'x = :lt.id[:|',
    ':|',
  ]) {
    assert.deepEqual(labels(open + statement), all, `at the end of the text: ${statement}`);
    assert.deepEqual(labels(`${open}${statement}\n  lv = 2;\nEND;`), all, `before another statement: ${statement}`);
    assert.deepEqual(labels(`${open}${statement}\nEND;`), all, `before END: ${statement}`);
  }
  assert.deepEqual(labels(`${open}IF :lv = 1 THEN\n  BEGIN\n    DECLARE z INT;\n    x = :|`), [...all, ':z'].sort(), 'open blocks');
  assert.deepEqual(labels(`${open}FOR i 1 .. 3 DO\n  x = :|`), [':i', ...all], 'in a loop without IN');
  assert.deepEqual(labels(`${open}FOR i 1 .. 3 DO\n  lv = 1;\nEND FOR;\nx = :|`), all, 'after it');
  // An unclosed body above does not swallow the routine at the cursor.
  assert.deepEqual(labels(`${open}\nCREATE OR REPLACE PROCEDURE q (b INT) AS\nBEGIN\n  x = :|`), [':b']);
});

test('variable completion: prefix, delimited names and the replaced range', () => {
  const body = (reference: string): string => procedure(`  DECLARE "Total" INT;\n  DECLARE total_2 INT;\n  x = ${reference};`);
  assert.deepEqual(labels(body(':|')), [':"Total"', ':iv_a', ':total_2']);
  assert.deepEqual(labels(body(':TO|')), [':"Total"', ':total_2']);
  assert.equal(complete(body(':to|')).find((c) => c.label === ':"Total"')?.filterText, 'Total');
  assert.equal(accept(body(':to|'), ':"Total"'), body(':"Total"'));
  assert.equal(accept(body(':|'), ':total_2'), body(':total_2'));
  // After `:"` only delimited names; a closing quote is replaced, too.
  for (const typed of [':"|', ':"|"', ':"to|', ':"to|"']) {
    assert.deepEqual(labels(body(typed)), [':"Total"'], typed);
    assert.equal(accept(body(typed), ':"Total"'), body(':"Total"'), typed);
  }
  assert.deepEqual(labels(body(':"x|"')), []);
  assert.deepEqual(labels('DO BEGIN\n  DECLARE "a""b" INT;\n  x = :"a""|";\nEND;'), [':"a""b"']);
  // The cursor inside a name: what follows it belongs to the same reference.
  assert.deepEqual(labels(body(':tot|al_2')), [':"Total"', ':total_2']);
});

test('variable completion: the declaration of the hover card', () => {
  const text = [
    'CREATE TRIGGER t AFTER UPDATE ON orders REFERENCING NEW ROW new_row FOR EACH ROW',
    'BEGIN',
    '  DECLARE lv_tax CONSTANT DECIMAL(5, 2) := 0.19;',
    '  CALL load(:lv_tax, lt_out);',
    '  lt = SELECT * FROM :lt_out;',
    '  FOR i IN 1 .. 3 DO',
    '    x = :|;',
    '  END FOR;',
    'END;',
  ].join('\n');
  const items = new Map(complete(text).map((c) => [c.label, c]));
  assert.deepEqual(
    [...items.values()].map((c) => `${c.label} ${c.detail}`).sort(),
    [':i FOR', ':lt TABLE VARIABLE', ':lt_out TABLE VARIABLE', ':lv_tax DECLARE CONSTANT DECIMAL(5, 2)', ':new_row NEW ROW ON orders']
  );
  assert.equal(items.get(':lt_out')!.documentation, '```hanasql\n(TABLE VARIABLE) :lt_out\n```\n\nBound by `CALL load(:lv_tax, lt_out)` at line 4.');
  for (const [label, item] of items) {
    const name = label.slice(1);
    const plain = text.replace('|', name);
    assert.equal(item.kind, 'variable');
    assert.equal(getSqlScriptSymbolHover(plain, plain.indexOf(`x = :${name}`) + 5)!.markdown, item.documentation, name);
  }
});

test('variable completion: the text before the cursor where the resolver reads nothing', () => {
  assert.deepEqual(labels('DECLARE lv_a INT;\nlv_a = :|'), [':lv_a'], 'fragment');
  assert.deepEqual(labels('CREATE PROCEDURE p (IN iv INT) AS\n  SELECT * FROM t WHERE id = :|'), [':iv'], 'no BEGIN');
  assert.deepEqual(labels('CREATE PROCEDURE g (IN iv INT) LANGUAGE GRAPH AS\nBEGIN\n  BIGINT n = :|;\nEND;'), [':iv'], 'GraphScript');
  assert.deepEqual(labels('CREATE PROCEDURE p (IN iv INT) AS\nBEGIN\n  IF :iv = 1 THEN\n    iv = 1;\n  END;\n  x = :|;\nEND;'), [':iv'], 'after an END that ends the body too early');
});
