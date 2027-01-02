/**
 * `HANA-LINT-407`: a value of the wrong kind for its position `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: a table variable,
 * an array or a cursor where a scalar is expected, a scalar where a table is expected, and an index on a value that
 * takes none.
 *
 * Reads the occurrences and assignments of the SQLScript resolver (`sqlscript-symbols.ts`) and the types of the
 * typer (`sqlscript-types.ts`). Which built-in function takes a table or an array comes from the parameter types of
 * `builtin-functions.json`. A symbol whose kind is not certain is never reported.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §9.
 */
import type { Token } from '../formatter/tokenizer';
import type { SqlFunctionEntry, SqlFunctionParamDoc } from '../sql/sql-catalog';
import { paramsAt, SYS_FUNCTIONS } from './function-signatures';
import { calleesOf, type CalleeParameter, type Callees, type CalleeSource } from './sqlscript-callees';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { hasSqlScriptBody, symbolGuard, type SqlScriptRoutine, type SqlScriptSpan, type SqlScriptSymbol, type SqlScriptSymbolTable } from './sqlscript-symbols';
import {
  conversionMode,
  createSqlScriptTyper,
  formatSqlType,
  parseSqlType,
  UNKNOWN_TYPE,
  type SqlScriptTyper,
  type SqlType,
} from './sqlscript-types';
import { platformSet, type TargetPlatforms } from './target-platforms';
import type { AnalyzerDiagnostic } from './types';

const RULE = 'HANA-LINT-407';

export type ValueKind = 'scalar' | 'table' | 'array';

/** A symbol whose kind is certain (§9.2). */
export interface Known {
  readonly kind: ValueKind | 'cursor';
  readonly type: SqlType;
}

const TABLE: Known = { kind: 'table', type: { kind: 'table' } };
const CURSOR: Known = { kind: 'cursor', type: { kind: 'cursor' } };
const ANY_ARRAY: SqlType = { kind: 'array', element: UNKNOWN_TYPE };

// ---- function parameters (§9.3) ------------------------------------------------------------------------------------

/** What one alternative of a parameter `type` takes; a scalar alternative keeps its type for the conversion lookup. */
interface Alternative {
  readonly kind: ValueKind;
  readonly type?: SqlType;
}

/**
 * What one parameter takes (§9.3): its `accepts` (§12.1) when the catalog has it, else the alternatives of its free-text
 * `type`. `any` and a family take a scalar.
 */
function alternativesOf(param: SqlFunctionParamDoc | undefined): Alternative[] {
  const named = (alt: string): Alternative => {
    const u = alt.toUpperCase();
    if (u === 'TABLE') return { kind: 'table' };
    if (u === 'ARRAY' || u.endsWith(' ARRAY')) return { kind: 'array' };
    return { kind: 'scalar', type: parseSqlType(alt) };
  };
  if (param?.accepts) return param.accepts.map((a) => (/^[a-z]+$/.test(a) ? { kind: 'scalar' } : named(a)));
  if (!param?.type) return [{ kind: 'scalar' }];
  return param.type
    .split(/\s*,\s*|\s+or\s+/i)
    .map((alt) => alt.trim())
    .filter(Boolean)
    .map(named);
}

/** What the argument at `index` of a function may be: the alternatives of every parameter at that position. */
function alternativesAt(entries: readonly SqlFunctionEntry[], index: number): Alternative[] {
  const out = (paramsAt(entries, index) ?? []).flatMap((p) => alternativesOf(p));
  return out.length ? out : [{ kind: 'scalar' }];
}

// ---- tokens --------------------------------------------------------------------------------------------------------

const isCode = (t: Token): boolean => t.type !== 'lineComment' && t.type !== 'blockComment';
const up = (t: Token | undefined): string => (t && t.type === 'word' ? t.text.toUpperCase() : '');
const op = (t: Token | undefined): string => (t && t.type === 'op' ? t.text : '');
const punct = (t: Token | undefined): string => (t && t.type === 'punct' ? t.text : '');

const ARITHMETIC = /^[-+*/%]$/;
const COMPARISON = /^(?:=|<>|!=|<|>|<=|>=)$/;
/** Words after which a whole reference is a condition, and before which it ends one (§9.4 row 2). */
const CONDITION_START = /^(?:IF|ELSEIF|WHILE|AND|OR|NOT)$/;
const CONDITION_END = /^(?:THEN|DO|AND|OR)$/;
/** Words that put the comparison after them into a condition (§9.4 row 1, `=` next to an array). */
const PREDICATE_CONTEXT = /^(?:IF|ELSEIF|WHILE|WHEN|WHERE|ON|HAVING|AND|OR|NOT)$/;
/** Words that end the search for such a word: the comparison is a value of a statement or clause. */
const VALUE_CONTEXT = /^(?:SET|SELECT|VALUES|INTO|THEN|ELSE|BEGIN|DO|RETURN|DEFAULT|USING)$/;
/** Words that start a SQL statement or query, and those before which no such word can belong to an expression (§9.4 row 1). */
const SQL_START = /^(?:SELECT|INSERT|UPSERT|REPLACE|UPDATE|DELETE|MERGE|CREATE|ALTER)$/;
const SQL_STOP = /^(?:BEGIN|IF|ELSEIF|WHILE|DO|LOOP|DECLARE|RETURN)$/;

/**
 * `true` when the token at `k` belongs to a SQL statement or query, and to no expression of SQLScript itself. `known`:
 * the answers for tokens before it, so that a caller that asks for many of them reads the text once.
 */
export function inSqlStatement(code: readonly Token[], k: number, known?: Map<number, boolean>): boolean {
  const found = findSqlStatement(code, k, known);
  known?.set(k, found);
  return found;
}

function findSqlStatement(code: readonly Token[], k: number, known: ReadonlyMap<number, boolean> | undefined): boolean {
  let depth = 0;
  for (let j = k; j >= 0; j--) {
    if (depth === 0 && known?.has(j)) return known.get(j)!;
    const x = punct(code[j]);
    if (x === ')' || x === ']') depth++;
    else if (x === '(' || x === '[') depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      if (x === ';') return false;
      const w = up(code[j]);
      if (SQL_START.test(w) && punct(code[j + 1]) !== '(') return true;
      if (SQL_STOP.test(w)) return false;
    }
  }
  return false;
}

/** Scalar families that certainly take no index (§9.2). */
const NO_INDEX_FAMILIES = /^(?:numeric|character|binary|datetime|boolean)$/;

/**
 * The kinds of the symbols of one file (§9.2) and of the values between them, over the typer of `sqlscript-types.ts`.
 * `HANA-LINT-407` and `HANA-LINT-410` (§11) build on it.
 */
export class SymbolKinds {
  readonly code: readonly Token[];
  readonly indexOf = new Map<number, number>();
  readonly typer: SqlScriptTyper;
  readonly platforms: TargetPlatforms;
  /** The symbol a reference token names, by token start. */
  private readonly references = new Map<number, SqlScriptSymbol>();
  private readonly cache = new Map<number, Known | null>();
  readonly certain: (symbol: SqlScriptSymbol) => boolean;

  constructor(
    readonly table: SqlScriptSymbolTable,
    platforms: TargetPlatforms | undefined,
    /** The called procedures (type-rules.md §11.2); without them a table variable bound by `CALL` is a table. */
    readonly callees?: Callees
  ) {
    this.code = table.tokens.filter(isCode);
    this.code.forEach((t, i) => this.indexOf.set(t.start, i));
    this.platforms = platformSet(platforms);
    this.typer = createSqlScriptTyper(table, this.platforms, callees);
    for (const o of table.occurrences) if (o.kind === 'definite' && !o.declaration) this.references.set(o.tokenStart, o.symbol);
    this.certain = symbolGuard(table);
  }

  // ---- kinds (§9.2) ----------------------------------------------------------------------------------------------

  /** The kind of a symbol when it is certain (§9.2). */
  known(symbol: SqlScriptSymbol, pending: ReadonlySet<number> = new Set()): Known | undefined {
    const hit = this.cache.get(symbol.id);
    if (hit !== undefined) return hit ?? undefined;
    const k = this.kindOf(symbol, pending);
    this.cache.set(symbol.id, k ?? null);
    return k;
  }

  private kindOf(symbol: SqlScriptSymbol, pending: ReadonlySet<number>): Known | undefined {
    if (!this.certain(symbol)) return undefined;
    switch (symbol.kind) {
      case 'cursor':
        return CURSOR;
      case 'condition':
      case 'loop-variable':
        return undefined;
      case 'table-variable': {
        if (symbol.detail.boundByCall) return this.boundByCall(symbol);
        const definition = symbol.detail.definition;
        if (!definition) return undefined;
        const source = this.singleReference(...this.range(definition));
        // A query or a table expression: certainly a table. One name: a table only when that name is one.
        if (source === null) return TABLE;
        if (!source || pending.has(source.id)) return undefined;
        return this.known(source, new Set([...pending, symbol.id]))?.kind === 'table' ? TABLE : undefined;
      }
      default: {
        const type = this.typer.typeOfSymbol(symbol);
        if (type.kind === 'table' || type.kind === 'array') return { kind: type.kind, type };
        return type.kind === 'scalar' && type.name ? { kind: 'scalar', type } : undefined;
      }
    }
  }

  /**
   * A name that a `CALL` argument binds first (§9.2): a table, unless the callee is known and the parameter is no
   * `OUT` table parameter. For an `IN` parameter the name is a table or view of the database.
   */
  private boundByCall(symbol: SqlScriptSymbol): Known | undefined {
    const arg = symbol.detail.boundBy;
    const callee = arg?.site ? this.callees?.of(arg.site) : undefined;
    if (!arg || !callee) return TABLE;
    const param = this.callees!.parameterOf(arg);
    return param && param.mode !== 'IN' && this.parameterKind(param)?.kind === 'table' ? TABLE : undefined;
  }

  /** The kind of a parameter of a called procedure (§11.2): of its symbol in the file, else of its declared type. */
  parameterKind(param: CalleeParameter): Known | undefined {
    if (param.symbol) return this.known(param.symbol);
    if (param.type === undefined) return undefined;
    const type = this.typer.typeOfDeclaration(param.type);
    if (type.kind === 'table' || type.kind === 'array') return { kind: type.kind, type };
    return type.kind === 'scalar' && type.name ? { kind: 'scalar', type } : undefined;
  }

  // ---- token ranges ----------------------------------------------------------------------------------------------

  /** Code token indices `[first, last)` of the offsets `[start, end)`, outer parentheses removed. */
  range(span: SqlScriptSpan): [number, number] {
    let a = this.indexOf.get(span.start) ?? this.code.length;
    let b = a;
    while (b < this.code.length && this.code[b].end <= span.end) b++;
    while (b - a > 2 && punct(this.code[a]) === '(' && this.closes(a) === b - 1) {
      a++;
      b--;
    }
    return [a, b];
  }

  /** Index of the `)` that closes the `(` at `open`, or `-1`. */
  closes(open: number): number {
    let depth = 0;
    for (let k = open; k < this.code.length; k++) {
      const x = punct(this.code[k]);
      if (x === '(' || x === '[') depth++;
      else if ((x === ')' || x === ']') && --depth === 0) return k;
    }
    return -1;
  }

  /**
   * The symbol that the tokens `[a, b)` name when they are one reference (`:x`, `:"X"`, a bare name the resolver
   * links); `undefined` for a `:name` that names no symbol; `null` when the tokens are no single reference.
   */
  singleReference(a: number, b: number): SqlScriptSymbol | undefined | null {
    const t = this.code[a];
    if (!t) return null;
    if (b - a === 2 && punct(t) === ':' && this.code[a + 1].type === 'qident') return this.references.get(t.start);
    if (b - a !== 1) return null;
    if (t.type === 'var') return this.references.get(t.start);
    return (t.type === 'word' || t.type === 'qident') && this.references.has(t.start) ? this.references.get(t.start) : null;
  }

  /**
   * The kind and type of the value `span` (§9.4 row 6): of the one symbol it names, else of its type (§8); `undefined`
   * for a query, a cursor, and a value of an unknown kind.
   */
  valueOf(span: SqlScriptSpan): { kind: ValueKind; type: SqlType; symbol?: SqlScriptSymbol; start: number; end: number } | undefined {
    const [a, b] = this.range(span);
    if (a >= b) return undefined;
    const symbol = this.singleReference(a, b);
    if (symbol === null) {
      if (/^(?:SELECT|WITH)$/.test(up(this.code[a]))) return undefined;
      const type = this.typer.typeOfRange(span.start, span.end);
      return type.kind === 'scalar' || type.kind === 'table' || type.kind === 'array' ? { kind: type.kind, type, start: span.start, end: span.end } : undefined;
    }
    const known = symbol ? this.known(symbol) : undefined;
    if (!known || known.kind === 'cursor') return undefined;
    const tok = this.code[b - 1];
    return { kind: known.kind, type: known.type, symbol, start: tok.type === 'var' ? tok.start + 1 : tok.start, end: tok.end };
  }

  /** `true` when the conversion catalog converts `from` to `to` on a target platform (§7.3). */
  converts(from: SqlType, to: SqlType): boolean {
    return this.platforms.some((p) => {
      const mode = conversionMode(from, to, p);
      return mode !== undefined && mode !== 'none';
    });
  }
}

class KindChecker extends SymbolKinds {
  /** Starts of the `=` / `:=` tokens that assign: of an assignment statement or a `DECLARE` default. */
  private readonly assignOps = new Set<number>();
  private readonly reported = new Set<string>();
  /** Starts of the findings so far. */
  private readonly starts: number[] = [];

  constructor(
    table: SqlScriptSymbolTable,
    platforms: TargetPlatforms | undefined,
    callees: Callees,
    private readonly out: AnalyzerDiagnostic[]
  ) {
    super(table, platforms, callees);
    for (const a of table.assignments) this.assignOps.add(a.operator.start);
    for (const s of table.symbols) {
      const value = s.detail.initializer?.value;
      const before = value ? this.code[(this.indexOf.get(value.start) ?? 0) - 1] : undefined;
      if (before && /^:?=$/.test(op(before))) this.assignOps.add(before.start);
    }
  }

  // ---- positions -------------------------------------------------------------------------------------------------

  /** `true` when the `FROM` or `JOIN` at `k` takes a table (§9.4 row 4). */
  private isTablePosition(k: number): boolean {
    const { code } = this;
    if (up(code[k]) === 'JOIN' || up(code[k - 1]) === 'DELETE') return true;
    if (up(code[k - 1]) === 'DISTINCT' && /^(?:IS|NOT)$/.test(up(code[k - 2]))) return false;
    let depth = 0;
    for (let j = k - 1; j >= 0; j--) {
      const x = punct(code[j]);
      if (x === ')' || x === ']') depth++;
      else if (x === '(' || x === '[') {
        if (depth === 0) return false;
        depth--;
      } else if (depth === 0) {
        if (x === ';') return false;
        const w = up(code[j]);
        if (w === 'SELECT') return true;
        if (w === 'FROM') return false;
      }
    }
    return false;
  }

  /** `true` when a comparison whose left operand ends at `k` stands in a condition (§9.4 row 1). */
  private inCondition(k: number): boolean {
    const { code } = this;
    let depth = 0;
    for (let j = k; j >= 0 && j > k - 64; j--) {
      const t = code[j];
      const x = punct(t);
      if (x === ')' || x === ']') depth++;
      else if (x === '(' || x === '[') {
        // An unmatched `(` groups the comparison: the word before it decides.
        if (depth > 0) depth--;
      } else if (depth === 0) {
        if (x === ',' || x === ';' || /^:?=$/.test(op(t))) return false;
        const w = up(t);
        if (PREDICATE_CONTEXT.test(w)) return true;
        if (VALUE_CONTEXT.test(w)) return false;
      }
    }
    return false;
  }

  /**
   * `true` when the comparison of an array with the operand that starts or ends at `k` fails (§9.4 row 1): always in
   * SQLScript, in a SQL statement only with a value that is certainly a scalar.
   */
  private failsWithArray(k: number, step: 1 | -1): boolean {
    const { code } = this;
    if (!inSqlStatement(code, k)) return true;
    let last = k;
    while (punct(code[last + step]) === '.' && code[last + 2 * step]) last += 2 * step;
    const [a, b] = step > 0 ? [k, last] : [last, k];
    return code[a] !== undefined && this.valueOf({ start: code[a].start, end: code[b].end })?.kind === 'scalar';
  }

  /** The built-in function whose whole argument the reference `[first, last]` is, and the argument's position. */
  private callSite(first: number, last: number): { name: string; entries: readonly SqlFunctionEntry[]; index: number } | undefined {
    const { code } = this;
    if (!/^[(,]$/.test(punct(code[first - 1])) || !/^[,)]$/.test(punct(code[last + 1]))) return undefined;
    let depth = 0;
    let index = 0;
    let open = -1;
    for (let k = first - 1; k >= 0 && open < 0; k--) {
      const x = punct(code[k]);
      if (x === ')' || x === ']') depth++;
      else if (x === '(' || x === '[') {
        if (depth === 0) open = k;
        else depth--;
      } else if (depth === 0) {
        if (x === ',') index++;
        else if (x === ';') return undefined;
      }
    }
    const fn = code[open - 1];
    if (open < 1 || punct(code[open]) !== '(' || fn.type !== 'word' || fn.text.includes(':')) return undefined;
    if (punct(code[open - 2]) === '.' || /^(?:CALL|NEW)$/.test(up(code[open - 2]))) return undefined;
    const entries = SYS_FUNCTIONS.get(fn.text.toUpperCase());
    return entries ? { name: entries[0].name, entries, index } : undefined;
  }

  // ---- findings --------------------------------------------------------------------------------------------------

  private report(start: number, end: number, message: string): void {
    const key = `${start}:${message}`;
    if (this.reported.has(key)) return;
    this.reported.add(key);
    this.starts.push(start);
    this.out.push({ ruleId: RULE, category: 'lint', severity: 'error', message, start, end, fixes: [] });
  }

  private static asScalar(kind: ValueKind, name: string): string {
    return kind === 'table'
      ? `'${name}' is a table variable and cannot be used as a scalar value. Read a cell with :${name}.<column>[<index>], or use RECORD_COUNT(:${name}) or IS_EMPTY(:${name}).`
      : `'${name}' is an array and cannot be used as a scalar value. Read an element with :${name}[<index>], or use CARDINALITY(:${name}).`;
  }

  run(): void {
    this.occurrences();
    this.assignments();
    this.defaults();
  }

  /** Rows 1 – 5, 7 and 8 of §9.4: the reads of symbols of a known kind. */
  private occurrences(): void {
    const { code } = this;
    for (const o of this.table.occurrences) {
      if (o.kind !== 'definite' || o.declaration || (o.row !== 2 && o.row !== 3 && o.row !== 6)) continue;
      const known = this.known(o.symbol);
      const first = this.indexOf.get(o.tokenStart);
      if (!known || first === undefined) continue;
      const last = punct(code[first]) === ':' ? first + 1 : first;
      const prev = code[first - 1];
      const next = code[last + 1];
      const name = this.table.text.slice(o.nameStart, o.nameEnd);
      const at = (message: string): void => this.report(o.start, o.end, message);

      if (known.kind === 'cursor') {
        // `ROW LIKE :<cursor>` takes the row type of the cursor's query.
        if (o.row !== 3 && punct(next) !== '.' && up(prev) !== 'LIKE') {
          at(`'${name}' is a cursor and cannot be used as a value: use it in OPEN, FETCH, CLOSE or FOR ... AS ${name}, or read an attribute such as ${name}::NOTFOUND.`);
        }
        continue;
      }
      const { kind } = known;
      // Row 4: a table position.
      if (/^(?:FROM|JOIN)$/.test(up(prev))) {
        if (kind !== 'table' && this.isTablePosition(first - 1)) {
          const word = up(prev);
          at(
            kind === 'array'
              ? `'${name}' is an array and cannot be read as a table after ${word}. UNNEST(:${name}) turns it into a table.`
              : `'${name}' is declared as ${formatSqlType(known.type)} and cannot be read as a table after ${word}.`
          );
        }
        continue;
      }
      if (o.row === 3 || punct(next) === '.') continue;
      // Row 7: an index.
      if (punct(next) === '[') {
        if (kind === 'table') at(`Table variable '${name}' takes no index without a column: read a cell with :${name}.<column>[<index>].`);
        else if (kind === 'scalar') this.scalarIndex(known, name, o.start, o.end);
        continue;
      }
      const call = this.callSite(first, last);
      if (kind === 'scalar') {
        // Row 5: a parameter that takes only a table or an array.
        if (!call) continue;
        const takes = new Set(alternativesAt(call.entries, call.index).map((a) => a.kind));
        if (takes.has('scalar')) continue;
        const what = takes.has('table') ? (takes.has('array') ? 'an array or a table' : 'a table') : 'an array';
        at(`${call.name} takes ${what} here: '${name}' is declared as ${formatSqlType(known.type)}.`);
        continue;
      }
      // Rows 1 and 2: an operand of an operator, or a condition by itself.
      if (this.isScalarOperand(kind, first, last)) {
        at(KindChecker.asScalar(kind, name));
        continue;
      }
      // Row 3: an argument of a function that takes no table, or no array.
      if (call && call.entries.every((e) => /^(?:function|aggregate|window)$/.test(e.kind)) && !this.accepts(call.entries, call.index, kind)) {
        at(`${call.name} takes no ${kind}: '${name}' is ${kind === 'table' ? 'a table variable' : 'an array'}.`);
      }
    }
  }

  private scalarIndex(known: Known, name: string, start: number, end: number): void {
    if (known.type.kind !== 'scalar' || !NO_INDEX_FAMILIES.test(known.type.family)) return;
    this.report(
      start,
      end,
      `'${name}' is declared as ${formatSqlType(known.type)} and takes no index: only an array element or a table cell is read by position.`
    );
  }

  /** Rows 1 and 2 of §9.4 for the whole reference `[first, last]` of a table variable or an array. */
  private isScalarOperand(kind: ValueKind, first: number, last: number): boolean {
    const { code } = this;
    const prev = code[first - 1];
    const next = code[last + 1];
    const before = prev && this.assignOps.has(prev.start) ? '' : op(prev);
    const after = op(next);
    if (ARITHMETIC.test(before) || ARITHMETIC.test(after)) return true;
    if (kind === 'table') {
      if (before === '||' || after === '||' || COMPARISON.test(before) || COMPARISON.test(after)) return true;
    } else {
      // `=` also passes an array as a value (`SET ids = :la`): a comparison only in a condition.
      if (COMPARISON.test(after) && (after !== '=' || this.inCondition(first - 1)) && this.failsWithArray(last + 2, 1)) return true;
      if (COMPARISON.test(before) && (before !== '=' || this.inCondition(first - 2)) && this.failsWithArray(first - 2, -1)) return true;
    }
    return CONDITION_START.test(up(prev)) && CONDITION_END.test(up(next));
  }

  /** `true` when the argument at `index` may be of `kind` (§9.3). */
  private accepts(entries: readonly SqlFunctionEntry[], index: number, kind: ValueKind): boolean {
    return alternativesAt(entries, index).some((a) => {
      if (a.kind === kind) return true;
      return kind === 'array' && a.kind === 'scalar' && a.type !== undefined && this.converts(ANY_ARRAY, a.type);
    });
  }

  /** Row 6 of §9.4 for one target and its value. */
  private mismatch(target: SqlScriptSymbol, known: Known, value: SqlScriptSpan): void {
    const v = this.valueOf(value);
    if (!v || v.kind === known.kind || known.kind === 'cursor') return;
    // A finding inside the value already names the cause (`lv = ABS(:lt);`).
    if (this.starts.some((at) => at >= value.start && at < value.end)) return;
    if (known.kind !== 'table' && v.kind !== 'table' && (this.converts(v.type, known.type) || this.converts(known.type, v.type))) return;
    const t = this.table.text.slice(target.nameStart, target.nameEnd);
    const source = v.symbol ? this.table.text.slice(v.symbol.nameStart, v.symbol.nameEnd) : '';
    let message: string;
    if (known.kind === 'scalar') {
      const to = `'${t}', which is declared as ${formatSqlType(known.type)}`;
      if (v.kind === 'array') message = `Cannot assign an array to ${to}. Read one element with an index.`;
      else if (source) message = `Cannot assign table variable '${source}' to ${to}. Read a cell with :${source}.<column>[<index>], or select one value INTO ${t}.`;
      else message = `Cannot assign a table to ${to}. Select one value INTO ${t}.`;
    } else if (known.kind === 'table') {
      message =
        v.kind === 'array'
          ? `Cannot assign an array to table variable '${t}': UNNEST turns an array into a table.`
          : `Cannot assign a scalar value to table variable '${t}': it takes a query, a table variable or a table function.`;
    } else {
      message =
        v.kind === 'table'
          ? `Cannot assign a table to array '${t}': ARRAY_AGG(:<table>.<column>) turns a column into an array.`
          : `Cannot assign a scalar value to array '${t}': set one element with ${t}[<index>] = <value>, or build the array with ARRAY(...).`;
    }
    this.report(v.start, v.end, message);
  }

  /** Rows 6 and 7 of §9.4: assignment statements. */
  private assignments(): void {
    for (const a of this.table.assignments) {
      const known = a.symbol ? this.known(a.symbol) : undefined;
      if (!a.symbol || !known || known.kind === 'cursor' || a.fields.length > 0) continue;
      const name = this.table.text.slice(a.symbol.nameStart, a.symbol.nameEnd);
      if (a.indexed) {
        if (known.kind === 'scalar') this.scalarIndex(known, name, a.start, a.end);
        continue;
      }
      // A value that is a query as a whole, also in parentheses, binds a table variable.
      const first = this.code[this.range(a.value)[0]];
      if (/^(?:SELECT|WITH)$/.test(up(first))) {
        if (known.kind !== 'scalar') continue;
        this.report(
          first.start,
          first.end,
          `Cannot assign a query to '${name}', which is declared as ${formatSqlType(known.type)}: such an assignment binds a table variable. Use SELECT ... INTO ${name}.`
        );
        continue;
      }
      this.mismatch(a.symbol, known, a.value);
    }
  }

  /** Row 6 of §9.4: the defaults of `DECLARE` variables, header declarations and library variables. */
  private defaults(): void {
    const seen = new Set<number>();
    for (const s of this.table.symbols) {
      const value = s.detail.initializer?.value;
      if (!value || !/^(?:variable|header-declaration|library-variable)$/.test(s.kind) || seen.has(value.start)) continue;
      seen.add(value.start);
      const known = this.known(s);
      if (known) this.mismatch(s, known, value);
    }
  }
}

/**
 * Adds the `HANA-LINT-407` findings of `text` to `out` (type-rules.md §9). `source`: the workspace schema index,
 * for the procedures of other files that a `CALL` binds a table variable to (§9.2).
 */
export function checkValueKinds(
  text: string,
  platforms: TargetPlatforms | undefined,
  out: AnalyzerDiagnostic[],
  source?: CalleeSource
): void {
  const table = sqlScriptSymbolsOf(text);
  if (!hasSqlScriptBody(table)) return;
  new KindChecker(table, platforms, calleesOf(table, source), out).run();
}
