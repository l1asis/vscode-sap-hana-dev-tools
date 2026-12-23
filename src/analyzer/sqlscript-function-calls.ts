/**
 * `HANA-LINT-416`: a call of a user-defined function whose arguments do not fit the parameters of the function
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: too many or too few, a named argument the function does not have or that is given
 * twice, a table for a scalar parameter or the reverse, and a scalar type that does not convert.
 *
 * Finds the calls, a table function in a `FROM` clause or a scalar function in an expression, in routines, views and
 * scripts. The function is that of `sqlscript-callees.ts` (in a routine a function of the file, else of the workspace
 * schema index), and the arguments are compared by the checker of `HANA-LINT-410` (`sqlscript-calls.ts`). Anything
 * whose function, kind or type is not certain stays silent.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §17. Pure TypeScript, no `vscode` import.
 */
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { SYS_FUNCTIONS } from './function-signatures';
import { scriptStatements } from './schema-script';
import { changedNames, isPlaceholder, keyOf, SCRIPT } from './script-calls';
import { isName, splitTop, up } from './schema-tokens';
import { CallChecker } from './sqlscript-calls';
import { calleesOf, type Callees, type CalleeSource } from './sqlscript-callees';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { normalizeSqlScriptName, type SqlScriptCall, type SqlScriptCallArg, type SqlScriptRoutine, type SqlScriptSymbolTable } from './sqlscript-symbols';
import type { TargetPlatforms } from './target-platforms';
import type { AnalyzerDiagnostic } from './types';

const RULE = 'HANA-LINT-416';

/** Words after which `<name>(` names an object that a statement creates or changes, or is no call (§17.2). */
const NO_CALL_AFTER = /^(?:NEW|CALL|AS|FUNCTION|PROCEDURE|TABLE|VIEW|TYPE|CURSOR|INTO|UPSERT|REPLACE|REFERENCES)$/;

const isCode = (t: Token): boolean => t.type !== 'lineComment' && t.type !== 'blockComment';

/** Index of the `)` that closes the `(` at `open`, or `-1`. */
function closeAt(code: readonly Token[], open: number): number {
  let depth = 0;
  for (let k = open; k < code.length; k++) {
    if (code[k].text === '(') depth++;
    else if (code[k].text === ')' && --depth === 0) return k;
  }
  return -1;
}

/** `true` when `IF NOT EXISTS` ends right before the token `j`. */
const afterIfNotExists = (code: readonly Token[], j: number): boolean =>
  up(code[j - 1]) === 'EXISTS' && up(code[j - 2]) === 'NOT' && up(code[j - 3]) === 'IF';

/** `true` when the token `k` is the `STATISTICS` of a statement; without the verb it may be a table of a join. */
const isStatisticsNoun = (code: readonly Token[], k: number): boolean =>
  up(code[k]) === 'STATISTICS' && /^(?:CREATE|ALTER|REFRESH|DROP)$/.test(up(code[k - 1]));

/**
 * `true` when the token `j` is the table of an index or statistics statement (§17.2): it follows
 * `INDEX [IF NOT EXISTS] [<schema>.]<name> ON` or `<verb> STATISTICS [[<schema>.]<name>] ON`.
 */
function isTableOfOnClause(code: readonly Token[], j: number): boolean {
  if (up(code[j - 1]) !== 'ON' || !isName(code[j - 2])) return false;
  let k = j - 2;
  if (isStatisticsNoun(code, k)) return true;
  while (code[k - 1]?.text === '.' && isName(code[k - 2])) k -= 2;
  if (isStatisticsNoun(code, k - 1)) return true;
  if (afterIfNotExists(code, k)) k -= 3;
  return up(code[k - 1]) === 'INDEX';
}

/** The calls of user-defined functions of one symbol table (§17.2). */
class FunctionCalls {
  private readonly code: readonly Token[];
  private readonly typeSpans: readonly { start: number; end: number }[];
  private changed: Set<string> | undefined;

  constructor(
    private readonly table: SqlScriptSymbolTable,
    private readonly callees: Callees
  ) {
    this.code = table.tokens.filter(isCode);
    this.typeSpans = table.symbols.flatMap((s) => (s.detail.type ? [s.detail.type] : []));
  }

  find(): SqlScriptCall[] {
    const { code } = this;
    const out: SqlScriptCall[] = [];
    let schema: string | undefined;
    for (const [k, end] of scriptStatements(code)) {
      if (up(code[k]) === 'SET' && up(code[k + 1]) === 'SCHEMA' && isName(code[k + 2])) {
        schema = normalizeSqlScriptName(code[k + 2]);
        continue;
      }
      let placeholder: boolean | undefined;
      for (let j = k; j < end; j++) {
        const call = this.callAt(j, end);
        if (!call) continue;
        const routine = this.routineAt(code[j].start);
        if (routine === null) continue;
        if (routine) {
          out.push({ ...call, routine });
          continue;
        }
        // Outside routines (§17.2, as §11.5): a client's placeholder, and a name that the text changes, keep it silent.
        placeholder ??= code.slice(k, end).some(isPlaceholder);
        if (placeholder) continue;
        if (!this.changed) changedNames(code, (this.changed = new Set()));
        if (this.changed.has(keyOf(call.callee))) continue;
        out.push({ ...call, routine: SCRIPT, script: { ...(schema !== undefined ? { schema } : {}), overview: false } });
      }
    }
    return out;
  }

  /**
   * The innermost routine around `offset`, or the `SQL FUNCTION` of a query outside routines whose body holds it;
   * `undefined` outside both, `null` in a library and in a routine with conditional compilation, whose calls are not read.
   */
  private routineAt(offset: number): SqlScriptRoutine | null | undefined {
    let inner: SqlScriptRoutine | undefined;
    for (const r of this.table.routines) {
      if (offset < r.start || offset >= r.end) continue;
      if (r.kind === 'library' || r.inLibrary) return null;
      if (!inner || r.start >= inner.start) inner = r;
    }
    // the value of a parameter of an `SQL FUNCTION` belongs to the query around it
    inner ??= this.table.sqlFunctions.find((f) => offset >= f.bodyStart && offset < f.end);
    return inner && this.callees.isConditional(inner) ? null : inner;
  }

  /** The call whose name starts at `j`, before `end`, without its routine (§17.2). */
  private callAt(j: number, end: number): Omit<SqlScriptCall, 'routine'> | undefined {
    const { code } = this;
    const first = code[j];
    if (!isName(first)) return undefined;
    const prev = code[j - 1];
    if (prev && (prev.text === '.' || prev.text === ':' || NO_CALL_AFTER.test(up(prev)))) return undefined;
    // `CREATE TABLE IF NOT EXISTS t (c INTEGER)`, `CREATE INDEX s.i ON t (c)`, `CREATE STATISTICS ON t (c)`
    if (afterIfNotExists(code, j) || isTableOfOnClause(code, j)) return undefined;
    let k = j;
    const parts: Token[] = [first];
    while (code[k + 1]?.text === '.' && isName(code[k + 2])) {
      k += 2;
      parts.push(code[k]);
    }
    const open = k + 1;
    if (parts.length > 3 || code[open]?.text !== '(' || open >= end) return undefined;
    const last = code[k];
    if (last.type === 'word') {
      if (last.text.includes(':')) return undefined;
      if (parts.length === 1 && (RESERVED.has(last.text.toUpperCase()) || SYS_FUNCTIONS.has(last.text.toUpperCase()))) return undefined;
    }
    // The resolver takes every name after a `.` for a column; before a `(` it is a function with its schema.
    if (parts.length === 1 && this.table.roles.get(last.start) === 'column') return undefined;
    if (this.typeSpans.some((s) => last.start >= s.start && last.end <= s.end)) return undefined;
    const close = closeAt(code, open);
    if (close < 0 || close >= end) return undefined;
    // `WITH w (a, b) AS (...)`: the column list of a `WITH` query
    if (up(code[close + 1]) === 'AS' && code[close + 2]?.text === '(') return undefined;
    const args: SqlScriptCallArg[] = splitTop(code, open + 1, close).map(([a0, b], index) => {
      let a = a0;
      let parameter: SqlScriptCallArg['parameter'] = null;
      if (isName(code[a]) && code[a + 1]?.text === '=>') {
        parameter = { name: normalizeSqlScriptName(code[a]), start: code[a].start, end: code[a].end };
        a += 2;
      }
      const value = a < b ? { start: code[a].start, end: code[b - 1].end } : { start: code[b - 1]?.end ?? 0, end: code[b - 1]?.end ?? 0 };
      return { index, parameter, value };
    });
    // `f(1, )`: an empty last argument, as an empty one between two
    if (code[close - 1].text === ',') args.push({ index: args.length, parameter: null, value: { start: code[close - 1].end, end: code[close - 1].end } });
    const qualifiers = parts.slice(0, -1).map(normalizeSqlScriptName);
    return {
      callee: normalizeSqlScriptName(last),
      qualifier: qualifiers.join('.'),
      schema: qualifiers.length > 0 ? qualifiers[qualifiers.length - 1] : null,
      libraryMember: false,
      library: null,
      nameStart: last.start,
      nameEnd: last.end,
      args,
      function: true,
    };
  }
}

/** The calls of user-defined functions in the text of `table` (§17.2), those with an empty argument included. */
export function userFunctionCalls(table: SqlScriptSymbolTable, callees: Callees): SqlScriptCall[] {
  return new FunctionCalls(table, callees).find();
}

/**
 * Adds the `HANA-LINT-416` findings of `text` to `out` (type-rules.md §17). `source`: the workspace schema index, for
 * the functions of other files (§17.2).
 */
export function checkFunctionCallArguments(
  text: string,
  platforms: TargetPlatforms | undefined,
  out: AnalyzerDiagnostic[],
  source?: CalleeSource
): void {
  if (!text.includes('(')) return;
  const table = sqlScriptSymbolsOf(text);
  // Without the index only the functions of the file are known.
  if (!source && !table.routines.some((r) => r.kind === 'function')) return;
  const callees = calleesOf(table, source);
  const calls = userFunctionCalls(table, callees);
  if (calls.length > 0) new CallChecker(table, platforms, callees, out, RULE).run(calls);
}
