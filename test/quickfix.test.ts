/**
 * QuickFix fixtures: every deterministic SQL / SQLScript QuickFix applied to a minimal broken snippet.
 *
 * Each case names one `HANA-SYN-*` rule and one QuickFix title. The test applies that fix, compares the result with
 * the expected text, and runs the conformance checks on it: no syntax diagnostic, and the formatter invariants hold.
 * Every other preferred fix offered on the input must also leave text without syntax diagnostics, so a fix never
 * produces text the analyzer rejects. The QuickFix matrix of `docs/specs/diagnostics/syntax-rules.md` must list each
 * rule as deterministic (`@fix`) or ambiguous (`@choice`).
 *
 * Format: docs/specs/diagnostics/conformance-harness.md §2.3
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { applyTextEdits } from '../src/analyzer/types';
import { formatterViolations, REPO_ROOT, syntaxErrors } from './helpers/conformance';

interface QuickFixCase {
  readonly file: string;
  readonly line: number;
  readonly title: string;
  readonly lang: string;
  readonly ruleId: string;
  readonly fixTitle: string;
  /** `@fix`: a deterministic, preferred fix. `@choice`: one of several non-preferred fixes. */
  readonly kind: 'fix' | 'choice';
  readonly input: string;
  readonly expected: string;
}

const FIXTURE_DIR = path.join(REPO_ROOT, 'test', 'fixtures', 'quickfix');

function parseCases(file: string): QuickFixCase[] {
  const lines = fs.readFileSync(path.join(FIXTURE_DIR, file), 'utf8').replace(/\r\n/g, '\n').split('\n');
  const out: QuickFixCase[] = [];
  let cur: { line: number; title: string; lang: string; ruleId: string; fixTitle: string; kind: 'fix' | 'choice'; input: string[]; expected: string[]; inExpect: boolean } | null = null;
  const flush = (): void => {
    if (!cur) return;
    assert.ok(cur.fixTitle, `${file}:${cur.line}: case without "-- @fix" or "-- @choice"`);
    assert.ok(cur.inExpect, `${file}:${cur.line}: case without "-- @expect"`);
    out.push({ file, line: cur.line, title: cur.title, lang: cur.lang, ruleId: cur.ruleId, fixTitle: cur.fixTitle, kind: cur.kind, input: cur.input.join('\n').trim(), expected: cur.expected.join('\n').trim() });
    cur = null;
  };
  lines.forEach((raw, idx) => {
    const caseMatch = /^-- @case\s+(.+)$/.exec(raw);
    if (caseMatch) {
      flush();
      cur = { line: idx + 1, title: caseMatch[1].trim(), lang: 'hanasql', ruleId: '', fixTitle: '', kind: 'fix', input: [], expected: [], inExpect: false };
      return;
    }
    if (!cur) {
      assert.ok(raw.trim() === '' || raw.startsWith('--'), `${file}:${idx + 1}: content before the first "-- @case"`);
      return;
    }
    const lang = /^-- @lang\s+(\S+)\s*$/.exec(raw);
    const fix = /^-- @(fix|choice)\s+(HANA-SYN-\d{3})\s+(.+)$/.exec(raw);
    if (lang && !cur.inExpect) cur.lang = lang[1];
    else if (fix && !cur.inExpect) {
      cur.kind = fix[1] as 'fix' | 'choice';
      cur.ruleId = fix[2];
      cur.fixTitle = fix[3].trim();
    } else if (/^-- @expect\s*$/.test(raw)) cur.inExpect = true;
    else (cur.inExpect ? cur.expected : cur.input).push(raw);
  });
  flush();
  return out;
}

const files = fs.readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.sql')).sort();
const cases = files.flatMap(parseCases);

test('quickfix fixtures: the suite is not empty', () => {
  assert.ok(cases.length > 0);
});

for (const c of cases) {
  test(`quickfix ${c.file}:${c.line} ${c.title}`, () => {
    const diags = syntaxErrors(c.input, c.lang);
    const owner = diags.find((d) => d.ruleId === c.ruleId && d.fixes.some((f) => f.title === c.fixTitle));
    const offered = diags.map((d) => `${d.ruleId}: ${d.fixes.map((f) => f.title).join(' | ') || '—'}`).join('\n');
    assert.ok(owner, `${c.ruleId} fix "${c.fixTitle}" not offered; offered:\n${offered}`);
    const fix = owner.fixes.find((f) => f.title === c.fixTitle)!;
    assert.equal(fix.isPreferred, c.kind === 'fix', `"${c.fixTitle}" isPreferred`);

    const fixed = applyTextEdits(c.input, fix.edits);
    assert.equal(fixed.trim(), c.expected, 'fixed text');
    assert.deepEqual(syntaxErrors(fixed, c.lang).map((d) => `${d.ruleId}: ${d.message}`), [], 'syntax diagnostics after the fix');
    assert.deepEqual(formatterViolations(fixed, c.lang), [], 'formatter invariants after the fix');

    // No preferred fix on this input may produce text the analyzer rejects.
    for (const d of diags) {
      for (const f of d.fixes.filter((x) => x.isPreferred)) {
        const other = applyTextEdits(c.input, f.edits);
        assert.deepEqual(syntaxErrors(other, c.lang).map((x) => `${x.ruleId}: ${x.message}`), [], `after preferred fix "${f.title}" (${d.ruleId})`);
      }
    }
  });
}

test('quickfix fixtures: every case matches the QuickFix matrix of syntax-rules.md', () => {
  const spec = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'specs', 'diagnostics', 'syntax-rules.md'), 'utf8');
  const section = /^### QuickFix Matrix[^\n]*\n([\s\S]*?)(?=^#{2,3} )/m.exec(spec);
  assert.ok(section, 'syntax-rules.md has no "### QuickFix Matrix" section');
  const rows = [...section[1].matchAll(/^\| `(HANA-SYN-\d{3})` \|(?:[^|\\]|\\.)*\| (deterministic|ambiguous|none) \|/gm)].map((m) => ({ ruleId: m[1], availability: m[2] }));
  assert.ok(rows.length > 0, 'QuickFix matrix has no rows');
  const has = (ruleId: string, availability: string): boolean => rows.some((r) => r.ruleId === ruleId && r.availability === availability);
  for (const c of cases) {
    assert.ok(has(c.ruleId, c.kind === 'fix' ? 'deterministic' : 'ambiguous'), `${c.file}:${c.line}: no ${c.kind === 'fix' ? 'deterministic' : 'ambiguous'} matrix row for ${c.ruleId}`);
  }
  for (const r of rows.filter((x) => x.availability === 'deterministic')) {
    assert.ok(cases.some((c) => c.ruleId === r.ruleId && c.kind === 'fix'), `matrix lists a deterministic fix for ${r.ruleId}, but no "-- @fix ${r.ruleId}" fixture applies one`);
  }
});

test('quickfix: ambiguous and unfixable triggers offer no preferred fix', () => {
  const noPreferred: readonly string[] = [
    'SELECT price & discount FROM orders;', // `&`: removing it leaves a different, valid `price discount`
    'SELECT price * / discount FROM orders;', // which operator is wrong is unknown
    'SELECT id FROM orders WHERE state = ;', // missing operand
    'SELECT id FROM orders WHERE state 1;', // missing operator
    "SELECT 'open FROM orders;", // unterminated literal
    'SELECT COUNT(id FROM orders;', // unclosed parenthesis
    'SELECT id FROM orders ORDER BY id WHERE state = 1;', // clause order
    'CREATE PROCEDURE p SQL SECURITY INVOKER SQL SECURITY DEFINER AS BEGIN SELECT 1 FROM DUMMY; END;', // conflicting duplicate
    'CREATE PROCEDURE p SQL SECURITY AS BEGIN SELECT 1 FROM DUMMY; END;', // DEFINER or INVOKER
    'DO BEGIN\n  DECLARE a INT = 1;\n  a = 2;\n  DECLARE v INT = :a;\nEND;', // moved initializer would read `a` too early
  ];
  for (const src of noPreferred) {
    const diags = syntaxErrors(src);
    assert.ok(diags.length > 0, `expected a diagnostic: ${src}`);
    const preferred = diags.flatMap((d) => d.fixes.filter((f) => f.isPreferred).map((f) => `${d.ruleId} ${f.title}`));
    assert.deepEqual(preferred, [], src);
  }
});

test('quickfix: keywords and optional slots are never corrected as typos', () => {
  // `OF` is a keyword, not a typo of `OR`
  assert.ok(!syntaxErrors('SELECT id FROM orders WHERE a = 1 of b = 2;').some((d) => d.ruleId === 'HANA-SYN-021'));
  // `INTO` is optional after UPSERT / REPLACE: `intro` is the table
  assert.deepEqual(syntaxErrors("UPSERT intro VALUES (1, 'x') WITH PRIMARY KEY;"), []);
  // A pragma prefixes the statement on the next line: no missing ';' between them
  assert.deepEqual(syntaxErrors("DO BEGIN\n  @AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY')\n  DECLARE v INT;\n  SELECT 1 FROM DUMMY;\nEND;"), []);
});
