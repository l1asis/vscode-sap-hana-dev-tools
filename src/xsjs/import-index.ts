/**
 * Workspace lookup of `$.import` libraries (`docs/specs/diagnostics/xsjs-language-service.md` §8.2).
 *
 * A package path maps to `**\/<package as folders>/<library>.xsjslib`: any workspace folder or
 * sub-folder may be the repository root, and an `@sap/xsjs` app's `rootDir` / `rootDirs` (`lib` by
 * default) is one such folder. The match nearest the importing file wins (`pickNearest`).
 */
import * as fs from 'fs';
import * as vscode from 'vscode';
import { libraryPath, listLibraryMembers, pickNearest, type LibraryMember, type XsjsImport } from './imports';

const EXCLUDE = '**/node_modules/**';

export class XsjsLibraryIndex implements vscode.Disposable {
  private readonly locations = new Map<string, Thenable<vscode.Uri[]>>();
  private readonly members = new Map<string, { stamp: string; members: LibraryMember[] }>();
  private readonly emitter = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[] = [];
  /** Fires when a library file is created, deleted or changed. */
  readonly onDidChange = this.emitter.event;

  constructor() {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*.xsjslib');
    const moved = (): void => {
      this.locations.clear();
      this.emitter.fire();
    };
    this.disposables.push(
      watcher,
      watcher.onDidCreate(moved),
      watcher.onDidDelete((uri) => {
        this.members.delete(uri.toString());
        moved();
      }),
      watcher.onDidChange((uri) => {
        this.members.delete(uri.toString());
        this.emitter.fire();
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(moved),
      this.emitter
    );
  }

  /** The library file an import of `importer` loads, or `undefined` when the workspace has none. */
  async find(importer: vscode.Uri, imp: XsjsImport): Promise<vscode.Uri | undefined> {
    const rel = libraryPath(imp.packageName, imp.libraryName);
    let pending = this.locations.get(rel);
    if (!pending) {
      // glob characters in a package name match literally
      const glob = `**/${rel.replace(/[[\]{}?*]/g, (c) => `[${c}]`)}`;
      pending = vscode.workspace.findFiles(glob, EXCLUDE, 50);
      this.locations.set(rel, pending);
    }
    const uris = await pending;
    const nearest = pickNearest(importer.fsPath, uris.map((u) => u.fsPath));
    return uris.find((u) => u.fsPath === nearest);
  }

  /** Top-level members of a library file: from its open document, else from disk. */
  async membersOf(uri: vscode.Uri): Promise<LibraryMember[]> {
    const key = uri.toString();
    const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === key);
    let text: string;
    let stamp: string;
    if (open) {
      text = open.getText();
      stamp = `doc:${open.version}`;
    } else {
      try {
        const stat = await fs.promises.stat(uri.fsPath);
        stamp = `fs:${stat.mtimeMs}:${stat.size}`;
        const cached = this.members.get(key);
        if (cached?.stamp === stamp) return cached.members;
        text = await fs.promises.readFile(uri.fsPath, 'utf8');
      } catch {
        return [];
      }
    }
    const cached = this.members.get(key);
    if (cached?.stamp === stamp) return cached.members;
    const members = listLibraryMembers(text);
    this.members.set(key, { stamp, members });
    return members;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
