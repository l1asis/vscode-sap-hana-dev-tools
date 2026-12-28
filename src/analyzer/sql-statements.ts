/**
 * SQL / SQLScript statement walker and statement-starter validation (`HANA-SYN-041`)
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Follows the compound-statement structure of a SQL section (routine bodies via the consuming header parser,
 * `BEGIN ... END`, `IF / ELSEIF / ELSE`, `WHILE`, `FOR`, `LOOP`, statement-level `CASE`, `DECLARE ... HANDLER`,
 * library member scope) and validates that every statement starts with a valid starter for its scope:
 * a documented SQL statement verb, a SQLScript imperative keyword, a parenthesized query, or an imperative
 * assignment / method-call target (`[:]<ident>[[<expr>] | .<ident>]* (:= | = | .<method>(...))`).
 *
 * Grammar: `docs/specs/grammars/sql-sqlscript.md` §4.1, rules: `docs/specs/diagnostics/syntax-rules.md`.
 * Simple (non-compound) statements and compound-statement conditions are handed to
 * {@link StatementWalkerHooks} so clause-level parsers can validate their tokens.
 */
import { KEYWORDS, RESERVED } from '../formatter/keywords';
import { startsLabeledStatement, type Token } from '../formatter/tokenizer';
import { parseRoutineHeader } from './sql-header';
import { endKindWord, isGeneratedRowEnd, isIdentityCaseAt, isTableVariableColumnList, QUERY_FOR } from './sql-lexical';
import { matchKeywordTypo, suggestSlotKeyword } from './typo';
import { type AnalyzerDiagnostic, type CodeFixSuggestion, type TextEditSpan } from './types';
import {
  ALTER_CLAUSE_NOUNS,
  ALTER_SYSTEM_CLAUSE_WORDS,
  BLOCK_STOPS,
  CASE_BODY_STOPS,
  COLUMN_SLOT_PREV,
  COMPOUND_BOUNDARY_PREV_WORDS,
  DDL_KEYWORDS,
  END_SUFFIXES,
  HEADER_WORDS,
  IF_BODY_STOPS,
  LIBRARY_MEMBER_STARTERS,
  NAME_EQUALS_STATEMENT_WORDS,
  PAREN_EXPRESSION_PREV,
  SET_OPERATORS,
  SQLSCRIPT_STATEMENT_STARTERS,
  SQL_STATEMENT_STARTERS,
  STMT_BLOCK_END_STOP_PREV_WORDS,
  END_COMPOUND_SUFFIXES,
  SUBSELECT_CONTEXT_WORDS,
  UNAMBIGUOUS_STMT_START_WORDS,
  VALID_DDL_MODIFIERS,
  VALID_DDL_NOUNS,
  VALUE_PREV_WORDS,
} from './keyword-sets';
import { isPrivilegeSelect } from './sql-order';
export { SQL_STATEMENT_STARTERS, SQLSCRIPT_STATEMENT_STARTERS } from './keyword-sets';

/** `BEGIN <modifier>` pairs (`BEGIN AUTONOMOUS TRANSACTION`): part of the block header, not a statement. */
export const BLOCK_MODIFIERS: ReadonlyArray<readonly [string, string]> = [
  ['SEQUENTIAL', 'EXECUTION'],
  ['PARALLEL', 'EXECUTION'],
  ['AUTONOMOUS', 'TRANSACTION'],
];

/**
 * `tokens[k]` is the last word of a block modifier (`BEGIN SEQUENTIAL EXECUTION`): a statement starts after it, on the same
 * line or the next, without a `;` before it (`HANA-SYN-020` *Block modifier*).
 */
export function endsBlockModifier(tokens: readonly Token[], k: number): boolean {
  const is = (j: number, word: string): boolean => tokens[j]?.type === 'word' && tokens[j].text.toUpperCase() === word;
  return BLOCK_MODIFIERS.some(([a, b]) => is(k, b) && is(k - 1, a));
}

/** `tokens[i]` and the word after it are `SEQUENTIAL EXECUTION`, the one modifier of a branch or loop body. */
export function isBodyModifier(tokens: readonly Token[], i: number): boolean {
  const is = (k: number, word: string): boolean => tokens[k]?.type === 'word' && tokens[k].text.toUpperCase() === word;
  return is(i, 'SEQUENTIAL') && is(i + 1, 'EXECUTION');
}

export type StatementScope = 'top' | 'block' | 'library';

/**
 * A part of the statement structure (`sql-intellisense.md` §17.2): the tokens `[start, end)`.
 * - `statement`: a statement with its `;`, whose first word is `keyword`; `compound`: it ends with an `END`;
 * - `prefixed`: the same with the pragmas and labels before it;
 * - `declaration`: a declaration between a routine header's `AS` and `BEGIN`, with its `;`;
 * - `header`: a routine header up to its `AS`, the header of a `FOR` loop up to its `DO`, the operand of a `CASE` statement or
 *   the condition of its `WHEN`;
 * - `block`: `BEGIN` ... `END [<label>]`;
 * - `list`: the statements of a block, branch or loop;
 * - `branch`: `IF`, `ELSEIF`, `ELSE` or `WHEN` with its statements; `owner` is the `IF` or `CASE` of the statement.
 */
export interface StatementPart {
  readonly kind: 'statement' | 'prefixed' | 'declaration' | 'header' | 'block' | 'list' | 'branch';
  readonly start: number;
  readonly end: number;
  readonly keyword: string;
  readonly compound: boolean;
  readonly owner?: number;
}

/** A block, loop, `IF` or `CASE` statement and its `END` (`sql-intellisense.md` §2.12), as token indexes. */
export interface StatementBlock {
  /** The `BEGIN`, `IF`, `CASE`, `WHILE`, `FOR` or `LOOP`. */
  readonly start: number;
  /** The `END`; when the block is not `closed`, the token where its statements stop. */
  readonly end: number;
  /** `false` when the `END` is missing or names another kind of block. */
  readonly closed: boolean;
  /** The first word of the routine whose body the block is; `start` for any other block. */
  readonly head: number;
}

export interface StatementWalkerHooks {
  /**
   * Validates one simple statement. `start` is its first token (after prefixes, already validated as a
   * starter) and `end` the index of its terminating `;`, of the stop token that ends it, or EOF. The walker
   * owns statement extents; hooks only inspect `[start, end)`. `handlerBody`: the statement is the action of a
   * `DECLARE EXIT | CONTINUE HANDLER FOR <condition>` header, which no `;` separates from it.
   */
  readonly checkStatement?: (start: number, end: number, scope: StatementScope, handlerBody: boolean) => void;
  /**
   * Validates a cursor declaration between a routine header's `AS` and `BEGIN` (`[DECLARE] CURSOR <c> [(<params>)] FOR
   * <query>`): `start` is its `DECLARE` or `CURSOR`, `end` the index of its `;`.
   */
  readonly checkHeaderCursor?: (start: number, end: number) => void;
  /** Validates an `IF` / `ELSEIF` / `WHILE` condition spanning `[start, end)`; `tokens[end]` is `THEN` / `DO`. */
  readonly checkCondition?: (start: number, end: number, keyword: string) => void;
  /** Validates a bound of `FOR <v> IN [REVERSE] <a> .. <b> DO` spanning `[start, end)`; `tokens[end]` is `..` / `DO`. */
  readonly checkRangeBound?: (start: number, end: number) => void;
  /**
   * An `IF` / `ELSEIF` / `WHILE` condition or a `FOR` range bound from `start` lacks its `THEN` / `DO` (`keyword`) before
   * `tokens[end]`, the `;`, `BEGIN` or `END` that ends the header scan: parses the expression, reports the missing
   * `keyword` after it as `Incomplete <production>: ...` and returns the index where the body starts (`-1`: the
   * expression has another error, or syntax the parser does not model).
   */
  readonly missingKeyword?: (start: number, end: number, keyword: string, production: string) => number;
  /**
   * Receives each part of the structure once its end is known, inner parts first. A block, loop or branch whose `END` is
   * missing is left out, and so is the statement that it ends.
   */
  readonly onPart?: (part: StatementPart) => void;
  /** Receives each block once its `END` is read or found missing, inner blocks first. */
  readonly onBlockEnd?: (block: StatementBlock) => void;
}

export interface SqlStatementOptions {
  readonly languageId: string;
  readonly codeTokens: readonly Token[];
  /** The text that the offsets of the tokens refer to. */
  readonly text: string;
  readonly baseOffset: number;
  /** SAP HANA Cloud is the only target platform. */
  readonly cloudOnly?: boolean;
  /** Validate top-level starters (`false` for headerless HDI artifacts whose root is checked by HANA-SYN-004). */
  readonly validateTopLevel: boolean;
  /** Extra valid top-level starters (headerless roots in `.hdbmigrationtable`). */
  readonly extraTopStarters?: ReadonlySet<string>;
  /** Offsets (relative to the section) whose diagnostics must not be duplicated or that are already broken. */
  readonly isBlocked: (tok: Token) => boolean;
  readonly diagnostics: AnalyzerDiagnostic[];
  readonly hooks?: StatementWalkerHooks;
  /** The diagnostic comes from a token heuristic, which a consuming parser may replace. */
  readonly isHeuristic?: (d: AnalyzerDiagnostic) => boolean;
}

/** `tokens[i]` starts `MAP_REDUCE(...)`, which is a statement when its reducer is a procedure with output tables. */
export function isMapReduceCall(tokens: readonly Token[], i: number): boolean {
  return tokens[i]?.type === 'word' && tokens[i].text.toUpperCase() === 'MAP_REDUCE' && tokens[i + 1]?.text === '(';
}

/** The call `name` (upper case) takes a call of a table function as an argument. */
export const takesFunctionCall = (name: string): boolean => name === 'MAP_MERGE' || name === 'MAP_REDUCE';

/** `tokens[i]` is the `<library>:<member>` (one word) of a call without `CALL`. */
function isLibraryCall(tokens: readonly Token[], i: number): boolean {
  return tokens[i]?.type === 'word' && /^[^:"]+:(?:[^:]+|".*")$/.test(tokens[i].text) && tokens[i + 1]?.text === '(';
}

/** Words after which a library call is an operand, on the next line too (`LIMIT` + newline + `lib:f_max()`). */
const LIBRARY_OPERAND_PREV: ReadonlySet<string> = new Set([...COLUMN_SLOT_PREV, ...PAREN_EXPRESSION_PREV, ...VALUE_PREV_WORDS]);

/**
 * `tokens[i]` starts a statement that is a library call (`LIB:PRINT_LINE('x');`) on a line after a statement without its
 * `;` (`HANA-SYN-025` item 2a). A `;`, the end of the statement list or another such call follows its `)`: a call that
 * anything else goes on with is an operand (`SELECT a` + newline + `lib:f(b) FROM t`).
 */
export function isLibraryCallStatement(tokens: readonly Token[], i: number): boolean {
  const prev = tokens[i - 1];
  if (!isLibraryCall(tokens, i) || (prev?.type === 'word' && LIBRARY_OPERAND_PREV.has(prev.text.toUpperCase()))) return false;
  let k = i;
  while (isLibraryCall(tokens, k) && (k === i || tokens[k].nlBefore > 0)) {
    let depth = 0;
    for (k++; k < tokens.length; k++) {
      const x = tokens[k].text;
      if (x === '(') depth++;
      else if (x === ')' && --depth === 0) break;
      else if (x === ';') return false;
    }
    if (k >= tokens.length) return false;
    k++;
  }
  const next = tokens[k];
  return !next || next.text === ';' || (next.type === 'word' && BLOCK_STOPS.has(next.text.toUpperCase()));
}

/**
 * `tokens[i]` starts `[<schema>.]<library>:<member> =` or `[<schema>.]<library>:<procedure>(` at the start of a statement.
 * Blanks may stand around the `:` (sql-sqlscript.md §4.1b), so `lib: v = 1` writes a member and has no label. A member
 * holds one value, so `l: lt = SELECT ...` writes none.
 */
export function isLibraryTarget(tokens: readonly Token[], i: number): boolean {
  const isLibrary = (k: number): boolean => isNameToken(tokens[k]) && !(tokens[k].type === 'word' && RESERVED.has(tokens[k].text.toUpperCase()));
  let j = i;
  if (tokens[j + 1]?.text === '.' && isLibrary(j)) j += 2;
  if (!isLibrary(j)) return false;
  const at = tokens[j + 1];
  let after: number;
  if (at?.type === 'var') after = j + 2;
  else if (at?.type === 'punct' && at.text === ':' && isLibrary(j + 2)) after = j + 3;
  else return false;
  const op = tokens[after]?.text;
  if (op === '(') return true;
  if (op !== '=' && op !== ':=') return false;
  // glued, it is meant as a member, also with a query
  const next = tokens[after + 1];
  return !(tokens[after - 1].wsBefore && next?.type === 'word' && /^(?:SELECT|WITH)$/i.test(next.text));
}

/** Returns `true` when `tokens[i]` starts an imperative assignment / method-call target. */
export function isImperativeTarget(tokens: readonly Token[], i: number): boolean {
  const t = tokens[i];
  if (!t) return false;
  // Multi-target assignment from a multi-output scalar UDF: `(i, j) = SUDF(...);`
  if (t.text === '(') {
    let j = i + 1;
    for (;;) {
      const v = tokens[j];
      if (!v || (v.type !== 'word' && v.type !== 'qident' && v.type !== 'var')) return false;
      j++;
      if (tokens[j]?.text === ',') {
        j++;
        continue;
      }
      return tokens[j]?.text === ')' && (tokens[j + 1]?.text === '=' || tokens[j + 1]?.text === ':=');
    }
  }
  // Library member procedure call: `lib:proc(...)` (tokenized as one word).
  if (isLibraryCall(tokens, i) || isLibraryTarget(tokens, i)) return true;
  let j = i;
  if (t.type === 'var' || t.type === 'qident') {
    j++;
  } else if (t.type === 'word') {
    j++;
    if (tokens[j]?.type === 'var' && !tokens[j].wsBefore) j++; // `lib:member`
  } else {
    return false;
  }
  let lastWasMember = false;
  for (;;) {
    const n = tokens[j];
    if (n?.text === '.' && (tokens[j + 1]?.type === 'word' || tokens[j + 1]?.type === 'qident')) {
      j += 2;
      lastWasMember = true;
    } else if (n?.text === '.' && isTableVariableColumnList(tokens, j + 1)) {
      // Column list of a table variable operation: `:tv.(a, b).INSERT(...)`, `tv.(a, b)[1] = (...)`
      while (tokens[j].text !== ')') j++;
      j++;
      lastWasMember = false;
    } else if (n?.text === '[') {
      let depth = 0;
      for (; j < tokens.length; j++) {
        if (tokens[j].text === '[') depth++;
        else if (tokens[j].text === ']' && --depth === 0) break;
        else if (tokens[j].text === ';') return false;
      }
      j++;
      lastWasMember = false;
    } else {
      break;
    }
  }
  const op = tokens[j]?.text;
  return op === '=' || op === ':=' || (op === '(' && lastWasMember);
}

/** Lookup key of a variable name token: `:lt` -> `LT`, `lt` -> `LT`, `"Lt"` -> `Lt`. */
export function variableKey(t: Token): string {
  if (t.type === 'var') return t.text.slice(1).toUpperCase();
  if (t.type === 'qident') return t.text.slice(1, -1).replace(/""/g, '"');
  return t.text.toUpperCase();
}

const isNameToken = (t: Token | undefined): t is Token => !!t && (t.type === 'word' || t.type === 'qident');

/** Words after which a statement starts (`ELSEIF` is followed by a condition, not a statement). */
const STATEMENT_BOUNDARY_PREV: ReadonlySet<string> = new Set([...COMPOUND_BOUNDARY_PREV_WORDS].filter((w) => w !== 'ELSEIF'));

/**
 * Variables of a SQL section (`HANA-SYN-025` item 2a): names declared with `DECLARE` (`DECLARE a, b INT`),
 * routine parameters (`IN | OUT | INOUT <v> <type>`), `FOR` loop variables (`FOR <v> IN | AS`), and targets
 * of an assignment that starts a statement (`<v> = SELECT ...`, `<v>[1] = 2`, `<v> := 1`).
 */
export function collectSectionVariables(tokens: readonly Token[]): ReadonlySet<string> {
  const out = new Set<string>();
  const up = (k: number): string => (tokens[k]?.type === 'word' ? tokens[k].text.toUpperCase() : '');
  for (let k = 0; k < tokens.length; k++) {
    const w = up(k);
    if (w === 'DECLARE') {
      if (up(k + 1) === 'CURSOR' || ((up(k + 1) === 'EXIT' || up(k + 1) === 'CONTINUE') && up(k + 2) === 'HANDLER')) continue;
      for (let j = k + 1; isNameToken(tokens[j]); j += 2) {
        out.add(variableKey(tokens[j]));
        if (tokens[j + 1]?.text !== ',') break;
      }
    } else if ((w === 'IN' || w === 'OUT' || w === 'INOUT') && isNameToken(tokens[k + 1]) && isNameToken(tokens[k + 2])) {
      out.add(variableKey(tokens[k + 1]));
    } else if (w === 'FOR' && isNameToken(tokens[k + 1]) && (up(k + 2) === 'IN' || up(k + 2) === 'AS')) {
      out.add(variableKey(tokens[k + 1]));
    } else if (tokens[k].type === 'word' || tokens[k].type === 'qident' || tokens[k].type === 'var') {
      const p = tokens[k - 1];
      const atStatementStart = !p || p.text === ';' || (p.type === 'word' && STATEMENT_BOUNDARY_PREV.has(p.text.toUpperCase()));
      // `<v> = SELECT` is a table variable assignment wherever it stands: a query operand needs parentheses.
      const assignsQuery = (tokens[k + 1]?.text === '=' || tokens[k + 1]?.text === ':=') && (up(k + 2) === 'SELECT' || up(k + 2) === 'WITH');
      if ((atStatementStart || assignsQuery) && isImperativeTarget(tokens, k)) out.add(variableKey(tokens[k]));
    }
  }
  return out;
}

/**
 * What a `WITH` at `tokens[i]` starts (`HANA-SYN-025` item 2a): `'statement'` for `WITH SQL STATISTICS INTO ... DO`,
 * `'query'` for a common table expression (`WITH c [(<columns>)] AS (`, or `WITH c [(<columns>)] (SELECT` without its
 * `AS`), which belongs to a preceding statement the way a `SELECT` does, and `null` for a clause (`WITH HINT (...)`,
 * `WITH PARAMETERS (...)`).
 */
export function withStart(tokens: readonly Token[], i: number): 'statement' | 'query' | null {
  const up = (k: number): string => (tokens[k]?.type === 'word' ? tokens[k].text.toUpperCase() : '');
  if (up(i) !== 'WITH') return null;
  if (up(i + 1) === 'SQL' && up(i + 2) === 'STATISTICS') return 'statement';
  if (!isNameToken(tokens[i + 1])) return null;
  // `WITH c (SELECT ...)`: a common table expression without its `AS` (HANA-SYN-025) still starts a query
  const subqueryAt = (k: number): boolean => tokens[k]?.text === '(' && (up(k + 1) === 'SELECT' || up(k + 1) === 'WITH');
  let k = i + 2;
  if (subqueryAt(k)) return 'query';
  if (tokens[k]?.text === '(') {
    for (let depth = 0; k < tokens.length; k++) {
      if (tokens[k].text === '(') depth++;
      else if (tokens[k].text === ')' && --depth === 0) break;
    }
    k++;
  }
  return (up(k) === 'AS' && tokens[k + 1]?.text === '(') || subqueryAt(k) ? 'query' : null;
}

/**
 * `tokens[i]` starts an assignment or table variable operation whose target is one of `variables`
 * (`<v> = ...`, `<v>[<index>] = ...`, `:<v>.<method>(...)`; see {@link collectSectionVariables}).
 */
export function assignsSectionVariable(tokens: readonly Token[], i: number, variables: ReadonlySet<string>): boolean {
  const t = tokens[i];
  if (!t || (t.type !== 'word' && t.type !== 'qident' && t.type !== 'var')) return false;
  return variables.has(variableKey(t)) && isImperativeTarget(tokens, i);
}

/**
 * Index of the `END` that closes the `CASE` expression at `tokens[k]`, nested expressions included, or `-1` when the
 * expression is not closed before `end`, a `;`, a `BEGIN` or the `)` of a group around it. The `END` of
 * `END IF | WHILE | FOR | LOOP` closes no expression.
 */
export function caseExpressionEnd(tokens: readonly Token[], k: number, end = tokens.length): number {
  let depth = 0;
  let caseDepth = 0;
  for (let j = k; j < end; j++) {
    const t = tokens[j];
    if (t.text === '(') depth++;
    else if (t.text === ')') {
      if (depth-- === 0) return -1;
    } else if (t.text === ';') return -1;
    else if (depth === 0 && t.type === 'word' && tokens[j - 1]?.text !== '.') {
      const up = t.text.toUpperCase();
      if (up === 'BEGIN') return -1;
      if (up === 'CASE') caseDepth++;
      else if (up === 'END') {
        if (END_COMPOUND_SUFFIXES.has(endKindWord(tokens, j))) return -1;
        if (--caseDepth === 0) return j;
      }
    }
  }
  return -1;
}

/**
 * True when the word `targetWord` (`THEN`, `DO`) follows `tokens[startIdx - 1]` at parenthesis depth 0 before the
 * statement ends at `;`, `BEGIN` or `END`. The words of a closed `CASE ... END` expression do not count.
 */
export function hasKeywordBeforeBoundary(tokens: readonly Token[], startIdx: number, targetWord: string): boolean {
  let depth = 0;
  for (let k = startIdx; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.text === '(') {
      depth++;
      continue;
    }
    if (t.text === ')') {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth === 0) {
      if (t.text === ';') return false;
      if (t.type === 'word') {
        const up = t.text.toUpperCase();
        if (up === targetWord) return true;
        if (up === 'BEGIN' || up === 'END') return false;
        if (up === 'CASE') k = Math.max(k, caseExpressionEnd(tokens, k));
      }
    }
  }
  return false;
}

/**
 * `tokens[k]` ends a SQLScript pragma `@name` or `@name(...)`, which prefixes the next statement and is not
 * itself a statement: no `;` follows it (`HANA-SYN-025`).
 */
export function endsPragma(tokens: readonly Token[], k: number): boolean {
  let nameIdx = k;
  if (tokens[k]?.text === ')') {
    let depth = 0;
    for (let b = k; b >= 0; b--) {
      if (tokens[b].text === ')') depth++;
      else if (tokens[b].text === '(' && --depth === 0) {
        nameIdx = b - 1;
        break;
      } else if (tokens[b].text === ';') return false;
    }
  }
  const name = tokens[nameIdx];
  const at = tokens[nameIdx - 1];
  return name?.type === 'word' && at?.text === '@' && !name.wsBefore;
}

/**
 * `tokens[i]` is the `FOR` of a loop header, `FOR <v> IN | AS`: not the `FOR UPDATE` / `FOR SHARE LOCK` clause of a
 * query that continues on its own line.
 */
export function isForLoopHeader(tokens: readonly Token[], i: number): boolean {
  const loopWord = tokens[i + 2]?.type === 'word' ? tokens[i + 2].text.toUpperCase() : '';
  return isNameToken(tokens[i + 1]) && (loopWord === 'IN' || loopWord === 'AS');
}

/** The block of an `SQL FUNCTION` (`sql-sqlscript.md` §4.1b), as token indexes. */
export interface SqlFunctionBlock {
  /** The `SQL` of its header. */
  readonly header: number;
  readonly begin: number;
  /** The `END` that closes it. */
  readonly end: number;
}

export interface SqlFunctionBlocks {
  readonly byHeader: ReadonlyMap<number, SqlFunctionBlock>;
  readonly byBegin: ReadonlyMap<number, SqlFunctionBlock>;
  readonly byEnd: ReadonlyMap<number, SqlFunctionBlock>;
}

const NO_BLOCKS: SqlFunctionBlocks = { byHeader: new Map(), byBegin: new Map(), byEnd: new Map() };

/** The blocks of each token list read so far: several checks ask for the same one. */
const blocksOf = new WeakMap<readonly Token[], SqlFunctionBlocks>();

/**
 * The closed blocks of the `SQL FUNCTION` table references in `tokens`, nested ones included. A block stands inside a
 * query: the query, its parentheses and its clauses go on after the `END`. That `END` stands alone, so a `FOR` after it
 * starts a clause (`END FOR UPDATE`) unless a `FOR` loop of the block is still open.
 */
export function sqlFunctionBlocks(tokens: readonly Token[]): SqlFunctionBlocks {
  let blocks = blocksOf.get(tokens);
  if (!blocks) blocksOf.set(tokens, (blocks = readSqlFunctionBlocks(tokens)));
  return blocks;
}

function readSqlFunctionBlocks(tokens: readonly Token[]): SqlFunctionBlocks {
  const up = (k: number): string => (tokens[k]?.type === 'word' && tokens[k - 1]?.text !== '.' ? tokens[k].text.toUpperCase() : '');
  const isHeader = (k: number): boolean => up(k) === 'SQL' && up(k + 1) === 'FUNCTION' && (tokens[k + 2]?.text === '(' || up(k + 2) === 'RETURNS');
  if (!tokens.some((_, k) => isHeader(k))) return NO_BLOCKS;
  const byHeader = new Map<number, SqlFunctionBlock>();
  const byBegin = new Map<number, SqlFunctionBlock>();
  const byEnd = new Map<number, SqlFunctionBlock>();
  /** `open`: what an `END` can close, innermost last. `headers`: read, and their `BEGIN` is still to come. */
  interface Frame {
    readonly header: number;
    readonly begin: number;
    readonly open: Array<'BEGIN' | 'CASE' | 'FOR'>;
    headers: number[];
  }
  const frames: Frame[] = [{ header: -1, begin: -1, open: [], headers: [] }];
  for (let k = 0; k < tokens.length; k++) {
    const frame = frames[frames.length - 1];
    if (tokens[k].text === ';') frame.headers = [];
    const w = up(k);
    if (isHeader(k)) frame.headers.push(k);
    else if (w === 'BEGIN') {
      const header = frame.headers.pop();
      if (header !== undefined) frames.push({ header, begin: k, open: ['BEGIN'], headers: [] });
      else frame.open.push('BEGIN');
    } else if (w === 'CASE') frame.open.push('CASE');
    else if (w === 'FOR' && isForLoopHeader(tokens, k) && !QUERY_FOR.test(up(k + 1))) frame.open.push('FOR');
    else if (w === 'END' && !isGeneratedRowEnd(tokens, k)) {
      const next = up(k + 1);
      const innermost = frame.open[frame.open.length - 1];
      if (next === 'FOR' && (innermost === 'FOR' || !QUERY_FOR.test(up(k + 2)))) {
        if (innermost === 'FOR') frame.open.pop();
        k++;
        continue;
      }
      if (next === 'IF' || next === 'WHILE' || next === 'LOOP') {
        k++;
        continue;
      }
      // A loop without its `END FOR` ends with the block around it
      while (frame.open[frame.open.length - 1] === 'FOR') frame.open.pop();
      frame.open.pop();
      if (next === 'CASE') k++;
      else if (frame.begin >= 0 && frame.open.length === 0) {
        frames.pop();
        const block = { header: frame.header, begin: frame.begin, end: k };
        byHeader.set(block.header, block);
        byBegin.set(block.begin, block);
        byEnd.set(block.end, block);
      }
    }
  }
  return { byHeader, byBegin, byEnd };
}

/**
 * `tokens[i]` is the `IF`, `WHILE` or `FOR` loop of a compound statement whose `THEN` / `DO` is missing (`HANA-SYN-025`
 * item 9): no `THEN` / `DO` comes before the header's `;`, `BEGIN` or `END`, but an `END IF` / `END WHILE` / `END FOR`
 * follows. The words are reserved, so at a statement start they open the statement; the caller checks that
 * `tokens[i]` starts a statement. The block trackers open the block, so its `END <kind>` is matched, and the statement
 * walker reports the missing keyword after the condition.
 */
export function opensCompoundWithoutKeyword(tokens: readonly Token[], i: number): boolean {
  const up = (k: number): string => (tokens[k]?.type === 'word' ? tokens[k].text.toUpperCase() : '');
  const w = up(i);
  const kw = w === 'IF' ? 'THEN' : w === 'WHILE' || w === 'FOR' ? 'DO' : '';
  if (!kw || (w === 'FOR' && !isForLoopHeader(tokens, i))) return false;
  const next = tokens[i + 1]?.text;
  if (next === undefined || next === ';' || next === '=' || next === ':=' || next === '.' || next === '[' || next === ',') return false;
  if (hasKeywordBeforeBoundary(tokens, i + 1, kw)) return false;
  for (let k = i + 2; k < tokens.length; k++) if (up(k) === w && up(k - 1) === 'END') return true;
  return false;
}

/**
 * `tokens[i]` starts the action of an exception handler: it follows a complete header
 * `DECLARE [EXIT | CONTINUE] HANDLER FOR <condition>, ...`, where a condition is `SQL_ERROR_CODE <n>`, `SQLEXCEPTION` or
 * a condition name. The action is any statement, a compound one included, and no `;` precedes it.
 */
export function startsHandlerAction(tokens: readonly Token[], i: number): boolean {
  const up = (k: number): string => (tokens[k]?.type === 'word' ? tokens[k].text.toUpperCase() : '');
  let k = i - 1;
  for (;;) {
    if (tokens[k]?.type === 'number' && up(k - 1) === 'SQL_ERROR_CODE') k -= 2;
    else if (isNameToken(tokens[k])) k--;
    else return false;
    if (tokens[k]?.text !== ',') break;
    k--;
  }
  return up(k) === 'FOR' && up(k - 1) === 'HANDLER';
}

/** Tokens after which the statement goes on past the line end (`HANA-SYN-025` item 2a). */
const CONTINUES_ON_NEXT_LINE = new Set<string>([';', ',', '(', '[', '.', '::', ':=', '=', '=>', ...STMT_BLOCK_END_STOP_PREV_WORDS]);

/**
 * `tokens[i]` starts a line, and the token before it is no operator, punctuation, word of catalog role
 * `block-end-stop-prev`, pragma, block modifier or handler header: the statement on the previous line is not continued.
 * The kind word of `END FOR | IF | LOOP | WHILE` (catalog role `end-compound-suffix`) ends its statement. A statement
 * starter here begins a new statement, and the `;` before it is missing (`HANA-SYN-025` item 2a).
 */
export function startsLineAfterOpenStatement(tokens: readonly Token[], i: number): boolean {
  const tok = tokens[i];
  const prev = tokens[i - 1];
  // `l:` + newline + `LOOP`: the label belongs to the statement
  if (!tok || !prev || tok.nlBefore === 0 || prev.type === 'op' || prev.text === ':') return false;
  const prevUp = prev.type === 'word' ? prev.text.toUpperCase() : prev.text;
  const endsCompound = END_COMPOUND_SUFFIXES.has(prevUp) && tokens[i - 2]?.type === 'word' && tokens[i - 2].text.toUpperCase() === 'END';
  if (!endsCompound && CONTINUES_ON_NEXT_LINE.has(prevUp)) return false;
  return !endsPragma(tokens, i - 1) && !endsBlockModifier(tokens, i - 1) && !startsHandlerAction(tokens, i);
}

/**
 * `tokens[i]` starts an assignment (`<name> = ...`, `<name>[<index>] = ...`, `<name>.<field> = ...`) on a line after a
 * statement of a block that takes no `<name> = ...`, so the `;` before it is missing whether or not the name is known
 * (`HANA-SYN-025` item 2a). The caller checks that `tokens[i]` lies in a block's statement list at parenthesis depth 0
 * and that the token before it does not continue the statement.
 */
export function assignsAfterCompleteStatement(tokens: readonly Token[], i: number): boolean {
  const t = tokens[i];
  const up = (k: number): string => (tokens[k]?.type === 'word' ? tokens[k].text.toUpperCase() : '');
  if (!isNameToken(t) || RESERVED.has(up(i)) || !isImperativeTarget(tokens, i)) return false;
  // A method call (`lt.INSERT(...)`) is no assignment
  let op = i + 1;
  for (let brackets = 0; op < tokens.length; op++) {
    const x = tokens[op].text;
    if (x === '[') brackets++;
    else if (x === ']') brackets--;
    else if (brackets === 0 && (x === '=' || x === ':=' || x === '(')) break;
  }
  if (tokens[op]?.text === '(') return false;

  // Back to the start of the statement, over `CASE ... END`, nested blocks and parentheses
  let start = i;
  let depth = 0;
  let selects = false;
  let sets = 0;
  for (let k = i - 1; k >= 0; k--) {
    const x = tokens[k].text;
    const w = up(k);
    if (x === ')' || x === ']' || w === 'END') depth++;
    else if (depth > 0) {
      if (x === '(' || x === '[' || w === 'CASE' || w === 'BEGIN') depth--;
    } else if (x === ';' || STATEMENT_BOUNDARY_PREV.has(w)) break;
    else if (w === 'SELECT') selects = true;
    else if (w === 'SET') sets++;
    start = k;
  }
  const first = up(start);
  if (start === i || selects || NAME_EQUALS_STATEMENT_WORDS.has(first)) return false;
  if (first === 'SIGNAL' || first === 'RESIGNAL') return up(i) !== 'MESSAGE_TEXT';
  if (sets > (first === 'SET' ? 1 : 0)) return false;
  if (first === 'DECLARE') {
    let j = start + 1;
    while (isNameToken(tokens[j])) {
      j++;
      if (tokens[j]?.text !== ',') break;
      j++;
    }
    if (up(j) === 'CONSTANT') j++;
    return j < i; // `DECLARE v` + newline + `my_type = 1;`: the name is the type
  }
  return true;
}

/** `tokens[i]` is the type of `DECLARE <name> {, <name>} [CONSTANT] <type>`: `DECLARE n` + newline + `INTEGER := 1;`. */
export function isDeclaredType(tokens: readonly Token[], i: number): boolean {
  const up = (k: number): string => (tokens[k]?.type === 'word' ? tokens[k].text.toUpperCase() : '');
  let k = up(i - 1) === 'CONSTANT' ? i - 2 : i - 1;
  while (isNameToken(tokens[k]) && tokens[k - 1]?.text === ',') k -= 2;
  return isNameToken(tokens[k]) && up(k - 1) === 'DECLARE';
}

/** `tokens[i]` and the `:` after it can be a label: a name that is not reserved. */
const isLabelName = (tokens: readonly Token[], i: number): boolean =>
  isNameToken(tokens[i]) &&
  !(tokens[i].type === 'word' && RESERVED.has(tokens[i].text.toUpperCase())) &&
  tokens[i + 1]?.type === 'punct' &&
  tokens[i + 1].text === ':';

/**
 * `tokens[i]` is the label of a statement: `l: BEGIN`, `"l": IF`, `l: SELECT`, `l: lt = SELECT` (sql-sqlscript.md §4.1).
 * Only what cannot be a library member (`lib: v = 1`) or a variable (`:"v"`) follows it, so the readers need not know
 * that a statement starts at `i`.
 */
export function isLabelAt(tokens: readonly Token[], i: number): boolean {
  if (!isLabelName(tokens, i)) return false;
  const labeled = tokens[i + 2];
  const next = tokens[i + 3];
  if (!labeled) return false;
  if (labeled.type === 'word' && startsLabeledStatement(labeled.text, next)) return true;
  if (labeled.type === 'var') return next?.text === '.';
  if (labeled.text === '(') {
    let k = i + 3;
    while (tokens[k]?.text === '(') k++;
    return tokens[k]?.type === 'word' && /^(?:SELECT|WITH)$/i.test(tokens[k].text);
  }
  if (!isNameToken(labeled) || !labeled.wsBefore) return false;
  // `l: lt[1] = ...`, `l: lt.c[1] = ...`, `l: lt = SELECT ...`, `l: m: LOOP`
  if (next?.text === '[' || next?.text === '.') return true;
  if (next?.text === '=' || next?.text === ':=') return /^(?:SELECT|WITH)$/i.test(tokens[i + 4]?.text ?? '');
  return isLabelAt(tokens, i + 2);
}

/**
 * {@link isLabelAt} at the start of a statement, where a name and a `:` are a label before anything but a library member:
 * also in code that is broken (`l: ;`, `l: SELCT`). Not in `OPEN :"c"`, where the `:` belongs to a variable.
 */
function startsWithLabel(tokens: readonly Token[], i: number): boolean {
  if (isLabelAt(tokens, i)) return true;
  if (!isLabelName(tokens, i) || isLibraryTarget(tokens, i)) return false;
  return !(tokens[i + 2]?.type === 'qident' && !tokens[i + 2].wsBefore);
}

/** `tokens[i]` is a verb that starts a statement. */
const isStatementVerb = (t: Token | undefined): boolean =>
  t?.type === 'word' && (SQL_STATEMENT_STARTERS.has(t.text.toUpperCase()) || SQLSCRIPT_STATEMENT_STARTERS.has(t.text.toUpperCase()));

/** The words after an `END` that take a label only on their line: `END IF` + newline + `l;` misses a `;`. */
const LABEL_ON_LINE = /^(?:CASE|IF)$/;

/**
 * `tokens[i]` is the label after an `END`, `END FOR`, `END IF`, `END LOOP` or `END WHILE` (sql-sqlscript.md §4.1): a name
 * before `;`. On a line of its own, a statement verb is no label: `END LOOP` + newline + `BREAK;` misses its `;`. After
 * `END IF`, no name there is one. For readers that do not know the label of the block; the caller knows that the `END`
 * closes one.
 */
export function isEndLabelAt(tokens: readonly Token[], i: number): boolean {
  const up = (k: number): string => (tokens[k]?.type === 'word' ? tokens[k].text.toUpperCase() : '');
  if (!isNameToken(tokens[i]) || tokens[i + 1]?.text !== ';' || END_SUFFIXES.has(up(i)) || up(i) === 'CASE' || up(i) === 'END') return false;
  // not the `UPDATE` of `CASE ... END FOR UPDATE`
  const kind = up(i - 1) !== 'END' && up(i - 2) === 'END' ? endKindWord(tokens, i - 2) : '';
  if (!kind && up(i - 1) !== 'END') return false;
  if (LABEL_ON_LINE.test(kind)) return tokens[i].nlBefore === 0 && !isStatementVerb(tokens[i]);
  return tokens[i].nlBefore === 0 || !isStatementVerb(tokens[i]);
}

/**
 * `tokens[i]` is the label after the `END` that closes a block or loop with the label `label` (`-1`: none), as in
 * {@link isEndLabelAt}, or the last token of the text (`END l`). A statement verb is one only when the block has that
 * label: `END` + newline + `COMMIT;` misses its `;` (`HANA-SYN-025` items 2c and 6a). After `END IF`, the same holds for
 * every name on a line of its own; `suffix` is the word after the `END`.
 */
export function closesWithLabel(tokens: readonly Token[], i: number, label: number, suffix: string | null = null): boolean {
  const t = tokens[i];
  if (!isNameToken(t) || (t.type === 'word' && t.text.toUpperCase() === 'END')) return false;
  const other = suffix && LABEL_ON_LINE.test(suffix) && t.nlBefore > 0;
  if ((other || isStatementVerb(t)) && !(label >= 0 && variableKey(tokens[label]) === variableKey(t))) return false;
  return tokens[i + 1]?.text === ';' || (i + 1 >= tokens.length && t.nlBefore === 0);
}

/**
 * The first token of the statement that `tokens[i]` follows, and its words at depth 0: outside parentheses,
 * `CASE ... END` and blocks, without the parts of a name after a `.`. `block`: the last `BEGIN` of a block in it.
 * `comma`: the last `,` at depth 0, or `-1`.
 */
function statementBefore(
  tokens: readonly Token[],
  i: number
): { readonly start: number; readonly words: readonly number[]; readonly block: number; readonly comma: number } {
  const up = (k: number): string => (tokens[k]?.type === 'word' ? tokens[k].text.toUpperCase() : '');
  const words: number[] = [];
  let start = i;
  let block = -1;
  let comma = -1;
  let depth = 0;
  for (let k = i - 1; k >= 0; k--) {
    const x = tokens[k].text;
    const w = up(k);
    if (x === ')' || x === ']' || (w === 'END' && !isGeneratedRowEnd(tokens, k))) depth++;
    else if (depth > 0) {
      if (x === '(' || x === '[' || w === 'CASE' || w === 'BEGIN') depth--;
      if (w === 'BEGIN' && depth === 0) block = Math.max(block, k);
    } else if (x === ';' || x === '(' || x === '[' || STATEMENT_BOUNDARY_PREV.has(w)) break;
    else if (x === ',') comma = Math.max(comma, k);
    else if (w && tokens[k - 1]?.text !== '.') words.push(k);
    start = k;
    // `DECLARE EXIT HANDLER FOR SQLEXCEPTION x = 1`: the action of the handler
    if (depth === 0 && startsHandlerAction(tokens, k)) break;
  }
  return { start, words: words.reverse(), block, comma };
}

/** `word` starts the header of a branch or loop: a `THEN` or `DO` ends it, and no `;` is missing in it. */
const startsHeader = (word: string): boolean => /^(?:IF|ELSEIF|WHILE|FOR|WHEN)$/.test(word);

/**
 * `tokens[i]` is the `BEGIN` of a nested block after a statement without its `;` (`HANA-SYN-025` item 2a). The caller
 * checks that it starts a line that does not continue the statement. Not the `BEGIN` of an `SQL FUNCTION`, a routine or
 * a `DO` with parameters, and not one after the header of an `IF`, a loop or a handler, whose missing part is reported.
 */
function beginsBlockAfterStatement(tokens: readonly Token[], i: number): boolean {
  const up = (k: number): string => (tokens[k]?.type === 'word' ? tokens[k].text.toUpperCase() : '');
  const { start, words, block } = statementBefore(tokens, i);
  const first = up(start);
  if (start === i || startsHeader(first)) return false;
  if (first === 'CASE' && up(i - 1) !== 'END') return false;
  if (up(start - 1) === 'DO' && tokens[start].text === '(') return false;
  if (words.some((k) => up(k) === 'HANDLER' || (k > block && up(k) === 'FUNCTION' && up(k - 1) === 'SQL'))) return false;
  const definesRoutine = /^(?:CREATE|ALTER|PUBLIC|PRIVATE|PROCEDURE|FUNCTION|TRIGGER|LIBRARY)$/.test(first);
  return !(definesRoutine && words.some((k) => /^(?:PROCEDURE|FUNCTION|TRIGGER|LIBRARY)$/.test(up(k))));
}

/**
 * `tokens[i]` is the `BREAK` or `CONTINUE` of `BREAK;` or `CONTINUE;` on a line after a statement whose `;` is missing
 * (`HANA-SYN-025` item 2a). The words are not reserved, so they start no statement where a name can stand: as the alias
 * of the last table of a query, or after a keyword that a name follows (`OPEN` + newline + `break;`). The caller checks
 * that `tokens[i]` lies in a block's statement list at parenthesis depth 0.
 */
export function leavesLoopAfterMissingSemicolon(tokens: readonly Token[], i: number): boolean {
  const up = (k: number): string => (tokens[k]?.type === 'word' ? tokens[k].text.toUpperCase() : '');
  if ((up(i) !== 'BREAK' && up(i) !== 'CONTINUE') || tokens[i + 1]?.text !== ';' || !startsLineAfterOpenStatement(tokens, i)) return false;
  if (isDeclaredType(tokens, i)) return false;
  const { start, words, comma } = statementBefore(tokens, i);
  const first = up(start);
  if (start === i || startsHeader(first)) return false;
  if (first !== 'FETCH') {
    // The clause that the statement ends with. `AS`, `LATERAL` and `FOR SYSTEM_TIME ...` are parts of a table reference.
    const clauses = words.filter((k) => RESERVED.has(up(k)) && !/^(?:AS|LATERAL)$/.test(up(k)) && !(up(k) === 'FOR' && up(k + 1).endsWith('_TIME')));
    const last = clauses[clauses.length - 1];
    if (/^(?:INTO|SELECT)$/.test(up(last))) return false;
    // `FROM t JOIN u ON t.a = u.a, v`: the `,` starts the next table reference
    if (/^(?:FROM|JOIN)$/.test(up(last)) || (up(last) === 'ON' && comma > last)) {
      // `FROM t u`: the table has its alias
      const before = tokens[i - 2];
      return isNameToken(tokens[i - 1]) && i - 2 > last && (before.text === ')' || (isNameToken(before) && up(i - 2) !== 'LATERAL'));
    }
  }
  const prev = up(i - 1);
  if (COLUMN_SLOT_PREV.has(prev) || PAREN_EXPRESSION_PREV.has(prev) || VALUE_PREV_WORDS.has(prev)) return false;
  // the last clause of a query and the value of an assignment may end with a keyword: `ORDER BY a DESC`, `x = NULL`
  if (NAME_EQUALS_STATEMENT_WORDS.has(first) || words.some((k) => up(k) === 'SELECT')) return true;
  if (first === 'COMMIT' || first === 'ROLLBACK' || first === 'DECLARE') return true;
  const next = tokens[start + 1]?.text;
  const assigns = tokens[start].type === 'var' || next === '=' || next === ':=' || next === '[' || next === '.' || next === ',';
  return assigns || !KEYWORDS.has(prev);
}

/**
 * `tokens[i]` opens a compound statement (`IF ... THEN`, `WHILE ... DO`, `FOR ... DO`, `LOOP`, a nested `BEGIN`), or
 * is the label of a statement, on a line after a statement whose `;` is missing (`HANA-SYN-025` item 2a). The block
 * trackers open its block as after a `;`, so the one missing `;` is not also reported at the statement's `END <kind>`
 * (`HANA-SYN-020`) or inside its body (`HANA-SYN-029`). The caller checks that `tokens[i]` lies in a block's statement
 * list at parenthesis depth 0.
 */
export function opensCompoundAfterMissingSemicolon(tokens: readonly Token[], i: number): boolean {
  const tok = tokens[i];
  if (!isNameToken(tok) || !startsLineAfterOpenStatement(tokens, i)) return false;
  const prev = tokens[i - 1];
  const prevUp = prev.type === 'word' ? prev.text.toUpperCase() : '';
  if (tok.text.toUpperCase() === 'BEGIN') return beginsBlockAfterStatement(tokens, i);
  if (prevUp === 'END') return false;
  if (isLabelAt(tokens, i)) return true;
  switch (tok.text.toUpperCase()) {
    case 'IF':
      return hasKeywordBeforeBoundary(tokens, i + 1, 'THEN');
    case 'WHILE':
      return hasKeywordBeforeBoundary(tokens, i + 1, 'DO');
    case 'FOR':
      return prevUp !== 'HANDLER' && isForLoopHeader(tokens, i) && hasKeywordBeforeBoundary(tokens, i + 1, 'DO');
    case 'LOOP':
      return true;
    default:
      return false;
  }
}

/**
 * `tokens[k]` starts a new top-level statement after the statement that began at `stmtStart`, whose `;` is missing
 * (`HANA-SYN-025` item 6b). The caller checks that `tokens[k]` lies at parenthesis depth 0 outside a `CASE` expression.
 * `tokens[k]` starts a line after a token that does not continue the statement (item 2a), and begins a SQL statement:
 * - `SELECT` (not a privilege name) or a common table expression, unless a word of catalog role `subselect-context`
 *   precedes it in the statement at depth 0 (a `WITH` only when it starts a common table expression, a `FOR` never),
 *   the statement starts with `REPLACE`, or it follows `<set operator> ALL | DISTINCT`;
 * - `INSERT INTO`, `UPDATE` / `DELETE` (not a trigger event or `FOR UPDATE`), `MERGE INTO`, `MERGE DELTA`, or a SQL
 *   statement word of catalog role `unambiguous-statement-start` (`CALL`, `UPSERT`, `COMMIT`, `ROLLBACK`);
 * - `DO BEGIN` / `DO (`, `GRANT`, `REVOKE`, `IMPORT`, `EXPORT`, `COMMENT ON`, `EXPLAIN PLAN`, `ALTER SYSTEM`;
 * - a DDL verb (catalog role `ddl-statement`) followed by an object noun (catalog role `ddl-noun`, after any words of role
 *   `ddl-modifier`): `DROP TABLE`, `CREATE COLUMN TABLE`, `ALTER VIEW`.
 *
 * A verb right before `;` is a starter only when it is `COMMIT` or `ROLLBACK`. Statement verbs that are clauses or names
 * inside a statement are no starters: in an `ALTER` statement, a DDL verb whose noun has catalog role `alter-clause-noun`
 * or is followed by a reserved word (`ALTER TABLE t` + newline + `DROP CONSTRAINT c`, `ALTER VIEW v DROP INDEX ON ...`),
 * but not `TABLE GROUP` (`DROP TABLE GROUP g` is a statement), and in an `ALTER SYSTEM` statement a DDL verb whose noun is followed by a word of catalog role
 * `alter-system-clause-word` (`ALTER TABLE PLACEMENT`, `ALTER AUDIT LOG`); a privilege before the `TO` of a `GRANT` or the
 * `FROM` of a `REVOKE`; and an audit action before the `LEVEL` of `CREATE AUDIT POLICY`. SQLScript statements
 * (`DECLARE`, `RETURN`, `EXEC`, ...) do not stand at the top level and start none.
 */
export function startsTopLevelStatement(tokens: readonly Token[], k: number, stmtStart: number): boolean {
  const tok = tokens[k];
  if (tok?.type !== 'word' || k <= stmtStart || !startsLineAfterOpenStatement(tokens, k)) return false;
  const up = (j: number): string => (tokens[j]?.type === 'word' ? tokens[j].text.toUpperCase() : '');
  const first = up(stmtStart);
  const w = up(k);
  const pw = up(k - 1);
  // A verb right before `;` closes a clause (`... CHANGE TIME COLUMN c UPSERT;`); only `COMMIT` and `ROLLBACK` stand alone.
  if ((!tokens[k + 1] || tokens[k + 1].text === ';') && w !== 'COMMIT' && w !== 'ROLLBACK') return false;
  // Indexes of the statement's words before `k` at depth 0.
  const before: number[] = [];
  for (let j = stmtStart, depth = 0; j < k; j++) {
    const x = tokens[j].text;
    if (x === '(' || x === '[') depth++;
    else if (x === ')' || x === ']') depth = Math.max(0, depth - 1);
    else if (depth === 0 && tokens[j].type === 'word' && tokens[j - 1]?.text !== '.') before.push(j);
  }
  // Privileges come before the `TO` of a `GRANT` / the `FROM` of a `REVOKE`, audit actions before the `LEVEL` of a policy
  const auditPolicy = first === 'CREATE' && up(stmtStart + 1) === 'AUDIT';
  const listEnd = first === 'GRANT' ? 'TO' : first === 'REVOKE' ? 'FROM' : auditPolicy ? 'LEVEL' : '';
  if (listEnd && !before.some((j) => up(j) === listEnd)) return false;
  const withKind = withStart(tokens, k);
  if (w === 'SELECT' || withKind === 'query') {
    if (w === 'SELECT' && isPrivilegeSelect(tokens, k)) return false;
    if ((pw === 'ALL' || pw === 'DISTINCT') && SET_OPERATORS.has(up(k - 2))) return false;
    // `CREATE VIEW v` + newline + `SELECT`: the view's query without its `AS`, which the view parser reports
    if (before.length >= 2 && up(before[before.length - 2]) === 'VIEW' && (first === 'CREATE' || first === 'VIEW')) return false;
    // The query belongs to the statement after `INSERT`, `UPSERT`, `REPLACE`, a common table expression, ...; a `WITH` or
    // `FOR` clause (`WITH HINT (...)`, `FOR UPDATE`) takes none. A `FOR` that takes a query precedes it directly.
    const takesQuery = (j: number): boolean =>
      up(j) === 'WITH' ? withStart(tokens, j) === 'query' : up(j) !== 'FOR' && SUBSELECT_CONTEXT_WORDS.has(up(j));
    return first !== 'REPLACE' && !before.some(takesQuery);
  }
  if (w === 'INSERT') return up(k + 1) === 'INTO' && !['AFTER', 'BEFORE', 'INSTEAD'].includes(pw);
  if (w === 'UPDATE') return !['FOR', 'ON', 'AFTER', 'BEFORE'].includes(pw);
  if (w === 'DELETE') return !['ON', 'AFTER', 'BEFORE'].includes(pw);
  if (w === 'DO') return tokens[k + 1]?.text === '(' || up(k + 1) === 'BEGIN' || (isLabelAt(tokens, k + 1) && up(k + 3) === 'BEGIN');
  if (w === 'GRANT' || w === 'REVOKE' || w === 'IMPORT' || w === 'EXPORT') return true;
  if (w === 'COMMENT') return up(k + 1) === 'ON';
  if (w === 'EXPLAIN') return up(k + 1) === 'PLAN';
  // `MERGE INTO`, `MERGE DELTA OF`: `MERGE PARTITIONS` is a clause of `ALTER TABLE`
  if (w === 'MERGE') return up(k + 1) === 'INTO' || up(k + 1) === 'DELTA';
  if (UNAMBIGUOUS_STMT_START_WORDS.has(w) && SQL_STATEMENT_STARTERS.has(w)) return true;
  if (!DDL_KEYWORDS.has(w)) return false;
  // `ALTER SYSTEM <action>`: no object noun follows the modifier `SYSTEM`, and no clause starts with it
  if (w === 'ALTER' && up(k + 1) === 'SYSTEM') return true;
  let j = k + 1;
  while (VALID_DDL_MODIFIERS.has(up(j))) j++;
  if (!VALID_DDL_NOUNS.has(up(j))) return false;
  // `ALTER SYSTEM` actions that start with a DDL verb: most name no object (`ALTER CONFIGURATION`, `CREATE RUNTIMEDUMP`);
  // `ALTER TABLE PLACEMENT` and `ALTER AUDIT LOG` do, and the word after the noun tells them from a statement.
  if (first === 'ALTER' && up(stmtStart + 1) === 'SYSTEM' && ALTER_SYSTEM_CLAUSE_WORDS.has(up(j + 1))) return false;
  // In an `ALTER` statement, a clause drops, alters or renames a part of the object (`DROP CONSTRAINT c`, `DROP INDEX ON
  // ...`): its noun has catalog role `alter-clause-noun`, or a reserved word follows it where a statement names its object.
  // `TABLE GROUP` is the object noun of the table group statements, and no clause starts with it (`DROP TABLE GROUP g`).
  if (up(j) === 'TABLE' && up(j + 1) === 'GROUP') return true;
  return first !== 'ALTER' || (!ALTER_CLAUSE_NOUNS.has(up(j)) && !RESERVED.has(up(j + 1)));
}

/**
 * Walks every statement of a SQL section and reports invalid statement starters (`HANA-SYN-041`, or
 * `HANA-SYN-021` with a QuickFix when the starter is a typo of a valid keyword for the scope).
 */
export function checkSqlStatements(opts: SqlStatementOptions): void {
  const { codeTokens: T, baseOffset, diagnostics, isBlocked, hooks } = opts;
  const n = T.length;
  const up = (i: number): string => (T[i]?.type === 'word' ? T[i].text.toUpperCase() : '');
  const text = (i: number): string => T[i]?.text ?? '';
  const existingStarts = new Set(diagnostics.map((d) => d.start));
  /** The findings of {@link checkLabels}, added at the end: a label says nothing against the statement around its own. */
  const labels: AnalyzerDiagnostic[] = [];
  /** The labels before a statement that {@link checkLabels} has read. */
  const checked = new Set<number>();
  const embedded = sqlFunctionBlocks(T);
  /** The word that the `END` at `k` names (`END IF`), or `''`. The `END` of an `SQL FUNCTION` names none: `END FOR UPDATE`. */
  const endSuffix = (k: number): string => (embedded.byEnd.has(k) ? '' : endKindWord(T, k));
  /** Missing `;` between top-level statements (`HANA-SYN-025` item 6) is checked where top-level starters are. */
  const topChecks = opts.validateTopLevel;
  /** `T[k]` is a word that starts a top-level statement (see {@link validateStarter}). */
  const startsTopStatementWord = (k: number): boolean =>
    T[k]?.type === 'word' && (SQL_STATEMENT_STARTERS.has(up(k)) || SQLSCRIPT_STATEMENT_STARTERS.has(up(k)) || !!opts.extraTopStarters?.has(up(k)));

  const report = (
    i: number,
    ruleId: string,
    message: string,
    fixes: readonly CodeFixSuggestion[] = [],
    supersedes?: string
  ): void => {
    const tok = T[i];
    if (!tok || isBlocked(tok)) return;
    const start = baseOffset + tok.start;
    if (supersedes) {
      const k = diagnostics.findIndex((d) => d.start === start && d.ruleId === supersedes);
      if (k >= 0) {
        diagnostics.splice(k, 1);
        existingStarts.delete(start);
      }
    }
    if (existingStarts.has(start)) return;
    existingStarts.add(start);
    diagnostics.push({ ruleId, category: 'syntax', severity: 'error', message, start, end: baseOffset + tok.end, fixes });
  };

  /** The kinds of the open blocks, innermost last: `BEGIN` or the word that its `END` names. */
  const open: string[] = [];
  /** How the last statement ended: a simple one, a compound one with its `END`, or one whose `END` is missing. */
  let ending: 'simple' | 'end' | 'missing' = 'simple';
  const endedBy = (): typeof ending => ending;
  const part = (kind: StatementPart['kind'], start: number, end: number, compound = false): void => {
    if (end > start) hooks?.onPart?.({ kind, start, end, keyword: up(start), compound });
  };
  const branch = (owner: number, start: number, end: number): void => {
    if (end > start) hooks?.onPart?.({ kind: 'branch', start, end, keyword: up(start), compound: false, owner });
  };

  /** Skips `@pragma(...)`, `#[INLINE]`-style hints, and `label:` prefixes. The reported labels go to `labeled`. */
  const skipPrefixes = (i: number, scope: StatementScope, labeled: number[]): number => {
    for (;;) {
      if (text(i) === '@' && T[i]?.type === 'other' && T[i + 1]?.type === 'word') {
        i += 2;
        if (text(i) === '(') i = matchClose(i, '(', ')') + 1;
        continue;
      }
      if (text(i) === '#' && text(i + 1) === '[') {
        i = matchClose(i + 1, '[', ']') + 1;
        continue;
      }
      // Outside a body, only a statement makes a name and a `:` a label: `"id": {` and `Result: 10` are no SQL.
      const certain = scope !== 'top' || isLabelAt(T, i);
      if (startsWithLabel(T, i) && (certain || T[i].type === 'word')) {
        if (certain) labeled.push(i);
        i += 2; // `label:`
        continue;
      }
      return i;
    }
  };

  const matchClose = (i: number, open: string, close: string): number => {
    let depth = 0;
    for (let k = i; k < n; k++) {
      if (T[k].text === open) depth++;
      else if (T[k].text === close && --depth === 0) return k;
      else if (T[k].text === ';' && open !== '(') return k - 1;
    }
    return n - 1;
  };

  /** The `WHEN` at `k` starts a branch of the `MERGE` at `i`, not one of the `CASE` statement around it. */
  const startsMergeBranch = (k: number, i: number): boolean => up(i) === 'MERGE' && up(up(k + 1) === 'NOT' ? k + 2 : k + 1) === 'MATCHED';

  /**
   * Scans from `i` to the end of a simple statement: the `;` (returned index) or a stop word / `BEGIN`
   * (returned index, not consumed) at parenthesis depth 0 outside `CASE ... END` expressions. In a block
   * (`inBlock`), a compound statement on a later line ends it too: its `;` is missing (`HANA-SYN-025` item 2a,
   * reported by the token heuristic), and the compound statement is walked as the next statement. At the top level
   * (`atTop`), a statement that starts on a later line ends it ({@link startsTopLevelStatement}, item 6b).
   */
  const scanToEnd = (i: number, stops: ReadonlySet<string>, inBlock: boolean, atTop = false): number => {
    let depth = 0;
    let caseDepth = 0;
    for (let k = i; k < n; k++) {
      const t = T[k];
      if (t.text === '(' || t.text === '[') depth++;
      else if (t.text === ')' || t.text === ']') depth = Math.max(0, depth - 1);
      else if (up(k) === 'BEGIN' && k > i) {
        if (inBlock && depth === 0 && caseDepth === 0 && opensCompoundAfterMissingSemicolon(T, k)) return k;
        // Nested block inside a statement (anonymous `SQL FUNCTION ... BEGIN ... END` in a query, or a
        // block that follows a statement missing its `;`): walk it, then keep scanning.
        const after = parseBeginBlock(k + 1);
        if (text(after - 1) === ';' && depth === 0) return after - 1; // `... END;` also ends this statement
        k = after - 1;
      } else if (depth === 0) {
        if (t.text === ';') return k;
        const w = up(k);
        if (w === 'CASE') caseDepth += isIdentityCaseAt(T, k) ? 0 : 1;
        else if (w === 'END' && caseDepth > 0 && !endSuffix(k)) caseDepth--;
        else if (caseDepth === 0 && k > i && stops.has(w) && !(w === 'WHEN' && startsMergeBranch(k, i))) return k;
        else if (caseDepth === 0 && k > i && inBlock && opensCompoundAfterMissingSemicolon(T, k)) return k;
        else if (caseDepth === 0 && atTop && startsTopLevelStatement(T, k, i)) return k;
      }
    }
    return n;
  };

  /** Scans to `kw` (`THEN` / `DO`) at depth 0 outside CASE expressions; returns its index or a fallback. */
  const scanToKeyword = (i: number, kw: string): number => {
    let depth = 0;
    let caseDepth = 0;
    for (let k = i; k < n; k++) {
      const t = T[k];
      if (t.text === '(' || t.text === '[') depth++;
      else if (t.text === ')' || t.text === ']') depth = Math.max(0, depth - 1);
      else if (depth === 0) {
        const w = up(k);
        if (w === 'CASE') caseDepth++;
        else if (w === 'END' && caseDepth > 0) caseDepth--;
        else if (caseDepth === 0 && w === kw) return k;
        else if (caseDepth === 0 && (t.text === ';' || w === 'BEGIN' || w === 'END')) return k - 1;
      }
    }
    return n - 1;
  };

  /** `HANA-SYN-025` (`syntax-rules.md` item 9) on `k`, with `Insert '<insert>'` after it when given. */
  const incompleteAt = (k: number, message: string, insert?: string): void => {
    const at = baseOffset + T[k].end;
    const fixes: CodeFixSuggestion[] = insert
      ? [{ title: `Insert '${insert}'`, kind: 'quickfix', isPreferred: true, edits: [{ start: at, end: at, newText: ` ${insert}` }] }]
      : [];
    report(k, 'HANA-SYN-025', message, fixes);
  };

  /**
   * Scans an `IF` / `ELSEIF` / `WHILE` condition to `kw`, hands it to the condition hook, returns `kw`'s index. A `kw`
   * right after the word is a missing condition (`HANA-SYN-025` item 9).
   */
  const condition = (i: number, kw: string): number => {
    const k = scanToKeyword(i, kw);
    const production = `${kw === 'DO' ? 'WHILE' : 'IF'} statement`;
    if (up(k) === kw && k > i) hooks?.checkCondition?.(i, k, kw);
    else if (up(k) === kw) incompleteAt(i - 1, `Incomplete ${production}: missing condition after '${T[i - 1].text}'.`);
    else return bodyAfterMissingKeyword(i, k, kw, production);
    return k;
  };

  /**
   * The header from `i` to `k`, the token before the `;`, `BEGIN` or `END` where the scan for `kw` (`THEN` / `DO`) stopped,
   * lacks `kw`: the body starts where the parser ends the condition or range bound (`HANA-SYN-025` item 9). Returns the
   * index before the body, as the scan returns `kw`'s index, or `k` when the parser cannot tell.
   */
  const bodyAfterMissingKeyword = (i: number, k: number, kw: string, production: string): number => {
    if (i > k || i >= n) return k;
    const body = hooks?.missingKeyword?.(i, Math.min(k + 1, n), kw, production) ?? -1;
    return body > i ? body - 1 : k;
  };

  /** A name that is not reserved, or a delimited identifier. */
  const isName = (k: number): boolean => T[k]?.type === 'qident' || (T[k]?.type === 'word' && !RESERVED.has(up(k)));

  /**
   * The header of the `FOR` loop at `f` up to its `DO` at `d` (`HANA-SYN-025` item 9): `FOR <v> IN [REVERSE] <a> .. <b>`
   * or `FOR <r> AS <cursor> [(<args>)]`. Reports a missing loop variable, `IN`, `AS`, range, `..`, bound or cursor, and
   * hands both bounds of a complete range to the bound hook.
   */
  const forHeader = (f: number, d: number): void => {
    /** The first `..` at depth 0 in `[from, d)`, or -1. */
    const dotsFrom = (from: number): number => {
      let depth = 0;
      for (let j = from; j < d; j++) {
        const x = text(j);
        if (x === '(' || x === '[') depth++;
        else if (x === ')' || x === ']') depth--;
        else if (depth === 0 && x === '..') return j;
      }
      return -1;
    };
    const v = f + 1;
    if (up(v) === 'IN' || up(v) === 'AS') {
      incompleteAt(f, "Incomplete FOR loop: missing loop variable after 'FOR'.");
      return;
    }
    if (v >= d || !isName(v)) return;
    const k = v + 1;
    const name = T[v].text;
    if (up(k) === 'IN') {
      const kw = up(k + 1) === 'REVERSE' && k + 1 < d ? k + 1 : k;
      const from = kw + 1;
      const dots = dotsFrom(from);
      if (from === d) incompleteAt(kw, `Incomplete FOR loop: missing range after '${T[kw].text}'.`);
      else if (dots < 0) incompleteAt(kw, `Incomplete FOR loop: missing '..' in the range after '${T[kw].text}'.`);
      else if (dots === from) incompleteAt(dots, "Incomplete FOR loop: missing lower bound before '..'.");
      else if (dots === d - 1) incompleteAt(dots, "Incomplete FOR loop: missing upper bound after '..'.");
      else {
        hooks?.checkRangeBound?.(from, dots);
        hooks?.checkRangeBound?.(dots + 1, d);
      }
      return;
    }
    if (up(k) === 'AS') {
      if (k + 1 === d) incompleteAt(k, "Incomplete FOR loop: missing cursor name after 'AS'.");
      return;
    }
    if (k === d) incompleteAt(v, `Incomplete FOR loop: missing 'IN <range>' or 'AS <cursor>' after '${name}'.`);
    else if (dotsFrom(k) >= 0) incompleteAt(v, `Incomplete FOR loop: missing 'IN' after '${name}'.`, 'IN');
    else if (isName(k)) incompleteAt(v, `Incomplete FOR loop: missing 'AS' after '${name}'.`, 'AS');
  };

  /**
   * The `FOR` loop header at `f` lacks its `DO` before the `;`, `BEGIN` or `END` after `k` (`HANA-SYN-025` item 9): the
   * body starts after the upper bound of `FOR <v> IN [REVERSE] <a> .. <b>`, which the parser reads, or after the cursor
   * of `FOR <r> AS <cursor> [(<args>)]`. Returns the index before the body, or `k` when the header has another form.
   */
  const forBodyAfterMissingDo = (f: number, k: number): number => {
    const loop = up(f + 2);
    if (loop === 'IN') {
      let depth = 0;
      for (let j = f + 3; j <= k; j++) {
        const x = text(j);
        if (x === '(' || x === '[') depth++;
        else if (x === ')' || x === ']') depth--;
        else if (depth === 0 && x === '..') return bodyAfterMissingKeyword(j + 1, k, 'DO', 'FOR loop');
      }
      return k;
    }
    if (loop !== 'AS' || !isName(f + 3)) return k;
    let last = f + 3;
    if (text(last + 1) === '(') last = matchClose(last + 1, '(', ')');
    const body = last + 1;
    if (body > k || text(body) === ';') return k;
    // The token heuristic read the body as a statement after the header without its `;`: the same mistake
    const bodyStart = baseOffset + T[body].start;
    for (let d = diagnostics.length - 1; d >= 0; d--) {
      const x = diagnostics[d];
      if (x.start === bodyStart && x.ruleId === 'HANA-SYN-025' && x.message.startsWith("Missing ';'") && opts.isHeuristic?.(x)) diagnostics.splice(d, 1);
    }
    const at = baseOffset + T[last].end;
    report(last, 'HANA-SYN-025', `Incomplete FOR loop: missing 'DO' after '${T[last].text}'.`, [
      { title: "Insert 'DO'", kind: 'quickfix', isPreferred: true, edits: [{ start: at, end: at, newText: ' DO' }] },
    ]);
    return last;
  };

  /**
   * `HANA-SYN-020` *Labels*: the statement has the label at `open`, the label at `end` after its `END [<suffix>]`, or
   * both (`-1`: none). One finding for the two, on the first.
   */
  const checkLabels = (open: number, end: number, suffix: string | null): void => {
    const at = open >= 0 ? open : end;
    if (at < 0 || isBlocked(T[at])) return;
    checked.add(open);
    /** The white space between two tokens; a comment there stays. */
    const isBlank = (from: number, to: number): boolean => !/\S/.test(opts.text.slice(from, to));
    const edits: TextEditSpan[] = [];
    const remove = (from: number, to: number): void => void edits.push({ start: baseOffset + from, end: baseOffset + to, newText: '' });
    if (open >= 0) {
      const [name, colon, next] = [T[open], T[open + 1], T[open + 2]];
      const rest = opts.text.slice(colon.end, next.start);
      const to = colon.end + (rest.length - rest.trimStart().length);
      if (isBlank(name.end, colon.start)) remove(name.start, to);
      else {
        remove(name.start, name.end);
        remove(colon.start, to);
      }
    }
    if (end >= 0) remove(isBlank(T[end - 1].end, T[end].start) ? T[end - 1].end : T[end].start, T[end].end);
    const before = isStatementVerb(T[open + 2]) ? up(open + 2) : text(open + 2);
    const where = open >= 0 ? `before '${before}'` : `after 'END${suffix ? ` ${suffix}` : ''}'`;
    labels.push({
      ruleId: 'HANA-SYN-020',
      category: 'syntax',
      severity: opts.cloudOnly ? 'warning' : 'error',
      message: `Unexpected label '${T[at].text}' ${where}: SQLScript has no labels.`,
      start: baseOffset + T[at].start,
      end: baseOffset + T[at].end,
      fixes: [{ title: `Remove label '${T[at].text}'`, kind: 'quickfix', isPreferred: true, edits }],
    });
  };

  /**
   * Consumes `END [<suffix>] [;]` at `i` (if present) and returns the following index. `start` is the first word of the
   * block and `head` that of the routine whose body it is (see {@link StatementBlock}). `label` is the label of the
   * statement (`-1`: none), when its labels are checked. An `END` that closes an enclosing block instead is left to it, as in
   * the block check of `HANA-SYN-020`: this block lacks its own.
   */
  const consumeEnd = (i: number, suffix: string | null, start: number, head = start, label?: number): number => {
    const next = closeBlock(i, suffix, start, head, label);
    if (label !== undefined) checkLabels(label, endLabel, suffix);
    return next;
  };

  /** The label after the `END` that {@link closeBlock} read last, or `-1`. */
  let endLabel = -1;

  const closeBlock = (i: number, suffix: string | null, start: number, head: number, label?: number): number => {
    endLabel = -1;
    const kind = suffix ?? 'BEGIN';
    open.pop();
    ending = 'missing';
    const named = up(i) === 'END' ? endSuffix(i) || (kind === 'CASE' ? 'CASE' : 'BEGIN') : '';
    hooks?.onBlockEnd?.({ start, end: i, closed: named === kind, head });
    if (!named) return i;
    if (named !== kind && open.includes(named)) return i;
    ending = 'end';
    i++;
    // `FOR ... END LOOP;`: the `END` of this block with the wrong word
    if (suffix && END_SUFFIXES.has(up(i))) i++;
    // `END label;`, `END LOOP label;`
    if (closesWithLabel(T, i, label ?? -1, suffix)) {
      endLabel = i;
      i++;
    }
    if (text(i) === ';') i++;
    return i;
  };

  const BODY_STOPS = new Set(['END']);
  const NO_STOPS: ReadonlySet<string> = new Set();

  /** Parses statements until a stop word at statement start; returns that index (or EOF). */
  const parseList = (i: number, scope: StatementScope, stops: ReadonlySet<string>): number => {
    while (i < n) {
      if (text(i) === ';') {
        i++;
        continue;
      }
      if (stops.has(up(i))) return i;
      const before = i;
      i = parseStatement(i, scope, stops);
      if (i <= before) i = before + 1; // always make progress
    }
    return n;
  };

  /**
   * The block whose `BEGIN` stands before `i`. `label`: the label of the block, when its labels are checked (`-1`: none).
   * `head`: the first word of the routine whose body the block is.
   */
  const parseBeginBlock = (i: number, label?: number, scope: StatementScope = 'block', head = i - 1): number => {
    const begin = i - 1;
    for (const [a, b] of scope === 'block' ? BLOCK_MODIFIERS : []) {
      if (up(i) === a && up(i + 1) === b) {
        i += 2;
        break;
      }
    }
    open.push('BEGIN');
    const list = i;
    i = parseList(i, scope, BODY_STOPS);
    // an `END IF` without its `IF` closes nothing
    while (up(i) === 'END' && endSuffix(i) && endSuffix(i) !== 'CASE' && !open.includes(endSuffix(i))) i = parseList(i + 2, scope, BODY_STOPS);
    part('list', list, i);
    const next = consumeEnd(i, null, begin, head, label);
    if (ending === 'end') part('block', begin, text(next - 1) === ';' ? next - 1 : next, true);
    return next;
  };

  const parseStatement = (start: number, scope: StatementScope, stops: ReadonlySet<string>, handlerBody = false): number => {
    // `lbl: BEGIN`: the labels among the prefixes; the last one belongs to the statement
    const own: number[] = [];
    const i = skipPrefixes(start, scope, own);
    if (i >= n) return n;
    const unread = (): void => {
      for (const k of own) if (!checked.has(k)) checkLabels(k, -1, null);
    };
    // A pragma before the `END` / `ELSE` that ends the list (`@popscope()` + newline + `END IF;`) prefixes nothing, and
    // neither does a label there or before a `;`.
    if (i > start && (stops.has(up(i)) || (own.length > 0 && text(i) === ';'))) {
      unread();
      return i;
    }
    ending = 'simple';
    const next = parseCompoundOrSimple(i, scope, stops, handlerBody, own[own.length - 1] ?? -1);
    unread();
    if (endedBy() !== 'missing') {
      part('statement', i, next, endedBy() === 'end');
      if (i > start) part('prefixed', start, next);
    }
    // `END FOR` + newline + `x = 1;`: a compound statement of a block or library ends with `;` too
    // (`HANA-SYN-025` item 2c). Its own `END` was consumed when the returned index moved past it.
    if (scope !== 'top' && next > i && next < n && up(next - 1) !== '' && text(next - 1) !== ';' && endsCompound(next)) {
      missingSemicolonAt(next - 1, next);
    }
    return next;
  };

  /** The statement that ended before `k` is a compound statement closed by `END [<suffix>]`. */
  const endsCompound = (k: number): boolean => up(k - 1) === 'END' || (up(k - 2) === 'END' && END_SUFFIXES.has(up(k - 1)));

  /**
   * `DECLARE { EXIT | CONTINUE } HANDLER FOR <condition> {, <condition>} <statement>` at `i` (`syntax-rules.md`
   * `HANA-SYN-042`, *Declarations and exception handlers*). A condition is `SQLEXCEPTION`, `SQLWARNING`,
   * `SQL_ERROR_CODE <n>` or a condition name. Reports a missing `FOR`, condition, error code or action and a token
   * that cannot be a condition; the action is walked as a statement of the block.
   */
  const handler = (i: number, stops: ReadonlySet<string>): number => {
    const ends = (k: number): boolean => k >= n || text(k) === ';' || stops.has(up(k));
    /** After a reported gap: the action is missing too, or it starts at `k`. */
    const actionAt = (k: number): number => (ends(k) ? (text(k) === ';' ? k + 1 : k) : parseStatement(k, 'block', stops, true));
    const skipRest = (k: number): number => {
      const e = scanToEnd(k, stops, true);
      return text(e) === ';' ? e + 1 : Math.max(e, k + 1);
    };
    const startsStatement = (k: number): boolean => T[k]?.type === 'word' && (SQL_STATEMENT_STARTERS.has(up(k)) || SQLSCRIPT_STATEMENT_STARTERS.has(up(k)));
    const incomplete = (k: number, what: string): void => report(k, 'HANA-SYN-025', `Incomplete exception handler: missing ${what} after '${T[k].text}'.`);
    let j = i + 3;
    if (up(j) === 'FOR') {
      j++;
    } else {
      const typo = T[j]?.type === 'word' ? suggestSlotKeyword(T[j].text, ['FOR']) : null;
      if (typo) {
        report(j, 'HANA-SYN-021', `Unknown keyword '${T[j].text}' after 'HANDLER'. Did you mean 'FOR'?`, [replaceFix(T[j], typo)]);
        j++;
      } else {
        const at = baseOffset + T[i + 2].end;
        report(i + 2, 'HANA-SYN-025', "Incomplete exception handler: missing 'FOR' after 'HANDLER'.", [
          { title: "Insert 'FOR'", kind: 'quickfix', isPreferred: true, edits: [{ start: at, end: at, newText: ' FOR' }] },
        ]);
      }
    }
    for (;;) {
      // `FOR RESIGNAL;`, `FOR BEGIN ... END;`, `FOR UPDATE t SET ...`: the action follows without a condition. A starter
      // that is not reserved can name a condition when `,` or the action follows it (`FOR close RESIGNAL;`).
      const actionHere =
        ends(j) ||
        (startsStatement(j) && (RESERVED.has(up(j)) || (text(j + 1) !== ',' && !startsStatement(j + 1) && !isImperativeTarget(T, j + 1))));
      if (actionHere) {
        incomplete(j - 1, 'condition');
        return actionAt(j);
      }
      if (up(j) === 'SQL_ERROR_CODE') {
        if (T[j + 1]?.type !== 'number') {
          incomplete(j, 'error code');
          return text(j + 1) === ',' ? skipRest(j + 1) : actionAt(j + 1);
        }
        j += 2;
      } else if (T[j].type === 'qident' || (T[j].type === 'word' && !RESERVED.has(up(j)))) {
        j++;
      } else {
        report(j, 'HANA-SYN-042', `Unexpected '${T[j].text}' in exception handler condition; expected 'SQLEXCEPTION', 'SQLWARNING', 'SQL_ERROR_CODE <n>' or a condition name.`);
        return skipRest(j);
      }
      if (text(j) !== ',') break;
      j++;
    }
    if (ends(j)) {
      incomplete(j - 1, 'handler statement');
      return text(j) === ';' ? j + 1 : j;
    }
    return parseStatement(j, 'block', stops, true);
  };

  const parseCompoundOrSimple = (i: number, scope: StatementScope, stops: ReadonlySet<string>, handlerBody: boolean, label = -1): number => {
    const w = up(i);

    // Routine / library / trigger / DO headers and their bodies.
    if (HEADER_WORDS.has(w)) {
      const hdr = parseRoutineHeader(T, i, { inLibrary: scope === 'library' });
      // A management form (`ALTER FUNCTION f DROP CACHE`) has no body: at the top level it is scanned as a simple
      // statement, which the next statement may end (`HANA-SYN-025` item 6b).
      if (hdr && !(hdr.isManagementForm && scope === 'top' && topChecks)) {
        part('header', i, hdr.asIdx > i ? hdr.asIdx : hdr.beginIdx > i ? hdr.beginIdx : hdr.nextIdx);
        for (const d of hdr.declarations) {
          if (d.kind === 'cursor') {
            hooks?.checkHeaderCursor?.(d.startIdx, d.endIdx);
            // walks the block of an `SQL FUNCTION` in the query
            scanToEnd(d.startIdx, NO_STOPS, false);
          }
          part('declaration', d.startIdx, d.endIdx + 1);
        }
        if (hdr.beginIdx < 0) return hdr.nextIdx;
        // A body in another language: an R or GraphScript body is blanked (`foreign-bodies.ts`), so its `END` follows
        // `BEGIN` and the walk goes on after it. Any other body ends the walk.
        if (hdr.language !== null && hdr.language !== 'SQLSCRIPT' && up(hdr.nextIdx) !== 'END') {
          ending = 'missing';
          return n;
        }
        const next = hdr.kind === 'library' ? parseBeginBlock(hdr.nextIdx, hdr.labelIdx, 'library', i) : parseBeginBlock(hdr.nextIdx, hdr.labelIdx, 'block', i);
        // `HANA-SYN-025` item 6a: a top-level statement after the routine's `END` without `;`. The `;` after the last
        // `END` of a file stays optional, and a `WITH` clause follows the `END` (`END WITH HINT (...)`, `END WITH CACHE ...`).
        if (
          scope === 'top' &&
          topChecks &&
          next < n &&
          up(next - 1) === 'END' &&
          startsTopStatementWord(next) &&
          (up(next) !== 'WITH' || withStart(T, next) !== null)
        ) {
          missingSemicolonAt(next - 1, next);
        }
        return next;
      }
    }

    if (scope !== 'library') {
      switch (w) {
        case 'BEGIN':
          return parseBeginBlock(i + 1, label);
        case 'IF': {
          open.push('IF');
          let from = i;
          let j = bodyStart(condition(i + 1, 'THEN') + 1);
          for (;;) {
            const list = j;
            j = parseList(j, 'block', IF_BODY_STOPS);
            part('list', list, j);
            if (up(j) === 'ELSEIF' || up(j) === 'ELSE') {
              branch(i, from, j);
              from = j;
              j = bodyStart(up(j) === 'ELSE' ? j + 1 : condition(j + 1, 'THEN') + 1);
              continue;
            }
            const next = consumeEnd(j, 'IF', i, i, label);
            if (ending === 'end') branch(i, from, j);
            return next;
          }
        }
        case 'WHILE':
        case 'FOR': {
          let doIdx = w === 'WHILE' ? condition(i + 1, 'DO') : scanToKeyword(i + 1, 'DO');
          if (w === 'FOR' && up(doIdx) === 'DO') forHeader(i, doIdx);
          else if (w === 'FOR') doIdx = forBodyAfterMissingDo(i, doIdx);
          if (w === 'FOR') part('header', i, up(doIdx) === 'DO' ? doIdx : doIdx + 1);
          open.push(w);
          const list = bodyStart(doIdx + 1);
          const j = parseList(list, 'block', BODY_STOPS);
          part('list', list, j);
          return consumeEnd(j, w, i, i, label);
        }
        case 'LOOP': {
          open.push('LOOP');
          const list = bodyStart(i + 1);
          const j = parseList(list, 'block', BODY_STOPS);
          part('list', list, j);
          return consumeEnd(j, 'LOOP', i, i, label);
        }
        case 'CASE': {
          open.push('CASE');
          let j = scanToKeyword(i + 1, 'WHEN');
          part('header', i + 1, j);
          let from = -1;
          while (up(j) === 'WHEN' || up(j) === 'ELSE') {
            const isElse = up(j) === 'ELSE';
            from = j;
            const list = isElse ? j + 1 : scanToKeyword(j + 1, 'THEN') + 1;
            if (!isElse) part('header', j + 1, list - 1);
            j = parseList(list, 'block', isElse ? BODY_STOPS : CASE_BODY_STOPS);
            part('list', list, j);
            if (up(j) === 'WHEN' || up(j) === 'ELSE') branch(i, from, j);
          }
          const next = consumeEnd(j, 'CASE', i, i, label);
          if (ending === 'end' && from >= 0) branch(i, from, j);
          return next;
        }
        case 'DECLARE':
          if ((up(i + 1) === 'EXIT' || up(i + 1) === 'CONTINUE') && up(i + 2) === 'HANDLER') return handler(i, stops);
          break;
        default:
          break;
      }
    }

    validateStarter(i, scope);
    const end = scanToEnd(i, scope === 'top' ? NO_STOPS : stops, scope === 'block', scope === 'top' && topChecks);
    // a block inside the statement (`FROM SQL FUNCTION ... BEGIN ... END`) has set it
    if (ending === 'end') ending = 'simple';
    hooks?.checkStatement?.(i, end, scope, handlerBody);
    // `HANA-SYN-025` item 6b: the scan ended the top-level statement where the next one starts.
    if (scope === 'top' && topChecks && end < n && text(end) !== ';') missingSemicolonAt(end - 1, end, i, true);
    // `HANA-SYN-025` item 2b: the statement runs into the `END` / `ELSE` / `ELSEIF` / `WHEN` ending its statement
    // list.
    if (scope === 'block' && end > i && end < n && stops.has(up(end))) {
      missingSemicolonAt(end - 1, end, i);
    }
    return text(end) === ';' ? end + 1 : Math.max(end, i + 1);
  };

  /**
   * `HANA-SYN-025` (`Insert ';'` after `last`) on `next`, the token that follows a statement without its `;`.
   * Skipped when the tokens from `from` to `next` already have an error (a cascade), other than an unknown data type
   * (`HANA-SYN-046`), which says nothing about where the statement ends. With `overHeuristics`, the
   * token heuristics' diagnostics do not count, and their missing operator or `,` at `next` gives way: it reads the
   * next statement as an operand of this one (`UPDATE t SET a = 1` + newline + `DELETE FROM u;`).
   */
  const missingSemicolonAt = (last: number, next: number, from = last, overHeuristics = false): void => {
    const lo = baseOffset + T[from].start;
    const hi = baseOffset + T[next].end;
    const counts = (d: AnalyzerDiagnostic): boolean => !(overHeuristics && opts.isHeuristic?.(d));
    if (diagnostics.some((d) => d.severity === 'error' && d.ruleId !== 'HANA-SYN-046' && d.start >= lo && d.start <= hi && counts(d))) return;
    if (overHeuristics) {
      const start = baseOffset + T[next].start;
      for (let k = diagnostics.length - 1; k >= 0; k--) {
        const d = diagnostics[k];
        if (d.start === start && !counts(d) && (d.ruleId === 'HANA-SYN-023' || d.ruleId === 'HANA-SYN-024')) diagnostics.splice(k, 1);
      }
      existingStarts.delete(start);
    }
    const at = baseOffset + T[last].end;
    report(next, 'HANA-SYN-025', `Missing ';' at end of preceding statement before '${T[next].text}'.`, [
      { title: "Insert ';'", kind: 'quickfix', isPreferred: true, edits: [{ start: at, end: at, newText: ';' }] },
    ]);
  };

  /** The first statement of the branch or loop body at `i`, after its `SEQUENTIAL EXECUTION`. */
  const bodyStart = (i: number): number => (isBodyModifier(T, i) ? i + 2 : i);

  const validateStarter = (i: number, scope: StatementScope): void => {
    const tok = T[i];
    const w = up(i);
    // `START TASK <name>` of SAP HANA smart data integration; `START` alone starts no statement
    if (scope !== 'library' && w === 'START' && up(i + 1) === 'TASK') return;
    if (scope === 'top') {
      if (!opts.validateTopLevel) return;
      if (SQL_STATEMENT_STARTERS.has(w) || SQLSCRIPT_STATEMENT_STARTERS.has(w) || opts.extraTopStarters?.has(w)) return;
      if (w === 'END') return; // stray END reported by HANA-SYN-020
    } else if (scope === 'library') {
      if (LIBRARY_MEMBER_STARTERS.has(w)) return;
      const fix = tok.type === 'word' ? matchKeywordTypo(tok.text, [...LIBRARY_MEMBER_STARTERS]) : null;
      if (fix) {
        // Supersedes the generic HANA-SYN-029 "not allowed directly inside a LIBRARY body" report.
        report(i, 'HANA-SYN-021', `Unknown library member keyword '${tok.text}'. Did you mean '${fix}'?`, [replaceFix(tok, fix)], 'HANA-SYN-029');
      }
      return; // other invalid library statements are reported by HANA-SYN-029
    } else {
      if (SQL_STATEMENT_STARTERS.has(w) || SQLSCRIPT_STATEMENT_STARTERS.has(w)) return;
      if (isImperativeTarget(T, i)) return;
      if (isMapReduceCall(T, i)) return;
      if (w === 'END' || w === 'ELSE' || w === 'ELSEIF' || w === 'WHEN') return; // block structure (HANA-SYN-020)
    }
    if (tok.text === '(' && (up(i + 1) === 'SELECT' || up(i + 1) === 'WITH' || text(i + 1) === '(')) return;

    const candidates = scope === 'top' ? [...SQL_STATEMENT_STARTERS, ...(opts.extraTopStarters ?? [])] : [...SQL_STATEMENT_STARTERS, ...SQLSCRIPT_STATEMENT_STARTERS];
    const fix = tok.type === 'word' ? matchKeywordTypo(tok.text, candidates) : null;
    if (fix) {
      report(i, 'HANA-SYN-021', `Unknown statement keyword '${tok.text}'. Did you mean '${fix}'?`, [replaceFix(tok, fix)]);
      return;
    }
    const what =
      tok.type === 'string' ? 'string literal' : tok.type === 'number' ? 'numeric literal' : tok.type === 'word' ? 'identifier' : 'token';
    const expected =
      scope === 'top'
        ? 'a SQL statement'
        : `a SQL or SQLScript statement, or an assignment ('${tok.type === 'word' || tok.type === 'qident' ? tok.text : '<variable>'} = <expression>;')`;
    report(i, 'HANA-SYN-041', `Invalid statement start: unexpected ${what} '${tok.text}'; expected ${expected}.`);
  };

  const replaceFix = (tok: Token, kw: string): CodeFixSuggestion => ({
    title: `Replace '${tok.text}' with '${kw}'`,
    kind: 'quickfix',
    isPreferred: true,
    edits: [{ start: baseOffset + tok.start, end: baseOffset + tok.end, newText: kw }],
  });

  parseList(0, 'top', NO_STOPS);
  for (const d of labels.sort((a, b) => a.start - b.start)) if (!existingStarts.has(d.start)) diagnostics.push(d);
}
