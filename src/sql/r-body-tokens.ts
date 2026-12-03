/**
 * Semantic tokens for the part of a `LANGUAGE R | RLANG` routine body `[XSC]` `[XSA]` `[HDI]` that the TextMate
 * grammar ends early: the grammar closes its R region at the first `END` line, the formatter at the routine's real
 * `END`. From the grammar's end to the formatter's, the R code is lexed here and given R scopes.
 * Pure: no `vscode` import. Spec: docs/specs/grammars/sql-sqlscript.md §3.4.3.
 */
import { foreignBodySpans } from '../formatter/tokenizer';

/** The token types, in legend order. `package.json` declares them and maps them to R scopes. */
export const R_TOKEN_TYPES = [
  'rComment',
  'rString',
  'rNumber',
  'rConstant',
  'rKeyword',
  'rOperator',
  'rFunction',
  'rCode',
] as const;

export type RTokenType = (typeof R_TOKEN_TYPES)[number];

/** One token on one line, in the units of VS Code positions (UTF-16 code units). */
export interface RSemanticToken {
  readonly line: number;
  readonly character: number;
  readonly length: number;
  readonly type: RTokenType;
}

interface Lexeme {
  readonly start: number;
  readonly end: number;
  readonly type: RTokenType;
}

const R_CONSTANTS: ReadonlySet<string> = new Set([
  'TRUE', 'FALSE', 'NULL', 'NA', 'NA_integer_', 'NA_real_', 'NA_complex_', 'NA_character_', 'Inf', 'NaN',
]);
const R_KEYWORDS: ReadonlySet<string> = new Set([
  'if', 'else', 'for', 'while', 'repeat', 'break', 'next', 'function', 'return', 'in',
]);

const NAME_START = /[\p{L}.]/u;
const NAME_PART = /[\p{L}\p{N}._]/u;
const NUMBER = /0[xX][0-9a-fA-F]+[Li]?|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[Li]?/y;
const RAW_STRING = /[rR](["'])(-*)([([{])/y;
const RAW_CLOSERS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };
const OPERATOR = /<<-|->>|\|>|<-|->|<=|>=|==|!=|&&|\|\||:::|::|:=|%[^%\n]*%|[-+*/^<>=!&|~$@:?]/y;
const BLANK = /\s/;

/** Lexes the R code of `text` in [`from`, `to`). No lexeme runs past `to`. */
function lexR(text: string, from: number, to: number): Lexeme[] {
  const out: Lexeme[] = [];
  let i = from;
  const sticky = (re: RegExp): RegExpExecArray | null => {
    re.lastIndex = i;
    const m = re.exec(text);
    return m && m.index + m[0].length <= to ? m : null;
  };
  while (i < to) {
    const ch = text[i];
    if (BLANK.test(ch)) { i++; continue; }
    if (ch === '#') {
      let j = i;
      while (j < to && text[j] !== '\n' && text[j] !== '\r') j++;
      out.push({ start: i, end: j, type: 'rComment' });
      i = j;
      continue;
    }
    const raw = (ch === 'r' || ch === 'R') && !NAME_PART.test(text[i - 1] ?? '') ? sticky(RAW_STRING) : null;
    if (raw) {
      const close = RAW_CLOSERS[raw[3]] + raw[2] + raw[1];
      const k = text.indexOf(close, i + raw[0].length);
      const j = k === -1 || k + close.length > to ? to : k + close.length;
      out.push({ start: i, end: j, type: 'rString' });
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < to && text[j] !== ch) j += text[j] === '\\' ? 2 : 1;
      j = Math.min(to, j + 1);
      out.push({ start: i, end: j, type: ch === '`' ? (callFollows(text, j, to) ? 'rFunction' : 'rCode') : 'rString' });
      i = j;
      continue;
    }
    const number = /[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] ?? '')) ? sticky(NUMBER) : null;
    if (number) {
      out.push({ start: i, end: i + number[0].length, type: 'rNumber' });
      i += number[0].length;
      continue;
    }
    if (NAME_START.test(ch)) {
      let j = i + 1;
      while (j < to && NAME_PART.test(text[j])) j++;
      const name = text.slice(i, j);
      const type: RTokenType = R_CONSTANTS.has(name)
        ? 'rConstant'
        : R_KEYWORDS.has(name)
          ? 'rKeyword'
          : callFollows(text, j, to)
            ? 'rFunction'
            : 'rCode';
      out.push({ start: i, end: j, type });
      i = j;
      continue;
    }
    const operator = sticky(OPERATOR);
    if (operator) {
      out.push({ start: i, end: i + operator[0].length, type: 'rOperator' });
      i += operator[0].length;
      continue;
    }
    out.push({ start: i, end: i + 1, type: 'rCode' });
    i++;
  }
  return out;
}

/** `(` follows after blanks on the same line. */
function callFollows(text: string, i: number, to: number): boolean {
  while (i < to && (text[i] === ' ' || text[i] === '\t')) i++;
  return i < to && text[i] === '(';
}

/** The text of the line from `i` to its end, without the line break. */
function restOfLine(text: string, i: number): string {
  const nl = text.indexOf('\n', i);
  return text.slice(i, nl === -1 ? text.length : nl).replace(/\r$/, '');
}

/** The grammar's line-start end of the R region (sql-sqlscript.md §3.4.2). */
const LINE_END_RE = /^[ \t]*END\b[ \t]*(?:;|--|\/\*|$)/i;
/** The grammar's end before the `;` of `; END;` that ends a line. Group 1: the blanks before `END`. */
const INLINE_END_RE = /^;([ \t]*)END[ \t]*;[ \t]*(?:--|\/\*|$)/i;

/**
 * Where `source.hanasql` ends the R region inside the body span [`start`, `end`), or -1 when it does not end it there
 * (sql-sqlscript.md §3.4.3). VS Code's R grammar nests brackets and calls, and TextMate tries the region's end only
 * outside them, so the end is tried only at bracket depth 0 and outside strings.
 */
function grammarEnd(text: string, start: number, end: number, lexemes: readonly Lexeme[]): number {
  const stack: string[] = []; // the closers of the open brackets
  let k = 0; // the next lexeme
  /** Applies the lexemes that start before `limit`; returns the start of a `; END;` end, or -1. */
  const advance = (limit: number): number => {
    while (k < lexemes.length && lexemes[k].start < limit) {
      const lexeme = lexemes[k++];
      if (lexeme.type !== 'rCode') continue;
      const at = lexeme.start;
      const ch = text[at];
      const top = stack[stack.length - 1];
      const nextIs = (c: string): boolean => lexemes[k]?.start === at + 1 && text[at + 1] === c;
      if (ch === '(') stack.push(')');
      else if (ch === '{') stack.push('}');
      else if (ch === '[') {
        if (nextIs('[')) { stack.push(']]'); k++; } else stack.push(']');
      } else if (ch === ']') {
        if (top === ']]') { if (nextIs(']')) { stack.pop(); k++; } } else if (top === ']') stack.pop();
      } else if ((ch === ')' || ch === '}') && top === ch) stack.pop();
      else if (ch === ';' && stack.length === 0) {
        const inline = INLINE_END_RE.exec(restOfLine(text, at));
        // the formatter's own inline `END` is the documented tie (§3.4.2), not a disagreement
        if (inline && at + 1 + inline[1].length < end) return at;
      }
    }
    return -1;
  };
  const lineStarts: number[] = [];
  if (start === 0 || text[start - 1] === '\n') lineStarts.push(start);
  for (let i = text.indexOf('\n', start); i !== -1 && i + 1 < end; i = text.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  for (const lineStart of lineStarts) {
    const inline = advance(lineStart);
    if (inline >= 0) return inline;
    const inLexeme = k > 0 && lexemes[k - 1].end > lineStart; // a string that spans lines
    if (!inLexeme && stack.length === 0 && LINE_END_RE.test(restOfLine(text, lineStart))) return lineStart;
  }
  return advance(end);
}

/**
 * The semantic tokens of `text`: for each R body span whose R region the grammar ends early, the R lexemes from that
 * point to the end of the span, one token per line. Sorted by position. Empty when the grammar and the formatter agree.
 */
export function rBodySemanticTokens(text: string): RSemanticToken[] {
  if (!/\bLANGUAGE\b/i.test(text) || !/\bR(?:LANG)?\b/i.test(text)) return [];
  const spans = foreignBodySpans(text).filter((s) => s.language === 'r');
  if (spans.length === 0) return [];
  const lineStarts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  const lineOf = (offset: number): number => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const tokens: RSemanticToken[] = [];
  for (const span of spans) {
    const lexemes = lexR(text, span.start, span.end);
    const from = grammarEnd(text, span.start, span.end, lexemes);
    if (from < 0) continue;
    for (const lexeme of lexemes) {
      if (lexeme.start < from) continue;
      // one token per line: VS Code semantic tokens cannot span lines
      let line = lineOf(lexeme.start);
      let s = lexeme.start;
      while (s < lexeme.end) {
        const lineEnd = line + 1 < lineStarts.length ? lineStarts[line + 1] - 1 : text.length;
        let e = Math.min(lexeme.end, lineEnd);
        while (e > s && (text[e - 1] === '\r' || text[e - 1] === '\n')) e--;
        if (e > s) tokens.push({ line, character: s - lineStarts[line], length: e - s, type: lexeme.type });
        line++;
        s = line < lineStarts.length ? lineStarts[line] : lexeme.end;
      }
    }
  }
  return tokens;
}
