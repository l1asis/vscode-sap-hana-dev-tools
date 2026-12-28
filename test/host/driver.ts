/** Stands in for the driver of the database, so that a case needs no system. */
import type { SqlConnection } from '../../src/connectivity/sql';

export interface Logins {
  /** The logins that reached the driver, as `<user>:<password>@<host>:<port>`. */
  readonly logins: string[];
  /** The calls of procedures, with the user of each. */
  readonly calls: string[];
}

/**
 * Runs `run` while every login gives a client of the test. `refuse` is the error code of a login, and `database` answers
 * the statements, except for the first one of a session and the version of the database. `seen` has the logins while `run`
 * runs.
 */
export async function withDriver<T extends object>(run: () => Promise<T>, refuse: (password: string) => number | undefined = () => undefined, database?: SqlConnection, seen: Logins = { logins: [], calls: [] }): Promise<T & Logins> {
  const { logins, calls } = seen;
  const hdb = require('hdb') as { createClient: unknown };
  const createClient = hdb.createClient;
  type Done = (error: unknown, ...results: unknown[]) => void;
  const answer = (sql: string, parameters: readonly unknown[], done: Done): void => {
    const reply = sql.startsWith('CALL') ? database!.call(sql, parameters).then(({ output, tables }) => [output, ...tables]) : database!.query(sql, parameters).then((rows) => [rows]);
    reply.then((results) => done(null, ...results), done);
  };
  hdb.createClient = (options: { user: string; password: string; host: string; port: number }) => ({
    on: () => undefined,
    connect: (callback: (error: unknown) => void) => {
      logins.push(`${options.user}:${options.password}@${options.host}:${options.port}`);
      const code = refuse(options.password);
      callback(code === undefined ? null : Object.assign(new Error('refused by the test'), { code }));
    },
    setClientInfo: () => undefined,
    exec: (sql: string, callback: Done) =>
      database && !/^SELECT (?:\* FROM SYS\.DUMMY|SYSTEM_ID)/.test(sql) ? answer(sql, [], callback) : callback(null, sql.includes('M_DATABASE') ? [{ SYSTEM_ID: 'TST', DATABASE_NAME: 'UNIT', VERSION: '9.10.011.12' }] : []),
    // the status of an HDI container without changed files
    prepare: (sql: string, callback: (error: null, statement: unknown) => void) => {
      if (sql.startsWith('CALL')) calls.push(`${options.user}: ${sql.slice(0, sql.indexOf('('))}`);
      callback(null, {
        exec: (parameters: readonly unknown[], done: Done) => (database ? answer(sql, parameters, done) : done(null, { RETURN_CODE: 0, REQUEST_ID: 1 }, [], [])),
        drop: (done: (error: null) => void) => done(null),
      });
    },
    disconnect: (callback: (error: null) => void) => callback(null),
    end: () => undefined,
    destroy: () => undefined,
  });
  try {
    return { logins, calls, ...(await run()) };
  } finally {
    hdb.createClient = createClient;
  }
}
