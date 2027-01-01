/** Connects the debug views of VS Code with the debugger of the database (`docs/specs/connectivity/sqlscript-debugger.md` §3, §4). */
import { randomBytes } from 'node:crypto';
import { normalizeNamePart } from '../analyzer/schema-index';
import type { AttachFilter, BreakpointRequest, BreakpointState, DebugClient, DebugEvent, DebugFrame, DebugObject, DebugVariable, StepAction } from './debug-client';
import { Definitions, linesOf, offsetOf, routineAt, routinesOf, type Definition } from './debug-sources';
import { delimited, type SqlRow } from './sql';

/** The most rows of a table variable. */
const MAX_ROWS = 100;
/** The values of these types are shown in quotes. */
const TEXT_TYPE = /^(?:N?VARCHAR|N?CHAR|ALPHANUM|SHORTTEXT|N?CLOB|TEXT|DATE|TIME|SECONDDATE|TIMESTAMP)\b/i;

/** What the adapter debugs. */
export interface DebugTarget {
  readonly client: DebugClient;
  readonly filter: AttachFilter;
  /** The most sessions that may wait at the same time. */
  readonly most: number;
  /** The schemas for a routine without one in its file, in their order. */
  readonly schemas: readonly string[];
  /** The current schema, for the tables of §4.3. */
  readonly schema: string;
}

export interface DebugHost {
  /** Opens the debug session for a configuration. `undefined`: the user cancelled. */
  open(configuration: Readonly<Record<string, unknown>>): Promise<DebugTarget | undefined>;
  /** The text of a source of VS Code. */
  textOf(path: string): Promise<string>;
  /** The files of the workspace that can define an object, as paths of sources. */
  filesOf(object: DebugObject): readonly string[];
}

export interface ProtocolMessage {
  readonly type: string;
  readonly [member: string]: unknown;
}

interface Request extends ProtocolMessage {
  readonly seq: number;
  readonly command: string;
  readonly arguments?: Readonly<Record<string, unknown>>;
}

interface Source {
  readonly name?: string;
  readonly path?: string;
  readonly sourceReference?: number;
}

interface SourceBreakpoint {
  readonly line: number;
  readonly condition?: string;
}

/** A breakpoint of VS Code, and how its lines follow from those of the database. */
interface Breakpoint {
  readonly line: number;
  readonly offset: number;
  /** Shown while the database has no other message. */
  readonly note?: string;
  /** VS Code knows it. */
  isKnown?: boolean;
  /** What the database said before that. */
  early?: BreakpointState;
}

/** Where a file has the lines of an object. */
interface Place {
  readonly path: string;
  readonly offset: number;
  readonly lines: readonly string[];
}

interface Thread {
  readonly id: number;
  readonly contextId: string;
  readonly name: string;
  /** While it waits. */
  frames?: Promise<readonly DebugFrame[]>;
}

type Variable = { readonly name: string; readonly value: string; readonly type?: string; readonly variablesReference: number; readonly indexedVariables?: number };
type Children = () => Promise<readonly Variable[]> | readonly Variable[];

const FRAMES_PER_THREAD = 10_000;
const keyOf = ({ namespace, name }: DebugObject): string => JSON.stringify([namespace, name]);
const shownName = ({ namespace, name }: DebugObject): string => `${namespace}.${name}`;
/** The user answered a question before the start with no. */
class Declined extends Error {}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function shown(value: unknown, isText = typeof value === 'string'): string {
  if (value === null || value === undefined) return 'NULL';
  if (Buffer.isBuffer(value)) return `X'${value.toString('hex').toUpperCase()}'`;
  return isText ? `'${String(value).replace(/'/g, "''")}'` : String(value);
}

/** A condition as the debugger reads it: its variables have no colon. Texts and quoted names stay as they are. */
export const conditionOf = (written: string): string => written.trim().replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|:(?=["\p{L}_])/gu, (part) => (part === ':' ? '' : part));

export class DebugAdapter {
  private seq = 0;
  private target: DebugTarget | undefined;
  private definitions: Definitions | undefined;
  private readonly threads = new Map<string, Thread>();
  private threadIds = 0;
  private handles = 0;
  private readonly breakpoints = new Map<number, Breakpoint>();
  /** The handles of each source. */
  private readonly ofSource = new Map<string, readonly number[]>();
  private readonly places = new Map<string, Place>();
  /** The objects whose definition is shown, by their reference less 1. */
  private readonly shownObjects: DebugObject[] = [];
  /** What the variables of the contexts that wait have below them, by reference. */
  private readonly children = new Map<number, { readonly thread: Thread; readonly of: Children }>();
  private references = 0;
  private isOver = false;
  /** The requests for breakpoints come one after the other. */
  private setting: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly host: DebugHost,
    private readonly send: (message: ProtocolMessage) => void,
  ) {}

  private event(event: string, body: object = {}): void {
    this.send({ type: 'event', seq: ++this.seq, event, body });
  }

  private say(output: string, category: 'console' | 'important' | 'stderr' = 'console'): void {
    this.event('output', { category, output: `${output}\n` });
  }

  /** Answers one message of VS Code. */
  async handle(message: ProtocolMessage): Promise<void> {
    if (message.type !== 'request') return;
    const { seq, command, arguments: args = {} } = message as Request;
    const answer = (more: object): void => this.send({ type: 'response', seq: ++this.seq, request_seq: seq, command, ...more });
    try {
      const body = await this.answer(command, args);
      answer({ success: true, body });
      if (command === 'attach') this.event('initialized');
      if (command === 'setBreakpoints') this.announce((body as { readonly breakpoints: readonly { readonly id: number }[] }).breakpoints);
    } catch (error) {
      // no message for a hover about a name that is no variable, and for a user who answered a question with no
      const showUser = command !== 'evaluate' && !(error instanceof Declined);
      answer({ success: false, message: messageOf(error), body: { error: { id: 1, format: messageOf(error).replace(/[{}]/g, ''), showUser } } });
      if (command === 'configurationDone') await this.end();
    }
  }

  private async answer(command: string, args: Readonly<Record<string, unknown>>): Promise<object | undefined> {
    switch (command) {
      case 'initialize':
        return { supportsConfigurationDoneRequest: true, supportsConditionalBreakpoints: true, supportsEvaluateForHovers: true };
      case 'attach':
        return this.attach(args);
      case 'setBreakpoints': {
        const set = this.setting.then(() => this.setBreakpoints(args.source as Source, (args.breakpoints ?? []) as SourceBreakpoint[]));
        this.setting = set.catch(() => undefined);
        return set;
      }
      case 'configurationDone':
        return this.start();
      case 'threads':
        return { threads: [...this.threads.values()].map(({ id, name }) => ({ id, name })) };
      case 'stackTrace':
        return this.stackTrace(args.threadId as number, (args.startFrame as number | undefined) ?? 0, args.levels as number | undefined);
      case 'scopes':
        return this.scopes(args.frameId as number);
      case 'variables': {
        const found = this.children.get(args.variablesReference as number);
        // the context went on in the meantime
        return { variables: found ? await found.of() : [] };
      }
      case 'evaluate':
        return this.evaluate(String(args.expression ?? ''), args.frameId as number | undefined);
      case 'source':
        return this.source(((args.source as Source | undefined)?.sourceReference || args.sourceReference) as number);
      case 'continue':
        await this.resume(args.threadId as number);
        return { allThreadsContinued: false };
      case 'next':
        return this.resume(args.threadId as number, 'next');
      case 'stepIn':
        return this.resume(args.threadId as number, 'in');
      case 'stepOut':
        return this.resume(args.threadId as number, 'out');
      case 'disconnect':
        await this.end();
        return undefined;
      // VS Code asks for it in every session
      case 'setExceptionBreakpoints':
        return undefined;
      default:
        throw new Error(`The SQLScript debugger does not support ${command}.`);
    }
  }

  // ---- session (§2) -------------------------------------------------------------------------------------------------

  private async attach(configuration: Readonly<Record<string, unknown>>): Promise<undefined> {
    const target = await this.host.open(configuration);
    if (!target) throw new Declined('The SQLScript debugger was not started.');
    if (this.isOver) {
      await target.client.end();
      throw new Error('The SQLScript debugger has ended.');
    }
    this.target = target;
    this.definitions = new Definitions(target.client.connection, target.schemas);
    target.client.listenWith((event) => this.heard(event));
    return undefined;
  }

  private needed(): DebugTarget {
    if (!this.target || this.isOver) throw new Error('The SQLScript debugger has ended.');
    return this.target;
  }

  private async start(): Promise<undefined> {
    const { client, filter, most } = this.needed();
    await this.setting;
    for (const context of await client.attach(filter, most)) this.threadOf(context.id, context.connectionId);
    return undefined;
  }

  /** Ends the debug session. The calls that wait go on. */
  async end(): Promise<void> {
    const { target } = this;
    this.over();
    await target?.client.end();
  }

  private over(): void {
    if (this.isOver) return;
    this.isOver = true;
    this.event('terminated');
  }

  private threadOf(contextId: string, connectionId?: string): Thread {
    const known = this.threads.get(contextId);
    if (known) return known;
    const thread: Thread = { id: ++this.threadIds, contextId, name: `Connection ${connectionId ?? contextId.split(':').slice(-2)[0]}` };
    this.threads.set(contextId, thread);
    this.event('thread', { reason: 'started', threadId: thread.id });
    return thread;
  }

  private heard(event: DebugEvent): void {
    if (this.isOver) return;
    switch (event.type) {
      case 'breakpoints':
        return event.breakpoints.forEach((state) => this.tellState(state));
      case 'attached':
        return void this.threadOf(event.context.id, event.context.connectionId);
      case 'detached': {
        const thread = this.threads.get(event.contextId);
        if (!thread) return;
        this.forget(thread);
        this.threads.delete(event.contextId);
        return this.event('thread', { reason: 'exited', threadId: thread.id });
      }
      case 'stopped': {
        const thread = this.threadOf(event.contextId);
        this.forget(thread);
        thread.frames = this.needed().client.frames(event.contextId);
        // the request for the frames reports it
        thread.frames.catch(() => undefined);
        return this.event('stopped', {
          reason: event.cause === 'breakpoint' ? 'breakpoint' : 'step',
          threadId: thread.id,
          allThreadsStopped: false,
          ...(event.handle === undefined ? {} : { hitBreakpointIds: [event.handle] }),
        });
      }
      case 'warning':
        return this.say(event.message, 'important');
      case 'ended':
        if (event.error) this.say(event.error.message, 'stderr');
        return this.over();
    }
  }

  // ---- breakpoints (§3) ---------------------------------------------------------------------------------------------

  private tellState(state: BreakpointState): void {
    const known = this.breakpoints.get(state.handle);
    if (known && !known.isKnown) known.early = state;
    else if (known) this.event('breakpoint', { reason: 'changed', breakpoint: this.shownState(state, known) });
  }

  private shownState({ handle, status, line, message }: BreakpointState, known: Breakpoint): object {
    const text = message ?? known.note;
    return { id: handle, verified: status === 'valid', line: status === 'valid' && line !== undefined ? line - known.offset : known.line, ...(text ? { message: text } : {}) };
  }

  /** VS Code has the answer with these breakpoints. */
  private announce(answers: readonly { readonly id: number }[]): void {
    for (const { id } of answers) {
      const known = this.breakpoints.get(id);
      if (!known) continue;
      known.isKnown = true;
      if (known.early) this.tellState(known.early);
    }
  }

  private async setBreakpoints(source: Source, wanted: readonly SourceBreakpoint[]): Promise<object> {
    const { client } = this.needed();
    const key = source.sourceReference ? `#${source.sourceReference}` : (source.path ?? '');
    const before = this.ofSource.get(key) ?? [];
    await client.deleteBreakpoints(before);
    before.forEach((handle) => this.breakpoints.delete(handle));
    this.ofSource.delete(key);

    const place = await this.placing(source);
    const requests: BreakpointRequest[] = [];
    const answers: object[] = [];
    for (const { line, condition } of wanted) {
      const handle = ++this.handles;
      const found = await place(line);
      if ('problem' in found) {
        answers.push({ id: handle, verified: false, line, message: found.problem });
        continue;
      }
      this.breakpoints.set(handle, { line, offset: found.offset, note: found.note });
      requests.push({ handle, object: found.object, line: line + found.offset, ...(condition?.trim() ? { condition: conditionOf(condition) } : {}) });
      answers.push({ id: handle, verified: false, line });
    }
    const states = new Map((await client.setBreakpoints(requests)).map((state) => [state.handle, state]));
    // one that the database refused does not exist there
    this.ofSource.set(key, requests.map(({ handle }) => handle).filter((handle) => states.get(handle)?.status !== 'invalid'));
    return {
      breakpoints: answers.map((answer) => {
        const { id } = answer as { id: number };
        const state = states.get(id);
        return state ? this.shownState(state, this.breakpoints.get(id)!) : answer;
      }),
    };
  }

  /** Finds the object and the line in the database for the lines of a source. */
  private async placing(source: Source): Promise<(line: number) => Promise<{ readonly problem: string } | { readonly object: DebugObject; readonly offset: number; readonly note?: string }>> {
    if (source.sourceReference) {
      const object = this.shownObjects[source.sourceReference - 1];
      return async () => (object ? { object, offset: 0 } : { problem: 'This definition is from a debug session that has ended.' });
    }
    const path = source.path ?? '';
    const text = await this.host.textOf(path);
    const lines = linesOf(text);
    const routines = routinesOf(text);
    return async (line) => {
      const routine = routineAt(routines, line);
      if (!routine) return { problem: 'The file has no procedure or function.' };
      const definition = await this.definitions!.of(routine);
      const name = routine.schema === undefined ? routine.name : `${routine.schema}.${routine.name}`;
      if (!definition) return { problem: `The database has no ${routine.kind} ${name} that you can see.` };
      const { object, lines: known } = definition;
      if (!known) return { object, offset: 0, note: `You may not read the definition of ${name}. The line is the one of the file.` };
      const next = routines[routines.indexOf(routine) + 1];
      const offset = offsetOf(lines, known, routine.line, next ? next.line - 1 : lines.length);
      if (offset === undefined || known[line - 1 + offset]?.trim() !== lines[line - 1]?.trim()) return { problem: `The line differs from ${name} in the database. Deploy or activate the file first.` };
      this.places.set(keyOf(object), { path, offset, lines });
      return { object, offset };
    };
  }

  // ---- frames -------------------------------------------------------------------------------------------------------

  private waiting(threadId: number): Thread & { readonly frames: Promise<readonly DebugFrame[]> } {
    const thread = [...this.threads.values()].find(({ id }) => id === threadId);
    if (!thread?.frames) throw new Error('The session does not wait at the moment.');
    return thread as Thread & { readonly frames: Promise<readonly DebugFrame[]> };
  }

  private forget(thread: Thread): void {
    thread.frames = undefined;
    for (const [reference, child] of this.children) if (child.thread === thread) this.children.delete(reference);
  }

  private async resume(threadId: number, step?: StepAction): Promise<undefined> {
    const thread = this.waiting(threadId);
    const { frames } = thread;
    this.forget(thread);
    try {
      await this.needed().client.resume(thread.contextId, step);
    } catch (error) {
      // it still waits
      thread.frames ??= frames;
      throw error;
    }
    return undefined;
  }

  private async stackTrace(threadId: number, start: number, levels?: number): Promise<object> {
    const frames = await this.waiting(threadId).frames;
    const stackFrames = await Promise.all(
      frames.map(async ({ location: { object, line } }, i) => {
        const common = { id: threadId * FRAMES_PER_THREAD + i, name: object.name, column: 1 };
        if (line === undefined) return { ...common, line: 0, presentationHint: 'subtle' };
        return { ...common, ...(await this.sourceOf(object, line)) };
      }),
    );
    return { stackFrames: stackFrames.slice(start, levels ? start + levels : undefined), totalFrames: frames.length };
  }

  /** The file of an object, when it has the line, else its definition in the database. */
  private async sourceOf(object: DebugObject, line: number): Promise<{ readonly source: Source; readonly line: number }> {
    const definition = await this.definitions!.ofObject(object).catch(() => undefined);
    const place = this.places.get(keyOf(object)) ?? (await this.findPlace(object, definition));
    const isSame = place && (!definition?.lines || place.lines[line - 1 - place.offset]?.trim() === definition.lines[line - 1]?.trim());
    if (place && isSame) return { source: { name: place.path.split(/[\\/]/).pop(), path: place.path }, line: line - place.offset };
    return { source: this.shownSource(object), line };
  }

  private async findPlace(object: DebugObject, definition: Definition | undefined): Promise<Place | undefined> {
    if (!definition?.lines) return undefined;
    for (const path of this.host.filesOf(object)) {
      const text = await this.host.textOf(path).catch(() => undefined);
      if (text === undefined) continue;
      const lines = linesOf(text);
      const routines = routinesOf(text);
      const at = routines.findIndex(({ schema, name }) => name === object.name && (schema ?? object.namespace) === object.namespace);
      if (at < 0) continue;
      const offset = offsetOf(lines, definition.lines, routines[at].line, routines[at + 1] ? routines[at + 1].line - 1 : lines.length);
      if (offset === undefined) continue;
      const place = { path, offset, lines };
      this.places.set(keyOf(object), place);
      return place;
    }
    return undefined;
  }

  private shownSource(object: DebugObject): Source {
    let at = this.shownObjects.findIndex((other) => keyOf(other) === keyOf(object));
    if (at < 0) at = this.shownObjects.push(object) - 1;
    // the suffix gives the colors of SQL
    return { name: `${shownName(object)}.sql`, path: `${shownName(object)}.sql`, sourceReference: at + 1 };
  }

  private async source(reference: number): Promise<object> {
    const object = this.shownObjects[reference - 1];
    const definition = object && (await this.definitions!.ofObject(object));
    if (!definition?.lines) throw new Error(object ? `You may not read the definition of ${shownName(object)}.` : 'There is no such definition.');
    return { content: definition.lines.join('\n') };
  }

  // ---- variables (§4.1 to §4.3) -------------------------------------------------------------------------------------

  private async frameOf(frameId: number): Promise<{ readonly thread: Thread; readonly frame: DebugFrame | undefined }> {
    const thread = this.waiting(Math.floor(frameId / FRAMES_PER_THREAD));
    return { thread, frame: (await thread.frames)[frameId % FRAMES_PER_THREAD] };
  }

  private refer(thread: Thread, of: Children): number {
    // VS Code can ask for the same list again
    let list: ReturnType<Children> | undefined;
    this.children.set(++this.references, { thread, of: () => (list ??= of()) });
    return this.references;
  }

  private async scopes(frameId: number): Promise<object> {
    const { thread, frame } = await this.frameOf(frameId);
    const [system, own] = [true, false].map((isSystem) => (frame?.variables ?? []).filter(({ category }) => (category === 'system') === isSystem));
    const scope = (name: string, variables: readonly DebugVariable[], more: object): object[] =>
      variables.length ? [{ name, variablesReference: this.refer(thread, () => variables.map((variable) => this.shownVariable(thread, variable))), expensive: false, ...more }] : [];
    return { scopes: [...scope('Variables', own, { presentationHint: 'locals' }), ...scope('System', system, {})] };
  }

  private shownVariable(thread: Thread, variable: DebugVariable): Variable {
    const name = variable.name.replace(/^::/, '');
    if (variable.kind === 'table') {
      const { handle, rows } = variable;
      return { name, value: rows === 1 ? '1 row' : `${rows} rows`, type: 'TABLE', variablesReference: rows ? this.refer(thread, () => this.rowsOf(thread, handle, rows)) : 0 };
    }
    const { value, type, isCut } = variable;
    return { name, value: `${shown(value, TEXT_TYPE.test(type))}${isCut ? '…' : ''}`, type, variablesReference: 0 };
  }

  private async rowsOf(thread: Thread, handle: number, all: number): Promise<Variable[]> {
    const { client, schema } = this.needed();
    const table = `VSCODE_DEBUG_${randomBytes(8).toString('hex').toUpperCase()}`;
    const name = `${delimited(schema)}.${delimited(table)}`;
    await client.saveTable(handle, schema, table);
    let rows: readonly SqlRow[];
    try {
      rows = await client.connection.query(`SELECT TOP ${MAX_ROWS} * FROM ${name}`);
    } finally {
      await client.connection.query(`DROP TABLE ${name}`).catch((error: unknown) => this.say(`The table ${name} could not be dropped: ${messageOf(error)}`, 'important'));
    }
    const shownRows = rows.map((row, i): Variable => {
      const cells = Object.entries(row);
      return {
        name: `[${i + 1}]`,
        value: cells.map(([column, value]) => `${column}: ${shown(value)}`).join(', '),
        variablesReference: this.refer(thread, () => cells.map(([column, value]) => ({ name: column, value: shown(value), variablesReference: 0 }))),
      };
    });
    return all > rows.length ? [...shownRows, { name: '…', value: `${all - rows.length} more rows`, variablesReference: 0 }] : shownRows;
  }

  private async evaluate(expression: string, frameId?: number): Promise<object> {
    if (frameId === undefined) throw new Error('The session does not wait at the moment.');
    const { thread, frame } = await this.frameOf(frameId);
    const name = normalizeNamePart(expression.trim().replace(/^:/, ''));
    const variable = frame?.variables.find((other) => other.name === name);
    if (!variable) throw new Error(`There is no variable ${expression.trim()} here. Only names of variables have a value.`);
    const { value, type, variablesReference } = this.shownVariable(thread, variable);
    return { result: value, type, variablesReference };
  }
}
