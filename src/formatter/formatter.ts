import { isUnclosed, tokenize, Token } from './tokenizer';
import * as K from './keywords';
import {
  CaseMode,
  EditorOptions,
  EmbeddedQueryLayout,
  ListContext,
  PartialFormatterOptions,
  ResolvedFormatterOptions,
  resolveOptions,
} from './options';
import {
  BEGIN_MODS,
  DATETIME_FIELDS,
  END_SUFFIXES,
  HDI_FIRST,
  HEADER_WORDS,
  JOIN_PHRASE,
  JOIN_STARTERS,
  NON_VALUE,
  OBJ_TYPES,
  STMT_VERBS,
} from './keywords';
import { libraryMembers } from './library-members';
import { indexFrom } from './token-search';
import { lineWidth, wrapLine, type WrapToken } from './wrap';

// ---------------------------------------------------------------------------
// types & interfaces
// ---------------------------------------------------------------------------

export interface FormatExtraOptions {
  fragment?: boolean;
  initialLevel?: number;
}

export type WordClass = 'ident' | 'keyword' | 'function' | 'type';
export type OperatorKind = 'binary' | 'unary' | null;

interface BaseLayoutToken {
  t: string;
  srcSp: boolean;
  /** Part of the token before it (`lib:rowcount`, `:"v"`): no space between them. */
  glued?: boolean;
  sp?: boolean;
  cls?: WordClass;
  up?: string;
  op?: OperatorKind;
  forceSpace?: boolean;
  comment?: boolean;
  multi?: boolean;
  noBreak?: boolean;
  /** `CASE`, `WHEN`, `THEN`, `ELSE` or `END` of a `CASE` expression. */
  caseExpr?: boolean;
  /** Clause keyword or option word of a `HIERARCHY*( ... )` call. */
  hier?: boolean;
  /** A `(` or the `CASE` of an expression: what the lines inside it are placed from. */
  opener?: Opener;
}

/**
 * A `(` or the `CASE` of an expression. The layout places the lines inside it from the base of its line. When the
 * wrap moves it to a continuation line, they move with it (`sql-formatting.md` §4.6).
 */
interface Opener {
  /** The level its closer is laid out at, relative to the base of its line: 1 for a `CASE` on a clause line (§6.4). */
  rise: number;
  /** Set by the render pass: the levels that the lines inside it move by. */
  shift: number;
  /** Set by the render pass for a `(`: the level of a continuation line inside it (§4.6). */
  inside: number;
  /** A line goes on inside it after a comment (`Line.continues`), so `inside` is needed. */
  continued?: boolean;
  /** The `(` of a list that has one item (§4.4), or none. */
  single?: boolean;
}

export interface LayoutWordToken extends BaseLayoutToken {
  k: 'word';
  cls: WordClass;
  up: string;
}

export interface LayoutOpToken extends BaseLayoutToken {
  k: 'op';
  op: OperatorKind;
}

export interface LayoutCommentToken extends BaseLayoutToken {
  k: 'comment';
  comment: true;
  multi: boolean;
}

export interface LayoutSimpleToken extends BaseLayoutToken {
  k: 'number' | 'string' | 'qident' | 'var' | 'sysvar' | 'param' | 'punct' | 'other';
  /** The `:<member>` of a library. */
  member?: boolean;
}

export type LayoutToken =
  | LayoutWordToken
  | LayoutOpToken
  | LayoutCommentToken
  | LayoutSimpleToken;

export type LineKind = 'code' | 'comment' | 'raw';
export type FrameType = 'stmt' | 'sub' | 'list' | 'plain' | 'hier';
export type ClauseKind =
  | 'select'
  | 'from'
  | 'where'
  | 'group'
  | 'order'
  | 'having'
  | 'limit'
  | 'into'
  | 'values'
  | 'set'
  | 'using'
  | 'with'
  | 'on'
  | 'join'
  | 'update'
  | null;

interface ListContainer {
  line: Line;
  idx: number;
  broken: boolean;
  itemLevel: number;
  ctx: ListContext;
  /** The lines after this one follow a `CASE` that is laid out from `itemLevel` already (§6.4). */
  settledAfter: Line | null;
  /** That `CASE`. */
  settledBy: Opener | null;
}

type StatementKind =
  | 'select'
  | 'insert'
  | 'update'
  | 'delete'
  | 'merge'
  | 'create'
  | 'declare'
  | 'assign'
  | 'cond'
  | 'casehdr'
  | 'end'
  | 'other';

interface StatementState {
  kind: StatementKind;
  count: number;
  first: string;
  /** Token index of the first word. */
  start: number;
  /** Token index where a compound statement may open: `start`, or after a handler header and annotations (§6.2). */
  bodyStart: number;
  alterSystem: boolean;
  /** `GRANT`, `REVOKE` and `CREATE AUDIT POLICY`: no word is a clause keyword (§6.3). */
  noClauses: boolean;
  createKind: string | null;
  hdiRoot: boolean;
  paramsSeen: boolean;
  colsSeen: boolean;
  insColsSeen: boolean;
  /**
   * `[CREATE] STRUCTURED FILTER` `[HDI]` `[CLOUD]` (sql-sqlscript.md §6): `header` up to `FOR SELECT`, `clauses`
   * while `ON` / `ESCAPE` / `LIKE` / `NOT LIKE` start lines, `condition` after `WHERE` / `CONDITION PROVIDER`.
   */
  filter: 'header' | 'clauses' | 'condition' | null;
  /** The last token is the `END` of an `SQL FUNCTION` block outside parentheses: the query may go on after it (§8.3). */
  afterSqlFunction: boolean;
  /** Set by the `END` of a `BEGIN` block: where the statement after this one starts. */
  resume: Indent | null;
  /** The last label of the statement (§6.2). */
  label: Label | null;
}

/** `l: BEGIN`, `l: IF`: the name (`Layout.labelName`), and the token indexes of the `:` and the token after it. */
interface Label {
  name: string;
  colon: number;
  word: number;
}

/** A level, and the extra spaces after it (`embeddedQueryLayout: aligned`). */
interface Indent {
  level: number;
  pad: number;
}

type BlockKind = 'begin' | 'if' | 'while' | 'for' | 'loop' | 'casestmt' | 'caseexpr';

interface BlockState {
  kind: BlockKind;
  /** The level of the opener's line. For `BEGIN` it can be deeper than the statement (`FROM SQL FUNCTION`, §6.2). */
  level: number;
  /** `BEGIN`: the pad of its line. */
  pad?: number;
  /** `BEGIN`: the indent of the statement that holds the block. */
  outer?: Indent;
  frame: Frame | null;
  /** The `CASE` of an expression or a `CASE JOIN`. */
  opener?: Opener;
  /** `caseexpr`: the block of a `CASE JOIN`, whose branches hold tables and conditions (§4.3). */
  join?: boolean;
  hdrOpen?: boolean;
  hdiRoot?: boolean;
  /** `BEGIN` or a loop: the name of its label (`Layout.labelName`). */
  label?: string;
  /** `BEGIN` of an `SQL FUNCTION`: the statement around it and its frames, which go on after the `END` (§6.2). */
  around?: { stmt: StatementState; frames: Frame[] };
}

type LastEndState = 'start' | 'stmtEnd' | 'blockOpen';

class Line {
  level: number;
  toks: LayoutToken[];
  blank: number;
  kind: LineKind;
  hang: boolean;
  raw: string | null;
  /** Extra spaces after the level indent (`embeddedQueryLayout: aligned`). */
  pad: number;
  /** Nested content and wrapped continuations are relative to `level + baseShift` (`hanging` prefix line). */
  baseShift: number;
  /** Pad of wrapped continuation lines, when it differs from `pad` (`aligned` prefix line). */
  contPad: number | null;
  /** Rendered onto the end of the previous line, unindented: a routine body after `BEGIN` or `END` after it (§9.1). */
  glue: boolean;
  /** The `(` or `CASE` that the line is inside of, or that its first token closes. */
  readonly opener: Opener | null;
  /** The line goes on inside the `(` of `opener` after a comment: it is placed as a continuation line there (§4.6). */
  continues = false;

  constructor(level: number, pad = 0, opener: Opener | null = null) {
    this.level = level;
    this.toks = [];
    this.blank = 0;
    this.kind = 'code'; // code | comment | raw
    this.hang = false; // starts with a leading comma
    this.raw = null;
    this.pad = pad;
    this.baseShift = 0;
    this.contPad = null;
    this.glue = false;
    this.opener = opener;
  }

  get base(): number {
    return this.level + this.baseShift;
  }

  /** The line up to token `end`. */
  head(end: number): Line {
    const head = new Line(this.level, this.pad, this.opener);
    head.toks = this.toks.slice(0, end);
    head.hang = this.hang;
    head.baseShift = this.baseShift;
    head.contPad = this.contPad;
    head.continues = this.continues;
    return head;
  }
}

class Frame {
  type: FrameType;
  level: number;
  lineLevel: number;
  closeLevel: number;
  clause: ClauseKind;
  hasSelect: boolean;
  cont: ListContainer | null;
  between: number;
  afterSetOp: boolean;
  hierClause: string;
  /** `SQL FUNCTION` was read in this frame: the next `BEGIN` in it opens its block (§6.2). */
  sqlFunction = false;
  /** The index of the `JOIN`, or of the `CASE` of a `CASE JOIN`, after the last join cardinality (§4.3). */
  joinAt = -1;
  /** Extra spaces for every line created in this frame (`embeddedQueryLayout: aligned`). */
  pad: number;
  /** The `(` of the frame. */
  readonly opener: Opener | null;

  constructor(type: FrameType, level: number, closeLevel?: number, pad = 0, opener: Opener | null = null) {
    this.type = type; // stmt | sub | list | plain
    this.level = level; // indent of clause-start lines
    this.lineLevel = level; // indent of the next line created in this frame
    this.closeLevel = closeLevel === undefined ? level : closeLevel;
    this.clause = null;
    this.hasSelect = false;
    this.cont = null; // active "one item per line" list container
    this.between = 0;
    this.afterSetOp = false;
    this.hierClause = ''; // current clause keyword of a `hier` frame
    this.pad = pad;
    this.opener = opener;
  }
}

// ---------------------------------------------------------------------------
// layout pass
// ---------------------------------------------------------------------------

class Layout {
  private readonly t: readonly Token[];
  /** The library, the `:` and the member of each library member (sql-sqlscript.md §4.1b). */
  private readonly memberParts = new Set<Token>();
  private readonly o: ResolvedFormatterOptions;
  private readonly fragment: boolean;
  private level: number;
  /** Extra spaces of every line of the innermost block: its `BEGIN` is in an `aligned` query. */
  private pad = 0;
  private readonly lines: Line[];
  private cur: Line | null;
  private nextLevel: number | null;
  /** The opener of the next line, when its first token closes one that is no longer open by then. */
  private nextOpener: Opener | null = null;
  private nextBlank: number;
  private readonly blocks: BlockState[];
  private frames: Frame[];
  private stmt: StatementState | null;
  private atStmtStart: boolean;
  private pendingHdiBody: boolean;
  private afterHeaderAs: boolean;
  /** Between `AS` and the body `BEGIN` of a routine that declares variables / cursors there. */
  private inHeaderDecls: boolean;
  private lastEnd: LastEndState;
  private lastTok: LayoutToken | null;
  private prevCode: LayoutToken | null;
  /** The next line goes onto the end of the routine body before it (`... x = 1; END`, §9.1). */
  private glueNext = false;
  /** `classifyWords`: the layout token made for each source word, by its start offset. */
  words: Map<number, LayoutWordToken> | null = null;

  constructor(tokens: readonly Token[], o: ResolvedFormatterOptions, extra: FormatExtraOptions) {
    this.t = tokens;
    const code = tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
    for (const { library, colon, member } of libraryMembers(code).values()) {
      this.memberParts.add(code[library]);
      this.memberParts.add(code[colon]);
      this.memberParts.add(code[member]);
    }
    this.o = o;
    this.fragment = !!extra.fragment;
    this.level = extra.initialLevel || 0;
    this.lines = [];
    this.cur = null;
    this.nextLevel = null;
    this.nextBlank = 0;
    this.blocks = [];
    this.frames = [];
    this.stmt = null;
    this.atStmtStart = true;
    this.pendingHdiBody = false;
    this.afterHeaderAs = false;
    this.inHeaderDecls = false;
    this.lastEnd = 'start'; // start | stmtEnd | blockOpen
    this.lastTok = null;
    this.prevCode = null;
  }

  // ---- small helpers ------------------------------------------------------

  top(): Frame | null {
    return this.frames[this.frames.length - 1] || null;
  }

  nextCode(i: number): Token | null {
    for (let j = i + 1; j < this.t.length; j++) {
      const ty = this.t[j].type;
      if (ty !== 'lineComment' && ty !== 'blockComment') return this.t[j];
    }
    return null;
  }

  /** The index of the next code token after `i`. */
  nextCodeAt(i: number): number {
    let j = i + 1;
    while (this.t[j]?.type === 'lineComment' || this.t[j]?.type === 'blockComment') j++;
    return j;
  }

  prevSrc(i: number): Token | null {
    for (let j = i - 1; j >= 0; j--) {
      const ty = this.t[j].type;
      if (ty !== 'lineComment' && ty !== 'blockComment') return this.t[j];
    }
    return null;
  }

  upOf(tok: Token | null): string {
    return tok && tok.type === 'word' ? tok.text.toUpperCase() : '';
  }

  breakLine(level?: number, opener: Opener | null = null): void {
    if (this.cur && this.cur.toks.length) this.cur = null;
    if (level !== undefined) this.nextLevel = level;
    this.nextOpener = opener;
  }

  /**
   * The index of the `JOIN`, or of the `CASE` of a `CASE JOIN`, after the join cardinality
   * `<side> TO <side>` at `i`; `-1` when no complete one is there: `MANY`, `ONE` and `EXACT` may be names
   * (`FROM one JOIN many m`). The `JOIN` of an association filter (`t:a[b > 1 USING ONE TO MANY JOIN]`) joins nothing.
   */
  cardinalityEnd(i: number): number {
    let j = i;
    const eat = (word: string): boolean => {
      if (this.upOf(this.t[j] ?? null) !== word) return false;
      j = this.nextCodeAt(j);
      return true;
    };
    const side = (): boolean => (eat('EXACT') ? eat('ONE') : eat('MANY') || eat('ONE'));
    if (!side() || !eat('TO') || !side()) return -1;
    const up = this.upOf(this.t[j] ?? null);
    const next = this.nextCode(j);
    return (up === 'JOIN' && next?.text !== ']') || (up === 'CASE' && this.upOf(next) === 'JOIN') ? j : -1;
  }

  /** The innermost `(` or `CASE` expression that is open. */
  openerHere(): Opener | null {
    const f = this.top();
    const b = this.blocks[this.blocks.length - 1];
    return (b && b.kind === 'caseexpr' && b.frame === f && b.opener) || (f ? f.opener : null);
  }

  /** The `(` around the innermost `SQL FUNCTION` block, if any: the lines of the block move with it. */
  blockOpener(): Opener | null {
    for (let k = this.blocks.length - 1; k >= 0; k--) {
      const { around } = this.blocks[k];
      if (around) return around.frames[around.frames.length - 1].opener;
    }
    return null;
  }

  /** The level of a `BEGIN` that starts a line in `f`: the clause level, in parentheses without a query one level in. */
  beginLevel(f: Frame): number {
    return f.type === 'plain' || f.type === 'list' ? f.closeLevel + 1 : f.level;
  }

  /** A new line for the next token: at `nextLevel`, or where the innermost frame goes on. */
  openLine(): Line {
    const f = this.top();
    const opener = this.nextOpener ?? this.openerHere();
    const line = new Line(this.nextLevel ?? (f ? f.lineLevel : this.level), f ? f.pad : this.pad, opener);
    line.continues = this.nextLevel === null && f?.type === 'plain' && opener !== null && opener === f.opener;
    if (line.continues) opener!.continued = true;
    return line;
  }

  // ---- token conversion & spacing ----------------------------------------

  caseOf(text: string, mode: CaseMode): string {
    return mode === 'upper' ? text.toUpperCase() : mode === 'lower' ? text.toLowerCase() : text;
  }

  valueLike(p: LayoutToken | null): boolean {
    if (!p) return false;
    if (p.k === 'number' || p.k === 'string' || p.k === 'qident' || p.k === 'var' || p.k === 'sysvar' || p.k === 'param') return true;
    if (p.t === ')' || p.t === ']') return true;
    if (p.k === 'word') return !NON_VALUE.has(p.up);
    return false;
  }

  /** The word at `i`; `isName`: it is a name, whatever keyword it looks like. */
  mkWord(tok: Token, i: number, isName = false): LayoutWordToken {
    const up = tok.text.toUpperCase();
    const prevT = this.prevSrc(i);
    const nextT = this.nextCode(i);
    // a `;` that `trailingSemicolon: add` put before the word separates it from the dot
    const afterDot = prevT?.text === '.' && this.prevCode?.t !== ';';
    const dotAdj = afterDot || (nextT && nextT.text === '.');
    let cls: WordClass = 'ident';
    if (!dotAdj && !isName) {
      const nextParen = !!nextT && nextT.text === '(';
      const isF = K.FUNCTIONS.has(up);
      const isT = K.TYPES.has(up);
      let typeCtx = false;
      if (isT && isF) {
        typeCtx = !!prevT && ((prevT.type === 'word' && (!K.KEYWORDS.has(prevT.text.toUpperCase()) || prevT.text.toUpperCase() === 'AS')) || prevT.type === 'qident');
      }
      if (DATETIME_FIELDS.has(up) && nextT && nextT.text.toUpperCase() === 'FROM') cls = 'keyword';
      else if (isF && nextParen && !typeCtx) cls = 'function';
      else if (isT) cls = 'type';
      else if (K.KEYWORDS.has(up)) cls = 'keyword';
      // the routine language (`LANGUAGE RLANG`, `LANGUAGE R`); `R` elsewhere is a name (§7.1)
      else if (K.KNOWN_LANGUAGES.has(up) && prevT && prevT.type === 'word' && prevT.text.toUpperCase() === 'LANGUAGE') cls = 'keyword';
    }
    if (cls === 'ident' && !dotAdj && !isName && this.stmt) {
      const st = this.stmt;
      if (st.alterSystem && (up === 'SYSTEM' || K.SYSTEM_WORDS.has(up))) cls = 'keyword';
      else if (st.count <= 6 && (STMT_VERBS.has(st.first) || st.hdiRoot) && K.STATEMENT_NOUNS.has(up)) cls = 'keyword';
      else if ((st.first === 'GRANT' || st.first === 'REVOKE') && K.PRIVILEGE_WORDS.has(up) && this.inPrivilegePlace(st, i)) cls = 'keyword';
      else if (K.HEADER_ONLY_WORDS.has(up) && this.inHeaderOnly(i, up)) cls = 'keyword';
      else if (st.filter && up === 'PROVIDER' && prevT && prevT.text.toUpperCase() === 'CONDITION') cls = 'keyword';
    }
    const mode = cls === 'keyword' ? this.o.keywordCase : cls === 'function' ? this.o.functionCase : cls === 'type' ? this.o.dataTypeCase : this.o.identifierCase;
    const word: LayoutWordToken = { t: this.caseOf(tok.text, mode), k: 'word', cls, up, srcSp: tok.wsBefore };
    this.words?.set(tok.start, word);
    return word;
  }

  /** Whether the word at `i` is the `HEADER` or the `INVALID` of `AS HEADER ONLY [ON INVALID]` in a routine header (§7.1). */
  inHeaderOnly(i: number, up: string): boolean {
    if (this.blocks.length > 0 || this.frames.length !== 1 || this.frames[0].hasSelect) return false;
    let j = i;
    for (const word of up === 'HEADER' ? ['AS'] : ['ON', 'ONLY', 'HEADER', 'AS']) {
      do j--; while (this.t[j]?.type === 'lineComment' || this.t[j]?.type === 'blockComment');
      if (this.upOf(this.t[j] ?? null) !== word) return false;
    }
    return up !== 'HEADER' || this.upOf(this.nextCode(i)) === 'ONLY';
  }

  /**
   * The word at `i` of a `GRANT` / `REVOKE` statement stands where privilege words are keywords (§6.3): in the
   * privilege list, as the object kind after `ON` (another name follows it), `GRANTED` after the grantees, and after
   * `WITH`. The object, the grantees and the grantor after `GRANTED BY` are names.
   */
  inPrivilegePlace(st: StatementState, i: number): boolean {
    let place: 'list' | 'on' | 'grantee' | 'grantor' | 'tail' = 'list';
    let depth = 0;
    for (let j = st.start + 1; j < i; j++) {
      const t = this.t[j];
      if (t.text === '(') depth++;
      else if (t.text === ')') depth--;
      if (t.type !== 'word' || depth > 0) continue;
      const w = t.text.toUpperCase();
      if (w === 'ON' && place === 'list') place = 'on';
      else if ((w === 'TO' || w === 'FROM') && place !== 'tail') place = 'grantee';
      else if (w === 'WITH' && place === 'grantee') place = 'tail';
      else if (w === 'GRANTED' && place === 'grantee') place = 'grantor';
    }
    if (place === 'list' || place === 'tail') return true;
    if (place === 'grantee') return this.t[i].text.toUpperCase() === 'GRANTED';
    if (place === 'grantor') return false;
    const nx = this.nextCode(i);
    return !!nx && (nx.type === 'word' || nx.type === 'qident') && !['TO', 'FROM'].includes(nx.text.toUpperCase());
  }

  mkTok(tok: Token, i: number): LayoutToken {
    const o = this.o;
    switch (tok.type) {
      case 'word':
        return this.mkWord(tok, i, this.memberParts.has(tok));
      case 'number':
        return { t: tok.text, k: 'number', srcSp: tok.wsBefore };
      case 'string': {
        let s = tok.text;
        if (s[0] !== "'") s = s[0].toUpperCase() + s.slice(1);
        return { t: s, k: 'string', srcSp: tok.wsBefore };
      }
      case 'qident': {
        const inner = tok.text.slice(1, -1);
        const prevT = this.prevSrc(i);
        const nextT = this.nextCode(i);
        const dotAdj = (prevT && prevT.text === '.') || (nextT && nextT.text === '.');
        if (o.identifierQuotes === 'removeUnnecessary' && !isUnclosed(tok) && /^[A-Z_][A-Z0-9_]*$/.test(inner) && !K.PROTECTED.has(inner) && !dotAdj) {
          return { t: this.caseOf(inner, o.identifierCase), k: 'word', cls: 'ident', up: inner, srcSp: tok.wsBefore };
        }
        return { t: tok.text, k: 'qident', srcSp: tok.wsBefore, glued: this.t[i - 1]?.text === ':' && this.t[i - 1].end === tok.start };
      }
      case 'var':
        return { t: ':' + this.caseOf(tok.text.slice(1), o.identifierCase), k: 'var', srcSp: tok.wsBefore, glued: this.afterLibrary(i), member: this.memberParts.has(tok) };
      case 'sysvar':
        return { t: '::' + this.caseOf(tok.text.slice(2), o.keywordCase), k: 'sysvar', srcSp: tok.wsBefore };
      case 'param':
        return { t: '?', k: 'param', srcSp: tok.wsBefore };
      case 'op': {
        let t = tok.text;
        if (t === '<>' && o.notEqualOperator === '!=') t = '!=';
        else if (t === '!=' && o.notEqualOperator === '<>') t = '<>';
        const tk: LayoutOpToken = { t, k: 'op', op: 'binary', srcSp: tok.wsBefore };
        if (t === '+' || t === '-') {
          if (!this.valueLike(this.prevCode)) tk.op = 'unary';
        } else if (t === '*') {
          if (!this.valueLike(this.prevCode)) tk.op = null; // wildcard
        }
        return tk;
      }
      case 'punct': {
        const member = tok.text === ':' ? this.nextCode(i) : null;
        // `lib : v` as `lib: v`; `lib :"v"` keeps its blank, as `lib :v` does
        const glued = member?.type === 'qident' && member.start === tok.end ? this.afterLibrary(i) : this.memberParts.has(tok) && !this.lastTok?.comment;
        return { t: tok.text, k: 'punct', srcSp: tok.wsBefore, glued };
      }
      default:
        return { t: tok.text, k: 'other', srcSp: tok.wsBefore };
    }
  }

  /** The token at `i` stands right after a name, as the `:<member>` of a library does (`lib:rowcount`, `lib:"f"(1)`). */
  afterLibrary(i: number): boolean {
    const prev = this.t[i - 1];
    const name = this.prevCode;
    return prev?.end === this.t[i].start && (name?.k === 'qident' || (name?.k === 'word' && name.cls === 'ident'));
  }

  space(a: LayoutToken | null, b: LayoutToken): boolean {
    const o = this.o;
    if (!a || b.glued) return false;
    if (b.t === ';' || b.t === ',') return false;
    if (a.t === ',') return o.spaceAfterComma;
    if (a.k === 'punct' && (a.t === '.' || a.t === '..')) return false;
    if (b.k === 'punct' && (b.t === '.' || b.t === '..')) return false;
    if (a.t === '(' || a.t === '[') {
      if (b.t === ')' || b.t === ']') return false;
      return a.t === '(' && o.spacesInsideParentheses;
    }
    if (b.t === ')' || b.t === ']') return b.t === ')' && o.spacesInsideParentheses;
    if (b.t === '[') return false;
    if (b.t === '(') {
      if (b.forceSpace !== undefined) return b.forceSpace;
      if (a.k === 'word' && a.up === 'HINT') return false;
      if (a.op === 'unary') return false;
      if (a.op === 'binary') return o.spacesAroundOperators;
      if (a.k === 'word') {
        if (a.cls === 'function' || a.cls === 'type') return false;
        if (a.cls === 'keyword') return true;
        return b.srcSp;
      }
      if (a.k === 'qident' || (a.k === 'var' && a.member)) return b.srcSp;
      return true;
    }
    if (a.comment || b.comment) return true;
    if (a.op === 'unary') return false;
    if (a.op === 'binary' || b.op === 'binary') {
      if (!o.spacesAroundOperators) {
        // never glue "-" to "-" (would start a comment) or "/" to "*"
        if (a.t.endsWith('-') && b.t.startsWith('-')) return true;
        if (a.t.endsWith('/') && b.t.startsWith('*')) return true;
        return false;
      }
      return true;
    }
    if (a.k === 'other' || b.k === 'other') return b.srcSp;
    return true;
  }

  push(tk: LayoutToken): LayoutToken {
    if (!this.cur) {
      this.cur = this.openLine();
      this.cur.blank = this.nextBlank;
      this.nextBlank = 0;
      this.nextLevel = null;
      this.nextOpener = null;
      if (this.glueNext) {
        this.cur.glue = true;
        this.cur.blank = 0;
        this.glueNext = false;
      }
      this.lines.push(this.cur);
    }
    tk.sp = this.cur.toks.length === 0 ? false : this.space(this.lastTok, tk);
    this.cur.toks.push(tk);
    this.lastTok = tk;
    if (!tk.comment) {
      this.prevCode = tk;
      if (this.stmt) this.stmt.count++;
    }
    return tk;
  }

  emit(tok: Token, i: number): LayoutToken {
    return this.push(this.mkTok(tok, i));
  }

  // ---- blank lines -------------------------------------------------------

  blankFor(srcBlank: number): number {
    const o = this.o;
    if (this.lines.length === 0) return 0;
    const prev = this.lines[this.lines.length - 1];
    if ((prev.kind === 'comment' || prev.kind === 'raw') && srcBlank === 0) return 0; // attached to what follows
    if (this.lastEnd === 'blockOpen' && o.removeBlankLinesAtBlockEdges) return 0;
    const topLevel = this.level === 0 && this.blocks.length === 0;
    const policy = topLevel ? o.blankLinesBetweenTopLevelStatements : o.blankLinesBetweenStatements;
    if (this.lastEnd === 'stmtEnd' && policy >= 0) return policy;
    return Math.min(srcBlank, o.maxConsecutiveBlankLines);
  }

  // ---- statement bookkeeping --------------------------------------------

  stmtKind(tok: Token, up: string, i: number): StatementKind {
    if (tok.type === 'word') {
      switch (up) {
        case 'SELECT': case 'WITH': return 'select';
        case 'INSERT': case 'UPSERT': case 'REPLACE': return 'insert';
        case 'UPDATE': return 'update';
        case 'DELETE': return 'delete';
        case 'MERGE': return 'merge';
        case 'CREATE': case 'PROCEDURE': case 'FUNCTION': case 'VIEW': case 'COLUMN': case 'ROW': case 'TABLE': case 'VIRTUAL': case 'PROJECTION': case 'TYPE': case 'LIBRARY': case 'TRIGGER': return 'create';
        case 'DECLARE': return 'declare';
        default: break;
      }
    }
    if (tok.type === 'punct' && tok.text === '(') return 'select';
    if (tok.type === 'word' || tok.type === 'var') {
      const nx = this.nextCode(i);
      if (nx && (nx.text === '=' || nx.text === ':=')) return 'assign';
    }
    return 'other';
  }

  leaveHeaderDecls(): void {
    if (!this.inHeaderDecls) return;
    this.inHeaderDecls = false;
    this.level = Math.max(0, this.level - 1);
  }

  /**
   * `true` for the first word of a declaration right after a routine header's `AS`: `[DECLARE] <name> [, ...] <type>`
   * or `[DECLARE] CURSOR`, not `BEGIN`, `USING`, `HEADER ONLY`, `BUILTIN` or a misplaced header clause.
   */
  isHeaderDeclStart(tok: Token, i: number, up: string): boolean {
    if (tok.type !== 'word' && tok.type !== 'qident') return false;
    if (up === 'DECLARE' || up === 'CURSOR') return true;
    if (up === 'BEGIN' || up === 'USING' || HEADER_WORDS.has(up) || BEGIN_MODS.has(up)) return false;
    const nx = this.nextCode(i);
    return !!nx && (nx.text === ',' || nx.type === 'qident' || (nx.type === 'word' && !HEADER_WORDS.has(nx.text.toUpperCase())));
  }

  /** The index of the code token after the one at `i`; the number of tokens when there is none. */
  nextIndex(i: number): number {
    let j = i + 1;
    while (j < this.t.length && (this.t[j].type === 'lineComment' || this.t[j].type === 'blockComment')) j++;
    return j;
  }

  /** The index after the annotations `@<name> [( ... )]` at `i`. */
  afterAnnotations(i: number): number {
    let j = i;
    while (this.t[j]?.text === '@') {
      j = this.nextIndex(this.nextIndex(j));
      if (this.t[j]?.text === '(') j = this.afterParens(j);
    }
    return j;
  }

  /** The index after the `)` that closes the `(` at `i`. */
  afterParens(i: number): number {
    let j = i;
    let depth = 0;
    do {
      if (this.t[j].text === '(') depth++;
      else if (this.t[j].text === ')') depth--;
      j = this.nextIndex(j);
    } while (depth > 0 && j < this.t.length);
    return j;
  }

  /**
   * Where a compound statement may open in the statement at `i` (§6.2): after its annotations, and as the action of
   * `DECLARE [EXIT | CONTINUE] HANDLER FOR <condition> [, ...]`, which may have annotations of its own.
   */
  bodyStartOf(i: number): number {
    const start = this.afterAnnotations(i);
    const upAt = (k: number): string => this.upOf(this.t[k] ?? null);
    if (upAt(start) !== 'DECLARE') return start;
    let j = this.nextIndex(start);
    if (upAt(j) === 'EXIT' || upAt(j) === 'CONTINUE') j = this.nextIndex(j);
    if (upAt(j) !== 'HANDLER') return start;
    j = this.nextIndex(j);
    if (upAt(j) !== 'FOR') return start;
    do {
      j = this.nextIndex(j); // the condition
      const code = upAt(j) === 'SQL_ERROR_CODE';
      j = this.nextIndex(j);
      if (code && this.t[j]?.type === 'number') j = this.nextIndex(j);
    } while (this.t[j]?.text === ',');
    return this.afterAnnotations(j);
  }

  /**
   * The label at `i` when a statement starts there: a name, a `:` and the statement. The library of `lib: v = 1` is laid
   * out as one. `"lib":"v"` and `OPEN :"c"` have none.
   */
  labelAt(i: number): Label | null {
    const tok = this.t[i];
    if (tok?.type !== 'qident' && (tok?.type !== 'word' || K.RESERVED.has(tok.text.toUpperCase()))) return null;
    const colon = this.nextIndex(i);
    if (this.t[colon]?.type !== 'punct' || this.t[colon].text !== ':') return null;
    const word = this.nextIndex(colon);
    const labeled = this.t[word];
    if (!labeled || (labeled.type === 'qident' && !labeled.wsBefore)) return null;
    return { name: this.labelName(tok), colon, word };
  }

  /** The index of the statement at `i` after its labels. */
  afterLabels(i: number): number {
    let at = i;
    for (let label = this.labelAt(at); label; label = this.labelAt(at)) at = label.word;
    return at;
  }

  /** The name of a label as SAP HANA compares it: without quotes, or in upper case. */
  labelName(tok: Token): string {
    return tok.type === 'qident' ? tok.text.slice(1, -1).replace(/""/g, '"') : tok.text.toUpperCase();
  }

  /**
   * The name of the label `label` at `i` (§6.2). The label starts the line that its statement would start. Returns `false`
   * where no statement starts.
   */
  label(tok: Token, i: number, label: Label): boolean {
    const f = this.top()!;
    const again = i === this.stmt!.label?.word;
    const atStart = i === this.stmt!.bodyStart || again;
    const up = this.upOf(this.t[this.afterLabels(i)]);
    if (up === 'BEGIN') {
      if (!atStart && this.frames.length > 1 && !f.sqlFunction) return false;
      if (!again && this.beginOnOwnLine()) this.breakLine(this.beginLevel(f));
    } else {
      if (!atStart) return false;
      if (i !== this.stmt!.start && !again && END_SUFFIXES.has(up)) {
        this.breakLine();
        this.beginStatement(tok, i);
        this.nextBlank = 0; // it belongs to the header or the annotations before it
      }
    }
    this.stmt!.label = label;
    this.pushName(tok, i);
    return true;
  }

  pushName(tok: Token, i: number): void {
    this.push(tok.type === 'word' ? this.mkWord(tok, i, true) : this.mkTok(tok, i));
  }

  /** `BEGIN` starts a line (`beginOnNewLine`), except in `DO BEGIN`. */
  beginOnOwnLine(): boolean {
    const anonymous = this.cur && this.cur.toks.length === 1 && this.prevCode && this.prevCode.up === 'DO';
    return this.o.beginOnNewLine && !anonymous;
  }

  beginStatement(tok: Token, i: number): void {
    // a label is laid out as the statement after it
    const first = this.afterLabels(i);
    const up = this.upOf(this.t[first]);
    if (this.inHeaderDecls && this.blocks.length === 0) {
      // The body `BEGIN` ends the declaration section; so does a statement verb (a routine without a body).
      const kind = this.stmtKind(this.t[first], up, first);
      if (up === 'BEGIN' || (kind !== 'other' && kind !== 'declare')) this.leaveHeaderDecls();
    }
    if (this.blocks.length === 0 && up !== 'USING' && up !== 'BEGIN' && !this.inHeaderDecls) {
      this.pendingHdiBody = false;
      this.afterHeaderAs = false;
    }
    const hdiRoot =
      this.blocks.length === 0 &&
      (HDI_FIRST.has(up) || (this.pendingHdiBody && (up === 'USING' || up === 'BEGIN' || this.inHeaderDecls)));
    this.nextBlank = this.blankFor(Math.max(0, tok.nlBefore - 1));
    this.stmt = {
      kind: this.stmtKind(this.t[first], up, first),
      count: 0,
      first: up,
      start: i,
      bodyStart: this.bodyStartOf(i),
      alterSystem: false,
      noClauses: up === 'GRANT' || up === 'REVOKE',
      createKind: null,
      hdiRoot,
      paramsSeen: false,
      colsSeen: false,
      insColsSeen: false,
      filter: null,
      afterSqlFunction: false,
      resume: null,
      label: null,
    };
    this.frames = [new Frame('stmt', this.level, undefined, this.pad, this.blockOpener())];
    this.atStmtStart = false;
    this.nextLevel = this.level;
  }

  endStatement(): void {
    this.breakLine();
    if (this.stmt?.resume) ({ level: this.level, pad: this.pad } = this.stmt.resume);
    this.nextLevel = null;
    this.atStmtStart = true;
    this.stmt = null;
    this.frames = [];
    this.afterHeaderAs = false;
    this.lastEnd = 'stmtEnd';
  }

  endHeader(): void {
    this.breakLine();
    this.nextLevel = null;
    this.atStmtStart = true;
    this.stmt = null;
    this.frames = [];
    this.lastEnd = 'blockOpen';
  }

  syntheticSemi(): void {
    this.push({ t: ';', k: 'punct', srcSp: false });
    this.endStatement();
  }

  /** Whether the statement `st` is, up to the token at `end`, only annotations or a handler header without its action (§8.3). */
  lacksBody(st: StatementState, end: number): boolean {
    if (st.bodyStart === st.start) return false;
    let j = st.bodyStart;
    while (j < end && (this.t[j].type === 'lineComment' || this.t[j].type === 'blockComment' || this.t[j].type === 'raw')) j++;
    return j >= end;
  }

  /**
   * Whether the query goes on with the token at `i`, the first one after the `END` of an `SQL FUNCTION` block (§8.3).
   * A name is an alias, unless it is the target of an assignment.
   */
  continuesQuery(i: number): boolean {
    const tok = this.t[i];
    if (tok.type === 'punct') return tok.text === ',' || tok.text === ')';
    if (tok.type !== 'word' && tok.type !== 'qident') return false;
    let j = this.nextIndex(i);
    const next = this.t[j]?.text;
    const up = this.upOf(tok);
    if (up === 'FOR') {
      // `FOR <name> IN` and `FOR <name> AS <cursor>` are loops; `FOR UPDATE` and `FOR SYSTEM_TIME AS OF` are clauses
      j = this.nextIndex(j);
      const word = this.upOf(this.t[j] ?? null);
      return word !== 'IN' && (word !== 'AS' || this.upOf(this.nextCode(j)) === 'OF');
    }
    if (up === 'WITH') {
      // `WITH <name> [(<columns>)] AS` starts a statement, `WITH HINT (...)` does not
      j = this.nextIndex(j);
      if (this.t[j]?.text === '(') j = this.afterParens(j);
      return this.upOf(this.t[j] ?? null) !== 'AS';
    }
    if (up === 'END' || up === 'ELSE' || up === 'ELSEIF' || up === 'WHEN') return false;
    if (K.SQL_STATEMENT_STARTERS.has(up) || K.SQLSCRIPT_STATEMENT_STARTERS.has(up)) return false;
    return next !== '=' && next !== ':=' && next !== '[';
  }

  /** In "add" mode, terminate an unterminated statement before the END / ELSE / WHEN at `i`. */
  ensureSemi(i: number): boolean {
    const st = this.stmt;
    if (this.o.trailingSemicolon !== 'add' || this.fragment) return false;
    if (this.atStmtStart || !st || st.count === 0) return false;
    if (st.kind === 'casehdr' || st.kind === 'cond' || this.lacksBody(st, i)) return false;
    if (this.lastTok && this.lastTok.t === ';') return false;
    this.syntheticSemi();
    return true;
  }

  // ---- lists -------------------------------------------------------------

  openCont(f: Frame, ctx: ListContext, itemLevel: number): void {
    if (!this.cur) return;
    f.cont = { line: this.cur, idx: this.cur.toks.length, broken: false, itemLevel, ctx, settledAfter: null, settledBy: null };
  }

  splitList(f: Frame, c: ListContainer): void {
    const line = c.line;
    const tail = line.toks.splice(c.idx);
    c.broken = true;
    f.lineLevel = c.itemLevel;
    if (tail.length === 0) {
      if (this.cur === line) { this.cur = null; this.nextLevel = c.itemLevel; }
      return;
    }
    const nl = new Line(c.itemLevel, f.pad, f.opener);
    nl.toks = tail;
    const idx = this.lines.indexOf(line);
    this.lines.splice(idx + 1, 0, nl);
    if (this.cur === line) this.cur = nl;
    c.line = nl;
    c.idx = 0;
    // everything created after the moved tokens was relative to the base of their old line, up to the first `CASE`
    // that is laid out from the item level
    const delta = c.itemLevel - line.base;
    const last = c.settledAfter ? this.lines.indexOf(c.settledAfter) : this.lines.length - 1;
    if (c.settledBy) c.settledBy.rise = Math.max(0, c.settledBy.rise - delta);
    if (delta !== 0) {
      for (let k = idx + 2; k <= last; k++) this.lines[k].level += delta;
      if (this.nextLevel !== null && !c.settledAfter) this.nextLevel += delta;
      const fi = this.frames.indexOf(f);
      for (let k = fi + 1; k < this.frames.length; k++) {
        const g = this.frames[k];
        g.level += delta; g.lineLevel += delta; g.closeLevel += delta;
        if (g.cont) g.cont.itemLevel += delta;
      }
      for (const b of this.blocks) if (b.frame && this.frames.indexOf(b.frame) > fi) b.level += delta;
    }
  }

  commaBreak(tk: LayoutToken, level: number): void {
    if (this.o.commaPosition === 'leading') {
      this.breakLine(level);
      this.push(tk);
      if (this.cur) this.cur.hang = true;
    } else {
      this.push(tk);
      this.breakLine(level);
    }
  }

  comma(): void {
    const f = this.top()!;
    const tk: LayoutSimpleToken = { t: ',', k: 'punct', srcSp: false };
    const c = f.cont;
    const block = this.blocks[this.blocks.length - 1];
    if (block?.join && block.frame === f) this.push(tk); // `RETURN a, b FROM t` of a `CASE JOIN`
    else if (c) {
      if (!c.broken) this.splitList(f, c);
      this.commaBreak(tk, c.itemLevel);
    } else if (f.clause === 'with' && (f.type === 'stmt' || f.type === 'sub')) {
      this.commaBreak(tk, f.level);
    } else {
      this.push(tk);
    }
  }

  // ---- parentheses -------------------------------------------------------

  listContextFor(f: Frame): ListContext | null {
    const st = this.stmt!;
    const p = this.prevCode;
    if (!p) return null;
    const pIdent = (p.k === 'word' && p.cls === 'ident') || p.k === 'qident';
    if (f.type === 'stmt') {
      if (st.kind === 'create' && (st.createKind === 'PROCEDURE' || st.createKind === 'FUNCTION') && !st.paramsSeen && pIdent) {
        st.paramsSeen = true;
        return 'parameters';
      }
      if (st.kind === 'create' && st.createKind === 'TABLE' && !st.colsSeen && pIdent) {
        st.colsSeen = true;
        return 'columnDefinitions';
      }
      if (((st.kind === 'create' && st.createKind === 'VIEW') || st.kind === 'insert') && !st.insColsSeen && pIdent) {
        st.insColsSeen = true;
        return 'insertColumns';
      }
      if (p.k === 'word' && p.up === 'VALUES') return 'values';
    }
    if (p.k === 'word' && p.up === 'TABLE' && (st.kind === 'create' || st.kind === 'declare')) return 'columnDefinitions';
    return null;
  }

  openParen(tok: Token, i: number): void {
    const f = this.top()!;
    const nx = this.nextCode(i);
    const nup = this.upOf(nx);
    const opener: Opener = { rise: 0, shift: 0, inside: 0 };
    const tk: LayoutSimpleToken = { t: '(', k: 'punct', srcSp: tok.wsBefore, opener };

    // `HIERARCHY*(`: one clause per line, one level deeper than the call (sql-sqlscript.md §4.5)
    const p = this.prevCode;
    if (p && p.k === 'word' && p.cls === 'function' && K.HIERARCHY_CLAUSE_FUNCTIONS.has(p.up)) {
      this.push(tk);
      const base = this.cur!.base;
      const hf = new Frame('hier', base + 1, base, f.pad, opener);
      this.frames.push(hf);
      this.breakLine(hf.level);
      return;
    }

    if (nup === 'SELECT' || nup === 'WITH') {
      this.push(tk);
      const base = this.cur!.base;
      const sf = new Frame('sub', base + 1, base, f.pad, opener);
      this.frames.push(sf);
      this.breakLine(sf.level);
      return;
    }

    const ctx = this.listContextFor(f);
    if (ctx && this.o.listCtx.has(ctx)) {
      tk.forceSpace = this.o.spaceBeforeListParenthesis;
      this.push(tk);
      const base = this.cur!.base;
      const lf = new Frame('list', f.level, base, f.pad, opener);
      lf.lineLevel = base + 1;
      this.frames.push(lf);
      this.openCont(lf, ctx, base + 1);
      return;
    }
    if (ctx) tk.forceSpace = this.o.spaceBeforeListParenthesis;
    this.push(tk);
    const base = this.cur!.base;
    const pf = new Frame('plain', f.level, base, f.pad, opener);
    pf.lineLevel = base + 2; // after a comment; the render pass sets the exact level (`Line.continues`)
    this.frames.push(pf);
  }

  closeParen(): void {
    const tk: LayoutSimpleToken = { t: ')', k: 'punct', srcSp: false };
    if (this.frames.length > 1) {
      const f = this.frames.pop()!;
      if (f.type === 'sub' || f.type === 'hier' || (f.type === 'list' && f.cont && f.cont.broken)) this.breakLine(f.closeLevel, f.opener);
      else {
        if (f.type === 'list' && f.opener) f.opener.single = true;
        if (!this.cur) this.breakLine(f.closeLevel, f.opener); // after a comment
      }
    }
    this.push(tk);
  }

  // ---- comments ----------------------------------------------------------

  commentText(text: string, isLine: boolean): string {
    let t = text.replace(/[ \t]+$/, '');
    if (isLine) {
      if (this.o.spaceAfterCommentMarker && /^--[A-Za-z0-9]/.test(t)) t = '-- ' + t.slice(2);
    } else if (/[\r\n]/.test(t)) {
      t = t.replace(/\r\n?/g, '\n');
    }
    return t;
  }

  comment(tok: Token, i: number): void {
    const isLine = tok.type === 'lineComment';
    const standalone = tok.nlBefore > 0 || this.lines.length === 0 || (this.lastTok === null && !this.cur);
    // the line break after an unclosed comment is layout, not text: it would grow with every pass
    const text = this.commentText(isUnclosed(tok) ? tok.text.trimEnd() : tok.text, isLine);
    const tk: LayoutCommentToken = {
      t: text,
      k: 'comment',
      comment: true,
      srcSp: true,
      multi: text.includes('\n'),
    };

    if (standalone) {
      if (this.cur && this.cur.toks.length) this.breakLine();
      let line: Line;
      if (this.atStmtStart) {
        this.nextBlank = this.blankFor(Math.max(0, tok.nlBefore - 1));
        line = new Line(this.level, this.pad, this.blockOpener());
        this.nextLevel = null;
        this.nextOpener = null;
      } else {
        // the comment is at the indent of the next line, which keeps its level (§8.1)
        const f = this.top();
        const next = this.upOf(this.nextCode(i));
        if (f?.clause === 'with' && f.type !== 'plain' && next === 'SELECT') this.nextLevel = f.level;
        const begins = next === 'BEGIN' || this.upOf(this.t[this.afterLabels(this.nextCodeAt(i))] ?? null) === 'BEGIN';
        if (f && begins && (this.frames.length === 1 || f.sqlFunction) && this.o.beginOnNewLine) this.nextLevel = this.beginLevel(f);
        line = this.openLine();
      }
      line.kind = 'comment';
      line.blank = this.nextBlank;
      this.nextBlank = 0;
      this.lines.push(line);
      tk.sp = false;
      line.toks.push(tk);
      this.cur = null;
      return;
    }

    // trailing comment
    if (this.cur && this.cur.hang && this.cur.toks.length === 1 && this.lines.length > 1) {
      // "a -- note" followed by ", b": keep the note on the line of "a"
      const prev = this.lines[this.lines.indexOf(this.cur) - 1];
      if (prev && prev.kind === 'code') {
        tk.sp = true;
        prev.toks.push(tk);
        return;
      }
    }
    if (!this.cur) {
      const last = this.lines[this.lines.length - 1];
      if (last && last.kind !== 'raw') {
        tk.sp = true;
        last.toks.push(tk);
        for (const f of this.frames) {
          if (f.cont && f.cont.line === last && f.cont.idx === last.toks.length - 1) f.cont.idx++;
        }
      } else {
        this.push(tk);
      }
    } else {
      tk.sp = true;
      this.cur.toks.push(tk);
      for (const f of this.frames) {
        if (f.cont && f.cont.line === this.cur && f.cont.idx === this.cur.toks.length - 1) f.cont.idx++;
      }
    }
    if (isLine) this.breakLine();
  }

  /** A `hanasql-format off` region or a routine body in another language (§9, §9.1), copied verbatim. */
  raw(tok: Token, i: number): void {
    if (this.cur && this.cur.toks.length) this.breakLine();
    if (this.atStmtStart) this.nextBlank = this.blankFor(Math.max(0, tok.nlBefore - 1));
    const line = new Line(0);
    line.kind = 'raw';
    line.raw = tok.text;
    // a body that starts on the line of its `BEGIN` stays there, an `END` on the body's last line stays there
    const body = tok.type === 'foreignBody';
    line.glue = body && tok.nlBefore === 0 && this.lines.length > 0;
    line.blank = line.glue ? 0 : this.nextBlank;
    this.nextBlank = 0;
    this.lines.push(line);
    this.cur = null;
    this.nextLevel = null;
    const next = this.t[i + 1];
    this.glueNext = body && !!next && next.nlBefore === 0;
  }

  // ---- main loop ---------------------------------------------------------

  run(): Line[] {
    for (let i = 0; i < this.t.length; i++) {
      const tok = this.t[i];
      if (tok.type === 'lineComment' || tok.type === 'blockComment') { this.comment(tok, i); continue; }
      if (tok.type === 'raw' || tok.type === 'foreignBody') { this.raw(tok, i); continue; }
      i += this.code(tok, i);
    }
    this.finish();
    return this.lines;
  }

  code(tok: Token, i: number): number {
    const isSemi = tok.type === 'punct' && tok.text === ';';

    // "END IF" etc. without semicolon followed by something else
    if (this.stmt && this.stmt.kind === 'end' && !isSemi && this.o.trailingSemicolon === 'add' && !this.fragment && this.stmt.count > 0) {
      this.syntheticSemi();
    }
    if (this.stmt?.afterSqlFunction) {
      this.stmt.afterSqlFunction = false;
      if (!isSemi && this.o.trailingSemicolon === 'add' && !this.fragment && !this.continuesQuery(i)) this.syntheticSemi();
    }

    if (this.atStmtStart) {
      if (isSemi && this.lines.length) {
        // empty statement ";;" -> drop duplicate
        const last = this.lines[this.lines.length - 1];
        const lt = last.toks[last.toks.length - 1];
        if (lt && lt.t === ';' && last.kind === 'code') return 0;
      }
      this.beginStatement(tok, i);
    }

    if (isSemi) {
      while (this.frames.length > 1) this.frames.pop();
      this.push({ t: ';', k: 'punct', srcSp: false });
      this.endStatement();
      return 0;
    }

    if (tok.type === 'punct') {
      switch (tok.text) {
        case '(': this.openParen(tok, i); return 0;
        case ')': this.closeParen(); return 0;
        case ',': this.comma(); return 0;
        default: break;
      }
    }

    const label = this.labelAt(i);
    if (label && this.label(tok, i, label)) return 0;
    if (i === this.stmt?.label?.colon) {
      this.push({ t: ':', k: 'punct', srcSp: false, glued: !this.lastTok?.comment });
      // the statement goes on as without the two tokens
      if (this.upOf(this.nextCode(i)) !== 'BEGIN') this.stmt.count -= 2;
      return 0;
    }

    if (tok.type === 'word') {
      const st = this.stmt!;
      // the words that end a block with `END <word>` are those that open one
      if (i === st.bodyStart && i !== st.start && END_SUFFIXES.has(tok.text.toUpperCase())) {
        this.breakLine();
        this.beginStatement(tok, i);
        this.nextBlank = 0; // it belongs to the header or the annotations before it
      }
      return this.word(tok, i);
    }

    this.emit(tok, i);
    return 0;
  }

  // ---- words: blocks, clauses, headers ----------------------------------

  word(tok: Token, i: number): number {
    const o = this.o;
    const f = this.top()!;
    const st = this.stmt!;
    const up = tok.text.toUpperCase();
    const nx = this.nextCode(i);
    const nup = this.upOf(nx);
    const pup = this.prevCode && this.prevCode.k === 'word' ? this.prevCode.up : '';
    const clauseFrame = f.type === 'stmt' || f.type === 'sub';
    const stmtLevel = f.type === 'stmt' && this.frames.length === 1;
    const topBlock = this.blocks[this.blocks.length - 1] || null;

    if (up === 'SYSTEM' && st.first === 'ALTER' && st.count === 1) st.alterSystem = true;
    if (up === 'AUDIT' && nup === 'POLICY' && st.first === 'CREATE' && st.count === 1) st.noClauses = true;
    if (st.kind === 'create' && !st.createKind && OBJ_TYPES.has(up)) st.createKind = up;
    if (up === 'FILTER' && pup === 'STRUCTURED' && st.count <= 2 && this.blocks.length === 0) st.filter = 'header';

    if (up === 'FUNCTION' && pup === 'SQL') f.sqlFunction = true;

    // BETWEEN a AND b: that AND is not a logical operator
    if (up === 'BETWEEN') { f.between++; return this.plain(tok, i); }

    switch (up) {
      case 'BEGIN':
        if (stmtLevel || f.sqlFunction) return this.doBegin(tok, i);
        break;

      case 'END':
        return this.doEnd(tok, i);

      case 'IF':
        if (stmtLevel && st.count === 0) {
          this.blocks.push({ kind: 'if', level: this.level, hdrOpen: true, frame: f, label: st.label?.name });
          st.kind = 'cond';
        }
        break;

      case 'WHILE':
      case 'FOR':
        if (stmtLevel && st.count === 0) {
          this.blocks.push({ kind: up === 'WHILE' ? 'while' : 'for', level: this.level, hdrOpen: true, frame: f, label: st.label?.name });
          st.kind = 'cond';
        }
        break;

      case 'LOOP':
        if (stmtLevel && st.count === 0) {
          this.blocks.push({ kind: 'loop', level: this.level, frame: f, label: st.label?.name });
          return this.bodyHeaderEnd(tok, i, this.level + 1);
        }
        break;

      case 'DO':
        if (stmtLevel && topBlock && topBlock.hdrOpen && (topBlock.kind === 'while' || topBlock.kind === 'for')) {
          topBlock.hdrOpen = false;
          return this.bodyHeaderEnd(tok, i, topBlock.level + 1);
        }
        break;

      case 'CASE':
        if (nup === 'JOIN') return this.caseJoin(tok, i, f, st, clauseFrame && JOIN_PHRASE.has(pup));
        // `CASE SENSITIVE IDENTITY` of an identity provider
        if (/^(?:IN)?SENSITIVE$/.test(nup) && this.upOf(this.nextCode(this.nextCodeAt(i))) === 'IDENTITY') break;
        if (stmtLevel && st.count === 0) {
          this.blocks.push({ kind: 'casestmt', level: this.level, hdrOpen: true, frame: f });
          st.kind = 'casehdr';
        } else {
          const opener: Opener = { rise: 0, shift: 0, inside: 0 };
          const level = this.caseLevel(f, st, opener);
          Object.assign(this.emit(tok, i), { opener, caseExpr: true });
          this.blocks.push({ kind: 'caseexpr', level, frame: f, opener });
          return 0;
        }
        break;

      case 'WHEN': {
        if (st.kind === 'merge' && clauseFrame && stmtLevel && topBlock?.kind !== 'caseexpr') {
          this.breakLine(f.level);
          f.lineLevel = f.level + 1;
          break;
        }
        if (topBlock && topBlock.kind === 'casestmt' && stmtLevel) {
          if (st.kind === 'casehdr') this.lastEnd = 'blockOpen'; // the first `WHEN` follows a header (§8.2)
          this.ensureSemiAndRestart(tok, i);
          const nf = this.top()!;
          this.nextBlank = this.blankFor(Math.max(0, tok.nlBefore - 1));
          this.level = topBlock.level + 1;
          nf.level = this.level;
          nf.pad = this.pad;
          nf.lineLevel = this.level + 1;
          this.breakLine(this.level);
          topBlock.hdrOpen = true;
          break;
        }
        if (topBlock && topBlock.kind === 'caseexpr') return this.caseBranch(tok, i, topBlock);
        break;
      }

      case 'THEN':
        if (stmtLevel && topBlock && topBlock.hdrOpen && (topBlock.kind === 'if' || topBlock.kind === 'casestmt')) {
          topBlock.hdrOpen = false;
          return this.bodyHeaderEnd(tok, i, topBlock.level + (topBlock.kind === 'if' ? 1 : 2));
        }
        if (topBlock && topBlock.kind === 'caseexpr') {
          this.emit(tok, i).caseExpr = true;
          return 0;
        }
        break;

      case 'ELSEIF':
        if (stmtLevel && topBlock && topBlock.kind === 'if') {
          this.ensureSemiAndRestart(tok, i);
          const nf = this.top()!;
          this.nextBlank = this.blankFor(Math.max(0, tok.nlBefore - 1));
          this.level = topBlock.level;
          nf.level = this.level;
          nf.pad = this.pad;
          nf.lineLevel = this.level + 1;
          this.breakLine(this.level);
          topBlock.hdrOpen = true;
          this.stmt!.kind = 'cond';
        }
        break;

      case 'ELSE':
        if (stmtLevel && topBlock && (topBlock.kind === 'if' || topBlock.kind === 'casestmt') && !topBlock.hdrOpen) {
          this.ensureSemiAndRestart(tok, i);
          const nf = this.top()!;
          this.nextBlank = this.blankFor(Math.max(0, tok.nlBefore - 1));
          this.level = topBlock.level + (topBlock.kind === 'if' ? 0 : 1);
          nf.level = this.level;
          nf.pad = this.pad;
          this.breakLine(this.level);
          return this.bodyHeaderEnd(tok, i, this.level + 1);
        }
        if (topBlock && topBlock.kind === 'caseexpr') return this.caseBranch(tok, i, topBlock);
        break;

      default:
        break;
    }

    if (f.type === 'hier') return this.hierarchyWord(tok, i, up, pup, f);

    // ---- statement header of CREATE / HDI PROCEDURE / FUNCTION / LIBRARY ---
    if (stmtLevel && this.blocks.length === 0 && this.afterHeaderAs && up === 'USING') {
      const keepHdiRoot = st.hdiRoot;
      this.afterHeaderAs = false;
      if (this.cur && this.cur.toks.length) this.breakLine(f.level);
      this.beginStatement(tok, i);
      this.stmt!.hdiRoot = keepHdiRoot;
      return this.plain(tok, i);
    }
    // `AS HEADER ONLY [ON INVALID]`: no declaration follows (§6.1)
    if (this.afterHeaderAs && up === 'HEADER' && nup === 'ONLY') this.afterHeaderAs = false;
    // `AS lv_n INTEGER; CURSOR c FOR ...; BEGIN`: declarations between `AS` and `BEGIN` start on their own line,
    // laid out like `USING` there.
    if (stmtLevel && this.blocks.length === 0 && this.afterHeaderAs && st.kind === 'create' &&
        (st.createKind === 'PROCEDURE' || st.createKind === 'FUNCTION') && this.isHeaderDeclStart(tok, i, up)) {
      const keepHdiRoot = st.hdiRoot;
      this.afterHeaderAs = false;
      if (this.cur && this.cur.toks.length) this.breakLine(f.level);
      // One level in, with the in-block blank-line policy: the section belongs to the routine.
      this.inHeaderDecls = true;
      this.level++;
      this.beginStatement(tok, i);
      this.stmt!.hdiRoot = keepHdiRoot;
      return this.plain(tok, i);
    }
    if (
      stmtLevel &&
      this.blocks.length === 0 &&
      st.kind === 'create' &&
      up === 'AS' &&
      st.count > 0 &&
      (st.createKind === 'PROCEDURE' || st.createKind === 'FUNCTION' || st.createKind === 'LIBRARY' || st.createKind === 'TRIGGER') &&
      this.prevCode &&
      this.prevCode.t !== '('
    ) {
      this.afterHeaderAs = true;
      if (st.hdiRoot) this.pendingHdiBody = true;
    }
    if (stmtLevel && o.procedureHeaderOnSeparateLines && st.kind === 'create' && (st.createKind === 'PROCEDURE' || st.createKind === 'FUNCTION' || st.createKind === 'LIBRARY') && HEADER_WORDS.has(up) && st.count > 0) {
      const ok =
        up === 'DEFAULT' ? nup === 'SCHEMA' :
        up === 'SQL' ? nup === 'SECURITY' && pup !== 'READS' && pup !== 'MODIFIES' :
        up === 'READS' || up === 'MODIFIES' ? true :
        true;
      if (ok && this.prevCode && this.prevCode.t !== '(') {
        this.breakLine(f.level);
        return this.plain(tok, i);
      }
    }

    // ---- clause keywords -------------------------------------------------
    if (st.filter && stmtLevel) {
      const r = this.structuredFilterWord(tok, i, up, nup, pup, f, st);
      if (r !== null) return r;
    }
    // In the branches of a `CASE JOIN`, `FROM` and `ON` belong to the branch
    const inCaseJoin = !!topBlock?.join && topBlock.frame === f && (up === 'FROM' || up === 'ON' || pup === 'CASE');
    // `GRANT SELECT, INSERT ...`, `AUDITING ALL SELECT ON ... EXCEPT FOR ...`: privileges and audit actions (§6.3)
    if (clauseFrame && !st.noClauses && !inCaseJoin) {
      const r = this.clauseWord(tok, i, up, nup, pup, f, st);
      if (r !== null) return r;
    }

    // ---- AND / OR --------------------------------------------------------
    if ((up === 'AND' || up === 'OR') && clauseFrame) {
      if (up === 'AND' && f.between > 0) {
        f.between--;
        const tk = this.mkTok(tok, i);
        tk.noBreak = true;
        this.push(tk);
        return 0;
      }
      const inCaseExpr = topBlock && topBlock.kind === 'caseexpr' && topBlock.frame === f;
      if (o.breakLogicalOperators && !inCaseExpr && (f.clause === 'where' || f.clause === 'having' || f.clause === 'on')) {
        if (o.logicalOperatorPosition === 'before') {
          this.breakLine(f.lineLevel);
          this.emit(tok, i);
        } else {
          this.emit(tok, i);
          this.breakLine(f.lineLevel);
        }
        return 0;
      }
    } else if (up === 'AND' && f.between > 0) {
      f.between--;
      const tk = this.mkTok(tok, i);
      tk.noBreak = true;
      this.push(tk);
      return 0;
    }

    return this.plain(tok, i);
  }

  plain(tok: Token, i: number): number {
    this.emit(tok, i);
    return 0;
  }

  /**
   * A word at the top level of a `HIERARCHY*( ... )` call (sql-sqlscript.md §4.5). A clause keyword after the
   * call's `(` or after a complete operand starts a line; clause keywords and option words in their own position
   * are cased as keywords, so `START WHERE depth = 1` keeps `depth` as an identifier.
   */
  hierarchyWord(tok: Token, i: number, up: string, pup: string, f: Frame): number {
    const p = this.prevCode;
    const tk = this.mkWord(tok, i);
    // `START WHERE` and `NO CACHE` are two-word clause keywords
    const phrase = (pup === 'START' && up === 'WHERE') || (pup === 'NO' && up === 'CACHE');
    let keyword = false;
    if (K.HIERARCHY_CLAUSE_STARTERS.has(up) && p && (phrase || p.t === '(' || this.valueLike(p))) {
      keyword = true;
      if (!phrase) {
        this.breakLine(f.level);
        f.hierClause = up;
      }
    } else if (K.HIERARCHY_OPTION_WORDS.has(up) && p && p.hier && pup !== 'SOURCE' && pup !== 'START' && pup !== 'JOIN') {
      keyword = true; // ORPHAN ROOT, CYCLE BREAKUP, LOAD BULK, WITH SUBTOTAL, ...
    } else if ((up === 'UNTIL' || up === 'EXCLUDED') && f.hierClause === 'VALID') {
      keyword = true;
    }
    if (keyword) {
      tk.cls = 'keyword';
      tk.t = this.caseOf(tok.text, this.o.keywordCase);
      tk.hier = true;
    }
    this.push(tk);
    return 0;
  }

  /**
   * The level of the `END` of a `CASE` expression (§6.4): the base of the line that holds the `CASE`, but at least
   * the level at which its clause or block header continues, unless the `CASE` starts the line.
   */
  caseLevel(f: Frame, st: StatementState, opener: Opener, multiline = this.o.caseLayout === 'multiline'): number {
    if (!this.cur) return f.lineLevel;
    const base = this.cur.base;
    if (!multiline) return base;
    let k = this.frames.length - 1;
    while (k > 0 && (this.frames[k].type === 'plain' || this.frames[k].type === 'list')) k--;
    const outer = this.frames[k];
    const header = outer.type === 'hier' || (outer.type === 'stmt' && (st.kind === 'cond' || st.kind === 'casehdr'));
    const level = header ? outer.level + 1 : outer.lineLevel;
    if (level <= base) return base;
    opener.rise = level - base;
    // a list that breaks later moves its first item to this level: the lines of the `CASE` are there already
    for (; k < this.frames.length; k++) {
      const c = this.frames[k].cont;
      if (c && !c.broken && !c.settledAfter) {
        c.settledAfter = this.cur;
        c.settledBy = opener;
      }
    }
    return level;
  }

  /**
   * The `CASE` of a `CASE JOIN` (§4.3), whose branches start lines below the join under every `caseLayout`. In a
   * `FROM` clause the `END` is at the level of the join; `inPhrase`: a join type stands right before the `CASE`.
   */
  caseJoin(tok: Token, i: number, f: Frame, st: StatementState, inPhrase: boolean): number {
    const opener: Opener = { rise: 0, shift: 0, inside: 0 };
    const inFrom = (f.type === 'stmt' || f.type === 'sub') && (f.clause === 'from' || f.clause === 'join' || f.clause === 'on');
    let level: number;
    if (inFrom) {
      const starts = i !== f.joinAt && !(inPhrase && f.clause === 'join');
      if (starts) this.breakLine(f.level);
      f.clause = 'join';
      f.lineLevel = f.level + 1;
      level = starts ? f.level : this.cur?.base ?? f.lineLevel;
    } else level = this.caseLevel(f, st, opener, true);
    Object.assign(this.emit(tok, i), { opener });
    this.blocks.push({ kind: 'caseexpr', join: true, level, frame: f, opener });
    return 0;
  }

  /** The `WHEN` or `ELSE` of a `CASE` expression or a `CASE JOIN`. */
  caseBranch(tok: Token, i: number, block: BlockState): number {
    if (block.join || this.o.caseLayout === 'multiline') this.breakLine(block.level + 1);
    this.emit(tok, i).caseExpr = true;
    return 0;
  }

  ensureSemiAndRestart(tok: Token, i: number): void {
    if (this.ensureSemi(i)) this.beginStatement(tok, i);
  }

  doBegin(tok: Token, i: number): number {
    const f = this.top()!;
    // the statement around an `SQL FUNCTION` is not at its body: it goes on after the `END`
    const around = f.sqlFunction ? { stmt: this.stmt!, frames: this.frames } : undefined;
    if (this.blocks.length === 0 && !around) this.leaveHeaderDecls();
    const label = this.stmt!.label?.word === i ? this.stmt!.label : null;
    // after a comment too, where no line is open; a label starts the line
    if (label ? !this.cur : this.beginOnOwnLine()) this.breakLine(this.beginLevel(f));
    const hdiRoot = !around && (!!this.stmt?.hdiRoot || this.pendingHdiBody);
    if (!around) {
      this.pendingHdiBody = false;
      this.afterHeaderAs = false;
    }
    this.emit(tok, i);
    // the body and the `END` are placed from the line of the `BEGIN`, the next statement from this one (§6.2)
    const { level, pad } = this.cur!;
    const here = { level: this.level, pad: this.pad };
    const outer = around ? here : this.stmt!.resume ?? here;
    this.blocks.push({ kind: 'begin', level, pad, outer, frame: f, hdiRoot, around, label: label?.name });
    f.sqlFunction = false;
    this.level = level;
    this.pad = pad;
    let consumed = 0;
    for (;;) {
      const nx = this.t[i + consumed + 1];
      if (nx && nx.type === 'word' && BEGIN_MODS.has(nx.text.toUpperCase())) {
        consumed++;
        this.emit(nx, i + consumed);
      } else break;
    }
    this.level += 1;
    this.endHeader();
    return consumed;
  }

  /**
   * The word that ends the header of a branch or loop (`THEN`, `ELSE`, `DO`, `LOOP`), with its `SEQUENTIAL EXECUTION`; the
   * body is at `level`. Returns the number of tokens taken after it.
   */
  bodyHeaderEnd(tok: Token, i: number, level: number): number {
    this.emit(tok, i);
    const [a, b] = [this.t[i + 1], this.t[i + 2]];
    const consumed = a && b && this.upOf(a) === 'SEQUENTIAL' && this.upOf(b) === 'EXECUTION' ? 2 : 0;
    for (let k = 1; k <= consumed; k++) this.emit(this.t[i + k], i + k);
    this.level = level;
    this.endHeader();
    return consumed;
  }

  doEnd(tok: Token, i: number): number {
    const topBlock = this.blocks[this.blocks.length - 1] || null;

    if (topBlock && topBlock.kind === 'caseexpr') {
      this.blocks.pop();
      if (topBlock.join || this.o.caseLayout === 'multiline') this.breakLine(topBlock.level, topBlock.opener);
      this.emit(tok, i).caseExpr = true;
      return 0;
    }

    const nx = this.t[i + 1];
    const suffix = !!nx && nx.type === 'word' && END_SUFFIXES.has(nx.text.toUpperCase());

    if (this.frames.length === 1) {
      this.ensureSemiAndRestart(tok, i);
      const nf = this.top()!;
      this.nextBlank = this.o.removeBlankLinesAtBlockEdges ? 0 : this.blankFor(Math.max(0, tok.nlBefore - 1));
      const blk = this.blocks.pop();
      if (blk?.around) {
        this.breakLine(blk.level);
        ({ stmt: this.stmt, frames: this.frames } = blk.around);
        ({ level: this.level, pad: this.pad } = blk.outer!);
        this.stmt.afterSqlFunction = this.frames.length === 1;
        return this.plain(tok, i);
      }
      this.level = blk ? blk.level : Math.max(0, this.level - 1);
      this.pad = blk?.pad ?? this.pad;
      this.stmt!.resume = blk?.outer ?? null;
      nf.level = this.level;
      nf.pad = this.pad;
      nf.lineLevel = this.level + 1;
      this.breakLine(this.level);
      this.stmt!.kind = 'end';
      if (blk && blk.hdiRoot && this.blocks.length === 0) this.stmt!.hdiRoot = true;
      this.emit(tok, i);
      if (suffix) this.emit(nx, i + 1);
      const taken = suffix ? 1 : 0;
      const at = i + 1 + taken;
      const takesLabel = suffix ? !!blk && blk.kind !== 'begin' : blk?.kind === 'begin';
      if (!takesLabel || !this.isEndLabel(at, blk?.label)) return taken;
      this.pushName(this.t[at], at);
      return taken + 1;
    }

    this.emit(tok, i);
    return 0;
  }

  /**
   * The token at `i`, after the `END` of a block or loop with the label `own`, is the end label (§6.2): a name before
   * `;`. A statement verb there is one only when the block has that label (`HANA-SYN-020` *End label*).
   */
  isEndLabel(i: number, own: string | undefined): boolean {
    const tok = this.t[i];
    if ((tok?.type !== 'word' && tok?.type !== 'qident') || this.t[this.nextIndex(i)]?.text !== ';') return false;
    if (this.labelName(tok) === own) return true;
    const up = this.upOf(tok);
    return up !== 'END' && !K.SQL_STATEMENT_STARTERS.has(up) && !K.SQLSCRIPT_STATEMENT_STARTERS.has(up);
  }

  // ---- embedded queries (sql-formatting.md §5.1) -------------------------

  /**
   * Whether the `SELECT` / `WITH` at hand starts the query of `<target> =` / `<target> :=` (at most three code
   * tokens so far) or `RETURN`, outside any parentheses.
   */
  isEmbeddedQueryStart(f: Frame, st: StatementState): boolean {
    if (f.type !== 'stmt' || this.frames.length !== 1 || f.hasSelect || f.clause !== null) return false;
    const p = this.prevCode;
    if (!p) return false;
    if (p.k === 'op' && (p.t === '=' || p.t === ':=')) return st.count <= 3;
    return p.k === 'word' && p.up === 'RETURN' && st.count === 1;
  }

  /** The layout to use: `newLine` when a line comment already ended the prefix line, `hanging` for tabs. */
  embeddedQueryMode(): EmbeddedQueryLayout {
    const onPrefixLine = !!this.cur && this.cur.toks.some((t) => !t.comment);
    if (!onPrefixLine) return 'newLine';
    if (this.o.embeddedQueryLayout === 'aligned' && this.o.useTabs) return 'hanging';
    return this.o.embeddedQueryLayout;
  }

  /** Before `SELECT` / `WITH` is pushed: move the query one level deeper (`hanging`, `newLine`). */
  beforeEmbeddedQuery(f: Frame, mode: EmbeddedQueryLayout): void {
    if (mode === 'aligned') return;
    f.level += 1;
    f.lineLevel = f.level;
    if (mode === 'hanging') this.cur!.baseShift = 1;
    else this.breakLine(f.level);
  }

  /**
   * After `SELECT` / `WITH` is pushed (`aligned`): every later line of the query is padded to the keyword's column.
   * Falls back to `hanging` when the column is past half of `maxLineLength`, or the prefix holds a multi-line comment.
   */
  alignEmbeddedQuery(f: Frame): void {
    const line = this.cur!;
    const toks = line.toks;
    let col = line.level * this.o.indentWidth + line.pad;
    for (let j = 0; j < toks.length - 1; j++) col += (j > 0 && toks[j].sp ? 1 : 0) + toks[j].t.length;
    if (toks[toks.length - 1].sp) col += 1;
    const max = this.o.maxLineLength;
    if (toks.some((t) => t.multi) || (max > 0 && col > Math.floor(max / 2))) {
      f.level += 1;
      line.baseShift = 1;
      return;
    }
    f.pad = col - f.level * this.o.indentWidth;
    line.contPad = f.pad;
  }

  /**
   * `[CREATE] STRUCTURED FILTER <name> FOR SELECT` `[HDI]` `[CLOUD]` (sql-sqlscript.md §6): `FOR SELECT` stays on
   * the header line, and `ON`, `ESCAPE`, `LIKE`, `NOT LIKE`, `WHERE` and `CONDITION PROVIDER` each start a line at
   * the header's level. Inside the `WHERE` condition, `LIKE` and `NOT` are operators again. Returns null for other words.
   */
  structuredFilterWord(tok: Token, i: number, up: string, nup: string, pup: string, f: Frame, st: StatementState): number | null {
    if (st.filter === 'header') {
      if (up !== 'SELECT' || pup !== 'FOR') return null;
      this.push(this.mkTok(tok, i));
      st.filter = 'clauses';
      return 0;
    }
    if (st.filter !== 'clauses' || !K.STRUCTURED_FILTER_CLAUSES.includes(up)) return null;
    // two-word clauses: `NOT LIKE`, `CONDITION PROVIDER`
    const second = up === 'NOT' ? 'LIKE' : up === 'CONDITION' ? 'PROVIDER' : null;
    if (second && nup !== second) return null;
    if (up === 'LIKE' && pup === 'NOT') return null;
    this.breakLine(f.level);
    f.clause = up === 'WHERE' ? 'where' : null;
    f.cont = null;
    this.push(this.mkTok(tok, i));
    let used = 0;
    const nx = this.t[i + 1];
    if (second && nx && nx.type === 'word' && nx.text.toUpperCase() === second) {
      this.emit(nx, i + 1);
      used = 1;
    }
    f.lineLevel = f.level + 1;
    if (up === 'WHERE' || up === 'CONDITION') st.filter = 'condition';
    return used;
  }

  /** Clause keywords. Returns null when the word is not a clause start. */
  clauseWord(tok: Token, i: number, up: string, nup: string, pup: string, f: Frame, st: StatementState): number | null {
    const o = this.o;
    const tk = (): LayoutToken => this.mkTok(tok, i);
    const startClause = (name: ClauseKind, ctx: ListContext | null): number => {
      this.breakLine(f.level);
      f.clause = name;
      f.cont = null;
      this.push(tk());
      f.lineLevel = f.level + 1;
      if (ctx && o.listCtx.has(ctx)) this.openCont(f, ctx, f.level + 1);
      return 0;
    };

    switch (up) {
      case 'SELECT': {
        const embed = this.isEmbeddedQueryStart(f, st) ? this.embeddedQueryMode() : null;
        if (embed) this.beforeEmbeddedQuery(f, embed);
        f.hasSelect = true;
        f.clause = 'select';
        f.cont = null;
        const labeled = st.count === 0 && st.label !== null && this.cur !== null; // `l: SELECT` stays together
        if (embed === null && !labeled) this.breakLine(f.level); // after a comment too, where no line is open
        this.push(tk());
        if (embed === 'aligned') this.alignEmbeddedQuery(f);
        f.lineLevel = f.level + 1;
        if (o.listCtx.has('select')) this.openCont(f, 'select', f.level + 1);
        return 0;
      }

      case 'DISTINCT':
      case 'ALL':
        if (f.clause === 'select' && f.cont && !f.cont.broken && this.cur && f.cont.idx === this.cur.toks.length) {
          this.push(tk());
          f.cont.idx = this.cur.toks.length;
          return 0;
        }
        if (f.afterSetOp) {
          this.push(tk());
          f.afterSetOp = false;
          this.breakLine(f.level);
          return 0;
        }
        return null;

      case 'TOP':
        if (f.clause === 'select' && f.cont && !f.cont.broken && this.cur && f.cont.idx === this.cur.toks.length) {
          this.push(tk());
          const nx = this.t[i + 1];
          let used = 0;
          if (nx && nx.type === 'number') { this.emit(nx, i + 1); used = 1; }
          f.cont.idx = this.cur.toks.length;
          return used;
        }
        return null;

      case 'FROM':
        if (f.hasSelect) return startClause('from', 'from');
        return null;

      case 'WHERE':
        return startClause('where', null);

      case 'GROUP':
        if (nup === 'BY') {
          this.breakLine(f.level);
          f.clause = 'group';
          f.cont = null;
          this.push(tk());
          const by = this.t[i + 1];
          this.emit(by, i + 1);
          f.lineLevel = f.level + 1;
          if (o.listCtx.has('groupBy')) this.openCont(f, 'groupBy', f.level + 1);
          return 1;
        }
        return null;

      case 'ORDER':
        if (nup === 'BY') {
          this.breakLine(f.level);
          f.clause = 'order';
          f.cont = null;
          this.push(tk());
          const by = this.t[i + 1];
          this.emit(by, i + 1);
          f.lineLevel = f.level + 1;
          if (o.listCtx.has('orderBy')) this.openCont(f, 'orderBy', f.level + 1);
          return 1;
        }
        return null;

      case 'HAVING':
        return startClause('having', null);

      case 'LIMIT':
        return startClause('limit', null);

      case 'INTO':
        if (f.hasSelect && f.clause !== 'from' && f.clause !== 'where') return startClause('into', null);
        if (f.hasSelect && (f.clause === 'from' || f.clause === 'where')) return null;
        return null;

      case 'UNION': case 'INTERSECT': case 'EXCEPT': case 'MINUS':
        if (f.hasSelect || (this.cur && this.cur.toks.length)) {
          this.breakLine(f.level);
          this.push(tk());
          f.hasSelect = false;
          f.clause = null;
          f.cont = null;
          if (nup === 'ALL' || nup === 'DISTINCT') f.afterSetOp = true;
          else this.breakLine(f.level);
          return 0;
        }
        return null;

      case 'VALUES':
        if (st.kind === 'insert' && f.type === 'stmt') return startClause('values', null);
        return null;

      case 'SET':
        if (st.kind === 'update' && f.type === 'stmt' && !f.clause) return startClause('set', 'set');
        if (st.kind === 'update' && f.type === 'stmt' && f.clause === 'update') return startClause('set', 'set');
        return null;

      case 'USING':
        if (st.kind === 'merge' && f.type === 'stmt') return startClause('using', null);
        return null;

      case 'WITH':
        if (st.count === 0 && f.type !== 'plain') {
          f.clause = 'with';
          this.push(tk());
          f.lineLevel = f.level + 1;
          return 0;
        }
        if (this.isEmbeddedQueryStart(f, st)) {
          const embed = this.embeddedQueryMode();
          this.beforeEmbeddedQuery(f, embed);
          f.clause = 'with';
          this.push(tk());
          if (embed === 'aligned') this.alignEmbeddedQuery(f);
          f.lineLevel = f.level + 1;
          return 0;
        }
        return null;

      case 'ON':
        if (st.kind === 'merge' && f.type === 'stmt' && f.clause === 'using') {
          this.breakLine(f.level);
          f.clause = 'on';
          this.push(tk());
          f.lineLevel = f.level + 1;
          return 0;
        }
        if (f.clause === 'join' || f.clause === 'from') {
          if (o.joinOnNewLine) {
            this.breakLine(f.level + 1);
            f.lineLevel = f.level + 1;
          }
          f.clause = 'on';
          this.push(tk());
          f.lineLevel = f.level + 1;
          return 0;
        }
        return null;

      default:
        break;
    }

    // joins
    const joinAt = this.cardinalityEnd(i);
    if ((JOIN_STARTERS.has(up) || joinAt >= 0) && (f.clause === 'from' || f.clause === 'join' || f.clause === 'on')) {
      if (i <= f.joinAt) return null; // inside "EXACT ONE TO MANY JOIN"
      if (joinAt >= 0) f.joinAt = joinAt;
      if (JOIN_PHRASE.has(pup) && f.clause === 'join' && this.cur && this.cur.toks.length) return null; // inside "LEFT OUTER JOIN"
      if (up === 'JOIN' && this.nextCode(i)?.text === ']') return null; // `t:a[USING ONE TO MANY JOIN]`
      if ((up === 'LEFT' || up === 'RIGHT') && nup !== 'JOIN' && nup !== 'OUTER' && this.cardinalityEnd(this.nextCodeAt(i)) < 0) return null;
      this.breakLine(f.level);
      f.clause = 'join';
      this.push(tk());
      f.lineLevel = f.level + 1;
      return 0;
    }
    if (up === 'OUTER' && f.clause === 'join') return null;

    return null;
  }

  // ---- end of input ------------------------------------------------------

  finish(): void {
    const o = this.o;
    const st = this.stmt;
    const last = this.t[this.t.length - 1];
    if (!this.fragment && o.trailingSemicolon === 'add' && !isUnclosed(last) && st && !this.atStmtStart && st.count > 0 && this.lastTok && this.lastTok.t !== ';' && !st.hdiRoot && !this.lacksBody(st, this.t.length) && this.frames.length >= 1) {
      this.syntheticSemi();
    }
    if (!this.fragment && o.trailingSemicolon === 'remove') {
      for (let k = this.lines.length - 1; k >= 0; k--) {
        const line = this.lines[k];
        if (line.kind !== 'code') { if (line.kind === 'raw') break; continue; }
        let j = line.toks.length - 1;
        while (j >= 0 && line.toks[j].comment) j--;
        if (j >= 0 && line.toks[j].t === ';') line.toks.splice(j, 1);
        if (line.toks.length === 0) this.lines.splice(k, 1);
        break;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// render pass
// ---------------------------------------------------------------------------

/** What the wrap reads of `t`, the token at `j` of a line. */
function wrapTokenOf(t: LayoutToken, j: number, line: readonly LayoutToken[]): WrapToken {
  const qualified = line[j - 1]?.t === '.' || line[j + 1]?.t === '.';
  return {
    text: t.t,
    space: !!t.sp,
    word: t.k === 'word' && !qualified ? t.up : '',
    names: t.k === 'word' || t.k === 'qident' || t.k === 'var',
    type: t.cls === 'type',
    binary: t.op === 'binary',
    noBreak: !!t.noBreak,
    caseExpr: !!t.caseExpr,
    comment: !!t.comment,
  };
}

function render(lines: readonly Line[], o: ResolvedFormatterOptions): string[] {
  const unit = o.useTabs ? '\t' : ' '.repeat(o.indentWidth);
  const indentOf = (level: number): string => unit.repeat(Math.max(0, level));
  const widthOf = (level: number): number => Math.max(0, level) * o.indentWidth;
  const out: string[] = [];

  // a line is rendered after the one that holds its opener, so `shift` and `inside` are set by then
  const shiftOf = (line: Line): number =>
    !line.opener ? 0 : line.continues ? line.opener.inside - line.level : line.opener.shift;

  lines.forEach((line, idx) => {
    if (idx > 0) for (let k = 0; k < line.blank; k++) out.push('');

    if (line.kind === 'raw') {
      const parts = (line.raw ?? '').replace(/\r\n?/g, '\n').split('\n');
      if (line.glue && out.length) out[out.length - 1] += parts.shift();
      out.push(...parts);
      return;
    }

    if (line.kind === 'comment') {
      const tk = line.toks[0];
      const ind = indentOf(line.level + shiftOf(line)) + ' '.repeat(line.pad);
      if (!tk.multi) { out.push(ind + tk.t); return; }
      const parts = tk.t.split('\n');
      const rest = parts.slice(1);
      const starred = rest.every((s) => s.trim() === '' || /^\s*\*/.test(s));
      out.push(ind + parts[0]);
      for (const s of rest) out.push(starred ? (s.trim() === '' ? '' : ind + ' ' + s.trim()) : s);
      return;
    }

    const at = out.length;
    renderCode(line);
    if (line.glue && at > 0 && out.length > at) out[at - 1] += out.splice(at, 1)[0].trimStart();
  });

  /**
   * The first list in parentheses with one item, broken like a list with several (§4.4): the line up to its `(`, the
   * item, and the line from its `)` on. `null` when the line holds no such list.
   */
  function breakSingleItem(line: Line): Line[] | null {
    const { toks } = line;
    for (let open = 0; open < toks.length; open++) {
      const { opener } = toks[open];
      if (!opener?.single || toks[open + 1]?.comment) continue;
      let depth = 0;
      const close = indexFrom(toks, open, (t) => (depth += t.t === '(' ? 1 : t.t === ')' ? -1 : 0) === 0);
      if (close <= open + 1) continue; // it ends on another line, or is empty
      const item = new Line(line.base + 1, line.pad, opener);
      item.toks = toks.slice(open + 1, close);
      const rest = new Line(line.base, line.pad, opener);
      rest.toks = toks.slice(close);
      return [line.head(open + 1), item, rest];
    }
    return null;
  }

  function renderCode(line: Line): void {
    const toks = line.toks;
    if (!toks.length) return;
    const shift = shiftOf(line);
    const level = line.level + shift;
    const base = line.base + shift;
    let firstIndent = indentOf(level) + ' '.repeat(line.pad);
    let outdent = 0;
    if (line.hang) {
      if (!o.useTabs && ((o.indentWidth >= 2 && level > 0) || line.pad >= 2)) {
        firstIndent = firstIndent.slice(0, -2);
        outdent = 2;
      }
    }
    const contPad = line.contPad ?? line.pad;
    const max = o.maxLineLength;

    const txt = (j: number, first: boolean): string => (first ? '' : toks[j].sp ? ' ' : '') + toks[j].t;
    const firstColumn = widthOf(level) + line.pad - outdent;
    const wrapToks = max > 0 ? toks.map(wrapTokenOf) : [];
    if (max > 0 && firstColumn + lineWidth(wrapToks) > max) {
      const broken = breakSingleItem(line);
      if (broken) {
        broken.forEach(renderCode);
        return;
      }
    }

    /** The start of a line that `indentAt` read up to, and what is open there: the next call goes on from it. */
    let known: { readonly at: number; readonly line: number; readonly open: readonly number[] } = { at: 0, line: 0, open: [] };
    /** The level of a line that starts at token `next`, after the lines so far (§4.6). */
    const indentAt = (next: number, starts: readonly number[], levels: readonly number[]): number => {
      if (next < known.at) known = { at: 0, line: 0, open: [] };
      let s = known.line;
      const open = known.open.slice(); // for each open parenthesis, the level of the line that holds it
      for (let j = known.at; j < next; j++) {
        if (starts[s + 1] === j) {
          s++;
          known = { at: j, line: s, open: open.slice() };
        }
        if (toks[j].t === '(' || toks[j].t === '[') open.push(levels[s]);
        else if (toks[j].t === ')' || toks[j].t === ']') open.pop();
      }
      return Math.max(base + open.length, open[open.length - 1] ?? base) + 1;
    };
    // what is nested on the first line is relative to the base
    const { starts, indents: levels } = wrapLine(wrapToks, {
      max,
      first: base,
      firstColumn,
      fixed: line.hang ? 1 : 0,
      indentAt,
      columnOf: (l) => widthOf(l) + contPad,
    });
    for (let s = 0; s < starts.length; s++) {
      let text = '';
      for (let j = starts[s]; j < (starts[s + 1] ?? toks.length); j++) {
        text += txt(j, j === starts[s]);
        const { opener } = toks[j];
        // on a continuation line, the closer goes to the indent of that line, and what is inside moves with it
        if (!opener) continue;
        opener.shift = shift + (s === 0 ? 0 : levels[s] - base - opener.rise);
        if (opener.continued) opener.inside = indentAt(j + 1, starts, levels);
      }
      const indent = s === 0 ? firstIndent : indentOf(levels[s]) + ' '.repeat(contPad);
      out.push((indent + text).replace(/\s+$/, ''));
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------

function isResolvedOptions(
  opts: PartialFormatterOptions | ResolvedFormatterOptions
): opts is ResolvedFormatterOptions {
  return 'listCtx' in opts && opts.listCtx instanceof Set;
}

/**
 * The case class (sql-formatting.md §7.1) of every word the formatter cases, by the word's start offset:
 * `keyword`, `function` and `type` follow `keywordCase` / `functionCase` / `dataTypeCase`, `ident` follows
 * `identifierCase`. Words inside `hanasql-format off` regions and all other tokens (`:var`, `::SYSVAR`,
 * quoted identifiers) are left out (style-rules.md §3.3).
 */
export function classifyWords(text: string): Map<number, WordClass> {
  const out = new Map<number, WordClass>();
  const tokens = tokenize(text, { rawForeignBodies: true, macroLines: true });
  if (tokens.length === 0) return out;
  const layout = new Layout(tokens, resolveOptions(), {});
  layout.words = new Map();
  layout.run();
  // read the classes after the run: a HIERARCHY clause word is re-classed after it is made
  for (const [start, word] of layout.words) out.set(start, word.cls);
  return out;
}

export function format(
  text: string,
  userOptions: PartialFormatterOptions | ResolvedFormatterOptions = {},
  editor: EditorOptions = {},
  extra: FormatExtraOptions = {}
): string {
  const o = isResolvedOptions(userOptions) ? userOptions : resolveOptions(userOptions, editor);
  const tokens = tokenize(text, { rawForeignBodies: true, macroLines: true });
  if (tokens.length === 0) return o.insertFinalNewline && !extra.fragment && text.length ? '' : '';
  const lines = new Layout(tokens, o, extra).run();
  const rendered = render(lines, o);
  let result = rendered.join(o.eol);
  if (!extra.fragment) result += o.insertFinalNewline ? o.eol : '';
  return result;
}
