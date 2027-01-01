/** `SqlConnection` on the driver `hdb` (`docs/specs/connectivity/live-access.md` §1.2, `connections.md` §3). */
import { LoginTimeoutError } from './connection-error';
import { BatchError, delimited, SqlError, type LargeValue, type LastingSession, type SqlColumn, type SqlExecution, type SqlResultSet, type SqlRow, type SqlType } from './sql';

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
  createLob(locator: { readonly type: number; readonly locatorId: Buffer; readonly charLength: number | string; readonly byteLength: number | string }, options: { readonly readSize: number }): HdbLob;
  createArrayStream(length: number): AsyncIterable<unknown[][]> & { on(event: 'error', listener: () => void): unknown };
  /** The bytes of each reply with rows. */
  on(event: 'data', listener: (reply: Buffer) => void): unknown;
  /** The most rows of the next replies. */
  setFetchSize(rows: number): unknown;
  close(callback: Callback<[]>): void;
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
  on(event: 'error' | 'close', listener: (error: unknown) => void): void;
  setAutoCommit(on: boolean): void;
  /** The driver has no public access to the flags of the transaction, to the reply that comes with an error, nor to what it sends. */
  readonly _connection: {
    readonly _transaction: { readonly kind: 'none' | 'read' | 'write' };
    readonly readyState?: string;
    /** Sends a request. `receive` gets the error and the reply. */
    send?: (message: unknown, receive: (error: unknown) => void) => unknown;
    /** Reads a reply of the server. The last argument gets the error and the reply. */
    receive?: (...given: unknown[]) => unknown;
  };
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

/** The most rows of one page of an open result, and the number of characters that ends it earlier. */
export const PAGE_ROWS = 1000;
const PAGE_LENGTH = 8_000_000;
/** The rows that the driver gives at once. */
const BATCH_ROWS = 100;

const MB = 1024 * 1024;
/** The size that a reply with rows should have, and the one that it must not exceed when every column is full. */
const REPLY_BYTES = 2 * MB;
const MAX_REPLY_BYTES = 128 * MB;
/** The most rows that the protocol allows in a reply. */
const MAX_REPLY_ROWS = 32_767;
const MIN_REPLY_ROWS = 16;
/** The rows of the first reply that the driver asks for. */
const FIRST_ROWS = [128, 1024] as const;
/** The longest value that comes as a whole with its row. A LOB comes with less. */
const MAX_INLINE = 5000;

/** The most characters or bytes of a LOB that one request reads. Each request takes a round trip. */
const LOB_PART = 4 * MB;

/** The largest request that the driver allows. */
const MAX_PACKET = 2 ** 30 - 1;

const MAX_OUTPUT_BYTES = 50 * 1024 * 1024;
const OUTPUT_START_BYTES = 1000;

export interface LoginLimits {
  /** Gives up the login. */
  readonly signal?: AbortSignal;
  /** The most milliseconds until the session is ready. */
  readonly timeout?: number;
}

const LOGIN_TIMEOUT = 30_000;
/** The longest time that the end of a session waits for the database. */
const CLOSE_TIMEOUT = 5000;
/** The most milliseconds until the first answer of the server. The driver has 5 seconds, which a busy network can take. */
const FIRST_ANSWER_TIMEOUT = 15_000;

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
    initializationTimeout: FIRST_ANSWER_TIMEOUT,
    // without it, a statement with more than 128 KB fails
    packetSizeLimit: MAX_PACKET,
    dynatrace: false,
    openTelemetry: false,
  };
}

/** Logs in and runs the first statement: a user who has to change the password can log in, and only statements fail. */
async function startSession(client: HdbClient, schema: string | undefined): Promise<LastingSession> {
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
export function connectHdb(options: HdbOptions, { signal, timeout = LOGIN_TIMEOUT }: LoginLimits = {}): Promise<LastingSession> {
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

/** Gives the parts of `lob` to `write`, one after the other. */
const writeParts = (lob: HdbLob, write: (part: Buffer) => Promise<void>): Promise<void> =>
  new Promise((resolve, reject) => {
    let writing = Promise.resolve();
    const onData = (part: Buffer): void => {
      lob.pause();
      writing = write(part);
      writing.then(() => lob.resume()).catch(onError);
    };
    const onEnd = (): void => {
      settle();
      writing.then(resolve, reject);
    };
    const onError = (error: unknown): void => {
      settle();
      reject(toError(error));
    };
    const settle = (): void => {
      lob.removeListener('data', onData);
      lob.removeListener('end', onEnd);
      lob.removeListener('error', onError);
    };
    lob.on('data', onData);
    lob.on('end', onEnd);
    lob.on('error', onError);
    lob.resume();
  });

const within = (value: number, min: number, max: number): number => Math.round(Math.max(min, Math.min(max, value)));

/** Lets the number of rows of each reply follow the size of the one before (`run-sql.md` §2.1). */
function fitReplies(rs: HdbResultSet): void {
  const widest = rs.metadata.reduce((sum, { length }) => sum + within(length, 8, MAX_INLINE), 0);
  const most = within(MAX_REPLY_BYTES / widest, FIRST_ROWS[0], MAX_REPLY_ROWS);
  let rows = within(REPLY_BYTES / widest, ...FIRST_ROWS);
  // the first rows came with the reply to the statement, and nobody asked for their number
  let isFirst = true;
  rs.setFetchSize(rows);
  rs.on('data', ({ length }) => {
    if (!isFirst) rs.setFetchSize((rows = within(Math.min((rows * REPLY_BYTES) / Math.max(length, 1), rows * 4), MIN_REPLY_ROWS, most)));
    isFirst = false;
  });
}

/** About the characters that a value of a row has as text. */
const lengthOf = (value: unknown): number => (typeof value === 'string' ? value.length : Buffer.isBuffer(value) ? value.length * 2 : isLob(value) ? 1000 : 8);

/** What the server says instead of a number for a row that it refused. */
const ROW_FAILED = -3;

const closed = (): Error => Object.assign(new Error('Connection closed'), { code: 'EHDBCLOSE' });

export async function openSession(client: HdbClient): Promise<LastingSession> {
  // without a listener the driver drops the errors of the network; the running statement reports them as well
  client.on('error', () => undefined);
  try {
    await promised((callback) => client.connect(callback));
  } catch (error) {
    client.end();
    throw error;
  }

  // the driver packs the rows of a batch in several steps. When the session ends between them, it would throw where nobody can catch it
  const { _connection: connection } = client;
  const { send } = connection;
  if (send) connection.send = (message, receive) => (connection.readyState === 'closed' ? receive(closed()) : send.call(connection, message, receive));

  let isAutoCommit = true;
  /** What fails each request that waits for an answer. */
  const running = new Set<(error: unknown) => void>();
  // the driver forgets requests that it took from its queue while the socket closed
  client.on('close', () => running.forEach((fail) => fail(closed())));
  const counted = async <T>(run: () => Promise<T>): Promise<T> => {
    let fail: (error: unknown) => void = () => undefined;
    const lost = new Promise<never>((_, reject) => (fail = reject));
    running.add(fail);
    try {
      return await Promise.race([run(), lost]);
    } finally {
      running.delete(fail);
    }
  };
  const answered = <T extends unknown[]>(run: (callback: Callback<T>) => void): Promise<T> => counted(() => promised(run));

  /** The beginning of a LOB of `rs`, without a request to the server. */
  const largeValue = async (rs: HdbResultSet, lob: HdbLob): Promise<LargeValue> => {
    const start = await readParts(lob, 0);
    const complete = lob.finished;
    const { type, locatorId, length } = lob;
    const again = (readSize = LOB_PART): HdbLob => rs.createLob({ type, locatorId, charLength: length, byteLength: length }, { readSize });
    return {
      start,
      complete,
      read: async (limit) => {
        if (complete) return { bytes: start, complete };
        // a character has at least one byte
        const whole = again(Math.min(limit, LOB_PART));
        const bytes = await counted(() => readParts(whole, limit));
        // the last part can go far beyond the limit
        return bytes.length > limit ? { bytes: bytes.subarray(0, limit), complete: false } : { bytes, complete: whole.finished };
      },
      stream: (write) => (complete ? write(start) : counted(() => writeParts(again(), write))),
    };
  };

  /** A LOB of an `OUT` parameter, which is read at once: it has no result set that would give it again. */
  const largeOutput = async (lob: HdbLob): Promise<LargeValue> => {
    const bytes = await counted(() => readParts(lob, MAX_OUTPUT_BYTES));
    const isShort = !lob.finished;
    return { start: bytes.subarray(0, OUTPUT_START_BYTES), complete: !isShort && bytes.length <= OUTPUT_START_BYTES, read: async () => ({ bytes, complete: !isShort }), stream: (write) => write(bytes), isShort };
  };

  const withLobs = async (row: readonly unknown[], read: (lob: HdbLob) => Promise<LargeValue>): Promise<unknown[]> => {
    const values = [...row];
    for (const [i, value] of values.entries()) if (isLob(value)) values[i] = await read(value);
    return values;
  };

  const resultSet = (rs: HdbResultSet, closed: () => void): SqlResultSet => {
    fitReplies(rs);
    const stream = rs.createArrayStream(BATCH_ROWS);
    // the iterator reports it to the reader; without a listener, a session that ends would stop the process
    stream.on('error', () => undefined);
    const batches = stream[Symbol.asyncIterator]();
    let taken = 0;
    return {
      columns: rs.metadata.map((column) => ({ name: column.columnDisplayName, type: typeOf(column) })),
      next: () =>
        counted(async () => {
          const rows: unknown[][] = [];
          let size = 0;
          while (rows.length < PAGE_ROWS && size < PAGE_LENGTH) {
            const batch = await batches.next().catch((error: unknown) => Promise.reject(toError(error)));
            if (batch.done) return { rows, more: false };
            for (const row of batch.value) {
              for (const value of row) size += lengthOf(value);
              rows.push(row.some(isLob) ? await withLobs(row, (lob) => largeValue(rs, lob)) : row);
            }
            taken += batch.value.length;
            const all = rs.getRowCount();
            if (batch.value.length < BATCH_ROWS || (all >= 0 && taken >= all)) return { rows, more: false };
          }
          return { rows, more: true };
        }),
      close: () => promised<[]>((callback) => rs.close(callback)).then(closed),
    };
  };

  /** What the driver gives for a statement: a number, the scalar outputs of a call, and the result sets. */
  const executionOf = async (results: readonly unknown[], statement?: HdbStatement): Promise<SqlExecution> => {
    const outputs = (statement?.parameterMetadata ?? []).filter(({ ioType }) => ioType !== 1);
    const isResultSet = (value: unknown): value is HdbResultSet => typeof value === 'object' && value !== null && 'createArrayStream' in value;
    const [first] = results;
    const scalars = !isResultSet(first) && typeof first === 'object' && first !== null ? (first as SqlRow) : {};
    const columns = outputs.flatMap(({ name, ...type }): SqlColumn[] => (name !== undefined && name in scalars ? [{ name, type: typeOf(type) }] : []));
    const output = columns.length ? { columns, row: await withLobs(columns.map(({ name }) => scalars[name]), largeOutput) } : undefined;
    const sets = results.filter(isResultSet);
    // a dropped statement ends its result sets
    let open = sets.length;
    const closed = (): void => {
      if (statement && --open <= 0) drop(statement);
    };
    if (!open) closed();
    return { ...(typeof first === 'number' ? { affected: first } : {}), ...(output ? { output } : {}), results: sets.map((rs) => resultSet(rs, closed)) };
  };

  /** Frees a prepared statement. Nobody waits for it. */
  const drop = (statement: HdbStatement): void => statement.drop(() => undefined);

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
      await answered<[]>((callback) => statement.drop(callback)).catch(() => undefined);
    }
  };

  /** Runs the statement for all rows, and finds out which ones were refused: the driver leaves that out of its error. */
  const runBatch = async (statement: HdbStatement, rows: readonly (readonly unknown[])[]): Promise<void> => {
    const { receive } = connection;
    let results: unknown;
    if (receive) {
      connection.receive = (...given) => {
        const done = given.pop();
        const heard = (error: unknown, reply?: { readonly rowsAffected?: unknown }): void => {
          if (error) results = reply?.rowsAffected;
          (done as Callback<[unknown]>)(error, reply);
        };
        return receive.call(connection, ...given, typeof done === 'function' ? heard : done);
      };
    }
    try {
      await answered((callback) => statement.exec(rows, callback));
    } catch (error) {
      if (!(error instanceof SqlError)) throw error;
      // most errors refuse the whole batch without its rows. With large values, the driver sends the rows in several requests, and the reply is only about the last one
      const isKnown = Array.isArray(results) && results.length === rows.length;
      throw new BatchError(error.code, error.message, rows.length === 1 ? [0] : isKnown ? (results as unknown[]).flatMap((one, i) => (one === ROW_FAILED ? [i] : [])) : undefined);
    } finally {
      if (receive) connection.receive = receive;
    }
  };

  return {
    prepare: async (sql) => {
      const [statement] = await answered<[HdbStatement]>((callback) => client.prepare(sql, callback));
      return { run: (rows) => runBatch(statement, rows), close: () => drop(statement) };
    },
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
      try {
        const values = await bind(parameters.filter(({ ioType }) => ioType !== 4).map(({ name, ...type }) => ({ name, type: typeOf(type) })));
        if (values) return await executionOf(await executed((callback) => statement.execute(values, options, callback)), statement);
      } catch (error) {
        drop(statement);
        throw error;
      }
      drop(statement);
      return undefined;
    },
    setAutoCommit: (on) => {
      isAutoCommit = on;
      client.setAutoCommit(on);
    },
    get hasChanges() {
      // with auto-commit, the flag can be left from before
      return !isAutoCommit && client._connection._transaction.kind === 'write';
    },
    get busy() {
      return running.size > 0;
    },
    onEnd: (listener) => client.on('close', listener),
    close: async () => {
      // a statement can wait for a long time, and the driver would wait with it
      if (running.size) return client.destroy(closed());
      let timer: ReturnType<typeof setTimeout> | undefined;
      const disconnected = promised((callback) => client.disconnect(callback)).catch(() => undefined);
      // nothing answers when the network is gone
      const late = new Promise<void>((resolve) => (timer = setTimeout(() => resolve(client.destroy(closed())), CLOSE_TIMEOUT)));
      await Promise.race([disconnected, late]);
      clearTimeout(timer);
      client.end();
    },
  };
}
