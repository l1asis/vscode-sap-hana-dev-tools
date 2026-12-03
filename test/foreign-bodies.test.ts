/**
 * Routine bodies in another language (R, GraphScript) are blanked before the SQL analyzers read a document,
 * so the code after the routine is lexed and checked as SQL.
 * Spec: docs/specs/diagnostics/syntax-rules.md §1 item 6, style-rules.md §3.1.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { maskForeignBodies } from '../src/analyzer/foreign-bodies';
import { parseRoutineHeader } from '../src/analyzer/sql-header';
import { tokenize } from '../src/formatter/tokenizer';
import type { AnalyzerOptions } from '../src/analyzer/types';

/** A SQLScript procedure with dynamic SQL from a parameter (HANA-SEC-001 / 003) and a misspelled SELECT (HANA-SYN-021). */
const AFTER = [
  'CREATE PROCEDURE q (IN iv_t NVARCHAR(100)) AS',
  'BEGIN',
  "  EXEC 'SELECT * FROM ' || :iv_t;",
  '  SELEC 1 FROM dummy;',
  'END;',
  '',
].join('\n');

const BEFORE: Record<string, string> = {
  'R routine, apostrophe in a comment': "CREATE PROCEDURE p LANGUAGE RLANG AS\nBEGIN\n  # it's a model\n  x <- 1\nEND;\n",
  'R routine, quote in a string': 'CREATE PROCEDURE p LANGUAGE R AS\nBEGIN\n  s <- "it\'s"\nEND;\n',
  'R routine, plain': 'CREATE PROCEDURE p LANGUAGE R AS\nBEGIN\n  x <- 1\nEND;\n',
  'GraphScript block': 'DO LANGUAGE GRAPH BEGIN\n  INTEGER i = 0;\nEND;\n',
  'GraphScript procedure': 'CREATE PROCEDURE g (OUT n INT) LANGUAGE GRAPH READS SQL DATA AS\nBEGIN\n  GRAPH w = GRAPH("S", "W");\n  n = INTEGER(COUNT(VERTICES(:w)));\nEND;\n',
};

const OPTS: Partial<AnalyzerOptions> = { targetPlatforms: ['hdi'] };
const ruleIdsFrom = (text: string, from: number): string[] =>
  analyzeDocument({ text, languageId: 'hanasql', options: OPTS })
    .filter((d) => d.start >= from)
    .map((d) => d.ruleId)
    .sort();

test('maskForeignBodies: blanks the body only, keeps offsets, line breaks, BEGIN and END', () => {
  const src = "CREATE PROCEDURE p LANGUAGE RLANG AS\r\nBEGIN\r\n  # it's\r\n  x <- 1\r\nEND;\r\nSELECT 1 FROM dummy;";
  const masked = maskForeignBodies(src);
  assert.equal(masked.length, src.length);
  assert.equal(masked, src.replace("  # it's", '        ').replace('  x <- 1', '        '));
  // a body on the line of BEGIN, and a comment between LANGUAGE and the name
  const oneLine = 'DO LANGUAGE /* g */ GRAPH BEGIN INTEGER i = 0; END;';
  const maskedLine = maskForeignBodies(oneLine);
  assert.equal(maskedLine.length, oneLine.length);
  assert.match(maskedLine, /^DO LANGUAGE \/\* g \*\/ GRAPH BEGIN +END;$/);
  // idempotent: syntax.ts and style.ts mask the text dispatch already masked
  for (const text of [src, oneLine, 'CREATE PROCEDURE p LANGUAGE R AS BEGIN r <- t; END;\nSELECT 1 FROM dummy;', ...Object.values(BEFORE)]) {
    assert.equal(maskForeignBodies(maskForeignBodies(text)), maskForeignBodies(text), text);
  }
  // nothing to blank
  for (const text of ['SELECT r FROM t;', 'CREATE PROCEDURE p LANGUAGE SQLSCRIPT AS BEGIN SELECT 1 AS r FROM dummy; END;', 'CREATE PROCEDURE p LANGUAGE R AS HEADER ONLY;']) {
    assert.equal(maskForeignBodies(text), text);
  }
});

test('the statements after an R or GraphScript routine are checked like the same statements alone', () => {
  const alone = ruleIdsFrom(AFTER, 0);
  assert.deepEqual(alone, ['HANA-SEC-001', 'HANA-SEC-003', 'HANA-SYN-021']);
  for (const [name, before] of Object.entries(BEFORE)) {
    assert.deepEqual(ruleIdsFrom(before + AFTER, before.length), alone, name);
  }
});

test('R and GraphScript routines themselves stay free of syntax errors, also as headerless HDI roots', () => {
  for (const [name, src] of Object.entries(BEFORE)) {
    const errors = analyzeDocument({ text: src, languageId: 'hanasql', options: OPTS }).filter((d) => d.category === 'syntax');
    assert.deepEqual(errors, [], name);
  }
  const hdi = 'PROCEDURE "app::SCORE" (IN t "app::T", OUT r "app::T")\nLANGUAGE RLANG\nAS\nBEGIN\n  # don\'t refit\n  r <- t[t$x > 0, ]\nEND';
  assert.deepEqual(analyzeDocument({ text: hdi, languageId: 'hdbprocedure', options: OPTS }).filter((d) => d.category === 'syntax'), []);
});

test('a one-line R routine ends at its inline END, also as a headerless HDI root', () => {
  const oneLine = 'CREATE PROCEDURE p (IN t "T") LANGUAGE RLANG AS BEGIN r <- t; END;\n';
  assert.deepEqual(ruleIdsFrom(oneLine + AFTER, oneLine.length), ruleIdsFrom(AFTER, 0));
  const syntaxOf = (text: string, languageId: string) =>
    analyzeDocument({ text, languageId, options: OPTS }).filter((d) => d.category === 'syntax');
  assert.deepEqual(syntaxOf(oneLine, 'hanasql'), []);
  assert.deepEqual(syntaxOf('CREATE PROCEDURE p LANGUAGE R AS BEGIN END;\n', 'hanasql'), []);
  assert.deepEqual(syntaxOf('PROCEDURE "P" (IN t "T") LANGUAGE RLANG AS BEGIN r <- t; END', 'hdbprocedure'), []);
  assert.deepEqual(syntaxOf('PROCEDURE "P" (IN t "T") LANGUAGE RLANG AS BEGIN r <- t; END -- done\n', 'hdbprocedure'), []);
  // `end;` inside R code on a line with more R code after a later line-start END: the line-start END wins
  const both = 'CREATE PROCEDURE p LANGUAGE R AS BEGIN x <- end; y <- 1\nEND;\n';
  assert.equal(maskForeignBodies(both), both.replace(' x <- end; y <- 1', ' '.repeat(' x <- end; y <- 1'.length)));
  // An expression that continues (`x <- 1 + END;`) is no inline END
  const cont = 'CREATE PROCEDURE p LANGUAGE R AS BEGIN x <- 1 + END;\n';
  assert.equal(maskForeignBodies(cont).trimEnd(), 'CREATE PROCEDURE p LANGUAGE R AS BEGIN');
});

test('an R body without a closing END leaves its BEGIN open', () => {
  const src = "CREATE PROCEDURE p LANGUAGE R AS\nBEGIN\n  # it's\n  x <- 1\n";
  const ids = analyzeDocument({ text: src, languageId: 'hanasql', options: OPTS }).map((d) => d.ruleId);
  assert.ok(ids.includes('HANA-SYN-020'), ids.join());
});

test('suppression directives inside an R body are R text, not SQL comments', () => {
  // `x--1` is R arithmetic; `--` must not start a SQL comment that suppresses the next line
  const src = `CREATE PROCEDURE p LANGUAGE R AS\nBEGIN\n  y <- x-- hanasql-analyze-disable-next-line HANA-SYN-021\nEND;\n${AFTER}`;
  assert.ok(ruleIdsFrom(src, src.indexOf('CREATE PROCEDURE q')).includes('HANA-SYN-021'));
});

test('DO LANGUAGE GRAPH: the anonymous block header is valid and names its language [CLOUD]', () => {
  const src = "DO (IN i_key NVARCHAR(10) => 'A', OUT o_n BIGINT => ?) LANGUAGE GRAPH\nBEGIN\n  INTEGER i = 0;\nEND;";
  const toks = tokenize(src).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const h = parseRoutineHeader(toks, 0, { inLibrary: false });
  assert.ok(h);
  assert.equal(h.language, 'GRAPH');
  assert.deepEqual(h.issues, []);
  assert.equal(toks[h.beginIdx].text, 'BEGIN');
  // Negative: another word after the parameters is still reported
  const bad = tokenize("DO (IN a INT => 1) LANGUAGE SQLSCRIPT BEGIN SELECT 1 FROM dummy; END;");
  assert.deepEqual(parseRoutineHeader(bad, 0, { inLibrary: false })?.issues.map((i) => i.ruleId), ['HANA-SYN-040']);
});
