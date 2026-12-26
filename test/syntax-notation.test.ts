/**
 * The code blocks of the cards (docs/specs/diagnostics/sql-intellisense.md §2.14) and the grammar of the syntax notation
 * (docs/specs/grammars/sql-sqlscript.md §3.5).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { keywordForms } from '../src/sql/keyword-forms';
import { artifactSyntaxBlock, sqlBlock, syntaxBlock } from '../src/sql/card-text';
import { SQL_CURSOR_ATTRIBUTES, SQL_FUNCTIONS, SQL_GRAPH_BODY_FUNCTIONS, SQL_KEYWORD_ENTRIES, SQL_LIBRARY_MEMBERS, SQL_SYSTEM_VARIABLES } from '../src/sql/sql-catalog';
import { REPO_ROOT } from './helpers/samples';
import { tokenize } from './helpers/tm';

const PLACEHOLDER = 'variable.parameter.placeholder.hanasql-syntax';
const NOTATION = 'punctuation.definition.notation.hanasql-syntax';
/** The innermost scope of each part of `code`, which gives its color, without blanks. */
const parts = (code: string, scope = 'source.hanasql-syntax'): [string, string][] =>
  tokenize(scope, code).filter((t) => t.text.trim()).map((t) => [t.text.trim(), t.scopes.at(-1)!]);
const scopeOf = (code: string, part: string): string[] => parts(code).filter(([text]) => text === part).map(([, scope]) => scope);

/** The syntax lines that one card shows in a block, for each word and function of the catalogs. */
const LISTS: readonly (readonly string[])[] = [
  ...[...SQL_KEYWORD_ENTRIES, ...SQL_SYSTEM_VARIABLES, ...SQL_CURSOR_ATTRIBUTES].map((e) => (e.forms ? keywordForms(e).map((f) => f.syntax) : (e.syntax ?? []))),
  ...[...SQL_FUNCTIONS, ...SQL_GRAPH_BODY_FUNCTIONS, ...Object.values(SQL_LIBRARY_MEMBERS).flat()].map((f) => f.signatures.map((s) => `${s} -> ${f.returnType}`)),
].filter((lines) => lines.length > 0);

test('cards: every SQL code block comes from card-text.ts, and none has the language sql', () => {
  const files = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));
  const src = files(path.join(REPO_ROOT, 'src'));
  assert.ok(src.length > 100);
  assert.deepEqual(src.filter((file) => /(?:\\?`){3}(?:sql|hanasql)|appendCodeblock\([^\n]*'sql'/.test(fs.readFileSync(file, 'utf8'))), []);
});

test('cards: VS Code finds the languages of the code blocks by an alias, and they have a grammar', () => {
  const { contributes } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    contributes: { languages: { id: string; aliases?: string[] }[]; grammars: { language?: string; scopeName: string; path: string }[] };
  };
  for (const [block, scope] of [[sqlBlock('SELECT 1'), 'source.hanasql'], [syntaxBlock(['SELECT 1']), 'source.hanasql-syntax'], [artifactSyntaxBlock(['SELECT 1']), 'source.hana-artifact-syntax']]) {
    const language = /^`{3}(\S+)\nSELECT 1\n`{3}$/.exec(block)![1];
    assert.ok(contributes.languages.some((l) => l.id === language && l.aliases?.includes(language)), language);
    const grammar = contributes.grammars.find((g) => g.language === language);
    assert.equal(grammar?.scopeName, scope);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, grammar.path)), grammar.path);
  }
});

test('notation: a word in brackets has the color that it has outside', () => {
  const syntax = SQL_KEYWORD_ENTRIES.find((e) => e.name === 'SELECT')!.forms![0].syntax;
  assert.match(syntax, /\[WHERE .*\[OFFSET <n>\]\]/s);
  const [select] = scopeOf(syntax, 'SELECT');
  assert.match(select, /^keyword\./);
  for (const word of ['TOP', 'DISTINCT', 'FROM', 'WHERE', 'HAVING', 'LIMIT', 'OFFSET']) assert.deepEqual(scopeOf(syntax, word), [select], word);
  // after `]]`, too
  assert.deepEqual(scopeOf('SELECT [LIMIT <n> [OFFSET <n>]] FROM <tables>', 'FROM'), [select]);
});

test('notation: placeholders, punctuation, strings, quoted names and operators', () => {
  assert.deepEqual(parts('[<a b> | {<0 to 9>}, ...]'), [
    ['[', NOTATION], ['<a b>', PLACEHOLDER], ['|', NOTATION], ['{', NOTATION], ['<0 to 9>', PLACEHOLDER], ['}', NOTATION], [',', 'source.hanasql-syntax'], ['...', NOTATION], [']', NOTATION],
  ]);
  // inside parentheses, strings and quoted names
  for (const code of ['f(<value>)', "('<value>')", '"<value>"', 'HIERARCHY (SOURCE <value>)']) assert.deepEqual(scopeOf(code, '<value>'), [PLACEHOLDER], code);
  assert.ok(!parts("'$[0]' \"a[1]\"").some(([, scope]) => scope === NOTATION));
  // SQL that is no notation
  for (const code of ['a || b', 'a < b', 'a <> b', 'a <= 1 AND b >= 2', '-- <name> [a]']) assert.ok(!parts(code).some(([, scope]) => scope === PLACEHOLDER || scope === NOTATION), code);
});

test('notation: every placeholder of the catalogs is one placeholder, whatever word it has', () => {
  let count = 0;
  for (const line of LISTS.flat()) {
    const expected = line.match(/<[^<>\s=.][^<>]*>/g) ?? [];
    count += expected.length;
    assert.deepEqual(parts(line).filter(([, scope]) => scope === PLACEHOLDER).map(([text]) => text), expected, line);
  }
  assert.ok(count > 3000, String(count));
});

test('notation: a word that the SQL grammar colors only in a phrase has a color, too', () => {
  const clause = 'keyword.other.clause.hanasql';
  assert.deepEqual(scopeOf('CREATE TRIGGER <name> { BEFORE | AFTER } <event> ON <table>', 'AFTER'), [clause]);
  assert.deepEqual(scopeOf('ON { DELETE | UPDATE } { RESTRICT | CASCADE }', 'RESTRICT'), [clause]);
  // where the phrase is complete, the scope is the one of the SQL grammar
  assert.deepEqual(parts('ON DELETE SET NULL'), parts('ON DELETE SET NULL', 'source.hanasql'));
  // functions; names of parameters and columns; the words of a return type
  assert.deepEqual(scopeOf('EXPECT_EQ(IN actual <any>) -> VOID', 'EXPECT_EQ'), ['support.function.hanasql']);
  assert.deepEqual(scopeOf(':<table variable>.SEARCH((<columns>))', 'SEARCH'), ['support.function.hanasql']);
  const plain = (code: string): string => tokenize('source.hanasql-syntax', code).filter((t) => t.scopes.at(-1) === 'source.hanasql-syntax').map((t) => t.text).join('');
  assert.match(plain('SPLIT(IN VALUE NVARCHAR(5000)) -> TABLE (RESULT NVARCHAR(5000))'), /VALUE.*RESULT/);
  assert.match(plain('ABS(<num>) -> type of <num>'), /type of/);
});

test('notation: every upper-case word of the catalogs has a color, and no lower-case word', () => {
  // qualifier of a name; parameters and columns of library members before their type
  const names = /\bSYS(?=\.)|(?<=\b(?:IN|OUT|INOUT) |\bTABLE \()[A-Z_]+(?= (?:N?VARCHAR|INT|TABLE)\b)/g;
  let count = 0;
  for (const line of LISTS.flat()) {
    const tokens = tokenize('source.hanasql-syntax', line);
    const plain = tokens.filter((t) => t.scopes.at(-1) === 'source.hanasql-syntax').map((t) => t.text).join('\n');
    const inNames: string[] = line.match(names) ?? [];
    const uncolored: string[] = plain.match(/\b[A-Z][A-Z0-9_]*\b/g) ?? [];
    assert.deepEqual(uncolored.filter((word) => !inNames.includes(word)), [], line);
    count += line.match(/\b[A-Z][A-Z0-9_]+\b/g)?.length ?? 0;
    assert.deepEqual(tokens.filter((t) => /^(?:keyword|storage)\./.test(t.scopes.at(-1)!) && /^[a-z_]+$/.test(t.text)).map((t) => t.text), [], line);
  }
  assert.ok(count > 5000, String(count));
});

test('notation: no syntax line of a card changes the colors of the next one', () => {
  const colors = (code: string): string[] => parts(code).flatMap(([text, scope]) => [...text.replace(/\s/g, '')].map((c) => `${c} ${scope}`));
  for (const lines of LISTS) assert.deepEqual(colors(lines.join('\n')), lines.flatMap(colors), lines[0]);
});
