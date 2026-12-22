/**
 * Parameter name hints of positional arguments (`docs/specs/diagnostics/sql-intellisense.md` §15). Without VS Code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { parameterHints, type ParameterHintOptions } from '../src/sql/parameter-hints';

const FILES: Record<string, string> = {
  'load.hdbprocedure': 'PROCEDURE "app::p_load" (IN id INTEGER, IN "From" DATE DEFAULT CURRENT_DATE, OUT et_rows TABLE (id INTEGER)) AS BEGIN END',
  'twice.hdbprocedure': 'PROCEDURE a.p_twice (IN first INTEGER) AS BEGIN END',
  'twice2.hdbprocedure': 'PROCEDURE b.p_twice (IN second NVARCHAR(5)) AS BEGIN END',
  'util.hdblibrary':
    'LIBRARY "app::util" LANGUAGE SQLSCRIPT AS BEGIN\nPUBLIC PROCEDURE get_rows (IN iv_n INTEGER, OUT et TABLE (id INTEGER)) AS BEGIN END;\nPRIVATE PROCEDURE hidden (IN iv_n INTEGER) AS BEGIN END;\nEND',
  'rate.hdbfunction': 'FUNCTION f_rate (IN amount DECIMAL(15, 2), IN day DATE) RETURNS r INTEGER AS BEGIN r = 1; END',
  'syn.hdbsynonym': '{ "SY_LOAD": { "target": { "object": "app::p_load" } }, "SY_AWAY": { "target": { "object": "P_AWAY" } } }',
};
const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries(FILES)) {
  INDEX.set(path, extractSchemaContent({ text, languageId: path.split('.')[1], file: path, root: '', path }));
}
const SOURCE = { index: INDEX, file: 'main.sql' };

/** `text` with each hint written before its argument as `<name>~`. */
function shown(text: string, options: Partial<ParameterHintOptions> = {}): string {
  let out = text;
  for (const h of parameterHints(text, { mode: 'call', source: SOURCE, ...options }).reverse()) out = `${out.slice(0, h.offset)}${h.name}~${out.slice(h.offset)}`;
  return out;
}
/** The statement `s` in the body of a procedure, with its hints. */
function inBody(s: string, options: Partial<ParameterHintOptions> = {}): string {
  const head = 'PROCEDURE p_main (IN id INTEGER, IN "id" INTEGER) AS BEGIN\nUSING "app::util" AS u;\n';
  const out = shown(`${head}${s}\nEND`, options);
  assert.ok(out.startsWith(head));
  return out.slice(head.length, -'\nEND'.length);
}

test('CALL of a procedure of another file', () => {
  assert.equal(inBody('CALL "app::p_load"(1, CURRENT_DATE, lt_rows);'), 'CALL "app::p_load"(id~1, From~CURRENT_DATE, et_rows~lt_rows);');
  assert.equal(inBody('CALL sy_load(1 + f(2, 3), ?);'), 'CALL sy_load(id~1 + f(2, 3), From~?);');
  assert.equal(inBody('"app::p_load"(1);'), '"app::p_load"(id~1);');
});

test('CALL of a procedure of the same file, without the index', () => {
  const callee = 'CREATE PROCEDURE p_own (IN iv INTEGER, OUT ov INTEGER) AS BEGIN ov = :iv; END;\n';
  const caller = (call: string): string => `${callee}CREATE PROCEDURE q () AS BEGIN\nDECLARE n INTEGER;\n${call}\nEND;`;
  assert.equal(shown(caller('CALL p_own(1, n);'), { source: undefined }), caller('CALL p_own(iv~1, ov~n);'));
  // an own procedure comes before one of the index
  const own = 'CREATE PROCEDURE sy_load (IN mine INTEGER) AS BEGIN END;\nDO BEGIN CALL sy_load(1); END;';
  assert.equal(shown(own), own.replace('(1)', '(mine~1)'));
});

test('no hint for named and mixed arguments', () => {
  for (const s of ['CALL "app::p_load"(id => 1, et_rows => lt);', 'CALL "app::p_load"(1, et_rows => lt);']) assert.equal(inBody(s), s);
});

test('no hint for an argument that is the name of the parameter', () => {
  for (const arg of ['id', ':id', ':ID', '"ID"', ':"ID"']) assert.equal(inBody(`CALL "app::p_load"(${arg});`), `CALL "app::p_load"(${arg});`, arg);
  for (const arg of [':"id"', ':id + 1', ':iv_id', "'id'", 'o.id', '(id)']) assert.equal(inBody(`CALL "app::p_load"(${arg});`), `CALL "app::p_load"(id~${arg});`, arg);
  assert.equal(inBody('CALL "app::p_load"(1, :"From");'), 'CALL "app::p_load"(id~1, :"From");');
  assert.equal(inBody('CALL "app::p_load"(1, :from);'), 'CALL "app::p_load"(id~1, From~:from);');
});

test('no hint for an unknown or ambiguous callee', () => {
  for (const s of ['CALL p_missing(1);', 'CALL p_twice(1);', 'CALL sy_away(1);', 'CALL f_rate(1, 2);']) assert.equal(inBody(s), s);
  assert.equal(inBody('CALL a.p_twice(1);'), 'CALL a.p_twice(first~1);');
  assert.equal(inBody('CALL b.p_twice(1);'), 'CALL b.p_twice(second~1);');
  assert.equal(inBody('CALL "app::p_load"(1);', { source: undefined }), 'CALL "app::p_load"(1);');
  const twice = 'CREATE PROCEDURE p (IN a INT) AS BEGIN END;\nCREATE PROCEDURE p (IN a INT, IN b INT) AS BEGIN END;\nDO BEGIN CALL p(1); END;';
  assert.equal(shown(twice), twice);
});

test('too many and empty arguments', () => {
  assert.equal(inBody('CALL "app::p_load"(1, 2, 3, 4, 5);'), 'CALL "app::p_load"(id~1, From~2, et_rows~3, 4, 5);');
  assert.equal(inBody('CALL "app::p_load"();'), 'CALL "app::p_load"();');
  for (const [s, hints] of [
    ['(1, , 3)', '(id~1, , et_rows~3)'],
    ['(1, )', '(id~1, )'],
    ['(, 2)', '(, From~2)'],
  ]) {
    assert.equal(inBody(`CALL "app::p_load"${s};`), `CALL "app::p_load"${hints};`);
    assert.equal(shown(`CALL "app::p_load"${s};`, { script: true }), `CALL "app::p_load"${hints};`);
  }
  assert.equal(shown('SELECT f_rate(1, ) FROM dummy;', { mode: 'all' }), 'SELECT f_rate(amount~1, ) FROM dummy;');
});

test('the argument checks leave a call with an empty last argument to the syntax check', () => {
  for (const text of ['CALL "app::p_load"(1, );', 'CALL "app::p_load"(1, 2, 3, 4, );', 'SELECT f_rate(1, ) FROM dummy;', 'SELECT f_rate(1, 2, 3, ) FROM dummy;']) {
    const rules = analyzeDocument({ languageId: 'hanasql', text, options: { schemaIndex: INDEX, schemaIndexFile: 'main.sql' } }).map((d) => d.ruleId);
    assert.ok(!rules.includes('HANA-LINT-410') && !rules.includes('HANA-LINT-416'), `${text}: ${rules.join(', ')}`);
  }
});

test('library members', () => {
  assert.equal(inBody('CALL u:get_rows(1, lt);'), 'CALL u:get_rows(iv_n~1, et~lt);');
  assert.equal(inBody('CALL "app::util":get_rows(1, lt);'), 'CALL "app::util":get_rows(iv_n~1, et~lt);');
  for (const s of ['CALL u:hidden(1);', 'CALL u:missing(1);']) assert.equal(inBody(s), s);
  const library = 'LIBRARY l LANGUAGE SQLSCRIPT AS BEGIN\nPUBLIC PROCEDURE a (IN n INTEGER) AS BEGIN END;\nPUBLIC PROCEDURE b () AS BEGIN CALL a(1); END;\nEND';
  assert.equal(shown(library), library.replace('(1)', '(n~1)'));
});

test('top-level calls of a script', () => {
  assert.equal(shown('CALL "app::p_load"(1, ?, ?);', { script: true }), 'CALL "app::p_load"(id~1, From~?, et_rows~?);');
  assert.equal(shown('CALL "app::p_load"(1, ?, ?);'), 'CALL "app::p_load"(1, ?, ?);');
  for (const text of ['CALL "app::p_load"(&id, 2);', 'DROP PROCEDURE "app::p_load";\nCALL "app::p_load"(1);']) assert.equal(shown(text, { script: true }), text);
});

test('conditional compilation', () => {
  const s = '##IF 1 = 1 ##THEN\nCALL "app::p_load"(1);\n##END';
  assert.equal(inBody(s), s);
});

test('user-defined functions: with `all` only, and no built-in functions', () => {
  const view = 'SELECT f_rate(o.amount, ADD_DAYS(day, 1)) FROM orders AS o;';
  assert.equal(shown(view), view);
  assert.equal(shown(view, { mode: 'all' }), 'SELECT f_rate(amount~o.amount, day~ADD_DAYS(day, 1)) FROM orders AS o;');
  assert.equal(shown('VIEW v AS SELECT f_rate(amount, day => 1) AS r FROM orders', { mode: 'all' }), 'VIEW v AS SELECT f_rate(amount, day => 1) AS r FROM orders');
  assert.equal(inBody('CALL "app::p_load"(f_rate(1, 2));', { mode: 'all' }), 'CALL "app::p_load"(id~f_rate(amount~1, day~2));');
});

test('none, a range, and the declaration', () => {
  const text = 'CALL "app::p_load"(1,\n2,\n3);';
  assert.deepEqual(parameterHints(text, { mode: 'none', source: SOURCE, script: true }), []);
  const range = { start: text.indexOf('2'), end: text.indexOf('2') + 1 };
  assert.equal(shown(text, { script: true, range }), 'CALL "app::p_load"(1,\nFrom~2,\n3);');
  assert.deepEqual(
    parameterHints(text, { mode: 'call', source: SOURCE, script: true }).map((h) => h.declaration),
    ['IN id INTEGER', 'IN From DATE', 'OUT et_rows TABLE (id INTEGER)']
  );
  const own = 'CREATE PROCEDURE p (INOUT n\n  DECIMAL(5,\n 2)) AS BEGIN END;\nDO BEGIN CALL p(x); END;';
  assert.deepEqual(parameterHints(own, { mode: 'call' }).map((h) => h.declaration), ['INOUT n DECIMAL(5, 2)']);
});
