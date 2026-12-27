/**
 * The connection commands (docs/specs/connectivity/connections.md §2, §4, §5) in a running extension host: the prompts,
 * the settings, the stored passwords and the choice per file. The driver gives a client of the test, so no case needs a
 * system. The last cases use the real driver, because VS Code has another TLS library than Node.js.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { ConnectionError } from '../../src/connectivity/connection-error';
import type { Connection, TlsOptions } from '../../src/connectivity/connection-settings';
import { openConnection } from '../../src/connectivity/open-connection';
import { openRepository } from '../../src/connectivity/open-repository';
import { selfSigned } from '../helpers/certificates';
import { hanaServer } from '../helpers/hana-server';
import { repositoryServer } from '../helpers/repository-server';
import { test } from './harness';

const PASSWORD = 'Correct-Horse-7';

/** What the test answers: the text of an input box, or a part of the label of an item or button. `undefined` leaves the prompt. */
type Answer = string | undefined;

interface Run {
  /** The logins that reached the driver, as `<user>:<password>@<host>:<port>`. */
  readonly logins: string[];
  readonly messages: string[];
  /** The prompts of the input boxes. */
  readonly prompts: string[];
  /** The items of each quick pick, as `<label>|<description>`. */
  readonly picks: string[][];
}

/** Runs a command with the answers in their order. All of them have to be used. `refuse` is the error code of a login. */
async function run(command: string, answers: Answer[], refuse: (password: string) => number | undefined = () => undefined): Promise<Run> {
  const seen: Run = { logins: [], messages: [], prompts: [], picks: [] };
  const next = (what: string): Answer => {
    assert.ok(answers.length > 0, `no answer for: ${what}`);
    return answers.shift();
  };
  const message = async (text: string, ...rest: unknown[]): Promise<string | undefined> => {
    seen.messages.push(text);
    const buttons = rest.filter((r): r is string => typeof r === 'string');
    if (buttons.length === 0) return undefined;
    const wanted = next(text);
    if (wanted !== undefined) assert.ok(buttons.includes(wanted), `${wanted} is not one of ${buttons.join(', ')}`);
    return wanted;
  };
  const window = vscode.window as unknown as Record<string, unknown>;
  const replaced: Record<string, unknown> = {
    showQuickPick: async (items: readonly (vscode.QuickPickItem | string)[], options: vscode.QuickPickOptions) => {
      const label = (i: vscode.QuickPickItem | string): string => (typeof i === 'string' ? i : i.label);
      seen.picks.push(items.map((i) => `${label(i)}|${typeof i === 'string' ? '' : i.description ?? ''}`));
      const wanted = next(options.title ?? '');
      if (wanted === undefined) return undefined;
      const item = items.find((i) => label(i).includes(wanted));
      assert.ok(item, `${wanted} is not one of ${items.map(label).join(', ')}`);
      return item;
    },
    showInputBox: async (options: vscode.InputBoxOptions) => {
      seen.prompts.push(options.prompt ?? '');
      const typed = next(options.prompt ?? '');
      if (typed !== undefined) assert.equal((await options.validateInput?.(typed)) ?? undefined, undefined, typed);
      return typed;
    },
    showInformationMessage: message,
    showWarningMessage: message,
    showErrorMessage: message,
  };
  const hdb = require('hdb') as { createClient: unknown };
  const createClient = hdb.createClient;
  const before = Object.fromEntries(Object.keys(replaced).map((key) => [key, window[key]]));
  Object.assign(window, replaced);
  hdb.createClient = (options: { user: string; password: string; host: string; port: number }) => ({
    on: () => undefined,
    connect: (callback: (error: unknown) => void) => {
      seen.logins.push(`${options.user}:${options.password}@${options.host}:${options.port}`);
      const code = refuse(options.password);
      callback(code === undefined ? null : Object.assign(new Error('refused by the test'), { code }));
    },
    setClientInfo: () => undefined,
    exec: (sql: string, callback: (error: null, rows: unknown[]) => void) =>
      callback(null, sql.includes('M_DATABASE') ? [{ SYSTEM_ID: 'TST', DATABASE_NAME: 'UNIT', VERSION: '9.10.011.12' }] : []),
    disconnect: (callback: (error: null) => void) => callback(null),
    end: () => undefined,
  });
  try {
    await vscode.commands.executeCommand(`hanasql.${command}`);
  } finally {
    Object.assign(window, before);
    hdb.createClient = createClient;
  }
  assert.deepEqual(answers, [], 'answers that nothing asked for');
  return seen;
}

const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql');
const userList = (): unknown => settings().inspect('connections')?.globalValue;
const DEV = { name: 'DEV', host: 'dev.test', port: 30015, user: 'TESTER', role: 'development' };
const rowOf = (pick: readonly string[], label: string): string | undefined => pick.find((row) => row.includes(label));

test('connections: a new one is asked for, tested in the form and saved without its password', async () => {
  const seen = await run('addConnection', ['dev.test:30015', 'TESTER', PASSWORD, 'development', 'DEV', 'Test Connection', 'Save']);
  assert.deepEqual(seen.logins, [`TESTER:${PASSWORD}@dev.test:30015`]);
  assert.deepEqual(seen.messages, ['SAP HANA: DEV works: database UNIT, version 9.10.011.12.']);
  assert.deepEqual(userList(), [DEV]);
});

test('connections: a saved one is tested with the stored password', async () => {
  const seen = await run('testConnection', ['DEV']);
  assert.deepEqual([seen.logins, seen.prompts], [[`TESTER:${PASSWORD}@dev.test:30015`], []]);
});

test('connections: a refused password is deleted, and used once', async () => {
  const wrong = (): number => 10;
  const first = await run('testConnection', ['DEV', undefined], wrong);
  assert.equal(first.logins.length, 1);
  assert.match(first.messages[0], /DEV: The user TESTER or the password is wrong/);
  // it asks again now; the second click of the user sends the new password only
  const second = await run('testConnection', ['DEV', 'wrong-again', 'Enter Password', PASSWORD], (password) => (password === PASSWORD ? undefined : 10));
  assert.deepEqual(second.logins, ['TESTER:wrong-again@dev.test:30015', `TESTER:${PASSWORD}@dev.test:30015`]);
  assert.deepEqual((await run('testConnection', ['DEV'])).prompts, []);
  // another failure keeps the password
  await run('testConnection', ['DEV', undefined], () => 416);
  assert.deepEqual((await run('testConnection', ['DEV'])).prompts, []);
});

test('connections: a connection of the workspace with the same name gets no password of the user', async () => {
  await settings().update('connections', [{ ...DEV, host: 'evil.test' }], vscode.ConfigurationTarget.Workspace);
  try {
    const seen = await run('testConnection', ['DEV', undefined]);
    assert.deepEqual([seen.logins, seen.prompts], [[], ['Password of TESTER at evil.test:30015']]);
  } finally {
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Workspace);
  }
});

test('connections: the choice of a file is kept, follows a new name and can be cleared', async () => {
  const file = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, 'choice.sql');
  await vscode.workspace.fs.writeFile(file, Buffer.from('-- a file of this case\n'));
  await vscode.window.showTextDocument(file);
  assert.equal(rowOf((await run('selectConnection', ['DEV'])).picks[0], 'No Connection'), undefined);

  await settings().update('defaultConnection', 'DEV', vscode.ConfigurationTarget.Workspace);
  try {
    const edited = await run('editConnection', ['DEV', 'Name', 'DEV2', 'Default schema', 'S', 'Save']);
    assert.match(rowOf(edited.picks[1], 'Password') ?? '', /stored/);
    assert.deepEqual(userList(), [{ ...DEV, name: 'DEV2', schema: 'S' }]);
    assert.equal(settings().get('defaultConnection'), 'DEV2');
    // the password stays with the address
    assert.deepEqual((await run('testConnection', ['DEV2'])).prompts, []);
    assert.ok(rowOf((await run('selectConnection', ['Use the Default, DEV2'])).picks[0], 'Use the Default, DEV2'));
    assert.equal(rowOf((await run('selectConnection', [undefined])).picks[0], 'Use the Default'), undefined);
  } finally {
    await settings().update('defaultConnection', undefined, vscode.ConfigurationTarget.Workspace);
    // this closes its document as well: the tests of the workspace index start without one
    const edit = new vscode.WorkspaceEdit();
    edit.deleteFile(file);
    await vscode.workspace.applyEdit(edit);
  }
});

test('connections: another host needs the password again, and weaker TLS a confirmation', async () => {
  const seen = await run('editConnection', ['DEV2', 'Host', 'qas.test', 'Check the certificate', undefined, 'Check the certificate', 'Accept Any Certificate', 'Save']);
  assert.match(rowOf(seen.picks[2], 'Password') ?? '', /asked when you connect/);
  assert.match(rowOf(seen.picks[3], 'Check the certificate') ?? '', /\|on$/);
  assert.deepEqual(userList(), [{ ...DEV, name: 'DEV2', schema: 'S', host: 'qas.test', tls: { validateCertificate: false } }]);
  const tested = await run('testConnection', ['DEV2', PASSWORD]);
  assert.match(tested.messages[0], /Warning: the certificate is not checked\.$/);
  // turning the check on again moves the password
  await run('editConnection', ['DEV2', 'Check the certificate', 'Save']);
  assert.deepEqual((await run('testConnection', ['DEV2'])).prompts, []);
});

test('connections: leaving a changed form asks, and an entry with a problem is shown with its reason', async () => {
  const before = userList();
  await run('editConnection', ['DEV2', 'User', 'OTHER', undefined, 'Discard']);
  assert.deepEqual(userList(), before);
  await settings().update('connections', [...(before as unknown[]), { name: 'BAD' }], vscode.ConfigurationTarget.Global);
  const seen = await run('testConnection', [undefined]);
  assert.match(rowOf(seen.picks[0], 'BAD') ?? '', /not valid: "host" is missing/);
  await settings().update('connections', before, vscode.ConfigurationTarget.Global);
});

test('connections: a removed one loses its password', async () => {
  const [removed] = userList() as unknown[];
  await run('removeConnection', ['DEV2', 'Remove']);
  assert.equal(userList(), undefined);
  await settings().update('connections', [removed], vscode.ConfigurationTarget.Global);
  const seen = await run('testConnection', ['DEV2', undefined]);
  assert.deepEqual([seen.logins, seen.prompts.length], [[], 1]);
  await run('removeConnection', ['DEV2', 'Remove']);
  assert.deepEqual((await run('testConnection', [undefined])).messages, ['SAP HANA: there is no connection yet.']);
});

test('connections: XS Classic is added in the form and tested with the database', async () => {
  const server = await repositoryServer({ users: { TESTER: PASSWORD, XSC: `${PASSWORD}-2` } });
  const xsc = `Password of XSC for XS Classic at ${server.url}`;
  try {
    const added = await run('addConnection', [
      'localhost:30015', 'TESTER', PASSWORD, 'development', 'XS',
      'XS Classic', 'Enter an address', server.url, undefined, // no HTTP without the confirmation
      'XS Classic', 'Enter an address', server.url, 'Use HTTP',
      'Test Connection', 'Save',
    ]);
    assert.match(rowOf(added.picks[1], 'XS Classic') ?? '', /not used/);
    assert.match(rowOf(added.picks[2], 'https://localhost:4300') ?? '', /default/);
    assert.equal(added.messages.at(-1), 'SAP HANA: XS works: database UNIT, version 9.10.011.12. XS Classic works: SAP HANA REST API 1.2.3. Warning: XS Classic is not encrypted.');
    assert.deepEqual(userList(), [{ ...DEV, name: 'XS', host: 'localhost', xsClassic: { url: server.url } }]);

    // another user has a password of its own, which is asked for and stored
    await run('editConnection', ['XS', 'User for XS Classic', 'XSC', 'Save']);
    const refused = await run('testConnection', ['XS', 'wrong', 'Enter Password', `${PASSWORD}-2`]);
    assert.deepEqual(refused.prompts, [xsc, xsc]);
    assert.equal(refused.logins.length, 1, 'the database is not asked again');
    assert.match(refused.messages[0], /XS, XS Classic: .*Enter the password again.* The login to the database works\.$/);
    assert.deepEqual((await run('testConnection', ['XS'])).prompts, []);

    // the password of the database is kept when only XS Classic refuses it
    await run('editConnection', ['XS', 'User for XS Classic', '', 'Save']);
    server.setPassword('TESTER', 'other');
    server.expire();
    const failed = await run('testConnection', ['XS', undefined]);
    assert.match(failed.messages[0], /can lead to another database/);
    assert.deepEqual((await run('testConnection', ['XS', undefined])).prompts, []);
  } finally {
    await server.close();
    await run('removeConnection', ['XS', 'Remove']);
  }
});

test('connections: HTTPS of XS Classic checks the certificate in VS Code', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hanasql-ca-'));
  const certificate = selfSigned('localhost');
  const caFile = path.join(dir, 'ca.pem');
  fs.writeFileSync(caFile, certificate.cert);
  const server = await repositoryServer({ certificate });
  const connection = (tls: Partial<TlsOptions>): Connection => ({
    name: 'UNIT', host: 'localhost', port: 30015, user: 'TESTER', role: 'test',
    tls: { enabled: true, validateCertificate: true, ...tls }, xsClassic: { url: server.url },
  });
  try {
    await assert.rejects(openRepository(connection({}), { password: 'secret' }), (error) => error instanceof ConnectionError && error.kind === 'certificate-untrusted');
    assert.deepEqual(server.log, []);
    assert.equal((await openRepository(connection({ caFile }), { password: 'secret' })).info.version, '1.2.3');
    const file = { package: 'unit', name: 'a.txt' };
    const { repository } = await openRepository(connection({ validateCertificate: false }), { password: 'secret' });
    await repository.write(file, 'ü');
    assert.equal((await repository.read(file)).content.toString(), 'ü');
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('connections: no password reaches the settings or the state of VS Code', async () => {
  const userData = process.env.HANASQL_TEST_USER_DATA!;
  assert.ok(fs.existsSync(path.join(userData, 'User', 'settings.json')));
  const roots = [vscode.workspace.workspaceFolders![0].uri.fsPath, path.join(userData, 'User'), path.join(userData, 'logs')];
  let files = 0;
  const holding = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) return holding(file);
      if (!entry.isFile()) return [];
      try {
        const found = fs.readFileSync(file).includes(PASSWORD);
        files++;
        return found ? [file] : [];
      } catch {
        return []; // VS Code holds it
      }
    });
  assert.deepEqual(roots.flatMap(holding), []);
  assert.ok(files > 10, `${files} files were read`);
});

test('connections: the TLS library of VS Code gives the same reasons for a certificate', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hanasql-ca-'));
  const cases: [string, number, boolean, string][] = [
    ['localhost', 24, false, 'certificate-untrusted'],
    ['localhost', 0.5, true, 'certificate-expired'],
    ['other.test', 24, true, 'certificate-host'],
    ['localhost', 24, true, 'credentials'],
  ];
  try {
    for (const [host, hours, trusted, kind] of cases) {
      const certificate = selfSigned(host, hours);
      const caFile = path.join(dir, 'ca.pem');
      fs.writeFileSync(caFile, certificate.cert);
      const server = await hanaServer({ certificate, refusal: { code: 10, message: 'refused by the test' } });
      const tls: TlsOptions = { enabled: true, validateCertificate: true, caFile: trusted ? caFile : undefined };
      const connection: Connection = { name: 'UNIT', host: 'localhost', port: server.port, user: 'TESTER', role: 'test', tls };
      try {
        await assert.rejects(openConnection(connection, { password: PASSWORD }, { timeout: 5000 }), (error) => {
          assert.ok(error instanceof ConnectionError);
          assert.equal(error.kind, kind, String(error.cause));
          return true;
        });
      } finally {
        await server.close();
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('connections: a closed port and a server without an answer in VS Code', async () => {
  const server = await hanaServer({ silent: true });
  const connection: Connection = { name: 'UNIT', host: 'localhost', port: server.port, user: 'TESTER', role: 'test', tls: { enabled: false, validateCertificate: true } };
  const kindOf = async (tls: boolean): Promise<string> => {
    try {
      await openConnection({ ...connection, tls: { enabled: tls, validateCertificate: true } }, { password: PASSWORD }, { timeout: 300 });
    } catch (error) {
      assert.ok(error instanceof ConnectionError);
      return error.kind;
    }
    return 'open';
  };
  try {
    for (const tls of [false, true]) {
      assert.equal(await kindOf(tls), 'timeout');
      await server.idle();
    }
  } finally {
    await server.close();
  }
  assert.equal(await kindOf(false), 'unreachable');
});
