/**
 * XSDS entities in a running extension host (docs/specs/diagnostics/xsjs-language-service.md §9): the providers read
 * the workspace index and answer next to those of VS Code's TypeScript service.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vscode from 'vscode';
import { eventually, test } from './harness';

const MODEL = `namespace acme.shop;
context Sales {
  entity Parcel { key id : Integer; weight : Integer; target : Association to Depot; };
  entity Depot { key code : String(4); city : String(40); };
};
`;
const modelUri = (): vscode.Uri => vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, 'db', 'src', 'shop.hdbcds');

const labelOf = (item: vscode.CompletionItem): string => (typeof item.label === 'string' ? item.label : item.label.label);
/** An `xsjs` document with the text around the cursor `|`, and the position of the cursor. */
async function at(code: string): Promise<[vscode.Uri, vscode.Position]> {
  const offset = code.lastIndexOf('|');
  const doc = await vscode.workspace.openTextDocument({ language: 'xsjs', content: code.slice(0, offset) + code.slice(offset + 1) });
  return [doc.uri, doc.positionAt(offset)];
}
async function complete(code: string): Promise<vscode.CompletionItem[]> {
  return (await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', ...(await at(code)))).items;
}

const IMPORT = 'var XSDS = $.import("sap.hana.xs.libs.dbutils", "xsds");\n';
const PARCEL = `${IMPORT}var Parcel = XSDS.$importEntity("acme.shop", "Sales.Parcel");\nvar parcel = Parcel.$get({ id: 1 });\n`;

test('XSDS: the strings of $importEntity and $defineEntity complete the objects of the index', async () => {
  fs.writeFileSync(modelUri().fsPath, MODEL);
  await eventually(async () => assert.ok((await complete(`${IMPORT}XSDS.$importEntity("|")`)).some((i) => labelOf(i) === 'acme.shop')));
  const entities = await complete(`${IMPORT}XSDS.$importEntity("acme.shop", "|")`);
  for (const name of ['Sales', 'Sales.Depot', 'Sales.Parcel']) assert.equal(entities.filter((i) => labelOf(i) === name).length, 1, name);
  const orders = (await complete(`${IMPORT}XSDS.$defineEntity("Orders", "|")`)).find((i) => labelOf(i) === 'ORDERS');
  assert.equal(orders?.insertText, '\\"ORDERS\\"');
  assert.equal(orders?.detail, 'table · 3 columns · db/src/ORDERS.hdbtable');
});

test('XSDS: an instance completes the fields of its entity once', async () => {
  const items = await complete(`${PARCEL}parcel.|`);
  for (const name of ['id', 'weight', 'target']) {
    const fields = items.filter((i) => labelOf(i) === name && i.kind !== vscode.CompletionItemKind.Text);
    assert.equal(fields.length, 1, name);
  }
  assert.ok((await complete(`${PARCEL}parcel.target.|`)).some((i) => labelOf(i) === 'city' && i.kind === vscode.CompletionItemKind.Field));
});

test('XSDS: the keys of an object argument and the fields of an added association complete once', async () => {
  const keys = await complete(`${PARCEL}Parcel.$query().$project({ id: true, | })`);
  for (const name of ['weight', 'target']) assert.equal(keys.filter((i) => labelOf(i) === name && i.kind !== vscode.CompletionItemKind.Text).length, 1, name);
  assert.ok(!keys.some((i) => labelOf(i) === 'id' && i.kind === vscode.CompletionItemKind.Field), 'a key already there');
  assert.ok((await complete(`${PARCEL}Parcel.$get({ target: { | } })`)).some((i) => labelOf(i) === 'city' && i.kind === vscode.CompletionItemKind.Field));
  const added = `${IMPORT}var Depot = XSDS.$getEntity("acme.shop::Sales.Depot");\nvar Parcel = XSDS.$importEntity("acme.shop", "Sales.Parcel", { stops: { $association: { $entity: Depot, $viaBacklink: "code" } } });\n`;
  assert.ok((await complete(`${added}Parcel.$get({ id: 1 }).stops[0].|`)).some((i) => labelOf(i) === 'city' && i.kind === vscode.CompletionItemKind.Field));
  assert.ok((await complete(`${IMPORT}XSDS.$getEntity("|")`)).some((i) => labelOf(i) === 'acme.shop::Sales.Depot'));
});

test('XSDS: hover and Go to Definition on an entity string and on a field', async () => {
  const code = `${PARCEL}parcel.weight = 2;`;
  for (const [marker, name, card] of [['Sales.|Parcel', 'Parcel', 'TABLE "acme.shop::Sales.Parcel"'], ['parcel.we|ight', 'weight', '_Column of "acme.shop::Sales.Parcel"_']]) {
    const [uri, position] = await at(code.replace(marker.replace('|', ''), marker));
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', uri, position);
    const texts = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value)));
    assert.ok(texts.some((t) => t.includes(card)), `${marker}: ${texts.join('\n')}`);
    const links = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', uri, position);
    const found = links.flatMap((l) => ('targetUri' in l ? [l] : [])).filter((l) => l.targetUri.path.endsWith('/db/src/shop.hdbcds'));
    assert.equal(found.length, 1, marker);
    assert.equal((await vscode.workspace.openTextDocument(found[0].targetUri)).getText(found[0].targetRange), name);
  }
});

test('XSDS: hanasql.xsjs.enableIntelliSense and hanasql.sql.workspaceIndex turn the names off', async () => {
  for (const setting of ['xsjs.enableIntelliSense', 'sql.workspaceIndex']) {
    const config = vscode.workspace.getConfiguration('hanasql');
    const offered = async (): Promise<boolean> => (await complete(`${IMPORT}XSDS.$defineEntity("Orders", "|")`)).some((i) => labelOf(i) === 'ORDERS');
    await config.update(setting, false, vscode.ConfigurationTarget.Workspace);
    try {
      await eventually(async () => assert.equal(await offered(), false, setting));
    } finally {
      await config.update(setting, undefined, vscode.ConfigurationTarget.Workspace);
    }
    await eventually(async () => assert.equal(await offered(), true, setting));
  }
});
