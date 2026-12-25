/**
 * What the body of a procedure, function or library reads, writes and calls, for the workspace schema index `[XSC]`
 * `[XSA]` `[HDI]` `[CLOUD]` (docs/specs/diagnostics/workspace-index.md §2.14). The names come from the reader of
 * object positions (`sql-names.ts`), as those of Find All References and the Call Hierarchy. The variables need no resolver: `:` or their place
 * tells them apart, and resolving every routine of a workspace would take most of the time.
 * Pure TypeScript, no VS Code dependency.
 */
import { KEYWORDS, RESERVED, TYPES } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { unescapeSqlLiterals } from './embedded-sql';
import { SYS_FUNCTIONS } from './function-signatures';
import { COLUMN_SLOT_PREV, COMPOUND_BOUNDARY_PREV_WORDS, PREDICATE_SLOT_PREV, SPECIAL_CALL_NAMES } from './keyword-sets';
import { normalizeNamePart, type IndexedRelation, type ObjectReference, type RoutineRelationKind } from './schema-index';
import { closeOf, codeTokens, isName, libraryMember, readName, splitTop, tokText, up } from './schema-tokens';
import { inOwnQuery, readSqlNames, type SqlNames, type SqlObjectName } from './sql-names';
import { sqlCodeTokens } from './sqlscript-symbols';
import { execStatements, staticStringLiterals } from './string-literals';

/** The index of the first token of `code` that starts at `offset` or after it. */
function tokenAt(code: readonly Token[], offset: number): number {
  let low = 0;
  let high = code.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (code[mid].start < offset) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** The routine whose body is read. */
export interface RoutineBody {
  readonly text: string;
  /** The tokens of `text` without comments. */
  readonly code: readonly Token[];
  /** The body in SQLScript with the declarations before its `BEGIN`, by offsets; absent for a routine without one. */
  readonly body?: { readonly start: number; readonly end: number };
  /** The table types and tables that the parameters and the returned table name, as tokens of `text`. */
  readonly types: readonly (readonly Token[])[];
  /** For a library: its name and those of its members, normalized. */
  readonly library?: { readonly ref: ObjectReference; readonly members: ReadonlySet<string> };
}

export interface RoutineUses {
  /** Each target once per kind, at its first place, in text order. */
  readonly relations: readonly IndexedRelation[];
  /** A statement of the body runs SQL that it builds at run time. */
  readonly dynamicSql: boolean;
}

/** Where the tokens of a reader lie in the file: the file itself, or a string literal in it. */
interface Place {
  start(offset: number): number;
  end(offset: number): number;
}

const FILE: Place = { start: (i) => i, end: (i) => i };

/** A name as its place writes it. */
interface Written {
  readonly ref: ObjectReference;
  readonly text: string;
}

/** The kinds at one place, in the order in which they are listed. */
const ORDER: readonly RoutineRelationKind[] = ['parameter-type', 'reads', 'writes', 'calls', 'uses-sequence'];

/** A statement starts after `t`, or after the options of a block. */
const isStatementEdge = (t: Token | undefined): boolean => !t || t.text === ';' || /^(?:BEGIN|AS|EXECUTION|TRANSACTION)$/.test(up(t));

function writtenName(tokens: readonly Token[]): Written | null {
  const name = readName(tokens, 0);
  return name && { ref: { ...(name.schema !== undefined ? { schema: name.schema } : {}), name: name.full }, text: tokText(tokens, 0, tokens.length) };
}

class UseReader {
  private readonly found = new Map<string, IndexedRelation>();
  dynamicSql = false;

  constructor(private readonly own: RoutineBody['library']) {}

  relations(): IndexedRelation[] {
    const rank = (r: IndexedRelation): number => ORDER.indexOf(r.kind as RoutineRelationKind);
    return [...this.found.values()].sort((a, b) => a.start - b.start || rank(a) - rank(b));
  }

  add(kind: RoutineRelationKind, tokens: readonly Token[], place: Place, name = writtenName(tokens)): void {
    // a name with `#` is a temporary table of the session
    if (!name || name.ref.name.startsWith('#')) return;
    const start = place.start(tokens[0].start);
    const key = JSON.stringify([kind, name.ref.schema, name.ref.name]);
    const before = this.found.get(key);
    if (before && before.start <= start) return;
    this.found.set(key, { kind, target: name.ref, written: name.text, start, end: place.end(tokens[tokens.length - 1].end) });
  }

  /** Reads the statements of `text` between the offsets `from` and `to`. `all`: its tokens without comments. */
  read(text: string, tokens: readonly Token[], from: number, to: number, place: Place): void {
    const all = sqlCodeTokens({ text, tokens });
    const { names, objects } = readSqlNames(all);
    const code = all.slice(tokenAt(all, from), tokenAt(all, to));
    const inBody = objects.filter(({ tokens }) => tokens[0].start >= from && tokens[0].start < to);

    /** The starts of the names that are read: the walk below leaves them out. */
    const known = new Set(inBody.map((o) => o.tokens[0].start));
    for (const object of inBody) {
      const { role, access, tokens } = object;
      const k = tokenAt(code, tokens[0].start);
      if (role === 'procedure') this.call(tokens, place);
      else if (role === 'sequence') this.add('uses-sequence', tokens, place);
      else if (role === 'query') {
        // the name of a `WITH` query is none of an object, except in the query itself
        if (inOwnQuery(code, k)) this.add('reads', tokens, place);
      } else if (access === 'write') this.add('writes', tokens, place, aliasedTable(code, names, inBody, object, k));
      else if (access === 'read') {
        this.add('reads', tokens, place);
        if (role === 'table-function' && !hasPlaceholder(code, k + tokens.length)) this.call(tokens, place);
      }
    }
    this.calls(code, names, known, place);

    for (const { arg, end, built } of execStatements(code)) {
      const literals = built ? null : staticStringLiterals(code, arg, end);
      const sql = literals && unescapeSqlLiterals(text, literals, '');
      if (!sql) this.dynamicSql = true;
      else this.read(sql.sql, codeTokens(sql.sql), 0, sql.sql.length, { start: (i) => place.start(sql.map[i]), end: (i) => place.end(i > 0 ? sql.map[i - 1] + 1 : sql.map[0]) });
    }
  }

  /** The call of the routine that `tokens` name; a member of the library that is read calls nothing else. */
  private call(tokens: readonly Token[], place: Place): void {
    const name = writtenName(tokens);
    if (name && !(name.ref.schema === undefined && this.own?.members.has(name.ref.name))) this.add('calls', tokens, place, name);
  }

  /** The calls that stand in no position of an object. A library may have a name of its own here (`USING <library> AS <alias>;`). */
  private calls(code: readonly Token[], names: SqlNames['names'], known: ReadonlySet<number>, place: Place): void {
    /** Alias -> library; `null` for a built-in one. */
    const libraries = new Map<string, Written | null>();
    for (const { kind, tokens, alias } of calledNames(code, names, known)) {
      if (kind === 'routine') this.call(tokens, place);
      else if (kind === 'member') this.member(tokens, libraries, place);
      else {
        const name = writtenName(tokens);
        libraries.set(alias!, !name || isBuiltIn(name.ref.name) ? null : name);
      }
    }
  }

  private member(library: readonly Token[], libraries: ReadonlyMap<string, Written | null>, place: Place): void {
    const alias = library.length === 1 ? libraries.get(normalizeNamePart(library[0].text)) : undefined;
    const name = alias === undefined ? writtenName(library) : alias;
    if (!name || isBuiltIn(name.ref.name)) return;
    const own = this.own?.ref;
    if (own && name.ref.name === own.name && (name.ref.schema === undefined || name.ref.schema === own.schema)) return;
    this.add('calls', library, place, name);
  }
}

interface CalledName {
  /** `library`: the one of `USING <library> AS <alias>;`. */
  readonly kind: 'routine' | 'member' | 'library';
  /** The name of the routine, or of the library. */
  readonly tokens: readonly Token[];
  readonly alias?: string;
}

/**
 * The calls that stand in no position of an object, in text order: a function in an expression, a procedure without
 * `CALL`, and the members of a library. `known`: the starts of the names in such a position.
 */
function* calledNames(code: readonly Token[], names: SqlNames['names'], known: ReadonlySet<number>): Generator<CalledName> {
  /** The first token of the search options of a `CONTAINS`, and its `)`. */
  let options: { readonly at: number; readonly close: number } | undefined;
  for (let k = 0; k < code.length; k++) {
    if (k === options?.at) k = options.close;
    const t = code[k];
    const word = up(t);
    // `CONTAINS (<columns>, <text>, FUZZY(0.8), WEIGHT(0.5))`: only options after the text
    if (word === 'CONTAINS' && code[k + 1]?.text === '(') {
      const close = closeOf(code, k + 1);
      const third = splitTop(code, k + 2, close)[2];
      if (third) options = { at: third[0], close };
      continue;
    }
    // `@AnalyzerSuppress('...')`, `WITH HINT (RESULT_LAG('hana_sr', 10))`
    const before = code[k - 1];
    if (code[k + 1]?.text === '(' && (before?.text === '@' || (word === 'HINT' && up(before) === 'WITH'))) {
      k = closeOf(code, k + 1);
      continue;
    }
    if (word === 'USING' && isStatementEdge(before)) {
      const name = readName(code, k + 1);
      if (!name || up(code[name.next]) !== 'AS' || !isName(code[name.next + 1])) continue;
      yield { kind: 'library', tokens: code.slice(k + 1, name.next), alias: normalizeNamePart(code[name.next + 1].text) };
      k = name.next + 1;
      continue;
    }
    if (!isName(t) || before?.text === '.') continue;
    const name = readName(code, k)!;
    let last = name.next - 1;
    if (code[last].type === 'sysvar') last--;
    const member = libraryMember(code, k, last, name.next - 1);
    if (member) {
      if (code[member.next]?.text === '(') yield { kind: 'member', tokens: member.library };
      k = member.next - 1;
      continue;
    }
    const role = names.get(code[last].start);
    const isCall =
      code[name.next]?.text === '(' &&
      // `HIERARCHY (SOURCE (SELECT ...))`: a function takes a query only in parentheses of its own
      up(code[name.next + 1]) !== 'SELECT' &&
      !known.has(t.start) &&
      (role === undefined || role === 'object') &&
      startsOperand(code, k) &&
      !isGrammarWord(code, k, last);
    if (isCall) yield { kind: 'routine', tokens: code.slice(k, name.next) };
    k = name.next - 1;
  }
}

/**
 * The offsets at which the names of the functions start that a text calls in its expressions, by the rule of the
 * `calls` relation (§2.14): not the built-in functions, and not what follows `FROM` or `CALL`.
 */
export function expressionCalls(source: { readonly text: string; readonly tokens: readonly Token[] }): ReadonlySet<number> {
  const code = sqlCodeTokens(source);
  const { names, objects } = readSqlNames(code);
  const out = new Set<number>();
  for (const { kind, tokens } of calledNames(code, names, new Set(objects.map((o) => o.tokens[0].start)))) if (kind === 'routine') out.add(tokens[0].start);
  return out;
}

/**
 * An operand, or a statement, can start at the token `k`: after an operator, `(`, `,` and `;`, and after a word that takes one.
 * After any other word or an operand, a name before a `(` is one of the grammar (`GROUPING SETS (`, `'$' COLUMNS (`).
 */
function startsOperand(code: readonly Token[], k: number): boolean {
  const t = code[k - 1];
  if (!t) return true;
  if (t.type !== 'word') return (t.type === 'op' || t.type === 'punct') && t.text !== ')' && t.text !== ']';
  const w = up(t);
  // `USING DEFAULT STORAGE (...)`, `WITH DEFAULT MASK (...)`
  if (w === 'DEFAULT') return !/^(?:USING|WITH)$/.test(up(code[k - 2]));
  return COLUMN_SLOT_PREV.has(w) || PREDICATE_SLOT_PREV.has(w) || COMPOUND_BOUNDARY_PREV_WORDS.has(w) || /^(?:IN|LIMIT|OF|OFFSET|RETURN|REVERSE|TOP|UNTIL)$/.test(w);
}

/** The libraries and table types of the SQLScript run time: `SQLSCRIPT_STRING`, `SQLSCRIPT_SYNC`. */
const isBuiltIn = (name: string): boolean => name.startsWith('SQLSCRIPT_');

/** The name `[k, last]` before a `(` is a word of the grammar or a built-in function, or a spatial function or method. */
function isGrammarWord(code: readonly Token[], k: number, last: number): boolean {
  const w = up(code[last]);
  if (last === k) return RESERVED.has(w) || TYPES.has(w) || KEYWORDS.has(w) || SYS_FUNCTIONS.has(w) || SPECIAL_CALL_NAMES.has(w) || w === 'XMLNAMESPACE' || w.startsWith('ST_') || isBuiltIn(w);
  return w.startsWith('ST_') || (last === k + 2 && normalizeNamePart(code[k].text) === 'SYS' && (SYS_FUNCTIONS.has(w) || isBuiltIn(w)));
}

/** `('PLACEHOLDER' = ('$$P$$', '1'))`, `(PLACEHOLDER."$$P$$" => :p)`: the arguments of a view, which no function takes. */
const hasPlaceholder = (code: readonly Token[], open: number): boolean => /^(?:'PLACEHOLDER'|PLACEHOLDER)$/i.test(code[open + 1]?.text ?? '');

/**
 * The table of the `FROM` clause that the changed table `target` at the token `k` names by its alias (`UPDATE a SET ... FROM
 * orders a`), or `undefined`.
 */
function aliasedTable(code: readonly Token[], names: SqlNames['names'], objects: readonly SqlObjectName[], target: SqlObjectName, k: number): Written | undefined {
  const update = up(code[k - 1]) === 'UPDATE' || (up(code[k - 3]) === 'UPDATE' && up(code[k - 2]) === 'TOP');
  if (!update || target.tokens.length !== 1) return undefined;
  const alias = normalizeNamePart(target.tokens[0].text);
  let depth = 0;
  for (let i = k + 1; i < code.length && depth >= 0 && code[i].text !== ';'; i++) {
    if (code[i].text === '(') depth++;
    else if (code[i].text === ')') depth--;
    else if (depth === 0 && names.get(code[i].start) === 'alias' && normalizeNamePart(code[i].text) === alias) {
      const table = code[up(code[i - 1]) === 'AS' ? i - 2 : i - 1];
      const source = objects.find((o) => o.access === 'read' && o.tokens[o.tokens.length - 1] === table);
      return (source && writtenName(source.tokens)) ?? undefined;
    }
  }
  return undefined;
}

/** The relations of a routine (§2.14). */
export function routineUses(routine: RoutineBody): RoutineUses {
  const reader = new UseReader(routine.library);
  for (const type of routine.types) reader.add('parameter-type', type, FILE);
  const { body } = routine;
  if (body) reader.read(routine.text, routine.code, body.start, body.end, FILE);
  return { relations: reader.relations(), dynamicSql: reader.dynamicSql };
}
