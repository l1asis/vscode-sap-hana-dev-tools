/** The commands that compare packages of the XS Classic repository with the workspace, and download them (`docs/specs/connectivity/xsc-repository.md` §9). */
import * as vscode from 'vscode';
import { credentialKey, type Connection } from './connection-settings';
import type { FileContent, FileVersion, VersionChoice } from './repository';
import { fileKey, packageProblem } from './repository-names';
import { compareListed, comparePackages, downloadPlan, isInRepository, updatePlan, withLineEnds, type FileDifference, type LeftOut } from './repository-packages';
import { orMissing, readFiles } from './repository-sync';
import { hashOf } from './version-store';
import type { PickedConnection } from './vscode-connections';
import { info, pickFiles, withProgress, type RepositoryAccess, type Target } from './vscode-repository-access';
import { ComparedNode, noteOf, type Comparison, type ComparisonView } from './vscode-repository-comparison';
import type { RepositoryDocuments } from './vscode-repository-documents';
import { localPackages, localUri, namesOf, packageFolder, pathOf, readIfThere, shown, type PackageFinder, type PackagePlace } from './vscode-repository-files';
import { PackageNode, RepositoryFileNode, type RepositoryTree } from './vscode-repository-tree';

/** What a command compares: packages, or all that have a folder for an empty name. */
interface Scope {
  readonly entry: PickedConnection;
  readonly place: PackagePlace;
  readonly names: readonly string[];
}

/** What became of the files of a download. */
interface Fetched {
  readonly written: FileDifference[];
  readonly deleted: FileDifference[];
  /** The local files that were not touched, with the reason. */
  readonly kept: string[];
  /** Those of them that were to be written. */
  readonly notWritten: FileDifference[];
}

const dateOf = (time: number): string => new Date(time).toLocaleString();
const count = (files: readonly unknown[]): string => `${files.length} ${files.length === 1 ? 'file' : 'files'}`;
const listed = (texts: readonly string[], most = 3): string => [...texts.slice(0, most), ...(texts.length > most ? [`and ${texts.length - most} more`] : [])].join(' ');

const isFolder = (uri: vscode.Uri): Thenable<boolean> => vscode.workspace.fs.stat(uri).then(({ type }) => (type & vscode.FileType.Directory) !== 0, () => false);
const hasChanges = (key: string): boolean => vscode.workspace.textDocuments.some((document) => document.isDirty && document.uri.toString() === key);

/** What a list says about a file that a download would replace. */
function overwriteText(entry: FileDifference): string {
  const about = noteOf(entry);
  const text = { 'changed-remote': 'changed in the repository', 'changed-local': '$(warning) your changes would be lost' }[entry.status as string] ?? '$(warning) changed on both sides, your changes would be lost';
  return about ? `${text}, ${about}` : text;
}

function updateText({ status, note }: FileDifference): string {
  if (note === 'deleted-remote') return '$(trash) deleted in the repository, and would be deleted here';
  return status === 'remote' ? 'new' : 'changed in the repository';
}

export class PackageCommands implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[];

  constructor(
    private readonly access: RepositoryAccess,
    private readonly packages: PackageFinder,
    private readonly documents: RepositoryDocuments,
    private readonly tree: RepositoryTree,
    private readonly view: ComparisonView,
    private readonly log: (line: string) => void,
  ) {
    const command = (name: string, run: (clicked: unknown, selected: unknown) => Promise<void>): vscode.Disposable =>
      vscode.commands.registerCommand(`hanasql.${name}`, (clicked?: unknown, selected?: unknown) => this.access.report(() => run(clicked, selected)));
    this.disposables = [
      command('compareWithRepository', (clicked) => this.compare(clicked)),
      command('downloadPackage', (clicked) => this.access.locked(async () => this.download(await this.scopeOf(clicked, 'Download Package')))),
      command('updateFromRepository', (clicked) => this.access.locked(async () => this.update(await this.scopeOf(clicked, 'Update from Repository')))),
      command('updateComparison', () => this.access.locked(() => this.update(this.view.comparison))),
      command('refreshComparison', () => this.access.locked(() => this.showDifferences(this.view.comparison))),
      command('closeComparison', () => this.view.show(undefined)),
      command('downloadRepositoryFiles', (clicked, selected) => this.access.locked(() => this.downloadFiles(Array.isArray(selected) ? selected : [clicked]))),
      command('openRepositoryFile', (node) => this.open(node)),
      command('refreshRepository', async (node) => {
        if (node instanceof PackageNode) this.tree.refresh(node.entry.connection, node.name);
      }),
      // nothing works with a connection that is gone, or leads to another address now
      this.access.connections.onDidChange(() => {
        const { comparison } = this.view;
        if (comparison && !this.isKnown(comparison.entry.connection)) void this.view.show(undefined);
      }),
    ];
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
  }

  private isKnown(connection: Connection): boolean {
    return this.access.connections.entries().some((entry) => entry.connection && credentialKey(entry.connection) === credentialKey(connection));
  }

  // ---- what is compared -------------------------------------------------------------------------------------------

  /** The packages of a node or folder, or those that the user names; `undefined` when the user cancels. */
  private async scopeOf(clicked: unknown, title: string): Promise<Scope | undefined> {
    if (clicked instanceof PackageNode) {
      const place = await this.packages.start(clicked.name || 'a.b');
      return place && { entry: clicked.entry, place, names: [clicked.name] };
    }
    if (clicked instanceof vscode.Uri) {
      const placed = await this.packages.placeFolder((await isFolder(clicked)) ? clicked : vscode.Uri.joinPath(clicked, '..'));
      const entry = placed && (await this.access.connections.xsClassicFor([packageFolder(placed.place, placed.name)]));
      return entry && { entry, place: placed.place, names: [placed.name] };
    }
    const active = vscode.window.activeTextEditor?.document.uri;
    const typed = await vscode.window.showInputBox({
      title: `SAP HANA: ${title}`,
      prompt: 'Package. The packages below it are included',
      value: active ? await this.packages.packageOf(vscode.Uri.joinPath(active, '..')) : '',
      ignoreFocusOut: true,
      validateInput: (text) => (text.trim() ? packageProblem(text.trim()) : 'Enter the name of a package.'),
    });
    if (typed === undefined) return undefined;
    const name = typed.trim();
    const place = await this.packages.start(name);
    const entry = place && (await this.access.connections.xsClassicFor([packageFolder(place, name)]));
    return entry && { entry, place, names: [name] };
  }

  /** Compares the packages. Unsaved changes in them are saved first. */
  private async read(target: Target, { place, names: wanted }: Scope): Promise<Comparison> {
    const { connection, repository, store } = target;
    const folders = wanted.map((name) => `${packageFolder(place, name).toString()}/`);
    await this.access.saveDocuments((uri) => folders.some((folder) => uri.toString().startsWith(folder)));
    const { names, local } = await localPackages(place, wanted);
    if (!names.length) throw new Error(`${shown(packageFolder(place, ''))} has no packages.`);
    const shownNames = names.length > 3 ? `${names.length} packages` : names.join(', ');
    const { differences, leftOut, total, missing } = await withProgress(`Comparing ${shownNames} with ${connection.name}`, (signal) => comparePackages(repository, names, local, store, signal));
    if (missing.length) {
      const text = `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not in the repository of ${connection.name}, or you may not read ${missing.length === 1 ? 'it' : 'them'}.`;
      if (!total) throw new Error(text);
      void vscode.window.showWarningMessage(`SAP HANA: ${text}`);
    }
    this.tellLeftOut(leftOut);
    return { entry: target.entry, place, names, total, differences };
  }

  private tellLeftOut(leftOut: readonly LeftOut[]): void {
    if (!leftOut.length) return;
    const lines = leftOut.map(({ file, reason }) => `${fileKey(file)}: ${reason}`);
    for (const line of lines) this.log(`Left out: ${line}`);
    void vscode.window.showWarningMessage(`SAP HANA: ${count(leftOut)} of the repository cannot be on this computer. ${listed(lines)}`);
  }

  // ---- compare ----------------------------------------------------------------------------------------------------

  private async compare(clicked: unknown): Promise<void> {
    if (clicked instanceof ComparedNode) return this.compareFile(clicked.uri, clicked.comparison.entry);
    if (clicked instanceof RepositoryFileNode) {
      const place = await this.packages.start(clicked.file.package);
      if (!place) return;
      const uri = localUri(place, clicked.file);
      if (!(await readIfThere(uri))) throw new Error(`${fileKey(clicked.file)} is not in the workspace. Download it first.`);
      return this.compareFile(uri, clicked.entry);
    }
    if (clicked instanceof PackageNode || (clicked instanceof vscode.Uri && (await isFolder(clicked)))) {
      return this.access.locked(async () => this.showDifferences(await this.scopeOf(clicked, 'Compare with Repository')));
    }
    const uri = clicked instanceof vscode.Uri ? clicked : vscode.window.activeTextEditor?.document.uri;
    if (!uri) throw new Error('open a file, or select one in the Explorer.');
    return this.compareFile(uri);
  }

  private async showDifferences(scope: Scope | undefined): Promise<void> {
    const target = scope && (await this.access.open(scope.entry));
    if (!target) return;
    await this.access.use(target, async () => {
      const comparison = await this.read(target, scope);
      const { differences, total, names } = comparison;
      await this.view.show(differences.length || this.view.comparison ? comparison : undefined);
      if (!differences.length) info(`${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} the same on ${target.connection.name}: ${total} files.`);
    });
  }

  /** Shows a version of the repository next to a local file. The user chooses when there are several. */
  private async compareFile(uri: vscode.Uri, entry?: PickedConnection): Promise<void> {
    const placed = await this.packages.place([uri]);
    const target = placed && (await this.access.open(entry ?? (await this.access.connections.xsClassicFor([uri]))));
    if (!target) return;
    const { connection, repository } = target;
    const [{ file }] = placed;
    await this.access.use(target, async () => {
      const found = await orMissing(repository.versions(file));
      if (!found) return info(`${fileKey(file)} is not in the repository of ${connection.name}.`);
      const { current, versions } = found;
      const text = ({ version, activatedAt, activatedBy }: FileVersion): string =>
        [`version ${version}`, ...(activatedBy ? [`by ${activatedBy}`] : []), ...(activatedAt === undefined ? [] : [dateOf(activatedAt)])].join(' · ');
      const items: { label: string; description: string; version: VersionChoice; title: string }[] = [
        ...(current.active || current.deleted ? [] : [{ label: 'Your inactive version', description: '', version: 'current' as const, title: 'inactive version' }]),
        ...versions.flatMap((entry, i) =>
          entry.deleted
            ? []
            : [{ label: i === 0 ? 'Active version' : `Version ${entry.version}`, description: text(entry), version: entry.version, title: i === 0 ? 'active version' : `version ${entry.version}` }],
        ),
      ];
      if (!items.length) return info(`${fileKey(file)} is deleted in the repository of ${connection.name}.`);
      const item = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { title: `SAP HANA: Compare ${file.name} with ${connection.name}`, matchOnDescription: true });
      if (!item) return;
      const { content, etag } = await repository.read(file, item.version);
      await this.documents.compare({ path: pathOf(file), title: `${connection.name}, ${item.title}`, id: etag ?? '', content }, uri);
    });
  }

  /** Opens a file of a view: the difference, or the only version that there is. */
  private async open(node: unknown): Promise<void> {
    if (!(node instanceof ComparedNode || node instanceof RepositoryFileNode)) return;
    const compared = node instanceof ComparedNode ? node : undefined;
    if (compared?.difference.status === 'local') return void (await vscode.commands.executeCommand('vscode.open', compared.uri));
    const target = await this.access.open(compared ? compared.comparison.entry : (node as RepositoryFileNode).entry);
    if (!target) return;
    const { connection, repository } = target;
    const { file } = compared ? compared.difference : (node as RepositoryFileNode);
    await this.access.use(target, async () => {
      const isDeleted = compared !== undefined && !isInRepository(compared.difference);
      const read = isDeleted ? undefined : await repository.read(file, compared && !compared.difference.ownInactive ? 'active' : 'current');
      const version = { path: pathOf(file), title: connection.name, id: read?.etag ?? 'deleted', content: read?.content };
      if (compared?.difference.hash === undefined) await this.documents.open(version);
      else await this.documents.compare(version, compared.uri);
    });
  }

  // ---- download ---------------------------------------------------------------------------------------------------

  private async download(scope: Scope | undefined): Promise<void> {
    const target = scope && (await this.access.open(scope.entry));
    if (!target) return;
    await this.access.use(target, async () => {
      const { differences, total, names } = await this.read(target, scope);
      const plan = downloadPlan(differences);
      if (!plan.create.length && !plan.overwrite.length) return info(`${names.join(', ')} has nothing to download from ${target.connection.name}: your files are the same.`);
      await this.fetchPlanned(target, plan, total);
    });
  }

  /** Downloads the files of nodes. */
  private async downloadFiles(nodes: readonly unknown[]): Promise<void> {
    const compared = nodes.filter((node) => node instanceof ComparedNode);
    const single = nodes.find((node) => node instanceof RepositoryFileNode);
    const target = await this.access.open(compared[0]?.comparison.entry ?? single?.entry);
    if (!target) return;
    const { repository, store, connection } = target;
    await this.access.use(target, async () => {
      if (compared.length) return this.fetchPlanned(target, downloadPlan(compared.map(({ difference }) => difference)), compared.length);
      const { file } = single!;
      const place = await this.packages.start(file.package);
      if (!place) return;
      const uri = localUri(place, file);
      await this.access.saveDocuments((document) => document.toString() === uri.toString());
      const { names: _, local } = await localPackages(place, []);
      const state = (await repository.list(file.package)).files.filter(({ name }) => name === file.name);
      const { differences, leftOut } = await compareListed(repository, state, local, store);
      this.tellLeftOut(leftOut);
      const plan = downloadPlan(differences);
      if (plan.create.length || plan.overwrite.length) await this.fetchPlanned(target, plan, 1);
      else if (!leftOut.length) info(state.length ? `${file.name} is the same on ${connection.name}.` : `${fileKey(file)} is not in the repository of ${connection.name} any more.`);
    });
  }

  /** Downloads new files, and those of the others that the user selects. */
  private async fetchPlanned(target: Target, { create, overwrite }: ReturnType<typeof downloadPlan>, total: number): Promise<void> {
    const chosen = overwrite.length
      ? await pickFiles(
          `Overwrite ${count(overwrite)} in the Workspace?`,
          overwrite,
          (entry) => ({ text: overwriteText(entry), picked: entry.status === 'changed-remote' }),
          `Selected files are overwritten, the others stay as they are.${create.length ? ` ${count(create)} of ${total} ${create.length === 1 ? 'is' : 'are'} new` : ''}`,
        )
      : [];
    if (chosen) await this.fetch(target, [...create, ...chosen], []);
  }

  private async update(scope: Scope | undefined): Promise<void> {
    const target = scope && (await this.access.open(scope.entry));
    if (!target) return;
    await this.access.use(target, async () => {
      const { differences, names } = await this.read(target, scope);
      const open = updatePlan(differences);
      if (!open.length) return info(`${names.join(', ')} has no updates on ${target.connection.name}.`);
      const chosen = await pickFiles(`Update from ${target.connection.name}`, open, (entry) => ({ text: updateText(entry), picked: isInRepository(entry) }), 'Selected files are changed in the workspace, the others stay as they are');
      if (chosen) await this.fetch(target, chosen.filter(isInRepository), chosen.filter((entry) => !isInRepository(entry)));
    });
  }

  /** Writes files of the repository into the workspace, and deletes local ones. */
  private async fetch({ connection, repository, store }: Target, files: readonly FileDifference[], gone: readonly FileDifference[]): Promise<void> {
    if (!files.length && !gone.length) return;
    const fetched: Fetched = { written: [], deleted: [], kept: [], notWritten: [] };
    const byFile = new Map(files.map((entry) => [fileKey(entry.file), entry]));
    try {
      if (files.length) {
        await withProgress(`Downloading ${namesOf(files)} from ${connection.name}`, async (signal, report) => {
          for (const version of ['current', 'active'] as const) {
            const wanted = files.filter(({ ownInactive }) => (ownInactive ? 'current' : 'active') === version).map(({ file }) => file);
            await readFiles(repository, wanted, version, async (contents) => {
              for (const { file, read } of contents) {
                if (signal.aborted) return;
                await this.write(byFile.get(fileKey(file))!, read, store, fetched);
              }
              report(`${fetched.written.length} of ${files.length}`);
            }, signal);
          }
          // the last answers can be there already
          signal.throwIfAborted();
        });
      }
      await this.remove(gone, store, fetched);
    } catch (error) {
      if (error instanceof vscode.CancellationError) void vscode.window.showWarningMessage(`SAP HANA: the download was cancelled. ${fetched.written.length} of ${files.length} files are in the workspace.`);
      else if (fetched.written.length) this.log(`XS Classic repository: ${fetched.written.length} of ${files.length} files were downloaded before the error.`);
      throw error;
    } finally {
      this.view.settle(connection, [...fetched.written, ...fetched.deleted].map(({ key }) => key));
    }
    this.tellFetched(connection, files, fetched);
  }

  private tellFetched(connection: Connection, files: readonly FileDifference[], { written, deleted, kept, notWritten }: Fetched): void {
    const done = [
      ...(written.length ? [`${namesOf(written)} ${written.length === 1 ? 'is' : 'are'} downloaded from ${connection.name}.`] : []),
      ...(deleted.length ? [`${namesOf(deleted)} ${deleted.length === 1 ? 'is' : 'are'} deleted in the workspace.`] : []),
    ].join(' ');
    // the repository can lose a file while the user reads the list
    const lost = files.length - written.length - notWritten.length;
    const problems = [...kept, ...(lost > 0 ? [`${lost} ${lost === 1 ? 'file is' : 'files are'} not in the repository any more.`] : [])];
    if (!problems.length) return info(done);
    for (const line of problems) this.log(`Not downloaded: ${line}`);
    void vscode.window.showWarningMessage(`SAP HANA: ${done ? `${done} ` : ''}${listed(problems)}`);
  }

  /** Why the local file has to stay as it is: it is not the one that the user saw in the list. */
  private changedSince({ key, hash, file }: FileDifference, now: Uint8Array | undefined): string | undefined {
    return hasChanges(key) || (now && hashOf(now)) !== hash ? `${file.name} changed in the workspace in the meantime and was kept.` : undefined;
  }

  private async write(entry: FileDifference, { content, etag }: FileContent, store: Target['store'], { written, kept, notWritten }: Fetched): Promise<void> {
    const { file, key } = entry;
    const keep = (reason: string): void => {
      kept.push(reason);
      notWritten.push(entry);
    };
    const uri = vscode.Uri.parse(key);
    const before = await readIfThere(uri);
    const problem = this.changedSince(entry, before);
    if (problem) return keep(problem);
    try {
      await vscode.workspace.fs.writeFile(uri, withLineEnds(content, before));
    } catch (error) {
      return keep(`${file.name} could not be written: ${error instanceof Error ? error.message : String(error)}`);
    }
    store.set(key, etag === undefined ? undefined : { file: fileKey(file), etag, hash: hashOf(content) });
    written.push(entry);
  }

  /** Deletes local files as the Explorer does: into the trash when VS Code uses it. */
  private async remove(files: readonly FileDifference[], store: Target['store'], { deleted, kept }: Fetched): Promise<void> {
    if (!files.length) return;
    const edit = new vscode.WorkspaceEdit();
    const open: FileDifference[] = [];
    for (const entry of files) {
      const uri = vscode.Uri.parse(entry.key);
      const problem = this.changedSince(entry, await readIfThere(uri));
      if (problem) kept.push(problem);
      else {
        open.push(entry);
        edit.deleteFile(uri, { ignoreIfNotExists: true });
      }
    }
    if (!open.length) return;
    if (!(await vscode.workspace.applyEdit(edit))) return void kept.push(`${namesOf(open)} could not be deleted.`);
    for (const { key } of open) store.set(key, undefined);
    deleted.push(...open);
  }
}
