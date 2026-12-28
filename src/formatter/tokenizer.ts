/**
 * Lossless-enough tokenizer for SAP HANA SQL / SQLScript.
 *
 * Token types:
 *   word, number, string, qident, var (:name), sysvar (::NAME), param (?),
 *   op, punct, lineComment, blockComment, other, raw (format-off region),
 *   foreignBody (R or GraphScript routine body)
 *
 * Every token carries:
 *   nlBefore  number of line breaks in the whitespace in front of it
 *   wsBefore  whether there was any whitespace in front of it
 *   start/end offsets into the source text
 */

import { KEYWORDS, RESERVED, SQL_STATEMENT_STARTERS, SQLSCRIPT_STATEMENT_STARTERS } from './keywords';

export type TokenType =
  | 'word'
  | 'number'
  | 'string'
  | 'qident'
  | 'var'
  | 'sysvar'
  | 'param'
  | 'op'
  | 'punct'
  | 'lineComment'
  | 'blockComment'
  | 'other'
  | 'raw'
  | 'foreignBody';

export interface BaseToken<T extends TokenType = TokenType> {
  readonly type: T;
  readonly text: string;
  readonly nlBefore: number;
  readonly wsBefore: boolean;
  readonly start: number;
  readonly end: number;
}

export type WordToken = BaseToken<'word'>;
export type NumberToken = BaseToken<'number'>;
export type StringToken = BaseToken<'string'>;
export type QuotedIdentToken = BaseToken<'qident'>;
export type VariableToken = BaseToken<'var'>;
export type SystemVariableToken = BaseToken<'sysvar'>;
export type ParameterToken = BaseToken<'param'>;
export type OperatorToken = BaseToken<'op'>;
export type PunctuationToken = BaseToken<'punct'>;
export type LineCommentToken = BaseToken<'lineComment'>;
export type BlockCommentToken = BaseToken<'blockComment'>;
export type OtherToken = BaseToken<'other'>;
export type RawToken = BaseToken<'raw'>;
export type ForeignBodyToken = BaseToken<'foreignBody'> & { readonly language: ForeignLanguage };

export type CommentToken = LineCommentToken | BlockCommentToken;

export type Token =
  | WordToken
  | NumberToken
  | StringToken
  | QuotedIdentToken
  | VariableToken
  | SystemVariableToken
  | ParameterToken
  | OperatorToken
  | PunctuationToken
  | LineCommentToken
  | BlockCommentToken
  | OtherToken
  | RawToken
  | ForeignBodyToken;

export type PragmaMode = 'on' | 'off';

export interface PragmaState {
  mode: PragmaMode;
  offToken: CommentToken | null;
}

const WORD_START = /[\p{L}_#$]/u;
const WORD_PART = /[\p{L}\p{N}_#$]/u;
const DIGIT = /[0-9]/;
/** After the digits of a number: a `.` that ends it (`1.`) or stands before its exponent (`1.E3`, sql-sqlscript.md §2). */
const POINT_ENDS_NUMBER = /^\.(?:[eE][+-]?[0-9]|(?![\p{L}\p{N}_#$."]))/u;
/** The line break (also `\r\r\n`) of a quoted name before its closing `"` on the next line. */
const CLOSING_QUOTE_LINE = /\r?\n(?:\r?\n)?[ \t]*"(?![\p{L}\p{N}_#$"])/uy;

/** `word` (in upper case) starts a statement. */
const isVerb = (word: string): boolean => SQL_STATEMENT_STARTERS.has(word) || SQLSCRIPT_STATEMENT_STARTERS.has(word);
/** A verb that names no variable and no library member without double quotes. */
const isReservedVerb = (word: string): boolean => isVerb(word) && RESERVED.has(word);
/** The words that end the value before them in a `CASE` expression: `THEN lib:load ELSE`. */
const AFTER_CASE_VALUE = /^(?:ELSE|END|WHEN)$/i;
/** The words after which a statement starts without a `;`. */
const BEFORE_STATEMENT = /^(?:AS|BEGIN|DO|ELSE|EXECUTION|LOOP|THEN|TRANSACTION)$/i;

const OFF_RE = /^(?:--|\/\*)\s*hanasql-format\s*:?\s*off\b/i;
const ON_RE = /^(?:--|\/\*)\s*hanasql-format\s*:?\s*on\b/i;

/** The first word of a macro line. */
const MACRO_LINE = /^##(?:IF(?:DEF)?|ELSE|END(?:IF)?)(?![\p{L}\p{N}_#$])/iu;

export interface TokenizeOptions {
  readonly collapseFormatOff?: boolean;
  readonly slashComments?: boolean;
  readonly singleLineQident?: boolean;
  /**
   * The lines between the `BEGIN` and the closing `END` of a `LANGUAGE R | RLANG` routine `[XSC]` `[XSA]` `[HDI]`
   * or a `LANGUAGE GRAPH` routine `[XSA]` `[HDI]` `[CLOUD]` become one `foreignBody` token: they are R or GraphScript code,
   * which the SQL layout would break (sql-formatting.md §9.1).
   */
  readonly rawForeignBodies?: boolean;
  /**
   * A line of the macro `##ifdef HANA_CLOUD ... ##else ... ##endif` becomes one `lineComment` token: it keeps its own
   * line, and the code on both sides of it stays there (sql-formatting.md §9.2).
   */
  readonly macroLines?: boolean;
}

/** Language of a routine body that is not SQLScript (sql-formatting.md §9.1). */
export type ForeignLanguage = 'r' | 'graph';

export function tokenize(text: string, options: TokenizeOptions = {}): Token[] {
  const tokens: Token[] = [];
  const n = text.length;
  let i = 0;
  let nl = 0;
  let ws = false;
  // rawForeignBodies: the previous code token is `LANGUAGE` / the language of the routine being read
  let afterLanguage = false;
  let foreignLanguage: ForeignLanguage | null = null;

  const push = <T extends TokenType>(type: T, start: number, end: number, language?: ForeignLanguage): void => {
    if (type !== 'word' && type !== 'lineComment' && type !== 'blockComment') {
      afterLanguage = false;
      if (type === 'punct' && text[start] === ';') foreignLanguage = null;
    }
    const token = { type, text: text.slice(start, end), nlBefore: nl, wsBefore: ws, start, end };
    tokens.push((language ? { ...token, language } : token) as Token);
    nl = 0;
    ws = false;
  };

  /** Pushes the body after a `BEGIN` that ends at `from` as one `foreignBody` token; returns where lexing resumes. */
  const foreignBody = (from: number, language: ForeignLanguage): number => {
    // Code on the line of `BEGIN`: the body starts right after `BEGIN` (`nlBefore` 0), blanks included, and is
    // rendered on that line. Otherwise it starts on the next line.
    let start = from;
    while (start < n && (text[start] === ' ' || text[start] === '\t' || text[start] === '\r')) start++;
    if (text[start] === '\n') start++;
    else start = from;
    const close = language === 'r' ? rBodyClose(text, from) : graphBodyClose(text, from);
    let end: number;
    if (close < 0) {
      end = trimTrailingWhitespace(text, start, n);
    } else {
      // An `END` that starts its line: the body ends before that line break. Otherwise the body runs up to the
      // `END`, blanks included, and the `END` is rendered on its last line.
      const lineBreak = text.lastIndexOf('\n', close - 1);
      if (lineBreak >= from && /^[ \t\r]*$/.test(text.slice(lineBreak + 1, close))) {
        end = text[lineBreak - 1] === '\r' ? lineBreak - 1 : lineBreak;
      } else {
        end = close;
      }
    }
    if (end <= start || text.slice(start, end).trim() === '') return from;
    nl = start === from ? 0 : 1;
    ws = start !== from;
    push('foreignBody', start, end, language);
    return end;
  };

  while (i < n) {
    const ch = text[i];

    // whitespace
    if (isWhitespace(ch)) {
      ws = true;
      if (ch === '\n') nl++;
      i++;
      continue;
    }

    // line comment
    if ((ch === '-' && text[i + 1] === '-') || (options.slashComments && ch === '/' && text[i + 1] === '/')) {
      let j = i + 2;
      while (j < n && text[j] !== '\n' && text[j] !== '\r') j++;
      push('lineComment', i, j);
      i = j;
      continue;
    }

    // block comment
    if (ch === '/' && text[i + 1] === '*') {
      let j = text.indexOf('*/', i + 2);
      j = j === -1 ? n : j + 2;
      push('blockComment', i, j);
      i = j;
      continue;
    }

    // string literal
    if (ch === "'") {
      const j = scanString(text, i);
      push('string', i, j);
      i = j;
      continue;
    }

    // quoted identifier
    if (ch === '"') {
      let j = i + 1;
      let closed = false;
      while (j < n) {
        if (options.singleLineQident && (text[j] === '\n' || text[j] === '\r')) {
          // A name that ends with a line break: its closing `"` stands alone at the start of the next line
          CLOSING_QUOTE_LINE.lastIndex = j;
          if (!CLOSING_QUOTE_LINE.test(text)) break;
          j = CLOSING_QUOTE_LINE.lastIndex;
          closed = true;
          break;
        }
        if (text[j] === '"') {
          if (text[j + 1] === '"') { j += 2; continue; }
          j++;
          closed = true;
          break;
        }
        j++;
      }
      // Unterminated to the end of the text: trailing whitespace is layout, as for strings.
      if (!closed && j === n) j = trimTrailingWhitespace(text, i + 1, j);
      push('qident', i, j);
      i = j;
      continue;
    }

    // numbers; the point of `x.5` separates names, that of `THEN .5` starts a number
    if (DIGIT.test(ch) || (ch === '.' && DIGIT.test(text[i + 1] || '') && (ws || nl > 0 || !isValueEnd(tokens)))) {
      // [XSC] [XSA] [HDI] [CLOUD] hexadecimal numeric literal: 0x1F / 0X1f
      if (ch === '0' && (text[i + 1] === 'x' || text[i + 1] === 'X') && /[0-9A-Fa-f]/.test(text[i + 2] || '')) {
        let j = i + 2;
        while (j < n && /[0-9A-Fa-f]/.test(text[j])) j++;
        push('number', i, j);
        i = j;
        continue;
      }
      let j = i;
      while (j < n && DIGIT.test(text[j])) j++;
      if (text[j] === '.' && DIGIT.test(text[j + 1] || '')) {
        j++;
        while (j < n && DIGIT.test(text[j])) j++;
      } else if (j > i && POINT_ENDS_NUMBER.test(text.slice(j, j + 4))) {
        j++; // `1.`, `1.E3`; not `1..3` and not `1.a`
      }
      if ((text[j] === 'e' || text[j] === 'E') && (DIGIT.test(text[j + 1] || '') || ((text[j + 1] === '+' || text[j + 1] === '-') && DIGIT.test(text[j + 2] || '')))) {
        j += 2;
        while (j < n && DIGIT.test(text[j])) j++;
      }
      push('number', i, j);
      i = j;
      continue;
    }

    if (ch === '#' && options.macroLines && (nl > 0 || tokens.length === 0) && MACRO_LINE.test(text.slice(i, i + 12))) {
      let j = i;
      while (j < n && text[j] !== '\n') j++;
      push('lineComment', i, trimTrailingWhitespace(text, i, j));
      i = j;
      continue;
    }

    // `$$?$$`, any literal in the query of a statement hint (sql-sqlscript.md §4.17)
    if (ch === '$' && text.startsWith('$$?$$', i)) {
      push('word', i, i + 5);
      i += 5;
      continue;
    }

    // words (and N'..' / X'..' literals)
    if (WORD_START.test(ch)) {
      let j = i + 1;
      while (j < n && WORD_PART.test(text[j])) j++;
      // SQLScript library call: lib:member( ... )
      if (text[j] === ':' && WORD_START.test(text[j + 1] || '') && text[j + 1] !== ':') {
        let k = j + 2;
        while (k < n && WORD_PART.test(text[k])) k++;
        // not `l:WHILE(:i < 3) DO`, a labeled statement
        if (text[k] === '(' && !isReservedVerb(text.slice(j + 1, k).toUpperCase())) {
          afterLanguage = false;
          push('word', i, k);
          i = k;
          continue;
        }
      }
      if (j - i === 1 && /[NXnx]/.test(ch) && text[j] === "'") {
        const k = scanString(text, j);
        push('string', i, k);
        i = k;
        continue;
      }
      if (options.rawForeignBodies) {
        const upper = text.slice(i, j).toUpperCase();
        if (foreignLanguage && upper === 'BEGIN') {
          const language = foreignLanguage;
          afterLanguage = false;
          foreignLanguage = null;
          push('word', i, j);
          i = foreignBody(j, language);
          continue;
        }
        if (afterLanguage) {
          if (upper === 'R' || upper === 'RLANG') foreignLanguage = 'r';
          else if (upper === 'GRAPH') foreignLanguage = 'graph';
        }
        afterLanguage = upper === 'LANGUAGE';
      }
      push('word', i, j);
      i = j;
      continue;
    }

    // SQLScript variables
    if (ch === ':') {
      if (text[i + 1] === '=') { push('op', i, i + 2); i += 2; continue; }
      if (text[i + 1] === ':' && WORD_START.test(text[i + 2] || '')) {
        let j = i + 3;
        while (j < n && WORD_PART.test(text[j])) j++;
        push('sysvar', i, j);
        i = j;
        continue;
      }
      if (WORD_START.test(text[i + 1] || '')) {
        let j = i + 2;
        while (j < n && WORD_PART.test(text[j])) j++;
        // `l:BEGIN`: the `:` of a label, then the word
        if (isLabelColon(tokens, i, text, j)) j = i + 1;
        push(j === i + 1 ? 'punct' : 'var', i, j);
        i = j;
        continue;
      }
      push('punct', i, i + 1);
      i++;
      continue;
    }

    if (ch === '?') { push('param', i, i + 1); i++; continue; }

    // operators
    const two = text.slice(i, i + 2);
    if (two === '||' || two === '<>' || two === '!=' || two === '<=' || two === '>=' || two === '=>') {
      push('op', i, i + 2);
      i += 2;
      continue;
    }
    if (two === '..') { push('punct', i, i + 2); i += 2; continue; }
    if ('+-*/%=<>'.includes(ch)) { push('op', i, i + 1); i++; continue; }

    if ('(),;.[]{}'.includes(ch)) { push('punct', i, i + 1); i++; continue; }

    push('other', i, i + 1);
    i++;
  }

  return options.collapseFormatOff === false ? tokens : collapseFormatOff(tokens, text);
}

/**
 * `word` with the token `next` after it starts a statement, so a name and a `:` before it are a label
 * (sql-sqlscript.md §4.1). A reserved verb (`IF`, `SELECT`) always does. Any other verb can also name the member of a
 * library (`lib:load = 1`, `lib:commit()`), so the token after it decides.
 */
export function startsLabeledStatement(word: string, next: Pick<Token, 'type' | 'text'> | undefined): boolean {
  const up = word.toUpperCase();
  if (!isVerb(up)) return false;
  if (RESERVED.has(up)) return true;
  if (!next) return false;
  if (next.type === 'word') return !AFTER_CASE_VALUE.test(next.text);
  return next.text === ';' || next.text === ':' || /^(?:param|qident|string|var)$/.test(next.type);
}

/** The code token at or after `from`, as far as {@link startsLabeledStatement} needs it. */
function tokenAfter(text: string, from: number): Pick<Token, 'type' | 'text'> | undefined {
  const rest = /(?:\s|--[^\n]*(?:\n|$)|\/\*[^]*?\*\/)*/y;
  rest.lastIndex = from;
  const at = from + (rest.exec(text)?.[0].length ?? 0);
  const ch = text[at];
  if (ch === undefined) return undefined;
  if (WORD_START.test(ch)) return { type: 'word', text: /^[\p{L}\p{N}_#$]+/u.exec(text.slice(at, at + 128))![0] };
  if (ch === '"') return { type: 'qident', text: ch };
  if (ch === "'") return { type: 'string', text: ch };
  if (ch === '?') return { type: 'param', text: ch };
  return { type: 'punct', text: ch === ':' && text[at + 1] === '=' ? ':=' : ch };
}

/**
 * The `:` at `colon`, right before the word that ends at `end`, ends the label that `tokens` end with
 * (sql-sqlscript.md §4.1). A label is a name that starts a statement, before a reserved verb also after a statement that
 * lost its `;`. After a keyword and a blank (`LIKE :begin`), the `:` is that of a variable unless the keyword starts the
 * statement.
 */
function isLabelColon(tokens: readonly Token[], colon: number, text: string, end: number): boolean {
  const word = text.slice(colon + 1, end);
  if (!isVerb(word.toUpperCase())) return false;
  const reserved = RESERVED.has(word.toUpperCase());
  const isName = (t: Token): boolean => t.type === 'qident' || t.type === 'word';
  const before = (k: number): number => {
    while (k >= 0 && (tokens[k].type === 'lineComment' || tokens[k].type === 'blockComment')) k--;
    return k;
  };
  const at = before(tokens.length - 1);
  const label = tokens[at];
  if (label?.type !== 'qident' && (label?.type !== 'word' || RESERVED.has(label.text.toUpperCase()))) return false;
  if (!reserved && !startsLabeledStatement(word, tokenAfter(text, end))) return false;
  let k = before(at - 1);
  const prev = tokens[k];
  if (!prev || prev.text === ';' || (prev.type === 'word' && BEFORE_STATEMENT.test(prev.text))) return true;
  if (prev.type === 'op' || (prev.type === 'punct' && prev.text !== ')' && prev.text !== ']')) return false;
  if (reserved && (label.end === colon || !KEYWORDS.has(label.text.toUpperCase()))) return true;
  if (prev.text === ')') {
    // a pragma: `@pushscope('a', 'b')`
    while (k > 0 && tokens[k].text !== '(') k--;
    return tokens[k - 2]?.text === '@';
  }
  // the header of a handler: `HANDLER FOR SQL_ERROR_CODE 301, c`
  const isFor = (t: Token): boolean => t.type === 'word' && t.text.toUpperCase() === 'FOR';
  while (k > 0 && (tokens[k].type === 'number' || tokens[k].text === ',' || (isName(tokens[k]) && !isFor(tokens[k])))) k = before(k - 1);
  return k > 0 && isFor(tokens[k]) && tokens[before(k - 1)]?.text.toUpperCase() === 'HANDLER';
}

/** The length of the longest statement verb. */
const MAX_VERB = Math.max(...[...SQL_STATEMENT_STARTERS, ...SQLSCRIPT_STATEMENT_STARTERS].map((w) => w.length));

/** The word at `start` stands right after the `:` of a label (`l:BEGIN`), so it is a keyword and no variable. */
export function isLabeledWord(text: string, start: number): boolean {
  const word = /^[A-Za-z]+(?![\p{L}\p{N}_#$])/u.exec(text.slice(start, start + MAX_VERB + 1))?.[0].toUpperCase() ?? '';
  if (text[start - 1] !== ':' || !isVerb(word)) return false;
  // with the text after the word, which decides about a verb that is not reserved
  const tokens = tokenize(text.slice(0, start + word.length + 200), { collapseFormatOff: false });
  return tokens.some((t) => t.type === 'word' && t.start === start);
}

/**
 * Start of the `END` that closes a `LANGUAGE R | RLANG` routine body whose `BEGIN` ends at `from`, or -1
 * (sql-formatting.md §9.1). A candidate is an `END` (any case) outside R comments, strings and backquoted names
 * that starts its line, is followed on that line by nothing but blanks, `;` or a SQL comment, and does not continue
 * an R expression. The first candidate followed by `;` closes the body, else the last one: an R line `end` (no `;`)
 * inside the body is never taken for the routine's `END;`, nor for the `END` that ends an HDI artifact.
 * An inline `END` closes the body too, when it comes first: after R code that ends with `;` on its line (or right
 * after `BEGIN`), followed by `;` and nothing but blanks or a SQL comment (`BEGIN result <- input1; END;`), or by
 * nothing but blanks and comments up to the end of the text (a headerless HDI root).
 */
function rBodyClose(text: string, from: number): number {
  const n = text.length;
  let i = from;
  let lineHasCode = true; // `BEGIN` itself is on the first line
  let last = ''; // last significant R character
  let candidate = -1; // the last closing candidate without `;`
  while (i < n) {
    const ch = text[i];
    if (ch === '\n') { lineHasCode = false; i++; continue; }
    if (isWhitespace(ch)) { i++; continue; }
    if (ch === '#') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    const rawString = ch === 'r' || ch === 'R' ? R_RAW_STRING.exec(text.slice(i, i + 64)) : null;
    if (rawString && !R_NAME_PART.test(text[i - 1] ?? '')) {
      const close = R_CLOSERS[rawString[3]] + rawString[2] + rawString[1];
      const k = text.indexOf(close, i + rawString[0].length);
      i = k === -1 ? n : k + close.length;
      last = rawString[1];
      lineHasCode = true;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < n && text[j] !== ch) j += text[j] === '\\' ? 2 : 1;
      i = Math.min(n, j + 1);
      last = ch;
      lineHasCode = true;
      continue;
    }
    if (R_NAME_PART.test(ch)) {
      let j = i + 1;
      while (j < n && R_NAME_PART.test(text[j])) j++;
      if (
        !lineHasCode &&
        j - i === 3 &&
        text.slice(i, j).toUpperCase() === 'END' &&
        !R_CONTINUES.has(last) &&
        closesBody(text, j)
      ) {
        if (followedBySemicolon(text, j)) return i;
        candidate = i;
      } else if (
        lineHasCode &&
        (last === ';' || last === '') && // after R code that ends with `;`, or with no R code since `BEGIN`
        j - i === 3 &&
        text.slice(i, j).toUpperCase() === 'END' &&
        inlineEndCloses(text, j)
      ) {
        return i;
      }
      i = j;
      last = 'a';
      lineHasCode = true;
      continue;
    }
    last = ch;
    lineHasCode = true;
    i++;
  }
  return candidate;
}

/** Blanks and SQL comments only, up to the end of the text. */
const TEXT_TAIL_RE = /^(?:\s|--[^\n]*|\/\*[\s\S]*?\*\/)*$/;

/**
 * After an inline `END` that ends at `i`: `;`, then only blanks or a SQL comment up to the end of the line; or, for the
 * final `END` of a headerless HDI root, only blanks and SQL comments up to the end of the text.
 */
function inlineEndCloses(text: string, i: number): boolean {
  while (text[i] === ' ' || text[i] === '\t') i++;
  if (text[i] !== ';') return TEXT_TAIL_RE.test(text.slice(i));
  i++;
  while (text[i] === ' ' || text[i] === '\t') i++;
  return i >= text.length || text[i] === '\n' || text[i] === '\r' || text.startsWith('--', i) || text.startsWith('/*', i);
}

/** `;` follows after blanks. */
function followedBySemicolon(text: string, i: number): boolean {
  while (text[i] === ' ' || text[i] === '\t') i++;
  return text[i] === ';';
}

/**
 * Start of the `END` that closes a `LANGUAGE GRAPH` routine body whose `BEGIN` ends at `from`, or -1
 * (sql-formatting.md §9.1, sql-sqlscript.md §3.4.1): GraphScript is lexed like SQL and its blocks use braces, so
 * the body ends at the first `END` outside comments and literals that is not `END TRAVERSE [ALL]`.
 */
function graphBodyClose(text: string, from: number): number {
  const code = tokenize(text.slice(from), { collapseFormatOff: false }).filter(
    (t) => t.type !== 'lineComment' && t.type !== 'blockComment'
  );
  for (let k = 0; k < code.length; k++) {
    if (code[k].type !== 'word' || code[k].text.toUpperCase() !== 'END') continue;
    const next = code[k + 1];
    if (next && next.type === 'word' && next.text.toUpperCase() === 'TRAVERSE') continue;
    return from + code[k].start;
  }
  return -1;
}

/** Nothing but blanks, `;` or a SQL comment follows on the line. */
function closesBody(text: string, i: number): boolean {
  while (text[i] === ' ' || text[i] === '\t') i++;
  return (
    i >= text.length ||
    text[i] === ';' ||
    text[i] === '\n' ||
    text[i] === '\r' ||
    text.startsWith('--', i) ||
    text.startsWith('/*', i)
  );
}

/** R name characters (letters, digits, `.`, `_`). */
const R_NAME_PART = /[\p{L}\p{N}._]/u;
/** R raw string opener: `r"(`, `R'[`, `r"--{`. Groups: quote, dashes, bracket. */
const R_RAW_STRING = /^[rR](["'])(-*)([([{])/;
const R_CLOSERS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };
/** Last characters after which an R expression continues on the next line. */
const R_CONTINUES: ReadonlySet<string> = new Set([...'+-*/^<>=!&|~,([{$@:%?']);

/** The spans of the `LANGUAGE R | RLANG | GRAPH` routine bodies of `text` and their language (sql-formatting.md §9.1). */
export function foreignBodySpans(
  text: string
): Array<{ readonly start: number; readonly end: number; readonly language: ForeignLanguage }> {
  return tokenize(text, { rawForeignBodies: true, collapseFormatOff: false })
    .filter((t): t is ForeignBodyToken => t.type === 'foreignBody')
    .map((t) => ({ start: t.start, end: t.end, language: t.language }));
}

function scanString(text: string, i: number): number {
  const n = text.length;
  let j = i + 1;
  while (j < n) {
    if (text[j] === "'") {
      if (text[j + 1] === "'") { j += 2; continue; }
      return j + 1;
    }
    j++;
  }
  // Unterminated: the literal runs to the end of the text. Trailing whitespace there is layout
  // (the formatter emits its own final newline), so it must not become part of the token, or a
  // second pass would measure the literal one column wider and wrap differently.
  return trimTrailingWhitespace(text, i + 1, n);
}

/** Space, TAB, LF, CR, FF, VT, NBSP, BOM. */
const WHITESPACE: ReadonlySet<number> = new Set([0x20, 0x09, 0x0a, 0x0d, 0x0c, 0x0b, 0xa0, 0xfeff]);

function isWhitespace(ch: string): boolean {
  return WHITESPACE.has(ch.charCodeAt(0));
}

/** Move `end` back over whitespace, never before `min`. */
function trimTrailingWhitespace(text: string, min: number, end: number): number {
  while (end > min && isWhitespace(text[end - 1])) end--;
  return end;
}

function isValueEnd(tokens: readonly Token[]): boolean {
  const t = tokens[tokens.length - 1];
  if (!t) return false;
  return t.type === 'word' || t.type === 'qident' || t.type === 'number' || t.text === ')' || t.text === ']';
}

function isCommentToken(t: Token): t is CommentToken {
  return t.type === 'lineComment' || t.type === 'blockComment';
}

/**
 * Whether `t` is never closed and so runs to the end of the text: a string, a quoted identifier, a block comment or
 * a `hanasql-format off` region. Whatever is written after it becomes part of it.
 */
export function isUnclosed(t: Token): boolean {
  switch (t.type) {
    case 'string':
    case 'qident': {
      const quote = t.type === 'string' ? "'" : '"';
      const body = t.text.slice(t.text.indexOf(quote) + 1);
      return !body.replaceAll(quote + quote, '').endsWith(quote);
    }
    case 'blockComment':
      return t.text.length < 4 || !t.text.endsWith('*/');
    case 'raw': {
      const last = tokenize(t.text, { collapseFormatOff: false }).pop();
      return !last || !isCommentToken(last) || !ON_RE.test(last.text);
    }
    default:
      return false;
  }
}

/** Replace "-- hanasql-format off" ... "-- hanasql-format on" regions by one raw token. */
function collapseFormatOff(tokens: readonly Token[], text: string): Token[] {
  const out: Token[] = [];
  const pragma: PragmaState = { mode: 'on', offToken: null };

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (pragma.mode === 'off' && pragma.offToken !== null) {
      if ((isCommentToken(t) && ON_RE.test(t.text)) || i === tokens.length - 1) {
        out.push({
          type: 'raw',
          text: text.slice(pragma.offToken.start, t.end),
          nlBefore: pragma.offToken.nlBefore,
          wsBefore: pragma.offToken.wsBefore,
          start: pragma.offToken.start,
          end: t.end,
        });
        pragma.mode = 'on';
        pragma.offToken = null;
      }
      continue;
    }

    if (isCommentToken(t) && OFF_RE.test(t.text)) {
      if (i === tokens.length - 1) {
        out.push({
          type: 'raw',
          text: text.slice(t.start, t.end),
          nlBefore: t.nlBefore,
          wsBefore: t.wsBefore,
          start: t.start,
          end: t.end,
        });
      } else {
        pragma.mode = 'off';
        pragma.offToken = t;
      }
      continue;
    }

    out.push(t);
  }
  return out;
}
