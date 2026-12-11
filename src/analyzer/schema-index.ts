/**
 * The workspace schema index: database objects that the files of the workspace define, with their columns and
 * parameters, and the name lookup that resolves references and synonyms (docs/specs/diagnostics/workspace-index.md
 * §1, §3). Pure TypeScript, no VS Code dependency.
 */

export type IndexedObjectKind = 'table' | 'view' | 'tableType' | 'procedure' | 'function' | 'library' | 'synonym';

export interface IndexedColumn {
  /** Normalized name (§3.1). */
  readonly name: string;
  /** The declared type as written, white space collapsed; `''` when unknown. */
  readonly type: string;
  readonly key: boolean;
  readonly notNull: boolean;
  /** The name in the file; absent when the column comes from a string. */
  readonly nameStart?: number;
  readonly nameEnd?: number;
}

export type ParameterMode = 'IN' | 'OUT' | 'INOUT';

export interface IndexedParameter {
  readonly name: string;
  readonly mode: ParameterMode;
  readonly type: string;
  readonly hasDefault: boolean;
  readonly nameStart: number;
  readonly nameEnd: number;
}

export interface IndexedMember {
  readonly kind: 'procedure' | 'function';
  readonly name: string;
  readonly access: 'PUBLIC' | 'PRIVATE' | null;
  readonly parameters: readonly IndexedParameter[];
  readonly returns?: string;
  /** The table type a table function names after `RETURNS` (`RETURNS "S"."p::tt"`). */
  readonly returnTableType?: ObjectReference;
  readonly start: number;
  readonly end: number;
  readonly nameStart: number;
  readonly nameEnd: number;
}

export interface SynonymTarget {
  readonly object: string;
  readonly schema?: string;
  readonly database?: string;
  readonly logicalSchema?: string;
}

export interface IndexedObject {
  readonly kind: IndexedObjectKind;
  /** Before the last `::`; `''` without `::`; `null` when the file does not write the name (§2.5). */
  readonly namespace: string | null;
  /** After the last `::`, normalized. */
  readonly name: string;
  readonly schema: string | null;
  readonly columns?: readonly IndexedColumn[];
  /** `false` when the column list misses columns (`*`, an unnamed select item). */
  readonly columnsComplete?: boolean;
  readonly parameters?: readonly IndexedParameter[];
  /** A scalar function's return type as written; `TABLE` for a table function. */
  readonly returns?: string;
  /** The table type a table function names after `RETURNS` (`RETURNS "S"."p::tt"`); its columns are the function's. */
  readonly returnTableType?: ObjectReference;
  readonly members?: readonly IndexedMember[];
  readonly target?: SynonymTarget;
  /** The file's URI (or another key that identifies it). */
  readonly file: string;
  /** The workspace folder's URI; `''` outside the workspace. */
  readonly root: string;
  /** Relative to the workspace folder, `/` separated; the file name alone outside the workspace. */
  readonly path: string;
  readonly language: string;
  readonly start: number;
  readonly end: number;
  readonly nameStart: number;
  readonly nameEnd: number;
}

/** A `.hdbsynonymconfig` entry: the target it configures for the synonym of `fullName`. */
export interface SynonymConfiguration {
  readonly fullName: string;
  readonly target: SynonymTarget;
  readonly file: string;
}

/** What a file contributes to the index. */
export interface FileSchemaContent {
  readonly objects: readonly IndexedObject[];
  readonly configurations?: readonly SynonymConfiguration[];
  /** A namespace the file declares for its own folder (§3.2 package of a file). */
  readonly declaredNamespace?: string;
}

/** A reference as written in the source: the name parts after normalization. */
export interface ObjectReference {
  readonly schema?: string;
  /** The last part: `<namespace>::<name>` or `<name>`. */
  readonly name: string;
}

// ---- names (§3.1) ------------------------------------------------------------------------------------------------

/** A part as written (`"a""b"` or `orders`) -> normalized (`a"b`, `ORDERS`). */
export function normalizeNamePart(written: string): string {
  if (written.length >= 2 && written.startsWith('"') && written.endsWith('"')) return written.slice(1, -1).replace(/""/g, '"');
  return written.toUpperCase();
}

const PLAIN = /^[A-Z_][A-Z0-9_#$]*$/;

/** A normalized part written back as a reference part: bare when it is an upper-case identifier, else quoted. */
export function quoteNamePart(name: string): string {
  return PLAIN.test(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

/** `<namespace>::<name>` split at the last `::`; `namespace` is `''` without `::`. */
export function splitFullName(full: string): { namespace: string; name: string } {
  const sep = full.lastIndexOf('::');
  return sep < 0 ? { namespace: '', name: full } : { namespace: full.slice(0, sep), name: full.slice(sep + 2) };
}

/** The folders of `path` (without the file name). */
function foldersOf(path: string): string[] {
  const parts = path.split('/').filter(Boolean);
  parts.pop();
  return parts;
}

/** The base name of `path` without its last extension. */
export function baseNameOf(path: string): string {
  const file = path.split('/').pop() ?? '';
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.slice(0, dot) : file;
}

/** `true` when the dotted `namespace` names the last folders of `folders`. */
function namespaceEndsFolders(namespace: string, folders: readonly string[]): boolean {
  if (!namespace) return false;
  const parts = namespace.split('.');
  if (parts.length > folders.length) return false;
  const tail = folders.slice(folders.length - parts.length);
  return parts.every((p, i) => p === tail[i]);
}

// ---- the store (§1.2) --------------------------------------------------------------------------------------------

interface FileEntry {
  readonly content: FileSchemaContent;
  readonly order: number;
}

export class SchemaIndex {
  private readonly files = new Map<string, FileEntry>();
  private counter = 0;
  private cache: {
    objects: IndexedObject[];
    byName: Map<string, IndexedObject[]>;
    configs: Map<string, SynonymTarget>;
    roots: Map<string, number>;
  } | null = null;

  /** Replaces what `file` contributes. */
  set(file: string, content: FileSchemaContent): void {
    const prev = this.files.get(file);
    this.files.set(file, { content, order: prev?.order ?? this.counter++ });
    this.cache = null;
  }

  delete(file: string): boolean {
    const had = this.files.delete(file);
    if (had) this.cache = null;
    return had;
  }

  /** Removes every file whose key starts with `prefix` followed by `/` (or equals it). */
  deleteUnder(prefix: string): void {
    const base = prefix.endsWith('/') ? prefix : `${prefix}/`;
    for (const key of [...this.files.keys()]) if (key === prefix || key.startsWith(base)) this.delete(key);
  }

  clear(): void {
    this.files.clear();
    this.cache = null;
  }

  has(file: string): boolean {
    return this.files.has(file);
  }

  get size(): number {
    return this.files.size;
  }

  /** The objects of one file. */
  objectsOf(file: string): readonly IndexedObject[] {
    return this.files.get(file)?.content.objects ?? [];
  }

  private build(): NonNullable<SchemaIndex['cache']> {
    if (this.cache) return this.cache;
    const entries = [...this.files.values()].sort((a, b) => a.order - b.order);
    const objects: IndexedObject[] = [];
    const byName = new Map<string, IndexedObject[]>();
    const configs = new Map<string, SynonymTarget>();
    const roots = new Map<string, number>();
    for (const e of entries) {
      for (const o of e.content.objects) {
        objects.push(o);
        const list = byName.get(o.name);
        if (list) list.push(o);
        else byName.set(o.name, [o]);
      }
      for (const c of e.content.configurations ?? []) if (!configs.has(c.fullName)) configs.set(c.fullName, c.target);
      const ns = e.content.declaredNamespace;
      const first = e.content.objects[0];
      if (ns && first) {
        const folders = foldersOf(first.path);
        const key = first.root;
        if (!roots.has(key) && namespaceEndsFolders(ns, folders)) roots.set(key, folders.length - ns.split('.').length);
      }
    }
    this.cache = { objects, byName, configs, roots };
    return this.cache;
  }

  /** Every object, in file order. */
  objects(): readonly IndexedObject[] {
    return this.build().objects;
  }

  /** The schemas that objects name, upper-case order of first appearance. */
  schemas(): string[] {
    const out = new Set<string>();
    for (const o of this.objects()) if (o.schema) out.add(o.schema);
    return [...out];
  }

  /** The target of a synonym: the configuration for its name wins over the declared target (§2.6). */
  synonymTarget(o: IndexedObject): SynonymTarget | undefined {
    if (o.kind !== 'synonym') return undefined;
    return this.build().configs.get(fullNameOf(o)) ?? o.target;
  }

  /** The namespace an object is created with: the written one, or the package of its folder (§3.2). */
  namespaceOf(o: IndexedObject): string {
    if (o.namespace !== null) return o.namespace;
    const folders = foldersOf(o.path);
    const drop = this.build().roots.get(o.root) ?? 0;
    return folders.slice(Math.min(drop, folders.length)).join('.');
  }

  /** Every object a reference matches (§3.2), in file order. */
  lookup(ref: ObjectReference): IndexedObject[] {
    const { namespace, name } = splitFullName(ref.name);
    const candidates = this.build().byName.get(name);
    if (!candidates) return [];
    return candidates.filter((o) => {
      if (ref.schema !== undefined && o.schema !== ref.schema) return false;
      if (o.namespace !== null) return o.namespace === namespace;
      return namespaceEndsFolders(namespace, foldersOf(o.path));
    });
  }

  /**
   * The object a reference stands for after synonyms (§3.3): the first match, followed through resolvable synonyms.
   * `via` lists the synonyms passed.
   */
  resolve(ref: ObjectReference): { object: IndexedObject; via: IndexedObject[] } | undefined {
    const first = this.lookup(ref)[0];
    if (!first) return undefined;
    const via: IndexedObject[] = [];
    let current = first;
    while (current.kind === 'synonym' && via.length < 4) {
      const target = this.synonymTarget(current);
      if (!target || target.database !== undefined || target.logicalSchema !== undefined) break;
      const next = this.lookup({ schema: target.schema, name: target.object })[0];
      if (!next || next === current || via.includes(next)) break;
      via.push(current);
      current = next;
    }
    return { object: current, via };
  }
}

/** `<namespace>::<name>` as the catalog writes it, `<name>` without a namespace (normalized, unquoted). */
export function fullNameOf(o: IndexedObject, namespace: string | null = o.namespace): string {
  return namespace ? `${namespace}::${o.name}` : o.name;
}

/** The text a reference to `o` is written with (§6.2 reference text). */
export function referenceText(index: SchemaIndex, o: IndexedObject): string {
  return quoteNamePart(fullNameOf(o, index.namespaceOf(o)));
}
