/**
 * The block that `END`, `ELSE`, `THEN` and similar words belong to, on hover (docs/specs/diagnostics/sql-intellisense.md
 * §2.12).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { maskForeignBodies } from '../src/analyzer/foreign-bodies';
import { isDesignTimeConfigOrKvMode } from '../src/sql/artifact-intellisense';
import { blockLineAt } from '../src/sql/block-owner';
import { getSqlCompletions, getSqlHover, SQL_INTELLISENSE_LANGUAGES } from '../src/sql/intellisense-core';
import { SQL_KEYWORDS_MAP } from '../src/sql/sql-catalog';
import { REPO_ROOT, sampleLanguageId, walkSamples } from './helpers/samples';

const LINE = /^(?:Closes|Belongs to) .*, line \d+\.$/m;

/** The block line of the card at each `|` of `code`, `-` for a card without it. */
function lines(code: string | readonly string[], languageId?: string): string[] {
  const pieces = (typeof code === 'string' ? code : code.join('\n')).split('|');
  const text = pieces.join('');
  let offset = 0;
  return pieces.slice(0, -1).map((piece) => {
    offset += piece.length;
    const card = getSqlHover(text, offset + 1, { languageId })?.markdown;
    assert.ok(card, `no card at ${offset} of ${text}`);
    return LINE.exec(card)?.[0] ?? '-';
  });
}

/** Asserts that no word of `code` that can belong to a block has the line. */
function assertNoLines(code: string): void {
  for (const m of code.matchAll(/\b(?:END|ELSE|ELSEIF|THEN|WHEN|IF|WHILE|FOR|LOOP|CASE)\b/g)) {
    assert.equal(blockLineAt(code, m.index), null, `${m[0]} at ${m.index} of ${code}`);
  }
}

const body = (...statements: string[]): string => ['DO BEGIN', ...statements, 'END;'].join('\n');

test('IF: END, THEN, ELSEIF and ELSE name the IF and its line', () => {
  const code = body('IF :lv_count > 0 |THEN', 'a = 1;', '|ELSEIF :b = 2 |THEN', 'a = 2;', '|ELSE', 'a = 3;', '|END |IF;');
  assert.deepEqual(lines(code), [...Array<string>(4).fill('Belongs to `IF :lv_count > 0`, line 2.'), 'Closes `IF :lv_count > 0`, line 2.', 'Closes `IF :lv_count > 0`, line 2.']);
});

test('loops: END and the word after it name the header', () => {
  const code = body('WHILE :i < 3 DO', 'i = :i + 1;', '|END |WHILE;', 'FOR i IN 1..3 DO', 'a = :i;', '|END |FOR;', 'FOR r AS c(1) DO', 'a = r.x;', '|END |FOR;', 'LOOP', 'BREAK;', '|END |LOOP;');
  const twice = (line: string): string[] => [line, line];
  assert.deepEqual(lines(code), [
    ...twice('Closes `WHILE :i < 3`, line 2.'),
    ...twice('Closes `FOR i IN 1..3`, line 5.'),
    ...twice('Closes `FOR r AS c(1)`, line 8.'),
    ...twice('Closes `LOOP`, line 11.'),
  ]);
});

test('CASE statement: with an operand and without', () => {
  assert.deepEqual(lines(body('CASE :x', '|WHEN 1 |THEN', 'a = 1;', '|ELSE', 'a = 2;', '|END |CASE;')), [
    ...Array<string>(3).fill('Belongs to `CASE :x`, line 2.'),
    ...Array<string>(2).fill('Closes `CASE :x`, line 2.'),
  ]);
  assert.deepEqual(lines(body('CASE', 'WHEN :x = 1 THEN a = 1;', '|WHEN :x = 2 THEN a = 2;', '|END CASE;')), [
    'Belongs to `CASE WHEN :x = 1`, line 2.',
    'Closes `CASE WHEN :x = 1`, line 2.',
  ]);
});

test('CASE expression: nested, in a condition and beside clauses', () => {
  const code = ['SELECT CASE a', '|WHEN 1 |THEN CASE WHEN b = 2 |THEN 1', '|ELSE 2 |END', '|ELSE (3)', '|END AS c FROM t;'];
  assert.deepEqual(lines(code), [
    'Belongs to `CASE a`, line 1.',
    'Belongs to `CASE a`, line 1.',
    'Belongs to `CASE WHEN b = 2`, line 2.',
    'Belongs to `CASE WHEN b = 2`, line 2.',
    'Closes `CASE WHEN b = 2`, line 2.',
    'Belongs to `CASE a`, line 1.',
    'Closes `CASE a`, line 1.',
  ]);
  assert.deepEqual(lines(body('IF CASE WHEN a = 1 |THEN 1 |END = 1 |THEN', 'x = 1;', '|END IF;')), [
    'Belongs to `CASE WHEN a = 1`, line 2.',
    'Closes `CASE WHEN a = 1`, line 2.',
    'Belongs to `IF CASE WHEN a = 1 THEN 1 END = 1`, line 2.',
    'Closes `IF CASE WHEN a = 1 THEN 1 END = 1`, line 2.',
  ]);
  assert.deepEqual(lines('SELECT a FROM t WHERE a = CASE WHEN b = 1 THEN 2 |END |FOR UPDATE;'), ['Closes `CASE WHEN b = 1`, line 1.', '-']);
  assert.deepEqual(lines('CREATE VIEW v AS SELECT SUM(CASE WHEN a = 1 THEN 2 |END) AS s FROM t', 'hdbview'), ['Closes `CASE WHEN a = 1`, line 1.']);
});

test('CASE JOIN', () => {
  const code = 'SELECT * FROM a LEFT OUTER MANY TO ONE CASE JOIN |WHEN a.k = 1 |THEN RETURN (x) FROM b ON a.x = b.x |ELSE RETURN (x) FROM c ON a.x = c.x |END AS j;';
  assert.deepEqual(lines(code), [...Array<string>(3).fill('Belongs to `CASE JOIN`, line 1.'), 'Closes `CASE JOIN`, line 1.']);
});

test('BEGIN: the routine, handler or label of the block', () => {
  for (const [code, line, languageId] of [
    ['CREATE PROCEDURE "s"."p" (IN a INT)\nLANGUAGE SQLSCRIPT AS\nBEGIN\nx = 1;\n|END;', 'Closes `CREATE PROCEDURE "s"."p"`, line 1.'],
    ['-- text\nCREATE OR REPLACE FUNCTION f RETURNS i INT AS\nBEGIN\ni = 1;\n|END;', 'Closes `CREATE OR REPLACE FUNCTION f`, line 2.'],
    ['PROCEDURE "a.b::p" AS BEGIN x = 1; |END', 'Closes `PROCEDURE "a.b::p"`, line 1.', 'hdbprocedure'],
    ['CREATE TRIGGER g AFTER INSERT ON t FOR EACH ROW\nBEGIN\nx = 1;\n|END;', 'Closes `CREATE TRIGGER g`, line 1.'],
    ['DO (IN a INT => 1)\nBEGIN\nx = 1;\n|END;', 'Closes `DO`, line 1.'],
    [body('BEGIN', 'x = 1;', '|END;'), 'Closes `BEGIN`, line 2.'],
    [body('BEGIN AUTONOMOUS TRANSACTION', 'x = 1;', '|END;'), 'Closes `BEGIN`, line 2.'],
    [body('outer: BEGIN', 'x = 1;', '|END outer;'), 'Closes `outer: BEGIN`, line 2.'],
    [body('DECLARE EXIT HANDLER FOR SQLEXCEPTION,', '  SQL_ERROR_CODE 301', 'BEGIN', 'x = 1;', '|END;'), 'Closes `DECLARE EXIT HANDLER FOR SQLEXCEPTION, SQL_ERROR_CODE 301`, line 2.'],
    [body('IF EXISTS (SELECT a FROM SQL FUNCTION RETURNS TABLE (a INT) BEGIN RETURN SELECT 1 AS a FROM dummy; |END) THEN x = 1; END IF;'), 'Closes `SQL FUNCTION`, line 2.'],
    ['SELECT * FROM\nSQL FUNCTION (IN a INT => 1) RETURNS TABLE (b INT) BEGIN RETURN SELECT :a AS b FROM dummy; |END AS f;', 'Closes `SQL FUNCTION`, line 2.'],
  ] as const) {
    assert.deepEqual(lines(code, languageId), [line], code);
  }
  const library = ['LIBRARY l LANGUAGE SQLSCRIPT AS', 'BEGIN', 'PUBLIC PROCEDURE a AS', 'BEGIN', 'x = 1;', '|END;', '|END'];
  assert.deepEqual(lines(library, 'hdblibrary'), ['Closes `PUBLIC PROCEDURE a`, line 3.', 'Closes `LIBRARY l`, line 1.']);
});

test('nested blocks: every END has its own', () => {
  const code = body('IF a = 1 THEN', 'FOR i IN 1..2 DO', 'IF b = 2 THEN', 'x = CASE WHEN c = 3 THEN 1 |END;', '|END IF;', '|END FOR;', '|ELSE', 'BEGIN', 'x = 1;', '|END;', '|END IF;').replace(/END;$/, '|END;');
  assert.deepEqual(lines(code), [
    'Closes `CASE WHEN c = 3`, line 5.',
    'Closes `IF b = 2`, line 4.',
    'Closes `FOR i IN 1..2`, line 3.',
    'Belongs to `IF a = 1`, line 2.',
    'Closes `BEGIN`, line 9.',
    'Closes `IF a = 1`, line 2.',
    'Closes `DO`, line 1.',
  ]);
});

test('the start is on one line, without comments, and cut to 80 characters', () => {
  assert.deepEqual(lines(body('if a = 1 -- END IF', '   and /* THEN */ b = 2', '|then x = 1; |end if;')), ['Belongs to `if a = 1 and b = 2`, line 2.', 'Closes `if a = 1 and b = 2`, line 2.']);
  const [line] = lines(body(`IF ${'a = 1 AND '.repeat(12)}b = 2 THEN x = 1; |END IF;`));
  assert.equal(/`(.*)`/.exec(line)![1], `${`IF ${'a = 1 AND '.repeat(12)}`.slice(0, 79)}…`);
  assert.deepEqual(lines(body("IF a = '`' THEN x = 1; |END IF;")), ["Closes `` IF a = '`' ``, line 2."]);
});

test('a quoted variable after the word is no label', () => {
  assert.deepEqual(lines(body('IF :"a" = 1 THEN', 'x = 1;', '|ELSE', 'x = 2;', '|END IF;')), ['Belongs to `IF :"a" = 1`, line 2.', 'Closes `IF :"a" = 1`, line 2.']);
  assert.deepEqual(lines(body('CASE :"a" WHEN 1 THEN x = 1; |END CASE;', 'WHILE :"a" < 3 DO x = 1; |END WHILE;')), ['Closes `CASE :"a"`, line 2.', 'Closes `WHILE :"a" < 3`, line 3.']);
});

test('words of other statements and names do not count', () => {
  const merge = 'MERGE INTO t USING u ON t.a = u.a |WHEN MATCHED |THEN UPDATE SET a = 1;';
  assert.deepEqual(lines(merge), ['-', '-']);
  assert.deepEqual(lines(body('CASE :x', 'WHEN 1 THEN', merge, '|END CASE;')), ['-', '-', 'Closes `CASE :x`, line 2.']);
  assert.deepEqual(lines(body('|IF t."END" = 1 THEN x = 1; |END IF;')), ['-', 'Closes `IF t."END" = 1`, line 2.']);
  assert.deepEqual(lines(body('|FOR i IN 1..2 |DO', '|CONTINUE;', 'END FOR;', 'DECLARE |EXIT HANDLER FOR SQLEXCEPTION x = 1;')), ['-', '-', '-', '-']);
  assertNoLines('CREATE TABLE t (a TIMESTAMP GENERATED ALWAYS AS ROW START, b TIMESTAMP GENERATED ALWAYS AS ROW END);');
  const graph = 'CREATE PROCEDURE p (OUT n INT) LANGUAGE GRAPH AS BEGIN |IF (1 > 0) { n = 1; } |ELSE { n = 2; } |END;';
  assert.deepEqual(lines(graph), ['-', '-', 'Closes `CREATE PROCEDURE p`, line 1.']);
});

test('unbalanced code: no word of the statement has the line', () => {
  for (const code of [
    // an END is missing
    body('IF a = 1 THEN', 'IF b = 2 THEN', 'x = 1;', 'ELSE', 'x = 2;', 'END IF;'),
    body('IF a = 1 THEN', 'x = 1;', 'ELSE IF b = 2 THEN', 'x = 2;', 'END IF;'),
    body('IF a = 1 THEN', 'x = 1;'),
    body('FOR i IN 1..2 DO', 'BEGIN', 'x = 1;', 'END FOR;'),
    body('BEGIN', 'x = 1;'),
    body('x = CASE WHEN a = 1 THEN CASE WHEN b = 2 THEN 1 END;', 'IF a = 1 THEN x = 1; END IF;'),
    body('x = (CASE WHEN a = 1 THEN 1);', 'IF a = 1 THEN x = 1; END IF;'),
    'IF a = 1 THEN',
    'SELECT CASE WHEN a = 1 THEN 2 FROM t;',
    // an END too many
    body('IF a = 1 THEN', 'x = 1;', 'END IF;', 'END IF;'),
    body('x = CASE WHEN a = 1 THEN 2 END END;'),
    body('IF a = 1 THEN', 'x = 1;', 'END IF;', 'END;', 'x = 2;'),
    body('IF a = 1 THEN x = 1; END IF;', 'END;'),
    // an END with the wrong word
    body('WHILE a = 1 DO', 'x = 1;', 'END IF;'),
    body('IF a = 1 THEN', 'x = 1;', 'END;'),
    body('LOOP', 'BREAK;', 'END FOR;'),
    // a branch after ELSE
    body('IF a = 1 THEN x = 1;', 'ELSE x = 2;', 'ELSE x = 3;', 'END IF;'),
    'SELECT CASE WHEN a = 1 THEN 2 ELSE 3 ELSE 4 END FROM t;',
  ]) {
    assertNoLines(code);
  }
});

test('unbalanced code: the statements before and after keep their lines', () => {
  const good = body('IF a = 1 THEN x = 1; |END IF;');
  const line = 'Closes `IF a = 1`, line ';
  assert.deepEqual(lines([good, body('IF b = 2 THEN x = 1;'), good]), [`${line}2.`, `${line}8.`]);
  assert.deepEqual(lines(['SELECT CASE WHEN a = 1 THEN 2 FROM t;', good]), [`${line}3.`]);
  // the END too many may be one of the routine before it, not of the one before that
  assert.deepEqual(lines([good, good, 'SELECT 1 FROM dummy;', 'END;', good]), [`${line}2.`, '-', `${line}10.`]);
});

test('unbalanced code: an END too many counts back to the start of its routine', () => {
  const good = body('IF a = 1 THEN x = 1; |END IF;');
  // the BEGIN of the library is missing: each END closes the routine before its own
  const library = ['CREATE LIBRARY l LANGUAGE SQLSCRIPT AS', 'PUBLIC PROCEDURE a AS BEGIN x = 1; |END;', 'PUBLIC PROCEDURE b AS BEGIN x = 1; |END;', 'END;'];
  assert.deepEqual(lines([good, ...library, good]), ['Closes `IF a = 1`, line 2.', '-', '-', 'Closes `IF a = 1`, line 9.']);
  // an R body without its END runs into the next routine
  const r = 'CREATE PROCEDURE r (OUT o t) LANGUAGE RLANG AS BEGIN\no <- 1\n';
  assert.deepEqual(lines([`${r}|END;`, 'CREATE PROCEDURE p AS BEGIN x = 1; |END;']), ['Closes `CREATE PROCEDURE r`, line 1.', 'Closes `CREATE PROCEDURE p`, line 4.']);
  assert.deepEqual(lines([r, 'CREATE PROCEDURE p AS BEGIN x = 1; |END;']), ['-']);
});

test('a header that is not complete gives no line', () => {
  assert.deepEqual(lines(body('IF a = 1', 'x = 1;', '|END IF;')), ['-']);
  assert.deepEqual(lines(body('IF THEN', 'x = 1;', '|END IF;')), ['-']);
  assert.deepEqual(lines('SELECT CASE |WHEN a = 1 2 |END FROM t;'), ['-', '-']);
});

test('the line stands between the syntax and the description; completion has none', () => {
  const code = 'DO BEGIN IF a = 1 THEN x = 1; END IF; END;';
  const { syntax, description } = SQL_KEYWORDS_MAP.END.forms![1];
  const card = getSqlHover(code, code.indexOf('END IF'))!.markdown;
  assert.ok(card.startsWith(`\`\`\`sql\n${syntax}\n\`\`\`\n\nCloses \`IF a = 1\`, line 1.\n\n${description}\n\n`), card);
  const typed = 'DO BEGIN IF a = 1 THEN x = 1; EN';
  assert.doesNotMatch(getSqlCompletions(typed, typed.length).find((c) => c.label === 'END')?.documentation ?? '', LINE);
});

// ---- samples and conformance fixtures ------------------------------------------------------------------------------

const BLOCK_WORDS = /(?<![\w$#.@:])(?:END|ELSE|ELSEIF|THEN|WHEN|IF|WHILE|FOR|LOOP|CASE|BEGIN)(?![\w$#])/gi;
/** `text` with blanks for its comments, strings, quoted names, and R and GraphScript bodies. */
const codeOf = (text: string): string => maskForeignBodies(text).replace(/--.*|\/\*[^]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"/g, (m) => m.replace(/[^\n]/g, ' '));

/** The valid texts: the samples and each case of the conformance fixtures. */
function validTexts(): { readonly name: string; readonly text: string; readonly languageId: string }[] {
  const out: { name: string; text: string; languageId: string }[] = [];
  for (const file of walkSamples({ includeBroken: false })) {
    const languageId = sampleLanguageId(file);
    const text = fs.readFileSync(file, 'utf8');
    if (languageId && SQL_INTELLISENSE_LANGUAGES.includes(languageId) && !isDesignTimeConfigOrKvMode(languageId, text)) out.push({ name: file, text, languageId });
  }
  const fixtures = path.join(REPO_ROOT, 'test', 'fixtures', 'conformance');
  for (const file of fs.readdirSync(fixtures).filter((f) => f.endsWith('.sql'))) {
    for (const text of fs.readFileSync(path.join(fixtures, file), 'utf8').split(/^(?=-- @case)/m).slice(1)) {
      out.push({ name: `${file}: ${text.slice(0, text.indexOf('\n'))}`, text, languageId: 'hanasql' });
    }
  }
  return out.filter((t) => /\bEND\b/i.test(codeOf(t.text)));
}

/** The opener of each `END` without a kind and of each `END CASE` in the valid code `code`: its word and line, by the offset of the `END`. */
function openers(code: string): Map<number, { readonly word: string; readonly line: number }> {
  const out = new Map<number, { word: string; line: number }>();
  const stack: { word: string; line: number }[] = [];
  const pattern = /(?<![\w$#@:]|(?<!\.)\.)(?:AS\s+ROW\s+END|END\s+(?:IF|WHILE|LOOP|FOR(?!\s+(?:UPDATE|JSON|XML)))|CASE\s+(?:IN)?SENSITIVE|END(?:\s+CASE)?|BEGIN|CASE)(?![\w$#])/gi;
  for (const m of code.matchAll(pattern)) {
    if (/^(?:BEGIN|CASE)$/i.test(m[0])) stack.push({ word: m[0].toUpperCase(), line: code.slice(0, m.index).split('\n').length });
    else if (/^END(?:\s+CASE)?$/i.test(m[0])) out.set(m.index, stack.pop()!);
  }
  assert.deepEqual(stack, []);
  return out;
}

test('valid code: every END of a block or CASE has the line, and the named line has the quoted text', () => {
  let count = 0;
  for (const { name, text, languageId } of validTexts()) {
    const code = codeOf(text);
    const sourceLines = text.split('\n');
    const opened = openers(code);
    for (const m of code.matchAll(/(?<![\w$#.])END(?![\w$#])/gi)) {
      const line = blockLineAt(text, m.index, languageId);
      if (!line) {
        // a column of a system-versioned table
        assert.match(code.slice(0, m.index), /\bAS\s+ROW\s+$/i, `${name}: END at ${m.index}`);
        continue;
      }
      count++;
      const [, quoted, n] = /^Closes `+ ?(.*?) ?`+, line (\d+)\.$/.exec(line)!;
      assert.ok(sourceLines[Number(n) - 1].includes(quoted.split(/[ (:…]/)[0]), `${name}: ${line}`);
      const opener = opened.get(m.index);
      if (opener) assert.equal(/^CASE\b/i.test(quoted), opener.word === 'CASE', `${name}: ${line}`);
      if (opener?.word === 'CASE' || quoted === 'BEGIN') assert.equal(Number(n), opener?.line, `${name}: ${line}`);
      const kind = /^\s+(IF|WHILE|FOR|LOOP)\b(?!\s+(?:UPDATE|JSON|XML))/i.exec(code.slice(m.index + 3))?.[1];
      if (kind) assert.ok(quoted.toUpperCase().startsWith(kind.toUpperCase()), `${name}: ${line}`);
    }
  }
  assert.ok(count > 200, String(count));
});

/** What `line` says without the quoted text, which changes with a word lost from the header: `Closes IF 4`. */
const target = (line: string | null): string | undefined => line?.replace(/^(\w+(?: to)?) `+ ?([\w:]+).*, line (\d+)\.$/, '$1 $2 $3').toUpperCase();

test('damaged code: without one of its block words, a text gives the line it had or none', () => {
  let shown = 0;
  for (const { name, text, languageId } of validTexts()) {
    const words = [...codeOf(text).matchAll(BLOCK_WORDS)];
    const opened = openers(codeOf(text));
    const before = words.map((m) => blockLineAt(text, m.index, languageId));
    for (const lost of words) {
      // blanks keep every offset and line
      const damaged = text.slice(0, lost.index) + ' '.repeat(lost[0].length) + text.slice(lost.index + lost[0].length);
      words.forEach((m, k) => {
        const line = m === lost ? null : blockLineAt(damaged, m.index, languageId);
        if (!line) return;
        shown++;
        // a routine or handler with a damaged header is not named, but its `BEGIN` is
        if (/^Closes `BEGIN`/i.test(line) && line.endsWith(` line ${opened.get(m.index)?.line}.`)) return;
        assert.equal(target(line), target(before[k]), `${name}: ${m[0]} at ${m.index} without ${lost[0]} at ${lost.index}`);
      });
    }
  }
  assert.ok(shown > 200, String(shown));
});
