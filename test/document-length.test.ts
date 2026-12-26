/**
 * The README and the roadmap stay short (AGENTS.md §8): a limit for the words of each file, and one for the words of
 * each line. Details belong in the user guide, so a failure is fixed by moving text there first. The limit of a file grows
 * only for a new capability or plan that still does not fit.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';
import { linesOutsideFences } from './helpers/markdown';

interface Limits {
  /** The most words of the whole file. */
  total: number;
  /** The most words of one line: a paragraph, a list item or a table row. */
  line: number;
  /** The heading of a section whose lines may be longer. Its words still count for the file. */
  exempt?: string;
}

const LIMITS: Record<string, Limits> = {
  'README.md': { total: 2500, line: 60, exempt: 'License & Legal Notice' },
  'ROADMAP.md': { total: 1000, line: 60 },
};
const ADVICE = 'Move details to the user guide (docs/guide/) or shorten the text. AGENTS.md §8 says when a limit may grow.';

/** The parts between white space that have a letter or digit, so table borders, list marks and dashes are no words. */
export const countWords = (text: string): number => text.split(/\s+/).filter((part) => /[\p{L}\p{N}]/u.test(part)).length;

/** For each line, whether it is in the section with this heading, its subsections included. */
const inSection = (markdown: string, title: string): boolean[] => {
  let level = 0;
  return linesOutsideFences(markdown).map((line) => {
    const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading && (level === 0 || heading[1].length <= level)) level = heading[2] === title ? heading[1].length : 0;
    return level > 0;
  });
};

/** What is too long in the file `name` with the text `markdown`. */
export const tooLong = (name: string, markdown: string, limits: Limits): string[] => {
  const found: string[] = [];
  const total = countWords(markdown);
  if (total > limits.total) found.push(`${name}: ${total} words, the limit is ${limits.total}. ${ADVICE}`);
  const exempt = limits.exempt === undefined ? [] : inSection(markdown, limits.exempt);
  markdown.split(/\r?\n/).forEach((line, i) => {
    const words = countWords(line);
    if (words > limits.line && !exempt[i]) found.push(`${name}:${i + 1}: ${words} words, the limit per line is ${limits.line}. ${ADVICE}`);
  });
  return found;
};

test('document length: words are counted without Markdown marks', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords('| :--- | - | — | ⇄ |'), 0);
  assert.equal(countWords('* **Two words**'), 2);
  assert.equal(countWords('| `.hdbtable` | 115 types | größer |'), 4);
  assert.equal(countWords('[one link](https://example.com/a/b) and\r\n\tmore'), 4);
});

test('document length: a file and its lines may reach their limits', () => {
  assert.deepEqual(tooLong('A.md', '# One\n\ntwo three four\n| five | six | seven |\n', { total: 7, line: 3 }), []);
});

test('document length: a file over its limit is reported with the guide as the place for details', () => {
  assert.deepEqual(tooLong('A.md', '# One\n\ntwo three\nfour', { total: 3, line: 3 }), [`A.md: 4 words, the limit is 3. ${ADVICE}`]);
  assert.match(ADVICE, /docs\/guide\//);
});

test('document length: each line over the limit is reported with its number', () => {
  const text = 'one two three\r\nfour\r\n* five six seven\r\n```\r\neight nine ten\r\n```';
  assert.deepEqual(tooLong('A.md', text, { total: 100, line: 2 }), [1, 3, 5].map((n) => `A.md:${n}: 3 words, the limit per line is 2. ${ADVICE}`));
});

test('document length: only the exempt section and its subsections may have longer lines', () => {
  const text = [
    '# Title', 'one two three',
    '## Legal', 'one two three', '```', '# no heading', '```', '### Marks', 'one two three',
    '## After', 'one two three',
  ].join('\n');
  const lines = (limits: Limits): string[] => tooLong('A.md', text, limits).map((f) => f.split(' ')[0]);
  assert.deepEqual(lines({ total: 100, line: 2, exempt: 'Legal' }), ['A.md:2:', 'A.md:11:']);
  assert.deepEqual(lines({ total: 100, line: 2 }), ['A.md:2:', 'A.md:4:', 'A.md:9:', 'A.md:11:']);
  assert.deepEqual(lines({ total: 10, line: 2, exempt: 'Legal' }), ['A.md:', 'A.md:2:', 'A.md:11:'], 'its words count for the file');
});

for (const [name, limits] of Object.entries(LIMITS)) {
  test(`document length: ${name} is within its limits`, () => {
    const found = tooLong(name, fs.readFileSync(path.join(REPO_ROOT, name), 'utf8'), limits);
    assert.equal(found.length, 0, `\n${found.join('\n')}`);
  });
}
