/**
 * TypeScript 7 content mapper for `.xsjs` / `.xsjslib`.
 * Spec: docs/specs/diagnostics/xsjs-language-service.md §5.
 *
 * Unit tests of the mapper, a run of the mapper process over stdio, and real `tsc` runs of
 * `typescript@7.1.0-beta` (devDependency `typescript-7.1`) with a `contentMappers` project.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';
import { makeWorkspace } from './helpers/tsserver';
import {
  DIAGNOSTIC_SOURCE,
  MODULE_SUFFIX,
  frame,
  handleRequest,
  mapXsjsFile,
  readFrames,
  referencePrefix,
  respond,
  type MapperState,
} from '../src/ts-plugin/mapper';
import { resolveXsjsMode } from '../src/xsjs/mode-rules';
import { contentMapperContribution, isXsjsUriPath, mapperRuntime, withoutStrictModeErrors } from '../src/xsjs/ts7-contribution';

const TSC_71 = path.join(REPO_ROOT, 'node_modules', 'typescript-7.1', 'bin', 'tsc');
const PLUGIN_DIST = path.join(REPO_ROOT, 'ts-plugin', 'dist');
const MAPPER_SCRIPT = path.join(PLUGIN_DIST, 'ts-plugin', 'content-mapper.js');
const D_TS = path.join(REPO_ROOT, 'resources', 'xsjs.d.ts');

const freshState = (): MapperState => ({ projects: new Map(), defaultDeclarationFile: '/ext/resources/xsjs.d.ts' });

test('mapper: reference prefix, verbatim source, module suffix', () => {
  const src = 'var a = 1;\r\nvar b = "ü";\n';
  const out = mapXsjsFile(src, 'xsjs', 'C:\\ext\\resources\\xsjs.d.ts');
  const prefix = '/// <reference path="C:/ext/resources/xsjs.d.ts" />\n';
  assert.equal(out.text, prefix + src + MODULE_SUFFIX);
  assert.equal(out.extension, '.js');
  assert.deepEqual(out.mappings, [[prefix.length, src.length, 0, src.length, 0]]);
  assert.equal(out.text.slice(prefix.length, prefix.length + src.length), src, 'verbatim segment equals the source');
});

test('mapper: no declaration file, empty file', () => {
  assert.equal(referencePrefix(undefined), '');
  const out = mapXsjsFile('', 'xsjs', undefined);
  assert.equal(out.text, MODULE_SUFFIX);
  assert.deepEqual(out.mappings, []);
});

test('mapper: initialize, openProject, transform, closeProject', () => {
  const state = freshState();
  assert.deepEqual(handleRequest(state, 'initialize', { positionEncodings: ['utf-8', 'utf-16'] }), {
    positionEncoding: 'utf-16', diagnosticSource: DIAGNOSTIC_SOURCE,
  });
  assert.notEqual(DIAGNOSTIC_SOURCE.toLowerCase(), 'typescript');
  assert.deepEqual(handleRequest(state, 'openProject', {
    projectHandle: 'p1', configFileName: '', compilerOptions: {}, options: { dialect: 'async-xsjs', declarationFile: '/d/x.d.ts' },
  }), {});
  assert.deepEqual(state.projects.get('p1'), { dialect: 'async-xsjs', declarationFile: '/d/x.d.ts' });

  const own = handleRequest(state, 'transform', { fileName: '/w/a.xsjs', content: 'x;', projectHandle: 'p1' }) as { text: string };
  assert.ok(own.text.startsWith('/// <reference path="/d/x.d.ts" />'), 'project option wins');
  const fallback = handleRequest(state, 'transform', { fileName: '/w/a.xsjs', content: 'x;', projectHandle: 'nope' }) as { text: string };
  assert.ok(fallback.text.startsWith('/// <reference path="/ext/resources/xsjs.d.ts" />'), 'found declaration file');

  assert.equal(handleRequest(state, 'closeProject', { projectHandle: 'p1' }), null);
  assert.equal(state.projects.size, 0);
  assert.throws(() => handleRequest(state, 'transform', { fileName: '/w/a.xsjs' }), /content missing/);
  assert.throws(() => handleRequest(state, 'shutdown', {}), /unknown method/);
});

test('mapper: JSON-RPC responses and errors', () => {
  const state = freshState();
  assert.deepEqual(respond(state, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'closeProject', params: { projectHandle: 'x' } })), {
    jsonrpc: '2.0', id: 1, result: null,
  });
  assert.equal(respond(state, JSON.stringify({ jsonrpc: '2.0', method: 'exit' })), undefined, 'notification');
  const err = respond(state, JSON.stringify({ jsonrpc: '2.0', id: 'a', method: 'nope' })) as { error: { code: number } };
  assert.equal(err.error.code, -32601);
});

test('mapper: Content-Length framing with partial and multi-byte messages', () => {
  const a = frame({ id: 1, text: 'ä€' });
  const b = frame({ id: 2 });
  const whole = Buffer.from(a + b, 'utf8');
  const first = readFrames(whole.subarray(0, whole.length - 3));
  assert.deepEqual(first.messages.map((m) => JSON.parse(m)), [{ id: 1, text: 'ä€' }]);
  const second = readFrames(Buffer.concat([first.rest, whole.subarray(whole.length - 3)] as unknown as Uint8Array[]));
  assert.deepEqual(second.messages.map((m) => JSON.parse(m)), [{ id: 2 }]);
  assert.equal(second.rest.length, 0);
});

test('mapper process: answers initialize and transform over stdio', async () => {
  const child = spawn(process.execPath, [MAPPER_SCRIPT], { stdio: 'pipe' });
  let buffer: Buffer = Buffer.alloc(0);
  const responses: unknown[] = [];
  const done = new Promise<void>((resolve) => {
    child.stdout.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk] as unknown as Uint8Array[]);
      const { messages, rest } = readFrames(buffer);
      buffer = rest;
      responses.push(...messages.map((m) => JSON.parse(m)));
      if (responses.length === 2) resolve();
    });
  });
  child.stdin.write(frame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { positionEncodings: ['utf-8', 'utf-16'] } }));
  child.stdin.write(frame({ jsonrpc: '2.0', id: 2, method: 'transform', params: { fileName: '/a.xsjs', content: 'var a;', projectHandle: 'h' } }));
  await done;
  child.stdin.end();
  const [init, transform] = responses as [{ result: { positionEncoding: string } }, { result: { text: string; mappings: number[][] } }];
  assert.equal(init.result.positionEncoding, 'utf-16');
  assert.ok(transform.result.text.includes('var a;'));
  // run from the repository, the mapper finds resources/xsjs.d.ts three folders up
  assert.ok(transform.result.text.startsWith(`/// <reference path="${D_TS.replace(/\\/g, '/')}" />`), transform.result.text);
});

/** A project folder laid out like a VSIX: node_modules/<plugin>/ next to resources/xsjs.d.ts. */
function mapperProject(files: Record<string, string>, tsconfigExtra: Record<string, unknown> = {}): string {
  const dir = makeWorkspace(files);
  const pkg = path.join(dir, 'node_modules', 'sap-hana-xsjs-ts-plugin');
  fs.cpSync(PLUGIN_DIST, path.join(pkg, 'dist'), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, 'ts-plugin', 'package.json'), path.join(pkg, 'package.json'));
  fs.mkdirSync(path.join(dir, 'resources'));
  fs.copyFileSync(D_TS, path.join(dir, 'resources', 'xsjs.d.ts'));
  fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { allowJs: true, checkJs: true, noEmit: true, lib: ['es2018'], types: [] },
    include: ['app/**/*.xsjs', 'app/**/*.xsjslib'],
    contentMappers: [{ package: 'sap-hana-xsjs-ts-plugin', extensions: ['.xsjs', '.xsjslib'] }],
    ...tsconfigExtra,
  }));
  return dir;
}

function tsc71(dir: string, runExternalCode = true): string[] {
  const args = [TSC_71, '-p', dir, '--pretty', 'false', ...(runExternalCode ? ['--runExternalCode'] : [])];
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
  return `${r.stdout}${r.stderr}`.split(/\r?\n/).filter((l) => /error TS\d+/.test(l)).map((l) => {
    const m = /([^/\\]+)\((\d+),(\d+)\): error (TS\d+)/.exec(l);
    return m ? `${m[1]}(${m[2]},${m[3]}) ${m[4]}` : (/error (TS\d+)/.exec(l)?.[1] ?? l);
  });
}

test('tsc 7.1: syntax errors map back to the .xsjs position', () => {
  const dir = mapperProject({ 'app/a.xsjs': 'var ok = 1;\nvar y = ;\n' });
  try {
    assert.deepEqual(tsc71(dir), ['a.xsjs(2,9) TS1109']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('tsc 7.1: $ is typed from xsjs.d.ts and files keep their own scope', () => {
  const dir = mapperProject({
    'app/a.xsjs': 'let shared = 1;\nvar conn = $.hdb.getConnection();\nconn.nope();\nvar n = [1, 2].map(function (x) { return x * 2; });\n',
    'app/b.xsjslib': 'let shared = "b";\nfunction helper() { return shared.toUpperCase(); }\n',
  });
  try {
    // only the real error: no redeclared `shared` (R2), and Connection comes from the declarations (R4)
    assert.deepEqual(tsc71(dir), ['a.xsjs(3,6) TS2339']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('tsc 7.1: the mapper option declarationFile is used', () => {
  const dir = mapperProject({ 'app/a.xsjs': 'var c = $.hdb.getConnection();\nc.commit();\n' });
  try {
    // move the declarations away from where the mapper would look, and name them in the options
    const moved = path.join(dir, 'types', 'xsjs.d.ts');
    fs.mkdirSync(path.dirname(moved));
    fs.renameSync(path.join(dir, 'resources', 'xsjs.d.ts'), moved);
    // TS2592: cannot find name '$' (TypeScript suggests jQuery types)
    assert.deepEqual(tsc71(dir), ['a.xsjs(1,9) TS2592'], 'without the declarations, $ is unknown');
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'tsconfig.json'), 'utf8'));
    cfg.contentMappers[0].options = { declarationFile: moved };
    fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify(cfg));
    assert.deepEqual(tsc71(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('tsc 7.1: without --runExternalCode the mapper does not run', () => {
  const dir = mapperProject({ 'app/a.xsjs': 'var y = ;\n' });
  try {
    const errors = tsc71(dir, false);
    assert.ok(errors.includes('TS18068') || errors.some((e) => e.endsWith('TS18068')), errors.join(', '));
    assert.ok(!errors.some((e) => e.startsWith('a.xsjs')), 'the file is not checked');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ts7 mapper runtime: the host when it is Node.js, else node from PATH (§5.4 step 2)', () => {
  const desktop = { execPath: '/vscode/Code', electron: '39.2.0', runAsNode: undefined };
  assert.deepEqual(mapperRuntime(desktop), { command: 'node', needsPathNode: true }, 'desktop extension host: an Electron utility process');
  assert.deepEqual(mapperRuntime({ ...desktop, runAsNode: '1' }), { command: '/vscode/Code', needsPathNode: false });
  const server = { execPath: '/srv/vscode-server/node', electron: undefined, runAsNode: undefined };
  assert.deepEqual(mapperRuntime(server), { command: '/srv/vscode-server/node', needsPathNode: false }, 'VS Code Server runs on Node.js');
});

test('ts7 mode: no Node.js for the mapper falls back to our providers (§6.1)', () => {
  const ts7 = {
    languageService: 'auto', builtinTypeScript: true, ts7Extension: true, useTsgo: true, trusted: true, contentMappers: true, mapperRuntime: true,
  };
  assert.equal(resolveXsjsMode(ts7), 'ts7');
  assert.equal(resolveXsjsMode({ ...ts7, mapperRuntime: false }), 'fallback');
  assert.equal(resolveXsjsMode({ ...ts7, useTsgo: false, mapperRuntime: false }), 'ts6', 'the check matters only under TypeScript 7');
});

test('ts7 contribution: mapper process, declarations, exec per host', () => {
  const ext = path.join('/x', 'ext');
  const config = { enabled: true, targetPlatforms: ['xsc', 'hdi', 'cloud'], dialect: 'auto' as const };
  const asNode = contentMapperContribution({ extensionPath: ext, config, command: '/vscode/Code' });
  const pkg = path.join(ext, 'node_modules', 'sap-hana-xsjs-ts-plugin');
  assert.deepEqual(asNode, {
    extensions: ['.xsjs', '.xsjslib'],
    inferredProjectContribution: {
      options: { dialect: 'auto', declarationFile: path.join(ext, 'resources', 'xsjs.d.ts') },
      manifest: {
        name: 'sap-hana-xsjs-ts-plugin', version: '1.0.0',
        exec: ['/vscode/Code', path.join(pkg, 'dist', 'ts-plugin', 'content-mapper.js')],
        cwd: pkg, compilerOptions: [],
      },
    },
  });
  const viaPath = contentMapperContribution({ extensionPath: ext, config, command: 'node' });
  assert.equal(viaPath.inferredProjectContribution.manifest.exec[0], 'node');
  // the TypeScript 7 extension rejects extensions that end in a built-in one
  for (const e of asNode.extensions) assert.ok(!/\.(?:[cm]?[jt]s|[jt]sx|json)$/i.test(e), e);
});

test('ts7 contribution: the package manifest starts the shipped mapper', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'ts-plugin', 'package.json'), 'utf8')) as {
    typescript: { contentMapper: { exec: string[] } };
  };
  const [cmd, script] = manifest.typescript.contentMapper.exec;
  assert.equal(cmd, 'node');
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'ts-plugin', script)), script);
});

test('ts7 diagnostics middleware: strict-mode codes dropped, others kept', () => {
  const report = { kind: 'full', items: [{ code: 1101 }, { code: 2339 }, { code: 1121 }, { code: 'x' }] };
  assert.deepEqual(withoutStrictModeErrors(report), { kind: 'full', items: [{ code: 2339 }, { code: 'x' }] });
  const clean = { kind: 'full', items: [{ code: 2339 }] };
  assert.equal(withoutStrictModeErrors(clean), clean, 'unchanged object when nothing is dropped');
  const unchanged = { kind: 'unchanged', resultId: '1' };
  assert.equal(withoutStrictModeErrors(unchanged), unchanged);
  assert.equal(withoutStrictModeErrors(null), null);
  assert.ok(isXsjsUriPath('/a/B.XSJS') && isXsjsUriPath('/a/b.xsjslib'));
  assert.ok(!isXsjsUriPath('/a/b.js') && !isXsjsUriPath('/a/b.xsjs.js'));
});
