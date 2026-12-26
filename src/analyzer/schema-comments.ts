/**
 * Reads the comments and descriptions of tables, views and columns for the workspace schema index
 * (docs/specs/diagnostics/workspace-index.md §2.17). Pure TypeScript, no VS Code dependency.
 */
import type { CdsToken } from '../formatter/cds';
import type { Token } from '../formatter/tokenizer';
import { normalizeNamePart, splitFullName, type IndexedColumn, type ObjectReference } from './schema-index';
import { cdsClose, cdsSkipAnnotation, isName, lower, readName, up } from './schema-tokens';

/** The most characters of a comment that the catalog keeps. */
const MAX_LENGTH = 5000;

/** White space and control characters, those that change the direction of the text after them included. */
const BLANKS = /[\s\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;

/** The comment `written` of the object or column `name` as one line; `undefined` when it says nothing or repeats the name. */
export function commentText(written: string | undefined, name: string): string | undefined {
  if (!written) return undefined;
  const text = written.slice(0, MAX_LENGTH).replace(/[\ud800-\udbff]$/, '').replace(BLANKS, ' ').trim();
  // a copy: a part of a string keeps the whole string, here the text of the file, in memory
  return text === '' || text.toUpperCase() === name.toUpperCase() ? undefined : (JSON.parse(JSON.stringify(text)) as string);
}

/** `{ comment }` for an object or column, `{}` without one. */
export const commentField = (comment: string | undefined): { readonly comment?: string } => (comment === undefined ? {} : { comment });

/** The value of the SQL string `t` (`'it''s'`, `N'...'`); `undefined` for any other token. */
function sqlString(t: Token | undefined): string | undefined {
  if (t?.type !== 'string') return undefined;
  const value = /^N?'([^]*)'$/i.exec(t.text);
  return value ? value[1].replace(/''/g, "'") : undefined;
}

/** The text of `COMMENT <string>` at parenthesis depth 0 in `[a, b)`, for the object or column `name`. */
export function commentAt(code: readonly Token[], a: number, b: number, name: string): string | undefined {
  let depth = 0;
  for (let i = a; i + 1 < b; i++) {
    const t = code[i];
    if (t.text === '(') depth++;
    else if (t.text === ')') depth--;
    else if (depth === 0 && up(t) === 'COMMENT' && code[i + 1].type === 'string') return commentText(sqlString(code[i + 1]), name);
  }
  return undefined;
}

/** What a `COMMENT ON` says: about a table or view, or about one of its columns. */
export interface CommentStatement {
  readonly on: 'TABLE' | 'VIEW' | 'COLUMN';
  readonly object: ObjectReference;
  /** Normalized. */
  readonly column?: string;
  /** Absent when the statement removes the comment, or gives one that says nothing. */
  readonly text?: string;
}

/** The statement `[k, end)` as a `COMMENT ON` of a table, view or column. */
export function commentStatement(code: readonly Token[], k: number, end: number): CommentStatement | undefined {
  if (up(code[k]) !== 'COMMENT' || up(code[k + 1]) !== 'ON') return undefined;
  const on = up(code[k + 2]);
  if (on !== 'TABLE' && on !== 'VIEW' && on !== 'COLUMN') return undefined;
  let object: ObjectReference;
  let column: string | undefined;
  let next: number;
  if (on === 'COLUMN') {
    const parts: string[] = [];
    next = k + 3;
    while (isName(code[next])) {
      parts.push(normalizeNamePart(code[next].text));
      if (code[next + 1]?.text !== '.') {
        next++;
        break;
      }
      next += 2;
    }
    if (parts.length < 2 || parts.length > 3) return undefined;
    column = parts[parts.length - 1];
    object = { ...(parts.length === 3 ? { schema: parts[0] } : {}), name: parts[parts.length - 2] };
  } else {
    const name = readName(code, k + 3);
    if (!name) return undefined;
    object = { ...(name.schema !== undefined ? { schema: name.schema } : {}), name: name.full };
    next = name.next;
  }
  if (up(code[next]) !== 'IS' || next + 1 >= end) return undefined;
  const written = sqlString(code[next + 1]);
  if (written === undefined && up(code[next + 1]) !== 'NULL') return undefined;
  const text = commentText(written, column ?? splitFullName(object.name).name);
  return { on, object, ...(column !== undefined ? { column } : {}), ...(text !== undefined ? { text } : {}) };
}

/** `column` with the comment `text`, or without one. */
export function withComment(column: IndexedColumn, text: string | undefined): IndexedColumn {
  const { comment: _, ...rest } = column;
  return { ...rest, ...commentField(text) };
}

// ---- CDS -----------------------------------------------------------------------------------------------------------

const cdsString = (t: CdsToken | undefined): string | undefined =>
  t?.type === 'string' && t.text.length > 1 && t.text.endsWith("'") ? t.text.slice(1, -1).replace(/''|\\'/g, "'") : undefined;

/** The text of a label at `i`: a string, or the first of a list of `{ language : '...', text : '...' }`. */
function labelText(toks: readonly CdsToken[], i: number): string | undefined {
  if (toks[i]?.text !== '[' || toks[i + 1]?.text !== '{') return cdsString(toks[i]);
  const close = cdsClose(toks, i + 1);
  for (let k = i + 2; k < close; k++) if (lower(toks[k]) === 'text' && toks[k + 1]?.text === ':') return cdsString(toks[k + 2]);
  return undefined;
}

/** What the annotations from `i` on say about the definition or element `name` after them. */
export function cdsComment(toks: readonly CdsToken[], i: number, name: string): string | undefined {
  let label: string | undefined;
  for (let k = i; toks[k]?.type === 'annot'; k = cdsSkipAnnotation(toks, k)) {
    if (toks[k + 1]?.text !== ':') continue;
    const annotation = toks[k].text.toLowerCase();
    if (annotation === '@comment' || annotation === '@comments') {
      const comment = commentText(cdsString(toks[k + 2]), name);
      if (comment !== undefined) return comment;
    } else if (annotation === '@endusertext.label') label ??= commentText(labelText(toks, k + 2), name);
  }
  return label;
}

/** The comments of `columns`, those of the projection list of the CDS view `[from, to)`, by name. */
export function cdsViewComments(toks: readonly CdsToken[], from: number, to: number, columns: readonly IndexedColumn[]): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  let c = 0;
  for (let i = from; i < to; i++) {
    if (toks[i].type !== 'annot') continue;
    const { start } = toks[i];
    // the item goes on to the `,` or bracket after it
    let end = i;
    while (toks[end]?.type === 'annot') end = cdsSkipAnnotation(toks, end);
    for (; end < to && !/^[,})\]]$/.test(toks[end].text); end++) if (/^[{([]$/.test(toks[end].text)) end = cdsClose(toks, end);
    const until = toks[Math.min(end, to) - 1].end;
    while (c < columns.length && (columns[c].nameStart ?? -1) < start) c++;
    const column = columns[c];
    if (column && column.nameStart! < until) {
      const text = cdsComment(toks, i, column.name);
      if (text !== undefined) out.set(column.name, text);
    }
    i = end - 1;
  }
  return out;
}
