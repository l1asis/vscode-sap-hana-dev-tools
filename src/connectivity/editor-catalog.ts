/**
 * What the editor knows of the catalog of a connected database: a cache that never waits, and the objects that the names
 * in a file stand for (`docs/specs/connectivity/editor-catalog.md` §2, §4). Pure: no `vscode` import.
 */
import { normalizeNamePart, PUBLIC_SCHEMA, type CatalogReader, type IndexedObject, type IndexedObjectKind, type ObjectReference } from '../analyzer/schema-index';
import { tokenize, type Token } from '../formatter/tokenizer';
import type { DatabaseNames, DatabaseObject } from '../sql/workspace-intellisense';
import { keyOf, type Catalog, type CatalogKey } from './catalog';
import { listedObject, type CatalogObject } from './catalog-objects';
import { SqlError } from './sql';

/** Names that are asked for within this time go into one query. */
const TOGETHER = 50;
/** How long an answer counts before it is read again. */
const FRESH = 10 * 60_000;
/** The most lists that are kept. */
const MOST_LISTS = 200;
/** The most synonyms on the way to an object, as the index follows them. */
const MOST_STEPS = 4;

type Queries = Pick<Catalog, 'container' | 'currentSchema' | 'schemaNames' | 'named' | 'starting' | 'describe'>;

export interface CacheHost {
  /** Runs queries. `undefined` when there is no session, and an error other than a `SqlError` when it broke. */
  run<T>(work: (catalog: Queries) => Promise<T>): Promise<T | undefined>;
  /** Something that a name stands for is another object now. */
  changed(): void;
  /** The database refused a statement. */
  refused(error: SqlError): void;
  /** No session: nothing more is asked until {@link CatalogCache.start}. */
  stopped(error: unknown): void;
}

/** The schemas of the session. */
export interface SessionSchemas {
  readonly current: string;
  readonly container?: string;
}

interface Schemas extends SessionSchemas {
  readonly names: ReadonlySet<string>;
  /** Some names are missing. */
  readonly more: boolean;
}

interface List {
  readonly objects: readonly DatabaseObject[];
  readonly more: boolean;
}

/** An answer with its time. Without a value, the database refused the question. */
interface Answer<T> {
  readonly value?: T;
  readonly at: number;
}

interface Questions {
  schemas: boolean;
  readonly objects: Map<string, CatalogKey>;
  /** The typed text by schema. */
  readonly lists: Map<string, string>;
}
const noQuestions = (): Questions => ({ schemas: false, objects: new Map(), lists: new Map() });
const isEmpty = ({ schemas, objects, lists }: Questions): boolean => !schemas && !objects.size && !lists.size;

export class CatalogCache {
  private schemaAnswer: Answer<Schemas> | undefined;
  private readonly objects = new Map<string, Answer<readonly IndexedObject[]>>();
  private readonly lists = new Map<string, Answer<List>>();
  private questions = noQuestions();
  /** The questions of the query that runs. */
  private running = noQuestions();
  private working: Promise<void> | undefined;
  private isOn = false;
  /** Grows when the cache is emptied: an answer to an older question is dropped. */
  private round = 0;

  constructor(
    readonly connection: string,
    private readonly host: CacheHost,
    private readonly limits: { readonly together: number; readonly fresh: number } = { together: TOGETHER, fresh: FRESH },
    private readonly now: () => number = Date.now,
  ) {}

  get on(): boolean {
    return this.isOn;
  }

  /** Whether an answer is still to come. */
  get busy(): boolean {
    return this.working !== undefined;
  }

  /** Lets the cache ask the database, and reads what most files need first. */
  start(): void {
    if (this.isOn) return;
    this.isOn = true;
    this.schemas();
  }

  /** Forgets everything, and reads it again when it is needed. */
  clear(): void {
    this.round++;
    this.schemaAnswer = undefined;
    this.objects.clear();
    this.lists.clear();
    this.questions = noQuestions();
    // its answer does not count any more
    this.running = noQuestions();
    if (this.isOn) this.schemas();
  }

  stop(): void {
    this.isOn = false;
    this.clear();
  }

  /** Resolves once nothing is asked any more, or after `limit` milliseconds. */
  async whenIdle(limit?: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isOver = false;
    const over = limit === undefined ? undefined : new Promise<void>((resolve) => (timer = setTimeout(() => ((isOver = true), resolve()), limit)));
    while (this.working && !isOver) await (over ? Promise.race([this.working, over]) : this.working);
    clearTimeout(timer);
  }

  /** `undefined` as long as they are not known. */
  schemas(): Schemas | undefined {
    return this.valueOf(this.schemaAnswer, () => (this.questions.schemas ||= !this.running.schemas));
  }

  /** The objects with this name, one unless kinds share it. `undefined` as long as they are not known. */
  named(schema: string, name: string): readonly IndexedObject[] | undefined {
    // the temporary tables of a session
    if (name.startsWith('#')) return [];
    const key = keyOf({ schema, name });
    return this.valueOf(this.objects.get(key), () => {
      if (!this.running.objects.has(key)) this.questions.objects.set(key, { schema, name });
    });
  }

  /** The objects of a schema that `typed` starts. `known`: they are all there. */
  starting(schema: string, typed: string): { readonly objects: readonly DatabaseObject[]; readonly known: boolean } {
    const wanted = typed.toUpperCase();
    const ask = (text: string) => () => {
      if (this.running.lists.get(schema) !== text) this.questions.lists.set(schema, text);
      // back at the text that is read
      else this.questions.lists.delete(schema);
    };
    let best: List | undefined;
    for (let end = 0; end <= wanted.length; end++) {
      const text = wanted.slice(0, end);
      const answer = this.lists.get(keyOf({ schema, name: text }));
      if (!answer) continue;
      if (!answer.value) return { objects: best?.objects ?? [], known: true };
      best = answer.value;
      if (best.more && end < wanted.length) continue;
      this.valueOf(answer, ask(text));
      return { objects: best.objects, known: true };
    }
    // the whole list of a small schema serves every text
    this.valueOf(undefined, ask(best ? wanted : ''));
    return { objects: best?.objects ?? [], known: false };
  }

  private valueOf<T>(answer: Answer<T> | undefined, ask: () => void): T | undefined {
    if (this.isOn && (!answer || this.now() - answer.at > this.limits.fresh)) this.ask(ask);
    return answer?.value;
  }

  private ask(ask: () => void): void {
    ask();
    this.working ??= this.work().finally(() => {
      this.working = undefined;
      // asked after the last look at the questions
      if (this.isOn && !isEmpty(this.questions)) this.ask(() => undefined);
    });
  }

  private async work(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, this.limits.together));
    while (this.isOn && !isEmpty(this.questions)) {
      const { questions, round } = this;
      this.questions = noQuestions();
      this.running = questions;
      try {
        const changed = await this.host.run((catalog) => this.read(catalog, questions, round));
        if (round !== this.round) continue;
        if (changed === undefined) return this.end(undefined);
        if (changed) this.host.changed();
      } catch (error) {
        if (round === this.round) this.end(error);
      } finally {
        if (this.running === questions) this.running = noQuestions();
      }
    }
  }

  private end(error: unknown): void {
    this.stop();
    this.host.stopped(error);
  }

  /** Reads the answers. `true` when a name stands for another object now. */
  private async read(catalog: Queries, { schemas, objects, lists }: Questions, round: number): Promise<boolean> {
    let changed = false;
    const at = this.now();
    /** Keeps the answer to one question, also that there is none. */
    const answer = async <T>(read: () => Promise<T>, keep: (value: Answer<T>) => void): Promise<void> => {
      let value: Answer<T> = { at };
      try {
        value = { value: await read(), at };
      } catch (error) {
        if (!(error instanceof SqlError)) throw error;
        this.host.refused(error);
      }
      if (round === this.round) keep(value);
    };
    const { container } = catalog;
    const readSchemas = async (): Promise<Schemas> => {
      const [current, { names, more }] = await Promise.all([catalog.currentSchema(), catalog.schemaNames()]);
      return { current, ...(container ? { container } : {}), names: new Set(names), more };
    };
    await Promise.all([
      schemas &&
        answer(readSchemas, (value) => {
          const before = this.schemaAnswer?.value;
          changed ||= before?.current !== value.value?.current;
          this.schemaAnswer = value;
          // the user types these names first
          if (!before && value.value) for (const schema of new Set([value.value.current, ...(container ? [container] : [])])) this.starting(schema, '');
        }),
      ...[...lists].map(([schema, typed]) =>
        answer(
          async (): Promise<List> => {
            const { objects: found, more } = await catalog.starting(schema, typed);
            return { objects: found.filter(isIndexed).map((o) => listedObject(o, this.connection)), more };
          },
          (value) => {
            const key = keyOf({ schema, name: typed });
            this.lists.delete(key);
            this.lists.set(key, value);
            if (this.lists.size > MOST_LISTS) this.lists.delete(this.lists.keys().next().value!);
          },
        ),
      ),
      objects.size &&
        answer(
          () => this.readObjects(catalog, [...objects.values()]),
          ({ value }) => {
            const found = value ?? new Map([...objects].map(([key]) => [key, undefined]));
            for (const [key, same] of found) {
              changed ||= JSON.stringify(this.objects.get(key)?.value) !== JSON.stringify(same);
              this.objects.set(key, { value: same, at });
            }
          },
        ),
    ]);
    return changed;
  }

  /** The objects with these names by key, and those that their synonyms lead to. */
  private async readObjects(catalog: Queries, keys: readonly CatalogKey[]): Promise<Map<string, readonly IndexedObject[] | undefined>> {
    const out = new Map<string, IndexedObject[]>();
    let next = keys;
    for (let step = 0; step <= MOST_STEPS && next.length; step++) {
      for (const key of next) out.set(keyOf(key), []);
      const found = await catalog.named(next);
      for (const { details, flexible } of await catalog.describe(found)) {
        const { object } = details;
        out.get(keyOf({ schema: object.schema!, name: object.path }))!.push({ ...object, connection: this.connection, ...(flexible ? { columnsComplete: false } : {}) });
      }
      const targets = new Map<string, CatalogKey>();
      for (const { target } of found) {
        if (!target || target.database) continue;
        const key = { schema: target.schema, name: target.object };
        if (!out.has(keyOf(key))) targets.set(keyOf(key), key);
      }
      next = [...targets.values()];
    }
    return out;
  }
}

const isIndexed = (o: CatalogObject): o is CatalogObject & { readonly kind: IndexedObjectKind } => o.kind !== 'trigger';

// ---- the names of a file (§2) --------------------------------------------------------------------------------------

/** The languages whose text runs as it is, with the current schema of the session. */
const SCRIPTS: ReadonlySet<string> = new Set(['hanasql', 'sql']);

/** The schemas that a text names for the names without one. */
interface SchemaClauses {
  /** `DEFAULT SCHEMA`. */
  readonly defaults: ReadonlySet<string>;
  /** `SET SCHEMA`. */
  readonly set: ReadonlySet<string>;
  /** Another user logs in. */
  readonly connects: boolean;
}

const NO_CLAUSES: SchemaClauses = { defaults: new Set(), set: new Set(), connects: false };

function schemaClauses(text: string): SchemaClauses {
  if (!/\bSCHEMA\b|\bCONNECT\b/i.test(text)) return NO_CLAUSES;
  const defaults = new Set<string>();
  const set = new Set<string>();
  let connects = false;
  const code = tokenize(text, { collapseFormatOff: false }).filter(({ type }) => type !== 'lineComment' && type !== 'blockComment');
  const word = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');
  code.forEach((t, k) => {
    // `CONNECT BY` belongs to a query
    if (word(t) === 'CONNECT' && word(code[k + 1]) !== 'BY') connects = true;
    const name = code[k + 1];
    if (word(t) !== 'SCHEMA' || (name?.type !== 'word' && name?.type !== 'qident')) return;
    if (word(code[k - 1]) === 'DEFAULT') defaults.add(normalizeNamePart(name.text));
    if (word(code[k - 1]) === 'SET') set.add(normalizeNamePart(name.text));
  });
  return { defaults, set, connects };
}

/** What a script creates or changes besides tables, views and types, which the check knows itself. */
const CHANGED = /\b(?:FUNCTION|SYNONYM)\s+(?:(?:"(?:[^"]|"")*"|[\w$#]+)\s*\.\s*)?("(?:[^"]|"")*"|[\w$#]+)/gi;

export interface FileText {
  readonly text: string;
  readonly languageId: string;
}

/** The objects that the names in a file stand for. Made for one look at the text. */
export class FileCatalog implements CatalogReader, DatabaseNames {
  private clauses: SchemaClauses | undefined;
  private changes: ReadonlySet<string> | undefined;
  private isMissing = false;

  /** `certain`: for a check, which takes only what is certain. */
  constructor(
    private readonly cache: CatalogCache,
    private readonly file: FileText,
    readonly certain: boolean,
  ) {}

  /** Whether an answer of the database is still to come. */
  get missing(): boolean {
    return this.isMissing;
  }

  get connection(): string {
    return this.cache.connection;
  }

  lookup({ schema, name }: ObjectReference, isSystemView: boolean): readonly IndexedObject[] {
    if (this.certain && this.changed().has(name)) return [];
    const places = schema === undefined ? this.places() : [schema];
    if (schema === undefined && !this.certain && !isSystemView) places.push(PUBLIC_SCHEMA);
    let isKnown = true;
    for (const place of places) {
      const found = this.cache.named(place, name);
      if (!found) {
        isKnown = false;
        this.isMissing ||= this.cache.busy;
      } else if (found.length) return isKnown ? found : [];
    }
    return [];
  }

  /** The schemas for a name without one, in their order. */
  private places(): string[] {
    const { defaults, set, connects } = (this.clauses ??= schemaClauses(this.file.text));
    const isScript = SCRIPTS.has(this.file.languageId);
    const named = [...new Set([...defaults, ...set])];
    if (this.certain && (set.size || (isScript ? defaults.size || connects : defaults.size > 1))) return [];
    if (named.length) return named;
    const session = this.cache.schemas();
    if (!session) {
      this.isMissing ||= this.cache.busy;
      return [];
    }
    const { current, container } = session;
    if (this.certain) return isScript ? [current] : container && this.file.languageId.startsWith('hdb') ? [container] : [];
    return [...new Set(isScript ? [current, container] : [container, current])].filter((place) => !!place) as string[];
  }

  private changed(): ReadonlySet<string> {
    return (this.changes ??= new Set([...this.file.text.matchAll(CHANGED)].map(([, name]) => normalizeNamePart(name))));
  }

  // ---- completion --------------------------------------------------------------------------------------------------

  schemas(): readonly string[] {
    return [...(this.known()?.names ?? [])];
  }

  hasSchema(name: string): boolean {
    const known = this.known();
    return !!known && (known.names.has(name) || known.more);
  }

  private known(): Schemas | undefined {
    const known = this.cache.schemas();
    if (!known) this.isMissing ||= this.cache.busy;
    return known;
  }

  starting(typed: string, schema: string | undefined): readonly DatabaseObject[] {
    const places = schema === undefined ? [...this.places(), PUBLIC_SCHEMA] : [schema];
    return places.flatMap((place) => {
      const { objects, known } = this.cache.starting(place, typed);
      if (!known) this.isMissing ||= this.cache.busy;
      return objects;
    });
  }
}
