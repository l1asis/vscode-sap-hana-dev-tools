/**
 * The watchers of new folders (`docs/specs/diagnostics/workspace-index.md` §4.2, New folders on Linux), on real folders
 * with watchers that the test drives, so that it runs the same on every system.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { NewFolderWatch, type FolderListener, type NewFolderWatchOptions } from '../src/analyzer/new-folder-watch';

interface TestContext {
  after(fn: () => void): void;
}

interface Setup {
  readonly folders: NewFolderWatch;
  /** `<event> <path>` since the last call, in order. */
  events(): string[];
  /** The folders with a watcher, sorted. */
  watched(): string[];
  write(relative: string, text?: string): void;
  at(relative: string): string;
  /** Reports `name` in `folder` as `fs.watch` does, and waits until it is read. */
  report(event: 'rename' | 'change', ...files: string[]): Promise<void>;
  limits(): number;
}

function setup(t: TestContext, options: Partial<NewFolderWatchOptions> = {}): Setup {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hanasql-folders-'));
  const relative = (file: string): string => path.relative(root, file).split(path.sep).join('/');
  const listeners = new Map<string, FolderListener>();
  let seen: string[] = [];
  let limits = 0;
  const log = (event: string) => (file: string): void => void seen.push(`${event} ${relative(file)}`);
  const folders = new NewFolderWatch({
    created: log('created'),
    changed: log('changed'),
    deleted: log('deleted'),
    excludes: (folder) => path.basename(folder) === 'gen',
    onLimit: () => limits++,
    watch: (folder, listener) => {
      fs.readdirSync(folder); // throws for a folder that is gone, as `fs.watch`
      listeners.set(relative(folder), listener);
      return { close: () => listeners.get(relative(folder)) === listener && listeners.delete(relative(folder)) };
    },
    ...options,
  });
  t.after(() => {
    folders.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const at = (file: string): string => path.join(root, file);
  return {
    folders,
    at,
    events: () => {
      const out = seen;
      seen = [];
      return out;
    },
    watched: () => [...listeners.keys()].sort(),
    write: (file, text = '') => {
      fs.mkdirSync(path.dirname(at(file)), { recursive: true });
      fs.writeFileSync(at(file), text);
    },
    report: async (event, ...files) => {
      for (const file of files) listeners.get(path.posix.dirname(file))?.(event, path.posix.basename(file));
      await new Promise((resolve) => setTimeout(resolve, 80));
      await folders.add(at('nothing')); // after the work asked for before
    },
    limits: () => limits,
  };
}

test('new folders: a tree is watched as a whole, then reported; excluded folders are left out', async (t) => {
  const s = setup(t);
  s.write('mod/src/views/V.hdbview');
  s.write('mod/gen/deep/G.hdbview');
  await s.folders.add(s.at('mod'));
  assert.deepEqual(s.watched(), ['mod', 'mod/src', 'mod/src/views']);
  assert.deepEqual(s.events(), ['created mod']);

  // a file, an excluded folder and a path that is gone have no watcher
  s.write('F.hdbview');
  s.write('gen/G.hdbview');
  for (const file of ['F.hdbview', 'gen', 'gone']) await s.folders.add(s.at(file));
  assert.equal(s.folders.size, 3);
  assert.deepEqual(s.events(), []);
});

test('new folders: changed, new, replaced and deleted files', async (t) => {
  const s = setup(t);
  s.write('mod/src/V.hdbview');
  s.write('mod/src/W.hdbview');
  await s.folders.add(s.at('mod'));
  s.events();
  await s.report('change', 'mod/src/V.hdbview', 'mod/src/V.hdbview');
  assert.deepEqual(s.events(), ['changed mod/src/V.hdbview'], 'many events of one file count once');
  await s.report('rename', 'mod/src/V.hdbview');
  assert.deepEqual(s.events(), ['created mod/src/V.hdbview', 'changed mod/src/V.hdbview']);
  fs.rmSync(s.at('mod/src/W.hdbview'));
  await s.report('rename', 'mod/src/W.hdbview');
  assert.deepEqual(s.events(), ['deleted mod/src/W.hdbview']);
});

test('new folders: folders added, moved, replaced and deleted later', async (t) => {
  const s = setup(t);
  s.write('mod/src/V.hdbview');
  await s.folders.add(s.at('mod'));
  s.events();
  s.write('mod/src/a/b/X.hdbview');
  await s.report('rename', 'mod/src/a');
  assert.deepEqual(s.watched(), ['mod', 'mod/src', 'mod/src/a', 'mod/src/a/b']);
  assert.deepEqual(s.events(), ['created mod/src/a']);

  fs.renameSync(s.at('mod/src/a'), s.at('mod/src/c'));
  await s.report('rename', 'mod/src/c', 'mod/src/a');
  assert.deepEqual(s.watched(), ['mod', 'mod/src', 'mod/src/c', 'mod/src/c/b']);
  assert.deepEqual(s.events(), ['deleted mod/src/a', 'created mod/src/c']);

  // another folder of the same name
  fs.rmSync(s.at('mod/src/c'), { recursive: true });
  s.write('mod/src/c/d/Y.hdbview');
  await s.report('rename', 'mod/src/c');
  assert.deepEqual(s.watched(), ['mod', 'mod/src', 'mod/src/c', 'mod/src/c/d']);
  assert.deepEqual(s.events(), ['created mod/src/c']);

  // the attributes of a folder say nothing about its files
  await s.report('change', 'mod/src/c');
  assert.deepEqual(s.events(), []);

  // a folder whose name only starts alike stays
  s.write('mod/src2/Z.hdbview');
  await s.report('rename', 'mod/src2');
  s.folders.remove(s.at('mod/src'));
  assert.deepEqual(s.watched(), ['mod', 'mod/src2']);
});

test('new folders: a link to a folder is not followed, a link to a file is a file', async (t) => {
  const s = setup(t);
  s.write('mod/V.hdbview');
  s.write('other/deep/X.hdbview');
  fs.symlinkSync(s.at('other'), s.at('mod/link'), 'junction');
  let files: string[] = [];
  try {
    fs.symlinkSync(s.at('mod/V.hdbview'), s.at('mod/L.hdbview'), 'file');
    files = ['created mod/L.hdbview', 'changed mod/L.hdbview'];
  } catch {
    // Windows may allow no links to files
  }
  await s.folders.add(s.at('mod'));
  s.events();
  await s.report('rename', 'mod/link', ...(files.length > 0 ? ['mod/L.hdbview'] : []));
  assert.deepEqual(s.watched(), ['mod']);
  assert.deepEqual(s.events(), files);
});

test('new folders: the limit, and a system without free watchers, are said once', async (t) => {
  const s = setup(t, { limit: 2 });
  for (const name of ['a', 'b', 'c']) s.write(`mod/${name}/X.hdbview`);
  await s.folders.add(s.at('mod'));
  assert.equal(s.folders.size, 2);
  assert.deepEqual(s.events(), ['created mod'], 'the folder is read all the same');
  await s.report('rename', 'mod/c');
  assert.equal(s.limits(), 1);

  let left = 1;
  const full = setup(t, {
    watch: () => {
      if (left-- > 0) return { close: () => undefined };
      throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
    },
  });
  full.write('mod/a/b/X.hdbview');
  await full.folders.add(full.at('mod'));
  await full.folders.add(full.at('mod'));
  assert.equal(full.limits(), 1);
});

test('new folders: nothing is reported once the watchers have ended', async (t) => {
  const s = setup(t);
  s.write('mod/src/V.hdbview');
  await s.folders.add(s.at('mod'));
  s.events();
  const waiting = s.report('change', 'mod/src/V.hdbview');
  s.folders.dispose();
  await waiting;
  await s.folders.add(s.at('mod'));
  assert.deepEqual([s.watched(), s.events(), s.folders.size], [[], [], 0]);
});
