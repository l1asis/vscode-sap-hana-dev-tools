/**
 * Semantic tokens for SQL and SQLScript `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: what the TextMate grammar cannot tell from one
 * line. Local symbols of routines, names of database objects with their kind from the workspace schema index, names
 * that the grammar colours as keywords, and keywords of a phrase that a line break or a comment splits.
 * Pure: no `vscode` import. Spec: docs/specs/grammars/sql-sqlscript.md §3.4.5 – §3.4.7.
 */
import { UNLISTED_TYPES } from '../analyzer/keyword-sets';
import type { IndexedObjectKind, ObjectReference, SchemaIndex } from '../analyzer/schema-index';
import { codeTokens, isName, readName, up } from '../analyzer/schema-tokens';
import { readSqlNames, type SqlNames, type SqlObjectRole } from '../analyzer/sql-names';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import type { SqlScriptSymbol, SqlScriptSymbolTable } from '../analyzer/sqlscript-symbols';
import { RESERVED, TYPES } from '../formatter/keywords';
import { foreignBodySpans, type Token } from '../formatter/tokenizer';
import { CLAUSE_PHRASES, PHRASES_BY_WORD, WORDS_SCOPED_EVERYWHERE } from './clause-phrases';

/** The token types of the extension, in legend order after VS Code's. `package.json` declares them with their scopes. */
export const SQL_OWN_TOKEN_TYPES = [
  'sqlTableVariable',
  'sqlCursor',
  'sqlCondition',
  'sqlTable',
  'sqlView',
  'sqlTableType',
  'sqlFunction',
  'sqlProcedure',
  'sqlLibrary',
  'sqlSequence',
  'sqlObject',
  'sqlRoutine',
  'sqlName',
  'sqlKeyword',
] as const;

/** The token types of VS Code that SQLScript symbols use. */
export const SQL_STANDARD_TOKEN_TYPES = ['parameter', 'variable'] as const;

export const SQL_TOKEN_MODIFIERS = ['declaration', 'readonly', 'modification', 'defaultLibrary'] as const;

export type SqlTokenType = (typeof SQL_OWN_TOKEN_TYPES)[number] | (typeof SQL_STANDARD_TOKEN_TYPES)[number];
export type SqlTokenModifier = (typeof SQL_TOKEN_MODIFIERS)[number];

/** One token on one line, in the units of VS Code positions (UTF-16 code units). */
export interface SqlSemanticToken {
  readonly line: number;
  readonly character: number;
  readonly length: number;
  readonly type: SqlTokenType;
  readonly modifiers: readonly SqlTokenModifier[];
}

/** What a reference to a database object stands for; `system`: an object of the system catalog. */
export interface ResolvedObject {
  readonly kind: IndexedObjectKind;
  readonly system?: boolean;
}

/** Gives the object that a reference names, after synonyms, or `undefined` when it is not known. */
export type ObjectResolver = (ref: ObjectReference) => ResolvedObject | undefined;

/** The objects of the workspace schema index, then those of the system catalog. */
export function indexResolver(index: SchemaIndex): ObjectResolver {
  return (ref) => {
    const object = index.resolve(ref)?.object;
    if (object && object.kind !== 'synonym') return { kind: object.kind };
    // a synonym of a system view, or a name that the index does not hold
    const view = object ? index.synonymView(object) : index.systemView(ref);
    return view && { kind: 'view', system: true };
  };
}

interface Piece {
  readonly start: number;
  readonly end: number;
  readonly type: SqlTokenType;
  readonly modifiers: readonly SqlTokenModifier[];
}

const NO_MODIFIERS: readonly SqlTokenModifier[] = [];

// ---- local symbols (§3.4.5) ------------------------------------------------------------------------------------------

/**
 * `true` when the type that starts at the token `k` is a user-defined one, which is a table type: a delimited or a
 * qualified name, or a word that is no built-in type and starts none (`TABLE (...)`, `ROW (...)`, `AUTO`).
 */
function isNamedType(code: readonly Token[], k: number): boolean {
  const t = code[k];
  if (!isName(t)) return false;
  if (t.type === 'qident' || code[k + 1]?.text === '.') return true;
  const w = up(t);
  return !RESERVED.has(w) && !TYPES.has(w) && !UNLISTED_TYPES.has(w) && !/^(?:TABLE|ROW|LIKE|AUTO|ARRAY)$/.test(w);
}

/** `TABLE (...)`, `TABLE LIKE ...`, or a user-defined type. */
function declaresTable(table: SqlScriptSymbolTable, symbol: SqlScriptSymbol): boolean {
  const { type } = symbol.detail;
  if (!type) return false;
  const text = table.text.slice(type.start, type.end);
  return /^TABLE\b/i.test(text) || isNamedType(codeTokens(text), 0);
}

function symbolType(table: SqlScriptSymbolTable, symbol: SqlScriptSymbol): SqlTokenType {
  switch (symbol.kind) {
    case 'parameter':
    case 'cursor-parameter':
      return 'parameter';
    case 'cursor':
      return 'sqlCursor';
    case 'condition':
      return 'sqlCondition';
    case 'table-variable':
      return 'sqlTableVariable';
    case 'transition':
      return symbol.detail.transition?.shape === 'TABLE' ? 'sqlTableVariable' : 'variable';
    default:
      return declaresTable(table, symbol) ? 'sqlTableVariable' : 'variable';
  }
}

function symbolPieces(table: SqlScriptSymbolTable): Piece[] {
  const types = new Map<SqlScriptSymbol, SqlTokenType>();
  const out: Piece[] = [];
  for (const o of table.occurrences) {
    if (o.kind !== 'definite') continue;
    let type = types.get(o.symbol);
    if (!type) types.set(o.symbol, (type = symbolType(table, o.symbol)));
    const modifiers: SqlTokenModifier[] = [];
    if (o.declaration) modifiers.push('declaration');
    else if (o.access === 'write') modifiers.push('modification');
    if (o.symbol.detail.constant) modifiers.push('readonly');
    out.push({ start: o.tokenStart, end: o.end, type, modifiers });
  }
  return out;
}

// ---- database objects (§3.4.7) ---------------------------------------------------------------------------------------

/** The kinds that a position takes, and the token of a name that the index does not resolve to one of them. */
interface Position {
  readonly kinds: ReadonlySet<IndexedObjectKind>;
  readonly unresolved: SqlTokenType;
}

const POSITIONS: Readonly<Record<SqlObjectRole | 'table-type', Position>> = {
  relation: { kinds: new Set(['table', 'view']), unresolved: 'sqlObject' },
  query: { kinds: new Set(), unresolved: 'sqlObject' },
  // `FROM cv ('PLACEHOLDER' = ...)`: a view with input parameters
  'table-function': { kinds: new Set(['function', 'view', 'table']), unresolved: 'sqlRoutine' },
  procedure: { kinds: new Set(['procedure']), unresolved: 'sqlRoutine' },
  library: { kinds: new Set(['library']), unresolved: 'sqlObject' },
  sequence: { kinds: new Set(['sequence']), unresolved: 'sqlObject' },
  'table-type': { kinds: new Set(['tableType', 'table', 'view']), unresolved: 'sqlObject' },
};

const KIND_TYPES: Readonly<Record<IndexedObjectKind, SqlTokenType>> = {
  table: 'sqlTable',
  view: 'sqlView',
  tableType: 'sqlTableType',
  function: 'sqlFunction',
  procedure: 'sqlProcedure',
  library: 'sqlLibrary',
  sequence: 'sqlSequence',
  // a synonym whose target is not known
  synonym: 'sqlObject',
};

/** The named table types of the declarations in routines: parameters, variables and `RETURNS`. */
export function declaredTableTypes(table: SqlScriptSymbolTable, code: readonly Token[]): (readonly Token[])[] {
  const starts = new Set<number>();
  for (const { detail } of table.symbols) if (detail.type) starts.add(detail.type.start);
  // `RETURNS tt`; not the return parameters of a scalar function (`RETURNS r INT`)
  for (const { returns } of table.routines) {
    const type = returns ? codeTokens(table.text.slice(returns.start, returns.end)) : [];
    if (returns && readName(type, 0)?.next === type.length) starts.add(returns.start);
  }
  const out: (readonly Token[])[] = [];
  for (let k = 0; k < code.length; k++) {
    if (!starts.has(code[k].start)) continue;
    // `TABLE LIKE s.t`, `ROW LIKE s.t`; not `LIKE t.c`, the type of a column
    const like = /^(?:TABLE|ROW)$/.test(up(code[k])) && up(code[k + 1]) === 'LIKE';
    const first = like ? k + 2 : k;
    // a built-in type keeps the grammar's scope
    if (!(like ? isName(code[first]) : isNamedType(code, first)) || /^SQLSCRIPT_/i.test(code[first + 2]?.text ?? '') || /^SQLSCRIPT_/i.test(code[first].text)) continue;
    const name = readName(code, first);
    if (name) out.push(code.slice(first, name.next));
  }
  return out;
}

function objectPiece(tokens: readonly Token[], role: keyof typeof POSITIONS, resolve: ObjectResolver | undefined): Piece {
  const { kinds, unresolved } = POSITIONS[role];
  const name = readName(tokens, 0);
  const found = name && kinds.size > 0 ? resolve?.({ schema: name.schema, name: name.full }) : undefined;
  const known = found && kinds.has(found.kind);
  return {
    start: tokens[0].start,
    end: tokens[tokens.length - 1].end,
    type: known ? KIND_TYPES[found.kind] : unresolved,
    modifiers: known && found.system ? ['defaultLibrary'] : NO_MODIFIERS,
  };
}

// ---- keywords and names (§3.4.6) -------------------------------------------------------------------------------------

/** The most tokens of a phrase before and after a word of it, its context included. */
const PHRASE_REACH = 8;

/** Compares what the grammar makes of a word on its line with its role in the statement. */
class Words {
  constructor(
    private readonly text: string,
    private readonly code: readonly Token[],
    private readonly names: SqlNames['names']
  ) {}

  /** The names that the grammar scopes as keywords, and the keywords that it does not see. */
  pieces(): Piece[] {
    const { code, names } = this;
    const out: Piece[] = [];
    for (let k = 0; k < code.length; k++) {
      // `lib:type`, a variable of a library
      if (code[k].type === 'var' && isName(code[k - 1]) && code[k - 1].end === code[k].start && WORDS_SCOPED_EVERYWHERE.has(code[k].text.slice(1).toUpperCase())) {
        out.push({ start: code[k].start + 1, end: code[k].end, type: 'sqlName', modifiers: NO_MODIFIERS });
      }
      const w = up(code[k]);
      if (!w) continue;
      const role = names.get(code[k].start);
      // the grammar knows the name that a statement defines, and scopes the built-in `SQLSCRIPT_*` objects
      if (role === 'definition' || w.startsWith('SQLSCRIPT_')) continue;
      const phrases = PHRASES_BY_WORD.get(w);
      const type = role ? 'sqlName' : 'sqlKeyword';
      if (role ? WORDS_SCOPED_EVERYWHERE.has(w) || (phrases && this.isPhraseOnLine(phrases, k)) : phrases && this.isSplitPhrase(phrases, k)) {
        out.push({ start: code[k].start, end: code[k].end, type, modifiers: NO_MODIFIERS });
      }
    }
    return out;
  }

  private isPhraseOnLine(phrases: readonly number[], k: number): boolean {
    const [from, to] = this.reach(k, true);
    return this.matches(phrases, k, from, to);
  }

  /** The word `k` is a keyword only once the lines around it are joined. */
  private isSplitPhrase(phrases: readonly number[], k: number): boolean {
    const [from, to] = this.reach(k, false);
    const [lineFrom, lineTo] = this.reach(k, true);
    return (lineFrom !== from || lineTo !== to) && this.matches(phrases, k, from, to) && !this.matches(phrases, k, lineFrom, lineTo);
  }

  /** The tokens around `k` that a phrase may take, in its statement. `line`: only those that the grammar sees with it. */
  private reach(k: number, line: boolean): readonly [number, number] {
    const { code } = this;
    let from = k;
    while (from > 0 && k - from < PHRASE_REACH && code[from - 1].text !== ';' && !(line && this.isBroken(from - 1))) from--;
    let to = k + 1;
    while (to < code.length && to - k <= PHRASE_REACH && code[to - 1].text !== ';' && !(line && this.isBroken(to - 1))) to++;
    return [from, to];
  }

  /** A line break or a comment stands between the tokens `k` and `k` + 1. */
  private isBroken(k: number): boolean {
    const a = this.code[k].end;
    const b = this.code[k + 1].start;
    if (b - a <= 1 && this.text[a] !== '\n') return false;
    return /[^ \t]/.test(this.text.slice(a, b));
  }

  /** One of `phrases` takes the word `k` as a keyword in the tokens `[from, to)`, written on one line. */
  private matches(phrases: readonly number[], k: number, from: number, to: number): boolean {
    const { code } = this;
    let line = '';
    let start = 0;
    for (let i = from; i < to; i++) {
      if (i > from && code[i].start > code[i - 1].end) line += ' ';
      if (i === k) start = line.length;
      // only the quote of a string counts
      line += code[i].type === 'string' ? "''" : code[i].text;
    }
    const end = start + code[k].text.length;
    return phrases.some((id) => {
      const { match, groups } = CLAUSE_PHRASES[id];
      for (const m of line.matchAll(match)) {
        if (groups.some((g) => m.indices?.[g] && m.indices[g][0] <= start && m.indices[g][1] >= end)) return true;
      }
      return false;
    });
  }
}

// ---- tokens ----------------------------------------------------------------------------------------------------------

/**
 * The starts of the words and double-quoted identifiers of `text` that stand in a name position (§3.4.6): those of
 * `sql-names.ts`, the local symbols, and the table types of their declarations.
 */
export function sqlNameStarts(text: string): ReadonlySet<number> {
  const table = sqlScriptSymbolsOf(text);
  const code = sqlCodeTokens(table);
  const starts = new Set(readSqlNames(code).names.keys());
  for (const o of table.occurrences) if (o.kind === 'definite') starts.add(o.start);
  for (const tokens of declaredTableTypes(table, code)) for (const t of tokens) if (t.type !== 'punct') starts.add(t.start);
  return starts;
}

/** The code tokens of `table` outside the bodies of R and GraphScript routines. */
export function sqlCodeTokens(table: SqlScriptSymbolTable): Token[] {
  const { text, tokens } = table;
  const bodies = /\bLANGUAGE\s+(?:R|RLANG|GRAPH)\b/i.test(text) ? foreignBodySpans(text) : [];
  let b = 0;
  return tokens.filter((t) => {
    if (t.type === 'lineComment' || t.type === 'blockComment') return false;
    while (b < bodies.length && bodies[b].end <= t.start) b++;
    return b >= bodies.length || t.start < bodies[b].start;
  });
}

/** One token per line of `piece`, without the white space and comments at its line ends. */
function* byLine(text: string, piece: Piece, lineStarts: readonly number[], line: number): Generator<SqlSemanticToken> {
  for (let s = piece.start; s < piece.end; line++) {
    const next = line + 1 < lineStarts.length ? lineStarts[line + 1] : text.length;
    const from = s + /^\s*/.exec(text.slice(s, Math.min(piece.end, next)))![0].length;
    const part = text.slice(from, Math.min(piece.end, next)).replace(/\s+$/, '');
    if (part) yield { line, character: from - lineStarts[line], length: part.length, type: piece.type, modifiers: piece.modifiers };
    s = next;
  }
}

/**
 * The semantic tokens of `text`, sorted and without overlaps. A word takes the first that applies: a local symbol, a
 * database object, a name that is no keyword, a keyword of a split phrase.
 */
export function sqlSemanticTokens(text: string, resolve?: ObjectResolver): SqlSemanticToken[] {
  const table = sqlScriptSymbolsOf(text);
  const code = sqlCodeTokens(table);
  const { names, objects } = readSqlNames(code);
  const pieces = symbolPieces(table);
  for (const tokens of declaredTableTypes(table, code)) pieces.push(objectPiece(tokens, 'table-type', resolve));
  for (const { tokens, role } of objects) {
    // a comment inside a name leaves one token per part
    const last = tokens[tokens.length - 1];
    const whole = objectPiece(tokens, role, resolve);
    if (!/\/\*|--/.test(text.slice(tokens[0].start, last.end).replace(/"(?:[^"]|"")*"/g, ''))) pieces.push(whole);
    else for (const t of tokens) if (t.type !== 'punct') pieces.push({ ...whole, start: t.start, end: t.end });
  }
  pieces.push(...new Words(text, code, names).pieces());
  // the sort is stable: at one start, the first kind above wins
  pieces.sort((a, b) => a.start - b.start);

  const lineStarts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  const out: SqlSemanticToken[] = [];
  let line = 0;
  let end = 0;
  for (const piece of pieces) {
    if (piece.start < end) continue;
    end = piece.end;
    while (line + 1 < lineStarts.length && lineStarts[line + 1] <= piece.start) line++;
    out.push(...byLine(text, piece, lineStarts, line));
  }
  return out;
}
