/**
 * The keywords, primitive types and annotations of CDS (`.hdbdd` `[XSC]`, `.hdbcds` `[XSA]` `[HDI]`) for the hover cards
 * (docs/specs/diagnostics/sql-intellisense.md §2.15) and completion (§2.16). Grammar: docs/specs/grammars/cds.md §4.
 *
 * Almost every keyword of CDS can also be a name (`key key : Integer`). So the reader follows the grammar and marks a word
 * only where the grammar expects the keyword; it steps over names. It does not check the code: a part that it does not
 * know ends at the next `;` or closing bracket. Pure TypeScript, no VS Code dependency.
 */
import { cdsSqlType } from '../analyzer/cds-types';
import { CDS_TYPES, type CdsTypeEntry } from '../analyzer/type-catalog';
import { cdsTokenize, type CdsToken } from '../formatter/cds';
import { CDS_ANNOTATION_CARDS, CDS_CARDS } from './cds-keyword-cards';
import { CDS_FUNCTIONS } from './cds-functions';
import { KeywordReader, type CdsLanguage, type FunctionCard, type KeywordCard, type KeywordMark, type KeywordOptions } from './keyword-reader';
import { SQL_KEYWORDS_MAP } from './sql-catalog';
import { typeFactsMarkdown } from './type-facts';

const TYPES_BY_NAME: ReadonlyMap<string, CdsTypeEntry> = new Map(CDS_TYPES.map((t) => [t.name.toLowerCase(), t]));

/** The words that go on with a query after its source; any other word there is an alias without `as`. */
const QUERY_WORD = /^(?:mixin|distinct|top|where|group|having|order|limit|offset|union|with|on|join|inner|left|right|full|cross|as)$/;

const FULLTEXT_PARAMETERS: Readonly<Record<string, string>> = {
  'language column': 'language column',
  'language detection': 'language detection',
  'mime type column': 'mime type',
  'mime type': 'mime type',
  'fuzzy search index': 'fuzzy search index',
  'phrase index ratio': 'phrase index ratio',
  configuration: 'configuration',
  'search only': 'search only',
  'fast preprocess': 'fast preprocess',
  'text analysis': 'text analysis',
  'text mining': 'text mining',
  'token separators': 'token separators',
  sync: 'sync',
  async: 'async',
  'flush queue': 'flush queue',
  every: 'flush queue',
  minutes: 'flush queue',
  'or after': 'flush queue',
  documents: 'flush queue',
};

const PARTITION_WORDS: Readonly<Record<string, string>> = {
  'keeping existing layout': 'keeping existing layout',
  hash: 'hash',
  range: 'range',
  roundrobin: 'roundrobin',
  partitions: 'partitions',
  get_num_servers: 'partitions',
  partition: 'partition',
  value: 'partition',
  values: 'partition',
  others: 'others',
  'is current': 'is current',
  'with partitioning on any columns': 'with partitioning on any columns',
  'using default storage': 'storage',
  'using extended storage': 'storage',
};

const SERIES_WORDS: Readonly<Record<string, string>> = {
  'series key': 'series key',
  'period for series': 'period for series',
  'not equidistant': 'not equidistant',
  'equidistant piecewise': 'equidistant piecewise',
  'equidistant increment by': 'equidistant increment by',
  'increment by': 'equidistant increment by',
  'missing elements not allowed': 'missing elements',
  'missing elements allowed': 'missing elements',
  minvalue: 'series limit',
  maxvalue: 'series limit',
  'no minvalue': 'series limit',
  'no maxvalue': 'series limit',
  interval: 'interval',
};

const IDENTITY_WORDS: Readonly<Record<string, string>> = {
  'start with': 'start with',
  'increment by': 'identity increment',
  minvalue: 'identity limit',
  maxvalue: 'identity limit',
  'no minvalue': 'identity limit',
  'no maxvalue': 'identity limit',
  cycle: 'identity cycle',
  'no cycle': 'identity cycle',
  'reset by': 'reset by',
};

const JOINS: Readonly<Record<string, string>> = {
  'inner join': 'inner join',
  join: 'inner join',
  'left join': 'left join',
  'left outer join': 'left join',
  'right join': 'right join',
  'right outer join': 'right join',
  'full join': 'full join',
  'full outer join': 'full join',
  'cross join': 'cross join',
};

/** The card of a primitive type at an element: the SQL type of the column, as the type checks have it. */
function typeCard(entry: CdsTypeEntry, written: string): KeywordCard {
  const upper = entry.name.replace(/^hana\./, '');
  const names = entry.arguments?.length === 2 ? ['<precision>', '<scale>'] : [upper.startsWith('ST_') ? '<srid>' : '<length>'];
  const args = entry.arguments ? `(${names.join(', ')})` : '';
  const syntax = [...(entry.optionalArguments || !args ? [entry.name] : []), ...(args ? [entry.name + args] : [])];
  if (!entry.sqlType) {
    const text = entry.name.startsWith('hana.')
      ? `The type \`${upper}\` of SAP HANA. The references do not state the SQL type of the column.`
      : 'A 32-bit integer. The references do not state the SQL type of the column.';
    return { syntax, text, ...(entry.platforms.includes('XSC') ? {} : { only: 'hdbcds' as const }) };
  }
  const sqlType = cdsSqlType(written) || entry.sqlType + args;
  const text = [`SQL type: \`${sqlType}\``, SQL_KEYWORDS_MAP[entry.sqlType]?.description, typeFactsMarkdown(entry.sqlType, ['xsc', 'hdi'])];
  return { syntax, text: text.filter(Boolean).join('\n\n') };
}

/** The annotations with a card: the name as the references write it, by the key of the card. */
const ANNOTATION_NAMES: ReadonlyMap<string, string> = new Map(
  Object.entries(CDS_ANNOTATION_CARDS).map(([key, { syntax: [line] }]) => [key, /^@?[\w.]+/.exec(line)![0].split('.').slice(0, key.split('.').length).join('.')])
);

/** The operators that compare two values. */
const COMPARISON = /^(?:=|<>|!=|<=?|>=?)$/;
/** After these, `(` can start a subquery that a condition reads. */
const BEFORE_SUBQUERY = /^(?:=|<>|!=|<=?|>=?|in|any|some|all|exists|[(,{])$/i;
const AGGREGATE = /^(?:avg|count|min|max|sum|stddev|var)$/i;
/** After these signs the next artifact starts; the `;` after a `}` is optional for most. */
const ARTIFACT_START = /^[;{}]?$/;
/** Parts that follow each other without a sign. */
const ANYWHERE = /(?:)/;

/** The parameters of a full-text index that are `on` or `off`. */
const SWITCHES: ReadonlySet<string> = new Set(['fuzzy search index', 'search only', 'fast preprocess', 'text analysis', 'text mining']);
const INTERVAL_UNITS = ['year', 'month', 'day', 'hour', 'minute', 'second'];
const DISTANCE = 2;
const MISSING = 3;
/** The place of a phrase in the order of a `series` clause. */
function seriesPart(phrase: string): number {
  if (phrase === 'series key') return 0;
  if (phrase === 'period for series') return 1;
  if (phrase.startsWith('missing')) return MISSING;
  if (phrase.endsWith('minvalue')) return 4;
  return phrase.endsWith('maxvalue') ? 5 : DISTANCE;
}

/** What holds the artifacts: the file, a context, an access policy or a role. */
type Container = 'file' | 'context' | 'policy' | 'role';
type Elements = 'entity' | 'type' | 'annotation' | 'mixin';
/** What the type belongs to. */
type TypePlace = 'type' | 'annotation' | 'element' | 'mixin' | 'const' | 'parameter' | 'value';
/** What can follow a type. */
interface Modifiers {
  readonly null?: boolean;
  /** `null` is no option for a key element. */
  readonly key?: boolean;
  readonly default?: boolean;
  readonly generated?: boolean;
  /** Only a literal can follow the `=`. */
  readonly literal?: boolean;
}

class CdsKeywordReader extends KeywordReader<CdsToken> {
  /** The names of the file's own artifacts and imports: they hide the primitive types. */
  private readonly own = new Set<string>();
  /** The names of the elements and aliases of the file, in lower case: they hide the functions without parentheses. */
  private readonly elementNames = new Set<string>();
  /** The variables of the place, such as `$projection` in a `mixin`. */
  private variables: readonly string[] = [];
  /** A query has started, so that subqueries are possible. */
  private inQuery = false;
  /** The condition of a grant, which can read an aspect. */
  private inGrant = false;
  /** A type of the file or of an import can stand at the cursor. */
  takesTypes = false;

  /** `all`: the tokens of the whole file, also those after the cursor. */
  constructor(code: readonly CdsToken[], all: readonly CdsToken[], completes: false | CdsLanguage = false) {
    super(code, completes !== false);
    this.subqueries = completes !== 'hdbdd';
    this.collectNames(all);
  }

  private readonly subqueries: boolean;

  read(): readonly KeywordMark[] {
    while (!this.done) this.members('file');
    return this.marks;
  }

  complete(): KeywordOptions {
    this.read();
    return this.recordedOptions();
  }

  private collectNames(all: readonly CdsToken[]): void {
    all.forEach((t, k) => {
      if (this.isName(t) && (all[k + 1]?.text === ':' || /^as$/i.test(all[k - 1]?.text ?? ''))) this.elementNames.add(t.text.toLowerCase());
      if (t.type !== 'word') return;
      const name = all[k + 1];
      if (/^(?:type|entity|view|context)$/i.test(t.text) && this.isName(name)) this.own.add(name.text.replace(/"/g, ''));
      if (!/^using$/i.test(t.text)) return;
      let last = k + 1;
      while (all[last + 1] && all[last + 1].text !== ';') last++;
      if (this.isName(all[last])) this.own.add(all[last].text.replace(/"/g, ''));
    });
  }

  // ---- names and brackets -------------------------------------------------------------------------------------------

  private isName(t: CdsToken | undefined): t is CdsToken {
    return t?.type === 'word' || t?.type === 'qident' || t?.type === 'bident';
  }

  private nameAhead(k: number): boolean {
    return this.unwritten(k) || this.isName(this.code[this.i + k]);
  }

  /** `<name> { ( . | :: ) <name> }` */
  private name(): void {
    if (this.nameAhead(0)) this.i++;
    while ((this.is('.') || this.is('::')) && this.nameAhead(1)) this.i += 2;
  }

  /** The end of the innermost open bracket or statement. */
  private atEnd(): boolean {
    return this.done || this.is(';') || this.is('}') || this.is(')') || this.is(']');
  }

  /** Steps to the end of the bracket, over nested ones, and over its closing sign. */
  private close(sign: string): void {
    while (!this.atEnd()) this.step();
    this.skip(sign);
  }

  /** Steps over what is left of a statement and is not known. After a `}`, the next statement can start without `;`. */
  private rest(): void {
    if (this.before !== '}') while (!this.atEnd()) this.step();
  }

  private step(): void {
    this.i = this.is('(') || this.is('[') || this.is('{') ? this.afterClose(this.i) : this.i + 1;
  }

  /** `( ... )` or `[ ... ]` that holds names or numbers only. */
  private brackets(): void {
    if (this.is('(') || this.is('[')) this.i = this.afterClose(this.i);
  }

  /**
   * Reads with `item` until the bracket ends; an item that reads nothing is stepped over. `start`: the signs after which
   * completion offers the next item.
   */
  private each(sign: string, item: () => void, start?: RegExp): void {
    while (!this.done && !this.skip(sign)) {
      // an open `(` or `[` ends with its statement
      if (sign !== '}' && (this.is(';') || this.is('}'))) return;
      if (this.insideItem(start)) return;
      const from = this.i;
      item();
      if (this.i === from) this.i++;
    }
  }

  // ---- annotations --------------------------------------------------------------------------------------------------

  private annotations(): void {
    while (this.code[this.i]?.type === 'annot') {
      const path = this.code[this.i].text.slice(1).toLowerCase();
      if (CDS_ANNOTATION_CARDS[path]) this.mark(CDS_ANNOTATION_CARDS[path]);
      else this.i++;
      if (this.is('[')) this.brackets();
      if (this.skip(':')) this.annotationValue(path);
    }
    if (this.atPlace) for (const [key, name] of ANNOTATION_NAMES) if (name.startsWith('@')) this.offer(name, CDS_ANNOTATION_CARDS[key], true, 'property');
  }

  private annotationValue(path: string): void {
    if (this.atPlace) this.offerValues(path);
    if (this.skip('[')) {
      this.each(']', () => (this.is(',') ? void this.i++ : this.annotationValue(path)));
    } else if (this.skip('{')) {
      this.each('}', () => {
        if (this.atPlace) this.offerKeys(path);
        if (!this.nameAhead(0)) return;
        const from = this.i;
        this.name();
        const key = this.code.slice(from, this.i).map((t) => t.text.toLowerCase()).join('');
        const card = CDS_ANNOTATION_CARDS[`${path}.${key}`];
        if (card) {
          const count = this.i - from;
          this.i = from;
          this.mark(card, count);
        }
        if (this.skip(':')) this.annotationValue(`${path}.${key}`);
      });
    } else {
      const t = this.code[this.i];
      const value = t?.type === 'enumSym' ? CDS_ANNOTATION_CARDS[path]?.values?.[t.text.toLowerCase()] : undefined;
      if (value) this.mark(value);
      else if (this.is('-')) this.i += 2;
      else if (this.nameAhead(0)) this.name();
      else if (!this.atEnd()) this.i++;
    }
  }

  /** The symbols of the annotation `path`; `true` and `false`, which have its card, when a syntax line has one of them. */
  private offerValues(path: string): void {
    const card = CDS_ANNOTATION_CARDS[path];
    if (!card) return;
    for (const value of Object.values(card.values ?? {})) this.offer(value.syntax[0], value, true, 'constant');
    if (card.syntax.some((line) => /^[^{]*: (?:true|false)$/.test(line))) for (const value of ['true', 'false']) this.offer(value, card, true, 'constant');
  }

  /** The keys in the value of the annotation `path`. */
  private offerKeys(path: string): void {
    for (const [key, name] of ANNOTATION_NAMES) {
      if (key.slice(0, key.lastIndexOf('.')) === path) this.offer(name.slice(name.lastIndexOf('.') + 1), CDS_ANNOTATION_CARDS[key], true, 'property');
    }
  }

  // ---- artifacts ----------------------------------------------------------------------------------------------------

  /** The artifacts of `container`, up to its `}`. */
  private members(container: Container): void {
    // `namespace`, `in package` and `using` come before the artifacts, in this order
    let header = 0;
    this.each(
      '}',
      () => {
        const from = this.i;
        this.annotations();
        header = Math.max(header, this.artifact(container, container === 'file' && this.i === from ? header : 3));
        this.skip(';');
      },
      ARTIFACT_START
    );
  }

  /** Returns how much of the header of the file is read: `namespace` (1), an import or a package (2), all of it (3). */
  private artifact(container: Container, header: number): number {
    const inFile = container === 'file';
    const inContext = inFile || container === 'context';
    const inPolicy = inFile || container === 'policy';
    /** The next artifact can follow without a `;`. */
    let ends = true;
    if ((this.word(1) || this.unwritten(1)) && this.take('define', 'define', inContext)) header = 3;
    if (this.take('namespace', 'namespace', header === 0)) {
      this.name();
      this.rest();
      return 1;
    }
    if (this.take('using', 'using', header < 3)) {
      const from = this.i;
      // the path, up to its alias; a package can have signs that no name has (`my-app.db::Model`)
      while (!this.atEnd() && !this.atPlace && this.word() !== 'as') this.i++;
      if (this.take('as', 'using as', this.i > from && this.isName(this.code[this.i - 1]))) this.name();
      this.rest();
      return 2;
    }
    if (this.take('in package', 'in package', header < 2)) {
      this.name();
      this.rest();
      return 2;
    }
    if (this.take('package', 'package', header === 0)) {
      this.name();
      if (this.take('depends on', 'package')) while (!this.atEnd()) this.step();
      this.rest();
      return 2;
    }
    if (this.nameAhead(1) && this.take('context', 'context', inContext)) {
      this.name();
      if (this.skip('{')) this.members('context');
      else this.stop();
    } else if (this.nameAhead(1) && this.take('AccessPolicy', 'accesspolicy', inPolicy)) {
      this.name();
      if (this.skip('{')) this.members('policy');
      else this.stop();
    } else if (this.nameAhead(1) && this.word() === 'service') {
      this.i += 2;
      if (this.skip('{')) this.members('context');
    } else if (this.take('temporary entity', 'temporary entity', inContext) || (this.nameAhead(1) && this.take('entity', 'entity', inContext))) {
      this.name();
      this.entityBody();
    } else if (this.take('table type', 'table type', inContext) || (this.nameAhead(1) && this.take('type', 'type', inContext))) {
      this.name();
      ends = this.typeBody('type');
    } else if (this.nameAhead(1) && this.take('annotation', 'annotation', inContext)) {
      this.name();
      ends = this.typeBody('annotation');
    } else if (this.nameAhead(1) && this.take('view', 'view', inContext)) {
      this.view();
      ends = false;
    } else if (this.nameAhead(1) && this.take('association', 'association', container === 'context')) {
      this.name();
      this.associationTarget();
      ends = false;
    } else if (this.nameAhead(1) && this.take('const', 'const', container === 'context')) {
      this.name();
      this.typeBody('const');
      this.modifiers({ literal: true });
      ends = false;
    } else if (this.nameAhead(1) && this.take('extend', 'extend', inFile)) this.extend();
    else if (this.nameAhead(1) && this.take('aspect', 'aspect', inPolicy)) {
      this.name();
      if (this.take('as', 'aspect')) this.withVariables(['$user'], () => this.query());
      ends = false;
    } else if (this.nameAhead(1) && this.take('role', 'role', inPolicy)) {
      this.name();
      if (this.take('extends role')) this.name();
      if (this.skip('{')) this.members('role');
      else this.stop();
    } else if (this.take('grant select on', 'grant select on', container === 'role') || (this.nameAhead(1) && this.take('grant', 'grant', container === 'role'))) {
      const rows = this.word(-1) === 'on';
      this.name();
      if (this.take('where', 'where', rows)) this.grantCondition();
      ends = false;
    } else {
      // a block after a word that is no keyword (yet) is read all the same
      this.i++;
      return 3;
    }
    if (!ends) this.stop();
    this.rest();
    return 3;
  }

  private withVariables(variables: readonly string[], read: () => void): void {
    const outer = this.variables;
    this.variables = [...outer, ...variables];
    read();
    this.variables = outer;
  }

  private grantCondition(): void {
    this.inGrant = true;
    this.withVariables(['$user', '$env'], () => this.expression(true));
    this.inGrant = false;
  }

  /** Returns `true` after a block, and `false` after a type, which a `;` has to follow. */
  private typeBody(place: TypePlace): boolean {
    if (this.skip(':')) this.type(place);
    else if (this.skip('{')) {
      this.elements(place === 'annotation' ? 'annotation' : 'type');
      return true;
    }
    return false;
  }

  private entityBody(): void {
    const block = this.skip('{');
    if (block) this.elements('entity');
    this.series(false);
    if (this.take('technical configuration', 'technical configuration', block)) {
      if (this.skip('{')) this.technicalConfiguration();
      else this.stop();
    } else if (!block) this.stop();
  }

  /** `extend [context | entity | type | view] <name> with ...` */
  private extend(): void {
    for (const kind of ['context', 'entity', 'type', 'view']) this.offer(kind, 'extend');
    const kind = /^(?:context|entity|type|view)$/.test(this.word()) && this.nameAhead(1) ? this.word() : '';
    // the word before the name belongs to the statement
    if (kind) this.mark('extend');
    this.name();
    if (!this.take('with', 'extend')) this.stop();
    if (this.is('{')) {
      if (kind === 'view') this.selectList();
      else if (kind === 'entity') this.entityBody();
      else {
        this.i++;
        const artifact = kind === 'context' || (kind === '' && /^(?:context|entity|type|view)$/.test(this.word()) && this.nameAhead(1));
        if (artifact) this.members('context');
        else this.elements(kind === 'type' ? 'type' : 'entity');
      }
    } else this.entityBody();
  }

  // ---- elements -----------------------------------------------------------------------------------------------------

  /** The elements of an entity, a type or a `mixin`, up to the `}`. */
  private elements(kind: Elements): void {
    this.each('}', () => {
      this.annotations();
      this.element(kind);
      if (this.before !== '}') while (!this.atEnd() && !this.is(',')) this.step();
      if (!this.skip(';')) this.skip(',');
    });
  }

  private element(kind: Elements): void {
    const inEntity = kind === 'entity';
    if (this.series(inEntity)) return;
    const constant = this.nameAhead(1) && this.take('const', 'const', inEntity);
    if (this.nameAhead(1)) this.take('element', 'element', inEntity && !constant);
    const key = this.nameAhead(1) && this.take('key', 'key', inEntity && !constant);
    if (this.word() === 'virtual' && this.nameAhead(1)) this.i++;
    if (!this.nameAhead(0)) return;
    this.name();
    if (this.skip('{')) this.elements(kind === 'annotation' ? 'annotation' : 'type');
    else if (this.skip(':')) {
      const type = this.type(kind === 'mixin' || kind === 'annotation' ? kind : constant ? 'const' : 'element');
      const scalar = type === 'scalar' && !constant;
      this.modifiers({ null: scalar || type === 'association', key, default: scalar, generated: scalar && inEntity, literal: constant });
    } else this.modifiers();
  }

  /** What follows the type of an element. `possible`: what completion offers. */
  private modifiers(possible: Modifiers = {}): void {
    /** The kinds of modifiers that are read. */
    let nullable = !!possible.null;
    let defaults = !!possible.default;
    let generated = !!possible.generated;
    for (;;) {
      if (this.take('not null', 'not null', nullable) || this.take('null', 'null', nullable && !possible.key)) nullable = generated = false;
      else if (this.take('default', 'default', defaults)) {
        this.literal();
        defaults = generated = false;
      } else if (
        this.take('generated always as identity', 'generated as identity', generated) ||
        this.take('generated by default as identity', 'generated as identity', generated)
      ) {
        this.identityOptions();
        nullable = defaults = generated = false;
      } else if (this.skip('=') || this.take('generated always as', 'generated always as', generated)) {
        if (possible.literal) this.stop();
        this.expression();
        nullable = defaults = generated = false;
      } else return;
    }
  }

  private identityOptions(): void {
    if (!this.skip('(')) return;
    const read = new Set<string>();
    const limit = (phrase: string): string => phrase.replace(/^no /, '');
    this.each(
      ')',
      () => {
        // a number ends the option before it
        const ready = /^(?:\(|\)|[\d.]+|cycle|cache)$/i.test(this.before) || (/^(?:min|max)value$/i.test(this.before) && this.word(-2) === 'no');
        const option = this.takeOf(IDENTITY_WORDS, (phrase) => ready && !read.has(limit(phrase)));
        if (option === undefined) return this.step();
        read.add(limit(option));
        if (option === 'reset by' && this.skip('(')) {
          this.query();
          this.close(')');
        }
      },
      ANYWHERE
    );
  }

  // ---- types --------------------------------------------------------------------------------------------------------

  /** Returns what the type is: a `scalar` one, which modifiers can follow, an `association` without a condition, or `other`. */
  private type(place: TypePlace): 'scalar' | 'association' | 'other' {
    if (this.take('type of', 'type of', /^(?:type|element|parameter)$/.test(place))) {
      this.name();
      return 'scalar';
    }
    if (this.take('array of', 'array of', place === 'type' || place === 'annotation')) {
      this.type(place);
      return 'other';
    }
    if (this.skip('{')) {
      this.elements(place === 'annotation' ? 'annotation' : 'type');
      return 'other';
    }
    this.offer('Association', 'association', place === 'element' || place === 'mixin');
    if (/^(?:association|composition)$/.test(this.word()) && (this.canBe('[', 1) || this.word(1) === 'to')) {
      if (!this.take('Association', 'association')) this.i++;
      return this.associationTarget() ? 'association' : 'other';
    }
    if (this.atPlace && place !== 'mixin') {
      this.takesTypes = place !== 'const';
      for (const entry of CDS_TYPES) if (!this.own.has(entry.name)) this.offer(entry.name, typeCard(entry, entry.name), true, 'type');
    }
    const from = this.i;
    this.name();
    const path = this.code.slice(from, this.i);
    const name = path.map((t) => t.text).join('');
    this.brackets();
    const entry = TYPES_BY_NAME.get(name.toLowerCase());
    const primitive = entry !== undefined && path.every((t) => t.type === 'word' || t.text === '.') && !this.own.has(path[0].text);
    if (primitive) {
      const end = this.i;
      const written = this.code.slice(from, end).map((t) => t.text).join('');
      this.i = from;
      this.mark(typeCard(entry, written), path.length);
      this.i = end;
    }
    if (this.canBe('{', 1) && this.take('enum', 'enum', primitive && /^(?:type|element|annotation)$/.test(place))) this.brackets();
    // the values of the enumeration
    if (this.is('{')) this.i = this.afterClose(this.i);
    return 'scalar';
  }

  /** `[<cardinality>] to <entity> [{ <keys> } | on <condition>]`; returns `false` after a condition. */
  private associationTarget(): boolean {
    this.brackets();
    if (!this.take('to', 'association')) {
      this.stop();
      return false;
    }
    if (/^(?:many|one)$/.test(this.word()) && this.nameAhead(1)) this.i++;
    this.name();
    if (this.skip('{')) {
      this.each('}', () => {
        this.name();
        if (this.take('as', 'association as')) this.name();
        this.modifiers({ default: true });
        this.stop();
        this.skip(',');
      });
      return true;
    }
    if (!this.take('on', 'association on')) return true;
    this.expression(true);
    return false;
  }

  // ---- tables -------------------------------------------------------------------------------------------------------

  private series(possible: boolean): boolean {
    if (!this.canBe('(', 1) || !this.take('series', 'series', possible)) return false;
    if (!this.skip('(')) {
      this.stop();
      return true;
    }
    /** The part of the clause that is read; the parts have a fixed order. */
    let last = -1;
    this.each(
      ')',
      () => {
        if (this.word() === 'interval' || (this.atPlace && this.word(-1) === 'by')) {
          // `interval <n> <unit>`
          if (!this.take('interval')) return this.stop();
          if (!this.atEnd()) this.step();
          for (const unit of INTERVAL_UNITS) this.offer(unit, 'interval');
          if (/^(?:year|month|day|hour|minute|second)s?$/.test(this.word())) this.mark('interval');
          else this.stop();
          return;
        }
        const ended = this.seriesPartEnds();
        const phrase = this.takeOf(SERIES_WORDS, (p) => ended && p !== 'interval' && p !== 'increment by' && seriesPart(p) > last && (seriesPart(p) !== MISSING || last === DISTANCE));
        if (phrase === undefined) return this.step();
        last = Math.max(last, seriesPart(phrase));
        // only a fixed distance can have missing elements
        if (phrase === 'not equidistant' || phrase === 'equidistant piecewise') last = MISSING;
      },
      ANYWHERE
    );
    return true;
  }

  /** The part of a `series` clause before the cursor is complete. */
  private seriesPartEnds(): boolean {
    if (/^(?:number|string|typedLiteral)$/.test(this.code[this.i - 1]?.type ?? '')) return true;
    if (/^(?:[()]|allowed|piecewise|(?:year|month|day|hour|minute|second)s?)$/i.test(this.before)) return true;
    return (this.word(-2) === 'not' && this.word(-1) === 'equidistant') || (this.word(-2) === 'no' && /^(?:min|max)value$/.test(this.word(-1)));
  }

  private technicalConfiguration(): void {
    /** The clauses that a table has once, by their cards. */
    const read = new Set<string>();
    const once = (phrase: string, card = phrase): boolean => {
      if (!this.take(phrase, card, !read.has(card))) return false;
      read.add(card);
      return true;
    };
    this.each('}', () => {
      const store = !read.has('store');
      if (this.take('column store', 'column store', store) || this.take('row store', 'row store', store)) {
        read.add('store');
        once('migration disabled');
      } else if (once('migration disabled')) this.stop();
      else if (this.take('unique index') || this.take('index')) this.index();
      else if (this.take('fulltext index')) this.fulltextIndex();
      else if (this.take('fuzzy search index on')) this.brackets();
      else if (once('partition by')) this.partitions();
      else if (once('no group', 'group')) this.stop();
      else if (once('group type', 'group') || once('group subtype', 'group') || once('group name', 'group')) {
        do if (!this.atEnd()) this.i++;
        while (this.take('group type', 'group') || this.take('group subtype', 'group') || this.take('group name', 'group'));
      } else if (once('unload priority')) this.step();
      else if (!once('no auto merge', 'auto merge') && !once('auto merge') && !once('using default storage', 'storage')) {
        once('using extended storage', 'storage');
      }
      while (!this.atEnd()) this.step();
      this.skip(';');
    });
  }

  private index(): void {
    this.name();
    if (!this.take('on', 'index')) this.stop();
    if (this.skip('(')) {
      this.each(')', () => {
        this.name();
        if (!this.take('asc', 'index order')) this.take('desc', 'index order');
        this.stop();
        this.skip(',');
      });
    } else this.stop();
    if (!this.take('asc', 'index order')) this.take('desc', 'index order');
  }

  private fulltextIndex(): void {
    this.name();
    if (!this.take('on', 'fulltext index')) this.stop();
    if (!this.is('(')) this.stop();
    this.brackets();
    const read = new Set<string>();
    /** The parameter before has its value. */
    let ready = true;
    let async = false;
    while (!this.atEnd()) {
      const parameter = this.takeOf(FULLTEXT_PARAMETERS, (phrase) => {
        if (phrase === 'every') return this.word(-1) === 'queue';
        if (phrase === 'minutes') return this.word(-2) === 'every';
        if (phrase === 'or after') return this.word(-1) === 'minutes';
        if (phrase === 'documents') return this.word(-2) === 'after';
        if (!ready || read.has(FULLTEXT_PARAMETERS[phrase]) || /^(?:every|after)$/.test(this.word(-2))) return false;
        return phrase !== 'flush queue' || async;
      });
      if (parameter === undefined) {
        ready = true;
        this.step();
        continue;
      }
      const card = FULLTEXT_PARAMETERS[parameter];
      read.add(card);
      async ||= parameter === 'async';
      if (parameter === 'sync' || parameter === 'async') read.add('sync').add('async');
      ready = /^(?:sync|async|minutes|documents)$/.test(parameter);
      if (SWITCHES.has(parameter)) for (const value of ['on', 'off']) this.offer(value, card);
    }
  }

  private partitions(): void {
    let depth = 0;
    /** The kind of the level that is read: `hash`, `range` or `roundrobin`. */
    let level = '';
    while (!this.done && !this.is(';') && !this.is('}')) {
      const elements = /^(?:hash|range)$/.test(this.word());
      if (this.before.toLowerCase() === 'columns') this.offer('on', 'with partitioning on any columns');
      const phrase = this.takeOf(PARTITION_WORDS, (p) => this.partitionWord(p, level, depth));
      if (phrase !== undefined) {
        if (/^(?:hash|range|roundrobin)$/.test(phrase)) level = phrase;
        // the elements of `hash (...)` and `range (...)`
        if (elements) this.brackets();
        continue;
      }
      if (this.is('(')) depth++;
      else if (this.is(')') && --depth < 0) return;
      this.i++;
    }
  }

  /** Whether `phrase` can stand at the cursor in a `partition by` clause, by the token before it. */
  private partitionWord(phrase: string, level: string, depth: number): boolean {
    const before = this.before.toLowerCase();
    const beforeThat = this.code[this.i - 2]?.text ?? '';
    const value = /^(?:number|string)$/.test(this.code[this.i - 1]?.type ?? '');
    if (depth > 0) {
      if (phrase === 'partition' || phrase.startsWith('using ')) return /^[(,]$/.test(before);
      if (phrase === 'value' || phrase === 'others') return before === 'partition';
      if (phrase === 'values') return before === 'partition' || before === '<=';
      return phrase === 'is current' && ((value && /^(?:<|=|partition)$/i.test(beforeThat)) || before === 'others');
    }
    switch (phrase) {
      case 'keeping existing layout':
        return before === 'by';
      case 'hash':
      case 'range':
      case 'roundrobin':
        return before === 'by' || before === ',';
      case 'partitions':
        return before === 'roundrobin' || (level === 'hash' && before === ')' && beforeThat !== '(');
      case 'get_num_servers':
        return before === 'partitions';
      case 'with partitioning on any columns':
        return value || this.closesPartitions();
      default:
        return false;
    }
  }

  /** The `)` before the cursor ends a list of partitions or `get_num_servers()`, not the elements of `range (...)`. */
  private closesPartitions(): boolean {
    let depth = 0;
    for (let k = this.i - 1; k >= 0 && (depth > 0 || this.code[k].text === ')'); k--) {
      if (this.code[k].text === ')') depth++;
      else if (this.code[k].text === '(' && --depth === 0) return !/^(?:hash|range)$/i.test(this.code[k - 1]?.text ?? '');
    }
    return false;
  }

  // ---- queries ------------------------------------------------------------------------------------------------------

  private view(): void {
    this.name();
    const read = (): void => {
      if (this.take('as', 'view as')) this.query(true);
    };
    if (!this.take('with parameters')) return read();
    while (!this.atEnd()) {
      this.annotations();
      this.name();
      if (!this.skip(':')) {
        this.stop();
        break;
      }
      this.type('parameter');
      this.modifiers();
      if (!this.skip(',')) break;
    }
    this.withVariables(['$parameters'], read);
  }

  /** `select from ...`; `ofView`: the query of a view, not a subquery. */
  private query(ofView = false): void {
    if (this.take('select from')) this.queryBody(ofView);
    else this.stop();
  }

  private queryBody(ofView = false): void {
    this.inQuery = true;
    this.source();
    /** The clause that is read, in the order of the clauses; 4 is the element list. */
    let last = 0;
    const after = (from: number, to: number): boolean => last >= from && last <= to;
    for (;;) {
      if (this.canBe('{', 1) && this.take('mixin', 'mixin', after(0, 0))) {
        if (this.skip('{')) this.withVariables(['$projection'], () => this.elements('mixin'));
        else this.stop();
        if (!this.take('into')) this.stop();
        last = 1;
      } else if (this.take('distinct', 'distinct', after(0, 1))) last = 2;
      else if ((this.unwritten(1) || this.code[this.i + 1]?.type === 'number') && this.take('top', 'top', after(0, 2))) {
        this.i++;
        last = 3;
      } else if (this.is('{')) {
        this.selectList();
        last = 4;
      } else if (this.take('where', 'where', after(4, 4))) {
        this.expression(true);
        last = 5;
      } else if (this.take('having', 'having', after(4, 6))) {
        this.expression(true);
        last = 7;
      } else if (this.take('group by', 'group by', after(4, 5))) {
        this.list();
        last = 6;
      } else if (this.take('order by', 'order by', after(4, 7))) {
        do {
          this.expression();
          if (!this.take('asc', 'sort order')) this.take('desc', 'sort order');
          if (!this.take('nulls first', 'nulls')) this.take('nulls last', 'nulls');
        } while (this.skip(','));
        last = 8;
      } else if (this.take('limit', 'limit', after(4, 8))) {
        this.literal();
        last = 9;
      } else if (this.take('offset', 'offset', after(9, 9))) {
        this.literal();
        last = 10;
      } else if (this.take('union all', 'union all', last >= 4) || this.take('union', 'union', last >= 4)) {
        if (this.is('(')) this.operand();
        else return this.query(ofView);
      } else if (this.take('with structured privilege check', 'with structured privilege check', ofView && last >= 4)) last = -1;
      else return;
    }
  }

  private list(): void {
    do this.expression();
    while (this.skip(','));
  }

  /** The sources of a query with their joins. */
  private source(): void {
    this.sourceItem();
    for (;;) {
      const join = this.skip(',') ? ',' : this.takeOf(JOINS);
      if (join === undefined) return;
      this.sourceItem();
      if (this.take('on', 'join on', join !== ',' && join !== 'cross join')) this.expression(true);
      else if (join !== ',' && join !== 'cross join') this.stop();
    }
  }

  private sourceItem(): void {
    if (this.skip('(')) {
      if (this.take('select from', 'select from', this.subqueries)) this.queryBody();
      else this.source();
      this.close(')');
    } else this.path();
    if (this.take('as', 'source as')) this.name();
    else if (this.word() && !QUERY_WORD.test(this.word())) this.i++;
  }

  /** `{ <item>, ... }` of a query, and of a path with several elements (`orders.{ id, total }`). */
  private selectList(): void {
    if (!this.skip('{')) return;
    this.each('}', () => {
      this.annotations();
      if (this.nameAhead(1) && this.word(1) !== 'as') this.take('key', 'select key');
      this.expression();
      if (this.take('as', 'select as')) this.name();
      else if (this.nameAhead(0)) this.i++;
      if (this.skip(':')) this.type('value');
      while (!this.atEnd() && !this.is(',')) this.step();
      this.skip(',');
    });
  }

  // ---- expressions --------------------------------------------------------------------------------------------------

  /** Operands with operators between them; ends at the first token that cannot go on. `condition`: it is true or false. */
  private expression(condition = false): void {
    /** An operator is read that makes a condition of what follows it. */
    let compared = false;
    for (;;) {
      while (this.take('not', 'not', condition && !compared) || this.skip('-') || this.skip('+'));
      const group = this.is('(');
      const test = this.word() === 'exists' && this.is('(', 1);
      if (!this.operand(condition, compared)) return;
      // what is read can be a value, a condition, or both after a `)`
      let value = condition && !compared && !test;
      let whole = condition && (compared || test || group);
      while (this.take('is not null', 'is null', value) || this.take('is null', 'is null', value)) {
        value = false;
        whole = condition;
      }
      if (this.take('and', 'and', whole) || this.take('or', 'or', whole)) {
        compared = false;
        continue;
      }
      if (this.take('between', 'between', value) || this.take('not between', 'between', value)) {
        while (this.skip('-') || this.skip('+'));
        this.sum();
        if (!this.take('and', 'between')) return this.stop();
        this.sum();
        if (!this.take('and', 'and', condition) && !this.take('or', 'or', condition)) return;
        compared = false;
        continue;
      }
      const like = this.word(-2) === 'like';
      if (
        this.take('like', 'like', value) ||
        this.take('not like', 'like', value) ||
        this.take('escape', 'escape', condition && like) ||
        this.take('in', 'in', value) ||
        this.take('not in', 'in', value)
      ) {
        compared = true;
        continue;
      }
      if (this.code[this.i]?.type !== 'op') {
        if (condition && !whole) this.stop();
        return;
      }
      const compares = COMPARISON.test(this.code[this.i].text);
      this.i++;
      compared ||= compares;
      this.quantifier(condition && compares);
    }
  }

  /** The bound of `between`: an expression without `and` and `or`. */
  private sum(): void {
    while (this.operand() && this.code[this.i]?.type === 'op') this.i++;
  }

  /** `= any ( <query> )` */
  private quantifier(possible: boolean): void {
    if (!this.canBe('(', 1)) return;
    if (!this.take('any', 'any', possible) && !this.take('some', 'any', possible)) this.take('all', 'all', possible);
  }

  /** A value that no keyword starts. */
  private literal(): void {
    if (this.atPlace) this.stop();
    else this.operand();
  }

  /** `condition`: a whole condition can stand here; `compared`: it is the right side of a comparison. */
  private operand(condition = false, compared = false): boolean {
    const t = this.code[this.i];
    if (!t) return false;
    if (this.atPlace) this.takesNames = true;
    if (this.is('(')) {
      const subquery = this.inQuery && BEFORE_SUBQUERY.test(this.before);
      this.i++;
      this.arguments(condition && !compared, subquery);
      return true;
    }
    if (this.skip(':')) return this.path();
    if (/^(?:number|string|typedLiteral|enumSym|raw)$/.test(t.type)) {
      this.i++;
      return true;
    }
    for (const variable of this.variables) this.offer(variable, variable);
    if (t.type === 'sysvar') {
      const card = t.text.toLowerCase();
      if (CDS_CARDS[card]) this.mark(card);
      else this.i++;
      return this.steps();
    }
    if (this.is('*')) {
      this.i++;
      return true;
    }
    if (this.is('-') || this.is('+')) {
      this.i++;
      return this.operand();
    }
    this.offer('case');
    if (this.word() === 'case' && !/^[.,;:})[\]]$/.test(this.code[this.i + 1]?.text ?? '}') && !/^(?:as|and|or)$/.test(this.word(1))) return this.caseExpression();
    if (this.canBe('(', 1)) {
      if (this.take('exists', 'exists', condition && !compared)) return this.is('(') ? this.operand() : (this.stop(), true);
      if (this.take('cast')) {
        if (!this.skip('(')) {
          this.stop();
          return true;
        }
        this.expression();
        if (this.take('as', 'cast')) this.type('value');
        this.close(')');
        return true;
      }
    }
    if (this.nameAhead(1) && this.canBe('(', 2)) this.take('new');
    if (this.canBe(':', 1) && this.take('aspect', 'aspect value', this.inGrant && compared)) this.i++;
    const card = this.functionCard();
    if (!card) return this.path();
    this.mark(card);
    return this.steps();
  }

  /** The SQL function that is called here. */
  private functionCard(): FunctionCard | undefined {
    const t = this.code[this.i];
    const card = t?.type === 'word' ? CDS_FUNCTIONS.get(t.text.toLowerCase()) : undefined;
    if (!card) return undefined;
    // the arguments of a view or an association have names (`limit : 10`)
    if (this.is('(', 1)) return this.isName(this.code[this.i + 2]) && (this.is(':', 3) || this.is('=>', 3)) ? undefined : card;
    return card.withoutParentheses && !this.is('.', 1) && !this.is('::', 1) && !this.elementNames.has(t.text.toLowerCase()) ? card : undefined;
  }

  private caseExpression(): boolean {
    this.take('case');
    const searched = this.word() === 'when';
    if (!searched) {
      this.offer('when', 'case');
      this.expression();
    }
    let branches = 0;
    while (this.take('when', 'case')) {
      this.expression(searched);
      if (this.take('then', 'case')) this.expression();
      else this.stop();
      branches++;
    }
    if (this.take('else', 'case', branches > 0)) this.expression();
    if (!this.take('end', 'case', branches > 0)) this.stop();
    return true;
  }

  /** `<name> [( <arguments> )] [[ <filter> ]] { . <name> ... }`, with a list at its end (`orders.{ id, total }`). */
  private path(): boolean {
    if (!this.nameAhead(0)) return false;
    this.i++;
    return this.steps();
  }

  private steps(): boolean {
    for (;;) {
      if (this.skip('(')) this.arguments();
      else if (this.skip('[')) {
        // a cardinality can stand before the condition: `[1: status = 'open']`
        if (this.is(':', 1)) this.i += 2;
        this.expression(true);
        this.close(']');
      } else if ((this.is('.') || this.is('::')) && this.nameAhead(1)) this.i += 2;
      else if (this.is('.') && this.is('{', 1)) {
        this.i++;
        this.selectList();
        return true;
      } else return true;
    }
  }

  /**
   * After `(`: a query, or expressions; the arguments of a view have names (`limit : 10`, `limit => 10`). `condition`: the
   * brackets are around a condition.
   */
  private arguments(condition = false, subquery = false): void {
    if (this.take('select from', 'select from', subquery && this.subqueries)) {
      this.queryBody();
      this.close(')');
      return;
    }
    const aggregate = AGGREGATE.test(this.code[this.i - 2]?.text ?? '');
    this.each(')', () => {
      if (!this.is(')', 1) && !this.is(',', 1)) this.take('distinct', 'aggregate distinct', aggregate && this.before === '(');
      if (this.nameAhead(0) && this.is(':', 1)) this.i += 2;
      this.expression(condition);
      this.skip(',');
    });
  }
}

const isCode = (t: CdsToken): boolean => t.type !== 'lineComment' && t.type !== 'blockComment' && t.type !== 'raw';

/** The marks of a CDS file. */
export function cdsKeywords(text: string): readonly KeywordMark[] {
  const code = cdsTokenize(text).filter(isCode);
  return new CdsKeywordReader(code, code).read();
}

/**
 * What can stand after the tokens `before` of the CDS file `text`, which end at the cursor. `types`: a type of the file or
 * of an import can stand there, too.
 */
export function cdsKeywordOptions(language: CdsLanguage, before: readonly CdsToken[], text: string): KeywordOptions & { readonly types: boolean } {
  const reader = new CdsKeywordReader(before.filter(isCode), cdsTokenize(text).filter(isCode), language);
  const { options, names } = reader.complete();
  return {
    options: options.filter(({ card }) => {
      const { only } = typeof card === 'string' ? CDS_CARDS[card] : card;
      return only === undefined || only === language;
    }),
    names,
    types: reader.takesTypes,
  };
}
