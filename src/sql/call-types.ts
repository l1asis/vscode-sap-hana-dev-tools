/**
 * The types of one function call, for the hover card of the function: `ADD_DAYS(ORDER_DATE DATE, 5) -> DATE` `[XSC]` `[XSA]`
 * `[HDI]` `[CLOUD]`. Every type comes from the typer of the type checks, so the card and the checks cannot disagree, and
 * a type that the typer does not know for certain is left out.
 *
 * Spec: `docs/specs/diagnostics/sql-intellisense.md` §6.6. Pure, no `vscode` import.
 */
import { calleesOf, type CalleeSource } from '../analyzer/sqlscript-callees';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import { symbolGuard } from '../analyzer/sqlscript-symbols';
import { createSqlScriptTyper, formatSqlType, parseSqlType, type SqlScriptTyper, type SqlType } from '../analyzer/sqlscript-types';
import type { TargetPlatforms } from '../analyzer/target-platforms';
import { isName, up } from '../analyzer/schema-tokens';
import type { Token } from '../formatter/tokenizer';
import type { SqlFunctionEntry } from './sql-catalog';

/** The longest source text of an argument. */
const MAX_ARGUMENT = 40;
/** A longer call has one argument per line. */
const MAX_LINE = 80;
const MAX_ARGUMENTS = 10;

export interface CallTypesOptions {
  /** The resolved target platforms (§11). */
  readonly platforms: TargetPlatforms;
  /** The workspace schema index, with the key of the document in it. */
  readonly source?: CalleeSource;
  /** The built-in function that is called; a user-defined one without it. */
  readonly builtIn?: SqlFunctionEntry;
}

type Tokens = readonly Token[];

const isCode = (t: Token): boolean => t.type !== 'lineComment' && t.type !== 'blockComment';

/** The source of the tokens `[a, b)` without comments, on one line, cut to `max` characters. */
function sourceOf(code: Tokens, a: number, b: number, max = Infinity): string {
  let out = '';
  for (let k = a; k < b && out.length <= max; k++) out += (k > a && code[k].start > code[k - 1].end ? ' ' : '') + code[k].text;
  out = out.replace(/\s+/g, ' ');
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

/** `type` as the card shows it; `''` for a type that is not certain, that of a literal, and a table, row or cursor. */
function shown(type: SqlType): string {
  if (type.kind === 'array') return shown(type.element) && formatSqlType(type);
  return type.kind === 'scalar' && type.name && !type.literal ? formatSqlType(type) : '';
}

/** Index of the `)` that closes the `(` at `open`; `-1` when the statement ends first. */
function closeOf(code: Tokens, open: number): number {
  let depth = 0;
  for (let k = open; k < code.length && code[k].text !== ';'; k++) {
    if (code[k].text === '(') depth++;
    else if (code[k].text === ')' && --depth === 0) return k;
  }
  return -1;
}

/** The words of the clauses between the parentheses of a function: `AS` of `CAST`, `YEAR` and `FROM` of `EXTRACT`. */
function clauseWords(fn: SqlFunctionEntry | undefined): ReadonlySet<string> {
  const text = (fn?.signatures ?? []).map((s) => s.slice(s.indexOf('(')).replace(/<[^>]*>|'[^']*'/g, ' ')).join(' ');
  return new Set(text.match(/\b[A-Z_]{2,}\b/g) ?? []);
}

/** The arguments of a call with their types. */
class CallArguments {
  /** `true` once an argument has a type. */
  typed = false;

  constructor(
    private readonly code: Tokens,
    private readonly typer: SqlScriptTyper,
    private readonly words: ReadonlySet<string>
  ) {}

  /** The arguments between the parentheses `open` and `close`. */
  read(open: number, close: number): string[] {
    const { code } = this;
    const out: string[] = [];
    let depth = 0;
    let from = open + 1;
    for (let k = from; k <= close; k++) {
      const x = code[k].text;
      if (k === close || (x === ',' && depth === 0)) {
        if (k > from || out.length > 0) out.push(this.argument(from, k));
        from = k + 1;
      } else if (x === '(' || x === '[') depth++;
      else if (x === ')' || x === ']') depth--;
    }
    return out;
  }

  /** One argument: its values, between the words of clauses and the `=>` of a named argument. */
  private argument(from: number, to: number): string {
    const { code, words } = this;
    const parts: string[] = [];
    let depth = 0;
    let start = from;
    let before = '';
    const value = (end: number, next = ''): void => {
      if (end > start) parts.push(this.value(start, end, next !== '=>' && before !== 'AS' && before !== 'RETURNING'));
    };
    for (let k = from; k < to; k++) {
      const x = code[k].text;
      const w = up(code[k]);
      if (x === '(' || x === '[' || w === 'CASE') depth++;
      else if (x === ')' || x === ']' || (w === 'END' && depth > 0)) depth--;
      else if (depth === 0 && w === 'ORDER') {
        // the order of the rows is no argument
        value(k);
        parts.push(sourceOf(code, k, to, MAX_ARGUMENT));
        return parts.join(' ');
      } else if (depth === 0 && (x === '=>' || words.has(w))) {
        value(k, x);
        parts.push(x);
        before = w;
        start = k + 1;
      }
    }
    value(to);
    return parts.join(' ');
  }

  private value(start: number, end: number, hasType: boolean): string {
    const { code } = this;
    const type = hasType ? shown(this.typer.typeOfRange(code[start].start, code[end - 1].end)) : '';
    if (type) this.typed = true;
    return `${sourceOf(code, start, end, MAX_ARGUMENT)}${type && ` ${type}`}`;
  }
}

/**
 * The call whose function name ends at `nameEnd`, with the types of its arguments and of its result; `null` when it is no
 * complete call, and when no type is known that the general signature does not say.
 */
export function callTypesAt(text: string, nameEnd: number, { platforms, source, builtIn }: CallTypesOptions): string | null {
  const table = sqlScriptSymbolsOf(text);
  const code = table.tokens.filter(isCode);
  const name = code.findIndex((t) => t.end === nameEnd);
  if (name < 0 || code[name + 1]?.text !== '(') return null;
  const close = closeOf(code, name + 1);
  if (close < 0) return null;
  // a variable that is declared twice, also in the branches of conditional compilation, has no certain type
  const read = table.occurrences.filter((o) => o.start >= nameEnd && o.end <= code[close].start);
  if (read.length > 0 && !read.map((o) => o.symbol).every(symbolGuard(table))) return null;

  let start = name;
  if (up(code[name - 1]) === 'NEW') start--;
  else if (!builtIn) while (code[start - 1]?.text === '.' && isName(code[start - 2])) start -= 2;

  const typer = createSqlScriptTyper(table, platforms, calleesOf(table, source));
  const reader = new CallArguments(code, typer, clauseWords(builtIn));
  const args = reader.read(name + 1, close);
  const result = shown(typer.typeOfRange(code[start].start, code[close].end));
  const general = builtIn ? formatSqlType(parseSqlType(builtIn.returnType)) : result;
  if (!reader.typed && (result === '' || result === general)) return null;

  const listed = args.length > MAX_ARGUMENTS ? [...args.slice(0, MAX_ARGUMENTS), '…'] : args;
  const head = sourceOf(code, start, name + 1);
  const tail = result ? ` -> ${result}` : '';
  const line = `${head}(${listed.join(', ')})${tail}`;
  return line.length <= MAX_LINE || listed.length < 2 ? line : `${head}(\n${listed.map((a) => `  ${a}`).join(',\n')}\n)${tail}`;
}
