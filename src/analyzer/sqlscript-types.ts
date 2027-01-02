/**
 * The SQLScript type model and expression typer `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: the type of a declaration, of a
 * literal and of an expression where it can be known offline, and the conversions between types.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §6 (type model), §7 (conversion catalog), §8 (expression typing). The
 * facts come from `docs/specs/catalogs/type-conversions.json` (generated `type-catalog.ts`) and the return types of
 * `builtin-functions.json`. Anything the typer cannot know is `unknown`, and a rule built on it stays silent (§1 rule 1).
 * Pure TypeScript on the token stream, no `vscode` import.
 */
import { tokenize, type Token } from '../formatter/tokenizer';
import { SQL_FUNCTIONS, type SqlFunctionEntry } from '../sql/sql-catalog';
import type { QueryReader, ResultColumns } from './query-columns';
import type { ObjectReference } from './schema-index';
import type { Callees } from './sqlscript-callees';
import { tokenRange } from './sql-lexical';
import { calculationType, choiceType, concatenationType, negatedType, numberType, type ChoiceOptions, type ExpressionType } from './expression-types';
import type { SqlScriptOccurrence, SqlScriptSpan, SqlScriptSymbol, SqlScriptSymbolTable } from './sqlscript-symbols';
import { WORD_OPERATORS } from './keyword-sets';
import { normalizeSqlScriptName } from './sqlscript-symbols';
import { ALL_PLATFORMS, type PlatformId } from './target-platforms';
import {
  CONFIRMED_COMPARISONS,
  SQL_DATA_TYPES,
  TYPE_ALIASES,
  TYPE_CONVERSIONS,
  TYPE_PRECEDENCE,
  type DataTypeEntry,
  type DataTypeLimits,
  type TypeConversionMode,
  type TypeFamily,
  type TypePlatform,
} from './type-catalog';

// ---- type model (§6) ---------------------------------------------------------------------------------------------

/** How a literal is written (§6.3). */
export type SqlLiteralForm =
  | 'integer'
  | 'decimal'
  | 'float'
  | 'hex'
  | 'string'
  | 'unicode'
  | 'binary'
  | 'date'
  | 'time'
  | 'timestamp'
  | 'boolean';

export interface SqlLiteral {
  readonly form: SqlLiteralForm;
  /**
   * The value: a number as written with its sign (`-12.5`, `1.5E3`, `0x1F`), the characters of a string with `''`
   * read as `'`, the hexadecimal digits of a binary string, `TRUE`, `FALSE` or `UNKNOWN`.
   */
  readonly value: string;
}

/** A value of a built-in SQL type. Only `family` is certain; the rest is set where it is known. */
export interface SqlScalarType {
  readonly kind: 'scalar';
  readonly family: TypeFamily;
  /** Catalog type name, synonyms read (`INT` is `INTEGER`); absent when only the family is known. */
  readonly name?: string;
  /** Characters or bytes of a string or binary type. */
  readonly length?: number;
  /** Set for a fixed-point `DECIMAL(<p>, <s>)` only. */
  readonly precision?: number;
  readonly scale?: number;
  /** Dimension of a vector type. */
  readonly dimension?: number;
  /** The digits that the result of a calculation with integers may have, when they are fewer than those of its type (§8.3). */
  readonly digits?: number;
  /** An integer that is one of several literals: how long it is as a string is not known (§8.5). */
  readonly ofLiterals?: true;
  /** Set when the value is a literal, also after a sign or parentheses. */
  readonly literal?: SqlLiteral;
}

export interface SqlColumnType {
  /** Normalized name (sql-intellisense.md §8.2). */
  readonly name: string;
  readonly type: SqlType;
}

/** The columns of a table, view or table type. */
export interface SqlColumnList {
  readonly columns: readonly SqlColumnType[];
  /** `false` when the list is known in part (§6.4): a listed column has its type, and there may be others. */
  readonly columnsComplete?: false;
  /** `false` when the columns may stand in another order (§6.4): nothing that goes by position is certain. */
  readonly columnsOrdered?: false;
}

export interface SqlTableType extends Partial<SqlColumnList> {
  readonly kind: 'table';
}

/** `columns` of a `table` and a `row`: absent when not known (`TABLE LIKE` without the index, a query). */
export interface SqlRowType extends Partial<SqlColumnList> {
  readonly kind: 'row';
}

export interface SqlArrayType {
  readonly kind: 'array';
  readonly element: SqlType;
}

export interface SqlCursorType {
  readonly kind: 'cursor';
}

/** `NULL`: a value of every type. */
export interface SqlNullType {
  readonly kind: 'null';
}

export interface SqlUnknownType {
  readonly kind: 'unknown';
  /** A type name that is no built-in type: a table type, or a type of another file or schema. */
  readonly typeName?: string;
}

export type SqlType =
  | SqlScalarType
  | SqlTableType
  | SqlRowType
  | SqlArrayType
  | SqlCursorType
  | SqlNullType
  | SqlUnknownType;

export const UNKNOWN_TYPE: SqlUnknownType = { kind: 'unknown' };
const NULL_TYPE: SqlNullType = { kind: 'null' };

/** The conversion key of the fixed-point decimal, as the catalog writes it. */
const FIXED_DECIMAL = 'DECIMAL(p,s)';

const TAGS: Readonly<Record<PlatformId, TypePlatform>> = { xsc: 'XSC', hdi: 'HDI', cloud: 'CLOUD' };
const EVERY_TAG: readonly TypePlatform[] = ['XSC', 'XSA', 'HDI', 'CLOUD'];

const TYPES_BY_NAME: ReadonlyMap<string, DataTypeEntry> = new Map(SQL_DATA_TYPES.map((t) => [t.name, t]));

/** Synonyms that hold on every platform (`INT`, `DEC`, `FLOAT`, `DAYDATE`, `LONGDATE`); the others only in lookups. */
const COMMON_ALIASES = TYPE_ALIASES.filter((a) => EVERY_TAG.every((p) => a.platforms.includes(p)));

const withoutLiteral = <T extends SqlType>(t: T): T => {
  if (t.kind !== 'scalar' || (!t.literal && t.digits === undefined && !t.ofLiterals)) return t;
  const { literal: _literal, digits: _digits, ofLiterals: _ofLiterals, ...rest } = t;
  return rest as T;
};

/** The catalog entry of a type name or common synonym (`int` gives `INTEGER`). */
export function dataType(name: string): DataTypeEntry | undefined {
  const upper = name.toUpperCase();
  const alias = COMMON_ALIASES.find((a) => a.name === upper && !a.argument);
  return TYPES_BY_NAME.get(alias ? alias.type : upper);
}

/** The value limits of a scalar type on `platform`: the type's own, with the Cloud values where they differ. */
export function typeLimits(t: SqlScalarType, platform: PlatformId): DataTypeLimits | undefined {
  const entry = t.name ? TYPES_BY_NAME.get(t.name) : undefined;
  if (!entry || !entry.platforms.includes(TAGS[platform])) return undefined;
  return platform === 'cloud' && entry.cloud ? { ...entry, ...entry.cloud } : entry;
}

/** A built-in scalar type from its name and arguments; `undefined` for a name that is none. */
function scalarType(name: string, args: readonly number[]): SqlScalarType | undefined {
  const upper = name.toUpperCase();
  const n = args[0];
  // A synonym with argument bounds (`FLOAT(<n>)`) applies to an argument in them; one without, to the other uses.
  const named = COMMON_ALIASES.filter((a) => a.name === upper);
  const ranged = named.filter((a) => a.argument);
  const alias =
    ranged.length && n !== undefined
      ? ranged.find((a) => n >= a.argument!.min && n <= a.argument!.max)
      : named.find((a) => !a.argument);
  if (!alias && named.length) return undefined;
  const entry = TYPES_BY_NAME.get(alias ? alias.type : upper);
  if (!entry) return undefined;
  const t: { -readonly [K in keyof SqlScalarType]: SqlScalarType[K] } = { kind: 'scalar', family: entry.family, name: entry.name };
  if (alias?.argument) return t;
  if (entry.length && n !== undefined) t.length = n;
  else if (entry.dimension && n !== undefined) t.dimension = n;
  else if (entry.precision && n !== undefined) {
    t.precision = n;
    t.scale = args[1] ?? entry.scale?.default ?? 0;
  }
  return t;
}

// ---- the workspace schema index (§6.4) ---------------------------------------------------------------------------

/**
 * The database objects of other files that a declaration or an expression names (§6.4): the workspace schema index.
 * Each answer is `undefined` unless the reference names exactly one object of the kind asked for.
 */
export interface SqlTypeSource {
  /** `<table_type>`: the table type that `ref` names, with its columns. */
  typeNamed(ref: ObjectReference): SqlTableType | undefined;
  /** The columns of the table or view that `ref` names (`TABLE LIKE`, `ROW LIKE`, `LIKE <table>.<column>`). */
  tableColumns(ref: ObjectReference): SqlColumnList | undefined;
  /** The type of a call of the scalar function that `ref` names: its one return value. */
  functionType(ref: ObjectReference): SqlType | undefined;
  /** The type of the column that a name token in a query names (§8.2). */
  columnType(tok: Token): SqlType | undefined;
}

// ---- declared types (§6.2) ---------------------------------------------------------------------------------------

const isCode = (t: Token): boolean => t.type !== 'lineComment' && t.type !== 'blockComment';
const up = (t: Token | undefined): string => (t && t.type === 'word' ? t.text.toUpperCase() : '');
const isName = (t: Token | undefined): t is Token => t?.type === 'word' || t?.type === 'qident';

/** The name parts `<a> [. <b>]...` that fill `[start, stop)` exactly; `undefined` for anything else. */
function namePartsIn(code: readonly Token[], start: number, stop: number): Token[] | undefined {
  const parts: Token[] = [];
  for (let k = start; k < stop; k += 2) {
    const t = code[k];
    if (!isName(t) || (t.type === 'word' && t.text.includes(':'))) return undefined;
    parts.push(t);
    if (k + 1 < stop && code[k + 1].text !== '.') return undefined;
  }
  return parts.length > 0 && code[stop - 1] && isName(code[stop - 1]) ? parts : undefined;
}

/** `[<database> .] [<schema> .] <name>` as a reference of the index (workspace-index.md §3.2); the database is ignored. */
export function objectReference(parts: readonly Token[]): ObjectReference | undefined {
  if (parts.length === 0 || parts.length > 3) return undefined;
  const name = normalizeSqlScriptName(parts[parts.length - 1]);
  return parts.length > 1 ? { schema: normalizeSqlScriptName(parts[parts.length - 2]), name } : { name };
}

/** Index of the `)` that closes the `(` at `open`, or `-1`. */
function closeParen(code: readonly Token[], open: number, end: number): number {
  let depth = 0;
  for (let k = open; k < end; k++) {
    const x = code[k].text;
    if (x === '(' || x === '[') depth++;
    else if (x === ')' || x === ']') {
      depth--;
      if (depth === 0) return k;
    }
  }
  return -1;
}

/** Top-level `,`-separated parts of `[start, end)` as `[start, end)` pairs. */
function splitTopLevel(code: readonly Token[], start: number, end: number): Array<[number, number]> {
  const parts: Array<[number, number]> = [];
  let depth = 0;
  let from = start;
  for (let k = start; k < end; k++) {
    const x = code[k].text;
    if (x === '(' || x === '[') depth++;
    else if (x === ')' || x === ']') depth--;
    else if (x === ',' && depth === 0 && code[k].type === 'punct') {
      parts.push([from, k]);
      from = k + 1;
    }
  }
  if (from < end || parts.length) parts.push([from, end]);
  return parts;
}

const unsignedInt = (t: Token | undefined): number | undefined =>
  t && t.type === 'number' && /^\d+$/.test(t.text) ? Number(t.text) : undefined;

/** `<name> <type> [NOT NULL] {, ...}` of `ROW (...)` / `TABLE (...)`; `undefined` when a part does not read. */
function columnList(code: readonly Token[], start: number, end: number, source: SqlTypeSource | undefined): SqlColumnType[] | undefined {
  const columns: SqlColumnType[] = [];
  for (const [s, e] of splitTopLevel(code, start, end)) {
    const nameTok = code[s];
    if (!nameTok || (nameTok.type !== 'word' && nameTok.type !== 'qident') || s + 1 >= e) return undefined;
    // A table constraint (`PRIMARY KEY (a, b)`) is no column.
    if (nameTok.type === 'word' && up(nameTok) === 'PRIMARY' && up(code[s + 1]) === 'KEY') continue;
    // Column constraints after the type: `PRIMARY KEY`, `NOT NULL` (§6.2).
    let stop = e;
    for (;;) {
      if (stop - s > 3 && up(code[stop - 2]) === 'PRIMARY' && up(code[stop - 1]) === 'KEY') stop -= 2;
      else if (stop - s > 3 && up(code[stop - 2]) === 'NOT' && up(code[stop - 1]) === 'NULL') stop -= 2;
      else break;
    }
    columns.push({ name: normalizeSqlScriptName(nameTok), type: declaredType(code, s + 1, stop, source) });
  }
  return columns;
}

/** `<name> SEARCH KEY (<columns>)` ends at `stop`: the index of `SEARCH`, else `stop`. */
function beforeSearchKey(code: readonly Token[], start: number, stop: number): number {
  for (let k = start + 1; k + 2 < stop; k++) {
    if (up(code[k]) === 'SEARCH' && up(code[k + 1]) === 'KEY' && code[k + 2].text === '(' && closeParen(code, k + 2, stop) === stop - 1) return k;
  }
  return stop;
}

/**
 * The type of the declaration tokens `[start, end)` (§6.2): a built-in type with its arguments and `ARRAY`,
 * `TABLE (...)` (`SEARCH KEY` allowed), `ROW (...)`, `[TABLE | ROW] LIKE ...`, a table type name; `NOT NULL` may
 * follow. `AUTO` and anything that does not read to `end` are `unknown`. `source`: the index, for the table types,
 * tables and views of other files (§6.4).
 */
function declaredType(code: readonly Token[], start: number, end: number, source?: SqlTypeSource): SqlType {
  let stop = end;
  if (stop - start >= 3 && up(code[stop - 2]) === 'NOT' && up(code[stop - 1]) === 'NULL') stop -= 2;
  const first = code[start];
  if (!first || start >= stop) return UNKNOWN_TYPE;
  const w = up(first);
  if (w === 'TABLE' || w === 'ROW') {
    if (up(code[start + 1]) === 'LIKE') {
      const kind = w === 'TABLE' ? 'table' : 'row';
      const parts = source ? namePartsIn(code, start + 2, stop) : undefined;
      const ref = parts ? objectReference(parts) : undefined;
      return { kind, ...(ref ? source!.tableColumns(ref) : undefined) };
    }
    if (code[start + 1]?.text !== '(') return UNKNOWN_TYPE;
    const close = closeParen(code, start + 1, stop);
    if (close < 0) return UNKNOWN_TYPE;
    let next = close + 1;
    if (w === 'TABLE' && up(code[next]) === 'SEARCH' && up(code[next + 1]) === 'KEY' && code[next + 2]?.text === '(') {
      next = closeParen(code, next + 2, stop) + 1;
    }
    if (next !== stop) return UNKNOWN_TYPE;
    // `TABLE (...)`: the any table type, whose columns are known only when the routine is compiled.
    if (w === 'TABLE' && code.slice(start + 2, close).map((t) => t.text).join('') === '...') return { kind: 'table' };
    const columns = columnList(code, start + 2, close, source);
    return columns ? { kind: w === 'TABLE' ? 'table' : 'row', columns } : UNKNOWN_TYPE;
  }
  if (w === 'LIKE') {
    // LIKE <table>.<column>: the column's type, for a table or view of the index.
    const parts = source ? namePartsIn(code, start + 1, stop) : undefined;
    const ref = parts && parts.length >= 2 && parts.length <= 3 ? objectReference(parts.slice(0, -1)) : undefined;
    if (!ref) return UNKNOWN_TYPE;
    const column = normalizeSqlScriptName(parts![parts!.length - 1]);
    return source!.tableColumns(ref)?.columns.find((c) => c.name === column)?.type ?? UNKNOWN_TYPE;
  }
  if (w === 'AUTO') return UNKNOWN_TYPE;
  if (w === 'ARRAY' && stop === start + 1) return { kind: 'array', element: UNKNOWN_TYPE };
  if (first.type !== 'word' && first.type !== 'qident') return UNKNOWN_TYPE;
  // A built-in type: <name> [( <n> [, <m>] )] [ARRAY]
  let k = start + 1;
  const args: number[] = [];
  if (first.type === 'word' && code[k]?.text === '(') {
    const close = closeParen(code, k, stop);
    if (close < 0) return UNKNOWN_TYPE;
    for (const [s, e] of splitTopLevel(code, k + 1, close)) {
      const n = e === s + 1 ? unsignedInt(code[s]) : undefined;
      if (n === undefined) return UNKNOWN_TYPE;
      args.push(n);
    }
    k = close + 1;
  }
  const isArray = up(code[k]) === 'ARRAY' && k + 1 === stop;
  if (k === stop || isArray) {
    const scalar = first.type === 'word' ? scalarType(first.text, args) : undefined;
    if (scalar) return isArray ? { kind: 'array', element: scalar } : scalar;
    if (first.type === 'word' && TYPES_BY_NAME.has(first.text.toUpperCase())) return UNKNOWN_TYPE;
    if (!isArray && args.length === 0) return tableTypeNamed(code, start, stop, source);
    return UNKNOWN_TYPE;
  }
  // <schema>.<type>: a table type of another schema; `SEARCH KEY (...)` may follow a table type.
  if (args.length === 0) {
    const named = beforeSearchKey(code, start, stop);
    if (named === start + 1 || (named === start + 3 && code[start + 1].text === '.' && isName(code[start + 2]))) return tableTypeNamed(code, start, named, source);
  }
  return UNKNOWN_TYPE;
}

/**
 * `<name>` or `<schema>.<name>` at `[start, stop)`, no built-in type: the table type of the index it names, else
 * `unknown` with the type name.
 */
function tableTypeNamed(code: readonly Token[], start: number, stop: number, source: SqlTypeSource | undefined): SqlType {
  const parts = namePartsIn(code, start, stop);
  if (!parts) return UNKNOWN_TYPE;
  const ref = objectReference(parts);
  const resolved = ref ? source?.typeNamed(ref) : undefined;
  return resolved ?? { kind: 'unknown', typeName: parts.map(normalizeSqlScriptName).join('.') };
}

/**
 * The type that the declaration text `text` names (`DECIMAL(5, 2)`, `NVARCHAR(20) ARRAY`, `TABLE (id INT)`); with
 * `source`, also a table type, `TABLE LIKE` and `LIKE <table>.<column>` of the index (§6.4).
 */
export function parseSqlType(text: string, source?: SqlTypeSource): SqlType {
  const code = tokenize(text, { collapseFormatOff: false }).filter(isCode);
  return declaredType(code, 0, code.length, source);
}

/** The type of a column with the type text `text`: a built-in scalar or array type, else unknown (§6.4). */
export function columnTypeOf(text: string | undefined): SqlType {
  if (!text) return UNKNOWN_TYPE;
  const known = COLUMN_TYPES.get(text);
  if (known) return known;
  const t = parseSqlType(text);
  const type = (t.kind === 'scalar' && t.name) || t.kind === 'array' ? t : UNKNOWN_TYPE;
  if (COLUMN_TYPES.size >= MAX_COLUMN_TYPES) COLUMN_TYPES.clear();
  COLUMN_TYPES.set(text, type);
  return type;
}

/** The column types that were read last, by their text: thousands of columns have a few types. */
const COLUMN_TYPES = new Map<string, SqlType>();
const MAX_COLUMN_TYPES = 1000;

const LISTS = new WeakMap<ResultColumns, SqlColumnList>();

/**
 * The columns that a query returns or a table variable has (§6.5). A column without a name, or a name given twice,
 * leaves them in part: SAP HANA derives or rejects such a name.
 */
export function sqlColumns(result: ResultColumns): SqlColumnList {
  const known = LISTS.get(result);
  if (known) return known;
  const count = new Map<string, number>();
  for (const { name } of result.columns) count.set(name, (count.get(name) ?? 0) + 1);
  const certain = (name: string): boolean => name !== '' && count.get(name) === 1;
  const list: SqlColumnList = {
    columns: result.columns.filter((c) => c.name !== '').map((c) => ({ name: c.name, type: columnTypeOf(certain(c.name) ? c.sqlType : undefined) })),
    ...(result.complete && result.columns.every((c) => certain(c.name)) ? {} : { columnsComplete: false as const }),
    ...(result.ordered ? {} : { columnsOrdered: false as const }),
  };
  LISTS.set(result, list);
  return list;
}

/**
 * The return type of a catalog function (§8.4) as `parseSqlType` reads it, or `undefined` when it is a text that names
 * no type (`type of <x>`, `numeric (by input type)`, `VOID`). A name that is no built-in type is no type either.
 */
function catalogReturnType(text: string): SqlType | undefined {
  if (text === 'TABLE') return { kind: 'table' };
  const t = parseSqlType(text);
  return t.kind === 'unknown' ? undefined : t;
}

// ---- conversions (§7) ----------------------------------------------------------------------------------------------

/** `same`: one type, no conversion. The other modes: the catalog's (`TypeConversionMode`). */
export type SqlConversionMode = TypeConversionMode | 'same';

const CONVERSIONS: ReadonlyMap<TypePlatform, ReadonlyMap<string, TypeConversionMode>> = (() => {
  const out = new Map<TypePlatform, Map<string, TypeConversionMode>>(EVERY_TAG.map((p) => [p, new Map()]));
  for (const c of TYPE_CONVERSIONS) for (const p of c.platforms) out.get(p)!.set(`${c.from}>${c.to}`, c.mode);
  return out;
})();

/** Synonyms of one platform without an argument (`VARCHAR` is `NVARCHAR` in SAP HANA Cloud). */
const PLATFORM_ALIASES: ReadonlyMap<TypePlatform, ReadonlyMap<string, string>> = new Map(
  EVERY_TAG.map((p) => [p, new Map(TYPE_ALIASES.filter((a) => a.platforms.includes(p) && !a.argument).map((a) => [a.name, a.type]))])
);

/** The catalog key of a type on a platform: its name read through the platform's synonyms, `DECIMAL(p,s)`, `ARRAY`. */
function conversionKey(t: SqlType, tag: TypePlatform): string | undefined {
  if (t.kind === 'array') return 'ARRAY';
  if (t.kind !== 'scalar' || !t.name) return undefined;
  if (t.name === 'DECIMAL' && t.precision !== undefined) return FIXED_DECIMAL;
  return PLATFORM_ALIASES.get(tag)!.get(t.name) ?? t.name;
}

/**
 * How a value of type `from` becomes type `to` on `platform` (§7.3), or `undefined` when either type or the pair is
 * not known: then a rule must not report.
 */
export function conversionMode(from: SqlType, to: SqlType, platform: PlatformId): SqlConversionMode | undefined {
  if (from.kind === 'null') return to.kind === 'unknown' ? undefined : 'ok';
  const tag = TAGS[platform];
  const a = conversionKey(from, tag);
  const b = conversionKey(to, tag);
  if (!a || !b) return undefined;
  if (a === b && a !== FIXED_DECIMAL) return 'same';
  return CONVERSIONS.get(tag)!.get(`${a}>${b}`);
}

/** A value whose type is not known beyond its family, as a message names it. */
const FAMILY_VALUES: Readonly<Partial<Record<TypeFamily, string>>> = { numeric: 'a number', character: 'a string', datetime: 'a date or time' };

/**
 * `conversionMode` of a value, which may have a family and no type (`5`, `:n + 1`): a mode that fails only when every
 * type of the family fails on `platform`, and `undefined` when one of them is not known there.
 */
function valueMode(from: SqlType, to: SqlType, platform: PlatformId): SqlConversionMode | undefined {
  if (from.kind !== 'scalar' || from.name) return conversionMode(from, to, platform);
  const modes = SQL_DATA_TYPES.filter((t) => t.family === from.family && t.platforms.includes(TAGS[platform]))
    .flatMap((t): SqlScalarType[] => {
      const type: SqlScalarType = { kind: 'scalar', family: t.family, name: t.name };
      return t.name === 'DECIMAL' ? [type, { ...type, precision: 38, scale: 0 }] : [type];
    })
    .map((t) => conversionMode(t, to, platform));
  if (modes.length === 0 || modes.includes(undefined)) return undefined;
  return modes.find((m) => m !== 'none' && m !== 'explicit' && m !== 'variable') ?? modes.find((m) => m !== 'none') ?? 'none';
}

/**
 * `true` when a check fails on every platform that has an answer (§7.3): an entry of `fails` for each of `platforms`,
 * `undefined` where the catalog has none. Only SAP HANA Cloud may have none, and not as the only target.
 */
export const failsOnTargets = (platforms: readonly PlatformId[], fails: readonly (boolean | undefined)[]): boolean =>
  fails.includes(true) && fails.every((f, i) => f === true || (f === undefined && platforms[i] === 'cloud'));

/**
 * Why a value of type `from` cannot become type `to` on any of `platforms` (§7.3), as the end of a message; `undefined`
 * when it converts on one of them or a pair is not known. `ofVariable`: the value is made of variables of a routine.
 */
export function conversionFailure(from: SqlType, to: SqlType, platforms: readonly PlatformId[], ofVariable: () => boolean): string | undefined {
  const modes = platforms.map((p) => valueMode(from, to, p));
  if (!failsOnTargets(platforms, modes.map((m) => m && (m === 'none' || m === 'explicit' || m === 'variable')))) return undefined;
  if (modes.includes('variable') && ofVariable()) return undefined;
  const [source, target] = [from, to].map(valueWord);
  if (modes.includes('none')) return `SAP HANA does not convert ${source} to ${target}.`;
  return modes.includes('variable')
    ? `SAP HANA converts ${source} to ${target} only from a variable.`
    : `SAP HANA converts ${source} to ${target} only with CAST or a conversion function.`;
}

/** `true` when the value `span` names a variable or parameter of a routine (§7.3). */
export function namesVariable(table: SqlScriptSymbolTable, { start, end }: SqlScriptSpan): boolean {
  return table.occurrences.some((o) => o.kind !== 'string' && o.tokenStart >= start && o.tokenStart < end);
}

/** A value of this type, as a message names it: `DATE`, or the family when that is all that is known. */
export const typeWord = (t: SqlScalarType): string => t.name ?? t.family;

/** `a DATE`, `an INTEGER`. */
export const withArticle = (word: string): string => `${/^[AEIOU]/.test(word) ? 'an' : 'a'} ${word}`;

/** The type as the reason of a message names it: `DATE`, `a number`. */
export const valueWord = (t: SqlType): string =>
  t.kind !== 'scalar' ? formatSqlType(t) : ((t.literal && t.family === 'numeric' ? undefined : t.name) ?? FAMILY_VALUES[t.family] ?? t.family);

/** The types that `t` may be: itself, or those of its family. */
const possibleTypes = (t: SqlScalarType): readonly string[] => (t.name ? [t.name] : SQL_DATA_TYPES.filter((x) => x.family === t.family).map((x) => x.name));

/** `true` when SAP HANA compares values of the types `a` and `b` on none of `platforms` (§7.5); an unknown type does not count. */
export function neverCompares(a: SqlType, b: SqlType, platforms: readonly PlatformId[]): boolean {
  if (a.kind !== 'scalar' || b.kind !== 'scalar') return false;
  return failsOnTargets(
    platforms,
    platforms.map((p) => {
      const entry = CONFIRMED_COMPARISONS.find((c) => c.platforms.includes(TAGS[p]));
      const groupOf = (name: string): number => entry!.groups.findIndex((g) => g.includes(name));
      const [left, right] = [a, b].map((t) => (entry ? possibleTypes(t).map(groupOf) : []));
      // a type in no group compares with more than one of them, or is not known
      if (left.length === 0 || right.length === 0 || left.includes(-1) || right.includes(-1)) return undefined;
      return left.every((g) => !right.includes(g));
    })
  );
}

/** `true` when SAP HANA compares a column of this type with nothing in a SQL statement, on none of `platforms` (§7.5). */
export const neverComparesColumn = (t: SqlType, platforms: readonly PlatformId[]): boolean =>
  t.kind === 'scalar' &&
  t.name !== undefined &&
  failsOnTargets(
    platforms,
    platforms.map((p) => CONFIRMED_COMPARISONS.find((c) => c.platforms.includes(TAGS[p]))?.neverInSql.includes(t.name!))
  );

/** The type of higher precedence (§7.4) when every platform of `platforms` agrees, else `undefined`. */
function higherPrecedence(a: SqlScalarType, b: SqlScalarType, platforms: readonly PlatformId[]): SqlScalarType | undefined {
  const winners = new Set<SqlScalarType>();
  for (const p of platforms) {
    const tag = TAGS[p];
    const order = TYPE_PRECEDENCE.find((x) => x.platforms.includes(tag))?.order ?? [];
    const ia = order.indexOf(conversionKey(a, tag) ?? '');
    const ib = order.indexOf(conversionKey(b, tag) ?? '');
    if (ia < 0 || ib < 0) return undefined;
    winners.add(ia <= ib ? a : b);
  }
  return winners.size === 1 ? [...winners][0] : undefined;
}

// ---- expression typing (§8) --------------------------------------------------------------------------------------

/** What the typer needs from its surroundings. */
export interface SqlTypeScope {
  /** The type of the variable that a `var`, `word` or `qident` token names; `undefined` when it names none. */
  readonly variable?: (tok: Token) => SqlType | undefined;
  /** Platforms whose data type precedence must agree for an arithmetic result to get a name (§8.3); default all. */
  readonly platforms?: readonly PlatformId[];
  /** The type of a call of the user-defined function `ref` (§8.4); `undefined` when it is not known. */
  readonly routine?: (ref: ObjectReference) => SqlType | undefined;
  /** The type of the column that a name token in a query names (§8.2); `undefined` when it is not known. */
  readonly column?: (tok: Token, qualifier?: Token) => SqlType | undefined;
}

const GLOBAL_FUNCTIONS: ReadonlyMap<string, SqlFunctionEntry> = new Map(
  SQL_FUNCTIONS.filter((f) => f.library === 'SYS').map((f) => [f.name.toUpperCase(), f])
);

/** A word that makes an expression a predicate or condition, whose type the typer does not give (§8.2). */
const isConditionWord = (w: string): boolean => WORD_OPERATORS.has(w) || w === 'MEMBER';
const COMPARISON_OPS = new Set(['=', '<>', '!=', '<', '>', '<=', '>=', '~=', '^=']);
const OPERATOR_PRECEDENCE: Readonly<Record<string, number>> = { '||': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7 };

/** A token after which `+` / `-` is a binary operator: the end of an operand. */
function endsOperand(t: Token | undefined): boolean {
  if (!t) return false;
  if (t.type === 'word') return !isConditionWord(up(t)) && !['THEN', 'ELSE', 'WHEN', 'CASE', 'AS'].includes(up(t));
  if (t.type === 'punct' || t.type === 'op') return t.text === ')' || t.text === ']';
  return t.type !== 'lineComment' && t.type !== 'blockComment';
}

const LITERAL_STRING = /^(N|X)?'([\s\S]*)'$/i;

/** `typed`: the literal has the type of 2.0 SPS 08 (§6.3), else only its family. */
function numberLiteral(text: string, typed: boolean): SqlScalarType {
  const form: SqlLiteralForm = /^[+-]?0x/i.test(text) ? 'hex' : /e/i.test(text) ? 'float' : text.includes('.') ? 'decimal' : 'integer';
  return { kind: 'scalar', family: 'numeric', ...(typed ? numberType(form, text) : undefined), literal: { form, value: text } };
}

/** What `NULL` is in a calculation and next to `||` on 2.0 SPS 08 (§8.3): a string with one digit. */
const NULL_OPERAND: SqlScalarType = { kind: 'scalar', family: 'character', name: 'VARCHAR', length: 1, literal: { form: 'string', value: '1' } };

function stringLiteral(text: string): SqlScalarType | undefined {
  const m = LITERAL_STRING.exec(text);
  if (!m) return undefined;
  const prefix = (m[1] ?? '').toUpperCase();
  if (prefix === 'X') {
    return { kind: 'scalar', family: 'binary', name: 'VARBINARY', length: Math.ceil(m[2].length / 2), literal: { form: 'binary', value: m[2] } };
  }
  const value = m[2].replace(/''/g, "'");
  const name = prefix === 'N' ? 'NVARCHAR' : 'VARCHAR';
  return { kind: 'scalar', family: 'character', name, length: [...value].length, literal: { form: prefix === 'N' ? 'unicode' : 'string', value } };
}

/** The type of `result`; `undefined` when SAP HANA rejects the expression or the type is not known. */
const known = (result: ExpressionType): SqlScalarType | undefined => (result === 'mismatch' ? undefined : result);

/** `true` when two scalar types are one type with the same arguments. */
function sameScalar(a: SqlScalarType, b: SqlScalarType): boolean {
  return a.name === b.name && a.family === b.family && a.length === b.length && a.precision === b.precision && a.scale === b.scale && a.dimension === b.dimension;
}

/**
 * The one type of several values (`CASE` results, `ARRAY(...)` elements, §8.5): `NULL`s left out, one type with the
 * same arguments, else one name, else one family; anything else, or an unknown part, is `unknown`.
 */
function commonType(types: readonly SqlType[]): SqlType {
  const values = types.filter((t) => t.kind !== 'null').map(withoutLiteral);
  if (values.length === 0) return types.length ? NULL_TYPE : UNKNOWN_TYPE;
  if (values.some((t) => t.kind !== 'scalar')) return UNKNOWN_TYPE;
  const scalars = values as SqlScalarType[];
  const [first] = scalars;
  if (scalars.every((t) => sameScalar(t, first))) return first;
  if (first.name && scalars.every((t) => t.name === first.name)) return { kind: 'scalar', family: first.family, name: first.name };
  if (scalars.every((t) => t.family === first.family)) return { kind: 'scalar', family: first.family };
  return UNKNOWN_TYPE;
}

class Typer {
  constructor(
    private readonly code: readonly Token[],
    private readonly scope: SqlTypeScope,
    /** The types of the expressions read so far, by their tokens: nested ones are read for each rule and each level. */
    private readonly known?: Map<number, SqlType>
  ) {}

  private get platforms(): readonly PlatformId[] {
    return this.scope.platforms?.length ? this.scope.platforms : ALL_PLATFORMS;
  }

  /** The types of 2.0 SPS 08 count (§8): SAP HANA Cloud is not the only target platform. */
  private get confirmed(): boolean {
    return this.platforms.some((p) => p !== 'cloud');
  }

  /** The type of the expression `[s, e)`. */
  type(s: number, e: number): SqlType {
    const key = s * (this.code.length + 1) + e;
    const hit = this.known?.get(key);
    if (hit) return hit;
    const type = this.read(s, e);
    this.known?.set(key, type);
    return type;
  }

  private read(s: number, e: number): SqlType {
    const { code } = this;
    if (s >= e) return UNKNOWN_TYPE;
    // ( <expr> ) and ( <subquery> )
    if (code[s].text === '(' && closeParen(code, s, e) === e - 1) {
      const w = up(code[s + 1]);
      return w === 'SELECT' || w === 'WITH' ? UNKNOWN_TYPE : this.type(s + 1, e - 1);
    }
    // The binary operators of lowest precedence at the top level.
    let depth = 0;
    let caseDepth = 0;
    const splits: number[] = [];
    let splitPrec = Infinity;
    for (let k = s; k < e; k++) {
      const t = code[k];
      const x = t.text;
      if (x === '(' || x === '[') depth++;
      else if (x === ')' || x === ']') depth--;
      if (depth > 0) continue;
      const w = up(t);
      if (w === 'CASE') caseDepth++;
      else if (w === 'END' && caseDepth > 0) caseDepth--;
      if (caseDepth > 0) continue;
      if (isConditionWord(w) || (t.type === 'op' && COMPARISON_OPS.has(x))) return UNKNOWN_TYPE;
      const prec = t.type === 'op' ? OPERATOR_PRECEDENCE[x] : undefined;
      if (prec === undefined || k === s || !endsOperand(code[k - 1])) continue;
      if (prec < splitPrec) splits.length = 0;
      if (prec > splitPrec) continue;
      splits.push(k);
      splitPrec = prec;
    }
    // from left to right, so that a long chain needs no recursion
    if (splits.length > 0) return splits.reduce((left, k, i) => this.binary(code[k].text, left, this.type(k + 1, splits[i + 1] ?? e)), this.type(s, splits[0]));
    // Unary sign: a number keeps its literal with the sign.
    if (code[s].type === 'op' && (code[s].text === '-' || code[s].text === '+')) {
      const t = this.type(s + 1, e);
      if (code[s].text === '+' && this.confirmed) return t;
      if (t.kind !== 'scalar') return UNKNOWN_TYPE;
      if (t.family === 'numeric' && t.literal && code[s].text === '-') {
        const v = t.literal.value;
        return numberLiteral(v.startsWith('-') ? v.slice(1) : `-${v}`, this.confirmed);
      }
      if (this.confirmed) return known(negatedType(t)) ?? UNKNOWN_TYPE;
      return t.family === 'numeric' ? t : UNKNOWN_TYPE;
    }
    return this.primary(s, e);
  }

  /** The type of a calculation or of `||` on 2.0 SPS 08 (§8.3); `undefined` when it is not known, and `unknown` for an error. */
  private calculated(op: string, operands: readonly SqlType[]): SqlScalarType | SqlUnknownType | undefined {
    if (operands.length !== 2) return undefined;
    const [a, b] = operands.map((t) => (t.kind === 'null' ? NULL_OPERAND : t));
    if (a.kind !== 'scalar' || b.kind !== 'scalar') return undefined;
    // the product of NULL and a constant has a type of its own
    if (op === '*' && a !== b && [a, b].includes(NULL_OPERAND) && a.literal && b.literal) return undefined;
    const type = op === '||' ? concatenationType(a, b) : calculationType(op, a, b);
    return type === 'mismatch' ? UNKNOWN_TYPE : type;
  }

  private binary(op: string, left: SqlType, right: SqlType): SqlType {
    const calculated = this.confirmed && op !== '%' ? this.calculated(op, [left, right]) : undefined;
    if (calculated) return calculated;
    if (op === '||') return this.concat(withoutLiteral(left), withoutLiteral(right));
    if (op === '%' || left.kind !== 'scalar' || right.kind !== 'scalar' || left.family !== 'numeric' || right.family !== 'numeric') {
      return UNKNOWN_TYPE;
    }
    const numeric: SqlScalarType = { kind: 'scalar', family: 'numeric' };
    // DECIMAL(p1, s1) <op> DECIMAL(p2, s2): the precision and scale table of "Operators" § Arithmetic Operators.
    if (left.precision !== undefined && right.precision !== undefined) {
      const [p1, s1, p2, s2] = [left.precision, left.scale ?? 0, right.precision, right.scale ?? 0];
      let p: number;
      let sc: number;
      if (op === '+' || op === '-') {
        sc = Math.max(s1, s2);
        p = sc + Math.max(p1 - s1, p2 - s2) + 1;
      } else if (op === '*') {
        p = p1 + p2;
        sc = s1 + s2;
      } else {
        sc = Math.max(6, s1 + p2 + 1);
        p = p1 - s1 + s2 + sc;
      }
      return p > 38 ? { ...numeric, name: 'DECIMAL' } : { ...numeric, name: 'DECIMAL', precision: p, scale: sc };
    }
    if (!left.name || !right.name) return numeric;
    const winner = higherPrecedence(left, right, this.platforms);
    // A fixed-point DECIMAL that wins over another type takes a precision the guides do not give.
    if (!winner || winner.precision !== undefined) return numeric;
    return { ...numeric, name: winner.name };
  }

  private concat(left: SqlType, right: SqlType): SqlType {
    if (left.kind === 'array' && right.kind === 'array') {
      const element = commonType([left.element, right.element]);
      return { kind: 'array', element: element.kind === 'null' ? UNKNOWN_TYPE : element };
    }
    if (left.kind !== 'scalar' || right.kind !== 'scalar' || left.family !== 'character' || right.family !== 'character') return UNKNOWN_TYPE;
    if (left.name === 'NVARCHAR' || right.name === 'NVARCHAR') return { kind: 'scalar', family: 'character', name: 'NVARCHAR' };
    if (left.name === 'VARCHAR' && right.name === 'VARCHAR') return { kind: 'scalar', family: 'character', name: 'VARCHAR' };
    return { kind: 'scalar', family: 'character' };
  }

  /** The variable a token names, without a literal. */
  private variable(tok: Token): SqlType {
    const t = this.scope.variable?.(tok);
    return t ? withoutLiteral(t) : UNKNOWN_TYPE;
  }

  private primary(s: number, e: number): SqlType {
    const { code } = this;
    const t = code[s];
    const w = up(t);
    if (e === s + 1) {
      if (t.type === 'number') return numberLiteral(t.text, this.confirmed);
      if (t.type === 'string') {
        const string = stringLiteral(t.text);
        // an empty one is a VARCHAR(1)
        return string && this.confirmed && string.length === 0 ? { ...string, length: 1 } : (string ?? UNKNOWN_TYPE);
      }
      if (t.type === 'var') return this.variable(t);
      if (w === 'NULL') return NULL_TYPE;
      if (w === 'TRUE' || w === 'FALSE' || w === 'UNKNOWN') return { kind: 'scalar', family: 'boolean', name: 'BOOLEAN', literal: { form: 'boolean', value: w } };
      if (t.type === 'word' || t.type === 'qident') {
        const v = this.scope.variable?.(t);
        if (v) return withoutLiteral(v);
        // A function called without parentheses: `CURRENT_DATE`, `CURRENT_TIMESTAMP[(<precision>)]`.
        const fn = t.type === 'word' ? GLOBAL_FUNCTIONS.get(w) : undefined;
        const sig = fn?.signatures[0] ?? '';
        if (fn && (fn.kind === 'niladic' || sig === fn.name || sig.startsWith(`${fn.name}[(`))) return catalogReturnType((this.confirmed && fn.confirmedReturnTypes?.['*']) || fn.returnType) ?? UNKNOWN_TYPE;
        return this.column(t);
      }
      return UNKNOWN_TYPE;
    }
    // <qualifier>.<column> in a query
    if (e === s + 3 && isName(t) && code[s + 1].text === '.' && isName(code[s + 2])) return this.column(code[s + 2], t);
    // DATE'...', TIME'...', TIMESTAMP'...'
    if (e === s + 2 && code[s + 1].type === 'string' && (w === 'DATE' || w === 'TIME' || w === 'TIMESTAMP')) {
      const lit = stringLiteral(code[s + 1].text);
      if (!lit || lit.literal?.form !== 'string') return UNKNOWN_TYPE;
      const form = w.toLowerCase() as 'date' | 'time' | 'timestamp';
      const { value } = lit.literal;
      // without a fraction of a second, 2.0 SPS 08 makes a SECONDDATE of it
      const name = w === 'TIMESTAMP' && this.confirmed && !value.includes('.') ? 'SECONDDATE' : w;
      return { kind: 'scalar', family: 'datetime', name, literal: { form, value } };
    }
    // :var[<i>], :var.<field>, :var.<column>[<i>]
    if (t.type === 'var') return this.access(s, e);
    if (w === 'CASE') return this.caseType(s, e);
    if (w === 'NEW' && e > s + 2 && code[s + 2].text === '(' && closeParen(code, s + 2, e) === e - 1) {
      const st = scalarType(code[s + 1].text, []);
      return st?.family === 'spatial' ? st : UNKNOWN_TYPE;
    }
    const user = this.userCall(s, e);
    if (user) return user;
    if (t.type === 'word' && code[s + 1]?.text === '(') return this.call(s, e);
    return UNKNOWN_TYPE;
  }

  /** The column a name token names in a query (§8.2), without a literal. */
  private column(tok: Token, qualifier?: Token): SqlType {
    const t = this.scope.column?.(tok, qualifier);
    return t ? withoutLiteral(t) : UNKNOWN_TYPE;
  }

  /**
   * `[<schema> .] <name> ( <args> )`, a call of a user-defined function (§8.4): its type when the scope knows it. A
   * built-in function of `SYS`, `CAST`, `ARRAY` and a library member (`lib:f`) are no such call.
   */
  private userCall(s: number, e: number): SqlType | undefined {
    const { code } = this;
    let open = s;
    while (isName(code[open]) && code[open + 1]?.text === '.') open += 2;
    if (!isName(code[open]) || code[open + 1]?.text !== '(' || closeParen(code, open + 1, e) !== e - 1) return undefined;
    const parts = namePartsIn(code, s, open + 1);
    if (!parts) return undefined;
    if (parts.length === 1 && parts[0].type === 'word') {
      const w = up(parts[0]);
      if (w === 'CAST' || w === 'ARRAY' || GLOBAL_FUNCTIONS.has(w)) return undefined;
    }
    const ref = objectReference(parts);
    const t = ref ? this.scope.routine?.(ref) : undefined;
    return t ? withoutLiteral(t) : undefined;
  }

  /** `:var[<i>]`, `:var.<field>`, `:var.<column>[<i>]` (§8.2). */
  private access(s: number, e: number): SqlType {
    const { code } = this;
    let base = this.variable(code[s]);
    let k = s + 1;
    if (code[k]?.text === '.' && (code[k + 1]?.type === 'word' || code[k + 1]?.type === 'qident')) {
      const name = normalizeSqlScriptName(code[k + 1]);
      k += 2;
      const column = base.kind === 'row' || base.kind === 'table' ? base.columns?.find((c) => c.name === name) : undefined;
      if (!column) return UNKNOWN_TYPE;
      // A table column is a value only with an index (`:lt.c[1]`); a row field is one.
      if (base.kind === 'table') {
        if (code[k]?.text !== '[' || closeParen(code, k, e) !== e - 1) return UNKNOWN_TYPE;
        return column.type;
      }
      base = column.type;
    }
    if (k === e) return base;
    if (code[k].text === '[' && closeParen(code, k, e) === e - 1 && base.kind === 'array') return base.element;
    return UNKNOWN_TYPE;
  }

  /** `CASE [<expr>] WHEN ... THEN <r> {WHEN ... THEN <r>} [ELSE <r>] END`: the common type of the results (§8.5). */
  private caseType(s: number, e: number): SqlType {
    const { code } = this;
    if (up(code[e - 1]) !== 'END') return UNKNOWN_TYPE;
    const results: SqlType[] = [];
    let depth = 0;
    let nested = 0;
    let from = -1;
    let hasElse = false;
    for (let k = s + 1; k < e; k++) {
      const x = code[k].text;
      if (x === '(' || x === '[') depth++;
      else if (x === ')' || x === ']') depth--;
      if (depth > 0) continue;
      const w = up(code[k]);
      if (w === 'CASE') nested++;
      else if (w === 'END' && nested > 0) {
        nested--;
        continue;
      }
      if (nested > 0) continue;
      if (w === 'WHEN' || w === 'ELSE' || (w === 'END' && k === e - 1)) {
        if (from >= 0) results.push(this.type(from, k));
        if (w === 'ELSE') hasElse = true;
        from = w === 'ELSE' ? k + 1 : -1;
      } else if (w === 'THEN') from = k + 1;
    }
    // Without ELSE, a CASE that matches no branch is NULL, which every type holds.
    return results.length ? this.choice(results, { ofTime: true, withNull: !hasElse }) : UNKNOWN_TYPE;
  }

  /** The type of a value that is one of `types` (§8.5). */
  private choice(types: readonly SqlType[], options: ChoiceOptions): SqlType {
    const values = types.filter((t) => t.kind === 'scalar');
    const withNull = options.withNull || types.some((t) => t.kind === 'null');
    if (!this.confirmed || values.length === 0 || types.some((t) => t.kind !== 'scalar' && t.kind !== 'null')) return commonType(types);
    const type = choiceType(values, { ...options, withNull });
    return type === 'mismatch' ? UNKNOWN_TYPE : (type ?? commonType(types));
  }

  /**
   * The type of a call on 2.0 SPS 08 of a function that calculates like an operator (§8.3) or returns one of its arguments
   * (§8.5); `undefined` for any other function.
   */
  private modelled(name: string, args: readonly (readonly [number, number])[]): SqlType | undefined {
    if (!this.confirmed) return undefined;
    const types = (list: readonly (readonly [number, number])[]): SqlType[] => list.map(([a, b]) => this.type(a, b));
    if (name === 'NULLIF') {
      const [first] = types(args.slice(0, 1));
      if (first?.kind !== 'scalar' || !first.name) return undefined;
      if (first.name === 'SHORTTEXT') return undefined;
      return withoutLiteral(first.name === 'TINYINT' || first.name === 'SMALLINT' ? { kind: 'scalar', family: 'numeric', name: 'INTEGER' } : first);
    }
    if (args.length < 2) return undefined;
    if (name === 'COALESCE' || name === 'IFNULL') return this.choice(types(args), { vagueStrings: name === 'COALESCE' });
    if (name === 'GREATEST' || name === 'LEAST') {
      const all = types(args);
      return all.some((t) => t.kind === 'scalar' && t.family === 'boolean') ? undefined : this.choice(all, {});
    }
    if (name === 'CONCAT' || name === 'CONCAT_NAZ') return this.calculated('||', types(args));
    if (name === 'NDIV0') return this.calculated('/', types(args));
    if (name === 'MOD') {
      const type = this.calculated('-', types(args));
      // the remainder has no fixed number of digits
      return type?.kind === 'scalar' ? { kind: 'scalar', family: type.family, name: type.name } : undefined;
    }
    // TO_DECIMAL(<value>, <precision>, <scale>)
    if (name === 'TO_DECIMAL') {
      const [p, q] = args.slice(1).map(([a, b]) => (b === a + 1 ? unsignedInt(this.code[a]) : undefined));
      return p !== undefined && q !== undefined ? scalarType('DECIMAL', [p, q]) : undefined;
    }
    // MAP(<expression>, <search value>, <result> {, <search value>, <result>} [, <default>])
    return name === 'MAP' ? this.choice(types(args.filter((_, i) => (i > 0 && i % 2 === 0) || (i === args.length - 1 && i > 2))), { ofTime: true, withNull: args.length % 2 === 1 }) : undefined;
  }

  /** `<function>(<args>) [OVER (...)]`, `CAST(<expr> AS <type>)`, `ARRAY(<values>)` (§8.4). */
  private call(s: number, e: number): SqlType {
    const { code } = this;
    const close = closeParen(code, s + 1, e);
    if (close < 0) return UNKNOWN_TYPE;
    if (close !== e - 1) {
      const over = close + 1;
      if (!(up(code[over]) === 'OVER' && code[over + 1]?.text === '(' && closeParen(code, over + 1, e) === e - 1)) return UNKNOWN_TYPE;
    }
    const name = up(code[s]);
    const args = close === s + 2 ? [] : splitTopLevel(code, s + 2, close);
    if (name === 'CAST') {
      let as = -1;
      let depth = 0;
      for (let k = s + 2; k < close; k++) {
        const x = code[k].text;
        if (x === '(') depth++;
        else if (x === ')') depth--;
        else if (depth === 0 && up(code[k]) === 'AS') as = k;
      }
      return as < 0 ? UNKNOWN_TYPE : declaredType(code, as + 1, close);
    }
    if (name === 'ARRAY') {
      if (args.length === 0 || ['SELECT', 'WITH'].includes(up(code[s + 2]))) return { kind: 'array', element: UNKNOWN_TYPE };
      const types = args.map(([a, b]) => this.type(a, b));
      const common = commonType(types);
      const element = this.confirmed && common.kind === 'scalar' ? withoutArguments(this.choice(types, {})) : common;
      return { kind: 'array', element: element.kind === 'null' ? UNKNOWN_TYPE : element };
    }
    const modelled = this.modelled(name, args);
    if (modelled) return modelled;
    const fn = GLOBAL_FUNCTIONS.get(name);
    if (!fn) return UNKNOWN_TYPE;
    // the seconds of a TIMESTAMP have a fraction
    if (name === 'EXTRACT' && this.confirmed && up(code[s + 2]) === 'SECOND') return UNKNOWN_TYPE;
    const { confirmedReturnTypes: confirmed } = fn;
    const fixed = this.confirmed && confirmed ? confirmed['*'] : fn.returnType;
    const result = fixed === undefined ? undefined : catalogReturnType(fixed);
    if (result) return result;
    /** The type of the argument in the place of `<param>`, when the function takes it without a conversion. */
    const argument = (param: string): SqlType => {
      const index = argumentIndex(fn.signatures, param);
      if (index === undefined || index >= args.length) return UNKNOWN_TYPE;
      // `MAP(..., <result> [, <search_value>, <result> [...]])`: one of several values is the result
      const repeats = fn.signatures.some((sig) => sig.split(`<${param}>`).length > 2);
      if (repeats && index < args.length - 1) return UNKNOWN_TYPE;
      const [start, end] = args[index];
      const type = withoutLiteral(this.type(index === 0 && end > start + 1 && quantifiers(fn.signatures).has(up(code[start])) ? start + 1 : start, end));
      return isAccepted(type, fn.params?.find((p) => p.name === param)?.accepts) ? type : UNKNOWN_TYPE;
    };
    const byInput = this.confirmed && confirmed ? confirmed : fn.returnTypes;
    if (byInput) return fn.params?.length ? resultByInput(byInput, argument(fn.params[0].name)) : UNKNOWN_TYPE;
    // `type of <x> or <y>`: the type of higher precedence
    const either = /^type of <([a-z0-9_]+)> or <([a-z0-9_]+)>$/.exec(fn.returnType);
    if (either) return withoutSize(this.higher(argument(either[1]), argument(either[2])));
    // `type of <x>` / `element type of <x>`
    const m = /^(element )?type of <([a-z0-9_]+)>$/.exec(fn.returnType);
    if (!m) return UNKNOWN_TYPE;
    const arg = argument(m[2]);
    if (m[1]) return arg.kind === 'array' ? arg.element : UNKNOWN_TYPE;
    return withoutSize(arg);
  }

  /** The type of a value that is one of two: their common type (§8.5), else the one of higher precedence (§7.4). */
  private higher(left: SqlType, right: SqlType): SqlType {
    const common = commonType([left, right]);
    if (left.kind !== 'scalar' || right.kind !== 'scalar' || !left.name || !right.name || left.name === right.name) return common;
    const winner = higherPrecedence(left, right, this.platforms);
    if (!winner) return common;
    // A fixed-point DECIMAL that wins over another type takes a precision the guides do not give.
    return { kind: 'scalar', family: winner.family, ...(winner.precision === undefined ? { name: winner.name } : {}) };
  }
}

/**
 * The type of a function result that is taken from an argument (§8.4): without a length or dimension, which the function
 * may change (`LPAD`, `REPLACE`, `SUBVECTOR`). `NULL` gives no type.
 */
function withoutSize(t: SqlType): SqlType {
  if (t.kind === 'null') return UNKNOWN_TYPE;
  if (t.kind !== 'scalar') return t;
  const { length: _length, dimension: _dimension, ...rest } = t;
  return rest;
}

/**
 * What an `AUTO` variable and the elements of `ARRAY(...)` keep of a type on 2.0 SPS 08: its name. A `DECIMAL` is the
 * floating one then, and a string has no length.
 */
function withoutArguments(t: SqlType): SqlType {
  return t.kind === 'scalar' ? { kind: 'scalar', family: t.family, ...(t.name ? { name: t.name } : {}) } : t;
}

/** The precisions that `p'` of a catalog result type takes: the smallest one that holds the precision of the input. */
const WIDENED_PRECISIONS = [18, 28, 38];

/** The result type of a function by the type of its input (`returnTypes`, §8.4); `unknown` for an input without a row. */
function resultByInput(types: Readonly<Record<string, string>>, input: SqlType): SqlType {
  if (input.kind !== 'scalar' || !input.name) return UNKNOWN_TYPE;
  const { precision, scale } = input;
  const result = types[precision !== undefined && input.name === 'DECIMAL' ? FIXED_DECIMAL : input.name];
  if (!result) return UNKNOWN_TYPE;
  if (precision === undefined) return parseSqlType(result);
  const values: Readonly<Record<string, number | undefined>> = { p: precision, "p'": WIDENED_PRECISIONS.find((n) => n >= precision), s: scale ?? 0 };
  return parseSqlType(result.replace(/p'|p|s/g, (part) => String(values[part])));
}

/** The words of an optional group of single words at the start of the parentheses: `[ALL | DISTINCT]`. */
function quantifiers(signatures: readonly string[]): ReadonlySet<string> {
  return new Set(signatures.flatMap((sig) => /^\w+\(\[([A-Z]+(?: \| [A-Z]+)*)\]/.exec(sig)?.[1].split(' | ') ?? []));
}

/** `false` for an argument that SAP HANA converts first: `accepts` (§12.1) has neither its type nor its family. */
function isAccepted(t: SqlType, accepts: readonly string[] | undefined): boolean {
  if (!accepts || accepts.includes('any') || t.kind === 'null') return true;
  if (t.kind === 'scalar') return accepts.includes(t.family) || (t.name !== undefined && accepts.some((a) => dataType(a)?.name === t.name));
  return accepts.includes(t.kind.toUpperCase());
}

/**
 * The argument position of `<param>` in every signature that names it, when they agree and nothing before it is an
 * alternative (`|`, `{`); `undefined` otherwise. An optional group at the start (`[ALL | DISTINCT]`) does not count.
 */
function argumentIndex(signatures: readonly string[], param: string): number | undefined {
  let index: number | undefined;
  for (const sig of signatures) {
    const open = sig.indexOf('(');
    const at = sig.indexOf(`<${param}>`, open);
    if (open < 0 || at < 0) continue;
    const before = sig.slice(open + 1, at).replace(/^\[(?:[^[\],]|\[[^[\]]*\])*\]/, '');
    if (/[|{]/.test(before)) return undefined;
    let depth = 0;
    let commas = 0;
    for (const ch of before) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === ',' && depth === 0) commas++;
    }
    if (index !== undefined && index !== commas) return undefined;
    index = commas;
  }
  return index;
}

/**
 * The type of the expression in the code tokens `[start, end)` (comments removed), or `unknown` (§8). A condition
 * (comparison, `AND`, `IS NULL`, ...) is `unknown` too: SAP HANA keeps predicates apart from `BOOLEAN` values.
 */
export function typeOfExpression(code: readonly Token[], start: number, end: number, scope: SqlTypeScope = {}): SqlType {
  return new Typer(code, scope).type(start, end);
}

/** The type of the expression text `text`, without variables. */
export function typeOfExpressionText(text: string, scope: SqlTypeScope = {}): SqlType {
  const code = tokenize(text, { collapseFormatOff: false }).filter(isCode);
  return typeOfExpression(code, 0, code.length, scope);
}

/**
 * Types the expressions of select lists (`QueryReader.expression`, workspace-index.md §3.8): those whose offsets are in
 * `code`, and those with a text of their own. `undefined` when SAP HANA Cloud is the only target platform: the types
 * are the answers of 2.0 SPS 08.
 */
export function selectListTypes(platforms: readonly PlatformId[], code: readonly Token[] = [], variable?: SqlTypeScope['variable']): QueryReader['expression'] {
  if (!platforms.some((p) => p !== 'cloud')) return undefined;
  return ({ text, start, end }, column) => {
    const own = text === undefined ? code : tokenize(text, { collapseFormatOff: false }).filter(isCode);
    const [a, b] = text === undefined ? tokenRange(own, start!, end!) : [0, own.length];
    const type = typeOfExpression(own, a, b, {
      platforms,
      variable,
      column: (tok, qualifier) => columnTypeOf(column(normalizeSqlScriptName(tok), qualifier && normalizeSqlScriptName(qualifier))),
    });
    // `NULL AS x`
    if (type.kind === 'null') return 'VARCHAR(1)';
    return type.kind === 'scalar' && type.name ? formatSqlType(type) : '';
  };
}

// ---- symbols ------------------------------------------------------------------------------------------------------

/** Types of the symbols of one file and of the expressions between them. */
export interface SqlScriptTyper {
  /** The declared type of a symbol (§6.2); `AUTO` takes its default's type. */
  typeOfSymbol(symbol: SqlScriptSymbol): SqlType;
  /** The type of the expression at the offsets `[start, end)` of the file. */
  typeOfRange(start: number, end: number): SqlType;
  /** The type that a declaration text of another routine names (a parameter of the index, §6.2, §6.4). */
  typeOfDeclaration(text: string): SqlType;
}

/**
 * A typer over the symbols of `table` (sql-intellisense.md §8), for the platforms of the workspace. `callees`: the
 * called procedures and the workspace schema index (§6.4); without them, only the file is read.
 */
export function createSqlScriptTyper(
  table: SqlScriptSymbolTable,
  platforms: readonly PlatformId[] = ALL_PLATFORMS,
  callees?: Callees
): SqlScriptTyper {
  const source = callees?.types;
  const routineNames = new Set(table.routines.map((r) => r.name));
  const code = table.tokens.filter(isCode);
  const occurrences = new Map<number, SqlScriptOccurrence>();
  for (const o of table.occurrences) if (o.kind === 'definite' && !o.declaration) occurrences.set(o.tokenStart, o);
  const cache = new Map<number, SqlType>();
  const pending = new Set<number>();
  const expressions = new Map<number, SqlType>();

  const scope: SqlTypeScope = {
    platforms,
    variable: (tok) => {
      const o = occurrences.get(tok.start);
      return o ? typeOfSymbol(o.symbol) : undefined;
    },
    ...(source
      ? {
          // A routine of the file comes first (§11.2): a function of the index with its name is not read.
          routine: (ref: ObjectReference) => (routineNames.has(ref.name) ? undefined : source.functionType(ref)),
          column: (tok: Token) => source.columnType(tok),
        }
      : {}),
  };

  /** A table variable that a `CALL` binds: the type of the `OUT` table parameter it is bound to (§6.2). */
  const boundByCall = (symbol: SqlScriptSymbol): SqlType => {
    const arg = symbol.detail.boundBy;
    const param = arg && callees ? callees.parameterOf(arg) : undefined;
    if (!param || param.mode === 'IN') return { kind: 'table' };
    const t = param.symbol ? typeOfSymbol(param.symbol) : param.type !== undefined ? parseSqlType(param.type, source) : UNKNOWN_TYPE;
    return t.kind === 'table' ? t : { kind: 'table' };
  };

  const typeOfRange = (start: number, end: number): SqlType => {
    const [a, b] = tokenRange(code, start, end);
    // while the type of an `AUTO` variable is read, one that reads itself has none
    return new Typer(code, scope, pending.size === 0 ? expressions : undefined).type(a, b);
  };

  /** The columns that a table variable is bound to, when they are certain (§6.5). */
  const tableColumns = (symbol: SqlScriptSymbol): SqlTableType | undefined => {
    const result = callees?.variables.certain(symbol);
    return result && { kind: 'table', ...sqlColumns(result) };
  };

  const declared = (symbol: SqlScriptSymbol): SqlType => {
    const { detail } = symbol;
    switch (symbol.kind) {
      case 'cursor':
        return { kind: 'cursor' };
      case 'table-variable':
        return tableColumns(symbol) ?? (symbol.detail.boundByCall ? boundByCall(symbol) : { kind: 'table' });
      case 'transition': {
        // `NEW ROW n` of a trigger on `t` has the columns of `ROW LIKE t`
        const { shape, table: subject } = detail.transition!;
        return (shape === 'TABLE' && tableColumns(symbol)) || parseSqlType(`${shape} LIKE ${table.text.slice(subject.start, subject.end)}`, source);
      }
      case 'condition':
      case 'loop-variable':
        return UNKNOWN_TYPE;
      default:
        break;
    }
    if (!detail.type) return UNKNOWN_TYPE;
    const [a, b] = tokenRange(code, detail.type.start, detail.type.end);
    if (b === a + 1 && up(code[a]) === 'AUTO') {
      const columns = tableColumns(symbol);
      if (columns || !detail.initializer) return columns ?? UNKNOWN_TYPE;
      const type = typeOfRange(detail.initializer.value.start, detail.initializer.value.end);
      return platforms.some((p) => p !== 'cloud') ? withoutArguments(type) : withoutLiteral(type);
    }
    const type = declaredType(code, a, b, source);
    // `TABLE LIKE :lt`: the columns of another table variable
    return type.kind === 'table' && !type.columns ? (tableColumns(symbol) ?? type) : type;
  };

  function typeOfSymbol(symbol: SqlScriptSymbol): SqlType {
    const hit = cache.get(symbol.id);
    if (hit) return hit;
    if (pending.has(symbol.id)) return UNKNOWN_TYPE;
    pending.add(symbol.id);
    const t = declared(symbol);
    pending.delete(symbol.id);
    cache.set(symbol.id, t);
    return t;
  }

  return { typeOfSymbol, typeOfRange, typeOfDeclaration: (text) => parseSqlType(text, source) };
}

// ---- display ------------------------------------------------------------------------------------------------------

/** A type as SQL writes it (`DECIMAL(5, 2)`, `NVARCHAR(20) ARRAY`); a type of which only the family is known by the family. */
export function formatSqlType(t: SqlType): string {
  switch (t.kind) {
    case 'scalar': {
      if (!t.name) return t.family;
      if (t.precision !== undefined) return `${t.name}(${t.precision}, ${t.scale ?? 0})`;
      const arg = t.length ?? t.dimension;
      return arg !== undefined ? `${t.name}(${arg})` : t.name;
    }
    case 'array':
      return `${formatSqlType(t.element)} ARRAY`;
    case 'table':
    case 'row': {
      const head = t.kind.toUpperCase();
      return t.columns && t.columnsComplete !== false ? `${head} (${t.columns.map((c) => `${c.name} ${formatSqlType(c.type)}`).join(', ')})` : head;
    }
    case 'cursor':
      return 'CURSOR';
    case 'null':
      return 'NULL';
    default:
      return t.typeName ?? 'unknown';
  }
}
