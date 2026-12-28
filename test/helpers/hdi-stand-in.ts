/**
 * An HDI container in memory that answers the SQL of the deployment (`docs/specs/connectivity/hdi-deployment.md` §1). Its
 * messages are written for this project, with the shape and the codes of the real ones.
 */
import { createHash } from 'node:crypto';
import { SqlError, type SqlCallResult, type SqlConnection, type SqlRow } from '../../src/connectivity/sql';

export interface Problem {
  readonly path: string;
  readonly message: string;
  readonly location?: string;
  readonly severity?: 'ERROR' | 'WARNING';
}

interface Job {
  readonly id: number;
  readonly user: string;
  status: string;
  /** How many looks at the list it takes until the job ends. */
  left: number;
  readonly total: number;
  readonly end?: () => void;
}

const sha = (content: Buffer): string => createHash('sha256').update(content).digest('hex');
const isConfig = (path: string): boolean => /(?:^|\/)\.hdi(?:config|namespace)$/.test(path);

export class HdiStandIn {
  /** The two file systems. A folder of the work files has no content. */
  readonly work = new Map<string, Buffer | null>();
  readonly deployed = new Map<string, Buffer>();
  /** The procedures in the order of their calls, with the paths that they got. */
  readonly calls: string[] = [];
  /** Every statement without the temporary tables. */
  readonly inserts: number[] = [];
  /** The files that depend on a file. */
  dependents: Readonly<Record<string, readonly string[]>> = {};
  /** What a make finds in the files that it gets. An error lets it fail. */
  problems: (deploy: readonly string[], undeploy: readonly string[]) => readonly Problem[] = () => [];
  /** How many looks a make takes. */
  duration = 1;
  /** `LIST_DEPLOYED` has the hash only for files that are also work files, as the reference allows. */
  hashesWorkFilesOnly = false;
  /** `CANCEL` never answers, as for a make that waits for a table. */
  cancelHangs = false;
  /** Refuses every call with this error of the database. */
  refusal?: SqlError;
  private readonly tables = new Map<string, unknown[][]>();
  private readonly messages: (SqlRow & { readonly REQUEST_ID: number; readonly ROW_ID: number })[] = [];
  private readonly jobs: Job[] = [];
  private lastId = 100;

  constructor(
    readonly name = 'UNIT',
    private readonly user = 'DEPLOYER',
  ) {}

  get openTables(): number {
    return this.tables.size;
  }

  /** Lets the deployment of someone else run for some looks at the list. */
  occupy(looks: number, user = 'OTHER'): void {
    this.jobs.push({ id: ++this.lastId, user, status: 'Make', left: looks, total: 9 });
  }

  readonly connection: SqlConnection = {
    query: async (sql, parameters = []) => this.query(sql, parameters),
    call: (sql) => this.call(sql),
    close: async () => undefined,
  };

  private query(sql: string, parameters: readonly unknown[]): readonly SqlRow[] {
    if (this.refusal) throw this.refusal;
    const create = /^CREATE LOCAL TEMPORARY COLUMN TABLE (#\w+) LIKE _SYS_DI\.TT_\w+$/.exec(sql);
    if (create) return this.tables.set(create[1], []) && [];
    const insert = /^INSERT INTO (#\w+) \([A-Z, ]+\) VALUES \([?, ]+\)$/.exec(sql);
    if (insert) {
      this.inserts.push(parameters.length);
      this.tables.get(insert[1])!.push(...(parameters as unknown[][]));
      return [];
    }
    const drop = /^DROP TABLE (#\w+)$/.exec(sql);
    if (drop) return this.tables.delete(drop[1]) ? [] : [];
    const view = new RegExp(`^SELECT [A-Z_, ]+ FROM "${this.name}#DI"\\."(\\w+)"`).exec(sql)?.[1];
    if (view === 'M_JOBS') return this.lookAtJobs(parameters[0]);
    if (view === 'M_MESSAGES') return this.messages.filter((m) => String(m.REQUEST_ID) === String(parameters[0]) && m.ROW_ID > Number(parameters[1]));
    if (view === 'M_OBJECTS') {
      return [...this.deployed.keys()].filter((path) => !isConfig(path)).map((path) => {
        const [name, suffix] = path.slice(path.lastIndexOf('/') + 1).split('.');
        return { OBJECT_NAME: name.toUpperCase(), OBJECT_TYPE: suffix.replace(/^hdb/, '').toUpperCase(), PATH: path };
      });
    }
    throw new Error(`The stand-in does not know: ${sql}`);
  }

  private lookAtJobs(id: unknown): SqlRow[] {
    const active = this.jobs.filter(({ left }) => left > 0);
    // they run one after another
    if (active[0] && --active[0].left === 0) active[0].end?.();
    return this.jobs
      .filter((job) => job.left > 0 || String(job.id) === String(id))
      .map((job) => ({ REQUEST_ID: job.id, USER_NAME: job.user, STATUS: job.status, CURRENT_JOB: job.total - job.left, NUM_JOBS: job.total, IS_INTERNAL_CONNECTION_ACTIVE: job.left > 0 ? 'TRUE' : 'FALSE' }));
  }

  private say(id: number, level: number, type: string, severity: string, code: number, message: string, path = '', location = '0:0'): SqlRow {
    const row = { REQUEST_ID: id, ROW_ID: this.messages.length + 1, LEVEL: level, TYPE: type, SEVERITY: severity, MESSAGE_CODE: code, MESSAGE: message, PATH: path, LOCATION: location };
    this.messages.push(row);
    return row;
  }

  private async call(sql: string): Promise<SqlCallResult> {
    if (this.refusal) throw this.refusal;
    const [, procedure, list] = new RegExp(`^CALL "${this.name}#DI"\\."(\\w+)"\\((.*)\\)$`).exec(sql) ?? [];
    if (!procedure) throw new Error(`The stand-in does not know: ${sql}`);
    const id = ++this.lastId;
    const [first = [], second = [], , last = []] = list.split(', ').map((name) => this.tables.get(name) ?? []);
    const paths = first.map(([path]) => String(path));
    this.calls.push([procedure, ...paths].join(' '));
    const done = (rows: SqlRow[] = [], messages: SqlRow[] = []): SqlCallResult => ({ output: { RETURN_CODE: 0, REQUEST_ID: id }, tables: [messages, rows] });
    const failed = (code: number, message: string): SqlCallResult => ({ output: { RETURN_CODE: -1, REQUEST_ID: id }, tables: [[this.say(id, 0, 'HDI', 'ERROR', code, message)], []] });
    switch (procedure) {
      case 'WRITE':
        for (const [path, content] of first as [string, Buffer | null][]) {
          const parent = path.replace(/[^/]+\/?$/, '');
          if (parent && !this.work.has(parent)) return failed(8212755, `made up: no folder ${parent}`);
          this.work.set(path, content);
        }
        return done();
      case 'STATUS': {
        const files = [...this.work].flatMap(([path, content]) => (content && (!paths.length || paths.includes(path)) ? [{ path, content }] : []));
        return done(files.flatMap(({ path, content }) => {
          const other = this.deployed.get(path);
          return other && sha(other) === sha(content) ? [] : [{ PATH: path, STATUS: other ? 'M' : 'A' }];
        }));
      }
      case 'LIST_DEPLOYED':
        return done([...this.deployed].map(([path, content]) => ({ PATH: path, SHA256: this.hashesWorkFilesOnly && !this.work.has(path) ? null : sha(content) })));
      case 'READ_DEPLOYED': {
        const none = paths.find((path) => !this.deployed.has(path));
        return none === undefined ? done(paths.map((path) => ({ PATH: path, CONTENT: this.deployed.get(path) }))) : failed(8212757, `made up: ${none} is not there`);
      }
      case 'GET_DEPENDENCIES':
        return done(first.flatMap(([, uri]) => (this.dependents[String(uri)] ?? []).map((name) => ({ OBJECT_NAME: uri, DEPENDENCY_NAME: name }))));
      case 'DELETE':
        for (const path of paths) this.work.delete(path);
        return done();
      case 'CANCEL': {
        if (this.cancelHangs) return new Promise(() => undefined);
        const job = this.jobs.find((entry) => entry.id === Number(list.split(', ')[0]));
        if (job && job.left > 0) Object.assign(job, { left: 0, status: 'Canceled' });
        return done();
      }
      case 'MAKE_ASYNC':
        return done([], [this.make(id, paths, second.map(([path]) => String(path)), last.some(([key, value]) => key === 'simulate_make' && value === 'true'))]);
      default:
        throw new Error(`The stand-in has no procedure ${procedure}`);
    }
  }

  private make(id: number, deploy: readonly string[], undeploy: readonly string[], simulate: boolean): SqlRow {
    const summary = this.say(id, 0, 'SUMMARY', 'INFO', 8214252, 'made up: preparing... ok');
    this.jobs.push({
      id, user: this.user, status: 'Make', left: this.duration, total: Math.max(this.duration, 2),
      end: () => {
        const problems = this.problems(deploy, undeploy);
        for (const { path, message, location, severity = 'ERROR' } of problems) {
          if (severity === 'ERROR') this.say(id, 4, 'PLUGIN', severity, 8250005, 'made up: could not create the object', path);
          this.say(id, 5, 'PLUGIN', severity, 8201003, message, path, location);
        }
        if (problems.some(({ severity }) => severity !== 'WARNING')) {
          this.say(id, 1, 'HDI', 'ERROR', 8211605, 'made up: making... failed');
          this.say(id, 0, 'SUMMARY', 'ERROR', 8214168, 'made up: the make failed');
          return;
        }
        if (!simulate) {
          for (const path of deploy) this.deployed.set(path, this.work.get(path)!);
          for (const path of undeploy) this.deployed.delete(path);
        }
        this.say(id, 0, 'SUMMARY', 'INFO', 8214167, 'made up: the make is ok');
      },
    });
    return summary;
  }
}
