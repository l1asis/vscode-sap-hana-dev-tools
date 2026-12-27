/**
 * The blocks in completion of CDS, OData services and Classic roles, `docs/specs/diagnostics/sql-intellisense.md` §9.5.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { formatDocument } from '../src/formatter/dispatch';
import { ARTIFACT_BLOCK_SNIPPETS, type ArtifactBlockSnippet } from '../src/sql/artifact-block-snippets';
import { previewBlockSnippet } from '../src/sql/block-snippets';
import type { SqlCompletionCandidate } from '../src/sql/intellisense-core';
import { getKeywordCompletions } from '../src/sql/keyword-completion';
import { CDS, DDD, ODATA, ROLE } from './helpers/artifact-keyword-files';
import { REPO_ROOT } from './helpers/samples';
import { tokenize } from './helpers/tm';

// ---- helpers ----------------------------------------------------------------------------------------------------------

const VIEW = 'view … as select from … { }';
const ASSOCIATION = 'Association to … on …';
const MIXIN = 'mixin { } into { }';
const TECHNICAL = 'technical configuration { }';
const IDENTITY = 'generated … as identity (…)';
const POLICY = 'AccessPolicy … { role … { } }';
const LINK = 'association … principal … dependent …';
const NAVIGATES = 'navigates (… as …)';
const SETTINGS = 'settings { }';
const OBJECT = 'catalog sql object "…"."…": …;';
const PACKAGE = 'package …: REPO.READ;';

const LANGUAGES = ['hdbcds', 'hdbdd', 'xsodata', 'hdbrole'];

function itemsAt(languageId: string, marked: string, blocks?: boolean): readonly SqlCompletionCandidate[] {
  const offset = marked.indexOf('|');
  assert.ok(offset >= 0 && offset === marked.lastIndexOf('|'), marked);
  return getKeywordCompletions(languageId, marked.replace('|', ''), offset, blocks);
}

const blocksAt = (languageId: string, marked: string): string[] => itemsAt(languageId, marked).flatMap((i) => (i.kind === 'snippet' ? [i.label] : []));

function assertBlocks(languageId: string, cases: readonly (readonly [string, readonly string[]])[]): void {
  for (const [marked, expected] of cases) assert.deepEqual(blocksAt(languageId, marked), expected, `${languageId}: ${marked}`);
}

/** The file after the block `label` is picked at the `|`, with its defaults. */
function pick(languageId: string, marked: string, label: string): string {
  const item = itemsAt(languageId, marked).find((i) => i.label === label);
  assert.ok(item, `${languageId}: ${marked} offers ${label}`);
  const text = marked.replace('|', '');
  return text.slice(0, item.replaceStart) + previewBlockSnippet(item.insertText).replace(/\t/g, '    ') + text.slice(item.replaceEnd);
}

/** The code of `block` with each value of its choices in turn, the others at their defaults. */
function variants(block: ArtifactBlockSnippet): string[] {
  const code = block.body + block.end;
  const choices = [...code.matchAll(/\$\{\d+\|([^|]*)\|\}/g)];
  return [code, ...choices.flatMap((m) => m[1].split(',').map((value) => code.slice(0, m.index) + value + code.slice(m.index + m[0].length)))].map((c) =>
    previewBlockSnippet(c).replace(/\t/g, '    ')
  );
}

/** A formatted file around each block; `|` is the block, whose lines after the first get the indentation of its line. */
const HOSTS: Readonly<Record<string, string>> = {
  [VIEW]: 'context C {\n    |\n};\n',
  [ASSOCIATION]: 'entity E {\n    key id : Integer;\n    items : |\n};\n',
  [MIXIN]: 'view V as select from Orders |;\n',
  [TECHNICAL]: 'entity E {\n    key id : Integer;\n} |\n',
  [IDENTITY]: 'entity E {\n    key id : Integer |\n};\n',
  [POLICY]: '|\n',
  [LINK]: 'service {\n    |\n}\n',
  [NAVIGATES]: 'service {\n    "a::T" as "T" |;\n}\n',
  [SETTINGS]: 'service {\n    "a::T" as "T";\n}\n\n|\n',
  [OBJECT]: 'role a::R {\n    |\n}\n',
  [PACKAGE]: 'role a::R {\n    |\n}\n',
};
const MODIFICATION_HOST = 'service {\n    "a::T" as "T"\n        |;\n}\n';

function inHost(host: string, code: string): string {
  const at = host.indexOf('|');
  const indent = /^ */.exec(host.slice(host.lastIndexOf('\n', at) + 1))![0];
  return host.slice(0, at) + code.replace(/\n/g, `\n${indent}`) + host.slice(at + 1);
}

const E = 'entity E { key id : Integer; }; ';

// ---- the blocks -------------------------------------------------------------------------------------------------------

test('blocks: every entry starts with its keyword and has a text, and the labels of a language are unique', () => {
  for (const s of ARTIFACT_BLOCK_SNIPPETS) {
    const first = s.keyword.split(' ')[0];
    assert.equal(s.body.split(/\s|\[/)[0], first, s.label);
    assert.equal(s.label.split(' ')[0], first, s.label);
    assert.match(s.note, /^[A-Z][^]*\.$/, s.label);
    assert.doesNotMatch(previewBlockSnippet(s.body + s.end).replace('$projection', ''), /[$\\]/, s.label);
    // the tab stops are numbered in their order, without gaps
    const stops = [...new Set([...(s.body + s.end).matchAll(/\$\{(\d+)/g)].map((m) => Number(m[1])))];
    assert.deepEqual(stops, stops.map((_, k) => k + 1), s.label);
  }
  for (const language of LANGUAGES) {
    const labels = ARTIFACT_BLOCK_SNIPPETS.filter((s) => s.languages.includes(language)).map((s) => s.label);
    assert.ok(labels.length > 0 && new Set(labels).size === labels.length, language);
  }
});

test('blocks: no syntax finding, and nothing to format, with the defaults and every value of a choice', () => {
  let checked = 0;
  for (const s of ARTIFACT_BLOCK_SNIPPETS) {
    const host = HOSTS[s.label] ?? MODIFICATION_HOST;
    for (const languageId of s.languages) {
      assert.ok(blocksAt(languageId, host).includes(s.label), `${languageId}: ${s.label} is offered in its host`);
      for (const code of variants(s)) {
        const text = inHost(host, code);
        const syntax = analyzeDocument({ text, languageId }).filter((d) => d.ruleId.startsWith('HANA-SYN'));
        assert.deepEqual(syntax.map((d) => `${d.ruleId} ${d.message}`), [], `${s.label}:\n${text}`);
        assert.equal(formatDocument(languageId, text, {}, { tabSize: 4, insertSpaces: true }), text, `${languageId}: ${s.label}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 40, String(checked));
});

test('blocks: `settings` inside and after the service block, with and without a `;`', () => {
  const [code] = variants(ARTIFACT_BLOCK_SNIPPETS.find((s) => s.label === SETTINGS)!);
  const inside = 'service {\n    |\n}\n';
  const after = HOSTS[SETTINGS];
  const formatted = (text: string, ...marked: string[]): string => {
    const found = analyzeDocument({ text, languageId: 'xsodata' }).filter((d) => d.ruleId.startsWith('HANA-SYN'));
    assert.deepEqual(found.map((d) => `${d.ruleId} ${text.slice(d.start, d.end)}`), marked, text);
    return formatDocument('xsodata', text, {}, { tabSize: 4, insertSpaces: true });
  };
  // the block belongs after the service: the formatter does not move it, the finding has a QuickFix
  for (const text of [inHost(inside, code), inHost(inside, `${code};`)]) assert.equal(formatted(text, 'HANA-SYN-047 settings'), text);
  assert.equal(formatted(inHost(after, code)), inHost(after, code));
  assert.equal(formatted(inHost(after, `${code};`), 'HANA-SYN-047 ;'), inHost(after, code));
});

// ---- places -----------------------------------------------------------------------------------------------------------

test('CDS: the blocks where their keyword can stand', () => {
  for (const language of ['hdbcds', 'hdbdd'])
    assertBlocks(language, [
      ['context C { | }', [VIEW]],
      ['context C { vi| }', [VIEW]],
      ['context C { define | }', [VIEW]],
      ['entity E { items : | }', [ASSOCIATION]],
      ['entity E { items : asso| }', [ASSOCIATION]],
      [`${E}view V as select from E |`, [MIXIN]],
      [`${E}view V as select from E mixin { a : | } into { id };`, [ASSOCIATION]],
      ['context C { entity E { id : Integer; } | }', [VIEW, TECHNICAL]],
      ['entity E { id : Integer; } tech|', [TECHNICAL]],
    ]);
});

test('CDS: identity columns and access policies only in .hdbcds', () => {
  assertBlocks('hdbcds', [
    ['|', [VIEW, POLICY]],
    ['Acc|', [POLICY]],
    ['entity E { id : Integer | }', [IDENTITY]],
    ['entity E { id : Integer gen| }', [IDENTITY]],
  ]);
  assertBlocks('hdbdd', [
    ['|', [VIEW]],
    ['Acc|', []],
    ['entity E { id : Integer | }', []],
    ['entity E { id : Integer gen| }', []],
  ]);
});

test('CDS: no block for a new name, another meaning of the word, or the rest of a phrase', () => {
  for (const language of ['hdbcds', 'hdbdd'])
    assertBlocks(language, [
      ['view |', []],
      ['context |', []],
      ['entity E { | }', []],
      ['entity E { key | }', []],
      ['entity E { id : Association to | }', []],
      ['entity E { id : Integer; } technical |', []],
      ['entity E { id : Integer; } technical conf|', []],
      ['type T : |', []],
      [`${E}view V as select from E { id } |`, []],
      [`${E}view V as select from E { | }`, []],
      ['// vi|', []],
      ["@Comment: 'vi|", []],
    ]);
  assertBlocks('hdbcds', [
    // `view` of `extend view`
    ['extend |', []],
    ['extend vi|', []],
    ['context C { Acc| }', []],
    ['entity E { id : Integer generated | }', []],
    ['entity E { id : Integer default 1 | }', []],
  ]);
});

test('OData services: the statements and the clauses of an entity set', () => {
  const [create, update, remove] = ['create', 'update', 'delete'].map((m) => [`${m} using …`, `${m} events (…)`]);
  assertBlocks('xsodata', [
    ['|', []],
    ['service { | }', [LINK]],
    ['service { set| }', []],
    ['service { "a::T"; | }', [LINK]],
    ['service { "a::T"; } |', [SETTINGS]],
    ['service { "a::T"; } annotations { enable OData4SAP; } |', [SETTINGS]],
    ['service { "a::T" as "T" | }', [NAVIGATES, ...create, ...update, ...remove]],
    ['service { "a::T" as "T" navigates ("A" as "B") | }', [...create, ...update, ...remove]],
    ['service { "a::T" as "T" update forbidden | }', remove],
    ['service { "a::T" as "T" upd| }', update],
    ['service { association "A" principal "B"("ID") multiplicity "1" dependent "C"("ID") multiplicity "*" | }', [...create, ...update, ...remove]],
    // new names, strings and the rest of a clause
    ['service { association | }', []],
    ['service { "a::T" as | }', []],
    ['service { "a::T" as "T" create | }', []],
    ['service { "a::T" as "T" navigates | }', []],
    ['service { "|', []],
    ['service { "a::T"; } settings { | }', []],
  ]);
});

test('Classic roles: the statements, and none in a JSON role', () => {
  assertBlocks('hdbrole', [
    ['role a::R { | }', [OBJECT, PACKAGE]],
    ['role a::R { cat| }', [OBJECT]],
    ['role a::R { pack| }', [PACKAGE]],
    ['role a::R { package a: REPO.READ; | }', [OBJECT, PACKAGE]],
    ['|', []],
    ['role a::R { catalog | }', []],
    ['role a::R { package | }', []],
    ['role a::R { package a: | }', []],
    ['{ | }', []],
  ]);
  assertBlocks('hanasql', [['vi|', []]]);
});

test('every place of the test files: a block comes only with its keyword, and the keywords stay as they are', () => {
  let offered = 0;
  for (const [language, text] of [['hdbcds', CDS], ['hdbdd', DDD], ['xsodata', ODATA], ['hdbrole', ROLE]]) {
    for (let offset = 0; offset <= text.length; offset++) {
      const items = getKeywordCompletions(language, text, offset);
      const blocks = items.filter((i) => i.kind === 'snippet');
      offered += blocks.length;
      for (const { label, filterText } of blocks) assert.ok(items.some((i) => i.kind === 'keyword' && i.label === filterText), `${language}, ${offset}: ${label}`);
      assert.deepEqual(items.filter((i) => i.kind !== 'snippet'), getKeywordCompletions(language, text, offset, false), `${language}, ${offset}`);
    }
  }
  assert.ok(offered > 500, String(offered));
});

// ---- the item ---------------------------------------------------------------------------------------------------------

test('item: sorted after the keywords of the place and before the names of the file', () => {
  const sort = (c: SqlCompletionCandidate): string => `${c.sortPrefix}_${c.label}`;
  for (const [language, marked] of [
    ['hdbcds', '|'],
    ['hdbcds', 'entity E { id : | }'],
    ['hdbcds', `${E}view V as select from E |`],
    ['xsodata', 'service { "a::T" as "T" | }'],
    ['hdbrole', 'role a::R { | }'],
  ]) {
    const items = itemsAt(language, marked);
    const sorted = (kinds: readonly string[]): string[] => items.filter((c) => kinds.includes(c.kind)).map(sort).sort();
    const blocks = sorted(['snippet']);
    assert.ok(sorted(['keyword']).at(-1)! < blocks[0], marked);
    // the list keeps the order of the table
    assert.deepEqual(items.filter((c) => c.kind === 'snippet').map(sort), blocks, marked);
    for (const name of sorted(['text'])) assert.ok(blocks.at(-1)! < name, name);
  }
});

test('item: a snippet with its keyword as filter, the preview of the code and one sentence', () => {
  const item = itemsAt('xsodata', 'service { "a::T" as "T" nav|x }').find((i) => i.kind === 'snippet')!;
  assert.equal(item.isSnippet, true);
  assert.equal(item.filterText, 'navigates');
  assert.equal(item.insertText, 'navigates ("${1:OrderItems}" as "${2:Items}")');
  assert.equal(item.detail, 'OData service block');
  assert.match(item.documentation, /^```xsodata\nnavigates \("OrderItems" as "Items"\)\n```\n\n\S[^\n]*\.$/);
  // it replaces the whole word, as the keywords do
  assert.deepEqual([item.replaceStart, item.replaceEnd], [24, 28]);
  const mixin = itemsAt('hdbdd', `${E}view V as select from E |`).find((i) => i.label === MIXIN)!;
  assert.ok(mixin.insertText.includes('\\$projection.${5:id}'), mixin.insertText);
  assert.match(mixin.documentation, /^```hdbdd\nmixin \{\n\titems : Association\[0\.\.\*\] to Items on items\.order_id = \$projection\.id;\n\} into \{\n/);
});

test('item: the end is left out when it already follows the cursor', () => {
  const association = 'Association[0..*] to Items on items.order_id = id;';
  assert.equal(pick('hdbcds', 'entity E { items : |; };', ASSOCIATION), `entity E { items : ${association} };`);
  assert.equal(pick('hdbcds', 'entity E { items : | /* a; b */ ; };', ASSOCIATION), `entity E { items : ${association.slice(0, -1)} /* a; b */ ; };`);
  assert.equal(pick('hdbcds', 'entity E { items : | };', ASSOCIATION), `entity E { items : ${association} };`);
  assert.equal(pick('hdbrole', 'role a::R { pack| -- old\n; }', PACKAGE), 'role a::R { package my.pkg: REPO.READ -- old\n; }');
  assert.equal(pick('hdbrole', 'role a::R { pack| }', PACKAGE), 'role a::R { package my.pkg: REPO.READ; }');
  // the element list of the view stays the only one
  const view = pick('hdbcds', `${E}view V as select from E | { id };`, MIXIN);
  assert.match(view, /\} into \{ id \};$/);
  assert.deepEqual(analyzeDocument({ text: view, languageId: 'hdbcds' }).filter((d) => d.ruleId.startsWith('HANA-SYN')), []);
});

test('item: VS Code finds the language of the code block by an alias, and the first word of the code has a color', () => {
  const { contributes } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    contributes: { languages: { id: string; aliases?: string[] }[]; grammars: { language?: string; scopeName: string }[] };
  };
  for (const language of LANGUAGES) {
    const { aliases = [] } = contributes.languages.find((l) => l.id === language)!;
    assert.ok(aliases.some((a) => a.toLowerCase() === language), language);
    const { scopeName } = contributes.grammars.find((g) => g.language === language)!;
    for (const s of ARTIFACT_BLOCK_SNIPPETS.filter((b) => b.languages.includes(language))) {
      const [first] = tokenize(scopeName, previewBlockSnippet(s.body + s.end));
      assert.match(first.scopes.join(' '), /\b(?:keyword|storage|support)\./, `${language}: ${s.label}: ${first.text}`);
    }
  }
});

test('setting: without blocks, the keywords are still offered', () => {
  for (const [language, marked, keyword] of [
    ['hdbcds', '|', 'view'],
    ['xsodata', 'service { | }', 'association'],
    ['hdbrole', 'role a::R { | }', 'package'],
  ]) {
    const items = itemsAt(language, marked, false);
    assert.ok(items.some((i) => i.label === keyword) && items.every((i) => i.kind !== 'snippet'), marked);
  }
});
