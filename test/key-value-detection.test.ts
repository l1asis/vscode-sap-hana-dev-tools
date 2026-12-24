/**
 * Key-value or SQL: how `.hdbtable`, `.hdbstructure`, `.hdbview` and `.hdbsequence` files are told apart, also while
 * their first assignment or statement is broken. Spec: docs/specs/artifacts/classic-kv-formatting.md §1.1.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { convertArtifactDirection } from '../src/analyzer/migrator';
import { extractSchemaObjects } from '../src/analyzer/schema-extract';
import { isKeyValueArtifact } from '../src/formatter/detect';
import { formatDocument, supportsRangeFormatting } from '../src/formatter/dispatch';

const DUAL = ['hdbtable', 'hdbstructure', 'hdbview', 'hdbsequence'];
const fmt = (languageId: string, text: string): string => formatDocument(languageId, text, {}, { tabSize: 4, insertSpaces: true, eol: '\n' });

const KEY_VALUE = [
  'table.schemaName = "S";',
  '/* a */ table // b\n . /* c */ schemaName -- d\n = "S";',
  'foo = 1;',
  // the first assignment is broken
  'table.schemaName "S";',
  'table.schemaName',
  'table. = "S";',
  'table.schemaName "S;\ntable.columns = [{name = "A";}];',
  'table.columns [{name = "A"; sqlType = INTEGER;}];',
  'public false;',
  'schema : "S";',
  '// c\nquery "SELECT 1 FROM DUMMY";',
  'increment_by 2;',
  // a later assignment tells it
  'shema "S";\nquery = "SELECT 1 FROM DUMMY";',
  'shema "S"\nquery = "SELECT 1 FROM DUMMY";',
  'publi false\nschema = "S";',
  'incremet_by 2\nmaxvalue = 5;',
  '= "S";\ntable.columns = [];',
  '"S";\nschema = "T";',
  'table schemaName = "S";\ntable.columns = [];',
  'colums [];\ntable.indexes = [];',
  'que\nschema = "S";',
  'tab\ntable.columns = [];',
];
const SQL = [
  '',
  '// c',
  'tab',
  'COLUMN TABLE "T" ("A" INT)',
  'TABLE "T" ("A" INT)',
  'VIEW "V" AS SELECT 1 FROM DUMMY',
  'SEQUENCE "S" START WITH 1 MAXVALUE 10',
  // the statement is broken
  'COLUM TABLE "T" (schema INT DEFAULT 1, public INT)',
  '"T" (query = 1; schema = 2)',
  'VIWE "V" AS SELECT id FROM t WHERE public = 1',
  'VIWE "V" AS SELECT id FROM t WHERE\n  id = 1 AND\n  schema = \'S\' OR query = "Q"',
  'VIWE "V" AS SELECT a.id FROM a JOIN b ON\n  schema = b.schema',
  'VIE "V" AS SELECT public FROM "T"',
  'SELECT id FROM t WHERE NOT cycles = 1',
  'minvalue 1 maxvalue 10',
];

test('a file with a broken first assignment is key-value, one with a broken statement is SQL', () => {
  for (const languageId of DUAL) {
    for (const text of KEY_VALUE) {
      assert.equal(isKeyValueArtifact(languageId, text), true, `${languageId}: ${text}`);
      assert.equal(supportsRangeFormatting(languageId, text), false, `${languageId}: ${text}`);
    }
    for (const text of SQL) {
      assert.equal(isKeyValueArtifact(languageId, text), false, `${languageId}: ${text}`);
      assert.equal(supportsRangeFormatting(languageId, text), true, `${languageId}: ${text}`);
      assert.equal(fmt(languageId, text), fmt('hanasql', text), 'formatted as SQL');
    }
  }
});

test('the suffix alone decides for every other language', () => {
  for (const languageId of ['hdbschema', 'hdbti', 'hdbtid', 'hdbtim', 'xshttpdest']) {
    assert.equal(isKeyValueArtifact(languageId, 'COLUMN TABLE "T" ("A" INT)'), true);
  }
  for (const languageId of ['hanasql', 'sql', 'hdbprocedure', 'hdbtabletype', 'hdbdd', 'json']) {
    assert.equal(isKeyValueArtifact(languageId, 'query = SELECT 1 FROM DUMMY;'), false);
  }
});

test('Format Document keeps the comments and the letter case of a broken file', () => {
  const cases: readonly (readonly [string, string, string])[] = [
    [
      'hdbtable',
      'table.schemaName "S";\n// the key\ntable.columns = [\n  {name = "A"; sqlType = INTEGER;}\n];\n',
      'table.schemaName "S";\n// the key\ntable.columns = [\n    { name = "A"; sqlType = INTEGER; }\n];\n',
    ],
    ['hdbstructure', 'table.schemaName "S"; // a\ntable.public=true; // b\n', 'table.schemaName "S"; // a\ntable.public = true; // b\n'],
    ['hdbview', 'schema "S"; // a\n// b\nquery="select 1 from dummy";\n', 'schema "S"; // a\n// b\nquery = "\n    SELECT 1\n    FROM dummy\n";\n'],
    ['hdbsequence', 'schema "S";\n// a\nstart_with=1; // b\ncycles=false;\n', 'schema "S";\n// a\nstart_with = 1; // b\ncycles = false;\n'],
  ];
  for (const [languageId, text, expected] of cases) {
    assert.equal(fmt(languageId, text), expected);
    assert.equal(fmt(languageId, expected), expected, 'idempotent');
  }
});

test('the index and the analysis read a broken file as key-value too', () => {
  const text = 'table.schemaName "S";\ntable.columns = [{name = "A"; sqlType = INTEGER;}];\n';
  const [table] = extractSchemaObjects({ text, languageId: 'hdbtable', file: 'mem://ws/T.hdbtable', root: 'mem://ws', path: 'T.hdbtable' });
  assert.deepEqual([table.name, table.columns?.map((c) => c.name)], ['T', ['A']]);
  const found = analyzeDocument({ text, languageId: 'hdbtable', filePath: 'T.hdbtable' });
  assert.deepEqual(
    found.filter((d) => d.category === 'syntax').map((d) => [d.ruleId, d.message]),
    [['HANA-SYN-022', "Expected '=' after key 'table.schemaName'."]]
  );
});

test('a conversion that would leave out a broken assignment is no QuickFix and says so', () => {
  for (const [languageId, ruleId, good] of [
    ['hdbtable', 'HANA-MIG-001', 'table.schemaName = "S";\ntable.columns = [{name = "A"; sqlType = INTEGER;}];'],
    ['hdbview', 'HANA-MIG-002', 'schema = "S";\nquery = "SELECT 1 FROM DUMMY";'],
    ['hdbsequence', 'HANA-MIG-003', 'schema = "S";\nincrement_by = 2;'],
    ['hdbstructure', 'HANA-MIG-006', 'table.schemaName = "S";\ntable.columns = [{name = "A"; sqlType = INTEGER;}];'],
  ] as const) {
    const fixes = (text: string): number | undefined =>
      analyzeDocument({ text, languageId, filePath: `T.${languageId}` }).find((d) => d.ruleId === ruleId)?.fixes?.length;
    const broken = good.replace(' =', '');
    assert.equal(fixes(good), 1, languageId);
    assert.equal(fixes(broken), 0, languageId);
    assert.doesNotMatch(convertArtifactDirection(good, languageId, 'toHdi')?.note ?? '', /misses/);
    assert.match(convertArtifactDirection(broken, languageId, 'toHdi')?.note ?? '', /misses a part of the file/);
  }
  // a broken field of a column
  const column = 'table.columns = [{name = "A"; sqlType INTEGER;}];';
  assert.match(convertArtifactDirection(column, 'hdbtable', 'toHdi')?.note ?? '', /misses a part of the file/);
});
