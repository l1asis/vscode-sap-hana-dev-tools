/**
 * Row order rules: `ORDER BY` whose order SAP HANA does not keep (`performance-rules.md` `HANA-PERF-020`),
 * code that depends on such an order (`HANA-LINT-009`), and `TOP` / `ORDER BY` in a correlated subquery
 * (`syntax-rules.md` `HANA-SYN-044`).
 *
 * Token-based and offline. A statement is split into levels, one per pair of parentheses plus the statement
 * itself. A level is a query level when a `SELECT` stands directly in it (`HANA-PERF-020` definitions).
 *
 * With the workspace schema index, a view, table function or called procedure output of another file whose result
 * is sorted is an ordered source too; `findSortedResults` gives the extractor those facts (`workspace-index.md` §2.7).
 */
import { tokenize, type Token } from '../formatter/tokenizer';
import { RESERVED } from '../formatter/keywords';
import { AGGREGATE_FUNCTIONS, JOIN_STARTERS, NON_ALIAS, ORDER_SENSITIVE_CALLS, SET_OPERATORS, TABLE_CONSTRAINT_STARTERS } from './keyword-sets';
import { quoteNamePart, type ObjectReference, type ResultOrder } from './schema-index';
import { isCallArgument, type PerfStatement, type RoutineScope } from './sql-performance';
import { calleesOf, type CalleeParameter, type CalleeSource } from './sqlscript-callees';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { symbolGuard, type SqlScriptRoutine, type SqlScriptSymbol, type SqlScriptSymbolTable } from './sqlscript-symbols';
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

/** Start of the statement proper: the header of an `IF`, `ELSE` or loop is a statement of its own, with nothing after it. */
const coreStart = (toks: readonly Token[]): number => (/^(?:IF|ELSEIF|ELSE|WHILE|FOR|LOOP)$/.test(upper(toks[0])) ? toks.length : 0);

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
    const outer = outermostQuery(toks, tree, coreStart(toks));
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
  /**
   * The workspace schema index: the sorted views, table functions and procedure outputs of other files
   * (workspace-index.md §2.7) as ordered sources.
   */
  readonly source?: CalleeSource;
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

interface Scope {
  readonly start: number;
  readonly end: number;
  readonly tableFunction: boolean;
}

/** The sorted output of a procedure of another file that a `CALL` argument binds (`HANA-PERF-020` trigger 5). */
interface CalledOutput {
  /** The argument's name token. */
  readonly arg: Token;
  /** The procedure's name as the `CALL` writes it. */
  readonly callee: string;
  /** The parameter's name as its declaration writes it. */
  readonly param: string;
  readonly items?: string;
}

/**
 * A table variable whose rows come from a sorted query: assigned in this file from a query with an `ORDER BY` in its
 * outermost level, or bound by a `CALL` to the sorted output of a procedure of another file.
 */
interface OrderedVariable {
  readonly key: string;
  readonly display: string;
  /** Offsets of the statement that writes it: its own tokens are no reads. */
  readonly writeStart: number;
  readonly writeEnd: number;
  readonly scope: Scope;
  /** The sorted assignment of this file. */
  readonly local?: { readonly info: StatementInfo; readonly level: Level };
  readonly called?: CalledOutput;
  /** Usable as an ordered source: written once, no positional read. */
  eligible: boolean;
  sqlReads: number;
  /** Offsets of the SQL reads. */
  readonly readAt: number[];
  returnRead: boolean;
  explained: boolean;
}

interface OrderedSource {
  readonly label: string;
  /** A source of this file: the level holding the `ORDER BY`, and the statement tokens it indexes. */
  readonly level?: Level;
  readonly toks?: readonly Token[];
  readonly variable?: OrderedVariable;
  /** A source of another file: the `ORDER BY` items its `order` records (workspace-index.md §2.7). */
  readonly items?: string;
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
const msgCalled = (name: string, c: CalledOutput): string =>
  `'${name}' receives the sorted output '${c.param}' of ${c.callee}, but only later queries read it. SAP HANA merges the called procedure into this one, so that order is not kept. Sort in the query that returns the rows.`;
const msgCalledTableFunction = (name: string, c: CalledOutput): string =>
  `A table function's rows reach the caller in no order, so the order that '${name}' receives from ${c.callee} is lost. Sort in the query that reads the function.`;

// ---- sorted queries (workspace-index.md §2.7) ------------------------------------------------------------------------

/** One `ORDER BY` item that names a column. */
export interface SortItem {
  /** The column, normalized. */
  readonly name: string;
  /** The column as written, without its qualifier. */
  readonly text: string;
  /** `ASC` / `DESC` and `NULLS FIRST` / `NULLS LAST` as written; `''` without. */
  readonly mods: string;
}

/** The select list and the `ORDER BY` of a sorted query level. */
export interface SortedQuery {
  /**
   * The output name of each select item, in order: normalized, `'*'` for `*` and `<t>.*`, `null` for an item without
   * a name. `null` as a whole for a set operation.
   */
  readonly outputs: readonly (string | null)[] | null;
  /** The `ORDER BY` items, when each is a column name with optional `ASC` / `DESC` and `NULLS FIRST` / `LAST`. */
  readonly items: readonly SortItem[] | null;
}

/** The output name of a select item (its direct tokens): a plain name, `[AS] <alias>`, `'*'`, or `null`. */
function outputName(toks: readonly Token[], item: readonly number[]): string | null {
  const n = item.length;
  const last = toks[item[n - 1]];
  if (!last) return null;
  if (last.text === '*') return '*';
  if (!isIdent(last) || toks[item[n - 1] + 1]?.text === '(') return null;
  const plain = n % 2 === 1 && item.every((i, x) => (x % 2 === 0 ? isIdent(toks[i]) : toks[i].text === '.'));
  if (plain) return nameKey(last);
  const prev = toks[item[n - 2]];
  if (isWord(prev, 'AS')) return nameKey(last);
  if (last.type === 'word' && RESERVED.has(upper(last))) return null;
  // `<expression> <alias>`: the alias follows the end of an expression, never an operator.
  const endsExpression = prev.type === 'word' || prev.type === 'qident' || prev.type === 'number' || prev.type === 'string' || prev.text === ')';
  return endsExpression ? nameKey(last) : null;
}

/** The output names of a query level's select list, by position (`SortedQuery.outputs`). */
function selectOutputs(toks: readonly Token[], l: Level): (string | null)[] | null {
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
  return items.map((item) => outputName(toks, item));
}

/** The select list and `ORDER BY` items of a query level with an `ORDER BY`. */
function sortedQuery(toks: readonly Token[], l: Level): SortedQuery {
  const outputs = selectOutputs(toks, l);
  const last = orderClauseLast(toks, l);
  const groups: Token[][] = [[]];
  for (let i = l.byIdx + 1; i <= last; i++) {
    if (toks[i].text === ',') groups.push([]);
    else groups[groups.length - 1].push(toks[i]);
  }
  const items: SortItem[] = [];
  for (const item of groups) {
    let n = 0;
    while (isIdent(item[n]) && item[n + 1]?.text === '.' && isIdent(item[n + 2])) n += 2;
    const col = item[n];
    if (!isIdent(col) || (col.type === 'word' && RESERVED.has(upper(col)))) return { outputs, items: null };
    const mods = item.slice(n + 1);
    const m = mods.map((t) => upper(t));
    let p = 0;
    if (m[p] === 'ASC' || m[p] === 'DESC') p++;
    if (m[p] === 'NULLS' && (m[p + 1] === 'FIRST' || m[p + 1] === 'LAST')) p += 2;
    if (p !== m.length) return { outputs, items: null };
    items.push({ name: nameKey(col), text: col.text, mods: mods.map((t) => t.text).join(' ') });
  }
  return { outputs, items: items.length > 0 ? items : null };
}

/** The `ORDER BY` items of a sorted query by the position of their select item (`ResultOrder.positions`). */
type SortPositions = Omit<NonNullable<ResultOrder['positions']>, 'type'>;

/** Each item's select position, when the select list has no `*` and each item is the output name of one select item. */
function sortPositions(q: SortedQuery): SortPositions | undefined {
  const { outputs, items } = q;
  if (!outputs || !items || outputs.includes('*')) return undefined;
  const out: { column: number; mods: string }[] = [];
  for (const item of items) {
    const at = outputs.flatMap((o, k) => (o === item.name ? [k] : []));
    if (at.length !== 1) return undefined;
    out.push({ column: at[0], mods: item.mods });
  }
  return { width: outputs.length, items: out };
}

/** The positions named by `columns`, the result's columns as a reader writes them; `undefined` for another width. */
function positionsText(p: SortPositions, columns: readonly string[]): string | undefined {
  if (columns.length !== p.width) return undefined;
  return p.items.map((i) => (i.mods ? `${columns[i.column]} ${i.mods}` : columns[i.column])).join(', ');
}

/**
 * The text after `ORDER BY` that gives a reader of a sorted result the same order (workspace-index.md §2.7), or
 * `undefined`. `columns`: the result's column list as written, matched by the position of the select item; without
 * it, the select list names the result's columns.
 */
export function sortedItemsText(q: SortedQuery, columns?: readonly string[]): string | undefined {
  if (columns) {
    const p = sortPositions(q);
    return p && positionsText(p, columns);
  }
  const { outputs, items } = q;
  if (!outputs || !items) return undefined;
  const star = outputs.includes('*');
  const parts: string[] = [];
  for (const item of items) {
    if (!star && !outputs.includes(item.name)) return undefined;
    parts.push(item.mods ? `${item.text} ${item.mods}` : item.text);
  }
  return parts.join(', ');
}

/** What names the columns of a sorted result (workspace-index.md §2.7). */
export type ResultColumns =
  /** The select list: a view without a column list, a Classic `query`. */
  | { readonly kind: 'select' }
  /** A column list as written: a view's `(<columns>)`, `RETURNS TABLE (...)`, a `TABLE (...)` type. */
  | { readonly kind: 'list'; readonly columns: readonly string[] }
  /** A table type, which a reader resolves through the index. */
  | { readonly kind: 'type'; readonly type: ObjectReference }
  | { readonly kind: 'unknown' };

/** The `order` of a sorted query whose result `result` names (workspace-index.md §2.7). */
export function resultOrderOf(q: SortedQuery, result: ResultColumns): ResultOrder {
  if (result.kind === 'select' || result.kind === 'list') {
    const items = sortedItemsText(q, result.kind === 'list' ? result.columns : undefined);
    return items !== undefined ? { items } : {};
  }
  if (result.kind === 'type') {
    const p = sortPositions(q);
    return p ? { positions: { type: result.type, ...p } } : {};
  }
  return {};
}

/** The columns a declared table parameter type gives: `TABLE (<columns>)` as written, a table type by reference. */
export function declaredResult(type: string): ResultColumns {
  const toks = tokenize(type).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  if (isWord(toks[0], 'TABLE') && toks[1]?.text === '(') {
    const columns: string[] = [];
    let depth = 0;
    let first = true;
    for (let i = 2; i < toks.length; i++) {
      const t = toks[i];
      if (t.text === ')' && depth === 0) break;
      if (first) {
        // A table constraint is no column.
        if (!isIdent(t) || (t.type === 'word' && TABLE_CONSTRAINT_STARTERS.has(upper(t)))) return { kind: 'unknown' };
        columns.push(t.text);
        first = false;
      }
      if (t.text === '(') depth++;
      else if (t.text === ')') depth--;
      else if (t.text === ',' && depth === 0) first = true;
    }
    return { kind: 'list', columns };
  }
  const read = isIdent(toks[0]) ? readReference(toks, 0) : null;
  return read && read.last === toks.length - 1 ? { kind: 'type', type: read.ref } : { kind: 'unknown' };
}

/** `<col> [ASC | DESC] [NULLS FIRST | LAST]` items of a level's `ORDER BY`, as text, when each names a returned column. */
function orderItemsText(toks: readonly Token[], l: Level): string | null {
  return sortedItemsText(sortedQuery(toks, l)) ?? null;
}

// ---- query shape ---------------------------------------------------------------------------------------------------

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

/** Index of the first `GROUP BY` of a level, or -1. */
const groupByIdx = (toks: readonly Token[], l: Level): number => l.direct.find((i) => isWord(toks[i], 'GROUP') && isWord(toks[i + 1], 'BY')) ?? -1;

/** Whether the select list of a query level has an aggregate function that no `OVER` follows. */
function selectsAggregate(toks: readonly Token[], tree: LevelTree, l: Level): boolean {
  const sel = l.direct.find((i) => isWord(toks[i], 'SELECT'));
  if (sel === undefined) return false;
  const end = l.direct.find((i) => i > sel && isWord(toks[i], 'FROM')) ?? l.close;
  for (let i = sel + 1; i < end; i++) {
    if (toks[i].text === '(') {
      const inner = tree.byOpen.get(i);
      if (inner?.isQuery) i = inner.close;
      continue;
    }
    if (!isWord(toks[i]) || !AGGREGATE_FUNCTIONS.has(upper(toks[i])) || toks[i + 1]?.text !== '(') continue;
    const call = tree.byOpen.get(i + 1);
    if (call && !isWord(toks[call.close + 1], 'OVER')) return true;
  }
  return false;
}

/** Whether a query level yields at most one row (`performance-rules.md` `HANA-PERF-023`, one-row source). */
export function isOneRowQuery(toks: readonly Token[], tree: LevelTree, l: Level): boolean {
  if (!l.isQuery || l.setOp) return false;
  if (l.topIdx >= 0 && toks[l.topIdx + 1]?.text === '1') return true;
  if (l.limitIdx >= 0 && toks[l.limitIdx + 1]?.text === '1') return true;
  const from = l.direct.find((i) => isWord(toks[i], 'FROM'));
  if (from === undefined) return false;
  // `FROM DUMMY [alias]` alone
  const afterFrom = l.direct.filter((i) => i > from);
  const dummyAt = isWord(toks[afterFrom[0]], 'SYS') && toks[afterFrom[1]]?.text === '.' ? 2 : 0;
  if (upper(toks[afterFrom[dummyAt]]) === 'DUMMY' && !afterFrom.some((i) => toks[i].text === ',' || (toks[i].type === 'word' && JOIN_WORDS.has(upper(toks[i])) && toks[i + 1]?.text !== '('))) {
    return true;
  }
  return groupByIdx(toks, l) < 0 && selectsAggregate(toks, tree, l);
}

/** Last token index of a level's own content (before its `)`, or before a trailing `;` of the statement level). */
function levelEnd(toks: readonly Token[], l: Level): number {
  let e = l.close - 1;
  while (e > l.open && toks[e].text === ';') e--;
  return e;
}

/**
 * The token after whose end an `ORDER BY` of a level without one goes: before `LIMIT`, else before the first `FOR`,
 * `WITH` or `INTO` after `FROM`, else at the end of the level.
 */
function orderByInsertAfter(toks: readonly Token[], l: Level): number {
  if (l.limitIdx >= 0) return l.limitIdx - 1;
  const d = l.direct;
  const from = d.findIndex((i) => isWord(toks[i], 'FROM'));
  const stop = from < 0 ? undefined : d.slice(from + 1).find((i) => isWord(toks[i], 'FOR') || isWord(toks[i], 'WITH') || isWord(toks[i], 'INTO'));
  return stop !== undefined ? stop - 1 : levelEnd(toks, l);
}

/** Whether the rows of a level may be sorted by a column that its select list does not return. */
function sortsByAnyColumn(toks: readonly Token[], tree: LevelTree, l: Level): boolean {
  const distinct = l.direct.some((i, k) => isWord(toks[i], 'DISTINCT') && l.direct.slice(0, k).every((p) => !isWord(toks[p], 'FROM')));
  return !distinct && groupByIdx(toks, l) < 0 && !selectsAggregate(toks, tree, l);
}

interface Construct {
  readonly name: string;
  readonly idx: number;
  /** The fix sorts the rows of the level, not the argument or window of a call. */
  readonly sortsLevel: boolean;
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
    out.push({ name: upper(toks[rowLimit]), idx: rowLimit, sortsLevel: true, insertAfter: orderByInsertAfter(toks, p), lead: ' ' });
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
    out.push({ name: upper(toks[i]), idx: i, sortsLevel: false, insertAfter: empty ? win.open : win.close - 1, lead: empty ? '' : ' ' });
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

/** The names of every CTE of a statement, at any level. */
function statementCtes(toks: readonly Token[], tree: LevelTree): Set<string> {
  const out = new Set<string>();
  for (const l of tree.all) for (const name of cteDefinitions(toks, l).keys()) out.add(name);
  return out;
}

// ---- sources of other files (workspace-index.md §2.7) ---------------------------------------------------------------

/** `[<database> .] [<schema> .] <name>` at `i` as a reference of the index; `null` for a longer path or `a.b::c`. */
function readReference(toks: readonly Token[], i: number): { ref: ObjectReference; parts: number; last: number } | null {
  const parts: Token[] = [toks[i]];
  let j = i;
  while (toks[j + 1]?.text === '.' && isIdent(toks[j + 2])) {
    parts.push(toks[j + 2]);
    j += 2;
  }
  const after = toks[j + 1];
  if (parts.length > 3 || (after?.type === 'sysvar' && after.start === toks[j].end)) return null;
  const name = nameKey(parts[parts.length - 1]);
  const ref: ObjectReference = parts.length > 1 ? { schema: nameKey(parts[parts.length - 2]), name } : { name };
  return { ref, parts: parts.length, last: j };
}

/**
 * The `order` of the views or table functions of other files that a reference names (`HANA-LINT-009` ordered sources):
 * every match resolves through synonyms to one kind, and all record the same `order`; otherwise `undefined`.
 */
function indexedOrder(source: CalleeSource, ref: ObjectReference): { kind: 'view' | 'function'; order: ResultOrder } | undefined {
  const found = source.index.lookup(ref).filter((o) => o.file !== source.file);
  if (found.length === 0) return undefined;
  let out: { kind: 'view' | 'function'; order: ResultOrder } | undefined;
  for (const o of found) {
    const { object, complete } = source.index.follow(o);
    if (!complete || !object.order || object.file === source.file) return undefined;
    const kind = object.kind === 'view' ? 'view' : object.kind === 'function' && object.returns === 'TABLE' ? 'function' : null;
    if (!kind) return undefined;
    if (out && (out.kind !== kind || JSON.stringify(out.order) !== JSON.stringify(object.order))) return undefined;
    out ??= { kind, order: object.order };
  }
  return out;
}

/**
 * The column names of the table type of other files that a reference names: every match resolves through synonyms to
 * a table type whose columns are read in full and in a certain order, all with the same names; otherwise `undefined`.
 */
function tableTypeColumns(source: CalleeSource, ref: ObjectReference): string[] | undefined {
  const found = source.index.lookup(ref).filter((o) => o.file !== source.file);
  let names: string[] | undefined;
  for (const o of found) {
    const { object, complete } = source.index.follow(o);
    if (!complete || object.kind !== 'tableType' || !object.columns || object.columnsOrdered === false || !source.index.knowsEveryColumn(object)) return undefined;
    const these = object.columns.map((c) => c.name);
    if (names && JSON.stringify(names) !== JSON.stringify(these)) return undefined;
    names ??= these;
  }
  return names;
}

/**
 * The text after `ORDER BY` that a reader of a sorted result writes (workspace-index.md §2.7): `items`, or `positions`
 * named by the columns of their table type; `undefined` when neither gives it.
 */
function orderText(order: ResultOrder, source: CalleeSource | undefined): string | undefined {
  if (order.items !== undefined) return order.items;
  const p = order.positions;
  const columns = p && source ? tableTypeColumns(source, p.type) : undefined;
  return p && columns ? positionsText(p, columns.map(quoteNamePart)) : undefined;
}

// ---- shared preparation --------------------------------------------------------------------------------------------

interface Prepared {
  readonly infos: readonly StatementInfo[];
  /** Table variables assigned from a sorted query, and the sorted outputs of called procedures they receive. */
  readonly variables: readonly OrderedVariable[];
  /** `OUT` / `INOUT` parameters assigned from a sorted query. */
  readonly outputs: readonly OrderedVariable[];
}

/**
 * Counts the reads of `v` in its scope outside the statement that writes it, and clears `eligible` when another
 * statement writes it bare or reads it positionally (`HANA-PERF-020` trigger 4).
 */
function scanReads(ctx: RowOrderContext, headerDeclStarts: ReadonlySet<number>, v: OrderedVariable): void {
  const scopeToks = ctx.codeTokens.filter((t) => t.start >= v.scope.start && t.end <= v.scope.end);
  for (let k = 0; k < scopeToks.length && v.eligible; k++) {
    const t = scopeToks[k];
    if (t.start >= v.writeStart && t.end <= v.writeEnd) continue;
    const prev = scopeToks[k - 1];
    let first = -1;
    if (t.type === 'var' && nameKey(t) === v.key) first = k;
    else if (t.type === 'qident' && prev?.text === ':' && prev.end === t.start && nameKey(t) === v.key) first = k - 1;
    else if (isIdent(t) && nameKey(t) === v.key && prev?.text !== '.' && prev?.text !== ':') {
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
    else {
      v.sqlReads++;
      v.readAt.push(t.start);
    }
  }
}

/**
 * Whole-name `CALL` arguments bound to a sorted `OUT` / `INOUT` parameter of the callee (`HANA-PERF-020` trigger 5),
 * as variables of the routine that calls it. A procedure of another file is sorted by its `order` in the index; one of
 * this file by `sorted`, the outputs of this file that its body assigns from a sorted query.
 */
function calledOutputs(
  ctx: RowOrderContext,
  scopeOf: (offset: number) => Scope,
  scan: (v: OrderedVariable) => void,
  sorted: readonly OrderedVariable[]
): OrderedVariable[] {
  const { source, statements, scopes, codeTokens, text } = ctx;
  if (!/\bcall\b/i.test(text)) return [];
  const table = sqlScriptSymbolsOf(text);
  if (table.calls.length === 0) return [];
  const callees = calleesOf(table, source);
  /** The order of an output of a procedure of this file, as the index records one of another file. */
  const localOrder = (routine: SqlScriptRoutine, p: CalleeParameter): ResultOrder | undefined => {
    const v = sorted.find((x) => x.eligible && x.local && x.key === p.name && x.scope.start >= routine.start && x.scope.start <= routine.end);
    if (!v?.local) return undefined;
    const type = p.symbol?.detail.type;
    const result: ResultColumns = type ? declaredResult(text.slice(type.start, type.end)) : { kind: 'unknown' };
    return resultOrderOf(sortedQuery(v.local.info.toks, v.local.level), result);
  };
  const out: OrderedVariable[] = [];
  for (const call of table.calls) {
    const callee = callees.of(call);
    if (!callee) continue;
    const stmt = statements.find((s) => call.nameStart >= s.start && call.nameStart < s.end);
    if (!stmt || !stmt.inProcedureBody) continue;
    const routine = scopes.find((x) => stmt.start >= x.start && stmt.start <= x.end);
    const found: OrderedVariable[] = [];
    for (const arg of call.args) {
      const named = arg.parameter;
      const p = named !== null ? callee.parameters.find((x) => x.name === named.name) : callee.parameters[arg.index];
      if (!p || p.mode === 'IN') continue;
      const order = callee.routine ? localOrder(callee.routine, p) : p.order;
      if (!order) continue;
      const value = codeTokens.filter((t) => t.start >= arg.value.start && t.end <= arg.value.end);
      if (value.length !== 1 || !isIdent(value[0])) continue;
      const key = nameKey(value[0]);
      // The caller's own output: an outermost call keeps the order.
      if (routine?.params?.some((x) => x.mode !== 'IN' && nameKey(x.name) === key)) continue;
      const items = orderText(order, source);
      found.push({
        key,
        display: value[0].text,
        writeStart: stmt.start,
        writeEnd: stmt.end,
        scope: scopeOf(stmt.start),
        called: {
          arg: value[0],
          callee: text.slice(call.nameStart, call.nameEnd),
          param: p.label,
          ...(items !== undefined ? { items } : {}),
        },
        eligible: true,
        sqlReads: 0,
        readAt: [],
        returnRead: false,
        explained: false,
      });
    }
    for (const v of found) {
      // Bound twice by one call: written twice.
      if (found.some((w) => w !== v && w.key === v.key)) v.eligible = false;
      else scan(v);
      out.push(v);
    }
  }
  return out;
}

/** `withCalls`: also the outputs of called procedures (`HANA-PERF-020` trigger 5). */
function prepare(ctx: RowOrderContext, withCalls = true): Prepared & { readonly scopeOf: (offset: number) => Scope } {
  const { statements, scopes } = ctx;
  const infos: StatementInfo[] = [];
  for (const stmt of statements) {
    const toks = stmt.tokens;
    if (!toks.some((t) => isWord(t, 'SELECT'))) continue;
    const tree = buildLevels(toks);
    const core = coreStart(toks);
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

  const scopeOf = (offset: number): Scope => {
    const s = scopes.find((x) => offset >= x.start && offset <= x.end);
    return s ? { start: s.start, end: s.end, tableFunction: s.tableFunction === true } : { start: 0, end: ctx.text.length, tableFunction: false };
  };
  const headerDeclStarts = new Set(statements.filter((s) => s.headerDeclaration).map((s) => s.start));
  const scan = (v: OrderedVariable): void => scanReads(ctx, headerDeclStarts, v);

  // Table variables and outputs assigned from a sorted query (HANA-PERF-020 trigger 4, HANA-LINT-009 ordered sources).
  const variables: OrderedVariable[] = [];
  const outputs: OrderedVariable[] = [];
  for (const info of infos) {
    const { stmt, toks, outer, core } = info;
    if (info.kind !== 'assign' || !stmt.inProcedureBody || !outer || outer.orderIdx < 0) continue;
    const target = toks[core];
    const key = nameKey(target);
    const routine = scopes.find((x) => stmt.start >= x.start && stmt.start <= x.end);
    const output = routine?.params?.some((p) => p.mode !== 'IN' && nameKey(p.name) === key) === true;
    const v: OrderedVariable = {
      key,
      display: target.text,
      writeStart: stmt.start,
      writeEnd: stmt.end,
      scope: scopeOf(stmt.start),
      local: { info, level: outer },
      eligible: true,
      sqlReads: 0,
      readAt: [],
      returnRead: false,
      explained: false,
    };
    scan(v);
    (output ? outputs : variables).push(v);
  }
  if (withCalls) variables.push(...calledOutputs(ctx, scopeOf, scan, outputs));
  return { infos, variables, outputs, scopeOf };
}

// ---- positional reads (HANA-LINT-009 trigger 3) ---------------------------------------------------------------------

/** The reads of table variables by a fixed index: an integer literal, or `RECORD_COUNT` of the same variable. */
class PositionalReads {
  private readonly table: SqlScriptSymbolTable;
  private readonly code: readonly Token[];
  private readonly isCertain: (symbol: SqlScriptSymbol) => boolean;
  /** Token indices by offset. */
  private readonly indexOf: ReadonlyMap<number, number>;

  constructor(private readonly ctx: RowOrderContext) {
    this.code = ctx.codeTokens;
    this.table = sqlScriptSymbolsOf(ctx.text);
    this.isCertain = symbolGuard(this.table);
    this.indexOf = new Map(this.code.map((t, i) => [t.start, i]));
  }

  /**
   * The first read by a fixed index after `writeEnd` of the table variable that the assignment to `target` fills:
   * from its `:` to its `]`. `undefined` when there is none, when another statement writes the variable, when the
   * routine checks for a single row, and when the variable may be a sorted table variable.
   */
  of(target: Token, writeEnd: number): { readonly start: number; readonly end: number } | undefined {
    const symbol = this.table.occurrences.find((o) => o.start === target.start && o.kind === 'definite')?.symbol;
    if (!symbol || !this.isCertain(symbol) || symbol.detail.initializer) return undefined;
    const occurrences = this.table.occurrences.filter((o) => o.symbol === symbol && o.kind === 'definite');
    if (occurrences.some((o) => o.access === 'write' && !o.declaration && o.start !== target.start)) return undefined;
    // An implicit table variable is declared by its first write.
    if (symbol.kind === 'table-variable' && symbol.start !== target.start) return undefined;
    const reads = occurrences.filter((o) => o.access === 'read');
    if (reads.some((o) => this.checksOneRow(o.tokenStart))) return undefined;
    for (const o of reads) {
      if (o.tokenStart < writeEnd) continue;
      const end = this.fixedIndexEnd(o.tokenStart, symbol);
      if (end !== undefined) return this.mayBeSorted(symbol) ? undefined : { start: o.tokenStart, end };
    }
    return undefined;
  }

  /** The index after the reference at the offset `start`: `:lt` is one token, `:"lt"` two. -1 for a bare name. */
  private after(start: number): number {
    const i = this.indexOf.get(start);
    if (i === undefined) return -1;
    if (this.code[i].type === 'var') return i + 1;
    return this.code[i].text === ':' ? i + 2 : -1;
  }

  /** Whether the reference at `start` is in `RECORD_COUNT(:<t>)` before `= 1`, `<> 1`, `!= 1` or `> 1`. */
  private checksOneRow(start: number): boolean {
    const after = this.after(start);
    const i = this.indexOf.get(start);
    if (after < 0 || i === undefined) return false;
    return (
      this.code[i - 1]?.text === '(' && isWord(this.code[i - 2], 'RECORD_COUNT') && this.code[after]?.text === ')' &&
      /^(?:=|<>|!=|>)$/.test(this.code[after + 1]?.text ?? '') && this.code[after + 2]?.text === '1'
    );
  }

  /** The offset after the `]` of `:<t>[.<column>][<fixed index>]` at `start`. */
  private fixedIndexEnd(start: number, symbol: SqlScriptSymbol): number | undefined {
    const { code } = this;
    let k = this.after(start);
    if (k < 0) return undefined;
    if (code[k]?.text === '.' && isIdent(code[k + 1])) k += 2;
    if (code[k]?.text !== '[') return undefined;
    k++;
    if (code[k]?.type === 'number' && /^\d+$/.test(code[k].text)) k++;
    else if (isWord(code[k], 'RECORD_COUNT') && code[k + 1]?.text === '(' && code[k + 2]) {
      const inner = code[k + 2].start;
      if (!this.table.occurrences.some((o) => o.tokenStart === inner && o.symbol === symbol)) return undefined;
      k = this.after(inner);
      if (k < 0 || code[k]?.text !== ')') return undefined;
      k++;
    } else return undefined;
    return code[k]?.text === ']' ? code[k].end : undefined;
  }

  /** Whether the declared type of the variable has a search key, or names a type that is not known for certain. */
  private mayBeSorted(symbol: SqlScriptSymbol): boolean {
    const span = symbol.detail.type;
    if (!span) return symbol.kind !== 'table-variable';
    const toks = this.code.filter((t) => t.start >= span.start && t.end <= span.end);
    if (toks.some((t, i) => isWord(t, 'SEARCH') && isWord(toks[i + 1], 'KEY'))) return true;
    if (isWord(toks[0], 'TABLE') && toks[1]?.text === '(') return false;
    const at = isWord(toks[0], 'TABLE') && isWord(toks[1], 'LIKE') ? 2 : 0;
    const read = isIdent(toks[at]) ? readReference(toks, at) : null;
    return !read || calleesOf(this.table, this.ctx.source).types.hasSearchKey(read.ref) !== false;
  }
}

// ---- the rules -----------------------------------------------------------------------------------------------------

/** `HANA-PERF-020` and `HANA-LINT-009` over the statements of one SQL / SQLScript document. */
export function analyzeRowOrder(ctx: RowOrderContext, out: AnalyzerDiagnostic[]): void {
  const { infos, variables, scopeOf } = prepare(ctx);
  if (infos.length === 0 && variables.length === 0) return;
  const source = ctx.source;
  const variableFor = (tok: Token): OrderedVariable | undefined =>
    variables.find((v) => v.eligible && v.key === nameKey(tok) && tok.start >= v.scope.start && tok.end <= v.scope.end && tok.start > v.writeEnd);

  // HANA-LINT-009 trigger 2: order-dependent reads of sorted sources.
  const relied = new Set<Level>();
  /** The sources are explained by a finding that depends on their order. */
  const rely = (sources: readonly OrderedSource[]): void => {
    for (const s of sources) {
      if (s.level) relied.add(s.level);
      if (s.variable) s.variable.explained = true;
    }
  };

  const ctesOf = new Map<StatementInfo, Set<string>>();
  /** The ordered sources that the query level `p` of a statement reads. */
  const orderedSources = (info: StatementInfo, p: Level): OrderedSource[] => {
    const { toks, tree } = info;
    const sources: OrderedSource[] = [];
    for (const c of p.children) {
      if (c.isQuery && c.orderIdx >= 0 && isFromSourceParen(toks, p, c.open)) sources.push({ level: c, toks, label: 'the subquery' });
    }
    const own = cteDefinitions(toks, p);
    for (const i of p.direct) {
      const t = toks[i];
      const prev = toks[i - 1];
      const fromPos = isWord(prev, 'FROM') || isWord(prev, 'JOIN') || (prev?.text === ',' && inFromClause(toks, p, i));
      if (!fromPos) continue;
      if (t.type === 'var') {
        const v = variableFor(t);
        if (v?.local) sources.push({ level: v.local.level, toks: v.local.info.toks, label: `'${v.display}'`, variable: v });
        else if (v?.called) sources.push({ label: `'${v.display}'`, variable: v, ...(v.called.items !== undefined ? { items: v.called.items } : {}) });
      } else if (isIdent(t)) {
        const bare = toks[i + 1]?.text !== '.' && toks[i + 1]?.text !== '(';
        const cte = bare ? own.get(nameKey(t)) : undefined;
        if (cte) {
          if (cte.orderIdx >= 0) sources.push({ level: cte, toks, label: `'${t.text}'` });
          continue;
        }
        if (!source) continue;
        const read = readReference(toks, i);
        if (!read) continue;
        let ctes = ctesOf.get(info);
        if (!ctes) ctesOf.set(info, (ctes = statementCtes(toks, tree)));
        if (read.parts === 1 && ctes.has(read.ref.name)) continue;
        const sorted = indexedOrder(source, read.ref);
        if (!sorted) continue;
        const written = ctx.text.slice(t.start, toks[read.last].end);
        const items = orderText(sorted.order, source);
        sources.push({ label: `the ${sorted.kind} ${written}`, ...(items !== undefined ? { items } : {}) });
      }
    }
    return sources;
  };

  /** The fix that gives the query level `p`, or a call in it, the order of its only source. */
  const addOrderByFix = (info: StatementInfo, p: Level, sources: readonly OrderedSource[], c: Pick<Construct, 'sortsLevel' | 'insertAfter' | 'lead'>): CodeFixSuggestion[] => {
    const { toks, tree } = info;
    const only = sources.length === 1 && !p.setOp && singleFromItem(toks, p) ? sources[0] : undefined;
    const items = !only ? null : only.level && only.toks ? orderItemsText(only.toks, only.level) : (only.items ?? null);
    if (!items || (c.sortsLevel && !sortsByAnyColumn(toks, tree, p))) return [];
    const at = toks[c.insertAfter].end;
    return [{ title: `Add 'ORDER BY ${items}'`, kind: 'quickfix', isPreferred: false, edits: [{ start: at, end: at, newText: `${c.lead}ORDER BY ${items}` }] }];
  };

  for (const info of infos) {
    const { toks, tree } = info;
    for (const p of tree.all) {
      if (!p.isQuery || p.orderIdx >= 0) continue;
      const found = constructs(toks, tree, p);
      if (found.length === 0) continue;
      const sources = orderedSources(info, p);
      if (sources.length === 0) continue;
      rely(sources);
      for (const c of found) {
        out.push({
          ruleId: 'HANA-LINT-009',
          category: 'lint',
          severity: 'warning',
          message: `${c.name} depends on row order, but the ORDER BY of ${sources[0].label} is not kept here. Add ORDER BY to this query.`,
          start: toks[c.idx].start,
          end: toks[c.idx].end,
          fixes: addOrderByFix(info, p, sources, c),
        });
      }
    }
  }

  // HANA-LINT-009 trigger 3: a fixed row of a table variable that a sorted source fills.
  let reads: PositionalReads | undefined;
  for (const info of ctx.text.includes('[') ? infos : []) {
    const { stmt, toks, tree, outer, core } = info;
    if (info.kind !== 'assign' || !stmt.inProcedureBody || !outer || outer.orderIdx >= 0 || limitsRows(outer) || isOneRowQuery(toks, tree, outer)) continue;
    const sources = orderedSources(info, outer);
    if (sources.length === 0) continue;
    reads ??= new PositionalReads(ctx);
    const read = reads.of(toks[core], stmt.end);
    if (!read) continue;
    rely(sources);
    const written = ctx.text.slice(read.start, read.end).replace(/\s+/g, ' ');
    out.push({
      ruleId: 'HANA-LINT-009',
      category: 'lint',
      severity: 'warning',
      message: `${written} picks a row by its position, but the query that fills '${toks[core].text}' does not keep the ORDER BY of ${sources[0].label}. Add ORDER BY to that query.`,
      start: read.start,
      end: read.end,
      fixes: addOrderByFix(info, outer, sources, { sortsLevel: true, insertAfter: orderByInsertAfter(toks, outer), lead: ' ' }),
    });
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

  // HANA-PERF-020 triggers 4 and 5, HANA-LINT-009 trigger 1 (RETURN :<t>).
  /** A read in a statement whose outermost query has an `ORDER BY` of its own: the caller sorts the rows itself. */
  const sortsItself = (offset: number): boolean => {
    const info = infos.find((i) => offset >= i.stmt.start && offset < i.stmt.end);
    return !!info?.outer && info.outer.orderIdx >= 0;
  };
  for (const v of variables) {
    if (!v.eligible) continue;
    if (v.called) {
      const { arg } = v.called;
      if (v.returnRead && v.scope.tableFunction) {
        out.push({ ruleId: 'HANA-LINT-009', category: 'lint', severity: 'warning', message: msgCalledTableFunction(v.display, v.called), start: arg.start, end: arg.end, fixes: [] });
      } else if (!v.explained && !v.returnRead && v.sqlReads > 0 && !v.readAt.every(sortsItself)) {
        out.push({ ruleId: 'HANA-PERF-020', category: 'performance', severity: 'information', message: msgCalled(v.display, v.called), start: arg.start, end: arg.end, fixes: [] });
      }
      continue;
    }
    if (!v.local || limitsRows(v.local.level)) continue;
    const { info, level } = v.local;
    const toks = info.toks;
    if (v.returnRead && v.scope.tableFunction) {
      out.push({ ruleId: 'HANA-LINT-009', category: 'lint', severity: 'warning', message: MSG_TABLE_FUNCTION, start: toks[level.orderIdx].start, end: toks[level.byIdx].end, fixes: [] });
      continue;
    }
    if (v.explained || relied.has(level) || v.returnRead || v.sqlReads === 0) continue;
    pushPerf(out, toks, level, msgVariable(v.display));
  }
}

// ---- facts for the workspace index (workspace-index.md §2.7) -------------------------------------------------------

/** The sorted results of one SQL / SQLScript text: what the workspace index records as `order`. */
export interface SortedResults {
  /** The outermost query of each view statement with an `ORDER BY`, in text order. */
  readonly views: readonly SortedQuery[];
  /** Table functions whose only `RETURN` returns a sorted result: the routine's scope and the query. */
  readonly returns: readonly { readonly start: number; readonly end: number; readonly query: SortedQuery }[];
  /** `OUT` / `INOUT` parameters assigned once from a sorted query: the routine's scope, the normalized name, the query. */
  readonly outputs: readonly { readonly start: number; readonly end: number; readonly param: string; readonly query: SortedQuery }[];
}

/** The index of the `RETURN` that starts a statement after its prefix, or -1. */
function returnIndex(toks: readonly Token[]): number {
  if (!toks.some((t) => isWord(t, 'RETURN'))) return -1;
  const core = coreStart(toks);
  return isWord(toks[core], 'RETURN') ? core : -1;
}

/** The sorted results of the statements of one text (workspace-index.md §2.7). Reads no index. */
export function findSortedResults(ctx: RowOrderContext): SortedResults {
  const { infos, variables, outputs } = prepare({ ...ctx, source: undefined }, false);
  const views: SortedQuery[] = [];
  for (const info of infos) if (info.kind === 'view' && info.outer && info.outer.orderIdx >= 0) views.push(sortedQuery(info.toks, info.outer));

  const returns: { start: number; end: number; query: SortedQuery }[] = [];
  for (const scope of ctx.scopes) {
    if (!scope.tableFunction) continue;
    const found = ctx.statements.filter((s) => s.start >= scope.start && s.end <= scope.end && returnIndex(s.tokens) >= 0);
    if (found.length !== 1) continue;
    const stmt = found[0];
    const info = infos.find((i) => i.stmt === stmt);
    if (info) {
      if (info.kind === 'return' && info.outer && info.outer.orderIdx >= 0) returns.push({ start: scope.start, end: scope.end, query: sortedQuery(info.toks, info.outer) });
      continue;
    }
    // RETURN :<t>
    const r = returnIndex(stmt.tokens);
    const t = stmt.tokens[r + 1];
    const rest = stmt.tokens[r + 2];
    if (t?.type !== 'var' || (rest !== undefined && rest.text !== ';')) continue;
    const v = variables.find((x) => x.eligible && x.local && x.key === nameKey(t) && t.start >= x.scope.start && t.end <= x.scope.end && t.start > x.writeEnd);
    if (v?.local) returns.push({ start: scope.start, end: scope.end, query: sortedQuery(v.local.info.toks, v.local.level) });
  }

  const outs: { start: number; end: number; param: string; query: SortedQuery }[] = [];
  for (const v of outputs) {
    if (v.eligible && v.local) outs.push({ start: v.scope.start, end: v.scope.end, param: v.key, query: sortedQuery(v.local.info.toks, v.local.level) });
  }
  return { views, returns, outputs: outs };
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
