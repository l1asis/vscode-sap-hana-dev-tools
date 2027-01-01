/** A view with the catalog of a database in memory, for the cases that run its commands. */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { readConnections, type Place } from '../../src/connectivity/connection-settings';
import { CatalogCommands } from '../../src/connectivity/vscode-catalog';
import { CatalogAccess } from '../../src/connectivity/vscode-catalog-access';
import { registerCatalogDiagram } from '../../src/connectivity/vscode-catalog-diagram';
import { CatalogTree } from '../../src/connectivity/vscode-catalog-tree';
import { ConnectionView, type ViewNode } from '../../src/connectivity/vscode-connection-view';
import type { PickedConnection } from '../../src/connectivity/vscode-connections';
import type { Diagram } from '../../src/diagram/database-diagram';
import { sessionSchemaIndex } from '../../src/sql/providers';
import { catalogStandIn, SHOP, type CatalogStandIn } from '../helpers/catalog-stand-in';
import { answering, type Answer, type Prompts } from './prompts';

const extension = vscode.extensions.getExtension('l1asis.sap-hana-dev-tools')!;
export const DEV = { name: 'DEV', host: 'dev.test', port: 30015, user: 'TESTER', role: 'development' };

export const picked = (setting: object, place: Place = 'user'): PickedConnection => {
  const [entry] = readConnections({ user: undefined, workspace: undefined, [place]: [setting] }, true);
  assert.ok(entry.connection, entry.problem);
  return { ...entry, connection: entry.connection };
};

export interface Own {
  readonly database: CatalogStandIn;
  readonly view: ConnectionView;
  /** The logins so far. */
  readonly logins: () => number;
  /** What the next logins do. */
  login: () => Promise<CatalogStandIn | undefined>;
  /** Puts another connection into the settings. */
  replace(setting: object, place?: Place): void;
  run(command: string, node: ViewNode | vscode.Uri | undefined, answers?: Answer[], ...more: unknown[]): Promise<Prompts>;
  /** What the command of the diagram gives, and the messages that it showed. */
  diagram(node: ViewNode): Promise<{ readonly shown: Diagram | undefined; readonly messages: readonly string[] }>;
  /** The node at the end of the labels, from **Catalog** on. */
  at(...labels: string[]): Promise<ViewNode>;
  /** The nodes below it, as `<label>|<description>`. */
  below(...labels: string[]): Promise<string[]>;
}

/** A view with the catalog alone, its commands, and the one of the diagram. */
export async function withCatalog(body: (own: Own) => Promise<void>, setting: object = DEV, limits?: { idle: number; timeout: number }): Promise<void> {
  let entry = picked(setting);
  let logins = 0;
  const changed = new vscode.EventEmitter<void>();
  const connections = {
    entries: () => [entry],
    onDidChange: changed.event,
    anyFor: async () => entry,
    sessionOf: async () => {
      logins++;
      const session = await own.login();
      return session && { session, connection: entry.connection };
    },
  };
  const access = new CatalogAccess(connections, limits);
  const tree = new CatalogTree(extension.extensionUri, access, connections);
  const view = new ConnectionView(connections);
  view.add(tree);
  // the extension has registered the commands already
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const api = vscode.commands as unknown as Record<string, unknown>;
  const register = api.registerCommand;
  api.registerCommand = (name: string, handler: (...args: unknown[]) => unknown) => {
    handlers.set(name, handler);
    return new vscode.Disposable(() => undefined);
  };
  let commands: CatalogCommands;
  let diagram: vscode.Disposable[];
  try {
    commands = new CatalogCommands(connections, access, tree, view, sessionSchemaIndex, () => undefined);
    diagram = registerCatalogDiagram({ extensionUri: extension.extensionUri, access, workspaceIndex: sessionSchemaIndex, definitionOf: (of, object) => commands.definitionOf(of, object), log: () => undefined }, tree);
  } finally {
    api.registerCommand = register;
  }
  const labelOf = ({ item }: ViewNode): string => String(item.label);
  const own: Own = {
    database: catalogStandIn(SHOP),
    view,
    logins: () => logins,
    login: async () => own.database,
    replace: (next, place) => {
      entry = picked(next, place);
      changed.fire();
    },
    run: (command, node, answers = [], ...more) => answering(answers, () => handlers.get(`hanasql.${command}`)!(node, ...more)),
    diagram: async (node) => {
      let shown: Diagram | undefined;
      const { messages } = await answering([], async () => (shown = (await handlers.get('hanasql.showCatalogInDiagram')!(node)) as Diagram | undefined));
      return { shown, messages };
    },
    at: async (...labels) => {
      let [node] = await view.getChildren(await view.nodeOf(entry));
      for (const label of labels) {
        const nodes = await view.getChildren(node);
        const found = nodes.find((n) => labelOf(n) === label);
        assert.ok(found, `${label} is not one of ${nodes.map(labelOf).slice(0, 20).join(', ')}`);
        node = found;
      }
      return node;
    },
    below: async (...labels) => (await view.getChildren(await own.at(...labels))).map((n) => `${labelOf(n)}|${typeof n.item.description === 'string' ? n.item.description : ''}`),
  };
  try {
    await body(own);
  } finally {
    [...diagram, commands, view, tree, access, changed].forEach((d) => d.dispose());
  }
}
