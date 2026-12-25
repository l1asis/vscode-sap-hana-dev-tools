/**
 * The error codes that a SQLScript routine expects `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §27.3, §28.3. Pure TypeScript, no `vscode` import.
 */
import { tokensWithin } from '../formatter/token-search';
import type { Token } from '../formatter/tokenizer';
import type { SqlScriptSpan } from './sqlscript-symbols';

/** `true` when `routine` names the error code in a condition or handler: it expects the error. `code`: without comments. */
export function namesErrorCode(code: readonly Token[], routine: SqlScriptSpan, errorCode: string): boolean {
  return tokensWithin(code, routine.start, routine.end).some((t, k, all) => t.text === errorCode && all[k - 1]?.text.toUpperCase() === 'SQL_ERROR_CODE');
}
