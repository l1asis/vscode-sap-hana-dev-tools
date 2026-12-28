/** Connections from service bindings and service keys (docs/specs/connectivity/service-bindings.md §5, §6) in a running extension host. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { withDriver, type Logins } from './driver';
import { test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';

const root = (): string => vscode.workspace.workspaceFolders![0].uri.fsPath;
/** Another folder for each case: Windows can hold a deleted one for a moment. */
let folder = '';
let cases = 0;
const APP = 'app-Secret-1';
const DEPLOY = 'deploy-Secret-1';
const SHOP = { schema: 'SHOP', host: 'db.test', port: '30115', user: 'SHOP_RT', password: APP, hdi_user: 'SHOP_DT', hdi_password: DEPLOY };
const env = (credentials: object): string => JSON.stringify({ VCAP_SERVICES: { hana: [{ name: 'shop-db', label: 'hana', credentials }] } });

const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql');
const listOf = (place: 'globalValue' | 'workspaceValue'): unknown => settings().inspect('connections')?.[place];
const run = (command: string, answers: Answer[], refuse?: (password: string) => number | undefined): Promise<Prompts & Logins> =>
  withDriver(() => answering(answers, () => vscode.commands.executeCommand(`hanasql.${command}`)), refuse);

async function withFiles(files: Record<string, string>, body: (write: (name: string, text: string) => void) => Promise<void>): Promise<void> {
  folder = `bindings-${++cases}`;
  const dir = path.join(root(), folder);
  const write = (name: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  };
  for (const [name, text] of Object.entries(files)) write(name, text);
  try {
    await body(write);
  } finally {
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Workspace);
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Global);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

/** Waits for the message about Git, which follows the command. */
async function warnings(during: () => Promise<unknown>): Promise<string[]> {
  const seen: string[] = [];
  const window = vscode.window as unknown as Record<string, unknown>;
  const before = window.showWarningMessage;
  window.showWarningMessage = async (text: string) => void seen.push(text);
  try {
    await during();
    for (let i = 0; i < 100 && seen.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 100));
  } finally {
    window.showWarningMessage = before;
  }
  return seen;
}

test('service binding: it is found, tested with both users, and saved without its values', () =>
  withFiles(
    {
      '.gitignore': '*\n',
      'db/default-env.json': env(SHOP),
      'srv/.env': `PORT=1\nVCAP_SERVICES='${env({ ...SHOP, schema: 'ENV' }).slice(17, -1)}'\n`,
      'other/.env': 'PORT=1\n',
      'broken/default-env.json': '{"VCAP_SERVICES": ',
      'node_modules/x/default-env.json': env(SHOP),
    },
    async (write) => {
      const added = await run('addConnectionFromBinding', ['shop-db', 'development', 'Test Connection', 'Save']);
      const found = added.picks[0].join('\n');
      assert.match(found, /^\S*broken\/default-env\.json\|\$\(warning\) it is not valid JSON$/m);
      assert.equal(added.picks[0].filter((row) => row.startsWith('shop-db|')).length, 2, found);
      assert.match(found, /shop-db\|container SHOP · db\.test:30115/);
      assert.match(found, /shop-db\|container ENV · db\.test:30115/);
      assert.doesNotMatch(found, /other/);
      assert.deepEqual(added.logins, [`SHOP_RT:${APP}@db.test:30115`, `SHOP_DT:${DEPLOY}@db.test:30115`]);
      assert.deepEqual(added.calls, ['SHOP_DT: CALL "SHOP#DI"."STATUS"']);
      assert.deepEqual(added.messages, ['SAP HANA: shop-db works: database UNIT, version 9.10.011.12. HDI container SHOP works with SHOP_DT.']);
      assert.deepEqual(added.prompts, []);
      // only what the file does not have can be changed
      assert.deepEqual(added.picks[2].map((row) => row.split('|')[0]).filter((label) => ['Host', 'User', 'Password', 'XS Classic', 'HDI container'].includes(label)), []);
      const saved = [{ name: 'shop-db', role: 'development', binding: { file: `${folder}/db/default-env.json`, service: 'shop-db' } }];
      assert.deepEqual([listOf('workspaceValue'), listOf('globalValue')], [saved, undefined]);

      // the file is the source: a new password counts at once, and is not asked for
      write('db/default-env.json', env({ ...SHOP, user: 'SHOP_RT2', password: 'new-1' }));
      const changed = await run('testConnection', ['shop-db', undefined], (password) => (password === DEPLOY ? 10 : undefined));
      assert.deepEqual(changed.logins, ['SHOP_RT2:new-1@db.test:30115', `SHOP_DT:${DEPLOY}@db.test:30115`]);
      assert.match(changed.messages[0], /The user SHOP_DT or its password in bindings-1\/db\/default-env\.json is wrong.* The login to the database works\.$/);
      assert.deepEqual(changed.prompts, []);

      const edited = await run('editConnection', ['shop-db', 'Role', 'test', 'TLS', 'Turn Off Encryption', 'Save']);
      assert.ok(edited.picks[1].some((row) => row.startsWith(`Service binding: shop-db in ${folder}/db/default-env.json`)), edited.picks[1].join('\n'));
      assert.deepEqual(listOf('workspaceValue'), [{ ...saved[0], role: 'test', tls: { enabled: false } }]);

      write('db/default-env.json', env({ ...SHOP, password: undefined }));
      const broken = await run('testConnection', [undefined]);
      assert.match(broken.picks[0].join('\n'), /shop-db\|not valid: the service shop-db in .* cannot be used: "password" is missing/);
    },
  ));

test('service binding: a pasted key is a connection of the user, with its passwords in the secret storage', () =>
  withFiles({}, async () => {
    const certificate = '-----BEGIN CERTIFICATE-----\nVU5JVA==\n-----END CERTIFICATE-----';
    const key = `Getting key k for service instance shop... ${JSON.stringify({ credentials: { ...SHOP, certificate } })}`;
    const added = await run('addConnectionFromBinding', ['Paste a Service Key', key, 'productive', 'Save']);
    assert.match(added.picks[2].join('\n'), /^Certificate authority\|the one of the service key$/m);
    assert.deepEqual(listOf('globalValue'), [{
      name: 'SHOP', host: 'db.test', port: 30115, user: 'SHOP_RT', schema: 'SHOP', role: 'productive', tls: { ca: certificate }, hdi: { container: 'SHOP', user: 'SHOP_DT' },
    }]);
    const tested = await run('testConnection', ['SHOP']);
    assert.deepEqual([tested.prompts, tested.logins.length, tested.calls.length], [[], 2, 1]);

    // the refused password of the container is deleted and asked for, and the other one stays
    const refused = await run('testConnection', ['SHOP', 'Enter Password', 'deploy-2'], (password) => (password === DEPLOY ? 10 : undefined));
    assert.deepEqual(refused.prompts, ['Password of SHOP_DT at db.test:30115']);
    assert.deepEqual(refused.logins.map((login) => login.split('@')[0]), [`SHOP_RT:${APP}`, `SHOP_DT:${DEPLOY}`, 'SHOP_DT:deploy-2']);
    assert.deepEqual((await run('testConnection', ['SHOP'])).prompts, []);

    // another user for the application keeps the password of the container
    const edited = await run('editConnection', ['SHOP', 'User', 'OTHER', 'Save']);
    assert.match(edited.picks[2].join('\n'), /^Password\|asked when you connect$/m);
    assert.match(edited.picks[2].join('\n'), /^Password for the HDI container\|stored$/m);
    assert.deepEqual((await run('testConnection', ['SHOP', 'app-2'])).prompts, ['Password of OTHER at db.test:30115']);
    await run('removeConnection', ['SHOP', 'Remove']);
  }));

test('service binding: weaker TLS of a service counts only when the user agrees', () =>
  withFiles({ '.gitignore': '*\n', 'default-env.json': env({ ...SHOP, encrypt: false }) }, async () => {
    assert.deepEqual((await run('addConnectionFromBinding', ['shop-db', 'test', undefined])).messages, ['The service connects without encryption. Turn it on?']);
    assert.equal(listOf('workspaceValue'), undefined);
    await run('addConnectionFromBinding', ['shop-db', 'test', 'Turn On Encryption', 'Save']);
    await run('addConnectionFromBinding', ['shop-db', 'test', 'Connect Without Encryption', 'Save in', 'Save']);
    assert.deepEqual((listOf('workspaceValue') as { tls?: unknown }[]).map(({ tls }) => tls), [undefined]);
    const [mine] = listOf('globalValue') as { name: string; tls: unknown; binding: { file: string } }[];
    assert.deepEqual([mine.name, mine.tls], ['shop-db 2', { enabled: false }]);
    assert.ok(path.isAbsolute(mine.binding.file), mine.binding.file);
  }));

test('service binding: a file that Git does not ignore gives one warning', () =>
  withFiles({ 'default-env.json': env(SHOP) }, async () => {
    execFileSync('git', ['init', '-q'], { cwd: path.join(root(), folder), windowsHide: true });
    const answers = ['shop-db', 'test', 'Save'];
    const window = vscode.window as unknown as Record<string, unknown>;
    // the prompts end with the command, and the warning can come later
    const seen = await warnings(async () => {
      const own = window.showWarningMessage;
      await withDriver(() => answering(answers, async () => {
        window.showWarningMessage = own;
        await vscode.commands.executeCommand('hanasql.addConnectionFromBinding');
      }));
    });
    assert.deepEqual(seen, [`SAP HANA: ${folder}/default-env.json has passwords and is not ignored by Git. Add it to .gitignore, so that no commit takes it.`]);
  }));
