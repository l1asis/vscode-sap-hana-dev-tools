/**
 * `HANA-LINT-410`: a `CALL` whose arguments do not fit the parameters of the called procedure
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: too many or too few, a named argument the procedure does not have or that is
 * given twice, a value that is no variable for an `OUT` or `INOUT` parameter, a table for a scalar parameter or the
 * reverse, and a scalar type that does not convert.
 *
 * Reads the calls and symbols of the SQLScript resolver (`sqlscript-symbols.ts`), the top-level calls of a script
 * (`script-calls.ts`, §11.5), the callee of
 * `sqlscript-callees.ts` (a procedure of the file, else of the workspace schema index), the kinds of
 * `sqlscript-kinds.ts` and the conversion catalog of `sqlscript-types.ts`. Anything whose callee, kind or type is
 * not certain stays silent. `HANA-LINT-416` (`sqlscript-function-calls.ts`) runs the same checks on the calls of
 * user-defined functions.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §11, §17.4.
 */
import { RESERVED } from '../formatter/keywords';
import { scriptCalls } from './script-calls';
import { calleesOf, type CalleeParameter, type Callees, type CalleeSource } from './sqlscript-callees';
import { SymbolKinds, type Known } from './sqlscript-kinds';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import type { SqlScriptCall, SqlScriptCallArg, SqlScriptSymbol, SqlScriptSymbolTable } from './sqlscript-symbols';
import { conversionFailure, formatSqlType, namesVariable, typeWord, withArticle, type SqlType } from './sqlscript-types';
import type { TargetPlatforms } from './target-platforms';
import type { AnalyzerDiagnostic } from './types';

const RULE = 'HANA-LINT-410';

/** How an argument is written (§11.3). */
type Form = 'marker' | 'name' | 'reference' | 'value';

/** `'a'`, `'a' and 'b'`, `'a', 'b' and 'c'`. */
function nameList(names: readonly string[]): string {
  const quoted = names.map((n) => `'${n}'`);
  return quoted.length > 1 ? `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}` : quoted[0];
}

/** `true` for a value that a function may take for a parameter, and nothing else converts (§17.4): a number for `BOOLEAN`, a `BLOB` for a string. */
const takenByFunction = (from: SqlType, to: SqlType): boolean =>
  from.kind === 'scalar' && to.kind === 'scalar' && ((to.name === 'BOOLEAN' && from.family === 'numeric') || (from.name === 'BLOB' && to.family === 'character'));

/** Compares calls with the parameters of their callees: `HANA-LINT-410` for `CALL`, `HANA-LINT-416` for functions (§17.4). */
export class CallChecker extends SymbolKinds {
  constructor(
    table: SqlScriptSymbolTable,
    platforms: TargetPlatforms | undefined,
    callees: Callees,
    private readonly out: AnalyzerDiagnostic[],
    private readonly rule = RULE
  ) {
    super(table, platforms, callees);
  }

  private report(start: number, end: number, message: string): void {
    this.out.push({ ruleId: this.rule, category: 'lint', severity: 'error', message, start, end, fixes: [] });
  }

  private nameOf(symbol: SqlScriptSymbol): string {
    return this.table.text.slice(symbol.nameStart, symbol.nameEnd);
  }

  run(calls: readonly SqlScriptCall[]): void {
    const { callees } = this;
    if (!callees) return;
    for (const call of calls) {
      if (call.routine.inLibrary || callees.isConditional(call.routine)) continue;
      // an empty argument (`p(1, , 2)`, `p(1, )`) is left to the syntax check
      if (call.args.some((a) => a.value.start === a.value.end)) continue;
      const callee = callees.of(call);
      if (callee) this.check(call, callee.parameters);
    }
  }

  /** Rows 1 – 4 of §11.4, then rows 5 – 7 for every bound argument (§17.4: rows 1 – 4, then 5 and 6). */
  private check(call: SqlScriptCall, params: readonly CalleeParameter[]): void {
    const proc = this.table.text.slice(call.nameStart, call.nameEnd);
    const { args } = call;
    const named = args.filter((a) => a.parameter);
    const mixed = named.length > 0 && named.length < args.length;

    // Row 1: more arguments than parameters.
    if (args.length > params.length) {
      const has = params.length === 0 ? 'no parameters' : params.length === 1 ? '1 parameter' : `${params.length} parameters`;
      const first = args[params.length];
      this.report(
        first.parameter?.start ?? first.value.start,
        args[args.length - 1].value.end,
        `${proc} has ${has}, and this call passes ${args.length} argument${args.length === 1 ? '' : 's'}.`
      );
    }

    // Rows 3 and 4: named arguments.
    const bound: Array<[SqlScriptCallArg, CalleeParameter]> = [];
    const byName = new Map<string, SqlScriptCallArg>();
    for (const a of named) {
      const label = a.parameter!;
      const shown = this.table.text.slice(label.start, label.end);
      const param = params.find((p) => p.name === label.name);
      if (!param) {
        this.report(label.start, label.end, `${proc} has no parameter '${shown}'.`);
      } else if (byName.has(label.name)) {
        this.report(label.start, label.end, `'${shown}' is given twice in this call of ${proc}.`);
      } else {
        byName.set(label.name, a);
        bound.push([a, param]);
      }
    }

    // Row 2: a parameter without a default that no argument binds.
    if (!mixed) {
      if (named.length === 0) args.slice(0, params.length).forEach((a, i) => bound.push([a, params[i]]));
      const left = named.length === 0 ? params.slice(args.length) : params.filter((p) => !byName.has(p.name));
      const missing = left.filter((p) => !p.hasDefault).map((p) => p.label);
      if (missing.length > 0) {
        this.report(
          call.nameStart,
          call.nameEnd,
          missing.length === 1
            ? `${proc} needs a value for ${nameList(missing)}: the parameter has no default.`
            : `${proc} needs a value for ${nameList(missing)}: the parameters have no default.`
        );
      }
    }

    for (const [arg, param] of bound) this.argument(call, proc, arg, param);
  }

  /**
   * How the argument is written (§11.3): the tokens of the value as they stand, parentheses kept. At the top level of a
   * script (§11.5) every name that is no reserved word is a name, and a `:<name>` a client's named parameter.
   */
  private formOf(call: SqlScriptCall, arg: SqlScriptCallArg): Form {
    const a = this.indexOf.get(arg.value.start);
    if (a === undefined) return 'value';
    let b = a;
    while (b < this.code.length && this.code[b].end <= arg.value.end) b++;
    const t = this.code[a];
    if (b - a === 1 && t.text === '?') return 'marker';
    if ((b - a === 1 && t.type === 'var') || (b - a === 2 && t.text === ':' && this.code[a + 1].type === 'qident')) return 'reference';
    if (call.script && this.isObjectName(a, b)) return 'name';
    if (b - a === 1 && (t.type === 'word' || t.type === 'qident')) {
      // A name the resolver links, or one that the call binds as a new table variable.
      if (this.singleReference(a, b)) return 'name';
      if (this.table.symbols.some((s) => s.nameStart === t.start && s.detail.boundByCall)) return 'name';
    }
    return 'value';
  }

  /** `[<database>.][<schema>.]<name>` in the tokens `[a, b)`, no part a reserved word: a table or view at the top level (§11.5). */
  private isObjectName(a: number, b: number): boolean {
    if ((b - a) % 2 === 0 || b - a > 5) return false;
    for (let k = a; k < b; k++) {
      const t = this.code[k];
      const ok = (k - a) % 2 === 1 ? t.text === '.' : t.type === 'qident' || (t.type === 'word' && !RESERVED.has(t.text.toUpperCase()));
      if (!ok) return false;
    }
    return true;
  }

  /**
   * How an argument of a function call is written (§17.3): a name of one to three parts, none a reserved word, may be a
   * table, a variable or a column.
   */
  private functionFormOf(arg: SqlScriptCallArg): Form {
    const a = this.indexOf.get(arg.value.start);
    if (a === undefined) return 'value';
    let b = a;
    while (b < this.code.length && this.code[b].end <= arg.value.end) b++;
    const t = this.code[a];
    if (b - a === 1 && t.text === '?') return 'marker';
    if ((b - a === 1 && t.type === 'var') || (b - a === 2 && t.text === ':' && this.code[a + 1].type === 'qident')) return 'reference';
    return this.isObjectName(a, b) ? 'name' : 'value';
  }

  /** Rows 5 – 7 of §11.4 for one argument and the parameter it binds; rows 5 and 6 of §17.4 for a function. */
  private argument(call: SqlScriptCall, proc: string, arg: SqlScriptCallArg, param: CalleeParameter): void {
    const { mode } = param;
    const pname = param.label;
    const form = call.function ? this.functionFormOf(arg) : this.formOf(call, arg);
    if (form === 'marker') return;
    if (call.function) {
      // A client's named parameter outside routines; a table, view or table variable for a table parameter (§17.3).
      if (call.script && form === 'reference') return;
      if (form === 'name' && this.parameterKind(param)?.kind === 'table') return;
    } else {
      if (form === 'name' && mode === 'IN') return;
      // A client's call (§11.5): names and named parameters are not checked.
      if (call.script && form !== 'value') return;
    }

    // Row 5: an output needs a variable; `WITH OVERVIEW` takes `NULL` for one, which makes a temporary table.
    if (form === 'value' && mode !== 'IN') {
      if (call.script?.overview && mode === 'OUT' && /^NULL$/i.test(this.table.text.slice(arg.value.start, arg.value.end))) return;
      const raw = this.table.text.slice(arg.value.start, arg.value.end).replace(/\s+/g, ' ');
      const shown = raw.length > 40 ? `${raw.slice(0, 39)}…` : raw;
      const receiver = call.script ? 'a parameter marker (?)' : 'a variable';
      this.report(arg.value.start, arg.value.end, `${mode} parameter '${pname}' of ${proc} needs ${receiver} that receives its value, not ${shown}.`);
      return;
    }

    const p = this.parameterKind(param);
    const v = this.valueOf(arg.value);
    if (!p || p.kind === 'cursor' || !v) return;
    if (v.symbol && this.known(v.symbol)?.kind === 'cursor') return;

    // Row 6: the kinds.
    if (p.kind !== v.kind) {
      if (p.kind !== 'table' && v.kind !== 'table' && (this.converts(v.type, p.type) || this.converts(p.type, v.type))) return;
      const what = v.symbol
        ? `'${this.nameOf(v.symbol)}' ${v.kind === 'table' ? 'is a table variable' : v.kind === 'array' ? 'is an array' : `is declared as ${formatSqlType(v.type)}`}`
        : `This argument is ${v.kind === 'table' ? 'a table' : v.kind === 'array' ? `an array (${formatSqlType(v.type)})` : `a scalar value (${formatSqlType(v.type)})`}`;
      this.report(v.start, v.end, `${what}, and parameter '${pname}' of ${proc} takes ${CallChecker.takes(p)}.`);
      return;
    }
    if (p.kind !== 'scalar') return;

    // Row 7: the scalar types.
    const into = mode !== 'IN' ? this.fails(p.type, v.type, () => true) : undefined;
    if (into) {
      const target = v.symbol ? `'${this.nameOf(v.symbol)}'` : 'the variable';
      this.report(
        v.start,
        v.end,
        `${mode} parameter '${pname}' of ${proc} is declared as ${formatSqlType(p.type)}, and ${target} is declared as ${formatSqlType(v.type)}: ${into}`
      );
      return;
    }
    if (call.function && takenByFunction(v.type, p.type)) return;
    const from = mode !== 'OUT' ? this.fails(v.type, p.type, () => namesVariable(this.table, arg.value)) : undefined;
    if (from && v.type.kind === 'scalar') {
      this.report(
        v.start,
        v.end,
        `Cannot pass ${withArticle(typeWord(v.type))} value to parameter '${pname}' of ${proc}, which is declared as ${formatSqlType(p.type)}: ${from}`
      );
    }
  }

  private static takes(p: Known): string {
    if (p.kind === 'table') return 'a table';
    if (p.kind === 'array') return `an array (${formatSqlType(p.type)})`;
    return `a scalar value (${formatSqlType(p.type)})`;
  }

  /** Why a value of type `from` cannot become type `to` (§7.3); a parameter of the callee is a variable, too. */
  private fails(from: SqlType, to: SqlType, ofVariable: () => boolean): string | undefined {
    if (from.kind !== 'scalar' || to.kind !== 'scalar' || !to.name) return undefined;
    return conversionFailure(from, to, this.platforms, ofVariable);
  }
}

/**
 * Adds the `HANA-LINT-410` findings of `text` to `out` (type-rules.md §11). `source`: the workspace schema index,
 * for procedures of other files (§11.2). `script`: `text` is an `.sql` script, whose top-level calls count (§11.5).
 */
export function checkCallArguments(
  text: string,
  platforms: TargetPlatforms | undefined,
  out: AnalyzerDiagnostic[],
  source?: CalleeSource,
  script = false
): void {
  const table = sqlScriptSymbolsOf(text);
  // Top-level calls name procedures of the index only (§11.5).
  const top = script && source ? scriptCalls(table) : [];
  if (table.calls.length === 0 && top.length === 0) return;
  new CallChecker(table, platforms, calleesOf(table, source), out).run([...table.calls, ...top]);
}
