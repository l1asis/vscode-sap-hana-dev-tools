/** Files of the workspace and the XS Classic repository (`docs/specs/connectivity/xsc-repository.md` §8), against a stand-in server on this computer. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { rangeOfFinding } from '../src/connectivity/finding-position';
import { createHttpClient } from '../src/connectivity/node-http';
import { Repository, type ActivationResult } from '../src/connectivity/repository';
import { fileKey, type RepositoryFile } from '../src/connectivity/repository-names';
import {
  activateFiles,
  activateInactive,
  assignedLists,
  changeChoice,
  checkChange,
  checkFiles,
  compareFiles,
  deleteFile,
  inactiveFiles,
  messageOf,
  needsActivation,
  recognize,
  saveFiles,
  type LocalFile,
} from '../src/connectivity/repository-sync';
import { RestSession } from '../src/connectivity/rest-session';
import { hashOf, VersionFile, type VersionRecord, type VersionStore } from '../src/connectivity/version-store';
import { repositoryServer, type RepositoryServer, type RepositoryServerOptions } from './helpers/repository-server';

interface Opened {
  readonly server: RepositoryServer;
  readonly mine: Repository;
  /** The same repository for another user. */
  readonly other: Repository;
  readonly store: VersionStore;
}

const memoryStore = (): VersionStore => {
  const records = new Map<string, VersionRecord>();
  return { get: (key) => records.get(key), set: (key, record) => void (record ? records.set(key, record) : records.delete(key)) };
};

async function withServer(options: RepositoryServerOptions, run: (opened: Opened) => Promise<void>): Promise<void> {
  const server = await repositoryServer({ users: { ME: 'a', OTHER: 'b' }, ...options });
  const as = (user: string, password: string): Repository => new Repository(new RestSession(createHttpClient({ url: server.url, user, password })));
  try {
    await run({ server, mine: as('ME', 'a'), other: as('OTHER', 'b'), store: memoryStore() });
  } finally {
    await server.close();
  }
}

const fileOf = (name: string, folder = 'unit'): RepositoryFile => ({ package: folder, name });
const local = (name: string, content: string, folder = 'unit'): LocalFile => ({ file: fileOf(name, folder), key: `mem://ws/${folder}/${name}`, content: Buffer.from(content) });
const OK: ActivationResult = { ok: true, findings: [] };

/** Compares and activates, as the command does when there is no conflict. */
async function activate({ mine, store }: Opened, ...files: LocalFile[]): Promise<ActivationResult> {
  return activateFiles(mine, (await compareFiles(mine, files, store)).filter(needsActivation), store);
}
async function activateAs(repository: Repository, file: RepositoryFile, content: string): Promise<void> {
  await repository.write(file, content);
  assert.deepEqual(await repository.activate([file]), OK);
}
const differenceOf = async ({ mine, store }: Opened, file: LocalFile): Promise<string> => {
  const [{ difference, own, recorded }] = await compareFiles(mine, [file], store);
  return `${difference} ${own}${recorded ? ' recorded' : ''}`;
};

// ---- comparison (§8.2)

test('comparison: without a record only an equal content is safe', async () => {
  await withServer({}, async (opened) => {
    assert.equal(await differenceOf(opened, local('a.txt', 'one')), 'new none');
    assert.equal(await differenceOf(opened, local('a.txt', 'one', 'unit.not.there')), 'new none');
    await activateAs(opened.other, fileOf('a.txt'), 'one\ntwo');
    assert.equal(await differenceOf(opened, local('a.txt', 'three')), 'conflict none');
    // the line ends of Windows are no difference
    assert.equal(await differenceOf(opened, local('a.txt', 'one\r\ntwo')), 'same none');
    assert.equal(await differenceOf(opened, local('a.txt', 'one\ntwo')), 'same none recorded');
    assert.equal(await differenceOf(opened, local('a.txt', 'three')), 'changed none recorded');
  });
});

test('comparison: a newer version, a deletion and a file that belongs to another package', async () => {
  await withServer({}, async (opened) => {
    const { server, other, store } = opened;
    const file = local('a.txt', 'one');
    assert.deepEqual(await activate(opened, file), OK);
    // the record answers without a request for the content
    const requests = server.log.length;
    assert.equal(await differenceOf(opened, file), 'same none recorded');
    assert.deepEqual(server.log.slice(requests), ['GET /file/unit?depth=1']);
    await activateAs(other, file.file, 'theirs');
    assert.equal(await differenceOf(opened, file), 'conflict none recorded');
    assert.equal(await differenceOf(opened, local('a.txt', 'theirs')), 'same none recorded');
    await other.delete(file.file, { activate: true });
    assert.equal(await differenceOf(opened, file), 'conflict none recorded');
    // after a change of the root the entry is about another file
    store.set(file.key, { ...store.get(file.key)!, file: 'old.unit/a.txt' });
    assert.equal(await differenceOf(opened, file), 'new none');
  });
});

test('comparison: the inactive version of the user counts until another one is activated', async () => {
  await withServer({}, async (opened) => {
    const { mine, other, store } = opened;
    const file = local('a.txt', 'one');
    await activateAs(other, file.file, 'one');
    await saveFiles(mine, await compareFiles(mine, [file], store), store);
    const changed = local('a.txt', 'mine');
    await saveFiles(mine, await compareFiles(mine, [changed], store), store);
    assert.equal(await differenceOf(opened, changed), 'same live recorded');
    // others do not see it
    assert.equal((await other.read(file.file)).content.toString(), 'one');
    await activateAs(other, file.file, 'theirs');
    assert.equal(await differenceOf(opened, changed), 'conflict stale recorded');
    await assert.rejects(saveFiles(mine, await compareFiles(mine, [changed], store), store), /a\.txt .*older than the active one/);
  });
});

// ---- operations (§8.3)

test('check: nothing stays, and the active version is not changed', async () => {
  await withServer({}, async ({ server, mine }) => {
    await activateAs(mine, fileOf('a.txt'), 'one');
    await mine.write(fileOf('a.txt'), 'inactive');
    const { ok, findings } = await checkFiles(mine, [local('a.txt', 'error(1)'), local('new.txt', 'fine')]);
    assert.equal(ok, false);
    assert.deepEqual(findings.map((f) => `${fileKey(f.file!)} ${f.location}`), ['unit/a.txt line 1 position 2']);
    assert.deepEqual(await checkFiles(mine, [local('a.txt', 'two')]), OK);
    assert.equal(server.active('unit/a.txt'), 'one');
    assert.deepEqual(server.inactive(), ['ME||unit/a.txt']);
    // also when the files cannot be written
    await assert.rejects(checkFiles(mine, [local('a.txt', 'x'), local('b.txt', 'x', 'unit.none')]), /REPO\.EDIT/);
    assert.deepEqual(server.inactive(), ['ME||unit/a.txt']);
  });
});

test('activation: files of new packages become active in one request', async () => {
  await withServer({}, async (opened) => {
    const { server, store } = opened;
    const files = [local('a.txt', 'a'), local('b.txt', 'b', 'unit.x.y'), local('c.txt', 'c', 'unit.x')];
    assert.deepEqual(await activate(opened, ...files), OK);
    assert.deepEqual([...server.packages], ['unit', 'unit.x', 'unit.x.y']);
    assert.deepEqual(files.map(({ file }) => server.active(fileKey(file).replace(/\.(?=.*\/)/g, '/'))), ['a', 'b', 'c']);
    assert.equal(server.log.filter((line) => line === 'PUT /file?parts=meta').length, 1);
    assert.deepEqual(server.inactive(), []);
    assert.ok(files.every(({ key }) => store.get(key)));
    assert.deepEqual(await activate(opened, ...files), OK);
    assert.equal(server.log.filter((line) => line === 'PUT /file?parts=meta').length, 1);
  });
});

test('activation: a failed one leaves the active versions and no inactive ones', async () => {
  await withServer({}, async (opened) => {
    const { server, store } = opened;
    const [first, second] = [local('a.txt', 'one'), local('b.txt', 'one')];
    await activate(opened, first, second);
    const before = store.get(first.key);
    const { ok, findings } = await activate(opened, local('a.txt', 'two'), local('b.txt', 'error(2)'));
    assert.equal(ok, false);
    assert.equal(findings.length, 2);
    // an error in an object that nobody sent
    const broken = await activate(opened, local('a.txt', 'breaks(unit/V.hdbview)'));
    assert.deepEqual(broken.findings.map(({ file }) => file), [fileOf('V.hdbview')]);
    assert.deepEqual([server.active('unit/a.txt'), server.active('unit/b.txt')], ['one', 'one']);
    assert.deepEqual(server.inactive(), []);
    assert.equal(store.get(first.key), before);
    // the check is about the file alone
    assert.deepEqual(await checkFiles(opened.mine, [local('a.txt', 'breaks(unit/V.hdbview)')]), OK);
  });
});

test('activation: an inactive version of the user is used up, and stays after a failure', async () => {
  await withServer({}, async (opened) => {
    const { server, mine, store } = opened;
    await activate(opened, local('a.txt', 'one'));
    await saveFiles(mine, await compareFiles(mine, [local('a.txt', 'two')], store), store);
    assert.equal((await activate(opened, local('a.txt', 'error(1)'))).ok, false);
    assert.deepEqual([server.active('unit/a.txt'), server.inactive()], ['one', ['ME||unit/a.txt']]);
    // saved and not changed since
    await saveFiles(mine, await compareFiles(mine, [local('a.txt', 'three')], store).then((files) => files.map((f) => ({ ...f, difference: 'changed' as const }))), store);
    assert.equal(await differenceOf(opened, local('a.txt', 'three')), 'same live recorded');
    assert.deepEqual(await activate(opened, local('a.txt', 'three')), OK);
    assert.deepEqual([server.active('unit/a.txt'), server.inactive()], ['three', []]);
    assert.equal(await differenceOf(opened, local('a.txt', 'three')), 'same none recorded');
  });
});

test('activation: a version that came after the comparison is not overwritten', async () => {
  await withServer({}, async (opened) => {
    const { server, mine, other, store } = opened;
    await activate(opened, local('a.txt', 'one'));
    const compared = await compareFiles(mine, [local('a.txt', 'two')], store);
    await activateAs(other, fileOf('a.txt'), 'theirs');
    await assert.rejects(activateFiles(mine, compared, store), /another version/);
    assert.deepEqual([server.active('unit/a.txt'), server.inactive()], ['theirs', []]);
    // the user decided to overwrite it
    const [again] = await compareFiles(mine, [local('a.txt', 'two')], store);
    assert.equal(again.difference, 'conflict');
    assert.deepEqual(await activateFiles(mine, [again], store), OK);
    assert.equal(server.active('unit/a.txt'), 'two');
  });
});

test('activation: an old inactive version does not stop it, unless another file needs the default workspace', async () => {
  await withServer({}, async (opened) => {
    const { server, mine, other, store } = opened;
    await activate(opened, local('a.txt', 'one'), local('b.txt', 'one'));
    await saveFiles(mine, await compareFiles(mine, [local('a.txt', 'old')], store), store);
    await activateAs(other, fileOf('a.txt'), 'theirs');
    await saveFiles(mine, await compareFiles(mine, [local('b.txt', 'two')], store), store);
    await assert.rejects(activateFiles(mine, await compareFiles(mine, [local('a.txt', 'x'), local('b.txt', 'two')], store), store), /a\.txt .*on its own/);
    assert.deepEqual(await activateFiles(mine, await compareFiles(mine, [local('a.txt', 'x')], store), store), OK);
    assert.equal(server.active('unit/a.txt'), 'x');
    assert.equal(await differenceOf(opened, local('a.txt', 'x')), 'same stale recorded');
    assert.deepEqual(await activate(opened, local('a.txt', 'x'), local('b.txt', 'two')), OK);
    assert.equal(server.active('unit/b.txt'), 'two');
  });
});

test('deletion: the active file goes, also with an inactive version of the user', async () => {
  await withServer({}, async (opened) => {
    const { server, mine, store } = opened;
    const remove = async (file: LocalFile): Promise<ActivationResult> => deleteFile(mine, (await compareFiles(mine, [file], store))[0], store);
    const file = local('a.txt', 'one');
    await activate(opened, file);
    assert.deepEqual(await remove(file), OK);
    assert.deepEqual([server.active('unit/a.txt'), server.inactive(), store.get(file.key)], [undefined, [], undefined]);

    await activate(opened, file);
    await saveFiles(mine, await compareFiles(mine, [local('a.txt', 'two')], store), store);
    assert.deepEqual(await remove(local('a.txt', 'two')), OK);
    assert.deepEqual([server.active('unit/a.txt'), server.inactive()], [undefined, []]);

    // never activated
    await saveFiles(mine, await compareFiles(mine, [file], store), store);
    assert.deepEqual(await remove(file), OK);
    assert.deepEqual(server.inactive(), []);

    // a deletion that waits
    await activate(opened, file);
    await mine.delete(file.file, { activate: false });
    assert.equal(await differenceOf(opened, file), 'conflict live recorded');
    assert.deepEqual(await remove(file), OK);
    assert.equal(server.active('unit/a.txt'), undefined);
  });
});

test('deletion: after a failure the inactive version is there again', async () => {
  await withServer({ changeTracking: true }, async ({ server, mine, store }) => {
    const change = { changeId: await mine.createChangeList('made up') };
    await activateFiles(mine, await compareFiles(mine, [local('a.txt', 'one')], store), store, { change });
    const [untouched] = await compareFiles(mine, [local('a.txt', 'one')], store);
    assert.equal((await deleteFile(mine, untouched, store)).ok, false);
    assert.deepEqual(server.inactive(), []);
    await saveFiles(mine, await compareFiles(mine, [local('a.txt', 'two')], store), store);
    const [saved] = await compareFiles(mine, [local('a.txt', 'two')], store);
    // the file is in a change list that the request does not name
    assert.equal((await deleteFile(mine, saved, store)).ok, false);
    assert.equal((await mine.read(fileOf('a.txt'))).content.toString(), 'two');
    assert.equal(server.active('unit/a.txt'), 'one');
  });
});

test('activation: removed files go with it in one request, or nothing changes', async () => {
  await withServer({}, async (opened) => {
    const { server, mine, other, store } = opened;
    const [old, kept] = [local('old.txt', 'old'), local('kept.txt', 'one')];
    assert.deepEqual(await activate(opened, old, kept), OK);
    const run = async (text: string): Promise<ActivationResult> => {
      const files = await compareFiles(mine, [local('new.txt', 'new'), local('kept.txt', text)], store);
      return activateFiles(mine, files, store, {}, await compareFiles(mine, [old], store));
    };
    assert.equal((await run('error(1)')).ok, false);
    assert.deepEqual([server.active('unit/old.txt'), server.active('unit/kept.txt'), server.active('unit/new.txt'), server.inactive()], ['old', 'one', undefined, []]);
    // an inactive version of the user is there again after a failure
    await saveFiles(mine, await compareFiles(mine, [local('old.txt', 'mine')], store), store);
    assert.equal((await run('error(1)')).ok, false);
    assert.equal((await mine.read(old.file, 'current')).content.toString(), 'mine');

    const activations = (): number => server.log.filter((line) => line === 'PUT /file?parts=meta').length;
    const before = activations();
    assert.deepEqual(await run('two'), OK);
    assert.equal(activations(), before + 1);
    assert.deepEqual([server.active('unit/old.txt'), server.active('unit/kept.txt'), server.active('unit/new.txt')], [undefined, 'two', 'new']);
    assert.deepEqual([store.get(old.key), store.get(kept.key)?.hash], [undefined, hashOf(Buffer.from('two'))]);

    // someone changed the file since the comparison
    const [compared] = await compareFiles(mine, [kept], store);
    await activateAs(other, kept.file, 'theirs');
    await assert.rejects(activateFiles(mine, [], store, {}, [compared]));
    assert.equal(server.active('unit/kept.txt'), 'theirs');
  });
});

test('comparison: a version is known when it is the one of an earlier commit', async () => {
  await withServer({}, async (opened) => {
    const { mine, other, store } = opened;
    await activateAs(other, fileOf('a.txt'), 'one\n');
    await activateAs(other, fileOf('b.txt'), 'theirs');
    const files = [local('a.txt', 'two'), local('b.txt', 'two')];
    const compared = await compareFiles(mine, files, store);
    const base = hashOf(Buffer.from('one\r\n'));
    assert.deepEqual(recognize(compared, () => ['made up', base], store).map(({ difference, recorded }) => `${difference} ${recorded}`), ['changed true', 'conflict false']);
    assert.deepEqual(recognize(compared, () => [], store).map(({ difference }) => difference), ['conflict', 'conflict']);
    // from now on, the record knows it
    assert.equal(await differenceOf(opened, files[0]), 'changed none recorded');
  });
});

test('inactive files: they are activated as they are, deletions included', async () => {
  await withServer({ packages: ['unit', 'unit.sub'] }, async (opened) => {
    const { server, mine, other, store } = opened;
    const [saved, gone] = [local('a.txt', 'one'), local('b.txt', 'b', 'unit.sub')];
    await activate(opened, gone);
    await saveFiles(mine, await compareFiles(mine, [saved], store), store);
    await mine.delete(gone.file, { activate: false });
    await other.write(fileOf('theirs.txt'), 'x');
    const files = await inactiveFiles(mine, 'unit');
    assert.deepEqual(files.map((f) => `${fileKey(f)} ${f.deleted}`), ['unit.sub/b.txt true', 'unit/a.txt false']);
    assert.deepEqual(await activateInactive(mine, files, [saved, gone], store), OK);
    assert.deepEqual([server.active('unit/a.txt'), server.active('unit/sub/b.txt'), server.inactive()], ['one', undefined, ['OTHER||unit/theirs.txt']]);
    assert.equal(await differenceOf(opened, saved), 'same none recorded');
    assert.deepEqual(await inactiveFiles(mine, 'unit'), []);
  });
});

test('regeneration: only active files, and nothing is written', async () => {
  await withServer({}, async (opened) => {
    await activate(opened, local('a.txt', 'one'));
    assert.deepEqual(await opened.mine.regenerate([fileOf('a.txt')]), OK);
    assert.deepEqual(opened.server.regenerated, ['unit/a.txt']);
    await assert.rejects(opened.mine.regenerate([fileOf('none.txt')]), /does not exist/);
  });
});

// ---- change lists (§4)

test('change lists: a file stays in its open list, and a check changes no list', async () => {
  await withServer({}, async ({ mine }) => {
    assert.equal(await assignedLists(mine, [fileOf('a.txt')]), undefined);
    assert.equal(await checkChange(mine, [fileOf('a.txt')], 'ME'), undefined);
  });
  await withServer({ changeTracking: true }, async (opened) => {
    const { server, mine, other, store } = opened;
    const [a, b] = [local('a.txt', 'one'), local('b.txt', 'one')];
    // no list: a new one that is released at once
    assert.deepEqual(await activate(opened, a), OK);
    assert.deepEqual(Object.values(server.changeLists()), [{ description: '', released: true, files: ['unit/a.txt'] }]);
    assert.deepEqual(await assignedLists(mine, [a.file, b.file]), new Map());

    const id = await mine.createChangeList('made up');
    assert.deepEqual(await mine.openChangeLists('ME'), [{ id, description: 'made up', createdBy: 'ME' }]);
    const changed = local('a.txt', 'two');
    assert.deepEqual(await activateFiles(mine, await compareFiles(mine, [changed], store), store, { change: { changeId: id } }), OK);
    assert.deepEqual(await assignedLists(mine, [a.file, b.file]), new Map([['unit/a.txt', { id, own: true }]]));
    assert.deepEqual(await assignedLists(other, [a.file]), new Map([['unit/a.txt', { id, own: false }]]));

    const refused = await checkFiles(mine, [local('a.txt', 'three'), b]);
    assert.equal(messageOf(refused.findings[0]), `The file is in the open change list ${id}, and can only be activated with it.`);
    const before = server.changeLists();
    for (const repository of [mine, other]) {
      const change = await checkChange(repository, [a.file, b.file], repository === mine ? 'ME' : 'OTHER');
      assert.deepEqual(change, changeChoice(new Map([['unit/a.txt', { id, own: true }]]), id));
      assert.deepEqual(await checkFiles(repository, [local('a.txt', 'three'), b], { change }), OK);
    }
    assert.deepEqual(server.changeLists(), before);
    const second = await mine.createChangeList('second');
    const change = changeChoice((await assignedLists(mine, [a.file, b.file]))!, second);
    assert.deepEqual(await activateFiles(mine, await compareFiles(mine, [local('a.txt', 'three'), b], store), store, { change }), OK);
    assert.deepEqual([server.changeLists()[id].files, server.changeLists()[second].files], [['unit/a.txt'], ['unit/b.txt']]);
  });
});

test('messages: an old inactive version is explained', () => {
  const finding = { location: '', severity: 3 };
  assert.match(messageOf({ ...finding, code: 40129, message: 'made up' }), /cannot be activated any more/);
  assert.match(messageOf({ ...finding, code: 40193, message: 'made up' }), /open change list/);
  assert.equal(messageOf({ ...finding, code: 40117, message: 'made up' }), 'made up');
});

// ---- record of the versions (§8.1)

test('record: it is kept per repository, and a damaged file is replaced', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hanasql-versions-'));
  const file = path.join(dir, 'new', 'repository-versions.json');
  const entry = { file: 'unit/a.txt', etag: '1', hash: hashOf(Buffer.from('a')) };
  try {
    const first = new VersionFile(file);
    (await first.of('https://dev.test')).set('mem://ws/a.txt', entry);
    (await first.of('https://qa.test')).set('mem://ws/a.txt', { ...entry, etag: '2' });
    (await first.of('https://qa.test')).set('mem://ws/b.txt', entry);
    (await first.of('https://qa.test')).set('mem://ws/b.txt', undefined);
    await Promise.all([first.save(), first.save()]);
    const second = new VersionFile(file);
    assert.deepEqual((await second.of('https://dev.test')).get('mem://ws/a.txt'), entry);
    assert.equal((await second.of('https://qa.test')).get('mem://ws/a.txt')?.etag, '2');
    assert.equal((await second.of('https://qa.test')).get('mem://ws/b.txt'), undefined);
    assert.equal((await second.of('https://other.test')).get('mem://ws/a.txt'), undefined);
    for (const damaged of ['{', '[]', '{"version":1,"repositories":{"https://dev.test":{"mem://ws/a.txt":{"etag":5}}}}', '{"version":2}']) {
      fs.writeFileSync(file, damaged);
      const third = new VersionFile(file);
      assert.equal((await third.of('https://dev.test')).get('mem://ws/a.txt'), undefined, damaged);
      (await third.of('https://dev.test')).set('mem://ws/a.txt', entry);
      await third.save();
      assert.deepEqual((await new VersionFile(file).of('https://dev.test')).get('mem://ws/a.txt'), entry);
    }
    const temporary = new VersionFile(undefined);
    (await temporary.of('x')).set('k', entry);
    await temporary.save();
    assert.deepEqual((await temporary.of('x')).get('k'), entry);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('record: the hash ignores the line ends of a text only', () => {
  const [windows, unix] = [Buffer.from('ä\r\nb\r'), Buffer.from('ä\nb\r')];
  assert.equal(hashOf(windows), hashOf(unix));
  const binary = Buffer.from([0xff, 0x0d, 0x0a]);
  assert.notEqual(hashOf(binary), hashOf(Buffer.from([0xff, 0x0a])));
  // a view into a larger buffer
  assert.equal(hashOf(new Uint8Array(Buffer.concat([windows, windows]).buffer.slice(0)).subarray(0, 0)), hashOf(Buffer.alloc(0)));
});

// ---- positions (§8.4)

test('positions: every form marks the word that is meant', () => {
  const marked = (name: string, text: string, message: string, location = ''): string => {
    const { line, start, end } = rangeOfFinding({ message, location }, name, text);
    return `${line + 1}:${text.split(/\r?\n/)[line].slice(start, end)}`;
  };
  assert.equal(marked('a.xsjs', 'var a;\n\tfoo bar;', 'made up line 2 position 6'), '2:bar');
  assert.equal(marked('a.xsodata', 'service {\r\n  "x" as "y"\r\n}', 'made up line: 2, column: 7'), '2:as');
  assert.equal(marked('p.hdbprocedure', 'BEGIN\n  ä := wrong;\nEND', 'made up: line 2 col 8 (at pos 13)'), '2:wrong');
  // bytes, after the word
  assert.equal(marked('t.hdbtable', 'a;\nöö wrong = 1;', 'made up', 'row: 2 column: 10'), '2:wrong');
  assert.equal(marked('v.calculationview', '<a>\n <b c="1"/>\n</a>', 'made up lineNumber=2 columnNumber: 2'), '2:b');
  assert.equal(marked('t.hdbtextconfig', 'one\n  two words  ', 'made up line 2'), '2:two words');
  // a position in a statement that nobody sees
  assert.equal(marked('r.hdbrole', 'role a::r {\n  x;\n}', 'made up: line 3 col 1'), '1:role a::r {');
  // a position outside of the file, and none
  assert.equal(marked('a.xsjs', 'one\ntwo', 'made up line 9 position 1'), '2:two');
  assert.equal(marked('a.xsjs', 'one\ntwo', 'made up line 2 position 90'), '2:two');
  assert.equal(marked('a.hdbview', 'one\ntwo', 'made up'), '1:one');
  assert.equal(marked('a.hdbview', '', 'made up'), '1:');
});

test('positions: without one, a name that stands once in the file is marked', () => {
  const view = 'schema="S";\nquery="select * from \\"S\\".\\"unit::T\\"";\n';
  const at = (message: string, text = view): number => rangeOfFinding({ message, location: '' }, 'v.hdbview', text).line + 1;
  assert.equal(at('made up "unit::T" made up'), 2);
  assert.equal(at("made up 'unit::T'"), 2);
  assert.equal(at('made up unit::T made up'), 2);
  assert.equal(at('made up "S"."unit::T"'), 2);
  // twice, or a part of a longer name
  assert.equal(at('made up "unit::T"', `${view}unit::T`), 1);
  assert.equal(at('made up "unit::T"', 'x\nunit::T2'), 1);
});

test('positions: an object that does not exist is marked at its name', () => {
  const at = (object: string, body: string, message = `made up: SqlScript; ${object}: symbol not found`): string => {
    const text = `PROCEDURE "SHOP"."unit::p" (IN id INTEGER) AS\nBEGIN\n${body}\nEND`;
    const { line, start, end } = rangeOfFinding({ message, location: '' }, 'p.hdbprocedure', text);
    return `${line - 1}:${text.split(/\r?\n/)[line].slice(start, end)}`;
  };
  const none = '-1:PROCEDURE "SHOP"."unit::p" (IN id INTEGER) AS';
  // with and without quotes and schema
  assert.equal(at('SHOP.ORDER', 'UPDATE "SHOP"."ORDER"\n SET A = 1;'), '1:"SHOP"."ORDER"');
  assert.equal(at('SHOP.ORDERS', '\nUPDATE shop.Orders SET A = 1;'), '2:shop.Orders');
  assert.equal(at('SHOP.ORDER', 'UPDATE "ORDER" SET A = 1;'), '1:"ORDER"');
  assert.equal(at('SHOP.ORDERS', 'UPDATE orders SET A = 1;'), '1:orders');
  assert.equal(at('SHOP.TT', 'DECLARE lt "TT";'), '1:"TT"');
  // names with other characters
  for (const name of ['unit.db::ORDER', 'unit::Data.Order', 'My Order', 'my.Order', 'Größe', '/BIC/ORDER', 'T', 'line 1']) {
    assert.equal(at(`SHOP.${name}`, `\r\nUPDATE "SHOP"."${name}" SET A = 1;`), `2:"SHOP"."${name}"`);
  }
  assert.equal(at('SHOP.A"B', 'UPDATE "SHOP"."A""B" SET A = 1;'), '1:"SHOP"."A""B"');
  // the first of several places, and not in a comment, a string, a column, an alias or a variable
  assert.equal(at('SHOP.ORDER', '-- "SHOP"."ORDER"\na = \'SHOP.ORDER\';\nb = SELECT * FROM "SHOP"."ORDER";\nDELETE FROM "SHOP"."ORDER";'), '3:"SHOP"."ORDER"');
  assert.equal(at('SHOP.ORDERS', 'a = SELECT orders, x.orders FROM x AS orders;\nb = SELECT :orders FROM orders;'), '2:orders');
  assert.equal(at('SHOP.ORDERS', 'a = SELECT orders FROM orders;\nb = SELECT * FROM shop.orders;'), '2:shop.orders');
  assert.equal(at('SHOP.ORDER', 'a = SELECT * FROM "SHOP"\n  ."ORDER";'), '2:"ORDER"');
  // another object, another case, several places that are no table, and none
  assert.equal(at('SHOP.ORDER', 'UPDATE "OTHER"."ORDER" SET A = 1;'), none);
  assert.equal(at('SHOP_1.ORDER_1', 'UPDATE "OTHER"."ORDER_1" SET A = 1;'), none);
  assert.equal(at('SHOP.ORDER', 'UPDATE "SHOP"."Order" SET A = 1;'), none);
  assert.equal(at('SHOP.ORDERS', 'a = SELECT orders AS orders FROM x;'), none);
  assert.equal(at('SHOP.ORDER', ''), none);
  // a name with a dot in another message
  assert.equal(at('', 'UPDATE "SHOP"."ORDER" SET A = 1;', 'made up in SHOP.ORDER'), none);
});
