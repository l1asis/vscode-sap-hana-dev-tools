/**
 * Mutation sweep: the analyzer notices when valid SQLScript breaks.
 *
 * Every valid SQLScript sample and conformance fixture case is broken at one site at a time, and each
 * mutant must get at least one `error` of category `syntax`. Mutants are enumerated in source order, so the
 * suite is the same on every run and a failure names the source, the line and the token.
 *
 * Operator `drop-semicolon`: removes a `;` that ends a statement of a `BEGIN ... END` statement list
 * (`HANA-SYN-025` item 2 in docs/specs/diagnostics/syntax-rules.md). When the next statement is a compound
 * statement (`IF`, `WHILE`, `FOR`, `LOOP`), the mutant gets exactly one syntax error: the missing `;` does not
 * also unbalance the compound blocks (`HANA-SYN-020`) or the statement contexts (`HANA-SYN-029`).
 *
 * Operator `drop-top-semicolon`: removes a `;` between two top-level statements (`HANA-SYN-025` item 6) after a
 * routine's `END`, or before a statement on a later line that starts with a word item 6b decides. The mutant gets
 * exactly one syntax error: each part is still checked as its own statement.
 *
 * Operators `drop-signal-code`, `drop-signal-set`, `drop-message-text`: remove the error code after
 * `SQL_ERROR_CODE`, the `SET` or the `MESSAGE_TEXT` of a `SIGNAL` / `RESIGNAL` statement (`HANA-SYN-042`
 * *Signals*). Each mutant gets exactly one syntax error.
 *
 * Query operators (`drop-join-on`, `drop-join-condition`, `drop-cte-as`, `drop-cast-as`, `drop-limit-value`,
 * `drop-order-by-list`, `drop-group-by-list`, `drop-set-query`, `drop-exists-subquery`, `drop-not-operand`,
 * `drop-over-window`): remove the `ON` of a join with or without its condition, the `AS` of a common table expression
 * or `CAST`, or the operand, list or query after a word that needs one (`HANA-SYN-025` items 4 and 7). Each mutant gets
 * exactly one syntax error. `drop-case-then`, `drop-case-when` and `drop-comma-before-case` remove the `THEN` or
 * `WHEN` of a `CASE` expression branch, or the `,` before a `CASE` select item: one syntax error that names the
 * missing word.
 *
 * DML operators (`drop-update-set`, `drop-update-assignment`, `drop-insert-values`, `drop-values-parens`,
 * `drop-dml-target`, `drop-merge-using`, `drop-merge-then`): remove the `SET` or the first assignment of an `UPDATE`,
 * the `VALUES` or the parentheses of a value list, the table of a DML statement, or the `USING` or a branch `THEN` of a
 * `MERGE INTO` (`HANA-SYN-025` item 8). Each mutant gets exactly one syntax error.
 *
 * Operator `drop-then-do`: removes the `THEN` / `DO` of an `IF`, `ELSEIF`, `WHILE` or `FOR` header (`HANA-SYN-025`
 * item 9). The mutant gets exactly one syntax error, after the condition: the compound statement's `END <kind>` is
 * still matched.
 *
 * DDL operators (`drop-ddl-name`, `drop-primary-key`, `drop-not-null`, `drop-column-default`, `drop-references`,
 * `drop-add-parens`, `drop-view-as`, `drop-index-on`, `drop-grant-to`): remove the name of a created or dropped object,
 * a required word of a column definition, table constraint, view, index or grant, a column default value, or the
 * parentheses of `ALTER TABLE ... ADD` (`HANA-SYN-025` item 10). Each mutant gets exactly one syntax error.
 * `drop-grant-to` covers the `FROM` of `REVOKE` too; `drop-grantee`, `drop-grant-on` and `drop-privilege-comma` remove
 * the grantee of a `GRANT` / `REVOKE`, the `ON` before the object of an object privilege, or the `,` between two object
 * privileges (`HANA-SYN-023` item 10). `drop-from-source` (a query operator) removes the source of a query's `FROM`.
 *
 * Operator `drop-close-paren`: removes the `)` of a routine parameter list, a built-in function's or type's arguments, a
 * subquery, a table element list, a value list or an `IN` list (`HANA-SYN-003` *Missing `)`*). The mutant gets exactly
 * one syntax error.
 *
 * Message check: an operator that removes one required token (`MESSAGE_OPERATORS`) also needs an error that names the
 * token, on a line from the cut to the next token after it.
 *
 * Spec: docs/specs/diagnostics/conformance-harness.md §3
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { maskForeignBodies } from '../src/analyzer/foreign-bodies';
import {
  BLOCK_STOPS,
  COMPOUND_BOUNDARY_PREV_WORDS,
  DDL_KEYWORDS,
  DROP_NAME_NOUNS,
  JOIN_STARTERS,
  OBJECT_PRIVILEGE_WORDS,
  PREDICATE_SLOT_PREV,
  QUERY_CLAUSES,
  SET_OPERATORS,
  WINDOW_FUNCTIONS,
} from '../src/analyzer/keyword-sets';
import { FUNCTIONS, RESERVED, TYPES } from '../src/formatter/keywords';
import { isGeneratedRowEnd } from '../src/analyzer/sql-lexical';
import { tokenize, type Token } from '../src/formatter/tokenizer';
import { loadFixtureCases, syntaxErrors } from './helpers/conformance';
import { REPO_ROOT, sampleLanguageId, walkSamples } from './helpers/samples';

/** Languages whose files hold SQLScript blocks (§3.1). */
const BLOCK_LANGUAGES = new Set(['sql', 'hanasql', 'hdbprocedure', 'hdbfunction', 'hdbtablefunction', 'hdbscalarfunction', 'hdblibrary', 'hdbtrigger']);

/** Words after `END` that close a compound statement whose opener the site scan does not count. */
const UNCOUNTED_END_SUFFIXES = new Set(['IF', 'WHILE', 'FOR', 'LOOP']);

/** Words that start a compound statement after a site: the mutant gets exactly one syntax error (§3.2). */
const COMPOUND_STARTERS = new Set(['IF', 'WHILE', 'FOR', 'LOOP']);

/**
 * Mutants the analyzer does not report as §3.2 expects yet, as `<source>:<line>:<operator>` -> reason (§3.3). A listed
 * key whose mutants all pass fails the suite until its entry is removed.
 */
const KNOWN_GAPS: ReadonlyMap<string, string> = new Map<string, string>([
  [
    'sqlscript.sql#variable and cursor declarations between AS and BEGIN:7:drop-order-by-list',
    'the query of a cursor declared between a routine header and BEGIN is not parsed by the consuming parser',
  ],
  [
    'formatting.sql#R routine written on one line:1:drop-top-semicolon',
    'an R body that ends on its own line ends at an END followed by `;`: without it, the body runs to the end of the text',
  ],
  // drop-close-paren: what follows the missing `)` can continue the group, so the `)` is reported where the group must end
  ['samples/format-demo.sql:6:drop-close-paren', 'the AND of BETWEEN after the last argument of a call continues the argument'],
  ['samples/format-demos/query-and-proc.sql:7:drop-close-paren', 'the AND of BETWEEN after the last argument of a call continues the argument'],
  ['select.sql#string, date and conversion functions:1:drop-close-paren', 'a `,` and a call after the last argument of a call continue the argument list'],
  ['select.sql#casts, exists predicates and window functions:3:drop-close-paren', 'an AND condition after a subquery continues its WHERE clause'],
  ['select.sql#casts, exists predicates and window functions:4:drop-close-paren', 'an AND condition after a subquery continues its WHERE clause'],
  ['ddl.sql#series table with value bounds:1:drop-close-paren', 'a table option after the element list (SERIES) does not end the list'],
  ['hierarchy.sql#hierarchy generator over parent-child source:2:drop-close-paren', 'a hierarchy clause word after a subquery (SIBLING) can be its alias'],
  ['hierarchy.sql#hierarchy generator with every generator clause:3:drop-close-paren', 'a hierarchy clause word after a subquery (SIBLING) can be its alias'],
  ['hierarchy.sql#product and composite node ids:3:drop-close-paren', 'a hierarchy clause word after a subquery (SIBLING) can be its alias'],
]);

interface Source {
  /** Repository-relative path of a sample, or `<fixture file>#<case title>` of a conformance case. */
  readonly id: string;
  readonly text: string;
  readonly languageId: string;
}

interface Mutant {
  /** `<source>:<line>:<operator>`, the line 1-based within the source text. */
  readonly key: string;
  readonly text: string;
  /** The site's line, for the failure message. */
  readonly context: string;
  /** The mutant must get exactly one syntax error, not just one or more. */
  readonly exactlyOne: boolean;
  /** The error must name this token, quoted, and start on a line of this range, 1-based in the mutant text (§3.2). */
  readonly expect?: { readonly token: string; readonly lines: readonly [number, number] };
}

interface Site {
  readonly operator: 'drop-semicolon' | 'drop-top-semicolon';
  /** Offset of the `;`. */
  readonly at: number;
  /** Upper-case word after the `;`, or `''`. */
  readonly next: string;
}

function sources(): Source[] {
  const out: Source[] = [];
  for (const file of walkSamples({ includeBroken: false })) {
    const languageId = sampleLanguageId(file);
    if (!languageId || !BLOCK_LANGUAGES.has(languageId)) continue;
    out.push({ id: path.relative(REPO_ROOT, file).split(path.sep).join('/'), text: fs.readFileSync(file, 'utf8'), languageId });
  }
  for (const c of loadFixtureCases()) {
    if (c.todo.has('syntax')) continue;
    out.push({ id: `${c.file}#${c.title}`, text: c.text, languageId: c.languageId });
  }
  return out;
}

/**
 * The `;` sites of `drop-semicolon` and `drop-top-semicolon` (§3.2). None inside an R or GraphScript routine body, which
 * the analyzer blanks (§3.1).
 */
function semicolonSites(text: string): Site[] {
  const code = tokenize(maskForeignBodies(text)).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const up = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');
  const sites: Site[] = [];
  /** Open `BEGIN` (`B`) and `CASE` (`C`) levels. */
  const levels: Array<'B' | 'C'> = [];
  let depth = 0;
  /** Top level: whether the current statement is a routine header past its `AS`. */
  let routine = false;
  let inHeader = false;
  code.forEach((t, k) => {
    const w = up(t);
    if (levels.length === 0 && depth === 0 && t.type === 'word') {
      if (w === 'PROCEDURE' || w === 'FUNCTION') routine = true;
      else if (w === 'AS' && routine) inHeader = true;
    }
    if (t.text === '(' || t.text === '[') depth++;
    else if (t.text === ')' || t.text === ']') depth = Math.max(0, depth - 1);
    else if (w === 'BEGIN') levels.push('B');
    else if (w === 'CASE' && up(code[k - 1]) !== 'END') levels.push('C');
    else if (w === 'END' && !UNCOUNTED_END_SUFFIXES.has(up(code[k + 1])) && !isGeneratedRowEnd(code, k)) levels.pop();
    else if (t.text === ';' && depth === 0 && levels.includes('B')) {
      const prev = code[k - 1];
      const next = code[k + 1];
      if (!prev || !next || prev.text === ';' || next.text === ';' || COMPOUND_BOUNDARY_PREV_WORDS.has(up(prev))) return;
      sites.push({ operator: 'drop-semicolon', at: t.start, next: up(next) });
    } else if (t.text === ';' && depth === 0 && levels.length === 0 && !inHeader) {
      const prev = code[k - 1];
      const next = code[k + 1];
      routine = false;
      if (!prev || !next || prev.text === ';' || next.text === ';') return;
      if (up(prev) === 'END' || (next.nlBefore > 0 && decidedTopStart(code, k + 1))) {
        sites.push({ operator: 'drop-top-semicolon', at: t.start, next: up(next) });
      }
    }
    if (w === 'BEGIN') inHeader = false;
  });
  return sites;
}

/**
 * The statement at `code[k]` starts with a word that `HANA-SYN-025` item 6b decides (§3.2): a query, DML, `MERGE INTO`,
 * `MERGE DELTA`, `CALL`, `DO`, `GRANT`, `REVOKE`, `COMMENT ON`, `EXPLAIN PLAN`, `IMPORT`, `EXPORT` or a DDL verb.
 */
function decidedTopStart(code: readonly Token[], k: number): boolean {
  const up = (j: number): string => (code[j]?.type === 'word' ? code[j].text.toUpperCase() : '');
  const w = up(k);
  if (w === 'MERGE') return up(k + 1) === 'INTO' || up(k + 1) === 'DELTA';
  if (w === 'COMMENT') return up(k + 1) === 'ON';
  if (w === 'EXPLAIN') return up(k + 1) === 'PLAN';
  return DDL_KEYWORDS.has(w) || ['SELECT', 'WITH', 'INSERT', 'UPDATE', 'DELETE', 'UPSERT', 'CALL', 'DO', 'GRANT', 'REVOKE', 'IMPORT', 'EXPORT'].includes(w);
}

type SignalOperator = 'drop-signal-code' | 'drop-signal-set' | 'drop-message-text';

interface SignalSite {
  readonly operator: SignalOperator;
  /** Offsets of the removed word, with the white space before it. */
  readonly from: number;
  readonly to: number;
}

/**
 * The sites of the `SIGNAL` / `RESIGNAL` operators (§3.2): the number after `SQL_ERROR_CODE`, and the `SET` and
 * `MESSAGE_TEXT` of `SET MESSAGE_TEXT`, in the statement the word starts.
 */
function signalSites(text: string): SignalSite[] {
  const code = tokenize(maskForeignBodies(text)).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const up = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');
  const site = (operator: SignalOperator, k: number): SignalSite => ({ operator, from: code[k - 1].end, to: code[k].end });
  const sites: SignalSite[] = [];
  code.forEach((t, k) => {
    if (up(t) !== 'SIGNAL' && up(t) !== 'RESIGNAL') return;
    if (up(code[k + 1]) === 'SQL_ERROR_CODE' && code[k + 2]?.type === 'number') sites.push(site('drop-signal-code', k + 2));
    for (let j = k + 1; j < code.length && code[j].text !== ';'; j++) {
      if (up(code[j]) === 'SET' && up(code[j + 1]) === 'MESSAGE_TEXT') {
        sites.push(site('drop-signal-set', j), site('drop-message-text', j + 1));
        break;
      }
    }
  });
  return sites;
}

type QueryOperator =
  | 'drop-join-on'
  | 'drop-join-condition'
  | 'drop-cte-as'
  | 'drop-cast-as'
  | 'drop-limit-value'
  | 'drop-order-by-list'
  | 'drop-group-by-list'
  | 'drop-set-query'
  | 'drop-exists-subquery'
  | 'drop-not-operand'
  | 'drop-over-window'
  | 'drop-case-then'
  | 'drop-case-when'
  | 'drop-comma-before-case'
  | 'drop-from-source';

interface QuerySite {
  readonly operator: QueryOperator;
  /** Offsets of the removed tokens, with the white space before them. */
  readonly from: number;
  readonly to: number;
}

/** Words that end a clause of a query at its own parenthesis depth (§3.2): the next clause, a block keyword, `ON`. */
const QUERY_STOPS = new Set<string>([...QUERY_CLAUSES, ...JOIN_STARTERS, ...BLOCK_STOPS, 'ON', 'USING']);
/** Words that end the operand of a set operator: the next set operator and the clauses of the whole query. */
const SET_TERM_STOPS = new Set<string>([...SET_OPERATORS, 'ORDER', 'LIMIT', 'FOR', 'WITH', ...BLOCK_STOPS]);

/**
 * The sites of the query operators (§3.2): the `ON <condition>` of a join and its condition, the `AS` of a common table
 * expression and of `CAST(<expr> AS <built-in type>)`, the value after `LIMIT` / `OFFSET`, the list of a query's or
 * window's `ORDER BY` and of a query's `GROUP BY`, the query after a set operator, the subquery after `EXISTS`, the
 * operand after `NOT` (`NOT EXISTS (...)`, `NOT (...)`), and the window of `OVER (...)` after a window function. `EXISTS`
 * and `NOT` count after a word of catalog role `predicate-slot-prev` only. In a `CASE` expression (not a SQLScript `CASE`
 * statement, which starts a statement): the `THEN` and the `WHEN` of each branch. In a select list: a `,` before `CASE`
 * when white space follows the `,`.
 */
function querySites(text: string): QuerySite[] {
  const code = tokenize(maskForeignBodies(text)).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const up = (k: number): string => (code[k]?.type === 'word' ? code[k].text.toUpperCase() : '');
  const tx = (k: number): string => code[k]?.text ?? '';
  /** Index of the `)` that closes the `(` at `k`. */
  const close = (k: number): number => {
    let depth = 0;
    for (let j = k; j < code.length; j++) {
      if (tx(j) === '(') depth++;
      else if (tx(j) === ')' && --depth === 0) return j;
    }
    return code.length;
  };
  /** First token from `k` on, at the depth of `k` and outside `CASE ... END`, that ends a clause: `)`, `;`, `,` or a stop word. */
  const clauseEnd = (k: number, stops: ReadonlySet<string>): number => {
    let depth = 0;
    let cases = 0;
    for (let j = k; j < code.length; j++) {
      const x = tx(j);
      const w = up(j);
      if (x === '(') depth++;
      else if (x === ')' && depth-- === 0) return j;
      else if (depth > 0) continue;
      else if (x === ';' || x === ',') return j;
      else if (w === 'CASE') cases++;
      else if (w === 'END' && cases > 0) cases--;
      else if (cases === 0 && stops.has(w) && tx(j + 1) !== '(') return j;
    }
    return code.length;
  };
  /** For each `(`: the word before it, `(query` for a subquery. */
  const openers: string[] = [];
  const sites: QuerySite[] = [];
  /** Removes tokens `[a, b]` with the white space before them. */
  const site = (operator: QueryOperator, a: number, b: number): void => {
    if (a > b || a < 1 || b >= code.length) return;
    sites.push({ operator, from: code[a - 1].end, to: code[b].end });
  };
  /** Open `CASE` levels: `true` for an expression, `false` for a SQLScript `CASE` statement. */
  const cases: boolean[] = [];
  /** The `,` at `k` separates select items: the nearest clause word before it at its depth is `SELECT`. */
  const inSelectList = (k: number): boolean => {
    let depth = 0;
    for (let j = k - 1; j >= 0; j--) {
      const x = tx(j);
      if (x === ')') depth++;
      else if (x === '(') {
        if (depth-- === 0) return false;
      } else if (depth === 0 && x === ';') return false;
      else if (depth === 0 && up(j) === 'SELECT') return true;
      else if (depth === 0 && QUERY_STOPS.has(up(j))) return false;
    }
    return false;
  };
  /** The innermost `(` is a query level: none, a subquery, or a window (`OVER (`). */
  const queryLevel = (): boolean => openers.length === 0 || openers[openers.length - 1] === '(query' || openers[openers.length - 1] === 'OVER';
  code.forEach((t, k) => {
    const w = up(k);
    if (t.text === '(') {
      openers.push(['SELECT', 'WITH'].includes(up(k + 1)) ? '(query' : up(k - 1));
      return;
    }
    if (t.text === ')') {
      openers.pop();
      return;
    }
    const inside = openers[openers.length - 1] ?? '';
    if (w === 'CASE' && up(k - 1) !== 'END') {
      cases.push(k > 0 && tx(k - 1) !== ';' && !COMPOUND_BOUNDARY_PREV_WORDS.has(up(k - 1)));
      if (cases[cases.length - 1] && up(k + 1) === 'WHEN') site('drop-case-when', k + 1, k + 1);
      return;
    }
    if (w === 'END' && cases.length > 0 && (up(k + 1) === 'CASE' || (cases[cases.length - 1] && !UNCOUNTED_END_SUFFIXES.has(up(k + 1))))) {
      cases.pop();
      return;
    }
    if (cases[cases.length - 1] && w === 'THEN') {
      site('drop-case-then', k, k);
      return;
    }
    if (cases[cases.length - 1] && w === 'WHEN' && up(k - 1) !== 'CASE') {
      site('drop-case-when', k, k);
      return;
    }
    // `SELECT ... FROM <name>` before `;`, `,`, `)`, the end or a clause word: the source alone
    if (w === 'FROM' && up(k - 1) !== 'DISTINCT' && inSelectList(k)) {
      let e = k + 1;
      if (code[e]?.type !== 'word' && code[e]?.type !== 'qident') return;
      if (code[e].type === 'word' && RESERVED.has(up(e))) return;
      while (tx(e + 1) === '.' && (code[e + 2]?.type === 'word' || code[e + 2]?.type === 'qident')) e += 2;
      const after = code[e + 1];
      if (!after || [';', ',', ')'].includes(after.text) || (after.type === 'word' && QUERY_STOPS.has(up(e + 1)) && tx(e + 2) !== '(')) site('drop-from-source', k + 1, e);
      return;
    }
    // White space must keep the item before apart from `CASE` (`a,case` would become one word)
    if (t.text === ',' && up(k + 1) === 'CASE' && code[k + 1].start > t.end && inSelectList(k)) {
      site('drop-comma-before-case', k, k);
      return;
    }
    if (w === 'ON' && openers.every((o) => o === '(query')) {
      // `JOIN <name> [[AS] <alias>] ON`
      let j = k - 1;
      while (j > 0 && (code[j].type === 'qident' || tx(j) === '.' || (code[j].type === 'word' && !JOIN_STARTERS.includes(up(j)) && !RESERVED.has(up(j))) || up(j) === 'AS')) j--;
      if (up(j) !== 'JOIN' || j === k - 1) return;
      const end = clauseEnd(k + 1, QUERY_STOPS);
      site('drop-join-on', k, end - 1);
      site('drop-join-condition', k + 1, end - 1);
    } else if (w === 'AS' && tx(k + 1) === '(' && ['SELECT', 'WITH'].includes(up(k + 2))) {
      // `WITH c [(<columns>)] AS (`, `, c AS (`
      let name = k - 1;
      if (tx(name) === ')') {
        let depth = 0;
        for (; name > 0; name--) {
          if (tx(name) === ')') depth++;
          else if (tx(name) === '(' && --depth === 0) break;
        }
        name--;
      }
      if ((code[name]?.type === 'word' || code[name]?.type === 'qident') && (up(name - 1) === 'WITH' || tx(name - 1) === ',')) site('drop-cte-as', k, k);
    } else if (w === 'AS' && inside === 'CAST' && TYPES.has(up(k + 1))) {
      site('drop-cast-as', k, k);
    } else if ((w === 'LIMIT' || (w === 'OFFSET' && up(k - 2) === 'LIMIT')) && queryLevel() && ['number', 'param', 'var'].includes(code[k + 1]?.type ?? '')) {
      site('drop-limit-value', k + 1, k + 1);
    } else if ((w === 'ORDER' || w === 'GROUP') && up(k + 1) === 'BY' && queryLevel() && !(w === 'GROUP' && inside === 'OVER')) {
      const end = clauseEnd(k + 2, QUERY_STOPS);
      // A window frame (`ROWS BETWEEN ...`) is long tail: its `ORDER BY` holds no site
      if (!['ROWS', 'RANGE', 'GROUPS'].some((f) => code.slice(k + 2, end).some((c, n) => up(k + 2 + n) === f && c.type === 'word'))) {
        site(w === 'ORDER' ? 'drop-order-by-list' : 'drop-group-by-list', k + 2, end - 1);
      }
    } else if (SET_OPERATORS.has(w) && queryLevel()) {
      const term = up(k + 1) === 'ALL' || up(k + 1) === 'DISTINCT' ? k + 2 : k + 1;
      if (tx(term) === '(') site('drop-set-query', term, close(term));
      else if (up(term) === 'SELECT') site('drop-set-query', term, clauseEnd(term + 1, SET_TERM_STOPS) - 1);
    } else if (w === 'EXISTS' && tx(k + 1) === '(' && PREDICATE_SLOT_PREV.has(up(k - 1))) {
      site('drop-exists-subquery', k + 1, close(k + 1));
    } else if (w === 'NOT' && PREDICATE_SLOT_PREV.has(up(k - 1))) {
      if (tx(k + 1) === '(') site('drop-not-operand', k + 1, close(k + 1));
      else if (up(k + 1) === 'EXISTS' && tx(k + 2) === '(') site('drop-not-operand', k + 1, close(k + 2));
    } else if (w === 'OVER' && tx(k + 1) === '(' && tx(k - 1) === ')') {
      // `ROW_NUMBER() OVER (...)`: the name before the call's `(`
      let depth = 0;
      let open = k - 1;
      for (; open > 0; open--) {
        if (tx(open) === ')') depth++;
        else if (tx(open) === '(' && --depth === 0) break;
      }
      if (WINDOW_FUNCTIONS.has(up(open - 1))) site('drop-over-window', k + 1, close(k + 1));
    }
  });
  return sites;
}

type DmlOperator =
  | 'drop-update-set'
  | 'drop-update-assignment'
  | 'drop-insert-values'
  | 'drop-values-parens'
  | 'drop-dml-target'
  | 'drop-merge-using'
  | 'drop-merge-then';

interface DmlSite {
  readonly operator: DmlOperator;
  /** Offset ranges removed, each with the white space before it. */
  readonly cuts: ReadonlyArray<readonly [number, number]>;
}

/**
 * The sites of the DML operators (§3.2), in a statement that starts with its verb (after `;`, at the start, or after a
 * word of catalog role `compound-boundary-prev`) outside a `MERGE` statement: the `SET` of `UPDATE <target> [[AS]
 * <alias>] SET` and its first assignment; the `VALUES` of `INSERT INTO | UPSERT | REPLACE <target> [(<columns>)] VALUES (`
 * and the parentheses of its list (when white space separates `VALUES` from `(`); the target of `INSERT INTO`, `UPSERT [INTO]`, `REPLACE [INTO]`, `DELETE [HISTORY]
 * [FROM]` and `MERGE INTO` when no alias follows it; the `USING` of `MERGE INTO`, and the `THEN` of each of its branches
 * `WHEN [NOT] MATCHED [AND <condition>] THEN`.
 */
function dmlSites(text: string): DmlSite[] {
  const code = tokenize(maskForeignBodies(text)).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const up = (k: number): string => (code[k]?.type === 'word' ? code[k].text.toUpperCase() : '');
  const tx = (k: number): string => code[k]?.text ?? '';
  const isName = (k: number): boolean => code[k]?.type === 'qident' || (code[k]?.type === 'word' && !RESERVED.has(up(k)));
  /** Last token of the table name at `k` (`:lt`, `s.t`, `"T"`), or -1. */
  const targetEnd = (k: number): number => {
    if (code[k]?.type === 'var') return k;
    if (!isName(k)) return -1;
    while (tx(k + 1) === '.' && isName(k + 2)) k += 2;
    return k;
  };
  /** Index of the `)` that closes the `(` at `k`. */
  const close = (k: number): number => {
    let depth = 0;
    for (let j = k; j < code.length; j++) {
      if (tx(j) === '(') depth++;
      else if (tx(j) === ')' && --depth === 0) return j;
    }
    return code.length;
  };
  /** The words removed by a cut `[a, b]`, with the white space before them. */
  const span = (a: number, b: number): readonly [number, number] => [code[a - 1].end, code[b].end];
  /** No alias after the target ends at `k`: a reserved word, `(`, `;` or the end follows. */
  const bare = (k: number): boolean => !code[k + 1] || tx(k + 1) === '(' || tx(k + 1) === ';' || (code[k + 1].type === 'word' && RESERVED.has(up(k + 1)));
  const sites: DmlSite[] = [];
  const site = (operator: DmlOperator, ...cuts: Array<readonly [number, number]>): void => {
    sites.push({ operator, cuts });
  };
  let merge = false;
  code.forEach((t, k) => {
    if (t.text === ';') merge = false;
    const w = up(k);
    if (!['UPDATE', 'INSERT', 'UPSERT', 'REPLACE', 'DELETE', 'MERGE'].includes(w)) return;
    if (k > 0 && tx(k - 1) !== ';' && !COMPOUND_BOUNDARY_PREV_WORDS.has(up(k - 1))) return;
    if (merge) return;
    if (w === 'MERGE') {
      if (up(k + 1) !== 'INTO') return;
      merge = true;
      const end = targetEnd(k + 2);
      if (end < 0) return;
      if (bare(end)) site('drop-dml-target', span(k + 2, end));
      for (let j = end + 1; j < code.length && tx(j) !== ';'; j++) {
        if (up(j) === 'USING') {
          site('drop-merge-using', span(j, j));
          break;
        }
        if (code[j].type !== 'word' && code[j].type !== 'qident') break;
      }
      // `WHEN [NOT] MATCHED [AND <condition>] THEN <operation>`: the THEN after each branch header
      let branch = false;
      for (let j = end + 1, depth = 0; j < code.length && tx(j) !== ';'; j++) {
        if (tx(j) === '(') depth++;
        else if (tx(j) === ')') depth--;
        else if (depth > 0) continue;
        else if (up(j) === 'MATCHED' && (up(j - 1) === 'WHEN' || (up(j - 1) === 'NOT' && up(j - 2) === 'WHEN'))) branch = true;
        else if (branch && up(j) === 'THEN') {
          site('drop-merge-then', span(j, j));
          branch = false;
        }
      }
    } else if (w === 'UPDATE') {
      const end = targetEnd(k + 1);
      if (end < 0) return;
      let j = end + 1;
      if (up(j) === 'AS') j++;
      if (up(j) !== 'SET' && isName(j)) j++;
      if (up(j) !== 'SET' || tx(j + 1) === '(') return;
      site('drop-update-set', span(j, j));
      // The first assignment, up to its `,` or the next clause
      let depth = 0;
      let e = j + 1;
      for (; e < code.length; e++) {
        const x = tx(e);
        if (x === '(') depth++;
        else if (x === ')') depth--;
        else if (depth === 0 && (x === ',' || x === ';' || ['FROM', 'WHERE', 'WITH', ...BLOCK_STOPS].includes(up(e)))) break;
      }
      if (e > j + 1) site('drop-update-assignment', span(j + 1, e - 1));
    } else if (w === 'DELETE') {
      let j = k + 1;
      if (up(j) === 'HISTORY' && up(j + 1) === 'FROM') j++;
      if (up(j) === 'FROM') j++;
      const end = targetEnd(j);
      // `DELETE WHERE CURRENT OF c` is a valid positioned delete in data lake Relational Engine
      if (end < 0 || !bare(end) || (j === k + 1 && up(end + 1) === 'WHERE' && up(end + 2) === 'CURRENT')) return;
      site('drop-dml-target', span(j, end));
    } else {
      let j = k + 1;
      if (w === 'INSERT' && up(j) !== 'INTO') return;
      if (up(j) === 'INTO') j++;
      const end = targetEnd(j);
      if (end < 0) return;
      if (bare(end)) site('drop-dml-target', span(j, end));
      let v = end + 1;
      if (tx(v) === '(' && !['SELECT', 'WITH'].includes(up(v + 1))) v = close(v) + 1;
      if (up(v) !== 'VALUES' || tx(v + 1) !== '(') return;
      site('drop-insert-values', span(v, v));
      // The `(` alone, so the first value stays apart from `VALUES`; the `)` with the white space before it
      if (code[v + 1].start > code[v].end) site('drop-values-parens', [code[v + 1].start, code[v + 1].end], span(close(v + 1), close(v + 1)));
    }
  });
  return sites;
}

type SqlScriptOperator =
  | 'drop-statement-condition'
  | 'drop-then-do'
  | 'drop-for-in'
  | 'drop-for-range-dots'
  | 'drop-for-as'
  | 'drop-cursor-for'
  | 'drop-fetch-into'
  | 'drop-condition-code'
  | 'drop-param-type'
  | 'misspell-type';

interface SqlScriptSite {
  readonly operator: SqlScriptOperator;
  /** Offsets of the removed tokens, with the white space before them. */
  readonly from: number;
  readonly to: number;
  /** Text put in their place (`drop-for-range-dots` keeps the bounds apart, `misspell-type` puts the typo). */
  readonly text: string;
}

/**
 * The sites of the SQLScript operators (§3.2), in a statement that starts with its word (after `;`, at the start, or
 * after a word of catalog role `compound-boundary-prev`) inside `BEGIN ... END`: the condition of `IF`, `ELSEIF`,
 * `WHILE`; the `THEN` / `DO` after the condition and after a `FOR` loop header; the `IN`, the range `..` and the `AS` of a `FOR` loop; the `FOR` of a cursor declaration before its query;
 * the `INTO` of `FETCH <c> INTO`; the error code of a condition declaration. And the type of each parameter of a
 * top-level `[CREATE [OR REPLACE]] PROCEDURE | FUNCTION <name> (`. `misspell-type` drops the second-to-last letter of
 * a built-in type of six letters or more (`INTEGER` -> `INTEGR`) in such a parameter, a variable declaration
 * (`DECLARE <names> [CONSTANT] <type>`) and `CAST(<expr> AS <type>)`.
 */
function sqlscriptSites(text: string): SqlScriptSite[] {
  const code = tokenize(maskForeignBodies(text)).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const up = (k: number): string => (code[k]?.type === 'word' ? code[k].text.toUpperCase() : '');
  const tx = (k: number): string => code[k]?.text ?? '';
  const isName = (k: number): boolean => code[k]?.type === 'qident' || (code[k]?.type === 'word' && !RESERVED.has(up(k)));
  /** Index of the `)` that closes the `(` at `k`. */
  const close = (k: number): number => {
    let depth = 0;
    for (let j = k; j < code.length; j++) {
      if (tx(j) === '(') depth++;
      else if (tx(j) === ')' && --depth === 0) return j;
    }
    return code.length;
  };
  /** The first `kw` after `k` at depth 0 outside `CASE ... END`, before `;`, or -1. */
  const scanTo = (k: number, kw: string): number => {
    let depth = 0;
    let cases = 0;
    for (let j = k + 1; j < code.length && tx(j) !== ';'; j++) {
      if (tx(j) === '(' || tx(j) === '[') depth++;
      else if (tx(j) === ')' || tx(j) === ']') depth--;
      else if (depth > 0) continue;
      else if (up(j) === 'CASE') cases++;
      else if (up(j) === 'END' && cases > 0) cases--;
      else if (cases === 0 && (up(j) === kw || tx(j) === kw)) return j;
    }
    return -1;
  };
  const sites: SqlScriptSite[] = [];
  const site = (operator: SqlScriptOperator, a: number, b: number, replacement = ''): void => {
    sites.push({ operator, from: code[a - 1].end, to: code[b].end, text: replacement });
  };
  /** `misspell-type` at `k`: an unqualified built-in type of six letters or more. */
  const misspell = (k: number): void => {
    const w = code[k]?.type === 'word' ? code[k].text : '';
    if (w.length < 6 || !TYPES.has(up(k)) || tx(k + 1) === '.') return;
    sites.push({ operator: 'misspell-type', from: code[k].start, to: code[k].end, text: w.slice(0, -2) + w.slice(-1) });
  };
  /** Open `BEGIN` (`B`) and `CASE` (`C`) levels, as in {@link semicolonSites}. */
  const levels: Array<'B' | 'C'> = [];
  code.forEach((t, k) => {
    const w = up(k);
    if (w === 'BEGIN') levels.push('B');
    else if (w === 'CASE' && up(k - 1) !== 'END') levels.push('C');
    else if (w === 'END' && !UNCOUNTED_END_SUFFIXES.has(up(k + 1)) && !isGeneratedRowEnd(code, k)) levels.pop();
    if (w === 'CAST' && tx(k + 1) === '(') {
      // the `AS` at the call's own depth
      const end = close(k + 1);
      for (let j = k + 2, depth = 0; j < end; j++) {
        if (tx(j) === '(') depth++;
        else if (tx(j) === ')') depth--;
        else if (depth === 0 && up(j) === 'AS') misspell(j + 1);
      }
    }
    if (levels.length === 0 && (w === 'PROCEDURE' || w === 'FUNCTION') && (k === 0 || tx(k - 1) === ';' || ['CREATE', 'REPLACE'].includes(up(k - 1)))) {
      let j = k + 1;
      while (isName(j) && tx(j + 1) === '.') j += 2;
      if (!isName(j) || tx(j + 1) !== '(') return;
      const end = close(j + 1);
      for (let p = j + 2; p < end; ) {
        while (tx(p) === '@' && code[p + 1]?.type === 'word' && tx(p + 2) === '(') p = close(p + 2) + 1;
        if (['IN', 'OUT', 'INOUT'].includes(up(p)) && isName(p + 1)) p++;
        // The type: up to `DEFAULT`, `,` or `)` at the list's depth
        let e = p + 1;
        for (let depth = 0; e < end; e++) {
          if (tx(e) === '(') depth++;
          else if (tx(e) === ')') depth--;
          else if (depth === 0 && (tx(e) === ',' || up(e) === 'DEFAULT')) break;
        }
        if (isName(p) && e > p + 1) {
          site('drop-param-type', p + 1, e - 1);
          misspell(p + 1);
        }
        while (e < end && tx(e) !== ',') e++;
        p = e + 1;
      }
      return;
    }
    if (!levels.includes('B') || (k > 0 && tx(k - 1) !== ';' && !COMPOUND_BOUNDARY_PREV_WORDS.has(up(k - 1)))) return;
    if (w === 'IF' || w === 'ELSEIF' || w === 'WHILE') {
      const kw = scanTo(k, w === 'WHILE' ? 'DO' : 'THEN');
      if (kw > k + 1) site('drop-statement-condition', k + 1, kw - 1);
      if (kw > k + 1) site('drop-then-do', kw, kw);
    } else if (w === 'FOR' && isName(k + 1) && (up(k + 2) === 'IN' || up(k + 2) === 'AS')) {
      const doIdx = scanTo(k, 'DO');
      if (doIdx < 0) return;
      site('drop-then-do', doIdx, doIdx);
      if (up(k + 2) === 'AS') {
        site('drop-for-as', k + 2, k + 2);
        return;
      }
      site('drop-for-in', k + 2, k + 2);
      const dots = scanTo(k, '..');
      if (dots > k + 3 && dots < doIdx - 1) sites.push({ operator: 'drop-for-range-dots', from: code[dots].start, to: code[dots].end, text: ' ' });
    } else if (w === 'FETCH' && isName(k + 1) && up(k + 2) === 'INTO') {
      site('drop-fetch-into', k + 2, k + 2);
    } else if (w === 'DECLARE') {
      let j = k + 1;
      if (up(j) === 'CURSOR' && isName(j + 1)) j += 2;
      else if (isName(j) && up(j + 1) === 'CURSOR') j += 2;
      else {
        let n = j;
        while (isName(n) && tx(n + 1) === ',') n += 2;
        if (isName(n) && !['CURSOR', 'CONDITION'].includes(up(n + 1))) misspell(up(n + 1) === 'CONSTANT' ? n + 2 : n + 1);
        if (isName(j) && up(j + 1) === 'CONDITION' && up(j + 2) === 'FOR' && up(j + 3) === 'SQL_ERROR_CODE' && code[j + 4]?.type === 'number') site('drop-condition-code', j + 4, j + 4);
        return;
      }
      if (tx(j) === '(') j = close(j) + 1;
      if (up(j) === 'FOR' && (['SELECT', 'WITH'].includes(up(j + 1)) || tx(j + 1) === '(')) site('drop-cursor-for', j, j);
    }
  });
  return sites;
}

type DdlOperator =
  | 'drop-ddl-name'
  | 'drop-primary-key'
  | 'drop-not-null'
  | 'drop-column-default'
  | 'drop-references'
  | 'drop-add-parens'
  | 'drop-view-as'
  | 'drop-index-on'
  | 'drop-grant-to'
  | 'drop-grant-on'
  | 'drop-privilege-comma'
  | 'drop-grantee';

interface DdlSite {
  readonly operator: DdlOperator;
  /** Offset ranges removed, each with the white space before it (the `(` of `drop-add-parens` alone). */
  readonly cuts: ReadonlyArray<readonly [number, number]>;
}

/**
 * The sites of the DDL operators (§3.2), in a statement that starts with its verb (`CREATE`, `ALTER`, `DROP`, `GRANT`;
 * at the start, after `;` or after a word of catalog role `compound-boundary-prev`): the name of `CREATE [<kind words>]
 * TABLE <name> (`, `CREATE ... VIEW <name>` before `AS` or `(`, `CREATE ... INDEX <name> ON` and `DROP [PUBLIC] <noun>
 * <name>` before `;` or the end; the `AS` of a view before `SELECT`, the `ON` of an index, the `TO` of `GRANT ... ON
 * <object> TO <grantee>`; the parentheses of `ALTER TABLE <t> ADD (<column> <built-in type>`; and in a table element
 * list (after `TABLE <name>` of a `CREATE`, or `ADD` / `ALTER` of `ALTER TABLE <name>`), at its own depth, the `KEY` of
 * `PRIMARY KEY`, the `NULL` of `NOT NULL`, a one-token `DEFAULT` value before `,` or `)`, and the `REFERENCES` of
 * `FOREIGN KEY (...) REFERENCES`.
 */
function ddlSites(text: string): DdlSite[] {
  const code = tokenize(maskForeignBodies(text)).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const up = (k: number): string => (code[k]?.type === 'word' ? code[k].text.toUpperCase() : '');
  const tx = (k: number): string => code[k]?.text ?? '';
  const isName = (k: number): boolean => code[k]?.type === 'qident' || (code[k]?.type === 'word' && !RESERVED.has(up(k)));
  /** Last token of the (qualified) name at `k`, or -1. */
  const nameEnd = (k: number): number => {
    if (!isName(k)) return -1;
    while (tx(k + 1) === '.' && isName(k + 2)) k += 2;
    return k;
  };
  /** Index of the `)` that closes the `(` at `k`. */
  const close = (k: number): number => {
    let depth = 0;
    for (let j = k; j < code.length; j++) {
      if (tx(j) === '(') depth++;
      else if (tx(j) === ')' && --depth === 0) return j;
    }
    return code.length;
  };
  const span = (a: number, b: number): readonly [number, number] => [code[a - 1].end, code[b].end];
  const sites: DdlSite[] = [];
  const site = (operator: DdlOperator, ...cuts: Array<readonly [number, number]>): void => {
    sites.push({ operator, cuts });
  };
  /** The `(` of each table element list. */
  const elementLists: number[] = [];
  code.forEach((_, k) => {
    if (k > 0 && tx(k - 1) !== ';' && !COMPOUND_BOUNDARY_PREV_WORDS.has(up(k - 1))) return;
    const w = up(k);
    if (w === 'CREATE') {
      let j = k + 1;
      if (up(j) === 'OR' && up(j + 1) === 'REPLACE') j += 2;
      // The words before the object kind: a table type, `PROJECTION`, or an index header (not `VIRTUAL TABLE`, ...)
      const header = ['COLUMN', 'ROW', 'HISTORY', 'GLOBAL', 'LOCAL', 'TEMPORARY', 'PROJECTION', 'UNIQUE', 'BTREE', 'CPBTREE', 'FULLTEXT'];
      let n = j;
      while (n < j + 3 && header.includes(up(n))) n++;
      const kind = up(n);
      const end = ['TABLE', 'VIEW', 'INDEX'].includes(kind) ? nameEnd(n + 1) : -1;
      if (end < 0) return;
      if (kind === 'TABLE' && tx(end + 1) === '(') {
        site('drop-ddl-name', span(n + 1, end));
        elementLists.push(end + 1);
      } else if (kind === 'VIEW') {
        if (up(end + 1) === 'AS' || tx(end + 1) === '(') site('drop-ddl-name', span(n + 1, end));
        let a = end + 1;
        for (let depth = 0; a < code.length && tx(a) !== ';'; a++) {
          if (tx(a) === '(') depth++;
          else if (tx(a) === ')') depth--;
          else if (depth === 0 && up(a) === 'AS') break;
        }
        if (up(a) === 'AS' && up(a + 1) === 'SELECT') site('drop-view-as', span(a, a));
      } else if (kind === 'INDEX' && up(end + 1) === 'ON') {
        site('drop-ddl-name', span(n + 1, end));
        site('drop-index-on', span(end + 1, end + 1));
      }
    } else if (w === 'ALTER' && up(k + 1) === 'TABLE') {
      const end = nameEnd(k + 2);
      if (end < 0) return;
      const clause = up(end + 1);
      if ((clause === 'ADD' || clause === 'ALTER') && tx(end + 2) === '(') {
        elementLists.push(end + 2);
        if (clause === 'ADD' && isName(end + 3) && TYPES.has(up(end + 4))) {
          const c = close(end + 2);
          site('drop-add-parens', [code[end + 2].start, code[end + 2].end], span(c, c));
        }
      } else if (clause === 'ADD') {
        let j = end + 2;
        if (up(j) === 'CONSTRAINT' && isName(j + 1)) j += 2;
        if (up(j) === 'PRIMARY' && up(j + 1) === 'KEY') site('drop-primary-key', span(j + 1, j + 1));
      }
    } else if (w === 'DROP') {
      let j = k + 1;
      if (up(j) === 'PUBLIC') j++;
      const end = DROP_NAME_NOUNS.has(up(j)) ? nameEnd(j + 1) : -1;
      if (end >= 0 && (!code[end + 1] || tx(end + 1) === ';')) site('drop-ddl-name', span(j + 1, end));
    } else if (w === 'GRANT' || w === 'REVOKE') {
      const toWord = w === 'GRANT' ? 'TO' : 'FROM';
      let on = -1;
      let to = -1;
      for (let j = k + 1; j < code.length && tx(j) !== ';'; j++) {
        if (on < 0 && to < 0 && up(j) === 'ON') on = j;
        else if (up(j) === toWord) {
          to = j;
          break;
        }
      }
      if (to < 0) return;
      // one name after `TO` / `FROM`, before `;`, `WITH` or the end
      const oneGrantee = isName(to + 1) && (!code[to + 2] || tx(to + 2) === ';' || up(to + 2) === 'WITH');
      if (oneGrantee) site('drop-grantee', span(to + 1, to + 1));
      if (on < 0) return;
      // a name before `TO` / `FROM` ends the object
      if (oneGrantee && isName(to - 1)) site('drop-grant-to', span(to, to));
      // `<object privilege>, <object privilege>` in the list, with white space after the `,`
      for (let j = k + 2; j < on; j++) {
        if (tx(j) === ',' && OBJECT_PRIVILEGE_WORDS.has(up(j - 1)) && OBJECT_PRIVILEGE_WORDS.has(up(j + 1)) && code[j + 1].start > code[j].end) {
          site('drop-privilege-comma', span(j, j));
        }
      }
      // `<object privilege> ON <object> TO`: a plain (qualified) object, no kind words
      const objEnd = nameEnd(on + 1);
      if (OBJECT_PRIVILEGE_WORDS.has(up(on - 1)) && objEnd === to - 1) site('drop-grant-on', span(on, on));
    }
  });
  for (const open of elementLists) {
    const end = close(open);
    for (let j = open + 1, depth = 0; j < end; j++) {
      if (tx(j) === '(') depth++;
      else if (tx(j) === ')') depth--;
      else if (depth > 0) continue;
      else if (up(j) === 'PRIMARY' && up(j + 1) === 'KEY') site('drop-primary-key', span(j + 1, j + 1));
      else if (up(j) === 'NOT' && up(j + 1) === 'NULL') site('drop-not-null', span(j + 1, j + 1));
      else if (up(j) === 'DEFAULT' && ['number', 'string', 'word'].includes(code[j + 1]?.type ?? '') && (tx(j + 2) === ',' || j + 2 === end)) {
        site('drop-column-default', span(j + 1, j + 1));
      } else if (up(j) === 'FOREIGN' && up(j + 1) === 'KEY' && tx(j + 2) === '(' && up(close(j + 2) + 1) === 'REFERENCES') {
        site('drop-references', span(close(j + 2) + 1, close(j + 2) + 1));
      }
    }
  }
  return sites.sort((a, b) => a.cuts[0][0] - b.cuts[0][0]);
}

/** The groups whose `)` `drop-close-paren` removes (§3.2). */
type ParenGroup = 'parameters' | 'call' | 'type-args' | 'subquery' | 'elements' | 'values' | 'in-list';

interface CloseParenSite {
  readonly group: ParenGroup;
  /** Offsets of the `)`. */
  readonly from: number;
  readonly to: number;
  /** Text put in its place: a space when the `)` alone keeps two words apart. */
  readonly text: string;
}

/**
 * The sites of `drop-close-paren` (§3.2): the `)` of a group with a known meaning. A routine's parameter list
 * (`[CREATE [OR REPLACE]] PROCEDURE | FUNCTION <name> (` at the start of a statement), the arguments of a built-in type
 * (catalog role `type`) or of a built-in function of `builtin-functions.json` that is no reserved word, with the `(`
 * right after an unqualified name (`VARCHAR(10)`, `ROUND(x, 2)`), a subquery (`(` before `SELECT` or `WITH`), a table
 * element list (`CREATE ... TABLE <name> (`, `ALTER TABLE <name> ADD | ALTER (`), a value list (`VALUES (`) and the list
 * of `IN (` (not `FOR <v> IN (`).
 */
function closeParenSites(text: string): CloseParenSite[] {
  const code = tokenize(maskForeignBodies(text)).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const up = (k: number): string => (code[k]?.type === 'word' ? code[k].text.toUpperCase() : '');
  const tx = (k: number): string => code[k]?.text ?? '';
  const isName = (k: number): boolean => code[k]?.type === 'qident' || (code[k]?.type === 'word' && !RESERVED.has(up(k)));
  /** Index of the first token of the (qualified) name that ends at `k`, or -1. */
  const nameStart = (k: number): number => {
    if (!isName(k)) return -1;
    while (tx(k - 1) === '.' && isName(k - 2)) k -= 2;
    return k;
  };
  /** The statement around `k` starts at `s`: at the start, after `;` or after a word of catalog role `compound-boundary-prev`. */
  const startsStatement = (s: number): boolean => s === 0 || tx(s - 1) === ';' || COMPOUND_BOUNDARY_PREV_WORDS.has(up(s - 1));
  const groupOf = (k: number): ParenGroup | undefined => {
    const prev = up(k - 1);
    if (['SELECT', 'WITH'].includes(up(k + 1))) return 'subquery';
    if (prev === 'IN' && up(k - 3) !== 'FOR') return 'in-list';
    if (prev === 'VALUES') return 'values';
    const glued = code[k - 1]?.end === code[k].start;
    if (glued && code[k - 1].type === 'word' && TYPES.has(prev) && tx(k - 2) !== '.') return 'type-args';
    if (glued && code[k - 1].type === 'word' && FUNCTIONS.has(prev) && tx(k - 2) !== '.' && !RESERVED.has(prev)) return 'call';
    if ((prev === 'ADD' || prev === 'ALTER') && up(k - 2) !== 'TABLE') {
      const s = nameStart(k - 2);
      if (s > 0 && up(s - 1) === 'TABLE' && up(s - 2) === 'ALTER' && startsStatement(s - 2)) return 'elements';
    }
    const s = nameStart(k - 1);
    if (s < 1) return undefined;
    const before = up(s - 1);
    if (before === 'PROCEDURE' || before === 'FUNCTION') {
      let v = s - 2;
      if (up(v) === 'REPLACE' && up(v - 1) === 'OR') v -= 2;
      if (up(v) === 'CREATE') return startsStatement(v) ? 'parameters' : undefined;
      return startsStatement(s - 1) ? 'parameters' : undefined;
    }
    if (before === 'TABLE') {
      // `CREATE [OR REPLACE] [<table type words>] TABLE <name> (`
      let v = s - 2;
      while (v > 0 && ['COLUMN', 'ROW', 'HISTORY', 'GLOBAL', 'LOCAL', 'TEMPORARY'].includes(up(v))) v--;
      if (up(v) === 'REPLACE' && up(v - 1) === 'OR') v -= 2;
      return up(v) === 'CREATE' && startsStatement(v) ? 'elements' : undefined;
    }
    return undefined;
  };
  const sites: CloseParenSite[] = [];
  const open: Array<ParenGroup | undefined> = [];
  code.forEach((t, k) => {
    if (t.text === '(') open.push(groupOf(k));
    else if (t.text === ')' && open.length > 0) {
      const group = open.pop();
      if (!group) return;
      const word = (j: number): boolean => ['word', 'number', 'qident'].includes(code[j]?.type ?? '');
      const apart = word(k - 1) && word(k + 1) && code[k - 1].end === t.start && code[k + 1].start === t.end;
      sites.push({ group, from: t.start, to: t.end, text: apart ? ' ' : '' });
    }
  });
  return sites;
}

/**
 * Operators that remove one required token whose name the error must give (§3.2): the first removed token. Operators
 * that remove a name, a value, a list or a pair of parentheses are checked by count only.
 */
const MESSAGE_OPERATORS: ReadonlySet<string> = new Set([
  'drop-semicolon',
  'drop-top-semicolon',
  'drop-signal-set',
  'drop-message-text',
  'drop-join-on',
  'drop-cte-as',
  'drop-cast-as',
  'drop-case-then',
  'drop-case-when',
  'drop-comma-before-case',
  'drop-update-set',
  'drop-insert-values',
  'drop-merge-using',
  'drop-merge-then',
  'drop-then-do',
  'drop-for-in',
  'drop-for-range-dots',
  'drop-for-as',
  'drop-cursor-for',
  'drop-fetch-into',
  'drop-primary-key',
  'drop-not-null',
  'drop-references',
  'drop-view-as',
  'drop-index-on',
  'drop-grant-to',
  'drop-grant-on',
  'drop-privilege-comma',
  'drop-close-paren',
]);

/** One site: the operator, the cuts `[from, to, text]` in source order, and the token the first cut removes. */
interface Cut {
  readonly operator: string;
  readonly cuts: ReadonlyArray<readonly [number, number, string]>;
}

function mutants(src: Source): Mutant[] {
  const lineIn = (text: string, at: number): number => text.slice(0, at).split('\n').length;
  const contextAt = (at: number): string => {
    const lineStart = src.text.lastIndexOf('\n', at - 1) + 1;
    const lineEnd = src.text.indexOf('\n', at);
    return src.text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).trim();
  };
  const make = ({ operator, cuts }: Cut, exactlyOne: boolean, keyAt: number): Mutant => {
    let text = src.text;
    for (const [from, to, by] of [...cuts].reverse()) text = text.slice(0, from) + by + text.slice(to);
    const [from, to, by] = cuts[0];
    let expect: Mutant['expect'];
    if (MESSAGE_OPERATORS.has(operator)) {
      // The first removed token, and the window from the cut to the next token after it, comments skipped. Removing
      // one `)` of `))` gives the same text as removing the other: the window runs past the `)` run.
      const token = tokenize(src.text.slice(from, to)).find((t) => !/^\s/.test(t.text))?.text.toUpperCase() ?? '';
      const next = tokenize(text.slice(from + by.length), { collapseFormatOff: false }).find(
        (t) => t.type !== 'lineComment' && t.type !== 'blockComment' && !/^\s/.test(t.text) && !(token === ')' && t.text === ')')
      );
      const nextAt = next ? from + by.length + next.start : text.length;
      expect = { token, lines: [lineIn(text, from), lineIn(text, nextAt)] };
    }
    return { key: `${src.id}:${lineIn(src.text, keyAt)}:${operator}`, text, context: contextAt(keyAt), exactlyOne, expect };
  };
  const dropSemicolon = semicolonSites(src.text).map(({ operator, at, next }) =>
    make({ operator, cuts: [[at, at + 1, '']] }, operator === 'drop-top-semicolon' || COMPOUND_STARTERS.has(next), at)
  );
  const dropSignalWord = signalSites(src.text).map(({ operator, from, to }) => make({ operator, cuts: [[from, to, '']] }, true, to));
  const dropQueryPart = querySites(src.text).map(({ operator, from, to }) => make({ operator, cuts: [[from, to, '']] }, true, to));
  const dropDmlPart = dmlSites(src.text).map(({ operator, cuts }) => make({ operator, cuts: cuts.map(([a, b]) => [a, b, ''] as const) }, true, cuts[0][1]));
  const dropSqlScriptPart = sqlscriptSites(src.text).map(({ operator, from, to, text }) => make({ operator, cuts: [[from, to, text]] }, true, to));
  const dropDdlPart = ddlSites(src.text).map(({ operator, cuts }) => make({ operator, cuts: cuts.map(([a, b]) => [a, b, ''] as const) }, true, cuts[0][1]));
  const dropCloseParen = closeParenSites(src.text).map(({ from, to, text }) => make({ operator: 'drop-close-paren', cuts: [[from, to, text]] }, true, to));
  return [...dropSemicolon, ...dropSignalWord, ...dropQueryPart, ...dropDmlPart, ...dropSqlScriptPart, ...dropDdlPart, ...dropCloseParen];
}

interface Reported {
  readonly ruleId: string;
  /** The text the diagnostic covers. */
  readonly at: string;
  readonly line: number;
  readonly message: string;
}

const errorsOf = (m: Mutant, languageId: string): Reported[] =>
  syntaxErrors(m.text, languageId)
    .filter((d) => d.severity === 'error')
    .map((d) => ({ ruleId: d.ruleId, at: m.text.slice(d.start, d.end), line: m.text.slice(0, d.start).split('\n').length, message: d.message }));

/**
 * The error names the removed token, quoted alone or at the start of a quoted phrase (`'USING <source>'`), and starts in
 * the mutant's line window (§3.2).
 */
const namesToken = (e: Reported, expect: NonNullable<Mutant['expect']>): boolean => {
  const message = e.message.toUpperCase();
  const named = message.includes(`'${expect.token}'`) || message.includes(`'${expect.token} `);
  return named && e.line >= expect.lines[0] && e.line <= expect.lines[1];
};

const all = sources()
  .filter((s) => syntaxErrors(s.text, s.languageId).length === 0)
  .map((s) => ({ source: s, mutants: mutants(s) }))
  .filter((s) => s.mutants.length > 0);

test('mutation sweep: sources and sites are seeded', () => {
  const count = all.reduce((n, s) => n + s.mutants.length, 0);
  assert.ok(all.length >= 10, `expected >= 10 sources with mutation sites, found ${all.length}`);
  assert.ok(count >= 50, `expected >= 50 mutants, found ${count}`);
  const countOf = (operator: string): number => all.reduce((sum, s) => sum + s.mutants.filter((m) => m.key.endsWith(`:${operator}`)).length, 0);
  for (const operator of ['drop-signal-code', 'drop-signal-set', 'drop-message-text']) {
    assert.ok(countOf(operator) >= 3, `expected >= 3 ${operator} mutants, found ${countOf(operator)}`);
  }
  const queryOperators: QueryOperator[] = [
    'drop-join-on',
    'drop-join-condition',
    'drop-cte-as',
    'drop-cast-as',
    'drop-limit-value',
    'drop-order-by-list',
    'drop-group-by-list',
    'drop-set-query',
    'drop-exists-subquery',
    'drop-not-operand',
    'drop-over-window',
    'drop-case-then',
    'drop-case-when',
    'drop-comma-before-case',
    'drop-from-source',
  ];
  for (const operator of queryOperators) assert.ok(countOf(operator) >= 2, `expected >= 2 ${operator} mutants, found ${countOf(operator)}`);
  const dmlOperators: DmlOperator[] = [
    'drop-update-set',
    'drop-update-assignment',
    'drop-insert-values',
    'drop-values-parens',
    'drop-dml-target',
    'drop-merge-using',
    'drop-merge-then',
  ];
  for (const operator of dmlOperators) assert.ok(countOf(operator) >= 2, `expected >= 2 ${operator} mutants, found ${countOf(operator)}`);
  const sqlscriptOperators: SqlScriptOperator[] = [
    'drop-statement-condition',
    'drop-then-do',
    'drop-for-in',
    'drop-for-range-dots',
    'drop-for-as',
    'drop-cursor-for',
    'drop-fetch-into',
    'drop-condition-code',
    'drop-param-type',
    'misspell-type',
  ];
  for (const operator of sqlscriptOperators) assert.ok(countOf(operator) >= 2, `expected >= 2 ${operator} mutants, found ${countOf(operator)}`);
  const ddlOperators: DdlOperator[] = [
    'drop-ddl-name',
    'drop-primary-key',
    'drop-not-null',
    'drop-column-default',
    'drop-references',
    'drop-add-parens',
    'drop-view-as',
    'drop-index-on',
    'drop-grant-to',
    'drop-grant-on',
    'drop-privilege-comma',
    'drop-grantee',
  ];
  for (const operator of ddlOperators) assert.ok(countOf(operator) >= 2, `expected >= 2 ${operator} mutants, found ${countOf(operator)}`);
  assert.ok(countOf('drop-close-paren') >= 100, `expected >= 100 drop-close-paren mutants, found ${countOf('drop-close-paren')}`);
  const keys = new Set(all.flatMap((s) => s.mutants.map((m) => m.key)));
  const stale = [...KNOWN_GAPS.keys()].filter((k) => !keys.has(k));
  assert.deepEqual(stale, [], 'KNOWN_GAPS entries that name no mutant');
});

for (const { source, mutants: list } of all) {
  test(`mutation ${source.id}`, () => {
    const shown = (errors: readonly Reported[]): string => errors.map((e) => `${e.ruleId} line ${e.line} '${e.at}': ${e.message}`).join(' | ');
    /** Failures by kind; a mutant fails one check at most. */
    const failures = { missed: [] as string[], cascades: [] as string[], unnamed: [] as string[] };
    /** `KNOWN_GAPS` keys of this source with a failing mutant (several mutants may share a key). */
    const failingGaps = new Set<string>();
    for (const m of list) {
      const errors = errorsOf(m, source.languageId);
      let failure: [keyof typeof failures, string] | null = null;
      if (errors.length === 0) failure = ['missed', `${m.key}  ${m.context}`];
      else if (m.exactlyOne && errors.length > 1) failure = ['cascades', `${m.key}  ${m.context}  ${shown(errors)}`];
      else if (m.expect && !errors.some((e) => namesToken(e, m.expect!))) {
        failure = ['unnamed', `${m.key}  ${m.context}  expected '${m.expect.token}' on lines ${m.expect.lines.join('-')}: ${shown(errors)}`];
      }
      if (!failure) continue;
      if (KNOWN_GAPS.has(m.key)) failingGaps.add(m.key);
      else failures[failure[0]].push(failure[1]);
    }
    const fixed = [...new Set(list.map((m) => m.key))].filter((k) => KNOWN_GAPS.has(k) && !failingGaps.has(k));
    assert.deepEqual(failures.missed, [], 'mutants without an error diagnostic');
    assert.deepEqual(fixed, [], 'KNOWN_GAPS entries that pass now: remove them');
    assert.deepEqual(failures.cascades, [], 'mutants that must get one error with more than one');
    assert.deepEqual(failures.unnamed, [], 'mutants whose error does not name the removed token on its line');
  });
}

test('mutation sweep: site scan', () => {
  /** The text from the start of the site's line up to the site, top-level sites marked `top:`. */
  const sites = (s: string): string[] =>
    semicolonSites(s).map(({ operator, at }) => `${operator === 'drop-top-semicolon' ? 'top: ' : ''}${s.slice(s.lastIndexOf('\n', at - 1) + 1, at).trim()}`);
  // Statements of a block; not the final `END;`. A top-level statement before a statement on a later line
  assert.deepEqual(sites('SELECT 1 FROM dummy;\nDO BEGIN\n  x = 1;\n  y = 2;\nEND;'), ['top: SELECT 1 FROM dummy', 'x = 1', 'y = 2']);
  // Top level: after a routine `END` on the same line too; not before a statement on the same line, not before an
  // undecided verb (`SET`), not between a routine
  // header's `AS` and `BEGIN`
  assert.deepEqual(sites('DO BEGIN x = 1; END; SELECT 1 FROM dummy; SELECT 2 FROM dummy;'), ['DO BEGIN x = 1', 'top: DO BEGIN x = 1; END']);
  assert.deepEqual(sites('ALTER TABLE t ADD (a INT);\nDROP TABLE u;\nCREATE TABLE v (a INT);\nSET SCHEMA s;\nCALL p();'), [
    'top: ALTER TABLE t ADD (a INT)',
    'top: DROP TABLE u',
    'top: SET SCHEMA s',
  ]);
  assert.deepEqual(sites("ALTER SYSTEM RECLAIM VERSION SPACE;\nCREATE TABLE t (a INT);\nALTER SYSTEM CANCEL SESSION '1';\nALTER SYSTEM CLEAR SQL PLAN CACHE;"), [
    'top: ALTER SYSTEM RECLAIM VERSION SPACE',
    'top: CREATE TABLE t (a INT)',
    "top: ALTER SYSTEM CANCEL SESSION '1'",
  ]);
  assert.deepEqual(sites('PROCEDURE p AS\n  x INT;\nBEGIN\n  x = 1;\nEND;\nCALL p();'), ['x = 1', 'top: END']);
  // The `END` of a generated validity column closes nothing
  assert.deepEqual(sites('DO BEGIN\n  CREATE TABLE t (a TIMESTAMP GENERATED ALWAYS AS ROW END);\n  x = 1;\nEND;'), [
    'CREATE TABLE t (a TIMESTAMP GENERATED ALWAYS AS ROW END)',
    'x = 1',
  ]);
  // `END IF` closes nothing counted; a CASE expression's `END` closes its own level
  assert.deepEqual(sites('DO BEGIN\n  IF a THEN b = 1; END IF;\n  c = CASE WHEN d THEN 1 END;\nEND;'), [
    'IF a THEN b = 1',
    'IF a THEN b = 1; END IF',
    'c = CASE WHEN d THEN 1 END',
  ]);
  // A `;` in a string or parentheses, right after a block keyword, or next to another `;` holds no site
  assert.deepEqual(sites("DO BEGIN\n  EXEC 'a;b';\n  x = f(1);\n  IF a THEN ; END IF;\n  ;\nEND;"), ["EXEC 'a;b'", 'x = f(1)']);
});

test('mutation sweep: SIGNAL site scan', () => {
  /** Each `SIGNAL` / `RESIGNAL` mutant as `<operator>: <text>`. */
  const dropped = (s: string): string[] => signalSites(s).map(({ operator, from, to }) => `${operator}: ${s.slice(0, from) + s.slice(to)}`);
  assert.deepEqual(dropped("SIGNAL SQL_ERROR_CODE 10001 SET MESSAGE_TEXT = 'x';"), [
    "drop-signal-code: SIGNAL SQL_ERROR_CODE SET MESSAGE_TEXT = 'x';",
    "drop-signal-set: SIGNAL SQL_ERROR_CODE 10001 MESSAGE_TEXT = 'x';",
    "drop-message-text: SIGNAL SQL_ERROR_CODE 10001 SET = 'x';",
  ]);
  // A condition name or a bare `RESIGNAL` has no code; a `SET` of the next statement is not the signal's
  assert.deepEqual(dropped("RESIGNAL SET MESSAGE_TEXT = 'x';"), ["drop-signal-set: RESIGNAL MESSAGE_TEXT = 'x';", "drop-message-text: RESIGNAL SET = 'x';"]);
  assert.deepEqual(dropped("SIGNAL c; UPDATE t SET MESSAGE_TEXT = 'x';"), []);
  // The `SQL_ERROR_CODE` of a handler or condition declaration holds no site
  assert.deepEqual(dropped('DECLARE c CONDITION FOR SQL_ERROR_CODE 10001;\nDECLARE EXIT HANDLER FOR SQL_ERROR_CODE 301 RESIGNAL;'), []);
});

test('mutation sweep: CASE and select list comma site scan', () => {
  /** Each CASE / comma mutant as `<operator>: <text>`. */
  const dropped = (s: string): string[] =>
    querySites(s)
      .filter(({ operator }) => ['drop-case-then', 'drop-case-when', 'drop-comma-before-case'].includes(operator))
      .map(({ operator, from, to }) => `${operator}: ${s.slice(0, from) + s.slice(to)}`);
  assert.deepEqual(dropped("SELECT a, CASE WHEN b > 1 THEN 'x' WHEN b > 0 THEN 'y' END AS c FROM t;"), [
    "drop-comma-before-case: SELECT a CASE WHEN b > 1 THEN 'x' WHEN b > 0 THEN 'y' END AS c FROM t;",
    "drop-case-when: SELECT a, CASE b > 1 THEN 'x' WHEN b > 0 THEN 'y' END AS c FROM t;",
    "drop-case-then: SELECT a, CASE WHEN b > 1 'x' WHEN b > 0 THEN 'y' END AS c FROM t;",
    "drop-case-when: SELECT a, CASE WHEN b > 1 THEN 'x' b > 0 THEN 'y' END AS c FROM t;",
    "drop-case-then: SELECT a, CASE WHEN b > 1 THEN 'x' WHEN b > 0 'y' END AS c FROM t;",
  ]);
  // The source of a query's FROM before a clause word, `,`, `)` or `;`; not before an alias, nor `IS DISTINCT FROM`
  const sources = (src: string): string[] =>
    querySites(src)
      .filter(({ operator }) => operator === 'drop-from-source')
      .map(({ from, to }) => src.slice(0, from) + src.slice(to));
  assert.deepEqual(sources('SELECT a FROM s.t, u JOIN v ON 1 = 1 WHERE a IN (SELECT b FROM w);'), [
    'SELECT a FROM, u JOIN v ON 1 = 1 WHERE a IN (SELECT b FROM w);',
    'SELECT a FROM s.t, u JOIN v ON 1 = 1 WHERE a IN (SELECT b FROM);',
  ]);
  assert.deepEqual(sources('SELECT a FROM t x; SELECT a IS DISTINCT FROM b FROM DUMMY;'), []);
  // A SQLScript CASE statement holds no CASE expression site
  assert.deepEqual(dropped('DO BEGIN CASE WHEN :a > 1 THEN a = 1; END CASE; END;'), []);
  // A comma outside a select list, or glued to the CASE, holds no comma site
  const commas = (src: string): string[] => dropped(src).filter((r) => r.startsWith('drop-comma-before-case'));
  assert.deepEqual(commas('SELECT a FROM t ORDER BY a, CASE WHEN b = 1 THEN 1 END;'), []);
  assert.deepEqual(commas('SELECT a,CASE WHEN b = 1 THEN 1 END FROM t;'), []);
});

test('mutation sweep: DML site scan', () => {
  /** Each DML mutant as `<operator>: <text>`. */
  const dropped = (s: string): string[] =>
    dmlSites(s).map(({ operator, cuts }) => {
      let text = s;
      for (const [from, to] of [...cuts].reverse()) text = text.slice(0, from) + text.slice(to);
      return `${operator}: ${text}`;
    });
  assert.deepEqual(dropped('UPDATE t x SET x.a = 1, b = 2 WHERE c = 1;'), [
    'drop-update-set: UPDATE t x x.a = 1, b = 2 WHERE c = 1;',
    'drop-update-assignment: UPDATE t x SET, b = 2 WHERE c = 1;',
  ]);
  assert.deepEqual(dropped('INSERT INTO s.t (a) VALUES (f(1));'), [
    'drop-dml-target: INSERT INTO (a) VALUES (f(1));',
    'drop-insert-values: INSERT INTO s.t (a) (f(1));',
    'drop-values-parens: INSERT INTO s.t (a) VALUES f(1);',
  ]);
  // A target followed by an alias holds no target site: the alias would become the table
  assert.deepEqual(dropped('MERGE INTO t x USING s ON x.a = s.a WHEN MATCHED THEN UPDATE SET a = 1;'), [
    'drop-merge-using: MERGE INTO t x s ON x.a = s.a WHEN MATCHED THEN UPDATE SET a = 1;',
    'drop-merge-then: MERGE INTO t x USING s ON x.a = s.a WHEN MATCHED UPDATE SET a = 1;',
  ]);
  // Each branch's THEN, after a condition too; not the THEN of a CASE expression inside it
  assert.deepEqual(
    dropped("MERGE INTO t USING s ON t.a = s.a WHEN MATCHED AND s.b > 0 THEN UPDATE SET b = CASE WHEN s.b > 1 THEN 1 END WHEN NOT MATCHED THEN DELETE;").map((r) => r.split(':')[0]),
    ['drop-dml-target', 'drop-merge-using', 'drop-merge-then', 'drop-merge-then']
  );
  assert.deepEqual(dropped('DELETE HISTORY FROM t WHERE a = 1;\nDELETE t x WHERE a = 1;'), ['drop-dml-target: DELETE HISTORY FROM WHERE a = 1;\nDELETE t x WHERE a = 1;']);
  // Not a statement start (a trigger event, a cursor's FOR UPDATE), the operations of a MERGE, a positioned delete
  // without FROM, glued `VALUES(`, and an UPDATE whose target the parser does not model (TOP)
  assert.deepEqual(
    dropped('CREATE TRIGGER tr AFTER UPDATE ON t FOR EACH ROW BEGIN END;\nDELETE t WHERE CURRENT OF c;\nUPDATE TOP 1 t SET a = 1;'),
    []
  );
  assert.deepEqual(dropped('UPSERT t VALUES(1);'), ['drop-dml-target: UPSERT VALUES(1);', 'drop-insert-values: UPSERT t(1);']);
});

test('mutation sweep: SQLScript site scan', () => {
  /** Each SQLScript mutant as `<operator>: <text>`. */
  const dropped = (s: string): string[] => sqlscriptSites(s).map(({ operator, from, to, text }) => `${operator}: ${s.slice(0, from) + text + s.slice(to)}`);
  assert.deepEqual(dropped('DO BEGIN IF :a > 1 THEN a = 1; ELSEIF :a < 0 THEN a = 2; END IF; WHILE :a < 3 DO a = :a + 1; END WHILE; END;'), [
    'drop-statement-condition: DO BEGIN IF THEN a = 1; ELSEIF :a < 0 THEN a = 2; END IF; WHILE :a < 3 DO a = :a + 1; END WHILE; END;',
    'drop-then-do: DO BEGIN IF :a > 1 a = 1; ELSEIF :a < 0 THEN a = 2; END IF; WHILE :a < 3 DO a = :a + 1; END WHILE; END;',
    'drop-statement-condition: DO BEGIN IF :a > 1 THEN a = 1; ELSEIF THEN a = 2; END IF; WHILE :a < 3 DO a = :a + 1; END WHILE; END;',
    'drop-then-do: DO BEGIN IF :a > 1 THEN a = 1; ELSEIF :a < 0 a = 2; END IF; WHILE :a < 3 DO a = :a + 1; END WHILE; END;',
    'drop-statement-condition: DO BEGIN IF :a > 1 THEN a = 1; ELSEIF :a < 0 THEN a = 2; END IF; WHILE DO a = :a + 1; END WHILE; END;',
    'drop-then-do: DO BEGIN IF :a > 1 THEN a = 1; ELSEIF :a < 0 THEN a = 2; END IF; WHILE :a < 3 a = :a + 1; END WHILE; END;',
  ]);
  assert.deepEqual(dropped('DO BEGIN FOR i IN 1..3 DO a = :i; END FOR; FOR r AS c(1) DO a = 1; END FOR; END;'), [
    'drop-then-do: DO BEGIN FOR i IN 1..3 a = :i; END FOR; FOR r AS c(1) DO a = 1; END FOR; END;',
    'drop-for-in: DO BEGIN FOR i 1..3 DO a = :i; END FOR; FOR r AS c(1) DO a = 1; END FOR; END;',
    'drop-for-range-dots: DO BEGIN FOR i IN 1 3 DO a = :i; END FOR; FOR r AS c(1) DO a = 1; END FOR; END;',
    'drop-then-do: DO BEGIN FOR i IN 1..3 DO a = :i; END FOR; FOR r AS c(1) a = 1; END FOR; END;',
    'drop-for-as: DO BEGIN FOR i IN 1..3 DO a = :i; END FOR; FOR r c(1) DO a = 1; END FOR; END;',
  ]);
  assert.deepEqual(dropped('DO BEGIN DECLARE CURSOR c (p INT) FOR SELECT 1 FROM DUMMY; DECLARE e CONDITION FOR SQL_ERROR_CODE 10001; FETCH c INTO a; END;'), [
    'drop-cursor-for: DO BEGIN DECLARE CURSOR c (p INT) SELECT 1 FROM DUMMY; DECLARE e CONDITION FOR SQL_ERROR_CODE 10001; FETCH c INTO a; END;',
    'drop-condition-code: DO BEGIN DECLARE CURSOR c (p INT) FOR SELECT 1 FROM DUMMY; DECLARE e CONDITION FOR SQL_ERROR_CODE; FETCH c INTO a; END;',
    'drop-fetch-into: DO BEGIN DECLARE CURSOR c (p INT) FOR SELECT 1 FROM DUMMY; DECLARE e CONDITION FOR SQL_ERROR_CODE 10001; FETCH c a; END;',
  ]);
  assert.deepEqual(dropped("CREATE PROCEDURE p (IN a INTEGER, IN b s.BIGINT) AS BEGIN DECLARE x, y CONSTANT NVARCHAR(5) = CAST(:a AS VARCHAR(5)); DECLARE z DOUBLE ARRAY; END;"), [
    "drop-param-type: CREATE PROCEDURE p (IN a, IN b s.BIGINT) AS BEGIN DECLARE x, y CONSTANT NVARCHAR(5) = CAST(:a AS VARCHAR(5)); DECLARE z DOUBLE ARRAY; END;",
    "misspell-type: CREATE PROCEDURE p (IN a INTEGR, IN b s.BIGINT) AS BEGIN DECLARE x, y CONSTANT NVARCHAR(5) = CAST(:a AS VARCHAR(5)); DECLARE z DOUBLE ARRAY; END;",
    "drop-param-type: CREATE PROCEDURE p (IN a INTEGER, IN b) AS BEGIN DECLARE x, y CONSTANT NVARCHAR(5) = CAST(:a AS VARCHAR(5)); DECLARE z DOUBLE ARRAY; END;",
    "misspell-type: CREATE PROCEDURE p (IN a INTEGER, IN b s.BIGINT) AS BEGIN DECLARE x, y CONSTANT NVARCHR(5) = CAST(:a AS VARCHAR(5)); DECLARE z DOUBLE ARRAY; END;",
    "misspell-type: CREATE PROCEDURE p (IN a INTEGER, IN b s.BIGINT) AS BEGIN DECLARE x, y CONSTANT NVARCHAR(5) = CAST(:a AS VARCHR(5)); DECLARE z DOUBLE ARRAY; END;",
    "misspell-type: CREATE PROCEDURE p (IN a INTEGER, IN b s.BIGINT) AS BEGIN DECLARE x, y CONSTANT NVARCHAR(5) = CAST(:a AS VARCHAR(5)); DECLARE z DOUBE ARRAY; END;",
  ]);
  assert.deepEqual(dropped("CREATE PROCEDURE p (@AnalyzerSuppress('X') IN a INT DEFAULT 1, OUT o TABLE (x INT)) AS BEGIN END;"), [
    "drop-param-type: CREATE PROCEDURE p (@AnalyzerSuppress('X') IN a DEFAULT 1, OUT o TABLE (x INT)) AS BEGIN END;",
    "drop-param-type: CREATE PROCEDURE p (@AnalyzerSuppress('X') IN a INT DEFAULT 1, OUT o) AS BEGIN END;",
  ]);
  // Not a statement start (a handler's FOR, a query's FOR UPDATE), a cursor between a routine header and BEGIN, a
  // library member's parameters, a loop without a range
  assert.deepEqual(
    dropped('PROCEDURE p AS CURSOR c FOR SELECT 1 FROM DUMMY; BEGIN DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL; SELECT a FROM t FOR UPDATE; END;'),
    []
  );
  assert.deepEqual(dropped('LIBRARY l AS BEGIN PUBLIC PROCEDURE m (IN a INT) AS BEGIN END; END;'), []);
});

test('mutation sweep: DDL site scan', () => {
  /** Each DDL mutant as `<operator>: <text>`. */
  const dropped = (s: string): string[] =>
    ddlSites(s).map(({ operator, cuts }) => {
      let text = s;
      for (const [from, to] of [...cuts].reverse()) text = text.slice(0, from) + text.slice(to);
      return `${operator}: ${text}`;
    });
  assert.deepEqual(dropped("CREATE COLUMN TABLE t (a INT NOT NULL PRIMARY KEY, b INT DEFAULT 0, FOREIGN KEY (b) REFERENCES u (b));"), [
    "drop-ddl-name: CREATE COLUMN TABLE (a INT NOT NULL PRIMARY KEY, b INT DEFAULT 0, FOREIGN KEY (b) REFERENCES u (b));",
    "drop-not-null: CREATE COLUMN TABLE t (a INT NOT PRIMARY KEY, b INT DEFAULT 0, FOREIGN KEY (b) REFERENCES u (b));",
    "drop-primary-key: CREATE COLUMN TABLE t (a INT NOT NULL PRIMARY, b INT DEFAULT 0, FOREIGN KEY (b) REFERENCES u (b));",
    "drop-column-default: CREATE COLUMN TABLE t (a INT NOT NULL PRIMARY KEY, b INT DEFAULT, FOREIGN KEY (b) REFERENCES u (b));",
    "drop-references: CREATE COLUMN TABLE t (a INT NOT NULL PRIMARY KEY, b INT DEFAULT 0, FOREIGN KEY (b) u (b));",
  ]);
  assert.deepEqual(dropped('CREATE VIEW v AS SELECT a FROM t;\nCREATE UNIQUE INDEX i ON t (a);\nDROP PUBLIC SYNONYM s;'), [
    'drop-ddl-name: CREATE VIEW AS SELECT a FROM t;\nCREATE UNIQUE INDEX i ON t (a);\nDROP PUBLIC SYNONYM s;',
    'drop-view-as: CREATE VIEW v SELECT a FROM t;\nCREATE UNIQUE INDEX i ON t (a);\nDROP PUBLIC SYNONYM s;',
    'drop-ddl-name: CREATE VIEW v AS SELECT a FROM t;\nCREATE UNIQUE INDEX ON t (a);\nDROP PUBLIC SYNONYM s;',
    'drop-index-on: CREATE VIEW v AS SELECT a FROM t;\nCREATE UNIQUE INDEX i t (a);\nDROP PUBLIC SYNONYM s;',
    'drop-ddl-name: CREATE VIEW v AS SELECT a FROM t;\nCREATE UNIQUE INDEX i ON t (a);\nDROP PUBLIC SYNONYM;',
  ]);
  assert.deepEqual(dropped('ALTER TABLE t ADD (a INT);\nGRANT SELECT ON SCHEMA s TO r WITH GRANT OPTION;'), [
    'drop-add-parens: ALTER TABLE t ADD a INT;\nGRANT SELECT ON SCHEMA s TO r WITH GRANT OPTION;',
    'drop-grant-to: ALTER TABLE t ADD (a INT);\nGRANT SELECT ON SCHEMA s r WITH GRANT OPTION;',
    'drop-grantee: ALTER TABLE t ADD (a INT);\nGRANT SELECT ON SCHEMA s TO WITH GRANT OPTION;',
  ]);
  // REVOKE takes FROM; the ON of an object privilege before a plain object, the `,` between two object privileges
  assert.deepEqual(dropped('REVOKE INSERT, SELECT ON s.t FROM r;'), [
    'drop-privilege-comma: REVOKE INSERT SELECT ON s.t FROM r;',
    'drop-grant-on: REVOKE INSERT, SELECT s.t FROM r;',
    'drop-grant-to: REVOKE INSERT, SELECT ON s.t r;',
    'drop-grantee: REVOKE INSERT, SELECT ON s.t FROM;',
  ]);
  // A grant without ON holds its grantee only; a schema object or a system privilege list holds no ON or `,` site
  assert.deepEqual(dropped('GRANT r TO u;'), ['drop-grantee: GRANT r TO;']);
  assert.deepEqual(dropped('GRANT CATALOG READ, DATA ADMIN TO u WITH ADMIN OPTION;'), ['drop-grantee: GRANT CATALOG READ, DATA ADMIN TO WITH ADMIN OPTION;']);
  // Two grantees hold no TO or grantee site
  assert.deepEqual(dropped('GRANT SELECT ON t TO r, u;'), ['drop-grant-on: GRANT SELECT t TO r, u;']);
  // Not a site: a virtual table, a table group, a table function's return type, an expression's IS NOT NULL, a
  // default that is followed by another attribute, a drop with options
  const none = [
    "CREATE VIRTUAL TABLE v (a INT) AT src.'x';",
    'CREATE TABLE GROUP g ADD TABLE t;',
    'CREATE FUNCTION f () RETURNS TABLE (a INT NOT NULL) AS BEGIN RETURN SELECT 1 AS a FROM DUMMY; END;',
    "ALTER TABLE t2 ALTER (a INT CHECK (a IS NOT NULL), b INT DEFAULT 0 COMMENT 'x');",
    'DROP TABLE t CASCADE;',
  ];
  for (const src of none) assert.deepEqual(dropped(src), [], src);
});

test('mutation sweep: closing parenthesis site scan', () => {
  /** Each `drop-close-paren` mutant as `<group>: <text>`. */
  const dropped = (s: string): string[] => closeParenSites(s).map(({ group, from, to, text }) => `${group}: ${s.slice(0, from) + text + s.slice(to)}`);
  const proc = 'CREATE PROCEDURE p (IN a NVARCHAR(10)) AS BEGIN SELECT ROUND(x, 2) FROM t WHERE b IN (1, 2) AND c IN (SELECT c FROM u); END;';
  assert.deepEqual(dropped(proc), [
    'type-args: CREATE PROCEDURE p (IN a NVARCHAR(10) AS BEGIN SELECT ROUND(x, 2) FROM t WHERE b IN (1, 2) AND c IN (SELECT c FROM u); END;',
    'parameters: CREATE PROCEDURE p (IN a NVARCHAR(10) AS BEGIN SELECT ROUND(x, 2) FROM t WHERE b IN (1, 2) AND c IN (SELECT c FROM u); END;',
    'call: CREATE PROCEDURE p (IN a NVARCHAR(10)) AS BEGIN SELECT ROUND(x, 2 FROM t WHERE b IN (1, 2) AND c IN (SELECT c FROM u); END;',
    'in-list: CREATE PROCEDURE p (IN a NVARCHAR(10)) AS BEGIN SELECT ROUND(x, 2) FROM t WHERE b IN (1, 2 AND c IN (SELECT c FROM u); END;',
    'subquery: CREATE PROCEDURE p (IN a NVARCHAR(10)) AS BEGIN SELECT ROUND(x, 2) FROM t WHERE b IN (1, 2) AND c IN (SELECT c FROM u; END;',
  ]);
  // Table element lists and value lists; a space keeps `x` and `AS` apart when the `)` between them goes
  assert.deepEqual(dropped('CREATE COLUMN TABLE t (a INT);\nALTER TABLE t ADD (b INT);\nINSERT INTO t VALUES (1);\nSELECT ROUND(x)AS r FROM t;'), [
    'elements: CREATE COLUMN TABLE t (a INT;\nALTER TABLE t ADD (b INT);\nINSERT INTO t VALUES (1);\nSELECT ROUND(x)AS r FROM t;',
    'elements: CREATE COLUMN TABLE t (a INT);\nALTER TABLE t ADD (b INT;\nINSERT INTO t VALUES (1);\nSELECT ROUND(x)AS r FROM t;',
    'values: CREATE COLUMN TABLE t (a INT);\nALTER TABLE t ADD (b INT);\nINSERT INTO t VALUES (1;\nSELECT ROUND(x)AS r FROM t;',
    'call: CREATE COLUMN TABLE t (a INT);\nALTER TABLE t ADD (b INT);\nINSERT INTO t VALUES (1);\nSELECT ROUND(x AS r FROM t;',
  ]);
  // Not a site: a user function, a qualified name, a name apart from its `(`, a string, a comment. The `(` of a FOR
  // loop over a query is a subquery, not an IN list
  assert.deepEqual(dropped("SELECT my_fn(1), s.round(2), ROUND (3), 'a)' FROM t; -- )\nDO BEGIN FOR i IN (SELECT 1 AS a FROM DUMMY) DO x = 1; END FOR; END;"), [
    "subquery: SELECT my_fn(1), s.round(2), ROUND (3), 'a)' FROM t; -- )\nDO BEGIN FOR i IN (SELECT 1 AS a FROM DUMMY DO x = 1; END FOR; END;",
  ]);
});
