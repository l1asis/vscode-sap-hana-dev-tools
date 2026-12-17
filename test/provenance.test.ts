/**
 * Provenance lint: tracked text states facts and cites guides by name (docs/specs/SPEC_RULES.md §1 rule 4).
 *
 * It must not hold local research paths, words about how the data was gathered, or references to this
 * repository's issues, pull requests and commits. A comment or spec states the fact itself instead.
 * The patterns are assembled from fragments, so this file passes its own check.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';

const j = (...parts: string[]) => parts.join('');

interface Rule {
  readonly id: string;
  readonly re: RegExp;
}

export const RULES: readonly Rule[] = [
  { id: 'research path', re: new RegExp(j('(?<![\\w-])', 're', 'search/'), 'i') },
  { id: 'research path', re: new RegExp(j('refs/', 'extracted|docs/', 're', 'search'), 'i') },
  { id: 'guide folder', re: new RegExp(j('_\\(', 'HTML\\)|\\(', 'PDF\\)/')) },
  { id: 'topic file name', re: /(?<![\w/.-])\d{3,4}_[A-Z][\w(),.'-]*\.md\b/ },
  { id: 'chapter file name', re: /(?<![\w.-])\d{3,4}_\d{1,3}_[A-Z][\w(),.'-]*\.md\b/ },
  { id: 'process word', re: new RegExp(j('\\b(?:dis', 'till\\w*|cor', 'pus\\w*|scra', 'p(?:ed|er|ers|ing)\\b)'), 'i') },
  { id: 'issue reference', re: /(?<![&\w#'"`/\\-])#\d{1,4}\b(?![\w-])/ },
  { id: 'pull request reference', re: /\bPR #?\d+\b|\bpull request #?\d+\b/i },
  { id: 'own repository link', re: new RegExp(j('l1asis/vscode-sap-hana-dev-tools', '(?:-re', 'search)?/(?:issues|pull|commit)/')) },
  { id: 'commit reference', re: /\bcommit [0-9a-f]{7,40}\b/i },
  { id: 'local path', re: /file:\/\/\/|\b[A-Za-z]:[\\/](?:Users|Code)[\\/]|\/home\/[a-z]/i },
];

/** Paths never checked: binaries, lock files and generated build output. */
const SKIP = /\.(png|jpe?g|gif|ico|svg|vsix|woff2?|ttf)$|^package-lock\.json$/;

/** Known false positives, each with its reason: `file` + `text` (a substring of the offending line). */
const ALLOW: readonly { file: string; text: string; reason: string }[] = [];

const trackedFiles = (): string[] => {
  try {
    return execFileSync('git', ['ls-files'], { cwd: REPO_ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  } catch {
    return [];
  }
};

/** Findings in one text: `<line>: <rule id>: <excerpt>`. */
export const findings = (file: string, text: string): string[] => {
  const out: string[] = [];
  text.split('\n').forEach((line, i) => {
    for (const rule of RULES) {
      const m = rule.re.exec(line);
      if (!m) continue;
      if (ALLOW.some((a) => a.file === file && line.includes(a.text))) continue;
      const at = Math.max(0, m.index - 40);
      out.push(`${file}:${i + 1}: ${rule.id}: …${line.slice(at, m.index + m[0].length + 40).trim()}…`);
    }
  });
  return out;
};

test('provenance: the rules catch paths, process words and references, and leave facts alone', () => {
  const bad = [
    j('> Source: re', 'search/refs/', 'extracted/X_(', 'HTML)/0412_CREATE_TABLE.md'),
    j('values dis', 'tilled from the guide'),
    j('Recommended for HDI (`004_2', '_Migrating_...md:4248`).'),
    j('> Source: `SAP_HANA_SQL_Script_Reference_en/008_6', '_Logic_Container.md`'),
    'fixed in #123',
    'see PR 104',
    'commit 3166846 changed it',
    'see [spec](file:///e:/Code/x/docs/specs/a.md)',
  ];
  for (const line of bad) assert.ok(findings('x.md', line).length > 0, line);
  const good = [
    '> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement" § Syntax',
    'SELECT * FROM #temp_table; -- local temporary table',
    'color: #1e1e1e; and &#39; and https://github.com/jOOQ/jOOQ/issues/14364',
    'Text extracted from each document value of a full-text index',
    '`SAP-samples/hana-ml-samples` @ `5995b80a7c19`',
    'plugin_version "2.0.30.0" and SPS 08 on HANA 2.0_SPS_08',
  ];
  for (const line of good) assert.deepEqual(findings('x.md', line), [], line);
});

test('provenance: tracked files hold no research paths, process words or issue references', (t) => {
  const files = trackedFiles();
  if (!files.length) {
    t.skip('git ls-files is not available');
    return;
  }
  const self = path.relative(REPO_ROOT, __filename).replace(/\\/g, '/').replace(/^out\//, '').replace(/\.js$/, '.ts');
  const all: string[] = [];
  for (const file of files) {
    if (SKIP.test(file) || file === self) continue;
    const abs = path.join(REPO_ROOT, file);
    if (!fs.existsSync(abs)) continue;
    const buf = fs.readFileSync(abs);
    if (buf.includes(0)) continue;
    all.push(...findings(file, buf.toString('utf8')));
  }
  assert.deepEqual(all, []);
});
