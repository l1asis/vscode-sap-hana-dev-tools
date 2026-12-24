/**
 * `HANA-LINT-422`: foreign keys against the keys of the referenced table (`docs/specs/diagnostics/type-rules.md` §23),
 * and the certain keys of the index (`docs/specs/diagnostics/workspace-index.md` §2.10, §3.9, §4.4).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex } from '../src/analyzer/schema-index';
import { applyTextEdits, type AnalyzerOptions } from '../src/analyzer/types';
import { indexNames } from '../src/analyzer/workspace-analysis';

const extract = (path: string, text: string) =>
  extractSchemaContent({ text, languageId: path.endsWith('.sql') ? 'hanasql' : path.split('.')[1], file: path, root: '', path });

function indexOf(files: Readonly<Record<string, string>>, complete = true): SchemaIndex {
  const index = new SchemaIndex();
  for (const [path, text] of Object.entries(files)) index.set(path, extract(path, text));
  index.markComplete(complete);
  return index;
}

const FILES = {
  'orders.hdbtable': 'COLUMN TABLE "app::orders" (id INTEGER PRIMARY KEY, code NVARCHAR(10) UNIQUE, note NVARCHAR(20))',
  'lines.hdbtable': 'COLUMN TABLE lines (order_id INTEGER, pos INTEGER, sku INTEGER, lot INTEGER, PRIMARY KEY (order_id, pos), CONSTRAINT uq UNIQUE (sku, lot))',
  'log.hdbtable': 'COLUMN TABLE log (id INTEGER, note NVARCHAR(20))',
  'tags.hdbtable': 'COLUMN TABLE tags (id INTEGER, name NVARCHAR(20))',
  'tags_name.hdbindex': 'UNIQUE INDEX tags_name ON tags (name)',
  'app/classic.hdbtable':
    'table.schemaName = "SHOP";\ntable.tableType = COLUMNSTORE;\ntable.columns = [\n  {name = "ID"; sqlType = INTEGER;},\n  {name = "CODE"; sqlType = VARCHAR; length = 2; unique = true;}\n];\ntable.primaryKey.pkcolumns = ["ID"];',
  'm.hdbcds': 'namespace app; context m { entity Item { key id : Integer; label : String(3); }; entity Odd { key id : Integer; state : StateType; }; };',
  'v.hdbview': 'VIEW names AS SELECT id FROM "app::orders"',
  's.hdbsynonym': '{ "app::syn": { "target": { "object": "app::orders" } }, "app::far": { "target": { "object": "GONE", "schema": "REMOTE" } } }',
  'a/twice.hdbtable': 'COLUMN TABLE twice (a INTEGER)',
  'b/twice.hdbtable': 'COLUMN TABLE twice (a INTEGER PRIMARY KEY)',
  'flex.hdbtable': 'COLUMN TABLE flex (a INTEGER) WITH SCHEMA FLEXIBILITY',
  'remote.hdbvirtualtable': 'VIRTUAL TABLE remote (a INTEGER) AT "src"."db"."s"."t"',
  'one.sql':
    'CREATE COLUMN TABLE kept (id INTEGER, nr INTEGER);\nCREATE COLUMN TABLE late (id INTEGER, nr INTEGER);\nALTER TABLE late ADD PRIMARY KEY (id);\n' +
    'CREATE COLUMN TABLE elsewhere (id INTEGER);\nCREATE COLUMN TABLE indexed (id INTEGER);\nCREATE UNIQUE INDEX i ON indexed (id);\n' +
    'CREATE COLUMN TABLE before (id INTEGER);\nCREATE UNIQUE INDEX j ON before (id);\nRENAME TABLE before TO after;\n' +
    'CREATE COLUMN TABLE dropped (id INTEGER);\nDROP TABLE dropped;\nCREATE COLUMN TABLE copied LIKE kept;',
  'two.sql': 'ALTER TABLE elsewhere ADD CONSTRAINT pk PRIMARY KEY (id);',
};
const INDEXED: Partial<AnalyzerOptions> = { schemaIndex: indexOf(FILES), schemaIndexFile: 'me' };

const diagnose = (text: string, options: Partial<AnalyzerOptions> = INDEXED, languageId = 'hanasql') =>
  analyzeDocument({ languageId, text, options })
    .filter((d) => d.ruleId === 'HANA-LINT-422')
    .sort((a, b) => a.start - b.start);

/** `<span>: <message>` in text order. */
const findings = (text: string, options?: Partial<AnalyzerOptions>, languageId?: string): string[] =>
  diagnose(text, options, languageId).map((d) => {
    assert.equal(d.severity, 'error');
    return `${text.slice(d.start, d.end)}: ${d.message}`;
  });

const silent = (texts: readonly string[], options?: Partial<AnalyzerOptions>, languageId?: string): void => {
  for (const text of texts) assert.deepEqual(findings(text, options, languageId), [], text);
};

/** A table with the foreign key `fk`. */
const child = (fk: string): string => `CREATE COLUMN TABLE child (a INTEGER, b INTEGER, ${fk});`;
const NO_KEY = 'is no primary key or unique key of';
const SO = 'so a foreign key cannot reference it.';

test('HANA-LINT-422: the numbers of columns, with and without the index', () => {
  for (const options of [INDEXED, {}]) {
    assert.deepEqual(findings(child('FOREIGN KEY (a, b) REFERENCES missing (id)'), options), ['id: This foreign key has 2 columns, but references 1. Each column needs one referenced column.']);
    assert.deepEqual(findings('CREATE TABLE child (a INTEGER CONSTRAINT fk REFERENCES s.missing (id, "Pos") ON DELETE CASCADE);', options), [
      'id, "Pos": This foreign key has 1 column, but references 2. Each column needs one referenced column.',
    ]);
    assert.deepEqual(findings('ALTER TABLE child ADD CONSTRAINT fk FOREIGN KEY (a) REFERENCES missing (x, y);', options), ['x, y: This foreign key has 1 column, but references 2. Each column needs one referenced column.']);
    assert.deepEqual(findings('ALTER TABLE child ADD (c INTEGER REFERENCES missing (x, y));', options), ['x, y: This foreign key has 1 column, but references 2. Each column needs one referenced column.']);
    silent([child('FOREIGN KEY (a, b) REFERENCES missing (x, y)'), child('FOREIGN KEY (a, b) REFERENCES missing'), 'GRANT REFERENCES ON missing TO joe;'], options);
  }
  // without a list, the primary key of the table decides
  assert.deepEqual(findings(child('c INTEGER REFERENCES lines')), ['lines: This foreign key has 1 column, but the primary key of LINES has 2: (ORDER_ID, POS).']);
  silent([child('FOREIGN KEY (a, b) REFERENCES lines'), child('c INTEGER REFERENCES "app::orders"')]);
});

test('HANA-LINT-422: referenced columns that are no key', () => {
  assert.deepEqual(findings(child('c NVARCHAR(20) REFERENCES "app::orders" (note)')), [`note: (NOTE) ${NO_KEY} "app::orders", ${SO} Its keys: (ID), (CODE).`]);
  // a part of a key, and more than a key
  assert.deepEqual(findings(child('FOREIGN KEY (a) REFERENCES lines (order_id)')), [`order_id: (ORDER_ID) ${NO_KEY} LINES, ${SO} Its keys: (ORDER_ID, POS), (SKU, LOT).`]);
  assert.deepEqual(findings(child('FOREIGN KEY (a, b) REFERENCES "app::orders" (id, code)')), [`id, code: (ID, CODE) ${NO_KEY} "app::orders", ${SO} Its keys: (ID), (CODE).`]);
  assert.deepEqual(findings(child('FOREIGN KEY (a) REFERENCES log (id)')), [`id: (ID) ${NO_KEY} LOG, ${SO} It has neither.`]);
  assert.deepEqual(findings(child('FOREIGN KEY (a) REFERENCES "app::syn" (note)')), [`note: (NOTE) ${NO_KEY} "app::syn", ${SO} Its keys: (ID), (CODE).`]);
  assert.deepEqual(findings(child('FOREIGN KEY (a) REFERENCES "app::m.Item" ("label")')), [`"label": ("label") ${NO_KEY} "app::m.Item", ${SO} Its keys: ("id").`]);
  assert.deepEqual(findings(child('FOREIGN KEY (a) REFERENCES kept (nr)')), [`nr: (NR) ${NO_KEY} KEPT, ${SO} It has neither.`]);
  assert.deepEqual(findings(child('FOREIGN KEY (a) REFERENCES late (nr)')), [`nr: (NR) ${NO_KEY} LATE, ${SO} Its keys: (ID).`]);
  assert.deepEqual(findings(child('FOREIGN KEY (a, b) REFERENCES lines (order_id, "pos")')), ['"pos": LINES has no column "pos".']);
  silent([
    child('FOREIGN KEY (a) REFERENCES "app::orders" (id)'),
    child('FOREIGN KEY (a) REFERENCES "app::orders" ("CODE")'),
    child('FOREIGN KEY (a, b) REFERENCES lines (order_id, pos)'),
    // whether the order of the columns counts is not stated
    child('FOREIGN KEY (a, b) REFERENCES lines (pos, order_id)'),
    child('FOREIGN KEY (a, b) REFERENCES lines (lot, sku)'),
    child('FOREIGN KEY (a) REFERENCES tags (name)'),
    child('FOREIGN KEY (a) REFERENCES SHOP."app::classic" (code)'),
    child('FOREIGN KEY (a) REFERENCES "app::m.Item" ("id")'),
  ]);
});

test('HANA-LINT-422: no list and no primary key', () => {
  assert.deepEqual(findings(child('c INTEGER REFERENCES log')), ['log: LOG has no primary key, which a foreign key without referenced columns needs.']);
  assert.deepEqual(findings(child('FOREIGN KEY (a) REFERENCES tags ON UPDATE CASCADE')), ['tags: TAGS has no primary key, which a foreign key without referenced columns needs.']);
});

test('HANA-LINT-422: silent for tables whose keys are not certain', () => {
  const refs = ['missing', '"app::far"', 'names', 'twice', 'flex', 'remote', '"app::m.Odd"', 'elsewhere', 'indexed', 'after', 'dropped', 'copied'];
  silent(refs.flatMap((t) => [child(`FOREIGN KEY (a) REFERENCES ${t} (zz)`), child(`FOREIGN KEY (a) REFERENCES ${t}`)]));
  // no index, one that is not complete, and a key that the text adds
  silent([child('FOREIGN KEY (a) REFERENCES log (id)')], {});
  silent([child('FOREIGN KEY (a) REFERENCES log (id)')], { schemaIndex: indexOf(FILES, false), schemaIndexFile: 'me' });
  silent([
    `ALTER TABLE log ADD PRIMARY KEY (id);\n${child('FOREIGN KEY (a) REFERENCES log')}`,
    `CREATE UNIQUE INVERTED HASH INDEX i ON log (id);\n${child('FOREIGN KEY (a) REFERENCES log (id)')}`,
  ]);
  // while it is typed
  silent(['CREATE TABLE child (a INTEGER REFERENCES', 'CREATE TABLE child (a INTEGER REFERENCES log (', child('FOREIGN KEY (a, ) REFERENCES log (id)'), child('FOREIGN KEY (a) REFERENCES log (id,)'), child('FOREIGN KEY (a) REFERENCES log ()')]);
});

test('HANA-LINT-422: tables that the script creates', () => {
  const parent = 'CREATE COLUMN TABLE parent (id INTEGER, code INTEGER UNIQUE, nr INTEGER, PRIMARY KEY (id));\n';
  for (const options of [INDEXED, {}]) {
    assert.deepEqual(findings(`${parent}${child('FOREIGN KEY (a) REFERENCES parent (nr)')}`, options), [`nr: (NR) ${NO_KEY} PARENT, ${SO} Its keys: (ID), (CODE).`]);
    assert.deepEqual(findings('CREATE TABLE self (a INTEGER PRIMARY KEY, b INTEGER);\nALTER TABLE self ADD CONSTRAINT fk FOREIGN KEY (a) REFERENCES self (b);', options), [`b: (B) ${NO_KEY} SELF, ${SO} Its keys: (A).`]);
    assert.deepEqual(findings(`DROP TABLE log;\nCREATE TABLE log (id INTEGER);\n${child('FOREIGN KEY (a) REFERENCES log')}`, options), ['log: LOG has no primary key, which a foreign key without referenced columns needs.']);
    silent(
      [
        `${parent}${child('FOREIGN KEY (a) REFERENCES parent (code), FOREIGN KEY (b) REFERENCES parent')}`,
        'CREATE TABLE self (a INTEGER PRIMARY KEY, b INTEGER REFERENCES self (a));',
        `CREATE TABLE p (id INTEGER);\nALTER TABLE p ADD CONSTRAINT u UNIQUE (id);\n${child('FOREIGN KEY (a) REFERENCES p (id)')}`,
        `CREATE TABLE p (id INTEGER);\nCREATE UNIQUE INDEX i ON p (id);\n${child('FOREIGN KEY (a) REFERENCES p (id)')}`,
        `CREATE TABLE p (id INTEGER);\nALTER TABLE p ADD PRIMARY KEY USING INDEX i;\n${child('FOREIGN KEY (a) REFERENCES p')}`,
        `CREATE TABLE IF NOT EXISTS p (id INTEGER);\n${child('FOREIGN KEY (a) REFERENCES p')}`,
      ],
      options
    );
  }
});

test('HANA-LINT-422: HDI artifacts', () => {
  assert.deepEqual(findings('COLUMN TABLE child (a INTEGER REFERENCES log (id))', INDEXED, 'hdbtable'), [`id: (ID) ${NO_KEY} LOG, ${SO} It has neither.`]);
  assert.deepEqual(findings('CONSTRAINT fk ON child FOREIGN KEY (a) REFERENCES lines ON UPDATE CASCADE', INDEXED, 'hdbconstraint'), ['lines: This foreign key has 1 column, but the primary key of LINES has 2: (ORDER_ID, POS).']);
  assert.deepEqual(findings('CONSTRAINT fk ON child FOREIGN KEY (a, b) REFERENCES lines (pos)', {}, 'hdbconstraint'), ['pos: This foreign key has 2 columns, but references 1. Each column needs one referenced column.']);
  // the current version alone: a migration step changed an earlier one
  const migration = '== version=2\nCOLUMN TABLE child (a INTEGER REFERENCES log)\n\n== migration=2\nALTER TABLE child ADD (a INTEGER REFERENCES log);\n';
  assert.deepEqual(findings(migration, INDEXED, 'hdbmigrationtable'), ['log: LOG has no primary key, which a foreign key without referenced columns needs.']);
  assert.deepEqual(findings('DROP TABLE child;\nCOLUMN TABLE child (a INTEGER REFERENCES log)', INDEXED, 'hdbdropcreatetable').length, 1);
  silent(['COLUMN TABLE child (a INTEGER REFERENCES "app::orders", b INTEGER REFERENCES tags (name))'], INDEXED, 'hdbtable');

  // the table itself, with the unique index of another file
  const own = 'COLUMN TABLE tree (id INTEGER PRIMARY KEY, code INTEGER, up INTEGER REFERENCES tree (code))';
  const self = (files: Readonly<Record<string, string>>): Partial<AnalyzerOptions> => ({ schemaIndex: indexOf({ 'tree.hdbtable': own, ...files }), schemaIndexFile: 'tree.hdbtable' });
  assert.deepEqual(findings(own, self({}), 'hdbtable'), [`code: (CODE) ${NO_KEY} TREE, ${SO} Its keys: (ID).`]);
  silent([own], self({ 'tree_code.hdbindex': 'UNIQUE INDEX tree_code ON tree (code)' }), 'hdbtable');
  silent([own], {}, 'hdbtable');
});

test('HANA-LINT-422: QuickFixes name the keys of one column', () => {
  const fixed = (text: string): string[] => {
    const [d] = diagnose(text);
    assert.ok(d.fixes.every((f) => !f.isPreferred));
    return d.fixes.map((f) => `${f.title} -> ${applyTextEdits(text, f.edits)}`);
  };
  assert.deepEqual(fixed('ALTER TABLE c ADD FOREIGN KEY (a) REFERENCES "app::orders" (note);'), [
    'Reference "app::orders" (ID) -> ALTER TABLE c ADD FOREIGN KEY (a) REFERENCES "app::orders" (ID);',
    'Reference "app::orders" (CODE) -> ALTER TABLE c ADD FOREIGN KEY (a) REFERENCES "app::orders" (CODE);',
  ]);
  assert.deepEqual(fixed('ALTER TABLE c ADD FOREIGN KEY (a) REFERENCES tags ON DELETE CASCADE;'), ['Reference TAGS (NAME) -> ALTER TABLE c ADD FOREIGN KEY (a) REFERENCES tags (NAME) ON DELETE CASCADE;']);
  assert.deepEqual(fixed('ALTER TABLE c ADD FOREIGN KEY (a) REFERENCES log (id);'), []);
  assert.deepEqual(fixed('ALTER TABLE c ADD FOREIGN KEY (a, b) REFERENCES lines (pos, lot);'), []);
});

test('workspace index: a key that a script adds changes the signature, and foreign keys read the names', () => {
  const table = 'CREATE TABLE t (id INTEGER);';
  assert.deepEqual([...changedSignatureNames(extract('a.sql', table), extract('a.sql', `${table}\nCREATE UNIQUE INDEX i ON t (id);`))], ['T']);
  assert.deepEqual([...changedSignatureNames(undefined, extract('a.sql', 'ALTER TABLE "app::t" ADD PRIMARY KEY (id);'))], ['t']);
  for (const [text, languageId] of [['CONSTRAINT fk ON child FOREIGN KEY (a) REFERENCES "app::orders"', 'hdbconstraint'], ['COLUMN TABLE child (a INTEGER REFERENCES "app::orders")', 'hdbtable']]) {
    const names = indexNames(text, languageId);
    assert.ok(names?.has('orders') && names.has('*'), languageId);
  }
  assert.deepEqual([...(indexNames('COLUMN TABLE child (a INTEGER)', 'hdbtable') ?? [])], ['CHILD']);
});
