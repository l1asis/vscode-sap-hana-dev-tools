/**
 * Completion of the keywords of CDS, OData services and Classic roles in a running extension host
 * (docs/specs/diagnostics/sql-intellisense.md §2.16), and the cards of SQL functions in CDS (§2.15).
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { eventually, test } from './harness';

const labelOf = (item: vscode.CompletionItem): string => (typeof item.label === 'string' ? item.label : item.label.label);

/** The items at the `|` of `marked` that VS Code gets from all providers. */
async function itemsAt(language: string, marked: string, trigger?: string): Promise<vscode.CompletionItem[]> {
  const offset = marked.indexOf('|');
  const doc = await vscode.workspace.openTextDocument({ language, content: marked.replace('|', '') });
  const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', doc.uri, doc.positionAt(offset), trigger);
  return list.items;
}

test('completion offers the keywords that fit, with their cards', async () => {
  const cases: [string, string, string, RegExp][] = [
    ['hdbcds', 'entity E { | };', 'key', /^`{3}hana-artifact-syntax\nkey /],
    ['hdbdd', 'entity E { key id : | };', 'String', /SQL type: `NVARCHAR/],
    ['hdbdd', '@| entity E { key id : Integer; };', '@Catalog.tableType', /^`{3}hana-artifact-syntax\n/],
    ['xsodata', 'service { "a::T" as "T" | }', 'navigates', /^`{3}hana-artifact-syntax\n/],
    ['hdbrole', 'role a::R { package a.b: | }', 'REPO.READ', /^`{3}hana-artifact-syntax\n/],
  ];
  for (const [language, marked, label, expected] of cases) {
    await eventually(async () => {
      const items = (await itemsAt(language, marked)).filter((i) => labelOf(i) === label);
      assert.equal(items.length, 1, `${language}: ${marked}`);
      assert.match((items[0].documentation as vscode.MarkdownString).value, expected);
    });
  }
});

test('completion offers no keyword for a new name, and keeps the names of the file', async () => {
  const keywords = (items: vscode.CompletionItem[]): string[] => items.filter((i) => i.kind === vscode.CompletionItemKind.Keyword).map(labelOf);
  await eventually(async () => assert.ok(keywords(await itemsAt('hdbcds', 'entity E { | };')).includes('key')));
  assert.deepEqual(keywords(await itemsAt('hdbcds', 'entity E { key | };')), []);
  const labels = (await itemsAt('hdbcds', 'entity E { key id : Integer; note : String(9); }; view V as select from E { id } where n|')).map(labelOf);
  assert.ok(labels.includes('not') && labels.includes('note'), labels.join(', '));
  // the types of the file stand next to the primitive ones
  const types = (await itemsAt('hdbcds', 'type Amount : Integer; entity E { key id : Integer; sum : | };')).map(labelOf);
  assert.ok(types.includes('Amount') && types.includes('Decimal'), types.join(', '));
});

test('completion offers blocks, and VS Code inserts them with their tab stops', async () => {
  const cases: [string, string, string, string][] = [
    [
      'hdbdd',
      'view V as select from Orders |;',
      'mixin { } into { }',
      'view V as select from Orders mixin {\n    items : Association[0..*] to Items on items.order_id = $projection.id;\n} into {\n    id,\n    items\n};',
    ],
    [
      'xsodata',
      'service {\n    asso|\n}',
      'association … principal … dependent …',
      'service {\n    association "OrderItems"\n        principal "Orders"("ID") multiplicity "1"\n        dependent "Items"("ORDER_ID") multiplicity "*";\n}',
    ],
    ['hdbrole', 'role a::R {\n    pack|;\n}', 'package …: REPO.READ;', 'role a::R {\n    package my.pkg: REPO.READ;\n}'],
  ];
  for (const [language, marked, label, expected] of cases) {
    const item = await eventually(async () => {
      const found = (await itemsAt(language, marked)).filter((i) => labelOf(i) === label);
      assert.equal(found.length, 1, `${language}: ${marked}`);
      return found[0];
    });
    assert.equal(item.kind, vscode.CompletionItemKind.Snippet);
    assert.ok(item.insertText instanceof vscode.SnippetString);
    const document = await vscode.workspace.openTextDocument({ language, content: marked.replace('|', '') });
    const editor = await vscode.window.showTextDocument(document);
    editor.options = { tabSize: 4, insertSpaces: true };
    const range = item.range instanceof vscode.Range ? item.range : (item.range as { inserting: vscode.Range }).inserting;
    assert.ok(await editor.insertSnippet(item.insertText, range));
    assert.equal(document.getText().replace(/\r\n/g, '\n'), expected, label);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  }
});

test('the setting turns the blocks off, and the keywords stay', async () => {
  const config = vscode.workspace.getConfiguration('hanasql');
  const labels = async (): Promise<string[]> => (await itemsAt('hdbrole', 'role a::R { | }')).map(labelOf);
  await config.update('sql.blockSnippets', false, vscode.ConfigurationTarget.Global);
  try {
    await eventually(async () => assert.ok(!(await labels()).includes('package …: REPO.READ;')));
    assert.ok((await labels()).includes('package'));
  } finally {
    await config.update('sql.blockSnippets', undefined, vscode.ConfigurationTarget.Global);
  }
});

test('the settings of XS Advanced are neither offered nor accepted when XS Classic is the only target', async () => {
  const config = vscode.workspace.getConfiguration('hanasql');
  const labels = async (): Promise<string[]> => (await itemsAt('xsodata', 'service { } settings { | }')).map(labelOf);
  const doc = await vscode.workspace.openTextDocument({ language: 'xsodata', content: 'service { }\nsettings { limits max_records = 5; }\n' });
  const rules = (): unknown[] => vscode.languages.getDiagnostics(doc.uri).map((d) => (typeof d.code === 'object' ? d.code.value : d.code));
  await eventually(async () => assert.ok((await labels()).includes('limits')));
  await config.update('targetPlatforms', ['xsc'], vscode.ConfigurationTarget.Global);
  try {
    await eventually(async () => {
      const offered = await labels();
      assert.ok(offered.includes('support null') && !offered.includes('limits') && !offered.includes('hints'), offered.join(', '));
      assert.deepEqual(rules(), ['HANA-LINT-705']);
    });
  } finally {
    await config.update('targetPlatforms', undefined, vscode.ConfigurationTarget.Global);
  }
  await eventually(async () => {
    assert.ok((await labels()).includes('limits'));
    assert.deepEqual(rules(), []);
  });
});

test('a function in CDS has the card of SQL, and an element with its name that of the element', async () => {
  const content = 'entity E { key id : Integer; left : String(9); }; view V as select from E { left, upper(left) as up };';
  const cardsAt = async (word: string): Promise<string[]> => {
    const doc = await vscode.workspace.openTextDocument({ language: 'hdbcds', content });
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', doc.uri, doc.positionAt(content.indexOf(word)));
    return hovers.flatMap((h) => (h.contents as vscode.MarkdownString[]).map((c) => c.value));
  };
  await eventually(async () => {
    const cards = await cardsAt('upper(');
    assert.equal(cards.length, 1, JSON.stringify(cards));
    assert.match(cards[0], /UPPER/);
  });
  await eventually(async () => {
    const cards = await cardsAt('left :');
    assert.equal(cards.length, 1, JSON.stringify(cards));
    assert.match(cards[0], /_Column of E_/);
  });
});
