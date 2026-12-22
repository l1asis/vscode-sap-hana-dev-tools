/**
 * Split and join SQL string literals `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` (`docs/specs/diagnostics/sql-intellisense.md`
 * §10). Pure: no `vscode` import. The code action provider in `providers.ts` maps the offsets to ranges.
 *
 * A split turns `'ab'` into `'a' || 'b'` and a join does the reverse. Both are offered only where the value of the
 * expression stays the same: in expression positions (§10.3), never next to an operator that binds more tightly
 * than `||`, never around a part that ABAP VARCHAR mode would read as empty, and within the 5000-character limit of
 * a `VARCHAR` concatenation (SQL Reference, "Operators" § String Operators).
 */
import { type Token } from '../formatter/tokenizer';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import { TYPED_LITERAL_WORDS } from '../analyzer/keyword-sets';
import { characterPrefix, readStringLiteral, type StringLiteral } from '../analyzer/string-literals';
import { type TextEditSpan } from '../analyzer/types';

export interface StringLiteralRefactorOptions {
  /** One indent level of the SQL formatter: a tab or `indentWidth` spaces. */
  readonly indentUnit: string;
  /** The document's line break. */
  readonly eol: string;
  /** `hanasql.format.spacesAroundOperators`: ` || ` instead of `||`. */
  readonly spacesAroundOperators: boolean;
}

export type StringLiteralRefactorKind = 'split' | 'split-line' | 'join';

export interface StringLiteralRefactor {
  readonly kind: StringLiteralRefactorKind;
  readonly title: string;
  readonly edits: readonly TextEditSpan[];
}

export const STRING_REFACTOR_TITLES: Readonly<Record<StringLiteralRefactorKind, string>> = {
  split: 'Split string literal',
  'split-line': 'Split string literal onto a new line',
  join: 'Join string literals',
};

/** The longest value of a `VARCHAR` concatenation (SQL Reference, "Operators" § String Operators). */
const VARCHAR_CONCAT_LIMIT = 5000;

/** Operators that bind more tightly than `||` (SQL Reference, "Operators" § Operator Precedence). */
const TIGHTER_OPERATORS: ReadonlySet<string> = new Set(['*', '/', '%', '+', '-']);

const isComment = (t: Token): boolean => t.type === 'lineComment' || t.type === 'blockComment';
const wordOf = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');
const textOf = (t: Token | undefined): string => t?.text ?? '';
const WORD_CHAR = /[\p{L}\p{N}_#$]/u;

/** Split and join refactors for the cursor or selection `[start, end)` (§10.3, §10.4). */
export function stringLiteralRefactors(
  text: string,
  start: number,
  end: number,
  options: StringLiteralRefactorOptions
): StringLiteralRefactor[] {
  const table = sqlScriptSymbolsOf(text);
  const all = table.tokens;
  const code = all.filter((t) => !isComment(t));
  const ci = code.findIndex((t) => t.type === 'string' && t.start <= start && end <= t.end);
  if (ci < 0) return [];
  const out: StringLiteralRefactor[] = [];
  if (start === end) {
    const split = splitEdits(text, code, ci, start, options);
    if (split) out.push(...split);
  }
  const join = joinEdit(all, code, ci);
  if (join) out.push({ kind: 'join', title: STRING_REFACTOR_TITLES.join, edits: [join] });
  return out;
}

/** The literal `code[i]` can be split or joined at all (§10.2). */
function characterLiteral(code: readonly Token[], i: number): StringLiteral | null {
  const lit = readStringLiteral(code[i]);
  if (!lit || !lit.closed || characterPrefix(lit) === null) return null;
  if (TYPED_LITERAL_WORDS.has(wordOf(code[i - 1]))) return null;
  return lit;
}

function splitEdits(
  text: string,
  code: readonly Token[],
  ci: number,
  cursor: number,
  options: StringLiteralRefactorOptions
): StringLiteralRefactor[] | null {
  const lit = characterLiteral(code, ci);
  if (!lit || cursor <= lit.open + 1 || cursor >= lit.close) return null;
  if (characterPrefix(lit) === '' && lit.value.length > VARCHAR_CONCAT_LIMIT) return null;
  if (!inExpressionPosition(text, code, ci)) return null;
  const at = splitPoint(text, lit, cursor);
  if (at === null) return null;
  const left = text.slice(lit.open + 1, at).replace(/''/g, "'");
  const right = text.slice(at, lit.close).replace(/''/g, "'");
  if (left === ' ' || right === ' ') return null;

  const op = options.spacesAroundOperators ? ' || ' : '||';
  const reopen = `${lit.prefix}'`;
  const lineStart = text.lastIndexOf('\n', lit.open - 1) + 1;
  const lead = /^[ \t]*/.exec(text.slice(lineStart, lit.open))?.[0] ?? '';
  const lineOp = options.spacesAroundOperators ? '|| ' : '||';
  // the parentheses that the line opens before the literal, as the formatter counts them (`sql-formatting.md` §4.6)
  let depth = 0;
  for (const t of code.slice(0, ci)) {
    if (t.start < lineStart) continue;
    if (t.text === '(' || t.text === '[') depth++;
    else if ((t.text === ')' || t.text === ']') && depth > 0) depth--;
  }
  const indent = lead + options.indentUnit.repeat(1 + depth);
  return [
    { kind: 'split', title: STRING_REFACTOR_TITLES.split, edits: [{ start: at, end: at, newText: `'${op}${reopen}` }] },
    {
      kind: 'split-line',
      title: STRING_REFACTOR_TITLES['split-line'],
      edits: [{ start: at, end: at, newText: `'${options.eol}${indent}${lineOp}${reopen}` }],
    },
  ];
}

/**
 * The split point for the cursor (§10.3): out of a `''` pair, then out of a `:name` / `?n` placeholder, which
 * Rename reads per literal (§8.3 row 11). Anywhere else it is the cursor. `null` when the point would be an edge of
 * the value.
 */
function splitPoint(text: string, lit: StringLiteral, cursor: number): number | null {
  const first = lit.open + 1;
  const last = lit.close;
  let at = cursor;
  for (let k = first; k < last; k++) {
    if (text[k] !== "'") continue;
    if (at === k + 1) {
      at = k + 2 < last ? k + 2 : k;
      break;
    }
    k++;
  }
  const isWord = (k: number): boolean => k >= first && k < last && WORD_CHAR.test(text[k]);
  if (isWord(at)) {
    let w = at;
    while (isWord(w - 1)) w--;
    const s = w - 1;
    const sign = s >= first && (text[s] === '?' || (text[s] === ':' && text[s - 1] !== ':'));
    if (sign) {
      if (s > first) {
        at = s;
      } else {
        let e = at;
        while (isWord(e)) e++;
        at = e;
      }
    }
  }
  return at > first && at < last ? at : null;
}

/** `code[ci]` stands in one of the expression positions of §10.3. */
function inExpressionPosition(text: string, code: readonly Token[], ci: number): boolean {
  const prev = code[ci - 1];
  const next = code[ci + 1];
  const p = textOf(prev);
  const n = textOf(next);
  // 1. operand of a concatenation
  if ((p === '||' && !TIGHTER_OPERATORS.has(n)) || (n === '||' && !TIGHTER_OPERATORS.has(p))) return true;
  // 2. the SQL of dynamic SQL
  const execKw = wordOf(prev) === 'EXEC' || (wordOf(prev) === 'IMMEDIATE' && wordOf(code[ci - 2]) === 'EXECUTE');
  if (execKw && (!next || n === ';' || ['INTO', 'USING', 'READS'].includes(wordOf(next)))) return true;
  if (n !== ';') return false;
  // 5. the message of SIGNAL / RESIGNAL
  if (p === '=' && wordOf(code[ci - 2]) === 'MESSAGE_TEXT' && wordOf(code[ci - 3]) === 'SET') return true;
  if (p !== '=' && p !== ':=' && wordOf(prev) !== 'DEFAULT') return false;
  const lit = code[ci];
  const table = sqlScriptSymbolsOf(text);
  // 3. the value of a scalar assignment in a SQLScript body
  if (
    p !== 'DEFAULT' &&
    table.occurrences.some((o) => o.row === 4 && o.statement && o.statement.start < lit.start && o.statement.end === lit.end)
  ) {
    return true;
  }
  // 4. the default of a variable declaration
  return table.symbols.some(
    (s) =>
      (s.kind === 'variable' || s.kind === 'header-declaration') &&
      s.detail.initializer !== undefined &&
      s.detail.initializer.operator !== '=>' &&
      s.detail.initializer.value.start === lit.start &&
      s.detail.initializer.value.end === lit.end
  );
}

/** The join of the run of literals around `code[ci]` (§10.4). */
function joinEdit(all: readonly Token[], code: readonly Token[], ci: number): TextEditSpan | null {
  const self = characterLiteral(code, ci);
  if (!self) return null;
  const prefix = characterPrefix(self);
  const fits = (i: number): boolean => {
    const lit = readStringLiteral(code[i]);
    return !!lit && lit.closed && characterPrefix(lit) === prefix;
  };
  let i = ci;
  while (textOf(code[i - 1]) === '||' && fits(i - 2)) i -= 2;
  let j = ci;
  while (textOf(code[j + 1]) === '||' && fits(j + 2)) j += 2;
  if (TIGHTER_OPERATORS.has(textOf(code[i - 1])) || TYPED_LITERAL_WORDS.has(wordOf(code[i - 1]))) i += 2;
  if (TIGHTER_OPERATORS.has(textOf(code[j + 1]))) j -= 2;
  if (j - i < 2 || ci < i || ci > j) return null;

  const from = code[i].start;
  const to = code[j].end;
  if (all.some((t) => isComment(t) && t.start >= from && t.end <= to)) return null;
  const literals: StringLiteral[] = [];
  for (let k = i; k <= j; k += 2) literals.push(readStringLiteral(code[k])!);
  if (literals.some((l) => l.value === '' || l.value === ' ')) return null;
  if (prefix === '' && literals.reduce((n, l) => n + l.value.length, 0) > VARCHAR_CONCAT_LIMIT) return null;
  return { start: from, end: to, newText: `${literals[0].prefix}'${literals.map((l) => l.body).join('')}'` };
}
