/**
 * What the website reads from the repository: the sidebar, the addresses of headings and links, and the grammars.
 * Uses Node.js only, so that `test/site.test.ts` runs without the dependencies of the site.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const REPO_URL = 'https://github.com/l1asis/vscode-sap-hana-dev-tools';
export const DOCS = path.join(REPO_ROOT, 'docs');

/** The folders of `docs/` that the site shows. Links to all other files lead to GitHub. */
export const SECTIONS = ['guide'];

/** Pages whose address differs from their path. */
export const REWRITES = { 'guide/README.md': 'index.md' };

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, file), 'utf8'));

/** The anchor that GitHub gives a heading. The numbers of repeated headings are added by VitePress in the same way. */
export const githubSlug = (heading) => heading.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}_\- ]/gu, '').replace(/ /g, '-');

/** The groups and pages of the guide's index: each `##` heading with a table whose rows start with a link to a page. */
export const guideGroups = (index = fs.readFileSync(path.join(DOCS, 'guide', 'README.md'), 'utf8')) => {
  const groups = [];
  for (const line of index.split(/\r?\n/)) {
    const heading = /^## (.+)$/.exec(line);
    if (heading) groups.push({ text: heading[1], pages: [] });
    const row = /^\| \[([^\]]+)\]\(([^)#]+\.md)\) \| (.+?) \|$/.exec(line);
    if (row) groups.at(-1)?.pages.push({ text: row[1], file: `guide/${row[2]}`, description: row[3].replace(/`/g, '') });
  }
  return groups.filter((group) => group.pages.length);
};

/**
 * Where a relative link of the page `file` leads on the site: to another page, or to the file on GitHub at `ref`
 * (a tag or commit). Throws when nothing exists there.
 */
export const siteLink = (href, file, ref) => {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) return href;
  const [, target, anchor] = /^([^#]*)(#.*)?$/.exec(href);
  const absolute = path.resolve(path.dirname(file), decodeURIComponent(target));
  const inRepo = path.relative(REPO_ROOT, absolute).replace(/\\/g, '/');
  if (inRepo.startsWith('..') || !fs.existsSync(absolute)) throw new Error(`Dead link in ${file}: ${href}`);
  const inDocs = path.relative(DOCS, absolute).replace(/\\/g, '/');
  if (SECTIONS.includes(inDocs.split('/')[0]) && inDocs.endsWith('.md')) return `/${REWRITES[inDocs] ?? inDocs}${anchor ?? ''}`;
  const kind = fs.statSync(absolute).isDirectory() ? 'tree' : 'blob';
  return `${REPO_URL}/${kind}/${ref}/${encodeURI(inRepo)}${anchor ?? ''}`;
};

/** markdown-it plugin: `siteLink` for every Markdown link. */
export const siteLinks = (md, ref) => {
  md.core.ruler.push('site-links', (state) => {
    const file = state.env.realPath ?? state.env.path;
    for (const token of state.tokens.flatMap((t) => t.children ?? [])) {
      if (token.type === 'link_open') token.attrSet('href', siteLink(token.attrGet('href'), file, ref));
    }
  });
};

/**
 * markdown-it plugin: gives every GIF its width and height, so that the page keeps its place while it loads.
 * Without them, a link to a heading below the image ends at the wrong place.
 */
export const imageSizes = (md) => {
  md.core.ruler.push('image-sizes', (state) => {
    const file = state.env.realPath ?? state.env.path;
    for (const token of state.tokens.flatMap((t) => t.children ?? [])) {
      const src = token.type === 'image' ? token.attrGet('src') : '';
      if (!/^(?![a-z][a-z0-9+.-]*:|\/).+\.gif$/i.test(src)) continue;
      const header = fs.readFileSync(path.resolve(path.dirname(file), decodeURIComponent(src)));
      token.attrSet('width', String(header.readUInt16LE(6)));
      token.attrSet('height', String(header.readUInt16LE(8)));
    }
  });
};

/**
 * markdown-it plugin: a `<picture>` of two SVG files, one for dark themes, becomes two images, and `style.css` shows the one
 * for the theme of the site. The media query of the `<picture>`, which GitHub needs, follows the operating system instead.
 * The page holds the files themselves: they lie outside `docs/`, where the development server finds none.
 */
export const themedPictures = (md) => {
  md.core.ruler.before('normalize', 'themed-pictures', (state) => {
    const file = state.env.realPath ?? state.env.path;
    const image = (theme, src, rest) => {
      const svg = fs.readFileSync(path.resolve(path.dirname(file), src));
      return `<img class="${theme}-only" src="data:image/svg+xml;base64,${svg.toString('base64')}"${rest}>`;
    };
    state.src = state.src.replace(
      /<picture><source media="\(prefers-color-scheme: dark\)" srcset="([^"]+\.svg)"><img src="([^"]+\.svg)"([^>]*)><\/picture>/g,
      (_, dark, light, rest) => image('light', light, rest) + image('dark', dark, rest),
    );
  });
};

/** The grammars of the extension for Shiki, under the names of their languages. `hanasql` also colors `sql`. */
export const grammars = () => {
  const languages = new Map();
  for (const { language, path: file } of readJson('package.json').contributes.grammars) {
    if (language) languages.set(file, [...(languages.get(file) ?? []), language]);
  }
  return [...languages].map(([file, names]) => {
    const [name, ...aliases] = names.includes('hanasql') ? ['sql', ...names] : names;
    return { ...readJson(file), name, aliases };
  });
};

/** The links in the built pages of `dir` that lead to no page or to no heading of it. */
export const deadLinks = (dir, base) => {
  const pages = new Map();
  for (const file of fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.html') || file === '404.html') continue;
    const html = fs.readFileSync(path.join(dir, file), 'utf8');
    const address = base + file.replace(/\\/g, '/').replace(/(?:^|(?<=\/))index\.html$|\.html$/, '');
    pages.set(address, {
      ids: new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])),
      links: [...html.matchAll(/<a\s[^>]*?href="([^"]+)"/g)].map((m) => m[1]),
    });
  }
  const dead = [];
  for (const [page, { links }] of pages) {
    for (const link of links) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(link)) continue;
      const [address, anchor] = link.split('#').map(decodeURIComponent);
      const target = pages.get(address || page);
      if (!target || (anchor && !target.ids.has(anchor))) dead.push(`${page}: ${link}`);
    }
  }
  return dead;
};
