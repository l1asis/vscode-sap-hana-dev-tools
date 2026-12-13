/**
 * Hover cards for SQLScript local symbols `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`, on top of
 * {@link resolveSqlScriptSymbols}: the declaration (mode, type, `CONSTANT`, value), the ambiguous-occurrence
 * note, and the last write above the hovered name.
 *
 * Spec: `docs/specs/diagnostics/sql-intellisense.md` §8.8. Pure, no `vscode` import.
 */
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import {
  type SqlScriptOccurrence,
  type SqlScriptSpan,
  type SqlScriptSymbol,
  type SqlScriptSymbolTable,
} from './sqlscript-symbols';

export interface SqlScriptHover {
  readonly markdown: string;
  readonly start: number;
  readonly end: number;
}

const MAX_PART = 80;

/** Source text of `span`, whitespace runs collapsed, cut to {@link MAX_PART} characters (§8.8). */
function part(text: string, span: SqlScriptSpan | undefined): string {
  if (!span) return '';
  const flat = text.slice(span.start, span.end).replace(/\s+/g, ' ').trim();
  return flat.length > MAX_PART ? `${flat.slice(0, MAX_PART - 1)}…` : flat;
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** The code line of the card (§8.8 table). */
function signature(text: string, symbol: SqlScriptSymbol): string {
  const d = symbol.detail;
  const name = text.slice(symbol.start, symbol.end);
  const join = (...xs: string[]): string => xs.filter((x) => x).join(' ');
  const init = d.initializer ? `${d.initializer.operator.toUpperCase() === 'DEFAULT' ? 'DEFAULT' : d.initializer.operator} ${part(text, d.initializer.value)}` : '';
  switch (symbol.kind) {
    case 'parameter':
      return join(`(${d.mode ?? 'IN'})`, `:${name}`, part(text, d.type), init);
    case 'header-declaration':
    case 'variable':
      return join('(DECLARE)', `:${name}`, d.constant ? 'CONSTANT' : '', part(text, d.type), init);
    case 'cursor':
      return join('(CURSOR)', name, part(text, d.type), d.definition ? `FOR ${part(text, d.definition)}` : '');
    case 'cursor-parameter':
      return join('(CURSOR PARAMETER)', `:${name}`, part(text, d.type));
    case 'condition':
      return join('(CONDITION)', name, d.definition ? `FOR ${part(text, d.definition)}` : '');
    case 'loop-variable':
      return join('(FOR)', `:${name}`, part(text, d.definition));
    case 'table-variable':
      return d.boundByCall || !d.definition ? join('(TABLE VARIABLE)', `:${name}`) : join('(TABLE VARIABLE)', `:${name}`, '=', part(text, d.definition));
    case 'transition':
      return join(`(${d.transition!.records} ${d.transition!.shape})`, `:${name}`, 'ON', part(text, d.transition!.table));
    case 'library-variable':
      return join(`(${join(d.access ?? '', 'VARIABLE')})`, `:${name}`, d.constant ? 'CONSTANT' : '', part(text, d.type), init);
  }
}

const VIA_TEXT: Readonly<Record<string, string>> = {
  'SELECT ... INTO': '`SELECT ... INTO`',
  'FETCH ... INTO': '`FETCH ... INTO`',
  'EXEC ... INTO': '`EXEC ... INTO`',
  CALL: 'an argument of `CALL`',
  'EXEC ... USING': 'an argument of `EXEC ... USING`',
  FOR: 'the `FOR` loop',
};

/** The §8.8 "last write above" line, or `''`. */
function lastWrite(table: SqlScriptSymbolTable, occ: SqlScriptOccurrence): string {
  const symbol = occ.symbol;
  if (symbol.detail.constant) return '';
  // Another member routine that writes a library variable is not "above" this one: the members run in any order.
  const from = table.routines.find((r) => r.start <= occ.start && occ.start < r.end)?.start ?? 0;
  let last: SqlScriptOccurrence | undefined;
  for (const o of table.occurrences) {
    if (o.start >= occ.tokenStart) break;
    if (o.start < from) continue;
    // A write counts once its statement is complete: `lv = :lv + 1` reads the value from before.
    if (o.symbol === symbol && o.kind === 'definite' && o.access === 'write' && (o.effectiveAt ?? o.end) <= occ.tokenStart) last = o;
  }
  if (!last || last.declaration) return '';
  const line = lineOf(table.text, last.start);
  if (last.statement) return `Last assignment above, line ${line}: \`${part(table.text, last.statement)}\``;
  const what = last.via ? VIA_TEXT[last.via] : last.row === 3 ? 'a table variable operation' : '';
  return what ? `Last write above, line ${line}: ${what}` : '';
}

/**
 * `true` inside a routine the resolver read: there, a name that is no occurrence has no variable card, and the
 * text-before-the-cursor fallback of §8.8 does not apply.
 */
export function isInSqlScriptRoutine(text: string, offset: number): boolean {
  return sqlScriptSymbolsOf(text).routines.some((r) => offset >= r.start && offset <= r.end);
}

/** Hover for the resolver occurrence under `offset` (§8.8), or `null` (no occurrence, or a string placeholder). */
export function getSqlScriptSymbolHover(text: string, offset: number): SqlScriptHover | null {
  const table = sqlScriptSymbolsOf(text);
  const occ = table.occurrences.find((o) => offset >= o.tokenStart && offset <= o.end);
  if (!occ || occ.kind === 'string') return null;
  const symbol = occ.symbol;
  const lines: string[] = [];
  if (symbol.kind === 'table-variable' && symbol.detail.boundByCall && symbol.detail.definition) {
    lines.push(`Bound by \`${part(text, symbol.detail.definition)}\` at line ${lineOf(text, symbol.detail.definition.start)}.`);
  }
  if (occ.kind === 'ambiguous') {
    const name = text.slice(occ.start, occ.end);
    lines.push(`In a SQL statement a column named \`${name}\` takes precedence. Write \`:${name}\` to read the variable.`);
  }
  const write = lastWrite(table, occ);
  if (write) lines.push(write);
  const markdown = [`\`\`\`sql\n${signature(text, symbol)}\n\`\`\``, ...lines].join('\n\n');
  return { markdown, start: occ.tokenStart, end: occ.end };
}
