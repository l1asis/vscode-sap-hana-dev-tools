/**
 * The SQL access that the live features share (`docs/specs/connectivity/live-access.md` §1).
 *
 * The features get a connection as a parameter, so that tests can pass a stand-in.
 */

export type SqlRow = Readonly<Record<string, unknown>>;

export interface SqlCallResult {
  /** The scalar `OUT` parameters by name. */
  readonly output: SqlRow;
  /** The table `OUT` parameters in the order of the signature. */
  readonly tables: readonly (readonly SqlRow[])[];
}

export interface SqlConnection {
  /** Runs one statement and returns its rows. */
  query(sql: string, parameters?: readonly unknown[]): Promise<readonly SqlRow[]>;
  /** Runs one `CALL`. */
  call(sql: string, parameters?: readonly unknown[]): Promise<SqlCallResult>;
  close(): Promise<void>;
}

/** The database refused a login or a statement. */
export class SqlError extends Error {
  constructor(
    /** The error code of the database (§5). */
    readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = 'SqlError';
  }
}

/** `name` as a delimited identifier. */
export const delimited = (name: string): string => `"${name.replace(/"/g, '""')}"`;
