/**
 * Values derived from one version of an open document, computed once per version and shared by the providers
 * (docs/specs/diagnostics/workspace-index.md §5). Pure TypeScript, no VS Code dependency.
 */

/** The parts of a document the cache reads (a `vscode.TextDocument` fits). */
export interface CachedDocument {
  readonly uri: { toString(): string };
  readonly version: number;
  readonly languageId: string;
  getText(): string;
}

/** A named value of a document version. */
export interface DocumentSlot<T> {
  readonly name: string;
  readonly compute: (text: string, languageId: string, uri: string) => T;
}

export function defineSlot<T>(name: string, compute: (text: string, languageId: string, uri: string) => T): DocumentSlot<T> {
  return { name, compute };
}

interface Entry {
  version: number;
  languageId: string;
  text?: string;
  readonly values: Map<DocumentSlot<unknown>, unknown>;
}

export const DOCUMENT_CACHE_SIZE = 32;

export class DocumentCache {
  /** In use order: the last used entry is the last of the map. */
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly size: number = DOCUMENT_CACHE_SIZE) {}

  /** The slot's value for the document's current version; computed on the first request of a version. */
  get<T>(doc: CachedDocument, slot: DocumentSlot<T>): T {
    const key = doc.uri.toString();
    let entry = this.entries.get(key);
    if (entry && (entry.version !== doc.version || entry.languageId !== doc.languageId)) entry = undefined;
    if (entry) this.entries.delete(key);
    else entry = { version: doc.version, languageId: doc.languageId, values: new Map() };
    this.entries.set(key, entry);
    while (this.entries.size > this.size) this.entries.delete(this.entries.keys().next().value as string);

    if (entry.values.has(slot as DocumentSlot<unknown>)) return entry.values.get(slot as DocumentSlot<unknown>) as T;
    entry.text ??= doc.getText();
    const value = slot.compute(entry.text, doc.languageId, key);
    entry.values.set(slot as DocumentSlot<unknown>, value);
    return value;
  }

  /** The text of the cached version, read once per version. */
  text(doc: CachedDocument): string {
    return this.get(doc, TEXT_SLOT);
  }

  /** Drops the entry of a closed document. */
  delete(uri: { toString(): string }): void {
    this.entries.delete(uri.toString());
  }

  clear(): void {
    this.entries.clear();
  }

  get count(): number {
    return this.entries.size;
  }
}

const TEXT_SLOT = defineSlot('text', (text) => text);
