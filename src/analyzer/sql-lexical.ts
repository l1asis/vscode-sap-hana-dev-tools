/**
 * SQL / SQLScript lexical integrity checks (`HANA-SYN-005`, `HANA-SYN-006`, `HANA-SYN-024` punctuation).
 *
 * Runs on the uncollapsed token stream of one SQL section, after the delimiter pass. Platform scope:
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` — SAP HANA SQL / SQLScript share one lexical grammar
 * (see `docs/specs/grammars/sql-sqlscript.md` §2).
 */
import { RESERVED } from '../formatter/keywords';
import { type Token } from '../formatter/tokenizer';
import { type AnalyzerDiagnostic, type CodeFixSuggestion } from './types';
import { matchKeywordTypo, matchTypoCase } from './typo';
import {
  CURSOR_ATTRIBUTES,
  END_SUFFIXES,
  RESERVED_AFTER_DOT,
  SQLSCRIPT_ANNOTATIONS,
} from './keyword-sets';

export interface SqlLexicalOptions {
  /** All tokens of the section, comments included (`collapseFormatOff: false`). */
  readonly tokens: readonly Token[];
  readonly text: string;
  readonly baseOffset: number;
  /** Token start offsets already blamed by `HANA-SYN-003` (unclosed / unmatched delimiters). */
  readonly skipStarts: ReadonlySet<number>;
  /** Lines (relative to the section) holding a broken quoted identifier (`HANA-SYN-001`). */
  readonly brokenLines: ReadonlySet<number>;
  readonly lineOf: (offset: number) => number;
  readonly diagnostics: AnalyzerDiagnostic[];
}

function isComment(t: Token | undefined): boolean {
  return t !== undefined && (t.type === 'lineComment' || t.type === 'blockComment');
}

function describe(tok: Token): string {
  const text = tok.text.length > 24 ? `${tok.text.slice(0, 21)}...` : tok.text;
  return `'${text}'`;
}

function charName(ch: string): string {
  const code = ch.codePointAt(0) ?? 0;
  if (code < 0x20 || code > 0x7e) {
    return `'${ch}' (U+${code.toString(16).toUpperCase().padStart(4, '0')})`;
  }
  return `'${ch}'`;
}

function removeFix(title: string, start: number, end: number): CodeFixSuggestion {
  return { title, kind: 'quickfix', isPreferred: true, edits: [{ start, end, newText: '' }] };
}

function replaceFix(title: string, start: number, end: number, newText: string): CodeFixSuggestion {
  return { title, kind: 'quickfix', isPreferred: true, edits: [{ start, end, newText }] };
}

/**
 * A number that ends by itself, so that a word may follow it directly: with digits after its point (`1.5`, `.5`,
 * `1.5e2`) or with a signed exponent (`1e+2`, `1.e-2`). Not `1`, `1e2`, `1.e2`, `.5e2` or `0x1F` (sql-sqlscript.md §2).
 */
const SELF_ENDING_NUMBER = /^(?:[0-9]+\.[0-9]+(?:[eE][0-9]+)?|\.[0-9]+|(?:[0-9]+\.?[0-9]*|\.[0-9]+)[eE][+-][0-9]+)$/;

/** SAP HANA reads the number `num` and the token `next` right after it as two tokens. */
function endsBefore(num: Token, next: Token): boolean {
  return next.type === 'qident' || (next.type === 'word' && /^[A-Za-z_]/.test(next.text) && SELF_ENDING_NUMBER.test(num.text));
}

/** Typographic quotes and backticks, with the ASCII delimiter a pair of them stands for. */
const TYPOGRAPHIC_QUOTES: Readonly<Record<string, { readonly ascii: string }>> = {
  '‘': { ascii: "'" },
  '’': { ascii: "'" },
  '“': { ascii: '"' },
  '”': { ascii: '"' },
  '`': { ascii: '"' },
};

function characterMessage(ch: string): string {
  if (ch === '`') return "Backtick '`' is not valid in SQL; quote identifiers with \" (\"name\").";
  if (TYPOGRAPHIC_QUOTES[ch]) return `Typographic quote ${charName(ch)} is not valid in SQL; use ASCII ' for strings or " for identifiers.`;
  return `Unexpected character ${charName(ch)} in SQL.`;
}

/** Returns `true` for tokens that may legally appear on the left of a member-access `.`. */
function isDotOperandLeft(t: Token | undefined): boolean {
  if (!t) return false;
  if (t.type === 'word' || t.type === 'qident' || t.type === 'var' || t.type === 'sysvar') return true;
  return t.text === ')' || t.text === ']';
}

/**
 * `code[open]` is the `(` of a table variable column list `<tv>.(<col>, ...)`: a list of column names
 * followed by `.INSERT(` / `.UPDATE(` or by an index `[<n>]`. `tokens` are code tokens (no comments).
 */
export function isTableVariableColumnList(tokens: readonly Token[], open: number): boolean {
  if (tokens[open]?.text !== '(' || tokens[open].wsBefore) return false;
  let j = open + 1;
  for (;;) {
    const t = tokens[j];
    if (!t || (t.type !== 'word' && t.type !== 'qident')) return false;
    j++;
    if (tokens[j]?.text === ',') {
      j++;
      continue;
    }
    if (tokens[j]?.text !== ')') return false;
    break;
  }
  const after = tokens[j + 1];
  if (after?.text === '[') return true;
  const method = tokens[j + 2];
  return after?.text === '.' && method?.type === 'word' && /^(?:INSERT|UPDATE)$/i.test(method.text) && tokens[j + 3]?.text === '(';
}

/**
 * `tokens[i]` starts the `...` of the any table type `TABLE(...)` as the type of a routine parameter (SAP HANA SQLScript
 * Reference for SAP HANA Platform, "Any Table Type Parameter" § Syntax): the `...` alone between the parentheses, after
 * `<name> TABLE`, in the parameter list of a `PROCEDURE` or `FUNCTION` header (library members included). `tokens` are
 * code tokens (no comments), where `...` is the glued run `..` `.`.
 */
export function isAnyTableType(tokens: readonly Token[], i: number): boolean {
  const word = (k: number): string => (tokens[k]?.type === 'word' ? tokens[k].text.toUpperCase() : '');
  const isName = (k: number): boolean => tokens[k]?.type === 'qident' || (tokens[k]?.type === 'word' && !RESERVED.has(word(k)));
  const [dots, dot] = [tokens[i], tokens[i + 1]];
  if (dots?.text !== '..' || dot?.text !== '.' || dot.wsBefore || tokens[i + 2]?.text !== ')') return false;
  if (tokens[i - 1]?.text !== '(' || word(i - 2) !== 'TABLE' || !isName(i - 3)) return false;
  // The enclosing `(` is the parameter list of a routine: `PROCEDURE | FUNCTION <name> (`
  let depth = 0;
  let open = i - 2;
  for (; open >= 0; open--) {
    const t = tokens[open].text;
    if (t === ')' || t === ']') depth++;
    else if ((t === '(' || t === '[') && depth-- === 0) break;
  }
  if (open < 1 || tokens[open].text !== '(') return false;
  let k = open - 1;
  if (!isName(k)) return false;
  while (tokens[k - 1]?.text === '.' && isName(k - 2)) k -= 2;
  return word(k - 1) === 'PROCEDURE' || word(k - 1) === 'FUNCTION';
}

/**
 * `tokens[i]` is the `END` of a validity column `GENERATED ALWAYS AS ROW END` (SAP HANA SQL Reference Guide for SAP
 * HANA Platform, "CREATE TABLE Statement (Data Definition)" § Syntax Elements, `<system_versioned_table_definition>`):
 * part of a column definition, it closes no `BEGIN` or `CASE` block. `tokens` are code tokens (no comments).
 */
export function isGeneratedRowEnd(tokens: readonly Token[], i: number): boolean {
  const up = (k: number): string => (tokens[k]?.type === 'word' ? tokens[k].text.toUpperCase() : '');
  return up(i) === 'END' && up(i - 1) === 'ROW' && up(i - 2) === 'AS';
}

/** The words after the `FOR` of a query clause: `FOR UPDATE`, `FOR JSON`, `FOR SYSTEM_TIME AS OF ...`. */
export const QUERY_FOR = /^(?:UPDATE|SHARE|JSON|XML|SYSTEM_TIME|APPLICATION_TIME)$/;

/**
 * The kind word after the `END` at `k` (`IF`, `FOR`, `WHILE`, `LOOP`, `CASE`), or `''` when the `END` stands alone. It
 * does before a `FOR` clause of the query: `... WHERE a = CASE ... END FOR UPDATE`. After `END FOR` without its `;`, an
 * `UPDATE` statement names its table: `END FOR UPDATE t SET ...`. The word can also be the end label of the loop
 * (`update: FOR ... END FOR update;`): then a `;` stands before the `END`.
 */
export function endKindWord(tokens: readonly Token[], k: number): string {
  const up = (j: number): string => (tokens[j]?.type === 'word' ? tokens[j].text.toUpperCase() : '');
  const kind = up(k + 1);
  if (!END_SUFFIXES.has(kind) && kind !== 'CASE') return '';
  if (kind !== 'FOR' || !QUERY_FOR.test(up(k + 2))) return kind;
  const after = tokens[k + 3];
  if (tokens[k - 1]?.text === ';' && after?.text === ';') {
    for (let j = k - 3; j >= 0; j--) if (up(j) === up(k + 2) && tokens[j + 1].text === ':' && up(j + 2) === 'FOR') return kind;
  }
  const updates = up(k + 2) === 'UPDATE' && !!after && !/^[;)]$/.test(after.text) && !/^(?:OF|WAIT|NOWAIT|IGNORE|WITH)$/.test(up(k + 3));
  return updates ? kind : '';
}

/**
 * The `CASE` at `k` starts a `CASE JOIN`, not a `CASE` expression: `JOIN` follows it, or it follows the second side of a
 * join cardinality (`LEFT OUTER MANY TO ONE CASE WHEN ...`, where the `JOIN` is missing).
 */
export function isCaseJoinAt(T: readonly Token[], k: number): boolean {
  const up = (j: number): string => (T[j]?.type === 'word' ? T[j].text.toUpperCase() : '');
  if (up(k) !== 'CASE' || T[k - 1]?.text === '.') return false;
  if (up(k + 1) === 'JOIN') return true;
  const side = up(k - 1);
  return (side === 'MANY' || side === 'ONE') && up(side === 'ONE' && up(k - 2) === 'EXACT' ? k - 3 : k - 2) === 'TO';
}

/**
 * The `CASE` at `k` belongs to `CASE SENSITIVE | INSENSITIVE IDENTITY` of an identity provider (`HANA-SYN-020`): it opens
 * no block and has no `END`.
 */
export function isIdentityCaseAt(T: readonly Token[], k: number): boolean {
  const up = (j: number): string => (T[j]?.type === 'word' ? T[j].text.toUpperCase() : '');
  return up(k) === 'CASE' && (up(k + 1) === 'SENSITIVE' || up(k + 1) === 'INSENSITIVE') && up(k + 2) === 'IDENTITY';
}

/** Returns `true` for tokens that may legally appear on the right of a member-access `.`. */
function isDotOperandRight(t: Token | undefined): boolean {
  if (!t) return false;
  if (t.type === 'word') {
    const up = t.text.toUpperCase();
    return !RESERVED.has(up) || RESERVED_AFTER_DOT.has(up);
  }
  if (t.type === 'qident') return true;
  return t.text === '*';
}

interface PragmaInRun {
  /** Code token indexes of the `@` and of the pragma's last token (its name, or its `)`). */
  readonly at: number;
  readonly last: number;
  readonly scope: boolean;
}

/**
 * `HANA-SYN-005` item 5: in a run of pragmas before one declaration or statement, every pragma scope (`@pushscope`,
 * `@popscope`) comes before the first single pragma (SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript
 * Pragmas" § Limitations). A scope after a single pragma of its run is reported, with a QuickFix that moves the run's
 * single pragmas after its scopes. A scope in a parameter list or between `AS` and `BEGIN` gets the header parser's
 * message instead (`sql-context.ts`).
 */
function checkPragmaRuns(
  code: readonly Token[],
  text: string,
  baseOffset: number,
  blocked: (tok: Token) => boolean,
  push: (ruleId: string, severity: 'error', message: string, start: number, end: number, fixes: readonly CodeFixSuggestion[]) => void
): void {
  const isPragma = (k: number): boolean =>
    code[k]?.type === 'other' && code[k].text === '@' && code[k + 1]?.type === 'word' && !code[k + 1].wsBefore;
  /** The pragma at `k`, or `null` when its `(` is not closed. */
  const pragmaAt = (k: number): PragmaInRun | null => {
    const scope = /^(?:PUSHSCOPE|POPSCOPE)$/i.test(code[k + 1].text);
    if (code[k + 2]?.text !== '(') return { at: k, last: k + 1, scope };
    for (let j = k + 2, depth = 0; j < code.length; j++) {
      if (code[j].text === '(') depth++;
      else if (code[j].text === ')' && --depth === 0) return { at: k, last: j, scope };
      else if (code[j].text === ';') return null;
    }
    return null;
  };

  for (let k = 0; k < code.length; k++) {
    if (!isPragma(k)) continue;
    const run: PragmaInRun[] = [];
    let j = k;
    while (isPragma(j)) {
      const p = pragmaAt(j);
      if (!p) break;
      run.push(p);
      j = p.last + 1;
    }
    k = Math.max(k, j - 1);
    const firstSingle = run.findIndex((p) => !p.scope);
    if (firstSingle < 0 || !run.slice(firstSingle).some((p) => p.scope)) continue;
    if (run.some((p) => blocked(code[p.at]))) continue;

    const piece = (p: PragmaInRun): string => text.slice(code[p.at].start, code[p.last].end);
    const ordered = [...run.filter((p) => p.scope), ...run.filter((p) => !p.scope)];
    let reordered = piece(ordered[0]);
    for (let n = 1; n < run.length; n++) reordered += text.slice(code[run[n - 1].last].end, code[run[n].at].start) + piece(ordered[n]);
    const from = code[run[0].at].start;
    const to = code[run[run.length - 1].last].end;
    const fix = replaceFix('Move single pragmas after the pragma scopes', baseOffset + from, baseOffset + to, reordered);
    const single = `@${code[run[firstSingle].at + 1].text}`;
    for (const p of run.slice(firstSingle + 1)) {
      if (!p.scope) continue;
      push('HANA-SYN-005', 'error', `Pragma scope '@${code[p.at + 1].text}' must come before the single pragma '${single}'.`, code[p.at].start, code[p.at + 1].end, [fix]);
    }
  }
}

/**
 * Lexical integrity checks:
 * - `HANA-SYN-005`: `//` line comments (SQL only supports `--` and `/* ... *\/`) and characters outside the
 *   SQL lexical grammar (`&`, `|`, `\`, `~`, `^`, `!`, `` ` ``, typographic quotes, unknown `@` pragmas, ...).
 *   The SQL Reference defines only `=`, `>`, `<`, `>=`, `<=`, `!=`, `<>` comparisons, so `~=` / `^=` are invalid too.
 * - `HANA-SYN-006`: missing whitespace between adjacent tokens (`"T"alias`, `'s'AS`, `1.5AS`, `123abc`) and unquoted
 *   object names containing `::` (`com.acme::tbl`).
 * - `HANA-SYN-024`: consecutive commas (`,,`), leading commas after `(`, trailing commas before `;`, and stray
 *   `.` separators (`,.`, `...`, `a..` outside `FOR i IN a..b` ranges).
 */
export function checkSqlLexicalIntegrity(opts: SqlLexicalOptions): void {
  const { tokens, text, baseOffset, skipStarts, brokenLines, lineOf, diagnostics } = opts;

  const blocked = (tok: Token): boolean => skipStarts.has(tok.start) || brokenLines.has(lineOf(tok.start));

  const push = (
    ruleId: string,
    severity: 'error' | 'warning',
    message: string,
    start: number,
    end: number,
    fixes: readonly CodeFixSuggestion[] = []
  ): void => {
    diagnostics.push({
      ruleId,
      category: 'syntax',
      severity,
      message,
      start: baseOffset + start,
      end: baseOffset + end,
      fixes,
    });
  };

  /**
   * QuickFixes for a character outside the SQL grammar. Deterministic, preferred: a typographic quote or
   * backtick pair on one line becomes an ASCII `'...'` / `"..."` pair, a dash becomes `-`, and `~=` / `^=` become
   * `!=`. Any other character, or a quote without a partner, gets a non-preferred `Remove`: removing `&` from
   * `a & b` would leave a valid but different `a b`.
   */
  const characterFixes = (i: number): CodeFixSuggestion[] => {
    const tok = tokens[i];
    const ch = tok.text;
    const quote = TYPOGRAPHIC_QUOTES[ch];
    if (quote) {
      const line = lineOf(tok.start);
      const sameKind = tokens.filter((t) => t.type === 'other' && TYPOGRAPHIC_QUOTES[t.text]?.ascii === quote.ascii && lineOf(t.start) === line);
      const k = sameKind.indexOf(tok);
      const partner = sameKind[k % 2 === 0 ? k + 1 : k - 1];
      if (partner) {
        const [open, close] = k % 2 === 0 ? [tok, partner] : [partner, tok];
        return [
          {
            title: `Replace with ASCII ${quote.ascii}...${quote.ascii}`,
            kind: 'quickfix',
            isPreferred: true,
            edits: [
              { start: baseOffset + open.start, end: baseOffset + open.end, newText: quote.ascii },
              { start: baseOffset + close.start, end: baseOffset + close.end, newText: quote.ascii },
            ],
          },
        ];
      }
    } else if (ch === '–' || ch === '—' || ch === '−') {
      return [replaceFix(`Replace ${charName(ch)} with '-'`, baseOffset + tok.start, baseOffset + tok.end, '-')];
    } else if ((ch === '~' || ch === '^') && tokens[i + 1]?.text === '=' && !tokens[i + 1].wsBefore) {
      return [replaceFix(`Replace '${ch}=' with '!='`, baseOffset + tok.start, baseOffset + tokens[i + 1].end, '!=')];
    }
    return [{ ...removeFix(`Remove ${charName(ch)}`, baseOffset + tok.start, baseOffset + tok.end), isPreferred: false }];
  };

  // Code-only view (comments removed) for neighbour lookups that must skip comments.
  const code: Token[] = [];
  const codeIndexOf = new Map<Token, number>();
  for (const t of tokens) {
    if (isComment(t)) continue;
    codeIndexOf.set(t, code.length);
    code.push(t);
  }

  checkPragmaRuns(code, text, baseOffset, blocked, push);

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];

    // 1. `//` line comments are not SQL comments.
    if (tok.type === 'lineComment' && tok.text.startsWith('//')) {
      if (brokenLines.has(lineOf(tok.start))) continue;
      push(
        'HANA-SYN-005',
        'error',
        "'//' is not a valid SQL comment; use '--' for line comments or '/* ... */' for block comments.",
        tok.start,
        tok.end,
        [replaceFix("Replace '//' with '--'", baseOffset + tok.start, baseOffset + tok.start + 2, '--')]
      );
      continue;
    }
    if (isComment(tok) || blocked(tok)) continue;

    const next = tokens[i + 1];

    // 2. Characters outside the SQL lexical grammar.
    if (tok.type === 'other') {
      const ch = tok.text;
      if (ch === '@' && next?.type === 'word' && !next.wsBefore) {
        if (SQLSCRIPT_ANNOTATIONS.has(next.text.toUpperCase())) {
          i++;
          continue;
        }
        // A pragma typo is the only unknown pragma with one obvious meaning.
        const known = matchKeywordTypo(next.text, [...SQLSCRIPT_ANNOTATIONS]);
        const spelled = known ? matchTypoCase(next.text, known) : '';
        push(
          'HANA-SYN-005',
          'error',
          known ? `Unknown SQLScript pragma '@${next.text}'. Did you mean '@${spelled}'?` : `Unknown SQLScript pragma '@${next.text}'.`,
          tok.start,
          next.end,
          known ? [replaceFix(`Replace '@${next.text}' with '@${spelled}'`, baseOffset + next.start, baseOffset + next.end, spelled)] : []
        );
        i++;
        continue;
      }
      push('HANA-SYN-005', 'error', characterMessage(ch), tok.start, ch === '~' || ch === '^' ? (next?.text === '=' && !next.wsBefore ? next.end : tok.end) : tok.end, characterFixes(i));
      if ((ch === '~' || ch === '^') && next?.text === '=' && !next.wsBefore) i++;
      continue;
    }

    // 3. Glued tokens (no whitespace or comment between them).
    if (next && !next.wsBefore && !isComment(next) && !blocked(next)) {
      const leftDelimited = tok.type === 'qident' || tok.type === 'string';
      const rightOperand =
        next.type === 'word' || next.type === 'qident' || next.type === 'string' || next.type === 'number';
      if ((leftDelimited || tok.type === 'number') && rightOperand) {
        const leftKind = tok.type === 'qident' ? 'quoted identifier' : tok.type === 'string' ? 'string literal' : 'numeric literal';
        push(
          'HANA-SYN-006',
          tok.type === 'number' && !endsBefore(tok, next) ? 'error' : 'warning',
          `Missing whitespace between ${leftKind} ${describe(tok)} and ${describe(next)}.`,
          tok.start,
          next.end,
          [replaceFix('Insert space', baseOffset + tok.end, baseOffset + tok.end, ' ')]
        );
        i++;
        continue;
      }

      // Unquoted object name containing `::` (`com.acme.app::tbl` → `"com.acme.app::tbl"`).
      if (tok.type === 'word' && next.type === 'sysvar' && !CURSOR_ATTRIBUTES.has(next.text.slice(2).toUpperCase())) {
        let first = i;
        while (
          first >= 2 &&
          tokens[first - 1].text === '.' &&
          !tokens[first].wsBefore &&
          !tokens[first - 1].wsBefore &&
          tokens[first - 2].type === 'word'
        ) {
          first -= 2;
        }
        const start = tokens[first].start;
        const name = text.slice(start, next.end);
        push(
          'HANA-SYN-006',
          'error',
          `Object name '${name}' contains '::' and must be a quoted identifier.`,
          start,
          next.end,
          [replaceFix(`Quote as "${name}"`, baseOffset + start, baseOffset + next.end, `"${name}"`)]
        );
        i++;
        continue;
      }
    }

    // 4. Comma hygiene.
    if (tok.text === ',' && tok.type === 'punct') {
      const ci = codeIndexOf.get(tok) ?? -1;
      const prevCode = ci > 0 ? code[ci - 1] : undefined;
      const nextCode = code[ci + 1];
      if (prevCode?.text === ',' && prevCode.type === 'punct') continue; // reported with the run start
      if (nextCode?.text === ',' && nextCode.type === 'punct') {
        let last = ci + 1;
        while (code[last + 1]?.text === ',' && code[last + 1].type === 'punct') last++;
        const runStart = code[ci + 1];
        const runEnd = code[last];
        if (blocked(runStart)) continue;
        push(
          'HANA-SYN-024',
          'error',
          last === ci + 1 ? "Consecutive ',' separators; missing list element." : `${last - ci + 1} consecutive ',' separators; missing list elements.`,
          runStart.start,
          runEnd.end,
          [removeFix("Remove extra ','", baseOffset + tok.end, baseOffset + runEnd.end)]
        );
        continue;
      }
      if (prevCode?.text === '(') {
        push('HANA-SYN-024', 'error', "Leading ',' after '('; missing list element.", tok.start, tok.end, [
          removeFix("Remove leading ','", baseOffset + tok.start, baseOffset + tok.end),
        ]);
        continue;
      }
      if (nextCode?.text === ';') {
        push('HANA-SYN-024', 'error', "Trailing ',' before ';'.", tok.start, tok.end, [
          removeFix("Remove trailing ','", baseOffset + tok.start, baseOffset + tok.end),
        ]);
      }
      continue;
    }

    // 5. Stray `.` separators.
    if (tok.type === 'punct' && (tok.text === '.' || tok.text === '..')) {
      const ci = codeIndexOf.get(tok) ?? -1;
      const prevCode = ci > 0 ? code[ci - 1] : undefined;
      const nextCode = code[ci + 1];
      const prevIsDot = prevCode?.type === 'punct' && (prevCode.text === '.' || prevCode.text === '..');
      if (prevIsDot && !tok.wsBefore) continue; // reported with the run start
      const nextIsDot = nextCode?.type === 'punct' && (nextCode.text === '.' || nextCode.text === '..') && !nextCode.wsBefore;
      if (nextIsDot) {
        if (isAnyTableType(code, ci)) continue; // `IN it TABLE(...)`
        let last = ci + 1;
        while (code[last + 1]?.type === 'punct' && (code[last + 1].text === '.' || code[last + 1].text === '..') && !code[last + 1].wsBefore) {
          last++;
        }
        const runText = text.slice(tok.start, code[last].end);
        push('HANA-SYN-024', 'error', `Unexpected '${runText}'; only a single '.' separates name parts and '..' separates range bounds.`, tok.start, code[last].end);
        continue;
      }
      if (tok.text === '.') {
        if (isDotOperandLeft(prevCode) && isTableVariableColumnList(code, ci + 1)) continue;
        // `CREATE VIRTUAL TABLE t AT <remote_source>.'<path>'`: a file path of an SQL on Files source (§4.16)
        const beforeName = code[ci - 2];
        if (
          nextCode?.type === 'string' &&
          (prevCode?.type === 'word' || prevCode?.type === 'qident') &&
          beforeName?.type === 'word' &&
          beforeName.text.toUpperCase() === 'AT'
        ) {
          continue;
        }
        if (!isDotOperandLeft(prevCode) || !isDotOperandRight(nextCode)) {
          const side = !isDotOperandLeft(prevCode) ? 'before' : 'after';
          push('HANA-SYN-024', 'error', `Stray '.' separator; missing name part ${side} '.'.`, tok.start, tok.end, [
            removeFix("Remove '.'", baseOffset + tok.start, baseOffset + tok.end),
          ]);
        }
      }
    }
  }
}

/**
 * Drops follow-up diagnostics from other rules that start inside a span already blamed by a lexical
 * diagnostic, or that blame the token right after it on the same line (`a & b` must not also report a
 * missing operator before `b`), so one corrupted token does not cascade into several reports.
 */
export function dedupeLexicalCascade(diagnostics: AnalyzerDiagnostic[], fromIndex: number, text: string, baseOffset: number): void {
  const LEXICAL = new Set(['HANA-SYN-005', 'HANA-SYN-006']);
  const spans = diagnostics.filter((d) => LEXICAL.has(d.ruleId)).map((d) => [d.start, d.end] as const);
  if (spans.length === 0) return;
  const adjacent = (end: number, start: number): boolean =>
    start >= end && /^[ 	]*$/.test(text.slice(end - baseOffset, start - baseOffset));
  for (let k = diagnostics.length - 1; k >= fromIndex; k--) {
    const d = diagnostics[k];
    if (LEXICAL.has(d.ruleId)) continue;
    if (spans.some(([s, e]) => (d.start >= s && d.start < e) || adjacent(e, d.start))) diagnostics.splice(k, 1);
  }
}

/** The indexes `[first, last)` of the tokens inside the offsets `[start, end)`. */
export function tokenRange(code: readonly Token[], start: number, end: number): [number, number] {
  let first = 0;
  let hi = code.length;
  while (first < hi) {
    const mid = (first + hi) >> 1;
    if (code[mid].start < start) first = mid + 1;
    else hi = mid;
  }
  let last = first;
  while (last < code.length && code[last].end <= end) last++;
  return [first, last];
}
