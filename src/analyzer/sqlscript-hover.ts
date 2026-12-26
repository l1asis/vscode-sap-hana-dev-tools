/**
 * Hover cards for SQLScript local symbols `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`, on top of
 * {@link resolveSqlScriptSymbols}: the declaration (mode, type, `CONSTANT`, value), the ambiguous-occurrence
 * note, and the last write above the hovered name.
 *
 * Spec: `docs/specs/diagnostics/sql-intellisense.md` §8.8. Pure, no `vscode` import.
 */
import { sqlBlock } from '../sql/card-text';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import {
  isInResolvedRoutine,
  sqlScriptSymbolsAt,
  type SqlScriptOccurrence,
  type SqlScriptSpan,
  type SqlScriptSymbol,
  type SqlScriptSymbolTable,
} from './sqlscript-symbols';

export interface SqlScriptHover {
  readonly markdown: string;
  readonly start: number;
  readonly end: number;
  /** A bare name in a SQL statement, which may be something else (§8.3 row 10). */
  readonly ambiguous?: true;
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

const join = (...xs: string[]): string => xs.filter((x) => x).join(' ');

/** The word in parentheses that starts the code line of the card: the mode of a parameter, else the kind (§8.8 table). */
function tagOf({ kind, detail }: SqlScriptSymbol): string {
  switch (kind) {
    case 'parameter':
      return detail.mode ?? 'IN';
    case 'header-declaration':
    case 'variable':
      return 'DECLARE';
    case 'cursor':
      return 'CURSOR';
    case 'cursor-parameter':
      return 'CURSOR PARAMETER';
    case 'condition':
      return 'CONDITION';
    case 'loop-variable':
      return 'FOR';
    case 'table-variable':
      return 'TABLE VARIABLE';
    case 'transition':
      return `${detail.transition!.records} ${detail.transition!.shape}`;
    case 'library-variable':
      return join(detail.access ?? '', 'VARIABLE');
  }
}

/** The code line of the card (§8.8 table). */
function signature(text: string, symbol: SqlScriptSymbol): string {
  const d = symbol.detail;
  const name = text.slice(symbol.start, symbol.end);
  const tag = `(${tagOf(symbol)})`;
  const init = d.initializer ? `${d.initializer.operator.toUpperCase() === 'DEFAULT' ? 'DEFAULT' : d.initializer.operator} ${part(text, d.initializer.value)}` : '';
  switch (symbol.kind) {
    case 'parameter':
      return join(tag, `:${name}`, part(text, d.type), init);
    case 'header-declaration':
    case 'variable':
      return join(tag, `:${name}`, d.constant ? 'CONSTANT' : '', part(text, d.type), init);
    case 'cursor':
      return join(tag, name, part(text, d.type), d.definition ? `FOR ${part(text, d.definition)}` : '');
    case 'cursor-parameter':
      return join(tag, `:${name}`, part(text, d.type));
    case 'condition':
      return join(tag, name, d.definition ? `FOR ${part(text, d.definition)}` : '');
    case 'loop-variable':
      return join(tag, `:${name}`, part(text, d.definition));
    case 'table-variable':
      return d.boundByCall || !d.definition ? join(tag, `:${name}`) : join(tag, `:${name}`, '=', part(text, d.definition));
    case 'transition':
      return join(tag, `:${name}`, 'ON', part(text, d.transition!.table));
    case 'library-variable':
      return join(tag, `:${name}`, d.constant ? 'CONSTANT' : '', part(text, d.type), init);
  }
}

/** The code block of the card, and where a `CALL` binds the table variable (§8.8). */
function declarationLines(text: string, symbol: SqlScriptSymbol): string[] {
  const lines = [sqlBlock(signature(text, symbol))];
  if (symbol.kind === 'table-variable' && symbol.detail.boundByCall && symbol.detail.definition) {
    lines.push(`Bound by \`${part(text, symbol.detail.definition)}\` at line ${lineOf(text, symbol.detail.definition.start)}.`);
  }
  return lines;
}

/** A variable that completion offers after `:` (§8.9). */
export interface SqlScriptVariable {
  /** The name as its declaration writes it, double quotes included. */
  readonly name: string;
  /** The mode or kind and the type: `IN INT`, `NEW ROW ON orders`. */
  readonly detail: string;
  readonly markdown: string;
}

/**
 * The variables that can be read with `:` at the reference `[start, end)` (see {@link sqlScriptSymbolsAt}): the visible
 * symbols without conditions, and with cursors only in `ROW LIKE :<cursor>`. `null` where the resolver reads no reference.
 */
export function getSqlScriptVariables(text: string, start: number, end: number): SqlScriptVariable[] | null {
  const visible = sqlScriptSymbolsAt(text, start, end);
  if (!visible) return null;
  const rowLike = /\bROW\s+LIKE\s+$/i.test(text.slice(0, start));
  return visible.symbols
    .filter((s) => s.kind !== 'condition' && (s.kind !== 'cursor' || rowLike))
    .map((s) => {
      const { constant, type, transition } = s.detail;
      return {
        name: visible.text.slice(s.start, s.end),
        detail: join(tagOf(s), constant ? 'CONSTANT' : '', part(visible.text, type), transition ? `ON ${part(visible.text, transition.table)}` : ''),
        markdown: declarationLines(visible.text, s).join('\n\n'),
      };
    });
}

const VIA_TEXT: Readonly<Record<string, string>> = {
  'SELECT ... INTO': '`SELECT ... INTO`',
  'FETCH ... INTO': '`FETCH ... INTO`',
  'EXEC ... INTO': '`EXEC ... INTO`',
  CALL: 'an argument of `CALL`',
  MAP_REDUCE: 'an output of `MAP_REDUCE`',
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
  return isInResolvedRoutine(sqlScriptSymbolsOf(text), offset);
}

/** Hover for the resolver occurrence under `offset` (§8.8), or `null` (no occurrence, or a string placeholder). */
export function getSqlScriptSymbolHover(text: string, offset: number): SqlScriptHover | null {
  const table = sqlScriptSymbolsOf(text);
  const occ = table.occurrences.find((o) => offset >= o.tokenStart && offset <= o.end);
  if (!occ || occ.kind === 'string') return null;
  const symbol = occ.symbol;
  const lines = declarationLines(text, symbol);
  if (occ.kind === 'ambiguous') {
    const name = text.slice(occ.start, occ.end);
    lines.push(`In a SQL statement a column named \`${name}\` takes precedence. Write \`:${name}\` to read the variable.`);
  }
  const write = lastWrite(table, occ);
  if (write) lines.push(write);
  return { markdown: lines.join('\n\n'), start: occ.tokenStart, end: occ.end, ...(occ.kind === 'ambiguous' ? { ambiguous: true } : {}) };
}
