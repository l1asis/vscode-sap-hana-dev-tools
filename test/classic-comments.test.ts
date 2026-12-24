/**
 * Comments in XS Classic key-value files: none is lost, wherever it stands.
 * Spec: docs/specs/artifacts/classic-kv-formatting.md §2.4, §4 rule 5, §5.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { formatClassicKv, kvTokenize } from '../src/formatter/classic-kv';
import { REPO_ROOT } from './helpers/samples';

const kv = (text: string, eol: '\n' | '\r\n' = '\n'): string => formatClassicKv(text, {}, { tabSize: 4, insertSpaces: true, eol });
/** The text formats to `expected`, which stays as it is. */
const formats = (text: string, expected: string): void => {
  assert.equal(kv(text), expected);
  assert.equal(kv(expected), expected, 'idempotent');
};

test('comments between `=` and the value stay there', () => {
  formats(
    'table.columns = // the columns\n[\n  {name = /* the key */ "A"; sqlType = INTEGER;}\n];\n',
    'table.columns = // the columns\n[\n    { name = /* the key */ "A"; sqlType = INTEGER; }\n];\n'
  );
  formats('x =\n/* a */ /* b */\n1;\n', 'x = /* a */ /* b */ 1;\n');
  formats('x = // a\n// b\n"v";\n', 'x = // a\n    // b\n    "v";\n');
  formats('x = /* a */ // b\n{ y = 1; };\n', 'x = /* a */ // b\n{ y = 1; };\n');
  formats('x = /* a\n   b */ 1;\n', 'x = /* a\n   b */ 1;\n');
  // a `//` comment expands its struct
  formats(
    'table.columns = [{name = // key\n"A"; sqlType = DATE;}];\n',
    'table.columns = [\n    {\n        name = // key\n            "A";\n        sqlType = DATE;\n    }\n];\n'
  );
  formats('import = [{keys = // filter\n["A" : "B"];}];\n', 'import = [\n    {\n        keys = // filter\n        [ "A" : "B" ];\n    }\n];\n');
  assert.equal(kv('x = // a\r\n1;\r\n', '\r\n'), 'x = // a\r\n    1;\r\n');
});

test('comments before embedded SQL stay there', () => {
  formats('query = /* q */ "select 1 from dummy";\n', 'query = /* q */ "\n    SELECT 1\n    FROM dummy\n";\n');
  formats('query = // q\n"select a, b from t";\n', 'query = // q\n    "\n    SELECT\n        a,\n        b\n    FROM t\n";\n');
});

test('comments in and after a key go behind the `=`', () => {
  formats('table /* a */ . /* b */ columns /* c */ = [];\n', 'table.columns = /* a */ /* b */ /* c */ [];\n');
  formats('x // a\n= 1;\n', 'x = // a\n    1;\n');
});

test('comments between a value and its separator go behind it', () => {
  formats('x = 1 /* a */ /* b */; // c\n', 'x = 1; /* a */ /* b */ // c\n');
  formats('x = 1 // a\n; // b\ny = 2;\n', 'x = 1; // a\n// b\ny = 2;\n');
  formats('x = 1\n// a\n;\n', 'x = 1;\n// a\n');
  formats('x = ["A" /* a */ /* b */, "B" // c\n, "C"];\n', 'x = [\n    "A", /* a */ /* b */\n    "B", // c\n    "C"\n];\n');
  formats('x = ["A"\n// b\n, "B"];\n', 'x = [\n    "A",\n    // b\n    "B"\n];\n');
  // a list without brackets
  formats('depends_on = "a" /* 1 */, /* 2 */ "b";\n', 'depends_on = [\n    "a", /* 1 */ /* 2 */\n    "b"\n];\n');
  formats('depends_on = "a", // 1\n;\n', 'depends_on = [\n    "a" // 1\n];\n');
});

test('comments around the `:` of a pair, a stray `,` and a missing value are kept', () => {
  formats('import = [{keys = ["A" /* 1 */ : /* 2 */ "B", "C" : "D"];}];\n', 'import = [\n    {\n        keys = [\n            "A" : "B", /* 1 */ /* 2 */\n            "C" : "D"\n        ];\n    }\n];\n');
  formats('x = ["A",\n// a\n, "B"\n];\n', 'x = [\n    "A",\n    // a\n    "B"\n];\n');
  formats('x = ["A",\n// a\n,\n];\n', 'x = [\n    "A"\n    // a\n];\n');
  formats('x = // a\n;\n', 'x = ; // a\n');
  formats('x = // a\n// b\ny = 1;\n', 'x = ; // a\n// b\ny = 1;\n');
  formats('x /* k */ = /* v */;\n', 'x = ; /* k */ /* v */\n');
});

test('a region without formatting in place of a value is kept', () => {
  formats('x = // hanasql-format off\n[1,2]\n// hanasql-format on\n;\ny=1;\n', 'x = // hanasql-format off\n[1,2]\n// hanasql-format on\n;\ny = 1;\n');
  formats('x = /* a */ /* hanasql-format off */ [1,2] /* hanasql-format on */;\n', 'x = /* a */ /* hanasql-format off */ [1,2] /* hanasql-format on */\n;\n');
});

test('text that is no assignment keeps its characters', () => {
  formats('table.schemaName "S"; // the schema\ntable.temporary=true;\n', 'table.schemaName "S"; // the schema\ntable.temporary = true;\n');
  formats(
    'table.columns [\n  {name = "A"; sqlType=DATE;},\n  // b\n  {name = "B";}\n];\ntable.temporary=true;\n',
    'table.columns [\n  {name = "A"; sqlType=DATE;},\n  // b\n  {name = "B";}\n];\ntable.temporary = true;\n'
  );
  // in a struct, and without its `]`
  formats(
    'import = [{ keys ["A" : "B"]; // k\nfile="a.csv"; }];\n',
    'import = [\n    {\n        keys ["A" : "B"]; // k\n        file = "a.csv";\n    }\n];\n'
  );
  formats('table.columns [\ntable.temporary=true;\n', 'table.columns [\ntable.temporary = true;\n');
});

const samples = path.join(REPO_ROOT, 'samples', 'xs-classic');
const sampleTexts = fs
  .readdirSync(samples)
  .filter((f) => /\.(?:hdbtable|hdbstructure|hdbti|hdbview|hdbsequence|hdbschema|xshttpdest)$/.test(f))
  .map((f) => [f, fs.readFileSync(path.join(samples, f), 'utf8').replace(/\r\n/g, '\n')] as const);
const MADE: readonly (readonly [string, string])[] = [
  ['made list', 'depends_on = "a", "b";\npublic=false\nschema = "S";\n'],
  ['made pairs', 'import = [{keys = ["A" : "B", "C" : "D"]; header = true;}, {file = "f";}];\n'],
  ['made nested', 'table.primaryKey = { pkcolumns = ["A", "B"]; indexType = B_TREE; };\ntable.columns = [];\n'],
  ['made broken', 'table.schemaName "S";\ntable.columns [{name = "A";}];\ntable.indexes = [{name "I"; unique = ;},, {}\n];\nx = ;\n'],
];

test('no comment is lost at any place of a Classic file, and the code stays the same', () => {
  assert.ok(sampleTexts.length >= 5);
  const isComment = (type: string): boolean => type === 'lineComment' || type === 'blockComment';
  // the layout of the SQL in a string depends on the length of its line
  const code = (text: string): string =>
    kvTokenize(text)
      .filter((t) => !isComment(t.type) && t.text !== ';' && t.text !== ',')
      .map((t) => (t.type === 'string' ? t.text.replace(/\s+/g, '') : t.text))
      .join(' ');
  for (const [name, text] of [...sampleTexts, ...MADE]) {
    const plain = code(kv(text));
    const places = [0, ...kvTokenize(text).map((t) => t.end)];
    const own = kvTokenize(text).filter((t) => isComment(t.type)).length;
    for (const comment of [' // zz\n', ' /* zz */ ', '\n/* zz */\n', '\n// zz\n', ' /* zz */ /* zz */ // zz\n']) {
      const added = comment.split('zz').length - 1;
      for (const at of places) {
        const label = `${name}: ${JSON.stringify(comment)} at ${at}`;
        const once = kv(text.slice(0, at) + comment + text.slice(at));
        const tokens = kvTokenize(once).filter((t) => isComment(t.type));
        const kept = tokens.filter((t) => /zz/.test(t.text)).length;
        // behind a `//` comment, the new one is a part of it
        if (kvTokenize(text).some((t) => t.type === 'lineComment' && t.end === at) && !comment.startsWith('\n')) {
          assert.ok(kept >= 1, label);
        } else {
          assert.equal(kept, added, label);
          assert.equal(tokens.length, own + added, label);
        }
        assert.equal(code(once), plain, label);
        assert.equal(kv(once), once, `idempotent, ${label}`);
      }
    }
  }
});
