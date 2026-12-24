/**
 * `HANA-LINT-421`: which tables of a query have the column that a name without a qualifier means, for the check of names
 * that several tables have `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * The walk over the queries of a text belongs to `sql-column-names.ts`, which calls the functions of this file.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §22. Pure TypeScript, no `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import { sourcesNamed, type QuerySource, type ResultColumns, type SelectItem } from './query-columns';
import { fromItems, isAlias, isQuery, readSource } from './query-shape';
import { quoteNamePart } from './schema-index';
import { closeOf, findTop, up } from './schema-tokens';
import type { AnalyzerDiagnostic, CodeFixSuggestion } from './types';

/** The tables that each `ON` of a `FROM` clause joins, by the index of the `ON`. */
export type JoinedTables = ReadonlyMap<number, readonly QuerySource[]>;

/**
 * The tables on both sides of each `ON` in the `FROM` clause `[a, b)`, whose items are `sources`. The condition of
 * `a JOIN b ON ... JOIN c ON ...` that comes first reads `a` and `b`; whether it sees `c` is not stated.
 */
export function joinedTables(code: readonly Token[], a: number, b: number, sources: readonly QuerySource[], out = new Map<number, readonly QuerySource[]>()): JoinedTables {
  let at = 0;
  /** The operands that wait for their join. */
  let open: (readonly QuerySource[])[] = [];
  for (const [s, e] of fromItems(code, a, b).items) {
    const operand = sources.slice(at, at + readSource(code, s, e).length);
    at += operand.length;
    if (code[s - 1]?.text === ',') open = [];
    if (code[s].text === '(') {
      const close = Math.min(closeOf(code, s), e);
      const named = up(code[close + 1]) === 'AS' || isAlias(code[close + 1]);
      if (!named && !isQuery(code, s + 1, close)) joinedTables(code, s + 1, close, operand, out);
    }
    const cross = up(code[s - 1]) === 'JOIN' && up(code[s - 2]) === 'CROSS';
    open.push(cross ? [...(open.pop() ?? []), ...operand] : operand);
    for (let on = findTop(code, s, e, 'ON'); on >= 0; on = findTop(code, on + 1, e, 'ON')) {
      if (code[on - 1].text === '.') continue;
      const right = open.pop();
      const left = open.pop();
      const joined = left && right ? [...left, ...right] : [];
      out.set(on, joined);
      open.push(joined);
    }
  }
  return out;
}

/** `true` when a join of the `FROM` clause `[a, b)` makes one column of two: `NATURAL JOIN`, `JOIN ... USING (...)`. */
export function mergesColumns(code: readonly Token[], a: number, b: number): boolean {
  let brackets = 0;
  for (let k = a; k < b; k++) {
    const t = code[k];
    if (t.text === '(' && isQuery(code, k + 1, closeOf(code, k))) k = closeOf(code, k);
    else if (t.text === '[') brackets++;
    else if (t.text === ']') brackets--;
    else if (brackets === 0 && code[k - 1].text !== '.' && (up(t) === 'NATURAL' || (up(t) === 'USING' && code[k + 1]?.text === '('))) return true;
  }
  return false;
}

/** The aliases of a select list. Not `c AS c`: its column is read from the tables as any other. */
export const givenAliases = (items: readonly SelectItem[]): ReadonlySet<string> =>
  new Set(
    items.flatMap((item) =>
      item.kind === 'column' && item.aliased && item.name !== undefined && !(item.from && item.from.qualifier === undefined && item.from.column === item.name) ? [item.name] : []
    )
  );

/**
 * `true` when it is certain that a table with the columns `result` has `column`, and that a name without a qualifier may
 * mean it. The list may miss other columns.
 */
export function certainlyHas(result: ResultColumns | undefined, column: string): boolean {
  // a revision of the database may lack a column of a system view; a CDS element of unknown type may be several columns
  return !!result && !result.revisable && result.columns.some((c) => c.name === column && !c.hidden && !(c.origin && c.sqlType === undefined));
}

/**
 * `true` when `column` in `ORDER BY` is ambiguous though it may name a column of the result: the select list `items` gives
 * the name to columns of two of `sources`, or to none. `has`: whether a table has the column, `undefined` when unknown.
 */
export function isAmbiguousResult(column: string, items: readonly SelectItem[], sources: readonly QuerySource[], has: (source: QuerySource) => boolean | undefined): boolean {
  const given = new Set<QuerySource>();
  let certain = true;
  for (const item of items) {
    if (item.kind === 'star') {
      for (const s of item.qualifier === undefined ? sources : sourcesNamed(sources, item.qualifier)) {
        const found = has(s);
        if (found) given.add(s);
        else if (found === undefined) certain = false;
      }
    } else if (item.name === column) {
      // `SELECT id ... ORDER BY id`: the select item is reported
      if (item.from?.qualifier === undefined) return false;
      for (const s of sourcesNamed(sources, item.from.qualifier)) given.add(s);
    }
  }
  return given.size > 1 || (given.size === 0 && certain);
}

/** What a query calls `source` in front of a column; `undefined` for a subquery without an alias. */
const qualifierOf = (source: QuerySource): string | undefined => source.written ?? (source.name === undefined ? undefined : quoteNamePart(source.name));

/** The finding on `name`, which each of `holders` has. `usable`: a qualifier with this name means the one table there. */
export function ambiguousColumn(name: Token, column: string, holders: readonly QuerySource[], usable: (name: string) => boolean): AnalyzerDiagnostic {
  const labels = [...new Set(holders.map((s) => qualifierOf(s) ?? 'a subquery without an alias'))];
  const fixes = holders.flatMap((s): CodeFixSuggestion[] => {
    const qualifier = qualifierOf(s);
    if (qualifier === undefined || !usable(s.name!)) return [];
    return [{ title: `Qualify with '${qualifier}'`, kind: 'quickfix', edits: [{ start: name.start, end: name.start, newText: `${qualifier}.` }] }];
  });
  const list = labels.length === 1 ? 'several subqueries without an alias' : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
  return {
    ruleId: 'HANA-LINT-421',
    category: 'lint',
    severity: 'error',
    message: `'${name.text}' is ambiguous: ${list} have a column ${quoteNamePart(column)}. Put the name of the table that is meant before it.`,
    start: name.start,
    end: name.end,
    fixes,
  };
}
