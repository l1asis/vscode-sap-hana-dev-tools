/**
 * Completion of the keywords of CDS, OData services and Classic roles (docs/specs/diagnostics/sql-intellisense.md §2.16).
 * The readers of the hover cards read the code up to the cursor and tell which keywords could come next. Pure TypeScript,
 * no VS Code dependency.
 */
import { availableOn, type TargetPlatforms } from '../analyzer/target-platforms';
import { cdsTokenize } from '../formatter/cds';
import { roleTokenize } from '../formatter/hdbrole';
import { xsodataTokenize } from '../formatter/xsodata';
import { artifactBlockCompletions } from './artifact-block-snippets';
import { cdsKeywordOptions } from './cds-keywords';
import type { SqlCompletionCandidate } from './intellisense-core';
import { artifactKeywords, cardOf } from './keyword-cards';
import { cardMarkdown, type KeywordOptions, type ReaderToken } from './keyword-reader';
import { odataKeywordOptions } from './odata-keywords';
import { roleKeywordOptions } from './role-keywords';

/** The word at the cursor, and the tokens before it. */
interface Place<T extends ReaderToken> {
  /** With its sign (`@`, `#`, `$`) and with dots (`REPO.READ`), up to the cursor. */
  readonly prefix: string;
  readonly start: number;
  readonly end: number;
  readonly before: readonly T[];
}

/** An open string or quoted name, whose last quote is missing or doubled. */
const isOpen = ({ text }: ReaderToken): boolean => {
  const quote = text[0];
  return (quote === "'" || quote === '"') && (text.length < 2 || (text.split(quote).length - 1) % 2 === 1);
};

/** `undefined` in a comment, a string, a quoted name or a number. `word`: the characters of a keyword. */
function placeAt<T extends ReaderToken>(text: string, offset: number, tokenize: (text: string) => readonly T[], word = /[\w.]/): Place<T> | undefined {
  let start = offset;
  while (start > 0 && word.test(text[start - 1])) start--;
  if (start > 0 && /[@#$]/.test(text[start - 1])) start--;
  const prefix = text.slice(start, offset);
  if (prefix && !/^[@#$A-Za-z_]/.test(prefix)) return undefined;
  const before = tokenize(text.slice(0, start));
  const last = before[before.length - 1];
  if (last?.end === start) {
    if (last.type === 'lineComment' || last.type === 'raw' || isOpen(last)) return undefined;
    if (last.type === 'blockComment' && !/^\/\*[^]*\*\/$/.test(last.text)) return undefined;
    // `![name`
    if (last.type === 'bident' && !last.text.endsWith(']')) return undefined;
  }
  let end = offset;
  if (prefix) while (end < text.length && word.test(text[end]) && text[end] !== '.') end++;
  return { prefix, start, end, before };
}

interface Found extends KeywordOptions {
  readonly place: Place<ReaderToken>;
  readonly types?: boolean;
}

/** The last place that was read: for one request, the keywords and the types of the file (§2.16) both ask for it. */
let last: { readonly languageId: string; readonly text: string; readonly offset: number; readonly found: Found | undefined } | undefined;

function optionsAt(languageId: string, text: string, offset: number): Found | undefined {
  if (last?.offset !== offset || last.languageId !== languageId || last.text !== text) last = { languageId, text, offset, found: readOptions(languageId, text, offset) };
  return last.found;
}

function readOptions(languageId: string, text: string, offset: number): Found | undefined {
  switch (languageId) {
    case 'hdbcds':
    case 'hdbdd': {
      const place = placeAt(text, offset, cdsTokenize);
      return place && { place, ...cdsKeywordOptions(languageId, place.before, text) };
    }
    case 'xsodata': {
      const place = placeAt(text, offset, xsodataTokenize, /[\w.-]/);
      return place && { place, ...odataKeywordOptions(place.before) };
    }
    case 'hdbrole': {
      // a JSON role has its own completion; in an empty file, the first word can be `role`
      if (/^\s*\{\s*(?:["}]|$)/.test(text)) return undefined;
      const place = placeAt(text, offset, roleTokenize);
      return place && { place, ...roleKeywordOptions(place.before, text) };
    }
    default:
      return undefined;
  }
}

const SORT: Readonly<Record<string, string>> = { type: '2', keyword: '3', property: '3', constant: '3' };

/**
 * The keywords that can stand at `offset`, each with the text of its card. Where a name of the file can stand as well, its
 * names follow as `text`: without them, the keywords would hide the words that VS Code offers by itself. Between them stand
 * the blocks that start with one of the keywords (§9.5), unless `blocks` is `false`. A keyword that none of `platforms`
 * has is left out.
 */
export function getKeywordCompletions(
  languageId: string,
  text: string,
  offset: number,
  blocks = true,
  platforms?: TargetPlatforms
): readonly SqlCompletionCandidate[] {
  const found = optionsAt(languageId, text, offset);
  if (!found) return [];
  const { prefix, start, end } = found.place;
  const typed = prefix.toLowerCase();
  const matches = (name: string): boolean => name.toLowerCase().startsWith(typed);
  const range = { replaceStart: start, replaceEnd: end };
  const out = new Map<string, SqlCompletionCandidate>();
  for (const option of found.options) {
    const label = option.text;
    // the list of annotations opens with `@`
    if (out.has(label) || !matches(label) || (!typed && label.startsWith('@'))) continue;
    const card = cardOf(languageId, option);
    if (!card || (card.only === 'xsa' && !availableOn(['XSA'], platforms))) continue;
    out.set(label, {
      label,
      insertText: label,
      kind: option.kind,
      detail: option.phrase === label ? option.kind : option.phrase,
      documentation: cardMarkdown(card),
      sortPrefix: label.startsWith('hana.') ? '4' : SORT[option.kind],
      ...range,
    });
  }
  const items = [...out.values()];
  if (blocks) items.push(...artifactBlockCompletions(languageId, found.options, typed, text.slice(end)).map((item) => ({ ...item, ...range })));
  if (!found.names || out.size === 0 || typed.includes('.')) return items;
  return [...items, ...namesOf(languageId, text, start).filter((name) => matches(name) && !out.has(name)).map((name) => nameItem(name, range))];
}

const nameItem = (name: string, range: { readonly replaceStart: number; readonly replaceEnd: number }): SqlCompletionCandidate => ({
  label: name,
  insertText: name,
  kind: 'text',
  detail: '',
  documentation: '',
  sortPrefix: '5',
  ...range,
});

/** The names of a CDS file, without its keywords and the word at `at`. */
function namesOf(languageId: string, text: string, at: number): readonly string[] {
  const keywords = new Set(artifactKeywords(languageId, text).flatMap((m) => m.words.map(([start]) => start)));
  return [...new Set(cdsTokenize(text).flatMap((t) => (t.type === 'word' && t.start !== at && !keywords.has(t.start) ? [t.text] : [])))];
}

/** `true` where a CDS file can name a type of its own or of an import. */
export function isCdsTypePlace(languageId: string, text: string, offset: number): boolean {
  return optionsAt(languageId, text, offset)?.types === true;
}
