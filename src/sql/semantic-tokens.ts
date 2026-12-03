/**
 * Semantic tokens provider for the SQL languages: R scopes for the part of a `LANGUAGE R | RLANG` routine body that the
 * TextMate grammar ends early `[XSC]` `[XSA]` `[HDI]`. Spec: docs/specs/grammars/sql-sqlscript.md §3.4.3.
 */
import * as vscode from 'vscode';
import { SQL_LANGUAGES } from '../formatter/dispatch';
import { R_TOKEN_TYPES, rBodySemanticTokens } from './r-body-tokens';

export const R_BODY_TOKENS_LEGEND = new vscode.SemanticTokensLegend([...R_TOKEN_TYPES]);

const TYPE_INDEX = new Map<string, number>(R_TOKEN_TYPES.map((type, i) => [type, i]));

class RBodySemanticTokensProvider implements vscode.DocumentSemanticTokensProvider {
  provideDocumentSemanticTokens(document: vscode.TextDocument): vscode.SemanticTokens {
    const builder = new vscode.SemanticTokensBuilder(R_BODY_TOKENS_LEGEND);
    for (const t of rBodySemanticTokens(document.getText())) {
      builder.push(t.line, t.character, t.length, TYPE_INDEX.get(t.type) ?? 0);
    }
    return builder.build();
  }
}

export function registerRBodySemanticTokens(): vscode.Disposable {
  return vscode.languages.registerDocumentSemanticTokensProvider(
    SQL_LANGUAGES.map((language) => ({ language })),
    new RBodySemanticTokensProvider(),
    R_BODY_TOKENS_LEGEND
  );
}
