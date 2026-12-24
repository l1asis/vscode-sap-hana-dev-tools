/**
 * Rename, Find All References, Go to Definition and Document Highlight for SQLScript local symbols
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`, on top of {@link resolveSqlScriptSymbols}.
 *
 * Spec: `docs/specs/diagnostics/sql-intellisense.md` §8.1, §8.4. Offsets in, offsets and messages out: the
 * `vscode` providers in `src/sql/providers.ts` only map them to ranges. No `vscode` import.
 */
import { FUNCTIONS, KEYWORDS, RESERVED, TYPES } from '../formatter/keywords';
import { type Token } from '../formatter/tokenizer';
import {
  isInResolvedRoutine,
  outermostRoutine,
  resolveSqlScriptSymbols,
  type SqlScriptOccurrence,
  type SqlScriptSymbol,
  type SqlScriptSymbolTable,
} from './sqlscript-symbols';

export interface SqlScriptRange {
  readonly start: number;
  readonly end: number;
}

export type SqlScriptPrepareResult =
  | { readonly start: number; readonly end: number; readonly placeholder: string }
  | { readonly error: string };

export interface SqlScriptRenameEdit {
  readonly start: number;
  readonly end: number;
  readonly newText: string;
  /** Set for an edit that needs confirmation in the Refactor Preview: its annotation label (§8.4). */
  readonly confirmation?: string;
}

export type SqlScriptRenameResult = { readonly edits: readonly SqlScriptRenameEdit[] } | { readonly error: string };

export interface SqlScriptHighlight extends SqlScriptRange {
  readonly kind: 'read' | 'write';
}

export const RENAME_MESSAGES = {
  ambiguous: (name: string): string => `'${name}' is read as a column here. Write ':${name}' to refer to the variable, then rename it.`,
  column: "Row fields, and columns that no file of the workspace defines, can't be renamed.",
  object: 'Renaming database objects needs the workspace index.',
  element: "This element can't be renamed.",
  undeclared: (name: string): string => `No declaration of '${name}' is visible here.`,
  invalid: (text: string): string => `'${text}' is not a valid SQLScript identifier. Put it in double quotes.`,
  sameBlock: (name: string): string => `'${name}' is already declared in this block.`,
  innerHides: (name: string, line: number): string => `'${name}' is declared in an inner block and would hide the renamed symbol at line ${line}.`,
  hidesOuter: (name: string, line: number): string => `The renamed symbol would hide '${name}' at line ${line}.`,
  loopVariable: (name: string, line: number): string => `The loop variable '${name}' at line ${line} would become the renamed variable.`,
  misread: (name: string, line: number): string => `'${name}' would change how line ${line} is read.`,
} as const;

const LABELS = {
  ambiguous: "May be a column with the same name (no ':' prefix)",
  string: 'Dynamic SQL placeholder',
  parameter: (old: string): string => `Changes the routine signature: callers that pass '${old} =>' are not updated`,
  libraryVariable: (old: string): string => `Changes the public members of the library: references '<library>:${old}' are not updated`,
} as const;

/** The tables of the last texts, the last used at the end (workspace-index.md §5). */
const cache: SqlScriptSymbolTable[] = [];
const CACHE_SIZE = 4;

/** The symbol table of `text`, reused while one of the last four texts is unchanged. */
export function sqlScriptSymbolsOf(text: string): SqlScriptSymbolTable {
  const at = cache.findIndex((t) => t.text === text);
  const table = at >= 0 ? cache.splice(at, 1)[0] : resolveSqlScriptSymbols(text);
  cache.push(table);
  if (cache.length > CACHE_SIZE) cache.shift();
  return table;
}

/** The occurrence under `offset` (the `:` prefix and the end of the name included). */
function occurrenceAt(table: SqlScriptSymbolTable, offset: number): SqlScriptOccurrence | undefined {
  return table.occurrences.find((o) => offset >= o.tokenStart && offset <= o.end);
}

/** The token under `offset`, preferring a name when the offset sits between two tokens. */
function tokenAt(tokens: readonly Token[], offset: number): { tok: Token; index: number } | undefined {
  let hit: { tok: Token; index: number } | undefined;
  for (let index = 0; index < tokens.length; index++) {
    const tok = tokens[index];
    if (tok.start > offset) break;
    if (offset > tok.end) continue;
    const named = tok.type === 'word' || tok.type === 'qident' || tok.type === 'var';
    if (!hit || named) hit = { tok, index };
  }
  return hit;
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** The name as written, without the `:` prefix and the double quotes. */
function writtenName(tok: Token): string {
  if (tok.type === 'var') return tok.text.slice(1);
  if (tok.type === 'qident') return tok.text.replace(/^"|"$/g, '').replace(/""/g, '"');
  return tok.text;
}

/** Why the name under the cursor can't be renamed, when it is not an occurrence (§8.4). */
function refusal(table: SqlScriptSymbolTable, offset: number): string {
  const hit = tokenAt(table.tokens, offset);
  if (!hit) return RENAME_MESSAGES.element;
  const { tok, index } = hit;
  if (tok.type === 'punct' && tok.text === ':' && table.tokens[index + 1]?.type === 'qident' && table.tokens[index + 1].start === tok.end) {
    return refusal(table, tok.end);
  }
  if (tok.type !== 'word' && tok.type !== 'qident' && tok.type !== 'var') return RENAME_MESSAGES.element;
  const role = table.roles.get(tok.start);
  if (role === 'column') return RENAME_MESSAGES.column;
  if (role === 'object') return RENAME_MESSAGES.object;
  let p = index - 1;
  while (p >= 0 && (table.tokens[p].type === 'lineComment' || table.tokens[p].type === 'blockComment')) p--;
  if (table.tokens[p]?.text === '.' && tok.type !== 'var') return RENAME_MESSAGES.column;
  if (tok.type === 'word') {
    const u = tok.text.toUpperCase();
    if (RESERVED.has(u) || TYPES.has(u) || FUNCTIONS.has(u) || KEYWORDS.has(u)) return RENAME_MESSAGES.element;
  }
  return RENAME_MESSAGES.undeclared(writtenName(tok));
}

/**
 * The definite occurrence under `offset`, or why there is none: `null` outside every routine body and off the
 * declaration of a library variable (§8.1), a refusal message elsewhere.
 */
function definiteAt(table: SqlScriptSymbolTable, offset: number): SqlScriptOccurrence | { error: string } | null {
  const occ = occurrenceAt(table, offset);
  if (!occ && !isInResolvedRoutine(table, offset)) return null;
  if (occ?.kind === 'definite') return occ;
  if (occ?.kind === 'ambiguous') return { error: RENAME_MESSAGES.ambiguous(table.text.slice(occ.nameStart, occ.nameEnd)) };
  if (occ?.kind === 'string') return { error: RENAME_MESSAGES.element };
  return { error: refusal(table, offset) };
}

/** `prepareRename` (§8.4): the name's range without `:` and double quotes, and its text as the placeholder. */
export function prepareSqlScriptRename(text: string, offset: number): SqlScriptPrepareResult | null {
  const table = sqlScriptSymbolsOf(text);
  const occ = definiteAt(table, offset);
  if (!occ || 'error' in occ) return occ;
  return { start: occ.nameStart, end: occ.nameEnd, placeholder: text.slice(occ.nameStart, occ.nameEnd).replace(/""/g, '"') };
}

/** The new name as written in the code and normalized (§8.4 new name), or `null` when it is not an identifier. */
export function parseNewName(newName: string): { written: string; name: string } | null {
  if (/^[A-Za-z_][A-Za-z0-9_#$]*$/.test(newName)) {
    return RESERVED.has(newName.toUpperCase()) ? null : { written: newName, name: newName.toUpperCase() };
  }
  if (/^"(?:[^"]|"")+"$/.test(newName)) return { written: newName, name: newName.slice(1, -1).replace(/""/g, '"') };
  return null;
}

/**
 * `callers`: the caller updates the references from outside the text (§8.10): the calls that pass a parameter by name
 * and the `<library>:<variable>` of a library variable, so their declarations need no confirmation.
 */
export interface SqlScriptRenameOptions {
  readonly callers?: boolean;
  /** Always resolve the whole text again, for the tests that compare the check of one routine with it (§8.6). */
  readonly wholeText?: boolean;
}

/** Edits that rename `symbol` to `written` (§8.4 edits). */
function renameEdits(table: SqlScriptSymbolTable, symbol: SqlScriptSymbol, written: string, options: SqlScriptRenameOptions): SqlScriptRenameEdit[] {
  const oldName = table.text.slice(symbol.nameStart, symbol.nameEnd);
  const edits: SqlScriptRenameEdit[] = [];
  for (const o of table.occurrences) {
    if (o.symbol !== symbol) continue;
    if (o.kind === 'string') {
      edits.push({ start: o.start, end: o.end, newText: written.replace(/'/g, "''"), confirmation: LABELS.string });
    } else if (o.kind === 'ambiguous') {
      edits.push({ start: o.start, end: o.end, newText: written, confirmation: LABELS.ambiguous });
    } else if (o.declaration && symbol.kind === 'parameter' && symbol.routine.kind !== 'sql-function' && !(options.callers && symbol.detail.mode !== 'RETURNS')) {
      edits.push({ start: o.start, end: o.end, newText: written, confirmation: LABELS.parameter(oldName) });
    } else if (o.declaration && symbol.detail.access === 'PUBLIC' && !options.callers) {
      edits.push({ start: o.start, end: o.end, newText: written, confirmation: LABELS.libraryVariable(oldName) });
    } else {
      edits.push({ start: o.start, end: o.end, newText: written });
    }
  }
  return edits;
}

function applyEdits(text: string, edits: readonly SqlScriptRenameEdit[]): string {
  let out = '';
  let last = 0;
  for (const e of [...edits].sort((a, b) => a.start - b.start)) {
    out += text.slice(last, e.start) + e.newText;
    last = e.end;
  }
  return out + text.slice(last);
}

/** Maps an offset of the old text to the renamed text. */
function shifter(edits: readonly SqlScriptRenameEdit[]): (offset: number) => number {
  const sorted = [...edits].sort((a, b) => a.start - b.start);
  return (offset) => {
    let delta = 0;
    for (const e of sorted) {
      if (e.start >= offset) break;
      delta += e.newText.length - (e.end - e.start);
    }
    return offset + delta;
  };
}

/** A routine that reads the same on its own as in its text (§8.6). */
interface RoutineText {
  /** The routine's own symbol table. */
  readonly table: SqlScriptSymbolTable;
  /** Where the routine starts in the whole text, and the number of lines before that line. */
  readonly start: number;
  readonly linesBefore: number;
}

/** The routines of a symbol table that were read on their own, by their start; `null`: only the whole text will do. */
const routineTexts = new WeakMap<SqlScriptSymbolTable, Map<number, RoutineText | null>>();

/** `true` when the first routine of `table` is its whole text. */
function isOneRoutine(table: SqlScriptSymbolTable): boolean {
  const routine = table.routines[0] ?? table.sqlFunctions[0];
  return routine !== undefined && routine.start === 0 && routine.end === table.text.length;
}

/** The outermost routine of `symbol` on its own; `null` when it reads differently there, as a library member may. */
function routineTextOf(table: SqlScriptSymbolTable, symbol: SqlScriptSymbol): RoutineText | null {
  const { start, end, inLibrary, kind } = outermostRoutine(table, symbol.routine);
  if (inLibrary || kind === 'library') return null;
  let known = routineTexts.get(table);
  if (!known) routineTexts.set(table, (known = new Map<number, RoutineText | null>()));
  const cached = known.get(start);
  if (cached !== undefined) return cached;
  const own = resolveSqlScriptSymbols(table.text.slice(start, end));
  const inText = table.occurrences.filter((o) => o.start >= start && o.end <= end);
  const same =
    isOneRoutine(own) &&
    own.occurrences.length === inText.length &&
    own.occurrences.every((o, i) => {
      const t = inText[i];
      return o.start + start === t.start && o.end + start === t.end && o.kind === t.kind && o.symbol.start + start === t.symbol.start;
    });
  const result = same ? { table: own, start, linesBefore: lineOf(table.text, start) - 1 } : null;
  known.set(start, result);
  return result;
}

/**
 * Resolves the renamed text again and refuses the rename when any occurrence binds to a different symbol than
 * before (§8.4 conflicts). Returns the message of the first conflict by row, then by line, or `null`.
 *
 * A symbol is only visible in its routine, and no new name moves the end of the routine: the words that open or close
 * a block are reserved. So the routine alone is resolved where it reads the same without the text around it (§8.6).
 */
function conflict(table: SqlScriptSymbolTable, symbol: SqlScriptSymbol, edits: readonly SqlScriptRenameEdit[], written: string, wholeText = false): string | null {
  const routine = wholeText ? null : routineTextOf(table, symbol);
  const own = routine?.table.symbols.find((s) => s.start + routine.start === symbol.start);
  if (routine && own) {
    const ownEdits = edits.map((e) => ({ ...e, start: e.start - routine.start, end: e.end - routine.start }));
    const after = resolveSqlScriptSymbols(applyEdits(routine.table.text, ownEdits));
    if (isOneRoutine(after)) return changedOccurrence(routine.table, after, own, ownEdits, written, routine.linesBefore);
  }
  return changedOccurrence(table, resolveSqlScriptSymbols(applyEdits(table.text, edits)), symbol, edits, written, 0);
}

/** The message of the first conflict between `table` and `after`, the same text with `edits`; lines count from `linesBefore`. */
function changedOccurrence(
  table: SqlScriptSymbolTable,
  after: SqlScriptSymbolTable,
  symbol: SqlScriptSymbol,
  edits: readonly SqlScriptRenameEdit[],
  written: string,
  linesBefore: number
): string | null {
  const shift = shifter(edits);
  const keyOld = (s: SqlScriptSymbol): number => shift(s.start);
  const newAt = new Map<number, SqlScriptOccurrence>();
  for (const o of after.occurrences) if (o.kind !== 'string') newAt.set(o.start, o);
  const renamedKey = keyOld(symbol);

  const found: Array<{ rank: number; line: number; message: string }> = [];
  const report = (rank: number, offset: number, message: (name: string, line: number) => string): void => {
    const line = linesBefore + lineOf(table.text, offset);
    found.push({ rank, line, message: message(written, line) });
  };

  const oldStarts = new Set<number>();
  for (const o of table.occurrences) {
    if (o.kind === 'string') continue;
    const at = shift(o.start);
    oldStarts.add(at);
    const n = newAt.get(at);
    const oldKey = keyOld(o.symbol);
    const newKey = n ? n.symbol.start : -1;
    if (oldKey === newKey) continue;
    if (o.declaration && o.symbol.kind === 'loop-variable' && newKey === renamedKey) report(1, o.start, RENAME_MESSAGES.loopVariable);
    else if (o.symbol === symbol && n) report(2, o.start, RENAME_MESSAGES.innerHides);
    else if (o.symbol === symbol || (!n && o.kind === 'definite')) report(4, o.start, RENAME_MESSAGES.misread);
    else if (newKey === renamedKey) report(3, o.start, RENAME_MESSAGES.hidesOuter);
    else if (o.kind === 'definite') report(4, o.start, RENAME_MESSAGES.misread);
  }
  // A name that resolved to nothing and now names the renamed symbol (`:lv_new` read before it existed).
  for (const n of after.occurrences) {
    if (n.kind !== 'definite' || oldStarts.has(n.start) || n.symbol.start !== renamedKey) continue;
    report(3, backOffset(edits, n.start), RENAME_MESSAGES.hidesOuter);
  }
  if (found.length === 0) return null;
  found.sort((a, b) => a.rank - b.rank || a.line - b.line);
  return found[0].message;
}

/** Maps an offset of the renamed text back to the old text (outside the edited ranges). */
function backOffset(edits: readonly SqlScriptRenameEdit[], offset: number): number {
  let delta = 0;
  for (const e of [...edits].sort((a, b) => a.start - b.start)) {
    const newStart = e.start + delta;
    if (newStart >= offset) break;
    delta += e.newText.length - (e.end - e.start);
  }
  return offset - delta;
}

/**
 * Rename edits for the symbol under `offset` (§8.4): `null` outside every routine body, an error message for a
 * refusal, an invalid new name or a conflict.
 */
export function renameSqlScriptSymbol(text: string, offset: number, newName: string, options: SqlScriptRenameOptions = {}): SqlScriptRenameResult | null {
  const table = sqlScriptSymbolsOf(text);
  const occ = definiteAt(table, offset);
  if (!occ || 'error' in occ) return occ;
  const parsed = parseNewName(newName);
  if (!parsed) return { error: RENAME_MESSAGES.invalid(newName) };
  const symbol = occ.symbol;
  if (parsed.name !== symbol.name) {
    const clash = table.symbols.some((s) => s !== symbol && s.scope === symbol.scope && s.name === parsed.name);
    if (clash) return { error: RENAME_MESSAGES.sameBlock(parsed.written) };
  }
  const edits = renameEdits(table, symbol, parsed.written, options);
  const message = conflict(table, symbol, edits, parsed.written, options.wholeText);
  return message ? { error: message } : { edits };
}

/** The definite occurrence under `offset`, or `undefined` (outside a body, or not a definite occurrence). */
function symbolUnder(text: string, offset: number): { table: SqlScriptSymbolTable; occ: SqlScriptOccurrence } | undefined {
  const table = sqlScriptSymbolsOf(text);
  const occ = definiteAt(table, offset);
  return occ && !('error' in occ) ? { table, occ } : undefined;
}

/** The parameter of a procedure or function under `offset`, which callers may pass by name (§8.10). */
export function sqlScriptParameterAt(text: string, offset: number): SqlScriptSymbol | undefined {
  const symbol = symbolUnder(text, offset)?.occ.symbol;
  const callable = symbol?.routine.kind === 'procedure' || symbol?.routine.kind === 'function';
  return callable && symbol?.kind === 'parameter' && symbol.detail.mode !== 'RETURNS' ? symbol : undefined;
}

/** The occurrence of a library variable under `offset`, which other files read as `<library>:<variable>` (§8.10). */
export function sqlScriptLibraryVariableAt(text: string, offset: number): SqlScriptOccurrence | undefined {
  const occ = symbolUnder(text, offset)?.occ;
  return occ?.symbol.kind === 'library-variable' ? occ : undefined;
}

/** Find All References (§8.1): the definite occurrences, with the declaration when `includeDeclaration`. */
export function findSqlScriptReferences(text: string, offset: number, includeDeclaration: boolean): SqlScriptRange[] {
  const hit = symbolUnder(text, offset);
  if (!hit) return [];
  return hit.table.occurrences
    .filter((o) => o.symbol === hit.occ.symbol && o.kind === 'definite' && (includeDeclaration || !o.declaration))
    .map((o) => ({ start: o.start, end: o.end }));
}

/** Go to Definition (§8.1): the declaring name token. */
export function findSqlScriptDefinition(text: string, offset: number): SqlScriptRange | null {
  const hit = symbolUnder(text, offset);
  return hit ? { start: hit.occ.symbol.start, end: hit.occ.symbol.end } : null;
}

/** Document Highlight (§8.1): the definite occurrences, `write` or `read` as in §8.3. */
export function findSqlScriptHighlights(text: string, offset: number): SqlScriptHighlight[] {
  const hit = symbolUnder(text, offset);
  if (!hit) return [];
  return hit.table.occurrences
    .filter((o) => o.symbol === hit.occ.symbol && o.kind === 'definite')
    .map((o) => ({ start: o.start, end: o.end, kind: o.access === 'write' ? 'write' : 'read' }));
}
