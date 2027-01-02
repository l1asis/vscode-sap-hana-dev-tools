/**
 * `HANA-LINT-430`: a calculation with a value that is no number, and a choice between values whose types do not go
 * together `[XSC]` `[XSA]` `[HDI]`: `CURRENT_DATE + 1`, `COALESCE(changed, 0)`, a `CASE` with a date and a number.
 *
 * Reads `+`, `-`, `*`, `/`, `CASE`, `COALESCE`, `IFNULL`, `GREATEST`, `LEAST` and `MAP`, in SQLScript and in SQL
 * statements.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §31. Pure TypeScript, no `vscode` import.
 */
import { caseEnd, caseResults, isCase, primaryEnd, primaryStart, type TokenRange } from './condition-operands';
import { choiceType, neverCalculates } from './expression-types';
import { closeOf, splitTop, up } from './schema-tokens';
import { valueWord, type SqlScalarType } from './sqlscript-types';
import type { TypedOperand, TypedOperands } from './typed-operands';
import type { AnalyzerDiagnostic } from './types';

const RULE = 'HANA-LINT-430';
const CALCULATION = /^[-+*/]$/;
/** The functions whose result is one of their arguments. */
const CHOICES = /^(?:COALESCE|IFNULL|GREATEST|LEAST|MAP)$/;

/** The value as a scalar type of its own; `undefined` for any other value and one of an unknown type. */
const scalarOf = ({ type }: TypedOperand): SqlScalarType | undefined => (type.kind === 'scalar' && type.name ? type : undefined);
const isOf = (t: SqlScalarType | undefined, ...names: string[]): boolean => !!t?.name && names.includes(t.name);

class TypeCalculations {
  /** The last value that was reported, by its end: `1 + d + 2` has two operators next to it. */
  private last = -1;

  constructor(
    private readonly operands: TypedOperands,
    private readonly out: AnalyzerDiagnostic[]
  ) {}

  run(): void {
    const { code } = this.operands;
    this.operands.walk((k, clause) => {
      const { text, type } = code[k];
      if (type === 'op') {
        if (CALCULATION.test(text)) this.calculation(k, clause);
      } else if (isCase(code, k)) this.caseExpression(k, clause);
      else if (code[k + 1]?.text === '(' && code[k - 1]?.text !== '.' && CHOICES.test(up(code[k]))) this.choiceFunction(k, clause);
    });
  }

  /** `<left> + <right>`, `- <right>`: the values right before and after the operator. */
  private calculation(op: number, clause: number): void {
    const { code } = this.operands;
    const start = primaryStart(code, op);
    const end = primaryEnd(code, op + 1);
    const left = start < 0 ? undefined : this.operands.operand([start, op], clause);
    const right = end < 0 ? undefined : this.operands.operand([op + 1, end], clause);
    // without a value before it, only a sign stands there
    if (!left && !/^[-+]$/.test(code[op].text)) return;
    const [a, b] = [left, right].map((x) => x && scalarOf(x));
    const wrong = [a, b].find((t) => t && neverCalculates(t));
    if (!wrong || (!left && code[op].text === '+') || (wrong === a && this.last === op)) return;
    this.last = wrong === b || (b && neverCalculates(b)) ? end : op;
    this.report(`SAP HANA does not calculate with a value of type ${wrong.name}.${advice(code[op].text, a, b, wrong)}`, [left ? start : op, end < 0 ? op + 1 : end]);
  }

  /** `CASE ... THEN <value> ... ELSE <value> END` */
  private caseExpression(at: number, clause: number): void {
    const { code } = this.operands;
    const end = caseEnd(code, at);
    if (end > 0) this.choice('CASE', caseResults(code, at, end), clause);
  }

  /** `COALESCE(<values>)`, `MAP(<value>, <search value>, <result>, ... [, <default>])` */
  private choiceFunction(at: number, clause: number): void {
    const { code } = this.operands;
    const close = closeOf(code, at + 1);
    if (close >= code.length) return;
    const all = splitTop(code, at + 2, close);
    const name = up(code[at]);
    this.choice(name, name === 'MAP' ? all.filter((_, i) => (i > 0 && i % 2 === 0) || (i > 2 && i === all.length - 1)) : all, clause);
  }

  /** Reports the first of `values` whose type does not go together with those before it. */
  private choice(name: string, values: readonly TokenRange[], clause: number): void {
    if (values.length < 2 || values.some(([a, b]) => a >= b)) return;
    const read: { readonly range: TokenRange; readonly type: SqlScalarType }[] = [];
    for (const range of values) {
      const operand = this.operands.operand(range, clause);
      if (operand.type.kind === 'null') continue;
      const type = scalarOf(operand);
      // any other value may be a string, which goes together with every type
      if (!type) return;
      read.push({ range, type });
    }
    const options = { ofTime: name === 'CASE' || name === 'MAP' };
    const fails = (n: number): boolean => choiceType(read.slice(0, n).map((x) => x.type), options) === 'mismatch';
    if (read.length < 2 || !fails(read.length)) return;
    const first = read.findIndex((_, i) => i > 0 && fails(i + 1));
    const { range, type } = read[first];
    const other = read.find((x, i) => i < first && choiceType([x.type, type], options) === 'mismatch') ?? read[0];
    const what = name === 'CASE' ? 'The values of a CASE' : `The values of ${name}`;
    this.report(`${what} need one type, and SAP HANA does not convert between ${valueWord(other.type)} and ${valueWord(type)} here. Convert one of them, or convert all of them to a string.`, range);
  }

  private report(message: string, [a, b]: TokenRange): void {
    const { code } = this.operands;
    this.out.push({ ruleId: RULE, category: 'lint', severity: 'error', message, start: code[a].start, end: code[b - 1].end, fixes: [] });
  }
}

/** What to write in place of `<a> <op> <b>`, of which `wrong` is no number. */
function advice(op: string, a: SqlScalarType | undefined, b: SqlScalarType | undefined, wrong: SqlScalarType): string {
  if (wrong.family === 'boolean') return ' Turn it into a number first, for example with CASE.';
  if (wrong.name === 'ALPHANUM') return ' Convert it to a number first, for example with TO_DECIMAL.';
  if (wrong.family !== 'datetime') return '';
  const time = isOf(a, 'TIME') || isOf(b, 'TIME');
  if (op === '-' && a?.family === 'datetime' && b?.family === 'datetime') return time ? ' Use SECONDS_BETWEEN for the seconds between two times.' : ' Use DAYS_BETWEEN or SECONDS_BETWEEN for the time between two values.';
  if (op !== '-' && op !== '+') return '';
  return time ? ' Use ADD_SECONDS to add or subtract seconds.' : ` Use ADD_DAYS to add or subtract days${isOf(wrong, 'DATE') ? '' : ', or ADD_SECONDS for seconds'}.`;
}

/** Adds the `HANA-LINT-430` findings of the text of `operands` to `out`. */
export function checkTypeCalculations(operands: TypedOperands, out: AnalyzerDiagnostic[]): void {
  new TypeCalculations(operands, out).run();
}
