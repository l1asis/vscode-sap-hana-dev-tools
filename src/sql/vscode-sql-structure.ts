/**
 * The folding range and selection range providers of `sql-structure.ts` (docs/specs/diagnostics/sql-intellisense.md §17).
 */
import * as vscode from 'vscode';
import { isDesignTimeConfigOrKvMode } from './artifact-intellisense';
import { sqlFoldingRanges, sqlSelectionRanges } from './sql-structure';

const FOLD_KINDS = { comment: vscode.FoldingRangeKind.Comment, region: vscode.FoldingRangeKind.Region };

const foldingProvider: vscode.FoldingRangeProvider = {
  provideFoldingRanges(document, _context, token) {
    const text = document.getText();
    // without a result, VS Code folds by indentation, as in Classic key-value files before
    if (token.isCancellationRequested || isDesignTimeConfigOrKvMode(document.languageId, text)) return undefined;
    return sqlFoldingRanges(text, document.languageId).map((f) => new vscode.FoldingRange(f.start, f.end, f.kind && FOLD_KINDS[f.kind]));
  },
};

const selectionProvider: vscode.SelectionRangeProvider = {
  provideSelectionRanges(document, positions, token) {
    const text = document.getText();
    if (token.isCancellationRequested || isDesignTimeConfigOrKvMode(document.languageId, text)) return undefined;
    const found = sqlSelectionRanges(text, document.languageId, positions.map((p) => document.offsetAt(p)));
    return found.map((ranges, k) => {
      let outer: vscode.SelectionRange | undefined;
      for (const r of [...ranges].reverse()) outer = new vscode.SelectionRange(new vscode.Range(document.positionAt(r.start), document.positionAt(r.end)), outer);
      return outer ?? new vscode.SelectionRange(new vscode.Range(positions[k], positions[k]));
    });
  },
};

/** Independent of `hanasql.sql.enableIntelliSense`: `editor.folding` and `editor.foldingStrategy` control folding (§17.5). */
export function registerSqlStructure(selector: vscode.DocumentSelector): vscode.Disposable {
  return vscode.Disposable.from(
    vscode.languages.registerFoldingRangeProvider(selector, foldingProvider),
    vscode.languages.registerSelectionRangeProvider(selector, selectionProvider)
  );
}
