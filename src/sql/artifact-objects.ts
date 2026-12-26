/**
 * Go to Definition, hover and completion of the database objects that artifact files name `[XSC]` `[XSA]` `[HDI]`
 * `[CLOUD]`: CDS models, calculation, attribute and analytic views, synonyms and their configurations, grants, roles, OData services, table
 * imports, analytic privileges and flowgraphs. The names are those that Find All References reads (`object-sites.ts`), matched as
 * it matches them (`object-references.ts`). Pure: no `vscode` import.
 * Spec: docs/specs/diagnostics/workspace-index.md §6.12.
 */
import { CDS_LANGUAGES } from '../analyzer/cds-columns';
import type { SystemViewReader } from '../analyzer/query-columns';
import { CALCULATION_VIEW_LANGUAGES, fullNameOf, isRepositoryView, quoteNamePart, referenceText, type IndexedCdsType, type IndexedObject, type IndexedObjectKind, type SchemaIndex } from '../analyzer/schema-index';
import { isCdsName } from '../analyzer/schema-tokens';
import { cdsTokenize } from '../formatter/cds';
import { objectOfDefinition } from './column-sites';
import { isCdsTypePlace } from './keyword-completion';
import { sqlBlock } from './card-text';
import type { ColumnTarget, NodeColumnTarget } from './column-references';
import { keyOf, ObjectReferences, type ObjectTarget } from './object-references';
import { cdsUsings, readObjectSites, type ObjectSite, type SitePlace, type SiteFile, type SiteRange } from './object-sites';
import { columnCard, completionKindOf, detailOf, nameLocation, objectCard, objectLocations, type WorkspaceCompletion, type WorkspaceHover, type WorkspaceLocation } from './workspace-intellisense';

/** The languages of §6.12: the artifact files whose names Find All References reads, but for table data and XSJS code. */
export const ARTIFACT_OBJECT_LANGUAGES: readonly string[] = [
  'hdbcds',
  'hdbdd',
  'calculationview',
  'hdbcalculationview',
  'attributeview',
  'analyticview',
  'hdbsynonym',
  'hdbpublicsynonym',
  'hdbsynonymconfig',
  'hdbprojectionviewconfig',
  'hdbvirtualtableconfig',
  'hdbvirtualfunctionconfig',
  'hdbvirtualprocedureconfig',
  'hdbgrants',
  'hdbrevokes',
  'hdbrole',
  'xsodata',
  'hdbti',
  'hdbanalyticprivilege',
  'analyticprivilege',
  'hdbflowgraph',
];

const LANGUAGES: ReadonlySet<string> = new Set(ARTIFACT_OBJECT_LANGUAGES);
/** The languages of the repository `[XSC]` whose places name its views by their path. */
const REPOSITORY_FILES: ReadonlySet<string> = new Set(['calculationview', 'attributeview', 'analyticview', 'analyticprivilege']);
/** The language of the views that a file of the repository names as a dimension, by its own. */
const DIMENSION_VIEWS: Readonly<Record<string, string>> = { calculationview: 'calculationview', analyticview: 'attributeview', analyticprivilege: 'attributeview' };

// ---- the name under the cursor -------------------------------------------------------------------------------------

/** The objects or the column that the name at `offset` of `file` stands for, as Find All References reads it. */
function targetAt(file: SiteFile, offset: number, references: ObjectReferences): ObjectTarget | ColumnTarget | NodeColumnTarget | null {
  if (!LANGUAGES.has(file.languageId)) return null;
  const target = references.targetAt(file, offset);
  return target && !('error' in target) && (target.type === 'object' || target.type === 'column' || target.type === 'nodeColumn') ? target : null;
}

/** The most paths on the card of an object with copies. */
const SHOWN_COPIES = 5;

/** The object of the index for `o`, which may be read from the text of its file: with the types and columns that other files give. */
const builtOf = (index: SchemaIndex, o: IndexedObject): IndexedObject => index.objectsOf(o.file).find((x) => keyOf(x) === keyOf(o)) ?? o;

/** The objects without a second one of the same file and name. */
const distinct = (objects: readonly IndexedObject[]): IndexedObject[] => [...new Map(objects.map((o) => [keyOf(o), o])).values()];

/** The column `name` of `o`: where it is defined, and its card (§6.4, §6.6); a column that `o` shows of another object is that one's. */
function columnOf(index: SchemaIndex, o: IndexedObject, name: string): { location: WorkspaceLocation; card: string; path: string } | undefined {
  const built = builtOf(index, o);
  const c = index.resultOf(built)?.columns.find((r) => r.name === name);
  if (c?.origin) {
    const { object, column } = c.origin;
    const at = column.nameStart !== undefined && column.nameEnd !== undefined ? { file: object.file, start: column.nameStart, end: column.nameEnd } : nameLocation(object);
    return { location: at, card: columnCard(index, object, column), path: object.path };
  }
  if (!c) return undefined;
  const card = [sqlBlock(`${quoteNamePart(c.name)}${c.sqlType ? ` ${c.sqlType}` : ''}`), `_Column of ${referenceText(index, built)}_ · \`${built.path}\``].join('\n\n');
  return { location: c.start !== undefined && c.end !== undefined ? { file: built.file, start: c.start, end: c.end } : nameLocation(built), card, path: built.path };
}

/** One card for equal definitions in several files, such as a copied project: the card of the first, with every path. */
function mergeCopies(cards: readonly { readonly card: string; readonly path: string }[]): string[] {
  const groups = new Map<string, { card: string; paths: string[] }>();
  for (const { card, path } of cards) {
    const own = ` · \`${path}\``;
    const key = card.replace(own, () => '');
    const group = groups.get(key);
    if (!group) groups.set(key, { card, paths: [path] });
    else if (!group.paths.includes(path)) group.paths.push(path);
  }
  return [...groups.values()].map(({ card, paths: [first, ...others] }) =>
    card.replace(` · \`${first}\``, (own) => own + others.slice(0, SHOWN_COPIES - 1).map((p) => `, \`${p}\``).join('') + (others.length >= SHOWN_COPIES ? ` and ${others.length + 1 - SHOWN_COPIES} more` : ''))
  );
}

/** Go to Definition at `offset` of `file` (§6.12): the objects of the name, or its column in each of them. */
export function artifactDefinitions(file: SiteFile, offset: number, index: SchemaIndex): WorkspaceLocation[] {
  const references = new ObjectReferences(index);
  const target = targetAt(file, offset, references);
  if (!target) return [];
  if (target.type === 'nodeColumn') return references.columns.nodeDefinitions(target, file).map((r) => ({ file: file.file, ...r }));
  const objects = distinct(target.objects);
  if (target.type === 'object') return objectLocations(index, objects);
  return objects.flatMap((o) => {
    const hit = columnOf(index, o, target.column);
    return hit ? [hit.location] : [];
  });
}

/** Hover at `offset` of `file` (§6.12): the card of each object of the name, or of its column. */
export function artifactHover(file: SiteFile, offset: number, index: SchemaIndex, systemView?: SystemViewReader): WorkspaceHover | null {
  const target = targetAt(file, offset, new ObjectReferences(index));
  if (!target || target.type === 'nodeColumn') return null;
  const objects = distinct(target.objects);
  const cards = mergeCopies(
    target.type === 'object'
      ? objects.map((o) => ({ card: objectCard(index, builtOf(index, o), systemView), path: o.path }))
      : objects.flatMap((o) => columnOf(index, o, target.column) ?? [])
  );
  return cards.length > 0 ? { markdown: cards.join('\n\n---\n\n'), ...target.range } : null;
}

// ---- completion ----------------------------------------------------------------------------------------------------

/** A word that the cursor stands for while the text is read: a plain identifier in every format, in upper case. */
const MARK = 'ZQXHANACURSORZQX';

export interface ArtifactCompletion {
  readonly label: string;
  readonly insertText: string;
  readonly filterText: string;
  readonly kind: WorkspaceCompletion['kind'];
  readonly detail: string;
  readonly documentation: string;
  /** Objects of the workspace folder of the file first. */
  readonly sortText: string;
  /** The name of the place that the item replaces, without its quotes. */
  readonly replaceStart: number;
  readonly replaceEnd: number;
}

const ANY: readonly IndexedObjectKind[] = ['table', 'view', 'procedure', 'function', 'sequence', 'synonym'];

/** The language whose files define the objects that the keys of a configuration name. */
const CONFIGURED: Readonly<Record<string, string>> = {
  hdbsynonymconfig: 'hdbsynonym',
  hdbprojectionviewconfig: 'hdbprojectionview',
  hdbvirtualtableconfig: 'hdbvirtualtable',
  hdbvirtualfunctionconfig: 'hdbvirtualfunction',
  hdbvirtualprocedureconfig: 'hdbvirtualprocedure',
};

/** Whether the place `place` of a file of `language` takes the object `o` (§6.12 completion), for the places outside CDS. */
function takes(place: SitePlace, language: string, o: IndexedObject): boolean {
  const kind = (...kinds: IndexedObjectKind[]): boolean => kinds.includes(o.kind);
  // a view of the repository has a name of its own only in the paths of a Classic view or analytic privilege
  if (isRepositoryView(o)) {
    if (place === 'dataSource') return language === 'calculationview';
    if (place === 'model') return language === 'analyticprivilege';
    return place === 'dimension' && o.language === DIMENSION_VIEWS[language];
  }
  switch (place) {
    case 'dataSource':
      return !REPOSITORY_FILES.has(language) && kind('table', 'view', 'function', 'synonym');
    case 'dimension':
      return !REPOSITORY_FILES.has(language) && (kind('synonym') || (kind('view') && CALCULATION_VIEW_LANGUAGES.has(o.language)));
    case 'columnObject':
    case 'entitySet':
    case 'linkTable':
      return kind('table', 'view', 'synonym');
    case 'target':
      return ANY.includes(o.kind);
    case 'configKey':
      return o.language === CONFIGURED[language];
    case 'privilege':
      return ANY.includes(o.kind) || o.kind === 'library';
    case 'procedure':
      return kind('procedure', 'synonym');
    case 'importTable':
      return kind('table');
    case 'hdbtable':
      // a Classic table, named by its file: an HDI `.hdbtable` names itself
      return kind('table') && o.language === 'hdbtable' && o.namespace === null;
    case 'cdstable':
      return kind('table') && CDS_LANGUAGES.has(o.language);
    case 'model':
      return !REPOSITORY_FILES.has(language) && kind('view') && CALCULATION_VIEW_LANGUAGES.has(o.language);
    default:
      return false;
  }
}

/** A name as XML text or an attribute value writes it. */
const xmlText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A step of a CDS name: in double quotes when it is no CDS identifier. */
const cdsStep = (step: string): string => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(step) ? step : `"${step.replace(/"/g, '""')}"`);
const cdsPath = (path: string): string => path.split('.').map(cdsStep).join('.');

/** A candidate: the name it inserts, unescaped, and its object. */
interface Candidate {
  readonly name: string;
  readonly object: IndexedObject;
}

/** Completion at `offset` of `file` (§6.12), in a place that takes the name of an object. */
export function artifactCompletions(file: SiteFile, offset: number, index: SchemaIndex): ArtifactCompletion[] {
  if (!LANGUAGES.has(file.languageId)) return [];
  const marked: SiteFile = { ...file, text: file.text.slice(0, offset) + MARK + file.text.slice(offset) };
  const end = offset + MARK.length;
  const read = readObjectSites(marked);
  const site = read.sites.find((s) => s.place !== undefined && s.written.start <= offset && s.written.end >= end && s.ref.name.toUpperCase().includes(MARK));
  if (!site && !isCdsTypePlace(file.languageId, file.text, offset)) return [];
  /** An offset of the marked text in `file`. */
  const back = (at: number): number => (at <= offset ? at : at - MARK.length);

  let range: SiteRange;
  let write: (name: string) => string;
  let candidates: Candidate[];
  if (!site || site.place === 'cdsUsing' || site.place === 'cdsTarget' || site.place === 'cdsSource') {
    const path = cdsPathAt(marked.text, offset);
    if (!path) return [];
    range = path;
    write = (name) => name;
    candidates = site ? cdsCandidates(site.place!, file, read.content.objects, marked.text, index) : cdsTypes(file, (read.content.types ?? []).filter((t) => end < t.start || offset > t.end), marked.text, index);
  } else {
    const written = site.written.plain ?? site.written;
    const xml = site.place === 'dataSource' || site.place === 'dimension' || site.place === 'model' || site.place === 'columnObject';
    // the text of an XML place may differ from the name it stands for (a path of the repository)
    range = xml ? written : written.part(site.ref.name.length);
    write = xml ? xmlText : (name) => written.edit(site.ref.name.length, { name }).newText;
    candidates = placeCandidates(site, file, index);
  }

  const out = new Map<string, ArtifactCompletion>();
  for (const { name, object } of candidates) {
    if (out.has(name)) continue;
    out.set(name, {
      label: name,
      insertText: write(name),
      filterText: name,
      kind: completionKindOf(object),
      detail: detailOf(index, object),
      documentation: objectCard(index, object),
      sortText: object.root === file.root ? '0' : '1',
      replaceStart: back(range.start),
      replaceEnd: back(range.end),
    });
  }
  return [...out.values()];
}

/** The objects of the index that a place outside CDS takes, with the name each is written with. */
function placeCandidates(site: ObjectSite, file: SiteFile, index: SchemaIndex): Candidate[] {
  const { schema } = site.ref;
  return index.objects().flatMap((object) => {
    if (!takes(site.place!, file.languageId, object) || (schema !== undefined && object.schema !== schema)) return [];
    const namespace = index.namespaceOf(object);
    const name = isRepositoryView(object) ? `/${namespace}/${object.language}s/${object.name}` : fullNameOf(object, namespace);
    return [{ name, object }];
  });
}

/** The entities, views and, for `using`, structured types of CDS files. */
const isCdsObject = (o: IndexedObject, using: boolean): boolean => CDS_LANGUAGES.has(o.language) && (o.kind === 'table' || o.kind === 'view' || (using && o.kind === 'tableType'));

/**
 * The names of a CDS place: after `using` the objects of other CDS files by their full name; elsewhere the objects of
 * the file by their path, and the names that its `using` declarations bring in (§6.12).
 */
function cdsCandidates(place: SitePlace, file: SiteFile, own: readonly IndexedObject[], marked: string, index: SchemaIndex): Candidate[] {
  if (place === 'cdsUsing') {
    return index.objects().flatMap((object) => {
      if (!isCdsObject(object, true) || object.file === file.file) return [];
      const namespace = index.namespaceOf(object);
      return [{ name: `${namespace ? `${namespace}::` : ''}${cdsPath(object.name)}`, object }];
    });
  }
  const out: Candidate[] = own.filter((o) => isCdsObject(o, false) && !o.name.toUpperCase().includes(MARK)).map((object) => ({ name: cdsPath(object.name), object }));
  const usings = [...cdsUsings(marked)].filter(([alias, full]) => !`${alias} ${full}`.toUpperCase().includes(MARK));
  for (const object of index.objects()) {
    if (!isCdsObject(object, false)) continue;
    const full = fullNameOf(object, index.namespaceOf(object));
    for (const [alias, used] of usings) {
      if (full === used) out.push({ name: cdsStep(alias), object });
      else if (full.startsWith(`${used}.`)) out.push({ name: `${cdsStep(alias)}.${cdsPath(full.slice(used.length + 1))}`, object });
    }
  }
  return out;
}

/**
 * The types for an element, a parameter or a `cast` (§6.12): those of the file in `own` by their path, and those that its
 * `using` declarations bring in.
 */
function cdsTypes(file: SiteFile, own: readonly IndexedCdsType[], marked: string, index: SchemaIndex): Candidate[] {
  const out: Candidate[] = own.map((t) => ({ name: cdsPath(t.name), object: objectOfDefinition(t, index) }));
  const usings = [...cdsUsings(marked)];
  if (usings.length === 0) return out;
  for (const key of index.keys()) {
    if (key === file.file) continue;
    for (const type of index.contentOf(key)?.types ?? []) {
      const full = `${type.namespace ? `${type.namespace}::` : ''}${type.name}`;
      for (const [alias, used] of usings) {
        if (full === used) out.push({ name: cdsStep(alias), object: objectOfDefinition(type, index) });
        else if (full.startsWith(`${used}.`)) out.push({ name: `${cdsStep(alias)}.${cdsPath(full.slice(used.length + 1))}`, object: objectOfDefinition(type, index) });
      }
    }
  }
  return out;
}

/** The CDS name `[<namespace>::]<step>{.<step>}` around the offset `at` of `text`. */
function cdsPathAt(text: string, at: number): SiteRange | undefined {
  const toks = cdsTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const k = toks.findIndex((t) => isCdsName(t) && t.start <= at && at < t.end);
  if (k < 0) return undefined;
  const joins = (t: { readonly text: string } | undefined): boolean => t?.text === '.' || t?.text === '::';
  let first = k;
  let last = k;
  while (first >= 2 && joins(toks[first - 1]) && isCdsName(toks[first - 2])) first -= 2;
  while (joins(toks[last + 1]) && isCdsName(toks[last + 2])) last += 2;
  return { start: toks[first].start, end: toks[last].end };
}
