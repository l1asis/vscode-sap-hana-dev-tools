/**
 * Consuming clause and Pratt expression parsers for core SQL / SQLScript statements (`HANA-SYN-042`)
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Plugged into the statement walker (`sql-statements.ts`) as {@link StatementWalkerHooks}: the walker owns
 * statement extents, and these parsers validate the tokens of one statement `[start, end)`.
 *
 * Covered statements: queries (`SELECT`, `WITH ... SELECT`, `( query )`, set operations), `INSERT`, `UPDATE`,
 * `UPSERT` / `REPLACE`, `DELETE`, `MERGE INTO`, SQLScript `DECLARE` (variables / cursors), `RETURN`, assignments, `CALL`,
 * `SIGNAL` / `RESIGNAL`, `IF` / `ELSEIF` / `WHILE` conditions, HDI / catalog `VIEW` and `SEQUENCE` DDL, table DDL
 * (`[<table_type>] TABLE`, `TYPE ... AS TABLE`, `ALTER TABLE ... ADD | ALTER | DROP`, index / statistics / graph workspace
 * column lists, `PARTITION BY` column lists, window specifications: `sql-sqlscript.md` §4.12), `CREATE | ALTER USERGROUP`
 * and `EXPLAIN PLAN` (`sql-sqlscript.md` §4.13), the headerless `[HDI]`
 * `[CLOUD]` `STRUCTURED FILTER` and `REMOTE TABLE REPLICA` productions (`sql-sqlscript.md` §4.11), plus the clause lists
 * of the `HIERARCHY*( ... )` table functions (`sql-sqlscript.md` §4.5) and series function arguments (`SERIES TABLE <t>`, §4.7).
 * Every other statement is left to the lexical, header and starter checks.
 *
 * Error policy (zero false positives on valid long-tail SQL):
 * - Diagnostics are only raised at a **clause boundary**: once a clause (select item, `FROM` item, condition,
 *   `ORDER BY` item, ...) has been consumed, the next token must belong to the clause's follow-set.
 *   A word that is a typo of a follow-set keyword is reported as `HANA-SYN-021` (with QuickFix); a plain
 *   identifier, literal, or punctuation is reported as `HANA-SYN-042`; any other **keyword** (`KEYWORDS`
 *   catalog) silently ends validation of the statement, since it may start a clause that is not modelled.
 * - Anything the parsers do not understand (unknown operand syntax, special-syntax function arguments such as
 *   `EXTRACT(YEAR FROM d)`, JSON object literals, ...) silently ends validation.
 * - Nothing is reported for a statement that already carries any diagnostic.
 * - Exception: a hierarchy call's clause list **recovers** after an error (repairs the typo, or skips to the next
 *   clause keyword), so all of its errors are reported, even in a statement with other diagnostics, except at a
 *   token that already carries one.
 */
import { KEYWORDS, RESERVED, TYPES } from '../formatter/keywords';
import { type Token } from '../formatter/tokenizer';
import {
  assignsAfterCompleteStatement,
  assignsSectionVariable,
  isDeclaredType,
  isLibraryCallStatement,
  isMapReduceCall,
  leavesLoopAfterMissingSemicolon,
  opensCompoundAfterMissingSemicolon,
  caseExpressionEnd,
  collectSectionVariables,
  hasKeywordBeforeBoundary,
  isForLoopHeader,
  takesFunctionCall,
  withStart,
  type StatementScope,
  type StatementWalkerHooks,
} from './sql-statements';
import { builtinTypeTypo, isUnknownType, tableTypeTypos, tableTypeUnknowns, unknownTypeCounterpart, unknownTypeMessage } from './type-typos';
import { matchKeywordTypo, suggestOptionKeyword, suggestSlotKeyword } from './typo';
import {
  BLOCK_STOPS,
  CALL_INFIX_OR_CLAUSE,
  CALL_PREFIX_KEYWORDS_NO_OP,
  CALL_PREFIX_WORDS,
  CLAUSE_SYNTAX_CALLS,
  COLUMN_ATTRIBUTE_STARTERS,
  CURSOR_ATTRIBUTES,
  DDL_KEYWORDS,
  DROP_NAME_NOUNS,
  EXPR_CLAUSE_TERMINATORS,
  EXPR_INFIX_DIRECT,
  FETCH_ORIENTATIONS,
  FOLLOW_HIDDEN,
  GRANT_OBJECT_KIND_WORDS,
  GRAPH_WORKSPACE_CLAUSES,
  HIERARCHY_CLAUSE_FUNCTIONS,
  HIERARCHY_CLAUSE_STARTERS,
  INCOMPLETE_FROM_FOLLOW,
  INCOMPLETE_HAVING_FOLLOW,
  INCOMPLETE_WHERE_FOLLOW,
  INTERVAL_UNITS,
  JOIN_STARTERS,
  JSON_CALL_CLAUSE_STARTERS,
  JSON_CLAUSE_CALL_NAMES,
  MERGE_OPERATIONS,
  NON_ALIAS,
  OBJECT_PRIVILEGE_WORDS,
  OPERAND_END_WORDS,
  PREDICATE_SLOT_PREV,
  QUERY_CLAUSES,
  REGEXPR_CALL_SYNTAX,
  REGEXPR_CLAUSE_CALLS,
  REGEXPR_CLAUSE_WORDS,
  RESERVED_OPERANDS,
  SELECT_STOP_CLAUSES,
  SET_OPERATORS,
  SPECIAL_CALL_NAMES,
  STMT_BLOCK_END_STOP_PREV_WORDS,
  STRUCTURED_FILTER_CLAUSES,
  SUBSELECT_CONTEXT_WORDS,
  TABLE_CONSTRAINT_STARTERS,
  TYPED_LITERAL_WORDS,
  UNAMBIGUOUS_STMT_START_WORDS,
  USERGROUP_CLAUSES,
  VALID_DDL_MODIFIERS,
  VALID_DDL_NOUNS,
  WINDOW_FUNCTIONS,
} from './keyword-sets';

/** A token edge `[token index, 'start' | 'end', characters after that edge]`. */
export type TokenEdge = readonly [number, 'start' | 'end', number?];

/** QuickFix of a {@link ClauseIssue}: replace the text between two token edges with `text`. */
export interface IssueFix {
  readonly title: string;
  readonly from: TokenEdge;
  readonly to: TokenEdge;
  readonly text: string;
  readonly preferred: boolean;
  /** Further edits of the same fix (the `)` of `Enclose the IN list in parentheses`). */
  readonly more?: ReadonlyArray<{ readonly from: TokenEdge; readonly to: TokenEdge; readonly text: string }>;
}

export interface ClauseIssue {
  readonly ruleId: 'HANA-SYN-021' | 'HANA-SYN-023' | 'HANA-SYN-024' | 'HANA-SYN-025' | 'HANA-SYN-042' | 'HANA-SYN-046';
  readonly tokIdx: number;
  /** Last token of the span when it covers more than `tokIdx` (`NOT LIKE`). */
  readonly endTokIdx?: number;
  readonly message: string;
  readonly replaceWith?: string;
  /** `HANA-SYN-023`: QuickFix inserts `,` after this token. */
  readonly insertCommaAfter?: number;
  /** Valid SQL that most likely hides a mistake; a second QuickFix inserts `AS ` before `tokIdx`. */
  readonly likelyAlias?: boolean;
  /** QuickFix: insert `text` right after token `afterTok` (`Insert 'IMMEDIATE'`). */
  readonly insert?: { readonly afterTok: number; readonly text: string };
  /** Other QuickFixes (`Remove trailing ','`, `Remove duplicate '='`, `Replace ':' with '::'`). */
  readonly fixes?: readonly IssueFix[];
  /**
   * Last token the parser checked past the issue: it read on after a gap (the element list after a missing table
   * name), so the token heuristics stay off these tokens too ({@link StatementOutcome}).
   */
  readonly checkedTo?: number;
}

/**
 * A consumed `EXEC` / `EXECUTE IMMEDIATE` statement, for the binding and static-literal checks that need the
 * document text (`HANA-SYN-043`, `syntax.ts`). Token indices refer to the hooks' token array.
 */
export interface ExecStatement {
  readonly kwIdx: number;
  /** `[start, end)` token range of the SQL expression (`'SELECT ...'`, `'SELECT a ' || 'FROM t'`, `:lv_sql`). */
  readonly sql: readonly [number, number];
  /** First token of each `INTO` target. */
  readonly into: readonly number[];
  /** `[start, end)` token ranges of the `USING` expressions, or `null` without `USING`. */
  readonly using: ReadonlyArray<readonly [number, number]> | null;
  readonly usingIdx: number;
}

/**
 * How the parser left one statement (or condition) `[start, end)`. The token heuristics of `HANA-SYN-023` / `024` /
 * `025` (`syntax.ts`) are dropped inside the tokens the parser checked: a statement it consumed (`ok`), or the part of
 * it up to the issue it reported (`stop`), minus the groups it skipped without checking (`skipped`). A statement it
 * bailed on (`bail`), or one that already carried a diagnostic (`prior`), keeps the heuristics.
 */
export interface StatementOutcome {
  readonly start: number;
  readonly end: number;
  readonly kind: 'ok' | 'stop' | 'bail';
  /** `stop`: the last token of the reported issue. */
  readonly stopTok: number;
  readonly prior: boolean;
  /** The action statement of a `DECLARE ... HANDLER FOR <condition>` header (`StatementWalkerHooks.checkStatement`). */
  readonly handlerBody: boolean;
  /** `[from, to)` token ranges that were skipped without being checked. */
  readonly skipped: ReadonlyArray<readonly [number, number]>;
  /** `[from, to)` token ranges of the `SQL FUNCTION` blocks in the statement, in text order: the walker checks their statements. */
  readonly nested: ReadonlyArray<readonly [number, number]>;
}

/** Silent abort: the statement uses syntax that is not modelled. */
class Bail {
  readonly bail = true;
}

/** Definite clause-boundary error. */
class Stop {
  constructor(readonly issue: ClauseIssue) {}
}

const BAIL = new Bail();

const COMPARISON_OPS = new Set<string>(['=', '<>', '!=', '<', '>', '<=', '>=']);
/** Binary operators that never start an operand (`+` / `-` may be unary). */
const BINARY_ONLY_OPS = new Set<string>(['*', '/', '%', '||', '=', '<>', '!=', '<', '>', '<=', '>=', '~=', '^=']);
/** Tokens before which a statement start is still part of the statement (`x =\n SELECT`, `AND\n IF`). */
const STATEMENT_CONTINUES_AFTER = new Set<string>([';', ',', '(', '[', '.', '::', ':=', '=', '=>', ...STMT_BLOCK_END_STOP_PREV_WORDS]);
/** Token types that need a space after a keyword inserted right before them (`('K-ANONYMITY'` -> `(ALGORITHM 'K-ANONYMITY'`). */
const GLUED_AFTER_INSERT = new Set<Token['type']>(['word', 'number', 'string', 'qident', 'var', 'sysvar', 'param']);
/** Words that end an expression: an operator right before one of them lacks its right operand. */
const OPERAND_END = new Set<string>([...SELECT_STOP_CLAUSES, ...EXPR_CLAUSE_TERMINATORS, ...OPERAND_END_WORDS]);
/** Words before the pattern of any regular expression function (`START`, `AFTER`). */
const REGEXPR_PREFIX_WORDS = new Set<string>(Object.values(REGEXPR_CALL_SYNTAX).flatMap((s) => s.prefix));
/** Keyword values of any regular expression function clause (`OCCURRENCE ALL`). */
const REGEXPR_VALUE_WORDS = new Set<string>(Object.values(REGEXPR_CALL_SYNTAX).flatMap((s) => s.clauses.flatMap((c) => c.values)));

/** The index after one side of a join cardinality at `k` (`MANY`, `ONE`, `EXACT ONE`, or an `EXACT` alone), or `k` when there is none. */
function joinCardinalitySideEnd(T: readonly Token[], k: number, end: number): number {
  const up = (j: number): string => (j < end && T[j]?.type === 'word' ? T[j].text.toUpperCase() : '');
  if (up(k) === 'EXACT') return up(k + 1) === 'ONE' ? k + 2 : k + 1;
  return up(k) === 'MANY' || up(k) === 'ONE' ? k + 1 : k;
}

/** A join cardinality starts at `k`: one side and its `TO`. Without the `TO`, the word may be a name (`FROM a ONE`). */
export function isJoinCardinalityAt(T: readonly Token[], k: number, end = T.length): boolean {
  const to = joinCardinalitySideEnd(T, k, end);
  return to > k && to < end && T[to].type === 'word' && T[to].text.toUpperCase() === 'TO';
}

/**
 * Creates the walker hooks that run the clause parsers. `report` receives one issue per statement;
 * `hasDiagnosticIn` tells whether a token range already carries a diagnostic.
 */
export function createClauseHooks(
  T: readonly Token[],
  report: (issue: ClauseIssue) => void,
  hasDiagnosticIn: (start: number, end: number) => boolean,
  onExec?: (stmt: ExecStatement) => void,
  onOutcome?: (outcome: StatementOutcome) => void,
  cloudOnly = false
): StatementWalkerHooks {
  let lim = 0;
  let i = 0;
  /** Recovered issues of the current statement: hierarchy calls, unknown types (reported even when parsing stops later). */
  let soft: ClauseIssue[] = [];
  /** Token ranges of the current statement that were skipped without being checked. */
  let skipped: Array<readonly [number, number]> = [];
  /** Token ranges of the `SQL FUNCTION` blocks that the current statement reads as table references. */
  let nested: Array<readonly [number, number]> = [];
  /** The index after the `END` of each block that the walker has read, by the index of its `BEGIN`. */
  const blockEnds = new Map<number, number>();
  /** The `(` of each regular expression call of the current statement whose clause list was checked. */
  let regexprChecked = new Set<number>();
  /** Records `[from, i)` as skipped (after a lenient scan that started at `from`). */
  const skippedFrom = (from: number): void => {
    if (i > from) skipped.push([from, i]);
  };

  // ---- token helpers ----------------------------------------------------------------------------------------
  const tok = (k: number): Token | undefined => (k < lim ? T[k] : undefined);
  const up = (k: number): string => {
    const t = tok(k);
    return t && t.type === 'word' ? t.text.toUpperCase() : '';
  };
  const tx = (k: number): string => tok(k)?.text ?? '';
  const isWord = (k: number, w: string): boolean => up(k) === w;
  const atEnd = (): boolean => i >= lim;

  const eat = (w: string): boolean => {
    if (isWord(i, w) || (tok(i)?.type !== 'word' && tx(i) === w)) {
      i++;
      return true;
    }
    return false;
  };
  const expect = (w: string): void => {
    if (!eat(w)) throw BAIL;
  };
  /**
   * Throws `HANA-SYN-021` when the word at `k` is a typo of one of `words` (a fixed keyword slot of a statement);
   * returns otherwise.
   */
  const slotTypo = (k: number, words: readonly string[], context: string): void => {
    const t = tok(k);
    if (t?.type !== 'word' || KEYWORDS.has(t.text.toUpperCase())) return;
    const fix = suggestSlotKeyword(t.text, words);
    if (fix) throw new Stop({ ruleId: 'HANA-SYN-021', tokIdx: k, message: `Unknown keyword '${t.text}' ${context}. Did you mean '${fix}'?`, replaceWith: fix });
  };
  /**
   * Throws `HANA-SYN-021` when the type that starts at `k` is a misspelled built-in type, or, for `TABLE (...)` and
   * `ROW (...)`, has one in a column (`syntax-rules.md` `HANA-SYN-021` item 8). At a `(`, checks the types of the
   * `<name> <type>` list it opens (cursor parameters). Returns otherwise.
   */
  const typeTypo = (k: number, context?: string): void => {
    const found =
      tx(k) === '(' ? tableTypeTypos(T, k)[0]
      : isWord(k, 'TABLE') || isWord(k, 'ROW') ? tableTypeTypos(T, k + 1)[0]
      : { tokIdx: k, fix: builtinTypeTypo(T, k) };
    if (!found?.fix || found.tokIdx >= lim) return;
    const where = context ? ` in ${context}` : '';
    throw new Stop({ ruleId: 'HANA-SYN-021', tokIdx: found.tokIdx, message: `Unknown data type '${tx(found.tokIdx)}'${where}. Did you mean '${found.fix}'?`, replaceWith: found.fix });
  };
  /**
   * Records `HANA-SYN-046` when the type at `k`, where only a built-in type can stand, is one that SAP HANA does not
   * have, or, at `TABLE`, for each such column type of `TABLE (...)`. Parsing continues.
   */
  const unknownTypes = (k: number, context?: string): void => {
    for (const at of isWord(k, 'TABLE') ? tableTypeUnknowns(T, k + 1) : isUnknownType(T, k) ? [k] : []) {
      if (at + 1 < lim) soft.push({ ruleId: 'HANA-SYN-046', tokIdx: at, message: unknownTypeMessage(T, at, context), replaceWith: unknownTypeCounterpart(T, at) });
    }
  };
  /**
   * Committed keyword slot (`syntax-rules.md`, `HANA-SYN-042` *Committed and speculative keyword slots*): the word just
   * consumed, read in a keyword position, leaves only `words` as its continuation (`RESET` -> `BY`). Consumes one of
   * them. A typo of one is `HANA-SYN-021`; anything else is `HANA-SYN-025` on the committing word, with `Insert` for
   * each choice (preferred when there is one). When the committing word starts the next statement on a new line
   * ({@link nextStatementAt}), the `;` before it is missing instead. A slot after an expression, or after a name or value that other syntax
   * may follow, uses {@link expect}: the parser may have stopped short of it. A name or value with a single
   * continuation commits like a word (`REFRESH VIEW <name>` -> `ANONYMIZATION`). In a closed choice, `preferred` names
   * the choice that is offered as the preferred QuickFix (`NOT` -> `NULL` before `HIDDEN`).
   */
  const commit = (words: readonly string[], production: string, preferred?: string): void => {
    for (const w of words) if (eat(w)) return;
    const kw = i - 1;
    // `CREATE USERGROUP g` + newline + `DROP USERGROUP g;`: the next statement, not a clause without its keyword
    if (nextStatementAt(kw)) {
      throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: kw, message: `Missing ';' at end of preceding statement before '${tx(kw)}'.`, insert: { afterTok: kw - 1, text: ';' } });
    }
    const t = tok(i);
    if (t?.type === 'word' && !KEYWORDS.has(up(i))) {
      const fix = words.length === 1 ? suggestSlotKeyword(t.text, words) : suggestOptionKeyword(t.text, words);
      if (fix) throw new Stop({ ruleId: 'HANA-SYN-021', tokIdx: i, message: `Unknown keyword '${t.text}' after '${tx(kw)}'. Did you mean '${fix}'?`, replaceWith: fix });
    }
    const quoted = words.map((w) => `'${w}'`);
    const what = quoted.length === 1 ? quoted[0] : `${quoted.slice(0, -1).join(', ')} or ${quoted[quoted.length - 1]}`;
    const message = `Incomplete ${production}: missing ${what} after '${tx(kw)}'.`;
    // `(ALGORITHM 'K-ANONYMITY'`: no space after `(`, one before a token that was glued to the committing word
    const next = T[kw + 1];
    const gap = (w: string): string => `${tx(kw) === '(' ? '' : ' '}${w}${next && !next.wsBefore && GLUED_AFTER_INSERT.has(next.type) ? ' ' : ''}`;
    if (words.length === 1) throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: kw, message, insert: { afterTok: kw, text: gap(words[0]) } });
    const fixes = words.map((w): IssueFix => ({ title: `Insert '${w}'`, from: [kw, 'end'], to: [kw, 'end'], text: gap(w), preferred: w === preferred }));
    throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: kw, message, fixes });
  };

  /** Skips a balanced `(` ... `)` / `[` ... `]` group starting at `i`. */
  const skipGroup = (): void => {
    const from = i;
    const open = tx(i);
    const close = open === '(' ? ')' : ']';
    let depth = 0;
    for (; i < lim; i++) {
      if (tx(i) === open) depth++;
      else if (tx(i) === close && --depth === 0) {
        i++;
        skippedFrom(from);
        return;
      }
    }
    throw BAIL;
  };

  const isNameTok = (k: number): boolean => {
    const t = tok(k);
    if (!t) return false;
    if (t.type === 'qident') return true;
    return t.type === 'word' && !RESERVED.has(t.text.toUpperCase());
  };

  // ---- operand and operator checks (HANA-SYN-023 / 024 / 025) --------------------------------------------------
  /** First token of the current statement, and whether it is a statement of a `BEGIN ... END` block. */
  let stmtStart = 0;
  let blockScope = false;
  /** The current statement already carried a diagnostic: its own issues are dropped as a cascade. */
  let priorDiagnostic = false;
  /** The current statement is a statement of a top-level SQL section. */
  let topScope = false;
  /**
   * The current statement is a query, DML or SQLScript statement, which no DDL verb continues: a DDL verb on a new line
   * starts the next statement. In a DDL statement it does not (`ALTER TABLE t` + newline + `DROP (a)`).
   */
  let ddlEndsStatement = false;
  /** A comparison or predicate was read since the last `AND` / `OR` of the current condition. */
  let cmpSeen = false;
  /** Upper-case name of the innermost function call whose arguments are being read. */
  let callName = '';
  /** Upper-case names of the cursors declared in the section (`DECLARE CURSOR c`, `DECLARE c CURSOR`). */
  let cursorNames: ReadonlySet<string> | null = null;
  const declaredCursors = (): ReadonlySet<string> => {
    if (cursorNames) return cursorNames;
    const names = new Set<string>();
    const wordAt = (k: number): string => (T[k]?.type === 'word' ? T[k].text.toUpperCase() : '');
    for (let k = 0; k + 2 < T.length; k++) {
      if (wordAt(k) !== 'DECLARE') continue;
      if (wordAt(k + 1) === 'CURSOR' && T[k + 2].type === 'word') names.add(T[k + 2].text.toUpperCase());
      else if (T[k + 1].type === 'word' && wordAt(k + 2) === 'CURSOR') names.add(T[k + 1].text.toUpperCase());
    }
    cursorNames = names;
    return names;
  };
  /** Variables of the section (see {@link collectSectionVariables}), collected on first use. */
  let variableNames: ReadonlySet<string> | null = null;
  const sectionVariables = (): ReadonlySet<string> => (variableNames ??= collectSectionVariables(T));

  /** The token at `k` (before `i`) is an operator that still needs its right operand. */
  const isOperatorAt = (k: number): boolean => {
    if (k < stmtStart) return false;
    const t = T[k];
    if (!t) return false;
    if (t.type === 'op') return BINARY_ONLY_OPS.has(t.text) || t.text === '+' || t.text === '-';
    // `IN` takes a list or a variable, never an operand slot of its own
    return t.type === 'word' && EXPR_INFIX_DIRECT.has(t.text.toUpperCase()) && t.text.toUpperCase() !== 'IN';
  };
  /** The token at `k` ends an operand slot: the statement end, `)`, `,`, `;`, a clause word (not a `LEFT(` call) or a join cardinality. */
  const endsOperandAt = (k: number): boolean => {
    const t = tok(k);
    if (!t) return true;
    if (t.text === ')' || t.text === ',' || t.text === ';') return true;
    return t.type === 'word' && ((OPERAND_END.has(t.text.toUpperCase()) && tx(k + 1) !== '(') || cardinalityAt(k));
  };
  /** Text of the token at `k` in messages: clause keywords upper-case, `AND` / `OR` as written, `EOF` past the end. */
  const shownAt = (k: number): string => {
    const t = T[k];
    if (!t) return 'EOF';
    const w = t.text.toUpperCase();
    return t.type === 'word' && w !== 'AND' && w !== 'OR' ? w : t.text;
  };
  const removeFix = (title: string, from: TokenEdge, to: TokenEdge, preferred = true): IssueFix => ({ title, from, to, text: '', preferred });

  /**
   * Operator errors at an operand slot `i` (`HANA-SYN-024`): an operator before the end of the expression lacks its right
   * operand (`a + FROM`), two binary operators follow each other (`a = = 1`, `a * / b`), or a binary operator starts the
   * expression (`WHERE = 1`).
   */
  const operandSlot = (): void => {
    const p = i - 1;
    if (isOperatorAt(p) && endsOperandAt(i)) {
      throw new Stop({ ruleId: 'HANA-SYN-024', tokIdx: p, message: `Dangling operator '${T[p].text}' before '${shownAt(i)}'.` });
    }
    const t = tok(i);
    if (t?.type !== 'op' || !BINARY_ONLY_OPS.has(t.text)) return;
    if (!isOperatorAt(p)) throw new Stop({ ruleId: 'HANA-SYN-024', tokIdx: i, message: `Unexpected leading operator '${t.text}'.` });
    const first = T[p].text;
    throw new Stop({
      ruleId: 'HANA-SYN-024',
      tokIdx: i,
      message: `Unexpected operator '${t.text}' after '${first}'.`,
      fixes:
        first === t.text
          ? [removeFix(`Remove duplicate '${t.text}'`, [p, 'end'], [i, 'end'])]
          : [removeFix(`Remove '${first}'`, [p, 'start'], [i, 'start'], false), removeFix(`Remove '${t.text}'`, [p, 'end'], [i, 'end'], false)],
    });
  };

  /** An operand can start at `k`: a literal, variable, parameter, quoted identifier, or a word that is not a keyword. */
  const valueStartAt = (k: number, inCall: boolean): boolean => {
    const t = tok(k);
    if (!t) return false;
    if (t.type === 'number' || t.type === 'string' || t.type === 'qident' || t.type === 'var' || t.type === 'param' || t.type === 'sysvar') return true;
    if (t.type !== 'word') return false;
    const w = t.text.toUpperCase();
    if (RESERVED_OPERANDS.has(w)) return true;
    if (KEYWORDS.has(w) || RESERVED.has(w)) return false;
    return !(inCall && (CALL_INFIX_OR_CLAUSE.has(w) || CALL_PREFIX_WORDS.has(w)));
  };

  /**
   * A `THEN` follows `k` in the current `CASE` branch: at parenthesis depth 0 and outside nested `CASE ... END`, before
   * the `WHEN`, `ELSE` or `END` that ends the branch, a `)` that closes an enclosing group, or the statement end.
   */
  const thenBeforeBranchEnd = (k: number): boolean => {
    let depth = 0;
    let caseDepth = 0;
    for (; k < lim; k++) {
      const x = T[k].text;
      if (x === '(' || x === '[') depth++;
      else if (x === ')' || x === ']') {
        if (depth === 0) return false;
        depth--;
      } else if (depth === 0 && x === ';') return false;
      else if (depth === 0 && T[k].type === 'word') {
        const w = x.toUpperCase();
        if (w === 'CASE') caseDepth++;
        else if (w === 'END' && caseDepth > 0) caseDepth--;
        else if (caseDepth === 0 && w === 'THEN') return true;
        else if (caseDepth === 0 && (w === 'WHEN' || w === 'ELSE' || w === 'END')) return false;
      }
    }
    return false;
  };

  /**
   * `HANA-SYN-025`: the `WHEN` / `THEN` of a `CASE` expression or a `CASE JOIN` is missing after `after`, with `Insert '<word>'`: a `THEN`
   * after the condition, a `WHEN` before the branch it starts (on the branch's line when the branch starts a new line).
   */
  const missingCaseWord = (word: 'WHEN' | 'THEN', after: number, production = 'CASE expression'): never => {
    throw new Stop({
      ruleId: 'HANA-SYN-025',
      tokIdx: after,
      message: `Incomplete ${production}: missing '${word}' after '${tx(after)}'.`,
      ...(word === 'THEN'
        ? { insert: { afterTok: after, text: ' THEN' } }
        : { fixes: [{ title: "Insert 'WHEN'", from: [after + 1, 'start'], to: [after + 1, 'start'], text: 'WHEN ', preferred: true }] }),
      checkedTo: after + 1,
    });
  };

  /**
   * The branches `WHEN [NOT] MATCHED [AND <condition>] THEN <operation>` of a `MERGE` from `i` (`HANA-SYN-025` item 8):
   * a `[NOT] MATCHED` without its `WHEN`, and an `UPDATE`, `DELETE` or `INSERT` operation without its `THEN`. A
   * `MATCHED` counts as a branch only where `THEN`, `AND` or an operation follows it, and not after `.`. The words of
   * a `CASE ... END` expression belong to no branch ({@link mergeCaseExpressions} checks them).
   */
  const mergeBranchKeywords = (): void => {
    /** The `END` of the `CASE` expression at `k`, or `k` for any other token and a `CASE` without an `END`. */
    const pastCase = (k: number): number => (isWord(k, 'CASE') ? Math.max(k, caseExpressionEnd(T, k, lim)) : k);
    /** Last token of the branch at `k`: before the next `WHEN` at depth 0, or the statement end. */
    const branchEnd = (k: number): number => {
      let d = 0;
      for (let j = k + 1; j < lim; j++) {
        const y = T[j].text;
        if (y === '(' || y === '[') d++;
        else if (y === ')' || y === ']') d--;
        else if (d === 0 && (isWord(j, 'WHEN') || y === ';')) return j - 1;
        else j = pastCase(j);
      }
      return lim - 1;
    };
    // A branch without its `WHEN` reads as part of the previous one: its words are no cascade of operator mistakes
    // `WHEN` goes before the branch it starts (on the branch's line), `THEN` after the branch header
    const missing = (word: 'WHEN' | 'THEN', at: number): never => {
      throw new Stop({
        ruleId: 'HANA-SYN-025',
        tokIdx: at,
        message: `Incomplete MERGE statement: missing '${word}' before '${tx(at)}'.`,
        ...(word === 'WHEN'
          ? { fixes: [{ title: "Insert 'WHEN'", from: [at, 'start'], to: [at, 'start'], text: 'WHEN ', preferred: true }] }
          : { insert: { afterTok: at - 1, text: ' THEN' } }),
        checkedTo: word === 'WHEN' ? branchEnd(at) : at,
      });
    };
    let depth = 0;
    for (let k = i; k < lim; k++) {
      const x = T[k].text;
      if (x === '(' || x === '[') depth++;
      else if (x === ')' || x === ']') depth--;
      else k = pastCase(k);
      if (depth !== 0 || !isWord(k, 'MATCHED') || tx(k - 1) === '.') continue;
      const next = up(k + 1);
      if (next !== 'THEN' && next !== 'AND' && !MERGE_OPERATIONS.has(next)) continue;
      const first = isWord(k - 1, 'NOT') ? k - 1 : k;
      if (!isWord(first - 1, 'WHEN')) missing('WHEN', first);
      if (MERGE_OPERATIONS.has(next)) missing('THEN', k + 1);
      if (next !== 'AND') continue;
      // The condition runs to `THEN`; an operation at depth 0 before it lacks the `THEN`
      let d = 0;
      for (let j = k + 2; j < lim; j++) {
        const y = T[j].text;
        if (y === '(' || y === '[') d++;
        else if (y === ')' || y === ']') d--;
        else if (d === 0 && (isWord(j, 'THEN') || isWord(j, 'WHEN') || y === ';')) break;
        else if (d === 0 && MERGE_OPERATIONS.has(up(j)) && tx(j - 1) !== '.') missing('THEN', j);
        else j = pastCase(j);
      }
    }
  };

  /**
   * The `CASE` expressions of a part of a `MERGE` that uses syntax that is not modelled ({@link mergeStatement}): from
   * `i`, in the source part from the first `ON` at depth 0. Throws the missing `WHEN` or `THEN` of the first incomplete one
   * ({@link missingCaseWord}). Every other mistake in the part is left to the token heuristics, which also keep the tokens
   * before the reported expression.
   */
  const mergeCaseExpressions = (source: boolean): void => {
    const from = i;
    let depth = 0;
    let k = from;
    for (; source && k < lim && !(depth === 0 && isWord(k, 'ON')); k++) {
      if (tx(k) === '(') depth++;
      else if (tx(k) === ')') depth--;
    }
    for (; k < lim; k++) {
      if (!isWord(k, 'CASE') || tx(k - 1) === '.') continue;
      const before = { soft: soft.length, skipped: skipped.length, regexpr: new Set(regexprChecked) };
      i = k;
      callName = '';
      cmpSeen = false;
      try {
        primary();
      } catch (e) {
        if (e instanceof Stop && e.issue.message.startsWith('Incomplete CASE expression')) {
          skipped.push([from, k]);
          throw e;
        }
        if (!(e instanceof Stop) && !(e instanceof Bail)) throw e;
      }
      soft.length = before.soft;
      skipped.length = before.skipped;
      regexprChecked = before.regexpr;
    }
  };

  const cardinalitySideEnd = (k: number): number => joinCardinalitySideEnd(T, k, lim);
  const cardinalityAt = (k: number): boolean => isJoinCardinalityAt(T, k, lim);
  /** `FROM a ONE`, `SELECT a ONE`: a cardinality word without its `TO` is a name. */
  const cardinalityName = (k: number): boolean => cardinalitySideEnd(k) > k && !cardinalityAt(k);

  /**
   * No table reference starts at `i`, where `FROM`, `JOIN` or the `,` of a `FROM` clause needs one: the end, `)`, a `,`, a
   * join word (catalog role `join-starter`, not a call such as `LEFT(`), a join cardinality, a clause word of
   * `incomplete-from-follow`, or, inside a block, a statement that starts the next line (`lt = SELECT a FROM` + newline +
   * `lt2 = SELECT ...`): an assignment to a variable of the section, `<v> :=`, or an unambiguous statement word. A word
   * that is not reserved may name a table (`FROM one`, `JOIN offset ON ...`): `OFFSET` counts only before its row count.
   */
  const tableMissing = (): boolean => {
    const t = tok(i);
    if (!t || t.text === ')' || t.text === ',') return true;
    const w = up(i);
    const next = tok(i + 1);
    if (JOIN_STARTERS.includes(w) && RESERVED.has(w)) return next?.text !== '(';
    // `JOIN MANY TO ONE JOIN u`; `FROM one to` is a table with an alias
    const secondSide = cardinalitySideEnd(i) + 1;
    if (cardinalityAt(i) && cardinalitySideEnd(secondSide) > secondSide) return true;
    if (INCOMPLETE_FROM_FOLLOW.has(w) && (RESERVED.has(w) || next?.type === 'number' || next?.type === 'var' || next?.type === 'param')) return true;
    return (
      blockScope &&
      t.nlBefore > 0 &&
      (((t.type === 'word' || t.type === 'var') && next?.text === ':=') ||
        assignsSectionVariable(T, i, sectionVariables()) ||
        (t.type === 'word' && UNAMBIGUOUS_STMT_START_WORDS.has(w)))
    );
  };

  /** `HANA-SYN-025`: the `FROM` at `fromIdx` (`i` is past it) has no source ({@link tableMissing}). */
  const missingFromSource = (fromIdx: number): void => {
    if (tableMissing()) incompleteClause(fromIdx, 'table reference');
  };

  /** `,` at `commaIdx` is followed by the end of its list: `HANA-SYN-024` with `Remove trailing ','`. */
  const trailingComma = (commaIdx: number): never => {
    throw new Stop({
      ruleId: 'HANA-SYN-024',
      tokIdx: commaIdx,
      message: `Unexpected trailing ',' before '${T[commaIdx + 1]?.text ?? 'EOF'}'.`,
      fixes: [removeFix("Remove trailing ','", [commaIdx, 'start'], [commaIdx, 'end'])],
    });
  };

  /** `HANA-SYN-025`: the clause keyword at `kwIdx` is directly followed by the end of its clause. */
  const incompleteClause = (kwIdx: number, missingWhat: string): never => {
    throw new Stop({
      ruleId: 'HANA-SYN-025',
      tokIdx: kwIdx,
      message: `Incomplete '${T[kwIdx].text.toUpperCase()}' clause: missing ${missingWhat} before '${T[i]?.text ?? 'EOF'}'.`,
    });
  };

  /**
   * `HANA-SYN-025`: the word (or words `[kwFrom, kwTo]`) before `i` needs an operand, a list or an item, and the token at
   * `i` ends the operand slot (`LIMIT;`, `ORDER BY;`, `ON WHERE`, `UNION)`): `Incomplete <production>: missing <what>
   * after '<word>'.` No QuickFix, since the missing part is unknown.
   */
  const needOperand = (kwFrom: number, production: string, what: string, kwTo = kwFrom): void => {
    if (!endsOperandAt(i) && !SET_OPERATORS.has(up(i))) return;
    throw new Stop({
      ruleId: 'HANA-SYN-025',
      tokIdx: kwFrom,
      ...(kwTo !== kwFrom ? { endTokIdx: kwTo } : {}),
      message: `Incomplete ${production}: missing ${what} after '${shownAt(kwTo)}'.`,
    });
  };

  /**
   * `HANA-SYN-024`: a modifier at `i` repeats or contradicts the one before it (`DISTINCT DISTINCT`, `ASC DESC`), with a
   * QuickFix that removes the second (preferred for a repeat).
   */
  const repeatedModifier = (choices: readonly string[]): void => {
    if (!choices.includes(up(i))) return;
    const first = up(i - 1);
    const second = up(i);
    throw new Stop({
      ruleId: 'HANA-SYN-024',
      tokIdx: i,
      message: `Unexpected '${second}' after '${first}'.`,
      fixes: [removeFix(first === second ? `Remove duplicate '${second}'` : `Remove '${second}'`, [i - 1, 'end'], [i, 'end'], first === second)],
    });
  };

  /** Parenthesis depth of `k` relative to the statement start. */
  const depthAt = (k: number): number => {
    let depth = 0;
    for (let j = stmtStart; j < k; j++) {
      if (T[j].text === '(' || T[j].text === '[') depth++;
      else if (T[j].text === ')' || T[j].text === ']') depth = Math.max(0, depth - 1);
    }
    return depth;
  };
  /**
   * A new statement starts on a new line at `k` inside a block (`x := 1` + newline + `y := 2`): the previous statement
   * misses its `;`. The token before `k` must not continue an expression (`=`, `,`, `AND`, an operator, ...).
   * A DDL verb (catalog role `ddl-statement`: `CREATE`, `ALTER`, `DROP`, ...) starts one too when no clause of the
   * current statement can begin with it ({@link ddlEndsStatement}).
   */
  const statementStartsAt = (k: number): boolean => {
    const t = tok(k);
    const p = T[k - 1];
    if (!blockScope || !t || !p || k <= stmtStart || t.nlBefore === 0) return false;
    if (p.type === 'op' || STATEMENT_CONTINUES_AFTER.has(p.type === 'word' ? p.text.toUpperCase() : p.text)) return false;
    if (depthAt(k) > 0) return false;
    if ((t.type === 'word' || t.type === 'var') && tx(k + 1) === ':=' && !isDeclaredType(T, k)) return true;
    // `DECLARE v INT` + newline + `v = 1;`: an assignment to a variable of the section, not an operand
    if (assignsSectionVariable(T, k, sectionVariables())) return true;
    // `:a.INSERT((4))` + newline + `c = :a;`: no operand of the statement before, whatever `c` is
    if (assignsAfterCompleteStatement(T, k) || leavesLoopAfterMissingSemicolon(T, k) || isMapReduceCall(T, k) || isLibraryCallStatement(T, k)) return true;
    if (t.type !== 'word') return false;
    const w = up(k);
    const pw = p.type === 'word' ? p.text.toUpperCase() : '';
    if (UNAMBIGUOUS_STMT_START_WORDS.has(w) || (ddlEndsStatement && DDL_KEYWORDS.has(w))) return true;
    if (w === 'INSERT') return !['AFTER', 'BEFORE', 'INSTEAD'].includes(pw);
    if (w === 'UPDATE') return !['FOR', 'ON', 'AFTER', 'BEFORE'].includes(pw);
    if (w === 'DELETE') return !['ON', 'AFTER', 'BEFORE'].includes(pw);
    if (w === 'BEGIN') return opensCompoundAfterMissingSemicolon(T, k);
    if (w === 'IF') return hasKeywordBeforeBoundary(T, k + 1, 'THEN');
    if (w === 'FOR') return pw !== 'HANDLER' && isForLoopHeader(T, k) && hasKeywordBeforeBoundary(T, k + 1, 'DO');
    const withKind = withStart(T, k);
    if (withKind === 'statement') return true;
    if (w === 'SELECT' || withKind === 'query') {
      // `... UNION ALL` + newline + `SELECT`: the next block of the query
      if ((pw === 'ALL' || pw === 'DISTINCT') && SET_OPERATORS.has(up(k - 2))) return false;
      // `INSERT INTO t` + newline + `SELECT ...`: the query belongs to the statement. A column alias `AS` or an
      // earlier set operator does not make a later `SELECT` part of it (they count only right before it, above),
      // nor does a method name (`:lt.INSERT(...)`).
      let depth = 0;
      for (let j = stmtStart; j < k; j++) {
        const x = T[j].text;
        if (x === '(' || x === '[') depth++;
        else if (x === ')' || x === ']') depth = Math.max(0, depth - 1);
        else if (depth === 0 && T[j].type === 'word' && T[j - 1]?.text !== '.' && SUBSELECT_CONTEXT_WORDS.has(x.toUpperCase())) {
          // A `WITH` clause (`WITH SYSTEM VERSIONING ...`, `WITH HINT (...)`) takes no query
          if (x.toUpperCase() !== 'WITH' || withStart(T, j) !== null) return false;
        }
      }
      return true;
    }
    return false;
  };

  /**
   * The next statement starts on a new line at `k`, where a committed slot of the current statement read its first word
   * as a keyword (`CREATE USERGROUP g` + newline + `DROP USERGROUP g;`): the statement walker ends a statement only at
   * `;` (and at a block keyword). The word is one of catalog role `unambiguous-statement-start`, or a DDL verb followed
   * by an object noun (`DROP USERGROUP`, `CREATE COLUMN TABLE`, `ALTER VIEW`; modifiers such as `OR REPLACE` or
   * `GLOBAL TEMPORARY` may come between). Top-level and block statements alike: {@link statementStartsAt} does not count a
   * DDL verb after a DDL statement, and only a slot that has already failed asks, so no clause of the statement is lost.
   */
  const nextStatementAt = (k: number): boolean => {
    const t = tok(k);
    const p = T[k - 1];
    if (!(topScope || blockScope) || !t || !p || k <= stmtStart || t.nlBefore === 0 || t.type !== 'word') return false;
    if (p.type === 'op' || STATEMENT_CONTINUES_AFTER.has(p.type === 'word' ? p.text.toUpperCase() : p.text)) return false;
    if (depthAt(k) > 0) return false;
    const w = up(k);
    if (UNAMBIGUOUS_STMT_START_WORDS.has(w)) return true;
    if (!DDL_KEYWORDS.has(w)) return false;
    let j = k + 1;
    while (VALID_DDL_MODIFIERS.has(up(j))) j++;
    return VALID_DDL_NOUNS.has(up(j));
  };

  /**
   * What an operand right after a complete expression means: in a condition, assignment or parenthesized expression a
   * missing operator (`HANA-SYN-024`), in a select list or argument list a missing `,` (`HANA-SYN-023`).
   */
  type OperandContext = 'none' | 'cond' | 'expr' | 'args' | 'select';

  /** Reports the token at `i`, which follows a complete expression in context `ctx`, when it starts an operand. */
  const operandAfterExpr = (ctx: OperandContext): void => {
    if (ctx === 'none') return;
    const t = tok(i);
    if (!t) return;
    if (t.text === '(') {
      if (ctx === 'select' || ctx === 'args') {
        throw new Stop({ ruleId: 'HANA-SYN-023', tokIdx: i, message: `Expected ',' before '(' in ${ctx === 'select' ? 'SELECT list' : 'argument list'}.`, insertCommaAfter: i - 1 });
      }
      throw new Stop({ ruleId: 'HANA-SYN-024', tokIdx: i, message: `Missing operator between '${tx(i - 1)}' and '('.` });
    }
    if (ctx === 'select' && t.text === '*') {
      throw new Stop({ ruleId: 'HANA-SYN-023', tokIdx: i, message: "Expected ',' before '*' in SELECT list.", insertCommaAfter: i - 1 });
    }
    // `a ANY (SELECT ...)`: the comparison operator before ANY / SOME / ALL is missing
    const quantifier = (ctx === 'cond' || ctx === 'expr') && t.type === 'word' && ['ANY', 'SOME', 'ALL'].includes(t.text.toUpperCase()) && tx(i + 1) === '(';
    // `SELECT a CASE WHEN ...`: the reserved `CASE` can only start an operand
    if (!quantifier && !isWord(i, 'CASE') && !valueStartAt(i, ctx === 'args')) return;
    if (ctx === 'select') {
      throw new Stop({ ruleId: 'HANA-SYN-023', tokIdx: i, message: `Expected ',' before '${t.text}' in SELECT list.`, insertCommaAfter: i - 1 });
    }
    if (ctx === 'args') throw new Stop({ ruleId: 'HANA-SYN-023', tokIdx: i, message: `Expected ',' before '${t.text}'.`, insertCommaAfter: i - 1 });
    throw new Stop({
      ruleId: 'HANA-SYN-024',
      tokIdx: i,
      message: ctx === 'cond' && cmpSeen ? `Missing logical or comparison operator before '${t.text}'.` : `Missing operator between '${tx(i - 1)}' and '${t.text}'.`,
    });
  };

  /** `HANA-SYN-025` with `Insert ';'` when a new statement starts at `i` (see {@link statementStartsAt}). */
  const missingSemicolon = (): void => {
    if (statementStartsAt(i)) {
      throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i, message: `Missing ';' at end of preceding statement before '${tx(i)}'.`, insert: { afterTok: i - 1, text: ';' } });
    }
  };

  // ---- boundary check ---------------------------------------------------------------------------------------
  /**
   * Requires `tok(i)` to be in `follow` (words or punctuation), the statement end, or `)` when `allowClose`.
   * A new statement on a new line inside a block -> HANA-SYN-025 (missing `;`). Typos of follow words -> HANA-SYN-021;
   * an operand after a complete expression -> HANA-SYN-023 / 024 by `ctx`; other non-keyword tokens -> HANA-SYN-042;
   * other keywords -> silent bail.
   */
  const boundary = (follow: readonly string[], context: string, allowClose: boolean, ctx: OperandContext = 'none'): void => {
    if (atEnd()) return;
    const t = tok(i);
    if (!t) return;
    const w = up(i);
    if (t.type === 'word' ? follow.includes(w) : follow.includes(t.text)) return;
    if (allowClose && t.text === ')') return;
    missingSemicolon();
    // `(a = 1,)`: a `,` right before `)` or the end
    if (t.text === ',' && (tx(i + 1) === ')' || !tok(i + 1))) trailingComma(i);
    if (t.type === 'word') {
      // `WHERE a = 1 ANDD b = 2`: a word between two operands of a condition reads as a misspelled `AND` / `OR`.
      if (ctx === 'cond' && !KEYWORDS.has(w) && !RESERVED.has(w) && (valueStartAt(i + 1, false) || tx(i + 1) === '(')) {
        const logical = suggestSlotKeyword(t.text, ['AND', 'OR']);
        if (logical) throw new Stop({ ruleId: 'HANA-SYN-021', tokIdx: i, message: `Unknown keyword '${t.text}' in condition. Did you mean '${logical}'?`, replaceWith: logical });
      }
      const words = follow.filter((f) => /^[A-Z_]+$/.test(f));
      // Clause keywords win over the block stops (`WHER` is `WHERE`, not `WHEN`). A keyword is never a typo (`a = 1 of`).
      const known = KEYWORDS.has(w) || RESERVED.has(w);
      const fix = known ? null : (suggestSlotKeyword(t.text, words.filter((f) => !BLOCK_STOPS.has(f))) ?? suggestSlotKeyword(t.text, words));
      if (fix) {
        throw new Stop({
          ruleId: 'HANA-SYN-021',
          tokIdx: i,
          message: `Unknown keyword '${t.text}' after ${context}. Did you mean '${fix}'?`,
          replaceWith: fix,
        });
      }
    }
    operandAfterExpr(ctx);
    if (t.type === 'word' && (KEYWORDS.has(w) || RESERVED.has(w))) throw BAIL;
    if (t.type === 'other' || t.type === 'raw') throw BAIL;
    const shownList = follow.filter((f) => !FOLLOW_HIDDEN.has(f));
    const shown = shownList.slice(0, 10).map((f) => `'${f}'`).join(', ');
    throw new Stop({
      ruleId: 'HANA-SYN-042',
      tokIdx: i,
      message: `Unexpected '${t.text}' after ${context}; expected ${shown}${shownList.length > 10 ? ', ...' : ''}.`,
    });
  };

  /**
   * Optional `[AS] alias`. An implicit alias candidate that is a typo of a `follow` keyword and is not itself
   * followed by a valid boundary is reported as a typo (`SELECT a FROMM t`, `FROM t WHEREE x = 1`).
   */
  const alias = (follow: readonly string[], context: string, allowColumnList: boolean): string | null => {
    if (eat('AS')) {
      const t = tok(i);
      if (!t || (t.type !== 'word' && t.type !== 'qident' && t.type !== 'string')) throw BAIL;
      i++;
      if (allowColumnList && tx(i) === '(') skipGroup();
      return t.text;
    }
    const t = tok(i);
    if (!t) return null;
    missingSemicolon(); // `FROM t` + newline + `call p(...)`: not an alias
    if (t.type === 'qident' || (t.type === 'word' && !RESERVED.has(up(i)) && (cardinalityName(i) || !NON_ALIAS.has(up(i))))) {
      const n = tok(i + 1);
      const nextOk =
        !n ||
        (n.type === 'word' ? follow.includes(n.text.toUpperCase()) || NON_ALIAS.has(n.text.toUpperCase()) : follow.includes(n.text) || n.text === ')');
      if (!nextOk && t.type === 'word') {
        const words = follow.filter((f) => /^[A-Z_]+$/.test(f) && f.length >= 4);
        const fix = matchKeywordTypo(t.text, words.filter((f) => !BLOCK_STOPS.has(f))) ?? matchKeywordTypo(t.text, words);
        if (fix) {
          throw new Stop({
            ruleId: 'HANA-SYN-021',
            tokIdx: i,
            message: `Unknown keyword '${t.text}' after ${context}. Did you mean '${fix}'?`,
            replaceWith: fix,
          });
        }
      }
      i++;
      if (allowColumnList && tx(i) === '(') skipGroup();
      return t.text;
    }
    return null;
  };

  // ---- expressions (Pratt) ------------------------------------------------------------------------------------
  /** The call group opened at `open` has a top-level `SERIES TABLE <name>` argument (series functions, §4.7). */
  const hasSeriesTableArg = (open: number): boolean => {
    let depth = 0;
    for (let k = open; k < lim; k++) {
      if (tx(k) === '(') depth++;
      else if (tx(k) === ')' && --depth === 0) return false;
      else if (depth === 1 && isWord(k, 'SERIES') && isWord(k + 1, 'TABLE')) return true;
    }
    return false;
  };

  /**
   * `( <arg> {, <arg>} )` of a series function, `<arg> ::= SERIES TABLE <table> | <expr>` (`SERIES_GENERATE(SERIES TABLE t,
   * 0, 10)`, `SERIES_ROUND(v, SERIES TABLE t)`). Two adjacent arguments are `HANA-SYN-023`; anything else is skipped silently.
   */
  const seriesCallArgs = (): void => {
    const open = i;
    try {
      i++;
      for (;;) {
        if (isWord(i, 'SERIES') && isWord(i + 1, 'TABLE')) {
          i += 2;
          targetName();
        } else expr(0);
        if (eat(',')) continue;
        if (eat(')')) return;
        const t = tok(i);
        if (t && (t.type === 'qident' || t.type === 'number' || t.type === 'string' || t.type === 'var' || (isWord(i, 'SERIES') && isWord(i + 1, 'TABLE')) || (t.type === 'word' && isNameTok(i) && !KEYWORDS.has(up(i))))) {
          throw new Stop({ ruleId: 'HANA-SYN-023', tokIdx: i, message: `Expected ',' before argument '${t.text}'.`, insertCommaAfter: i - 1 });
        }
        throw BAIL;
      }
    } catch (e) {
      if (e instanceof Stop) throw e;
      if (!(e instanceof Bail)) throw e;
      i = open;
      skipGroup();
    }
  };

  /** `'A', 'B' or 'C'`. */
  const orList = (items: readonly string[]): string =>
    items.length === 1 ? items[0] : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
  /** A reserved clause word (`IN`, `WITH`, `FROM`, `GROUP`) at `k`: it can never be a value. */
  const reservedRegexprClauseAt = (k: number): boolean => REGEXPR_CLAUSE_WORDS.has(up(k)) && RESERVED.has(up(k));

  /**
   * The clause list of a regular expression string function (catalog role `regexpr-clause-call`), `i` after its `(`:
   * `[<prefix>] <pattern> { <clause word> <value> } )`, with the prefix words (`START | AFTER`), clauses and keyword
   * values (`OCCURRENCE ALL`) of the function (`REGEXPR_CALL_SYNTAX`, from its catalog signature). The clauses follow
   * the order of the signature, each at most once, and each value is an expression up to the next clause word.
   * A typo of a clause word that may follow is `HANA-SYN-021`; a `,` before `)` a trailing comma (`HANA-SYN-024`);
   * a clause word out of order, repeated or of another function, a prefix word of another function, a keyword value
   * the clause does not take, and any other operand or `,` after a complete part `HANA-SYN-042`; a call without its
   * pattern, a required clause (`IN`) or a clause value `HANA-SYN-025`. Any other keyword ends validation silently.
   */
  const regexprClauses = (open: number): void => {
    const name = up(open - 1);
    const syntax = REGEXPR_CALL_SYNTAX[name];
    if (!syntax) throw BAIL;
    const { prefix, clauses } = syntax;
    const where = `in ${name} call`;
    try {
      // `LOCATE_REGEXPR(AFTER 'a' IN s)`: the reserved `START` is always the prefix, the non-reserved `AFTER` only when
      // a pattern follows it (`(after IN s)` names a column)
      const w0 = up(i);
      if (REGEXPR_PREFIX_WORDS.has(w0) && (RESERVED.has(w0) || (tx(i + 1) !== ')' && !reservedRegexprClauseAt(i + 1)))) {
        if (!prefix.includes(w0)) throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i, message: `Unexpected '${tx(i)}' ${where}; expected the pattern.` });
        i++;
      }
      if (tx(i) === ')' || reservedRegexprClauseAt(i)) {
        throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i - 1, message: `Incomplete ${name} call: missing the pattern after '${tx(i - 1)}'.` });
      }
      expr(4);
      let next = 0; // the first clause that may still follow
      for (;;) {
        const t = tok(i);
        if (!t) throw BAIL;
        const required = clauses.findIndex((c, k) => k >= next && c.required);
        const allowed = clauses.slice(next, required < 0 ? undefined : required + 1).map((c) => c.word);
        const expected = orList([...allowed.map((w) => `'${w}'`), ...(required < 0 ? ["')'"] : [])]);
        if (t.text === ')') {
          if (required >= 0) {
            throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: open - 1, endTokIdx: i, message: `Incomplete ${name} call: missing '${clauses[required].word}' before ')'.` });
          }
          i++;
          break;
        }
        const w = up(i);
        if (t.type === 'word' && REGEXPR_CLAUSE_WORDS.has(w)) {
          const k = allowed.indexOf(w);
          if (k < 0) throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i, message: `Unexpected '${t.text}' ${where}; expected ${expected}.` });
          const clause = clauses[next + k];
          next += k + 1;
          i++;
          // `FROM)`, `FROM GROUP 2`; `FROM OCCURRENCE 2` is not checked: the non-reserved `FLAG` / `OCCURRENCE` may name a column
          if (tx(i) === ')' || reservedRegexprClauseAt(i)) {
            throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i - 1, message: `Incomplete ${name} call: missing value after '${t.text}'.` });
          }
          if (REGEXPR_VALUE_WORDS.has(up(i))) {
            if (!clause.values.includes(up(i))) {
              throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i, message: `Unexpected '${tx(i)}' after '${t.text}' ${where}; expected a value.` });
            }
            i++;
          } else expr(4);
          continue;
        }
        if (t.type === 'word' && !KEYWORDS.has(w) && !RESERVED.has(w)) {
          const fix = suggestSlotKeyword(t.text, allowed);
          if (fix) throw new Stop({ ruleId: 'HANA-SYN-021', tokIdx: i, message: `Unknown keyword '${t.text}' ${where}. Did you mean '${fix}'?`, replaceWith: fix });
        }
        if (t.text === ',' && tx(i + 1) === ')' && required < 0) trailingComma(i);
        if (t.text === ',' || valueStartAt(i, true)) {
          throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i, message: `Unexpected '${t.text}' ${where}; expected ${expected}.` });
        }
        throw BAIL;
      }
    } catch (e) {
      if (e instanceof Stop) regexprChecked.add(open);
      throw e;
    }
    regexprChecked.add(open);
  };

  /** `GROUP BY <column> {, <column>} AS <alias>` after the mapper of `MAP_REDUCE`, at its `GROUP`. */
  const mapperGroup = (): void => {
    i += 2;
    do expr(0);
    while (eat(','));
    if (!eat('AS') || !isNameTok(i)) throw BAIL;
    i++;
  };

  /**
   * Parses a comma-separated function argument list. Two adjacent arguments are `HANA-SYN-023` and a `,` before `)` is a
   * trailing comma (`HANA-SYN-024`), except in special-syntax calls (`CAST(x AS INT)`, `TRIM(BOTH ' ' FROM s)`, catalog
   * role `special-call`). Anything not modelled skips the group silently.
   */
  const callArgs = (): void => {
    const open = i;
    if (hasSeriesTableArg(open)) {
      seriesCallArgs();
      return;
    }
    const name = T[open - 1]?.type === 'word' ? T[open - 1].text.toUpperCase() : '';
    // Special-syntax and clause-syntax calls (`CAST(x AS INT)`, `SCORE('x' IN c EXACT)`) are not plain argument lists.
    const strict = !SPECIAL_CALL_NAMES.has(name) && !CLAUSE_SYNTAX_CALLS.has(name);
    const outerCmp = cmpSeen;
    const outerCall = callName;
    callName = name;
    try {
      i++;
      if (REGEXPR_CLAUSE_CALLS.has(name)) {
        regexprClauses(open);
        return;
      }
      if (eat(')')) return;
      for (;;) {
        if (tx(i) === '*' && (tx(i + 1) === ')' || tx(i + 1) === ',')) i++;
        else {
          if ((eat('DISTINCT') || eat('ALL')) && strict) repeatedModifier(['DISTINCT', 'ALL']);
          expr(0);
          if (tx(i) === '=>') {
            i++;
            expr(0);
          }
        }
        // `:lt.DELETE(<start>..<end>)`: one range
        if (tx(i) === '..' && name === 'DELETE' && tx(open - 2) === '.') {
          i++;
          expr(0);
        }
        // `AUTO_CORR(<value>, <lag> SERIES ( ... ))`: the order of the series, in place of `ORDER BY`
        if (isWord(i, 'SERIES') && tx(i + 1) === '(') {
          i++;
          skipGroup();
        }
        if (name === 'MAP_REDUCE' && isWord(i, 'GROUP') && isWord(i + 1, 'BY')) mapperGroup();
        if (eat(',')) {
          if (strict && tx(i) === ')') trailingComma(i - 1);
          continue;
        }
        if (eat(')')) return;
        // `JSON_VALUE(<ctx>, <path> RETURNING ... ERROR ON ERROR)`: trailing clauses, not arguments
        if (strict && !(JSON_CLAUSE_CALL_NAMES.has(name) && JSON_CALL_CLAUSE_STARTERS.has(up(i)))) operandAfterExpr('args');
        throw BAIL;
      }
    } catch (e) {
      if (e instanceof Stop) throw e;
      if (!(e instanceof Bail)) throw e;
      i = open;
      skipGroup();
    } finally {
      cmpSeen = outerCmp;
      callName = outerCall;
    }
  };

  /**
   * `( <expr> {, <expr>} )` at `i`: a parenthesized expression, a row value, or the value list of `IN` / `VALUES`. In a
   * value list two adjacent values miss a `,` (`HANA-SYN-023`); elsewhere they miss an operator (`HANA-SYN-024`).
   */
  const parenExprList = (): void => {
    const before = T[i - 1];
    const valueList = before?.type === 'word' && (before.text.toUpperCase() === 'IN' || before.text.toUpperCase() === 'VALUES');
    // The column list after `IN` inside `SCORE(...)` / `GROUP_SCORE(...)` takes search options (`IN (a FUZZY MINIMAL SCORE 0.7)`).
    const lenient = valueList && CLAUSE_SYNTAX_CALLS.has(callName) && before.text.toUpperCase() === 'IN';
    // `SELECT () FROM t`, `IN ()`: nothing between the parentheses
    if (tx(i + 1) === ')' && !lenient) {
      throw new Stop({
        ruleId: 'HANA-SYN-025',
        tokIdx: i,
        endTokIdx: i + 1,
        message: valueList ? `Incomplete ${before.text.toUpperCase()} list: missing value after '('.` : "Incomplete expression: missing expression after '('.",
      });
    }
    const outerCmp = cmpSeen;
    i++;
    for (;;) {
      cmpSeen = false;
      expr(0);
      if (eat(',')) {
        if (tx(i) === ')') trailingComma(i - 1);
        continue;
      }
      if (eat(')')) break;
      if (!lenient) operandAfterExpr(valueList ? 'args' : 'expr');
      throw BAIL;
    }
    cmpSeen = outerCmp;
  };

  /** Postfix chain after a primary: `.name`, `.method(...)`, `[index]`, window / aggregate modifiers. */
  const postfix = (): void => {
    for (;;) {
      if (tx(i) === '.' && (tok(i + 1)?.type === 'word' || tok(i + 1)?.type === 'qident')) {
        i += 2;
        if (tx(i) === '(') callArgs();
      } else if (tx(i) === '.' && tx(i + 1) === '*') {
        i += 2;
        return;
      } else if (tx(i) === '[') {
        skipGroup();
      } else if (isWord(i, 'OVER') && tx(i + 1) === '(') {
        i++;
        windowSpec();
      } else if (isWord(i, 'WITHIN') && isWord(i + 1, 'GROUP') && tx(i + 2) === '(') {
        i += 2;
        skipGroup();
      } else if (isWord(i, 'FILTER') && tx(i + 1) === '(') {
        i++;
        skipGroup();
      } else {
        return;
      }
    }
  };

  /**
   * `"PRICE" (1.0 + :tax)`: an unqualified quoted column followed by a spaced `( ... )` without a top-level `,` is a
   * missing operator, not a call. `"pkg::fn" (x)`, `s."fn" (x)` and `CALL "proc" (x)` are calls.
   */
  const quotedColumnBeforeParen = (q: number): boolean => {
    const open = q + 1;
    const p = T[open];
    if (!p || (!p.wsBefore && p.nlBefore === 0) || T[q].text.includes('::')) return false;
    const before = T[q - 1];
    // `MAP_MERGE(:t, "f" (:t.a))`: the function of the call
    if (takesFunctionCall(callName) && before?.text === ',') return false;
    if (q - 1 >= stmtStart && before && (before.text === '.' || before.text === '::' || (before.type === 'word' && CALL_PREFIX_KEYWORDS_NO_OP.has(before.text.toUpperCase())))) {
      return false;
    }
    let depth = 0;
    for (let k = open; k < lim; k++) {
      if (tx(k) === '(') depth++;
      else if (tx(k) === ')' && --depth === 0) return true;
      else if (depth === 1 && tx(k) === ',') return false;
    }
    return false;
  };

  /** `(FROM t)`: a subquery without its `SELECT` and select list (`HANA-SYN-025`). */
  const subqueryWithoutSelect = (open: number): void => {
    if (isWord(open + 1, 'FROM')) {
      throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: open, message: "Incomplete subquery: missing 'SELECT' and its select list after '('." });
    }
  };

  /**
   * `CAST ( <expr> AS <type> )` at `i` (the name). The expression is checked; the type is skipped. A built-in type right
   * after the expression misses its `AS` (`CAST(a INT)`, `HANA-SYN-025`, `Insert 'AS'`). Anything else not modelled
   * skips the group silently.
   */
  const castCall = (): void => {
    const open = ++i;
    const outerCmp = cmpSeen;
    const outerCall = callName;
    callName = 'CAST';
    try {
      i++;
      cmpSeen = false;
      expr(0);
      if (eat('AS')) {
        typeTypo(i);
        unknownTypes(i);
        const from = i;
        let depth = 1;
        for (; i < lim; i++) {
          if (tx(i) === '(') depth++;
          else if (tx(i) === ')' && --depth === 0) break;
        }
        if (i >= lim) throw BAIL;
        skippedFrom(from);
        i++;
        return;
      }
      if (tok(i)?.type === 'word' && TYPES.has(up(i))) {
        throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i - 1, message: `Incomplete CAST call: missing 'AS' after '${tx(i - 1)}'.`, insert: { afterTok: i - 1, text: ' AS' } });
      }
      throw BAIL;
    } catch (e) {
      if (e instanceof Stop) throw e;
      if (!(e instanceof Bail)) throw e;
      i = open;
      skipGroup();
    } finally {
      cmpSeen = outerCmp;
      callName = outerCall;
    }
  };

  /**
   * At `i` a query starts with a parenthesized one: `(SELECT ...) UNION (SELECT ...)`, `((SELECT ...)) ORDER BY 1`. One
   * without a set operator, `ORDER BY` or `LIMIT` after it is an operand (`(SELECT ...) + 1`).
   */
  const startsParenthesizedQuery = (k: number): boolean => {
    let inner = k;
    while (tx(inner) === '(') inner++;
    if (inner === k || !(isWord(inner, 'SELECT') || isWord(inner, 'WITH'))) return false;
    let depth = 0;
    for (; k < lim; k++) {
      if (tx(k) === '(') depth++;
      else if (tx(k) === ')' && --depth === 0) break;
    }
    return SET_OPERATORS.has(up(k + 1)) || (isWord(k + 1, 'ORDER') && isWord(k + 2, 'BY')) || isWord(k + 1, 'LIMIT');
  };

  const primary = (): void => {
    operandSlot();
    const t = tok(i);
    if (!t) throw BAIL;
    switch (t.type) {
      case 'number':
      case 'string':
      case 'param':
      case 'sysvar':
        i++;
        return;
      case 'var':
        i++;
        postfix();
        return;
      case 'qident':
        if (tx(i + 1) === '(' && quotedColumnBeforeParen(i)) {
          throw new Stop({ ruleId: 'HANA-SYN-024', tokIdx: i + 1, message: `Missing operator between ${t.text} and '('.` });
        }
        i++;
        if (tx(i) === '(') callArgs();
        postfix();
        return;
      case 'op':
        if (t.text === '-' || t.text === '+') {
          if (t.text === '+' && tx(i - 1) === '(' && tx(i + 1) === ')') throw BAIL; // `(+)` outer join marker
          i++;
          expr(8);
          return;
        }
        throw BAIL;
      case 'punct':
        if (t.text === '(') {
          subqueryWithoutSelect(i);
          if (isWord(i + 1, 'SELECT') || isWord(i + 1, 'WITH') || startsParenthesizedQuery(i + 1)) {
            const outerCmp = cmpSeen;
            i++;
            query(true);
            expect(')');
            cmpSeen = outerCmp;
          } else {
            parenExprList();
          }
          postfix();
          return;
        }
        throw BAIL;
      case 'word':
        break;
      default:
        throw BAIL;
    }
    const w = up(i);
    if (w === 'CASE') {
      const outerCmp = cmpSeen;
      const caseIdx = i++;
      if (!isWord(i, 'WHEN')) {
        expr(0);
        // `CASE a > 1 THEN ...`: the operand of a simple CASE is followed by its first `WHEN`
        if (isWord(i, 'THEN')) missingCaseWord('WHEN', caseIdx);
        // `CASE grade 'A' THEN ...`: what follows the operand starts a branch without its `WHEN`
        if (!isWord(i, 'WHEN') && thenBeforeBranchEnd(i)) missingCaseWord('WHEN', i - 1);
        if (!isWord(i, 'WHEN')) operandAfterExpr('expr');
      }
      if (!isWord(i, 'WHEN')) throw BAIL;
      while (eat('WHEN')) {
        expr(0);
        if (!isWord(i, 'THEN')) {
          // `WHEN a > 1 'x'`: no `THEN` before the branch ends, so the token after the condition is the result
          if (!thenBeforeBranchEnd(i)) missingCaseWord('THEN', i - 1);
          operandAfterExpr('expr');
        }
        expect('THEN');
        expr(0);
        if (!isWord(i, 'WHEN') && !isWord(i, 'ELSE') && !isWord(i, 'END')) {
          // `THEN 'x' b = 2 THEN 'y'`: the next branch lacks its `WHEN`
          if (thenBeforeBranchEnd(i)) missingCaseWord('WHEN', i - 1);
          operandAfterExpr('expr');
        }
      }
      if (eat('ELSE')) {
        expr(0);
        if (!isWord(i, 'END')) operandAfterExpr('expr');
      }
      expect('END');
      cmpSeen = outerCmp;
      return;
    }
    // `NOT` and `EXISTS` are not reserved on SAP HANA Platform: only in a predicate slot (`WHERE NOT;`, `AND EXISTS;`) are
    // they surely the operators, elsewhere they may name a column (`SELECT exists FROM t`). SAP HANA Cloud reserves `NOT`.
    // The condition of an `IF`, `ELSEIF` or `WHILE` is parsed on its own: the keyword is the token before its start.
    const predicateSlot = T[i - 1]?.type === 'word' && PREDICATE_SLOT_PREV.has(T[i - 1].text.toUpperCase());
    if (w === 'NOT') {
      i++;
      if (predicateSlot || cloudOnly) needOperand(i - 1, 'condition', 'operand');
      expr(3);
      return;
    }
    if (w === 'EXISTS' && tx(i + 1) === '(') {
      i++;
      primary();
      return;
    }
    if (w === 'EXISTS' && predicateSlot) {
      i++;
      needOperand(i - 1, 'EXISTS predicate', 'subquery');
      i--;
    }
    if (w === 'CAST' && tx(i + 1) === '(') {
      castCall();
      postfix();
      return;
    }
    if (w === 'NEW' && tok(i + 1)?.type === 'word' && tx(i + 2) === '(') {
      i++;
      primary();
      return;
    }
    if (TYPED_LITERAL_WORDS.has(w) && tok(i + 1)?.type === 'string') {
      i += 2;
      return;
    }
    if (w === 'INTERVAL' && tok(i + 1)?.type === 'string') {
      i += 2;
      while (INTERVAL_UNITS.has(up(i))) i++;
      return;
    }
    if (tx(i + 1) === '(') {
      // Function call (reserved words such as LEFT / RIGHT / CHAR / CUBE / ROLLUP are functions here).
      if (NON_ALIAS.has(w) && w !== 'LEFT' && w !== 'RIGHT' && w !== 'REPLACE') throw BAIL;
      i++;
      callArgs();
      // `ROW_NUMBER() OVER FROM t`: after a window function `OVER` is never an alias, nor after any call on SAP HANA
      // Cloud, which reserves it
      if ((WINDOW_FUNCTIONS.has(w) || cloudOnly) && isWord(i, 'OVER') && tx(i + 1) !== '(') {
        i++;
        needOperand(i - 1, 'window function', 'window specification');
        i--;
      }
      postfix();
      return;
    }
    if (RESERVED.has(w) && !RESERVED_OPERANDS.has(w)) throw BAIL;
    if (NON_ALIAS.has(w)) throw BAIL;
    i++;
    // Glued suffix of the name: cursor attribute `c::ISCLOSED`, library member variable `lib:member`.
    const suffix = tok(i);
    if (suffix && !suffix.wsBefore && (suffix.type === 'var' || (suffix.type === 'sysvar' && CURSOR_ATTRIBUTES.has(suffix.text.slice(2).toUpperCase())))) {
      const member = suffix.text.slice(1).toUpperCase();
      if (suffix.type === 'var' && CURSOR_ATTRIBUTES.has(member) && declaredCursors().has(w)) {
        throw new Stop({
          ruleId: 'HANA-SYN-024',
          tokIdx: i,
          message: `Cursor attribute '${member}' of cursor '${t.text}' is written with '::' ('${t.text}::${suffix.text.slice(1)}').`,
          fixes: [{ title: "Replace ':' with '::'", from: [i, 'start'], to: [i, 'start', 1], text: '::', preferred: true }],
        });
      }
      i++;
    }
    postfix();
  };

  /**
   * `a IN 1, 2` (`i` after `IN`): a value where the `(` of the list belongs (`HANA-SYN-024`). Not inside the arguments of
   * a call, where `IN` may take a plain operand (`SUBSTR_REGEXPR('x' IN s)`, `SCORE('x' IN c)`), and not before a data
   * type, where `IN <name> <type>` is the next parameter after a missing `,` (`DEFAULT '' IN p INT`). When the list ends
   * at a clause word, `;` or the statement end, a QuickFix encloses it in parentheses.
   */
  const inListWithoutParens = (): void => {
    if (!valueStartAt(i, false) || callName !== '' || TYPES.has(up(i + 1))) return;
    let k = i;
    let depth = 0;
    for (; k < lim; k++) {
      const x = tx(k);
      if (x === '(' || x === '[') depth++;
      else if (x === ')' || x === ']') {
        if (depth === 0) break;
        depth--;
      } else if (depth === 0 && (x === ';' || (k > i && T[k].type === 'word' && OPERAND_END.has(up(k)) && tx(k + 1) !== '('))) break;
    }
    const endWord = k < lim && T[k].type === 'word' ? up(k) : '';
    const fixable = depth === 0 && k > i && (k >= lim || tx(k) === ';' || (endWord !== '' && !OPERAND_END_WORDS.has(endWord)));
    throw new Stop({
      ruleId: 'HANA-SYN-024',
      tokIdx: i,
      message: `Expected '(' before '${tx(i)}': the values after 'IN' are enclosed in parentheses.`,
      ...(fixable
        ? { fixes: [{ title: 'Enclose the IN list in parentheses', from: [i, 'start'], to: [i, 'start'], text: '(', preferred: true, more: [{ from: [k - 1, 'end'], to: [k - 1, 'end'], text: ')' }] }] }
        : {}),
    });
  };

  /** Pratt loop: OR 1, AND 2, NOT 3, predicates / comparison 4, `||` 5, `+ -` 6, `* / %` 7, unary 8. */
  const expr = (minPrec: number): void => {
    primary();
    for (;;) {
      const t = tok(i);
      if (!t) return;
      const w = up(i);
      if (t.type === 'op') {
        let prec = 0;
        if (COMPARISON_OPS.has(t.text)) prec = 4;
        else if (t.text === '||') prec = 5;
        else if (t.text === '+' || t.text === '-') prec = 6;
        else if (t.text === '*' || t.text === '/' || t.text === '%') prec = 7;
        if (prec === 0 || prec <= minPrec) return;
        i++;
        if (prec === 4) cmpSeen = true;
        if (prec === 4 && (isWord(i, 'ANY') || isWord(i, 'ALL') || isWord(i, 'SOME')) && tx(i + 1) === '(') {
          i++;
          primary();
          continue;
        }
        expr(prec);
        continue;
      }
      if (w === 'OR' || w === 'AND') {
        const prec = w === 'OR' ? 1 : 2;
        if (prec <= minPrec) return;
        i++;
        cmpSeen = false;
        expr(prec);
        continue;
      }
      if (w === 'COLLATE' && tok(i + 1)?.type === 'word') {
        i += 2;
        continue;
      }
      if (4 <= minPrec) return;
      if (w === 'IS') {
        cmpSeen = true;
        i++;
        eat('NOT');
        if (eat('NULL') || eat('TRUE') || eat('FALSE') || eat('UNKNOWN')) continue;
        if (eat('DISTINCT')) {
          commit(['FROM'], "'IS DISTINCT FROM' predicate");
          expr(4);
          continue;
        }
        throw BAIL;
      }
      let negated = false;
      if (w === 'NOT' && ['BETWEEN', 'IN', 'LIKE', 'LIKE_REGEXPR', 'MEMBER'].includes(up(i + 1))) {
        i++;
        negated = true;
      }
      const pw = up(i);
      if (pw === 'BETWEEN' || pw === 'IN' || pw === 'LIKE' || pw === 'LIKE_REGEXPR' || pw === 'MEMBER') cmpSeen = true;
      if (pw === 'BETWEEN') {
        i++;
        expr(5);
        expect('AND');
        expr(5);
        continue;
      }
      if (pw === 'IN') {
        i++;
        if (tx(i) !== '(' && tok(i)?.type !== 'var') {
          inListWithoutParens();
          throw BAIL;
        }
        primary();
        continue;
      }
      if (pw === 'LIKE' || pw === 'LIKE_REGEXPR') {
        i++;
        expr(5);
        if (eat('ESCAPE') || eat('FLAG')) expr(5);
        continue;
      }
      if (pw === 'MEMBER') {
        i++;
        expect('OF');
        expr(5);
        continue;
      }
      if (negated) throw BAIL;
      return;
    }
  };

  // ---- hierarchy functions (sql-sqlscript.md §4.5) ----------------------------------------------------------
  /** The token at `k` ends a hierarchy clause: a clause keyword, `)`, or the end of the statement. */
  const hierBoundaryAt = (k: number): boolean =>
    !tok(k) || tx(k) === ')' || (tok(k)?.type === 'word' && HIERARCHY_CLAUSE_STARTERS.has(up(k)));

  const typo = (k: number, fix: string, where: string): void => {
    soft.push({ ruleId: 'HANA-SYN-021', tokIdx: k, message: `Unknown keyword '${tx(k)}' ${where}. Did you mean '${fix}'?`, replaceWith: fix });
  };

  /**
   * Reports that `expected` is missing after the clause keyword at `kwIdx`: at the offending token, or at the
   * keyword when the clause just ends. Returns `false`, so the caller skips to the next clause keyword.
   */
  const hierExpected = (kwIdx: number, expected: string, where: string): boolean => {
    const kw = tx(kwIdx).toUpperCase();
    soft.push(
      hierBoundaryAt(i)
        ? { ruleId: 'HANA-SYN-042', tokIdx: kwIdx, message: `Missing ${expected} after '${kw}' ${where}.` }
        : { ruleId: 'HANA-SYN-042', tokIdx: i, message: `Unexpected '${tx(i)}' after '${kw}' ${where}; expected ${expected}.` }
    );
    return false;
  };

  /** Option word from `options`, exact or a repaired typo. A `required` slot holds nothing but `options`. */
  const hierOption = (options: readonly string[], required: boolean, where: string): string | null => {
    const t = tok(i);
    if (!t || t.type !== 'word') return null;
    const w = up(i);
    if (options.includes(w)) {
      i++;
      return w;
    }
    if (HIERARCHY_CLAUSE_STARTERS.has(w)) return null;
    // An optional slot may also be followed by the next clause, so the closest of both wins (`CACHE FORCEE`).
    const fix = suggestOptionKeyword(t.text, required ? options : [...options, ...HIERARCHY_CLAUSE_STARTERS]);
    if (!fix || !options.includes(fix)) return null;
    typo(i, fix, where);
    i++;
    return fix;
  };

  /**
   * `word`, or an operand in the same slot (`START WHERE <cond>` vs. `START <table>`, `DISTANCE FROM 1` vs.
   * `DISTANCE <expr>`). A typo of `word` counts only when the operand reading fails: `START WHEER x = 1` is a
   * typo, `START wheer` is a table.
   */
  const hierKeywordOrOperand = (word: string, operand: () => void, operandEnds: (k: number) => boolean, where: string): boolean => {
    if (isWord(i, word)) {
      i++;
      return true;
    }
    const t = tok(i);
    if (!t || t.type !== 'word' || HIERARCHY_CLAUSE_STARTERS.has(up(i))) return false;
    const fix = suggestSlotKeyword(t.text, [word]);
    if (!fix) return false;
    const save = i;
    const saveSoft = soft.length;
    let operandOk = false;
    try {
      operand();
      operandOk = operandEnds(i);
    } catch (e) {
      if (!(e instanceof Bail) && !(e instanceof Stop)) throw e;
    }
    i = save;
    soft.length = saveSoft;
    if (operandOk) return false;
    typo(i, fix, where);
    i++;
    return true;
  };

  /**
   * `[AS] alias` after a `SOURCE` / `START` / `JOIN` table. An implicit alias must be followed by a clause boundary
   * (or by `ON` after a `JOIN` table).
   */
  const hierAlias = (join: boolean): void => {
    if (eat('AS')) {
      if (!isNameTok(i)) throw BAIL;
      i++;
      return;
    }
    const t = tok(i);
    if (!t || !isNameTok(i) || !(hierBoundaryAt(i + 1) || (join && isWord(i + 1, 'ON')))) return;
    if (t.type === 'word' && (HIERARCHY_CLAUSE_STARTERS.has(up(i)) || suggestSlotKeyword(t.text, [...HIERARCHY_CLAUSE_STARTERS]))) return;
    i++;
  };

  /** `( <query> )` inside a hierarchy call. An error is recorded and the parentheses are skipped. */
  const hierSubquery = (): void => {
    const open = i;
    if (isWord(i + 1, 'SELECT') || isWord(i + 1, 'WITH') || tx(i + 1) === '(') {
      try {
        i++;
        query(true);
        expect(')');
        return;
      } catch (e) {
        if (e instanceof Stop) soft.push(e.issue);
        else if (!(e instanceof Bail)) throw e;
      }
      i = open;
    }
    skipGroup();
  };

  /** `<table_ref> | ( <query> ) | :var | <hierarchy_call>`, with an optional alias. */
  const hierTableExpr = (join = false): void => {
    const t = tok(i);
    if (!t) throw BAIL;
    if (t.text === '(') hierSubquery();
    else if (t.type === 'var') i++;
    else if (t.type === 'word' && HIERARCHY_CLAUSE_FUNCTIONS.has(up(i)) && tx(i + 1) === '(') hierarchyCall();
    else if (isNameTok(i)) {
      i++;
      while (tx(i) === '.' && (tok(i + 1)?.type === 'word' || tok(i + 1)?.type === 'qident')) i += 2;
      if (tx(i) === '(') callArgs();
    } else throw BAIL;
    hierAlias(join);
  };

  /** `( <name> {, <name>} )` of `LEVELS`. */
  const hierNameList = (kwIdx: number, where: string): boolean => {
    if (tx(i) !== '(') return hierExpected(kwIdx, "'('", where);
    const open = i;
    i++;
    for (;;) {
      if (isNameTok(i)) {
        i++;
        if (eat(',')) continue;
        if (eat(')')) return true;
      }
      soft.push(
        i > open + 1 && isNameTok(i) && isNameTok(i - 1)
          ? { ruleId: 'HANA-SYN-023', tokIdx: i, message: `Expected ',' before '${tx(i)}'.`, insertCommaAfter: i - 1 }
          : { ruleId: 'HANA-SYN-042', tokIdx: i, message: `Unexpected '${tx(i)}' in LEVELS list ${where}; expected a column name, ',' or ')'.` }
      );
      i = open;
      skipGroup();
      return true;
    }
  };

  /** `( <aggregate>(...) [AS <alias>] {, ...} )` of `MEASURES`. */
  const hierMeasures = (kwIdx: number, where: string): boolean => {
    if (tx(i) !== '(') return hierExpected(kwIdx, "'('", where);
    const open = i;
    try {
      i++;
      for (;;) {
        expr(0);
        if (eat('AS')) {
          if (!isNameTok(i)) throw BAIL;
          i++;
        }
        if (eat(',')) continue;
        expect(')');
        return true;
      }
    } catch (e) {
      if (e instanceof Stop) soft.push(e.issue);
      else if (!(e instanceof Bail)) throw e;
    }
    i = open;
    skipGroup();
    return true;
  };

  /**
   * One clause after its keyword `w` (at `kwIdx`). Returns `false` after reporting a problem, so the caller skips
   * to the next clause keyword.
   */
  const hierClause = (w: string, kwIdx: number, where: string): boolean => {
    switch (w) {
      case 'SOURCE':
        hierTableExpr();
        return true;
      case 'START':
        if (hierKeywordOrOperand('WHERE', hierTableExpr, hierBoundaryAt, where)) expr(0);
        else hierTableExpr();
        return true;
      case 'WHERE':
        expr(0);
        return true;
      case 'JOIN':
        hierTableExpr(true);
        if (!hierOption(['ON'], true, where)) return hierExpected(kwIdx, "'ON'", where);
        expr(0);
        return true;
      case 'SIBLING':
        if (!hierOption(['ORDER'], true, where)) return hierExpected(kwIdx, "'ORDER BY'", where);
        if (!hierOption(['BY'], true, where)) return hierExpected(i - 1, "'BY'", where);
        for (;;) {
          expr(0);
          eat('ASC') || eat('DESC');
          if (eat('NULLS')) commit(['FIRST', 'LAST'], 'ORDER BY item');
          if (!eat(',')) return true;
        }
      case 'LEVELS':
        return hierNameList(kwIdx, where);
      case 'MEASURES':
        return hierMeasures(kwIdx, where);
      case 'VALID':
        if (eat('FROM')) {
          expr(5);
          eat('EXCLUDED');
          if (!hierOption(['UNTIL'], true, where)) return hierExpected(kwIdx, "'UNTIL'", where);
          expr(5);
          eat('EXCLUDED');
          return true;
        }
        if (eat('AT')) {
          expr(5);
          if (eat('FROM')) expect('EXCLUDED');
          if (eat('UNTIL')) expect('EXCLUDED');
          return true;
        }
        return hierExpected(kwIdx, "'FROM' or 'AT'", where);
      case 'DEPTH': {
        // `DEPTH <integer>`: a bare word (`DEPTH FIRST`) is never an integer.
        const t = tok(i);
        if (hierBoundaryAt(i) || (t?.type === 'word' && tx(i + 1) !== '(')) return hierExpected(kwIdx, 'an integer', where);
        expr(5);
        return true;
      }
      case 'MULTIPARENT':
        hierOption(['ERROR', 'LEAVES'], false, where);
        return true;
      case 'ORPHAN':
        return hierOption(['IGNORE', 'ERROR', 'ADOPT', 'ROOT'], true, where) ? true : hierExpected(kwIdx, "'IGNORE', 'ERROR', 'ADOPT' or 'ROOT'", where);
      case 'CYCLE':
        return hierOption(['BREAKUP', 'ERROR'], true, where) ? true : hierExpected(kwIdx, "'BREAKUP' or 'ERROR'", where);
      case 'CACHE':
        if (tok(i)?.type === 'string') i++;
        else hierOption(['FORCE'], false, where);
        return true;
      case 'NO':
        return hierOption(['CACHE'], true, where) ? true : hierExpected(kwIdx, "'CACHE'", where);
      case 'LOAD':
        if (tok(i)?.type === 'string') {
          i++;
          return true;
        }
        return hierOption(['BULK', 'INCREMENTAL'], true, where) ? true : hierExpected(kwIdx, "'BULK', 'INCREMENTAL' or a string", where);
      case 'RETAIN':
        if (!hierOption(['NULLS'], true, where)) return hierExpected(kwIdx, "'NULLS'", where);
        if (tok(i)?.type !== 'string') return hierExpected(i - 1, "a string ('none', 'not trailing' or 'all')", where);
        i++;
        return true;
      case 'DISTANCE': {
        let bound = false;
        if (hierKeywordOrOperand('FROM', () => expr(5), (k) => hierBoundaryAt(k) || isWord(k, 'TO'), where)) {
          expr(5);
          bound = true;
        }
        if (bound ? hierOption(['TO'], false, where) : hierKeywordOrOperand('TO', () => expr(5), hierBoundaryAt, where)) {
          expr(5);
          bound = true;
        }
        if (bound) return true;
        if (hierBoundaryAt(i)) return hierExpected(kwIdx, "'FROM', 'TO' or a distance", where);
        expr(5);
        return true;
      }
      case 'WITH': {
        const opt = hierOption(['SUBTOTAL', 'BALANCE', 'NOT', 'TOTAL'], true, where);
        if (!opt) return hierExpected(kwIdx, "'SUBTOTAL', 'BALANCE', 'NOT MATCHED' or 'TOTAL'", where);
        if (opt === 'NOT' && !hierOption(['MATCHED'], true, where)) return hierExpected(i - 1, "'MATCHED'", where);
        if (!hierBoundaryAt(i)) expr(0);
        return true;
      }
      default:
        throw BAIL;
    }
  };

  /**
   * `HIERARCHY*( <clause> { <clause> } )` (§4.5). Clauses are accepted in any order. After each clause the next
   * token must be a clause keyword or `)`. A typo is repaired; anything else is reported once and skipped up to the
   * next clause keyword.
   */
  const hierarchyCall = (): void => {
    const where = `in ${up(i)} call`;
    i += 2; // name (
    let recovering = false;
    let afterCond = false;
    for (;;) {
      if (atEnd()) throw BAIL;
      if (tx(i) === ')') {
        i++;
        return;
      }
      const kwIdx = i;
      const t = tok(i)!;
      let w: string | null = null;
      if (t.type === 'word') {
        const u = up(i);
        if (HIERARCHY_CLAUSE_STARTERS.has(u)) w = u;
        else {
          // After a condition, `ANDD` is more likely a typo of `AND` than of a clause keyword.
          const fix = suggestSlotKeyword(t.text, afterCond ? [...HIERARCHY_CLAUSE_STARTERS, 'AND', 'OR'] : [...HIERARCHY_CLAUSE_STARTERS]);
          if (fix) {
            typo(i, fix, where);
            w = fix;
          }
        }
      }
      if (!w) {
        if (!recovering) {
          if (t.type === 'word' && (KEYWORDS.has(up(i)) || RESERVED.has(up(i)))) throw BAIL; // a clause that is not modelled
          // `START WHERE a + DEPTH 2`: `DEPTH` was read as a column, but the operator is what is missing its operand.
          const kw = i - 1;
          if (tok(kw)?.type === 'word' && HIERARCHY_CLAUSE_STARTERS.has(up(kw)) && tok(kw - 1)?.type === 'op') {
            soft.push({ ruleId: 'HANA-SYN-042', tokIdx: kw - 1, message: `Missing operand after '${tx(kw - 1)}' before '${up(kw)}' ${where}.` });
            i = kw;
            continue;
          }
          if (t.text === ',' && tx(i + 1) === ')') {
            // `DEPTH 2, )`: the clauses are not comma-separated, and nothing follows this one
            soft.push({
              ruleId: 'HANA-SYN-024',
              tokIdx: i,
              message: "Unexpected trailing ',' before ')'.",
              fixes: [removeFix("Remove trailing ','", [i, 'start'], [i, 'end'])],
            });
            i++;
            continue;
          }
          soft.push({
            ruleId: 'HANA-SYN-042',
            tokIdx: i,
            message: `Unexpected '${t.text}' ${where}; expected a hierarchy clause ('SOURCE', 'START', 'SIBLING', ...) or ')'.`,
          });
          recovering = true;
        }
        if (t.text === '(' || t.text === '[') skipGroup();
        else i++;
        continue;
      }
      i++;
      recovering = false;
      if (w === 'AND' || w === 'OR') {
        expr(0);
        continue;
      }
      recovering = !hierClause(w, kwIdx, where);
      afterCond = !recovering && (w === 'START' || w === 'WHERE' || w === 'JOIN');
    }
  };

  // ---- queries ---------------------------------------------------------------------------------------------
  /** Follow-set at the end of a (sub)query term. */
  const queryFollow = (inParens: boolean): string[] => [
    'UNION',
    'INTERSECT',
    'EXCEPT',
    'MINUS',
    'ORDER',
    'LIMIT',
    'OFFSET',
    'FOR',
    'WITH',
    'INTO',
    ...(inParens ? [] : [';', ...BLOCK_STOPS]),
  ];

  const selectListFollow = (inParens: boolean): string[] => [',', 'FROM', 'INTO', ...QUERY_CLAUSES.slice(2), ...queryFollow(inParens)];
  const fromFollow = (inParens: boolean): string[] => [',', ...JOIN_STARTERS, 'ON', 'USING', 'WHERE', 'GROUP', 'HAVING', 'WINDOW', ...queryFollow(inParens)];
  const condFollow = (extra: readonly string[], inParens: boolean): string[] => ['AND', 'OR', ...extra, ...queryFollow(inParens)];
  const groupByFollow = (inParens: boolean): string[] => [',', 'HAVING', 'WINDOW', ...queryFollow(inParens)];
  const orderByFollow = (inParens: boolean): string[] => [',', 'ASC', 'DESC', 'NULLS', 'LIMIT', 'OFFSET', 'FOR', 'WITH', 'INTO', ...(inParens ? [] : [';', ...BLOCK_STOPS])];

  /**
   * `SELECT\n  "ID"\n  "NAME"`: a bare column reference whose implicit alias starts a new line is valid SQL, but far
   * more likely a missing comma. Reported as a warning with both fixes; the alias reading is kept for parsing.
   * Wrapped long items (`WIDTH_BUCKET(...)\n "Wages"`) are not bare column references and stay silent.
   */
  const newLineAlias = (itemStart: number): void => {
    const a = tok(i);
    if (!a || a.nlBefore === 0 || (a.type !== 'qident' && !(a.type === 'word' && isNameTok(i) && !NON_ALIAS.has(up(i))))) return;
    for (let k = itemStart; k < i; k++) {
      const t = tok(k)!;
      const nameAt = (k - itemStart) % 2 === 0;
      if (nameAt ? !(t.type === 'qident' || (t.type === 'word' && isNameTok(k))) : t.text !== '.') return;
    }
    if ((i - itemStart) % 2 === 0) return; // ends with `.`
    let column = '';
    for (let k = itemStart; k < i; k++) column += tx(k);
    soft.push({
      ruleId: 'HANA-SYN-023',
      tokIdx: i,
      message: `'${a.text}' on its own line reads as an alias of '${column}'. Add ',' if it is the next column, or 'AS' if it is an alias.`,
      insertCommaAfter: i - 1,
      likelyAlias: true,
    });
  };

  const intoTargets = (): void => {
    for (;;) {
      const t = tok(i);
      if (!t || (t.type !== 'word' && t.type !== 'qident' && t.type !== 'var')) throw BAIL;
      i++;
      postfix();
      if (!eat(',')) break;
    }
    if (eat('DEFAULT')) {
      expr(0);
      while (eat(',')) expr(0);
    }
  };

  /**
   * `SQL FUNCTION [(<params>)] RETURNS <type> BEGIN ... END` at `i` (`sql-sqlscript.md` §4.1b): moves past its `END`.
   * Returns `false` when there is none, or when the walker has not read its block. The walker reads a block before the
   * statement around it.
   */
  const embeddedFunction = (): boolean => {
    if (!isWord(i, 'SQL') || !isWord(i + 1, 'FUNCTION') || !(tx(i + 2) === '(' || isWord(i + 2, 'RETURNS'))) return false;
    let k = i + 2;
    for (let depth = 0; k < lim && !(depth === 0 && isWord(k, 'BEGIN')); k++) {
      if (tx(k) === '(') depth++;
      else if (tx(k) === ')' && --depth < 0) return false;
    }
    const after = blockEnds.get(k);
    if (after === undefined || after > lim) return false;
    const header = i;
    i = k;
    skippedFrom(header);
    nested.push([k, after]);
    i = after;
    return true;
  };

  const tableRef = (inParens: boolean): void => {
    const t = tok(i);
    if (!t) throw BAIL;
    if (embeddedFunction()) {
      alias(fromFollow(inParens), "'END' of an SQL FUNCTION", true);
      return;
    }
    if (t.text === '(') {
      subqueryWithoutSelect(i);
      if (isWord(i + 1, 'SELECT') || isWord(i + 1, 'WITH') || tx(i + 1) === '(') {
        i++;
        query(true);
        expect(')');
      } else {
        throw BAIL; // parenthesized join tree
      }
    } else if (t.type === 'word' && HIERARCHY_CLAUSE_FUNCTIONS.has(up(i)) && tx(i + 1) === '(') {
      hierarchyCall();
    } else if (t.type === 'var') {
      i++;
    } else if (isNameTok(i) || (t.type === 'word' && tx(i + 1) === '(')) {
      i++;
      while (tx(i) === '.' && (tok(i + 1)?.type === 'word' || tok(i + 1)?.type === 'qident')) i += 2;
      if (tok(i)?.type === 'sysvar' && !tok(i)?.wsBefore) i++;
      // Parameters, filters and association navigation: `"V"(5)[ID < 6]:"ASSOC"('EN').col`, `t2:a[y1 > 1]`
      for (;;) {
        if (tx(i) === '(') callArgs();
        else if (tx(i) === '[') skipGroup();
        else if (tok(i)?.type === 'var' && !tok(i)?.wsBefore) i++;
        else if (tx(i) === ':' && !tok(i)?.wsBefore && (tok(i + 1)?.type === 'word' || tok(i + 1)?.type === 'qident')) i += 2;
        else if (tx(i) === '.' && (tok(i + 1)?.type === 'word' || tok(i + 1)?.type === 'qident')) i += 2;
        else break;
      }
      if (isWord(i, 'WITH') && isWord(i + 1, 'ORDINALITY')) i += 2;
    } else {
      throw BAIL;
    }
    alias(fromFollow(inParens), `table reference '${t.text}'`, true);
  };

  /** `HANA-SYN-025`, `Insert 'ON'`: the join whose table reference ends at `k` has no join condition. */
  const missingOn = (k: number, checkedTo = k): never => {
    throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: k, message: `Incomplete join: missing 'ON' after '${tx(k)}'.`, insert: { afterTok: k, text: ' ON' }, checkedTo });
  };

  /**
   * `{ MANY | ONE | EXACT ONE } TO { MANY | ONE | EXACT ONE }` and the `JOIN` or `CASE JOIN` after it. A join type or the
   * `TO` commits to the whole cardinality, and so does a `JOIN` after the first side: a word that is the alias of the
   * table before it was read with that table. Returns the join it consumed, or `null` when no cardinality starts here.
   */
  const joinCardinality = (afterJoinType: boolean): 'join' | 'case-join' | null => {
    const first = cardinalitySideEnd(i);
    if (first === i) return null;
    // `ON a.x = b.x one = 1`: a column after a complete condition
    if (!afterJoinType && !cardinalityAt(i) && !isWord(first, 'JOIN')) throw BAIL;
    const need = (...words: string[]): void => commit(words, 'join');
    if (eat('EXACT')) need('ONE');
    else i++;
    need('TO');
    if (eat('EXACT')) need('ONE');
    else need('MANY', 'ONE', 'EXACT ONE');
    const kind = eat('CASE') ? 'case-join' : 'join';
    need('JOIN');
    return kind;
  };

  /**
   * The branches of a `CASE JOIN` and its `END`, from the token after `JOIN`: `WHEN <condition> THEN <branch>` once or
   * more, then an optional `ELSE <branch>`. The `WHEN` and `THEN` of a branch, `RETURN` after `THEN` and `ELSE`, and
   * the `ON` of a branch are committed slots; any other missing keyword ends validation.
   */
  const caseJoinBranches = (inParens: boolean): void => {
    /** `RETURN <columns> FROM <table> ON <condition>`; the column list may stand in parentheses. */
    const branch = (): void => {
      commit(['RETURN'], 'CASE JOIN');
      const close = eat('(') ? ')' : 'FROM';
      for (;;) {
        expr(0);
        boundary([',', close], 'column of a CASE JOIN', false, 'args');
        if (!eat(',')) break;
        listComma(['FROM']);
      }
      if (close === ')') expect(')');
      expect('FROM');
      tableRef(inParens);
      if (joinEndsAt(i)) missingOn(i - 1);
      expect('ON');
      needOperand(i - 1, 'join', 'join condition');
      condition();
      // `ON a = b c = 1 THEN RETURN ...`: the next branch lacks its `WHEN`
      if (!isWord(i, 'WHEN') && !isWord(i, 'ELSE') && !isWord(i, 'END') && thenBeforeBranchEnd(i)) missingCaseWord('WHEN', i - 1, 'CASE JOIN');
      boundary(['AND', 'OR', 'WHEN', 'ELSE', 'END'], 'JOIN condition', false, 'cond');
    };
    commit(['WHEN'], 'CASE JOIN');
    do {
      condition();
      // `WHEN a = 1 RETURN (c) FROM ...`: the reserved `RETURN` starts the branch
      if (isWord(i, 'RETURN')) missingCaseWord('THEN', i - 1, 'CASE JOIN');
      boundary(['AND', 'OR', 'THEN'], 'WHEN condition', false, 'cond');
      expect('THEN');
      branch();
    } while (eat('WHEN'));
    if (eat('ELSE')) branch();
    expect('END');
  };

  /** Moves past the `,` before the next `FROM` item. `HANA-SYN-025` when no table follows it (`FROM a, WHERE`). */
  const nextFromItem = (): boolean => {
    if (!eat(',')) return false;
    if (atEnd() || tx(i) === ')') trailingComma(i - 1);
    if (tableMissing()) {
      throw new Stop({
        ruleId: 'HANA-SYN-025',
        tokIdx: i - 1,
        message: "Incomplete 'FROM' clause: missing table reference after ','.",
        fixes: [removeFix("Remove trailing ','", [i - 1, 'start'], [i - 1, 'end'])],
      });
    }
    return true;
  };

  /**
   * A `FROM` item with its joins. A join other than `CROSS` / `NATURAL` / `CASE JOIN` takes `ON <condition>` or `USING (...)`. A join
   * whose table reference is followed by another join stays open: a nested join (`t JOIN u JOIN v ON c1 ON c2`) gives it
   * the second `ON`. A join that is still open where the joins end misses its `ON` (`joinEndsAt`).
   *
   * `merge`: the source of a `MERGE`, whose own `ON` follows the last join. Returns the join that ends the item with its
   * `ON` condition: the `ON`, and the last token of the table reference it belongs to. `null` when the item ends otherwise.
   */
  const fromItem = (inParens: boolean, merge = false): { readonly on: number; readonly table: number } | null => {
    tableRef(inParens);
    let last: { on: number; table: number } | null = null;
    /** Last token of the table reference of each join still waiting for its `ON`, innermost last. */
    const open: number[] = [];
    const joinCondition = (table: number): void => {
      last = { on: i, table };
      i++;
      needOperand(i - 1, 'join', 'join condition');
      condition();
      boundary(condFollow([',', ...JOIN_STARTERS, 'WHERE', 'GROUP', 'HAVING', 'WINDOW', ...(merge || open.length > 0 ? ['ON'] : [])], inParens), 'JOIN condition', inParens, 'cond');
    };
    for (;;) {
      const w = up(i);
      if (!JOIN_STARTERS.includes(w)) {
        if (open.length > 0 && joinEndsAt(i)) missingOn(open[0]);
        return last;
      }
      last = null;
      const joinStart = i;
      // `NATURAL` and `CROSS` joins take no join condition
      let conditionless = eat('NATURAL');
      if (eat('CROSS')) conditionless = true;
      else if (eat('INNER')) {
        /* join type */
      } else if (eat('LEFT') || eat('RIGHT') || eat('FULL')) {
        eat('OUTER');
      }
      // A join type commits to `JOIN` or a cardinality
      const join = joinCardinality(i > joinStart);
      if (join === 'case-join') {
        // Each branch has its table and condition; the alias after `END` names the columns they return
        caseJoinBranches(inParens);
        alias(fromFollow(inParens), "'END' of a CASE JOIN", true);
        while (open.length > 0 && isWord(i, 'ON')) joinCondition(open.pop()!);
        continue;
      }
      if (!join) commit(['JOIN'], 'join');
      if (tableMissing() || isWord(i, 'ON') || isWord(i, 'USING')) {
        throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i - 1, message: "Incomplete join: missing table reference after 'JOIN'." });
      }
      tableRef(inParens);
      if (isWord(i, 'ON')) {
        // `MERGE INTO t USING s CROSS JOIN u ON c`: the condition of the statement
        if (merge && conditionless && open.length === 0) return null;
        // `t JOIN u CROSS JOIN v ON c`: the condition of the open join around the cross join
        joinCondition((conditionless ? open.pop() : undefined) ?? i - 1);
        // `t JOIN u JOIN v ON c1 ON c2`: the conditions of the open outer joins, innermost first
        while (open.length > 0 && isWord(i, 'ON')) joinCondition(open.pop()!);
      } else if (eat('USING')) {
        if (tx(i) !== '(') throw BAIL;
        skipGroup();
      } else if (!conditionless) {
        if (joinEndsAt(i)) missingOn(open.length > 0 ? open[0] : i - 1);
        open.push(i - 1);
      }
    }
  };

  /**
   * The join whose table reference ends before `k` ends there too, so its `ON` is missing: the statement end, `;`, `,`,
   * `)`, or a word that starts a later clause of the query (`WHERE`, `GROUP`, `ORDER`, a set operator, ...) or ends the
   * block statement. Any other word may continue the table reference (`FOR SYSTEM_TIME`, `TABLESAMPLE`, `PARTITION`) or
   * start a nested join (`t JOIN u JOIN v ON ... ON ...`): the slot stays speculative there.
   */
  const joinEndsAt = (k: number): boolean => {
    const t = tok(k);
    if (!t || t.text === ';' || t.text === ',' || t.text === ')') return true;
    const w = up(k);
    // `FOR SYSTEM_TIME AS OF ...` and `WITH ...` may still belong to the table reference
    return t.type === 'word' && tx(k + 1) !== '(' && (BLOCK_STOPS.has(w) || (QUERY_CLAUSES.includes(w) && w !== 'FOR' && w !== 'WITH'));
  };

  /**
   * `USING <table reference> ON <condition>` of a `MERGE` into `target` (its alias or name) from `i`: the source is read
   * like a `FROM` item (`HANA-SYN-025` item 8).
   *
   * A source that ends with a join has two `ON`: the join's and the statement's. With one of them only, a condition that
   * names the target is the statement's, since the source cannot refer to the target: the join misses its `ON`.
   */
  const mergeSource = (target: string): void => {
    const using = i;
    /** `orders`, `ORDERS` and `"ORDERS"` are the same name. */
    const nameKey = (name: string): string => (name.startsWith('"') ? name.slice(1, -1) : name.toUpperCase());
    i++;
    if (tableMissing() || tx(i) === ';' || isWord(i, 'ON') || isWord(i, 'USING') || BLOCK_STOPS.has(up(i))) {
      throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: using, message: "Incomplete MERGE statement: missing table reference after 'USING'." });
    }
    const join = fromItem(false, true);
    if (atEnd() || tx(i) === ';' || BLOCK_STOPS.has(up(i))) {
      if (join) {
        for (let k = join.on + 1; k < i; k++) {
          if (tx(k + 1) === '.' && nameKey(tx(k)) === nameKey(target)) missingOn(join.table, i - 1);
        }
      }
      throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i - 1, message: `Incomplete MERGE statement: missing 'ON' after '${tx(i - 1)}'.`, insert: { afterTok: i - 1, text: ' ON' } });
    }
    if (tx(i) === ',') throw BAIL;
    boundary(['ON', ...JOIN_STARTERS], 'MERGE source', false);
    expect('ON');
    needOperand(i - 1, 'MERGE statement', 'condition');
    condition();
    boundary(['AND', 'OR', ';', ...BLOCK_STOPS], 'MERGE condition', false, 'cond');
  };

  /** A condition (`WHERE`, `ON`, `HAVING`, `IF`, `WHILE`): a comparison read in it makes a further operand a missing `AND` / `OR`. */
  const condition = (): void => {
    cmpSeen = false;
    expr(0);
  };

  /** After the `,` of a list (`i` is past it): the list ends here, so the `,` is a trailing comma. */
  const listComma = (stops: readonly string[]): void => {
    if (atEnd() || tx(i) === ')' || (tok(i)?.type === 'word' && stops.includes(up(i)) && tx(i + 1) !== '(')) trailingComma(i - 1);
  };

  /**
   * `[AS] alias` of a select item. An implicit alias candidate followed by an operator, `.`, `(` or `AS` starts the next
   * item instead (`SELECT "NAME" "PRICE" * 1.1`, `SELECT "NAME"\n SUM(x)`): a missing `,` (`HANA-SYN-023`).
   */
  const selectItemAlias = (inParens: boolean): void => {
    const t = tok(i);
    if (t && !isWord(i, 'AS') && (t.type === 'qident' || (t.type === 'word' && !RESERVED.has(up(i)) && (cardinalityName(i) || !NON_ALIAS.has(up(i)))))) {
      const n = tok(i + 1);
      if (isWord(i + 1, 'AS')) throw new Stop({ ruleId: 'HANA-SYN-023', tokIdx: i, message: `Expected ',' before '${t.text}'.`, insertCommaAfter: i - 1 });
      if (n && ((n.type === 'op' && n.text !== '=>') || n.text === '.' || n.text === '(' || n.text === '[')) {
        throw new Stop({ ruleId: 'HANA-SYN-023', tokIdx: i, message: `Expected ',' before '${t.text}' in SELECT list.`, insertCommaAfter: i - 1 });
      }
    }
    alias(selectListFollow(inParens), 'select item', false);
  };

  const selectCore = (inParens: boolean): void => {
    const selectIdx = i;
    expect('SELECT');
    if (eat('TOP')) expr(8);
    if (eat('DISTINCT') || eat('ALL')) repeatedModifier(['DISTINCT', 'ALL']);
    if (atEnd() || tx(i) === ')' || isWord(i, 'FROM') || isWord(i, 'INTO') || isWord(i, 'END')) incompleteClause(selectIdx, 'projection expression');
    // select list
    for (;;) {
      if (tx(i) === '*') {
        i++;
        // `SELECT * * FROM t`: an operator after the wildcard lacks its right operand
        if (tok(i)?.type === 'op' && BINARY_ONLY_OPS.has(tx(i))) {
          i++;
          operandSlot();
          throw BAIL;
        }
      } else {
        const itemStart = i;
        expr(0);
        newLineAlias(itemStart);
        selectItemAlias(inParens);
      }
      boundary(selectListFollow(inParens), 'select item', inParens, 'select');
      if (!eat(',')) break;
      if (atEnd() || tx(i) === ')' || (tok(i)?.type === 'word' && SELECT_STOP_CLAUSES.has(up(i)))) trailingComma(i - 1);
    }
    if (eat('INTO')) {
      intoTargets();
      boundary(['FROM', ...QUERY_CLAUSES.slice(2), ...queryFollow(inParens)], 'INTO target list', inParens);
    }
    if (isWord(i, 'FROM')) {
      missingFromSource(i++);
      for (;;) {
        fromItem(inParens);
        boundary(fromFollow(inParens), 'FROM item', inParens);
        if (!nextFromItem()) break;
      }
    }
    if (isWord(i, 'WHERE')) {
      const whereIdx = i++;
      if (atEnd() || tx(i) === ')' || INCOMPLETE_WHERE_FOLLOW.has(up(i))) incompleteClause(whereIdx, 'condition predicate');
      condition();
      boundary(condFollow(['GROUP', 'HAVING', 'WINDOW'], inParens), 'WHERE condition', inParens, 'cond');
    }
    if (isWord(i, 'GROUP')) {
      i++;
      if (isWord(i, 'CLUSTER')) throw BAIL; // GROUP CLUSTER BY <column> USING <algorithm>: spatial clustering, long tail
      commit(['BY'], 'query');
      needOperand(i - 2, 'GROUP BY clause', 'grouping expression', i - 1);
      const follow = groupByFollow(inParens);
      for (;;) {
        if (isWord(i, 'GROUPING') && isWord(i + 1, 'SETS')) {
          if (tx(i + 2) !== '(') throw BAIL; // GROUPING SETS <options> (...): BEST, LIMIT, STRUCTURED RESULT, ...
          i += 2;
          skipGroup();
        } else {
          expr(0);
        }
        boundary(follow, 'GROUP BY item', inParens);
        if (!eat(',')) break;
        listComma(follow);
      }
    }
    if (isWord(i, 'HAVING')) {
      const havingIdx = i++;
      if (atEnd() || tx(i) === ')' || INCOMPLETE_HAVING_FOLLOW.has(up(i))) incompleteClause(havingIdx, 'condition predicate');
      condition();
      boundary(condFollow(['WINDOW'], inParens), 'HAVING condition', inParens, 'cond');
    }
    if (isWord(i, 'WINDOW')) throw BAIL;
  };

  const queryTerm = (inParens: boolean): void => {
    if (tx(i) === '(') {
      i++;
      query(true);
      expect(')');
      return;
    }
    selectCore(inParens);
  };

  const query = (inParens: boolean): void => {
    if (eat('WITH')) {
      for (;;) {
        if (!isNameTok(i)) throw BAIL;
        i++;
        // `WITH c (SELECT ...)`, `WITH c (x) (SELECT ...)`: a `(` after the name or column list opens the subquery
        if (tx(i) === '(' && !isWord(i + 1, 'SELECT') && !isWord(i + 1, 'WITH')) skipGroup();
        if (tx(i) === '(') {
          throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i - 1, message: `Incomplete common table expression: missing 'AS' after '${tx(i - 1)}'.`, insert: { afterTok: i - 1, text: ' AS' } });
        }
        expect('AS');
        if (tx(i) !== '(') throw BAIL;
        i++;
        query(true);
        expect(')');
        if (!eat(',')) break;
      }
    }
    queryTerm(inParens);
    for (;;) {
      if (eat('UNION') || eat('INTERSECT') || eat('EXCEPT') || eat('MINUS')) {
        eat('ALL') || eat('DISTINCT');
        needOperand(SET_OPERATORS.has(up(i - 1)) ? i - 1 : i - 2, 'set operation', 'query', i - 1);
        queryTerm(inParens);
        continue;
      }
      break;
    }
    if (isWord(i, 'ORDER')) {
      i++;
      commit(['BY'], 'query');
      needOperand(i - 2, 'ORDER BY clause', 'sort expression', i - 1);
      const follow = orderByFollow(inParens);
      for (;;) {
        expr(0);
        if (eat('ASC') || eat('DESC')) repeatedModifier(['ASC', 'DESC']);
        if (eat('NULLS')) commit(['FIRST', 'LAST'], 'ORDER BY item');
        boundary(follow, 'ORDER BY item', inParens);
        if (!eat(',')) break;
        listComma(follow);
      }
    }
    if (eat('LIMIT')) {
      needOperand(i - 1, 'LIMIT clause', 'row count');
      expr(5);
      if (eat('OFFSET')) {
        needOperand(i - 1, 'LIMIT clause', 'row offset');
        expr(5);
      }
      if (eat('TOTAL')) commit(['ROWCOUNT'], 'LIMIT clause');
      boundary(['FOR', 'WITH', 'INTO', ...(inParens ? [] : [';', ...BLOCK_STOPS])], 'LIMIT clause', inParens);
    }
    if (isWord(i, 'FOR') || isWord(i, 'INTO')) throw BAIL; // FOR UPDATE / SHARE LOCK / JSON / XML, post-query INTO
    if (isWord(i, 'WITH') && isWord(i + 1, 'HINT') && tx(i + 2) === '(') {
      i += 2;
      skipGroup();
    }
  };

  /** Requires the statement (or query) to end here. */
  const finish = (context: string, ctx: OperandContext = 'none'): void => {
    boundary([';', ...BLOCK_STOPS], context, false, ctx);
  };

  // ---- statements --------------------------------------------------------------------------------------------
  const targetName = (): void => {
    const t = tok(i);
    if (!t) throw BAIL;
    if (t.type === 'var') {
      i++;
      return;
    }
    if (!isNameTok(i)) throw BAIL;
    i++;
    while (tx(i) === '.' && (tok(i + 1)?.type === 'word' || tok(i + 1)?.type === 'qident')) i += 2;
    if (tok(i)?.type === 'sysvar' && !tok(i)?.wsBefore) i++;
  };

  /** Right-hand side of an assignment, initializer or `RETURN`. Returns the operand context of what follows it. */
  const rhs = (): OperandContext => {
    if (isWord(i, 'SELECT') || isWord(i, 'WITH')) {
      query(false);
      return 'none';
    }
    if (startsParenthesizedQuery(i)) {
      query(false);
      return 'none';
    }
    expr(0);
    return 'expr';
  };

  /**
   * `WHERE` condition of `UPDATE` / `DELETE`, including the positioned form `WHERE CURRENT OF <cursor>` of an
   * updatable cursor. `WHERE CURRENT <cursor>` lacks its `OF`.
   */
  const dmlWhere = (): void => {
    if (isWord(i, 'CURRENT')) {
      if (isWord(i + 1, 'OF')) {
        // A reserved word is not a cursor name (`WHERE CURRENT OF CURSOR`); not modelled, so no misleading typo hint.
        if (!isNameTok(i + 2)) throw BAIL;
        i += 3;
        finish('WHERE CURRENT OF');
        return;
      }
      if (isNameTok(i + 1) && (!tok(i + 2) || tx(i + 2) === ';' || BLOCK_STOPS.has(up(i + 2)))) {
        throw new Stop({
          ruleId: 'HANA-SYN-042',
          tokIdx: i + 1,
          message: `Expected 'OF' in 'WHERE CURRENT OF ${tx(i + 1)}' (positioned update or delete through a cursor).`,
          insert: { afterTok: i, text: ' OF' },
        });
      }
    }
    if (atEnd() || INCOMPLETE_WHERE_FOLLOW.has(up(i))) incompleteClause(i - 1, 'condition predicate');
    condition();
    boundary(['AND', 'OR', 'WITH', ';', ...BLOCK_STOPS], 'WHERE condition', false, 'cond');
  };

  /**
   * `( <column> {, <column>} )` of `INSERT` / `UPSERT` / `REPLACE`, entered at `(`. Two adjacent names miss a `,`
   * (`HANA-SYN-023`); a `,` before `)` is a trailing comma (`HANA-SYN-024`). Anything else is skipped silently.
   */
  const insertColumns = (): void => {
    const open = i;
    try {
      i++;
      for (;;) {
        if (!isNameTok(i)) throw BAIL;
        i++;
        while (tx(i) === '.' && isNameTok(i + 1)) i += 2;
        if (eat(',')) {
          if (tx(i) === ')') trailingComma(i - 1);
          continue;
        }
        if (eat(')')) return;
        if (isNameTok(i) && !KEYWORDS.has(up(i))) throw new Stop({ ruleId: 'HANA-SYN-023', tokIdx: i, message: `Expected ',' before '${tx(i)}'.`, insertCommaAfter: i - 1 });
        throw BAIL;
      }
    } catch (e) {
      if (!(e instanceof Bail)) throw e;
      i = open;
      skipGroup();
    }
  };

  /**
   * `HANA-SYN-025`: the table name of a DML statement is missing after the word before `i` (`INSERT INTO`, `UPSERT`,
   * `DELETE FROM`, `MERGE INTO`): a reserved word, `(`, `;` or the statement end stands where it belongs. No table name
   * is reserved, and no clause comes between the word and the table. No QuickFix: the table is unknown.
   */
  const missingDmlTarget = (production: string): void => missingObjectName(production, 'table name');

  /**
   * `HANA-SYN-025`: the name of an object is missing after the word before `i` (a DML verb word, or the object kind of a
   * DDL statement: `CREATE TABLE (a INT)`, `CREATE VIEW AS ...`): a reserved word, `(`, `;` or the statement end stands
   * where it belongs. `IF [NOT] EXISTS` there is the data lake Relational Engine form, not a gap. No QuickFix.
   */
  const missingObjectName = (production: string, what: string): void => {
    const gap = objectNameGap(production, what);
    if (gap) throw new Stop(gap);
  };
  /** The issue of {@link missingObjectName}, or `null` when the name is there. */
  const objectNameGap = (production: string, what: string): ClauseIssue | null => {
    const t = tok(i);
    if (t && t.text !== '(' && t.text !== ';' && !(t.type === 'word' && RESERVED.has(up(i)))) return null;
    if (isWord(i, 'IF') && (isWord(i + 1, 'EXISTS') || (isWord(i + 1, 'NOT') && isWord(i + 2, 'EXISTS')))) return null;
    return { ruleId: 'HANA-SYN-025', tokIdx: i - 1, message: `Incomplete ${production}: missing ${what} after '${shownAt(i - 1)}'.` };
  };
  /**
   * Reports `issue`, a gap the statement can be read past (`CREATE TABLE (a INT)`), after `rest` has read on: the tokens
   * `rest` checked are covered by the issue (`checkedTo`), so the token heuristics do not report a cascade there. An
   * error of `rest` itself is left to the heuristics at its token.
   */
  const afterGap = (issue: ClauseIssue, rest: () => void): never => {
    let reach = i - 1;
    try {
      rest();
      reach = i - 1;
    } catch (e) {
      if (e instanceof Stop) reach = e.issue.tokIdx - 1;
      else if (e instanceof Bail) reach = i - 1;
      else throw e;
    }
    throw new Stop({ ...issue, checkedTo: Math.max(issue.tokIdx, reach) });
  };

  /** The group opened at `open` holds a query: `(SELECT`, `(WITH`, or a nested `((`. */
  const queryGroupAt = (open: number): boolean => isWord(open + 1, 'SELECT') || isWord(open + 1, 'WITH') || tx(open + 1) === '(';

  /**
   * `HANA-SYN-025`: `VALUES` (the token before `i`) is not followed by `(`. A value list that ends at `;`, the statement
   * end or a clause word (`WITH`, `WHERE`, a block keyword) gets a QuickFix that encloses it; `VALUES` before the end
   * misses the whole list.
   */
  const valuesWithoutParens = (production: string): never => {
    const kw = i - 1;
    if (atEnd() || tx(i) === ';' || BLOCK_STOPS.has(up(i)) || isWord(i, 'WITH') || isWord(i, 'WHERE')) {
      throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: kw, message: `Incomplete ${production}: missing a value list after 'VALUES'.` });
    }
    let k = i;
    let depth = 0;
    for (; k < lim; k++) {
      const x = tx(k);
      if (x === '(' || x === '[') depth++;
      else if (x === ')' || x === ']') {
        if (depth === 0) break;
        depth--;
      } else if (depth === 0 && (x === ';' || (T[k].type === 'word' && (BLOCK_STOPS.has(up(k)) || up(k) === 'WITH' || up(k) === 'WHERE')))) break;
    }
    const fixable = depth === 0 && k > i && (k >= lim || tx(k) !== ')');
    throw new Stop({
      ruleId: 'HANA-SYN-025',
      tokIdx: kw,
      message: `Incomplete ${production}: missing '(' after 'VALUES'.`,
      ...(fixable
        ? { fixes: [{ title: 'Enclose the VALUES list in parentheses', from: [i, 'start'], to: [i, 'start'], text: '(', preferred: true, more: [{ from: [k - 1, 'end'], to: [k - 1, 'end'], text: ')' }] }] }
        : {}),
    });
  };

  /**
   * `UPDATE <target> [[AS] <alias>]` followed, at `i`, by something other than `SET`: a column assignment
   * (`<column> =`, `<alias>.<column> =`) misses the `SET` before it, with `Insert 'SET'`; the statement end or `WHERE` misses the whole set
   * clause. Any other token returns: it may start a clause the parser does not model (`FROM`, `PARTITION`, `FOR PORTION
   * OF`).
   */
  const updateWithoutSet = (): void => {
    const last = i - 1;
    let k = i;
    while (isNameTok(k) && tx(k + 1) === '.') k += 2;
    if (isNameTok(k) && tx(k + 1) === '=') {
      throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: last, message: `Incomplete UPDATE statement: missing 'SET' after '${tx(last)}'.`, insert: { afterTok: last, text: ' SET' } });
    }
    if (atEnd() || tx(i) === ';' || BLOCK_STOPS.has(up(i)) || isWord(i, 'WHERE')) {
      throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: last, message: `Incomplete UPDATE statement: missing a SET clause after '${tx(last)}'.` });
    }
  };

  /**
   * `[(<columns>)] VALUES (<values>)` after the target of an `INSERT`, `UPSERT` or `REPLACE`, or after the `INSERT` of a
   * `MERGE` branch. Returns `false` before anything but `VALUES`, such as a query.
   */
  const insertValues = (verb: string): boolean => {
    const merge = verb === 'MERGE';
    const target = i - 1;
    if (tx(i) === '(' && !queryGroupAt(i)) {
      const skippedBefore = skipped.length;
      insertColumns();
      // A column list holds names only and is followed by the values or the query; any other group holds values,
      // unless the values or the query follow it (a broken column list: `t () VALUES ()`, `(a KEY) VALUES (...)`)
      const columns = skipped.length === skippedBefore;
      const listFollows = isWord(i, 'VALUES') || isWord(i, 'SELECT') || isWord(i, 'WITH') || tx(i) === '(';
      if (!columns && !listFollows) {
        throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: target, message: `Incomplete ${verb} statement: missing 'VALUES' after '${tx(target)}'.`, insert: { afterTok: target, text: ' VALUES' } });
      }
      if (atEnd() || tx(i) === ';' || BLOCK_STOPS.has(up(i))) {
        throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i - 1, message: `Incomplete ${verb} statement: missing ${merge ? 'a VALUES list' : 'a VALUES list or a query'} after ')'.` });
      }
      // `INSERT INTO t (a, b) (1, 2)`: a value list right after the column list
      if (columns && tx(i) === '(' && !queryGroupAt(i)) {
        throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i - 1, message: `Incomplete ${verb} statement: missing 'VALUES' after ')'.`, insert: { afterTok: i - 1, text: ' VALUES' } });
      }
    }
    if (!isWord(i, 'VALUES') && !isWord(i, 'SELECT') && !isWord(i, 'WITH') && tx(i) !== '(') {
      slotTypo(i, merge ? ['VALUES'] : ['VALUES', 'SELECT'], merge ? "after 'INSERT'" : `after the ${verb} target`);
    }
    if (!eat('VALUES')) return false;
    if (tx(i) !== '(') valuesWithoutParens(`${verb} statement`);
    primary();
    return true;
  };

  /** `SET <column> = <value>, ...` of an `UPDATE` or of a `MERGE` branch. */
  const setAssignments = (verb: string): void => {
    /** `SET a = 1 b = 2`: a column and its `=` right after a complete value start the next assignment (`HANA-SYN-023`). */
    const setTargetAfterValue = (): void => {
      if (!isNameTok(i) || KEYWORDS.has(up(i))) return;
      let k = i + 1;
      while (tx(k) === '.' && (tok(k + 1)?.type === 'word' || tok(k + 1)?.type === 'qident')) k += 2;
      if (tx(k) !== '=') return;
      throw new Stop({ ruleId: 'HANA-SYN-023', tokIdx: i, message: `Expected ',' before '${tx(i)}' in SET list.`, insertCommaAfter: i - 1 });
    };
    expect('SET');
    // `SET` before the end, a clause word or `,`: the first assignment is missing (`SET (<subquery>)` is the other form)
    if (atEnd() || [';', ','].includes(tx(i)) || BLOCK_STOPS.has(up(i)) || ['WHERE', 'FROM', 'WITH'].includes(up(i))) {
      throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i - 1, message: `Incomplete ${verb} statement: missing an assignment after 'SET'.` });
    }
    for (;;) {
      if (tx(i) === '(') throw BAIL;
      targetName();
      expect('=');
      expr(0);
      setTargetAfterValue();
      boundary([',', 'FROM', 'WHERE', 'WITH', ';', ...BLOCK_STOPS], 'SET assignment', false, 'expr');
      if (!eat(',')) break;
      listComma(['FROM', 'WHERE', 'WITH', ';', ...BLOCK_STOPS]);
    }
  };

  /** The branch `WHEN [NOT] MATCHED [AND <condition>] THEN <operation>` of a `MERGE` at `i`, which ends at `lim`. */
  const mergeBranch = (): void => {
    const production = 'MERGE statement';
    expect('WHEN');
    const matched = !eat('NOT');
    expect('MATCHED');
    if (eat('AND')) {
      needOperand(i - 1, production, 'condition');
      condition();
      boundary(['AND', 'OR', 'THEN'], 'WHEN condition', false, 'cond');
    }
    expect('THEN');
    const operations = matched ? ['UPDATE', 'DELETE'] : ['INSERT'];
    if (atEnd() || tx(i) === ';' || BLOCK_STOPS.has(up(i))) {
      throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i - 1, message: `Incomplete ${production}: missing ${operations.map((w) => `'${w}'`).join(' or ')} after 'THEN'.` });
    }
    slotTypo(i, operations, "after 'THEN'");
    if (eat('UPDATE')) {
      // `UPDATE` and `INSERT` alone are valid in data lake Relational Engine
      if (tx(i) === '=' || tx(i + 1) === '=' || tx(i + 1) === '.') commit(['SET'], production);
      if (!isWord(i, 'SET')) {
        slotTypo(i, ['SET'], "after 'UPDATE'");
        throw BAIL;
      }
      setAssignments('MERGE');
    } else if (eat('INSERT')) {
      if (!insertValues('MERGE')) throw BAIL;
    } else {
      expect('DELETE');
    }
    finish('MERGE operation');
  };

  /**
   * A `MERGE` into `target` from its `USING` at `i`. Its parts, the source with the `ON` condition and each branch, are
   * checked on their own: after a mistake, or syntax that is not modelled, checking goes on with the next branch
   * (`HANA-SYN-025` item 8). The last issue ends the statement; the ones before it are reported here.
   */
  const mergeStatement = (target: string): void => {
    const end = lim;
    const starts = [i];
    let depth = 0;
    for (let k = i; k < end; k++) {
      const x = T[k].text;
      if (x === '(' || x === '[') depth++;
      else if (x === ')' || x === ']') depth--;
      else if (isWord(k, 'CASE')) k = Math.max(k, caseExpressionEnd(T, k, end));
      else if (depth === 0 && isWord(k, 'WHEN') && isWord(isWord(k + 1, 'NOT') ? k + 2 : k + 1, 'MATCHED')) starts.push(k);
    }
    let last: Stop | null = null;
    starts.forEach((start, part) => {
      const source = part === 0;
      i = start;
      lim = starts[part + 1] ?? end;
      try {
        mergeBranchKeywords();
        try {
          if (source) mergeSource(target);
          else mergeBranch();
        } catch (e) {
          if (!(e instanceof Bail)) throw e;
          i = start;
          mergeCaseExpressions(source);
          skipped.push([start, lim]);
        }
      } catch (e) {
        if (!(e instanceof Stop) || priorDiagnostic) throw e;
        if (last) report(last.issue);
        last = e;
        const { tokIdx, endTokIdx = tokIdx, checkedTo = tokIdx } = e.issue;
        skipped.push([Math.max(tokIdx, endTokIdx, checkedTo) + 1, lim]);
      }
    });
    lim = end;
    if (last) throw last;
    i = end;
  };

  /** The word at `i` is a variable that is assigned to in a block, not a statement: `drop = 1;`, `signal[1] = 2;`. */
  const assignsName = (scope: StatementScope): boolean => scope === 'block' && ['=', ':=', '[', '.'].includes(tx(i + 1));

  const statement = (scope: StatementScope): void => {
    const w = up(i);
    ddlEndsStatement = false;
    // `(SELECT ...) UNION ALL (SELECT ...);`
    if (tx(i) === '(' && queryGroupAt(i)) {
      ddlEndsStatement = true;
      query(false);
      finish('query');
      return;
    }
    switch (w) {
      case 'WITH':
        // `WITH SQL STATISTICS INTO <row_var> DO <statement>` (collect_statistics_clause)
        if (isWord(i + 1, 'SQL') && isWord(i + 2, 'STATISTICS')) {
          i += 3;
          commit(['INTO'], 'WITH SQL STATISTICS clause');
          targetName();
          expect('DO');
          statement(scope);
          return;
        }
        ddlEndsStatement = true;
        query(false);
        finish('query');
        return;
      case 'SELECT':
        ddlEndsStatement = true;
        query(false);
        finish('query');
        return;
      case 'EXEC':
      case 'EXECUTE':
        ddlEndsStatement = true;
        execStmt();
        return;
      case 'INSERT':
      case 'UPSERT':
      case 'REPLACE': {
        ddlEndsStatement = true;
        i++;
        if (w === 'INSERT' && !isWord(i, 'INTO')) {
          slotTypo(i, ['INTO'], `after '${w}'`);
          throw BAIL;
        }
        // `INTO` is optional after UPSERT / REPLACE, so a word there may be the table (`UPSERT intro VALUES ...`)
        eat('INTO');
        missingDmlTarget(`${w} statement`);
        targetName();
        if (insertValues(w)) {
          if (w !== 'INSERT') {
            if (eat('WHERE')) {
              condition();
              finish('WHERE condition', 'cond');
            } else if (eat('WITH')) {
              expect('PRIMARY');
              commit(['KEY'], 'WITH PRIMARY KEY clause');
              finish(`${w} statement`);
            }
          }
          finish(`${w} VALUES list`);
          return;
        }
        if (isWord(i, 'SELECT') || isWord(i, 'WITH') || tx(i) === '(') {
          query(false);
          finish('query');
          return;
        }
        throw BAIL;
      }
      case 'UPDATE': {
        ddlEndsStatement = true;
        i++;
        targetName();
        const aliasAt = i;
        // `UPDATE t a = 1`: the column would otherwise be read as an alias
        updateWithoutSet();
        alias(['SET'], 'UPDATE target', false);
        if (!isWord(i, 'SET')) {
          // `UPDATE t ST a = 1`: the typo was read as an alias, or stands where SET belongs
          slotTypo(i, ['SET'], "after the UPDATE target");
          if (i === aliasAt + 1) slotTypo(aliasAt, ['SET'], "after the UPDATE target");
          updateWithoutSet();
          throw BAIL;
        }
        setAssignments('UPDATE');
        if (isWord(i, 'FROM')) {
          missingFromSource(i++);
          for (;;) {
            fromItem(false);
            if (!nextFromItem()) break;
          }
        }
        if (eat('WHERE')) dmlWhere();
        if (isWord(i, 'WITH')) throw BAIL;
        finish('UPDATE statement');
        return;
      }
      case 'DELETE': {
        ddlEndsStatement = true;
        i++;
        // `DELETE HISTORY FROM <t>` deletes from the history of a system-versioned table
        if (isWord(i, 'HISTORY') && isWord(i + 1, 'FROM')) i++;
        // A positioned delete without a table (`DELETE WHERE CURRENT OF c`) is valid in data lake Relational Engine
        if (isWord(i, 'WHERE') && isWord(i + 1, 'CURRENT') && isWord(i + 2, 'OF')) throw BAIL;
        eat('FROM');
        missingDmlTarget('DELETE statement');
        targetName();
        alias(['WHERE', 'WITH', ';', ...BLOCK_STOPS], 'DELETE target', false);
        if (eat('WHERE')) dmlWhere();
        if (isWord(i, 'WITH')) throw BAIL;
        finish('DELETE statement');
        return;
      }
      case 'MERGE': {
        // `MERGE INTO <target> [PARTITION (<n>)] [[AS] <alias>] USING <source> ON <condition> <branches>`; `MERGE DELTA` is
        // another statement.
        if (!isWord(i + 1, 'INTO')) throw BAIL;
        ddlEndsStatement = true;
        i += 2;
        missingDmlTarget('MERGE statement');
        targetName();
        const target = tx(i - 1);
        if (isWord(i, 'PARTITION') && tx(i + 1) === '(') {
          i++;
          skipGroup();
        }
        const targetAlias = alias(['USING'], 'MERGE target', false);
        if (isWord(i, 'USING')) {
          mergeStatement(targetAlias ?? target);
          return;
        }
        // `MERGE INTO t ON ...`, `MERGE INTO t x s ON ...`: no clause but `USING` follows the target and its alias
        const t = tok(i);
        if (t && (isWord(i, 'ON') || t.text === '(' || t.type === 'var' || isNameTok(i))) {
          throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i, message: `Incomplete MERGE statement: missing 'USING <source>' before '${isWord(i, 'ON') ? 'ON' : tx(i)}'.` });
        }
        throw BAIL;
      }
      case 'RETURN':
        ddlEndsStatement = true;
        i++;
        if (atEnd()) return;
        finish('RETURN value', rhs());
        return;
      case 'CALL':
        ddlEndsStatement = true;
        i++;
        targetName();
        if (tx(i) === '(') callArgs();
        if (atEnd()) return;
        missingSemicolon();
        throw BAIL; // WITH OVERVIEW, IN DEBUG MODE, ASYNC, library member calls, Data Lake argument lists

      case 'SIGNAL':
      case 'RESIGNAL':
        if (assignsName(scope)) break;
        ddlEndsStatement = true;
        i++;
        missingSemicolon(); // `RESIGNAL` + newline + `CALL p();`: not a condition name
        // `SIGNAL <cond> | SQL_ERROR_CODE <n> [SET MESSAGE_TEXT = <message>]`; only `RESIGNAL` may omit the value
        const missingValue = (): boolean => atEnd() || (tok(i)?.type === 'word' && RESERVED.has(up(i)));
        // `MESSAGE_TEXT = <message>` without its `SET`: not a condition name
        const missingSet = (): void => {
          if (!isWord(i, 'MESSAGE_TEXT') || tx(i + 1) !== '=') return;
          throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i, message: `Incomplete ${w} statement: missing 'SET' before 'MESSAGE_TEXT'.` });
        };
        missingSet();
        if (isWord(i, 'SQL_ERROR_CODE')) {
          i++;
          if (missingValue()) missing('error code', `${w} statement`);
          if (tok(i)?.type !== 'number') {
            throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i, message: `Unexpected '${tx(i)}' after 'SQL_ERROR_CODE'; expected an integer error code.` });
          }
          i++;
        } else if (isNameTok(i)) {
          i++;
        } else if (w === 'SIGNAL' && missingValue()) {
          missing("a condition name or 'SQL_ERROR_CODE <n>'", 'SIGNAL statement');
        }
        missingSet();
        if (eat('SET')) {
          commit(['MESSAGE_TEXT'], `${w} statement`);
          // `SET MESSAGE_TEXT 'text'`: the `=` before the message is missing
          if (tx(i) !== '=' && valueStartAt(i, false)) {
            throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i, message: `Expected '=' in '${w} ... SET MESSAGE_TEXT = <message>'.`, insert: { afterTok: i - 1, text: ' =' } });
          }
          expect('=');
          expr(0);
          finish(`${w} statement`, 'expr');
          return;
        }
        finish(`${w} statement`);
        return;
      case 'DECLARE':
        ddlEndsStatement = true;
        declare();
        return;
      case 'OPEN':
      case 'FETCH':
      case 'CLOSE':
        // `close = 1;`, `open[1] = 2;`: an assignment to a variable of that name
        if (scope !== 'block' || assignsName(scope)) break;
        cursorStatement(w);
        return;
      case 'VIEW':
        view();
        return;
      case 'PROJECTION':
        i++;
        if (!isWord(i, 'VIEW')) throw BAIL;
        view();
        return;
      case 'TABLE':
      case 'COLUMN':
      case 'ROW':
      case 'HISTORY':
      case 'GLOBAL':
      case 'LOCAL':
        if (tableTypeAt(i) < 0) break;
        table();
        return;
      case 'TYPE':
        if (!isNameTok(i + 1)) break;
        tableType();
        return;
      case 'ALTER':
        if (isWord(i + 1, 'USERGROUP')) {
          i++;
          usergroup();
          return;
        }
        if (isWord(i + 1, 'VIEW')) {
          alterView();
          return;
        }
        if (!isWord(i + 1, 'TABLE')) break;
        alterTable();
        return;
      case 'DROP':
      case 'GRANT':
      case 'REVOKE':
      case 'EXPORT':
        if (assignsName(scope)) break;
        if (w === 'DROP') dropStatement();
        else if (w === 'EXPORT') exportInto();
        else grantOrRevoke(w);
        return;
      case 'REFRESH':
        if (!isWord(i + 1, 'VIEW')) throw BAIL;
        refreshView();
        return;
      case 'EXPLAIN':
        if (assignsName(scope)) break;
        explainPlan(scope);
        return;
      case 'UNIQUE':
      case 'BTREE':
      case 'CPBTREE':
      case 'INVERTED':
      case 'INDEX':
      case 'FULLTEXT':
      case 'FUZZY':
      case 'HASH':
      case 'BLOCK':
      case 'STATISTICS':
        if (indexNounAt(i) < 0) break;
        indexOrStatistics();
        return;
      case 'GRAPH':
        if (!isWord(i + 1, 'WORKSPACE')) break;
        graphWorkspace();
        return;
      case 'SEQUENCE':
        sequence();
        return;
      case 'STRUCTURED':
        if (!isWord(i + 1, 'FILTER')) throw BAIL;
        structuredFilter();
        return;
      case 'REMOTE':
        if (!isWord(i + 1, 'TABLE') || !isWord(i + 2, 'REPLICA')) throw BAIL;
        remoteTableReplica();
        return;
      case 'CREATE': {
        i++;
        const orReplaceIdx = isWord(i, 'OR') ? i : -1;
        if (eat('OR')) commit(['REPLACE'], 'CREATE statement');
        const k = up(i);
        if (k === 'VIEW') view(orReplaceIdx);
        else if (k === 'PROJECTION' && isWord(i + 1, 'VIEW')) {
          i++;
          view(orReplaceIdx);
        } else if (k === 'SEQUENCE') sequence();
        else if (k === 'STRUCTURED' && isWord(i + 1, 'FILTER')) structuredFilter();
        else if (tableTypeAt(i) >= 0) table();
        else if (k === 'TYPE') tableType();
        else if (indexNounAt(i) >= 0) indexOrStatistics();
        else if (k === 'GRAPH' && isWord(i + 1, 'WORKSPACE')) graphWorkspace();
        else if (k === 'USERGROUP') usergroup();
        else throw BAIL;
        return;
      }
      default:
        break;
    }
    if (scope === 'block' && isMapReduceCall(T, i)) {
      i++;
      callArgs();
      finish('MAP_REDUCE statement');
      return;
    }
    if (scope === 'block') {
      // Assignment `<target> (= | :=) <expr | query>`
      const t = tok(i);
      if (!t || (t.type !== 'word' && t.type !== 'qident' && t.type !== 'var')) throw BAIL;
      i++;
      for (;;) {
        if (tx(i) === '.' && (tok(i + 1)?.type === 'word' || tok(i + 1)?.type === 'qident')) i += 2;
        else if (tx(i) === '[') skipGroup();
        else break;
      }
      if (tx(i) !== '=' && tx(i) !== ':=') throw BAIL; // method calls, library calls, multi-target
      ddlEndsStatement = true;
      const walrus = tx(i) === ':=';
      i++;
      const ctx = rhs();
      finish('assignment', walrus ? ctx : 'none');
      return;
    }
    throw BAIL;
  };

  /**
   * `(EXEC | EXECUTE IMMEDIATE) <expr> [INTO <var> {, <var>} [DEFAULT <expr> {, <expr>}]] [USING <expr> {, <expr>}]
   * [READS SQL DATA]` (SQLScript Reference, 8.10 Dynamic SQL). The clause order is fixed.
   */
  const execStmt = (): void => {
    const kwIdx = i;
    let label = 'EXEC';
    if (isWord(i, 'EXECUTE')) {
      i++;
      label = 'EXECUTE IMMEDIATE';
      if (!eat('IMMEDIATE')) {
        const t = tok(i);
        const fix = t?.type === 'word' ? suggestSlotKeyword(t.text, ['IMMEDIATE']) : null;
        if (fix) throw new Stop({ ruleId: 'HANA-SYN-021', tokIdx: i, message: `Unknown keyword '${t!.text}' after 'EXECUTE'. Did you mean '${fix}'?`, replaceWith: fix });
        if (!t || t.type === 'string' || t.type === 'var' || t.text === '(') {
          throw new Stop({
            ruleId: 'HANA-SYN-042',
            tokIdx: kwIdx,
            message: "Dynamic SQL needs 'EXECUTE IMMEDIATE' (or 'EXEC'); 'EXECUTE' alone is not a SQLScript statement.",
            insert: { afterTok: kwIdx, text: ' IMMEDIATE' },
          });
        }
        throw BAIL;
      }
    } else {
      i++;
    }
    if (atEnd()) throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i - 1, message: `Missing the SQL string after '${label}'.` });
    const exprStart = i;
    expr(0);
    const sql = [exprStart, i] as const;

    const into: number[] = [];
    let using: Array<readonly [number, number]> | null = null;
    let usingIdx = -1;
    let reads = false;
    const clauseStop = (message: string): never => {
      throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i, message });
    };
    for (;;) {
      const w = up(i);
      if (w === 'INTO') {
        if (into.length) clauseStop(`Duplicate 'INTO' clause in ${label} statement.`);
        if (using || reads) clauseStop(`'INTO' must come before ${using ? "'USING'" : "'READS SQL DATA'"} in ${label} statement.`);
        i++;
        for (;;) {
          const t = tok(i);
          if (!t || !(t.type === 'qident' || t.type === 'var' || isNameTok(i))) {
            throw new Stop(
              t ? { ruleId: 'HANA-SYN-042', tokIdx: i, message: `Unexpected '${t.text}' after 'INTO'; expected a variable.` } : { ruleId: 'HANA-SYN-042', tokIdx: i - 1, message: "Missing variable after 'INTO'." }
            );
          }
          into.push(i);
          i++;
          if (tx(i) === '[') skipGroup();
          if (!eat(',')) break;
        }
        if (isWord(i, 'DEFAULT')) {
          const defIdx = i;
          i++;
          let n = 0;
          for (;;) {
            if (atEnd() || tx(i) === ';') throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i - 1, message: "Missing value after 'DEFAULT'." });
            expr(0);
            n++;
            if (!eat(',')) break;
          }
          if (n !== into.length) {
            throw new Stop({
              ruleId: 'HANA-SYN-042',
              tokIdx: defIdx,
              message: `'DEFAULT' lists ${n} value${n === 1 ? '' : 's'} for ${into.length} 'INTO' variable${into.length === 1 ? '' : 's'}.`,
            });
          }
        }
        continue;
      }
      if (w === 'DEFAULT') clauseStop(`'DEFAULT' needs a preceding 'INTO' variable list in ${label} statement.`);
      if (w === 'USING') {
        if (using) clauseStop(`Duplicate 'USING' clause in ${label} statement.`);
        if (reads) clauseStop(`'USING' must come before 'READS SQL DATA' in ${label} statement.`);
        usingIdx = i;
        i++;
        using = [];
        for (;;) {
          if (atEnd() || tx(i) === ';') throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i - 1, message: "Missing expression after 'USING'." });
          const s = i;
          expr(0);
          using.push([s, i]);
          if (!eat(',')) break;
        }
        continue;
      }
      if (w === 'READS') {
        if (reads) clauseStop(`Duplicate 'READS SQL DATA' in ${label} statement.`);
        i++;
        commit(['SQL'], `${label} statement`);
        commit(['DATA'], `${label} statement`);
        reads = true;
        continue;
      }
      break;
    }
    const t = tok(i);
    const fix = t?.type === 'word' ? suggestSlotKeyword(t.text, ['INTO', 'USING', 'READS']) : null;
    if (fix) throw new Stop({ ruleId: 'HANA-SYN-021', tokIdx: i, message: `Unknown keyword '${t!.text}' in ${label} statement. Did you mean '${fix}'?`, replaceWith: fix });
    boundary(['INTO', 'USING', 'READS', ';', ...BLOCK_STOPS], `${label} statement`, false);
    onExec?.({ kwIdx, sql, into, using, usingIdx });
  };

  /** `DECLARE <names> [CONSTANT] <type> [NOT NULL] [(DEFAULT | = | :=) <expr | query>]` and cursors. */
  const declare = (): void => {
    i++;
    if (isWord(i, 'CURSOR')) {
      i++;
      if (!isNameTok(i)) throw BAIL;
      i++;
      cursorTail();
      return;
    }
    handlerHeader();
    if (!isNameTok(i)) throw BAIL;
    i++;
    if (isWord(i, 'CURSOR')) {
      i++;
      cursorTail();
      return;
    }
    while (eat(',')) {
      if (!isNameTok(i)) throw BAIL;
      i++;
    }
    if (eat('CONDITION')) {
      conditionTail();
      return;
    }
    eat('CONSTANT');
    declaredType();
    if (isWord(i, 'NOT')) {
      i += 2;
      if (!atEnd()) missingSemicolon(); // `DECLARE v INT NOT NULL` + newline + `c = :a;`
    }
    if (eat('DEFAULT') || eat('=') || eat(':=')) {
      // `DECLARE v INT DEFAULT;` (`DECLARE v INT = ;` is a dangling operator, `HANA-SYN-024`)
      if (isWord(i - 1, 'DEFAULT') && atEnd()) missing('a value', 'variable declaration');
      const walrus = tx(i - 1) === ':=';
      const ctx = rhs();
      finish('variable initializer', walrus ? ctx : 'none');
    }
  };

  /**
   * `<name> CONDITION [FOR SQL_ERROR_CODE <n>]`, entered after `CONDITION` (`syntax-rules.md` `HANA-SYN-025` item 9):
   * `FOR` commits to `SQL_ERROR_CODE` and that to an error code.
   */
  const conditionTail = (): void => {
    if (!eat('FOR')) {
      finish('condition declaration');
      return;
    }
    if (!isWord(i, 'SQL_ERROR_CODE')) {
      slotTypo(i, ['SQL_ERROR_CODE'], "after 'FOR'");
      if (atEnd() || tok(i)?.type === 'word') missing("'SQL_ERROR_CODE <n>'", 'condition declaration');
      throw BAIL;
    }
    i++;
    if (atEnd() || (tok(i)?.type === 'word' && RESERVED.has(up(i)))) missing('error code', 'condition declaration');
    if (tok(i)?.type !== 'number') {
      throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i, message: `Unexpected '${tx(i)}' after 'SQL_ERROR_CODE'; expected an integer error code.` });
    }
    i++;
    finish('condition declaration');
  };

  /**
   * An exception handler header that lost a word reads as a variable declaration (`syntax-rules.md` `HANA-SYN-042`,
   * *Declarations and exception handlers*): `DECLARE HANDLER FOR`, `DECLARE EXIT FOR`, and typos of `EXIT` / `CONTINUE`
   * / `HANDLER`. The walker checks a complete `DECLARE EXIT | CONTINUE HANDLER` header.
   */
  const handlerHeader = (): void => {
    const w = up(i);
    if (w === 'HANDLER' && isWord(i + 1, 'FOR')) {
      const insert = (kind: string, preferred: boolean): IssueFix => ({ title: `Insert '${kind}'`, from: [i, 'start'], to: [i, 'start'], text: `${kind} `, preferred });
      throw new Stop({
        ruleId: 'HANA-SYN-025',
        tokIdx: i,
        message: "Incomplete exception handler: missing 'EXIT' or 'CONTINUE' before 'HANDLER'.",
        // An exit handler leaves the block, so no statement runs after the failure.
        fixes: [insert('EXIT', true), insert('CONTINUE', false)],
      });
    }
    if (w === 'EXIT' || w === 'CONTINUE') {
      if (isWord(i + 1, 'FOR')) {
        throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i, message: `Incomplete exception handler: missing 'HANDLER' after '${tx(i)}'.`, insert: { afterTok: i, text: ' HANDLER' } });
      }
      if (isWord(i + 2, 'FOR')) slotTypo(i + 1, ['HANDLER'], `after '${tx(i)}'`);
    } else if (isWord(i + 1, 'HANDLER') && isWord(i + 2, 'FOR')) {
      slotTypo(i, ['EXIT', 'CONTINUE'], "before 'HANDLER'");
    }
  };

  /**
   * The type of a variable declaration: a built-in type with its arguments, `AUTO`, a user-defined type name (both with
   * an optional `ARRAY`), or `TABLE` / `ROW` / `LIKE ...`, which is skipped leniently up to `NOT NULL`, the initializer
   * or the end. A missing type is `HANA-SYN-025` on the word before it; a token after a type that ends neither the
   * declaration nor starts its initializer is `HANA-SYN-042` (a keyword there ends validation).
   */
  const declaredType = (): void => {
    const before = i - 1;
    const initializerAt = (k: number): boolean => isWord(k, 'DEFAULT') || tx(k) === '=' || tx(k) === ':=' || (isWord(k, 'NOT') && isWord(k + 1, 'NULL'));
    if (!atEnd()) missingSemicolon(); // `DECLARE v` + newline + `SELECT ...`
    const t = tok(i);
    const w = up(i);
    const typeStart = !!t && (TYPES.has(w) || t.type === 'qident' || (t.type === 'word' && !RESERVED.has(w) && !initializerAt(i) && w !== 'NOT'));
    if (!typeStart) {
      throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: before, message: `Incomplete variable declaration: missing data type after '${tx(before)}'.` });
    }
    typeTypo(i);
    if (w === 'TABLE') unknownTypes(i);
    if (w === 'TABLE' || w === 'ROW' || w === 'LIKE') {
      const typeFrom = i;
      while (!atEnd() && !initializerAt(i)) {
        missingSemicolon(); // `DECLARE t TABLE (a INT)` + newline + `SELECT ...` or `CREATE TABLE ...`
        if (tx(i) === '(' || tx(i) === '[') skipGroup();
        else i++;
      }
      skippedFrom(typeFrom);
      return;
    }
    i++;
    if (TYPES.has(w)) {
      if (tx(i) === '(') skipGroup();
    } else if (w !== 'AUTO') {
      const udt = i - 1;
      while (tx(i) === '.' && (tok(i + 1)?.type === 'word' || tok(i + 1)?.type === 'qident')) i += 2;
      // `DECLARE i j INTEGER;`, `DECLARE a b, c INT;`: the 'type' is a name whose `,` is missing
      if (i === udt + 1 && !isWord(before, 'CONSTANT') && (tx(i) === ',' || (TYPES.has(up(i)) && !isWord(i, 'ARRAY')))) {
        throw new Stop({ ruleId: 'HANA-SYN-023', tokIdx: udt, message: `Expected ',' before '${tx(udt)}' in DECLARE name list.`, insertCommaAfter: before });
      }
    }
    eat('ARRAY');
    if (atEnd() || initializerAt(i)) return;
    missingSemicolon(); // `DECLARE v INT` + newline + `CREATE TABLE ...`
    const a = tok(i)!;
    if (a.type === 'word' && (KEYWORDS.has(up(i)) || RESERVED.has(up(i)))) throw BAIL; // `SEARCH KEY (...)`
    // `DECLARE v INT` + newline + `@AnalyzerSuppress(...)` + newline + the next statement: the `;` is missing
    if (a.text === '@') {
      while (tx(i) === '@' && tok(i + 1)?.type === 'word' && tx(i + 2) === '(') {
        i += 2;
        skipGroup();
      }
      missingSemicolon();
      throw BAIL;
    }
    const name = isWord(before, 'CONSTANT') ? tx(before - 1) : tx(before);
    throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i, message: `Unexpected '${a.text}' after the data type of '${name}'; expected 'NOT NULL', 'DEFAULT', '=' or ';'.` });
  };

  /**
   * `[(<params>)] [{ WITH | WITHOUT } HOLD] FOR <query>` after the cursor name. Before a query or the statement end,
   * `FOR` is committed (`HANA-SYN-025` item 9); before any other word it stays speculative.
   */
  const cursorTail = (): void => {
    if (tx(i) === '(' && !queryGroupAt(i)) {
      typeTypo(i);
      skipGroup();
    }
    // `WITH hold AS (...)`, `WITH hold (a) AS (...)`: a common table expression with this name
    const hold = (isWord(i, 'WITH') || isWord(i, 'WITHOUT')) && isWord(i + 1, 'HOLD') && !isWord(i + 2, 'AS') && (tx(i + 2) !== '(' || queryGroupAt(i + 2));
    if (hold) i += 2;
    if (!eat('FOR')) {
      const last = i - 1;
      if (isWord(i, 'SELECT') || (isWord(i, 'WITH') && withStart(T, i) === 'query') || (tx(i) === '(' && queryGroupAt(i))) {
        throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: last, message: `Incomplete cursor declaration: missing 'FOR' after '${tx(last)}'.`, insert: { afterTok: last, text: ' FOR' } });
      }
      if (atEnd()) missing("'FOR <query>'", 'cursor declaration');
      slotTypo(i, ['FOR'], `after ${hold ? '' : 'cursor '}'${tx(last)}'`);
      throw BAIL;
    }
    if (atEnd()) missing('query', 'cursor declaration');
    if (!nameOrCallAt(i)) slotTypo(i, ['SELECT'], "after 'FOR'");
    query(false);
    finish('cursor query');
  };

  /**
   * The word at `k` reads as a name or a call, not as a misspelled `SELECT` (`HANA-SYN-021` item 4): nothing follows it
   * in the statement, or `.`, a glued `::`, `AS`, or a `(` without a `FROM` after its group.
   */
  const nameOrCallAt = (k: number): boolean => {
    const next = tok(k + 1);
    if (!next || next.text === '.' || (next.type === 'sysvar' && !next.wsBefore) || isWord(k + 1, 'AS') || statementStartsAt(k + 1)) return true;
    if (next.text !== '(') return false;
    let depth = 0;
    for (let j = k + 1; j < lim; j++) {
      if (T[j].text === '(') depth++;
      else if (T[j].text === ')') depth--;
      else if (depth === 0 && isWord(j, 'FROM')) return false;
    }
    return true;
  };

  /**
   * `OPEN <c> [(<args>)]`, `FETCH <c> INTO <variables>`, `CLOSE <c>` in a block (`HANA-SYN-025` item 9), entered at
   * the verb.
   */
  const cursorStatement = (w: string): void => {
    ddlEndsStatement = true;
    i++;
    if (!atEnd()) missingSemicolon(); // `OPEN` + newline + `FETCH c INTO v;`: not a cursor name
    // `FETCH NEXT c INTO ...`, `FETCH ABSOLUTE 2 c`: a scroll orientation of data lake Relational Engine, not modelled
    if (w === 'FETCH' && FETCH_ORIENTATIONS.has(up(i)) && (isNameTok(i + 1) || tok(i + 1)?.type === 'number' || tok(i + 1)?.type === 'var')) throw BAIL;
    if (atEnd() || (tok(i)?.type === 'word' && RESERVED.has(up(i)))) missing('cursor name', `${w} statement`);
    if (!isNameTok(i)) throw BAIL;
    i++;
    if (w === 'OPEN' && tx(i) === '(') callArgs();
    if (w === 'FETCH') {
      const cursor = i - 1;
      if (!eat('INTO')) {
        const t = tok(i);
        // `FETCH c;` without `INTO` is valid in data lake Relational Engine
        if (!t) return;
        missingSemicolon(); // `FETCH c` + newline + `CLOSE c;`
        if (t!.type === 'var' || isNameTok(i)) {
          slotTypo(i, ['INTO'], `after cursor '${tx(cursor)}'`);
          throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: cursor, message: `Incomplete FETCH statement: missing 'INTO' after '${tx(cursor)}'.`, insert: { afterTok: cursor, text: ' INTO' } });
        }
        throw BAIL;
      }
      if (atEnd()) missing('a variable', 'FETCH statement');
      intoTargets();
    }
    // `FETCH c INTO a b`: a missing `,` between two variables (`HANA-SYN-023`)
    finish(`${w} statement`, w === 'FETCH' ? 'args' : 'none');
  };

  /**
   * `VIEW <name> [COMMENT '...'] [(cols)] [(IN <p> <type> [DEFAULT <expr>], ...)] AS <query>
   *  [WITH ASSOCIATIONS (...)] [WITH ANONYMIZATION (...)] [WITH ... options]`. The parameter list is validated; the
   *  rest of the header is skipped. `orReplaceIdx` is the `OR` of `CREATE OR REPLACE VIEW`, or `-1`.
   */
  const view = (orReplaceIdx = -1): void => {
    i++;
    const gap = objectNameGap('view definition', 'view name');
    // `CREATE VIEW AS SELECT ...`: the query is still checked
    if (gap && isWord(i, 'AS')) {
      afterGap(gap, () => {
        i++;
        query(false);
      });
    }
    if (gap) throw new Stop(gap);
    let depth = 0;
    let headerFrom = i;
    while (!atEnd() && !(depth === 0 && isWord(i, 'AS'))) {
      if (depth === 0 && tx(i) === '(' && isWord(i + 1, 'IN')) {
        skippedFrom(headerFrom);
        viewParams();
        headerFrom = i;
        continue;
      }
      // `VIEW v SELECT ...`, `VIEW v (a) SELECT ...`: the query after the name or a list lacks its `AS` (committed)
      const p = tok(i - 1);
      if (depth === 0 && isWord(i, 'SELECT') && p && (p.type === 'qident' || p.type === 'word' || p.type === 'string' || p.text === ')')) {
        skippedFrom(headerFrom);
        commit(['AS'], 'view definition');
      }
      if (tx(i) === '(') depth++;
      else if (tx(i) === ')') depth--;
      i++;
    }
    skippedFrom(headerFrom);
    if (!eat('AS')) throw BAIL;
    if (atEnd()) missing('query', 'view definition');
    query(false);
    if (isWord(i, 'WITH') && isWord(i + 1, 'ASSOCIATIONS') && tx(i + 2) === '(') {
      i += 2;
      associations();
    }
    if (isWord(i, 'WITH') && isWord(i + 1, 'ANONYMIZATION')) {
      if (orReplaceIdx >= 0) {
        throw new Stop({
          ruleId: 'HANA-SYN-042',
          tokIdx: orReplaceIdx,
          endTokIdx: orReplaceIdx + 1,
          message: "'OR REPLACE' cannot be combined with 'WITH ANONYMIZATION'; drop the view and create it again.",
        });
      }
      i += 2;
      anonymization();
    }
    // `WITH ANONYMISATION (`: a near-miss of a clause that takes a parenthesis (`HANA-SYN-021`, not a call)
    if (isWord(i, 'WITH') && tx(i + 2) === '(') slotTypo(i + 1, ['ASSOCIATIONS', 'ANONYMIZATION'], "after 'WITH'");
    if (isWord(i, 'WITH')) throw BAIL; // WITH READ ONLY, WITH STRUCTURED PRIVILEGE CHECK, WITH CHECK OPTION, ...
    finish('view query');
  };

  /** `ALTER VIEW <name> WITH ANONYMIZATION (...)`, entered at `ALTER`. Other `ALTER VIEW` forms are long tail. */
  const alterView = (): void => {
    i += 2;
    targetName();
    if (!eat('WITH')) throw BAIL;
    // Of the clauses after `WITH` (`[NO] READ ONLY`, `[NO] DDL ONLY`, `ANONYMIZATION (...)`, `[NO] STRUCTURED ... CHECK`),
    // only `ANONYMIZATION` is followed by `(`: `WITH (` commits to it. Any other word is long tail.
    if (tx(i) === '(') commit(['ANONYMIZATION'], 'anonymization clause');
    else if (!eat('ANONYMIZATION')) {
      if (tx(i + 1) === '(') slotTypo(i, ['ANONYMIZATION'], "after 'WITH'"); // `WITH ANONYMISATION (`
      throw BAIL;
    }
    anonymization();
    finish('anonymization clause');
  };

  /** `REFRESH VIEW <name> ANONYMIZATION`, entered at `REFRESH` (`sql-sqlscript.md` §4.14). */
  const refreshView = (): void => {
    i += 2;
    needName('a view name', 'REFRESH VIEW statement');
    // committed after the name: `ANONYMIZATION` is the only continuation of `REFRESH VIEW <name>`
    commit(['ANONYMIZATION'], 'REFRESH VIEW statement');
    finish('REFRESH VIEW statement');
  };

  /** Values of `ALGORITHM '<name>'` in an anonymization clause (`sql-sqlscript.md` §4.14). */
  const ANONYMIZATION_ALGORITHMS = ['K-ANONYMITY', 'L-DIVERSITY', 'DIFFERENTIAL_PRIVACY'];

  /** A string literal is required after `keyword` (`ALGORITHM`, `PARAMETERS`) in an anonymization clause. */
  const anonymizationString = (keyword: string, what: string): string => {
    const t = tok(i);
    if (!t || t.text === ')' || isWord(i, 'COLUMN') || isWord(i, 'PARAMETERS')) missing(what, 'anonymization clause');
    if (t!.type !== 'string') {
      throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i, message: `Unexpected '${t!.text}' after '${keyword}'; expected ${what}.` });
    }
    i++;
    return t!.text;
  };

  /**
   * `( ALGORITHM '<name>' [PARAMETERS '<json>'] { COLUMN <column> PARAMETERS '<json>' } )` after
   * `WITH ANONYMIZATION` of a view, entered at `(`. The JSON parameter strings are not checked.
   */
  const anonymization = (): void => {
    const ctx = 'anonymization clause';
    if (tx(i) !== '(') throw BAIL;
    i++;
    // no algorithm name to keep: the whole clause is missing. Otherwise `(` commits to `ALGORITHM` (`('K-ANONYMITY'`)
    if (atEnd() || tx(i) === ')' || isWord(i, 'COLUMN') || isWord(i, 'PARAMETERS')) missing("'ALGORITHM <name>'", ctx);
    commit(['ALGORITHM'], ctx);
    const algoIdx = i;
    const algo = anonymizationString('ALGORITHM', `an algorithm name string (${ANONYMIZATION_ALGORITHMS.map((a) => `'${a}'`).join(', ')})`);
    const value = algo.slice(1, -1).replace(/''/g, "'").toUpperCase();
    if (!ANONYMIZATION_ALGORITHMS.includes(value)) {
      // `-` and `_` are both used in the names (`K-ANONYMITY`, `DIFFERENTIAL_PRIVACY`), so they are compared as one
      const key = (s: string): string => s.replace(/-/g, '_');
      const exact = ANONYMIZATION_ALGORITHMS.find((a) => key(a) === key(value));
      const near = exact ?? (/^[A-Z][A-Z0-9_-]*$/.test(value) ? suggestOptionKeyword(key(value), ANONYMIZATION_ALGORITHMS.map(key)) : null);
      const fix = near ? ANONYMIZATION_ALGORITHMS.find((a) => key(a) === key(near)) : undefined;
      throw new Stop({
        ruleId: 'HANA-SYN-042',
        tokIdx: algoIdx,
        message: `Unknown anonymization algorithm ${algo}; expected ${ANONYMIZATION_ALGORITHMS.map((a) => `'${a}'`).join(', ')}.${fix ? ` Did you mean '${fix}'?` : ''}`,
        ...(fix ? { replaceWith: `'${fix}'` } : {}),
      });
    }
    if (eat('PARAMETERS')) anonymizationString('PARAMETERS', 'a JSON parameter string');
    while (eat('COLUMN')) {
      needName('a column name', ctx);
      // committed after the column name, which is one identifier: only `PARAMETERS` follows it
      if (atEnd() || tx(i) === ')' || isWord(i, 'COLUMN')) missing("'PARAMETERS <json>'", ctx);
      commit(['PARAMETERS'], ctx);
      anonymizationString('PARAMETERS', 'a JSON parameter string');
    }
    if (isWord(i, 'PARAMETERS')) {
      throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i, message: "View-level 'PARAMETERS' must come before the first 'COLUMN' of an anonymization clause." });
    }
    boundary(['COLUMN'], 'anonymization parameters', true);
    expect(')');
  };

  /** `( IN <name> <type> [DEFAULT <expr>] {, ...} )` of a parameterized view. */
  const viewParams = (): void => {
    i++;
    for (;;) {
      expect('IN');
      if (!isNameTok(i)) throw BAIL;
      i++;
      const typeTok = tok(i);
      if (!typeTok || (typeTok.type !== 'word' && typeTok.type !== 'qident')) throw BAIL;
      typeTypo(i);
      i++;
      while (tx(i) === '.' && (tok(i + 1)?.type === 'word' || tok(i + 1)?.type === 'qident')) i += 2;
      if (tx(i) === '(') skipGroup();
      if (eat('DEFAULT')) expr(0);
      boundary([',', ')'], 'view parameter', true);
      if (eat(',')) continue;
      expect(')');
      return;
    }
  };

  /**
   * `( <association_def> {, <association_def>} )` after `WITH ASSOCIATIONS` (views and tables):
   * `[MANY | ONE TO MANY | ONE] JOIN <target> [[AS] <alias>] ON <cond> [WITH DEFAULT FILTER <cond>]`
   * or a reused association `[<schema>.][<table>.]<association> [AS <alias>]`.
   */
  const associations = (): void => {
    i++;
    for (;;) {
      if (eat('MANY') || eat('ONE')) {
        expect('TO');
        if (!eat('MANY') && !eat('ONE')) throw BAIL;
      }
      if (eat('JOIN')) {
        targetName();
        alias(['ON'], 'association target', false);
        boundary(['ON'], 'association target', false);
        expect('ON');
        condition();
        if (isWord(i, 'WITH')) {
          i++;
          expect('DEFAULT');
          expect('FILTER');
          expr(0);
        }
      } else {
        targetName();
        if (eat('AS')) {
          if (!isNameTok(i)) throw BAIL;
          i++;
        }
      }
      if (isWord(i, 'JOIN') || ((isWord(i, 'MANY') || isWord(i, 'ONE')) && isWord(i + 1, 'TO'))) {
        throw new Stop({ ruleId: 'HANA-SYN-023', tokIdx: i, message: `Expected ',' before association '${tx(i)}'.`, insertCommaAfter: i - 1 });
      }
      boundary([',', 'AND', 'OR', 'WITH'], 'association', true, 'cond');
      if (eat(',')) continue;
      expect(')');
      return;
    }
  };

  // ---- table DDL: column definitions, constraints, indexes, statistics, partitions (sql-sqlscript.md §4.12) -----
  /** `HANA-SYN-025` on the `(` before `i`: the list it opens is empty (`CREATE TABLE t ()`, `ON t ()`). */
  const emptyList = (production: string, what: string): never => {
    throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i - 1, message: `Incomplete ${production}: missing ${what} after '('.` });
  };
  /** `HANA-SYN-023` at `tok(i)`: a `,` is missing before it (QuickFix inserts it after the previous token). */
  const missingComma = (what: string): never => {
    const shown = isWord(i, '$') && tx(i + 1) === '.' ? `$.${tx(i + 2)}` : tx(i); // document path `$."b"`
    throw new Stop({ ruleId: 'HANA-SYN-023', tokIdx: i, message: `Expected ',' before ${what} '${shown}'.`, insertCommaAfter: i - 1 });
  };
  const onOff = (): void => commit(['ON', 'OFF'], 'column definition');
  const needString = (): void => {
    if (tok(i)?.type !== 'string') throw BAIL;
    i++;
  };
  const nameTok = (): void => {
    if (!isNameTok(i)) throw BAIL;
    i++;
  };
  /** `[BTREE | CPBTREE | INVERTED { HASH | VALUE | INDIVIDUAL }]` (`rs_tree_type_index`, `cs_inverted_type_index`). */
  const indexTypeOpt = (): void => {
    if (eat('BTREE') || eat('CPBTREE')) return;
    if (eat('INVERTED')) commit(['HASH', 'VALUE', 'INDIVIDUAL'], 'index type');
  };
  /** A data type follows at `k`: a built-in type word, a quoted (user-defined) type, or a qualified type name. */
  const typeAt = (k: number): boolean => {
    const t = tok(k);
    if (!t) return false;
    if (t.type === 'qident') return true;
    return t.type === 'word' && (TYPES.has(up(k)) || /^(?:CS|DDIC)_/.test(up(k)) || (tx(k + 1) === '.' && tok(k + 2)?.type !== undefined));
  };
  /** `<name> <type>` starts at `k`: the next column definition of an element list. */
  const columnDefAt = (k: number): boolean => isNameTok(k) && typeAt(k + 1);
  /**
   * A table-level constraint starts at `k`: `[CONSTRAINT <name>] { PRIMARY KEY [<index_type>] ( | UNIQUE [<index_type>] (
   * | FOREIGN KEY | CHECK ( }`. `PRIMARY KEY` / `UNIQUE` without a column list are column constraints.
   */
  const tableConstraintAt = (k: number): boolean => {
    let j = k;
    if (isWord(j, 'CONSTRAINT') && isNameTok(j + 1)) j += 2;
    if (isWord(j, 'FOREIGN') && isWord(j + 1, 'KEY')) return true;
    if (isWord(j, 'CHECK') && tx(j + 1) === '(') return true;
    if (isWord(j, 'PRIMARY') && isWord(j + 1, 'KEY')) j += 2;
    else if (isWord(j, 'UNIQUE')) j++;
    else return false;
    if (isWord(j, 'BTREE') || isWord(j, 'CPBTREE')) j++;
    else if (isWord(j, 'INVERTED')) j += 2;
    return tx(j) === '(';
  };

  /**
   * `( <item> {, <item>} )`, entered at `(`. An item is a (qualified) column name, a document path `$.a.b`
   * (collection indexes), `YEAR | MONTH | HOUR ( <column> )` or `<column> AS <type>` (partition expressions), with an
   * optional `ASC | DESC` (index columns). Two adjacent items are `HANA-SYN-023`; anything else ends validation.
   */
  const columnList = (what: string, opts: { order?: boolean; partition?: boolean } = {}): void => {
    i++;
    if (tx(i) === ')') emptyList('column list', `${what} name`);
    for (;;) {
      const item = i;
      if (isWord(i, '$') && tx(i + 1) === '.') i++;
      else if (opts.partition && tok(i)?.type === 'word' && tx(i + 1) === '(') {
        i++;
        skipGroup();
      } else nameTok();
      while (tx(i) === '.' && (tok(i + 1)?.type === 'word' || tok(i + 1)?.type === 'qident')) i += 2;
      if (i === item) throw BAIL;
      if (opts.partition && eat('AS')) {
        if (!typeAt(i)) throw BAIL;
        i++;
        if (tx(i) === '(') skipGroup();
      }
      if (opts.order) eat('ASC') || eat('DESC');
      if (eat(',')) continue;
      if (eat(')')) return;
      if (isNameTok(i) || (isWord(i, '$') && tx(i + 1) === '.')) missingComma(what);
      throw BAIL;
    }
  };

  /**
   * `REFERENCES <table> [( <columns> )] { ON { UPDATE | DELETE } <action> } [[NOT] ENFORCED] [[NOT] VALIDATED]
   * [INITIALLY { IMMEDIATE | DEFERRED }]`, entered after `REFERENCES`.
   */
  const references = (): void => {
    targetName();
    if (tx(i) === '(') columnList('column');
    for (;;) {
      if (isWord(i, 'ON') && (isWord(i + 1, 'UPDATE') || isWord(i + 1, 'DELETE'))) {
        i += 2;
        if (eat('CASCADE') || eat('RESTRICT')) continue;
        if (!eat('SET')) throw BAIL; // other referential actions: long tail
        commit(['NULL', 'DEFAULT'], 'REFERENCES clause');
        continue;
      }
      if (isWord(i, 'NOT') && (isWord(i + 1, 'ENFORCED') || isWord(i + 1, 'VALIDATED'))) i += 2;
      else if (eat('ENFORCED') || eat('VALIDATED')) {
        /* constraint enforcement */
      } else if (eat('INITIALLY')) {
        commit(['IMMEDIATE', 'DEFERRED'], 'REFERENCES clause');
      } else return;
    }
  };

  /**
   * Column attributes after the data type, in any order (`column_definition` and `column_constraint` of CREATE TABLE,
   * the `fulltext_elem` options of `TEXT` / `BINTEXT` / `SHORTTEXT`, and `CS_*` / `DDIC_*` storage types). Returns at
   * the first token that starts none of them.
   */
  const columnAttributes = (): void => {
    for (;;) {
      if (atEnd() || tx(i) === ',' || tx(i) === ')' || tableConstraintAt(i)) return;
      const w = up(i);
      const next = up(i + 1);
      // A word followed by a data type is the next column (`ID INT PRIMARY KEY TEXT NVARCHAR(10)`): a missing `,`.
      if (TYPES.has(next) && w !== 'AS' && w !== 'DEFAULT') return;
      if (/^(?:CS|DDIC)_[A-Z0-9_]+$/.test(w)) {
        i++;
        if (tx(i) === '(') skipGroup();
        continue;
      }
      // Each attribute is recognized by its leading word(s), so a column named `text` or `language` is not one.
      switch (w) {
        case 'NULL':
        case 'HIDDEN':
        case 'SYNC':
        case 'SYNCHRONOUS':
          i++;
          continue;
        case 'NOT':
          // committed: `NOT NULL` or `NOT HIDDEN` (`NOT ENFORCED` / `NOT VALIDATED` belong to `REFERENCES`)
          i++;
          commit(['NULL', 'HIDDEN'], 'column definition', 'NULL');
          continue;
        case 'DEFAULT':
          i++;
          if (eat('LOADABLE')) continue; // load_unit `DEFAULT LOADABLE`
          if (atEnd() || tx(i) === ',' || tx(i) === ')') missing('a value', 'column definition');
          expr(0);
          continue;
        case 'CONSTRAINT':
          if (!isNameTok(i + 1) || !['PRIMARY', 'UNIQUE', 'REFERENCES'].includes(up(i + 2))) return;
          i += 2;
          continue;
        case 'UNIQUE':
          i++;
          indexTypeOpt();
          continue;
        case 'PRIMARY':
          i++;
          commit(['KEY'], 'column definition');
          indexTypeOpt();
          continue;
        case 'REFERENCES':
          i++;
          references();
          continue;
        case 'GENERATED':
          if (next !== 'ALWAYS' && next !== 'BY') return;
          i++;
          if (eat('BY')) {
            commit(['DEFAULT'], 'column definition');
            commit(['AS'], 'column definition');
            commit(['IDENTITY'], 'column definition');
          } else {
            expect('ALWAYS');
            commit(['AS'], 'column definition');
            if (eat('ROW')) {
              if (!eat('START') && !eat('END')) throw BAIL;
              eat('COMMIT');
              continue;
            }
            if (!eat('IDENTITY')) {
              expr(0);
              continue;
            }
          }
          if (tx(i) === '(') skipGroup(); // sequence options
          continue;
        case 'AS': // calculated field
          i++;
          expr(0);
          continue;
        case 'MEMORY':
          if (next !== 'THRESHOLD') return;
          i += 2;
          if (!eat('NULL')) expr(5);
          continue;
        case 'ENABLE':
        case 'DISABLE':
          if (next !== 'SCHEMA') return;
          i += 2;
          commit(['FLEXIBILITY'], 'column definition');
          continue;
        case 'FUZZY':
          if (next !== 'SEARCH') return;
          i += 2;
          commit(['INDEX', 'MODE'], 'column definition');
          if (up(i - 1) === 'INDEX') onOff();
          else {
            if (!eat('NULL') && tok(i)?.type === 'string') i++;
          }
          continue;
        case 'PERSISTENT':
          if (next !== 'MEMORY') return;
          i += 2;
          commit(['ON', 'OFF', 'DEFAULT'], 'column definition');
          continue;
        case 'COMMENT':
        case 'CONFIGURATION':
          if (tok(i + 1)?.type !== 'string') return;
          i += 2;
          continue;
        case 'TOKEN':
          if (next !== 'SEPARATORS') return;
          i += 2;
          needString();
          continue;
        case 'COLUMN':
        case 'PAGE':
          if (next !== 'LOADABLE') return;
          i += 2;
          continue;
        case 'NUMA':
          if (next !== 'NODE') return;
          i += 2;
          if (!eat('NULL')) {
            if (tx(i) !== '(') throw BAIL;
            skipGroup();
          }
          eat('IMMEDIATE') || eat('DEFERRED');
          continue;
        case 'AUDIT':
          if (next !== 'READ' && next !== 'NONE') return;
          i += 2;
          continue;
        case 'LANGUAGE':
          if (next === 'COLUMN') {
            i += 2;
            nameTok();
          } else if (next === 'DETECTION' && tx(i + 2) === '(') {
            i += 2;
            skipGroup();
          } else return;
          continue;
        case 'MIME':
          if (next !== 'TYPE') return;
          i += 2;
          if (eat('COLUMN')) nameTok();
          else needString();
          continue;
        case 'ASYNC':
        case 'ASYNCHRONOUS':
          i++;
          if (eat('FLUSH')) {
            eat('QUEUE');
            for (;;) {
              if (eat('EVERY')) {
                expr(5);
                expect('MINUTES');
              } else if (eat('AFTER')) {
                expr(5);
                expect('DOCUMENTS');
              } else throw BAIL;
              if (!eat('OR')) break;
            }
          }
          continue;
        case 'PHRASE':
          if (next !== 'INDEX') return;
          i += 2;
          commit(['RATIO'], 'column definition');
          expr(5);
          continue;
        case 'SEARCH':
        case 'FAST':
        case 'TEXT':
          if (next !== (w === 'SEARCH' ? 'ONLY' : w === 'FAST' ? 'PREPROCESS' : 'ANALYSIS')) return;
          i += 2;
          onOff();
          continue;
        case 'CLIENTSIDE': // `CLIENTSIDE ENCRYPTION { [ON] WITH <key> [RANDOM | DETERMINISTIC] | OFF }`
          if (next !== 'ENCRYPTION') return;
          i += 2;
          if (eat('OFF')) continue;
          eat('ON');
          expect('WITH');
          targetName();
          eat('RANDOM') || eat('DETERMINISTIC');
          continue;
        default:
          return; // long tail, or the end of the column definition
      }
    }
  };

  /**
   * After a table element: `,`, `)`, or the end. A table constraint or `<name> <type>` here is a missing `,`
   * (`HANA-SYN-023`); a misspelled attribute keyword is `HANA-SYN-021`; anything else ends validation silently.
   */
  const elementEnd = (): void => {
    if (atEnd() || tx(i) === ',' || tx(i) === ')') return;
    if (tableConstraintAt(i)) missingComma('table constraint');
    if (columnDefAt(i) || (isNameTok(i) && isWord(i + 1, 'ALTER'))) missingComma('column');
    const t = tok(i)!;
    const w = up(i);
    if (t.type === 'word' && !KEYWORDS.has(w) && !RESERVED.has(w)) {
      // `PRIMARYKEY`, `NOTNULL`: two attribute words written as one
      const glued = [['PRIMARY', 'KEY'], ['NOT', 'NULL']].find(([a, b]) => w === a + b || w === `${a}_${b}`);
      const fix = glued ? glued.join(' ') : matchKeywordTypo(t.text, [...COLUMN_ATTRIBUTE_STARTERS].filter((x) => x.length >= 4));
      if (fix) throw new Stop({ ruleId: 'HANA-SYN-021', tokIdx: i, message: `Unknown keyword '${t.text}' in column definition. Did you mean '${fix}'?`, replaceWith: fix });
    }
    throw BAIL;
  };

  /** `DECIMAL(15 2)` (`i` at the `(` of a built-in type): two numbers without the `,` between them (`HANA-SYN-023`). */
  const typeArguments = (): void => {
    for (let k = i + 2; k < lim && tx(k) !== ')' && tx(k) !== '('; k++) {
      if (tok(k)?.type === 'number' && tok(k - 1)?.type === 'number') {
        throw new Stop({ ruleId: 'HANA-SYN-023', tokIdx: k, message: `Expected ',' before '${tx(k)}'.`, insertCommaAfter: k - 1 });
      }
    }
  };

  /** `<column_name> <data_type> [ARRAY] { <column_attribute> }`, or `<column_name> ALTER { <column_attribute> }` (ALTER TABLE). */
  const columnDefinition = (): void => {
    nameTok();
    if (eat('ALTER')) {
      columnAttributes();
      return;
    }
    // Any other word may be a type of another database (`HANA-SYN-046`); `(a, b) AS <query>` and `ALTER (<c> ALTER ...)` are long tail.
    if (!typeAt(i) && !(tok(i)?.type === 'word' && !COLUMN_ATTRIBUTE_STARTERS.has(up(i)) && !RESERVED.has(up(i)))) throw BAIL;
    // `a INTEGR`, `a CHR(10)`: a typo of a built-in type
    if (!typeAt(i)) {
      typeTypo(i, 'column definition');
      unknownTypes(i, 'column definition');
    }
    const type = i++;
    while (tx(i) === '.' && (tok(i + 1)?.type === 'word' || tok(i + 1)?.type === 'qident')) i += 2;
    // `VARCHAR()`: the length, precision or dimension of a built-in type is missing
    if (tx(i) === '(' && tx(i + 1) === ')' && TYPES.has(up(type))) {
      i++;
      emptyList('data type', `the size of '${up(type)}'`);
    }
    if (tx(i) === '(' && TYPES.has(up(type))) typeArguments();
    if (tx(i) === '(') skipGroup();
    eat('ARRAY');
    columnAttributes();
  };

  /**
   * `[CONSTRAINT <name>] { PRIMARY KEY [<index_type>] (cols) | UNIQUE [<index_type>] (cols)
   * | FOREIGN KEY (cols) <references_specification> | CHECK (<condition>) }`. `INDEX` / `PERIOD FOR` elements are long tail.
   */
  const tableConstraint = (): void => {
    if (eat('CONSTRAINT')) nameTok();
    if (eat('PRIMARY')) {
      commit(['KEY'], 'table constraint');
      indexTypeOpt();
      if (tx(i) !== '(') throw BAIL;
      columnList('column', { order: true });
    } else if (eat('UNIQUE')) {
      indexTypeOpt();
      if (tx(i) !== '(') throw BAIL;
      columnList('column', { order: true });
    } else if (eat('FOREIGN')) {
      commit(['KEY'], 'table constraint');
      if (tx(i) !== '(') throw BAIL;
      columnList('column');
      commit(['REFERENCES'], 'table constraint');
      references();
    } else if (eat('CHECK')) {
      if (tx(i) !== '(') throw BAIL;
      primary();
    } else {
      const from = i;
      while (!atEnd() && tx(i) !== ',' && tx(i) !== ')') {
        if (tx(i) === '(') skipGroup();
        else i++;
      }
      skippedFrom(from);
    }
  };

  /**
   * `( <table_element> {, <table_element>} )`, entered at `(`: column definitions and table constraints. An empty list
   * is `HANA-SYN-025` of `production`.
   */
  const tableElements = (production: string): void => {
    i++;
    if (tx(i) === ')') emptyList(production, 'column definition');
    for (;;) {
      const w = up(i);
      if (TABLE_CONSTRAINT_STARTERS.has(w) && (!typeAt(i + 1) || tableConstraintAt(i))) tableConstraint();
      else columnDefinition();
      elementEnd();
      if (eat(',')) continue;
      expect(')');
      return;
    }
  };

  /**
   * Table options after the element list are long tail. They are scanned up to the statement end, and only the
   * column lists of `[SUB]PARTITION BY { HASH | RANGE } ( ... )` (also after `,` in multi-level schemes) are validated.
   */
  const tableOptions = (): void => {
    let partitioning = false;
    while (!atEnd()) {
      if ((isWord(i, 'PARTITION') || isWord(i, 'SUBPARTITION')) && isWord(i + 1, 'BY')) {
        i += 2;
        partitioning = true;
        continue;
      }
      if (partitioning && (isWord(i, 'HASH') || isWord(i, 'RANGE')) && tx(i + 1) === '(') {
        i++;
        columnList('partitioning column', { partition: true });
        continue;
      }
      if (partitioning && isWord(i, 'PARTITIONS')) {
        i += 2; // `PARTITIONS <n>` or `PARTITIONS GET_NUM_SERVERS()`
        if (tx(i) === '(') skipGroup();
        continue;
      }
      if (partitioning && (isWord(i, 'ROUNDROBIN') || tx(i) === ',')) {
        i++;
        continue;
      }
      partitioning = false;
      const from = i;
      if (tx(i) === '(' || tx(i) === '[') skipGroup();
      else i++;
      skippedFrom(from);
    }
  };

  /** `<table_type> TABLE` starts at `k` (`COLUMN`, `ROW`, `HISTORY COLUMN`, `{ GLOBAL | LOCAL } TEMPORARY [COLUMN | ROW]`). */
  const tableTypeAt = (k: number): number => {
    let j = k;
    if (isWord(j, 'GLOBAL') || isWord(j, 'LOCAL')) {
      if (!isWord(j + 1, 'TEMPORARY')) return -1;
      j += 2;
      if (isWord(j, 'COLUMN') || isWord(j, 'ROW')) j++;
    } else if (isWord(j, 'HISTORY')) {
      if (!isWord(j + 1, 'COLUMN')) return -1;
      j += 2;
    } else if (isWord(j, 'COLUMN') || isWord(j, 'ROW')) j++;
    return isWord(j, 'TABLE') ? j : -1;
  };

  /**
   * `<table_type> TABLE <name> ( <table_element> {, ...} ) [WITH ASSOCIATIONS (...)] [<table options>]`, or
   * `... TABLE <name> ( <column_name> {, ...} ) [ADD ( <identity column> )] AS ...` (the subquery is long tail).
   */
  const table = (): void => {
    i = tableTypeAt(i) + 1;
    if (isWord(i, 'GROUP')) throw BAIL; // `CREATE TABLE GROUP <g>`: a table group, long tail
    // `TABLE IF NOT EXISTS <name>`: the data lake Relational Engine form, checked like `TABLE <name>`
    if (isWord(i, 'IF') && isWord(i + 1, 'NOT') && isWord(i + 2, 'EXISTS')) i += 3;
    const gap = objectNameGap('table definition', 'table name');
    // `CREATE TABLE (a INT)`: the element list is still checked
    if (gap && tx(i) === '(') afterGap(gap, () => tableBody());
    if (gap) throw new Stop(gap);
    targetName();
    if (isWord(i, 'AS') || isWord(i, 'LIKE')) throw BAIL;
    if (tx(i) !== '(') throw BAIL;
    tableBody();
  };

  /** The contents of a table after its name, entered at `(`: an element list, or a column name list and its query. */
  const tableBody = (): void => {
    if (isNameTok(i + 1) && (tx(i + 2) === ',' || tx(i + 2) === ')')) {
      columnList('column');
      if (!isWord(i, 'ADD') || tx(i + 1) !== '(') throw BAIL;
      i++;
      tableElements('table definition');
      throw BAIL;
    }
    tableElements('table definition');
    if (isWord(i, 'WITH') && isWord(i + 1, 'ASSOCIATIONS') && tx(i + 2) === '(') {
      i += 2;
      associations();
    }
    tableOptions();
  };

  /** `TYPE <name> AS TABLE ( <table_element> {, ...} ) [...]` (`.hdbtabletype`, `.hdbstructure`, `CREATE TYPE`). */
  const tableType = (): void => {
    i++;
    const gap = objectNameGap('type definition', 'type name');
    if (gap && isWord(i, 'AS')) {
      afterGap(gap, () => {
        i++;
        commit(['TABLE'], 'table type');
        if (tx(i) === '(') tableElements('type definition');
      });
    }
    if (gap) throw new Stop(gap);
    targetName();
    expect('AS');
    commit(['TABLE'], 'table type');
    if (tx(i) !== '(') throw BAIL;
    tableElements('type definition');
  };

  /**
   * `ALTER TABLE <name> { ADD ( <elements> ) | ALTER ( <elements> ) | DROP ( <columns> ) | ADD [CONSTRAINT <n>]
   * <table_constraint> | PARTITION BY ... }`. Other ALTER TABLE clauses are long tail.
   */
  const alterTable = (): void => {
    i += 2;
    if (isWord(i, 'GROUP')) throw BAIL; // `ALTER TABLE GROUP <g>`: a table group, long tail
    missingObjectName('ALTER TABLE statement', 'table name');
    targetName();
    if ((isWord(i, 'ADD') || isWord(i, 'ALTER')) && tx(i + 1) === '(') {
      i++;
      tableElements('ALTER TABLE statement');
    } else if (isWord(i, 'DROP') && tx(i + 1) === '(') {
      i++;
      columnList('column');
    } else if (isWord(i, 'ADD') && (isWord(i + 1, 'CONSTRAINT') || isWord(i + 1, 'PRIMARY') || isWord(i + 1, 'FOREIGN') || tableConstraintAt(i + 1))) {
      // `ADD PRIMARY (a)`: the table constraint misses its `KEY`
      i++;
      tableConstraint();
    } else if (isWord(i, 'ADD') && columnDefAt(i + 1)) {
      addWithoutParens();
    } else if (!(isWord(i, 'PARTITION') && isWord(i + 1, 'BY'))) throw BAIL;
    tableOptions();
  };

  /**
   * `ALTER TABLE <t> ADD <column> <type> ...`, entered at `ADD`: the column definitions are written without the
   * parentheses that `<add_columns_clause>` requires. When the definitions, separated by `,`, reach the statement end,
   * the QuickFix encloses them.
   */
  const addWithoutParens = (): never => {
    const add = i;
    let fixable = false;
    try {
      i++;
      for (;;) {
        columnDefinition();
        elementEnd();
        if (!eat(',')) break;
      }
      fixable = atEnd();
    } catch (e) {
      if (!(e instanceof Bail) && !(e instanceof Stop)) throw e;
    }
    throw new Stop({
      ruleId: 'HANA-SYN-025',
      tokIdx: add,
      message: `Incomplete ALTER TABLE statement: missing '(' after '${tx(add)}'.`,
      ...(fixable
        ? { fixes: [{ title: 'Enclose the column definitions in parentheses', from: [add + 1, 'start'], to: [add + 1, 'start'], text: '(', preferred: true, more: [{ from: [lim - 1, 'end'], to: [lim - 1, 'end'], text: ')' }] }] }
        : {}),
    });
  };

  /**
   * An index or statistics header ends at `k` - 1 and returns the index of its noun, or `-1`:
   * `[UNIQUE] [<index_type>] INDEX`, `FULLTEXT INDEX`, `FUZZY SEARCH INDEX`, `HASH INDEX`, `BLOCK RANGE INDEX`, `STATISTICS`.
   */
  const indexNounAt = (k: number): number => {
    let j = k;
    if (isWord(j, 'STATISTICS')) return j;
    if (isWord(j, 'FULLTEXT') || isWord(j, 'HASH')) j++;
    else if (isWord(j, 'FUZZY') && isWord(j + 1, 'SEARCH')) j += 2;
    else if (isWord(j, 'BLOCK') && isWord(j + 1, 'RANGE')) j += 2;
    else {
      if (isWord(j, 'UNIQUE')) j++;
      if (isWord(j, 'BTREE') || isWord(j, 'CPBTREE')) j++;
      else if (isWord(j, 'INVERTED')) j += 2;
    }
    return isWord(j, 'INDEX') ? j : -1;
  };

  /** `<index header> <name> ON <table> ( <column> [ASC | DESC] {, ...} ) [...]` and `STATISTICS [<name>] ON <table> [( <columns> )] [...]` */
  const indexOrStatistics = (): void => {
    i = indexNounAt(i);
    const statistics = isWord(i, 'STATISTICS');
    i++;
    if (statistics) {
      // the name of a statistics object is optional, so the `ON` after it is speculative
      if (!isWord(i, 'ON')) targetName();
      expect('ON');
    } else {
      const gap = objectNameGap('index definition', 'index name');
      // `CREATE INDEX ON t (a)`: the column list is still checked
      if (gap && isWord(i, 'ON')) {
        afterGap(gap, () => {
          i++;
          targetName();
          if (tx(i) === '(') columnList('index column', { order: true });
        });
      }
      if (gap) throw new Stop(gap);
      targetName();
      commit(['ON'], 'index definition');
    }
    targetName();
    if (tx(i) === '(') columnList(statistics ? 'column' : 'index column', { order: !statistics });
    else if (!statistics) {
      if (atEnd()) missing('column list', 'index definition');
      throw BAIL;
    }
    // Index and statistics options (`ASYNC`, `FAST PREPROCESS OFF`, `TYPE HISTOGRAM`, `ONLINE`, ...) are long tail.
  };

  /**
   * `DROP [PUBLIC] <noun> <name> ...`, entered at `DROP`: for a noun of catalog role `drop-name-noun`, the statement end
   * right after it misses the object name. Anything after the noun is long tail (`DROP TABLE GROUP <g>`, `DROP TABLE IF
   * EXISTS <t>` of data lake Relational Engine, drop options).
   */
  const dropStatement = (): void => {
    i++;
    eat('PUBLIC'); // `DROP PUBLIC SYNONYM <name>`
    if (!DROP_NAME_NOUNS.has(up(i))) throw BAIL;
    i++;
    if (atEnd()) throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i - 1, message: `Incomplete DROP statement: missing object name after '${shownAt(i - 1)}'.` });
    throw BAIL;
  };

  /**
   * `EXPORT INTO [<format>] <path> FROM <table, view or query> [WITH <options>]`, entered at `EXPORT` (`HANA-SYN-025` item
   * 10): `FROM` before the end, `;` or `WITH` lacks its source. The path, the format and the options are long tail, and so
   * is the binary `EXPORT <objects> AS ... INTO <path>`, which takes no `FROM`.
   */
  const exportInto = (): void => {
    if (!isWord(i + 1, 'INTO')) throw BAIL;
    for (let k = i + 2, depth = 0; k < lim; k++) {
      const x = tx(k);
      if (x === '(') depth++;
      else if (x === ')') depth--;
      else if (depth === 0 && isWord(k, 'FROM')) {
        if (k + 1 >= lim || tx(k + 1) === ';' || isWord(k + 1, 'WITH')) {
          throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: k, message: "Incomplete EXPORT statement: missing table, view or query after 'FROM'." });
        }
        break;
      }
    }
    throw BAIL;
  };

  /**
   * `GRANT | REVOKE <privileges> [ON <object>] TO | FROM <grantee> [...]`, entered at the verb (`HANA-SYN-023`,
   * `HANA-SYN-025` item 10). Checked:
   * - the privilege list before `ON` / `TO` / `FROM`: a privilege word that starts an object privilege (catalog role
   *   `object-privilege`) or `ALTER` / `DROP` / `CREATE` right after a complete object privilege, without `,`;
   * - an object privilege without `ON` before its object (`GRANT SELECT t TO r`); not `<privilege> ANY | PUBLIC ...`,
   *   the system privileges of data lake Relational Engine (`SELECT ANY TABLE`);
   * - `ON <object>` without `TO` / `FROM` (`ON t r`, a typo `TOO`); the object is a (qualified) name after the words of its
   *   kind (catalog role `grant-object-kind`: `SCHEMA s`, `REMOTE SOURCE rs`);
   * - `TO` / `FROM` without a grantee before the end, `WITH`, `GRANTED BY` or `USING`.
   * Roles and system privileges are names and phrases the parser does not check, nor `STRUCTURED PRIVILEGE` and
   * `USERGROUP OPERATOR`.
   */
  const grantOrRevoke = (verb: 'GRANT' | 'REVOKE'): void => {
    const to = verb === 'GRANT' ? 'TO' : 'FROM';
    const ctx = `${verb} statement`;
    let on = -1;
    let toIdx = -1;
    let end = lim;
    for (let k = i + 1, depth = 0; k < lim; k++) {
      const x = tx(k);
      if (x === '(') depth++;
      else if (x === ')') depth--;
      else if (depth > 0) continue;
      else if (toIdx < 0 && on < 0 && isWord(k, 'ON')) on = k;
      else if (toIdx < 0 && isWord(k, to)) toIdx = k;
      else if (isWord(k, 'WITH') || isWord(k, 'USING') || (isWord(k, 'GRANTED') && isWord(k + 1, 'BY'))) {
        end = k;
        break;
      }
    }
    const listEnd = on >= 0 ? on : toIdx >= 0 ? toIdx : end;
    const special = isWord(i + 1, 'STRUCTURED') || isWord(i + 1, 'USERGROUP');
    /** `k` is a word that starts an object privilege, or a privilege that `ALTER` / `DROP` / `CREATE` starts. */
    const privilegeStart = (k: number): boolean => OBJECT_PRIVILEGE_WORDS.has(up(k)) || isWord(k, 'ALTER') || isWord(k, 'DROP') || isWord(k, 'CREATE');
    /** `k` ends a complete object privilege (`SELECT`, `SELECT METADATA`, `DEBUG MODIFY`, `ALTER`, `DROP`). */
    const privilegeEnd = (k: number): boolean => OBJECT_PRIVILEGE_WORDS.has(up(k)) || isWord(k, 'ALTER') || isWord(k, 'DROP') || isWord(k, 'METADATA') || isWord(k, 'MODIFY');
    if (!special) {
      for (let k = i + 2, depth = 0; k < listEnd; k++) {
        const x = tx(k);
        if (x === '(') depth++;
        else if (x === ')') depth--;
        else if (depth === 0 && privilegeStart(k) && privilegeEnd(k - 1)) {
          throw new Stop({ ruleId: 'HANA-SYN-023', tokIdx: k, message: `Expected ',' before privilege '${tx(k)}'.`, insertCommaAfter: k - 1 });
        }
      }
    }
    // The grantee after `TO` / `FROM`
    const grantee = (): void => {
      if (toIdx >= 0 && toIdx + 1 >= end) {
        throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: toIdx, message: `Incomplete ${ctx}: missing grantee after '${tx(toIdx)}'.` });
      }
    };
    if (on < 0) {
      if (toIdx < 0) throw BAIL;
      if (special) {
        grantee();
        throw BAIL;
      }
      // The last item of the list: an object privilege and the object after it, without `ON`
      let first = toIdx - 1;
      for (let depth = 0; first > i + 1; first--) {
        const x = tx(first - 1);
        if (x === ')') depth++;
        else if (x === '(') depth--;
        else if (depth === 0 && x === ',') break;
      }
      if (OBJECT_PRIVILEGE_WORDS.has(up(first)) && !isWord(first + 1, 'ANY') && !isWord(first + 1, 'PUBLIC') && tx(first + 1) !== '(') {
        let obj = first + 1;
        while (isWord(obj, 'METADATA') || isWord(obj, 'CDS') || isWord(obj, 'MODIFY')) obj++;
        if (obj === toIdx) {
          throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: obj - 1, message: `Incomplete ${ctx}: missing 'ON <object>' after '${tx(obj - 1)}'.`, checkedTo: end - 1 });
        }
        let k = obj;
        if (isNameTok(k)) {
          k++;
          while (tx(k) === '.' && isNameTok(k + 1)) k += 2;
        }
        if (k === toIdx) {
          throw new Stop({
            ruleId: 'HANA-SYN-025',
            tokIdx: obj,
            message: `Incomplete ${ctx}: missing 'ON' before '${tx(obj)}'.`,
            fixes: [{ title: "Insert 'ON'", from: [obj, 'start'], to: [obj, 'start'], text: 'ON ', preferred: true }],
            checkedTo: end - 1,
          });
        }
      }
      grantee();
      throw BAIL;
    }
    if (toIdx >= 0) {
      grantee();
      throw BAIL;
    }
    let k = on + 1;
    while (GRANT_OBJECT_KIND_WORDS.has(up(k)) && isNameTok(k + 1)) k++;
    if (!isNameTok(k)) throw BAIL;
    k++;
    while (tx(k) === '.' && isNameTok(k + 1)) k += 2;
    const object = k - 1;
    if (k === end) throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: object, message: `Incomplete ${ctx}: missing '${to} <grantee>' after '${tx(object)}'.` });
    // `ON t r`: the grantee follows the object without `TO` / `FROM`
    if (isNameTok(k) && k + 1 === end) {
      throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: object, message: `Incomplete ${ctx}: missing '${to}' after '${tx(object)}'.`, insert: { afterTok: object, text: ` ${to}` } });
    }
    // `ON t TOO r`: a typo of `TO` / `FROM` before the grantee
    if (isNameTok(k + 1) && k + 2 === end) slotTypo(k, [to], `after the ${verb} object`);
    throw BAIL;
  };

  /**
   * `GRAPH WORKSPACE <name> EDGE TABLE <t> SOURCE [COLUMN] <columns> [REFERENCES <t>] TARGET [COLUMN] <columns> ...
   * KEY [COLUMN] <columns> [LABEL '...'] VERTEX TABLE <t> KEY [COLUMN] <columns> [...]` (§4.4). The clauses are read in
   * any order; each `<columns>` list is `<name> {, <name>}`.
   */
  const graphWorkspace = (): void => {
    i += 2;
    targetName();
    if (!isWord(i, 'EDGE') && !isWord(i, 'VERTEX')) throw BAIL; // ADJACENCY INDEX / COLLECTION forms
    while (!atEnd()) {
      if ((eat('EDGE') || eat('VERTEX')) && eat('TABLE')) targetName();
      else if (eat('SOURCE') || eat('TARGET') || eat('KEY')) {
        eat('COLUMN');
        for (;;) {
          nameTok();
          if (eat(',')) continue;
          if (isNameTok(i) && !(tok(i)?.type === 'word' && GRAPH_WORKSPACE_CLAUSES.has(up(i)))) missingComma('column');
          break;
        }
      } else if (eat('REFERENCES')) targetName();
      else if (eat('LABEL')) needString();
      else return; // cache options, ... (long tail)
    }
  };

  /**
   * `OVER ( [<window_name>] [PARTITION BY <expr> {, <expr>}] [ORDER BY <expr> [ASC | DESC] [NULLS FIRST | LAST] {, ...}]
   * [<window_frame_clause>] )`, entered at `(`. Two adjacent `PARTITION BY` / `ORDER BY` items are `HANA-SYN-023`. A
   * frame clause, `SERIES (...)` or anything else is skipped silently.
   */
  const windowSpec = (): void => {
    const open = i;
    try {
      i++;
      if (isNameTok(i) && !isWord(i, 'PARTITION') && !isWord(i, 'ORDER') && tok(i)?.type === 'word' && (isWord(i + 1, 'PARTITION') || isWord(i + 1, 'ORDER') || tx(i + 1) === ')')) i++;
      for (const clause of ['PARTITION', 'ORDER']) {
        if (!isWord(i, clause) || !isWord(i + 1, 'BY')) continue;
        i += 2;
        needOperand(i - 2, `${clause} BY clause`, clause === 'ORDER' ? 'sort expression' : 'partition expression', i - 1);
        for (;;) {
          expr(0);
          if (clause === 'ORDER') {
            if (eat('ASC') || eat('DESC')) repeatedModifier(['ASC', 'DESC']);
            if (eat('NULLS') && !eat('FIRST') && !eat('LAST')) throw BAIL;
          }
          if (eat(',')) continue;
          if (isWord(i, 'ROWS') || isWord(i, 'RANGE') || isWord(i, 'GROUPS')) throw BAIL; // window frame: long tail
          const t = tok(i);
          if (t && (t.type === 'qident' || t.type === 'number' || t.type === 'string' || t.type === 'var' || (t.type === 'word' && isNameTok(i) && !NON_ALIAS.has(up(i)) && !KEYWORDS.has(up(i))))) {
            missingComma(`${clause} BY item`);
          }
          break;
        }
      }
      expect(')');
    } catch (e) {
      if (e instanceof Stop) throw e;
      if (!(e instanceof Bail)) throw e;
      i = open;
      skipGroup();
    }
  };

  // ---- user groups and EXPLAIN PLAN (sql-sqlscript.md §4.13) --------------------------------------------------
  /** `'<value>' | ( '<value>' {, '<value>'} )` of a connect restriction condition (`IP`, `APPLICATION`, `AUTHENTICATION`). */
  const stringList = (what: string): void => {
    if (tok(i)?.type === 'string') {
      i++;
      return;
    }
    if (tx(i) !== '(') throw BAIL;
    i++;
    for (;;) {
      needString();
      if (eat(',')) continue;
      if (eat(')')) return;
      if (tok(i)?.type === 'string') missingComma(what);
      throw BAIL;
    }
  };

  /**
   * `<restriction> | ( <restriction> {, <restriction>} )` with `<restriction> ::= <name> [AUTHENTICATION <list>]
   * [IP <list>] [APPLICATION [ALLOW | DENY] <list>]`.
   */
  const connectRestrictions = (): void => {
    const one = (): void => {
      nameTok();
      let conditions = 0;
      for (;;) {
        if (eat('AUTHENTICATION')) stringList('authentication method');
        else if (eat('IP')) stringList('IP address');
        else if (eat('APPLICATION')) {
          eat('ALLOW') || eat('DENY');
          stringList('application name');
        } else break;
        conditions++;
      }
      if (conditions === 0) throw BAIL;
    };
    if (tx(i) !== '(') {
      one();
      return;
    }
    i++;
    for (;;) {
      one();
      if (eat(',')) continue;
      if (eat(')')) return;
      if (isNameTok(i) && !isWord(i, 'AUTHENTICATION') && !isWord(i, 'IP') && !isWord(i, 'APPLICATION')) missingComma('connect restriction');
      throw BAIL;
    }
  };

  /**
   * `{CREATE | ALTER} USERGROUP <name> { NO GRANT TO CREATOR | SET PARAMETER '<k>' = '<v>' {, ...} | CLEAR PARAMETER ...
   * | {ENABLE | DISABLE} PARAMETER SET '<set>' | {ENABLE | DISABLE} CLIENT CONNECT | {ENABLE | DISABLE} USER ADMIN
   * | {ENABLE | DISABLE} CONNECT RESTRICTION {<names> | ALL} | DROP CONNECT RESTRICTION {<names> | ALL}
   * | [ADD | ALTER] CONNECT RESTRICTION <restrictions> }`, entered at `USERGROUP`.
   */
  const usergroup = (): void => {
    i++;
    nameTok();
    const follow = [...USERGROUP_CLAUSES, ';', ...BLOCK_STOPS];
    const names = (): void => {
      if (eat('ALL')) return;
      for (;;) {
        nameTok();
        if (!eat(',')) return;
      }
    };
    while (!atEnd()) {
      if (eat('NO')) {
        commit(['GRANT'], 'user group');
        commit(['TO'], 'user group');
        commit(['CREATOR'], 'user group');
      } else if (eat('SET')) {
        commit(['PARAMETER'], 'user group');
        for (;;) {
          needString();
          expect('=');
          needString();
          if (!eat(',')) break;
        }
      } else if (eat('CLEAR')) {
        commit(['PARAMETER'], 'user group');
        for (;;) {
          if (tok(i)?.type === 'string') i++;
          else nameTok();
          if (!eat(',')) break;
        }
      } else if (eat('ENABLE') || eat('DISABLE')) {
        // a closed choice; `ENABLE RESTRICTION ...` lacks only `CONNECT`
        commit(isWord(i, 'RESTRICTION') ? ['CONNECT'] : ['PARAMETER', 'CLIENT', 'USER', 'CONNECT'], 'user group');
        const w = up(i - 1);
        if (w === 'PARAMETER') {
          commit(['SET'], 'user group');
          needString();
        } else if (w === 'CLIENT') commit(['CONNECT'], 'user group');
        else if (w === 'USER') commit(['ADMIN'], 'user group'); // [XSC] [XSA] (2.0)
        else {
          commit(['RESTRICTION'], 'user group');
          names();
        }
      } else if (eat('DROP')) {
        commit(['CONNECT'], 'user group');
        commit(['RESTRICTION'], 'user group');
        names();
      } else if (eat('ADD') || eat('ALTER') || isWord(i, 'CONNECT')) {
        commit(['CONNECT'], 'user group');
        commit(['RESTRICTION'], 'user group');
        connectRestrictions();
      } else {
        boundary(follow, 'user group clause', false);
        throw BAIL;
      }
      boundary(follow, 'user group clause', false);
    }
  };

  /**
   * `EXPLAIN [RECOMPILED] PLAN [SET STATEMENT_NAME = '<name>'] FOR { <statement> | SQL PLAN CACHE ENTRY <id> [VARIANT <id>] }`,
   * entered at `EXPLAIN`. The explained statement is parsed like any other statement.
   */
  const explainPlan = (scope: StatementScope): void => {
    const ctx = 'EXPLAIN PLAN statement';
    i++;
    // `RECOMPILED` and `SET` are optional: a typo of one is no missing `PLAN` / `FOR`
    if (!eat('RECOMPILED')) slotTypo(i, ['RECOMPILED'], `after '${tx(i - 1)}'`);
    commit(['PLAN'], ctx);
    if (!eat('SET')) slotTypo(i, ['SET'], `after '${tx(i - 1)}'`);
    else {
      commit(['STATEMENT_NAME'], ctx);
      commit(['='], ctx);
      if (tok(i)?.type !== 'string') throw BAIL;
      i++;
    }
    // committed after `PLAN` and after the statement name string alike: only `FOR` follows
    commit(['FOR'], ctx);
    if (isWord(i, 'SQL') && isWord(i + 1, 'PLAN')) {
      i += 2;
      commit(['CACHE'], 'EXPLAIN PLAN statement');
      commit(['ENTRY'], 'EXPLAIN PLAN statement');
      expr(5);
      if (eat('VARIANT')) expr(5);
      finish('SQL plan cache entry');
      return;
    }
    statement(scope);
  };

  // ---- headerless structured filters and remote table replicas (sql-sqlscript.md §4.11) ------------------------
  /** `HANA-SYN-025` on the last consumed token: a required clause is missing after it. */
  const missing = (what: string, context: string): never => {
    throw new Stop({ ruleId: 'HANA-SYN-025', tokIdx: i - 1, message: `Incomplete ${context}: missing ${what} after '${tx(i - 1)}'.` });
  };
  /**
   * Requires `tok(i)` to be one of `follow`. At the statement end, or at a keyword of a later clause in
   * `later`, the clause is missing from `production` (`HANA-SYN-025`); anything else goes through
   * {@link boundary} with `after` as its context.
   */
  const need = (follow: readonly string[], what: string, production: string, after: string, later: readonly string[]): void => {
    if (atEnd() || (later.includes(up(i)) && !follow.includes(up(i)))) missing(what, production);
    boundary(follow, after, false);
    if (!follow.includes(up(i)) && !follow.includes(tx(i))) throw BAIL;
  };
  /** A name is required at `i` (a reserved word or the statement end means it is missing). */
  const needName = (what: string, context: string): void => {
    if (atEnd() || (tok(i)?.type === 'word' && RESERVED.has(up(i)))) missing(what, context);
    targetName();
  };

  /** Clause words of a structured filter in order (`ON`, `ESCAPE`, `LIKE`, `NOT`, `WHERE`, `CONDITION`). */
  const FILTER_CLAUSES = STRUCTURED_FILTER_CLAUSES;
  const FILTER_CLAUSES_FROM_NOT = FILTER_CLAUSES.slice(FILTER_CLAUSES.indexOf('NOT'));
  const FILTER_CONDITION_WORDS = FILTER_CLAUSES.slice(FILTER_CLAUSES.indexOf('WHERE'));
  const FILTER_CONDITION = "'WHERE <condition>' or 'CONDITION PROVIDER <procedure>'";

  /** `<wildcard_object> {, <wildcard_object>}` after `LIKE` / `NOT LIKE`: schema-local, double-quoted names. */
  const wildcardList = (keyword: string): void => {
    const ctx = 'structured filter';
    for (;;) {
      const t = tok(i);
      if (!t || (t.type === 'word' && RESERVED.has(up(i)))) missing(`an object name pattern`, ctx);
      if (t!.type === 'string') {
        throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i, message: `Unexpected '${t!.text}' in ${keyword} list; expected a double-quoted object name pattern.` });
      }
      if (t!.type !== 'qident' && t!.type !== 'word') throw BAIL;
      i++;
      if (tx(i) === '.') {
        throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i, message: `Unexpected '.' in ${keyword} list; a wildcard object name is schema-local.` });
      }
      if (!eat(',')) return;
    }
  };

  /**
   * `STRUCTURED FILTER <name> FOR SELECT [ON <object> {, <object>}]
   *  [[ESCAPE '<char>'] LIKE <wildcard> {, ...} [NOT LIKE <wildcard> {, ...}]]
   *  (WHERE <condition> | CONDITION PROVIDER <procedure>)`, entered at `STRUCTURED`. The wildcard clauses are
   * `[HDI]` plug-in syntax; `CREATE STRUCTURED FILTER` `[CLOUD]` uses the same production.
   */
  const structuredFilter = (): void => {
    const ctx = 'structured filter';
    i += 2;
    needName('a filter name', ctx);
    need(['FOR'], "'FOR SELECT'", ctx, 'structured filter name', FILTER_CLAUSES);
    i++;
    need(['SELECT'], "'SELECT'", ctx, "'FOR'", FILTER_CLAUSES);
    i++;
    let after = "'FOR SELECT'";
    if (eat('ON')) {
      for (;;) {
        needName('an object name', ctx);
        if (!eat(',')) break;
      }
      after = 'structured filter object';
    }
    if (eat('ESCAPE')) {
      if (atEnd() || tok(i)?.type === 'word') missing('an escape character string', ctx);
      if (tok(i)?.type !== 'string') {
        throw new Stop({ ruleId: 'HANA-SYN-042', tokIdx: i, message: `Unexpected '${tx(i)}' after 'ESCAPE'; expected a single-character string.` });
      }
      i++;
      need(['LIKE'], "a 'LIKE' list", ctx, "'ESCAPE' character", FILTER_CLAUSES_FROM_NOT);
    }
    if (eat('LIKE')) {
      wildcardList('LIKE');
      after = "'LIKE' list";
      if (isWord(i, 'NOT') && isWord(i + 1, 'LIKE')) {
        i += 2;
        wildcardList('NOT LIKE');
        after = "'NOT LIKE' list";
      }
    } else if (isWord(i, 'NOT') && isWord(i + 1, 'LIKE')) {
      throw new Stop({
        ruleId: 'HANA-SYN-042',
        tokIdx: i,
        endTokIdx: i + 1,
        message: "'NOT LIKE' requires a preceding 'LIKE' list in a structured filter.",
      });
    }
    need(FILTER_CONDITION_WORDS, FILTER_CONDITION, ctx, after, []);
    if (eat('WHERE')) {
      if (atEnd()) missing('a filter condition', ctx);
      condition();
      finish('structured filter condition', 'cond');
      return;
    }
    i++;
    need(['PROVIDER'], "'PROVIDER'", ctx, "'CONDITION'", []);
    i++;
    needName('a condition provider procedure name', ctx);
    finish('condition provider procedure');
  };

  /** `REMOTE TABLE REPLICA <target_table> ON <virtual_table>`, entered at `REMOTE` (plug-in syntax, `[HDI]` `[CLOUD]`). */
  const remoteTableReplica = (): void => {
    const ctx = 'remote table replica';
    i += 3;
    needName('a target table name', ctx);
    need(['ON'], "'ON <virtual_table>'", ctx, 'remote table replica target', []);
    i++;
    needName('a virtual table name', ctx);
    finish('virtual table name');
  };

  /**
   * `SEQUENCE <name> [<option> {[,] <option>}] [RESET BY <subquery>]` (`syntax-rules.md`, `HANA-SYN-042` *Sequences*).
   * Every option keyword commits to its continuation, so a missing word or value is `HANA-SYN-025`.
   */
  const sequence = (): void => {
    const ctx = 'sequence';
    expect('SEQUENCE');
    missingObjectName(ctx, 'sequence name');
    targetName();
    const OPTIONS = ['START', 'INCREMENT', 'MAXVALUE', 'MINVALUE', 'NO', 'CYCLE', 'CACHE', 'RESET', 'RESTART', ',', ';', ...BLOCK_STOPS];
    /** An option value: the end, `,` or the next option keyword means it is missing. */
    const value = (what: string): void => {
      if (atEnd() || OPTIONS.includes(up(i) || tx(i))) missing(what, ctx);
      expr(5);
    };
    while (!atEnd()) {
      if (eat('START') || eat('RESTART')) {
        const kind = up(i - 1) === 'START' ? 'a start value' : 'a restart value';
        commit(['WITH'], ctx);
        value(kind);
      } else if (eat('INCREMENT')) {
        commit(['BY'], ctx);
        value('an increment value');
      } else if (eat('MAXVALUE') || eat('MINVALUE') || eat('CACHE')) {
        const w = up(i - 1);
        value(w === 'CACHE' ? 'a cache size' : w === 'MAXVALUE' ? 'a maximum value' : 'a minimum value');
      } else if (eat('NO')) {
        commit(['MAXVALUE', 'MINVALUE', 'CYCLE', 'CACHE'], ctx);
      } else if (eat('CYCLE')) {
        /* flag */
      } else if (eat('RESET')) {
        commit(['BY'], ctx);
        if (atEnd() || tx(i) === ';') missing('a subquery', ctx);
        query(false);
        finish('RESET BY subquery');
        return;
      } else {
        boundary(OPTIONS, 'sequence option', false);
        throw BAIL;
      }
      // `<option>, <option>`: the options may be separated by commas
      if (tx(i) === ',') {
        if (!tok(i + 1) || tx(i + 1) === ';') trailingComma(i);
        i++;
      }
    }
  };

  /** Index of the `)` that closes the `(` at `open`, or the last token before `end` when it is not closed there. */
  const groupEnd = (open: number, end: number): number => {
    let depth = 0;
    for (let k = open; k < end; k++) {
      if (T[k].text === '(') depth++;
      else if (T[k].text === ')' && --depth === 0) return k;
    }
    return end - 1;
  };

  /**
   * Checks the clause list of every regular expression call in `[start, end)` that the statement's parse did not
   * reach: in a statement without a consumer, after a bail, in a group skipped without checking, or after the issue
   * the statement reported (its last token `stopTok`, else -1). The call's parentheses hold its own syntax, so its
   * issue is no cascade: it is recorded like a recovered issue (`soft`).
   */
  const regexprSweep = (start: number, end: number, stopTok: number): void => {
    const keep = skipped;
    for (let k = start; k + 1 < end; k++) {
      if (T[k].type !== 'word' || T[k + 1].text !== '(' || !REGEXPR_CLAUSE_CALLS.has(T[k].text.toUpperCase()) || regexprChecked.has(k + 1)) continue;
      lim = end;
      i = k + 1;
      callName = '';
      cmpSeen = false;
      try {
        callArgs();
      } catch (e) {
        if (e instanceof Stop) {
          if (e.issue.tokIdx !== stopTok) soft.push(e.issue);
        } else if (!(e instanceof Bail)) throw e;
      }
    }
    skipped = keep;
  };

  const run = (start: number, end: number, scope: StatementScope | 'condition', body: () => void, handlerBody = false): void => {
    if (end <= start) return;
    // A statement with a diagnostic is still parsed for its recovered hierarchy-call issues, but its boundary
    // error is dropped: it is likely a cascade of the existing diagnostic.
    const prior = hasDiagnosticIn(start, end);
    priorDiagnostic = prior;
    lim = end;
    i = start;
    soft = [];
    skipped = [];
    nested = [];
    regexprChecked = new Set();
    stmtStart = start;
    blockScope = scope === 'block';
    topScope = scope === 'top';
    cmpSeen = false;
    let kind: StatementOutcome['kind'] = 'ok';
    let stopTok = end - 1;
    try {
      body();
      // A production that returned early (index options, ...) did not check the rest of the statement.
      const tail = i;
      i = end;
      skippedFrom(tail);
    } catch (e) {
      if (e instanceof Stop) {
        kind = 'stop';
        stopTok = Math.max(e.issue.tokIdx, e.issue.endTokIdx ?? e.issue.tokIdx, e.issue.checkedTo ?? e.issue.tokIdx);
        // A misspelled keyword before `(` (`CONNECT RESTRICTON (r1 IP ...)`): the group belongs to the clause it
        // misspells, so the comma and operator heuristics inside it would report a cascade.
        if (e.issue.ruleId === 'HANA-SYN-021' && T[stopTok + 1]?.text === '(') stopTok = groupEnd(stopTok + 1, end);
        if (!prior) report(e.issue);
      } else if (e instanceof Bail) kind = 'bail';
      else throw e;
    }
    regexprSweep(start, end, kind === 'stop' ? stopTok : -1);
    for (const issue of soft) if (!hasDiagnosticIn(issue.tokIdx, issue.tokIdx + 1)) report(issue);
    onOutcome?.({ start, end, kind, stopTok, prior, handlerBody, skipped, nested });
  };

  return {
    onPart: ({ kind, start, end }) => {
      // `END <word>;`: the walker reads the word as a label. After an `SQL FUNCTION` it is an alias or a clause word
      if (kind === 'block') blockEnds.set(start, T[end - 1].text.toUpperCase() === 'END' ? end : end - 1);
    },
    checkStatement: (start, end, scope, handlerBody) => run(start, end, scope, () => statement(scope), handlerBody),
    // `[DECLARE] CURSOR <c> [(<params>)] FOR <query>` between a routine header's `AS` and `BEGIN`
    checkHeaderCursor: (start, end) =>
      run(start, end, 'block', () => {
        eat('DECLARE');
        if (!eat('CURSOR') || !isNameTok(i)) throw BAIL;
        i++;
        cursorTail();
      }),
    missingKeyword: (start, end, keyword, production) => {
      let body = -1;
      run(start, end, 'condition', () => {
        condition();
        if (i === start) throw BAIL;
        body = i;
        const last = i - 1;
        throw new Stop({
          ruleId: 'HANA-SYN-025',
          tokIdx: last,
          message: `Incomplete ${production}: missing '${keyword}' after '${tx(last)}'.`,
          insert: { afterTok: last, text: ` ${keyword}` },
          checkedTo: Math.min(i, end - 1),
        });
      });
      return body;
    },
    checkCondition: (start, end, keyword) =>
      run(start, end, 'condition', () => {
        condition();
        boundary(['AND', 'OR', keyword], `${keyword === 'DO' ? 'WHILE' : 'IF'} condition`, false, 'cond');
      }),
    checkRangeBound: (start, end) =>
      run(start, end, 'condition', () => {
        condition();
        // The `..` / `DO` after the bound is there, so a word before it is an operand, not a misspelled `DO`
        operandAfterExpr('expr');
        boundary([T[end].text.toUpperCase()], 'FOR range bound', false);
      }),
  };
}
