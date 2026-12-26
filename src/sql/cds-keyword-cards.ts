/**
 * The texts of the hover cards for the keywords and annotations of CDS (`.hdbdd` `[XSC]`, `.hdbcds` `[XSA]` `[HDI]`).
 * Facts: docs/specs/grammars/cds.md §3; cards: docs/specs/diagnostics/sql-intellisense.md §2.15. Pure TypeScript, no
 * VS Code dependency.
 */
import type { KeywordCard } from './keyword-reader';

export const CDS_CARDS: Readonly<Record<string, KeywordCard>> = {
  // ---- header -------------------------------------------------------------------------------------------------------
  namespace: {
    syntax: ['namespace <name space>;'],
    text: 'First part of the run-time names: `<name space>::<artifact>`. In a `.hdbdd` file it is the package of the file, in a `.hdbcds` file the name space that `.hdinamespace` gives the folder.',
  },
  using: {
    syntax: ['using <name space>::<artifact>;', 'using <name space>::<artifact> as <alias>;'],
    text: 'Makes an artifact of another file known in this one, by its last name or by the alias.',
  },
  'using as': {
    syntax: ['using <name space>::<artifact> as <alias>;'],
    text: 'Name of the artifact in this file.',
  },
  package: {
    syntax: ['package <package>;', 'package <package> depends on <package>, <package>;'],
    text: 'Describes an extension package, in the file `package.hdbcds`. The package can extend artifacts of the packages it depends on.',
    only: 'hdbcds',
  },
  'in package': {
    syntax: ['in package <package>;'],
    text: 'Extension package that the `extend` statements of this file belong to.',
    only: 'hdbcds',
  },
  // ---- artifacts ----------------------------------------------------------------------------------------------------
  define: {
    syntax: ['define entity <name> { <elements> };', 'define view <name> as select from <source> { <elements> };'],
    text: 'Optional word before a declaration, without an effect.',
  },
  context: {
    syntax: ['context <name> { <artifacts> };'],
    text: 'Groups artifacts in one file. Its name becomes part of their run-time names: `<name space>::<context>.<artifact>`.',
  },
  entity: {
    syntax: ['entity <name> { key <element> : <type>; <element> : <type>; };'],
    text: 'Becomes a table. An element with a structured type becomes one column for each of its elements: `<element>.<sub-element>`.',
  },
  'temporary entity': {
    syntax: ['temporary entity <name> { <elements> };'],
    text: 'Becomes a global temporary table: every session sees only its own rows, and they are gone at its end.',
    only: 'hdbcds',
  },
  type: {
    syntax: ['type <name> : <type>;', 'type <name> { <element> : <type>; };'],
    text: 'A type for elements, for parameters and for other types. In a `.hdbdd` file a structured type also becomes a table type, see `@GenerateTableType`; in a `.hdbcds` file only `table type` does.',
  },
  'table type': {
    syntax: ['table type <name> { <element> : <type>; };'],
    text: 'A structured type that also becomes a table type of the database, for example for the parameters of procedures.',
    only: 'hdbcds',
  },
  view: {
    syntax: ['view <name> as select from <source> { <element>, <element> as <alias> };'],
    text: 'Becomes a view. The list of elements follows the source, in braces.',
  },
  'view as': {
    syntax: ['view <name> as select from <source> { <elements> };'],
    text: 'Starts the query of the view.',
  },
  'with parameters': {
    syntax: ['view <name> with parameters <parameter> : <type>, <parameter> : <type> as select from <source> { <elements> };'],
    text: 'Input parameters of the view. The query reads them as `:<parameter>` or `$parameters.<parameter>`.',
    only: 'hdbcds',
  },
  annotation: {
    syntax: ['annotation <name> : <type>;', 'annotation <name> { <element> : <type>; };'],
    text: 'Declares an annotation of your own, which artifacts and elements can then have as `@<name>: <value>`.',
  },
  const: {
    syntax: ['const <name> : <type> = <value>;'],
    text: 'A constant for expressions of the file: `:<name>`.',
  },
  extend: {
    syntax: [
      'extend entity <entity> with { <element> : <type>; };',
      'extend type <type> with { <element> : <type>; };',
      'extend view <view> with { <element> as <alias> };',
      'extend context <context> with { <artifacts> };',
    ],
    text: 'Adds elements or artifacts to a definition of another file. The file needs `in package`.',
    only: 'hdbcds',
  },
  // ---- elements -----------------------------------------------------------------------------------------------------
  element: {
    syntax: ['element <name> : <type>;'],
    text: 'Optional word before an element, without an effect.',
  },
  key: {
    syntax: ['key <element> : <type>;'],
    text: 'The element belongs to the primary key of the table and is `not null`. Managed associations to the entity use its key elements.',
  },
  'select key': {
    syntax: ['select from <source> { key <element>, <element> }'],
    text: 'The element belongs to the key of the view. Access policies need it for views with `LargeString` or `LargeBinary` elements.',
  },
  null: {
    syntax: ['<element> : <type> null;'],
    text: 'The column can hold `NULL`. This is the default for elements that are no key.',
  },
  'not null': {
    syntax: ['<element> : <type> not null;'],
    text: 'The column cannot hold `NULL`. Key elements always have this property.',
  },
  default: {
    syntax: ['<element> : <type> default <value>;'],
    text: 'Value of the column in new rows that do not set it.',
  },
  'generated always as': {
    syntax: ['<element> : <type> generated always as <expression>;'],
    text: 'The table stores the result of the expression when a row is written. A calculated field (`= <expression>`) is computed when it is read. Only for column store tables.',
    only: 'hdbcds',
  },
  'generated as identity': {
    syntax: [
      '<element> : <type> generated always as identity;',
      '<element> : <type> generated by default as identity (start with <n> increment by <n>);',
    ],
    text: 'The database numbers new rows. With `always` it sets every value, with `by default` only the missing ones. Only for column store tables.',
    only: 'hdbcds',
  },
  'start with': { syntax: ['identity (start with <n>)'], text: 'First number of the identity column.', only: 'hdbcds' },
  'identity increment': { syntax: ['identity (increment by <n>)'], text: 'Step to the next number of the identity column.', only: 'hdbcds' },
  'identity limit': {
    syntax: ['identity (minvalue <n> maxvalue <n>)', 'identity (no minvalue no maxvalue)'],
    text: 'Smallest and greatest number of the identity column.',
    only: 'hdbcds',
  },
  'identity cycle': {
    syntax: ['identity (cycle)', 'identity (no cycle)'],
    text: 'Whether the numbers start again after the last one.',
    only: 'hdbcds',
  },
  'reset by': {
    syntax: ['identity (reset by (<query>))'],
    text: 'Query for the next number after a restart of the database.',
    only: 'hdbcds',
  },
  enum: {
    syntax: ['<element> : <type> enum { <symbol> = <value>; };'],
    text: 'Names for values of the type. Annotations and defaults use them as `#<symbol>`.',
  },
  'array of': {
    syntax: ['<element> : array of <type>;'],
    text: 'A list of values of this type, for example for an annotation.',
  },
  'type of': {
    syntax: ['<element> : type of <entity>.<element>;'],
    text: 'Takes the type of another element.',
  },
  // ---- associations -------------------------------------------------------------------------------------------------
  association: {
    syntax: [
      '<element> : Association to <entity>;',
      '<element> : Association[1] to <entity> { <key> };',
      '<element> : Association[0..*] to <entity> on <element>.<key> = <key>;',
    ],
    text: 'Leads to rows of another entity. Without `on`, the entity gets columns for the listed elements, or for the key of the target. With `on`, it gets none.\n\nThe number of target rows stands in brackets: `[0..1]` is the default, `[*]` and `[]` are any number.',
  },
  'association on': {
    syntax: ['<element> : Association[0..*] to <entity> on <element>.<key> = <key>;'],
    text: 'Condition of an unmanaged association. The entity gets no columns for it.',
  },
  'association as': {
    syntax: ['<element> : Association to <entity> { <key> as <alias> };'],
    text: 'Name for the column of the key: `<element>.<alias>`.',
  },
  // ---- technical configuration --------------------------------------------------------------------------------------
  'technical configuration': {
    syntax: ['entity <name> { <elements> } technical configuration { <clauses> };'],
    text: 'Storage, indexes and partitions of the table. Every clause ends with `;` and is written as in the SQL statement `CREATE TABLE`.',
  },
  'column store': { syntax: ['technical configuration { column store; }'], text: 'The table stores its data by column. This is the default.' },
  'row store': { syntax: ['technical configuration { row store; }'], text: 'The table stores its data by row, for access to few whole rows. The default is `column store`.' },
  'migration disabled': {
    syntax: ['technical configuration { migration disabled; }'],
    text: 'The activation fails when a change of the entity needs a migration of the table, which copies its data.',
    only: 'hdbcds',
  },
  index: {
    syntax: ['index <name> on (<element>, <element>);', 'index <name> on (<element> asc, <element> desc);'],
    text: 'Creates an index on the columns of the elements. Not together with `@Catalog.index`.',
  },
  'unique index': {
    syntax: ['unique index <name> on (<element>, <element>);'],
    text: 'Creates an index in which two rows cannot have the same values. Not together with `@Catalog.index`.',
  },
  'index order': {
    syntax: ['index <name> on (<element>, <element>) asc;', 'index <name> on (<element> asc, <element> desc);'],
    text: 'Order of the index: `asc` is ascending, the default; `desc` is descending.',
  },
  'fulltext index': {
    syntax: ['fulltext index <name> on (<element>) <parameters>;'],
    text: 'Creates a full-text index, for searches with `CONTAINS`. The parameters are those of the SQL statement `CREATE FULLTEXT INDEX`. An element cannot have a fuzzy search index, too.',
  },
  'fuzzy search index on': {
    syntax: ['fuzzy search index on (<element>);'],
    text: 'Makes fuzzy searches in the column faster. In a `.hdbdd` file, `@SearchIndex.fuzzy` does the same. An element cannot have a full-text index, too.',
  },
  'language column': { syntax: ['language column <element>'], text: 'Element with the language of the text in each row.' },
  'language detection': { syntax: ["language detection ('en', 'de')"], text: 'Languages among which the language of a text is detected.' },
  'mime type': { syntax: ['mime type column <element>', "mime type '<type>'"], text: 'Format of the documents: an element that holds it for each row, or one MIME type for all.' },
  'fuzzy search index': { syntax: ['fuzzy search index on', 'fuzzy search index off'], text: 'Whether the full-text index also speeds up fuzzy searches.' },
  'phrase index ratio': { syntax: ['phrase index ratio <ratio>'], text: 'Memory for the search of phrases, as a part of the size of the full-text index: `0.0` to `1.0`.' },
  'search only': { syntax: ['search only on', 'search only off'], text: 'With `on`, the original text is not stored. This saves memory, but the text cannot be read.' },
  'fast preprocess': { syntax: ['fast preprocess on', 'fast preprocess off'], text: 'With `on`, the text is split into words without a linguistic analysis.' },
  'text analysis': { syntax: ['text analysis on', 'text analysis off'], text: 'With `on`, the analysis writes the words and entities it finds to the table `$TA_<index>`.' },
  'text mining': { syntax: ['text mining on', 'text mining off'], text: 'Whether the index can be used for text mining, for example to find similar documents.' },
  'token separators': { syntax: ["token separators '<signs>'"], text: 'Signs that separate the words of the text.' },
  configuration: { syntax: ["configuration '<name>'"], text: 'Text analysis configuration, such as `EXTRACTION_CORE`, or one of your own.' },
  sync: { syntax: ['sync'], text: 'The index is updated in the transaction that writes the row.' },
  async: { syntax: ['async', 'async flush queue every <n> minutes or after <n> documents'], text: 'The index is updated in the background, after the transaction.' },
  'flush queue': { syntax: ['flush queue every <n> minutes', 'flush queue every <n> minutes or after <n> documents'], text: 'When the waiting changes of an `async` index are processed.' },
  'partition by': {
    syntax: ['partition by hash (<element>) partitions <n>;', 'partition by range (<element>) (partition 1 <= values < 10, partition others);'],
    text: 'Splits the table into partitions, as in the SQL statement `CREATE TABLE`. Without this clause, an activation removes partitions that were created with SQL; see `keeping existing layout`.',
    only: 'hdbcds',
  },
  'keeping existing layout': {
    syntax: ['partition by keeping existing layout;'],
    text: 'An activation keeps the partitions that were created with SQL.',
    only: 'hdbcds',
  },
  hash: { syntax: ['partition by hash (<element>, <element>) partitions <n>;'], text: 'Spreads the rows by a hash value of the elements, which must belong to the primary key.', only: 'hdbcds' },
  range: {
    syntax: ['partition by range (<element>) (partition 1 <= values < 10, partition values = 10, partition others);'],
    text: 'A partition for each range of values. The element must belong to the primary key, except for a second level or with `with partitioning on any columns on`.',
    only: 'hdbcds',
  },
  roundrobin: { syntax: ['partition by roundrobin partitions <n>;'], text: 'Spreads the rows evenly. The table cannot have a primary key.', only: 'hdbcds' },
  partitions: { syntax: ['partitions <n>', 'partitions get_num_servers()'], text: 'Number of partitions. `get_num_servers()` is the number of servers.', only: 'hdbcds' },
  partition: {
    syntax: ['partition 1 <= values < 10', 'partition values = 10', 'partition others'],
    text: 'One partition: values from the first bound up to, but not including, the second one; a single value; or all other values.',
    only: 'hdbcds',
  },
  others: { syntax: ['partition others'], text: 'Takes the rows that fit no other range. Without it, such rows are refused.', only: 'hdbcds' },
  'is current': { syntax: ["partition '00000000' is current"], text: 'Partition of the current rows of a table with a time selection. The value has eight characters.', only: 'hdbcds' },
  'with partitioning on any columns': {
    syntax: ['partition by range (<element>) (<partitions>) with partitioning on any columns on;'],
    text: 'Allows elements that do not belong to the primary key. Not together with `keeping existing layout`.',
    only: 'hdbcds',
  },
  group: {
    syntax: ['group type <type> group subtype <subtype> group name <name>;'],
    text: 'Tables of one group are kept on the same server, so that joins between them are faster.',
    only: 'hdbcds',
  },
  'unload priority': {
    syntax: ['unload priority <n>;'],
    text: 'How early the table is unloaded when memory is short: `0` is never, `9` is first. Default `5`.',
    only: 'hdbcds',
  },
  'auto merge': {
    syntax: ['auto merge;', 'no auto merge;'],
    text: 'Whether the delta storage of the table is merged automatically. It is by default.',
    only: 'hdbcds',
  },
  storage: {
    syntax: ['using default storage;', 'using extended storage;'],
    text: 'Where the data is: in memory (`default`), or on the disk of the dynamic tiering option (`extended`).',
    only: 'hdbcds',
  },
  // ---- series data --------------------------------------------------------------------------------------------------
  series: {
    syntax: ['series (series key (<element>) period for series (<element>) equidistant increment by interval <n> <unit>)'],
    text: 'Makes the table a series table, which compresses the time stamps of measurements.',
  },
  'series key': { syntax: ['series key (<element>, <element>)'], text: 'Elements that tell the series apart, such as the ID of a sensor.' },
  'period for series': { syntax: ['period for series (<element>)'], text: 'Element with the time of the measurement.' },
  'equidistant increment by': {
    syntax: ['equidistant increment by <n>', 'equidistant increment by interval <n> <unit>'],
    text: 'Fixed distance between two values of the period.',
  },
  'equidistant piecewise': {
    syntax: ['equidistant piecewise'],
    text: 'The distance is regular in parts and can change between them. Only in CDS, not in SQL. Not together with `increment by` or `missing elements`.',
  },
  'not equidistant': { syntax: ['not equidistant'], text: 'The values of the period have no fixed distance.' },
  'missing elements': {
    syntax: ['missing elements allowed', 'missing elements not allowed'],
    text: 'Whether a value of the period can be missing between two others.',
  },
  'series limit': {
    syntax: ['minvalue <value>', 'maxvalue <value>', 'no minvalue', 'no maxvalue'],
    text: 'Smallest and greatest value of the period.',
  },
  interval: {
    syntax: ['interval <n> year', 'interval <n> month', 'interval <n> day', 'interval <n> hour', 'interval <n> minute', 'interval <n> second'],
    text: 'A length of time.',
  },
  // ---- queries ------------------------------------------------------------------------------------------------------
  'select from': {
    syntax: ['select from <source> { <element>, <expression> as <alias> } where <condition>'],
    text: 'The query. The elements follow the source, in braces. The source is an entity, a view, or an object known with `using`; a path such as `<entity>.<association>` reads the target of the association.',
  },
  'source as': { syntax: ['select from <source> as <alias>'], text: 'Name of the source in the query.' },
  'select as': {
    syntax: ['<expression> as <alias>', '<expression> as <alias> : <type>'],
    text: 'Name of the element in the view. An expression needs one. In a `.hdbcds` file, a type can follow.',
  },
  distinct: { syntax: ['select from <source> distinct { <elements> }'], text: 'Removes repeated rows from the result.' },
  'aggregate distinct': { syntax: ['count(distinct <element>)'], text: 'The function reads every value only once.' },
  top: { syntax: ['select from <source> top <n> { <elements> }'], text: 'At most this number of rows. Not together with `limit`.' },
  mixin: {
    syntax: ['select from <source> mixin { <association> : Association to <entity> on $projection.<element> = <association>.<key>; } into { <elements> }'],
    text: 'Associations that exist in this view only. Its element list can use them or pass them on.',
  },
  into: { syntax: ['mixin { <associations> } into { <elements> }'], text: 'Starts the element list after the associations of `mixin`.' },
  where: { syntax: ['where <condition>'], text: 'Rows of the source for the result.' },
  'group by': {
    syntax: ['group by <expression>, <expression>'],
    text: 'One row for each combination of the values. Elements outside of aggregate functions must be in the list.',
  },
  having: { syntax: ['having <condition>'], text: 'Condition for the groups of `group by`. It can use aggregate functions.' },
  'order by': { syntax: ['order by <expression> asc, <expression> desc'], text: 'Order of the rows.' },
  'sort order': { syntax: ['order by <expression> asc', 'order by <expression> desc'], text: '`asc` is ascending, the default; `desc` is descending.' },
  nulls: { syntax: ['order by <expression> nulls first', 'order by <expression> nulls last'], text: 'Place of `NULL` in the order.' },
  limit: { syntax: ['limit <n>', 'limit <n> offset <n>'], text: 'At most this number of rows. Not together with `top`.' },
  offset: { syntax: ['limit <n> offset <n>'], text: 'Number of rows to leave out before the first one.' },
  union: {
    syntax: ['select from <source> { <elements> } union select from <source> { <elements> }'],
    text: 'Rows of both queries, without repeated ones. The queries need the same number of elements, with fitting types.',
  },
  'union all': {
    syntax: ['select from <source> { <elements> } union all select from <source> { <elements> }'],
    text: 'Rows of both queries, with repeated ones. The queries need the same number of elements, with fitting types.',
  },
  'inner join': { syntax: ['<source> inner join <source> on <condition>', '<source> join <source> on <condition>'], text: 'Pairs of rows for which the condition is true.' },
  'left join': { syntax: ['<source> left outer join <source> on <condition>'], text: 'All rows of the left source. The elements of the right one are `NULL` where no row fits.' },
  'right join': { syntax: ['<source> right outer join <source> on <condition>'], text: 'All rows of the right source. The elements of the left one are `NULL` where no row fits.' },
  'full join': { syntax: ['<source> full outer join <source> on <condition>'], text: 'All rows of both sources. The elements of the other one are `NULL` where no row fits.' },
  'cross join': { syntax: ['<source> cross join <source>'], text: 'Every row of the left source with every row of the right one.' },
  'join on': { syntax: ['<source> join <source> on <condition>'], text: 'Condition for the pairs of rows.' },
  'with structured privilege check': {
    syntax: ['view <name> as select from <source> { <elements> } with structured privilege check;'],
    text: 'Users see only the rows that their structured privileges allow, for example from the roles of an access policy. Without such a privilege they see no row.',
    only: 'hdbcds',
  },
  // ---- expressions --------------------------------------------------------------------------------------------------
  and: { syntax: ['<condition> and <condition>'], text: 'True when both conditions are true. It binds stronger than `or`.' },
  or: { syntax: ['<condition> or <condition>'], text: 'True when one of the conditions is true. `and` binds stronger.' },
  not: { syntax: ['not <condition>'], text: 'True when the condition is false.' },
  'is null': { syntax: ['<expression> is null', '<expression> is not null'], text: 'Whether the value is `NULL`. A comparison with `=` never finds `NULL`.' },
  like: {
    syntax: ["<expression> like '<pattern>'", "<expression> not like '<pattern>' escape '<sign>'"],
    text: 'Compares a string with a pattern: `%` is any text, `_` is one character.',
  },
  escape: { syntax: ["like '<pattern>' escape '<sign>'"], text: 'Sign before a `%` or `_` that stands for itself in the pattern.' },
  in: { syntax: ['<expression> in (<value>, <value>)', '<expression> not in (<query>)'], text: 'Whether the value is in a list, or in the result of a query.' },
  between: { syntax: ['<expression> between <value> and <value>'], text: 'Whether the value is in a range. Both bounds belong to it.' },
  exists: { syntax: ['exists (<query>)'], text: 'True when the query has a row.', only: 'hdbcds' },
  any: { syntax: ['<expression> = any (<query>)', '<expression> = some (<query>)'], text: 'The comparison must be true for one row of the query.', only: 'hdbcds' },
  all: { syntax: ['<expression> < all (<query>)'], text: 'The comparison must be true for all rows of the query.', only: 'hdbcds' },
  case: {
    syntax: ['case when <condition> then <value> else <value> end', 'case <expression> when <value> then <value> else <value> end'],
    text: 'The value after the first condition that is true. Without `else`, the result is `NULL` when none is.',
  },
  cast: { syntax: ['cast(<expression> as <type>)'], text: 'Converts the value to a type.' },
  new: { syntax: ['new ST_POINT(<x>, <y>)'], text: 'Creates a spatial value.' },
  $projection: { syntax: ['$projection.<element>'], text: 'An element of the list of this view, by its name in the view. For the `on` conditions of `mixin`.' },
  $parameters: { syntax: ['$parameters.<parameter>'], text: 'A parameter of this view, the same as `:<parameter>`.' },
  $user: { syntax: ['$user'], text: 'Name of the user who runs the query.', only: 'hdbcds' },
  $env: { syntax: ['$env.user.<attribute>'], text: 'Attribute of the user from the security token of XS Advanced. It can have several values.', only: 'hdbcds' },
  // ---- access policies ----------------------------------------------------------------------------------------------
  accesspolicy: {
    syntax: ['AccessPolicy <name> { <aspects and roles> };'],
    text: 'Roles that let users read only some rows of views. The views need `with structured privilege check`.',
    only: 'hdbcds',
  },
  aspect: {
    syntax: ['aspect <name> as select from <source> { <element> } where $user in <element>;'],
    text: 'Values that belong to the user, for the conditions of `grant select on`.',
    only: 'hdbcds',
  },
  'aspect value': {
    syntax: ['grant select on <view> where <element> = aspect :<aspect>;'],
    text: 'The values that the aspect finds for the user.',
    only: 'hdbcds',
  },
  role: {
    syntax: ['role <name> { grant select on <view> where <condition>; };'],
    text: 'Becomes a role of the database: `<name space>::<policy>.<role>`. A user with several roles sees the rows of all of them.',
    only: 'hdbcds',
  },
  'extends role': { syntax: ['role <name> extends role <role> { <grants> };'], text: 'The role also has the grants of the other role.', only: 'hdbcds' },
  'grant select on': {
    syntax: ['grant select on <view>;', 'grant select on <view> where <condition>;'],
    text: 'Users with the role can read the rows of the view that fit the condition. Only for views, not for entities.',
    only: 'hdbcds',
  },
  grant: {
    syntax: ['grant <role>;'],
    text: 'Includes another role: one of an access policy, or one of a `.hdbrole` file that is known with `using`.',
    only: 'hdbcds',
  },
};

export interface AnnotationCard extends KeywordCard {
  /** The cards of the values, by symbol in lower case. */
  readonly values?: Readonly<Record<string, KeywordCard>>;
}

const symbol = (name: string, text: string): readonly [string, KeywordCard] => [`#${name.toLowerCase()}`, { syntax: [`#${name}`], text, only: 'hdbdd' }];
const anywhere = ([key, card]: readonly [string, KeywordCard]): readonly [string, KeywordCard] => [key, { syntax: card.syntax, text: card.text }];

const TECHNICAL = 'A `.hdbcds` file has a `technical configuration` instead.';

/** Annotations by their path in lower case, without `@`. */
export const CDS_ANNOTATION_CARDS: Readonly<Record<string, AnnotationCard>> = {
  schema: {
    syntax: ["@Schema: '<schema>'"],
    text: 'Schema of the objects of the file. It stands before the outermost artifact, which must have it, and the schema must exist. An HDI container has its own schema.',
    only: 'hdbdd',
  },
  catalog: {
    syntax: ["@Catalog: { tableType: #COLUMN, index: [{ name: '<index>', unique: true, elementNames: ['<element>'] }] }"],
    text: `Storage and indexes of the table. ${TECHNICAL}`,
    only: 'hdbdd',
  },
  'catalog.tabletype': {
    syntax: ['@Catalog.tableType: #COLUMN', '@Catalog.tableType: #ROW', '@Catalog.tableType: #GLOBAL_TEMPORARY', '@Catalog.tableType: #GLOBAL_TEMPORARY_COLUMN'],
    text: `Kind of the table. Default \`#COLUMN\`. Not together with \`column store\` or \`row store\`. ${TECHNICAL}`,
    only: 'hdbdd',
    values: Object.fromEntries([
      symbol('COLUMN', 'The table stores its data by column (default): for many rows and few columns at a time.'),
      symbol('ROW', 'The table stores its data by row: for few whole rows at a time.'),
      symbol('GLOBAL_TEMPORARY', 'Every session sees only its own rows, and they are gone at its end. The table stores them by row.'),
      symbol('GLOBAL_TEMPORARY_COLUMN', 'Every session sees only its own rows, and they are gone at its end. The table stores them by column. It cannot have a key or an index.'),
    ]),
  },
  'catalog.index': {
    syntax: ["@Catalog.index: [{ name: '<index>', unique: true, order: #ASC, elementNames: ['<element>'] }]"],
    text: `Indexes of the table. Not together with \`index\` in the technical configuration. ${TECHNICAL}`,
    only: 'hdbdd',
  },
  'catalog.index.name': { syntax: ["name: '<index>'"], text: 'Name of the index.', only: 'hdbdd' },
  'catalog.index.unique': { syntax: ['unique: true', 'unique: false'], text: 'With `true`, two rows cannot have the same values in the elements of the index.', only: 'hdbdd' },
  'catalog.index.order': {
    syntax: ['order: #ASC', 'order: #DESC'],
    text: 'Order of the whole index. Only a B-tree index has one.',
    only: 'hdbdd',
    values: Object.fromEntries([symbol('ASC', 'Ascending: 1, 2, 3.'), symbol('DESC', 'Descending: 3, 2, 1.')]),
  },
  'catalog.index.elementnames': { syntax: ["elementNames: ['<element>', '<element>']"], text: 'Elements of the entity in the index.', only: 'hdbdd' },
  nokey: { syntax: ['@nokey'], text: 'Allows an entity without a key element. A `.hdbcds` file does not need it.', only: 'hdbdd' },
  generatetabletype: {
    syntax: ['@GenerateTableType: false'],
    text: 'Whether the structured type also becomes a table type of the database. Default `true`. In a `.hdbcds` file only `table type` creates one.',
    only: 'hdbdd',
  },
  searchindex: {
    syntax: ['@SearchIndex.text: { enabled: true }', '@SearchIndex.fuzzy: { enabled: true }'],
    text: `Search index for the column. Not together with \`fulltext index\`. ${TECHNICAL}`,
    only: 'hdbdd',
  },
  'searchindex.text': { syntax: ['@SearchIndex.text: { enabled: true }'], text: `Creates a full-text index for the column. ${TECHNICAL}`, only: 'hdbdd' },
  'searchindex.fuzzy': { syntax: ['@SearchIndex.fuzzy: { enabled: true }'], text: `Makes fuzzy searches in the column faster. ${TECHNICAL}`, only: 'hdbdd' },
  'searchindex.text.enabled': { syntax: ['enabled: true'], text: 'Whether the column has the full-text index.', only: 'hdbdd' },
  'searchindex.fuzzy.enabled': { syntax: ['enabled: true'], text: 'Whether the column has the fuzzy search index.', only: 'hdbdd' },
  withstructuredprivilegecheck: {
    syntax: ['@WithStructuredPrivilegeCheck'],
    text: 'Users see only the rows of the view that their structured privileges allow. A `.hdbcds` file has `with structured privilege check` after the query.',
    only: 'hdbdd',
  },
  'odata.publish': { syntax: ['@OData.publish: true'], text: 'Publishes the context with its entities and views as an OData version 4 service.' },
  'search.searchable': { syntax: ['@Search.searchable: true'], text: 'The entity or view can be found with enterprise search.' },
  'search.defaultsearchelement': { syntax: ['@Search.defaultSearchElement: true'], text: 'A search without a named element also looks in this one.' },
  'search.ranking': {
    syntax: ['@Search.ranking: #HIGH', '@Search.ranking: #MEDIUM', '@Search.ranking: #LOW'],
    text: 'Weight of the element in the order of the search results.',
    values: Object.fromEntries([symbol('HIGH', 'A hit in this element counts more.'), symbol('MEDIUM', 'A hit in this element has a medium weight.'), symbol('LOW', 'A hit in this element counts less.')].map(anywhere)),
  },
  'search.fuzzinessthreshold': { syntax: ['@Search.fuzzinessThreshold: <n>'], text: 'How similar a value must be to be found, from `0.0` to `1.0`. `1.0` is the same text.' },
  'enterprisesearch.enabled': { syntax: ['@EnterpriseSearch.enabled: true'], text: 'The entity or view belongs to the model of enterprise search.' },
  'enterprisesearch.key': { syntax: ['@EnterpriseSearch.key: true'], text: 'The element belongs to the key that identifies a search result.' },
};
