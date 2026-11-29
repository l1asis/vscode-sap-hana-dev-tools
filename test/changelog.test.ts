/**
 * CHANGELOG.md structure: the release workflow publishes the section of the package.json version as the
 * release notes, so the file must have one title, unique version headers in descending order, and a
 * non-empty section for the current version.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';

const changelog = fs.readFileSync(path.join(REPO_ROOT, 'CHANGELOG.md'), 'utf8');
const version: string = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).version;

const VERSION_HEADER = /^## \[(\d+)\.(\d+)\.(\d+)\](?: - .*)?$/gm;

/** Problems in a changelog text (empty when it is well-formed for `current`). */
export const changelogProblems = (text: string, current: string): string[] => {
  const problems: string[] = [];
  const titles = text.split('\n').filter((l) => /^# /.test(l));
  if (titles.length !== 1) problems.push(`expected one "# " title, found ${titles.length}`);
  // the title and the intro before the first version must not reappear anywhere (a pasted copy of the head)
  const first = text.search(/^## \[/m);
  const intro = (first < 0 ? text : text.slice(0, first)).split('\n').map((l) => l.trim()).filter(Boolean);
  for (const line of intro) {
    if (text.split(line).length > 2) problems.push(`the head line "${line.slice(0, 40)}" appears twice`);
  }
  const versions = [...text.matchAll(VERSION_HEADER)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  const names = versions.map((v) => v.join('.'));
  if (new Set(names).size !== names.length) problems.push('a version header appears twice');
  for (let i = 1; i < versions.length; i++) {
    const [a, b] = [versions[i - 1], versions[i]];
    const cmp = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    if (cmp <= 0) problems.push(`${names[i - 1]} is not newer than ${names[i]}`);
  }
  const escaped = current.replace(/\./g, '\\.');
  const head = new RegExp(`^## \\[${escaped}\\].*$`, 'm').exec(text);
  if (!head) problems.push(`no section for ${current}`);
  else {
    const rest = text.slice(head.index + head[0].length);
    const next = /^## /m.exec(rest);
    if (!(next ? rest.slice(0, next.index) : rest).trim()) problems.push(`the ${current} section is empty`);
  }
  return problems;
};

test('changelog: the checker reports a second title, duplicate or unordered versions and a missing section', () => {
  const good = '# Changelog\n\n## [1.1.0] - x\n\n- a\n\n## [1.0.0] - y\n\n- b\n';
  assert.deepEqual(changelogProblems(good, '1.1.0'), []);
  assert.ok(changelogProblems(good.replace('- a', '- a `# Changelog\n# Changelog'), '1.1.0').length > 0);
  // a copy of the head pasted mid-line, as a `$`` replacement pattern produces
  assert.ok(changelogProblems(good.replace('- a', '- a `# Changelog\n\n'), '1.1.0').length > 0);
  assert.ok(changelogProblems(good.replace('[1.0.0]', '[1.1.0]'), '1.1.0').length > 0);
  assert.ok(changelogProblems(good, '2.0.0').length > 0);
});

test('changelog: CHANGELOG.md is well-formed for the package.json version', () => {
  assert.deepEqual(changelogProblems(changelog, version), []);
});
