/** Puts the stand-in for the driver of the database into the extension, so that a case needs no system. */
import type { SqlConnection } from '../../src/connectivity/sql';
import { hdbClient, type RunStandIn, type SessionStandIn } from '../helpers/hdb-client';

export interface Logins {
  /** The logins that reached the driver, as `<user>:<password>@<host>:<port>`. */
  readonly logins: string[];
  /** The calls of procedures, with the user of each. */
  readonly calls: string[];
}

/**
 * Runs `run` while every login gives a client of the test. `refuse` is the error code of a login, and `database` answers
 * the statements, except for the first one of a session and the version of the database. `seen` has the logins while `run`
 * runs, `runs` answers the statements that the user runs, and `sessions` gets the sessions.
 */
export async function withDriver<T extends object>(run: () => Promise<T>, refuse: (password: string) => number | undefined = () => undefined, database?: SqlConnection, seen: Logins = { logins: [], calls: [] }, runs?: RunStandIn, sessions?: SessionStandIn[]): Promise<T & Logins> {
  const { logins, calls } = seen;
  const hdb = require('hdb') as { createClient: unknown };
  const createClient = hdb.createClient;
  hdb.createClient = hdbClient({
    database,
    runs,
    sessions,
    login: ({ user, password, host, port }) => {
      logins.push(`${user}:${password}@${host}:${port}`);
      return refuse(password);
    },
    called: (call) => calls.push(call),
  });
  try {
    return { logins, calls, ...(await run()) };
  } finally {
    hdb.createClient = createClient;
  }
}
