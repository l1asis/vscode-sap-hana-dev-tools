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
    text: 'Adds an ETag, so that an update fails when another user changed the row. It is made from the listed properties, or from all that are no key. XS Classic rejects it with a generated key, XS Advanced with `aggregates` and with key columns in the list.',
  },
  'generated concurrencytoken': {
    syntax: ['key generate local "<property>" concurrencytoken', 'key generate local "<property>" concurrencytoken ("<column>", "<column>")'],
    text: 'An ETag for an entity set with a generated key. The list cannot have the generated property.',
    only: 'xsa',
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
    text: 'Function that aggregates the column. In XS Advanced, the entity set cannot have a `concurrencytoken` as well.',
  },
  'aggregate count': { syntax: ['COUNT of "<column>"'], text: 'Counts the values of the column.', only: 'xsa' },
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
  scopes: {
    syntax: ['scopes (create ("<scope>"), read ("<scope>"), update ("<scope>"), delete ("<scope>"));', '"<object>" as "<entity set>" scopes (read ("<scope>"));'],
    text: 'Scopes of `xs-security.json` that a user needs for each operation. An entry of the service names all four. An entity set can then ask for a second scope for some of them. `$metadata` and the service document need no scope.',
    only: 'xsa',
  },
  scope: {
    syntax: ['create ("<scope>")', 'read ("<scope>")', 'update ("<scope>")', 'delete ("<scope>")'],
    text: 'The scope for this operation. Only one can stand here.',
    only: 'xsa',
  },
  'scope debug': {
    syntax: ['debug ("<scope>")'],
    text: 'The scope for the debug view (`sap-ds-debug`), only in the entry of the service. Without it, a service with scopes refuses this view.',
    only: 'xsa',
  },
  admindata: {
    syntax: ['admindata add created by, add created at, add modified by, add modified at', 'admindata skip modified by'],
    text: 'The service fills the columns `CREATED_BY`, `CREATED_AT`, `MODIFIED_BY` and `MODIFIED_AT` with the user and the time. In `settings` for all entity sets, at an entity set for this one, which wins.',
    only: 'xsa',
  },
  'admindata entry': {
    syntax: ['add created by', 'add created at', 'add modified by', 'add modified at', 'skip created by'],
    text: '`add` fills the column and `skip` leaves it to the request. `created` is set when a row is inserted, `modified` also when it is updated.',
    only: 'xsa',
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
  max_body_size: { syntax: ['max_body_size = <size>'], text: 'The largest body of a request, in bytes or with a unit, such as `5mb`. A larger one gets the status 413. Default `10mb`.', only: 'xsa' },
  noDimensionAnnoOnTextProperty: {
    syntax: ['noDimensionAnnoOnTextProperty true;'],
    text: 'In an entity set for a calculation view, a property that is the text of another one gets no `sap:aggregation-role="dimension"` in `$metadata`.',
    only: 'xsa',
  },
};

const MODIFICATIONS = ['create', 'update', 'delete'] as const;
const EVENTS = ['before', 'after', 'precommit', 'postcommit'] as const;
const ADMINDATA = ['created by', 'created at', 'modified by', 'modified at'] as const;
/** After these signs the next statement of a block starts. */
const STATEMENT_START = /^[{;]$/;

/** The clauses of an entity set in their order; each stands once. */
const enum Clause {
  Name = 1,
  Columns,
  Key,
  Token,
  Order,
  Navigation,
  Expand,
  Aggregates,
  Parameters,
  /** `create`; `update` and `delete` follow. */
  Modification,
  /** `scopes` or `admindata`: only one of them can stand. */
  Last = Modification + 3,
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
    else if (this.take('scopes')) this.scopes([...MODIFICATIONS, 'read', 'debug']);
    else if (this.passes('metadata using')) this.text();
    else {
      this.take('entity');
      this.object();
      let last = 0;
      let generated = false;
      const clause = (): number => {
        if (this.word() === 'key' || this.word() === 'keys') generated = this.word(1) === 'generate';
        return this.clause(last, generated);
      };
      for (let next = clause(); next > 0; next = clause()) last = Math.max(last, next);
    }
  }

  /** `( ... )` with columns or other names only. */
  private list(required = true): void {
    if (this.is('(')) this.i = this.afterClose(this.i);
    else if (required) this.stop();
  }

  /** Steps over the words of a clause that has no card, as nothing is known about what it does (xsodata.md §5.2). */
  private passes(phrase: string): boolean {
    if (!this.ahead(phrase)) return false;
    this.i += phrase.split(' ').length;
    return true;
  }

  /** `(<operation> ("<scope>"), ...)` */
  private scopes(operations: readonly string[]): void {
    const read = new Set<string>();
    this.items(() => {
      const operation = operations.find((o) => this.take(o, o === 'debug' ? 'scope debug' : 'scope', !read.has(o)));
      if (operation === undefined) return this.stop();
      read.add(operation);
      this.list();
    });
  }

  /** `add created by, skip modified at` */
  private admindata(): void {
    const read = new Set<string>();
    do {
      const entry = ADMINDATA.find((e) => ['add', 'skip'].some((mode) => this.take(`${mode} ${e}`, 'admindata entry', !read.has(e))));
      if (entry === undefined) return this.stop();
      read.add(entry);
    } while (this.skip(','));
  }

  /** Reads a clause of an entity set and returns its number, 0 for none. `last`: the clause before. `generated`: the key is generated. */
  private clause(last: number, generated: boolean): number {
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
    const token = generated ? 'generated concurrencytoken' : 'concurrencytoken';
    if (this.take('concurrencytoken', token, last < Clause.Token) || this.take('etag', token, false)) {
      this.list(false);
      return Clause.Token;
    }
    if (this.passes('retain order')) return Clause.Order;
    if (this.take('navigates', 'navigates', last < Clause.Navigation)) {
      this.items(() => {
        this.text();
        if (this.take('as', 'navigates as')) this.text();
        else this.stop();
        if (!this.take('from principal', 'from')) this.take('from dependent', 'from');
      });
      return Clause.Navigation;
    }
    if (this.passes('expand via global temporary table')) return Clause.Expand;
    if (this.take('aggregates always', 'aggregates always', last < Clause.Aggregates)) {
      if (this.is('(')) this.items(() => void ['SUM', 'AVG', 'MIN', 'MAX', 'COUNT'].some((f) => this.take(`${f} of`, f === 'COUNT' ? 'aggregate count' : 'aggregate')));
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
    if (this.take('scopes', 'scopes', last < Clause.Last)) {
      this.scopes([...MODIFICATIONS, 'read']);
      return Clause.Last;
    }
    if (this.take('admindata', 'admindata', last < Clause.Last)) {
      this.admindata();
      return Clause.Last;
    }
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
      while (limit('max_records') || limit('max_expanded_records') || limit('max_body_size')) {
        if (this.skip('=')) {
          this.i++;
          // the unit of `5mb`
          if (/^[kmgtp]b$/.test(this.word())) this.i++;
        } else this.stop();
        this.skip(',');
      }
      return;
    }
    if (this.take('admindata')) return this.admindata();
    if (this.take('noDimensionAnnoOnTextProperty')) return this.stop();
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
