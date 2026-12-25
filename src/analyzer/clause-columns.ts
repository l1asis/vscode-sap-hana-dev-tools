/**
 * Tells a column from a clause word of the same name `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`. `OFFSET`, `WINDOW`, `ONE` and a few
 * more words start or end a clause but are not reserved, so `SELECT a, offset FROM t ORDER BY a, offset` is valid.
 *
 * Spec: docs/specs/diagnostics/syntax-rules.md `HANA-SYN-024`, *Columns named like clause words*. Pure TypeScript, no
 * `vscode` import.
 */
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import {
  CLAUSE_OR_COLUMN_WORDS,
  CLOUD_RESERVED,
  COLUMN_SLOT_PREV,
  COMPARISON_WORDS,
  EXPR_CLAUSE_TERMINATORS,
  EXPR_INFIX_DIRECT,
  NON_ALIAS,
  WINDOW_OR_ORDER_MODS,
} from './keyword-sets';
import { isName, up } from './schema-tokens';
import { isJoinCardinalityAt } from './sql-clauses';

/** Words that a column operand can be followed by, besides operators, `,` and `)`. */
export const followsOperand = (w: string): boolean =>
  w === 'AS' || w === 'ROWS' || w === 'RANGE' || COMPARISON_WORDS.has(w) || EXPR_INFIX_DIRECT.has(w) || EXPR_CLAUSE_TERMINATORS.has(w) || WINDOW_OR_ORDER_MODS.has(w);

/**
 * `true` when the word at `k` names a column or an alias although it may start a clause: it is a part of a qualified name,
 * or an operand or an alias may stand there, and the token after it can only follow one. The clause takes a value or a name instead (`OFFSET 5`, `WINDOW w AS`,
 * `NULLS LAST`).
 */
export function isClauseWordColumn(code: readonly Token[], k: number): boolean {
  if (!CLAUSE_OR_COLUMN_WORDS.has(up(code[k]))) return false;
  const prev = code[k - 1];
  if (!prev) return false;
  // `t.offset`; but `t. OFFSET 5` while a column is typed
  if (prev.text === '.') return prev.end === code[k].start;
  const before = up(prev);
  if (prev.type !== 'op' && prev.text !== ',' && prev.text !== '(' && before !== 'AS' && !COLUMN_SLOT_PREV.has(before)) return false;
  const next = code[k + 1];
  if (!next || next.type === 'op' || /^[;,).\]]$/.test(next.text)) return true;
  const after = up(next);
  if (after === 'FIRST' || after === 'LAST') return false;
  if (followsOperand(after)) return true;
  // `ON a.x = offset MANY TO ONE JOIN c`; `EXACT ONE TO` is one cardinality
  if (isJoinCardinalityAt(code, k + 1) && !isJoinCardinalityAt(code, k)) return true;
  // `SELECT offset o, ...`, `SELECT offset "o" FROM t`
  const alias = isName(next) && !(after && (RESERVED.has(after) || NON_ALIAS.has(after)));
  return alias && (code[k + 2]?.text === ',' || up(code[k + 2]) === 'FROM');
}

/**
 * `code` with each column that is named like a clause word as the delimited identifier it stands for (`offset` as
 * `"OFFSET"`), at the same offsets, so that no check takes it for a clause. `cloudOnly`: SAP HANA Cloud is the only target
 * platform, where `WINDOW` is reserved.
 */
export function withClauseWordColumns(code: readonly Token[], cloudOnly: boolean): Token[] {
  return code.map((t, k) => (isClauseWordColumn(code, k) && !(cloudOnly && CLOUD_RESERVED.has(up(t))) ? { ...t, type: 'qident', text: `"${up(t)}"` } : t));
}
