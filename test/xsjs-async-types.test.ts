/**
 * Promise results for the `async-xsjs` dialect: the `async` field of xsjs-api.json,
 * `resources/async-xsjs.d.ts`, and the choice of declaration file in both TypeScript backends.
 * Spec: docs/specs/diagnostics/xsjs-language-service.md §7.2.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ASYNC_DECLARATION_FILE, declarationsFor, handleRequest, type MapperState } from '../src/ts-plugin/mapper';
import { REPO_ROOT } from './helpers/conformance';
import { TsServer, locate, makeWorkspace } from './helpers/tsserver';

interface CatalogMethod {
  name: string;
  async?: string;
}
interface Catalog {
  asyncSource?: string;
  entries: Record<string, { methods?: CatalogMethod[]; members?: CatalogMethod[] }>;
}

const CATALOG = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs', 'specs', 'catalogs', 'xsjs-api.json'), 'utf8')) as Catalog;
const generator = require(path.join(REPO_ROOT, 'scripts', 'build-xsjs-dts.js')) as {
  buildDts(catalog: unknown, options?: { dialect?: string }): string;
};
const SYNC_DTS = path.join(REPO_ROOT, 'resources', 'xsjs.d.ts');
const ASYNC_DTS = path.join(REPO_ROOT, 'resources', ASYNC_DECLARATION_FILE);

/** Code that is right in `async-xsjs` only where it awaits: line 2 uses a Promise as a connection. */
const CODE = [
  '// @ts-check',
  'var conn = $.hdb.getConnection();',
  'conn.executeQuery("SELECT 1 FROM DUMMY");',
  'async function count() {',
  '  var c = await $.hdb.getConnection();',
  '  var rows = await c.executeQuery("SELECT 1 FROM DUMMY");',
  '  var call = await c.loadProcedure("S", "P");',
  '  var result = await call(1);',
  '  await c.commit();',
  '  return rows.length + Object.keys(result).length;',
  '}',
  '',
].join('\n');
const ASYNC_PACKAGE = JSON.stringify({ dependencies: { '@sap/async-xsjs': '^3.0.0' } });

test('catalog: async shapes from the @sap/async-xsjs docs', () => {
  const find = (owner: string, name: string) =>
    [...(CATALOG.entries[owner]?.methods ?? []), ...(CATALOG.entries[owner]?.members ?? [])].filter((m) => m.name === name);
  assert.ok(CATALOG.asyncSource?.includes('@sap/async-xsjs@3.0.8'));
  for (const [owner, name] of [['$.hdb', 'getConnection'], ['$.hdb.Connection', 'executeQuery'], ['$.db.Connection', 'commit'], ['$', 'import']]) {
    const ms = find(owner, name);
    assert.ok(ms.length > 0 && ms.every((m) => m.async === 'promise'), `${owner}.${name}`);
  }
  assert.equal(find('$.hdb.Connection', 'loadProcedure')[0].async, 'async-function');
  for (const [owner, name] of [['$.hdb.ResultSet', 'getIterator'], ['$.db.ResultSet', 'next'], ['$.hdb.Connection', 'setAutoCommit']]) {
    assert.ok(find(owner, name).every((m) => m.async === undefined), `${owner}.${name} stays synchronous`);
  }
  const values = new Set(Object.values(CATALOG.entries).flatMap((e) => [...(e.methods ?? []), ...(e.members ?? [])]).map((m) => m.async));
  assert.deepEqual([...values].sort(), ['async-function', 'promise', undefined].sort());
});

test('declarations: both files are in sync with the catalog, and only async results differ', () => {
  const sync = generator.buildDts(CATALOG);
  const asyncDts = generator.buildDts(CATALOG, { dialect: 'async-xsjs' });
  assert.equal(fs.readFileSync(SYNC_DTS, 'utf8').replace(/\r\n/g, '\n'), sync, 'run npm run build:xsjs-dts');
  assert.equal(fs.readFileSync(ASYNC_DTS, 'utf8').replace(/\r\n/g, '\n'), asyncDts, 'run npm run build:xsjs-dts');
  assert.ok(sync.includes('getConnection(options?: Record<string, any>): $.hdb.Connection;'));
  assert.ok(asyncDts.includes('getConnection(options?: Record<string, any>): Promise<$.hdb.Connection>;'));
  assert.ok(asyncDts.includes('loadProcedure(schema: string, procedure: string): Promise<((...args: any[]) => Promise<$.hdb.ProcedureResult>)>;'));
  assert.ok(asyncDts.includes('getIterator(): $.hdb.ResultSetIterator;'), 'synchronous methods keep their type');
  // line by line, without the header comments: a line differs only by gaining a Promise
  const body = (text: string) => text.split('\n').filter((l) => !l.startsWith('//'));
  const [syncBody, asyncBody] = [body(sync), body(asyncDts)];
  assert.equal(asyncBody.length, syncBody.length);
  const changed = asyncBody.filter((l, i) => l !== syncBody[i]);
  assert.ok(changed.length >= 50, `${changed.length} changed declarations`);
  for (const l of changed) assert.ok(l.includes('Promise<') && !syncBody[asyncBody.indexOf(l)].includes('Promise<'), l);
});

test('mapper: async-xsjs files reference async-xsjs.d.ts when it exists', () => {
  const sync = path.join('/ext', 'resources', 'xsjs.d.ts');
  const sibling = path.join('/ext', 'resources', ASYNC_DECLARATION_FILE);
  assert.equal(declarationsFor('async-xsjs', sync, (f) => f === sibling), sibling);
  assert.equal(declarationsFor('xsjs', sync, () => true), sync);
  assert.equal(declarationsFor('async-xsjs', sync, () => false), sync, 'older builds without the variant');
  assert.equal(declarationsFor('async-xsjs', undefined, () => true), undefined);
  const state: MapperState = { projects: new Map(), defaultDeclarationFile: sync, fileExists: (f) => f === sibling };
  handleRequest(state, 'openProject', { projectHandle: 'p', options: { dialect: 'async-xsjs' } });
  const out = handleRequest(state, 'transform', { fileName: '/w/a.xsjs', content: 'var a;', projectHandle: 'p' }) as { text: string };
  assert.ok(out.text.startsWith(`/// <reference path="${sibling.replace(/\\/g, '/')}" />`), out.text);
});

test('ts6 plugin: an async-xsjs project gets Promise results, an xsjs project keeps plain ones', async () => {
  const ws = makeWorkspace({ 'app/package.json': ASYNC_PACKAGE, 'app/main.xsjs': CODE, 'legacy/main.xsjs': CODE });
  const s = new TsServer({ plugin: true });
  try {
    await s.configureLikeVsCode();
    const asyncFile = path.join(ws, 'app', 'main.xsjs');
    const legacyFile = path.join(ws, 'legacy', 'main.xsjs');
    s.open(asyncFile, CODE, path.join(ws, 'app'));
    s.open(legacyFile, CODE, path.join(ws, 'legacy'));
    const errors = async (f: string) =>
      (await s.request<{ code: number; start: { line: number } }[]>('semanticDiagnosticsSync', { file: f })).map((d) => [d.code, d.start.line]);
    // TS2339: `executeQuery` does not exist on `Promise<Connection>`; the awaited calls are clean
    assert.deepEqual(await errors(asyncFile), [[2339, 3]]);
    assert.deepEqual(await errors(legacyFile), [], 'awaiting a plain value is valid, so xsjs code stays clean');
    const at = locate(CODE, 'var conn', 'end');
    const hover = async (f: string) => (await s.request<{ displayString: string }>('quickinfo', { file: f, line: at.line, offset: at.offset - 1 })).displayString;
    assert.equal(await hover(asyncFile), 'var conn: Promise<$.hdb.Connection>');
    assert.equal(await hover(legacyFile), 'var conn: $.hdb.Connection');
  } finally {
    s.close();
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('tsc 7.1: the mapper gives async-xsjs files Promise results', () => {
  const dir = makeWorkspace({ 'app/package.json': ASYNC_PACKAGE, 'app/main.xsjs': CODE, 'legacy/main.xsjs': CODE });
  const pkg = path.join(dir, 'node_modules', 'sap-hana-xsjs-ts-plugin');
  fs.cpSync(path.join(REPO_ROOT, 'ts-plugin', 'dist'), path.join(pkg, 'dist'), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, 'ts-plugin', 'package.json'), path.join(pkg, 'package.json'));
  fs.mkdirSync(path.join(dir, 'resources'));
  fs.copyFileSync(SYNC_DTS, path.join(dir, 'resources', 'xsjs.d.ts'));
  fs.copyFileSync(ASYNC_DTS, path.join(dir, 'resources', ASYNC_DECLARATION_FILE));
  const tsc = path.join(REPO_ROOT, 'node_modules', 'typescript-7.1', 'bin', 'tsc');
  const run = (include: string): string[] => {
    fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({
      compilerOptions: { allowJs: true, checkJs: true, noEmit: true, lib: ['es2023'], types: [] },
      include: [include],
      contentMappers: [{ package: 'sap-hana-xsjs-ts-plugin', extensions: ['.xsjs', '.xsjslib'] }],
    }));
    const r = spawnSync(process.execPath, [tsc, '-p', dir, '--runExternalCode', '--pretty', 'false'], { encoding: 'utf8' });
    return `${r.stdout}${r.stderr}`.split(/\r?\n/).filter((l) => /error TS/.test(l)).map((l) => /\((\d+),\d+\): error (TS\d+)/.exec(l)?.slice(1).join(' ') ?? l);
  };
  try {
    assert.deepEqual(run('app/**/*.xsjs'), ['3 TS2339']);
    assert.deepEqual(run('legacy/**/*.xsjs'), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
