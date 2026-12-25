/**
 * Labels without a space after the `:` (`l:BEGIN`, `l :BEGIN`) read like `l: BEGIN` (docs/specs/grammars/sql-sqlscript.md
 * §4.1).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { readSqlNames } from '../src/analyzer/sql-names';
import { format } from '../src/formatter/formatter';
import { isLabeledWord, tokenize } from '../src/formatter/tokenizer';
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
  assert.match(format(text, {}), /^ *l :\n *BEGIN\n *x = 1;\n *END l;$/m);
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
