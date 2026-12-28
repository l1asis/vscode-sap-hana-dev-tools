/** The import of an export of SAP HANA studio (docs/specs/connectivity/connections.md §7), from the file to the settings. */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { withDriver, type Logins } from './driver';
import { test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';

const EXPORT = path.resolve(__dirname, '../../../test/fixtures/connectivity/landscape.xml');
const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql');
const listOf = (place: 'globalValue' | 'workspaceValue'): Record<string, unknown>[] | undefined => settings().inspect<Record<string, unknown>[]>('connections')?.[place];
const setUser = (list: unknown[] | undefined): Thenable<void> => settings().update('connections', list, vscode.ConfigurationTarget.Global);
const setWorkspace = (list: unknown[] | undefined): Thenable<void> => settings().update('connections', list, vscode.ConfigurationTarget.Workspace);

/** Runs the command on a file, with the answers in their order. `undefined` leaves the choice of the file. */
async function run(file: string | undefined, answers: Answer[]): Promise<Prompts & Logins> {
  const window = vscode.window as unknown as Record<string, unknown>;
  const before = window.showOpenDialog;
  window.showOpenDialog = async () => file && [vscode.Uri.file(file)];
  try {
    return await withDriver(() => answering(answers, () => vscode.commands.executeCommand('hanasql.importConnections')));
  } finally {
    window.showOpenDialog = before;
  }
}

test('connections import: all systems are saved in one change, with roles and without a login', async () => {
  let changes = 0;
  const listener = vscode.workspace.onDidChangeConfiguration((event) => event.affectsConfiguration('hanasql.connections') && changes++);
  try {
    const seen = await run(EXPORT, ['*', 'development', 'Import Without Encryption', 'Accept Any Certificate', 'TENANT1@B07', 'productive', 'Import 12 Connections']);
    assert.deepEqual([seen.logins, seen.prompts], [[], []]);
    assert.ok(seen.picks[0].includes('TENANT1@B07|USER_C at hana-b.example.com:30713 / TENANT1'), seen.picks[0].join('\n'));
    assert.equal(seen.messages.at(-1), 'SAP HANA: 12 connections imported. The passwords are asked for when you connect.');
    assert.match(seen.details.at(-1) ?? '', /^I10: not imported, .*operating system/);
    const saved = listOf('globalValue') ?? [];
    assert.equal(saved.length, 12);
    const of = (name: string): unknown => saved.find((c) => c.name === name);
    assert.deepEqual(of('A01'), { name: 'A01', host: 'hana-a.example.com', instanceNumber: '01', user: 'USER_A', role: 'development', tls: { enabled: false } });
    assert.deepEqual(of('TENANT1@B07'), { name: 'TENANT1@B07', host: 'hana-b.example.com', instanceNumber: '07', database: 'TENANT1', user: 'USER_C', role: 'productive', tls: { enabled: false } });
    assert.deepEqual(of('L13'), { name: 'L13', host: 'hana-l.example.com', instanceNumber: '13', user: 'USER_L', role: 'development', tls: { validateCertificate: false } });
    assert.equal(changes, 1);

    const again = await run(EXPORT, []);
    assert.equal(again.messages[0], 'SAP HANA: no system of the file can be imported.');
    assert.equal(again.details[0].match(/saved already/g)?.length, 12);
    assert.deepEqual(listOf('globalValue'), saved);
  } finally {
    listener.dispose();
    await setUser(undefined);
  }
});

test('connections import: it adds to the list of the workspace, with free names and encryption', async () => {
  const mine = { name: 'A01', host: 'other.test', port: 30015, user: 'TESTER', role: 'test' };
  const broken = { name: 'A01 (USER_A)', note: 'an entry that is not valid stays' };
  await setUser([mine]);
  await setWorkspace([broken]);
  try {
    const seen = await run(EXPORT, ['A01', 'test', 'Turn On Encryption', 'Save in', 'Import 1 Connection']);
    assert.match(seen.picks[2].join('\n'), /A01 \(USER_A\) 2\|test$/m);
    assert.deepEqual(listOf('workspaceValue'), [broken, { name: 'A01 (USER_A) 2', host: 'hana-a.example.com', instanceNumber: '01', user: 'USER_A', role: 'test' }]);
    assert.deepEqual(listOf('globalValue'), [mine]);
  } finally {
    await setWorkspace(undefined);
    await setUser(undefined);
  }
});

test('connections import: a message names the systems whose certificate has to hold the host now', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hana-import-'));
  try {
    const file = path.join(dir, 'landscape.xml');
    const system = (sid: string, checked: string): string =>
      `<sapsystem databasetype="SINGLEDB" hostname="${sid}.test" instancenumber="0" ssl="true" systemname="${sid}" username="U"><jdbc hostname_crtf="*"${checked}/></sapsystem>`;
    fs.writeFileSync(file, `<navigator version="1.2"><sapsystems>${system('N01', ' validate_crtf="true"')}${system('N02', '')}</sapsystems></navigator>`);
    const seen = await run(file, ['*', 'test', 'Accept Any Certificate', 'Import 2 Connections']);
    assert.equal(seen.details.at(-1), 'N01 (U): the certificate has to hold the name of the host now, studio accepts any name');
    assert.deepEqual((listOf('globalValue') ?? []).map(({ tls }) => tls), [undefined, { validateCertificate: false }]);
  } finally {
    await setUser(undefined);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('connections import: leaving any step saves nothing', async () => {
  await run(undefined, []);
  for (const answers of [
    [undefined],
    ['*', undefined],
    ['*', 'test', undefined],
    ['*', 'test', 'Turn On Encryption', undefined],
    ['*', 'test', 'Turn On Encryption', 'Check Certificates', undefined],
    ['*', 'test', 'Turn On Encryption', 'Check Certificates', 'A01', 'productive', undefined, 'Discard'],
  ]) {
    await run(EXPORT, answers);
    assert.equal(listOf('globalValue'), undefined, JSON.stringify(answers));
  }
});

test('connections import: a file that is none gives the reason', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hana-import-'));
  try {
    const cases: [string, RegExp][] = [
      ['<other/>', /not a list of systems from SAP HANA studio/],
      ['<navigator><sapsystems></navigator>', /damaged: line 1/],
      ['<navigator><tree/><sapsystems/></navigator>', /no systems/],
      [' '.repeat(10 * 1024 * 1024 + 1), /more than 10 MB/],
    ];
    for (const [text, reason] of cases) {
      const file = path.join(dir, 'landscape.xml');
      fs.writeFileSync(file, text);
      const seen = await run(file, []);
      assert.equal(seen.messages.length, 1);
      assert.match(seen.messages[0], /^SAP HANA: landscape\.xml cannot be imported: /);
      assert.match(seen.messages[0], reason);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
