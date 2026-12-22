/**
 * Folding and Expand Selection of SQL in a running extension host (docs/specs/diagnostics/sql-intellisense.md §17).
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { test } from './harness';

const open = (language: string, content: string): Thenable<vscode.TextDocument> => vscode.workspace.openTextDocument({ language, content });

test('SQL folds by structure, with the kinds of comments and regions', async () => {
  const doc = await open('hanasql', '-- region a\n-- b\n-- c\nDO BEGIN\nIF 1 = 1 THEN\nCOMMIT;\nEND IF;\nEND;\n-- endregion');
  const found = await vscode.commands.executeCommand<vscode.FoldingRange[]>('vscode.executeFoldingRangeProvider', doc.uri);
  const { Comment, Region } = vscode.FoldingRangeKind;
  assert.deepEqual(found.map((f) => [f.start, f.end, f.kind]), [
    [0, 8, Region],
    [1, 2, Comment],
    [3, 6, undefined],
    [4, 5, undefined],
  ]);
});

test('a Classic key-value artifact keeps the folding by indentation', async () => {
  const doc = await open('hdbtable', 'table.schemaName = "S";\ntable.columns = [\n  {name = "A"; sqlType = INTEGER;}\n];');
  const found = await vscode.commands.executeCommand<vscode.FoldingRange[]>('vscode.executeFoldingRangeProvider', doc.uri);
  // the provider gives no result, and VS Code folds the indented line
  assert.deepEqual(found.map((f) => [f.start, f.end]), [[1, 2]]);
});

test('Expand Selection steps through the structure', async () => {
  const text = 'SELECT a, f(b.c) FROM t;';
  const doc = await open('hanasql', text);
  const [first] = await vscode.commands.executeCommand<vscode.SelectionRange[]>('vscode.executeSelectionRangeProvider', doc.uri, [doc.positionAt(text.indexOf('c)'))]);
  const steps: string[] = [];
  for (let r: vscode.SelectionRange | undefined = first; r; r = r.parent) steps.push(doc.getText(r.range));
  assert.deepEqual([...new Set(steps)], ['c', 'b.c', '(b.c)', 'f(b.c)', 'a, f(b.c)', 'SELECT a, f(b.c)', 'SELECT a, f(b.c) FROM t', text]);
});
