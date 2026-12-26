/**
 * The link to all uses of a keyword on its card, and their list (docs/specs/diagnostics/sql-intellisense.md §2.11).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { getSqlCompletions, getSqlHover, type SqlHoverResult } from '../src/sql/intellisense-core';
import { keywordForms, listedForms } from '../src/sql/keyword-forms';
import { SQL_KEYWORDS_MAP } from '../src/sql/sql-catalog';

/** The card at `|`, with the link to all uses or, with `shown`, their list. */
function hover(marked: string, shown = false): SqlHoverResult {
  const offset = marked.indexOf('|');
  const found = getSqlHover(marked.slice(0, offset) + marked.slice(offset + 1), offset, { keywordUses: { shown: () => shown, link: (start) => `command:uses?${start}` } });
  assert.ok(found, marked);
  return found;
}
const graph = (body: string): string => `CREATE PROCEDURE p () LANGUAGE GRAPH READS SQL DATA AS BEGIN ${body} END;`;
type Forms = readonly { readonly syntax: string }[];
const list = (forms: Forms): string => `\n\n**All ${forms.length} uses**\n\n\`\`\`hanasql-syntax\n${forms.map((f) => f.syntax).join('\n')}\n\`\`\`\n\nSAP HANA `;
const link = (forms: Forms, start: number): string => `\n\n[Show all ${forms.length} uses](command:uses?${start})\n\nSAP HANA `;

test('uses: a card with some of the uses has a link to all of them, or their list, before the last line', () => {
  for (const [word, code] of [
    ['ON', 'SELECT * FROM a JOIN b |ON a.x = b.x'],
    ['WITH', '|WITH q AS (SELECT a FROM t) SELECT a FROM q'],
    ['SELECT', '|SELECT a FROM t'],
    ['END', 'DO BEGIN IF 1 = 1 THEN x = 1; |END IF; END;'],
    // after a dot
    ['INSERT', 'CREATE PROCEDURE p AS BEGIN DECLARE lt TABLE (a INT); :lt.|INSERT((1)); END;'],
  ]) {
    const forms = listedForms(SQL_KEYWORDS_MAP[word]);
    assert.ok(forms.length > 1, word);
    const closed = hover(code);
    assert.ok(closed.markdown.includes(link(forms, code.indexOf('|'))), `${code}\n${closed.markdown}`);
    assert.equal(closed.usesLink, true, code);
    const open = hover(code, true);
    assert.equal(open.markdown, closed.markdown.replace(link(forms, code.indexOf('|')), () => list(forms)));
    assert.equal(open.usesLink, undefined, code);
  }
});

test('uses: a card that shows every use, or no known one, has no link', () => {
  for (const code of [
    'SELECT a FROM t GROUP BY a |HAVING a > 1',
    // one use that belongs to a place
    "SELECT TRIM(|BOTH 'x' FROM a) FROM t",
    // the card lists the uses already
    'SELECT * FROM t |ON',
    'SELECT |ABS(a) FROM t',
    'CREATE TABLE t (a |DECIMAL(5, 2))',
  ]) {
    for (const { markdown, usesLink } of [hover(code), hover(code, true)]) {
      assert.doesNotMatch(markdown, /command:|ll \d+ uses/, code);
      assert.equal(usesLink, undefined, code);
    }
  }
});

test('uses: a GraphScript body lists its own uses, too, and SQL code does not', () => {
  const entry = SQL_KEYWORDS_MAP.IF;
  assert.ok(keywordForms(entry).length > listedForms(entry).length);
  assert.ok(hover(graph('|IF (1 = 1) { INT a = 1; }'), true).markdown.includes(list(keywordForms(entry))));
  assert.ok(hover('DO BEGIN |IF 1 = 1 THEN x = 1; END IF; END;', true).markdown.includes(list(listedForms(entry))));
  // one use in SQL and one in GraphScript
  assert.deepEqual([listedForms(SQL_KEYWORDS_MAP.WHERE).length, keywordForms(SQL_KEYWORDS_MAP.WHERE).length], [1, 2]);
  assert.equal(hover('SELECT a FROM t |WHERE a = 1').usesLink, undefined);
  assert.equal(hover(graph('MULTISET<VERTEX> m = v IN VERTICES(:g) |WHERE :v.a == 1;')).usesLink, true);
});

test('uses: code that looks like a link stays in a code span', () => {
  for (const code of ["DO BEGIN IF a = '`[x](command:uses)' THEN x = 1; |END IF; END;", "DO BEGIN IF a = '``[x](command:uses)' THEN x = 1; |END IF; END;"]) {
    const { markdown, usesLink } = hover(code);
    assert.equal(usesLink, true);
    // no run of backticks in the code is as long as the one around it
    const [, fence, quoted] = /\n\nCloses (`+) ?(.*?) ?\1, line 1\.\n\n/.exec(markdown)!;
    assert.match(quoted, /^IF a = '`+\[x\]\(command:uses\)'$/);
    assert.ok(![...quoted.matchAll(/`+/g)].some(([run]) => run === fence), quoted);
  }
});

test('uses: completion documentation, and a card without a reader of the link, have none', () => {
  const typed = 'SELECT * FROM a JOIN b O';
  assert.doesNotMatch(getSqlCompletions(typed, typed.length).find((c) => c.label === 'ON')!.documentation, /ll \d+ uses/);
  assert.doesNotMatch(getSqlHover('SELECT a FROM t', 0)!.markdown, /ll \d+ uses/);
});
