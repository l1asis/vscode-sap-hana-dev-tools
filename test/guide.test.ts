/**
 * The README, the roadmap and the user guide (docs/guide/) stay true to the repository:
 *
 * - every relative link leads to an existing file, and to a heading of it when it has an anchor;
 * - every link to the website of the guide leads to a page that is built from a file of the guide, and to a heading of it;
 * - every setting, command and rule ID that they name exists;
 * - the guide has every setting that the README names, its index links every page, and so do the README and the roadmap on the website;
 * - the number of built-in functions that they give is the number of names in the catalog.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';
import { headingAnchors, linesOutsideFences } from './helpers/markdown';

const GUIDE = path.join(REPO_ROOT, 'docs', 'guide');
const README = path.join(REPO_ROOT, 'README.md');
const ROADMAP = path.join(REPO_ROOT, 'ROADMAP.md');
/** The website of the guide (site/): its start page is the index of the guide, and `guide/<page>` the file `<page>.md`. */
const WEBSITE = 'https://l1asis.github.io/vscode-sap-hana-dev-tools';
const guidePages = (): string[] => fs.readdirSync(GUIDE).filter((f) => f.endsWith('.md')).map((f) => path.join(GUIDE, f));
const documents = (): string[] => [README, ROADMAP, ...guidePages()];
const read = (file: string): string => fs.readFileSync(file, 'utf8');
const shown = (file: string): string => path.relative(REPO_ROOT, file).replace(/\\/g, '/');

/** The relative link targets of Markdown links, images, link definitions and HTML attributes, with their lines. */
export const relativeLinks = (markdown: string): { target: string; line: number }[] => {
  const links: { target: string; line: number }[] = [];
  linesOutsideFences(markdown).forEach((source, i) => {
    const line = source.replace(/(`+)(?!`).*?[^`]\1(?!`)/g, 'code');
    for (const re of [/\]\(\s*<?([^)\s>]+)/g, /^\s*\[[^\]]+\]:\s*<?([^\s>]+)/g, /\b(?:href|src)="([^"]+)"/g]) {
      for (const m of line.matchAll(re)) {
        if (!/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(m[1])) links.push({ target: m[1], line: i + 1 });
      }
    }
  });
  return links;
};

/** Whether the path exists in this very letter case, also on a file system that ignores it. */
const existsExactly = (file: string): boolean => {
  const relative = path.relative(REPO_ROOT, file);
  if (relative.startsWith('..')) return false;
  let dir = REPO_ROOT;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory() || !fs.readdirSync(dir).includes(part)) return false;
    dir = path.join(dir, part);
  }
  return true;
};

/** What is wrong with the links of `markdown`, a file in the folder `dir`. */
export const brokenLinks = (markdown: string, dir: string): string[] => {
  const broken: string[] = [];
  for (const { target, line } of relativeLinks(markdown)) {
    const [file, anchor] = target.split('#').map(decodeURIComponent);
    const resolved = path.resolve(dir, file);
    if (file && !existsExactly(resolved)) broken.push(`line ${line}: no file ${target}`);
    else if (anchor !== undefined && (!file || file.endsWith('.md')) && !headingAnchors(file ? read(resolved) : markdown).has(anchor)) {
      broken.push(`line ${line}: no heading ${target}`);
    }
  }
  return broken;
};

/** The links to the website of the guide, with their lines. */
const websiteLinks = (markdown: string): { target: string; line: number }[] =>
  linesOutsideFences(markdown).flatMap((source, i) =>
    source.split(WEBSITE).slice(1).map((rest) => ({ target: /^[^\s)>"]*/.exec(rest)![0], line: i + 1 })));

/** The file of the guide that a page of the website is built from. */
const pageFile = (page: string): string | undefined => {
  if (page === '/') return path.join(GUIDE, 'README.md');
  const name = /^\/guide\/([\w-]+)$/.exec(page)?.[1];
  const file = path.join(GUIDE, `${name}.md`);
  return name && name !== 'README' && existsExactly(file) ? file : undefined;
};

/** What is wrong with the links of `markdown` to the website. */
export const brokenWebsiteLinks = (markdown: string): string[] =>
  websiteLinks(markdown).flatMap(({ target, line }) => {
    const [page, anchor] = target.split('#').map(decodeURIComponent);
    const file = pageFile(page);
    if (!file) return [`line ${line}: no page ${target}`];
    return anchor === undefined || headingAnchors(read(file)).has(anchor) ? [] : [`line ${line}: no heading ${target}`];
  });

interface Contributes {
  commands: { title: string }[];
  configuration: { properties: Record<string, unknown> } | { properties: Record<string, unknown> }[];
}
const contributes = (JSON.parse(read(path.join(REPO_ROOT, 'package.json'))) as { contributes: Contributes }).contributes;
const SETTINGS = [contributes.configuration].flat().flatMap((c) => Object.keys(c.properties));

/** The `hanasql.*` settings that a text names; `hanasql.format.*` and `hanasql.format` stand for a group. */
const settingsIn = (text: string): string[] => [...new Set([...text.matchAll(/(?<![\w./-])hanasql(?:\.[A-Za-z]+)+/g)].map((m) => m[0]))];
const isSettingOrGroup = (name: string): boolean => SETTINGS.some((s) => s === name || s.startsWith(`${name}.`));

test('guide: the helpers read headings as GitHub does', () => {
  const text = '# One `*` two\n\n```sql\n# no heading\n```\n\n## The [`$` API](x.md)\n## Same\n## Same\n### Über_a-b & c ##\n';
  assert.deepEqual([...headingAnchors(text)], ['one--two', 'the--api', 'same', 'same-1', 'über_a-b--c']);
});

test('guide: the helpers find relative links outside code', () => {
  const text = [
    '[a](a.md) and [`b[0]`](b.md#x "title") and [web](https://example.com) and [mail](mailto:a@example.com)',
    '`[code](no.md)` and ``[co`de](no.md)`` and [![image](c.png)](d.md)',
    '```md', '[fenced](no.md)', '```',
    '<img src="e.gif"> <a href="https://example.com">',
    '[ref]: f.md',
  ].join('\n');
  assert.deepEqual(relativeLinks(text).map((l) => `${l.line} ${l.target}`), ['1 a.md', '1 b.md#x', '2 c.png', '2 d.md', '6 e.gif', '7 f.md']);
});

test('guide: the helpers report missing files and headings', () => {
  const text = '# Here\n[1](README.md) [2](readme.md) [3](none.md) [4](#here) [5](#there) [6](README.md#install) [7](README.md#none) [8](../../../outside.md)';
  assert.deepEqual(brokenLinks(text, GUIDE), [
    'line 2: no file readme.md',
    'line 2: no file none.md',
    'line 2: no heading #there',
    'line 2: no heading README.md#none',
    'line 2: no file ../../../outside.md',
  ]);
});

test('guide: the helpers report missing pages and headings of the website', () => {
  const text = [
    `[1](${WEBSITE}/) [2](${WEBSITE}/guide/checks) [3](${WEBSITE}/guide/checks#target-platforms) <${WEBSITE}/guide/xsjs>`,
    `[4](${WEBSITE}/guide/none) [5](${WEBSITE}/guide/checks#none) [6](${WEBSITE}/guide/Checks) [7](${WEBSITE}/guide/checks.md)`,
    `[8](${WEBSITE}/guide/README) [9](${WEBSITE}/checks) [10](${WEBSITE})`,
  ].join('\n');
  assert.deepEqual(brokenWebsiteLinks(text), [
    'line 2: no page /guide/none',
    'line 2: no heading /guide/checks#none',
    'line 2: no page /guide/Checks',
    'line 2: no page /guide/checks.md',
    'line 3: no page /guide/README',
    'line 3: no page /checks',
    'line 3: no page ',
  ]);
});

test('guide: links of the README, the roadmap and the guide to the website lead to pages and headings', () => {
  assert.deepEqual(documents().flatMap((f) => brokenWebsiteLinks(read(f)).map((b) => `${shown(f)}, ${b}`)), []);
});

test('guide: relative links of the README, the roadmap and the guide lead to files and headings', () => {
  assert.deepEqual(documents().flatMap((f) => brokenLinks(read(f), path.dirname(f)).map((b) => `${shown(f)}, ${b}`)), []);
});

test('guide: the index, the README and the roadmap link every page', () => {
  const linked = new Set(relativeLinks(read(path.join(GUIDE, 'README.md'))).map((l) => l.target));
  assert.deepEqual(guidePages().map((f) => path.basename(f)).filter((f) => f !== 'README.md' && !linked.has(f)), []);
  for (const document of [README, ROADMAP]) {
    const onWebsite = new Set(websiteLinks(read(document)).map((l) => pageFile(l.target.split('#')[0])));
    assert.deepEqual(guidePages().filter((f) => !onWebsite.has(f)).map(shown), [], shown(document));
  }
});

test('guide: every setting that the README, the roadmap and the guide name exists', () => {
  assert.ok(!isSettingOrGroup('hanasql.format.none') && isSettingOrGroup('hanasql.format') && isSettingOrGroup('hanasql.targetPlatforms'));
  assert.deepEqual(documents().flatMap((f) => settingsIn(read(f)).filter((s) => !isSettingOrGroup(s)).map((s) => `${shown(f)}: ${s}`)), []);
});

test('guide: every setting that the README names is in the guide', () => {
  const guide = new Set(guidePages().flatMap((f) => settingsIn(read(f))));
  assert.deepEqual(settingsIn(read(README)).filter((s) => SETTINGS.includes(s) && !guide.has(s)), []);
});

test('guide: the number of built-in functions is that of the catalog', () => {
  const catalog = JSON.parse(read(path.join(REPO_ROOT, 'docs', 'specs', 'catalogs', 'builtin-functions.json'))) as { functions: { name: string }[] };
  const names = new Set(catalog.functions.map((f) => f.name)).size;
  const given = documents().flatMap((f) =>
    [...read(f).matchAll(/(\d+) built-in (?:SQL )?functions/g)].map((m) => ({ file: shown(f), number: Number(m[1]) })));
  assert.deepEqual([...new Set(given.map((g) => g.file))], ['README.md', 'docs/guide/intellisense.md']);
  assert.deepEqual(given.filter((g) => g.number !== names), [], `the catalog has ${names} names`);
});

test('guide: every command that the README, the roadmap and the guide name exists', () => {
  const titles = new Set(contributes.commands.map((c) => c.title));
  const named = documents().flatMap((f) => [...read(f).matchAll(/\*\*(SAP HANA(?: [A-Z]+)?: [^*]+)\*\*/g)].map((m) => ({ f, title: m[1] })));
  assert.ok(named.length > 0);
  assert.deepEqual(named.filter((n) => !titles.has(n.title)).map((n) => `${shown(n.f)}: ${n.title}`), []);
});

test('guide: every rule ID that the README, the roadmap and the guide name exists', () => {
  const ids = /HANA-[A-Z]+-\d{3}/g;
  const known = new Set<string>();
  const collect = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) collect(p);
      else if (e.name.endsWith('.ts')) for (const m of read(p).matchAll(ids)) known.add(m[0]);
    }
  };
  collect(path.join(REPO_ROOT, 'src'));
  assert.deepEqual(documents().flatMap((f) => [...new Set(read(f).match(ids) ?? [])].filter((id) => !known.has(id)).map((id) => `${shown(f)}: ${id}`)), []);
});
