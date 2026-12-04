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
 * Spec: docs/specs/diagnostics/conformance-harness.md §3
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { maskForeignBodies } from '../src/analyzer/foreign-bodies';
import { COMPOUND_BOUNDARY_PREV_WORDS, DDL_KEYWORDS } from '../src/analyzer/keyword-sets';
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
 * Mutants the analyzer does not report yet, as `<source>:<line>:<operator>` -> reason (§3.3). A listed mutant
 * that is reported fails the suite until its entry is removed.
 */
const KNOWN_GAPS: ReadonlyMap<string, string> = new Map<string, string>([]);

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
  /** Top level: the first two words of the current statement, and whether it is a routine header past its `AS`. */
  let stmtHead: string[] = [];
  let routine = false;
  let inHeader = false;
  code.forEach((t, k) => {
    const w = up(t);
    if (levels.length === 0 && depth === 0 && t.type === 'word') {
      if (stmtHead.length < 2) stmtHead.push(w);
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
      const head = stmtHead.join(' ');
      stmtHead = [];
      routine = false;
      if (!prev || !next || prev.text === ';' || next.text === ';') return;
      if (up(prev) === 'END' || (next.nlBefore > 0 && decidedTopStart(head, code, k + 1))) {
        sites.push({ operator: 'drop-top-semicolon', at: t.start, next: up(next) });
      }
    }
    if (w === 'BEGIN') inHeader = false;
  });
  return sites;
}

/**
 * The statement at `code[k]` starts with a word that `HANA-SYN-025` item 6b decides after a statement whose first two
 * words are `head` (§3.2): a query, DML, `MERGE INTO`, `MERGE DELTA`, `CALL`, `DO`, `GRANT`, `REVOKE`, `COMMENT ON`,
 * `EXPLAIN PLAN`, `IMPORT`, `EXPORT` or a DDL verb. After an `ALTER SYSTEM` statement, whose clauses start with DDL verbs,
 * a DDL verb is decided only as `ALTER SYSTEM`.
 */
function decidedTopStart(head: string, code: readonly Token[], k: number): boolean {
  const up = (j: number): string => (code[j]?.type === 'word' ? code[j].text.toUpperCase() : '');
  const w = up(k);
  if (w === 'MERGE') return up(k + 1) === 'INTO' || up(k + 1) === 'DELTA';
  if (DDL_KEYWORDS.has(w)) return head !== 'ALTER SYSTEM' || (w === 'ALTER' && up(k + 1) === 'SYSTEM');
  if (w === 'COMMENT') return up(k + 1) === 'ON';
  if (w === 'EXPLAIN') return up(k + 1) === 'PLAN';
  return ['SELECT', 'WITH', 'INSERT', 'UPDATE', 'DELETE', 'UPSERT', 'CALL', 'DO', 'GRANT', 'REVOKE', 'IMPORT', 'EXPORT'].includes(w);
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

function mutants(src: Source): Mutant[] {
  const lineOf = (at: number): number => src.text.slice(0, at).split('\n').length;
  const contextAt = (at: number): string => {
    const lineStart = src.text.lastIndexOf('\n', at - 1) + 1;
    const lineEnd = src.text.indexOf('\n', at);
    return src.text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).trim();
  };
  const dropSemicolon = semicolonSites(src.text).map(({ operator, at, next }) => ({
    key: `${src.id}:${lineOf(at)}:${operator}`,
    text: src.text.slice(0, at) + src.text.slice(at + 1),
    context: contextAt(at),
    exactlyOne: operator === 'drop-top-semicolon' || COMPOUND_STARTERS.has(next),
  }));
  const dropSignalWord = signalSites(src.text).map(({ operator, from, to }) => ({
    key: `${src.id}:${lineOf(to)}:${operator}`,
    text: src.text.slice(0, from) + src.text.slice(to),
    context: contextAt(to),
    exactlyOne: true,
  }));
  return [...dropSemicolon, ...dropSignalWord];
}

const errorsOf = (m: Mutant, languageId: string): string[] =>
  syntaxErrors(m.text, languageId)
    .filter((d) => d.severity === 'error')
    .map((d) => `${d.ruleId} '${m.text.slice(d.start, d.end)}'`);

const all = sources()
  .filter((s) => syntaxErrors(s.text, s.languageId).length === 0)
  .map((s) => ({ source: s, mutants: mutants(s) }))
  .filter((s) => s.mutants.length > 0);

test('mutation sweep: sources and sites are seeded', () => {
  const count = all.reduce((n, s) => n + s.mutants.length, 0);
  assert.ok(all.length >= 10, `expected >= 10 sources with mutation sites, found ${all.length}`);
  assert.ok(count >= 50, `expected >= 50 mutants, found ${count}`);
  for (const operator of ['drop-signal-code', 'drop-signal-set', 'drop-message-text']) {
    const n = all.reduce((sum, s) => sum + s.mutants.filter((m) => m.key.endsWith(`:${operator}`)).length, 0);
    assert.ok(n >= 3, `expected >= 3 ${operator} mutants, found ${n}`);
  }
  const keys = new Set(all.flatMap((s) => s.mutants.map((m) => m.key)));
  const stale = [...KNOWN_GAPS.keys()].filter((k) => !keys.has(k));
  assert.deepEqual(stale, [], 'KNOWN_GAPS entries that name no mutant');
});

for (const { source, mutants: list } of all) {
  test(`mutation ${source.id}`, () => {
    const missed: string[] = [];
    const fixed: string[] = [];
    const cascades: string[] = [];
    for (const m of list) {
      const errors = errorsOf(m, source.languageId);
      const reported = errors.length > 0;
      if (!reported && !KNOWN_GAPS.has(m.key)) missed.push(`${m.key}  ${m.context}`);
      if (reported && KNOWN_GAPS.has(m.key)) fixed.push(m.key);
      if (m.exactlyOne && errors.length > 1) cascades.push(`${m.key}  ${m.context}  ${errors.join(', ')}`);
    }
    assert.deepEqual(missed, [], 'mutants without an error diagnostic');
    assert.deepEqual(fixed, [], 'KNOWN_GAPS entries that are reported now: remove them');
    assert.deepEqual(cascades, [], 'mutants that must get one error with more than one');
  });
}

test('mutation sweep: site scan', () => {
  /** The text from the start of the site's line up to the site, top-level sites marked `top:`. */
  const sites = (s: string): string[] =>
    semicolonSites(s).map(({ operator, at }) => `${operator === 'drop-top-semicolon' ? 'top: ' : ''}${s.slice(s.lastIndexOf('\n', at - 1) + 1, at).trim()}`);
  // Statements of a block; not the final `END;`. A top-level statement before a statement on a later line
  assert.deepEqual(sites('SELECT 1 FROM dummy;\nDO BEGIN\n  x = 1;\n  y = 2;\nEND;'), ['top: SELECT 1 FROM dummy', 'x = 1', 'y = 2']);
  // Top level: after a routine `END` on the same line too; not before a statement on the same line, not before an
  // undecided verb (`SET`), not before a DDL verb after `ALTER SYSTEM` but `ALTER SYSTEM`, not between a routine
  // header's `AS` and `BEGIN`
  assert.deepEqual(sites('DO BEGIN x = 1; END; SELECT 1 FROM dummy; SELECT 2 FROM dummy;'), ['DO BEGIN x = 1', 'top: DO BEGIN x = 1; END']);
  assert.deepEqual(sites('ALTER TABLE t ADD (a INT);\nDROP TABLE u;\nCREATE TABLE v (a INT);\nSET SCHEMA s;\nCALL p();'), [
    'top: ALTER TABLE t ADD (a INT)',
    'top: DROP TABLE u',
    'top: SET SCHEMA s',
  ]);
  assert.deepEqual(sites("ALTER SYSTEM RECLAIM VERSION SPACE;\nCREATE TABLE t (a INT);\nALTER SYSTEM CANCEL SESSION '1';\nALTER SYSTEM CLEAR SQL PLAN CACHE;"), [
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
