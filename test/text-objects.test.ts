/**
 * The table types and tables that an SQL text creates itself (`docs/specs/diagnostics/type-rules.md` §6.4, objects that
 * the text creates): the rules of the type model and `HANA-LINT-009` read them with and without the workspace index,
 * `HANA-PERF-023` with it, and a name whose definition is not certain stays unknown.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { codeTokens } from '../src/analyzer/schema-tokens';
import { textObjects } from '../src/analyzer/text-objects';

/** Another file with an object of the same name and other columns: the text's own definition counts. */
const OTHER = new SchemaIndex();
for (const [path, text] of Object.entries({
  'tt_stock.hdbtabletype': 'TYPE tt_stock AS TABLE (code NVARCHAR(5), note NVARCHAR(5), extra DATE)',
  'stock.hdbtable': 'COLUMN TABLE stock (code NVARCHAR(5), note NVARCHAR(5))',
})) {
  OTHER.set(path, extractSchemaContent({ text, languageId: path.split('.').pop()!, file: path, root: '', path }));
}

/** `<rule>@<covered text>` of the findings of `rules`, in text order. */
function summary(text: string, index: SchemaIndex | undefined, rules = /^HANA-LINT-(?:4\d\d|009)$/): string[] {
  const options = index ? { schemaIndex: index, schemaIndexFile: 'me.sql' } : {};
  return analyzeDocument({ text, languageId: 'sql', options })
    .filter((d) => rules.test(d.ruleId))
    .sort((a, b) => a.start - b.start)
    .map((d) => `${d.ruleId}@${text.slice(d.start, d.end)}`);
}

/** The findings of `text`, the same without the index and with one that holds other objects of the same names. */
function findings(text: string, rules?: RegExp): string[] {
  const without = summary(text, undefined, rules);
  assert.deepEqual(summary(text, OTHER, rules), without, text);
  return without;
}

const TYPE = 'CREATE TYPE tt_stock AS TABLE (id INTEGER, qty INTEGER, checked TIME);\n';
const TABLE = 'CREATE COLUMN TABLE stock (id INTEGER PRIMARY KEY, qty INTEGER, checked TIME);\n';
const proc = (params: string, body: string): string => `CREATE PROCEDURE p_stock (${params}) LANGUAGE SQLSCRIPT AS\nBEGIN\n  ${body}\nEND;`;

test('the rules read a table type that the script creates', () => {
  const cases: Array<[string, string, string]> = [
    ['IN it tt_stock, OUT ev INTEGER', 'ev = :it;', 'HANA-LINT-407@it'],
    ['OUT et tt_stock', "INSERT INTO :et VALUES (1, 'many', CURRENT_TIME);", "HANA-LINT-408@'many'"],
    ['IN it tt_stock, OUT ev TIMESTAMP', 'ev = ADD_NANO100(:it.checked[1], 1);', 'HANA-LINT-411@:it.checked[1]'],
    ['OUT et tt_stock', 'INSERT INTO :et VALUES (1, 2);', 'HANA-LINT-412@(1, 2)'],
    ['OUT et tt_stock', 'et = SELECT 1 AS id, 2 AS amount, CURRENT_TIME AS checked FROM dummy;', 'HANA-LINT-414@amount'],
    ['IN it tt_stock, OUT ev INTEGER', 'SELECT MAX(amount) INTO ev FROM :it;', 'HANA-LINT-415@amount'],
    ['OUT ev INTEGER', 'DECLARE lt tt_stock;\n  ls = SELECT id FROM o ORDER BY id;\n  lt = SELECT id FROM :ls;\n  ev = :lt.id[1];', 'HANA-LINT-009@:lt.id[1]'],
  ];
  for (const [params, body, expected] of cases) {
    assert.ok(findings(TYPE + proc(params, body)).includes(expected), `${expected}: ${findings(TYPE + proc(params, body)).join()}`);
    // after the routine, and written as a delimited name
    assert.ok(findings(`${proc(params, body)}\n${TYPE.replace('tt_stock', '"TT_STOCK"')}`).includes(expected), expected);
  }
});

test('a correct script has no findings', () => {
  const body = [
    'et = SELECT id, qty, checked FROM stock WHERE qty > 0;',
    'INSERT INTO :et VALUES (1, 2, CURRENT_TIME);',
    'lt = SELECT s.id FROM stock AS s JOIN :et AS e ON e.id = s.id;',
  ].join('\n  ');
  assert.deepEqual(findings(TYPE + TABLE + proc('OUT et tt_stock', body)), []);
});

test('a table that the script creates: queries, LIKE, and as the type of a parameter', () => {
  assert.deepEqual(findings(`${TABLE}SELECT id, amount FROM stock;`), ['HANA-LINT-415@amount']);
  assert.deepEqual(findings(`CREATE TABLE app.stock (id INTEGER);\nSELECT amount FROM stock; SELECT amount FROM app.stock;`), [
    'HANA-LINT-415@amount',
    'HANA-LINT-415@amount',
  ]);
  assert.deepEqual(findings(TABLE + proc('OUT ev INTEGER', 'DECLARE lt TABLE LIKE stock;\n  INSERT INTO :lt VALUES (1, 2);')), ['HANA-LINT-412@(1, 2)']);
  assert.deepEqual(findings(TABLE + proc('OUT ev INTEGER', "DECLARE lv LIKE stock.qty;\n  lv = 'many';")), ["HANA-LINT-408@'many'"]);
  assert.deepEqual(findings(TABLE + proc('OUT et stock', 'INSERT INTO :et VALUES (1, 2);')), ['HANA-LINT-412@(1, 2)']);
  // It is not certain that a parameter of the table's type has the hidden column.
  assert.deepEqual(findings(`CREATE TABLE stock (id INTEGER, qty INTEGER HIDDEN);\n${proc('OUT et stock', 'INSERT INTO :et VALUES (1, 2, 3);')}`), []);
});

test('HANA-PERF-023: the columns and keys of a table that the script creates', () => {
  const reported = (text: string): string[] => summary(text, OTHER, /^HANA-PERF-023$/);
  const sales = 'CREATE COLUMN TABLE sales (id INTEGER, region NVARCHAR(4));\n';
  const query = (where: string): string => `${sales}${TABLE}SELECT * FROM sales s, stock t WHERE ${where};`;
  assert.deepEqual(reported(query('t.qty = 1')), ['HANA-PERF-023@stock t']);
  assert.deepEqual(reported(query('t.id = 1')), []);
  assert.deepEqual(reported(query('qty = 1')), ['HANA-PERF-023@stock t']);
  const unique = query('t.qty = 1').replace('qty INTEGER', 'qty INTEGER UNIQUE');
  assert.deepEqual(reported(unique), []);
  const list = query('t.id = 1 AND t.qty = 2').replace('id INTEGER PRIMARY KEY, qty INTEGER, checked TIME', 'id INTEGER, qty INTEGER, PRIMARY KEY (qty, id)');
  assert.deepEqual(reported(list), []);
  // without the index, the query alone does not tell a key
  assert.deepEqual(summary(query('t.id = 1'), undefined, /^HANA-PERF-023$/), ['HANA-PERF-023@stock t']);
  // a key that the script may have dropped
  assert.deepEqual(reported(`${query('t.id = 1')}\nALTER TABLE stock DROP PRIMARY KEY;`), ['HANA-PERF-023@stock t']);
});

test('HANA-LINT-009: a table type of the script with a search key', () => {
  const body = 'ls = SELECT id, qty, checked FROM o ORDER BY qty;\n  et = SELECT * FROM :ls;\n  ev = :et.id[1];';
  const text = TYPE + proc('OUT et tt_stock, OUT ev INTEGER', body);
  assert.deepEqual(findings(text), ['HANA-LINT-009@:et.id[1]']);
  assert.deepEqual(findings(text.replace('checked TIME);', 'checked TIME) SQLSCRIPT SEARCH KEY (id);')), []);
});

test('a name whose definition is not certain is unknown', () => {
  const query = 'SELECT amount FROM stock;';
  const uncertain: Array<[string, string]> = [
    ['created twice', `${TABLE}${TABLE}${query}`],
    ['created in two schemas', `CREATE TABLE a.stock (id INTEGER);\nCREATE TABLE b.stock (amount INTEGER);\n${query}`],
    ['altered before it is created', `ALTER TABLE stock ADD (amount INTEGER);\n${TABLE}${query}`],
    ['altered in a routine', `${TABLE}CREATE PROCEDURE p AS BEGIN\n  ALTER TABLE stock ADD (note INTEGER);\nEND;\n${query}`],
    ['renamed', `${TABLE}RENAME TABLE stock TO old_stock;\n${query}`],
    ['the target of a rename', `${TABLE}RENAME TABLE new_stock TO stock;\n${query}`],
    ['also a view', `${TABLE}CREATE VIEW stock AS SELECT 1 AS amount FROM dummy;\n${query}`],
    ['only if it does not exist', `${TABLE.replace('TABLE', 'TABLE IF NOT EXISTS')}${query}`],
    ['changed by dynamic SQL', `${TABLE}DO BEGIN\n  EXEC 'ALTER TABLE "STOCK" ADD (amount INTEGER)';\nEND;\n${query}`],
    ['from a query', `CREATE TABLE stock AS (SELECT * FROM other);\n${query}`],
    ['a column list without types', `CREATE TABLE stock (id, qty) AS (SELECT a, b FROM other);\n${query}`],
    ['like another table', `CREATE TABLE stock LIKE other;\n${query}`],
    ['a flexible table', `CREATE COLUMN TABLE stock (id INTEGER) WITH SCHEMA FLEXIBILITY;\n${query}`],
    ['a list without its end', `${query}\nCREATE TABLE stock (id INTEGER, qty INTEGER`],
    ['a name given twice', `CREATE TABLE stock (id INTEGER, id INTEGER);\n${query}`],
    ['another schema is set', `${TABLE}SET SCHEMA archive;\n${query}`],
    ['another schema is named', `CREATE TABLE app.stock (id INTEGER);\nSELECT amount FROM archive.stock;`],
  ];
  for (const [name, text] of uncertain) assert.deepEqual(findings(text, /^HANA-LINT-415$/), [], name);
  // What does not touch the table leaves it known.
  for (const other of [
    'SET SCHEMA app;\n',
    'DROP TABLE other;\n',
    'ALTER TABLE other ADD (stock INTEGER);\n',
    "COMMENT ON TABLE stock IS 'all depots';\n",
    'TRUNCATE TABLE stock;\n',
    'CREATE INDEX stock_qty ON stock (qty);\n',
  ]) {
    assert.deepEqual(findings(`${other}${TABLE}${query}`, /^HANA-LINT-415$/), ['HANA-LINT-415@amount'], other);
  }
});

test('a DROP before the definition or after the last use leaves the name known', () => {
  const query = 'SELECT amount FROM stock;\n';
  const known: Array<[string, string]> = [
    ['dropped first', `DROP TABLE stock;\n${TABLE}${query}`],
    ['dropped if it exists', `DROP TABLE IF EXISTS stock CASCADE;\n${TABLE}${query}`],
    ['dropped twice', `DROP VIEW stock;\nDROP TABLE stock RESTRICT;\n${TABLE}${query}`],
    ['other statements between', `SET SCHEMA app;\nDROP TABLE stock;\nDROP TABLE other;\nCREATE TABLE other (id INTEGER);\n${TABLE}${query}`],
    ['dropped at the end', `${TABLE}${query}DROP TABLE stock;\nDROP TABLE other;`],
    ['dropped first and at the end', `DROP TABLE stock;\n${TABLE}${query}DROP TABLE IF EXISTS stock`],
    ['the same schema', `DROP TABLE app.stock;\nCREATE TABLE app.stock (id INTEGER);\n${query}DROP TABLE app.stock;`],
    ['changed after the drop', `DROP TABLE stock;\n${TABLE}ALTER TABLE stock ADD (place INTEGER);\n${query}`],
    ['a copy that takes the name', `DROP TABLE stock;\nCREATE TABLE fresh (id INTEGER);\nRENAME TABLE fresh TO stock;\n${query}`],
  ];
  for (const [name, text] of known) assert.deepEqual(findings(text, /^HANA-LINT-415$/), ['HANA-LINT-415@amount'], name);

  const unknown: Array<[string, string]> = [
    ['named before the drop', `SELECT id FROM stock;\nDROP TABLE stock;\n${TABLE}${query}`],
    ['a routine that saw the earlier table', `${proc('OUT ev INTEGER', 'SELECT COUNT(*) INTO ev FROM stock;')}\nDROP TABLE stock;\n${TABLE}${query}`],
    ['named after the last drop', `${TABLE}DROP TABLE stock;\n${query}`],
    ['named between two drops', `DROP TABLE stock;\nSELECT id FROM stock;\nDROP TABLE stock;\n${TABLE}${query}`],
    ['created again', `DROP TABLE stock;\n${TABLE}${query}DROP TABLE stock;\nCREATE TABLE stock (amount INTEGER);\n${query}`],
    ['dropped in a block', `DO BEGIN\n  DROP TABLE stock;\nEND;\n${TABLE}${query}`],
    ['dropped in a block after the use', `${TABLE}${query}DO BEGIN\n  DROP TABLE stock;\nEND;`],
    ['dropped by dynamic SQL', `DO BEGIN\n  EXEC 'DROP TABLE stock';\nEND;\n${TABLE}${query}`],
    ['created in a block', `DROP TABLE stock;\nDO BEGIN\n  CREATE TABLE stock (id INTEGER);\nEND;\n${query}`],
    ['another schema', `DROP TABLE app.stock;\n${TABLE}${query}`],
    ['another schema at the end', `${TABLE}${query}DROP TABLE app.stock;`],
    ['another kind at the end', `${TABLE}${query}DROP VIEW stock;`],
    ['altered between', `DROP TABLE stock;\nALTER TABLE stock ADD (amount INTEGER);\n${TABLE}${query}`],
    ['renamed to it between', `DROP TABLE stock;\nRENAME TABLE other TO stock;\n${TABLE}${query}`],
    ['a drop without its end', `DROP TABLE stock ${TABLE}${query}`],
    ['only dropped', `DROP TABLE stock;\n${query}`],
    ['only if it does not exist', `DROP TABLE stock;\n${TABLE.replace('TABLE', 'TABLE IF NOT EXISTS')}${query}`],
  ];
  for (const [name, text] of unknown) assert.deepEqual(findings(text, /^HANA-LINT-415$/), [], name);

  // a table type, and the other rules
  const body = proc('OUT et tt_stock', 'INSERT INTO :et VALUES (1, 2);');
  assert.deepEqual(findings(`DROP TYPE tt_stock;\n${TYPE}${body}\nDROP PROCEDURE p_stock;\nDROP TYPE tt_stock;`), ['HANA-LINT-412@(1, 2)']);
  assert.deepEqual(findings(`${TYPE}${body}\nDROP TABLE tt_stock;`), []);
  assert.deepEqual(findings(`DROP TABLE stock;\n${TABLE}INSERT INTO stock VALUES (1, 'many');`), ["HANA-LINT-412@(1, 'many')"]);
  assert.deepEqual(findings(`DROP TABLE stock;\n${TABLE}INSERT INTO stock VALUES (1, 'many', NULL);`), ["HANA-LINT-408@'many'"]);
});

test('the changes of a table that the script creates, applied in their order', () => {
  const columns = (changes: string, query: string): string[] => findings(`${TABLE}${changes}${query}`, /^HANA-LINT-415$/);
  assert.deepEqual(columns('ALTER TABLE stock ADD (amount INTEGER, note NVARCHAR(10)) ONLINE;\n', 'SELECT amount, note, place FROM stock;'), ['HANA-LINT-415@place']);
  assert.deepEqual(columns('ALTER TABLE stock DROP (qty, checked);\n', 'SELECT id, qty FROM stock;'), ['HANA-LINT-415@qty']);
  assert.deepEqual(columns('RENAME COLUMN stock.qty TO amount;\n', 'SELECT qty, amount FROM stock;'), ['HANA-LINT-415@qty']);
  assert.deepEqual(columns('RENAME TABLE stock TO goods;\n', 'SELECT place FROM goods; SELECT place FROM stock;'), ['HANA-LINT-415@place']);
  assert.deepEqual(columns('ALTER TABLE stock PRELOAD ALL;\n', 'SELECT place FROM stock;'), ['HANA-LINT-415@place']);
  // with schema flexibility an insert or update may add columns
  assert.deepEqual(columns('ALTER TABLE stock ENABLE SCHEMA FLEXIBILITY;\n', "INSERT INTO stock (id, place) VALUES (1, 'a'); UPDATE stock SET shelf = 'b';"), []);
  assert.deepEqual(columns('ALTER TABLE stock DISABLE SCHEMA FLEXIBILITY;\n', 'INSERT INTO stock (id, place) VALUES (1, 2);'), ['HANA-LINT-415@place']);
  // several in a row, each on the table as the one before left it
  const steps = 'ALTER TABLE stock ADD (place NVARCHAR(4));\nRENAME COLUMN stock.place TO shelf;\nALTER TABLE stock DROP (checked);\nRENAME TABLE stock TO goods;\n';
  assert.deepEqual(columns(steps, 'SELECT id, qty, shelf, place, checked FROM goods;'), ['HANA-LINT-415@place', 'HANA-LINT-415@checked']);

  // the types that `ALTER` gives
  const like = (changes: string, value: string): string[] => findings(`${TABLE}${changes}${proc('OUT ev INTEGER', `DECLARE lv LIKE stock.qty;\n  lv = '${value}';`)}`);
  assert.deepEqual(like('', 'ab'), ["HANA-LINT-408@'ab'"]);
  assert.deepEqual(like('ALTER TABLE stock ALTER (qty NVARCHAR(2));\n', 'ab'), []);
  assert.deepEqual(like('ALTER TABLE stock ALTER (qty NVARCHAR(2));\n', 'abc'), ["HANA-LINT-408@'abc'"]);
  assert.deepEqual(like('ALTER TABLE stock ALTER (qty NVARCHAR(2), checked ALTER PAGE LOADABLE);\n', 'abc'), ["HANA-LINT-408@'abc'"]);

  // what leaves the name unknown
  const unknown: Array<[string, string]> = [
    ['a column that it has', 'ALTER TABLE stock ADD (qty INTEGER);\n'],
    ['a column without a type', 'ALTER TABLE stock ADD (place);\n'],
    ['a constraint in a column list', 'ALTER TABLE stock ADD (CONSTRAINT c UNIQUE (qty));\n'],
    ['a key in an ALTER list', 'ALTER TABLE stock ALTER (qty INTEGER UNIQUE);\n'],
    ['a column that it lacks', 'ALTER TABLE stock DROP (place);\n'],
    ['a key column dropped', 'ALTER TABLE stock DROP (id);\n'],
    ['every column dropped', 'ALTER TABLE stock DROP (id, qty, checked);\n'],
    ['a rename to a column that it has', 'RENAME COLUMN stock.qty TO id;\n'],
    ['a second primary key', 'ALTER TABLE stock ADD PRIMARY KEY (qty);\n'],
    ['another schema', 'ALTER TABLE app.stock ADD (place INTEGER);\n'],
    ['an unknown clause', 'ALTER TABLE stock DROP PARTITION 1;\n'],
    ['something after the list', 'ALTER TABLE stock ADD (place INTEGER) CASCADE;\n'],
    ['named before the change', 'SELECT id FROM stock;\nALTER TABLE stock ADD (note INTEGER);\n'],
    ['named by a routine before the change', `${proc('OUT ev INTEGER', 'SELECT COUNT(*) INTO ev FROM stock;')}\nALTER TABLE stock ADD (note INTEGER);\n`],
  ];
  for (const [name, changes] of unknown) assert.deepEqual(columns(changes, 'SELECT place FROM stock;'), [], name);
  // a statement after the last change sees the table as it is
  assert.deepEqual(columns('ALTER TABLE stock ADD (note INTEGER);\nSELECT note FROM stock;\n', 'SELECT place FROM stock;'), ['HANA-LINT-415@place']);
});

test('HANA-PERF-023: the keys that the changes of a script give', () => {
  const reported = (text: string): string[] => summary(text, OTHER, /^HANA-PERF-023$/);
  const sales = 'CREATE COLUMN TABLE sales (id INTEGER, region NVARCHAR(4));\n';
  const plain = 'CREATE COLUMN TABLE stock (id INTEGER, qty INTEGER, checked TIME);\n';
  const query = (table: string, changes: string, where: string): string => `${sales}${table}${changes}SELECT * FROM sales s, stock t WHERE ${where};`;
  assert.deepEqual(reported(query(plain, '', 't.qty = 1')), ['HANA-PERF-023@stock t']);
  assert.deepEqual(reported(query(plain, 'ALTER TABLE stock ADD PRIMARY KEY (qty);\n', 't.qty = 1')), []);
  assert.deepEqual(reported(query(plain, 'ALTER TABLE stock ADD CONSTRAINT pk PRIMARY KEY INVERTED VALUE (qty, id);\n', 't.qty = 1 AND t.id = 2')), []);
  assert.deepEqual(reported(query(plain, 'ALTER TABLE stock ADD UNIQUE (qty);\n', 't.qty = 1')), []);
  assert.deepEqual(reported(query(plain, 'ALTER TABLE stock ADD (code INTEGER PRIMARY KEY);\n', 't.code = 1')), []);
  assert.deepEqual(reported(query(TABLE, 'RENAME COLUMN stock.id TO code;\n', 't.code = 1')), []);
  assert.deepEqual(reported(query(TABLE, 'ALTER TABLE stock DROP PRIMARY KEY;\n', 't.id = 1')), ['HANA-PERF-023@stock t']);
  assert.deepEqual(reported(query(TABLE, 'ALTER TABLE stock DROP PRIMARY KEY;\nALTER TABLE stock ADD PRIMARY KEY (qty);\n', 't.qty = 1')), []);
  // a foreign key and a key that is not read change nothing
  assert.deepEqual(reported(query(TABLE, 'ALTER TABLE stock ADD CONSTRAINT fk FOREIGN KEY (qty) REFERENCES sales (id);\n', 't.id = 1')), []);
  assert.deepEqual(reported(query(TABLE, 'ALTER TABLE stock ADD PRIMARY KEY USING INDEX stock_qty;\n', 't.id = 1')), []);
});

test('textObjects: what each statement gives', () => {
  const read = (text: string) => textObjects(codeTokens(text));
  const table = read('CREATE GLOBAL TEMPORARY COLUMN TABLE "a::t" ("Id" INTEGER, b DECIMAL(5, 2) DEFAULT 0, CONSTRAINT u UNIQUE (b), PRIMARY KEY ("Id", b))').get('a::t');
  assert.deepEqual(table?.columns?.map((c) => [c.name, c.type, c.key]), [['Id', 'INTEGER', true], ['B', 'DECIMAL(5, 2)', true]]);
  assert.deepEqual([table?.kind, table?.primaryKey, table?.uniqueKeys], ['table', ['Id', 'B'], [['B']]]);
  assert.equal(read('CREATE OR REPLACE GLOBAL TEMPORARY COLUMN TABLE t (a INTEGER)').get('T')?.kind, 'table');
  const type = read('CREATE TYPE s.tt AS TABLE (a INTEGER) SQLSCRIPT SEARCH KEY (a)').get('TT');
  assert.deepEqual([type?.kind, type?.schema, type?.searchKey], ['tableType', 'S', true]);
  assert.deepEqual([...read('ALTER TABLE t ADD (c INTEGER); DROP VIEW v; RENAME TABLE a TO b')], [['T', null], ['V', null], ['A', null], ['B', null]]);
  assert.deepEqual([...read('SELECT a FROM t; CREATE PROCEDURE p (OUT et TABLE (a INTEGER)) AS BEGIN END;')], []);
});

test('a flexible table of another file is known in part', () => {
  const objects = (text: string) => extractSchemaContent({ text, languageId: 'hdbtable', file: 't', root: '', path: 't' }).objects;
  assert.equal(objects('COLUMN TABLE t (a INTEGER) WITH SCHEMA FLEXIBILITY')[0].columnsComplete, false);
  assert.equal(objects('COLUMN TABLE t (a INTEGER, "FLEXIBILITY" INTEGER)')[0].columnsComplete, true);
});
