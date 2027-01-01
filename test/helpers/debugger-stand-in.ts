/** Stands in for the debugger of the database (`docs/specs/connectivity/sqlscript-debugger.md` §1). */
import type { SqlConnection, SqlRow, SqlSession } from '../../src/connectivity/sql';
import { decodeText } from '../../src/connectivity/sql-values';

export interface DebugRequest {
  readonly command: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly contextId?: string;
}

type Body = Readonly<Record<string, unknown>>;
type Status = { readonly code: number; readonly message?: string; readonly internalMessage?: string };
/** The body of an answer, or the status of one that is refused. */
export type Reply = { readonly body: Body; readonly status?: Status } | { readonly status: Status };

export const SCHEMA = 'DEV';
export const CONTEXT = 'server:1:400001:1';

interface Options {
  /** Answers a command in another way than the stand-in. */
  readonly reply?: (request: DebugRequest) => Reply | undefined;
  /** The routines of the database, by name. Those without a definition may not be read. */
  readonly routines?: Readonly<Record<string, string | null>>;
  /** Answers the other statements. */
  readonly query?: (sql: string) => readonly SqlRow[];
  /** The saved rows of a table variable or an array, with the codes of the types of the columns. */
  readonly saved?: () => { readonly columns: Readonly<Record<string, number>>; readonly rows: readonly (readonly unknown[])[] };
  /** The newest version of the client that the server takes. */
  readonly newest?: number;
}

interface WantedBreakpoint {
  readonly handle: number;
  readonly location: Body & { readonly line: number };
}

export class DebuggerStandIn {
  /** The requests in their order, without those for events. */
  readonly requests: DebugRequest[] = [];
  readonly statements: string[] = [];
  /** How many connections were closed. */
  closed = 0;
  private readonly waiting: object[] = [];
  private wake: ((answers: object[]) => void) | undefined;
  private fail: ((error: Error) => void) | undefined;

  constructor(private readonly options: Options = {}) {}

  /** The database has an event. */
  tell(event: string, body: Body = {}, contextId?: string): void {
    this.waiting.push({ type: 'event', event, body, seq: 1, ...(contextId === undefined ? {} : { contextId }) });
    const { wake } = this;
    this.wake = undefined;
    wake?.(this.waiting.splice(0));
  }

  /** A session waits at a line. */
  stop(name: string, line: number, cause = 'breakpoint', handle?: number, contextId = CONTEXT): void {
    this.tell('onBreak', { cause, location: this.at(name, line), ...(handle === undefined ? {} : { handle }) }, contextId);
  }

  at(name: string, line?: number): Body {
    return { resourceIdentifier: { namespace: SCHEMA, name }, ...(line === undefined ? {} : { line }) };
  }

  /** The connection is lost. */
  lose(): void {
    this.fail?.(new Error('Connection closed'));
  }

  commands(): string[] {
    return this.requests.map(({ command }) => command);
  }

  private answer(request: DebugRequest): Reply {
    const own = this.options.reply?.(request);
    if (own) return own;
    const { command, arguments: args } = request;
    if (command === 'init') {
      const isNew = (args.clientVersion as number) > (this.options.newest ?? 11);
      return isNew ? { status: { code: 3, internalMessage: 'unknown version' } } : { body: { sessionId: 'server:1' } };
    }
    if (command === 'setBreakpoints') {
      return { body: { breakpoints: (args.breakpoints as WantedBreakpoint[]).map(({ handle, location }) => ({ handle, location, attributes: { status: 'pending' }, status: { code: 0 } })) } };
    }
    if (command === 'attach') return { body: { contexts: [{ id: CONTEXT, connectionId: '400001', status: { code: 0 } }] } };
    return { body: {} };
  }

  connection(): SqlSession {
    const connection: SqlConnection = {
      query: async (sql, parameters = []) => {
        if (/FROM SYS\.(?:PROCEDURES|FUNCTIONS)/.test(sql)) {
          const name = String(parameters[0]);
          const definition = sql.includes('PROCEDURES') ? this.options.routines?.[name] : undefined;
          return definition === undefined ? [] : [{ SCHEMA, NAME: name, DEFINITION: definition }];
        }
        this.statements.push(sql);
        return this.options.query?.(sql) ?? (sql.includes('CURRENT_SCHEMA') ? [{ SCHEMA }] : []);
      },
      call: async (_sql, parameters = []) => {
        const request = JSON.parse(decodeText(parameters[0] as Buffer)) as DebugRequest;
        let answers: object[];
        if (request.command === 'getPendingEvents') {
          answers = this.waiting.length ? this.waiting.splice(0) : await new Promise((resolve, reject) => ([this.wake, this.fail] = [resolve, reject]));
        } else {
          this.requests.push(request);
          const reply = this.answer(request);
          answers = [{ type: 'response', command: request.command, body: 'body' in reply ? reply.body : {}, status: reply.status ?? { code: 0 } }];
          if (request.command === 'term') this.tell('onTerm');
        }
        return { output: { OUTPUT: Buffer.from(JSON.stringify(answers)) }, tables: [] };
      },
      close: async () => {
        this.closed++;
        this.lose();
      },
    };
    return {
      ...connection,
      execute: async (sql) => {
        this.statements.push(sql);
        const { columns, rows } = this.options.saved?.() ?? { columns: {}, rows: [] };
        return {
          results: [{ columns: Object.entries(columns).map(([name, code]) => ({ name, type: { code, length: 10, fraction: 0 } })), next: async () => ({ rows, more: false }), close: async () => undefined }],
        };
      },
    };
  }
}
