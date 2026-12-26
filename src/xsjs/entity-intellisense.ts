/**
 * Database objects of the workspace schema index in XSDS entity calls, the fields of the entities, and the objects and
 * columns of SQL strings (`docs/specs/diagnostics/xsjs-language-service.md` §9.3 – §9.5). Pure: no `vscode` import. `entities.ts` reads the
 * text, `entity-providers.ts` holds the providers.
 */
import { CDS_LANGUAGES } from '../analyzer/cds-columns';
import {
  fullNameOf,
  normalizeNamePart,
  referenceText,
  type IndexedColumn,
  type IndexedObject,
  type ResolvedRelation,
  type SchemaIndex,
} from '../analyzer/schema-index';
import { readSqlNames } from '../analyzer/sql-names';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import { sqlCodeTokens } from '../analyzer/sqlscript-symbols';
import { sqlBlock } from '../sql/card-text';
import {
  columnCard,
  columnLine,
  detailOf,
  findWorkspaceDefinitions,
  getWorkspaceHover,
  nameLocation,
  objectCard,
  objectLocations,
  type WorkspaceLocation,
} from '../sql/workspace-intellisense';
import {
  encodeString,
  entityPromptAt,
  entityStringAt,
  fieldAccessAt,
  findEntityCalls,
  keyAccessAt,
  type AddedAssociation,
  type EntityCall,
  type EntityStringPrompt,
  type FieldAccess,
  TABLE_NAME,
} from './entities';
import { scanJsTokens } from './js-view';
import { findSqlStrings, valueOffsetOf, type JsSqlString } from './sql-strings';

// ---- objects (§9.2) ------------------------------------------------------------------------------------------------

/** The CDS entities and views, which `$importEntity` names. */
const isCdsRelation = (o: IndexedObject): boolean => CDS_LANGUAGES.has(o.language) && (o.kind === 'table' || o.kind === 'view');
const isCdsEntity = (o: IndexedObject): boolean => isCdsRelation(o) && o.kind === 'table';

/** The objects of the table `[<schema>.]<name>` (§9.2 rule 4). */
function tableObjects(index: SchemaIndex, table: string): IndexedObject[] {
  const name = TABLE_NAME.exec(table);
  if (!name) return [];
  return index.lookup({ ...(name[1] !== undefined ? { schema: normalizeNamePart(name[1]) } : {}), name: normalizeNamePart(name[2]) });
}

/** An entity whose fields are read: its object, and the associations that `<fields>` adds. */
interface Entity {
  readonly object: IndexedObject;
  /** `define`: the fields are the columns, without structures (§9.4 rule 5). */
  readonly kind: 'import' | 'define';
  readonly added: readonly AddedAssociation[];
}

/** The entities of one file: its calls, and the objects of the index that they and the entity names name. */
class Entities {
  constructor(
    readonly index: SchemaIndex,
    private readonly calls: readonly EntityCall[]
  ) {}

  /** The call of the file with the entity name `name` (§9.2 rule 5). */
  private callNamed(name: string): EntityCall | undefined {
    return this.calls.find((c) => c.entityName === name);
  }

  /** The objects that a call names, in file order (§9.2 rules 3 – 5). */
  objectsOfCall({ kind, first, second }: EntityCall): IndexedObject[] {
    if (kind === 'get') return this.objectsOfName(first.value);
    if (kind === 'define') return tableObjects(this.index, second!.value);
    return first.value && second!.value ? this.index.lookup({ name: `${first.value}::${second!.value}` }).filter(isCdsRelation) : [];
  }

  /** The objects that an entity name names (§9.2 rule 5). */
  objectsOfName(name: string): IndexedObject[] {
    const call = this.callNamed(name);
    if (call) return this.objectsOfCall(call);
    if (name.includes('"')) return tableObjects(this.index, name);
    return name.includes('::') ? this.index.lookup({ name }).filter(isCdsRelation) : [];
  }

  entityOfCall(call: EntityCall): Entity | undefined {
    if (!call.fieldsKnown) return undefined;
    if (call.kind === 'get') return this.entityOfName(call.first.value);
    const [first] = this.objectsOfCall(call);
    return first && { object: this.index.follow(first).object, kind: call.kind, added: call.associations };
  }

  private entityOfName(name: string): Entity | undefined {
    const call = this.callNamed(name);
    if (call) return this.entityOfCall(call);
    const [first] = this.objectsOfName(name);
    return first && { object: this.index.follow(first).object, kind: name.includes('"') ? 'define' : 'import', added: [] };
  }

  /** The target of an association that `<fields>` adds (§9.4.1 rule 2). */
  targetOf({ target }: AddedAssociation): Entity | undefined {
    if (!target) return undefined;
    return 'call' in target ? this.entityOfCall(target.call) : this.entityOfName(target.name);
  }

  /** The fields of `e` below the structure `path` (`''` for the entity, else with a `.` at its end). */
  fieldsBelow(e: Entity, path: string): EntityField[] {
    const { object: o } = e;
    const fields = new Map<string, EntityField>();
    if (e.kind === 'define') {
      // how a column name with a `.` is mapped is not documented; such a name is no identifier
      if (path === '') for (const column of o.columns ?? []) fields.set(column.name, { name: column.name, object: o, column });
    } else {
      const associations = path === '' ? associationsOf(this.index, o) : [];
      const names = new Set(associations.map((a) => a.relation.name!));
      for (const column of o.columns ?? []) {
        if (!column.name.startsWith(path)) continue;
        const [name, ...rest] = column.name.slice(path.length).split('.');
        const columns = fields.get(name)?.columns ?? [];
        if (!names.has(name)) fields.set(name, rest.length === 0 ? { name, object: o, column } : { name, object: o, columns: [...columns, column] });
      }
      for (const association of associations) fields.set(association.relation.name!, { name: association.relation.name!, object: o, association });
    }
    if (path === '') for (const added of e.added) fields.set(added.name, { name: added.name, object: o, added });
    return [...fields.values()];
  }

  /** Where an association leads: to one instance or several, and the target entity when it is known. */
  private linkOf({ association, added }: EntityField): { several: boolean; target?: Entity } | undefined {
    if (added) return { several: added.several, target: this.targetOf(added) };
    if (!association) return undefined;
    const max = association.relation.cardinality?.targetMax ?? 1;
    const target = association.target && { object: association.target, kind: 'import' as const, added: [] };
    return { several: max === '*' || max > 1, target };
  }

  /** The fields that a name after the receiver of `access`, or a key of its object, may be. */
  fieldsOf(access: FieldAccess): EntityField[] {
    const called = this.entityOfCall(access.call);
    if (!called) return [];
    let entity: Entity = called;
    let path = '';
    for (const step of access.steps) {
      const field: EntityField | undefined = this.fieldsBelow(entity, path).find((f) => f.name === step.name);
      const link: { several: boolean; target?: Entity } | undefined = field && this.linkOf(field);
      if (link) {
        if (step.indexed ? !link.several : link.several && access.instance) return [];
        if (!link.target) return [];
        entity = link.target;
        path = '';
      } else if (field?.columns && !step.indexed) path += `${step.name}.`;
      else return [];
    }
    return this.fieldsBelow(entity, path).filter((f) => IDENTIFIER.test(f.name));
  }

  fieldCard(field: EntityField): string {
    const { index } = this;
    const { object, association, added, columns, column } = field;
    if (column) return columnCard(index, object, column);
    const place = `${referenceText(index, object)}_ · \`${object.path}\``;
    if (association) return [`_Association of ${place}`, objectCard(index, association.target!)].join('\n\n');
    if (added) {
      const target = this.targetOf(added);
      return [`_Association added in \`<fields>\` of ${place}`, ...(target ? [objectCard(index, target.object)] : [])].join('\n\n');
    }
    return [sqlBlock(columns!.map((c, i) => columnLine(c, i === columns!.length - 1, index.commentOf(object, c))).join('\n')), `_Structure of ${place}`].join('\n\n');
  }

  fieldDetail(field: EntityField): string {
    const { index } = this;
    const { object, association, added, columns, column } = field;
    if (added) {
      const target = this.targetOf(added);
      return target ? `association to ${referenceText(index, target.object)}` : 'association';
    }
    const what = association ? `association to ${referenceText(index, association.target!)}` : columns ? `structure · ${columns.length} columns` : column!.type;
    return [what, association ? '' : referenceText(index, object)].filter(Boolean).join(' · ');
  }
}

// ---- fields (§9.4) -------------------------------------------------------------------------------------------------

/** A field of an entity: a column, a structure of several, or an association. */
interface EntityField {
  readonly name: string;
  /** The object that has the field. */
  readonly object: IndexedObject;
  readonly column?: IndexedColumn;
  /** A structure: its columns, named with the whole path. */
  readonly columns?: readonly IndexedColumn[];
  readonly association?: ResolvedRelation;
  /** An association that `<fields>` adds (§9.4.1). */
  readonly added?: AddedAssociation;
}

const IDENTIFIER = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;

/** The associations that a CDS entity declares, with a target of the index. */
const associationsOf = (index: SchemaIndex, o: IndexedObject): readonly ResolvedRelation[] =>
  CDS_LANGUAGES.has(o.language)
    ? index.relationsOf(o).filter((r) => r.source === o && r.relation.kind !== 'foreign-key' && r.relation.name !== undefined && r.target !== undefined)
    : [];

function fieldLocation({ object, association, added, columns, column }: EntityField): WorkspaceLocation {
  // the key in `<fields>`, in the text itself
  if (added) return { start: added.start, end: added.end };
  if (association) return { file: object.file, start: association.relation.start, end: association.relation.end };
  const at = column ?? columns![0];
  return at.nameStart !== undefined && at.nameEnd !== undefined ? { file: object.file, start: at.nameStart, end: at.nameEnd } : nameLocation(object);
}

// ---- completion ----------------------------------------------------------------------------------------------------

export interface EntityCompletion {
  readonly label: string;
  readonly insertText: string;
  readonly filterText: string;
  readonly kind: 'namespace' | 'context' | 'object' | 'field' | 'association';
  readonly detail: string;
  readonly documentation: string;
  readonly start: number;
  /** The end of the replaced text when the item is inserted, and when it replaces what follows the cursor. */
  readonly insertEnd: number;
  readonly replaceEnd: number;
}

interface NameCandidate extends Pick<EntityCompletion, 'label' | 'kind' | 'detail' | 'documentation'> {
  /** The value of the string that names the candidate. */
  readonly value: string;
}

const countOf = (n: number, what: string): string => `${n} ${n === 1 ? what : what.replace(/y$/, 'ie') + 's'}`;

const MAX_LISTED = 20;

/** The card of a namespace or context: its entities. */
function listCard(paths: readonly string[]): string {
  const more = paths.length > MAX_LISTED ? [`- … ${paths.length - MAX_LISTED} more`] : [];
  return [...paths.slice(0, MAX_LISTED).map((p) => `- \`${p}\``), ...more].join('\n');
}

const NO_ENTITIES: ReadonlyMap<string, IndexedObject> = new Map();

/** The CDS entities of the index by namespace, then by path; of several with one name the first. */
function entitiesByNamespace(index: SchemaIndex): Map<string, Map<string, IndexedObject>> {
  const out = new Map<string, Map<string, IndexedObject>>();
  for (const o of index.objects()) {
    if (!isCdsEntity(o) || !o.namespace) continue;
    let entities = out.get(o.namespace);
    if (!entities) out.set(o.namespace, (entities = new Map()));
    if (!entities.has(o.name)) entities.set(o.name, o);
  }
  return out;
}

function namespaceCandidates(index: SchemaIndex): NameCandidate[] {
  return [...entitiesByNamespace(index)].map(([namespace, entities]) => ({
    label: namespace,
    value: namespace,
    kind: 'namespace',
    detail: `CDS namespace · ${countOf(entities.size, 'entity')}`,
    documentation: listCard([...entities.keys()]),
  }));
}

function entityCandidates(index: SchemaIndex, namespace: string): NameCandidate[] {
  const entities = entitiesByNamespace(index).get(namespace) ?? NO_ENTITIES;
  const contexts = new Map<string, string[]>();
  for (const path of entities.keys()) {
    for (let dot = path.indexOf('.'); dot >= 0; dot = path.indexOf('.', dot + 1)) {
      const context = path.slice(0, dot);
      contexts.set(context, [...(contexts.get(context) ?? []), path]);
    }
  }
  return [
    ...[...contexts].map(([context, paths]) => ({
      label: context,
      value: `${context}.`,
      kind: 'context' as const,
      detail: `CDS context · ${countOf(paths.length, 'entity')}`,
      documentation: listCard(paths),
    })),
    ...[...entities].map(([path, o]) => ({ label: path, value: path, kind: 'object' as const, detail: detailOf(index, o), documentation: objectCard(index, o) })),
  ];
}

/** The CDS entities by their full names, for the entity name strings (§9.3). */
function fullNameCandidates(index: SchemaIndex): NameCandidate[] {
  return [...entitiesByNamespace(index)].flatMap(([namespace, entities]) =>
    [...entities].map(([path, o]) => ({ label: `${namespace}::${path}`, value: `${namespace}::${path}`, kind: 'object' as const, detail: detailOf(index, o), documentation: objectCard(index, o) }))
  );
}

const quoted = (name: string): string => `"${name.replace(/"/g, '""')}"`;

function tableCandidates(index: SchemaIndex): NameCandidate[] {
  const out = new Map<string, NameCandidate>();
  for (const o of index.objects()) {
    if (o.kind !== 'table' && o.kind !== 'view') continue;
    const name = fullNameOf(o, index.namespaceOf(o));
    const value = `${o.schema !== null ? `${quoted(o.schema)}.` : ''}${quoted(name)}`;
    if (out.has(value)) continue;
    out.set(value, { label: `${o.schema !== null ? `${o.schema}.` : ''}${name}`, value, kind: 'object', detail: detailOf(index, o), documentation: objectCard(index, o) });
  }
  return [...out.values()];
}

/** `true` when `typed` starts `name`, or the part of it after a `.`, `:` or `/` (§9.3). */
function startsPart(name: string, typed: string): boolean {
  const plain = (s: string): string => s.replace(/"/g, '').toLowerCase();
  const [text, start] = [plain(name), plain(typed)];
  if (text.startsWith(start)) return true;
  for (let i = 1; i < text.length; i++) if (/[.:/]/.test(text[i - 1]) && text.startsWith(start, i)) return true;
  return false;
}

function candidatesOf(index: SchemaIndex, prompt: EntityStringPrompt): NameCandidate[] {
  switch (prompt.kind) {
    case 'namespace':
      return namespaceCandidates(index);
    case 'entity':
      return entityCandidates(index, prompt.namespace ?? '');
    case 'name':
      return fullNameCandidates(index);
    case 'table':
      return tableCandidates(index);
  }
}

function stringCompletions(index: SchemaIndex, prompt: EntityStringPrompt, offset: number): EntityCompletion[] {
  const { head, typed, quote } = prompt;
  return candidatesOf(index, prompt)
    // a context that is typed already adds nothing
    .filter((c) => !(c.kind === 'context' && c.value === head + typed))
    .filter((c) => c.value.startsWith(head) && (head ? c.value.startsWith(head + typed) : startsPart(c.value, typed)))
    .map(({ value, ...c }) => {
      const insertText = encodeString(value.slice(head.length), quote);
      return { ...c, insertText, filterText: insertText, start: prompt.start, insertEnd: offset, replaceEnd: prompt.end };
    });
}

/** The completions at `offset`: names in the strings of an entity call, fields after a `.`, or keys of an object argument. */
export function entityCompletions(text: string, offset: number, index: SchemaIndex): EntityCompletion[] {
  const tokens = scanJsTokens(text);
  const prompt = entityPromptAt(tokens, offset);
  if (prompt) return stringCompletions(index, prompt, offset);
  const calls = findEntityCalls(tokens);
  const access = fieldAccessAt(text, offset, tokens, calls);
  const key = access ? undefined : keyAccessAt(text, offset, tokens, calls);
  const at = access ?? key;
  // a key in quotes is not completed (§9.4.2 rule 3)
  if (!at || key?.quoted) return [];
  const entities = new Entities(index, calls);
  const typed = text.slice(at.start, offset).toLowerCase();
  const present = new Set(key?.present);
  return entities
    .fieldsOf(at)
    .filter((f) => f.name.toLowerCase().startsWith(typed) && !present.has(f.name))
    .map((f) => ({
      label: f.name,
      insertText: f.name,
      filterText: f.name,
      kind: f.association || f.added ? 'association' : 'field',
      detail: entities.fieldDetail(f),
      documentation: entities.fieldCard(f),
      start: at.start,
      insertEnd: offset,
      replaceEnd: at.end,
    }));
}

// ---- hover and definition ------------------------------------------------------------------------------------------

export interface EntityTarget {
  readonly markdown: string;
  /** A location without a file lies in the text itself. */
  readonly locations: readonly WorkspaceLocation[];
  readonly start: number;
  readonly end: number;
}

/** The object or field at `offset`, with its card and where it is defined. */
export function entityTargetAt(text: string, offset: number, index: SchemaIndex): EntityTarget | undefined {
  const tokens = scanJsTokens(text);
  const calls = findEntityCalls(tokens);
  const entities = new Entities(index, calls);
  const string = entityStringAt(tokens, calls, offset);
  if (string) {
    const value = string.name?.argument.value ?? '';
    const objects = string.call ? entities.objectsOfCall(string.call) : string.name.kind === 'table' ? tableObjects(index, value) : entities.objectsOfName(value);
    if (objects.length === 0) return undefined;
    return { markdown: objectCard(index, objects[0]), locations: objectLocations(index, objects), start: string.start, end: string.end };
  }
  const access = fieldAccessAt(text, offset, tokens, calls) ?? keyAccessAt(text, offset, tokens, calls);
  const field = access?.name ? entities.fieldsOf(access).find((f) => f.name === access.name) : undefined;
  if (access && field) return { markdown: entities.fieldCard(field), locations: [fieldLocation(field)], start: access.start, end: access.end };
  const sql = findSqlStrings(text, tokens, calls).find((s) => s.start <= offset && offset <= s.end);
  return sql && readsAsSql(sql) ? sqlTargetAt(sql, offset, index) : undefined;
}

/** A string reads as SQL when it names an object in an object position, or a method runs it (§9.5 rule 2). */
function readsAsSql(s: JsSqlString): boolean {
  return s.runs || readSqlNames(sqlCodeTokens(sqlScriptSymbolsOf(s.value))).objects.length > 0;
}

/** The object or column at `offset` in the SQL string `s`, as in a SQL file (§9.5 rule 3). */
function sqlTargetAt(s: JsSqlString, offset: number, index: SchemaIndex): EntityTarget | undefined {
  const at = valueOffsetOf(s, offset);
  const hover = at === undefined ? null : getWorkspaceHover(s.value, at, index);
  if (at === undefined || !hover) return undefined;
  const place = (start: number, end: number): { start: number; end: number } => ({ start: s.starts[start], end: end === 0 ? s.starts[0] : s.ends[end - 1] });
  const locations = findWorkspaceDefinitions(s.value, at, index).map((l) => (l.file !== undefined ? l : place(l.start, l.end)));
  return { markdown: hover.markdown, locations, ...place(hover.start, hover.end) };
}
