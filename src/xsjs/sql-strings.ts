/**
 * The strings of XSJS code that may hold SQL `[XSC]` `[XSA]`: string and template literals with the operands that `+`
 * joins to them, decoded, with the place of each character in the file. Pure: no `vscode` import, and no index.
 * Spec: docs/specs/diagnostics/xsjs-language-service.md §9.5.
 */
import { findEntityCalls, findEntityNames, type EntityCall } from './entities';
import { scanJsTokens, type JsToken } from './js-view';

/** Decoded JavaScript text, with the place of each of its characters in the file. */
export interface JsText {
  readonly value: string;
  /** The file offset of each character; one more entry: the end quote of the last literal, or the end of the last operand. */
  readonly starts: readonly number[];
  /** The file offset after each character. */
  readonly ends: readonly number[];
  /** The quote character of the literal of each character: `'`, `"` or `` ` ``; `''` for an operand. */
  readonly quotes: readonly string[];
}

/** A string of §9.5 rule 1. */
export interface JsSqlString extends JsText {
  /** It is SQL in any case: the first argument of a method that runs SQL (§9.1), or part of a concatenation (§9.5 rule 2). */
  readonly runs: boolean;
  /** The file range of the string, from its first quote to its last one. */
  readonly start: number;
  readonly end: number;
}

/** The methods whose first argument is a SQL statement (§9.1). */
const RUNS_SQL: ReadonlySet<string> = new Set([
  'prepareStatement',
  'prepareCall',
  'executeQuery',
  'executeUpdate',
  'callProcedure',
  'execQuery',
  'execSingle',
  'execSingleIgnoreFailing',
]);

/** What an operand that is no literal reads as: a value, which names no object. */
const OPERAND = '?';

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0' };

class Builder {
  value = '';
  readonly starts: number[] = [];
  readonly ends: number[] = [];
  readonly quotes: string[] = [];

  push(chars: string, start: number, end: number, quote: string): void {
    for (const ch of chars) {
      for (let k = 0; k < ch.length; k++) {
        this.value += ch[k];
        this.starts.push(start);
        this.ends.push(end);
        this.quotes.push(quote);
      }
    }
  }

  /** The text, closed at the file offset `end`. */
  close(end: number): JsText {
    return { value: this.value, starts: [...this.starts, end], ends: this.ends, quotes: this.quotes };
  }
}

/**
 * Decodes the characters of `text` from `from` up to `to` (both file offsets) inside a literal with the quote `quote`.
 * Returns the offset where it stopped: at `to`, or at an unescaped `quote` before it.
 */
function decodeInto(text: string, from: number, to: number, quote: string, out: Builder): number {
  let i = from;
  while (i < to) {
    const ch = text[i];
    if (ch === quote) return i;
    if (ch !== '\\') {
      out.push(ch, i, i + 1, quote);
      i++;
      continue;
    }
    const next = text[i + 1] ?? '';
    const hex = /^\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|u\{([0-9a-fA-F]{1,6})\})/.exec(text.slice(i, i + 10));
    if (hex) {
      const code = parseInt(hex[1] ?? hex[2] ?? hex[3], 16);
      out.push(code <= 0x10ffff ? String.fromCodePoint(code) : '', i, i + hex[0].length, quote);
      i += hex[0].length;
    } else if (/[\r\n\u2028\u2029]/.test(next)) {
      // a line continuation adds nothing
      i += next === '\r' && text[i + 2] === '\n' ? 3 : 2;
    } else {
      out.push(ESCAPES[next] ?? next, i, i + 2, quote);
      i += 2;
    }
  }
  return i;
}

const isQuoted = (t: JsToken | undefined): boolean => t?.kind === 'literal' && (t.text[0] === '"' || t.text[0] === "'");
const isTemplate = (t: JsToken | undefined): boolean => t?.kind === 'literal' && t.text[0] === '`';
/** A chunk of a template literal after a `${…}`: it starts with the `}`. */
const isResumed = (t: JsToken | undefined): boolean => t?.kind === 'literal' && t.text[0] === '}';

const OPENERS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };

/** The index after the bracket that closes the one at `k`, or -1. */
function afterCloser(tokens: readonly JsToken[], k: number): number {
  let depth = 0;
  for (let i = k; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== 'punct') continue;
    if (t.text in OPENERS) depth++;
    else if ((t.text === ')' || t.text === ']' || t.text === '}') && --depth === 0) return i + 1;
  }
  return -1;
}

/** Decodes the literal at `k` into `out`, and adds its tokens to `used`; the index after it, or -1 when it has no end quote. */
function literalInto(text: string, tokens: readonly JsToken[], k: number, out: Builder, used: Set<number>): number {
  const t = tokens[k];
  used.add(k);
  if (isQuoted(t)) {
    const quote = t.text[0];
    const stop = decodeInto(text, t.start + 1, t.end, quote, out);
    return stop === t.end - 1 && t.end - t.start > 1 ? k + 1 : -1;
  }
  // a template literal: its chunks, and the expressions between them
  let i = k;
  for (;;) {
    const chunk = tokens[i];
    const resumes = chunk.text.endsWith('${');
    const contentEnd = resumes ? chunk.end - 2 : chunk.end - 1;
    if (!resumes && (chunk.text.length < 2 || !chunk.text.endsWith('`'))) return -1;
    const stop = decodeInto(text, chunk.start + 1, contentEnd, '`', out);
    if (stop !== contentEnd) return -1;
    if (!resumes) return i + 1;
    // the chunk that resumes this template, past the templates of the expression
    let depth = 0;
    let j = i + 1;
    for (; j < tokens.length; j++) {
      const u = tokens[j];
      if (isTemplate(u) && u.text.endsWith('${')) depth++;
      else if (isResumed(u)) {
        if (depth === 0) break;
        if (!u.text.endsWith('${')) depth--;
      }
    }
    if (j >= tokens.length) return -1;
    used.add(j);
    out.push(OPERAND, tokens[i + 1]?.start ?? chunk.end, tokens[j - 1]?.end ?? chunk.end, '');
    i = j;
  }
}

/** The index after the operand at `k` that is no literal: a name, a number, a member chain, a call, `( … )`; or -1. */
function operandEnd(tokens: readonly JsToken[], k: number): number {
  const t = tokens[k];
  let i: number;
  if (t?.text === '(') i = afterCloser(tokens, k);
  else if (t?.kind === 'word' || (t?.kind === 'literal' && /^[0-9.]/.test(t.text))) i = k + 1;
  else return -1;
  while (i > 0) {
    const u = tokens[i];
    if (u?.text === '.' && tokens[i + 1]?.kind === 'word') i += 2;
    else if (u?.text === '(' || u?.text === '[') i = afterCloser(tokens, i);
    else return i;
  }
  return -1;
}

/** The token starts of the string arguments of the entity calls and of the entity names, which §9.2 reads. */
function entityLiterals(tokens: readonly JsToken[], calls: readonly EntityCall[]): Set<number> {
  const ranges = [...calls.flatMap((c) => [...c.first.ranges, ...(c.second?.ranges ?? [])]), ...findEntityNames(tokens).flatMap((n) => n.argument.ranges)];
  return new Set(ranges.map(([start]) => start - 1));
}

/** The strings of §9.5 rule 1, in text order. Whether each one reads as SQL (rule 2) is decided by its reader. */
export function findSqlStrings(text: string, tokens: readonly JsToken[] = scanJsTokens(text), calls: readonly EntityCall[] = findEntityCalls(tokens)): JsSqlString[] {
  const skip = entityLiterals(tokens, calls);
  const out: JsSqlString[] = [];
  /** The literals of the strings so far; those inside their operands and substitutions are read on their own. */
  const used = new Set<number>();
  for (let k = 0; k < tokens.length; k++) {
    if (!(isQuoted(tokens[k]) || isTemplate(tokens[k])) || skip.has(tokens[k].start) || used.has(k)) continue;
    const built = new Builder();
    let i = literalInto(text, tokens, k, built, used);
    if (i < 0) continue;
    let last = tokens[i - 1].end;
    let close = last - 1;
    let parts = 1;
    while (tokens[i]?.text === '+' && tokens[i + 1] && tokens[i + 1].text !== '+' && tokens[i + 1].text !== '=') {
      const j = i + 1;
      parts++;
      if (isQuoted(tokens[j]) || isTemplate(tokens[j])) {
        const next = literalInto(text, tokens, j, built, used);
        if (next < 0) break;
        i = next;
        close = tokens[i - 1].end - 1;
      } else {
        const end = operandEnd(tokens, j);
        if (end < 0) break;
        built.push(OPERAND, tokens[j].start, tokens[end - 1].end, '');
        i = end;
        close = tokens[end - 1].end;
      }
      last = tokens[i - 1].end;
    }
    const callee = tokens[k - 2];
    const argument = tokens[k - 1]?.text === '(' && callee?.kind === 'word' && RUNS_SQL.has(callee.text) && /^[,)]$/.test(tokens[i]?.text ?? '');
    // `x + '…'`, `'…' + x`, `sql += '…'`
    const joined = parts > 1 || tokens[k - 1]?.text === '+' || (tokens[k - 1]?.text === '=' && tokens[k - 2]?.text === '+' && tokens[k - 2].end === tokens[k - 1].start);
    const runs = argument || joined;
    out.push({ ...built.close(close), runs, start: tokens[k].start, end: last });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** The text of the string arguments `ranges` (the contents of closed literals, §9.2 rule 2), decoded. */
export function decodeStringArgument(text: string, ranges: readonly (readonly [number, number])[]): JsText {
  const built = new Builder();
  for (const [start, end] of ranges) decodeInto(text, start, end, text[start - 1], built);
  return built.close(ranges.length > 0 ? ranges[ranges.length - 1][1] : 0);
}

/** The offset in `s.value` of the file offset `offset`: of the character that it is in, or that it ends; `undefined` between two literals. */
export function valueOffsetOf(s: JsText, offset: number): number | undefined {
  for (let i = 0; i < s.value.length; i++) {
    if (s.starts[i] <= offset && offset < s.ends[i]) return i;
    if (offset === s.ends[i] && (i + 1 === s.value.length || s.starts[i + 1] > offset)) return i + 1;
  }
  return s.value.length === 0 && offset === s.starts[0] ? 0 : undefined;
}

/** `text` inside a JavaScript literal with the quote `quote`, escaped. */
export function encodeJsString(text: string, quote: string): string {
  return text.replace(/[\\"'`\n\r\u2028\u2029]|\$\{/g, (s) => {
    if (s === '\\') return '\\\\';
    if (s === '${') return quote === '`' ? '\\${' : s;
    if (s === quote) return `\\${s}`;
    if (quote === '`' || /["'`]/.test(s)) return s;
    return { '\n': '\\n', '\r': '\\r', '\u2028': '\\u2028', '\u2029': '\\u2029' }[s] ?? s;
  });
}
