#!/usr/bin/env node
/**
 * Writes the icons and platforms of the tables in `docs/guide/file-types.md`: the icon from `contributes.languages` in
 * `package.json`, the platforms from `docs/specs/artifacts/artifact-registry.md` §2. The groups, the order of the rows and
 * the descriptions are written by hand and stay. For a new file type, add a row with its suffix and description to the
 * group where it belongs, as `| | `.suffix` | Description | |`. Run `npm run build:file-types-guide`.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const GUIDE = path.join('docs', 'guide', 'file-types.md');
const REGISTRY = path.join('docs', 'specs', 'artifacts', 'artifact-registry.md');

/** A light icon with its dark twin, as GitHub and the website show it. The name of the file type stands next to it. */
const iconOf = ({ light, dark }) => {
  const from = (file) => `../../${file.replace(/^\.\//, '')}`;
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="${from(dark)}"><img src="${from(light)}" alt="" width="24" height="24"></picture>`;
};

/** The tags of the registry as the guide names them. What the guide says about HDI holds for XS Advanced, too. */
const platformsOf = (tags) => {
  const names = [
    ['[XSC]', 'XS Classic'],
    ['[XSA]', !tags.includes('[HDI]') && 'XS Advanced'],
    ['[HDI]', 'HDI'],
    ['[CLOUD]', 'SAP HANA Cloud'],
  ];
  return names.filter(([tag, name]) => name && tags.includes(tag)).map(([, name]) => name).join(', ');
};

/** Suffix or file name → its cells that are not written by hand. */
function factsOf(registry, languages) {
  const section = registry.split(/^## 2\. .*$/m)[1]?.split(/^## /m)[0] ?? '';
  const facts = new Map();
  for (const [, suffix, id, tags] of section.matchAll(/^\| `([^`]+)` \| `([^`]+)` \| ([^|]+) \|/gm)) {
    const { icon } = languages.find((language) => language.id === id) ?? {};
    facts.set(suffix, { icon: icon ? iconOf(icon) : '', platforms: platformsOf(tags) });
  }
  return facts;
}

/** `markdown` with the icons and platforms of `facts`. Throws for a row that is missing, twice there or out of date. */
function buildFileTypesGuide(markdown, facts) {
  const seen = new Set();
  const problems = [];
  const built = markdown.replace(/^\|[^|\n]*\| `([^`|\n]+)` \| ([^|\n]*?) *\|[^|\n]*\|$/gm, (row, suffix, description) => {
    const fact = facts.get(suffix);
    if (!fact) problems.push(`no such file type: ${suffix}`);
    if (seen.has(suffix)) problems.push(`two rows for ${suffix}`);
    if (!description) problems.push(`no description of ${suffix}`);
    seen.add(suffix);
    return fact ? `| ${fact.icon} | \`${suffix}\` | ${description} | ${fact.platforms} |` : row;
  });
  problems.push(...[...facts.keys()].filter((suffix) => !seen.has(suffix)).map((suffix) => `no row for ${suffix}`));
  if (problems.length) throw new Error(`${GUIDE}: ${problems.join('; ')}`);
  return built;
}

module.exports = { buildFileTypesGuide, factsOf, iconOf, platformsOf };

if (require.main === module) {
  const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
  const facts = factsOf(read(REGISTRY), JSON.parse(read('package.json')).contributes.languages);
  fs.writeFileSync(path.join(ROOT, GUIDE), buildFileTypesGuide(read(GUIDE), facts));
  console.log(`wrote ${GUIDE}`);
}
