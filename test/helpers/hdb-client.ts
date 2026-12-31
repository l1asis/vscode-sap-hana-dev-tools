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
    createArrayStream: (size: number) =>
      Readable.from(
        (function* () {
          while (sent < total) yield Array.from({ length: Math.min(size, total - sent) }, () => row(sent++));
        })(),
        { highWaterMark: 1 },
      ),
  };
}

export interface HdbStandIn {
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

/** `createClient` of the driver. */
export function hdbClient({ database, runs, info = { SYSTEM_ID: 'TST', DATABASE_NAME: 'UNIT', VERSION: '9.10.011.12' }, login, called }: HdbStandIn): (options: ClientOptions) => object {
  const answer = (sql: string, parameters: readonly unknown[], done: Done): void => {
    const reply = sql.startsWith('CALL') ? database!.call(sql, parameters).then(({ output, tables }) => [output, ...tables]) : database!.query(sql, parameters).then((rows) => [rows]);
    reply.then((results) => done(null, ...results), done);
  };
  return (options) => {
    /** The statements that run. */
    const waiting = new Set<Done>();
    const run = (sql: string, values: readonly unknown[] | undefined, done: Done): void => {
      waiting.add(done);
      const settle: Done = (...reply) => void (waiting.delete(done) && done(...reply));
      runs!.execute(sql, values).then((results) => settle(null, ...results), settle);
    };
    return {
      on: () => undefined,
      connect: (callback: Done) => {
        const code = login?.(options);
        callback(code === undefined ? null : Object.assign(new Error('refused by the test'), { code }));
      },
      setClientInfo: () => undefined,
      exec: (sql: string, callback: Done) =>
        database && !/^SELECT (?:\* FROM SYS\.DUMMY|SYSTEM_ID)/.test(sql) ? answer(sql, [], callback) : callback(null, sql.includes('M_DATABASE') ? [info] : []),
      execute: (sql: string, _options: object, callback: Done) => run(sql, undefined, callback),
      // the status of an HDI container without changed files
      prepare: (sql: string, callback: (error: null, statement: unknown) => void) => {
        if (sql.startsWith('CALL')) called?.(`${options.user}: ${sql.slice(0, sql.indexOf('('))}`);
        callback(null, {
          parameterMetadata: runs?.parameters?.(sql).map((type) => ({ ioType: 1, ...type })),
          execute: (values: readonly unknown[], _options: object, done: Done) => run(sql, values, done),
          exec: (parameters: readonly unknown[], done: Done) => (database ? answer(sql, parameters, done) : done(null, { RETURN_CODE: 0, REQUEST_ID: 1 }, [], [])),
          drop: (done: (error: null) => void) => done(null),
        });
      },
      disconnect: (callback: (error: null) => void) => callback(null),
      end: () => undefined,
      destroy: (error: Error) => waiting.forEach((done) => done(error)),
    };
  };
}
