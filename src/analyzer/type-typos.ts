/**
 * Misspelled built-in data types in a type position (`docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-021` item 8)
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: column definitions, routine and view parameters, `RETURNS`, variable declarations,
 * inline `TABLE (...)` types and `CAST ... AS`. Also the types that SAP HANA does not have, where only a built-in type
 * can stand (`HANA-SYN-046`). Shared by the header parser (`sql-header.ts`) and the clause parser (`sql-clauses.ts`).
 */
import { KEYWORDS, RESERVED, TYPES } from '../formatter/keywords';
import { type Token } from '../formatter/tokenizer';
import { COLUMN_ATTRIBUTE_STARTERS, UNCERTAIN_TYPES, UNLISTED_TYPES } from './keyword-sets';
import { OTHER_DATABASE_TYPES } from './type-catalog';
import { matchKeywordTypo, suggestSlotKeyword } from './typo';

const TYPE_NAMES: readonly string[] = [...TYPES];
/** Column store and DDIC types, which follow the data type of a column (`INTEGER CS_INT`). */
const STORE_TYPE = /^(?:CS|DDIC)_/;

/**
 * The built-in type that the word at `k` (the first token of a type) misspells, or `null`. Built-in types, keywords
 * (`TABLE`, `ROW`, `LIKE`, `AUTO`), column store types (`CS_*`, `DDIC_*`), quoted and qualified names are no typos.
 * Any other word may name a user-defined type: one of 5+ letters is a typo when it is close to a built-in type
 * (`INTEGR`); a shorter one only before `(`, which a user-defined type name cannot take (`CHR(10)`).
 */
export function builtinTypeTypo(tokens: readonly Token[], k: number): string | null {
  const t = tokens[k];
  if (!t || t.type !== 'word') return null;
  const w = t.text.toUpperCase();
  if (TYPES.has(w) || KEYWORDS.has(w) || STORE_TYPE.test(w)) return null;
  const next = tokens[k + 1];
  if (tokens[k - 1]?.text === '.' || next?.text === '.' || (next?.type === 'sysvar' && !next.wsBefore)) return null;
  if (next?.text === '(') return suggestSlotKeyword(t.text, TYPE_NAMES);
  return w.length >= 5 ? matchKeywordTypo(t.text, TYPE_NAMES) : null;
}

/**
 * The word at `k`, in a position where only a built-in type can stand, is a type that SAP HANA does not have
 * (`HANA-SYN-046`): one unquoted word that is no known type, no keyword and no typo of a built-in type. What follows
 * must show that the word is complete and the whole type: `,`, `)`, `(`, `ARRAY`, a column store type or
 * another column attribute.
 */
export function isUnknownType(tokens: readonly Token[], k: number): boolean {
  const t = tokens[k];
  const next = tokens[k + 1];
  if (!t || t.type !== 'word' || !next || tokens[k - 1]?.text === '.') return false;
  const w = t.text.toUpperCase();
  if (TYPES.has(w) || UNLISTED_TYPES.has(w) || UNCERTAIN_TYPES.has(w) || KEYWORDS.has(w) || RESERVED.has(w) || STORE_TYPE.test(w)) return false;
  const n = next.text.toUpperCase();
  const complete =
    next.type === 'word' ? n === 'ARRAY' || STORE_TYPE.test(n) || (COLUMN_ATTRIBUTE_STARTERS.has(n) && !TYPES.has(n)) : n === ',' || n === ')' || n === '(';
  return complete && builtinTypeTypo(tokens, k) === null;
}

/** The message of `HANA-SYN-046` for the word at `k`; `context` names the production (`column definition`). */
export function unknownTypeMessage(tokens: readonly Token[], k: number, context?: string): string {
  return `Unknown data type '${tokens[k].text}'${context ? ` in ${context}` : ''}: SAP HANA has no type of this name (SQL error 264).`;
}

/** The one SAP HANA type with the same values as the unknown type at `k`, when it is written without arguments. */
export function unknownTypeCounterpart(tokens: readonly Token[], k: number): string | undefined {
  return tokens[k + 1]?.text === '(' ? undefined : OTHER_DATABASE_TYPES.get(tokens[k].text.toUpperCase());
}

export interface TypeTypo {
  /** The misspelled word. */
  readonly tokIdx: number;
  /** The built-in type it misspells. */
  readonly fix: string;
}

/**
 * The misspelled built-in types of the inline table type whose `(` is at `open` (`TABLE (<name> <type>, ...)` of a
 * parameter, `RETURNS TABLE` or `DECLARE`): the word after each column name.
 */
export function tableTypeTypos(tokens: readonly Token[], open: number): TypeTypo[] {
  return tableTypeColumns(tokens, open).flatMap((tokIdx) => {
    const fix = builtinTypeTypo(tokens, tokIdx);
    return fix ? [{ tokIdx, fix }] : [];
  });
}

/** The unknown types ({@link isUnknownType}) of the inline table type whose `(` is at `open`. */
export function tableTypeUnknowns(tokens: readonly Token[], open: number): number[] {
  return tableTypeColumns(tokens, open).filter((k) => isUnknownType(tokens, k));
}

/** The first token of each column's type in the `<name> <type>` list whose `(` is at `open`. */
function tableTypeColumns(tokens: readonly Token[], open: number): number[] {
  const out: number[] = [];
  if (tokens[open]?.text !== '(') return out;
  let depth = 0;
  let elementStart = true;
  for (let k = open; k < tokens.length; k++) {
    const s = tokens[k].text;
    if (s === ';') break;
    if (s === '(') {
      depth++;
      continue;
    }
    if (s === ')') {
      if (--depth === 0) break;
      continue;
    }
    if (depth !== 1) continue;
    if (s === ',') {
      elementStart = true;
      continue;
    }
    if (!elementStart) continue;
    elementStart = false;
    const name = tokens[k];
    if (name.type !== 'word' && name.type !== 'qident') continue;
    out.push(k + 1);
  }
  return out;
}
