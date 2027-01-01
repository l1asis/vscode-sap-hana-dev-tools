/** The SQLScript debugger of the database, through the procedure `SYS.DEBUG` (`docs/specs/connectivity/sqlscript-debugger.md` §1). */
import type { SqlConnection, SqlSession } from './sql';
import { decodeText, encodeText } from './sql-values';

const CALL = 'CALL SYS.DEBUG(?, ?)';
/** The versions of the client that this file can read, the preferred one first. */
const VERSIONS = [11, 10, 9, 8, 7, 6] as const;
const PING_MS = 5 * 60_000;

export interface DebugObject {
  readonly namespace: string;
  readonly name: string;
}

export interface DebugLocation {
  readonly object: DebugObject;
  /** Missing in a procedure that was not compiled for debugging. */
  readonly line?: number;
}

export interface BreakpointRequest {
  readonly handle: number;
  readonly object: DebugObject;
  readonly line: number;
  readonly condition?: string;
}

/** What the database says about one breakpoint. */
export interface BreakpointState {
  readonly handle: number;
  /** `pending` until the database has compiled the procedure. */
  readonly status: 'valid' | 'pending' | 'invalid';
  readonly line?: number;
  readonly message?: string;
}

export type DebugVariable = { readonly name: string; readonly category: string } & (
  | { readonly kind: 'scalar'; readonly type: string; readonly value: string | null; readonly isCut: boolean }
  | { readonly kind: 'table' | 'array'; readonly handle: number; readonly rows: number }
  /** Of a row type, for which the database has no value. */
  | { readonly kind: 'row' }
);

export interface DebugFrame {
  /** The procedure or function of a library. */
  readonly member?: string;
  readonly location: DebugLocation;
  readonly variables: readonly DebugVariable[];
}

/** The sessions to debug. */
export interface AttachFilter {
  readonly type: 'CONNECTION_ID' | 'USER_NAME' | 'APPLICATION_USER_NAME' | 'DEBUG_TOKEN';
  readonly value: string;
}

export interface DebugContext {
  readonly id: string;
  readonly connectionId: string;
}

export type DebugEvent =
  | { readonly type: 'breakpoints'; readonly breakpoints: readonly BreakpointState[] }
  | { readonly type: 'attached'; readonly context: DebugContext }
  | { readonly type: 'detached'; readonly contextId: string }
  | { readonly type: 'stopped'; readonly contextId: string; readonly cause: string; readonly handle?: number }
  /** The outermost procedure has ended. */
  | { readonly type: 'finished'; readonly contextId: string }
  | { readonly type: 'warning'; readonly message: string }
  /** The debug session is over. `error`: nobody asked for it. */
  | { readonly type: 'ended'; readonly error?: Error };

export type StepAction = 'next' | 'in' | 'out';

/** The debugger refused a request. */
export class DebugError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = 'DebugError';
  }
}

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const record = (value: unknown): Json => (isRecord(value) ? value : {});
const records = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const numberOf = (value: unknown): number | undefined => (typeof value === 'number' ? value : undefined);

function locationOf(value: unknown): DebugLocation {
  const { line, resourceIdentifier } = record(value);
  const { namespace, name } = record(resourceIdentifier);
  return { object: { namespace: textOf(namespace), name: textOf(name) }, line: numberOf(line) };
}

function breakpointOf(raw: Json): BreakpointState {
  const status = textOf(raw.status) || textOf(record(raw.attributes).status);
  const reason = textOf(raw.message) || textOf(record(raw.status).message);
  return {
    handle: numberOf(raw.handle) ?? -1,
    status: status === 'valid' || status === 'pending' ? status : 'invalid',
    line: numberOf(raw.line) ?? numberOf(record(raw.location).line),
    ...(reason ? { message: reason } : {}),
  };
}

function variableOf(raw: Json): DebugVariable {
  const common = { name: textOf(raw.name), category: textOf(raw.category) };
  if (raw.type === 'table' || raw.type === 'array') return { ...common, kind: raw.type, handle: numberOf(raw.handle) ?? -1, rows: numberOf(raw.rowCount) ?? 0 };
  return raw.type === '<STRUCTURED TYPE>'
    ? { ...common, kind: 'row' }
    : { ...common, kind: 'scalar', type: textOf(raw.type), value: raw.value === null || raw.value === undefined ? null : String(raw.value), isCut: raw.trimmed === true };
}

function eventOf(raw: Json): DebugEvent | undefined {
  const body = record(raw.body);
  const contextId = textOf(raw.contextId);
  switch (raw.event) {
    case 'onToggleBreakpoints':
      return { type: 'breakpoints', breakpoints: records(body.breakpoints).map(breakpointOf) };
    case 'onAttach':
      return { type: 'attached', context: { id: contextId, connectionId: textOf(body.connectionId) } };
    case 'onDetach':
      return { type: 'detached', contextId };
    case 'onBreak':
      return { type: 'stopped', contextId, cause: textOf(body.cause), handle: numberOf(body.handle) };
    case 'onExecutionEnd':
      return { type: 'finished', contextId };
    case 'onWarning':
      return { type: 'warning', message: textOf(record(body.value).message) };
    case 'onTerm':
    case 'onSessionEnd':
      return { type: 'ended' };
    default:
      // the others tell nothing that the user would see
      return undefined;
  }
}

/** One connection of the debug session. */
class Channel<T extends SqlConnection = SqlConnection> {
  private seq = 0;

  constructor(readonly connection: T) {}

  /** Sends one request and gives the answers as they are. */
  async send(command: string, args: Json = {}, contextId?: string): Promise<readonly Json[]> {
    const request = { type: 'request', seq: ++this.seq, command, arguments: args, ...(contextId === undefined ? {} : { contextId }) };
    const { output } = await this.connection.call(CALL, [encodeText(JSON.stringify(request))]);
    const text = Buffer.isBuffer(output.OUTPUT) ? decodeText(output.OUTPUT) : output.OUTPUT;
    let answer: unknown;
    try {
      answer = JSON.parse(String(text));
    } catch {
      // the text could be about anything
    }
    if (!Array.isArray(answer) || !answer.every(isRecord)) throw new Error('The debugger of the database did not answer as expected. This release may have another interface.');
    return answer;
  }

  /** Sends one request and gives the body of its answer. */
  async ask(command: string, args?: Json, contextId?: string): Promise<Json> {
    const answer = (await this.send(command, args, contextId)).find(({ type }) => type === 'response');
    const status = record(answer?.status);
    const code = numberOf(status.code);
    // 1: a part of the body has the reason
    if (code !== 0 && code !== 1) throw new DebugError(code ?? -1, textOf(status.internalMessage) || textOf(status.message) || `The debugger of the database refused ${command}.`);
    return record(answer?.body);
  }
}

/** Starts the debug session with the newest version of the client that the server takes. */
async function begin(channel: Channel, versions: readonly number[] = VERSIONS): Promise<{ readonly clientVersion: number; readonly sessionId: string }> {
  const [clientVersion, ...older] = versions;
  try {
    return { clientVersion, sessionId: textOf((await channel.ask('init', { clientVersion })).sessionId) };
  } catch (error) {
    // the server says nothing else about a version that it does not know
    if (!(error instanceof DebugError) || !older.length) throw error;
    return begin(channel, older);
  }
}

export class DebugClient {
  private tell: (event: DebugEvent) => void = () => undefined;
  private readonly ends: (() => void)[] = [];
  private readonly timer: ReturnType<typeof setInterval>;
  private isOver = false;

  private constructor(
    private readonly main: Channel<SqlSession>,
    private readonly events: Channel,
  ) {
    this.timer = setInterval(() => void main.ask('ping', { resetTimeout: true }).catch(() => undefined), PING_MS);
    this.timer.unref?.();
  }

  /** Starts a debug session with two connections of the same user. The client closes both at its end, also when it cannot start. */
  static async start(main: SqlSession, events: SqlConnection): Promise<DebugClient> {
    try {
      const first = new Channel(main);
      const second = new Channel(events);
      const { clientVersion, sessionId } = await begin(first);
      await second.ask('init', { clientVersion, sessionId, connectionType: 'event' });
      return new DebugClient(first, second);
    } catch (error) {
      await Promise.all([main, events].map((connection) => connection.close().catch(() => undefined)));
      throw error;
    }
  }

  /** The connection for other statements of the debugger. */
  get connection(): SqlSession {
    return this.main.connection;
  }

  /** Starts to listen, and calls `listener` for each event. */
  listenWith(listener: (event: DebugEvent) => void): void {
    this.tell = listener;
    void this.listen();
  }

  /** Calls `listener` at the end of the debug session. */
  onEnd(listener: () => void): void {
    this.ends.push(listener);
  }

  private async listen(): Promise<void> {
    while (!this.isOver) {
      let answers: readonly Json[];
      try {
        answers = await this.events.send('getPendingEvents');
      } catch (error) {
        await this.finish(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      for (const answer of answers) {
        if (this.isOver) return;
        const status = record(answer.status);
        if (answer.type === 'response' && numberOf(status.code) !== 0) return void (await this.finish(new DebugError(numberOf(status.code) ?? -1, textOf(status.internalMessage))));
        const event = answer.type === 'event' ? eventOf(answer) : undefined;
        if (event?.type === 'ended') return void (await this.finish(new Error('The database ended the debug session.')));
        if (event) this.tell(event);
      }
    }
  }

  private async finish(error?: Error): Promise<void> {
    if (this.isOver) return;
    this.isOver = true;
    clearInterval(this.timer);
    this.tell({ type: 'ended', error });
    for (const listener of this.ends) listener();
    await Promise.all([this.main, this.events].map(({ connection }) => connection.close().catch(() => undefined)));
  }

  /** Sets breakpoints next to those that exist. */
  async setBreakpoints(breakpoints: readonly BreakpointRequest[]): Promise<BreakpointState[]> {
    if (!breakpoints.length) return [];
    const body = await this.main.ask('setBreakpoints', {
      breakpoints: breakpoints.map(({ handle, object: { namespace, name }, line, condition }) => ({
        handle,
        language: 'sql',
        type: 'line',
        location: { line, resourceIdentifier: { namespace, name } },
        attributes: condition === undefined ? {} : { condition, conditionType: 'isTrue' },
      })),
    });
    return records(body.breakpoints).map(breakpointOf);
  }

  async deleteBreakpoints(handles: readonly number[]): Promise<void> {
    if (handles.length) await this.main.ask('deleteBreakpoints', { handles });
  }

  /** Attaches to the sessions that fit, now or later. Gives the contexts that are known already. */
  async attach({ type, value }: AttachFilter, most: number): Promise<DebugContext[]> {
    const { contexts } = await this.main.ask('attach', { connections: [{ type, values: [value] }], maxConcurrentDebugContexts: most });
    const found = records(contexts);
    for (const { status } of found) {
      const { code, message } = record(status);
      if (code !== 0) throw new DebugError(numberOf(code) ?? -1, textOf(message));
    }
    return found.map(({ id, connectionId }) => ({ id: textOf(id), connectionId: textOf(connectionId) }));
  }

  /** The frames of a context that waits, the innermost first. */
  async frames(contextId: string): Promise<DebugFrame[]> {
    const { frames } = await this.main.ask('backtrace', {}, contextId);
    return records(frames)
      .map(({ location, scopes, functionName }) => ({
        location: locationOf(location),
        variables: records(scopes).map(variableOf),
        ...(record(record(location).resourceIdentifier).type === 'library' ? { member: textOf(functionName) } : {}),
      }))
      .reverse();
  }

  /** Lets a context go on, up to the next step with `step`. */
  async resume(contextId: string, step?: StepAction): Promise<void> {
    await this.main.ask('continue', step === undefined ? {} : { stepAction: step }, contextId);
  }

  /** Writes a table variable or an array to a new table. */
  async saveTable(handle: number, schema: string, table: string): Promise<void> {
    await this.main.ask('saveTable', { handle, target: { schema, table } });
  }

  /** Ends the debug session. The calls that wait go on. */
  async end(): Promise<void> {
    if (this.isOver) return;
    // a connection that is lost ends it as well
    await this.main.ask('term').catch(() => undefined);
    await this.finish();
  }
}
