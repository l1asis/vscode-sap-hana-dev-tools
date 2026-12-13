/**
 * Tells where a name in a SQL expression is certain to be that of a column `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: the tokens
 * right before and after it, and the parenthesis around it. `HANA-LINT-415` (docs/specs/diagnostics/type-rules.md §16)
 * and the names of the semantic tokens (docs/specs/grammars/sql-sqlscript.md §3.4.6) read it. Pure TypeScript, no
 * `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import { paramsAt, SYS_FUNCTIONS } from './function-signatures';
import {
  COLUMN_SLOT_PREV,
  COMPARISON_WORDS,
  DATETIME_FIELDS,
  EXPR_CLAUSE_TERMINATORS,
  EXPR_INFIX_DIRECT,
  NON_ALIAS,
  PAREN_EXPRESSION_PREV,
  RESERVED_AFTER_DOT,
  SPECIAL_CALL_NAMES,
  WINDOW_OR_ORDER_MODS,
  WORD_OPERATORS,
} from './keyword-sets';
import { isAlias } from './query-shape';
import { isName, up } from './schema-tokens';

/** What a parenthesis in an expression holds. */
export interface Paren {
  /** The arguments of a call of a built-in function, by its upper-case name. */
  readonly call?: string;
  /** The index of the argument at the current token. */
  argument: number;
  /** `OVER ( ... )`: a name right after the `(` is that of a window. */
  readonly window?: true;
  /** Keywords may stand where an argument does, so a name without double quotes may be one. */
  readonly keywords?: true;
  /** The arguments of a function that is not built in: a name alone may be a table. */
  readonly tables?: true;
}

/** Words that a column operand can be followed by, besides operators, `,` and `)`. */
const followsOperand = (w: string): boolean =>
  w === 'AS' || w === 'ROWS' || w === 'RANGE' || COMPARISON_WORDS.has(w) || EXPR_INFIX_DIRECT.has(w) || EXPR_CLAUSE_TERMINATORS.has(w) || WINDOW_OR_ORDER_MODS.has(w);

/** `true` when the argument at `index` of a built-in function may be a keyword, such as the mode of `ROUND`. */
function takesKeyword(name: string, index: number): boolean {
  const entries = SYS_FUNCTIONS.get(name)!;
  const first = paramsAt(entries, 0) ?? [];
  // `COALESCE(<expression_list>)`: one parameter for every argument
  const params = paramsAt(entries, index) ?? (first.some((p) => p.name.endsWith('_list')) ? first : undefined);
  if (!params || params.length === 0) return true;
  if (index === 0) return false;
  if (params.some((p) => /(?:mode|argument)$/i.test(p.name))) return true;
  // `any` next to a typed first argument: the catalog leaves open what the argument may be
  const anyValue = (at: typeof params): boolean => at.some((p) => !p.accepts || p.accepts.includes('any'));
  return anyValue(params) && !anyValue(first);
}

/** The parenthesis at `k` of an expression that starts at `a`. `isKeyword`: a word that is no name when it is not quoted. */
export function openParen(code: readonly Token[], k: number, a: number, isKeyword: (w: string) => boolean): Paren {
  const prev = k > a ? code[k - 1] : undefined;
  const w = up(prev);
  if (w === 'OVER') return { argument: 0, window: true };
  // `"f"(...)`, `s.f(...)`; `(...)`, `x + (...)`
  if (!w || code[k - 2]?.text === '.') return { argument: 0, ...(isName(prev) ? { tables: true as const } : {}) };
  // the name of a macro of the view, not a column
  if (w === 'EXPRESSION_MACRO') return { argument: 0, keywords: true };
  if (w === 'CONTAINS') return { argument: 0, call: w };
  if (SYS_FUNCTIONS.has(w)) return { argument: 0, call: w };
  if (PAREN_EXPRESSION_PREV.has(w) || WORD_OPERATORS.has(w)) return { argument: 0 };
  return { argument: 0, ...(isKeyword(w) || SPECIAL_CALL_NAMES.has(w) || NON_ALIAS.has(w) ? { keywords: true as const } : { tables: true as const }) };
}

/**
 * `true` when the name `[k, last]` in the expression `[a, b)` is certain to be that of a column. `paren`: the innermost
 * parenthesis around it. `item`: it stands at the top level of a select list, where an alias may follow.
 */
export function isColumnName(
  code: readonly Token[],
  [k, last]: readonly [number, number],
  [a, b]: readonly [number, number],
  paren: Paren | undefined,
  item: boolean,
  isKeyword: (w: string) => boolean
): boolean {
  const prev = k > a ? code[k - 1] : undefined;
  if (prev && prev.type !== 'op' && prev.text !== ',' && prev.text !== '(') {
    const w = up(prev);
    if (w !== 'IN' && w !== 'WITH' && !COLUMN_SLOT_PREV.has(w)) return false;
  }
  const next = last + 1 < b ? code[last + 1] : undefined;
  if (next && next.type !== 'op' && next.text !== ',' && next.text !== ')') {
    const alias = item && isAlias(next) && (last + 2 >= b || code[last + 2].text === ',');
    if (!alias && !followsOperand(up(next))) return false;
  }
  // `<parameter> => <value>`
  if (next?.text === '=>' || (next?.text === '=' && code[last + 2]?.text === '>')) return false;
  if (last > k) return !RESERVED_AFTER_DOT.has(up(code[last]));
  if (paren?.tables && /^[(,]$/.test(prev?.text ?? '') && /^[),]$/.test(next?.text ?? '')) return false;
  const w = up(code[k]);
  if (!w) return true;
  if (isKeyword(w) || w.includes(':')) return false;
  if (!paren) return true;
  if (paren.keywords || (paren.window && prev?.text === '(') || DATETIME_FIELDS.has(w)) return false;
  if (paren.call === 'CONTAINS') return paren.argument === 0;
  return paren.call === undefined || !takesKeyword(paren.call, paren.argument);
}
