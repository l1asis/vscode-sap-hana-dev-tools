/**
 * The keywords, primitive types and annotations of CDS (`.hdbdd` `[XSC]`, `.hdbcds` `[XSA]` `[HDI]`) for the hover cards.
 * Grammar: docs/specs/grammars/cds.md §4; cards: docs/specs/diagnostics/sql-intellisense.md §2.15.
 *
 * Almost every keyword of CDS can also be a name (`key key : Integer`). So the reader follows the grammar and marks a word
 * only where the grammar expects the keyword; it steps over names. It does not check the code: a part that it does not
 * know ends at the next `;` or closing bracket. Pure TypeScript, no VS Code dependency.
 */
import { cdsSqlType } from '../analyzer/cds-types';
import { CDS_TYPES, type CdsTypeEntry } from '../analyzer/type-catalog';
import { cdsTokenize, type CdsToken } from '../formatter/cds';
import { CDS_ANNOTATION_CARDS, CDS_CARDS } from './cds-keyword-cards';
import { KeywordReader, type KeywordCard, type KeywordMark } from './keyword-reader';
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

class CdsKeywordReader extends KeywordReader<CdsToken> {
  /** The names of the file's own artifacts and imports: they hide the primitive types. */
  private readonly own = new Set<string>();

  read(): readonly KeywordMark[] {
    this.collectNames();
    while (!this.done) this.members();
    return this.marks;
  }

  private collectNames(): void {
    this.code.forEach((t, k) => {
      if (t.type !== 'word') return;
      const name = this.code[k + 1];
      if (/^(?:type|entity|view|context)$/i.test(t.text) && this.isName(name)) this.own.add(name.text.replace(/"/g, ''));
      if (!/^using$/i.test(t.text)) return;
      let last = k + 1;
      while (this.code[last + 1] && this.code[last + 1].text !== ';') last++;
      if (this.isName(this.code[last])) this.own.add(this.code[last].text.replace(/"/g, ''));
    });
  }

  // ---- names and brackets -------------------------------------------------------------------------------------------

  private isName(t: CdsToken | undefined): t is CdsToken {
    return t?.type === 'word' || t?.type === 'qident' || t?.type === 'bident';
  }

  private nameAhead(k: number): boolean {
    return this.isName(this.code[this.i + k]);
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
    if (!this.code[this.i - 1] || this.code[this.i - 1].text !== '}') while (!this.atEnd()) this.step();
  }

  private step(): void {
    this.i = this.is('(') || this.is('[') || this.is('{') ? this.afterClose(this.i) : this.i + 1;
  }

  /** `( ... )` or `[ ... ]` that holds names or numbers only. */
  private brackets(): void {
    if (this.is('(') || this.is('[')) this.i = this.afterClose(this.i);
  }

  /** Reads with `item` until the bracket ends; an item that reads nothing is stepped over. */
  private each(sign: string, item: () => void): void {
    while (!this.done && !this.skip(sign)) {
      // an open `(` or `[` ends with its statement
      if (sign !== '}' && (this.is(';') || this.is('}'))) return;
      const from = this.i;
      item();
      if (this.i === from) this.i++;
    }
  }

  private takeOf(phrases: Readonly<Record<string, string>>): boolean {
    const hit = Object.keys(phrases).filter((p) => this.ahead(p)).sort((a, b) => b.length - a.length)[0];
    return hit !== undefined && this.take(hit, phrases[hit]);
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
  }

  private annotationValue(path: string): void {
    if (this.skip('[')) {
      this.each(']', () => (this.is(',') ? void this.i++ : this.annotationValue(path)));
    } else if (this.skip('{')) {
      this.each('}', () => {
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

  // ---- artifacts ----------------------------------------------------------------------------------------------------

  /** The artifacts of a file, or of a context or access policy up to its `}`. */
  private members(): void {
    this.each('}', () => {
      this.annotations();
      this.artifact();
      this.skip(';');
    });
  }

  private artifact(): void {
    if (this.word() === 'define' && this.word(1)) this.take('define');
    if (this.take('namespace')) this.name();
    else if (this.take('using')) {
      // the path, up to its alias; a package can have signs that no name has (`my-app.db::Model`)
      while (!this.atEnd() && this.word() !== 'as') this.i++;
      if (this.take('as', 'using as')) this.name();
    } else if (this.take('in package')) this.name();
    else if (this.take('package')) {
      this.name();
      if (this.take('depends on', 'package')) while (!this.atEnd()) this.step();
    } else if (this.nameAhead(1) && (this.take('context') || this.take('accesspolicy'))) {
      this.name();
      if (this.skip('{')) this.members();
    } else if (this.nameAhead(1) && this.word() === 'service') {
      this.i += 2;
      if (this.skip('{')) this.members();
    } else if (this.take('temporary entity') || (this.nameAhead(1) && this.take('entity'))) {
      this.name();
      this.entityBody();
    } else if (this.take('table type') || (this.nameAhead(1) && this.take('type'))) {
      this.name();
      this.typeBody();
    } else if (this.nameAhead(1) && this.take('annotation')) {
      this.name();
      this.typeBody();
    } else if (this.nameAhead(1) && this.take('view')) this.view();
    else if (this.nameAhead(1) && this.take('association')) {
      this.name();
      this.associationTarget();
    } else if (this.nameAhead(1) && this.take('const')) {
      this.name();
      this.typeBody();
      this.modifiers();
    } else if (this.nameAhead(1) && this.take('extend')) this.extend();
    else if (this.nameAhead(1) && this.take('aspect')) {
      this.name();
      if (this.take('as', 'aspect')) this.query();
    } else if (this.nameAhead(1) && this.take('role')) {
      this.name();
      if (this.take('extends role')) this.name();
      if (this.skip('{')) this.members();
    } else if (this.take('grant select on') || (this.nameAhead(1) && this.take('grant'))) {
      this.name();
      if (this.take('where')) this.expression();
    } else {
      // a block after a word that is no keyword (yet) is read all the same
      this.i++;
      return;
    }
    this.rest();
  }

  private typeBody(): void {
    if (this.skip(':')) this.type();
    else if (this.skip('{')) this.elements();
  }

  private entityBody(): void {
    if (this.skip('{')) this.elements();
    this.series();
    if (this.take('technical configuration') && this.skip('{')) this.technicalConfiguration();
  }

  /** `extend [context | entity | type | view] <name> with ...` */
  private extend(): void {
    const kind = /^(?:context|entity|type|view)$/.test(this.word()) && this.nameAhead(1) ? this.word() : '';
    // the word before the name belongs to the statement
    if (kind) this.mark('extend');
    this.name();
    this.take('with', 'extend');
    if (this.is('{')) {
      if (kind === 'view') this.selectList();
      else if (kind === 'entity') this.entityBody();
      else {
        this.i++;
        const artifact = kind === 'context' || (kind === '' && /^(?:context|entity|type|view)$/.test(this.word()) && this.nameAhead(1));
        if (artifact) this.members();
        else this.elements();
      }
    } else this.entityBody();
  }

  // ---- elements -----------------------------------------------------------------------------------------------------

  /** The elements of an entity, a type or a `mixin`, up to the `}`. */
  private elements(): void {
    this.each('}', () => {
      this.annotations();
      this.element();
      if (this.code[this.i - 1].text !== '}') while (!this.atEnd() && !this.is(',')) this.step();
      if (!this.skip(';')) this.skip(',');
    });
  }

  private element(): void {
    if (this.series()) return;
    if (this.word() === 'const' && this.nameAhead(1)) this.take('const');
    if (this.word() === 'element' && this.nameAhead(1)) this.take('element');
    if (this.word() === 'key' && this.nameAhead(1)) this.take('key');
    if (this.word() === 'virtual' && this.nameAhead(1)) this.i++;
    if (!this.nameAhead(0)) return;
    this.name();
    this.typeBody();
    this.modifiers();
  }

  /** What follows the type of an element. */
  private modifiers(): void {
    for (;;) {
      if (this.take('not null') || this.take('null')) continue;
      if (this.take('default')) {
        this.operand();
        continue;
      }
      if (this.take('generated always as identity', 'generated as identity') || this.take('generated by default as identity', 'generated as identity')) this.identityOptions();
      else if (this.skip('=') || this.take('generated always as')) this.expression();
      else return;
    }
  }

  private identityOptions(): void {
    if (!this.skip('(')) return;
    this.each(')', () => {
      if (this.ahead('reset by')) {
        this.take('reset by');
        if (this.skip('(')) {
          this.query();
          this.close(')');
        }
      } else if (!this.takeOf(IDENTITY_WORDS)) this.step();
    });
  }

  // ---- types --------------------------------------------------------------------------------------------------------

  private type(): void {
    if (this.take('type of')) return this.name();
    if (this.take('array of')) return this.type();
    if (this.skip('{')) return this.elements();
    if (/^(?:association|composition)$/.test(this.word()) && (this.is('[', 1) || this.word(1) === 'to')) {
      if (this.word() === 'association') this.take('association');
      else this.i++;
      return this.associationTarget();
    }
    const from = this.i;
    this.name();
    const path = this.code.slice(from, this.i);
    const name = path.map((t) => t.text).join('');
    this.brackets();
    const entry = TYPES_BY_NAME.get(name.toLowerCase());
    if (entry && path.every((t) => t.type === 'word' || t.text === '.') && !this.own.has(path[0].text)) {
      const end = this.i;
      const written = this.code.slice(from, end).map((t) => t.text).join('');
      this.i = from;
      this.mark(typeCard(entry, written), path.length);
      this.i = end;
    }
    if (this.is('{', 1) && this.take('enum')) this.brackets();
    // the values of the enumeration
    if (this.is('{')) this.i = this.afterClose(this.i);
  }

  /** `[<cardinality>] to <entity> [{ <keys> } | on <condition>]` */
  private associationTarget(): void {
    this.brackets();
    if (!this.take('to', 'association')) return;
    if (/^(?:many|one)$/.test(this.word()) && this.nameAhead(1)) this.i++;
    this.name();
    if (this.skip('{')) {
      this.each('}', () => {
        this.name();
        if (this.take('as', 'association as')) this.name();
        this.modifiers();
        this.skip(',');
      });
    } else if (this.take('on', 'association on')) this.expression();
  }

  // ---- tables -------------------------------------------------------------------------------------------------------

  private series(): boolean {
    if (this.word() !== 'series' || !this.is('(', 1)) return false;
    this.take('series');
    this.i++;
    this.each(')', () => {
      if (this.word() === 'interval') {
        // `interval <n> <unit>`
        const unit = /^(?:year|month|day|hour|minute|second)s?$/.test(this.word(2));
        this.take('interval');
        if (unit) {
          this.i++;
          this.mark('interval');
        }
      } else if (!this.takeOf(SERIES_WORDS)) this.step();
    });
    return true;
  }

  private technicalConfiguration(): void {
    this.each('}', () => {
      if (this.take('column store') || this.take('row store') || this.take('migration disabled')) this.take('migration disabled');
      else if (this.take('unique index') || this.take('index')) this.index();
      else if (this.take('fulltext index')) {
        this.name();
        this.take('on', 'fulltext index');
        this.brackets();
        while (!this.atEnd()) if (!this.takeOf(FULLTEXT_PARAMETERS)) this.step();
      } else if (this.take('fuzzy search index on')) this.brackets();
      else if (this.take('partition by')) this.partitions();
      else if (this.word() === 'group' || this.ahead('no group')) {
        if (!this.take('no group', 'group')) while (/^(?:type|subtype|name)$/.test(this.word(1)) && this.word() === 'group') {
          this.mark('group', 2);
          this.i++;
        }
      } else if (this.take('unload priority')) this.i++;
      else if (!this.take('no auto merge', 'auto merge') && !this.take('auto merge') && !this.take('using default storage', 'storage')) {
        this.take('using extended storage', 'storage');
      }
      while (!this.atEnd()) this.step();
      this.skip(';');
    });
  }

  private index(): void {
    this.name();
    this.take('on', 'index');
    if (this.skip('(')) {
      this.each(')', () => {
        this.name();
        if (!this.take('asc', 'index order')) this.take('desc', 'index order');
        this.skip(',');
      });
    }
    if (!this.take('asc', 'index order')) this.take('desc', 'index order');
  }

  private partitions(): void {
    let depth = 0;
    while (!this.done && !this.is(';') && !this.is('}')) {
      const elements = /^(?:hash|range)$/.test(this.word());
      if (this.takeOf(PARTITION_WORDS)) {
        // the elements of `hash (...)` and `range (...)`
        if (elements) this.brackets();
        continue;
      }
      if (this.is('(')) depth++;
      else if (this.is(')') && --depth < 0) return;
      this.i++;
    }
  }

  // ---- queries ------------------------------------------------------------------------------------------------------

  private view(): void {
    this.name();
    if (this.take('with parameters')) {
      while (!this.atEnd()) {
        this.annotations();
        this.name();
        if (!this.skip(':')) break;
        this.type();
        this.modifiers();
        if (!this.skip(',')) break;
      }
    }
    if (this.take('as', 'view as')) this.query();
  }

  private query(): void {
    if (!this.take('select from')) return;
    this.source();
    for (;;) {
      if (this.word() === 'mixin' && this.is('{', 1)) {
        this.take('mixin');
        this.i++;
        this.elements();
        this.take('into');
      } else if (this.take('distinct')) continue;
      else if (this.word() === 'top' && this.code[this.i + 1]?.type === 'number') {
        this.take('top');
        this.i++;
      } else if (this.is('{')) this.selectList();
      else if (this.take('where') || this.take('having')) this.expression();
      else if (this.take('group by')) this.list();
      else if (this.take('order by')) {
        do {
          this.expression();
          if (!this.take('asc', 'sort order')) this.take('desc', 'sort order');
          if (!this.take('nulls first', 'nulls')) this.take('nulls last', 'nulls');
        } while (this.skip(','));
      } else if (this.take('limit') || this.take('offset')) this.operand();
      else if (this.take('union all') || this.take('union')) {
        if (this.is('(')) this.operand();
        else return this.query();
      } else if (!this.take('with structured privilege check')) return;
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
      if (this.skip(',') || this.takeOf(JOINS)) {
        this.sourceItem();
        if (this.take('on', 'join on')) this.expression();
      } else return;
    }
  }

  private sourceItem(): void {
    if (this.skip('(')) {
      if (this.ahead('select from')) this.query();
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
      if (this.word() === 'key' && this.nameAhead(1) && this.word(1) !== 'as') this.take('key', 'select key');
      this.expression();
      if (this.take('as', 'select as')) this.name();
      else if (this.nameAhead(0)) this.i++;
      if (this.skip(':')) this.type();
      while (!this.atEnd() && !this.is(',')) this.step();
      this.skip(',');
    });
  }

  // ---- expressions --------------------------------------------------------------------------------------------------

  /** Operands with operators between them; ends at the first token that cannot go on. */
  private expression(): void {
    for (;;) {
      while (this.take('not') || this.skip('-') || this.skip('+'));
      if (!this.operand()) return;
      while (this.take('is not null', 'is null') || this.take('is null'));
      if (this.take('and') || this.take('or')) continue;
      if (this.take('between') || this.take('not between', 'between')) {
        while (this.skip('-') || this.skip('+'));
        this.sum();
        if (!this.take('and', 'between')) return;
        this.sum();
        if (this.take('and') || this.take('or')) continue;
        return;
      }
      if (this.take('like') || this.take('not like', 'like') || this.take('escape') || this.take('in') || this.take('not in', 'in')) continue;
      if (this.code[this.i]?.type !== 'op') return;
      this.i++;
      this.quantifier();
    }
  }

  /** The bound of `between`: an expression without `and` and `or`. */
  private sum(): void {
    while (this.operand() && this.code[this.i]?.type === 'op') this.i++;
  }

  /** `= any ( <query> )` */
  private quantifier(): void {
    if (!this.is('(', 1)) return;
    if (!this.take('any') && !this.take('some', 'any')) this.take('all');
  }

  private operand(): boolean {
    const t = this.code[this.i];
    if (!t) return false;
    if (this.skip('(')) {
      this.arguments();
      return true;
    }
    if (this.skip(':')) return this.path();
    if (/^(?:number|string|typedLiteral|enumSym|raw)$/.test(t.type)) {
      this.i++;
      return true;
    }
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
    if (this.word() === 'case' && !/^[.,;:})[\]]$/.test(this.code[this.i + 1]?.text ?? '}') && !/^(?:as|and|or)$/.test(this.word(1))) return this.caseExpression();
    if (this.is('(', 1)) {
      if (this.take('exists')) return this.operand();
      if (this.take('cast')) {
        this.i++;
        this.expression();
        if (this.take('as', 'cast')) this.type();
        this.close(')');
        return true;
      }
    }
    if (this.word() === 'new' && this.nameAhead(1) && this.is('(', 2)) this.take('new');
    if (this.word() === 'aspect' && this.is(':', 1)) {
      this.take('aspect', 'aspect value');
      this.i++;
    }
    return this.path();
  }

  private caseExpression(): boolean {
    this.take('case');
    if (this.word() !== 'when') this.expression();
    while (this.take('when', 'case')) {
      this.expression();
      if (this.take('then', 'case')) this.expression();
    }
    if (this.take('else', 'case')) this.expression();
    this.take('end', 'case');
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
        this.expression();
        this.close(']');
      } else if ((this.is('.') || this.is('::')) && this.nameAhead(1)) this.i += 2;
      else if (this.is('.') && this.is('{', 1)) {
        this.i++;
        this.selectList();
        return true;
      } else return true;
    }
  }

  /** After `(`: a query, or expressions; the arguments of a view have names (`limit : 10`, `limit => 10`). */
  private arguments(): void {
    if (this.ahead('select from')) this.query();
    else {
      this.each(')', () => {
        if (this.word() === 'distinct' && !this.is(')', 1) && !this.is(',', 1)) this.take('distinct', 'aggregate distinct');
        if (this.nameAhead(0) && this.is(':', 1)) this.i += 2;
        this.expression();
        this.skip(',');
      });
      return;
    }
    this.close(')');
  }
}

/** The marks of a CDS file. */
export function cdsKeywords(text: string): readonly KeywordMark[] {
  return new CdsKeywordReader(cdsTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment' && t.type !== 'raw')).read();
}
