/**
 * `HANA-LINT-408`: a literal that the type of its target cannot hold; `HANA-LINT-409`: a literal that fits only
 * through an implicit conversion `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Checks the literal defaults of declarations and parameters, the literal values of assignments and the literal values
 * of an insert into a table variable (`sqlscript-inserts.ts`) against the declared type: the conversion catalog, the
 * value limits of `type-conversions.json`, the length of a string and the parts of a date or time. `table-inserts.ts`
 * hands over the literal values of an insert into a table. Numbers are compared as exact integers, never as floating-point values.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §10. `HANA-LINT-409` is off by default (`DEFAULT_OFF_RULES`).
 */
import type { Token } from '../formatter/tokenizer';
import { calleesOf, type Callees, type CalleeSource } from './sqlscript-callees';
import { insertTargets } from './sqlscript-inserts';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { hasSqlScriptBody, symbolGuard, type SqlScriptAssignment, type SqlScriptSpan, type SqlScriptSymbol, type SqlScriptSymbolTable } from './sqlscript-symbols';
import { conversionMode, createSqlScriptTyper, formatSqlType, typeLimits, type SqlScalarType, type SqlScriptTyper, type SqlType } from './sqlscript-types';
import { platformSet, type TargetPlatforms } from './target-platforms';
import type { AnalyzerDiagnostic, CodeFixSuggestion } from './types';

const RULE_FIT = 'HANA-LINT-408';
const RULE_IMPLICIT = 'HANA-LINT-409';

interface Outcome {
  readonly ruleId: typeof RULE_FIT | typeof RULE_IMPLICIT;
  readonly message: string;
  /** The text that replaces the literal token. */
  readonly replacement?: string;
}

const misfit = (message: string): Outcome => ({ ruleId: RULE_FIT, message });

// ---- numbers -------------------------------------------------------------------------------------------------------

/** A number read exactly: its value without the decimal places, and whether those hold a digit other than 0. */
interface ExactNumber {
  readonly value: bigint;
  readonly fraction: boolean;
}

const DECIMAL_NUMBER = /^([+-])?(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;
const HEX_NUMBER = /^([+-])?0[xX]([0-9a-fA-F]+)$/;
/** More zeros than any limit of the catalog has digits: a larger exponent changes no comparison. */
const MAX_EXPONENT = 400;

function parseDecimal(text: string): ExactNumber | undefined {
  const m = DECIMAL_NUMBER.exec(text);
  if (!m || (!m[2] && !m[3])) return undefined;
  const digits = (m[2] + (m[3] ?? '')).replace(/^0+/, '');
  const exponent = (m[4] ? Number(m[4]) : 0) - (m[3]?.length ?? 0);
  let magnitude = 0n;
  let fraction = false;
  if (digits && exponent >= 0) {
    magnitude = BigInt(digits + '0'.repeat(Math.min(exponent, MAX_EXPONENT)));
  } else if (digits) {
    const whole = digits.length + exponent;
    if (whole > 0) magnitude = BigInt(digits.slice(0, whole));
    fraction = /[1-9]/.test(digits.slice(Math.max(whole, 0)));
  }
  return { value: m[1] === '-' ? -magnitude : magnitude, fraction };
}

/** A number literal as the typer keeps it: decimal, with an exponent, or hexadecimal. */
function parseNumber(text: string): ExactNumber | undefined {
  const hex = HEX_NUMBER.exec(text);
  if (!hex) return parseDecimal(text);
  const magnitude = BigInt(`0x${hex[2]}`);
  return { value: hex[1] === '-' ? -magnitude : magnitude, fraction: false };
}

// ---- dates and times -----------------------------------------------------------------------------------------------

const DATE_SHAPE = String.raw`(?:(\d{1,4})[-/](\d{1,2})[-/](\d{1,2})|(\d{4})(\d{2})(\d{2}))`;
const TIME_SHAPE = String.raw`(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.\d+)?)?(?:\s*[AaPp][Mm])?`;
const DATE_ONLY = new RegExp(`^${DATE_SHAPE}$`);
const TIME_ONLY = new RegExp(`^${TIME_SHAPE}$`);
const DATE_TIME = new RegExp(`^${DATE_SHAPE}[ T]${TIME_SHAPE}$`);

/** The numbers of a date (year, second part, third part) and of a time, as far as the text has their shape. */
interface DateTimeParts {
  readonly date?: readonly number[];
  readonly time?: readonly number[];
}

const numbers = (parts: ReadonlyArray<string | undefined>): number[] => parts.filter((p): p is string => p !== undefined).map(Number);

function dateTimeParts(text: string): DateTimeParts | undefined {
  let m = DATE_ONLY.exec(text);
  if (m) return { date: numbers(m.slice(1, 7)) };
  m = TIME_ONLY.exec(text);
  if (m) return { time: numbers(m.slice(1, 4)) };
  m = DATE_TIME.exec(text);
  return m ? { date: numbers(m.slice(1, 7)), time: numbers(m.slice(7, 10)) } : undefined;
}

function isDate(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
  return day <= days;
}

/** `true` when the parts are no date with the second and third part read either way; the empty date is one. */
function isNoDate([year, a, b]: readonly number[]): boolean {
  if (year === 0 && a === 0 && b === 0) return false;
  return !isDate(year, a, b) && !isDate(year, b, a);
}

/** `true` when a part is above 59, or no part can be the hour (0 to 24). */
const isNoTime = (parts: readonly number[]): boolean => parts.some((p) => p > 59) || parts.every((p) => p > 24);

// ---- the check -----------------------------------------------------------------------------------------------------

const isCode = (t: Token): boolean => t.type !== 'lineComment' && t.type !== 'blockComment';
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

type ScalarLiteral = SqlScalarType & { readonly literal: NonNullable<SqlScalarType['literal']> };

/** Checks literals against the types of their targets. */
export class LiteralChecker {
  private readonly code: readonly Token[];
  private readonly typer: SqlScriptTyper;
  private readonly platforms: TargetPlatforms;
  private readonly certain: (symbol: SqlScriptSymbol) => boolean;

  constructor(
    private readonly table: SqlScriptSymbolTable,
    platforms: TargetPlatforms | undefined,
    callees: Callees,
    private readonly out: AnalyzerDiagnostic[]
  ) {
    this.code = table.tokens.filter(isCode);
    this.platforms = platformSet(platforms);
    this.typer = createSqlScriptTyper(table, this.platforms, callees);
    this.certain = symbolGuard(table);
  }

  run(): void {
    const seen = new Set<number>();
    for (const s of this.table.symbols) {
      const value = s.detail.initializer?.value;
      if (!value || seen.has(value.start) || !/^(?:parameter|variable|header-declaration|library-variable)$/.test(s.kind)) continue;
      seen.add(value.start);
      if (this.isTarget(s)) this.check(this.typeOf(s), value);
    }
    for (const a of this.table.assignments) {
      if (a.symbol && this.isTarget(a.symbol)) this.check(this.targetType(a.symbol, a), a.value);
    }
    // The values of an insert into a table variable, for their columns (§10.1).
    for (const insert of this.table.tableInserts) {
      if (!this.certain(insert.symbol)) continue;
      for (const t of insertTargets(this.table.text, this.typer, insert) ?? []) this.check(t.column.type, t.value);
    }
  }

  /** The type of a symbol; of a library variable without its length, which no guide says SAP HANA checks (§10.2). */
  private typeOf(symbol: SqlScriptSymbol): SqlType {
    const type = this.typer.typeOfSymbol(symbol);
    return symbol.kind === 'library-variable' && type.kind === 'scalar' ? { ...type, length: undefined } : type;
  }

  /** `false` for a symbol the resolver may have wrong, and for `AUTO`, whose type comes from its value (§10.1). */
  private isTarget(symbol: SqlScriptSymbol): boolean {
    const { type, transition } = symbol.detail;
    // the fields of a transition row have the types of the trigger's table
    if (transition) return this.certain(symbol);
    return this.certain(symbol) && !!type && !/^AUTO\b/i.test(this.table.text.slice(type.start, type.end));
  }

  /** The type an assignment writes: the variable, an array element, a row field or a table cell (§10.1). */
  private targetType(symbol: SqlScriptSymbol, a: SqlScriptAssignment): SqlType | undefined {
    const base = this.typeOf(symbol);
    if (a.fields.length === 0) {
      if (!a.indexed) return base;
      return base.kind === 'array' ? base.element : undefined;
    }
    if (a.fields.length !== 1 || (base.kind !== 'row' && base.kind !== 'table') || (base.kind === 'table') !== a.indexed) return undefined;
    return base.columns?.find((c) => c.name === a.fields[0])?.type;
  }

  /** Reports the value at `span` when it is a literal that does not fit `target`, or only by a conversion. */
  check(target: SqlType | undefined, span: SqlScriptSpan): void {
    if (!target || target.kind !== 'scalar' || !target.name) return;
    const value = this.typer.typeOfRange(span.start, span.end);
    if (value.kind !== 'scalar' || !value.literal) return;
    const shown = this.shown(span);
    const outcome = this.outcome(shown, value as ScalarLiteral, target);
    if (!outcome) return;
    const fixes: CodeFixSuggestion[] = [];
    const token = this.code.find((t) => t.start === span.start);
    if (outcome.replacement !== undefined && token?.type === 'string' && token.end === span.end) {
      fixes.push({
        title: `Remove the quotes: ${outcome.replacement}`,
        kind: 'quickfix',
        isPreferred: true,
        edits: [{ start: span.start, end: span.end, newText: outcome.replacement }],
      });
    }
    this.out.push({
      ruleId: outcome.ruleId,
      category: 'lint',
      severity: outcome.ruleId === RULE_FIT ? 'error' : 'hint',
      message: outcome.message,
      start: span.start,
      end: span.end,
      fixes,
    });
  }

  /** The literal as the source writes it, on one line and cut to 40 characters. */
  private shown(span: SqlScriptSpan): string {
    const text = this.table.text.slice(span.start, span.end).replace(/\s+/g, ' ');
    return text.length > 40 ? `${text.slice(0, 39)}…` : text;
  }

  private outcome(shown: string, value: ScalarLiteral, target: SqlScalarType): Outcome | undefined {
    const { form } = value.literal;
    const to = formatSqlType(target);
    // Row 1: the conversion catalog has the pair, and no target platform converts it implicitly.
    if (value.name) {
      const modes = this.platforms.map((p) => conversionMode(value, target, p));
      if (modes.every((m) => m === 'none' || m === 'explicit')) {
        const from = value.name;
        return misfit(
          modes.includes('none')
            ? `Cannot assign ${shown} to a ${target.name} target: SAP HANA does not convert ${from} to ${target.name}.`
            : `Cannot assign ${shown} to a ${target.name} target: SAP HANA converts ${from} to ${target.name} only with CAST or a conversion function.`
        );
      }
    }
    const isString = form === 'string' || form === 'unicode';
    const isTyped = form === 'date' || form === 'time' || form === 'timestamp';
    if (isTyped || (isString && target.family === 'datetime')) return this.dateTime(shown, value, target, isTyped);
    if (target.family === 'numeric') return this.numeric(shown, value, target, isString);
    if (target.family === 'character') {
      if (isString) {
        const length = [...value.literal.value].length;
        return target.length !== undefined && length > target.length
          ? misfit(`${shown} has ${plural(length, 'character')}, and ${to} holds ${target.length}.`)
          : undefined;
      }
      return /^(?:integer|decimal|float|hex)$/.test(form)
        ? { ruleId: RULE_IMPLICIT, message: `${shown} is a number: SAP HANA converts it to a string for ${to}. Write it in quotes if a string is meant.` }
        : undefined;
    }
    if (target.family === 'binary' && form === 'binary' && target.length !== undefined) {
      const bytes = Math.ceil(value.literal.value.length / 2);
      if (bytes > target.length) return misfit(`${shown} has ${plural(bytes, 'byte')}, and ${to} holds ${target.length}.`);
    }
    return undefined;
  }

  /** Rows 2 – 5 of §10.3 and case 1 of §10.4: a number, or a string, for a numeric target. */
  private numeric(shown: string, value: ScalarLiteral, target: SqlScalarType, isString: boolean): Outcome | undefined {
    const to = formatSqlType(target);
    const raw = value.literal.value;
    let n: ExactNumber | undefined;
    if (isString) {
      const text = raw.trim();
      if (!text || /^[+-]?0[xX]/.test(text)) return undefined;
      n = parseDecimal(text);
      if (!n) return misfit(`${shown} is no number and cannot become ${to}.`);
    } else if (/^(?:integer|decimal|float|hex)$/.test(value.literal.form)) {
      n = parseNumber(raw);
    }
    if (!n) return undefined;

    const limits = this.platforms.map((p) => typeLimits(target, p)).find((l) => l?.min !== undefined && l.max !== undefined);
    const min = limits?.min !== undefined ? parseDecimal(limits.min) : undefined;
    const max = limits?.max !== undefined ? parseDecimal(limits.max) : undefined;
    if (limits && min && max) {
      const whole = /^-?\d+$/.test(limits.min ?? '') && /^-?\d+$/.test(limits.max ?? '');
      if (isString && whole && n.fraction) {
        return misfit(`${shown} has decimal places and cannot become ${to}: a string converts to an integer type only as a whole number.`);
      }
      if (n.value < min.value || n.value > max.value) return misfit(`${shown} is outside the range of ${to} (${limits.min} to ${limits.max}).`);
    }
    if (target.precision !== undefined) {
      const holds = target.precision - (target.scale ?? 0);
      const magnitude = n.value < 0n ? -n.value : n.value;
      const digits = magnitude === 0n ? 0 : magnitude.toString().length;
      if (digits > holds) return misfit(`${shown} has ${plural(digits, 'digit')} before the decimal point, and ${to} holds ${holds}.`);
    }
    if (!isString || raw !== raw.trim()) return undefined;
    return {
      ruleId: RULE_IMPLICIT,
      message: `${shown} is a string: SAP HANA converts it to ${to} when the routine runs. Write the number without quotes.`,
      replacement: raw,
    };
  }

  /** Rows 8 – 10 of §10.3: a typed date, time or timestamp literal, or a string for a datetime target. */
  private dateTime(shown: string, value: ScalarLiteral, target: SqlScalarType, isTyped: boolean): Outcome | undefined {
    const { form, value: text } = value.literal;
    // A typed literal is no valid value by itself; a string only for its target.
    const tail = isTyped ? '.' : ` and cannot become ${formatSqlType(target)}.`;
    if (!text || text !== text.trim()) return undefined;
    if (!/\d/.test(text)) return misfit(`${shown} holds no date or time${tail}`);
    const parts = dateTimeParts(text);
    if (!parts) return undefined;
    const datetime = target.family === 'datetime' ? target.name : '';
    const wantsDate = form === 'date' || form === 'timestamp' || (!isTyped && datetime !== 'TIME');
    const wantsTime = form === 'time' || form === 'timestamp' || (!isTyped && datetime !== 'DATE');
    if (wantsDate && parts.date && isNoDate(parts.date)) return misfit(`${shown} is no valid date${tail}`);
    if (wantsTime && parts.time && isNoTime(parts.time)) return misfit(`${shown} is no valid time${tail}`);
    return undefined;
  }
}

/**
 * Adds the `HANA-LINT-408` and `HANA-LINT-409` findings of `text` to `out` (type-rules.md §10). `source`: the workspace
 * schema index, for the columns of table types of other files (§6.4).
 */
export function checkLiteralValues(
  text: string,
  platforms: TargetPlatforms | undefined,
  out: AnalyzerDiagnostic[],
  source?: CalleeSource
): void {
  const table = sqlScriptSymbolsOf(text);
  if (!hasSqlScriptBody(table)) return;
  new LiteralChecker(table, platforms, calleesOf(table, source), out).run();
}
