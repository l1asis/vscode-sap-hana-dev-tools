/** `SqlConnection` on the driver `hdb` (`docs/specs/connectivity/live-access.md` §1.2, `connections.md` §3). */
import { LoginTimeoutError } from './connection-error';
import { delimited, SqlError, type LargeValue, type SqlColumn, type SqlExecution, type SqlResultSet, type SqlRow, type SqlSession, type SqlType } from './sql';

type Callback<T extends unknown[]> = (error: unknown, ...results: T) => void;

interface HdbColumn {
  readonly dataType: number;
  readonly length: number;
  readonly fraction: number;
}

interface HdbParameter extends HdbColumn {
  readonly name?: string;
  /** 1: `IN`, 2: `INOUT`, 4: `OUT`. */
  readonly ioType: number;
}

interface HdbResultSet {
  readonly metadata: readonly (HdbColumn & { readonly columnDisplayName: string })[];
  /** The number of rows once all of them have arrived, else -1. */
  getRowCount(): number;
  /** A LOB that starts at its beginning again. Without a part of it, nothing is kept. */
  createLob(locator: { readonly type: number; readonly locatorId: Buffer; readonly charLength: number | string; readonly byteLength: number | string }): HdbLob;
  createArrayStream(length: number): AsyncIterable<unknown[][]> & { on(event: 'error', listener: () => void): unknown };
}

interface HdbLob {
  readonly type: number;
  readonly locatorId: Buffer;
  readonly length: number | string;
  readonly finished: boolean;
  on(event: 'data' | 'end' | 'error', listener: (value: never) => void): void;
  removeListener(event: 'data' | 'end' | 'error', listener: (value: never) => void): void;
  pause(): void;
  resume(): void;
}

interface HdbStatement {
  readonly parameterMetadata?: readonly HdbParameter[];
  exec(values: readonly unknown[], callback: Callback<unknown[]>): void;
  execute(values: readonly unknown[], options: object, callback: Callback<unknown[]>): void;
  drop(callback: Callback<[]>): void;
}

/** The part of the driver's client that this file uses. The package has no types. */
export interface HdbClient {
  on(event: 'error', listener: (error: unknown) => void): void;
  connect(callback: Callback<[]>): void;
  exec(sql: string, callback: Callback<unknown[]>): void;
  /** As `exec`, with open result sets. */
  execute(sql: string, options: object, callback: Callback<unknown[]>): void;
  prepare(sql: string, callback: Callback<[HdbStatement]>): void;
  setClientInfo(key: string, value: string): void;
  disconnect(callback: Callback<[]>): void;
  end(): void;
  /** Closes the socket at once. The statement that runs fails with `error`; without one, it never calls back. */
  destroy(error: Error): void;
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
  /** Reads a `TIMESTAMP` with all digits and a `BOOLEAN` as one (`run-sql.md` §4.1). Other readers rely on the default. */
  readonly exactValues?: boolean;
  readonly proxy?: { readonly type: 'http' | 'socks5'; readonly host: string; readonly port: number; readonly user?: string; readonly password?: string };
}

/** The rows of one page of an open result. */
export const PAGE_ROWS = 1000;

const MAX_OUTPUT_BYTES = 50 * 1024 * 1024;
const OUTPUT_START_BYTES = 1000;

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

function driverOptions({ host, port, database, user, password, tls, exactValues, proxy }: HdbOptions, signal: AbortSignal): Record<string, unknown> {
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
    ...(exactValues ? { dataFormatSupport: 8, vectorOutputType: 'Array' } : {}),
    // the driver hands its options to the socket, which closes on this signal
    signal,
    dynatrace: false,
    openTelemetry: false,
  };
}

/** Logs in and runs the first statement: a user who has to change the password can log in, and only statements fail. */
async function startSession(client: HdbClient, schema: string | undefined): Promise<SqlSession> {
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
export function connectHdb(options: HdbOptions, { signal, timeout = LOGIN_TIMEOUT }: LoginLimits = {}): Promise<SqlSession> {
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

const typeOf = ({ dataType, length, fraction }: HdbColumn): SqlType => ({ code: dataType, length, fraction });

const isLob = (value: unknown): value is HdbLob => typeof value === 'object' && value !== null && 'locatorId' in value && 'resume' in value;

/** Takes the parts of `lob` until it ends or has `limit` bytes. The part that came with the row is there at once. */
const readParts = (lob: HdbLob, limit: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    const settle = (): void => {
      lob.removeListener('data', onData);
      lob.removeListener('end', onEnd);
      lob.removeListener('error', onError);
    };
    const onEnd = (): void => {
      settle();
      resolve(Buffer.concat(parts));
    };
    const onError = (error: unknown): void => {
      settle();
      reject(toError(error));
    };
    const onData = (part: Buffer): void => {
      parts.push(part);
      size += part.length;
      if (size < limit) return;
      lob.pause();
      onEnd();
    };
    lob.on('data', onData);
    lob.on('end', onEnd);
    lob.on('error', onError);
    lob.resume();
  });

const closed = (): Error => Object.assign(new Error('Connection closed'), { code: 'EHDBCLOSE' });

export async function openSession(client: HdbClient): Promise<SqlSession> {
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
  const counted = async <T>(run: () => Promise<T>): Promise<T> => {
    running++;
    try {
      return await run();
    } finally {
      running--;
    }
  };
  const answered = <T extends unknown[]>(run: (callback: Callback<T>) => void): Promise<T> => counted(() => promised(run));

  /** The beginning of a LOB of `rs`, without a request to the server. */
  const largeValue = async (rs: HdbResultSet, lob: HdbLob): Promise<LargeValue> => {
    const start = await readParts(lob, 0);
    const complete = lob.finished;
    const { type, locatorId, length } = lob;
    return {
      start,
      complete,
      read: async (limit) => {
        if (complete) return { bytes: start, complete };
        const again = rs.createLob({ type, locatorId, charLength: length, byteLength: length });
        const bytes = await counted(() => readParts(again, limit));
        return { bytes, complete: again.finished };
      },
    };
  };

  /** A LOB of an `OUT` parameter, which is read at once: it has no result set that would give it again. */
  const largeOutput = async (lob: HdbLob): Promise<LargeValue> => {
    const bytes = await counted(() => readParts(lob, MAX_OUTPUT_BYTES));
    return { start: bytes.subarray(0, OUTPUT_START_BYTES), complete: lob.finished && bytes.length <= OUTPUT_START_BYTES, read: async () => ({ bytes, complete: lob.finished }) };
  };

  const withLobs = async (row: readonly unknown[], read: (lob: HdbLob) => Promise<LargeValue>): Promise<unknown[]> => {
    const values = [...row];
    for (const [i, value] of values.entries()) if (isLob(value)) values[i] = await read(value);
    return values;
  };

  const resultSet = (rs: HdbResultSet): SqlResultSet => {
    const stream = rs.createArrayStream(PAGE_ROWS);
    // the iterator reports it to the reader; without a listener, a session that ends would stop the process
    stream.on('error', () => undefined);
    const pages = stream[Symbol.asyncIterator]();
    let taken = 0;
    return {
      columns: rs.metadata.map((column) => ({ name: column.columnDisplayName, type: typeOf(column) })),
      next: () =>
        counted(async () => {
          const page = await pages.next().catch((error: unknown) => Promise.reject(toError(error)));
          if (page.done) return { rows: [], more: false };
          const rows: unknown[][] = [];
          for (const row of page.value) rows.push(row.some(isLob) ? await withLobs(row, (lob) => largeValue(rs, lob)) : row);
          taken += rows.length;
          const all = rs.getRowCount();
          return { rows, more: rows.length === PAGE_ROWS && (all < 0 || taken < all) };
        }),
    };
  };

  /** What the driver gives for a statement: a number, the scalar outputs of a call, and the result sets. */
  const executionOf = async (results: readonly unknown[], outputs: readonly HdbParameter[] = []): Promise<SqlExecution> => {
    const isResultSet = (value: unknown): value is HdbResultSet => typeof value === 'object' && value !== null && 'createArrayStream' in value;
    const [first] = results;
    const scalars = !isResultSet(first) && typeof first === 'object' && first !== null ? (first as SqlRow) : {};
    const columns = outputs.flatMap(({ name, ...type }): SqlColumn[] => (name !== undefined && name in scalars ? [{ name, type: typeOf(type) }] : []));
    return {
      ...(typeof first === 'number' ? { affected: first } : {}),
      ...(columns.length ? { output: { columns, row: await withLobs(columns.map(({ name }) => scalars[name]), largeOutput) } } : {}),
      results: results.filter(isResultSet).map(resultSet),
    };
  };

  /** As {@link answered}. The driver has no result for `EXPLAIN PLAN`, and says so after the statement ran. */
  const executed = (run: (callback: Callback<unknown[]>) => void): Promise<unknown[]> =>
    answered(run).catch((error: unknown) => {
      if (error instanceof Error && error.message === 'Invalid or unsupported FunctionCode') return [];
      throw error;
    });

  const execute = async (sql: string, parameters: readonly unknown[]): Promise<unknown[]> => {
    const [statement] = await answered<[HdbStatement]>((callback) => client.prepare(sql, callback));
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
    execute: async (sql, bind) => {
      const options = { rowsAsArray: true };
      if (!bind) return executionOf(await executed((callback) => client.execute(sql, options, callback)));
      const [statement] = await answered<[HdbStatement]>((callback) => client.prepare(sql, callback));
      const parameters = statement.parameterMetadata ?? [];
      const values = await bind(parameters.filter(({ ioType }) => ioType !== 4).map(({ name, ...type }) => ({ name, type: typeOf(type) })));
      // a dropped statement would end its result sets; it ends with the session
      return values && executionOf(await executed((callback) => statement.execute(values, options, callback)), parameters.filter(({ ioType }) => ioType !== 1));
    },
    close: async () => {
      // a statement can wait for a long time, and the driver would wait with it
      if (running) return client.destroy(closed());
      await promised((callback) => client.disconnect(callback)).catch(() => undefined);
      client.end();
    },
  };
}
