/** The commands that deploy files to an HDI container, undeploy them and compare them (`docs/specs/connectivity/hdi-deployment.md`). */
import * as vscode from 'vscode';
import type { FileErrors } from '../analyzer/vscode-workspace';
import { ConnectionError, toDeploymentError } from './connection-error';
import { hdiOf, type Connection } from './connection-settings';
import { HdiContainer } from './hdi-container';
import { deployedContent, deployedFiles, deployFiles, planUndeploy, undeployFiles, type FollowOptions, type MakeResult, type UndeployPlan } from './hdi-deployment';
import { findingsOf, logLine, reasonOf } from './hdi-findings';
import { isConfiguration } from './hdi-module';
import { hashOf } from './version-store';
import type { PickedConnection } from './vscode-connections';
import { hasDeployer, runDeployer, targetOf } from './vscode-hdi-deployer';
import { exists, moduleOf, placeInModule, readFiles, type Module, type ModuleFile } from './vscode-hdi-files';
import { HdiFindings } from './vscode-hdi-findings';
import { confirm, info, inTurn, pickFiles, withProgress, type RepositoryAccess } from './vscode-repository-access';
import type { RepositoryDocuments } from './vscode-repository-documents';
import { nameOf, shown } from './vscode-repository-files';

const SHOW_PROBLEMS = 'Show Problems';
const SHOW_LOG = 'Show Log';
/** The most lines of a list in a message. */
const MOST = 10;

const listed = (lines: readonly string[]): string => [...lines.slice(0, MOST), ...(lines.length > MOST ? [`and ${lines.length - MOST} more`] : [])].join('\n');
const named = (paths: readonly string[]): string => (paths.length === 1 ? paths[0].slice(paths[0].lastIndexOf('/') + 1) : `${paths.length} files`);
const are = (list: readonly unknown[]): string => (list.length === 1 ? 'is' : 'are');
const showProblems = (): void => void vscode.commands.executeCommand('workbench.actions.view.problems');

/** A table whose data goes with it. */
const hasData = (type: string): boolean => /\bTABLE$/.test(type) && !/VIRTUAL/.test(type);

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
  private async use(entry: PickedConnection, run: (target: Target) => Promise<void>): Promise<void> {
    const opened = await this.access.connections.hdiSessionOf(entry);
    if (!opened) return;
    const { session, connection } = opened;
    const { container } = hdiOf(connection)!;
    try {
      await run({ connection, container: new HdiContainer(session, container), name: `${container} on ${connection.name}` });
    } catch (error) {
      throw error instanceof vscode.CancellationError ? error : toDeploymentError(error, connection);
    } finally {
      await session.close();
    }
  }

  /** Runs `run` with a progress and the log. */
  private follow<T>(title: string, run: (options: FollowOptions) => Promise<T>): Thenable<T> {
    this.output.appendLine(`\n[${new Date().toLocaleString()}] ${title}`);
    return withProgress(title, (signal, report) => run({ signal, report, log: (message) => this.output.appendLine(logLine(message)) }));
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
      const all = (await this.follow(`Reading the files of ${name}`, (options) => deployedFiles(container, options))).filter((path) => !isConfiguration(path));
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

