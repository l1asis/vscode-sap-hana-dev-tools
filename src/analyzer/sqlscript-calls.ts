/**
 * `HANA-LINT-410`: a `CALL` of a procedure of the same file whose arguments do not fit its parameters
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: too many or too few, a named argument the procedure does not have or that is
 * given twice, a value that is no variable for an `OUT` or `INOUT` parameter, a table for a scalar parameter or the
 * reverse, and a scalar type that does not convert.
 *
 * Reads the calls and symbols of the SQLScript resolver (`sqlscript-symbols.ts`), the kinds of `sqlscript-kinds.ts`
 * and the conversion catalog of `sqlscript-types.ts`. A procedure of another file, a library member and anything
 * whose kind or type is not certain stay silent.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §11.
 */
import { SymbolKinds, type Known } from './sqlscript-kinds';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import type { SqlScriptCall, SqlScriptCallArg, SqlScriptRoutine, SqlScriptSymbol, SqlScriptSymbolTable } from './sqlscript-symbols';
import { conversionMode, formatSqlType, type SqlType } from './sqlscript-types';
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

class CallChecker extends SymbolKinds {
  private readonly conditional = new Map<SqlScriptRoutine, boolean>();

  constructor(
    table: SqlScriptSymbolTable,
    platforms: TargetPlatforms | undefined,
    private readonly out: AnalyzerDiagnostic[]
  ) {
    super(table, platforms);
  }

  private report(start: number, end: number, message: string): void {
    this.out.push({ ruleId: RULE, category: 'lint', severity: 'error', message, start, end, fixes: [] });
  }

  /** `true` when the routine has `##IF` / `##ifdef` conditional compilation (§9.2). */
  private isConditional(routine: SqlScriptRoutine): boolean {
    let hit = this.conditional.get(routine);
    if (hit === undefined) {
      hit = this.table.tokens.some((t) => t.type === 'word' && t.text.startsWith('##') && t.start >= routine.start && t.start < routine.end);
      this.conditional.set(routine, hit);
    }
    return hit;
  }

  private nameOf(symbol: SqlScriptSymbol): string {
    return this.table.text.slice(symbol.nameStart, symbol.nameEnd);
  }

  run(): void {
    const procedures = new Map<string, SqlScriptRoutine[]>();
    for (const r of this.table.routines) {
      if (r.kind !== 'procedure' || r.inLibrary || !r.name) continue;
      const list = procedures.get(r.name);
      if (list) list.push(r);
      else procedures.set(r.name, [r]);
    }
    const parameters = new Map<SqlScriptRoutine, SqlScriptSymbol[]>();
    for (const s of this.table.symbols) {
      if (s.kind !== 'parameter' || s.detail.mode === 'RETURNS') continue;
      const list = parameters.get(s.routine);
      if (list) list.push(s);
      else parameters.set(s.routine, [s]);
    }
    const repeated = new Set<SqlScriptRoutine>();
    for (const d of this.table.duplicates) if (d.symbol.kind === 'parameter') repeated.add(d.symbol.routine);

    for (const call of this.table.calls) {
      if (call.libraryMember || call.routine.inLibrary || this.isConditional(call.routine)) continue;
      if (call.args.some((a) => a.value.start === a.value.end)) continue;
      const matches = (procedures.get(call.callee) ?? []).filter((r) => r.qualifier === call.qualifier);
      if (matches.length !== 1) continue;
      const callee = matches[0];
      if (!callee.parametersRead || repeated.has(callee) || this.isConditional(callee)) continue;
      this.check(call, parameters.get(callee) ?? []);
    }
  }

  /** Rows 1 – 4 of §11.4, then rows 5 – 7 for every bound argument. */
  private check(call: SqlScriptCall, params: readonly SqlScriptSymbol[]): void {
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
    const bound: Array<[SqlScriptCallArg, SqlScriptSymbol]> = [];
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
      const missing = left.filter((p) => !p.detail.initializer).map((p) => this.nameOf(p));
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

    for (const [arg, param] of bound) this.argument(proc, arg, param);
  }

  /** How the argument is written (§11.3): the tokens of the value as they stand, parentheses kept. */
  private formOf(arg: SqlScriptCallArg): Form {
    const a = this.indexOf.get(arg.value.start);
    if (a === undefined) return 'value';
    let b = a;
    while (b < this.code.length && this.code[b].end <= arg.value.end) b++;
    const t = this.code[a];
    if (b - a === 1 && t.text === '?') return 'marker';
    if ((b - a === 1 && t.type === 'var') || (b - a === 2 && t.text === ':' && this.code[a + 1].type === 'qident')) return 'reference';
    if (b - a === 1 && (t.type === 'word' || t.type === 'qident')) {
      // A name the resolver links, or one that the call binds as a new table variable.
      if (this.singleReference(a, b)) return 'name';
      if (this.table.symbols.some((s) => s.nameStart === t.start && s.detail.boundByCall)) return 'name';
    }
    return 'value';
  }

  /** Rows 5 – 7 of §11.4 for one argument and the parameter it binds. */
  private argument(proc: string, arg: SqlScriptCallArg, param: SqlScriptSymbol): void {
    const mode = param.detail.mode ?? 'IN';
    const pname = this.nameOf(param);
    const form = this.formOf(arg);
    if (form === 'marker' || (form === 'name' && mode === 'IN')) return;

    // Row 5: an output needs a variable.
    if (form === 'value' && mode !== 'IN') {
      const raw = this.table.text.slice(arg.value.start, arg.value.end).replace(/\s+/g, ' ');
      const shown = raw.length > 40 ? `${raw.slice(0, 39)}…` : raw;
      this.report(arg.value.start, arg.value.end, `${mode} parameter '${pname}' of ${proc} needs a variable that receives its value, not ${shown}.`);
      return;
    }

    const p = this.known(param);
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
    const into = mode !== 'IN' ? this.fails(p.type, v.type) : undefined;
    if (into) {
      const target = v.symbol ? `'${this.nameOf(v.symbol)}'` : 'the variable';
      this.report(
        v.start,
        v.end,
        `${mode} parameter '${pname}' of ${proc} is declared as ${formatSqlType(p.type)}, and ${target} is declared as ${formatSqlType(v.type)}: ${into}`
      );
      return;
    }
    const from = mode !== 'OUT' ? this.fails(v.type, p.type) : undefined;
    if (from && v.type.kind === 'scalar') {
      this.report(
        v.start,
        v.end,
        `Cannot pass a ${v.type.name} value to parameter '${pname}' of ${proc}, which is declared as ${formatSqlType(p.type)}: ${from}`
      );
    }
  }

  private static takes(p: Known): string {
    if (p.kind === 'table') return 'a table';
    if (p.kind === 'array') return `an array (${formatSqlType(p.type)})`;
    return `a scalar value (${formatSqlType(p.type)})`;
  }

  /**
   * Why a value of type `from` cannot become type `to`, when the conversion catalog gives `none` or `explicit` on every
   * target platform (§7.3); `undefined` when it converts on one, or the pair is not known.
   */
  private fails(from: SqlType, to: SqlType): string | undefined {
    if (from.kind !== 'scalar' || to.kind !== 'scalar' || !from.name || !to.name) return undefined;
    const modes = this.platforms.map((p) => conversionMode(from, to, p));
    if (!modes.every((m) => m === 'none' || m === 'explicit')) return undefined;
    return modes.includes('none')
      ? `SAP HANA does not convert ${from.name} to ${to.name}.`
      : `SAP HANA converts ${from.name} to ${to.name} only with CAST or a conversion function.`;
  }
}

/** Adds the `HANA-LINT-410` findings of `text` to `out` (type-rules.md §11). */
export function checkCallArguments(text: string, platforms: TargetPlatforms | undefined, out: AnalyzerDiagnostic[]): void {
  const table = sqlScriptSymbolsOf(text);
  if (table.calls.length === 0) return;
  new CallChecker(table, platforms, out).run();
}
