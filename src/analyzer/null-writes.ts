/**
 * `HANA-LINT-427` `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: the literal `NULL` as the value of a `NOT NULL` column or a column of
 * the primary key, which SAP HANA rejects (287) unless a `BEFORE` trigger replaces it.
 *
 * `table-inserts.ts` finds the values of `INSERT`, `UPSERT` and `REPLACE` with their columns, `sql-column-names.ts` the
 * assignments of `UPDATE`.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §28. Pure TypeScript, no `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import type { ResultColumns } from './query-columns';
import type { IndexedObject } from './schema-index';
import { up } from './schema-tokens';
import { namesErrorCode } from './sqlscript-handlers';
import type { SqlScriptSymbolTable } from './sqlscript-symbols';
import type { AnalyzerDiagnostic } from './types';

/** The table that a statement writes. */
export interface WrittenTable {
  /** The table as messages name it. */
  readonly shown: string;
  /** The columns of the table, when every one is known by its name. */
  readonly result?: ResultColumns;
  /** The table, when it is certain which one and that it is no view. */
  readonly object?: IndexedObject;
}

export class NullWriteChecker {
  constructor(
    private readonly table: SqlScriptSymbolTable,
    private readonly code: readonly Token[],
    private readonly out: AnalyzerDiagnostic[]
  ) {}

  /** Checks the value `[a, b)` of the column `name`, which the message calls `written`. */
  check({ shown, result, object }: WrittenTable, name: string, written: string, a: number, b: number): void {
    const value = this.code[a];
    if (b - a !== 1 || up(value) !== 'NULL' || !object) return;
    const column = result?.columns.find((c) => c.name === name)?.origin?.column;
    if (!column?.notNull || column.generated || this.isExpected(value)) return;
    const why = column.key ? 'part of the primary key' : 'NOT NULL';
    this.out.push({
      ruleId: 'HANA-LINT-427',
      category: 'lint',
      severity: 'warning',
      message: `Column ${written} of ${shown} is ${why}: SAP HANA rejects this NULL, unless a BEFORE trigger replaces it.`,
      start: value.start,
      end: value.end,
      fixes: [],
    });
  }

  /** `true` in a routine that names 287 in a condition or handler. */
  private isExpected({ start }: Token): boolean {
    const routine = this.table.routines.find((r) => r.start <= start && start < r.end);
    return !!routine && namesErrorCode(this.code, routine, '287');
  }
}
