/** Stands in for the client of the driver `hdb`, so that nothing needs a system (`docs/specs/connectivity/live-access.md` §7). */
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import type { SqlConnection } from '../../src/connectivity/sql';

/** The options of a login that the stand-in looks at. */
export interface ClientOptions {
  readonly user: string;
  readonly password: string;
  readonly host: string;
  readonly port: number;
}

/** A type of the driver: 3 is `INTEGER`, 11 `NVARCHAR` and 26 `NCLOB`. */
export interface TypeStandIn {
  readonly name?: string;
  readonly dataType: number;
  readonly length: number;
  readonly fraction: number;
}

/** What the driver gives for the statements of a run (`docs/specs/connectivity/run-sql.md` §2). */
export interface RunStandIn {
  /** A number, the outputs of a call, and results as {@link fakeResult}. Without a reply, the statement runs until the session ends. */
  readonly execute: (sql: string, values?: readonly unknown[]) => Promise<readonly unknown[]>;
  readonly parameters?: (sql: string) => readonly TypeStandIn[];
  /** Takes the rows of a batch (`docs/specs/connectivity/data-import.md` §4). Without an answer, it runs until the session ends. */
  readonly batch?: (sql: string, rows: readonly (readonly unknown[])[]) => Promise<void>;
  /** Gives the rows of `EXPLAIN_PLAN_TABLE` for a statement (`docs/specs/connectivity/query-plan.md` §2). */
  readonly plan?: (sql: string) => Promise<readonly Readonly<Record<string, unknown>>[]>;
  /** A login waits for it. */
  readonly login?: () => Promise<void>;
}

/** An open result of the driver with `total` rows. The driver knows their number once all have arrived. */
export function fakeResult(names: readonly string[], total: number, row: (i: number) => unknown[], createLob: (locator: unknown, options: { readonly readSize: number }) => unknown = () => assert.fail('there is no LOB')): object {
  let sent = 0;
  return {
    metadata: names.map((columnDisplayName) => ({ columnDisplayName, dataType: 11, length: 10, fraction: 0 })),
    getRowCount: () => (sent === total ? total : -1),
    createLob,
    on: () => undefined,
    setFetchSize: () => undefined,
    close: (done: (error: null) => void) => {
      // a closed result gives no more rows
      sent = total;
      done(null);
    },
    createArrayStream: (size: number) =>
      Readable.from(
        (function* () {
          while (sent < total) yield Array.from({ length: Math.min(size, total - sent) }, () => row(sent++));
        })(),
        { highWaterMark: 1 },
      ),
  };
}

/** A session of the stand-in (`docs/specs/connectivity/sql-console.md`). */
export interface SessionStandIn {
  readonly id: string;
  /** The statements that the user runs, with commits, rollbacks and cancellations. */
  readonly sent: string[];
  schema: string;
  isolation: string;
  /** The names of the plans that are in the table, and of those that a commit left there. */
  readonly plans: { readonly open: readonly string[]; readonly committed: readonly string[] };
  /** A commit or a rollback fails with this message. */
  refuse?: string;
  /** The database ends the session. */
  end(): void;
  readonly isClosed: boolean;
}

export interface HdbStandIn {
  /** Gets every session after its login. */
  readonly sessions?: SessionStandIn[];
  /** Answers the statements that the user runs. */
  readonly runs?: RunStandIn;
  /** Answers the statements, except for the first one of a session and the version of the database. */
  readonly database?: SqlConnection;
  /** What the database says about itself. */
  readonly info?: { readonly SYSTEM_ID: string; readonly DATABASE_NAME: string; readonly VERSION: string };
  /** Sees every login, and gives the error code of one that is refused. */
  readonly login?: (options: ClientOptions) => number | undefined;
  /** Sees the calls of procedures, as `<user>: CALL <procedure>`. */
  readonly called?: (call: string) => void;
}

type Done = (error: unknown, ...results: unknown[]) => void;

/** The sessions of all clients by their number. */
const open = new Map<string, { cancel(): void }>();
let connections = 300_000;
/** What starts a transaction that writes. */
const WRITES = /^\s*(?:INSERT|UPDATE|UPSERT|DELETE|MERGE|CALL)\b/i;

/** `createClient` of the driver. */
export function hdbClient({ database, runs, sessions, info = { SYSTEM_ID: 'TST', DATABASE_NAME: 'UNIT', VERSION: '9.10.011.12' }, login, called }: HdbStandIn): (options: ClientOptions) => object {
  const answer = (sql: string, parameters: readonly unknown[], done: Done): void => {
    const reply = sql.startsWith('CALL') ? database!.call(sql, parameters).then(({ output, tables }) => [output, ...tables]) : database!.query(sql, parameters).then((rows) => [rows]);
    reply.then((results) => done(null, ...results), done);
  };
  return (options) => {
    /** The statements that run. */
    const waiting = new Set<Done>();
    const closed: (() => void)[] = [];
    const transaction = { kind: 'none' };
    const plans = new Map<string, readonly unknown[]>();
    const committed: string[] = [];
    const endTransaction = (isKept: boolean): void => {
      if (isKept) committed.push(...plans.keys());
      plans.clear();
      transaction.kind = 'none';
    };
    let isAutoCommit = true;
    let isClosed = false;
    const id = String(++connections);
    const fail = (error: Error): void => waiting.forEach((done) => (waiting.delete(done), done(error)));
    const ended = (): void => {
      if (isClosed) return;
      isClosed = true;
      plans.clear();
      open.delete(id);
      closed.forEach((listener) => listener());
    };
    const session: SessionStandIn = {
      id,
      sent: [],
      schema: options.user,
      isolation: 'READ COMMITTED',
      get plans() {
        return { open: [...plans.keys()], committed };
      },
      end: () => {
        fail(Object.assign(new Error('Connection closed by server'), { code: 'EHDBCLOSE' }));
        ended();
      },
      get isClosed() {
        return isClosed;
      },
    };
    const run = (sql: string, values: readonly unknown[] | undefined, done: Done): void => {
      session.sent.push(sql);
      waiting.add(done);
      const settle: Done = (...reply) => void (waiting.delete(done) && done(...reply));
      const [, name, explained] = /^EXPLAIN PLAN SET STATEMENT_NAME = '(.+?)' FOR\n(.*)$/s.exec(sql) ?? [];
      if (name && runs!.plan) {
        const take = (rows: readonly unknown[]): void => {
          if (!waiting.has(done)) return;
          plans.set(name, rows);
          if (isAutoCommit) endTransaction(true);
          else transaction.kind = 'write';
          settle(null);
        };
        return void runs!.plan(explained).then(take, settle);
      }
      if (/^\s*(?:COMMIT|ROLLBACK)\b/i.test(sql)) endTransaction(/COMMIT/i.test(sql));
      else if (!isAutoCommit && WRITES.test(sql)) transaction.kind = 'write';
      runs!.execute(sql, values).then((results) => settle(null, ...results), settle);
    };
    const runBatch = (sql: string, rows: readonly (readonly unknown[])[], done: Done): void => {
      session.sent.push(`${sql} (${rows.length})`);
      waiting.add(done);
      const settle: Done = (error) => void (waiting.delete(done) && done(error, rows.map(() => 1)));
      if (!isAutoCommit) transaction.kind = 'write';
      runs!.batch!(sql, rows).then(() => settle(null), settle);
    };
    /** What a console sends besides the statements of the user. `false`: it is another statement. */
    const own = (sql: string, callback: Done): boolean => {
      if (sql.includes('CURRENT_CONNECTION')) callback(null, [{ ID: id, SCHEMA: session.schema }]);
      else if (sql.includes('CURRENT_TRANSACTION_ISOLATION_LEVEL')) callback(null, [{ LEVEL: session.isolation }]);
      else if (/^(?:COMMIT|ROLLBACK)$/.test(sql)) {
        session.sent.push(sql);
        if (session.refuse !== undefined) return callback(Object.assign(new Error(session.refuse), { code: 1 })), true;
        endTransaction(sql === 'COMMIT');
        callback(null);
      } else if (sql.startsWith('ALTER SYSTEM CANCEL SESSION')) {
        session.sent.push(sql);
        open.get(sql.split("'")[1])?.cancel();
        callback(null);
      } else if (/^SELECT .* FROM SYS\.EXPLAIN_PLAN_TABLE /.test(sql)) callback(null, plans.get(sql.split("WHERE STATEMENT_NAME = '")[1].split("'")[0]) ?? []);
      else if (sql.startsWith('DELETE FROM SYS.EXPLAIN_')) {
        session.sent.push(sql);
        if (sql.includes('EXPLAIN_PLAN_TABLE')) plans.delete(sql.split("'")[1]);
        callback(null, 0);
      } else return false;
      return true;
    };
    return {
      on: (event: string, listener: () => void) => void (event === 'close' && closed.push(listener)),
      setAutoCommit: (on: boolean) => void (isAutoCommit = on),
      _connection: { _transaction: transaction },
      connect: async (callback: Done) => {
        await runs?.login?.();
        const code = login?.(options);
        if (code === undefined) {
          open.set(id, { cancel: () => (endTransaction(false), fail(Object.assign(new Error('transaction rolled back by an internal error: canceled'), { code: 139 }))) });
          sessions?.push(session);
        }
        callback(code === undefined ? null : Object.assign(new Error('refused by the test'), { code }));
      },
      setClientInfo: () => undefined,
      exec: (sql: string, callback: Done) =>
        own(sql, callback) || (database && !/^SELECT (?:\* FROM SYS\.DUMMY|SYSTEM_ID)/.test(sql) ? answer(sql, [], callback) : callback(null, sql.includes('M_DATABASE') ? [info] : [])),
      execute: (sql: string, _options: object, callback: Done) => run(sql, undefined, callback),
      // the status of an HDI container without changed files
      prepare: (sql: string, callback: (error: null, statement: unknown) => void) => {
        if (sql.startsWith('CALL')) called?.(`${options.user}: ${sql.slice(0, sql.indexOf('('))}`);
        callback(null, {
          parameterMetadata: runs?.parameters?.(sql).map((type) => ({ ioType: 1, ...type })),
          execute: (values: readonly unknown[], _options: object, done: Done) => run(sql, values, done),
          exec: (parameters: readonly unknown[], done: Done) => (runs?.batch && WRITES.test(sql) && !sql.startsWith('CALL') ? runBatch(sql, parameters as readonly (readonly unknown[])[], done) : database ? answer(sql, parameters, done) : done(null, { RETURN_CODE: 0, REQUEST_ID: 1 }, [], [])),
          drop: (done: (error: null) => void) => done(null),
        });
      },
      disconnect: (callback: (error: null) => void) => callback(null),
      end: ended,
      destroy: (error: Error) => {
        fail(error);
        ended();
      },
    };
  };
}
