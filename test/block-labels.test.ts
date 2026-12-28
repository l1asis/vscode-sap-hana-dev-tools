/**
 * Labels of statements (docs/specs/grammars/sql-sqlscript.md §4.1), which SAP HANA rejects: one finding for each labeled
 * statement (docs/specs/diagnostics/syntax-rules.md `HANA-SYN-020` *Labels*). Apart from it, a labeled statement reads
 * like the one without its label, and labels without a space after the `:` (`l:BEGIN`, `l :BEGIN`) like `l: BEGIN`. The
 * library of a member (`lib: v = 1`) is no label.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { DEFAULT_ANALYZER_OPTIONS, type AnalyzerDiagnostic, type AnalyzerOptions } from '../src/analyzer/types';
import { SQL_STATEMENT_STARTERS, SQLSCRIPT_STATEMENT_STARTERS } from '../src/analyzer/keyword-sets';
import type { PlatformId } from '../src/analyzer/target-platforms';
import { readSqlNames } from '../src/analyzer/sql-names';
import { format } from '../src/formatter/formatter';
import { RESERVED } from '../src/formatter/keywords';
import { formatterViolations } from './helpers/conformance';
import { layoutProblems } from './helpers/layout-drill';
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
  ['IF :x < 3 THEN', 'END IF;'],
  ['IF(:x < 3) THEN', 'ELSE\nx = 2;\nEND IF;'],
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
  assert.deepEqual(findings(text), []);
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
  has(scopes('source.hanasql', 'l :IF :x = 1 THEN'), 'IF', 'keyword.control.flow.hanasql');
  has(scopes('source.hanasql', 'l:IF(:x = 1) THEN'), 'IF', 'keyword.control.flow.hanasql');
  has(scopes('source.hanasql', 'lib:commit()'), 'commit', 'support.function.library-member.hanasql');
  has(scopes('source.hanasql', 'x = :begin_date'), ':begin_date', 'variable.other.readwrite.hanasql');
  has(scopes('source.hanasql', 'x = lib:while_open(1)'), 'while_open', 'support.function.library-member.hanasql');
});

const isLabelFinding = (d: AnalyzerDiagnostic): boolean => d.ruleId === 'HANA-SYN-020' && d.message.startsWith('Unexpected label');

/** The findings about labels in `text`. */
const labelFindings = (text: string, languageId = 'hanasql', options: Partial<AnalyzerOptions> = {}): AnalyzerDiagnostic[] =>
  analyzeDocument({ text, languageId, options: { ...DEFAULT_ANALYZER_OPTIONS, ...options } }).filter(isLabelFinding);

/** `text` with every edit of the QuickFixes of its label findings. */
function withoutLabels(text: string, languageId = 'hanasql'): string {
  const edits = labelFindings(text, languageId).flatMap((d) => d.fixes[0].edits).sort((a, b) => b.start - a.start);
  return edits.reduce((t, e) => t.slice(0, e.start) + e.newText + t.slice(e.end), text);
}

/** The findings of `text` that are not about labels: rule, line and message. */
function findings(text: string): string[] {
  return analyzeDocument({ text, languageId: 'hanasql' })
    .filter((d) => !isLabelFinding(d))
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
  'IF :x = 1 THEN\nx = 2;\nEND IF;',
  'IF :x = 1 THEN\nx = 2;\nELSEIF :x = 2 THEN\nx = 3;\nELSE\nLOOP\nBREAK;\nEND LOOP;\nEND IF;',
];

/** Other statements that take a label, which has no counterpart after them. */
const SIMPLE: readonly string[] = [
  'SELECT a FROM t;',
  'SELECT COUNT(*) INTO x FROM t WHERE a = 1;',
  '(SELECT a FROM t);',
  'WITH w AS (SELECT a FROM t) SELECT a FROM w;',
  'INSERT INTO t VALUES (1);',
  'INSERT INTO t SELECT a FROM u;',
  'UPDATE t SET a = 2 WHERE a = 1;',
  'DELETE FROM t WHERE a = 1;',
  'UPSERT t VALUES (1) WHERE a = 1;',
  'MERGE INTO t USING u ON t.a = u.a WHEN MATCHED THEN UPDATE SET a = 1;',
  'TRUNCATE TABLE t;',
  'CALL p(1);',
  'CALL "P";',
  "EXEC 'SELECT a FROM t';",
  "EXECUTE IMMEDIATE 'SELECT a FROM t';",
  'COMMIT;',
  'ROLLBACK;',
  'SIGNAL SQL_ERROR_CODE 10001;',
  'RETURN;',
  'BREAK;',
  'lt = SELECT a FROM t;',
  'la[1] = 1;',
  'lt.a[1] = 1;',
  ':lt.INSERT((1));',
];

/** The word after the `END` of `statement`: `LOOP`, `FOR`, `WHILE`, `IF` or, for a block, ``. */
const kindOf = (statement: string): string => /^(?:LOOP|FOR|WHILE|IF)/.exec(statement)?.[0] ?? '';

/** `statement` with `label` before it and `end` after its last `END`. */
const withLabels = (statement: string, label: string, end: string): string => `${label}: ${statement.replace(/;$/, ` ${end};`)}`;

test('labels: the same findings and layout as without the label', () => {
  const options: PartialFormatterOptions[] = [{}, { trailingSemicolon: 'add' }, { beginOnNewLine: false }, { keywordCase: 'lower' }];
  const withoutLines = (list: readonly string[]): string[] => list.map((d) => d.replace(/:\d+:/, ':'));
  for (const place of PLACES) {
    for (const statement of LABELED) {
      const plain = place(statement);
      const labeled = place(`lbl: ${statement}`);
      // a loop is no body of a routine
      if (plain.startsWith('CREATE') && !statement.startsWith('BEGIN')) continue;
      const expected = findings(plain);
      const count = place('#').split('#').length - 1;
      assert.deepEqual(findings(labeled), expected, labeled);
      assert.equal(labelFindings(labeled).length, count, labeled);
      assert.equal(withoutLabels(labeled), plain);
      assert.deepEqual(withoutLines(findings(place(`lbl:\n${statement}`))), withoutLines(expected), `${labeled} on two lines`);
      assert.equal(withoutLabels(place(`lbl:\n${statement}`)), plain);
      for (const o of options) assert.equal(formatTwice(labeled, o).replaceAll('lbl: ', ''), formatTwice(plain, o), labeled);
      // the end label and a label in double quotes
      for (const [label, end] of [['lbl', 'lbl'], ['lbl', '"LBL"'], ['"My l"', '"My l"'], ['"a""b"', '"a""b"']]) {
        const both = place(withLabels(statement, label, end));
        const glued = both.replaceAll(`${label}: `, `${label}:`);
        for (const text of [both, glued]) {
          assert.deepEqual(findings(text), expected, text);
          assert.equal(labelFindings(text).length, count, text);
          assert.equal(withoutLabels(text), plain);
        }
        for (const o of options) {
          assert.equal(formatTwice(both, o).replaceAll(`${label}: `, '').replaceAll(` ${end};`, ';'), formatTwice(plain, o), both);
        }
      }
    }
  }
});

test('labels: a statement of any other kind has the findings and the layout that it has without them', () => {
  const place = (statement: string): string =>
    `DO BEGIN\nDECLARE x INTEGER = 0;\nDECLARE la INTEGER ARRAY;\nDECLARE lt TABLE (a INTEGER);\nx = 1;\n${statement}\nx = 5;\nEND;`;
  for (const statement of SIMPLE) {
    const plain = place(statement);
    // the first word that a message names
    const word = /^(?::?\w+|\()/.exec(statement)![0];
    for (const label of ['lbl', 'load', '"My l"']) {
      for (const colon of [': ', ' : ', ':\n', ': -- a\n', ':', ' :']) {
        // `lbl:lt` and `lbl::lt` are other names
        if (!colon.endsWith(' ') && !colon.endsWith('\n') && /^(?:l|:)/.test(statement)) continue;
        const labeled = place(`${label}${colon}${statement}`);
        const [found, ...others] = labelFindings(labeled);
        assert.equal(found?.message, `Unexpected label '${label}' before '${word}': SQLScript has no labels.`, labeled);
        assert.deepEqual(others, [], labeled);
        if (!colon.includes('\n')) assert.deepEqual(findings(labeled), findings(plain), labeled);
        if (!colon.includes('-- a')) {
          assert.equal(withoutLabels(labeled), plain);
          for (const o of [{}, { trailingSemicolon: 'add' }, { keywordCase: 'lower' }] as const) {
            assert.equal(formatTwice(labeled, o).replaceAll(`${label}: `, ''), formatTwice(plain, o), labeled);
          }
        }
      }
    }
  }
});

test('labels: a label before a declaration, a handler and its action', () => {
  const text = 'DO BEGIN\na: DECLARE x INTEGER = 0;\nb:DECLARE EXIT HANDLER FOR SQLEXCEPTION c: x = 1;\nDECLARE CONTINUE HANDLER FOR SQL_ERROR_CODE 301 d: SELECT :x FROM DUMMY;\nEND;';
  assert.deepEqual(labelFindings(text.replace('c: x = 1', 'c: SELECT :x FROM DUMMY')).map((d) => d.message.slice(17, 34)), ["'a' before 'DECLA", "'b' before 'DECLA", "'c' before 'SELEC", "'d' before 'SELEC"]);
  // the action writes a member of the library `c`
  assert.deepEqual(labelFindings(text).map((d) => d.message.slice(17, 34)), ["'a' before 'DECLA", "'b' before 'DECLA", "'d' before 'SELEC"]);
});

test('labels: two labels before one statement', () => {
  const text = 'DO BEGIN\na: b: LOOP\nBREAK;\nEND LOOP b;\nEND;';
  assert.deepEqual(labelFindings(text).map((d) => d.message), ["Unexpected label 'a' before 'b': SQLScript has no labels.", "Unexpected label 'b' before 'LOOP': SQLScript has no labels."]);
  assert.deepEqual(findings(text), []);
  assert.equal(withoutLabels(text), 'DO BEGIN\nLOOP\nBREAK;\nEND LOOP;\nEND;');
  assert.equal(formatTwice(text), 'DO BEGIN\n    a: b: LOOP\n        BREAK;\n    END LOOP b;\nEND;\n');
});

test('labels: before code that is broken', () => {
  const text = (statement: string): string => `DO BEGIN\nCOMMIT;\n${statement}\nCOMMIT;\nEND;`;
  for (const statement of ['l: ;', 'l: SELCT a FROM t;', 'l: foo bar;']) {
    assert.deepEqual(labelFindings(text(statement)).length, 1, statement);
    // rule and line: a misspelled verb at the start of a statement has another message than one after a prefix
    const places = (t: string): string[] => findings(t).map((f) => f.split(':').slice(0, 2).join(':'));
    assert.deepEqual(places(text(statement)), places(text(statement.slice(3))), statement);
  }
  // a statement without its `END` has that finding only, as a loop does
  assert.deepEqual(labelFindings(text('l: IF 1 = 1 THEN')), []);
  assert.deepEqual(findings(text('l: IF 1 = 1 THEN')), findings(text('IF 1 = 1 THEN')));
});

test('labels: outside a body, only before a statement', () => {
  assert.deepEqual(labelFindings('l: SELECT a FROM t;').map((d) => d.message), ["Unexpected label 'l' before 'SELECT': SQLScript has no labels."]);
  for (const text of ['"id": {"value": 0}', 'Result: 10', 'import: the library', 'service: { }']) assert.deepEqual(labelFindings(text), [], text);
});

test('labels: the library of a member is none', () => {
  const place = (statement: string): string => `DO BEGIN\nDECLARE x INTEGER = 1;\n${statement}\nx = :x + 1;\nEND;`;
  const errors = (text: string): string[] => analyzeDocument({ text, languageId: 'hanasql', options: { ...DEFAULT_ANALYZER_OPTIONS, variableColon: 'all' } }).filter((d) => d.severity === 'error' || d.ruleId === 'HANA-LINT-008').map((d) => `${d.ruleId}: ${d.message}`);
  for (const library of ['lib', '"Lib"', '"app::lib"', 'sch.lib', 'load', '"S"."Lib"']) {
    for (const colon of [':', ': ', ' : ', ' :', ':\n']) {
      // `load :v` can go on with a statement
      if (library === 'load' && colon.startsWith(' ')) continue;
      for (const rest of ['x = 1;', 'x := :x;', '"X" = 1;', 'x = (SELECT MAX(a) FROM t);', 'load = 1;', 'commit();', 'p(:x);', 'p(x);']) {
        const text = place(`${library}${colon}${rest}`);
        assert.deepEqual(errors(text), [], text);
        assert.deepEqual(errors(place(`IF :x = 1 THEN ${library}${colon}${rest} ELSE ${library}${colon}${rest} END IF;`)), [], text);
        formatTwice(text);
      }
    }
  }
  // glued, it is meant as a member
  assert.deepEqual(labelFindings(place('lib:lt = SELECT a FROM t;')), []);
  // values of a `CASE` expression
  assert.deepEqual(errors(place('x = CASE WHEN :x = 1 THEN lib:load WHEN :x = 2 THEN lib:open ELSE lib:commit END;')), []);
  assert.equal(formatTwice(place('lib : x = 1;')), 'DO BEGIN\n    DECLARE x INTEGER = 1;\n    lib: x = 1;\n    x = :x + 1;\nEND;\n');
});

test('labels: a variable is none', () => {
  for (const statement of ['IF :"x" = 1 THEN COMMIT; END IF;', 'EXEC :"x";', 'OPEN :"c";', 'x = :"x";', 'EXEC :commit;', 'RETURN :"x";']) {
    assert.deepEqual(labelFindings(`DO BEGIN\n${statement}\nEND;`), [], statement);
  }
  const kinds = (text: string): string[] => tokenize(text).filter((t) => t.text.includes(':')).map((t) => `${t.type} ${t.text}`);
  for (const text of ['x = lib:load;', 'x = CASE WHEN 1 = 1 THEN lib:load END;', 'CALL p(a, :commit);', 'WHERE a LIKE :open', 'lib:open = 1;', 'x = 1 lib:open;']) {
    assert.match(kinds(text).join(), /^var :(?:load|commit|open)$/, text);
  }
  for (const text of ['l:COMMIT;', 'l :OPEN c;', 'l:INSERT /* a */ INTO t VALUES (1);', "x = 1; l:EXECUTE IMMEDIATE 'a';", 'IF 1 = 1 THEN l:CALL p; END IF;', 'x = 1\nl:SELECT a FROM t;']) {
    assert.match(kinds(text).join(), /^punct :$/, text);
  }
  assert.equal(isLabeledWord('l:EXECUTE IMMEDIATE \'a\';', 2), true);
  assert.equal(isLabeledWord('lib:open = 1;', 4), false);
});

test('labels: BREAK and CONTINUE in a labeled loop, and in a labeled block outside a loop', () => {
  const text = (statement: string): string => `DO BEGIN\nDECLARE x INT = 0;\nl: ${statement}\nx = 5;\nEND;`;
  for (const word of ['BREAK', 'CONTINUE']) {
    assert.deepEqual(findings(text(`LOOP\n${word};\nEND LOOP;`)), []);
    assert.deepEqual(findings(text(`WHILE :x < 3 DO\n${word};\nEND WHILE;`)), []);
    assert.deepEqual(findings(text(`FOR x IN 1..3 DO\n${word};\nEND FOR;`)), []);
    assert.deepEqual(findings(text(`BEGIN\n${word};\nEND l;`)), [`HANA-SYN-029:4:'${word}' is only allowed inside a 'LOOP', 'WHILE', or 'FOR' statement.`]);
  }
  assert.deepEqual(findings(text('LOOP\nBREAK;\nx = 1;\nEND LOOP;')), ["HANA-SYN-028:5:Unreachable statement after 'BREAK'."]);
});

test('labels: every statement verb that is not reserved can be one', () => {
  const verbs = [...new Set([...SQL_STATEMENT_STARTERS, ...SQLSCRIPT_STATEMENT_STARTERS])].filter((w) => !RESERVED.has(w)).map((w) => w.toLowerCase());
  assert.ok(verbs.includes('load') && verbs.includes('commit') && verbs.includes('update'));
  for (const verb of verbs) {
    const loops = [['LOOP', 'LOOP'], ['FOR i IN 1..3 DO', 'FOR'], ['WHILE :x < 3 DO', 'WHILE']]
      .map(([head, kind]) => `    ${verb}: ${head}\n        BREAK;\n    END ${kind} ${verb};\n    ${verb}: ${head}\n        BREAK;\n    END ${kind};\n`)
      .join('');
    const text = `DO BEGIN\n    DECLARE x INT = 0;\n    DECLARE i INT;\n    ${verb}: BEGIN\n        x = 1;\n    END ${verb};\n    x = 2;\n${loops}END;\n`;
    assert.deepEqual(findings(text), [], text);
    for (const trailingSemicolon of ['preserve', 'add'] as const) assert.equal(formatTwice(text, { trailingSemicolon }), text);
    assert.equal(formatTwice(text, { identifierCase: 'upper' }), text.replaceAll(verb, verb.toUpperCase()).replaceAll(/\bx\b/g, 'X').replaceAll(/\bi\b/g, 'I'));
  }
});

test('labels: the `;` missing after END, and an end label that is not the label of the block', () => {
  const text = (label: string, after: string): string => `DO BEGIN\nDECLARE x INT;\n${label}BEGIN\nx = 1;\nEND${after}\nEND;`;
  const missing = (word: string): string[] => [`HANA-SYN-025:6:Missing ';' at end of preceding statement before '${word}'.`];
  assert.deepEqual(findings(text('load: ', '\nLOAD t ALL;')), missing('LOAD'));
  assert.deepEqual(findings(text('load: ', '\nCOMMIT;')), missing('COMMIT'));
  assert.deepEqual(findings(text('load: ', '\nx = 2;')), missing('x'));
  assert.deepEqual(findings(text('', '\nCOMMIT;')), missing('COMMIT'));
  assert.deepEqual(findings(text('load: ', ' l;')), []);
  assert.deepEqual(labelFindings(text('load: ', ' l;')).map((d) => d.message), ["Unexpected label 'load' before 'BEGIN': SQLScript has no labels."]);
});

test('labels: the end label of a loop', () => {
  for (const loop of LABELED.filter((s) => kindOf(s))) {
    const kind = kindOf(loop);
    const text = (label: string, end: string): string => `DO BEGIN\nDECLARE x INT = 0;\n${label}${loop.replace(/;$/, end)}\nx = 5;\nEND;`;
    const plain = findings(text('', ';'));
    const report = (label: string, end: string): string[] => findings(text(label, end)).filter((f) => !plain.includes(f)).map((f) => f.replace(/:\d+:/, ':'));
    // one finding, on the first label, also when the second is another name
    const ends = [['l: ', ' l;'], ['l: ', ' L;'], ['l: ', '\nl;'], ['l: ', ' m;'], ['l: ', ' "l";'], ['"l": ', ' l;'], ['"l": ', ' "l";']];
    for (const [label, end] of ends) {
      const [found, ...others] = labelFindings(text(label, end));
      assert.deepEqual([found.message, others], [`Unexpected label '${label.slice(0, -2)}' before '${kind}': SQLScript has no labels.`, []]);
      assert.deepEqual(report(label, end).filter((f) => !/^HANA-(?:SYN-028|PERF)/.test(f)), [], text(label, end));
      assert.equal(withoutLabels(text(label, end)), text('', ';'));
    }
    assert.deepEqual(labelFindings(text('', ' "l";')).map((d) => d.message), [`Unexpected label '"l"' after 'END ${kind}': SQLScript has no labels.`]);
    assert.equal(withoutLabels(text('', ' l;')), text('', ';'));
    // the next statement, not a label
    for (const label of ['', 'l: ', 'load: ']) {
      for (const next of ['LOAD t ALL;', 'BREAK;', 'COMMIT;', 'x = 1;', 'l2: LOOP\nBREAK;\nEND LOOP l2;', 'BEGIN\nx = 1;\nEND;']) {
        const word = /^\w+/.exec(next)![0];
        assert.ok(report(label, `\n${next}`).includes(`HANA-SYN-025:Missing ';' at end of preceding statement before '${word}'.`), text(label, `\n${next}`));
      }
    }
  }
});

test('labels: a name after END IF is one on the same line only', () => {
  const text = (end: string, label = ''): string => `DO BEGIN\n${label}IF 1 = 1 THEN COMMIT; END IF${end}\nEND;`;
  for (const end of [' l;', ' "l";', ' /* a */ l;']) {
    assert.deepEqual(labelFindings(text(end)).map((d) => d.message), [`Unexpected label '${end.includes('"') ? '"l"' : 'l'}' after 'END IF': SQLScript has no labels.`]);
    assert.deepEqual(findings(text(end)), []);
  }
  assert.equal(withoutLabels(text(' l;')), text(';'));
  // on the next line, or a statement: its `;` is missing
  for (const [end, word] of [['\nl;', 'l'], ['\n"l";', '"l"'], [' COMMIT;', 'COMMIT'], [' x = 1;', 'x']]) {
    assert.deepEqual(labelFindings(text(end)), []);
    assert.equal(findings(text(end))[0], `HANA-SYN-025:${end.startsWith('\n') ? 3 : 2}:Missing ';' at end of preceding statement before '${word}'.`);
  }
  // the label of the statement
  assert.equal(withoutLabels(text('\nl;', 'l: ')), text(';'));
  assert.deepEqual(findings(text('\nl;', 'l: ')), []);
});

test('labels: the body of a routine, a trigger, a library and an anonymous block', () => {
  const bodies: ReadonlyArray<readonly [string, string]> = [
    ['hanasql', 'CREATE PROCEDURE p AS #BEGIN\nDELETE FROM t WHERE a = 1;\nEND@;'],
    ['hanasql', 'CREATE PROCEDURE p AS n INT; #BEGIN\nn = 1;\nCALL q(:n);\nEND@;'],
    ['hanasql', 'CREATE FUNCTION f () RETURNS r INT AS #BEGIN\nr = 1;\nEND@;'],
    ['hanasql', 'CREATE TRIGGER g AFTER INSERT ON t FOR EACH ROW #BEGIN\nDELETE FROM u WHERE a = 1;\nEND@;'],
    ['hanasql', 'DO #BEGIN\nDELETE FROM t WHERE a = 1;\nEND@;\nSELECT a FROM t;'],
    ['hanasql', 'DO (IN n INT => 1) #BEGIN\nCALL q(:n);\nEND@;'],
    ['hanasql', 'CREATE LIBRARY k AS BEGIN\nPUBLIC PROCEDURE m () AS #BEGIN\nDELETE FROM t WHERE a = 1;\nEND@;\nEND;'],
    ['hdbprocedure', 'PROCEDURE p AS #BEGIN\nDELETE FROM t WHERE a = 1;\nEND@'],
    ['hdbprocedure', 'PROCEDURE p AS #BEGIN\nDELETE FROM t WHERE a = 1;\nEND@;'],
    ['hdbtrigger', 'TRIGGER g AFTER INSERT ON t FOR EACH ROW #BEGIN\nDELETE FROM u WHERE a = 1;\nEND@'],
    ['hdblibrary', 'LIBRARY k AS BEGIN\nPUBLIC PROCEDURE m () AS #BEGIN\nDELETE FROM t WHERE a = 1;\nEND@;\nEND'],
  ];
  for (const [languageId, body] of bodies) {
    const text = (label: string, end: string): string => body.replace('#', label).replace('@', end);
    const others = (t: string): string[] => analyzeDocument({ text: t, languageId }).filter((d) => !isLabelFinding(d)).map((d) => `${d.ruleId}:${d.message}`);
    for (const [label, end, at] of [['l: ', '', 'l'], ['l:', ' l', 'l'], ['"L": ', ' l', '"L"'], ['', ' p', 'p'], ['', ' "p"', '"p"']]) {
      const labeled = text(label, end);
      const found = labelFindings(labeled, languageId);
      assert.deepEqual(found.map((d) => [labeled.slice(d.start, d.end), d.severity]), [[at, 'error']], labeled);
      assert.equal(withoutLabels(labeled, languageId), text('', ''));
      assert.deepEqual(others(labeled), others(text('', '')), labeled);
    }
  }
});

test('labels: a warning when SAP HANA Cloud is the only target', () => {
  const text = 'DO BEGIN\nl: LOOP\nBREAK;\nEND LOOP;\nEND;';
  const severity = (...targetPlatforms: PlatformId[]): string[] => labelFindings(text, 'hanasql', { targetPlatforms }).map((d) => d.severity);
  assert.deepEqual(severity('cloud'), ['warning']);
  for (const set of [['xsc'], ['hdi'], ['hdi', 'cloud'], []] as PlatformId[][]) assert.deepEqual(severity(...set), ['error'], set.join());
});

test('labels: the QuickFix leaves comments and line breaks', () => {
  assert.equal(
    withoutLabels('DO BEGIN\n  l /* a */ : -- b\n  LOOP\n    BREAK;\n  END LOOP /* c */ l; -- d\nEND;'),
    'DO BEGIN\n   /* a */ -- b\n  LOOP\n    BREAK;\n  END LOOP /* c */ ; -- d\nEND;'
  );
  assert.equal(withoutLabels('DO BEGIN\n  l:\n  LOOP\n    BREAK;\n  END LOOP\n  l;\nEND;'), 'DO BEGIN\n  LOOP\n    BREAK;\n  END LOOP;\nEND;');
});

test('labels: nested blocks and loops have one finding each', () => {
  const text = 'DO a: BEGIN\nb: LOOP\nc: BEGIN\nBREAK;\nEND c;\nEND LOOP b;\nEND a;';
  assert.deepEqual(labelFindings(text).map((d) => text.slice(d.start, d.end)), ['a', 'b', 'c']);
  assert.equal(withoutLabels(text), 'DO BEGIN\nLOOP\nBEGIN\nBREAK;\nEND;\nEND LOOP;\nEND;');
});

test('labels: names after an END that are no label', () => {
  for (const text of [
    'SELECT CASE WHEN a = 1 THEN 1 END l FROM t;',
    'DO BEGIN\nSELECT a FROM SQL FUNCTION RETURNS TABLE (a INT) BEGIN RETURN SELECT a FROM t; END l;\nEND;',
    'CREATE FUNCTION f () RETURNS TABLE (a INT) AS BEGIN\nRETURN SELECT a FROM t;\nEND WITH CACHE RETENTION 10;',
  ]) {
    assert.deepEqual(labelFindings(text), [], text);
  }
});

/** Labels of all kinds, in valid code apart from them. */
const LAYOUTS: readonly string[] = [
  `DO BEGIN
  DECLARE v_n INTEGER = 0;
  outer_step: BEGIN
    v_n = 1;
  END outer_step;
  Inner_Step: BEGIN
    v_n = 2;
  END INNER_STEP;
  BEGIN
    v_n = 3;
  END;
  v_n = :v_n + 1;
  IF :v_n > 0 THEN
    v_n = 4;
  END IF;
END;`,
  `DO BEGIN
  DECLARE v_n INTEGER = 0;
  outer_step:BEGIN
    v_n = 1;
    inner_step :BEGIN SEQUENTIAL EXECUTION
      v_n = 2;
    END inner_step;
  END outer_step;
  last_step:BEGIN
    v_n = 3;
  END;
END;`,
  `DO BEGIN
  DECLARE v_n INTEGER = 0;
  DECLARE i INTEGER;
  count_up: LOOP
    IF :v_n > 5 THEN
      BREAK;
    END IF;
    v_n = :v_n + 1;
  END LOOP;
  count_down: WHILE :v_n > 0 DO
    v_n = :v_n - 1;
    IF :v_n = 2 THEN
      CONTINUE;
    END IF;
  END WHILE;
  each_step:
  FOR i IN 1 .. 3 DO
    checked: BEGIN
      IF :i = 2 THEN
        BREAK;
      END IF;
    END checked;
  END FOR;
  v_n = 5;
END;`,
  `DO BEGIN
  DECLARE v_n INTEGER = 0;
  load: BEGIN
    v_n = 1;
  END load;
  Update: LOOP
    BREAK;
  END LOOP;
  commit: BEGIN
    v_n = 3;
  END COMMIT;
END;`,
  `DO BEGIN
  DECLARE v_n INTEGER = 0;
  DECLARE i INTEGER;
  count_up: LOOP
    v_n = :v_n + 1;
    BREAK;
  END LOOP count_up;
  Each_Step: FOR i IN 1 .. 3 DO
    v_n = :i;
    CONTINUE;
  END FOR EACH_STEP;
  load: WHILE :v_n > 0 DO
    v_n = :v_n - 1;
  END WHILE load;
  update: FOR i IN 1 .. 2 DO
    v_n = :i;
  END FOR update;
END;`,
  `DO BEGIN
  DECLARE v_n INTEGER = 0;
  "First step": BEGIN
    v_n = 1;
  END "First step";
  "Each parcel":LOOP
    v_n = :v_n + 1;
    BREAK;
  END LOOP "Each parcel";
  "LAST_STEP": BEGIN
    v_n = 3;
  END last_step;
END;`,
];

test('labels: the formatter leaves them as they are', () => {
  for (const text of LAYOUTS) {
    assert.deepEqual(formatterViolations(text), [], text);
    assert.deepEqual(layoutProblems({ id: 'labels', text, languageId: 'hanasql' }), [], text);
    assert.deepEqual(findings(text), findings(withoutLabels(text)), text);
    assert.deepEqual(labelFindings(withoutLabels(text)), []);
  }
});

test('labels: an end label and a label in double quotes read as without them', () => {
  const read = (text: string): unknown => {
    const { folds, hover } = readings(text) as { folds: unknown; hover: (string | undefined)[] };
    const labels = [...readSqlNames(tokenize(text).filter((t) => !/Comment$/.test(t.type))).names.values()].filter((role) => role === 'label').length;
    return { folds, closes: hover.filter((h) => h?.includes('Closes')).length, labels };
  };
  for (const statement of LABELED) {
    const place = (s: string): string => `DO BEGIN\nDECLARE x INT = 0;\n${s}\nx = 5;\nEND;`;
    const plain = read(place(statement)) as object;
    for (const [label, end] of [['l', 'l'], ['"My l"', '"My l"']]) {
      assert.deepEqual(read(place(withLabels(statement, label, end))), { ...plain, labels: 2 }, statement);
    }
  }
  const text = 'DO BEGIN\nDECLARE x INT;\n"My l":BEGIN\nx = 1;\nEND "My l";\nEND;';
  assert.match(getSqlHover(text, text.indexOf('END "') + 1)?.markdown ?? '', /^Closes `"My l": BEGIN`, line 3\.$/m);
});

test('labels: the `;` missing before a label', () => {
  for (const statement of ['DECLARE x INT = 0', 'x = 1', 'CALL p(1)', 'COMMIT', 'SELECT a INTO x FROM t', 'x = SELECT a FROM t WHERE b = 1', 'UPDATE t SET a = 1', 'IF :x = 1 THEN x = 1; END IF']) {
    for (const label of ['l', 'load', 'commit', '"My l"']) {
      for (const labeled of ['BEGIN\nx = 1;\nEND;', 'LOOP\nBREAK;\nEND LOOP;', 'FOR i IN 1..3 DO\nCONTINUE;\nEND FOR;']) {
        const text = `DO BEGIN\n${statement}\n${label}: ${labeled}\nEND;`;
        assert.deepEqual(findings(text).filter((f) => f.startsWith('HANA-SYN')), [`HANA-SYN-025:3:Missing ';' at end of preceding statement before '${label}'.`], text);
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
