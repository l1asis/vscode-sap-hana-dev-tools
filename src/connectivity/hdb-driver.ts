/** `SqlConnection` on the driver `hdb` (`docs/specs/connectivity/live-access.md` §1.2, `connections.md` §3). */
import { LoginTimeoutError } from './connection-error';
import { delimited, SqlError, type SqlConnection, type SqlRow } from './sql';

type Callback<T extends unknown[]> = (error: unknown, ...results: T) => void;

interface HdbStatement {
  exec(values: readonly unknown[], callback: Callback<unknown[]>): void;
  drop(callback: Callback<[]>): void;
}

/** The part of the driver's client that this file uses. The package has no types. */
export interface HdbClient {
  on(event: 'error', listener: (error: unknown) => void): void;
  connect(callback: Callback<[]>): void;
  exec(sql: string, callback: Callback<unknown[]>): void;
  prepare(sql: string, callback: Callback<[HdbStatement]>): void;
  setClientInfo(key: string, value: string): void;
  disconnect(callback: Callback<[]>): void;
  end(): void;
  /** Closes the socket at once. The statements that wait fail. */
  destroy(): void;
}

export interface HdbOptions {
  readonly host: string;
  readonly port: number;
  /** The tenant database. The driver asks the server at the port for its address. */
  readonly database?: string;
  readonly user: string;
  readonly password: string;
  /** The current schema of the session. */
  readonly schema?: string;
  /** `false` for a connection without TLS. */
  readonly tls:
    | false
    | {
        /** A certificate authority in PEM format, in addition to those that Node.js trusts. */
        readonly ca?: string;
        /** The host name that the certificate has to hold, when it is not `host`. */
        readonly certificateHost?: string;
        /** `false` accepts any certificate. */
        readonly validateCertificate?: boolean;
      };
  readonly proxy?: { readonly type: 'http' | 'socks5'; readonly host: string; readonly port: number; readonly user?: string; readonly password?: string };
}

export interface LoginLimits {
  /** Gives up the login. */
  readonly signal?: AbortSignal;
  /** The most milliseconds until the session is ready. */
  readonly timeout?: number;
}

const LOGIN_TIMEOUT = 30_000;

/** The value of the session variable `APPLICATION`, by which administrators tell the sessions of the extension. */
const APPLICATION = 'Developer Tools for SAP HANA';

const promised = <T extends unknown[]>(run: (callback: Callback<T>) => void): Promise<T> =>
  new Promise((resolve, reject) => run((error, ...results) => (error ? reject(toError(error)) : resolve(results))));

/** The driver gives the code of the database as a number, and its own codes as text. */
const toError = (error: unknown): unknown => {
  if (error instanceof Error && 'code' in error && typeof error.code === 'number') return new SqlError(error.code, error.message);
  return error;
};

interface Hdb {
  createClient(options: Record<string, unknown>): HdbClient;
}

/** Loads the driver, which writes every request to a file when it finds `HDB_TRACE` at that moment. */
function loadDriver(): Hdb {
  const trace = process.env.HDB_TRACE;
  delete process.env.HDB_TRACE;
  try {
    return require('hdb') as Hdb;
  } finally {
    if (trace !== undefined) process.env.HDB_TRACE = trace;
  }
}

function driverOptions({ host, port, database, user, password, tls, proxy }: HdbOptions, signal: AbortSignal): Record<string, unknown> {
  return {
    host,
    port,
    user,
    password,
    ...(database === undefined ? {} : { databaseName: database }),
    // always given: a proxy of the type HTTP changes its default
    useTLS: tls !== false,
    ...(tls === false
      ? {}
      : {
          rejectUnauthorized: tls.validateCertificate ?? true,
          ...(tls.ca === undefined ? {} : { ca: [tls.ca], sslUseDefaultTrustStore: true }),
          ...(tls.certificateHost === undefined ? {} : { servername: tls.certificateHost }),
        }),
    ...(proxy
      ? {
          proxyHostname: proxy.host,
          proxyPort: proxy.port,
          proxyHttp: proxy.type === 'http',
          // the driver would send the text "undefined" for a missing password
          ...(proxy.user === undefined ? {} : { proxyUserName: proxy.user, proxyPassword: proxy.password ?? '' }),
        }
      : {}),
    // the driver hands its options to the socket, which closes on this signal
    signal,
    dynatrace: false,
    openTelemetry: false,
  };
}

/** Logs in and runs the first statement: a user who has to change the password can log in, and only statements fail. */
async function startSession(client: HdbClient, schema: string | undefined): Promise<SqlConnection> {
  const connection = await openSession(client);
  client.setClientInfo('APPLICATION', APPLICATION);
  try {
    await connection.query(schema === undefined ? 'SELECT * FROM SYS.DUMMY' : `SET SCHEMA ${delimited(schema)}`);
    return connection;
  } catch (error) {
    await connection.close();
    throw error;
  }
}

/** Opens one session. A failed login is not repeated: that would lock the user. */
export function connectHdb(options: HdbOptions, { signal, timeout = LOGIN_TIMEOUT }: LoginLimits = {}): Promise<SqlConnection> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const socket = new AbortController();
    const client = loadDriver().createClient(driverOptions(options, socket.signal));
    const opening = startSession(client, options.schema);

    const settle = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    };
    const giveUp = (reason: unknown): void => {
      settle();
      reject(reason);
      socket.abort();
      client.end();
      // a login through a proxy can still succeed
      opening.then((connection) => connection.close(), () => undefined);
    };
    const cancel = (): void => giveUp(signal?.reason);
    const timer = setTimeout(() => giveUp(new LoginTimeoutError(timeout / 1000)), timeout);
    signal?.addEventListener('abort', cancel, { once: true });

    opening.then(
      (connection) => {
        settle();
        resolve(connection);
      },
      (error: unknown) => {
        settle();
        reject(error);
      },
    );
  });
}

export async function openSession(client: HdbClient): Promise<SqlConnection> {
  // without a listener the driver drops the errors of the network; the running statement reports them as well
  client.on('error', () => undefined);
  try {
    await promised((callback) => client.connect(callback));
  } catch (error) {
    client.end();
    throw error;
  }

  /** The statements that wait for an answer. */
  let running = 0;
  const answered = async <T extends unknown[]>(run: (callback: Callback<T>) => void): Promise<T> => {
    running++;
    try {
      return await promised(run);
    } finally {
      running--;
    }
  };

  const execute = async (sql: string, parameters: readonly unknown[]): Promise<unknown[]> => {
    const [statement] = await promised<[HdbStatement]>((callback) => client.prepare(sql, callback));
    try {
      return await answered((callback) => statement.exec(parameters, callback));
    } finally {
      await promised((callback) => statement.drop(callback)).catch(() => undefined);
    }
  };

  return {
    query: async (sql, parameters = []) => {
      const [rows] = parameters.length ? await execute(sql, parameters) : await answered((callback) => client.exec(sql, callback));
      return Array.isArray(rows) ? (rows as SqlRow[]) : [];
    },
    call: async (sql, parameters = []) => {
      const [output, ...tables] = await execute(sql, parameters);
      return { output: (output ?? {}) as SqlRow, tables: tables as SqlRow[][] };
    },
    close: async () => {
      // a statement can wait for a long time, and the driver would wait with it
      if (running) return client.destroy();
      await promised((callback) => client.disconnect(callback)).catch(() => undefined);
      client.end();
    },
  };
}
