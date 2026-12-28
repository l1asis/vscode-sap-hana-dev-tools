/** Changed files of a Git repository, and the check before a commit (`docs/specs/connectivity/git-changes.md` §2, §5), with the Git of this computer. */
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { addHook, CommitCheck, HOOK_LINES, removeHook, windowScript, type CheckAnswer, type CheckRequest } from '../src/connectivity/commit-check';
import { GitTree, readBatch, readChanges, runGit } from '../src/connectivity/git';
import { inStepAt, moveTo, type SeenState } from '../src/connectivity/git-state';

/** No settings of this computer, such as hooks or signatures. */
const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Unit',
  GIT_AUTHOR_EMAIL: 'unit@example.com',
  GIT_COMMITTER_NAME: 'Unit',
  GIT_COMMITTER_EMAIL: 'unit@example.com',
};
Object.assign(process.env, ENV);

interface Repo {
  readonly root: string;
  readonly tree: GitTree;
  git(...args: string[]): string;
  put(name: string, text: string): void;
  commit(message?: string): string;
}

/** An empty repository. The name of its folder has what a shell could trip over. */
function repo(t: TestContext, name = "Grün & 'quoted' $HOME"): Repo {
  const parent = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hanasql-git-')));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 }));
  const root = path.join(parent, name);
  fs.mkdirSync(root);
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: root, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'core.autocrlf', 'false');
  return {
    root,
    tree: new GitTree('git', root),
    git,
    put: (file, text) => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    },
    commit: (message = 'work') => {
      git('add', '--all');
      git('commit', '--quiet', '--message', message);
      return git('rev-parse', 'HEAD');
    },
  };
}

const listOf = (changes: readonly { readonly path: string; readonly deleted: boolean }[]): string[] => changes.map((change) => `${change.deleted ? '-' : '+'}${change.path}`);

// ---- changed files (§2)

test('Git: the answers are read', () => {
  assert.deepEqual(readChanges(''), []);
  assert.deepEqual(listOf(readChanges('M\0a b.txt\0D\0c\td\0U\0e\0M\0e\0')), ['+a b.txt', '-c\td', '+e']);
  const batch = Buffer.from('1f blob 3\na\nb\n:gone missing\n2f tree 2\nxy\n3f blob 0\n\n');
  assert.deepEqual(readBatch(batch, 4).map((content) => content?.toString()), ['a\nb', undefined, undefined, '']);
});

test('Git: the changes since a commit have staged, unstaged and new files', async (t) => {
  const { tree, git, put, commit, root } = repo(t);
  assert.equal(await tree.head(), undefined);
  put('.gitignore', 'out/\n');
  put('db/kept.txt', 'kept');
  // before the first commit, every file is a change
  assert.deepEqual(listOf(await tree.changesSince(undefined)), ['+.gitignore', '+db/kept.txt']);
  git('add', '--all');
  assert.deepEqual(listOf(await tree.stagedChanges()), ['+.gitignore', '+db/kept.txt']);
  put('db/Größe "x".txt'.replace(/"/g, process.platform === 'win32' ? '' : '"'), 'old');
  put('db/moved.txt', 'the same content in a file with another name');
  const first = commit();
  assert.equal(await tree.head(), first);
  assert.deepEqual(await tree.changesSince(first), []);

  put('db/kept.txt', 'staged');
  git('mv', 'db/moved.txt', 'db/new name.txt');
  git('add', '--all');
  put('db/open.txt', 'not staged');
  put('out/ignored.txt', '');
  fs.rmSync(path.join(root, fs.readdirSync(path.join(root, 'db')).filter((name) => name.startsWith('Gr')).map((name) => `db/${name}`)[0]));
  const size = process.platform === 'win32' ? 'db/Größe x.txt' : 'db/Größe "x".txt';
  // a rename is a deletion and a new file
  assert.deepEqual(listOf(await tree.changesSince(first)), [`-${size}`, '+db/kept.txt', '-db/moved.txt', '+db/new name.txt', '+db/open.txt']);
  assert.deepEqual(listOf(await tree.stagedChanges()), ['+db/kept.txt', '-db/moved.txt', '+db/new name.txt']);
  put('db/kept.txt', 'on the disk');
  const contents = await tree.contents(['db/kept.txt', 'db/none.txt', 'db/new name.txt']);
  assert.deepEqual([...contents].map(([name, content]) => `${name}: ${content}`), ['db/kept.txt: staged', 'db/new name.txt: the same content in a file with another name']);
  assert.equal(String((await tree.contents(['db/kept.txt', size], first)).get(size)), 'old');

  // taken out of the index, and still on the disk
  git('rm', '--quiet', '--cached', '--force', 'db/kept.txt');
  assert.ok(listOf(await tree.changesSince(first)).includes('+db/kept.txt'));
  const second = commit();
  assert.deepEqual(listOf(await tree.changesBetween(second, first)).length, 5);
});

test('Git: a failure names its reason, and variables of another Git do not lead away', async (t) => {
  const { tree, put, commit, root } = repo(t);
  put('a.txt', 'a');
  commit();
  process.env.GIT_DIR = path.join(root, 'elsewhere');
  t.after(() => delete process.env.GIT_DIR);
  assert.equal(await tree.folder(), path.join(root, '.git'));
  assert.equal(await tree.has('0'.repeat(40)), false);
  await assert.rejects(tree.changesBetween('none', 'HEAD'), /^Error: Git could not be asked about Grün.*none/);
  assert.equal(await runGit(path.join(root, 'no-git'), root, ['status']), undefined);
});

// ---- moves of HEAD (§2.1)

test('base commit: it stays until nothing differs, and own commits are no news', async (t) => {
  const { tree, git, put, commit } = repo(t);
  let state: SeenState | undefined;
  const move = async (): Promise<boolean> => {
    const moved = moveTo((await tree.head())!, state, await tree.headMoves());
    ({ state } = moved);
    return moved.isForeign;
  };
  put('a.txt', '1');
  const first = commit();
  assert.deepEqual([await move(), state], [false, inStepAt(first)]);
  put('a.txt', '2');
  commit();
  git('commit', '--quiet', '--amend', '--message', 'better');
  const second = git('rev-parse', 'HEAD');
  assert.deepEqual([await move(), state], [false, { base: first, head: second, told: second }]);

  git('switch', '--quiet', '--create', 'other', first);
  assert.deepEqual([await move(), state], [true, { base: first, head: first, told: second }]);
  // what the switch brought is still news after a commit
  put('b.txt', '1');
  const third = commit();
  assert.deepEqual([await move(), state], [false, { base: first, head: third, told: second }]);
  git('switch', '--quiet', 'main');
  assert.deepEqual([await move(), state], [false, { base: first, head: second, told: second }]);
  git('merge', '--quiet', '--no-edit', 'other');
  assert.equal(await move(), true);
  git('reset', '--quiet', '--hard', second);
  assert.deepEqual([await move(), state], [false, { base: first, head: second, told: second }]);
});

test('base commit: without an entry in the reflog, a move counts as foreign', () => {
  const seen = inStepAt('a');
  assert.deepEqual(moveTo('b', seen, []), { state: { base: 'a', head: 'b', told: 'a' }, isForeign: true });
  assert.equal(moveTo('b', seen, [{ commit: 'b', subject: 'commit: x' }, { commit: 'a', subject: 'commit: y' }]).isForeign, false);
  assert.equal(moveTo('b', seen, [{ commit: 'b', subject: 'commit (merge): x' }, { commit: 'a', subject: '' }]).isForeign, true);
});

test('Git: the commits since the base also have files that are gone again', async (t) => {
  const { root, tree, git, put, commit } = repo(t);
  put('a.txt', '1');
  const base = commit();
  put('Größe 1.txt', '1');
  put('b.txt', '1');
  commit();
  fs.rmSync(path.join(root, 'Größe 1.txt'));
  const main = commit();
  assert.deepEqual(listOf(await tree.changesSince(base)), ['+b.txt']);
  assert.deepEqual((await tree.touchedSince(base, [main])).sort(), ['Größe 1.txt', 'b.txt']);
  // the other branch does not have them, but the database can
  git('switch', '--quiet', '--create', 'other', base);
  put('c.txt', '1');
  const other = commit();
  assert.deepEqual((await tree.touchedSince(base, [other, main])).sort(), ['Größe 1.txt', 'b.txt', 'c.txt']);
  assert.deepEqual(await tree.touchedSince(base, [base]), []);
});

// ---- hook (§5.2)

test('hook: it is created and removed, and one of the user is never changed', async (t) => {
  const { tree, git, root } = repo(t);
  const hooks = await tree.hooks();
  assert.deepEqual(hooks, { folder: path.join(root, '.git', 'hooks'), isOwn: true });
  const file = path.join(hooks.folder, 'pre-commit');
  fs.rmSync(hooks.folder, { recursive: true });
  assert.deepEqual([addHook(hooks), addHook(hooks)], [true, true]);
  assert.equal(fs.readFileSync(file, 'utf8'), `#!/bin/sh\n${HOOK_LINES}`);
  removeHook(hooks);
  assert.equal(fs.existsSync(file), false);
  removeHook(hooks);

  const own = '#!/bin/sh\necho mine\n';
  fs.writeFileSync(file, own);
  assert.equal(addHook(hooks), false);
  assert.equal(fs.readFileSync(file, 'utf8'), own);
  // the user added the lines
  fs.appendFileSync(file, HOOK_LINES);
  assert.equal(addHook(hooks), true);
  removeHook(hooks);
  assert.equal(fs.readFileSync(file, 'utf8'), own + HOOK_LINES);

  git('config', 'core.hooksPath', 'team hooks');
  assert.deepEqual(await tree.hooks(), { folder: path.join(root, 'team hooks'), isOwn: false });
  assert.equal(addHook(await tree.hooks()), false);
  assert.equal(fs.existsSync(path.join(root, 'team hooks')), false);
});

test('hook: the program starts with the Node.js of VS Code', () => {
  const line = (versions: Record<string, string>): string => windowScript('id', "/it's/code", '/client.js', versions).split('\n')[0];
  assert.equal(line({ electron: '37' }), "ELECTRON_RUN_AS_NODE=1 '/it'\\''s/code' '/client.js' 'id'");
  assert.equal(line({}), line({ electron: '37' }));
  assert.equal(line({ electron: '25', 'microsoft-build': '1' }), `${line({})} --ms-enable-electron-run-as-node`);
});

// ---- pipe (§5.3)

/** Commits as a user does; the hook can need this process, so it must not be blocked. */
function tryCommit(root: string, ...args: string[]): Promise<{ readonly code: number | null; readonly errors: string }> {
  return new Promise((resolve) => {
    const child = spawn('git', ['commit', '--quiet', '--message', 'work', ...args], { cwd: root, env: ENV, stdio: ['ignore', 'ignore', 'pipe'] });
    let errors = '';
    child.stderr.setEncoding('utf8').on('data', (text: string) => (errors += text));
    child.on('close', (code) => resolve({ code, errors: errors.replace(/\r\n/g, '\n') }));
  });
}

test('check before a commit: the answer of the window decides, and the index is the one of the commit', async (t) => {
  const { root, tree, put, git, commit } = repo(t);
  put('a.txt', 'one');
  put('b.txt', 'one');
  commit();
  addHook(await tree.hooks());
  const folder = await tree.folder();
  const asked: { readonly request: CheckRequest; readonly staged: string[]; readonly content: string }[] = [];
  let answer: CheckAnswer = { ok: true, lines: ['made up: fine'] };
  const check = new CommitCheck(async (request) => {
    const staged = listOf(await tree.stagedChanges(request.index));
    asked.push({ request, staged, content: String((await tree.contents(['a.txt'], '', request.index)).get('a.txt')) });
    return answer;
  });
  t.after(() => check.dispose());

  // turned off: the hook does nothing
  put('a.txt', 'two');
  git('add', 'a.txt');
  assert.deepEqual([CommitCheck.isOn(folder), await tryCommit(root)], [false, { code: 0, errors: '' }]);

  await check.listen(folder);
  assert.equal(CommitCheck.isOn(folder), true);
  put('a.txt', 'three');
  git('add', 'a.txt');
  put('a.txt', 'not staged');
  assert.deepEqual(await tryCommit(root), { code: 0, errors: 'made up: fine\n' });
  assert.deepEqual([asked[0].staged, asked[0].content, path.relative(asked[0].request.root, root)], [['+a.txt'], 'three', '']);

  answer = { ok: false, lines: ['made up: größer', '  second'] };
  const head = await tree.head();
  // these use an index of their own
  put('b.txt', 'two');
  assert.deepEqual(await tryCommit(root, '--all'), { code: 1, errors: 'made up: größer\n  second\n' });
  assert.deepEqual([asked[1].staged, asked[1].content], [['+a.txt', '+b.txt'], 'not staged']);
  assert.equal(path.relative(folder, asked[1].request.index!).startsWith('..'), false);
  assert.equal((await tryCommit(root, '--', 'b.txt')).code, 1);
  assert.deepEqual(asked[2].staged, ['+b.txt']);
  assert.equal(await tree.head(), head);
  assert.deepEqual(await tryCommit(root, '--all', '--no-verify'), { code: 0, errors: '' });
  assert.equal(asked.length, 3);
});

test('check before a commit: without an answer the commit goes on', async (t) => {
  const { root, tree, put, commit } = repo(t);
  put('a.txt', 'one');
  commit();
  addHook(await tree.hooks());
  const folder = await tree.folder();
  let fail = (): Promise<CheckAnswer> => Promise.reject(new Error('made up: broken'));
  const check = new CommitCheck(() => fail());
  t.after(() => check.dispose());
  await check.listen(folder);
  assert.deepEqual(await tryCommit(root, '--allow-empty'), { code: 0, errors: 'SAP HANA: the staged files were not checked: made up: broken\n' });

  // the window closes during a check
  fail = () => new Promise(() => check.dispose());
  const script = fs.readFileSync(path.join(folder, 'hanasql', 'window.sh'), 'utf8');
  assert.deepEqual(await tryCommit(root, '--allow-empty'), { code: 0, errors: 'SAP HANA: the staged files were not checked, because VS Code did not answer.\n' });
  // closed
  assert.deepEqual(await tryCommit(root, '--allow-empty'), { code: 0, errors: 'SAP HANA: the staged files were not checked. Open the folder in VS Code for that.\n' });
  // it crashed
  fs.writeFileSync(path.join(folder, 'hanasql', 'window.sh'), script);
  assert.deepEqual(await tryCommit(root, '--allow-empty'), { code: 0, errors: 'SAP HANA: the staged files were not checked, because VS Code did not answer.\n' });
  // VS Code is not there any more
  fs.writeFileSync(path.join(folder, 'hanasql', 'window.sh'), windowScript('id', path.join(root, 'none')));
  assert.equal((await tryCommit(root, '--allow-empty')).code, 0);
  check.turnOff(folder);
  assert.deepEqual([CommitCheck.isOn(folder), await tryCommit(root, '--allow-empty')], [false, { code: 0, errors: '' }]);
});

test('check before a commit: the last window answers, a closed one leaves its file, and an interrupted hook cancels', async (t) => {
  const { root, tree, put, commit } = repo(t);
  put('a.txt', 'one');
  commit();
  addHook(await tree.hooks());
  const folder = await tree.folder();
  const says = (line: string): CommitCheck => new CommitCheck(async () => ({ ok: true, lines: [line] }));
  const [first, second] = [says('first'), says('second')];
  let cancelled: (() => void) | undefined;
  const isCancelled = new Promise<void>((resolve) => (cancelled = resolve));
  let started: (() => void) | undefined;
  const isStarted = new Promise<void>((resolve) => (started = resolve));
  const slow = new CommitCheck((_, signal) => new Promise(() => {
    signal.addEventListener('abort', () => cancelled!());
    started!();
  }));
  t.after(() => [first, second, slow].forEach((check) => check.dispose()));
  await first.listen(folder);
  await second.listen(folder);
  assert.equal((await tryCommit(root, '--allow-empty')).errors, 'second\n');
  first.dispose();
  assert.equal((await tryCommit(root, '--allow-empty')).errors, 'second\n');

  await slow.listen(folder);
  // the last word of the script is the pipe, and the program runs without a shell in between
  const place = /'([^']+)'\n/.exec(fs.readFileSync(path.join(folder, 'hanasql', 'window.sh'), 'utf8'))![1];
  const client = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'connectivity', 'commit-check-client.js'), place], { cwd: root, stdio: 'ignore' });
  await isStarted;
  client.kill();
  await isCancelled;
});
