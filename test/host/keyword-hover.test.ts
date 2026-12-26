/**
 * Keyword cards in a running extension host (docs/specs/diagnostics/sql-intellisense.md §2.11, §2.14).
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { eventually, test } from './harness';

/** The card of the extension at the first `word` of `doc`. The first document of the language starts the extension, so it may take a moment. */
const card = (doc: vscode.TextDocument, word: string): Promise<vscode.MarkdownString> => eventually(async () => {
  const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', doc.uri, doc.positionAt(doc.getText().indexOf(word)));
  const cards = hovers.flatMap((h) => h.contents as vscode.MarkdownString[]).filter((c) => c.value.includes('```hanasql'));
  assert.equal(cards.length, 1, `cards of ${word}: ${JSON.stringify(hovers)}`);
  return cards[0];
});

/** Up to VS Code 1.85 the list is on the card from the start. */
const links = !/^1\.(?:7[5-9]|8[0-5])\./.test(vscode.version);
const LINK = /\[Show all \d+ uses\]\(command:hanasql\.showKeywordUses\?([^)]*)\)/;

test('the link on a keyword card lists all uses, and the cursor stays', async () => {
  const doc = await vscode.workspace.openTextDocument({ language: 'hanasql', content: 'SELECT a FROM t JOIN u ON t.a = u.a GROUP BY a HAVING a > 1;' });
  const editor = await vscode.window.showTextDocument(doc);
  editor.selection = new vscode.Selection(0, 3, 0, 5);
  const closed = await card(doc, 'ON ');
  if (!links) {
    assert.match(closed.value, /\*\*All \d+ uses\*\*/);
    assert.ok(!closed.isTrusted);
    return;
  }
  const link = LINK.exec(closed.value);
  assert.ok(link, closed.value);
  // the card may run this command alone, and shows no HTML
  assert.deepEqual(closed.isTrusted, { enabledCommands: ['hanasql.showKeywordUses'] });
  assert.ok(!closed.supportHtml);

  await vscode.commands.executeCommand('hanasql.showKeywordUses', ...(JSON.parse(decodeURIComponent(link[1])) as unknown[]));
  const open = await card(doc, 'ON ');
  assert.match(open.value, /\*\*All \d+ uses\*\*\n\n```hanasql-syntax\nJOIN <table> ON <condition>\n/);
  assert.doesNotMatch(open.value, LINK);
  assert.ok(!open.isTrusted);
  assert.deepEqual([editor.selection.anchor.character, editor.selection.active.character], [3, 5]);

  // another word with several uses closes it
  assert.match((await card(doc, 'SELECT')).value, LINK);
  assert.match((await card(doc, 'ON ')).value, LINK);
  // a card without other uses is not trusted
  const one = await card(doc, 'HAVING');
  assert.doesNotMatch(one.value, LINK);
  assert.ok(!one.isTrusted);
});

test('the link of a document that has changed does nothing', async () => {
  if (!links) return;
  const doc = await vscode.workspace.openTextDocument({ language: 'hanasql', content: 'SELECT a FROM t;' });
  const editor = await vscode.window.showTextDocument(doc);
  const [, args] = LINK.exec((await card(doc, 'SELECT')).value)!;
  assert.ok(await editor.edit((e) => e.insert(new vscode.Position(0, 0), '\n')));
  await vscode.commands.executeCommand('hanasql.showKeywordUses', ...(JSON.parse(decodeURIComponent(args)) as unknown[]));
  assert.match((await card(doc, 'SELECT')).value, LINK);
});

test('the languages of the code blocks are registered', async () => {
  const languages = await vscode.languages.getLanguages();
  for (const language of ['hanasql', 'hanasql-syntax']) assert.ok(languages.includes(language), language);
});
