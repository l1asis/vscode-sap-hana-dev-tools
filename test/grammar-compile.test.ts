/** How fast the grammars compile (docs/specs/grammars/sql-sqlscript.md §2.1): patterns without `(?i)`, and how many there are. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/samples';
import { grammars, has, tokenize } from './helpers/tm';

const script = <T>(...file: string[]): T => require(path.join(REPO_ROOT, 'scripts', ...file)) as T;
const { withoutCaseOption } = script<{ withoutCaseOption(source: string): string }>('lib', 'letter-case.js');
const { colorTwice } = script<{ colorTwice(dir: string, languageId: string, text: string): Promise<{ patterns: number; characters: number }> }>('perf', 'colors.js');
const { generate } = script<{ generate(kind: string, kb: number): string }>('perf', 'texts.js');

test('letter case: letters become classes, and what is no letter stays', () => {
  const cases: [string, string][] = [
    ['(?i)\\bSET x_1\\b', '\\b[Ss][Ee][Tt] [Xx]_1\\b'],
    ['(?i)CE_[A-Z_]+[eE][+-]?', '[Cc][Ee]_[A-Za-z_]+[eE][+-]?'],
    ['(?i)(?<=\\\\[nrt])[^A]\\w\\s', '(?<=\\\\[nNrRtT])[^Aa]\\w\\s'],
    ['(?i)(?:(A)|(?=B)|(?<!C))\\(', '(?:([Aa])|(?=[Bb])|(?<![Cc]))\\('],
    // the option of a group ends with it
    ['a(?!(?i:B|(c))d)e', 'a(?!(?:[Bb]|([Cc]))d)e'],
    ['\\b([A-Z]+)a\\1', '\\b([A-Z]+)a\\1'],
  ];
  for (const [source, expected] of cases) assert.equal(withoutCaseOption(source), expected);
});

test('letter case: a construct that the rewrite does not know fails the build', () => {
  for (const source of ['(?i)(a)\\1', '(?i)\\p{Lu}', '(?i)\\x41', '(?i)[a[b]]', '(?i)[a-z&&b]', '(?i)[A-z]', '(?i)(?<n>a)', 'a(?i)b', '(?i)(?-i:a)', '(?ix)a']) {
    assert.throws(() => withoutCaseOption(source), /can't be written without/, source);
  }
});

test('grammars: no pattern uses the option (?i), which is slow to compile', () => {
  const slow = Object.values(grammars).filter((g) => JSON.stringify(g).includes('(?i'));
  assert.deepEqual(slow.map((g) => g.scopeName), []);
});

test('grammars: keywords in every case, and a word that only looks like one', () => {
  for (const word of ['SELECT', 'select', 'SeLeCt']) assert.ok(has(tokenize('source.hanasql', `${word} 1 FROM dummy`), word, 'keyword'), word);
  assert.ok(!has(tokenize('source.hanasql', '\u017felect 1'), '\u017felect', 'keyword'));
});

test('grammars: the first SQL file compiles no more patterns than it needs', async () => {
  const { patterns, characters } = await colorTwice(REPO_ROOT, 'hanasql', generate('procedures', 1));
  const hint = 'measure the first run with `npm run perf -- colors` and `--build main`, and raise the limit only when it is no slower';
  assert.ok(patterns > 0 && patterns <= 1000, `${patterns} patterns: ${hint}`);
  assert.ok(characters <= 1_150_000, `${characters} characters: ${hint}`);
});
