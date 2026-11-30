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
 * Spec: docs/specs/diagnostics/conformance-harness.md §3
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { COMPOUND_BOUNDARY_PREV_WORDS } from '../src/analyzer/keyword-sets';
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
  /** The next statement after the site is a compound statement. */
  readonly beforeCompound: boolean;
}

interface Site {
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

/** The `;` sites of `drop-semicolon` (§3.2). */
function semicolonSites(text: string): Site[] {
  const code = tokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const up = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');
  const sites: Site[] = [];
  /** Open `BEGIN` (`B`) and `CASE` (`C`) levels. */
  const levels: Array<'B' | 'C'> = [];
  let depth = 0;
  code.forEach((t, k) => {
    const w = up(t);
    if (t.text === '(' || t.text === '[') depth++;
    else if (t.text === ')' || t.text === ']') depth = Math.max(0, depth - 1);
    else if (w === 'BEGIN') levels.push('B');
    else if (w === 'CASE' && up(code[k - 1]) !== 'END') levels.push('C');
    else if (w === 'END' && !UNCOUNTED_END_SUFFIXES.has(up(code[k + 1]))) levels.pop();
    else if (t.text === ';' && depth === 0 && levels.includes('B')) {
      const prev = code[k - 1];
      const next = code[k + 1];
      if (!prev || !next || prev.text === ';' || next.text === ';' || COMPOUND_BOUNDARY_PREV_WORDS.has(up(prev))) return;
      sites.push({ at: t.start, next: up(next) });
    }
  });
  return sites;
}

function mutants(src: Source): Mutant[] {
  return semicolonSites(src.text).map(({ at, next }) => {
    const line = src.text.slice(0, at).split('\n').length;
    const lineStart = src.text.lastIndexOf('\n', at - 1) + 1;
    const lineEnd = src.text.indexOf('\n', at);
    return {
      key: `${src.id}:${line}:drop-semicolon`,
      text: src.text.slice(0, at) + src.text.slice(at + 1),
      context: src.text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).trim(),
      beforeCompound: COMPOUND_STARTERS.has(next),
    };
  });
}

const errorsOf = (m: Mutant, languageId: string): string[] =>
  syntaxErrors(m.text, languageId)
    .filter((d) => d.severity === 'error')
    .map((d) => `${d.ruleId} '${m.text.slice(d.start, d.end)}'`);

/** A routine body in another language (`LANGUAGE GRAPH`, `LANGUAGE R`): the analyzer does not check it (§3.1). */
const FOREIGN_BODY = /\bLANGUAGE\s+(?!SQLSCRIPT\b)[A-Z_]+/i;

const all = sources()
  .filter((s) => !FOREIGN_BODY.test(s.text) && syntaxErrors(s.text, s.languageId).length === 0)
  .map((s) => ({ source: s, mutants: mutants(s) }))
  .filter((s) => s.mutants.length > 0);

test('mutation sweep: sources and sites are seeded', () => {
  const count = all.reduce((n, s) => n + s.mutants.length, 0);
  assert.ok(all.length >= 10, `expected >= 10 sources with drop-semicolon sites, found ${all.length}`);
  assert.ok(count >= 50, `expected >= 50 drop-semicolon mutants, found ${count}`);
  const keys = new Set(all.flatMap((s) => s.mutants.map((m) => m.key)));
  const stale = [...KNOWN_GAPS.keys()].filter((k) => !keys.has(k));
  assert.deepEqual(stale, [], 'KNOWN_GAPS entries that name no mutant');
});

for (const { source, mutants: list } of all) {
  test(`mutation drop-semicolon ${source.id}`, () => {
    const missed: string[] = [];
    const fixed: string[] = [];
    const cascades: string[] = [];
    for (const m of list) {
      const errors = errorsOf(m, source.languageId);
      const reported = errors.length > 0;
      if (!reported && !KNOWN_GAPS.has(m.key)) missed.push(`${m.key}  ${m.context}`);
      if (reported && KNOWN_GAPS.has(m.key)) fixed.push(m.key);
      if (m.beforeCompound && errors.length > 1) cascades.push(`${m.key}  ${m.context}  ${errors.join(', ')}`);
    }
    assert.deepEqual(missed, [], 'mutants without an error diagnostic');
    assert.deepEqual(fixed, [], 'KNOWN_GAPS entries that are reported now: remove them');
    assert.deepEqual(cascades, [], 'mutants before a compound statement with more than one error');
  });
}

test('mutation sweep: site scan', () => {
  /** The text from the start of the site's line up to the site. */
  const sites = (s: string): string[] => semicolonSites(s).map(({ at }) => s.slice(s.lastIndexOf('\n', at - 1) + 1, at).trim());
  // Statements of a block; not the final `END;`, not top-level statements
  assert.deepEqual(sites('SELECT 1 FROM dummy;\nDO BEGIN\n  x = 1;\n  y = 2;\nEND;'), ['x = 1', 'y = 2']);
  // `END IF` closes nothing counted; a CASE expression's `END` closes its own level
  assert.deepEqual(sites('DO BEGIN\n  IF a THEN b = 1; END IF;\n  c = CASE WHEN d THEN 1 END;\nEND;'), [
    'IF a THEN b = 1',
    'IF a THEN b = 1; END IF',
    'c = CASE WHEN d THEN 1 END',
  ]);
  // A `;` in a string or parentheses, right after a block keyword, or next to another `;` holds no site
  assert.deepEqual(sites("DO BEGIN\n  EXEC 'a;b';\n  x = f(1);\n  IF a THEN ; END IF;\n  ;\nEND;"), ["EXEC 'a;b'", 'x = f(1)']);
});
