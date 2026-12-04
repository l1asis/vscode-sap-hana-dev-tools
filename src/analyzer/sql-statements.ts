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
import { RESERVED } from '../formatter/keywords';
import { type Token } from '../formatter/tokenizer';
import { parseRoutineHeader } from './sql-header';
import { isTableVariableColumnList } from './sql-lexical';
import { matchKeywordTypo, suggestSlotKeyword } from './typo';
import { type AnalyzerDiagnostic, type CodeFixSuggestion } from './types';
import {
  CASE_BODY_STOPS,
  COMPOUND_BOUNDARY_PREV_WORDS,
  END_SUFFIXES,
  HEADER_WORDS,
  IF_BODY_STOPS,
  LIBRARY_MEMBER_STARTERS,
  SQLSCRIPT_STATEMENT_STARTERS,
  SQL_STATEMENT_STARTERS,
  STMT_BLOCK_END_STOP_PREV_WORDS,
} from './keyword-sets';
export { SQL_STATEMENT_STARTERS, SQLSCRIPT_STATEMENT_STARTERS } from './keyword-sets';

/** `BEGIN <modifier>` pairs (`BEGIN AUTONOMOUS TRANSACTION`): part of the block header, not a statement. */
export const BLOCK_MODIFIERS: ReadonlyArray<readonly [string, string]> = [
  ['SEQUENTIAL', 'EXECUTION'],
  ['PARALLEL', 'EXECUTION'],
  ['AUTONOMOUS', 'TRANSACTION'],
];

export type StatementScope = 'top' | 'block' | 'library';

export interface StatementWalkerHooks {
  /**
   * Validates one simple statement. `start` is its first token (after prefixes, already validated as a
   * starter) and `end` the index of its terminating `;`, of the stop token that ends it, or EOF. The walker
   * owns statement extents; hooks only inspect `[start, end)`. `handlerBody`: the statement is the action of a
   * `DECLARE EXIT | CONTINUE HANDLER FOR <condition>` header, which no `;` separates from it.
   */
  readonly checkStatement?: (start: number, end: number, scope: StatementScope, handlerBody: boolean) => void;
  /** Validates an `IF` / `ELSEIF` / `WHILE` condition spanning `[start, end)`; `tokens[end]` is `THEN` / `DO`. */
  readonly checkCondition?: (start: number, end: number, keyword: string) => void;
}

export interface SqlStatementOptions {
  readonly languageId: string;
  readonly codeTokens: readonly Token[];
  readonly baseOffset: number;
  /** Validate top-level starters (`false` for headerless HDI artifacts whose root is checked by HANA-SYN-004). */
  readonly validateTopLevel: boolean;
  /** Extra valid top-level starters (headerless roots in `.hdbmigrationtable`). */
  readonly extraTopStarters?: ReadonlySet<string>;
  /** Offsets (relative to the section) whose diagnostics must not be duplicated or that are already broken. */
  readonly isBlocked: (tok: Token) => boolean;
  readonly diagnostics: AnalyzerDiagnostic[];
  readonly hooks?: StatementWalkerHooks;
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
  if (t.type === 'word' && /^[^:]+:[^:]+$/.test(t.text) && tokens[i + 1]?.text === '(') return true;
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
function variableKey(t: Token): string {
  if (t.type === 'var') return t.text.slice(1).toUpperCase();
  if (t.type === 'qident') return t.text.slice(1, -1);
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
 * `'query'` for a common table expression (`WITH c [(<columns>)] AS (`), which belongs to a preceding statement
 * the way a `SELECT` does, and `null` for a clause (`WITH HINT (...)`, `WITH PARAMETERS (...)`).
 */
export function withStart(tokens: readonly Token[], i: number): 'statement' | 'query' | null {
  const up = (k: number): string => (tokens[k]?.type === 'word' ? tokens[k].text.toUpperCase() : '');
  if (up(i) !== 'WITH') return null;
  if (up(i + 1) === 'SQL' && up(i + 2) === 'STATISTICS') return 'statement';
  if (!isNameToken(tokens[i + 1])) return null;
  let k = i + 2;
  if (tokens[k]?.text === '(') {
    for (let depth = 0; k < tokens.length; k++) {
      if (tokens[k].text === '(') depth++;
      else if (tokens[k].text === ')' && --depth === 0) break;
    }
    k++;
  }
  return up(k) === 'AS' && tokens[k + 1]?.text === '(' ? 'query' : null;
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
 * True when the word `targetWord` (`THEN`, `DO`) follows `tokens[startIdx - 1]` at parenthesis depth 0 before the
 * statement ends at `;`, `BEGIN` or `END`.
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
      }
    }
  }
  return false;
}

/**
 * `tokens[k]` ends a SQLScript pragma `@name` or `@name(...)`, which prefixes the next statement and is not
 * itself a statement: no `;` follows it (`HANA-SYN-025`).
 */
function endsPragma(tokens: readonly Token[], k: number): boolean {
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
 * `block-end-stop-prev`, pragma or handler header: the statement on the previous line is not continued. A statement
 * starter here begins a new statement, and the `;` before it is missing (`HANA-SYN-025` item 2a).
 */
export function startsLineAfterOpenStatement(tokens: readonly Token[], i: number): boolean {
  const tok = tokens[i];
  const prev = tokens[i - 1];
  if (!tok || !prev || tok.nlBefore === 0 || prev.type === 'op') return false;
  const prevUp = prev.type === 'word' ? prev.text.toUpperCase() : prev.text;
  return !CONTINUES_ON_NEXT_LINE.has(prevUp) && !endsPragma(tokens, i - 1) && !startsHandlerAction(tokens, i);
}

/**
 * `tokens[i]` opens a compound statement (`IF ... THEN`, `WHILE ... DO`, `FOR ... DO`, `LOOP`) on a line after a
 * statement whose `;` is missing (`HANA-SYN-025` item 2a). The block trackers open its block as after a `;`, so the
 * one missing `;` is not also reported at the statement's `END <kind>` (`HANA-SYN-020`) or inside its body
 * (`HANA-SYN-029`). The caller checks that `tokens[i]` lies in a block's statement list at parenthesis depth 0.
 */
export function opensCompoundAfterMissingSemicolon(tokens: readonly Token[], i: number): boolean {
  const tok = tokens[i];
  if (tok?.type !== 'word' || !startsLineAfterOpenStatement(tokens, i)) return false;
  const prev = tokens[i - 1];
  const prevUp = prev.type === 'word' ? prev.text.toUpperCase() : '';
  if (prevUp === 'END') return false;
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
 * Walks every statement of a SQL section and reports invalid statement starters (`HANA-SYN-041`, or
 * `HANA-SYN-021` with a QuickFix when the starter is a typo of a valid keyword for the scope).
 */
export function checkSqlStatements(opts: SqlStatementOptions): void {
  const { codeTokens: T, baseOffset, diagnostics, isBlocked, hooks } = opts;
  const n = T.length;
  const up = (i: number): string => (T[i]?.type === 'word' ? T[i].text.toUpperCase() : '');
  const text = (i: number): string => T[i]?.text ?? '';
  const existingStarts = new Set(diagnostics.map((d) => d.start));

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

  /** Skips `@pragma(...)`, `#[INLINE]`-style hints, and `label:` prefixes. */
  const skipPrefixes = (i: number): number => {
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
      if (T[i]?.type === 'word' && text(i + 1) === ':' && T[i + 1]?.type === 'punct') {
        i += 2; // `label:`
        continue;
      }
      if (T[i]?.type === 'word' && T[i + 1]?.type === 'var' && !T[i + 1].wsBefore) {
        const lbl = T[i + 1].text.slice(1).toUpperCase(); // `label:FOR` tokenized as word + var
        if (lbl === 'FOR' || lbl === 'WHILE' || lbl === 'LOOP' || lbl === 'BEGIN') return i + 1;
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

  /**
   * Scans from `i` to the end of a simple statement: the `;` (returned index) or a stop word / `BEGIN`
   * (returned index, not consumed) at parenthesis depth 0 outside `CASE ... END` expressions. In a block
   * (`inBlock`), a compound statement on a later line ends it too: its `;` is missing (`HANA-SYN-025` item 2a,
   * reported by the token heuristic), and the compound statement is walked as the next statement.
   */
  const scanToEnd = (i: number, stops: ReadonlySet<string>, inBlock: boolean): number => {
    let depth = 0;
    let caseDepth = 0;
    for (let k = i; k < n; k++) {
      const t = T[k];
      if (t.text === '(' || t.text === '[') depth++;
      else if (t.text === ')' || t.text === ']') depth = Math.max(0, depth - 1);
      else if (up(k) === 'BEGIN' && k > i) {
        // Nested block inside a statement (anonymous `SQL FUNCTION ... BEGIN ... END` in a query, or a
        // block that follows a statement missing its `;`): walk it, then keep scanning.
        const after = parseBeginBlock(k + 1);
        if (text(after - 1) === ';' && depth === 0) return after - 1; // `... END;` also ends this statement
        k = after - 1;
      } else if (depth === 0) {
        if (t.text === ';') return k;
        const w = up(k);
        if (w === 'CASE') caseDepth++;
        else if (w === 'END' && caseDepth > 0 && !END_SUFFIXES.has(up(k + 1))) caseDepth--;
        else if (caseDepth === 0 && k > i && stops.has(w)) return k;
        else if (caseDepth === 0 && k > i && inBlock && opensCompoundAfterMissingSemicolon(T, k)) return k;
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

  /** Scans an `IF` / `ELSEIF` / `WHILE` condition to `kw`, hands it to the condition hook, returns `kw`'s index. */
  const condition = (i: number, kw: string): number => {
    const k = scanToKeyword(i, kw);
    if (up(k) === kw && k > i) hooks?.checkCondition?.(i, k, kw);
    return k;
  };

  /** Consumes `END [<suffix>] [;]` at `i` (if present) and returns the following index. */
  const consumeEnd = (i: number, suffix: string | null): number => {
    if (up(i) !== 'END') return i;
    i++;
    if (suffix && up(i) === suffix) i++;
    else if (!suffix && END_SUFFIXES.has(up(i)) && up(i) !== 'CASE') return i - 1; // belongs to an outer block
    // `END label;` (`END` + newline + `END;` is the outer block's `END`, not a label)
    if (T[i]?.type === 'word' && !suffix && up(i) !== 'END' && !SQLSCRIPT_STATEMENT_STARTERS.has(up(i)) && text(i + 1) === ';') i++;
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

  const parseBeginBlock = (i: number): number => {
    // i points right after BEGIN
    for (const [a, b] of BLOCK_MODIFIERS) {
      if (up(i) === a && up(i + 1) === b) {
        i += 2;
        break;
      }
    }
    i = parseList(i, 'block', BODY_STOPS);
    return consumeEnd(i, null);
  };

  const parseStatement = (start: number, scope: StatementScope, stops: ReadonlySet<string>, handlerBody = false): number => {
    const i = skipPrefixes(start);
    if (i >= n) return n;
    const next = parseCompoundOrSimple(i, scope, stops, handlerBody);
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

  const parseCompoundOrSimple = (i: number, scope: StatementScope, stops: ReadonlySet<string>, handlerBody: boolean): number => {
    const w = up(i);

    // Routine / library / trigger / DO headers and their bodies.
    if (HEADER_WORDS.has(w)) {
      const hdr = parseRoutineHeader(T, i, { inLibrary: scope === 'library' });
      if (hdr) {
        if (hdr.beginIdx < 0) return hdr.nextIdx;
        if (hdr.language !== null && hdr.language !== 'SQLSCRIPT') return n; // foreign body (already cut off)
        if (hdr.kind === 'library') {
          const j = parseList(hdr.nextIdx, 'library', BODY_STOPS);
          return consumeEnd(j, null);
        }
        return parseBeginBlock(hdr.nextIdx);
      }
    }

    if (scope !== 'library') {
      switch (w) {
        case 'BEGIN':
          return parseBeginBlock(i + 1);
        case 'IF': {
          let j = condition(i + 1, 'THEN') + 1;
          for (;;) {
            j = parseList(j, 'block', IF_BODY_STOPS);
            if (up(j) === 'ELSEIF') {
              j = condition(j + 1, 'THEN') + 1;
              continue;
            }
            if (up(j) === 'ELSE') {
              j++;
              continue;
            }
            return consumeEnd(j, 'IF');
          }
        }
        case 'WHILE':
        case 'FOR': {
          const doIdx = w === 'WHILE' ? condition(i + 1, 'DO') : scanToKeyword(i + 1, 'DO');
          const j = parseList(doIdx + 1, 'block', BODY_STOPS);
          return consumeEnd(j, w);
        }
        case 'LOOP':
          return consumeEnd(parseList(i + 1, 'block', BODY_STOPS), 'LOOP');
        case 'CASE': {
          let j = scanToKeyword(i + 1, 'WHEN');
          while (up(j) === 'WHEN') {
            j = parseList(scanToKeyword(j + 1, 'THEN') + 1, 'block', CASE_BODY_STOPS);
          }
          if (up(j) === 'ELSE') j = parseList(j + 1, 'block', BODY_STOPS);
          return consumeEnd(j, 'CASE');
        }
        case 'DECLARE':
          if ((up(i + 1) === 'EXIT' || up(i + 1) === 'CONTINUE') && up(i + 2) === 'HANDLER') return handler(i, stops);
          break;
        default:
          break;
      }
    }

    validateStarter(i, scope);
    const end = scanToEnd(i, scope === 'top' ? NO_STOPS : stops, scope === 'block');
    hooks?.checkStatement?.(i, end, scope, handlerBody);
    // `HANA-SYN-025` item 2b: the statement runs into the `END` / `ELSE` / `ELSEIF` / `WHEN` ending its statement
    // list. A `MERGE` inside a `CASE` statement branch is cut at its own `WHEN [NOT] MATCHED` instead.
    if (scope === 'block' && end > i && end < n && stops.has(up(end)) && !(w === 'MERGE' && up(end) === 'WHEN')) {
      missingSemicolonAt(end - 1, end, i);
    }
    return text(end) === ';' ? end + 1 : Math.max(end, i + 1);
  };

  /**
   * `HANA-SYN-025` (`Insert ';'` after `last`) on `next`, the token that follows a statement without its `;`.
   * Skipped when the tokens from `from` to `next` already have an error (a cascade).
   */
  const missingSemicolonAt = (last: number, next: number, from = last): void => {
    const lo = baseOffset + T[from].start;
    const hi = baseOffset + T[next].end;
    if (diagnostics.some((d) => d.severity === 'error' && d.start >= lo && d.start <= hi)) return;
    const at = baseOffset + T[last].end;
    report(next, 'HANA-SYN-025', `Missing ';' at end of preceding statement before '${T[next].text}'.`, [
      { title: "Insert ';'", kind: 'quickfix', isPreferred: true, edits: [{ start: at, end: at, newText: ';' }] },
    ]);
  };

  const validateStarter = (i: number, scope: StatementScope): void => {
    const tok = T[i];
    const w = up(i);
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
}
