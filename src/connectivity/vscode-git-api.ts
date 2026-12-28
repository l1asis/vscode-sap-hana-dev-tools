/** The part of the Git extension of VS Code that this extension uses. */
import * as vscode from 'vscode';

export interface GitRepository {
  readonly rootUri: vscode.Uri;
  readonly state: {
    readonly HEAD?: { readonly commit?: string };
    /** The commit that a rebase works on. */
    readonly rebaseCommit?: unknown;
    /** The files with conflicts. */
    readonly mergeChanges: readonly unknown[];
    readonly onDidChange: vscode.Event<void>;
  };
}

/** Entries of the button **Commit**. Each runs a command after the commit, with the repository. */
export interface PostCommitCommands {
  getCommands(repository: GitRepository): vscode.Command[];
}

export interface GitApi {
  readonly git: { readonly path: string };
  readonly repositories: readonly GitRepository[];
  readonly onDidOpenRepository: vscode.Event<GitRepository>;
  readonly onDidCloseRepository: vscode.Event<GitRepository>;
  getRepository(uri: vscode.Uri): GitRepository | null;
  registerPostCommitCommandsProvider(provider: PostCommitCommands): vscode.Disposable;
}

/** `undefined` when Git is turned off in VS Code, or not installed. */
export async function gitApi(): Promise<GitApi | undefined> {
  try {
    const extension = vscode.extensions.getExtension<{ getAPI(version: 1): GitApi }>('vscode.git');
    return (extension?.isActive ? extension.exports : await extension?.activate())?.getAPI(1);
  } catch {
    return undefined;
  }
}
