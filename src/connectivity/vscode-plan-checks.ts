/** Asks for the plan of a query with a cross product, and adds the answer to the finding (`docs/specs/connectivity/query-plan.md` §6). */
import * as vscode from 'vscode';
import type { AnalyzerDiagnostic, AnalyzerOptions } from '../analyzer/types';
import { CROSS_PRODUCT_RULE, crossesOf, queryOf, verdictOn, withAnswers, type PlanAnswer } from './plan-check';
import { catalogKey } from './vscode-catalog-access';
import type { Connections } from './vscode-connections';
import { isOfSystem } from './vscode-editor-catalog';
import type { SqlRunner } from './vscode-run-sql';

const COMMAND = 'hanasql.checkPlan';

interface Kept extends PlanAnswer {
  /** The connection that the file had, by {@link catalogKey}. */
  readonly key: string | undefined;
}

export class PlanChecks implements vscode.Disposable {
  /** The answers for a document, by its URI. */
  private readonly answers = new Map<string, Kept[]>();
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  private readonly disposables: vscode.Disposable[];
  /** The findings of a document have another answer now. */
  readonly onDidChange = this.changed.event;

  constructor(
    private readonly connections: Pick<Connections, 'entries' | 'entryFor' | 'onDidChange' | 'onDidChangeChoice'>,
    private readonly runner: Pick<SqlRunner, 'explain'>,
  ) {
    this.disposables = [
      this.changed,
      connections.onDidChange(() => this.forgetOthers()),
      connections.onDidChangeChoice(() => this.forgetOthers()),
      vscode.workspace.onDidCloseTextDocument(({ uri }) => void this.answers.delete(uri.toString())),
      vscode.commands.registerCommand(COMMAND, (uri: vscode.Uri, finding: AnalyzerDiagnostic) => this.check(uri, finding)),
    ];
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
  }

  /** The command that looks at the plan for a finding, when there is a query to explain and a connection. */
  commandFor({ uri, languageId }: vscode.TextDocument, text: string, finding: AnalyzerDiagnostic): vscode.Command | undefined {
    if (finding.ruleId !== CROSS_PRODUCT_RULE || isOfSystem(uri) || !vscode.workspace.isTrusted) return undefined;
    if (!this.connections.entries().some(({ connection }) => connection) || !queryOf(text, languageId, finding)) return undefined;
    return { command: COMMAND, title: 'Look for this cross product in the plan of the query', arguments: [uri, finding] };
  }

  /** The findings of a document with the answers that it has. */
  applyTo({ uri, languageId }: vscode.TextDocument, text: string, findings: AnalyzerDiagnostic[], rules: AnalyzerOptions['rules']): AnalyzerDiagnostic[] {
    const answers = this.answers.get(uri.toString());
    return answers ? withAnswers(text, languageId, findings, answers, rules?.[CROSS_PRODUCT_RULE] !== undefined) : findings;
  }

  private async check(uri: vscode.Uri, finding: AnalyzerDiagnostic): Promise<void> {
    const document = await vscode.workspace.openTextDocument(uri);
    const statement = queryOf(document.getText(), document.languageId, finding);
    if (!statement) return void vscode.window.showWarningMessage('SAP HANA: the query has changed. Open the actions of the finding again.');
    const plan = await this.runner.explain(document, statement);
    if (!plan || document.isClosed) return;
    const answer: Kept = { statement: statement.text, connection: plan.connection.name, crosses: crossesOf(plan.nodes), key: this.keyOf(uri) };
    const id = uri.toString();
    this.answers.set(id, [answer, ...(this.answers.get(id) ?? []).filter((one) => one.statement !== answer.statement)]);
    this.changed.fire(uri);
    void vscode.window.showInformationMessage(`SAP HANA: ${verdictOn(answer, finding.crossed).text}`);
  }

  private keyOf(uri: vscode.Uri): string | undefined {
    const entry = this.connections.entryFor(uri);
    return entry && catalogKey(entry);
  }

  /** An answer of another connection does not count. */
  private forgetOthers(): void {
    for (const [id, answers] of [...this.answers]) {
      const uri = vscode.Uri.parse(id);
      const key = this.keyOf(uri);
      const left = answers.filter((one) => one.key === key);
      if (left.length === answers.length) continue;
      if (left.length) this.answers.set(id, left);
      else this.answers.delete(id);
      this.changed.fire(uri);
    }
  }
}
