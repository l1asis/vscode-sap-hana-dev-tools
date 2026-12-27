/** Shows versions of the XS Classic repository in the editor, read-only (`docs/specs/connectivity/xsc-repository.md` §9.4). */
import * as vscode from 'vscode';
import { fileKey, type RepositoryFile } from './repository-names';
import { isText } from './repository-packages';
import { hashOf } from './version-store';

const SCHEME = 'hanasql-repository';

/** A version of a file with its content. */
export interface ShownVersion {
  readonly file: RepositoryFile;
  /** The connection and the version, for the title: `DEV` or `DEV, version 3`. */
  readonly title: string;
  /** Tells two versions of a file apart. */
  readonly id: string;
  /** Missing for a file that is deleted. */
  readonly content?: Uint8Array;
}

export class RepositoryDocuments implements vscode.Disposable {
  /** The contents that editors show, by URI. */
  private readonly contents = new Map<string, string>();
  private readonly disposables = [
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, { provideTextDocumentContent: (uri) => this.contents.get(uri.toString()) ?? '' }),
    vscode.workspace.onDidCloseTextDocument(({ uri }) => void this.contents.delete(uri.toString())),
  ];

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
  }

  /** Shows a version next to the local file. */
  async compare(version: ShownVersion, local: vscode.Uri): Promise<void> {
    const { file, title, content } = version;
    if (content) {
      const mine = await vscode.workspace.fs.readFile(local);
      if (!isText(content) || !isText(mine)) {
        const equal = hashOf(content) === hashOf(mine);
        void vscode.window.showInformationMessage(`SAP HANA: ${file.name} is not a text and cannot be shown. The version of ${title} ${equal ? 'is the same as' : 'differs from'} your file.`);
        return;
      }
    }
    await vscode.commands.executeCommand('vscode.diff', this.keep(version), local, `${file.name} (${title} ↔ workspace)`);
  }

  /** Shows a version alone. */
  async open(version: ShownVersion): Promise<void> {
    if (version.content && !isText(version.content)) throw new Error(`${version.file.name} is not a text and cannot be shown.`);
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(this.keep(version)), { preview: true });
  }

  private keep({ file, title, id, content }: ShownVersion): vscode.Uri {
    const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${fileKey(file).replace(/\.(?=[^/]*\/)/g, '/')}`, query: `${title} ${id}` });
    this.contents.set(uri.toString(), content ? new TextDecoder().decode(content) : '');
    return uri;
  }
}
