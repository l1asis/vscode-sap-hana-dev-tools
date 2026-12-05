/**
 * Row order rules: `ORDER BY` whose order SAP HANA does not keep (`performance-rules.md` `HANA-PERF-020`),
 * code that depends on such an order (`HANA-LINT-009`), and `TOP` / `ORDER BY` in a correlated subquery
 * (`syntax-rules.md` `HANA-SYN-044`).
 *
 * Token-based and offline. A statement is split into levels, one per pair of parentheses plus the statement
 * itself. A level is a query level when a `SELECT` stands directly in it (`HANA-PERF-020` definitions).
 */
import { tokenize, type Token } from '../formatter/tokenizer';
import { RESERVED } from '../formatter/keywords';
import { JOIN_STARTERS, NON_ALIAS, ORDER_SENSITIVE_CALLS, SET_OPERATORS } from './keyword-sets';
import { isCallArgument, type PerfStatement, type RoutineScope } from './sql-performance';
import type { AnalyzerDiagnostic, CodeFixSuggestion } from './types';

const upper = (t: Token | undefined): string => (t ? t.text.toUpperCase() : '');
const isWord = (t: Token | undefined, kw?: string): boolean =>
  !!t && t.type === 'word' && (kw === undefined || t.text.toUpperCase() === kw);
const isIdent = (t: Token | undefined): boolean => !!t && (t.type === 'word' || t.type === 'qident');
const JOIN_WORDS: ReadonlySet<string> = new Set(JOIN_STARTERS);

/** A name as SAP HANA compares it: unquoted upper-cased, quoted exactly. `:x` / `:"x"` give the variable's name. */
export function nameKey(t: Token): string {
  let text = t.text;
  if (t.type === 'var') text = text.slice(1);
  if (text.startsWith('"') && text.endsWith('"') && text.length >= 2) return text.slice(1, -1).replace(/""/g, '"');
  return text.toUpperCase();
}

// ---------------------------------------------------------------------------
// Levels
// ---------------------------------------------------------------------------

export interface Level {
  /** Index of the opening `(`, -1 for the statement level. */
  readonly open: number;
  /** Index of the closing `)`, or the token count when it is missing (and for the statement level). */
  close: number;
  readonly parent: Level | null;
  readonly children: Level[];
  /** Indices of the tokens that stand directly in this level (its own parentheses excluded). */
  readonly direct: number[];
  isQuery: boolean;
  /** `ORDER` of a direct `ORDER BY` that is not `SIBLING ORDER BY`, or -1. */
  orderIdx: number;
  /** `BY` of that `ORDER BY`, or -1. */
  byIdx: number;
  topIdx: number;
  limitIdx: number;
  setOp: boolean;
}

export interface LevelTree {
  readonly root: Level;
  /** The level that holds each token directly; a `(` / `)` belongs to the level around it. */
  readonly levelOf: readonly Level[];
  /** The level opened by the `(` at an index. */
  readonly byOpen: ReadonlyMap<number, Level>;
  readonly all: readonly Level[];
}

function newLevel(open: number, parent: Level | null): Level {
  return { open, close: -1, parent, children: [], direct: [], isQuery: false, orderIdx: -1, byIdx: -1, topIdx: -1, limitIdx: -1, setOp: false };
}

export function buildLevels(toks: readonly Token[]): LevelTree {
  const root = newLevel(-1, null);
  root.close = toks.length;
  const levelOf: Level[] = new Array<Level>(toks.length);
  const byOpen = new Map<number, Level>();
  const all: Level[] = [root];
  const stack: Level[] = [root];
  for (let i = 0; i < toks.length; i++) {
    const cur = stack[stack.length - 1];
    const text = toks[i].text;
    if (text === '(' && toks[i].type === 'punct') {
      levelOf[i] = cur;
      const child = newLevel(i, cur);
      cur.children.push(child);
      byOpen.set(i, child);
      all.push(child);
      stack.push(child);
    } else if (text === ')' && toks[i].type === 'punct' && stack.length > 1) {
      stack.pop();
      cur.close = i;
      levelOf[i] = stack[stack.length - 1];
    } else {
      levelOf[i] = cur;
      cur.direct.push(i);
    }
  }
  for (const l of stack) if (l.close < 0) l.close = toks.length;

  for (const l of all) {
    const d = l.direct;
    for (let k = 0; k < d.length; k++) {
      const t = toks[d[k]];
      if (t.type !== 'word') continue;
      const w = t.text.toUpperCase();
      if (w === 'SELECT') l.isQuery = true;
      else if (w === 'ORDER' && isWord(toks[d[k + 1]], 'BY') && !isWord(toks[d[k - 1]], 'SIBLING') && l.orderIdx < 0) {
        l.orderIdx = d[k];
        l.byIdx = d[k + 1];
      } else if (w === 'TOP' && l.topIdx < 0) {
        const p = upper(toks[d[k - 1]]);
        if (p === 'SELECT' || ((p === 'DISTINCT' || p === 'ALL') && isWord(toks[d[k - 2]], 'SELECT'))) l.topIdx = d[k];
      } else if (w === 'LIMIT' && l.limitIdx < 0) l.limitIdx = d[k];
      else if (SET_OPERATORS.has(w)) l.setOp = true;
    }
  }
  return { root, levelOf, byOpen, all };
}

const limitsRows = (l: Level): boolean => l.topIdx >= 0 || l.limitIdx >= 0;

/** Index of the last token of a level's `ORDER BY` clause (before `LIMIT`, `OFFSET`, `FOR`, `WITH`, `INTO`, `;`). */
function orderClauseLast(toks: readonly Token[], l: Level): number {
  let stop = l.close;
  for (const i of l.direct) {
    if (i <= l.byIdx) continue;
    const w = upper(toks[i]);
    if (toks[i].text === ';' || (toks[i].type === 'word' && (w === 'LIMIT' || w === 'OFFSET' || w === 'FOR' || w === 'WITH' || w === 'INTO'))) {
      stop = i;
      break;
    }
  }
  return Math.max(l.byIdx, stop - 1);
}

/** Start of the statement proper after an `IF ... THEN`, `ELSEIF ... THEN`, `ELSE`, `WHILE ... DO`, `FOR ... DO` prefix. */
function coreStart(toks: readonly Token[], tree: LevelTree): number {
  const w0 = upper(toks[0]);
  if (w0 === 'ELSE') return 1;
  const stop = w0 === 'IF' || w0 === 'ELSEIF' ? 'THEN' : w0 === 'WHILE' || w0 === 'FOR' ? 'DO' : '';
  if (!stop) return 0;
  for (const i of tree.root.direct) if (isWord(toks[i], stop)) return i + 1;
  return toks.length;
}

/** The outermost query of a statement (`HANA-PERF-020` definitions), or null. */
function outermostQuery(toks: readonly Token[], tree: LevelTree, core: number): Level | null {
  const root = tree.root;
  if (root.isQuery) return root;
  if (root.setOp) return null;
  const child = root.children.find((c) => c.isQuery && c.open >= core);
  if (!child) return null;
  const before = root.direct.filter((i) => i >= core && i < child.open);
  const after = root.direct.filter((i) => i > child.close && toks[i].text !== ';');
  if (after.some((i) => SET_OPERATORS.has(upper(toks[i])))) return null;
  const w = before.map((i) => upper(toks[i]));
  if (before.length === 0) return child;
  if (before.length === 2 && isIdent(toks[before[0]]) && toks[before[1]].text === '=') return child;
  if (before.length === 1 && w[0] === 'RETURN') return child;
  if (w[0] === 'INSERT' || w[0] === 'UPSERT' || w[0] === 'REPLACE') return child;
  if (w[0] === 'EXPORT' && w[w.length - 1] === 'FROM') return child;
  if ((w[0] === 'CREATE' || w[0] === 'VIEW') && w[w.length - 1] === 'AS') return child;
  if (w[0] === 'DECLARE' && w[w.length - 1] === 'FOR') return child;
  return null;
}

type StatementKind = 'view' | 'stored' | 'assign' | 'return' | 'other';

function statementKind(toks: readonly Token[], core: number, viewQuery: boolean): StatementKind {
  if (viewQuery) return 'view';
  const w0 = upper(toks[core]);
  if (w0 === 'VIEW') return 'view';
  if (w0 === 'CREATE') {
    for (let i = core + 1; i < Math.min(toks.length, core + 6); i++) {
      const w = upper(toks[i]);
      if (w === 'VIEW') return 'view';
      if (w === 'TABLE') return 'stored';
      if (w === 'AS' || toks[i].text === '(') break;
    }
    return 'other';
  }
  if (w0 === 'INSERT' || w0 === 'UPSERT' || w0 === 'REPLACE') return 'stored';
  if (w0 === 'RETURN') return 'return';
  if (isIdent(toks[core]) && toks[core + 1]?.text === '=') return 'assign';
  return 'other';
}

// ---------------------------------------------------------------------------
// Correlation (HANA-SYN-044)
// ---------------------------------------------------------------------------

/** Names declared by the table references of one level: `FROM` / join items, `UPDATE` and `MERGE` targets. */
function declaredNames(toks: readonly Token[], tree: LevelTree, l: Level): Set<string> {
  const out = new Set<string>();
  const d = l.direct;
  const parseItems = (start: number, list: boolean): void => {
    let j = start;
    for (;;) {
      if (isWord(toks[j], 'LATERAL')) j++;
      let tableName: string | null = null;
      const t = toks[j];
      if (!t) return;
      if (t.text === '(') {
        const child = tree.byOpen.get(j);
        if (!child) return;
        j = child.close + 1;
      } else if (t.type === 'var') {
        tableName = nameKey(t);
        j++;
      } else if (isIdent(t)) {
        while (toks[j + 1]?.text === '.' && isIdent(toks[j + 2])) j += 2;
        tableName = nameKey(toks[j]);
        j++;
        if (toks[j]?.text === '(') {
          const call = tree.byOpen.get(j);
          if (!call) return;
          j = call.close + 1;
        }
      } else {
        return;
      }
      let alias: Token | undefined;
      if (isWord(toks[j], 'AS') && isIdent(toks[j + 1])) {
        alias = toks[j + 1];
        j += 2;
      } else if (toks[j]?.type === 'qident' || (isWord(toks[j]) && !NON_ALIAS.has(upper(toks[j])) && !RESERVED.has(upper(toks[j])))) {
        alias = toks[j];
        j++;
      }
      const name = alias ? nameKey(alias) : tableName;
      if (name) out.add(name);
      if (!list || toks[j]?.text !== ',' || tree.levelOf[j] !== l) return;
      j++;
    }
  };
  for (let k = 0; k < d.length; k++) {
    const i = d[k];
    const w = toks[i].type === 'word' ? upper(toks[i]) : '';
    if (w === 'FROM') parseItems(i + 1, true);
    else if (w === 'JOIN') parseItems(i + 1, false);
    else if (w === 'UPDATE' && !isWord(toks[d[k - 1]], 'FOR')) parseItems(i + 1, false);
    else if (w === 'INTO' && isWord(toks[d[k - 1]], 'MERGE')) parseItems(i + 1, false);
    else if (w === 'USING' && d.slice(0, k).some((p) => isWord(toks[p], 'MERGE'))) parseItems(i + 1, false);
  }
  return out;
}

/**
 * Whether a nested query level refers to a name that only an enclosing level declares: a two-part reference
 * `<q>.<column>` whose `<q>` appears nowhere inside the level except as a qualifier.
 */
function isCorrelated(toks: readonly Token[], tree: LevelTree, l: Level, declCache: Map<Level, Set<string>>): boolean {
  if (l.parent === null) return false;
  const qualifiers = new Set<string>();
  const others = new Set<string>();
  for (let i = l.open + 1; i < l.close; i++) {
    const t = toks[i];
    if (!isIdent(t)) continue;
    const prev = toks[i - 1]?.text;
    // `FROM <schema>.<table>`: a schema, not a column qualifier.
    const p = upper(toks[i - 1]);
    const tableRef = p === 'FROM' || p === 'JOIN' || p === 'UPDATE' || p === 'INTO' || p === 'USING';
    const isQualifier =
      toks[i + 1]?.text === '.' && isIdent(toks[i + 2]) && prev !== '.' && prev !== ':' && !tableRef &&
      toks[i + 3]?.text !== '.' && toks[i + 3]?.text !== '(';
    if (isQualifier) qualifiers.add(nameKey(t));
    else if (toks[i + 1]?.text !== '.') others.add(nameKey(t));
  }
  const candidates = [...qualifiers].filter((q) => !others.has(q));
  if (candidates.length === 0) return false;
  for (let a: Level | null = l.parent; a; a = a.parent) {
    if (!a.isQuery && a.parent !== null) continue;
    let names = declCache.get(a);
    if (!names) {
      names = declaredNames(toks, tree, a);
      declCache.set(a, names);
    }
    if (candidates.some((q) => names!.has(q))) return true;
  }
  return false;
}

const isLateral = (toks: readonly Token[], l: Level): boolean => isWord(toks[l.open - 1], 'LATERAL');
/** `SOURCE (<query>)` of a hierarchy function: its `ORDER BY` orders siblings and is kept. */
const isHierarchySource = (toks: readonly Token[], l: Level): boolean => isWord(toks[l.open - 1], 'SOURCE');

/** Splits code tokens at `;` outside parentheses; each piece keeps its `;`. */
function splitStatements(toks: readonly Token[]): Token[][] {
  const out: Token[][] = [];
  let cur: Token[] = [];
  let depth = 0;
  for (const t of toks) {
    if (t.text === '(') depth++;
    else if (t.text === ')') depth = Math.max(0, depth - 1);
    cur.push(t);
    if (t.text === ';' && depth === 0) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/**
 * `HANA-SYN-044`: `TOP` or `ORDER BY` in a correlated subquery. `tokens` are the code tokens of one SQL section;
 * offsets are shifted by `baseOffset`. `isBlocked` skips tokens that a structural error already covers.
 */
export function checkCorrelatedTopOrderBy(
  tokens: readonly Token[],
  baseOffset: number,
  isBlocked: (tok: Token) => boolean,
  diagnostics: AnalyzerDiagnostic[]
): void {
  for (const toks of splitStatements(tokens)) {
    if (!toks.some((t) => isWord(t, 'SELECT'))) continue;
    const tree = buildLevels(toks);
    const outer = outermostQuery(toks, tree, coreStart(toks, tree));
    const declCache = new Map<Level, Set<string>>();
    for (const l of tree.all) {
      if (!l.isQuery || l === tree.root || l === outer || isLateral(toks, l)) continue;
      if (l.topIdx < 0 && l.orderIdx < 0) continue;
      if (!isCorrelated(toks, tree, l, declCache)) continue;
      const first = l.topIdx >= 0 ? l.topIdx : l.orderIdx;
      const last = l.topIdx >= 0 ? l.topIdx : l.byIdx;
      if (isBlocked(toks[first])) continue;
      diagnostics.push({
        ruleId: 'HANA-SYN-044',
        category: 'syntax',
        severity: 'warning',
        message:
          'A correlated subquery cannot use TOP or ORDER BY (SAP HANA SQL error 309). Number the rows with ROW_NUMBER() in a derived table and filter on that number, or use an aggregate.',
        start: baseOffset + toks[first].start,
        end: baseOffset + toks[last].end,
        fixes: [],
      });
    }
  }
}

// ---------------------------------------------------------------------------
// HANA-PERF-020 / HANA-LINT-009
// ---------------------------------------------------------------------------

export interface RowOrderContext {
  readonly text: string;
  readonly codeTokens: readonly Token[];
  readonly statements: readonly PerfStatement[];
  readonly scopes: readonly RoutineScope[];
  /** The text is the `query` of a Classic `.hdbview` `[XSC]`. */
  readonly viewQuery?: boolean;
}

interface StatementInfo {
  readonly stmt: PerfStatement;
  readonly toks: readonly Token[];
  readonly tree: LevelTree;
  readonly core: number;
  readonly outer: Level | null;
  readonly kind: StatementKind;
  readonly declCache: Map<Level, Set<string>>;
}

/** A table variable assigned from a query with an `ORDER BY` in its outermost level. */
interface OrderedVariable {
  readonly key: string;
  readonly display: string;
  readonly info: StatementInfo;
  readonly level: Level;
  readonly scope: { start: number; end: number; tableFunction: boolean };
  /** Usable as an ordered source: assigned once, no positional read. */
  eligible: boolean;
  sqlReads: number;
  returnRead: boolean;
  explained: boolean;
}

interface OrderedSource {
  /** Level holding the `ORDER BY` and the statement tokens it indexes. */
  readonly level: Level;
  readonly toks: readonly Token[];
  readonly label: string;
  readonly variable?: OrderedVariable;
}

const REMOVE_TITLE = 'Remove ORDER BY';

function removeOrderByFix(toks: readonly Token[], l: Level): CodeFixSuggestion[] {
  const last = orderClauseLast(toks, l);
  const before = toks[l.orderIdx - 1];
  if (!before) return [];
  return [{ title: REMOVE_TITLE, kind: 'quickfix', isPreferred: false, edits: [{ start: before.end, end: toks[last].end, newText: '' }] }];
}

function pushPerf(out: AnalyzerDiagnostic[], toks: readonly Token[], l: Level, message: string): void {
  out.push({
    ruleId: 'HANA-PERF-020',
    category: 'performance',
    severity: 'information',
    message,
    start: toks[l.orderIdx].start,
    end: toks[l.byIdx].end,
    fixes: removeOrderByFix(toks, l),
  });
}

const MSG_SUBQUERY = 'ORDER BY in a subquery does not sort the outer result, and SAP HANA may skip it. Sort in the outermost query.';
const MSG_VIEW = 'ORDER BY in a view definition does not sort the queries that read the view. Sort in those queries.';
const MSG_STORED = 'ORDER BY does not order the stored rows: a table keeps no row order. Sort when you read the table.';
const MSG_TABLE_FUNCTION =
  "A table function's rows reach the caller in no order, so this ORDER BY is lost. Sort in the query that reads the function.";
const msgVariable = (name: string): string =>
  `'${name}' is only read by later queries, which SAP HANA merges into one statement, so this ORDER BY is not kept. Sort in the query that returns the rows.`;

/** Output names of a query level's select list, or `'*'` when it returns every column. */
function selectOutputs(toks: readonly Token[], l: Level): Set<string> | '*' | null {
  if (l.setOp) return null;
  const d = l.direct;
  let k = d.findIndex((i) => isWord(toks[i], 'SELECT'));
  if (k < 0) return null;
  k++;
  if (isWord(toks[d[k]], 'DISTINCT') || isWord(toks[d[k]], 'ALL')) k++;
  if (isWord(toks[d[k]], 'TOP')) k += 2;
  const items: number[][] = [[]];
  for (; k < d.length; k++) {
    const i = d[k];
    const w = upper(toks[i]);
    if (toks[i].type === 'word' && (w === 'FROM' || w === 'INTO')) break;
    if (toks[i].text === ',') items.push([]);
    else items[items.length - 1].push(i);
  }
  const out = new Set<string>();
  for (const item of items) {
    const last = toks[item[item.length - 1]];
    if (!last) continue;
    if (last.text === '*') return '*';
    if (!isIdent(last) || toks[item[item.length - 1] + 1]?.text === '(') continue;
    out.add(nameKey(last));
  }
  return out;
}

/** `<col> [ASC | DESC] [NULLS FIRST | LAST]` items of a level's `ORDER BY`, as text, when each names a returned column. */
function orderItemsText(toks: readonly Token[], l: Level): string | null {
  const outputs = selectOutputs(toks, l);
  if (!outputs) return null;
  const last = orderClauseLast(toks, l);
  const items: Token[][] = [[]];
  for (let i = l.byIdx + 1; i <= last; i++) {
    if (toks[i].text === ',') items.push([]);
    else items[items.length - 1].push(toks[i]);
  }
  const parts: string[] = [];
  for (const item of items) {
    let n = 0;
    while (isIdent(item[n]) && item[n + 1]?.text === '.' && isIdent(item[n + 2])) n += 2;
    const col = item[n];
    if (!isIdent(col) || (col.type === 'word' && RESERVED.has(upper(col)))) return null;
    if (outputs !== '*' && !outputs.has(nameKey(col))) return null;
    const mods = item.slice(n + 1);
    const m = mods.map((t) => upper(t));
    let p = 0;
    if (m[p] === 'ASC' || m[p] === 'DESC') p++;
    if (m[p] === 'NULLS' && (m[p + 1] === 'FIRST' || m[p + 1] === 'LAST')) p += 2;
    if (p !== m.length) return null;
    parts.push([col.text, ...mods.map((t) => t.text)].join(' '));
  }
  return parts.length > 0 ? parts.join(', ') : null;
}

/** Whether the `FROM` clause of a level has exactly one item (no join word, no `,` list). */
function singleFromItem(toks: readonly Token[], l: Level): boolean {
  const d = l.direct;
  const from = d.findIndex((i) => isWord(toks[i], 'FROM'));
  if (from < 0) return false;
  for (let k = from + 1; k < d.length; k++) {
    const t = toks[d[k]];
    const w = upper(t);
    if (t.type === 'word' && (w === 'WHERE' || w === 'GROUP' || w === 'HAVING' || w === 'ORDER' || w === 'LIMIT' || w === 'WINDOW')) break;
    if (t.text === ',' || (t.type === 'word' && JOIN_WORDS.has(w))) return false;
  }
  return true;
}

/** Last token index of a level's own content (before its `)`, or before a trailing `;` of the statement level). */
function levelEnd(toks: readonly Token[], l: Level): number {
  let e = l.close - 1;
  while (e > l.open && toks[e].text === ';') e--;
  return e;
}

interface Construct {
  readonly name: string;
  readonly idx: number;
  /** Token after whose end ` ORDER BY ...` goes, and the text before it. */
  readonly insertAfter: number;
  readonly lead: string;
}

/** Order-dependent constructs of a level without an `ORDER BY` of its own (`HANA-LINT-009` trigger 2). */
function constructs(toks: readonly Token[], tree: LevelTree, p: Level): Construct[] {
  const out: Construct[] = [];
  const d = p.direct;
  const rowLimit = p.topIdx >= 0 ? p.topIdx : p.limitIdx;
  if (rowLimit >= 0) {
    let insertAfter = -1;
    if (p.limitIdx >= 0) insertAfter = p.limitIdx - 1;
    else {
      const from = d.findIndex((i) => isWord(toks[i], 'FROM'));
      const stop = from < 0 ? -1 : d.slice(from + 1).find((i) => isWord(toks[i], 'FOR') || isWord(toks[i], 'WITH') || isWord(toks[i], 'INTO'));
      insertAfter = stop !== undefined && stop >= 0 ? stop - 1 : levelEnd(toks, p);
    }
    out.push({ name: upper(toks[rowLimit]), idx: rowLimit, insertAfter, lead: ' ' });
  }
  for (const i of d) {
    if (!isWord(toks[i]) || !ORDER_SENSITIVE_CALLS.has(upper(toks[i])) || toks[i + 1]?.text !== '(') continue;
    const args = tree.byOpen.get(i + 1);
    if (!args) continue;
    let win: Level | undefined = args;
    if (upper(toks[i]) !== 'STRING_AGG') {
      if (!isWord(toks[args.close + 1], 'OVER') || toks[args.close + 2]?.text !== '(') continue;
      win = tree.byOpen.get(args.close + 2);
      if (!win) continue;
    }
    if (win.orderIdx >= 0) continue;
    const empty = win.close === win.open + 1;
    out.push({ name: upper(toks[i]), idx: i, insertAfter: empty ? win.open : win.close - 1, lead: empty ? '' : ' ' });
  }
  return out;
}

/** Whether `(` at `open` is a table reference of the level's `FROM` clause. */
function isFromSourceParen(toks: readonly Token[], p: Level, open: number): boolean {
  const prev = toks[open - 1];
  if (isWord(prev, 'FROM') || isWord(prev, 'JOIN') || isWord(prev, 'LATERAL')) return true;
  return prev?.text === ',' && inFromClause(toks, p, open);
}

function inFromClause(toks: readonly Token[], p: Level, idx: number): boolean {
  let inFrom = false;
  for (const i of p.direct) {
    if (i >= idx) break;
    const w = upper(toks[i]);
    if (toks[i].type !== 'word') continue;
    if (w === 'FROM') inFrom = true;
    else if (w === 'WHERE' || w === 'GROUP' || w === 'HAVING' || w === 'ORDER' || w === 'LIMIT' || SET_OPERATORS.has(w)) inFrom = false;
  }
  return inFrom;
}

/** CTE definitions of a query level: `<name> [(<columns>)] AS (<query>)` after a direct `WITH`. */
function cteDefinitions(toks: readonly Token[], p: Level): Map<string, Level> {
  const out = new Map<string, Level>();
  const withIdx = p.direct.find((i) => isWord(toks[i], 'WITH'));
  if (withIdx === undefined) return out;
  for (const c of p.children) {
    if (c.open < withIdx || !c.isQuery || !isWord(toks[c.open - 1], 'AS')) continue;
    let n = c.open - 2;
    if (toks[n]?.text === ')') {
      const columns = p.children.find((x) => x.close === n);
      if (!columns) continue;
      n = columns.open - 1;
    }
    if (isIdent(toks[n])) out.set(nameKey(toks[n]), c);
  }
  return out;
}

/** `HANA-PERF-020` and `HANA-LINT-009` over the statements of one SQL / SQLScript document. */
export function analyzeRowOrder(ctx: RowOrderContext, out: AnalyzerDiagnostic[]): void {
  const { codeTokens, statements, scopes } = ctx;
  const infos: StatementInfo[] = [];
  for (const stmt of statements) {
    const toks = stmt.tokens;
    if (!toks.some((t) => isWord(t, 'SELECT'))) continue;
    const tree = buildLevels(toks);
    const core = coreStart(toks, tree);
    if (core >= toks.length) continue;
    infos.push({
      stmt,
      toks,
      tree,
      core,
      outer: outermostQuery(toks, tree, core),
      kind: statementKind(toks, core, ctx.viewQuery === true && statements.length === 1),
      declCache: new Map(),
    });
  }
  if (infos.length === 0) return;

  const scopeOf = (offset: number): { start: number; end: number; tableFunction: boolean } => {
    const s = scopes.find((x) => offset >= x.start && offset <= x.end);
    return s ? { start: s.start, end: s.end, tableFunction: s.tableFunction === true } : { start: 0, end: ctx.text.length, tableFunction: false };
  };
  const headerDeclStarts = new Set(statements.filter((s) => s.headerDeclaration).map((s) => s.start));

  // Table variables assigned from a sorted query (HANA-PERF-020 trigger 4, HANA-LINT-009 ordered sources).
  const variables: OrderedVariable[] = [];
  for (const info of infos) {
    const { stmt, toks, outer, core } = info;
    if (info.kind !== 'assign' || !stmt.inProcedureBody || !outer || outer.orderIdx < 0) continue;
    const target = toks[core];
    const key = nameKey(target);
    const scope = scopeOf(stmt.start);
    const routine = scopes.find((x) => stmt.start >= x.start && stmt.start <= x.end);
    if (routine?.params?.some((p) => p.mode !== 'IN' && nameKey(p.name) === key)) continue;
    const v: OrderedVariable = { key, display: target.text, info, level: outer, scope, eligible: true, sqlReads: 0, returnRead: false, explained: false };
    const scopeToks = codeTokens.filter((t) => t.start >= scope.start && t.end <= scope.end);
    for (let k = 0; k < scopeToks.length && v.eligible; k++) {
      const t = scopeToks[k];
      if (t.start >= stmt.start && t.end <= stmt.end) continue;
      const prev = scopeToks[k - 1];
      let first = -1;
      if (t.type === 'var' && nameKey(t) === key) first = k;
      else if (t.type === 'qident' && prev?.text === ':' && prev.end === t.start && nameKey(t) === key) first = k - 1;
      else if (isIdent(t) && nameKey(t) === key && prev?.text !== '.' && prev?.text !== ':') {
        // A bare occurrence writes or redeclares the variable; a declaration is not a write.
        if (!isWord(prev, 'DECLARE') && !headerDeclStarts.has(t.start)) v.eligible = false;
        continue;
      }
      if (first < 0) continue;
      const next = scopeToks[k + 1];
      if (next?.text === '.' || next?.text === '[' || isCallArgument(scopeToks, first, k)) {
        v.eligible = false;
        continue;
      }
      const before = scopeToks[first - 1];
      const fn = upper(scopeToks[first - 2]);
      if (before?.text === '(' && next?.text === ')' && (fn === 'RECORD_COUNT' || fn === 'IS_EMPTY' || fn === 'CARDINALITY')) continue;
      if (isWord(before, 'RETURN')) v.returnRead = true;
      else v.sqlReads++;
    }
    variables.push(v);
  }
  const variableFor = (tok: Token): OrderedVariable | undefined =>
    variables.find((v) => v.eligible && v.key === nameKey(tok) && tok.start >= v.scope.start && tok.end <= v.scope.end && tok.start > v.info.stmt.end);

  // HANA-LINT-009 trigger 2: order-dependent reads of sorted sources.
  const relied = new Set<Level>();
  for (const info of infos) {
    const { toks, tree } = info;
    for (const p of tree.all) {
      if (!p.isQuery || p.orderIdx >= 0) continue;
      const found = constructs(toks, tree, p);
      if (found.length === 0) continue;
      const sources: OrderedSource[] = [];
      for (const c of p.children) {
        if (c.isQuery && c.orderIdx >= 0 && isFromSourceParen(toks, p, c.open)) sources.push({ level: c, toks, label: 'the subquery' });
      }
      const ctes = cteDefinitions(toks, p);
      for (const i of p.direct) {
        const t = toks[i];
        const prev = toks[i - 1];
        const fromPos = isWord(prev, 'FROM') || isWord(prev, 'JOIN') || (prev?.text === ',' && inFromClause(toks, p, i));
        if (!fromPos) continue;
        if (t.type === 'var') {
          const v = variableFor(t);
          if (v) sources.push({ level: v.level, toks: v.info.toks, label: `'${v.display}'`, variable: v });
        } else if (isIdent(t) && toks[i + 1]?.text !== '.' && toks[i + 1]?.text !== '(') {
          const cte = ctes.get(nameKey(t));
          if (cte && cte.orderIdx >= 0) sources.push({ level: cte, toks, label: `'${t.text}'` });
        }
      }
      if (sources.length === 0) continue;
      for (const s of sources) {
        relied.add(s.level);
        if (s.variable) s.variable.explained = true;
      }
      const single = sources.length === 1 && !p.setOp && singleFromItem(toks, p) ? orderItemsText(sources[0].toks, sources[0].level) : null;
      for (const c of found) {
        const fixes: CodeFixSuggestion[] = single
          ? [{
              title: `Add 'ORDER BY ${single}'`,
              kind: 'quickfix',
              isPreferred: false,
              edits: [{ start: toks[c.insertAfter].end, end: toks[c.insertAfter].end, newText: `${c.lead}ORDER BY ${single}` }],
            }]
          : [];
        out.push({
          ruleId: 'HANA-LINT-009',
          category: 'lint',
          severity: 'warning',
          message: `${c.name} depends on row order, but the ORDER BY of ${sources[0].label} is not kept here. Add ORDER BY to this query.`,
          start: toks[c.idx].start,
          end: toks[c.idx].end,
          fixes,
        });
      }
    }
  }

  // HANA-PERF-020 triggers 1-3 and HANA-LINT-009 trigger 1 (RETURN <query>).
  for (const info of infos) {
    const { toks, tree, outer, kind } = info;
    for (const l of tree.all) {
      if (!l.isQuery || l.orderIdx < 0 || limitsRows(l)) continue;
      if (l === outer) {
        if (kind === 'view') pushPerf(out, toks, l, MSG_VIEW);
        else if (kind === 'stored') pushPerf(out, toks, l, MSG_STORED);
        else if (kind === 'return' && scopeOf(info.stmt.start).tableFunction) {
          out.push({ ruleId: 'HANA-LINT-009', category: 'lint', severity: 'warning', message: MSG_TABLE_FUNCTION, start: toks[l.orderIdx].start, end: toks[l.byIdx].end, fixes: [] });
        }
        continue;
      }
      if (l === tree.root || relied.has(l) || isLateral(toks, l) || isHierarchySource(toks, l)) continue;
      if (isCorrelated(toks, tree, l, info.declCache)) continue;
      pushPerf(out, toks, l, MSG_SUBQUERY);
    }
  }

  // HANA-PERF-020 trigger 4 and HANA-LINT-009 trigger 1 (RETURN :<t>).
  for (const v of variables) {
    if (!v.eligible || limitsRows(v.level)) continue;
    const toks = v.info.toks;
    if (v.returnRead && v.scope.tableFunction) {
      out.push({ ruleId: 'HANA-LINT-009', category: 'lint', severity: 'warning', message: MSG_TABLE_FUNCTION, start: toks[v.level.orderIdx].start, end: toks[v.level.byIdx].end, fixes: [] });
      continue;
    }
    if (v.explained || relied.has(v.level) || v.returnRead || v.sqlReads === 0) continue;
    pushPerf(out, toks, v.level, msgVariable(v.display));
  }
}

/**
 * `HANA-PERF-020` trigger 2 in CDS sources (`.hdbdd` `[XSC]`, `.hdbcds` `[XSA]` `[HDI]`): the `ORDER BY` of a
 * `VIEW <name> AS SELECT ...` at the view's own parenthesis depth, without a `LIMIT` before the view's `;`.
 */
export function analyzeCdsRowOrder(text: string): AnalyzerDiagnostic[] {
  const toks = tokenize(text, { slashComments: true }).filter(
    (t) => t.type !== 'lineComment' && t.type !== 'blockComment' && t.type !== 'raw'
  );
  const out: AnalyzerDiagnostic[] = [];
  let depth = 0;
  let viewDepth = -1;
  let orderIdx = -1;
  let hasLimit = false;
  const finish = (end: number): void => {
    if (viewDepth >= 0 && orderIdx >= 0 && !hasLimit && toks[orderIdx - 1]) {
      let last = end - 1;
      while (last > orderIdx + 1 && toks[last].text === ';') last--;
      out.push({
        ruleId: 'HANA-PERF-020',
        category: 'performance',
        severity: 'information',
        message: MSG_VIEW,
        start: toks[orderIdx].start,
        end: toks[orderIdx + 1].end,
        fixes: [{ title: REMOVE_TITLE, kind: 'quickfix', isPreferred: false, edits: [{ start: toks[orderIdx - 1].end, end: toks[last].end, newText: '' }] }],
      });
    }
    viewDepth = -1;
    orderIdx = -1;
    hasLimit = false;
  };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.text === '(') depth++;
    else if (t.text === ')') depth = Math.max(0, depth - 1);
    if (viewDepth < 0) {
      if (isWord(t, 'VIEW') && isIdent(toks[i + 1]) && toks[i - 1]?.text !== '.' && toks[i + 1]?.text !== ':') viewDepth = depth;
      continue;
    }
    if (depth !== viewDepth) continue;
    if (t.text === ';') {
      finish(i);
      continue;
    }
    if (isWord(t, 'ORDER') && isWord(toks[i + 1], 'BY') && orderIdx < 0) orderIdx = i;
    else if (isWord(t, 'LIMIT')) hasLimit = true;
  }
  finish(toks.length);
  return out;
}
