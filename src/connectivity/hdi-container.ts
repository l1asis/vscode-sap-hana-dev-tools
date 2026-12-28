/** The API of an HDI container (`docs/specs/connectivity/live-access.md` §4, `docs/specs/connectivity/hdi-deployment.md` §1). */
import { delimited, type SqlConnection, type SqlRow } from './sql';

export interface HdiMessage {
  readonly severity: string;
  readonly code: string;
  readonly message: string;
  /** The file that the message is about, `''` without one. */
  readonly path: string;
  /** `<line>:<column>` in the file with an optional end, `0:0` or `''` without a position. */
  readonly location: string;
  /** How deep the message is below the call. */
  readonly level: number;
  /** `SUMMARY`, `HDI` or `PLUGIN`. */
  readonly type: string;
}

export interface HdiFileStatus {
  readonly path: string;
  /** `A` added, `M` modified, `D` deleted. */
  readonly status: string;
}

export interface HdiContainerStatus {
  readonly requestId: string;
  readonly messages: readonly HdiMessage[];
  /** The files whose work version differs from the deployed one. */
  readonly files: readonly HdiFileStatus[];
}

/** A file or, with `/` at the end of the path and no content, a folder. */
export interface HdiFile {
  readonly path: string;
  readonly content?: Uint8Array;
}

/** A make as `M_JOBS` shows it. */
export interface HdiJob {
  readonly requestId: string;
  readonly user: string;
  readonly status: string;
  readonly current: number;
  readonly total: number;
  readonly active: boolean;
}

export interface HdiObject {
  readonly name: string;
  readonly type: string;
  readonly path: string;
}

/** A call of the container API ended with a negative return code. */
export class HdiError extends Error {
  constructor(
    readonly returnCode: number,
    readonly requestId: string,
    readonly messages: readonly HdiMessage[],
  ) {
    super(messages.find((m) => /ERROR/i.test(m.severity))?.message ?? `The HDI call failed with return code ${returnCode}.`);
    this.name = 'HdiError';
  }
}

/** `READ_DEPLOYED`: the file is not deployed. */
const NOT_DEPLOYED = '8212757';

/** The table types of the parameters with the columns that are filled. */
const COLUMNS = {
  TT_FILESFOLDERS: ['PATH'],
  TT_FILESFOLDERS_CONTENT: ['PATH', 'CONTENT'],
  TT_OBJECTS: ['DOMAIN', 'URI'],
  TT_PARAMETERS: ['KEY', 'VALUE'],
} as const;

const NO_FILES = '_SYS_DI.T_NO_FILESFOLDERS';
const NO_PARAMETERS = '_SYS_DI.T_NO_PARAMETERS';

type Rows = readonly (readonly unknown[])[];
type Table = readonly [type: keyof typeof COLUMNS, rows: Rows];

const paths = (list: readonly string[]): Table | string => (list.length ? ['TT_FILESFOLDERS', list.map((path) => [path])] : NO_FILES);
const parameters = (values: Readonly<Record<string, string>>): Table => ['TT_PARAMETERS', Object.entries(values)];

/** The calls of one container in one session. They run one after another. */
export class HdiContainer {
  private tables = 0;

  constructor(
    private readonly connection: SqlConnection,
    readonly name: string,
  ) {}

  private get schema(): string {
    return delimited(`${this.name}#DI`);
  }

  /** Calls a procedure. A parameter is an expression, or the rows of a table, which gets a temporary one. */
  private async call(procedure: string, given: readonly (string | Table)[], hasResult = false): Promise<{ readonly requestId: string; readonly messages: HdiMessage[]; readonly rows: readonly SqlRow[] }> {
    const created: string[] = [];
    try {
      const expressions: string[] = [];
      for (const parameter of given) {
        if (typeof parameter === 'string') {
          expressions.push(parameter);
          continue;
        }
        const [type, rows] = parameter;
        const table = `#HDI_${++this.tables}`;
        await this.connection.query(`CREATE LOCAL TEMPORARY COLUMN TABLE ${table} LIKE _SYS_DI.${type}`);
        created.push(table);
        const columns = COLUMNS[type];
        // all rows in one request
        await this.connection.query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, rows);
        expressions.push(table);
      }
      const { output, tables } = await this.connection.call(`CALL ${this.schema}.${delimited(procedure)}(${[...expressions, '?', '?', '?', ...(hasResult ? ['?'] : [])].join(', ')})`);
      const returnCode = Number(output.RETURN_CODE);
      const requestId = text(output.REQUEST_ID);
      const messages = (tables[0] ?? []).map(toMessage);
      if (!(returnCode >= 0)) throw new HdiError(returnCode, requestId, messages);
      return { requestId, messages, rows: tables[1] ?? [] };
    } finally {
      // the session may be closed by now, and the tables with it
      for (const table of created) await this.connection.query(`DROP TABLE ${table}`).catch(() => undefined);
    }
  }

  private view(name: string, columns: readonly string[], condition: string, values: readonly unknown[] = []): Promise<readonly SqlRow[]> {
    return this.connection.query(`SELECT ${columns.join(', ')} FROM ${this.schema}.${delimited(name)} ${condition}`, values);
  }

  /** The files whose work version differs from the deployed one: all, or those of the paths. */
  async status(of: readonly string[] = []): Promise<HdiContainerStatus> {
    const { requestId, messages, rows } = await this.call('STATUS', [paths(of), NO_PARAMETERS], true);
    return { requestId, messages, files: rows.map((row) => ({ path: text(row.PATH), status: text(row.STATUS) })) };
  }

  /** Writes files and folders. The folders above a file have to exist, or come before it. */
  async write(files: readonly HdiFile[]): Promise<void> {
    await this.call('WRITE', [['TT_FILESFOLDERS_CONTENT', files.map(({ path, content }) => [path, content === undefined ? null : Buffer.from(content)])], NO_PARAMETERS]);
  }

  /** Deletes work files. Missing ones are fine. */
  async delete(of: readonly string[]): Promise<void> {
    await this.call('DELETE', [paths(of), parameters({ ignore_non_existing_paths: 'true' })]);
  }

  /** Starts a make, and gives the ID of its request. A simulated one finds the same errors and changes nothing. */
  async startMake(deploy: readonly string[], undeploy: readonly string[], simulate = false): Promise<string> {
    return (await this.call('MAKE_ASYNC', [paths(deploy), paths(undeploy), '_SYS_DI.T_NO_FILESFOLDERS_PARAMETERS', simulate ? parameters({ simulate_make: 'true' }) : NO_PARAMETERS])).requestId;
  }

  async cancel(requestId: string): Promise<void> {
    if (!/^\d+$/.test(requestId)) throw new Error(`${requestId} is no request.`);
    await this.call('CANCEL', [requestId, NO_PARAMETERS]);
  }

  /** The makes that run, and the one of `requestId` also when it has ended. The oldest is the first. */
  async jobs(requestId?: string): Promise<HdiJob[]> {
    const columns = ['REQUEST_ID', 'USER_NAME', 'STATUS', 'CURRENT_JOB', 'NUM_JOBS', 'IS_INTERNAL_CONNECTION_ACTIVE'];
    const own = requestId === undefined ? '' : ' OR REQUEST_ID = ?';
    const rows = await this.view('M_JOBS', columns, `WHERE IS_INTERNAL_CONNECTION_ACTIVE = 'TRUE'${own} ORDER BY REQUEST_ID`, requestId === undefined ? [] : [requestId]);
    return rows.map((row) => ({
      requestId: text(row.REQUEST_ID),
      user: text(row.USER_NAME),
      status: text(row.STATUS),
      current: Number(row.CURRENT_JOB) || 0,
      total: Number(row.NUM_JOBS) || 0,
      active: text(row.IS_INTERNAL_CONNECTION_ACTIVE) === 'TRUE',
    }));
  }

  /** The messages of a request after a row. */
  async messages(requestId: string, after: number): Promise<{ readonly messages: HdiMessage[]; readonly last: number }> {
    const columns = ['ROW_ID', 'LEVEL', 'TYPE', 'PATH', 'SEVERITY', 'MESSAGE_CODE', 'MESSAGE', 'LOCATION'];
    const rows = await this.view('M_MESSAGES', columns, 'WHERE REQUEST_ID = ? AND ROW_ID > ? ORDER BY ROW_ID', [requestId, after]);
    return { messages: rows.map(toMessage), last: rows.length ? Number(rows[rows.length - 1].ROW_ID) : after };
  }

  /** The SHA-256 of all deployed files, in hexadecimal digits, by their paths. */
  async deployed(): Promise<Map<string, string>> {
    const { rows } = await this.call('LIST_DEPLOYED', [NO_FILES, parameters({ recursive: 'true', ignore_folders: 'true' })], true);
    return new Map(rows.map((row) => [text(row.PATH), text(row.SHA256).toLowerCase()]));
  }

  /** The contents of deployed files. All of them have to be deployed. */
  async readAllDeployed(of: readonly string[]): Promise<Map<string, Uint8Array>> {
    if (!of.length) return new Map();
    const { rows } = await this.call('READ_DEPLOYED', [paths(of), NO_PARAMETERS], true);
    // the database can give an empty content as none
    return new Map(rows.map((row) => [text(row.PATH), row.CONTENT instanceof Uint8Array ? row.CONTENT : new Uint8Array()]));
  }

  /** The content of a deployed file, or `undefined` when it is not deployed. */
  async readDeployed(path: string): Promise<Uint8Array | undefined> {
    try {
      return (await this.readAllDeployed([path])).get(path) ?? new Uint8Array();
    } catch (error) {
      if (error instanceof HdiError && error.messages.some(({ code }) => code === NOT_DEPLOYED)) return undefined;
      throw error;
    }
  }

  /** The deployed files that depend directly on one of the paths. */
  async dependents(of: readonly string[]): Promise<string[]> {
    const { rows } = await this.call('GET_DEPENDENCIES', [['TT_OBJECTS', of.map((path) => ['', path])], parameters({ variant: 'impacted' })], true);
    return rows.map((row) => text(row.DEPENDENCY_NAME));
  }

  /** The database objects of the deployed files. */
  async objects(of: ReadonlySet<string>): Promise<HdiObject[]> {
    const rows = await this.view('M_OBJECTS', ['OBJECT_NAME', 'OBJECT_TYPE', 'PATH'], 'ORDER BY OBJECT_NAME');
    return rows.map((row) => ({ name: text(row.OBJECT_NAME), type: text(row.OBJECT_TYPE), path: text(row.PATH) })).filter(({ path }) => of.has(path));
  }
}

export const readContainerStatus = (connection: SqlConnection, container: string): Promise<HdiContainerStatus> => new HdiContainer(connection, container).status();

const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value));

/** A row of `TT_MESSAGES` or `M_MESSAGES`. */
export const toMessage = (row: SqlRow): HdiMessage => ({
  severity: text(row.SEVERITY),
  code: text(row.MESSAGE_CODE),
  message: text(row.MESSAGE),
  path: text(row.PATH),
  location: text(row.LOCATION),
  level: Number(row.LEVEL) || 0,
  type: text(row.TYPE),
});
