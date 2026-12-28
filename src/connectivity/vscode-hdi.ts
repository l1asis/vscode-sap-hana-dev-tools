/** The commands that deploy files to an HDI container, undeploy them and compare them (`docs/specs/connectivity/hdi-deployment.md`). */
import * as vscode from 'vscode';
import type { FileErrors } from '../analyzer/vscode-workspace';
import { ConnectionError, toDeploymentError } from './connection-error';
import { hdiOf, portOf, type Connection } from './connection-settings';
import { hasTables, lostData } from './data-loss';
import { HdiContainer } from './hdi-container';
import { deployedContent, deployedFiles, deployFiles, planUndeploy, sha256, undeployFiles, type FollowOptions, type MakeResult, type UndeployPlan } from './hdi-deployment';
import { findingsOf, logLine, reasonOf } from './hdi-findings';
import { configurationFor, isConfiguration, problemOf } from './hdi-module';
import { hashOf } from './version-store';
import { checkedWith, confirmChange, listed, uncommittedText, type Checked, type FileChange, type ReadStaged } from './vscode-changes';
import type { PickedConnection } from './vscode-connections';
import { hasDeployer, runDeployer, targetOf } from './vscode-hdi-deployer';
import { exists, moduleOf, placeInModule, readFiles, type Module, type ModuleFile, type ReadFile } from './vscode-hdi-files';
import { HdiFindings } from './vscode-hdi-findings';
import { confirm, info, inTurn, pickFiles, withProgress, type RepositoryAccess } from './vscode-repository-access';
import type { RepositoryDocuments } from './vscode-repository-documents';
import { nameOf, shown } from './vscode-repository-files';

const SHOW_PROBLEMS = 'Show Problems';
const SHOW_LOG = 'Show Log';

const named = (paths: readonly string[]): string => (paths.length === 1 ? paths[0].slice(paths[0].lastIndexOf('/') + 1) : `${paths.length} files`);
const are = (list: readonly unknown[]): string => (list.length === 1 ? 'is' : 'are');
const showProblems = (): void => void vscode.commands.executeCommand('workbench.actions.view.problems');

/** A table whose data goes with it. */
const hasData = (type: string): boolean => /\bTABLE$/.test(type) && !/VIRTUAL/.test(type);

/** The hashes that a text of Git can have on the disk: with LF, and with CRLF. */
const hashesOf = (content: Uint8Array): string[] => {
  const text = Buffer.from(content).toString('latin1').replace(/\r\n/g, '\n');
  return [content, Buffer.from(text, 'latin1'), Buffer.from(text.replace(/\n/g, '\r\n'), 'latin1')].map(sha256);
};

/** A changed file of a module. */
export type ModuleChange = FileChange & ModuleFile;

/** The changed files of one module. */
export interface ChangedModule {
  readonly uri: vscode.Uri;
  readonly files: readonly ModuleChange[];
  /** All configuration files of the module on the disk. */
  readonly configuration: readonly ModuleFile[];
}

/** The container of a connection for one command. */
interface Target {
  readonly connection: Connection;
  readonly container: HdiContainer;
  /** The container and the connection, for a message. */
  readonly name: string;
}

export class HdiCommands implements vscode.Disposable {
  private readonly output = vscode.window.createOutputChannel('SAP HANA HDI');
  private readonly findings = new HdiFindings();
  private readonly locked = inTurn();
  private readonly disposables: vscode.Disposable[];

  constructor(
    private readonly access: RepositoryAccess,
    private readonly documents: RepositoryDocuments,
    private readonly errorsIn: (uris: readonly vscode.Uri[]) => Promise<FileErrors[]>,
    private readonly languageOf: (path: string) => string | undefined,
  ) {
    const command = (name: string, run: (uris: readonly vscode.Uri[]) => Promise<void>): vscode.Disposable =>
      vscode.commands.registerCommand(`hanasql.${name}`, (clicked?: unknown, selected?: unknown) => {
        const uris = (Array.isArray(selected) ? selected : [clicked]).filter((uri): uri is vscode.Uri => uri instanceof vscode.Uri);
        const active = vscode.window.activeTextEditor?.document.uri;
        return this.report(() => this.locked(() => run(uris.length ? uris : active ? [active] : [])));
      });
    this.disposables = [
      this.output,
      this.findings,
      command('deployToHdi', (uris) => this.deploy(uris)),
      command('undeployFromHdi', (uris) => this.undeploy(uris)),
      command('compareWithHdi', (uris) => this.compare(uris)),
      command('deployHdiModule', (uris) => this.deployModule(uris)),
      vscode.workspace.onDidCloseTextDocument(({ uri }) => this.findings.close(uri)),
    ];
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
  }

  // ---- shared by the commands -------------------------------------------------------------------------------------

  private async report(run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      if (error instanceof vscode.CancellationError) return;
      const text = error instanceof Error ? error.message : String(error);
      if (error instanceof ConnectionError) this.output.appendLine(`ERROR: ${text}`);
      void vscode.window.showErrorMessage(`SAP HANA: ${text}`);
    }
  }

  /** Opens a session as the user of the container for `run`. Nothing happens when the user cancels the login. */
  private async use<T>(entry: PickedConnection, run: (target: Target) => Promise<T>): Promise<T | undefined> {
    const opened = await this.access.connections.hdiSessionOf(entry);
    if (!opened) return undefined;
    const { session, connection } = opened;
    const { container } = hdiOf(connection)!;
    try {
      return await run({ connection, container: new HdiContainer(session, container), name: `${container} on ${connection.name}` });
    } catch (error) {
      throw error instanceof vscode.CancellationError ? error : toDeploymentError(error, connection);
    } finally {
      await session.close();
    }
  }

  /** Runs `run` with a progress and the log. */
  private follow<T>(title: string, run: (options: FollowOptions) => Promise<T>, outer?: AbortSignal): Thenable<T> {
    this.output.appendLine(`\n[${new Date().toLocaleString()}] ${title}`);
    return withProgress(title, (signal, report) => run({ signal, report, log: (message) => this.output.appendLine(logLine(message)) }), false, outer);
  }

  /** The hashes of the files that were deployed last from this workspace (`docs/specs/connectivity/git-changes.md` §3.2). */
  private recordsOf({ connection, container }: Target): ReturnType<RepositoryAccess['recordsOf']> {
    return this.access.recordsOf(`hdi:${connection.host.toLowerCase()}:${portOf(connection)}/${container.name}`);
  }

  /** Records what the container has now: these files, and others not any more. */
  private async record(target: Target, files: readonly ReadFile[], gone: readonly ModuleFile[] = []): Promise<void> {
    const store = await this.recordsOf(target);
    for (const { uri, path, content } of files) store.set(uri.toString(), { file: path, etag: sha256(content), hash: hashOf(content) });
    for (const { uri } of gone) store.set(uri.toString(), undefined);
    await this.access.keepRecords();
  }

  private showLater(message: Thenable<string | undefined>): void {
    // not awaited: the next command can run
    void message.then((picked) => {
      if (picked === SHOW_PROBLEMS) showProblems();
      else if (picked === SHOW_LOG) this.output.show(true);
    });
  }

  /** Shows how a make ended: the findings in the Problems view, and the rest in a message. */
  private async showResult({ outcome, messages }: MakeResult, module: vscode.Uri, files: readonly ModuleFile[], { success, failure }: { readonly success: string; readonly failure: string }): Promise<void> {
    const findings = findingsOf(messages);
    if (outcome === 'running') {
      const text = 'SAP HANA: the database cannot cancel the deployment now, for example because it waits for a table that another session has locked. It goes on in the database.';
      return this.showLater(vscode.window.showWarningMessage(text, SHOW_LOG));
    }
    if (outcome === 'stopped') return this.showLater(vscode.window.showWarningMessage(`SAP HANA: ${failure.replace(/:$/, '.')} The request was cancelled.`, SHOW_LOG));
    await this.findings.show(module, files, findings);
    const buttons = findings.length ? [SHOW_PROBLEMS, SHOW_LOG] : [SHOW_LOG];
    if (outcome === 'done') {
      if (!findings.length) return info(success);
      return this.showLater(vscode.window.showWarningMessage(`SAP HANA: ${success} The container has ${findings.length === 1 ? 'a warning' : `${findings.length} warnings`}.`, ...buttons));
    }
    const errors = findings.filter(({ isError }) => isError);
    const reason = errors.length > 1 ? `${errors.length} errors.` : errors.length ? `${named([errors[0].path])}: ${errors[0].message}` : reasonOf(messages) ?? 'the log has the reason.';
    this.showLater(vscode.window.showErrorMessage(`SAP HANA: ${failure} ${reason}`, ...buttons));
  }

  /** The offline analysis of the files. `false` when the user stops because of its errors. */
  private async passesAnalysis(files: readonly ModuleFile[]): Promise<boolean> {
    const found = await this.errorsIn(files.map(({ uri }) => uri));
    if (!found.length) return true;
    const count = found.reduce((sum, { errors }) => sum + errors, 0);
    const where = found.length === 1 ? nameOf(found[0].uri) : `${found.length} files`;
    const detail = found.length === 1 ? 'They were found without a connection.' : listed(found.map(({ uri, errors }) => `${shown(uri)}: ${errors}`));
    const picked = await vscode.window.showWarningMessage(`The analysis found ${count === 1 ? 'an error' : `${count} errors`} in ${where}. Deploy anyway?`, { modal: true, detail }, 'Deploy Anyway', SHOW_PROBLEMS);
    if (picked === SHOW_PROBLEMS) showProblems();
    return picked === 'Deploy Anyway';
  }

  private save(files: readonly ModuleFile[]): Promise<void> {
    const keys = new Set(files.map(({ uri }) => uri.toString()));
    return this.access.saveDocuments((uri) => keys.has(uri.toString()));
  }

  // ---- deploy -----------------------------------------------------------------------------------------------------

  private async deploy(uris: readonly vscode.Uri[]): Promise<void> {
    const module = await moduleOf(uris);
    if (module.isWhole && (await hasDeployer(module.uri))) {
      const files = { label: '$(cloud-upload) Changed Files', description: 'with the selected connection' };
      const all = { label: '$(package) Whole Module with @sap/hdi-deploy', description: 'also grants, undeploy.json and reusable modules' };
      const picked = await vscode.window.showQuickPick([files, all], { title: `SAP HANA: Deploy ${nameOf(module.uri)}`, ignoreFocusOut: true });
      if (!picked) return;
      if (picked === all) return this.runModule(module);
    }
    const selected = [...module.configuration, ...module.files];
    await this.save(selected);
    const files = await readFiles(module.files);
    const configuration = await readFiles(module.configuration);
    if (!(await this.passesAnalysis(selected))) return;
    const entry = await this.access.connections.hdiFor(uris);
    if (!entry) return;
    const paths = files.map(({ path }) => path);
    const { name, role } = entry.connection;
    if (role === 'productive' && !(await confirm(`Deploy ${named(paths)} to the productive system ${name}?`, listed(paths), 'Deploy'))) return;
    await this.use(entry, async (target) => {
      const result = await this.follow(`Deploying ${named(paths)} to ${target.name}`, (options) => deployFiles(target.container, { files, configuration, changedOnly: module.hasFolder }, options));
      const { made } = result;
      if (result.outcome === 'done') await this.record(target, [...configuration, ...files]);
      if (result.outcome === 'done' && !made.length && !result.messages.length) {
        this.findings.clear(files);
        return info(`${named(paths)} ${are(paths)} deployed already to ${target.name}.`);
      }
      const done = made.length ? made : configuration.map(({ path }) => path);
      await this.showResult(result, module.uri, files, { success: `${named(done)} ${are(done)} deployed to ${target.name}.`, failure: `Nothing was deployed to ${target.name}:` });
    });
  }

  // ---- undeploy ---------------------------------------------------------------------------------------------------

  private async undeploy(uris: readonly vscode.Uri[]): Promise<void> {
    const place = await placeInModule(uris);
    const entry = await this.access.connections.hdiFor(uris);
    if (!entry) return;
    await this.use(entry, async (target) => {
      const { container, name } = target;
      const all = [...(await this.follow(`Reading the files of ${name}`, (options) => deployedFiles(container, options))).keys()].filter((path) => !isConfiguration(path));
      const isFolder = (path: string): boolean => path === '' || path.endsWith('/');
      const found = all.filter((path) => place.paths.some((wanted) => (isFolder(wanted) ? path.startsWith(wanted) : path === wanted))).sort();
      if (!found.length) return info(`nothing of the selection is deployed to ${name}.`);
      const chosen = place.paths.some(isFolder) ? await this.pick(place.uri, found, name) : found;
      if (!chosen?.length) return;
      const plan = await this.follow(`Reading what depends on ${named(chosen)}`, (options) => planUndeploy(container, chosen, options));
      if (!(await this.confirmUndeploy(plan, target))) return;
      const result = await this.follow(`Undeploying ${named(chosen)} from ${name}`, (options) => undeployFiles(container, plan, options));
      const files = [...plan.files, ...plan.dependents];
      const local = files.map((path) => ({ uri: vscode.Uri.joinPath(place.uri, ...path.split('/')), path }));
      if (result.outcome === 'done') await this.record(target, [], local);
      await this.showResult(result, place.uri, local, { success: `${named(files)} ${are(files)} undeployed from ${name}. Your local files stay.`, failure: `Nothing was undeployed from ${name}:` });
    });
  }

  /** Lets the user choose deployed files. Those without a local file are chosen at first. */
  private async pick(module: vscode.Uri, paths: readonly string[], target: string): Promise<string[] | undefined> {
    const files = await Promise.all(paths.map(async (path) => {
      const cut = path.lastIndexOf('/');
      return { path, file: { package: path.slice(0, Math.max(cut, 0)), name: path.slice(cut + 1) }, isLocal: await exists(vscode.Uri.joinPath(module, ...path.split('/'))) };
    }));
    const chosen = await pickFiles(`Undeploy from ${target}`, files, ({ isLocal }) => ({ text: isLocal ? '' : 'not in the workspace', picked: !isLocal }), 'The files to undeploy, with their database objects');
    return chosen?.map(({ path }) => path);
  }

  private confirmUndeploy({ files, dependents, objects }: UndeployPlan, { connection, name }: Target): Promise<boolean> {
    const tables = objects.filter(({ type }) => hasData(type));
    const detail = [
      ...(connection.role === 'productive' ? [`${connection.name} is a productive system.`] : []),
      ...(tables.length ? [`The data of ${tables.length === 1 ? 'this table' : 'these tables'} is lost:\n${listed(tables.map((table) => table.name))}`] : []),
      ...(dependents.length ? [`These files depend on the selection and are undeployed as well:\n${listed(dependents)}`] : []),
      objects.length ? `These objects disappear:\n${listed(objects.map((object) => `${object.name} (${object.type.toLowerCase()})`))}` : 'No database object disappears.',
      'Your local files stay.',
    ];
    return confirm(`Undeploy ${named(files)} from ${name}?`, detail.join('\n\n'), 'Undeploy');
  }

  // ---- changed files of a Git repository (`docs/specs/connectivity/git-changes.md` §4, §5) -------------------------

  /** Deploys the changed files that the user chooses, and undeploys the removed ones with them. Gives how many differ before and after it. */
  applyChanges(entry: PickedConnection, module: ChangedModule): Promise<{ readonly before: number; readonly after: number }> {
    return this.locked(async () => {
      await this.save([...module.files, ...module.configuration]);
      const applied = await this.use(entry, (target) => this.applyOn(target, module));
      if (!applied) throw new vscode.CancellationError();
      return applied;
    });
  }

  private async applyOn(target: Target, { uri: module, files: changes, configuration: all }: ChangedModule): Promise<{ readonly before: number; readonly after: number }> {
    const { connection, container, name } = target;
    const store = await this.recordsOf(target);
    const paths = changes.map(({ path }) => path);
    const deployed = await this.follow(`Comparing ${named(paths)} with ${name}`, (options) => deployedFiles(container, options, paths));
    const leftOut: string[] = [];
    const compared = await Promise.all(changes.map(async (change) => {
      const { uri, path, deleted, known = [] } = change;
      const there = deployed.get(path);
      const content = deleted ? undefined : await vscode.workspace.fs.readFile(uri);
      if (content ? there === sha256(content) : there === undefined) return undefined;
      const problem = content && problemOf(path, content);
      if (problem) {
        leftOut.push(problem);
        return undefined;
      }
      const record = store.get(uri.toString());
      const isKnown = there === undefined || (record?.file === path && record.etag === there) || known.some((content) => hashesOf(content).includes(there));
      const cut = path.lastIndexOf('/');
      return { ...change, content, isDeployed: there !== undefined, isKnown, file: { package: path.slice(0, Math.max(cut, 0)), name: path.slice(cut + 1) } };
    }));
    const open = compared.filter((change) => change !== undefined);
    if (leftOut.length) void vscode.window.showWarningMessage(`SAP HANA: ${leftOut.join(' ')}`);
    const before = open.length + leftOut.length;
    const unchanged = { before, after: before };
    if (!open.length) return unchanged;
    const chosen = await pickFiles(`Deploy Changed Files to ${name}`, open, ({ isDeployed, isKnown, ...change }) => ({
      text: `${change.deleted ? '$(trash) deleted in the workspace' : isDeployed ? 'changed' : 'new'}${isKnown ? '' : ', $(warning) the container has another version'}${uncommittedText(change)}`,
      picked: isKnown && !change.uncommitted,
    }), 'The files for one request. Deleted ones are undeployed');
    if (!chosen?.length) return unchanged;
    const files = chosen.flatMap(({ uri, path, content }): ReadFile[] => (content ? [{ uri, path, content }] : []));
    const gone = chosen.filter(({ deleted }) => deleted);
    const needed = new Set(configurationFor(files.map(({ path }) => path), all.map(({ path }) => path)));
    const configuration = await readFiles(all.filter(({ path }) => needed.has(path)));
    if (files.length && !(await this.passesAnalysis([...configuration, ...files]))) return unchanged;
    const old = await container.readAllDeployed(chosen.filter(({ path, isDeployed }) => isDeployed && hasTables(this.languageOf(path))).map(({ path }) => path));
    const consequences = {
      lost: lostData(chosen.map(({ path, content }) => ({ path, languageId: this.languageOf(path) ?? '', before: old.get(path), after: content }))),
      removed: gone.map(({ path }) => path),
      replaced: chosen.filter(({ isKnown }) => !isKnown).map(({ path }) => path),
    };
    const what = named(chosen.map(({ path }) => path));
    if (!(await confirmChange(connection, `Deploy ${what} to ${name}`, 'Deploy', consequences))) return unchanged;
    const undeploy = gone.map(({ path }) => path);
    const result = await this.follow(`Deploying ${what} to ${name}`, (options) => deployFiles(container, { files, configuration, changedOnly: false, undeploy }, options));
    if (result.outcome === 'done') await this.record(target, [...configuration, ...files], gone);
    const parts = [
      ...(files.length ? [`${named(files.map(({ path }) => path))} ${are(files)} deployed`] : []),
      ...(gone.length ? [`${named(undeploy)} ${are(gone)} undeployed`] : []),
    ];
    const where = !gone.length ? 'to' : files.length ? 'in' : 'from';
    await this.showResult(result, module, [...files, ...gone], { success: `${parts.join(', and ')} ${where} ${name}.`, failure: `Nothing was changed in ${name}:` });
    return result.outcome === 'done' ? { before, after: before - chosen.length } : unchanged;
  }

  /** Lets the container check files as the next commit has them, with a simulated make. It changes no object. */
  checkChanges(entry: PickedConnection, { uri: module, files: changes, configuration: all }: ChangedModule, read: ReadStaged, outer?: AbortSignal): Promise<Checked> {
    return this.locked(async () => {
      const checked = await this.use(entry, async (target): Promise<Checked> => {
        const { container, name } = target;
        const contentOf = ({ uri, path }: ModuleFile): Promise<ReadFile> => read(uri).then((content) => ({ uri, path, content }));
        const staged = await Promise.all(changes.filter(({ deleted }) => !deleted).map(contentOf));
        const files = staged.filter(({ path, content }) => !problemOf(path, content));
        const needed = new Set(configurationFor(files.map(({ path }) => path), all.map(({ path }) => path)));
        const configuration = await Promise.all(all.filter(({ path }) => needed.has(path)).map(contentOf));
        const gone = changes.filter(({ deleted }) => deleted);
        const notes = staged.length > files.length ? [`SAP HANA: ${named(staged.filter((file) => !files.includes(file)).map(({ path }) => path))} was not checked: only @sap/hdi-deploy can fill in its values.`] : [];
        if (!files.length && !gone.length) return { ok: true, lines: notes };
        const what = named([...files, ...gone].map(({ path }) => path));
        const result = await this.follow(`Checking ${what} on ${name}`, async (options) => {
          const deployed = gone.length ? await deployedFiles(container, options) : new Map<string, string>();
          const undeploy = gone.map(({ path }) => path).filter((path) => deployed.has(path));
          return deployFiles(container, { files, configuration, changedOnly: false, undeploy }, { ...options, simulate: true });
        }, outer);
        if (result.outcome === 'stopped' || result.outcome === 'running') throw new vscode.CancellationError();
        const findings = findingsOf(result.messages);
        await this.findings.show(module, [...files, ...gone], findings);
        const errors = findings.filter(({ isError }) => isError).map(({ path, message }) => `${path}: ${message}`);
        const reason = errors.length ? errors : [reasonOf(result.messages) ?? 'the log has the reason.'];
        const { ok, lines } = checkedWith(reason, result.outcome === 'done', name, `${what} can be deployed to ${name}.`);
        return { ok, lines: [...lines, ...notes] };
      });
      if (!checked) throw new vscode.CancellationError();
      return checked;
    });
  }

  // ---- compare ----------------------------------------------------------------------------------------------------

  private async compare(uris: readonly vscode.Uri[]): Promise<void> {
    const { paths: [path], uri: module } = await placeInModule(uris);
    if (uris.length !== 1 || !path || path.endsWith('/')) throw new Error('select one file.');
    const entry = await this.access.connections.hdiFor(uris);
    if (!entry) return;
    await this.use(entry, async ({ container, name, connection }) => {
      const content = await this.follow(`Reading ${named([path])} from ${name}`, (options) => deployedContent(container, path, options));
      if (!content) return info(`${named([path])} is not deployed to ${name}.`);
      await this.documents.compare({ path, title: connection.name, id: hashOf(content), content }, vscode.Uri.joinPath(module, ...path.split('/')));
    });
  }

  // ---- HDI Deployer -----------------------------------------------------------------------------------------------

  private async deployModule(uris: readonly vscode.Uri[]): Promise<void> {
    const { uri } = await placeInModule(uris);
    await this.runModule(await moduleOf([uri]));
  }

  private async runModule(module: Module): Promise<void> {
    const name = nameOf(module.uri);
    if (!vscode.workspace.isTrusted) throw new Error('no module is deployed in Restricted Mode. Trust the workspace first.');
    if (!(await hasDeployer(module.uri))) throw new Error(`${name} has no @sap/hdi-deploy in its node_modules. Add it to its package.json and install the packages.`);
    await this.save(module.files);
    if (!(await this.passesAnalysis(module.files))) return;
    const { containers, connections, isHarmless } = await targetOf(module.uri, this.access.connections.entries());
    if (!isHarmless) {
      const productive = [...new Set(connections.filter(({ role }) => role === 'productive').map((connection) => connection.name))];
      const detail = [
        containers.length ? `The default-env.json of the module leads to:\n${listed(containers)}` : 'The module has no default-env.json with an HDI container. The deployer takes one from the environment, or fails.',
        ...(productive.length ? [`This is a productive system: ${productive.join(', ')}.`] : []),
        'The connection of the file is not used.',
      ];
      if (!(await confirm(`Deploy the whole module ${name} with @sap/hdi-deploy?`, detail.join('\n\n'), 'Deploy'))) return;
    }
    const { exitCode, messages } = await runDeployer(module.uri);
    const findings = findingsOf(messages);
    await this.findings.show(module.uri, module.files, findings);
    const buttons = findings.length ? [SHOW_PROBLEMS] : [];
    if (exitCode === 0) {
      if (!findings.length) return info(`@sap/hdi-deploy deployed ${name}.`);
      return this.showLater(vscode.window.showWarningMessage(`SAP HANA: @sap/hdi-deploy deployed ${name}, with ${findings.length === 1 ? 'a warning' : `${findings.length} warnings`}.`, ...buttons));
    }
    const text = exitCode === undefined ? `@sap/hdi-deploy did not run to its end. It needs Node.js in the search path.` : `@sap/hdi-deploy did not deploy ${name}. The terminal has its log.`;
    this.showLater(vscode.window.showErrorMessage(`SAP HANA: ${text}`, ...buttons));
  }
}

