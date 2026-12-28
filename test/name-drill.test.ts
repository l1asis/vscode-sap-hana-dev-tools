/**
 * Renaming drill for the semantic tokens: an identifier of a valid sample or fixture gets the name of a keyword that is
 * not reserved (`orders` becomes `type`). Every occurrence is still a name, and no other word changes. Unlike the checks
 * that read the classifier alone, the right answer is known beforehand, so a position that the classifier misses shows.
 * Spec: docs/specs/diagnostics/conformance-harness.md §4.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { FUNCTIONS, KEYWORDS, TYPES } from '../src/formatter/keywords';
import { tokenize as lex, type Token } from '../src/formatter/tokenizer';
import { PHRASES_BY_WORD } from '../src/sql/clause-phrases';
import { sqlSemanticTokens } from '../src/sql/sql-tokens';
import { catalogFunctions, loadFixtureCases, REPO_ROOT } from './helpers/conformance';
import { sampleLanguageId, walkSamples } from './helpers/samples';
import { tokenize } from './helpers/tm';
import * as path from 'node:path';

/** Names for the renamed identifiers: each is scoped as a keyword by the grammar, in every position or in a phrase. */
const NAMES = ['TYPE', 'DATE', 'KEY', 'COMMENT', 'USER', 'OFFSET', 'LANGUAGE', 'TEXT', 'PRIORITY', 'ENABLE'];
const SCOPED_AS_KEYWORD = /^(?:keyword\.(?:other|control)|storage|constant\.language|support\.constant)/;

/** Words of the samples and fixtures that are keywords, although the catalog does not have them. */
const KEYWORDS_OUTSIDE_THE_CATALOG: readonly string[] = [
  'ACTIVATE', 'AUDITING', 'BACKINT', 'DEACTIVATE', 'FORCE_FIRST_PASSWORD_CHANGE', 'HISTOGRAM', 'INFO', 'INSENSITIVE',
  'ISSUER', 'MANUAL', 'MESSAGE_TEXT', 'OPERATOR', 'OPTIONS', 'OWNED', 'PARTITIONS', 'PASSING', 'PERSISTENCE', 'RANDOM',
  'RECORD', 'SAMPLING', 'SENSITIVE', 'SIMPLE', 'SUBJECT', 'SUCCESS', 'VOLUME',
  // the password of a user, the word of a macro
  'INITIAL1234', 'HANA_CLOUD',
];

/** `<source> <identifier>` of occurrences that the classifier leaves to the grammar. Remove an entry once it passes. */
const KNOWN_GAPS: readonly string[] = [
  // a table type named like a built-in type (`IN it_rows date`, `RETURNS text`) is that type
  'sqlscript.sql AMOUNT_T', 'sqlscript.sql AMOUNT_TT', 'sqlscript.sql TT_ORDER',
  // a library named like a keyword before a `:` that is glued to its member (`load :v`): SAP HANA reads the keyword
  'sqlscript.sql COUNTERS',
  // a function named like a clause (`MERGE INTO t USING offset(7) AS s`)
  'dml.sql STAGED_SINCE',
];

const catalogWords = new Set(
  (JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs', 'specs', 'catalogs', 'sql-keywords.json'), 'utf8')) as { words: { name: string }[] }).words.map((w) => w.name)
);

const nameOf = (t: Token): string => (t.type === 'var' ? t.text.slice(1) : t.text).toUpperCase();
const nameStart = (t: Token): number => (t.type === 'var' ? t.start + 1 : t.start);

/** A word or variable that is no keyword, type or function, so that another name can take its place. */
function isNeutral(t: Token): boolean {
  if (t.type !== 'word' && t.type !== 'var') return false;
  const w = nameOf(t);
  return (
    /^[A-Z_]\w*$/.test(w) &&
    !catalogWords.has(w) &&
    !KEYWORDS.has(w) &&
    !TYPES.has(w) &&
    !FUNCTIONS.has(w) &&
    !PHRASES_BY_WORD.has(w) &&
    !catalogFunctions().has(w) &&
    !KEYWORDS_OUTSIDE_THE_CATALOG.includes(w)
  );
}

/** The type of the semantic token over each character. */
function tokenTypes(text: string): Map<number, string> {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const out = new Map<number, string>();
  for (const t of sqlSemanticTokens(text)) for (let i = 0; i < t.length; i++) out.set(starts[t.line] + t.character + i, t.type);
  return out;
}

/** The innermost scope of the grammar at each character. */
function scopesOf(text: string): string[] {
  const out: string[] = [];
  for (const t of tokenize('source.hanasql', text)) {
    const own = t.scopes.slice(1).filter((s) => !s.startsWith('meta.'));
    for (let i = 0; i < t.text.length; i++) out.push(own[own.length - 1] ?? '');
  }
  return out;
}

/** The file, its text, and whether it is a fixture case: small enough to try every name. */
const SOURCES: readonly (readonly [string, string, boolean])[] = [
  ...walkSamples({ includeBroken: false })
    .filter((f) => /^(?:hanasql|hdb(?:procedure|function|tablefunction|scalarfunction|library|trigger|tabletype))$/.test(sampleLanguageId(f) ?? ''))
    .map((f) => [path.basename(f), fs.readFileSync(f, 'utf8'), false] as const),
  ...loadFixtureCases().map((c) => [c.file, c.text, true] as const),
]
  .map(([name, text, fixture]) => [name, text.replace(/\r\n/g, '\n'), fixture] as const)
  // the body of an R or GraphScript routine names no SQL object
  .filter(([, text]) => !/\bLANGUAGE\s+(?:R|RLANG|GRAPH)\b/i.test(text));

test('renaming drill: a name that is also a keyword is a name at every occurrence', () => {
  const gaps = new Set<string>();
  const changed: string[] = [];
  let named = 0;
  for (const [source, text, fixture] of SOURCES) {
    const code = lex(text, { collapseFormatOff: false }).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
    const before = tokenTypes(text);
    const identifiers = new Map<string, Token[]>();
    for (const t of code) if (isNeutral(t)) identifiers.set(nameOf(t), [...(identifiers.get(nameOf(t)) ?? []), t]);
    let n = 0;
    for (const [identifier, occurrences] of identifiers) {
      const one = NAMES[(n++ + identifier.length) % NAMES.length];
      for (const name of fixture ? NAMES : [one]) {
        // the text has the word already; `SYS` and `SQLSCRIPT_*` make a name that of a built-in object
        if (identifier === 'SYS' || identifier.startsWith('SQLSCRIPT_') || new RegExp(`\\b${name}\\b`, 'i').test(text)) continue;
        let renamed = '';
        let last = 0;
        const places: number[] = [];
        for (const t of occurrences) {
          renamed += text.slice(last, nameStart(t));
          places.push(renamed.length);
          renamed += name;
          last = t.end;
        }
        renamed += text.slice(last);
        const after = tokenTypes(renamed);
        // the grammar takes most of the time, and only a word without the token of a name needs it
        let scopes: string[] | undefined;
        const isKeywordAt = (at: number): boolean => SCOPED_AS_KEYWORD.test((scopes ??= scopesOf(renamed))[at] ?? '');
        for (const at of places) {
          const type = after.get(at);
          if (type && type !== 'sqlKeyword') named++;
          else if (isKeywordAt(at)) gaps.add(`${source} ${identifier}`);
        }
        // the other words keep their tokens
        let shift = 0;
        let k = 0;
        for (const t of code) {
          while (k < occurrences.length && occurrences[k].end <= t.start) {
            shift += name.length - (occurrences[k].end - nameStart(occurrences[k]));
            k++;
          }
          if (occurrences.includes(t) || !/^(?:word|qident|var)$/.test(t.type)) continue;
          const was = before.get(t.start);
          const is = after.get(t.start + shift);
          // `SEARCH` before a line break and `notes` needs a token, `SEARCH` before `key` has the scope of a keyword
          if (was === 'sqlKeyword' && !is && isKeywordAt(t.start + shift)) continue;
          if (was !== is) changed.push(`${source}: ${identifier} as ${name} turns ${t.text} from ${was ?? 'nothing'} into ${is ?? 'nothing'}`);
        }
      }
    }
  }
  assert.ok(named > 20000, `${named} occurrences with the token of a name`);
  assert.deepEqual([...gaps].filter((g) => !KNOWN_GAPS.includes(g)).sort(), [], 'names left with the colour of a keyword');
  assert.deepEqual(KNOWN_GAPS.filter((g) => !gaps.has(g)), [], 'known gaps that pass: remove them');
  assert.deepEqual(changed, []);
});
