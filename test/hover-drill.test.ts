/**
 * Hovers every word of the valid samples and of the conformance fixtures that is in the keyword or function catalog
 * (docs/specs/diagnostics/sql-intellisense.md §2.11, §2.13).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { sqlScriptSymbolsOf } from '../src/analyzer/sqlscript-rename';
import { getSqlHover } from '../src/sql/intellisense-core';
import { keywordFormsAt } from '../src/sql/keyword-forms';
import { SQL_FUNCTIONS, SQL_KEYWORDS_MAP } from '../src/sql/sql-catalog';
import { isInOtherLanguageBody, sqlNameStarts } from '../src/sql/sql-tokens';
import { validSqlTexts } from './helpers/sql-texts';

const FUNCTIONS = new Set(SQL_FUNCTIONS.map((f) => f.name.toUpperCase()));
/** The last line of a keyword, type or system variable card (§2.10), and the category line of a function card (§6.2). */
const KEYWORD_CARD = /^SAP HANA .* \(`\[/m;
const FUNCTION_CARD = /^_[A-Z][^\n]*_[^\n]* · `\[/m;

interface Place {
  readonly name: string;
  readonly word: string;
  readonly text: string;
  readonly start: number;
  readonly card: string | undefined;
  readonly isName: boolean;
  readonly otherLanguage: boolean;
}

const places: Place[] = [];
for (const { name, text, languageId } of validSqlTexts()) {
  const names = sqlNameStarts(text);
  for (const t of sqlScriptSymbolsOf(text).tokens) {
    if (t.type !== 'word' && t.type !== 'sysvar') continue;
    const word = t.text.toUpperCase().replace(/^::/, '');
    if (!SQL_KEYWORDS_MAP[word] && !FUNCTIONS.has(word)) continue;
    const start = t.end - word.length;
    places.push({ name, word, text, start, card: getSqlHover(text, start, { languageId })?.markdown, isName: names.has(t.start), otherLanguage: isInOtherLanguageBody(text, t.start) });
  }
}

/** The place with some of its line, for a failure. */
const where = (p: Place): string =>
  `${p.name}\n    ${p.text.slice(Math.max(0, p.start - 60), p.start).replace(/\s+/g, ' ')}«${p.word}»${p.text.slice(p.start + p.word.length, p.start + p.word.length + 40).replace(/\s+/g, ' ')}`;

test('drill: the known uses cover every keyword of valid code', () => {
  assert.deepEqual(places.filter((p) => p.card?.includes('No known use of this word')).map(where), []);
  assert.ok(places.length > 5500, String(places.length));
  const words = new Set(places.map((p) => p.word)).size;
  assert.ok(words > 400, String(words));
});

test('drill: each place decides for one use of the word', () => {
  const several = places.filter((p) => p.card && KEYWORD_CARD.test(p.card) && (keywordFormsAt(SQL_KEYWORDS_MAP[p.word], p.text, p.start) ?? []).length > 1);
  assert.deepEqual(several.map(where), []);
});

test('drill: a name has no card of a keyword or function', () => {
  const names = places.filter((p) => p.isName && !p.otherLanguage);
  const wrong = names.filter((p) => p.card && (KEYWORD_CARD.test(p.card) || (FUNCTION_CARD.test(p.card) && !/^\s*\(/.test(p.text.slice(p.start + p.word.length)))));
  assert.deepEqual(wrong.map(where), []);
  assert.ok(names.length > 100, String(names.length));
});

test('drill: every keyword that is no name has a card', () => {
  const silent = places.filter((p) => !p.card && !p.isName && !p.otherLanguage && SQL_KEYWORDS_MAP[p.word]);
  assert.deepEqual(silent.map(where), []);
});
