/**
 * Readers of SQL and CDS tokens that the extractors of the workspace schema index share
 * (docs/specs/diagnostics/workspace-index.md §2): names, lists and brackets. Pure TypeScript, no VS Code dependency.
 */
import type { CdsToken } from '../formatter/cds';
import { RESERVED, TYPES } from '../formatter/keywords';
import { libraryMembers } from '../formatter/library-members';
import { tokenize, type Token } from '../formatter/tokenizer';
import { TABLE_CONSTRAINT_STARTERS, UNLISTED_TYPES } from './keyword-sets';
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

/**
 * `true` when the type that starts at the token `k` is a user-defined one, which is a table type: a delimited or a
 * qualified name, or a word that is no built-in type and starts none (`TABLE (...)`, `ROW (...)`, `AUTO`).
 */
export function isNamedType(code: readonly Token[], k: number): boolean {
  const t = code[k];
  if (!isName(t)) return false;
  if (t.type === 'qident' || code[k + 1]?.text === '.') return true;
  const w = up(t);
  return !RESERVED.has(w) && !TYPES.has(w) && !UNLISTED_TYPES.has(w) && !/^(?:TABLE|ROW|LIKE|AUTO|ARRAY)$/.test(w);
}

/**
 * The name in the type at `k`: that of a table type, or of the table after `TABLE LIKE` or `ROW LIKE`; `null` for any
 * other type, that of a column (`LIKE t.c`) and a built-in table type (`SYS.SQLSCRIPT_...`).
 */
export function namedTableType(code: readonly Token[], k: number): readonly Token[] | null {
  const like = /^(?:TABLE|ROW)$/.test(up(code[k])) && up(code[k + 1]) === 'LIKE';
  const first = like ? k + 2 : k;
  if (!(like ? isName(code[first]) : isNamedType(code, first)) || /^SQLSCRIPT_/i.test(code[first + 2]?.text ?? '') || /^SQLSCRIPT_/i.test(code[first].text)) return null;
  const name = readName(code, first);
  return name && code.slice(first, name.next);
}

/** `<library>:<member>`, with the index after the member. */
export interface LibraryMemberName {
  readonly library: readonly Token[];
  /** The member as a word or a delimited identifier of its own. */
  readonly member: Token;
  readonly next: number;
}

/**
 * The library member that the name `[k, last]` starts: `util:run`, `s.util:run`, `"app::util":run`, `util: run`; `null` when it is none.
 * `end`: the last token of the name with its `::` part.
 */
export function libraryMember(code: readonly Token[], k: number, last: number, end: number): LibraryMemberName | null {
  const t = code[last];
  const colon = t.type === 'word' ? t.text.indexOf(':') : -1;
  if (colon > 0) {
    return {
      library: [...code.slice(k, last), { ...t, text: t.text.slice(0, colon), end: t.start + colon }],
      member: { ...t, text: t.text.slice(colon + 1), start: t.start + colon + 1 },
      next: last + 1,
    };
  }
  const next = code[end + 1];
  const blanks = libraryMembers(code).has(end);
  if (!next || (next.start !== code[end].end && !blanks)) return null;
  const quoted = next.text === ':' && isName(code[end + 2]) && (blanks || code[end + 2].start === next.end);
  if (next.type !== 'var' && !quoted) return null;
  return {
    library: code.slice(k, end + 1),
    member: quoted ? code[end + 2] : { ...next, type: 'word', text: next.text.slice(1), start: next.start + 1 },
    next: quoted ? end + 3 : end + 2,
  };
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
