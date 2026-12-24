/**
 * `HANA-LINT-011`: a condition that a literal `NULL` keeps from ever being true `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`:
 * `= NULL`, `<> NULL`, `!= NULL`, `NOT IN` with `NULL` in the list, `IN (NULL)`, and `WHEN NULL` of a simple `CASE`.
 *
 * `=` also assigns, so a comparison counts only where its operand starts a condition: the rule reads from the operator
 * back to the word before the operand, which needs no statement boundaries and stands a missing `;`.
 *
 * Spec: `docs/specs/diagnostics/performance-rules.md` §4. Pure TypeScript, no `vscode` import.
 */
import { RESERVED } from '../formatter/keywords';
import { tokenize, type Token } from '../formatter/tokenizer';
import { mapEmbeddedDiagnostics, unescapeSqlLiterals } from './embedded-sql';
import { COMPARISON_WORDS, PAREN_EXPRESSION_PREV, PREDICATE_SLOT_PREV, RESERVED_OPERANDS, TYPED_LITERAL_WORDS } from './keyword-sets';
import { isQuery } from './query-shape';
import { closeOf, isName, splitTop, up } from './schema-tokens';
import { execStatements, staticStringLiterals } from './string-literals';
import type { AnalyzerDiagnostic, CodeFixSuggestion, TextEditSpan } from './types';

/** The tokens `[start, end)`. */
type Range = readonly [number, number];

const EQUALITY = /^(?:=|<>|!=)$/;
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
const isCase = (code: readonly Token[], k: number): boolean => up(code[k]) === 'CASE' && up(code[k - 1]) !== 'END' && code[k - 1]?.text !== '.';

/** The index of the `END` of the `CASE` at `k`; `-1` when the statement ends before it. */
function caseEnd(code: readonly Token[], k: number): number {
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
function primaryStart(code: readonly Token[], end: number): number {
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
function operandStart(code: readonly Token[], end: number): number {
  for (let k = end; ; k--) {
    k = primaryStart(code, k);
    if (k < 0) return -1;
    while (/^[-+]$/.test(code[k - 1]?.text ?? '') && !endsOperand(code, k - 1)) k--;
    if (!ARITHMETIC.test(code[k - 1]?.text ?? '')) return k;
  }
}

/** The end of the name, literal, call, `CASE` or parenthesis that starts at `k`; `-1` when none does. */
function primaryEnd(code: readonly Token[], k: number): number {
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
function operandEnd(code: readonly Token[], k: number): number {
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
function startsCondition(code: readonly Token[], k: number): boolean {
  for (let p = k - 1; p >= 0; p--) {
    const w = up(code[p]);
    if (code[p].text === '(' || (w === 'NOT' && code[p - 1]?.text !== '.')) continue;
    return code[p - 1]?.text !== '.' && (PREDICATE_SLOT_PREV.has(w) || w === 'WHEN');
  }
  return false;
}

/** `true` when `[a, b)` is a literal `NULL`, which may stand in parentheses. */
function isNull(code: readonly Token[], [a, b]: Range): boolean {
  let s = a;
  let e = b;
  while (e - s > 2 && code[s].text === '(' && code[e - 1].text === ')') {
    s++;
    e--;
  }
  return e - s === 1 && up(code[s]) === 'NULL';
}

/** `true` when the operand next to the operator at `op` may be `NULL`, by its last or first word. */
function nextToNull(code: readonly Token[], op: number): boolean {
  let before = op - 1;
  while (code[before]?.text === ')') before--;
  let after = op + 1;
  while (code[after]?.text === '(') after++;
  return up(code[before]) === 'NULL' || up(code[after]) === 'NULL';
}

/** `true` for a row of values: `(a, b)`. */
const isRow = (code: readonly Token[], [a, b]: Range): boolean => code[a].text === '(' && closeOf(code, a) === b - 1 && splitTop(code, a + 1, b - 1).length > 1;

class NullComparisons {
  readonly out: AnalyzerDiagnostic[] = [];

  constructor(
    private readonly text: string,
    private readonly code: readonly Token[]
  ) {}

  run(): void {
    const { code } = this;
    for (let k = 0; k < code.length; k++) {
      if (code[k].type === 'op' && EQUALITY.test(code[k].text)) this.comparison(k);
      else if (up(code[k]) === 'IN' && code[k + 1]?.text === '(') this.list(k);
      else if (isCase(code, k) && up(code[k + 1]) !== 'WHEN') this.simpleCase(k);
    }
  }

  // ---- `=`, `<>`, `!=` -----------------------------------------------------------------------------------------------

  private comparison(op: number): void {
    const { code } = this;
    if (!nextToNull(code, op)) return;
    const start = operandStart(code, op);
    if (start < 0 || !startsCondition(code, start)) return;
    const end = operandEnd(code, op + 1);
    if (end < 0) return;
    const left: Range = [start, op];
    const right: Range = [op + 1, end];
    const onRight = isNull(code, right);
    if (!onRight && !isNull(code, left)) return;
    if (isRow(code, onRight ? left : right)) return;
    const equal = code[op].text === '=';
    const test = equal ? 'IS NULL' : 'IS NOT NULL';
    const why = equal ? 'not even for NULL' : 'whatever the value';
    const edits: TextEditSpan[] = onRight
      ? [this.replace(op, end, test)]
      : [
          { ...this.replace(start, op + 1, ''), end: code[op + 1].start },
          { start: code[end - 1].end, end: code[end - 1].end, newText: ` ${test}` },
        ];
    this.report(onRight ? [op, end] : [start, op + 1], `A comparison with NULL by '${code[op].text}' is never true, ${why}. Use ${test}.`, `Replace with ${test}`, edits);
  }

  /** Writes `newText` over the tokens `[a, b)`, with a space where the source has none between them and the words around. */
  private replace(a: number, b: number, newText: string): TextEditSpan {
    const { code } = this;
    const before = code[a - 1].end === code[a].start && code[a - 1].text !== '(' ? ' ' : '';
    const after = newText !== '' && code[b]?.start === code[b - 1].end && code[b].type === 'word' ? ' ' : '';
    return { start: code[a].start, end: code[b - 1].end, newText: before + newText + after };
  }

  // ---- `IN` ----------------------------------------------------------------------------------------------------------

  private list(at: number): void {
    const { code } = this;
    const close = closeOf(code, at + 1);
    if (close >= code.length || isQuery(code, at + 2, close)) return;
    const items = splitTop(code, at + 2, close);
    const nulls = items.filter((item) => isNull(code, item));
    if (nulls.length === 0) return;
    const not = up(code[at - 1]) === 'NOT' ? at - 1 : at;
    const start = operandStart(code, not);
    if (start < 0 || !startsCondition(code, start) || isRow(code, [start, not])) return;
    const negated = not < at;
    if (nulls.length === items.length) {
      const test = negated ? 'IS NOT NULL' : 'IS NULL';
      const message = negated ? 'NOT IN (NULL) is never true.' : 'IN (NULL) is never true, not even for NULL.';
      this.report(nulls[0], `${message} Use ${test}.`, `Replace with ${test}`, [this.replace(not, close + 1, test)]);
      return;
    }
    // `NOT a IN (...)` is `a NOT IN (...)`
    if (!negated && up(code[start - 1]) !== 'NOT') return;
    const edits: TextEditSpan[] = [];
    items.forEach((item, n) => {
      if (!nulls.includes(item)) return;
      const kept = items.slice(0, n).some((other) => !nulls.includes(other));
      const span = kept ? { start: code[items[n - 1][1] - 1].end, end: code[item[1] - 1].end } : { start: code[item[0]].start, end: code[items[n + 1][0]].start };
      edits.push({ ...span, newText: '' });
    });
    this.report(nulls[0], 'NOT IN is never true when the list holds NULL. Remove NULL from the list.', 'Remove NULL from the list', edits);
  }

  // ---- `CASE <expression> WHEN NULL` ---------------------------------------------------------------------------------

  private simpleCase(at: number): void {
    const { code } = this;
    const operand = operandEnd(code, at + 1);
    const end = caseEnd(code, at);
    if (operand < 0 || end < 0 || up(code[operand]) !== 'WHEN') return;
    const values = this.whenValues(operand, end);
    if (!values) return;
    const nulls = values.filter((value) => isNull(code, value));
    // a call may return another value each time
    const repeatable = values.length === 1 || code.slice(at + 1, operand).every((t) => /^(?:var|word|qident)$/.test(t.type) || t.text === '.' || t.text === ':');
    const written = this.text.slice(code[at + 1].start, code[operand - 1].end);
    const edits: TextEditSpan[] = [{ ...this.replace(at + 1, operand, ''), end: code[operand].start }];
    for (const value of values) {
      const [a, b] = value;
      if (isNull(code, value)) edits.push(this.replace(a, b, `${written} IS NULL`));
      else edits.push({ start: code[a].start, end: code[a].start, newText: `${code[a - 1].end === code[a].start ? ' ' : ''}${written} = ` });
    }
    for (const value of nulls) {
      this.report(
        value,
        "WHEN NULL never matches: a simple CASE compares by '=', which is never true for NULL. Use CASE WHEN ... IS NULL.",
        'Rewrite as CASE WHEN ... IS NULL',
        repeatable && !isRow(code, [at + 1, operand]) ? edits : []
      );
    }
  }

  /** The values between each `WHEN` and its `THEN` of the `CASE` with the `END` at `end`; `undefined` when one does not read. */
  private whenValues(first: number, end: number): Range[] | undefined {
    const { code } = this;
    const out: Range[] = [];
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

  // ---- findings ------------------------------------------------------------------------------------------------------

  private report([a, b]: Range, message: string, title: string, edits: readonly TextEditSpan[]): void {
    const { code, text } = this;
    // a comment in a replaced text would be lost
    const safe = edits.length > 0 && edits.every((e) => !/--|\/\*/.test(text.slice(e.start, e.end)));
    const fixes: CodeFixSuggestion[] = safe ? [{ title, kind: 'quickfix', isPreferred: true, edits: [...edits] }] : [];
    this.out.push({ ruleId: 'HANA-LINT-011', category: 'lint', severity: 'warning', message, start: code[a].start, end: code[b - 1].end, fixes });
  }
}

/** The findings of `HANA-LINT-011` in `text`, those in the static strings of `EXEC` and `EXECUTE IMMEDIATE` included. */
export function checkNullComparisons(text: string, codeTokens: readonly Token[], diagnostics: AnalyzerDiagnostic[]): void {
  if (!/\bNULL\b/i.test(text)) return;
  const checker = new NullComparisons(text, codeTokens);
  checker.run();
  diagnostics.push(...checker.out);
  for (const { arg, end, built } of execStatements(codeTokens)) {
    const literals = built ? null : staticStringLiterals(codeTokens, arg, end);
    const sql = literals && unescapeSqlLiterals(text, literals, 'EXEC');
    if (!sql) continue;
    const inner: AnalyzerDiagnostic[] = [];
    const tokens = tokenize(sql.sql).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment' && t.type !== 'raw');
    checkNullComparisons(sql.sql, tokens, inner);
    diagnostics.push(...mapEmbeddedDiagnostics(inner, sql));
  }
}
