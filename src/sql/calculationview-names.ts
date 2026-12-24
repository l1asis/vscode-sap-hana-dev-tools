/**
 * The names of columns in a calculation view (`.calculationview` `[XSC]`, `.hdbcalculationview` `[XSA]` `[HDI]`
 * `[CLOUD]`), each with the part of the view whose column it is, and Find All References and Rename for the columns of
 * its nodes, which no other file reads. Pure: no `vscode` import.
 * Spec: docs/specs/artifacts/calculationview-schema.md §13, docs/specs/diagnostics/sql-intellisense.md §8.10 (columns).
 */
import { CODE_NODES, OUTPUT_GROUPS, SAME_NAME_NODES } from '../analyzer/calculationview-columns';
import {
  columnObjectNameOf,
  LOCAL_COPY,
  objectOfUri,
  readCalculationView,
  xmlTextOf,
  type CalculationViewDataSource,
  type CalculationViewInput,
  type CalculationViewModel,
  type CalculationViewNode,
} from '../analyzer/calculationview-model';
import { addMapping, addMappings, mappingText } from '../analyzer/calculationview-sources';
import { sourceOf } from '../analyzer/schema-calculationview';
import { normalizeNamePart, type ObjectReference } from '../analyzer/schema-index';
import { codeTokens } from '../analyzer/schema-tokens';
import type { XmlElementNode } from '../analyzer/xml-parser';
import { sqlName, xmlName, xmlSql, type NewName, type SiteEdit, type SiteRange, type WrittenName } from './object-sites';

/** A name, and the element that has it in an attribute or in its text. */
export interface ReadName {
  readonly name: string;
  readonly written: WrittenName;
  readonly element: XmlElementNode;
}

/** Whose column a name is: the view's own, a node's, that of the object of a data source, or of an object named beside it. */
export type ColumnOwner =
  | { readonly kind: 'output' }
  | { readonly kind: 'node'; readonly node: CalculationViewNode }
  | { readonly kind: 'source'; readonly dataSource: CalculationViewDataSource; readonly ref?: ObjectReference }
  | { readonly kind: 'object'; readonly ref: ObjectReference };

export interface CalculationViewColumnName extends ReadName {
  /** Several when the `id` of the part is not unique. */
  readonly owners: readonly ColumnOwner[];
  readonly definition?: true;
  /**
   * The column of a node that reads the column of the same name in its input without a mapping: the edit gives it one, so
   * the node keeps its column.
   */
  readonly unmapped?: { readonly node: CalculationViewNode; readonly input: CalculationViewInput };
  /** The name is in the join of a star join with a dimension, whose columns need the workspace index (`modeled-column-sites.ts`). */
  readonly dimension?: true;
}

export interface CalculationViewNames {
  readonly view: CalculationViewModel;
  readonly names: readonly CalculationViewColumnName[];
  /** The names of the columns that a node has: those it lists, and the targets of its mappings. */
  readonly columnsOf: (node: CalculationViewNode) => ReadonlySet<string>;
}

const OUTPUT: readonly ColumnOwner[] = [{ kind: 'output' }];

/** The attributes of the elements of a node that name one of its columns, by the tag of the element. */
const NODE_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  joinAttribute: ['name'],
  restrictedViewAttribute: ['baseViewAttribute'],
  partitionViewAttributeName: ['id'],
  order: ['byViewAttributeName'],
  filter: ['attributeName'],
  semanticAttributeMapping: ['attribute1', 'attribute2'],
  columnBasedPruningAttribute: ['id'],
  qidColumn: ['id'],
  qidColumnHierarchy: ['id'],
};
/** The elements of a node whose text is the name of one of its columns. */
const NODE_TEXTS: ReadonlySet<string> = new Set(['attributeName', 'partitionAttribute', 'orderAttribute', 'seqColumn', 'noisedColumn']);
/** The elements that define a column of a node: by their `id`, or by their text. */
const NODE_COLUMNS: ReadonlySet<string> = new Set(['viewAttribute', 'calculatedViewAttribute', 'restrictedViewAttribute']);
const NODE_COLUMN_TEXTS: ReadonlySet<string> = new Set(['rankViewAttributeName', 'resultColumn', 'windowFunctionResultColumn']);
/** The elements whose text is an expression over the columns of their scope. */
const EXPRESSIONS: ReadonlySet<string> = new Set(['formula', 'restrictionExpression', 'filter', 'argument', 'functionArgument', 'maskingExpression']);

/** The attributes of the semantics node, the variables and the cubes that name a column of the view, by the tag of the element. */
const OUTPUT_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  attribute: ['attributeName', 'descriptionColumnName'],
  calculatedAttribute: ['descriptionColumnName'],
  unitCurrencyAttribute: ['attributeName'],
  measure: ['baseMeasure'],
  filter: ['attributeName'],
  sortAttribute: ['id'],
  level: ['levelAttribute', 'orderAttribute'],
  attributeParentPair: ['attribute', 'parentAttribute'],
  mdsCubeDimension: ['id'],
  mdsCubeMeasure: ['id'],
};
/** The elements there whose text is the name of a column of the view. */
const OUTPUT_TEXTS: ReadonlySet<string> = new Set(['attributeName', 'attributeRef', 'validFromElement', 'validToElement']);
/** The children of the root that the semantics scope does not cover. */
const OTHER_SCOPES: ReadonlySet<string> = new Set(['dataSources', 'calculationViews', 'layout']);

const child = (element: XmlElementNode, tagName: string): XmlElementNode | undefined => element.children.find((c) => c.tagName === tagName);

/** The name in the attribute `name` of `element`, unless it is empty. */
export function attributeName(text: string, element: XmlElementNode, name: string): ReadName | undefined {
  const attribute = element.attrMap.get(name);
  if (!attribute?.value) return undefined;
  const read = { ...xmlName(text, { start: attribute.valueStart + 1, end: attribute.valueEnd - 1 }), element };
  if (text[attribute.valueStart] !== "'") return read;
  const { written } = read;
  const edit = (length: number, next: NewName): SiteEdit => {
    const e = written.edit(length, next);
    return { ...e, newText: e.newText.replace(/'/g, '&apos;') };
  };
  return { ...read, written: { ...written, edit } };
}

/** The name that is the text of `element`, unless it is empty. */
export function textName(text: string, element: XmlElementNode): ReadName | undefined {
  const { start, end } = xmlTextOf(text, element);
  return end > start ? { ...xmlName(text, { start, end }), element } : undefined;
}

/** A reference to a column of the semantics node may start with a `#`, which is no part of the name. */
function withoutHash(text: string, read: ReadName | undefined): ReadName | undefined {
  if (!read?.name.startsWith('#')) return read;
  return read.name.length > 1 ? { ...xmlName(text, { start: read.written.start + 1, end: read.written.end }), element: read.element } : undefined;
}

/** The columns that the expression in `element` names (calculationview-schema.md §9.4), and what qualifies each one. */
function expressionNames(text: string, element: XmlElementNode): (ReadName & { readonly qualifier?: string })[] {
  const { sql, host } = xmlSql(text, { start: element.openTagEnd, end: element.end }, true);
  const code = codeTokens(sql);
  return code.flatMap((t, i) => {
    if (t.type !== 'qident' || code[i + 1]?.text === '.' || code[i + 1]?.text === '(') return [];
    const qualified = code[i - 1]?.text === '.';
    const before = qualified ? code[i - 2] : undefined;
    if (qualified && before?.type !== 'qident') return [];
    const written = sqlName(sql, [t], host)!.written;
    return [{ name: normalizeNamePart(t.text), written, element, ...(before ? { qualifier: normalizeNamePart(before.text) } : {}) }];
  });
}

/** The names of the columns that `node` lists, and the targets of the mappings of its inputs. */
function columnsOfNode(text: string, node: CalculationViewNode): ReadonlySet<string> {
  const out = new Set<string>();
  for (const { element } of node.inputs) for (const m of element.children) if (m.tagName === 'mapping') out.add(m.attrMap.get('target')?.value ?? '');
  const walk = (element: XmlElementNode): void => {
    if (NODE_COLUMNS.has(element.tagName)) out.add(element.attrMap.get('id')?.value ?? '');
    else if (NODE_COLUMN_TEXTS.has(element.tagName)) out.add(textName(text, element)?.name ?? '');
    if (element.tagName !== 'input') element.children.forEach(walk);
  };
  node.element.children.forEach(walk);
  out.delete('');
  return out;
}

class NameReader {
  readonly names: CalculationViewColumnName[] = [];
  private readonly outputs = new Set<string>();
  private readonly known = new Map<CalculationViewNode, ReadonlySet<string>>();

  constructor(
    private readonly text: string,
    private readonly view: CalculationViewModel
  ) {}

  readonly columnsOf = (node: CalculationViewNode): ReadonlySet<string> => {
    let columns = this.known.get(node);
    if (!columns) this.known.set(node, (columns = columnsOfNode(this.text, node)));
    return columns;
  };

  read(): CalculationViewNames {
    const { view } = this;
    for (const group of view.semantics?.element.children ?? []) {
      if (OUTPUT_GROUPS.has(group.tagName)) for (const c of group.children) this.outputs.add(c.attrMap.get('id')?.value ?? '');
    }
    // what a dimension gives, as far as the file names it
    for (const d of view.semantics?.sharedDimensions ?? []) for (const c of d.columns) if (!c.hidden) this.outputs.add(c.alias ?? c.name);
    this.outputs.delete('');
    for (const dataSource of view.dataSources) this.dataSource(dataSource);
    for (const node of view.nodes) this.node(node);
    for (const c of view.root?.children ?? []) if (!OTHER_SCOPES.has(c.tagName)) this.semantics(c);
    this.dimensions();
    return { view, names: this.names, columnsOf: this.columnsOf };
  }

  private add(read: ReadName | undefined, owners: readonly ColumnOwner[], extra: Pick<CalculationViewColumnName, 'definition' | 'unmapped' | 'dimension'> = {}): void {
    if (read && owners.length > 0) this.names.push({ name: read.name, written: read.written, element: read.element, owners, ...extra });
  }

  private ownerOf(part: CalculationViewDataSource | CalculationViewNode): ColumnOwner {
    if (part.kind === 'node') return { kind: 'node', node: part };
    const ref = sourceOf(part)?.target;
    return { kind: 'source', dataSource: part, ...(ref ? { ref } : {}) };
  }

  /** The parts that have the `id` `id`. */
  private partsOf(id: string): ColumnOwner[] {
    return [...this.view.dataSources, ...this.view.nodes].filter((p) => p.id === id && id !== '').map((p) => this.ownerOf(p));
  }

  private inputOwners(input: CalculationViewInput | undefined): ColumnOwner[] {
    return (input?.targets ?? []).map((t) => this.ownerOf(t));
  }

  private dataSource(part: CalculationViewDataSource): void {
    const owner = [this.ownerOf(part)];
    this.add(attributeName(this.text, part.element, 'clientColumn'), owner);
    for (const c of child(part.element, 'viewAttributes')?.children ?? []) this.add(attributeName(this.text, c, 'id'), owner);
  }

  // ---- nodes ---------------------------------------------------------------------------------------------------------

  private node(node: CalculationViewNode): void {
    const { text } = this;
    const own: ColumnOwner[] = [{ kind: 'node', node }];
    const { inputs, element } = node;
    /** A name of the node is one of its columns, else one of its only input. */
    const scope = (name: string): ColumnOwner[] => (inputs.length !== 1 || this.columnsOf(node).has(name) ? own : this.inputOwners(inputs[0]));
    const use = (read: ReadName | undefined): void => this.add(read, read ? scope(read.name) : []);

    // the text table of a text join is its right input
    if (inputs.length === 2) this.add(attributeName(text, element, 'languageColumn'), this.inputOwners(inputs[1]));
    for (const input of inputs) {
      for (const m of input.element.children) {
        if (m.tagName !== 'mapping') continue;
        this.add(attributeName(text, m, 'target'), own);
        this.add(attributeName(text, m, 'source'), this.inputOwners(input));
      }
    }
    const walk = (e: XmlElementNode): void => {
      const { tagName } = e;
      if (tagName === 'input' || tagName === 'definition') return;
      if (NODE_COLUMNS.has(tagName)) {
        const id = attributeName(text, e, 'id');
        this.add(id, own, { definition: true });
        if (id && tagName === 'viewAttribute') this.unmapped(node, id);
      } else if (NODE_COLUMN_TEXTS.has(tagName)) this.add(textName(text, e), own, { definition: true });
      else if (NODE_TEXTS.has(tagName)) use(textName(text, e));
      else if (EXPRESSIONS.has(tagName)) expressionNames(text, e).forEach((n) => n.qualifier === undefined && use(n));
      else if (tagName === 'joinExpression') {
        for (const n of expressionNames(text, e)) {
          if (n.qualifier === undefined) use(n);
          else this.add(n, inputs.filter((i) => i.targetId === n.qualifier).slice(0, 1).flatMap((i) => this.inputOwners(i)));
        }
      }
      for (const a of NODE_ATTRIBUTES[tagName] ?? []) use(attributeName(text, e, a));
      e.children.forEach(walk);
    };
    element.children.forEach(walk);
  }

  /** The read of the column `id` of `node` when it has no mapping (calculationview-schema.md §9.3). */
  private unmapped(node: CalculationViewNode, { name, written, element }: ReadName): void {
    const [input] = node.inputs;
    if (!SAME_NAME_NODES.has(node.type) || node.inputs.length !== 1) return;
    if (input.element.children.some((m) => m.tagName === 'mapping' && m.attrMap.get('target')?.value === name)) return;
    const edit = (_: number, next: NewName): SiteEdit => addMapping(this.text, input.element, name, next.name);
    const addition = { at: input.element.start, element: (next: NewName) => mappingText(name, next.name), edit: (mappings: readonly string[]) => addMappings(this.text, input.element, mappings) };
    this.add({ name, written: { ...written, edit, addition }, element }, this.inputOwners(input), { unmapped: { node, input } });
  }

  // ---- the semantics node, the variables, the cubes ------------------------------------------------------------------

  /** Whose column a name of the semantics node is: its own come first, then those of the node it reads (§9.2). */
  private semanticsOwners(name: string): readonly ColumnOwner[] {
    // with a copy `<name>$local` of the join column, the name is that of the dimension's
    if (this.outputs.has(name) || this.outputs.has(`${name}$local`)) return OUTPUT;
    const { semantics, output, nodes } = this.view;
    if (output && this.columnsOf(output).has(name)) return [{ kind: 'node', node: output }];
    // a view without nodes reads its data source; any other name is a column of a shared dimension
    return !output && nodes.length === 0 && semantics?.id ? this.partsOf(semantics.id) : OUTPUT;
  }

  private semantics(element: XmlElementNode): void {
    const { text } = this;
    const use = (read: ReadName | undefined): void => {
      const n = withoutHash(text, read);
      if (n) this.add(n, this.semanticsOwners(n.name));
    };
    const walk = (e: XmlElementNode): void => {
      const { tagName, parent } = e;
      if (parent && parent.parent === this.view.semantics?.element && OUTPUT_GROUPS.has(parent.tagName)) {
        this.add(attributeName(text, e, 'id'), OUTPUT, { definition: true });
      }
      if (tagName === 'keyMapping' || tagName === 'measureMapping') this.add(attributeName(text, e, 'columnName'), this.partsOf(e.attrMap.get('columnObjectName')?.value ?? ''));
      else if (tagName === 'derivationRule') return this.derivation(e);
      else if (tagName === 'associatedAttributeNames' || tagName === 'associatedAttributeFeatures') return;
      else if (tagName === 'attributeRef' && parent?.parent?.tagName === 'logicalJoin') this.joinColumn(e);
      else if (tagName === 'attribute' && parent?.tagName === 'valueDomain') use(attributeName(text, e, 'name'));
      else if (OUTPUT_TEXTS.has(tagName)) use(textName(text, e));
      else if (EXPRESSIONS.has(tagName)) expressionNames(text, e).forEach((n) => n.qualifier === undefined && use(n));
      for (const a of OUTPUT_ATTRIBUTES[tagName] ?? []) use(attributeName(text, e, a));
      this.external(e);
      e.children.forEach(walk);
    };
    walk(element);
  }

  /** The join column of the fact data in a star join: `<column>$local`, whose file may leave the end out (§12.1). */
  private joinColumn(e: XmlElementNode): void {
    const n = withoutHash(this.text, textName(this.text, e));
    if (n && (this.outputs.has(n.name) || LOCAL_COPY.test(n.name))) this.add(n, OUTPUT);
  }

  /** The columns of the dimensions of a star join, and their names in the view (§12.1). */
  private dimensions(): void {
    const { text } = this;
    for (const { element, target, columns } of this.view.semantics?.sharedDimensions ?? []) {
      const owner: ColumnOwner[] = target ? [{ kind: 'object', ref: target }] : [];
      for (const names of element.children) if (names.tagName === 'associatedAttributeNames') for (const e of names.children) this.add(textName(text, e), owner, { dimension: true });
      for (const c of columns) {
        this.add(attributeName(text, c.element, 'attributeName'), owner, { dimension: true });
        this.add(attributeName(text, c.element, 'alias'), OUTPUT, { dimension: true });
      }
    }
  }

  /** The table, view or procedure that a parameter takes its value from (§7.2). */
  private derivation(rule: XmlElementNode): void {
    const { text } = this;
    const result = child(rule, 'resultColumn');
    const table = result && columnObjectNameOf(result)?.target;
    if (table) for (const e of rule.children) if (e.tagName === 'resultColumn' || e.tagName === 'columnFilter') this.add(attributeName(text, e, 'columnName'), [{ kind: 'object', ref: table }]);
    this.beside(child(rule, 'resourceUri'), child(rule, 'resultElementName'));
  }

  /** The view or table that gives the values of a variable (§7.1). */
  private external(e: XmlElementNode): void {
    this.beside(child(e, 'externalLikeStructureName'), child(e, 'externalLikeElementName'));
  }

  /** The column in the text of `column`, of the object that the text of `object` names. */
  private beside(object: XmlElementNode | undefined, column: XmlElementNode | undefined): void {
    const ref = object && objectOfUri(textName(this.text, object)?.name ?? '');
    if (ref && column) this.add(textName(this.text, column), [{ kind: 'object', ref }]);
  }
}

/** The names of columns in the calculation view `text`, whose model is `view`. Damaged XML gives those of what the parser recovers. */
export const readCalculationViewNames = (text: string, view: CalculationViewModel = readCalculationView(text)): CalculationViewNames => new NameReader(text, view).read();

// ---- the columns of the nodes --------------------------------------------------------------------------------------

export const NODE_COLUMN_MESSAGES = {
  code: (name: string, node: string): string => `'${name}' comes from the code of the node '${node}'. Rename it there first.`,
  exists: (name: string, node: string): string => `'${name}' is already a column of the node '${node}'.`,
} as const;

/** A column of a node of one calculation view. */
export interface NodeColumn {
  /** The `id` of the node. */
  readonly node: string;
  /** The offset of its element. */
  readonly start: number;
  readonly column: string;
  readonly range: SiteRange;
  readonly placeholder: string;
}

const covers = (r: SiteRange, offset: number): boolean => offset >= r.start && offset <= r.end;
const isNode = (o: ColumnOwner, start: number): boolean => o.kind === 'node' && o.node.element.start === start;

/** The column of a node that the name at `offset` stands for. */
export function nodeColumnAt(text: string, { names, columnsOf }: CalculationViewNames, offset: number): NodeColumn | undefined {
  for (const { name, written, owners, unmapped } of names) {
    const [owner] = owners;
    if (unmapped || !covers(written, offset) || owners.length !== 1 || owner.kind !== 'node' || !columnsOf(owner.node).has(name)) continue;
    const range = written.part(name.length);
    return { node: owner.node.id, start: owner.node.element.start, column: name, range, placeholder: text.slice(range.start, range.end) };
  }
  return undefined;
}

/** The names of the column `target`; without its definitions unless `includeDeclaration`. */
export function nodeColumnPlaces({ names }: CalculationViewNames, target: NodeColumn, includeDeclaration: boolean): SiteRange[] {
  const found = names.filter((n) => n.name === target.column && n.owners.some((o) => isNode(o, target.start)) && (includeDeclaration || !n.definition));
  return found.map(({ written: { start, end } }) => ({ start, end })).sort((a, b) => a.start - b.start);
}

/** Where the node of `target` defines it. */
export function nodeColumnDefinitions({ names }: CalculationViewNames, target: NodeColumn): SiteRange[] {
  return names.filter((n) => n.definition && n.name === target.column && n.owners.some((o) => isNode(o, target.start))).map((n) => n.written.part(n.name.length));
}

/** Why the column of the node can't be renamed: a script or a function gives it. */
export function nodeColumnRefusal({ view }: CalculationViewNames, target: NodeColumn): string | undefined {
  const node = view.nodes.find((n) => n.element.start === target.start);
  return node && CODE_NODES.has(node.type) ? NODE_COLUMN_MESSAGES.code(target.column, target.node) : undefined;
}

/** The edits that give the column `target` of a node the name `next`; `several`: another part has the `id` that the name uses. */
export function renameNodeColumn(text: string, { view, names, columnsOf }: CalculationViewNames, target: NodeColumn, next: string): { readonly edits: readonly (SiteEdit & { readonly several?: true })[] } | { readonly error: string } {
  const node = view.nodes.find((n) => n.element.start === target.start);
  if (node && columnsOf(node).has(next)) return { error: NODE_COLUMN_MESSAGES.exists(next, target.node) };
  const edits = new Map<number, SiteEdit & { several?: true }>();
  for (const n of names) {
    if (n.name !== target.column) continue;
    // the node goes on reading the column of its input under the old name
    if (n.unmapped?.node === node) {
      const e = addMapping(text, n.unmapped!.input.element, next, target.column);
      edits.set(e.start, e);
    } else if (n.owners.some((o) => isNode(o, target.start))) {
      const e = n.written.edit(n.name.length, { name: next });
      if (!edits.has(e.start)) edits.set(e.start, { ...e, ...(n.owners.length > 1 ? { several: true as const } : {}) });
    }
  }
  return { edits: [...edits.values()].sort((a, b) => a.start - b.start) };
}

// ---- what edits change ---------------------------------------------------------------------------------------------

/** Keeps the owners of a name apart, also in the text after an edit, where the parts keep their order. */
function ownerKey({ owners }: CalculationViewColumnName, { nodes, dataSources }: CalculationViewModel): string {
  return owners.map((o) => (o.kind === 'node' ? `node ${nodes.indexOf(o.node)}` : o.kind === 'source' ? `source ${dataSources.indexOf(o.dataSource)}` : o.kind)).join(' ');
}

/**
 * The offset of the first name `old` or `next` in the view `before` that names the column of another part in `after`,
 * the text with the edits, or `undefined`. `shift`: where an offset of `before` is after the edits.
 */
export function misreadName(before: CalculationViewNames, after: string, shift: (offset: number) => number, old: string, next: string): number | undefined {
  const later = readCalculationViewNames(after);
  const byStart = new Map(later.names.filter((n) => !n.unmapped).map((n) => [n.written.start, n]));
  for (const n of before.names) {
    if (n.unmapped || (n.name !== old && n.name !== next)) continue;
    const now = byStart.get(shift(n.written.start));
    if (!now || ownerKey(now, later.view) !== ownerKey(n, before.view)) return n.written.start;
  }
  return undefined;
}
