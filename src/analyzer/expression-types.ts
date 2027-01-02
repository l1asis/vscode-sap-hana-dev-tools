/**
 * The types that SAP HANA 2.0 SPS 08 gives to number literals, calculations, `||` and choices between values `[XSC]`
 * `[XSA]` `[HDI]`. The guides give no type for most of them; these are the answers of a system, so that SAP HANA Cloud
 * as the only target platform does not read them.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §6.3, §8.3, §8.5. Pure TypeScript, no `vscode` import.
 */
import type { SqlLiteral, SqlScalarType } from './sqlscript-types';
import { CONFIRMED_COMPARISONS, CONFIRMED_SIZES, TYPE_PRECEDENCE } from './type-catalog';

/** The type of a result; `mismatch`: error 266, the types do not go together; `undefined`: not known. */
export type ExpressionType = SqlScalarType | 'mismatch' | undefined;

/** The digits of a number, and how many of them stand after the decimal point. */
interface Digits {
  readonly precision: number;
  readonly scale: number;
}

const MAX_PRECISION = 38;
const MAX_CHARACTERS = 5000;
const INTEGER_LIMIT = 2n ** 31n;
const BIGINT_LIMIT = 2n ** 63n;

const [{ digits: INTEGER_DIGITS, characters: TEXT_LENGTHS }] = CONFIRMED_SIZES;
const [{ groups: GROUPS }] = CONFIRMED_COMPARISONS;
/** The numeric types, the one that wins over the others first. */
const NUMBERS: readonly string[] = TYPE_PRECEDENCE.find((p) => p.platforms.includes('XSC'))!.order;

const number = (name: string): SqlScalarType => ({ kind: 'scalar', family: 'numeric', name });
/** `DECIMAL(p, s)`, or the floating `DECIMAL` where the digits are too many for it. */
const decimal = ({ precision, scale }: Digits): SqlScalarType => (precision > MAX_PRECISION ? number('DECIMAL') : { ...number('DECIMAL'), precision, scale });
const isFixed = (t: SqlScalarType): boolean => t.name === 'DECIMAL' && t.precision !== undefined;
const isInteger = (t: SqlScalarType): boolean => t.name !== undefined && t.name in INTEGER_DIGITS;
/** `SHORTTEXT` is an `NVARCHAR` in an expression. */
const isString = (t: SqlScalarType): boolean => t.name === 'VARCHAR' || t.name === 'NVARCHAR' || t.name === 'SHORTTEXT';
const isUnicode = (t: SqlScalarType): boolean => t.name === 'NVARCHAR' || t.name === 'SHORTTEXT';
const precedenceOf = (t: SqlScalarType): number => NUMBERS.indexOf(isFixed(t) ? 'DECIMAL(p,s)' : t.name!);

// ---- literals (§6.3) -----------------------------------------------------------------------------------------------

/** The digits of a number as it is written, without the leading zeros: `0.05` has 2, both after the point. */
function writtenDigits(written: string): Digits | undefined {
  const m = /^[+-]?(\d*)(?:\.(\d*))?(?:E([+-]?\d+))?$/i.exec(written);
  if (!m || (!m[1] && !m[2])) return undefined;
  const [, whole, fraction = '', exponent = '0'] = m;
  const shift = Number(exponent);
  if (Math.abs(shift) > 1000) return undefined;
  const all = whole + fraction;
  const scale = Math.max(fraction.length - shift, 0);
  const before = all.padEnd(whole.length + shift, '0').slice(0, Math.max(whole.length + shift, 0)).replace(/^0+/, '').length;
  return { precision: Math.max(before + scale, 1), scale };
}

/** The type of a number literal; `undefined` for a text that is no number. */
export function numberType(form: SqlLiteral['form'], written: string): SqlScalarType | undefined {
  if (form === 'integer' || form === 'hex') {
    const unsigned = written.replace(/^[+-]/, '');
    if (!/^(?:\d+|0x[\da-f]+)$/i.test(unsigned)) return undefined;
    const value = BigInt(unsigned);
    const limit = written.startsWith('-') ? value - 1n : value;
    if (limit < INTEGER_LIMIT) return number('INTEGER');
    if (limit < BIGINT_LIMIT) return number('BIGINT');
    return form === 'hex' ? undefined : decimal({ precision: value.toString().length, scale: 0 });
  }
  const digits = writtenDigits(written);
  return digits && decimal(digits);
}

/** The number that a string literal holds, as a calculation reads it. */
function numberIn(t: SqlScalarType): SqlScalarType | undefined {
  const { literal } = t;
  if (!literal || !isString(t)) return undefined;
  const written = literal.value;
  const type = numberType(/^[+-]?\d+$/.test(written) ? 'integer' : 'decimal', written);
  return type && { ...type, literal: { form: 'decimal', value: written } };
}

// ---- calculations (§8.3) -------------------------------------------------------------------------------------------

/** An integer literal as SAP HANA writes it: `0x2A` is `42`, `007` is `7`. */
function integerText({ value }: SqlLiteral): string {
  const digits = BigInt(value.replace(/^[+-]/, '')).toString();
  return value.startsWith('-') ? `-${digits}` : digits;
}

/** The digits that a number has in the formulas for `DECIMAL`: an integer literal has those it is written with. */
function digitsOf(t: SqlScalarType): Digits | undefined {
  if (isFixed(t)) return { precision: t.precision!, scale: t.scale ?? 0 };
  if (!isInteger(t)) return undefined;
  return { precision: t.literal ? integerText(t.literal).replace('-', '').length : (t.digits ?? INTEGER_DIGITS[t.name!]), scale: 0 };
}

/** `DECIMAL(p1, s1) <op> DECIMAL(p2, s2)` by "Operators" § Arithmetic Operators. */
function calculated(op: string, a: Digits, b: Digits): SqlScalarType {
  if (op === '*') return decimal({ precision: a.precision + b.precision, scale: a.scale + b.scale });
  if (op === '/') {
    const scale = Math.max(6, a.scale + b.precision + 1);
    return decimal({ precision: a.precision - a.scale + b.scale + scale, scale });
  }
  const scale = Math.max(a.scale, b.scale);
  return decimal({ precision: scale + Math.max(a.precision - a.scale, b.precision - b.scale) + 1, scale });
}

/** The type of a calculation with two integer literals, which SAP HANA works out at once. */
function constantType(op: string, a: SqlScalarType, b: SqlScalarType): SqlScalarType {
  const [x, y] = [a, b].map((t) => BigInt(integerText(t.literal!)));
  const value = op === '*' ? x * y : op === '+' ? x + y : x - y;
  const written = value.toString();
  const { name } = numberType('integer', written)!;
  const type = a.name === 'BIGINT' || b.name === 'BIGINT' ? 'BIGINT' : 'INTEGER';
  if (name !== 'INTEGER' && name !== 'BIGINT') return number('DECIMAL');
  // a sum that leaves the type is a DECIMAL, a product the next larger integer
  if (name === 'BIGINT' && type === 'INTEGER') return op === '*' ? { ...number('BIGINT'), digits: written.replace('-', '').length } : number('DECIMAL');
  const digits = op === '*' ? digitsOf(a)!.precision + digitsOf(b)!.precision : Math.max(digitsOf(a)!.precision, digitsOf(b)!.precision) + 1;
  return digits < INTEGER_DIGITS[type] ? { ...number(type), digits } : number(type);
}

/** The types that no calculation takes. Those of LOB values, vectors and JSON are not known. */
export const neverCalculates = (t: SqlScalarType): boolean => t.family === 'datetime' || t.family === 'boolean' || t.family === 'binary' || t.name === 'ALPHANUM' || t.family === 'spatial';

/** The type of `<a> <op> <b>`, `<op>` one of `+ - * /`. */
export function calculationType(op: string, a: SqlScalarType, b: SqlScalarType): ExpressionType {
  if (neverCalculates(a) || neverCalculates(b)) return 'mismatch';
  const [x, y] = [a, b].map((t) => (isString(t) ? t : t.family === 'numeric' && t.name ? t : undefined));
  if (!x || !y) return undefined;
  const strings = [x, y].filter(isString).length;
  // a string literal counts as the number it holds, and a column as the floating DECIMAL
  const read = (t: SqlScalarType, other: SqlScalarType): SqlScalarType => {
    if (!isString(t)) return t;
    const literal = numberIn(t);
    if (literal && (op === '/' || !isString(other))) return literal;
    return number(other.name === 'SMALLDECIMAL' ? 'SMALLDECIMAL' : 'DECIMAL');
  };
  if (strings === 1 && op !== '/') {
    const other = isString(x) ? y : x;
    if (isInteger(other)) return number(other.name === 'BIGINT' ? 'BIGINT' : 'INTEGER');
  }
  const [left, right] = [read(x, y), read(y, x)];
  const [p, q] = [digitsOf(left), digitsOf(right)];
  if (!p || !q) return number(precedenceOf(left) <= precedenceOf(right) ? left.name! : right.name!);
  if (strings === 0 && isInteger(left) && isInteger(right)) {
    if (op !== '/' && left.literal && right.literal) return constantType(op, left, right);
    if (op === '/') return decimal({ precision: Math.max(p.precision, q.precision) + 6, scale: 6 });
    const name = left.name === 'BIGINT' || right.name === 'BIGINT' ? 'BIGINT' : 'INTEGER';
    const digits = op === '*' ? p.precision + q.precision : Math.max(p.precision, q.precision) + 1;
    return digits < INTEGER_DIGITS[name] ? { ...number(name), digits } : number(name);
  }
  return calculated(op, p, q);
}

/** The type of `- <t>`. */
export function negatedType(t: SqlScalarType): ExpressionType {
  if (neverCalculates(t)) return 'mismatch';
  if (isString(t)) return number('DECIMAL');
  if (t.family !== 'numeric') return undefined;
  return t.name === 'TINYINT' || t.name === 'SMALLINT' ? { ...number('INTEGER'), digits: INTEGER_DIGITS[t.name] } : t;
}

// ---- strings (§8.3) ------------------------------------------------------------------------------------------------

/** The characters that a value has as a string. */
function charactersOf(t: SqlScalarType): number | undefined {
  if (t.family === 'character') return t.literal ? [...t.literal.value].length : t.length;
  if (t.family === 'binary') return t.literal ? t.literal.value.length : t.length === undefined ? undefined : t.length * 2;
  // a whole number keeps its digits, and one below 1 has a zero before the point
  if (t.literal?.form === 'integer') return t.literal.value.replace('+', '').length;
  if (t.literal?.form === 'timestamp') return t.literal.value.length;
  if (isFixed(t)) return t.precision! + (t.precision === t.scale ? 3 : 2);
  if (isInteger(t) && t.literal) return integerText(t.literal).length;
  if (t.ofLiterals) return undefined;
  if (t.digits !== undefined) return t.digits + 1;
  return t.name === undefined ? undefined : TEXT_LENGTHS[t.name];
}

/** `VARCHAR(n)` or `NVARCHAR(n)` with at most 5000 characters; a variable of a routine may have more, which gives no length. */
const sized = (name: string, lengths: readonly (number | undefined)[], combine: (...n: number[]) => number): SqlScalarType => {
  const type: SqlScalarType = { kind: 'scalar', family: 'character', name };
  if (lengths.some((n) => n === undefined || n > MAX_CHARACTERS)) return type;
  return { ...type, length: Math.min(Math.max(combine(...(lengths as number[])), 1), MAX_CHARACTERS) };
};

/** The type of `<a> || <b>`. */
export function concatenationType(a: SqlScalarType, b: SqlScalarType): ExpressionType {
  if (a.family === 'spatial' || b.family === 'spatial') return 'mismatch';
  for (const t of [a, b]) if (!t.name || t.family === 'lob' || t.family === 'vector' || t.family === 'json') return undefined;
  return sized([a, b].some(isUnicode) ? 'NVARCHAR' : 'VARCHAR', [a, b].map(charactersOf), (x, y) => x + y);
}

// ---- one of several values (§8.5) ----------------------------------------------------------------------------------

/** What tells the functions apart that return one of their arguments. */
export interface ChoiceOptions {
  /** A `TIME` and a `TIMESTAMP` make a `TIME`: in `CASE` and `MAP`. */
  readonly ofTime?: boolean;
  /** The digits of a string literal do not count: in `COALESCE`. */
  readonly vagueStrings?: boolean;
  /** One of the values is `NULL`, also that of a `CASE` without `ELSE`. */
  readonly withNull?: boolean;
}

const groupOf = (t: SqlScalarType): number => GROUPS.findIndex((g) => g.includes(isFixed(t) ? 'DECIMAL(p,s)' : t.name!));
/** The type of highest precedence. */
const highest = (types: readonly SqlScalarType[]): SqlScalarType => types.reduce((a, b) => (precedenceOf(b) < precedenceOf(a) ? b : a));

/** The type of a value that is one of `types`, which are not `NULL`. */
export function choiceType(types: readonly SqlScalarType[], { ofTime, vagueStrings, withNull }: ChoiceOptions = {}): ExpressionType {
  if (types.every((t) => t.family === 'spatial')) return { kind: 'scalar', family: 'spatial', name: types.every((t) => t.name === types[0].name) ? types[0].name : 'ST_GEOMETRY' };
  if (types.some((t) => t.family === 'spatial')) return types.every((t) => t.family === 'spatial' || t.name) ? 'mismatch' : undefined;
  if (types.some((t) => !t.name || !(isString(t) || groupOf(t) >= 0))) return undefined;
  const strings = types.filter(isString);
  const others = types.filter((t) => !isString(t));
  const asString = (name = types.some(isUnicode) ? 'NVARCHAR' : 'VARCHAR'): SqlScalarType => sized(name, types.map(charactersOf), Math.max);
  if (others.length === 0) return asString();
  const [first] = others;
  const plain = (name: string): SqlScalarType => ({ kind: 'scalar', family: first.family, name });
  if (new Set(others.map(groupOf)).size > 1) {
    if (ofTime && others.every((t) => t.family === 'datetime' && t.name !== 'DATE')) return plain('TIME');
    return strings.length > 0 ? asString() : 'mismatch';
  }
  if (first.family === 'numeric') return numberOf(others, strings, { vagueStrings, withNull });
  if (first.family === 'datetime') return plain(highest(others).name!);
  if (first.name === 'ALPHANUM') return { ...asString('ALPHANUM') };
  if (strings.length > 0) return asString();
  const lengths = others.map((t) => t.length);
  return lengths.some((n) => n === undefined) ? plain(first.name!) : { ...plain(first.name!), length: Math.max(...(lengths as number[])) };
}

/** The type of a value that is one of `numbers`, or the number in one of `strings`. */
function numberOf(numbers: readonly SqlScalarType[], strings: readonly SqlScalarType[], { vagueStrings, withNull }: ChoiceOptions): ExpressionType {
  const read = strings.map(numberIn);
  // some string literals that are no number fail, and an empty one next to an integer is a BIGINT
  if (strings.some((t, i) => t.literal && !read[i])) return undefined;
  const top = highest(numbers);
  if (isInteger(top)) {
    const type = number(strings.some((t) => t.literal) && top.name !== 'BIGINT' ? 'INTEGER' : top.name!);
    return numbers.every((t) => t.literal) ? { ...type, ofLiterals: true } : type;
  }
  const all = [...numbers, ...read.flatMap((t) => t ?? [])].map(digitsOf);
  if (!isFixed(top) || all.includes(undefined)) return number(top.name!);
  if (strings.some((t) => vagueStrings || !t.literal)) return number('DECIMAL');
  const scale = Math.max(...all.map((d) => d!.scale));
  return decimal({ precision: scale + Math.max(withNull ? 1 : 0, ...all.map((d) => d!.precision - d!.scale)), scale });
}
