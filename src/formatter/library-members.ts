/**
 * The library members of SQLScript code: `[<schema>.]<library>:<member>`, with or without blanks, line breaks and
 * comments around the `:` (sql-sqlscript.md §4.1b) `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 */
import { FUNCTIONS, NO_LIBRARY_NAMES, RESERVED } from './keywords';
import type { Token } from './tokenizer';

/** The token indexes of a library member. `:v` is one token, so there `member` is `colon`. */
export interface LibraryMember {
  /** The schema, or the library without one. */
  readonly start: number;
  readonly library: number;
  readonly colon: number;
  readonly member: number;
  /** It starts a statement: a call without `CALL`, or the target of an assignment. */
  readonly statement: boolean;
}

/** Words that a value follows. A name after any other word has another meaning: `AS a`, `INTO a`. */
const BEFORE_VALUE =
  /^(?:ALL|AND|BETWEEN|BY|CASE|DEFAULT|DISTINCT|ELSE|ELSEIF|ESCAPE|EXEC|HAVING|IF|ILIKE|IMMEDIATE|IN|LIKE|LIKE_REGEXPR|NOT|ON|OR|RETURN|REVERSE|SELECT|THEN|UNTIL|USING|WHEN|WHERE|WHILE)$/;
/** Words that only a call of a member follows. */
const BEFORE_CALL = /^(?:CALL|FROM|JOIN)$/;
const BEFORE_STATEMENT = /^(?:BEGIN|DO|ELSE|EXECUTION|LOOP|THEN|TRANSACTION)$/;
/** Words that a whole condition may follow; `WHEN` only in a searched `CASE`, `AND` not in `BETWEEN`. */
const BEFORE_CONDITION = /^(?:AND|ELSEIF|HAVING|IF|NOT|ON|OR|UNTIL|WHEN|WHERE|WHILE)$/;
/** Words that go on with a condition after its first operand. */
const PREDICATE = /^(?:BETWEEN|COLLATE|ILIKE|IN|IS|LIKE|LIKE_REGEXPR|MEMBER|NOT|SUBMULTISET)$/;
/** Words after a value between `THEN` or `ELSE` and the next part of a `CASE` expression. */
const AFTER_CASE_VALUE = /^(?:ELSE|END|WHEN)$/;

const up = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');
const isName = (t: Token | undefined): t is Token => t?.type === 'qident' || (t?.type === 'word' && !RESERVED.has(t.text.toUpperCase()));

/** The index after the `)` of the `(` at `open`, or the end. */
function afterParen(code: readonly Token[], open: number): number {
  let depth = 0;
  for (let k = open; k < code.length; k++) {
    if (code[k].text === '(') depth++;
    else if (code[k].text === ')' && --depth === 0) return k + 1;
    else if (code[k].text === ';') break;
  }
  return code.length;
}

/**
 * `code[i]` starts `[<schema>.]<library>:<member> =` or `[<schema>.]<library>:<procedure>(` at the start of a statement.
 * Blanks may stand around the `:`, so `lib: v = 1` writes a member and has no label. A member holds one value, so
 * `l: lt = SELECT ...` writes none.
 */
export function isLibraryTarget(code: readonly Token[], i: number): boolean {
  let j = i;
  if (code[j + 1]?.text === '.' && isName(code[j])) j += 2;
  if (!isName(code[j])) return false;
  const at = code[j + 1];
  let after: number;
  if (at?.type === 'var') after = j + 2;
  else if (at?.type === 'punct' && at.text === ':' && isName(code[j + 2])) after = j + 3;
  else return false;
  const op = code[after]?.text;
  if (op === '(') return true;
  if (op !== '=' && op !== ':=') return false;
  // glued, it is meant as a member, also with a query
  return !(code[after - 1].wsBefore && /^(?:SELECT|WITH)$/.test(up(code[after + 1])));
}

/** `BETWEEN <a> AND`: the `AND` at `k` belongs to a `BETWEEN`. */
function endsBetween(code: readonly Token[], k: number): boolean {
  let depth = 0;
  for (let j = k - 1; j >= 0 && code[j].text !== ';'; j--) {
    const x = code[j].text;
    if (x === ')') depth++;
    else if (x === '(' && --depth < 0) return false;
    if (depth > 0) continue;
    if (up(code[j]) === 'BETWEEN') return true;
    if (BEFORE_CONDITION.test(up(code[j])) && up(code[j]) !== 'NOT') return false;
  }
  return false;
}

/**
 * The operand `[from, to)` is a whole condition: `WHERE a :b`, `IF (a :b) THEN`. SAP HANA rejects a member there, also a
 * `BOOLEAN` one. `searched`: the innermost `CASE` has no operand, so conditions follow its `WHEN`.
 */
function isWholeCondition(code: readonly Token[], from: number, to: number, searched: boolean): boolean {
  let a = from - 1;
  let b = to;
  while (code[a]?.text === '(' && code[b]?.text === ')') {
    a--;
    b++;
  }
  const before = up(code[a]);
  if (!BEFORE_CONDITION.test(before) || (before === 'WHEN' && !searched)) return false;
  const next = code[b];
  if (next?.type === 'op' || PREDICATE.test(up(next))) return false;
  return before !== 'AND' || !endsBetween(code, a);
}

/** The names, in upper case, that `USING <library> AS <alias>;` declares. */
function libraryAliases(code: readonly Token[]): ReadonlySet<string> {
  const aliases = new Set<string>();
  for (let k = 0; k < code.length; k++) {
    if (up(code[k]) !== 'USING') continue;
    let as = k + 1;
    while (as < code.length && code[as].text !== ';' && up(code[as]) !== 'AS') as++;
    const alias = code[as + 1];
    // `MERGE INTO t USING s AS a ON ...` declares no library
    if (up(code[as]) === 'AS' && isName(alias) && code[as + 2]?.text === ';') aliases.add(alias.type === 'qident' ? alias.text.slice(1, -1) : up(alias));
    k = as;
  }
  return aliases;
}

/** Reads the member whose `:` is at `colon`. `searched`: see {@link isWholeCondition}. */
function memberAt(code: readonly Token[], colon: number, searched: boolean, aliases: ReadonlySet<string>): LibraryMember | null {
  const t = code[colon];
  const library = colon - 1;
  const lib = code[library];
  if (!isName(lib) || (lib.type === 'word' && lib.text.includes(':'))) return null;
  const member = t.type === 'var' ? colon : colon + 1;
  if (member > colon && !isName(code[member])) return null;
  const start = code[library - 1]?.text === '.' && isName(code[library - 2]) ? library - 2 : library;
  const prev = code[start - 1];
  const w = up(prev);
  const next = code[member + 1];
  const call = next?.text === '(';
  const found = (statement: boolean): LibraryMember => ({ start, library, colon, member, statement });
  if ((!prev || prev.text === ';' || BEFORE_STATEMENT.test(w)) && isLibraryTarget(code, start)) return found(true);
  // `a :b`, `a :"b"`: a `:` as that of a variable, after a keyword or a function that is no alias of `USING`
  const like = member === colon || code[member].start === t.end;
  if (like && lib.end !== t.start && (NO_LIBRARY_NAMES.has(up(lib)) || FUNCTIONS.has(up(lib))) && !aliases.has(up(lib))) return null;
  if (next?.text === '.' || next?.text === '[') return null;
  if (BEFORE_CALL.test(w)) return call ? found(false) : null;
  // the first argument is a table
  if (prev?.text === '(' && up(code[start - 2]) === 'APPLY_FILTER') return null;
  if (!prev || !(prev.type === 'op' || /^(?:\(|,|\[|\.\.)$/.test(prev.text) || BEFORE_VALUE.test(w))) return null;
  // `THEN l: SELCT 1`: the label of a statement, not the value of a `CASE` expression
  if ((w === 'THEN' || w === 'ELSE') && !call && !((next?.type === 'op' && next.text !== '=' && next.text !== ':=') || AFTER_CASE_VALUE.test(up(next)))) return null;
  if (isWholeCondition(code, start, call ? afterParen(code, member + 1) : member + 1, searched)) return null;
  return found(false);
}

const read = new WeakMap<readonly Token[], ReadonlyMap<number, LibraryMember>>();

/**
 * The library members of `code`, tokens without comments, by the index of the library. A name that is a variable or a
 * column is read as a library, too, as SAP HANA does: the callers know the names.
 */
export function libraryMembers(code: readonly Token[]): ReadonlyMap<number, LibraryMember> {
  const known = read.get(code);
  if (known) return known;
  const found = new Map<number, LibraryMember>();
  const aliases = libraryAliases(code);
  /** The braces of JSON objects that are open. */
  let braces = 0;
  /** Each open `CASE` and `BEGIN`: `true` for a `CASE` with an operand. */
  const open: boolean[] = [];
  for (let k = 0; k < code.length; k++) {
    const { type, text } = code[k];
    if (type === 'word') {
      const w = text.toUpperCase();
      if (w === 'BEGIN') open.push(false);
      else if (w === 'CASE' && up(code[k - 1]) !== 'END') open.push(up(code[k + 1]) !== 'WHEN');
      else if (w === 'END' && !/^(?:FOR|IF|LOOP|WHILE)$/.test(up(code[k + 1]))) open.pop();
    } else if (text === ';') braces = 0;
    else if (text === '{') braces++;
    else if (text === '}') braces = Math.max(0, braces - 1);
    else if (braces === 0 && k > 0 && (type === 'var' || (type === 'punct' && text === ':'))) {
      const member = memberAt(code, k, !open[open.length - 1], aliases);
      if (member) found.set(member.library, member);
    }
  }
  read.set(code, found);
  return found;
}
