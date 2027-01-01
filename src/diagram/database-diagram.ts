/**
 * The database diagram: the tables, views, table types and CDS entities of the workspace schema index, the system
 * views they read, the procedures, functions and libraries, and the relations between them, as nodes and edges; the
 * part of them a diagram shows; and its Mermaid `erDiagram` text. Pure: imports no `vscode` API, so a command-line tool can draw the same diagram.
 * Spec: docs/specs/diagnostics/database-diagram.md §2 – §3, §5.2.
 */
import {
  MODELED_VIEWS,
  REPOSITORY_SCHEMA,
  SCRIPT_LANGUAGE,
  fullNameOf,
  type ExternalRelation,
  type IndexedObject,
  type ObjectReference,
  type RelationCardinality,
  type ModelRelationKind,
  type ParameterMode,
  type ResolvedRelation,
  type RoutineRelationKind,
  type SchemaIndex,
} from '../analyzer/schema-index';
import type { SystemView } from '../analyzer/query-columns';

/** `function`: a table function; `routine`: a procedure, a library or a scalar function. */
export type DiagramNodeKind = 'table' | 'view' | 'tableType' | 'function' | 'routine' | 'systemView' | 'external';

/** Every node kind, in the order of the filter (§3.2). */
export const NODE_KINDS: readonly DiagramNodeKind[] = ['table', 'view', 'tableType', 'function', 'routine', 'systemView', 'external'];
/** The node kinds of the data model: a diagram shows the code only when the user asks for it (§3.2). */
export const DEFAULT_NODE_KINDS: readonly DiagramNodeKind[] = NODE_KINDS.filter((k) => k !== 'routine');

/** A system view or an external node: an object that no file of the workspace defines (§2.3, §2.6, §3.3). */
export const outsideWorkspace = (n: { readonly kind: DiagramNodeKind }): boolean => n.kind === 'external' || n.kind === 'systemView';
/** What a routine does with an object; a sequence is no node (§2.4). */
export type CodeRelationKind = Exclude<RoutineRelationKind, 'uses-sequence'>;
export type DiagramRelationKind = ModelRelationKind | CodeRelationKind;

const MODEL_RELATIONS: readonly ModelRelationKind[] = ['foreign-key', 'managed-association', 'unmanaged-association', 'view-source'];
/** The relations of the code with the labels of their lines, in the order of the filter (§2.4). */
const CODE_LABELS: Readonly<Record<CodeRelationKind, string>> = {
  reads: 'reads',
  writes: 'writes',
  calls: 'calls',
  'parameter-type': 'parameter type',
};
const CODE_RELATIONS = Object.keys(CODE_LABELS) as readonly CodeRelationKind[];
/** The kind of a line that stands for several relations of the code: the first of these (§2.4). */
const CODE_PRECEDENCE: readonly DiagramRelationKind[] = ['writes', 'reads', 'calls', 'parameter-type'];
/** Every relation kind that a diagram draws, in the order of the filter (§3.2). */
export const RELATION_KINDS: readonly DiagramRelationKind[] = [...MODEL_RELATIONS, ...CODE_RELATIONS];
/** A relation of a routine: shown only with the kind `routine` (§3.2). */
export const isCodeRelation = (kind: string): kind is CodeRelationKind => Object.hasOwn(CODE_LABELS, kind);
/** The most objects one diagram shows, unless `hanasql.diagram.maxNodes` says otherwise (§3.4). */
export const DEFAULT_MAX_NODES = 1000;

/** A row of a box: a column, a parameter of a routine, or a member of a library (§2.2). */
export interface DiagramColumn {
  readonly name: string;
  /** The type as the file writes it, else its SQL type; `''` when unknown. For a member `procedure` or `function`. */
  readonly type: string;
  /** The mode of a parameter. */
  readonly mode?: ParameterMode;
  readonly key?: true;
  readonly notNull?: true;
  /** The column is a source column of a foreign key or a managed association of its object. */
  readonly foreignKey?: true;
  /** The column's name in the file of its object; absent when the file does not write it. */
  readonly nameStart?: number;
  readonly nameEnd?: number;
}

export interface DiagramNode {
  /** Stable while the object keeps its file and name. */
  readonly id: string;
  readonly kind: DiagramNodeKind;
  /** The title of the box: the name after the namespace. */
  readonly label: string;
  /** The name with its namespace; a system view or external object also with its schema. Name filter, search and Mermaid alias. */
  readonly fullName: string;
  /** What the object is (§2.1): `table`, `CDS entity`, `calculation view`, `system view`, ... */
  readonly detail: string;
  readonly schema?: string;
  readonly namespace?: string;
  /** A CDS entity, view or type. */
  readonly cds?: true;
  readonly columns: readonly DiagramColumn[];
  /** What `columns` holds for a routine; absent for columns (§2.2). */
  readonly rows?: 'parameter' | 'member';
  /** Tables: the column lists that tell its rows apart, the primary key first (`workspace-index.md` §3.9). */
  readonly keys?: readonly (readonly string[])[];
  /** `false` when the object has columns that the list misses. */
  readonly columnsComplete: boolean;
  /** An object of a script that a statement may drop or change. */
  readonly uncertain?: true;
  /** A table function that no view reads: it belongs to the code, and needs the kind `routine` too (§3.2). */
  readonly codeOnly?: true;
  /** A routine that runs SQL built at run time: some of its relations are not known (§4.3). */
  readonly dynamicSql?: true;
  /** The key of a diagram file, when the object has one of its own (`docs/specs/connectivity/catalog-diagram.md` §3). */
  readonly key?: string;
  /** An object of a database catalog: the path of the workspace file that defines it too. */
  readonly workspace?: string;
  /** The defining file's URI; absent for a system view and an external object other than a synonym. */
  readonly file?: string;
  /** The path shown for the file and matched by the folder filter. */
  readonly location?: string;
  readonly start?: number;
  readonly end?: number;
  readonly nameStart?: number;
  readonly nameEnd?: number;
  /** The tooltip of the box (§2.4). */
  readonly title: string;
}

/** The cardinality at one end of a relation (§2.5). */
export interface RelationEnd {
  /** Absent when neither the files nor a default gives it. */
  readonly min?: number;
  readonly max: number | '*';
  /** `0..1`, `1`, `0..*`, `*`: what the end shows as text. */
  readonly text: string;
}

export interface DiagramEdge {
  readonly id: string;
  readonly kind: DiagramRelationKind;
  /** The node that declares the relation. */
  readonly from: string;
  readonly to: string;
  readonly name?: string;
  /** The text on the line: an association's name, or what a routine does with the object. */
  readonly label?: string;
  /** The matched columns that the index knows (`workspace-index.md` §3.4). */
  readonly sourceColumns?: readonly string[];
  readonly targetColumns?: readonly string[];
  /** `false` when an unmanaged association's condition is more than pairs of equal columns (§2.4). */
  readonly pairsComplete?: false;
  readonly cardinality?: RelationCardinality;
  /** How many rows each end has for one row of the other end (§2.5); an end that neither the files nor a default gives is absent. */
  readonly ends?: { readonly source?: RelationEnd; readonly target?: RelationEnd };
  /** The relation's columns are part of the source's key (§2.5). */
  readonly identifying?: true;
  readonly composition?: true;
  /** An end matches several objects with different columns; the edge leads to the first. */
  readonly uncertain?: true;
  /** The tooltip of the line (§2.4). */
  readonly title: string;
  /** The file and offsets of the declaration. */
  readonly file: string;
  readonly start: number;
  readonly end: number;
}

/** Every node and edge of an index (§2). */
export interface SchemaGraph {
  readonly nodes: readonly DiagramNode[];
  readonly edges: readonly DiagramEdge[];
  /** The names by which a routine reads or writes an object, by `<from>-><to>`: its columns are found by them (§2.7). */
  readonly usedNames?: ReadonlyMap<string, readonly ObjectReference[]>;
  /**
   * What a diagram without a focus shows, in place of every object that passes the folder and name filters: the objects of
   * `files`. `count`: how many there are, when they were not read.
   */
  readonly scope?: { readonly files: ReadonlySet<string>; readonly count?: number };
}

export interface ShownNode extends DiagramNode {
  /** An object the diagram was opened for (§3.1). */
  readonly focus?: true;
  /** Shown as the neighbour of an expanded object, outside the folder and name filters (§3.3). */
  readonly context?: true;
  /** The neighbours of the node that the diagram does not show: expanding it shows them (§3.3). */
  readonly hidden: number;
}

/** What one diagram shows (§3). */
export interface Diagram {
  readonly nodes: readonly ShownNode[];
  readonly edges: readonly DiagramEdge[];
  /** Set when more objects match than the limit; `nodes` and `edges` are then empty (§3.4). */
  readonly tooMany?: { readonly count: number; readonly limit: number };
}

/** What the objects of a database catalog show that those of files do not have (`docs/specs/connectivity/catalog-diagram.md` §3, §5). */
export interface CatalogGraphOptions {
  /** What a table or view is, by the type that the catalog gives it. */
  readonly detailOf: (o: IndexedObject) => string | undefined;
  /** The path of the workspace file that defines the object too. */
  readonly workspaceOf: (o: IndexedObject) => string | undefined;
}

export interface GraphOptions {
  /** The path a node shows for its file and that the folder filter reads; default `path`. */
  readonly displayPath?: (o: IndexedObject) => string;
  /** The index holds the objects of a database catalog. */
  readonly catalog?: CatalogGraphOptions;
}

export interface DiagramScope {
  /** The objects of Show in Database Diagram; absent for the workspace or a folder. */
  readonly focus?: readonly string[];
  /** The objects whose neighbours are shown, in the order they were expanded. */
  readonly expanded?: readonly string[];
  /** A folder of the shown paths (`db/src`); `''` or absent for all. */
  readonly folder?: string;
  /** A part of the full name, in any letter case. */
  readonly name?: string;
  /** The node kinds shown; absent for {@link DEFAULT_NODE_KINDS}. */
  readonly kinds?: readonly DiagramNodeKind[];
  /** The relation kinds shown; absent for all. Those of the code also need the node kind `routine`. */
  readonly relations?: readonly DiagramRelationKind[];
  /** Objects the user hid: never shown, counted as a hidden neighbour or expanded through (§3.3). */
  readonly hidden?: readonly string[];
}

const CDS_LANGUAGES: ReadonlySet<string> = new Set(['hdbcds', 'hdbdd']);

const objectKinds: ReadonlySet<string> = new Set(['table', 'view', 'tableType']);
const routineKinds: ReadonlySet<string> = new Set(['procedure', 'function', 'library']);

/** The label of a line whose routine reads the object, and maybe writes it. */
const UNCLEAR = 'uses';

const BUILT_SQL = 'Builds SQL at run time: the objects it uses are not all known.';

/** What an object of the index is, in the words of the box of `kind` (§2.1). */
function detailOf(o: IndexedObject, kind: DiagramNodeKind): string {
  const cds = CDS_LANGUAGES.has(o.language);
  switch (o.kind) {
    case 'table':
      if (cds) return 'CDS entity';
      if (o.language === 'hdbvirtualtable') return 'virtual table';
      if (o.language === SCRIPT_LANGUAGE) return 'table of a script';
      return 'table';
    case 'view':
      if (cds) return 'CDS view';
      if (o.language === 'hdbprojectionview') return 'projection view';
      if (o.language === SCRIPT_LANGUAGE) return 'view of a script';
      return MODELED_VIEWS.get(o.language) ?? 'view';
    case 'tableType':
      return cds ? 'CDS structured type' : 'table type';
    case 'function':
      if (kind === 'function') return 'table function';
      return o.returns === undefined ? 'function' : 'scalar function';
    default:
      return o.kind;
  }
}

/** `[<source max>, <min>..<max>]`, as CDS writes a cardinality. */
export function cardinalityText(c: RelationCardinality): string {
  const source = c.sourceMax !== undefined ? `${c.sourceMax}, ` : '';
  const min = c.targetMin !== undefined ? `${c.targetMin}..` : '';
  return `[${source}${min}${c.targetMax}]`;
}

const refText = (ref: ObjectReference): string => (ref.schema !== undefined ? `${ref.schema}.${ref.name}` : ref.name);
const afterNamespace = (name: string): string => (name.includes('::') ? name.slice(name.lastIndexOf('::') + 2) : name);
const withColumns = (name: string, columns: readonly string[] | undefined): string =>
  columns && columns.length > 0 ? `${name} (${columns.join(', ')})` : name;

/** A script object that an artifact of the same name hides (`workspace-index.md` §3.2). */
function hiddenByArtifact(index: SchemaIndex, o: IndexedObject): boolean {
  if (o.language !== SCRIPT_LANGUAGE) return false;
  return !index.lookup({ name: fullNameOf(o), ...(o.schema !== null ? { schema: o.schema } : {}) }).includes(o);
}

/** The rows of a routine's box: its parameters, or the members of a library that others can call (§2.2). */
function routineRows(o: IndexedObject): DiagramColumn[] {
  if (o.kind === 'library') {
    return (o.members ?? [])
      .filter((m) => m.access !== 'PRIVATE')
      .map((m) => ({ name: m.name, type: m.kind, nameStart: m.nameStart, nameEnd: m.nameEnd }));
  }
  return (o.parameters ?? []).map((p) => ({ name: p.name, type: p.type, mode: p.mode, nameStart: p.nameStart, nameEnd: p.nameEnd }));
}

/** Every node and edge of the index (§2). */
export function schemaGraph(index: SchemaIndex, options: GraphOptions = {}): SchemaGraph {
  const { catalog } = options;
  const displayPath = options.displayPath ?? ((o: IndexedObject) => o.path);
  const nodes = new Map<string, DiagramNode>();
  const ids = new Map<IndexedObject, string>();
  // the relations of a script's copy of an artifact are those of an object that is no node
  const relations = index.relations(new Set(RELATION_KINDS)).filter((r) => !r.source || !hiddenByArtifact(index, r.source));

  // the columns that a foreign key or a managed association stores (§2.2 FK)
  const foreignKeys = new Map<IndexedObject, Set<string>>();
  for (const r of relations) {
    if (!r.source || (r.relation.kind !== 'foreign-key' && r.relation.kind !== 'managed-association')) continue;
    let set = foreignKeys.get(r.source);
    if (!set) foreignKeys.set(r.source, (set = new Set()));
    for (const c of r.sourceColumns ?? []) set.add(c);
  }

  const uniqueId = (base: string): string => {
    let id = base;
    for (let n = 2; nodes.has(id); n++) id = `${base}#${n}`;
    return id;
  };

  const addObject = (o: IndexedObject, kind: DiagramNodeKind, codeOnly = false): string => {
    const known = ids.get(o);
    if (known) return known;
    const namespace = index.namespaceOf(o);
    const fullName = fullNameOf(o, namespace);
    const id = uniqueId(`${o.file}#${fullName}`);
    const owner = kind === 'function' ? index.columnOwner(o) : o;
    const key = new Set(index.primaryKeyOf(owner) ?? []);
    const fks = foreignKeys.get(o);
    const rows = kind !== 'routine' ? undefined : o.kind === 'library' ? 'member' : 'parameter';
    const columns = rows ? routineRows(o) : (owner.columns ?? []).map((c): DiagramColumn => ({
      name: c.name,
      type: c.type || c.sqlType || '',
      ...(c.key || key.has(c.name) ? { key: true as const } : {}),
      ...(c.notNull ? { notNull: true as const } : {}),
      ...(fks?.has(c.name) ? { foreignKey: true as const } : {}),
      ...(owner === o && c.nameStart !== undefined ? { nameStart: c.nameStart, nameEnd: c.nameEnd } : {}),
    }));
    const columnsComplete = rows ? o.parametersComplete !== false : !!owner.columns && index.hasAllColumns(owner);
    const keys = o.kind === 'table' ? index.uniqueKeys(owner) : [];
    const location = displayPath(o);
    const detail = catalog?.detailOf(o) ?? detailOf(o, kind);
    const workspace = catalog?.workspaceOf(o);
    const title = [
      o.schema ? `${o.schema}.${fullName}` : fullName,
      detail,
      location,
      ...(workspace !== undefined ? [`Defined in the workspace by ${workspace}`] : []),
      ...(columnsComplete ? [] : [rows || owner.columns ? `The list misses ${rows ? 'parameters' : 'columns'} of the object.` : 'The columns are not known.']),
      ...(o.dynamicSql ? [BUILT_SQL] : []),
      ...(o.certain === false ? ['A statement of the script may drop or change the object.'] : []),
    ].join('\n');
    nodes.set(id, {
      id,
      kind,
      label: o.name,
      fullName,
      detail,
      ...(o.schema ? { schema: o.schema } : {}),
      ...(namespace ? { namespace } : {}),
      ...(CDS_LANGUAGES.has(o.language) ? { cds: true as const } : {}),
      columns,
      ...(rows ? { rows } : {}),
      ...(keys.length > 0 ? { keys } : {}),
      columnsComplete,
      ...(o.certain === false ? { uncertain: true as const } : {}),
      ...(codeOnly ? { codeOnly: true as const } : {}),
      ...(o.dynamicSql ? { dynamicSql: true as const } : {}),
      ...(catalog ? { key: o.file } : {}),
      ...(workspace !== undefined ? { workspace } : {}),
      file: o.file,
      location,
      start: o.start,
      end: o.end,
      nameStart: o.nameStart,
      nameEnd: o.nameEnd,
      title,
    });
    ids.set(o, id);
    return id;
  };

  /** A placeholder for a name the index does not hold, or for a synonym it cannot follow (§2.3). */
  const addExternal = (ref: ObjectReference, written: string, relation: DiagramRelationKind, synonym?: IndexedObject): string => {
    if (synonym) {
      const known = ids.get(synonym);
      if (known) return known;
    }
    const fullName = synonym ? fullNameOf(synonym, index.namespaceOf(synonym)) : refText(ref);
    const id = synonym ? `external:${synonym.file}#${fullName}` : `external:${fullName}`;
    const existing = nodes.get(id);
    if (existing) return existing.id;
    let detail: string;
    let note: string;
    if (synonym) {
      const t = index.synonymTarget(synonym);
      const target = t ? [t.database, t.schema, t.object].filter((p) => p !== undefined).join('.') : '';
      detail = 'synonym';
      note = !target ? 'Its target is not known.' : catalog ? `Its target ${target} is in another database, or you may not see it.` : `Its target ${target} is not in the workspace.`;
    } else if (catalog) {
      detail = 'not in the catalog';
      note = 'The object is in another database, or you may not see it.';
    } else if (relation === 'calls' || relation === 'parameter-type') {
      detail = 'not in the workspace';
      note = `The workspace defines no ${relation === 'calls' ? 'procedure or function' : 'table type or table'} ${written}.`;
    } else if (ref.schema === REPOSITORY_SCHEMA) {
      detail = 'repository view';
      note = 'No calculation, attribute or analytic view of the workspace has this name.';
    } else {
      detail = 'not in the workspace';
      note = `The workspace defines no table or view ${written}.`;
    }
    nodes.set(id, {
      id,
      kind: 'external',
      label: afterNamespace(synonym ? synonym.name : ref.name),
      fullName,
      detail,
      ...(ref.schema !== undefined && !synonym ? { schema: ref.schema } : {}),
      columns: [],
      columnsComplete: false,
      ...(synonym ? { file: synonym.file, location: displayPath(synonym), start: synonym.start, end: synonym.end, nameStart: synonym.nameStart, nameEnd: synonym.nameEnd } : {}),
      title: `${fullName}\n${detail}\n${note}`,
    });
    if (synonym) ids.set(synonym, id);
    return id;
  };

  /** A view of the reference catalogs, one node however the files name it (§2.6). */
  const addSystemView = (view: SystemView): string => {
    const fullName = `${view.schema}.${view.view}`;
    const id = `system:${fullName}`;
    if (nodes.has(id)) return id;
    const columns = (view.result?.columns ?? []).map((c): DiagramColumn => ({ name: c.name, type: c.type || c.sqlType || '' }));
    const known = columns.length > 0;
    nodes.set(id, {
      id,
      kind: 'systemView',
      label: view.view,
      fullName,
      detail: 'system view',
      schema: view.schema,
      columns,
      columnsComplete: known,
      title: [
        fullName,
        'system view',
        known ? `${columns.length} column${columns.length === 1 ? '' : 's'}` : 'The columns are not known.',
        'A view of the database catalog.',
      ].join('\n'),
    });
    return id;
  };

  /** The system view that an unresolved end stands for: by its name, or as the target of the synonym it ends at (§2.6). */
  const systemViewOf = (o: IndexedObject | undefined, ref: ObjectReference): SystemView | undefined =>
    !o ? index.systemView(ref) : o.kind === 'synonym' ? index.synonymView(o) : undefined;

  /** The node of an end of a relation. The routines that no view reads are nodes before the relations of the code are read. */
  const endOf = (o: IndexedObject | undefined, ref: ObjectReference, written: string, relation: DiagramRelationKind): string => {
    const view = systemViewOf(o, ref);
    if (view) return addSystemView(view);
    if (!o) return addExternal(ref, written, relation);
    if (o.kind === 'synonym') return addExternal(ref, written, relation, o);
    if (objectKinds.has(o.kind)) return addObject(o, o.kind as DiagramNodeKind);
    if (o.kind === 'function' && !isCodeRelation(relation)) return addObject(o, 'function');
    return ids.get(o) ?? addExternal(ref, written, relation);
  };

  for (const o of index.objects()) {
    if (objectKinds.has(o.kind) && !hiddenByArtifact(index, o)) addObject(o, o.kind as DiagramNodeKind);
  }

  const edges: DiagramEdge[] = [];
  const edgeIds = new Set<string>();
  const usedNames = new Map<string, ObjectReference[]>();
  const addEdge = (r: ResolvedRelation): void => {
    const kind = r.relation.kind as DiagramRelationKind;
    const code = isCodeRelation(kind);
    // `FROM v(1)` of a system view: read, not called (§2.4)
    if (kind === 'calls' && systemViewOf(r.target, r.relation.target)) return;
    const external = 'source' in r.relation ? (r.relation as ExternalRelation) : undefined;
    const from = endOf(r.source, external?.source ?? r.relation.target, external ? refText(external.source) : r.relation.written, kind);
    const to = endOf(r.target, r.relation.target, r.relation.written, kind);
    if (kind === 'reads' || kind === 'writes') {
      const named = r.relation.named ?? r.relation.target;
      const names = usedNames.get(`${from}->${to}`);
      if (names) names.push(named);
      else usedNames.set(`${from}->${to}`, [named]);
    }
    if (code) {
      // an object that a routine names in two ways: the first (§2.4)
      const key = `${from}->${to}#${kind}`;
      if (edgeIds.has(key)) return;
      edgeIds.add(key);
    }
    // the synonym that leads to a system view is passed on the way, as those before it (§2.4)
    const via = r.target?.kind === 'synonym' && nodes.get(to)!.kind === 'systemView' ? [...r.via, r.target] : r.via;
    const file = external?.file ?? r.source?.file ?? '';
    let id = `${from}->${to}#${r.relation.kind}#${r.relation.start}`;
    for (let n = 2; edgeIds.has(id); n++) id = `${from}->${to}#${r.relation.kind}#${r.relation.start}#${n}`;
    edgeIds.add(id);
    const { name, cardinality } = r.relation;
    const association = kind === 'managed-association' || kind === 'unmanaged-association';
    const fromNode = nodes.get(from)!;
    const ends = relationEnds(kind, cardinality, fromNode, r.sourceColumns, r.relation.key === true);
    const identifying =
      (kind === 'foreign-key' && !!r.sourceColumns?.length && r.sourceColumns.every((c) => fromNode.columns.some((x) => x.name === c && x.key))) ||
      (kind === 'managed-association' && r.relation.key === true);
    edges.push({
      id,
      kind,
      from,
      to,
      ...(name ? { name } : {}),
      ...(code ? { label: r.relation.unclear ? UNCLEAR : CODE_LABELS[kind] } : association && name ? { label: name } : {}),
      ...(r.sourceColumns ? { sourceColumns: r.sourceColumns } : {}),
      ...(r.targetColumns ? { targetColumns: r.targetColumns } : {}),
      ...(r.relation.pairsComplete === false ? { pairsComplete: false as const } : {}),
      ...(cardinality ? { cardinality } : {}),
      ...(ends.source || ends.target ? { ends } : {}),
      ...(identifying ? { identifying: true as const } : {}),
      ...(r.relation.composition ? { composition: true as const } : {}),
      ...(r.uncertain ? { uncertain: true as const } : {}),
      title: edgeTitle(r, via, fromNode, nodes.get(to)!, ends, identifying),
      file,
      start: r.relation.start,
      end: r.relation.end,
    });
  };

  // the data model first, then the code: the order of the nodes decides the layout (§2.1)
  for (const r of relations) if (!isCodeRelation(r.relation.kind)) addEdge(r);
  for (const o of index.objects()) {
    if (!routineKinds.has(o.kind) || hiddenByArtifact(index, o)) continue;
    if (o.kind === 'function' && o.returns === 'TABLE') addObject(o, 'function', true);
    else addObject(o, 'routine');
  }
  for (const r of relations) if (isCodeRelation(r.relation.kind)) addEdge(r);
  return { nodes: [...nodes.values()], edges, usedNames };
}

/** One line from a routine to an object for all that it does with it (§2.4); the edges of the data model as they are. */
function joinCodeEdges(edges: readonly DiagramEdge[]): DiagramEdge[] {
  const byEnds = new Map<string, DiagramEdge[]>();
  const keyOf = (e: DiagramEdge): string => `${e.from}->${e.to}`;
  for (const e of edges) {
    if (!isCodeRelation(e.kind)) continue;
    const list = byEnds.get(keyOf(e));
    if (list) list.push(e);
    else byEnds.set(keyOf(e), [e]);
  }
  const out: DiagramEdge[] = [];
  for (const e of edges) {
    const same = isCodeRelation(e.kind) ? byEnds.get(keyOf(e))! : [e];
    if (same.length === 1) out.push(e);
    else if (same[0] === e) {
      const inOrder = [...same].sort((a, b) => RELATION_KINDS.indexOf(a.kind) - RELATION_KINDS.indexOf(b.kind));
      const { uncertain: _uncertain, ...main } = CODE_PRECEDENCE.map((k) => same.find((x) => x.kind === k)).find((x) => x !== undefined)!;
      out.push({
        ...main,
        label: inOrder.map((x) => x.label).join(', '),
        title: inOrder.map((x) => x.title).join('\n'),
        ...(same.every((x) => x.uncertain) ? { uncertain: true as const } : {}),
      });
    }
  }
  return out;
}

/** The node kinds of `kinds` and those that a diagram of `nodes` needs: a routine and its relations need the code (§1). */
export function kindsForFocus(kinds: readonly DiagramNodeKind[], nodes: readonly Pick<DiagramNode, 'kind'>[]): DiagramNodeKind[] {
  const needed = new Set<DiagramNodeKind>(kinds);
  for (const n of nodes) if (n.kind === 'routine' || n.kind === 'function') needed.add(n.kind).add('routine');
  return NODE_KINDS.filter((k) => needed.has(k));
}

/** `min..max`, or one number when they are equal or the minimum is not declared (§2.5). */
export function endText(min: number | undefined, max: number | '*'): string {
  if (min === undefined || String(min) === String(max)) return String(max);
  return `${min}..${max}`;
}

const relationEnd = (min: number | undefined, max: number | '*'): RelationEnd => ({ ...(min !== undefined ? { min } : {}), max, text: endText(min, max) });

/** An SQL association without a join cardinality is MANY TO ONE, unlike a join of a SELECT (§2.5). */
const SQL_ASSOCIATION: RelationCardinality = { sourceMax: '*', targetMax: 1 };

/** The cardinality at both ends of a relation, from what its files declare and the defaults of CDS and SQL (§2.5). */
function relationEnds(
  kind: DiagramRelationKind,
  declared: RelationCardinality | undefined,
  from: DiagramNode,
  sourceColumns: readonly string[] | undefined,
  key: boolean
): { source?: RelationEnd; target?: RelationEnd } {
  if (kind === 'view-source' || isCodeRelation(kind)) return {};
  if (kind === 'foreign-key') {
    const columns = from.columns.filter((c) => sourceColumns?.includes(c.name));
    const required = !!sourceColumns?.length && columns.length === sourceColumns.length && columns.every((c) => c.notNull || c.key);
    // the columns hold a key of the source: one source row at most per target row
    const unique = !!sourceColumns?.length && (from.keys ?? []).some((k) => k.length > 0 && k.every((c) => sourceColumns.includes(c)));
    return { source: relationEnd(0, unique ? 1 : '*'), target: relationEnd(required ? 1 : 0, 1) };
  }
  const cardinality = declared ?? (from.cds ? undefined : SQL_ASSOCIATION);
  // CDS writes no minimum as 0 and no brackets as [0..1]; SQL associations declare no minimum; a key element is never null
  const cdsMin = key ? 1 : from.cds ? 0 : undefined;
  return {
    ...(cardinality?.sourceMax !== undefined ? { source: relationEnd(undefined, cardinality.sourceMax) } : {}),
    target: cardinality ? relationEnd(cardinality.targetMin ?? cdsMin, cardinality.targetMax) : relationEnd(cdsMin, 1),
  };
}

/** The tooltip of a line (§2.4). */
function edgeTitle(
  r: ResolvedRelation,
  via: readonly IndexedObject[],
  from: DiagramNode,
  to: DiagramNode,
  ends: { source?: RelationEnd; target?: RelationEnd },
  identifying: boolean
): string {
  const { relation } = r;
  const source = withColumns(from.fullName, r.sourceColumns);
  const target = withColumns(to.fullName, r.targetColumns);
  const lines: string[] = [];
  const card = relation.cardinality ? ` ${cardinalityText(relation.cardinality)}` : '';
  switch (relation.kind) {
    case 'foreign-key':
      lines.push(relation.name ? `Foreign key ${relation.name}` : 'Foreign key', `${source} → ${target}`);
      if (relation.onDelete) lines.push(`ON DELETE ${relation.onDelete}`);
      if (relation.onUpdate) lines.push(`ON UPDATE ${relation.onUpdate}`);
      break;
    case 'managed-association':
      lines.push(`${relation.composition ? 'Composition' : 'Managed association'} ${relation.name ?? ''}${card}`.trimEnd(), `${source} → ${target}`);
      break;
    case 'unmanaged-association':
      lines.push(`${relation.composition ? 'Composition' : 'Unmanaged association'} ${relation.name ?? ''}${card}`.trimEnd());
      lines.push(relation.condition ? `${from.fullName} → ${to.fullName} ON ${relation.condition}` : `${from.fullName} → ${to.fullName}`);
      if (relation.pairsComplete === false) lines.push('The condition selects rows by more than equal columns.');
      break;
    case 'view-source':
    case 'reads':
    case 'writes':
    case 'calls':
      lines.push(`${from.fullName} ${relation.unclear ? UNCLEAR : relation.kind === 'view-source' ? 'reads' : relation.kind} ${to.fullName}`);
      if (relation.unclear) lines.push('The database does not say whether it also writes.');
      break;
    case 'parameter-type':
      lines.push(`${from.fullName} uses ${to.fullName} as the type of a parameter or result`);
      break;
  }
  if (relation.kind !== 'view-source' && !isCodeRelation(relation.kind)) {
    lines.push(`Cardinality: ${ends.source?.text ?? 'not declared'} to ${ends.target?.text ?? 'not declared'}`);
    if (identifying) lines.push('Identifying: its columns are part of the key.');
  }
  if (via.length > 0) lines.push(`Through the synonym${via.length > 1 ? 's' : ''} ${via.map((s) => s.name).join(', ')}`);
  if (r.uncertain) lines.push('Several objects of the name have different columns; the line leads to the first.');
  return lines.join('\n');
}

/** The folders of the shown paths of the nodes, sorted: the choices of the folder filter (§3.2). */
export function diagramFolders(graph: SchemaGraph): string[] {
  const out = new Set<string>();
  for (const n of graph.nodes) {
    const parts = (n.location ?? '').split('/').slice(0, -1);
    for (let i = 1; i <= parts.length; i++) out.add(parts.slice(0, i).join('/'));
  }
  return [...out].sort();
}

/** The nodes of the objects a file defines, in the order of the file (§1 Show in Database Diagram). */
export function nodesOfFile(graph: SchemaGraph, file: string): DiagramNode[] {
  return graph.nodes.filter((n) => n.file === file && n.kind !== 'external').sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
}

const inFolder = (n: DiagramNode, folder: string): boolean =>
  folder === '' || (n.location !== undefined && (n.location === folder || n.location.startsWith(`${folder}/`)));

/** The nodes and edges that a diagram of `scope` shows (§3). */
export function selectDiagram(graph: SchemaGraph, scope: DiagramScope = {}, limit = DEFAULT_MAX_NODES): Diagram {
  const kinds = new Set(scope.kinds ?? DEFAULT_NODE_KINDS);
  // without routines the diagram is the data model alone (§3.2)
  const code = kinds.has('routine');
  const relationKinds = new Set((scope.relations ?? RELATION_KINDS).filter((k) => code || !isCodeRelation(k)));
  const ofKind = (n: DiagramNode): boolean => kinds.has(n.kind) && (code || !n.codeOnly);
  const unread = scope.focus ? undefined : graph.scope?.count;
  if (unread !== undefined && unread > limit) return { nodes: [], edges: [], tooMany: { count: unread, limit } };
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const hidden = new Set(scope.hidden ?? []);
  const edges = graph.edges.filter(
    (e) =>
      relationKinds.has(e.kind) &&
      ofKind(byId.get(e.from)!) &&
      ofKind(byId.get(e.to)!) &&
      !hidden.has(e.from) &&
      !hidden.has(e.to)
  );
  const neighbours = new Map<string, Set<string>>();
  const link = (a: string, b: string): void => {
    let set = neighbours.get(a);
    if (!set) neighbours.set(a, (set = new Set()));
    if (a !== b) set.add(b);
  };
  for (const e of edges) {
    link(e.from, e.to);
    link(e.to, e.from);
  }

  const focus = scope.focus?.filter((id) => byId.has(id) && !hidden.has(id));
  const folder = (scope.folder ?? '').replace(/\/+$/, '');
  const name = (scope.name ?? '').trim().toLowerCase();
  const chosen = new Set<string>();
  if (focus) {
    for (const id of focus) chosen.add(id);
  } else {
    const fits = (n: DiagramNode): boolean => (graph.scope ? graph.scope.files.has(n.file ?? '') : inFolder(n, folder) && n.fullName.toLowerCase().includes(name));
    for (const n of graph.nodes) {
      if (outsideWorkspace(n) || !ofKind(n) || hidden.has(n.id) || !fits(n)) continue;
      chosen.add(n.id);
    }
  }
  const base = new Set(chosen);
  // system views and external objects next to a shown node come with it
  const withOutside = (id: string): void => {
    for (const n of neighbours.get(id) ?? []) if (outsideWorkspace(byId.get(n)!)) chosen.add(n);
  };
  for (const id of base) withOutside(id);
  // the neighbours of the focus and of each expanded node, also of a node that an expansion brought in; a system
  // view that came with a shown node expands to the other objects that read it
  const expanded = [...(focus ?? []), ...(scope.expanded ?? [])];
  for (let grew = true; grew; ) {
    grew = false;
    for (const id of expanded) {
      if (!chosen.has(id)) continue;
      for (const n of neighbours.get(id) ?? []) {
        if (chosen.has(n)) continue;
        chosen.add(n);
        withOutside(n);
        grew = true;
      }
    }
  }

  const count = [...chosen].filter((id) => !outsideWorkspace(byId.get(id)!)).length;
  if (count > limit) return { nodes: [], edges: [], tooMany: { count, limit } };

  const focusSet = new Set(focus ?? []);
  const nodes = graph.nodes
    .filter((n) => chosen.has(n.id))
    .map((n): ShownNode => {
      let hidden = 0;
      for (const m of neighbours.get(n.id) ?? []) if (!chosen.has(m)) hidden++;
      return {
        ...n,
        ...(focusSet.has(n.id) ? { focus: true as const } : {}),
        ...(!focus && !outsideWorkspace(n) && !base.has(n.id) ? { context: true as const } : {}),
        hidden,
      };
    });
  return { nodes, edges: joinCodeEdges(edges.filter((e) => chosen.has(e.from) && chosen.has(e.to))) };
}

// ---------------------------------------------------------------------------
// Mermaid (§5.2)
// ---------------------------------------------------------------------------

const mermaidText = (s: string): string => s.replace(/"/g, "'").replace(/[\r\n]+/g, ' ');

/** `s` with every character that `allowed` matches as `_`; `dropSpaces` first drops white space (types). */
function mermaidWord(s: string, allowed: RegExp, fallback: string, dropSpaces = false): string {
  const word = (dropSpaces ? s.replace(/\s+/g, '') : s).replace(allowed, '_');
  if (word === '') return fallback;
  return /^[A-Za-z_]/.test(word) ? word : `_${word}`;
}

const isMany = (max: number | '*'): boolean => max === '*' || max > 1;

/** The left end of a relationship (§2.5): an end that is not declared has zero or more rows. */
function sourceMarker(end: RelationEnd | undefined): string {
  if (!end) return '}o';
  const min = end.min ?? 0;
  if (isMany(end.max)) return min >= 1 ? '}|' : '}o';
  return min >= 1 ? '||' : '|o';
}

/** The right end of a relationship, mirrored. */
function targetMarker(end: RelationEnd | undefined): string {
  if (!end) return 'o{';
  const min = end.min ?? 0;
  if (isMany(end.max)) return min >= 1 ? '|{' : 'o{';
  return min >= 1 ? '||' : 'o|';
}

/**
 * The Mermaid `erDiagram` text of a diagram (§5.2). `columns`: the columns each box shows, by node id, as the user chose
 * them (`database-diagram-file.md` §2.1); a system view writes its columns only when its box shows them all.
 */
export function diagramToMermaid(diagram: Diagram, columns: Readonly<Record<string, 'all' | 'none'>> = {}): string {
  const lines = ['erDiagram'];
  const ids = new Map<string, string>();
  const used = new Set<string>();
  for (const n of diagram.nodes) {
    const base = mermaidWord(n.fullName, /[^A-Za-z0-9_]/g, 'E').replace(/^_/, 'E_');
    let id = base;
    for (let i = 2; used.has(id); i++) id = `${base}_${i}`;
    used.add(id);
    ids.set(n.id, id);
    const alias = id === n.fullName ? '' : `["${mermaidText(n.fullName)}"]`;
    if (n.columns.length === 0 || (n.kind === 'systemView' && columns[n.id] !== 'all')) {
      lines.push(`    ${id}${alias}`);
      continue;
    }
    lines.push(`    ${id}${alias} {`);
    for (const c of n.columns) {
      const type = mermaidWord(c.type, /[^A-Za-z0-9_()[\]-]/g, 'unknown', true);
      const name = mermaidWord(c.name, /[^A-Za-z0-9_-]/g, '_');
      const keys = [...(c.key ? ['PK'] : []), ...(c.foreignKey ? ['FK'] : [])].join(', ');
      const notes = [
        ...(name !== c.name ? [c.name] : []),
        ...(c.type && type !== c.type ? [c.type] : []),
        ...(c.notNull && !c.key ? ['NOT NULL'] : []),
        ...(c.mode ? [c.mode] : []),
      ];
      const comment = notes.length > 0 ? ` "${mermaidText(notes.join('; '))}"` : '';
      lines.push(`        ${type} ${name}${keys ? ` ${keys}` : ''}${comment}`);
    }
    lines.push('    }');
  }
  for (const e of diagram.edges) {
    const from = ids.get(e.from);
    const to = ids.get(e.to);
    if (!from || !to) continue;
    let relationship: string;
    let label: string;
    if (e.kind === 'view-source' || isCodeRelation(e.kind)) {
      relationship = '}o..o{';
      label = e.label ?? 'reads';
    } else {
      // Mermaid draws an identifying relationship solid, any other dashed
      const line = e.identifying || e.composition ? '--' : '..';
      relationship = `${sourceMarker(e.ends?.source)}${line}${targetMarker(e.ends?.target)}`;
      label = e.name ?? (e.kind === 'foreign-key' ? 'foreign key' : 'association');
    }
    lines.push(`    ${from} ${relationship} ${to} : "${mermaidText(label)}"`);
  }
  return `${lines.join('\n')}\n`;
}

/** A format of Export… (§5): the SVG picture, that picture as PNG, the Mermaid text, or that text in a Markdown code fence. */
export type ExportFormat = 'svg' | 'png' | 'mermaid' | 'markdown';

/** The file types that the save dialog of Export… offers, in its order, with their extensions and formats (§5). */
export const EXPORT_FILE_TYPES: readonly { readonly name: string; readonly extensions: readonly string[]; readonly format: ExportFormat }[] = [
  { name: 'SVG', extensions: ['svg'], format: 'svg' },
  { name: 'PNG', extensions: ['png'], format: 'png' },
  { name: 'Mermaid', extensions: ['mmd'], format: 'mermaid' },
  { name: 'Markdown with Mermaid', extensions: ['md', 'markdown'], format: 'markdown' },
];

/**
 * The format of a path that the save dialog of Export… gave, by its extension in any letter case (§5). A path with
 * none of the extensions, as a dialog without file types may give, gets `.svg` and the SVG.
 */
export function exportFormat(path: string): { readonly format: ExportFormat; readonly path: string } {
  const ext = /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase();
  const type = EXPORT_FILE_TYPES.find((t) => ext !== undefined && t.extensions.includes(ext));
  return type ? { format: type.format, path } : { format: 'svg', path: `${path}.svg` };
}

/** How many times the size of the SVG a PNG is drawn (§5.3). */
export const PNG_SCALE = 2;
/** The longest side of a PNG, in pixels (§5.3). */
export const PNG_MAX_SIDE = 16384;
/** The most pixels of a PNG, 2^25 (§5.3): a canvas takes 4 bytes a pixel. */
export const PNG_MAX_PIXELS = 2 ** 25;

/**
 * The scale of the PNG of an SVG of `width` by `height` (§5.3), and the image's size in pixels: twice the SVG's, or
 * the largest scale that keeps the image within the limits of a canvas.
 */
export function pngSize(width: number, height: number): { readonly scale: number; readonly width: number; readonly height: number } {
  const w = Math.max(width, 1);
  const h = Math.max(height, 1);
  const scale = Math.min(PNG_SCALE, PNG_MAX_SIDE / w, PNG_MAX_SIDE / h, Math.sqrt(PNG_MAX_PIXELS / (w * h)));
  return { scale, width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}
