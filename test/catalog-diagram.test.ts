/** The database diagram of a catalog (docs/specs/connectivity/catalog-diagram.md §2, §3). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SystemViewReader } from '../src/analyzer/query-columns';
import { Catalog } from '../src/connectivity/catalog';
import { associationOf, CatalogGraph, createdIn, placeOf, RequestStopped, type CatalogDrawing, type CatalogGraphSource } from '../src/connectivity/catalog-diagram';
import { fileOf, objectOfFile } from '../src/connectivity/catalog-objects';
import { DEFAULT_NODE_KINDS, NODE_KINDS, RELATION_KINDS, type DiagramEdge, type ShownNode } from '../src/diagram/database-diagram';
import { defaultFilter, emptyDiagramFile, hideObjects, withExpanded, type DiagramFile } from '../src/diagram/diagram-file';
import type { DiagramFilter } from '../src/diagram/protocol';
import { catalogStandIn, type CatalogContent, type CatalogStandIn } from './helpers/catalog-stand-in';
import { CLOSE, DIAGRAM } from './helpers/diagram-catalog';

/** The reference catalogs, with one view. */
const systemView: SystemViewReader = ({ schema, name }) =>
  (schema === 'SYS' || schema === 'PUBLIC') && name === 'M_TABLES'
    ? { name: 'SYS.M_TABLES', schema: 'SYS', view: 'M_TABLES', result: { columns: [{ name: 'RECORD_COUNT', type: 'BIGINT', key: false, notNull: false }], complete: true, leading: 0, ordered: true }, card: () => '' }
    : undefined;

function setUp(content: CatalogContent = DIAGRAM, more: Partial<CatalogGraphSource> = {}): { readonly db: CatalogStandIn; readonly graph: CatalogGraph } {
  const db = catalogStandIn(content);
  const catalog = new Catalog(db);
  return { db, graph: new CatalogGraph({ connection: 'DEV', ask: (run) => run(catalog), systemView, workspaceOf: () => undefined, ...more }) };
}
const withCode = [...NODE_KINDS];
const fileFor = (focus: string[] | undefined, more: Partial<DiagramFilter> = {}): DiagramFile => emptyDiagramFile({ ...defaultFilter(), ...more }, focus);
const draw = (graph: CatalogGraph, focus: string[] | undefined, more: Partial<DiagramFilter> = {}, schema = 'APP', limit = 1000): Promise<CatalogDrawing> => graph.draw({ file: fileFor(focus, more), schema, limit });

const nameOf = (n: ShownNode): string => (n.schema && !n.fullName.startsWith(`${n.schema}.`) ? `${n.schema}.${n.fullName}` : n.fullName);
const names = ({ resolved }: CatalogDrawing): string[] => resolved.diagram.nodes.map(nameOf);
const node = ({ resolved }: CatalogDrawing, name: string): ShownNode => {
  const found = resolved.diagram.nodes.find((n) => nameOf(n) === name);
  assert.ok(found, `${name} is not among ${resolved.diagram.nodes.map(nameOf).join(', ')}`);
  return found;
};
/** The lines from an object: `<label or kind> <target>`. */
const lines = (drawing: CatalogDrawing, from: string): string[] => {
  const { nodes, edges } = drawing.resolved.diagram;
  const byId = new Map(nodes.map((n) => [n.id, nameOf(n)]));
  const { id } = node(drawing, from);
  return edges.filter((e) => e.from === id).map((e) => `${e.label ?? e.kind} ${byId.get(e.to)}`).sort();
};
const line = (drawing: CatalogDrawing, from: string, to: string): DiagramEdge => {
  const [a, b] = [node(drawing, from).id, node(drawing, to).id];
  const found = drawing.resolved.diagram.edges.find((e) => e.from === a && e.to === b);
  assert.ok(found, `${from} -> ${to}`);
  return found;
};
const APP = (kind: string, name: string): string => fileOf(kind, 'APP', name);

test('a schema: its tables, views and types, and what stands next to them', async () => {
  const { graph, db } = setUp();
  const drawing = await draw(graph, undefined);
  assert.deepEqual(names(drawing), [
    'APP.CUSTOMERS', 'APP.FAR', 'APP.LOG', 'APP.ORDERS', 'APP.TT_LINES', 'APP.TT_LOCAL', 'APP.V_ADMIN', 'APP.V_OPEN', 'APP.app.db::CV_SALES',
    'HR.PEOPLE', 'SY_ELSEWHERE', 'OTHER.FIN.LEDGER', 'SYS.M_TABLES', 'SYS.OWN_ADDITION', 'APP.F_VIEWED',
  ]);
  const details = Object.fromEntries(drawing.resolved.diagram.nodes.map((n) => [nameOf(n), n.detail]));
  assert.equal(details['APP.FAR'], 'virtual table');
  assert.equal(details['APP.app.db::CV_SALES'], 'calculation view');
  assert.equal(details['APP.V_OPEN'], 'view');
  assert.equal(details['APP.TT_LINES'], 'table type');
  assert.equal(details['HR.PEOPLE'], 'not in the catalog');
  assert.match(node(drawing, 'SY_ELSEWHERE').title, /synonym\nIts target OTHER\.X\.PARTS is in another database, or you may not see it\./);
  // the table of another schema is a neighbour to expand, and so is its view over the helper view
  assert.equal(node(drawing, 'APP.ORDERS').hidden, 1);
  assert.equal(node(drawing, 'APP.app.db::CV_SALES').hidden, 1);
  // neither the text of a routine nor its parameters were read
  assert.ok(!db.statements.some(({ sql }) => /PROCEDURE_PARAMETERS|DEFAULT_SCHEMA_NAME/.test(sql)));
});

test('a table: columns, keys, and its relations from the catalog', async () => {
  const drawing = await draw(setUp().graph, [APP('table', 'ORDERS')]);
  assert.deepEqual(names(drawing), ['APP.CUSTOMERS', 'APP.ORDERS', 'APP.V_OPEN', 'CRM.PARTNERS']);
  const orders = node(drawing, 'APP.ORDERS');
  assert.equal(orders.focus, true);
  assert.equal(orders.title, 'APP.ORDERS\ntable\nDEV');
  assert.deepEqual(orders.columns, [
    { name: 'ID', type: 'INTEGER', key: true, notNull: true },
    { name: 'CUSTOMER', type: 'INTEGER', foreignKey: true },
    { name: 'partner.ID', type: 'INTEGER', foreignKey: true },
    { name: 'STATUS', type: 'NVARCHAR(1)' },
  ]);
  const key = line(drawing, 'APP.ORDERS', 'APP.CUSTOMERS');
  assert.equal(key.title, 'Foreign key FK_CUSTOMER\nORDERS (CUSTOMER) → CUSTOMERS (ID)\nON DELETE CASCADE\nON UPDATE RESTRICT\nCardinality: 0..* to 0..1');
  const managed = line(drawing, 'APP.ORDERS', 'CRM.PARTNERS');
  assert.equal(managed.kind, 'managed-association');
  assert.deepEqual([managed.sourceColumns, managed.targetColumns, managed.ends?.source?.text, managed.ends?.target?.text], [['partner.ID'], ['ID'], '*', '1']);
  const open = line(drawing, 'APP.CUSTOMERS', 'APP.ORDERS');
  assert.equal(open.kind, 'unmanaged-association');
  assert.equal(open.pairsComplete, false, 'the filter narrows the rows');
  assert.deepEqual([open.ends?.source?.text, open.ends?.target?.text], ['1', '*']);
});

test('associations: conditions of SQL and CDS', () => {
  const row = (condition: string, filter: string | null = null, name = 'A'): ReturnType<typeof associationOf> =>
    associationOf({ SCHEMA_NAME: 'S', OBJECT_NAME: 'T', ASSOCIATION_NAME: name, TARGET_SCHEMA_NAME: 'S', TARGET_OBJECT_NAME: 'a.b::U', JOIN_CONDITION: condition, JOIN_CARDINALITY: 'MANY TO ONE', DEFAULT_FILTER: filter });
  const short = (r: ReturnType<typeof associationOf>): unknown => r && [r.kind, r.sourceColumns, r.targetColumns, r.pairsComplete];
  assert.deepEqual(short(row('P = A.ID')), ['unmanaged-association', ['P'], ['ID'], undefined]);
  assert.deepEqual(short(row(`P = "A 2".ID AND "A 2".N = 'x'`, null, 'A 2')), ['unmanaged-association', ['P'], ['ID'], false]);
  assert.deepEqual(short(row('"customer"."id" = "customer.id"', null, 'customer')), ['managed-association', ['customer.id'], ['id'], undefined]);
  assert.deepEqual(short(row('"orders"."customer.id" = "id"', null, 'orders')), ['unmanaged-association', ['id'], ['customer.id'], undefined]);
  assert.deepEqual(row('P = A.ID')?.target, { schema: 'S', name: 'a.b::U' });
  assert.deepEqual(row('P = A.ID')?.cardinality, { sourceMax: '*', targetMax: 1 });
});

test('a view: the synonyms that it uses are on the line, and a scalar function is no source', async () => {
  const drawing = await draw(setUp().graph, [APP('view', 'V_OPEN')], { kinds: withCode });
  assert.deepEqual(lines(drawing, 'APP.V_OPEN'), ['view-source APP.CUSTOMERS', 'view-source APP.F_VIEWED', 'view-source APP.ORDERS']);
  assert.equal(line(drawing, 'APP.V_OPEN', 'APP.CUSTOMERS').title, 'V_OPEN reads CUSTOMERS\nThrough the synonym SY_CUSTOMERS');
});

test('system views: one node with the columns of the reference catalogs, also through the public synonym', async () => {
  const drawing = await draw(setUp().graph, [APP('view', 'V_ADMIN')]);
  assert.deepEqual(lines(drawing, 'APP.V_ADMIN'), ['view-source OTHER.FIN.LEDGER', 'view-source SYS.M_TABLES', 'view-source SYS.OWN_ADDITION', 'view-source SY_ELSEWHERE']);
  assert.deepEqual(node(drawing, 'SYS.M_TABLES').columns.map(({ name }) => name), ['RECORD_COUNT']);
  assert.equal(node(drawing, 'SYS.OWN_ADDITION').kind, 'systemView');
  assert.equal(node(drawing, 'SYS.OWN_ADDITION').columnsComplete, false);
});

test('modeled views: a relation to a helper view is one to its view', async () => {
  const { graph } = setUp();
  const sales = await draw(graph, [APP('view', 'app.db::CV_SALES')]);
  assert.deepEqual(names(sales), ['APP.V_OPEN', 'APP.app.db::CV_SALES', 'CRM.V_ALL']);
  const top = await draw(graph, undefined, {}, '_SYS_BIC');
  assert.deepEqual(names(top), ['_SYS_BIC.shop/AN_SALES', '_SYS_BIC.shop/CV_TOP']);
  assert.deepEqual(lines(top, '_SYS_BIC.shop/CV_TOP'), ['view-source _SYS_BIC.shop/AN_SALES']);
  assert.equal(node(top, '_SYS_BIC.shop/AN_SALES').detail, 'analytic view');
});

test('a procedure with its text: what it reads, writes and calls, with the places', async () => {
  const drawing = await draw(setUp().graph, [APP('procedure', 'P_CLOSE')], { kinds: withCode });
  // the static EXEC names a table that the dependencies do not have; the one that does not exist, the type of the variable and the library of SYS give nothing
  assert.deepEqual(lines(drawing, 'APP.P_CLOSE'), ['calls CRM.P_SYNC', 'parameter type APP.TT_LINES', 'reads APP.CUSTOMERS', 'writes APP.LOG', 'writes APP.ORDERS']);
  const update = line(drawing, 'APP.P_CLOSE', 'APP.ORDERS');
  assert.equal(CLOSE.slice(update.start, update.end), 'ORDERS');
  assert.equal(node(drawing, 'APP.P_CLOSE').dynamicSql, undefined);
  // the text of a neighbour is read, too
  assert.equal(node(drawing, 'CRM.P_SYNC').dynamicSql, true);
  assert.deepEqual(lines(drawing, 'CRM.P_SYNC'), ['reads APP.ORDERS']);
});

test('a routine without its text: the dependencies, and whether it only reads', async () => {
  const { graph } = setUp();
  const secret = await draw(graph, [APP('procedure', 'P_SECRET')], { kinds: withCode });
  assert.deepEqual(lines(secret, 'APP.P_SECRET'), ['calls APP.F_RATE', 'calls APP.L_TOOLS', 'parameter type APP.TT_LINES', 'uses APP.F_INNER', 'uses APP.ORDERS']);
  const unclear = line(secret, 'APP.P_SECRET', 'APP.ORDERS');
  assert.equal(unclear.kind, 'reads');
  assert.equal(unclear.title, 'P_SECRET uses ORDERS\nThe database does not say whether it also writes.');
  assert.deepEqual(lines(await draw(graph, [APP('procedure', 'P_REPORT')], { kinds: withCode }), 'APP.P_REPORT'), ['reads APP.ORDERS']);
  assert.deepEqual(lines(await draw(graph, [APP('function', 'F_INNER')], { kinds: withCode }), 'APP.F_INNER'), ['reads APP.LOG']);
});

test('a filter for writing alone reads the texts of the neighbours to know them', async () => {
  const relations = RELATION_KINDS.filter((kind) => kind === 'writes');
  const drawing = await draw(setUp().graph, [APP('table', 'ORDERS')], { kinds: withCode, relations });
  assert.deepEqual(names(drawing), ['APP.ORDERS', 'APP.P_CLOSE']);
});

test('the code of a schema comes with the routines, the table functions of the code among them', async () => {
  const { graph, db } = setUp();
  await draw(graph, undefined);
  const before = db.statements.length;
  const drawing = await draw(graph, undefined, { kinds: withCode });
  assert.deepEqual(drawing.resolved.diagram.nodes.filter(({ kind }) => kind === 'routine' || kind === 'function').map(nameOf), ['APP.F_VIEWED', 'APP.F_INNER', 'APP.F_RATE', 'APP.L_TOOLS', 'APP.P_CLOSE', 'APP.P_REPORT', 'APP.P_SECRET']);
  assert.ok(db.statements.length > before);
  // nothing is read twice
  const after = db.statements.length;
  const again = await draw(graph, undefined, { kinds: withCode });
  assert.equal(db.statements.length, after);
  assert.deepEqual(again.resolved.diagram, drawing.resolved.diagram);
  await draw(graph, undefined, { relations: ['foreign-key'] });
  assert.equal(db.statements.length, after);
});

test('the name filter runs in the database, with * for any characters', async () => {
  const { graph } = setUp();
  assert.deepEqual(names(await draw(graph, undefined, { name: ' r*rs ', kinds: DEFAULT_NODE_KINDS })), ['APP.ORDERS']);
  assert.deepEqual(names(await draw(graph, undefined, { name: 'nothing' })), []);
});

test('a schema over the limit: only the objects are counted, until the user asks for all', async () => {
  const { graph, db } = setUp();
  const { resolved } = await draw(graph, undefined, {}, 'BIG');
  assert.deepEqual(resolved.diagram, { nodes: [], edges: [], tooMany: { count: 1200, limit: 1000 } });
  assert.equal(db.statements.length, 1);
  const all = await draw(graph, undefined, {}, 'BIG', Infinity);
  assert.equal(all.resolved.diagram.nodes.length, 1200);
  // parts of 500 names
  assert.equal(db.statements.filter(({ sql }) => sql.includes('OBJECT_DEPENDENCIES')).length, 3);
});

test('an expansion reads the relations of what it shows, and a hidden object stays away', async () => {
  const { graph } = setUp();
  const start = fileFor([APP('table', 'ORDERS')]);
  const first = await graph.draw({ file: start, schema: 'APP', limit: 1000 });
  assert.equal(node(first, 'APP.V_OPEN').hidden, 2);
  const expanded = await graph.draw({ file: withExpanded(start, APP('view', 'V_OPEN')), schema: 'APP', limit: 1000 });
  assert.deepEqual(names(expanded), ['APP.CUSTOMERS', 'APP.ORDERS', 'APP.V_OPEN', 'APP.app.db::CV_SALES', 'CRM.PARTNERS', 'APP.F_VIEWED']);
  const hidden = await graph.draw({ file: hideObjects(start, [APP('view', 'V_OPEN')], new Set()), schema: 'APP', limit: 1000 });
  assert.deepEqual(names(hidden), ['APP.CUSTOMERS', 'APP.ORDERS', 'CRM.PARTNERS']);
  assert.equal(hidden.resolved.hiddenCount, 1);
  // a new reading finds the expanded object by its key
  const anew = await setUp().graph.draw({ file: withExpanded(start, APP('view', 'V_OPEN')), schema: 'APP', limit: 1000 });
  assert.deepEqual(names(anew), names(expanded));
});

test('an object that is gone leaves an empty diagram', async () => {
  const { resolved } = await draw(setUp().graph, [APP('table', 'GONE')]);
  assert.deepEqual(resolved.diagram.nodes, []);
});

test('a request that nobody waits for ends before its next part', async () => {
  const { graph, db } = setUp();
  let parts = 0;
  await assert.rejects(
    graph.draw({ file: fileFor(undefined), schema: 'APP', limit: 1000 }, () => {
      if (++parts > 2) throw new RequestStopped();
    }),
    RequestStopped,
  );
  const read = db.statements.length;
  assert.ok(names(await draw(graph, undefined)).length > 0, 'what was read is kept');
  assert.ok(db.statements.length > read);
});

test('the columns of a line come from the text of the routine', async () => {
  const { graph } = setUp();
  const drawing = await draw(graph, [APP('procedure', 'P_CLOSE')], { kinds: withCode });
  const read = await graph.columnsOf(line(drawing, 'APP.P_CLOSE', 'APP.CUSTOMERS'), drawing);
  assert.deepEqual(read, { title: 'P_CLOSE reads CUSTOMERS\nThrough the synonym SY_CUSTOMERS\nReads the column NAME', reads: ['NAME'], writes: [] });
  const written = await graph.columnsOf(line(drawing, 'APP.P_CLOSE', 'APP.ORDERS'), drawing);
  assert.deepEqual([written?.reads, written?.writes], [['ID'], ['STATUS']]);
  const secret = await draw(graph, [APP('procedure', 'P_SECRET')], { kinds: withCode });
  assert.equal(await graph.columnsOf(line(secret, 'APP.P_SECRET', 'APP.ORDERS'), secret), undefined);
});

test('the place of an object, a column and a line in a definition', async () => {
  const { graph } = setUp();
  const drawing = await draw(graph, [APP('procedure', 'P_CLOSE')], { kinds: withCode });
  const close = createdIn(CLOSE, new Set(['procedure']))!;
  const at = (text: string, { start, end }: { readonly start: number; readonly end: number }): string => text.slice(start, end);
  assert.equal(at(CLOSE, placeOf(close, {})), 'P_CLOSE');
  assert.equal(at(CLOSE, placeOf(close, { column: 'TOTAL' })), 'TOTAL');
  assert.equal(at(CLOSE, placeOf(close, { column: 'GONE' })), 'P_CLOSE', 'the name without it');
  // the text names the synonym
  assert.equal(at(CLOSE, placeOf(close, graph.soughtOf(line(drawing, 'APP.P_CLOSE', 'APP.CUSTOMERS'), drawing))), 'SY_CUSTOMERS');
  assert.equal(at(CLOSE, placeOf(close, graph.soughtOf(line(drawing, 'APP.P_CLOSE', 'APP.ORDERS'), drawing))), 'ORDERS');

  // a constraint by its name, also when the file names another table
  const sql = 'CREATE TABLE ORDERS (ID INTEGER, CUSTOMER INTEGER, CONSTRAINT FK_CUSTOMER FOREIGN KEY (CUSTOMER) REFERENCES OLD_CUSTOMERS (ID))';
  const orders = createdIn(sql, new Set(['table']))!;
  const tables = await draw(graph, [APP('table', 'ORDERS')]);
  const keys = tables.resolved.diagram.edges.find((e) => e.kind === 'foreign-key')!;
  assert.match(at(sql, placeOf(orders, graph.soughtOf(keys, tables))), /FK_CUSTOMER|FOREIGN KEY|OLD_CUSTOMERS/);
  assert.equal(createdIn('not a definition', new Set(['table'])), undefined);
});

test('an object that a file of the workspace defines has its path', async () => {
  const { graph } = setUp(DIAGRAM, { workspaceOf: ({ name }) => (name === 'ORDERS' ? 'db/src/orders.hdbtable' : undefined) });
  const drawing = await draw(graph, [APP('table', 'ORDERS')]);
  assert.equal(node(drawing, 'APP.ORDERS').workspace, 'db/src/orders.hdbtable');
  assert.match(node(drawing, 'APP.ORDERS').title, /\nDEV\nDefined in the workspace by db\/src\/orders\.hdbtable$/);
  assert.equal(node(drawing, 'APP.CUSTOMERS').workspace, undefined);
  assert.deepEqual(graph.objectOf(node(drawing, 'APP.CUSTOMERS')), { kind: 'table', schema: 'APP', name: 'CUSTOMERS', type: 'COLUMN' });
});

test('the key of an object has its name back, whatever the name is', () => {
  for (const [schema, name] of [['S', 'T'], ['a"b', 'x"."y'], ['_SYS_BIC', 'p.q/V'], ['S', 'n::a\nb']]) assert.deepEqual(objectOfFile(fileOf('table', schema, name)), { schema, name });
  assert.equal(objectOfFile('external:S.T'), undefined);
  assert.equal(objectOfFile('untitled:x.hdbtable'), undefined);
});
