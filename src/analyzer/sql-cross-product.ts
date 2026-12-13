/**
 * `HANA-PERF-023`: cross product without a relating condition (`performance-rules.md` §3)
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Token-based and offline. Per query level, the sources of the `FROM` clause are grouped by the conditions that relate
 * them; a group that nothing relates to the main group is reported once. A `FROM` clause of a form the rule does not
 * read, or a `WHERE` conjunct with an unqualified column, silences the whole level.
 */
import type { Token } from '../formatter/tokenizer';
import { RESERVED, TYPES } from '../formatter/keywords';
import { AGGREGATE_FUNCTIONS, EXPR_INFIX_DIRECT, JOIN_STARTERS, NON_ALIAS, QUERY_CLAUSES, RESERVED_OPERANDS, SET_OPERATORS, WORD_OPERATORS } from './keyword-sets';
import { buildLevels, nameKey, type Level, type LevelTree } from './sql-order-by';
import type { PerfStatement } from './sql-performance';
import type { AnalyzerDiagnostic } from './types';

const upper = (t: Token | undefined): string => (t ? t.text.toUpperCase() : '');
const isWord = (t: Token | undefined, kw?: string): boolean =>
  !!t && t.type === 'word' && (kw === undefined || t.text.toUpperCase() === kw);
const isIdent = (t: Token | undefined): boolean => !!t && (t.type === 'word' || t.type === 'qident');
const JOIN_WORDS: ReadonlySet<string> = new Set(JOIN_STARTERS);
/** Words that end a `FROM` clause or a `WHERE` condition of a query level. */
const CLAUSE_ENDS: ReadonlySet<string> = new Set(QUERY_CLAUSES);

const COMMA_MESSAGE = (label: string): string =>
  `'${label}' is not related to the other FROM items by any WHERE condition, so every row is paired with every row of the others (cross product). Add the join condition, or write CROSS JOIN if the cross product is intended.`;
const JOIN_MESSAGE =
  'Join condition does not relate the joined sides, so every row is paired with every row of the other side (cross product). Compare columns of both sides, or write CROSS JOIN if the cross product is intended.';

/** Thrown when a `FROM` clause has a form the rule does not read: the level stays silent. */
const BAIL = Symbol('bail');

interface Source {
  readonly first: number;
  readonly last: number;
  /** Names the source answers to: its alias, or its name and last name part. */
  readonly keys: readonly string[];
  readonly label: string;
  readonly kind: 'table' | 'one-row' | 'function';
  /** Token range `[open, close]` of a derived table or of a call's arguments. */
  readonly inner: readonly [number, number] | null;
  /** `ON` token and the last token of the condition, when the source is the right side of `JOIN ... ON`. */
  on?: readonly [number, number];
}

/** A join whose `ON` condition decides whether its sides are related. */
interface OnJoin {
  readonly left: readonly number[];
  readonly right: number;
  readonly start: number;
  readonly end: number;
}

class UnionFind {
  private readonly parent: number[];
  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
  }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }
  union(xs: readonly number[]): void {
    for (let k = 1; k < xs.length; k++) this.parent[this.find(xs[k])] = this.find(xs[0]);
  }
}

/** Whether a token is inside a query level nested in `l` (not directly in `l` or in its non-query parentheses). */
function inNestedQuery(tree: LevelTree, i: number, l: Level): boolean {
  for (let x: Level | null = tree.levelOf[i]; x && x !== l; x = x.parent) if (x.isQuery) return true;
  return false;
}

/** A column reference without a qualifier: not a function name, keyword, type, typed literal or variable. */
function isUnqualifiedColumn(toks: readonly Token[], i: number): boolean {
  const t = toks[i];
  if (!isIdent(t)) return false;
  const prev = toks[i - 1];
  const next = toks[i + 1];
  if (prev?.text === '.' || prev?.text === ':' || next?.text === '.' || next?.text === '(') return false;
  if (t.type === 'qident') return true;
  const u = upper(t);
  if (RESERVED.has(u) || TYPES.has(u) || RESERVED_OPERANDS.has(u) || WORD_OPERATORS.has(u) || EXPR_INFIX_DIRECT.has(u) || u === 'THEN') return false;
  if (next?.type === 'string') return false; // DATE '2026-01-01'
  if (isWord(prev, 'AS')) return false; // CAST(x AS <type>)
  return true;
}

/** Qualifiers of the `<q>.<column>` references in `[from, to]` (`:<table_variable>.<column>` too), each as its dotted name key. */
function qualifierKeys(toks: readonly Token[], from: number, to: number): string[] {
  const out: string[] = [];
  for (let i = from; i <= to; i++) {
    if (!(isIdent(toks[i]) || toks[i].type === 'var') || toks[i - 1]?.text === '.' || toks[i - 1]?.text === ':') continue;
    const parts = [nameKey(toks[i])];
    let j = i;
    while (j + 2 <= to && toks[j + 1]?.text === '.' && isIdent(toks[j + 2])) {
      parts.push(nameKey(toks[j + 2]));
      j += 2;
    }
    if (parts.length > 1 && toks[j + 1]?.text !== '(') out.push(parts.slice(0, -1).join('.'));
    i = j;
  }
  return out;
}

/** Splits `[from, to]` at the top-level `AND`s of a condition (not the `AND` of `BETWEEN`, not inside `CASE`). */
function conjuncts(toks: readonly Token[], tree: LevelTree, from: number, to: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = from;
  let between = false;
  let caseDepth = 0;
  for (let i = from; i <= to; i++) {
    const t = toks[i];
    if (t.text === '(') {
      const c = tree.byOpen.get(i);
      if (c) i = c.close;
      continue;
    }
    const u = t.type === 'word' ? upper(t) : '';
    if (u === 'CASE') caseDepth++;
    else if (u === 'END' && caseDepth > 0) caseDepth--;
    else if (u === 'BETWEEN') between = true;
    else if (u === 'AND' && caseDepth === 0) {
      if (between) between = false;
      else {
        if (i > start) out.push([start, i - 1]);
        start = i + 1;
      }
    }
  }
  if (to >= start) out.push([start, to]);
  return out;
}

/** Whether a derived table's query yields at most one row (`performance-rules.md` `HANA-PERF-023`, one-row source). */
function isOneRowQuery(toks: readonly Token[], tree: LevelTree, c: Level): boolean {
  if (!c.isQuery || c.setOp) return false;
  if (c.topIdx >= 0 && toks[c.topIdx + 1]?.text === '1') return true;
  if (c.limitIdx >= 0 && toks[c.limitIdx + 1]?.text === '1') return true;
  const d = c.direct;
  const sel = d.find((i) => isWord(toks[i], 'SELECT'));
  const from = d.find((i) => isWord(toks[i], 'FROM'));
  if (sel === undefined || from === undefined) return false;
  // `FROM DUMMY [alias]` alone
  const afterFrom = d.filter((i) => i > from);
  const dummyAt = isWord(toks[afterFrom[0]], 'SYS') && toks[afterFrom[1]]?.text === '.' ? 2 : 0;
  if (upper(toks[afterFrom[dummyAt]]) === 'DUMMY' && !afterFrom.some((i) => toks[i].text === ',' || (toks[i].type === 'word' && JOIN_WORDS.has(upper(toks[i])) && toks[i + 1]?.text !== '('))) {
    return true;
  }
  if (d.some((i) => isWord(toks[i], 'GROUP') && isWord(toks[i + 1], 'BY'))) return false;
  for (let i = sel + 1; i < from; i++) {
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

/** Index of the token after the end of a condition that starts at `from` (a terminator, or `end`). */
function conditionEnd(toks: readonly Token[], tree: LevelTree, from: number, end: number, stops: (i: number) => boolean): number {
  let i = from;
  while (i < end) {
    if (toks[i].text === '(') {
      const c = tree.byOpen.get(i);
      i = c ? c.close + 1 : end;
      continue;
    }
    if (toks[i].text === ';' || stops(i)) return i;
    i++;
  }
  return end;
}

/** Checks the query of one `SELECT` of level `l`, whose tokens end before `end`. */
function checkSelect(toks: readonly Token[], tree: LevelTree, l: Level, fromIdx: number, end: number, out: AnalyzerDiagnostic[]): void {
  const sources: Source[] = [];
  const onJoins: OnJoin[] = [];
  /** Sources related by a `CROSS` / `NATURAL` / `USING` join or a join cardinality of `ONE`. */
  const linked: number[][] = [];
  let j = fromIdx + 1;

  const isJoinStart = (i: number): boolean =>
    toks[i]?.type === 'word' && JOIN_WORDS.has(upper(toks[i])) && toks[i + 1]?.text !== '(';

  const source = (): number => {
    const t = toks[j];
    if (!t || j >= end || isWord(t, 'LATERAL')) throw BAIL;
    const first = j;
    let keys: string[] = [];
    let label = t.text;
    let kind: Source['kind'] = 'table';
    let inner: [number, number] | null = null;
    if (t.text === '(') {
      const c = tree.byOpen.get(j);
      if (!c || !c.isQuery || c.close >= toks.length) throw BAIL; // parenthesized join tree, a missing `)`
      if (isOneRowQuery(toks, tree, c)) kind = 'one-row';
      inner = [c.open, c.close];
      label = '(subquery)';
      j = c.close + 1;
    } else if (t.type === 'var') {
      keys = [nameKey(t)];
      j++;
    } else if (isIdent(t) && !(t.type === 'word' && RESERVED.has(upper(t)))) {
      const parts = [nameKey(t)];
      while (toks[j + 1]?.text === '.' && isIdent(toks[j + 2])) {
        parts.push(nameKey(toks[j + 2]));
        j += 2;
      }
      label = toks.slice(first, j + 1).map((x) => x.text).join('');
      j++;
      if (toks[j]?.text === '(') {
        const call = tree.byOpen.get(j);
        if (!call || call.close >= toks.length) throw BAIL;
        kind = 'function';
        inner = [call.open, call.close];
        j = call.close + 1;
      } else if (parts[parts.length - 1] === 'DUMMY' && (parts.length === 1 || (parts.length === 2 && parts[0] === 'SYS'))) {
        kind = 'one-row';
      }
      if (toks[j]?.text === '[' || toks[j]?.text === ':' || toks[j]?.type === 'sysvar') throw BAIL;
      keys = [parts[parts.length - 1], parts.join('.')];
      for (;;) {
        const w = upper(toks[j]);
        if ((w === 'PARTITION' || w === 'TABLESAMPLE') && toks[j].type === 'word') {
          j++;
          if (isWord(toks[j], 'BERNOULLI') || isWord(toks[j], 'SYSTEM')) j++;
          const g = toks[j]?.text === '(' ? tree.byOpen.get(j) : undefined;
          if (!g || g.close >= toks.length) throw BAIL;
          j = g.close + 1;
        } else if (w === 'WITH' && isWord(toks[j + 1], 'ORDINALITY')) {
          j += 2;
        } else if ((w === 'FOR' && (isWord(toks[j + 1], 'SYSTEM_TIME') || isWord(toks[j + 1], 'APPLICATION_TIME'))) || (w === 'AS' && isWord(toks[j + 1], 'OF'))) {
          throw BAIL;
        } else {
          break;
        }
      }
    } else {
      throw BAIL;
    }
    let alias: Token | undefined;
    if (isWord(toks[j], 'AS') && isIdent(toks[j + 1])) {
      alias = toks[j + 1];
      j += 2;
    } else if (j < end && (toks[j]?.type === 'qident' || (isWord(toks[j]) && !NON_ALIAS.has(upper(toks[j])) && !RESERVED.has(upper(toks[j]))))) {
      alias = toks[j];
      j++;
    }
    if (alias) {
      keys = [nameKey(alias)];
      label = alias.text;
    }
    sources.push({ first, last: j - 1, keys, label, kind, inner });
    return sources.length - 1;
  };

  const fromEnds = (i: number): boolean =>
    i >= end || toks[i].text === ';' || (toks[i].type === 'word' && CLAUSE_ENDS.has(upper(toks[i])));

  // FROM clause: `item (, item)*`, an item being `source (join source [ON ... | USING (...)])*`.
  for (;;) {
    const item: number[] = [source()];
    while (isJoinStart(j)) {
      let conditionless = false;
      let oneCard = false;
      for (;;) {
        const w = upper(toks[j]);
        if (w === 'NATURAL' || w === 'CROSS') conditionless = true;
        else if (w === 'ONE') oneCard = true;
        else if (w === 'JOIN') break;
        else if (toks[j].type !== 'word' || !(JOIN_WORDS.has(w) || w === 'OUTER' || w === 'TO')) throw BAIL; // CASE JOIN, APPLY
        j++;
      }
      j++;
      const right = source();
      if (conditionless || oneCard) linked.push([...item, right]);
      if (isWord(toks[j], 'ON')) {
        if (conditionless) throw BAIL;
        const onIdx = j;
        const stop = conditionEnd(toks, tree, j + 1, end, (i) => toks[i].text === ',' || isJoinStart(i) || (toks[i].type === 'word' && CLAUSE_ENDS.has(upper(toks[i]))) || isWord(toks[i], 'ON'));
        if (isWord(toks[stop], 'ON') || stop === onIdx + 1) throw BAIL; // `a JOIN b JOIN c ON ... ON ...`
        if (!oneCard) {
          onJoins.push({ left: [...item], right, start: onIdx + 1, end: stop - 1 });
          sources[right].on = [onIdx, stop - 1];
        }
        j = stop;
      } else if (isWord(toks[j], 'USING') && toks[j + 1]?.text === '(') {
        linked.push([...item, right]);
        j = (tree.byOpen.get(j + 1)?.close ?? end) + 1;
      } else if (!conditionless) {
        throw BAIL; // nested join without its condition here
      }
      item.push(right);
    }
    if (toks[j]?.text === ',' && j < end) {
      j++;
      continue;
    }
    if (!fromEnds(j)) throw BAIL;
    if (isWord(toks[j], 'FOR') && (isWord(toks[j + 1], 'SYSTEM_TIME') || isWord(toks[j + 1], 'APPLICATION_TIME'))) throw BAIL;
    break;
  }
  if (sources.filter((s) => s.kind === 'table').length < 2) return;

  const byKey = new Map<string, number[]>();
  sources.forEach((s, k) => {
    for (const key of s.keys) byKey.set(key, [...(byKey.get(key) ?? []), k]);
  });
  const refsIn = (from: number, to: number): number[] => [...new Set(qualifierKeys(toks, from, to).flatMap((q) => byKey.get(q) ?? []))];
  const hasUnqualified = (from: number, to: number): boolean => {
    for (let i = from; i <= to; i++) if (!inNestedQuery(tree, i, l) && isUnqualifiedColumn(toks, i)) return true;
    return false;
  };

  const uf = new UnionFind(sources.length);
  for (const group of linked) uf.union(group);

  // WHERE conjuncts
  if (isWord(toks[j], 'WHERE')) {
    const stop = conditionEnd(toks, tree, j + 1, end, (i) => toks[i].type === 'word' && CLAUSE_ENDS.has(upper(toks[i])));
    for (const [a, b] of conjuncts(toks, tree, j + 1, stop - 1)) {
      if (hasUnqualified(a, b)) return;
      uf.union(refsIn(a, b));
    }
  }
  // ON conjuncts
  for (const join of onJoins) {
    for (const [a, b] of conjuncts(toks, tree, join.start, join.end)) {
      if (hasUnqualified(a, b)) uf.union([...join.left, join.right]);
      uf.union(refsIn(a, b));
    }
  }
  // Correlated derived tables and call arguments
  sources.forEach((s, k) => {
    if (s.inner) uf.union([k, ...refsIn(s.inner[0], s.inner[1])]);
  });

  const mainIdx = sources.findIndex((s) => s.kind === 'table');
  const reported = new Set<number>([uf.find(mainIdx)]);
  for (const s of sources) {
    if (s.kind !== 'table') continue;
    const root = uf.find(sources.indexOf(s));
    if (reported.has(root)) continue;
    reported.add(root);
    const diag = s.on
      ? { message: JOIN_MESSAGE, start: toks[s.on[0]].start, end: toks[s.on[1]].end }
      : { message: COMMA_MESSAGE(s.label), start: toks[s.first].start, end: toks[s.last].end };
    out.push({ ruleId: 'HANA-PERF-023', category: 'performance', severity: 'information', fixes: [], ...diag });
  }
}

/** Runs `HANA-PERF-023` over every query level of every statement; appends to `out`. */
export function analyzeCrossProducts(statements: readonly PerfStatement[], out: AnalyzerDiagnostic[]): void {
  for (const stmt of statements) {
    const toks = stmt.tokens;
    if (!toks.some((t) => isWord(t, 'SELECT')) || !toks.some((t) => t.text === ',' || isWord(t, 'JOIN'))) continue;
    const tree = buildLevels(toks);
    for (const l of tree.all) {
      if (!l.isQuery) continue;
      const d = l.direct;
      for (let k = 0; k < d.length; k++) {
        if (!isWord(toks[d[k]], 'SELECT')) continue;
        // The query of this SELECT ends at the next set operator or SELECT of the level.
        let e = k + 1;
        while (e < d.length && !isWord(toks[d[e]], 'SELECT') && !(toks[d[e]].type === 'word' && SET_OPERATORS.has(upper(toks[d[e]])))) e++;
        const end = e < d.length ? d[e] : l.close;
        const from = d.slice(k + 1, e).find((i) => isWord(toks[i], 'FROM'));
        if (from === undefined) continue;
        try {
          checkSelect(toks, tree, l, from, end, out);
        } catch (err) {
          if (err !== BAIL) throw err;
        }
      }
    }
  }
}
