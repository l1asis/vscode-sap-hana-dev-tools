/**
 * Comments and descriptions of tables, views and columns in the workspace index, and on hover cards.
 * Spec: docs/specs/diagnostics/workspace-index.md §2.17, §6.4.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex, type IndexedObject } from '../src/analyzer/schema-index';
import { plainText, shortComment } from '../src/sql/card-text';
import { artifactHover } from '../src/sql/artifact-objects';
import { getWorkspaceHover } from '../src/sql/workspace-intellisense';

const languageOf = (path: string): string => {
  const suffix = path.slice(path.lastIndexOf('.') + 1);
  return suffix === 'sql' ? 'hanasql' : suffix;
};

const read = (path: string, text: string, root = 'mem://ws') => extractSchemaContent({ text, languageId: languageOf(path), file: `${root}/${path}`, root, path });

/** An index of `files`: `<path>` in the first workspace folder, or `<root>|<path>`. */
function indexOf(files: Record<string, string>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [key, text] of Object.entries(files)) {
    const [root, path] = key.includes('|') ? key.split('|') : ['mem://ws', key];
    index.set(`${root}/${path}`, read(path, text, root));
  }
  return index;
}

/** What the index says about the object `name` and its columns: `{ '': <object>, <column>: <comment> }`. */
function comments(index: SchemaIndex, name: string, at = 0): Record<string, string> {
  const o = index.objects().filter((x) => (x.namespace ? `${x.namespace}::` : '') + x.name === name)[at];
  assert.ok(o, name);
  const all: [string, string | undefined][] = [['', index.commentOf(o)], ...(o.columns ?? []).map((c): [string, string | undefined] => [c.name, index.commentOf(o, c)])];
  return Object.fromEntries(all.filter((e): e is [string, string] => e[1] !== undefined));
}

const commentsIn = (path: string, text: string, name: string): Record<string, string> => comments(indexOf({ [path]: text }), name);

/** The card at the `|` of an SQL text. */
function hover(index: SchemaIndex, marked: string): string {
  const card = getWorkspaceHover(marked.replace('|', ''), marked.indexOf('|'), index)?.markdown;
  assert.ok(card, marked);
  return card;
}

// ---- where a comment comes from (§2.17) ----------------------------------------------------------------------------

const ORDERS = `COLUMN TABLE "ORDERS" (
    "ID" INTEGER NOT NULL COMMENT 'Order number' PRIMARY KEY,
    "STATUS" NVARCHAR(2) DEFAULT 'OP' COMMENT 'OP = open, CL = closed',
    "NOTE" NVARCHAR(100),
    "COMMENT" NVARCHAR(10)
) UNLOAD PRIORITY 5 AUTO MERGE COMMENT 'Sales orders of the shop'`;

test('comments: DDL tables of every kind', () => {
  const expected = { '': 'Sales orders of the shop', ID: 'Order number', STATUS: 'OP = open, CL = closed' };
  assert.deepEqual(commentsIn('ORDERS.hdbtable', ORDERS, 'ORDERS'), expected);
  assert.deepEqual(commentsIn('ORDERS.hdbdropcreatetable', ORDERS, 'ORDERS'), expected);
  assert.deepEqual(commentsIn('ORDERS.hdbmigrationtable', `== version = 2\n${ORDERS}\n== migration = 2\nALTER TABLE ORDERS ADD (X INTEGER COMMENT 'no');`, 'ORDERS'), expected);
  assert.deepEqual(commentsIn('a.sql', `CREATE ${ORDERS};`, 'ORDERS'), expected);
  assert.deepEqual(commentsIn('T.hdbvirtualtable', `VIRTUAL TABLE T AT "R"."<NULL>"."S"."T" COMMENT 'Remote stock'`, 'T'), { '': 'Remote stock' });
  // the table comment is not that of a column, nor the other way round
  assert.deepEqual(commentsIn('T.hdbtable', `COLUMN TABLE T (A INTEGER COMMENT 'first')`, 'T'), { A: 'first' });
  assert.deepEqual(commentsIn('T.hdbtable', `COLUMN TABLE T (A INTEGER) COMMENT 'rows'`, 'T'), { '': 'rows' });
  assert.deepEqual(commentsIn('T.hdbtable', `COLUMN TABLE T LIKE S COMMENT 'a copy'`, 'T'), { '': 'a copy' });
});

test('comments: views have their own, not those of the columns they read', () => {
  const index = indexOf({
    'ORDERS.hdbtable': ORDERS,
    'V.hdbview': `VIEW "V" COMMENT 'Open orders' ("NO") AS SELECT ID FROM ORDERS WHERE NOTE = 'COMMENT'`,
    'P.hdbprojectionview': `PROJECTION VIEW "P" AS SELECT ID, STATUS FROM ORDERS`,
  });
  assert.deepEqual(comments(index, 'V'), { '': 'Open orders' });
  assert.deepEqual(comments(index, 'P'), {});
});

test('comments: Classic tables and structures', () => {
  const text = `table.schemaName = "SHOP";
table.description = "Sales \\"orders\\"";
table.columns = [
  { name = "ID"; sqlType = INTEGER; nullable = false; comment = "Order number"; },
  { name = "NOTE"; sqlType = NVARCHAR; length = 10; comment = ""; },
  { name = "City"; sqlType = NVARCHAR; length = 10; comment = "CITY"; }
];`;
  assert.deepEqual(commentsIn('orders.hdbtable', text, 'orders'), { '': 'Sales "orders"', ID: 'Order number' });
  assert.deepEqual(commentsIn('orders.hdbstructure', text, 'orders'), { '': 'Sales "orders"', ID: 'Order number' });
});

test('comments: the text is one line, and says more than the name', () => {
  const one = (written: string): string | undefined => commentsIn('T.hdbtable', `COLUMN TABLE T (CITY NVARCHAR(9) COMMENT ${written})`, 'T').CITY;
  assert.equal(one(`'the buyer''s town'`), "the buyer's town");
  assert.equal(one(`N'Stadt in Köln'`), 'Stadt in Köln');
  assert.equal(one(`'  two\r\n\tlines\u0000\u2028end  '`), 'two lines end');
  assert.equal(one(`'a\u202eb\u2066c'`), 'a b c');
  assert.equal(one(`''`), undefined);
  assert.equal(one(`' \n '`), undefined);
  assert.equal(one(`'City'`), undefined);
  assert.equal(one(`'City of the buyer'`), 'City of the buyer');
  assert.equal(one(`'${'x'.repeat(6000)}'`)?.length, 5000);
  assert.equal(one(`'${'x'.repeat(4999)}😀'`), 'x'.repeat(4999));
  // still being typed
  assert.equal(commentsIn('T.hdbtable', `COLUMN TABLE T (CITY NVARCHAR(9) COMMENT 'the bu`, 'T').CITY, undefined);
  assert.equal(commentsIn('T.hdbtable', 'COLUMN TABLE T (CITY NVARCHAR(9) COMMENT)', 'T').CITY, undefined);
});

test('comments: CDS annotations on entities, elements, views and their items', () => {
  const text = `namespace shop;
@Comment: 'ignored: of the context'
context m {
  @Comment: 'Orders of the shop'
  entity Orders {
    @Comment: 'Order number'
    key ID : Integer;
    @EndUserText.label: 'Label' @Comment: 'it''s open'
    STATUS : String(2);
    @EndUserText.label: [ { language: 'EN', text: 'Note text' }, { language: 'DE', text: 'Notiz' } ]
    NOTE : String(9);
    @Search.fuzzinessThreshold: 0.8
    CITY : String(9);
    /** no annotation */
    TOWN : String(9);
    @Comments: 'Where it goes'
    PLACE { @Comment: 'Zip code' ZIP : String(5); STREET : String(9); };
  };
  entity Plain { key ID : Integer; };
  @EndUserText.label: 'All orders'
  define view V as select from Orders as o {
    @EndUserText.label: [ { text: 'The number' } ]
    o.ID,
    STATUS,
    @Comment: 'Written note'
    @UI.lineItem: [ { importance: #High } ]
    upper(o.NOTE) as REMARK,
    CITY
  };
};`;
  for (const path of ['m.hdbcds', 'm.hdbdd']) {
    const index = indexOf({ [path]: text });
    assert.deepEqual(comments(index, 'shop::m.Orders'), {
      '': 'Orders of the shop',
      ID: 'Order number',
      STATUS: "it's open",
      NOTE: 'Note text',
      'PLACE.ZIP': 'Zip code',
      'PLACE.STREET': 'Where it goes',
    });
    assert.deepEqual(comments(index, 'shop::m.Plain'), {});
    assert.deepEqual(comments(index, 'shop::m.V'), { '': 'All orders', ID: 'The number', REMARK: 'Written note' });
  }
});

test('comments: columns that stand for a structured type or a foreign key', () => {
  const index = indexOf({
    'types.hdbcds': `namespace shop; context t { type Period { @Comment: 'First day' FROM : LocalDate; UNTIL : LocalDate; };
  @Comment: 'Rows of days' table type Days { @Comment: 'Day' D : LocalDate; }; };`,
    'm.hdbcds': `namespace shop; using shop::t; context m {
  entity Buyer { @Comment: 'Buyer number' key NO : Integer; key PART : Integer; };
  entity Orders { key ID : Integer; @Comment: 'Validity' VALID : t.Period; @Comment: 'Who pays' PAYER : Association to Buyer; }; };`,
  });
  assert.deepEqual(comments(index, 'shop::m.Orders'), {
    'VALID.FROM': 'First day',
    'VALID.UNTIL': 'Validity',
    'PAYER.NO': 'Buyer number',
    'PAYER.PART': 'Who pays',
  });
  assert.deepEqual(comments(index, 'shop::t.Days'), { '': 'Rows of days', D: 'Day' });
});

test('comments: descriptions of calculation, attribute and analytic views', () => {
  const calculation = `<?xml version="1.0"?><Calculation:scenario id="shop::CV" xmlns:Calculation="x">
  <descriptions defaultDescription="Sales &amp; returns"/>
  <logicalModel id="P"><descriptions defaultDescription="inner"/><attributes>
    <attribute id="ID"><descriptions defaultDescription="Order number"/></attribute>
    <attribute id="CITY"><descriptions defaultDescription="City"/></attribute>
    <attribute id="NOTE"/>
  </attributes></logicalModel></Calculation:scenario>`;
  assert.deepEqual(commentsIn('CV.hdbcalculationview', calculation, 'shop::CV'), { '': 'Sales & returns', ID: 'Order number' });
  const attribute = `<?xml version="1.0"?><Dimension:dimension id="AT" xmlns:Dimension="x">
  <descriptions defaultDescription="Products"/>
  <attributes><attribute id="ID"><descriptions defaultDescription="Product number"/></attribute><attribute id="A"><descriptions defaultDescription="a"/></attribute></attributes>
  </Dimension:dimension>`;
  assert.deepEqual(commentsIn('AT.attributeview', attribute, 'AT'), { '': 'Products', ID: 'Product number' });
});

// ---- COMMENT ON (§2.17) ---------------------------------------------------------------------------------------------

test('COMMENT ON: in the script of the CREATE', () => {
  const script = (text: string, name = 'T'): Record<string, string> => commentsIn('a.sql', text, name);
  const create = `CREATE TABLE T (A INTEGER, B INTEGER COMMENT 'old');\n`;
  assert.deepEqual(script(`${create}COMMENT ON TABLE T IS 'rows'; COMMENT ON COLUMN T.A IS 'first'; COMMENT ON COLUMN T.B IS 'new';`), { '': 'rows', A: 'first', B: 'new' });
  assert.deepEqual(script(`${create}COMMENT ON COLUMN T.B IS NULL;`), {});
  assert.deepEqual(script(`${create}COMMENT ON COLUMN T.A IS 'one'; COMMENT ON COLUMN T.A IS 'two';`), { A: 'two', B: 'old' });
  assert.deepEqual(script(`SET SCHEMA S; ${create}COMMENT ON TABLE S.T IS 'rows'; COMMENT ON COLUMN S.T."A" IS 'first';`), { '': 'rows', A: 'first', B: 'old' });
  // a rename before and after it
  assert.deepEqual(script(`${create}COMMENT ON COLUMN T.A IS 'first'; RENAME COLUMN T.A TO C; COMMENT ON COLUMN T.C IS 'third'; RENAME TABLE T TO U; COMMENT ON TABLE U IS 'rows';`, 'U'), { '': 'rows', C: 'third', B: 'old' });
  assert.deepEqual(script(`${create}COMMENT ON COLUMN T.A IS 'first'; RENAME COLUMN T.A TO C;`), { C: 'first', B: 'old' });
  // a view, whose columns may come from a `*`
  assert.deepEqual(script(`${create}CREATE VIEW V AS SELECT * FROM T; COMMENT ON VIEW V IS 'all'; COMMENT ON COLUMN V.A IS 'of the view';`, 'V'), { '': 'all', A: 'of the view' });
  assert.deepEqual(script(`${create}CREATE VIEW V AS SELECT * FROM T; COMMENT ON COLUMN V.A IS 'x'; COMMENT ON COLUMN V.A IS NULL;`, 'V'), {});
});

test('COMMENT ON: statements that say nothing about the table', () => {
  const create = 'CREATE TABLE T (A INTEGER);\n';
  for (const text of [
    `COMMENT ON TABLE OTHER.T IS 'other schema';`,
    `COMMENT ON COLUMN T.X IS 'no column';`,
    `COMMENT ON COLUMN A IS 'no table';`,
    `COMMENT ON USER T IS 'a user';`,
    `COMMENT ON TABLE T IS;`,
    `COMMENT ON TABLE T 'no IS';`,
    `CREATE PROCEDURE P AS BEGIN EXEC 'COMMENT ON TABLE T IS ''late'''; END;`,
  ]) {
    assert.deepEqual(commentsIn('a.sql', `SET SCHEMA S;\n${create}${text}`, 'T'), {}, text);
  }
  // it changes no table: nothing gets uncertain
  const [t] = read('a.sql', `${create}COMMENT ON TABLE T IS 'rows';`).objects;
  assert.equal(t.certain, undefined);
});

test('COMMENT ON: for objects of other files, whose own comment comes first', () => {
  const said = `COMMENT ON TABLE ORDERS IS 'from the script'; COMMENT ON COLUMN ORDERS.NOTE IS 'Free text'; COMMENT ON COLUMN ORDERS.ID IS 'no'; COMMENT ON COLUMN ORDERS."COMMENT" IS NULL;`;
  const index = indexOf({ 'comments.sql': said, 'ORDERS.hdbtable': ORDERS, 'ALL.hdbview': 'VIEW "ALL_ORDERS" AS SELECT * FROM ORDERS' });
  assert.deepEqual(comments(index, 'ORDERS'), { '': 'Sales orders of the shop', ID: 'Order number', STATUS: 'OP = open, CL = closed', NOTE: 'Free text' });
  assert.deepEqual(comments(index, 'ALL_ORDERS'), {});
  index.set('mem://ws/more.sql', read('more.sql', `COMMENT ON COLUMN ORDERS.NOTE IS 'second'; COMMENT ON VIEW ALL_ORDERS IS 'Everything'; COMMENT ON COLUMN ALL_ORDERS.ID IS 'The number';`));
  assert.equal(comments(index, 'ORDERS').NOTE, 'Free text');
  assert.deepEqual(comments(index, 'ALL_ORDERS'), { '': 'Everything', ID: 'The number' });
  index.delete('mem://ws/comments.sql');
  assert.equal(comments(index, 'ORDERS').NOTE, 'second');
  // two workspace folders with a table of the same name
  const table = 'COLUMN TABLE T (A INTEGER)';
  const two = indexOf({ 'mem://a|T.hdbtable': table, 'mem://b|T.hdbtable': table, 'mem://b|c.sql': `COMMENT ON TABLE T IS 'of b';` });
  assert.deepEqual([comments(two, 'T', 0), comments(two, 'T', 1)], [{}, { '': 'of b' }]);
});

test('ALTER TABLE: a column keeps its comment unless the statement writes one', () => {
  const after = (alter: string): Record<string, string> => commentsIn('a.sql', `CREATE TABLE T (A INTEGER COMMENT 'first', B INTEGER);\n${alter}`, 'T');
  assert.deepEqual(after(`ALTER TABLE T ADD (C INTEGER COMMENT 'third');`), { A: 'first', C: 'third' });
  assert.deepEqual(after('ALTER TABLE T ALTER (A BIGINT);'), { A: 'first' });
  assert.deepEqual(after(`ALTER TABLE T ALTER (A BIGINT COMMENT 'changed');`), { A: 'changed' });
  assert.deepEqual(after('ALTER TABLE T DROP (A);'), {});
  // the comment alone: the type stays
  const [t] = read('a.sql', `CREATE TABLE T (A INTEGER, B INTEGER);\nALTER TABLE T ALTER (A COMMENT 'only', B BIGINT);`).objects;
  assert.deepEqual(t.columns?.map((c) => [c.name, c.type, c.comment]), [['A', 'INTEGER', 'only'], ['B', 'BIGINT', undefined]]);
  assert.equal(read('a.sql', `CREATE TABLE T (A INTEGER);\nALTER TABLE T ALTER (X COMMENT 'no column');`).changed?.[0], 'T');
});

test('a changed comment announces no name', () => {
  const pairs: [string, string, string][] = [
    ['T.hdbtable', `COLUMN TABLE T (A INTEGER COMMENT 'a1') COMMENT 't1'`, `COLUMN TABLE T (A INTEGER COMMENT 'a2') COMMENT 't2'`],
    ['m.hdbcds', `namespace n; @Comment: '1' entity E { @Comment: '1' key A : Integer; };`, `namespace n; entity E { key A : Integer; };`],
    ['c.sql', `COMMENT ON TABLE T IS 'one';`, ''],
  ];
  for (const [path, before, after] of pairs) assert.deepEqual([...changedSignatureNames(read(path, before), read(path, after))], [], path);
});

// ---- cards (§6.4) ---------------------------------------------------------------------------------------------------

test('hover: the card of a table, a column and an alias shows the comment', () => {
  const index = indexOf({ 'ORDERS.hdbtable': ORDERS });
  assert.equal(
    hover(index, 'SELECT * FROM ORD|ERS'),
    [
      'Sales orders of the shop',
      '',
      '```hanasql',
      'TABLE ORDERS (',
      '  ID INTEGER NOT NULL,  -- key · Order number',
      '  STATUS NVARCHAR(2),  -- OP = open, CL = closed',
      '  NOTE NVARCHAR(100),',
      '  COMMENT NVARCHAR(10)',
      ')',
      '```',
      '',
      '_Workspace table_ · `ORDERS.hdbtable`',
    ].join('\n')
  );
  const status = '```hanasql\nSTATUS NVARCHAR(2)\n```\n\nOP \\= open\\, CL \\= closed\n\n_Column of ORDERS_ · `ORDERS.hdbtable`';
  assert.equal(hover(index, 'SELECT STA|TUS FROM ORDERS'), status);
  assert.equal(hover(index, 'SELECT o.STA|TUS FROM ORDERS o'), status);
  // a column of a query that shows the column of the table
  assert.equal(hover(index, 'WITH q AS (SELECT STATUS FROM ORDERS) SELECT q.STA|TUS FROM q'), status);
  assert.match(hover(index, 'SELECT o|.ID FROM ORDERS o'), /^_Alias of ORDERS_\n\nSales orders of the shop\n\n```hanasql\n/);
  assert.equal(hover(index, 'SELECT NO|TE FROM ORDERS'), '```hanasql\nNOTE NVARCHAR(100)\n```\n\n_Column of ORDERS_ · `ORDERS.hdbtable`');
});

test('hover: the cards in artifact files show the comment', () => {
  const text = 'namespace shop; context m { @Comment: \'Buyers\' entity Buyer { key ID : Integer; }; entity Line { key ID : Integer; BY : Association to Buyer; }; };';
  const index = indexOf({ 'm.hdbcds': text });
  const file = { file: 'mem://ws/m.hdbcds', root: 'mem://ws', path: 'm.hdbcds', languageId: 'hdbcds', text };
  assert.match(artifactHover(file, text.lastIndexOf('Buyer'), index)?.markdown ?? '', /^Buyers\n\n```hanasql\n/);
});

test('hover: a long comment is cut in the column list and whole on the card of the column', () => {
  const long = 'The state of the order as the warehouse reports it every night, with the reason of a return in the last two letters';
  const index = indexOf({ 'T.hdbtable': `COLUMN TABLE T (STATE NVARCHAR(4) COMMENT '${long}')` });
  assert.match(hover(index, 'SELECT * FROM |T'), /\n {2}STATE NVARCHAR\(4\) {2}-- The state of the order as the warehouse reports it every…\n\)/);
  assert.ok(hover(index, 'SELECT STA|TE FROM T').includes(plainText(long)));
});

test('shortComment: cuts at a space, never inside a character', () => {
  assert.equal(shortComment('x'.repeat(60)), 'x'.repeat(60));
  assert.equal(shortComment('x'.repeat(61)), `${'x'.repeat(59)}…`);
  assert.equal(shortComment(`${'x'.repeat(59)} yy`), `${'x'.repeat(59)}…`);
  assert.equal(shortComment(`ab ${'x'.repeat(70)}`), `ab ${'x'.repeat(56)}…`);
  assert.equal(shortComment('😀'.repeat(61)), `${'😀'.repeat(59)}…`);
});

test('hover: a comment cannot change the format of the card', () => {
  const evil = '# **b** _i_ `c` [l](https://x.example) ![p](y) <img src=x> &amp; | a ~~s~~\n```\n# out\n```\n- item\n<script>';
  const index = indexOf({ 'T.hdbtable': `COLUMN TABLE T (A INTEGER COMMENT '${evil}') COMMENT '${evil}'` });
  const table = hover(index, 'SELECT * FROM |T');
  // one code block: its two fences are the only lines that start with one
  assert.equal(table.split('\n').filter((l) => l.startsWith('```')).length, 2);
  assert.equal(table.split('\n').length, 9);
  const [first] = table.split('\n');
  const [, , , , column] = hover(index, 'SELECT |A FROM T').split('\n');
  for (const line of [first, column]) {
    assert.doesNotMatch(line.replace(/\\[!-/:-@[-`{-~]/g, ''), /[!-/:-@[-`{-~]/, 'every punctuation character is escaped');
    assert.equal(line.replace(/\\([!-/:-@[-`{-~])/g, '$1'), evil.replace(/\s+/g, ' '));
  }
});

test('the index keeps no comment field without a comment', () => {
  const objects: readonly IndexedObject[] = [
    ...read('T.hdbtable', 'COLUMN TABLE T (A INTEGER)').objects,
    ...read('V.hdbview', 'VIEW V AS SELECT A FROM T').objects,
    ...read('m.hdbcds', 'namespace n; entity E { key A : Integer; };').objects,
  ];
  for (const o of objects) {
    assert.ok(!('comment' in o) && !('columnComments' in o), o.name);
    for (const c of o.columns ?? []) assert.ok(!('comment' in c), o.name);
  }
});
