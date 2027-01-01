/** The session of an SQL console, its transactions and its history (`docs/specs/connectivity/sql-console.md` §2 – §4). Pure, no `vscode` import. */
import { readStructure } from '../sql/sql-structure';
import { explain, planName, removePlan, type PlanOperator } from './query-plan';
import type { LastingSession, SqlConnection, SqlResultSet } from './sql';
import type { RunAccess, StatementReport, StatementState } from './sql-run';

/** The scheme of the documents (§1). The query of a URI is the name of the connection. */
export const CONSOLE_SCHEME = 'hanasql-console';

/** A session that nobody uses is closed. */
const IDLE_MS = 8 * 60 * 60_000;
/** A statement that goes on after a request to cancel it gets another one. */
const CANCEL_MS = 3000;
const CANCEL_ATTEMPTS = 5;
const POLL_MS = 50;
/** A system that is fully busy can answer nobody. After this time, the user can end the session instead of waiting. */
const OFFER_MS = 5000;
const MAX_HISTORY = 200;
const TEXTS = 'hanasql.consoles';

const SESSION = 'SELECT TO_NVARCHAR(CURRENT_CONNECTION) AS "ID", CURRENT_SCHEMA AS "SCHEMA" FROM SYS.DUMMY';

/** `new`: no session yet. `lost`: it ended, and the user did not close the console. */
export type ConsoleState = 'new' | 'open' | 'lost';

export interface HistoryEntry {
  readonly text: string;
  readonly state: StatementState;
  readonly at: Date;
  /** In milliseconds. */
  readonly time?: number;
}

export interface ConsoleHost {
  /** Logs in. `undefined` when the user cancels. */
  open(): Promise<LastingSession | undefined>;
  /** Opens another session of the same user without a question, to cancel a statement. */
  openSecond(): Promise<SqlConnection>;
  /** The statement could not be cancelled alone. Whether to end the session. */
  mayEnd(reason: unknown): Promise<boolean>;
  /** The statement is not cancelled yet, and the requests go on. Whether to end the session now. */
  offerEnd(): Promise<boolean>;
  /** The state, the schema or the transaction may be another one. */
  changed(): void;
  /** The session ended. `hadChanges`: with changes that were not committed. */
  lost(hadChanges: boolean): void;
}

/** The part of the storage of VS Code that {@link KeptTexts} uses. */
export interface TextStorage {
  get<T>(key: string, fallback: T): T;
  update(key: string, value: unknown): PromiseLike<void>;
}

/** The texts of the open consoles in `hanasql.consoles` of the storage of the workspace, by URI, while the setting is on (§1.1). */
export class KeptTexts {
  constructor(
    private readonly storage: TextStorage,
    private readonly isOn: () => boolean,
  ) {}

  private all(): Readonly<Record<string, string>> {
    return this.storage.get<Record<string, string>>(TEXTS, {});
  }

  of(uri: string): string | undefined {
    return this.isOn() ? this.all()[uri] : undefined;
  }

  set(uri: string, text: string): void {
    if (this.isOn()) void this.storage.update(TEXTS, { ...this.all(), [uri]: text });
  }

  drop(uri: string): void {
    const { [uri]: before, ...others } = this.all();
    if (before !== undefined) void this.storage.update(TEXTS, others);
  }

  /** Keeps `texts` alone, or nothing without the setting. */
  replace(texts: Iterable<readonly [uri: string, text: string]>): void {
    void this.storage.update(TEXTS, this.isOn() ? Object.fromEntries(texts) : undefined);
  }
}

/** What separates a statement at the end of `text` from the ones before it (§4). */
export function gapAfter(text: string): string {
  if (!text.trim()) return '';
  const last = readStructure(text, 'hanasql').code.at(-1);
  if (!last || last.text === ';') return '\n\n';
  // a `;` in the line of a comment would belong to it
  return text.slice(last.end).trim() ? '\n;\n\n' : ';\n\n';
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class SqlConsole {
  /** The newest first. */
  readonly history: HistoryEntry[] = [];
  private session: LastingSession | undefined;
  private connectionId = '';
  private opening: Promise<boolean> | undefined;
  private cancelling: Promise<void> | undefined;
  /** Nobody waits for the request to cancel any more: its session has ended. */
  private release: () => void = () => undefined;
  /** Offers to end the session again, once the request takes long. */
  private offer: (() => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private isLost = false;
  private isAutoCommit = true;
  /** What the open transaction has is only a plan, which is rolled back. */
  private isOnlyPlan = false;
  /** The request for a plan that is under way. Nothing may commit its rows. */
  private planning: Promise<unknown> | undefined;
  private currentSchema: string | undefined;

  constructor(
    private readonly host: ConsoleHost,
    private readonly limits = { idle: IDLE_MS, cancel: CANCEL_MS, offer: OFFER_MS },
  ) {}

  get state(): ConsoleState {
    return this.session ? 'open' : this.isLost ? 'lost' : 'new';
  }

  get autoCommit(): boolean {
    return this.isAutoCommit;
  }

  /** The number of the session in the database, while there is one. */
  get id(): string | undefined {
    return this.session && this.connectionId;
  }

  /** The current schema, while there is a session. */
  get schema(): string | undefined {
    return this.session && this.currentSchema;
  }

  get hasChanges(): boolean {
    return !this.isOnlyPlan && (this.session?.hasChanges ?? false);
  }

  /** Opens a session when there is none. `false`: the user cancelled the login, or closed the console meanwhile. */
  async connect(): Promise<boolean> {
    if (this.session) return true;
    if (this.opening) return this.opening;
    // after a `close`, the login that is under way is not the one of the next session
    const isWanted = (): boolean => this.opening === opening;
    const opening: Promise<boolean> = this.open(isWanted).finally(() => {
      if (isWanted()) this.opening = undefined;
    });
    this.opening = opening;
    return opening;
  }

  private async open(isWanted: () => boolean): Promise<boolean> {
    const session = await this.host.open();
    if (!session) return false;
    let isEnded = false;
    session.onEnd(() => {
      isEnded = true;
      if (this.session === session) this.lose();
    });
    try {
      const [row] = await session.query(SESSION);
      this.connectionId = String(row.ID);
      this.currentSchema = String(row.SCHEMA);
    } catch (error) {
      await session.close();
      throw error;
    }
    if (!isWanted()) {
      await session.close();
      return false;
    }
    if (isEnded) throw new Error('the session has ended.');
    session.setAutoCommit(this.isAutoCommit);
    this.session = session;
    this.isLost = false;
    this.touch();
    this.host.changed();
    return true;
  }

  private needed(): LastingSession {
    if (!this.session) throw new Error('the console has no session.');
    return this.session;
  }

  /** Starts the time without use again. */
  private touch(): void {
    clearTimeout(this.timer);
    const { session } = this;
    if (!session) return;
    this.timer = setTimeout(() => {
      // only the user decides about a statement that runs and about changes
      if (session.busy || session.hasChanges) this.touch();
      else this.end();
    }, this.limits.idle);
    this.timer.unref?.();
  }

  private lose(): void {
    const { hasChanges } = this;
    clearTimeout(this.timer);
    this.session = undefined;
    this.release();
    this.isLost = true;
    this.host.changed();
    this.host.lost(hasChanges);
  }

  /** Ends the session, and with it a statement that runs. The next run asks for another one. */
  end(): void {
    const { session } = this;
    if (!session) return;
    this.lose();
    void session.close().catch(() => undefined);
  }

  /** Ends the session, also one whose login is under way, because the user closed the console or wants another one. */
  async close(): Promise<void> {
    const { session } = this;
    clearTimeout(this.timer);
    this.opening = undefined;
    this.session = undefined;
    this.release();
    this.isLost = false;
    this.host.changed();
    await session?.close();
  }

  /** The session for one run. Closing it frees the results of the run, and leaves the session open. */
  forRun(): RunAccess {
    const results: SqlResultSet[] = [];
    let isCancelled = false;
    return {
      execute: async (sql, bind) => {
        this.touch();
        try {
          await this.settled();
          // nobody can end a statement that was not sent yet
          if (isCancelled) return undefined;
          const execution = await this.needed().execute(sql, bind);
          if (!execution) return undefined;
          results.push(...execution.results);
          const used = ({ columns, next, close }: SqlResultSet): SqlResultSet => ({ columns, close, next: () => (this.touch(), next()) });
          return { ...execution, results: execution.results.map(used) };
        } finally {
          this.touch();
          this.host.changed();
        }
      },
      cancel: () => {
        isCancelled = true;
        return this.cancel();
      },
      // without a session, they are gone already; when the network does not answer, the next statement can still be cancelled
      close: async () => results.splice(0).forEach((result) => void result.close().catch(() => undefined)),
    };
  }

  /** As {@link forRun}, for a run that asks for plans. They leave nothing behind, and keep what the session has (`query-plan.md` §2.1). */
  forPlans(): RunAccess {
    let isCancelled = false;
    return {
      execute: async (sql) => {
        this.touch();
        try {
          await this.settled();
          if (isCancelled) return undefined;
          const planning = this.plan(sql);
          this.planning = planning;
          try {
            return { results: [], plan: await planning };
          } finally {
            if (this.planning === planning) this.planning = undefined;
          }
        } finally {
          this.touch();
          this.host.changed();
        }
      },
      cancel: () => {
        isCancelled = true;
        return this.cancel();
      },
      close: async () => undefined,
    };
  }

  /** The open transaction sees the data as it was at its start, and a `ROLLBACK` would end that. */
  private async keepsSnapshot(session: LastingSession): Promise<boolean> {
    if (this.isAutoCommit) return false;
    const [row] = await session.query('SELECT CURRENT_TRANSACTION_ISOLATION_LEVEL AS "LEVEL" FROM SYS.DUMMY').catch(() => []);
    return row !== undefined && row.LEVEL !== 'READ COMMITTED';
  }

  private async plan(sql: string): Promise<readonly PlanOperator[]> {
    const session = this.needed();
    const name = planName();
    const isAlone = !session.hasChanges && !(await this.keepsSnapshot(session));
    /** Takes the plan away again, unless the session has ended, which does the same. */
    const clean = async (): Promise<void> => {
      // the request to cancel would end the next statement
      await this.settled();
      if (this.session !== session) return;
      if (isAlone) await session.query('ROLLBACK');
      // a statement that was cancelled took all changes with it
      else if (session.hasChanges) await removePlan(session, name);
    };
    this.isOnlyPlan = isAlone;
    if (isAlone) session.setAutoCommit(false);
    try {
      const plan = await explain(session, sql, name).catch(async (error: unknown) => {
        await clean().catch(() => undefined);
        throw error;
      });
      await clean();
      return plan;
    } finally {
      this.isOnlyPlan = false;
      if (this.session === session) session.setAutoCommit(this.isAutoCommit);
    }
  }

  /**
   * Ends the statement that runs from another session (§2.2). A second request waits for the first. So does every
   * statement: when the one before ended by itself, the request would end the next one.
   */
  private cancel(): Promise<void> {
    if (this.cancelling) {
      this.offer?.();
      return this.cancelling;
    }
    const released = new Promise<void>((resolve) => (this.release = resolve));
    const cancelling: Promise<void> = Promise.race([this.endStatement(), released]).finally(() => {
      if (this.cancelling === cancelling) this.cancelling = undefined;
    });
    this.cancelling = cancelling;
    return cancelling;
  }

  /** Resolves once no request to cancel is under way, however it ended. */
  private async settled(): Promise<void> {
    await this.cancelling?.catch(() => undefined);
  }

  private async endStatement(): Promise<void> {
    const { session } = this;
    if (!session?.busy) return;
    let isAnswered = false;
    const isOver = (): boolean => isAnswered || this.session !== session || !session.busy;
    let isOffered = false;
    const offer = (): void => {
      if (isOffered || isOver()) return;
      isOffered = true;
      // the answer can come when another statement runs already
      void this.host.offerEnd().then((isWanted) => {
        isOffered = false;
        if (isWanted && !isOver()) this.end();
      });
    };
    const timer = setTimeout(() => {
      this.offer = offer;
      offer();
    }, this.limits.offer);
    try {
      const second = await this.host.openSecond();
      try {
        for (let attempt = 0; attempt < CANCEL_ATTEMPTS && !isOver(); attempt++) {
          await second.query(`ALTER SYSTEM CANCEL SESSION '${this.connectionId}'`);
          for (const end = Date.now() + this.limits.cancel; !isOver() && Date.now() < end; ) await pause(POLL_MS);
        }
      } finally {
        void second.close().catch(() => undefined);
      }
      if (!isOver()) throw new Error('the database did not end it.');
    } catch (error) {
      if (isOver() || !(await this.host.mayEnd(error)) || isOver()) return;
      this.end();
    } finally {
      isAnswered = true;
      clearTimeout(timer);
      if (this.offer === offer) this.offer = undefined;
    }
  }

  /** Reads the current schema again. */
  async refresh(): Promise<void> {
    await this.settled();
    const { session } = this;
    if (!session) return;
    const row = await session.query(SESSION).then(
      ([first]) => first,
      (error: unknown) => {
        // the session has reported its end already
        if (this.session === session) throw error;
      },
    );
    if (this.session !== session || !row) return;
    this.currentSchema = String(row.SCHEMA);
    this.host.changed();
  }

  /** Commits the changes, or rolls them back. */
  async endTransaction(how: 'COMMIT' | 'ROLLBACK'): Promise<void> {
    this.touch();
    try {
      await this.settled();
      while (this.planning) await this.planning.catch(() => undefined);
      await this.needed().query(how);
    } finally {
      this.host.changed();
    }
  }

  setAutoCommit(on: boolean): void {
    // the next statement would commit them, also a SELECT
    if (on && this.hasChanges) throw new Error('commit the changes or roll them back first.');
    this.isAutoCommit = on;
    // after a plan, its session gets the mode
    if (!this.planning) this.session?.setAutoCommit(on);
    this.host.changed();
  }

  /** Adds the statements that ran to the history. */
  remember(reports: readonly StatementReport[], at = new Date()): void {
    for (const { statement, state, time } of reports) {
      if (state === 'waiting' || state === 'skipped') continue;
      const known = this.history.findIndex(({ text }) => text === statement.text);
      if (known >= 0) this.history.splice(known, 1);
      this.history.unshift({ text: statement.text, state, at, ...(time === undefined ? {} : { time }) });
    }
    this.history.splice(MAX_HISTORY);
  }
}
