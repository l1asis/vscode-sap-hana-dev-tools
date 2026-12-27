/**
 * Block snippets of SQL completion, `docs/specs/diagnostics/sql-intellisense.md` §9.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { getSqlCompletions, type SqlIntelliSenseOptions } from '../src/sql/intellisense-core';
import { BLOCK_SNIPPETS, blockSnippetBody, blockSnippetPosition, previewBlockSnippet } from '../src/sql/block-snippets';
import * as tokenizer from '../src/formatter/tokenizer';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { format } from '../src/formatter/formatter';

/** Completions at the `|` of `code`. */
function complete(code: string, options: SqlIntelliSenseOptions = {}) {
  const offset = code.indexOf('|');
  assert.ok(offset >= 0, 'cursor marker');
  return getSqlCompletions(code.slice(0, offset) + code.slice(offset + 1), offset, options);
}

/** Labels of the block snippets offered at the `|` of `code`. */
function snippets(code: string, options: SqlIntelliSenseOptions = {}): string[] {
  return complete(code, options)
    .filter((c) => c.kind === 'snippet')
    .map((c) => c.label);
}

const IF_LABELS = ['IF … END IF', 'IF … ELSE', 'IF … ELSEIF', 'IF … ELSEIF … ELSE'];
const DECLARATIONS = ['DECLARE CURSOR … FOR SELECT', 'DECLARE … CONDITION'];
const HANDLERS = ['DECLARE EXIT HANDLER … BEGIN … END', 'DECLARE CONTINUE HANDLER … BEGIN … END'];
const proc = (body: string): string => `CREATE PROCEDURE p (IN a INT) AS\nBEGIN\n${body}\nEND;`;

// ---- the catalog ----------------------------------------------------------------------------------------------

test('block snippets: every entry starts with its trigger and has one final tab stop', () => {
  for (const s of BLOCK_SNIPPETS) {
    assert.equal(s.body.split(/\s/)[0], s.trigger, s.label);
    assert.equal(s.label.split(' ')[0], s.trigger, s.label);
    assert.equal(s.body.match(/\$0/g)?.length, 1, `${s.label}: one $0`);
    assert.doesNotMatch(previewBlockSnippet(s.body), /\$/, s.label);
    assert.ok(s.note.length > 0, s.label);
    for (const body of [s.declares?.inDeclarations, s.declares?.inStatements]) {
      if (body !== undefined) assert.equal(body.match(/\$0/g)?.length, 1, `${s.label}: one $0`);
    }
  }
  assert.equal(new Set(BLOCK_SNIPPETS.map((s) => s.label)).size, BLOCK_SNIPPETS.length, 'labels are unique');
});

/** The snippet with its defaults, a statement in each empty tab stop, in the place its context allows. */
function hostOf(s: (typeof BLOCK_SNIPPETS)[number]): string {
  const code = previewBlockSnippet(s.body.replace(/^(\t*)\$\d+$/gm, '$1x = 1;')).replace(/\t/g, '    ');
  if (s.context === 'top' || s.context === 'sql') return `${code}\n`;
  const indented = code.split('\n').map((l) => `    ${l}`).join('\n');
  if (s.context === 'expression') return `SELECT\n${indented} AS x,\n    dummy\nFROM DUMMY;\n`;
  return `DO BEGIN\n    DECLARE x INT = 0;\n${indented}\nEND;\n`;
}

test('block snippets: each inserted block has no syntax diagnostics and the formatter keeps it as is', () => {
  for (const s of BLOCK_SNIPPETS) {
    const host = hostOf(s);
    const syntax = analyzeDocument({ text: host, languageId: 'hanasql' }).filter((d) => d.ruleId.startsWith('HANA-SYN'));
    assert.deepEqual(syntax.map((d) => `${d.ruleId} ${d.message}`), [], `${s.label}:\n${host}`);
    assert.equal(format(host, {}, { tabSize: 4, insertSpaces: true }), host, s.label);
  }
});

test('block snippets: FOR … IN declares its variable, unless one is visible (HANA-LINT-405)', () => {
  const LOOP = 'FOR ${1:i} IN ${2:1}..${3:10} DO\n\t$0\nEND FOR;';
  const FIRST = `DECLARE \${1:i} INTEGER;\n${LOOP}`;
  const BLOCK = 'BEGIN\n\tDECLARE ${1:i} INTEGER;\n\tFOR ${1:i} IN ${2:1}..${3:10} DO\n\t\t$0\n\tEND FOR;\nEND;';
  const cases: readonly (readonly [string, string])[] = [
    ['DO BEGIN\n    f|\nEND;\n', FIRST],
    ['DO BEGIN\n    DECLARE x INT = 0;\n    f|\nEND;\n', FIRST],
    // each branch and loop body takes declarations of its own
    ['DO BEGIN\n    DECLARE x INT = 0;\n    x = 1;\n    IF :x = 1 THEN\n        f|\n    END IF;\nEND;\n', FIRST],
    ['DO BEGIN\n    DECLARE x INT = 0;\n    x = 1;\n    f|\nEND;\n', BLOCK],
    ['DO BEGIN\n    DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;\n    f|\nEND;\n', BLOCK],
    ['DO BEGIN\n    DECLARE i INT;\n    f|\nEND;\n', LOOP],
    ['DO BEGIN\n    DECLARE i INT;\n    BEGIN\n        f|\n    END;\nEND;\n', LOOP],
    ['CREATE PROCEDURE p (IN i INT) AS\nBEGIN\n    f|\nEND;\n', LOOP],
    // another name, a block that has ended
    ['DO BEGIN\n    DECLARE "i" INT;\n    f|\nEND;\n', FIRST],
    ['DO BEGIN\n    BEGIN\n        DECLARE i INT;\n    END;\n    f|\nEND;\n', BLOCK],
    // a declaration after the cursor, and one of the routine before
    ['DO BEGIN\n    f|\n    BEGIN\n        DECLARE i INT;\n    END;\nEND;\n', FIRST],
    ['CREATE PROCEDURE q (IN i INT) AS\nBEGIN\nEND;\nCREATE PROCEDURE p AS\nBEGIN\n    f|\nEND;\n', FIRST],
  ];
  for (const [code, body] of cases) {
    const item = complete(code).find((c) => c.label === 'FOR … IN … END FOR');
    assert.equal(item?.insertText, body, code);
    assert.equal(item?.filterText, 'FOR');
    // the inserted code has no finding, and the formatter keeps its loop
    const indent = /( *)f\|/.exec(code)![1];
    const inserted = previewBlockSnippet(body.replace('$0', 'CONTINUE;')).replace(/\t/g, '    ').replaceAll('\n', `\n${indent}`);
    const text = code.replace('f|', inserted);
    const found = analyzeDocument({ text, languageId: 'hanasql' }).filter((d) => d.severity === 'error');
    assert.deepEqual(found.map((d) => `${d.ruleId} ${d.message}`), [], text);
    if (text.startsWith('DO')) assert.equal(format(text, {}, { tabSize: 4, insertSpaces: true }), text);
  }
  const lower = complete('DO BEGIN\n  f|\nEND;', { keywordCase: 'lower' }).find((c) => c.label === 'for … in … end for');
  assert.equal(lower?.insertText, 'declare ${1:i} integer;\nfor ${1:i} in ${2:1}..${3:10} do\n\t$0\nend for;');
});

test('block snippets: FOR … IN at the end of a body still being typed', () => {
  for (const typed of ['', 'f']) {
    const body = (declaration: string): string | undefined => complete(`DO BEGIN\n    ${declaration}\n    ${typed}|`).find((c) => c.label === 'FOR … IN … END FOR')?.insertText;
    assert.match(body('DECLARE i INT;')!, /^FOR /);
    assert.match(body('DECLARE x INT;')!, /^DECLARE /);
  }
});

test('block snippets: FOR … IN finds its variable without reading the text again', () => {
  const snippet = BLOCK_SNIPPETS.find((s) => s.declares)!;
  const text = 'DO BEGIN\n    DECLARE i INT;\n    f\nEND;\n';
  const at = text.indexOf('f\n');
  const pos = blockSnippetPosition(text, at);
  const own = tokenizer as { tokenize: typeof tokenizer.tokenize };
  const { tokenize } = own;
  let reads = 0;
  own.tokenize = (...args) => (reads++, tokenize(...args));
  try {
    blockSnippetPosition(`${text}\n`, at);
    assert.equal(reads, 1, 'a new text is read');
    assert.equal(blockSnippetBody(snippet, pos, text, at, at + 1), snippet.body);
    assert.equal(reads, 1);
  } finally {
    own.tokenize = tokenize;
  }
});

test('block snippets: the EXIT handler keeps RESIGNAL, so it does not hide the error (HANA-LINT-001)', () => {
  const s = BLOCK_SNIPPETS.find((x) => x.label.startsWith('DECLARE EXIT HANDLER'))!;
  const codes = analyzeDocument({ text: hostOf(s), languageId: 'hanasql' }).map((d) => d.ruleId);
  assert.ok(!codes.includes('HANA-LINT-001'), codes.join(', '));
});

// ---- statement start in a SQLScript body --------------------------------------------------------------------

test('block snippets: IF forms at a statement start in a procedure body, in catalog order', () => {
  assert.deepEqual(snippets(proc('  if|')), IF_LABELS);
  assert.deepEqual(snippets(proc('  x = 1;\n  IF|')), IF_LABELS);
  assert.deepEqual(snippets('DO BEGIN\n  i|\nEND;'), IF_LABELS);
});

test('block snippets: sorted after the keywords and before the functions and types', () => {
  const items = complete(proc('  i|'));
  const sort = (c: (typeof items)[number]): string => `${c.sortPrefix}_${c.label}`;
  const last = (xs: string[]): string => xs.sort().at(-1)!;
  const first = (xs: string[]): string => xs.sort()[0];
  const keywords = items.filter((c) => c.kind === 'keyword').map(sort);
  const blocks = items.filter((c) => c.kind === 'snippet').map(sort);
  const later = items.filter((c) => c.kind === 'function' || c.kind === 'type').map(sort);
  assert.ok(keywords.length && blocks.length && later.length);
  assert.ok(last(keywords) < first(blocks), `${last(keywords)} < ${first(blocks)}`);
  assert.ok(last(blocks) < first(later), `${last(blocks)} < ${first(later)}`);
});

test('block snippets: inserted as snippets, filtered by their first keyword, with a preview', () => {
  const item = complete(proc('  wh|')).find((c) => c.label === 'WHILE … END WHILE')!;
  assert.equal(item.isSnippet, true);
  assert.equal(item.filterText, 'WHILE');
  assert.equal(item.insertText, 'WHILE ${1:bool_expr} DO\n\t$0\nEND WHILE;');
  assert.equal(item.detail, 'SQLScript block');
  assert.match(item.documentation, /^```hanasql\nWHILE bool_expr DO\n\t\nEND WHILE;\n```\n\n\S/);
});

test('block snippets: keywords follow keywordCase, placeholders and strings do not', () => {
  const lower = complete(proc('  if|'), { keywordCase: 'lower' }).find((c) => c.kind === 'snippet')!;
  assert.equal(lower.label, 'if … end if');
  assert.equal(lower.filterText, 'if');
  assert.equal(lower.insertText, 'if ${1:bool_expr} then\n\t$0\nend if;');
  const signal = complete(proc('  sig|'), { keywordCase: 'lower' }).find((c) => c.kind === 'snippet')!;
  assert.equal(signal.insertText, "signal ${1:my_condition} set message_text = '${2:message}';$0");
  const handler = complete(proc('  decl|'), { keywordCase: 'lower' }).find((c) => c.label.includes('exit handler'))!;
  assert.match(handler.insertText, /^declare exit handler for \$\{1:sqlexception\}/);
  const preserve = complete(proc('  if|'), { keywordCase: 'preserve' }).find((c) => c.kind === 'snippet')!;
  assert.equal(preserve.label, 'IF … END IF');
});

test('block snippets: offered after every compound boundary', () => {
  assert.ok(snippets(proc('  IF a > 0 THEN\n    w|\n  END IF;')).includes('WHILE … END WHILE'));
  assert.ok(snippets(proc('  IF a > 0 THEN\n    x = 1;\n  ELSE\n    w|\n  END IF;')).includes('WHILE … END WHILE'));
  assert.ok(snippets(proc('  WHILE a > 0 DO\n    l|\n  END WHILE;')).includes('LOOP … END LOOP'));
  assert.ok(snippets(proc('  FOR i IN 1..3 DO\n    f|\n  END FOR;')).includes('FOR … IN … END FOR'));
  assert.ok(snippets(proc('  LOOP\n    b|\n  END LOOP;')).includes('BEGIN … END'));
  assert.ok(snippets(proc('  BEGIN AUTONOMOUS TRANSACTION\n    i|\n  END;')).includes('IF … END IF'));
  assert.ok(snippets(proc('  FOR i IN 1..3 DO SEQUENTIAL EXECUTION\n    i|\n  END FOR;')).includes('IF … END IF'));
  assert.ok(snippets(proc('  IF a > 0 THEN SEQUENTIAL EXECUTION\n    w|\n  END IF;')).includes('WHILE … END WHILE'));
  assert.ok(snippets(proc('  IF a > 0 THEN\n    x = 1;\n  ELSE SEQUENTIAL EXECUTION\n    w|\n  END IF;')).includes('WHILE … END WHILE'));
  // A modifier that is not complete is no boundary
  assert.deepEqual(snippets(proc('  BEGIN SEQUENTIAL\n    i|\n  END;')), []);
  // After a closed block
  assert.ok(snippets(proc('  IF a > 0 THEN\n    x = 1;\n  END IF;\n  i|')).includes('IF … END IF'));
});

test('block snippets: a body still being typed counts, even with nothing typed yet', () => {
  assert.ok(snippets('CREATE PROCEDURE p AS\nBEGIN\n  |').includes('IF … END IF'));
  assert.ok(snippets('PROCEDURE p AS\nBEGIN\n  x = 1;\n  |', { topLevelStatements: false }).includes('LOOP … END LOOP'));
});

test('block snippets: headerless HDI routines and library members', () => {
  const opts = { topLevelStatements: false };
  assert.deepEqual(snippets('PROCEDURE "p" AS\nBEGIN\n  if|\nEND', opts), IF_LABELS);
  const lib = 'LIBRARY "l" LANGUAGE SQLSCRIPT AS\nBEGIN\n  PUBLIC PROCEDURE a() AS\n  BEGIN\n    if|\n  END;\nEND';
  assert.deepEqual(snippets(lib, opts), IF_LABELS);
  // Between members: not a statement of a body
  const between = 'LIBRARY "l" LANGUAGE SQLSCRIPT AS\nBEGIN\n  PUBLIC PROCEDURE a() AS\n  BEGIN\n  END;\n  |\nEND';
  assert.deepEqual(snippets(between, opts), []);
  const scriptLib = 'CREATE LIBRARY l LANGUAGE SQLSCRIPT AS\nBEGIN\n  PUBLIC PROCEDURE a() AS\n  BEGIN\n  END;\n  |\nEND;';
  assert.deepEqual(snippets(scriptLib), []);
});

// ---- declarations and handlers --------------------------------------------------------------------------------

test('block snippets: declarations and handlers only where the block still takes them (HANA-SYN-028)', () => {
  assert.deepEqual(snippets(proc('  decl|')), [...DECLARATIONS, ...HANDLERS]);
  assert.deepEqual(snippets(proc('  DECLARE v INT;\n  decl|')), [...DECLARATIONS, ...HANDLERS]);
  // After a handler: more handlers, no more declarations
  assert.deepEqual(snippets(proc('  DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;\n  decl|')), HANDLERS);
  assert.deepEqual(
    snippets(proc('  DECLARE EXIT HANDLER FOR SQLEXCEPTION\n  BEGIN\n    x = 1;\n  END;\n  decl|')),
    HANDLERS
  );
  // After an executable statement or a compound statement: neither
  assert.deepEqual(snippets(proc('  x = 1;\n  decl|')), []);
  assert.deepEqual(snippets(proc('  IF a > 0 THEN\n    x = 1;\n  END IF;\n  decl|')), []);
  assert.deepEqual(snippets(proc('  BEGIN\n  END;\n  decl|')), []);
});

test('block snippets: each branch and nested block starts its own declaration list', () => {
  assert.deepEqual(snippets(proc('  x = 1;\n  IF a > 0 THEN\n    decl|\n  END IF;')), [...DECLARATIONS, ...HANDLERS]);
  assert.deepEqual(
    snippets(proc('  IF a > 0 THEN\n    x = 1;\n  ELSE\n    decl|\n  END IF;')),
    [...DECLARATIONS, ...HANDLERS]
  );
  assert.deepEqual(snippets(proc('  x = 1;\n  BEGIN\n    decl|\n  END;')), [...DECLARATIONS, ...HANDLERS]);
  assert.deepEqual(snippets(proc('  x = 1;\n  FOR i IN 1..3 DO\n    decl|\n  END FOR;')), [...DECLARATIONS, ...HANDLERS]);
  // The block's own statements still count inside it
  assert.deepEqual(snippets(proc('  IF a > 0 THEN\n    x = 1;\n    decl|\n  END IF;')), []);
});

// ---- SQL statements and the top level -------------------------------------------------------------------------

test('block snippets: MERGE, WITH and DO at the top level of a SQL script, no SQLScript blocks', () => {
  assert.deepEqual(snippets('m|'), ['MERGE INTO … USING']);
  assert.deepEqual(snippets('SELECT 1 FROM DUMMY;\nw|'), ['WITH … AS (…) SELECT']);
  assert.deepEqual(snippets('d|'), ['DO BEGIN … END']);
  assert.deepEqual(snippets('if|'), []);
  assert.deepEqual(snippets('wh|'), []);
  assert.deepEqual(snippets('decl|'), []);
  // After a routine, the top level again
  assert.deepEqual(snippets(`${proc('  x = 1;')}\nd|`), ['DO BEGIN … END']);
});

test('block snippets: MERGE and WITH in a body too, DO never inside one', () => {
  assert.deepEqual(snippets(proc('  m|')), ['MERGE INTO … USING']);
  assert.ok(snippets(proc('  w|')).includes('WITH … AS (…) SELECT'));
  assert.deepEqual(snippets(proc('  d|')), DECLARATIONS.concat(HANDLERS));
  assert.deepEqual(snippets('DO BEGIN\n  do|\nEND;'), []);
});

test('block snippets: artifact files have no top-level statements', () => {
  const opts = { topLevelStatements: false };
  assert.deepEqual(snippets('m|', opts), []);
  assert.deepEqual(snippets('d|', opts), []);
  assert.deepEqual(snippets('PROCEDURE p AS\nBEGIN\n  m|\nEND', opts), ['MERGE INTO … USING']);
});

// ---- expressions ----------------------------------------------------------------------------------------------

test('block snippets: CASE expressions where an expression goes, never as a statement', () => {
  const both = ['CASE WHEN … END', 'CASE … WHEN … END'];
  assert.deepEqual(snippets('SELECT ca|'), both);
  assert.deepEqual(snippets('SELECT a, c| FROM t;'), both);
  assert.deepEqual(snippets(proc('  x = c|')), both);
  assert.deepEqual(snippets(proc('  SELECT COALESCE(c|) INTO x FROM DUMMY;')), both);
  assert.deepEqual(snippets('VIEW v AS SELECT c| FROM t', { topLevelStatements: false }), both);
  // At a statement start: not offered
  assert.deepEqual(snippets(proc('  c|')), []);
  assert.deepEqual(snippets('c|'), []);
});

test('block snippets: THEN and ELSE of a CASE expression are not statement starts', () => {
  assert.deepEqual(snippets(proc('  x = CASE WHEN a > 0 THEN i|')), []);
  assert.deepEqual(snippets(proc('  x = CASE WHEN a > 0 THEN 1 ELSE w|')), []);
  // After the CASE expression ends, the statement goes on
  assert.deepEqual(snippets(proc('  x = CASE WHEN a > 0 THEN 1 END;\n  i|')), IF_LABELS);
});

// ---- where nothing is offered ---------------------------------------------------------------------------------

test('block snippets: not after END, in parentheses, conditions, strings, comments, after . or ::', () => {
  assert.deepEqual(snippets(proc('  IF a > 0 THEN\n    x = 1;\n  END i|')), []);
  assert.deepEqual(snippets(proc('  LOOP\n    BREAK;\n  END l|')), []);
  assert.deepEqual(snippets(proc('  BEGIN\n  END |')), []);
  assert.deepEqual(snippets(proc('  CALL q(i|);')), []);
  assert.deepEqual(snippets(proc('  IF i|')), []);
  assert.deepEqual(snippets(proc('  IF a > 0 THEN\n    x = 1;\n  ELSEIF i|')), []);
  assert.deepEqual(snippets(proc('  WHILE w|')), []);
  assert.deepEqual(snippets(proc("  x = 'i|';")), []);
  assert.deepEqual(snippets(proc('  -- i|')), []);
  assert.deepEqual(snippets(proc('  /* i| */')), []);
  assert.deepEqual(snippets(proc('  x = t.i|')), []);
  assert.deepEqual(snippets(proc('  x = ::i|')), []);
  assert.deepEqual(snippets(proc('  DECLARE EXIT HANDLER FOR SQLEXCEPTION i|')), []);
  assert.deepEqual(snippets('DO i|'), []);
});

test('block snippets: the typed prefix must start the trigger word', () => {
  assert.deepEqual(snippets(proc('  else|')), []);
  assert.deepEqual(snippets(proc('  ifx|')), []);
  assert.deepEqual(snippets(proc('  begin|')), [
    'BEGIN … END',
    'BEGIN AUTONOMOUS TRANSACTION … END',
    'BEGIN PARALLEL EXECUTION … END',
  ]);
});

test('block snippets: hanasql.sql.blockSnippets = false turns them off', () => {
  assert.deepEqual(snippets(proc('  if|'), { blockSnippets: false }), []);
  assert.deepEqual(snippets('SELECT ca|', { blockSnippets: false }), []);
  // The keywords stay
  assert.ok(complete(proc('  if|'), { blockSnippets: false }).some((c) => c.label === 'IF'));
});
