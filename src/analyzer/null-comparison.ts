/**
 * `HANA-LINT-011`: a condition that a literal `NULL` keeps from ever being true `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`:
 * `= NULL`, `<> NULL`, `!= NULL`, `NOT IN` with `NULL` in the list, `IN (NULL)`, and `WHEN NULL` of a simple `CASE`.
 *
 * `=` also assigns, so a comparison counts only where its operand starts a condition: the rule reads from the operator
 * back to the word before the operand, which needs no statement boundaries and stands a missing `;`.
 *
 * Spec: `docs/specs/diagnostics/performance-rules.md` §4. Pure TypeScript, no `vscode` import.
 */
import { tokenize, type Token } from '../formatter/tokenizer';
import { caseEnd, isCase, operandEnd, operandStart, startsCondition, whenValues, type TokenRange as Range } from './condition-operands';
import { mapEmbeddedDiagnostics, unescapeSqlLiterals } from './embedded-sql';
import { isQuery } from './query-shape';
import { closeOf, splitTop, up } from './schema-tokens';
import { execStatements, staticStringLiterals } from './string-literals';
import type { AnalyzerDiagnostic, CodeFixSuggestion, TextEditSpan } from './types';

const EQUALITY = /^(?:=|<>|!=)$/;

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
    const values = whenValues(code, operand, end);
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
