/**
 * `HANA-LINT-401` – `403`: writes to a `CONSTANT` and to `IN` parameters; `HANA-LINT-404` – `406`: a name declared
 * twice in one scope, an assignment to a name that is not declared, and a condition name that is not declared
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Reads the classified writes of the SQLScript resolver (`sqlscript-symbols.ts`): assignments, `INTO` targets,
 * table variable operations and `CALL` outputs. A `CALL` argument counts only when the callee is known (a procedure
 * of the file or of the workspace schema index, `sqlscript-callees.ts`) and its parameter is `OUT` or `INOUT`;
 * `EXEC ... USING` and a `FOR` loop over a visible name never do.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §3 – §5. `HANA-LINT-403` is off by default (`DEFAULT_OFF_RULES`).
 * `HANA-LINT-407` (value kinds, §9) is in `sqlscript-kinds.ts`, `HANA-LINT-408` and `409` (literals, §10) in `sqlscript-literals.ts`.
 */
import { calleesOf, type Callees, type CalleeSource } from './sqlscript-callees';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import {
  type SqlScriptOccurrence,
  type SqlScriptSymbol,
  type SqlScriptRoutine,
  type SqlScriptSymbolTable,
  type SqlScriptUndeclaredCondition,
  type SqlScriptUndeclaredWrite,
} from './sqlscript-symbols';
import { createSqlScriptTyper } from './sqlscript-types';
import { damerauLevenshtein } from './typo';
import { type AnalyzerDiagnostic, type CodeFixSuggestion } from './types';

/** `true` when the occurrence writes its symbol (type-rules.md §3). */
function isWrite(o: SqlScriptOccurrence, callees: Callees): boolean {
  if (o.access !== 'write' || o.declaration) return false;
  if (o.via === 'FOR' || o.via === 'EXEC ... USING') return false;
  if (o.row === 7) {
    if (!o.call) return false;
    const mode = callees.parameterOf(o.call)?.mode;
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

/**
 * Adds the `HANA-LINT-401` – `403` findings of `text` to `out` (type-rules.md §4). `source`: the workspace schema
 * index, for the parameter modes of procedures of other files (§3).
 */
export function checkReadOnlyWrites(text: string, out: AnalyzerDiagnostic[], source?: CalleeSource): void {
  const table = sqlScriptSymbolsOf(text);
  if (table.routines.length === 0) return;
  const callees = calleesOf(table, source);
  for (const o of table.occurrences) {
    if (!isWrite(o, callees)) continue;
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

/**
 * Adds the `HANA-LINT-404` – `HANA-LINT-406` findings of `text` to `out` (type-rules.md §5). `source`: the workspace
 * schema index, for the return type of a function of another file assigned to an undeclared name (`HANA-LINT-405`).
 */
export function checkDeclarations(text: string, out: AnalyzerDiagnostic[], source?: CalleeSource): void {
  const table = sqlScriptSymbolsOf(text);
  if (table.routines.length === 0) return;
  for (const { symbol } of table.duplicates) {
    const message = duplicateMessage(text, symbol);
    if (message) out.push({ ruleId: 'HANA-LINT-404', category: 'lint', severity: 'error', message, start: symbol.start, end: symbol.end, fixes: [] });
  }
  const undeclared = (w: SqlScriptUndeclaredWrite): void => {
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
  };
  for (const w of table.undeclaredWrites) if (!w.routine.inLibrary) undeclared(w);
  // A call of a scalar function of another file cannot declare a table variable (type-rules.md `HANA-LINT-405`).
  const calls = source ? table.undeclaredCalls.filter((w) => !w.routine.inLibrary) : [];
  if (calls.length > 0) {
    const typer = createSqlScriptTyper(table, undefined, calleesOf(table, source));
    for (const w of calls) {
      const kind = typer.typeOfRange(w.value.start, w.value.end).kind;
      if (kind === 'scalar' || kind === 'array') undeclared(w);
    }
  }
  const conditional = new Map<SqlScriptRoutine, boolean>();
  for (const c of table.undeclaredConditions) {
    if (c.routine.inLibrary) continue;
    let skip = conditional.get(c.routine);
    if (skip === undefined) conditional.set(c.routine, (skip = hasConditionalCompilation(table, c.routine)));
    if (skip) continue;
    const name = text.slice(c.start, c.end);
    out.push({
      ruleId: 'HANA-LINT-406',
      category: 'lint',
      severity: 'error',
      message: `Condition '${name}' is not declared: declare it with DECLARE ${name} CONDITION before signaling or handling it.`,
      start: c.start,
      end: c.end,
      fixes: conditionTypoFixes(text, c),
    });
  }
}

/** `true` when the routine has `##IF` / `##ifdef` conditional compilation (type-rules.md `HANA-LINT-406`). */
function hasConditionalCompilation(table: SqlScriptSymbolTable, routine: SqlScriptRoutine): boolean {
  return table.tokens.some((t) => t.type === 'word' && t.text.startsWith('##') && t.start >= routine.start && t.start < routine.end);
}

/**
 * The `HANA-LINT-406` typo fix: the one visible condition of the same first letter that is closest to the name, at
 * most one edit away (names of up to five characters) or two, for names of four or more characters.
 */
function conditionTypoFixes(text: string, c: SqlScriptUndeclaredCondition): CodeFixSuggestion[] {
  const typo = c.name.toUpperCase();
  if (typo.length < 4) return [];
  let best: SqlScriptSymbol | null = null;
  let bestDist = Infinity;
  let tied = false;
  for (const v of c.visible) {
    const cand = v.name.toUpperCase();
    if (cand[0] !== typo[0]) continue;
    const d = damerauLevenshtein(typo, cand);
    if (d > (Math.min(typo.length, cand.length) <= 5 ? 1 : 2)) continue;
    if (d < bestDist) {
      best = v;
      bestDist = d;
      tied = false;
    } else if (d === bestDist) {
      tied = true;
    }
  }
  if (!best || tied) return [];
  const written = text.slice(c.start, c.end);
  const want = text.slice(best.start, best.end);
  return [{ title: `Replace '${written}' with '${want}'`, kind: 'quickfix', isPreferred: true, edits: [{ start: c.start, end: c.end, newText: want }] }];
}
