/**
 * Workspace lookup of `$.import` libraries (`docs/specs/diagnostics/xsjs-language-service.md` §8.2).
 *
 * A package path maps to `**\/<package as folders>/<library>.xsjslib`: any workspace folder or
 * sub-folder may be the repository root, and an `@sap/xsjs` app's `rootDir` / `rootDirs` (`lib` by
 * default) is one such folder. The match nearest the importing file wins (`pickNearest`).
 */
import * as fs from 'fs';
import * as vscode from 'vscode';
import { watchWorkspaceFiles } from '../analyzer/vscode-file-events';
import { libraryPath, listLibraryMembers, pickNearest, type LibraryMember, type XsjsImport } from './imports';

const EXCLUDE = '**/node_modules/**';
/** The created paths of this time are looked up together. */
const LOOKUP_DELAY_MS = 300;
/** The most paths that are looked up on the disk at once. */
const LOOKUP_WIDTH = 20;

const isLibrary = ({ path }: vscode.Uri): boolean => path.toLowerCase().endsWith('.xsjslib');

async function isFolder(uri: vscode.Uri): Promise<boolean> {
  try {
    return ((await vscode.workspace.fs.stat(uri)).type & vscode.FileType.Directory) !== 0;
  } catch {
    return false; // gone again
  }
}

export class XsjsLibraryIndex implements vscode.Disposable {
  private readonly locations = new Map<string, Thenable<vscode.Uri[]>>();
  private readonly members = new Map<string, { stamp: string; members: LibraryMember[] }>();
  private readonly emitter = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[] = [];
  /** The created paths that may be folders, until they are looked up. */
  private created: vscode.Uri[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Fires when a library file is created, deleted or changed, and when a folder that may hold one comes or goes. */
  readonly onDidChange = this.emitter.event;

  constructor() {
    this.disposables.push(
      watchWorkspaceFiles({
        created: (uri) => {
          if (isLibrary(uri)) this.moved();
          else this.lookUp(uri);
        },
        changed: (uri) => {
          if (!isLibrary(uri)) return;
          this.members.delete(uri.toString());
          this.emitter.fire();
        },
        deleted: (uri) => {
          this.members.delete(uri.toString());
          if (isLibrary(uri)) this.moved();
          else void this.forgetBelow(uri);
        },
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.moved()),
      this.emitter
    );
  }

  private moved(): void {
    this.locations.clear();
    this.emitter.fire();
  }

  /** VS Code may report a new folder without the files in it, so a folder counts as a library that moved. */
  private lookUp(uri: vscode.Uri): void {
    if (/\/node_modules(?:\/|$)/.test(uri.path)) return;
    this.created.push(uri);
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      const paths = this.created;
      this.created = [];
      void this.findFolder(paths);
    }, LOOKUP_DELAY_MS);
  }

  private async findFolder(paths: readonly vscode.Uri[]): Promise<void> {
    for (let k = 0; k < paths.length; k += LOOKUP_WIDTH) {
      if (!(await Promise.all(paths.slice(k, k + LOOKUP_WIDTH).map(isFolder))).includes(true)) continue;
      this.moved();
      return;
    }
  }

  /** A deleted folder has one event for all its files: the libraries found below it are gone. */
  private async forgetBelow({ path }: vscode.Uri): Promise<void> {
    const found = await Promise.all([...this.locations.values()].map((uris) => Promise.resolve(uris).catch(() => [])));
    if (found.flat().some((uri) => uri.path.startsWith(`${path}/`))) this.moved();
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
    if (this.timer) clearTimeout(this.timer);
    for (const d of this.disposables) d.dispose();
  }
}
