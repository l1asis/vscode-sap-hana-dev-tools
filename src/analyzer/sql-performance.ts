/**
 * SQL tuning and SQLScript guideline rules of the SAP HANA Performance Guide for Developers
 * (`docs/specs/diagnostics/performance-rules.md` §3 `HANA-PERF-007` – `019`, `021`, §4 `HANA-LINT-003` – `007`).
 *
 * Token-based and offline: every rule only fires on shapes that the source text decides on its own. Column types only
 * take findings away (`HANA-PERF-013` on LOB columns, `PerfContext.columnType`). All rules run on `[XSC]` `[XSA]`
 * `[HDI]` `[CLOUD]` sources unless the spec says otherwise.
 */
import type { Token } from '../formatter/tokenizer';
import { isClauseWordColumn } from './clause-columns';
import { readSelect } from './query-shape';
import { isJoinCardinalityAt } from './sql-clauses';
import { RESERVED, TYPES } from '../formatter/keywords';
import { tokensWithin } from '../formatter/token-search';
import type { SqlType } from './sqlscript-types';
import type { AnalyzerDiagnostic, CodeFixSuggestion, TextEditSpan } from './types';
import {
  AGGREGATE_FUNCTIONS,
  CLOCK_READ_WORDS,
  CONVERSION_FUNCTIONS,
  EXPR_CLAUSE_TERMINATORS,
  RESERVED_OPERANDS,
  SET_OPERATORS,
  TABLE_VARIABLE_METHODS,
} from './keyword-sets';

/** One statement, or the header of one (`IF ... THEN`), as split by `sqlscript.ts`. */
export interface PerfStatement {
  readonly tokens: readonly Token[];
  readonly start: number;
  readonly end: number;
  readonly inProcedureBody: boolean;
  readonly loopDepth: number;
  /** A declaration between `AS` and `BEGIN`, written with or without `DECLARE`. */
  readonly headerDeclaration?: boolean;
}

/** One entry of a routine's parameter list (`[IN | OUT | INOUT] <name> <type>`). */
export interface RoutineParam {
  readonly name: Token;
  readonly mode: 'IN' | 'OUT' | 'INOUT';
  /** `DEFAULT <value>` or `DEFAULT EMPTY` follows the type. */
  readonly hasDefault: boolean;
}

/** Body of a `PROCEDURE` / `FUNCTION`: variable scope of the LINT rules. */
export interface RoutineScope {
  readonly start: number;
  readonly end: number;
  readonly returnsScalar: boolean;
  /** A `FUNCTION` that is not scalar (`RETURNS TABLE (...)` or `RETURNS <table_type>`, HANA-LINT-009). */
  readonly tableFunction?: boolean;
  /** Parameters checked by HANA-LINT-006 / 007 (empty when the routine has no SQLScript body). */
  readonly params?: readonly RoutineParam[];
}

export interface PerfContext {
  readonly text: string;
  readonly codeTokens: readonly Token[];
  readonly statements: readonly PerfStatement[];
  readonly scopes: readonly RoutineScope[];
  /**
   * The mode of the parameter that the `CALL` argument starting at `offset` binds, when the callee is certain
   * (`type-rules.md` §11.2). Without it every callee counts as not certain.
   */
  readonly callParameterMode?: (offset: number) => RoutineParam['mode'] | undefined;
  /**
   * The type of `<column>` or `<qualifier>.<column>` in the condition that starts at the offset `condition`, when it is
   * certain (`column-types.ts`).
   */
  readonly columnType?: (column: readonly Token[], condition: number) => SqlType | undefined;
}

const COMPARISON_OPS = new Set(['=', '<>', '!=', '<', '>', '<=', '>=']);
const ARITHMETIC_OPS = new Set(['+', '-', '*', '/', '||']);

const upper = (t: Token | undefined): string => (t ? t.text.toUpperCase() : '');
const isWord = (t: Token | undefined, kw?: string): boolean =>
  !!t && t.type === 'word' && (kw === undefined || t.text.toUpperCase() === kw);
const isIdent = (t: Token | undefined): boolean => !!t && (t.type === 'word' || t.type === 'qident');

function matchClose(tokens: readonly Token[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (tokens[i].text === '(') depth++;
    else if (tokens[i].text === ')' && --depth === 0) return i;
  }
  return -1;
}

function matchOpen(tokens: readonly Token[], close: number): number {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    if (tokens[i].text === ')') depth++;
    else if (tokens[i].text === '(' && --depth === 0) return i;
  }
  return -1;
}

/** Splits at top-level tokens accepted by `isSep` (outside `()` and `[]`). */
export function splitTop(tokens: readonly Token[], isSep: (t: Token, i: number) => boolean): Token[][] {
  const parts: Token[][] = [];
  let cur: Token[] = [];
  let depth = 0;
  tokens.forEach((t, i) => {
    if (t.text === '(' || t.text === '[') depth++;
    else if (t.text === ')' || t.text === ']') depth = Math.max(0, depth - 1);
    if (depth === 0 && isSep(t, i)) {
      parts.push(cur);
      cur = [];
      return;
    }
    cur.push(t);
  });
  parts.push(cur);
  return parts;
}

function push(
  out: AnalyzerDiagnostic[],
  ruleId: string,
  severity: AnalyzerDiagnostic['severity'],
  message: string,
  start: number,
  end: number,
  extra: Partial<Pick<AnalyzerDiagnostic, 'sapCode' | 'tags' | 'fixes' | 'category'>> = {}
): void {
  out.push({
    ruleId,
    category: extra.category ?? 'performance',
    severity,
    message,
    start,
    end,
    fixes: extra.fixes ?? [],
    ...(extra.sapCode ? { sapCode: extra.sapCode } : {}),
    ...(extra.tags ? { tags: extra.tags } : {}),
  });
}

// ---------------------------------------------------------------------------
// Predicates
// ---------------------------------------------------------------------------

/** A column reference: identifier not called as a function, not a keyword, type or typed literal. */
function isColumnToken(tokens: readonly Token[], i: number): boolean {
  const t = tokens[i];
  const next = tokens[i + 1];
  if (next?.text === '(') return false;
  if (t.type === 'qident') return true;
  if (t.type !== 'word') return false;
  const u = t.text.toUpperCase();
  if (RESERVED.has(u) || TYPES.has(u) || RESERVED_OPERANDS.has(u)) return false;
  if (next?.type === 'string') return false; // DATE '2026-01-01'
  if (isWord(tokens[i - 1], 'AS')) return false; // CAST(x AS <type>)
  return true;
}

const hasColumnRef = (side: readonly Token[]): boolean => side.some((_, i) => isColumnToken(side, i));

/** Qualifiers (`a` of `a.col`, `s.t` of `s.t.col`) of the column references of a side. */
function qualifiers(side: readonly Token[]): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < side.length; i++) {
    if (!isIdent(side[i]) || side[i - 1]?.text === '.') continue;
    const parts = [side[i].text.replace(/"/g, '').toUpperCase()];
    let j = i;
    while (side[j + 1]?.text === '.' && isIdent(side[j + 2])) {
      parts.push(side[j + 2].text.replace(/"/g, '').toUpperCase());
      j += 2;
    }
    if (parts.length > 1 && side[j + 1]?.text !== '(') out.add(parts.slice(0, -1).join('.'));
    i = j;
  }
  return out;
}

const isCalculated = (side: readonly Token[]): boolean =>
  side.some((t, i) => (t.type === 'op' && ARITHMETIC_OPS.has(t.text)) || (isIdent(t) && side[i + 1]?.text === '('));

/**
 * `side` without the content of its subqueries: `(SELECT ...)` and `(WITH ...)` become `()`. A subquery is a query of its
 * own, so its columns, operators and calls are no part of the comparison around it (§3 `HANA-PERF-011`, `HANA-PERF-012`).
 */
function withoutSubqueries(side: readonly Token[]): readonly Token[] {
  const out: Token[] = [];
  for (let i = 0; i < side.length; i++) {
    out.push(side[i]);
    if (side[i].text !== '(' || (!isWord(side[i + 1], 'SELECT') && !isWord(side[i + 1], 'WITH'))) continue;
    const close = matchClose(side, i);
    if (close === -1) break;
    i = close - 1;
  }
  return out;
}

/** Whether a side is only `ident(.ident)*`. */
export function isPlainColumn(side: readonly Token[]): boolean {
  if (side.length === 0 || side.length % 2 === 0) return false;
  for (let i = 0; i < side.length; i++) {
    if (i % 2 === 0 ? !isIdent(side[i]) : side[i].text !== '.') return false;
  }
  return isColumnToken(side, side.length - 1);
}

export interface Comparison {
  readonly tokens: readonly Token[];
  readonly op: string;
  readonly left: readonly Token[];
  readonly right: readonly Token[];
  readonly underOr: boolean;
}

/** Splits a condition into atomic predicates (through `AND` / `OR` / parentheses) and returns its comparisons. */
export function comparisons(cond: readonly Token[], underOr = false, out: Comparison[] = []): Comparison[] {
  const orParts = splitTop(cond, (t) => isWord(t, 'OR'));
  const inOr = underOr || orParts.length > 1;
  for (const part of orParts) {
    let betweenPending = false;
    const andParts = splitTop(part, (t) => {
      if (isWord(t, 'BETWEEN')) betweenPending = true;
      if (!isWord(t, 'AND')) return false;
      if (betweenPending) {
        betweenPending = false;
        return false;
      }
      return true;
    });
    for (let atom of andParts) {
      while (isWord(atom[0], 'NOT')) atom = atom.slice(1);
      if (atom.length === 0) continue;
      if (atom[0].text === '(' && matchClose(atom, 0) === atom.length - 1 && !isWord(atom[1], 'SELECT')) {
        comparisons(atom.slice(1, -1), inOr, out);
        continue;
      }
      let depth = 0;
      for (let i = 0; i < atom.length; i++) {
        const t = atom[i];
        if (t.text === '(') depth++;
        else if (t.text === ')') depth--;
        if (depth !== 0) continue;
        const u = upper(t);
        const isOp = t.type === 'op' && COMPARISON_OPS.has(t.text);
        if (isOp || u === 'BETWEEN' || u === 'LIKE' || (u === 'IN' && atom[i + 1]?.text === '(')) {
          const leftEnd = isWord(atom[i - 1], 'NOT') ? i - 1 : i;
          out.push({ tokens: atom, op: isOp ? t.text : u, left: atom.slice(0, leftEnd), right: atom.slice(i + 1), underOr: inOr });
          break;
        }
      }
    }
  }
  return out;
}

export interface Condition {
  readonly kind: 'WHERE' | 'HAVING' | 'ON';
  readonly outerJoin: boolean;
  readonly tokens: readonly Token[];
}

/** `WHERE`, `HAVING` and join `ON` conditions of a statement, at every query level. */
export function conditions(toks: readonly Token[]): Condition[] {
  const out: Condition[] = [];
  for (let i = 0; i < toks.length; i++) {
    const u = upper(toks[i]);
    if (toks[i].type !== 'word' || (u !== 'WHERE' && u !== 'HAVING' && u !== 'ON')) continue;
    let outerJoin = false;
    if (u === 'ON') {
      // ON belongs to a join when a JOIN precedes it at the same depth before FROM / another ON.
      let depth = 0;
      let joinIdx = -1;
      for (let j = i - 1; j >= 0; j--) {
        const t = toks[j];
        if (t.text === ')') depth++;
        else if (t.text === '(') {
          if (depth === 0) break;
          depth--;
        }
        if (depth !== 0) continue;
        if (isWord(t, 'JOIN')) {
          joinIdx = j;
          break;
        }
        if (isWord(t, 'FROM') || isWord(t, 'ON') || isWord(t, 'USING') || t.text === ';') break;
      }
      if (joinIdx === -1) continue;
      for (let j = joinIdx - 1; j >= Math.max(0, joinIdx - 3); j--) {
        if (isWord(toks[j], 'LEFT') || isWord(toks[j], 'RIGHT') || isWord(toks[j], 'FULL')) outerJoin = true;
      }
    }
    let depth = 0;
    let caseDepth = 0;
    let end = i + 1;
    for (; end < toks.length; end++) {
      const t = toks[end];
      if (t.text === '(') depth++;
      else if (t.text === ')') {
        if (depth === 0) break;
        depth--;
      }
      if (depth > 0) continue;
      const w = upper(t);
      if (t.type === 'word' && w === 'CASE') caseDepth++;
      else if (t.type === 'word' && w === 'END' && caseDepth > 0) {
        caseDepth--;
        continue;
      }
      if (t.text === ';' || (u === 'ON' && t.text === ',')) break;
      if (caseDepth > 0 || t.type !== 'word') continue;
      if ((w === 'LEFT' || w === 'RIGHT') && toks[end + 1]?.text === '(') continue;
      if ((EXPR_CLAUSE_TERMINATORS.has(w) && !isClauseWordColumn(toks, end)) || w === 'WHERE' || w === 'ON') break;
      if (u === 'ON' && isJoinCardinalityAt(toks, end)) break; // `ON a.x = b.x MANY TO ONE JOIN c`
    }
    out.push({ kind: u as Condition['kind'], outerJoin, tokens: toks.slice(i + 1, end) });
  }
  return out;
}

/** `<fn>(<column> ...)` or `CAST(<column> AS ...)` spanning the whole side; returns the function and column. */
function columnConversion(side: readonly Token[]): { fn: string; column: readonly Token[] } | null {
  const fn = upper(side[0]);
  if (!isWord(side[0]) || !CONVERSION_FUNCTIONS.has(fn) || side[1]?.text !== '(') return null;
  if (matchClose(side, 1) !== side.length - 1) return null;
  const inner = side.slice(2, -1);
  const first = fn === 'CAST' ? splitTop(inner, (t) => isWord(t, 'AS'))[0] : splitTop(inner, (t) => t.text === ',')[0];
  if (!isPlainColumn(first)) return null;
  return { fn, column: first };
}

/** SAP HANA compares no LOB value, so a LOB column has to be converted (§3 `HANA-PERF-013`, _LOB columns_). */
function isLob(type: SqlType | undefined): boolean {
  return type?.kind === 'scalar' && type.family === 'lob';
}

function checkPredicates(toks: readonly Token[], columnType: PerfContext['columnType'], out: AnalyzerDiagnostic[]): void {
  for (const cond of conditions(toks)) {
    if (cond.tokens.length === 0) continue;
    const comps = comparisons(cond.tokens);
    let reportedOr = false;
    for (const c of comps) {
      const span = { start: c.tokens[0].start, end: c.tokens[c.tokens.length - 1].end };
      const left = withoutSubqueries(c.left);
      const right = withoutSubqueries(c.right);
      const joinPredicate = hasColumnRef(left) && hasColumnRef(right);

      // HANA-PERF-011
      if (cond.kind === 'ON' && cond.outerJoin && joinPredicate) {
        if (c.op !== '=' && c.op !== 'IN') {
          push(out, 'HANA-PERF-011', 'information',
            'Outer join condition uses a non-equality comparison or OR between join predicates. Both inputs are materialized and the row engine runs the join; rewrite to equality predicates if possible.',
            span.start, span.end);
        } else if (c.underOr && !reportedOr) {
          reportedOr = true;
          push(out, 'HANA-PERF-011', 'information',
            'Outer join condition uses a non-equality comparison or OR between join predicates. Both inputs are materialized and the row engine runs the join; rewrite to equality predicates if possible.',
            span.start, span.end);
        }
      }

      // HANA-PERF-012
      if (cond.kind === 'ON' && joinPredicate && c.op === '=' && (isCalculated(left) || isCalculated(right))) {
        push(out, 'HANA-PERF-012', 'information',
          'Join predicate computes a value from columns. Intermediate results are materialized; compare plain columns, for example through a generated column.',
          span.start, span.end);
      } else if (cond.kind !== 'ON') {
        const multiTable = [left, right].some((s) => isCalculated(s) && qualifiers(s).size >= 2);
        if (multiTable) {
          push(out, 'HANA-PERF-012', 'information',
            'Filter expression combines columns of several tables on one side of the comparison, which leaves a filter above a cross product. Move terms to the other side so that each side refers to one table.',
            span.start, span.end);
        }
      }

      // HANA-PERF-013
      for (const [side, other] of [[c.left, c.right], [c.right, c.left]] as const) {
        const conv = columnConversion(side);
        if (conv && other.length > 0 && !hasColumnRef(other) && !isLob(columnType?.(conv.column, cond.tokens[0].start))) {
          push(out, 'HANA-PERF-013', 'information',
            `Conversion '${conv.fn}' is applied to column '${conv.column.map((t) => t.text).join('')}' for every row. Convert the compared value to the column's type instead.`,
            side[0].start, side[side.length - 1].end);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Statement-level SQL rules
// ---------------------------------------------------------------------------

/** Start index of the left operand of `IN` at `inIdx` (column reference or parenthesized tuple). */
function operandStart(toks: readonly Token[], inIdx: number): number {
  let j = inIdx - 1;
  if (toks[j]?.text === ')') {
    const open = matchOpen(toks, j);
    return open === -1 ? j : open;
  }
  while (isIdent(toks[j]) && toks[j - 1]?.text === '.' && isIdent(toks[j - 2])) j -= 2;
  return j;
}

/** `HANA-PERF-028`: `DISTINCT` in the subquery `(` `open` ... `)` `close` of `EXISTS` or `IN`. */
function checkRedundantDistinct(toks: readonly Token[], open: number, close: number, out: AnalyzerDiagnostic[]): void {
  let first = open;
  let last = close;
  while (toks[first + 1]?.text === '(' && matchClose(toks, first + 1) === last - 1) {
    first++;
    last--;
  }
  const distinct = toks[first + 2];
  if (close === -1 || !isWord(toks[first + 1], 'SELECT') || !isWord(distinct, 'DISTINCT')) return;
  // `TOP` and `LIMIT` count the rows that are left, and a set operation compares them
  let depth = 0;
  for (let i = first + 1; i < last; i++) {
    const t = toks[i];
    if (t.text === '(') depth++;
    else if (t.text === ')') depth--;
    else if (depth === 0 && t.type === 'word' && (isWord(t, 'TOP') || isWord(t, 'LIMIT') || SET_OPERATORS.has(upper(t)))) return;
  }
  push(out, 'HANA-PERF-028', 'hint',
    'DISTINCT has no effect in the subquery of EXISTS or IN, which only tests whether a row matches. It can add a step that removes duplicates.',
    distinct.start, distinct.end,
    { fixes: [{ title: 'Remove DISTINCT', kind: 'quickfix', isPreferred: true, edits: [{ start: distinct.start, end: toks[first + 3]?.start ?? distinct.end, newText: '' }] }] });
}

function checkSubqueryPredicates(toks: readonly Token[], out: AnalyzerDiagnostic[]): void {
  for (let i = 0; i < toks.length; i++) {
    const isExists = isWord(toks[i], 'EXISTS') && toks[i + 1]?.text === '(';
    let isInSubquery = false;
    if (isWord(toks[i], 'IN') && toks[i + 1]?.text === '(') {
      let k = i + 1;
      while (toks[k]?.text === '(') k++;
      isInSubquery = isWord(toks[k], 'SELECT');
    }
    if (!isExists && !isInSubquery) continue;
    const negated = isWord(toks[i - 1], 'NOT');
    const keyStart = negated ? i - 1 : i;
    const close = matchClose(toks, i + 1);

    // HANA-PERF-008
    if (isInSubquery && negated) {
      push(out, 'HANA-PERF-008', 'information',
        'NOT IN with a subquery costs more than NOT EXISTS. Use NOT EXISTS with a correlated condition when the compared columns cannot be NULL.',
        toks[keyStart].start, toks[i].end);
    }

    // HANA-PERF-028
    checkRedundantDistinct(toks, i + 1, close, out);

    // HANA-PERF-009
    const predStart = isExists ? keyStart : operandStart(toks, keyStart);
    const before = toks[predStart - 1];
    const after = close === -1 ? undefined : toks[close + 1];
    if (isWord(before, 'OR') || isWord(after, 'OR')) {
      push(out, 'HANA-PERF-009', 'information',
        'EXISTS or IN subquery combined with OR runs as a left outer join. Merge the alternatives into one subquery, or combine their branches with UNION ALL inside it.',
        toks[keyStart].start, toks[i].end);
    }
  }
}

function checkUnion(toks: readonly Token[], out: AnalyzerDiagnostic[]): void {
  for (let i = 0; i < toks.length; i++) {
    if (!isWord(toks[i], 'UNION') || isWord(toks[i + 1], 'ALL') || isWord(toks[i + 1], 'DISTINCT')) continue;
    push(out, 'HANA-PERF-010', 'information',
      'UNION removes duplicate rows with an extra set comparison. Use UNION ALL when duplicates are acceptable or cannot occur.',
      toks[i].start, toks[i].end, {
        fixes: [{
          title: 'Replace UNION with UNION ALL (keeps duplicate rows)',
          kind: 'quickfix',
          edits: [{ start: toks[i].end, end: toks[i].end, newText: ' ALL' }],
        }],
      });
  }
}

function checkCreateTable(toks: readonly Token[], out: AnalyzerDiagnostic[]): void {
  for (let i = 0; i + 1 < toks.length; i++) {
    if (!isWord(toks[i], 'CREATE') || !isWord(toks[i + 1], 'TABLE')) continue;
    push(out, 'HANA-PERF-014', 'information',
      'CREATE TABLE without COLUMN or ROW depends on the release default (row tables up to SAP HANA 2.0 SPS 02). Declare the table type explicitly.',
      toks[i].start, toks[i + 1].end, {
        fixes: [{
          title: 'Create as COLUMN TABLE',
          kind: 'quickfix',
          isPreferred: true,
          edits: [{ start: toks[i + 1].start, end: toks[i + 1].start, newText: 'COLUMN ' }],
        }],
      });
  }
}

/** HANA-PERF-021: `IMPORT FROM CSV FILE` without `THREADS` or `BATCH` (the load options of the statement). */
function checkCsvImport(toks: readonly Token[], out: AnalyzerDiagnostic[]): void {
  if (!isWord(toks[0], 'IMPORT') || !isWord(toks[1], 'FROM') || !isWord(toks[2], 'CSV') || !isWord(toks[3], 'FILE')) return;
  let depth = 0;
  let withTok: Token | undefined;
  let hasThreads = false;
  let hasBatch = false;
  let last = toks[3];
  for (let i = 4; i < toks.length; i++) {
    const t = toks[i];
    if (t.text === ';' && depth === 0) break;
    last = t;
    if (t.text === '(') depth++;
    else if (t.text === ')') depth = Math.max(0, depth - 1);
    if (depth > 0) continue;
    if (isWord(t, 'INTO') && isWord(toks[i + 1], 'STATISTICS')) return;
    if (isWord(t, 'WITH') && !withTok) withTok = t;
    else if (isWord(t, 'THREADS')) hasThreads = true;
    else if (isWord(t, 'BATCH')) hasBatch = true;
  }
  if (hasThreads && hasBatch) return;
  const missing = [!hasThreads && 'THREADS', !hasBatch && 'BATCH'].filter((m): m is string => !!m);
  const options = [!hasThreads && 'THREADS 10', !hasBatch && 'BATCH 10000'].filter((m): m is string => !!m).join(' ');
  const edit: TextEditSpan = withTok
    ? { start: withTok.end, end: withTok.end, newText: ` ${options}` }
    : { start: last.end, end: last.end, newText: ` WITH ${options}` };
  push(out, 'HANA-PERF-021', 'information',
    `CSV import without ${missing.join(' and ')} loads on one thread and commits by default. Set THREADS and BATCH; for a column table, start with THREADS 10 BATCH 10000.`,
    toks[0].start, toks[3].end, {
      fixes: [{ title: `Add '${options}'`, kind: 'quickfix', edits: [edit] }],
    });
}

// ---------------------------------------------------------------------------
// SQLScript rules
// ---------------------------------------------------------------------------

/** HANA-PERF-015; returns whether the statement was reported (so HANA-PERF-010 skips it). */
function checkLoopUnion(stmt: PerfStatement, out: AnalyzerDiagnostic[]): boolean {
  const toks = stmt.tokens;
  if (stmt.loopDepth === 0 || toks.length < 4 || toks[1].text !== '=' || !isIdent(toks[0])) return false;
  const name = toks[0].text.replace(/"/g, '').toUpperCase();
  let rhs = toks.slice(2);
  if (rhs[rhs.length - 1]?.text === ';') rhs = rhs.slice(0, -1);
  const unionIdx = rhs.findIndex((t, i) => isWord(t, 'UNION') && depthAt(rhs, i) === 0);
  if (unionIdx === -1) return false;
  const selfRead = (t: Token): boolean => t.type === 'var' && t.text.slice(1).replace(/"/g, '').toUpperCase() === name;
  // another set operator changes the rows of `<v>`
  if (rhs.some((t, i) => t.type === 'word' && SET_OPERATORS.has(upper(t)) && upper(t) !== 'UNION' && depthAt(rhs, i) === 0)) return false;
  const branches = splitTop(rhs, (t) => isWord(t, 'UNION')).map((b) => (isWord(b[0], 'ALL') ? b.slice(1) : b));
  const copy = branches.find((b) => copiesRows(b, selfRead));
  if (!copy) return false;
  const dropsDuplicates = copy.some((t) => isWord(t, 'DISTINCT')) || rhs.some((t, i) => isWord(t, 'UNION') && !isWord(rhs[i + 1], 'ALL') && depthAt(rhs, i) === 0);

  const fixes: CodeFixSuggestion[] = [];
  const shape = rhs.map((t) => (t.type === 'var' ? ':' : t.text.toUpperCase())).join(' ');
  if (shape === 'SELECT * FROM : UNION ALL SELECT * FROM :') {
    const a = rhs[3];
    const b = rhs[9];
    const other = selfRead(a) ? b : selfRead(b) ? a : null;
    if (other && !selfRead(other)) {
      const newText = `:${toks[0].text}.INSERT(${other.text})`;
      fixes.push({
        title: `Replace with '${newText}'`,
        kind: 'quickfix',
        isPreferred: true,
        edits: [{ start: toks[0].start, end: rhs[rhs.length - 1].end, newText }],
      });
    }
  }
  push(out, 'HANA-PERF-015', 'warning',
    `Table variable '${toks[0].text}' is rebuilt with UNION on every iteration. Append the rows with :${toks[0].text}.INSERT(:<rows>), or replace the loop with MAP_MERGE.${dropsDuplicates ? ' Both keep duplicates: remove them once, after the loop.' : ''}`,
    toks[0].start, rhs[unionIdx].end, { fixes });
  return true;
}

/** `true` for `SELECT [DISTINCT] <columns> FROM :<v> [[AS] <alias>]` and nothing else, where `isTable` accepts `:<v>`: every row of `<v>` as it is. */
function copiesRows(branch: readonly Token[], isTable: (t: Token) => boolean): boolean {
  if (branch[0]?.text === '(' && matchClose(branch, 0) === branch.length - 1) return copiesRows(branch.slice(1, -1), isTable);
  const from = branch.findIndex((t) => isWord(t, 'FROM'));
  if (!isWord(branch[0], 'SELECT') || from < 2 || !branch[from + 1] || !isTable(branch[from + 1])) return false;
  const alias = branch.slice(from + 2).filter((t) => !isWord(t, 'AS'));
  const isColumn = (t: Token): boolean => (isIdent(t) && !isWord(t, 'TOP')) || t.text === ',' || t.text === '.' || t.text === '*';
  return branch.slice(1, from).every(isColumn) && (alias.length === 0 || (alias.length === 1 && isIdent(alias[0])));
}

function depthAt(toks: readonly Token[], idx: number): number {
  let depth = 0;
  for (let i = 0; i < idx; i++) {
    if (toks[i].text === '(') depth++;
    else if (toks[i].text === ')') depth--;
  }
  return depth;
}

/** `ARRAY_AGG ( :t . col )` at `i`: returns the index of `)` or -1. */
function arrayAggOfTableColumn(toks: readonly Token[], i: number): number {
  if (!isWord(toks[i], 'ARRAY_AGG') || toks[i + 1]?.text !== '(') return -1;
  if (toks[i + 2]?.type !== 'var' || toks[i + 3]?.text !== '.' || !isIdent(toks[i + 4]) || toks[i + 5]?.text !== ')') return -1;
  return i + 5;
}

function checkArrayCopies(toks: readonly Token[], out: AnalyzerDiagnostic[]): void {
  for (let i = 0; i < toks.length; i++) {
    // HANA-PERF-007: CARDINALITY(ARRAY_AGG(:t.c))
    if (isWord(toks[i], 'CARDINALITY') && toks[i + 1]?.text === '(') {
      const aggClose = arrayAggOfTableColumn(toks, i + 2);
      if (aggClose !== -1 && toks[aggClose + 1]?.text === ')') {
        const tab = toks[i + 4].text;
        push(out, 'HANA-PERF-007', 'information',
          'Prefer IS_EMPTY(:var) for emptiness checks or RECORD_COUNT(:var) for row counts over COUNT(*)/CARDINALITY(:var).',
          toks[i].start, toks[aggClose + 1].end, {
            fixes: [{
              title: `Replace with 'RECORD_COUNT(${tab})'`,
              kind: 'quickfix',
              isPreferred: true,
              edits: [{ start: toks[i].start, end: toks[aggClose + 1].end, newText: `RECORD_COUNT(${tab})` }],
            }],
          });
        i = aggClose + 1;
        continue;
      }
    }
    // HANA-PERF-016
    const close = arrayAggOfTableColumn(toks, i);
    if (close !== -1) {
      const tab = toks[i + 2].text;
      const col = toks[i + 4].text;
      push(out, 'HANA-PERF-016', 'information',
        `ARRAY_AGG(${tab}.${col}) copies a table variable column into an array. Read or write cells directly with ${tab}.${col}[<i>] and append rows with ${tab}.INSERT(...).`,
        toks[i].start, toks[close].end);
    }
  }
}

function checkBusyWait(toks: readonly Token[], out: AnalyzerDiagnostic[]): void {
  if (!isWord(toks[0], 'WHILE') || !isWord(toks[toks.length - 1], 'DO')) return;
  const cond = toks.slice(1, -1);
  if (cond.length === 0 || !cond.some((t) => t.type === 'word' && CLOCK_READ_WORDS.has(t.text.toUpperCase()))) return;
  push(out, 'HANA-PERF-017', 'warning',
    'WHILE loop waits by polling the clock and keeps a thread busy. Pause with SQLSCRIPT_SYNC:SLEEP_SECONDS instead.',
    toks[0].start, cond[cond.length - 1].end);
}

function checkPositionalCall(stmt: PerfStatement, out: AnalyzerDiagnostic[]): void {
  const toks = stmt.tokens;
  if (!stmt.inProcedureBody || !isWord(toks[0], 'CALL')) return;
  const open = toks.findIndex((t) => t.text === '(');
  if (open < 2) return;
  const close = matchClose(toks, open);
  if (close === -1) return;
  const args = splitTop(toks.slice(open + 1, close), (t) => t.text === ',');
  if (args.length < 2 || args.some((a) => a.length === 0 || a.some((t) => t.text === '=>'))) return;
  push(out, 'HANA-PERF-018', 'hint',
    `CALL passes ${args.length} arguments by position. Name them ('<param> => <value>') so the call keeps working when the signature changes.`,
    toks[1].start, toks[open - 1].end);
}

// ---------------------------------------------------------------------------
// Variables (HANA-LINT-003 .. 005)
// ---------------------------------------------------------------------------

interface Declaration {
  readonly stmt: PerfStatement;
  readonly names: readonly Token[];
  readonly hasDefault: boolean;
  readonly tableLike: boolean;
}

function parseDeclaration(stmt: PerfStatement): Declaration | null {
  // `DECLARE <name> ...`, or `<name> ...` in the declaration section between `AS` and `BEGIN`.
  const toks = isWord(stmt.tokens[0], 'DECLARE') ? stmt.tokens.slice(1) : stmt.headerDeclaration ? stmt.tokens : null;
  if (!toks) return null;
  const first = upper(toks[0]);
  if (first === 'CURSOR' || first === 'EXIT' || first === 'CONTINUE' || toks[0]?.type !== 'word') return null;
  const names: Token[] = [toks[0]];
  let i = 1;
  while (toks[i]?.text === ',' && toks[i + 1]?.type === 'word') {
    names.push(toks[i + 1]);
    i += 2;
  }
  const rest = toks.slice(i);
  if (rest.some((t) => isWord(t, 'CONDITION'))) return null;
  const likeIdx = rest.findIndex((t) => isWord(t, 'LIKE'));
  const tableLike =
    rest.some((t) => isWord(t, 'TABLE') || isWord(t, 'ARRAY')) ||
    (likeIdx !== -1 && rest[likeIdx + 2]?.text !== '.') ||
    isUserDefinedType(rest[0]);
  const hasDefault =
    isWord(rest[0], 'CONSTANT') ||
    rest.some((t, k) => depthAt(rest, k) === 0 && (t.text === '=' || t.text === ':=' || isWord(t, 'DEFAULT')));
  return { stmt, names, hasDefault, tableLike };
}

/** `true` when `t` starts the name of a user-defined type: a table type. */
function isUserDefinedType(t: Token | undefined): boolean {
  return t?.type === 'qident' || (t?.type === 'word' && !TYPES.has(upper(t)) && !/^(?:ROW|LIKE|CONSTANT|AUTO|DEFAULT)$/.test(upper(t)));
}

const scopeOf = (scopes: readonly RoutineScope[], offset: number, textLength: number): { start: number; end: number } =>
  scopes.find((s) => offset >= s.start && offset <= s.end) ?? { start: 0, end: textLength };

/** Deletes a whole statement line (indentation and line break) when it stands alone on its lines. */
function deleteStatementEdit(text: string, start: number, end: number): TextEditSpan {
  let s = start;
  while (s > 0 && (text[s - 1] === ' ' || text[s - 1] === '\t')) s--;
  let e = end;
  while (e < text.length && (text[e] === ' ' || text[e] === '\t')) e++;
  if ((s === 0 || text[s - 1] === '\n') && (e === text.length || text[e] === '\n' || text[e] === '\r')) {
    if (text[e] === '\r') e++;
    if (text[e] === '\n') e++;
    return { start: s, end: e, newText: '' };
  }
  return { start, end, newText: '' };
}

/**
 * `first` .. `last` is a whole argument of `CALL <proc>(...)` (`CALL p(:a, :t)`, `CALL p(x => :t)`): the callee may
 * bind it to an output parameter, so it counts as a possible write.
 */
export function isCallArgument(toks: readonly Token[], first: number, last: number): boolean {
  const before = toks[first - 1]?.text;
  const after = toks[last + 1]?.text;
  if ((before !== '(' && before !== ',' && before !== '=>') || (after !== ',' && after !== ')')) return false;
  let depth = 0;
  for (let j = first - 1; j >= 0; j--) {
    const t = toks[j].text;
    if (t === ';') return false;
    if (t === ')') depth++;
    else if (t === '(' && depth-- === 0) {
      // `CALL s.p(`, `CALL lib:member(`, `CALL lib:"member"(`
      for (let n = j - 1; n >= 0 && (isIdent(toks[n]) || toks[n].text === '.' || toks[n].text === ':' || toks[n].type === 'var' || toks[n].type === 'sysvar'); n--) {
        if (isWord(toks[n], 'CALL')) return true;
      }
      return false;
    }
  }
  return false;
}

/**
 * `:<t>` at `first` .. `last` modifies a table variable: `:<t>[.(<cols>)].INSERT | UPDATE | DELETE(...)`, or the
 * target of `INSERT INTO :<t>`, `UPDATE :<t>`, `DELETE FROM :<t>`.
 */
function isTableVariableWrite(toks: readonly Token[], first: number, last: number): boolean {
  const p = toks[first - 1];
  if (isWord(p, 'INTO') || isWord(p, 'UPDATE') || (isWord(p, 'FROM') && isWord(toks[first - 2], 'DELETE'))) return true;
  let j = last + 1;
  if (toks[j]?.text !== '.') return false;
  j++;
  if (toks[j]?.text === '(') {
    const close = matchClose(toks, j);
    if (close < 0 || toks[close + 1]?.text !== '.') return false;
    j = close + 2;
  }
  return isWord(toks[j]) && TABLE_VARIABLE_METHODS.has(upper(toks[j])) && toks[j + 1]?.text === '(';
}

/**
 * Occurrences of a variable or parameter in `scopeToks`, outside `[skipStart, skipEnd]`: `reads` are `:<name>`,
 * `bare` are other uses of the name not preceded by `.` (possible writes), except a whole `CALL` argument binding a
 * known `IN` parameter, which is a read. `tableWrites` counts the reads that
 * may modify a table (`isTableVariableWrite`), `callWrites` the reads that are a whole `CALL` argument binding no
 * known `IN` parameter (`callParameterMode`). Names compare as SAP HANA stores them: `total` and `"TOTAL"` are one name.
 */
function countUses(
  scopeToks: readonly Token[],
  nameTok: Token,
  skipStart = -1,
  skipEnd = -1,
  callParameterMode?: PerfContext['callParameterMode']
): { bare: number; reads: number; tableWrites: number; callWrites: number } {
  const name = nameOf(nameTok);
  let bare = 0;
  let reads = 0;
  let tableWrites = 0;
  let callWrites = 0;
  // `CALL p(lv)` for an `IN` parameter passes the value; for a table parameter the bare name is a database table.
  const bareUse = (k: number): void => {
    if (isCallArgument(scopeToks, k, k) && callParameterMode?.(scopeToks[k].start) === 'IN') reads++;
    else bare++;
  };
  scopeToks.forEach((t, k) => {
    if (t.start >= skipStart && t.end <= skipEnd) return;
    const prev = scopeToks[k - 1];
    let first = -1;
    if ((t.type !== 'qident' && t.type !== 'var' && t.type !== 'word') || nameOf(t) !== name) return;
    if (t.type === 'var') first = k;
    else if (t.type === 'qident' && prev?.text === ':' && prev.end === t.start) first = k - 1;
    else if (prev?.text !== '.') bareUse(k);
    if (first < 0) return;
    reads++;
    if (isTableVariableWrite(scopeToks, first, k)) tableWrites++;
    if (isCallArgument(scopeToks, first, k) && callParameterMode?.(scopeToks[first].start) !== 'IN') callWrites++;
  });
  return { bare, reads, tableWrites, callWrites };
}

/** `true` when a string literal of the scope contains `name` as a whole word (dynamic SQL). */
function nameInString(scopeToks: readonly Token[], name: string): boolean {
  const word = name.replace(/[^A-Za-z0-9_#$]/g, '');
  if (!word) return false;
  const re = new RegExp(`(^|[^\\w#$])${word.replace(/\$/g, '\\$')}($|[^\\w#$])`, 'i');
  return scopeToks.some((t) => t.type === 'string' && re.test(t.text));
}

function checkVariables(ctx: PerfContext, out: AnalyzerDiagnostic[]): void {
  const { text, codeTokens, statements, scopes, callParameterMode } = ctx;
  const decls = statements.filter((s) => s.inProcedureBody).map(parseDeclaration).filter((d): d is Declaration => d !== null);

  for (const decl of decls) {
    const scope = scopeOf(scopes, decl.stmt.start, text.length);
    const scopeToks = tokensWithin(codeTokens, scope.start, scope.end);
    for (const nameTok of decl.names) {
      const name = nameTok.text.toUpperCase();
      // An unquoted reserved word is no name (`syntax-rules.md` `HANA-SYN-045` reports it).
      if (RESERVED.has(name)) continue;
      const { bare, reads, callWrites } = countUses(scopeToks, nameTok, decl.stmt.start, decl.stmt.end, callParameterMode);
      const single = decl.names.length === 1;
      const semi = decl.stmt.tokens[decl.stmt.tokens.length - 1];

      // HANA-LINT-004: `CALL p(:lv)` may bind an output, unless the parameter is known to be `IN`.
      if (!decl.hasDefault && !decl.tableLike && bare === 0 && callWrites === 0 && reads > 0) {
        push(out, 'HANA-LINT-004', 'warning',
          `Variable '${nameTok.text}' is read but never assigned. Assign it, or declare it with a default value.`,
          nameTok.start, nameTok.end, {
            category: 'lint',
            sapCode: 'SAP.USE_OF_UNASSIGNED_SCALAR_VARIABLE.CONSISTENCY',
            fixes: single && semi.text === ';'
              ? [{ title: `Initialize '${nameTok.text}' with NULL`, kind: 'quickfix', isPreferred: true, edits: [{ start: semi.start, end: semi.start, newText: ' = NULL' }] }]
              : [],
          });
      }

      // HANA-LINT-005
      if (bare === 0 && reads === 0) {
        const inString = scopeToks.some((t) => t.type === 'string' && new RegExp(`\\b${name.replace(/[^A-Z0-9_#$]/g, '')}\\b`, 'i').test(t.text));
        if (inString || /[^\w#$]/.test(name)) continue;
        push(out, 'HANA-LINT-005', 'hint',
          `Variable '${nameTok.text}' is declared but never used.`,
          nameTok.start, nameTok.end, {
            category: 'lint',
            sapCode: 'SAP.UNNECESSARY_VARIABLE.CONSISTENCY',
            tags: ['unnecessary'],
            fixes: single
              ? [{ title: `Remove unused variable '${nameTok.text}'`, kind: 'quickfix', isPreferred: true, edits: [deleteStatementEdit(text, decl.stmt.start, decl.stmt.end)] }]
              : [],
          });
      }
    }
  }
}

/** HANA-LINT-006 (unused `IN` / `INOUT` parameter) and HANA-LINT-007 (`OUT` parameter never assigned). */
function checkParameters(ctx: PerfContext, out: AnalyzerDiagnostic[]): void {
  const { codeTokens, scopes, callParameterMode } = ctx;
  for (const scope of scopes) {
    if (!scope.params?.length) continue;
    const scopeToks = tokensWithin(codeTokens, scope.start, scope.end);
    for (const param of scope.params) {
      const { name: nameTok, mode } = param;
      const { bare, reads, tableWrites, callWrites } = countUses(scopeToks, nameTok, -1, -1, callParameterMode);
      const display = nameTok.text;
      if (mode === 'OUT') {
        // `OUT <t> TABLE (...) DEFAULT EMPTY` returns an empty table when the body does not assign it. `CALL p(:ov)`
        // writes it unless the parameter is known to be `IN`.
        if (bare + tableWrites + callWrites > 0 || param.hasDefault || nameInString(scopeToks, display)) continue;
        push(out, 'HANA-LINT-007', 'warning',
          `Output parameter '${display}' is never assigned. Assign it in the body, or remove it from the signature.`,
          nameTok.start, nameTok.end, { category: 'lint' });
      } else if (bare === 0 && reads === 0 && !nameInString(scopeToks, display)) {
        push(out, 'HANA-LINT-006', 'hint',
          `Parameter '${display}' is never used.`,
          nameTok.start, nameTok.end, {
            category: 'lint',
            sapCode: 'SAP.UNNECESSARY_VARIABLE.CONSISTENCY',
            tags: ['unnecessary'],
          });
      }
    }
  }
}

function checkSelectInto(ctx: PerfContext, stmt: PerfStatement, decls: readonly Declaration[], out: AnalyzerDiagnostic[]): void {
  const toks = stmt.tokens;
  if (!stmt.inProcedureBody || !isWord(toks[0], 'SELECT')) return;
  let intoIdx = -1;
  let fromIdx = -1;
  let grouped = false;
  for (let i = 1; i < toks.length; i++) {
    if (depthAt(toks, i) !== 0) continue;
    if (intoIdx === -1 && fromIdx === -1 && isWord(toks[i], 'INTO')) intoIdx = i;
    else if (fromIdx === -1 && isWord(toks[i], 'FROM')) fromIdx = i;
    else if ((isWord(toks[i], 'GROUP') && isWord(toks[i + 1], 'BY')) || isWord(toks[i], 'HAVING')) grouped = true;
  }
  if (intoIdx === -1 || fromIdx === -1 || fromIdx < intoIdx) return;
  const targetToks = toks.slice(intoIdx + 1, fromIdx);
  if (targetToks.some((t) => isWord(t, 'DEFAULT'))) return;

  const source = toks.slice(fromIdx + 1);
  const sourceName = source.filter((t, i) => i < 3).map((t) => t.text.toUpperCase()).join('');
  if (sourceName.startsWith('DUMMY') || sourceName.startsWith('SYS.DUMMY')) return;

  // without groups, a query with an aggregate function returns one row
  if (!grouped && callsAggregate(toks.slice(1, intoIdx))) return;

  const scope = scopeOf(ctx.scopes, stmt.start, ctx.text.length);
  const scopeToks = tokensWithin(ctx.codeTokens, scope.start, scope.end);
  const handled = scopeToks.some((t, i) =>
    (isWord(t, 'SQL_ERROR_CODE') && scopeToks[i + 1]?.text === '1299') ||
    (isWord(t, 'HANDLER') && isWord(scopeToks[i + 1], 'FOR') && isWord(scopeToks[i + 2], 'SQLEXCEPTION') && (isWord(scopeToks[i - 1], 'EXIT') || isWord(scopeToks[i - 1], 'CONTINUE'))));
  if (handled) return;
  if (source[0]?.type === 'var') {
    const tab = source[0].text.toUpperCase();
    const checked = scopeToks.some((t, i) => isWord(t, 'IS_EMPTY') && scopeToks[i + 1]?.text === '(' && scopeToks[i + 2]?.text.toUpperCase() === tab);
    if (checked) return;
  }
  const targets = splitTop(targetToks, (t) => t.text === ',');
  const tableTargets = new Set(
    decls.filter((d) => d.tableLike && d.stmt.start >= scope.start && d.stmt.end <= scope.end)
      .flatMap((d) => d.names.map((n) => n.text.toUpperCase()))
  );
  if (targets.some((t) => t.length === 1 && tableTargets.has(t[0].text.toUpperCase()))) return;

  push(out, 'HANA-LINT-003', 'information',
    "SELECT INTO raises 'no data found' (SQL error 1299) when the query returns no row. Add a DEFAULT clause, check the source with IS_EMPTY, or declare a handler for SQL_ERROR_CODE 1299.",
    toks[0].start, toks[intoIdx].end, {
      category: 'lint',
      fixes: [{
        title: 'Add DEFAULT NULL for every INTO target',
        kind: 'quickfix',
        edits: [{ start: toks[fromIdx].start, end: toks[fromIdx].start, newText: `DEFAULT ${targets.map(() => 'NULL').join(', ')} ` }],
      }],
    });
}

/** `true` when a select list calls an aggregate function: not as a window function (`OVER`), and not in a subquery. */
function callsAggregate(list: readonly Token[]): boolean {
  for (let i = 0; i < list.length; i++) {
    if (list[i].text !== '(') continue;
    if (isWord(list[i + 1], 'SELECT') || isWord(list[i + 1], 'WITH')) {
      i = matchClose(list, i);
      if (i < 0) return false;
    } else if (isWord(list[i - 1]) && AGGREGATE_FUNCTIONS.has(upper(list[i - 1])) && !isWord(list[matchClose(list, i) + 1], 'OVER')) return true;
  }
  return false;
}

function checkScalarSelect(ctx: PerfContext, out: AnalyzerDiagnostic[]): void {
  for (const scope of ctx.scopes) {
    if (!scope.returnsScalar) continue;
    for (const { tokens } of ctx.statements) {
      const selects = tokens.flatMap((t, i) => (isWord(t, 'SELECT') && t.start >= scope.start && t.end <= scope.end ? [i] : []));
      if (selects.length === 0) continue;
      const first = tokens[selects[0]];
      const readsNothing = selects.every((i) => {
        const { sources } = readSelect(tokens, i).value;
        return sources.length > 0 && sources.every((s) => (s.ref?.name === 'DUMMY' && !s.call) || s.query !== undefined);
      });
      push(out, 'HANA-PERF-019', 'information',
        readsNothing
          ? 'This SELECT reads no table, but runs as a query on every call of the function. Assign the value directly: <name> = <expression>;'
          : 'Scalar function runs a SELECT. Read tables in a table function or procedure instead.',
        first.start, first.end, { sapCode: 'SAP.USE_OF_SELECT_IN_SCALAR_UDF.PERFORMANCE' });
    }
  }
}

/** `<t>.<column>[<index>] = <value>;` */
interface CellWrite {
  readonly stmt: PerfStatement;
  readonly table: Token;
  readonly column: Token;
  readonly index: readonly Token[];
  readonly value: readonly Token[];
}

function cellWrite(stmt: PerfStatement): CellWrite | null {
  const toks = stmt.tokens;
  if (!stmt.inProcedureBody || !isIdent(toks[0]) || toks[1]?.text !== '.' || !isIdent(toks[2]) || toks[3]?.text !== '[') return null;
  let close = 4;
  for (let depth = 1; close < toks.length; close++) {
    if (toks[close].text === '[') depth++;
    else if (toks[close].text === ']' && --depth === 0) break;
  }
  if (toks[close + 1]?.text !== '=' || toks[toks.length - 1].text !== ';') return null;
  return { stmt, table: toks[0], column: toks[2], index: toks.slice(4, close), value: toks.slice(close + 2, -1) };
}

const nameOf = (t: Token): string => (t.type === 'qident' ? t.text.slice(1, -1) : t.text.replace(/^:/, '').toUpperCase());
const sameTokens = (a: readonly Token[], b: readonly Token[]): boolean =>
  a.length === b.length && a.every((t, i) => (t.type === 'word' || t.type === 'var' ? upper(t) === upper(b[i]) : t.text === b[i].text));

/** The statements `cells` of one row, as one row `UPDATE`; `undefined` where the result could differ or a comment would be lost. */
function rowUpdate(text: string, cells: readonly CellWrite[]): TextEditSpan | undefined {
  const [{ table, index, stmt }] = cells;
  // the values of one UPDATE are read before it writes
  const reads = (t: Token): boolean => isWord(t, 'SELECT') || ((isIdent(t) || t.type === 'var') && nameOf(t) === nameOf(table));
  if (cells.some((c) => c.value.length === 0 || [...c.index, ...c.value].some(reads))) return undefined;
  const end = cells[cells.length - 1].stmt.end;
  if (/--|\/\*/.test(text.slice(stmt.start, end).replace(/'(?:[^']|'')*'/g, ''))) return undefined;
  const source = (toks: readonly Token[]): string => text.slice(toks[0].start, toks[toks.length - 1].end);
  return { start: stmt.start, end, newText: `${rowTarget(cells)}((${cells.map((c) => source(c.value)).join(', ')}), ${source(index)});` };
}
const rowTarget = (cells: readonly CellWrite[]): string => `:${cells[0].table.text}.(${cells.map((c) => c.column.text).join(', ')}).UPDATE`;

/**
 * `HANA-PERF-029`: consecutive statements that write cells of one row of a table variable. Rows that follow each other
 * directly give one diagnostic, at the first of them.
 */
function checkCellWrites(ctx: PerfContext, out: AnalyzerDiagnostic[]): void {
  let rows: CellWrite[][] = [];
  let row: CellWrite[] = [];
  const report = (): void => {
    if (rows.length > 0) {
      const [first] = rows;
      const edits = rows.flatMap((cells) => rowUpdate(ctx.text, cells) ?? []);
      const title = rows.length === 1 ? 'Write the cells with one UPDATE' : edits.length === rows.length ? 'Write each row with one UPDATE' : `Write ${edits.length} of the ${rows.length} rows with one UPDATE each`;
      const what = rows.length === 1 ? `${first.length} statements write single cells of the same row of '${first[0].table.text}'. Write the row` : `${rows.length} rows of '${first[0].table.text}' are written cell by cell. Write each row`;
      push(out, 'HANA-PERF-029', 'information', `${what} in one step with ${rowTarget(first)}((<values>), <index>).`, first[0].stmt.start, first[first.length - 1].stmt.end,
        edits.length === 0 ? {} : { fixes: [{ title, kind: 'quickfix', isPreferred: true, edits }] });
    }
    rows = [];
  };
  const endRow = (): void => {
    if (row.length > 1) rows.push(row);
    else if (row.length === 1) report();
    row = [];
  };
  for (const stmt of ctx.statements) {
    const cell = cellWrite(stmt);
    const sameTable = cell && [row, ...rows].every(([c]) => !c || nameOf(c.table) === nameOf(cell.table));
    if (!sameTable || !sameTokens(row[0]?.index ?? [], cell.index) || row.some((c) => nameOf(c.column) === nameOf(cell.column))) endRow();
    if (!sameTable) report();
    if (cell && cell.index.length > 0) row.push(cell);
  }
  endRow();
  report();
}

/** Names declared as `ARRAY` (their `CARDINALITY` is the array size, not a table count). */
export function declaredArrays(statements: readonly PerfStatement[]): Set<string> {
  const out = new Set<string>();
  for (const s of statements) {
    const d = parseDeclaration(s);
    if (d && s.tokens.some((t) => isWord(t, 'ARRAY'))) for (const n of d.names) out.add(n.text.toUpperCase());
  }
  return out;
}

/** Runs the rules of this module over all statements; appends to `out`. */
export function analyzeSqlPerformance(ctx: PerfContext, out: AnalyzerDiagnostic[]): void {
  const decls = ctx.statements.map(parseDeclaration).filter((d): d is Declaration => d !== null);
  for (const stmt of ctx.statements) {
    const toks = stmt.tokens;
    const loopUnion = checkLoopUnion(stmt, out);
    if (!loopUnion) checkUnion(toks, out);
    checkSubqueryPredicates(toks, out);
    checkPredicates(toks, ctx.columnType, out);
    checkCreateTable(toks, out);
    checkCsvImport(toks, out);
    checkArrayCopies(toks, out);
    checkBusyWait(toks, out);
    checkPositionalCall(stmt, out);
    checkSelectInto(ctx, stmt, decls, out);
  }
  checkCellWrites(ctx, out);
  checkScalarSelect(ctx, out);
  checkVariables(ctx, out);
  checkParameters(ctx, out);
}
