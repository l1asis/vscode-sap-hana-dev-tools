/**
 * String literals of SAP HANA SQL / SQLScript `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` and static SQL strings
 * (`docs/specs/diagnostics/sql-intellisense.md` §10).
 *
 * A character string constant is `'...'` or `N'...'`, a binary one `X'...'`; `''` inside stands for one quote
 * (SQL Reference, "Data Types" § Typed Constants). A static SQL string is one closed character literal, or a `||`
 * chain of closed character literals with the same prefix and nothing else (§10.5). The dynamic SQL checks read its
 * joined value as they read a single literal.
 */
import { type Token } from '../formatter/tokenizer';

export interface StringLiteral {
  /** Prefix as written: `''`, `N`, `n`, `X` or `x`. */
  readonly prefix: string;
  /** Offset of the opening quote, in the coordinates of the token. */
  readonly open: number;
  /** Offset of the closing quote; the token end for an unclosed literal. */
  readonly close: number;
  /** The last quote closes the literal (it is not the second quote of a `''` pair). */
  readonly closed: boolean;
  /** The text between the quotes, escapes as written. */
  readonly body: string;
  /** `body` with `''` read as `'`. */
  readonly value: string;
}

/** Reads a `string` token of the SQL tokenizer; `null` for any other token. */
export function readStringLiteral(tok: Token | undefined): StringLiteral | null {
  if (!tok || tok.type !== 'string') return null;
  const t = tok.text;
  const q = t.indexOf("'");
  if (q < 0) return null;
  let closed = false;
  for (let k = q + 1; k < t.length; k++) {
    if (t[k] !== "'") continue;
    if (t[k + 1] === "'") {
      k++;
      continue;
    }
    closed = k === t.length - 1;
    break;
  }
  const bodyEnd = closed ? t.length - 1 : t.length;
  const body = t.slice(q + 1, bodyEnd);
  return {
    prefix: t.slice(0, q),
    open: tok.start + q,
    close: tok.start + bodyEnd,
    closed,
    body,
    value: body.replace(/''/g, "'"),
  };
}

/** `''` or `'N'` for a character string literal, `null` for a binary one. */
export function characterPrefix(lit: StringLiteral): '' | 'N' | null {
  const p = lit.prefix.toUpperCase();
  return p === '' || p === 'N' ? p : null;
}

/**
 * The literals of a static SQL string: `codeTokens[from, to)` is `S1 { || Si }` where every `Si` is a closed
 * character string literal with the prefix of `S1`. `null` for anything else, so a concatenation with a variable,
 * a function call or a binary literal is not static.
 */
export function staticStringLiterals(codeTokens: readonly Token[], from: number, to: number): StringLiteral[] | null {
  if (to <= from || (to - from) % 2 === 0) return null;
  const out: StringLiteral[] = [];
  let prefix: '' | 'N' | null = null;
  for (let i = from; i < to; i++) {
    if ((i - from) % 2 === 1) {
      if (codeTokens[i].text !== '||') return null;
      continue;
    }
    const lit = readStringLiteral(codeTokens[i]);
    if (!lit || !lit.closed) return null;
    const p = characterPrefix(lit);
    if (p === null || (prefix !== null && p !== prefix)) return null;
    prefix = p;
    out.push(lit);
  }
  return out;
}

/** The value of a static SQL string. */
export function joinedValue(literals: readonly StringLiteral[]): string {
  return literals.map((l) => l.value).join('');
}

/** An `EXEC` or `EXECUTE IMMEDIATE` statement, by token indexes: its keyword and its argument. */
export interface ExecStatement {
  readonly at: number;
  readonly arg: number;
  /** The end (exclusive) of the string literals that the argument starts with; `arg` without one. */
  readonly end: number;
  /** The text is built at run time: the argument is not a string literal alone, or literals joined by `||`. */
  readonly built: boolean;
}

/** The `EXEC` and `EXECUTE IMMEDIATE` statements of `codeTokens` (sql-intellisense.md §14.3). */
export function execStatements(codeTokens: readonly Token[]): ExecStatement[] {
  const word = (k: number): string => (codeTokens[k]?.type === 'word' ? codeTokens[k].text.toUpperCase() : '');
  const out: ExecStatement[] = [];
  for (let at = 0; at < codeTokens.length; at++) {
    const immediate = word(at) === 'EXECUTE' && word(at + 1) === 'IMMEDIATE';
    if (!immediate && (word(at) !== 'EXEC' || !codeTokens[at + 1] || codeTokens[at + 1].text === ';')) continue;
    const arg = immediate ? at + 2 : at + 1;
    const end = staticStringRunEnd(codeTokens, arg);
    out.push({ at, arg, end, built: end === arg || codeTokens[end]?.text === '||' });
  }
  return out;
}

/**
 * The end (exclusive) of the static SQL string that starts at `codeTokens[from]`: the longest `S1 { || Si }` run of
 * closed character literals with one prefix. `from` when `codeTokens[from]` is not such a literal.
 */
export function staticStringRunEnd(codeTokens: readonly Token[], from: number): number {
  const first = readStringLiteral(codeTokens[from]);
  const prefix = first?.closed ? characterPrefix(first) : null;
  if (prefix === null) return from;
  let end = from + 1;
  while (codeTokens[end]?.text === '||') {
    const lit = readStringLiteral(codeTokens[end + 1]);
    if (!lit?.closed || characterPrefix(lit) !== prefix) break;
    end += 2;
  }
  return end;
}
