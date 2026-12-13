/**
 * The semantic tokens provider in a running extension host (docs/specs/grammars/sql-sqlscript.md §3.4.3,
 * §3.4.5 – §3.4.7): the legend, the tokens of one document with SQL and R, the kinds of the objects of the fixture
 * workspace, and new kinds when the index changes.
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { eventually, test } from './harness';

/** `type[.modifier...] text` of each token of a document, as VS Code gets them. */
async function tokensOf(document: vscode.TextDocument): Promise<string[]> {
  const legend = await vscode.commands.executeCommand<vscode.SemanticTokensLegend | undefined>('vscode.provideDocumentSemanticTokensLegend', document.uri);
  const tokens = await vscode.commands.executeCommand<vscode.SemanticTokens | undefined>('vscode.provideDocumentSemanticTokens', document.uri);
  assert.ok(legend && tokens, 'a provider answers');
  const out: string[] = [];
  let line = 0;
  let character = 0;
  for (let i = 0; i < tokens.data.length; i += 5) {
    const [deltaLine, deltaStart, length, type, modifiers] = tokens.data.subarray(i, i + 5);
    line += deltaLine;
    character = deltaLine > 0 ? deltaStart : character + deltaStart;
    const names = [legend.tokenTypes[type], ...legend.tokenModifiers.filter((_, bit) => modifiers & (1 << bit))];
    out.push(`${names.join('.')} ${document.getText(new vscode.Range(line, character, line, character + length))}`);
  }
  return out;
}

const open = (content: string, language = 'hanasql'): Thenable<vscode.TextDocument> => vscode.workspace.openTextDocument({ language, content });

test('semantic tokens: symbols, objects of the index, names and split keywords', async () => {
  const document = await open(
    [
      'CREATE PROCEDURE p (IN iv INT) AS',
      'BEGIN',
      '  lt = SELECT type FROM orders JOIN open_orders ON 1 = 1 WHERE id = :iv ORDER BY id NULLS',
      '    LAST;',
      '  CALL p_load (:iv);',
      'END;',
    ].join('\n')
  );
  await eventually(async () =>
    assert.deepEqual(await tokensOf(document), [
      'parameter.declaration iv',
      'sqlTableVariable.declaration lt',
      'sqlName type',
      'sqlTable orders',
      'sqlView open_orders',
      'parameter :iv',
      'sqlKeyword NULLS',
      'sqlKeyword LAST',
      'sqlProcedure p_load',
      'parameter :iv',
    ])
  );
});

test('semantic tokens: one provider gives the R and the SQL tokens of a document', async () => {
  const document = await open('CREATE PROCEDURE p () LANGUAGE RLANG AS\nBEGIN\n  end\n  x <- 1\nEND;\nSELECT type FROM nowhere;');
  assert.deepEqual(await tokensOf(document), ['rCode end', 'rCode x', 'rOperator <-', 'rNumber 1', 'sqlName type', 'sqlObject nowhere']);
});

test('semantic tokens: none in a Classic key-value artifact', async () => {
  const document = await open('schema = "S";\nquery = "SELECT type FROM orders";', 'hdbview');
  assert.deepEqual(await tokensOf(document), []);
});

test('semantic tokens: the index gives an object its kind, and turning it off takes it away', async () => {
  const document = await open('SELECT a FROM late_table, orders;');
  await eventually(async () => assert.deepEqual(await tokensOf(document), ['sqlObject late_table', 'sqlTable orders']));
  const script = await open('CREATE TABLE late_table (a INT);');
  await eventually(async () => assert.deepEqual(await tokensOf(document), ['sqlTable late_table', 'sqlTable orders']));
  assert.equal(script.languageId, 'hanasql');

  const settings = vscode.workspace.getConfiguration('hanasql');
  await settings.update('sql.workspaceIndex', false, vscode.ConfigurationTarget.Workspace);
  try {
    await eventually(async () => assert.deepEqual(await tokensOf(document), ['sqlObject late_table', 'sqlObject orders']));
  } finally {
    await settings.update('sql.workspaceIndex', undefined, vscode.ConfigurationTarget.Workspace);
  }
  await eventually(async () => assert.deepEqual(await tokensOf(document), ['sqlTable late_table', 'sqlTable orders']));
});
