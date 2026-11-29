/**
 * XSJS-to-JavaScript view (`docs/specs/diagnostics/xsjs-language-service.md` §2).
 *
 * The text that the TypeScript backends (§4 server plugin, §5 content mapper) hand to TypeScript
 * instead of the `.xsjs` / `.xsjslib` source. The view never inserts or removes text: it only
 * replaces characters with spaces and keeps every line break, so offsets map one to one.
 *
 * This module must stay free of imports: the TypeScript server plugin ships a copy of it
 * (`scripts/build-ts-plugin.js`).
 */

/** `[XSC]` / `@sap/xsjs` scripts, or `@sap/async-xsjs` ES modules (§7). */
export type XsjsDialect = 'xsjs' | 'async-xsjs';

export interface XsjsJsView {
  /** JavaScript handed to TypeScript; same length as the source. */
  readonly text: string;
  /** Ranges replaced with spaces, in text order. */
  readonly edits: readonly { readonly start: number; readonly end: number }[];
}

/** A code token of the lexical scan: punctuation, a word, or a literal (strings, templates, regexes, numbers). */
export interface JsToken {
  readonly kind: 'word' | 'punct' | 'literal';
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/** Keywords after which a `/` starts a regular expression literal, not a division. */
const REGEX_AFTER_WORDS = new Set([
  'return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof', 'yield', 'await',
]);

/** Identifier characters: ASCII letters, `_`, `$`, digits after the first, and any non-ASCII character. */
function isIdentChar(ch: string, first: boolean): boolean {
  return /[A-Za-z_$]/.test(ch) || (!first && /[0-9]/.test(ch)) || ch.charCodeAt(0) > 0x7f;
}

/**
 * Lexical scan of JavaScript into code tokens; comments and whitespace are skipped. Strings,
 * template literals (with nested `${ … }`) and regex literals become one `literal` token each.
 * A `/` is a regex when the previous token cannot end an operand. Unterminated literals and
 * comments run to the end of the line (strings, regexes) or of the text.
 */
export function scanJsTokens(text: string): JsToken[] {
  const tokens: JsToken[] = [];
  const n = text.length;
  let i = 0;
  const templateDepth: number[] = []; // brace depth at which each open `${` resumes its template

  const prevAllowsRegex = (): boolean => {
    const prev = tokens[tokens.length - 1];
    if (!prev) return true;
    if (prev.kind === 'literal') return false;
    if (prev.kind === 'word') return REGEX_AFTER_WORDS.has(prev.text);
    return prev.text !== ')' && prev.text !== ']';
  };

  /** Scans template text from `i` (after a backtick or a closing `}`) to the next `${` or closing backtick. */
  const scanTemplateChunk = (start: number): void => {
    while (i < n) {
      if (text[i] === '\\') { i += 2; continue; }
      if (text[i] === '`') { i++; tokens.push({ kind: 'literal', text: text.slice(start, i), start, end: i }); return; }
      if (text[i] === '$' && text[i + 1] === '{') {
        i += 2;
        tokens.push({ kind: 'literal', text: text.slice(start, i), start, end: i });
        templateDepth.push(0);
        return;
      }
      i++;
    }
    tokens.push({ kind: 'literal', text: text.slice(start, i), start, end: i });
  };

  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];
    if (/\s/.test(ch)) { i++; continue; } // `\s` includes U+00A0 and the BOM
    if (ch === '/' && next === '/') { while (i < n && text[i] !== '\n') i++; continue; }
    if (ch === '/' && next === '*') { const end = text.indexOf('*/', i + 2); i = end < 0 ? n : end + 2; continue; }
    const start = i;
    if (ch === '"' || ch === '\'') {
      i++;
      while (i < n && text[i] !== ch && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
      if (text[i] === ch) i++;
      tokens.push({ kind: 'literal', text: text.slice(start, i), start, end: i });
      continue;
    }
    if (ch === '`') { i++; scanTemplateChunk(start); continue; }
    if (ch === '}' && templateDepth.length > 0 && templateDepth[templateDepth.length - 1] === 0) {
      templateDepth.pop();
      i++;
      scanTemplateChunk(start);
      continue;
    }
    if (ch === '/' && prevAllowsRegex()) {
      i++;
      let inClass = false;
      while (i < n && text[i] !== '\n') {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === '[') inClass = true;
        else if (text[i] === ']') inClass = false;
        else if (text[i] === '/' && !inClass) { i++; break; }
        i++;
      }
      while (i < n && /[A-Za-z]/.test(text[i])) i++;
      tokens.push({ kind: 'literal', text: text.slice(start, i), start, end: i });
      continue;
    }
    if (isIdentChar(ch, true)) {
      while (i < n && isIdentChar(text[i], false)) i++;
      tokens.push({ kind: 'word', text: text.slice(start, i), start, end: i });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(next ?? ''))) {
      while (i < n && /[\w.]/.test(text[i])) i++;
      tokens.push({ kind: 'literal', text: text.slice(start, i), start, end: i });
      continue;
    }
    if (templateDepth.length > 0) {
      if (ch === '{') templateDepth[templateDepth.length - 1]++;
      else if (ch === '}') templateDepth[templateDepth.length - 1]--;
    }
    i++;
    tokens.push({ kind: 'punct', text: ch, start, end: i });
  }
  return tokens;
}

/** A guarded catch clause `catch (<name> if <expr>)` `[XSC]` (spec §2 V1). */
export interface ConditionalCatch {
  /** Offset of `catch`. */
  readonly catchStart: number;
  /** The bound name and its offset. */
  readonly name: string;
  readonly nameStart: number;
  /** Offset of `if`. */
  readonly ifStart: number;
  /** The guard expression's range (trimmed). */
  readonly exprStart: number;
  readonly exprEnd: number;
  /** Offset of the `)` that closes the catch parameter. */
  readonly closeParen: number;
  /** Offset of the `{` of the catch block, or -1 when it does not follow. */
  readonly blockOpen: number;
  /** Offset just after the `}` that closes the catch block, or -1. */
  readonly blockEnd: number;
  /** `true` when another `catch` clause follows this one's block (a SpiderMonkey catch chain). */
  readonly followedByCatch: boolean;
  /** `true` when this clause follows another clause's block. */
  readonly afterCatch: boolean;
}

function matchingClose(tokens: readonly JsToken[], openIdx: number): number {
  const open = tokens[openIdx].text;
  const close = open === '(' ? ')' : open === '[' ? ']' : '}';
  let depth = 0;
  for (let j = openIdx; j < tokens.length; j++) {
    const t = tokens[j];
    if (t.kind !== 'punct') continue;
    if (t.text === open) depth++;
    else if (t.text === close && --depth === 0) return j;
  }
  return -1;
}

/** Every guarded catch clause of the text, in order. Unbalanced clauses are skipped. */
export function findConditionalCatches(text: string, tokens: readonly JsToken[] = scanJsTokens(text)): ConditionalCatch[] {
  const found: ConditionalCatch[] = [];
  for (let k = 0; k + 3 < tokens.length; k++) {
    const [c, open, name, kw] = [tokens[k], tokens[k + 1], tokens[k + 2], tokens[k + 3]];
    if (c.kind !== 'word' || c.text !== 'catch' || open.text !== '(' || name.kind !== 'word' || kw.kind !== 'word' || kw.text !== 'if') continue;
    const closeIdx = matchingClose(tokens, k + 1);
    if (closeIdx < 0 || closeIdx <= k + 4) continue;
    const blockIdx = closeIdx + 1 < tokens.length && tokens[closeIdx + 1].text === '{' ? closeIdx + 1 : -1;
    const blockCloseIdx = blockIdx >= 0 ? matchingClose(tokens, blockIdx) : -1;
    const afterBlock = blockCloseIdx >= 0 ? tokens[blockCloseIdx + 1] : undefined;
    const beforeCatch = tokens[k - 1];
    found.push({
      catchStart: c.start,
      name: name.text,
      nameStart: name.start,
      ifStart: kw.start,
      exprStart: tokens[k + 4].start,
      exprEnd: tokens[closeIdx - 1].end,
      closeParen: tokens[closeIdx].start,
      blockOpen: blockIdx >= 0 ? tokens[blockIdx].start : -1,
      blockEnd: blockCloseIdx >= 0 ? tokens[blockCloseIdx].end : -1,
      followedByCatch: afterBlock?.kind === 'word' && afterBlock.text === 'catch',
      afterCatch: beforeCatch?.text === '}' && found.some((f) => f.blockEnd === beforeCatch.end),
    });
  }
  return found;
}

/** Replaces `[start, end)` with spaces, keeping line breaks. */
function blank(chars: string[], start: number, end: number): void {
  for (let p = start; p < end; p++) if (chars[p] !== '\n' && chars[p] !== '\r') chars[p] = ' ';
}

/**
 * Builds the JavaScript view of an XSJS file (spec §2). `xsjs` dialect: V1 replaces the
 * ` if <expr>` guard of every conditional catch with spaces. `async-xsjs`: no transform.
 */
export function toJavaScriptView(text: string, dialect: XsjsDialect = 'xsjs'): XsjsJsView {
  if (dialect !== 'xsjs' || !/\bcatch\b/.test(text)) return { text, edits: [] };
  const catches = findConditionalCatches(text);
  if (catches.length === 0) return { text, edits: [] };
  const chars = text.split('');
  const edits = catches.map((c) => ({ start: c.ifStart, end: c.exprEnd }));
  for (const e of edits) blank(chars, e.start, e.end);
  return { text: chars.join(''), edits };
}

/** `true` for the `.xsjs` and `.xsjslib` file names the backends serve. */
export function isXsjsFileName(fileName: string): boolean {
  return /\.xsjs(?:lib)?$/i.test(fileName);
}

/**
 * `true` when the file's directive prologue holds `'use strict'` / `"use strict"`
 * (comments and other directives may come before it).
 */
export function hasUseStrictDirective(text: string): boolean {
  let i = 0;
  const n = text.length;
  for (;;) {
    // skip whitespace and comments
    for (;;) {
      while (i < n && /\s/.test(text[i])) i++;
      if (text.startsWith('//', i)) {
        while (i < n && text[i] !== '\n') i++;
        continue;
      }
      if (text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i + 2);
        i = end < 0 ? n : end + 2;
        continue;
      }
      break;
    }
    const quote = text[i];
    if (quote !== '"' && quote !== '\'') return false;
    let j = i + 1;
    while (j < n && text[j] !== quote && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
    if (j >= n || text[j] !== quote) return false;
    if (text.slice(i + 1, j) === 'use strict') return true;
    i = j + 1;
    // a directive ends with `;`, a line break, or the end of the prologue
    while (i < n && (text[i] === ' ' || text[i] === '\t')) i++;
    if (text[i] === ';') i++;
  }
}

/**
 * Top-level ES module syntax (`import` / `export` declarations) of the file, as `[start, end)`
 * ranges of the keyword. `import(` and `import.meta` are not declarations.
 */
export function findModuleSyntax(text: string, tokens: readonly JsToken[] = scanJsTokens(text)): { keyword: string; start: number; end: number }[] {
  const found: { keyword: string; start: number; end: number }[] = [];
  let depth = 0;
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.kind === 'punct') {
      if (t.text === '{' || t.text === '(' || t.text === '[') depth++;
      else if (t.text === '}' || t.text === ')' || t.text === ']') depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth !== 0 || t.kind !== 'word' || (t.text !== 'import' && t.text !== 'export')) continue;
    const prev = tokens[k - 1];
    if (prev && prev.kind === 'punct' && prev.text === '.') continue; // obj.import
    const next = tokens[k + 1];
    if (t.text === 'import' && next && (next.text === '(' || next.text === '.')) continue;
    if (prev && !(prev.kind === 'punct' && (prev.text === ';' || prev.text === '}'))) continue; // not at statement start
    found.push({ keyword: t.text, start: t.start, end: t.end });
  }
  return found;
}
