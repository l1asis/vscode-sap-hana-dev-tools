/**
 * The columns that elements of a user-defined CDS type stand for `[XSC]` `[XSA]` `[HDI]`
 * (docs/specs/diagnostics/workspace-index.md §3.6). A type may be in another file, so the columns are worked out from
 * the contents of all files, not while one file is read. Pure TypeScript, no VS Code dependency.
 */
import type { CdsTypeReference, FileSchemaContent, IndexedCdsType, IndexedColumn, IndexedObject } from './schema-index';

/** The languages of CDS files, whose column types are CDS types (§2.4). */
export const CDS_LANGUAGES: ReadonlySet<string> = new Set(['hdbcds', 'hdbdd']);

/** The most columns SAP HANA allows in a table: a type that stands for more is left alone. */
const MAX_COLUMNS = 64000;

/** A definition whose elements a reference may name: a type, or an entity as its file gives it. */
type Definition = IndexedCdsType | IndexedObject;

type Resolved =
  /** One column; `sqlType` is `''` when it is not certain. */
  | { readonly kind: 'column'; readonly sqlType: string }
  | { readonly kind: 'structure'; readonly columns: readonly IndexedColumn[]; readonly complete: boolean };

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

/** `true` when the columns of some object depend on `content`: it has CDS types, elements of one, or an extension. */
export function contributesCdsTypes(content: FileSchemaContent | undefined): boolean {
  return !!content && ((content.types?.length ?? 0) > 0 || (content.extensions?.length ?? 0) > 0 || content.objects.some((o) => CDS_LANGUAGES.has(o.language)));
}

/** The CDS types and entities of a set of files, and the columns of the objects that use them (§3.6). */
export class CdsTypeTable {
  private readonly definitions = new Map<string, Definition[]>();
  /** The types that an extension of another file adds columns to (§3.5). */
  private readonly extended = new Set<Definition>();
  private readonly memo = new Map<Definition, Map<string, Memo>>();
  private readonly expanded = new Map<IndexedObject, IndexedObject>();
  /** The definition that is read leads to a cycle of types. */
  private cyclic = false;
  /** The name of a type or entity -> the names of the types and objects with an element that names it. */
  private readonly users = new Map<string, Set<string>>();

  constructor(contents: Iterable<FileSchemaContent>) {
    const all = [...contents].filter(contributesCdsTypes);
    const define = (d: Definition): void => {
      const list = this.definitions.get(d.name);
      if (list) list.push(d);
      else this.definitions.set(d.name, [d]);
    };
    const uses = (name: string, columns: readonly IndexedColumn[] | undefined): void => {
      for (const { typeRef } of columns ?? []) {
        if (!typeRef) continue;
        const path = splitName(typeRef.name).name;
        for (const used of typeRef.of ? prefixesOf(path) : [path]) {
          const names = this.users.get(used);
          if (names) names.add(name);
          else this.users.set(used, new Set([name]));
        }
      }
    };
    for (const content of all) {
      for (const t of content.types ?? []) {
        define(t);
        uses(t.name, t.derived ? [t.derived] : t.columns);
      }
      for (const o of content.objects) {
        if (o.kind === 'table' && CDS_LANGUAGES.has(o.language)) define(o);
        uses(o.name, o.columns);
      }
    }
    for (const content of all) {
      for (const ref of content.extensions ?? []) {
        const { namespace, name } = splitName(ref.name);
        for (const d of this.definitions.get(name) ?? []) if (isType(d) && d.namespace === namespace) this.extended.add(d);
      }
    }
  }

  /** `o` with the columns of the catalog in place of the elements of a user-defined type; `o` itself without any. */
  expand(o: IndexedObject): IndexedObject {
    if (!o.columns?.some((c) => c.typeRef)) return o;
    let out = this.expanded.get(o);
    if (!out) {
      const { columns, complete } = this.columnsOf(o.columns, o);
      out = { ...o, columns, columnsComplete: o.columnsComplete !== false && complete };
      this.expanded.set(o, out);
    }
    return out;
  }

  /** `names` and the names of the types and objects that use one of them as the type of an element, also through others. */
  usersOf(names: ReadonlySet<string>): Set<string> {
    const out = new Set(names);
    // a set visits the names that are added while it is read
    for (const name of out) for (const user of this.users.get(name) ?? []) out.add(user);
    return out;
  }

  /** The columns of the elements `list`, which `at` declares. */
  private columnsOf(list: readonly IndexedColumn[], at: Definition): { columns: readonly IndexedColumn[]; complete: boolean } {
    const columns: IndexedColumn[] = [];
    let complete = true;
    for (const c of list) {
      const type = c.typeRef && this.resolve(c.typeRef, at);
      if (!type || (type.kind === 'structure' && columns.length + type.columns.length > MAX_COLUMNS)) columns.push(without(c));
      else if (type.kind === 'column') columns.push({ ...without(c), sqlType: type.sqlType });
      else {
        if (!type.complete) complete = false;
        for (const n of type.columns) {
          columns.push({ ...n, name: `${c.name}.${n.name}`, key: c.key, notNull: c.notNull || n.notNull, nameStart: c.nameStart, nameEnd: c.nameEnd });
        }
      }
    }
    return { columns, complete };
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
    const near = [found.filter((d) => d.file === at.file), found.filter((d) => d.root === at.root), found].find((l) => l.length > 0) ?? [];
    let out: Resolved | undefined;
    for (const d of near) {
      const type = this.elementOf(d, element);
      if (!type || (out && !sameType(out, type))) return undefined;
      out ??= type;
    }
    return out;
  }

  /** The type of the element `path` of `d`, or of `d` itself for `''`. Everything that leads to a cycle is unknown. */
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
    const complete = d.columnsComplete !== false && !this.extended.has(d);
    if (path === '') return this.structure(list, d, complete);
    const exact = list.find((c) => c.name === path);
    if (exact) return this.typeOf(exact, d);
    const within = list.filter((c) => c.name.startsWith(`${path}.`));
    if (within.length > 0) {
      const inner = within.map((c) => ({ ...c, key: false, notNull: c.notNull && !c.key, name: c.name.slice(path.length + 1) }));
      return this.structure(inner, d, complete);
    }
    // a step into an element of a structured type
    const outer = list.find((c) => c.typeRef && path.startsWith(`${c.name}.`));
    const type = outer && this.typeOf(outer, d);
    return type && step(type, path.slice(outer.name.length + 1));
  }

  private structure(list: readonly IndexedColumn[], at: Definition, complete: boolean): Resolved {
    const read = this.columnsOf(list, at);
    return { kind: 'structure', columns: read.columns, complete: complete && read.complete };
  }

  private typeOf(c: IndexedColumn, at: Definition): Resolved | undefined {
    if (c.sqlType !== undefined) return { kind: 'column', sqlType: c.sqlType };
    return c.typeRef && this.resolve(c.typeRef, at);
  }
}

/** The element `path` of a structure whose columns are worked out. */
function step(type: Resolved, path: string): Resolved | undefined {
  if (type.kind !== 'structure') return undefined;
  const exact = type.columns.find((c) => c.name === path);
  if (exact) return exact.sqlType !== undefined ? { kind: 'column', sqlType: exact.sqlType } : undefined;
  const columns = type.columns.filter((c) => c.name.startsWith(`${path}.`)).map((c) => ({ ...c, name: c.name.slice(path.length + 1) }));
  return columns.length > 0 ? { kind: 'structure', columns, complete: type.complete } : undefined;
}

/** `true` when two definitions of one name give the same columns. */
function sameType(a: Resolved, b: Resolved): boolean {
  const key = (t: Resolved): string =>
    t.kind === 'column' ? JSON.stringify(t.sqlType) : JSON.stringify([t.complete, t.columns.map((c) => [c.name, c.type, c.sqlType ?? null])]);
  return a === b || key(a) === key(b);
}
