/**
 * Opt-in style consistency rules `HANA-STYLE-001` .. `006` (`docs/specs/diagnostics/style-rules.md`)
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: not-equal operator spelling, keyword / function / data type / identifier case
 * and comma position, against the file's dominant form or the formatter settings. Pure TypeScript.
 *
 * The rules run on checked texts (§3.1): the whole document, the SQL of a Classic key-value `query` / `reset_by`
 * value `[XSC]` (§3.5), or each section body of a `.hdbmigrationtable` `[HDI]` (§3.6). Occurrences of all checked
 * texts of a document decide one dominant form per rule; spans and edits map back to the document.
 */
import { isKeyValueArtifact } from '../formatter/detect';
import { SQL_LANGUAGES } from '../formatter/dispatch';
import { classifyWords, type WordClass } from '../formatter/formatter';
import { splitMigrationTable } from '../formatter/migration-table';
import { tokenize, type Token } from '../formatter/tokenizer';
import { mapEmbeddedDiagnostics, type EmbeddedSql } from './embedded-sql';
import { filterSuppressedDiagnostics } from './suppression';
import { classicKvEmbeddedSql, hasForeignLanguageProcedureBody } from './syntax';
import {
  DEFAULT_ANALYZER_OPTIONS,
  LineIndex,
  type AnalyzerContext,
  type AnalyzerDiagnostic,
  type CodeFixSuggestion,
  type StylePreferences,
  type TextEditSpan,
} from './types';

const STYLE_LANGUAGES = new Set<string>(['sql', ...SQL_LANGUAGES]);
const DUAL_KV_LANGUAGES = new Set(['hdbtable', 'hdbstructure', 'hdbview', 'hdbsequence']);
/** Classic key-value languages whose `query` / `reset_by` value is SQL (§3.5). */
const KV_SQL_LANGUAGES = new Set(['hdbview', 'hdbsequence']);

const RULE_NOT_EQUAL = 'HANA-STYLE-001';
const RULE_COMMA = 'HANA-STYLE-005';

type CaseForm = 'upper' | 'lower' | 'mixed';
type CommaForm = 'trailing' | 'leading';

interface CaseRule {
  readonly ruleId: string;
  readonly setting: 'keywordCase' | 'functionCase' | 'dataTypeCase' | 'identifierCase';
  /** `Keyword` / `keywords` */
  readonly one: string;
  readonly many: string;
  /** Reports in `formatter` mode with a setting other than `preserve` only (§2). */
  readonly formatterOnly: boolean;
}

/** §3.3: word class -> rule. */
const CASE_RULES: Readonly<Record<WordClass, CaseRule>> = {
  keyword: { ruleId: 'HANA-STYLE-002', setting: 'keywordCase', one: 'Keyword', many: 'keywords', formatterOnly: false },
  function: { ruleId: 'HANA-STYLE-003', setting: 'functionCase', one: 'Function name', many: 'function names', formatterOnly: false },
  type: { ruleId: 'HANA-STYLE-004', setting: 'dataTypeCase', one: 'Data type', many: 'data types', formatterOnly: false },
  ident: { ruleId: 'HANA-STYLE-006', setting: 'identifierCase', one: 'Identifier', many: 'identifiers', formatterOnly: true },
};
const CASE_CLASSES = ['keyword', 'function', 'type', 'ident'] as const;

/** The rule IDs of this module. */
export const STYLE_RULE_IDS: readonly string[] = [
  RULE_NOT_EQUAL,
  CASE_RULES.keyword.ruleId,
  CASE_RULES.function.ruleId,
  CASE_RULES.type.ruleId,
  RULE_COMMA,
  CASE_RULES.ident.ruleId,
];

/** A checked text (§3.1). */
interface Segment {
  readonly text: string;
  /** The code tokens the rules see (§3.1). */
  readonly tokens: readonly Token[];
  /** Maps offsets of `text` to document offsets; absent when `text` is the document itself. */
  readonly emb?: EmbeddedSql;
  /** The SQL's own comments suppress here; the document scan sees them as part of a string (§3.5). */
  readonly suppressInside: boolean;
}

interface Occurrence<F extends string> {
  readonly seg: Segment;
  readonly token: Token;
  readonly form: F;
}

/** A diagnostic in the offsets of its segment. */
interface Pending {
  readonly seg: Segment;
  readonly diag: AnalyzerDiagnostic;
}

/** The diagnostics of one rule and the title of its document-wide fix (§4). */
interface RuleResult {
  readonly pending: readonly Pending[];
  readonly allTitle: string;
}

/**
 * §3.2: the form that wins among `candidates` (most occurrences; on a tie the one that occurs first), or
 * `null` when no occurrence has a candidate form.
 */
function dominantForm<F extends string>(occurrences: readonly Occurrence<F>[], candidates: readonly [F, F]): F | null {
  const [a, b] = candidates;
  let countA = 0;
  let countB = 0;
  let first: F | null = null;
  for (const o of occurrences) {
    if (o.form === a) countA++;
    else if (o.form === b) countB++;
    else continue;
    first ??= o.form;
  }
  if (countA === countB) return first;
  return countA > countB ? a : b;
}

function caseForm(text: string): CaseForm | null {
  const upper = text.toUpperCase();
  const lower = text.toLowerCase();
  if (upper === lower) return null;
  return text === upper ? 'upper' : text === lower ? 'lower' : 'mixed';
}

function hint(ruleId: string, token: Token, message: string, fix: CodeFixSuggestion): AnalyzerDiagnostic {
  return {
    ruleId,
    category: 'style',
    severity: 'hint',
    message,
    start: token.start,
    end: token.end,
    fixes: [fix],
  };
}

/** The code tokens the rules see (§3.1): no comments, nothing from a foreign-language routine body on. */
function styleTokens(text: string): Token[] {
  const code = tokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const foreign = hasForeignLanguageProcedureBody(code);
  return foreign < 0 ? code : code.filter((t) => t.start < foreign);
}

function segment(text: string, emb: EmbeddedSql | undefined, suppressInside: boolean): Segment {
  return { text, tokens: styleTokens(text), emb, suppressInside };
}

/** The checked texts of a document (§3.1), in document order. */
function checkedTexts(languageId: string, text: string): Segment[] {
  if (languageId === 'hdbmigrationtable') {
    // §3.6: each section body, with document offsets
    return splitMigrationTable(text)
      .filter((s) => s.bodyEnd > s.bodyStart)
      .map((s) => {
        const body = text.slice(s.bodyStart, s.bodyEnd);
        const map = Array.from({ length: body.length + 1 }, (_, k) => s.bodyStart + k);
        return segment(body, { key: 'section', sql: body, map, escape: (t) => t }, false);
      });
  }
  if (!STYLE_LANGUAGES.has(languageId)) return [];
  if (DUAL_KV_LANGUAGES.has(languageId) && isKeyValueArtifact(text)) {
    // §3.5: the SQL of `query` / `reset_by`; other Classic key-value files have none
    if (!KV_SQL_LANGUAGES.has(languageId)) return [];
    return classicKvEmbeddedSql(languageId, text).map((emb) => segment(emb.sql, emb, true));
  }
  return [segment(text, undefined, false)];
}

// ---------------------------------------------------------------------------------------------------------------
// HANA-STYLE-001

function notEqualDiagnostics(segs: readonly Segment[], prefs: StylePreferences, formatterMode: boolean): RuleResult[] {
  const occ: Occurrence<'<>' | '!='>[] = [];
  for (const seg of segs) {
    for (const t of seg.tokens) {
      if (t.type === 'op' && (t.text === '<>' || t.text === '!=')) occ.push({ seg, token: t, form: t.text });
    }
  }
  const fromSetting = formatterMode && prefs.notEqualOperator !== 'preserve';
  const target = fromSetting ? (prefs.notEqualOperator as '<>' | '!=') : dominantForm(occ, ['<>', '!=']);
  if (!target) return [];
  const pending: Pending[] = [];
  for (const o of occ) {
    if (o.form === target) continue;
    const message = fromSetting
      ? `Not-equal operator '${o.form}' differs from hanasql.format.notEqualOperator '${target}'.`
      : `Not-equal operator '${o.form}' differs from '${target}' used elsewhere in this file.`;
    pending.push({
      seg: o.seg,
      diag: hint(RULE_NOT_EQUAL, o.token, message, {
        title: `Change '${o.form}' to '${target}'`,
        kind: 'quickfix',
        isPreferred: true,
        edits: [{ start: o.token.start, end: o.token.end, newText: target }],
      }),
    });
  }
  return [{ pending, allTitle: `Change every '${target === '<>' ? '!=' : '<>'}' in this file to '${target}'` }];
}

// ---------------------------------------------------------------------------------------------------------------
// HANA-STYLE-002 .. 004, 006

/** The word whose case a token carries, and its class (§3.3); the name only for `::SYSVAR` and `:var`. */
function casedWord(t: Token, classes: ReadonlyMap<number, WordClass>): { readonly word: Token; readonly cls: WordClass } | null {
  if (t.type === 'word') {
    const cls = classes.get(t.start);
    return cls ? { word: t, cls } : null;
  }
  if (t.type === 'sysvar') return { word: { ...t, text: t.text.slice(2), start: t.start + 2 }, cls: 'keyword' };
  if (t.type === 'var') return { word: { ...t, text: t.text.slice(1), start: t.start + 1 }, cls: 'ident' };
  return null;
}

function caseDiagnostics(segs: readonly Segment[], prefs: StylePreferences, formatterMode: boolean): RuleResult[] {
  const byClass: Record<WordClass, Occurrence<CaseForm>[]> = { keyword: [], function: [], type: [], ident: [] };
  for (const seg of segs) {
    const classes = classifyWords(seg.text);
    for (const t of seg.tokens) {
      const w = casedWord(t, classes);
      if (!w) continue;
      const form = caseForm(w.word.text);
      if (form) byClass[w.cls].push({ seg, token: w.word, form });
    }
  }

  const out: RuleResult[] = [];
  for (const cls of CASE_CLASSES) {
    const rule = CASE_RULES[cls];
    const setting = prefs[rule.setting];
    const fromSetting = formatterMode && setting !== 'preserve';
    if (rule.formatterOnly && !fromSetting) continue;
    const occ = byClass[cls];
    const target = fromSetting ? (setting as 'upper' | 'lower') : dominantForm(occ, ['upper', 'lower']);
    if (!target) continue;
    const pending: Pending[] = [];
    for (const o of occ) {
      if (o.form === target) continue;
      const word = o.token.text;
      const fixed = target === 'upper' ? word.toUpperCase() : word.toLowerCase();
      const message = fromSetting
        ? `${rule.one} '${word}' is not in ${target} case (hanasql.format.${rule.setting}).`
        : `${rule.one} '${word}' is not in ${target} case like the other ${rule.many} in this file.`;
      pending.push({
        seg: o.seg,
        diag: hint(rule.ruleId, o.token, message, {
          title: `Change '${word}' to '${fixed}'`,
          kind: 'quickfix',
          isPreferred: true,
          edits: [{ start: o.token.start, end: o.token.end, newText: fixed }],
        }),
      });
    }
    out.push({ pending, allTitle: `Change every ${singular(rule.many)} in this file to ${target} case` });
  }
  return out;
}

function singular(many: string): string {
  return many.replace(/s$/, '');
}

// ---------------------------------------------------------------------------------------------------------------
// HANA-STYLE-005

function isHorizontalSpace(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t';
}

/** §3.4 */
function commaForm(lines: LineIndex, prev: Token | undefined, comma: Token, next: Token | undefined): CommaForm | null {
  if (!prev || !next) return null;
  if (prev.type === 'raw' || next.type === 'raw' || prev.text === ',' || next.text === ',') return null;
  const line = lines.lineAt(comma.start);
  const prevLine = lines.lineAt(prev.end);
  const nextLine = lines.lineAt(next.start);
  if (nextLine > line && prevLine === line) return 'trailing';
  if (prevLine < line && nextLine === line) return 'leading';
  return null;
}

/** A trailing comma -> the start of `next`'s line. */
function toLeadingEdits(text: string, prev: Token, comma: Token, next: Token, spaceAfterComma: boolean): TextEditSpan[] {
  let delStart = comma.start;
  while (delStart > prev.end && isHorizontalSpace(text[delStart - 1])) delStart--;
  let delEnd = comma.end;
  let k = comma.end;
  while (isHorizontalSpace(text[k])) k++;
  if (k >= text.length || text[k] === '\n' || text[k] === '\r') delEnd = k;

  const ins = spaceAfterComma ? ', ' : ',';
  const lineStart = text.lastIndexOf('\n', next.start - 1) + 1;
  const indent = text.slice(lineStart, next.start);
  const overIndent = /^[ \t]*$/.test(indent) && indent.endsWith(' '.repeat(ins.length));
  const insertAt = overIndent ? next.start - ins.length : next.start;
  return [
    { start: delStart, end: delEnd, newText: '' },
    { start: insertAt, end: next.start, newText: ins },
  ];
}

/** A leading comma -> the end of `prev`'s line. */
function toTrailingEdits(text: string, prev: Token, comma: Token): TextEditSpan[] {
  const column0 = comma.start === 0 || text[comma.start - 1] === '\n';
  let end = comma.end;
  if (column0) while (isHorizontalSpace(text[end])) end++;
  return [
    { start: prev.end, end: prev.end, newText: ',' },
    { start: comma.start, end, newText: column0 ? '' : ' ' },
  ];
}

function commaDiagnostics(segs: readonly Segment[], prefs: StylePreferences, formatterMode: boolean): RuleResult[] {
  const occ: (Occurrence<CommaForm> & { readonly prev: Token; readonly next: Token })[] = [];
  for (const seg of segs) {
    const lines = new LineIndex(seg.text);
    const { tokens } = seg;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.type !== 'punct' || t.text !== ',') continue;
      const form = commaForm(lines, tokens[i - 1], t, tokens[i + 1]);
      if (form) occ.push({ seg, token: t, form, prev: tokens[i - 1], next: tokens[i + 1] });
    }
  }
  const target = formatterMode ? prefs.commaPosition : dominantForm(occ, ['trailing', 'leading']);
  if (!target) return [];
  const where = (f: CommaForm): string => (f === 'trailing' ? 'end' : 'start');
  const pending: Pending[] = [];
  for (const o of occ) {
    if (o.form === target) continue;
    const message = formatterMode
      ? `Comma at the ${where(o.form)} of the line (hanasql.format.commaPosition is '${target}').`
      : `Comma at the ${where(o.form)} of the line; the other line breaks in this file put the comma at the ${where(target)} of the line.`;
    const { text } = o.seg;
    const fix: CodeFixSuggestion =
      target === 'leading'
        ? {
            title: 'Move comma to the start of the next line',
            kind: 'quickfix',
            isPreferred: true,
            edits: toLeadingEdits(text, o.prev, o.token, o.next, prefs.spaceAfterComma),
          }
        : {
            title: 'Move comma to the end of the previous line',
            kind: 'quickfix',
            isPreferred: true,
            edits: toTrailingEdits(text, o.prev, o.token),
          };
    pending.push({ seg: o.seg, diag: hint(RULE_COMMA, o.token, message, fix) });
  }
  return [{ pending, allTitle: `Move every comma in this file to the ${where(target)} of the line` }];
}

// ---------------------------------------------------------------------------------------------------------------
// Document-wide fixes (§4)

/** Adds one shared `refactor` fix with the preferred edits of all `diags` (one rule) to each of them. */
function attachDocumentFix(diags: AnalyzerDiagnostic[], title: string): void {
  const fix: CodeFixSuggestion = { title, kind: 'refactor', edits: diags.flatMap((d) => d.fixes[0].edits) };
  for (let i = 0; i < diags.length; i++) diags[i] = { ...diags[i], fixes: [diags[i].fixes[0], fix] };
}

/**
 * The diagnostics of one rule in document offsets: suppressed by the SQL's own comments where the segment asks
 * for it (§3.5), mapped back to the document, and given the document-wide fix (§4).
 */
function finishRule(result: RuleResult): AnalyzerDiagnostic[] {
  const out: AnalyzerDiagnostic[] = [];
  let i = 0;
  while (i < result.pending.length) {
    const seg = result.pending[i].seg;
    let diags: AnalyzerDiagnostic[] = [];
    for (; i < result.pending.length && result.pending[i].seg === seg; i++) diags.push(result.pending[i].diag);
    if (seg.suppressInside) diags = filterSuppressedDiagnostics(seg.text, 'hanasql', diags);
    out.push(...(seg.emb ? mapEmbeddedDiagnostics(diags, seg.emb) : diags));
  }
  if (out.length > 1) attachDocumentFix(out, result.allTitle);
  return out;
}

const STYLE_RULE_SET = new Set(STYLE_RULE_IDS);

/**
 * §4: rebuilds the document-wide fix of each style rule from the diagnostics left after suppression and
 * `hanasql.analyze.rules`, so it edits exactly the reported occurrences. Other diagnostics are kept as they are.
 */
export function refreshStyleDocumentFixes(diags: readonly AnalyzerDiagnostic[]): AnalyzerDiagnostic[] {
  const groups = new Map<string, number[]>();
  diags.forEach((d, i) => {
    if (!STYLE_RULE_SET.has(d.ruleId)) return;
    const g = groups.get(d.ruleId);
    if (g) g.push(i);
    else groups.set(d.ruleId, [i]);
  });
  if (groups.size === 0) return [...diags];
  const out = [...diags];
  for (const indexes of groups.values()) {
    const title = indexes.map((i) => diags[i].fixes.find((f) => f.kind === 'refactor')?.title).find((t) => t);
    const group = indexes.map((i) => ({ ...diags[i], fixes: diags[i].fixes.filter((f) => f.kind !== 'refactor') }));
    if (title && group.length > 1) attachDocumentFix(group, title);
    indexes.forEach((i, k) => (out[i] = group[k]));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------

/** `HANA-STYLE-001` .. `006` on the checked texts of a document (§3.1). */
export function analyzeStyle(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  const mode = ctx.options?.styleConsistency ?? DEFAULT_ANALYZER_OPTIONS.styleConsistency;
  if (mode === 'off') return [];
  const segs = checkedTexts(ctx.languageId, ctx.text).filter((s) => s.tokens.length > 0);
  if (segs.length === 0) return [];
  const prefs: StylePreferences = { ...DEFAULT_ANALYZER_OPTIONS.stylePreferences, ...ctx.options?.stylePreferences };
  const formatterMode = mode === 'formatter';
  return [
    ...notEqualDiagnostics(segs, prefs, formatterMode),
    ...caseDiagnostics(segs, prefs, formatterMode),
    ...commaDiagnostics(segs, prefs, formatterMode),
  ].flatMap(finishRule);
}
