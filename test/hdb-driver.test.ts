/**
 * The real SQL driver against servers on this computer (`docs/specs/connectivity/connections.md` §3): each failure gets
 * its kind, and a login is tried once. No test needs a system.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ConnectionError, type ConnectionFailure } from '../src/connectivity/connection-error';
import type { Connection, TlsOptions } from '../src/connectivity/connection-settings';
import { openConnection } from '../src/connectivity/open-connection';
import { selfSigned } from './helpers/certificates';
import { hanaServer, type HanaServer, type HanaServerOptions } from './helpers/hana-server';

const PASSWORD = 'Correct-Horse-7';
const NO_TLS: TlsOptions = { enabled: false, validateCertificate: true };
const TLS: TlsOptions = { enabled: true, validateCertificate: true };

const connectionTo = (port: number, tls: TlsOptions, more: Partial<Connection> = {}): Connection => ({
  name: 'UNIT', host: 'localhost', port, user: 'TESTER', role: 'test', tls, ...more,
});

/** Opens the connection, which has to fail, and gives the kind of the failure. */
async function failure(connection: Connection, timeout = 5000): Promise<ConnectionFailure> {
  try {
    await openConnection(connection, { password: PASSWORD, proxyPassword: PASSWORD }, { timeout });
  } catch (error) {
    assert.ok(error instanceof ConnectionError, String(error));
    assert.ok(error.message.startsWith('UNIT: '), error.message);
    for (const text of [error.message, String((error.cause as Error | undefined)?.stack)]) assert.ok(!text.includes(PASSWORD), text);
    return error.kind;
  }
  assert.fail('the connection opened');
}

async function withServer<T>(options: HanaServerOptions, run: (server: HanaServer) => Promise<T>): Promise<T> {
  const server = await hanaServer(options);
  try {
    return await run(server);
  } finally {
    await server.close();
  }
}

const REFUSED = { code: 10, message: 'refused by the test' };

test('driver: a refused login has its code, is tried once and closes the socket', async () => {
  for (const [code, kind] of [[10, 'credentials'], [416, 'locked'], [4321, 'tls-required']] as const) {
    await withServer({ refusal: { ...REFUSED, code } }, async (server) => {
      assert.equal(await failure(connectionTo(server.port, NO_TLS)), kind);
      await server.idle();
      assert.equal(server.logins, 1);
    });
  }
});

test('driver: a database error while the tenant database is looked up keeps its meaning', async () => {
  await withServer({ refusal: { code: 4321, message: 'only secure connections are allowed' } }, async (server) => {
    assert.equal(await failure(connectionTo(server.port, NO_TLS, { database: 'TENANT' })), 'tls-required');
  });
});

test('driver: a certificate is checked, and never gets to the login when it fails', async () => {
  const cases: [string, number, ConnectionFailure][] = [
    ['localhost', 24, 'certificate-untrusted'],
    ['localhost', 0.5, 'certificate-expired'],
    ['other.test', 24, 'certificate-host'],
  ];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hanasql-ca-'));
  try {
    for (const [host, hours, kind] of cases) {
      const certificate = selfSigned(host, hours);
      const caFile = path.join(dir, `${kind}.pem`);
      fs.writeFileSync(caFile, certificate.cert);
      await withServer({ certificate, refusal: REFUSED }, async (server) => {
        const tls = kind === 'certificate-untrusted' ? TLS : { ...TLS, caFile };
        assert.equal(await failure(connectionTo(server.port, tls)), kind);
        assert.equal(server.logins, 0);
        // the login runs with the right authority and name, or without the check
        const working = kind === 'certificate-expired' ? { ...TLS, validateCertificate: false } : { ...TLS, caFile, certificateHost: host };
        assert.equal(await failure(connectionTo(server.port, working)), 'credentials');
        assert.equal(server.logins, 1);
      });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('driver: a port without TLS, a closed port and an unknown host', async () => {
  const closing = net.createServer((socket) => socket.on('error', () => undefined).once('data', () => socket.end()));
  await new Promise<void>((resolve) => closing.listen(0, '127.0.0.1', resolve));
  const { port } = closing.address() as net.AddressInfo;
  assert.equal(await failure(connectionTo(port, TLS)), 'tls-unsupported');
  await new Promise((resolve) => closing.close(resolve));
  // the name has two addresses on most computers, the number has one
  for (const host of ['localhost', '127.0.0.1']) assert.equal(await failure(connectionTo(port, NO_TLS, { host })), 'unreachable', host);
  assert.equal(await failure(connectionTo(30015, NO_TLS, { host: 'no-such-host.invalid' })), 'unknown-host');
});

test('driver: a server that does not answer ends with the time limit, and its socket is closed', async () => {
  for (const [options, tls] of [[{ silent: true }, NO_TLS], [{ silent: true }, TLS], [{}, NO_TLS]] as const) {
    await withServer(options, async (server) => {
      assert.equal(await failure(connectionTo(server.port, tls), 200), 'timeout');
      await server.idle();
    });
  }
});

test('driver: a cancelled login ends with the reason of the signal and closes the socket', async () => {
  await withServer({}, async (server) => {
    const abort = new AbortController();
    const opening = openConnection(connectionTo(server.port, NO_TLS), { password: PASSWORD }, { signal: abort.signal });
    const reason = new Error('cancelled by the test');
    setTimeout(() => abort.abort(reason), 50);
    await assert.rejects(opening, (error) => error === reason);
    await server.idle();
    // before the start
    await assert.rejects(openConnection(connectionTo(server.port, NO_TLS), { password: PASSWORD }, { signal: abort.signal }), (error) => error === reason);
  });
});

test('driver: a proxy that refuses the login or the address, and one that is not there', async () => {
  const answer = (reply: (chunk: Buffer) => Buffer | string): Promise<net.Server> =>
    new Promise((resolve) => {
      const server = net.createServer((socket) => socket.on('error', () => undefined).on('data', (chunk) => socket.write(reply(chunk))));
      server.listen(0, '127.0.0.1', () => resolve(server));
    });
  const through = async (type: 'http' | 'socks5', reply: (chunk: Buffer) => Buffer | string): Promise<ConnectionFailure> => {
    const server = await answer(reply);
    const { port } = server.address() as net.AddressInfo;
    try {
      return await failure(connectionTo(30015, NO_TLS, { host: 'db.test', proxy: { type, host: '127.0.0.1', port, user: 'P' } }));
    } finally {
      server.close();
    }
  };
  let authorization = '';
  assert.equal(
    await through('http', (chunk) => {
      authorization = /Proxy-Authorization: Basic (\S+)/i.exec(chunk.toString())?.[1] ?? '';
      return 'HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n';
    }),
    'proxy-login',
  );
  assert.equal(Buffer.from(authorization, 'base64').toString(), `P:${PASSWORD}`);
  assert.equal(await through('http', () => 'HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n'), 'proxy');
  assert.equal(await through('socks5', (chunk) => Buffer.from(chunk[0] === 5 ? [5, 2] : [1, 1])), 'proxy-login');
  assert.equal(await through('socks5', () => 'HTTP/1.1 400 Bad Request\r\n\r\n'), 'proxy');

  const gone = await answer(() => '');
  const { port } = gone.address() as net.AddressInfo;
  await new Promise((resolve) => gone.close(resolve));
  await assert.rejects(
    openConnection(connectionTo(30015, TLS, { host: 'db.test', proxy: { type: 'socks5', host: '127.0.0.1', port } }), { password: PASSWORD }),
    (error) => error instanceof ConnectionError && error.kind === 'unreachable' && error.message.includes(`the proxy 127.0.0.1:${port}`),
  );
});

test('driver: it is loaded with the first connection, and writes no trace', () => {
  const module = JSON.stringify(path.join(__dirname, '..', 'src', 'connectivity', 'hdb-driver.js'));
  const script = `
    const { connectHdb } = require(${module});
    const loaded = () => Object.keys(require.cache).some((file) => /[\\\\/]node_modules[\\\\/]hdb[\\\\/]/.test(file));
    const before = loaded();
    const fs = require('fs');
    let written = 0;
    fs.appendFileSync = () => { written++; };
    connectHdb({ host: '127.0.0.1', port: Number(process.argv[1]), user: 'A', password: 'B', tls: false }).catch(() => {
      console.log(JSON.stringify([before, loaded(), written, process.env.HDB_TRACE]));
      process.exit(0);
    });`;
  const { stdout, stderr } = spawnSync(process.execPath, ['-e', script, '1'], { encoding: 'utf8', env: { ...process.env, HDB_TRACE: '1' }, windowsHide: true });
  assert.equal(stdout.trim(), '[false,true,0,"1"]', stderr);
});
