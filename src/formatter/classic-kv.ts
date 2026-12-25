import { format } from './formatter';
import {
  EditorOptions,
  PartialFormatterOptions,
  ResolvedFormatterOptions,
  resolveOptions,
} from './options';
import {
  clampBlankLines,
  collapsePragmaRegions,
  finalizeDocument,
  indentStr,
  normalizeCommentText,
  renderCommentLines,
  scanBackslashStringEnd,
  scanBlockCommentEnd,
  scanLineCommentEnd,
} from './shared';

// ---------------------------------------------------------------------------
// Lexer
// ---------------------------------------------------------------------------

export type KvTokenType =
  | 'ident'
  | 'number'
  | 'string'
  | 'punct'
  | 'lineComment'
  | 'blockComment'
  | 'other'
  | 'raw';

export interface KvToken {
  readonly type: KvTokenType;
  readonly text: string;
  readonly nlBefore: number;
  readonly wsBefore: boolean;
  readonly start: number;
  readonly end: number;
}

const IDENT_START = /[A-Za-z_]/;
const IDENT_PART = /[A-Za-z0-9_]/;
const DIGIT = /[0-9]/;

export function kvTokenize(text: string): KvToken[] {
  const tokens: KvToken[] = [];
  const n = text.length;
  let i = 0;
  let nl = 0;
  let ws = false;

  const push = (type: KvTokenType, start: number, end: number): void => {
    tokens.push({ type, text: text.slice(start, end), nlBefore: nl, wsBefore: ws, start, end });
    nl = 0;
    ws = false;
  };

  while (i < n) {
    const ch = text[i];

    if (
      ch === ' ' ||
      ch === '\t' ||
      ch === '\n' ||
      ch === '\r' ||
      ch === '\f' ||
      ch === '\v' ||
      ch === '\u00a0' ||
      ch === '\ufeff'
    ) {
      ws = true;
      if (ch === '\n') nl++;
      i++;
      continue;
    }

    if ((ch === '/' && text[i + 1] === '/') || (ch === '-' && text[i + 1] === '-')) {
      const end = scanLineCommentEnd(text, i);
      push('lineComment', i, end);
      i = end;
      continue;
    }

    if (ch === '/' && text[i + 1] === '*') {
      const end = scanBlockCommentEnd(text, i);
      push('blockComment', i, end);
      i = end;
      continue;
    }

    if (ch === '"') {
      const end = scanBackslashStringEnd(text, i, '"');
      push('string', i, end);
      i = end;
      continue;
    }

    if (
      DIGIT.test(ch) ||
      ((ch === '-' || ch === '+') && DIGIT.test(text[i + 1] || ''))
    ) {
      let j = i + 1;
      while (j < n && DIGIT.test(text[j])) j++;
      if (text[j] === '.' && DIGIT.test(text[j + 1] || '')) {
        j++;
        while (j < n && DIGIT.test(text[j])) j++;
      }
      if (
        (text[j] === 'e' || text[j] === 'E') &&
        (DIGIT.test(text[j + 1] || '') ||
          ((text[j + 1] === '+' || text[j + 1] === '-') && DIGIT.test(text[j + 2] || '')))
      ) {
        j += 2;
        while (j < n && DIGIT.test(text[j])) j++;
      }
      push('number', i, j);
      i = j;
      continue;
    }

    if (IDENT_START.test(ch)) {
      let j = i + 1;
      while (j < n && IDENT_PART.test(text[j])) j++;
      push('ident', i, j);
      i = j;
      continue;
    }

    if ('=:;,.{}[]'.includes(ch)) {
      push('punct', i, i + 1);
      i++;
      continue;
    }

    push('other', i, i + 1);
    i++;
  }

  return collapsePragmaRegions(
    tokens,
    text,
    (t) => t.type === 'lineComment' || t.type === 'blockComment',
    (rawText, firstTok, endOffset) => ({
      type: 'raw',
      text: rawText,
      nlBefore: firstTok.nlBefore,
      wsBefore: firstTok.wsBefore,
      start: firstTok.start,
      end: endOffset,
    })
  );
}

// ---------------------------------------------------------------------------
// AST Nodes (Discriminated Unions)
// ---------------------------------------------------------------------------

export interface KvCommentNode {
  readonly kind: 'comment';
  readonly text: string;
  readonly isLine: boolean;
  readonly nlBefore: number;
}

export interface KvRawNode {
  readonly kind: 'raw';
  readonly text: string;
  readonly nlBefore: number;
}

export type KvTriviaNode = KvCommentNode | KvRawNode;

export interface KvMalformedNode {
  readonly kind: 'malformed';
  readonly text: string;
  readonly leadingComments: KvTriviaNode[];
  readonly nlBefore: number;
}

export interface KvStringValue {
  readonly kind: 'string';
  readonly raw: string;
}

export interface KvNumberValue {
  readonly kind: 'number';
  readonly raw: string;
}

export interface KvIdentValue {
  readonly kind: 'ident';
  readonly text: string;
}

export interface KvPairValue {
  readonly kind: 'pair';
  readonly key: KvValueNode;
  readonly value: KvValueNode;
}

/** A `hanasql-format off` region in place of a value. */
export interface KvRawValue {
  readonly kind: 'raw';
  readonly text: string;
}

export interface KvArrayItem {
  readonly value: KvValueNode;
  readonly leadingComments: KvTriviaNode[];
  readonly trailingComments: KvCommentNode[];
}

export interface KvArrayValue {
  readonly kind: 'array';
  readonly items: KvArrayItem[];
  readonly trailingComments: KvTriviaNode[];
  readonly unclosed: boolean;
}

export interface KvStructField {
  readonly kind: 'field';
  readonly keyPath: string[];
  readonly value: KvValueNode;
  readonly hasSemi: boolean;
  readonly leadingComments: KvTriviaNode[];
  /** The comments between the key and the value. */
  readonly valueComments: KvCommentNode[];
  readonly trailingComments: KvCommentNode[];
}

export type KvStructMember = KvStructField | KvMalformedNode;

export interface KvStructValue {
  readonly kind: 'struct';
  readonly members: KvStructMember[];
  readonly trailingComments: KvTriviaNode[];
  readonly unclosed: boolean;
}

export interface KvRawExprValue {
  readonly kind: 'rawExpr';
  readonly text: string;
  /** The text is the fields of a struct whose `{` is missing. */
  readonly fields?: true;
}

export type KvValueNode =
  | KvStringValue
  | KvNumberValue
  | KvIdentValue
  | KvPairValue
  | KvArrayValue
  | KvStructValue
  | KvRawValue
  | KvRawExprValue;

export interface KvAssignmentNode {
  readonly kind: 'assignment';
  readonly keyPath: string[];
  readonly value: KvValueNode;
  readonly hasSemi: boolean;
  readonly nlBefore: number;
  readonly leadingComments: KvTriviaNode[];
  /** The comments between the key and the value. */
  readonly valueComments: KvCommentNode[];
  readonly trailingComments: KvCommentNode[];
}

export type KvTopItem = KvAssignmentNode | KvCommentNode | KvRawNode | KvMalformedNode;

export interface KvDocument {
  readonly kind: 'document';
  readonly items: KvTopItem[];
}

// ---------------------------------------------------------------------------
// Tolerant AST Parser
// ---------------------------------------------------------------------------

function isComment(t: KvToken | undefined): boolean {
  return !!t && (t.type === 'lineComment' || t.type === 'blockComment');
}

function isTrivia(t: KvToken | undefined): boolean {
  return isComment(t) || t?.type === 'raw';
}

function toCommentNode(t: KvToken): KvCommentNode {
  return { kind: 'comment', text: t.text, isLine: t.type === 'lineComment', nlBefore: t.nlBefore };
}

function toTriviaNode(t: KvToken): KvTriviaNode {
  return t.type === 'raw' ? { kind: 'raw', text: t.text, nlBefore: t.nlBefore } : toCommentNode(t);
}

const lf = (text: string): string => text.replace(/\r\n?/g, '\n');

/** The index of the closing bracket of each `[` and `{` that has one. */
function closingBrackets(tokens: readonly KvToken[]): Map<number, number> {
  const out = new Map<number, number>();
  const open: number[] = [];
  const count = { '[': 0, '{': 0 };
  tokens.forEach(({ type, text }, k) => {
    if (type !== 'punct') return;
    if (text === '[' || text === '{') {
      open.push(k);
      count[text]++;
    } else if (text === ']' || text === '}') {
      const opener = text === ']' ? '[' : '{';
      if (count[opener] === 0) return;
      // an opening bracket of the other kind in between has no closing one
      for (;;) {
        const at = open.pop()!;
        const found = tokens[at].text as '[' | '{';
        count[found]--;
        if (found !== opener) continue;
        out.set(at, k);
        return;
      }
    }
  });
  return out;
}

class KvParser {
  private readonly t: readonly KvToken[];
  private readonly src: string;
  private i = 0;
  /** The structs around the current token. */
  private structs = 0;
  /** The comments around the `:` of the pairs read last, which go behind their list item. */
  private pairComments: KvCommentNode[] = [];
  private closers?: Map<number, number>;

  constructor(tokens: readonly KvToken[], src: string) {
    this.t = tokens;
    this.src = src;
  }

  /** The index of the first token from `from` on that is no comment. */
  private afterComments(from: number): number {
    let k = from;
    while (isComment(this.t[k])) k++;
    return k;
  }

  private commentsBetween(from: number, to: number): KvCommentNode[] {
    return this.t.slice(from, to).filter(isComment).map(toCommentNode);
  }

  private collectTrivia(): KvTriviaNode[] {
    const trivia: KvTriviaNode[] = [];
    while (this.i < this.t.length && isTrivia(this.t[this.i])) {
      trivia.push(toTriviaNode(this.t[this.i]));
      this.i++;
    }
    return trivia;
  }

  /** Reads the comments on the line of the token before. */
  private collectInlineComments(): KvCommentNode[] {
    const from = this.i;
    while (isComment(this.t[this.i]) && this.t[this.i].nlBefore === 0) this.i++;
    return this.commentsBetween(from, this.i);
  }

  /** Reads the `;` or `,` behind a value, with the comments before it and those on its line. */
  private consumeSeparator(separator: ';' | ','): { found: boolean; comments: KvCommentNode[] } {
    const k = this.afterComments(this.i);
    if (this.t[k]?.text !== separator) return { found: false, comments: this.collectInlineComments() };
    const comments = this.commentsBetween(this.i, k);
    this.i = k + 1;
    return { found: true, comments: [...comments, ...this.collectInlineComments()] };
  }

  /**
   * Check whether tokens starting at `pos` match `ident ('.' ident)* '='`,
   * ignoring comments before and between them.
   */
  private matchAssignmentAt(pos: number): { keyPath: string[]; afterEq: number } | null {
    let k = this.afterComments(pos);
    const first = this.t[k];
    if (!first || first.type !== 'ident') return null;
    const keyPath: string[] = [first.text];
    k = this.afterComments(k + 1);
    while (this.t[k]?.text === '.') {
      const segPos = this.afterComments(k + 1);
      const seg = this.t[segPos];
      if (!seg || seg.type !== 'ident') return null;
      keyPath.push(seg.text);
      k = this.afterComments(segPos + 1);
    }
    return this.t[k]?.text === '=' ? { keyPath, afterEq: k + 1 } : null;
  }

  /** Reads the assignment whose key starts at the current token, without the comments above it. */
  private parseAssigned(
    match: { keyPath: string[]; afterEq: number },
    top: boolean
  ): Pick<KvStructField, 'keyPath' | 'value' | 'hasSemi' | 'valueComments' | 'trailingComments'> {
    const keyComments = this.commentsBetween(this.i, match.afterEq);
    const pos = this.afterComments(match.afterEq);
    const next = this.t[pos];
    if (!next || next.text === ';' || this.matchAssignmentAt(pos)) {
      // No value: its comments go behind the ';', and those above the next assignment stay there
      this.i = match.afterEq;
      const { found, comments } = this.consumeSeparator(';');
      return {
        keyPath: match.keyPath,
        value: { kind: 'rawExpr', text: '' },
        hasSemi: found,
        valueComments: [],
        trailingComments: [...keyComments, ...comments],
      };
    }
    this.i = pos;
    const value = top ? this.parseTopValue() : this.parseValue(false);
    const { found, comments } = this.consumeSeparator(';');
    return {
      keyPath: match.keyPath,
      value,
      hasSemi: found,
      valueComments: [...keyComments, ...this.commentsBetween(match.afterEq, pos)],
      trailingComments: comments,
    };
  }

  /** Skips one token, or a list or struct with its closing bracket. Returns the end of its text. */
  private skipPiece(): number {
    this.closers ??= closingBrackets(this.t);
    this.i = (this.closers.get(this.i) ?? this.i) + 1;
    return this.t[this.i - 1].end;
  }

  /** Reads text that is no assignment, up to its `;` or the next assignment (§2.4). */
  private readMalformed(inStruct: boolean): string {
    const { start } = this.t[this.i];
    let end = this.skipPiece();
    while (this.i < this.t.length) {
      const cur = this.t[this.i];
      if (cur.type === 'raw' || this.matchAssignmentAt(this.i)) break;
      if (inStruct && (cur.text === '}' || cur.text === ']')) break;
      if (!inStruct && cur.nlBefore > 0 && isComment(cur)) break;
      if (cur.text === ';') {
        this.i++;
        this.collectInlineComments();
        end = this.t[this.i - 1].end;
        break;
      }
      end = this.skipPiece();
    }
    return this.src.slice(start, end).trimEnd();
  }

  parseDocument(): KvDocument {
    const items: KvTopItem[] = [];
    while (this.i < this.t.length) {
      const trivia = this.collectTrivia();
      if (this.i >= this.t.length) {
        for (const tr of trivia) items.push(tr);
        break;
      }

      const { nlBefore } = this.t[this.i];
      const match = this.matchAssignmentAt(this.i);
      if (match) {
        items.push({ kind: 'assignment', ...this.parseAssigned(match, true), nlBefore, leadingComments: trivia });
      } else {
        items.push({ kind: 'malformed', text: this.readMalformed(false), leadingComments: trivia, nlBefore });
      }
    }
    return { kind: 'document', items };
  }

  private parseTopValue(): KvValueNode {
    const first = this.parseValue(false);
    if (this.t[this.afterComments(this.i)]?.text !== ',') return first;
    // Support SAP docs unbracketed comma-separated list in .hdbview: depends_on = "a", "b";
    const items: KvArrayItem[] = [{ value: first, leadingComments: [], trailingComments: [] }];
    let trailingComments: KvTriviaNode[] = [];
    while (this.t[this.afterComments(this.i)]?.text === ',') {
      items[items.length - 1].trailingComments.push(...this.consumeSeparator(',').comments);
      const start = this.i;
      const leadingComments = this.collectTrivia();
      const next = this.t[this.i];
      if (!next || next.text === ';') {
        trailingComments = leadingComments;
        break;
      }
      if (this.matchAssignmentAt(this.i)) {
        // The next assignment keeps the comments above it
        this.i = start;
        break;
      }
      items.push({ value: this.parseValue(false), leadingComments, trailingComments: [] });
    }
    return { kind: 'array', items, trailingComments, unclosed: false };
  }

  /** Reads the value at the current token, which is no comment. */
  private parseValue(allowPair: boolean): KvValueNode {
    const tok = this.t[this.i];
    if (!tok || tok.text === ';') {
      return { kind: 'rawExpr', text: '' };
    }
    if (tok.type === 'raw') {
      this.i++;
      return { kind: 'raw', text: lf(tok.text) };
    }
    if (tok.text === '[') return this.parseArray();
    if (tok.text === '{') {
      this.structs++;
      const struct = this.parseStruct();
      this.structs--;
      return struct;
    }

    let base: KvValueNode;
    if (tok.type === 'string') {
      this.i++;
      base = { kind: 'string', raw: tok.text };
    } else if (tok.type === 'number') {
      this.i++;
      base = { kind: 'number', raw: tok.text };
    } else if (tok.type === 'ident') {
      // Stop if this starts a new assignment (recovery for missing value)
      if (this.matchAssignmentAt(this.i)) {
        return { kind: 'rawExpr', text: '' };
      }
      this.i++;
      base = { kind: 'ident', text: tok.text };
    } else {
      // Malformed expression tokens until delimiter
      const start = tok.start;
      let end = tok.end;
      let next = ++this.i;
      while (this.i < this.t.length) {
        const cur = this.t[this.i];
        if (
          cur.text === ';' ||
          cur.text === ',' ||
          cur.text === '}' ||
          cur.text === ']' ||
          cur.type === 'raw' ||
          this.matchAssignmentAt(this.i)
        ) {
          break;
        }
        this.i++;
        if (isComment(cur)) continue;
        end = cur.end;
        next = this.i;
      }
      // The comments behind the expression are not part of it
      this.i = next;
      return { kind: 'rawExpr', text: lf(this.src.slice(start, end).trim()) };
    }

    if (allowPair) {
      const colonPos = this.afterComments(this.i);
      if (this.t[colonPos]?.text === ':') {
        const rhsPos = this.afterComments(colonPos + 1);
        const comments = this.commentsBetween(this.i, rhsPos);
        this.i = rhsPos;
        const rhs = this.parseValue(false);
        this.pairComments.push(...comments);
        return { kind: 'pair', key: base, value: rhs };
      }
    }
    return base;
  }

  /**
   * The index of the `}` that ends the fields starting at `from`, whose `{` is missing; `-1` when none does. In a
   * struct, that `}` is the one of the struct.
   */
  private strayFieldsEnd(from: number): number {
    if (this.structs > 0) return -1;
    let depth = 0;
    for (let k = from; k < this.t.length; k++) {
      const { text } = this.t[k];
      if (text === '{' || text === '[') depth++;
      else if (text === '}' || text === ']') {
        if (depth === 0) return text === '}' ? k : -1;
        depth--;
      }
    }
    return -1;
  }

  private parseArray(): KvArrayValue {
    this.i++; // consume '['
    const items: KvArrayItem[] = [];
    let trailingComments: KvTriviaNode[] = [];
    /** The comments before a `,` that follows no value. */
    let strayComments: KvTriviaNode[] = [];
    let unclosed = true;

    while (this.i < this.t.length) {
      const itemStart = this.i;
      const leading = [...strayComments, ...this.collectTrivia()];
      if (this.i >= this.t.length) {
        trailingComments = leading;
        break;
      }
      const cur = this.t[this.i];
      if (cur.text === ']') {
        this.i++;
        trailingComments = leading;
        unclosed = false;
        break;
      }
      if (cur.text === ';') {
        // Recover missing ']' before ';'
        trailingComments = leading;
        break;
      }
      if (cur.text === ',') {
        // Stray/duplicate comma
        this.i++;
        strayComments = leading;
        continue;
      }

      let val: KvValueNode;
      if (this.matchAssignmentAt(this.i)) {
        const end = this.strayFieldsEnd(this.i);
        if (end < 0) {
          // Recover missing ']' before the next assignment, which keeps its comments
          this.i = itemStart;
          trailingComments = strayComments;
          break;
        }
        // Fields without their '{' stay as they are written
        val = { kind: 'rawExpr', fields: true, text: lf(this.src.slice(cur.start, this.t[end].end)) };
        this.i = end + 1;
      } else {
        val = this.parseValue(true);
      }
      const pairComments = this.pairComments.splice(0);
      items.push({ value: val, leadingComments: leading, trailingComments: [...pairComments, ...this.consumeSeparator(',').comments] });
      strayComments = [];
    }

    return { kind: 'array', items, trailingComments, unclosed };
  }

  private parseStruct(): KvStructValue {
    this.i++; // consume '{'
    const members: KvStructMember[] = [];
    let trailingComments: KvTriviaNode[] = [];
    let unclosed = true;

    while (this.i < this.t.length) {
      const leading = this.collectTrivia();
      if (this.i >= this.t.length) {
        trailingComments = leading;
        break;
      }
      const cur = this.t[this.i];
      if (cur.text === '}') {
        this.i++;
        trailingComments = leading;
        unclosed = false;
        break;
      }
      if (cur.text === ']') {
        // Recover missing '}' before enclosing ']'
        trailingComments = leading;
        break;
      }

      const match = this.matchAssignmentAt(this.i);
      if (match) {
        members.push({ kind: 'field', ...this.parseAssigned(match, false), leadingComments: leading });
      } else {
        members.push({ kind: 'malformed', text: this.readMalformed(true), leadingComments: leading, nlBefore: cur.nlBefore });
      }
    }

    return { kind: 'struct', members, trailingComments, unclosed };
  }
}

// ---------------------------------------------------------------------------
// Embedded SQL String Formatting (.hdbview query / .hdbsequence reset_by)
// ---------------------------------------------------------------------------

function unescapeKvString(inner: string): string {
  let out = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch !== '\\' || i + 1 >= inner.length) {
      out += ch;
      continue;
    }
    const nx = inner[i + 1];
    switch (nx) {
      case '"':
        out += '"';
        i++;
        break;
      case "'":
        out += "'";
        i++;
        break;
      case '\\':
        out += '\\';
        i++;
        break;
      case 'n':
        out += '\n';
        i++;
        break;
      case 'r':
        out += '\r';
        i++;
        break;
      case 't':
        out += '\t';
        i++;
        break;
      case 'b':
        out += '\b';
        i++;
        break;
      case 'f':
        out += '\f';
        i++;
        break;
      case '/':
        out += '/';
        i++;
        break;
      default:
        out += ch;
        break;
    }
  }
  return out;
}

function escapeKvString(sql: string): string {
  return sql.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function formatEmbeddedSqlLiteral(
  rawLiteral: string,
  prefixLength: number,
  level: number,
  o: ResolvedFormatterOptions,
  editor: EditorOptions
): string | null {
  if (rawLiteral.length < 2 || !rawLiteral.startsWith('"') || !rawLiteral.endsWith('"')) {
    return null;
  }
  // Avoid touching unclosed or trivially empty string literals
  const inner = rawLiteral.slice(1, -1);
  const unescaped = unescapeKvString(inner);
  if (unescaped.trim() === '') return '""';

  try {
    const sqlOpts: ResolvedFormatterOptions = {
      ...o,
      trailingSemicolon: 'remove',
      insertFinalNewline: false,
      endOfLine: 'lf',
      eol: '\n',
    };
    const sql0 = format(unescaped, sqlOpts, { ...editor, eol: '\n' }, { initialLevel: 0 });
    if (!sql0) return '""';
    const esc0 = escapeKvString(sql0);
    const singleLineLen = prefixLength + esc0.length + 2; // `<prefix>"..."`
    if (!esc0.includes('\n') && (o.maxLineLength === 0 || singleLineLen <= o.maxLineLength)) {
      return `"${esc0}"`;
    }
    const sqlIndented = format(
      unescaped,
      sqlOpts,
      { ...editor, eol: '\n' },
      { initialLevel: level + 1 }
    );
    const escMulti = escapeKvString(sqlIndented);
    return `"\n${escMulti}\n${indentStr(level, o)}"`;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

class KvRenderer {
  private readonly o: ResolvedFormatterOptions;
  private readonly editor: EditorOptions;
  private readonly out: string[] = [];

  constructor(o: ResolvedFormatterOptions, editor: EditorOptions) {
    this.o = o;
    this.editor = editor;
  }

  private emitBlanks(count: number): void {
    if (this.out.length === 0) return;
    for (let k = 0; k < count; k++) this.out.push('');
  }

  private emitTrivia(trivia: readonly KvTriviaNode[], level: number): void {
    for (const tr of trivia) {
      this.emitBlanks(clampBlankLines(tr.nlBefore, this.o));
      if (tr.kind === 'raw') {
        this.out.push(...tr.text.replace(/\r\n?/g, '\n').split('\n'));
      } else {
        this.out.push(...renderCommentLines(tr.text, tr.isLine, level, this.o));
      }
    }
  }

  /** Writes `comments` behind the last line, up to a `//` comment or one on a line of its own; the rest below it. */
  private pushTrailing(lines: string[], comments: readonly KvCommentNode[], level: number): void {
    let sameLine = true;
    for (const c of comments) {
      if (sameLine && c.nlBefore === 0) {
        const [first, ...rest] = normalizeCommentText(c.text, c.isLine, this.o).split('\n');
        lines[lines.length - 1] += ' ' + first;
        lines.push(...rest);
        sameLine = !c.isLine;
      } else {
        lines.push(...renderCommentLines(c.text, c.isLine, level, this.o));
        sameLine = false;
      }
    }
  }

  /** The lines before the value of an assignment, with the comments in front of it. The value goes on the last one. */
  private assignmentHead(node: KvAssignmentNode | KvStructField, level: number): string[] {
    const lines = [indentStr(level, this.o) + node.keyPath.join('.') + ' ='];
    let sameLine = true;
    for (const c of node.valueComments) {
      const [first, ...rest] = normalizeCommentText(c.text, c.isLine, this.o).split('\n');
      if (sameLine) lines[lines.length - 1] += ' ' + first;
      else lines.push(indentStr(level + 1, this.o) + first);
      lines.push(...rest);
      sameLine = !c.isLine;
    }
    const brackets = node.value.kind === 'array' || node.value.kind === 'struct';
    if (sameLine) lines[lines.length - 1] += ' ';
    else lines.push(indentStr(brackets ? level : level + 1, this.o));
    return lines;
  }

  renderDocument(doc: KvDocument): string {
    for (const item of doc.items) {
      if (item.kind === 'comment') {
        this.emitBlanks(clampBlankLines(item.nlBefore, this.o));
        this.out.push(...renderCommentLines(item.text, item.isLine, 0, this.o));
      } else if (item.kind === 'raw') {
        this.emitBlanks(clampBlankLines(item.nlBefore, this.o));
        this.out.push(...item.text.replace(/\r\n?/g, '\n').split('\n'));
      } else if (item.kind === 'malformed') {
        this.emitTrivia(item.leadingComments, 0);
        this.emitBlanks(clampBlankLines(item.nlBefore, this.o));
        this.out.push(...item.text.replace(/\r\n?/g, '\n').split('\n'));
      } else {
        this.emitTrivia(item.leadingComments, 0);
        this.emitBlanks(clampBlankLines(item.nlBefore, this.o));
        this.renderAssignment(item, 0);
      }
    }
    return finalizeDocument(this.out, this.o);
  }

  private renderAssignment(node: KvAssignmentNode, level: number): void {
    const key = node.keyPath.join('.');
    const head = this.assignmentHead(node, level);
    const prefixLength = head[head.length - 1].length;

    if (level === 0 && (key === 'query' || key === 'reset_by') && node.value.kind === 'string') {
      const formattedSql = formatEmbeddedSqlLiteral(node.value.raw, prefixLength, level, this.o, this.editor);
      if (formattedSql !== null) {
        this.out.push(...this.assignmentLines(head, formattedSql.split('\n'), node, level));
        return;
      }
    }

    const forceMultiStruct = level === 0 && key === 'import';
    const valLines = this.renderValue(node.value, level, prefixLength, forceMultiStruct);
    this.out.push(...this.assignmentLines(head, valLines, node, level));
  }

  /** The lines of an assignment whose value is `valLines`, with its `;` and its trailing comments. */
  private assignmentLines(
    head: readonly string[],
    valLines: readonly string[],
    node: KvAssignmentNode | KvStructField,
    level: number
  ): string[] {
    const lines = [...head.slice(0, -1), head[head.length - 1] + valLines[0], ...valLines.slice(1)];
    const { value, hasSemi } = node;
    let semi = ';';
    if (value.kind === 'raw' || ((value.kind === 'array' || value.kind === 'struct') && value.unclosed)) {
      // A list or struct that is being typed gets no `;` of its own, and a written one stays outside a comment
      if (!hasSemi) semi = '';
      else {
        const last = kvTokenize(lines.join('\n')).pop();
        if (last && isTrivia(last) && last.type !== 'blockComment') lines.push(indentStr(level, this.o));
      }
    }
    lines[lines.length - 1] += semi;
    this.pushTrailing(lines, node.trailingComments, level);
    return lines;
  }

  private renderValue(
    val: KvValueNode,
    level: number,
    inlinePrefixLen: number,
    forceMultiStruct: boolean
  ): string[] {
    switch (val.kind) {
      case 'string':
        return [val.raw.replace(/\r\n?/g, '\n')];
      case 'number':
        return [val.raw];
      case 'ident':
        return [val.text];
      case 'raw':
        return val.text.split('\n');
      case 'rawExpr':
        return val.fields ? val.text.split('\n') : [val.text];
      case 'pair': {
        const k = this.renderValue(val.key, level, inlinePrefixLen, false)[0];
        const [first, ...rest] = this.renderValue(val.value, level, inlinePrefixLen, false);
        return [`${k} : ${first}`, ...rest];
      }
      case 'array':
        return this.renderArray(val, level, inlinePrefixLen, forceMultiStruct);
      case 'struct':
        return this.renderStruct(val, level, inlinePrefixLen, forceMultiStruct);
    }
  }

  private canRenderInlineScalar(v: KvValueNode): boolean {
    return (
      v.kind === 'string' ||
      v.kind === 'number' ||
      v.kind === 'ident' ||
      (v.kind === 'pair' && this.canRenderInlineScalar(v.value)) ||
      (v.kind === 'rawExpr' && !v.fields)
    );
  }

  private renderArray(
    arr: KvArrayValue,
    level: number,
    inlinePrefixLen: number,
    forceMultiStruct: boolean
  ): string[] {
    if (arr.items.length === 0 && arr.trailingComments.length === 0) {
      return [arr.unclosed ? '[' : '[]'];
    }

    const hasComments =
      arr.trailingComments.length > 0 ||
      arr.items.some((it) => it.leadingComments.length > 0 || it.trailingComments.length > 0);
    const hasStruct = arr.items.some((it) => it.value.kind === 'struct');
    const allScalars = arr.items.every((it) => this.canRenderInlineScalar(it.value));

    if (!arr.unclosed && !hasComments && !hasStruct && allScalars) {
      const rendered = arr.items.map(
        (it) => this.renderValue(it.value, level, 0, false)[0]
      );
      const hasPairs = arr.items.some((it) => it.value.kind === 'pair');
      const inner = rendered.join(', ');
      const single = hasPairs ? `[ ${inner} ]` : `[${inner}]`;
      if (
        !single.includes('\n') &&
        (this.o.maxLineLength === 0 || inlinePrefixLen + single.length + 1 <= this.o.maxLineLength)
      ) {
        return [single];
      }
    }

    const lines: string[] = ['['];
    const itemIndent = indentStr(level + 1, this.o);
    for (let idx = 0; idx < arr.items.length; idx++) {
      const it = arr.items[idx];
      const comma = idx < arr.items.length - 1 ? ',' : '';
      for (const tr of it.leadingComments) {
        if (tr.kind === 'raw') {
          lines.push(...tr.text.replace(/\r\n?/g, '\n').split('\n'));
        } else {
          lines.push(...renderCommentLines(tr.text, tr.isLine, level + 1, this.o));
        }
      }
      const itemLines = this.renderValue(
        it.value,
        level + 1,
        itemIndent.length,
        forceMultiStruct
      );
      lines.push(itemIndent + itemLines[0], ...itemLines.slice(1));
      lines[lines.length - 1] += comma;
      this.pushTrailing(lines, it.trailingComments, level + 1);
    }
    for (const tr of arr.trailingComments) {
      if (tr.kind === 'raw') {
        lines.push(...tr.text.replace(/\r\n?/g, '\n').split('\n'));
      } else {
        lines.push(...renderCommentLines(tr.text, tr.isLine, level + 1, this.o));
      }
    }
    if (!arr.unclosed) lines.push(indentStr(level, this.o) + ']');
    return lines;
  }

  private renderStruct(
    st: KvStructValue,
    level: number,
    inlinePrefixLen: number,
    forceMulti: boolean
  ): string[] {
    if (st.members.length === 0 && st.trailingComments.length === 0) {
      return [st.unclosed ? '{' : '{}'];
    }

    const hasCommentsOrMalformed =
      st.trailingComments.length > 0 ||
      st.members.some(
        (m) =>
          m.kind === 'malformed' ||
          m.leadingComments.length > 0 ||
          m.trailingComments.length > 0
      );

    if (!forceMulti && !st.unclosed && !hasCommentsOrMalformed) {
      const parts: string[] = [];
      let allSingle = true;
      for (const m of st.members) {
        if (m.kind !== 'field') {
          allSingle = false;
          break;
        }
        const head = this.assignmentHead(m, 0);
        const vLines = this.renderValue(m.value, level + 1, 0, false);
        if (m.value.kind === 'raw' || head.length > 1 || vLines.length > 1 || vLines[0].includes('\n')) {
          allSingle = false;
          break;
        }
        parts.push(`${head[0]}${vLines[0]};`);
      }
      if (allSingle) {
        const single = `{ ${parts.join(' ')} }`;
        if (
          this.o.maxLineLength === 0 ||
          inlinePrefixLen + single.length + 1 <= this.o.maxLineLength
        ) {
          return [single];
        }
      }
    }

    const lines: string[] = ['{'];
    const fieldIndent = indentStr(level + 1, this.o);
    for (const m of st.members) {
      for (const tr of m.leadingComments) {
        if (tr.kind === 'raw') {
          lines.push(...tr.text.replace(/\r\n?/g, '\n').split('\n'));
        } else {
          lines.push(...renderCommentLines(tr.text, tr.isLine, level + 1, this.o));
        }
      }
      if (m.kind === 'malformed') {
        lines.push(...(fieldIndent + lf(m.text)).split('\n'));
        continue;
      }
      const head = this.assignmentHead(m, level + 1);
      const vLines = this.renderValue(m.value, level + 1, head[head.length - 1].length, false);
      lines.push(...this.assignmentLines(head, vLines, m, level + 1));
    }
    for (const tr of st.trailingComments) {
      if (tr.kind === 'raw') {
        lines.push(...tr.text.replace(/\r\n?/g, '\n').split('\n'));
      } else {
        lines.push(...renderCommentLines(tr.text, tr.isLine, level + 1, this.o));
      }
    }
    if (!st.unclosed) lines.push(indentStr(level, this.o) + '}');
    return lines;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Parse an XS Classic key-value design-time artifact into its tolerant AST.
 */
export function parseClassicKv(text: string): KvDocument {
  const tokens = kvTokenize(text);
  if (tokens.length === 0) return { kind: 'document', items: [] };
  return new KvParser(tokens, text).parseDocument();
}

/**
 * Format an XS Classic key-value design-time artifact
 * (`.hdbtable`, `.hdbstructure`, `.hdbview`, `.hdbsequence`, `.hdbschema`, `.hdbti`).
 */
export function formatClassicKv(
  text: string,
  userOptions: PartialFormatterOptions | ResolvedFormatterOptions = {},
  editor: EditorOptions = {}
): string {
  const o =
    'listCtx' in userOptions && userOptions.listCtx instanceof Set
      ? userOptions
      : resolveOptions(userOptions, editor);
  const tokens = kvTokenize(text);
  if (tokens.length === 0) return '';
  const ast = new KvParser(tokens, text).parseDocument();
  return new KvRenderer(o, editor).renderDocument(ast);
}
