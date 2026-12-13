/**
 * Semantic tokens provider for the SQL languages: the R scopes of `r-body-tokens.ts` (docs/specs/grammars/sql-sqlscript.md
 * §3.4.3) and the SQL and SQLScript tokens of `sql-tokens.ts` (§3.4.5 – §3.4.7). One provider gives both: VS Code takes
 * the tokens of a single provider per document and never merges two.
 */
import * as vscode from 'vscode';
import { SQL_LANGUAGES } from '../formatter/dispatch';
import { isDesignTimeConfigOrKvMode } from './artifact-intellisense';
import { SQL_TEMPLATE_LANGUAGES } from './intellisense-core';
import { R_TOKEN_TYPES, rBodySemanticTokens } from './r-body-tokens';
import { indexResolver, SQL_OWN_TOKEN_TYPES, SQL_STANDARD_TOKEN_TYPES, SQL_TOKEN_MODIFIERS, sqlSemanticTokens } from './sql-tokens';
import type { WorkspaceSchemaIndex } from './vscode-schema-index';

/** The languages whose grammar is `source.hanasql` or includes it. */
const LANGUAGES: readonly string[] = [...new Set([...SQL_LANGUAGES, ...SQL_TEMPLATE_LANGUAGES, 'hdbmigrationtable'])];

const TOKEN_TYPES: readonly string[] = [...R_TOKEN_TYPES, ...SQL_STANDARD_TOKEN_TYPES, ...SQL_OWN_TOKEN_TYPES];
const LEGEND = new vscode.SemanticTokensLegend([...TOKEN_TYPES], [...SQL_TOKEN_MODIFIERS]);
const TYPE_INDEX: ReadonlyMap<string, number> = new Map(TOKEN_TYPES.map((type, i) => [type, i]));

/** Settings that change which objects the index and the system catalog give. */
const OBJECT_SETTINGS = ['hanasql.sql.workspaceIndex', 'hanasql.sql.systemObjects', 'hanasql.targetPlatforms', 'hanasql.analyze.targetPlatform'];

class SqlSemanticTokensProvider implements vscode.DocumentSemanticTokensProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly subscriptions: vscode.Disposable[] = [this.changed];
  readonly onDidChangeSemanticTokens = this.changed.event;

  constructor(private readonly host: WorkspaceSchemaIndex | undefined) {
    if (host) this.subscriptions.push(host.onDidChangeSignatures(() => this.changed.fire()));
    this.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (OBJECT_SETTINGS.some((s) => e.affectsConfiguration(s))) this.changed.fire();
      })
    );
  }

  provideDocumentSemanticTokens(document: vscode.TextDocument, token: vscode.CancellationToken): vscode.SemanticTokens | undefined {
    if (token.isCancellationRequested) return undefined;
    const text = document.getText();
    const builder = new vscode.SemanticTokensBuilder(LEGEND);
    const add = (line: number, character: number, length: number, type: string, modifiers = 0): void => {
      builder.push(line, character, length, TYPE_INDEX.get(type) ?? 0, modifiers);
    };
    // `schema = "S"; query = "SELECT ...";` is no SQL `[XSC]`
    if (isDesignTimeConfigOrKvMode(document.languageId, text)) return builder.build();
    const index = this.host?.isEnabled() ? this.host.index : undefined;
    const sql = sqlSemanticTokens(text, index && indexResolver(index));
    const r = rBodySemanticTokens(text);
    // both lists are sorted, and no SQL token lies in an R body
    let i = 0;
    for (const t of sql) {
      while (i < r.length && (r[i].line < t.line || (r[i].line === t.line && r[i].character < t.character))) {
        add(r[i].line, r[i].character, r[i].length, r[i].type);
        i++;
      }
      add(t.line, t.character, t.length, t.type, t.modifiers.reduce((bits, m) => bits | (1 << SQL_TOKEN_MODIFIERS.indexOf(m)), 0));
    }
    for (; i < r.length; i++) add(r[i].line, r[i].character, r[i].length, r[i].type);
    return builder.build();
  }

  dispose(): void {
    for (const d of this.subscriptions) d.dispose();
  }
}

/** `host`: the workspace schema index of the session, which gives the kinds of the objects that the text names. */
export function registerSqlSemanticTokens(host: WorkspaceSchemaIndex | undefined): vscode.Disposable {
  const provider = new SqlSemanticTokensProvider(host);
  return vscode.Disposable.from(
    provider,
    vscode.languages.registerDocumentSemanticTokensProvider(
      LANGUAGES.map((language) => ({ language })),
      provider,
      LEGEND
    )
  );
}
