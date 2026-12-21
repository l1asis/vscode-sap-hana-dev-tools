/**
 * The columns that CDS elements of a user-defined type and managed associations stand for `[XSC]` `[XSA]` `[HDI]`
 * (docs/specs/diagnostics/workspace-index.md §3.6, §3.7). A type or a target may be in another file, so the columns are
 * worked out from the contents of all files, not while one file is read. Pure TypeScript, no VS Code dependency.
 */
import type { CdsAssociationReference, CdsTypeReference, FileSchemaContent, IndexedCdsType, IndexedColumn, IndexedObject } from './schema-index';

/** The languages of CDS files, whose column types are CDS types (§2.4). */
export const CDS_LANGUAGES: ReadonlySet<string> = new Set(['hdbcds', 'hdbdd']);

/** The most columns SAP HANA allows in a table: a type that stands for more is left alone. */
const MAX_COLUMNS = 64000;

/** A definition whose elements a reference may name: a type, or an entity as its file gives it. */
type Definition = IndexedCdsType | IndexedObject;

/** One column: the type as the element writes it; `sqlType` is `''` when it is not certain. */
interface ResolvedColumn {
  readonly kind: 'column';
  readonly type: string;
  readonly sqlType: string;
}

/** Several columns, or none. */
interface ResolvedStructure extends ColumnList {
  readonly kind: 'structure';
}

interface ColumnList {
  readonly columns: readonly IndexedColumn[];
  readonly complete: boolean;
  /** `false` with the foreign key of an association, whose place in a table is not certain (§3.7). */
  readonly ordered: boolean;
}

type Resolved = ResolvedColumn | ResolvedStructure;

/** `cycle` for a definition that leads to a cycle, and while its columns are worked out: reaching it again is one. */
type Memo = Resolved | 'unknown' | 'cycle';

/** `<namespace>::<name>` -> its parts; `''` without a namespace. */
function splitName(full: string): { namespace: string; name: string } {
  const sep = full.lastIndexOf('::');
  return sep < 0 ? { namespace: '', name: full } : { namespace: full.slice(0, sep), name: full.slice(sep + 2) };
}

/** The proper prefixes of a dotted path, the longest first: `a.b.c` gives `a.b`, `a`. */
function prefixesOf(path: string): string[] {
  const out: string[] = [];
  for (let dot = path.lastIndexOf('.'); dot > 0; dot = path.lastIndexOf('.', dot - 1)) out.push(path.slice(0, dot));
  return out;
}

const isType = (d: Definition): d is IndexedCdsType => !('kind' in d);

function without(c: IndexedColumn): IndexedColumn {
  const { typeRef: _, ...rest } = c;
  return rest;
}

/** `true` when the columns of some object depend on `content`: it has CDS types or entities, or an extension. */
export function contributesCdsTypes(content: FileSchemaContent | undefined): boolean {
  return !!content && ((content.types?.length ?? 0) > 0 || (content.extensions?.length ?? 0) > 0 || content.objects.some((o) => CDS_LANGUAGES.has(o.language)));
}

/** The CDS types and entities of a set of files, and the columns of the objects that use them (§3.6, §3.7). */
export class CdsTypeTable {
  private readonly definitions = new Map<string, Definition[]>();
  /** The types and entities that an extension of another file adds columns to (§3.5). */
  private readonly extended = new Set<Definition>();
  private readonly memo = new Map<Definition, Map<string, Memo>>();
  private readonly expanded = new Map<IndexedObject, IndexedObject>();
  /** What {@link expand} gives -> the object as its file declares it. */
  private readonly declared = new Map<IndexedObject, IndexedObject>();
  /** The definition that is read leads to a cycle of types or associations. */
  private cyclic = false;
  /** The name of a type or entity -> the names of the types and objects with an element that names it. */
  private readonly users = new Map<string, Set<string>>();
  /** The objects of the CDS files, by name. */
  private readonly objects = new Map<string, IndexedObject[]>();

  constructor(contents: Iterable<FileSchemaContent>) {
    const all = [...contents].filter(contributesCdsTypes);
    const put = <T extends { readonly name: string }>(map: Map<string, T[]>, d: T): void => {
      const list = map.get(d.name);
      if (list) list.push(d);
      else map.set(d.name, [d]);
    };
    const uses = (name: string, columns: readonly IndexedColumn[] | undefined): void => {
      for (const { typeRef, association } of columns ?? []) {
        const ref = typeRef?.name ?? association?.target;
        if (ref === undefined) continue;
        const path = splitName(ref).name;
        for (const used of typeRef?.of ? prefixesOf(path) : [path]) {
          const names = this.users.get(used);
          if (names) names.add(name);
          else this.users.set(used, new Set([name]));
        }
      }
    };
    for (const content of all) {
      for (const t of content.types ?? []) {
        put(this.definitions, t);
        uses(t.name, t.derived ? [t.derived] : t.columns);
      }
      for (const o of content.objects) {
        if (!CDS_LANGUAGES.has(o.language)) continue;
        if (o.kind === 'table') put<Definition>(this.definitions, o);
        put(this.objects, o);
        uses(o.name, o.columns);
      }
    }
    for (const content of all) {
      for (const ref of content.extensions ?? []) {
        const { namespace, name } = splitName(ref.name);
        for (const d of this.definitions.get(name) ?? []) if (d.namespace === namespace) this.extended.add(d);
      }
    }
  }

  /**
   * `o` with the columns of the catalog in place of the elements of a user-defined type and the managed associations;
   * `o` itself without any.
   */
  expand(o: IndexedObject): IndexedObject {
    if (!o.columns?.some((c) => c.typeRef || c.association)) return o;
    let out = this.expanded.get(o);
    if (!out) {
      const { columns, complete, ordered } = this.columnsOf(o.columns, o);
      out = { ...o, columns, columnsComplete: o.columnsComplete !== false && complete, ...(ordered ? {} : { columnsOrdered: false as const }) };
      this.expanded.set(o, out);
      this.declared.set(out, o);
    }
    return out;
  }

  /**
   * `true` when the element `path` of the entity `o`, as {@link expand} gives it, is a structure or an association with
   * columns that are not known. Without `path`: when one of the key elements is.
   */
  missesColumns(o: IndexedObject, path?: string): boolean {
    const d = this.declared.get(o) ?? o;
    const paths = path !== undefined ? [path] : (d.columns ?? []).filter((c) => c.key).map((c) => c.name);
    return paths.some((p) => {
      const type = this.elementOf(d, p);
      return type?.kind === 'structure' && !type.complete;
    });
  }

  /**
   * The names of the objects that use one of `names` as a type or a target, also through others, and whose columns
   * differ from those of `before`: the table before `names` changed. `allUsers`: also those whose columns are the same.
   */
  changedSince(before: CdsTypeTable, names: ReadonlySet<string>, allUsers = false): string[] {
    const users = new Set([...before.usersOf(names), ...this.usersOf(names)]);
    return allUsers ? [...users] : [...users].filter((name) => before.columnKey(name) !== this.columnKey(name));
  }

  /** `names` and the names of the types and objects that use one of them, also through others. */
  private usersOf(names: ReadonlySet<string>): Set<string> {
    const out = new Set(names);
    // a set visits the names that are added while it is read
    for (const name of out) for (const user of this.users.get(name) ?? []) out.add(user);
    return out;
  }

  /** The columns of the objects of one name, without what no reader of another file uses. */
  private columnKey(name: string): string {
    const objects = (this.objects.get(name) ?? []).map((o) => this.expand(o));
    return JSON.stringify(objects.map((o) => [o.columns?.map((c) => [c.name, c.type, c.sqlType ?? null]), o.columnsComplete, o.columnsOrdered]));
  }

  /** The columns of the elements `list`, which `at` declares. */
  private columnsOf(list: readonly IndexedColumn[], at: Definition): ColumnList {
    const columns: IndexedColumn[] = [];
    let complete = true;
    let ordered = true;
    for (const c of list) {
      if (c.association) {
        ordered = false;
        const key = this.foreignKey(c.association, at);
        if (!key?.complete) complete = false;
        if (!key) continue;
        if (columns.length + key.columns.length > MAX_COLUMNS) {
          complete = false;
          continue;
        }
        for (const n of key.columns) {
          columns.push({ ...n, name: `${c.name}.${n.name}`, key: c.key, notNull: c.notNull, nameStart: c.nameStart, nameEnd: c.nameEnd });
        }
        continue;
      }
      const type = c.typeRef && this.resolve(c.typeRef, at);
      if (!type || (type.kind === 'structure' && columns.length + type.columns.length > MAX_COLUMNS)) columns.push(without(c));
      else if (type.kind === 'column') columns.push({ ...without(c), sqlType: type.sqlType });
      else {
        if (!type.complete) complete = false;
        if (!type.ordered) ordered = false;
        for (const n of type.columns) {
          columns.push({ ...n, name: `${c.name}.${n.name}`, key: c.key, notNull: c.notNull || n.notNull, nameStart: c.nameStart, nameEnd: c.nameEnd });
        }
      }
    }
    return { columns, complete, ordered };
  }

  /** What `ref`, written in the file of `at`, stands for; `undefined` when that is not certain. */
  private resolve(ref: CdsTypeReference, at: Definition): Resolved | undefined {
    const { namespace, name } = splitName(ref.name);
    const defined = (base: string): Definition[] => (this.definitions.get(base) ?? []).filter((d) => d.namespace === namespace && (ref.of || isType(d)));
    let element = '';
    let found: Definition[] = [];
    if (!ref.of) found = defined(name);
    else {
      for (const base of prefixesOf(name)) {
        found = defined(base);
        element = name.slice(base.length + 1);
        if (found.length > 0) break;
      }
    }
    // the type of an association itself is not known, only that of its columns (§3.7)
    return agree(found, at, (d) => (d.columns?.some((c) => c.name === element && c.association) ? undefined : this.elementOf(d, element)));
  }

  /** The foreign key of the association `ref`, declared in the file of `at`, with the names after the association (§3.7). */
  private foreignKey(ref: CdsAssociationReference, at: Definition): ResolvedStructure | undefined {
    const { namespace, name } = splitName(ref.target);
    const found = (this.definitions.get(name) ?? []).filter((d) => d.namespace === namespace && !isType(d));
    const key = agree(found, at, (d) => (ref.elements ? this.listed(d, ref.elements) : this.elementOf(d, '')));
    return key?.kind === 'structure' ? key : undefined;
  }

  /** The columns of the elements of the entity `d` that an association lists. */
  private listed(d: Definition, elements: NonNullable<CdsAssociationReference['elements']>): ResolvedStructure {
    const columns: IndexedColumn[] = [];
    let complete = true;
    for (const { path, as } of elements) {
      const element = as !== undefined ? this.elementOf(d, path) : undefined;
      const known = d.columns?.find((c) => c.name === path && !c.association);
      if (element?.kind === 'structure') {
        if (!element.complete) complete = false;
        columns.push(...element.columns.map((c) => ({ ...c, name: `${as}.${c.name}` })));
      } else if (as !== undefined && (element || known)) {
        columns.push({ name: as, type: element?.type ?? known!.type, key: false, notNull: false, ...(element ? { sqlType: element.sqlType } : {}) });
      } else complete = false;
    }
    return { kind: 'structure', columns, complete, ordered: true };
  }

  /**
   * The type of the element `path` of `d`. For `''` the type `d` itself, or the key of the entity `d`. Everything that
   * leads to a cycle is unknown.
   */
  private elementOf(d: Definition, path: string): Resolved | undefined {
    let known = this.memo.get(d);
    if (!known) this.memo.set(d, (known = new Map()));
    const hit = known.get(path);
    if (hit === 'cycle') this.cyclic = true;
    if (hit !== undefined) return typeof hit === 'string' ? undefined : hit;
    known.set(path, 'cycle');
    const outside = this.cyclic;
    this.cyclic = false;
    const type = this.read(d, path);
    const out = this.cyclic ? undefined : type;
    if (!this.cyclic) known.set(path, out ?? 'unknown');
    this.cyclic ||= outside;
    return out;
  }

  private read(d: Definition, path: string): Resolved | undefined {
    if (isType(d) && d.derived) {
      const type = this.typeOf(d.derived, d);
      return path === '' ? type : type && step(type, path);
    }
    const list = d.columns ?? [];
    if (path === '' && !isType(d)) {
      // an extension may add a key element
      const key = list.filter((c) => c.key);
      return key.length > 0 ? this.structure(key, d, d.columnsComplete !== false && !this.extended.has(d)) : undefined;
    }
    const complete = d.columnsComplete !== false && !(isType(d) && this.extended.has(d));
    if (path === '') return this.structure(list, d, complete);
    const exact = list.find((c) => c.name === path);
    if (exact) return this.typeOf(exact, d);
    const within = list.filter((c) => c.name.startsWith(`${path}.`));
    if (within.length > 0) {
      const inner = within.map((c) => ({ ...c, key: false, notNull: c.notNull && !c.key, name: c.name.slice(path.length + 1) }));
      return this.structure(inner, d, complete);
    }
    // a step into an element of a structured type, or into the foreign key of an association
    const outer = list.find((c) => (c.typeRef || c.association) && path.startsWith(`${c.name}.`));
    const type = outer && this.typeOf(outer, d);
    return type && step(type, path.slice(outer.name.length + 1));
  }

  private structure(list: readonly IndexedColumn[], at: Definition, complete: boolean): ResolvedStructure {
    const read = this.columnsOf(list, at);
    return { kind: 'structure', ...read, complete: complete && read.complete };
  }

  private typeOf(c: IndexedColumn, at: Definition): Resolved | undefined {
    if (c.sqlType !== undefined) return { kind: 'column', type: c.type, sqlType: c.sqlType };
    if (c.association) return this.foreignKey(c.association, at);
    const type = c.typeRef && this.resolve(c.typeRef, at);
    return type?.kind === 'column' ? { ...type, type: c.type } : type;
  }
}

/**
 * What `read` gives for the definitions `found` of one name, seen from the file of `at`: those of this file come
 * first, then those of its workspace folder, then all. `undefined` when they do not agree.
 */
function agree(found: readonly Definition[], at: Definition, read: (d: Definition) => Resolved | undefined): Resolved | undefined {
  const near = [found.filter((d) => d.file === at.file), found.filter((d) => d.root === at.root), found].find((l) => l.length > 0) ?? [];
  let out: Resolved | undefined;
  for (const d of near) {
    const type = read(d);
    if (!type || (out && !sameType(out, type))) return undefined;
    out ??= type;
  }
  return out;
}

/** The element `path` of a structure whose columns are worked out. */
function step(type: Resolved, path: string): Resolved | undefined {
  if (type.kind !== 'structure') return undefined;
  const exact = type.columns.find((c) => c.name === path);
  if (exact) return exact.sqlType !== undefined ? { kind: 'column', type: exact.type, sqlType: exact.sqlType } : undefined;
  const columns = type.columns.filter((c) => c.name.startsWith(`${path}.`)).map((c) => ({ ...c, name: c.name.slice(path.length + 1) }));
  return columns.length > 0 ? { ...type, columns } : undefined;
}

/** `true` when two definitions of one name give the same columns. */
function sameType(a: Resolved, b: Resolved): boolean {
  const key = (t: Resolved): string =>
    t.kind === 'column' ? JSON.stringify(t.sqlType) : JSON.stringify([t.complete, t.columns.map((c) => [c.name, c.type, c.sqlType ?? null])]);
  return a === b || key(a) === key(b);
}
