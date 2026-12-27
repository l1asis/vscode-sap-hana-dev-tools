/** Opens the session of a connection (`docs/specs/connectivity/connections.md` §3). */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { ConnectionError, toConnectionError } from './connection-error';
import { portOf, type Connection } from './connection-settings';
import type { Credentials } from './credential-store';
import { connectHdb, type HdbOptions, type LoginLimits } from './hdb-driver';
import type { SqlConnection } from './sql';

/** Opens a session of the driver. Tests pass a stand-in. */
export type Connect = (options: HdbOptions, limits: LoginLimits) => Promise<SqlConnection>;

/** The certificate authority of a connection. */
export async function readCertificateAuthority(connection: Connection, file: string): Promise<string> {
  const wrong = (reason: string, cause?: unknown): ConnectionError =>
    new ConnectionError('settings', `${connection.name}: the file with the certificate authority, ${file}, ${reason}.`, { cause });
  const full = file.replace(/^~(?=[\\/])/, os.homedir());
  if (!path.isAbsolute(full)) throw wrong('needs an absolute path');
  let text: string;
  try {
    text = await fs.readFile(full, 'utf8');
  } catch (error) {
    throw wrong('cannot be read', error);
  }
  if (!text.includes('-----BEGIN CERTIFICATE-----')) throw wrong('has no certificate in PEM format');
  return text;
}

/**
 * Logs in once. Every failure is a `ConnectionError`, except for the reason of `signal`, which
 * is passed on as it is.
 */
export async function openConnection(connection: Connection, { password = '', proxyPassword }: Credentials, limits: LoginLimits = {}, connect: Connect = connectHdb): Promise<SqlConnection> {
  const { host, database, user, schema, tls, proxy } = connection;
  try {
    const ca = tls.enabled && tls.caFile ? await readCertificateAuthority(connection, tls.caFile) : undefined;
    return await connect(
      {
        host,
        port: portOf(connection),
        database,
        user,
        password,
        schema,
        tls: tls.enabled && { ca, certificateHost: tls.certificateHost, validateCertificate: tls.validateCertificate },
        proxy: proxy && { ...proxy, password: proxyPassword },
      },
      limits,
    );
  } catch (error) {
    if (limits.signal?.aborted) throw limits.signal.reason;
    throw error instanceof ConnectionError ? error : toConnectionError(error, connection);
  }
}
