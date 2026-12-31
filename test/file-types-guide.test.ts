/**
 * The page of the user guide about file types and icons (docs/guide/file-types.md) has every file type of the artifact
 * registry, with the icon that `package.json` gives it, what the extension does, and the platforms of the registry.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';

interface Language {
  id: string;
  extensions?: string[];
  icon?: { light: string; dark: string };
}
type Facts = Map<string, { icon: string; support: string; platforms: string }>;
interface Generator {
  buildFileTypesGuide(markdown: string, facts: Facts): string;
  factsOf(registry: string, languages: Language[]): Facts;
  platformsOf(tags: string): string;
  supportOf(grammar: string, formatter: string, analyzer: string, intelliSense: string): string;
}
const { buildFileTypesGuide, factsOf, platformsOf, supportOf } = require(path.join(REPO_ROOT, 'scripts', 'build-file-types-guide.js')) as Generator;
const read = (...file: string[]): string => fs.readFileSync(path.join(REPO_ROOT, ...file), 'utf8').replace(/\r\n/g, '\n');
const page = read('docs', 'guide', 'file-types.md');
const { languages } = (JSON.parse(read('package.json')) as { contributes: { languages: Language[] } }).contributes;
const facts = factsOf(read('docs', 'specs', 'artifacts', 'artifact-registry.md'), languages);

const HEAD = '| Icon | File type | What it is | What you get | Platforms |\n| :---: | :--- | :--- | :--- | :--- |\n';
const made = (icon: string, platforms: string): { icon: string; support: string; platforms: string } => ({ icon, support: 'Colors', platforms });

test('file types guide: the generator writes icons and platforms and keeps the text', () => {
  const known: Facts = new Map([['.a', made('<a>', 'HDI')], ['b.json', made('', 'XS Classic')]]);
  const built = buildFileTypesGuide(`# T\n\nText with \`.a\`.\n\n${HEAD}| | \`.a\` | First | | |\n| old | \`b.json\` | Second [x](y.md) | old | old |\n`, known);
  assert.equal(built, `# T\n\nText with \`.a\`.\n\n${HEAD}| <a> | \`.a\` | First | Colors | HDI |\n|  | \`b.json\` | Second [x](y.md) | Colors | XS Classic |\n`);
  assert.equal(buildFileTypesGuide(built, known), built, 'a second run changes nothing');
});

test('file types guide: the generator stops where a person has to write or delete a row', () => {
  const known: Facts = new Map([['.a', made('', 'HDI')], ['.b', made('', 'HDI')]]);
  const build = (rows: string) => (): string => buildFileTypesGuide(HEAD + rows, known);
  assert.throws(build('| | `.a` | A | | |\n'), /no row for \.b$/);
  assert.throws(build('| | `.a` | A | | |\n| | `.b` | B | | |\n| | `.c` | C | | |\n'), /no such file type: \.c$/);
  assert.throws(build('| | `.a` | A | | |\n| | `.b` | B | | |\n| | `.a` | A | | |\n'), /two rows for \.a$/);
  assert.throws(build('| | `.a` | A | | |\n| | `.b` | | | |\n'), /no description of \.b$/);
});

test('file types guide: platforms have the names of the guide', () => {
  assert.equal(platformsOf('`[XSC]` `[XSA]` `[HDI]` `[CLOUD]`'), 'XS Classic, HDI, SAP HANA Cloud');
  assert.equal(platformsOf('`[XSC]` `[XSA]`'), 'XS Classic, XS Advanced');
  assert.equal(platformsOf('`[CLOUD]`'), 'SAP HANA Cloud');
});

test('file types guide: what the extension does comes from the columns of the registry', () => {
  assert.equal(supportOf('`source.hanasql`', 'sql', 'syntax, security', 'sql'), 'Colors, formatting, checks, completion');
  assert.equal(supportOf('`text.xml.hana`', '—', 'syntax', '—'), 'Colors, checks');
  assert.equal(supportOf('built-in', '—', '—', 'schema'), 'Colors, checks, completion');
  assert.equal(supportOf('`source.a`', '—', 'migration only', '—'), 'Colors', 'a hint about the suffix is no check');
  assert.equal(supportOf('—', '—', 'migration only', '—'), 'Icon only');
  const of = (suffix: string): string | undefined => facts.get(suffix)?.support;
  assert.deepEqual(['.hdbprocedure', '.calculationview', '.xsxmla', '.hdbmrjob'].map(of), ['Colors, formatting, checks, completion', 'Colors, checks, completion', 'Colors, checks', 'Icon only']);
});

test('file types guide: every file type of package.json has its row, icon and platforms', () => {
  const suffixes = languages.flatMap(({ extensions }) => extensions ?? []);
  assert.deepEqual(suffixes.filter((suffix) => !facts.has(suffix)), []);
  assert.deepEqual([...facts].filter(([, { platforms }]) => !platforms).map(([suffix]) => suffix), []);
  assert.equal(buildFileTypesGuide(page, facts), page, 'run `npm run build:file-types-guide`');
});

test('file types guide: every picture is a file', () => {
  const pictures = [...page.matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(pictures.length > 200);
  assert.deepEqual(pictures.filter((file) => !fs.existsSync(path.join(REPO_ROOT, 'docs', 'guide', file))), []);
});
