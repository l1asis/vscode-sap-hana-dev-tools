/**
 * The Call Hierarchy of database objects `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: the users of an object of the workspace
 * schema index and what it uses, one level at a time. A use is a name that Find All References lists
 * (`object-references.ts`); it belongs to the object whose definition holds it, else to its file. Pure: no `vscode`
 * import. Spec: docs/specs/diagnostics/sql-intellisense.md §14.
 */
import { fullNameOf, SCRIPT_LANGUAGE, type IndexedObject, type ObjectReference, type SchemaIndex } from '../analyzer/schema-index';
import { up } from '../analyzer/schema-tokens';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import { staticStringRunEnd } from '../analyzer/string-literals';
import { isKeyValueArtifact } from '../formatter/detect';
import { SQL_INTELLISENSE_LANGUAGES } from './intellisense-core';
import { keyOf, namesFile, ObjectReferences } from './object-references';
import type { FileSite, ObjectSite, SiteFile, SiteRange } from './object-sites';
import { sqlCodeTokens } from './sql-tokens';
import { containerOf, SYMBOL_KINDS, type WorkspaceSymbolKind } from './workspace-intellisense';

const SQL: ReadonlySet<string> = new Set(SQL_INTELLISENSE_LANGUAGES);

/** An item of the hierarchy (§14.3). */
export type HierarchyNode =
  | { readonly type: 'object'; readonly object: IndexedObject }
  /** A file whose names lie outside every definition. */
  | { readonly type: 'file'; readonly file: string; readonly path: string; readonly languageId: string }
  /** A name that matches no object of the index, at its first use in `file`. */
  | { readonly type: 'name'; readonly ref: ObjectReference; readonly file: string; readonly at: SiteRange }
  /** The statements of a caller that build dynamic SQL, at the first one in `file`. */
  | { readonly type: 'dynamic'; readonly file: string; readonly at: SiteRange };

/** A level of the hierarchy: an item and the uses, in the file of the caller. */
export interface HierarchyCall {
  readonly node: HierarchyNode;
  readonly ranges: readonly SiteRange[];
}

export type HierarchyKind = WorkspaceSymbolKind | 'file' | 'object' | 'string';

/** What the Call Hierarchy view shows of an item, and where it opens. */
export interface HierarchyItem {
  readonly name: string;
  readonly detail: string;
  readonly kind: HierarchyKind;
  readonly file: string;
  readonly start: number;
  readonly end: number;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

export const DYNAMIC_SQL = { name: 'dynamic SQL', detail: 'built at run time: objects not known' } as const;

const covers = (r: SiteRange, offset: number): boolean => offset >= r.start && offset <= r.end;
const refKey = (ref: ObjectReference): string => JSON.stringify([ref.schema ?? null, ref.name]);
const refText = (ref: ObjectReference): string => `${ref.schema !== undefined ? `${ref.schema}.` : ''}${ref.name}`;

/** What keeps an item apart from the others of a level. */
function nodeKey(node: HierarchyNode): string {
  switch (node.type) {
    case 'object':
      return `o${keyOf(node.object)}`;
    case 'file':
      return `f${node.file}`;
    case 'name':
      return `n${refKey(node.ref)}`;
    case 'dynamic':
      return `d${node.file}`;
  }
}

/** A use of a name or of a file (`entry`), and the object it belongs to; none for the file (§14.2). */
type Use = ({ readonly site: ObjectSite; readonly entry?: undefined } | { readonly entry: FileSite; readonly site?: undefined }) & {
  readonly at: SiteRange;
  readonly owner: IndexedObject | undefined;
};

/** Gathers the calls of a level by item, in the order of their first range. */
class Calls {
  private readonly calls = new Map<string, { node: HierarchyNode; ranges: SiteRange[] }>();

  add(node: HierarchyNode, range: SiteRange): void {
    const key = nodeKey(node);
    const call = this.calls.get(key);
    if (!call) this.calls.set(key, { node, ranges: [{ start: range.start, end: range.end }] });
    else if (!call.ranges.some((r) => r.start === range.start)) call.ranges.push({ start: range.start, end: range.end });
  }

  list(): HierarchyCall[] {
    const calls = [...this.calls.values()];
    for (const c of calls) c.ranges.sort((a, b) => a.start - b.start);
    return calls.sort((a, b) => a.ranges[0].start - b.ranges[0].start);
  }
}

export class ObjectHierarchy {
  readonly references: ObjectReferences;

  constructor(private readonly index: SchemaIndex) {
    this.references = new ObjectReferences(index);
  }

  // ---- owners (§14.2) ------------------------------------------------------------------------------------------------

  /** The object whose definition holds `offset` of `file`, by §14.2 rules 1 and 2; `undefined` for the file. */
  private ownerAt(file: SiteFile, offset: number): IndexedObject | undefined {
    const { objects } = this.references.sitesOf(file).content;
    let best: IndexedObject | undefined;
    for (const o of objects) {
      if (o.start <= offset && offset < Math.max(o.end, o.nameEnd) && (!best || o.end - o.start < best.end - best.start)) best = o;
    }
    if (best) return best;
    return file.languageId !== SCRIPT_LANGUAGE && objects.length === 1 ? objects[0] : undefined;
  }

  /**
   * The uses of `file`, with their owners: not the name of a definition (`LIBRARY <name>`), and not a call of a member
   * by another member of its library.
   */
  private usesOf(file: SiteFile): Use[] {
    const { sites, definitions, files } = this.references.sitesOf(file);
    const defined = new Set(definitions.flatMap((d) => (d.written ? [d.written.start] : [])));
    const out: Use[] = [];
    for (const site of sites) {
      if (site.doubt === 'position' || site.using || defined.has(site.written.start)) continue;
      const owner = this.ownerAt(file, site.written.start);
      const { ref } = site;
      if (owner?.kind === 'library' && ref.schema === undefined && site.member === undefined && owner.members?.some((m) => m.name === ref.name)) continue;
      out.push({ site, at: site.written, owner });
    }
    for (const entry of files) out.push({ entry, at: entry.written, owner: this.ownerAt(file, entry.written.start) });
    return out;
  }

  /** The nodes of `use` in `file`: the objects it matches, or the name. `[]` for an unknown name in a string or file. */
  private nodesOfUse({ site, entry }: Use, file: SiteFile): HierarchyNode[] {
    if (entry) return this.references.objectsOfFile(entry).map((object) => ({ type: 'object', object }));
    const objects = this.references.objectsOf(site.ref, file.file);
    if (objects.length > 0) return objects.map((object) => ({ type: 'object', object }));
    return site.doubt === 'dynamic' ? [] : [{ type: 'name', ref: site.ref, file: file.file, at: { start: site.written.start, end: site.written.end } }];
  }

  // ---- the start (§14.4) ---------------------------------------------------------------------------------------------

  /** The items at `offset` of `file`: the object name under the cursor, else the definition around it. */
  nodesAt(file: SiteFile, offset: number): HierarchyNode[] {
    const target = this.references.targetAt(file, offset);
    // a column is no item: the definition around it is (§14.4)
    if (target && !('error' in target) && target.type !== 'column') {
      return target.type === 'object' ? target.objects.map((object) => ({ type: 'object', object })) : [{ type: 'object', object: target.object }];
    }
    const use = this.usesOf(file).find(({ at }) => covers(at, offset));
    if (use) return this.nodesOfUse(use, file);
    const owner = this.ownerAt(file, offset);
    // rule 2 makes the one object of a file the owner of every name; the cursor counts only inside its definition
    return owner && owner.start <= offset && offset <= Math.max(owner.end, owner.nameEnd) ? [{ type: 'object', object: owner }] : [];
  }

  // ---- what the view shows (§14.3) -----------------------------------------------------------------------------------

  itemOf(node: HierarchyNode): HierarchyItem {
    switch (node.type) {
      case 'object': {
        const o = node.object;
        return {
          name: `${o.schema ? `${o.schema}.` : ''}${fullNameOf(o, this.index.namespaceOf(o))}`,
          detail: `${containerOf(o)} · ${o.path}`,
          kind: SYMBOL_KINDS[o.kind],
          file: o.file,
          start: o.start,
          end: Math.max(o.end, o.nameEnd),
          selectionStart: o.nameStart,
          selectionEnd: o.nameEnd,
        };
      }
      case 'file':
        return { name: node.path.slice(node.path.lastIndexOf('/') + 1), detail: node.path, kind: 'file', file: node.file, start: 0, end: 0, selectionStart: 0, selectionEnd: 0 };
      case 'name': {
        const { at } = node;
        const detail = this.index.systemView(node.ref) ? 'system view' : 'not in the workspace';
        return { name: refText(node.ref), detail, kind: 'object', file: node.file, start: at.start, end: at.end, selectionStart: at.start, selectionEnd: at.end };
      }
      case 'dynamic': {
        const { at } = node;
        return { ...DYNAMIC_SQL, kind: 'string', file: node.file, start: at.start, end: at.end, selectionStart: at.start, selectionEnd: at.end };
      }
    }
  }

  // ---- the files to read ---------------------------------------------------------------------------------------------

  /** The names of which a file mentions one when it uses `node`; `[]` when nothing uses it. */
  namesOf(node: HierarchyNode): string[] {
    if (node.type === 'object') return this.references.objectNames([node.object]);
    if (node.type !== 'name') return [];
    const { name } = node.ref;
    return [name.slice(Math.max(name.lastIndexOf('::') + 2, name.lastIndexOf('/') + 1))];
  }

  // ---- calls (§14.4) -------------------------------------------------------------------------------------------------

  /** What `node` uses; `file` is the file of the node. */
  outgoing(node: HierarchyNode, file: SiteFile): HierarchyCall[] {
    if (node.type === 'name' || node.type === 'dynamic') return [];
    const key = node.type === 'object' ? keyOf(node.object) : undefined;
    // the object as the file is now
    const self = key !== undefined ? this.references.sitesOf(file).content.objects.find((o) => keyOf(o) === key) : undefined;
    if (key !== undefined && !self) return [];
    const owns = (owner: IndexedObject | undefined): boolean => (key === undefined ? owner === undefined : owner !== undefined && keyOf(owner) === key);
    const calls = new Calls();
    const configured = self && this.configuredTarget(self);
    if (self && configured) {
      const at = { start: self.nameStart, end: self.nameEnd };
      const objects = configured.local ? this.index.lookup(configured.ref) : [];
      if (objects.length === 0) calls.add({ type: 'name', ref: configured.ref, file: file.file, at }, at);
      for (const object of objects) calls.add({ type: 'object', object }, at);
    } else {
      for (const use of this.usesOf(file)) {
        if (owns(use.owner)) for (const n of this.nodesOfUse(use, file)) calls.add(n, use.at);
      }
    }
    const built = this.builtStatements(file).filter((r) => owns(this.ownerAt(file, r.start)));
    for (const r of built) calls.add({ type: 'dynamic', file: file.file, at: built[0] }, r);
    return calls.list();
  }

  /** The users of `node` in `files`, by file. */
  incoming(node: HierarchyNode, files: readonly SiteFile[]): HierarchyCall[] {
    let uses: (use: Use, file: SiteFile) => boolean;
    if (node.type === 'object') {
      const { object } = node;
      const keys = new Set([keyOf(object)]);
      if (!this.index.objectsOf(object.file).some((o) => keys.has(keyOf(o)))) return [];
      uses = ({ site, entry }, file) => (entry ? namesFile(entry, object.path) : this.references.verdict(site.ref, file.file, keys) !== undefined);
    } else if (node.type === 'name') {
      const key = refKey(node.ref);
      uses = ({ site }, file) => !!site && site.doubt !== 'dynamic' && refKey(site.ref) === key && this.references.objectsOf(site.ref, file.file).length === 0;
    } else return [];
    const out: HierarchyCall[] = [];
    for (const file of files) {
      const calls = new Calls();
      for (const use of this.usesOf(file)) {
        if (uses(use, file)) calls.add(use.owner ? { type: 'object', object: use.owner } : { type: 'file', file: file.file, path: file.path, languageId: file.languageId }, use.at);
      }
      out.push(...calls.list());
    }
    return out;
  }

  /** The target that a configuration gives the synonym `o` instead of its own (`workspace-index.md` §2.6). */
  private configuredTarget(o: IndexedObject): { readonly ref: ObjectReference; readonly local: boolean } | undefined {
    const target = o.kind === 'synonym' ? this.index.synonymTarget(o) : undefined;
    if (!target || target === o.target) return undefined;
    const local = this.index.localTarget(o);
    return local ? { ref: local, local: true } : { ref: { ...(target.schema !== undefined ? { schema: target.schema } : {}), name: target.object }, local: false };
  }

  /** The keywords of the `EXEC` and `EXECUTE IMMEDIATE` statements of `file` whose argument is not a string literal alone. */
  private builtStatements(file: SiteFile): SiteRange[] {
    if (!SQL.has(file.languageId) || !/\bEXEC/i.test(file.text) || isKeyValueArtifact(file.text)) return [];
    const code = sqlCodeTokens(sqlScriptSymbolsOf(file.text));
    const out: SiteRange[] = [];
    for (let k = 0; k < code.length; k++) {
      const w = up(code[k]);
      const immediate = w === 'EXECUTE' && up(code[k + 1]) === 'IMMEDIATE';
      if (!immediate && (w !== 'EXEC' || !code[k + 1] || code[k + 1].text === ';')) continue;
      const arg = immediate ? k + 2 : k + 1;
      const end = staticStringRunEnd(code, arg);
      if (end === arg || code[end]?.text === '||') out.push({ start: code[k].start, end: code[arg - 1].end });
    }
    return out;
  }
}
