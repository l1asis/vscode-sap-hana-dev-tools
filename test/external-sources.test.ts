/**
 * Outside-source manifest: every URL, package or repository that docs/specs/ cites
 * has a row in docs/specs/EXTERNAL_SOURCES.md, and every manifest link resolves.
 * Spec: docs/specs/SPEC_RULES.md §1 rule 8 (Manifest).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';

const SPECS = path.join(REPO_ROOT, 'docs/specs');
const MANIFEST_PATH = path.join(SPECS, 'EXTERNAL_SOURCES.md');
const manifest = fs.readFileSync(MANIFEST_PATH, 'utf8');

const specFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return specFiles(p);
    return /\.(md|json)$/.test(e.name) ? [p] : [];
  });

/** Tier 1–3 identifiers (SPEC_RULES.md §1 rule 8 table). Example hosts in specs are not sources. */
const SOURCE_PATTERNS: RegExp[] = [
  /https:\/\/(?:help\.sap\.com|github\.com)\/[^\s)>"'`\\]+/g,
  /@sap\/[a-z0-9-]+@\d+(?:\.\d+)*/g,
  /\b(?:SAP-samples|SAP-archive|sap-tutorials)\/[A-Za-z0-9_.-]+/g,
];

const citedSources = (text: string): string[] =>
  SOURCE_PATTERNS.flatMap((re) => [...text.matchAll(re)].map((m) => m[0].replace(/[.,;:]+$/, '')));

test('external sources: the identifier patterns find URLs, packages and repositories', () => {
  assert.deepEqual(
    citedSources('see https://help.sap.com/docs/X/a.html. and `@sap/hdi-deploy@5.7.0` and `SAP-samples/hana-ml-samples` @ `5995b80a7c19`'),
    ['https://help.sap.com/docs/X/a.html', '@sap/hdi-deploy@5.7.0', 'SAP-samples/hana-ml-samples'],
  );
  // example hosts, XML namespaces and unversioned package names are not citations
  assert.deepEqual(citedSources('https://portal.acme.com http://www.sap.com/ndb/BiModelCube.ecore (@sap/xsjs)'), []);
});

test('external sources: every source cited in docs/specs has a manifest row', () => {
  const missing: string[] = [];
  for (const file of specFiles(SPECS)) {
    for (const id of citedSources(fs.readFileSync(file, 'utf8'))) {
      if (!manifest.includes(id)) missing.push(`${path.relative(REPO_ROOT, file)}: ${id}`);
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});

test('external sources: every URL or package a catalog source cites has a manifest row', () => {
  const catalogs = path.join(SPECS, 'catalogs');
  for (const name of fs.readdirSync(catalogs).filter((n) => n.endsWith('.json'))) {
    const text = fs.readFileSync(path.join(catalogs, name), 'utf8');
    for (const m of text.matchAll(/"source":\s*"((?:[^"\\]|\\.)*)"/g)) {
      const source = m[1];
      for (const id of citedSources(source)) assert.ok(manifest.includes(id), `${name}: ${id} has no manifest row`);
    }
  }
});

test('external sources: manifest rows are unique and their spec links resolve', () => {
  const ids = [...manifest.matchAll(/^\| ([XS]\d+) \|/gm)].map((m) => m[1]);
  assert.ok(ids.length > 0);
  assert.equal(new Set(ids).size, ids.length, 'duplicate manifest ID');
  for (const m of manifest.matchAll(/\]\((\.\.\/[^)#]+)(?:#[^)]*)?\)/g)) {
    const target = path.resolve(path.dirname(MANIFEST_PATH), m[1]);
    assert.ok(fs.existsSync(target), `broken link ${m[1]}`);
  }
});

test('external sources: SPEC_RULES points to the manifest', () => {
  const rules = fs.readFileSync(path.join(SPECS, 'SPEC_RULES.md'), 'utf8');
  assert.match(rules, /EXTERNAL_SOURCES\.md/);
});
