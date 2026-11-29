/**
 * `HANA-LINT-008`: a SQLScript variable read without the `:` prefix `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * A `:` marks a read and a bare name a write. Inside a SQL statement a bare name is read as a column when one
 * has that name, and after `FROM` it names a table. The rule reads the classified occurrences of the SQLScript
 * resolver (`sqlscript-symbols.ts`), so declarations, write targets, `INTO` lists, `=>` labels, `alias.col`,
 * aliases and `SET` targets never fire.
 *
 * Spec: `docs/specs/diagnostics/performance-rules.md` `HANA-LINT-008`. Setting: `hanasql.analyze.variableColon`.
 */
import { TYPES } from '../formatter/keywords';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import {
  type SqlScriptOccurrence,
  type SqlScriptSymbol,
  type SqlScriptSymbolTable,
} from './sqlscript-symbols';
import {
  type AnalyzerDiagnostic,
  type CodeFixSuggestion,
  type DiagnosticSeverityLevel,
  type VariableColonMode,
} from './types';

const RULE = 'HANA-LINT-008';

/** Symbols that are values read with `:` (cursors and conditions are named without it). */
function isValueSymbol(s: SqlScriptSymbol): boolean {
  return s.kind !== 'cursor' && s.kind !== 'condition';
}

/** A table variable, or a parameter / variable of a `TABLE (...)`, `LIKE ...` or user-defined (table) type. */
function isTableLike(table: SqlScriptSymbolTable, s: SqlScriptSymbol): boolean {
  if (s.kind === 'table-variable') return true;
  if (s.kind !== 'parameter' && s.kind !== 'variable' && s.kind !== 'header-declaration') return false;
  const type = s.detail.type ? table.text.slice(s.detail.type.start, s.detail.type.end).trim() : '';
  const first = /^"?([^\s("]+)/.exec(type)?.[1]?.toUpperCase() ?? '';
  if (!first || first === 'ROW' || /\bARRAY$/i.test(type)) return false;
  return first === 'TABLE' || first === 'LIKE' || !TYPES.has(first);
}

function addColon(start: number, preferred: boolean): CodeFixSuggestion {
  return { title: "Add ':' prefix", kind: 'quickfix', isPreferred: preferred, edits: [{ start, end: start, newText: ':' }] };
}

function report(
  out: AnalyzerDiagnostic[],
  severity: DiagnosticSeverityLevel,
  message: string,
  start: number,
  end: number,
  preferred: boolean
): void {
  out.push({ ruleId: RULE, category: 'lint', severity, message, start, end, fixes: [addColon(start, preferred)] });
}

/** The modes of the parameters of each routine of the file, by routine name: by position and by name. */
function signatures(table: SqlScriptSymbolTable): Map<string, { byIndex: string[]; byName: Map<string, string> }> {
  const out = new Map<string, { byIndex: string[]; byName: Map<string, string> }>();
  for (const s of table.symbols) {
    if (s.kind !== 'parameter' || !s.routine.name || !s.detail.mode || s.detail.mode === 'RETURNS') continue;
    let sig = out.get(s.routine.name);
    if (!sig) out.set(s.routine.name, (sig = { byIndex: [], byName: new Map() }));
    sig.byIndex.push(s.detail.mode);
    sig.byName.set(s.name, s.detail.mode);
  }
  return out;
}

/** Offsets of the `;` tokens: statement bounds (a SQL statement holds no `;`). */
function semicolons(table: SqlScriptSymbolTable): number[] {
  return table.tokens.filter((t) => t.type === 'punct' && t.text === ';').map((t) => t.start);
}

/** `[start, end)` of the statement around `offset`. */
function statementAt(semis: readonly number[], offset: number, textLength: number): [number, number] {
  let lo = 0;
  let hi = semis.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (semis[mid] < offset) lo = mid + 1;
    else hi = mid;
  }
  return [lo > 0 ? semis[lo - 1] + 1 : 0, lo < semis.length ? semis[lo] : textLength];
}

/** `true` when `pred` holds for another occurrence of `symbol` in the statement around `offset`. */
function inSameStatement(
  table: SqlScriptSymbolTable,
  semis: readonly number[],
  symbol: SqlScriptSymbol,
  offset: number,
  pred: (o: SqlScriptOccurrence) => boolean
): boolean {
  const [from, to] = statementAt(semis, offset, table.text.length);
  return table.occurrences.some((o) => o.symbol === symbol && o.start !== offset && o.start >= from && o.start < to && pred(o));
}

/**
 * Context of the SQL name at `offset`: the nearest clause keyword before it (`BY` for `ORDER` / `GROUP` /
 * `PARTITION BY`), skipping nested parentheses, and the names of the calls whose parentheses enclose it.
 */
function sqlContext(table: SqlScriptSymbolTable, offset: number): { clause: string; calls: string[] } {
  const toks = table.tokens;
  let idx = toks.findIndex((t) => t.start === offset);
  if (idx < 0) idx = toks.length;
  let depth = 0;
  let clause = '';
  const calls: string[] = [];
  for (let j = idx - 1; j >= 0; j--) {
    const t = toks[j];
    if (t.type === 'lineComment' || t.type === 'blockComment') continue;
    if (t.text === ';') break;
    if (t.text === ')') {
      depth++;
    } else if (t.text === '(') {
      if (depth > 0) {
        depth--;
        continue;
      }
      let p = j - 1;
      while (p >= 0 && (toks[p].type === 'lineComment' || toks[p].type === 'blockComment')) p--;
      if (toks[p]?.type === 'word') calls.push(toks[p].text.toUpperCase());
    } else if (depth === 0 && !clause && t.type === 'word' && /^(?:SELECT|FROM|WHERE|HAVING|ON|BY|SET|VALUES|INTO|USING)$/i.test(t.text)) {
      clause = t.text.toUpperCase();
    }
  }
  return { clause, calls };
}

/** The finding for one occurrence, or `null`. */
function checkOccurrence(
  table: SqlScriptSymbolTable,
  o: SqlScriptOccurrence,
  mode: VariableColonMode,
  sigs: ReturnType<typeof signatures>,
  semis: readonly number[],
  out: AnalyzerDiagnostic[]
): void {
  if (!isValueSymbol(o.symbol) || o.tokenStart !== o.start) return; // already `:name`
  const name = table.text.slice(o.start, o.end);
  if (o.row === 10) {
    // `WHERE country = :country`: the statement reads the variable with ':', so the bare name is the column.
    if (inSameStatement(table, semis, o.symbol, o.start, (x) => x.tokenStart !== x.start)) return;
    // `SELECT name INTO name FROM t`: the statement writes the variable from the column of that name.
    if (inSameStatement(table, semis, o.symbol, o.start, (x) => x.via === 'SELECT ... INTO')) return;
    const ctx = sqlContext(table, o.start);
    // `ORDER BY k`, `GROUP BY k`, `PARTITION BY k`: ordering or grouping by a variable's value makes no sense.
    if (ctx.clause === 'BY') return;
    // Mapper and reducer arguments of MAP_MERGE / MAP_REDUCE include output tables.
    if (ctx.calls.some((c) => c === 'MAP_MERGE' || c === 'MAP_REDUCE')) return;
    report(out, 'information', `'${name}' in a SQL statement is read as a column when a column has that name. Write ':${name}' to read the variable.`, o.start, o.end, false);
  } else if (o.row === 7 && o.via === 'EXEC ... USING') {
    report(out, 'information', `'${name}' in USING passes a value. Write ':${name}' to read the variable.`, o.start, o.end, true);
  } else if (o.row === 7 && o.call) {
    const sig = sigs.get(o.call.callee);
    const paramMode = o.call.parameter !== null ? sig?.byName.get(o.call.parameter) : sig?.byIndex[o.call.index];
    if (paramMode !== 'IN') return; // an output, or a callee whose signature is not in this file
    report(out, 'information', `'${name}' is passed to an IN parameter. Write ':${name}' to pass its value; a bare name marks an output.`, o.start, o.end, true);
  } else if (o.row === 6 && mode === 'all') {
    report(out, 'hint', `'${name}' is read here. Write ':${name}': a ':' marks a read, a bare name a write.`, o.start, o.end, true);
  }
}

/** Adds the `HANA-LINT-008` findings of `text` to `out` (performance-rules.md). */
export function checkVariableColon(text: string, mode: VariableColonMode, out: AnalyzerDiagnostic[]): void {
  if (mode === 'off') return;
  const table = sqlScriptSymbolsOf(text);
  if (table.routines.length === 0) return;
  const sigs = signatures(table);
  const semis = semicolons(table);
  for (const o of table.occurrences) {
    if (o.kind !== 'string') checkOccurrence(table, o, mode, sigs, semis, out);
  }
  for (const t of table.tableNames) {
    if (!isTableLike(table, t.symbol)) continue;
    // `lt = SELECT * FROM lt`: the statement fills the variable from the table of the same name.
    if (inSameStatement(table, semis, t.symbol, t.start, (x) => x.access === 'write')) continue;
    const name = text.slice(t.start, t.end);
    report(out, 'warning', `'${name}' after ${t.keyword} names a database table, not the table variable. Write ':${name}' to use the variable.`, t.start, t.end, false);
  }
}
