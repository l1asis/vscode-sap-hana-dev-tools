/** The errors that the XS Classic repository reports, in the Problems view (`docs/specs/connectivity/xsc-repository.md` §8.5). */
import * as vscode from 'vscode';
import { rangeOfFinding } from './finding-position';
import { FindingStore, textReader, type FindingEntry } from './vscode-finding-store';
import type { Finding } from './repository';
import { fileKey } from './repository-names';
import { messageOf } from './repository-sync';
import type { PackageFinder, PlacedFile } from './vscode-repository-files';

/** The severity of an error in the answers of the repository. */
const ERROR = 3;

export class RepositoryFindings extends FindingStore {
  constructor(private readonly packages: PackageFinder) {
    super('hanasql-repository');
  }

  /** Shows the findings of a run of `files` instead of those of an earlier one. */
  async show(files: readonly PlacedFile[], findings: readonly Finding[]): Promise<void> {
    const all = new Set(files.map(({ uri }) => uri.toString()));
    const requested = new Map(files.map((file) => [fileKey(file.file), file.uri]));
    const textOf = textReader();
    const entries: FindingEntry[] = [];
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
    this.replace(files, entries);
  }
}
