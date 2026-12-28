/**
 * How the website of the user guide (site/) reads the repository. The build of the site checks its links itself.
 *
 * - headings get the anchors that GitHub gives them, so a link leads to the same section on both;
 * - the sidebar has every page of the guide, in the groups and the order of its index;
 * - images have their size, so a link to a heading below one ends at the heading;
 * - pictures with a dark version follow the theme of the site;
 * - links to other files of the repository lead to GitHub, and a link to a missing file stops the build;
 * - the site and its setup are not part of the extension package.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from './helpers/conformance';
import { headingAnchors, linesOutsideFences } from './helpers/markdown';

interface Site {
  githubSlug(heading: string): string;
  guideGroups(index?: string): { text: string; pages: { text: string; file: string; description: string }[] }[];
  siteLink(href: string, file: string, ref: string): string;
  imageSizes(md: unknown): void;
  themedPictures(md: unknown): void;
  grammars(): { name: string; aliases: string[]; scopeName: string }[];
  deadLinks(dir: string, base: string): string[];
}
const GUIDE = path.join(REPO_ROOT, 'docs', 'guide');
const pages = fs.readdirSync(GUIDE).filter((f) => f.endsWith('.md'));
const read = (file: string): string => fs.readFileSync(path.join(GUIDE, file), 'utf8');
const site = (): Promise<Site> => import(pathToFileURL(path.join(REPO_ROOT, 'site', '.vitepress', 'guide.mjs')).href) as Promise<Site>;

test('site: headings get the anchors of GitHub', async () => {
  const { githubSlug } = await site();
  assert.equal(githubSlug('Expand * into columns'), 'expand--into-columns');
  assert.equal(githubSlug('The $ API'), 'the--api');
  for (const page of pages) {
    const anchors = headingAnchors(read(page));
    for (const line of linesOutsideFences(read(page))) {
      const heading = /^#{1,6} (.+)$/.exec(line);
      // The site makes the anchor from the text of the heading, without the marks of code.
      if (heading) assert.ok(anchors.has(githubSlug(heading[1].replace(/`/g, ''))), `${page}: ${heading[1]}`);
    }
  }
});

test('site: the sidebar follows the index of the guide', async () => {
  const { guideGroups } = await site();
  const index = '## One\n| Page | What |\n| :--- | :--- |\n| [A](a.md) | About `a` |\n| [B](rules/b.md) | B |\n## None\n- [C](c.md)\n## Two\n| [D](d.md) | D |\n';
  assert.deepEqual(guideGroups(index), [
    { text: 'One', pages: [{ text: 'A', file: 'guide/a.md', description: 'About a' }, { text: 'B', file: 'guide/rules/b.md', description: 'B' }] },
    { text: 'Two', pages: [{ text: 'D', file: 'guide/d.md', description: 'D' }] },
  ]);
  assert.deepEqual(guideGroups().flatMap((g) => g.pages.map((p) => p.file)).sort(), pages.filter((p) => p !== 'README.md').map((p) => `guide/${p}`).sort());
});

test('site: links lead to pages of the site or to GitHub', async () => {
  const { siteLink } = await site();
  const link = (href: string): string => siteLink(href, path.join(GUIDE, 'checks.md'), 'v1.2.3');
  const github = 'https://github.com/l1asis/vscode-sap-hana-dev-tools';
  assert.equal(link('xsjs.md#the--api'), '/guide/xsjs.md#the--api');
  assert.equal(link('README.md'), '/index.md');
  assert.equal(link('#syntax'), '#syntax');
  assert.equal(link('https://example.com/a.md'), 'https://example.com/a.md');
  assert.equal(link('../../README.md#formatting'), `${github}/blob/v1.2.3/README.md#formatting`);
  assert.equal(link('../specs/'), `${github}/tree/v1.2.3/docs/specs`);
  assert.throws(() => link('none.md'), /Dead link .*none\.md/);
  assert.throws(() => link('../specs/none.md'), /Dead link/);
  assert.throws(() => link('../../../outside.md'), /Dead link/);
});

test('site: images of the guide get their size', async () => {
  const { imageSizes } = await site();
  const sizeOf = (src: string): Record<string, string> => {
    const attrs: Record<string, string> = { src };
    const image = { type: 'image', attrGet: (name: string) => attrs[name], attrSet: (name: string, value: string) => { attrs[name] = value; } };
    const state = { env: { path: path.join(GUIDE, 'README.md') }, tokens: [{ children: null }, { children: [{ type: 'text' }, image] }] };
    imageSizes({ core: { ruler: { push: (_name: string, rule: (s: typeof state) => void) => rule(state) } } });
    return attrs;
  };
  assert.deepEqual(sizeOf('../media/demo.gif'), { src: '../media/demo.gif', width: '1920', height: '1200' });
  assert.deepEqual(sizeOf('https://example.com/a.gif'), { src: 'https://example.com/a.gif' });
});

test('site: pictures with a dark version follow the theme of the site', async () => {
  const { themedPictures } = await site();
  const themed = (src: string): string => {
    const state = { src, env: { path: path.join(GUIDE, 'file-types.md') } };
    themedPictures({ core: { ruler: { before: (_next: string, _name: string, rule: (s: typeof state) => void) => rule(state) } } });
    return state.src;
  };
  const [light, dark] = ['../../images/icons/sql.svg', '../../images/icons/dark/sql.svg'];
  const data = (file: string): string => `data:image/svg+xml;base64,${fs.readFileSync(path.join(GUIDE, file)).toString('base64')}`;
  const picture = (src: string): string => `| <picture><source media="(prefers-color-scheme: dark)" srcset="${dark}"><img src="${src}" alt="" width="20"></picture> | x |`;
  assert.equal(themed(picture(light)), `| <img class="light-only" src="${data(light)}" alt="" width="20"><img class="dark-only" src="${data(dark)}" alt="" width="20"> | x |`);
  assert.throws(() => themed(picture('none.svg')), /ENOENT/);
  assert.deepEqual(pages.filter((page) => /<picture>/.test(themed(read(page)))), [], 'a picture that the site does not know');
});

test('site: the build finds links to missing pages and headings', async (t) => {
  const { deadLinks } = await site();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'guide'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<h1 id="top">x</h1><a href="/base/guide/a#here">1</a><a href="/base/guide/a#gone">2</a><a class="x" href="/base/guide/b">3</a>');
  fs.writeFileSync(path.join(dir, 'guide', 'a.html'), '<h2 id="here">x</h2><a href="/base/">1</a><a href="#here">2</a><a href="#top">3</a><a href="https://example.com/#x">4</a>');
  assert.deepEqual(deadLinks(dir, '/base/').sort(), ['/base/: /base/guide/a#gone', '/base/: /base/guide/b', '/base/guide/a: #top']);
});

test('site: the grammars of the extension color SQL and classic files', async () => {
  const { grammars } = await site();
  const byName = new Map(grammars().flatMap((g) => [g.name, ...g.aliases].map((n) => [n, g.scopeName] as const)));
  assert.equal(byName.get('sql'), 'source.hanasql');
  assert.equal(byName.get('hdbprocedure'), 'source.hanasql');
  assert.equal(byName.get('hdbtable'), 'source.hdbtable');
});

test('site: the extension package leaves the site out', () => {
  const allowed = fs.readFileSync(path.join(REPO_ROOT, '.vscodeignore'), 'utf8').split(/\r?\n/);
  assert.ok(allowed.includes('**'));
  assert.deepEqual(allowed.filter((l) => /^!(?:site|docs)\b/.test(l)), []);
});
