/** Whole packages of the XS Classic repository (`docs/specs/connectivity/xsc-repository.md` §9), against a stand-in server on this computer. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHttpClient } from '../src/connectivity/node-http';
import { Repository } from '../src/connectivity/repository';
import { fileKey, type RepositoryFile } from '../src/connectivity/repository-names';
import {
  comparePackages,
  downloadPlan,
  isText,
  localSystem,
  placeable,
  updatePlan,
  withLineEnds,
  withoutNested,
  type FileDifference,
  type LocalSystem,
  type PackageComparison,
} from '../src/connectivity/repository-packages';
import { batchesOf, compareFiles, forAll, readFiles, saveFiles, type LocalFile } from '../src/connectivity/repository-sync';
import { RestSession } from '../src/connectivity/rest-session';
import { hashOf, type VersionRecord, type VersionStore } from '../src/connectivity/version-store';
import { repositoryServer, type RepositoryServer, type RepositoryServerOptions } from './helpers/repository-server';

const LINUX = localSystem('linux');
const WINDOWS = localSystem('win32');

/** The workspace of a case: the contents by `<package>/<name>`. `hidden` files are there, but the search does not find them. */
class Workspace {
  readonly files = new Map<string, string>();
  readonly hidden = new Map<string, string>();
  private readonly records = new Map<string, VersionRecord>();
  readonly store: VersionStore = { get: (key) => this.records.get(key), set: (key, record) => void (record ? this.records.set(key, record) : this.records.delete(key)) };

  constructor(readonly system: LocalSystem = LINUX) {}

  readonly keyOf = (file: RepositoryFile): string => `mem://ws/${fileKey(file)}`;

  local(): LocalFile[] {
    return [...this.files].map(([path, content]) => {
      const [name, folder] = [path.slice(path.lastIndexOf('/') + 1), path.slice(0, path.lastIndexOf('/'))];
      const file = { package: folder, name };
      return { file, key: this.keyOf(file), content: Buffer.from(content) };
    });
  }

  compare(repository: Repository, names: readonly string[] = ['unit'], signal?: AbortSignal, files: readonly RepositoryFile[] = []): Promise<PackageComparison> {
    const read = async (file: RepositoryFile): Promise<Uint8Array | undefined> => {
      const all = [...this.files, ...this.hidden];
      const same = (path: string): boolean => (this.system.ignoresCase ? path.toLowerCase() === fileKey(file).toLowerCase() : path === fileKey(file));
      const found = all.find(([path]) => same(path));
      return found && Buffer.from(found[1]);
    };
    return comparePackages(repository, names, { system: this.system, files: this.local(), keyOf: this.keyOf, read }, this.store, signal, files);
  }
}

interface Opened {
  readonly server: RepositoryServer;
  readonly mine: Repository;
  readonly other: Repository;
}

async function withServer(options: RepositoryServerOptions, run: (opened: Opened) => Promise<void>): Promise<void> {
  const server = await repositoryServer({ users: { ME: 'a', OTHER: 'b' }, ...options });
  const as = (user: string, password: string): Repository => new Repository(new RestSession(createHttpClient({ url: server.url, user, password })));
  try {
    await run({ server, mine: as('ME', 'a'), other: as('OTHER', 'b') });
  } finally {
    await server.close();
  }
}

const fileOf = (name: string, folder = 'unit'): RepositoryFile => ({ package: folder, name });
async function activate(repository: Repository, contents: Readonly<Record<string, string>>, folder = 'unit'): Promise<void> {
  const files = Object.keys(contents).map((name) => fileOf(name, folder));
  await forAll(files, (file) => repository.write(file, contents[file.name]));
  for (const batch of batchesOf(files)) assert.equal((await repository.activate(batch)).ok, true);
}
const text = ({ file, status, note, ownInactive }: FileDifference): string => [`${fileKey(file)}: ${status}`, note, ownInactive ? 'own' : undefined].filter(Boolean).join(' ');
const texts = ({ differences }: PackageComparison): string[] => differences.map(text);

test('status: every status of a file, from the versions, the record and the content', async () => {
  await withServer({ packages: ['unit', 'unit.sub'] }, async ({ mine, other }) => {
    const names = ['both', 'gone-both', 'gone', 'here', 'lost', 'same', 'there', 'windows'].map((name) => `${name}.txt`);
    await activate(other, Object.fromEntries(names.map((name) => [name, 'one\ntwo\n'])));
    const workspace = new Workspace();
    for (const name of names) workspace.files.set(`unit/${name}`, 'one\ntwo\n');
    // the first comparison records the versions, because the contents are equal
    assert.deepEqual(texts(await workspace.compare(mine)), []);

    await activate(other, { 'both.txt': 'theirs', 'there.txt': 'theirs', 'new.txt': 'new' });
    await activate(other, { 'deep.txt': 'deep' }, 'unit.sub');
    for (const name of ['gone.txt', 'gone-both.txt']) await other.delete(fileOf(name), { activate: true });
    for (const name of ['both.txt', 'gone-both.txt', 'here.txt']) workspace.files.set(`unit/${name}`, 'mine');
    workspace.files.set('unit/windows.txt', 'one\r\ntwo\r\n');
    workspace.files.set('unit/local.txt', 'local');
    workspace.files.delete('unit/lost.txt');
    const found = await workspace.compare(mine);
    assert.deepEqual(texts(found), [
      'unit.sub/deep.txt: remote',
      'unit/both.txt: changed-both',
      'unit/gone-both.txt: changed-both deleted-remote',
      'unit/gone.txt: changed-remote deleted-remote',
      'unit/here.txt: changed-local',
      'unit/local.txt: local',
      'unit/lost.txt: remote deleted-local',
      'unit/new.txt: remote',
      'unit/there.txt: changed-remote',
    ]);
    assert.equal(found.total, 11);

    const plan = downloadPlan(found.differences);
    assert.deepEqual([plan.create, plan.overwrite].map((files) => files.map(({ file }) => file.name)), [
      ['deep.txt', 'lost.txt', 'new.txt'],
      ['both.txt', 'here.txt', 'there.txt'],
    ]);
    assert.deepEqual(updatePlan(found.differences).map(({ file }) => file.name), ['deep.txt', 'gone.txt', 'new.txt', 'there.txt']);
  });
});

test('status: inactive versions of the user count, and those of others are not seen', async () => {
  await withServer({}, async ({ mine, other }) => {
    await activate(other, { 'a.txt': 'one', 'b.txt': 'one', 'd.txt': 'one', 'e.txt': 'one' });
    const workspace = new Workspace();
    for (const name of ['a', 'b', 'd', 'e']) workspace.files.set(`unit/${name}.txt`, 'one');
    await workspace.compare(mine);
    workspace.files.set('unit/a.txt', 'mine');
    await saveFiles(mine, await compareFiles(mine, workspace.local().slice(0, 1), workspace.store), workspace.store);
    await mine.write(fileOf('b.txt'), 'from another computer');
    await mine.write(fileOf('c.txt'), 'only inactive');
    await mine.delete(fileOf('d.txt'), { activate: false });
    await other.write(fileOf('e.txt'), 'theirs, not active');
    assert.deepEqual(texts(await workspace.compare(mine)), ['unit/a.txt: inactive own', 'unit/b.txt: changed-remote own', 'unit/c.txt: remote own', 'unit/d.txt: changed-remote deleted-remote own']);

    // once another version is active, the old inactive one is not the base any more
    await activate(other, { 'a.txt': 'theirs' });
    assert.deepEqual(texts(await workspace.compare(mine)).slice(0, 1), ['unit/a.txt: changed-both']);
  });
});

test('status: without a record, only an equal content says where a file came from', async () => {
  await withServer({}, async ({ server, mine, other }) => {
    await activate(other, { 'a.txt': 'one\ntwo', 'b.txt': 'one' });
    const workspace = new Workspace();
    workspace.files.set('unit/a.txt', 'one\r\ntwo');
    workspace.files.set('unit/b.txt', 'other');
    assert.deepEqual(texts(await workspace.compare(mine)), ['unit/b.txt: changed-both unknown']);
    // the record answers for the first one now
    const requests = server.log.length;
    workspace.files.delete('unit/b.txt');
    await workspace.compare(mine);
    assert.deepEqual(server.log.slice(requests), ['GET /file/unit?depth=-1']);
  });
});

test('status: a hidden file is not missing, and a package that is not there is named', async () => {
  await withServer({}, async ({ mine, other }) => {
    await activate(other, { 'a.txt': 'one', 'b.txt': 'one' });
    const workspace = new Workspace();
    workspace.hidden.set('unit/a.txt', 'mine');
    workspace.hidden.set('unit/b.txt', 'one');
    workspace.files.set('none/x.txt', 'x');
    const found = await workspace.compare(mine, ['unit', 'none']);
    assert.deepEqual(texts(found), ['none/x.txt: local', 'unit/a.txt: changed-both unknown']);
    assert.deepEqual(found.missing, ['none']);
  });
});

// ---- names (§9.3)

test('names: a file that this computer cannot have is left out', () => {
  const files = [
    fileOf('ok.txt'),
    fileOf('con.txt'),
    fileOf('console.txt'),
    fileOf('a.txt', 'unit.aux'),
    fileOf('space.txt '),
    fileOf('Case.txt'),
    fileOf('case.txt'),
    fileOf('CASE.txt'),
    // no path is made of these
    fileOf('../../x.txt'),
    fileOf('..\\x.txt'),
    fileOf('x.txt', 'unit...'),
    fileOf('x.txt', 'unit/..'),
  ];
  const kept = (system: LocalSystem, exists: string[] = []): string[] => placeable(files, system, ({ name }) => exists.includes(name)).files.map(fileKey);
  assert.deepEqual(kept(LINUX), ['unit/ok.txt', 'unit/con.txt', 'unit/console.txt', 'unit.aux/a.txt', 'unit/space.txt ', 'unit/Case.txt', 'unit/case.txt', 'unit/CASE.txt']);
  assert.deepEqual(kept(WINDOWS), ['unit/ok.txt', 'unit/console.txt', 'unit/Case.txt']);
  assert.deepEqual(kept(WINDOWS, ['case.txt']), ['unit/ok.txt', 'unit/console.txt', 'unit/case.txt']);
  const { leftOut } = placeable(files, WINDOWS, () => false);
  assert.equal(leftOut.length, files.length - 3);
  assert.match(leftOut.find(({ file }) => file.name === 'case.txt')!.reason, /differs from unit\/Case\.txt only in upper and lower case/);
});

test('names: a folder in another case is the one of the package where the computer makes no difference', async () => {
  await withServer({}, async ({ mine, other }) => {
    await activate(other, { 'A.txt': 'one', 'b.txt': 'one' });
    for (const [system, expected] of [
      [WINDOWS, ['unit/A.txt: changed-both unknown', 'unit/b.txt: remote']],
      [LINUX, ['unit/A.txt: remote', 'unit/a.txt: local', 'unit/b.txt: remote']],
    ] as const) {
      const workspace = new Workspace(system);
      workspace.files.set('unit/a.txt', 'mine');
      assert.deepEqual(texts(await workspace.compare(mine)), expected);
    }
  });
});

// ---- reading many files (§3.2, §9.2)

test('download: 1,000 files come in requests of limited size, and can be cancelled', async () => {
  await withServer({ packages: ['unit', 'unit.many'] }, async ({ server, mine }) => {
    const names = Array.from({ length: 1000 }, (_, i) => `file_with_a_usual_name_${i}.hdbprocedure`);
    await activate(mine, Object.fromEntries(names.map((name) => [name, `-- ${name}\n`])), 'unit.many');
    const { differences } = await new Workspace().compare(mine);
    const { create } = downloadPlan(differences);
    assert.equal(create.length, 1000);

    const requests = server.log.length;
    const read = new Map<string, string>();
    const files = create.map(({ file }) => file);
    await readFiles(mine, files, 'active', (contents) => contents.forEach((entry) => read.set(entry.file.name, entry.read.content.toString())));
    assert.equal(read.size, 1000);
    for (const name of names) assert.equal(read.get(name), `-- ${name}\n`);
    assert.ok(server.log.length - requests <= 25, `${server.log.length - requests} requests`);

    const abort = new AbortController();
    let before = 0;
    await assert.rejects(readFiles(mine, files, 'active', (contents) => {
      before += contents.length;
      abort.abort(new Error('cancelled by the test'));
    }, abort.signal));
    assert.ok(before > 0 && before < 1000, `${before} files before the end`);
  });
});

test('download: a file that is gone does not take the others with it, and all bytes stay', async () => {
  await withServer({}, async ({ mine }) => {
    const bytes = Buffer.from([0, 255, 13, 10, 45, 45, 66, 48, 13, 10]);
    await mine.write(fileOf('b.png'), bytes);
    await mine.write(fileOf('ü #x%.txt'), 'grün');
    const files = ['b.png', 'gone.txt', 'ü #x%.txt'].map((name) => fileOf(name));
    const read: [string, Buffer][] = [];
    await readFiles(mine, files, 'current', (contents) => void read.push(...contents.map((entry): [string, Buffer] => [entry.file.name, entry.read.content])));
    assert.deepEqual(read, [['b.png', bytes], ['ü #x%.txt', Buffer.from('grün')]]);
    const both = await mine.readMany([files[0], files[2]]);
    assert.deepEqual([...both.keys()], ['unit/b.png', 'unit/ü #x%.txt']);
    assert.deepEqual([both.get('unit/b.png')?.content, both.get('unit/b.png')?.etag], [bytes, (await mine.state(files[0])).etag]);
    assert.equal((await mine.readMany([])).size, 0);
  });
});

test('download: the names of one request fit into its header', () => {
  const sizes = (name: string): number[] => batchesOf(Array.from({ length: 120 }, () => fileOf(name))).map((batch) => batch.length);
  assert.deepEqual(sizes('a.txt'), [50, 50, 20]);
  // a letter outside of ASCII takes six characters
  assert.ok(sizes(`${'ü'.repeat(100)}.txt`).every((size) => size <= 9));
  // one name alone always goes
  assert.deepEqual(batchesOf([fileOf(`${'x'.repeat(9000)}.txt`)]).map((batch) => batch.length), [1]);
  assert.deepEqual(batchesOf([]), []);
});

test('download: a text keeps the line ends of the local file', () => {
  const ends = (content: string | Buffer, before?: string | Buffer): string => withLineEnds(Buffer.from(content), before === undefined ? undefined : Buffer.from(before)).toString('latin1');
  assert.equal(ends('a\nb\n', 'x\r\ny\r\n'), 'a\r\nb\r\n');
  assert.equal(ends('a\nb\n', 'x\ny\n'), 'a\nb\n');
  assert.equal(ends('a\nb\n', 'x\r\ny\n'), 'a\nb\n');
  assert.equal(ends('a\nb\n', 'x'), 'a\nb\n');
  assert.equal(ends('a\nb\n'), 'a\nb\n');
  // not a text on one of the sides, or a CR that the repository has
  assert.equal(ends(Buffer.from([255, 10]), 'x\r\n'), '\xff\n');
  assert.equal(ends('a\n', Buffer.from([255, 13, 10])), 'a\n');
  assert.equal(ends('a\rb\n', 'x\r\n'), 'a\rb\n');
  assert.equal(hashOf(withLineEnds(Buffer.from('ü\n'), Buffer.from('x\r\n'))), hashOf(Buffer.from('ü\n')));
  assert.deepEqual(['ü\n', '', 'a\0b'].map((content) => isText(Buffer.from(content))), [true, true, false]);
  assert.equal(isText(Buffer.from([255])), false);
});

// ---- several packages (§3.2, §9.6)

test('selection: a package or file inside of another package counts once', () => {
  const files = [fileOf('a.txt', 'a'), fileOf('b.txt', 'a.b.c'), fileOf('c.txt', 'ab'), fileOf('c.txt', 'ab'), fileOf('d.txt', 'x')];
  const { names, files: single } = withoutNested(['a.b', 'a', 'a', 'x.y', 'a.b.c'], files);
  assert.deepEqual([names, single.map(fileKey)], [['a', 'x.y'], ['ab/c.txt', 'x/d.txt']]);
  assert.deepEqual(withoutNested([], []), { names: [], files: [] });
});

test('selection: packages and files are compared together, and what is missing is named', async () => {
  await withServer({ packages: ['unit', 'unit.sub', 'unit.sub.low', 'unit.two'] }, async ({ server, mine, other }) => {
    await activate(other, { 'a.txt': 'a', 'b.txt': 'b' });
    await activate(other, { 'c.txt': 'c' }, 'unit.sub');
    await activate(other, { 'd.txt': 'd' }, 'unit.sub.low');
    await activate(other, { 'e.txt': 'e' }, 'unit.two');
    const workspace = new Workspace();
    workspace.files.set('unit.sub/c.txt', 'mine');
    const requests = server.log.length;
    const files = [fileOf('a.txt'), fileOf('d.txt', 'unit.sub.low'), fileOf('lost.txt'), fileOf('x.txt', 'unit.none')];
    const compared = await workspace.compare(mine, ['unit.sub', 'unit.sub.low', 'unit.gone'], undefined, files);
    assert.deepEqual(texts(compared), ['unit.sub.low/d.txt: remote', 'unit.sub/c.txt: changed-both unknown', 'unit/a.txt: remote']);
    assert.deepEqual([compared.missing, compared.gone.map(fileKey), compared.unreadable, compared.total], [['unit.gone'], ['unit/lost.txt', 'unit.none/x.txt'], [], 3]);
    // one list per package, and the content of the file that is there on both sides
    assert.equal(server.log.slice(requests).filter((line) => line.includes('depth=')).length, 4);
  });
});

test('list: all levels are read below packages that the user may not read, and those are named', async () => {
  const packages = ['top', 'top.closed', 'top.closed.mine', 'top.closed.mine.low', 'top.closed.theirs', 'top.empty'];
  await withServer({ packages, rights: { ME: ['top.closed.mine', 'top.empty'], OTHER: ['top'] } }, async ({ server, mine, other }) => {
    for (const name of packages) await activate(other, { 'a.txt': 'a' }, name);
    assert.deepEqual(await other.list('top', -1).then(({ files, unreadable }) => [files.length, unreadable]), [6, []]);
    const requests = server.log.length;
    const { files, packages: found, unreadable } = await mine.list('top', -1);
    assert.deepEqual(files.map(fileKey).sort(), ['top.closed.mine.low/a.txt', 'top.closed.mine/a.txt', 'top.empty/a.txt']);
    assert.deepEqual([[...found].sort(), unreadable], [['top.closed', 'top.closed.mine', 'top.closed.mine.low', 'top.empty'], ['top', 'top.closed']]);
    assert.equal(server.log.length - requests, 4 + 1, 'the login, and one list for each package that the server did not open');
    assert.deepEqual((await mine.list('top')).unreadable, [], 'a list of one level says nothing about rights');
    // the root is never opened, and is no package
    assert.deepEqual((await other.list('', -1)).unreadable, []);

    // local files that the list cannot say anything about are no differences
    const workspace = new Workspace();
    for (const name of ['top.closed', 'top.closed.theirs', 'top.closed.mine']) workspace.files.set(`${name}/new.txt`, 'mine');
    const compared = await workspace.compare(mine, ['top']);
    assert.deepEqual([texts(compared).filter((line) => line.includes('new')), compared.unreadable], [['top.closed.mine/new.txt: local'], ['top', 'top.closed']]);
  });
});

test('list: a package without content is not taken for one that the user may not read', async () => {
  await withServer({ packages: ['unit', 'unit.empty', 'unit.empty.low'] }, async ({ mine }) => {
    const { packages, unreadable } = await mine.list('unit', -1);
    assert.deepEqual([packages, unreadable], [['unit.empty', 'unit.empty.low'], []]);
  });
});

// ---- versions (§9.4)

test('versions: the active ones are listed with their user, and each can be read', async () => {
  await withServer({}, async ({ mine, other }) => {
    const file = fileOf('a.txt');
    await activate(mine, { 'a.txt': 'one' });
    await activate(other, { 'a.txt': 'two' });
    await mine.write(file, 'inactive');
    const { current, versions } = await mine.versions(file);
    assert.deepEqual([current.active, current.version], [false, 3]);
    assert.deepEqual(versions.map(({ version, activatedBy, deleted }) => `${version} ${activatedBy} ${deleted}`), ['2 OTHER false', '1 ME false']);
    assert.ok(versions.every(({ activatedAt }) => typeof activatedAt === 'number'));
    assert.deepEqual(await Promise.all(([1, 2, 'active', 'current'] as const).map(async (version) => (await mine.read(file, version)).content.toString())), ['one', 'two', 'two', 'inactive']);
    await assert.rejects(mine.read(file, 9), /not/i);

    await other.delete(file, { activate: true });
    await activate(other, { 'a.txt': 'again' });
    assert.deepEqual((await other.versions(file)).versions.map(({ version, deleted }) => `${version} ${deleted}`), ['4 false', '3 true', '2 false', '1 false']);
  });
});
