/** Shows versions of the XS Classic repository and of an HDI container, definitions of the catalog and values of results, in the editor, read-only (`docs/specs/connectivity/xsc-repository.md` §9.4, `docs/specs/connectivity/hdi-deployment.md` §6). */
import * as vscode from 'vscode';
import { isText } from './repository-packages';
import type { RepositoryFile } from './repository-names';
import type { ComparedFile } from './repository-sync';
import { hashOf } from './version-store';
import type { PickedConnection } from './vscode-connections';
import type { Target } from './vscode-repository-access';
import { pathOf } from './vscode-repository-files';

/** A version of a file with its content. */
export interface ShownVersion {
  /** The folders and the name, with `/`. */
  readonly path: string;
  /** The connection and the version, for the title: `DEV` or `DEV, version 3`. */
  readonly title: string;
  /** Tells two versions of a file apart. */
  readonly id: string;
  /** Missing for a file that is deleted. */
  readonly content?: Uint8Array;
}

/** The file of the repository that an editor shows, and its connection. */
export interface ShownFile {
  readonly entry: PickedConnection;
  readonly file: RepositoryFile;
}

export class RepositoryDocuments implements vscode.Disposable {
  /** The contents that editors show, by URI. */
  private readonly contents = new Map<string, string>();
  /** The files that editors show alone, by URI. */
  private readonly files = new Map<string, ShownFile>();
  private readonly disposables: vscode.Disposable[];

  constructor(private readonly scheme: 'hanasql-repository' | 'hanasql-catalog' | 'hanasql-value' = 'hanasql-repository') {
    this.disposables = [
      vscode.workspace.registerTextDocumentContentProvider(scheme, { provideTextDocumentContent: (uri) => this.contents.get(uri.toString()) ?? '' }),
      vscode.workspace.onDidCloseTextDocument(({ uri }) => {
        this.contents.delete(uri.toString());
        this.files.delete(uri.toString());
      }),
    ];
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
  }

  /** Shows a version next to the local file. */
  async compare(version: ShownVersion, local: vscode.Uri): Promise<void> {
    const { path, title, content } = version;
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (content) {
      const mine = await vscode.workspace.fs.readFile(local);
      if (!isText(content) || !isText(mine)) {
        const equal = hashOf(content) === hashOf(mine);
        void vscode.window.showInformationMessage(`SAP HANA: ${name} is not a text and cannot be shown. The version of ${title} ${equal ? 'is the same as' : 'differs from'} your file.`);
        return;
      }
    }
    await vscode.commands.executeCommand('vscode.diff', this.keep(version), local, `${name} (${title} ↔ workspace)`);
  }

  /** Shows the version that a local file was compared with next to it. */
  async compareBase({ connection, repository }: Target, { uri, file, base, own }: Pick<ComparedFile, 'file' | 'base' | 'own'> & { readonly uri: vscode.Uri }): Promise<void> {
    const content = !base || base.deleted ? undefined : (await repository.read(file, own === 'live' ? 'current' : 'active')).content;
    await this.compare({ path: pathOf(file), title: connection.name, id: base?.etag ?? 'deleted', content }, uri);
  }

  /** Shows a version alone. `shown`: the file of the repository that it belongs to. */
  async open(version: ShownVersion, shown?: ShownFile): Promise<void> {
    if (version.content && !isText(version.content)) throw new Error(`${version.path} is not a text and cannot be shown.`);
    const uri = this.keep(version);
    if (shown) this.files.set(uri.toString(), shown);
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { preview: true });
  }

  /** The file of the repository that an editor with `uri` shows. */
  fileOf(uri: vscode.Uri): ShownFile | undefined {
    return this.files.get(uri.toString());
  }

  /** The document of a version, as long as an editor has it. */
  keep({ path, title, id, content }: ShownVersion): vscode.Uri {
    const uri = vscode.Uri.from({ scheme: this.scheme, path: `/${path}`, query: `${title} ${id}` });
    this.contents.set(uri.toString(), content ? new TextDecoder().decode(content) : '');
    return uri;
  }
}
