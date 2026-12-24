/**
 * Workspace analysis without VS Code (docs/specs/diagnostics/workspace-analysis.md §10): language mapping,
 * exclusion globs, discovery, decoding, positions, the summary text, one file with the workspace schema index, and
 * the samples tree.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ANALYZER_LANGUAGES, analyzeDocument } from '../src/analyzer/dispatch';
import {
  compileGlob,
  createExcludeMatcher,
  createLanguageIndex,
  decodeFileText,
  DEFAULT_WORKSPACE_EXCLUDE,
  discoverFiles,
  isInExcludedFolder,
  relativeUriPath,
  WORKSPACE_MAX_FILE_BYTES,
  type DirectoryReader,
  type EntryKind,
  type LanguageContribution,
} from '../src/analyzer/workspace-files';
import { nodeDirectoryReader } from '../src/analyzer/workspace-node-fs';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex } from '../src/analyzer/schema-index';
import { DEFAULT_ANALYZER_OPTIONS } from '../src/analyzer/types';
import { analysisKey, analyzeWorkspaceFile, indexNames, readsAny } from '../src/analyzer/workspace-analysis';
import { createPositionMapper, formatWorkspaceSummary, type SummaryInput } from '../src/analyzer/workspace-summary';
import { readBrokenSampleTable, REPO_ROOT, sampleIndexOptions, sampleLanguageId, walkSamples } from './helpers/samples';

const CONTRIBUTIONS = (
  JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    contributes: { languages: LanguageContribution[] };
  }
).contributes.languages;

const index = (associations?: unknown) =>
  createLanguageIndex(CONTRIBUTIONS, { analyzerLanguages: ANALYZER_LANGUAGES, associations });

// ---------------------------------------------------------------------------
// language mapping (§2.2)
// ---------------------------------------------------------------------------

test('languages: contributed extensions and file names, ignoring case', () => {
  const languageOf = index();
  assert.equal(languageOf('db/src/LOAD.hdbprocedure'), 'hdbprocedure');
  assert.equal(languageOf('db/src/LOAD.HDBPROCEDURE'), 'hdbprocedure');
  assert.equal(languageOf('scripts/setup.sql'), 'hanasql');
  assert.equal(languageOf('app/.xsaccess'), 'xsaccess');
  assert.equal(languageOf('app/logic.xsjslib'), 'xsjslib');
  assert.equal(languageOf('db/src/.hdiconfig'), 'hdiconfig');
  // an alias extension of another language
  assert.equal(languageOf('db/cfg/grantor.hdbsynonymgrantor'), 'hdbgrants');
});

test('languages: the longest extension wins', () => {
  const languageOf = index();
  assert.equal(languageOf('db/cfg/remote.hdbsynonymconfig'), 'hdbsynonymconfig');
  assert.equal(languageOf('db/src/remote.hdbsynonym'), 'hdbsynonym');
  assert.equal(languageOf('db/src/v.hdbvirtualtableconfig'), 'hdbvirtualtableconfig');
  const custom = createLanguageIndex([
    { id: 'short', extensions: ['.b'] },
    { id: 'long', extensions: ['.a.b'] },
    { id: 'second', extensions: ['.b'] },
  ]);
  assert.equal(custom('x.a.b'), 'long');
  assert.equal(custom('x.b'), 'short', 'equal lengths: the language contributed first');
});

test('languages: files that no analyzer rule covers are skipped', () => {
  const languageOf = index();
  assert.equal(languageOf('README.md'), undefined);
  assert.equal(languageOf('data/orders.csv'), undefined);
  assert.equal(languageOf('package.json'), undefined);
  assert.equal(languageOf('db/.hdiignore'), undefined, 'contributed, but not an analyzer language');
  assert.equal(languageOf('noextension'), undefined);
});

test('languages: files.associations win, by path before base name, longest key first', () => {
  const languageOf = index({
    '*.sql': 'plsql',
    'hana/**/*.sql': 'hanasql',
    '*.view': 'hdbview',
    'special.xsjs': 'xsjslib',
    '*.XSJS': 'xsjs',
  });
  assert.equal(languageOf('oracle/tables.sql'), undefined, 'associated with a language the analyzer does not cover');
  assert.equal(languageOf('hana/db/tables.sql'), 'hanasql', 'a path key beats a base name key');
  assert.equal(languageOf('legacy/orders.view'), 'hdbview');
  assert.equal(languageOf('lib/special.xsjs'), 'xsjslib', 'the longer base name key wins');
  assert.equal(languageOf('lib/other.xsjs'), 'xsjs', 'association keys ignore case');
  assert.equal(index('not an object')('a.sql'), 'hanasql');
});

// ---------------------------------------------------------------------------
// globs and exclusions (§2.3)
// ---------------------------------------------------------------------------

test('globs: **, *, ?, classes and groups', () => {
  const cases: [string, string, boolean][] = [
    ['**/node_modules', 'node_modules', true],
    ['**/node_modules', 'a/b/node_modules', true],
    ['**/node_modules', 'a/node_modules_old', false],
    ['gen', 'gen', true],
    ['gen', 'db/gen', false],
    ['db/**/*.sql', 'db/x.sql', true],
    ['db/**/*.sql', 'db/a/b/x.sql', true],
    ['db/**/*.sql', 'dbx/x.sql', false],
    ['*.sql', 'a/x.sql', false],
    ['**/*.sql', 'a/x.sql', true],
    ['**', 'a/b/c', true],
    ['a/**', 'a/b/c', true],
    ['?.sql', 'a.sql', true],
    ['?.sql', 'ab.sql', false],
    ['x[0-9].sql', 'x7.sql', true],
    ['x[!0-9].sql', 'x7.sql', false],
    ['x[!0-9].sql', 'xa.sql', true],
    ['x[^0-9].sql', 'xa.sql', true],
    ['a[/]b', 'a/b', false],
    ['**/*.{sql,hdbprocedure}', 'src/p.hdbprocedure', true],
    ['**/*.{sql,hdbprocedure}', 'src/p.hdbtable', false],
    ['{gen,dist}/**', 'dist/x', true],
    ['a.b', 'aXb', false],
    ['(x)+', '(x)+', true],
    ['**/Gen', 'gen', false],
  ];
  for (const [glob, p, expected] of cases) assert.equal(compileGlob(glob)(p), expected, `${glob} on ${p}`);
  assert.equal(compileGlob('*.SQL', { ignoreCase: true })('a.sql'), true);
});

test('exclusions: folders prune, trailing / and /** name the folder, absolute globs are ignored', () => {
  const m = createExcludeMatcher([{ 'out/': true, 'build/**': true, '/abs/path': true, 'C:/abs': true, '**/tmp': true }]);
  assert.equal(m.excludesFolder('out'), true);
  assert.equal(m.excludesFolder('build'), true);
  assert.equal(m.excludesFolder('src/tmp'), true);
  assert.equal(m.excludesFolder('abs/path'), false);
  assert.equal(m.excludesFolder('src'), false);
  assert.equal(m.excludesFile('src/a.sql', new Set()), false);
});

test('exclusions: a folder below an excluded one', () => {
  const m = createExcludeMatcher([{ '**/node_modules': true, '**/.git/objects/**': true, db: true }]);
  const cases: [string, boolean][] = [
    ['node_modules', true],
    ['node_modules/pkg', true],
    ['app/node_modules/pkg/lib', true],
    ['.git/objects/ab', true],
    ['.git/refs', false],
    ['db/src', true],
    ['dbx/src', false],
    ['app/db', false],
    ['', false],
  ];
  for (const [folder, expected] of cases) assert.equal(isInExcludedFolder(m, folder), expected, folder);
});

test('exclusions: later settings replace earlier keys, false drops a pattern', () => {
  const filesExclude = { '**/.git': true, '**/*.tmp.sql': true };
  const searchExclude = { '**/gen': true, '**/*.tmp.sql': false };
  const own = { ...DEFAULT_WORKSPACE_EXCLUDE, '**/gen': false };
  const m = createExcludeMatcher([filesExclude, searchExclude, own]);
  assert.equal(m.excludesFolder('.git'), true);
  assert.equal(m.excludesFolder('db/gen'), false, '"**/gen": false brings build output back');
  assert.equal(m.excludesFolder('node_modules'), true);
  assert.equal(m.excludesFile('x.tmp.sql', new Set()), false, 'search.exclude turned the files.exclude key off');
  assert.equal(createExcludeMatcher([undefined, null, ['x'], 'y']).excludesFolder('x'), false);
});

test('exclusions: when applies to files with a sibling of the same base name', () => {
  const m = createExcludeMatcher([{ '**/*.sql': { when: '$(basename).hdbprocedure' }, '**/odd': { when: 'x' } }]);
  assert.equal(m.excludesFile('db/LOAD.sql', new Set(['LOAD.sql', 'LOAD.hdbprocedure'])), true);
  assert.equal(m.excludesFile('db/OTHER.sql', new Set(['OTHER.sql', 'LOAD.hdbprocedure'])), false);
  assert.equal(m.excludesFolder('odd'), false, 'when never excludes a folder');
});

// ---------------------------------------------------------------------------
// discovery (§2.1, §2.4)
// ---------------------------------------------------------------------------

/** An in-memory tree: folder path -> entries. */
function memoryReader(tree: Record<string, [string, EntryKind][]>, reads: string[] = []): DirectoryReader {
  return {
    async readDirectory(dir) {
      reads.push(dir);
      const entries = tree[dir];
      if (!entries) throw new Error(`unreadable ${dir}`);
      return entries;
    },
  };
}

const TREE: Record<string, [string, EntryKind][]> = {
  '': [
    ['z.sql', 'file'],
    ['db', 'directory'],
    ['README.md', 'file'],
    ['node_modules', 'directory'],
    ['linked', 'other'],
    ['B.sql', 'file'],
    ['locked', 'directory'],
  ],
  db: [
    ['src', 'directory'],
    ['.hdiconfig', 'file'],
    ['gen', 'directory'],
  ],
  'db/src': [
    ['T.hdbtable', 'file'],
    ['P.hdbprocedure', 'file'],
  ],
  'db/gen': [['G.hdbtable', 'file']],
  node_modules: [['dep.sql', 'file']],
};

const discover = (opts: { maxFiles?: number; start?: string; exclude?: unknown; isCancelled?: () => boolean } = {}, reads?: string[]) =>
  discoverFiles(memoryReader(TREE, reads), {
    languageOf: index(),
    exclude: createExcludeMatcher([opts.exclude ?? DEFAULT_WORKSPACE_EXCLUDE]),
    maxFiles: opts.maxFiles ?? 100,
    start: opts.start,
    isCancelled: opts.isCancelled,
  });

test('discovery: code point order, pruned folders, links and unreadable folders skipped', async () => {
  const reads: string[] = [];
  const r = await discover({}, reads);
  assert.deepEqual(
    r.files.map((f) => `${f.path}=${f.languageId}`),
    ['B.sql=hanasql', 'db/.hdiconfig=hdiconfig', 'db/src/P.hdbprocedure=hdbprocedure', 'db/src/T.hdbtable=hdbtable', 'z.sql=hanasql']
  );
  assert.equal(r.limitReached, false);
  assert.equal(r.cancelled, false);
  assert.ok(!reads.includes('node_modules') && !reads.includes('db/gen'), 'excluded folders are never read');
  assert.ok(!reads.includes('linked'), 'a link to a folder is not followed');
  assert.ok(reads.includes('locked'), 'an unreadable folder is tried and skipped');
});

test('discovery: the file limit keeps the first files and reports more', async () => {
  const r = await discover({ maxFiles: 2 });
  assert.deepEqual(r.files.map((f) => f.path), ['B.sql', 'db/.hdiconfig']);
  assert.equal(r.limitReached, true);
  const exact = await discover({ maxFiles: 5 });
  assert.equal(exact.files.length, 5);
  assert.equal(exact.limitReached, false, 'exactly the limit is not beyond it');
  const none = await discover({ maxFiles: 0 });
  assert.deepEqual([none.files.length, none.limitReached], [0, true]);
});

test('discovery: a start folder is read even when excluded; its paths stay root-relative', async () => {
  const r = await discover({ start: 'db/gen' });
  assert.deepEqual(r.files.map((f) => f.path), ['db/gen/G.hdbtable']);
  const all = await discover({ exclude: {} });
  assert.ok(all.files.some((f) => f.path === 'node_modules/dep.sql'));
});

test('discovery: cancellation stops before the next folder', async () => {
  let calls = 0;
  const r = await discover({ isCancelled: () => ++calls > 2 });
  assert.equal(r.cancelled, true);
  assert.ok(r.files.length < 5);
});

test('relative URI paths: below the folder only, a Windows drive letter in either case', () => {
  assert.equal(relativeUriPath('/srv/proj', '/srv/proj'), '');
  assert.equal(relativeUriPath('/srv/proj/', '/srv/proj/db/src/T.hdbtable'), 'db/src/T.hdbtable');
  assert.equal(relativeUriPath('/srv/proj', '/srv/project/T.hdbtable'), undefined);
  assert.equal(relativeUriPath('/srv/proj', '/srv/T.hdbtable'), undefined);
  // a folder opened as C:\proj keeps the upper-case letter; VS Code reports its files with a lower-case one
  assert.equal(relativeUriPath('/C:/proj', '/c:/proj/db/T.hdbtable'), 'db/T.hdbtable');
  assert.equal(relativeUriPath('/c:/proj', '/C:/proj/db/T.hdbtable'), 'db/T.hdbtable');
  assert.equal(relativeUriPath('/C:/proj', '/c:/proj'), '');
  assert.equal(relativeUriPath('/C:/proj', '/d:/proj/T.hdbtable'), undefined);
  // only the drive letter: the rest of the path keeps its case
  assert.equal(relativeUriPath('/c:/Proj', '/c:/proj/T.hdbtable'), undefined);
  assert.equal(relativeUriPath('/srv/C:/x', '/srv/c:/x/T.hdbtable'), undefined);
});

// ---------------------------------------------------------------------------
// decoding and positions (§2.4, §3, §8)
// ---------------------------------------------------------------------------

test('decoding: byte order mark removed, binary and large files skipped', () => {
  const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from('SELECT 1 FROM DUMMY;')]);
  assert.deepEqual(decodeFileText(bom), { text: 'SELECT 1 FROM DUMMY;' });
  assert.deepEqual(decodeFileText(new Uint8Array(Buffer.from('ä', 'utf8'))), { text: 'ä' });
  assert.deepEqual(decodeFileText(new Uint8Array([65, 0, 66])), { skip: 'binary' });
  const lateNul = new Uint8Array(9000).fill(65);
  lateNul[8500] = 0;
  assert.ok('text' in decodeFileText(lateNul), 'only the first 8 KiB are probed');
  assert.deepEqual(decodeFileText(new Uint8Array(WORKSPACE_MAX_FILE_BYTES + 1)), { skip: 'larger than 5 MiB' });
});

test('positions: \\r\\n, \\r and \\n end a line', () => {
  const text = 'ab\r\ncd\ref\ngh';
  const at = createPositionMapper(text);
  assert.deepEqual(at(0), { line: 0, character: 0 });
  assert.deepEqual(at(2), { line: 0, character: 2 });
  assert.deepEqual(at(3), { line: 0, character: 2 }, 'between \\r and \\n');
  assert.deepEqual(at(4), { line: 1, character: 0 });
  assert.deepEqual(at(7), { line: 2, character: 0 });
  assert.deepEqual(at(10), { line: 3, character: 0 });
  assert.deepEqual(at(12), { line: 3, character: 2 });
  assert.deepEqual(at(99), { line: 3, character: 2 }, 'clamped to the end');
  assert.deepEqual(createPositionMapper('')(0), { line: 0, character: 0 });
});

// ---------------------------------------------------------------------------
// summary (§6)
// ---------------------------------------------------------------------------

const SUMMARY: SummaryInput = {
  date: new Date(2026, 10, 30, 14, 5, 2),
  roots: ['app'],
  targetPlatforms: ['xsc', 'hdi'],
  files: [
    { root: 'app', path: 'b.sql', diagnostics: [{ ruleId: 'HANA-SEC-001', severity: 'warning' }] },
    {
      root: 'app',
      path: 'a.hdbprocedure',
      diagnostics: [
        { ruleId: 'HANA-SYN-001', severity: 'error' },
        { ruleId: 'HANA-SEC-001', severity: 'warning' },
        { ruleId: 'HANA-SEC-001', severity: 'error' },
      ],
    },
    { root: 'app', path: 'c.hdbtable', diagnostics: [] },
  ],
  skipped: [{ root: 'app', path: 'big.sql', reason: 'larger than 5 MiB' }],
  status: { kind: 'finished' },
};

test('summary: header, totals, rule and file tables, skipped rows', () => {
  assert.equal(
    formatWorkspaceSummary(SUMMARY),
    [
      'SAP HANA workspace analysis, 2026-11-30 14:05:02',
      'Roots: app',
      'Target platforms: xsc, hdi',
      'Files: 3 analyzed, 2 with problems, 1 skipped',
      'Problems: 4 (2 errors, 2 warnings, 0 information, 0 hints)',
      '',
      'By rule:',
      '  Rule          Severity  Count  Files',
      '  HANA-SEC-001  warning       2      2',
      '  HANA-SEC-001  error         1      1',
      '  HANA-SYN-001  error         1      1',
      '',
      'By file:',
      '  Errors  Warnings  Info  Hints  File',
      '       2         1     0      0  app/a.hdbprocedure',
      '       0         1     0      0  app/b.sql',
      '',
      'Skipped:',
      '  app/big.sql (larger than 5 MiB)',
      '',
    ].join('\n')
  );
});

test('summary: status lines, singular counts and empty sections', () => {
  const empty = formatWorkspaceSummary({
    ...SUMMARY,
    files: [{ root: 'app', path: 'c.hdbtable', diagnostics: [] }],
    skipped: [],
    status: { kind: 'cancelled', done: 1, total: 9 },
  });
  assert.match(empty, /^Problems: 0 \(0 errors, 0 warnings, 0 information, 0 hints\)\nCancelled after 1 of 9 files\.$/m);
  assert.match(empty, /By rule:\n {2}\(none\)\n\nBy file:\n {2}\(none\)\n$/);
  assert.doesNotMatch(empty, /Skipped:/);

  const one = formatWorkspaceSummary({
    ...SUMMARY,
    files: [
      {
        root: 'app',
        path: 'x.sql',
        diagnostics: [
          { ruleId: 'HANA-SYN-001', severity: 'error' },
          { ruleId: 'HANA-SEC-001', severity: 'warning' },
          { ruleId: 'HANA-LINT-006', severity: 'hint' },
        ],
      },
    ],
    status: { kind: 'limit', maxFiles: 1 },
  });
  assert.match(one, /^Problems: 3 \(1 error, 1 warning, 0 information, 1 hint\)$/m);
  assert.match(one, /^Stopped at the file limit of 1 \(hanasql\.analyze\.workspace\.maxFiles\)\.$/m);
});

// ---------------------------------------------------------------------------
// one file with the workspace schema index (§3, §4)
// ---------------------------------------------------------------------------

const WS = 'mem://ws';
const CALLEE_PATH = 'db/P_SHIP.hdbprocedure';
const CALLER_PATH = 'db/P_BATCH.hdbprocedure';
const CALLEE = 'PROCEDURE P_SHIP (IN IV_ORDER INTEGER, OUT EV_STATE NVARCHAR(10))\nLANGUAGE SQLSCRIPT AS BEGIN\n  EV_STATE = \'NEW\';\nEND';
const CALLER = 'PROCEDURE P_BATCH (OUT EV_STATE NVARCHAR(10))\nLANGUAGE SQLSCRIPT AS BEGIN\n  CALL P_SHIP(1);\nEND';

const contentOfFile = (p: string, text: string) =>
  extractSchemaContent({ text, languageId: 'hdbprocedure', file: `${WS}/${p}`, root: WS, path: p });

/** An index of the callee and the caller, as the build reads them from disk. */
function workspaceIndex(callee = CALLEE): SchemaIndex {
  const index = new SchemaIndex();
  index.set(`${WS}/${CALLEE_PATH}`, contentOfFile(CALLEE_PATH, callee));
  index.set(`${WS}/${CALLER_PATH}`, contentOfFile(CALLER_PATH, CALLER));
  return index;
}

const callFindingsOf = (index?: SchemaIndex): string[] =>
  analyzeWorkspaceFile({ text: CALLER, languageId: 'hdbprocedure', options: DEFAULT_ANALYZER_OPTIONS, index, file: `${WS}/${CALLER_PATH}` })
    .diagnostics.filter((d) => d.ruleId === 'HANA-LINT-410')
    .map((d) => d.message);

test('one file: a closed caller reports HANA-LINT-410 against a procedure of another file only with the index', () => {
  assert.deepEqual(callFindingsOf(workspaceIndex()), ["P_SHIP needs a value for 'EV_STATE': the parameter has no default."]);
  assert.deepEqual(callFindingsOf(), []);
  const analysis = analyzeWorkspaceFile({ text: CALLER, languageId: 'hdbprocedure', options: DEFAULT_ANALYZER_OPTIONS, file: `${WS}/${CALLER_PATH}` });
  assert.equal(analysis.reads?.has('P_SHIP'), true);
});

test('one file: a signature change of the callee concerns the caller, and its analysis reads the new signature', () => {
  const before = workspaceIndex();
  const { reads: calls } = analyzeWorkspaceFile({ text: CALLER, languageId: 'hdbprocedure', options: DEFAULT_ANALYZER_OPTIONS, index: before, file: `${WS}/${CALLER_PATH}` });

  // a parameter added: the name is announced, the caller calls it, and analyzed again it misses the new parameter
  const added = CALLEE.replace('OUT EV_STATE NVARCHAR(10)', 'OUT EV_STATE NVARCHAR(10), IN IV_MODE INTEGER');
  const names = changedSignatureNames(before.contentOf(`${WS}/${CALLEE_PATH}`), contentOfFile(CALLEE_PATH, added));
  assert.equal(readsAny(calls, names), true);
  assert.deepEqual(callFindingsOf(workspaceIndex(added)), [
    "P_SHIP needs a value for 'EV_STATE' and 'IV_MODE': the parameters have no default.",
  ]);

  // a change of the body announces nothing, so the caller is not analyzed again
  const body = CALLEE.replace("'NEW'", "'OPEN'");
  assert.equal(readsAny(calls, changedSignatureNames(before.contentOf(`${WS}/${CALLEE_PATH}`), contentOfFile(CALLEE_PATH, body))), false);
  // another procedure's name does not concern it either; a file that calls nothing reads only the names it defines
  assert.equal(readsAny(calls, new Set(['P_OTHER'])), false);
  assert.deepEqual([...(indexNames('COLUMN TABLE T (A INTEGER)', 'hdbtable') ?? [])], ['T']);
  assert.equal(indexNames('{}', 'hdbrole'), undefined);
  assert.equal(readsAny(undefined, new Set(['P_SHIP'])), false);
});

test('one file: the options key leaves the index out and holds whether it was read', () => {
  const key = analysisKey(DEFAULT_ANALYZER_OPTIONS, true);
  assert.equal(analysisKey({ ...DEFAULT_ANALYZER_OPTIONS, schemaIndex: workspaceIndex(), schemaIndexFile: 'a' }, true), key);
  assert.equal(analysisKey({ ...DEFAULT_ANALYZER_OPTIONS, schemaIndex: new SchemaIndex(), schemaIndexFile: 'b' }, true), key);
  assert.notEqual(analysisKey(DEFAULT_ANALYZER_OPTIONS, false), key);
  assert.notEqual(analysisKey({ ...DEFAULT_ANALYZER_OPTIONS, security: false }, true), key);
});

// ---------------------------------------------------------------------------
// samples (§10)
// ---------------------------------------------------------------------------

const discoverSamples = (start: string, exclude: Record<string, boolean>) =>
  discoverFiles(nodeDirectoryReader(REPO_ROOT), {
    languageOf: index(),
    exclude: createExcludeMatcher([DEFAULT_WORKSPACE_EXCLUDE, exclude]),
    maxFiles: 10_000,
    start,
  });

const analyzeDiscovered = (rel: string, languageId: string, indexed: boolean) => {
  const file = path.join(REPO_ROOT, ...rel.split('/'));
  const decoded = decodeFileText(new Uint8Array(fs.readFileSync(file)));
  assert.ok('text' in decoded, `${rel} is skipped`);
  return analyzeDocument({ text: decoded.text, languageId, filePath: file, options: indexed ? sampleIndexOptions(file) : {} });
};

test('samples/: every analyzable sample is found and none reports a syntax diagnostic', async () => {
  const r = await discoverSamples('samples', { 'samples/broken': true });
  const expected = walkSamples({ includeBroken: false })
    .map((f) => [path.relative(REPO_ROOT, f).split(path.sep).join('/'), sampleLanguageId(f)] as const)
    .filter(([, lang]) => lang !== undefined && ANALYZER_LANGUAGES.includes(lang))
    .map(([rel, lang]) => `${rel}=${lang}`)
    .sort();
  assert.deepEqual(r.files.map((f) => `${f.path}=${f.languageId}`).sort(), expected);
  assert.ok(r.files.length >= 50, `expected >= 50 samples, found ${r.files.length}`);
  for (const f of r.files) {
    const syntax = analyzeDiscovered(f.path, f.languageId, false).filter((d) => d.ruleId.startsWith('HANA-SYN-'));
    assert.deepEqual(syntax.map((d) => `${d.ruleId}: ${d.message}`), [], f.path);
  }
});

test('samples/broken/: with the index, each file reports the rules of samples/broken/README.md', async () => {
  const { rows, companions } = readBrokenSampleTable();
  const documented = new Map<string, Set<string>>(companions.map((f) => [`samples/broken/${f}`, new Set()]));
  for (const r of rows) {
    const key = `samples/broken/${r.file}`;
    if (!documented.has(key)) documented.set(key, new Set());
    documented.get(key)!.add(`${r.ruleId} (${r.severity})`);
  }
  const r = await discoverSamples('samples/broken', {});
  assert.deepEqual(r.files.map((f) => f.path).sort(), [...documented.keys()].sort());
  for (const f of r.files) {
    const actual = new Set(analyzeDiscovered(f.path, f.languageId, true).map((d) => `${d.ruleId} (${d.severity})`));
    assert.deepEqual([...actual].sort(), [...documented.get(f.path)!].sort(), f.path);
  }
});
