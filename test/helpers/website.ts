/** Checks links to the website of the user guide (site/) against the files in docs/guide/ that it is built from. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './conformance';
import { headingAnchors, linesOutsideFences } from './markdown';

const GUIDE = path.join(REPO_ROOT, 'docs', 'guide');
/** The website of the guide: its start page is the index of the guide, and `guide/<page>` the file `<page>.md`. */
export const WEBSITE = 'https://l1asis.github.io/vscode-sap-hana-dev-tools';

/** The links to the website of the guide, with their lines. */
export const websiteLinks = (markdown: string): { target: string; line: number }[] =>
  linesOutsideFences(markdown).flatMap((source, i) =>
    source.split(WEBSITE).slice(1).map((rest) => ({ target: /^[^\s)>"]*/.exec(rest)![0], line: i + 1 })));

/** The file of the guide that a page of the website is built from. */
export const pageFile = (page: string): string | undefined => {
  if (page === '/') return path.join(GUIDE, 'README.md');
  const name = /^\/guide\/([\w-]+)$/.exec(page)?.[1];
  // The names in the folder, because a file system may ignore the letter case.
  return name && name !== 'README' && fs.readdirSync(GUIDE).includes(`${name}.md`) ? path.join(GUIDE, `${name}.md`) : undefined;
};

/** What is wrong with the links of `markdown` to the website. */
export const brokenWebsiteLinks = (markdown: string): string[] =>
  websiteLinks(markdown).flatMap(({ target, line }) => {
    const [page, anchor] = target.split('#').map(decodeURIComponent);
    const file = pageFile(page);
    if (!file) return [`line ${line}: no page ${target}`];
    return anchor === undefined || headingAnchors(fs.readFileSync(file, 'utf8')).has(anchor) ? [] : [`line ${line}: no heading ${target}`];
  });
