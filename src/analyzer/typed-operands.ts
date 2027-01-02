/**
 * The values of a text with their types, for the rules that report types that do not go together `[XSC]` `[XSA]` `[HDI]`:
 * `HANA-LINT-429` (`type-comparisons.ts`) and `HANA-LINT-430` (`type-calculations.ts`). The types come from the typer of
 * `sqlscript-types.ts` and, for the columns of a statement, from `column-types.ts`.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §30, §31. Pure TypeScript, no `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import { columnTypeReader } from './column-types';
import type { TokenRange } from './condition-operands';
import { isName, up } from './schema-tokens';
import { calleesOf, type CalleeSource } from './sqlscript-callees';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { hasConditionalCompilation, type SqlScriptSymbolTable } from './sqlscript-symbols';
import { createSqlScriptTyper, UNKNOWN_TYPE, type SqlScriptTyper, type SqlType } from './sqlscript-types';
import type { TargetPlatforms } from './target-platforms';

/** Words whose expressions read the same tables up to the next of them, on one level of parentheses. */
const CLAUSE = /^(?:SELECT|FROM|WHERE|ON|GROUP|HAVING|ORDER|SET|USING)$/;

/** One value. */
export interface TypedOperand {
  readonly range: TokenRange;
  readonly type: SqlType;
  /** The value is a column of a SQL statement. */
  readonly column: boolean;
}

export class TypedOperands {
  /** The tokens without comments. */
  readonly code: readonly Token[];
  private readonly table: SqlScriptSymbolTable;
  private readonly typer: SqlScriptTyper;
  private readonly columnType: ReturnType<typeof columnTypeReader>;
  private readonly variables: ReadonlySet<number>;

  constructor(
    text: string,
    readonly platforms: TargetPlatforms,
    source: CalleeSource | undefined
  ) {
    this.table = sqlScriptSymbolsOf(text);
    this.code = this.table.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
    this.typer = createSqlScriptTyper(this.table, platforms, calleesOf(this.table, source));
    this.columnType = columnTypeReader(text, source);
    this.variables = new Set(this.table.occurrences.map((o) => o.tokenStart));
  }

  /**
   * Visits every word and operator outside routines with conditional compilation. `clause`: the offset where the clause
   * around it starts, which decides what a column of it means.
   */
  walk(visit: (k: number, clause: number) => void): void {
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
      if (!w && type !== 'op') continue;
      if (CLAUSE.test(w) && code[k - 1]?.text !== '.') clauses[clauses.length - 1] = start;
      if (!skipped.some((r) => start >= r.start && start < r.end)) visit(k, clause);
    }
  }

  /** The type of the value `range`; a column of a statement that reads several tables, too. */
  operand(range: TokenRange, clause: number): TypedOperand {
    const { code } = this;
    const [a, b] = range;
    const column = (b - a === 1 || (b - a === 3 && code[a + 1].text === '.')) && isName(code[a]) && isName(code[b - 1]) && !this.variables.has(code[a].start);
    let type = this.typer.typeOfRange(code[a].start, code[b - 1].end);
    if (column && type.kind === 'unknown') type = this.columnType(code.slice(a, b), clause) ?? UNKNOWN_TYPE;
    return { range, type, column };
  }
}
