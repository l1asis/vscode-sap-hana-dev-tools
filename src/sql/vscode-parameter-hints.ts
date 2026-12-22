/**
 * The inlay hints provider of `parameter-hints.ts` (docs/specs/diagnostics/sql-intellisense.md §15).
 */
import * as vscode from 'vscode';
import { isDesignTimeConfigOrKvMode } from './artifact-intellisense';
import { parameterHints, type ParameterNameHints } from './parameter-hints';
import type { WorkspaceSchemaIndex } from './vscode-schema-index';

/** Settings that change the hints. */
const SETTINGS = ['hanasql.sql.parameterNameHints', 'hanasql.sql.enableIntelliSense', 'hanasql.sql.workspaceIndex'];

class ParameterHintsProvider implements vscode.InlayHintsProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly subscriptions: vscode.Disposable[];
  readonly onDidChangeInlayHints = this.changed.event;

  constructor(
    private readonly host: WorkspaceSchemaIndex,
    private readonly scriptLanguages: ReadonlySet<string>
  ) {
    this.subscriptions = [
      this.changed,
      host.onDidChangeSignatures(() => this.changed.fire()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (SETTINGS.some((s) => e.affectsConfiguration(s))) this.changed.fire();
      }),
    ];
  }

  provideInlayHints(document: vscode.TextDocument, range: vscode.Range, token: vscode.CancellationToken): vscode.InlayHint[] | undefined {
    const cfg = vscode.workspace.getConfiguration('hanasql');
    const mode = cfg.get<ParameterNameHints>('sql.parameterNameHints', 'call');
    if (mode === 'none' || !cfg.get<boolean>('sql.enableIntelliSense', true) || token.isCancellationRequested) return undefined;
    const text = document.getText();
    if (isDesignTimeConfigOrKvMode(document.languageId, text)) return undefined;
    const hints = parameterHints(text, {
      mode,
      script: this.scriptLanguages.has(document.languageId),
      range: { start: document.offsetAt(range.start), end: document.offsetAt(range.end) },
      ...(this.host.isEnabled() ? { source: { index: this.host.index, file: document.uri.toString() } } : {}),
    });
    return hints.map((h) => {
      const hint = new vscode.InlayHint(document.positionAt(h.offset), `${h.name}:`, vscode.InlayHintKind.Parameter);
      hint.paddingRight = true;
      hint.tooltip = new vscode.MarkdownString().appendCodeblock(h.declaration, 'hanasql');
      return hint;
    });
  }

  dispose(): void {
    for (const d of this.subscriptions) d.dispose();
  }
}

/** `scriptLanguages`: the languages whose top level is a SQL script. */
export function registerParameterHints(selector: vscode.DocumentSelector, host: WorkspaceSchemaIndex, scriptLanguages: ReadonlySet<string>): vscode.Disposable {
  const provider = new ParameterHintsProvider(host, scriptLanguages);
  return vscode.Disposable.from(provider, vscode.languages.registerInlayHintsProvider(selector, provider));
}
