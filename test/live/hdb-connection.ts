/** `SqlConnection` on the driver `hdb` (`docs/specs/connectivity/live-access.md` §1.2). */
import { SqlError, type SqlConnection, type SqlRow } from '../../src/connectivity/sql';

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
  disconnect(callback: Callback<[]>): void;
  end(): void;
}

export interface HdbOptions {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly password: string;
  readonly tls: boolean;
  /** A certificate authority in PEM format. */
  readonly ca?: string;
}

const promised = <T extends unknown[]>(run: (callback: Callback<T>) => void): Promise<T> =>
  new Promise((resolve, reject) => run((error, ...results) => (error ? reject(toError(error)) : resolve(results))));

/** The driver gives the code of the database as a number, and its own codes as text. */
const toError = (error: unknown): unknown => {
  if (error instanceof Error && 'code' in error && typeof error.code === 'number') return new SqlError(error.code, error.message);
  return error;
};

/** Opens one session. A failed login is not repeated: that would lock the user. */
export async function connectHdb(options: HdbOptions): Promise<SqlConnection> {
  const { host, port, user, password, tls, ca } = options;
  const hdb = require('hdb') as { createClient(options: Record<string, unknown>): HdbClient };
  return openSession(
    hdb.createClient({
      host,
      port,
      user,
      password,
      ...(tls ? { useTLS: true, ...(ca === undefined ? {} : { ca: [ca], sslUseDefaultTrustStore: true }) } : {}),
      dynatrace: false,
      openTelemetry: false,
    }),
  );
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

  const execute = async (sql: string, parameters: readonly unknown[]): Promise<unknown[]> => {
    const [statement] = await promised<[HdbStatement]>((callback) => client.prepare(sql, callback));
    try {
      return await promised((callback) => statement.exec(parameters, callback));
    } finally {
      await promised((callback) => statement.drop(callback)).catch(() => undefined);
    }
  };

  return {
    query: async (sql, parameters = []) => {
      const [rows] = parameters.length ? await execute(sql, parameters) : await promised((callback) => client.exec(sql, callback));
      return Array.isArray(rows) ? (rows as SqlRow[]) : [];
    },
    call: async (sql, parameters = []) => {
      const [output, ...tables] = await execute(sql, parameters);
      return { output: (output ?? {}) as SqlRow, tables: tables as SqlRow[][] };
    },
    close: async () => {
      await promised((callback) => client.disconnect(callback)).catch(() => undefined);
      client.end();
    },
  };
}
