/**
 * `$.import` resolution. Spec: docs/specs/diagnostics/xsjs-language-service.md §8.
 * The pure core; the VS Code providers use these functions on top of `vscode.workspace.findFiles`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'node:path';
import {
  docMarkdown,
  findXsjsImports,
  importArgumentAt,
  isCatalogLibrary,
  isSapDeliveredPackage,
  libraryChainAt,
  libraryPath,
  listLibraryMembers,
  memberAccessAt,
  pickNearest,
} from '../src/xsjs/imports';

const MAIN = [
  'var pricing = $.import("acme.shop.util", "pricing");',
  "$.import('acme.shop.util', 'tax');",
  'var total = pricing.net(10) + $.acme.shop.util.tax.rate;',
  'var same = a == $.import("x.y", "z");',
  'var s = "$.import(\\"no\\", \\"call\\")";',
  'pricing.',
  '',
].join('\n');

test('imports: calls, bindings, string ranges', () => {
  const imports = findXsjsImports(MAIN);
  assert.deepEqual(imports.map((i) => [i.packageName, i.libraryName, i.binding]), [
    ['acme.shop.util', 'pricing', 'pricing'],
    ['acme.shop.util', 'tax', undefined],
    ['x.y', 'z', undefined],
  ]);
  const [p] = imports;
  assert.equal(MAIN.slice(...p.packageRange), 'acme.shop.util');
  assert.equal(MAIN.slice(...p.libraryRange), 'pricing');
  assert.equal(MAIN.slice(p.callStart, p.callEnd), '$.import("acme.shop.util", "pricing")');
  assert.deepEqual(findXsjsImports('var a = $.import(pkg, "lib"); obj.$.import("a", "b");'), [], 'non-literal argument, member $');
});

test('imports: library path, catalog and SAP packages', () => {
  assert.equal(libraryPath('acme.shop.util', 'pricing'), 'acme/shop/util/pricing.xsjslib');
  assert.equal(libraryPath('sap.myapp.lib.XS-QGP', 'math'), 'sap/myapp/lib/XS-QGP/math.xsjslib');
  assert.ok(isCatalogLibrary('sap.hana.xs.libs.dbutils', 'procedures'));
  assert.ok(!isCatalogLibrary('acme.shop.util', 'pricing'));
  assert.ok(isSapDeliveredPackage('sap.hana.xs.i18n') && isSapDeliveredPackage('sap'));
  assert.ok(!isSapDeliveredPackage('sapling.util') && !isSapDeliveredPackage('acme.sap'));
});

test('imports: the nearest library file wins', () => {
  const p = (...s: string[]) => path.join('/w', ...s);
  const importer = p('app', 'web', 'main.xsjs');
  const far = p('old', 'acme', 'shop', 'util', 'pricing.xsjslib');
  const near = p('app', 'lib', 'acme', 'shop', 'util', 'pricing.xsjslib');
  assert.equal(pickNearest(importer, [far, near]), near);
  const deep = p('app', 'x', 'y', 'acme', 'shop', 'util', 'pricing.xsjslib');
  assert.equal(pickNearest(importer, [deep, near]), near, 'same common prefix: the shorter path');
  assert.equal(pickNearest(importer, []), undefined);
});

const LIB = [
  '/** Price after tax.',
  ' * @param amount net amount */',
  'function gross(amount, rate) {',
  '  var inner = 1;',
  '  function hidden() {}',
  '  return amount * (1 + rate);',
  '}',
  'var currency = "EUR", digits = 2;',
  'const LIMIT = { max: [1, 2] }, other = 3;',
  'let round = function (v) { return Math.round(v); };',
  'var obj = { notMember: 1 };',
  'if (debug) { var conditional = 1; }',
  '',
].join('\n');

test('library members: top-level declarations only, with kinds, parameters and docs', () => {
  const members = listLibraryMembers(LIB);
  assert.deepEqual(members.map((m) => [m.name, m.kind, m.keyword, m.params]), [
    ['gross', 'function', 'function', '(amount, rate)'],
    ['currency', 'variable', 'var', undefined],
    ['digits', 'variable', 'var', undefined],
    ['LIMIT', 'variable', 'const', undefined],
    ['other', 'variable', 'const', undefined],
    ['round', 'function', 'let', '(v)'],
    ['obj', 'variable', 'var', undefined],
    ['conditional', 'variable', 'var', undefined],
  ]);
  assert.equal(members[0].doc, 'Price after tax.\n@param amount net amount');
  assert.equal(LIB.slice(members[0].start, members[0].start + 5), 'gross');
  assert.ok(!members.some((m) => m.name === 'inner' || m.name === 'hidden' || m.name === 'notMember'));
});

test('library members: a card keeps text in angle brackets of the comment (§8.2 rule 5)', () => {
  assert.equal(docMarkdown('@param {Array<string>} ids'), '@param {Array\\<string>} ids');
  assert.equal(docMarkdown('@returns {Map<string, Array<Item>>} by <key>'), '@returns {Map<string, Array\\<Item>>} by \\<key>');
  assert.equal(docMarkdown('closes </key>'), 'closes \\</key>');
  // code spans, links, layout tags and comparisons stay as they are
  for (const same of ['`Array<string>`', '```\nArray<string>\n```', '<https://example.com/a>', 'First.<br>Second <b>bold</b>.<P>', 'a < b and c > d', 'a <b', '']) {
    assert.equal(docMarkdown(same), same);
  }
});

test('library members: var in top-level statement blocks and for heads is a member (§8.2 rule 4)', () => {
  const lib = [
    'if (mode === 1) { var fromIf = 1; let blockLet = 2; const blockConst = 3; } else if (x) { var fromElseIf = 1; } else { var fromElse = 2; }',
    'try { var fromTry = 1; } catch (e) { var fromCatch = 2; } finally { var fromFinally = 3; }',
    'for (var i = 0, n = 3; i < n; i++) { var fromFor = i; }',
    'for (var key in source) {}',
    'while (busy) { var fromWhile = 1; }',
    'do { var fromDo = 1; } while (again);',
    'switch (kind) { case 1: var fromCase = 1; break; default: { var fromNested = 2; } }',
    '{ var fromBare = 1; }',
    'if (flag) var noBraces = 1;',
    'if (a) { function blockFn() {} }',
    'var make = function () { if (b) { var inFunction = 1; } };',
    'function outer() { for (var j = 0; j < 1; j++) {} }',
    'var shape = { m: function () { var inMethod = 1; } };',
    'run(function () { var inCallback = 1; });',
    'items.forEach((x) => { var inArrow = x; });',
    '',
  ].join('\n');
  const names = listLibraryMembers(lib).map((m) => m.name);
  assert.deepEqual(names, [
    'fromIf', 'fromElseIf', 'fromElse', 'fromTry', 'fromCatch', 'fromFinally', 'i', 'n', 'fromFor', 'key', 'fromWhile',
    'fromDo', 'fromCase', 'fromNested', 'fromBare', 'noBraces', 'make', 'outer', 'shape',
  ]);
  const fromIf = listLibraryMembers(lib).find((m) => m.name === 'fromIf');
  assert.deepEqual([fromIf?.kind, fromIf?.keyword], ['variable', 'var']);
});

test('imports: the binding of an awaited call [XSA] async-xsjs', () => {
  const text = 'var lib = await $.import("acme.shop", "util");\nlib2 = await $.import("acme.shop", "other");\nobj.x = await $.import("a", "b");\n';
  assert.deepEqual(findXsjsImports(text).map((i) => i.binding), ['lib', 'lib2', undefined]);
});

test('member access: bound name and $.<package>.<library> chain', () => {
  const imports = findXsjsImports(MAIN);
  const atEnd = memberAccessAt(MAIN, MAIN.lastIndexOf('pricing.') + 'pricing.'.length, imports);
  assert.equal(atEnd?.imp.libraryName, 'pricing');
  assert.equal(atEnd?.member, '');
  const onNet = MAIN.indexOf('net(10)') + 1;
  const net = memberAccessAt(MAIN, onNet, imports);
  assert.deepEqual([net?.imp.libraryName, net?.member], ['pricing', 'net']);
  const onRate = MAIN.indexOf('rate;') + 2;
  const rate = memberAccessAt(MAIN, onRate, imports);
  assert.deepEqual([rate?.imp.libraryName, rate?.member], ['tax', 'rate']);
  assert.equal(memberAccessAt(MAIN, MAIN.indexOf('"no') + 2, imports), undefined, 'inside a string');
  assert.equal(memberAccessAt('foo.bar', 4, imports), undefined, 'not an import');
});

test('import arguments and library chains for go to definition', () => {
  const imports = findXsjsImports(MAIN);
  assert.equal(importArgumentAt(imports, MAIN.indexOf('shop.util') + 1)?.which, 'package');
  assert.equal(importArgumentAt(imports, MAIN.indexOf('"pricing"') + 2)?.which, 'library');
  assert.equal(importArgumentAt(imports, 0), undefined);
  const onTax = MAIN.indexOf('util.tax.rate') + 'util.t'.length;
  assert.equal(libraryChainAt(MAIN, onTax, imports)?.libraryName, 'tax');
  assert.equal(libraryChainAt(MAIN, MAIN.indexOf('shop.util.tax') + 2, imports), undefined, 'a package segment alone names no library');
});
