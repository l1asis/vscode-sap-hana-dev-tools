/**
 * The keywords of an OData service definition (`.xsodata`) `[XSC]` `[XSA]` for the hover cards. Grammar:
 * docs/specs/grammars/xsodata.md §5; cards: docs/specs/diagnostics/sql-intellisense.md §2.15. Pure TypeScript, no VS Code
 * dependency.
 */
import { xsodataTokenize, type XsodataToken } from '../formatter/xsodata';
import { KeywordReader, type KeywordCard, type KeywordMark } from './keyword-reader';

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
    text: 'Adds an ETag, so that an update fails when another user changed the row. It is made from the listed properties, or from all that are no key. `etag` is the same.',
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
    syntax: ['settings { support null; content cache-control "<directives>"; limits max_records = <n>; }'],
    text: 'Settings of the whole service.',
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
  },
  limits: {
    syntax: ['limits max_records = <n>, max_expanded_records = <n>;'],
    text: 'The most records in one response. A request for more gets the status 400.',
  },
  max_records: { syntax: ['max_records = <n>'], text: 'The most records of a request without `$expand`. Default `1000`.' },
  max_expanded_records: { syntax: ['max_expanded_records = <n>'], text: 'The most records of a request with `$expand`. Default `10000`.' },
};

const MODIFICATIONS = ['create', 'update', 'delete'] as const;
const EVENTS = ['before', 'after', 'precommit', 'postcommit'] as const;

class ServiceKeywordReader extends KeywordReader<XsodataToken> {
  read(): readonly KeywordMark[] {
    while (!this.done) {
      if (this.take('service')) {
        this.take('namespace');
        this.string();
        this.block(() => this.entry());
      } else if (this.take('annotations')) this.block(() => this.annotation());
      else if (this.take('settings')) this.block(() => this.setting());
      else this.i++;
    }
    return this.marks;
  }

  private string(): boolean {
    if (this.code[this.i]?.type !== 'string') return false;
    this.i++;
    return true;
  }

  /** `{ <entry>; ... }`; every entry ends at `;`, at the latest at `}`. */
  private block(entry: () => void): void {
    if (!this.skip('{')) return;
    while (!this.done && !this.skip('}')) {
      entry();
      while (!this.done && !this.is(';') && !this.is('}')) this.i = this.is('(') || this.is('{') ? this.afterClose(this.i) : this.i + 1;
      this.skip(';');
    }
  }

  private entry(): void {
    if (this.take('settings')) this.block(() => this.setting());
    else if (this.take('association')) this.association();
    else {
      this.take('entity');
      this.string();
      if (this.skip('.')) this.string();
      while (this.clause());
    }
  }

  /** `( ... )` with columns or other names only. */
  private list(): void {
    if (this.is('(')) this.i = this.afterClose(this.i);
  }

  private clause(): boolean {
    if (this.take('as')) this.string();
    else if (this.take('without') || this.take('with')) this.list();
    else if (this.take('key generate local') || this.take('keys generate local', 'key generate local')) this.string();
    else if (this.take('key') || this.take('keys', 'key')) this.list();
    else if (this.take('concurrencytoken') || this.take('etag', 'concurrencytoken')) this.list();
    else if (this.take('navigates')) {
      this.items(() => {
        this.string();
        if (this.take('as', 'navigates as')) this.string();
        if (this.word() === 'from' && /^(?:principal|dependent)$/.test(this.word(1))) this.mark('from', 2);
      });
    } else if (this.take('aggregates always')) {
      this.items(() => {
        if (/^(?:sum|avg|min|max)$/.test(this.word()) && this.word(1) === 'of') this.mark('aggregate', 2);
      });
    } else if (this.take('parameters via key and', 'parameters via') || this.take('parameters via')) {
      if (this.take('entity', 'parameters entity')) this.string();
      if (this.take('results property')) this.string();
    } else return this.modification();
    return true;
  }

  /** `( <item>, ... )` */
  private items(item: () => void): void {
    if (!this.skip('(')) return;
    while (!this.done && !this.is(')') && !this.is(';') && !this.is('}')) {
      item();
      while (!this.done && !this.is(',') && !this.is(')') && !this.is(';') && !this.is('}')) this.i++;
      this.skip(',');
    }
    this.skip(')');
  }

  private modification(): boolean {
    if (!MODIFICATIONS.some((m) => this.take(m))) return false;
    if (this.take('forbidden')) return true;
    if (this.take('using')) this.string();
    if (this.take('events')) this.items(() => void EVENTS.some((e) => this.take(e)));
    return true;
  }

  private association(): void {
    this.take('via parameters');
    this.string();
    this.take('with referential constraint');
    for (const end of ['principal', 'dependent']) {
      if (!this.take(end)) continue;
      this.string();
      this.list();
      if (this.take('multiplicity')) this.string();
    }
    if (this.take('over')) {
      this.string();
      if (this.skip('.')) this.string();
      if (this.take('principal', 'over principal')) this.list();
      if (this.take('dependent', 'over dependent')) this.list();
    }
    if (!this.take('no storage') && this.ahead('storage on') && /^(?:principal|dependent)$/.test(this.word(2))) this.mark('storage on', 3);
    while (this.modification());
  }

  private annotation(): void {
    this.take('enable odata4sap', 'enable OData4SAP');
  }

  private setting(): void {
    if (this.take('limits')) {
      while (this.take('max_records') || this.take('max_expanded_records')) {
        if (this.skip('=')) this.i++;
        this.skip(',');
      }
    } else this.takeAny(['support null', 'content cache-control', 'metadata cache-control', 'hints']);
  }
}

export function odataKeywords(text: string): readonly KeywordMark[] {
  return new ServiceKeywordReader(xsodataTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment' && t.type !== 'raw')).read();
}
