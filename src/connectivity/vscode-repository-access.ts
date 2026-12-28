/** What all commands on the XS Classic repository share: the session, the record of the versions, and the messages (`docs/specs/connectivity/xsc-repository.md` §8, §9). */
import * as path from 'node:path';
import * as vscode from 'vscode';
import { ConnectionError, toXsClassicError } from './connection-error';
import { credentialKey, xsClassicOf, type Connection } from './connection-settings';
import type { Repository } from './repository';
import type { RepositoryFile } from './repository-names';
import { RestError } from './rest-error';
import { VersionFile, type VersionStore } from './version-store';
import type { Connections, PickedConnection } from './vscode-connections';
import { shown } from './vscode-repository-files';

/** The repository for one command. */
export interface Target {
  readonly entry: PickedConnection;
  readonly connection: Connection;
  readonly user: string;
  readonly repository: Repository;
  readonly store: VersionStore;
}

/** The code of an error without a reason. */
const UNKNOWN = 555;

export const info = (text: string): void => void vscode.window.showInformationMessage(`SAP HANA: ${text}`);

export const confirm = async (message: string, detail: string, button: string): Promise<boolean> =>
  (await vscode.window.showWarningMessage(message, { modal: true, detail }, button)) === button;

/**
 * Runs `run` with a progress that can be cancelled, or a `quiet` one in the status bar. `report` shows how much is done.
 * `outer` cancels it as well.
 */
export const withProgress = <T>(title: string, run: (signal: AbortSignal, report: (message: string) => void) => Promise<T>, quiet = false, outer?: AbortSignal): Thenable<T> =>
  vscode.window.withProgress({ location: quiet ? vscode.ProgressLocation.Window : vscode.ProgressLocation.Notification, title: `SAP HANA: ${title}…`, cancellable: true }, async (progress, token) => {
    const abort = new AbortController();
    const cancel = (): void => abort.abort(new vscode.CancellationError());
    const listener = token.onCancellationRequested(cancel);
    if (outer?.aborted) cancel();
    outer?.addEventListener('abort', cancel);
    try {
      return await run(abort.signal, (message) => progress.report({ message }));
    } catch (error) {
      // a request that was under way fails with an error of its own
      throw abort.signal.aborted ? abort.signal.reason : error;
    } finally {
      listener.dispose();
      outer?.removeEventListener('abort', cancel);
    }
  });

/** Lets the user choose files. `describe`: the text of a file, and whether it is chosen at first. */
export async function pickFiles<T extends { readonly file: RepositoryFile }>(title: string, files: readonly T[], describe: (file: T) => { readonly text: string; readonly picked: boolean }, placeHolder = 'The files for one request'): Promise<T[] | undefined> {
  const items = files.map((file) => {
    const { text, picked } = describe(file);
    return { label: file.file.name, description: text, detail: file.file.package, picked, entry: file };
  });
  const chosen = await vscode.window.showQuickPick(items, { title: `SAP HANA: ${title}`, placeHolder, canPickMany: true, matchOnDescription: true, matchOnDetail: true, ignoreFocusOut: true });
  return chosen?.map(({ entry }) => entry);
}

/** Runs one task after another: each waits for the one before. */
export function inTurn(): <T>(run: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (run) => {
    const result = last.then(run);
    last = result.catch(() => undefined);
    return result;
  };
}

export class RepositoryAccess implements vscode.Disposable {
  /** The commands run one after another. */
  readonly locked = inTurn();
  private readonly versions: VersionFile;
  /** Documents that a command saves: they are not activated for it. */
  private readonly ownSaves = new Set<string>();
  /** The connections, by the key of their secrets, whose login failed. No file is activated on save until a command works. */
  private readonly paused = new Set<string>();
  private readonly changed = new vscode.EventEmitter<Connection>();
  /** A command changed the repository of a connection. */
  readonly onDidChange = this.changed.event;

  constructor(
    storage: vscode.Uri | undefined,
    readonly connections: Connections,
    private readonly log: (line: string) => void,
  ) {
    this.versions = new VersionFile(storage?.scheme === 'file' ? path.join(storage.fsPath, 'repository-versions.json') : undefined);
  }

  dispose(): void {
    this.changed.dispose();
  }

  isPaused = (connection: Connection): boolean => this.paused.has(credentialKey(connection));
  isOwnSave = ({ uri }: vscode.TextDocument): boolean => this.ownSaves.has(uri.toString());
  recordsOf = (url: string): Promise<VersionStore> => this.versions.of(url);
  tellChange = (connection: Connection): void => this.changed.fire(connection);
  /** Writes the records to the disk. */
  keepRecords = (): Promise<void> => this.versions.save().catch((error: unknown) => this.log(`The versions of the files could not be kept: ${String(error)}`));

  async report(run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      if (error instanceof vscode.CancellationError) return;
      const text = error instanceof Error ? error.message : String(error);
      if (error instanceof ConnectionError || error instanceof RestError) this.log(`XS Classic repository: ${text}`);
      void vscode.window.showErrorMessage(`SAP HANA: ${text}`);
    }
  }

  /** Opens the repository for a command; `undefined` when the user cancels. */
  async open(entry: PickedConnection | undefined): Promise<Target | undefined> {
    if (!entry) return undefined;
    const key = credentialKey(entry.connection);
    // after a login that failed or was cancelled, not every save asks again
    const opened = await this.connections.repositoryOf(entry).catch((error: unknown) => {
      if (error instanceof ConnectionError && error.kind === 'xsc-login') this.paused.add(key);
      throw error;
    });
    if (!opened) {
      this.paused.add(key);
      return undefined;
    }
    const { url, user } = xsClassicOf(entry.connection)!;
    return { entry, connection: entry.connection, user, repository: opened.repository, store: await this.versions.of(url) };
  }

  /** Runs `run` with the repository, and keeps the record of the versions. */
  async use<T>({ connection, repository }: Target, run: () => Promise<T>): Promise<T> {
    try {
      const result = await run();
      this.paused.delete(credentialKey(connection));
      return result;
    } catch (error) {
      if (error instanceof vscode.CancellationError) throw error;
      if (error instanceof RestError && error.reason === 'login') {
        this.paused.add(credentialKey(connection));
        await this.connections.refuseRepository(connection);
      }
      if (error instanceof RestError && error.reason === 'changed') throw new Error('the repository got another version of the file in the meantime. Nothing was overwritten. Run the command again to compare.');
      if (error instanceof RestError && error.reason === 'refused' && (error.code === undefined || error.code === UNKNOWN) && (await repository.tracksChanges().catch(() => false))) {
        // the answer does not say it when one of these is missing
        throw new Error(`${error.message}. The system tracks changes, so you need the system privileges REPO.MODIFY_CHANGE and REPO.MODIFY_OWN_CONTRIBUTION.`);
      }
      // the connection was lost, or a proxy answered
      const lost = error instanceof Error && 'code' in error && typeof error.code === 'string';
      throw lost ? toXsClassicError(error, connection) : error;
    } finally {
      await this.keepRecords();
    }
  }

  /** Saves the documents with changes for which `isMeant` is true, since the commands read what is on the disk. */
  async saveDocuments(isMeant: (uri: vscode.Uri) => boolean): Promise<void> {
    for (const document of vscode.workspace.textDocuments) {
      const key = document.uri.toString();
      if (!document.isDirty || !isMeant(document.uri)) continue;
      this.ownSaves.add(key);
      try {
        if (!(await document.save())) throw new Error(`${shown(document.uri)} could not be saved.`);
      } finally {
        this.ownSaves.delete(key);
      }
    }
  }
}
