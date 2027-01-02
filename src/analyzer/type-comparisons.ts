/**
 * `HANA-LINT-429`: a comparison of two values whose types SAP HANA does not compare `[XSC]` `[XSA]` `[HDI]`: a date with
 * a number, a `BOOLEAN` with `1`, a LOB column with anything.
 *
 * Reads `=`, `<>`, `!=`, `<`, `>`, `<=`, `>=`, `BETWEEN`, the value list of `IN` and a simple `CASE`, in the conditions
 * of SQLScript and of SQL statements. The types come from the typer of `sqlscript-types.ts` and, for the columns of a
 * statement, from `column-types.ts`.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §30. Pure TypeScript, no `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import { columnTypeReader } from './column-types';
import { caseEnd, isCase, operandEnd, operandStart, startsCondition, whenValues, type TokenRange } from './condition-operands';
import { isQuery } from './query-shape';
import { closeOf, isName, splitTop, up } from './schema-tokens';
import { calleesOf, type CalleeSource } from './sqlscript-callees';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { hasConditionalCompilation, type SqlScriptSymbolTable } from './sqlscript-symbols';
import { createSqlScriptTyper, neverCompares, neverComparesColumn, UNKNOWN_TYPE, valueWord, type SqlScriptTyper, type SqlType } from './sqlscript-types';
import { platformSet, type TargetPlatforms } from './target-platforms';
import type { AnalyzerDiagnostic } from './types';

const RULE = 'HANA-LINT-429';
const COMPARISON = /^(?:=|<>|!=|<|>|<=|>=)$/;
/** Words whose expressions read the same tables up to the next of them, on one level of parentheses. */
const CLAUSE = /^(?:SELECT|FROM|WHERE|ON|GROUP|HAVING|ORDER|SET|USING)$/;

/** One side of a comparison. */
interface Side {
  readonly range: TokenRange;
  readonly type: SqlType;
  /** The side is a column of a SQL statement. */
  readonly column: boolean;
}

class TypeComparisons {
  private readonly code: readonly Token[];
  private readonly platforms: TargetPlatforms;
  private readonly typer: SqlScriptTyper;
  private readonly columnType: ReturnType<typeof columnTypeReader>;
  private readonly variables: ReadonlySet<number>;

  constructor(
    private readonly table: SqlScriptSymbolTable,
    platforms: TargetPlatforms,
    source: CalleeSource | undefined,
    private readonly out: AnalyzerDiagnostic[]
  ) {
    this.code = table.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
    this.platforms = platforms;
    this.typer = createSqlScriptTyper(table, platforms, calleesOf(table, source));
    this.columnType = columnTypeReader(table.text, source);
    this.variables = new Set(table.occurrences.map((o) => o.tokenStart));
  }

  run(): void {
    const { code, table } = this;
    const skipped = table.routines.filter((r) => hasConditionalCompilation(table, r));
    /** The start of the clause around the token, for each level of parentheses. */
    const clauses = [0];
    for (let k = 0; k < code.length; k++) {
      const { text, type, start } = code[k];
      const clause = clauses[clauses.length - 1];
      if (text === '(') clauses.push(clause);
      else if (text === ')') {
        if (clauses.length > 1) clauses.pop();
      } else if (text === ';') clauses.splice(0, clauses.length, start);
      const w = up(code[k]);
      const isOperator = type === 'op' && COMPARISON.test(text);
      if (!isOperator && !w) continue;
      if (CLAUSE.test(w) && code[k - 1]?.text !== '.') clauses[clauses.length - 1] = start;
      if (skipped.some((r) => start >= r.start && start < r.end)) continue;
      if (isOperator) this.comparison(k, clause);
      else if (w === 'BETWEEN' || (w === 'IN' && code[k + 1]?.text === '(')) this.predicate(k, w, clause);
      else if (isCase(code, k) && up(code[k + 1]) !== 'WHEN') this.simpleCase(k, clause);
    }
  }

  /** `<left> = <right>` */
  private comparison(op: number, clause: number): void {
    const { code } = this;
    const start = operandStart(code, op);
    if (start < 0 || !startsCondition(code, start)) return;
    const end = operandEnd(code, op + 1);
    if (end < 0) return;
    this.compare(this.side([start, op], clause), [[op + 1, end]], clause, [start, end]);
  }

  /** `<value> [NOT] BETWEEN <from> AND <to>`, `<value> [NOT] IN (<values>)` */
  private predicate(at: number, word: string, clause: number): void {
    const { code } = this;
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
    this.compare(this.side([start, before], clause), values, clause);
  }

  /** `CASE <value> WHEN <value> THEN ...` */
  private simpleCase(at: number, clause: number): void {
    const { code } = this;
    const operand = operandEnd(code, at + 1);
    const end = caseEnd(code, at);
    if (operand < 0 || end < 0 || up(code[operand]) !== 'WHEN') return;
    this.compare(this.side([at + 1, operand], clause), whenValues(code, operand, end) ?? [], clause);
  }

  /** The type of the operand `range`; a column of a statement that reads several tables, too. */
  private side(range: TokenRange, clause: number): Side {
    const { code } = this;
    const [a, b] = range;
    const isColumn = (b - a === 1 || (b - a === 3 && code[a + 1].text === '.')) && isName(code[a]) && isName(code[b - 1]) && !this.variables.has(code[a].start);
    let type = this.typer.typeOfRange(code[a].start, code[b - 1].end);
    if (isColumn && type.kind === 'unknown') type = this.columnType(code.slice(a, b), clause) ?? UNKNOWN_TYPE;
    return { range, type, column: isColumn };
  }

  /** Reports the first of `values` that SAP HANA does not compare with `left`, over `whole` or the value itself. */
  private compare(left: Side, values: readonly TokenRange[], clause: number, whole?: TokenRange): void {
    for (const range of values) {
      const right = this.side(range, clause);
      if (left.type.kind === 'null' || right.type.kind === 'null') continue;
      const lob = [left, right].find((s) => s.column && neverComparesColumn(s.type, this.platforms));
      if (!lob && !neverCompares(left.type, right.type, this.platforms)) continue;
      const [a, b] = whole ?? range;
      const { code } = this;
      const message = lob
        ? `SAP HANA does not compare a column of type ${valueWord(lob.type)}.${lob.type.kind === 'scalar' && lob.type.name !== 'BLOB' ? ' Convert it first, for example with TO_NVARCHAR.' : ''}`
        : `SAP HANA does not compare ${valueWord(left.type)} with ${valueWord(right.type)}. Compare values of one type, or convert one of the two.`;
      this.out.push({ ruleId: RULE, category: 'lint', severity: 'error', message, start: code[a].start, end: code[b - 1].end, fixes: [] });
      return;
    }
  }
}

/** Adds the `HANA-LINT-429` findings of `text` to `out`. `source`: the workspace schema index, for the types of columns. */
export function checkTypeComparisons(text: string, platforms: TargetPlatforms | undefined, out: AnalyzerDiagnostic[], source?: CalleeSource): void {
  const targets = platformSet(platforms);
  if (targets.every((p) => p === 'cloud')) return;
  new TypeComparisons(sqlScriptSymbolsOf(text), targets, source, out).run();
}
