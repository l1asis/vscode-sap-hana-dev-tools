/**
 * Name the arguments of a positional `CALL` `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: `p(1, ?)` becomes
 * `p(iv_id => 1, ev_name => ?)`, as the QuickFix of `HANA-PERF-018` and as a refactor.
 *
 * Spec: `docs/specs/diagnostics/sql-intellisense.md` §16. Pure, no `vscode` import.
 */
import { isName, up } from '../analyzer/schema-tokens';
import { scriptCalls } from '../analyzer/script-calls';
import { calleesOf, type CalleeParameter, type Callees, type CalleeSource } from '../analyzer/sqlscript-callees';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import type { SqlScriptCall, SqlScriptSpan } from '../analyzer/sqlscript-symbols';
import type { TextEditSpan } from '../analyzer/types';
import type { Token } from '../formatter/tokenizer';
import { sqlWord } from './object-sites';
import { widthOf } from './star-expansion';

export interface NamedArgumentsOptions {
  /** The workspace schema index, for procedures of other files. */
  readonly source?: CalleeSource;
  /** The text is an `.sql` script, whose top-level `CALL` statements count. */
  readonly script?: boolean;
  /** One indent level of the SQL formatter. */
  readonly indentUnit: string;
  /** The width of a tab, for `maxLineLength`. */
  readonly tabSize: number;
  /** The document's line break. */
  readonly eol: string;
  /** `hanasql.format.spacesAroundOperators`. */
  readonly spacesAroundOperators: boolean;
  /** `hanasql.format.maxLineLength`; `0`: no limit. */
  readonly maxLineLength: number;
}

export interface NamedArgumentsAction {
  readonly title: string;
  readonly kind: 'quickfix' | 'refactor';
  readonly edits: readonly TextEditSpan[];
  /** For a QuickFix: the index of its diagnostic in `diagnosed`. */
  readonly diagnostic?: number;
}

export const NAME_ARGUMENTS_TITLE = 'Name the arguments';

/** The parameters that the arguments of `call` bind, or `null` when the action is not offered (§16.1). */
function boundParameters(call: SqlScriptCall, callees: Callees): readonly CalleeParameter[] | null {
  const { args } = call;
  if (args.length === 0 || args.some((a) => a.parameter || a.value.start === a.value.end)) return null;
  if (callees.isConditional(call.routine)) return null;
  const parameters = callees.of(call)?.parameters;
  if (!parameters || args.length > parameters.length) return null;
  return parameters.slice(args.length).every((p) => p.hasDefault) ? parameters.slice(0, args.length) : null;
}

/** The name as its declaration writes it, or in double quotes when it needs them (§16.2). */
function written(p: CalleeParameter): string {
  const word = sqlWord({ name: p.name });
  return word.startsWith('"') ? word : p.label;
}

/** From the word `CALL`, or the first part of the name, to the `)` (§16.1). */
function spanOf(call: SqlScriptCall, code: readonly Token[]): SqlScriptSpan {
  let first = code.findIndex((t) => t.start === call.nameStart);
  while (code[first - 1]?.text === '.' && isName(code[first - 2])) first -= 2;
  if (up(code[first - 1]) === 'CALL') first--;
  const last = call.args[call.args.length - 1].value.end;
  return { start: code[first]?.start ?? call.nameStart, end: code.find((t) => t.start >= last)?.end ?? last };
}

/** The edits that write `parameters` before the arguments (§16.3). */
function layout(text: string, call: SqlScriptCall, parameters: readonly CalleeParameter[], options: NamedArgumentsOptions): TextEditSpan[] {
  const arrow = options.spacesAroundOperators ? ' => ' : '=>';
  const names = parameters.map((p) => written(p) + arrow);
  const values = call.args.map((a) => a.value);
  const edits: TextEditSpan[] = values.map(({ start }, i) => ({ start, end: start, newText: names[i] }));

  const lineStart = text.lastIndexOf('\n', values[0].start - 1) + 1;
  const last = values[values.length - 1].end;
  const oneLine = !text.slice(values[0].start, last).includes('\n');
  const plainGaps = values.every((v, i) => i === 0 || /^\s*,\s*$/.test(text.slice(values[i - 1].end, v.start)));
  if (options.maxLineLength <= 0 || !oneLine || !plainGaps) return edits;

  const width = (s: string): number => widthOf(s, options);
  // a continuation line, one level deeper for the parenthesis of the call (`sql-formatting.md` §4.6)
  const indent = /^[ \t]*/.exec(text.slice(lineStart))![0] + options.indentUnit.repeat(2);
  let column = width(text.slice(lineStart, values[0].start));
  values.forEach((v, i) => {
    // what stays on the line of the value: its `,`, or the `)` and `;` that end the call
    const tail = i + 1 < values.length ? ',' : /^\s*\)?\s*;?/.exec(text.slice(last))![0].trimEnd();
    const piece = width(names[i] + text.slice(v.start, v.end) + tail);
    const from = i === 0 ? v.start : values[i - 1].end + text.slice(values[i - 1].end).indexOf(',') + 1;
    const gap = v.start - from;
    if (i > 0 && column + gap + piece > options.maxLineLength) {
      edits[i] = { start: from, end: v.start, newText: options.eol + indent + names[i] };
      column = width(indent) + piece;
    } else column += gap + piece;
  });
  return edits;
}

/**
 * The actions for the cursor or selection `[start, end)` (§16.1): a QuickFix for each range of `diagnosed` (the
 * `HANA-PERF-018` diagnostics of the request), then the refactor of the call at the cursor when no QuickFix changes it.
 * `kinds`: the kinds the request accepts.
 */
export function nameArgumentsActions(
  text: string,
  start: number,
  end: number,
  diagnosed: readonly SqlScriptSpan[],
  kinds: { readonly quickfix: boolean; readonly refactor: boolean },
  options: NamedArgumentsOptions
): NamedArgumentsAction[] {
  if (!text.includes('(')) return [];
  const table = sqlScriptSymbolsOf(text);
  const callees = calleesOf(table, options.source);
  // the procedure of a top-level call is always one of the index
  const calls = [...table.calls, ...(options.script && options.source ? scriptCalls(table) : [])];
  const actions: NamedArgumentsAction[] = [];
  const add = (call: SqlScriptCall | undefined, rest: Pick<NamedArgumentsAction, 'kind' | 'diagnostic'>): boolean => {
    const parameters = call && boundParameters(call, callees);
    if (!parameters) return false;
    actions.push({ title: NAME_ARGUMENTS_TITLE, edits: layout(text, call, parameters, options), ...rest });
    return true;
  };

  const fixed = new Set<SqlScriptCall>();
  if (kinds.quickfix) {
    diagnosed.forEach((d, diagnostic) => {
      // the diagnostic covers the procedure's name
      const call = calls.find((c) => d.start <= c.nameStart && c.nameEnd === d.end);
      if (call && !fixed.has(call) && add(call, { kind: 'quickfix', diagnostic })) fixed.add(call);
    });
  }
  if (kinds.refactor) {
    const code = table.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
    const call = calls.find((c) => {
      if (c.args.length === 0) return false;
      const span = spanOf(c, code);
      return span.start <= start && end <= span.end;
    });
    if (call && !fixed.has(call)) add(call, { kind: 'refactor' });
  }
  return actions;
}
