/**
 * Every product or brand name in shipped text is listed in TRADEMARKS.md.
 *
 * Shipped text: README, the user guide in docs/guide/, package.json, CHANGELOG, snippets, resources (`.d.ts`,
 * schemas), the catalog texts in docs/specs/catalogs/ and src/ (messages, hover texts). Checked: every `SAP <Name>`
 * (other than the SAP HANA family, whose names all start with a listed mark) and a fixed list of third-party names.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';

const TRADEMARKS = fs.readFileSync(path.join(REPO_ROOT, 'TRADEMARKS.md'), 'utf8');

/** Words after `SAP ` that are not product names: they describe SAP's own documents or IDs. */
const GENERIC = new Set(['SE', 'PDF', 'PDFs', 'Documented', 'Documentation', 'Dynamic', 'GitHub', 'Code', 'Rule', 'XS', 'OData', 'Note', 'ID']);

/** Third-party names that need a TRADEMARKS.md row whenever shipped text uses them. */
const WATCHED = [
  'Visual Studio Code', 'VS Code', 'TypeScript', 'Node.js', 'Electron', 'JavaScript', 'ECMAScript', 'SpiderMonkey',
  'GitHub', 'Open VSX', 'Eclipse', 'Cloud Foundry', 'Hadoop', 'Spark', 'Delta Lake', 'OData', 'PostGIS', 'Python',
  'Jasmine', 'Kubernetes', 'Docker', 'Amazon', 'Azure', 'Google', 'Oracle', 'Snowflake', 'Databricks', 'Neo4j',
];

const listFiles = (dir: string, keep: RegExp, out: string[] = []): string[] => {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) listFiles(p, keep, out);
    else if (keep.test(e.name)) out.push(p);
  }
  return out;
};

const shippedFiles = (): string[] => [
  ...['README.md', 'package.json', 'CHANGELOG.md'].map((f) => path.join(REPO_ROOT, f)),
  ...listFiles(path.join(REPO_ROOT, 'docs', 'guide'), /\.md$/),
  ...listFiles(path.join(REPO_ROOT, 'snippets'), /\.code-snippets$/),
  ...listFiles(path.join(REPO_ROOT, 'resources'), /\.(d\.ts|json)$/),
  ...listFiles(path.join(REPO_ROOT, 'docs', 'specs', 'catalogs'), /\.json$/),
  ...listFiles(path.join(REPO_ROOT, 'src'), /\.ts$/),
];

/** Names in `text` that `marks` (the TRADEMARKS.md text) does not list. */
export const unlistedNames = (text: string, marks: string): string[] => {
  const missing = new Set<string>();
  for (const m of text.matchAll(/\bSAP (?!HANA\b)([A-Z][A-Za-z0-9]*)/g)) {
    if (GENERIC.has(m[1])) continue;
    if (!marks.includes(`SAP ${m[1]}`)) missing.add(`SAP ${m[1]}`);
  }
  for (const name of WATCHED) {
    const re = new RegExp(`(?<![\\w.])${name.replace(/[.]/g, '\\.')}(?![\\w])`);
    if (re.test(text) && !marks.includes(name)) missing.add(name);
  }
  return [...missing];
};

test('trademarks: the matcher reports unlisted SAP and third-party names', () => {
  assert.deepEqual(unlistedNames('Works with SAP Foo Studio and Kubernetes.', '- SAP\n- SAP HANA'), ['SAP Foo', 'Kubernetes']);
  assert.deepEqual(unlistedNames('SAP HANA Cloud, SAP SE, SAP Web IDE', '- SAP Web IDE'), []);
  // a name inside an identifier is not a use of the name
  assert.deepEqual(unlistedNames('const isPythonic = 1; node.js.config', ''), []);
});

test('trademarks: every product name in shipped text is listed in TRADEMARKS.md', () => {
  const missing: string[] = [];
  for (const file of shippedFiles()) {
    for (const name of unlistedNames(fs.readFileSync(file, 'utf8'), TRADEMARKS)) {
      missing.push(`${path.relative(REPO_ROOT, file)}: ${name}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('trademarks: the README disclaimer links TRADEMARKS.md', () => {
  const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
  assert.match(readme, /not affiliated with/);
  assert.match(readme, /\]\(\.?\/?TRADEMARKS\.md\)/);
});
