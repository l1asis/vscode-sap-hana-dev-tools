/**
 * What the queries of a text read `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`, for the rules that match the names of a query with
 * the columns of its tables: `HANA-LINT-415` (`sql-column-names.ts`) and `HANA-PERF-023` (`sql-cross-product.ts`).
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §6.4, §6.5, §16.2. Pure TypeScript, no `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import type { QueryReader, QuerySource } from './query-columns';
import { normalizeNamePart } from './schema-index';
import { isName, up } from './schema-tokens';
import { calleesOf, type Callees, type CalleeSource } from './sqlscript-callees';
import type { SqlScriptRoutine, SqlScriptSymbolTable } from './sqlscript-symbols';

export class SqlScriptQueries {
  readonly callees: Callees;
  /** The certain columns of the tables, views, table functions and table variables that a query names. */
  readonly read: QueryReader;
  /** The names of the variables and parameters of the text. */
  private readonly symbols: ReadonlySet<string>;
  /** Starts of the tokens that the resolver links to a variable or parameter. */
  private readonly bound: ReadonlySet<number>;
  /** Variables of a library, which are no symbols of the resolver. */
  private readonly libraryNames = new Set<string>();

  constructor(
    readonly table: SqlScriptSymbolTable,
    source: CalleeSource | undefined
  ) {
    this.callees = calleesOf(table, source);
    this.bound = new Set(table.occurrences.map((o) => o.tokenStart));
    this.symbols = new Set(table.symbols.map((s) => s.name));
    const { types, variables } = this.callees;
    this.read = {
      object: (ref, item) => (this.mayNameVariable(item) ? undefined : types.columns(ref, item)),
      variable: (start) => {
        const symbol = variables.symbolAt(start);
        return symbol && variables.certain(symbol);
      },
    };
    const code = table.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
    code.forEach((t, k) => {
      if (up(t) === 'VARIABLE' && isName(code[k + 1])) this.libraryNames.add(normalizeNamePart(code[k + 1].text));
    });
  }

  /** `FROM lt` without `:` may mean the variable `lt`. */
  private mayNameVariable({ ref }: QuerySource): boolean {
    return !!ref && ref.schema === undefined && this.symbols.has(ref.name);
  }

  routineAt(offset: number): SqlScriptRoutine | undefined {
    return this.table.routines.find((r) => r.start <= offset && offset < r.end);
  }

  /** `true` when `name`, written without a qualifier, may be a variable or parameter. */
  mayBeVariable(name: Token): boolean {
    return this.bound.has(name.start) || this.libraryNames.has(normalizeNamePart(name.text)) || this.routineAt(name.start)?.parametersRead === false;
  }

  /** The keys of the table that `source` names (workspace-index.md §3.9); none when it is not certain that it is a table. */
  uniqueKeys(source: QuerySource): readonly (readonly string[])[] {
    return !source.ref || source.call || this.mayNameVariable(source) ? [] : this.callees.types.uniqueKeys(source.ref);
  }
}
