/**
 * What each part of the calculation view graph contains, as the sections of the details panel, and the columns with
 * what they read, for the lineage: taken from the models of the analyzer. Pure: imports no `vscode` API.
 * Spec: docs/specs/diagnostics/calculation-view-graph.md §9, §10.
 */
import { originsOf, readCalculationViewColumns, type CalculationViewColumn, type CalculationViewRead } from '../analyzer/calculationview-columns';
import type { CalculationViewDataSource, CalculationViewInput, CalculationViewModel, CalculationViewNode } from '../analyzer/calculationview-model';
import { noColumn, type CertainSourceReader } from '../analyzer/calculationview-sources';
import { countedBy, expressionOf, settingsOf, variablesOf, type CalculationViewSettings, type StatedValue } from '../analyzer/calculationview-settings';
import { typeOf } from '../analyzer/schema-calculationview';
import type { XmlElementNode } from '../analyzer/xml-parser';
import { factsOf } from '../sql/input-parameters';
import { cardinalityWords, joinTypeWords, uniqueIds, type CalculationViewGraph } from './calculation-view-graph';
import { columnUsesOf, type ColumnUse } from './calculation-view-uses';

/** A line of the panel: what one element or attribute of the file states. */
export interface DetailEntry {
  /** Stays while the part, the section and the name do. That of a column is its key in `columns`. */
  readonly id: string;
  readonly label: string;
  /** Words after the label. */
  readonly detail?: string;
  /** An expression, as the file has it. */
  readonly code?: string;
  /** Why paths of the column end without a source (§9.4), one per line. */
  readonly problem?: string;
  readonly start: number;
  readonly end: number;
}

export interface DetailSection {
  readonly title: string;
  readonly entries: readonly DetailEntry[];
  readonly note?: string;
}

/** A column with what it reads one step below, by the `id`s of the columns and of the lines of the graph. */
export interface GraphColumn {
  readonly part: string;
  readonly name: string;
  readonly code?: string;
  readonly reads: readonly { readonly column: string; readonly lines: readonly string[] }[];
  /** What ends a path here and is no source: a constant, code, or a reason of §9.4, which is a `problem`. */
  readonly ends: readonly { readonly text: string; readonly problem?: true; readonly lines: readonly string[] }[];
  readonly uses: readonly GraphColumnUse[];
}

/** What uses a column and makes no other column from it (§10.3): an entry of the path up. */
export interface GraphColumnUse extends DetailEntry {
  /** The lines from the part of the column to the part that uses it; none inside a part. */
  readonly lines: readonly string[];
}

export interface CalculationViewDetails {
  /** By the `id` of the part. */
  readonly parts: Readonly<Record<string, readonly DetailSection[]>>;
  /** By the `id` of their entries. */
  readonly columns: Readonly<Record<string, GraphColumn>>;
}

type Unknown = Extract<CalculationViewRead, { kind: 'unknown' }>;
type SourceRead = Pick<Extract<CalculationViewRead, { kind: 'source' }>, 'dataSource' | 'name' | 'element'>;

const NO_NAME = '(no id)';
const JOIN_NODES: ReadonlySet<string> = new Set(['Calculation:JoinView', 'Calculation:NonEquiJoinView', 'Calculation:StarJoinView']);

const valueOf = (element: XmlElementNode, name: string): string => element.attrMap.get(name)?.value ?? '';
const switchWords = (value: string): string => (value === 'true' ? 'yes' : value === 'false' ? 'no' : value);
const constantWords = (value: string | null): string => (value === null ? 'null' : `'${value}'`);

/**
 * The details of `view`, the model of the XML `text`, for the parts of its `graph`. `certain`: the objects of the data
 * sources in the workspace index, which columns are checked against (§9.4).
 */
export function calculationViewDetails(text: string, view: CalculationViewModel, graph: CalculationViewGraph, certain: CertainSourceReader = () => undefined): CalculationViewDetails {
  const read = readCalculationViewColumns(text, view);
  const { nodes, output } = read;
  const unique = uniqueIds([...graph.parts, ...graph.lines].map((p) => p.id));
  const partByStart = new Map(graph.parts.filter((p) => p.kind !== 'missing').map((p) => [p.start, p]));
  const partOf = (element: XmlElementNode): string => partByStart.get(element.start)!.id;
  const labels = new Map(graph.parts.map((p) => [p.id, p.label]));
  const semantics = view.semantics && partOf(view.semantics.element);
  const linesTo = new Map<string, CalculationViewGraph['lines'][number][]>();
  for (const line of graph.lines) linesTo.set(line.to, [...(linesTo.get(line.to) ?? []), line]);

  const parts: Record<string, DetailSection[]> = Object.fromEntries(graph.parts.map((p) => [p.id, []]));
  const section = (part: string, title: string, entries: readonly DetailEntry[], note?: string): void => {
    if (entries.length > 0 || note) parts[part].push({ title, entries, ...(note ? { note } : {}) });
  };
  const entry = (part: string, group: string, label: string, at: { readonly start: number; readonly end: number }, more: Pick<DetailEntry, 'detail' | 'code'> = {}, name = label): DetailEntry => ({
    id: unique(`${part}/${group}:${name}`),
    label,
    ...more,
    start: at.start,
    end: at.end,
  });

  // ---- the columns and their identities

  const partOfColumn = (column: CalculationViewColumn): string => (column.node ? partOf(column.node.element) : semantics!);
  const columnIds = new Map<CalculationViewColumn, string>();
  const allColumns = [...[...nodes.values()].flat(), ...output];
  for (const column of allColumns) columnIds.set(column, unique(`${partOfColumn(column)}/column:${column.name}`));

  /** The columns that the view reads from a data source, or uses otherwise, each with the first element that names it and its readers. */
  const sourceColumns = new Map<CalculationViewDataSource, Map<string, { readonly id: string; readonly element: XmlElementNode; readonly readers: Set<string> }>>();
  const sourceColumn = (read: SourceRead, reader: string): string => {
    let columns = sourceColumns.get(read.dataSource);
    if (!columns) sourceColumns.set(read.dataSource, (columns = new Map()));
    let column = columns.get(read.name);
    if (!column) columns.set(read.name, (column = { id: unique(`${partOf(read.dataSource.element)}/column:${read.name}`), element: read.element, readers: new Set() }));
    column.readers.add(reader);
    return column.id;
  };
  /** Why the column `name` of a data source is none; `undefined` for one that its object has, or may have. */
  const missingIn = (dataSource: CalculationViewDataSource, name: string): string | undefined => {
    const source = certain(dataSource);
    return source && !source.columns.has(name) ? noColumn(source, name) : undefined;
  };

  // ---- the way of a read through the graph

  /** The input through which a column of a node reads: that of its mapping, or the only one for the same name. */
  const inputOf = ({ node, element, kind }: CalculationViewColumn, read: CalculationViewRead): CalculationViewInput | undefined =>
    node?.inputs.find((i) => i.element === read.element || i.element === read.element.parent) ?? (kind === 'mapped' && read.element === element && node?.inputs.length === 1 ? node.inputs[0] : undefined);
  /** The lines of the graph that a read goes along; none inside a node, and none where the input is not reached. */
  const linesOf = (column: CalculationViewColumn, read: CalculationViewRead): string[] => {
    if (read.kind === 'constant' || (read.kind === 'unknown' && read.reason === 'unmapped')) return [];
    const to = linesTo.get(partOfColumn(column)) ?? [];
    if (!column.node) {
      if (read.kind === 'unknown') return valueOf(read.element, 'columnObjectName') === view.semantics?.id ? to.filter((l) => !l.dimension).map((l) => l.id) : [];
      const from = read.kind === 'source' ? partOf(read.dataSource.element) : partOfColumn(read.column);
      return to.filter((l) => l.from === from).map((l) => l.id);
    }
    const input = inputOf(column, read);
    return input ? to.filter((l) => l.start === input.element.start).map((l) => l.id) : [];
  };

  /** Why a path ends at `read` of `column` (§9.4). */
  const reasonOf = (column: CalculationViewColumn, read: Unknown): string => {
    // an expression of the semantics node also names the columns of the output node
    const own = column.node ? labels.get(partOfColumn(column))! : 'the view';
    const input = inputOf(column, read);
    // what the read looks into: an input, the part that a mapping of the semantics node names, or the own columns
    const targetId = input ? input.targetId : valueOf(read.element, 'columnObjectName');
    const below = targetId || own;
    switch (read.reason) {
      case 'unmapped':
        if (read.element.tagName === 'input') return `the input ${input?.targetId || NO_NAME} does not map it`;
        return column.kind === 'calculated' ? 'no expression' : column.kind === 'restricted' ? 'no base column' : 'no mapping';
      case 'missing-input':
        return targetId ? `nothing in the file has the id "${targetId}"` : 'its input has no id';
      case 'missing-column':
        return `${below} has no column "${read.name ?? column.name}"`;
      case 'ambiguous': {
        const several = targetId && [...view.dataSources, ...view.nodes].filter((p) => p.id === targetId).length > 1;
        return `"${several ? targetId : (read.name ?? column.name)}" is used more than once`;
      }
      case 'code':
        return `made by the code of ${below}`;
      case 'cycle':
        return 'its path comes back to itself';
    }
  };

  const columns: Record<string, GraphColumn & { readonly uses: GraphColumnUse[] }> = {};
  /** The column in which a path ends, by the element that says so: `originsOf` gives the element alone. */
  const endsAt = new Map<XmlElementNode, { readonly column: CalculationViewColumn; readonly read: Unknown }[]>();
  for (const column of allColumns) {
    const part = partOfColumn(column);
    const reads: GraphColumn['reads'][number][] = [];
    const ends: GraphColumn['ends'][number][] = [];
    for (const read of column.reads) {
      const lines = linesOf(column, read);
      if (read.kind === 'column') reads.push({ column: columnIds.get(read.column)!, lines });
      else if (read.kind === 'source') reads.push({ column: sourceColumn(read, labels.get(part)!), lines });
      else if (read.kind === 'constant') ends.push({ text: `${constantWords(read.value)} for the input ${inputOf(column, read)?.targetId || NO_NAME}`, lines });
      else {
        endsAt.set(read.element, [...(endsAt.get(read.element) ?? []), { column, read }]);
        ends.push({ text: reasonOf(column, read), ...(read.reason === 'code' ? {} : { problem: true as const }), lines });
      }
    }
    const code = expressionOf(text, column);
    columns[columnIds.get(column)!] = { part, name: column.name, ...(code !== undefined ? { code } : {}), reads, ends, uses: [] };
  }

  // ---- what else uses a column (§10.3)

  /** The `id` of the column that `use` names; of several with the name, the one that is meant is not known. */
  const usedColumn = ({ owner, name, element }: ColumnUse, reader: string | undefined): string | undefined => {
    if (owner.kind === 'source') return reader === undefined ? undefined : sourceColumn({ dataSource: owner.dataSource, name, element }, labels.get(reader)!);
    const found = ((owner.kind === 'node' ? nodes.get(owner.node) : output) ?? []).filter((c) => c.name === name);
    return found.length === 1 ? columnIds.get(found[0]) : undefined;
  };
  // after the reads: the first of them stands for a column of a data source
  const uses = columnUsesOf(text, view, read).flatMap((use) => {
    const reader = use.node ? partOf(use.node.element) : semantics;
    const id = usedColumn(use, reader);
    return id === undefined ? [] : [{ id, use, reader }];
  });
  for (const [source, found] of sourceColumns) {
    for (const [name, { id }] of found) {
      const missing = missingIn(source, name);
      columns[id] = { part: partOf(source.element), name, reads: [], ends: missing ? [{ text: missing, problem: true, lines: [] }] : [], uses: [] };
    }
  }
  for (const { id, use, reader } of uses) {
    const { label, code, element } = use;
    const { part } = columns[id];
    const elsewhere = reader !== undefined && reader !== part;
    const detail = [...(use.detail ? [use.detail] : []), ...(elsewhere ? [`in ${labels.get(reader)}`] : [])].join(' \u00b7 ');
    /** The line of a mapping is that of its input, of a join with a dimension its own; another use can go along each line between the parts. */
    const along = (l: CalculationViewGraph['lines'][number]): boolean =>
      elsewhere ? l.from === part && (element.tagName !== 'mapping' || l.start === element.parent?.start) : l.dimension === true && l.start <= element.start && element.end <= l.end;
    const lines = (linesTo.get(reader ?? part) ?? []).filter(along).map((l) => l.id);
    columns[id].uses.push({ ...entry(id, 'use', label, element, { ...(detail ? { detail } : {}), ...(code ? { code } : {}) }), lines });
  }

  /** Every reason for which a path of the column ends without a source, with the place when that is another column. */
  const problemOf = (column: CalculationViewColumn): string | undefined => {
    const reasons = originsOf(column).flatMap((origin) => {
      if (origin.kind === 'constant' || (origin.kind === 'unknown' && origin.reason === 'code')) return [];
      if (origin.kind === 'unknown' && origin.reason === 'cycle') return [reasonOf(column, origin)];
      const missing = origin.kind === 'source' ? missingIn(origin.dataSource, origin.name) : undefined;
      if (origin.kind === 'source' && !missing) return [];
      const at =
        origin.kind === 'source'
          ? [...reaches(column)].filter((c) => c.reads.some((r) => r.kind === 'source' && r.dataSource === origin.dataSource && r.name === origin.name)).map((c) => ({ column: c, reason: missing! }))
          : (endsAt.get(origin.element) ?? []).filter((e) => e.read.reason === origin.reason && reaches(column).has(e.column)).map((e) => ({ column: e.column, reason: reasonOf(e.column, e.read) }));
      // one input can leave out several columns, one expression can name several that are missing
      const own = at.filter((e) => e.column === column);
      return (own.length > 0 ? own : at).map((e) => (e.column === column ? '' : `${labels.get(partOfColumn(e.column))}.${e.column.name}: `) + e.reason);
    });
    return reasons.length > 0 ? [...new Set(reasons)].join('\n') : undefined;
  };
  const reached = new Map<CalculationViewColumn, ReadonlySet<CalculationViewColumn>>();
  const reaches = (column: CalculationViewColumn): ReadonlySet<CalculationViewColumn> => {
    let found = reached.get(column);
    if (!found) {
      const all = new Set([column]);
      for (const c of all) for (const r of c.reads) if (r.kind === 'column') all.add(r.column);
      reached.set(column, (found = all));
    }
    return found;
  };

  const columnEntry = (column: CalculationViewColumn): DetailEntry => {
    const { element, kind, name, aggregation, reads } = column;
    const id = columnIds.get(column)!;
    const counted = countedBy(column);
    const below = !column.node && kind === 'mapped' && (reads[0]?.kind === 'column' ? reads[0].column.name : reads[0]?.kind === 'source' ? reads[0].name : name);
    const base = kind === 'restricted' && (valueOf(element, 'baseViewAttribute') || valueOf(element, 'baseMeasure'));
    const detail = [
      ...(below && below !== name ? [`from ${below}`] : []),
      ...(typeOf(element) ? [typeOf(element)] : []),
      ...(aggregation && aggregation !== 'none' && !counted ? [aggregation] : []),
      ...(counted ? [`counter of ${counted.join(', ') || 'nothing'}`] : kind === 'calculated' ? ['calculated'] : base ? [`restricted from ${base}`] : kind === 'restricted' ? ['restricted'] : []),
      ...(valueOf(element, 'hidden') === 'true' ? ['hidden'] : []),
    ].join(' \u00b7 ');
    const problem = problemOf(column);
    const { code } = columns[id];
    return { id, label: name, ...(detail ? { detail } : {}), ...(code !== undefined ? { code } : {}), ...(problem ? { problem } : {}), start: element.start, end: element.end };
  };

  // ---- the sections of each part (§9.2)

  for (const source of view.dataSources) {
    const part = partOf(source.element);
    section(part, 'Object', source.objects.map((o) => entry(part, 'object', o.name, o, o.target?.schema ? { detail: o.target.schema } : {})));
    section(
      part,
      'Columns that the view reads',
      [...(sourceColumns.get(source) ?? [])].map(([name, { id, element, readers }]) => {
        const problem = missingIn(source, name);
        return { id, label: name, detail: `read by ${[...readers].join(', ')}`, ...(problem ? { problem } : {}), start: element.start, end: element.end };
      })
    );
  }

  const filterSection = (part: string, { filters }: CalculationViewSettings): void =>
    section(part, 'Filter', filters.map((f) => entry(part, 'filter', f.column ?? '', f, f.column === undefined ? { code: f.text } : { detail: f.text })));

  const setting = (part: string, label: string, value: StatedValue | undefined, toWords: (value: string) => string): DetailEntry[] =>
    value ? [entry(part, 'join', label, value, { detail: toWords(value.text) })] : [];
  /** The cardinality, or that `element` states none. */
  const cardinalityEntry = (part: string, value: StatedValue | undefined, element: XmlElementNode): DetailEntry[] =>
    value ? setting(part, 'Cardinality', value, cardinalityWords) : [entry(part, 'join', 'Cardinality', { start: element.start, end: element.openTagEnd }, { detail: 'not set' })];

  const joinSection = (part: string, node: CalculationViewNode, own: readonly CalculationViewColumn[], s: CalculationViewSettings): void => {
    if (!JOIN_NODES.has(node.type) && !s.joinType && s.joinAttributes.length === 0) return;
    /** `A.ID = B.KEY`: the columns that the inputs map to the join column. */
    const joined = (name: string): string =>
      own
        .filter((c) => c.name === name)
        .flatMap((c) => c.reads.flatMap((r) => (r.element.tagName === 'mapping' && valueOf(r.element, 'source') ? [`${inputOf(c, r)?.targetId || NO_NAME}.${valueOf(r.element, 'source')}`] : [])))
        .join(' = ');
    section(part, 'Join', [
      ...setting(part, 'Type', s.joinType, joinTypeWords),
      ...(s.cardinality || node.type === 'Calculation:JoinView' ? cardinalityEntry(part, s.cardinality, node.element) : []),
      ...setting(part, 'Language column', s.languageColumn, (v) => v),
      ...setting(part, 'Optimize join columns', s.optimizeJoinColumns, switchWords),
      ...setting(part, 'Dynamic join', s.dynamic, switchWords),
      ...s.joinAttributes.map((a) => entry(part, 'join column', a.text, a, joined(a.text) ? { detail: joined(a.text) } : {})),
      ...(s.joinExpression ? [entry(part, 'join', 'Condition', s.joinExpression, { code: s.joinExpression.text })] : []),
    ]);
  };

  for (const [node, own] of nodes) {
    const part = partOf(node.element);
    const settings = settingsOf(text, node.element);
    joinSection(part, node, own, settings);
    section(part, node.type === 'Calculation:WindowFunctionView' ? 'Window' : 'Rank', [
      ...settings.partitionBy.map((p) => entry(part, 'order', 'Partition by', p, { detail: p.text }, `partition ${p.text}`)),
      ...settings.orderBy.map((o) => entry(part, 'order', 'Order by', o, { detail: o.text + (o.descending ? ' descending' : '') }, `order ${o.text}`)),
      ...(settings.threshold ? [entry(part, 'order', 'Threshold', settings.threshold, { detail: settings.threshold.text === 'all' ? 'all rows' : settings.threshold.text })] : []),
    ]);
    filterSection(part, settings);
    section(part, 'Columns', own.map(columnEntry));
    for (const input of node.inputs) {
      const mappings = input.element.children.filter((c) => c.tagName === 'mapping');
      // a column that reads the input without a mapping: the element that states the read is its own
      const sameName = own.filter((c) => c.kind === 'mapped' && c.reads.some((r) => r.element === c.element && linesOf(c, r).length > 0)).length;
      const name = input.targetId || NO_NAME;
      section(
        part,
        `Input ${name}`,
        mappings.map((m) => {
          const constant = valueOf(m, 'xsi:type') === 'Calculation:ConstantAttributeMapping';
          const from = constant ? constantWords(valueOf(m, 'null') === 'true' ? null : (m.attrMap.get('value')?.value ?? null)) : valueOf(m, 'source') || NO_NAME;
          return entry(part, `input ${name}`, `${from} \u2192 ${valueOf(m, 'target') || NO_NAME}`, m);
        }),
        sameName > 0 ? `${sameName} column${sameName === 1 ? ' has' : 's have'} no mapping: the same name in the input` : undefined
      );
    }
  }

  if (view.semantics && semantics !== undefined) {
    filterSection(semantics, settingsOf(text, view.semantics.element));
    const isAttribute = (c: CalculationViewColumn): boolean => /attributes$/i.test(c.element.parent?.tagName ?? '');
    section(semantics, 'Attributes', output.filter(isAttribute).map(columnEntry));
    section(semantics, 'Measures', output.filter((c) => !isAttribute(c)).map(columnEntry));
    const variables = view.root ? variablesOf(text, view.root) : [];
    const variableEntries = (parameters: boolean): DetailEntry[] =>
      variables
        .filter((v) => (v.kind === 'parameter') === parameters)
        .map(({ kind, facts, filters, element }) => {
          const detail = [facts.type, kind === 'session' ? 'session variable' : '', filters.length > 0 ? `filters ${filters.join(', ')}` : '', factsOf(facts)].filter(Boolean).join(' \u00b7 ');
          return entry(semantics, parameters ? 'parameter' : 'variable', facts.name, element, detail ? { detail } : {});
        });
    section(semantics, 'Input parameters', variableEntries(true));
    section(semantics, 'Variables', variableEntries(false));
    for (const { element, uri, target, joins, columns: named } of view.semantics.sharedDimensions) {
      const part = partOf(element);
      const label = labels.get(part)!;
      const properties = element.children.find((c) => c.tagName === 'properties') ?? element;
      const { joinType, cardinality } = settingsOf(text, properties);
      const at = element.attrMap.get('associatedObjectUri');
      section(part, 'Object', uri && at ? [entry(part, 'object', target?.name ?? uri, { start: at.attrStart, end: at.attrEnd }, target?.schema ? { detail: target.schema } : {})] : []);
      section(part, 'Join', [
        ...setting(part, 'Type', joinType, joinTypeWords),
        ...cardinalityEntry(part, cardinality, properties),
        ...joins.map((j) => entry(part, 'join column', j.column || '?', j.element, { detail: `= ${j.dimensionColumn ? `${label}.${j.dimensionColumn}` : '?'}` })),
      ]);
      section(
        part,
        'Columns',
        named.map((c) => entry(part, 'dimension column', c.alias && c.alias !== c.name ? `${c.name} \u2192 ${c.alias}` : c.name, c.element, c.hidden ? { detail: 'hidden' } : {})),
        `${named.length > 0 ? 'The other' : 'All'} columns of the view keep their name`
      );
    }
  }

  for (const { id, kind } of graph.parts) {
    if (kind === 'missing') section(id, 'Named by', graph.lines.filter((l) => l.from === id).map((l) => entry(id, 'reader', labels.get(l.to)!, l)));
  }
  return { parts, columns };
}
