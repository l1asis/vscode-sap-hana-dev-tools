/** The commands that compare packages of the XS Classic repository with the workspace, and download them (`docs/specs/connectivity/xsc-repository.md` §9). */
import * as vscode from 'vscode';
import { credentialKey, type Connection } from './connection-settings';
import type { FileContent, FileVersion, VersionChoice } from './repository';
import { fileKey, packageProblem, type RepositoryFile } from './repository-names';
import { comparePackages, differenceOf, downloadPlan, isInRepository, localSystem, placeable, updatePlan, withLineEnds, withoutNested, type FileDifference, type PackageComparison } from './repository-packages';
import { compareFiles, conflictText, orMissing, readFiles, type ComparedFile } from './repository-sync';
import { hashOf } from './version-store';
import type { PickedConnection } from './vscode-connections';
import type { PendingDownload, Wanted } from './vscode-pending-download';
import { info, pickFiles, withProgress, type RepositoryAccess, type Target } from './vscode-repository-access';
import { ComparedNode, noteOf, type Comparison, type ComparisonView } from './vscode-repository-comparison';
import type { RepositoryDocuments, ShownFile } from './vscode-repository-documents';
import { localPackages, localUri, namesOf, packageFolder, pathOf, readIfThere, shown, type PackageFinder, type PackagePlace } from './vscode-repository-files';
import { PackageNode, RepositoryFileNode, type RepositoryTree } from './vscode-repository-tree';

/** What a command compares: packages, or all that have a folder for an empty name. */
interface Scope {
  readonly entry: PickedConnection;
  readonly place: PackagePlace;
  readonly names: readonly string[];
  /** Single files besides the packages. */
  readonly files?: readonly RepositoryFile[];
}

/** The package at the top with the content that SAP delivers. */
const DELIVERED = 'sap';

/** What became of the files of a download. */
interface Fetched {
  readonly written: FileDifference[];
  readonly deleted: FileDifference[];
  /** The local files that were not touched, with the reason. */
  readonly kept: string[];
  /** Those of them that were to be written. */
  readonly notWritten: FileDifference[];
}

/** A local file that was opened and is not the same as in the repository. */
interface OpenedFile {
  readonly target: Target;
  readonly compared: ComparedFile & { readonly uri: vscode.Uri };
}

const dateOf = (time: number): string => new Date(time).toLocaleString();
const count = (files: readonly unknown[]): string => `${files.length} ${files.length === 1 ? 'file' : 'files'}`;
const listed = (texts: readonly string[], most = 3): string => [...texts.slice(0, most), ...(texts.length > most ? [`and ${texts.length - most} more`] : [])].join(' ');

const are = (names: readonly unknown[]): string => (names.length === 1 ? 'is' : 'are');

/** Names packages and single files in a message. */
function textOf(names: readonly string[], files: readonly RepositoryFile[] = []): string {
  const packages = names.length > 3 ? `${names.length} packages` : names.join(', ');
  return [packages, files.length ? namesOf(files.map((file) => ({ file }))) : ''].filter(Boolean).join(' and ');
}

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

async function askPackage(title: string, value = ''): Promise<string | undefined> {
  const typed = await vscode.window.showInputBox({
    title: `SAP HANA: ${title}`,
    prompt: 'Package. The packages below it are included',
    value,
    ignoreFocusOut: true,
    validateInput: (text) => (text.trim() ? packageProblem(text.trim()) : 'Enter the name of a package.'),
  });
  return typed?.trim();
}

/** Opens a local file in place of a read-only preview of it, which VS Code would keep as another tab with the same name. */
async function openInPlace(uri: vscode.Uri, file: RepositoryFile): Promise<void> {
  const shownIn = (): vscode.Tab[] =>
    vscode.window.tabGroups.all.flatMap(({ tabs }) => tabs).filter(({ input }) => input instanceof vscode.TabInputText && input.uri.scheme === 'hanasql-repository' && input.uri.path === `/${pathOf(file)}`);
  const keyOf = ({ input }: vscode.Tab): string => (input as vscode.TabInputText).uri.toString();
  const previews = new Set(shownIn().filter(({ isPreview }) => isPreview).map(keyOf));
  await vscode.commands.executeCommand('vscode.open', uri);
  const left = shownIn().filter((tab) => previews.has(keyOf(tab)));
  if (left.length) await vscode.window.tabGroups.close(left, true);
}

export class PackageCommands implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[];

  constructor(
    private readonly access: RepositoryAccess,
    private readonly packages: PackageFinder,
    private readonly documents: RepositoryDocuments,
    private readonly tree: RepositoryTree,
    private readonly view: ComparisonView,
    private readonly pending: PendingDownload,
    private readonly log: (line: string) => void,
  ) {
    const command = (name: string, run: (clicked: unknown, selected: unknown) => Promise<void>): vscode.Disposable =>
      vscode.commands.registerCommand(`hanasql.${name}`, (clicked?: unknown, selected?: unknown) => this.access.report(() => run(clicked, selected)));
    this.disposables = [
      command('compareWithRepository', (clicked) => this.compare(clicked)),
      command('downloadPackage', (clicked, selected) => this.access.locked(() => this.downloadPackage(clicked, selected))),
      command('downloadPackages', (clicked) => this.access.locked(() => this.choosePackages(clicked))),
      command('updateFromRepository', (clicked) => this.access.locked(async () => this.update(await this.scopeOf(clicked, 'Update from Repository')))),
      command('updateComparison', () => this.access.locked(() => this.update(this.view.comparison))),
      command('refreshComparison', () => this.access.locked(() => this.showDifferences(this.view.comparison))),
      command('closeComparison', () => this.view.show(undefined)),
      command('downloadRepositoryFiles', (clicked, selected) => this.access.locked(() => this.downloadFiles(Array.isArray(selected) ? selected : [clicked]))),
      command('openRepositoryFile', (node) => this.open(node)),
      command('editRepositoryFile', (clicked) => this.edit(this.shownFile(clicked))),
      command('refreshRepository', async (node) => {
        if (node instanceof PackageNode) this.tree.refresh(node.entry.connection, node.name);
      }),
      // nothing works with a connection that is gone, or leads to another address now
      this.access.connections.onDidChange(() => {
        const { comparison } = this.view;
        if (comparison && !this.isKnown(comparison.entry.connection)) void this.view.show(undefined);
      }),
    ];
    void this.access.report(() => this.continueDownload());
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
    const name = await askPackage(title, active ? await this.packages.packageOf(vscode.Uri.joinPath(active, '..')) : '');
    if (name === undefined) return undefined;
    const place = await this.packages.start(name);
    const entry = place && (await this.access.connections.xsClassicFor([packageFolder(place, name)]));
    return entry && { entry, place, names: [name] };
  }

  /** Compares the packages. Unsaved changes in them are saved first. `notes`: what the comparison does not have. */
  private async read(target: Target, { place, names: wanted, files = [] }: Scope): Promise<Comparison & { readonly notes: readonly string[] }> {
    const { connection, repository, store } = target;
    const folders = wanted.map((name) => `${packageFolder(place, name).toString()}/`);
    const single = new Set(files.map((file) => localUri(place, file).toString()));
    await this.access.saveDocuments((uri) => single.has(uri.toString()) || folders.some((folder) => uri.toString().startsWith(folder)));
    const { names, local } = await localPackages(place, wanted);
    if (!names.length && !files.length) throw new Error(`${shown(packageFolder(place, ''))} has no packages.`);
    const { differences, total, ...found } = await withProgress(`Comparing ${textOf(names, files)} with ${connection.name}`, (signal) => comparePackages(repository, names, local, store, signal, files));
    const notes = this.notesOf(connection, found);
    if (!total && !found.leftOut.length && notes.length) throw new Error(notes.join(' '));
    return { entry: target.entry, place, names, total, differences, notes };
  }

  /** Says what a comparison does not have, and writes all of it to the output channel. */
  private notesOf({ name }: Connection, { missing, unreadable, gone, leftOut }: Pick<PackageComparison, 'missing' | 'unreadable' | 'gone' | 'leftOut'>): string[] {
    const short = (texts: readonly string[]): string => (texts.length > 3 ? `${texts.slice(0, 3).join(', ')} and ${texts.length - 3} more` : texts.join(', '));
    const them = missing.length === 1 ? 'it' : 'them';
    const outside = leftOut.map(({ file, reason }) => `${fileKey(file)}: ${reason}`);
    const lost = gone.map(fileKey);
    for (const line of [...missing.map((entry) => `${entry}: not in the repository, or not readable`), ...unreadable.map((entry) => `the files directly in ${entry}: not readable`), ...lost.map((entry) => `${entry}: not in the repository`), ...outside]) this.log(`Left out: ${line}`);
    return [
      ...(missing.length ? [`${short(missing)} ${are(missing)} not in the repository of ${name}, or you may not read ${them}.`] : []),
      ...(unreadable.length ? [`You may not read ${short(unreadable)}: only packages below ${unreadable.length === 1 ? 'it' : 'them'} are included.`] : []),
      ...(lost.length ? [`${short(lost)} ${are(lost)} not in the repository of ${name} any more.`] : []),
      ...(outside.length ? [`${count(leftOut)} of the repository cannot be on this computer. ${listed(outside)}`] : []),
    ];
  }

  private warn(notes: readonly string[]): void {
    if (notes.length) void vscode.window.showWarningMessage(`SAP HANA: ${notes.join(' ')}`);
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
      const { notes, ...comparison } = await this.read(target, scope);
      const { differences, total, names } = comparison;
      this.warn(notes);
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
      if (compared?.difference.hash === undefined) await this.documents.open(version, { entry: target.entry, file });
      else await this.documents.compare(version, compared.uri);
    });
  }

  // ---- edit -------------------------------------------------------------------------------------------------------

  /** The file of a node, or the one that a read-only editor shows. */
  private shownFile(clicked: unknown): ShownFile {
    if (clicked instanceof RepositoryFileNode) return clicked;
    const uri = clicked instanceof vscode.Uri ? clicked : vscode.window.activeTextEditor?.document.uri;
    const found = uri && this.documents.fileOf(uri);
    if (!found) throw new Error('open the file under Packages in the SAP HANA view again, then run the command.');
    return found;
  }

  /** Opens the local file of a file in the repository. It is downloaded when there is none, and never written otherwise. */
  private async edit({ entry, file }: ShownFile): Promise<void> {
    if (!vscode.workspace.workspaceFolders?.length) return this.pending.openFolderFor({ entry, names: [], files: [file], edit: true });
    const opened = await this.access.locked(() => this.openLocal(entry, file));
    // the next command can run while the message is there
    if (opened) await this.tellDifference(opened);
  }

  /** Opens the local file, and gives it when the repository has something else. */
  private async openLocal(entry: PickedConnection, file: RepositoryFile): Promise<OpenedFile | undefined> {
    // an answer of a server: no path is made of a name before this
    const [leftOut] = placeable([file], localSystem(), () => false).leftOut;
    if (leftOut) throw new Error(`${fileKey(file)} cannot be on this computer. ${leftOut.reason}`);
    const place = await this.packages.start(file.package, file.name);
    if (!place) return undefined;
    const uri = localUri(place, file);
    const content = await readIfThere(uri);
    if (!content && !hasChanges(uri.toString())) {
      await this.download({ entry, place, names: [], files: [file] });
      if (await readIfThere(uri)) await openInPlace(uri, file);
      return undefined;
    }
    // before the login, which can fail
    await openInPlace(uri, file);
    const target = content && (await this.access.open(entry));
    if (!target) return undefined;
    return this.access.use(target, async () => {
      const { connection, repository, store } = target;
      const [compared] = await withProgress(`Comparing ${file.name} with ${connection.name}`, (signal) => compareFiles(repository, [{ uri, file, key: uri.toString(), content }], store, signal), true);
      const difference = differenceOf(compared);
      return difference && difference.status !== 'inactive' ? { target, compared } : undefined;
    });
  }

  /** Says how a file that was opened differs from the repository, and shows the difference when the user wants it. */
  private async tellDifference({ target, compared }: OpenedFile): Promise<void> {
    const { file, difference, base } = compared;
    const { name } = target.connection;
    if (difference === 'new') return info(`${fileKey(file)} is not in the repository of ${name} any more.`);
    if (!base || base.deleted) return this.warn([conflictText(compared, name)]);
    const button = 'Compare';
    const picked = difference === 'changed'
      ? await vscode.window.showInformationMessage(`SAP HANA: ${file.name} has changes that are not in the repository of ${name}.`, button)
      : await vscode.window.showWarningMessage(`SAP HANA: ${conflictText(compared, name)} Your file was opened as it is.`, button);
    if (picked === button) await this.access.use(target, () => this.documents.compareBase(target, compared));
  }

  // ---- download ---------------------------------------------------------------------------------------------------

  private async downloadPackage(clicked: unknown, selected: unknown): Promise<void> {
    if (clicked instanceof PackageNode && !clicked.name) return this.choosePackages(clicked);
    if (clicked instanceof PackageNode) return this.downloadNodes(Array.isArray(selected) ? selected : [clicked]);
    if (clicked instanceof vscode.Uri || vscode.workspace.workspaceFolders?.length) return this.download(await this.scopeOf(clicked, 'Download Package'));
    const name = await askPackage('Download Package');
    const entry = name && (await this.access.connections.xsClassicFor([]));
    if (entry) await this.pending.openFolderFor({ entry, names: [name], files: [] });
  }

  /** Lets the user choose among the packages at the top of the repository, and downloads them. */
  private async choosePackages(clicked: unknown): Promise<void> {
    const hasFolder = Boolean(vscode.workspace.workspaceFolders?.length);
    let entry = clicked instanceof PackageNode ? clicked.entry : undefined;
    let place: PackagePlace | undefined;
    if (!entry && hasFolder) {
      place = await this.packages.start('a.b', 'the Packages');
      if (!place) return;
    }
    entry ??= await this.access.connections.xsClassicFor(place ? [packageFolder(place, '')] : []);
    const target = await this.access.open(entry);
    if (!target) return;
    const { connection, repository } = target;
    const { packages } = await this.access.use(target, async () => withProgress(`Reading the packages of ${connection.name}`, (signal) => repository.list('', 1, signal), true));
    // names of a server: no folder is made of one that breaks the rules
    const names = packages.filter((name) => !packageProblem(name)).sort((a, b) => (a < b ? -1 : 1));
    if (!names.length) return info(`the repository of ${connection.name} has no packages.`);
    const items = names.map((label) => ({ label, picked: label !== DELIVERED, description: label === DELIVERED ? 'the content that SAP delivers' : '' }));
    const chosen = await vscode.window.showQuickPick(items, {
      title: `SAP HANA: Download Packages from ${connection.name}`,
      placeHolder: 'The packages below the selected ones are included',
      canPickMany: true,
      matchOnDescription: true,
      ignoreFocusOut: true,
    });
    if (chosen?.length) await this.downloadWanted({ entry: target.entry, names: chosen.map(({ label }) => label), files: [] }, place);
  }

  /** Downloads the selected packages and files of the repository. */
  private async downloadNodes(nodes: readonly unknown[]): Promise<void> {
    const packages = nodes.filter((node) => node instanceof PackageNode).filter(({ name }) => name);
    const files = nodes.filter((node) => node instanceof RepositoryFileNode).filter(({ state }) => !state.deleted);
    const [first, ...others] = [...packages, ...files];
    if (!first) return;
    const key = credentialKey(first.entry.connection);
    if (others.some(({ entry }) => credentialKey(entry.connection) !== key)) throw new Error('the selection has packages of several connections. Download those of one connection at a time.');
    await this.downloadWanted({ entry: first.entry, ...withoutNested(packages.map(({ name }) => name), files.map(({ file }) => file)) });
  }

  /** Downloads into the folder of the packages. Without an open folder, the user chooses one. */
  private async downloadWanted({ entry, names, files }: Wanted, known?: PackagePlace): Promise<void> {
    if (!vscode.workspace.workspaceFolders?.length) return this.pending.openFolderFor({ entry, names, files });
    const place = known ?? (await this.packages.start(names[0] ?? files[0].package, textOf(names, files)));
    if (place) await this.download({ entry, place, names, files });
  }

  /** Goes on with the download for which VS Code opened a folder of this window. */
  private async continueDownload(): Promise<void> {
    const wanted = await this.pending.take(this.access.connections.entries());
    if (wanted?.edit) await this.edit({ entry: wanted.entry, file: wanted.files[0] });
    else if (wanted) await this.access.locked(() => this.downloadWanted(wanted));
  }

  private async download(scope: Scope | undefined): Promise<void> {
    const target = scope && (await this.access.open(scope.entry));
    if (!target) return;
    await this.access.use(target, async () => {
      const { differences, total, names, notes } = await this.read(target, scope);
      const plan = downloadPlan(differences);
      if (plan.create.length || plan.overwrite.length) return this.fetchPlanned(target, plan, total, notes);
      const text = `there is nothing to download for ${textOf(names, scope.files)}: your files are the same as on ${target.connection.name}.`;
      if (notes.length) this.warn([text, ...notes]);
      else info(text);
    });
  }

  /** Downloads the files of nodes, which are packages too in the view of the connections. */
  private async downloadFiles(nodes: readonly unknown[]): Promise<void> {
    const compared = nodes.filter((node) => node instanceof ComparedNode);
    if (!compared.length) return this.downloadNodes(nodes);
    const target = await this.access.open(compared[0].comparison.entry);
    if (target) await this.access.use(target, () => this.fetchPlanned(target, downloadPlan(compared.map(({ difference }) => difference)), compared.length));
  }

  /** Downloads new files, and those of the others that the user selects. */
  private async fetchPlanned(target: Target, { create, overwrite }: ReturnType<typeof downloadPlan>, total: number, notes: readonly string[] = []): Promise<void> {
    const chosen = overwrite.length
      ? await pickFiles(
          `Overwrite ${count(overwrite)} in the Workspace?`,
          overwrite,
          (entry) => ({ text: overwriteText(entry), picked: entry.status === 'changed-remote' }),
          `Selected files are overwritten, the others stay as they are.${create.length ? ` ${count(create)} of ${total} ${create.length === 1 ? 'is' : 'are'} new` : ''}`,
        )
      : [];
    if (chosen) await this.fetch(target, [...create, ...chosen], [], notes);
  }

  private async update(scope: Scope | undefined): Promise<void> {
    const target = scope && (await this.access.open(scope.entry));
    if (!target) return;
    await this.access.use(target, async () => {
      const { differences, names, notes } = await this.read(target, scope);
      this.warn(notes);
      const open = updatePlan(differences);
      if (!open.length) return info(`${names.join(', ')} has no updates on ${target.connection.name}.`);
      const chosen = await pickFiles(`Update from ${target.connection.name}`, open, (entry) => ({ text: updateText(entry), picked: isInRepository(entry) }), 'Selected files are changed in the workspace, the others stay as they are');
      if (chosen) await this.fetch(target, chosen.filter(isInRepository), chosen.filter((entry) => !isInRepository(entry)));
    });
  }

  /** Writes files of the repository into the workspace, and deletes local ones. */
  private async fetch({ connection, repository, store }: Target, files: readonly FileDifference[], gone: readonly FileDifference[], notes: readonly string[] = []): Promise<void> {
    if (!files.length && !gone.length) return this.warn(notes);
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
    this.tellFetched(connection, files, fetched, notes);
  }

  private tellFetched(connection: Connection, files: readonly FileDifference[], { written, deleted, kept, notWritten }: Fetched, notes: readonly string[]): void {
    const done = [
      ...(written.length ? [`${namesOf(written)} ${written.length === 1 ? 'is' : 'are'} downloaded from ${connection.name}.`] : []),
      ...(deleted.length ? [`${namesOf(deleted)} ${deleted.length === 1 ? 'is' : 'are'} deleted in the workspace.`] : []),
    ].join(' ');
    // the repository can lose a file while the user reads the list
    const lost = files.length - written.length - notWritten.length;
    const problems = [...kept, ...(lost > 0 ? [`${lost} ${lost === 1 ? 'file is' : 'files are'} not in the repository any more.`] : [])];
    if (!problems.length && !notes.length) return info(done);
    for (const line of problems) this.log(`Not downloaded: ${line}`);
    this.warn([...(done ? [done] : []), ...notes, ...(problems.length ? [listed(problems)] : [])]);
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
