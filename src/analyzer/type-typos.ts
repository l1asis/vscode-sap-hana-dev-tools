/**
 * Misspelled built-in data types in a type position (`docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-021` item 8)
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: column definitions, routine and view parameters, `RETURNS`, variable declarations,
 * inline `TABLE (...)` types and `CAST ... AS`. Shared by the header parser (`sql-header.ts`) and the clause parser
 * (`sql-clauses.ts`).
 */
import { KEYWORDS, TYPES } from '../formatter/keywords';
import { type Token } from '../formatter/tokenizer';
import { matchKeywordTypo, suggestSlotKeyword } from './typo';

const TYPE_NAMES: readonly string[] = [...TYPES];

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
  if (TYPES.has(w) || KEYWORDS.has(w) || /^(?:CS|DDIC)_/.test(w)) return null;
  const next = tokens[k + 1];
  if (tokens[k - 1]?.text === '.' || next?.text === '.' || (next?.type === 'sysvar' && !next.wsBefore)) return null;
  if (next?.text === '(') return suggestSlotKeyword(t.text, TYPE_NAMES);
  return w.length >= 5 ? matchKeywordTypo(t.text, TYPE_NAMES) : null;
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
  const out: TypeTypo[] = [];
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
    const fix = builtinTypeTypo(tokens, k + 1);
    if (fix) out.push({ tokIdx: k + 1, fix });
  }
  return out;
}
