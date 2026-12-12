/**
 * Readers of SQL and CDS tokens that the extractors of the workspace schema index share
 * (docs/specs/diagnostics/workspace-index.md §2): names, lists and brackets. Pure TypeScript, no VS Code dependency.
 */
import type { CdsToken } from '../formatter/cds';
import { tokenize, type Token } from '../formatter/tokenizer';
import { TABLE_CONSTRAINT_STARTERS } from './keyword-sets';
import { normalizeNamePart } from './schema-index';

// ---- SQL -----------------------------------------------------------------------------------------------------------

export const isName = (t: Token | undefined): t is Token => t?.type === 'word' || t?.type === 'qident';
export const up = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');

export function codeTokens(text: string): Token[] {
  return tokenize(text, { collapseFormatOff: false }).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
}

/** The tokens `[a, b)` as one line: one space where the source has white space (or a comment) between tokens. */
export function tokText(code: readonly Token[], a: number, b: number): string {
  let out = '';
  for (let i = a; i < b; i++) out += (i > a && code[i].start > code[i - 1].end ? ' ' : '') + code[i].text;
  return out;
}

/** The index of the `)` that closes the `(` at `open`, or `code.length`. */
export function closeOf(code: readonly Token[], open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i].text === '(') depth++;
    else if (code[i].text === ')' && --depth === 0) return i;
  }
  return code.length;
}

/** The comma-separated items of `[a, b)` at parenthesis depth 0. */
export function splitTop(code: readonly Token[], a: number, b: number): [number, number][] {
  const out: [number, number][] = [];
  let depth = 0;
  let start = a;
  for (let i = a; i < b; i++) {
    const t = code[i].text;
    if (t === '(') depth++;
    else if (t === ')') depth--;
    else if (t === ',' && depth === 0) {
      out.push([start, i]);
      start = i + 1;
    }
  }
  if (b > start) out.push([start, b]);
  return out;
}

/** A data type at `i` (`NVARCHAR(10)`, `"ns::TT"`, `s.t`, `INT ARRAY`); returns the index after it. */
export function typeEnd(code: readonly Token[], i: number, end: number): number {
  if (!isName(code[i]) || i >= end) return i;
  let j = i + 1;
  while (j + 1 < end && code[j].text === '.' && isName(code[j + 1])) j += 2;
  if (j < end && code[j].text === '(') j = closeOf(code, j) + 1;
  if (j < end && up(code[j]) === 'ARRAY') j++;
  return Math.min(j, end);
}

/** A column of a list `( <name> <type> ..., ... )`: the name token and the token range of the type. */
export interface ColumnDefinition {
  readonly name: string;
  readonly token: Token;
  readonly type: readonly [number, number];
}

/** The columns of the list `(` `open` ... `)` `close`, table constraints left out. */
export function columnDefinitions(code: readonly Token[], open: number, close: number): ColumnDefinition[] {
  return splitTop(code, open + 1, close).flatMap(([s, e]) => {
    const token = code[s];
    if (s >= e || !isName(token) || (token.type === 'word' && TABLE_CONSTRAINT_STARTERS.has(up(token)))) return [];
    return [{ name: normalizeNamePart(token.text), token, type: [s + 1, typeEnd(code, s + 1, e)] as const }];
  });
}

export interface NameRead {
  readonly schema?: string;
  /** The last part, normalized: `<namespace>::<name>` or `<name>`. */
  readonly full: string;
  /** The last part as written (or the unquoted `a.b::c` as a whole). */
  readonly start: number;
  readonly end: number;
  readonly next: number;
}

/** `[<database>.][<schema>.]<name>` at `i`, with an unquoted `a.b::c` read as one name. */
export function readName(code: readonly Token[], i: number): NameRead | null {
  if (!isName(code[i])) return null;
  const parts: Token[] = [code[i]];
  let j = i + 1;
  while (code[j]?.text === '.' && isName(code[j + 1]) && parts.length < 3) {
    parts.push(code[j + 1]);
    j += 2;
  }
  const last = parts[parts.length - 1];
  const glued = code[j];
  if (glued?.type === 'sysvar' && glued.text.startsWith('::') && glued.start === last.end) {
    const ns = parts.map((p) => normalizeNamePart(p.text)).join('.');
    return { full: `${ns}::${normalizeNamePart(glued.text.slice(2))}`, start: parts[0].start, end: glued.end, next: j + 1 };
  }
  const norm = parts.map((p) => normalizeNamePart(p.text));
  return {
    schema: norm.length >= 2 ? norm[norm.length - 2] : undefined,
    full: norm[norm.length - 1],
    start: last.start,
    end: last.end,
    next: j,
  };
}

/** Index of the word `word` at parenthesis depth 0 in `[a, b)`, or `-1`. */
export function findTop(code: readonly Token[], a: number, b: number, word: string): number {
  let depth = 0;
  for (let i = a; i < b; i++) {
    const t = code[i].text;
    if (t === '(') depth++;
    else if (t === ')') depth--;
    else if (depth === 0 && up(code[i]) === word) return i;
  }
  return -1;
}

// ---- CDS -----------------------------------------------------------------------------------------------------------

export const lower = (t: CdsToken | undefined): string => (t && t.type === 'word' ? t.text.toLowerCase() : '');
export const isCdsName = (t: CdsToken | undefined): t is CdsToken => t?.type === 'word' || t?.type === 'qident' || t?.type === 'bident';

/** A CDS identifier as written: `"x"` and `![x]` without their delimiters. */
export function cdsName(t: CdsToken): string {
  if (t.type === 'qident') return t.text.slice(1, -1).replace(/""/g, '"');
  if (t.type === 'bident') return t.text.slice(2, -1).replace(/]]/g, ']');
  return t.text;
}

/** The index of the bracket that closes the one at `open` (`{`, `(` or `[`), or `toks.length`. */
export function cdsClose(toks: readonly CdsToken[], open: number): number {
  let depth = 0;
  for (let i = open; i < toks.length; i++) {
    const t = toks[i].text;
    if (t === '{' || t === '(' || t === '[') depth++;
    else if ((t === '}' || t === ')' || t === ']') && --depth === 0) return i;
  }
  return toks.length;
}

/** The index after the `;` that ends the definition at `i` (brackets skipped), or the index of an unmatched `}`. */
export function cdsSkipDefinition(toks: readonly CdsToken[], i: number): number {
  for (let j = i; j < toks.length; j++) {
    const t = toks[j].text;
    if (t === '{' || t === '(' || t === '[') {
      j = cdsClose(toks, j);
      continue;
    }
    if (t === ';') return j + 1;
    if (t === '}') return j;
  }
  return toks.length;
}

/** Skips one annotation at `i` (`@A`, `@A: <value>`, `@A(...)`); returns the index after it. */
export function cdsSkipAnnotation(toks: readonly CdsToken[], i: number): number {
  let j = i + 1;
  if (toks[j]?.text === '(') return cdsClose(toks, j) + 1;
  if (toks[j]?.text !== ':') return j;
  j++;
  const v = toks[j];
  if (!v) return j;
  if (v.text === '{' || v.text === '[' || v.text === '(') return cdsClose(toks, j) + 1;
  j++;
  while (toks[j]?.text === '.' && toks[j + 1]) j += 2;
  return j;
}
