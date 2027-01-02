/**
 * The operands of an operator and the values of a `CASE`, read from the operator back and forth. `=` also assigns, so a comparison
 * counts only where its operand starts a condition (`startsCondition`), which needs no statement boundaries and stands a
 * missing `;`.
 *
 * Used by `HANA-LINT-011` (`docs/specs/diagnostics/performance-rules.md` §4), `HANA-LINT-429` and
 * `HANA-LINT-430` (`docs/specs/diagnostics/type-rules.md` §30, §31). Pure TypeScript, no `vscode` import.
 */
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { COMPARISON_WORDS, PAREN_EXPRESSION_PREV, PREDICATE_SLOT_PREV, RESERVED_OPERANDS, TYPED_LITERAL_WORDS } from './keyword-sets';
import { closeOf, isName, up } from './schema-tokens';

/** The tokens `[start, end)`. */
export type TokenRange = readonly [number, number];

const ARITHMETIC = /^(?:[-+*/]|\|\|)$/;

/** The index of the bracket that opens the one at `close`; `-1` without one. */
function openOf(code: readonly Token[], close: number): number {
  const [opening, closing] = code[close].text === ']' ? ['[', ']'] : ['(', ')'];
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    if (code[i].text === closing) depth++;
    else if (code[i].text === opening && --depth === 0) return i;
  }
  return -1;
}

/** The index after the bracket that closes the one at `open`; `-1` without one. */
function afterClose(code: readonly Token[], open: number): number {
  const [opening, closing] = code[open].text === '[' ? ['[', ']'] : ['(', ')'];
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i].text === opening) depth++;
    else if (code[i].text === closing && --depth === 0) return i + 1;
  }
  return -1;
}

/** A `CASE` that starts an expression: not `END CASE`, not `t.case`. */
export const isCase = (code: readonly Token[], k: number): boolean => up(code[k]) === 'CASE' && up(code[k - 1]) !== 'END' && code[k - 1]?.text !== '.';

/** The index of the `END` of the `CASE` at `k`; `-1` when the statement ends before it. */
export function caseEnd(code: readonly Token[], k: number): number {
  let depth = 0;
  for (let i = k; i < code.length && code[i].text !== ';'; i++) {
    if (isCase(code, i)) depth++;
    else if (up(code[i]) === 'END' && code[i - 1].text !== '.' && --depth === 0) return i;
  }
  return -1;
}

/** The index of the `CASE` that the `END` at `end` closes; `-1` without one. */
function caseStart(code: readonly Token[], end: number): number {
  let depth = 0;
  for (let i = end; i >= 0 && code[i].text !== ';'; i--) {
    if (up(code[i]) === 'END' && code[i - 1]?.text !== '.') depth++;
    else if (isCase(code, i) && --depth === 0) return i;
  }
  return -1;
}

/** `true` when a word before a `(` calls a function, so that the `(` does not start an expression. */
const isCallee = (code: readonly Token[], k: number): boolean =>
  isName(code[k]) && (code[k].type === 'qident' || code[k - 1]?.text === '.' || !(PAREN_EXPRESSION_PREV.has(up(code[k])) || COMPARISON_WORDS.has(up(code[k]))));

/** `true` when the word at `k` is a value or a name, not a part of the syntax. */
const isValueWord = (code: readonly Token[], k: number): boolean => code[k].type === 'qident' || !RESERVED.has(up(code[k])) || RESERVED_OPERANDS.has(up(code[k]));

/** The start of the name, literal, call, `CASE` or parenthesis that ends before `end`; `-1` when none does. */
export function primaryStart(code: readonly Token[], end: number): number {
  let k = end - 1;
  const t = code[k];
  if (!t) return -1;
  if (t.text === ')' || t.text === ']') {
    const open = openOf(code, k);
    if (open < 0) return -1;
    if (t.text === ']') return primaryStart(code, open);
    if (!isCallee(code, open - 1)) return open;
    k = open - 1;
  } else if (up(t) === 'END' && code[k - 1]?.text !== '.') return caseStart(code, k);
  else if (t.type === 'sysvar') {
    // `c::ROWCOUNT` of the cursor `c`
    return isName(code[k - 1]) && code[k - 1].end === t.start ? k - 1 : k;
  } else if (t.type === 'string') return TYPED_LITERAL_WORDS.has(up(code[k - 1])) ? k - 1 : k;
  else if (t.type === 'number' || t.type === 'param') return k;
  else if (t.type !== 'var' && !(isName(t) && (code[k - 1]?.text === '.' || isValueWord(code, k)))) return -1;
  if (code[k - 1]?.text === '.') return primaryStart(code, k - 1);
  // `:"lv"`
  return code[k - 1]?.text === ':' && code[k].type === 'qident' ? k - 1 : k;
}

/** `true` when an operand ends before `k`, so that a sign at `k` is no sign of a number. */
const endsOperand = (code: readonly Token[], k: number): boolean => primaryStart(code, k) >= 0;

/** The start of the operand that ends before `end`; `-1` when none does. */
export function operandStart(code: readonly Token[], end: number): number {
  for (let k = end; ; k--) {
    k = primaryStart(code, k);
    if (k < 0) return -1;
    while (/^[-+]$/.test(code[k - 1]?.text ?? '') && !endsOperand(code, k - 1)) k--;
    if (!ARITHMETIC.test(code[k - 1]?.text ?? '')) return k;
  }
}

/** The end of the name, literal, call, `CASE` or parenthesis that starts at `k`; `-1` when none does. */
export function primaryEnd(code: readonly Token[], k: number): number {
  const t = code[k];
  if (!t) return -1;
  if (t.text === '(') return afterClose(code, k);
  if (isCase(code, k)) {
    const end = caseEnd(code, k);
    return end < 0 ? -1 : end + 1;
  }
  let end = k + 1;
  if (t.text === ':' && code[end]?.type === 'qident') end++;
  else if (TYPED_LITERAL_WORDS.has(up(t)) && code[end]?.type === 'string') return end + 1;
  else if (t.type === 'word' || t.type === 'qident') {
    if (code[end]?.text === '(' ? !isCallee(code, k) : !isValueWord(code, k)) return -1;
  } else if (!/^(?:var|sysvar|number|string|param)$/.test(t.type)) return -1;
  while (end >= 0) {
    const next = code[end];
    if (next?.text === '(' || next?.text === '[') end = afterClose(code, end);
    else if (next?.text === '.' && isName(code[end + 1])) end += 2;
    else if (next?.type === 'sysvar' && next.start === code[end - 1].end) end++;
    else return end;
  }
  return -1;
}

/** The end of the operand that starts at `k`; `-1` when none does, or when what follows it may belong to it. */
export function operandEnd(code: readonly Token[], k: number): number {
  let end = k;
  for (;;) {
    while (/^[-+]$/.test(code[end]?.text ?? '')) end++;
    end = primaryEnd(code, end);
    if (end < 0) return -1;
    if (!ARITHMETIC.test(code[end]?.text ?? '')) return endsBefore(code, end) ? end : -1;
    end++;
  }
}

/** `true` when an operand may end before `k`: no operator, predicate or clause of the operand follows. */
function endsBefore(code: readonly Token[], k: number): boolean {
  const t = code[k];
  if (!t || t.text === ')' || t.text === ';' || t.text === ',') return true;
  return t.type === 'word' && !COMPARISON_WORDS.has(up(t)) && !/^(?:COLLATE|OVER|WITHIN)$/.test(up(t));
}

/** `true` when a condition starts at `k`: after `WHERE`, `IF`, `AND`, ..., with only `NOT` and `(` between. */
export function startsCondition(code: readonly Token[], k: number): boolean {
  for (let p = k - 1; p >= 0; p--) {
    const w = up(code[p]);
    if (code[p].text === '(' || (w === 'NOT' && code[p - 1]?.text !== '.')) continue;
    return code[p - 1]?.text !== '.' && (PREDICATE_SLOT_PREV.has(w) || w === 'WHEN');
  }
  return false;
}

/** The values between each `WHEN` and its `THEN` of the `CASE` with the `END` at `end`; `undefined` when one does not read. */
export function whenValues(code: readonly Token[], first: number, end: number): TokenRange[] | undefined {
  const out: TokenRange[] = [];
  let when = -1;
  for (let k = first; k < end; k++) {
    if (code[k].text === '(') k = closeOf(code, k);
    else if (isCase(code, k)) k = caseEnd(code, k);
    else if (code[k - 1].text === '.') continue;
    else if (up(code[k]) === 'WHEN') {
      if (when >= 0) return undefined;
      when = k;
    } else if (up(code[k]) === 'THEN') {
      if (when < 0 || when + 1 === k) return undefined;
      out.push([when + 1, k]);
      when = -1;
    }
  }
  return when < 0 ? out : undefined;
}

/** The results after each `THEN` and `ELSE` of the `CASE` at `start` with the `END` at `end`. */
export function caseResults(code: readonly Token[], start: number, end: number): TokenRange[] {
  const out: TokenRange[] = [];
  let from = -1;
  for (let k = start + 1; k <= end; k++) {
    const w = code[k - 1].text === '.' ? '' : up(code[k]);
    if (code[k].text === '(') k = closeOf(code, k);
    else if (isCase(code, k)) k = caseEnd(code, k);
    else if (w === 'WHEN' || w === 'ELSE' || k === end) {
      if (from >= 0) out.push([from, k]);
      from = w === 'ELSE' ? k + 1 : -1;
    } else if (w === 'THEN') from = k + 1;
  }
  return out;
}
