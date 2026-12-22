/**
 * Database diagram files without VS Code: the format, the keys of the objects, reconciling a saved arrangement with
 * a changed index, the edits of the diagram, and the layout of grouped and arranged diagrams.
 * Spec: docs/specs/diagnostics/database-diagram-file.md §2 – §4, §6, §9.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import type { SystemViewReader } from '../src/analyzer/query-columns';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { ALL_PLATFORMS } from '../src/analyzer/target-platforms';
import { systemViewReader } from '../src/sql/object-intellisense';
import { NODE_KINDS, schemaGraph, type Diagram, type SchemaGraph } from '../src/diagram/database-diagram';
import {
  clearPositions,
  defaultFilter,
  drawnMissing,
  emptyDiagramFile,
  groupObjects,
  hideObjects,
  nodeKeys,
  parseDiagramFile,
  placeObjects,
  removeKeys,
  renameGroup,
  resetExpansion,
  resolveDiagramFile,
  setColumns,
  setPositions,
  showHidden,
  showWorkspace,
  stringifyDiagramFile,
  syncObjects,
  ungroupObjects,
  withExpanded,
  type DiagramFile,
  type SavedObject,
} from '../src/diagram/diagram-file';
import { boxFrames, computeLayout, pickBoxes, type Frame, type LayeredEngine, type LayoutInput, type LayoutResult, type Point } from '../src/diagram/layout';
import { routeArranged } from '../src/diagram/route';
import { REPO_ROOT } from './helpers/conformance';

const FIXTURES = path.join(REPO_ROOT, 'test/fixtures/database-diagram');

const filesOf = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? filesOf(p) : [p];
  });

/** The graph of a fixture project, or of `files` (path -> [language, text]); `systemViews`: the catalog lookup of the index. */
function graphOf(project: string | Record<string, [string, string]>, systemViews?: SystemViewReader): SchemaGraph {
  const index = new SchemaIndex();
  index.useSystemViews(systemViews);
  const root = `mem://${typeof project === 'string' ? project : 'ws'}`;
  const entries: [string, string, string][] =
    typeof project === 'string'
      ? filesOf(path.join(FIXTURES, project))
          .sort()
          .map((f) => {
            const rel = path.relative(path.join(FIXTURES, project), f).split(path.sep).join('/');
            const ext = path.extname(f).slice(1);
            return [rel, ext === 'sql' ? 'hanasql' : ext, fs.readFileSync(f, 'utf8')];
          })
      : Object.entries(project).map(([p, [languageId, text]]) => [p, languageId, text]);
  for (const [rel, languageId, text] of entries) {
    index.set(`${root}/${rel}`, extractSchemaContent({ text, languageId, file: `${root}/${rel}`, root, path: rel }));
  }
  return schemaGraph(index);
}

const table = (text: string): [string, string] => ['hdbtable', text];

/** A file from its members: objects and groups as plain records. */
function fileOf(f: Partial<Omit<DiagramFile, 'objects' | 'groups'>> & { objects?: Record<string, SavedObject>; groups?: Record<string, string[]> }): DiagramFile {
  return {
    ...emptyDiagramFile(f.filter, f.focus),
    ...(f.expanded ? { expanded: f.expanded } : {}),
    ...(f.version ? { version: f.version } : {}),
    groups: new Map(Object.entries(f.groups ?? {})),
    objects: new Map(Object.entries(f.objects ?? {})),
  };
}

const keyNames = (g: SchemaGraph, d: Diagram): string[] => {
  const keys = nodeKeys(g);
  return d.nodes.map((n) => `${keys.get(n.id)}${n.hidden ? ` +${n.hidden}` : ''}`);
};
const objectsOf = (f: DiagramFile): Record<string, SavedObject> => Object.fromEntries(f.objects);
const groupsOf = (f: DiagramFile): Record<string, readonly string[]> => Object.fromEntries(f.groups);

// ---------------------------------------------------------------------------
// format (§2)
// ---------------------------------------------------------------------------

const FULL = `{
  "expanded": ["shop::Customers"],
  "filter": {
    "folder": "db/src",
    "kinds": ["table", "view", "external"],
    "name": "ord",
    "relations": ["foreign-key", "view-source"],
    "unchecked": ["tableType", "function", "routine", "systemView"]
  },
  "focus": ["shop::Orders"],
  "groups": {
    "Billing": ["shop::Invoices", "shop::Payments"],
    "Core": ["shop::Orders"]
  },
  "objects": {
    "shop::Invoices": { "x": 340, "y": 24 },
    "shop::Orders": {},
    "shop::Payments": { "columns": "none", "x": 340, "y": 210 },
    "shop::Tariffs": { "columns": "all", "hidden": true, "x": -12, "y": 0 }
  },
  "version": 1
}
`;

test('format: the stable text of a file with every member, sorted whatever the order of the input', () => {
  const shuffled = JSON.stringify({
    version: 1,
    objects: {
      'shop::Tariffs': { y: 0.2, x: -12.4, hidden: true, columns: 'all' },
      'shop::Payments': { y: 210, columns: 'none', x: 340 },
      'shop::Orders': {},
      'shop::Invoices': { x: 340, y: 24 },
    },
    groups: { Core: ['shop::Orders'], Billing: ['shop::Payments', 'shop::Invoices'] },
    focus: ['shop::Orders'],
    filter: {
      unchecked: ['systemView', 'routine', 'function', 'tableType'],
      relations: ['view-source', 'foreign-key'],
      name: 'ord',
      kinds: ['external', 'view', 'table'],
      folder: 'db/src',
    },
    expanded: ['shop::Customers'],
  });
  const parsed = parseDiagramFile(shuffled);
  assert.ok('file' in parsed);
  assert.equal(stringifyDiagramFile(parsed.file), FULL);
  // read and written again: the same text
  const again = parseDiagramFile(FULL);
  assert.ok('file' in again);
  assert.equal(stringifyDiagramFile(again.file), FULL);
  // a file nobody arranged
  assert.equal(
    stringifyDiagramFile(emptyDiagramFile()),
    `{
  "filter": {
    "folder": "",
    "kinds": ["table", "view", "tableType", "function", "systemView", "external"],
    "name": "",
    "relations": ["foreign-key", "managed-association", "unmanaged-association", "view-source", "reads", "writes", "calls", "parameter-type"],
    "unchecked": ["routine"]
  },
  "objects": {},
  "version": 1
}
`
  );
});

test('format: moving one object changes one line', () => {
  const parsed = parseDiagramFile(FULL);
  assert.ok('file' in parsed);
  const moved = stringifyDiagramFile(setPositions(parsed.file, new Map([['shop::Invoices', { x: 400.4, y: 30 }]]))).split('\n');
  const before = FULL.split('\n');
  assert.equal(moved.length, before.length);
  const changed = before.filter((line, i) => line !== moved[i]);
  assert.deepEqual(changed, ['    "shop::Invoices": { "x": 340, "y": 24 },']);
  assert.ok(moved.includes('    "shop::Invoices": { "x": 400, "y": 30 },'));
});

test('format: system views in a file of the first format, and kinds unchecked by the user', () => {
  const kindsOf = (text: string): readonly string[] => {
    const parsed = parseDiagramFile(text);
    assert.ok('file' in parsed);
    return parsed.file.filter.kinds;
  };
  // a file written before system views had a kind: it shows them, and its other kinds stay as they were
  const old = '{ "filter": { "kinds": ["table", "view", "external"] }, "objects": {}, "version": 1 }';
  assert.deepEqual(kindsOf(old), ['table', 'view', 'systemView', 'external']);
  // a file that unchecks system views keeps them unchecked, also when read and written again
  const unchecked: DiagramFile = fileOf({ filter: { ...defaultFilter(), kinds: ['table', 'view', 'external'] } });
  const text = stringifyDiagramFile(unchecked);
  assert.match(text, /"relations": \[[^\]]*\],\n {4}"unchecked": \["tableType", "function", "routine", "systemView"\]\n {2}\}/);
  assert.deepEqual(kindsOf(text), ['table', 'view', 'external']);
  assert.equal(stringifyDiagramFile(fileOf({ filter: { ...defaultFilter(), kinds: kindsOf(text) as DiagramFile['filter']['kinds'] } })), text);
  // every kind checked: no unchecked member
  assert.ok(!stringifyDiagramFile(emptyDiagramFile({ ...defaultFilter(), kinds: NODE_KINDS })).includes('unchecked'));
  // only system views unchecked
  assert.deepEqual(kindsOf('{ "filter": { "kinds": ["table", "view", "tableType", "function", "external"], "unchecked": ["systemView"] }, "objects": {}, "version": 1 }'), [
    'table',
    'view',
    'tableType',
    'function',
    'external',
  ]);
  // an unknown kind in unchecked is ignored
  assert.deepEqual(kindsOf('{ "filter": { "kinds": ["table"], "unchecked": ["synonym"] }, "objects": {}, "version": 1 }'), ['table', 'systemView']);
});

test('format: routines stay out of a file written before them, and a file that checks them keeps them', () => {
  const filterOf = (text: string): DiagramFile['filter'] => {
    const parsed = parseDiagramFile(text);
    assert.ok('file' in parsed);
    return parsed.file.filter;
  };
  const code = ['reads', 'writes', 'calls', 'parameter-type'];
  const file = (filter: object): string => JSON.stringify({ version: 1, filter, objects: {} });
  // written before routines: unchecked, with the relations of the code ready for when they are checked
  const old = filterOf(file({ kinds: ['table', 'view', 'tableType', 'function', 'systemView', 'external'], relations: ['foreign-key', 'view-source'] }));
  assert.deepEqual(old.kinds, NODE_KINDS.filter((k) => k !== 'routine'));
  assert.deepEqual(old.relations, ['foreign-key', 'view-source', ...code]);
  // the file shows the data model alone, with no line of the table function that a view reads
  const hdi = graphOf('hdi');
  const shown = resolveDiagramFile(hdi, fileOf({ filter: { ...old, relations: defaultFilter().relations } })).diagram;
  assert.ok(shown.nodes.some((n) => n.kind === 'function'));
  assert.ok(shown.edges.length > 0 && shown.edges.every((e) => !code.includes(e.kind)));
  // a file that names routines says which relations it shows
  const own = filterOf(file({ kinds: ['table', 'routine'], relations: ['writes'], unchecked: ['systemView'] }));
  assert.deepEqual([own.kinds, own.relations], [['table', 'routine'], ['writes']]);
  assert.deepEqual(filterOf(file({ kinds: ['table'], relations: ['reads'], unchecked: ['routine'] })).relations, ['reads']);
  // read and written again
  for (const filter of [old, own]) assert.deepEqual(filterOf(stringifyDiagramFile(fileOf({ filter }))), filter);
});

test('format: text that is no diagram, members of the wrong type, keys in two groups and a newer version', () => {
  assert.ok('error' in parseDiagramFile('{ "objects": '));
  assert.deepEqual(parseDiagramFile('[1, 2]'), { error: 'the file holds no JSON object' });
  // empty text: a diagram nobody arranged
  const empty = parseDiagramFile('  \n');
  assert.ok('file' in empty);
  assert.equal(stringifyDiagramFile(empty.file), stringifyDiagramFile(emptyDiagramFile()));

  const parsed = parseDiagramFile(
    JSON.stringify({
      version: 'one',
      filter: { folder: 7, kinds: ['table', 'synonym'], relations: 'all' },
      focus: 'shop::Orders',
      groups: { B: ['x', 'y'], A: ['y', 3], Empty: [] },
      objects: { x: { x: 10 }, y: { columns: 'some', hidden: 'yes', x: 1, y: 2 }, z: 'here' },
      extra: true,
    })
  );
  assert.ok('file' in parsed && !('readOnly' in parsed));
  const f = parsed.file;
  assert.equal(f.version, 1);
  // a file without unchecked kinds names the kinds of the first format it shows; system views came later
  assert.deepEqual(f.filter, { ...defaultFilter(), kinds: ['table', 'systemView'] });
  assert.equal(f.focus, undefined);
  assert.deepEqual(objectsOf(f), { x: {}, y: { x: 1, y: 2 }, z: {} });
  // y is in A and in B: A, first in name order, keeps it
  assert.deepEqual(groupsOf(f), { A: ['y'], B: ['x'] });
  assert.ok(!stringifyDiagramFile(f).includes('extra'));

  const newer = parseDiagramFile('{ "version": 2, "objects": {} }');
  assert.ok('file' in newer && newer.readOnly === true);
});

// ---------------------------------------------------------------------------
// keys (§3.1)
// ---------------------------------------------------------------------------

test('keys: names with and without a schema, external objects, and repeated names', () => {
  const hdi = graphOf('hdi');
  const keys = [...nodeKeys(hdi).values()];
  for (const k of ['shop::Orders', 'shop::sales.Header', 'IMPORT_BUFFER', 'SYS.TABLES', '_SYS_BIC.legacy.models/CV_SALES', 'stock::Warehouses', 'shop::Rates']) {
    assert.ok(keys.includes(k), k);
  }
  assert.ok([...nodeKeys(graphOf('xsc')).values()].includes('SALES.sales.data::Product'));

  const twins = graphOf({
    'a/T.hdbtable': table('COLUMN TABLE T (ID INTEGER)'),
    'b/T.hdbtable': table('COLUMN TABLE T (ID INTEGER)'),
    'b/U.hdbtable': table('COLUMN TABLE U (ID INTEGER)'),
  });
  assert.deepEqual([...nodeKeys(twins).values()], ['T @ a/T.hdbtable', 'T @ b/T.hdbtable', 'U']);
});

test('keys: a system view has the key it had as an external object, and keeps its saved place', () => {
  const hdi = graphOf('hdi', systemViewReader(ALL_PLATFORMS, 'all'));
  const tables = hdi.nodes.find((n) => n.fullName === 'SYS.TABLES')!;
  assert.equal(tables.kind, 'systemView');
  assert.equal(nodeKeys(hdi).get(tables.id), 'SYS.TABLES');
  // a file of the first format: the system view was an external object of the same key, under the External filter
  const parsed = parseDiagramFile(
    '{ "filter": { "kinds": ["table", "view", "external"] }, "objects": { "SYS.TABLES": { "columns": "all", "x": 500, "y": 40 } }, "version": 1 }'
  );
  assert.ok('file' in parsed);
  const r = resolveDiagramFile(hdi, parsed.file);
  assert.ok(r.diagram.nodes.some((n) => n.id === tables.id));
  assert.deepEqual(r.positions[tables.id], { x: 500, y: 40 });
  assert.equal(r.columns[tables.id], 'all');
  assert.deepEqual(r.missing, []);
});

// ---------------------------------------------------------------------------
// reconciliation (§3.2, §3.3)
// ---------------------------------------------------------------------------

const ORDERS = {
  'db/src/Orders.hdbtable': table('COLUMN TABLE ORDERS (ID INTEGER PRIMARY KEY, CUSTOMER_ID INTEGER REFERENCES CUSTOMERS (ID))'),
  'db/src/Customers.hdbtable': table('COLUMN TABLE CUSTOMERS (ID INTEGER PRIMARY KEY, REGION_ID INTEGER REFERENCES REGIONS (ID))'),
  'db/src/Regions.hdbtable': table('COLUMN TABLE REGIONS (ID INTEGER PRIMARY KEY)'),
  'db/src/Tariffs.hdbtable': table('COLUMN TABLE TARIFFS (ID INTEGER PRIMARY KEY)'),
};
const SAVED = fileOf({
  filter: { ...defaultFilter(), folder: 'db/src' },
  objects: {
    ORDERS: { x: 400, y: 20 },
    CUSTOMERS: { x: 200, y: 20, columns: 'none' },
    REGIONS: { x: 0, y: 20 },
    TARIFFS: { hidden: true, x: 0, y: 300 },
  },
  groups: { Sales: ['CUSTOMERS', 'ORDERS'] },
});

test('reconciliation: a file against the index it was saved from', () => {
  const g = graphOf(ORDERS);
  const r = resolveDiagramFile(g, SAVED);
  assert.deepEqual(keyNames(g, r.diagram), ['ORDERS', 'CUSTOMERS', 'REGIONS']);
  assert.equal(r.hiddenCount, 1);
  assert.deepEqual(r.missing, []);
  const id = (k: string): string => r.idOf.get(k)!;
  assert.deepEqual(r.positions, { [id('ORDERS')]: { x: 400, y: 20 }, [id('CUSTOMERS')]: { x: 200, y: 20 }, [id('REGIONS')]: { x: 0, y: 20 } });
  assert.deepEqual(r.columns, { [id('CUSTOMERS')]: 'none' });
  assert.deepEqual(r.groups, [{ name: 'Sales', members: [id('CUSTOMERS'), id('ORDERS')] }]);
  // written again as it was
  assert.equal(stringifyDiagramFile(syncObjects(SAVED, r)), stringifyDiagramFile(SAVED));
});

test('reconciliation: a removed and a renamed object are missing, a new table of the folder joins without a position', () => {
  const g = graphOf({
    'db/src/Orders.hdbtable': ORDERS['db/src/Orders.hdbtable'],
    // CUSTOMERS renamed CLIENTS; REGIONS and TARIFFS removed; LINES new
    'db/src/Customers.hdbtable': table('COLUMN TABLE CLIENTS (ID INTEGER PRIMARY KEY)'),
    'db/src/Lines.hdbtable': table('COLUMN TABLE LINES (ORDER_ID INTEGER REFERENCES ORDERS (ID))'),
    'db/other/Elsewhere.hdbtable': table('COLUMN TABLE ELSEWHERE (ID INTEGER)'),
  });
  const r = resolveDiagramFile(g, SAVED);
  // ORDERS references a CUSTOMERS that is gone: an external node next to it
  assert.deepEqual(keyNames(g, r.diagram), ['ORDERS', 'CLIENTS', 'LINES', 'CUSTOMERS']);
  assert.deepEqual(
    r.missing.map((m) => `${m.key}${m.hidden ? ' hidden' : ''}`),
    ['REGIONS', 'TARIFFS hidden']
  );
  // the external CUSTOMERS took the saved key's place: it is not missing
  assert.ok(r.idOf.get('CUSTOMERS')?.startsWith('external:'));
  // drawn at its place: the missing object that is not hidden
  assert.deepEqual(drawnMissing(r).map((m) => [m.id, m.x, m.y]), [['missing:REGIONS', 0, 20]]);
  assert.equal(r.hiddenCount, 0);
  // LINES and CLIENTS have no position
  const lines = r.idOf.get('LINES') ?? r.diagram.nodes.find((n) => n.fullName === 'LINES')!.id;
  assert.equal(r.positions[lines], undefined);
  assert.deepEqual(Object.keys(r.positions), [r.idOf.get('ORDERS'), r.idOf.get('CUSTOMERS')]);

  // a write keeps the missing ones, adds the new ones, and drops what the scope does not select
  const written = syncObjects(SAVED, r);
  assert.deepEqual(objectsOf(written), {
    CLIENTS: {},
    CUSTOMERS: { x: 200, y: 20, columns: 'none' },
    LINES: {},
    ORDERS: { x: 400, y: 20 },
    REGIONS: { x: 0, y: 20 },
    TARIFFS: { hidden: true, x: 0, y: 300 },
  });
  assert.deepEqual(groupsOf(written), { Sales: ['CUSTOMERS', 'ORDERS'] });
  // Remove Missing
  assert.deepEqual(Object.keys(objectsOf(removeKeys(written, r.missing.map((m) => m.key)))).sort(), ['CLIENTS', 'CUSTOMERS', 'LINES', 'ORDERS']);
});

test('reconciliation: an object that gets a twin, or loses one, keeps its place', () => {
  const saved = fileOf({ objects: { T: { x: 5, y: 6 } } });
  // a twin appears in another folder: the saved key takes the first
  const two = graphOf({ 'a/T.hdbtable': table('COLUMN TABLE T (ID INTEGER)'), 'b/T.hdbtable': table('COLUMN TABLE T (ID INTEGER)') });
  const r2 = resolveDiagramFile(two, saved);
  assert.deepEqual(r2.positions, { [two.nodes[0].id]: { x: 5, y: 6 } });
  const written = syncObjects(saved, r2);
  assert.deepEqual(objectsOf(written), { 'T @ a/T.hdbtable': { x: 5, y: 6 }, 'T @ b/T.hdbtable': {} });
  // the first twin is removed: the saved key of the second keeps its place, the first is missing
  const b = graphOf({ 'b/T.hdbtable': table('COLUMN TABLE T (ID INTEGER)') });
  const both = setPositions(written, new Map([['T @ b/T.hdbtable', { x: 50, y: 60 }]]));
  const rb = resolveDiagramFile(b, both);
  assert.deepEqual(rb.positions, { [b.nodes[0].id]: { x: 50, y: 60 } });
  assert.deepEqual(rb.missing.map((m) => m.key), ['T @ a/T.hdbtable']);
  assert.deepEqual(objectsOf(syncObjects(both, rb)), { T: { x: 50, y: 60 }, 'T @ a/T.hdbtable': { x: 5, y: 6 } });
});

test('reconciliation: hidden objects are not shown, counted or expanded through; focus and expanded keys', () => {
  const g = graphOf({
    'A.hdbtable': table('COLUMN TABLE A (ID INTEGER PRIMARY KEY, B_ID INTEGER REFERENCES B (ID))'),
    'B.hdbtable': table('COLUMN TABLE B (ID INTEGER PRIMARY KEY, C_ID INTEGER REFERENCES C (ID))'),
    'C.hdbtable': table('COLUMN TABLE C (ID INTEGER PRIMARY KEY)'),
    'D.hdbtable': table('COLUMN TABLE D (ID INTEGER PRIMARY KEY, A_ID INTEGER REFERENCES A (ID))'),
  });
  const focused = fileOf({ focus: ['A'], expanded: ['B'] });
  assert.deepEqual(keyNames(g, resolveDiagramFile(g, focused).diagram), ['A', 'B', 'C', 'D']);
  const hiddenB = hideObjects(focused, ['B'], new Set());
  const r = resolveDiagramFile(g, hiddenB);
  // B is hidden: C, reached through it, is gone too, and A counts no hidden neighbour
  assert.deepEqual(keyNames(g, r.diagram), ['A', 'D']);
  assert.equal(r.hiddenCount, 1);
  assert.deepEqual(objectsOf(syncObjects(hiddenB, r)), { A: {}, B: { hidden: true }, D: {} });
  assert.deepEqual(keyNames(g, resolveDiagramFile(g, showHidden(hiddenB)).diagram), ['A', 'B', 'C', 'D']);
  // the workspace scope, without expansions
  assert.equal(showWorkspace(focused).focus, undefined);
  assert.equal(showWorkspace(focused).expanded, undefined);
  assert.equal(resetExpansion(focused).expanded, undefined);
  assert.deepEqual(withExpanded(focused, 'C').expanded, ['B', 'C']);
  assert.equal(withExpanded(focused, 'B'), focused);
  // a focus whose objects are all gone shows nothing, not the workspace
  assert.deepEqual(resolveDiagramFile(g, fileOf({ focus: ['GONE'] })).diagram.nodes, []);
});

test('reconciliation: without a limit every match is shown, and what a write keeps does not hold that', () => {
  const g = graphOf('hdi');
  const file = emptyDiagramFile();
  const limited = resolveDiagramFile(g, file, 3);
  assert.ok(limited.diagram.tooMany);
  const all = resolveDiagramFile(g, file, Infinity);
  assert.equal(all.diagram.tooMany, undefined);
  assert.equal(all.diagram.nodes.filter((n) => n.kind !== 'external' && n.kind !== 'systemView').length, limited.diagram.tooMany.count);
  const written = JSON.parse(stringifyDiagramFile(syncObjects(file, all))) as object;
  assert.deepEqual(Object.keys(written).sort(), ['filter', 'objects', 'version']);
});

test('reconciliation: a diagram with too many objects keeps its file as it is', () => {
  const g = graphOf(ORDERS);
  const r = resolveDiagramFile(g, SAVED, 1);
  assert.ok(r.diagram.tooMany);
  assert.equal(syncObjects(SAVED, r), SAVED);
  assert.deepEqual(drawnMissing(r), []);
});

// ---------------------------------------------------------------------------
// edits (§4)
// ---------------------------------------------------------------------------

test('edits: hide, columns, groups, Arrange and the positions the layout gave', () => {
  const f = SAVED;
  // hiding a missing object removes it from the file and its groups
  const hidden = hideObjects(f, ['ORDERS', 'REGIONS'], new Set(['REGIONS']));
  assert.deepEqual(objectsOf(hidden).ORDERS, { x: 400, y: 20, hidden: true });
  assert.equal(objectsOf(hidden).REGIONS, undefined);
  assert.deepEqual(objectsOf(showHidden(hidden)).TARIFFS, { x: 0, y: 300 });

  assert.deepEqual(objectsOf(setColumns(f, ['ORDERS'], 'all')).ORDERS, { x: 400, y: 20, columns: 'all' });
  assert.deepEqual(objectsOf(setColumns(f, ['CUSTOMERS'], undefined)).CUSTOMERS, { x: 200, y: 20 });

  // grouping takes objects out of their other groups; a group without objects is gone
  const regrouped = groupObjects(f, ['ORDERS', 'CUSTOMERS', 'NEW'], 'Core');
  assert.deepEqual(groupsOf(regrouped), { Core: ['CUSTOMERS', 'NEW', 'ORDERS'] });
  assert.deepEqual(objectsOf(regrouped).NEW, {});
  assert.deepEqual(groupsOf(groupObjects(f, ['REGIONS'], 'Sales')), { Sales: ['CUSTOMERS', 'ORDERS', 'REGIONS'] });
  assert.deepEqual(groupsOf(ungroupObjects(f, ['ORDERS'])), { Sales: ['CUSTOMERS'] });
  assert.deepEqual(groupsOf(ungroupObjects(f, ['ORDERS', 'CUSTOMERS'])), {});
  assert.deepEqual(groupsOf(renameGroup(f, 'Sales', 'Selling')!), { Selling: ['CUSTOMERS', 'ORDERS'] });
  assert.equal(renameGroup(regrouped, 'Core', 'Core')?.groups.size, 1);
  assert.equal(renameGroup(groupObjects(f, ['REGIONS'], 'Geo'), 'Geo', 'Sales'), undefined);
  assert.equal(renameGroup(f, 'Nothing', 'Else'), undefined);

  // Arrange removes every position and keeps the rest
  assert.deepEqual(objectsOf(clearPositions(f)), { ORDERS: {}, CUSTOMERS: { columns: 'none' }, REGIONS: {}, TARIFFS: { hidden: true } });

  // the positions the layout gave: kept once the diagram is arranged, or on a move
  const fresh = fileOf({ objects: { A: {}, B: {} } });
  const placed = new Map<string, Point>([['A', { x: 1.6, y: 2 }], ['B', { x: 3, y: 4 }]]);
  assert.equal(placeObjects(fresh, placed, false), fresh);
  assert.deepEqual(objectsOf(placeObjects(fresh, placed, true)), { A: { x: 2, y: 2 }, B: { x: 3, y: 4 } });
  const arranged = fileOf({ objects: { A: { x: 0, y: 0 }, B: {} } });
  assert.deepEqual(objectsOf(placeObjects(arranged, placed, false)), { A: { x: 0, y: 0 }, B: { x: 3, y: 4 } });
});

// ---------------------------------------------------------------------------
// layout (§6)
// ---------------------------------------------------------------------------

const engine = async (): Promise<LayeredEngine> => (await import('@mermaid-js/core/layout')).layered as unknown as LayeredEngine;

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const boxOf = (input: LayoutInput, result: LayoutResult, id: string): Rect => {
  const n = input.nodes.find((x) => x.id === id)!;
  const c = result.nodes[id];
  return { x0: c.x - n.width / 2, y0: c.y - n.height / 2, x1: c.x + n.width / 2, y1: c.y + n.height / 2 };
};
const overlaps = (a: Rect, b: Rect): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
/** Whether an axis-aligned leg runs through the inside of a box. */
const through = (a: Point, b: Point, r: Rect): boolean => {
  const inner = { x0: r.x0 + 1, y0: r.y0 + 1, x1: r.x1 - 1, y1: r.y1 - 1 };
  const lo = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) };
  const hi = { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) };
  return lo.x < inner.x1 && hi.x > inner.x0 && lo.y < inner.y1 && hi.y > inner.y0;
};

/** Seven boxes in two columns and the relations between them, a self-reference among them. */
const ARRANGED: LayoutInput = {
  seq: 3,
  routing: 'stepped',
  nodes: [
    { id: 'a', width: 160, height: 80 },
    { id: 'b', width: 160, height: 120 },
    { id: 'c', width: 160, height: 60 },
    { id: 'd', width: 180, height: 100 },
    { id: 'e', width: 160, height: 60 },
    { id: 'f', width: 160, height: 60 },
    { id: 'new', width: 150, height: 70 },
  ],
  edges: [
    { id: 'a-d', from: 'a', to: 'd', width: 0, height: 0 },
    { id: 'b-d', from: 'b', to: 'd', width: 40, height: 16 },
    { id: 'c-a', from: 'c', to: 'a', width: 0, height: 0 },
    { id: 'c-e', from: 'c', to: 'e', width: 0, height: 0 },
    { id: 'e-b', from: 'e', to: 'b', width: 0, height: 0, startLabel: { width: 20, height: 14 }, endLabel: { width: 20, height: 14 } },
    { id: 'f-f', from: 'f', to: 'f', width: 0, height: 0 },
    { id: 'd-new', from: 'd', to: 'new', width: 0, height: 0 },
  ],
  positions: {
    a: { x: -100, y: -40 },
    b: { x: -100, y: 160 },
    c: { x: -100, y: 400 },
    d: { x: 300, y: 60 },
    e: { x: 300, y: 380 },
    f: { x: 650, y: 400 },
  },
};

test('layout: an arranged diagram keeps its boxes, places a new one next to its neighbour and routes around the boxes', async () => {
  const result = computeLayout(await engine(), ARRANGED);
  const input = ARRANGED;
  for (const [id, p] of Object.entries(input.positions!)) {
    const r = boxOf(input, result, id);
    assert.deepEqual({ x: r.x0, y: r.y0 }, p, id);
  }
  // the new box: 90 pixels right of d, which leads to it, overlapping nothing
  const placedBox = boxOf(input, result, 'new');
  assert.equal(placedBox.x0, 300 + 180 + 90);
  for (const n of input.nodes) if (n.id !== 'new') assert.ok(!overlaps(placedBox, boxOf(input, result, n.id)), `new overlaps ${n.id}`);
  // the drawing spans the boxes left of and above 0, 0
  assert.ok(result.left <= -100 - 24 && result.top <= -40 - 24);
  for (const n of input.nodes) {
    const r = boxOf(input, result, n.id);
    assert.ok(r.x0 >= result.left && r.y0 >= result.top && r.x1 <= result.left + result.width && r.y1 <= result.top + result.height, n.id);
  }
  for (const e of input.edges) {
    const p = result.edges[e.id].points;
    assert.ok(p.length >= 2, e.id);
    for (let i = 1; i < p.length; i++) {
      assert.ok(Math.abs(p[i].x - p[i - 1].x) < 0.5 || Math.abs(p[i].y - p[i - 1].y) < 0.5, `${e.id} square`);
      for (const n of input.nodes) assert.ok(!through(p[i - 1], p[i], boxOf(input, result, n.id)), `${e.id} through ${n.id}`);
    }
  }
  // the sides that face each other: a's right to d's left; b, above e, is entered from below
  const ad = result.edges['a-d'].points;
  assert.equal(ad[0].x, boxOf(input, result, 'a').x1);
  assert.equal(ad[ad.length - 1].x, boxOf(input, result, 'd').x0);
  const eb = result.edges['e-b'].points;
  assert.equal(eb[eb.length - 1].x, boxOf(input, result, 'b').x1);
  // a self-reference loops out of the right side and into the top
  const ff = result.edges['f-f'].points;
  const f = boxOf(input, result, 'f');
  assert.equal(ff[0].x, f.x1);
  assert.equal(ff[ff.length - 1].y, f.y0);
  // the label of b-d, and the texts of e-b outside the boxes
  assert.ok(result.edges['b-d'].label);
  for (const at of [result.edges['e-b'].startLabel, result.edges['e-b'].endLabel]) {
    assert.ok(at);
    for (const n of input.nodes) assert.ok(!overlaps({ x0: at.x - 10, y0: at.y - 7, x1: at.x + 10, y1: at.y + 7 }, boxOf(input, result, n.id)), n.id);
  }
});

test('layout: straight and curved lines of an arranged diagram, and boxes without a placed neighbour in a row under the rest', async () => {
  const run = await engine();
  const lonely: LayoutInput = {
    ...ARRANGED,
    nodes: [...ARRANGED.nodes, { id: 'x', width: 150, height: 50 }, { id: 'y', width: 150, height: 50 }],
  };
  for (const routing of ['straight', 'curved'] as const) {
    const result = computeLayout(run, { ...lonely, routing });
    for (const e of lonely.edges) assert.ok(result.edges[e.id].points.length >= 2, `${routing} ${e.id}`);
    const bottom = Math.max(...ARRANGED.nodes.map((n) => boxOf(lonely, result, n.id).y1));
    const x = boxOf(lonely, result, 'x');
    const y = boxOf(lonely, result, 'y');
    assert.ok(x.y0 >= bottom + 90 && y.y0 === x.y0 && y.x0 === x.x1 + 60, routing);
  }
  const straight = computeLayout(run, { ...lonely, routing: 'straight' }).edges['a-d'].points;
  assert.equal(straight.length, 2);
});

test('layout: the layered layout keeps the boxes of a group inside its frame', async () => {
  const input: LayoutInput = {
    seq: 1,
    routing: 'stepped',
    nodes: [
      { id: 'a', width: 150, height: 80 },
      { id: 'b', width: 150, height: 60 },
      { id: 'c', width: 150, height: 100 },
      { id: 'd', width: 150, height: 60 },
    ],
    edges: [
      { id: 'a-c', from: 'a', to: 'c', width: 0, height: 0 },
      { id: 'c-b', from: 'c', to: 'b', width: 0, height: 0 },
      { id: 'd-a', from: 'd', to: 'a', width: 0, height: 0 },
    ],
    groups: [
      { name: 'Pair', members: ['a', 'b'], titleWidth: 40 },
      { name: 'Gone', members: ['zz'], titleWidth: 40 },
    ],
  };
  const result = computeLayout(await engine(), input);
  assert.equal(result.left, 0);
  assert.deepEqual(Object.keys(result.groups), ['Pair']);
  const frame = result.groups.Pair;
  for (const id of ['a', 'b']) {
    const r = boxOf(input, result, id);
    assert.ok(r.x0 >= frame.x + 12 && r.x1 <= frame.x + frame.width - 12 && r.y0 >= frame.y + 36 && r.y1 <= frame.y + frame.height - 12, id);
  }
  for (const id of ['c', 'd']) assert.ok(!overlaps(boxOf(input, result, id), { x0: frame.x, y0: frame.y, x1: frame.x + frame.width, y1: frame.y + frame.height }), id);
});

/**
 * The routes of an arranged diagram, stepped with the end room of the symbols, as `from-to` (or the third name of a
 * line) → `x,y` points; with `ports`, every line has its ends at columns.
 */
const routesOf = (
  boxes: Record<string, [number, number, number, number]>,
  lines: readonly (readonly [string, string, string?])[],
  ports?: { source: number; target: number }
): Record<string, string[]> => {
  const nodes = Object.entries(boxes).map(([id, [, , width, height]]) => ({ id, width, height }));
  const positions = Object.fromEntries(Object.entries(boxes).map(([id, [x, y]]) => [id, { x, y }]));
  const edges = lines.map(([from, to, id]) => ({ id: id ?? `${from}-${to}`, from, to, ...(ports ? { ports } : {}) }));
  const routes = routeArranged(nodes, positions, edges, { routing: 'stepped', portPitch: 20, trackMargin: ports ? 50 : 30 });
  const out: Record<string, string[]> = {};
  for (const e of edges) {
    const p = routes[e.id].points;
    out[e.id] = p.map((q) => `${q.x},${q.y}`);
    // no leg passes a box closer than 4 pixels, but where it leaves or enters its own
    for (let i = 1; i < p.length; i++) {
      for (const [id, [x, y, w, h]] of Object.entries(boxes)) {
        if ((i === 1 && id === e.from) || (i === p.length - 1 && id === e.to)) continue;
        assert.ok(!through(p[i - 1], p[i], { x0: x - 5, y0: y - 5, x1: x + w + 5, y1: y + h + 5 }), `${e.id} near ${id}`);
      }
    }
  }
  return out;
};

test('layout: an arranged line runs straight between boxes a few pixels out of line and between facing boxes of different heights', () => {
  // a box dragged 3 pixels down: the ends meet between their spread places
  assert.deepEqual(routesOf({ a: [0, 0, 160, 120], b: [300, 3, 160, 120] }, [['a', 'b']]), { 'a-b': ['160,61.5', '300,61.5'] });
  // a tall box beside a short one: the ends meet as near their spread places as the corners of the short one allow
  assert.deepEqual(routesOf({ a: [0, 0, 160, 200], b: [300, 0, 160, 80] }, [['a', 'b']]), { 'a-b': ['160,68', '300,68'] });
  // the same, one above the other
  assert.deepEqual(routesOf({ a: [0, 0, 160, 60], b: [4, 200, 160, 60] }, [['a', 'b']]), { 'a-b': ['82,60', '82,200'] });
});

test('layout: an arranged line steps once in the gap between facing sides that do not overlap, and takes the tracks around a box in that gap', () => {
  assert.deepEqual(routesOf({ a: [0, 0, 160, 60], b: [300, 200, 160, 60] }, [['a', 'b']]), { 'a-b': ['160,30', '230,30', '230,230', '300,230'] });
  // a box on the step across, and a box on the straight line: the tracks around it
  const stepBlocked = routesOf({ a: [0, 0, 160, 60], b: [400, 200, 160, 60], c: [250, 100, 60, 60] }, [['a', 'b']])['a-b'];
  assert.ok(stepBlocked.length > 4 && !stepBlocked.includes('280,30'), stepBlocked.join(' '));
  const lineBlocked = routesOf({ a: [0, 0, 160, 120], b: [400, 3, 160, 120], c: [250, 40, 60, 40] }, [['a', 'b']])['a-b'];
  assert.ok(lineBlocked.length > 4, lineBlocked.join(' '));
});

test('layout: an arranged route loses a small step next to its ends, and the ends on one side keep their room and order', () => {
  // the straight line at the spread places runs into c; the tracks under e give a step of 5 pixels at each end
  assert.deepEqual(routesOf({ a: [0, 0, 160, 120], b: [600, 0, 160, 120], c: [300, 60, 60, 40], e: [220, -50, 60, 75] }, [['a', 'b']]), { 'a-b': ['160,55', '600,55'] });
  // three lines off one side: two meet their boxes, the third cannot and steps in the gap
  const boxes: Record<string, [number, number, number, number]> = { a: [0, 0, 160, 120], b1: [300, -10, 160, 40], b2: [300, 45, 160, 40], b3: [300, 100, 160, 40] };
  const lines = [['a', 'b3'], ['a', 'b1'], ['a', 'b2']] as const;
  const routes = routesOf(boxes, lines);
  assert.deepEqual(routes, {
    'a-b3': ['160,80', '230,80', '230,120', '300,120'],
    'a-b1': ['160,18', '300,18'],
    'a-b2': ['160,60', '300,60'],
  });
  // the same input, the same routes
  assert.deepEqual(routesOf(boxes, lines), routes);
});

/** The legs of two routes that run beside each other: how far apart and for how long. First and last legs do not count. */
function legGaps(routes: readonly (readonly Point[])[]): { gap: number; length: number }[] {
  const out: { gap: number; length: number }[] = [];
  const legs = routes.flatMap((p, route) => p.slice(2, -1).map((b, i) => ({ route, a: p[i + 1], b })));
  legs.forEach((l, i) => {
    for (const m of legs.slice(0, i)) {
      if (l.route === m.route) continue;
      for (const [across, along] of [['x', 'y'], ['y', 'x']] as const) {
        if (l.a[across] !== l.b[across] || m.a[across] !== m.b[across]) continue;
        const length = Math.min(Math.max(l.a[along], l.b[along]), Math.max(m.a[along], m.b[along])) - Math.max(Math.min(l.a[along], l.b[along]), Math.min(m.a[along], m.b[along]));
        if (length > 0) out.push({ gap: Math.abs(l.a[across] - m.a[across]), length });
      }
    }
  });
  return out;
}
/** Legs beside each other are on one track or at least the line spacing apart. */
const assertSpaced = (routes: Record<string, readonly string[]>, what: string): void => {
  const points = Object.values(routes).map((r) => r.map((p) => ({ x: Number(p.split(',')[0]), y: Number(p.split(',')[1]) })));
  for (const { gap } of legGaps(points)) assert.ok(gap === 0 || gap >= 16, `${what}: legs ${gap} pixels apart in ${JSON.stringify(routes)}`);
};
/** The upright legs of a route between its first and last one. */
const uprights = (route: readonly string[]): number[] => {
  const xs = route.map((p) => Number(p.split(',')[0]));
  return xs.slice(2, -1).filter((x, i) => x === xs[i + 1]);
};

test('layout: the lines beside boxes of different widths lined up in a column run the line spacing apart, or on one track', () => {
  const column = (widths: readonly number[]): Record<string, [number, number, number, number]> => Object.fromEntries(widths.map((w, i) => [`t${i}`, [0, i * 200, w, 104]]));
  const rows = { source: 50, target: 55 };
  // a box that faces the column: the steps in the gap were meant for 390, 394 and 398
  for (const ports of [undefined, rows]) {
    const what = ports ? 'column ends' : 'box ends';
    const facing = { ...column([180, 188, 196]), c: [600, -300, 160, 104] as [number, number, number, number] };
    const routes = routesOf(facing, [['t0', 'c'], ['t1', 'c'], ['t2', 'c']], ports);
    assert.deepEqual(Object.values(routes).map(uprights), [[390], [406], [422]], what);
    // the other way around, the later steps go to the other side
    assert.deepEqual(Object.values(routesOf(facing, [['t2', 'c'], ['t1', 'c'], ['t0', 'c']], ports)).map(uprights), [[398], [382], [366]], what);
    // less than 4 pixels apart: one step
    assert.deepEqual(Object.values(routesOf({ ...facing, ...column([180, 184, 186]) }, [['t0', 'c'], ['t1', 'c'], ['t2', 'c']], ports)).map(uprights), [[390], [390], [390]], what);
    // no room in the gap for a second step: one with the first
    const narrow = 2 * (ports ? 50 : 30) + 20;
    const tight = Object.values(routesOf({ ...column([180, 188]), c: [188 + narrow, -300, 160, 104] }, [['t0', 'c'], ['t1', 'c']], ports)).map(uprights);
    assert.equal(tight[0].length, 1, what);
    assert.deepEqual(tight[0], tight[1], what);
    for (const widths of [[180, 188, 196, 204, 212, 220], [200, 180, 215, 190, 188, 230], [180, 183, 186, 180, 183, 181]]) {
      const boxes = { ...column(widths), c: [600, -300, 160, 104] as [number, number, number, number] };
      const lines = widths.map((_, i) => [`t${i}`, i % 2 === 0 ? 'c' : `t${(i + 3) % widths.length}`] as const);
      const found = routesOf(boxes, lines, ports);
      assertSpaced(found, `${what}, ${widths.join(' ')}`);
      assert.deepEqual(routesOf(boxes, lines, ports), found, 'the same input, the same routes');
    }
  }
  // lines between the boxes of the column, on the tracks right of them: at 230, 238 and 246 before they move apart
  const beside = routesOf(column([180, 188, 196, 180]), [['t0', 't2'], ['t1', 't3'], ['t0', 't3']], rows);
  assert.deepEqual([...new Set(Object.values(beside).flatMap(uprights))].sort((a, b) => a - b), [230, 246, 262]);
  assertSpaced(beside, 'beside the column');
  // left edges out of line: the tracks left of the boxes move left
  const left = routesOf({ a: [300, 0, 160, 104], b: [292, 200, 160, 104], c: [0, 100, 60, 400], d: [300, 400, 160, 104], e: [292, 600, 160, 104] }, [['a', 'd'], ['b', 'e']], rows);
  assertSpaced(left, 'left of the boxes');
});

test('layout: a track without room to move is one with the next track, and keeps clear of every box', () => {
  const rows = { source: 50, target: 55 };
  const boxes: Record<string, [number, number, number, number]> = { a: [0, 0, 180, 104], b: [0, 200, 188, 104], c: [0, 400, 180, 104], d: [0, 600, 188, 104] };
  const lines = [['a', 'c'], ['b', 'd']] as const;
  assert.deepEqual([...new Set(Object.values(routesOf(boxes, lines, rows)).flatMap(uprights))], [230, 246]);
  // a box whose room begins at 244, between them: both lines on the track at 238
  const wall: [number, number, number, number] = [248, 300, 160, 60];
  assert.deepEqual([...new Set(Object.values(routesOf({ ...boxes, wall }, lines, rows)).flatMap(uprights))], [238]);
  // also when it is far down
  assert.deepEqual([...new Set(Object.values(routesOf({ ...boxes, wall: [248, 3000, 160, 60] }, lines, rows)).flatMap(uprights))], [238]);
  // its room begins at 234, between the tracks: the outer one, which it stops nowhere, moves on
  const inner: [number, number, number, number] = [238, 3000, 160, 60];
  assert.deepEqual([...new Set(Object.values(routesOf({ ...boxes, inner }, lines, rows)).flatMap(uprights))], [230, 246]);
  // a box after each track: neither reaches the other nor moves away, so they stay where they are
  assert.deepEqual([...new Set(Object.values(routesOf({ ...boxes, inner, outer: [246, 3200, 160, 60] }, lines, rows)).flatMap(uprights))], [230, 238]);
});

test('layout: a second line between the same two rows runs clear of the boxes and of the line on the next track', () => {
  const rows = { source: 50, target: 55 };
  const boxes: Record<string, [number, number, number, number]> = { a: [0, 0, 180, 104], b: [0, 200, 188, 104], c: [0, 400, 180, 104], d: [0, 600, 188, 104] };
  const lines = [['a', 'c'], ['b', 'd'], ['a', 'c', 'again']] as const;
  const free = routesOf(boxes, lines, rows);
  const at = (routes: Record<string, string[]>, id: string): number => Math.max(...uprights(routes[id]));
  // the next track, at 246, has the line of b and d: the second line goes on to 262
  assert.deepEqual(['a-c', 'b-d', 'again'].map((id) => at(free, id)), [230, 246, 262]);
  assertSpaced(free, 'a second line');
  // a box right of the tracks: `routesOf` checks that no line passes it closer than 4 pixels
  routesOf({ ...boxes, wall: [262, 250, 160, 60] }, lines, rows);
});

/** The end room of the webview: with crow's feet, and with the cardinality as texts. */
const END_ROOMS = { symbols: { portPitch: 20, trackMargin: 30 }, text: { portPitch: 24, trackMargin: 34 } };

/** An arranged input of boxes 180 by 104 pixels at the given corners; a line with ports has its ends at columns. */
const closeBoxes = (corners: Record<string, readonly [number, number]>, lines: readonly (readonly [string, string, [number, number]?])[], endRoom = END_ROOMS.symbols): LayoutInput => ({
  seq: 1,
  routing: 'stepped',
  headRoom: 22,
  endRoom,
  nodes: Object.keys(corners).map((id) => ({ id, width: 180, height: 104 })),
  positions: Object.fromEntries(Object.entries(corners).map(([id, [x, y]]) => [id, { x, y }])),
  edges: lines.map(([from, to, ports], i) => ({ id: `l${i}`, from, to, width: 0, height: 0, ...(ports ? { ports: { source: ports[0], target: ports[1] } } : {}) })),
});

/** The boxes that a line runs through, and those it passes closer than 4 pixels but where it leaves or enters its own. */
const boxesMet = (input: LayoutInput, points: readonly Point[], from: string, to: string): { through: string[]; close: string[] } => {
  const met = { through: new Set<string>(), close: new Set<string>() };
  for (const n of input.nodes) {
    const { x, y } = input.positions![n.id];
    const r = { x0: x, y0: y, x1: x + n.width, y1: y + n.height };
    for (let i = 1; i < points.length; i++) {
      if (through(points[i - 1], points[i], r)) met.through.add(n.id);
      if ((i === 1 && n.id === from) || (i === points.length - 1 && n.id === to)) continue;
      if (through(points[i - 1], points[i], { x0: r.x0 - 5, y0: r.y0 - 5, x1: r.x1 + 5, y1: r.y1 + 5 })) met.close.add(n.id);
    }
  }
  return { through: [...met.through], close: [...met.close] };
};

/** Checks that no line runs through a box or passes one closer than 4 pixels, and that the routes stay the same. */
const assertClear = async (input: LayoutInput, what: string): Promise<LayoutResult> => {
  const result = computeLayout(await engine(), input);
  for (const e of input.edges) {
    const p = result.edges[e.id].points;
    assert.deepEqual(boxesMet(input, p, e.from, e.to), { through: [], close: [] }, `${what}: ${e.id} at ${JSON.stringify(p)}`);
  }
  assert.deepEqual(computeLayout(await engine(), input).edges, result.edges, `${what}: the same input, the same routes`);
  return result;
};

test('layout: the lines between two boxes side by side run through neither, at every gap', async () => {
  for (const [style, endRoom] of Object.entries(END_ROOMS)) {
    for (const ports of [undefined, [50, 55] as [number, number]]) {
      for (const dy of [0, 30, -30, 60, 150]) {
        for (let gap = 20; gap <= 130; gap += 2) {
          for (const right of [true, false]) {
            const what = `${style}, ${ports ? 'column' : 'box'} ends, gap ${gap}, ${dy} lower, ${right ? 'to the right' : 'to the left'}`;
            const corners = { a: [0, 0], b: [right ? 180 + gap : -180 - gap, dy] } as const;
            const one = await assertClear(closeBoxes(corners, [['a', 'b', ports]], endRoom), what);
            // the facing sides from the smallest gap with room for the marks on: twice the end room and 4 pixels
            if (dy < 60 && dy > -60) {
              const p = one.edges.l0.points;
              const facing = [p[0].x, p[p.length - 1].x].join() === (right ? [180, 180 + gap] : [0, -gap]).join();
              assert.equal(facing, gap >= 2 * endRoom.portPitch + 4, what);
            }
            // with a second line between the same places and one that shares only an end
            await assertClear(closeBoxes(corners, [['a', 'b', ports], ['a', 'b', ports], ['a', 'b', ports && [50, 73]]], endRoom), `${what}, three lines`);
          }
        }
      }
    }
  }
});

test('layout: a line steps across in a narrow gap, clear of a box that reaches into it', async () => {
  const rows: [number, number] = [50, 55];
  const pointsOf = async (input: LayoutInput): Promise<string[]> => (await assertClear(input, 'narrow gap')).edges.l0.points.map((p) => `${p.x},${p.y}`);
  assert.deepEqual(await pointsOf(closeBoxes({ a: [0, 0], b: [224, 30] }, [['a', 'b', rows]])), ['180,50', '202,50', '202,85', '224,85']);
  // c, between a and b in height, ends 32 pixels right of a: the step keeps 4 pixels from it
  assert.deepEqual(await pointsOf(closeBoxes({ a: [0, 0], b: [240, 300], c: [32, 150] }, [['a', 'b', rows]])), ['180,50', '216,50', '216,355', '240,355']);
  // c leaves no place with the end room to b: the line goes around, on the right sides
  const blocked = await pointsOf(closeBoxes({ a: [0, 0], b: [240, 300], c: [44, 150] }, [['a', 'b', rows]]));
  assert.equal(blocked[blocked.length - 1], '420,355');
});

test('layout: a line runs around a third box between its ends, also with 20 pixels on each side', async () => {
  for (const ports of [undefined, [50, 55] as [number, number]]) {
    for (const gap of [10, 20, 30, 40, 60]) {
      for (const dy of [0, 10]) {
        await assertClear(closeBoxes({ a: [0, 0], c: [180 + gap, dy], b: [360 + 2 * gap, 0] }, [['a', 'b', ports]]), `${ports ? 'column' : 'box'} ends, gaps ${gap}`);
      }
    }
  }
});

test('layout: a second line without a clear place meets the fewest boxes it can', async () => {
  const rows: [number, number] = [55, 73];
  // four boxes 20 and 30 pixels apart: both lines share the one track in the channel between them
  await assertClear(closeBoxes({ a: [10, 0], b: [210, 0], c: [10, 134], d: [210, 134] }, [['a', 'c', rows], ['a', 'c', rows]]), 'one track');
  // six boxes 20 pixels apart: no parallel place is clear, and the best one meets a single box
  const input = closeBoxes({ a: [10, 0], b: [200, 0], c: [10, 124], d: [210, 124], e: [0, 248], f: [210, 248] }, [['a', 'f', rows], ['a', 'f', rows]]);
  const result = computeLayout(await engine(), input);
  assert.deepEqual(boxesMet(input, result.edges.l0.points, 'a', 'f'), { through: [], close: [] });
  assert.equal(boxesMet(input, result.edges.l1.points, 'a', 'f').close.length, 1);
});

test('layout: lines between boxes that touch or overlap run through as few boxes as they can', async () => {
  const rows: [number, number] = [50, 55];
  for (const ports of [undefined, rows]) {
    for (const gap of [0, 4, 8]) {
      const input = closeBoxes({ a: [0, 0], b: [180 + gap, 20] }, [['a', 'b', ports], ['a', 'b', ports]]);
      const result = computeLayout(await engine(), input);
      for (const e of input.edges) assert.deepEqual(boxesMet(input, result.edges[e.id].points, 'a', 'b').through, [], `gap ${gap}: ${e.id}`);
    }
    // the end at a lies inside b
    const input = closeBoxes({ a: [0, 0], b: [150, 20] }, [['a', 'b', ports]]);
    assert.deepEqual(boxesMet(input, computeLayout(await engine(), input).edges.l0.points, 'a', 'b').through, ['b']);
  }
});

test('layout: the lines of a dense arranged diagram run through no box', async () => {
  // a fixed sequence: boxes 10 to 60 pixels apart, related mostly to near ones
  let seed = 5;
  const next = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const nodes = Array.from({ length: 80 }, (_, i) => ({ id: `n${i}`, width: 150 + Math.floor(next() * 40), height: 60 + Math.floor(next() * 140) }));
  const positions = Object.fromEntries(nodes.map((n, i) => [n.id, { x: (i % 9) * 210 + Math.floor(next() * 10), y: Math.floor(i / 9) * 220 + Math.floor(next() * 10) }]));
  const pairs = new Set<string>();
  while (pairs.size < 80) {
    const a = Math.floor(next() * 80);
    const b = Math.min(79, Math.max(0, a + Math.floor(next() * 22) - 11));
    if (a !== b) pairs.add(`n${a} n${b}`);
  }
  for (const ports of [undefined, { source: 30, target: 50 }]) {
    const edges = [...pairs].map((p) => ({ id: p, from: p.split(' ')[0], to: p.split(' ')[1], width: 0, height: 0, ...(ports ? { ports } : {}) }));
    await assertClear({ seq: 1, routing: 'stepped', headRoom: 22, endRoom: END_ROOMS.symbols, nodes, edges, positions }, `dense, ${ports ? 'column' : 'box'} ends`);
  }
});

test('layout: a large arranged diagram routes every line around the boxes, with tight gaps between them', async () => {
  // a fixed sequence: boxes on a grid with uneven sizes, some only 40 pixels apart, related mostly to near ones
  let seed = 11;
  const next = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const nodes: { id: string; width: number; height: number }[] = [];
  const positions: Record<string, Point> = {};
  for (let i = 0; i < 150; i++) {
    nodes.push({ id: `n${i}`, width: 150 + Math.floor(next() * 100), height: 60 + Math.floor(next() * 200) });
    positions[`n${i}`] = { x: (i % 12) * 340 + Math.floor(next() * 40), y: Math.floor(i / 12) * 340 + Math.floor(next() * 40) };
  }
  const edges = Array.from({ length: 210 }, (_, i) => {
    const a = Math.floor(next() * 150);
    const b = next() < 0.7 ? Math.min(149, Math.max(0, a + Math.floor(next() * 6) - 3)) : Math.floor(next() * 150);
    return { id: `e${i}`, from: `n${a}`, to: `n${b}`, width: 0, height: 0 };
  });
  const input: LayoutInput = { seq: 1, routing: 'stepped', endRoom: { portPitch: 20, trackMargin: 30 }, nodes, edges, positions };
  const started = Date.now();
  const result = computeLayout(await engine(), input);
  assert.ok(Date.now() - started < 5000, 'routed in time');
  const ends = new Map<string, string[]>();
  let straight = 0;
  for (const e of edges) {
    const p = result.edges[e.id].points;
    if (p.length === 2) straight++;
    for (let i = 1; i < p.length; i++) {
      for (const n of nodes) {
        const r = boxOf(input, result, n.id);
        assert.ok(!through(p[i - 1], p[i], r), `${e.id} through ${n.id}`);
        // 4 pixels of room, but where the line leaves or enters its own box
        if ((i === 1 && n.id === e.from) || (i === p.length - 1 && n.id === e.to)) continue;
        assert.ok(!through(p[i - 1], p[i], { x0: r.x0 - 5, y0: r.y0 - 5, x1: r.x1 + 5, y1: r.y1 + 5 }), `${e.id} near ${n.id}`);
      }
    }
    if (e.from === e.to) continue;
    for (const q of [p[0], p[p.length - 1]]) ends.set(`${q.x},${q.y}`, [...(ends.get(`${q.x},${q.y}`) ?? []), e.id]);
  }
  // lines share an end only on a crowded side, through a trunk (§6.3 Ends, Shared ends)
  const sharedEnds = [...ends.values()].filter((ids) => ids.length > 1);
  assert.ok(sharedEnds.length > 0, 'some side is crowded');
  for (const ids of sharedEnds) assert.ok(result.trunks?.some((t) => ids.every((id) => t.edges.includes(id))), `${ids.join(', ')} share an end without a trunk`);
  assert.ok(straight > 0, 'some lines run straight');
  assert.deepEqual(computeLayout(await engine(), input).edges, result.edges);
  /** For how many pixels legs of two lines run closer than the line spacing beside each other, not on one track. */
  const close = (found: LayoutResult): number =>
    legGaps(edges.filter((e) => e.from !== e.to).map((e) => found.edges[e.id].points)).reduce((n, l) => n + (l.gap >= 0.5 && l.gap < 15.5 ? l.length : 0), 0);
  assert.equal(close(result), 0, 'the lines run the line spacing apart, or on one track');
  // the same diagram with line ends at the columns, whose track margin leaves the tracks less room: some stay closer
  const columns: LayoutInput = { ...input, edges: edges.map((e) => ({ ...e, ports: { source: 30, target: 50 } })) };
  const startedColumns = Date.now();
  const byColumn = computeLayout(await engine(), columns);
  assert.ok(Date.now() - startedColumns < 5000, 'routed in time with column ends');
  assert.ok(close(byColumn) < 15000, `column ends: ${close(byColumn)} pixels closer than the line spacing`);
  for (const e of edges) {
    const p = byColumn.edges[e.id].points;
    for (let i = 1; i < p.length; i++) {
      for (const n of nodes) {
        if ((i === 1 && n.id === e.from) || (i === p.length - 1 && n.id === e.to)) continue;
        const r = boxOf(columns, byColumn, n.id);
        assert.ok(!through(p[i - 1], p[i], { x0: r.x0 - 5, y0: r.y0 - 5, x1: r.x1 + 5, y1: r.y1 + 5 }), `column ends: ${e.id} near ${n.id}`);
      }
    }
  }
  assert.deepEqual(computeLayout(await engine(), columns).edges, byColumn.edges);
});

// ---------------------------------------------------------------------------
// line ends at the columns (§6.3, database-diagram.md §4.4)
// ---------------------------------------------------------------------------

/** The middle of row `i` of a box: under the header of 42 pixels and 4 more, 18 pixels a row. */
const row = (i: number): number => 46 + i * 18 + 9;

/**
 * Three tables whose rows reference row 0 of `c`, a second line between the rows of `t0` and `c`, a box `b` under `c`
 * that `c` references, a table `z` whose box end faces a row of `c`, and a view `v` that reads `c`.
 */
const COLUMN_ENDS: LayoutInput = {
  seq: 5,
  routing: 'stepped',
  headRoom: 22,
  endRoom: { portPitch: 20, trackMargin: 30 },
  nodes: [
    { id: 'c', width: 160, height: 42 + 5 * 18 + 8 },
    { id: 't0', width: 160, height: 42 + 6 * 18 + 8 },
    { id: 't1', width: 160, height: 42 + 3 * 18 + 8 },
    { id: 't2', width: 160, height: 42 + 6 * 18 + 8 },
    { id: 'b', width: 160, height: 42 + 3 * 18 + 8 },
    { id: 'z', width: 160, height: 60 },
    { id: 'v', width: 160, height: 60 },
  ],
  edges: [
    { id: 't0-c', from: 't0', to: 'c', width: 0, height: 0, bothHeads: true, ports: { source: row(2), target: row(0) } },
    { id: 't1-c', from: 't1', to: 'c', width: 0, height: 0, bothHeads: true, ports: { source: row(1), target: row(0) } },
    { id: 't2-c', from: 't2', to: 'c', width: 0, height: 0, bothHeads: true, ports: { source: row(4), target: row(0) } },
    { id: 'again', from: 't0', to: 'c', width: 50, height: 16, bothHeads: true, ports: { source: row(2), target: row(0) } },
    { id: 'c-b', from: 'c', to: 'b', width: 0, height: 0, bothHeads: true, ports: { source: row(3), target: row(0) } },
    { id: 'z-c', from: 'z', to: 'c', width: 0, height: 0, bothHeads: true, ports: { target: row(2) } },
    { id: 'v-c', from: 'v', to: 'c', width: 0, height: 0 },
  ],
  positions: {
    c: { x: 400, y: 200 },
    t0: { x: 0, y: 0 },
    t1: { x: 0, y: 200 },
    t2: { x: 0, y: 330 },
    b: { x: 410, y: 520 },
    z: { x: 760, y: 250 },
    v: { x: 0, y: 600 },
  },
};

test('layout: the ends of an arranged diagram at columns meet their rows on the left or right side, with each routing', async () => {
  const run = await engine();
  for (const routing of ['stepped', 'curved', 'straight'] as const) {
    const input = { ...COLUMN_ENDS, routing };
    const result = computeLayout(run, input);
    const at = (id: string, end: 'start' | 'end'): Point => {
      const p = result.edges[id].points;
      return end === 'start' ? p[0] : p[p.length - 1];
    };
    const box = (id: string): Rect => boxOf(input, result, id);
    // each end at its row, on the side that faces the other box
    for (const e of input.edges) {
      for (const [end, offset, id] of [['start', e.ports?.source, e.from], ['end', e.ports?.target, e.to]] as const) {
        if (offset === undefined) continue;
        const r = box(id);
        assert.equal(at(e.id, end).y, r.y0 + offset, `${routing}: ${e.id} at its row of ${id}`);
        assert.ok([r.x0, r.x1].includes(at(e.id, end).x), `${routing}: ${e.id} on the left or right of ${id}`);
      }
    }
    assert.equal(at('t1-c', 'end').x, box('c').x0, `${routing}: the left side of c faces t1`);
    assert.equal(at('z-c', 'end').x, box('c').x1, `${routing}: the right side of c faces z`);
    // b is under c: a row meets no top or bottom side, so both ends are on the right
    if (routing !== 'straight') assert.deepEqual([at('c-b', 'start').x, at('c-b', 'end').x], [box('c').x1, box('b').x1], routing);
    // stepped and curved routes stay square and keep out of the boxes
    if (routing !== 'straight') {
      for (const e of input.edges) {
        const p = result.edges[e.id].points;
        for (let i = 1; i < p.length; i++) {
          assert.ok(Math.abs(p[i].x - p[i - 1].x) < 0.5 || Math.abs(p[i].y - p[i - 1].y) < 0.5, `${routing}: ${e.id} square`);
          for (const n of input.nodes) assert.ok(!through(p[i - 1], p[i], box(n.id)), `${routing}: ${e.id} through ${n.id}`);
        }
      }
      // the box end of z faces a row of c: it comes to the row's place, and the line runs straight
      assert.deepEqual(result.edges['z-c'].points, [{ x: box('z').x0, y: box('c').y0 + row(2) }, at('z-c', 'end')], routing);
    }
    // the four lines at row 0 of c share a trunk, and t0's two lines at their start
    const ends = ['t0-c', 't1-c', 't2-c', 'again'];
    const trunk = result.trunks?.find((t) => t.edges.length === 4 && ends.every((id) => t.edges.includes(id)));
    assert.ok(trunk, `${routing}: the trunk at c`);
    for (const path of trunk.paths) assert.ok(Math.hypot(path[path.length - 1].x - path[0].x, path[path.length - 1].y - path[0].y) >= 20 - 0.5, `${routing}: a trunk of the end room`);
    assert.ok(result.trunks!.some((t) => t.edges.length === 2 && t.edges.includes('t0-c') && t.edges.includes('again')), `${routing}: the trunk at t0`);
    const marks = ends.map((id) => result.edges[id].endMark!);
    marks.forEach((m, i) => {
      assert.ok(m, `${routing}: the mark of ${ends[i]}`);
      for (let j = 0; j < i; j++) assert.ok(Math.hypot(m.at.x - marks[j].at.x, m.at.y - marks[j].at.y) >= 8, `${routing}: the marks of ${ends[i]} and ${ends[j]} apart`);
    });
    // two lines between the same rows run apart
    assert.notDeepEqual(result.edges['t0-c'].branch, result.edges.again.branch, routing);
    const middle = (id: string): Point => result.edges[id].points[Math.floor(result.edges[id].points.length / 2)];
    assert.notDeepEqual(middle('t0-c'), middle('again'), routing);
    // the view source has no columns: it meets the box, the end room from the rows of the left side
    if (routing !== 'straight') {
      const v = at('v-c', 'end');
      assert.equal(v.x, box('c').x0, routing);
      assert.ok(Math.abs(v.y - (box('c').y0 + row(0))) >= 20 - 0.5, `${routing}: the view source at ${v.y}, apart from row 0`);
    }
  }
  // without ports the same input has no trunk, no branch and no mark place
  const boxed = computeLayout(run, { ...COLUMN_ENDS, edges: COLUMN_ENDS.edges.map(({ ports: _ports, ...e }) => e) });
  assert.equal(boxed.trunks, undefined);
  for (const r of Object.values(boxed.edges)) assert.ok(r.branch === undefined && r.startMark === undefined && r.endMark === undefined);
});

test('layout: the marks of branches that run close together at a shared end keep apart, with each routing', async () => {
  const run = await engine();
  // two tables 8 pixels apart in width: their steps across, and so their branches into row 0 of c, run 16 pixels apart
  const input: LayoutInput = {
    seq: 6,
    routing: 'stepped',
    headRoom: 22,
    endRoom: { portPitch: 20, trackMargin: 30 },
    nodes: [
      { id: 'c', width: 160, height: 42 + 3 * 18 + 8 },
      { id: 'i', width: 180, height: 42 + 3 * 18 + 8 },
      { id: 't', width: 188, height: 42 + 3 * 18 + 8 },
    ],
    edges: [
      { id: 'i-c', from: 'i', to: 'c', width: 0, height: 0, bothHeads: true, ports: { source: row(1), target: row(0) } },
      { id: 't-c', from: 't', to: 'c', width: 0, height: 0, bothHeads: true, ports: { source: row(1), target: row(0) } },
    ],
    positions: { c: { x: 400, y: 0 }, i: { x: 0, y: 200 }, t: { x: 0, y: 400 } },
  };
  for (const routing of ['stepped', 'curved', 'straight'] as const) {
    const result = computeLayout(run, { ...input, routing });
    if (routing !== 'straight') {
      const [i, t] = ['i-c', 't-c'].map((id) => result.edges[id].points.slice(1, -1).map((p) => p.x));
      assert.equal(Math.min(...t) - Math.max(...i.filter((x) => i.indexOf(x) !== i.lastIndexOf(x))), 16, `${routing}: branches ${i} and ${t}`);
    }
    const marks = ['i-c', 't-c'].map((id) => {
      const m = result.edges[id].endMark;
      assert.ok(m, `${routing}: the mark of ${id}`);
      // the mark: 22 pixels along its line from where it starts
      const d = Math.hypot(m.toward.x - m.at.x, m.toward.y - m.at.y);
      return [m.at, { x: m.at.x + ((m.toward.x - m.at.x) / d) * 22, y: m.at.y + ((m.toward.y - m.at.y) / d) * 22 }] as const;
    });
    // two marks 12 pixels wide: their middle lines at least 12 pixels apart
    assert.ok(segmentGap(marks[0][0], marks[0][1], marks[1][0], marks[1][1]) >= 12 - 0.5, `${routing}: marks ${JSON.stringify(marks)}`);
  }
});

test('layout: the ends that crowd one side of an arranged box share the middle of the side, with a trunk', async () => {
  const run = await engine();
  // six lines into the left side of e, 60 pixels tall; two of them from s0, whose right side is 30 pixels tall
  const input: LayoutInput = {
    seq: 7,
    routing: 'stepped',
    headRoom: 22,
    endRoom: { portPitch: 20, trackMargin: 30 },
    nodes: [
      { id: 'e', width: 180, height: 60 },
      { id: 's0', width: 160, height: 30 },
      ...Array.from({ length: 4 }, (_, i) => ({ id: `s${i + 1}`, width: 160, height: 60 })),
      { id: 'roomy', width: 180, height: 120 },
      ...Array.from({ length: 3 }, (_, i) => ({ id: `r${i}`, width: 160, height: 60 })),
    ],
    edges: [
      { id: 's0-e', from: 's0', to: 'e', width: 0, height: 0, bothHeads: true },
      { id: 'again', from: 's0', to: 'e', width: 0, height: 0, bothHeads: true },
      ...Array.from({ length: 4 }, (_, i) => ({ id: `s${i + 1}-e`, from: `s${i + 1}`, to: 'e', width: 0, height: 0, ...(i % 2 === 0 ? { bothHeads: true as const } : {}) })),
      ...Array.from({ length: 3 }, (_, i) => ({ id: `r${i}-roomy`, from: `r${i}`, to: 'roomy', width: 0, height: 0, bothHeads: true as const })),
    ],
    positions: {
      e: { x: 500, y: 300 },
      s0: { x: 0, y: 40 },
      ...Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`s${i + 1}`, { x: 0, y: 140 + i * 100 }])),
      roomy: { x: 500, y: 800 },
      ...Object.fromEntries(Array.from({ length: 3 }, (_, i) => [`r${i}`, { x: 0, y: 700 + i * 100 }])),
    },
  };
  for (const routing of ['stepped', 'curved'] as const) {
    const result = computeLayout(run, { ...input, routing });
    const e = boxOf(input, result, 'e');
    const intoE = ['s0-e', 'again', 's1-e', 's2-e', 's3-e', 's4-e'];
    // one place: the middle of the left side
    for (const id of intoE) {
      const p = result.edges[id].points;
      assert.deepEqual(p[p.length - 1], { x: e.x0, y: (e.y0 + e.y1) / 2 }, `${routing}: ${id} at the middle of e`);
    }
    const trunk = result.trunks?.find((t) => intoE.every((id) => t.edges.includes(id)));
    assert.ok(trunk, `${routing}: the trunk at e`);
    const marks = intoE.map((id) => {
      const m = result.edges[id].endMark;
      assert.ok(m, `${routing}: the mark of ${id}`);
      const d = Math.hypot(m.toward.x - m.at.x, m.toward.y - m.at.y);
      return [m.at, { x: m.at.x + ((m.toward.x - m.at.x) / d) * 22, y: m.at.y + ((m.toward.y - m.at.y) / d) * 22 }] as const;
    });
    for (let i = 0; i < marks.length; i++) {
      for (let j = 0; j < i; j++) assert.ok(segmentGap(marks[i][0], marks[i][1], marks[j][0], marks[j][1]) >= 12 - 0.5, `${routing}: the marks of ${intoE[i]} and ${intoE[j]}`);
    }
    // the two lines from s0 share both crowded places and run apart between them
    assert.deepEqual(result.edges['s0-e'].points[0], result.edges.again.points[0], routing);
    assert.ok(result.trunks!.some((t) => t.edges.includes('s0-e') && t.edges.includes('again') && t.edges.length === 2), `${routing}: the trunk at s0`);
    assert.notDeepEqual(result.edges['s0-e'].branch, result.edges.again.branch, routing);
    // three lines into a box with room keep their spread places, the end room apart
    const ys = ['r0-roomy', 'r1-roomy', 'r2-roomy'].map((id) => result.edges[id].points[result.edges[id].points.length - 1].y).sort((a, b) => a - b);
    assert.ok(ys[1] - ys[0] >= 20 - 0.5 && ys[2] - ys[1] >= 20 - 0.5, `${routing}: ${ys.join(' ')}`);
    assert.ok(!result.trunks!.some((t) => t.edges.some((id) => id.endsWith('-roomy'))), routing);
  }
});

/** The least distance between two segments, sampled finely. */
function segmentGap(a: Point, b: Point, c: Point, d: Point): number {
  let best = Infinity;
  for (let i = 0; i <= 50; i++) {
    for (let j = 0; j <= 50; j++) {
      const p = { x: a.x + ((b.x - a.x) * i) / 50, y: a.y + ((b.y - a.y) * i) / 50 };
      const q = { x: c.x + ((d.x - c.x) * j) / 50, y: c.y + ((d.y - c.y) * j) / 50 };
      best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y));
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// selection rectangle and Select All (§4.1)
// ---------------------------------------------------------------------------

/** Three boxes: two side by side, one under the first. */
const FRAMES: Record<string, Frame> = {
  a: { x: 0, y: 0, width: 100, height: 50 },
  b: { x: 150, y: 0, width: 100, height: 50 },
  c: { x: 0, y: 100, width: 100, height: 50 },
};

test('selection: a rectangle selects the boxes wholly inside it, from any corner, and not one it cuts', () => {
  const around = (from: Point, to: Point): string[] => pickBoxes(FRAMES, ['c'], { from, to, add: false });
  assert.deepEqual(around({ x: -10, y: -10 }, { x: 260, y: 60 }), ['a', 'b']);
  // drawn from the bottom right to the top left
  assert.deepEqual(around({ x: 260, y: 60 }, { x: -10, y: -10 }), ['a', 'b']);
  // reaching into c, not around it; the edges of a frame count as inside
  assert.deepEqual(around({ x: 0, y: 0 }, { x: 100, y: 120 }), ['a']);
  assert.deepEqual(around({ x: 1, y: 0 }, { x: 100, y: 120 }), []);
  assert.deepEqual(around({ x: 300, y: 300 }, { x: 400, y: 400 }), []);
});

test('selection: adding keeps the selection and selects a box once; Select All takes every box', () => {
  const from = { x: -10, y: -10 };
  const to = { x: 260, y: 60 };
  assert.deepEqual(pickBoxes(FRAMES, ['x', 'a'], { from, to, add: true }), ['x', 'a', 'b']);
  assert.deepEqual(pickBoxes(FRAMES, ['x', 'a'], { from, to, add: false }), ['a', 'b']);
  assert.deepEqual(pickBoxes(FRAMES, ['x'], { all: true }), ['a', 'b', 'c']);
  assert.deepEqual(pickBoxes({}, ['x'], { all: true }), []);
});

test('selection: a box of a group by its own frame, a box with collapsed columns by its smaller one', async () => {
  const input: LayoutInput = {
    seq: 1,
    routing: 'stepped',
    nodes: [
      { id: 'a', width: 150, height: 80 },
      { id: 'b', width: 150, height: 80 },
      // collapsed columns: the header alone
      { id: 'c', width: 150, height: 42 },
    ],
    edges: [],
    positions: { a: { x: 0, y: 0 }, b: { x: 0, y: 120 }, c: { x: 300, y: 0 } },
    groups: [{ name: 'Pair', members: ['a', 'b'], titleWidth: 40 }],
  };
  const result = computeLayout(await engine(), input);
  const frames = boxFrames(input.nodes, result);
  assert.deepEqual(frames.a, { x: 0, y: 0, width: 150, height: 80 });
  const group = result.groups.Pair;
  // inside the group's frame, around a alone: a, not the group
  assert.deepEqual(pickBoxes(frames, [], { from: { x: -1, y: -1 }, to: { x: 151, y: 81 }, add: false }), ['a']);
  // around the group's frame: its boxes
  assert.deepEqual(pickBoxes(frames, [], { from: group, to: { x: group.x + group.width, y: group.y + group.height }, add: false }), ['a', 'b']);
  // 60 pixels down from c's top: the collapsed box is inside, the same box with its columns shown is not
  const header = { from: { x: 290, y: -10 }, to: { x: 460, y: 60 }, add: false } as const;
  assert.deepEqual(pickBoxes(frames, [], header), ['c']);
  const shown = boxFrames(
    input.nodes.map((n) => (n.id === 'c' ? { ...n, height: 130 } : n)),
    computeLayout(await engine(), { ...input, nodes: input.nodes.map((n) => (n.id === 'c' ? { ...n, height: 130 } : n)) })
  );
  assert.deepEqual(pickBoxes(shown, [], header), []);
});

test('selection: Select All takes the shown boxes and a missing one, and no hidden object', async () => {
  const g = graphOf({
    'db/src/Orders.hdbtable': ORDERS['db/src/Orders.hdbtable'],
    'db/src/Customers.hdbtable': table('COLUMN TABLE CLIENTS (ID INTEGER PRIMARY KEY)'),
    'db/src/Lines.hdbtable': table('COLUMN TABLE LINES (ORDER_ID INTEGER REFERENCES ORDERS (ID))'),
  });
  // LINES hidden; REGIONS missing and drawn; TARIFFS missing and hidden
  const r = resolveDiagramFile(g, hideObjects(SAVED, ['LINES'], new Set()));
  assert.equal(r.hiddenCount, 1);
  const missing = drawnMissing(r);
  const input: LayoutInput = {
    seq: 1,
    nodes: [...r.diagram.nodes.map((n) => n.id), ...missing.map((m) => m.id)].map((id) => ({ id, width: 150, height: 60 })),
    edges: [],
    positions: { ...r.positions, ...Object.fromEntries(missing.map((m) => [m.id, { x: m.x ?? 0, y: m.y ?? 0 }])) },
  };
  const all = pickBoxes(boxFrames(input.nodes, computeLayout(await engine(), input)), [], { all: true });
  const names = all.map((id) => r.diagram.nodes.find((n) => n.id === id)?.fullName ?? id).sort();
  assert.deepEqual(names, ['CLIENTS', 'CUSTOMERS', 'ORDERS', 'missing:REGIONS']);
});
