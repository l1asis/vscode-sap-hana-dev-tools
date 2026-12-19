/**
 * VS Code side of the Call Hierarchy of database objects (docs/specs/diagnostics/sql-intellisense.md §14): reads the
 * files of the items and of their users and turns offsets into ranges. The items and their calls come from
 * `object-hierarchy.ts`.
 */
import * as vscode from 'vscode';
import { ObjectHierarchy, type HierarchyKind, type HierarchyNode } from './object-hierarchy';
import { XSJS_LANGUAGES, type SiteFile } from './object-sites';
import { openFile, rangeIn, siteFileOf, type ObjectReferenceHost } from './vscode-object-references';

const SYMBOL_KINDS: Readonly<Record<HierarchyKind, vscode.SymbolKind>> = {
  class: vscode.SymbolKind.Class,
  struct: vscode.SymbolKind.Struct,
  function: vscode.SymbolKind.Function,
  module: vscode.SymbolKind.Module,
  interface: vscode.SymbolKind.Interface,
  field: vscode.SymbolKind.Field,
  variable: vscode.SymbolKind.Variable,
  method: vscode.SymbolKind.Method,
  file: vscode.SymbolKind.File,
  object: vscode.SymbolKind.Object,
  string: vscode.SymbolKind.String,
};

/** An item with the node it stands for: VS Code hands the same object back for its next level. */
class NodeItem extends vscode.CallHierarchyItem {
  constructor(
    readonly node: HierarchyNode,
    kind: vscode.SymbolKind,
    name: string,
    detail: string,
    uri: vscode.Uri,
    range: vscode.Range,
    selection: vscode.Range
  ) {
    super(kind, name, detail, uri, range, selection);
  }
}

/** The files of one request, each read once. */
class FileCache {
  private readonly read = new Map<string, Promise<SiteFile | undefined>>();

  constructor(files: readonly SiteFile[] = []) {
    for (const f of files) this.read.set(f.file, Promise.resolve(f));
  }

  get(file: string, languageId: string): Promise<SiteFile | undefined> {
    let found = this.read.get(file);
    if (!found) this.read.set(file, (found = siteFileOf(vscode.Uri.parse(file), languageId)));
    return found;
  }
}

/** The language of the file of a node, for a file that is not open. */
function languageOf(node: HierarchyNode, fallback: string): string {
  return node.type === 'object' ? node.object.language : node.type === 'file' ? node.languageId : fallback;
}

export class ObjectHierarchyHost implements vscode.CallHierarchyProvider {
  constructor(
    private readonly references: ObjectReferenceHost,
    private readonly enabled: () => boolean
  ) {}

  private async hierarchy(): Promise<ObjectHierarchy | undefined> {
    return this.enabled() && this.references.isEnabled() ? new ObjectHierarchy(await this.references.currentIndex()) : undefined;
  }

  /** The item of `node`; `undefined` when its file can't be read. */
  private async itemOf(hierarchy: ObjectHierarchy, node: HierarchyNode, files: FileCache, languageId: string): Promise<NodeItem | undefined> {
    const item = hierarchy.itemOf(node);
    const file = await files.get(item.file, languageOf(node, languageId));
    if (!file) return undefined;
    const range = rangeIn(file);
    const whole = range(item.start, item.end);
    const selection = range(item.selectionStart, item.selectionEnd);
    return new NodeItem(node, SYMBOL_KINDS[item.kind], item.name, item.detail, vscode.Uri.parse(item.file), whole, whole.contains(selection) ? selection : whole);
  }

  async prepareCallHierarchy(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<vscode.CallHierarchyItem[] | undefined> {
    const hierarchy = await this.hierarchy();
    if (!hierarchy || token.isCancellationRequested) return undefined;
    const file = openFile(document);
    const files = new FileCache([file]);
    const items = await Promise.all(hierarchy.nodesAt(file, document.offsetAt(position)).map((n) => this.itemOf(hierarchy, n, files, document.languageId)));
    return items.filter((i): i is NodeItem => i !== undefined);
  }

  async provideCallHierarchyOutgoingCalls(item: vscode.CallHierarchyItem, token: vscode.CancellationToken): Promise<vscode.CallHierarchyOutgoingCall[] | undefined> {
    const hierarchy = await this.hierarchy();
    if (!hierarchy || !(item instanceof NodeItem) || token.isCancellationRequested) return undefined;
    const files = new FileCache();
    const file = await files.get(hierarchy.itemOf(item.node).file, languageOf(item.node, ''));
    if (!file) return [];
    const range = rangeIn(file);
    const out: vscode.CallHierarchyOutgoingCall[] = [];
    for (const call of hierarchy.outgoing(item.node, file)) {
      if (token.isCancellationRequested) return undefined;
      const to = await this.itemOf(hierarchy, call.node, files, file.languageId);
      if (to) out.push(new vscode.CallHierarchyOutgoingCall(to, call.ranges.map((r) => range(r.start, r.end))));
    }
    return out;
  }

  async provideCallHierarchyIncomingCalls(item: vscode.CallHierarchyItem, token: vscode.CancellationToken): Promise<vscode.CallHierarchyIncomingCall[] | undefined> {
    const hierarchy = await this.hierarchy();
    if (!hierarchy || !(item instanceof NodeItem) || token.isCancellationRequested) return undefined;
    const names = hierarchy.namesOf(item.node);
    if (names.length === 0) return [];
    const found = await this.references.filesWith(names, item.node.type === 'object' ? [item.node.object.file] : [], token);
    if (!found) return undefined;
    // TypeScript's hierarchy serves XSJS code (§14.5)
    const read = { ...found, files: found.files.filter((f) => !XSJS_LANGUAGES.has(f.languageId)) };
    const files = new FileCache(read.files);
    const ranges = new Map(read.files.map((f) => [f.file, rangeIn(f)]));
    const out: vscode.CallHierarchyIncomingCall[] = [];
    for (const call of hierarchy.incoming(item.node, read.files)) {
      if (token.isCancellationRequested) return undefined;
      const from = await this.itemOf(hierarchy, call.node, files, '');
      const range = ranges.get(hierarchy.itemOf(call.node).file);
      if (from && range) out.push(new vscode.CallHierarchyIncomingCall(from, call.ranges.map((r) => range(r.start, r.end))));
    }
    return out;
  }
}
