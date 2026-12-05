/**
 * `HANA-LINT-401` – `403`: writes to a `CONSTANT` and to `IN` parameters; `HANA-LINT-404` – `405`: a name declared
 * twice in one scope, and an assignment to a name that is not declared `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Reads the classified writes of the SQLScript resolver (`sqlscript-symbols.ts`): assignments, `INTO` targets,
 * table variable operations and `CALL` outputs. A `CALL` argument counts only when the callee is a routine of the
 * same file whose parameter is `OUT` or `INOUT`; `EXEC ... USING` and a `FOR` loop over a visible name never do.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §3 – §5. `HANA-LINT-403` is off by default (`DEFAULT_OFF_RULES`).
 */
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import {
  calleeParameterMode,
  routineSignatures,
  type SqlScriptOccurrence,
  type SqlScriptRoutineSignature,
  type SqlScriptSymbol,
  type SqlScriptSymbolTable,
} from './sqlscript-symbols';
import { type AnalyzerDiagnostic } from './types';

/** `true` when the occurrence writes its symbol (type-rules.md §3). */
function isWrite(o: SqlScriptOccurrence, sigs: ReadonlyMap<string, SqlScriptRoutineSignature>): boolean {
  if (o.access !== 'write' || o.declaration) return false;
  if (o.via === 'FOR' || o.via === 'EXEC ... USING') return false;
  if (o.row === 7) {
    if (!o.call) return false;
    const mode = calleeParameterMode(sigs, o.call);
    return mode === 'OUT' || mode === 'INOUT';
  }
  return true;
}

/** The finding for a write, or `null` when the symbol may be written. */
function finding(table: SqlScriptSymbolTable, o: SqlScriptOccurrence): AnalyzerDiagnostic | null {
  const s = o.symbol;
  const name = table.text.slice(o.start, o.end);
  const at = { category: 'lint' as const, start: o.start, end: o.end, fixes: [] };
  if (s.detail.constant) {
    return { ...at, ruleId: 'HANA-LINT-401', severity: 'error', message: `Cannot write to constant '${name}': a CONSTANT keeps the value of its declaration.` };
  }
  if (s.kind !== 'parameter' || s.detail.mode !== 'IN') return null;
  const type = s.detail.type ? table.text.slice(s.detail.type.start, s.detail.type.end) : '';
  if (/\bSEARCH\s+KEY\b/i.test(type)) {
    return {
      ...at,
      ruleId: 'HANA-LINT-402',
      severity: 'error',
      message: `Cannot modify '${name}': an IN parameter with a SEARCH KEY is a sorted table and is read-only in the routine.`,
    };
  }
  return {
    ...at,
    ruleId: 'HANA-LINT-403',
    severity: 'hint',
    message: `'${name}' is an IN parameter: this write changes only the routine's copy, and the caller does not see it. Use a local variable, or an OUT parameter to return a value.`,
  };
}

/** Adds the `HANA-LINT-401` – `403` findings of `text` to `out` (type-rules.md §4). */
export function checkReadOnlyWrites(text: string, out: AnalyzerDiagnostic[]): void {
  const table = sqlScriptSymbolsOf(text);
  if (table.routines.length === 0) return;
  const sigs = routineSignatures(table);
  for (const o of table.occurrences) {
    if (!isWrite(o, sigs)) continue;
    const d = finding(table, o);
    if (d) out.push(d);
  }
}

/** What a repeated name is, by the kind of its declaration (type-rules.md `HANA-LINT-404`). */
const DUPLICATE_MESSAGES: Readonly<Record<string, (name: string) => string>> = {
  variable: (name) => `Duplicate declaration of '${name}': this block already declares it.`,
  'header-declaration': (name) => `Duplicate declaration of '${name}': the declaration section already declares it.`,
  parameter: (name) => `Duplicate parameter '${name}': the parameter list already has it.`,
};

/** The message for the later declaration `symbol` of a repeated name. */
function duplicateMessage(text: string, symbol: SqlScriptSymbol): string | null {
  const name = text.slice(symbol.start, symbol.end);
  if (symbol.kind === 'parameter' && symbol.detail.mode === 'RETURNS') return `Duplicate return value '${name}': the RETURNS list already has it.`;
  return DUPLICATE_MESSAGES[symbol.kind]?.(name) ?? null;
}

/** Adds the `HANA-LINT-404` and `HANA-LINT-405` findings of `text` to `out` (type-rules.md §5). */
export function checkDeclarations(text: string, out: AnalyzerDiagnostic[]): void {
  const table = sqlScriptSymbolsOf(text);
  if (table.routines.length === 0) return;
  for (const { symbol } of table.duplicates) {
    const message = duplicateMessage(text, symbol);
    if (message) out.push({ ruleId: 'HANA-LINT-404', category: 'lint', severity: 'error', message, start: symbol.start, end: symbol.end, fixes: [] });
  }
  for (const w of table.undeclaredWrites) {
    if (w.routine.inLibrary) continue;
    const name = text.slice(w.start, w.end);
    out.push({
      ruleId: 'HANA-LINT-405',
      category: 'lint',
      severity: 'error',
      message: `'${name}' is not declared: declare it with DECLARE before assigning a value to it.`,
      start: w.start,
      end: w.end,
      fixes: [],
    });
  }
}
