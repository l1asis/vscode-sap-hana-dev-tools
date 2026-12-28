/** Runs the HDI Deployer of a module as a task (`docs/specs/connectivity/hdi-deployment.md` §7). It is not part of the extension. */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { HdiMessage } from './hdi-container';
import { readStructuredLog } from './hdi-findings';
import { hdiOf, portOf, type ConnectionEntry, type Connection } from './connection-settings';
import { parseBindingFile } from './service-binding';
import { exists } from './vscode-hdi-files';
import { nameOf, readIfThere } from './vscode-repository-files';

const DEPLOYER = 'node_modules/@sap/hdi-deploy';

export const hasDeployer = async (module: vscode.Uri): Promise<boolean> => module.scheme === 'file' && (await exists(vscode.Uri.joinPath(module, DEPLOYER, 'package.json')));

export interface DeployerTarget {
  /** The containers that the module is bound to, with their servers. */
  readonly containers: readonly string[];
  /** The connections of the settings with one of them. */
  readonly connections: readonly Connection[];
  /** Whether each container has a connection with a role other than `productive`. */
  readonly isHarmless: boolean;
}

/** The containers in `default-env.json` of a module, from which the deployer takes its login. */
export async function targetOf(module: vscode.Uri, entries: readonly ConnectionEntry[]): Promise<DeployerTarget> {
  const file = await readIfThere(vscode.Uri.joinPath(module, 'default-env.json'));
  const parsed = file && parseBindingFile(new TextDecoder().decode(file));
  const bound = parsed && 'services' in parsed ? parsed.services.flatMap(({ values }) => (values?.hdi ? [{ container: values.hdi.container, host: values.host, port: values.port }] : [])) : [];
  const usable = entries.flatMap(({ connection }) => connection ?? []);
  const own = bound.map(({ container, host, port }) => usable.filter((c) => hdiOf(c)?.container === container && c.host.toLowerCase() === host.toLowerCase() && portOf(c) === port));
  return {
    containers: bound.map(({ container, host, port }) => `${container} at ${host}:${port}`),
    connections: own.flat(),
    isHarmless: bound.length > 0 && own.every((connections) => connections.length > 0 && connections.every(({ role }) => role !== 'productive')),
  };
}

export interface DeployerResult {
  /** Missing when the process could not start or was ended. */
  readonly exitCode?: number;
  readonly messages: readonly HdiMessage[];
}

/** Runs the deployer in a terminal, and reads the messages of the server when it has ended. */
export async function runDeployer(module: vscode.Uri): Promise<DeployerResult> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'hanasql-hdi-'));
  try {
    const log = path.join(folder, 'log.json');
    const task = new vscode.Task(
      { type: 'process' },
      vscode.workspace.getWorkspaceFolder(module) ?? vscode.TaskScope.Workspace,
      `Deploy ${nameOf(module)}`,
      'SAP HANA HDI',
      new vscode.ProcessExecution('node', [`${DEPLOYER}/`, '--exit', '--structured-log', log], { cwd: module.fsPath }),
    );
    task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, clear: true };
    const exitCode = await ended(task);
    const text = await fs.readFile(log, 'utf8').catch(() => '');
    return { exitCode, messages: readStructuredLog(text) };
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

/** Runs a task, and gives the exit code of its process. */
async function ended(task: vscode.Task): Promise<number | undefined> {
  const listeners: vscode.Disposable[] = [];
  try {
    return await new Promise((resolve, reject) => {
      /** Events can come before the execution is known here. */
      let execution: vscode.TaskExecution | undefined;
      const early: { readonly of: vscode.TaskExecution; readonly code: number | undefined }[] = [];
      const end = (of: vscode.TaskExecution, code: number | undefined): void => {
        if (!execution) early.push({ of, code });
        else if (of === execution) resolve(code);
      };
      listeners.push(
        vscode.tasks.onDidEndTaskProcess((event) => end(event.execution, event.exitCode)),
        // the event of the process is missing when it could not start; it comes first otherwise
        vscode.tasks.onDidEndTask((event) => setTimeout(() => end(event.execution, undefined), 500)),
      );
      vscode.tasks.executeTask(task).then((started) => {
        execution = started;
        for (const { of, code } of early) end(of, code);
      }, reject);
    });
  } finally {
    for (const listener of listeners) listener.dispose();
  }
}
