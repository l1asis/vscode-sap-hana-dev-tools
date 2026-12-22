/**
 * Name the arguments of a positional `CALL` (`docs/specs/diagnostics/sql-intellisense.md` §16). Without VS Code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { format } from '../src/formatter/formatter';
import { NAME_ARGUMENTS_TITLE, nameArgumentsActions, type NamedArgumentsAction, type NamedArgumentsOptions } from '../src/sql/named-arguments';

const FILES: Record<string, string> = {
  'load.hdbprocedure': 'PROCEDURE "app::p_load" (IN iv_count INTEGER, IN "Mixed Case" INTEGER, OUT ev_result INTEGER) AS BEGIN ev_result = 1; END',
  'defaults.hdbprocedure': 'PROCEDURE p_defaults (IN a INTEGER, IN "ORDER" INTEGER DEFAULT 1, IN "PLAIN" INTEGER DEFAULT 2) AS BEGIN END',
  'twice.hdbprocedure': 'PROCEDURE a.p_twice (IN first INTEGER) AS BEGIN END',
  'twice2.hdbprocedure': 'PROCEDURE b.p_twice (IN second NVARCHAR(5)) AS BEGIN END',
  'long.hdbprocedure':
    'PROCEDURE p_long (IN iv_customer_number INTEGER, IN iv_valid_from DATE, IN iv_valid_to DATE, IN iv_maximum_rows INTEGER) AS BEGIN END',
  'util.hdblibrary':
    'LIBRARY "app::util" LANGUAGE SQLSCRIPT AS BEGIN\nPUBLIC PROCEDURE get_rows (IN iv_n INTEGER, OUT et TABLE (id INTEGER)) AS BEGIN et = SELECT 1 AS id FROM dummy; END;\nPRIVATE PROCEDURE hidden (IN iv_n INTEGER, IN iv_m INTEGER) AS BEGIN END;\nEND',
  'syn.hdbsynonym': '{ "SY_LOAD": { "target": { "object": "app::p_load" } }, "SY_AWAY": { "target": { "object": "P_AWAY" } } }',
};
const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries(FILES)) {
  INDEX.set(path, extractSchemaContent({ text, languageId: path.split('.')[1], file: path, root: '', path }));
}
const OPTIONS: NamedArgumentsOptions = {
  source: { index: INDEX, file: 'main.sql' },
  script: true,
  indentUnit: '    ',
  tabSize: 4,
  eol: '\n',
  spacesAroundOperators: true,
  maxLineLength: 120,
};
const BOTH = { quickfix: true, refactor: true };

function apply(text: string, action: NamedArgumentsAction): string {
  let out = text;
  for (const e of [...action.edits].sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.newText + out.slice(e.end);
  return out;
}
const analyze = (text: string) => analyzeDocument({ languageId: 'hanasql', text, options: { schemaIndex: INDEX, schemaIndexFile: 'main.sql' } });
const positional = (text: string) => analyze(text).filter((d) => d.ruleId === 'HANA-PERF-018');

/** `text` after the refactor at `needle`, or `null` when it is not offered. */
function refactored(text: string, needle: string, options: Partial<NamedArgumentsOptions> = {}): string | null {
  const at = text.indexOf(needle);
  assert.ok(at >= 0);
  const actions = nameArgumentsActions(text, at, at, [], BOTH, { ...OPTIONS, ...options });
  assert.ok(actions.length <= 1);
  if (actions.length === 0) return null;
  assert.deepEqual([actions[0].title, actions[0].kind], [NAME_ARGUMENTS_TITLE, 'refactor']);
  return apply(text, actions[0]);
}
const HEAD = 'CREATE PROCEDURE q () AS BEGIN\n    USING "app::util" AS u;\n    DECLARE n INTEGER;\n    ';
/** The call `s` in a body after the action, or `null`. */
function inBody(s: string, options: Partial<NamedArgumentsOptions> = {}): string | null {
  const text = `${HEAD}${s}\nEND;`;
  const out = refactored(text, s, options);
  if (out === null) return null;
  const rules = analyze(out).map((d) => d.ruleId);
  assert.ok(!rules.includes('HANA-PERF-018') && !rules.includes('HANA-LINT-410'), `${out}: ${rules.join(', ')}`);
  return out.slice(HEAD.length, -'\nEND;'.length);
}

test('a procedure of another file, behind a synonym, and a library member', () => {
  assert.equal(inBody('CALL "app::p_load"(1, :n, n);'), 'CALL "app::p_load"(iv_count => 1, "Mixed Case" => :n, ev_result => n);');
  assert.equal(inBody('CALL sy_load(1 + ABS(-2), 3, n);'), 'CALL sy_load(iv_count => 1 + ABS(-2), "Mixed Case" => 3, ev_result => n);');
  assert.equal(inBody('"app::p_load"(1, 2, n);'), '"app::p_load"(iv_count => 1, "Mixed Case" => 2, ev_result => n);');
  assert.equal(inBody('CALL u:get_rows(1, lt);'), 'CALL u:get_rows(iv_n => 1, et => lt);');
  assert.equal(inBody('CALL "app::util":get_rows(1, lt);'), 'CALL "app::util":get_rows(iv_n => 1, et => lt);');
});

test('a procedure of the same file, without the index', () => {
  const text = 'CREATE PROCEDURE p (IN iv INTEGER, IN "a""b" INTEGER) AS BEGIN END;\nDO BEGIN CALL p(1, 2); END;';
  assert.equal(refactored(text, 'CALL', { source: undefined }), text.replace('(1, 2)', '(iv => 1, "a""b" => 2)'));
  assert.equal(inBody('CALL "app::p_load"(1, 2, n);', { source: undefined }), null);
});

test('not offered for an unknown or ambiguous procedure', () => {
  for (const s of ['CALL p_missing(1, 2);', 'CALL p_twice(1);', 'CALL sy_away(1);', 'CALL u:hidden(1, 2);', 'CALL u:missing(1);']) assert.equal(inBody(s), null, s);
  assert.equal(inBody('CALL a.p_twice(1);'), 'CALL a.p_twice(first => 1);');
});

test('the number of arguments, and defaults', () => {
  for (const s of ['(1, 2)', '(1, 2, n, 4)', '()', '(1, , n)', '(1, 2, )', '(iv_count => 1, 2, n)', '(iv_count => 1)']) assert.equal(inBody(`CALL "app::p_load"${s};`), null, s);
  assert.equal(inBody('CALL p_defaults(1);'), 'CALL p_defaults(a => 1);');
  // a reserved word takes quotes, a delimited plain name does not
  assert.equal(inBody('CALL p_defaults(1, 2, 3);'), 'CALL p_defaults(a => 1, "ORDER" => 2, PLAIN => 3);');
});

test('top-level calls of a script', () => {
  const text = 'CALL "app::p_load"(1, 2, ?);';
  assert.equal(refactored(text, 'CALL'), 'CALL "app::p_load"(iv_count => 1, "Mixed Case" => 2, ev_result => ?);');
  assert.equal(refactored(text, 'CALL', { script: false }), null);
  const dropped = `DROP PROCEDURE "app::p_load";\n${text}`;
  assert.equal(refactored(dropped, 'CALL'), null);
});

test('conditional compilation', () => {
  assert.equal(refactored(`${HEAD}##IF 1 = 1 ##THEN\nCALL "app::p_load"(1, 2, n);\n##END\nEND;`, 'CALL'), null);
});

test('the refactor covers the call from CALL to the parenthesis', () => {
  const text = `${HEAD}n = 1; CALL a.p_twice(1); n = 2;\nEND;`;
  const call = 'CALL a.p_twice(1)';
  const from = text.indexOf(call);
  const count = (a: number, b: number): number => nameArgumentsActions(text, a, b, [], BOTH, OPTIONS).length;
  for (let i = 0; i <= call.length; i++) assert.equal(count(from + i, from + i), 1, `offset ${i}`);
  assert.equal(count(from, from + call.length), 1);
  assert.equal(count(from - 1, from - 1), 0);
  assert.equal(count(from, from + call.length + 2), 0);
});

test('the QuickFix of HANA-PERF-018, listed once', () => {
  for (const name of ['"app::p_load"', 'sy_load']) {
    const text = `${HEAD}CALL ${name}(1, 2, n);\nEND;`;
    const diagnosed = positional(text);
    assert.equal(diagnosed.length, 1);
    const at = diagnosed[0].start;
    const actions = (kinds: { quickfix: boolean; refactor: boolean }) => nameArgumentsActions(text, at, at, diagnosed, kinds, OPTIONS);
    assert.deepEqual(actions(BOTH).map((a) => [a.kind, a.diagnostic]), [['quickfix', 0]]);
    assert.deepEqual(actions({ quickfix: false, refactor: true }).map((a) => a.kind), ['refactor']);
    assert.deepEqual(actions({ quickfix: true, refactor: false }).map((a) => a.kind), ['quickfix']);
    assert.deepEqual(positional(apply(text, actions(BOTH)[0])), []);
  }
  const qualified = 'CREATE PROCEDURE s.p (IN x INTEGER, IN y INTEGER) AS BEGIN END;\nDO BEGIN CALL s.p(1, 2); END;';
  assert.equal(positional(qualified).length, 1);
  assert.deepEqual(nameArgumentsActions(qualified, 0, 0, positional(qualified), BOTH, OPTIONS).map((x) => x.kind), ['quickfix']);
  const member = `${HEAD}CALL "app::util":get_rows(1, lt);\nEND;`;
  assert.deepEqual(nameArgumentsActions(member, 0, 0, positional(member), BOTH, OPTIONS).map((a) => a.kind), ['quickfix']);
  const unknown = `${HEAD}CALL p_missing(1, 2);\nEND;`;
  assert.equal(positional(unknown).length, 1);
  assert.deepEqual(nameArgumentsActions(unknown, 0, 0, positional(unknown), BOTH, OPTIONS), []);
});

test('a wrapped call keeps its lines and comments', () => {
  assert.equal(
    inBody('CALL "app::p_load"(\n        1, -- count\n        2,\n        n\n    );', { maxLineLength: 20 }),
    'CALL "app::p_load"(\n        iv_count => 1, -- count\n        "Mixed Case" => 2,\n        ev_result => n\n    );'
  );
  assert.equal(inBody('CALL a.p_twice(/* one */ 1);'), 'CALL a.p_twice(/* one */ first => 1);');
  assert.equal(inBody('CALL "app::p_load"(1, /* two */ 2, n);', { maxLineLength: 20 }), 'CALL "app::p_load"(iv_count => 1, /* two */ "Mixed Case" => 2, ev_result => n);');
});

test('a call that no longer fits its line breaks as the formatter breaks it', () => {
  const body = 'CALL p_long(1, CURRENT_DATE, ADD_DAYS(CURRENT_DATE, 30), 100);';
  const text = format(`CREATE PROCEDURE q () AS BEGIN\n${body}\nEND;`);
  assert.ok(text.includes(body));
  // up to the width that needs a break inside an argument
  for (let maxLineLength = 60; maxLineLength <= 170; maxLineLength++) {
    const out = refactored(text, 'CALL', { maxLineLength });
    assert.equal(out, format(out!, { maxLineLength }), `maxLineLength ${maxLineLength}`);
  }
  assert.ok(!refactored(text, 'CALL', { maxLineLength: 0 })!.includes(',\n'));
  assert.ok(refactored(text, 'CALL', { eol: '\r\n' })!.includes(',\r\n            iv_'));
});

test('spaces around =>', () => {
  assert.equal(inBody('CALL a.p_twice(1);', { spacesAroundOperators: false }), 'CALL a.p_twice(first=>1);');
});
