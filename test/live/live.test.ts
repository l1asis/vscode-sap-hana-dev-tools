/**
 * The live access against a SAP HANA system (`docs/specs/connectivity/live-access.md` §6). Run with
 * `npm run test:live`. Each test is skipped while the variables that it needs are missing.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { readDatabaseInfo } from '../../src/connectivity/database-info';
import { readContainerStatus } from '../../src/connectivity/hdi-container';
import { connectHdb } from '../../src/connectivity/hdb-driver';
import { createHttpClient } from '../../src/connectivity/node-http';
import { readRestApiInfo, RestInfoError, REST_INFO_PATH } from '../../src/connectivity/rest-info';
import { SqlError, type SqlConnection } from '../../src/connectivity/sql';
import { REPO_ROOT } from '../helpers/conformance';
import { readLiveSettings, type LiveSettings, type Login } from './settings';

const envFile = path.join(REPO_ROOT, '.env.live');
// variables that are set already win over the file
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const settings = readLiveSettings(process.env);
const ca = settings.caFile === undefined ? undefined : fs.readFileSync(settings.caFile, 'utf8');

const NAMES = {
  sql: 'HANA_TEST_HOST and HANA_TEST_PORT',
  xscUrl: 'HANA_TEST_XSC_URL',
  container: 'HANA_TEST_HDI_CONTAINER',
  developer: 'HANA_TEST_USER and HANA_TEST_PASSWORD',
  xscUser: 'HANA_TEST_USER and HANA_TEST_PASSWORD',
  hdiUser: 'HANA_TEST_USER and HANA_TEST_PASSWORD',
  unprivileged: 'HANA_TEST_NOPRIV_USER and HANA_TEST_NOPRIV_PASSWORD',
} as const satisfies Partial<Record<keyof LiveSettings, string>>;

/** The reason to skip a test, or `false` when all of `needed` is set. */
const missing = (...needed: (keyof typeof NAMES)[]): string | false => {
  const names = needed.filter((key) => settings[key] === undefined).map((key) => NAMES[key]);
  return names.length > 0 && `not set: ${names.join(', ')}`;
};

/** One session per user, also after a failed login: a repeated one would lock the user. */
const sessions = new Map<string, Promise<SqlConnection>>();
const session = (login: Login): Promise<SqlConnection> => {
  let open = sessions.get(login.user);
  if (!open) sessions.set(login.user, (open = connectHdb({ ...settings.sql!, ...login, tls: settings.sql!.tls && { ca } })));
  return open;
};

after(async () => {
  for (const open of sessions.values()) await open.then((connection) => connection.close(), () => undefined);
});

const restClient = (login: Login) => createHttpClient({ url: settings.xscUrl!, ...login, ca });

test('live: the database gives its version', { skip: missing('sql', 'developer') }, async (t) => {
  const info = await readDatabaseInfo(await session(settings.developer!));
  assert.match(info.version, /^\d+(\.\d+)+/);
  t.diagnostic(`SAP HANA ${info.version}`);
});

test('live: the REST Info API gives the version of the delivery unit', { skip: missing('xscUrl', 'xscUser') }, async (t) => {
  const info = await readRestApiInfo(restClient(settings.xscUser!));
  assert.match(info.version, /^\d+(\.\d+)*$/);
  assert.ok(info.commands.includes(REST_INFO_PATH));
  t.diagnostic(`HANA_DT_BASE ${info.version}`);
});

test('live: the API of the HDI container answers', { skip: missing('sql', 'container', 'hdiUser') }, async (t) => {
  const status = await readContainerStatus(await session(settings.hdiUser!), settings.container!);
  assert.match(status.requestId, /^\d+$/);
  t.diagnostic(`changed files in the container: ${status.files.length}`);
});

test('live: the REST Info API refuses an unknown user', { skip: missing('xscUrl') }, async (t) => {
  // a name that no system has: a wrong password for a real user could lock that user
  const unknown = { user: 'VSC_LIVE_TEST_NO_SUCH_USER', password: 'none' };
  await assert.rejects(readRestApiInfo(restClient(unknown)), (error) => {
    assert.ok(error instanceof RestInfoError, String(error));
    assert.equal(error.reason, 'login', error.message);
    t.diagnostic(`refused as "${error.reason}" with HTTP ${error.status}`);
    return true;
  });
});

test('live: the REST Info API does not check the role of the user', { skip: missing('xscUrl', 'unprivileged') }, async () => {
  const info = await readRestApiInfo(restClient(settings.unprivileged!));
  assert.ok(info.commands.includes(REST_INFO_PATH));
});

test('live: the HDI container refuses a user without privileges', { skip: missing('sql', 'container', 'unprivileged') }, async (t) => {
  // the login has to work, so that its failure does not count as the refusal
  const connection = await session(settings.unprivileged!);
  await assert.rejects(readContainerStatus(connection, settings.container!), (error) => {
    assert.ok(error instanceof SqlError, String(error));
    t.diagnostic(`refused with SQL error ${error.code}`);
    return true;
  });
});
