/**
 * Picks the forms of a keyword that fit the place of the word: `ON` of a join, of an index or of a privilege.
 * The forms and their patterns come from `sql-keywords.json`. A pattern that needs a guess does not match.
 *
 * Spec: `docs/specs/diagnostics/sql-intellisense.md` §2.11. Pure, no `vscode` import.
 */
import { closeOf } from '../analyzer/schema-tokens';
import { caseExpressionEnd, endsBlockModifier, startsHandlerAction } from '../analyzer/sql-statements';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import { sqlCodeTokens } from '../analyzer/sqlscript-symbols';
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import type { SqlKeywordEntry, SqlKeywordForm } from './sql-catalog';

type Tokens = readonly Token[];

const upper = (t: Token | undefined): string => (t?.type === 'word' || t?.type === 'sysvar' ? t.text.toUpperCase() : (t?.text ?? ''));
const isNamePart = (t: Token | undefined): boolean => t?.type === 'word' || t?.type === 'qident';

/** Words after which a statement starts; a run of items does not go past them. */
const OPENS_STATEMENT = /^(?:BEGIN|DO|LOOP|THEN|ELSE)$/;
const opensStatement = (t: Token | undefined): boolean => t?.type === 'word' && OPENS_STATEMENT.test(upper(t));

/** `true` when `tokens[i]` ends the marker line of a `.hdbmigrationtable` section: `== version = 2`, `==migration=2`. */
const endsMigrationMarker = (tokens: Tokens, i: number): boolean =>
  tokens[i].type === 'number' && tokens[i - 1]?.text === '=' && /^(?:VERSION|MIGRATION)$/.test(upper(tokens[i - 2])) && tokens[i - 3]?.text === '=' && tokens[i - 4]?.text === '=';

/** `true` when a statement starts at `tokens[k]`. */
function startsStatement(tokens: Tokens, k: number): boolean {
  const previous = tokens[k - 1];
  return !previous || endsMigrationMarker(tokens, k - 1) || previous.text === ';' || opensStatement(previous) || endsBlockModifier(tokens, k - 1) || startsHandlerAction(tokens, k);
}

/** The first token of the name that ends at `i`, qualified or not (`"s"."t"`, `ns::t`). */
function nameStart(tokens: Tokens, i: number): number {
  let k = i;
  for (;;) {
    if (tokens[k].type === 'sysvar' && isNamePart(tokens[k - 1]) && tokens[k - 1].end === tokens[k].start) k--;
    else if (tokens[k - 1]?.text === '.' && (isNamePart(tokens[k - 2]) || tokens[k - 2]?.type === 'sysvar')) k -= 2;
    else return k;
  }
}

/** The last token of the name that starts at `i`. */
export function nameEnd(tokens: Tokens, i: number): number {
  let k = i;
  for (;;) {
    if (tokens[k + 1]?.type === 'sysvar' && isNamePart(tokens[k]) && tokens[k + 1].start === tokens[k].end) k++;
    else if (tokens[k + 1]?.text === '.' && isNamePart(tokens[k + 2])) k += 2;
    else return k;
  }
}

/** The index of the `(` that the `)` at `close` closes, or -1. */
function openOf(tokens: Tokens, close: number): number {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    if (tokens[i].text === ')') depth++;
    else if (tokens[i].text === '(' && --depth === 0) return i;
  }
  return -1;
}

/** The index of the `CASE` whose expression the `END` at `end` closes, or -1 when it closes a block. */
function caseStart(tokens: Tokens, end: number): number {
  for (let i = end - 1; i >= 0 && tokens[i].text !== ';'; i--) {
    if (tokens[i].type === 'word' && upper(tokens[i]) === 'CASE' && caseExpressionEnd(tokens, i) === end) return i;
  }
  return -1;
}

/**
 * The far end of the item at `i` in the direction `step`: a name with its qualifiers, a group in parentheses, a `CASE`
 * expression or one token. -1 when the enclosing group or the statement ends there.
 */
function itemEnd(tokens: Tokens, i: number, step: 1 | -1): number {
  const t = tokens[i];
  if (!t || t.text === ';' || opensStatement(t)) return -1;
  if (t.text === '(' || t.text === ')') {
    if ((t.text === '(') !== (step === 1)) return -1;
    const other = step === 1 ? closeOf(tokens, i) : openOf(tokens, i);
    return other < tokens.length ? other : -1;
  }
  if (t.type === 'word') {
    if (step === -1 && upper(t) === 'END') return caseStart(tokens, i);
    if (step === 1 && upper(t) === 'CASE') return caseExpressionEnd(tokens, i);
  }
  if (!isNamePart(t) && t.type !== 'sysvar') return i;
  return step === 1 ? nameEnd(tokens, i) : nameStart(tokens, i);
}

/** `true` when `tokens[i]` is a word of its own, no part of a qualified name (`t.INDEX`). */
const standsAlone = (tokens: Tokens, i: number): boolean => tokens[i].type !== 'word' || (tokens[i - 1]?.text !== '.' && tokens[i + 1]?.text !== '.');

/** Matches the elements `elements[e...]` from the token `i` on, away from the word. */
function matches(elements: readonly string[], e: number, tokens: Tokens, i: number, step: 1 | -1, word: string): boolean {
  if (e === elements.length) return true;
  const element = elements[e];
  const go = (last: number): boolean => matches(elements, e + 1, tokens, last + step, step, word);
  if (element === '^') return startsStatement(tokens, i + 1) && matches(elements, e + 1, tokens, i, step, word);
  if (element === '...' || element === '..') {
    for (let k = i; ; ) {
      if (matches(elements, e + 1, tokens, k, step, word)) return true;
      if (element === '..' && upper(tokens[k]) === word) return false;
      const last = itemEnd(tokens, k, step);
      if (last < 0) return false;
      k = last + step;
    }
  }
  const t = tokens[i];
  if (!t) return false;
  switch (element) {
    case '*':
    case '()':
    case '<name>': {
      if (element === '()' && t.text !== (step === 1 ? '(' : ')')) return false;
      const last = itemEnd(tokens, i, step);
      if (last < 0) return false;
      if (element === '<name>' && !(isNamePart(t) || (t.type === 'sysvar' && last !== i))) return false;
      if (element === '<name>' && last === i && t.type === 'word' && RESERVED.has(upper(t))) return false;
      return go(last);
    }
    case '<string>':
    case '<number>':
      return t.type === element.slice(1, -1) && go(i);
    case '<operator>':
      return t.type === 'op' && go(i);
    default:
      return element.split('/').includes(upper(t)) && standsAlone(tokens, i) && go(i);
  }
}

/** `true` when `tokens[k]` follows the dot of a qualifier (`t.k`, `:lt.INSERT(...)`), not the two dots of a range. */
const isMember = (tokens: Tokens, k: number): boolean => tokens[k - 1]?.text === '.' && tokens[k - 2]?.text !== '.';

/** `true` when the pattern (without its `!`) fits the word `tokens[k]`. */
function patternFits(pattern: string, tokens: Tokens, k: number): boolean {
  const word = upper(tokens[k]);
  const elements = pattern.split(' ');
  const at = elements.lastIndexOf(word);
  if (at < 0 || (isMember(tokens, k) && elements[at - 1] !== '.')) return false;
  return matches(elements.slice(0, at).reverse(), 0, tokens, k - 1, -1, word) && matches(elements.slice(at + 1), 0, tokens, k + 1, 1, word);
}

/** How much a pattern says about its place: its words and signs count for it, the open elements against it. */
function patternWeight(pattern: string): number {
  let weight = 0;
  for (const element of pattern.split(' ')) {
    if (element === '...' || element === '..') weight -= 2;
    else if (element === '*' || element === '<name>') weight -= 1;
    else if (element === '^' || element === '()' || element.startsWith('<') && element.endsWith('>')) weight += 1;
    else weight += 2;
  }
  return weight;
}

/**
 * The weight of the best pattern of `form` that fits, 0 when it has only exclusions (`!`); -1 when none fits or an
 * exclusion does.
 */
function formWeight(form: SqlKeywordForm, tokens: Tokens, k: number): number {
  const required = form.when.filter((p) => !p.startsWith('!'));
  const fitting = required.filter((p) => patternFits(p, tokens, k));
  if (fitting.length === 0 && (required.length > 0 || isMember(tokens, k))) return -1;
  if (form.when.some((p) => p.startsWith('!') && patternFits(p.slice(1), tokens, k))) return -1;
  return Math.max(0, ...fitting.map(patternWeight));
}

/** The forms that fit the word `tokens[k]` best. */
function fittingForms(forms: readonly SqlKeywordForm[], tokens: Tokens, k: number): readonly SqlKeywordForm[] {
  const weights = forms.map((f) => formWeight(f, tokens, k));
  const best = Math.max(-1, ...weights);
  return best < 0 ? [] : forms.filter((_, i) => weights[i] === best);
}

const byText = new WeakMap<readonly Token[], Tokens>();

/** The code tokens of `text` with those in R and GraphScript bodies. */
function allCodeTokens(text: string): Tokens {
  const { tokens } = sqlScriptSymbolsOf(text);
  let code = byText.get(tokens);
  if (!code) byText.set(tokens, (code = tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment')));
  return code;
}

/**
 * The forms of `entry` that fit the word at `offset` best, none when the catalog does not know the use there; `null` for a
 * word with the same use everywhere. The one form of a word with `syntax` has the description of the word.
 */
export function keywordFormsAt(entry: SqlKeywordEntry, text: string, offset: number): readonly SqlKeywordForm[] | null {
  const forms = keywordForms(entry);
  if (forms.length === 0) return null;
  const at = (t: Token): boolean => t.start <= offset && offset < t.end;
  let tokens = sqlCodeTokens(sqlScriptSymbolsOf(text));
  let k = tokens.findIndex(at);
  const sql = forms.filter((f) => !f.region);
  if (k >= 0) return fittingForms(sql, tokens, k);
  tokens = allCodeTokens(text);
  k = tokens.findIndex(at);
  if (k < 0) return [];
  // a GraphScript body: its own uses come first (`IF (...) { ... }`)
  const graph = fittingForms(forms.filter((f) => f.region), tokens, k);
  return graph.length > 0 ? graph : fittingForms(sql, tokens, k);
}

/** The uses of `entry` for a list of them: without those of GraphScript bodies, unless it has no others. */
export function listedForms(entry: SqlKeywordEntry): readonly SqlKeywordForm[] {
  const forms = keywordForms(entry);
  const sql = forms.filter((f) => !f.region);
  return sql.length > 0 ? sql : forms;
}

/** The uses of `entry` that belong to a place: its `forms`, or its `syntax` with `when`. */
export function keywordForms(entry: SqlKeywordEntry): readonly SqlKeywordForm[] {
  if (entry.forms) return entry.forms;
  return entry.syntax && entry.when ? [{ syntax: entry.syntax[0], description: entry.description ?? '', when: entry.when }] : [];
}
