/**
 * The descriptions of the settings in `package.json` stay short (AGENTS.md §8): they help to choose a value, and the user
 * guide has the details. The limits are upper bounds and no setting is exempt, so a failure is fixed by moving text to
 * the guide.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';
import { countWords } from './helpers/markdown';
import { WEBSITE, brokenWebsiteLinks } from './helpers/website';

/** The most words of the description of a setting. */
const SETTING_LIMIT = 40;
/** The most words of the description of a single value, or of a key of an object setting. */
const VALUE_LIMIT = 25;
const ADVICE = 'Move details to the section of the setting in the user guide (docs/guide/settings.md). AGENTS.md §8 says what a description holds.';

/** A part of the JSON schema of a setting. */
type Schema = Record<string, unknown>;
interface Description {
  /** Where it stands: the setting, and the path to a value or key in it. */
  at: string;
  text: string;
  limit: number;
}

/** Every description in the schema of a setting: its own, and at any depth those of its values, items and keys. */
const descriptionsOf = (name: string, schema: Schema): Description[] => {
  const found: Description[] = [];
  const visit = (node: unknown, at: string, limit: number): void => {
    if (typeof node !== 'object' || node === null) return;
    for (const [key, value] of Object.entries(node)) {
      if (/^(?:markdownD|d)escription$/.test(key) && typeof value === 'string') found.push({ at, text: value, limit });
      else if (/^(?:markdownE|e)numDescriptions$/.test(key) && Array.isArray(value)) {
        const values = (node as { enum?: unknown[] }).enum ?? [];
        value.forEach((text, i) => found.push({ at: `${at} ${JSON.stringify(values[i])}`, text: String(text), limit: VALUE_LIMIT }));
      } else if (key === 'properties') {
        // Its keys are names, which may be `description` too.
        for (const [property, child] of Object.entries(value as Schema)) visit(child, `${at} ${property}`, VALUE_LIMIT);
      } else if (key !== 'default' && key !== 'enum') visit(value, at, VALUE_LIMIT);
    }
  };
  visit(schema, name, SETTING_LIMIT);
  return found;
};

/** Whether a text names several rules: two IDs, a range such as `HANA-LINT-401` – `416`, or a family such as `HANA-SYN-*`. */
const namesSeveralRules = (text: string): boolean => {
  const ids = new Set(text.match(/HANA-[A-Z]+-\d+/g));
  return ids.size > 1 || /HANA-[A-Z]+-\*/.test(text) || /HANA-[A-Z]+-\d+`?\s*(?:[-–—,/&]|\.\.+|to\b|and\b|or\b)\s*`?\d/.test(text);
};

/** What is wrong with the descriptions of a setting. */
const problemsOf = (name: string, schema: Schema): string[] =>
  descriptionsOf(name, schema).flatMap(({ at, text, limit }) => {
    const words = countWords(text);
    return [
      ...(words > limit ? [`${at}: ${words} words, the limit is ${limit}. ${ADVICE}`] : []),
      ...(namesSeveralRules(text) ? [`${at}: names more than one rule. ${ADVICE}`] : []),
      ...brokenWebsiteLinks(text).map((problem) => `${at}: ${problem}`),
    ];
  });

const words = (count: number): string => Array(count).fill('word').join(' ');

test('setting descriptions: the description of a setting has at most 40 words', () => {
  assert.deepEqual(problemsOf('s.a', { markdownDescription: words(40) }), []);
  assert.deepEqual(problemsOf('s.a', { markdownDescription: words(41) }), [`s.a: 41 words, the limit is 40. ${ADVICE}`]);
  assert.deepEqual(problemsOf('s.a', { description: words(41) }), [`s.a: 41 words, the limit is 40. ${ADVICE}`]);
  assert.match(ADVICE, /docs\/guide\/settings\.md/);
});

test('setting descriptions: the description of a value or key has at most 25 words', () => {
  const schema = (count: number): Schema => ({
    description: 'A setting.',
    enum: ['x', 'y'],
    enumDescriptions: ['Short.', words(count)],
    items: { enum: ['i'], markdownEnumDescriptions: [words(count)] },
    properties: { description: { type: 'string', description: words(count) } },
    additionalProperties: { anyOf: [{ enum: ['off'], enumDescriptions: [words(count)] }] },
  });
  assert.deepEqual(problemsOf('s.a', schema(25)), []);
  assert.deepEqual(
    problemsOf('s.a', schema(26)),
    ['s.a "y"', 's.a "i"', 's.a description', 's.a "off"'].map((at) => `${at}: 26 words, the limit is 25. ${ADVICE}`)
  );
});

test('setting descriptions: a description names at most one rule', () => {
  const problems = (text: string): string[] => problemsOf('s.a', { markdownDescription: text });
  for (const text of ['No rule.', 'One (`HANA-LINT-302`), 40 times.', '`HANA-PERF-004` and again `HANA-PERF-004`.', 'Up to 5 - 10 files.']) {
    assert.deepEqual(problems(text), [], text);
  }
  for (const text of [
    '`HANA-LINT-401` and `HANA-SEC-001`.',
    '`HANA-LINT-401` – `416`.',
    'HANA-LINT-401-416.',
    '`HANA-LINT-425`, `426`.',
    '`HANA-LINT-425` to `427`.',
    'Syntax errors (`HANA-SYN-*`).',
  ]) {
    assert.deepEqual(problems(text), [`s.a: names more than one rule. ${ADVICE}`], text);
  }
  assert.deepEqual(problemsOf('s.a', { enum: ['x'], enumDescriptions: ['`HANA-LINT-401` – `416`.'] }), [`s.a "x": names more than one rule. ${ADVICE}`]);
});

test('setting descriptions: a link to the guide leads to a page and heading', () => {
  const problems = (target: string): string[] => problemsOf('s.a', { markdownDescription: `Text. [Learn more](${WEBSITE}${target})` });
  assert.deepEqual(problems('/guide/settings'), []);
  assert.deepEqual(problems('/guide/settings#hanasqlanalyzerules'), []);
  assert.deepEqual(problems('/guide/none#checks'), ['s.a: line 1: no page /guide/none#checks']);
  assert.deepEqual(problems('/guide/settings#none'), ['s.a: line 1: no heading /guide/settings#none']);
});

test('setting descriptions: every setting of package.json follows the rules', () => {
  const { contributes } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    contributes: { configuration: { properties: Record<string, Schema> }[] };
  };
  const settings = contributes.configuration.flatMap((group) => Object.entries(group.properties));
  assert.deepEqual(settings.filter(([, schema]) => !schema.markdownDescription && !schema.description).map(([name]) => name), []);
  const problems = settings.flatMap(([name, schema]) => problemsOf(name, schema));
  assert.equal(problems.length, 0, `\n${problems.join('\n')}`);
});
