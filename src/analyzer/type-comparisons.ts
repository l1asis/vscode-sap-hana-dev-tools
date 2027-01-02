/**
 * `HANA-LINT-429`: a comparison of two values whose types SAP HANA does not compare `[XSC]` `[XSA]` `[HDI]`: a date with
 * a number, a `BOOLEAN` with `1`, a LOB column with anything.
 *
 * Reads `=`, `<>`, `!=`, `<`, `>`, `<=`, `>=`, `BETWEEN`, the value list of `IN` and a simple `CASE`, in the conditions
 * of SQLScript and of SQL statements.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §30. Pure TypeScript, no `vscode` import.
 */
import { caseEnd, isCase, operandEnd, operandStart, startsCondition, whenValues, type TokenRange } from './condition-operands';
import { isQuery } from './query-shape';
import { closeOf, splitTop, up } from './schema-tokens';
import { neverCompares, neverComparesColumn, valueWord } from './sqlscript-types';
import type { TypedOperand, TypedOperands } from './typed-operands';
import type { AnalyzerDiagnostic } from './types';

const RULE = 'HANA-LINT-429';
const COMPARISON = /^(?:=|<>|!=|<|>|<=|>=)$/;
class TypeComparisons {
  constructor(
    private readonly operands: TypedOperands,
    private readonly out: AnalyzerDiagnostic[]
  ) {}

  run(): void {
    const { code } = this.operands;
    this.operands.walk((k, clause) => {
      const { text, type } = code[k];
      const w = up(code[k]);
      if (type === 'op') {
        if (COMPARISON.test(text)) this.comparison(k, clause);
      } else if (w === 'BETWEEN' || (w === 'IN' && code[k + 1]?.text === '(')) this.predicate(k, w, clause);
      else if (isCase(code, k) && up(code[k + 1]) !== 'WHEN') this.simpleCase(k, clause);
    });
  }

  /** `<left> = <right>` */
  private comparison(op: number, clause: number): void {
    const { code } = this.operands;
    const start = operandStart(code, op);
    if (start < 0 || !startsCondition(code, start)) return;
    const end = operandEnd(code, op + 1);
    if (end < 0) return;
    this.compare(this.operands.operand([start, op], clause), [[op + 1, end]], clause, [start, end]);
  }

  /** `<value> [NOT] BETWEEN <from> AND <to>`, `<value> [NOT] IN (<values>)` */
  private predicate(at: number, word: string, clause: number): void {
    const { code } = this.operands;
    const before = up(code[at - 1]) === 'NOT' ? at - 1 : at;
    const start = operandStart(code, before);
    if (start < 0 || !startsCondition(code, start)) return;
    const values: TokenRange[] = [];
    if (word === 'IN') {
      const close = closeOf(code, at + 1);
      if (close >= code.length || isQuery(code, at + 2, close)) return;
      values.push(...splitTop(code, at + 2, close).filter(([a, b]) => a < b));
    } else {
      const and = operandEnd(code, at + 1);
      if (and < 0 || up(code[and]) !== 'AND') return;
      const end = operandEnd(code, and + 1);
      values.push([at + 1, and], ...(end < 0 ? [] : [[and + 1, end] as const]));
    }
    this.compare(this.operands.operand([start, before], clause), values, clause);
  }

  /** `CASE <value> WHEN <value> THEN ...` */
  private simpleCase(at: number, clause: number): void {
    const { code } = this.operands;
    const operand = operandEnd(code, at + 1);
    const end = caseEnd(code, at);
    if (operand < 0 || end < 0 || up(code[operand]) !== 'WHEN') return;
    this.compare(this.operands.operand([at + 1, operand], clause), whenValues(code, operand, end) ?? [], clause);
  }

  /** Reports the first of `values` that SAP HANA does not compare with `left`, over `whole` or the value itself. */
  private compare(left: TypedOperand, values: readonly TokenRange[], clause: number, whole?: TokenRange): void {
    const { platforms } = this.operands;
    for (const range of values) {
      const right = this.operands.operand(range, clause);
      if (left.type.kind === 'null' || right.type.kind === 'null') continue;
      const lob = [left, right].find((s) => s.column && neverComparesColumn(s.type, platforms));
      if (!lob && !neverCompares(left.type, right.type, platforms)) continue;
      const [a, b] = whole ?? range;
      const { code } = this.operands;
      const message = lob
        ? `SAP HANA does not compare a column of type ${valueWord(lob.type)}.${lob.type.kind === 'scalar' && lob.type.name !== 'BLOB' ? ' Convert it first, for example with TO_NVARCHAR.' : ''}`
        : `SAP HANA does not compare ${valueWord(left.type)} with ${valueWord(right.type)}. Compare values of one type, or convert one of the two.`;
      this.out.push({ ruleId: RULE, category: 'lint', severity: 'error', message, start: code[a].start, end: code[b - 1].end, fixes: [] });
      return;
    }
  }
}

/** Adds the `HANA-LINT-429` findings of the text of `operands` to `out`. */
export function checkTypeComparisons(operands: TypedOperands, out: AnalyzerDiagnostic[]): void {
  new TypeComparisons(operands, out).run();
}
