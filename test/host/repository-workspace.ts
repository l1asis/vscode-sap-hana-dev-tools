/** The commands on the XS Classic repository against a stand-in server on this computer, for the cases of the extension host. */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { createHttpClient } from '../../src/connectivity/node-http';
import { Repository } from '../../src/connectivity/repository';
import { RestSession } from '../../src/connectivity/rest-session';
import { repositoryServer, type RepositoryServer, type RepositoryServerOptions } from '../helpers/repository-server';
import { answering, type Answer, type Prompts } from './prompts';

export const root = vscode.workspace.workspaceFolders![0].uri;
/** The folder where the packages of these cases start. */
export const FOLDER = 'xsc-repository';
export const uriOf = (path: string): vscode.Uri => vscode.Uri.joinPath(root, FOLDER, path);
export const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql', root);

export const put = (path: string, text: string): Thenable<void> => vscode.workspace.fs.writeFile(uriOf(path), Buffer.from(text));
export const read = async (path: string): Promise<string> => Buffer.from(await vscode.workspace.fs.readFile(uriOf(path))).toString();

export const run = (command: string, paths: readonly string[], answers: Answer[] = []): Promise<Prompts> => {
  const uris = paths.map(uriOf);
  return answering(answers, () => vscode.commands.executeCommand(`hanasql.${command}`, uris[0], uris));
};
export const problemsOf = (path: string): string[] =>
  vscode.languages
    .getDiagnostics(uriOf(path))
    .filter(({ source }) => source === 'SAP HANA repository')
    .map(({ message, code, range, severity }) => `${range.start.line}:${range.start.character}-${range.end.character} ${String(code)} ${message}${severity === vscode.DiagnosticSeverity.Error ? '' : ' (warning)'}`);

export interface Options extends RepositoryServerOptions {
  readonly role?: string;
  readonly activateOnSave?: boolean;
}

/** Runs `body` with a server, its connection as the default, and an empty folder for the packages. */
export async function withServer({ role = 'development', activateOnSave, ...options }: Options, body: (server: RepositoryServer, other: Repository) => Promise<void>): Promise<void> {
  const server = await repositoryServer({ users: { TESTER: 'secret', OTHER: 'secret' }, ...options });
  const connection = { name: 'XSC', host: 'localhost', port: 30015, user: 'TESTER', role, xsClassic: { url: server.url, ...(activateOnSave ? { activateOnSave } : {}) } };
  await settings().update('connections', [connection], vscode.ConfigurationTarget.Workspace);
  await settings().update('defaultConnection', 'XSC', vscode.ConfigurationTarget.Workspace);
  await settings().update('repositoryRoot', FOLDER, vscode.ConfigurationTarget.WorkspaceFolder);
  try {
    // the login of the window; every server has another address, so its password is not known
    const { prompts } = await answering(['unit', 'secret'], () => vscode.commands.executeCommand('hanasql.activateInactiveFiles'));
    assert.match(prompts[1], /Password of TESTER for XS Classic at http/);
    await body(server, new Repository(new RestSession(createHttpClient({ url: server.url, user: 'OTHER', password: 'secret' }))));
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const edit = new vscode.WorkspaceEdit();
    edit.deleteFile(uriOf(''), { recursive: true, ignoreIfNotExists: true });
    await vscode.workspace.applyEdit(edit);
    await settings().update('repositoryRoot', undefined, vscode.ConfigurationTarget.WorkspaceFolder);
    await settings().update('defaultConnection', undefined, vscode.ConfigurationTarget.Workspace);
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Workspace);
    await server.close();
  }
}
