/**
 * Labels of blocks and loops (docs/specs/grammars/sql-sqlscript.md §4.1): a labeled statement reads like the one without
 * its label, and labels without a space after the `:` (`l:BEGIN`, `l :BEGIN`) like `l: BEGIN`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { SQL_STATEMENT_STARTERS, SQLSCRIPT_STATEMENT_STARTERS } from '../src/analyzer/keyword-sets';
import { readSqlNames } from '../src/analyzer/sql-names';
import { format } from '../src/formatter/formatter';
import { RESERVED } from '../src/formatter/keywords';
import type { PartialFormatterOptions } from '../src/formatter/options';
import { isLabeledWord, tokenize } from '../src/formatter/tokenizer';
import { blockSnippetPosition } from '../src/sql/block-snippets';
import { getSqlHover } from '../src/sql/intellisense-core';
import { sqlFoldingRanges } from '../src/sql/sql-structure';
import { has, tokenize as scopes } from './helpers/tm';

/** Header and end of each statement that takes a label. */
const STATEMENTS: ReadonlyArray<readonly [string, string]> = [
  ['BEGIN', 'END l;'],
  ['begin', 'end;'],
  ['BEGIN SEQUENTIAL EXECUTION', 'END;'],
  ['LOOP', 'BREAK;\nEND LOOP;'],
  ['WHILE :x < 3 DO', 'END WHILE;'],
  ['WHILE(:x < 3) DO', 'END WHILE;'],
  ['FOR i IN 1..3 DO', 'END FOR;'],
  // broken code gets the same findings
  ['BEGIN', 'END m;'],
  ['LOOP', 'END IF;'],
  ['BEGIN', ''],
];

/** The places where a labeled statement can stand. */
const PLACES: ReadonlyArray<(statement: string) => string> = [
  (s) => `DO BEGIN\nDECLARE x INT = 0;\nx = 2;\n${s}\nx = 5;\nEND;`,
  (s) => `DO BEGIN ${s}\nEND;`,
  (s) => `DO BEGIN PARALLEL EXECUTION ${s}\nEND;`,
  (s) => `DO BEGIN\nDECLARE x INT = 0;\nIF :x = 0 THEN ${s}\nELSE\n${s}\nEND IF;\nEND;`,
  (s) => `DO BEGIN\nDECLARE x INT = 0;\nWHILE :x = 0 DO\n${s}\nEND WHILE;\nLOOP ${s}\nEND LOOP;\nEND;`,
  (s) => `DO BEGIN\nDECLARE x INT;\nDECLARE EXIT HANDLER FOR SQLEXCEPTION ${s}\nx = 5;\nEND;`,
  (s) => `DO BEGIN\nDECLARE x INT;\nDECLARE c CONDITION FOR SQL_ERROR_CODE 10001;\nDECLARE EXIT HANDLER FOR SQL_ERROR_CODE 301, c ${s}\nx = 5;\nEND;`,
  (s) => `DO BEGIN\nDECLARE x INT;\nDECLARE EXIT HANDLER FOR SQL_ERROR_CODE 301\n${s}\nEND;`,
  (s) => `DO BEGIN\nDECLARE x INT;\n@pushscope('a', 'b')\n${s}\nEND;`,
  (s) => `DO BEGIN\nDECLARE x INT; -- a\n/* b */ ${s}\nEND;`,
  (s) => `CREATE PROCEDURE p AS ${s}`,
];

/** What the features say about `text`, without the positions of the label. */
function readings(text: string): unknown {
  const words = [...text.matchAll(/\w+/g)].map((m) => m.index);
  return {
    findings: analyzeDocument({ text, languageId: 'hanasql' }).map((d) => `${d.ruleId}:${text.slice(0, d.start).split('\n').length}:${d.message}`),
    folds: sqlFoldingRanges(text, 'hanasql'),
    hover: words.map((at) => getSqlHover(text, at + 1, { languageId: 'hanasql' })?.markdown),
    names: [...readSqlNames(tokenize(text).filter((t) => !/Comment$/.test(t.type))).names.values()],
    formatted: format(text, {}),
  };
}

test('labels without a space: findings, folding, hover, names and layout as with it', () => {
  for (const place of PLACES) {
    for (const [header, end] of STATEMENTS) {
      for (const label of ['l', 'load']) {
        const text = (written: string): string => place(`${written}${header}\nx = 1;\n${end}`);
        const expected = readings(text(`${label}: `));
        for (const written of [`${label}:`, `${label} :`, `${label}\t:`]) {
          assert.deepEqual(readings(text(written)), expected, text(written));
        }
      }
    }
  }
});

test('labels without a space: a block without findings, and its layout', () => {
  const text = 'DO BEGIN\nDECLARE x INT;\nl:BEGIN\nx = 1;\nEND l;\nEND;';
  assert.deepEqual(analyzeDocument({ text, languageId: 'hanasql' }).filter((d) => d.ruleId.startsWith('HANA-SYN')), []);
  assert.match(format(text, {}), /^    l: BEGIN\n        x = 1;\n    END l;$/m);
  assert.match(getSqlHover(text, text.indexOf('END l') + 1)?.markdown ?? '', /^Closes `l: BEGIN`, line 3\.$/m);
});

test('labels without a space: also after a statement without its `;`', () => {
  const text = (label: string): string => `DO BEGIN\nDECLARE x INT;\nx = 2\n${label}BEGIN\nx = 1;\nEND;\nEND;`;
  for (const label of ['l:', 'l :', 'load:']) assert.deepEqual(readings(text(label)), readings(text(label.replace(/ ?:/, ': '))), label);
});

test('labels without a space: variables and library members stay as they are', () => {
  const kinds = (text: string): string[] => tokenize(text).filter((t) => t.text.includes(':')).map((t) => `${t.type} ${t.text}`);
  assert.deepEqual(kinds('x = :lv_x + lib:member + lib:f(1);'), ['var :lv_x', 'var :member', 'word lib:f']);
  assert.deepEqual(kinds('l:begin_date; l:format(1); l:loops'), ['var :begin_date', 'word l:format', 'var :loops']);
  assert.deepEqual(kinds('l:"BEGIN"; x = :"BEGIN";'), ['punct :', 'punct :']);
  assert.deepEqual(kinds('x := 1; c::NOTFOUND;'), ['op :=', 'sysvar ::NOTFOUND']);
  for (const text of [
    'SELECT a FROM t WHERE d > :begin',
    'SELECT a FROM t WHERE d\nBETWEEN :begin AND 1',
    'SELECT a FROM t WHERE d LIKE :loop',
    'IF :begin = 1 THEN',
    'f(a, :for)',
    'f(a:while)',
    ':begin',
    'x = lib:loop',
  ]) {
    assert.match(kinds(text).join(), /^var :(?:begin|loop|for|while)$/, text);
  }
});

test('labels without a space: the word after the label is a keyword', () => {
  const text = 'l:BEGIN x = :begin; END; :LOOPS';
  assert.equal(isLabeledWord(text, 2), true);
  assert.equal(isLabeledWord(text, text.indexOf('begin')), false);
  assert.equal(isLabeledWord(text, text.indexOf('LOOPS')), false);
  assert.equal(isLabeledWord('l: BEGIN', 3), false);
});

test('labels without a space: the grammar colours a keyword', () => {
  for (const [line, word] of [['l:BEGIN', 'BEGIN'], ['l :BEGIN', 'BEGIN'], ['l:LOOP', 'LOOP'], ['l:WHILE(:i < 3) DO', 'WHILE'], ['l :FOR i IN 1..3 DO', 'FOR']]) {
    has(scopes('source.hanasql', line), word, 'keyword.control.flow.hanasql');
  }
  has(scopes('source.hanasql', 'x = :begin_date'), ':begin_date', 'variable.other.readwrite.hanasql');
  has(scopes('source.hanasql', 'x = lib:while_open(1)'), 'while_open', 'support.function.library-member.hanasql');
});

/** The syntax findings of `text`: rule, line and message. */
function findings(text: string): string[] {
  return analyzeDocument({ text, languageId: 'hanasql' })
    .filter((d) => d.ruleId.startsWith('HANA-SYN'))
    .map((d) => `${d.ruleId}:${text.slice(0, d.start).split('\n').length}:${d.message}`);
}

/** `text` formatted; the second pass changes nothing. */
function formatTwice(text: string, options: PartialFormatterOptions = {}): string {
  const once = format(text, options);
  assert.equal(format(once, options), once, text);
  return once;
}

/** Complete statements that take a label, with `BREAK` or `CONTINUE` in the loops. */
const LABELED: readonly string[] = [
  'LOOP\nx = :x + 1;\nBREAK;\nEND LOOP;',
  'LOOP\nCONTINUE;\nEND LOOP;',
  'WHILE :x < 3 DO\nx = :x + 1;\nBREAK;\nEND WHILE;',
  'WHILE :x < 3 DO\nCONTINUE;\nEND WHILE;',
  'FOR i IN 1..3 DO\nIF :i = 2 THEN\nBREAK;\nEND IF;\nx = :i;\nEND FOR;',
  'FOR i IN 1..3 DO\nCONTINUE;\nEND FOR;',
  'LOOP\nBREAK;\nx = 1;\nEND LOOP;',
  'BEGIN\nx = 1;\nEND;',
  'BEGIN SEQUENTIAL EXECUTION\nLOOP\nBREAK;\nEND LOOP;\nEND;',
  // not in a loop
  'BEGIN\nBREAK;\nEND;',
  'BEGIN\nIF :x = 1 THEN\nCONTINUE;\nEND IF;\nEND;',
];

test('labels: the same findings and layout as without the label', () => {
  const options: PartialFormatterOptions[] = [{}, { trailingSemicolon: 'add' }, { beginOnNewLine: false }, { keywordCase: 'lower' }];
  const withoutLines = (list: readonly string[]): string[] => list.map((d) => d.replace(/:\d+:/, ':'));
  for (const place of PLACES) {
    for (const statement of LABELED) {
      const plain = place(statement);
      const labeled = place(`lbl: ${statement}`);
      if (plain.startsWith('CREATE')) {
        // the header parser takes no label before the body of a routine, and a loop is no body
        if (!statement.startsWith('BEGIN')) continue;
      } else {
        const expected = findings(plain);
        assert.deepEqual(findings(labeled), expected, labeled);
        assert.deepEqual(withoutLines(findings(place(`lbl:\n${statement}`))), withoutLines(expected), `${labeled} on two lines`);
      }
      for (const o of options) assert.equal(formatTwice(labeled, o).replaceAll('lbl: ', ''), formatTwice(plain, o), labeled);
    }
  }
});

test('labels: BREAK and CONTINUE in a labeled loop, and in a labeled block outside a loop', () => {
  const text = (statement: string): string => `DO BEGIN\nDECLARE x INT = 0;\nl: ${statement}\nx = 5;\nEND;`;
  for (const word of ['BREAK', 'CONTINUE']) {
    assert.deepEqual(findings(text(`LOOP\n${word};\nEND LOOP;`)), []);
    assert.deepEqual(findings(text(`WHILE :x < 3 DO\n${word};\nEND WHILE;`)), []);
    assert.deepEqual(findings(text(`FOR i IN 1..3 DO\n${word};\nEND FOR;`)), []);
    assert.deepEqual(findings(text(`BEGIN\n${word};\nEND l;`)), [`HANA-SYN-029:4:'${word}' is only allowed inside a 'LOOP', 'WHILE', or 'FOR' statement.`]);
  }
  assert.deepEqual(findings(text('LOOP\nBREAK;\nx = 1;\nEND LOOP;')), ["HANA-SYN-028:5:Unreachable statement after 'BREAK'."]);
});

test('labels: every statement verb that is not reserved can be one', () => {
  const verbs = [...new Set([...SQL_STATEMENT_STARTERS, ...SQLSCRIPT_STATEMENT_STARTERS])].filter((w) => !RESERVED.has(w)).map((w) => w.toLowerCase());
  assert.ok(verbs.includes('load') && verbs.includes('commit') && verbs.includes('update'));
  for (const verb of verbs) {
    const text = `DO BEGIN\n    DECLARE x INT = 0;\n    ${verb}: BEGIN\n        x = 1;\n    END ${verb};\n    x = 2;\n    ${verb}: LOOP\n        BREAK;\n    END LOOP;\nEND;\n`;
    assert.deepEqual(findings(text), [], text);
    for (const trailingSemicolon of ['preserve', 'add'] as const) assert.equal(formatTwice(text, { trailingSemicolon }), text);
    assert.equal(formatTwice(text, { identifierCase: 'upper' }), text.replaceAll(verb, verb.toUpperCase()).replaceAll(/\bx\b/g, 'X'));
  }
});

test('labels: the `;` missing after END, and an end label that is not the label of the block', () => {
  const text = (label: string, after: string): string => `DO BEGIN\nDECLARE x INT;\n${label}BEGIN\nx = 1;\nEND${after}\nEND;`;
  const missing = (word: string): string[] => [`HANA-SYN-025:6:Missing ';' at end of preceding statement before '${word}'.`];
  assert.deepEqual(findings(text('load: ', '\nLOAD t ALL;')), missing('LOAD'));
  assert.deepEqual(findings(text('load: ', '\nCOMMIT;')), missing('COMMIT'));
  assert.deepEqual(findings(text('load: ', '\nx = 2;')), missing('x'));
  assert.deepEqual(findings(text('', '\nCOMMIT;')), missing('COMMIT'));
  assert.deepEqual(findings(text('load: ', ' l;')), ["HANA-SYN-020:5:Label 'l' after 'END' does not match the block label 'load'."]);
});

test('labels: the `;` missing before a label', () => {
  for (const statement of ['DECLARE x INT = 0', 'x = 1', 'CALL p(1)', 'COMMIT', 'SELECT a INTO x FROM t', 'x = SELECT a FROM t WHERE b = 1', 'UPDATE t SET a = 1', 'IF :x = 1 THEN x = 1; END IF']) {
    for (const label of ['l', 'load', 'commit']) {
      for (const labeled of ['BEGIN\nx = 1;\nEND;', 'LOOP\nBREAK;\nEND LOOP;', 'FOR i IN 1..3 DO\nCONTINUE;\nEND FOR;']) {
        const text = `DO BEGIN\n${statement}\n${label}: ${labeled}\nEND;`;
        assert.deepEqual(findings(text), [`HANA-SYN-025:3:Missing ';' at end of preceding statement before '${label}'.`], text);
      }
    }
  }
});

test('labels: the layout after a handler header, a pragma, AS, DO and a comment', () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['DO BEGIN declare exit handler for sqlexception l : begin x = 1; end l; END;', 'DO BEGIN\n    DECLARE EXIT HANDLER FOR SQLEXCEPTION\n    l: BEGIN\n        x = 1;\n    END l;\nEND;\n'],
    ["DO BEGIN @AnalyzerSuppress('X') l: LOOP BREAK; END LOOP; END;", "DO BEGIN\n    @AnalyzerSuppress('X')\n    l: LOOP\n        BREAK;\n    END LOOP;\nEND;\n"],
    ['CREATE PROCEDURE p AS -- a\nl: BEGIN x = 1; END l;', 'CREATE PROCEDURE p\nAS -- a\nl: BEGIN\n    x = 1;\nEND l;\n'],
    ['CREATE PROCEDURE p AS\n-- a\nl: BEGIN x = 1; END l;', 'CREATE PROCEDURE p\nAS\n-- a\nl: BEGIN\n    x = 1;\nEND l;\n'],
    ['DO l: BEGIN x = 1; END l;', 'DO l: BEGIN\n    x = 1;\nEND l;\n'],
    ['DO BEGIN l: /* a */ LOOP BREAK; END LOOP; m: -- b\nBEGIN x = 1; END; END;', 'DO BEGIN\n    l: /* a */ LOOP\n        BREAK;\n    END LOOP;\n    m: -- b\n    BEGIN\n        x = 1;\n    END;\nEND;\n'],
    ['DO BEGIN "My l": LOOP BREAK; END LOOP; END;', 'DO BEGIN\n    "My l": LOOP\n        BREAK;\n    END LOOP;\nEND;\n'],
  ];
  for (const [text, expected] of cases) assert.equal(formatTwice(text), expected);
});

test('labels: the block snippets know the block of a labeled loop', () => {
  const at = (text: string) => blockSnippetPosition(text, text.length);
  assert.equal(at('DO BEGIN\nl: LOOP\n').statementStart, true);
  assert.deepEqual(at('DO BEGIN\nl: LOOP\nBREAK;\nEND LOOP;\n'), at('DO BEGIN\nLOOP\nBREAK;\nEND LOOP;\n'));
  assert.equal(at('DO BEGIN\nl: LOOP\nBREAK;\nEND LOOP;\n').topLevel, false);
});
