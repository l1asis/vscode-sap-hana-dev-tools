/**
 * `HANA-LINT-414`: a query or table variable that a table function returns, or that is assigned to an `OUT` table
 * parameter, whose columns do not have the declared names `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: another name or letter
 * case, an expression without an alias, more or fewer columns, or the declared names in another order.
 *
 * Reads the first `SELECT` of the query, which names its columns (`query-shape.ts`), expands `*` with the workspace
 * schema index and the columns of table variables (`table-variable-columns.ts`), and stays silent when one side is not
 * known in full.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §15. Pure TypeScript, no `vscode` import.
 */
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { TABLE_CONSTRAINT_STARTERS } from './keyword-sets';
import type { ResultColumns, SelectItem } from './query-columns';
import { firstSelect, readSelect } from './query-shape';
import { normalizeNamePart, quoteNamePart } from './schema-index';
import { closeOf, isName, splitTop, typeEnd, up } from './schema-tokens';
import { calleesOf, type Callees, type CalleeSource } from './sqlscript-callees';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { findBodyEnd, hasSqlScriptBody, symbolGuard, type SqlScriptRoutine, type SqlScriptSpan, type SqlScriptSymbolTable } from './sqlscript-symbols';
import type { AnalyzerDiagnostic, CodeFixSuggestion } from './types';

const RULE = 'HANA-LINT-414';

/** The most names that a message lists. */
const MAX_NAMES = 5;

/** The table that a result must fit. */
interface Declared {
  readonly names: readonly string[];
  /** `false` when the columns may stand in another order in the catalog (§6.4). */
  readonly ordered: boolean;
  /** The names as the file writes them; absent for a table type of another file. */
  readonly written?: readonly string[];
  /** `the function declares`, `parameter 'et' declares`. */
  readonly who: string;
}

/** A column that a result has. */
interface Returned {
  /** Normalized; absent for an expression without an alias. */
  readonly name?: string;
  /** What a finding on the column marks: its name, the expression, or the `*`. */
  readonly span: SqlScriptSpan;
  /** The columns of one `*` share its item. */
  readonly star?: SelectItem;
  /** The name is written without double quotes. */
  readonly bare?: boolean;
  /** Where the QuickFix writes the name: over the alias, or after an item without one. */
  readonly fix?: { readonly start: number; readonly end: number; readonly alias: boolean };
  /** An expression without an alias: `true` when the name that SAP HANA gives it may be `name` (§15.3). */
  readonly mayBe?: (name: string) => boolean;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

const list = (names: readonly string[]): string => names.slice(0, MAX_NAMES).map(quoteNamePart).join(', ') + (names.length > MAX_NAMES ? ', ...' : '');

/** `Not declared: <a>. Not returned: <b>.`, each part only with names. */
const differences = (extra: readonly string[], missing: readonly string[]): string =>
  (extra.length > 0 ? ` Not declared: ${list(extra)}.` : '') + (missing.length > 0 ? ` Not returned: ${list(missing)}.` : '');

/** A name that SAP HANA may derive from an expression: no ordinary identifier (§15.3). */
const isExpressionName = (name: string): boolean => /^\d|[^\p{L}\p{N}_#$. ]/u.test(name);

/**
 * The name that SAP HANA may give the select item `[a, b)` without an alias: the last part of a name in parentheses, of
 * a variable or of a path, also as the item of a subquery; `undefined` for any other expression.
 */
function pathName(code: readonly Token[], a: number, b: number): string | undefined {
  while (code[a]?.text === '(' && closeOf(code, a) === b - 1) {
    a++;
    b--;
  }
  if (up(code[a]) === 'SELECT') {
    const { list: range } = readSelect(code, a, b);
    const items = splitTop(code, range[0], range[1]);
    return items.length === 1 ? pathName(code, items[0][0], items[0][1]) : undefined;
  }
  let depth = 0;
  for (let k = a; k < b; k++) {
    const t = code[k];
    if (t.text === '[') depth++;
    else if (t.text === ']') depth--;
    else if (depth === 0 && !(t.type === 'var' || t.text === '.' || t.text === ':' || t.text === '$' || isName(t))) return undefined;
  }
  const last = code[b - 1];
  if (b <= a || !(last.type === 'var' || isName(last))) return undefined;
  return normalizeNamePart(last.type === 'var' ? last.text.slice(1) : last.text);
}

class ResultChecker {
  private readonly code: readonly Token[];
  private readonly callees: Callees;

  constructor(
    private readonly table: SqlScriptSymbolTable,
    source: CalleeSource | undefined,
    private readonly out: AnalyzerDiagnostic[]
  ) {
    this.code = table.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
    this.callees = calleesOf(table, source);
  }

  run(): void {
    const { table, callees } = this;
    for (const routine of [...table.routines.filter((r) => r.kind === 'function'), ...table.sqlFunctions]) {
      if (!routine.returns || callees.isConditional(routine) || !this.reads(routine.returns)) continue;
      const declared = this.declared(callees.variables.declaredType(routine.returns), 'the function declares');
      if (declared) this.returns(routine, declared);
    }
    const certain = symbolGuard(table);
    for (const a of table.assignments) {
      const { symbol } = a;
      if (!symbol || symbol.kind !== 'parameter' || symbol.detail.mode !== 'OUT' || a.indexed || a.fields.length > 0 || !certain(symbol)) continue;
      if (!symbol.detail.type || !this.reads(symbol.detail.type)) continue;
      const declared = this.declared(callees.variables.at(symbol, Infinity), `parameter '${table.text.slice(symbol.nameStart, symbol.nameEnd)}' declares`);
      if (!declared) continue;
      this.result(this.indexAt(a.value.start), this.indexAt(a.value.end), declared);
    }
  }

  /** The declared columns, when every one is known and no name comes twice. */
  private declared(columns: ResultColumns | undefined, who: string): Declared | undefined {
    if (!columns?.complete || columns.columns.length === 0) return undefined;
    const names = columns.columns.map((c) => c.name);
    if (names.includes('') || new Set(names).size !== names.length) return undefined;
    // an offset is one of this text only for the columns of a `TABLE (...)` of the file
    const own = columns.columns.every((c) => c.start !== undefined && c.end !== undefined && !c.origin);
    const written = own ? columns.columns.map((c) => this.table.text.slice(c.start, c.end)) : undefined;
    const fits = written?.every((w, i) => normalizeNamePart(w) === names[i]);
    return { names, ordered: columns.ordered, who, ...(fits ? { written } : {}) };
  }

  /** `false` for a `TABLE (...)` that does not read as `<name> <type> [NOT NULL] {, ...}`, such as one without its `)`. */
  private reads(type: SqlScriptSpan): boolean {
    const { code } = this;
    const a = this.indexAt(type.start);
    const b = this.indexAt(type.end);
    if (up(code[a]) !== 'TABLE' || code[a + 1]?.text !== '(') return true;
    const close = closeOf(code, a + 1);
    if (close !== b - 1 || code[close - 1].text === ',') return false;
    return splitTop(code, a + 2, close).every(([s, e]) => {
      if (s >= e || !isName(code[s])) return false;
      if (code[s].type === 'word' && TABLE_CONSTRAINT_STARTERS.has(up(code[s]))) return true;
      const end = typeEnd(code, s + 1, e);
      return end > s + 1 && code.slice(end, e).every((t) => t.type === 'word');
    });
  }

  /** `true` when every bracket of `[a, b)` closes in it. */
  private balanced(a: number, b: number): boolean {
    let depth = 0;
    for (let k = a; k < b; k++) {
      const t = this.code[k].text;
      if (t === '(' || t === '[') depth++;
      else if ((t === ')' || t === ']') && --depth < 0) return false;
    }
    return depth === 0;
  }

  /** The index of the first code token that starts at `offset` or after it. */
  private indexAt(offset: number): number {
    let lo = 0;
    let hi = this.code.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.code[mid].start < offset) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** The `RETURN` statements of a table function, without those of an `SQL FUNCTION` in it, which returns its own table. */
  private returns(routine: SqlScriptRoutine, declared: Declared): void {
    const { code } = this;
    const end = this.indexAt(routine.end);
    for (let k = this.indexAt(routine.bodyStart); k < end; k++) {
      const w = up(code[k]);
      if (code[k].text === '(') {
        k = closeOf(code, k);
      } else if (w === 'SQL' && up(code[k + 1]) === 'FUNCTION') {
        while (k < end && up(code[k]) !== 'BEGIN') k++;
        k = findBodyEnd(code, k);
      } else if (w === 'RETURN' && code[k - 1]?.text !== '.') {
        let stop = k + 1;
        for (; stop < end && code[stop].text !== ';'; stop++) if (code[stop].text === '(') stop = closeOf(code, stop);
        this.result(k + 1, Math.min(stop, end), declared);
      }
    }
  }

  /** Compares the table variable or query `[a, b)` with the declared columns. */
  private result(a: number, b: number, declared: Declared): void {
    if (!this.variable(a, b, declared)) this.query(a, b, declared);
  }

  // ---- a table variable ----------------------------------------------------------------------------------------------

  /** `:<variable>` as the whole result: `true` when `[a, b)` starts with a variable. */
  private variable(a: number, b: number, declared: Declared): boolean {
    const { code } = this;
    const quoted = code[a]?.text === ':' && code[a + 1]?.type === 'qident';
    if (code[a]?.type !== 'var' && !quoted) return false;
    const last = quoted ? a + 1 : a;
    const symbol = last + 1 >= b || up(code[last + 1]) === 'END' ? this.callees.variables.symbolAt(code[a].start) : undefined;
    const columns = symbol && this.callees.variables.certain(symbol);
    if (!columns?.complete || columns.columns.length === 0 || columns.columns.some((c) => c.name === '')) return true;
    const names = columns.columns.map((c) => c.name);
    const span = { start: code[a].start, end: code[last].end };
    const shown = `able variable '${this.table.text.slice(code[a].start, code[last].end).replace(/^:\s*/, '')}'`;
    const extra = names.filter((n, i) => !declared.names.includes(n) || names.indexOf(n) !== i);
    const missing = declared.names.filter((n) => !names.includes(n));
    if (names.length !== declared.names.length) {
      const count = `T${shown} has ${plural(names.length, 'column')}, and ${declared.who} ${declared.names.length}.`;
      this.push(span, count + differences(extra, missing));
    } else if (extra.length > 0) {
      this.push(span, `The columns of t${shown} are not those that ${declared.who}.${differences(extra, missing)}`);
    } else if (columns.ordered && declared.ordered && names.some((n, i) => n !== declared.names[i])) {
      this.order(span, `T${shown} has`, names, declared);
    }
    return true;
  }

  // ---- a query -------------------------------------------------------------------------------------------------------

  /** Compares the query `[a, b)` with the declared columns (§15.4). */
  private query(a: number, b: number, declared: Declared): void {
    const { code } = this;
    const first = this.balanced(a, b) ? firstSelect(code, a, b) : null;
    if (!first || first.value.document) return;
    const [from, to] = first.list;
    const ranges = splitTop(code, from, to);
    if (ranges.length === 0 || code[to - 1].text === ',' || ranges.some(([s, e]) => s >= e)) return;
    let ordered = declared.ordered;
    const returned: Returned[] = [];
    for (let i = 0; i < ranges.length; i++) {
      const item = first.value.items[i];
      const [s, e] = ranges[i];
      if (item.kind === 'column') {
        returned.push(this.column(item, s, e));
        continue;
      }
      const columns = this.callees.variables.ofQuery({ ctes: first.ctes, branches: [{ items: [item], sources: first.value.sources }] });
      if (!columns?.complete || columns.columns.some((c) => c.name === '')) return;
      if (!columns.ordered) ordered = false;
      const span = { start: code[s].start, end: code[e - 1].end };
      for (const c of columns.columns) returned.push({ name: c.name, span, star: item });
    }
    this.compare(code[first.select], returned, declared, ordered);
  }

  /** The column of the select item `[s, e)`. */
  private column(item: SelectItem & { kind: 'column' }, s: number, e: number): Returned {
    const { code } = this;
    const last = code[e - 1];
    if (item.name === undefined) {
      const span = { start: code[s].start, end: last.end };
      const path = pathName(code, s, e);
      return { span, fix: { start: last.end, end: last.end, alias: false }, mayBe: (name) => name === path || isExpressionName(name) };
    }
    // `a` and `t.a` are no alias; `a b`, `a AS b` and `f(a) b` have one
    const alias = e - s > 1 && code[e - 2].text !== '.';
    const span = { start: last.start, end: last.end };
    return { name: item.name, span, bare: last.type === 'word', fix: { start: alias ? last.start : last.end, end: last.end, alias } };
  }

  private compare(select: Token, returned: readonly Returned[], declared: Declared, ordered: boolean): void {
    const { names, who } = declared;
    /** The declared column of each returned one, and the other way around. */
    const target = new Map<Returned, number>();
    const taken = new Set<number>();
    const pair = (r: Returned, i: number): void => {
      target.set(r, i);
      taken.add(i);
    };
    returned.forEach((r) => {
      const i = r.name !== undefined ? names.indexOf(r.name) : -1;
      if (i >= 0 && !taken.has(i)) pair(r, i);
    });
    // an expression whose name SAP HANA may derive as the declared one: first the column at its position
    returned.forEach((r, at) => {
      if (!r.mayBe) return;
      const fits = (i: number): boolean => i < names.length && !taken.has(i) && r.mayBe!(names[i]);
      const i = ordered && fits(at) ? at : names.findIndex((_, k) => fits(k));
      if (i >= 0) pair(r, i);
    });
    const extra = returned.filter((r) => !target.has(r));
    const missing = names.filter((_, i) => !taken.has(i));
    const extraNames = extra.flatMap((r) => r.name ?? []);

    if (returned.length !== names.length) {
      const more = returned.length > names.length;
      const span = more && extra.length > 0 ? extra[0].span : select;
      this.push(span, `This query returns ${plural(returned.length, 'column')}, and ${who} ${names.length}.${differences(extraNames, missing)}`);
      return;
    }
    if (extra.length === 0) {
      const at = returned.findIndex((r, i) => target.get(r) !== i);
      if (ordered && at >= 0) this.order(returned[at].span, 'This query returns', returned.map((r) => names[target.get(r)!]), declared);
      return;
    }

    // the declared column that each of the others stands for (§15.4)
    const meant = new Map<Returned, number>();
    const assign = (r: Returned, i: number): void => {
      meant.set(r, i);
      taken.add(i);
    };
    for (const r of extra) {
      const i = names.findIndex((n, k) => !taken.has(k) && n.toUpperCase() === r.name?.toUpperCase());
      if (i >= 0) assign(r, i);
    }
    if (ordered) returned.forEach((r, i) => extra.includes(r) && !meant.has(r) && !taken.has(i) && assign(r, i));
    const open = extra.filter((r) => !meant.has(r));
    if (open.length === 1) assign(open[0], names.findIndex((_, i) => !taken.has(i)));

    const stars = new Set<SelectItem>();
    for (const r of extra) {
      if (r.star) {
        if (stars.has(r.star)) continue;
        stars.add(r.star);
        const own = extra.filter((x) => x.star === r.star).map((x) => x.name!);
        const not = list(own);
        this.push(r.span, `This * returns columns that ${who.replace(/ declares$/, ' does not declare')}: ${not}. Not returned: ${list(missing)}.`);
        continue;
      }
      const i = meant.get(r);
      if (i === undefined) {
        const what = r.name === undefined ? 'This expression has no alias.' : `This query returns column ${quoteNamePart(r.name)}, which ${who.replace(/ declares$/, ' does not declare')}.`;
        this.push(r.span, `${what} Not returned: ${list(missing)}.`);
        continue;
      }
      const name = quoteNamePart(names[i]);
      if (r.name === undefined) {
        this.push(r.span, `This expression has no alias, and ${who} column ${name} here.`, this.fixes(r, i, declared));
        continue;
      }
      const sameLetters = r.name.toUpperCase() === names[i].toUpperCase();
      const why = !sameLetters ? '' : r.bare ? ' An unquoted name is stored in upper case.' : ' Names in another letter case are different names.';
      this.push(r.span, `This query returns column ${quoteNamePart(r.name)} where ${who} ${name}.${why}`, this.fixes(r, i, declared));
    }
  }

  private order(span: SqlScriptSpan, what: string, names: readonly string[], declared: Declared): void {
    const { who } = declared;
    const message = `${what} the declared columns in another order: ${list(names)}. ${who[0].toUpperCase()}${who.slice(1)} ${list(declared.names)}.`;
    this.push(span, message, [], 'warning');
  }

  private fixes(r: Returned, i: number, declared: Declared): CodeFixSuggestion[] {
    if (!r.fix) return [];
    const plain = quoteNamePart(declared.names[i]);
    const name = declared.written?.[i] ?? (RESERVED.has(plain) ? `"${plain}"` : plain);
    const { start, end, alias } = r.fix;
    return [
      {
        title: `Return the column as ${name}`,
        kind: 'quickfix',
        isPreferred: true,
        edits: [{ start, end, newText: alias ? name : ` AS ${name}` }],
      },
    ];
  }

  private push(span: SqlScriptSpan, message: string, fixes: CodeFixSuggestion[] = [], severity: 'error' | 'warning' = 'error'): void {
    this.out.push({ ruleId: RULE, category: 'lint', severity, message, start: span.start, end: span.end, fixes });
  }
}

/**
 * Adds the `HANA-LINT-414` findings of `text` to `out` (type-rules.md §15). `source`: the workspace schema index, for
 * the table types, tables and views of other files (§6.4).
 */
export function checkReturnedColumns(text: string, out: AnalyzerDiagnostic[], source?: CalleeSource): void {
  const table = sqlScriptSymbolsOf(text);
  if (!hasSqlScriptBody(table)) return;
  new ResultChecker(table, source, out).run();
}
