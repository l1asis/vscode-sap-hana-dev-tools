/**
 * Shared access to the repository `samples/` tree.
 *
 * `samples/broken/` holds intentionally invalid artifacts. Every other sample is valid and
 * must stay free of syntax diagnostics, so the clean-sample sweeps walk with `includeBroken: false`.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { extractSchemaContent, INDEX_LANGUAGES } from '../../src/analyzer/schema-extract';
import { SchemaIndex } from '../../src/analyzer/schema-index';
import { DATA_FILE_LANGUAGE, isDataFilePath } from '../../src/analyzer/tabledata-source';
import type { AnalyzerOptions } from '../../src/analyzer/types';

export const REPO_ROOT = fs.existsSync(path.join(__dirname, '..', '..', 'package.json'))
  ? path.join(__dirname, '..', '..')
  : path.join(__dirname, '..', '..', '..');

export const SAMPLES_DIR = path.join(REPO_ROOT, 'samples');
export const BROKEN_SAMPLES_DIR = path.join(SAMPLES_DIR, 'broken');

/** Every file under `samples/`, sorted. `samples/broken/` is skipped unless `includeBroken`. */
export function walkSamples(opts: { includeBroken: boolean }, dir: string = SAMPLES_DIR): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!opts.includeBroken && path.resolve(full) === path.resolve(BROKEN_SAMPLES_DIR)) continue;
      out.push(...walkSamples(opts, full));
    } else {
      out.push(full);
    }
  }
  return out.sort();
}

interface PackageLanguage {
  readonly id: string;
  readonly extensions?: readonly string[];
  readonly filenames?: readonly string[];
}

/** `package.json` suffix / file name -> language ID, as VS Code resolves it (aliases such as `.searchruleset` included). */
const LANGUAGE_BY_SUFFIX: ReadonlyMap<string, string> = (() => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    contributes: { languages: PackageLanguage[] };
  };
  const map = new Map<string, string>();
  for (const lang of pkg.contributes.languages) {
    for (const key of [...(lang.extensions ?? []), ...(lang.filenames ?? [])]) {
      if (!map.has(key.toLowerCase())) map.set(key.toLowerCase(), lang.id);
    }
  }
  return map;
})();

/** The VS Code language ID of a sample file, or `undefined` for docs, data and unregistered files. */
export function sampleLanguageId(file: string): string | undefined {
  const base = path.basename(file).toLowerCase();
  const ext = path.extname(base) || (base.startsWith('.') ? base : '');
  if (!ext || ext === '.md' || ext === '.csv') return undefined;
  return LANGUAGE_BY_SUFFIX.get(base) ?? LANGUAGE_BY_SUFFIX.get(ext) ?? ext.slice(1);
}

let samplesIndex: SchemaIndex | undefined;

/** The workspace schema index of `samples/`, broken samples included, as with the folder open in VS Code. */
function samplesSchemaIndex(): SchemaIndex {
  if (samplesIndex) return samplesIndex;
  const index = new SchemaIndex();
  for (const file of walkSamples({ includeBroken: true })) {
    // a data file is one by its name (workspace-index.md §2.13)
    const languageId = isDataFilePath(file) ? DATA_FILE_LANGUAGE : sampleLanguageId(file);
    if (languageId === undefined || (languageId !== DATA_FILE_LANGUAGE && !INDEX_LANGUAGES.includes(languageId))) continue;
    const text = fs.readFileSync(file, 'utf8');
    const rel = path.relative(SAMPLES_DIR, file).split(path.sep).join('/');
    index.set(file, extractSchemaContent({ text, languageId, file, root: SAMPLES_DIR, path: rel }));
  }
  // every file is read, as after a build of the index
  index.markComplete();
  return (samplesIndex = index);
}

/** The options that analyze a sample with the index of `samples/`, its own objects there left out. */
export function sampleIndexOptions(file: string): Partial<AnalyzerOptions> {
  return { schemaIndex: samplesSchemaIndex(), schemaIndexFile: path.resolve(file) };
}

/** A row of `samples/broken/README.md`: a rule and severity that a file reports, with its QuickFix titles. */
export interface BrokenSampleRow {
  /** Relative to `samples/broken/`, with forward slashes. */
  readonly file: string;
  readonly ruleId: string;
  readonly severity: string;
  /** Sorted. */
  readonly fixes: readonly string[];
}

export interface BrokenSampleTable {
  readonly rows: readonly BrokenSampleRow[];
  /** The files whose row is `— | — | —`: valid files that another sample refers to, without a finding. */
  readonly companions: readonly string[];
}

/** The `| File | Rule | Severity | QuickFixes |` tables of `samples/broken/README.md`. */
export function readBrokenSampleTable(): BrokenSampleTable {
  const rows: BrokenSampleRow[] = [];
  const companions: string[] = [];
  for (const line of fs.readFileSync(path.join(BROKEN_SAMPLES_DIR, 'README.md'), 'utf8').split(/\r?\n/)) {
    const cells = /^\| \[`[^`]+`\]\(([^)]+)\) \| (.*) \|$/.exec(line);
    if (!cells) continue;
    const [, file, rest] = cells;
    if (rest === '— | — | —') {
      companions.push(file);
      continue;
    }
    const m = /^`(HANA-[A-Z]+-\d+)` \| (\w+) \| (.*)$/.exec(rest);
    assert.ok(m, `README: a row needs a rule, a severity and QuickFixes, or '—' in all three: ${line}`);
    const fixes =
      m[3].trim() === '—'
        ? []
        : m[3].split('<br>').map((t) => {
            const fix = /^`(.*)`$/.exec(t.trim());
            assert.ok(fix, `README: QuickFix title must be wrapped in backticks: ${t}`);
            return fix[1].replace(/\\\|/g, '|');
          });
    rows.push({ file, ruleId: m[1], severity: m[2], fixes: fixes.sort() });
  }
  return { rows, companions };
}

/** Repository-relative path with forward slashes (stable in messages on every OS). */
export function relativeToRepo(file: string): string {
  return path.relative(REPO_ROOT, file).split(path.sep).join('/');
}
