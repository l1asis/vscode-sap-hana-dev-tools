/** Stands in for the client of the driver `hdb`, so that nothing needs a system (`docs/specs/connectivity/live-access.md` §7). */
import type { SqlConnection } from '../../src/connectivity/sql';

/** The options of a login that the stand-in looks at. */
export interface ClientOptions {
  readonly user: string;
  readonly password: string;
  readonly host: string;
  readonly port: number;
}

export interface HdbStandIn {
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
export function hdbClient({ database, info = { SYSTEM_ID: 'TST', DATABASE_NAME: 'UNIT', VERSION: '9.10.011.12' }, login, called }: HdbStandIn): (options: ClientOptions) => object {
  const answer = (sql: string, parameters: readonly unknown[], done: Done): void => {
    const reply = sql.startsWith('CALL') ? database!.call(sql, parameters).then(({ output, tables }) => [output, ...tables]) : database!.query(sql, parameters).then((rows) => [rows]);
    reply.then((results) => done(null, ...results), done);
  };
  return (options) => ({
    on: () => undefined,
    connect: (callback: Done) => {
      const code = login?.(options);
      callback(code === undefined ? null : Object.assign(new Error('refused by the test'), { code }));
    },
    setClientInfo: () => undefined,
    exec: (sql: string, callback: Done) =>
      database && !/^SELECT (?:\* FROM SYS\.DUMMY|SYSTEM_ID)/.test(sql) ? answer(sql, [], callback) : callback(null, sql.includes('M_DATABASE') ? [info] : []),
    // the status of an HDI container without changed files
    prepare: (sql: string, callback: (error: null, statement: unknown) => void) => {
      if (sql.startsWith('CALL')) called?.(`${options.user}: ${sql.slice(0, sql.indexOf('('))}`);
      callback(null, {
        exec: (parameters: readonly unknown[], done: Done) => (database ? answer(sql, parameters, done) : done(null, { RETURN_CODE: 0, REQUEST_ID: 1 }, [], [])),
        drop: (done: (error: null) => void) => done(null),
      });
    },
    disconnect: (callback: (error: null) => void) => callback(null),
    end: () => undefined,
    destroy: () => undefined,
  });
}
