/**
 * The type rules in the block of an `SQL FUNCTION` (`docs/specs/diagnostics/type-rules.md` §1 item 6): in a routine, in
 * a query outside routines, and in the block of another `SQL FUNCTION`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import type { AnalyzerOptions } from '../src/analyzer/types';
import { parameterHints } from '../src/sql/parameter-hints';

const FILES: Record<string, string> = {
  'load.hdbprocedure': 'PROCEDURE "app::load" (IN a INTEGER, IN b INTEGER) READS SQL DATA AS BEGIN SELECT :a, :b FROM dummy; END',
  'rate.hdbfunction': 'FUNCTION "app::rate" (IN a INTEGER) RETURNS r INTEGER AS BEGIN r = :a; END',
  'tt_orders.hdbtabletype': 'TYPE "app::tt_orders" AS TABLE (id INTEGER)',
  'util.hdblibrary':
    'LIBRARY "app::util" LANGUAGE SQLSCRIPT AS BEGIN\nPUBLIC PROCEDURE show (IN a INTEGER, IN b INTEGER) READS SQL DATA AS BEGIN SELECT :a, :b FROM dummy; END;\nEND',
};
const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries(FILES)) {
  INDEX.set(path, extractSchemaContent({ text, languageId: path.split('.')[1], file: path, root: '', path }));
}
const WITH_INDEX: Partial<AnalyzerOptions> = { schemaIndex: INDEX, schemaIndexFile: 'main.sql' };

/** `<rule> <text>` for every finding of a type rule, in text order. */
function found(text: string, options: Partial<AnalyzerOptions> = {}): string[] {
  return analyzeDocument({ languageId: 'hanasql', text, options })
    .filter((d) => /^HANA-LINT-4\d\d$/.test(d.ruleId))
    .sort((a, b) => a.start - b.start)
    .map((d) => `${d.ruleId.slice(-3)} ${text.slice(d.start, d.end)}`);
}

const RETURN = 'RETURN SELECT 1 AS a FROM dummy;';
/** A query of an `SQL FUNCTION` whose block is `body`. */
const query = (body: string, header = 'RETURNS TABLE (a INTEGER)'): string => `SELECT a FROM SQL FUNCTION ${header}\nBEGIN\n${body}\nEND`;

/** The same query in every place that §1 item 6 names. */
const PLACES: Record<string, (q: string) => string> = {
  'in a routine': (q) => `DO BEGIN\n  lt_all = ${q};\n  SELECT a FROM :lt_all;\nEND;`,
  'in a subquery of a routine': (q) => `CREATE PROCEDURE p_around (OUT o INTEGER) AS\nBEGIN\n  SELECT MAX(a) INTO o FROM (${q}) x;\nEND;`,
  'outside routines': (q) => `${q};\nSELECT 1 AS b FROM dummy;`,
  'in another SQL FUNCTION': (q) => `${query(`RETURN ${q};`)};`,
  'in another SQL FUNCTION of a routine': (q) => `DO BEGIN\n  lt_all = ${query(`RETURN ${q};`)};\n  SELECT a FROM :lt_all;\nEND;`,
};

/** Asserts the findings of `q` in every place; `head`: statements before the text. */
function everywhere(q: string, expected: readonly string[], head = '', options: Partial<AnalyzerOptions> = {}): void {
  for (const [place, wrap] of Object.entries(PLACES)) assert.deepEqual(found(head + wrap(q), options), expected, `${place}: ${q}`);
}

test('writes: HANA-LINT-401 and 402, and 403 when it is on', () => {
  everywhere(query(`DECLARE c CONSTANT INTEGER = 1;\nc = 2;\n${RETURN}`), ['401 c']);
  everywhere(query(':it.DELETE(1);\nRETURN :it;', '(IN it TABLE (a INTEGER) SEARCH KEY (a) => src) RETURNS TABLE (a INTEGER)'), ['402 it']);
  const input = query('n = 2;\nRETURN SELECT :n AS a FROM dummy;', '(IN n INTEGER => 1) RETURNS TABLE (a INTEGER)');
  everywhere(input, []);
  everywhere(input, ['403 n'], '', { rules: { 'HANA-LINT-403': 'hint' } });
});

test('declarations: HANA-LINT-404, 405 and 406', () => {
  everywhere(query(`DECLARE n INTEGER = 1;\nDECLARE n INTEGER = 2;\n${RETURN}`), ['404 n']);
  everywhere(query(RETURN, '(IN p INTEGER => 1, IN p INTEGER => 2) RETURNS TABLE (a INTEGER)'), ['404 p']);
  everywhere(query('a = 1;', 'RETURNS a INTEGER, a INTEGER'), ['404 a']);
  everywhere(query(`zz = 1;\n${RETURN}`), ['405 zz']);
  everywhere(query(`BEGIN\nDECLARE n INTEGER = 1;\nn = 2;\nEND;\nn = 3;\n${RETURN}`), ['405 n']);
  everywhere(query(`IF 1 = 2 THEN\nSIGNAL e_missing;\nEND IF;\n${RETURN}`), ['406 e_missing']);
  everywhere(query(`DECLARE EXIT HANDLER FOR e_missing ${RETURN}\n${RETURN}`), ['406 e_missing']);
});

test('values: HANA-LINT-407, 408, 411 and 412', () => {
  everywhere(query(`DECLARE n INTEGER;\nDECLARE t TABLE (a INTEGER);\nn = :t;\n${RETURN}`), ['407 t']);
  everywhere(query(`DECLARE n INTEGER;\nn = 'abc';\n${RETURN}`), ["408 'abc'"]);
  everywhere(query(`DECLARE n INTEGER = 'abc';\n${RETURN}`), ["408 'abc'"]);
  everywhere(query(RETURN, "(IN p INTEGER => 'abc') RETURNS TABLE (a INTEGER)"), ["408 'abc'"]);
  everywhere(query('RETURN SELECT ABS(1, 2) AS a FROM dummy;'), ['411 ABS']);
  everywhere(query('DECLARE t TABLE (a INTEGER);\n:t.INSERT((1, 2));\nRETURN :t;'), ['412 2']);
});

test('calls: HANA-LINT-410 and 416, of the file and of the index', () => {
  const callees = 'CREATE PROCEDURE p_two (IN a INTEGER, IN b INTEGER) AS BEGIN SELECT :a, :b FROM dummy; END;\nCREATE FUNCTION f_one (IN a INTEGER) RETURNS r INTEGER AS BEGIN r = :a; END;\n';
  everywhere(query(`CALL p_two(1);\n${RETURN}`), ['410 p_two'], callees);
  everywhere(query('RETURN SELECT f_one(1, 2) AS a FROM dummy;'), ['416 2'], callees);
  // once, not as a top-level CALL of the script, too
  everywhere(query(`CALL "app::load"(1);\n${RETURN}`), ['410 "app::load"'], '', WITH_INDEX);
  everywhere(query('RETURN SELECT "app::rate"(1, 2) AS a FROM dummy;'), ['416 2'], '', WITH_INDEX);
  everywhere(query(`zz = "app::rate"(1);\n${RETURN}`), ['405 zz'], '', WITH_INDEX);
  everywhere(query(`zz = "app::rate"(1);\n${RETURN}`), []);
});

test('types: HANA-LINT-413 and 417', () => {
  everywhere(query(`DECLARE t "app::tt_ordrs";\n${RETURN}`), ['413 "app::tt_ordrs"'], '', WITH_INDEX);
  everywhere(query('RETURN SELECT 1 AS id FROM dummy;', 'RETURNS "app::tt_ordrs"'), ['413 "app::tt_ordrs"'], '', WITH_INDEX);
  everywhere(query("RETURN SELECT 'x' AS a FROM dummy;", 'RETURNS TABLE (a NVARCHAR(1073741824))'), ['417 1073741824']);
  // SAP HANA Cloud: the block takes the lengths of SQLScript, the value of a parameter those of the query around it
  const cast = "CAST('x' AS NVARCHAR(6000))";
  const q = query(`RETURN SELECT ${cast} AS a FROM dummy;`, `(IN p NVARCHAR(9) => ${cast}) RETURNS TABLE (a NVARCHAR(6000))`);
  assert.deepEqual(found(PLACES['outside routines'](q), { targetPlatforms: ['cloud'] }), ['417 6000']);
  assert.deepEqual(found(PLACES['in a routine'](q), { targetPlatforms: ['cloud'] }), []);
  assert.deepEqual(found(PLACES['outside routines'](q)), []);
});

test('HANA-LINT-414: a RETURN is compared with the RETURNS of its own block', () => {
  everywhere(query('RETURN SELECT 1 AS b FROM dummy;'), ['414 b']);
  everywhere(query('DECLARE t TABLE (b INTEGER);\nRETURN :t;'), ['414 :t']);
  everywhere(query('RETURN SELECT 1 AS id FROM dummy;', 'RETURNS "app::tt_orders"'), [], '', WITH_INDEX);
  everywhere(query('RETURN SELECT 1 AS idd FROM dummy;', 'RETURNS "app::tt_orders"'), ['414 idd'], '', WITH_INDEX);
  const outer = (inner: string, own: string): string =>
    `CREATE FUNCTION f () RETURNS TABLE (a INTEGER) AS BEGIN\nRETURN SELECT x AS ${own} FROM SQL FUNCTION RETURNS TABLE (x INTEGER)\nBEGIN RETURN SELECT 1 AS ${inner} FROM dummy; END;\nEND;`;
  assert.deepEqual(found(outer('x', 'a')), []);
  assert.deepEqual(found(outer('a', 'a')), ['414 a']);
  assert.deepEqual(found(outer('x', 'y')), ['414 y']);
});

test('valid blocks have no finding, also with names of the routine around them', () => {
  const body = [
    'DECLARE n INTEGER = :p;',
    'DECLARE i INTEGER;',
    'DECLARE t TABLE (a INTEGER);',
    'DECLARE e_own CONDITION;',
    'DECLARE EXIT HANDLER FOR e_own RETURN :t;',
    'n = :n + 1;',
    'FOR i IN 1..3 DO',
    '  n = :n + :i;',
    '  :t.INSERT((:n));',
    'END FOR;',
    't2 = :t;',
    't2 = SELECT a FROM :t2 WHERE a > ABS(:n);',
    'IF :n > 5 THEN',
    '  SIGNAL e_own;',
    'END IF;',
    'RETURN :t2;',
  ].join('\n');
  const q = query(body, '(IN p INTEGER => 1) RETURNS TABLE (a INTEGER)');
  everywhere(q, []);
  // the same names in the routine, with other types
  const around = "DECLARE n CONSTANT DATE = CURRENT_DATE;\nDECLARE t INTEGER = 1;\nDECLARE t2 NVARCHAR(10) = 'x';\nDECLARE i DATE;\nDECLARE p DATE;\nDECLARE e_own CONDITION;";
  assert.deepEqual(found(`DO BEGIN\n${around}\nlt = ${q};\nt = 2;\ni = CURRENT_DATE;\nSELECT a, :n, :t2, :p FROM :lt;\nEND;`), []);
  // a scalar function
  everywhere(query('a = ABS(-1);', 'RETURNS a INTEGER'), []);
});

test('HANA-LINT-405 and 406: a name that only the text around the block declares is not reported', () => {
  const silent = `n = 2;\nIF 1 = 2 THEN\nSIGNAL e_outer;\nEND IF;\n${RETURN}`;
  const declared = 'DECLARE n INTEGER = 1;\nDECLARE e_outer CONDITION;\n';
  assert.deepEqual(found(`DO BEGIN\n${declared}lt = ${query(silent)};\nSELECT a, :n FROM :lt;\nEND;`), []);
  assert.deepEqual(found(`${query(`${declared}RETURN ${query(silent)};`)};`), []);
  // no write to the variable around the block, so its constant and its type do not matter
  assert.deepEqual(found(`DO BEGIN\nDECLARE n CONSTANT DATE = CURRENT_DATE;\nlt = ${query(`n = 'abc';\n${RETURN}`)};\nSELECT a, :n FROM :lt;\nEND;`), []);
  // a library variable
  const library = (name: string): string => `CREATE LIBRARY l AS BEGIN\nPRIVATE VARIABLE v INTEGER = 1;\nPUBLIC PROCEDURE m () AS BEGIN\nlt = ${query(`${name} = 2;\n${RETURN}`)};\nSELECT a FROM :lt;\nEND;\nEND;`;
  assert.deepEqual(found(library('v')), []);
  assert.deepEqual(found(library('w')), ['405 w']);
  // declared after the block, or in the block of another query
  assert.deepEqual(found(`DO BEGIN\nlt = ${query(`x1 = 2;\n${RETURN}`)};\nBEGIN\nDECLARE x1 INTEGER = 1;\nSELECT a, :x1 FROM :lt;\nEND;\nEND;`), ['405 x1']);
});

test('HANA-LINT-406: only a condition of the block is a typo fix', () => {
  const fixes = (outer: string, inner: string): string[] => {
    const text = `DO BEGIN\n${outer}\nlt = ${query(`${inner}\nIF 1 = 2 THEN\nSIGNAL no_dat;\nEND IF;\n${RETURN}`)};\nSELECT a FROM :lt;\nEND;`;
    return analyzeDocument({ languageId: 'hanasql', text }).filter((d) => d.ruleId === 'HANA-LINT-406').flatMap((d) => [d.ruleId, ...d.fixes.map((f) => f.title)]);
  };
  assert.deepEqual(fixes('', 'DECLARE no_data CONDITION;'), ['HANA-LINT-406', "Replace 'no_dat' with 'no_data'"]);
  assert.deepEqual(fixes('DECLARE no_data CONDITION;', ''), ['HANA-LINT-406']);
});

test('the routine around a block decides on conditional compilation, USING aliases and library members', () => {
  const conditional = (line: string): string =>
    `CREATE PROCEDURE p_two (IN a INTEGER, IN b INTEGER) AS BEGIN SELECT :a, :b FROM dummy; END;\nCREATE PROCEDURE q () AS BEGIN\n${line}\nlt = ${query(`IF 1 = 2 THEN\nSIGNAL e_missing;\nEND IF;\nCALL p_two(1);\nRETURN SELECT ABS(1, 2) AS b FROM dummy;`)};\nSELECT a FROM :lt;\nEND;`;
  assert.deepEqual(found(conditional('')), ['406 e_missing', '410 p_two', '411 ABS', '414 b']);
  assert.deepEqual(found(conditional("##IF 'a' = 'a' THEN\n##END IF;")), []);
  const aliased = `CREATE PROCEDURE q () AS BEGIN\nUSING "app::util" AS u;\nlt = ${query(`CALL u:show(1);\n${RETURN}`)};\nSELECT a FROM :lt;\nEND;`;
  assert.deepEqual(found(aliased, WITH_INDEX), ['410 u:show']);
  const member = `CREATE LIBRARY l AS BEGIN\nPUBLIC PROCEDURE m () AS BEGIN\nlt = ${query(`CALL "app::load"(1);\nRETURN SELECT "app::rate"(1, 2) AS a FROM dummy;`)};\nSELECT a FROM :lt;\nEND;\nEND;`;
  assert.deepEqual(found(member, WITH_INDEX), []);
});

test('parameter name hints of the calls in a block, once in a script', () => {
  for (const [place, wrap] of Object.entries(PLACES)) {
    const text = wrap(query(`CALL "app::load"(1, 2);\nRETURN SELECT "app::rate"(3) AS a FROM dummy;`));
    const hints = parameterHints(text, { mode: 'all', source: { index: INDEX, file: 'main.sql' }, script: true });
    assert.deepEqual(hints.map((h) => h.name), ['a', 'b', 'a'], place);
  }
});

test('HANA-LINT-008 checks the block like a routine body', () => {
  const colon = (text: string, options: Partial<AnalyzerOptions> = {}): string[] =>
    analyzeDocument({ languageId: 'hanasql', text, options })
      .filter((d) => d.ruleId === 'HANA-LINT-008')
      .sort((a, b) => a.start - b.start)
      .map((d) => `${d.severity} ${text.slice(d.start, d.end)}`);
  const load = 'CREATE PROCEDURE p_load (IN a INTEGER) AS BEGIN SELECT :a FROM dummy; END;\n';
  const bare = query(
    'DECLARE v_id INTEGER = 1;\nDECLARE lt TABLE (a INTEGER);\nCALL p_load(v_id);\nv_id = v_id + 1;\nlt2 = SELECT a FROM lt WHERE a = v_id;\nRETURN :lt2;',
    '(IN p_id INTEGER => 1) RETURNS TABLE (a INTEGER)'
  );
  const read = query('DECLARE v_id INTEGER = 1;\nlt = SELECT id AS a FROM orders WHERE v_id = :v_id;\nRETURN SELECT a FROM :lt;');
  for (const [place, wrap] of Object.entries(PLACES)) {
    const text = load + wrap(bare);
    assert.deepEqual(colon(text), ['information v_id', 'warning lt', 'information v_id'], place);
    assert.deepEqual(colon(text, { variableColon: 'all' }), ['information v_id', 'hint v_id', 'warning lt', 'information v_id'], place);
    assert.deepEqual(colon(text, { variableColon: 'off' }), [], place);
    assert.deepEqual(colon(wrap(read)), [], place);
  }
});
