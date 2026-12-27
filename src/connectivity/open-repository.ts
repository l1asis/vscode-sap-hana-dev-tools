/** Opens the XS Classic repository of a connection (`docs/specs/connectivity/connections.md` §3.5). */
import { ConnectionError, toXsClassicError } from './connection-error';
import { isEncrypted, xsClassicOf, type Connection } from './connection-settings';
import type { Credentials } from './credential-store';
import type { HttpClient } from './http';
import { createHttpClient, type HttpClientOptions } from './node-http';
import { readCertificateAuthority } from './open-connection';
import { Repository } from './repository';
import type { RestApiInfo } from './rest-info';
import { RestSession } from './rest-session';

export interface OpenRepository {
  readonly repository: Repository;
  readonly info: RestApiInfo;
}

/** The options of the HTTP client for a connection with XS Classic. */
async function clientOptions(connection: Connection, { password = '', xscPassword = '' }: Credentials): Promise<HttpClientOptions> {
  const access = xsClassicOf(connection);
  if (!access) throw new ConnectionError('settings', `${connection.name} has no XS Classic address. Add it to the connection.`);
  const { url, user, ownUser, certificateHost } = access;
  const login = { url, user, password: ownUser ? xscPassword : password };
  if (!isEncrypted(url)) return login;
  const { caFile, validateCertificate } = connection.tls;
  return {
    ...login,
    validateCertificate,
    ca: caFile ? await readCertificateAuthority(connection, caFile) : undefined,
    certificateHost,
  };
}

/**
 * Logs in once. Every failure is a `ConnectionError`, except for the reason of `signal`, which is passed on as it is.
 * Tests pass a stand-in for the client.
 */
export async function openRepository(
  connection: Connection,
  credentials: Credentials,
  signal?: AbortSignal,
  create: (options: HttpClientOptions) => HttpClient = createHttpClient,
): Promise<OpenRepository> {
  try {
    const session = new RestSession(create(await clientOptions(connection, credentials)));
    const info = await session.open(signal);
    return { repository: new Repository(session), info };
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    throw error instanceof ConnectionError ? error : toXsClassicError(error, connection);
  }
}
