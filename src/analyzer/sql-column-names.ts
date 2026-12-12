/**
 * `HANA-LINT-415`: a column name in the select list, the `WHERE` clause or an `ON` condition of a query that none of
 * the tables it may read has `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Walks every query of the text with the tables of its `FROM` clause and of the queries around it. Their columns come
 * from the workspace schema index, the `WITH` queries and subqueries of the statement (`query-columns.ts`), and the
 * table variables (`table-variable-columns.ts`). Stays silent when one table that may have the name is not known in
 * full.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §16. Pure TypeScript, no `vscode` import.
 */
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { paramsAt, SYS_FUNCTIONS } from './function-signatures';
import {
  CLOUD_RESERVED,
  COLUMN_SLOT_PREV,
  COMPARISON_WORDS,
  DATETIME_FIELDS,
  DML_WRITE_KEYWORDS,
  EXPR_CLAUSE_TERMINATORS,
  EXPR_INFIX_DIRECT,
  EXPR_PREFIX_WORDS,
  JOIN_STARTERS,
  NON_ALIAS,
  PAREN_EXPRESSION_PREV,
  QUERY_CLAUSES,
  RESERVED_AFTER_DOT,
  RESERVED_OPERANDS,
  SELECT_PREFIX_OP_WORDS,
  SET_OPERATORS,
  SPECIAL_CALL_NAMES,
  WINDOW_OR_ORDER_MODS,
  WORD_OPERATORS,
} from './keyword-sets';
import { cteColumns, sourceColumns, sourcesNamed, type CteColumns, type QueryReader, type QuerySource, type ResultColumns } from './query-columns';
import { fromSources, isAlias, isQuery, readCtes, readSelect } from './query-shape';
import { normalizeNamePart, quoteNamePart } from './schema-index';
import { closeOf, isName, up } from './schema-tokens';
import { calleesOf, type Callees, type CalleeSource } from './sqlscript-callees';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import type { SqlScriptRoutine, SqlScriptSymbolTable } from './sqlscript-symbols';
import { replacementFor } from './sqlscript-type-names';
import { namePartDistance } from './typo';
import type { AnalyzerDiagnostic, CodeFixSuggestion } from './types';

const RULE = 'HANA-LINT-415';

/** The tables that a name in one query may read. */
interface Scope {
  readonly sources: readonly QuerySource[];
  readonly ctes: CteColumns;
  /** Names that the select list gives its items, other than the name of the column an item reads. */
  readonly aliases: ReadonlySet<string>;
  /** A statement around a subquery whose tables are not read: it may have any column. */
  readonly open?: true;
}

const NO_CTES: CteColumns = new Map();
const openScope = (ctes: CteColumns): Scope => ({ sources: [], ctes, aliases: new Set(), open: true });

/** What a parenthesis in an expression holds. */
interface Paren {
  /** The arguments of a call of a built-in function, by its upper-case name. */
  readonly call?: string;
  /** The index of the argument at the current token. */
  argument: number;
  /** `OVER ( ... )`: a name right after the `(` is that of a window. */
  readonly window?: true;
  /** Keywords may stand where an argument does, so a name without double quotes may be one. */
  readonly keywords?: true;
  /** The arguments of a function that is not built in: a name alone may be a table. */
  readonly tables?: true;
}

/** Words that a column operand can be followed by, besides operators, `,` and `)`. */
const followsOperand = (w: string): boolean =>
  w === 'AS' || w === 'ROWS' || w === 'RANGE' || COMPARISON_WORDS.has(w) || EXPR_INFIX_DIRECT.has(w) || EXPR_CLAUSE_TERMINATORS.has(w) || WINDOW_OR_ORDER_MODS.has(w);

/** Words that stand where an operand may, but are no column when they are not quoted. */
const isKeyword = (w: string): boolean =>
  RESERVED.has(w) ||
  CLOUD_RESERVED.has(w) ||
  RESERVED_OPERANDS.has(w) ||
  EXPR_PREFIX_WORDS.has(w) ||
  SELECT_PREFIX_OP_WORDS.has(w) ||
  COLUMN_SLOT_PREV.has(w) ||
  !!SYS_FUNCTIONS.get(w)?.some((f) => f.kind === 'niladic');

/** `true` when the argument at `index` of a built-in function may be a keyword, such as the mode of `ROUND`. */
function takesKeyword(name: string, index: number): boolean {
  const entries = SYS_FUNCTIONS.get(name)!;
  const first = paramsAt(entries, 0) ?? [];
  // `COALESCE(<expression_list>)`: one parameter for every argument
  const params = paramsAt(entries, index) ?? (first.some((p) => p.name.endsWith('_list')) ? first : undefined);
  if (!params || params.length === 0) return true;
  if (index === 0) return false;
  if (params.some((p) => /(?:mode|argument)$/i.test(p.name))) return true;
  // `any` next to a typed first argument: the catalog leaves open what the argument may be
  const anyValue = (at: typeof params): boolean => at.some((p) => !p.accepts || p.accepts.includes('any'));
  return anyValue(params) && !anyValue(first);
}

class ColumnNameChecker {
  private readonly code: readonly Token[];
  private readonly callees: Callees;
  private readonly read: QueryReader;
  /** Tokens that the resolver links to a variable or parameter. */
  private readonly bound: ReadonlySet<number>;
  /** Variables of a library, which are no symbols of the resolver. */
  private readonly libraryNames = new Set<string>();
  private readonly known = new Map<QuerySource, ResultColumns | undefined>();

  constructor(
    private readonly table: SqlScriptSymbolTable,
    source: CalleeSource | undefined,
    private readonly out: AnalyzerDiagnostic[]
  ) {
    this.code = table.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
    this.callees = calleesOf(table, source);
    this.bound = new Set(table.occurrences.map((o) => o.tokenStart));
    const symbols = new Set(table.symbols.map((s) => s.name));
    const { types, variables } = this.callees;
    this.read = {
      // `FROM lt` without `:` may mean the variable
      object: (ref, item) => (ref.schema === undefined && symbols.has(ref.name) ? undefined : types.columns(ref, item)),
      variable: (start) => {
        const symbol = variables.symbolAt(start);
        return symbol && variables.certain(symbol);
      },
    };
    this.code.forEach((t, k) => {
      if (up(t) === 'VARIABLE' && isName(this.code[k + 1])) this.libraryNames.add(normalizeNamePart(this.code[k + 1].text));
    });
  }

  // ---- queries -------------------------------------------------------------------------------------------------------

  run(): void {
    const { code } = this;
    let depth = 0;
    /** The statement at the token changes a table, whose columns its subqueries may read. */
    let changes = false;
    for (let k = 0; k < code.length; k++) {
      const t = code[k];
      if (t.text === '(') depth++;
      else if (t.text === ')') depth = Math.max(0, depth - 1);
      else if (t.text === ';') {
        depth = 0;
        changes = false;
      }
      const w = up(t);
      if (!w || code[k - 1]?.text === '.') continue;
      if (DML_WRITE_KEYWORDS.has(w) && w !== 'INSERT') changes = true;
      if (!this.startsQuery(k)) continue;
      const outer = depth > 0 && changes && up(code[k - 2]) !== 'USING' ? [openScope(NO_CTES)] : [];
      k = Math.max(k, this.query(k, code.length, outer, NO_CTES) - 1);
    }
  }

  private startsQuery(k: number): boolean {
    const { code } = this;
    const w = up(code[k]);
    // `GRANT SELECT ON t TO u`, `GRANT INSERT, SELECT ON t TO u`
    if (w === 'SELECT') return up(code[k + 1]) !== 'ON' && code[k + 1]?.text !== ',' && code[k - 1]?.text !== ',';
    if (w !== 'WITH' || !isName(code[k + 1])) return false;
    // `WITH HINT (...)` and other options have no `AS (`
    const as = code[k + 2]?.text === '(' ? closeOf(code, k + 2) + 1 : k + 2;
    return up(code[as]) === 'AS' && code[as + 1]?.text === '(';
  }

  /** Checks the query at `i`, up to `end`; returns the index after it. */
  private query(i: number, end: number, outer: readonly Scope[], visible: CteColumns): number {
    const { code } = this;
    let ctes = visible;
    let j = i;
    if (up(code[j]) === 'WITH') {
      const read = readCtes(code, j, end);
      if (!read.value.closed) {
        // without the whole clause, the names of its queries would be taken for tables
        while (j < end && code[j].text !== ';') j++;
        return j;
      }
      let at = j + 1;
      for (const cte of read.value.ctes) {
        let open = at + 1;
        if (code[open].text === '(') open = closeOf(code, open) + 1;
        open++;
        const close = closeOf(code, open);
        this.query(open + 1, close, outer, ctes);
        ctes = cteColumns([cte], ctes, this.read);
        at = close + 2;
      }
      j = read.next;
    }
    for (;;) {
      if (up(code[j]) === 'SELECT' && j < end) j = this.select(j, end, outer, ctes);
      else if (code[j]?.text === '(' && j < end) {
        const close = Math.min(closeOf(code, j), end);
        this.query(j + 1, close, outer, ctes);
        // `( ... ) ORDER BY ...`
        for (j = close + 1; j < end && !SET_OPERATORS.has(up(code[j])) && code[j].text !== ';' && code[j].text !== ')'; j++) {
          if (code[j].text === '(') j = closeOf(code, j);
        }
      } else return Math.max(j, i + 1);
      if (j >= end || !SET_OPERATORS.has(up(code[j]))) return Math.min(j, end);
      j++;
      if (up(code[j]) === 'ALL' || up(code[j]) === 'DISTINCT') j++;
    }
  }

  /** Checks the `SELECT` at `i`; returns the index of the token after it. */
  private select(i: number, end: number, outer: readonly Scope[], ctes: CteColumns): number {
    const { code } = this;
    const { value, next, list, from } = readSelect(code, i, end);
    if (!this.balanced(i, next)) return next;
    const names = value.items.flatMap((item) => (item.kind === 'column' && item.name !== undefined && item.from?.column !== item.name ? [item.name] : []));
    const scopes: Scope[] = [from ? { sources: value.sources, ctes, aliases: new Set(names) } : openScope(ctes), ...outer];
    const routine = this.routineAt(code[i].start);
    const checked = !!from && !(routine && this.callees.isConditional(routine));
    this.expression(list[0], list[1], scopes, checked, true);
    if (!from) return next;
    this.from(from[0], from[1], scopes, outer, checked);
    // the clauses after `FROM`
    for (let k = from[1]; k < next; ) {
      const clause = up(code[k]);
      let stop = k + 1;
      for (let depth = 0; stop < next; stop++) {
        const t = code[stop].text;
        if (t === '(' || t === '[') depth++;
        else if (t === ')' || t === ']') depth--;
        else if (depth === 0 && QUERY_CLAUSES.includes(up(code[stop])) && code[stop - 1].text !== '.') break;
      }
      this.expression(k + 1, stop, scopes, checked && clause === 'WHERE', false);
      k = stop;
    }
    return next;
  }

  /** The `FROM` clause `[a, b)`: the `ON` conditions of its joins and the subqueries in it. */
  private from(a: number, b: number, scopes: readonly Scope[], outer: readonly Scope[], checked: boolean): void {
    const { code } = this;
    for (let k = a; k < b; k++) {
      const t = code[k];
      if (t.text === '(') {
        const close = closeOf(code, k);
        const lateral = up(code[k - 1]) === 'LATERAL';
        if (isQuery(code, k + 1, close)) this.query(k + 1, close, lateral ? scopes : outer, scopes[0].ctes);
        else if (!lateral && isName(code[k - 1]) && !/^(?:JOIN|FROM)$/.test(up(code[k - 1]))) {
          // the arguments of a table function, the column list of an alias
          this.expression(k + 1, close, [openScope(scopes[0].ctes), ...scopes], false, false);
        } else {
          // `(a JOIN b ON ...) AS j`: the condition reads `a` and `b`, which the query does not see
          const named = up(code[close + 1]) === 'AS' || isAlias(code[close + 1]);
          const inner = named ? [{ sources: fromSources(code, k + 1, close), ctes: scopes[0].ctes, aliases: scopes[0].aliases }, ...outer] : scopes;
          this.from(k + 1, close, inner, outer, checked);
        }
        k = close;
      } else if (up(t) === 'ON' && code[k - 1]?.text !== '.') {
        let stop = k + 1;
        for (let depth = 0; stop < b; stop++) {
          const x = code[stop].text;
          if (x === '(' || x === '[') depth++;
          else if (x === ')' || x === ']') depth--;
          else if (depth === 0 && (x === ',' || (JOIN_STARTERS.includes(up(code[stop])) && code[stop + 1]?.text !== '(' && code[stop - 1].text !== '.'))) break;
        }
        this.expression(k + 1, stop, scopes, checked, false);
        k = stop - 1;
      }
    }
  }

  // ---- names ---------------------------------------------------------------------------------------------------------

  /** The expressions of `[a, b)`: their subqueries, and with `checked` the column names. `list`: they are a select list. */
  private expression(a: number, b: number, scopes: readonly Scope[], checked: boolean, list: boolean): void {
    const { code } = this;
    const parens: Paren[] = [];
    for (let k = a; k < b; k++) {
      const t = code[k];
      const top = parens[parens.length - 1];
      if (t.text === '(') {
        const close = closeOf(code, k);
        if (isQuery(code, k + 1, close)) {
          this.query(k + 1, close, scopes, scopes[0].ctes);
          k = close;
        } else parens.push(this.paren(k, a));
        continue;
      }
      if (t.text === ')') {
        parens.pop();
        continue;
      }
      if (t.text === ',' && top) top.argument++;
      if (!checked || !isName(t) || code[k - 1]?.text === '.') {
        if (checked && (t.type === 'var' || (t.text === ':' && code[k + 1]?.type === 'qident'))) k = this.variablePath(k, b, scopes);
        continue;
      }
      let last = k;
      while (last + 2 < b && code[last + 1].text === '.' && isName(code[last + 2])) last += 2;
      if (this.isColumn(k, last, a, b, top, list && parens.length === 0)) {
        const parts = (last - k) / 2 + 1;
        if (parts === 1) this.bare(code[k], scopes);
        else if (parts === 2) this.qualified(normalizeNamePart(code[k].text), code[last], scopes, false);
      }
      k = last;
    }
  }

  /** The parenthesis at `k` of an expression that starts at `a`. */
  private paren(k: number, a: number): Paren {
    const { code } = this;
    const prev = k > a ? code[k - 1] : undefined;
    const w = up(prev);
    if (w === 'OVER') return { argument: 0, window: true };
    // `"f"(...)`, `s.f(...)`; `(...)`, `x + (...)`
    if (!w || code[k - 2]?.text === '.') return { argument: 0, ...(isName(prev) ? { tables: true as const } : {}) };
    // the name of a macro of the view, not a column
    if (w === 'EXPRESSION_MACRO') return { argument: 0, keywords: true };
    if (w === 'CONTAINS') return { argument: 0, call: w };
    if (SYS_FUNCTIONS.has(w)) return { argument: 0, call: w };
    if (PAREN_EXPRESSION_PREV.has(w) || WORD_OPERATORS.has(w)) return { argument: 0 };
    return { argument: 0, ...(isKeyword(w) || SPECIAL_CALL_NAMES.has(w) || NON_ALIAS.has(w) ? { keywords: true as const } : { tables: true as const }) };
  }

  /** `true` when the name `[k, last]` in the expression `[a, b)` is certain to be that of a column. */
  private isColumn(k: number, last: number, a: number, b: number, paren: Paren | undefined, item: boolean): boolean {
    const { code } = this;
    const prev = k > a ? code[k - 1] : undefined;
    if (prev && prev.type !== 'op' && prev.text !== ',' && prev.text !== '(') {
      const w = up(prev);
      if (w !== 'IN' && w !== 'WITH' && !COLUMN_SLOT_PREV.has(w)) return false;
    }
    const next = last + 1 < b ? code[last + 1] : undefined;
    if (next && next.type !== 'op' && next.text !== ',' && next.text !== ')') {
      const alias = item && isAlias(next) && (last + 2 >= b || code[last + 2].text === ',');
      if (!alias && !followsOperand(up(next))) return false;
    }
    // `<parameter> => <value>`
    if (next?.text === '=>' || (next?.text === '=' && code[last + 2]?.text === '>')) return false;
    if (last > k) return !RESERVED_AFTER_DOT.has(up(code[last]));
    if (paren?.tables && /^[(,]$/.test(prev?.text ?? '') && /^[),]$/.test(next?.text ?? '')) return false;
    const w = up(code[k]);
    if (!w) return true;
    if (isKeyword(w) || w.includes(':')) return false;
    if (!paren) return true;
    if (paren.keywords || (paren.window && prev?.text === '(') || DATETIME_FIELDS.has(w)) return false;
    if (paren.call === 'CONTAINS') return paren.argument === 0;
    return paren.call === undefined || !takesKeyword(paren.call, paren.argument);
  }

  /** `:lt.c` at `k`, a column of a table variable of the `FROM` clause; returns the index of its last token. */
  private variablePath(k: number, b: number, scopes: readonly Scope[]): number {
    const { code } = this;
    const name = code[k].type === 'var' ? k : k + 1;
    const column = name + 2;
    if (column >= b || code[name + 1].text !== '.' || !isName(code[column])) return name;
    const next = column + 1 < b ? code[column + 1].text : '';
    // `:lt.c[1]` is a cell, `:lt.f(...)` a method
    if (next !== '[' && next !== '(' && next !== '.') {
      const text = code[name].type === 'var' ? code[name].text.slice(1) : code[name].text;
      this.qualified(normalizeNamePart(text), code[column], scopes, true);
    }
    return column;
  }

  // ---- columns -------------------------------------------------------------------------------------------------------

  private routineAt(offset: number): SqlScriptRoutine | undefined {
    return this.table.routines.find((r) => r.start <= offset && offset < r.end);
  }

  private balanced(a: number, b: number): boolean {
    let depth = 0;
    for (let k = a; k < b; k++) {
      const t = this.code[k].text;
      if (t === '(' || t === '[') depth++;
      else if ((t === ')' || t === ']') && --depth < 0) return false;
    }
    return depth === 0;
  }

  /** The columns of an item of a `FROM` clause when every one is known by its name. */
  private columnsOf(source: QuerySource, scope: Scope): ResultColumns | undefined {
    if (!this.known.has(source)) {
      const result = sourceColumns(source, scope.ctes, this.read);
      this.known.set(source, result?.complete && result.columns.length > 0 && result.columns.every((c) => c.name !== '') ? result : undefined);
    }
    return this.known.get(source);
  }

  /** The column `name` of the table that `qualifier` names, in the innermost query that has one. */
  private qualified(qualifier: string, name: Token, scopes: readonly Scope[], variable: boolean): void {
    const column = normalizeNamePart(name.text);
    if (column.startsWith('$')) return;
    for (const scope of scopes) {
      const named = sourcesNamed(scope.sources, qualifier);
      // `:lt.c` names the variable itself, not a table of that name
      const sources = variable ? named.filter((s) => s.variable !== undefined) : named;
      // an item that is not read may have the name
      if (sources.length === 0 && !scope.open && scope.sources.every((s) => s.name !== undefined || s.query)) continue;
      const result = sources.length === 1 ? this.columnsOf(sources[0], scope) : undefined;
      if (result && !result.columns.some((c) => c.name === column)) this.report(name, column, [{ source: sources[0], result }]);
      return;
    }
  }

  /** A name without a qualifier, which may be a column of any table of the query or of those around it. */
  private bare(name: Token, scopes: readonly Scope[]): void {
    const column = normalizeNamePart(name.text);
    if (column.startsWith('$') || this.bound.has(name.start) || this.libraryNames.has(column)) return;
    const routine = this.routineAt(name.start);
    if (routine && !routine.parametersRead) return;
    const read: { source: QuerySource; result: ResultColumns }[] = [];
    for (const scope of scopes) {
      if (scope.open || scope.aliases.has(column)) return;
      for (const source of scope.sources) {
        const result = source.name === column ? undefined : this.columnsOf(source, scope);
        if (!result || result.columns.some((c) => c.name === column)) return;
        read.push({ source, result });
      }
    }
    if (read.length > 0) this.report(name, column, read);
  }

  // ---- findings ------------------------------------------------------------------------------------------------------

  private report(name: Token, column: string, read: readonly { source: QuerySource; result: ResultColumns }[]): void {
    const who = read.length === 1 ? this.label(read[0].source) : 'No table of this query';
    const verb = read.length === 1 ? 'has no' : 'has a';
    const close = this.closest(column, read.map((r) => r.result));
    const sameLetters = close !== undefined && close.toUpperCase() === column.toUpperCase();
    const why = !sameLetters ? '' : name.type === 'word' ? ' An unquoted name is stored in upper case.' : ' Names in another letter case are different names.';
    const fixes: CodeFixSuggestion[] = [];
    let hint = '';
    if (close !== undefined) {
      const text = replacementFor(name, close);
      hint = ` Did you mean ${text}?`;
      fixes.push({ title: `Replace '${name.text}' with '${text}'`, kind: 'quickfix', isPreferred: true, edits: [{ start: name.start, end: name.end, newText: text }] });
    }
    this.out.push({
      ruleId: RULE,
      category: 'lint',
      severity: 'error',
      message: `${who} ${verb} column ${quoteNamePart(column)}.${why}${hint}`,
      start: name.start,
      end: name.end,
      fixes,
    });
  }

  /** The column closest to the written one, when it is one column alone and one table has it. */
  private closest(column: string, results: readonly ResultColumns[]): string | undefined {
    const count = new Map<string, number>();
    for (const r of results) for (const c of r.columns) count.set(c.name, (count.get(c.name) ?? 0) + 1);
    let best: { names: string[]; distance: number } | undefined;
    for (const name of count.keys()) {
      const distance = name.toUpperCase() === column.toUpperCase() ? -1 : namePartDistance(column, name);
      if (distance === undefined || (best && distance > best.distance)) continue;
      if (best?.distance === distance) best.names.push(name);
      else best = { names: [name], distance };
    }
    return best?.names.length === 1 && count.get(best.names[0]) === 1 ? best.names[0] : undefined;
  }

  /** How a message names an item of a `FROM` clause. */
  private label(source: QuerySource): string {
    if (source.variable !== undefined) {
      const symbol = this.callees.variables.symbolAt(source.variable)!;
      return `Table variable '${this.table.text.slice(symbol.nameStart, symbol.nameEnd)}'`;
    }
    if (source.ref) return quoteNamePart(source.ref.name);
    return source.name !== undefined ? `Subquery ${quoteNamePart(source.name)}` : 'The subquery';
  }
}

/**
 * Adds the `HANA-LINT-415` findings of `text` to `out` (type-rules.md §16). `source`: the workspace schema index, for
 * the tables, views and table functions of other files (§6.4).
 */
export function checkColumnNames(text: string, out: AnalyzerDiagnostic[], source?: CalleeSource): void {
  if (!/\bselect\b/i.test(text)) return;
  new ColumnNameChecker(sqlScriptSymbolsOf(text), source, out).run();
}
