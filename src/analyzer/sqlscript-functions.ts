/**
 * `HANA-LINT-411`: a call of a built-in function with a number of arguments that no signature takes, or with an
 * argument whose type converts to none of the types its parameter accepts `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Reads the signatures and the `accepts` of the parameters of `builtin-functions.json` (`function-signatures.ts`), the
 * types of the typer and the conversion catalog (`sqlscript-types.ts`). A signature that is not countable, an argument
 * of unknown type and a pair the catalog does not hold stay silent.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §12.
 */
import { RESERVED } from '../formatter/keywords';
import type { SqlFunctionEntry, SqlFunctionParamDoc } from '../sql/sql-catalog';
import { paramsAt, signatureCount, SYS_FUNCTIONS, type ArgumentCount } from './function-signatures';
import { calleesOf, type Callees, type CalleeSource } from './sqlscript-callees';
import { SymbolKinds } from './sqlscript-kinds';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { hasConditionalCompilation, hasSqlScriptBody, outermostRoutine, type SqlScriptRoutine, type SqlScriptSpan, type SqlScriptSymbolTable } from './sqlscript-symbols';
import { conversionMode, failsOnTargets, formatSqlType, parseSqlType, valueWord, type SqlConversionMode, type SqlType } from './sqlscript-types';
import type { TargetPlatforms } from './target-platforms';
import { SQL_DATA_TYPES } from './type-catalog';
import type { AnalyzerDiagnostic } from './types';

const RULE = 'HANA-LINT-411';
const CHECKED_KINDS = /^(?:function|aggregate|window)$/;

/** The types a family or type name of `accepts` stands for (§12.1); a fixed-point `DECIMAL` beside the floating one. */
const typesOf = (() => {
  const cache = new Map<string, SqlType[]>();
  return (name: string): SqlType[] => {
    let hit = cache.get(name);
    if (!hit) {
      const names = /^[a-z]+$/.test(name) ? SQL_DATA_TYPES.filter((t) => t.family === name).map((t) => t.name) : [name];
      hit = names.map((n) => parseSqlType(n));
      if (names.includes('DECIMAL')) hit.push(parseSqlType('DECIMAL(38, 0)'));
      cache.set(name, hit);
    }
    return hit;
  };
})();

const FAILS = (m: SqlConversionMode | undefined): boolean => m === 'none' || m === 'explicit';

/** `1 to 3 arguments`, `2 arguments`, `at least 1 argument`, `no arguments`, joined with ` or `. */
function countText(counts: readonly ArgumentCount[]): string {
  const ranges = [...new Map(counts.map((c) => [`${c.min}:${c.max}`, c])).values()].sort((a, b) => a.min - b.min || a.max - b.max);
  const one = (c: ArgumentCount): string => {
    if (c.max === Infinity) return `at least ${c.min}`;
    if (c.min === c.max) return `${c.min}`;
    return `${c.min} to ${c.max}`;
  };
  const text = ranges.map(one).join(' or ');
  if (text === '0') return 'no arguments';
  return `${text} ${text === '1' || text === 'at least 1' ? 'argument' : 'arguments'}`;
}

class FunctionChecker extends SymbolKinds {
  private readonly typeSpans: SqlScriptSpan[];
  private readonly routineNames: Set<string>;

  constructor(
    table: SqlScriptSymbolTable,
    platforms: TargetPlatforms | undefined,
    callees: Callees,
    private readonly out: AnalyzerDiagnostic[]
  ) {
    super(table, platforms, callees);
    this.typeSpans = table.symbols.flatMap((s) => (s.detail.type ? [s.detail.type] : []));
    this.routineNames = new Set(table.routines.map((r) => r.name).filter(Boolean));
  }

  private report(start: number, end: number, message: string): void {
    this.out.push({ ruleId: RULE, category: 'lint', severity: 'error', message, start, end, fixes: [] });
  }

  run(): void {
    const { table } = this;
    // the body of a routine holds the `SQL FUNCTION` blocks in it
    const bodies = [...table.routines, ...table.sqlFunctions.filter((f) => outermostRoutine(table, f) === f)];
    for (const routine of bodies) if (!hasConditionalCompilation(table, routine)) this.routine(routine);
  }

  /** The calls of §12.3 in the body of one routine. */
  private routine(routine: SqlScriptRoutine): void {
    const { code } = this;
    const first = this.indexOf.get(routine.bodyStart);
    if (first === undefined) return;
    for (let k = first; k < code.length && code[k].end <= routine.end; k++) {
      const t = code[k];
      if (t.type !== 'word' || code[k + 1]?.text !== '(' || t.text.includes(':')) continue;
      const name = t.text.toUpperCase();
      const entries = SYS_FUNCTIONS.get(name);
      if (!entries || !entries.every((e) => CHECKED_KINDS.test(e.kind)) || this.routineNames.has(name)) continue;
      const prev = code[k - 1];
      if (prev && (prev.text === '.' || prev.text === ':' || (prev.type === 'word' && /^(?:NEW|CALL|AS)$/i.test(prev.text)))) continue;
      if (this.table.roles.has(t.start) || this.typeSpans.some((s) => t.start >= s.start && t.end <= s.end)) continue;
      const close = this.closes(k + 1);
      if (close < 0) continue;
      this.call(entries, k, close);
    }
  }

  /** Rows 1 and 2 of §12.4 for the call whose name is at `k` and whose `)` is at `close`. */
  private call(entries: readonly SqlFunctionEntry[], k: number, close: number): void {
    const { code } = this;
    const args: Array<[number, number]> = [];
    let depth = 0;
    let from = k + 2;
    for (let j = k + 2; j < close; j++) {
      const x = code[j].text;
      if (code[j].type === 'punct' && (x === '(' || x === '[')) depth++;
      else if (code[j].type === 'punct' && (x === ')' || x === ']')) depth--;
      else if (depth === 0) {
        if (code[j].type === 'punct' && x === ',') {
          args.push([from, j]);
          from = j + 1;
        } else if (code[j].type === 'word' && RESERVED.has(x.toUpperCase())) return;
      }
    }
    if (close > k + 2) args.push([from, close]);
    if (args.some(([a, b]) => a >= b)) return;

    const counts = entries.flatMap((e) => e.signatures.map((s) => signatureCount(s)));
    if (counts.some((c) => c === undefined)) return;
    const known = counts as ArgumentCount[];
    const fn = code[k];
    const shown = entries[0].name;
    if (!known.some((c) => args.length >= c.min && args.length <= c.max)) {
      this.report(fn.start, fn.end, `${shown} takes ${countText(known)}, and this call passes ${args.length}.`);
      return;
    }
    args.forEach(([a, b], index) => this.argument(shown, entries, index, { start: code[a].start, end: code[b - 1].end }));
  }

  /** Row 2 of §12.4 for the argument at `index`. */
  private argument(fn: string, entries: readonly SqlFunctionEntry[], index: number, span: SqlScriptSpan): void {
    const params = paramsAt(entries, index);
    if (!params || params.length === 0) return;
    if (params.some((p) => !p.accepts || p.accepts.some((a) => a === 'any' || a === 'TABLE' || a === 'ARRAY'))) return;
    const v = this.valueOf(span);
    if (!v || v.kind !== 'scalar' || v.type.kind !== 'scalar') return;
    const value = v.type;
    const sources = value.name ? [value as SqlType] : typesOf(value.family);
    const accepts = [...new Set(params.flatMap((p) => p.accepts ?? []))];
    const targets = accepts.flatMap((a) => typesOf(a));
    if (sources.length === 0 || targets.length === 0) return;
    const fails = this.platforms.map((p) => {
      const modes = sources.flatMap((s) => targets.map((t) => conversionMode(s, t, p)));
      return modes.some((m) => m !== undefined && !FAILS(m)) ? false : modes.includes(undefined) ? undefined : true;
    });
    if (!failsOnTargets(this.platforms, fails)) return;
    const p0 = this.platforms[0];
    const explicit = sources.some((s) => targets.some((t) => conversionMode(s, t, p0) === 'explicit'));
    const none = sources.some((s) => targets.some((t) => conversionMode(s, t, p0) === 'none'));
    const from = valueWord(value);
    const to = accepts.map((a) => (/^[a-z]+$/.test(a) ? `a ${a} value` : a)).join(' or ');
    const reason = !explicit
      ? `SAP HANA does not convert ${from} to ${to}.`
      : !none || accepts.length === 1
        ? `SAP HANA converts ${from} to ${to} only with CAST or a conversion function.`
        : `SAP HANA converts ${from} to none of these without CAST or a conversion function.`;
    const names = [...new Set(params.map((p: SqlFunctionParamDoc) => `<${p.name}>`))].join(' or ');
    this.report(v.start, v.end, `${fn} takes ${to} as ${names}, and this value is ${value.name ? formatSqlType(value) : from}: ${reason}`);
  }
}

/**
 * Adds the `HANA-LINT-411` findings of `text` to `out` (type-rules.md §12). `source`: the workspace schema index, for
 * the types of other files (§6.4).
 */
export function checkFunctionArguments(
  text: string,
  platforms: TargetPlatforms | undefined,
  out: AnalyzerDiagnostic[],
  source?: CalleeSource
): void {
  const table = sqlScriptSymbolsOf(text);
  if (!hasSqlScriptBody(table)) return;
  new FunctionChecker(table, platforms, calleesOf(table, source), out).run();
}
