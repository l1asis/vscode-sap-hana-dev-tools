/** The passwords of the connections, in the secret storage of VS Code (`docs/specs/connectivity/connections.md` §2). */

export interface Credentials {
  readonly password?: string;
  readonly proxyPassword?: string;
}

/** The part of `vscode.SecretStorage` that this file uses. */
export interface Secrets {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
  delete(key: string): PromiseLike<void>;
}

/** The one secret that holds all passwords: not every supported version of VS Code can list its secrets. */
export const SECRET_KEY = 'hanasql.connections';

interface Stored extends Credentials {
  /** The settings that hold the connection: those of the user, or of one workspace. */
  readonly scope: string;
}
type AllStored = Record<string, Stored>;

/** The milliseconds after a change in which the secret storage can still give the value before it. */
const SETTLE = 2_000;

export class CredentialStore {
  /** The changes run one after another, so that none is lost. */
  private last: Promise<unknown> = Promise.resolve();
  /** The last change of this window. */
  private written: { readonly value: string | undefined; readonly time: number } | undefined;

  constructor(private readonly secrets: Secrets) {}

  /** The secrets for a `credentialKey`. */
  async get(key: string): Promise<Credentials> {
    const { password, proxyPassword } = (await this.read())[key] ?? {};
    return { password, proxyPassword };
  }

  /** Sets the given secrets; the others of the connection stay. */
  set(key: string, scope: string, { password, proxyPassword }: Credentials): Promise<void> {
    return this.change((all) => {
      const before = all[key];
      all[key] = { password: password ?? before?.password, proxyPassword: proxyPassword ?? before?.proxyPassword, scope };
    });
  }

  /** Deletes one secret of a connection. */
  forget(key: string, which: keyof Credentials): Promise<void> {
    return this.change((all) => {
      if (all[key]) all[key] = { ...all[key], [which]: undefined };
    });
  }

  delete(key: string): Promise<void> {
    return this.change((all) => {
      delete all[key];
    });
  }

  /** Deletes the secrets of `scopes` whose connections are gone. */
  prune(scopes: readonly string[], used: ReadonlySet<string>): Promise<void> {
    return this.change((all) => {
      for (const [key, { scope }] of Object.entries(all)) {
        if (scopes.includes(scope) && !used.has(key)) delete all[key];
      }
    });
  }

  private change(edit: (all: AllStored) => void): Promise<void> {
    const run = async (): Promise<void> => {
      const all = await this.read();
      const before = JSON.stringify(all);
      edit(all);
      for (const [key, { password, proxyPassword }] of Object.entries(all)) {
        if (password === undefined && proxyPassword === undefined) delete all[key];
      }
      const after = JSON.stringify(all);
      if (after === before) return;
      const value = after === '{}' ? undefined : after;
      if (value === undefined) await this.secrets.delete(SECRET_KEY);
      else await this.secrets.store(SECRET_KEY, value);
      this.written = { value, time: Date.now() };
    };
    const result = this.last.then(run);
    this.last = result.catch(() => undefined);
    return result;
  }

  private async read(): Promise<AllStored> {
    try {
      const recent = this.written && Date.now() - this.written.time < SETTLE ? this.written : undefined;
      const all: unknown = JSON.parse((recent ? recent.value : await this.secrets.get(SECRET_KEY)) ?? '{}');
      return typeof all === 'object' && all !== null ? (all as AllStored) : {};
    } catch (error) {
      if (error instanceof SyntaxError) return {};
      throw error;
    }
  }
}
