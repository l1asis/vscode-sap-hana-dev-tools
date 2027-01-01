/**
 * The database diagram of a catalog (`docs/specs/connectivity/catalog-diagram.md` §2, §3): reads what a diagram shows, and
 * gives it as the graph of a schema index. Pure: no `vscode` import.
 */
import type { SystemViewReader } from '../analyzer/query-columns';
import { extractSchemaObjects } from '../analyzer/schema-extract';
import { PUBLIC_SCHEMA, REPOSITORY_SCHEMA, SchemaIndex, type IndexedObject, type IndexedRelation, type ObjectReference } from '../analyzer/schema-index';
import { associationsAt, sqlAssociations } from '../analyzer/schema-relations';
import { codeTokens, type NameRead } from '../analyzer/schema-tokens';
import { schemaGraph, type DiagramEdge, type DiagramNode, type SchemaGraph } from '../diagram/database-diagram';
import { resolveDiagramFile, type DiagramFile, type ResolvedDiagramFile } from '../diagram/diagram-file';
import { lineColumns, type LineColumns } from '../diagram/line-columns';
import type { DiagramFilter } from '../diagram/protocol';
import { routineColumns, type RoutineColumns } from '../sql/routine-columns';
import { keyOf, type Catalog, type CatalogKey, type CatalogUse, type DiagramPart } from './catalog';
import { fileOf, foreignKeysOf, indexed, objectOfFile, textOf, type CatalogDetails, type CatalogObject } from './catalog-objects';
import { delimited, type SqlRow } from './sql';

/** The most objects that one part of the queries is about. */
const PART = 500;
const TEXT_PART = 100;
/** The schemas whose tables and views are those of the reference catalogs. */
const SYSTEM_SCHEMAS: ReadonlySet<string> = new Set(['SYS', '_SYS_STATISTICS']);

const VIEW_DETAILS: Readonly<Record<string, string>> = { CALC: 'calculation view', JOIN: 'attribute view', OLAP: 'analytic view' };
const ROUTINES: ReadonlySet<string> = new Set(['procedure', 'function', 'library']);

export interface CatalogGraphSource {
  /** The name of the connection. */
  readonly connection: string;
  /** Runs one part of the queries. */
  readonly ask: <T>(run: (catalog: Catalog) => Promise<T>) => Promise<T>;
  readonly systemView: SystemViewReader;
  /** The path of the workspace file that defines the object too. */
  readonly workspaceOf: (object: CatalogObject) => string | undefined;
}

export interface CatalogRequest {
  readonly file: DiagramFile;
  /** Whose objects a diagram without a focus shows. */
  readonly schema: string;
  readonly limit: number;
}

export interface CatalogDrawing {
  readonly graph: SchemaGraph;
  readonly resolved: ResolvedDiagramFile;
}

/** Ends a request that nobody waits for any more. */
export class RequestStopped extends Error {}

/** A routine with what its text says. */
interface Source {
  /** Empty when the user may not see it. */
  readonly text: string;
  readonly defaultSchema?: string;
  readonly readOnly: boolean;
  /** Missing when the text has no routine that can be read. */
  readonly object?: IndexedObject;
}

/** What a relation leads to, after synonyms. */
type Standing = 'table' | 'view' | 'tableType' | 'tableFunction' | 'routine' | 'none';

const before = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byName = (a: CatalogKey, b: CatalogKey): number => before(a.schema, b.schema) || before(a.name, b.name);

const isSystem = ({ schema }: CatalogKey): boolean => SYSTEM_SCHEMAS.has(schema);

/** The modeled view that a helper view belongs to (§2), or the view itself. */
function modeledView({ schema, name }: CatalogKey, type: string | undefined): CatalogKey {
  if (schema === REPOSITORY_SCHEMA) return { schema, name: name.split('/').slice(0, 2).join('/') };
  return { schema, name: type === 'HIERARCHY' ? name.split('/')[0] : name };
}

/** The association of a row of `ASSOCIATIONS` (§3.2). */
export function associationOf(row: SqlRow): IndexedRelation | undefined {
  const name = textOf(row.ASSOCIATION_NAME);
  const target = { schema: textOf(row.TARGET_SCHEMA_NAME), name: textOf(row.TARGET_OBJECT_NAME) };
  const cardinality = textOf(row.JOIN_CARDINALITY);
  const filter = textOf(row.DEFAULT_FILTER).trim();
  const clause = `WITH ASSOCIATIONS (${/^(?:ONE|MANY) TO (?:ONE|MANY)$/.test(cardinality) ? cardinality : ''} JOIN ${delimited(target.schema)}.${delimited(target.name)} AS ${delimited(name)} ON ${textOf(row.JOIN_CONDITION)}${filter ? ` WITH DEFAULT FILTER ${filter}` : ''})`;
  const code = codeTokens(clause);
  const self: NameRead = { schema: textOf(row.SCHEMA_NAME), full: textOf(row.OBJECT_NAME), start: 0, end: 0, next: 0 };
  const [read] = sqlAssociations(code, associationsAt(code, 0, code.length), self);
  if (!read) return undefined;
  const { sourceColumns, targetColumns } = read;
  const managed = read.pairsComplete !== false && !!sourceColumns?.length && sourceColumns.every((column, i) => column === `${name}.${targetColumns![i]}`);
  return { ...read, kind: managed ? 'managed-association' : 'unmanaged-association', start: 0, end: 0 };
}

/** The object of one of `kinds` that a text from the catalog creates. */
export function createdIn(text: string, kinds: ReadonlySet<string>): IndexedObject | undefined {
  // the text of a repository object may have no CREATE
  for (const languageId of ['hanasql', 'hdbprocedure']) {
    const found = extractSchemaObjects({ text, languageId, file: '', path: '' }).find(({ kind }) => kinds.has(kind));
    if (found) return found;
  }
  return undefined;
}

/** What a click looks for in a definition (§5): the object, one of its columns or parameters, or a relation. */
export interface Sought {
  readonly column?: string;
  readonly relation?: Pick<DiagramEdge, 'kind' | 'name'> & {
    /** The names that its target can have. */
    readonly targets: readonly string[];
  };
}

const isAssociation = (kind: string): boolean => kind.endsWith('-association');

/** Where a definition has what is sought. Without it, the name of the object. */
export function placeOf(object: IndexedObject, { column, relation }: Sought): { readonly start: number; readonly end: number } {
  if (column !== undefined) {
    const found = [...(object.columns ?? []), ...(object.parameters ?? []), ...(object.members ?? [])].find((c) => c.name === column);
    if (found?.nameStart !== undefined) return { start: found.nameStart, end: found.nameEnd ?? found.nameStart };
  }
  if (relation) {
    const { kind, name, targets } = relation;
    const same = (object.relations ?? []).filter((r) => r.kind === kind || (isAssociation(kind) && isAssociation(r.kind)));
    const found = (name !== undefined ? same.find((r) => r.name === name) : undefined) ?? same.find((r) => targets.includes(r.target.name));
    if (found) return { start: found.start, end: found.end };
  }
  return { start: object.nameStart, end: object.nameEnd };
}

export class CatalogGraph {
  /** What the catalog has under a name, `null` for nothing. */
  private readonly objects = new Map<string, CatalogObject | null>();
  /** The helper views of modeled views, which are no boxes, by the view that they belong to. */
  private readonly helpers = new Map<string, CatalogObject[]>();
  /** What each object uses, as far as it was read. */
  private readonly uses = new Map<string, Map<string, CatalogUse>>();
  /** The objects whose relations were read, and whether those of the code were. */
  private readonly related = new Map<string, boolean>();
  private readonly foreignKeys = new Map<string, Map<string, SqlRow>>();
  private readonly associations = new Map<string, Map<string, IndexedRelation>>();
  private readonly details = new Map<string, { readonly details: CatalogDetails; readonly flexible: boolean }>();
  private readonly sources = new Map<string, Source>();
  private readonly counts = new Map<string, number>();
  private readonly lists = new Map<string, readonly CatalogObject[]>();
  private readonly columns = new Map<string, Promise<RoutineColumns | undefined>>();

  constructor(private readonly source: CatalogGraphSource) {}

  /** The object that a box stands for. */
  objectOf(node: Pick<DiagramNode, 'file'>): CatalogObject | undefined {
    const key = node.file === undefined ? undefined : objectOfFile(node.file);
    return (key && this.objects.get(keyOf(key))) ?? undefined;
  }

  /** What to look for in the definition of the object that declares a relation. */
  soughtOf({ kind, name, from, to }: DiagramEdge, { graph }: CatalogDrawing): Sought {
    const [source, target] = [from, to].map((id) => graph.nodes.find((n) => n.id === id));
    const object = source && this.objectOf(source);
    const last = target && this.objectOf(target);
    const names = new Set(target ? [last?.name ?? target.label] : []);
    // the text has the name of the synonym
    if (object && last) {
      for (const { target: { schema, name: base }, named } of this.relationsOf(object)) {
        const key = { schema: schema ?? object.schema, name: base };
        if (![key, ...this.way(key)].some((k) => keyOf(k) === keyOf(last))) continue;
        names.add(base);
        if (named) names.add(named.name);
      }
    }
    return { relation: { kind, ...(name !== undefined ? { name } : {}), targets: [...names] } };
  }

  // ---- reading (§2) -----------------------------------------------------------------------------------------------

  /** The diagram of a request. Reads only what is missing. `check` runs before each part and may throw. */
  async draw({ file, schema, limit }: CatalogRequest, check: (objects: number) => void = () => undefined): Promise<CatalogDrawing> {
    const { filter } = file;
    const code = filter.kinds.includes('routine');
    let scope: SchemaGraph['scope'];
    if (!file.focus) {
      check(0);
      scope = await this.scopeOf(schema, filter, limit, check);
      if (scope.count !== undefined) {
        const graph: SchemaGraph = { nodes: [], edges: [], scope };
        return { graph, resolved: resolveDiagramFile(graph, file, limit) };
      }
    }
    // an expanded object may be one that nothing else names any more
    await this.find([...(file.focus ?? []), ...(file.expanded ?? [])].map(objectOfFile).filter((key) => key !== undefined), () => check(0));
    for (;;) {
      const graph = this.graph(scope);
      const resolved = resolveDiagramFile(graph, file, limit);
      if (resolved.diagram.tooMany) return { graph, resolved };
      const shown = resolved.diagram.nodes.map((n) => this.objectOf(n)).filter((o) => o !== undefined && o.kind !== 'synonym') as CatalogObject[];
      const step = (): void => check(shown.length);
      // the views tell which table functions belong to the data model
      const functions = code || !filter.kinds.includes('function') ? [] : this.listed(schema, 'function', filter, scope);
      // another view may read a helper view in place of the modeled one
      const helpers = shown.flatMap((o) => this.helpers.get(keyOf(o)) ?? []);
      if (await this.relate([...shown, ...functions, ...helpers], code, step)) continue;
      if (code && (await this.readTexts(shown, filter, step))) continue;
      if (await this.describe(shown, step)) continue;
      return { graph, resolved };
    }
  }

  private partsOf({ kinds }: DiagramFilter): DiagramPart[] {
    return (['table', 'view', 'tableType', 'function', 'routine'] as const).filter((kind) => kinds.includes(kind));
  }

  private listed(schema: string, part: DiagramPart, { name }: DiagramFilter, scope: SchemaGraph['scope']): readonly CatalogObject[] {
    return scope ? (this.lists.get(JSON.stringify([schema, part, name.trim()])) ?? []) : [];
  }

  /** The objects of a schema that pass the filters, or their number when there are more than `limit`. */
  private async scopeOf(schema: string, filter: DiagramFilter, limit: number, check: (objects: number) => void): Promise<NonNullable<SchemaGraph['scope']>> {
    const name = filter.name.trim();
    const parts = this.partsOf(filter);
    const key = (part: DiagramPart): string => JSON.stringify([schema, part, name]);
    const unknown = parts.filter((part) => !this.counts.has(key(part)));
    if (unknown.length) for (const [part, count] of await this.source.ask((catalog) => catalog.countParts(schema, unknown, name || undefined))) this.counts.set(key(part), count);
    const count = parts.filter((part) => part !== 'function' || parts.includes('routine')).reduce((sum, part) => sum + this.counts.get(key(part))!, 0);
    if (count > limit) return { files: new Set(), count };
    for (const part of parts) {
      if (this.lists.has(key(part))) continue;
      check(0);
      const objects = this.counts.get(key(part)) ? await this.source.ask((catalog) => catalog.listPart(schema, part, name || undefined)) : [];
      this.lists.set(key(part), objects);
      for (const object of objects) this.keep(object);
    }
    return { files: new Set(parts.flatMap((part) => this.lists.get(key(part))!).map((o) => fileOf(o.kind, o.schema, o.name))) };
  }

  /** Runs `read` for each part of `items`, one after the other. */
  private async inParts<T>(items: readonly T[], size: number, check: () => void, read: (part: readonly T[]) => Promise<void>): Promise<boolean> {
    for (let i = 0; i < items.length; i += size) {
      check();
      await read(items.slice(i, i + size));
    }
    return items.length > 0;
  }

  private keep(object: CatalogObject): void {
    this.objects.set(keyOf(object), object);
    const view = keyOf(modeledView(object, object.type));
    if (view !== keyOf(object)) this.helpers.set(view, [...(this.helpers.get(view) ?? []), object]);
  }

  /** Looks up names that were not asked for yet. */
  private async find(keys: readonly CatalogKey[], check: () => void): Promise<void> {
    const unknown = new Map(keys.filter((key) => !this.objects.has(keyOf(key))).map((key) => [keyOf(key), key]));
    await this.inParts([...unknown.values()], PART, check, async (part) => {
      const found = await this.source.ask((catalog) => catalog.named(part));
      for (const key of part) this.objects.set(keyOf(key), null);
      for (const object of found) this.keep(object);
    });
  }

  private async relate(objects: readonly CatalogObject[], code: boolean, check: () => void): Promise<boolean> {
    const missing = objects.filter((o) => !(this.related.get(keyOf(o)) ?? false) && (code || !this.related.has(keyOf(o))));
    const names = new Map<string, CatalogKey>();
    const wanted = (key: CatalogKey): void => void names.set(keyOf(key), key);
    const read = await this.inParts(missing, PART, check, async (part) => {
      const { uses, foreignKeys, associations } = await this.source.ask((catalog) => catalog.relations(part, code));
      for (const use of uses) {
        const { base, dependent, type, database } = use;
        const own = this.uses.get(keyOf(dependent)) ?? new Map<string, CatalogUse>();
        this.uses.set(keyOf(dependent), own);
        own.set(JSON.stringify([database, keyOf(base)]), use);
        wanted(dependent);
        // the reference catalogs have the columns of the system views
        if (!database && !(isSystem(base) && (type === 'TABLE' || type === 'VIEW'))) for (const key of [base, modeledView(base, undefined)]) wanted(key);
      }
      for (const row of foreignKeys) {
        const [from, to] = [{ schema: textOf(row.SCHEMA_NAME), name: textOf(row.TABLE_NAME) }, { schema: textOf(row.REFERENCED_SCHEMA_NAME), name: textOf(row.REFERENCED_TABLE_NAME) }];
        const own = this.foreignKeys.get(keyOf(from)) ?? new Map<string, SqlRow>();
        this.foreignKeys.set(keyOf(from), own);
        own.set(JSON.stringify([textOf(row.CONSTRAINT_NAME), textOf(row.COLUMN_NAME)]), row);
        wanted(from);
        wanted(to);
      }
      for (const row of associations) {
        const association = associationOf(row);
        if (!association) continue;
        const from = { schema: textOf(row.SCHEMA_NAME), name: textOf(row.OBJECT_NAME) };
        const own = this.associations.get(keyOf(from)) ?? new Map<string, IndexedRelation>();
        this.associations.set(keyOf(from), own);
        own.set(association.name!, association);
        wanted(from);
        wanted({ schema: association.target.schema!, name: association.target.name });
      }
      for (const object of part) this.related.set(keyOf(object), code);
    });
    // a synonym may stand for another one, or for an object that only the association names; a helper view belongs to another
    let found = [...names.values()];
    while (found.length) {
      await this.find(found, check);
      found = found.map((key) => this.behind(key) ?? modeledView(key, this.objects.get(keyOf(key))?.type)).filter((key) => !this.objects.has(keyOf(key)) && !isSystem(key));
    }
    return read;
  }

  /** Reads the texts of the shown routines, and of every known one when the kind of their lines decides what is shown. */
  private async readTexts(shown: readonly CatalogObject[], { relations }: DiagramFilter, check: () => void): Promise<boolean> {
    const decides = relations.includes('reads') !== relations.includes('writes');
    const known = decides ? [...this.objects.values()].filter((o) => o !== null) : shown;
    const missing = known.filter((o) => ROUTINES.has(o.kind) && !isSystem(o) && !this.sources.has(keyOf(o)));
    const names: CatalogKey[] = [];
    const read = await this.inParts(missing, TEXT_PART, check, async (part) => {
      const texts = await this.source.ask((catalog) => catalog.routineTexts(part));
      for (const routine of part) {
        const { text = '', defaultSchema, readOnly = routine.kind === 'function' } = texts.get(keyOf(routine)) ?? {};
        const object = text ? createdIn(text, ROUTINES) : undefined;
        const source: Source = { text, readOnly, ...(defaultSchema ? { defaultSchema } : {}), ...(object ? { object } : {}) };
        this.sources.set(keyOf(routine), source);
        for (const { target } of object?.relations ?? []) if (!this.baseNamed(routine, source, target)) names.push(...this.candidates(routine, source, target));
        // reading many texts must not hold up the other features
        await new Promise((resolve) => setImmediate(resolve));
      }
    });
    await this.find(names.filter((key) => !isSystem(key)), check);
    return read;
  }

  private async describe(objects: readonly CatalogObject[], check: () => void): Promise<boolean> {
    const missing = objects.filter((o) => !this.details.has(keyOf(o)));
    return this.inParts(missing, PART, check, async (part) => {
      const read = await this.source.ask((catalog) => catalog.describe(part));
      part.forEach((object, i) => this.details.set(keyOf(object), read[i]));
    });
  }

  // ---- relations (§3.2, §3.3) -------------------------------------------------------------------------------------

  /** What a synonym stands for in the same database. `undefined` for anything else. */
  private behind(key: CatalogKey): CatalogKey | undefined {
    const object = this.objects.get(keyOf(key));
    if (object?.kind !== 'synonym' || !object.target || object.target.database) return undefined;
    return { schema: object.target.schema, name: object.target.object };
  }

  /** The names after `key` on the way of its synonyms. */
  private way(key: CatalogKey): CatalogKey[] {
    const passed: CatalogKey[] = [];
    for (let next = this.behind(key); next && !passed.some((k) => keyOf(k) === keyOf(next!)); next = this.behind(next)) passed.push(next);
    return passed;
  }

  /** What an object uses, without the objects that the synonyms among them stand for. */
  private basesOf(object: CatalogKey): CatalogUse[] {
    const own = keyOf(object);
    const bases = new Map<string, CatalogUse>();
    for (const use of this.uses.get(own)?.values() ?? []) {
      const base = use.database ? use.base : modeledView(use.base, this.objects.get(keyOf(use.base))?.type);
      if (use.database || keyOf(base) !== own) bases.set(JSON.stringify([use.database, keyOf(base)]), { ...use, base });
    }
    const reached = new Set([...bases.values()].filter(({ database }) => !database).flatMap(({ base }) => this.way(base)).map((key) => JSON.stringify([undefined, keyOf(key)])));
    // the layout must not depend on the order of the rows
    return [...bases].filter(([key]) => !reached.has(key)).map(([, use]) => use).sort((a, b) => byName(a.base, b.base));
  }

  private standingOf({ base, type, database }: CatalogUse): Standing {
    const last = database ? base : (this.way(base).at(-1) ?? base);
    const object = database ? undefined : this.objects.get(keyOf(last));
    const named = this.objects.get(keyOf(base));
    const what = object && object.kind !== 'synonym' ? object.kind : (named?.target?.type ?? type).toLowerCase();
    switch (what) {
      case 'table':
      case 'view':
      case 'tableType':
        return what;
      case 'function':
        return object?.type === 'SCALAR' ? 'routine' : 'tableFunction';
      case 'procedure':
      case 'library':
        return 'routine';
      default:
        return 'none';
    }
  }

  private relationTo({ base, database }: CatalogUse, kind: IndexedRelation['kind'], more: Partial<IndexedRelation> = {}): IndexedRelation {
    const target = { schema: database ? `${database}.${base.schema}` : base.schema, name: base.name };
    return { kind, target, written: `${delimited(target.schema)}.${delimited(target.name)}`, start: 0, end: 0, ...more };
  }

  /** The names that a reference without a dependency can mean (§3.3). */
  private candidates(routine: CatalogKey, { defaultSchema }: Source, { schema, name }: ObjectReference): CatalogKey[] {
    return schema !== undefined ? [{ schema, name }] : [{ schema: defaultSchema ?? routine.schema, name }, { schema: PUBLIC_SCHEMA, name }];
  }

  /** The dependency that a name in the text of a routine means. */
  private baseNamed(routine: CatalogKey, { defaultSchema }: Source, { schema, name }: ObjectReference): CatalogUse | undefined {
    const shown = this.basesOf(routine).filter((use) => !use.database && use.base.name === name);
    if (schema === undefined) return [defaultSchema, routine.schema].map((s) => shown.find(({ base }) => base.schema === s)).find((use) => use) ?? shown[0];
    const all = [...(this.uses.get(keyOf(routine))?.values() ?? [])].filter((use) => !use.database && use.base.name === name);
    return [...shown, ...all].find(({ base }) => base.schema === schema);
  }

  /** The object that a name in the text of a routine means. */
  private usedAs(routine: CatalogKey, source: Source, ref: ObjectReference): CatalogUse | undefined {
    const known = this.baseNamed(routine, source, ref);
    if (known) return known;
    const found = this.candidates(routine, source, ref).find((key) => this.objects.get(keyOf(key)) || (ref.schema !== undefined && isSystem(key)));
    return found && { base: found, type: '', dependent: routine };
  }

  private routineRelations(routine: CatalogObject): IndexedRelation[] {
    const source = this.sources.get(keyOf(routine));
    const out: IndexedRelation[] = [];
    const explained = new Set<string>();
    for (const relation of source?.object?.relations ?? []) {
      if (relation.kind === 'uses-sequence') continue;
      const use = this.usedAs(routine, source!, relation.target);
      if (!use || keyOf(use.base) === keyOf(routine)) continue;
      for (const key of [use.base, ...this.way(use.base)]) explained.add(keyOf(key));
      out.push({ ...relation, target: use.base, named: relation.target });
    }
    const hasText = source?.object !== undefined;
    const reads = routine.kind === 'function' || source?.readOnly === true;
    const named = this.typesNamed(routine);
    for (const use of this.basesOf(routine)) {
      const way = use.database ? [] : [use.base, ...this.way(use.base)];
      if (way.some((key) => explained.has(keyOf(key)))) continue;
      const system = way.some(isSystem);
      const standing = this.standingOf(use);
      if (standing === 'table' || standing === 'view' || standing === 'tableFunction') {
        if (!hasText || !system) out.push(this.relationTo(use, 'reads', reads ? {} : { unclear: true }));
      } else if (standing === 'routine') {
        if (!system) out.push(this.relationTo(use, 'calls'));
      } else if (standing === 'tableType' && !hasText && way.some((key) => named.has(keyOf(key)))) out.push(this.relationTo(use, 'parameter-type'));
    }
    return out;
  }

  /** The table types that the parameters of a routine name. */
  private typesNamed(routine: CatalogKey): ReadonlySet<string> {
    const { object, others = [] } = this.details.get(keyOf(routine))?.details ?? {};
    const returned = object?.returnTableType;
    return new Set([...others.map(({ file }) => objectOfFile(file)!), ...(returned ? [{ schema: returned.schema!, name: returned.name }] : [])].map(keyOf));
  }

  private relationsOf(object: CatalogObject): IndexedRelation[] {
    if (ROUTINES.has(object.kind)) return this.routineRelations(object);
    const key = keyOf(object);
    const rows = [...(this.foreignKeys.get(key)?.values() ?? [])].sort((a, b) => before(textOf(a.CONSTRAINT_NAME), textOf(b.CONSTRAINT_NAME)) || Number(a.POSITION) - Number(b.POSITION));
    const associations = [...(this.associations.get(key)?.values() ?? [])].sort((a, b) => before(a.name!, b.name!));
    const sources = object.kind === 'view' ? this.basesOf(object).filter((use) => ['table', 'view', 'tableFunction'].includes(this.standingOf(use))) : [];
    return [...foreignKeysOf(rows), ...associations, ...sources.map((use) => this.relationTo(use, 'view-source'))];
  }

  // ---- graph (§3.1) -----------------------------------------------------------------------------------------------

  private indexedObject(object: CatalogObject & { readonly kind: IndexedObject['kind'] }): IndexedObject {
    const { kind, schema, name, type, target } = object;
    const read = this.details.get(keyOf(object));
    const plain = read?.details.object ?? indexed(kind, schema, name, { ...(target ? { target: { object: target.object, schema: target.schema, ...(target.database ? { database: target.database } : {}) } } : {}) });
    // the columns of a table function come with it
    const { returnTableType: _type, relations: _relations, ...own } = plain;
    const relations = this.relationsOf(object);
    return {
      ...own,
      ...(kind === 'function' ? { returns: type === 'TABLE' ? 'TABLE' : (own.returns ?? '') } : {}),
      ...(read?.flexible ? { columnsComplete: false } : {}),
      ...(relations.length ? { relations } : {}),
      ...(this.sources.get(keyOf(object))?.object?.dynamicSql ? { dynamicSql: true as const } : {}),
    };
  }

  /** The graph of everything that was read so far. */
  private graph(scope: SchemaGraph['scope']): SchemaGraph {
    const index = new SchemaIndex();
    index.useSystemViews(this.systemView);
    const known = [...this.objects.values()].filter((o): o is CatalogObject & { readonly kind: IndexedObject['kind'] } => o !== null && o.kind !== 'sequence' && o.kind !== 'trigger' && o.type !== 'HIERARCHY');
    for (const object of known.sort(byName)) {
      // helper views of a modeled view
      if (keyOf(modeledView(object, object.type)) !== keyOf(object)) continue;
      const own = this.indexedObject(object);
      index.set(own.file, { objects: [own] });
    }
    const listed = (o: IndexedObject): CatalogObject => this.objectOf(o)!;
    const graph = schemaGraph(index, {
      displayPath: () => this.source.connection,
      catalog: {
        detailOf: (o) => {
          const { kind, type = '' } = listed(o);
          if (kind === 'table') return type === 'VIRTUAL' ? 'virtual table' : 'table';
          return kind === 'view' ? (VIEW_DETAILS[type] ?? 'view') : undefined;
        },
        workspaceOf: (o) => this.source.workspaceOf(listed(o)),
      },
    });
    return { ...graph, ...(scope ? { scope } : {}) };
  }

  /** The tables and views of the system schemas, also those that the reference catalogs do not have. */
  private readonly systemView: SystemViewReader = (ref) => {
    const { schema, name } = ref;
    if (schema === undefined || !(SYSTEM_SCHEMAS.has(schema) || schema === PUBLIC_SCHEMA)) return undefined;
    return this.source.systemView(ref) ?? (schema === PUBLIC_SCHEMA ? undefined : { name: `${schema}.${name}`, schema, view: name, card: () => '' });
  };

  // ---- the columns of a line (§3.3) -------------------------------------------------------------------------------

  /** The columns that a routine uses in an object. `undefined` without its text. */
  async columnsOf(edge: DiagramEdge, { graph }: CatalogDrawing): Promise<LineColumns | undefined> {
    const from = graph.nodes.find((n) => n.id === edge.from);
    const routine = from && this.objectOf(from);
    const source = routine && this.sources.get(keyOf(routine));
    if (!routine || !source?.object) return undefined;
    let columns = this.columns.get(keyOf(routine));
    if (!columns) {
      columns = this.readColumns(routine, source, source.object);
      this.columns.set(keyOf(routine), columns);
      columns.catch(() => this.columns.delete(keyOf(routine)));
    }
    const used = await columns;
    return used && lineColumns(edge, graph, used);
  }

  private async readColumns(routine: CatalogObject, source: Source, { start, end, relations = [] }: IndexedObject): Promise<RoutineColumns> {
    const used = new Map<string, CatalogObject>();
    const bases = [...this.basesOf(routine), ...relations.map(({ target }) => this.usedAs(routine, source, target)).filter((use) => use !== undefined)];
    for (const { base, database } of bases) {
      if (database) continue;
      for (const key of [base, ...this.way(base)]) {
        const object = this.objects.get(keyOf(key));
        if (object) used.set(keyOf(key), object);
      }
    }
    await this.describe([...used.values()].filter(({ kind }) => kind !== 'synonym' && kind !== 'sequence' && kind !== 'trigger'), () => undefined);
    const index = new SchemaIndex();
    index.useSystemViews((ref) => this.systemView(ref.schema === undefined ? { ...ref, schema: PUBLIC_SCHEMA } : ref));
    for (const object of used.values()) {
      if (object.kind === 'trigger' || object.kind === 'sequence') continue;
      const own = this.indexedObject(object as CatalogObject & { readonly kind: IndexedObject['kind'] });
      index.set(own.file, { objects: [own] });
    }
    return routineColumns(source.text, start, end, index);
  }
}
