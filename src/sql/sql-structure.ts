/**
 * Folding ranges and selection ranges of SQL and SQLScript `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`, read from the statement
 * walker of the analyzer (blocks, branches, statements) and from the tokens of each statement (clauses, lists,
 * expressions).
 *
 * Spec: `docs/specs/diagnostics/sql-intellisense.md` §17. Pure, no `vscode` import.
 */
import { maskForeignBodies } from '../analyzer/foreign-bodies';
import { isClauseWordColumn } from '../analyzer/clause-columns';
import { SYS_FUNCTIONS } from '../analyzer/function-signatures';
import { JOIN_STARTERS, MERGE_OPERATIONS, RESERVED_OPERANDS, SET_OPERATORS, TYPED_LITERAL_WORDS } from '../analyzer/keyword-sets';
import { endsFrom, isQuery } from '../analyzer/query-shape';
import { isName, up } from '../analyzer/schema-tokens';
import { createClauseHooks } from '../analyzer/sql-clauses';
import { endKindWord, isGeneratedRowEnd, isIdentityCaseAt } from '../analyzer/sql-lexical';
import { isPrivilegeSelect } from '../analyzer/sql-order';
import { checkSqlStatements, isImperativeTarget, withStart, type StatementBlock, type StatementPart } from '../analyzer/sql-statements';
import type { SqlScriptSpan } from '../analyzer/sqlscript-symbols';
import { RESERVED } from '../formatter/keywords';
import { splitMigrationTable } from '../formatter/migration-table';
import { foreignBodySpans, tokenize, type ForeignLanguage, type Token } from '../formatter/tokenizer';

/** A folding range by its first and last line, counted from 0; the lines after `start` up to `end` are hidden. */
export interface SqlFold {
  readonly start: number;
  readonly end: number;
  readonly kind?: 'comment' | 'region';
}

/** The parts that fold; every other part (`other`) is a step of a selection only. */
type PartKind = 'statement' | 'inner' | 'other';
type Emit = (kind: PartKind, a: number, b: number, compound?: boolean) => void;

/** The markers of `language-configuration.json`, on a line comment that starts its line. */
const REGION_START = /^--\s*#?region\b/;
const REGION_END = /^--\s*#?endregion\b/;

/** Languages whose top level is a list of statements. */
const SCRIPT_LANGUAGES: ReadonlySet<string> = new Set(['hanasql', 'sql', 'hdbmigrationtable']);
/** Lines that folding an inner part of a statement (clause, parentheses, `CASE`) has to hide (§17.1). */
const MIN_HIDDEN_INNER = 2;

const JOIN_WORDS: ReadonlySet<string> = new Set([...JOIN_STARTERS, 'OUTER', 'TO']);
const DML_WORDS: ReadonlySet<string> = new Set([...MERGE_OPERATIONS, 'MERGE', 'UPSERT', 'REPLACE']);
const DML_CLAUSES: ReadonlySet<string> = new Set(['FROM', 'SET', 'USING', 'VALUES', 'WHERE', 'WITH']);
const WINDOW_CLAUSES: ReadonlySet<string> = new Set(['ORDER', 'PARTITION', 'ROWS', 'SERIES']);
/** Words between the first word of a clause and its first item. */
const CLAUSE_LEAD: ReadonlySet<string> = new Set(['ALL', 'BY', 'COLLECT', 'DISTINCT', 'INTO']);
const COMPARISONS: ReadonlySet<string> = new Set(['=', '<>', '!=', '<', '>', '<=', '>=', '~=', '^=']);
const PATTERNS: ReadonlySet<string> = new Set(['LIKE', 'ILIKE', 'LIKE_REGEXPR']);
/** Words that take a list or a subquery as a function takes its arguments, though they are reserved. */
const LIST_PREFIXES: ReadonlySet<string> = new Set(['ALL', 'ANY', 'EXISTS', 'SOME']);
/** The left-associative operators below the comparison, from the weakest to the strongest. */
const BINARY_LEVELS: readonly ReadonlySet<string>[] = [new Set(['||']), new Set(['+', '-']), new Set(['*', '/', '%'])];

// ---- tokens --------------------------------------------------------------------------------------------------------

/**
 * The code tokens without the parentheses that have no partner, and the pairs of the others and of `CASE` ... `END`. An
 * open parenthesis ends at the `;` of its statement, so that one missing `)` does not reach the statements after it.
 */
function balance(tokens: readonly Token[]): { readonly code: Token[]; readonly close: ReadonlyMap<number, number>; readonly opener: ReadonlyMap<number, number> } {
  const pairs: [number, number][] = [];
  const dropped = new Set<number>();
  const stack: { readonly at: number; readonly kind: string }[] = [];
  const isParen = (kind: string): boolean => kind === '(' || kind === '[';
  /** Drops the parentheses above `keep`, and the `CASE` words with them. */
  const cut = (keep: number): void => {
    for (const x of stack.splice(keep)) if (isParen(x.kind)) dropped.add(x.at);
  };
  const lastOf = (kinds: readonly string[]): number => {
    for (let k = stack.length - 1; k >= 0; k--) if (kinds.includes(stack[k].kind)) return k;
    return -1;
  };
  tokens.forEach((t, i) => {
    const x = t.text;
    if (x === '(' || x === '[') {
      stack.push({ at: i, kind: x });
    } else if (x === ')' || x === ']') {
      const k = lastOf([x === ')' ? '(' : '[']);
      if (k < 0 || k < lastOf(['BEGIN'])) {
        dropped.add(i);
        return;
      }
      cut(k + 1);
      pairs.push([stack.pop()!.at, i]);
    } else if (x === ';') {
      const from = lastOf(['BEGIN']) + 1;
      const paren = stack.findIndex((s, k) => k >= from && isParen(s.kind));
      if (paren >= 0) cut(paren);
    } else if (t.type === 'word' && tokens[i - 1]?.text !== '.') {
      const w = up(t);
      if (w === 'BEGIN' || (w === 'CASE' && up(tokens[i - 1]) !== 'END' && !isIdentityCaseAt(tokens, i))) {
        stack.push({ at: i, kind: w });
      } else if (w === 'END' && !/^(?:FOR|IF|LOOP|WHILE)$/.test(endKindWord(tokens, i)) && !isGeneratedRowEnd(tokens, i)) {
        const k = lastOf(['BEGIN', 'CASE']);
        if (k < 0) return;
        cut(k + 1);
        const block = stack.pop()!;
        if (block.kind === 'CASE') pairs.push([block.at, i]);
      }
    }
  });
  cut(0);
  const at = new Map<number, number>();
  const code: Token[] = [];
  tokens.forEach((t, i) => {
    if (dropped.has(i)) return;
    at.set(i, code.length);
    code.push(t);
  });
  const close = new Map(pairs.map(([a, b]) => [at.get(a)!, at.get(b)!]));
  return { code, close, opener: new Map([...close].map(([a, b]) => [b, a])) };
}

/** A string, quoted name or block comment that runs to the end of the text because its end is missing. */
function isUnterminated(t: Token | undefined): boolean {
  if (t?.type === 'string' || t?.type === 'qident') return t.text.split(t.text[0]).length % 2 === 0;
  return t?.type === 'blockComment' && (t.text.length < 4 || !t.text.endsWith('*/'));
}

const isComment = (t: Token): boolean => t.type === 'lineComment' || t.type === 'blockComment';
const isRegionMarker = (t: Token): boolean => REGION_START.test(t.text) || REGION_END.test(t.text);

// ---- document ------------------------------------------------------------------------------------------------------

interface Section {
  readonly start: number;
  readonly end: number;
}

export interface SqlStructure {
  readonly comments: readonly Token[];
  readonly code: readonly Token[];
  readonly close: ReadonlyMap<number, number>;
  readonly opener: ReadonlyMap<number, number>;
  /** Blocks, branches and statements, inner ones first. */
  readonly parts: readonly StatementPart[];
  /** Every block, also one whose `END` is missing, inner ones first. */
  readonly blocks: readonly StatementBlock[];
  /** The complete simple statements without their `;`, and the conditions of `IF`, `ELSEIF` and `WHILE`. */
  readonly simple: readonly (readonly [number, number])[];
  readonly conditions: readonly (readonly [number, number])[];
  readonly foreign: ReadonlyArray<{ readonly start: number; readonly end: number; readonly language: ForeignLanguage }>;
  /** The versions and migrations of a `.hdbmigrationtable` file, with their marker line. */
  readonly sections: readonly Section[];
}

/** The statement structure of `text`: what folding, Expand Selection and the block of an `END` (§2.12) read. */
export function readStructure(text: string, languageId: string): SqlStructure {
  const foreign = /\bLANGUAGE\b/i.test(text) ? foreignBodySpans(text) : [];
  let source = foreign.length > 0 ? maskForeignBodies(text) : text;
  const sections: Section[] = [];
  if (languageId === 'hdbmigrationtable') {
    const read = splitMigrationTable(text);
    for (let k = 1; k < read.length; k++) {
      const marker = read[k - 1].bodyEnd;
      sections.push({ start: marker, end: read[k].bodyEnd });
      // the marker line ends the statement before it
      source = `${source.slice(0, marker)};${source.slice(marker + 1, read[k].bodyStart).replace(/[^\r\n]/g, ' ')}${source.slice(read[k].bodyStart)}`;
    }
  }
  const tokens = tokenize(source, { collapseFormatOff: false });
  const { code, close, opener } = balance(tokens.filter((t) => !isComment(t)));
  const parts: StatementPart[] = [];
  const blocks: StatementBlock[] = [];
  const simple: (readonly [number, number])[] = [];
  const conditions: (readonly [number, number])[] = [];
  checkSqlStatements({
    languageId,
    codeTokens: code,
    text,
    baseOffset: 0,
    validateTopLevel: SCRIPT_LANGUAGES.has(languageId),
    isBlocked: () => true,
    diagnostics: [],
    hooks: {
      missingKeyword: createClauseHooks(code, () => undefined, () => false).missingKeyword,
      checkStatement: (start, end) => simple.push([start, end]),
      checkCondition: (start, end) => conditions.push([start, end]),
      onPart: (part) => parts.push(part),
      onBlockEnd: (block) => blocks.push(block),
    },
  });
  // what follows the start of an unterminated string is no code
  const last = isUnterminated(code[code.length - 1]) ? code.length : Infinity;
  const whole = parts.filter((p) => p.end < last);
  // a statement around a block without its `END` has no part
  const complete = new Set(whole.filter((p) => p.kind === 'statement').map((p) => p.start));
  return {
    comments: tokens.filter(isComment),
    code,
    close,
    opener,
    parts: whole,
    blocks,
    simple: simple.filter(([start]) => complete.has(start)),
    conditions,
    foreign,
    sections,
  };
}

// ---- statements ----------------------------------------------------------------------------------------------------

/**
 * Reads the parts inside statements: queries, clauses, lists, parentheses and expressions. `emit` receives each part that
 * `wanted` accepts; the inside of any other part is not read.
 */
class StatementReader {
  private readonly blocks: ReadonlyMap<number, number>;

  constructor(
    private readonly code: readonly Token[],
    private readonly close: ReadonlyMap<number, number>,
    parts: readonly StatementPart[],
    private readonly wanted: (a: number, b: number) => boolean,
    private readonly out: Emit
  ) {
    this.blocks = new Map(parts.filter((p) => p.kind === 'block').map((p) => [p.start, p.end]));
  }

  private word(k: number): string {
    return up(this.code[k]);
  }

  /** Emits the part `[a, b)` when it is wanted; `false` when its inside need not be read. */
  private emit(kind: PartKind, a: number, b: number): boolean {
    if (b <= a || !this.wanted(a, b)) return false;
    this.out(kind, a, b);
    return true;
  }

  /** The index after the token at `k`, or after the parentheses, `CASE` or block that it opens. */
  private next(k: number): number {
    return this.blocks.get(k) ?? (this.close.get(k) ?? k) + 1;
  }

  /** The first index of `[a, b)`, outside parentheses, `CASE` and blocks, where `test` holds, or -1. */
  private find(a: number, b: number, test: (k: number) => boolean): number {
    for (let k = a; k < b; k = this.next(k)) if (test(k)) return k;
    return -1;
  }

  /** `[a, b)` cut before each index where `test` holds. */
  private cut(a: number, b: number, test: (k: number) => boolean): (readonly [number, number])[] {
    const out: (readonly [number, number])[] = [];
    let start = a;
    for (let k = this.next(a); k < b; k = this.next(k)) {
      if (!test(k)) continue;
      out.push([start, k]);
      start = k;
    }
    if (start < b) out.push([start, b]);
    return out;
  }

  private startsQuery(k: number): boolean {
    if (this.code[k - 1]?.text === '.') return false;
    return this.word(k) === 'SELECT' ? !isPrivilegeSelect(this.code, k) : withStart(this.code, k) === 'query';
  }

  /** A simple statement without its `;`. */
  statement(a: number, b: number): void {
    if (b <= a || !this.wanted(a, b)) return;
    const first = this.word(a);
    const query = isQuery(this.code, a, b) ? a : this.find(a, b, (k) => this.startsQuery(k));
    const head = query < 0 ? b : query;
    if (DML_WORDS.has(first)) this.clauses(a, head, 'dml');
    else if (query < 0 && (first === 'DECLARE' || isImperativeTarget(this.code, a))) this.assignment(a, b);
    else this.expressions(a, head);
    if (query >= 0) this.query(query, b);
  }

  /** `<target> = <value>`, also of a declaration, `SET` or a named argument (`=>`). */
  private assignment(a: number, b: number): void {
    const at = this.find(a, b, (k) => /^(?::?=|=>)$/.test(this.code[k].text) || this.word(k) === 'DEFAULT');
    if (at < 0) {
      this.joins(a, b);
      return;
    }
    this.expressions(a, at);
    if (this.emit('other', at + 1, b)) this.expressions(at + 1, b);
  }

  private query(a: number, b: number): void {
    if (!this.emit('other', a, b)) return;
    let j = a;
    if (this.word(j) === 'WITH') {
      j++;
      while (isName(this.code[j]) && j < b) {
        const start = j++;
        for (let lists = 0; lists < 2 && j < b; lists++) {
          if (this.word(j) === 'AS') j++;
          if (this.code[j]?.text !== '(') break;
          j = this.parentheses(j, b);
        }
        this.emit('other', start, j);
        if (this.code[j]?.text !== ',') break;
        j++;
      }
      this.emit('other', a, j);
    }
    const selects = this.cut(j, b, (k) => SET_OPERATORS.has(this.word(k)) && this.code[k - 1].text !== '.');
    for (const [from, to] of selects) {
      let s = from;
      if (SET_OPERATORS.has(this.word(s))) s++;
      if (s > from && /^(?:ALL|DISTINCT)$/.test(this.word(s))) s++;
      if (selects.length > 1) this.emit('inner', s, to);
      if (this.code[s]?.text === '(') s = this.parentheses(s, to);
      this.clauses(s, to, 'query');
    }
  }

  /** The clauses of a query, of a DML statement or of a window. */
  private clauses(a: number, b: number, of: 'query' | 'dml' | 'window'): void {
    if (b <= a || !this.wanted(a, b)) return;
    let clause = this.word(a);
    const statement = clause;
    const starts = (k: number): boolean => {
      const w = this.word(k);
      const prev = this.word(k - 1);
      if (!w || this.code[k - 1].text === '.' || isClauseWordColumn(this.code, k)) return false;
      if (of === 'window') return WINDOW_CLAUSES.has(w);
      if (of === 'dml') {
        if (statement === 'MERGE' && (w === 'WHEN' || (w === 'ON' && clause === 'USING'))) return true;
        if (clause === 'WHEN') return false;
        return DML_CLAUSES.has(w) && !(w === 'FROM' && statement === 'DELETE' && clause === 'DELETE' && k <= a + 2);
      }
      if (w === 'FROM') return prev !== 'DISTINCT' || this.word(k - 2) === 'SELECT';
      if (w === 'BULK') return this.word(k + 1) === 'COLLECT';
      if (w === 'SET' || (w === 'INTO' && prev === 'COLLECT') || (w === 'GROUP' && prev === 'WITHIN')) return false;
      if ((w === 'OFFSET' && clause === 'LIMIT') || (w === 'WITH' && this.word(k + 1) === 'ORDINALITY')) return false;
      return endsFrom(this.code, k);
    };
    const pieces = this.cut(a, b, (k) => {
      if (!starts(k)) return false;
      clause = this.word(k);
      return true;
    });
    for (const [s, e] of pieces) {
      if (!this.emit('inner', s, e)) continue;
      const w = this.word(s);
      if (of === 'dml' && w === 'WHEN') {
        const then = this.find(s, e, (k) => this.word(k) === 'THEN');
        this.expressions(s + 1, then < 0 ? e : then);
        if (then >= 0) this.clauses(then + 1, e, 'dml');
        continue;
      }
      let j = s + 1;
      while (j < e && (CLAUSE_LEAD.has(this.word(j)) || this.word(j) === 'TOP')) j += this.word(j) === 'TOP' ? 2 : 1;
      this.items(j, e, w === 'SET');
    }
  }

  /** The items of a list separated by `,`. */
  private items(a: number, b: number, assignments = false): void {
    if (!this.emit('other', a, b)) return;
    for (const [from, to] of this.cut(a, b, (k) => this.code[k].text === ',')) {
      const s = this.code[from].text === ',' ? from + 1 : from;
      if (!this.emit('other', s, to)) continue;
      if (assignments || this.find(s, to, (k) => this.code[k].text === '=>') >= 0) this.assignment(s, to);
      else this.joins(s, to);
    }
  }

  /** An item: in a `FROM` clause its table references, each with its `JOIN` and condition. */
  private joins(a: number, b: number): void {
    const joins = this.cut(a, b, (k) => {
      if (!JOIN_WORDS.has(this.word(k)) || JOIN_WORDS.has(this.word(k - 1))) return false;
      let j = k;
      while (j < b && JOIN_WORDS.has(this.word(j)) && this.word(j) !== 'JOIN') j++;
      return j < b && (this.word(j) === 'JOIN' || (this.word(j) === 'CASE' && this.word(j + 1) === 'JOIN'));
    });
    for (const [s, e] of joins) {
      if (joins.length > 1) this.emit('other', s, e);
      this.expressions(s, e);
    }
  }

  /** The parentheses or brackets at `open`; returns the index after them. */
  private parentheses(open: number, b: number): number {
    const end = this.close.get(open);
    if (end === undefined || end >= b) return open + 1;
    if (this.emit('inner', open, end + 1)) {
      const a = open + 1;
      if (this.startsQuery(a) || isQuery(this.code, a, end)) this.query(a, end);
      else if (/^(?:ORDER|PARTITION)$/.test(this.word(a))) this.clauses(a, end, 'window');
      else this.items(a, end);
    }
    return end + 1;
  }

  // ---- expressions (sql-sqlscript.md, SQL Reference "Operators" § Operator Precedence) -------------------------------

  /** The expressions in `[a, b)`; words between them (keywords, `AS`) are passed over. */
  expressions(a: number, b: number): void {
    if (b <= a || !this.wanted(a, b)) return;
    for (let k = a; k < b; ) {
      const block = this.blocks.get(k);
      k = block ?? Math.max(this.logical(k, b, 'OR'), k + 1);
    }
  }

  private logical(i: number, b: number, word: 'OR' | 'AND'): number {
    const operand = (k: number): number => (word === 'OR' ? this.logical(k, b, 'AND') : this.negation(k, b));
    let e = operand(i);
    const first = e;
    while (e > i && e < b && this.word(e) === word) {
      const next = operand(e + 1);
      if (next <= e + 1) break;
      e = next;
    }
    if (e > first) this.emit('other', i, e);
    return e;
  }

  private negation(i: number, b: number): number {
    if (this.word(i) !== 'NOT') return this.predicate(i, b);
    const e = i + 1 < b ? this.negation(i + 1, b) : i + 1;
    if (e <= i + 1) return i;
    this.emit('other', i, e);
    return e;
  }

  private predicate(i: number, b: number): number {
    const value = (k: number): number => (k < b ? this.binary(k, b, 0) : k);
    let e = value(i);
    while (e > i && e < b) {
      let k = e;
      let next = e;
      if (COMPARISONS.has(this.code[k].text)) {
        next = value(k + 1);
        if (next === k + 1) next = e;
      } else if (this.word(k) === 'IS') {
        k += this.word(k + 1) === 'NOT' ? 2 : 1;
        if (this.word(k) === 'NULL') next = k + 1;
      } else {
        if (this.word(k) === 'NOT') k++;
        const w = this.word(k);
        const after = k + 1 < b ? value(k + 1) : k + 1;
        if (after > k + 1 && (w === 'IN' || PATTERNS.has(w) || w === 'ESCAPE')) next = after;
        else if (after > k + 1 && w === 'BETWEEN' && this.word(after) === 'AND') {
          const upper = value(after + 1);
          if (upper > after + 1) next = upper;
        }
      }
      if (next <= e || next > b) break;
      e = next;
      this.emit('other', i, e);
    }
    return e;
  }

  private binary(i: number, b: number, level: number): number {
    if (level === BINARY_LEVELS.length) return this.operand(i, b);
    let e = this.binary(i, b, level + 1);
    const first = e;
    while (e > i && e < b && BINARY_LEVELS[level].has(this.code[e].text)) {
      const next = e + 1 < b ? this.binary(e + 1, b, level + 1) : e + 1;
      if (next <= e + 1) break;
      e = next;
    }
    if (e > first) this.emit('other', i, e);
    return e;
  }

  /** An operand at `i`: returns the index after it, or `i` when none starts there. */
  private operand(i: number, b: number): number {
    const t = this.code[i];
    if (!t || i >= b) return i;
    if (t.text === '+' || t.text === '-') {
      const e = this.operand(i + 1, b);
      if (e <= i + 1) return i;
      this.emit('other', i, e);
      return e;
    }
    if (t.text === '(' || t.text === '[') return this.parentheses(i, b);
    if (t.type === 'number' || t.type === 'string' || t.type === 'param') return i + 1;
    const w = up(t);
    if (w === 'CASE') return this.caseExpression(i, b);
    if (w === 'DISTINCT' || w === 'PRIOR') return i + 1 < b ? this.operand(i + 1, b) : i;
    if (TYPED_LITERAL_WORDS.has(w) && this.code[i + 1]?.type === 'string' && i + 1 < b) {
      this.emit('other', i, i + 2);
      return i + 2;
    }
    const called = this.code[i + 1]?.text === '(';
    if (w && RESERVED.has(w) && !RESERVED_OPERANDS.has(w) && !(called && (SYS_FUNCTIONS.has(w) || LIST_PREFIXES.has(w)))) return i;
    let e = i + 1;
    // `:"lt"`
    if (t.text === ':' && this.code[e]?.type === 'qident' && e < b) e++;
    else if (t.type !== 'var' && t.type !== 'sysvar' && !isName(t)) return i;
    for (;;) {
      const from = e;
      while (e < b && this.code[e].type === 'sysvar' && !this.code[e].wsBefore) e++;
      while (e + 1 < b && this.code[e].text === '.' && (isName(this.code[e + 1]) || this.code[e + 1].text === '*' || this.code[e + 1].text === '(')) {
        e = this.code[e + 1].text === '(' ? this.parentheses(e + 1, b) : e + 2;
      }
      if (e > from) this.emit('other', i, e);
      const suffix = this.word(e) === 'OVER' ? 1 : this.word(e) === 'WITHIN' && this.word(e + 1) === 'GROUP' ? 2 : 0;
      const open = e + suffix;
      if (open >= b || !/^[([]$/.test(this.code[open].text)) return e;
      const end = this.parentheses(open, b);
      if (end === open + 1) return e;
      e = end;
      this.emit('other', i, e);
    }
  }

  private caseExpression(i: number, b: number): number {
    const end = this.close.get(i);
    if (end === undefined || end >= b) return i;
    if (this.emit('inner', i, end + 1)) {
      for (const [s, e] of this.cut(i + 1, end, (k) => this.word(k) === 'WHEN' || this.word(k) === 'ELSE')) {
        if (!this.emit('other', s, e)) continue;
        const then = this.find(s, e, (k) => this.word(k) === 'THEN');
        this.expressions(s, then < 0 ? e : then);
        if (then >= 0) this.expressions(then + 1, e);
      }
    }
    return end + 1;
  }
}

/** Reads the parts of every statement and condition of `doc` that `wanted` accepts. */
function readParts(doc: SqlStructure, wanted: (a: number, b: number) => boolean, emit: Emit): void {
  const reader = new StatementReader(doc.code, doc.close, doc.parts, wanted, emit);
  for (const [a, b] of doc.simple) reader.statement(a, b);
  for (const [a, b] of doc.conditions) reader.expressions(a, b);
  for (const p of doc.parts) {
    if (p.kind === 'header') reader.expressions(p.start, p.end);
    else if (p.kind === 'declaration') reader.statement(p.start, doc.code[p.end - 1].text === ';' ? p.end - 1 : p.end);
  }
}

// ---- bodies in another language ------------------------------------------------------------------------------------

/** The pairs of brackets in an R or GraphScript body, outside its strings and comments. */
function foreignBrackets(text: string, body: SqlStructure['foreign'][number]): Section[] {
  const out: Section[] = [];
  const stack: { readonly closer: string; readonly start: number }[] = [];
  const skip = body.language === 'r' ? /#.*|(["'`])(?:\\[^]|(?!\1)[^\\])*\1/y : /\/\/.*|\/\*[^]*?\*\/|(["'])(?:(?!\1)[^])*\1/y;
  for (let i = body.start; i < body.end; i++) {
    skip.lastIndex = i;
    const m = skip.exec(text);
    if (m && i + m[0].length <= body.end) {
      i += m[0].length - 1;
      continue;
    }
    const ch = text[i];
    const closer = ch === '(' ? ')' : ch === '[' ? ']' : ch === '{' ? '}' : '';
    if (closer) stack.push({ closer, start: i });
    else if (stack.length > 0 && stack[stack.length - 1].closer === ch) out.push({ start: stack.pop()!.start, end: i + 1 });
  }
  return out;
}

// ---- folding -------------------------------------------------------------------------------------------------------

/** The folding ranges of `text`, by their first line; at most one starts on a line (§17.1). */
export function sqlFoldingRanges(text: string, languageId: string): SqlFold[] {
  const doc = readStructure(text, languageId);
  const { code } = doc;
  const lineStarts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) lineStarts.push(i + 1);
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
  const first = code.map((t) => lineOf(t.start));
  const last = code.map((t, k) => (t.text.includes('\n') ? lineOf(t.end) : first[k]));

  const folds = new Map<number, SqlFold>();
  const add = (start: number, end: number, kind?: SqlFold['kind'], hidden = 1): void => {
    if (end - start < hidden) return;
    const known = folds.get(start);
    if (!known || end > known.end) folds.set(start, { start, end, ...(kind ? { kind } : {}) });
  };

  /** The last line that folding the tokens `[a, b)` hides. */
  const foldEnd = (a: number, b: number, compound: boolean): number => {
    const isSeparator = (k: number): boolean => code[k]?.text === ';' || code[k]?.text === ',';
    let end = b - 1;
    while (end > a && isSeparator(end)) end--;
    let closer = -1;
    // `END`, `END l`, `END LOOP`, `END LOOP l`
    if (compound) closer = [end, end - 1].find((k) => up(code[k]) === 'END') ?? end - 2;
    else if (doc.opener.has(end) && first[doc.opener.get(end)!] === first[a]) closer = end;
    // the `END` or `)` that starts its line stays visible
    if (closer > a && last[closer - 1] < first[closer]) return first[closer] - 1;
    let next = end + 1;
    while (isSeparator(next)) next++;
    return next < code.length && first[next] === last[end] ? last[end] - 1 : last[end];
  };
  const fold = (a: number, b: number, compound = false, hidden = 1): void => add(first[a], foldEnd(a, b, compound), undefined, hidden);

  for (const p of doc.parts) {
    if (p.kind === 'block' || p.kind === 'branch' || p.kind === 'declaration') fold(p.start, p.end, p.compound);
    // the branches of an `IF` fold one by one
    else if (p.kind === 'statement' && p.keyword !== 'IF') fold(p.start, p.end, p.compound);
  }
  readParts(
    doc,
    (a, b) => first[a] < last[b - 1],
    (kind, a, b) => {
      if (kind === 'inner') fold(a, b, false, MIN_HIDDEN_INNER);
    }
  );
  for (const body of doc.foreign) {
    for (const { start, end } of foreignBrackets(text, body)) {
      const line = lineOf(end - 1);
      const alone = text.slice(lineStarts[line], end - 1).trim() === '';
      add(lineOf(start), alone ? line - 1 : line);
    }
  }
  for (const { start, end } of doc.sections) add(lineOf(start), lineOf(start + text.slice(start, end).trimEnd().length));
  addComments(doc, lineOf, lineStarts, text, add);
  return [...folds.values()].sort((a, b) => a.start - b.start);
}

/** Block comments, runs of line comments and `-- region` ... `-- endregion`. */
function addComments(
  doc: SqlStructure,
  lineOf: (offset: number) => number,
  lineStarts: readonly number[],
  text: string,
  add: (start: number, end: number, kind?: SqlFold['kind']) => void
): void {
  const regions: number[] = [];
  let run: { readonly start: number; end: number } | undefined;
  const endRun = (): void => {
    if (run) add(run.start, run.end, 'comment');
    run = undefined;
  };
  for (const c of doc.comments) {
    const line = lineOf(c.start);
    if (c.type === 'blockComment') {
      endRun();
      if (isUnterminated(c)) continue;
      const end = lineOf(c.end);
      const tail = text.slice(c.end, lineStarts[end + 1] ?? text.length).trim();
      add(line, tail === '' || tail === ';' ? end : end - 1, 'comment');
      continue;
    }
    if (text.slice(lineStarts[line], c.start).trim() !== '') continue;
    if (REGION_START.test(c.text)) {
      endRun();
      regions.push(line);
    } else if (REGION_END.test(c.text)) {
      endRun();
      const start = regions.pop();
      if (start !== undefined) add(start, line, 'region');
    } else if (run && run.end === line - 1) {
      run.end = line;
    } else {
      endRun();
      run = { start: line, end: line };
    }
  }
  endRun();
}

// ---- selection -----------------------------------------------------------------------------------------------------

/** For each offset, the ranges that Expand Selection steps through there, from the inside out (§17.4). */
export function sqlSelectionRanges(text: string, languageId: string, offsets: readonly number[]): SqlScriptSpan[][] {
  const doc = readStructure(text, languageId);
  return offsets.map((offset) => selectionAt(text, doc, offset));
}

function selectionAt(text: string, doc: SqlStructure, offset: number): SqlScriptSpan[] {
  const { code } = doc;
  const ranges: SqlScriptSpan[] = [];
  const add = (start: number, end: number): void => {
    if (start < end && start <= offset && offset <= end) ranges.push({ start, end });
  };
  /** The range without the blanks at its ends. */
  const addTrimmed = (start: number, end: number): void => {
    const inner = text.slice(start, end);
    add(start + (inner.length - inner.trimStart().length), start + inner.trimEnd().length);
  };
  const touches = (start: number, end: number): boolean => start <= offset && offset <= end;

  // between two tokens, the one that is no operator or punctuation, the second one if both are none
  const at = code.filter((t) => touches(t.start, t.end) && t.type !== 'op' && t.type !== 'punct' && t.type !== 'other').pop();
  if (at) {
    add(at.start, at.end);
    if (at.type === 'string' || at.type === 'qident') add(at.start + 1, at.end - 1);
  }
  doc.comments.forEach((c, k) => {
    if (!touches(c.start, c.end) || (at && offset === c.start)) return;
    addTrimmed(c.start + 2, c.type === 'blockComment' && !isUnterminated(c) ? c.end - 2 : c.end);
    add(c.start, c.end);
    if (c.type !== 'lineComment' || isRegionMarker(c)) return;
    /** `a` and `b` are line comments with one line break between them, and no region markers. */
    const joined = (a: Token | undefined, b: Token | undefined): boolean =>
      a?.type === 'lineComment' && b?.type === 'lineComment' && !isRegionMarker(a) && !isRegionMarker(b) && /^\r?\n[ \t]*$/.test(text.slice(a.end, b.start));
    let from = k;
    let to = k;
    while (joined(doc.comments[from - 1], doc.comments[from])) from--;
    while (joined(doc.comments[to], doc.comments[to + 1])) to++;
    add(doc.comments[from].start, doc.comments[to].end);
  });
  for (const body of doc.foreign) {
    if (!touches(body.start, body.end)) continue;
    addTrimmed(body.start, body.end);
    for (const { start, end } of foreignBrackets(text, body)) {
      add(start, end);
      addTrimmed(start + 1, end - 1);
    }
  }
  for (const { start, end } of doc.sections) addTrimmed(start, end);

  const addTokens = (a: number, b: number): void => add(code[a].start, code[b - 1].end);
  for (const p of doc.parts) addTokens(p.start, p.end);
  readParts(doc, (a, b) => touches(code[a].start, code[b - 1].end), (_, a, b) => addTokens(a, b));

  // from the inside out; a range that crosses the one before it belongs to the token on the other side of the offset
  ranges.sort((a, b) => a.end - a.start - (b.end - b.start));
  const start = at ? ranges.findIndex((r) => r.start >= at.start && r.end <= at.end) : 0;
  const out: SqlScriptSpan[] = [];
  for (const r of ranges.slice(Math.max(start, 0))) {
    const inner = out[out.length - 1];
    if (!inner || (r.start <= inner.start && r.end >= inner.end && r.end - r.start > inner.end - inner.start)) out.push(r);
  }
  return out;
}
