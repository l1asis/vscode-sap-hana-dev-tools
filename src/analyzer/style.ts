/**
 * Opt-in style consistency rules `HANA-STYLE-001` .. `005` (`docs/specs/diagnostics/style-rules.md`)
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: not-equal operator spelling, keyword / function / data type case and
 * comma position, against the file's dominant form or the formatter settings. Pure TypeScript.
 */
import { isKeyValueArtifact } from '../formatter/detect';
import { SQL_LANGUAGES } from '../formatter/dispatch';
import { classifyWords, type WordClass } from '../formatter/formatter';
import { tokenize, type Token } from '../formatter/tokenizer';
import { hasForeignLanguageProcedureBody } from './syntax';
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

const RULE_NOT_EQUAL = 'HANA-STYLE-001';
const RULE_COMMA = 'HANA-STYLE-005';

type CasedClass = Exclude<WordClass, 'ident'>;
type CaseForm = 'upper' | 'lower' | 'mixed';
type CommaForm = 'trailing' | 'leading';

interface CaseRule {
  readonly ruleId: string;
  readonly setting: 'keywordCase' | 'functionCase' | 'dataTypeCase';
  /** `Keyword` / `keywords` */
  readonly one: string;
  readonly many: string;
}

/** §3.3: word class -> rule. */
const CASE_RULES: Readonly<Record<CasedClass, CaseRule>> = {
  keyword: { ruleId: 'HANA-STYLE-002', setting: 'keywordCase', one: 'Keyword', many: 'keywords' },
  function: { ruleId: 'HANA-STYLE-003', setting: 'functionCase', one: 'Function name', many: 'function names' },
  type: { ruleId: 'HANA-STYLE-004', setting: 'dataTypeCase', one: 'Data type', many: 'data types' },
};

/** The rule IDs of this module. */
export const STYLE_RULE_IDS: readonly string[] = [
  RULE_NOT_EQUAL,
  CASE_RULES.keyword.ruleId,
  CASE_RULES.function.ruleId,
  CASE_RULES.type.ruleId,
  RULE_COMMA,
];

interface Occurrence<F extends string> {
  readonly token: Token;
  readonly form: F;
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

// ---------------------------------------------------------------------------------------------------------------
// HANA-STYLE-001

function notEqualDiagnostics(tokens: readonly Token[], prefs: StylePreferences, formatterMode: boolean): AnalyzerDiagnostic[] {
  const occ: Occurrence<'<>' | '!='>[] = [];
  for (const t of tokens) {
    if (t.type === 'op' && (t.text === '<>' || t.text === '!=')) occ.push({ token: t, form: t.text });
  }
  const fromSetting = formatterMode && prefs.notEqualOperator !== 'preserve';
  const target = fromSetting ? (prefs.notEqualOperator as '<>' | '!=') : dominantForm(occ, ['<>', '!=']);
  if (!target) return [];
  const out: AnalyzerDiagnostic[] = [];
  for (const o of occ) {
    if (o.form === target) continue;
    const message = fromSetting
      ? `Not-equal operator '${o.form}' differs from hanasql.format.notEqualOperator '${target}'.`
      : `Not-equal operator '${o.form}' differs from '${target}' used elsewhere in this file.`;
    out.push(
      hint(RULE_NOT_EQUAL, o.token, message, {
        title: `Change '${o.form}' to '${target}'`,
        kind: 'quickfix',
        isPreferred: true,
        edits: [{ start: o.token.start, end: o.token.end, newText: target }],
      })
    );
  }
  if (out.length > 1) attachDocumentFix(out, `Change every '${target === '<>' ? '!=' : '<>'}' in this file to '${target}'`);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// HANA-STYLE-002 .. 004

function caseDiagnostics(text: string, tokens: readonly Token[], prefs: StylePreferences, formatterMode: boolean): AnalyzerDiagnostic[] {
  const classes = classifyWords(text);
  const byClass: Record<CasedClass, Occurrence<CaseForm>[]> = { keyword: [], function: [], type: [] };
  for (const t of tokens) {
    // a `::SYSVAR` name follows keywordCase (sql-formatting.md §7.1); the span and the edit cover the name
    const word: Token | undefined =
      t.type === 'word' ? t : t.type === 'sysvar' ? { ...t, text: t.text.slice(2), start: t.start + 2 } : undefined;
    if (!word) continue;
    const cls = t.type === 'sysvar' ? 'keyword' : classes.get(t.start);
    if (!cls) continue;
    const form = caseForm(word.text);
    if (form) byClass[cls].push({ token: word, form });
  }

  const out: AnalyzerDiagnostic[] = [];
  for (const cls of ['keyword', 'function', 'type'] as const) {
    const rule = CASE_RULES[cls];
    const setting = prefs[rule.setting];
    const fromSetting = formatterMode && setting !== 'preserve';
    const occ = byClass[cls];
    const target = fromSetting ? (setting as 'upper' | 'lower') : dominantForm(occ, ['upper', 'lower']);
    if (!target) continue;
    const ruleOut: AnalyzerDiagnostic[] = [];
    for (const o of occ) {
      if (o.form === target) continue;
      const word = o.token.text;
      const fixed = target === 'upper' ? word.toUpperCase() : word.toLowerCase();
      const message = fromSetting
        ? `${rule.one} '${word}' is not in ${target} case (hanasql.format.${rule.setting}).`
        : `${rule.one} '${word}' is not in ${target} case like the other ${rule.many} in this file.`;
      ruleOut.push(
        hint(rule.ruleId, o.token, message, {
          title: `Change '${word}' to '${fixed}'`,
          kind: 'quickfix',
          isPreferred: true,
          edits: [{ start: o.token.start, end: o.token.end, newText: fixed }],
        })
      );
    }
    if (ruleOut.length > 1) attachDocumentFix(ruleOut, `Change every ${singular(rule.many)} in this file to ${target} case`);
    out.push(...ruleOut);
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

function commaDiagnostics(text: string, tokens: readonly Token[], prefs: StylePreferences, formatterMode: boolean): AnalyzerDiagnostic[] {
  const lines = new LineIndex(text);
  const occ: (Occurrence<CommaForm> & { readonly prev: Token; readonly next: Token })[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== 'punct' || t.text !== ',') continue;
    const form = commaForm(lines, tokens[i - 1], t, tokens[i + 1]);
    if (form) occ.push({ token: t, form, prev: tokens[i - 1], next: tokens[i + 1] });
  }
  const target = formatterMode ? prefs.commaPosition : dominantForm(occ, ['trailing', 'leading']);
  if (!target) return [];
  const where = (f: CommaForm): string => (f === 'trailing' ? 'end' : 'start');
  const out: AnalyzerDiagnostic[] = [];
  for (const o of occ) {
    if (o.form === target) continue;
    const message = formatterMode
      ? `Comma at the ${where(o.form)} of the line (hanasql.format.commaPosition is '${target}').`
      : `Comma at the ${where(o.form)} of the line; the other line breaks in this file put the comma at the ${where(target)} of the line.`;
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
    out.push(hint(RULE_COMMA, o.token, message, fix));
  }
  if (out.length > 1) attachDocumentFix(out, `Move every comma in this file to the ${where(target)} of the line`);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Document-wide fixes (§4)

/** Adds one shared `refactor` fix with the preferred edits of all `diags` (one rule) to each of them. */
function attachDocumentFix(diags: AnalyzerDiagnostic[], title: string): void {
  const fix: CodeFixSuggestion = { title, kind: 'refactor', edits: diags.flatMap((d) => d.fixes[0].edits) };
  for (let i = 0; i < diags.length; i++) diags[i] = { ...diags[i], fixes: [diags[i].fixes[0], fix] };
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

/** `HANA-STYLE-001` .. `005` on a SQL, SQLScript or DDL-style document (§3.1). */
export function analyzeStyle(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  const mode = ctx.options?.styleConsistency ?? DEFAULT_ANALYZER_OPTIONS.styleConsistency;
  if (mode === 'off') return [];
  const { languageId, text } = ctx;
  if (!STYLE_LANGUAGES.has(languageId)) return [];
  if (DUAL_KV_LANGUAGES.has(languageId) && isKeyValueArtifact(text)) return [];
  const prefs: StylePreferences = { ...DEFAULT_ANALYZER_OPTIONS.stylePreferences, ...ctx.options?.stylePreferences };
  const formatterMode = mode === 'formatter';
  const tokens = styleTokens(text);
  if (tokens.length === 0) return [];
  return [
    ...notEqualDiagnostics(tokens, prefs, formatterMode),
    ...caseDiagnostics(text, tokens, prefs, formatterMode),
    ...commaDiagnostics(text, tokens, prefs, formatterMode),
  ];
}
