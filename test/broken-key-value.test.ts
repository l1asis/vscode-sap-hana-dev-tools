/**
 * XS Classic key-value files that are being typed: a list without its `]`, a struct without its `{`.
 * Spec: docs/specs/artifacts/classic-kv-formatting.md §2.3, §4, §5.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { convertArtifactDirection } from '../src/analyzer/migrator';
import { extractSchemaObjects } from '../src/analyzer/schema-extract';
import { formatClassicKv, kvTokenize, parseClassicKv } from '../src/formatter/classic-kv';
import { REPO_ROOT } from './helpers/samples';

const kv = (text: string, eol: '\n' | '\r\n' = '\n'): string => formatClassicKv(text, {}, { tabSize: 4, insertSpaces: true, eol });
/** The text formats to `expected`, which stays as it is. */
const formats = (text: string, expected: string): void => {
  assert.equal(kv(text), expected);
  assert.equal(kv(expected), expected, 'idempotent');
};

const NO_BRACE = 'table.columns = [\n{name = "A"; sqlType = INTEGER;},\nname = "B"; sqlType = INTEGER;},\n{name = "C"; sqlType = DATE;}\n];\n';
const NO_BRACKET = 'table.columns = [\n{name = "A"; sqlType = INTEGER;}\n// the key\ntable.primaryKey.pkcolumns = ["A"];\n';

test('a struct without its `{` keeps its text as one element of the list', () => {
  formats(
    NO_BRACE,
    'table.columns = [\n    { name = "A"; sqlType = INTEGER; },\n    name = "B"; sqlType = INTEGER;},\n    { name = "C"; sqlType = DATE; }\n];\n'
  );
  formats('table.columns = [\nname = "B"; }\n];\n', 'table.columns = [\n    name = "B"; }\n];\n');
  // `.hdbti`, a nested list, and lines of its own
  formats(
    'import = [\ntable = "T";\n  keys = ["A" : "B"];\n}, // first\n{ file = "a.csv"; }\n];\n',
    'import = [\n    table = "T";\n  keys = ["A" : "B"];\n}, // first\n    {\n        file = "a.csv";\n    }\n];\n'
  );
  assert.equal(kv('x = [\r\na = 1;\r\nb = 2; }\r\n];\r\n', '\r\n'), 'x = [\r\n    a = 1;\r\nb = 2; }\r\n];\r\n');
});

test('a list without its `]` ends before the next assignment', () => {
  formats('table.columns = [\n// the key\ntable.primaryKey.pkcolumns = ["A"];\n', 'table.columns = [\n// the key\ntable.primaryKey.pkcolumns = ["A"];\n');
  formats(NO_BRACKET, 'table.columns = [\n    { name = "A"; sqlType = INTEGER; }\n// the key\ntable.primaryKey.pkcolumns = ["A"];\n');
  const doc = parseClassicKv(NO_BRACKET);
  assert.deepEqual(doc.items.map((i) => (i.kind === 'assignment' ? i.keyPath.join('.') : i.kind)), ['table.columns', 'table.primaryKey.pkcolumns']);
  // in a struct, the `}` is the one of the struct
  formats(
    'import = [\n{ keys = [ "A" : "B" file = "a.csv"; },\n{ file = "b.csv"; }\n];\n',
    'import = [\n    {\n        keys = [\n            "A" : "B"\n        file = "a.csv";\n    },\n    {\n        file = "b.csv";\n    }\n];\n'
  );
});

test('the `;` of a list without its `]` is not added, and stays outside a comment', () => {
  formats('table.columns = [', 'table.columns = [\n');
  formats('x = [\n"A" // last\n', 'x = [\n    "A" // last\n');
  formats('x = [\n"A" // last\n;\ny = 1;\n', 'x = [\n    "A" // last\n;\ny = 1;\n');
  formats('x = [\n"A" /* last */\n;\n', 'x = [\n    "A" /* last */;\n');
});

test('every Classic sample without one of its tokens is read to its end and formats to a stable text', () => {
  const dir = path.join(REPO_ROOT, 'samples', 'xs-classic');
  const files = fs.readdirSync(dir).filter((f) => /\.(?:hdbtable|hdbstructure|hdbti|hdbview|hdbsequence|hdbschema|xshttpdest)$/.test(f));
  assert.ok(files.length >= 5, files.join());
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n');
    for (const t of kvTokenize(text)) {
      if (t.type !== 'punct') continue;
      const broken = text.slice(0, t.start) + text.slice(t.end);
      const once = kv(broken);
      assert.equal(kv(once), once, `${f} without '${t.text}' at ${t.start}`);
    }
  }
});

test('the index knows that the columns of a file that is being typed may be incomplete', () => {
  const read = (text: string, languageId = 'hdbtable') => {
    const [o] = extractSchemaObjects({ text, languageId, file: `mem://ws/T.${languageId}`, root: 'mem://ws', path: `T.${languageId}` });
    return { columns: o.columns?.map((c) => c.name), complete: o.columnsComplete, key: o.primaryKey };
  };
  assert.deepEqual(read(NO_BRACE.replace('name = "B"', '{name = "B"')), { columns: ['A', 'B', 'C'], complete: true, key: undefined });
  assert.deepEqual(read(NO_BRACE), { columns: ['A', 'C'], complete: false, key: undefined });
  assert.deepEqual(read(NO_BRACE, 'hdbstructure'), { columns: ['A', 'C'], complete: false, key: undefined });
  assert.deepEqual(read(NO_BRACKET), { columns: ['A'], complete: false, key: ['A'] });
});

test('HANA-MIG-001 has no QuickFix that would leave a column out', () => {
  const fixes = (text: string): number | undefined =>
    analyzeDocument({ text, languageId: 'hdbtable', filePath: 'T.hdbtable' }).find((d) => d.ruleId === 'HANA-MIG-001')?.fixes?.length;
  assert.equal(fixes('table.columns = [{name = "A"; sqlType = INTEGER;}];'), 1);
  assert.equal(fixes('table.schemaName = "S";'), 1);
  assert.equal(fixes(NO_BRACE), 0);
  assert.equal(fixes(NO_BRACKET), 0);
  assert.match(convertArtifactDirection(NO_BRACE, 'hdbtable', 'toHdi')?.note ?? '', /misses columns/);
  assert.match(convertArtifactDirection(NO_BRACE, 'hdbstructure', 'toHdi')?.note ?? '', /misses columns/);
  assert.equal(convertArtifactDirection('table.columns = [{name = "A"; sqlType = INTEGER;}];', 'hdbtable', 'toHdi')?.note, undefined);
});
