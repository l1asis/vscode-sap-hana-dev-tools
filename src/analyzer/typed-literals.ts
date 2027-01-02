/**
 * `HANA-LINT-428`: a typed literal (`DATE'...'`, `TIME'...'`, `TIMESTAMP'...'`) in an expression of SQLScript, which
 * fails when the routine runs `[XSC]` `[XSA]` `[HDI]`.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §29. Pure TypeScript, no `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import { isDatetimeString } from './datetime-strings';
import { SYS_FUNCTIONS } from './function-signatures';
import { closeOf, isName, up } from './schema-tokens';
import { calleesOf, type CalleeSource } from './sqlscript-callees';
import { inSqlStatement } from './sqlscript-kinds';
import { LiteralChecker } from './sqlscript-literals';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { hasConditionalCompilation, hasSqlScriptBody, type SqlScriptSpan, type SqlScriptSymbolTable } from './sqlscript-symbols';
import type { SqlType } from './sqlscript-types';
import { platformSet, type TargetPlatforms } from './target-platforms';
import type { AnalyzerDiagnostic } from './types';

const RULE = 'HANA-LINT-428';
const TYPED = /^(?:DATE|TIME|TIMESTAMP)$/;
/** Rules that report the same literal as a value of the wrong type. */
const TYPE_RULES = /^HANA-LINT-4(?:08|10|11|12|16|29)$/;
/** What may stand before the `SELECT` of a statement of its own. */
const STATEMENT_BREAK = /^(?:BEGIN|THEN|ELSE|LOOP|DO|EXECUTION)$/;

/** The parts of the text whose expressions SQLScript evaluates (§29.2), without routines with conditional compilation. */
function scriptSpans(table: SqlScriptSymbolTable): { readonly bodies: readonly SqlScriptSpan[]; readonly defaults: readonly SqlScriptSpan[] } {
  const all = [...table.routines, ...table.sqlFunctions];
  const routines = all.filter((r) => !hasConditionalCompilation(table, r));
  const bodies = routines.filter((r) => r.kind !== 'library').map((r) => ({ start: r.bodyStart, end: r.end }));
  // the declarations between `AS` and `BEGIN`, and those of a library
  const defaults = table.symbols
    .filter((s) => (s.kind === 'header-declaration' || s.kind === 'library-variable') && !all.some((r) => !routines.includes(r) && r.start <= s.nameStart && s.nameStart < r.end))
    .flatMap((s) => (s.detail.initializer?.value ? [s.detail.initializer.value] : []));
  return { bodies, defaults };
}

/**
 * The `FROM` of the query `SELECT <list> INTO <variables> FROM DUMMY;` whose `SELECT` stands at `select`, which SAP HANA
 * evaluates as expressions of SQLScript: no other clause, no subquery and no aggregate function; else -1.
 */
function dummyQuery(code: readonly Token[], select: number): number {
  const before = code[select - 1];
  if (up(code[select]) !== 'SELECT' || !before || !(before.text === ';' || STATEMENT_BREAK.test(up(before)))) return -1;
  let into = false;
  for (let j = select + 1; j < code.length && code[j].text !== ';'; j++) {
    const w = up(code[j]);
    if (w === 'SELECT' || SYS_FUNCTIONS.get(w)?.some((f) => f.kind === 'aggregate')) return -1;
    if (code[j].text === '(') {
      const close = closeOf(code, j);
      if (code.slice(j, close).some((t) => up(t) === 'SELECT' || SYS_FUNCTIONS.get(up(t))?.some((f) => f.kind === 'aggregate'))) return -1;
      j = close;
    } else if (w === 'INTO') into = true;
    else if (w === 'FROM') {
      let end = j + 1;
      if (up(code[end]) === 'SYS' && code[end + 1]?.text === '.') end += 2;
      if (up(code[end++]) !== 'DUMMY') return -1;
      if (up(code[end]) === 'AS') end++;
      if (isName(code[end])) end++;
      return into && code[end]?.text === ';' ? j : -1;
    }
  }
  return -1;
}

/** Adds the `HANA-LINT-428` findings of `text` to `out`, which holds those of the type rules. `source`: the workspace schema index. */
export function checkTypedLiterals(text: string, platforms: TargetPlatforms | undefined, out: AnalyzerDiagnostic[], source?: CalleeSource): void {
  const targets = platformSet(platforms);
  const table = sqlScriptSymbolsOf(text);
  if (!hasSqlScriptBody(table) || targets.every((p) => p === 'cloud')) return;
  const code = table.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const found = code.flatMap((t, k) => (TYPED.test(up(t)) && code[k + 1]?.type === 'string' && code[k + 1].text.startsWith("'") && code[k - 1]?.text !== '.' ? [k] : []));
  if (found.length === 0) return;
  const { bodies, defaults } = scriptSpans(table);
  const reported = out.filter((d) => TYPE_RULES.test(d.ruleId));
  let assigned: ReadonlyMap<number, { readonly type: SqlType | undefined; readonly value: SqlScriptSpan }> | undefined;
  // the query around the literal; the literals come in their order, so each part of the text is read once
  const statements = new Map<number, boolean>();
  let query = { select: -1, from: -1 };
  let read = 0;
  const inDummyQuery = (k: number): boolean => {
    for (; read < k; read++) if (up(code[read]) === 'SELECT') query = { select: read, from: dummyQuery(code, read) };
    return k < query.from;
  };
  for (const k of found) {
    const [word, string] = [code[k], code[k + 1]];
    const { start } = word;
    const { end } = string;
    const inside = (s: SqlScriptSpan): boolean => s.start <= start && end <= s.end;
    if (reported.some(inside)) continue;
    if (!defaults.some(inside) && (!bodies.some(inside) || (inSqlStatement(code, k, statements) && !inDummyQuery(k)))) continue;
    assigned ??= new Map(new LiteralChecker(table, targets, calleesOf(table, source), []).assignedValues().map((a) => [a.value.start, a]));
    const target = assigned.get(start);
    const call = `TO_${up(word)}(${string.text})`;
    // a variable of a date or time type reads the string itself
    const plain = target?.value.end === end && target.type?.kind === 'scalar' && target.type.family === 'datetime' && isDatetimeString(target.type.name ?? '', string.text.slice(1, -1));
    const newText = plain ? string.text : call;
    out.push({
      ruleId: RULE,
      category: 'lint',
      severity: 'error',
      message: `SQLScript does not support the literal ${up(word)}${string.text} in an expression: the routine fails when it runs. Write ${newText}.`,
      start,
      end,
      fixes: [{ title: `Replace with ${newText}`, kind: 'quickfix', isPreferred: true, edits: [{ start, end, newText }] }],
    });
  }
}
