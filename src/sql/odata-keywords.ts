/**
 * The keywords of an OData service definition (`.xsodata`) `[XSC]` `[XSA]` for the hover cards
 * (docs/specs/diagnostics/sql-intellisense.md §2.15) and completion (§2.16). Grammar: docs/specs/grammars/xsodata.md §5. Pure
 * TypeScript, no VS Code dependency.
 */
import { xsodataTokenize, type XsodataToken } from '../formatter/xsodata';
import { KeywordReader, type KeywordCard, type KeywordMark, type KeywordOptions } from './keyword-reader';

const EXIT = 'The exit is a SQLScript procedure `"<package>::<procedure>"` or a function of a library `"<package>:<file>.xsjslib::<function>"`.';

export const ODATA_CARDS: Readonly<Record<string, KeywordCard>> = {
  service: {
    syntax: ['service { <entries> }', 'service namespace "<name space>" { <entries> }'],
    text: 'The OData service. Without entries it is valid and has no entity sets.',
  },
  namespace: {
    syntax: ['service namespace "<name space>" { <entries> }'],
    text: 'Name space of the types in `$metadata`. Default: the package and the name of the file.',
  },
  entity: {
    syntax: ['"<object>" as "<entity set>";', 'entity "<object>" as "<entity set>";'],
    text: 'Optional word before a table or view that becomes an entity set.',
  },
  as: {
    syntax: ['"<object>" as "<entity set>"'],
    text: 'Name of the entity set in the URL. Default: the name of the object.',
  },
  with: {
    syntax: ['"<object>" with ("<column>", "<column>")'],
    text: 'Only these columns become properties. The key columns of a table must be in the list.',
  },
  without: {
    syntax: ['"<object>" without ("<column>", "<column>")'],
    text: 'All columns except these become properties. The key columns of a table cannot be left out.',
  },
  key: {
    syntax: ['key ("<column>", "<column>")'],
    text: 'Key properties of an object without a primary key, such as a view. The service does not check that the values are unique.',
  },
  'key generate local': {
    syntax: ['key generate local "<property>"', 'keys generate local "<property>"'],
    text: 'Adds a key property that numbers the rows of a result from `1`. The numbers are valid in the session only, and cannot be used in filters, for sorting or for navigation.',
  },
  concurrencytoken: {
    syntax: ['concurrencytoken', 'concurrencytoken ("<column>", "<column>")'],
    text: 'Adds an ETag, so that an update fails when another user changed the row. It is made from the listed properties, or from all that are no key.',
  },
  navigates: {
    syntax: ['navigates ("<association>" as "<property>", "<association>" as "<property>" from principal)'],
    text: 'Adds navigation properties, one for each association of the service.',
  },
  'navigates as': {
    syntax: ['"<association>" as "<property>"'],
    text: 'Name of the navigation property.',
  },
  from: {
    syntax: ['"<association>" as "<property>" from principal', '"<association>" as "<property>" from dependent'],
    text: 'The end of the association at which the navigation starts. Needed only when both ends are the same entity set.',
  },
  'aggregates always': {
    syntax: ['aggregates always', 'aggregates always (SUM of "<column>", MAX of "<column>")'],
    text: 'Groups the rows by the selected properties and aggregates the measures. Without a list, the functions come from the metadata of the calculation or analytic view. Needs a generated key (`key generate local`).',
  },
  aggregate: {
    syntax: ['SUM of "<column>"', 'AVG of "<column>"', 'MIN of "<column>"', 'MAX of "<column>"'],
    text: 'Function that aggregates the column. An `AVG` column cannot be in an ETag.',
  },
  'parameters via': {
    syntax: ['parameters via entity "<entity set>" results property "<property>"', 'parameters via key and entity "<entity set>"'],
    text: 'Input parameters of a calculation or analytic view become an entity set of their own. From it, a navigation property leads to the results. With `key and`, the parameters are part of the key of the results. An association `via parameters` needs that.',
  },
  'parameters entity': {
    syntax: ['parameters via entity "<entity set>"'],
    text: 'Name of the entity set of the parameters. Default: the name of the entity set of the results with `Parameters` after it.',
  },
  'results property': {
    syntax: ['parameters via entity results property "<property>"'],
    text: 'Name of the navigation property from the parameters to the results. Default `Results`.',
  },
  association: {
    syntax: [
      'association "<association>" principal "<entity set>"("<column>") multiplicity "1" dependent "<entity set>"("<column>") multiplicity "*";',
    ],
    text: 'Connects two entity sets. An entity set gets the navigation property with `navigates`.',
  },
  'via parameters': {
    syntax: ['association via parameters "<association>" principal <end> dependent <end>;'],
    text: 'The dependent end is a view with input parameters. Its list starts with the parameters, in the order of the view; the view needs `parameters via key and entity`.',
  },
  'with referential constraint': {
    syntax: ['association "<association>" with referential constraint principal <end> dependent <end>;'],
    text: 'The dependent end refers to existing rows of the principal end. The constraint is checked at activation and stands in `$metadata`.',
  },
  principal: {
    syntax: ['principal "<entity set>"("<column>", "<column>") multiplicity "1"'],
    text: 'The end that the other one refers to. Both ends list the same number of columns, in the same order.',
  },
  dependent: {
    syntax: ['dependent "<entity set>"("<column>", "<column>") multiplicity "*"'],
    text: 'The end that refers to the principal end. Both ends list the same number of columns, in the same order.',
  },
  multiplicity: {
    syntax: ['multiplicity "1"', 'multiplicity "0..1"', 'multiplicity "1..*"', 'multiplicity "*"'],
    text: 'How many rows of this end belong to one row of the other end: exactly one, at most one, at least one, or any number.',
  },
  over: {
    syntax: ['over "<link table>" principal ("<column>") dependent ("<column>")'],
    text: 'Link table of an association in which both ends can have many rows. The lists hold its columns for the keys of the two ends.',
  },
  'over principal': {
    syntax: ['over "<link table>" principal ("<column>") dependent ("<column>")'],
    text: 'Columns of the link table for the key of the principal end.',
  },
  'over dependent': {
    syntax: ['over "<link table>" principal ("<column>") dependent ("<column>")'],
    text: 'Columns of the link table for the key of the dependent end.',
  },
  'no storage': {
    syntax: ['no storage'],
    text: 'The association has no table that stores its links.',
  },
  'storage on': {
    syntax: ['storage on principal', 'storage on dependent'],
    text: 'The end whose table stores the links of the association.',
  },
  create: {
    syntax: ['create using "<exit>"', 'create events (before "<exit>", after "<exit>")', 'create forbidden'],
    text: 'What a create request (`POST`) does. Default: it inserts the row.',
  },
  update: {
    syntax: ['update using "<exit>"', 'update events (before "<exit>", after "<exit>")', 'update forbidden'],
    text: 'What an update request (`PUT`, `PATCH`, `MERGE`) does. Default: it updates the row.',
  },
  delete: {
    syntax: ['delete using "<exit>"', 'delete events (before "<exit>", after "<exit>")', 'delete forbidden'],
    text: 'What a delete request (`DELETE`) does. Default: it deletes the row.',
  },
  using: {
    syntax: ['create using "<exit>"', 'update using "<exit>"', 'delete using "<exit>"'],
    text: `The exit writes the data instead of the service. ${EXIT}`,
  },
  events: {
    syntax: ['events (before "<exit>", after "<exit>", precommit "<exit>", postcommit "<exit>")'],
    text: `Exits that run at points of the request. ${EXIT}`,
  },
  before: { syntax: ['before "<exit>"'], text: 'Runs before the data is written. An error of the exit stops the request.' },
  after: { syntax: ['after "<exit>"'], text: 'Runs after the data is written, in the same transaction. An error of the exit stops the request.' },
  precommit: { syntax: ['precommit "<exit>"'], text: 'Runs at the end of the transaction, before the commit. An error of the exit stops the request.' },
  postcommit: { syntax: ['postcommit "<exit>"'], text: 'Runs after the commit. It cannot stop the request.' },
  forbidden: {
    syntax: ['create forbidden', 'update forbidden', 'delete forbidden'],
    text: 'The service refuses such requests.',
  },
  annotations: {
    syntax: ['annotations { enable OData4SAP; }'],
    text: 'Annotations in `$metadata`. The block stands directly after the `service` block.',
  },
  'enable OData4SAP': {
    syntax: ['enable OData4SAP;'],
    text: 'Adds the SAP annotations to `$metadata`, for example the labels of properties and whether they can be filtered or sorted.',
  },
  settings: {
    syntax: ['settings { support null; content cache-control "<directives>"; metadata cache-control "<directives>"; }'],
    text: 'Settings of the whole service. The block stands after the `service` block and its `annotations`.',
  },
  'support null': {
    syntax: ['support null;'],
    text: 'Allows `null` in filters. Without it, the filter `Name eq null` is an error.',
  },
  'content cache-control': {
    syntax: ['content cache-control "<directives>";'],
    text: 'HTTP header `Cache-Control` for all responses except `$metadata`.',
  },
  'metadata cache-control': {
    syntax: ['metadata cache-control "<directives>";'],
    text: 'HTTP header `Cache-Control` for the `$metadata` document.',
  },
  hints: {
    syntax: ['hints "<hint>", "<hint>";', 'hints null;'],
    text: 'SQL hints for the `SELECT` statements of the service. Default: `NO_CALC_VIEW_UNFOLDING`. Own hints and `null` replace this default.',
    only: 'xsa',
  },
  limits: {
    syntax: ['limits max_records = <n>, max_expanded_records = <n>;'],
    text: 'The most records in one response. A request for more gets the status 400.',
    only: 'xsa',
  },
  max_records: { syntax: ['max_records = <n>'], text: 'The most records of a request without `$expand`. Default `1000`.', only: 'xsa' },
  max_expanded_records: { syntax: ['max_expanded_records = <n>'], text: 'The most records of a request with `$expand`. Default `10000`.', only: 'xsa' },
};

const MODIFICATIONS = ['create', 'update', 'delete'] as const;
const EVENTS = ['before', 'after', 'precommit', 'postcommit'] as const;
/** After these signs the next statement of a block starts. */
const STATEMENT_START = /^[{;]$/;

/** The clauses of an entity set in their order; each stands once. */
const enum Clause {
  Name = 1,
  Columns,
  Key,
  Token,
  Navigation,
  Aggregates,
  Parameters,
  Modification,
}

class ServiceKeywordReader extends KeywordReader<XsodataToken> {
  read(): readonly KeywordMark[] {
    /** The blocks that are read: `service` (1), `annotations` (2), `settings` (3). */
    let last = 0;
    while (!this.done) {
      const starts = this.before === '' || this.before === '}';
      if (this.take('service', 'service', starts && last === 0)) {
        this.take('namespace');
        if (this.word(-1) === 'namespace') this.text();
        else this.string();
        this.block(() => this.entry());
        last = 1;
      } else if (this.take('annotations', 'annotations', starts && last === 1)) {
        this.block(() => this.annotation());
        last = 2;
      } else if (this.take('settings', 'settings', starts && (last === 1 || last === 2))) {
        this.block(() => this.setting());
        last = 3;
      } else this.i++;
    }
    return this.marks;
  }

  complete(): KeywordOptions {
    this.read();
    return this.recordedOptions();
  }

  private string(): boolean {
    if (this.code[this.i]?.type !== 'string') return false;
    this.i++;
    return true;
  }

  /** A string that has to stand here. */
  private text(): void {
    if (!this.string()) this.stop();
  }

  /** `"<name>"` or `"<schema>"."<name>"` */
  private object(): void {
    this.text();
    if (this.skip('.')) this.text();
  }

  /** `{ <entry>; ... }`; every entry ends at `;`, at the latest at `}`. */
  private block(entry: () => void): void {
    if (!this.skip('{')) return this.stop();
    while (!this.done && !this.skip('}')) {
      if (this.insideItem(STATEMENT_START)) return;
      entry();
      while (!this.done && !this.is(';') && !this.is('}')) this.i = this.is('(') || this.is('{') ? this.afterClose(this.i) : this.i + 1;
      this.skip(';');
    }
  }

  private entry(): void {
    // `settings` stands after the service (xsodata.md §5.1): one in here is read, but not offered
    if (this.take('settings', 'settings', false)) this.block(() => this.setting());
    else if (this.take('association')) this.association();
    else {
      this.take('entity');
      this.object();
      let last = 0;
      for (let next = this.clause(last); next > 0; next = this.clause(last)) last = Math.max(last, next);
    }
  }

  /** `( ... )` with columns or other names only. */
  private list(required = true): void {
    if (this.is('(')) this.i = this.afterClose(this.i);
    else if (required) this.stop();
  }

  /** Reads a clause of an entity set and returns its number, 0 for none. `last`: the clause before. */
  private clause(last: number): number {
    if (this.take('as', 'as', last < Clause.Name)) {
      this.text();
      return Clause.Name;
    }
    if (this.take('without', 'without', last < Clause.Columns) || this.take('with', 'with', last < Clause.Columns)) {
      this.list();
      return Clause.Columns;
    }
    if (this.take('key generate local', 'key generate local', last < Clause.Key) || this.take('keys generate local', 'key generate local', last < Clause.Key)) {
      this.text();
      return Clause.Key;
    }
    if (this.take('key', 'key', last < Clause.Key) || this.take('keys', 'key', last < Clause.Key)) {
      this.list();
      return Clause.Key;
    }
    // `etag` is a mistake for it (xsodata.md §3.2): it is read, but not offered
    if (this.take('concurrencytoken', 'concurrencytoken', last < Clause.Token) || this.take('etag', 'concurrencytoken', false)) {
      this.list(false);
      return Clause.Token;
    }
    if (this.take('navigates', 'navigates', last < Clause.Navigation)) {
      this.items(() => {
        this.text();
        if (this.take('as', 'navigates as')) this.text();
        else this.stop();
        if (!this.take('from principal', 'from')) this.take('from dependent', 'from');
      });
      return Clause.Navigation;
    }
    if (this.take('aggregates always', 'aggregates always', last < Clause.Aggregates)) {
      if (this.is('(')) this.items(() => void ['SUM', 'AVG', 'MIN', 'MAX'].some((f) => this.take(`${f} of`, 'aggregate')));
      return Clause.Aggregates;
    }
    const parameters = last < Clause.Parameters;
    if (this.take('parameters via key and', 'parameters via', false) || this.take('parameters via', 'parameters via', parameters)) {
      const entity = this.take('entity', 'parameters entity');
      if (entity) this.string();
      else this.stop();
      if (this.take('results property')) this.text();
      return Clause.Parameters;
    }
    // `create` (8), `update` (9), `delete` (10)
    return this.modification(last);
  }

  /** `( <item>, ... )` */
  private items(item: () => void): void {
    if (!this.skip('(')) return this.stop();
    while (!this.done && !this.is(')') && !this.is(';') && !this.is('}')) {
      if (this.insideItem()) return;
      item();
      while (!this.done && !this.is(',') && !this.is(')') && !this.is(';') && !this.is('}')) this.i++;
      this.skip(',');
    }
    this.skip(')');
  }

  /** Reads `create`, `update` or `delete` and returns its number as a clause, 0 for none. */
  private modification(last: number): number {
    const k = MODIFICATIONS.findIndex((m, n) => this.take(m, m, last < Clause.Modification + n));
    if (k < 0) return 0;
    if (this.take('forbidden')) return Clause.Modification + k;
    const using = this.take('using');
    if (using) this.text();
    if (this.take('events')) this.items(() => (EVENTS.some((e) => this.take(e)) ? this.text() : this.stop()));
    else if (!using) this.stop();
    return Clause.Modification + k;
  }

  private association(): void {
    this.take('via parameters');
    this.text();
    this.take('with referential constraint');
    for (const end of ['principal', 'dependent']) {
      if (!this.take(end)) {
        this.stop();
        continue;
      }
      this.text();
      this.list(false);
      if (this.take('multiplicity')) this.text();
      else this.stop();
    }
    let last = 0;
    if (this.take('over')) {
      this.object();
      if (this.take('principal', 'over principal')) this.list();
      else this.stop();
      if (this.take('dependent', 'over dependent')) this.list();
      else this.stop();
    } else if (this.take('no storage')) last = Infinity;
    else if (!this.take('storage on principal', 'storage on')) this.take('storage on dependent', 'storage on');
    for (let next = this.modification(last); next > 0; next = this.modification(last)) last = Math.max(last, next);
  }

  private annotation(): void {
    this.take('enable OData4SAP');
  }

  private setting(): void {
    if (this.take('limits')) {
      const read = new Set<string>();
      const limit = (name: string): boolean => {
        if (!this.take(name, name, /^(?:limits|,)$/i.test(this.before) && !read.has(name))) return false;
        read.add(name);
        return true;
      };
      while (limit('max_records') || limit('max_expanded_records')) {
        if (this.skip('=')) this.i++;
        else this.stop();
        this.skip(',');
      }
      return;
    }
    for (const setting of ['support null', 'content cache-control', 'metadata cache-control', 'hints']) if (this.take(setting)) return;
  }
}

const isCode = (t: XsodataToken): boolean => t.type !== 'lineComment' && t.type !== 'blockComment' && t.type !== 'raw';

export function odataKeywords(text: string): readonly KeywordMark[] {
  return new ServiceKeywordReader(xsodataTokenize(text).filter(isCode)).read();
}

/** What can stand after the tokens `before`, which end at the cursor. */
export function odataKeywordOptions(before: readonly XsodataToken[]): KeywordOptions {
  return new ServiceKeywordReader(before.filter(isCode), true).complete();
}
