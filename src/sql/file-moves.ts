/**
 * The reference edits of files that are renamed or moved `[XSC]` `[XSA]`: a Classic object takes its name from its file
 * and its package from its folder, and entries of Classic roles and OData services name files. Pure: no `vscode` import.
 * Spec: docs/specs/diagnostics/sql-intellisense.md §8.10 (files renamed or moved in VS Code).
 */
import {
  baseNameOf,
  folderIsPackage,
  foldersOf,
  fullNameOf,
  splitFullName,
  type IndexedObject,
  type ObjectReference,
  type SchemaIndex,
} from '../analyzer/schema-index';
import { isScript, keyOf, LABELS, namesFile, OBJECT_MESSAGES, type ObjectReferences, type RenameEdit } from './object-references';
import type { FileEntryName, SiteDoubt, SiteEdit, SiteFile, WrittenName } from './object-sites';

/** A place of a file: its key, workspace folder and path, as in the index. */
export interface FilePlace {
  readonly file: string;
  readonly root: string;
  readonly path: string;
}

/** A file that gets another name or folder. */
export interface FileMove extends FilePlace {
  readonly to: FilePlace;
}

/** An object whose references keep the old name, and why. */
export interface KeptReference {
  /** The name as a reference writes it. */
  readonly name: string;
  readonly reason: string;
}

export interface FileMoveEdits {
  readonly edits: readonly RenameEdit[];
  readonly kept: readonly KeptReference[];
}

export const FILE_MOVE_MESSAGES = {
  noPackage: (path: string): string => `The folder of ${path} is not a package.`,
  kept: (kept: readonly KeptReference[]): string => {
    const names = kept.slice(0, 3).map((k) => `'${k.name}'`).join(', ') + (kept.length > 3 ? ` and ${kept.length - 3} more` : '');
    return `References to ${names} keep the old name${kept.length > 1 ? 's' : ''}. ${kept[0].reason}`;
  },
} as const;

/** The suffixes of the Classic files that name their object (workspace-index.md §2.5). */
const NAMING_SUFFIXES: ReadonlySet<string> = new Set(['.hdbtable', '.hdbstructure', '.hdbview', '.hdbsequence']);
const CALCULATION_VIEWS: ReadonlySet<string> = new Set(['calculationview', 'hdbcalculationview']);

/** The suffix of the file at `path` with its dot; `''` without one. */
export const suffixOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1 + baseNameOf(path).length);
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1);

/** Whether `o` has its name from its file alone, and a rename changes its references: no calculation view (§8.10). */
const isNamedByFile = (o: IndexedObject): boolean => o.namespace === null && !isScript(o) && !CALCULATION_VIEWS.has(o.language);

/** The names of a moved file as a reference writes them; `sure`: the package is certain. */
interface NewPlace extends FileEntryName {
  readonly sure: boolean;
}

type Placed = NewPlace | { readonly error: string };

/** An object that a moved file names. */
interface MovedObject {
  readonly object: IndexedObject;
  readonly move: FileMove;
  /** Why its references keep the old name, whatever package they write. */
  readonly refusal?: string;
}

/** The files and the names of which one mentions one when it may refer to a moved file, and whether objects are named, too. */
export interface MoveSearch {
  readonly names: readonly string[];
  readonly objects: boolean;
}

export class FileMoves {
  private readonly objects: ReadonlyMap<string, MovedObject>;
  private readonly keys: ReadonlySet<string>;
  /** The moves by the name of the file. */
  private readonly byName = new Map<string, FileMove[]>();
  /** The paths of the indexed files that stay where they are, by the name of the file. */
  private staying: Map<string, string[]> | undefined;

  constructor(
    private readonly index: SchemaIndex,
    private readonly references: ObjectReferences,
    private readonly moves: readonly FileMove[]
  ) {
    const moved: MovedObject[] = [];
    for (const move of moves) {
      const name = move.path.slice(folderOf(move.path).length);
      this.byName.set(name, [...(this.byName.get(name) ?? []), move]);
      const suffix = suffixOf(move.to.path);
      if (suffix !== suffixOf(move.path) && !NAMING_SUFFIXES.has(suffix.toLowerCase())) continue;
      for (const object of index.objectsOf(move.file)) if (isNamedByFile(object)) moved.push({ object, move });
    }
    this.objects = this.withRefusals(moved);
    this.keys = new Set(this.objects.keys());
  }

  /** What a file mentions that refers to one of the moved files (§8.10, which files are read). */
  get search(): MoveSearch {
    const bases = new Set(this.moves.map((m) => baseNameOf(m.path)));
    const folders = new Set(this.moves.flatMap((m) => foldersOf(m.path).slice(-1)));
    return { names: [...(folders.size < bases.size ? folders : bases)], objects: this.objects.size > 0 };
  }

  // ---- the new names -------------------------------------------------------------------------------------------------

  /** The objects by their key, with those whose new name is no name or another object's marked. */
  private withRefusals(moved: readonly MovedObject[]): Map<string, MovedObject> {
    const { index } = this;
    /** The whole name of the object after the move, with its schema. */
    const nameAfter = ({ object, move }: MovedObject): string =>
      JSON.stringify([object.schema, index.packageOfFolder(move.to.root, foldersOf(move.to.path)), baseNameOf(move.to.path)]);
    const nameBefore = ({ object }: MovedObject): string => JSON.stringify([object.schema, index.namespaceOf(object), object.name]);
    const after = new Map<string, MovedObject[]>();
    for (const m of moved) {
      const name = nameAfter(m);
      const list = after.get(name);
      if (list) list.push(m);
      else after.set(name, [m]);
    }
    const files = new Set(this.moves.map((m) => m.file));
    const refusal = (m: MovedObject): string | undefined => {
      const { object, move } = m;
      const base = baseNameOf(move.to.path);
      if (base.includes('::')) return OBJECT_MESSAGES.contains(base, '::');
      const full = `${index.packageOfFolder(move.to.root, foldersOf(move.to.path))}::${base}`;
      // a file at the new place is replaced
      const taken = index.matches({ name: full }).find((o) => !files.has(o.file) && o.file !== move.to.file && o.schema === object.schema && !isScript(o));
      if (taken) return OBJECT_MESSAGES.exists(base, taken.path);
      const other = after.get(nameAfter(m))!.find((o) => nameBefore(o) !== nameBefore(m));
      return other && OBJECT_MESSAGES.exists(base, other.move.to.path);
    };
    return new Map(
      moved.map((m) => {
        const reason = refusal(m);
        return [keyOf(m.object), { ...m, ...(reason !== undefined ? { refusal: reason } : {}) }];
      })
    );
  }

  /** The new place of the file of `move` for a reference that writes its package as `written` (§8.10 new package). */
  private placeOf(written: string, move: FileMove): Placed {
    const to = foldersOf(move.to.path);
    const above = foldersOf(move.path).slice(0, -written.split('.').length);
    const below = move.root === move.to.root && to.length > above.length && above.every((folder, i) => folder === to[i]);
    const sure = below || folderIsPackage(written, move.to.path);
    const name = below ? to.slice(above.length).join('.') : sure ? written : this.index.packageOfFolder(move.to.root, to);
    // a folder with a `.` in its name reads as two
    if (!folderIsPackage(name, move.to.path)) return { error: FILE_MOVE_MESSAGES.noPackage(move.to.path) };
    return { package: name, base: baseNameOf(move.to.path), suffix: suffixOf(move.to.path), sure };
  }

  // ---- the edits -----------------------------------------------------------------------------------------------------

  /** The edits of the references in `files` to the moved files, and the objects whose references keep the old name. */
  edits(files: readonly SiteFile[]): FileMoveEdits {
    const edits: RenameEdit[] = [];
    const kept = new Map<string, string>();
    for (const file of files) {
      const found = new Map<number, RenameEdit>();
      const add = (changes: readonly SiteEdit[], confirmation: string | undefined): void => {
        for (const change of changes) {
          if (!found.has(change.start)) found.set(change.start, { file: file.file, ...change, ...(confirmation !== undefined ? { confirmation } : {}) });
        }
      };
      this.objectEdits(file, add, kept);
      this.entryEdits(file, add, kept);
      edits.push(...[...found.values()].sort((a, b) => a.start - b.start));
    }
    return { edits, kept: [...kept].map(([name, reason]) => ({ name, reason })) };
  }

  /** The names of moved objects in `file`. */
  private objectEdits(file: SiteFile, add: (changes: readonly SiteEdit[], confirmation: string | undefined) => void, kept: Map<string, string>): void {
    if (this.objects.size === 0) return;
    const { definitions, sites } = this.references.sitesOf(file);
    const change = (ref: ObjectReference, written: WrittenName, namespace: WrittenName | undefined, doubt: SiteDoubt | undefined, copyOnly: boolean): void => {
      const matches = this.index.matches(ref).filter((o) => this.keys.has(keyOf(o)));
      if (matches.length === 0) return;
      const verdict = this.references.verdict(ref, file.file, this.keys);
      if (!verdict || (copyOnly && verdict !== 'copy')) return;
      const old = splitFullName(ref.name);
      const own = matches.filter((o) => o.file === file.file);
      const places = (own.length > 0 ? own : matches).map((o): Placed => {
        const { move, refusal } = this.objects.get(keyOf(o))!;
        const place = this.placeOf(old.namespace, move);
        const changes = 'error' in place || place.package !== old.namespace || place.base !== old.name;
        return refusal !== undefined && changes ? { error: refusal } : place;
      });
      const { place, several } = chosen(places);
      if ('error' in place) {
        kept.set(ref.name, place.error);
        return;
      }
      const changes = nameEdits(old, written, namespace, place);
      add(changes, this.references.label({ ...(doubt ? { doubt } : {}) }, several ? 'several' : verdict, old.name) ?? (place.sure ? undefined : LABELS.package));
    };
    // the copy of a moved object that a script creates (§8.10 matching)
    for (const { object, written } of definitions) {
      if (written && isScript(object)) change({ name: fullNameOf(object), ...(object.schema !== null ? { schema: object.schema } : {}) }, written, undefined, undefined, true);
    }
    for (const s of sites) if (!s.alias) change(s.ref, s.written, s.namespace, s.doubt, false);
  }

  /** The entries of `file` that name a moved file. */
  private entryEdits(file: SiteFile, add: (changes: readonly SiteEdit[], confirmation: string | undefined) => void, kept: Map<string, string>): void {
    for (const entry of this.references.sitesOf(file).files) {
      const name = `${entry.base}${entry.suffix}`;
      const moves = this.byName.get(name)?.filter((m) => namesFile(entry, m.path)) ?? [];
      if (moves.length === 0) continue;
      const { place, several } = chosen(moves.map((m) => this.placeOf(entry.package, m)));
      if ('error' in place) {
        kept.set(`${entry.package}/${name}`, place.error);
        continue;
      }
      if (place.package === entry.package && place.base === entry.base && place.suffix === entry.suffix) continue;
      const stays = this.stayingFiles().get(name)?.some((path) => namesFile(entry, path)) === true;
      add([entry.edit(place)], several || stays ? LABELS.several : place.sure ? undefined : LABELS.package);
    }
  }

  private stayingFiles(): Map<string, string[]> {
    if (this.staying) return this.staying;
    const moved = new Set(this.moves.map((m) => m.file));
    const out = new Map<string, string[]>();
    for (const { file, path } of this.index.objects()) {
      if (moved.has(file)) continue;
      const name = path.slice(folderOf(path).length);
      const list = out.get(name);
      if (list) list.push(path);
      else out.set(name, [path]);
    }
    return (this.staying = out);
  }
}

/**
 * Whether `after` is `before` with one or more of `edits` made and nothing else changed: the Refactor Preview may leave
 * some of them out. Line ends count alike.
 */
export function hasSomeOf(before: string, edits: readonly SiteEdit[], after: string): boolean {
  const plain = (s: string): string => s.replace(/\r\n?/g, '\n');
  const text = plain(after);
  // the offsets of `text` that the edits so far can lead to, and whether one of them is made on the way
  let at = new Map<number, boolean>([[0, false]]);
  const step = (options: readonly (readonly [string, boolean])[]): void => {
    const next = new Map<number, boolean>();
    for (const [offset, made] of at) {
      for (const [s, makes] of options) if (text.startsWith(s, offset)) next.set(offset + s.length, made || makes || next.get(offset + s.length) === true);
    }
    at = next;
  };
  let last = 0;
  for (const { start, end, newText } of [...edits].sort((a, b) => a.start - b.start)) {
    step([[plain(before.slice(last, start)), false]]);
    step([[plain(before.slice(start, end)), false], [plain(newText), true]]);
    last = end;
  }
  step([[plain(before.slice(last)), false]]);
  return at.get(text.length) === true;
}

/** The place that a reference to one of several files gets: the first one. `several`: the others differ. */
function chosen(places: readonly Placed[]): { readonly place: Placed; readonly several: boolean } {
  const place = places.find((p) => !('error' in p)) ?? places[0];
  const same = (p: Placed): boolean => !('error' in p) && !('error' in place) && p.package === place.package && p.base === place.base;
  return { place, several: places.length > 1 && !places.every(same) };
}

/** The edits that make the reference `old`, written at `written` and `namespace`, the name of `place`. */
function nameEdits(
  old: { readonly namespace: string; readonly name: string },
  written: WrittenName,
  namespace: WrittenName | undefined,
  place: NewPlace
): SiteEdit[] {
  const named = place.base !== old.name;
  const packaged = place.package !== old.namespace;
  if (!packaged) return named ? [written.edit(old.name.length, { name: place.base })] : [];
  const full = old.namespace.length + 2 + old.name.length;
  if (written.length >= full) {
    // an OData entity set that keeps its name needs no `as`
    return [(named ? written : (written.plain ?? written)).edit(full, { name: `${place.package}::${place.base}` })];
  }
  return [
    ...(namespace ? [namespace.edit(namespace.length, { name: place.package })] : []),
    ...(named ? [written.edit(old.name.length, { name: place.base })] : []),
  ];
}
