/**
 * Picks the forms of a keyword that fit the place of the word: `ON` of a join, of an index or of a privilege.
 * The forms and their patterns come from `sql-keywords.json`. A pattern that needs a guess does not match, and a word
 * without a matching form keeps all of them.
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

/** `true` when a statement starts at `tokens[k]`. */
function startsStatement(tokens: Tokens, k: number): boolean {
  const previous = tokens[k - 1];
  return !previous || previous.text === ';' || opensStatement(previous) || endsBlockModifier(tokens, k - 1) || startsHandlerAction(tokens, k);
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

/** `true` when the pattern (without its `!`) fits the word `tokens[k]`. */
function patternFits(pattern: string, tokens: Tokens, k: number): boolean {
  const word = upper(tokens[k]);
  const elements = pattern.split(' ');
  const at = elements.indexOf(word);
  if (at < 0) return false;
  return matches(elements.slice(0, at).reverse(), 0, tokens, k - 1, -1, word) && matches(elements.slice(at + 1), 0, tokens, k + 1, 1, word);
}

/** `true` when a pattern of `when` fits, or it has only exclusions, and no exclusion (`!`) fits. */
function formFits(form: SqlKeywordForm, tokens: Tokens, k: number): boolean {
  const required = form.when.filter((p) => !p.startsWith('!'));
  const excluded = form.when.filter((p) => p.startsWith('!'));
  return (
    (required.length === 0 || required.some((p) => patternFits(p, tokens, k))) && !excluded.some((p) => patternFits(p.slice(1), tokens, k))
  );
}

/** The forms of `entry` that fit the word at `offset`; all of them when none fits or the word is not in SQL code. */
export function keywordFormsAt(entry: SqlKeywordEntry, text: string, offset: number): readonly SqlKeywordForm[] {
  const forms = entry.forms ?? [];
  if (forms.length === 0) return forms;
  const tokens = sqlCodeTokens(sqlScriptSymbolsOf(text));
  const k = tokens.findIndex((t) => t.start <= offset && offset < t.end);
  if (k < 0) return forms;
  const fitting = forms.filter((f) => formFits(f, tokens, k));
  return fitting.length > 0 ? fitting : forms;
}
