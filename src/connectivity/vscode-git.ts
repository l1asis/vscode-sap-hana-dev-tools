/**
 * The commands for the changed files of a Git repository, the check before a commit, and the message after a branch switch
 * or pull (`docs/specs/connectivity/git-changes.md`).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { addHook, CommitCheck, HOOK_LINES, removeHook, type CheckAnswer } from './commit-check';
import { hdiOf, xsClassicOf, type Connection } from './connection-settings';
import { GitTree, type GitChange } from './git';
import { inStepAt, moveTo, type SeenState } from './git-state';
import { fileCount, type FileChange } from './vscode-changes';
import { gitApi, type GitApi, type GitRepository } from './vscode-git-api';
import { changesOf, targetName, type ChangeTarget, type ChangeTargets } from './vscode-git-files';
import type { HdiCommands } from './vscode-hdi';
import type { RepositoryCommands } from './vscode-repository';
import { info, type RepositoryAccess } from './vscode-repository-access';

/** The state of each repository in the state of the workspace, by its root. */
const STATES = 'hanasql.gitStates';
const ASK = 'git.askAfterSwitch';
const AFTER_COMMIT = 'deployCommittedFiles';
/** How long `HEAD` has to stay where it is. */
const QUIET_MS = 1000;

/** What stops a commit, and what the user can do about it. */
const HOW_TO_SKIP = 'To commit anyway, run git commit --no-verify.';

const messageOf = (error: unknown): string => (error instanceof vscode.CancellationError ? 'it was cancelled.' : error instanceof Error ? error.message : String(error));
const targetNames = (targets: readonly ChangeTarget[]): string => [...new Set(targets.map(targetName))].join(' and ');
const countOf = (targets: readonly ChangeTarget[]): number => targets.reduce((sum, target) => sum + changesOf(target).length, 0);

const isInside = (folder: string, file: string): boolean => {
  const below = path.relative(folder, file);
  // on Windows, another drive has no way with `..`
  return !below.startsWith('..') && !path.isAbsolute(below);
};

/** A repository that is open in the window. */
interface Tracked {
  readonly repository: GitRepository;
  readonly tree: GitTree;
  readonly listener: vscode.Disposable;
  timer?: NodeJS.Timeout;
  /** The end of the last look at `HEAD`: they run one after another. */
  settled: Promise<void>;
}

export class GitCommands implements vscode.Disposable {
  private readonly tracked = new Map<string, Tracked>();
  private readonly check: CommitCheck;
  private readonly disposables: vscode.Disposable[];
  private isDisposed = false;
  /** The entry of the button **Commit**. */
  private commitEntry: vscode.Disposable | undefined;

  constructor(
    private readonly state: vscode.Memento,
    private readonly access: RepositoryAccess,
    private readonly targets: ChangeTargets,
    private readonly repositoryCommands: RepositoryCommands,
    private readonly hdiCommands: HdiCommands,
    private readonly log: (line: string) => void,
  ) {
    this.check = new CommitCheck(({ root, index }, signal) => this.answer(root, index, signal));
    const command = (name: string, run: (repository: Tracked) => Promise<void>): vscode.Disposable =>
      vscode.commands.registerCommand(`hanasql.${name}`, (source?: unknown) =>
        this.access.report(async () => {
          if (!vscode.workspace.isTrusted) throw new Error('no connection is opened in Restricted Mode. Trust the workspace first.');
          const repository = await this.pick(source);
          if (repository) await run(repository);
        }),
      );
    this.disposables = [
      command('deployChangedFiles', (repository) => this.deploy(repository)),
      // only the button **Commit** runs it
      command(AFTER_COMMIT, (repository) => this.deploy(repository, true)),
      command('checkChangedFiles', (repository) => this.checkNow(repository)),
      command('toggleCommitCheck', (repository) => this.toggleCheck(repository)),
      // the window that the user works in answers the hooks
      vscode.window.onDidChangeWindowState(({ focused }) => {
        if (focused) for (const repository of this.tracked.values()) void this.listen(repository);
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => void this.start()),
    ];
    void this.start();
  }

  dispose(): void {
    this.isDisposed = true;
    for (const { listener, timer } of this.tracked.values()) {
      clearTimeout(timer);
      listener.dispose();
    }
    for (const disposable of this.disposables) disposable.dispose();
    this.commitEntry?.dispose();
    this.check.dispose();
  }

  // ---- repositories -----------------------------------------------------------------------------------------------

  /** Follows the repositories of the window. Git runs programs that a repository names, so this waits for the trust of the user. */
  private async start(): Promise<void> {
    const api = vscode.workspace.isTrusted ? await gitApi() : undefined;
    if (!api || this.isDisposed) return;
    this.offerAfterCommit(api);
    const { connections } = this.access;
    this.disposables.push(
      connections.onDidChange(() => this.offerAfterCommit(api)),
      connections.onDidChangeChoice(() => this.offerAfterCommit(api)),
      api.onDidOpenRepository((repository) => void this.track(api, repository)),
      api.onDidCloseRepository(({ rootUri }) => {
        const key = rootUri.toString();
        this.tracked.get(key)?.listener.dispose();
        this.tracked.delete(key);
      }),
    );
    for (const repository of api.repositories) this.track(api, repository);
  }

  /** Adds the entry to the button **Commit** (§4.4). VS Code reads the entries again when one is registered. */
  private offerAfterCommit(api: GitApi): void {
    this.commitEntry?.dispose();
    this.commitEntry = this.isDisposed ? undefined : api.registerPostCommitCommandsProvider({
      getCommands: ({ rootUri }) => {
        const does = this.actionFor(rootUri);
        return does ? [{ command: `hanasql.${AFTER_COMMIT}`, title: `$(database) Commit & ${does}`, tooltip: `Commit, then ${does.toLowerCase().replace('/', ' or ')} the committed files on SAP HANA` }] : [];
      },
    });
  }

  /** What the connection of a repository can do with its files, else what any connection can. */
  private actionFor(root: vscode.Uri): string | undefined {
    const { connections } = this.access;
    const can = (all: readonly (Connection | undefined)[]): string =>
      [...(all.some((one) => one && xsClassicOf(one)) ? ['Activate'] : []), ...(all.some((one) => one && hdiOf(one)) ? ['Deploy'] : [])].join('/');
    return can([connections.entryFor(root)?.connection]) || can(connections.entries().map(({ connection }) => connection)) || undefined;
  }

  private track(api: GitApi, repository: GitRepository): Tracked {
    const key = repository.rootUri.toString();
    const known = this.tracked.get(key);
    if (known) return known;
    const tracked: Tracked = {
      repository,
      tree: new GitTree(api.git.path, repository.rootUri.fsPath),
      settled: Promise.resolve(),
      listener: repository.state.onDidChange(() => {
        if (repository.state.HEAD?.commit === this.stateOf(tracked)?.head) return;
        clearTimeout(tracked.timer);
        tracked.timer = setTimeout(() => void this.settle(tracked, true), QUIET_MS);
      }),
    };
    this.tracked.set(key, tracked);
    void this.settle(tracked, true);
    void this.listen(tracked);
    return tracked;
  }

  /** The repository of a command: the one of the Source Control view, else the one of the active file. */
  private async pick(source: unknown): Promise<Tracked | undefined> {
    const api = await gitApi();
    if (!api) throw new Error('Git is turned off in VS Code, or not installed.');
    const { rootUri } = (source ?? {}) as { readonly rootUri?: unknown };
    const uri = rootUri instanceof vscode.Uri ? rootUri : vscode.window.activeTextEditor?.document.uri;
    const { repositories } = api;
    if (!repositories.length) throw new Error('the workspace has no Git repository.');
    let found = uri && api.getRepository(uri);
    if (!found && repositories.length === 1) [found] = repositories;
    if (!found) {
      const items = repositories.map((repository) => ({ label: path.basename(repository.rootUri.fsPath), description: repository.rootUri.fsPath, repository }));
      found = (await vscode.window.showQuickPick(items, { title: 'SAP HANA: Git Repository', matchOnDescription: true }))?.repository;
    }
    return found && this.track(api, found);
  }

  // ---- moves of HEAD (§2.1, §6) -----------------------------------------------------------------------------------

  private stateOf({ tree }: Tracked): SeenState | undefined {
    return this.state.get<Record<string, SeenState>>(STATES, {})[tree.root];
  }

  /** The state without commits that Git has deleted. */
  private async livingStateOf(repository: Tracked): Promise<SeenState | undefined> {
    const { tree } = repository;
    const state = this.stateOf(repository);
    if (!state || !(await tree.has(state.base))) return undefined;
    return state.told && (await tree.has(state.told)) ? state : { ...state, told: state.base };
  }

  private async keep({ tree }: Tracked, state: SeenState): Promise<void> {
    await this.state.update(STATES, { ...this.state.get<Record<string, SeenState>>(STATES, {}), [tree.root]: state });
  }

  /** Looks where `HEAD` is now. `tell`: says it when files of others came with it. */
  private settle(repository: Tracked, tell: boolean): Promise<void> {
    const look = async (): Promise<void> => {
      const { mergeChanges, rebaseCommit } = repository.repository.state;
      // the event at the end of it comes here again
      if (this.isDisposed || rebaseCommit || mergeChanges.length) return;
      const { tree } = repository;
      const head = await tree.head();
      const before = this.stateOf(repository);
      if (!head) return;
      const seen = await this.livingStateOf(repository);
      const { state, isForeign } = moveTo(head, seen, seen && seen.head !== head ? await tree.headMoves() : []);
      if (state.base !== before?.base || state.head !== before.head || state.told !== before.told) await this.keep(repository, state);
      if (tell && isForeign) await this.tell(repository, state);
    };
    return (repository.settled = repository.settled.then(look).catch((error: unknown) => this.log(`Git: ${messageOf(error)}`)));
  }

  /** Offers to bring the files of a switch or pull to the database. Opens no connection for it. */
  private async tell(repository: Tracked, { told, head }: SeenState): Promise<void> {
    const { rootUri } = repository.repository;
    if (!vscode.workspace.getConfiguration('hanasql').get<boolean>(ASK)) return;
    const targets = await this.targets.of(rootUri, await repository.tree.changesBetween(told, head), { ask: false, artifactsOnly: true });
    if (!targets?.length) return;
    const [show, never] = ['Show Files', "Don't Ask Again"];
    const text = `SAP HANA: Git changed ${fileCount(countOf(targets))} for ${targetNames(targets)}. Compare with the database, and activate or deploy them?`;
    // not awaited: the next switch can come
    void vscode.window.showInformationMessage(text, show, never).then((picked) => {
      if (picked === show) void this.access.report(() => this.deploy(repository));
      else if (picked === never) void vscode.workspace.getConfiguration('hanasql').update(ASK, false, vscode.ConfigurationTarget.Global);
    });
  }

  // ---- activate or deploy (§4) ------------------------------------------------------------------------------------

  /**
   * The files that the database may not have yet: those that differ from the base, and those that a commit since then
   * touched, because one can add a file and a later one delete it again. `committedOnly` leaves out files that no
   * commit has, and marks those with further changes.
   */
  private async openChanges(tree: GitTree, seen: SeenState | undefined, committedOnly: boolean): Promise<(GitChange & { readonly uncommitted?: boolean })[]> {
    const changes = new Map((await tree.changesSince(seen?.base)).map((change) => [change.path, change]));
    if (!seen) return [...changes.values()];
    const [touched, open] = await Promise.all([tree.touchedSince(seen.base, [seen.head, seen.told]), committedOnly ? tree.changesSince(seen.head) : []]);
    for (const name of touched) if (!changes.has(name)) changes.set(name, { path: name, deleted: !fs.existsSync(path.join(tree.root, name)) });
    if (!committedOnly) return [...changes.values()];
    const committed = new Set([...touched, ...(await tree.changesBetween(seen.base, seen.head)).map((change) => change.path)]);
    const uncommitted = new Set(open.map((change) => change.path));
    return [...changes.values()].filter((change) => committed.has(change.path)).map((change) => ({ ...change, uncommitted: uncommitted.has(change.path) }));
  }

  private async deploy(repository: Tracked, committedOnly = false): Promise<void> {
    const { tree, repository: { rootUri } } = repository;
    await this.save(rootUri);
    await this.settle(repository, false);
    const seen = await this.livingStateOf(repository);
    const changes = await this.openChanges(tree, seen, committedOnly);
    const targets = await this.targets.of(rootUri, changes, { ask: true, artifactsOnly: false });
    if (!targets) return;
    if (!targets.length) return info(`${changes.length ? 'no changed file belongs to a connection' : 'no file has changed'} in ${path.basename(tree.root)}.`);
    const names = targets.flatMap(changesOf).map(({ uri }) => this.pathIn(rootUri, uri));
    // the database can have the version of any of these
    const contents = await Promise.all((seen ? [...new Set([seen.base, seen.told, seen.head])] : []).map((commit) => tree.contents(names, commit)));
    const uncommitted = new Set(changes.flatMap((change) => (change.uncommitted ? [change.path] : [])));
    const withVersions = <T extends { readonly uri: vscode.Uri }>(file: T): T & Pick<FileChange, 'known' | 'uncommitted'> => {
      const name = this.pathIn(rootUri, file.uri);
      return { ...file, known: contents.flatMap((files) => files.get(name) ?? []), uncommitted: uncommitted.has(name) };
    };
    let [before, after] = [0, 0];
    for (const target of targets) {
      const applied =
        target.kind === 'hdi'
          ? await this.hdiCommands.applyChanges(target.entry, { ...target.module, files: target.module.files.map(withVersions) })
          : await this.repositoryCommands.applyChanges(target.entry, target.files.map(withVersions));
      before += applied.before;
      after += applied.after;
    }
    if (!before) info(`the changed files are the same on ${targetNames(targets)}.`);
    if (!after && seen) await this.keep(repository, inStepAt(seen.head));
  }

  /** Saves the open changes of a repository: Git only knows the files on the disk. */
  private save(root: vscode.Uri): Promise<void> {
    const start = `${root.toString().replace(/\/$/, '')}/`;
    return this.access.saveDocuments((uri) => uri.toString().startsWith(start));
  }

  /** The path of a file in the repository. */
  private pathIn = (root: vscode.Uri, uri: vscode.Uri): string => uri.path.slice(root.path.replace(/\/$/, '').length + 1);

  // ---- check (§5) -------------------------------------------------------------------------------------------------

  private async checkNow({ tree, repository: { rootUri } }: Tracked): Promise<void> {
    await this.save(rootUri);
    const staged = await tree.stagedChanges();
    const changes = staged.length ? staged : await tree.changesSince(await tree.head());
    const { ok, lines } = await this.checkFiles(rootUri, tree, changes, { isStaged: staged.length > 0, ask: true });
    if (!lines.length) return info(`${changes.length ? 'no changed file belongs to a connection' : 'no file has changed'} in ${path.basename(tree.root)}.`);
    // the lines below the results have what the Problems view has
    const text = lines.filter((line) => !line.startsWith(' ')).join(' ').replace(/ SAP HANA: /g, ' ');
    if (ok) return void vscode.window.showInformationMessage(text);
    const show = 'Show Problems';
    void vscode.window.showErrorMessage(text, show).then((picked) => {
      if (picked === show) void vscode.commands.executeCommand('workbench.actions.view.problems');
    });
  }

  /** Answers a hook. */
  private async answer(root: string, index: string | undefined, signal: AbortSignal): Promise<CheckAnswer> {
    const found = [...this.tracked.values()].find(({ tree }) => path.relative(tree.root, root) === '');
    if (!found) return { ok: true, lines: ['SAP HANA: the staged files were not checked, because VS Code does not have the repository open.'] };
    const { tree, repository: { rootUri } } = found;
    if (index !== undefined && !isInside(await tree.folder(), index)) throw new Error('the index is not in the Git folder.');
    const { ok, lines } = await this.checkFiles(rootUri, tree, await tree.stagedChanges(index), { isStaged: true, index, ask: false, signal });
    return { ok, lines: ok ? lines : [...lines, HOW_TO_SKIP] };
  }

  /** Lets the systems check files. Only an error in a file gives `ok: false`. */
  private async checkFiles(
    root: vscode.Uri,
    tree: GitTree,
    changes: readonly GitChange[],
    { isStaged, index, ask, signal }: { readonly isStaged: boolean; readonly index?: string; readonly ask: boolean; readonly signal?: AbortSignal },
  ): Promise<CheckAnswer> {
    const targets = (await this.targets.of(root, changes, { ask, artifactsOnly: true })) ?? [];
    const [good, bad]: [string[], string[]] = [[], []];
    for (const target of targets) {
      const { entry: { connection } } = target;
      const files = target.kind === 'xsc' ? target.files.filter(({ deleted }) => !deleted) : [];
      if (target.kind === 'xsc' && !files.length) continue;
      const what = fileCount(target.kind === 'xsc' ? files.length : target.module.files.length);
      if (connection.role === 'productive') {
        good.push(`SAP HANA: ${what} for ${targetName(target)} ${what === '1 file' ? 'was' : 'were'} not checked, because it is a productive system.`);
        continue;
      }
      try {
        const uris = target.kind === 'xsc' ? files.map(({ uri }) => uri) : [...target.module.files, ...target.module.configuration].map(({ uri }) => uri);
        const contents = isStaged ? await tree.contents(uris.map((uri) => this.pathIn(root, uri)), '', index) : new Map<string, Buffer>();
        // a configuration file can be missing in Git
        const read = async (uri: vscode.Uri): Promise<Uint8Array> => contents.get(this.pathIn(root, uri)) ?? vscode.workspace.fs.readFile(uri);
        const { ok, lines } =
          target.kind === 'xsc' ? await this.repositoryCommands.checkChanges(target.entry, files, read, signal) : await this.hdiCommands.checkChanges(target.entry, target.module, read, signal);
        (ok ? good : bad).push(...lines);
      } catch (error) {
        // the system cannot be asked: that says nothing about the files
        good.push(`SAP HANA: ${what} for ${targetName(target)} could not be checked: ${messageOf(error)}`);
      }
    }
    return { ok: !bad.length, lines: [...bad, ...good] };
  }

  // ---- hook (§5.2) ------------------------------------------------------------------------------------------------

  /** Lets this window answer the hook of a repository that has the check turned on. */
  private async listen({ tree }: Tracked): Promise<void> {
    try {
      const folder = await tree.folder();
      if (CommitCheck.isOn(folder) && !this.isDisposed) await this.check.listen(folder);
    } catch (error) {
      this.log(`Git: the check before a commit does not work: ${messageOf(error)}`);
    }
  }

  private async toggleCheck({ tree }: Tracked): Promise<void> {
    const [folder, hooks, name] = [await tree.folder(), await tree.hooks(), path.basename(tree.root)];
    if (CommitCheck.isOn(folder)) {
      this.check.turnOff(folder);
      removeHook(hooks);
      return info(`the files of ${name} are not checked before a commit any more.`);
    }
    const isAdded = addHook(hooks);
    await this.check.listen(folder);
    if (isAdded) return info(`the staged files of ${name} are now checked before each commit, while VS Code is open. An error stops the commit.`);
    const copy = 'Copy Lines';
    const text = `SAP HANA: ${name} has its own hooks in ${hooks.folder}. To check the staged files before each commit, add some lines to the hook pre-commit there. It has to be a script of the shell.`;
    if ((await vscode.window.showWarningMessage(text, copy)) === copy) await vscode.env.clipboard.writeText(HOOK_LINES);
  }
}
