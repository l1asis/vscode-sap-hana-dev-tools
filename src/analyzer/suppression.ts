/**
 * Rule suppression and per-rule settings (`docs/specs/diagnostics/rule-suppression.md`).
 *
 * Comment directives (`hanasql-analyze-disable-next-line`, `-disable` ... `-enable`, `-disable-file`) are read
 * from the comments of each language family only (§3.3), native SQLScript pragmas (`@AnalyzerSuppress`,
 * `@pushscope`, `@popscope`) from SQL code tokens (§4) `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`. Pure TypeScript.
 */
import { isKeyValueArtifact } from '../formatter/detect';
import { JSON_ARTIFACT_LANGUAGES, SQL_LANGUAGES, XSJS_LANGUAGES } from '../formatter/dispatch';
import { tokenize, type Token } from '../formatter/tokenizer';
import { scanJsTokens } from '../xsjs/js-view';
import { CGUL_SYNTAX_LANGUAGES, XML_SYNTAX_LANGUAGES } from './artifact-syntax';
import {
  LineIndex,
  type AnalyzerDiagnostic,
  type CodeFixSuggestion,
  type DiagnosticSeverityLevel,
  type RuleSetting,
} from './types';

// ---------------------------------------------------------------------------------------------------------------
// Language families (§3.3)

export type CommentFamily = 'sql' | 'clike' | 'js' | 'xml' | 'cgul' | 'properties' | 'xsc-json' | 'hdi-json' | 'none';

/** XS Classic JSON artifacts: they accept comments (`json-formatting.md` §1, `[XSC]` row). */
const XSC_JSON_LANGUAGES = new Set([
  'xsaccess',
  'xsapp',
  'xsprivileges',
  'xssecurestore',
  'xssqlcc',
  'xsjob',
  'hdbsynonym',
  'xsappsite',
  'xsoauthappconfig',
  'xsoauthclientconfig',
  'xsoauthclientflavor',
]);
const JSON_LANGUAGES = new Set(JSON_ARTIFACT_LANGUAGES);
const XML_LANGUAGES = new Set(['calculationview', 'hdbcalculationview', ...XML_SYNTAX_LANGUAGES]);
const CGUL_LANGUAGES = new Set(CGUL_SYNTAX_LANGUAGES);
const JS_LANGUAGES = new Set(XSJS_LANGUAGES);
const DUAL_KV_LANGUAGES = new Set(['hdbtable', 'hdbstructure', 'hdbview', 'hdbsequence']);
const CLIKE_LANGUAGES = new Set(['hdbschema', 'hdbti', 'hdbtid', 'hdbtim', 'xshttpdest', 'hdbdd', 'hdbcds', 'xsodata', 'xsxmla']);
const SQL_FAMILY_LANGUAGES = new Set(['sql', 'hdbmigrationtable', ...SQL_LANGUAGES]);

/** `true` when the first character after whitespace and comments is `{` (an HDI JSON `.hdbrole`). */
function startsWithBrace(text: string): boolean {
  const stripped = text.replace(/^(?:\s|\/\/[^\n]*|--[^\n]*|\/\*[\s\S]*?\*\/)*/, '');
  return stripped.startsWith('{');
}

/** The comment family of a document (§3.3). */
export function commentFamily(languageId: string, text: string): CommentFamily {
  if (JS_LANGUAGES.has(languageId)) return 'js';
  if (XML_LANGUAGES.has(languageId)) return 'xml';
  if (CGUL_LANGUAGES.has(languageId)) return 'cgul';
  if (languageId === 'hdbtextbundle') return 'properties';
  if (languageId === 'hdbrole') return startsWithBrace(text) ? 'hdi-json' : 'clike';
  if (XSC_JSON_LANGUAGES.has(languageId)) return 'xsc-json';
  if (JSON_LANGUAGES.has(languageId)) return 'hdi-json';
  if (DUAL_KV_LANGUAGES.has(languageId)) return isKeyValueArtifact(text) ? 'clike' : 'sql';
  if (CLIKE_LANGUAGES.has(languageId)) return 'clike';
  if (SQL_FAMILY_LANGUAGES.has(languageId)) return 'sql';
  return 'none';
}

/** Comment markers the QuickFixes write (§5), or `undefined` when the family gets no comments. */
function commentMarkers(family: CommentFamily): { readonly open: string; readonly close: string } | undefined {
  switch (family) {
    case 'sql':
      return { open: '--', close: '' };
    case 'clike':
    case 'js':
    case 'xsc-json':
      return { open: '//', close: '' };
    case 'xml':
      return { open: '<!--', close: ' -->' };
    case 'cgul':
      return { open: '!', close: '' };
    case 'properties':
      return { open: '#', close: '' };
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Lexical scan: comments and the spans a new line must not split

/** U+FEFF byte order mark. */
const BOM = String.fromCharCode(0xfeff);
/** A line that holds the XML declaration, before which nothing may stand. */
const XML_DECLARATION_LINE_RE = new RegExp(`^${BOM}?\\s*<\\?xml[\\s?]`);

interface Span {
  readonly start: number;
  readonly end: number;
}

interface CommentSpan extends Span {
  /** The comment text between its markers. */
  readonly bodyStart: number;
  readonly bodyEnd: number;
  readonly block: boolean;
}

interface LexicalScan {
  /** Sorted, non-overlapping. */
  readonly comments: readonly CommentSpan[];
  /** Strings, literals, comments, tags, CDATA, ...: a line start strictly inside one of them is not code. Sorted. */
  readonly opaque: readonly Span[];
  /** SQL family: the tokens without comments (native pragmas, §4). */
  readonly codeTokens?: readonly Token[];
}

/** The `//` (or `--`) line comment starting at `i`. */
function lineCommentAt(text: string, i: number): CommentSpan {
  const e = lineEnd(text, i);
  return { start: i, end: e, bodyStart: i + 2, bodyEnd: e, block: false };
}

/** The `/* *\/` comment starting at `i`; an unclosed one runs to `limit`. */
function blockCommentAt(text: string, i: number, limit = text.length): CommentSpan {
  const close = text.indexOf('*/', i + 2);
  if (close === -1 || close + 2 > limit) return { start: i, end: limit, bodyStart: i + 2, bodyEnd: limit, block: true };
  return { start: i, end: close + 2, bodyStart: i + 2, bodyEnd: close, block: true };
}

/** The `//` and `/* *\/` comments of a gap between JavaScript tokens (only whitespace and comments). */
function gapComments(text: string, from: number, to: number, out: CommentSpan[]): void {
  let i = from;
  while (i < to) {
    if (text[i] === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      const c = text[i + 1] === '/' ? lineCommentAt(text, i) : blockCommentAt(text, i, to);
      out.push(c);
      i = c.end;
    } else {
      i++;
    }
  }
}

function scanSql(text: string): LexicalScan {
  const tokens = tokenize(text, { collapseFormatOff: false });
  const comments: CommentSpan[] = [];
  const opaque: Span[] = [];
  const codeTokens: Token[] = [];
  for (const t of tokens) {
    if (t.type === 'lineComment') {
      comments.push({ start: t.start, end: t.end, bodyStart: t.start + 2, bodyEnd: t.end, block: false });
      opaque.push(t);
    } else if (t.type === 'blockComment') {
      const closed = t.text.length >= 4 && t.text.endsWith('*/');
      comments.push({ start: t.start, end: t.end, bodyStart: t.start + 2, bodyEnd: closed ? t.end - 2 : t.end, block: true });
      opaque.push(t);
    } else {
      if (t.type === 'string' || t.type === 'qident' || t.type === 'raw') opaque.push(t);
      codeTokens.push(t);
    }
  }
  return { comments, opaque, codeTokens };
}

function scanJs(text: string): LexicalScan {
  const comments: CommentSpan[] = [];
  const opaque: Span[] = [];
  let prev = 0;
  for (const t of scanJsTokens(text)) {
    gapComments(text, prev, t.start, comments);
    if (t.kind === 'literal') opaque.push(t);
    prev = t.end;
  }
  gapComments(text, prev, text.length, comments);
  return { comments, opaque: mergeSorted(opaque, comments) };
}

/** Classic KV, CDS, `.xsodata`, Classic `.hdbrole`, `.xsxmla`: `//`, `--`, `/* *\/`, `"..."` and `'...'` with `\` escapes. */
function scanClike(text: string, dashes: boolean, singleQuotes: boolean): LexicalScan {
  const comments: CommentSpan[] = [];
  const opaque: Span[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];
    if ((ch === '/' && (next === '/' || next === '*')) || (dashes && ch === '-' && next === '-')) {
      const c = next === '*' ? blockCommentAt(text, i) : lineCommentAt(text, i);
      comments.push(c);
      opaque.push(c);
      i = c.end;
    } else if (ch === '"' || (singleQuotes && ch === "'")) {
      let e = i + 1;
      while (e < n && text[e] !== ch) e += text[e] === '\\' ? 2 : 1;
      e = Math.min(n, e + 1);
      opaque.push({ start: i, end: e });
      i = e;
    } else {
      i++;
    }
  }
  return { comments, opaque };
}

function scanXml(text: string): LexicalScan {
  const comments: CommentSpan[] = [];
  const opaque: Span[] = [];
  const n = text.length;
  const until = (from: number, marker: string): number => {
    const k = text.indexOf(marker, from);
    return k === -1 ? n : k + marker.length;
  };
  let i = text.indexOf('<');
  while (i !== -1 && i < n) {
    let e: number;
    if (text.startsWith('<!--', i)) {
      e = until(i + 4, '-->');
      comments.push({ start: i, end: e, bodyStart: i + 4, bodyEnd: text.endsWith('-->', e) && e - 3 >= i + 4 ? e - 3 : e, block: true });
    } else if (text.startsWith('<![CDATA[', i)) {
      e = until(i + 9, ']]>');
    } else if (text[i + 1] === '?') {
      e = until(i + 2, '?>');
    } else {
      // a tag or declaration: up to the `>` outside quoted attribute values
      e = i + 1;
      while (e < n && text[e] !== '>') {
        if (text[e] === '"' || text[e] === "'") {
          const q = text.indexOf(text[e], e + 1);
          e = q === -1 ? n : q + 1;
        } else {
          e++;
        }
      }
      e = Math.min(n, e + 1);
    }
    opaque.push({ start: i, end: e });
    i = text.indexOf('<', e);
  }
  return { comments, opaque };
}

/** CGUL: `!` to the end of the line, except an escaped `\!` (`cgul-text-analysis.md` §2). */
function scanCgul(text: string): LexicalScan {
  const comments: CommentSpan[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
    } else if (text[i] === '!') {
      const e = lineEnd(text, i);
      comments.push({ start: i, end: e, bodyStart: i + 1, bodyEnd: e, block: false });
      i = e;
    }
  }
  return { comments, opaque: comments };
}

/** Properties: `#` / `!` lines; a line after one that ends in an odd number of `\` continues its value. */
function scanProperties(text: string): LexicalScan {
  const comments: CommentSpan[] = [];
  const opaque: Span[] = [];
  let start = 0;
  let continued = false;
  for (;;) {
    const end = lineEnd(text, start);
    const next = nextLineStart(text, end);
    const line = text.slice(start, end);
    const m: RegExpExecArray | null = continued ? null : /^[ \t\f]*[#!]/.exec(line);
    if (m) comments.push({ start: start + m[0].length - 1, end, bodyStart: start + m[0].length, bodyEnd: end, block: false });
    continued = !m && /\\*$/.exec(line)![0].length % 2 === 1;
    // the next line start lies strictly inside this span: a line inserted there would join the value
    if (continued) opaque.push({ start: end - 1, end: next + 1 });
    if (end >= text.length) break;
    start = next;
  }
  return { comments, opaque: mergeSorted(opaque, comments) };
}

/** JSON / JSONC: `"..."` with `\` escapes, `//` and `/* *\/` comments. */
function scanJson(text: string): LexicalScan {
  return scanClike(text, false, false);
}

function scanText(family: CommentFamily, text: string): LexicalScan {
  switch (family) {
    case 'sql':
      return scanSql(text);
    case 'js':
      return scanJs(text);
    case 'clike':
      return scanClike(text, true, true);
    case 'xml':
      return scanXml(text);
    case 'cgul':
      return scanCgul(text);
    case 'properties':
      return scanProperties(text);
    case 'xsc-json':
    case 'hdi-json':
      return scanJson(text);
    default:
      return { comments: [], opaque: [] };
  }
}

function lineEnd(text: string, from: number): number {
  let e = from;
  while (e < text.length && text[e] !== '\n' && text[e] !== '\r') e++;
  return e;
}

function nextLineStart(text: string, end: number): number {
  if (text[end] === '\r' && text[end + 1] === '\n') return end + 2;
  return end + 1;
}

function mergeSorted(a: readonly Span[], b: readonly Span[]): Span[] {
  return [...a, ...b].sort((x, y) => x.start - y.start);
}

// ---------------------------------------------------------------------------------------------------------------
// Directives (§3) and native pragmas (§4)

type DirectiveKind = 'disable-next-line' | 'disable-file' | 'disable' | 'enable' | 'comment-pragma';

interface Directive {
  readonly kind: DirectiveKind;
  /** Upper-case `rule_ref`s; `ALL` for an empty list. */
  readonly refs: readonly string[];
  readonly comment: CommentSpan;
  /** Offset after the last rule reference (or after the keyword): where §5 appends a rule. */
  readonly listEnd: number;
  /** The list uses `,` separators. */
  readonly commas: boolean;
}

const DIRECTIVE_RE = /^hanasql-analyze-(disable-next-line|disable-file|disable|enable)(?![\w-])/i;
const COMMENT_PRAGMA_RE = /^@AnalyzerSuppress\s*\(([^)]*)\)/i;

function parseDirective(text: string, comment: CommentSpan): Directive | undefined {
  let i = comment.bodyStart;
  while (i < comment.bodyEnd && (text[i] === ' ' || text[i] === '\t' || (comment.block && (text[i] === '*' || /\s/.test(text[i]))))) i++;
  const body = text.slice(i, comment.bodyEnd);

  const pragma = COMMENT_PRAGMA_RE.exec(body);
  if (pragma) {
    const refs = pragma[1].split(',').map((s) => unquote(s)).filter(Boolean);
    return { kind: 'comment-pragma', refs: refs.length > 0 ? refs : ['ALL'], comment, listEnd: i + pragma[0].length, commas: true };
  }

  const m = DIRECTIVE_RE.exec(body);
  if (!m) return undefined;
  const kind = m[1].toLowerCase() as DirectiveKind;
  const listStart = i + m[0].length;
  let listLimit = lineEnd(text, listStart);
  if (listLimit > comment.bodyEnd) listLimit = comment.bodyEnd;
  const reason = text.indexOf('--', listStart);
  if (reason !== -1 && reason < listLimit) listLimit = reason;
  const raw = text.slice(listStart, listLimit);
  const refs = raw.split(/[\s,]+/).filter(Boolean).map((r) => r.toUpperCase());
  const trimmedEnd = listStart + raw.replace(/[\s,]+$/, '').length;
  return { kind, refs: refs.length > 0 ? refs : ['ALL'], comment, listEnd: trimmedEnd, commas: raw.includes(',') };
}

function unquote(raw: string): string {
  return raw.trim().replace(/^['"]|['"]$/g, '').trim().toUpperCase();
}

interface Suppression extends Span {
  readonly refs: readonly string[];
}

interface DocumentScan {
  readonly family: CommentFamily;
  readonly scan: LexicalScan;
  readonly lines: LineIndex;
  readonly lineStarts: readonly number[];
  /** Per line: holds a character that is neither whitespace nor part of a comment. */
  readonly codeLine: readonly boolean[];
  readonly directives: readonly Directive[];
}

function computeLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}

function scanDocument(text: string, languageId: string): DocumentScan {
  const family = commentFamily(languageId, text);
  const scan = scanText(family, text);
  const lines = new LineIndex(text);
  const lineStarts = computeLineStarts(text);
  const codeLine = new Array<boolean>(lineStarts.length).fill(false);
  let ci = 0;
  let line = 0;
  for (let i = 0; i < text.length; ) {
    const c = scan.comments[ci];
    if (c && i >= c.start) {
      i = Math.max(i + 1, c.end);
      ci++;
      line = lines.lineAt(i);
      continue;
    }
    const ch = text[i];
    if (ch === '\n') line++;
    else if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\f' && ch !== '\v' && ch !== BOM) codeLine[line] = true;
    i++;
  }
  const directives: Directive[] = [];
  for (const c of scan.comments) {
    const d = parseDirective(text, c);
    if (d) directives.push(d);
  }
  return { family, scan, lines, lineStarts, codeLine, directives };
}

function lineSpan(doc: DocumentScan, text: string, line: number): Span {
  const start = doc.lineStarts[line];
  return { start, end: lineEnd(text, start) };
}

/** The first code line after `line`, or `undefined`. */
function nextCodeLine(doc: DocumentScan, line: number): number | undefined {
  for (let l = line + 1; l < doc.codeLine.length; l++) if (doc.codeLine[l]) return l;
  return undefined;
}

function directiveRanges(text: string, doc: DocumentScan): Suppression[] {
  const out: Suppression[] = [];
  const open = new Map<string, Directive>();
  const ownAndNextLine = (d: Directive, refs: readonly string[]): void => {
    const commentLine = doc.lines.lineAt(d.comment.start);
    out.push({ ...lineSpan(doc, text, commentLine), refs });
    nextLine(d, refs);
  };
  const nextLine = (d: Directive, refs: readonly string[]): void => {
    const target = nextCodeLine(doc, doc.lines.lineAt(Math.max(d.comment.start, d.comment.end - 1)));
    if (target !== undefined) out.push({ ...lineSpan(doc, text, target), refs });
  };

  for (const d of doc.directives) {
    switch (d.kind) {
      case 'disable-file':
        out.push({ start: 0, end: text.length, refs: d.refs });
        break;
      case 'disable-next-line':
        nextLine(d, d.refs);
        break;
      case 'comment-pragma':
        ownAndNextLine(d, d.refs);
        break;
      case 'disable':
        for (const r of d.refs) if (!open.has(r)) open.set(r, d);
        break;
      case 'enable': {
        const closing = d.refs.includes('ALL') ? [...open.keys()] : d.refs.filter((r) => open.has(r));
        for (const r of closing) {
          const from = open.get(r)!;
          out.push({ start: from.comment.start, end: d.comment.end, refs: [r] });
          open.delete(r);
        }
        break;
      }
    }
  }
  // `disable` without a later `enable`: its own line and the next code line (§3.2)
  for (const [r, d] of open) ownAndNextLine(d, [r]);
  return out;
}

const upper = (t: Token | undefined): string => (t && t.type === 'word' ? t.text.toUpperCase() : '');

/** Native `@AnalyzerSuppress` / `@pushscope` / `@popscope` ranges over SQL code tokens (§4.2). */
function pragmaRanges(text: string, code: readonly Token[]): Suppression[] {
  const out: Suppression[] = [];
  const depth: number[] = new Array<number>(code.length);
  let d = 0;
  for (let i = 0; i < code.length; i++) {
    if (code[i].text === ')') d = Math.max(0, d - 1);
    depth[i] = d;
    if (code[i].text === '(') d++;
  }
  const isPragma = (i: number): boolean =>
    code[i]?.text === '@' && code[i + 1]?.type === 'word' && code[i + 2]?.text === '(' && code[i + 1].start === code[i].end;
  const closeOf = (open: number): number => {
    for (let k = open + 1; k < code.length; k++) if (code[k].text === ')' && depth[k] === depth[open]) return k;
    return code.length - 1;
  };
  const stringsIn = (from: number, to: number): string[] =>
    code.slice(from, to).filter((t) => t.type === 'string').map((t) => unquote(t.text));

  const scopes: { start: number; refs: string[] }[] = [];
  let pending: string[] = [];
  for (let i = 0; i < code.length; i++) {
    if (isPragma(i)) {
      const name = upper(code[i + 1]);
      const close = closeOf(i + 2);
      if (name === 'ANALYZERSUPPRESS') {
        pending.push(...stringsIn(i + 3, close));
      } else if (name === 'PUSHSCOPE') {
        const refs: string[] = [];
        for (let k = i + 3; k < close; k++) {
          if (isPragma(k) && upper(code[k + 1]) === 'ANALYZERSUPPRESS') {
            const inner = closeOf(k + 2);
            refs.push(...stringsIn(k + 3, inner));
            k = inner;
          }
        }
        scopes.push({ start: code[close].end, refs });
      } else if (name === 'POPSCOPE') {
        const scope = scopes.pop();
        if (scope && scope.refs.length > 0) out.push({ start: scope.start, end: code[i].start, refs: scope.refs });
      }
      i = close;
      continue;
    }
    if (pending.length > 0) {
      out.push({ start: code[i].start, end: pragmaTargetEnd(code, depth, i), refs: pending });
      pending = [];
    }
  }
  for (const scope of scopes) if (scope.refs.length > 0) out.push({ start: scope.start, end: text.length, refs: scope.refs });
  return out;
}

/** End offset of the parameter, block head or statement a single pragma before `code[t]` covers (§4.2). */
function pragmaTargetEnd(code: readonly Token[], depth: readonly number[], t: number): number {
  const d0 = depth[t];
  const last = code[code.length - 1].end;
  if (d0 > 0) {
    // a parameter: up to the next `,` of the list or the `)` that ends it
    for (let j = t + 1; j < code.length; j++) {
      if ((code[j].text === ',' && depth[j] === d0) || (code[j].text === ')' && depth[j] === d0 - 1)) return code[j - 1].end;
    }
    return last;
  }
  const head = upper(code[t]);
  if (head === 'LOOP' || head === 'BEGIN') return code[t].end;
  const stopWord = head === 'IF' ? 'THEN' : head === 'WHILE' || head === 'FOR' ? 'DO' : undefined;
  let caseDepth = 0;
  for (let j = t + (stopWord ? 1 : 0); j < code.length; j++) {
    if (depth[j] !== d0) continue;
    const w = upper(code[j]);
    if (w === 'CASE') caseDepth++;
    else if (w === 'END' && caseDepth > 0) {
      caseDepth--;
      continue;
    }
    if (caseDepth > 0) continue;
    if (stopWord) {
      if (w === stopWord) return code[j].end;
    } else if (code[j].text === ';') {
      return code[j].end;
    } else if (j > t && (w === 'BEGIN' || w === 'END')) {
      return code[j - 1].end;
    }
  }
  return last;
}

// ---------------------------------------------------------------------------------------------------------------
// Matching (§4.4)

/** SAP Code Analyzer rule names that stand for `HANA-*` rules besides the diagnostic's own SAP ID. */
const SAP_RULE_MAP: Readonly<Record<string, readonly string[]>> = {
  UNCHECKED_SQL_INJECTION_SAFETY: ['HANA-SEC-001', 'HANA-SEC-002', 'HANA-SEC-005'],
  USE_OF_DYNAMIC_SQL: ['HANA-SEC-001', 'HANA-SEC-003', 'HANA-PERF-006'],
  USE_OF_CE_FUNCTIONS: ['HANA-PERF-001', 'HANA-PERF-002'],
  DML_STATEMENTS_IN_LOOPS: ['HANA-PERF-005'],
  USE_OF_DDL_STATEMENT: ['HANA-PERF-006'],
  USE_OF_WITH_HINT_CLAUSE: ['HANA-PERF-006'],
  ROW_COUNT_AFTER_SELECT: ['HANA-LINT-002'],
  ROW_COUNT_AFTER_DYNAMIC_SQL: ['HANA-LINT-002'],
  COMMIT_OR_ROLLBACK_IN_DYNAMIC_SQL: ['HANA-PERF-006'],
  USE_OF_SELECT_IN_SCALAR_UDF: ['HANA-PERF-019'],
  USE_OF_UNASSIGNED_SCALAR_VARIABLE: ['HANA-LINT-004'],
  UNNECESSARY_VARIABLE: ['HANA-LINT-005', 'HANA-LINT-006'],
};

/** `SAP.USE_OF_CE_FUNCTIONS.PERFORMANCE` -> `USE_OF_CE_FUNCTIONS`. */
function sapRuleName(ref: string): string | undefined {
  return /^SAP\.([A-Z0-9_]+)(?:\.[A-Z0-9_]+)?$/.exec(ref.toUpperCase())?.[1];
}

function refMatches(ref: string, d: AnalyzerDiagnostic): boolean {
  if (ref === 'ALL' || ref === d.ruleId.toUpperCase() || ref === d.category.toUpperCase()) return true;
  const name = sapRuleName(ref);
  if (!name) return false;
  if (d.sapCode && sapRuleName(d.sapCode) === name) return true;
  return SAP_RULE_MAP[name]?.includes(d.ruleId) ?? false;
}

const MAY_SUPPRESS_RE = /hanasql-analyze-|analyzersuppress/i;

/** All suppression ranges of a document: comment directives (§3) and, in SQL, native pragmas (§4). */
function suppressionRanges(text: string, doc: DocumentScan): Suppression[] {
  const ranges = directiveRanges(text, doc);
  if (doc.scan.codeTokens) ranges.push(...pragmaRanges(text, doc.scan.codeTokens));
  return ranges;
}

/** Drops the diagnostics a directive or pragma of `text` covers (§3.1 *Coverage*). */
export function filterSuppressedDiagnostics(
  text: string,
  languageId: string,
  diagnostics: readonly AnalyzerDiagnostic[]
): AnalyzerDiagnostic[] {
  if (diagnostics.length === 0) return [];
  if (!MAY_SUPPRESS_RE.test(text)) return [...diagnostics];
  const ranges = suppressionRanges(text, scanDocument(text, languageId));
  if (ranges.length === 0) return [...diagnostics];
  return diagnostics.filter(
    (d) => !ranges.some((r) => d.start >= r.start && d.start <= r.end && r.refs.some((ref) => refMatches(ref, d)))
  );
}

// ---------------------------------------------------------------------------------------------------------------
// `hanasql.analyze.rules` (§2)

const RULE_SETTINGS = new Set<RuleSetting>(['off', 'error', 'warning', 'information', 'hint']);

/** Reads a `hanasql.analyze.rules` value: upper-case rule IDs to `off` or a severity; other entries are dropped. */
export function resolveRuleSettings(raw: unknown): Readonly<Record<string, RuleSetting>> {
  const out: Record<string, RuleSetting> = {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const v = typeof value === 'string' ? value.toLowerCase() : '';
    if (RULE_SETTINGS.has(v as RuleSetting)) out[key.trim().toUpperCase()] = v as RuleSetting;
  }
  return out;
}

/**
 * Rules that report only when `hanasql.analyze.rules` gives them a severity (rule-suppression.md §2): what they
 * find is valid code that may be intended.
 */
export const DEFAULT_OFF_RULES: ReadonlySet<string> = new Set(['HANA-LINT-403', 'HANA-LINT-409']);

/**
 * Drops the rules set to `off` and the rules off by default that `rules` does not name; re-grades the ones set to
 * a severity.
 */
export function applyRuleSettings(
  diagnostics: readonly AnalyzerDiagnostic[],
  rules: Readonly<Record<string, RuleSetting>> | undefined
): AnalyzerDiagnostic[] {
  const out: AnalyzerDiagnostic[] = [];
  for (const d of diagnostics) {
    const id = d.ruleId.toUpperCase();
    const setting = rules?.[id];
    if (setting === 'off' || (!setting && DEFAULT_OFF_RULES.has(id))) continue;
    out.push(setting && setting !== d.severity ? { ...d, severity: setting as DiagnosticSeverityLevel } : d);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// QuickFixes (§5)

/** `true` when an inserted line at `offset` would not split a string, comment, tag or similar span. */
function isCodePosition(doc: DocumentScan, offset: number): boolean {
  return !doc.scan.opaque.some((s) => s.start < offset && offset < s.end);
}

function appendRule(d: Directive, ruleId: string): CodeFixSuggestion['edits'] {
  const sep = d.commas ? ', ' : ' ';
  return [{ start: d.listEnd, end: d.listEnd, newText: `${sep}${ruleId}` }];
}

/**
 * `Suppress <rule> on this line` and `Suppress <rule> in this file` for a diagnostic of `ruleId` starting at
 * `offset`, where the language family writes comments. The settings action lives in the VS Code provider.
 */
export function suppressionFixes(text: string, languageId: string, ruleId: string, offset: number): CodeFixSuggestion[] {
  const doc = scanDocument(text, languageId);
  const markers = commentMarkers(doc.family);
  if (!markers) return [];
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const id = ruleId.toUpperCase();
  const fixes: CodeFixSuggestion[] = [];
  const lineFix = buildLineFix(text, doc, markers, eol, id, offset);
  if (lineFix) fixes.push({ title: `Suppress ${ruleId} on this line`, kind: 'quickfix', edits: lineFix });
  const fileFix = buildFileFix(text, doc, markers, eol, id);
  if (fileFix) fixes.push({ title: `Suppress ${ruleId} in this file`, kind: 'quickfix', edits: fileFix });
  return fixes;
}

function buildLineFix(
  text: string,
  doc: DocumentScan,
  markers: { readonly open: string; readonly close: string },
  eol: string,
  id: string,
  offset: number
): CodeFixSuggestion['edits'] | undefined {
  const line = doc.lines.lineAt(offset);
  const start = doc.lineStarts[line];
  if (!doc.codeLine[line] || !isCodePosition(doc, start)) return undefined;
  if (doc.family === 'xml' && XML_DECLARATION_LINE_RE.test(text.slice(start, lineEnd(text, start)))) return undefined;

  // the line above holds only a `disable-next-line` directive: add the rule to its list
  if (line > 0) {
    const above = lineSpan(doc, text, line - 1);
    const d = doc.directives.find(
      (x) =>
        x.kind === 'disable-next-line' &&
        x.comment.start >= above.start &&
        x.comment.end <= above.end &&
        text.slice(above.start, x.comment.start).trim() === '' &&
        text.slice(x.comment.end, above.end).trim() === ''
    );
    if (d) return d.refs.includes('ALL') || d.refs.includes(id) ? undefined : appendRule(d, id);
  }
  const indent = /^[ \t]*/.exec(text.slice(start))![0];
  return [{ start, end: start, newText: `${indent}${markers.open} hanasql-analyze-disable-next-line ${id}${markers.close}${eol}` }];
}

function buildFileFix(
  text: string,
  doc: DocumentScan,
  markers: { readonly open: string; readonly close: string },
  eol: string,
  id: string
): CodeFixSuggestion['edits'] | undefined {
  const existing = doc.directives.find((d) => d.kind === 'disable-file');
  if (existing) {
    if (existing.refs.includes('ALL') || existing.refs.includes(id)) return undefined;
    return appendRule(existing, id);
  }
  const comment = `${markers.open} hanasql-analyze-disable-file ${id}${markers.close}`;
  const bom = text.startsWith(BOM) ? 1 : 0;
  if (doc.family === 'xml') {
    const decl = /^\s*<\?xml[\s\S]*?\?>/.exec(text.slice(bom));
    if (decl) {
      const at = bom + decl[0].length;
      return [{ start: at, end: at, newText: `${eol}${comment}` }];
    }
  }
  return [{ start: bom, end: bom, newText: `${comment}${eol}` }];
}
