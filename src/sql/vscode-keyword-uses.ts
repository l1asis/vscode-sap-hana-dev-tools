/**
 * The link on the card of a keyword that shows all of its uses (docs/specs/diagnostics/sql-intellisense.md §2.11). VS Code
 * gives a card its height and its scroll range only when it draws it, so the link asks for the card once more, now with
 * the list.
 */
import * as vscode from 'vscode';
import type { KeywordUses } from './intellisense-core';

/** Shows the card of a keyword again with all of its uses. Only the link on a card runs it. */
const SHOW_KEYWORD_USES_COMMAND = 'hanasql.showKeywordUses';

/** The word whose card has the list, until the document changes or the pointer rests on another word with several uses. */
let expanded: { readonly uri: string; readonly version: number; readonly start: number } | undefined;

/**
 * The link to the command for the word at `start`. VS Code decodes the arguments of a link twice, which changes the `%` in
 * the URI of a document, so the URI is in Base64.
 */
const usesLink = (document: vscode.TextDocument, start: number): string => {
  const uri = Buffer.from(document.uri.toString()).toString('base64url');
  return `command:${SHOW_KEYWORD_USES_COMMAND}?${encodeURIComponent(JSON.stringify([uri, document.version, start]))}`;
};

/** `true` when the card of the word at `start` has the list. Forgets the choice for any other word. */
function hasAllUses(document: vscode.TextDocument, start: number): boolean {
  if (expanded?.uri === document.uri.toString() && expanded.version === document.version && expanded.start === start) return true;
  expanded = undefined;
  return false;
}

/**
 * VS Code 1.75 to 1.77 drop a card that trusts only some commands, and up to 1.85 an open card cannot be asked for again.
 * The list is on the card from the start there.
 */
const NO_LINKS = /^1\.(?:7[5-9]|8[0-5])\./.test(vscode.version);

/** How the cards of `document` lead to the other uses of a keyword. */
export const keywordUsesOf = (document: vscode.TextDocument): KeywordUses => ({
  shown: (start) => NO_LINKS || hasAllUses(document, start),
  link: (start) => usesLink(document, start),
});

/** The Markdown of a card. A card with the link may run its command and no other. */
export function keywordCard(markdown: string, link: boolean): vscode.MarkdownString {
  const card = new vscode.MarkdownString(markdown);
  if (link) card.isTrusted = { enabledCommands: [SHOW_KEYWORD_USES_COMMAND] };
  return card;
}

async function showKeywordUses(encodedUri: string, version: number, start: number): Promise<void> {
  const uri = Buffer.from(encodedUri, 'base64url').toString();
  const shows = (e: vscode.TextEditor | undefined): boolean => e?.document.uri.toString() === uri && e.document.version === version;
  const editor = [vscode.window.activeTextEditor, ...vscode.window.visibleTextEditors].find(shows);
  if (!editor) return;
  expanded = { uri, version, start };
  // VS Code shows the hover of the cursor only: the cursor goes to the word and back
  if (editor !== vscode.window.activeTextEditor) await vscode.window.showTextDocument(editor.document, { viewColumn: editor.viewColumn });
  const before = editor.selections;
  const at = editor.document.positionAt(start);
  editor.selection = new vscode.Selection(at, at);
  // with any other choice, VS Code moves the focus to the open card instead of asking for a new one
  await vscode.commands.executeCommand('editor.action.showHover', { focus: 'noAutoFocus' });
  editor.selections = before;
}

export const registerKeywordUses = (): vscode.Disposable => vscode.commands.registerCommand(SHOW_KEYWORD_USES_COMMAND, showKeywordUses);
