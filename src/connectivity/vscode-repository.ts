/**
 * The commands that check, activate, save, delete and regenerate files in the XS Classic repository
 * (`docs/specs/connectivity/xsc-repository.md` §8).
 */
import * as vscode from 'vscode';
import { xsClassicOf, type Connection } from './connection-settings';
import type { ActivationResult, ChangeChoice, FileState } from './repository';
import { fileKey, packageProblem, type RepositoryFile } from './repository-names';
import type { FileStatus } from './repository-packages';
import {
  activateFiles,
  activateInactive,
  assignedLists,
  changeChoice,
  checkChange,
  checkFiles,
  compareFiles,
  createPackages,
  deleteFile,
  inactiveFiles,
  messageOf,
  needsActivation,
  saveFiles,
  type AssignedLists,
  type ComparedFile,
} from './repository-sync';
import type { Connections, PickedConnection } from './vscode-connections';
import { confirm, info, pickFiles, withProgress, type RepositoryAccess, type Target } from './vscode-repository-access';
import { ComparedNode, type ComparisonView } from './vscode-repository-comparison';
import type { RepositoryDocuments } from './vscode-repository-documents';
import { filesOf, listOf, nameOf, namesOf, pathOf, readLocal, type PackageFinder, type PlacedFile, type WorkspaceFile } from './vscode-repository-files';
import { RepositoryFindings } from './vscode-repository-findings';

type Compared = ComparedFile & PlacedFile;

/** Files that the repository has in another version, which only the user can decide about. */
interface Conflict {
  readonly target: Target;
  readonly files: readonly Compared[];
  /** All files of the command. */
  readonly uris: readonly vscode.Uri[];
}

/** The files of a command, and the connection when the place of the command says it. */
interface Selection {
  readonly uris: readonly vscode.Uri[];
  readonly entry?: PickedConnection;
}

/** What was clicked, and all that is selected: files of the Explorer, or of a comparison, which belong to its connection. */
function selectionOf(clicked: unknown, selected: unknown): Selection {
  const nodes = (Array.isArray(selected) ? selected : [clicked]).filter((node) => node instanceof ComparedNode);
  if (nodes.length) return { uris: nodes.map(({ uri }) => uri), entry: nodes[0].comparison.entry };
  const uris = (Array.isArray(selected) ? selected : [clicked]).filter((uri): uri is vscode.Uri => uri instanceof vscode.Uri);
  const active = vscode.window.activeTextEditor?.document.uri;
  return { uris: uris.length ? uris : active ? [active] : [] };
}

/** The versions that the user saw and wants to replace: the ETags by the key of the local file. */
type Accepted = ReadonlyMap<string, string | undefined>;

type Operation = 'check' | 'activate' | 'save';

const TITLE: Readonly<Record<Operation, string>> = { check: 'Check', activate: 'Activate', save: 'Save Without Activating' };

/** What the comparison found, for a list. */
function stateText({ difference, own, base, recorded }: ComparedFile): string {
  if (difference === 'conflict') return !base ? '$(warning) deleted in the repository' : recorded ? '$(warning) the repository has a newer version' : '$(warning) the repository has another version';
  if (difference === 'new') return 'new';
  return difference === 'changed' ? 'changed' : own === 'live' ? 'saved, not active' : 'active';
}

function conflictText({ file, base, recorded }: ComparedFile, { name }: Connection): string {
  if (!base || base.deleted) return `${file.name} was deleted in the repository of ${name}.`;
  const by = base.activatedBy ? ` It was activated by ${base.activatedBy}.` : '';
  return recorded
    ? `The repository of ${name} has a newer version of ${file.name}.${by}`
    : `The repository of ${name} has another version of ${file.name}, and it is not known which one your file came from.${by}`;
}

export class RepositoryCommands implements vscode.Disposable {
  private readonly findings: RepositoryFindings;
  private readonly connections: Connections;
  private readonly disposables: vscode.Disposable[];
  /** The documents that the user is saving, and those that were saved since the last activation. */
  private readonly saving = new Set<string>();
  private saved: vscode.Uri[] = [];

  constructor(
    private readonly access: RepositoryAccess,
    private readonly packages: PackageFinder,
    private readonly documents: RepositoryDocuments,
    private readonly comparison: ComparisonView,
    private readonly languages: ReadonlySet<string>,
  ) {
    this.connections = access.connections;
    this.findings = new RepositoryFindings(this.packages);
    const command = (name: string, run: (selection: Selection) => Promise<void>): vscode.Disposable =>
      vscode.commands.registerCommand(`hanasql.${name}`, (clicked?: unknown, selected?: unknown) => this.access.report(() => run(selectionOf(clicked, selected))));
    this.disposables = [
      this.findings,
      command('checkInRepository', (files) => this.start('check', files)),
      command('activateInRepository', (files) => this.start('activate', files)),
      command('saveToRepository', (files) => this.start('save', files)),
      command('regenerateInRepository', (files) => this.access.locked(() => this.regenerate(files))),
      command('deleteFromRepository', (files) => this.access.locked(() => this.delete(files))),
      command('activateInactiveFiles', ({ uris }) => this.access.locked(() => this.activateInactive(uris[0]))),
      vscode.workspace.onDidCloseTextDocument(({ uri }) => this.findings.close(uri)),
      vscode.workspace.onWillSaveTextDocument(({ document, reason }) => {
        const key = document.uri.toString();
        if (reason === vscode.TextDocumentSaveReason.Manual && !this.access.isOwnSave(document)) this.saving.add(key);
        else this.saving.delete(key);
      }),
      vscode.workspace.onDidSaveTextDocument((document) => {
        if (this.saving.delete(document.uri.toString())) this.activateOnSave(document);
      }),
    ];
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
  }

  // ---- check, activate, save --------------------------------------------------------------------------------------

  /** Runs an operation. A conflict is shown once the next command can run. */
  private async start(operation: Operation, selection: Selection, accepted?: Accepted, onSave = false): Promise<void> {
    if (!selection.uris.length) throw new Error('open a file, or select one in the Explorer.');
    const conflict = await this.access.locked(() => this.run(operation, selection, accepted, onSave));
    if (!conflict) return;
    const overwrite = await this.askOverwrite(conflict);
    if (overwrite) await this.start(operation, { uris: conflict.uris, entry: conflict.target.entry }, new Map([...(accepted ?? []), ...overwrite]), onSave);
  }

  private async run(operation: Operation, { uris, entry }: Selection, accepted: Accepted | undefined, onSave: boolean): Promise<Conflict | undefined> {
    const { files: found, hasFolder } = await filesOf(uris);
    if (!found.length) throw new Error('the folder has no files for the repository.');
    const keys = new Set(found.map(String));
    await this.access.saveDocuments((uri) => keys.has(uri.toString()));
    const placed = await this.packages.place(found);
    const target = placed && (await this.access.open(entry ?? (await this.connections.xsClassicFor(found))));
    if (!target) return undefined;
    const { connection, repository, store } = target;
    return this.access.use(target, async () => {
      const files = await Promise.all(placed.map(readLocal));
      if (operation === 'check' && !hasFolder) return void (await this.check(target, files));
      const compared = await withProgress(`Comparing ${namesOf(files)} with ${connection.name}`, (signal) => compareFiles(repository, files, store, signal), onSave);
      const open = compared.filter(operation === 'save' ? ({ difference }) => difference !== 'same' : needsActivation);
      if (!open.length) {
        this.findings.clear(files);
        const same = files.length === 1 ? 'is' : 'are';
        if (onSave) vscode.window.setStatusBarMessage(`$(check) ${namesOf(files)} ${same} active already`, 5000);
        else info(`${namesOf(files)} ${same} ${operation === 'save' ? 'the same in the repository of' : 'active already on'} ${connection.name}.`);
        return undefined;
      }
      const chosen = hasFolder ? await pickFiles(`${TITLE[operation]} on ${connection.name}`, open, (file) => ({ text: stateText(file), picked: file.difference !== 'conflict' })) : open;
      if (!chosen?.length) return undefined;
      if (operation === 'check') return void (await this.check(target, chosen));
      const conflicts = chosen.filter(({ difference, key, base }) => difference === 'conflict' && !(accepted?.has(key) && accepted.get(key) === base?.etag));
      if (conflicts.length) return { target, files: conflicts, uris: chosen.map(({ uri }) => uri) };
      if (!(await this.confirmProductive(connection, `${TITLE[operation]}: ${namesOf(chosen)}`, chosen))) return undefined;
      if (operation === 'save') {
        await withProgress(`Saving ${namesOf(chosen)} on ${connection.name}`, (signal) => saveFiles(repository, chosen, store, signal));
        this.changed(connection, chosen, 'inactive');
        info(`${namesOf(chosen)} ${chosen.length === 1 ? 'is' : 'are'} saved on ${connection.name} for you alone, and not active.`);
        return undefined;
      }
      await this.activate(target, chosen, onSave);
      return undefined;
    });
  }

  private async check(target: Target, files: readonly WorkspaceFile[]): Promise<void> {
    const { connection, repository, user } = target;
    const missing: RepositoryFile[] = [];
    for (const name of new Set(files.map(({ file }) => file.package))) if (!(await repository.hasPackage(name))) missing.push({ package: name, name: '' });
    if (missing.length) {
      const names = missing.map((file) => file.package).join(', ');
      const detail = 'A check needs the package of the file. It stays in the repository after the check.';
      if (!(await confirm(`Create the package ${names} on ${connection.name}?`, detail, 'Create Package'))) return;
      if (!(await this.confirmProductive(connection, `Create the package ${names}`, []))) return;
      await createPackages(repository, missing);
    }
    const result = await withProgress(`Checking ${namesOf(files)} on ${connection.name}`, async (signal) =>
      checkFiles(repository, files, { change: await checkChange(repository, files.map(({ file }) => file), user, signal), signal }),
    );
    await this.showResult(result, files, `${namesOf(files)} can be activated on ${connection.name}. Nothing was changed.`, `The check on ${connection.name} found`);
  }

  private async activate(target: Target, files: readonly Compared[], onSave: boolean): Promise<void> {
    const { connection, repository, store } = target;
    const result = await this.withChange(target, files, `Activating ${namesOf(files)} on ${connection.name}`, (options) => activateFiles(repository, files, store, options), onSave);
    if (result?.ok) this.changed(connection, files);
    if (result) await this.showResult(result, files, `${namesOf(files)} ${files.length === 1 ? 'is' : 'are'} active on ${connection.name}.`, `Nothing was activated on ${connection.name}:`, onSave);
  }

  /** Runs an activation with the change lists that the user chooses, when the system has them; `undefined` when the user cancels. */
  private async withChange(
    target: Target,
    files: readonly { readonly file: RepositoryFile }[],
    title: string,
    run: (options: { readonly change?: ChangeChoice; readonly signal: AbortSignal }) => Promise<ActivationResult>,
    quiet = false,
  ): Promise<ActivationResult | undefined> {
    const assigned = await assignedLists(target.repository, files.map(({ file }) => file));
    try {
      const change = assigned && (await this.chooseChange(target, files, assigned));
      if (assigned && !change) return undefined;
      return await withProgress(title, (signal) => run({ change, signal }), quiet);
    } catch (error) {
      if (error instanceof vscode.CancellationError) {
        void vscode.window.showWarningMessage(`SAP HANA: you stopped waiting for ${target.connection.name}. The repository may have finished the activation.`);
      }
      throw error;
    }
  }

  private async chooseChange({ connection, repository, user }: Target, files: readonly { readonly file: RepositoryFile }[], assigned: AssignedLists): Promise<ChangeChoice | undefined> {
    const foreign = [...assigned].filter(([, { own }]) => !own);
    if (foreign.length) {
      const detail = foreign.map(([file, { id }]) => `${file}: ${id}`).join('\n');
      if (!(await confirm('Activate with the change list of another user?', `These files are in a change list that you do not contribute to:\n${detail}`, 'Activate'))) return undefined;
    }
    const open = files.filter(({ file }) => !assigned.has(fileKey(file)));
    if (!open.length) return changeChoice(assigned, undefined);
    const released = { label: '$(check) New change list, released at once', description: 'The change can be transported right after the activation' };
    const create = { label: '$(add) New open change list…' };
    const lists = (await repository.openChangeLists(user)).map(({ id, description }) => ({ label: description || id, description: description ? id : '', id }));
    const picked = await vscode.window.showQuickPick<vscode.QuickPickItem & { readonly id?: string }>([...lists, create, ...(assigned.size ? [] : [released])], {
      title: `SAP HANA: Change List on ${connection.name} for ${namesOf(open)}`,
      placeHolder: assigned.size ? 'Files that are in an open change list stay in it' : 'The system tracks changes',
      matchOnDescription: true,
      ignoreFocusOut: true,
    });
    if (!picked) return undefined;
    if (picked === released) return {};
    if (picked !== create) return changeChoice(assigned, picked.id);
    const description = await vscode.window.showInputBox({
      title: `SAP HANA: New Change List on ${connection.name}`,
      prompt: 'Description of the change',
      ignoreFocusOut: true,
      validateInput: (typed) => (typed.trim() ? undefined : 'Enter a description.'),
    });
    return description === undefined ? undefined : changeChoice(assigned, await repository.createChangeList(description.trim()));
  }

  private async confirmProductive({ name, role }: Connection, what: string, files: readonly { readonly file: RepositoryFile }[]): Promise<boolean> {
    return role !== 'productive' || confirm(`${what} on the productive system ${name}?`, listOf(files), 'Continue');
  }

  /** Shows the result of a request in the Problems view, and says it in a message. */
  private async showResult({ ok, findings }: ActivationResult, files: readonly PlacedFile[], success: string, failure: string, onSave = false): Promise<void> {
    await this.findings.show(files, findings);
    if (ok && !findings.length) {
      if (onSave) vscode.window.setStatusBarMessage(`$(check) ${success}`, 5000);
      else info(success);
      return;
    }
    const button = 'Show Problems';
    const reason = findings.length === 1 ? messageOf(findings[0]) : `${findings.length || 'unknown'} ${ok ? 'warnings' : 'errors'}.`;
    const text = ok ? `SAP HANA: ${success} The repository has warnings.` : `SAP HANA: ${failure} ${reason}`;
    // not awaited: the next command can run
    void (ok ? vscode.window.showWarningMessage(text, button) : vscode.window.showErrorMessage(text, button)).then((picked) => {
      if (picked === button) void vscode.commands.executeCommand('workbench.actions.view.problems');
    });
  }

  // ---- conflicts --------------------------------------------------------------------------------------------------

  /** Lets the user compare the versions. Gives those that may be overwritten; `undefined` to change nothing. */
  private async askOverwrite({ target, files }: Conflict): Promise<Accepted | undefined> {
    const { connection } = target;
    const text = files.length === 1 ? conflictText(files[0], connection) : `The repository of ${connection.name} has other versions of ${files.length} files: ${files.map(({ file }) => file.name).join(', ')}.`;
    for (;;) {
      const picked = await vscode.window.showWarningMessage(`SAP HANA: ${text} Nothing was changed.`, 'Compare', 'Overwrite');
      if (picked === 'Overwrite') return new Map(files.map(({ key, base }) => [key, base?.etag]));
      if (picked !== 'Compare') return undefined;
      const file = files.length === 1 ? files[0] : (await vscode.window.showQuickPick(files.map((entry) => ({ label: entry.file.name, description: stateText(entry), entry })), { title: 'SAP HANA: Compare with the Repository' }))?.entry;
      if (file) await this.show(target, file);
    }
  }

  private async show({ connection, repository }: Target, { uri, file, base, own }: Compared): Promise<void> {
    const content = !base || base.deleted ? undefined : (await repository.read(file, own === 'live' ? 'current' : 'active')).content;
    await this.documents.compare({ path: pathOf(file), title: connection.name, id: base?.etag ?? 'deleted', content }, uri);
  }

  /** Tells the views that a command changed files in the repository. */
  private changed(connection: Connection, files: readonly { readonly key: string }[], status?: FileStatus): void {
    this.comparison.settle(connection, files.map(({ key }) => key), status);
    this.access.tellChange(connection);
  }

  // ---- activate on save -------------------------------------------------------------------------------------------

  /** Activates a document that the user saved, together with others that are saved at the same time. */
  private activateOnSave({ uri, languageId }: vscode.TextDocument): void {
    const connection = this.connections.activeFor(uri)?.connection;
    const access = connection && xsClassicOf(connection);
    if (!access || !connection.xsClassic?.activateOnSave || this.access.isPaused(connection)) return;
    void this.access.recordsOf(access.url).then((store) => {
      if (!this.languages.has(languageId) && !store.get(uri.toString())) return;
      this.saved.push(uri);
      if (this.saved.length === 1) setTimeout(() => void this.access.report(() => this.activateSaved()), 50);
    });
  }

  private async activateSaved(): Promise<void> {
    const byConnection = new Map<string, vscode.Uri[]>();
    const saved = this.saved;
    this.saved = [];
    for (const uri of saved) {
      const connection = this.connections.activeFor(uri)?.connection;
      // a file without a package is no reason for a message at every save
      const placed = connection && (await this.packages.place([uri], false).catch(() => undefined));
      if (!placed) vscode.window.setStatusBarMessage(`$(warning) ${nameOf(uri)} was not activated: its package is not known. Run SAP HANA Repository: Activate.`, 5000);
      else byConnection.set(connection.name, [...(byConnection.get(connection.name) ?? []), uri]);
    }
    for (const uris of byConnection.values()) await this.start('activate', { uris }, undefined, true);
  }

  // ---- other commands ---------------------------------------------------------------------------------------------

  private async regenerate({ uris, entry }: Selection): Promise<void> {
    const { files: found, hasFolder } = await filesOf(uris);
    if (!found.length) throw new Error('open a file, or select one in the Explorer.');
    const placed = await this.packages.place(found);
    const target = placed && (await this.access.open(entry ?? (await this.connections.xsClassicFor(found))));
    if (!target) return;
    const { connection, repository } = target;
    await this.access.use(target, async () => {
      const files = hasFolder ? await pickFiles(`Regenerate on ${connection.name}`, placed, () => ({ text: '', picked: true })) : placed;
      if (!files?.length || !(await this.confirmProductive(connection, `Regenerate: ${namesOf(files)}`, files))) return;
      const result = await withProgress(`Regenerating ${namesOf(files)} on ${connection.name}`, (signal) => repository.regenerate(files.map(({ file }) => file), signal));
      await this.showResult(result, files, `The active version of ${namesOf(files)} was generated again on ${connection.name}.`, `${namesOf(files)} could not be generated again on ${connection.name}:`);
    });
  }

  private async delete({ uris, entry }: Selection): Promise<void> {
    if (uris.length !== 1) throw new Error('select one file.');
    const placed = await this.packages.place(uris);
    const target = placed && (await this.access.open(entry ?? (await this.connections.xsClassicFor(uris))));
    if (!target) return;
    const { connection, repository, store } = target;
    await this.access.use(target, async () => {
      const [compared] = await compareFiles(repository, [await readLocal(placed[0])], store);
      const { file, base, active, difference } = compared;
      if (!base) return info(`${fileKey(file)} is not in the repository of ${connection.name}.`);
      const detail = [
        ...(connection.role === 'productive' ? [`${connection.name} is a productive system.`] : []),
        active ? 'It is deleted for all users, with the object that it defines. A table loses its data.' : 'Only you have it: it was never activated.',
        ...(difference === 'conflict' && !base.deleted ? ['The repository has another version than your file.'] : []),
        'Your local file stays.',
      ].join(' ');
      if (!(await confirm(`Delete ${fileKey(file)} from the repository of ${connection.name}?`, detail, 'Delete'))) return;
      const done = `${file.name} is deleted in the repository of ${connection.name}. Your local file is still there.`;
      const title = `Deleting ${file.name} on ${connection.name}`;
      const result = active
        ? await this.withChange(target, [compared], title, (options) => deleteFile(repository, compared, store, options))
        : await deleteFile(repository, compared, store);
      if (result?.ok) this.changed(connection, [compared], 'local');
      if (result) await this.showResult(result, [compared], done, `${file.name} was not deleted on ${connection.name}:`);
    });
  }

  /** Activates what the user saved without activating, in a package and below it. */
  private async activateInactive(uri: vscode.Uri | undefined): Promise<void> {
    const isFolder = uri && (await filesOf([uri])).hasFolder;
    const folder = uri ? (isFolder ? uri : vscode.Uri.joinPath(uri, '..')) : vscode.workspace.workspaceFolders?.[0]?.uri;
    const known = folder ? await this.packages.packageOf(folder) : '';
    const name = await vscode.window.showInputBox({
      title: 'SAP HANA: Activate Inactive Files',
      prompt: 'Package. The packages below it are searched as well',
      value: known,
      validateInput: (typed) => (typed.trim() ? packageProblem(typed.trim()) : 'Enter the name of a package.'),
    });
    if (name === undefined) return;
    const target = await this.access.open(await this.connections.xsClassicFor(uri && !isFolder ? [uri] : folder ? [folder] : []));
    if (!target) return;
    const { connection, repository, store } = target;
    await this.access.use(target, async () => {
      const inactive = await withProgress(`Searching ${name.trim()} on ${connection.name}`, (signal) => inactiveFiles(repository, name.trim(), signal));
      if (!inactive.length) return info(`you have no inactive files in ${name.trim()} on ${connection.name}.`);
      const entries: { readonly file: RepositoryFile & FileState }[] = inactive.map((file) => ({ file }));
      const chosen = await pickFiles(`Activate on ${connection.name}`, entries, ({ file }) => ({ text: file.deleted ? 'deleted' : 'saved, not active', picked: true }));
      if (!chosen?.length || !(await this.confirmProductive(connection, `Activate: ${namesOf(chosen)}`, chosen))) return;
      const locals: PlacedFile[] = [];
      for (const { file } of chosen) {
        const local = await this.packages.localOf(file);
        if (local) locals.push({ uri: local, file });
      }
      const followed = locals.map((local) => ({ ...local, key: local.uri.toString() }));
      const result = await this.withChange(target, chosen, `Activating ${namesOf(chosen)} on ${connection.name}`, (options) =>
        activateInactive(repository, chosen.map(({ file }) => file), followed, store, options),
      );
      if (!result) return;
      if (result.ok) this.changed(connection, followed);
      const [verb, failure] = [chosen.length === 1 ? 'is' : 'are', `Nothing was activated on ${connection.name}:`];
      if (locals.length) return this.showResult(result, locals, `${namesOf(chosen)} ${verb} active on ${connection.name}.`, failure);
      // no local file to show the errors in
      if (result.ok) return info(`${namesOf(chosen)} ${verb} active on ${connection.name}.`);
      throw new Error(`${failure} ${result.findings.map((finding) => `${finding.file ? `${fileKey(finding.file)}: ` : ''}${messageOf(finding)}`).join(' ')}`);
    });
  }
}
