/**
 * Row order across files through the workspace schema index (`docs/specs/diagnostics/workspace-index.md` §2.7,
 * `docs/specs/diagnostics/performance-rules.md` `HANA-PERF-020` trigger 5 and `HANA-LINT-009` ordered sources): the
 * `order` the extractor records, and the findings of a consumer whose source is in another file.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent, extractSchemaObjects } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex, type IndexedObject } from '../src/analyzer/schema-index';
import { applyTextEdits, type AnalyzerDiagnostic } from '../src/analyzer/types';

const ROOT = 'mem://ws';
const CONSUMER = `${ROOT}/src/consumer`;
const ROW_ORDER = new Set(['HANA-PERF-020', 'HANA-LINT-009']);

function objects(languageId: string, text: string, path = `src/object.${languageId}`): readonly IndexedObject[] {
  return extractSchemaObjects({ text, languageId, file: `${ROOT}/${path}`, root: ROOT, path });
}

const only = (languageId: string, text: string): IndexedObject => {
  const list = objects(languageId, text);
  assert.equal(list.length, 1);
  return list[0];
};

/** An index of `files`: path -> [language, text]. */
function indexOf(files: Record<string, [string, string]>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [p, [languageId, text]] of Object.entries(files)) {
    index.set(`${ROOT}/${p}`, extractSchemaContent({ text, languageId, file: `${ROOT}/${p}`, root: ROOT, path: p }));
  }
  return index;
}

const SORTED_PROC = [
  'PROCEDURE "app::p_sorted" (IN iv_region NVARCHAR(10), OUT et_rows TABLE (id INTEGER, placed DATE))',
  'LANGUAGE SQLSCRIPT READS SQL DATA AS BEGIN',
  '  et_rows = SELECT order_id AS id, placed_at AS placed FROM orders WHERE region = :iv_region ORDER BY placed DESC;',
  'END',
].join('\n');

const FILES: Record<string, [string, string]> = {
  'src/v_recent.hdbview': ['hdbview', 'VIEW "app::v_recent" AS SELECT order_id, placed_at FROM orders ORDER BY placed_at DESC'],
  'src/v_plain.hdbview': ['hdbview', 'VIEW "app::v_plain" AS SELECT order_id, placed_at FROM orders'],
  'src/tf_top.hdbtablefunction': [
    'hdbtablefunction',
    'FUNCTION "app::tf_top" () RETURNS TABLE (id INTEGER, placed DATE) LANGUAGE SQLSCRIPT AS BEGIN\n  RETURN SELECT order_id, placed_at FROM orders ORDER BY placed_at;\nEND',
  ],
  'src/p_sorted.hdbprocedure': ['hdbprocedure', SORTED_PROC],
  'src/model.hdbcds': ['hdbcds', 'namespace app;\ncontext model {\n  view Recent as select from Orders { orderId, placedAt } order by placedAt desc;\n};'],
  'src/syn.hdbsynonym': [
    'hdbsynonym',
    JSON.stringify({ 'app::s_recent': { target: { object: 'app::v_recent' } }, 'app::s_remote': { target: { object: 'V', schema: 'S', database: 'DB2' } } }),
  ],
  'src/orders.hdbtable': ['hdbtable', 'COLUMN TABLE "app::t_orders" (id INTEGER)'],
};

/** The row order findings of `text`; `index` `null`: without the index. */
function findings(text: string, index: SchemaIndex | null = indexOf(FILES), languageId = 'sql', file = CONSUMER): AnalyzerDiagnostic[] {
  const options = index ? { schemaIndex: index, schemaIndexFile: file } : {};
  return analyzeDocument({ text, languageId, options })
    .filter((d) => ROW_ORDER.has(d.ruleId))
    .sort((a, b) => a.start - b.start);
}

/** `<rule>@<covered text>` of each row order finding, in offset order. */
function summary(text: string, index?: SchemaIndex, languageId = 'sql'): string[] {
  return findings(text, index ?? indexOf(FILES), languageId).map((d) => `${d.ruleId}@${text.slice(d.start, d.end)}`);
}

/** A procedure of the consumer's file, whose body is `body`. */
function caller(...body: string[]): string {
  return [
    'PROCEDURE "app::p_main" (OUT et_out TABLE (id INTEGER, placed DATE), OUT ev_n INTEGER)',
    'LANGUAGE SQLSCRIPT READS SQL DATA AS BEGIN',
    ...body.map((line) => `  ${line}`),
    'END',
  ].join('\n');
}

// ---- the order the extractor records (workspace-index.md §2.7) -----------------------------------------------------

test('order: a view whose outermost query sorts, with the items a reader writes', () => {
  assert.deepEqual(only('hdbview', FILES['src/v_recent.hdbview'][1]).order, { items: 'placed_at DESC' });
  assert.deepEqual(only('hdbview', 'VIEW v AS SELECT TOP 5 a, b FROM t ORDER BY b NULLS LAST').order, { items: 'b NULLS LAST' });
  assert.deepEqual(only('hdbview', 'VIEW v AS SELECT * FROM t ORDER BY t.b ASC').order, { items: 'b ASC' });
  assert.deepEqual(only('hdbview', 'VIEW v AS SELECT a AS x, b FROM t ORDER BY x, b DESC').order, { items: 'x, b DESC' });
  assert.equal(only('hdbview', FILES['src/v_plain.hdbview'][1]).order, undefined);
  // Only the outermost query counts.
  assert.equal(only('hdbview', 'VIEW v AS SELECT a FROM (SELECT a FROM t ORDER BY a) AS s').order, undefined);
});

test('order: items only when every item is a result column', () => {
  // Renamed by an alias: the reader sees X, not A.
  assert.deepEqual(only('hdbview', 'VIEW v AS SELECT a AS x FROM t ORDER BY a').order, {});
  // An expression, a position, and an item of no name.
  assert.deepEqual(only('hdbview', 'VIEW v AS SELECT a, b FROM t ORDER BY a + b').order, {});
  assert.deepEqual(only('hdbview', 'VIEW v AS SELECT a, b FROM t ORDER BY 2').order, {});
  assert.deepEqual(only('hdbview', 'VIEW v AS SELECT a + b, c FROM t ORDER BY b').order, {});
  assert.deepEqual(only('hdbview', 'VIEW v AS SELECT a FROM t UNION ALL SELECT a FROM u ORDER BY a').order, {});
});

test('order: a column list names the result by the position of the select item', () => {
  assert.deepEqual(only('hdbview', 'VIEW v (id, at) AS SELECT order_id, placed_at FROM orders ORDER BY placed_at DESC').order, {
    items: 'at DESC',
  });
  assert.deepEqual(only('hdbview', 'VIEW v ("Id", "At") AS SELECT o.order_id, o.placed_at FROM orders AS o ORDER BY o.placed_at').order, {
    items: '"At"',
  });
  // A `*` or a different number of items: positions unknown.
  assert.deepEqual(only('hdbview', 'VIEW v (id, at) AS SELECT * FROM orders ORDER BY placed_at').order, {});
  assert.deepEqual(only('hdbview', 'VIEW v (id) AS SELECT order_id, placed_at FROM orders ORDER BY order_id').order, {});
});

test('order: the query of a Classic view and a CDS view', () => {
  const classic = 'schema = "S";\nquery = "SELECT id, ts FROM \\"S\\".\\"ORDERS\\" ORDER BY ts DESC";';
  assert.deepEqual(objects('hdbview', classic, 'pkg/v.hdbview')[0].order, { items: 'ts DESC' });

  assert.deepEqual(only('hdbcds', FILES['src/model.hdbcds'][1]).order, { items: '"placedAt" desc' });
  const cds = 'namespace app;\ncontext m {\n  view A as select from E { k, v as val } order by E.k limit 5;\n  view B as select from E { k } order by v;\n  view C as select from E { k };\n};';
  const [a, b, c] = objects('hdbcds', cds);
  // CDS names keep their letter case: the reader quotes them.
  assert.deepEqual(a.order, { items: '"k"' });
  // `v` is no column of the projection.
  assert.deepEqual(b.order, {});
  assert.equal(c.order, undefined);
});

test('order: a table function with one RETURN of a sorted result', () => {
  assert.deepEqual(only('hdbtablefunction', FILES['src/tf_top.hdbtablefunction'][1]).order, { items: 'placed' });
  const viaVariable = [
    'FUNCTION f () RETURNS TABLE (id INTEGER) LANGUAGE SQLSCRIPT AS BEGIN',
    '  lt = SELECT TOP 10 id FROM t ORDER BY id;',
    '  RETURN :lt;',
    'END',
  ].join('\n');
  assert.deepEqual(only('hdbfunction', viaVariable).order, { items: 'id' });
  // A table type names the columns elsewhere: the select positions instead of items.
  const typed = 'FUNCTION f () RETURNS "app::tt" LANGUAGE SQLSCRIPT AS BEGIN\n  RETURN SELECT id, ts FROM t ORDER BY ts DESC, id;\nEND';
  assert.deepEqual(only('hdbfunction', typed).order, {
    positions: { type: { name: 'app::tt' }, width: 2, items: [{ column: 1, mods: 'DESC' }, { column: 0, mods: '' }] },
  });
  // A `*` leaves the positions unknown.
  assert.deepEqual(only('hdbfunction', typed.replace('id, ts', '*')).order, {});
});

test('order: not for a second RETURN, a variable read by position, or a scalar function', () => {
  const twoReturns = [
    'FUNCTION f (iv INTEGER) RETURNS TABLE (id INTEGER) LANGUAGE SQLSCRIPT AS BEGIN',
    '  IF :iv = 1 THEN RETURN SELECT id FROM t ORDER BY id; END IF;',
    '  RETURN SELECT id FROM t;',
    'END',
  ].join('\n');
  assert.equal(only('hdbfunction', twoReturns).order, undefined);
  const positional = [
    'FUNCTION f () RETURNS TABLE (id INTEGER) LANGUAGE SQLSCRIPT AS BEGIN',
    '  DECLARE lv INTEGER;',
    '  lt = SELECT id FROM t ORDER BY id;',
    '  lv = :lt.id[1];',
    '  RETURN :lt;',
    'END',
  ].join('\n');
  assert.equal(only('hdbfunction', positional).order, undefined);
  assert.equal(only('hdbfunction', 'FUNCTION f () RETURNS rv INTEGER AS BEGIN\n  SELECT TOP 1 id INTO rv FROM t ORDER BY id;\nEND').order, undefined);
});

test('order: an OUT parameter assigned once from a sorted query', () => {
  const p = only('hdbprocedure', SORTED_PROC);
  assert.deepEqual(p.parameters?.map((x) => [x.name, x.order]), [
    ['IV_REGION', undefined],
    ['ET_ROWS', { items: 'placed DESC' }],
  ]);
  const typed = 'PROCEDURE p (OUT et s."app::tt_rows") AS BEGIN\n  et = SELECT id FROM t ORDER BY id;\nEND';
  assert.deepEqual(only('hdbprocedure', typed).parameters?.[0].order, {
    positions: { type: { schema: 'S', name: 'app::tt_rows' }, width: 1, items: [{ column: 0, mods: '' }] },
  });
  // A constraint in the column list: positions unknown, no items.
  const constrained = 'PROCEDURE p (OUT et TABLE (id INTEGER, PRIMARY KEY (id))) AS BEGIN\n  et = SELECT id FROM t ORDER BY id;\nEND';
  assert.deepEqual(only('hdbprocedure', constrained).parameters?.[0].order, {});
});

test('order: not for an OUT parameter written twice, read by position, or assigned without ORDER BY', () => {
  const head = 'PROCEDURE p (OUT et TABLE (id INTEGER), OUT ev INTEGER) AS BEGIN\n';
  const cases = [
    '  et = SELECT id FROM t ORDER BY id;\n  et = SELECT id FROM u;\n',
    '  et = SELECT id FROM t ORDER BY id;\n  CALL other(et);\n',
    '  et = SELECT id FROM t ORDER BY id;\n  ev = :et.id[1];\n',
    '  et = SELECT id FROM t;\n',
  ];
  for (const body of cases) assert.equal(only('hdbprocedure', `${head}${body}END`).parameters?.[0].order, undefined, body);
});

test('order: the OUT parameters of library member procedures', () => {
  const lib = [
    'LIBRARY "app::util" LANGUAGE SQLSCRIPT AS BEGIN',
    '  PUBLIC PROCEDURE recent (OUT et_rows TABLE (id INTEGER)) AS BEGIN',
    '    et_rows = SELECT id FROM t ORDER BY id DESC;',
    '  END;',
    '  PUBLIC PROCEDURE plain (OUT et_rows TABLE (id INTEGER)) AS BEGIN',
    '    et_rows = SELECT id FROM t;',
    '  END;',
    'END',
  ].join('\n');
  const [recent, plain] = only('hdblibrary', lib).members ?? [];
  assert.deepEqual(recent.parameters[0].order, { items: 'id DESC' });
  assert.equal(plain.parameters[0].order, undefined);
});

test('order: a change of order announces the name', () => {
  const read = (languageId: string, text: string) => extractSchemaContent({ text, languageId, file: `${ROOT}/x`, root: ROOT, path: 'x' });
  const sorted = read('hdbview', 'VIEW v AS SELECT a FROM t ORDER BY a');
  const plain = read('hdbview', 'VIEW v AS SELECT a FROM t');
  const desc = read('hdbview', 'VIEW v AS SELECT a FROM t ORDER BY a DESC');
  assert.deepEqual([...changedSignatureNames(plain, sorted)], ['V']);
  assert.deepEqual([...changedSignatureNames(sorted, desc)], ['V']);
  assert.deepEqual([...changedSignatureNames(sorted, read('hdbview', 'VIEW v AS SELECT a FROM t  ORDER BY a'))], []);
  const proc = read('hdbprocedure', SORTED_PROC);
  const unsorted = read('hdbprocedure', SORTED_PROC.replace(' ORDER BY placed DESC', ''));
  assert.deepEqual([...changedSignatureNames(proc, unsorted)], ['p_sorted']);
});

// ---- HANA-LINT-009: sources of other files -------------------------------------------------------------------------

test('HANA-LINT-009: TOP, LIMIT, STRING_AGG and ROW_NUMBER over a sorted view of another file, with QuickFix', () => {
  const cases: Array<[string, string, string]> = [
    ['SELECT TOP 1 order_id FROM "app::v_recent";', 'TOP', 'SELECT TOP 1 order_id FROM "app::v_recent" ORDER BY placed_at DESC;'],
    ['SELECT order_id FROM "app::v_recent" AS r LIMIT 3;', 'LIMIT', 'SELECT order_id FROM "app::v_recent" AS r ORDER BY placed_at DESC LIMIT 3;'],
    [
      "SELECT STRING_AGG(order_id, ',') FROM \"app::v_recent\";",
      'STRING_AGG',
      "SELECT STRING_AGG(order_id, ',' ORDER BY placed_at DESC) FROM \"app::v_recent\";",
    ],
    [
      'SELECT ROW_NUMBER() OVER () AS rn, order_id FROM "app::v_recent";',
      'ROW_NUMBER',
      'SELECT ROW_NUMBER() OVER (ORDER BY placed_at DESC) AS rn, order_id FROM "app::v_recent";',
    ],
  ];
  for (const [text, construct, fixed] of cases) {
    const [d, ...rest] = findings(text);
    assert.equal(rest.length, 0, text);
    assert.equal(d.ruleId, 'HANA-LINT-009');
    assert.equal(d.severity, 'warning');
    assert.equal(text.slice(d.start, d.end), construct);
    assert.equal(
      d.message,
      `${construct} depends on row order, but the ORDER BY of the view "app::v_recent" is not kept here. Add ORDER BY to this query.`
    );
    assert.equal(d.fixes[0].title, `Add 'ORDER BY placed_at DESC'`);
    assert.equal(applyTextEdits(text, d.fixes[0].edits), fixed);
  }
});

test('HANA-LINT-009: a table function, a CDS view and a synonym of another file', () => {
  const tf = 'SELECT TOP 3 id FROM "app::tf_top"();';
  const [d] = findings(tf);
  assert.match(d.message, /the ORDER BY of the function "app::tf_top" is not kept here/);
  assert.equal(applyTextEdits(tf, d.fixes[0].edits), 'SELECT TOP 3 id FROM "app::tf_top"() ORDER BY placed;');

  const cds = 'SELECT TOP 1 * FROM "app::model.Recent";';
  const [c] = findings(cds);
  assert.equal(applyTextEdits(cds, c.fixes[0].edits), 'SELECT TOP 1 * FROM "app::model.Recent" ORDER BY "placedAt" desc;');

  assert.deepEqual(summary('SELECT TOP 1 order_id FROM "app::s_recent";'), ['HANA-LINT-009@TOP']);
  // Inside a procedure, a view and a join: reported, but two FROM items give no fix.
  const joined = caller('et_out = SELECT TOP 1 r.order_id AS id, r.placed_at AS placed FROM "app::v_recent" AS r JOIN "app::t_orders" AS o ON o.id = r.order_id;');
  const [j] = findings(joined, undefined, 'hdbprocedure');
  assert.equal(j.ruleId, 'HANA-LINT-009');
  assert.deepEqual(j.fixes, []);
});

test('HANA-LINT-009: silent for sources that are not certain', () => {
  const index = indexOf({
    ...FILES,
    // The same name in two folders with different orders.
    'a/v_twice.hdbview': ['hdbview', 'VIEW "app::v_twice" AS SELECT a, b FROM t ORDER BY a'],
    'b/v_twice.hdbview': ['hdbview', 'VIEW "app::v_twice" AS SELECT a, b FROM t ORDER BY b'],
  });
  const silent = [
    'SELECT TOP 1 order_id FROM "app::v_recent" ORDER BY order_id;',
    'SELECT TOP 1 order_id FROM "app::v_plain";',
    'SELECT TOP 1 id FROM "app::t_orders";',
    'SELECT TOP 1 a FROM "app::v_twice";',
    'SELECT TOP 1 a FROM "app::s_remote";',
    'SELECT TOP 1 a FROM "app::v_unknown";',
    'SELECT TOP 1 order_id FROM other_schema."app::v_recent";',
    'WITH "app::v_recent" AS (SELECT 1 AS order_id FROM dummy) SELECT TOP 1 order_id FROM "app::v_recent";',
    // A plain read is no dependence on order.
    'SELECT order_id FROM "app::v_recent";',
  ];
  for (const text of silent) assert.deepEqual(summary(text, index), [], text);
  // The source is the analyzed file itself, and no index.
  assert.deepEqual(findings('SELECT TOP 1 order_id FROM "app::v_recent";', indexOf(FILES), 'sql', `${ROOT}/src/v_recent.hdbview`), []);
  assert.deepEqual(findings('SELECT TOP 1 order_id FROM "app::v_recent";', null), []);
});

// ---- called procedures: HANA-PERF-020 trigger 5 and HANA-LINT-009 ---------------------------------------------------

test('HANA-PERF-020 trigger 5: the sorted output of a called procedure that only later queries read', () => {
  const text = caller(
    "CALL \"app::p_sorted\"('EU', lt_rows);",
    'et_out = SELECT r.id, r.placed FROM :lt_rows AS r JOIN "app::t_orders" AS o ON o.id = r.id;'
  );
  const [d, ...rest] = findings(text, undefined, 'hdbprocedure');
  assert.equal(rest.length, 0);
  assert.equal(d.ruleId, 'HANA-PERF-020');
  assert.equal(d.severity, 'information');
  assert.equal(text.slice(d.start, d.end), 'lt_rows');
  assert.equal(
    d.message,
    "'lt_rows' receives the sorted output 'et_rows' of \"app::p_sorted\", but only later queries read it. SAP HANA merges the called procedure into this one, so that order is not kept. Sort in the query that returns the rows."
  );
  assert.deepEqual(d.fixes, []);
  // A named argument, and an assignment of the whole variable.
  assert.deepEqual(summary(caller("CALL \"app::p_sorted\"(iv_region => 'EU', et_rows => lt_rows);", 'et_out = :lt_rows;'), undefined, 'hdbprocedure'), [
    'HANA-PERF-020@lt_rows',
  ]);
  // One read sorts, another does not.
  const mixed = caller(
    "CALL \"app::p_sorted\"('EU', lt_rows);",
    'lt_top = SELECT id FROM :lt_rows ORDER BY id;',
    'et_out = SELECT id, placed FROM :lt_rows;'
  );
  assert.ok(summary(mixed, undefined, 'hdbprocedure').includes('HANA-PERF-020@lt_rows'));
});

test('HANA-LINT-009: an order-dependent read of a called procedure output, with QuickFix', () => {
  const text = caller("CALL \"app::p_sorted\"('EU', lt_rows);", 'et_out = SELECT TOP 5 id, placed FROM :lt_rows;');
  const [d, ...rest] = findings(text, undefined, 'hdbprocedure');
  assert.equal(rest.length, 0);
  assert.equal(d.ruleId, 'HANA-LINT-009');
  assert.equal(d.message, "TOP depends on row order, but the ORDER BY of 'lt_rows' is not kept here. Add ORDER BY to this query.");
  assert.equal(
    applyTextEdits(text, d.fixes[0].edits),
    caller("CALL \"app::p_sorted\"('EU', lt_rows);", 'et_out = SELECT TOP 5 id, placed FROM :lt_rows ORDER BY placed DESC;')
  );
});

test('HANA-LINT-009: a table function that returns a called procedure output', () => {
  const text = [
    'FUNCTION "app::tf_main" () RETURNS TABLE (id INTEGER, placed DATE) LANGUAGE SQLSCRIPT READS SQL DATA AS BEGIN',
    "  CALL \"app::p_sorted\"('EU', lt_rows);",
    '  RETURN :lt_rows;',
    'END',
  ].join('\n');
  const [d] = findings(text, undefined, 'hdbtablefunction');
  assert.equal(d.ruleId, 'HANA-LINT-009');
  assert.equal(text.slice(d.start, d.end), 'lt_rows');
  assert.equal(
    d.message,
    "A table function's rows reach the caller in no order, so the order that 'lt_rows' receives from \"app::p_sorted\" is lost. Sort in the query that reads the function."
  );
});

test('called procedures: silent when the order is kept or not certain', () => {
  const silent = [
    // Read by position, passed whole to another call, or never read.
    caller("CALL \"app::p_sorted\"('EU', lt_rows);", 'ev_n = :lt_rows.id[1];', 'et_out = SELECT id, placed FROM :lt_rows;'),
    caller("CALL \"app::p_sorted\"('EU', lt_rows);", 'CALL "app::p_next"(:lt_rows);'),
    caller("CALL \"app::p_sorted\"('EU', lt_rows);"),
    // Written again, or the caller's own output: an outermost call keeps the order.
    caller("CALL \"app::p_sorted\"('EU', lt_rows);", 'lt_rows = SELECT * FROM :lt_rows;', 'et_out = SELECT * FROM :lt_rows;'),
    caller("CALL \"app::p_sorted\"('EU', et_out);"),
    // The caller sorts every query that reads the output.
    caller("CALL \"app::p_sorted\"('EU', lt_rows);", 'et_out = SELECT TOP 5 id, placed FROM :lt_rows ORDER BY id;'),
    caller("CALL \"app::p_sorted\"('EU', lt_rows);", 'et_out = SELECT id, placed FROM :lt_rows ORDER BY placed DESC;'),
    // A procedure that does not sort, and one the index does not hold.
    caller("CALL \"app::p_plain\"('EU', lt_rows);", 'et_out = SELECT * FROM :lt_rows;'),
  ];
  const index = indexOf({
    ...FILES,
    'src/p_plain.hdbprocedure': ['hdbprocedure', SORTED_PROC.replace('p_sorted', 'p_plain').replace(' ORDER BY placed DESC', '')],
  });
  for (const text of silent) assert.deepEqual(summary(text, index, 'hdbprocedure'), [], text);
  const reads = caller("CALL \"app::p_sorted\"('EU', lt_rows);", 'et_out = SELECT * FROM :lt_rows;');
  assert.deepEqual(findings(reads, undefined, 'hdbprocedure', CONSUMER).length, 1);
  assert.deepEqual(summary(reads, new SchemaIndex(), 'hdbprocedure'), []);
  assert.deepEqual(findings(reads, undefined, 'hdbprocedure', `${ROOT}/src/p_sorted.hdbprocedure`), []);
});

test('called procedures: two definitions of one procedure with different orders', () => {
  const index = indexOf({
    ...FILES,
    'other/p_sorted.hdbprocedure': ['hdbprocedure', SORTED_PROC.replace('ORDER BY placed DESC', 'ORDER BY id')],
  });
  const text = caller("CALL \"app::p_sorted\"('EU', lt_rows);", 'et_out = SELECT * FROM :lt_rows;');
  assert.deepEqual(summary(text, index, 'hdbprocedure'), []);
});

// ---- results of a table type: positions named by the type's columns ------------------------------------------------

const TYPED: Record<string, [string, string]> = {
  ...FILES,
  'src/tt_rows.hdbtabletype': ['hdbtabletype', 'TYPE "app::tt_rows" AS TABLE (id INTEGER, "placedAt" DATE)'],
  'src/p_typed.hdbprocedure': [
    'hdbprocedure',
    'PROCEDURE "app::p_typed" (OUT et_rows "app::tt_rows") LANGUAGE SQLSCRIPT READS SQL DATA AS BEGIN\n  et_rows = SELECT order_id, placed_at FROM orders ORDER BY placed_at DESC;\nEND',
  ],
  'src/tf_typed.hdbtablefunction': [
    'hdbtablefunction',
    'FUNCTION "app::tf_typed" () RETURNS "app::tt_rows" LANGUAGE SQLSCRIPT AS BEGIN\n  RETURN SELECT order_id, placed_at FROM orders ORDER BY placed_at;\nEND',
  ],
};

test('HANA-LINT-009: the QuickFix names the columns of a table type by position', () => {
  const index = indexOf(TYPED);
  const called = caller('CALL "app::p_typed"(lt_rows);', 'et_out = SELECT TOP 5 * FROM :lt_rows;');
  const [d] = findings(called, index, 'hdbprocedure');
  assert.equal(d.ruleId, 'HANA-LINT-009');
  assert.equal(d.fixes[0].title, `Add 'ORDER BY "placedAt" DESC'`);

  const tf = 'SELECT TOP 1 id FROM "app::tf_typed"();';
  const [f] = findings(tf, index);
  assert.equal(applyTextEdits(tf, f.fixes[0].edits), 'SELECT TOP 1 id FROM "app::tf_typed"() ORDER BY "placedAt";');
});

test('HANA-LINT-009: no QuickFix when the table type is unknown or of another width', () => {
  const tf = 'SELECT TOP 1 id FROM "app::tf_typed"();';
  const without = { ...TYPED };
  delete without['src/tt_rows.hdbtabletype'];
  const wider = { ...TYPED, 'src/tt_rows.hdbtabletype': ['hdbtabletype', 'TYPE "app::tt_rows" AS TABLE (id INTEGER, at DATE, n INTEGER)'] as [string, string] };
  for (const files of [without, wider]) {
    const [d, ...rest] = findings(tf, indexOf(files));
    assert.equal(rest.length, 0);
    assert.equal(d.ruleId, 'HANA-LINT-009');
    assert.deepEqual(d.fixes, []);
  }
});

// ---- HANA-LINT-009 trigger 3: positional reads of a table variable -------------------------------------------------

test('HANA-LINT-009: a fixed row of a table variable that a sorted source of another file fills', () => {
  const cases: Array<[string[], string, string]> = [
    [['lt = SELECT order_id AS id, placed_at FROM "app::v_recent";'], 'the view "app::v_recent"', 'placed_at DESC'],
    [['lt = SELECT * FROM "app::s_recent" WHERE order_id > 5;'], 'the view "app::s_recent"', 'placed_at DESC'],
    [['lt = SELECT * FROM "app::model.Recent";'], 'the view "app::model.Recent"', '"placedAt" desc'],
    [['lt = SELECT id FROM "app::tf_top"();'], 'the function "app::tf_top"', 'placed'],
    [['CALL "app::p_sorted"(\'EU\', lt_rows);', 'lt = SELECT id FROM :lt_rows;'], "'lt_rows'", 'placed DESC'],
  ];
  for (const [fill, label, items] of cases) {
    const body = [...fill, 'ev_n = :lt.id[1];'];
    const text = caller(...body);
    const [d, ...rest] = findings(text, undefined, 'hdbprocedure');
    // The output of the called procedure is explained: no HANA-PERF-020 trigger 5.
    assert.deepEqual(rest, [], text);
    assert.equal(`${d.ruleId}@${text.slice(d.start, d.end)}`, 'HANA-LINT-009@:lt.id[1]');
    assert.ok(d.message.includes(`does not keep the ORDER BY of ${label}. Add`), d.message);
    const query = fill[fill.length - 1];
    const fixed = applyTextEdits(text, d.fixes[0].edits);
    assert.equal(fixed, caller(...fill.slice(0, -1), query.replace(/;$/, ` ORDER BY ${items};`), 'ev_n = :lt.id[1];'));
    assert.deepEqual(summary(fixed, undefined, 'hdbprocedure'), [], fixed);
  }
});

test('HANA-LINT-009: no positional read without a certain source', () => {
  const text = caller('lt = SELECT order_id AS id FROM "app::v_recent";', 'ev_n = :lt.id[1];');
  assert.deepEqual(findings(text, null, 'hdbprocedure'), []);
  for (const body of [
    ['lt = SELECT order_id AS id FROM "app::v_plain";', 'ev_n = :lt.id[1];'],
    ['lt = SELECT order_id AS id, placed_at FROM "app::v_recent" ORDER BY placed_at DESC;', 'ev_n = :lt.id[RECORD_COUNT(:lt)];'],
    // Read straight from the output: the called procedure's rows keep their positions.
    ['CALL "app::p_sorted"(\'EU\', lt_rows);', 'ev_n = :lt_rows.id[1];'],
  ]) {
    assert.deepEqual(summary(caller(...body), undefined, 'hdbprocedure'), [], body[0]);
  }
});

test('HANA-LINT-009: positional reads of a variable with a table type of another file', () => {
  const type = (text: string): SchemaIndex => indexOf({ ...FILES, 'src/tt.hdbtabletype': ['hdbtabletype', text] });
  const plain = type('TYPE "app::tt" AS TABLE (id INTEGER)');
  const sorted = type('TYPE "app::tt" AS TABLE (id INTEGER) SQLSCRIPT SEARCH KEY (id)');
  const reading = (declared: string): string =>
    caller(`DECLARE lt ${declared};`, 'lt = SELECT order_id AS id FROM "app::v_recent";', 'ev_n = :lt.id[1];');
  for (const declared of ['"app::tt"', 'TABLE LIKE "app::tt"', 'TABLE LIKE "app::t_orders"']) {
    assert.deepEqual(summary(reading(declared), plain, 'hdbprocedure'), ['HANA-LINT-009@:lt.id[1]'], declared);
  }
  // SAP HANA sorts the rows of a sorted table variable at every assignment.
  assert.deepEqual(summary(reading('"app::tt"'), sorted, 'hdbprocedure'), []);
  assert.deepEqual(summary(reading('TABLE LIKE "app::tt"'), sorted, 'hdbprocedure'), []);
  assert.deepEqual(summary(reading('"app::tt" SEARCH KEY (id)'), plain, 'hdbprocedure'), []);
  assert.deepEqual(summary(reading('"app::tt_unknown"'), plain, 'hdbprocedure'), []);
});

test('searchKey: a sorted table type, whose change announces the name', () => {
  const read = (text: string) => extractSchemaContent({ text, languageId: 'hdbtabletype', file: `${ROOT}/x`, root: ROOT, path: 'x' });
  const plain = read('TYPE "app::tt" AS TABLE ("SEARCH" INTEGER, id INTEGER)');
  const sorted = read('TYPE "app::tt" AS TABLE ("SEARCH" INTEGER, id INTEGER) SQLSCRIPT SEARCH KEY (id);');
  assert.equal(plain.objects[0].searchKey, undefined);
  assert.equal(sorted.objects[0].searchKey, true);
  assert.deepEqual(sorted.objects[0].columns?.map((c) => c.name), ['SEARCH', 'ID']);
  assert.deepEqual([...changedSignatureNames(plain, sorted)], ['tt']);
});

// ---- procedures of the same file (no index needed) -----------------------------------------------------------------

/** Two procedures of one `.sql` file: a sorting callee (or `callee`) and a caller with `body`. */
function sameFile(callee: string, ...body: string[]): string {
  return [
    'CREATE PROCEDURE p_sorted (IN iv_region NVARCHAR(10), OUT et_rows TABLE (id INTEGER, placed DATE)) LANGUAGE SQLSCRIPT READS SQL DATA AS BEGIN',
    `  ${callee}`,
    'END;',
    'CREATE PROCEDURE p_main (OUT et_out TABLE (id INTEGER, placed DATE), OUT ev_n INTEGER) LANGUAGE SQLSCRIPT READS SQL DATA AS BEGIN',
    ...body.map((line) => `  ${line}`),
    'END;',
  ].join('\n');
}

const SORTING = 'et_rows = SELECT order_id AS id, placed_at AS placed FROM orders WHERE region = :iv_region ORDER BY placed DESC;';

test('HANA-PERF-020 trigger 5 and HANA-LINT-009: the sorted output of a procedure of the same file', () => {
  const reads = sameFile(SORTING, "CALL p_sorted('EU', lt_rows);", 'et_out = SELECT id, placed FROM :lt_rows;');
  const [d, ...rest] = findings(reads, null);
  assert.equal(rest.length, 0);
  assert.equal(d.ruleId, 'HANA-PERF-020');
  assert.equal(reads.slice(d.start, d.end), 'lt_rows');
  assert.match(d.message, /^'lt_rows' receives the sorted output 'et_rows' of p_sorted, /);

  const top = sameFile(SORTING, "CALL p_sorted('EU', lt_rows);", 'et_out = SELECT TOP 5 id, placed FROM :lt_rows;');
  const [t, ...others] = findings(top, null);
  assert.equal(others.length, 0);
  assert.equal(t.ruleId, 'HANA-LINT-009');
  assert.equal(t.fixes[0].title, `Add 'ORDER BY placed DESC'`);
  // The same with the index: the file's own procedure decides.
  assert.deepEqual(summary(top, new SchemaIndex()), ['HANA-LINT-009@TOP']);
});

test('procedures of the same file: silent when the callee does not sort or the caller keeps the order', () => {
  const silent = [
    sameFile(SORTING.replace(' ORDER BY placed DESC', ''), "CALL p_sorted('EU', lt_rows);", 'et_out = SELECT TOP 5 id, placed FROM :lt_rows;'),
    sameFile(`${SORTING}\n  et_rows = SELECT * FROM :et_rows;`, "CALL p_sorted('EU', lt_rows);", 'et_out = SELECT id, placed FROM :lt_rows;'),
    sameFile(SORTING, "CALL p_sorted('EU', lt_rows);", 'ev_n = :lt_rows.id[1];', 'et_out = SELECT id, placed FROM :lt_rows;'),
    sameFile(SORTING, "CALL p_sorted('EU', et_out);"),
  ];
  for (const text of silent) assert.deepEqual(findings(text, null), [], text);
});

test('procedures of the same file: a table type of the index names the QuickFix columns', () => {
  const text = sameFile(SORTING, "CALL p_sorted('EU', lt_rows);", 'et_out = SELECT TOP 5 * FROM :lt_rows;')
    .replace('OUT et_rows TABLE (id INTEGER, placed DATE)', 'OUT et_rows "app::tt_rows"')
    .replace('order_id AS id, placed_at AS placed', 'order_id, placed_at')
    .replace('ORDER BY placed DESC', 'ORDER BY placed_at DESC');
  const [d] = findings(text, indexOf(TYPED));
  assert.equal(d.fixes[0].title, `Add 'ORDER BY "placedAt" DESC'`);
  const [n] = findings(text, null);
  assert.deepEqual(n.fixes, []);
});
