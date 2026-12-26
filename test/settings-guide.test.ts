/**
 * The settings page of the user guide (docs/guide/settings.md) stays true to `package.json` and to the formatter:
 *
 * - every setting has a section, with its type, default and values as `package.json` has them, and an explanation;
 * - the Settings editor has the groups of the page;
 * - the formatter gives the result that each formatting example of the guide shows.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';
import { formatExamples, type FormatExample } from './helpers/format-examples';
import { formatDocument } from '../src/formatter/dispatch';

interface Schema {
  type: string;
  default: unknown;
  enum?: string[];
  items?: { type: string; enum?: string[] };
  properties?: Record<string, unknown>;
  additionalProperties?: false | { enum?: string[] };
  minimum?: number;
  maximum?: number;
}
interface Group {
  title: string;
  order?: number;
  properties: Record<string, Schema>;
}
interface Generator {
  buildSettingsGuide(markdown: string, configuration: Group[]): string;
  headingOf(title: string): string;
}
const { buildSettingsGuide, headingOf } = require(path.join(REPO_ROOT, 'scripts', 'build-settings-guide.js')) as Generator;
const read = (...file: string[]): string => fs.readFileSync(path.join(REPO_ROOT, ...file), 'utf8').replace(/\r\n/g, '\n');
const page = read('docs', 'guide', 'settings.md');
const { configuration } = (JSON.parse(read('package.json')) as { contributes: { configuration: Group[] } }).contributes;
const SETTINGS = configuration.flatMap((group) => Object.entries(group.properties));

/** The text below the heading of a setting, without the line of its facts. */
const explanationOf = (name: string): string => {
  const section = page.split(`\n### \`${name}\`\n`)[1]?.split(/\n#{2,3} /)[0] ?? '';
  return section.replace(/^\*\*Type:\*\*.*$/m, '').trim();
};

// ---------------------------------------------------------------------------
// the generator
// ---------------------------------------------------------------------------

const PAGE = '# Settings\n\nIntro.\n\n## Page one\n\nText.\n\n### `hanasql.a`\n\n**Type:** old\n\nBy hand.\n\n## SQL IntelliSense\n\n### `hanasql.c`\n\nAlso by hand.\n';
const group = (title: string, properties: Record<string, Schema>): Group => ({ title, properties });
const A: Schema = { type: 'string', default: 'x', enum: ['x', 'y'] };
const C: Schema = { type: 'integer', default: 1, minimum: 0, maximum: 9 };

test('settings guide: the generator writes the facts and keeps the text', () => {
  const built = buildSettingsGuide(PAGE, [group('Page One', { 'hanasql.a': A }), group('SQL IntelliSense', { 'hanasql.c': C })]);
  assert.equal(
    built,
    '# Settings\n\nIntro.\n\n## Page one\n\nText.\n\n### `hanasql.a`\n\n**Type:** string · **Default:** `"x"` · **Values:** `"x"`, `"y"`\n\nBy hand.\n\n' +
      '## SQL IntelliSense\n\n### `hanasql.c`\n\n**Type:** integer · **Default:** `1` · **Values:** `0` to `9`\n\nAlso by hand.\n'
  );
  assert.equal(buildSettingsGuide(built, [group('Page One', { 'hanasql.a': A }), group('SQL IntelliSense', { 'hanasql.c': C })]), built, 'a second run changes nothing');
});

test('settings guide: the generator adds a new setting after the one before it', () => {
  const b: Schema = { type: 'object', default: { k: true }, properties: { k: {} }, additionalProperties: false };
  const d: Schema = { type: 'array', default: ['p', 'q'], items: { type: 'string', enum: ['p', 'q'] } };
  const built = buildSettingsGuide(PAGE, [
    group('Page One', { 'hanasql.a': A, 'hanasql.b': b }),
    group('SQL IntelliSense', { 'hanasql.c': C, 'hanasql.d': d }),
  ]);
  assert.ok(built.includes('By hand.\n\n### `hanasql.b`\n\n**Type:** object · **Default:** `{ "k": true }` · **Keys:** `k`\n\n## SQL IntelliSense\n'));
  assert.ok(built.endsWith('Also by hand.\n\n### `hanasql.d`\n\n**Type:** array of strings · **Default:** `["p", "q"]` · **Values:** `"p"`, `"q"`\n'));
});

test('settings guide: the generator stops where a person has to move or delete text', () => {
  assert.throws(() => buildSettingsGuide(PAGE, [group('Page One', { 'hanasql.a': A })]), /no such setting: hanasql\.c/);
  assert.throws(() => buildSettingsGuide(PAGE, [group('Page One', { 'hanasql.a': A, 'hanasql.c': C })]), /hanasql\.c belongs below "## Page one"/);
  assert.throws(() => buildSettingsGuide(PAGE, [group('Other', { 'hanasql.a': A, 'hanasql.c': C })]), /no heading "## Other"/);
});

// ---------------------------------------------------------------------------
// the page
// ---------------------------------------------------------------------------

test('settings guide: every setting has its section and the facts of package.json', () => {
  assert.equal(buildSettingsGuide(page, configuration), page, 'run `npm run build:settings-guide` and write the text of new settings');
});

test('settings guide: every setting is explained, with each of its values', () => {
  const missing = SETTINGS.flatMap(([name, schema]) => {
    const text = explanationOf(name);
    const values = [schema, schema.items, schema.additionalProperties || undefined].flatMap((s) => (s && 'enum' in s && s.enum) || []);
    const named = [...values.map((v) => JSON.stringify(v)), ...Object.keys(schema.properties ?? {})];
    return text ? named.filter((v) => !text.includes(`\`${v}\``)).map((v) => `${name}: ${v}`) : [`${name}: no text`];
  });
  assert.deepEqual(missing, []);
});

test('settings guide: the settings of the checks link to the rules that they control', () => {
  const checks = configuration.find((g) => g.title === 'Checks')!;
  assert.deepEqual(Object.keys(checks.properties).filter((name) => !explanationOf(name).includes('](checks.md#')), []);
});

test('settings guide: the Settings editor has the groups of the page, in its order', () => {
  assert.deepEqual(configuration.map((g) => g.order), configuration.map((_, i) => i + 1));
  const headings = [...page.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(headings, ['Change a setting', ...configuration.map((g) => headingOf(g.title))]);
});

// ---------------------------------------------------------------------------
// the formatting examples
// ---------------------------------------------------------------------------

/** Settings whose effect cannot be seen in a code block. */
const INVISIBLE = ['enable', 'indentStyle', 'insertFinalNewline', 'endOfLine'].map((key) => `hanasql.format.${key}`);
const FORMATTER = page.slice(page.indexOf('\n## Formatter\n'), page.indexOf('\n## Checks\n'));

const formatted = ({ input, settings }: FormatExample): string => {
  const options = Object.fromEntries(Object.entries(settings).map(([name, value]) => [name.replace('hanasql.format.', ''), value]));
  const editor = settings['[hanasql]'] as { 'editor.tabSize'?: number } | undefined;
  return formatDocument('hanasql', input, options, { tabSize: editor?.['editor.tabSize'] ?? 4, insertSpaces: true });
};

test('settings guide: the helper reads the examples of a page', () => {
  const block = (language: string, code: string): string => `\`\`\`${language}\n${code}\n\`\`\`\n`;
  const text = [
    '## `s.a`\nBefore:\n', block('sql', 'a'), 'With `"x"` (default):\n', block('sql', 'b'), 'With `2`:\n', block('sql', 'c'),
    '## `s.b`\nWith `true`:\n', block('sql', 'd'), 'With `false`:\n', block('sql', 'e'),
    '## Two\n', block('jsonc', '{ "s.a": 1 }'), 'Before:\n', block('sql', 'f'), 'After:\n', block('sql', 'g'), 'Else:\n', block('sql', 'h'),
  ].join('\n');
  const { examples, unread } = formatExamples(text);
  assert.deepEqual(examples.map((e) => [e.heading, e.settings, e.isDefault, e.input, e.expected]), [
    ['s.a', { 's.a': 'x' }, true, 'a\n', 'b\n'],
    ['s.a', { 's.a': 2 }, false, 'a\n', 'c\n'],
    ['s.b', { 's.b': true }, false, 'd\n', 'd\n'],
    ['s.b', { 's.b': false }, false, 'd\n', 'e\n'],
    ['Two', { 's.a': 1 }, false, 'f\n', 'g\n'],
  ]);
  assert.deepEqual(unread.map((line) => text.split('\n')[line - 1]), ['h']);
});

test('settings guide: the formatter gives the results that the guide shows', () => {
  const examples = ['settings.md', 'formatting.md'].flatMap((file) => formatExamples(read('docs', 'guide', file)).examples.map((e) => ({ file, ...e })));
  assert.ok(examples.some((e) => e.file === 'formatting.md'));
  for (const e of examples) assert.equal(formatted(e), e.expected, `docs/guide/${e.file}:${e.line} (${e.heading})`);
});

test('settings guide: every formatter setting shows what its values change', () => {
  const { examples, unread } = formatExamples(FORMATTER);
  assert.deepEqual(unread, [], 'every sql block of the formatter settings is an example that the test above can run');
  const shown = (name: string): FormatExample[] => examples.filter((e) => e.heading === name);
  const settings = SETTINGS.filter(([name]) => name.startsWith('hanasql.format.'));
  const same = settings.map(([name]) => name).filter((name) => new Set(shown(name).map((e) => e.expected)).size < 2);
  assert.deepEqual(same, INVISIBLE);
  for (const [name, schema] of settings) {
    for (const e of shown(name)) {
      const isDefault = JSON.stringify(e.settings[name]) === JSON.stringify(schema.default);
      assert.equal(e.isDefault, isDefault, `${name}: ${JSON.stringify(e.settings[name])} is ${isDefault ? '' : 'not '}the default`);
    }
  }
});
