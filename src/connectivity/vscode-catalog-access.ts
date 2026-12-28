/** The sessions that read the catalogs of the connected databases (`docs/specs/connectivity/catalog.md` §4.1). */
import * as vscode from 'vscode';
import { Catalog } from './catalog';
import { toConnectionError } from './connection-error';
import { hdiOf } from './connection-settings';
import type { Connections, OpenSession, PickedConnection } from './vscode-connections';

const IDLE = 5 * 60_000;
const TIMEOUT = 60_000;

/** Tells two connections apart, also when only the default schema or the container differs. */
export const catalogKey = ({ connection, place }: PickedConnection): string => JSON.stringify([place, connection]);

interface Open {
  /** `undefined` when the user cancelled the login. */
  readonly opening: Promise<(OpenSession & { readonly catalog: Catalog }) | undefined>;
  /** The login asked for nothing. */
  readonly quiet: boolean;
  /** Ends the waiting for the statements that run. */
  readonly running: Set<(reason: Error) => void>;
  idle?: ReturnType<typeof setTimeout>;
  /** Why the session was closed while a statement ran. */
  ended?: Error;
}

/** The driver tells a lost connection by a code of its own, and an error of the database by a number. */
const isLost = (error: unknown): boolean => error instanceof Error && 'code' in error && typeof error.code === 'string';

export class CatalogAccess implements vscode.Disposable {
  private readonly sessions = new Map<string, Open>();
  private readonly listener: vscode.Disposable;
  private readonly used = new vscode.EventEmitter<PickedConnection>();
  /** The user read something from the catalog of a connection. */
  readonly onDidUse = this.used.event;

  constructor(
    private readonly connections: Pick<Connections, 'sessionOf' | 'entries' | 'onDidChange'>,
    private readonly limits: { readonly idle: number; readonly timeout: number } = { idle: IDLE, timeout: TIMEOUT },
  ) {
    this.listener = connections.onDidChange(() => this.closeUnused());
  }

  dispose(): void {
    this.listener.dispose();
    this.used.dispose();
    for (const [key, open] of this.sessions) this.close(key, open);
  }

  /** Runs `run` with the catalog of a connection. `undefined` when the user cancels the login. */
  async use<T>(entry: PickedConnection, run: (catalog: Catalog) => Promise<T>): Promise<T | undefined> {
    const answer = await this.run(entry, run, false);
    if (answer !== undefined) this.used.fire(entry);
    return answer;
  }

  /** As {@link use}, in the background: a login asks for nothing. `undefined` without a stored password. */
  useQuietly<T>(entry: PickedConnection, run: (catalog: Catalog) => Promise<T>): Promise<T | undefined> {
    return this.run(entry, run, true);
  }

  private async run<T>(entry: PickedConnection, run: (catalog: Catalog) => Promise<T>, quiet: boolean): Promise<T | undefined> {
    const key = catalogKey(entry);
    for (let again = false; ; ) {
      const known = this.sessions.get(key);
      const open = known ?? this.start(key, entry, quiet);
      const session = await open.opening;
      if (!session) {
        // the user can be asked for what a login in the background did not have
        if (open.quiet && !quiet) continue;
        return undefined;
      }
      try {
        return await this.limited(key, open, entry, () => run(session.catalog));
      } catch (error) {
        if (open.ended) throw open.ended;
        if (!isLost(error)) throw error;
        this.close(key, open);
        // a session of an earlier command may have ended in the meantime, a new one did not
        if (!known || again) throw toConnectionError(error, session.connection);
        again = true;
      }
    }
  }

  private start(key: string, entry: PickedConnection, quiet: boolean): Open {
    const opening = this.connections.sessionOf(entry, quiet).then((opened) => opened && { ...opened, catalog: new Catalog(opened.session, hdiOf(opened.connection)?.container) });
    const open: Open = { opening, quiet, running: new Set() };
    this.sessions.set(key, open);
    const forget = (): void => {
      if (this.sessions.get(key) === open) this.sessions.delete(key);
    };
    opening.then((opened) => opened || forget(), forget);
    return open;
  }

  private async limited<T>(key: string, open: Open, { connection }: PickedConnection, run: () => Promise<T>): Promise<T> {
    if (open.ended) throw open.ended;
    clearTimeout(open.idle);
    const { idle, timeout } = this.limits;
    const timer = setTimeout(() => this.close(key, open, new Error(`${connection.name}: the database did not answer within ${timeout / 1000} seconds.`)), timeout);
    let stop!: (reason: Error) => void;
    const stopped = new Promise<never>((_, reject) => (stop = reject));
    open.running.add(stop);
    try {
      return await Promise.race([run(), stopped]);
    } finally {
      clearTimeout(timer);
      open.running.delete(stop);
      if (!open.running.size && this.sessions.get(key) === open) open.idle = setTimeout(() => this.close(key, open), idle);
    }
  }

  private closeUnused(): void {
    if (!this.sessions.size) return;
    const used = new Set(this.connections.entries().flatMap(({ connection, ...entry }) => (connection ? [catalogKey({ ...entry, connection })] : [])));
    for (const [key, open] of this.sessions) {
      if (!used.has(key)) this.close(key, open, new Error('the connection was changed or removed.'));
    }
  }

  /** `reason`: what the statements that run fail with. */
  private close(key: string, open: Open, reason?: Error): void {
    clearTimeout(open.idle);
    if (reason) {
      open.ended = reason;
      for (const stop of open.running) stop(reason);
    }
    if (this.sessions.get(key) === open) this.sessions.delete(key);
    void open.opening.then((opened) => opened?.session.close()).catch(() => undefined);
  }
}
