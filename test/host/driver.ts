/** Stands in for the driver of the database, so that a case needs no system. */

export interface Logins {
  /** The logins that reached the driver, as `<user>:<password>@<host>:<port>`. */
  readonly logins: string[];
}

/** Runs `run` while every login gives a client of the test. `refuse` is the error code of a login. */
export async function withDriver<T extends object>(run: () => Promise<T>, refuse: (password: string) => number | undefined = () => undefined): Promise<T & Logins> {
  const logins: string[] = [];
  const hdb = require('hdb') as { createClient: unknown };
  const createClient = hdb.createClient;
  hdb.createClient = (options: { user: string; password: string; host: string; port: number }) => ({
    on: () => undefined,
    connect: (callback: (error: unknown) => void) => {
      logins.push(`${options.user}:${options.password}@${options.host}:${options.port}`);
      const code = refuse(options.password);
      callback(code === undefined ? null : Object.assign(new Error('refused by the test'), { code }));
    },
    setClientInfo: () => undefined,
    exec: (sql: string, callback: (error: null, rows: unknown[]) => void) =>
      callback(null, sql.includes('M_DATABASE') ? [{ SYSTEM_ID: 'TST', DATABASE_NAME: 'UNIT', VERSION: '9.10.011.12' }] : []),
    disconnect: (callback: (error: null) => void) => callback(null),
    end: () => undefined,
  });
  try {
    return { logins, ...(await run()) };
  } finally {
    hdb.createClient = createClient;
  }
}
