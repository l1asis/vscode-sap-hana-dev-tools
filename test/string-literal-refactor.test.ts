/**
 * Split and join string literal refactors.
 *
 * Spec: docs/specs/diagnostics/sql-intellisense.md §10.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, DEFAULT_ANALYZER_OPTIONS } from '../src/analyzer/types';
import {
  stringLiteralRefactors,
  type StringLiteralRefactorKind,
  type StringLiteralRefactorOptions,
} from '../src/sql/string-literal-refactor';

const OPTIONS: StringLiteralRefactorOptions = { indentUnit: '    ', eol: '\n', spacesAroundOperators: true };

/** `¦` marks the cursor; `«` ... `»` a selection. */
function parse(marked: string): { text: string; start: number; end: number } {
  const c = marked.indexOf('¦');
  if (c >= 0) return { text: marked.replace('¦', ''), start: c, end: c };
  const s = marked.indexOf('«');
  const e = marked.indexOf('»') - 1;
  return { text: marked.replace('«', '').replace('»', ''), start: s, end: e };
}

function run(marked: string, kind: StringLiteralRefactorKind, options = OPTIONS): string | null {
  const { text, start, end } = parse(marked);
  const r = stringLiteralRefactors(text, start, end, options).find((x) => x.kind === kind);
  return r ? applyTextEdits(text, [...r.edits]) : null;
}
const split = (marked: string, options = OPTIONS): string | null => run(marked, 'split', options);
const join = (marked: string): string | null => run(marked, 'join');

const proc = (body: string): string => `PROCEDURE p (IN a INT) AS BEGIN\n  DECLARE lv NVARCHAR(200);\n  ${body}\nEND`;

test('split: the expression positions of §10.3', () => {
  // 1. operand of a concatenation, anywhere
  assert.equal(split("SELECT 'ab ¦cd ' || c FROM t;"), "SELECT 'ab ' || 'cd ' || c FROM t;");
  assert.equal(split("SELECT c || ' ab ¦cd' FROM t;"), "SELECT c || ' ab ' || 'cd' FROM t;");
  // a tighter operator beyond the concatenation does not matter: `1 * 2` binds first either way
  assert.equal(split(proc("lv = 'ab ¦cd' || 1 * 2;")), proc("lv = 'ab ' || 'cd' || 1 * 2;"));
  // 2. the SQL of dynamic SQL
  assert.equal(split(proc("EXEC 'SELECT a FROM t1 ¦WHERE a > 0';")), proc("EXEC 'SELECT a FROM t1 ' || 'WHERE a > 0';"));
  assert.equal(split(proc("EXECUTE IMMEDIATE 'SELECT a ¦FROM t1' INTO lv;")), proc("EXECUTE IMMEDIATE 'SELECT a ' || 'FROM t1' INTO lv;"));
  assert.equal(split(proc("EXEC 'SELECT ? ¦FROM DUMMY' USING :a;")), proc("EXEC 'SELECT ? ' || 'FROM DUMMY' USING :a;"));
  // 3. the value of a scalar assignment
  assert.equal(split(proc("lv = 'first ¦second';")), proc("lv = 'first ' || 'second';"));
  assert.equal(split(proc("lv := 'first ¦second';")), proc("lv := 'first ' || 'second';"));
  // 4. the default of a declaration, in a body and between AS and BEGIN
  assert.equal(split(proc("DECLARE lv2 NVARCHAR(20) DEFAULT 'first ¦second';")), proc("DECLARE lv2 NVARCHAR(20) DEFAULT 'first ' || 'second';"));
  assert.equal(split(proc("DECLARE lv2 NVARCHAR(20) = 'first ¦second';")), proc("DECLARE lv2 NVARCHAR(20) = 'first ' || 'second';"));
  assert.equal(
    split("PROCEDURE p AS lv NVARCHAR(20) := 'first ¦second'; BEGIN SELECT :lv FROM DUMMY; END"),
    "PROCEDURE p AS lv NVARCHAR(20) := 'first ' || 'second'; BEGIN SELECT :lv FROM DUMMY; END"
  );
  // 5. the message of SIGNAL / RESIGNAL
  assert.equal(split(proc("SIGNAL SQL_ERROR_CODE 10001 SET MESSAGE_TEXT = 'Bad ¦input';")), proc("SIGNAL SQL_ERROR_CODE 10001 SET MESSAGE_TEXT = 'Bad ' || 'input';"));
});

test('split: not offered where the syntax wants one literal or the value could change', () => {
  for (const marked of [
    "COMMENT ON TABLE t IS 'Orders of ¦the shop';",
    "SELECT LOCATE(c, 'ab ¦cd') FROM t;",
    "SELECT c FROM t WHERE c = 'ab ¦cd';",
    "UPDATE t SET c = 'ab ¦cd';",
    "SELECT 'ab ¦cd' FROM DUMMY;",
    "lv = 'ab ¦cd';",
    proc("lv = 'ab ¦cd'"),
    "PROCEDURE p (IN a NVARCHAR(9) DEFAULT 'ab ¦cd') AS BEGIN SELECT :a FROM DUMMY; END",
    "DO (IN a NVARCHAR(9) => 'ab ¦cd') BEGIN SELECT :a FROM DUMMY; END;",
    proc("DECLARE CURSOR c1 FOR SELECT c FROM t WHERE c = 'ab ¦cd';"),
    proc("lv = 'ab ¦cd' * 2;"),
    "SELECT c * 'ab ¦cd' || 'x' FROM t;",
    "SELECT c || '1 ¦2' + 3 FROM t;",
    "-- 'ab ¦cd' || x",
    "SELECT /* 'ab ¦cd' || x */ 1 FROM DUMMY;",
  ]) {
    assert.equal(split(marked), null, marked);
  }
});

test('split: at the cursor, except inside an escape or a placeholder', () => {
  // between the two quotes of '' -> after the pair, or before it next to the closing quote
  assert.equal(split("SELECT 'it'¦'s here' || c FROM t;"), "SELECT 'it''' || 's here' || c FROM t;");
  assert.equal(split("SELECT 'say ''hi'¦'' || c FROM t;"), "SELECT 'say ''hi' || '''' || c FROM t;");
  // inside a word: exactly at the cursor
  assert.equal(split("SELECT 'one tw¦o' || c FROM t;"), "SELECT 'one tw' || 'o' || c FROM t;");
  assert.equal(split("SELECT 'wo¦rd' || c FROM t;"), "SELECT 'wo' || 'rd' || c FROM t;");
  assert.equal(split("SELECT 'ab¦cd ' || c FROM t;"), "SELECT 'ab' || 'cd ' || c FROM t;");
  assert.equal(split(proc("EXEC 'SELECT lv_n¦ame FROM DUMMY';")), proc("EXEC 'SELECT lv_n' || 'ame FROM DUMMY';"));
  // a :name or ?n placeholder stays whole: to before its sign, or after its name at the start of the value
  assert.equal(split(proc("EXEC 'SELECT :lv_n¦ame FROM DUMMY' USING :lv;")), proc("EXEC 'SELECT ' || ':lv_name FROM DUMMY' USING :lv;"));
  assert.equal(split(proc("EXEC 'SELECT :¦a FROM DUMMY' USING :a;")), proc("EXEC 'SELECT ' || ':a FROM DUMMY' USING :a;"));
  assert.equal(split(proc("EXEC 'SELECT ?¦1 FROM DUMMY' USING :a;")), proc("EXEC 'SELECT ' || '?1 FROM DUMMY' USING :a;"));
  assert.equal(split(proc("EXEC ':l¦v FROM DUMMY' USING :lv;")), proc("EXEC ':lv' || ' FROM DUMMY' USING :lv;"));
  assert.equal(split(proc("EXEC ':l¦v' USING :lv;")), null);
  // before the sign and after the name are not inside; ::name is a system variable, not a placeholder
  assert.equal(split(proc("EXEC 'SELECT ¦:a FROM DUMMY' USING :a;")), proc("EXEC 'SELECT ' || ':a FROM DUMMY' USING :a;"));
  assert.equal(split(proc("EXEC 'SELECT :a¦ FROM DUMMY' USING :a;")), proc("EXEC 'SELECT :a' || ' FROM DUMMY' USING :a;"));
  assert.equal(split(proc("EXEC 'SELECT ::ROW¦COUNT FROM DUMMY';")), proc("EXEC 'SELECT ::ROW' || 'COUNT FROM DUMMY';"));
  // the edges of the value and single-space parts
  assert.equal(split("SELECT '¦abc ' || c FROM t;"), null);
  assert.equal(split("SELECT 'abc ¦' || c FROM t;"), null);
  assert.equal(split("SELECT 'a ¦b' || c FROM t;"), "SELECT 'a ' || 'b' || c FROM t;");
  assert.equal(split("SELECT ' ¦b' || c FROM t;"), null);
  assert.equal(split("SELECT 'a¦ ' || c FROM t;"), null);
});

test('split: prefixes, typed and binary literals, unclosed literals and the VARCHAR limit', () => {
  assert.equal(split("SELECT N'ab ¦cd' || c FROM t;"), "SELECT N'ab ' || N'cd' || c FROM t;");
  assert.equal(split("SELECT n'ab ¦cd' || c FROM t;"), "SELECT n'ab ' || n'cd' || c FROM t;");
  assert.equal(split("SELECT X'00¦AB' || c FROM t;"), null);
  assert.equal(split("SELECT DATE'2026-¦01-01' || c FROM t;"), null);
  assert.equal(split("SELECT DATE '2026-¦01-01' || c FROM t;"), null);
  assert.equal(split("SELECT c || 'ab ¦cd"), null);
  const long = 'x '.repeat(2501);
  assert.equal(split(`SELECT '${long}¦${long}' || c FROM t;`), null);
  assert.ok(split(`SELECT N'${long}¦${long}' || c FROM t;`));
});

test('split onto a new line: the indent of the line plus one formatter unit', () => {
  const text = proc("EXEC 'SELECT a FROM t1 ¦WHERE a > 0';");
  assert.equal(run(text, 'split-line'), proc("EXEC 'SELECT a FROM t1 '\n      || 'WHERE a > 0';"));
  assert.equal(run(text, 'split-line', { ...OPTIONS, indentUnit: '\t' }), proc("EXEC 'SELECT a FROM t1 '\n  \t|| 'WHERE a > 0';"));
  assert.equal(run(text, 'split-line', { ...OPTIONS, eol: '\r\n' }), proc("EXEC 'SELECT a FROM t1 '\r\n      || 'WHERE a > 0';"));
  assert.equal(
    run("SELECT 'ab ¦cd' || c FROM t;", 'split-line', { ...OPTIONS, spacesAroundOperators: false }),
    "SELECT 'ab '\n    ||'cd' || c FROM t;"
  );
  // one more for each parenthesis that the line opens before the literal
  assert.equal(run("SELECT f(a), g(b, h('ab ¦cd' || c)) FROM t;", 'split-line'), "SELECT f(a), g(b, h('ab '\n            || 'cd' || c)) FROM t;");
  assert.equal(run("SELECT f(a,\n    b) || 'ab ¦cd' FROM t;", 'split-line'), "SELECT f(a,\n    b) || 'ab '\n        || 'cd' FROM t;");
  assert.equal(split("SELECT 'ab ¦cd' || c FROM t;", { ...OPTIONS, spacesAroundOperators: false }), "SELECT 'ab '||'cd' || c FROM t;");
});

test('join: the run of literals around the cursor or selection', () => {
  assert.equal(join(proc("EXEC 'SELECT a ' || 'FR¦OM t1';")), proc("EXEC 'SELECT a FROM t1';"));
  assert.equal(join(proc("EXEC 'SELECT a '\n      || 'FROM t1 '\n      || 'WHE¦RE a > 0';")), proc("EXEC 'SELECT a FROM t1 WHERE a > 0';"));
  assert.equal(join("SELECT '«ab»' || 'cd' || c || 'ef' FROM t;"), "SELECT 'abcd' || c || 'ef' FROM t;");
  assert.equal(join("SELECT c || 'a¦b' || 'cd' FROM t;"), "SELECT c || 'abcd' FROM t;");
  assert.equal(join("SELECT 'it''s' || ' f¦ine' || c FROM t;"), "SELECT 'it''s fine' || c FROM t;");
  assert.equal(join("SELECT N'ab' || n'c¦d' FROM DUMMY;"), "SELECT N'abcd' FROM DUMMY;");
  // the cursor on a quote or the prefix counts
  assert.equal(join("SELECT ¦N'ab' || N'cd' FROM DUMMY;"), "SELECT N'abcd' FROM DUMMY;");
  assert.equal(join("SELECT 'ab'¦ || 'cd' FROM DUMMY;"), "SELECT 'abcd' FROM DUMMY;");
  // a COMMENT ... IS chain becomes the single literal the syntax wants
  assert.equal(join("COMMENT ON TABLE t IS 'Orders of ' || 'the sh¦op';"), "COMMENT ON TABLE t IS 'Orders of the shop';");
});

test('join: not offered when the value could change', () => {
  for (const marked of [
    "SELECT 'a¦b' || c FROM t;",
    "SELECT 'a¦b' || N'cd' FROM DUMMY;",
    "SELECT X'0¦0' || X'AB' FROM DUMMY;",
    "SELECT 'ab' -- note\n || 'c¦d' FROM DUMMY;",
    "SELECT 'ab' /* note */ || 'c¦d' FROM DUMMY;",
    "SELECT 'a¦b' || '' FROM DUMMY;",
    "SELECT 'a¦b' || ' ' || 'c' FROM DUMMY;",
    "SELECT 'a¦b' || '1' + 2 FROM DUMMY;",
    "SELECT 2 * '1' || 'a¦b' FROM DUMMY;",
    "SELECT DATE '2026' || '-01¦-01' FROM DUMMY;",
    "SELECT 'a¦b' || 'cd FROM DUMMY;",
  ]) {
    assert.equal(join(marked), null, marked);
  }
  const half = 'x'.repeat(2501);
  assert.equal(join(`SELECT '${half}' || '${half}¦' FROM DUMMY;`), null);
  assert.ok(join(`SELECT N'${half}' || N'${half}¦' FROM DUMMY;`));
  // the run shrinks away from a tighter operator
  assert.equal(join("SELECT 'a¦b' || 'cd' || '1' + 2 FROM DUMMY;"), "SELECT 'abcd' || '1' + 2 FROM DUMMY;");
});

test('split then join gives back the original text', () => {
  for (const marked of [
    proc("EXEC 'SELECT a FROM t1 ¦WHERE a > 0';"),
    "SELECT N'it''s a ¦test' || c FROM t;",
    proc("lv = 'first ¦second';"),
    "SELECT 'wo¦rd' || c FROM t;",
  ]) {
    const { text } = parse(marked);
    for (const kind of ['split', 'split-line'] as const) {
      const once = run(marked, kind);
      assert.ok(once, `${kind}: ${marked}`);
      const at = once.indexOf("'", once.indexOf('||'));
      const back = stringLiteralRefactors(once, at + 1, at + 1, OPTIONS).find((r) => r.kind === 'join');
      assert.ok(back, `join after ${kind}: ${once}`);
      assert.equal(applyTextEdits(once, [...back.edits]), text);
    }
  }
});

test('a split dynamic SQL literal keeps its findings and gets no HANA-SEC-001', () => {
  const ruleIds = (text: string) =>
    analyzeDocument({ languageId: 'hdbprocedure', text, options: DEFAULT_ANALYZER_OPTIONS })
      .map((d) => d.ruleId)
      .filter((r) => r.startsWith('HANA-SYN') || r.startsWith('HANA-SEC'))
      .sort();
  for (const marked of [
    "PROCEDURE p (IN a INT) AS BEGIN EXEC 'SELECT c FROM t ¦WHERE c = ?'; END",
    "PROCEDURE p () READS SQL DATA AS BEGIN EXEC 'DELETE FROM t ¦WHERE c = 1'; END",
    "PROCEDURE p () AS BEGIN EXEC 'SELECT c FROM t ¦WHEREE c = 1'; END",
  ]) {
    const { text } = parse(marked);
    const before = ruleIds(text);
    assert.ok(before.length > 0, marked);
    assert.deepEqual(ruleIds(split(marked)!), before, marked);
    assert.deepEqual(ruleIds(run(marked, 'split-line')!), before, marked);
  }
});
