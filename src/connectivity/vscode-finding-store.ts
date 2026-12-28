/** The findings of a system in the Problems view, which live until the command that found them runs again. */
import * as vscode from 'vscode';

export interface FindingEntry {
  readonly uri: vscode.Uri;
  readonly diagnostic: vscode.Diagnostic;
  /** The files whose next run says it again, if it is still so. */
  readonly causes: ReadonlySet<string>;
}

/** Reads the text of files, each once. A file that cannot be read is empty. */
export function textReader(): (uri: vscode.Uri) => Promise<string> {
  const texts = new Map<string, Promise<string>>();
  return (uri) => {
    const key = uri.toString();
    const text = texts.get(key) ?? Promise.resolve(vscode.workspace.fs.readFile(uri)).then((content) => new TextDecoder().decode(content), () => '');
    texts.set(key, text);
    return text;
  };
}

export class FindingStore implements vscode.Disposable {
  private readonly collection: vscode.DiagnosticCollection;
  private entries: FindingEntry[] = [];

  constructor(name: string) {
    this.collection = vscode.languages.createDiagnosticCollection(name);
  }

  dispose(): void {
    this.collection.dispose();
  }

  /** Forgets what a run of `files` will say again. */
  clear(files: readonly { readonly uri: vscode.Uri }[]): void {
    const keys = files.map(({ uri }) => uri.toString());
    this.keep(({ causes }) => !keys.some((key) => causes.has(key)));
  }

  /** Forgets what is shown in a document. */
  close(uri: vscode.Uri): void {
    this.keep((entry) => entry.uri.toString() !== uri.toString());
  }

  /** Shows the entries of a run of `files` instead of those of an earlier one. */
  protected replace(files: readonly { readonly uri: vscode.Uri }[], entries: readonly FindingEntry[]): void {
    this.clear(files);
    this.entries.push(...entries);
    this.refresh(entries);
  }

  private keep(wanted: (entry: FindingEntry) => boolean): void {
    const gone = this.entries.filter((entry) => !wanted(entry));
    this.entries = this.entries.filter(wanted);
    this.refresh(gone);
  }

  /** Shows the entries for the documents of `changed` as they are now. */
  private refresh(changed: readonly FindingEntry[]): void {
    for (const uri of new Map(changed.map((entry) => [entry.uri.toString(), entry.uri])).values()) {
      const left = this.entries.filter((entry) => entry.uri.toString() === uri.toString());
      this.collection.set(uri, left.length ? left.map(({ diagnostic }) => diagnostic) : undefined);
    }
  }
}
