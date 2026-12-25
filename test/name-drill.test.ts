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
  'ISSUER', 'MANUAL', 'MESSAGE_TEXT', 'OPERATOR', 'OPTIONS', 'PARTITIONS', 'PERSISTENCE', 'RANDOM', 'RECORD', 'SENSITIVE',
  'SUBJECT', 'VOLUME',
  // the password of a user, the word of a macro
  'INITIAL1234', 'HANA_CLOUD',
];

/** `<source> <identifier>` of occurrences that the classifier leaves to the grammar. Remove an entry once it passes. */
const KNOWN_GAPS: readonly string[] = [
  // connection restrictions, roles, schemas and providers in administration statements
  'admin.sql BATCH_ONLY', 'admin.sql CORP_IDP', 'admin.sql KIOSK_ONLY', 'admin.sql REPORTING', 'admin.sql REPORT_ONLY',
  'admin.sql SALES', 'admin.sql SALES_AREA', 'admin.sql SHARED_READER', 'admin.sql SHARED_READS', 'admin.sql SP_REGION',
  'admin.sql SRC_ORDERS',
  // the database of RECOVER, the second object of EXPORT
  'admin.sql SHOP',
  // structured filters, table groups, key names, remote sources, partition names, anonymized views
  'ddl.sql FILES_SRC', 'ddl.sql HOLDER_CEK', 'ddl.sql ITEMS', 'ddl.sql ORDERS_VIEW', 'ddl.sql ORDER_ITEMS', 'ddl.sql P_OLD',
  'ddl.sql QTY', 'ddl.sql SALES_FILTER_PROVIDER', 'ddl.sql SALES_USER', 'ddl.sql SALES_VIEW', 'ddl.sql VISITS_ANON',
  // GROUP_SCORE(... IN (a FUZZY ..., b EXACT)), the argument of a hint, a grouping set after PREFIX
  'select.sql ADDR', 'select.sql CITY', 'select.sql ORDERS', 'select.sql REGION',
  // a table type named like a built-in type is that type
  'sqlscript.sql AMOUNT_T', 'sqlscript.sql AMOUNT_TT',
  // MAP_MERGE(:lt, f(...)), :lt.SEARCH((a), ...)
  'GET_DATA.hdbprocedure FN', 'sqlscript.sql ORDER_ID',
  // MAP_REDUCE(:lt, f(...) GROUP BY day AS g, p(g.day, g, lt_out)): the mapper, the reducer and the group
  'sqlscript.sql G', 'sqlscript.sql SPLIT_CALLS', 'sqlscript.sql SUM_CALLS',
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

const SOURCES: readonly (readonly [string, string])[] = [
  ...walkSamples({ includeBroken: false })
    .filter((f) => /^(?:hanasql|hdb(?:procedure|function|tablefunction|scalarfunction|library|trigger|tabletype))$/.test(sampleLanguageId(f) ?? ''))
    .map((f) => [path.basename(f), fs.readFileSync(f, 'utf8')] as const),
  ...loadFixtureCases().map((c) => [c.file, c.text] as const),
]
  .map(([name, text]) => [name, text.replace(/\r\n/g, '\n')] as const)
  // the body of an R or GraphScript routine names no SQL object
  .filter(([, text]) => !/\bLANGUAGE\s+(?:R|RLANG|GRAPH)\b/i.test(text));

test('renaming drill: a name that is also a keyword is a name at every occurrence', () => {
  const gaps = new Set<string>();
  const changed: string[] = [];
  let colored = 0;
  for (const [source, text] of SOURCES) {
    const code = lex(text, { collapseFormatOff: false }).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
    const before = tokenTypes(text);
    const identifiers = new Map<string, Token[]>();
    for (const t of code) if (isNeutral(t)) identifiers.set(nameOf(t), [...(identifiers.get(nameOf(t)) ?? []), t]);
    let n = 0;
    for (const [identifier, occurrences] of identifiers) {
      const name = NAMES[(n++ + identifier.length) % NAMES.length];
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
      const scopes = scopesOf(renamed);
      for (const at of places) {
        if (!SCOPED_AS_KEYWORD.test(scopes[at] ?? '')) continue;
        colored++;
        const type = after.get(at);
        if (!type || type === 'sqlKeyword') gaps.add(`${source} ${identifier}`);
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
        if (was !== is) changed.push(`${source}: ${identifier} as ${name} turns ${t.text} from ${was ?? 'nothing'} into ${is ?? 'nothing'}`);
      }
    }
  }
  assert.ok(colored > 1000, `${colored} occurrences that the grammar scopes as keywords`);
  assert.deepEqual([...gaps].filter((g) => !KNOWN_GAPS.includes(g)).sort(), [], 'names left with the colour of a keyword');
  assert.deepEqual(KNOWN_GAPS.filter((g) => !gaps.has(g)), [], 'known gaps that pass: remove them');
  assert.deepEqual(changed, []);
});
