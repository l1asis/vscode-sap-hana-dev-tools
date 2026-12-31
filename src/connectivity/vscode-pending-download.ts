/** A download from the XS Classic repository into a folder that VS Code opens for it (`docs/specs/connectivity/xsc-repository.md` §9.6). */
import * as vscode from 'vscode';
import { credentialKey } from './connection-settings';
import type { RepositoryFile } from './repository-names';
import type { PickedConnection } from './vscode-connections';

const KEY = 'hanasql.pendingDownload';
const LIFETIME = 60 * 60 * 1000;

/** Packages and single files of one connection. */
export interface Wanted {
  readonly entry: PickedConnection;
  readonly names: readonly string[];
  readonly files: readonly RepositoryFile[];
  /** The one file is opened to be edited, and not written when it is there already (§9.7). */
  readonly edit?: boolean;
}

/** What is kept while VS Code starts the extension again. */
interface Pending {
  readonly folder: string;
  /** The key of the connection, which has no secret, and its name for a message. */
  readonly connection: string;
  readonly name: string;
  readonly names: readonly string[];
  readonly files: readonly RepositoryFile[];
  readonly edit?: boolean;
  /** Milliseconds since 1970. */
  readonly until: number;
}

export class PendingDownload {
  constructor(private readonly storage: Pick<vscode.Memento, 'get' | 'update'>) {}

  /** Lets the user choose a folder for the download, keeps the download, and opens the folder. */
  async openFolderFor({ entry, names, files, edit }: Wanted): Promise<void> {
    // it can have connections of its own, which another folder does not have
    if (vscode.workspace.workspaceFile) throw new Error('the workspace has no folder. Add one with File > Add Folder to Workspace…, then run the command again.');
    const button = 'Choose Folder…';
    const chosen = await vscode.window.showInformationMessage(
      'SAP HANA: A download needs an open folder.',
      { modal: true, detail: 'VS Code opens the folder that you choose. If the folder is in Restricted Mode, trust it. Then open the SAP HANA view in the activity bar: the download continues there.' },
      button,
    );
    if (chosen !== button) return;
    const [folder] = (await vscode.window.showOpenDialog({ title: 'SAP HANA: Folder for the Packages', openLabel: 'Open and Download', canSelectFiles: false, canSelectFolders: true })) ?? [];
    if (!folder) return;
    const pending: Pending = { folder: folder.toString(), connection: credentialKey(entry.connection), name: entry.connection.name, names, files, edit, until: Date.now() + LIFETIME };
    await this.storage.update(KEY, pending);
    await vscode.commands.executeCommand('vscode.openFolder', folder, { forceReuseWindow: true });
  }

  /** The download that waits for a folder of this window, once. Throws when its connection is gone. */
  async take(entries: readonly { readonly connection?: PickedConnection['connection'] }[]): Promise<Wanted | undefined> {
    const pending = this.storage.get<Pending>(KEY);
    if (!pending) return undefined;
    const isOver = pending.until < Date.now();
    if (!isOver && !vscode.workspace.workspaceFolders?.some(({ uri }) => uri.toString() === pending.folder)) return undefined;
    await this.storage.update(KEY, undefined);
    if (isOver) return undefined;
    const entry = entries.find((candidate): candidate is PickedConnection => candidate.connection !== undefined && credentialKey(candidate.connection) === pending.connection);
    if (!entry) throw new Error(`the connection ${pending.name} is not in the settings of this folder, so nothing was downloaded.`);
    return { entry, names: pending.names, files: pending.files, edit: pending.edit };
  }
}
