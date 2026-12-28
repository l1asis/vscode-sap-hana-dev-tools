/** The errors and warnings of an HDI container in the Problems view (`docs/specs/connectivity/hdi-deployment.md` §5). */
import * as vscode from 'vscode';
import { rangeOfHdiMessage } from './finding-position';
import type { HdiFinding } from './hdi-findings';
import { FindingStore, textReader, type FindingEntry } from './vscode-finding-store';
import { localOf, type ModuleFile } from './vscode-hdi-files';

export class HdiFindings extends FindingStore {
  constructor() {
    super('hanasql-hdi');
  }

  /** Shows the findings of a run of `files` instead of those of an earlier one. */
  async show(module: vscode.Uri, files: readonly ModuleFile[], findings: readonly HdiFinding[]): Promise<void> {
    const causes = new Set(files.map(({ uri }) => uri.toString()));
    const textOf = textReader();
    const entries: FindingEntry[] = [];
    for (const finding of findings) {
      const own = await localOf(module, finding.path);
      const uri = own ?? files[0].uri;
      const text = await textOf(uri);
      const { line, start, end } = own ? rangeOfHdiMessage(finding, text) : { line: 0, start: 0, end: text.search(/$/m) };
      const severity = finding.isError ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning;
      const diagnostic = new vscode.Diagnostic(new vscode.Range(line, start, line, end), own ? finding.message : `${finding.path}: ${finding.message}`, severity);
      diagnostic.source = 'SAP HANA HDI';
      diagnostic.code = finding.code;
      entries.push({ uri, diagnostic, causes });
    }
    this.replace(files, entries);
  }
}
