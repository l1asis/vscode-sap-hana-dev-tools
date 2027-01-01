/** Shows the rows of a table or view in a tab (`docs/specs/connectivity/data-preview.md` §4, §5). */
import * as vscode from 'vscode';
import { keyOf } from './catalog';
import type { ResultsRequest, ToResults } from './results-protocol';
import { catalogKey } from './vscode-catalog-access';
import type { Connections } from './vscode-connections';
import { reporting, type DataObject, type DataObjects } from './vscode-data-object';
import { PreviewTab, type PreviewHost } from './vscode-preview-tab';
import type { RepositoryDocuments } from './vscode-repository-documents';
import type { ResultsView } from './vscode-results';
import type { SqlConsoles } from './vscode-sql-consoles';

let previews: DataPreviews | undefined;
const messageListeners = new Set<(message: ToResults) => void>();

/** Reports every message to the tabs: the host tests read them. */
export function onPreviewMessage(listener: (message: ToResults) => void): vscode.Disposable {
  messageListeners.add(listener);
  return new vscode.Disposable(() => messageListeners.delete(listener));
}

/** Hands a request to the tab that was shown last, as its page sends it: the host tests use it. */
export const previewRequest = async (request: ResultsRequest): Promise<void> => previews?.shownLast?.view.answer(request);

export class DataPreviews implements vscode.Disposable {
  private readonly tabs = new Map<string, PreviewTab>();
  /** The objects that are on their way to a tab. */
  private readonly opening = new Set<string>();
  private readonly commands: vscode.Disposable;
  shownLast: PreviewTab | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly connections: Pick<Connections, 'sessionToRun'>,
    private readonly objects: DataObjects,
    private readonly consoles: Pick<SqlConsoles, 'openWith'>,
    private readonly memory: vscode.Memento,
    private readonly values: RepositoryDocuments,
    private readonly log: (line: string) => void,
  ) {
    previews = this;
    this.commands = objects.register('Preview Data', { file: 'hanasql.previewData', node: 'hanasql.previewCatalogData' }, log, (found) => this.open(found));
  }

  dispose(): void {
    this.commands.dispose();
    for (const tab of [...this.tabs.values()]) tab.dispose();
  }

  /** The results of the tab that has the focus. */
  get activeView(): ResultsView | undefined {
    return [...this.tabs.values()].find(({ isActive }) => isActive)?.view;
  }

  /** Shows the rows of an object that another feature has. */
  show(found: DataObject): Promise<void> {
    return reporting('Preview Data', this.log, () => this.open(found));
  }

  private async open({ entry, object }: DataObject): Promise<void> {
    const key = `${catalogKey(entry)} ${keyOf(object)}`;
    if (this.opening.has(key)) return;
    this.opening.add(key);
    let tab: PreviewTab | undefined;
    let parameters;
    try {
      parameters = await this.objects.ask(entry, (catalog) => catalog.previewParameters(object));
      // the user left the login
      if (!parameters) return;
      tab = this.tabs.get(key);
      if (!tab) {
        const host: PreviewHost = {
          extensionUri: this.extensionUri,
          connections: this.connections,
          consoles: this.consoles,
          memory: this.memory,
          values: this.values,
          report: (run) => reporting('Preview Data', this.log, run),
          posted: (message) => messageListeners.forEach((listener) => listener(message)),
          masks: () => this.objects.masksOf({ entry, object }, this.log),
          closed: () => {
            this.tabs.delete(key);
            if (this.shownLast === tab) this.shownLast = undefined;
          },
        };
        tab = new PreviewTab(host, entry, object);
        this.tabs.set(key, tab);
      }
    } finally {
      this.opening.delete(key);
    }
    this.shownLast = tab;
    await tab.show(parameters);
  }
}
