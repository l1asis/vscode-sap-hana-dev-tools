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

/** The type of a column or a parameter, as the driver names it. */
export interface SqlType {
  /** The code of the type in the protocol of the database. */
  readonly code: number;
  readonly length: number;
  /** The digits after the point; a larger number than a `DECIMAL` can have stands for one without a scale. */
  readonly fraction: number;
}

export interface SqlColumn {
  readonly name: string;
  readonly type: SqlType;
}

/** A parameter that needs a value. */
export interface SqlParameter {
  /** Missing outside of a `CALL` and a `DO` block. */
  readonly name?: string;
  readonly type: SqlType;
}

/** A value whose beginning came with its row. */
export interface LargeValue {
  readonly start: Buffer;
  /** `start` is all of it. */
  readonly complete: boolean;
  /** Reads all of it, or up to about `limit` bytes, while the session is open. */
  read(limit: number): Promise<{ readonly bytes: Buffer; readonly complete: boolean }>;
  /** Gives all of it part by part, each once `write` is done with the one before. An error of `write` ends it. */
  stream(write: (part: Buffer) => Promise<void>): Promise<void>;
  /** The end is lost: `read` and `stream` give only what came with the reply. */
  readonly isShort?: boolean;
}

export const isLargeValue = (value: unknown): value is LargeValue => typeof value === 'object' && value !== null && 'start' in value && 'read' in value;

export interface SqlPage {
  /** The values in the order of the columns; {@link LargeValue} for a LOB. */
  readonly rows: readonly (readonly unknown[])[];
  readonly more: boolean;
}

export interface SqlResultSet {
  readonly columns: readonly SqlColumn[];
  /** The next rows. */
  next(): Promise<SqlPage>;
  /** Frees the result in the database. Its rows and large values cannot be read any more. */
  close(): Promise<void>;
}

export interface SqlExecution {
  /** The affected rows, for a statement that has such a number. */
  readonly affected?: number;
  /** The scalar `OUT` parameters with their columns. */
  readonly output?: { readonly columns: readonly SqlColumn[]; readonly row: readonly unknown[] };
  /** The open result sets. They end with the session. */
  readonly results: readonly SqlResultSet[];
}

/** Gives the values for the parameters, or `undefined` to leave the statement. */
export type Bind = (parameters: readonly SqlParameter[]) => Promise<readonly unknown[] | undefined>;

export interface SqlSession extends SqlConnection {
  /** Runs one statement and leaves its result sets open. With `bind`, it is prepared first. `undefined` when `bind` leaves it. */
  execute(sql: string, bind?: Bind): Promise<SqlExecution | undefined>;
}

/** A prepared statement that runs for many rows of values at once (`data-import.md` §4). */
export interface SqlBatch {
  /** Runs the statement for each row, in one request. Rejects with a {@link BatchError} when the database refuses a row: the others are changed then, until a `ROLLBACK`. */
  run(rows: readonly (readonly unknown[])[]): Promise<void>;
  /** Frees the statement. Nobody waits for it. */
  close(): void;
}

/** A session that goes on after a run, with transactions that the user controls (`sql-console.md`). */
export interface LastingSession extends SqlSession {
  prepare(sql: string): Promise<SqlBatch>;
  /** `false`: changes last until a `COMMIT` or `ROLLBACK`. Applies to the next statement. */
  setAutoCommit(on: boolean): void;
  /** The database says that a transaction with changes is open. */
  readonly hasChanges: boolean;
  /** A statement or a request for rows waits for its answer. */
  readonly busy: boolean;
  /** Calls `listener` when the session ends, also when nobody closed it. */
  onEnd(listener: () => void): void;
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

/** The database refused rows of a batch. */
export class BatchError extends SqlError {
  constructor(
    code: number,
    message: string,
    /** The places of the refused rows in the batch. Missing when the database does not tell them. */
    readonly rows?: readonly number[],
  ) {
    super(code, message);
  }
}

/** `name` as a delimited identifier. */
export const delimited = (name: string): string => `"${name.replace(/"/g, '""')}"`;
