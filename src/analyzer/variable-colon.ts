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
import type { Token } from '../formatter/tokenizer';
import { sourceColumns, type ResultColumns } from './query-columns';
import { readSource } from './query-shape';
import { up } from './schema-tokens';
import { StatementColumns } from './sql-joins';
import { buildLevels, type Level, type LevelTree } from './sql-order-by';
import { calleesOf, type Callees, type CalleeSource } from './sqlscript-callees';
import { SqlScriptQueries } from './sqlscript-queries';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { hasSqlScriptBody, normalizeSqlScriptName, sqlCodeTokens, type SqlScriptOccurrence, type SqlScriptSymbol, type SqlScriptSymbolTable } from './sqlscript-symbols';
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
  if (s.kind === 'table-variable' || s.detail.transition?.shape === 'TABLE') return true;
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

const COMPARISON = /^(?:=|<>|!=|<|>|<=|>=)$/;

/** Tells which names of SQL statements are columns, with the columns that are known of the tables they read. */
class StatementNames {
  private readonly code: readonly Token[];
  private readonly at: ReadonlyMap<number, number>;
  private queries: SqlScriptQueries | undefined;
  /** The statement of the last name, `[from, to)` in `code`. */
  private statement: { readonly from: number; readonly to: number; readonly toks: readonly Token[]; readonly tree: LevelTree; readonly columns: StatementColumns } | undefined;

  constructor(
    private readonly table: SqlScriptSymbolTable,
    private readonly source: CalleeSource | undefined
  ) {
    this.code = sqlCodeTokens(table);
    this.at = new Map(this.code.map((t, i) => [t.start, i]));
  }

  /** `true` when a `.` follows the name at `offset`. */
  isQualifier(offset: number): boolean {
    const i = this.at.get(offset);
    return i !== undefined && this.code[i + 1]?.text === '.';
  }

  /** `true` when a table that the statement reads at `offset` has a column of the name, and it is not compared with itself. */
  isColumn(offset: number): boolean {
    const i = this.at.get(offset);
    if (i === undefined || this.isComparedWithItself(i)) return false;
    const { from, toks, tree, columns } = this.statementOf(i);
    const name = normalizeSqlScriptName(this.code[i]);
    const has = (result: ResultColumns | undefined): boolean => !!result?.columns.some((c) => c.name === name);
    for (let level: Level | null = tree.levelOf[i - from]; level; level = level.parent) {
      if (level.isQuery && columns.around(level, i - from).some(has)) return true;
    }
    // `UPDATE t SET ...`, `DELETE FROM t ...`
    const first = up(toks[0]);
    const target = first === 'UPDATE' ? 1 : first === 'DELETE' && up(toks[1]) === 'FROM' ? 2 : 0;
    return target > 0 && readSource(toks, target, toks.length).some((s) => has(sourceColumns(s, new Map(), columns.queries.read)));
  }

  private statementOf(i: number): NonNullable<StatementNames['statement']> {
    const { code } = this;
    if (this.statement && i >= this.statement.from && i < this.statement.to) return this.statement;
    let from = i;
    while (from > 0 && code[from - 1].text !== ';' && !/^(?:BEGIN|THEN|DO|LOOP)$/.test(up(code[from - 1]))) from--;
    let to = i + 1;
    while (to < code.length && code[to].text !== ';') to++;
    const toks = code.slice(from, to);
    const tree = buildLevels(toks);
    this.queries ??= new SqlScriptQueries(this.table, this.source);
    return (this.statement = { from, to, toks, tree, columns: new StatementColumns(toks, tree, this.queries) });
  }

  /** `status = status`, `o.status = status`, `status = o.status`. */
  private isComparedWithItself(i: number): boolean {
    const { code } = this;
    const same = (t: Token | undefined): boolean => (t?.type === 'word' || t?.type === 'qident') && normalizeSqlScriptName(t) === normalizeSqlScriptName(code[i]);
    if (COMPARISON.test(code[i - 1]?.text ?? '') && same(code[i - 2])) return true;
    if (!COMPARISON.test(code[i + 1]?.text ?? '')) return false;
    let last = i + 2;
    while (code[last + 1]?.text === '.') last += 2;
    return same(code[last]);
  }
}

/** The finding for one occurrence, or `null`. */
function checkOccurrence(
  table: SqlScriptSymbolTable,
  o: SqlScriptOccurrence,
  mode: VariableColonMode,
  callees: Callees,
  semis: readonly number[],
  names: StatementNames,
  out: AnalyzerDiagnostic[]
): void {
  if (!isValueSymbol(o.symbol) || o.tokenStart !== o.start) return; // already `:name`
  const name = table.text.slice(o.start, o.end);
  if (o.row === 10) {
    // Declared away from the statement, and often named like a column or alias (`status`, `n.id` with `FROM t n`).
    if (o.symbol.kind === 'library-variable' || o.symbol.kind === 'transition') return;
    // `r.price`: a table, an alias or a loop row of that name
    if (names.isQualifier(o.start)) return;
    // `WHERE country = :country`: the statement reads the variable with ':', so the bare name is the column.
    if (inSameStatement(table, semis, o.symbol, o.start, (x) => x.tokenStart !== x.start)) return;
    // `SELECT name INTO name FROM t`: the statement writes the variable from the column of that name.
    if (inSameStatement(table, semis, o.symbol, o.start, (x) => x.via === 'SELECT ... INTO')) return;
    const ctx = sqlContext(table, o.start);
    // `ORDER BY k`, `GROUP BY k`, `PARTITION BY k`: ordering or grouping by a variable's value makes no sense.
    if (ctx.clause === 'BY') return;
    // Mapper and reducer arguments of MAP_MERGE / MAP_REDUCE include output tables.
    if (ctx.calls.some((c) => c === 'MAP_MERGE' || c === 'MAP_REDUCE')) return;
    if (names.isColumn(o.start)) return;
    report(out, 'information', `'${name}' in a SQL statement is read as a column when a column has that name. Write ':${name}' to read the variable.`, o.start, o.end, false);
  } else if (o.row === 7 && o.via === 'EXEC ... USING') {
    report(out, 'information', `'${name}' in USING passes a value. Write ':${name}' to read the variable.`, o.start, o.end, true);
  } else if (o.row === 7 && o.call) {
    if (callees.parameterOf(o.call)?.mode !== 'IN') return; // an output, or a callee that is not known
    report(out, 'information', `'${name}' is passed to an IN parameter. Write ':${name}' to pass its value; a bare name marks an output.`, o.start, o.end, true);
  } else if (o.row === 6 && mode === 'all') {
    report(out, 'hint', `'${name}' is read here. Write ':${name}': a ':' marks a read, a bare name a write.`, o.start, o.end, true);
  }
}

/**
 * Adds the `HANA-LINT-008` findings of `text` to `out` (performance-rules.md). `source`: the workspace schema index,
 * for the parameter modes of procedures of other files (type-rules.md §11.2).
 */
export function checkVariableColon(text: string, mode: VariableColonMode, out: AnalyzerDiagnostic[], source?: CalleeSource): void {
  if (mode === 'off') return;
  const table = sqlScriptSymbolsOf(text);
  if (!hasSqlScriptBody(table)) return;
  const callees = calleesOf(table, source);
  const semis = semicolons(table);
  const names = new StatementNames(table, source);
  for (const o of table.occurrences) {
    if (o.kind !== 'string') checkOccurrence(table, o, mode, callees, semis, names, out);
  }
  for (const t of table.tableNames) {
    if (!isTableLike(table, t.symbol)) continue;
    // `lt = SELECT * FROM lt`: the statement fills the variable from the table of the same name. A declaration fills nothing:
    // the first statement of a body reaches back over the header, which declares the parameters and the transition tables.
    const fills = (x: SqlScriptOccurrence): boolean => x.access === 'write' && !x.declaration;
    if (inSameStatement(table, semis, t.symbol, t.start, fills)) continue;
    const name = text.slice(t.start, t.end);
    report(out, 'warning', `'${name}' after ${t.keyword} names a database table, not the table variable. Write ':${name}' to use the variable.`, t.start, t.end, false);
  }
}
