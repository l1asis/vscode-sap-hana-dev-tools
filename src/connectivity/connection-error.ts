/** The failures of opening a connection, and what to do about each (`docs/specs/connectivity/connections.md` §3.4). */
import { hdiOf, isEncrypted, portOf, serverOf, xsClassicOf, type Connection } from './connection-settings';
import { HdiError } from './hdi-container';
import { HttpTimeoutError } from './http';
import { RestError } from './rest-error';
import { SqlError } from './sql';

export type ConnectionFailure =
  | 'credentials'
  | 'password-change'
  | 'deactivated'
  | 'locked'
  | 'client-refused'
  | 'database'
  | 'schema'
  | 'tls-required'
  | 'tls-unsupported'
  | 'certificate-untrusted'
  | 'certificate-expired'
  | 'certificate-host'
  | 'unknown-host'
  | 'unreachable'
  | 'no-answer'
  | 'timeout'
  | 'proxy'
  | 'proxy-login'
  | 'settings'
  | 'hdi-container'
  | 'xsc-login'
  | 'xsc-missing'
  | 'xsc-response'
  | 'other';

/** A connection could not be opened. The message is for the user; `cause` has the error of the driver. */
export class ConnectionError extends Error {
  constructor(
    readonly kind: ConnectionFailure,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ConnectionError';
  }
}

/** The driver did not end the login in time. */
export class LoginTimeoutError extends Error {
  constructor(seconds: number) {
    super(`No login within ${seconds} seconds`);
    this.name = 'LoginTimeoutError';
  }
}

const BY_DATABASE_CODE: Readonly<Record<number, ConnectionFailure>> = {
  10: 'credentials',
  362: 'schema',
  414: 'password-change',
  415: 'deactivated',
  416: 'locked',
  488: 'database',
  663: 'client-refused',
  4321: 'tls-required',
};

const BY_DRIVER_CODE: Readonly<Record<string, ConnectionFailure>> = {
  EHDBTIMEOUT: 'no-answer',
  EHDBINIT: 'no-answer',
  EHDBCLOSE: 'no-answer',
};

/** In this order: the text of a certificate problem can also hold the words of a later pattern. */
const BY_WORDING: readonly (readonly [RegExp, ConnectionFailure])[] = [
  // SAP HANA looks up the tenant database before the login, and the driver drops the code of that answer
  [/^general error: database '.*' not connected$/s, 'database'],
  [/ERR_NETWORK_PROXY_AUTH_USERPASS_REJECT|ERR_NETWORK_PROXY_CONNECT_FAIL: 407/, 'proxy-login'],
  [/ERR_NETWORK_(?:HTTP_)?PROXY_/, 'proxy'],
  [/certificate has expired|certificate is not yet valid|CERT_HAS_EXPIRED|CERT_NOT_YET_VALID/i, 'certificate-expired'],
  [/does not match certificate's altnames|ERR_TLS_CERT_ALTNAME_INVALID/i, 'certificate-host'],
  [/self[- ]signed certificate|unable to (?:get (?:local )?issuer certificate|verify the first certificate)|SELF_SIGNED_CERT|UNABLE_TO_/i, 'certificate-untrusted'],
  [/before secure TLS connection was established|EPROTO|wrong version number|SSL routines|packet length too long/i, 'tls-unsupported'],
  [/only secure connections are allowed/i, 'tls-required'],
  [/ENOTFOUND|EAI_AGAIN/, 'unknown-host'],
  [/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|ECONNRESET/, 'unreachable'],
  [/No initialization reply|Invalid initialization reply|Connection closed|HPE_|Parse Error/, 'no-answer'],
];

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The text of the driver when a socket does not open: the host, the port and the reason. */
const OPENING = /^Could not connect to any host: \[ (.*?):(\d+) - (.*) \]$/s;

/** The address that the server named for the tenant database, when the driver failed there and not at the server. */
function redirectOf(error: unknown, connection: Connection): { readonly host: string; readonly address: string } | undefined {
  const [, host, port] = OPENING.exec(messageOf(error)) ?? [];
  if (host === undefined || connection.database === undefined || connection.proxy) return undefined;
  return host === connection.host && Number(port) === portOf(connection) ? undefined : { host, address: `${host}:${port}` };
}

/** The kind of an error of the driver or the database. */
export function failureOf(error: unknown): ConnectionFailure {
  if (error instanceof ConnectionError) return error.kind;
  if (error instanceof SqlError) return BY_DATABASE_CODE[error.code] ?? 'other';
  if (error instanceof LoginTimeoutError || error instanceof HttpTimeoutError) return 'timeout';
  if (error instanceof RestError) return error.reason === 'login' ? 'xsc-login' : error.reason === 'missing' ? 'xsc-missing' : 'xsc-response';
  const code = error instanceof Error && 'code' in error ? String(error.code) : '';
  if (code in BY_DRIVER_CODE) return BY_DRIVER_CODE[code];
  // the driver puts the address in front of the reason; the name of a host must not decide the kind
  const reason = OPENING.exec(messageOf(error))?.[3] ?? messageOf(error);
  if (code === 'EHDBOPENCONN' && !reason.trim()) return 'unreachable';
  const byWording = (words: string): ConnectionFailure | undefined => BY_WORDING.find(([pattern]) => pattern.test(words))?.[1];
  return byWording(code) ?? byWording(reason) ?? 'other';
}

function adviceFor(kind: ConnectionFailure, connection: Connection, error: unknown): string {
  const { user, database, schema, proxy, tls, binding } = connection;
  // with a proxy, only its address is resolved and connected here
  const target = proxy ? `the proxy ${proxy.host}:${proxy.port}` : serverOf(connection);
  const redirect = redirectOf(error, connection);
  const otherWay = `Check whether you need a VPN, or enter the SQL port of ${database} instead of its name.`;
  switch (kind) {
    case 'credentials':
      if (binding) return `The user ${user} or its password in ${binding.file} is wrong. The service key or binding may have been deleted or renewed. Update the file, then try again. More failed logins lock the user.`;
      return `The user ${user} or the password is wrong. Enter the password again. More failed logins lock the user.`;
    case 'password-change':
      return `The user ${user} has to change the password first. Change it in another tool with ALTER USER, then connect with the new one.`;
    case 'deactivated':
      return `The user ${user} is deactivated. Ask an administrator of the database.`;
    case 'locked':
      return `The user ${user} is locked after too many failed logins. Wait until the lock ends, or ask an administrator. Don't try again before.`;
    case 'client-refused':
      return `The user ${user} is not allowed to connect from this computer. Ask an administrator of the database.`;
    case 'database':
      return `The database ${database ?? ''} does not exist. Check the name of the tenant database.`;
    case 'schema':
      return `The schema ${schema ?? ''} does not exist, or ${user} may not use it. Check the default schema.`;
    case 'tls-required':
      return 'The database accepts only encrypted connections. Turn TLS on.';
    case 'tls-unsupported':
      return `${target} does not answer with TLS. Check the port. Turn TLS off only if the server does not support it.`;
    case 'certificate-untrusted':
      return `The certificate of the server comes from an unknown authority. ${tls.caFile ? 'Check the file with the certificate authority.' : tls.ca ? 'The certificate in its service key or binding does not fit. Choose the file with the certificate authority of the system.' : 'Choose the file with the certificate authority of the system.'}`;
    case 'certificate-expired':
      return 'The certificate of the server has expired or is not valid yet. Ask an administrator to renew it, and check the clock of this computer.';
    case 'certificate-host':
      return `The certificate of the server is not for ${tls.certificateHost ?? connection.host}. Check the host. For a tunnel, enter the host name of the certificate.`;
    case 'unknown-host':
      if (redirect) return `The server leads to ${database} at ${redirect.address}, and the host ${redirect.host} was not found. ${otherWay}`;
      return `The host ${proxy ? proxy.host : connection.host} was not found. Check the name, and whether you need a VPN.`;
    case 'unreachable':
      if (redirect) return `The server leads to ${database} at ${redirect.address}, which cannot be reached. ${otherWay}`;
      return `${target} cannot be reached. Check the host, the port, and whether you need a VPN.`;
    case 'no-answer':
      return `${target} answers, but not as a SAP HANA database. Check that the port is the SQL port${tls.enabled ? '' : ', and whether the server needs TLS'}.`;
    case 'timeout':
      return `${target} did not answer in time. Check the host, the port, and whether you need a VPN.`;
    case 'proxy':
      return `The proxy ${proxy?.host}:${proxy?.port} did not open the connection. Check its type and address, and whether it allows this host.`;
    case 'proxy-login':
      return `The proxy ${proxy?.host}:${proxy?.port} refused the login. Enter its password again.`;
    default:
      return messageOf(error);
  }
}

/** `error` as a `ConnectionError` that names the connection and says what to do. */
export function toConnectionError(error: unknown, connection: Connection): ConnectionError {
  const kind = failureOf(error);
  return new ConnectionError(kind, `${connection.name}: ${adviceFor(kind, connection, error)}`, { cause: error });
}

/** The login of the user for the HDI container works, and the container refuses it. */
export function toContainerError(error: unknown, connection: Connection): ConnectionError {
  const { container, user } = hdiOf(connection)!;
  const advice = 'Check the name of the container, and whether the user has the privileges for its API.';
  return new ConnectionError('hdi-container', `${connection.name}: ${user} cannot use the HDI container ${container}: ${messageOf(error)}. ${advice}`, { cause: error });
}

/** A call of the API of the HDI container failed after the login. */
export function toDeploymentError(error: unknown, connection: Connection): Error {
  const { container, user } = hdiOf(connection)!;
  const code = error instanceof SqlError ? error.code : undefined;
  if (code === 258) {
    const advice = 'An administrator of the container can grant them with GRANT_CONTAINER_API_PRIVILEGES and the privileges in _SYS_DI.T_DEFAULT_CONTAINER_USER_PRIVILEGES.';
    return new ConnectionError('hdi-container', `${connection.name}: ${user} does not have all privileges for the API of the HDI container ${container}. ${advice}`, { cause: error });
  }
  if (code === 328 || code === 362) return new ConnectionError('hdi-container', `${connection.name}: the HDI container ${container} does not exist, or ${user} may not see it. Check the name of the container.`, { cause: error });
  if (code !== undefined || error instanceof HdiError) return new ConnectionError('hdi-container', `${connection.name}, HDI container ${container}: ${messageOf(error)}`, { cause: error });
  // the connection was lost
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? toConnectionError(error, connection) : error instanceof Error ? error : new Error(String(error));
}

function xsClassicAdviceFor(kind: ConnectionFailure, connection: Connection, error: unknown): string {
  const access = xsClassicOf(connection);
  if (!access) return messageOf(error);
  const { url, user, ownUser, host, certificateHost } = access;
  switch (kind) {
    case 'xsc-login':
      return ownUser
        ? `The server refused the login of ${user}. Enter the password again. More failed logins lock the user.`
        : `The server at ${url} refused the login of ${user}. The address can lead to another database, because each tenant has its own host name, or the server does not accept basic authentication. Check the address.`;
    case 'xsc-missing':
      return `The server at ${url} has no SAP HANA REST API. Check the address, and ask an administrator whether the delivery unit HANA_DT_BASE is installed.`;
    case 'xsc-response':
      // the repository says itself what is missing
      if (error instanceof RestError && error.reason === 'privilege') return error.message;
    // falls through
    case 'no-answer':
      return `${url} answers, but not like the SAP HANA REST API. Check the address.`;
    case 'tls-unsupported':
      return `${url} does not answer with TLS. Check the port. Use http:// only if the server does not support TLS.`;
    default: {
      // the address and the certificate of XS Classic in the words for those of the database
      const port = Number(new URL(url).port) || (isEncrypted(url) ? 443 : 80);
      return adviceFor(kind, { ...connection, host, port, user, proxy: undefined, tls: { ...connection.tls, certificateHost } }, error);
    }
  }
}

/** As {@link toConnectionError}, for the access to XS Classic. */
export function toXsClassicError(error: unknown, connection: Connection): ConnectionError {
  const kind = failureOf(error);
  return new ConnectionError(kind, `${connection.name}, XS Classic: ${xsClassicAdviceFor(kind, connection, error)}`, { cause: error });
}
