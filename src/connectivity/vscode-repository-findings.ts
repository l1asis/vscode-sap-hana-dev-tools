/** The errors that the XS Classic repository reports, in the Problems view (`docs/specs/connectivity/xsc-repository.md` §8.5). */
import * as vscode from 'vscode';
import { rangeOfFinding } from './finding-position';
import type { Finding } from './repository';
import { fileKey } from './repository-names';
import { messageOf } from './repository-sync';
import { readLocal, type PackageFinder, type PlacedFile } from './vscode-repository-files';

interface Entry {
  readonly uri: vscode.Uri;
  readonly diagnostic: vscode.Diagnostic;
  /** The files whose next run says it again, if it is still so. */
  readonly causes: ReadonlySet<string>;
}

/** The severity of an error in the answers of the repository. */
const ERROR = 3;

export class RepositoryFindings implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection('hanasql-repository');
  private entries: Entry[] = [];

  constructor(private readonly packages: PackageFinder) {}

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

  /** Shows the findings of a run of `files` instead of those of an earlier one. */
  async show(files: readonly PlacedFile[], findings: readonly Finding[]): Promise<void> {
    const all = new Set(files.map(({ uri }) => uri.toString()));
    const requested = new Map(files.map((file) => [fileKey(file.file), file.uri]));
    const texts = new Map<string, Promise<string>>();
    const textOf = (uri: vscode.Uri): Promise<string> => {
      const key = uri.toString();
      const text = texts.get(key) ?? readLocal({ uri, file: { package: '', name: '' } }).then(({ content }) => new TextDecoder().decode(content), () => '');
      texts.set(key, text);
      return text;
    };
    const entries: Entry[] = [];
    for (const finding of findings) {
      const { file } = finding;
      const own = file ? requested.get(fileKey(file)) : files.length === 1 ? files[0].uri : undefined;
      const uri = own ?? (file && (await this.packages.localOf(file)));
      const place = uri ?? files[0].uri;
      const { line, start, end } = uri ? rangeOfFinding(finding, place.path, await textOf(uri)) : { line: 0, start: 0, end: (await textOf(place)).search(/$/m) };
      const text = messageOf(finding);
      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(line, start, line, end),
        uri || !file ? text : `${fileKey(file)}: ${text}`,
        finding.severity >= ERROR ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning,
      );
      diagnostic.source = 'SAP HANA repository';
      diagnostic.code = finding.code;
      entries.push({ uri: place, diagnostic, causes: own ? new Set([own.toString()]) : all });
    }
    this.clear(files);
    this.entries.push(...entries);
    this.refresh(entries);
  }

  private keep(wanted: (entry: Entry) => boolean): void {
    const gone = this.entries.filter((entry) => !wanted(entry));
    this.entries = this.entries.filter(wanted);
    this.refresh(gone);
  }

  /** Shows the entries for the documents of `changed` as they are now. */
  private refresh(changed: readonly Entry[]): void {
    for (const uri of new Map(changed.map((entry) => [entry.uri.toString(), entry.uri])).values()) {
      const left = this.entries.filter((entry) => entry.uri.toString() === uri.toString());
      this.collection.set(uri, left.length ? left.map(({ diagnostic }) => diagnostic) : undefined);
    }
  }
}
