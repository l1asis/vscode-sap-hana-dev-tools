/**
 * Diagram files: how a user arranged a database diagram (positions, hidden objects, groups, column lists, filters),
 * keyed by the qualified names of the objects. Reads and writes the format, matches its keys to the graph of the
 * workspace schema index, and applies the edits of the diagram. Pure: imports no `vscode` API.
 * Spec: docs/specs/diagnostics/database-diagram-file.md.
 */
import {
  DEFAULT_NODE_KINDS,
  NODE_KINDS,
  RELATION_KINDS,
  isCodeRelation,
  outsideWorkspace,
  selectDiagram,
  type Diagram,
  type DiagramNode,
  type DiagramNodeKind,
  type DiagramRelationKind,
  type DiagramScope,
  type SchemaGraph,
} from './database-diagram';
import type { Point } from './layout';
import type { ColumnsChoice, DiagramFilter } from './protocol';

/** The suffix of a diagram file (§1). */
export const DIAGRAM_FILE_SUFFIX = '.hanadiagram.json';
/** The version this extension writes and reads (§2.1). */
export const DIAGRAM_FILE_VERSION = 1;
/** The id prefix of the box of a missing object (§3.3). */
export const MISSING_PREFIX = 'missing:';

/** What the file holds about one object (§2.1). */
export interface SavedObject {
  readonly x?: number;
  readonly y?: number;
  readonly hidden?: true;
  readonly columns?: ColumnsChoice;
}

/** A diagram file (§2). Maps keep their keys apart from the properties of an object, whatever the names. */
export interface DiagramFile {
  readonly version: number;
  readonly filter: DiagramFilter;
  /** The objects of a Show in Database Diagram scope; absent for the workspace. */
  readonly focus?: readonly string[];
  readonly expanded?: readonly string[];
  readonly groups: ReadonlyMap<string, readonly string[]>;
  readonly objects: ReadonlyMap<string, SavedObject>;
}

export type ParsedDiagramFile = { readonly file: DiagramFile; readonly readOnly?: true } | { readonly error: string };

/** The object kinds of the first format: a file of that format named every one of them that it showed (§2.3). */
const FIRST_FORMAT_KINDS: readonly DiagramNodeKind[] = ['table', 'view', 'tableType', 'function', 'external'];

/** The kinds that a file has to name to show them: those of the first format, and `routine`, unchecked by default (§2.3). */
const NAMED_KINDS: readonly DiagramNodeKind[] = [...FIRST_FORMAT_KINDS, 'routine'];

/** The data model with every relation, no folder and no name (`database-diagram.md` §3.2). */
export const defaultFilter = (): DiagramFilter => ({ folder: '', name: '', kinds: [...DEFAULT_NODE_KINDS], relations: [...RELATION_KINDS] });

/** A file of a diagram that nobody arranged yet. */
export function emptyDiagramFile(filter: DiagramFilter = defaultFilter(), focus?: readonly string[]): DiagramFile {
  return { version: DIAGRAM_FILE_VERSION, filter, ...(focus ? { focus } : {}), groups: new Map(), objects: new Map() };
}

// ---------------------------------------------------------------------------
// reading and writing (§2.2, §2.3)
// ---------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);
const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (keys: Iterable<string>): string[] => [...new Set(keys)].sort(byCodeUnits);

/** One entry of `objects`, without the members of the wrong type. */
function savedObject(v: unknown): SavedObject {
  if (!isRecord(v)) return {};
  const position = typeof v.x === 'number' && Number.isFinite(v.x) && typeof v.y === 'number' && Number.isFinite(v.y);
  return {
    ...(v.columns === 'all' || v.columns === 'none' ? { columns: v.columns } : {}),
    ...(v.hidden === true ? { hidden: true as const } : {}),
    ...(position ? { x: v.x as number, y: v.y as number } : {}),
  };
}

/** Reads a diagram file (§2.3). Empty text is a diagram nobody arranged yet. */
export function parseDiagramFile(text: string): ParsedDiagramFile {
  if (text.trim() === '') return { file: emptyDiagramFile() };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  if (!isRecord(data)) return { error: 'the file holds no JSON object' };
  const version = typeof data.version === 'number' && Number.isInteger(data.version) && data.version >= 1 ? data.version : DIAGRAM_FILE_VERSION;
  const f = isRecord(data.filter) ? data.filter : {};
  const kinds = strings(f.kinds)?.filter((k): k is DiagramNodeKind => (NODE_KINDS as readonly string[]).includes(k));
  const unchecked = strings(f.unchecked) ?? [];
  const relations = strings(f.relations)?.filter((k): k is DiagramRelationKind => (RELATION_KINDS as readonly string[]).includes(k));
  // a file without `routine` was written before the relations of the code existed
  const beforeCode = !kinds?.includes('routine') && !unchecked.includes('routine');
  const filter: DiagramFilter = {
    folder: typeof f.folder === 'string' ? f.folder : '',
    name: typeof f.name === 'string' ? f.name : '',
    // a kind the file does not name is unchecked, unless the extension added it after the first format
    kinds: kinds
      ? NODE_KINDS.filter((k) => kinds.includes(k) || (!unchecked.includes(k) && !NAMED_KINDS.includes(k)))
      : [...DEFAULT_NODE_KINDS],
    relations: relations ? RELATION_KINDS.filter((k) => relations.includes(k) || (beforeCode && isCodeRelation(k))) : [...RELATION_KINDS],
  };
  const objects = new Map<string, SavedObject>();
  if (isRecord(data.objects)) for (const k of Object.keys(data.objects).sort(byCodeUnits)) objects.set(k, savedObject(data.objects[k]));
  // a key in two groups stays in the first, in name order
  const groups = new Map<string, string[]>();
  const grouped = new Set<string>();
  if (isRecord(data.groups)) {
    for (const name of Object.keys(data.groups).sort(byCodeUnits)) {
      const members = sorted(strings(data.groups[name]) ?? []).filter((k) => !grouped.has(k));
      for (const k of members) grouped.add(k);
      if (members.length > 0) groups.set(name, members);
    }
  }
  const focus = strings(data.focus);
  const expanded = strings(data.expanded);
  const file: DiagramFile = {
    version,
    filter,
    ...(focus ? { focus: sorted(focus) } : {}),
    ...(expanded && expanded.length > 0 ? { expanded: sorted(expanded) } : {}),
    groups,
    objects,
  };
  return version > DIAGRAM_FILE_VERSION ? { file, readOnly: true } : { file };
}

const json = (v: string): string => JSON.stringify(v);
const list = (keys: readonly string[]): string => `[${keys.map(json).join(', ')}]`;

function objectText(o: SavedObject): string {
  const parts: string[] = [];
  if (o.columns) parts.push(`"columns": ${json(o.columns)}`);
  if (o.hidden) parts.push('"hidden": true');
  if (o.x !== undefined && o.y !== undefined) parts.push(`"x": ${Math.round(o.x) || 0}`, `"y": ${Math.round(o.y) || 0}`);
  return parts.length > 0 ? `{ ${parts.join(', ')} }` : '{}';
}

/** The stable text of a diagram file (§2.2): sorted members, one line per object and per group. */
export function stringifyDiagramFile(file: DiagramFile): string {
  const members: string[] = [];
  if (file.expanded && file.expanded.length > 0) members.push(`  "expanded": ${list(sorted(file.expanded))}`);
  const f = file.filter;
  const unchecked = NODE_KINDS.filter((k) => !f.kinds.includes(k));
  members.push(
    [
      '  "filter": {',
      `    "folder": ${json(f.folder)},`,
      `    "kinds": ${list(NODE_KINDS.filter((k) => f.kinds.includes(k)))},`,
      `    "name": ${json(f.name)},`,
      `    "relations": ${list(RELATION_KINDS.filter((k) => f.relations.includes(k)))}${unchecked.length > 0 ? ',' : ''}`,
      ...(unchecked.length > 0 ? [`    "unchecked": ${list(unchecked)}`] : []),
      '  }',
    ].join('\n')
  );
  if (file.focus) members.push(`  "focus": ${list(sorted(file.focus))}`);
  const groups = sorted(file.groups.keys()).filter((name) => (file.groups.get(name) ?? []).length > 0);
  if (groups.length > 0) {
    members.push(`  "groups": {\n${groups.map((name) => `    ${json(name)}: ${list(sorted(file.groups.get(name)!))}`).join(',\n')}\n  }`);
  }
  const objects = sorted(file.objects.keys());
  members.push(
    objects.length > 0
      ? `  "objects": {\n${objects.map((k) => `    ${json(k)}: ${objectText(file.objects.get(k)!)}`).join(',\n')}\n  }`
      : '  "objects": {}'
  );
  members.push(`  "version": ${file.version}`);
  return `{\n${members.join(',\n')}\n}\n`;
}

// ---------------------------------------------------------------------------
// keys and matching (§3.1, §3.2)
// ---------------------------------------------------------------------------

/** The name of a node with its schema, as a key without location (§3.1). */
export function qualifiedName(n: DiagramNode): string {
  if (n.key !== undefined) return n.key;
  // the full name of a system view or an external object holds its schema
  return !outsideWorkspace(n) && n.schema ? `${n.schema}.${n.fullName}` : n.fullName;
}

/** The key of every node (§3.1): its qualified name, with its location and a number when that is repeated. */
export function nodeKeys(graph: SchemaGraph): Map<string, string> {
  const byName = new Map<string, DiagramNode[]>();
  for (const n of graph.nodes) {
    const q = qualifiedName(n);
    const list = byName.get(q);
    if (list) list.push(n);
    else byName.set(q, [n]);
  }
  const keys = new Map<string, string>();
  const used = new Set<string>();
  for (const n of graph.nodes) {
    const q = qualifiedName(n);
    const base = byName.get(q)!.length > 1 ? `${q} @ ${n.location ?? ''}` : q;
    let key = base;
    for (let i = 2; used.has(key); i++) key = `${base} #${i}`;
    used.add(key);
    keys.set(n.id, key);
  }
  return keys;
}

/** A saved key without its number, and its location when it has one. */
function splitKey(key: string): { base: string; location?: string } {
  const rest = key.replace(/ #\d+$/, '');
  const at = rest.lastIndexOf(' @ ');
  return at >= 0 ? { base: rest.slice(0, at), location: rest.slice(at + 3) } : { base: rest };
}

/** The node of each saved key that has one (§3.2). */
export function matchKeys(graph: SchemaGraph, keys: ReadonlyMap<string, string>, saved: Iterable<string>): Map<string, string> {
  const idOfKey = new Map([...keys].map(([id, k]) => [k, id]));
  const matched = new Map<string, string>();
  const used = new Set<string>();
  const pending: string[] = [];
  for (const k of new Set(saved)) {
    const id = idOfKey.get(k);
    if (id !== undefined && !used.has(id)) {
      matched.set(k, id);
      used.add(id);
    } else pending.push(k);
  }
  const candidates = (base: string): DiagramNode[] => graph.nodes.filter((n) => !used.has(n.id) && qualifiedName(n) === base);
  // the saved location first, then any node of the name
  for (const k of [...pending]) {
    const { base, location } = splitKey(k);
    if (location === undefined) continue;
    const n = candidates(base).find((c) => (c.location ?? '') === location);
    if (!n) continue;
    matched.set(k, n.id);
    used.add(n.id);
    pending.splice(pending.indexOf(k), 1);
  }
  for (const k of pending) {
    const n = candidates(splitKey(k).base)[0];
    if (!n) continue;
    matched.set(k, n.id);
    used.add(n.id);
  }
  return matched;
}

// ---------------------------------------------------------------------------
// the diagram of a file (§3.3)
// ---------------------------------------------------------------------------

export interface MissingObject {
  /** The id of its box: `missing:<key>`. */
  readonly id: string;
  readonly key: string;
  readonly x?: number;
  readonly y?: number;
  readonly hidden?: true;
}

export interface ResolvedGroup {
  readonly name: string;
  /** The ids of the shown boxes of the group, missing ones included. */
  readonly members: readonly string[];
}

/** A diagram file against the graph of the index. */
export interface ResolvedDiagramFile {
  readonly diagram: Diagram;
  /** The scope of `selectDiagram`, by node id. */
  readonly scope: DiagramScope;
  /** The current key of every node of the graph. */
  readonly keyOf: ReadonlyMap<string, string>;
  /** The node of each saved key that matched one. */
  readonly idOf: ReadonlyMap<string, string>;
  /** The top left corner of the shown boxes that have a saved one. */
  readonly positions: Readonly<Record<string, Point>>;
  readonly columns: Readonly<Record<string, ColumnsChoice>>;
  readonly groups: readonly ResolvedGroup[];
  /** The number of hidden objects that exist. */
  readonly hiddenCount: number;
  readonly missing: readonly MissingObject[];
}

/** What a diagram file shows of the graph (§3.3). */
export function resolveDiagramFile(graph: SchemaGraph, file: DiagramFile, limit?: number): ResolvedDiagramFile {
  const keyOf = nodeKeys(graph);
  const groupKeys = [...file.groups.values()].flat();
  const idOf = matchKeys(graph, keyOf, [...file.objects.keys(), ...groupKeys, ...(file.focus ?? []), ...(file.expanded ?? [])]);
  const ids = (keys: readonly string[] | undefined): string[] | undefined =>
    keys?.map((k) => idOf.get(k)).filter((id): id is string => id !== undefined);
  const hidden = [...file.objects].filter(([k, o]) => o.hidden && idOf.has(k)).map(([k]) => idOf.get(k)!);
  const focus = ids(file.focus);
  const scope: DiagramScope = {
    ...file.filter,
    ...(focus ? { focus } : {}),
    expanded: ids(file.expanded) ?? [],
    hidden,
  };
  const diagram = limit === undefined ? selectDiagram(graph, scope) : selectDiagram(graph, scope, limit);
  const shown = new Set(diagram.nodes.map((n) => n.id));
  const positions: Record<string, Point> = {};
  const columns: Record<string, ColumnsChoice> = {};
  const missing: MissingObject[] = [];
  for (const [k, o] of file.objects) {
    const id = idOf.get(k);
    if (id === undefined) {
      missing.push({ id: `${MISSING_PREFIX}${k}`, key: k, ...(o.x !== undefined && o.y !== undefined ? { x: o.x, y: o.y } : {}), ...(o.hidden ? { hidden: true as const } : {}) });
      continue;
    }
    if (!shown.has(id)) continue;
    if (o.x !== undefined && o.y !== undefined) positions[id] = { x: o.x, y: o.y };
    if (o.columns) columns[id] = o.columns;
  }
  const drawnMissing = new Set(missing.filter((m) => !m.hidden && m.x !== undefined && !diagram.tooMany).map((m) => m.key));
  const groups: ResolvedGroup[] = [];
  for (const name of sorted(file.groups.keys())) {
    const members: string[] = [];
    for (const k of file.groups.get(name) ?? []) {
      const id = idOf.get(k);
      if (id !== undefined && shown.has(id)) members.push(id);
      else if (id === undefined && drawnMissing.has(k)) members.push(`${MISSING_PREFIX}${k}`);
    }
    if (members.length > 0) groups.push({ name, members });
  }
  return { diagram, scope, keyOf, idOf, positions, columns, groups, hiddenCount: hidden.length, missing };
}

/** The missing objects that the diagram draws as boxes (§3.3): not hidden, with a place. */
export const drawnMissing = (r: ResolvedDiagramFile): MissingObject[] =>
  r.diagram.tooMany ? [] : r.missing.filter((m) => !m.hidden && m.x !== undefined && m.y !== undefined);

/**
 * The file brought in line with its diagram before a write (§3.4), under the current keys: an entry for every
 * shown object, every hidden object that exists and every missing key; the others are dropped, with their group
 * memberships.
 */
export function syncObjects(file: DiagramFile, r: ResolvedDiagramFile): DiagramFile {
  if (r.diagram.tooMany) return file;
  const current = (saved: string): string | undefined => {
    const id = r.idOf.get(saved);
    return id === undefined ? saved : r.keyOf.get(id);
  };
  const savedOf = new Map<string, SavedObject>();
  for (const [k, o] of file.objects) {
    const id = r.idOf.get(k);
    if (id !== undefined) savedOf.set(id, o);
  }
  const objects = new Map<string, SavedObject>();
  for (const n of r.diagram.nodes) objects.set(r.keyOf.get(n.id)!, savedOf.get(n.id) ?? {});
  for (const [k, o] of file.objects) {
    const id = r.idOf.get(k);
    if (id === undefined) objects.set(k, o);
    else if (o.hidden) objects.set(r.keyOf.get(id)!, o);
  }
  const groups = new Map<string, string[]>();
  for (const [name, keys] of file.groups) {
    const members = sorted(keys.map(current).filter((k): k is string => k !== undefined && objects.has(k)));
    if (members.length > 0) groups.set(name, members);
  }
  const rekey = (keys: readonly string[] | undefined): string[] | undefined =>
    keys && sorted(keys.map((k) => current(k) ?? k));
  const focus = rekey(file.focus);
  const expanded = rekey(file.expanded);
  return {
    version: file.version,
    filter: file.filter,
    ...(focus ? { focus } : {}),
    ...(expanded && expanded.length > 0 ? { expanded } : {}),
    groups,
    objects,
  };
}

// ---------------------------------------------------------------------------
// edits (§4)
// ---------------------------------------------------------------------------

const withObjects = (file: DiagramFile, objects: Map<string, SavedObject>): DiagramFile => ({ ...file, objects });

function update(file: DiagramFile, keys: Iterable<string>, change: (o: SavedObject) => SavedObject): DiagramFile {
  const objects = new Map(file.objects);
  for (const k of keys) objects.set(k, change(objects.get(k) ?? {}));
  return withObjects(file, objects);
}

const withoutPosition = ({ x: _x, y: _y, ...rest }: SavedObject): SavedObject => rest;

/** Whether some object of the file has a position: the diagram is arranged (§4.2, §6.1). */
export const hasPositions = (file: DiagramFile): boolean => [...file.objects.values()].some((o) => o.x !== undefined && o.y !== undefined);

/**
 * Gives the objects without a position the one the layout gave them (§4.2): always when `force` (a move, Save
 * Diagram), else only when the diagram is arranged already.
 */
export function placeObjects(file: DiagramFile, placed: ReadonlyMap<string, Point>, force: boolean): DiagramFile {
  if (placed.size === 0 || (!force && !hasPositions(file))) return file;
  const objects = new Map(file.objects);
  for (const [k, p] of placed) {
    const o = objects.get(k) ?? {};
    if (o.x === undefined || o.y === undefined) objects.set(k, { ...o, x: Math.round(p.x), y: Math.round(p.y) });
  }
  return withObjects(file, objects);
}

/** Sets the top left corners of objects (§4.1 Move). */
export function setPositions(file: DiagramFile, positions: ReadonlyMap<string, Point>): DiagramFile {
  const objects = new Map(file.objects);
  for (const [k, p] of positions) objects.set(k, { ...(objects.get(k) ?? {}), x: Math.round(p.x), y: Math.round(p.y) });
  return withObjects(file, objects);
}

/** Hides objects; a missing one leaves the file instead (§4.1 Hide). */
export function hideObjects(file: DiagramFile, keys: readonly string[], missing: ReadonlySet<string>): DiagramFile {
  const gone = keys.filter((k) => missing.has(k));
  const hidden = update(file, keys.filter((k) => !missing.has(k)), (o) => ({ ...o, hidden: true }));
  return gone.length > 0 ? removeKeys(hidden, gone) : hidden;
}

/** Shows every hidden object again (§4.1 Show hidden objects). */
export function showHidden(file: DiagramFile): DiagramFile {
  const objects = new Map<string, SavedObject>();
  for (const [k, o] of file.objects) {
    const { hidden: _hidden, ...rest } = o;
    objects.set(k, rest);
  }
  return withObjects(file, objects);
}

/** Sets which columns the boxes show; `undefined` for the default (§4.1 Columns). */
export function setColumns(file: DiagramFile, keys: readonly string[], value: ColumnsChoice | undefined): DiagramFile {
  return update(file, keys, (o) => {
    const { columns: _columns, ...rest } = o;
    return value ? { ...rest, columns: value } : rest;
  });
}

const withoutKeys = (groups: ReadonlyMap<string, readonly string[]>, keys: ReadonlySet<string>): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  for (const [name, members] of groups) {
    const left = members.filter((k) => !keys.has(k));
    if (left.length > 0) out.set(name, left);
  }
  return out;
};

/** Puts objects in the group `name`, out of any other (§4.1 Group). */
export function groupObjects(file: DiagramFile, keys: readonly string[], name: string): DiagramFile {
  const set = new Set(keys);
  const groups = withoutKeys(file.groups, set);
  groups.set(name, sorted([...(groups.get(name) ?? []), ...keys]));
  const objects = new Map(file.objects);
  for (const k of keys) if (!objects.has(k)) objects.set(k, {});
  return { ...file, groups, objects };
}

/** Takes objects out of their groups (§4.1 Ungroup). */
export const ungroupObjects = (file: DiagramFile, keys: readonly string[]): DiagramFile => ({ ...file, groups: withoutKeys(file.groups, new Set(keys)) });

/** Renames a group; `undefined` when the new name is taken or the group does not exist (§4.1). */
export function renameGroup(file: DiagramFile, from: string, to: string): DiagramFile | undefined {
  const members = file.groups.get(from);
  if (!members || (to !== from && file.groups.has(to))) return undefined;
  const groups = new Map<string, readonly string[]>();
  for (const [name, keys] of file.groups) groups.set(name === from ? to : name, keys);
  return { ...file, groups };
}

/** Removes every position: the layered layout runs again (§4.1 Arrange). */
export const clearPositions = (file: DiagramFile): DiagramFile =>
  withObjects(file, new Map([...file.objects].map(([k, o]) => [k, withoutPosition(o)])));

/** Removes keys from `objects` and `groups` (§4.1 Remove missing). */
export function removeKeys(file: DiagramFile, keys: readonly string[]): DiagramFile {
  const set = new Set(keys);
  return { ...file, groups: withoutKeys(file.groups, set), objects: new Map([...file.objects].filter(([k]) => !set.has(k))) };
}

/** The file with other filters (§4.3). */
export const withFilter = (file: DiagramFile, filter: DiagramFilter): DiagramFile => ({ ...file, filter });

/** Adds an expanded object (§4.3). */
export const withExpanded = (file: DiagramFile, key: string): DiagramFile =>
  (file.expanded ?? []).includes(key) ? file : { ...file, expanded: [...(file.expanded ?? []), key] };

/** No expanded objects (§4.3). */
export function resetExpansion(file: DiagramFile): DiagramFile {
  const { expanded: _expanded, ...rest } = file;
  return rest;
}

/** The workspace scope: no focus and no expanded objects (§4.3). */
export function showWorkspace(file: DiagramFile): DiagramFile {
  const { focus: _focus, expanded: _expanded, ...rest } = file;
  return rest;
}
