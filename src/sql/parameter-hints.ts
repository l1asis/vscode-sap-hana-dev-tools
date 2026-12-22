/**
 * Parameter name hints `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: the name of the parameter that each positional argument of a
 * `CALL`, or of a call of a user-defined function, binds.
 *
 * Spec: `docs/specs/diagnostics/sql-intellisense.md` §15. Pure, no `vscode` import.
 */
import { scriptCalls } from '../analyzer/script-calls';
import { calleesOf, type CalleeParameter, type CalleeSource } from '../analyzer/sqlscript-callees';
import { userFunctionCalls } from '../analyzer/sqlscript-function-calls';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import type { SqlScriptCall, SqlScriptSpan } from '../analyzer/sqlscript-symbols';

/** `hanasql.sql.parameterNameHints` (§15.1). */
export type ParameterNameHints = 'none' | 'call' | 'all';

export interface ParameterHintOptions {
  readonly mode: ParameterNameHints;
  /** The workspace schema index, for routines of other files. */
  readonly source?: CalleeSource;
  /** The text is an `.sql` script, whose top-level `CALL` statements count. */
  readonly script?: boolean;
  /** Only the hints in this part of the text. */
  readonly range?: SqlScriptSpan;
}

export interface ParameterHint {
  /** The start of the argument. */
  readonly offset: number;
  /** The parameter's name as its declaration writes it. */
  readonly name: string;
  /** Mode, name and type of the parameter. */
  readonly declaration: string;
}

/** `true` when `value` is only the name `name`, with or without `:` (§15.3). */
function repeats(value: string, name: string): boolean {
  const m = /^:?\s*(?:"((?:[^"]|"")+)"|([^\s"]+))$/.exec(value);
  if (!m) return false;
  return (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2].toUpperCase()) === name;
}

/** The hints of `text`, in the order of their offsets. */
export function parameterHints(text: string, options: ParameterHintOptions): ParameterHint[] {
  const { mode, source, range } = options;
  if (mode === 'none' || !text.includes('(')) return [];
  const table = sqlScriptSymbolsOf(text);
  const callees = calleesOf(table, source);
  const calls: SqlScriptCall[] = [...table.calls];
  // the routine of a top-level call is always one of the index
  if (options.script && source) calls.push(...scriptCalls(table));
  if (mode === 'all') calls.push(...userFunctionCalls(table, callees));

  const declaration = (p: CalleeParameter): string => {
    const span = p.symbol?.detail.type;
    const type = p.type ?? (span ? text.slice(span.start, span.end) : '');
    return `${p.mode} ${p.label} ${type}`.replace(/\s+/g, ' ').trim();
  };
  const out: ParameterHint[] = [];
  for (const call of calls) {
    // a call that names one argument binds only the named ones
    if (call.args.length === 0 || call.args.some((a) => a.parameter)) continue;
    if (range && (call.args[call.args.length - 1].value.end < range.start || call.args[0].value.start > range.end)) continue;
    if (callees.isConditional(call.routine)) continue;
    const parameters = callees.of(call)?.parameters ?? [];
    for (const { index, value } of call.args.slice(0, parameters.length)) {
      if (value.start === value.end || (range && (value.start < range.start || value.start > range.end))) continue;
      const p = parameters[index];
      if (!repeats(text.slice(value.start, value.end), p.name)) out.push({ offset: value.start, name: p.label, declaration: declaration(p) });
    }
  }
  return out.sort((a, b) => a.offset - b.offset);
}
