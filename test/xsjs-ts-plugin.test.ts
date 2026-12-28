/**
 * TypeScript 6 server plugin for `.xsjs` / `.xsjslib`.
 * Spec: docs/specs/diagnostics/xsjs-language-service.md §3, §4.
 *
 * Runs the real tsserver of `typescript@6.0.3` (devDependency `typescript-6`) with the plugin
 * loaded the way VS Code loads it, and opens `.xsjs` files without a script kind, as VS Code does
 * for a plugin language.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';
import { TsServer, locate, makeWorkspace } from './helpers/tsserver';
import { hasUseStrictDirective, isXsjsFileName, toJavaScriptView } from '../src/xsjs/js-view';
import { STRICT_MODE_ONLY_CODES, dropsStrictModeErrors, libFor, readConfig } from '../src/ts-plugin/rules';

interface CompletionInfo { entries: { name: string }[] }
interface QuickInfo { displayString: string }
interface Diagnostic { code: number; text: string; start: { line: number } }
interface Definition { file: string; start: { line: number } }

const LIB = [
  'var greeting = "Hello";',
  'function greet(name) {',
  '  return greeting + ", " + name;',
  '}',
  '',
].join('\n');

const SERVICE = [
  'var items = [1, 2, 3];',
  'items.',
  'var total = items.length;',
  'var ok = greetLocal("x");',
  'function greetLocal(n) { return n; }',
  'var db = $.',
  '',
].join('\n');

let ws: string;
let server: TsServer;
let bare: TsServer;
const file = (rel: string): string => path.join(ws, rel);

before(async () => {
  ws = makeWorkspace({ 'app/service.xsjs': SERVICE, 'app/greet.xsjslib': LIB, 'app/other.xsjs': 'var items = "x";\n' });
  server = new TsServer({ plugin: true });
  bare = new TsServer({ plugin: false });
  for (const s of [server, bare]) {
    await s.configureLikeVsCode();
    for (const rel of ['app/service.xsjs', 'app/greet.xsjslib', 'app/other.xsjs']) {
      s.open(file(rel), fs.readFileSync(file(rel), 'utf8'), ws);
    }
  }
});

after(() => {
  server?.close();
  bare?.close();
  if (ws) fs.rmSync(ws, { recursive: true, force: true });
});

test('ts-plugin: the plugin package is built and declared in the manifest', () => {
  const dist = path.join(REPO_ROOT, 'ts-plugin', 'dist');
  for (const rel of ['ts-plugin/index.js', 'ts-plugin/rules.js', 'xsjs/js-view.js']) {
    assert.ok(fs.existsSync(path.join(dist, rel)), `ts-plugin/dist/${rel}`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
    contributes: { typescriptServerPlugins: { name: string; languages: string[]; enableForWorkspaceTypeScriptVersions: boolean }[] };
  };
  assert.equal(manifest.dependencies['sap-hana-xsjs-ts-plugin'], 'file:./ts-plugin');
  assert.deepEqual(manifest.contributes.typescriptServerPlugins, [
    { name: 'sap-hana-xsjs-ts-plugin', enableForWorkspaceTypeScriptVersions: true, languages: ['xsjs', 'xsjslib'] },
  ]);
});

test('ts-plugin: completion lists Array members and file locals', async () => {
  const at = locate(SERVICE, 'items.');
  const info = await server.request<CompletionInfo>('completionInfo', { file: file('app/service.xsjs'), ...at });
  const names = info.entries.map((e) => e.name);
  for (const n of ['map', 'filter', 'reduce', 'length']) assert.ok(names.includes(n), n);

  const top = await server.request<CompletionInfo>('completionInfo', { file: file('app/service.xsjs'), line: 2, offset: 1 });
  const globals = top.entries.map((e) => e.name);
  assert.ok(globals.includes('greetLocal'), 'local function');
  assert.ok(globals.includes('JSON') && globals.includes('Promise'), 'ES built-ins');
});

test('ts-plugin: no DOM globals (R3)', async () => {
  const top = await server.request<CompletionInfo>('completionInfo', { file: file('app/service.xsjs'), line: 2, offset: 1 });
  const globals = new Set(top.entries.map((e) => e.name));
  for (const n of ['window', 'document', 'fetch', 'HTMLElement']) assert.ok(!globals.has(n), n);
});

test('ts-plugin: $ comes from xsjs.d.ts without a setup command (R4)', async () => {
  const at = locate(SERVICE, 'var db = $.');
  const info = await server.request<CompletionInfo>('completionInfo', { file: file('app/service.xsjs'), ...at });
  const names = info.entries.map((e) => e.name);
  for (const n of ['db', 'hdb', 'request', 'response', 'session']) assert.ok(names.includes(n), n);
});

test('ts-plugin: hover shows inferred JavaScript types', async () => {
  const at = locate(SERVICE, 'var items', 'end');
  const qi = await server.request<QuickInfo>('quickinfo', { file: file('app/service.xsjs'), line: at.line, offset: at.offset - 1 });
  assert.equal(qi.displayString, 'var items: number[]');
});

test('ts-plugin: go to definition within the file', async () => {
  const at = locate(SERVICE, 'greetLocal("x")', 'start');
  const defs = await server.request<Definition[]>('definition', { file: file('app/service.xsjs'), line: at.line, offset: at.offset + 1 });
  assert.equal(defs.length, 1);
  assert.equal(path.normalize(defs[0].file), path.normalize(file('app/service.xsjs')));
  assert.equal(defs[0].start.line, 5);
});

test('ts-plugin: one scope per file, no duplicate identifiers across files (R2)', async () => {
  const withPlugin = await server.request<Diagnostic[]>('semanticDiagnosticsSync', { file: file('app/other.xsjs') });
  assert.deepEqual(withPlugin.map((d) => d.code), []);
  // A library's top-level names are not globals of another file.
  const top = await server.request<CompletionInfo>('completionInfo', { file: file('app/service.xsjs'), line: 2, offset: 1 });
  assert.ok(!top.entries.some((e) => e.name === 'greet'), 'greet of greet.xsjslib must not leak');
});

test('ts-plugin: without the plugin, tsserver checks .xsjs as TypeScript and shares one scope', async () => {
  const diags = await bare.request<Diagnostic[]>('semanticDiagnosticsSync', { file: file('app/service.xsjs') });
  // TypeScript rules on a JavaScript file: the redeclared `items` (2403) and `$` (2581 / 2304)
  assert.ok(diags.length > 0, 'bare tsserver reports TypeScript errors');
  const top = await bare.request<CompletionInfo>('completionInfo', { file: file('app/service.xsjs'), line: 2, offset: 1 });
  assert.ok(top.entries.some((e) => e.name === 'greet'), 'scripts share one global scope');
  assert.ok(top.entries.some((e) => e.name === 'document'), 'DOM globals');
});

test('ts-plugin: syntax errors are reported', async () => {
  const text = 'var x = ;\nfunction (a) {}\n';
  server.open(file('app/broken.xsjs'), text, ws);
  const diags = await server.request<Diagnostic[]>('syntacticDiagnosticsSync', { file: file('app/broken.xsjs') });
  assert.ok(diags.length >= 2, JSON.stringify(diags.map((d) => d.text)));
});

test('ts-plugin: strict-mode-only errors are dropped for @sap/xsjs-only targets (spec §3.1)', async () => {
  const sloppy = '// @ts-check\nvar a = 010;\nwith (Math) { a = PI; }\n';
  // `// @ts-check` counts only before the first statement
  const strict = '// @ts-check\n"use strict";\nvar a = 010;\nwith (Math) { a = PI; }\n';
  server.open(file('app/sloppy.xsjs'), sloppy, ws);
  server.open(file('app/strict.xsjs'), strict, ws);
  const codes = async (rel: string): Promise<number[]> => {
    const syn = await server.request<Diagnostic[]>('syntacticDiagnosticsSync', { file: file(rel) });
    const sem = await server.request<Diagnostic[]>('semanticDiagnosticsSync', { file: file(rel) });
    return [...syn, ...sem].map((d) => d.code).filter((c) => STRICT_MODE_ONLY_CODES.has(c)).sort();
  };

  assert.deepEqual(await codes('app/sloppy.xsjs'), [1101, 1121], 'every platform keeps them');
  server.notify('configurePlugin', { pluginName: 'sap-hana-xsjs-ts-plugin', configuration: { enabled: true, targetPlatforms: ['hdi'], dialect: 'xsjs' } });
  assert.deepEqual(await codes('app/sloppy.xsjs'), [], 'hdi alone drops them');
  assert.deepEqual(await codes('app/strict.xsjs'), [1101, 1121], "'use strict' keeps them");
  server.notify('configurePlugin', { pluginName: 'sap-hana-xsjs-ts-plugin', configuration: { enabled: true, targetPlatforms: ['xsc', 'hdi', 'cloud'], dialect: 'xsjs' } });
  assert.deepEqual(await codes('app/sloppy.xsjs'), [1101, 1121]);
});

test('ts-plugin: hanasql.xsjs.languageService off gives no results for XSJS files', async () => {
  server.notify('configurePlugin', { pluginName: 'sap-hana-xsjs-ts-plugin', configuration: { enabled: false, targetPlatforms: ['xsc', 'hdi', 'cloud'], dialect: 'xsjs' } });
  const at = locate(SERVICE, 'items.');
  const info = await server.request<CompletionInfo>('completionInfo', { file: file('app/service.xsjs'), ...at });
  assert.deepEqual(info.entries, []);
  const diags = await server.request<Diagnostic[]>('syntacticDiagnosticsSync', { file: file('app/broken.xsjs') });
  assert.deepEqual(diags, []);
  server.notify('configurePlugin', { pluginName: 'sap-hana-xsjs-ts-plugin', configuration: { enabled: true, targetPlatforms: ['xsc', 'hdi', 'cloud'], dialect: 'xsjs' } });
  const again = await server.request<CompletionInfo>('completionInfo', { file: file('app/service.xsjs'), ...at });
  assert.ok(again.entries.some((e) => e.name === 'map'));
});

test('ts-plugin: a jsconfig.json include brings closed .xsjs files into the project', async () => {
  const dir = makeWorkspace({
    'jsconfig.json': JSON.stringify({ compilerOptions: { checkJs: false }, include: ['**/*.xsjs', '**/*.xsjslib'] }),
    'lib/util.xsjslib': 'function helper() { return 1; }\n',
    'main.xsjs': 'var v = 1;\n',
  });
  const s = new TsServer({ plugin: true });
  try {
    await s.configureLikeVsCode();
    s.open(path.join(dir, 'main.xsjs'), 'var v = 1;\n', dir);
    // the plugin reloads the configured project once after adding the extensions
    let names: string[] = [];
    for (let i = 0; i < 20; i++) {
      const info = await s.request<{ configFileName: string; fileNames?: string[] }>('projectInfo', {
        file: path.join(dir, 'main.xsjs'), needFileNameList: true,
      });
      names = (info.fileNames ?? []).map((f) => path.basename(f));
      if (names.includes('util.xsjslib')) {
        assert.equal(path.basename(info.configFileName), 'jsconfig.json');
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(names.includes('util.xsjslib'), names.join(', '));
    assert.ok(names.includes('xsjs.d.ts'), 'declaration file');
  } finally {
    s.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ts-plugin: projects without XSJS files are left alone', async () => {
  const dir = makeWorkspace({ 'index.js': 'var a = [1];\na.\n' });
  const s = new TsServer({ plugin: true });
  try {
    await s.configureLikeVsCode();
    s.open(path.join(dir, 'index.js'), 'var a = [1];\na.\n', dir);
    const top = await s.request<CompletionInfo>('completionInfo', { file: path.join(dir, 'index.js'), line: 2, offset: 1 });
    const names = new Set(top.entries.map((e) => e.name));
    assert.ok(names.has('document'), 'DOM stays for plain JavaScript');
    assert.ok(!names.has('$'), 'no xsjs.d.ts');
  } finally {
    s.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const TSCONFIG = JSON.stringify({ files: ['main.ts'] });
const PROJECT_P = { 'p/tsconfig.json': TSCONFIG, 'p/main.ts': 'export const x: number = 1;\n' };
const PROJECT_Q = { 'q/tsconfig.json': TSCONFIG, 'q/main.ts': 'export const y: number = 1;\n' };

// Each step closes the file before it, so tsserver closes the project that no open file needs any more.
// VS Code kills tsserver when `updateOpen` fails, and counts a crash (spec §4.2).
for (const [name, files, steps] of [
  ['a JavaScript file without a project', { 'loose.js': 'var a = 1;\n', ...PROJECT_P }, ['loose.js', 'p/main.ts']],
  ['a tsconfig.json project', { ...PROJECT_P, ...PROJECT_Q }, ['p/main.ts', 'q/main.ts', 'p/main.ts']],
  ['an XSJS file without a project', { 'service.xsjs': 'var a = $.request;\n', ...PROJECT_P }, ['service.xsjs', 'p/main.ts']],
  [
    'a jsconfig.json project with XSJS files',
    { 'x/jsconfig.json': JSON.stringify({ include: ['*.xsjs'] }), 'x/service.xsjs': 'var a = $.request;\n', ...PROJECT_P },
    ['x/service.xsjs', 'p/main.ts', 'x/service.xsjs'],
  ],
] as [string, Record<string, string>, string[]][]) {
  test(`ts-plugin: tsserver can close ${name}`, async () => {
    const dir = makeWorkspace(files);
    const s = new TsServer({ plugin: true });
    try {
      await s.configureLikeVsCode();
      let previous: string | undefined;
      for (const rel of steps) {
        const current = path.join(dir, rel);
        await s.request('updateOpen', {
          changedFiles: [],
          closedFiles: previous ? [previous] : [],
          openFiles: [{ file: current, fileContent: files[rel], projectRootPath: dir }],
        });
        assert.deepEqual(await s.request('semanticDiagnosticsSync', { file: current }), [], rel);
        previous = current;
      }
    } finally {
      s.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('ts-plugin: works from the VSIX layout (node_modules copy, extension resources)', async () => {
  // vsce copies the linked package into node_modules/<name>/; the plugin finds resources/xsjs.d.ts above it
  const ext = makeWorkspace({});
  const pkg = path.join(ext, 'node_modules', 'sap-hana-xsjs-ts-plugin');
  fs.cpSync(path.join(REPO_ROOT, 'ts-plugin', 'dist'), path.join(pkg, 'dist'), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, 'ts-plugin', 'package.json'), path.join(pkg, 'package.json'));
  fs.mkdirSync(path.join(ext, 'resources'));
  fs.copyFileSync(path.join(REPO_ROOT, 'resources', 'xsjs.d.ts'), path.join(ext, 'resources', 'xsjs.d.ts'));
  const text = 'var c = $.hdb.getConnection();\nc.\n';
  const dir = makeWorkspace({ 'a.xsjs': text });
  const s = new TsServer({ plugin: true, probeLocation: ext });
  try {
    await s.configureLikeVsCode();
    s.open(path.join(dir, 'a.xsjs'), text, dir);
    const info = await s.request<CompletionInfo>('completionInfo', { file: path.join(dir, 'a.xsjs'), line: 2, offset: 3 });
    const names = info.entries.map((e) => e.name);
    for (const n of ['executeQuery', 'commit', 'close']) assert.ok(names.includes(n), n);
  } finally {
    s.close();
    fs.rmSync(ext, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('js-view: identity until a transform is defined, same length', () => {
  const src = 'var a = 1;\r\ncatch_me();\n';
  const view = toJavaScriptView(src, 'xsjs');
  assert.equal(view.text, src);
  assert.deepEqual(view.edits, []);
  assert.ok(isXsjsFileName('/a/b.XSJS') && isXsjsFileName('c.xsjslib'));
  assert.ok(!isXsjsFileName('c.js') && !isXsjsFileName('c.xsjsx') && !isXsjsFileName('a.xsjs.bak'));
});

test('js-view: use strict directive detection', () => {
  assert.ok(hasUseStrictDirective("'use strict';\nvar a;"));
  assert.ok(hasUseStrictDirective('// header\n/* c */\n"other";\n"use strict"\nvar a;'));
  assert.ok(!hasUseStrictDirective('var a = "use strict";'));
  assert.ok(!hasUseStrictDirective('f();\n"use strict";'));
  assert.ok(!hasUseStrictDirective('"use  strict";'));
  assert.ok(!hasUseStrictDirective(''));
});

test('ts-plugin rules: config, lib per dialect, strict-mode filter', () => {
  const every = ['xsc', 'hdi', 'cloud'];
  assert.deepEqual(readConfig(undefined), { enabled: true, targetPlatforms: every, dialect: 'auto' });
  assert.deepEqual(readConfig({ enabled: false, targetPlatforms: ['cloud', 'hdi'], dialect: 'async-xsjs', extra: 1 }), {
    enabled: false, targetPlatforms: ['hdi', 'cloud'], dialect: 'async-xsjs',
  });
  assert.deepEqual(readConfig({ targetPlatforms: ['xsa', 'xsc'] }).targetPlatforms, ['xsc', 'hdi'], 'xsa is read as hdi');
  // Negative: a wrong type, an empty list, unknown values and the former single value all mean every platform
  assert.deepEqual(readConfig({ enabled: 'no', dialect: 'other' }), { enabled: true, targetPlatforms: every, dialect: 'auto' });
  for (const targetPlatforms of ['hdi', [], ['onprem'], [3]]) {
    assert.deepEqual(readConfig({ targetPlatforms }).targetPlatforms, every, JSON.stringify(targetPlatforms));
  }
  assert.deepEqual(readConfig({ targetPlatform: 'hdi' }).targetPlatforms, every);
  assert.deepEqual(libFor('xsjs'), ['lib.es2018.d.ts']);
  assert.deepEqual(libFor('async-xsjs'), ['lib.es2023.d.ts']);
  const cfg = (...targetPlatforms: string[]) => ({ enabled: true, targetPlatforms, dialect: 'auto' as const });
  assert.ok(dropsStrictModeErrors(cfg('hdi'), 'with (a) {}', 'xsjs'));
  assert.ok(dropsStrictModeErrors(cfg('cloud'), 'with (a) {}', 'xsjs'));
  assert.ok(dropsStrictModeErrors(cfg('hdi', 'cloud'), 'with (a) {}', 'xsjs'), 'no xsc in a mixed set');
  assert.ok(!dropsStrictModeErrors(cfg('xsc', 'hdi', 'cloud'), 'with (a) {}', 'xsjs'));
  assert.ok(!dropsStrictModeErrors(cfg('xsc'), 'with (a) {}', 'xsjs'));
  assert.ok(!dropsStrictModeErrors(cfg('xsc', 'hdi'), 'with (a) {}', 'xsjs'), 'a migration set keeps them');
  assert.ok(!dropsStrictModeErrors(cfg('hdi'), "'use strict'; with (a) {}", 'xsjs'));
  assert.ok(!dropsStrictModeErrors(cfg('hdi'), 'with (a) {}', 'async-xsjs'));
});

test('ts-plugin rules: every strict-mode-only code is a TypeScript strict-mode message', () => {
  const ts = fs.readFileSync(path.join(REPO_ROOT, 'node_modules', 'typescript-6', 'lib', 'typescript.js'), 'utf8');
  const strictMessages = new Set(
    [...ts.matchAll(/(\w+): diag\((\d+),/g)].filter((m) => /strict_mode/i.test(m[1])).map((m) => Number(m[2])),
  );
  const octal = new Set([1121, 1487, 1489]); // legal in sloppy mode, reported by TypeScript for any JavaScript
  for (const code of STRICT_MODE_ONLY_CODES) {
    assert.ok(strictMessages.has(code) || octal.has(code), `${code} is not a strict-mode message`);
  }
  for (const classOnly of [1210, 1213, 1251]) assert.ok(!STRICT_MODE_ONLY_CODES.has(classOnly));
});
