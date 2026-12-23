/**
 * The edits of files that are renamed or moved `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: a Classic object takes its name from its
 * file and its package from its folder, a calculation view follows the name of its file, and entries of Classic roles and
 * OData services name files. Pure: no `vscode` import.
 * Spec: docs/specs/diagnostics/sql-intellisense.md §8.10 (files renamed or moved in VS Code).
 */
import {
  baseNameOf,
  CALCULATION_VIEW_LANGUAGES,
  folderIsPackage,
  foldersOf,
  fullNameOf,
  isRepositoryView,
  splitFullName,
  MODELED_VIEWS,
  REPOSITORY_SCHEMA,
  type IndexedObject,
  type ObjectReference,
  type SchemaIndex,
} from '../analyzer/schema-index';
import { definedLength, isScript, keyOf, LABELS, namesFile, OBJECT_MESSAGES, VIEW_NAME, type ObjectReferences, type RenamedObject, type RenameEdit } from './object-references';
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
  /** The `id` of the calculation view keeps the old name, too. */
  readonly view?: true;
}

export interface FileMoveEdits {
  readonly edits: readonly RenameEdit[];
  readonly kept: readonly KeptReference[];
}

export const FILE_MOVE_MESSAGES = {
  noPackage: (path: string): string => `The folder of ${path} is not a package.`,
  kept: (kept: readonly KeptReference[]): string => {
    const names = kept.slice(0, 3).map((k) => `'${k.name}'`).join(', ') + (kept.length > 3 ? ` and ${kept.length - 3} more` : '');
    const many = kept.length > 1 ? 's' : '';
    const subject = kept.every((k) => k.view) ? `The calculation view${many} ${names} and ${many ? 'their' : 'its'} references` : `References to ${names}`;
    return `${subject} keep the old name${many}. ${kept[0].reason}`;
  },
} as const;

/** The suffixes of the Classic files that name their object (workspace-index.md §2.5). */
const NAMING_SUFFIXES: ReadonlySet<string> = new Set(['.hdbtable', '.hdbstructure', '.hdbview', '.hdbsequence']);

/** The suffix of the file at `path` with its dot; `''` without one. */
export const suffixOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1 + baseNameOf(path).length);
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1);

const isCalculationView = (o: IndexedObject): boolean => CALCULATION_VIEW_LANGUAGES.has(o.language);

/**
 * The name that `o` has after its file is renamed or moved from `from` to `to`, or `undefined` when it does not follow
 * the file: its text writes its name, or the file becomes another kind of artifact (§8.10).
 */
function nameAfterMove(o: IndexedObject, from: string, to: string): string | undefined {
  if (isScript(o)) return undefined;
  const suffix = suffixOf(to).toLowerCase();
  const sameKind = suffixOf(to) === suffixOf(from);
  const base = baseNameOf(to);
  if (isCalculationView(o)) {
    if (isRepositoryView(o)) return sameKind || suffix === '.calculationview' ? base : undefined;
    return sameKind || CALCULATION_VIEW_LANGUAGES.has(suffix.slice(1)) ? containerViewName(o.name, baseNameOf(from), base) : undefined;
  }
  if (o.namespace !== null || MODELED_VIEWS.has(o.language)) return undefined;
  return sameKind || NAMING_SUFFIXES.has(suffix) ? base : undefined;
}

/** The new name of the view `name` of a container whose file `from` becomes `to`; `undefined`: it keeps its name. */
function containerViewName(name: string, from: string, to: string): string | undefined {
  if (from === to || from.toUpperCase() !== name.toUpperCase()) return undefined;
  // the file name in lower case of a view in upper case
  const lowered = from !== name && from === name.toLowerCase() && name === name.toUpperCase();
  const next = lowered && to === to.toLowerCase() ? to.toUpperCase() : to;
  return next === name ? undefined : next;
}

/** A reference in its parts. The catalog name of a view of the repository has a `/` after the package. */
interface NameParts {
  readonly namespace: string;
  readonly separator: '::' | '/';
  readonly name: string;
}

function partsOf({ schema, name }: ObjectReference): NameParts {
  const slash = schema === REPOSITORY_SCHEMA && !name.includes('::') ? name.indexOf('/') : -1;
  return slash >= 0 ? { namespace: name.slice(0, slash), separator: '/', name: name.slice(slash + 1) } : { ...splitFullName(name), separator: '::' };
}

/** The names of a moved file as a reference writes them; `sure`: the package is certain. */
interface NewPlace extends FileEntryName {
  readonly sure: boolean;
}

type Placed = NewPlace | { readonly error: string };

/** An object that follows its moved file. */
interface MovedObject {
  readonly object: IndexedObject;
  readonly move: FileMove;
  /** Its new name. */
  readonly name: string;
  /** Why its references keep the old name, whatever package they write. */
  readonly refusal?: string;
}

/** The names of which a file mentions one when it may refer to a moved file, and whether objects are named, too. */
export interface MoveSearch {
  readonly names: readonly string[];
  /** The files to read whatever they mention. */
  readonly files: readonly string[];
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
      for (const object of index.objectsOf(move.file)) {
        const after = nameAfterMove(object, move.path, move.to.path);
        if (after !== undefined) moved.push({ object, move, name: after });
      }
    }
    this.objects = this.withRefusals(moved);
    this.keys = new Set(this.objects.keys());
  }

  /** What a file mentions that refers to one of the moved files (§8.10, which files are read). */
  get search(): MoveSearch {
    const bases = new Set(this.moves.map((m) => baseNameOf(m.path)));
    const folders = new Set(this.moves.flatMap((m) => foldersOf(m.path).slice(-1)));
    const objects = [...this.objects.values()];
    // the references to a view of a container need not write a folder
    const views = objects.filter(({ object }) => object.namespace !== null).map(({ object }) => object.name);
    return {
      names: [...new Set([...(folders.size < bases.size ? folders : bases), ...views])],
      files: objects.filter(({ object, name }) => isCalculationView(object) && name !== object.name).map(({ move }) => move.file),
      objects: objects.length > 0,
    };
  }

  // ---- the new names -------------------------------------------------------------------------------------------------

  /** The objects by their key, with those whose new name is no name or another object's marked. */
  private withRefusals(moved: readonly MovedObject[]): Map<string, MovedObject> {
    const { index } = this;
    /** The whole name of the object after the move, with its schema. */
    const namespaceAfter = ({ object, move }: MovedObject): string => object.namespace ?? index.packageOfFolder(move.to.root, foldersOf(move.to.path));
    const nameAfter = (m: MovedObject): string => JSON.stringify([m.object.schema, namespaceAfter(m), m.name]);
    const nameBefore = ({ object }: MovedObject): string => JSON.stringify([object.schema, index.namespaceOf(object), object.name]);
    const after = new Map<string, MovedObject[]>();
    for (const m of moved) {
      const name = nameAfter(m);
      const list = after.get(name);
      if (list) list.push(m);
      else after.set(name, [m]);
    }
    const files = new Map(this.moves.map((m) => [m.file, m.to.path]));
    const following = new Set(moved.map((m) => keyOf(m.object)));
    /** Whether `o` has its name when `to` is written: its file moves and writes the name, or stays and is not replaced. */
    const stays = (o: IndexedObject, to: FilePlace): boolean => (files.has(o.file) ? o.namespace !== null && !following.has(keyOf(o)) : o.file !== to.file);
    const refusal = (m: MovedObject): string | undefined => {
      const { object, move, name } = m;
      if (name.includes('::')) return OBJECT_MESSAGES.contains(name, '::');
      if (isCalculationView(object) && !isRepositoryView(object) && !VIEW_NAME.test(name)) return OBJECT_MESSAGES.viewName(name);
      const namespace = namespaceAfter(m);
      const taken = index
        .matches({ name: namespace || object.namespace === null ? `${namespace}::${name}` : name })
        .find((o) => stays(o, move.to) && o.schema === object.schema && !isScript(o));
      if (taken) return OBJECT_MESSAGES.exists(name, files.get(taken.file) ?? taken.path);
      const other = after.get(nameAfter(m))!.find((o) => nameBefore(o) !== nameBefore(m));
      return other && OBJECT_MESSAGES.exists(name, other.move.to.path);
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
    const kept = new Kept();
    for (const file of files) {
      const found = new Map<number, RenameEdit>();
      const add = (changes: readonly SiteEdit[], confirmation: string | undefined): void => {
        for (const change of changes) {
          if (!found.has(change.start)) found.set(change.start, { file: file.file, ...change, ...(confirmation !== undefined ? { confirmation } : {}) });
        }
      };
      this.idEdits(file, add, kept);
      this.objectEdits(file, add, kept);
      this.entryEdits(file, add, kept);
      edits.push(...[...found.values()].sort((a, b) => a.start - b.start));
    }
    return { edits, kept: kept.list() };
  }

  /** The notification of the flowgraphs of `files` that keep the old name of a moved object (§8.10). */
  flowgraphNote(files: readonly SiteFile[]): string | undefined {
    const renamed = [...this.objects.values()].flatMap(({ object, move, name, refusal }): RenamedObject[] => {
      if (refusal !== undefined) return [];
      if (object.namespace !== null) return name !== object.name ? [{ object }] : [];
      if ('error' in this.placeOf(this.index.namespaceOf(object), move)) return [];
      if (name !== object.name) return [{ object }];
      // a package is written from the folder of its root (§8.10 new package)
      const changes = (written: string): boolean => {
        const place = this.placeOf(written, move);
        return !('error' in place) && place.package !== written;
      };
      return [{ object, hasOldPackage: (text) => (text.match(/[\w.-]+/g) ?? []).some((word) => folderIsPackage(word, move.path) && changes(word)) }];
    });
    return this.references.flowgraphNote(renamed, files);
  }

  /** The `id` of the calculation views of `file` whose name changes. It has no package in the repository. */
  private idEdits(file: SiteFile, add: (changes: readonly SiteEdit[], confirmation: string | undefined) => void, kept: Kept): void {
    if (!CALCULATION_VIEW_LANGUAGES.has(file.languageId)) return;
    for (const { object, written } of this.references.sitesOf(file).definitions) {
      const moved = this.objects.get(keyOf(object));
      if (!written || !moved || moved.name === object.name) continue;
      if (moved.refusal !== undefined) {
        kept.addView(keyOf(object), fullNameOf(object, this.index.namespaceOf(object)), moved.refusal);
        continue;
      }
      const edit = written.edit(definedLength(object, written), { name: moved.name });
      if (edit.newText !== file.text.slice(edit.start, edit.end)) add([edit], undefined);
    }
  }

  /** The names of moved objects in `file`. */
  private objectEdits(file: SiteFile, add: (changes: readonly SiteEdit[], confirmation: string | undefined) => void, kept: Kept): void {
    if (this.objects.size === 0) return;
    const { definitions, sites } = this.references.sitesOf(file);
    const change = (ref: ObjectReference, written: WrittenName, namespace: WrittenName | undefined, doubt: SiteDoubt | undefined, copyOnly: boolean): void => {
      const matches = this.index.matches(ref).filter((o) => this.keys.has(keyOf(o)));
      if (matches.length === 0) return;
      const verdict = this.references.verdict(ref, file.file, this.keys);
      if (!verdict || (copyOnly && verdict !== 'copy')) return;
      const old = partsOf(ref);
      const own = matches.filter((o) => o.file === file.file);
      const named = own.length > 0 ? own : matches;
      const places = named.map((o): Placed => {
        const { move, name, refusal } = this.objects.get(keyOf(o))!;
        // a name that the text writes keeps its namespace
        const place = o.namespace !== null ? { package: old.namespace, base: name, suffix: '', sure: true } : this.placeOf(old.namespace, move);
        const changes = 'error' in place || place.package !== old.namespace || place.base !== old.name;
        return refusal !== undefined && changes ? { error: refusal } : place;
      });
      const { place, several } = chosen(places);
      if ('error' in place) {
        kept.add(ref.name, place.error, named.map(keyOf));
        return;
      }
      const changes = nameEdits(old, written, namespace, place);
      add(changes, this.references.label({ ...(doubt ? { doubt } : {}) }, several ? 'several' : verdict, old.name) ?? (place.sure ? undefined : LABELS.package));
    };
    // the copy of a moved object that a script creates (§8.10 matching)
    for (const { object, written } of definitions) {
      if (written && isScript(object)) change({ name: fullNameOf(object), ...(object.schema !== null ? { schema: object.schema } : {}) }, written, undefined, undefined, true);
    }
    for (const s of sites) {
      if (s.alias) continue;
      const { ref, written } = this.references.named(s);
      change(ref, written, s.namespace, s.doubt, false);
    }
  }

  /** The entries of `file` that name a moved file. */
  private entryEdits(file: SiteFile, add: (changes: readonly SiteEdit[], confirmation: string | undefined) => void, kept: Kept): void {
    for (const entry of this.references.sitesOf(file).files) {
      const name = `${entry.base}${entry.suffix}`;
      const moves = this.byName.get(name)?.filter((m) => namesFile(entry, m.path)) ?? [];
      if (moves.length === 0) continue;
      const { place, several } = chosen(moves.map((m) => this.placeOf(entry.package, m)));
      if ('error' in place) {
        kept.add(`${entry.package}/${name}`, place.error);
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

/** What keeps the old name: references by the name that they write, and calculation views whose `id` stays. */
class Kept {
  /** Name -> why, and the keys of the objects that it names. */
  private readonly references = new Map<string, { readonly reason: string; readonly objects: readonly string[] }>();
  /** By the key of the view. */
  private readonly views = new Map<string, { readonly name: string; readonly reason: string }>();

  add(name: string, reason: string, objects: readonly string[] = []): void {
    this.references.set(name, { reason, objects });
  }

  addView(key: string, name: string, reason: string): void {
    this.views.set(key, { name, reason });
  }

  /** A view that a reference names has the name of the reference: the package of its folder may be longer. */
  list(): KeptReference[] {
    const { references, views } = this;
    const named = new Set([...references.values()].flatMap((r) => r.objects));
    return [
      ...[...references].map(([name, { reason, objects }]) => ({ name, reason, ...(objects.some((key) => views.has(key)) ? { view: true as const } : {}) })),
      ...[...views].filter(([key]) => !named.has(key)).map(([, { name, reason }]) => ({ name, reason, view: true as const })),
    ];
  }
}

/** The place that a reference to one of several files gets: the first one. `several`: the others differ. */
function chosen(places: readonly Placed[]): { readonly place: Placed; readonly several: boolean } {
  const place = places.find((p) => !('error' in p)) ?? places[0];
  const same = (p: Placed): boolean => !('error' in p) && !('error' in place) && p.package === place.package && p.base === place.base;
  return { place, several: places.length > 1 && !places.every(same) };
}

/** The edits that make the reference `old`, written at `written` and `namespace`, the name of `place`. */
function nameEdits(
  old: NameParts,
  written: WrittenName,
  namespace: WrittenName | undefined,
  place: NewPlace
): SiteEdit[] {
  const named = place.base !== old.name;
  const packaged = place.package !== old.namespace;
  if (!packaged) return named ? [written.edit(old.name.length, { name: place.base })] : [];
  const full = old.namespace.length + old.separator.length + old.name.length;
  // a repository URI has its whole text as `written`, and more than the name after the package
  if (!namespace && written.length >= full) {
    // an OData entity set that keeps its name needs no `as`: after a `/`, its name has the package
    const keepsName = !named && old.separator === '::';
    return [(keepsName ? (written.plain ?? written) : written).edit(full, { name: `${place.package}${old.separator}${place.base}` })];
  }
  return [
    ...(namespace ? [namespace.edit(namespace.length, { name: place.package })] : []),
    ...(named ? [written.edit(old.name.length, { name: place.base })] : []),
  ];
}
