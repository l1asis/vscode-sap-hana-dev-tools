/**
 * R3 under TypeScript 7: the `textDocument/completion` middleware drops DOM-only globals
 * from XSJS completion lists. Spec: docs/specs/diagnostics/xsjs-language-service.md §5.3 step 4, §5.4 step 4.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from './helpers/conformance';
import { readFrames, frame } from '../src/ts-plugin/mapper';
import { DOM_ONLY_GLOBALS } from '../src/xsjs/dom-globals';
import { GLOBALS_SORT_TEXT, configSetsLib, projectSetsLib, withoutDomGlobals } from '../src/xsjs/ts7-contribution';

const generator = require(path.join(REPO_ROOT, 'scripts', 'build-dom-globals.js')) as {
  buildDomGlobalsOutputs(): Record<string, string>;
};

test('dom globals: generated file is in sync (npm run build:dom-globals is clean)', () => {
  const outputs = generator.buildDomGlobalsOutputs();
  for (const [rel, content] of Object.entries(outputs)) {
    assert.equal(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').replace(/\r\n/g, '\n'), content, `${rel} is stale`);
  }
});

test('dom globals: DOM names in, ES built-ins and XSJS globals out', () => {
  for (const n of ['window', 'document', 'fetch', 'HTMLElement', 'localStorage', 'ActiveXObject', 'importScripts']) {
    assert.ok(DOM_ONLY_GLOBALS.has(n), n);
  }
  for (const n of ['Promise', 'Array', 'JSON', 'Intl', 'Symbol', 'Map', '$', 'jasmine', 'describe', 'sap', 'ctypes']) {
    assert.ok(!DOM_ONLY_GLOBALS.has(n), n);
  }
});

test('completion middleware: drops DOM globals only where TypeScript lists globals', () => {
  const items = [
    { label: 'window', sortText: GLOBALS_SORT_TEXT },
    { label: 'Promise', sortText: GLOBALS_SORT_TEXT },
    { label: 'document', sortText: '11' }, // a member named like a DOM global
    { label: 'local', sortText: '10' },
    { label: 'var', sortText: GLOBALS_SORT_TEXT, kind: 14 },
  ];
  const kept = ['Promise', 'document', 'local', 'var'];
  assert.deepEqual((withoutDomGlobals(items) as typeof items).map((i) => i.label), kept);
  const list = { isIncomplete: false, items };
  const out = withoutDomGlobals(list);
  assert.deepEqual(out.items.map((i) => i.label), kept);
  assert.equal(out.isIncomplete, false);
  const clean = [{ label: 'Promise', sortText: GLOBALS_SORT_TEXT }];
  assert.equal(withoutDomGlobals(clean), clean, 'unchanged object when nothing is dropped');
  assert.equal(withoutDomGlobals(null), null);
});

test('completion middleware: a project that sets lib keeps its globals', () => {
  assert.ok(configSetsLib('{ "compilerOptions": { "lib": ["es2018", "dom"] } }'));
  assert.ok(configSetsLib('// comment\n{ "compilerOptions": { /* x */ "lib": [], }, }'), 'JSONC');
  assert.ok(!configSetsLib('{ "compilerOptions": { "checkJs": false }, "lib": ["dom"] }'), 'lib outside compilerOptions');
  assert.ok(!configSetsLib('{ not json'));

  const root = path.resolve('/w');
  const files: Record<string, string> = {
    [path.join(root, 'withlib', 'jsconfig.json')]: '{ "compilerOptions": { "lib": ["es2018"] } }',
    [path.join(root, 'withlib', 'inner', 'tsconfig.json')]: '{ "compilerOptions": {} }',
    [path.join(root, 'nolib', 'jsconfig.json')]: '{ "include": ["**/*.xsjs"] }',
  };
  const reads: string[] = [];
  const read = (f: string) => {
    reads.push(f);
    return files[f];
  };
  const cache = new Map<string, boolean>();
  assert.ok(projectSetsLib(path.join(root, 'withlib', 'app', 'a.xsjs'), read, cache));
  assert.ok(!projectSetsLib(path.join(root, 'withlib', 'inner', 'a.xsjs'), read, cache), 'the nearest config decides');
  assert.ok(!projectSetsLib(path.join(root, 'nolib', 'a.xsjs'), read, cache));
  assert.ok(!projectSetsLib(path.join(root, 'loose', 'a.xsjs'), read, cache), 'no config: inferred project');
  assert.ok(!projectSetsLib('untitled-1', read, cache));
  const before = reads.length;
  assert.ok(projectSetsLib(path.join(root, 'withlib', 'app', 'b.xsjs'), read, cache));
  assert.equal(reads.length, before, 'cached per folder');
});

/** The tsgo executable of the `typescript-7.1` devDependency. */
function tsgoExe(): string | undefined {
  const scope = path.join(REPO_ROOT, 'node_modules', 'typescript-7.1', 'node_modules', '@typescript');
  if (!fs.existsSync(scope)) return undefined;
  for (const d of fs.readdirSync(scope)) {
    for (const name of ['tsc.exe', 'tsc']) {
      const exe = path.join(scope, d, 'lib', name);
      if (fs.existsSync(exe)) return exe;
    }
  }
  return undefined;
}

interface LspItem {
  label: string;
  sortText?: string;
}

/** Completion items of tsgo's LSP server at `positions` (line, character) of a JavaScript file. */
async function tsgoCompletions(exe: string, text: string, positions: [number, number][]): Promise<LspItem[][]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xsjs-dom-'));
  const file = path.join(dir, 'a.js');
  fs.writeFileSync(file, text);
  const uri = pathToFileURL(file).href;
  const child = spawn(exe, ['--lsp', '--stdio'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map<number, (r: unknown) => void>();
  let buffer: Buffer = Buffer.alloc(0);
  const send = (m: unknown) => child.stdin.write(frame(m));
  child.stdout.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk] as unknown as Uint8Array[]);
    const { messages, rest } = readFrames(buffer);
    buffer = rest;
    for (const raw of messages) {
      const msg = JSON.parse(raw) as { id?: number; method?: string; result?: unknown; params?: { items?: unknown[] } };
      if (msg.id !== undefined && msg.method) {
        // server requests (workspace/configuration and others): answer with defaults
        send({ jsonrpc: '2.0', id: msg.id, result: msg.method === 'workspace/configuration' ? (msg.params?.items ?? []).map(() => null) : null });
      } else if (msg.id !== undefined) {
        pending.get(msg.id)?.(msg.result);
        pending.delete(msg.id);
      }
    }
  });
  let id = 0;
  const request = (method: string, params: unknown) =>
    new Promise<unknown>((resolve) => {
      pending.set(++id, resolve);
      send({ jsonrpc: '2.0', id, method, params });
    });
  try {
    await request('initialize', { processId: process.pid, rootUri: null, capabilities: {} });
    send({ jsonrpc: '2.0', method: 'initialized', params: {} });
    send({ jsonrpc: '2.0', method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'javascript', version: 1, text } } });
    const results: LspItem[][] = [];
    for (const [line, character] of positions) {
      const r = (await request('textDocument/completion', { textDocument: { uri }, position: { line, character } })) as LspItem[] | { items: LspItem[] };
      results.push(Array.isArray(r) ? r : r.items);
    }
    return results;
  } finally {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('tsgo 7.1 LSP: globals carry the globals sortText, members do not', { timeout: 60_000 }, async (t) => {
  const exe = tsgoExe();
  if (!exe) {
    t.skip('typescript-7.1 platform package not installed');
    return;
  }
  const text = ['var shape = { document: 1, other: 2 };', 'win;', 'shape.'].join('\n');
  const [globals, members] = await tsgoCompletions(exe, text, [[1, 3], [2, 6]]);
  const find = (items: LspItem[], label: string) => items.find((i) => i.label === label);
  assert.equal(find(globals, 'window')?.sortText, GLOBALS_SORT_TEXT);
  assert.equal(find(globals, 'Promise')?.sortText, GLOBALS_SORT_TEXT);
  assert.notEqual(find(members, 'document')?.sortText, GLOBALS_SORT_TEXT);

  const filtered = withoutDomGlobals(globals);
  assert.equal(find(filtered, 'window'), undefined);
  assert.equal(find(filtered, 'document'), undefined);
  assert.ok(find(filtered, 'Promise') && find(filtered, 'shape'), 'ES built-ins and locals stay');
  assert.ok(find(withoutDomGlobals(members), 'document'), 'a member named document stays');
  assert.ok(!filtered.some((i) => DOM_ONLY_GLOBALS.has(i.label) && i.sortText === GLOBALS_SORT_TEXT));
});
