/**
 * Local symbols of SQLScript bodies `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: parameters, header declarations,
 * `DECLARE` variables, cursors, cursor parameters, conditions, `FOR` loop variables, implicit table variables, the
 * transition rows and tables of a trigger and the variables of a library, with their nested block scopes and the
 * classified occurrences of each.
 *
 * Spec: `docs/specs/diagnostics/sql-intellisense.md` §8. The resolver feeds Rename, Find All References, Go to
 * Definition and Document Highlight (`src/analyzer/sqlscript-rename.ts`, `src/sql/providers.ts`). It works on
 * the token stream only and has no `vscode` import (`AGENTS.md` §3 rule 5).
 *
 * `HANA-LINT-003` .. `007` keep their own over-counting `countUses` (`performance-rules.md` §4): a resolver
 * that is exact for rename would under-report there.
 */
import { FUNCTIONS, KEYWORDS, RESERVED, TYPES } from '../formatter/keywords';
import { libraryMembers } from '../formatter/library-members';
import { foreignBodySpans, tokenize, type Token } from '../formatter/tokenizer';
import { isScalarFunction, takesKeyword } from './function-signatures';
import { CE_FUNCTIONS, EXPR_INFIX_DIRECT, HEADER_WORDS, SQL_STATEMENT_STARTERS, SQLSCRIPT_STATEMENT_STARTERS, TABLE_FUNCTIONS, TABLE_VARIABLE_METHODS } from './keyword-sets';
import { withoutMacroLines } from './macro-branches';
import { parseRoutineHeader, type HeaderTransition, type ParsedRoutineHeader } from './sql-header';
import { endKindWord, isGeneratedRowEnd } from './sql-lexical';
import { isEndLabelAt, isLabelAt, sqlFunctionBlocks, type SqlFunctionBlock } from './sql-statements';

export type SqlScriptSymbolKind =
  | 'parameter'
  | 'header-declaration'
  | 'variable'
  | 'cursor'
  | 'cursor-parameter'
  | 'condition'
  | 'loop-variable'
  | 'table-variable'
  | 'transition'
  | 'library-variable';

export interface SqlScriptScope {
  readonly id: number;
  /** Offsets of the text the scope covers. */
  readonly start: number;
  readonly end: number;
  readonly parent: SqlScriptScope | null;
}

/** A routine with a SQLScript body: `start` is the header's first token, `end` the end of the body's `END`. */
export interface SqlScriptRoutine {
  readonly start: number;
  readonly end: number;
  readonly bodyStart: number;
  /** Normalized last part of the routine's name (`P_X` for `demo.p_x`); `''` for a `DO` block. */
  readonly name: string;
  /** The normalized name parts before the last, joined with `.` (`DEMO` for `demo.p_x`); `''` when there are none. */
  readonly qualifier: string;
  /**
   * What the header creates. `library`: the body around the member routines, which holds the library variables.
   * `sql-function`: an `SQL FUNCTION` of a query, from its `SQL` to its `END` (§8.2).
   */
  readonly kind: 'procedure' | 'function' | 'trigger' | 'do' | 'library' | 'sql-function';
  /** `false` when a parameter of the header could not be read as `[IN | OUT | INOUT] <name> <type> ...`. */
  readonly parametersRead: boolean;
  /** A member routine of a `LIBRARY` body, or an `SQL FUNCTION` in one. */
  readonly inLibrary: boolean;
  /** A function's text after `RETURNS`, up to the next header clause, `AS` or `BEGIN`. */
  readonly returns?: SqlScriptSpan;
}

/**
 * A `CALL <name>(<args>)`, or a call written without `CALL`, in a routine body (type-rules.md §11): the callee's name
 * and the arguments as written.
 */
export interface SqlScriptCall {
  /** Normalized last part of the callee's name; for a library member call (`lib:member`) the member. */
  readonly callee: string;
  /** The normalized name parts before the last, joined with `.`; `''` when there are none. */
  readonly qualifier: string;
  /** The normalized name part right before the last (`S` of `s.p`, `db.s.p` and `s.lib:m`); `null` when there is none. */
  readonly schema: string | null;
  /** `lib:member(...)`, `"lib":member(...)`: a SQLScript library member. */
  readonly libraryMember: boolean;
  /** For a library member call: the library name or alias before `:`, normalized; `null` otherwise. */
  readonly library: string | null;
  /** The callee's last name part as written; for a library member call, the library and the member (`lib:member`, `"lib":member`). */
  readonly nameStart: number;
  readonly nameEnd: number;
  readonly args: readonly SqlScriptCallArg[];
  /** The routine whose body holds the call; a stand-in without a body for a top-level call of a script. */
  readonly routine: SqlScriptRoutine;
  /**
   * A top-level `CALL` of a script (`script-calls.ts`, type-rules.md §11.5): the schema of the last `SET SCHEMA` before
   * it, and whether it ends `WITH OVERVIEW`. Absent for a call in a routine body.
   */
  readonly script?: { readonly schema?: string; readonly overview: boolean };
  /**
   * A call of a user-defined function in an expression or a `FROM` clause (`sqlscript-function-calls.ts`,
   * type-rules.md §17), not a `CALL`: its callee is a function.
   */
  readonly function?: true;
}

export interface SqlScriptCallArg {
  readonly index: number;
  /** The `<parameter>` of `<parameter> => <value>`, normalized, with the offsets of its token; `null` by position. */
  readonly parameter: { readonly name: string; readonly start: number; readonly end: number } | null;
  /** The value's offsets; `start === end` for an empty argument (`p(1, , 2)`). */
  readonly value: SqlScriptSpan;
}

/** A stretch of the source text, by offsets. */
export interface SqlScriptSpan {
  readonly start: number;
  readonly end: number;
}

/** What the declaration says about a symbol, for hover (§8.8). Spans point into the source text. */
export interface SqlScriptSymbolDetail {
  /** Mode of a parameter; `RETURNS` for a name in a scalar function's `RETURNS` list. */
  readonly mode?: 'IN' | 'OUT' | 'INOUT' | 'RETURNS';
  readonly constant?: boolean;
  /** The declared type; for a cursor, its parameter list with the parentheses. */
  readonly type?: SqlScriptSpan;
  /** `DEFAULT`, `=`, `:=` or `=>` as written, and the value after it. */
  readonly initializer?: { readonly operator: string; readonly value: SqlScriptSpan };
  /**
   * Cursor: the subquery after `FOR`. Condition: the text after `FOR` (`SQL_ERROR_CODE <n>`). Loop variable: from
   * `IN` / `AS` up to `DO`. Implicit table variable: the value of its assignment, or the whole `CALL` statement.
   */
  readonly definition?: SqlScriptSpan;
  /** An implicit table variable bound as an output argument of `CALL`. */
  readonly boundByCall?: boolean;
  /** For `boundByCall`: the argument that binds it. */
  readonly boundBy?: SqlScriptCallArgument;
  /** Transition row or table: the records it holds, and the subject table of the trigger, whose columns it has. */
  readonly transition?: { readonly records: 'OLD' | 'NEW'; readonly shape: 'ROW' | 'TABLE'; readonly table: SqlScriptSpan };
  /** Access mode of a library variable; absent when the declaration does not write one. */
  readonly access?: 'PUBLIC' | 'PRIVATE';
}

/** The statement behind a write (§8.8 last write). */
export type SqlScriptWriteSource = 'SELECT ... INTO' | 'FETCH ... INTO' | 'EXEC ... INTO' | 'CALL' | 'MAP_REDUCE' | 'EXEC ... USING' | 'FOR';

export interface SqlScriptSymbol {
  readonly id: number;
  readonly kind: SqlScriptSymbolKind;
  /** Normalized name (§8.2): an undelimited identifier upper-cased, a delimited one as written, unescaped. */
  readonly name: string;
  /** The declaring name token, double quotes included. */
  readonly start: number;
  readonly end: number;
  /** The declaring name without double quotes. */
  readonly nameStart: number;
  readonly nameEnd: number;
  readonly scope: SqlScriptScope;
  /**
   * The routine that declares the symbol; for a library variable the library, and for a name of an `SQL FUNCTION` that
   * function (`sqlFunctions`). Neither is one of `routines`.
   */
  readonly routine: SqlScriptRoutine;
  readonly detail: SqlScriptSymbolDetail;
}

/**
 * `definite`: the token is the symbol. `ambiguous`: a bare name inside a SQL statement, where a column of that
 * name takes precedence (§8.3 row 10). `string`: a `:name` placeholder of dynamic SQL (§8.3 row 11).
 */
export type SqlScriptOccurrenceKind = 'definite' | 'ambiguous' | 'string';

export interface SqlScriptOccurrence {
  readonly symbol: SqlScriptSymbol;
  /** Row of the §8.3 occurrence table. */
  readonly row: number;
  readonly kind: SqlScriptOccurrenceKind;
  /** Document Highlight kind; `null` for ambiguous and string occurrences. */
  readonly access: 'read' | 'write' | null;
  /** The declaring token of the symbol (§8.3 row 1). */
  readonly declaration: boolean;
  /** Start of the whole token, the `:` prefix included. */
  readonly tokenStart: number;
  /** The text a rename replaces: double quotes included, `:` prefix excluded. */
  readonly start: number;
  readonly end: number;
  /** The name without the `:` prefix and the double quotes. */
  readonly nameStart: number;
  readonly nameEnd: number;
  /** For an assignment target (row 4): the assignment statement without its `;`. */
  readonly statement?: SqlScriptSpan;
  /** For the other writes: the statement that writes (rows 5 and 7, a linked loop variable). */
  readonly via?: SqlScriptWriteSource;
  /**
   * For a write: the end of the statement that writes. A read before it in the same statement still sees the
   * earlier value (`lv = :lv + 1`, `SELECT ... INTO lv ... WHERE c = lv`).
   */
  readonly effectiveAt?: number;
  /** For a bare whole argument of `CALL`: the callee (normalized last name part), its position, its `x =>` label. */
  readonly call?: SqlScriptCallArgument;
}

export interface SqlScriptCallArgument {
  readonly callee: string;
  readonly index: number;
  /** Normalized parameter name of a named argument (`x => lv`), or `null` for a positional one. */
  readonly parameter: string | null;
  /** The call the argument belongs to, when it is one of `calls`. */
  readonly site?: SqlScriptCall;
}

/**
 * A bare name in a table position (`FROM`, `JOIN`, `UPDATE`, `UPSERT`, `INTO` of `INSERT`) that matches a visible
 * symbol. It names a database table, never the symbol (§8.3), so it is no occurrence; `HANA-LINT-008` reads it.
 */
export interface SqlScriptTableName {
  readonly symbol: SqlScriptSymbol;
  readonly keyword: string;
  readonly start: number;
  readonly end: number;
}

/**
 * A declaration of a name that the same scope already declares with a symbol of the same group: two variables
 * (`DECLARE`), two header declarations, two parameters, or two names of a `RETURNS` list (type-rules.md `HANA-LINT-404`).
 */
export interface SqlScriptDuplicate {
  /** The later declaration. */
  readonly symbol: SqlScriptSymbol;
  /** The first declaration of the name in the scope. */
  readonly previous: SqlScriptSymbol;
}

/**
 * The target of `<name> [ '[' <i> ']' ] (= | :=) <value>` that names no visible symbol, when the value cannot be a
 * table (type-rules.md `HANA-LINT-405`): an implicit table variable is declared by its assignment, a scalar is not.
 */
export interface SqlScriptUndeclaredWrite {
  /** Normalized name (§8.2). */
  readonly name: string;
  /** The target name token, double quotes included. */
  readonly start: number;
  readonly end: number;
  readonly routine: SqlScriptRoutine;
}

/**
 * A use of a name that no visible symbol has (type-rules.md `HANA-LINT-405`): `:<name>`, or a bare name that is a whole
 * operand outside SQL. A name that the routine also writes without a declaration is left out.
 */
export interface SqlScriptUndeclaredRead {
  /** Normalized name (§8.2). */
  readonly name: string;
  /** The name, double quotes included, without the `:`. */
  readonly start: number;
  readonly end: number;
  readonly routine: SqlScriptRoutine;
}

/**
 * A loop `FOR <name> IN [REVERSE] <a> .. <b> DO` whose variable no visible symbol declares (type-rules.md
 * `HANA-LINT-405`). In the loop, the name is a symbol of the kind `loop-variable` all the same (§8.2).
 */
export interface SqlScriptUndeclaredLoop {
  /** Normalized name (§8.2). */
  readonly name: string;
  /** The name token, double quotes included. */
  readonly start: number;
  readonly end: number;
  readonly routine: SqlScriptRoutine;
  /**
   * The place for its declaration in the innermost `BEGIN ... END`: after the offset `after` (the `;` of the last
   * declaration, or the `BEGIN` with its modifier), like the line of the offset `like` (the last declaration, or the first
   * statement). Absent when the block has the name later, or a declaration before the loop does not end.
   */
  readonly declareAt?: { readonly after: number; readonly like: number };
}

/** A name of the column list of an insert into a table variable. */
export interface SqlScriptInsertColumn {
  /** Normalized name (§8.2). */
  readonly name: string;
  /** The name token, double quotes included. */
  readonly start: number;
  readonly end: number;
}

/**
 * An insert of one row of values into a table variable (type-rules.md §13): `INSERT INTO :<name> [(<columns>)]
 * VALUES (<values>)`, or the table variable operator `:<name>[.(<columns>)].INSERT((<values>) [, <index>])`.
 */
export interface SqlScriptTableInsert {
  readonly symbol: SqlScriptSymbol;
  readonly form: 'INSERT INTO' | 'INSERT operator';
  /** The table variable name token (without `:`). */
  readonly start: number;
  readonly end: number;
  /** The column list; absent without one, and when an item is no single name. */
  readonly columns?: readonly SqlScriptInsertColumn[];
  /** `true` when the statement has a column list (also one that is not read). */
  readonly hasColumnList: boolean;
  /** The values, one span each. */
  readonly values: readonly SqlScriptSpan[];
  /** The parenthesized value list, parentheses included. */
  readonly list: SqlScriptSpan;
  readonly routine: SqlScriptRoutine;
}

/**
 * The target of `<name> [ '[' <i> ']' ] (= | :=) <call>` that names no visible symbol, where the value is a call
 * alone of a user-defined function, `[<schema> .] <name> ( <args> )`, that may return a table (type-rules.md
 * `HANA-LINT-405`): reported only when the workspace schema index gives the function one scalar or array return value.
 */
export interface SqlScriptUndeclaredCall extends SqlScriptUndeclaredWrite {
  /** The call. */
  readonly value: SqlScriptSpan;
}

/**
 * An assignment statement `<name> [ '[' <i> ']' ] { .<field> } (= | :=) <value>` (§8.3 row 4), for the kind check of
 * type-rules.md §9. A multiple assignment `(a, b) = f(...)` is none.
 */
export interface SqlScriptAssignment {
  /** The symbol the target names at the assignment; absent for a name that no visible symbol has. */
  readonly symbol?: SqlScriptSymbol;
  /** The target name token, double quotes included. */
  readonly start: number;
  readonly end: number;
  /** The target has an index: an array element, a table row or a table cell. */
  readonly indexed: boolean;
  /** Normalized names of the fields after the target name (`lr.c`, `lt.c[2]`). */
  readonly fields: readonly string[];
  /** The `=` or `:=`. */
  readonly operator: SqlScriptSpan;
  readonly value: SqlScriptSpan;
  readonly routine: SqlScriptRoutine;
}

/**
 * The condition name of `SIGNAL`, `RESIGNAL` or a handler's condition list that names no visible symbol
 * (type-rules.md `HANA-LINT-406`).
 */
export interface SqlScriptUndeclaredCondition {
  /** Normalized name (§8.2). */
  readonly name: string;
  /** The name token, double quotes included. */
  readonly start: number;
  readonly end: number;
  readonly routine: SqlScriptRoutine;
  /** The conditions visible at the name, innermost scope first: the candidates of a typo fix. */
  readonly visible: readonly SqlScriptSymbol[];
}

/** `OPEN`, `FETCH` or `CLOSE` of a name, or a loop `FOR <row> AS <name>` (type-rules.md §26). */
export interface SqlScriptCursorUse {
  readonly verb: 'OPEN' | 'FETCH' | 'CLOSE' | 'FOR';
  /** Normalized name (§8.2). */
  readonly name: string;
  /** The name token, double quotes included. */
  readonly start: number;
  readonly end: number;
  /** What the name names, which may be no cursor; absent when no visible symbol has it. */
  readonly symbol?: SqlScriptSymbol;
  /** Without `symbol`: the cursors visible at the name, innermost scope first. */
  readonly visible?: readonly SqlScriptSymbol[];
  /** The targets after the `INTO` of a `FETCH`. */
  readonly into?: readonly SqlScriptSpan[];
}

/**
 * A step of a routine body that decides which cursors are open (type-rules.md §27): what the body does with a cursor,
 * and the blocks, branches, handlers and exits around it.
 */
export type SqlScriptStep =
  /** A block opens, up to its `end`. `cursor`: the one that `FOR <row> AS <cursor>` reads. */
  | { readonly kind: 'block'; readonly block: 'begin' | 'if' | 'loop' | 'while' | 'for'; readonly cursor?: SqlScriptCursorUse }
  /** `ELSEIF`, whose condition ends at the next `then`, or `ELSE`. */
  | { readonly kind: 'branch'; readonly last: boolean }
  | { readonly kind: 'then' }
  /** A handler, whose statement or block ends at its `end`. `continues`: `CONTINUE`, not `EXIT`. */
  | { readonly kind: 'handler'; readonly continues: boolean }
  | { readonly kind: 'end' }
  | { readonly kind: 'leave'; readonly word: 'RETURN' | 'SIGNAL' | 'RESIGNAL' | 'BREAK' | 'CONTINUE' }
  | { readonly kind: 'declare'; readonly cursor: SqlScriptSymbol }
  /** `<cursor>::<name>`. */
  | { readonly kind: 'attribute'; readonly cursor: SqlScriptSymbol; readonly name: string }
  | { readonly kind: 'use'; readonly use: SqlScriptCursorUse };

/** The steps of the body of a routine that uses cursors. */
export interface SqlScriptCursorFlow {
  readonly routine: SqlScriptRoutine;
  readonly steps: readonly SqlScriptStep[];
  /** `false` when a block or a cursor statement of the body does not read: the steps may miss some, or nest wrongly. */
  readonly sound: boolean;
}

/** Why a name token is never an occurrence (§8.3, §8.4): a column or row field, or a database object. */
export type SqlScriptNameRole = 'column' | 'object';

export interface SqlScriptSymbolTable {
  readonly text: string;
  /** All tokens of the text, comments included. */
  readonly tokens: readonly Token[];
  readonly routines: readonly SqlScriptRoutine[];
  /** The `SQL FUNCTION` blocks of the queries, in routines and outside, an outer one before those in it. */
  readonly sqlFunctions: readonly SqlScriptRoutine[];
  readonly symbols: readonly SqlScriptSymbol[];
  /** Sorted by `start`; at most one per token. */
  readonly occurrences: readonly SqlScriptOccurrence[];
  /** Name tokens that are never occurrences, by token start. */
  readonly roles: ReadonlyMap<number, SqlScriptNameRole>;
  /** Table positions that name a visible symbol without `:`, in text order. */
  readonly tableNames: readonly SqlScriptTableName[];
  /** Repeated declarations in one scope, in text order. */
  readonly duplicates: readonly SqlScriptDuplicate[];
  /** Assignments of a value that is no table to an undeclared name, in text order. */
  readonly undeclaredWrites: readonly SqlScriptUndeclaredWrite[];
  /** Assignments of a call of a user-defined function to an undeclared name, in text order. */
  readonly undeclaredCalls: readonly SqlScriptUndeclaredCall[];
  /** Uses of names that no declaration has, routine by routine. */
  readonly undeclaredReads: readonly SqlScriptUndeclaredRead[];
  /** Loops over a range whose variable has no declaration, routine by routine. */
  readonly undeclaredLoops: readonly SqlScriptUndeclaredLoop[];
  /** Condition names that name no visible symbol, in text order. */
  readonly undeclaredConditions: readonly SqlScriptUndeclaredCondition[];
  /** Assignment statements, in text order. */
  readonly assignments: readonly SqlScriptAssignment[];
  /** Inserts of a row of values into a table variable, in text order. */
  readonly tableInserts: readonly SqlScriptTableInsert[];
  /** Procedure calls in routine bodies, in text order. */
  readonly calls: readonly SqlScriptCall[];
  /** The bodies that use cursors, an `SQL FUNCTION` before the routine around it. */
  readonly cursorFlows: readonly SqlScriptCursorFlow[];
  /** The normalized last name parts of the `LIBRARY` definitions of the text. */
  readonly libraries: readonly string[];
}

type Context = 'imperative' | 'sql';

interface MutableScope {
  readonly id: number;
  readonly start: number;
  end: number;
  readonly parent: MutableScope | null;
  readonly names: Map<string, SqlScriptSymbol>;
}

type FrameKind = 'root' | 'begin' | 'if' | 'loop' | 'while' | 'for';

interface Frame {
  readonly kind: FrameKind;
  /** Scopes the frame pushed, innermost last. */
  readonly scopes: MutableScope[];
  /** A `BEGIN ... END`: the index of its first statement, and the scope of its declarations. */
  readonly block?: { readonly first: number; readonly scope: MutableScope };
}

function isComment(t: Token): boolean {
  return t.type === 'lineComment' || t.type === 'blockComment';
}

/** Normalized name of a `word`, `qident` or `var` token (§8.2). */
export function normalizeSqlScriptName(tok: Token): string {
  if (tok.type === 'qident') return tok.text.slice(1, tok.text.endsWith('"') && tok.text.length > 1 ? -1 : undefined).replace(/""/g, '"');
  if (tok.type === 'var') return tok.text.slice(1).toUpperCase();
  return tok.text.toUpperCase();
}

/** The lists of {@link sqlCodeTokens}, by all tokens of the text. */
const codeByTokens = new WeakMap<readonly Token[], readonly Token[]>();

/** The code tokens of `tokens`, those of `text`, outside the bodies of R and GraphScript routines; one list per `tokens`. */
export function sqlCodeTokens({ text, tokens }: { readonly text: string; readonly tokens: readonly Token[] }): readonly Token[] {
  let code = codeByTokens.get(tokens);
  if (!code) codeByTokens.set(tokens, (code = readCodeTokens(text, tokens)));
  return code;
}

function readCodeTokens(text: string, tokens: readonly Token[]): Token[] {
  const bodies = /\bLANGUAGE\s+(?:R|RLANG|GRAPH)\b/i.test(text) ? foreignBodySpans(text) : [];
  let b = 0;
  return tokens.filter((t) => {
    if (t.type === 'lineComment' || t.type === 'blockComment') return false;
    while (b < bodies.length && bodies[b].end <= t.start) b++;
    return b >= bodies.length || t.start < bodies[b].start;
  });
}

/** Index of the `END` that closes the `BEGIN` at `beginIdx`, or `code.length` when the body is not closed. */
export function findBodyEnd(code: readonly Token[], beginIdx: number): number {
  const functions = sqlFunctionBlocks(code);
  const open: string[] = [];
  for (let j = beginIdx; j < code.length; j++) {
    const t = code[j];
    if (t.type !== 'word') continue;
    const w = t.text.toUpperCase();
    if (w === 'BEGIN' || w === 'CASE') {
      open.push(w);
    } else if (w === 'END' && !isGeneratedRowEnd(code, j)) {
      const kind = functions.byEnd.has(j) ? '' : endKindWord(code, j);
      if (kind === 'CASE') j++;
      else if (kind) continue;
      open.pop();
      if (open.length === 0) return j;
    }
  }
  return code.length;
}

/**
 * The declarations whose repeated name in one scope SAP HANA rejects (type-rules.md `HANA-LINT-404`), by group: a
 * variable of `DECLARE`, a declaration of the routine header, a parameter, a name of a scalar function's `RETURNS`
 * list. `null` for the other kinds.
 */
function duplicateGroup(kind: SqlScriptSymbolKind, detail: SqlScriptSymbolDetail): string | null {
  if (kind === 'parameter') return detail.mode === 'RETURNS' ? 'returns' : kind;
  return kind === 'variable' || kind === 'header-declaration' ? kind : null;
}

class Resolver {
  private readonly scopes: MutableScope[] = [];
  private stack: MutableScope[] = [];
  readonly symbols: SqlScriptSymbol[] = [];
  readonly occurrences: SqlScriptOccurrence[] = [];
  readonly roles = new Map<number, SqlScriptNameRole>();
  readonly routines: SqlScriptRoutine[] = [];
  readonly sqlFunctions: SqlScriptRoutine[] = [];
  readonly tableNames: SqlScriptTableName[] = [];
  readonly duplicates: SqlScriptDuplicate[] = [];
  readonly undeclaredWrites: SqlScriptUndeclaredWrite[] = [];
  readonly undeclaredCalls: SqlScriptUndeclaredCall[] = [];
  readonly undeclaredReads: SqlScriptUndeclaredRead[] = [];
  readonly undeclaredLoops: SqlScriptUndeclaredLoop[] = [];
  readonly undeclaredConditions: SqlScriptUndeclaredCondition[] = [];
  /** The uses of undeclared names in the current routine, by token index; `null` when its declarations may not all be known. */
  private uses: Map<number, SqlScriptUndeclaredRead> | null = null;
  /** The undeclared loops of the current routine, with the scope that would take the declaration. */
  private loops: { readonly loop: SqlScriptUndeclaredLoop; readonly scope: MutableScope }[] = [];
  /** The results of {@link declarationsEnd}, by the first statement of the block: all loops of a block share one. */
  private readonly declarationEnds = new Map<number, SqlScriptUndeclaredLoop['declareAt']>();
  /** The names that the current routine writes without a visible symbol. */
  private written = new Set<string>();
  readonly assignments: SqlScriptAssignment[] = [];
  readonly tableInserts: SqlScriptTableInsert[] = [];
  readonly calls: SqlScriptCall[] = [];
  readonly cursorFlows: SqlScriptCursorFlow[] = [];
  /** The body that is read. */
  private flow: { readonly steps: SqlScriptStep[]; uses: boolean; sound: boolean } | null = null;
  private readonly seen = new Set<number>();
  /** The common table expressions, by token indexes: the name, and the tokens `[from, to)` that see it. */
  private readonly ctes: { readonly name: string; readonly nameIdx: number; readonly from: number; readonly to: number }[] = [];
  private routine: SqlScriptRoutine = { start: 0, end: 0, bodyStart: 0, name: '', qualifier: '', kind: 'do', parametersRead: true, inLibrary: false };
  private root: MutableScope | null = null;
  /** Index of the routine's last token: no walk goes past it. */
  private limit = 0;

  /** The symbols visible where the probe name is looked up, innermost first (see {@link sqlScriptSymbolsAt}). */
  visibleAtProbe: readonly SqlScriptSymbol[] | undefined;

  constructor(
    private readonly code: readonly Token[],
    private readonly probe?: string
  ) {}

  // ---- token helpers ---------------------------------------------------------------------------------------

  private t(i: number): Token | undefined {
    return i >= 0 && i <= this.limit ? this.code[i] : undefined;
  }

  private up(i: number): string {
    const t = this.t(i);
    return t && t.type === 'word' ? t.text.toUpperCase() : '';
  }

  private is(i: number, re: RegExp): boolean {
    return re.test(this.up(i));
  }

  private text(i: number): string {
    return this.t(i)?.text ?? '';
  }

  /** A word or delimited identifier that can name a symbol (not a reserved word). */
  private isName(i: number): boolean {
    const t = this.t(i);
    if (!t) return false;
    if (t.type === 'qident') return true;
    return t.type === 'word' && !RESERVED.has(t.text.toUpperCase()) && !t.text.includes(':');
  }

  /**
   * The index of the member when the name at `k` is the library of `<library>:<member>` (§8.2), `-1` otherwise:
   * `lib:v` is `lib` and the glued `:v`, `"lib":"v"` the glued `:` and `"v"`. `lib:f(` is one word, read as a call.
   * With blanks around the `:`, a visible symbol is no library: `x = n :v` misses an operator. `target`: the name starts
   * a statement or follows `CALL`, where blanks always mean a member.
   */
  private libraryMemberAt(k: number, target = false): number {
    const t = this.t(k);
    if (!t || !(t.type === 'qident' || (t.type === 'word' && !t.text.includes(':')))) return -1;
    const next = this.t(k + 1);
    if (!next) return -1;
    const blanks = target || (libraryMembers(this.code).has(k) && !this.lookupBare(k));
    if (next.start !== t.end && !blanks) return -1;
    if (next.type === 'var') return k + 1;
    return next.text === ':' && this.isName(k + 2) && (blanks || this.t(k + 2)!.start === next.end) ? k + 2 : -1;
  }

  /** Skips `<library>:<member>` at `k`: neither part is an occurrence (§8.2). The index of the member, or `-1`. */
  private skipLibraryMember(k: number): number {
    const member = this.libraryMemberAt(k);
    if (member < 0) return -1;
    this.role(k, 'object');
    this.role(member, 'object');
    return member;
  }

  /** `:"Name"`: a `:` glued to a delimited identifier (the tokenizer reads `:name` as one `var` token). */
  private isColonQident(i: number): boolean {
    const c = this.t(i);
    const q = this.t(i + 1);
    return c?.type === 'punct' && c.text === ':' && q?.type === 'qident' && !q.wsBefore;
  }

  /** `true` at `SELECT`, `WITH` or a `(` that opens a query. */
  private isQueryStart(i: number): boolean {
    if (this.is(i, /^(?:SELECT|WITH)$/)) return true;
    return this.text(i) === '(' && this.isQueryStart(i + 1);
  }

  /** Index of the `)` / `]` matching the opener at `open`, or `limit` + 1. */
  private matchClose(open: number, to = this.limit + 1): number {
    const o = this.text(open);
    const c = o === '(' ? ')' : ']';
    let depth = 0;
    for (let k = open; k < to; k++) {
      const x = this.text(k);
      if (x === o) depth++;
      else if (x === c && --depth === 0) return k;
    }
    return to;
  }

  /**
   * First index in `[from, to)` where `stop(k)` holds outside parentheses, brackets and `CASE ... END`, or where
   * the statement ends (`;`, or an `END` / `ELSE` / `ELSEIF` of the enclosing block when `;` is missing). The block of an
   * `SQL FUNCTION` is part of the statement.
   */
  private findStop(from: number, stop: (k: number) => boolean, to = this.limit + 1): number {
    let depth = 0;
    let caseDepth = 0;
    const { byBegin } = sqlFunctionBlocks(this.code);
    for (let k = from; k < to; k++) {
      const block = byBegin.get(k);
      if (block && block.end < to) {
        k = block.end;
        continue;
      }
      const x = this.text(k);
      const w = this.up(k);
      if (x === '(' || x === '[') depth++;
      else if (x === ')' || x === ']') depth = Math.max(0, depth - 1);
      else if (w === 'CASE') caseDepth++;
      else if (w === 'END' && caseDepth > 0) {
        caseDepth--;
        continue;
      }
      if (depth > 0 || caseDepth > 0) continue;
      if (stop(k)) return k;
      if (x === ';' || w === 'END' || w === 'ELSE' || w === 'ELSEIF') return k;
    }
    return to;
  }

  /** Top-level comma-separated segments of `[from, to)` as `[start, end)` pairs. */
  private segments(from: number, to: number): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    let depth = 0;
    let start = from;
    for (let k = from; k < to; k++) {
      const x = this.text(k);
      if (x === '(' || x === '[') depth++;
      else if (x === ')' || x === ']') depth--;
      else if (x === ',' && depth === 0) {
        out.push([start, k]);
        start = k + 1;
      }
    }
    if (to > from) out.push([start, to]);
    return out;
  }

  // ---- scopes and symbols ----------------------------------------------------------------------------------

  private pushScope(startIdx: number): MutableScope {
    const parent = this.stack[this.stack.length - 1] ?? null;
    const scope: MutableScope = {
      id: this.scopes.length,
      start: this.code[startIdx]?.start ?? 0,
      end: this.routine.end,
      parent,
      names: new Map(),
    };
    this.scopes.push(scope);
    this.stack.push(scope);
    return scope;
  }

  private popScope(endIdx: number): void {
    const scope = this.stack.pop();
    if (scope) scope.end = this.code[endIdx]?.end ?? this.routine.end;
  }

  private lookup(name: string): SqlScriptSymbol | undefined {
    if (name === this.probe && this.stack.length > 0) this.visibleAtProbe ??= this.visibleSymbols();
    for (let s = this.stack.length - 1; s >= 0; s--) {
      const sym = this.stack[s].names.get(name);
      if (sym) return sym;
    }
    return undefined;
  }

  /** The symbol that the name at `k`, written without `:`, may be: in an `SQL FUNCTION` only one of its own (§8.2). */
  private lookupBare(k: number): SqlScriptSymbol | undefined {
    const sym = this.lookup(normalizeSqlScriptName(this.code[k]));
    return sym && this.routine.kind === 'sql-function' && sym.routine !== this.routine ? undefined : sym;
  }

  /**
   * `true` when the name at `k`, written without `:`, names nothing that is visible. In an `SQL FUNCTION`, one that
   * only the text around it has is not undeclared: the guides do not say how SAP HANA reads it (type-rules.md §5).
   */
  private isUndeclared(k: number): boolean {
    return this.lookup(normalizeSqlScriptName(this.code[k])) === undefined;
  }

  /** The innermost visible symbol of each name, innermost scope first. */
  private visibleSymbols(): SqlScriptSymbol[] {
    const visible = new Map<string, SqlScriptSymbol>();
    for (let s = this.stack.length - 1; s >= 0; s--) {
      for (const [name, symbol] of this.stack[s].names) if (!visible.has(name)) visible.set(name, symbol);
    }
    return [...visible.values()];
  }

  /** The name token at `i` (a `var` token, the identifier after `:`, or a bare name). */
  private nameToken(i: number): { tok: Token; tokenStart: number } | null {
    const t = this.t(i);
    if (!t) return null;
    if (this.isColonQident(i)) return { tok: this.code[i + 1], tokenStart: t.start };
    if (t.type === 'var' || t.type === 'word' || t.type === 'qident') return { tok: t, tokenStart: t.start };
    return null;
  }

  private record(
    symbol: SqlScriptSymbol,
    i: number,
    row: number,
    kind: SqlScriptOccurrenceKind,
    access: 'read' | 'write' | null,
    declaration = false,
    extra: {
      readonly statement?: SqlScriptSpan;
      readonly via?: SqlScriptWriteSource;
      readonly effectiveAt?: number;
      readonly call?: SqlScriptCallArgument;
    } = {}
  ): void {
    const nt = this.nameToken(i);
    if (!nt || this.seen.has(nt.tok.start)) return;
    this.seen.add(nt.tok.start);
    const { tok, tokenStart } = nt;
    const start = tok.type === 'var' ? tok.start + 1 : tok.start;
    const quoted = tok.type === 'qident';
    this.occurrences.push({
      symbol,
      row,
      kind,
      access,
      declaration,
      tokenStart,
      start,
      end: tok.end,
      nameStart: quoted ? tok.start + 1 : start,
      nameEnd: quoted && tok.text.length > 1 && tok.text.endsWith('"') ? tok.end - 1 : tok.end,
      ...extra,
    });
  }

  /** The text from token `a` through token `b`, or `undefined` when empty. */
  private span(a: number, b: number): SqlScriptSpan | undefined {
    const first = this.t(a);
    const last = this.t(Math.min(b, this.limit));
    return first && last && b >= a ? { start: first.start, end: last.end } : undefined;
  }

  private declare(
    kind: SqlScriptSymbolKind,
    i: number,
    scope: MutableScope | null = this.stack[this.stack.length - 1] ?? null,
    detail: SqlScriptSymbolDetail = {}
  ): SqlScriptSymbol | undefined {
    const tok = this.t(i);
    if (!scope || !tok || (tok.type !== 'word' && tok.type !== 'qident')) return undefined;
    const quoted = tok.type === 'qident';
    const symbol: SqlScriptSymbol = {
      id: this.symbols.length,
      kind,
      name: normalizeSqlScriptName(tok),
      start: tok.start,
      end: tok.end,
      nameStart: quoted ? tok.start + 1 : tok.start,
      nameEnd: quoted && tok.text.length > 1 && tok.text.endsWith('"') ? tok.end - 1 : tok.end,
      scope,
      routine: this.routine,
      detail,
    };
    const group = duplicateGroup(kind, detail);
    const previous =
      group && scope.names.has(symbol.name)
        ? this.symbols.find((s) => s.scope === scope && s.name === symbol.name && duplicateGroup(s.kind, s.detail) === group)
        : undefined;
    if (previous) this.duplicates.push({ symbol, previous });
    this.symbols.push(symbol);
    scope.names.set(symbol.name, symbol);
    this.record(symbol, i, 1, 'definite', 'write', true);
    return symbol;
  }

  private role(i: number, role: SqlScriptNameRole): void {
    const t = this.t(i);
    if (t && (t.type === 'word' || t.type === 'qident' || t.type === 'var') && !this.roles.has(t.start)) this.roles.set(t.start, role);
  }

  /** Marks `name {. name}` at `i` as a database object; returns the index after it. */
  private objectName(i: number): number {
    let k = i;
    while (this.t(k)?.type === 'word' || this.t(k)?.type === 'qident') {
      this.role(k, 'object');
      if (this.text(k + 1) !== '.') return k + 1;
      k += 2;
    }
    return k;
  }

  // ---- routines --------------------------------------------------------------------------------------------

  /**
   * Declares the variables of the library whose body is `[header.beginIdx, endIdx]`, in a scope of their own around the
   * member routines (§8.2): `[PUBLIC | PRIVATE] VARIABLE <name> [CONSTANT] <type> [<default>]`. Every member sees all
   * of them, also one declared after it (`HANA-SYN-028`).
   */
  openLibrary(header: ParsedRoutineHeader, startIdx: number, endIdx: number): MutableScope {
    this.enter(header, startIdx, endIdx);
    this.stack = [];
    const scope = this.pushScope(startIdx);
    this.objectName(header.kindIdx + 1);
    for (let k = header.beginIdx + 1; k < endIdx; k++) {
      if (this.up(k) === 'BEGIN') {
        k = findBodyEnd(this.code, k);
      } else if (this.up(k) === 'VARIABLE' && this.isName(k + 1) && (this.text(k - 1) === ';' || this.is(k - 1, /^(?:PUBLIC|PRIVATE|BEGIN)$/))) {
        const access = this.is(k - 1, /^(?:PUBLIC|PRIVATE)$/) ? { access: this.up(k - 1) as 'PUBLIC' | 'PRIVATE' } : {};
        const end = this.findStop(k + 2, (j) => this.is(j, /^(?:PUBLIC|PRIVATE)$/), endIdx);
        this.typedDeclaration('library-variable', [k + 1], k + 2, end, access);
        k = end - 1;
      }
    }
    this.stack = [];
    return scope;
  }

  /** Makes `[startIdx, endIdx]` the current routine. */
  private enter(header: ParsedRoutineHeader, startIdx: number, endIdx: number, inLibrary = false): void {
    // An unclosed body (still being typed) runs to the last token; `endIdx` is then one past it.
    this.limit = Math.min(endIdx, this.code.length - 1);
    let last = header.kindIdx + 1;
    while (this.text(last + 1) === '.' && (this.t(last + 2)?.type === 'word' || this.t(last + 2)?.type === 'qident')) last += 2;
    const nameTok = header.kind === 'do' ? undefined : this.t(last);
    const close = header.paramCloseIdx >= 0 ? header.paramCloseIdx : header.beginIdx;
    this.routine = {
      start: this.code[startIdx].start,
      end: this.code[this.limit].end,
      bodyStart: this.code[header.beginIdx].start,
      name: nameTok && (nameTok.type === 'word' || nameTok.type === 'qident') ? normalizeSqlScriptName(nameTok) : '',
      qualifier: nameTok ? this.qualifierOf(header.kindIdx + 1, last) : '',
      kind: header.kind,
      parametersRead: header.paramOpenIdx < 0 || (header.paramCloseIdx >= 0 && this.segments(header.paramOpenIdx + 1, close).every(([a, b]) => this.parameterName(a, b) >= 0)),
      inLibrary,
    };
    const returns = header.returnsIdx >= 0 ? this.span(header.returnsIdx + 1, this.returnsEnd(header) - 1) : undefined;
    if (returns) this.routine = { ...this.routine, returns };
  }

  /** `library`: the scope of the library variables, for a member routine. */
  resolveRoutine(header: ParsedRoutineHeader, startIdx: number, endIdx: number, library?: MutableScope): void {
    this.enter(header, startIdx, endIdx, library !== undefined);
    this.routines.push(this.routine);
    this.stack = library ? [library] : [];
    this.root = this.pushScope(startIdx);
    // An unknown column type (`HANA-SYN-046`) leaves the header readable
    const known = this.routine.parametersRead && header.issues.every((x) => x.ruleId === 'HANA-SYN-046') && endIdx < this.code.length && header.transitions.every((t) => this.isName(t.nameIdx));
    this.uses = known ? new Map() : null;
    this.loops = [];
    this.written = new Set();
    const firstSymbol = this.symbols.length;

    if (header.kind !== 'do') this.objectName(header.kindIdx + 1);
    if (header.paramOpenIdx >= 0) {
      const close = header.paramCloseIdx >= 0 ? header.paramCloseIdx : header.beginIdx;
      this.parameters(header.paramOpenIdx + 1, close);
    }
    this.returns(header);
    if (header.subject) this.transitions(header.transitions, header.subject);
    for (const decl of header.declarations) {
      const first = this.up(decl.startIdx) === 'DECLARE' ? decl.startIdx + 1 : decl.startIdx;
      this.declaration(first, true);
    }
    this.body(this.blockOption(header.beginIdx + 1), endIdx);
    this.stack = [];
    const symbols = this.symbols.slice(firstSymbol);
    this.keepUndeclaredLoops(header.beginIdx, endIdx, symbols);
    this.keepUndeclaredReads(header.beginIdx, endIdx, symbols);
  }

  /**
   * Keeps the undeclared loops of the routine with the body `[beginIdx, endIdx]` and the symbols `symbols`, but not those
   * whose variable a `DECLARE` after a missing `;` declares: it is read as part of the statement before it.
   */
  private keepUndeclaredLoops(beginIdx: number, endIdx: number, symbols: readonly SqlScriptSymbol[]): void {
    if (this.loops.length === 0) return;
    const starts = new Set(symbols.map((s) => s.start));
    const maybe = new Set<string>();
    for (let k = beginIdx; k < endIdx; k++) {
      if (this.up(k) !== 'DECLARE') continue;
      for (const j of this.mayWrite(k)) if (!starts.has(this.code[j].start)) maybe.add(normalizeSqlScriptName(this.code[j]));
    }
    for (const { loop, scope } of this.loops) {
      if (maybe.has(loop.name)) continue;
      const { declareAt, ...rest } = loop;
      this.undeclaredLoops.push(declareAt && !scope.names.has(loop.name) ? loop : rest);
    }
  }

  /** Notes the loop over a range with the undeclared variable at `k`, in the blocks `frames`. */
  private loopsUndeclared(k: number, frames: readonly Frame[]): void {
    const block = [...frames].reverse().find((f) => f.block)?.block;
    if (!this.uses || !block) return;
    const tok = this.code[k];
    if (!this.declarationEnds.has(block.first)) this.declarationEnds.set(block.first, this.declarationsEnd(block.first));
    const declareAt = this.declarationEnds.get(block.first);
    this.loops.push({
      loop: { name: normalizeSqlScriptName(tok), start: tok.start, end: tok.end, routine: this.routine, ...(declareAt ? { declareAt } : {}) },
      scope: block.scope,
    });
  }

  /** The place after the declarations of the block whose first statement is at `first`, before its handlers. */
  private declarationsEnd(first: number): SqlScriptUndeclaredLoop['declareAt'] {
    let at = { after: this.code[first - 1].end, like: this.code[first].start };
    for (let k = first; ; ) {
      const like = this.code[k].start;
      // the pragmas of a declaration: `@AnalyzerSuppress('...')`
      while (this.text(k) === '@' && this.t(k + 1)?.type === 'word') k = this.text(k + 2) === '(' ? this.matchClose(k + 2) + 1 : k + 2;
      if (this.up(k) !== 'DECLARE' || (this.is(k + 1, /^(?:EXIT|CONTINUE)$/) && this.up(k + 2) === 'HANDLER')) return at;
      const end = this.findStop(k + 1, () => false);
      if (this.text(end) !== ';') return undefined;
      at = { after: this.code[end].end, like };
      k = end + 1;
    }
  }

  /**
   * Keeps the uses of undeclared names of the routine with the body `[beginIdx, endIdx]` and the symbols `symbols`, but
   * not those of a name that may have a declaration: one that is written without it, a table variable that a later
   * statement declares, a loop variable after its loop, and one that a statement after a missing `;` declares or writes.
   */
  private keepUndeclaredReads(beginIdx: number, endIdx: number, symbols: readonly SqlScriptSymbol[]): void {
    const { uses } = this;
    this.uses = null;
    if (!uses || uses.size === 0) return;
    const starts = new Set(symbols.map((s) => s.start));
    const maybe = new Set(this.written);
    for (const s of symbols) if (s.kind === 'table-variable' || s.kind === 'loop-variable') maybe.add(s.name);
    for (let k = beginIdx; k < endIdx; k++) for (const j of this.mayWrite(k)) if (!starts.has(this.code[j].start)) maybe.add(normalizeSqlScriptName(this.code[j]));
    // `DECLARE a INT = 1` / `EXEC '...' USING :a;`: without its `;`, the value of the declaration holds the next statement
    const inOwnValue = (use: SqlScriptUndeclaredRead): boolean =>
      symbols.some(({ name, detail: { initializer, definition } }) => {
        const value = initializer?.value ?? definition;
        return name === use.name && value !== undefined && value.start <= use.start && use.end <= value.end;
      });
    for (const use of uses.values()) if (!maybe.has(use.name) && !inOwnValue(use)) this.undeclaredReads.push(use);
  }

  /**
   * The names that a statement at `k` declares or writes, also when it did not read as one because the `;` before it is
   * missing: `DECLARE`, `FOR <name>`, `INTO`, the whole arguments of a `CALL`, and on a new line `<name> =` and a call without
   * `CALL`. The arguments of `MAP_REDUCE` itself are read: its reducer binds the outputs.
   */
  private mayWrite(k: number): number[] {
    const list = (from: number): number[] => {
      const names: number[] = [];
      for (let j = from; this.isName(j); j += 2) {
        names.push(j);
        if (this.text(j + 1) !== ',') break;
      }
      return names;
    };
    const w = this.up(k);
    if (w === 'DECLARE') return list(this.up(k + 1) === 'CURSOR' ? k + 2 : k + 1);
    if (w === 'INTO') return list(k + 1);
    if (w === 'FOR') return this.isName(k + 1) && this.is(k + 2, /^(?:IN|AS)$/) ? [k + 1] : [];
    const startsLine = w !== 'MAP_REDUCE' && this.startsLine(k);
    if (w === 'CALL' || startsLine) {
      let open = w === 'CALL' ? k + 1 : k;
      if (startsLine && (this.text(k + 1) === '=' || this.text(k + 1) === ':=')) return [k];
      while (this.isName(open) && this.text(open + 1) === '.') open += 2;
      open++;
      if (this.t(open)?.type === 'var' && !this.t(open)!.wsBefore) open++;
      if (this.text(open) !== '(') return [];
      return this.segments(open + 1, this.matchClose(open)).flatMap(([a, b]) => ((this.t(b - 1)?.type === 'var' || this.isName(b - 1)) && (b - a === 1 || this.text(b - 2) === '=>' || this.isColonQident(b - 2)) ? [b - 1] : []));
    }
    return [];
  }

  /** `true` for a name on a new line where a statement may start: after a `;`, a block word or a complete operand. */
  private startsLine(k: number): boolean {
    const p = this.t(k - 1);
    if (!p || !this.isName(k) || this.t(k)!.nlBefore === 0) return false;
    if (p.type === 'word') return !RESERVED.has(this.up(k - 1)) || this.is(k - 1, /^(?:BEGIN|THEN|ELSE|DO|LOOP|END|NULL|TRUE|FALSE)$/);
    return /^[;)\]]$/.test(p.text) || (p.type !== 'op' && p.type !== 'punct');
  }

  /** Notes a write to the name token `tok`, which no visible symbol has. */
  private writesUndeclared(tok: Token): void {
    this.written.add(normalizeSqlScriptName(tok));
  }

  /** Notes the use of the name token at `k`, which no visible symbol has. */
  private usesUndeclared(k: number): void {
    const tok = this.code[k];
    if (!this.uses || this.uses.has(k)) return;
    this.uses.set(k, { name: normalizeSqlScriptName(tok), start: tok.type === 'var' ? tok.start + 1 : tok.start, end: tok.end, routine: this.routine });
  }

  /**
   * `true` when the `:` at `k` may start no variable: it is glued to a name, a string or a bracket (`"lib":f(...)`,
   * `{'a':b}`, `t[...]:association`) or a glued `:` follows it, it stands in the braces of a JSON object after its key, or
   * a `(` follows the name.
   */
  private isOtherColon(k: number): boolean {
    const p = this.t(k - 1);
    const next = this.t(this.isColonQident(k) ? k + 2 : k + 1);
    if (next && !next.wsBefore && (next.type === 'var' || next.text === ':' || next.text === '(')) return true;
    if (p?.text === ']') return true;
    if (!p || !(p.type === 'word' || p.type === 'qident' || p.type === 'string' || p.type === 'var')) return false;
    if (!this.t(k)!.wsBefore) return true;
    let depth = 0;
    for (let j = k - 1; j >= 0 && this.text(j) !== ';'; j--) {
      if (this.text(j) === '}') depth++;
      else if (this.text(j) === '{' && --depth < 0) return true;
    }
    return false;
  }

  /**
   * Notes the bare names of the value or condition `[from, to)` that no visible symbol has (type-rules.md
   * `HANA-LINT-405`). A name counts when it is certain to stand for a value: a whole operand, outside subqueries, in
   * parentheses that group, hold an `IN` list or the arguments of a built-in scalar function.
   */
  private operands(from: number, to: number): void {
    if (!this.uses) return;
    // the next statement, after a missing `;`
    for (let k = from; k < to; k++) {
      const w = this.up(k);
      if (w !== 'CASE' && (SQL_STATEMENT_STARTERS.has(w) || SQLSCRIPT_STATEMENT_STARTERS.has(w)) && this.text(k - 1) !== '(' && this.text(k + 1) !== '(') return;
    }
    const { byHeader } = sqlFunctionBlocks(this.code);
    /** The open parentheses: the built-in function of a call, with the index of the argument at `k`. */
    const parens: { readonly call?: string; argument: number }[] = [];
    for (let k = from; k < to; k++) {
      const block = byHeader.get(k);
      if (block) {
        k = block.end;
        continue;
      }
      const x = this.text(k);
      const paren = parens[parens.length - 1];
      if (x === '(') {
        const groups = k === from || this.boundsOperand(k - 1, '([');
        const call = !groups && isScalarFunction(this.up(k - 1)) && this.text(k - 2) !== '.' ? this.up(k - 1) : undefined;
        if ((groups || call) && !this.isQueryStart(k + 1)) parens.push({ argument: 0, ...(call ? { call } : {}) });
        else k = this.matchClose(k, to);
        continue;
      }
      if (x === ')') parens.pop();
      else if (x === ',' && paren) paren.argument++;
      if (!this.isName(k)) continue;
      const u = this.up(k);
      // `ROUND(x, 2, ROUND_HALF_UP)`
      if (u && paren?.call && takesKeyword(paren.call, paren.argument)) continue;
      if (u && (KEYWORDS.has(u) || TYPES.has(u) || FUNCTIONS.has(u) || u.startsWith('#'))) continue;
      if ((k === from || this.boundsOperand(k - 1, '([')) && (k + 1 === to || this.boundsOperand(k + 1, ')]')) && this.isUndeclared(k)) this.usesUndeclared(k);
    }
  }

  /** `true` for a word between operands: `AND`, `IN`, `THEN`, ... */
  private joinsOperands(k: number): boolean {
    return EXPR_INFIX_DIRECT.has(this.up(k)) || this.is(k, /^(?:NOT|IS|CASE|WHEN|THEN|ELSE|END)$/);
  }

  /** `true` when the token at `k` ends the operand next to it: an operator, a `,`, a bracket of `brackets`, a joining word. */
  private boundsOperand(k: number, brackets: string): boolean {
    const x = this.text(k);
    if (this.t(k)?.type === 'word') return this.joinsOperands(k);
    return x === ',' || brackets.includes(x) || /^(?:[-+*/=<>]|\|\||<=|>=|<>|!=|\.\.)$/.test(x);
  }

  /** `true` when `sym` is declared with a built-in scalar type. */
  private hasScalarType(sym: SqlScriptSymbol): boolean {
    const { type } = sym.detail;
    const k = type ? this.code.findIndex((t) => t.start === type.start) : -1;
    return k >= 0 && this.isScalarType(k, type!.end);
  }

  /** `true` when the type that starts at `k` and ends at the offset `end` is a built-in scalar type. */
  private isScalarType(k: number, end: number): boolean {
    if (!TYPES.has(this.up(k))) return false;
    for (let j = k + 1; j < this.code.length && this.code[j].start < end; j++) if (this.code[j].text.toUpperCase() === 'ARRAY') return false;
    return true;
  }

  /** Resolves an `SQL FUNCTION` of a query outside every routine (§8.2). */
  resolveQueryFunction(block: SqlFunctionBlock): void {
    this.limit = this.code.length - 1;
    this.stack = [];
    this.root = null;
    this.sqlFunction(block, 'sql');
  }

  /**
   * An `SQL FUNCTION` in a query (§8.2): a scope of its own with its parameters and declarations. The values of the
   * parameters are read in the scope around it, in the context `ctx`.
   */
  private sqlFunction(block: SqlFunctionBlock, ctx: Context): void {
    const { header, begin, end } = block;
    const open = this.text(header + 2) === '(' ? header + 2 : -1;
    const close = open < 0 ? header + 1 : this.matchClose(open, begin);
    const parameters = open < 0 ? [] : this.segments(open + 1, close);
    for (const [a, b] of parameters) {
      const arrow = this.findStop(a, (k) => this.text(k) === '=>', b);
      this.walk(arrow + 1, b, ctx);
    }

    const { routine, root, stack, limit, uses } = this;
    this.routine = {
      start: this.code[header].start,
      end: this.code[end].end,
      bodyStart: this.code[begin].start,
      name: '',
      qualifier: '',
      kind: 'sql-function',
      parametersRead: parameters.every(([a, b]) => this.parameterName(a, b) >= 0),
      // without a root, the query stands outside every routine
      inLibrary: root !== null && routine.inLibrary,
    };
    const returns = this.up(close + 1) === 'RETURNS' ? this.span(close + 2, begin - 1) : undefined;
    if (returns) this.routine = { ...this.routine, returns };
    this.sqlFunctions.push(this.routine);
    if (!this.routine.parametersRead) this.uses = null;
    this.stack = [...stack];
    this.limit = end;
    this.root = this.pushScope(header);
    if (open >= 0) this.parameters(open + 1, close);
    if (returns) this.sqlFunctionReturns(close + 2, begin);
    this.body(this.blockOption(begin + 1), end);

    this.routine = routine;
    this.root = root;
    this.stack = stack;
    this.limit = limit;
    this.uses = uses;
  }

  /** The text `[from, to)` after the `RETURNS` of an `SQL FUNCTION`: `<name> <type> {, ...}` declares names, a type none. */
  private sqlFunctionReturns(from: number, to: number): void {
    for (const [a, b] of this.segments(from, to)) {
      const type = this.t(a + 1);
      if (a + 1 < b && this.isName(a) && (type?.type === 'word' || type?.type === 'qident') && this.up(a + 1) !== 'ARRAY') {
        this.declare('parameter', a, this.root, { mode: 'RETURNS', type: this.span(a + 1, b - 1) });
        this.typeRegion(a + 1, b);
      } else {
        this.typeRegion(a, b);
      }
    }
  }

  /** The normalized name parts of the tokens `[first, last)` (`<part> . <part> ...`), joined with `.`. */
  private qualifierOf(first: number, last: number): string {
    return this.partsOf(first, last).join('.');
  }

  /** The normalized name parts of the tokens `[first, last)` (`<part> . <part> ...`). */
  private partsOf(first: number, last: number): string[] {
    const parts: string[] = [];
    for (let k = first; k < last; k += 2) parts.push(normalizeSqlScriptName(this.code[k]));
    return parts;
  }

  /** Index of the name of the parameter `[a, b)` after its annotations and mode, or `-1` when it has none. */
  private parameterName(a: number, b: number): number {
    let k = a;
    while (this.text(k) === '@' && this.t(k + 1)?.type === 'word' && this.text(k + 2) === '(') k = this.matchClose(k + 2, b) + 1;
    if (this.is(k, /^(?:IN|OUT|INOUT)$/) && this.isName(k + 1)) k++;
    return k < b && this.isName(k) ? k : -1;
  }

  /** `[IN | OUT | INOUT] <name> <type> [DEFAULT <v> | => <v>]` at each top-level comma (§8.2 parameters). */
  private parameters(from: number, to: number): void {
    for (const [a, b] of this.segments(from, to)) {
      const k = this.parameterName(a, b);
      if (k < 0) continue;
      const mode: SqlScriptSymbolDetail['mode'] = this.is(k - 1, /^(?:IN|OUT|INOUT)$/) && k - 1 >= a ? (this.up(k - 1) as 'IN' | 'OUT' | 'INOUT') : 'IN';
      const typeEnd = this.findStop(k + 1, (j) => this.up(j) === 'DEFAULT' || this.text(j) === '=>', b);
      const value = typeEnd < b ? this.span(typeEnd + 1, b - 1) : undefined;
      this.declare('parameter', k, this.root, {
        mode,
        type: this.span(k + 1, typeEnd - 1),
        ...(value ? { initializer: { operator: this.text(typeEnd), value } } : {}),
      });
      this.typeRegion(k + 1, typeEnd);
    }
  }

  /** `RETURNS <name> <type> {, ...}` of a scalar function declares parameters; `RETURNS TABLE (...)` columns. */
  private returns(header: ParsedRoutineHeader): void {
    if (header.returnsIdx < 0) return;
    const end = this.returnsEnd(header);
    if (header.returnKind === 'table') {
      this.typeRegion(header.returnsIdx + 1, end);
      return;
    }
    for (const [a, b] of this.segments(header.returnsIdx + 1, end)) {
      const tok = this.t(a);
      if (tok && (tok.type === 'word' || tok.type === 'qident') && header.returnVarNames.has(normalizeSqlScriptName(tok))) {
        this.declare('parameter', a, this.root, { mode: 'RETURNS', type: this.span(a + 1, b - 1) });
        this.typeRegion(a + 1, b);
      } else {
        this.typeRegion(a, b);
      }
    }
  }

  /** The transition rows and tables of a trigger: `REFERENCING { OLD | NEW } { ROW | TABLE } [AS] <name>` (§8.2). */
  private transitions(list: readonly HeaderTransition[], [first, next]: readonly [number, number]): void {
    this.objectName(first);
    const table = this.span(first, next - 1);
    if (!table) return;
    for (const { records, shape, nameIdx } of list) {
      // `NEW ROW FOR EACH ROW`: the name is still missing
      if (this.isName(nameIdx)) this.declare('transition', nameIdx, this.root, { transition: { records, shape, table } });
    }
  }

  /** Index of the token that ends the text after `RETURNS`: the next header clause, `AS` or `BEGIN`. */
  private returnsEnd(header: ParsedRoutineHeader): number {
    const next = header.clauses.map((c) => c.tokIdx).filter((idx) => idx > header.returnsIdx);
    return Math.min(...next, header.asIdx >= 0 ? header.asIdx : header.beginIdx);
  }

  /**
   * A type: `TABLE (...)` / `ROW (...)` column lists are columns, `LIKE :t` reads a table variable, `LIKE t` and
   * user-defined type names are objects.
   */
  private typeRegion(from: number, to: number): void {
    for (let k = from; k < to; k++) {
      const t = this.code[k];
      if (this.is(k, /^(?:TABLE|ROW)$/) && this.text(k + 1) === '(') {
        const close = this.matchClose(k + 1, to);
        for (const [a, b] of this.segments(k + 2, close)) {
          this.role(a, 'column');
          this.typeRegion(a + 1, b);
        }
        k = close;
      } else if (this.up(k) === 'LIKE') {
        if (this.t(k + 1)?.type === 'var' || this.isColonQident(k + 1)) {
          this.reference(k + 1);
          k += this.isColonQident(k + 1) ? 2 : 1;
        } else {
          k = this.objectName(k + 1) - 1;
        }
      } else if (t.type === 'qident' || (t.type === 'word' && !KEYWORDS.has(t.text.toUpperCase()) && !TYPES.has(t.text.toUpperCase()) && !RESERVED.has(t.text.toUpperCase()))) {
        k = this.objectName(k) - 1;
      }
    }
  }

  // ---- body statements -------------------------------------------------------------------------------------

  /** Skips `SEQUENTIAL EXECUTION`, `PARALLEL EXECUTION` and `AUTONOMOUS TRANSACTION` after a block opener. */
  private blockOption(i: number): number {
    if (this.is(i, /^(?:SEQUENTIAL|PARALLEL)$/) && this.up(i + 1) === 'EXECUTION') return i + 2;
    if (this.up(i) === 'AUTONOMOUS' && this.up(i + 1) === 'TRANSACTION') return i + 2;
    return i;
  }

  private body(from: number, endIdx: number): void {
    const outer = this.flow;
    const flow = { steps: [] as SqlScriptStep[], uses: false, sound: endIdx < this.code.length };
    this.flow = flow;
    this.statements(from, endIdx);
    if (flow.uses) this.cursorFlows.push({ routine: this.routine, steps: flow.steps, sound: flow.sound });
    this.flow = outer;
  }

  private step(step: SqlScriptStep): void {
    this.flow?.steps.push(step);
  }

  /** Notes that the body has a part that does not read, unless `reads`. */
  private expect(reads: boolean): void {
    if (!reads && this.flow) this.flow.sound = false;
  }

  private statements(from: number, endIdx: number): void {
    const frames: Frame[] = [{ kind: 'root', scopes: [], ...(this.root ? { block: { first: from, scope: this.root } } : {}) }];
    /** The handlers whose statement is not read yet, by the number of frames around them. */
    const handlers: number[] = [];
    const top = (): Frame => frames[frames.length - 1];
    const open = (kind: 'begin' | 'if' | 'loop' | 'while', ...starts: number[]): void => {
      const scopes = starts.map((s) => this.pushScope(s));
      frames.push({ kind, scopes, ...(kind === 'begin' ? { block: { first: i, scope: scopes[0] } } : {}) });
      this.step({ kind: 'block', block: kind });
    };
    const close = (endTok: number): void => {
      const f = frames.pop();
      if (f) for (let n = f.scopes.length; n > 0; n--) this.popScope(endTok);
      this.step({ kind: 'end' });
    };

    let i = from;
    while (i < endIdx) {
      const start = i;
      const x = this.text(i);
      if (x === ';') {
        i++;
        continue;
      }
      // A pragma (`@pushscope(...)`, `@popscope()`) has no `;`: it is no part of the next statement.
      if (x === '@' && this.t(i + 1)?.type === 'word') {
        i += 2;
        if (this.text(i) === '(') i = this.matchClose(i, endIdx) + 1;
        continue;
      }
      // `load: BEGIN ... END load;`: the label is no symbol
      if (isLabelAt(this.code, i)) {
        i += 2;
        continue;
      }
      const w = this.up(i);
      if (w === 'END') {
        if (this.is(i + 1, /^(?:IF|LOOP|WHILE|FOR)$/)) {
          // Closes the block of its kind with the unclosed ones in it; a stray one closes nothing (§8.2).
          const kind = this.up(i + 1).toLowerCase();
          const open = frames.map((f) => f.kind as string).lastIndexOf(kind);
          this.expect(open > 0 && open === frames.length - 1);
          while (open > 0 && frames.length > open) close(i + 1);
          i += 2;
          if (isEndLabelAt(this.code, i)) i++;
        } else {
          this.expect(top().kind === 'begin');
          if (frames.length === 1) break;
          close(i);
          i++;
          if (this.isName(i) && this.text(i + 1) === ';') i++;
        }
      } else if (w === 'BEGIN') {
        const begin = i;
        i = this.blockOption(i + 1);
        open('begin', begin);
      } else if (w === 'IF') {
        const then = this.findStop(i + 1, (k) => this.up(k) === 'THEN', endIdx);
        this.logical(i + 1, then, 'THEN');
        this.expect(this.up(then) === 'THEN');
        open('if', then);
        i = this.blockOption(then + 1);
      } else if ((w === 'ELSEIF' || w === 'ELSE') && top().kind === 'if') {
        const f = top();
        this.popScope(i - 1);
        f.scopes.pop();
        let next = i + 1;
        this.step({ kind: 'branch', last: w === 'ELSE' });
        if (w === 'ELSEIF') {
          next = this.findStop(i + 1, (k) => this.up(k) === 'THEN', endIdx);
          this.logical(i + 1, next, 'THEN');
          this.expect(this.up(next) === 'THEN');
          this.step({ kind: 'then' });
          next++;
        }
        f.scopes.push(this.pushScope(i));
        i = this.blockOption(next);
      } else if (w === 'WHILE') {
        const doIdx = this.findStop(i + 1, (k) => this.up(k) === 'DO', endIdx);
        this.logical(i + 1, doIdx, 'DO');
        this.expect(this.up(doIdx) === 'DO');
        open('while', doIdx);
        i = this.blockOption(doIdx + 1);
      } else if (w === 'LOOP') {
        open('loop', i);
        i = this.blockOption(i + 1);
      } else if (w === 'FOR') {
        i = this.forLoop(i, endIdx, frames);
      } else if (w === 'DECLARE') {
        const handler = this.is(i + 1, /^(?:EXIT|CONTINUE)$/) && this.up(i + 2) === 'HANDLER';
        i = this.declaration(i + 1, false);
        if (handler) {
          this.step({ kind: 'handler', continues: this.up(start + 1) === 'CONTINUE' });
          handlers.push(frames.length);
          continue;
        }
      } else {
        this.expect(w !== 'ELSE' && w !== 'ELSEIF');
        i = this.statement(i, endIdx);
      }
      for (; frames.length <= handlers[handlers.length - 1]; handlers.pop()) {
        // the block ends before the statement of its handler
        this.expect(frames.length === handlers[handlers.length - 1]);
        this.step({ kind: 'end' });
      }
      // A stray `ELSE` / `ELSEIF` (no open `IF`) ends a statement where it starts: always move on.
      if (i <= start) i = start + 1;
    }
    this.expect(frames.length === 1 && handlers.length === 0);
  }

  /**
   * Notes the use of a cursor by the name at `k`. `reads`: the statement has its whole form; another one is not HANA's
   * (`FETCH NEXT c`), or holds the next statement after a missing `;`.
   */
  private cursorUse(verb: SqlScriptCursorUse['verb'], k: number, reads: boolean, into?: readonly SqlScriptSpan[]): SqlScriptCursorUse | undefined {
    this.expect(reads);
    const symbol = this.lookupBare(k);
    if (!reads || !this.flow || (!symbol && !this.isUndeclared(k))) return undefined;
    this.flow.uses = true;
    const tok = this.code[k];
    const visible = symbol ? undefined : this.visibleSymbols().filter((v) => v.kind === 'cursor' && (this.routine.kind !== 'sql-function' || v.routine === this.routine));
    return {
      verb,
      name: normalizeSqlScriptName(tok),
      start: tok.start,
      end: tok.end,
      ...(symbol ? { symbol } : {}),
      ...(visible ? { visible } : {}),
      ...(into ? { into } : {}),
    };
  }

  /** The condition `[from, to)` of an `IF` or `WHILE`, which the word `closer` ends. */
  private logical(from: number, to: number, closer: string): void {
    this.walk(from, to, 'imperative');
    if (this.up(to) === closer) this.operands(from, to);
  }

  /**
   * `FOR <v> IN [REVERSE] <a> .. <b> DO` or `FOR <v> AS <cursor> [(<args>)] DO` (§8.2 loop variable). A head that does
   * not read opens the block, too (§8.2 broken blocks).
   */
  private forLoop(i: number, endIdx: number, frames: Frame[]): number {
    // `DO` is not reserved: `FOR DO` has no name.
    const named = this.isName(i + 1) && this.up(i + 1) !== 'DO';
    let k = named ? i + 2 : i + 1;
    const word = this.is(k, /^(?:IN|AS)$/) ? this.up(k++) : '';
    const cursorIdx = word === 'AS' && this.isName(k) ? k : -1;
    if (word === 'IN') {
      if (this.up(k) === 'REVERSE') k++;
    } else {
      const cursor = this.isName(k) ? this.lookupBare(k) : undefined;
      // Without `AS`, only a cursor is one for sure: `FOR r c DO`.
      if (cursor && (word || cursor.kind === 'cursor')) this.record(cursor, k, 8, 'definite', 'read');
      if (word) k++;
    }
    const doIdx = this.findStop(k, (j) => this.up(j) === 'DO', endIdx);
    if (!(named && word) && this.up(doIdx) !== 'DO') {
      if (named) this.writesUndeclared(this.code[i + 1]);
      frames.push({ kind: 'for', scopes: [this.pushScope(i)] });
      this.expect(false);
      this.step({ kind: 'block', block: 'for' });
      return i + 1;
    }
    this.walk(k, doIdx, 'imperative');
    if (word === 'IN' && this.up(doIdx) === 'DO') this.operands(k, doIdx);
    this.expect(named && word !== '' && this.up(doIdx) === 'DO');
    const cursor = cursorIdx >= 0 ? this.cursorUse('FOR', cursorIdx, k === doIdx || (this.text(k) === '(' && this.matchClose(k, doIdx) === doIdx - 1)) : undefined;
    this.step({ kind: 'block', block: 'for', ...(cursor ? { cursor } : {}) });
    if (!named) {
      frames.push({ kind: 'for', scopes: [this.pushScope(doIdx)] });
      return this.blockOption(doIdx + 1);
    }

    const visible = this.lookupBare(i + 1);
    // A loop variable of a member routine hides a library variable.
    const existing = visible?.kind === 'library-variable' ? undefined : visible;
    const varScope = this.pushScope(i);
    if (existing) this.record(existing, i + 1, 4, 'definite', 'write', false, { via: 'FOR', effectiveAt: this.code[doIdx]?.end });
    else {
      if (word === 'IN' && this.isUndeclared(i + 1)) this.loopsUndeclared(i + 1, frames);
      this.declare('loop-variable', i + 1, varScope, { definition: this.span(i + 2, doIdx - 1) });
    }
    const bodyScope = this.pushScope(doIdx);
    frames.push({ kind: 'for', scopes: [varScope, bodyScope] });
    return this.blockOption(doIdx + 1);
  }

  /**
   * After `DECLARE` (or a header declaration without it) at `i`: variables, a cursor, a condition, or a handler.
   * Returns the index of the terminating `;`, or for a handler the start of its statement.
   */
  private declaration(i: number, header: boolean): number {
    const end = this.findStop(i, () => false);
    if (this.is(i, /^(?:EXIT|CONTINUE)$/) && this.up(i + 1) === 'HANDLER' && this.up(i + 2) === 'FOR') {
      let k = i + 3;
      for (;;) {
        if (this.up(k) === 'SQL_ERROR_CODE') k += 2;
        else if (this.is(k, /^(?:SQLEXCEPTION|SQLWARNING)$/)) k++;
        else if (this.isName(k)) this.condition(k++);
        else break;
        if (this.text(k) !== ',') break;
        k++;
      }
      return k;
    }

    if (this.up(i) === 'CURSOR' && this.isName(i + 1)) {
      const { params, forIdx } = this.cursorQuery(i + 2, end);
      const cursor = this.declare('cursor', i + 1, undefined, { type: params, definition: this.span(forIdx + 1, end - 1) });
      if (cursor) this.step({ kind: 'declare', cursor });
      return end;
    }

    if (!this.isName(i)) {
      this.walk(i, end, 'imperative');
      return end;
    }
    const names = [i];
    let k = i + 1;
    while (this.text(k) === ',' && this.isName(k + 1)) {
      names.push(k + 1);
      k += 2;
    }
    if (this.up(k) === 'CONDITION') {
      this.declare('condition', i, undefined, this.up(k + 1) === 'FOR' ? { definition: this.span(k + 2, end - 1) } : {});
      return end;
    }
    const kind = header ? 'header-declaration' : 'variable';
    // `DECLARE <name> CURSOR [(<params>)] FOR <query>`, the form of other databases: a variable, whose query is read like
    // that of a cursor (an `=` in it starts no initial value)
    if (this.up(k) === 'CURSOR' && names.length === 1) {
      this.cursorQuery(k + 1, end);
      this.declare(kind, i, undefined, { type: this.span(k, end - 1) });
      return end;
    }
    this.typedDeclaration(kind, names, k, end);
    return end;
  }

  /**
   * `[(<params>)] ... FOR <query>` of a cursor at `k`: the query sees the parameters, nothing else does. Parentheses
   * with a query are no parameters: the `FOR` before them is missing.
   */
  private cursorQuery(k: number, end: number): { readonly params: SqlScriptSpan | undefined; readonly forIdx: number } {
    let params: SqlScriptSpan | undefined;
    let paramScope: MutableScope | null = null;
    if (this.text(k) === '(' && !this.isQueryStart(k)) {
      const close = this.matchClose(k, end);
      paramScope = this.pushScope(k);
      for (const [a, b] of this.segments(k + 1, close)) {
        this.declare('cursor-parameter', a, paramScope, { type: this.span(a + 1, b - 1) });
        this.typeRegion(a + 1, b);
      }
      params = this.span(k, close);
      k = close + 1;
    }
    const forIdx = this.findStop(k, (j) => this.up(j) === 'FOR', end);
    this.walk(forIdx + 1, end, 'sql');
    if (paramScope) this.popScope(end);
    return { params, forIdx };
  }

  /** Declares `names` with the text `[k, end)` after them: `[CONSTANT] <type> [(DEFAULT | = | :=) <value>]`. */
  private typedDeclaration(kind: SqlScriptSymbolKind, names: readonly number[], k: number, end: number, extra: SqlScriptSymbolDetail = {}): void {
    const constant = this.up(k) === 'CONSTANT';
    if (constant) k++;
    const typeEnd = this.findStop(k, (j) => this.up(j) === 'DEFAULT' || this.text(j) === '=' || this.text(j) === ':=', end);
    this.typeRegion(k, typeEnd);
    if (typeEnd < end) this.walk(typeEnd + 1, end, this.isQueryStart(typeEnd + 1) ? 'sql' : 'imperative');
    if (typeEnd < end && (end - typeEnd > 2 || this.isScalarType(k, this.code[typeEnd].start))) this.value(typeEnd + 1, end);
    const value = typeEnd < end ? this.span(typeEnd + 1, end - 1) : undefined;
    const detail: SqlScriptSymbolDetail = {
      ...extra,
      ...(constant ? { constant } : {}),
      type: this.span(k, typeEnd - 1),
      ...(value ? { initializer: { operator: this.text(typeEnd), value } } : {}),
    };
    for (const n of names) this.declare(kind, n, undefined, detail);
  }

  /** The bare names of the assigned value `[from, end)`: a table expression has none that is certain. */
  private value(from: number, end: number): void {
    if (!this.isTableExpression(from, end)) this.operands(from, end);
  }

  /** A condition name at `k` (§8.3 row 9); one that names no visible symbol is undeclared (`HANA-LINT-406`). */
  private condition(k: number): void {
    const tok = this.code[k];
    const name = normalizeSqlScriptName(tok);
    const sym = this.lookupBare(k);
    if (sym) {
      this.record(sym, k, 9, 'definite', 'read');
      return;
    }
    if (!this.isUndeclared(k)) return;
    const own = (v: SqlScriptSymbol): boolean => this.routine.kind !== 'sql-function' || v.routine === this.routine;
    const visible = this.visibleSymbols().filter((v) => v.kind === 'condition' && own(v));
    this.undeclaredConditions.push({ name, start: tok.start, end: tok.end, routine: this.routine, visible });
  }

  /** One simple statement starting at `i`; returns the index of its `;` (or of the token that ends it). */
  private statement(i: number, endIdx: number): number {
    const end = this.findStop(i, () => false, endIdx);
    const w = this.up(i);

    if (this.assignment(i, end)) return end;
    if (w === 'MAP_REDUCE' && this.text(i + 1) === '(') {
      this.mapReduce(i, end);
      return end;
    }
    // A procedure call without `CALL`: `demo.p_load(:a, lt_out);`, `"SCHEMA"."lib::proc"(...)`, `lib:check(...)`.
    if (this.isBareCall(i, end)) {
      this.call(i, end);
      return end;
    }

    if (w === 'CALL') {
      this.call(i + 1, end);
    } else if (w === 'EXEC' || (w === 'EXECUTE' && this.up(i + 1) === 'IMMEDIATE')) {
      this.exec(w === 'EXEC' ? i + 1 : i + 2, end);
    } else if (/^(?:OPEN|CLOSE|FETCH)$/.test(w) && this.isName(i + 1)) {
      const cursor = this.lookupBare(i + 1);
      if (cursor) this.record(cursor, i + 1, 8, 'definite', 'read');
      let k = i + 2;
      let into: SqlScriptSpan[] | undefined;
      if (w === 'FETCH' && this.up(k) === 'INTO') {
        const targets = this.segments(k + 1, end).map(([a, b]) => this.span(a, b - 1));
        // `INTO a, , b`
        if (targets.every((t) => t !== undefined)) into = targets;
        k = this.targets(k + 1, end, 'FETCH ... INTO', this.code[end - 1]?.end);
      }
      this.walk(k, end, 'imperative');
      const args = w === 'OPEN' && this.text(k) === '(';
      const use = this.cursorUse(w as 'OPEN' | 'FETCH' | 'CLOSE', i + 1, args ? this.matchClose(k, end) === end - 1 : k === end && (w !== 'FETCH' || into !== undefined), into);
      if (use) this.step({ kind: 'use', use });
    } else if (w === 'SIGNAL' || w === 'RESIGNAL') {
      let k = i + 1;
      // The name ends the statement or comes before `SET`; anything else is the next statement after a missing `;`
      // (`RESIGNAL` / `CALL p();`), unless it names a declared condition.
      const named =
        this.isName(k) &&
        !this.is(k, /^(?:SQL_ERROR_CODE|SET)$/) &&
        (k + 1 >= end || this.up(k + 1) === 'SET' || this.lookupBare(k)?.kind === 'condition');
      if (named) this.condition(k++);
      this.walk(k, end, 'imperative');
      this.step({ kind: 'leave', word: w });
    } else if (w === 'RETURN') {
      this.walk(i + 1, end, this.isQueryStart(i + 1) ? 'sql' : 'imperative');
      this.step({ kind: 'leave', word: w });
    } else if (w === 'BREAK' || w === 'CONTINUE') {
      this.step({ kind: 'leave', word: w });
    } else {
      this.walk(i, end, this.t(i)?.type === 'var' || this.isColonQident(i) ? 'imperative' : 'sql');
    }
    return end;
  }

  /**
   * `<name> [ '[' <i> ']' ] { .<field> } (= | :=) <rhs>` or `(<a>, <b>) = <f>(...)` (§8.3 row 4). An unresolved
   * target bound to a table expression is an implicit table variable (§8.2).
   */
  private assignment(i: number, end: number): boolean {
    if (this.text(i) === '(') {
      const close = this.matchClose(i, end);
      if (this.text(close + 1) !== '=') return false;
      const statement = this.span(i, end - 1);
      for (const [a] of this.segments(i + 1, close)) {
        const sym = this.isName(a) ? this.lookupBare(a) : undefined;
        if (sym) this.record(sym, a, 4, 'definite', 'write', false, { statement, effectiveAt: statement?.end });
        else if (this.isName(a)) this.writesUndeclared(this.code[a]);
      }
      this.walk(close + 2, end, 'imperative');
      return true;
    }
    if (!this.isName(i)) return false;
    // `[<schema>.]<library>:<variable> = <value>` writes a member of a library (§8.2)
    const library = this.text(i + 1) === '.' ? i + 2 : i;
    const member = this.libraryMemberAt(library, true);
    if (member >= 0 && (this.text(member + 1) === '=' || this.text(member + 1) === ':=')) {
      this.objectName(i);
      this.role(member, 'object');
      this.walk(member + 2, end, 'imperative');
      return true;
    }
    let j = i + 1;
    const indexes: Array<[number, number]> = [];
    const fields: number[] = [];
    for (;;) {
      if (this.text(j) === '[') {
        const close = this.matchClose(j, end);
        indexes.push([j + 1, close]);
        j = close + 1;
      } else if (this.text(j) === '.' && (this.t(j + 1)?.type === 'word' || this.t(j + 1)?.type === 'qident')) {
        fields.push(j + 1);
        j += 2;
      } else {
        break;
      }
    }
    if (this.text(j) !== '=' && this.text(j) !== ':=') return false;

    const rhs = j + 1;
    const table = this.isTableExpression(rhs, end);
    const visible = this.lookupBare(i);
    // A library variable is scalar: a query assigned to its name declares a table variable of the member (§8.2).
    const single = end - rhs === (this.isColonQident(rhs) ? 2 : 1);
    const hides = visible?.kind === 'library-variable' && table && !single && indexes.length === 0 && fields.length === 0;
    const sym = hides ? undefined : visible;
    const statement = this.span(i, end - 1);
    if (sym) this.record(sym, i, 4, 'definite', 'write', false, { statement, effectiveAt: statement?.end });
    const value = this.span(rhs, end - 1);
    const tok = this.code[i];
    if (value) {
      this.assignments.push({
        ...(sym ? { symbol: sym } : {}),
        start: tok.start,
        end: tok.end,
        indexed: indexes.length > 0,
        fields: fields.map((f) => normalizeSqlScriptName(this.code[f])),
        operator: { start: this.code[j].start, end: this.code[j].end },
        value,
        routine: this.routine,
      });
    }
    for (const f of fields) this.role(f, 'column');
    for (const [a, b] of indexes) this.walk(a, b, 'imperative');
    this.walk(rhs, end, table ? 'sql' : 'imperative');
    if (!table && (!single || (sym && fields.length === 0 && this.hasScalarType(sym)))) this.operands(rhs, end);
    if (!sym) this.writesUndeclared(tok);
    // Declared after its value: `lt = SELECT * FROM lt` reads the table LT, not the variable being defined.
    if (!sym && table && indexes.length === 0 && fields.length === 0) {
      this.declare('table-variable', i, this.root, { definition: this.span(rhs, end - 1) });
    }
    if (!sym && fields.length === 0 && rhs < end && !table && this.isUndeclared(i)) {
      const write = { name: normalizeSqlScriptName(tok), start: tok.start, end: tok.end, routine: this.routine };
      if (!this.mayBeTable(rhs, end)) this.undeclaredWrites.push(write);
      else if (this.isUserCall(rhs, end)) this.undeclaredCalls.push({ ...write, value: this.span(rhs, end - 1)! });
    }
    return true;
  }

  /**
   * `true` when the value `[i, end)` of an assignment may be a table, so that it declares the target implicitly
   * (type-rules.md `HANA-LINT-405`): one name with or without `:`, a qualified name, or a call alone of a table
   * function, a user-defined or library function, or a qualified name. Literals, operators, `CASE`, `CAST` and the
   * other built-in functions give a scalar, an array or a row.
   */
  private mayBeTable(i: number, end: number): boolean {
    if (end - i === 1) return this.isName(i) || this.t(i)?.type === 'var';
    const t = this.t(i);
    if (!t || (t.type !== 'word' && t.type !== 'qident')) return false;
    let k = i;
    while (this.text(k + 1) === '.' && (this.t(k + 2)?.type === 'word' || this.t(k + 2)?.type === 'qident')) k += 2;
    if (k > i && k + 1 === end) return true;
    const member = this.libraryMemberAt(k, true);
    if (member >= 0) k = member;
    if (this.text(k + 1) !== '(') return false;
    let close = this.matchClose(k + 1, end);
    // `MAP_REDUCE(...) WITH HINT (...)`: a hint after the call keeps it the whole value.
    if (this.is(close + 1, /^WITH$/) && this.is(close + 2, /^HINT$/) && this.text(close + 3) === '(') close = this.matchClose(close + 3, end);
    if (close + 1 !== end) return false;
    if (k > i || t.text.includes(':')) return true;
    const w = this.up(i);
    return t.type === 'qident' || TABLE_FUNCTIONS.has(w) || !FUNCTIONS.has(w);
  }

  /**
   * `true` when the value `[i, end)`, which may be a table, is a call alone of a user-defined function
   * `[<schema> .] <name> ( <args> )`: no library member, and no built-in function written without a qualifier.
   */
  private isUserCall(i: number, end: number): boolean {
    if (!this.isBareCall(i, end)) return false;
    for (let k = i; this.text(k) !== '('; k++) if (this.t(k)?.type === 'var' || (this.t(k)?.type !== 'qident' && this.text(k).includes(':'))) return false;
    return this.text(i + 1) === '.' || this.t(i)?.type === 'qident' || !FUNCTIONS.has(this.up(i));
  }

  /** `true` when the statement `[i, end)` is exactly `<name> {. <name>} ( ... )`, or `<library>: <name> ( ... )`. */
  private isBareCall(i: number, end: number): boolean {
    let k = i;
    for (;;) {
      const t = this.t(k);
      if (!t || (t.type !== 'qident' && !(t.type === 'word' && !RESERVED.has(t.text.toUpperCase())))) return false;
      if (this.text(k + 1) !== '.') break;
      k += 2;
    }
    k = Math.max(k, this.libraryMemberAt(k, true));
    return this.text(k + 1) === '(' && this.matchClose(k + 1, end) + 1 === end;
  }

  /** A subquery, `CE_*`, `APPLY_FILTER`, `UNNEST`, `MAP_MERGE`, or a bare `:<table_variable>` (§8.2). */
  private isTableExpression(i: number, end: number): boolean {
    if (this.isQueryStart(i)) return true;
    const w = this.up(i);
    if ((CE_FUNCTIONS.has(w) || /^(?:APPLY_FILTER|UNNEST|MAP_MERGE)$/.test(w)) && this.text(i + 1) === '(') return true;
    if (this.t(i)?.type === 'var') return i + 1 === end;
    return this.isColonQident(i) && i + 2 === end;
  }

  /** `CALL <name>(<args>)`: a bare whole argument is a write (§8.3 row 7), `x =>` names the callee's parameter. */
  private call(i: number, end: number): void {
    const statement = this.span(i - 1, end - 1);
    let k = this.objectName(i);
    // `"lib":member(...)`, `lib: member(...)`: the library and its member are tokens of their own.
    const libraryAt = k - 1;
    const member = k > i ? this.libraryMemberAt(libraryAt, true) : -1;
    const ownLibrary = member >= 0 && this.text(member + 1) === '(';
    if (ownLibrary) k = member + 1;
    if (this.text(k) !== '(') {
      this.walk(k, end, 'imperative');
      return;
    }
    const close = this.matchClose(k, end);
    const calleeTok = this.t(k - 1);
    let callee = '';
    let library: string | null = null;
    let nameEnd = ownLibrary ? libraryAt : k - 1;
    if (ownLibrary && calleeTok) {
      library = normalizeSqlScriptName(this.code[libraryAt]);
      callee = calleeTok.type === 'var' ? calleeTok.text.slice(1).toUpperCase() : normalizeSqlScriptName(calleeTok);
    } else if (calleeTok && (calleeTok.type === 'word' || calleeTok.type === 'qident')) {
      const calleeText = normalizeSqlScriptName(calleeTok);
      // A library member call `lib:member(...)` is one word: its callee is the member.
      if (calleeTok.type === 'word' && calleeText.includes(':')) {
        library = calleeText.slice(0, calleeText.lastIndexOf(':'));
        callee = calleeText.slice(calleeText.lastIndexOf(':') + 1);
      } else {
        callee = calleeText;
      }
      nameEnd = k - 1;
    }
    const libraryMember = library !== null;
    const qualifier = this.qualifierOf(i, nameEnd);
    const parts = qualifier ? this.partsOf(i, nameEnd) : [];
    const args: SqlScriptCallArg[] = [];
    const site: SqlScriptCall | undefined =
      calleeTok && callee && this.text(close) === ')'
        ? {
            callee,
            qualifier,
            schema: parts.length > 0 ? parts[parts.length - 1] : null,
            libraryMember,
            library,
            nameStart: ownLibrary ? this.code[libraryAt].start : calleeTok.start,
            nameEnd: calleeTok.end,
            args,
            routine: this.routine,
          }
        : undefined;
    this.segments(k + 1, close).forEach(([a0, b], index) => {
      let a = a0;
      let parameter: string | null = null;
      let label: SqlScriptCallArg['parameter'] = null;
      if (this.isName(a) && this.text(a + 1) === '=>') {
        this.role(a, 'object');
        parameter = normalizeSqlScriptName(this.code[a]);
        label = { name: parameter, start: this.code[a].start, end: this.code[a].end };
        a += 2;
      }
      const value = a < b ? { start: this.code[a].start, end: this.code[b - 1].end } : { start: this.code[b - 1]?.end ?? 0, end: this.code[b - 1]?.end ?? 0 };
      args.push({ index, parameter: label, value });
      this.argument(a, b, 'CALL', statement, statement?.end, { callee, index, parameter, ...(site ? { site } : {}) });
    });
    if (site) this.calls.push(site);
  }

  /**
   * `MAP_REDUCE(<input>, <mapper>(...) GROUP BY ... AS <alias>, <reducer>(...))` as a statement: the reducer is a
   * procedure, and its bare whole arguments are the output tables (§8.3 row 7). `<alias>` names the group.
   */
  private mapReduce(i: number, end: number): void {
    const [, mapper, reducer] = this.segments(i + 2, this.matchClose(i + 1, end));
    const open = reducer ? this.objectName(reducer[0]) : end;
    const as = mapper ? mapper[1] - 2 : end;
    if (!reducer || this.text(open) !== '(' || this.up(as) !== 'AS' || !this.isName(as + 1)) {
      this.walk(i + 2, end, 'imperative');
      return;
    }
    this.walk(i + 2, as, 'imperative');
    const alias = normalizeSqlScriptName(this.code[as + 1]);
    const statement = this.span(i, end - 1);
    const close = this.matchClose(open, end);
    for (const [a, b] of this.segments(open + 1, close)) {
      if (!this.isName(a) || (b - a > 1 && this.text(a + 1) !== '.')) {
        this.walk(a, b, 'imperative');
        // `:lt_out` may bind an output table, as in a `CALL`
        if ((b - a === 1 && this.t(a)?.type === 'var') || (b - a === 2 && this.isColonQident(a))) this.writesUndeclared(this.code[b - 1]);
        continue;
      }
      if (normalizeSqlScriptName(this.code[a]) === alias) continue;
      const sym = this.lookupBare(a);
      if (b - a > 1 || (sym && this.hasScalarType(sym))) this.walk(a, b, 'imperative');
      else if (sym) this.record(sym, a, 7, 'definite', 'write', false, { via: 'MAP_REDUCE', effectiveAt: statement?.end });
      else this.declare('table-variable', a, this.root, { definition: statement, boundByCall: true });
    }
    this.walk(close + 1, end, 'imperative');
  }

  /** One argument of `CALL` or `EXEC ... USING`; returns the symbol it names when it is a whole name. */
  private argument(
    a: number,
    b: number,
    via: 'CALL' | 'EXEC ... USING',
    callStatement?: SqlScriptSpan,
    effectiveAt?: number,
    call?: SqlScriptCallArgument
  ): SqlScriptSymbol | undefined {
    const tok = this.t(a);
    if (b - a === 1 && tok && (tok.type === 'word' || tok.type === 'qident') && this.isName(a)) {
      const sym = this.lookupBare(a);
      if (sym) {
        this.record(sym, a, 7, 'definite', 'write', false, { via, effectiveAt, ...(call ? { call } : {}) });
        return sym;
      }
      return via === 'CALL'
        ? this.declare('table-variable', a, this.root, { definition: callStatement, boundByCall: true, ...(call ? { boundBy: call } : {}) })
        : undefined;
    }
    if ((b - a === 1 && tok?.type === 'var') || (b - a === 2 && this.isColonQident(a))) {
      const sym = this.reference(a);
      // `CALL p(:lt_in, :lt_out)` binds an output table variable too
      if (!sym && via === 'CALL') this.writesUndeclared(this.code[b - 1]);
      return sym;
    }
    this.walk(a, b, 'imperative');
    return undefined;
  }

  /** `EXEC | EXECUTE IMMEDIATE <expr> [INTO <names>] [USING <exprs>]`, with the placeholders of §8.3 row 11. */
  private exec(i: number, end: number): void {
    const intoIdx = this.findStop(i, (k) => this.up(k) === 'INTO', end);
    const usingIdx = this.findStop(i, (k) => this.up(k) === 'USING', end);
    const readsIdx = this.findStop(i, (k) => this.up(k) === 'READS', end);
    const exprEnd = Math.min(intoIdx, usingIdx, readsIdx);
    this.walk(i, exprEnd, 'imperative');

    const bound = new Map<string, SqlScriptSymbol>();
    if (intoIdx < end) {
      const stop = Math.min(usingIdx > intoIdx ? usingIdx : end, readsIdx > intoIdx ? readsIdx : end);
      this.targets(intoIdx + 1, stop, 'EXEC ... INTO', this.code[end - 1]?.end, bound);
    }
    if (usingIdx < end) {
      const stop = readsIdx > usingIdx ? readsIdx : end;
      for (const [a, b] of this.segments(usingIdx + 1, stop)) {
        const sym = this.argument(a, b, 'EXEC ... USING', undefined, this.code[end - 1]?.end);
        const tok = this.t(this.isColonQident(a) ? a + 1 : a);
        if (sym && tok) bound.set(normalizeSqlScriptName(tok), sym);
      }
    }
    if (bound.size === 0) return;
    // The literals of the expression are one SQL text: a nested '...' may open in one and close in a later one.
    let inner = false;
    for (let k = i; k < exprEnd; k++) {
      const t = this.code[k];
      if (t.type === 'string') inner = this.placeholders(t, bound, inner);
    }
  }

  /**
   * `:name` placeholders of a string literal, outside the nested `''...''` literals of the SQL (§8.3 row 11).
   * `inner` tells whether the literal starts inside a nested literal; returns whether it ends inside one.
   */
  private placeholders(lit: Token, bound: ReadonlyMap<string, SqlScriptSymbol>, inner: boolean): boolean {
    const s = lit.text;
    const open = s.indexOf("'");
    if (open < 0) return inner;
    for (let p = open + 1; p < s.length - 1; p++) {
      const c = s[p];
      if (c === "'") {
        if (s[p + 1] === "'") {
          inner = !inner;
          p++;
        }
        continue;
      }
      if (c !== ':' || inner || s[p - 1] === ':' || s[p + 1] === ':') continue;
      const m = /^[A-Za-z_][A-Za-z0-9_#$]*/.exec(s.slice(p + 1));
      if (!m) continue;
      const sym = bound.get(m[0].toUpperCase());
      const start = lit.start + p + 1;
      if (sym && !this.seen.has(start)) {
        this.seen.add(start);
        const end = start + m[0].length;
        this.occurrences.push({ symbol: sym, row: 11, kind: 'string', access: null, declaration: false, tokenStart: start - 1, start, end, nameStart: start, nameEnd: end });
      }
      p += m[0].length;
    }
    return inner;
  }

  /**
   * `INTO <name> [, <name>]...` of `SELECT`, `FETCH` and `EXEC` (§8.3 row 5): writes. Collects the bound names
   * into `bound`; returns the index after the list.
   */
  private targets(
    from: number,
    to: number,
    via: SqlScriptWriteSource,
    effectiveAt: number | undefined,
    bound?: Map<string, SqlScriptSymbol>
  ): number {
    let k = from;
    while (k < to) {
      const nt = this.nameToken(k);
      if (!nt || (nt.tok.type === 'word' && !this.isName(k))) break;
      const sym = nt.tok === this.code[k] && nt.tok.type !== 'var' ? this.lookupBare(k) : this.lookup(normalizeSqlScriptName(nt.tok));
      if (sym) {
        this.record(sym, k, 5, 'definite', 'write', false, { via, effectiveAt });
        bound?.set(normalizeSqlScriptName(nt.tok), sym);
      } else {
        this.writesUndeclared(nt.tok);
      }
      k += this.isColonQident(k) ? 2 : 1;
      for (;;) {
        if (this.text(k) === '[') {
          const close = this.matchClose(k, to);
          this.walk(k + 1, close, 'imperative');
          k = close + 1;
        } else if (this.text(k) === '.' && (this.t(k + 1)?.type === 'word' || this.t(k + 1)?.type === 'qident')) {
          this.role(k + 1, 'column');
          k += 2;
        } else {
          break;
        }
      }
      if (this.text(k) !== ',') break;
      k++;
    }
    return k;
  }

  // ---- expressions -----------------------------------------------------------------------------------------

  /** Classifies every name token of `[from, to)` (§8.3 rows 2, 3, 5, 6, 8, 10). */
  private walk(from: number, to: number, ctx: Context): void {
    for (let k = from; k < to && k <= this.limit; k++) {
      const t = this.code[k];
      const block = sqlFunctionBlocks(this.code).byHeader.get(k);
      if (block) {
        this.sqlFunction(block, ctx);
        k = block.end;
        continue;
      }
      if (t.text === '(' && ctx === 'imperative' && this.isQueryStart(k + 1)) {
        const close = this.matchClose(k, to);
        this.walk(k + 1, close, 'sql');
        k = close;
        continue;
      }
      if (ctx === 'sql' && this.up(k) === 'INTO') {
        if (this.is(k - 1, /^(?:INSERT|UPSERT|REPLACE|MERGE)$/)) {
          k = this.insertTarget(k + 1, to, this.is(k - 1, /^INSERT$/)) - 1;
        } else {
          k = this.targets(k + 1, to, 'SELECT ... INTO', this.code[to - 1]?.end) - 1;
        }
        continue;
      }
      if (ctx === 'sql' && this.up(k) === 'SET') this.setTargets(k, to);
      if (ctx === 'sql' && this.up(k) === 'WITH') this.withClause(k, to);
      if (t.type === 'var' || this.isColonQident(k)) {
        this.reference(k);
        if (this.isColonQident(k)) k++;
        k = this.member(k, to);
        // The index of an array or table variable cell (`:arr[i]`, `:lt.c[i]`) is a value, never a column.
        if (this.text(k + 1) === '[') {
          const close = this.matchClose(k + 1, to);
          this.walk(k + 2, close, 'imperative');
          k = close;
        }
        continue;
      }
      if (t.type === 'word' || t.type === 'qident') {
        const member = this.skipLibraryMember(k);
        k = member >= 0 ? member : this.bare(k, ctx);
      }
    }
  }

  /**
   * The table of `INSERT | UPSERT | REPLACE | MERGE INTO` and its column list; returns the next index. `insert`: the
   * statement is `INSERT`, whose `VALUES` into a table variable are recorded (type-rules.md §13).
   */
  private insertTarget(k: number, to: number, insert = false): number {
    let next: number;
    let sym: SqlScriptSymbol | undefined;
    const nameIdx = this.isColonQident(k) ? k + 1 : k;
    if (this.t(k)?.type === 'var' || this.isColonQident(k)) {
      sym = this.lookup(normalizeSqlScriptName(this.code[nameIdx]));
      if (sym) this.record(sym, k, 3, 'definite', 'write', false, { effectiveAt: this.code[to - 1]?.end });
      else this.usesUndeclared(nameIdx);
      next = k + (this.isColonQident(k) ? 2 : 1);
    } else {
      this.tableName(k, 'INTO');
      next = this.objectName(k);
    }
    let columns: [number, number] | undefined;
    if (this.text(next) === '(' && !this.isQueryStart(next)) {
      const close = this.matchClose(next, to);
      for (const [a] of this.segments(next + 1, close)) this.role(a, 'column');
      columns = [next + 1, close];
      next = close + 1;
    }
    if (insert && sym && this.up(next) === 'VALUES' && this.text(next + 1) === '(') {
      this.tableInsert(sym, 'INSERT INTO', nameIdx, columns, next + 1, to);
    }
    return next;
  }

  /** Records an insert of the value list that opens at `open` into the table variable `sym` (type-rules.md §13). */
  private tableInsert(sym: SqlScriptSymbol, form: SqlScriptTableInsert['form'], nameIdx: number, columns: [number, number] | undefined, open: number, to: number): void {
    const close = this.matchClose(open, to);
    if (this.text(close) !== ')' || close === open + 1 || this.isQueryStart(open)) return;
    const values = this.segments(open + 1, close).map(([a, b]) => this.span(a, b - 1));
    if (values.some((v) => !v)) return;
    let names: SqlScriptInsertColumn[] | undefined;
    if (columns) {
      names = [];
      for (const [a, b] of this.segments(columns[0], columns[1])) {
        if (b !== a + 1 || !this.isName(a)) {
          names = undefined;
          break;
        }
        const t = this.code[a];
        names.push({ name: normalizeSqlScriptName(t), start: t.start, end: t.end });
      }
    }
    const name = this.code[nameIdx];
    this.tableInserts.push({
      symbol: sym,
      form,
      // `:lt` is one token: the name starts after the colon.
      start: name.type === 'var' ? name.start + 1 : name.start,
      end: name.end,
      ...(names ? { columns: names } : {}),
      hasColumnList: columns !== undefined,
      values: values as SqlScriptSpan[],
      list: { start: this.code[open].start, end: this.code[close].end },
      routine: this.routine,
    });
  }

  /**
   * A `:name` reference at `k` (§8.3 row 2), or a write through it (row 3): `UPDATE :t`, `DELETE FROM :t`,
   * `:t.INSERT(...)`, `:t.(c1).DELETE(...)`.
   */
  private reference(k: number): SqlScriptSymbol | undefined {
    const nameIdx = this.isColonQident(k) ? k + 1 : k;
    const sym = this.lookup(normalizeSqlScriptName(this.code[nameIdx]));
    if (!sym) {
      if (!this.isOtherColon(k)) this.usesUndeclared(nameIdx);
      return undefined;
    }
    const prev = this.up(k - 1);
    let write = prev === 'UPDATE' || (prev === 'FROM' && this.up(k - 2) === 'DELETE');
    let j = nameIdx + 1;
    let columns: [number, number] | undefined;
    if (this.text(j) === '.') {
      j++;
      if (this.text(j) === '(') {
        const close = this.matchClose(j);
        columns = [j + 1, close];
        j = this.text(close + 1) === '.' ? close + 2 : -1;
      }
      if (j > 0 && TABLE_VARIABLE_METHODS.has(this.up(j)) && this.text(j + 1) === '(') write = true;
      // `:t.INSERT((<values>) [, <index>])`: the first argument is the row.
      if (write && this.up(j) === 'INSERT' && this.text(j + 2) === '(') {
        const args = this.segments(j + 2, this.matchClose(j + 1));
        const [a, b] = args[0] ?? [0, 0];
        if (b > a && this.text(a) === '(' && this.matchClose(a, b) === b - 1) this.tableInsert(sym, 'INSERT operator', nameIdx, columns, a, b);
      }
    }
    this.record(sym, k, write ? 3 : 2, 'definite', write ? 'write' : 'read');
    return sym;
  }

  /** Fields and methods after a reference: `:r.c1`, `:t.(c1, c2).DELETE(...)`. Returns the last index used. */
  private member(k: number, to: number): number {
    let j = k;
    while (this.text(j + 1) === '.') {
      if (this.text(j + 2) === '(') {
        const close = this.matchClose(j + 2, to);
        for (const [a] of this.segments(j + 3, close)) this.role(a, 'column');
        j = close;
      } else if (this.t(j + 2)?.type === 'word' || this.t(j + 2)?.type === 'qident') {
        if (!TABLE_VARIABLE_METHODS.has(this.up(j + 2)) || this.text(j + 3) !== '(') this.role(j + 2, 'column');
        j += 2;
      } else {
        break;
      }
    }
    return j;
  }

  /**
   * `true` for a name in a SQL statement that is an alias: after `AS`, or right after an operand with nothing in
   * between (`SELECT amount total`, `COUNT(*) n`, `FROM orders o`, `FROM :lt t`).
   */
  private isAlias(k: number): boolean {
    const p = this.t(k - 1);
    if (!p) return false;
    if (this.up(k - 1) === 'AS' || sqlFunctionBlocks(this.code).byEnd.has(k - 1)) return true;
    if (p.type === 'qident' || p.type === 'var' || p.type === 'string' || p.text === ')') return true;
    if (p.type !== 'word') return false;
    const w = p.text.toUpperCase();
    return !KEYWORDS.has(w) && !RESERVED.has(w) && !TYPES.has(w) && !FUNCTIONS.has(w);
  }

  /**
   * The common table expressions of `WITH <name> [(<columns>)] AS (<query>) {, ...}` at `k` (§8.3). Each is seen by what
   * follows it in its query, not by its own query: `WITH lt AS (SELECT * FROM lt)` reads the table `LT`.
   */
  private withClause(k: number, to: number): void {
    let end = k;
    for (let depth = 0; end < to && depth >= 0; end++) {
      if (this.text(end) === '(') depth++;
      else if (this.text(end) === ')') depth--;
    }
    for (let j = k + 1; this.isName(j); j++) {
      const nameIdx = j;
      if (this.text(j + 1) === '(') {
        j = this.matchClose(j + 1, to);
        for (const [a] of this.segments(nameIdx + 2, j)) this.role(a, 'column');
      }
      if (this.up(j + 1) !== 'AS' || this.text(j + 2) !== '(') return;
      j = this.matchClose(j + 2, to) + 1;
      this.ctes.push({ name: normalizeSqlScriptName(this.code[nameIdx]), nameIdx, from: j, to: end });
      if (this.text(j) !== ',') return;
    }
  }

  /** `true` when the name at `k` is that of a common table expression that the query at `k` sees. */
  private seesCte(k: number): boolean {
    const name = normalizeSqlScriptName(this.code[k]);
    return this.ctes.some((c) => c.name === name && k >= c.from && k < c.to);
  }

  /** `true` when the bare name at `k` is a common table expression: its definition, `<name>.<column>`, `FROM t, <name>`. */
  private isCte(k: number): boolean {
    if (this.ctes.some((c) => c.nameIdx === k)) return true;
    return this.seesCte(k) && (this.text(k + 1) === '.' || this.isFromItem(k));
  }

  /** `true` for a name after a `,` of a `FROM` clause. */
  private isFromItem(k: number): boolean {
    if (this.text(k - 1) !== ',') return false;
    let depth = 0;
    for (let j = k - 2; j >= 0; j--) {
      const x = this.text(j);
      if (x === ')') depth++;
      else if (x === ';' || (x === '(' && --depth < 0)) return false;
      else if (depth === 0 && this.is(j, /^(?:SELECT|FROM|WHERE|HAVING|BY|SET|VALUES|INTO|WITH)$/)) return this.up(j) === 'FROM';
    }
    return false;
  }

  /** The columns assigned by `SET <c> = ..., <c> = ...` of `UPDATE` / `MERGE` (never values). */
  private setTargets(k: number, to: number): void {
    if (this.isName(k + 1) && this.text(k + 2) === '=') this.role(k + 1, 'column');
    let depth = 0;
    for (let j = k + 1; j < to; j++) {
      const x = this.text(j);
      if (x === '(') depth++;
      else if (x === ')') depth--;
      else if (depth === 0 && this.is(j, /^(?:WHERE|FROM|WHEN)$/)) return;
      else if (depth === 0 && x === ',' && this.isName(j + 1) && this.text(j + 2) === '=') this.role(j + 1, 'column');
    }
  }

  /**
   * Records a one-part table name at `k` that matches a visible symbol (see {@link SqlScriptTableName}), unless it is
   * that of a common table expression.
   */
  private tableName(k: number, keyword: string): void {
    const t = this.t(k);
    if (!t || (t.type !== 'word' && t.type !== 'qident') || this.text(k + 1) === '.' || this.text(k + 1) === '(') return;
    if (t.type === 'word' && (RESERVED.has(t.text.toUpperCase()) || t.text.includes(':'))) return;
    const symbol = this.lookup(normalizeSqlScriptName(t));
    if (symbol && !this.seesCte(k)) this.tableNames.push({ symbol, keyword, start: t.start, end: t.end });
  }

  /** A bare name at `k` (§8.3 rows 6, 8, 10); returns the last index used. */
  private bare(k: number, ctx: Context): number {
    const t = this.code[k];
    const u = t.type === 'word' ? t.text.toUpperCase() : '';
    if (u && RESERVED.has(u)) return k;
    if (this.roles.has(t.start)) return k;
    const prev = this.t(k - 1);
    if (prev?.text === '.') {
      this.role(k, this.roles.get(this.code[k - 2]?.start ?? -1) === 'object' ? 'object' : 'column');
      return k;
    }
    // `UPDATE ... WHERE CURRENT OF <cursor>`
    if (this.up(k - 1) === 'OF' && this.up(k - 2) === 'CURRENT') {
      const cursor = this.lookupBare(k);
      if (cursor?.kind === 'cursor') this.record(cursor, k, 8, 'definite', 'read');
      return k;
    }
    const next = this.t(k + 1);
    if (next?.text === '=>') {
      this.role(k, 'object');
      return k;
    }
    // Before the call check: `CREATE TABLE t (c INT)` is a column list, `FROM tf(:x)` a table function call.
    if (this.is(k - 1, /^(?:FROM|JOIN|UPDATE|UPSERT|TABLE|CALL)$/) || (ctx === 'sql' && this.up(k - 1) === 'USING')) {
      const keyword = this.up(k - 1);
      if (/^(?:FROM|JOIN|UPDATE|UPSERT)$/.test(keyword)) this.tableName(k, keyword);
      let after = this.objectName(k);
      // `CREATE TABLE t (c INT, ...)`, `UPSERT t (c1, c2)`: a column list, not values.
      if (/^(?:TABLE|UPSERT)$/.test(keyword) && this.text(after) === '(' && !this.isQueryStart(after)) {
        const close = this.matchClose(after);
        for (const [a] of this.segments(after + 1, close)) this.role(a, 'column');
        after = close + 1;
      }
      return after - 1;
    }
    if (next?.text === '(') {
      if (!(u && FUNCTIONS.has(u))) this.role(k, 'object');
      return k;
    }
    if (ctx === 'sql' && this.isAlias(k)) {
      this.role(k, 'column');
      return k;
    }
    if (u.includes(':')) return k;
    const sym = this.lookupBare(k);
    if (!sym) return k;
    if (next?.type === 'sysvar' && !next.wsBefore) {
      this.record(sym, k, 8, 'definite', 'read');
      if (sym.kind === 'cursor') this.step({ kind: 'attribute', cursor: sym, name: next.text.slice(2).toUpperCase() });
    } else if (ctx === 'sql' && this.isCte(k)) {
      this.role(k, 'object');
      if (next?.text === '.') this.role(k + 2, 'column');
    } else if (ctx === 'sql') this.record(sym, k, 10, 'ambiguous', null);
    else this.record(sym, k, 6, 'definite', 'read');
    return k;
  }
}

/**
 * Resolves the local symbols of every SQLScript routine in `text`: `CREATE PROCEDURE | FUNCTION | TRIGGER`,
 * headerless HDI routines, `.hdblibrary` member routines and `DO [(...)] BEGIN ... END` blocks (§8.1).
 */
export function resolveSqlScriptSymbols(text: string): SqlScriptSymbolTable {
  const tokens = tokenize(text, { collapseFormatOff: false });
  const code = withoutMacroLines(tokens.filter((t) => !isComment(t)));
  const resolver = new Resolver(code);
  const libraries = resolveRoutines(code, resolver);
  const occurrences = [...resolver.occurrences].sort((a, b) => a.start - b.start);
  return {
    text,
    tokens,
    routines: resolver.routines,
    sqlFunctions: resolver.sqlFunctions,
    symbols: resolver.symbols,
    occurrences,
    roles: resolver.roles,
    tableNames: resolver.tableNames,
    duplicates: resolver.duplicates,
    undeclaredWrites: resolver.undeclaredWrites,
    undeclaredCalls: resolver.undeclaredCalls,
    undeclaredReads: resolver.undeclaredReads,
    undeclaredLoops: resolver.undeclaredLoops,
    undeclaredConditions: resolver.undeclaredConditions,
    assignments: resolver.assignments,
    tableInserts: resolver.tableInserts,
    calls: resolver.calls,
    cursorFlows: resolver.cursorFlows,
    libraries,
  };
}

/**
 * Resolves the routines of `code` from the token `first` on, up to the one that holds the probe of the resolver.
 * Returns the normalized names of the libraries.
 */
function resolveRoutines(code: readonly Token[], resolver: Resolver, first = 0): string[] {
  let libraryEnd = -1;
  let library: MutableScope | undefined;
  const libraries: string[] = [];
  const { byHeader } = sqlFunctionBlocks(code);
  for (let i = first; i < code.length && !resolver.visibleAtProbe; i++) {
    const t = code[i];
    const block = byHeader.get(i);
    if (block) {
      resolver.resolveQueryFunction(block);
      i = block.end;
      continue;
    }
    if (t.type !== 'word' || !HEADER_WORDS.has(t.text.toUpperCase())) continue;
    const inLibrary = i < libraryEnd;
    const prev = code[i - 1];
    if (!inLibrary && i > first && prev && prev.text !== ';') continue;
    const header = parseRoutineHeader(code, i, { inLibrary });
    if (!header || header.beginIdx < 0) continue;
    if (header.kind === 'library') {
      let last = header.kindIdx + 1;
      while (code[last + 1]?.text === '.' && (code[last + 2]?.type === 'word' || code[last + 2]?.type === 'qident')) last += 2;
      const nameTok = code[last];
      if (nameTok && (nameTok.type === 'word' || nameTok.type === 'qident')) libraries.push(normalizeSqlScriptName(nameTok));
      libraryEnd = findBodyEnd(code, header.beginIdx);
      library = resolver.openLibrary(header, i, libraryEnd);
      i = header.beginIdx;
      continue;
    }
    if (header.headerOnly || header.isVirtual || header.isManagementForm) continue;
    if (header.language !== null && header.language !== 'SQLSCRIPT') continue;
    const end = findBodyEnd(code, header.beginIdx);
    resolver.resolveRoutine(header, i, end, inLibrary ? library : undefined);
    i = end;
  }
  return libraries;
}

/** `true` at an offset of a routine or of an `SQL FUNCTION` that the resolver read (§8.1). */
export function isInResolvedRoutine(table: SqlScriptSymbolTable, offset: number): boolean {
  const holds = (r: SqlScriptRoutine): boolean => offset >= r.start && offset <= r.end;
  return table.routines.some(holds) || table.sqlFunctions.some(holds);
}

/** `true` when the text has a SQLScript body: a routine, or an `SQL FUNCTION` of a query. */
export function hasSqlScriptBody(table: SqlScriptSymbolTable): boolean {
  return table.routines.length > 0 || table.sqlFunctions.length > 0;
}

/** The routine or, in a query outside routines, the `SQL FUNCTION` around `routine` that no other one holds. */
export function outermostRoutine(table: SqlScriptSymbolTable, routine: SqlScriptRoutine): SqlScriptRoutine {
  const holds = (r: SqlScriptRoutine): boolean => r.start <= routine.start && routine.end <= r.end;
  return table.routines.find(holds) ?? table.sqlFunctions.find(holds) ?? routine;
}

/** Where the `##IF` / `##ifdef` words of a symbol table start. */
const compilerWords = new WeakMap<SqlScriptSymbolTable, readonly number[]>();

/**
 * `true` when the routine, or the one around an `SQL FUNCTION`, has `##IF` / `##ifdef` conditional compilation: the
 * scopes that the resolver reads in it may be shifted (type-rules.md §9.2).
 */
export function hasConditionalCompilation(table: SqlScriptSymbolTable, routine: SqlScriptRoutine): boolean {
  const { start, end } = outermostRoutine(table, routine);
  let starts = compilerWords.get(table);
  if (!starts) {
    starts = table.tokens.filter((t) => t.type === 'word' && t.text.startsWith('##')).map((t) => t.start);
    compilerWords.set(table, starts);
  }
  return starts.some((at) => at >= start && at < end);
}

/** The symbols visible at a reference (see {@link sqlScriptSymbolsAt}). */
export interface SqlScriptVisibleSymbols {
  /** The text that was resolved: the spans of the symbols point into it. */
  readonly text: string;
  /** The innermost declaration of each name, innermost scope first. */
  readonly symbols: readonly SqlScriptSymbol[];
}

/**
 * The symbol that `name` (normalized, §8.2) names at the start of a statement at `offset`, by the scopes of `table`:
 * the one of the innermost scope that is declared before it.
 */
export function sqlScriptSymbolBefore(table: SqlScriptSymbolTable, name: string, offset: number): SqlScriptSymbol | undefined {
  let found: SqlScriptSymbol | undefined;
  for (const s of table.symbols) {
    if (s.name !== name || s.start >= offset || offset < s.scope.start || offset >= s.scope.end) continue;
    if (!found || s.scope.id > found.scope.id) found = s;
  }
  return found;
}

/** Stands for the reference being typed; no name of the text is expected to equal it. */
const PROBE = 'HANASQL_PROBE$_';

/** Index of the last `CREATE [OR REPLACE] { PROCEDURE | FUNCTION | TRIGGER | LIBRARY }` before `offset`, or 0. */
function lastRoutineStart(code: readonly Token[], offset: number): number {
  const up = (i: number): string => (code[i]?.type === 'word' ? code[i].text.toUpperCase() : '');
  let start = 0;
  for (let i = 0; i < code.length && code[i].start < offset; i++) {
    if (up(i) !== 'CREATE') continue;
    const kind = up(i + 1) === 'OR' && up(i + 2) === 'REPLACE' ? i + 3 : i + 1;
    if (/^(?:PROCEDURE|FUNCTION|TRIGGER|LIBRARY)$/.test(up(kind))) start = i;
  }
  return start;
}

/**
 * The symbols visible at the reference `[start, end)`, its `:` included, which may be incomplete: a lone `:`, or the
 * first letters of a name (§8.9). `null` where the resolver reads no reference: outside every routine it reads, and
 * after broken code that ends its walk.
 */
export function sqlScriptSymbolsAt(text: string, start: number, end: number): SqlScriptVisibleSymbols | null {
  const probed = `${text.slice(0, start)}:${PROBE}${text.slice(end)}`;
  const code = tokenize(probed, { collapseFormatOff: false }).filter((t) => !isComment(t));
  const resolver = new Resolver(code, PROBE);
  resolveRoutines(code, resolver, lastRoutineStart(code, start));
  if (!resolver.visibleAtProbe) return null;
  // `CALL p(lt_out, :`: the statement at the cursor binds its output tables only when it is complete.
  const boundHere = ({ detail: { boundByCall, definition } }: SqlScriptSymbol): boolean =>
    boundByCall === true && definition !== undefined && definition.start <= start && start < definition.end;
  return { text: probed, symbols: resolver.visibleAtProbe.filter((s) => !boundHere(s)) };
}

/**
 * Tells whether the resolver's view of a symbol is certain (§9.2): `false` for a name that two symbols of one scope
 * share, and for every symbol of a routine with `##IF` / `##ifdef` conditional compilation, whose scopes may be shifted.
 */
export function symbolGuard(table: SqlScriptSymbolTable): (symbol: SqlScriptSymbol) => boolean {
  const ambiguous = new Set<number>();
  const byName = new Map<string, SqlScriptSymbol>();
  for (const s of table.symbols) {
    const key = `${s.scope.id}\u0000${s.name}`;
    const first = byName.get(key);
    if (first) ambiguous.add(first.id).add(s.id);
    else byName.set(key, s);
  }
  const conditional = new Map<SqlScriptRoutine, boolean>();
  const isConditional = (routine: SqlScriptRoutine): boolean => {
    let hit = conditional.get(routine);
    if (hit === undefined) conditional.set(routine, (hit = hasConditionalCompilation(table, routine)));
    return hit;
  };
  return (symbol) => !ambiguous.has(symbol.id) && !isConditional(symbol.routine);
}
