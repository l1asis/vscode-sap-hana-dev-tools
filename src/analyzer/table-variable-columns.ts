/**
 * The columns of SQLScript table variables `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: those of the declared type, of the
 * trigger's table for its transition rows and tables, or of the queries, variables and `CALL` outputs that the variable
 * is bound to (docs/specs/diagnostics/type-rules.md §6.5).
 * Pure TypeScript, no `vscode` import.
 */
import { queryColumns, type QueryReader, type QueryShape, type QuerySource, type ResultColumn, type ResultColumns } from './query-columns';
import { readQuery } from './query-shape';
import type { ObjectReference } from './schema-index';
import { closeOf, codeTokens, columnDefinitions, isName, readName, tokText, up, type NameRead } from './schema-tokens';
import type { Callees } from './sqlscript-callees';
import { symbolGuard, type SqlScriptCallArgument, type SqlScriptSpan, type SqlScriptSymbol, type SqlScriptSymbolTable } from './sqlscript-symbols';
import { tokenRange } from './sql-lexical';
import { parseSqlType, selectListTypes, UNKNOWN_TYPE, type SqlType } from './sqlscript-types';
import { ALL_PLATFORMS } from './target-platforms';
import type { Token } from '../formatter/tokenizer';

/** The columns of the database objects that a routine names; `undefined` when they are not known. */
export interface TableObjects {
  /** A table, view or table function of a `FROM` clause, and the table after `TABLE LIKE`. */
  columns(ref: ObjectReference, source?: QuerySource): ResultColumns | undefined;
  /** A table type. */
  tableType(ref: ObjectReference): ResultColumns | undefined;
}

/** One statement that gives a variable its rows and, without a declared type, its columns. */
interface Binding {
  /** Offsets of the statement: it reads what is bound before `start`, and counts from `end` on. */
  readonly start: number;
  readonly end: number;
  readonly value: SqlScriptSpan | SqlScriptCallArgument | undefined;
}

interface Bound {
  readonly columns: ResultColumns | undefined;
  /** The table variables that the statement reads. */
  readonly reads: ReadonlySet<SqlScriptSymbol>;
}

const NOTHING: Bound = { columns: undefined, reads: new Set() };
const isArgument = (value: SqlScriptSpan | SqlScriptCallArgument): value is SqlScriptCallArgument => 'callee' in value;

/** `true` when two bindings give a variable the same columns. The types of expressions may differ: the column has none then. */
const sameColumns = (a: ResultColumns, b: ResultColumns): boolean =>
  a === b ||
  (a.complete === b.complete &&
    a.ordered === b.ordered &&
    a.columns.length === b.columns.length &&
    a.columns.every((c, i) => c.name === b.columns[i].name && (c.calculated || b.columns[i].calculated || c.sqlType === b.columns[i].sqlType)));

const withoutType = (c: ResultColumn): ResultColumn => ({ ...c, type: '', sqlType: '', ...(c.certainType === undefined ? {} : { certainType: '' }) });

export class TableVariableColumns {
  private readonly code: readonly Token[];
  /** The symbol that a reference names, by the start of its token. */
  private readonly references = new Map<number, SqlScriptSymbol>();
  private bindings: ReadonlyMap<SqlScriptSymbol, readonly Binding[]> | undefined;
  private readonly bound = new Map<Binding, Bound>();
  private readonly declared = new Map<SqlScriptSymbol, Bound>();
  /** The columns of the symbols whose columns are certain. */
  private settled: ReadonlyMap<SqlScriptSymbol, ResultColumns> | undefined;
  private readonly scalars = new Map<SqlScriptSymbol, SqlType | undefined>();
  private certainSymbol: ((symbol: SqlScriptSymbol) => boolean) | undefined;
  /** The types of the expressions in the queries of the file. */
  readonly expression: QueryReader['expression'];

  constructor(
    private readonly table: SqlScriptSymbolTable,
    private readonly objects: TableObjects,
    private readonly callees?: Callees
  ) {
    this.code = table.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
    for (const o of table.occurrences) if (o.kind === 'definite') this.references.set(o.tokenStart, o.symbol);
    this.expression = selectListTypes(callees?.platforms ?? ALL_PLATFORMS, this.code, (tok) => this.scalarAt(tok));
  }

  /** The symbol that the reference starting at `start` (`:lt`, `:"Lt"`, `lt`) names. */
  symbolAt(start: number): SqlScriptSymbol | undefined {
    return this.references.get(start);
  }

  /** The columns that a reference to `symbol` at `offset` reads: of its last binding above. A transition row has some, too. */
  at(symbol: SqlScriptSymbol, offset: number): ResultColumns | undefined {
    return this.boundAt(symbol, offset).columns;
  }

  /**
   * The columns of `symbol` wherever it is read, or `undefined` when they are not certain: a binding is not known, two
   * differ, or one reads a variable whose columns are not certain.
   */
  certain(symbol: SqlScriptSymbol): ResultColumns | undefined {
    this.settled ??= this.settle();
    return this.settled.get(symbol);
  }

  /** The columns of the table type that the file writes at `span`: after `RETURNS` of a table function. */
  declaredType(span: SqlScriptSpan): ResultColumns | undefined {
    const [a, b] = tokenRange(this.code, span.start, span.end);
    return this.typeColumns(this.code, a, b, true, new Set());
  }

  /** The columns of a query of the file, with those of a table variable only where they are certain. */
  ofQuery(query: QueryShape): ResultColumns | undefined {
    const variable = (start: number): ResultColumns | undefined => {
      const symbol = this.symbolAt(start);
      return symbol && this.certain(symbol);
    };
    return queryColumns(query, new Map(), { object: (ref, source) => this.objects.columns(ref, source), variable, expression: this.expression });
  }

  private boundAt(symbol: SqlScriptSymbol, offset: number): Bound {
    if (symbol.detail.transition) return this.transitionOf(symbol, symbol.detail.transition.table);
    if (symbol.detail.type && !this.isAuto(symbol)) return this.declaredOf(symbol);
    const list = this.bindingsOf(symbol);
    let last: Binding | undefined;
    for (const b of list) if (b.end <= offset && (!last || b.end >= last.end)) last = b;
    return last ? this.read(last) : NOTHING;
  }

  /** The declared type of the variable that `tok` names, a table variable and `AUTO` apart: their types may need those of a query. */
  private scalarAt(tok: Token): SqlType | undefined {
    const symbol = this.symbolAt(tok.start);
    if (!symbol) return undefined;
    if (!this.scalars.has(symbol)) {
      const { type } = symbol.detail;
      this.certainSymbol ??= symbolGuard(this.table);
      const declared = type && this.certainSymbol(symbol) ? parseSqlType(this.table.text.slice(type.start, type.end)) : UNKNOWN_TYPE;
      this.scalars.set(symbol, declared.kind === 'table' ? UNKNOWN_TYPE : declared);
    }
    return this.scalars.get(symbol);
  }

  private isAuto(symbol: SqlScriptSymbol): boolean {
    const { type } = symbol.detail;
    return !!type && /^AUTO$/i.test(this.table.text.slice(type.start, type.end));
  }

  /** The columns of the trigger's table, which its transition rows and tables have. */
  private transitionOf(symbol: SqlScriptSymbol, table: SqlScriptSpan): Bound {
    let hit = this.declared.get(symbol);
    if (!hit) {
      const name = readName(this.code, tokenRange(this.code, table.start, table.end)[0]);
      hit = { columns: name ? this.objects.columns(refOf(name)) : undefined, reads: new Set() };
      this.declared.set(symbol, hit);
    }
    return hit;
  }

  // ---- declared types ----------------------------------------------------------------------------------------------

  private declaredOf(symbol: SqlScriptSymbol): Bound {
    let hit = this.declared.get(symbol);
    if (!hit) {
      // `DECLARE a TABLE LIKE :a`: the type being declared is not known yet
      this.declared.set(symbol, NOTHING);
      const type = symbol.detail.type!;
      const [a, b] = tokenRange(this.code, type.start, type.end);
      const reads = new Set<SqlScriptSymbol>();
      hit = { columns: this.typeColumns(this.code, a, b, true, reads), reads };
      this.declared.set(symbol, hit);
    }
    return hit;
  }

  /** The columns of the table type `[a, b)`. `own`: the tokens are those of the text, so that columns have offsets. */
  private typeColumns(code: readonly Token[], a: number, b: number, own: boolean, reads: Set<SqlScriptSymbol>): ResultColumns | undefined {
    if (up(code[a]) === 'TABLE') {
      if (code[a + 1]?.text === '(') {
        const close = closeOf(code, a + 1);
        // the any table type: its columns come with the call
        if (code.slice(a + 2, close).every((t) => /^\.+$/.test(t.text))) return undefined;
        const columns = columnDefinitions(code, a + 1, close).map(
          (c): ResultColumn => ({
            name: c.name,
            type: tokText(code, c.type[0], c.type[1]),
            sqlType: tokText(code, c.type[0], c.type[1]),
            ...(own ? { start: c.token.start, end: c.token.end } : {}),
          })
        );
        return { columns, complete: true, leading: columns.length, ordered: true };
      }
      if (up(code[a + 1]) !== 'LIKE') return undefined;
      const variable = own ? this.variableAt(a + 2) : undefined;
      if (variable) {
        reads.add(variable);
        return this.at(variable, code[a].start);
      }
      const name = readName(code, a + 2);
      const columns = name ? this.objects.columns(refOf(name)) : undefined;
      // of the attributes of the table's columns, the variable takes only `NOT NULL`
      return columns && { ...columns, columns: columns.columns.map(({ hidden: _, ...c }) => c) };
    }
    const name = a < b && isName(code[a]) ? readName(code, a) : null;
    return name && (name.next >= b || up(code[name.next]) === 'SEARCH' || up(code[name.next]) === 'NOT') ? this.objects.tableType(refOf(name)) : undefined;
  }

  // ---- bindings ----------------------------------------------------------------------------------------------------

  private bindingsOf(symbol: SqlScriptSymbol): readonly Binding[] {
    if (!this.bindings) {
      this.bindings = this.collect();
      // a statement reads only what is bound above it: in text order, a long chain of variables needs no deep recursion
      const all = [...this.bindings.values()].flat().sort((a, b) => a.end - b.end);
      for (const b of all) this.read(b);
    }
    return this.bindings.get(symbol) ?? [];
  }

  private collect(): ReadonlyMap<SqlScriptSymbol, readonly Binding[]> {
    const lists = new Map<SqlScriptSymbol, Binding[]>();
    const add = (symbol: SqlScriptSymbol, binding: Binding): void => {
      const list = lists.get(symbol);
      if (list) list.push(binding);
      else lists.set(symbol, [binding]);
    };
    for (const s of this.table.symbols) {
      const { definition, boundByCall, boundBy, initializer } = s.detail;
      if (s.kind === 'table-variable' && definition) add(s, { start: s.start, end: definition.end, value: boundByCall ? boundBy : definition });
      else if (initializer && this.isAuto(s)) add(s, { start: s.start, end: initializer.value.end, value: initializer.value });
    }
    for (const a of this.table.assignments) {
      if (a.symbol && !a.indexed && a.fields.length === 0) add(a.symbol, { start: a.start, end: a.value.end, value: a.value });
    }
    for (const o of this.table.occurrences) {
      // an output of `CALL`, or an `INTO` target
      if (o.access !== 'write' || o.declaration || !o.via || o.via === 'FOR') continue;
      if (o.call && this.callees?.parameterOf(o.call)?.mode === 'IN') continue;
      add(o.symbol, { start: o.tokenStart, end: o.effectiveAt ?? o.end, value: o.call });
    }
    return lists;
  }

  private read(binding: Binding): Bound {
    let hit = this.bound.get(binding);
    if (!hit) {
      const { value } = binding;
      hit = !value ? NOTHING : isArgument(value) ? this.output(value) : this.valueColumns(value, binding.start);
      this.bound.set(binding, hit);
    }
    return hit;
  }

  /** The columns of the parameter that an argument of a `CALL` is bound to. */
  private output(argument: SqlScriptCallArgument): Bound {
    const param = this.callees?.parameterOf(argument);
    if (!param || param.mode === 'IN') return NOTHING;
    if (param.symbol) return { columns: this.at(param.symbol, Infinity), reads: new Set([param.symbol]) };
    if (param.type === undefined) return NOTHING;
    const code = codeTokens(param.type);
    return { columns: this.typeColumns(code, 0, code.length, false, new Set()), reads: new Set() };
  }

  /** The columns of the value of an assignment whose statement starts at `offset`: a query, or another variable. */
  private valueColumns(value: SqlScriptSpan, offset: number): Bound {
    let [a, b] = tokenRange(this.code, value.start, value.end);
    while (this.code[a]?.text === '(' && closeOf(this.code, a) === b - 1) {
      a++;
      b--;
    }
    const reads = new Set<SqlScriptSymbol>();
    const variable = (start: number): ResultColumns | undefined => {
      const symbol = this.symbolAt(start);
      if (!symbol) return undefined;
      reads.add(symbol);
      // read before it is bound again: the statement's own binding ends after `offset`
      return this.at(symbol, offset);
    };
    if (this.variableAt(a) && (b === a + 1 || (b === a + 2 && this.code[a].text === ':'))) return { columns: variable(this.code[a].start), reads };
    const query = readQuery(this.code, a, b);
    const columns = query && queryColumns(query, new Map(), { object: (ref, source) => this.objects.columns(ref, source), variable, expression: this.expression });
    return { columns: columns ?? undefined, reads };
  }

  /** The symbol of the reference `:x` or `:"x"` at the code token `k`. */
  private variableAt(k: number): SqlScriptSymbol | undefined {
    const t = this.code[k];
    return t && (t.type === 'var' || t.text === ':') ? this.symbolAt(t.start) : undefined;
  }

  // ---- certainty ---------------------------------------------------------------------------------------------------

  private settle(): ReadonlyMap<SqlScriptSymbol, ResultColumns> {
    const guard = symbolGuard(this.table);
    const reads = new Map<SqlScriptSymbol, ReadonlySet<SqlScriptSymbol>>();
    const columns = new Map<SqlScriptSymbol, ResultColumns>();
    /** The symbols of which the type of an expression is not certain. */
    const open = new Set<SqlScriptSymbol>();
    for (const s of this.table.symbols) {
      const { transition } = s.detail;
      if (!guard(s) || transition?.shape === 'ROW') continue;
      const fixed = transition ? this.transitionOf(s, transition.table) : s.detail.type && !this.isAuto(s) ? this.declaredOf(s) : undefined;
      const all = fixed ? [fixed] : this.bindingsOf(s).map((b) => this.read(b));
      const [first] = all;
      if (!first?.columns || !all.every((x) => x.columns && sameColumns(x.columns, first.columns!))) continue;
      const last = this.at(s, Infinity) ?? first.columns;
      const differs = last.columns.map((c, i) => all.some((x) => x.columns!.columns[i].sqlType !== c.sqlType));
      if (differs.includes(true)) open.add(s);
      columns.set(s, { ...last, columns: last.columns.map((c, i) => (differs[i] ? withoutType(c) : c)) });
      reads.set(s, new Set(all.flatMap((x) => [...x.reads])));
    }
    for (let size = -1; size !== reads.size; ) {
      size = reads.size;
      for (const [s, used] of reads) if ([...used].some((u) => !reads.has(u))) reads.delete(s);
    }
    // what is calculated from a column without a certain type has none either
    for (let size = -1; size !== open.size; ) {
      size = open.size;
      for (const [s, used] of reads) if ([...used].some((u) => open.has(u))) open.add(s);
    }
    const typed = (s: SqlScriptSymbol): ResultColumns => {
      const all = columns.get(s)!;
      return open.has(s) && [...reads.get(s)!].some((u) => open.has(u)) ? { ...all, columns: all.columns.map((c) => (c.calculated ? withoutType(c) : c)) } : all;
    };
    return new Map([...reads.keys()].map((s) => [s, typed(s)]));
  }
}

const refOf = (n: NameRead): ObjectReference => ({ ...(n.schema !== undefined ? { schema: n.schema } : {}), name: n.full });
