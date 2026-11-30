/**
 * XSJS dialects: the conditional catch view (V1), dialect resolution, `HANA-SYN-035`,
 * `HANA-MIG-021`, `HANA-MIG-022`, and both TypeScript backends on dialect files.
 * Spec: docs/specs/diagnostics/xsjs-language-service.md §2, §7.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeXsjs } from '../src/analyzer/xsjs';
import type { AnalyzerDiagnostic } from '../src/analyzer/types';
import { findConditionalCatches, findModuleSyntax, scanJsTokens, toJavaScriptView } from '../src/xsjs/js-view';
import { dependsOnAsyncXsjs, readDialectSetting, resolveDialect } from '../src/ts-plugin/dialect';
import { mapXsjsFile } from '../src/ts-plugin/mapper';
import { REPO_ROOT } from './helpers/conformance';
import { TsServer, locate, makeWorkspace } from './helpers/tsserver';

const analyze = (text: string, options: Record<string, unknown> = {}): AnalyzerDiagnostic[] =>
  analyzeXsjs({ text, languageId: 'xsjs', options });
const ids = (ds: readonly AnalyzerDiagnostic[]): string[] => ds.map((d) => d.ruleId);

function applyFix(text: string, d: AnalyzerDiagnostic): string {
  const edits = [...d.fixes[0].edits].sort((a, b) => b.start - a.start);
  let out = text;
  for (const e of edits) out = out.slice(0, e.start) + e.newText + out.slice(e.end);
  return out;
}

// --- scanner and view -------------------------------------------------------------------------

test('scan: regex versus division, templates with nested braces', () => {
  const toks = (s: string) => scanJsTokens(s).map((t) => t.text);
  assert.deepEqual(toks('a = b / c / d;'), ['a', '=', 'b', '/', 'c', '/', 'd', ';']);
  assert.deepEqual(toks('x = /ab+c/gi.test(s);'), ['x', '=', '/ab+c/gi', '.', 'test', '(', 's', ')', ';']);
  assert.deepEqual(toks('return /[/]/;'), ['return', '/[/]/', ';']);
  assert.deepEqual(toks('`a${ {b: `c${d}`}.b }e` + 1'), ['`a${', '{', 'b', ':', '`c${', 'd', '}`', '}', '.', 'b', '}e`', '+', '1']);
  assert.deepEqual(toks('s = "/*"; // c\n/* d */ t'), ['s', '=', '"/*"', ';', 't']);
});

test('view V1: the guard becomes spaces, offsets and line breaks stay', () => {
  const src = 'try { f(); } catch (err if err.code === (404) &&\n  isMine(err)) { g(err); }\n';
  const view = toJavaScriptView(src, 'xsjs');
  assert.equal(view.text.length, src.length);
  const start = src.indexOf('if');
  const end = src.indexOf('isMine(err)') + 'isMine(err)'.length;
  assert.deepEqual(view.edits, [{ start, end }]);
  const expected = src.slice(0, start) + src.slice(start, end).replace(/[^\n]/g, ' ') + src.slice(end);
  assert.equal(view.text, expected);
  assert.ok(view.text.includes('catch (err ') && view.text.includes(') { g(err); }'));
  assert.equal(view.text.split('\n').length, src.split('\n').length);
});

test('view V1: strings, comments and regexes inside the guard', () => {
  const src = 'try {} catch (e if e.msg === ")" /* ) */ || /\\)/.test(e.msg)) {}';
  const view = toJavaScriptView(src, 'xsjs');
  assert.ok(view.text.startsWith('try {} catch (e '));
  assert.ok(view.text.endsWith(') {}'));
  assert.equal(view.text.trim().replace(/\s+/g, ' '), 'try {} catch (e ) {}');
});

test('view V1: untouched for plain catch, async-xsjs, strings, and unbalanced input', () => {
  for (const src of [
    'try {} catch (e) { if (e) {} }',
    'var s = "catch (e if x)";',
    '// catch (e if x)\n',
    'try {} catch (e if (x) {}', // unbalanced: the syntax error stays visible
  ]) {
    assert.deepEqual(toJavaScriptView(src, 'xsjs'), { text: src, edits: [] }, src);
  }
  const guarded = 'try {} catch (e if x) {}';
  assert.deepEqual(toJavaScriptView(guarded, 'async-xsjs'), { text: guarded, edits: [] });
});

test('view V1: catch chains', () => {
  const src = 'try {} catch (e if a) { x(); } catch (e if b) { y(); } catch (e) {}';
  const found = findConditionalCatches(src);
  assert.equal(found.length, 2);
  assert.deepEqual(found.map((c) => [c.followedByCatch, c.afterCatch]), [[true, false], [true, true]]);
});

test('module syntax: top-level import / export only', () => {
  const kw = (s: string) => findModuleSyntax(s).map((m) => m.keyword);
  assert.deepEqual(kw('export default { a };'), ['export']);
  assert.deepEqual(kw('import x from "y";\nvar a = 1;\nexport function f() {}'), ['import', 'export']);
  assert.deepEqual(kw('var m = import("x"); var u = import.meta; obj.export = 1; function f() { var export_ = 1; }'), []);
  assert.deepEqual(kw('var s = "export default";'), []);
});

// --- dialect resolution -----------------------------------------------------------------------

test('dialect: setting, nearest package.json, no path', () => {
  const root = path.resolve('/w');
  const files: Record<string, string> = {
    [path.join(root, 'app', 'package.json')]: JSON.stringify({ dependencies: { '@sap/async-xsjs': '^3' } }),
    [path.join(root, 'app', 'sub', 'package.json')]: JSON.stringify({ dependencies: { express: '^4' } }),
  };
  const read = (f: string) => files[f];
  const at = (rel: string, setting = 'auto' as const) => resolveDialect(path.join(root, rel), setting, read, new Map());
  assert.equal(at('app/lib/a.xsjslib'), 'async-xsjs');
  assert.equal(at('app/sub/b.xsjs'), 'xsjs', 'nearest package.json wins');
  assert.equal(at('other/c.xsjs'), 'xsjs', 'no package.json');
  assert.equal(resolveDialect(path.join(root, 'other/c.xsjs'), 'async-xsjs', read, new Map()), 'async-xsjs');
  assert.equal(resolveDialect('Untitled-1', 'auto', read, new Map()), 'xsjs');
  assert.equal(readDialectSetting('async-xsjs'), 'async-xsjs');
  assert.equal(readDialectSetting('nope'), 'auto');
  assert.ok(!dependsOnAsyncXsjs({ devDependencies: { '@sap/async-xsjs': '1' } }));
});

// --- analyzer rules ---------------------------------------------------------------------------

test('HANA-SYN-035: ES module syntax in the xsjs dialect only', () => {
  const src = 'function f() {}\nexport default { f };\n';
  const d = analyze(src).filter((x) => x.ruleId === 'HANA-SYN-035');
  assert.equal(d.length, 1);
  assert.equal(d[0].severity, 'error');
  assert.equal(src.slice(d[0].start, d[0].end), 'export');
  assert.deepEqual(ids(analyze(src, { xsjsDialect: 'async-xsjs' })).filter((r) => r === 'HANA-SYN-035'), []);
  assert.deepEqual(ids(analyze(src, { syntax: false })).filter((r) => r === 'HANA-SYN-035'), []);
});

test('HANA-MIG-021: guarded catch with a QuickFix that moves the guard', () => {
  const src = 'try {\n  run();\n} catch (err if err.code === 1) {\n  handle(err);\n}\n';
  const d = analyze(src).filter((x) => x.ruleId === 'HANA-MIG-021');
  assert.equal(d.length, 1);
  assert.equal(d[0].severity, 'warning');
  assert.equal(src.slice(d[0].start, d[0].end), 'catch (err if err.code === 1)');
  assert.equal(
    applyFix(src, d[0]),
    'try {\n  run();\n} catch (err) {\n  if (!(err.code === 1)) throw err;\n  handle(err);\n}\n'
  );
  // the fixed code is plain JavaScript: no guard is left
  assert.deepEqual(findConditionalCatches(applyFix(src, d[0])), []);
});

test('HANA-SYN-030..034 run on the view: no false missing comma inside a guard', () => {
  const src = 'try { a(); } catch (failure if failure.code === 259) { b(); }';
  assert.deepEqual(ids(analyze(src)).filter((r) => r.startsWith('HANA-SYN')), []);
  // async-xsjs has no guard syntax, so the scanner still sees it
  assert.ok(ids(analyze(src, { xsjsDialect: 'async-xsjs' })).some((r) => r.startsWith('HANA-SYN-03')));
});

test('HANA-MIG-021: one-line block, catch chains, target xsc, async-xsjs', () => {
  const oneLine = 'try { a(); } catch (e if e.x) { b(); }';
  const [d] = analyze(oneLine).filter((x) => x.ruleId === 'HANA-MIG-021');
  assert.equal(applyFix(oneLine, d), 'try { a(); } catch (e) {\n  if (!(e.x)) throw e; b(); }');

  const chain = 'try {} catch (e if a) {} catch (e if b) {}';
  const chained = analyze(chain).filter((x) => x.ruleId === 'HANA-MIG-021');
  assert.equal(chained.length, 2);
  assert.ok(chained.every((x) => x.fixes.length === 0 && /Merge them/.test(x.message)));

  assert.deepEqual(ids(analyze(oneLine, { targetPlatforms: ['xsc'] })).filter((r) => r === 'HANA-MIG-021'), []);
  assert.deepEqual(ids(analyze(oneLine, { migration: false })).filter((r) => r === 'HANA-MIG-021'), []);
  assert.deepEqual(ids(analyze(oneLine, { xsjsDialect: 'async-xsjs' })).filter((r) => r === 'HANA-MIG-021'), []);
});

test('HANA-MIG-022: instanceof on built-in types, with QuickFixes for Array and String', () => {
  const src = 'if (list instanceof Array) {}\nvar ok = req.body.name instanceof String;\nvar r = v instanceof RegExp;\n';
  const d = analyze(src).filter((x) => x.ruleId === 'HANA-MIG-022');
  assert.deepEqual(d.map((x) => src.slice(x.start, x.end)), ['instanceof Array', 'instanceof String', 'instanceof RegExp']);
  assert.ok(d.every((x) => x.severity === 'information'));
  assert.equal(applyFix(src, d[0]).split('\n')[0], 'if (Array.isArray(list)) {}');
  assert.equal(applyFix(src, d[1]).split('\n')[1], "var ok = typeof req.body.name === 'string';");
  assert.equal(d[2].fixes.length, 0, 'no fix named for RegExp');

  for (const neg of ['x instanceof MyArray', 'x instanceof Array.Sub', 'var s = "a instanceof Array";']) {
    assert.deepEqual(ids(analyze(neg)).filter((r) => r === 'HANA-MIG-022'), [], neg);
  }
  const unary = analyze('if (!typeof a instanceof Array) {}').filter((x) => x.ruleId === 'HANA-MIG-022');
  assert.equal(unary.length, 1);
  assert.equal(unary[0].fixes.length, 0, 'operand inside a unary expression: no fix');
  assert.deepEqual(ids(analyze('a instanceof Array', { targetPlatforms: ['xsc'] })).filter((r) => r === 'HANA-MIG-022'), []);
});

// --- backends ---------------------------------------------------------------------------------

const GUARDED = 'function run() { return 1; }\ntry {\n  run();\n} catch (err if err.code === 404) {\n  var later = err.nope;\n}\nvar y = ;\n';

test('ts6 plugin: the conditional catch parses, later errors keep their positions', async () => {
  const ws = makeWorkspace({ 'a.xsjs': GUARDED });
  const file = path.join(ws, 'a.xsjs');
  const withPlugin = new TsServer({ plugin: true });
  const bare = new TsServer({ plugin: false });
  try {
    for (const s of [withPlugin, bare]) {
      await s.configureLikeVsCode();
      s.open(file, GUARDED, ws);
    }
    const diags = await withPlugin.request<{ code: number; start: { line: number; offset: number } }[]>('syntacticDiagnosticsSync', { file });
    const y = locate(GUARDED, 'var y = ;', 'start');
    assert.deepEqual(diags.map((d) => [d.code, d.start.line, d.start.offset]), [[1109, y.line, y.offset + 8]]);
    const bareDiags = await bare.request<{ code: number }[]>('syntacticDiagnosticsSync', { file });
    assert.ok(bareDiags.length > 1, 'without the view the guard is a syntax error');
  } finally {
    withPlugin.close();
    bare.close();
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('ts6 plugin: an async-xsjs project gets ES2023 built-ins and keeps module syntax', async () => {
  const text = 'var a = [1, 2];\na.\n';
  const moduleText = 'var b = 1;\nexport default { b };\n';
  const ws = makeWorkspace({
    'app/package.json': JSON.stringify({ dependencies: { '@sap/async-xsjs': '^3.0.0' } }),
    'app/lib.xsjslib': text,
    'app/mod.xsjslib': moduleText,
    'legacy/old.xsjs': text,
  });
  const s = new TsServer({ plugin: true });
  try {
    await s.configureLikeVsCode();
    const asyncFile = path.join(ws, 'app', 'lib.xsjslib');
    const legacyFile = path.join(ws, 'legacy', 'old.xsjs');
    s.open(asyncFile, text, path.join(ws, 'app'));
    s.open(legacyFile, text, path.join(ws, 'legacy'));
    const members = async (f: string) =>
      (await s.request<{ entries: { name: string }[] }>('completionInfo', { file: f, line: 2, offset: 3 })).entries.map((e) => e.name);
    assert.ok((await members(asyncFile)).includes('findLast'), 'ES2023 for async-xsjs');
    assert.ok(!(await members(legacyFile)).includes('findLast'), 'ES2018 for xsjs');
    const modFile = path.join(ws, 'app', 'mod.xsjslib');
    s.open(modFile, moduleText, path.join(ws, 'app'));
    assert.deepEqual(await s.request<unknown[]>('syntacticDiagnosticsSync', { file: modFile }), []);
    assert.deepEqual(await s.request<unknown[]>('semanticDiagnosticsSync', { file: modFile }), []);
  } finally {
    s.close();
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('ts7 mapper: blanked ranges stay unmapped, the rest is verbatim', () => {
  const src = 'try {} catch (e if e.x) { e.y; }';
  const out = mapXsjsFile(src, 'xsjs', undefined);
  const ifStart = src.indexOf('if');
  const exprEnd = src.indexOf('e.x') + 3;
  assert.deepEqual(out.mappings, [[0, ifStart, 0, ifStart, 0], [exprEnd, src.length - exprEnd, exprEnd, src.length - exprEnd, 0]]);
  for (const [v, len, o] of out.mappings) assert.equal(out.text.slice(v, v + len), src.slice(o, o + len));
});

test('tsc 7.1: the conditional catch passes through the mapper', () => {
  const dir = makeWorkspace({ 'app/a.xsjs': GUARDED });
  const pkg = path.join(dir, 'node_modules', 'sap-hana-xsjs-ts-plugin');
  fs.cpSync(path.join(REPO_ROOT, 'ts-plugin', 'dist'), path.join(pkg, 'dist'), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, 'ts-plugin', 'package.json'), path.join(pkg, 'package.json'));
  fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { allowJs: true, checkJs: true, noEmit: true, lib: ['es2018'], types: [] },
    include: ['app/**/*.xsjs'],
    contentMappers: [{ package: 'sap-hana-xsjs-ts-plugin', extensions: ['.xsjs', '.xsjslib'] }],
  }));
  try {
    const tsc = path.join(REPO_ROOT, 'node_modules', 'typescript-7.1', 'bin', 'tsc');
    const r = spawnSync(process.execPath, [tsc, '-p', dir, '--runExternalCode', '--pretty', 'false'], { encoding: 'utf8' });
    const errors = `${r.stdout}${r.stderr}`.split(/\r?\n/).filter((l) => /error TS/.test(l)).map((l) => /\((\d+),(\d+)\): error (TS\d+)/.exec(l)?.slice(1).join(' ') ?? l);
    const y = locate(GUARDED, 'var y = ;', 'start');
    assert.deepEqual(errors, [`${y.line} ${y.offset + 8} TS1109`]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
