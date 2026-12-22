/**
 * Conformance harness core, shared by the committed fixture suite
 * (`test/conformance.test.ts`) and by sweeps over larger collections of SQL.
 *
 * Every check is pure and dependency-free. The checks run one SQL / SQLScript snippet through
 * the three shipped components and report where each falls short:
 *
 * - analyzer: `HANA-SYN-*` diagnostics on a snippet that is known to be valid
 * - formatter: no throw, idempotent, word / comment sequence preserved, format-off regions verbatim
 * - grammar: catalog keywords that the `source.hanasql` TextMate grammar leaves without a scope, and names that it
 *   scopes as keywords
 * - tokens: names scoped as keywords that the semantic tokens do not correct
 * - catalog: called names (`NAME(`) that neither the grammar nor `builtin-functions.json` knows
 *
 * Spec: docs/specs/diagnostics/conformance-harness.md
 */
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../../src/analyzer/dispatch';
import { DEFAULT_ANALYZER_OPTIONS, type AnalyzerDiagnostic } from '../../src/analyzer/types';
import { formatDocument } from '../../src/formatter/dispatch';
import { type PartialFormatterOptions } from '../../src/formatter/options';
import { sqlNameStarts, sqlSemanticTokens } from '../../src/sql/sql-tokens';
import { tokenize, type TmToken } from './tm';

export const REPO_ROOT = fs.existsSync(path.join(__dirname, '..', '..', 'package.json'))
  ? path.join(__dirname, '..', '..')
  : path.join(__dirname, '..', '..', '..');

// ---------------------------------------------------------------------------
// SQL block extraction
// ---------------------------------------------------------------------------

/** Bodies of the ```sql fenced blocks in a Markdown document, in document order. */
export function extractSqlBlocks(markdown: string): string[] {
  const out: string[] = [];
  const re = /^```sql[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    const body = m[1].replace(/\r\n/g, '\n').trim();
    if (body) out.push(body);
  }
  return out;
}

/**
 * Syntax templates are not runnable SQL: they contain `<placeholder>` non-terminals (`<table_name>`,
 * `<cache-ID>`), `{ A | B }` choices or `...` ellipses. Operators such as `<>`, `<=` and `a < b AND c > d`
 * are not placeholders because a placeholder is a single identifier-like run directly inside the angle
 * brackets. A choice needs a single `|` inside braces, so `||` concatenation is no choice.
 */
export function isTemplate(block: string): boolean {
  const code = stripLiterals(block);
  return (
    /<[A-Za-z_][A-Za-z0-9_ -]*>/.test(code) || /\{[^{}]*(?<!\|)\|(?!\|)[^{}]*\}/.test(code) || /\.\.\.|…/.test(block)
  );
}

/** Replace string literal and quoted identifier bodies with spaces (keeps offsets stable). */
function stripLiterals(text: string): string {
  return text.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g, (s) => ' '.repeat(s.length));
}

/** Stable short hash of a block: SHA-256 over the LF-normalized, trimmed text. */
export function blockHash(block: string): string {
  return crypto.createHash('sha256').update(block.replace(/\r\n/g, '\n').trim(), 'utf8').digest('hex').slice(0, 16);
}

// ---------------------------------------------------------------------------
// Analyzer
// ---------------------------------------------------------------------------

/** `HANA-SYN-*` diagnostics only (security, performance and migration rules are not conformance). */
export function syntaxErrors(text: string, languageId = 'hanasql'): AnalyzerDiagnostic[] {
  return analyzeDocument({
    languageId,
    text,
    options: {
      ...DEFAULT_ANALYZER_OPTIONS,
      security: false,
      performance: false,
      migration: false,
      calculationView: false,
      syntax: true,
    },
  }).filter((d) => d.category === 'syntax');
}

// ---------------------------------------------------------------------------
// Formatter invariants
// ---------------------------------------------------------------------------

export type FormatterViolationKind =
  | 'throw'
  | 'non-idempotent'
  | 'word-sequence'
  | 'comment-sequence'
  | 'format-off'
  | 'foreign-body';

export interface FormatterViolation {
  readonly kind: FormatterViolationKind;
  readonly detail: string;
}

/** A lexeme of the independent lexer (§1.1). `text` is normalized for comparison; the source is `start` to `end`. */
export interface Lexeme {
  readonly kind: 'word' | 'comment' | 'other';
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

const MULTI_CHAR_OPERATORS = ['..', '<=', '>=', '<>', '!=', '||', '=>', '::', ':=', '->'];

/**
 * Independent, deliberately simple SQL lexer used to compare formatter input and output. It does
 * not share code with the formatter tokenizer, so a tokenizer bug cannot hide itself.
 * Words are case-folded (the formatter re-cases keywords); everything else is compared verbatim.
 * Lexing starts at `from`, so that a caller can step over a region that is no SQL.
 */
export function* scanLexemes(text: string, from = 0): Generator<Lexeme, void, undefined> {
  let i = from;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '-' && text[i + 1] === '-') {
      let j = text.indexOf('\n', i);
      if (j < 0) j = n;
      yield { kind: 'comment', text: normalizeComment(text.slice(i + 2, j)), start: i, end: j };
      i = j;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      let j = text.indexOf('*/', i + 2);
      j = j < 0 ? n : j + 2;
      yield { kind: 'comment', text: normalizeComment(text.slice(i + 2, Math.max(i + 2, j - 2))), start: i, end: j };
      i = j;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n) {
        if (text[j] === c) {
          if (text[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      yield { kind: 'other', text: text.slice(i, j + 1), start: i, end: Math.min(n, j + 1) };
      i = j + 1;
      continue;
    }
    const word = /^[A-Za-z_\u00C0-\uFFFF][A-Za-z0-9_$#\u00C0-\uFFFF]*/u.exec(text.slice(i, i + 256));
    if (word) {
      yield { kind: 'word', text: word[0].toUpperCase(), start: i, end: i + word[0].length };
      i += word[0].length;
      continue;
    }
    const num = /^(?:0[xX][0-9A-Fa-f]+|[0-9]+(?:\.(?!\.)[0-9]*)?(?:[eE][+-]?[0-9]+)?)/.exec(text.slice(i, i + 256));
    if (num) {
      yield { kind: 'other', text: num[0].toUpperCase(), start: i, end: i + num[0].length };
      i += num[0].length;
      continue;
    }
    const op = MULTI_CHAR_OPERATORS.find((o) => text.startsWith(o, i));
    if (op) {
      yield { kind: 'other', text: op, start: i, end: i + op.length };
      i += op.length;
      continue;
    }
    yield { kind: 'other', text: c, start: i, end: i + 1 };
    i++;
  }
}

/** Comment bodies compare with whitespace collapsed: re-indenting a block comment is allowed. */
function normalizeComment(body: string): string {
  return body.replace(/\s+/g, ' ').trim();
}

function firstDifference(a: readonly string[], b: readonly string[]): string {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) {
      return `#${i}: expected ${JSON.stringify(a[i] ?? '<end>')}, got ${JSON.stringify(b[i] ?? '<end>')}`;
    }
  }
  return 'sequences differ';
}

/**
 * Lexeme texts of one kind (`code` = everything but comments). No profile changes the default
 * `trailingSemicolon: preserve`, so `;` is part of the compared code sequence.
 */
function sequence(lx: readonly Lexeme[], kind: Lexeme['kind'] | 'code'): string[] {
  return lx.filter((l) => (kind === 'code' ? l.kind !== 'comment' : l.kind === kind)).map((l) => l.text);
}

/** `-- hanasql-format off` ... `-- hanasql-format on` (or end of text) regions, verbatim. */
export function formatOffRegions(text: string): string[] {
  const out: string[] = [];
  const re = /--[ \t]*hanasql-format[ \t]+off\b[\s\S]*?(?:--[ \t]*hanasql-format[ \t]+on\b[^\n]*|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push(m[0]);
  return out;
}

/**
 * Bodies of `LANGUAGE R | RLANG | GRAPH` routines, verbatim: the lines after the line of the first `BEGIN` up to
 * the first line that starts with `END` (not `END TRAVERSE`). Deliberately simpler than the formatter's rules.
 */
export function foreignBodies(text: string): string[] {
  const out: string[] = [];
  const re = /\bLANGUAGE[ \t]+(?:RLANG|R|GRAPH)\b[^;]*?\bBEGIN\b[^\n]*\n([\s\S]*?)\n[ \t]*END\b(?![ \t]+TRAVERSE\b)/gi;
  const lf = text.replace(/\r\n/g, '\n');
  let m: RegExpExecArray | null;
  while ((m = re.exec(lf)) !== null) out.push(m[1]);
  return out;
}

/** A named set of formatter options; every option it does not list keeps its default. */
export interface FormatterProfile {
  readonly name: string;
  readonly options: PartialFormatterOptions;
}

/**
 * Option profiles every formatter check runs under. The default profile covers the shipped
 * settings. `narrow` forces wrapping, where layout bugs such as an unterminated literal show up that never trigger
 * at the default `maxLineLength: 120`. Every option not listed keeps its default.
 */
export const FORMATTER_PROFILES: readonly FormatterProfile[] = [
  { name: 'default', options: {} },
  { name: 'narrow', options: { maxLineLength: 40 } },
];

/**
 * Format under every profile (`FORMATTER_PROFILES` unless given) and check the invariants. Returns an empty
 * array when the formatter is safe on `text`. Details of a non-default profile start with
 * `[<profile>]`.
 */
export function formatterViolations(
  text: string,
  languageId = 'hanasql',
  profiles: readonly FormatterProfile[] = FORMATTER_PROFILES
): FormatterViolation[] {
  return profiles.flatMap(({ name, options }) =>
    profileViolations(text, languageId, options).map((v) =>
      name === 'default' ? v : { kind: v.kind, detail: `[${name}] ${v.detail}` }
    )
  );
}

function profileViolations(text: string, languageId: string, options: PartialFormatterOptions): FormatterViolation[] {
  const out: FormatterViolation[] = [];
  let once: string;
  let twice: string;
  try {
    once = formatDocument(languageId, text, options);
    twice = formatDocument(languageId, once, options);
  } catch (e) {
    return [{ kind: 'throw', detail: e instanceof Error ? e.message : String(e) }];
  }
  if (once !== twice) {
    const a = once.split('\n');
    const b = twice.split('\n');
    const line = a.findIndex((l, i) => l !== b[i]);
    out.push({ kind: 'non-idempotent', detail: `line ${line + 1}: ${JSON.stringify(a[line])} -> ${JSON.stringify(b[line])}` });
  }
  // Trailing whitespace is layout, even when an unterminated literal runs to the end of the text.
  const before = [...scanLexemes(text.trimEnd())];
  const after = [...scanLexemes(once.trimEnd())];
  const codeA = sequence(before, 'code');
  const codeB = sequence(after, 'code');
  if (codeA.join('\u0000') !== codeB.join('\u0000')) {
    out.push({ kind: 'word-sequence', detail: firstDifference(codeA, codeB) });
  }
  const comA = sequence(before, 'comment');
  const comB = sequence(after, 'comment');
  if (comA.join('\u0000') !== comB.join('\u0000')) {
    out.push({ kind: 'comment-sequence', detail: firstDifference(comA, comB) });
  }
  for (const region of formatOffRegions(text)) {
    if (!once.includes(region.replace(/\s+$/, ''))) {
      out.push({ kind: 'format-off', detail: `region not preserved verbatim: ${JSON.stringify(region.slice(0, 60))}` });
    }
  }
  for (const body of foreignBodies(text)) {
    if (!once.includes(body)) {
      out.push({ kind: 'foreign-body', detail: `routine body not preserved verbatim: ${JSON.stringify(body.slice(0, 60))}` });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Grammar & catalog
// ---------------------------------------------------------------------------

interface KeywordCatalog {
  roles: Record<string, { scope?: string }>;
  words: Array<{ name: string; roles: string[] }>;
}

interface FunctionCatalog {
  functions: Array<{ name: string }>;
}

function readJson<T>(rel: string): T {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')) as T;
}

let keywordSet: ReadonlySet<string> | undefined;
let keywordScopes: ReadonlySet<string> | undefined;
let functionSet: ReadonlySet<string> | undefined;

/**
 * Catalog keywords (`docs/specs/catalogs/sql-keywords.json`), upper case: words with at least one role that
 * carries a TextMate scope. Words known only to analyzer heuristics (context roles) are not counted.
 */
export function catalogKeywords(): ReadonlySet<string> {
  if (!keywordSet) {
    const cat = readJson<KeywordCatalog>('docs/specs/catalogs/sql-keywords.json');
    // `hint` is scoped only inside a hint list (sql-sqlscript.md §3.4): a word that is nothing but a hint is a name
    // anywhere else (`FROM RESULT_CACHE`), so it is no catalog keyword for these checks
    const scoped = new Set(Object.entries(cat.roles).filter(([id, r]) => r.scope && id !== 'hint').map(([id]) => id));
    keywordSet = new Set(cat.words.filter((w) => w.roles.some((r) => scoped.has(r))).map((w) => w.name.toUpperCase()));
  }
  return keywordSet;
}

/** Built-in function names (`docs/specs/catalogs/builtin-functions.json`), upper case. */
export function catalogFunctions(): ReadonlySet<string> {
  functionSet ??= new Set(
    readJson<FunctionCatalog>('docs/specs/catalogs/builtin-functions.json').functions.map((f) => f.name.toUpperCase())
  );
  return functionSet;
}

/** The scopes that the grammar gives keywords: those of the catalog roles, and of statement heads. */
function scopesOfKeywords(): ReadonlySet<string> {
  keywordScopes ??= new Set([
    ...Object.values(readJson<KeywordCatalog>('docs/specs/catalogs/sql-keywords.json').roles).flatMap((r) => r.scope ?? []),
    'keyword.other.statement.hanasql',
    'keyword.control.ddl.hanasql',
  ]);
  return keywordScopes;
}

/** A word in the source together with the grammar scopes covering it. */
interface ScopedWord {
  readonly word: string;
  readonly start: number;
  /** Scopes other than the grammar root and `meta.*` wrappers. */
  readonly scopes: readonly string[];
  /** The next non-blank character after the word. */
  readonly next: string;
  /** The previous word (upper case), if any, on the same logical statement. */
  readonly prev: string;
  /** The word before `prev` (upper case), if any. */
  readonly prev2: string;
  /** The word follows `.`, `:` or `"`: the tail of a qualified name, or a variable. */
  readonly tail: boolean;
  /** The character right before the word (`@` of an annotation), or '' at the start. */
  readonly charBefore: string;
  /** For a word followed by `(`: the balanced parenthesis group is followed by `AS` (`q1 (c1, c2) AS (...)`). */
  readonly listThenAs: boolean;
}

/** True when the parenthesis group that starts at `open` is followed by the word `AS`. */
function groupThenAs(text: string, open: number): boolean {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return /^\s*AS\b/i.test(text.slice(i + 1, i + 40));
  }
  return false;
}

function significantScopes(t: TmToken, root: string): string[] {
  return t.scopes.filter((s) => s !== root && !s.startsWith('meta.'));
}

/** Tokenize with the grammar and attach the covering scopes to every identifier-like word. */
function scopedWords(text: string, scopeName: string): ScopedWord[] {
  const tokens = tokenize(scopeName, text.replace(/\r\n/g, '\n'));
  const flat = tokens.map((t) => t.text).join('');
  const scopeAt: string[][] = new Array(flat.length);
  let pos = 0;
  for (const t of tokens) {
    const s = significantScopes(t, scopeName);
    for (let k = 0; k < t.text.length; k++) scopeAt[pos + k] = s;
    pos += t.text.length;
  }
  const out: ScopedWord[] = [];
  const re = /[A-Za-z_][A-Za-z0-9_$#]*/g;
  let m: RegExpExecArray | null;
  let prev = '';
  let prev2 = '';
  const step = (word: string): void => {
    prev2 = prev;
    prev = word;
  };
  while ((m = re.exec(flat)) !== null) {
    const before = flat[m.index - 1];
    if (before !== undefined && /[A-Za-z0-9_$#]/.test(before)) {
      step(m[0].toUpperCase());
      continue;
    }
    // Tails of quoted / dotted / variable-prefixed names are not keyword positions.
    const tail = before !== undefined && /[".:]/.test(before);
    const scopes = new Set<string>();
    for (let k = m.index; k < m.index + m[0].length; k++) for (const s of scopeAt[k] ?? []) scopes.add(s);
    const rest = flat.slice(m.index + m[0].length);
    const lead = /^\s*(\S?)/.exec(rest);
    const next = lead?.[1] ?? '';
    const listThenAs = next === '(' && groupThenAs(flat, m.index + m[0].length + (lead?.[0].length ?? 1) - 1);
    out.push({ word: m[0].toUpperCase(), start: m.index, scopes: [...scopes], next, prev, prev2, tail, charBefore: before ?? '', listThenAs });
    step(m[0].toUpperCase());
  }
  return out;
}

/** What the grammar makes of the words of a text, next to their position (conformance-harness.md §1.2). Upper case, sorted. */
export interface KeywordScopes {
  /** Catalog keywords without a scope that stand in no name position, over no line break: gaps of the grammar. */
  readonly gaps: readonly string[];
  /** Catalog keywords without a scope that a line break or a comment hides from the grammar; a semantic token has them. */
  readonly split: readonly string[];
  /** Names that the grammar scopes as keywords, one entry per occurrence. */
  readonly falsePositives: readonly string[];
  /** Those of `falsePositives` that no semantic token corrects. */
  readonly uncorrected: readonly string[];
}

/**
 * Compares the scopes of `source.hanasql` with the position of each word. Words inside strings, comments and quoted
 * identifiers carry their own scope and are therefore never reported.
 */
export function keywordScopesOf(source: string): KeywordScopes {
  const text = source.replace(/\r\n/g, '\n');
  const kw = catalogKeywords();
  const kwScopes = scopesOfKeywords();
  const names = sqlNameStarts(text);
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
  /** The type of the semantic token over each character. */
  const tokenAt = new Map<number, string>();
  for (const t of sqlSemanticTokens(text)) for (let i = 0; i < t.length; i++) tokenAt.set(lineStarts[t.line] + t.character + i, t.type);
  const gaps = new Set<string>();
  const split = new Set<string>();
  const falsePositives: string[] = [];
  const uncorrected: string[] = [];
  for (const w of scopedWords(text, 'source.hanasql')) {
    const token = tokenAt.get(w.start);
    if (names.has(w.start)) {
      if (!w.scopes.some((s) => kwScopes.has(s))) continue;
      falsePositives.push(w.word);
      if (!token || token === 'sqlKeyword') uncorrected.push(w.word);
    } else if (w.scopes.length === 0 && kw.has(w.word) && !w.tail) (token === 'sqlKeyword' ? split : gaps).add(w.word);
  }
  return { gaps: [...gaps].sort(), split: [...split].sort(), falsePositives: falsePositives.sort(), uncorrected: uncorrected.sort() };
}

/** Words that declare an object name rather than call a function when followed by `(`. */
const DECLARING_WORDS = new Set([
  'TABLE', 'INTO', 'VIEW', 'FUNCTION', 'PROCEDURE', 'TYPE', 'INDEX', 'ON', 'REFERENCES', 'CALL',
  'TRIGGER', 'EXISTS', 'AS', 'UPDATE', 'KEY', 'SEQUENCE', 'SYNONYM', 'LIBRARY', 'WORKSPACE',
  'HIERARCHY', 'PARTITION', 'OF', 'FROM', 'JOIN', 'USING', 'DECLARE', 'RETURNS', 'COLUMN', 'CURSOR',
]);

const NAME = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$#]*)`;
/** `CREATE [OR REPLACE] [VIRTUAL | ...] FUNCTION | PROCEDURE | SYNONYM | TABLE | VIEW ... <name>`: the defined name. */
const DEFINITION_RE = new RegExp(
  String.raw`\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:PUBLIC|VIRTUAL|COLUMN|ROW|GLOBAL|LOCAL|TEMPORARY|HISTORY)\s+)*(?:FUNCTION|PROCEDURE|SYNONYM|TABLE|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:${NAME}\s*\.\s*)?(${NAME})`,
  'gi'
);

/** `DECLARE CURSOR <name>`: a cursor, opened with arguments as `c (...)`. */
const CURSOR_RE = new RegExp(String.raw`\bDECLARE\s+CURSOR\s+(${NAME})`, 'gi');
/** `JOIN <target> AS <name>` inside `WITH ASSOCIATIONS ( ... )`: an association, called as `name (...)`. */
const ASSOCIATION_RE = new RegExp(String.raw`\bJOIN\s+(?:${NAME}\s*\.\s*)?${NAME}\s+AS\s+(${NAME})`, 'gi');

/**
 * Names that `text` defines: functions, procedures, synonyms, tables and views of its `CREATE` statements, cursors of
 * `DECLARE CURSOR`, and the associations of `WITH ASSOCIATIONS` (upper case, without quotes). A sweep collects them
 * over every example block of the guides, so that a call of a routine one block creates and another block uses is no
 * unknown call (§1.3).
 */
export function definedNames(text: string): Set<string> {
  const out = new Set<string>();
  const add = (name: string): void => {
    out.add(name.replace(/^"|"$/g, '').replace(/""/g, '"').toUpperCase());
  };
  for (const m of text.matchAll(DEFINITION_RE)) add(m[1]);
  for (const m of text.matchAll(CURSOR_RE)) add(m[1]);
  for (const w of text.matchAll(/\bWITH\s+ASSOCIATIONS\s*\(/gi)) {
    let depth = 0;
    let end = w.index + w[0].length - 1;
    for (; end < text.length; end++) {
      if (text[end] === '(') depth++;
      else if (text[end] === ')' && --depth === 0) break;
    }
    for (const m of text.slice(w.index, end).matchAll(ASSOCIATION_RE)) add(m[1]);
  }
  return out;
}

/**
 * Names called as `NAME(` that neither the grammar scopes nor `builtin-functions.json` lists (§1.3). Skipped as
 * declarations, not calls: a name after a declaring keyword (`CREATE TABLE T (`, `INSERT INTO T (`, `CALL P (`,
 * `DECLARE CURSOR c (`), an `INSERT INTO t <alias> (` alias, a name whose parenthesized list is followed by `AS` (a
 * common table expression `q1 (c1) AS (...)`), an annotation `@Name(`, and a name of `defined` (`definedNames` of all
 * example blocks). The result is a discovery aid for larger sweeps.
 */
export function unknownCalls(text: string, scopeName = 'source.hanasql', defined: ReadonlySet<string> = new Set()): string[] {
  const fns = catalogFunctions();
  const kw = catalogKeywords();
  const out = new Set<string>();
  for (const w of scopedWords(text, scopeName)) {
    if (w.tail || w.next !== '(' || w.scopes.length > 0) continue;
    if (fns.has(w.word) || kw.has(w.word) || DECLARING_WORDS.has(w.prev) || defined.has(w.word)) continue;
    if (w.prev2 === 'INTO' || w.listThenAs || w.charBefore === '@') continue;
    out.add(w.word);
  }
  return [...out].sort();
}

// ---------------------------------------------------------------------------
// One-shot evaluation
// ---------------------------------------------------------------------------

export interface ConformanceResult {
  readonly syntax: readonly AnalyzerDiagnostic[];
  readonly formatter: readonly FormatterViolation[];
  readonly keywords: KeywordScopes;
}

export function evaluate(text: string, languageId = 'hanasql'): ConformanceResult {
  return {
    syntax: syntaxErrors(text, languageId),
    formatter: formatterViolations(text, languageId),
    keywords: keywordScopesOf(text),
  };
}

export type ConformanceCheck = 'syntax' | 'formatter' | 'grammar' | 'tokens';

export const CONFORMANCE_CHECKS: readonly ConformanceCheck[] = ['syntax', 'formatter', 'grammar', 'tokens'];

/** Problems found by one check, one human-readable line each (empty when the check passes). */
export function problems(r: ConformanceResult, check: ConformanceCheck, text: string): string[] {
  switch (check) {
    case 'syntax':
      return r.syntax.map((d) => `${d.ruleId} at ${JSON.stringify(text.slice(d.start, d.end))}: ${d.message}`);
    case 'formatter':
      return r.formatter.map((v) => `formatter ${v.kind}: ${v.detail}`);
    case 'grammar':
      return r.keywords.gaps.length ? [`grammar: unscoped keywords ${r.keywords.gaps.join(', ')}`] : [];
    case 'tokens':
      return r.keywords.uncorrected.length ? [`tokens: names left with a keyword scope ${r.keywords.uncorrected.join(', ')}`] : [];
  }
}

// ---------------------------------------------------------------------------
// Fixture files (§2.1)
// ---------------------------------------------------------------------------

export const FIXTURE_DIR = path.join(REPO_ROOT, 'test', 'fixtures', 'conformance');

/** One `-- @case` of a fixture file. */
export interface FixtureCase {
  readonly file: string;
  readonly title: string;
  readonly line: number;
  readonly text: string;
  readonly languageId: string;
  /** Known failures, per check: `-- @todo <syntax|formatter|grammar|tokens> <reason>`. */
  readonly todo: ReadonlyMap<ConformanceCheck, string>;
}

export function parseFixture(file: string, source: string): FixtureCase[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const cases: FixtureCase[] = [];
  let current: { title: string; line: number; body: string[]; languageId: string; todo: Map<ConformanceCheck, string> } | null = null;
  const flush = (): void => {
    if (!current) return;
    const text = current.body.join('\n').trim();
    assert.ok(text, `${file}:${current.line}: case "${current.title}" is empty`);
    cases.push({ file, title: current.title, line: current.line, text, languageId: current.languageId, todo: current.todo });
  };
  lines.forEach((raw, i) => {
    const caseMatch = /^-- @case\s+(.+)$/.exec(raw);
    if (caseMatch) {
      flush();
      current = { title: caseMatch[1].trim(), line: i + 1, body: [], languageId: 'hanasql', todo: new Map() };
      return;
    }
    if (!current) {
      assert.ok(raw.trim() === '' || raw.startsWith('--'), `${file}:${i + 1}: content before the first "-- @case"`);
      return;
    }
    const directive = /^-- @(todo|lang)\s+(.+)$/.exec(raw);
    if (directive && current.body.length === 0) {
      if (directive[1] === 'lang') {
        current.languageId = directive[2].trim();
        return;
      }
      const todo = /^(\w+)\s+(\S.*)$/.exec(directive[2].trim());
      assert.ok(
        todo && (CONFORMANCE_CHECKS as readonly string[]).includes(todo[1]),
        `${file}:${i + 1}: expected "-- @todo <${CONFORMANCE_CHECKS.join('|')}> <reason>"`
      );
      const check = todo[1] as ConformanceCheck;
      assert.ok(!current.todo.has(check), `${file}:${i + 1}: duplicate @todo ${check}`);
      current.todo.set(check, todo[2]);
      return;
    }
    current.body.push(raw);
  });
  flush();
  return cases;
}

/** Every case of every `test/fixtures/conformance/*.sql` file, files sorted by name. */
export function loadFixtureCases(): FixtureCase[] {
  return fs
    .readdirSync(FIXTURE_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .flatMap((f) => parseFixture(f, fs.readFileSync(path.join(FIXTURE_DIR, f), 'utf8')));
}
