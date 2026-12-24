/**
 * The places of a calculation view and of an analytic privilege that name a column of a view, a table or a CDS entity
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`, for Find All References and Rename. The names in a calculation view come from
 * `calculationview-names.ts`. Pure: no `vscode` import.
 * Spec: docs/specs/diagnostics/sql-intellisense.md §8.10 (columns).
 */
import { attributeText } from '../analyzer/calculationview-sources';
import { LOCAL_COPY, objectOfUri } from '../analyzer/calculationview-model';
import { CALCULATION_VIEW_LANGUAGES, fullNameOf, REPOSITORY_SCHEMA, type IndexedObject, type ObjectReference, type SchemaIndex } from '../analyzer/schema-index';
import { parseXmlTree, type XmlElementNode } from '../analyzer/xml-parser';
import { attributeName, readCalculationViewNames, textName, type CalculationViewNames } from './calculationview-names';
import type { ColumnDefinitionSite, ColumnDoubt, ColumnSite } from './column-sites';
import { xmlSql, type Host, type SiteEdit, type SiteFile, type WrittenName } from './object-sites';

/** Reads the names of a column in a text of SQL whose offsets `host` gives. */
export type SqlSites = (sql: string, host: Host) => readonly ColumnSite[];

/** The reference by which the features name the object `o`: its full name, with the package of a Classic file, and schema. */
export const referenceTo = (o: IndexedObject, index: SchemaIndex): ObjectReference => ({ ...(o.schema !== null ? { schema: o.schema } : {}), name: fullNameOf(o, index.namespaceOf(o)) });

/** What `ref` names, after synonyms: the reference itself, or one per object at the end of its synonyms. */
function followed(ref: ObjectReference, index: SchemaIndex): readonly ObjectReference[] {
  const found = index.lookup(ref);
  if (!found.some((o) => o.kind === 'synonym')) return [ref];
  const refs = found.map((o) => referenceTo(index.follow(o).object, index));
  return [...new Map(refs.map((r) => [JSON.stringify([r.schema, r.name]), r])).values()];
}

// ---- calculation views ---------------------------------------------------------------------------------------------

/** The texts of SQL in the calculation view `text`, and where they lie. */
export const viewSql = (text: string, { view }: CalculationViewNames): { sql: string; host: Host; script: boolean }[] => view.sqlTexts.map((t) => ({ ...xmlSql(text, t), script: t.script === true }));

/** An element of XML in `text` on a line of its own, as the element `before` is, or beside it. */
function onItsLine(text: string, before: XmlElementNode): string {
  return /\r?\n[ \t]*$/.exec(text.slice(0, before.start))?.[0] ?? '';
}

/** The edit that gives the column `name` of the dimension of `join`, which the file does not name, the alias `alias`. */
function addAlias(text: string, join: XmlElementNode, name: string, alias: string): SiteEdit {
  const reference = `<attributeReference attributeName=${attributeText(name)} alias=${attributeText(alias)}/>`;
  const features = join.children.find((c) => c.tagName === 'associatedAttributeFeatures');
  const last = features?.children[features.children.length - 1];
  if (last) return { start: last.end, end: last.end, newText: `${onItsLine(text, last)}${reference}` };
  const before = features ?? join.children[join.children.length - 1];
  const line = before ? onItsLine(text, before) : '';
  const group = `<associatedAttributeFeatures>${line && `${line}  `}${reference}${line}</associatedAttributeFeatures>`;
  if (features) return { start: features.start, end: features.end, newText: group };
  const at = before?.end ?? join.openTagEnd;
  return { start: at, end: at, newText: `${line}${group}` };
}

/** A place that writes no name: its only edit is `edit`. */
const unwritten = (at: number, name: string, edit: (next: string) => SiteEdit): WrittenName => ({
  start: at,
  end: at,
  exact: true,
  length: name.length,
  part: () => ({ start: at, end: at }),
  edit: (_, next) => edit(next.name),
});

interface Sites {
  readonly definitions: ColumnDefinitionSite[];
  readonly sites: ColumnSite[];
}

/**
 * The columns that the star join `object` takes from its dimension views: the join columns, the columns that the file
 * names, and those that it passes on without naming them (calculationview-schema.md §12).
 */
function dimensionSites(text: string, name: string, { view, names }: CalculationViewNames, index: SchemaIndex, object: IndexedObject | undefined, out: Sites): void {
  const own = names.some((n) => n.definition && n.name === name && n.owners[0].kind === 'output');
  const exposed = !own && !!object?.columns?.some((c) => c.name === name);
  let defined = own;
  for (const { element, target, columns } of view.semantics?.sharedDimensions ?? []) {
    const refs = target ? followed(target, index) : [];
    const site = (written: WrittenName, extra: Partial<ColumnSite> = {}): void => {
      for (const ref of refs) out.sites.push({ ref, column: name, written, ...(refs.length > 1 ? { doubt: 'several' as const } : {}), ...extra });
    };
    const define = (written: WrittenName, implied?: true): void => {
      if (object && !defined) out.definitions.push({ object, column: name, written, ...(implied ? { implied } : {}) });
      defined = true;
    };
    for (const e of element.children.filter((c) => c.tagName === 'associatedAttributeNames').flatMap((c) => c.children)) {
      const read = textName(text, e);
      if (read?.name === name) site(read.written);
    }
    for (const c of columns) {
      const alias = attributeName(text, c.element, 'alias');
      if (alias?.name === name && !c.hidden) define(alias.written);
      if (c.name !== name) continue;
      const { written } = attributeName(text, c.element, 'attributeName')!;
      if (alias || c.hidden) {
        site(written);
        continue;
      }
      // the star join has the column under the same name
      const quote = text[c.element.attrMap.get('attributeName')!.valueStart];
      const value = (s: string): string => attributeText(s).slice(1, -1).replace(/'/g, quote === "'" ? '&apos;' : "'");
      const both = (from: string, to: string): SiteEdit => ({ start: written.start, end: written.end, newText: `${value(from)}${quote} alias=${quote}${value(to)}` });
      site({ ...written, edit: (_, next) => both(next.name, name) });
      define({ ...written, edit: (_, next) => both(name, next.name) }, true);
    }
    if (!exposed || columns.some((c) => c.name === name)) continue;
    const has = refs.some((ref) => index.lookup(ref).some((o) => index.resultOf(o)?.columns.some((c) => c.name === name)));
    if (!has) continue;
    site(unwritten(element.start, name, (next) => addAlias(text, element, next, name)), { unwritten: true });
    if (object && !defined) out.definitions.push({ object, column: name, written: unwritten(element.start, name, (next) => addAlias(text, element, name, next)), unwritten: true });
    defined = true;
  }
}

/** The definitions of the column `name` of the view of `file`, and the names of a column `name` of other objects. */
export function calculationViewColumnSites({ text }: SiteFile, name: string, index: SchemaIndex, objects: readonly IndexedObject[], sql: SqlSites, out: Sites): void {
  const read = readCalculationViewNames(text);
  // the modeler's copy of a join column is no column of the view (§12.1)
  const copy = LOCAL_COPY.test(name) && !!read.view.semantics?.sharedDimensions.some((d) => d.joins.some((j) => j.column === name.replace(LOCAL_COPY, '')));
  const object = copy ? undefined : objects.find((o) => o.kind === 'view');
  for (const { name: written, written: place, owners, definition, dimension } of read.names) {
    if (written !== name || dimension) continue;
    const sites = owners.flatMap((o): { ref: ObjectReference; several: boolean }[] => {
      if (o.kind === 'node') return [];
      if (o.kind === 'output') return object && !definition ? [{ ref: referenceTo(object, index), several: false }] : [];
      const refs = o.ref ? followed(o.ref, index) : [];
      return refs.map((ref) => ({ ref, several: refs.length > 1 }));
    });
    if (definition && object && owners[0].kind === 'output') out.definitions.push({ object, column: name, written: place });
    for (const { ref, several } of sites) {
      const doubt: ColumnDoubt | undefined = owners.length > 1 ? 'parts' : several ? 'several' : undefined;
      out.sites.push({ ref, column: name, written: place, ...(doubt ? { doubt } : {}) });
    }
  }
  dimensionSites(text, name, read, index, object, out);
  for (const s of viewSql(text, read)) out.sites.push(...sql(s.sql, s.host).map((site) => (s.script && !site.doubt ? { ...site, doubt: 'script' as const } : site)));
}

// ---- analytic privileges -------------------------------------------------------------------------------------------

/** The names of columns that an analytic privilege writes in its elements, with the element that restricts them. */
export function privilegeNames(text: string): { readonly name: string; readonly written: WrittenName; readonly restriction: XmlElementNode }[] {
  const out: { name: string; written: WrittenName; restriction: XmlElementNode }[] = [];
  const walk = (e: XmlElementNode, restriction: XmlElementNode | undefined): void => {
    const inside = e.tagName === 'restriction' ? e : restriction;
    const read = !inside ? undefined : e.tagName === 'filter' ? attributeName(text, e, 'attributeName') : e.tagName === 'attributeName' ? textName(text, e) : undefined;
    if (read) out.push({ ...read, restriction: inside! });
    e.children.forEach((c) => walk(c, inside));
  };
  parseXmlTree(text).roots.forEach((r) => walk(r, undefined));
  return out;
}

const elementsOf = (roots: readonly XmlElementNode[], tagName: string): XmlElementNode[] => roots.flatMap((r) => [...(r.tagName === tagName ? [r] : []), ...elementsOf(r.children, tagName)]);

/** The conditions of an analytic privilege as SQL, and where they lie. */
export const privilegeSql = (text: string): { sql: string; host: Host }[] => elementsOf(parseXmlTree(text).roots, 'whereSql').map((e) => xmlSql(text, { start: e.openTagEnd, end: e.end }, true));

/** The pattern of a `modelUri` with wildcards: `%` for any characters, `_` for one. */
const patternOf = (uri: string): RegExp => new RegExp(`^${uri.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.')}$`, 's');

/** The views that the privilege secures; `pattern`: some of them only match a `modelUri` with wildcards. */
function securedViews(text: string, roots: readonly XmlElementNode[], index: SchemaIndex): { refs: readonly ObjectReference[]; pattern: boolean } {
  const views = new Map<string, ObjectReference>();
  const add = (ref: ObjectReference): void => void views.set(JSON.stringify([ref.schema, ref.name]), ref);
  let pattern = false;
  for (const e of elementsOf(roots, 'modelUri')) {
    const uri = textName(text, e)?.name;
    if (!uri) continue;
    if (e.attrMap.get('useWildCards')?.value.trim().toLowerCase() !== 'true') {
      const ref = objectOfUri(uri);
      if (ref) followed(ref, index).forEach(add);
      continue;
    }
    pattern = true;
    const like = patternOf(uri);
    const removes = e.attrMap.get('including')?.value.trim().toLowerCase() === 'false';
    if (removes) for (const [key, ref] of views) if (like.test(ref.name)) views.delete(key);
    if (removes) continue;
    for (const o of index.objects()) {
      if (!CALCULATION_VIEW_LANGUAGES.has(o.language)) continue;
      const ref = referenceTo(o, index);
      if (ref.schema !== REPOSITORY_SCHEMA && like.test(ref.name)) add(ref);
    }
  }
  return { refs: [...views.values()], pattern };
}

const double = (s: string): string => `"${s.replace(/"/g, '""')}"`;

/** The names of a column `name` in the analytic privilege `file`: of the views that it secures, and in the SQL of its condition. */
export function privilegeColumnSites({ text }: SiteFile, name: string, index: SchemaIndex, sql: SqlSites, out: Sites): void {
  const { roots } = parseXmlTree(text);
  const { refs, pattern } = securedViews(text, roots, index);
  const doubt: ColumnDoubt | undefined = pattern ? 'pattern' : refs.length > 1 ? 'models' : undefined;
  for (const { name: written, written: place, restriction } of privilegeNames(text)) {
    if (written !== name) continue;
    // the view that the attribute is from `[XSC]`
    const from = restriction.children.find((c) => c.tagName === 'originInformationModelUri' || c.tagName === 'dimensionUri');
    const origin = from && objectOfUri(textName(text, from)?.name ?? '');
    for (const ref of origin ? followed(origin, index) : refs) out.sites.push({ ref, column: name, written: place, ...(doubt && !origin ? { doubt } : {}) });
  }
  const secured = new Set(refs.map((r) => JSON.stringify([r.schema, r.name])));
  for (const condition of privilegeSql(text)) {
    for (const ref of refs) {
      // the condition is read as that of a query of the view
      const head = `SELECT * FROM ${ref.schema !== undefined ? `${double(ref.schema)}.` : ''}${double(ref.name)} WHERE `;
      const { host } = condition;
      const shifted: Host = {
        at: (i) => host.at(Math.max(i - head.length, 0)),
        endAt: (i) => host.endAt(Math.max(i - head.length, 0)),
        escape: (s, i) => host.escape(s, Math.max(i - head.length, 0)),
      };
      for (const site of sql(head + condition.sql, shifted)) {
        const own = secured.has(JSON.stringify([site.ref.schema, site.ref.name]));
        out.sites.push(own && doubt && !site.doubt ? { ...site, doubt } : site);
      }
    }
  }
}
