import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitepress';
import { DOCS, REPO_ROOT, REPO_URL, REWRITES, SECTIONS, deadLinks, githubSlug, grammars, guideGroups, imageSizes, siteLinks, themedPictures } from './guide.mjs';

const BASE = '/vscode-sap-hana-dev-tools/';
const DESCRIPTION = 'A free, open-source extension for Visual Studio Code: highlighting, formatting, error checking, completion, diagrams and migration help for SAP HANA files.';

const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
/** What the site describes: the release whose tag is checked out, otherwise a commit. */
const tag = git('tag', '--points-at', 'HEAD', '--list', 'v*').split('\n')[0];
const ref = tag || git('rev-parse', 'HEAD');
const version = tag
  ? { text: tag, link: `${REPO_URL}/releases/tag/${tag}` }
  : { text: `Commit ${ref.slice(0, 7)}`, link: `${REPO_URL}/tree/${ref}` };

const groups = guideGroups();
const descriptions = new Map(groups.flatMap((g) => g.pages).map((p) => [p.file, p.description]));
const icon = `data:image/svg+xml;base64,${fs.readFileSync(path.join(REPO_ROOT, 'images', 'icon.svg')).toString('base64')}`;

/** The pages lie outside this folder and do not find its Vue. When they are rendered, Node.js loads it from here. */
const vueForPages = {
  name: 'vue-for-pages',
  enforce: 'pre',
  resolveId: (id, _importer, { ssr }) => (ssr && /^vue(?:\/server-renderer)?$/.test(id) ? { id, external: true } : null),
};

export default defineConfig({
  title: 'Developer Tools for SAP HANA',
  description: DESCRIPTION,
  lang: 'en',
  base: BASE,
  cleanUrls: true,
  // The build compares paths as text, and a terminal of VS Code can give the drive letter of Windows in lower case.
  srcDir: fs.realpathSync.native(DOCS),
  srcExclude: ['*.md', `!(${SECTIONS.join('|')})/**`],
  rewrites: REWRITES,
  head: [['link', { rel: 'icon', type: 'image/svg+xml', href: icon }]],
  sitemap: { hostname: `https://l1asis.github.io${BASE}` },

  vite: { plugins: [vueForPages] },

  markdown: {
    anchor: { slugify: githubSlug },
    // JavaScript and R are embedded in the grammars of XSJS and SQL.
    languages: ['javascript', 'r', ...grammars()],
    config: (md) => {
      siteLinks(md, ref);
      imageSizes(md);
      themedPictures(md);
    },
  },

  transformPageData: (page) => ({ description: descriptions.get(page.filePath) ?? DESCRIPTION }),

  buildEnd: ({ outDir }) => {
    const dead = deadLinks(outDir, BASE);
    if (dead.length) throw new Error(`Links that lead to no page or heading:\n${dead.join('\n')}`);
  },

  themeConfig: {
    logo: icon,
    search: {
      provider: 'local',
      options: {
        detailedView: true,
        // HANA-LINT-411 finds its section, not its neighbors: a rule ID is a word of its own, and numbers match exactly.
        // A query looks for the ID and its number, since the guide shortens lists: `HANA-LINT-417`, `418`.
        // VitePress copies the functions into the pages as text, so they use nothing from this file.
        miniSearch: {
          options: { tokenize: (text) => [...text.split(/[\n\r\p{Z}\p{P}]+/u), ...(text.match(/HANA-[A-Z]+-\d{3}/gi) ?? [])] },
          searchOptions: {
            tokenize: (query) => [
              ...(query.match(/HANA-[A-Z]+-\d{3}/gi) ?? []),
              ...query.replace(/HANA-[A-Z]+-(?=\d{3})/gi, '').split(/[\n\r\p{Z}\p{P}]+/u),
            ],
            fuzzy: (term) => (/\d/.test(term) ? false : 0.2),
          },
        },
      },
    },
    outline: [2, 3],
    // Text links, since the project uses no logos of other owners.
    nav: [{ text: 'Install', link: '/#install' }, version, { text: 'GitHub', link: REPO_URL }],
    sidebar: [
      { text: 'Introduction', link: '/' },
      ...groups.map(({ text, pages }) => ({ text, items: pages.map((p) => ({ text: p.text, link: `/${p.file.replace(/\.md$/, '')}` })) })),
    ],
    editLink: { pattern: `${REPO_URL}/edit/main/docs/:path`, text: 'Suggest a change to this page' },
  },
});
