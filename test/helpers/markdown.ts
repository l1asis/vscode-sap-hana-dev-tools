/** Reads Markdown as GitHub does, for the tests of the documents, the user guide and its website. */

/** The lines outside fenced code blocks; the others are empty, so line numbers stay. */
export const linesOutsideFences = (markdown: string): string[] => {
  let fence: string | undefined;
  return markdown.split(/\r?\n/).map((line) => {
    const mark = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence !== undefined) {
      if (mark && mark[1].startsWith(fence) && !mark[2].trim()) fence = undefined;
      return '';
    }
    if (!mark) return line;
    fence = mark[1];
    return '';
  });
};

/** The anchors that GitHub gives the headings: letters, digits, `_` and `-` stay, a repeated one gets a number. */
export const headingAnchors = (markdown: string): Set<string> => {
  const anchors = new Set<string>();
  for (const line of linesOutsideFences(markdown)) {
    const heading = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!heading) continue;
    const text = heading[1].replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
    const slug = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}_\- ]/gu, '').replace(/ /g, '-');
    let anchor = slug;
    for (let n = 1; anchors.has(anchor); n++) anchor = `${slug}-${n}`;
    anchors.add(anchor);
  }
  return anchors;
};

/** The parts between white space that have a letter or digit, so table borders, list marks and dashes are no words. */
export const countWords = (text: string): number => text.split(/\s+/).filter((part) => /[\p{L}\p{N}]/u.test(part)).length;
