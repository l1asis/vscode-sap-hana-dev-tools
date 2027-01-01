/** The schemas and objects of the database below a connection in the view (`docs/specs/connectivity/catalog.md` §4). */
import * as vscode from 'vscode';
import { REPOSITORY_SCHEMA } from '../analyzer/schema-index';
import { catalogName, hasParts, PUBLIC_SCHEMA, type Catalog, type CatalogPage, type CatalogRange, type CatalogSchema } from './catalog';
import { canImport, canPreview, type CatalogDetails, type CatalogIndex, type CatalogKind, type CatalogObject } from './catalog-objects';
import { catalogKey, type CatalogAccess } from './vscode-catalog-access';
import type { ConnectionSource, ViewNode } from './vscode-connection-view';
import type { Connections, PickedConnection } from './vscode-connections';

const { None, Collapsed, Expanded } = vscode.TreeItemCollapsibleState;

/** The folders of a schema, in their order. */
const FOLDERS: readonly { readonly kind: CatalogKind; readonly label: string }[] = [
  { kind: 'table', label: 'Tables' },
  { kind: 'view', label: 'Views' },
  { kind: 'procedure', label: 'Procedures' },
  { kind: 'function', label: 'Functions' },
  { kind: 'library', label: 'Libraries' },
  { kind: 'sequence', label: 'Sequences' },
  { kind: 'synonym', label: 'Synonyms' },
  { kind: 'tableType', label: 'Table Types' },
  { kind: 'trigger', label: 'Triggers' },
];

const PUBLIC_LABEL = 'Public Synonyms';

/** The parts of an ID that no name can have: the names are encoded. */
const CATALOG = ':catalog';
const PUBLIC = ':public';

const OWN_TEXTS: Readonly<Record<NonNullable<CatalogSchema['own']>, string>> = { container: 'HDI container', current: 'current schema' };

/** The file type of each kind, whose icon in `images/icons/` its objects have. */
export const FILE_ICONS: Readonly<Record<CatalogKind, string>> = {
  table: 'hdbtable',
  view: 'hdbview',
  procedure: 'hdbprocedure',
  function: 'hdbfunction',
  library: 'hdblibrary',
  sequence: 'hdbsequence',
  synonym: 'hdbsynonym',
  tableType: 'hdbtabletype',
  trigger: 'hdbtrigger',
};

export function iconOf(extensionUri: vscode.Uri, kind: CatalogKind): { readonly light: vscode.Uri; readonly dark: vscode.Uri } {
  const iconIn = (...folder: string[]): vscode.Uri => vscode.Uri.joinPath(extensionUri, 'images', 'icons', ...folder, `${FILE_ICONS[kind]}.svg`);
  return { light: iconIn(), dark: iconIn('dark') };
}

/** Members of a library are no objects with a file of their own. */
const MEMBER_ICONS = { procedure: 'symbol-method', function: 'symbol-function', variable: 'symbol-variable' } as const;

const KIND_NAMES: Readonly<Record<CatalogKind, string>> = {
  table: 'table',
  view: 'view',
  procedure: 'procedure',
  function: 'function',
  library: 'library',
  sequence: 'sequence',
  synonym: 'synonym',
  tableType: 'table type',
  trigger: 'trigger',
};

const INDEX_KINDS: Readonly<Record<CatalogIndex['kind'], { readonly label: string; readonly icon: string }>> = {
  primary: { label: 'primary key', icon: 'key' },
  unique: { label: 'unique', icon: 'key' },
  index: { label: 'index', icon: 'list-tree' },
};

interface NodeText {
  readonly label: string;
  readonly description?: string;
  readonly tooltip?: string;
  /** What a screen reader says instead of the label. */
  readonly spoken?: string;
  /** The name of a theme icon, or the files of an own one. */
  readonly icon?: string | { readonly light: vscode.Uri; readonly dark: vscode.Uri };
  readonly state?: vscode.TreeItemCollapsibleState;
  /** The value of `viewItem` in the menus. */
  readonly context?: string;
  readonly command?: string;
}

/** What the commands need to know of a node. */
interface NodeSubject {
  /** Missing on **Catalog**. */
  readonly schema?: string;
  readonly object?: CatalogObject;
  /** What **Copy Name** copies, when it is no object. */
  readonly name?: string;
  /** Schemas (`catalog.md` §1.3). */
  readonly own?: CatalogSchema['own'];
}

export class CatalogNode implements ViewNode {
  readonly item: vscode.TreeItem;
  readonly id: string;

  constructor(
    readonly entry: PickedConnection,
    readonly parent: ViewNode,
    /** Unique below `parent`. */
    segment: string,
    text: NodeText,
    readonly subject: NodeSubject = {},
    readonly children?: () => Promise<readonly ViewNode[]>,
  ) {
    const item = new vscode.TreeItem(text.label, children ? text.state ?? Collapsed : None);
    this.id = item.id = `${parent.item.id}/${segment}`;
    item.description = text.description;
    item.tooltip = text.tooltip ?? [text.label, ...(text.description ? [text.description] : [])].join('\n');
    if (text.icon) item.iconPath = typeof text.icon === 'string' ? new vscode.ThemeIcon(text.icon) : text.icon;
    item.accessibilityInformation = { label: [text.spoken ?? text.label, ...(text.description ? [text.description] : [])].join(', ') };
    item.contextValue = text.context;
    if (text.command) item.command = { command: `hanasql.${text.command}`, title: text.label, arguments: [this] };
    this.item = item;
  }
}

/** The rows of a node that were read so far. */
interface Rows {
  nodes: readonly ViewNode[];
  /** Reads the next page. Missing at the end. */
  more?: () => Promise<void>;
  /** The node says why there are none. */
  failed?: true;
  /** A node to reveal, whose page is not loaded or which a filter hides. */
  pinned?: ViewNode;
}

/** What is kept for a connection. */
interface State {
  /** By the ID of the node. A failure stays, so that nothing logs in again by itself. */
  readonly rows: Map<string, Promise<Rows>>;
  /** By the schema, the one of the schemas themselves by `''`. */
  readonly filters: Map<string, string>;
}

const segmentOf = (name: string): string => encodeURIComponent(name);
const lacks = (nodes: readonly ViewNode[], node: ViewNode | undefined): boolean => !!node && !nodes.some(({ item }) => item.id === node.item.id);
const listed = (parts: readonly (string | undefined | false)[]): string => parts.filter(Boolean).join(' · ');
const filterText = (filter: string | undefined): string | undefined => (filter ? `filter: ${filter}` : undefined);

/** The label of an object, and its package when XS Classic created it for one. */
export function labelOf({ schema, name }: Pick<CatalogObject, 'schema' | 'name'>): { readonly label: string; readonly package?: string } {
  const slash = schema === REPOSITORY_SCHEMA ? name.indexOf('/') : -1;
  return slash > 0 ? { label: name.slice(slash + 1), package: name.slice(0, slash) } : { label: name };
}

function objectText(object: CatalogObject): NodeText {
  const { kind, schema, name, comment, type, target, table } = object;
  const { label, package: from } = labelOf(object);
  const targetName = target && [target.database, target.schema, target.object].filter(Boolean).join('.');
  const what = [type?.toLowerCase(), KIND_NAMES[kind]].filter(Boolean).join(' ');
  return {
    label,
    description: listed([from, targetName && `→ ${targetName}`, table && `on ${table}`, comment]) || undefined,
    tooltip: [
      `${schema}.${name}`,
      what,
      ...(from ? [`Package ${from}, ${kind} ${label.split('/')[0]}`] : []),
      ...(targetName ? [`Stands for ${targetName}`] : []),
      ...(table ? [`On the table ${table}`] : []),
      ...(comment ? [comment] : []),
    ].join('\n'),
    spoken: `${KIND_NAMES[kind]} ${label}`,
    context: kind === 'trigger' ? 'catalogTrigger' : kind === 'sequence' ? 'catalogObjectSequence' : canImport(object) ? 'catalogObjectTable' : canPreview(object) ? 'catalogObjectRows' : 'catalogObject',
    command: hasParts(kind) ? undefined : 'openCatalogDefinition',
  };
}

export class CatalogTree implements ConnectionSource, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly states = new Map<string, State>();
  private readonly listener: vscode.Disposable;
  private readonly refreshed = new vscode.EventEmitter<PickedConnection>();
  readonly onDidChange = this.changed.event;
  /** The user wants to see the database as it is now. */
  readonly onDidRefresh = this.refreshed.event;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly access: Pick<CatalogAccess, 'use'>,
    connections: Pick<Connections, 'entries' | 'onDidChange'>,
  ) {
    this.listener = connections.onDidChange(() => {
      if (!this.states.size) return;
      const used = new Set(connections.entries().flatMap(({ connection, ...entry }) => (connection ? [catalogKey({ ...entry, connection })] : [])));
      for (const key of [...this.states.keys()]) if (!used.has(key)) this.states.delete(key);
    });
  }

  dispose(): void {
    this.listener.dispose();
    this.refreshed.dispose();
    this.changed.dispose();
  }

  hasNodes(): boolean {
    return true;
  }

  async nodes(entry: PickedConnection, parent: ViewNode): Promise<readonly ViewNode[]> {
    return [this.catalogNode(entry, parent)];
  }

  // ---- what the commands change -----------------------------------------------------------------------------------

  /** Reads a node and those below it again. */
  refresh({ entry, id }: CatalogNode): void {
    const { rows } = this.stateOf(entry);
    for (const key of [...rows.keys()]) if (key === id || key.startsWith(`${id}/`)) rows.delete(key);
    this.changed.fire();
    this.refreshed.fire(entry);
  }

  /** The filter for the rows of a node: those of a schema, or the schemas. */
  filterOf({ entry, subject }: CatalogNode): string | undefined {
    return this.stateOf(entry).filters.get(subject.schema ?? '');
  }

  setFilter(node: CatalogNode, filter: string | undefined): void {
    const { entry, subject } = node;
    const { schema } = subject;
    const { filters, rows } = this.stateOf(entry);
    if (filter) filters.set(schema ?? '', filter);
    else filters.delete(schema ?? '');
    let top = node;
    while (top.parent instanceof CatalogNode) top = top.parent;
    const catalog = top.id;
    if (schema === undefined) rows.delete(catalog);
    else {
      const below = `${catalog}/${schema === PUBLIC_SCHEMA ? PUBLIC : segmentOf(schema)}`;
      for (const key of [...rows.keys()]) if (key === below || key.startsWith(`${below}/`)) rows.delete(key);
      // the text of its node
      this.redraw(entry, catalog);
    }
    this.changed.fire();
  }

  async loadMore({ entry, parent }: CatalogNode): Promise<void> {
    const rows = await this.stateOf(entry).rows.get(parent.item.id!);
    await rows?.more?.();
    this.changed.fire();
  }

  /** The node of an object below the connection node `parent`, shown even when its page is not loaded or a filter hides it. */
  async nodeFor(entry: PickedConnection, parent: ViewNode, object: CatalogObject): Promise<CatalogNode> {
    const catalog = this.catalogNode(entry, parent);
    const publicOne = object.schema === PUBLIC_SCHEMA;
    let folder = await this.pin(entry, catalog, publicOne ? this.publicNode(entry, catalog) : this.schemaNode(entry, catalog, { name: object.schema }));
    if (!publicOne) folder = await this.pin(entry, folder, this.folderNode(entry, folder, object.schema, object.kind));
    const node = await this.pin(entry, folder, this.objectNode(entry, folder, object));
    this.changed.fire();
    return node;
  }

  /** Puts `node` below `parent` unless it is there, and gives the one that is shown. */
  private async pin(entry: PickedConnection, parent: CatalogNode, node: CatalogNode): Promise<CatalogNode> {
    const { rows: kept } = this.stateOf(entry);
    // the session works now
    if ((await kept.get(parent.id))?.failed) kept.delete(parent.id);
    const shown = await parent.children!();
    const known = shown.find((other): other is CatalogNode => other instanceof CatalogNode && other.id === node.id);
    if (known) return known;
    const rows = await kept.get(parent.id);
    if (rows) rows.pinned = node;
    return node;
  }

  // ---- rows -------------------------------------------------------------------------------------------------------

  private stateOf(entry: PickedConnection): State {
    const key = catalogKey(entry);
    let state = this.states.get(key);
    if (!state) this.states.set(key, (state = { rows: new Map(), filters: new Map() }));
    return state;
  }

  /** Makes the nodes of a list again on the next look, without reading them. */
  private redraw(entry: PickedConnection, id: string): void {
    const { rows } = this.stateOf(entry);
    const before = rows.get(id);
    if (!before) return;
    rows.set(id, before.then((known) => Object.assign(known, { nodes: known.nodes.map((node) => (node instanceof CatalogNode ? this.again(node) : node)) })));
  }

  private again(node: CatalogNode): ViewNode {
    const { entry, parent, subject } = node;
    if (subject.object || subject.schema === undefined || !(parent instanceof CatalogNode)) return node;
    if (subject.schema === PUBLIC_SCHEMA) return this.publicNode(entry, parent);
    return this.schemaNode(entry, parent, { name: subject.schema, own: subject.own });
  }

  /** The nodes below `node`, read once. */
  private async rowsOf(entry: PickedConnection, node: CatalogNode, load: (rows: Rows) => Promise<void>): Promise<readonly ViewNode[]> {
    const { rows } = this.stateOf(entry);
    let reading = rows.get(node.id);
    if (!reading) {
      reading = this.read(node, load);
      rows.set(node.id, reading);
    }
    const { nodes, more, pinned } = await reading;
    return [
      ...nodes,
      ...(lacks(nodes, pinned) ? [pinned!] : []),
      ...(more ? [new CatalogNode(entry, node, ':more', { label: 'Load More…', icon: 'ellipsis', command: 'loadMoreCatalog', context: 'catalogMore' })] : []),
    ];
  }

  private async read(node: CatalogNode, load: (rows: Rows) => Promise<void>): Promise<Rows> {
    const rows: Rows = { nodes: [] };
    try {
      await load(rows);
    } catch (error) {
      return { nodes: [this.retryNode(node, error instanceof Error ? error.message : String(error))], failed: true };
    }
    return rows;
  }

  private async ask<T>(entry: PickedConnection, run: (catalog: Catalog) => Promise<T>): Promise<T> {
    const answer = await this.access.use(entry, run);
    if (answer === undefined) throw new Error('Not connected');
    return answer;
  }

  /** The rows of a list, with a page after the other. `rest`: the nodes after the last page. */
  private paged<T>(node: CatalogNode, none: string, page: (catalog: Catalog, range: CatalogRange) => Promise<CatalogPage<T>>, toNode: (item: T) => ViewNode, rest?: () => readonly ViewNode[]): Promise<readonly ViewNode[]> {
    const { entry } = node;
    const filter = this.filterOf(node);
    return this.rowsOf(entry, node, async (rows) => {
      const items: ViewNode[] = [];
      const load = async (after?: string): Promise<void> => {
        const { items: read, next } = await this.ask(entry, (catalog) => page(catalog, { filter, after }));
        items.push(...read.map(toNode));
        const shown = items.length ? items : [this.noteNode(node, filter ? `${none} for the filter ${filter}` : none)];
        rows.nodes = [...shown, ...(rest?.() ?? [])];
        rows.more = undefined;
        if (next !== undefined) {
          // two clicks read the same page once
          let loading: Promise<void> | undefined;
          rows.more = () => (loading ??= load(next).finally(() => (loading = undefined)));
        }
      };
      await load();
    });
  }

  // ---- nodes ------------------------------------------------------------------------------------------------------

  private catalogNode(entry: PickedConnection, parent: ViewNode): CatalogNode {
    const filter = this.stateOf(entry).filters.get('');
    const text: NodeText = {
      label: 'Catalog',
      description: filterText(filter),
      tooltip: `Schemas and objects of ${entry.connection.name}`,
      icon: 'book',
      context: filter ? 'catalogFiltered' : 'catalog',
    };
    const node: CatalogNode = new CatalogNode(entry, parent, CATALOG, text, {}, () =>
      this.paged(node, 'No schemas', (catalog, range) => catalog.schemas(range), (schema) => this.schemaNode(entry, node, schema), () => [this.publicNode(entry, node)]),
    );
    return node;
  }

  private schemaNode(entry: PickedConnection, parent: CatalogNode, { name, own }: CatalogSchema): CatalogNode {
    const filter = this.stateOf(entry).filters.get(name);
    const text: NodeText = {
      label: name,
      description: listed([own && OWN_TEXTS[own], filterText(filter)]) || undefined,
      spoken: `schema ${name}`,
      icon: 'symbol-namespace',
      context: filter ? 'catalogSchemaFiltered' : 'catalogSchema',
    };
    const node: CatalogNode = new CatalogNode(entry, parent, segmentOf(name), text, { schema: name, name, own }, async () => FOLDERS.map(({ kind }) => this.folderNode(entry, node, name, kind)));
    return node;
  }

  private folderNode(entry: PickedConnection, parent: CatalogNode, schema: string, kind: CatalogKind): CatalogNode {
    const { label } = FOLDERS.find((folder) => folder.kind === kind)!;
    return this.listNode(entry, parent, kind, schema, kind, { label, spoken: `${label} of ${schema}`, context: this.folderContext(entry, schema) });
  }

  private publicNode(entry: PickedConnection, parent: CatalogNode): CatalogNode {
    const filter = this.stateOf(entry).filters.get(PUBLIC_SCHEMA);
    return this.listNode(entry, parent, PUBLIC, PUBLIC_SCHEMA, 'synonym', { label: PUBLIC_LABEL, description: filterText(filter), icon: 'references', context: this.folderContext(entry, PUBLIC_SCHEMA) });
  }

  private folderContext(entry: PickedConnection, schema: string): string {
    return this.stateOf(entry).filters.has(schema) ? 'catalogFolderFiltered' : 'catalogFolder';
  }

  /** A node with the objects of one kind. */
  private listNode(entry: PickedConnection, parent: CatalogNode, segment: string, schema: string, kind: CatalogKind, text: NodeText): CatalogNode {
    const node: CatalogNode = new CatalogNode(entry, parent, segment, text, { schema }, () =>
      this.paged(node, `No ${text.label.toLowerCase()}`, (catalog, range) => catalog.objects(kind, schema, range), (object) => this.objectNode(entry, node, object)),
    );
    return node;
  }

  private objectNode(entry: PickedConnection, parent: CatalogNode, object: CatalogObject, segment = segmentOf(object.name)): CatalogNode {
    const { kind } = object;
    const node: CatalogNode = new CatalogNode(
      entry,
      parent,
      segment,
      { ...objectText(object), icon: iconOf(this.extensionUri, kind) },
      { schema: object.schema, object },
      hasParts(kind)
        ? () =>
            this.rowsOf(entry, node, async (rows) => {
              rows.nodes = kind === 'synonym' ? await this.targetNodes(node, object) : this.partNodes(node, await this.ask(entry, (catalog) => catalog.read(object)));
            })
        : undefined,
    );
    return node;
  }

  /** What a synonym stands for. */
  private async targetNodes(node: CatalogNode, object: CatalogObject): Promise<ViewNode[]> {
    const { target } = object;
    if (target?.database) return [this.noteNode(node, `In the database ${target.database}`)];
    // no target is an answer, and no cancelled login
    const [found] = await this.ask(node.entry, async (catalog) => [await catalog.targetOf(object)]);
    return [found ? this.objectNode(node.entry, node, found, ':target') : this.noteNode(node, 'You may not see its target')];
  }

  private partNodes(node: CatalogNode, { object, indexes, triggers, returns, masked }: CatalogDetails): ViewNode[] {
    const { entry } = node;
    const masks = new Set(masked);
    interface Part extends NodeText {
      readonly name?: string;
    }
    const isKey = ({ kind }: CatalogIndex): boolean => kind !== 'index';
    const indexPart = ({ kind, name, columns }: CatalogIndex): Part => ({
      label: name || columns.join(', '),
      description: listed([name && columns.join(', '), kind !== 'index' && INDEX_KINDS[kind].label]),
      icon: INDEX_KINDS[kind].icon,
      name: name || undefined,
    });
    const foreignKeys = (object.relations ?? []).map(({ name, sourceColumns = [], target }): Part => ({
      label: name ?? sourceColumns.join(', '),
      description: listed([name && sourceColumns.join(', '), `→ ${catalogName({ schema: target.schema ?? '', name: target.name })}`]),
      icon: 'references',
      name,
    }));
    const parts: readonly (readonly [string, readonly Part[]])[] = [
      [
        'Columns',
        (object.columns ?? []).map((column) => ({
          label: column.name,
          description: listed([column.type, column.key && 'primary key', column.notNull && !column.key && 'not null', column.hidden && 'hidden', column.generated && 'generated', masks.has(column.name) && 'masked', column.comment]),
          spoken: `column ${column.name}`,
          icon: column.key ? 'key' : 'symbol-field',
          name: column.name,
        })),
      ],
      [
        'Parameters',
        (object.parameters ?? []).map(({ name, mode, type, hasDefault }) => ({ label: name, description: listed([`${mode} ${type}`, hasDefault && 'optional']), spoken: `parameter ${name}`, icon: 'symbol-parameter', name })),
      ],
      ['Returns', returns.map(({ name, type }) => ({ label: name, description: type, spoken: `returns ${name}`, icon: 'symbol-parameter', name }))],
      [
        'Members',
        [...(object.members ?? []), ...(object.variables ?? []).map((variable) => ({ ...variable, kind: 'variable' as const }))]
          .sort((a, b) => (a.name < b.name ? -1 : 1))
          .map(({ kind, name, access }) => ({ label: name, description: listed([kind, access?.toLowerCase()]), icon: MEMBER_ICONS[kind], name })),
      ],
      ['Keys', [...indexes.filter(isKey).map(indexPart), ...foreignKeys]],
      ['Indexes', indexes.filter((index) => !isKey(index)).map(indexPart)],
    ];
    const below = (parent: CatalogNode, group: string, [, items]: (typeof parts)[number]): ViewNode[] =>
      items.map((part, i) => new CatalogNode(entry, parent, `:${group}/${i}`, { ...part, context: part.name ? 'catalogPart' : undefined }, { schema: object.schema ?? undefined, name: part.name }));
    const shown = parts.filter(([, items]) => items.length);
    if (!shown.length && !triggers.length) return [this.noteNode(node, object.kind === 'library' ? 'No members' : object.kind === 'procedure' || object.kind === 'function' ? 'No parameters' : 'You may not see its columns')];
    if (shown.length === 1 && !triggers.length) return below(node, shown[0][0], shown[0]);
    const groups = shown.map((group): ViewNode => {
      const own: CatalogNode = new CatalogNode(entry, node, `:${group[0]}`, { label: group[0], state: group[0] === 'Columns' ? Expanded : Collapsed }, {}, async () => below(own, '', group));
      return own;
    });
    if (triggers.length) {
      const own: CatalogNode = new CatalogNode(entry, node, ':Triggers', { label: 'Triggers' }, {}, async () => triggers.map((trigger) => this.objectNode(entry, own, trigger)));
      groups.push(own);
    }
    return groups;
  }

  private noteNode(parent: CatalogNode, text: string): ViewNode {
    return new CatalogNode(parent.entry, parent, ':note', { label: text, tooltip: text });
  }

  /** Says why there are no nodes. Selecting it tries again. */
  private retryNode(parent: CatalogNode, reason: string): ViewNode {
    const item = new vscode.TreeItem(reason);
    item.id = `${parent.id}/:retry`;
    item.description = 'Select to try again';
    item.tooltip = reason;
    item.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('list.warningForeground'));
    item.accessibilityInformation = { label: `${reason}. Select to try again` };
    item.command = { command: 'hanasql.refreshCatalog', title: 'Try Again', arguments: [parent] };
    return { item, parent };
  }
}

