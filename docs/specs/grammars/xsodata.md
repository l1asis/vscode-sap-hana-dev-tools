# XS OData Service Definition Grammar Specification (`xsodata.md`)

> Source: SAP HANA Developer Guide, "Defining Web-based Data Access in XS Classic" … "OData Batch Requests (XS Advanced)"
> Source: SAP HANA Developer Guide, "Defining Web-based Data Access in XS Classic" … "OData Batch Requests (XS Advanced)"
> Source: SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "Defining OData v2 Services for XS Advanced JavaScript Applications" … "OData Batch Requests (XS Advanced)"
> Source: SAP HANA Developer Guide, "Editing a node palette flowgraph" … "Custom Exits for OData Write Requests"
> Source: SAP HANA Developer Guide, "Tutorial: Creating a Validation Exit with SQLScript" … "SAP HANA REST File API"
> Source: SAP HANA XS Advanced Migration Guide, "Migrated Web Container Objects in XS Advanced"

---

## 1. File Extensions & Scope Name

| File Extension | TextMate `scopeName` | Grammar File | Target Platforms |
| :--- | :--- | :--- | :--- |
| `.xsodata` | `source.xsodata` | `syntaxes/xsodata.tmLanguage.json` | `[XSC]` (XS Engine OData v2), `[XSA]` `[HDI]` (`@sap/xsjs` Node.js OData v2 compatibility layer; removed in `[CLOUD]`) |

---

## 2. Lexical Tokens & Comments

> Source: SAP HANA Developer Guide, "OData Service Definition Language Syntax (XS Advanced)" … "OData Service Definition: SQL-EDM Type Mapping (XS Advanced)"
> Source: SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "OData Service Definition Language Syntax (XS Advanced)" … "OData Service Definition: SQL-EDM Type Mapping (XS Advanced)"

| Token Class | Pattern / Delimiter | TextMate Scope | Platform | Notes |
| :--- | :--- | :--- | :--- | :--- |
| Line Comment | `//.*$` | `comment.line.double-slash.xsodata` | `[XSC]` `[XSA]` | Single-line comment. `[XSC]`: SAP HANA 2.0 SPS 08 rejects the file when no line break follows a comment on its last line |
| Block Comment | `/* ... */` | `comment.block.xsodata` | `[XSC]` `[XSA]` | Multi-line block comment |
| Double-Quoted Identifier / String | `"..."` | `variable.other.quoted-identifier.xsodata` | `[XSC]` `[XSA]` | Used for namespaces, repository/catalog object names, entity set aliases, column lists, association names, exit targets, and cache-control values |
| Single-Quoted String | `'...'` | `string.quoted.single.xsodata` | `[XSC]` `[XSA]` | Tolerated in non-strict files |
| Escape Sequence | `\\.` | `constant.character.escape.xsodata` | `[XSC]` `[XSA]` | Escape inside quoted strings |
| Multiplicity Literal | `"(?:1\|0\.\.1\|1\.\.\*\|\*)"` | `constant.other.multiplicity.xsodata` | `[XSC]` `[XSA]` | Follows `multiplicity` keyword |
| Exit / Repository Target | `"[^"\n]*(?:::|\.xsjslib)[^"\n]*"` | `entity.name.type.object.xsodata` | `[XSC]` `[XSA]` | Repository object (`pkg::obj`) or XSJS exit (`pkg:file.xsjslib::func`) |
| Integer Literal | `(?<![\w.])-?\d+\b` | `constant.numeric.xsodata` | `[XSC]` `[XSA]` | Used in `limits max_records = <int>, max_expanded_records = <int>` |
| Size Literal | `(?i)(?<![\w.])\d+(?:\.\d+)?[kmgtp]b\b` | `constant.numeric.xsodata` | `[XSA]` | Used in `limits max_body_size = 5mb`. One value: no blank can stand in it |
| Statement Terminator | `;` | `punctuation.terminator.statement.xsodata` | `[XSC]` `[XSA]` | Ends each entry of the `service`, `annotations` and `settings` blocks. None after the `}` of these blocks (§5) |
| Comma Separator | `,` | `punctuation.separator.comma.xsodata` | `[XSC]` `[XSA]` | Separates columns, navigation entries, aggregates, events, hints, and limits |
| Schema Accessor | `.` | `punctuation.accessor.xsodata` | `[XSC]` | Separates `"SCHEMA"."OBJECT"` for catalog objects |
| Assignment Operator | `=` | `keyword.operator.assignment.xsodata` | `[XSC]` `[XSA]` | Used in `limits max_records = 1000` |
| Braces / Parentheses | `{` `}` / `(` `)` | `punctuation.section.(braces\|parens).xsodata` | `[XSC]` `[XSA]` | Block delimiters and column/event tuple delimiters |

---

## 3. Keywords by TextMate Scope

> Source: SAP HANA Developer Guide, "OData Service-Definition Examples" … "OData Service Definition: SQL-EDM Type Mapping (XS Advanced)"
> Source: SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "OData Service-Definition Examples (XS Advanced)" … "OData Service Definition: SQL-EDM Type Mapping (XS Advanced)"

### 3.1 `storage.type.service.xsodata`
- `service` `[XSC]` `[XSA]` (in `service namespace "..." { ... }` or `service { ... }`)

### 3.2 `keyword.control.xsodata` (Clauses & Directives)

> Source: @sap/xsodata@8.5.0 (npm): lib/grammars/xsodata.peg

- **Case-sensitive:** every keyword of the language is valid only as it is written here and in §3.3 and §3.4: `service`, not `SERVICE`; `SUM`, not `sum`; `OData4SAP`. The parser of `[XSA]` has only these spellings, and SAP HANA 2.0 SPS 08 (2.00.089.06) `[XSC]` answers another letter case with a syntax error at the word. `HANA-SYN-021` (`diagnostics/syntax-rules.md`) reports it.
- The highlighting, hover and completion read the keywords in any letter case, so that a wrong one still gets its color and its card.
- **`hints` and `limits` are `[XSA]` only:** SAP HANA 2.0 SPS 08 (2.00.089.06) `[XSC]` rejects both with a syntax error at the word, although the guide for `[XSC]` has them in its examples ("OData Nullable Properties", "OData Configurable Cache Settings"). `HANA-LINT-705` (`diagnostics/odata-rules.md` §3.5) reports them for `[XSC]`.
- **`etag` is no keyword:** both platforms reject it. The guides use "ETag" for the concept, and `concurrencytoken` is its keyword. `HANA-SYN-021` reports `etag`. The highlighting, the formatter, the hover and the reader of the columns still read it as `concurrencytoken`, so that a file with the mistake keeps its colors and its column checks. Completion does not offer it.
- **Clauses that the guides do not describe:** §5.2 has them with their platforms.
- **No keywords either:** `omitting`, `omit`, `link`, `join`, `use`, `default`, `disable` and an event `for`. SAP HANA 2.0 SPS 08 `[XSC]` rejects each of them with a syntax error at the word in the places where a clause or an entry of §5 could have it, and the parser of `[XSA]` has none of them. Nothing in the extension reads them.

- **Service & Entity Declaration `[XSC]` `[XSA]`:**
  `service`, `namespace`, `entity`, `as`
- **Projection & Key Clauses `[XSC]` `[XSA]`:**
  `with`, `without`, `key`, `keys`, `generate`, `local`
- **Concurrency & ETag `[XSC]` `[XSA]`:**
  `concurrencytoken`, `retain`, `order`
- **Navigation & Association Clauses `[XSC]` `[XSA]`:**
  `navigates`, `from`, `association`, `principal`, `dependent`, `multiplicity`, `over`, `referential`, `constraint`, `storage`, `no`, `on`
- **Aggregation Clauses `[XSC]` `[XSA]`:**
  `aggregates`, `always`, `of`
- **Expansion `[XSA]`:**
  `expand`, `global`, `temporary`, `table` (with `via`)
- **Input Parameters Clauses `[XSC]` `[XSA]`:**
  `parameters`, `via`, `and`, `results`, `property`
- **Modification & Custom Exits `[XSC]` `[XSA]`:**
  `create`, `update`, `delete`, `using`, `events`, `before`, `after`, `precommit`, `postcommit`, `forbidden`
- **Annotations & Settings Clauses `[XSC]` `[XSA]`:**
  `annotations`, `enable`, `settings`, `support`, `content`, `metadata`, `cache-control`
- **Settings Clauses `[XSA]`:**
  `hints`, `limits`, `max_records`, `max_expanded_records`, `max_body_size`, `noDimensionAnnoOnTextProperty`
- **Scopes `[XSA]`:**
  `scopes`, `read`, `debug` (with `create`, `update`, `delete`)
- **Administrative Data `[XSA]`:**
  `admindata`, `add`, `skip`, `created`, `modified`, `by`, `at`

### 3.3 `support.function.aggregate.xsodata`
- `SUM`, `AVG`, `MIN`, `MAX` `[XSC]` `[XSA]`, `COUNT` `[XSA]` (when followed by `\s+of\b` inside `aggregates always (...)`)

### 3.4 `constant.language.xsodata` & `support.constant.odata4sap.xsodata`
- **`constant.language.xsodata` `[XSC]` `[XSA]`:** `true`, `false`, `null` (`support null;`, `[XSA]` `hints null;`)
- **`support.constant.odata4sap.xsodata` `[XSC]` `[XSA]`:** `OData4SAP` (`annotations { enable OData4SAP; }`)
- **`constant.other.multiplicity.xsodata` `[XSC]` `[XSA]`:** `"1"`, `"0..1"`, `"1..*"`, `"*"` (after `multiplicity`)

### 3.5 What the Clauses Do

> Source: SAP HANA Developer Guide, "Defining Web-based Data Access in XS Classic" … "OData Batch Requests (XS Advanced)"

The hover cards (`diagnostics/sql-intellisense.md` §2.15) have these facts.

| Clause | Fact |
| :--- | :--- |
| `namespace` | Default: the package with the name of the service file. |
| `with`, `without` | The key columns of a table must stay in the entity set. |
| `key (...)` | For objects without a primary key. The service does not check that the values are unique. |
| `key generate local` | Numbers the rows of a result, starting with 1, for the session. Not for filters, sorting and navigation. |
| `concurrencytoken` | ETag of the listed properties, else of all without the key. What excludes it depends on the platform (§5.3). |
| `navigates ... from` | Needed when both ends are the same entity set. |
| `aggregates always` | Without a list: the functions of the view metadata. Needs a generated key. |
| `parameters via entity` | Default names: the entity set with `Parameters` after it, and `Results` for the property. `via key and entity` adds the parameters to the key, which an association `via parameters` needs. It stands only after a `key (...)` list: without one, and after `key generate local`, SAP HANA 2.0 SPS 08 `[XSC]` gives a syntax error at `key`. |
| `principal`, `dependent` | The same number of columns, in the same order. |
| `with referential constraint` | Checked at activation, and part of `$metadata`. |
| `using`, `events` | `using` replaces the generic change. Order: `before`, `using`, `after`, `precommit`, `postcommit`; the last one cannot stop the request. |
| `annotations` | Directly after the `service` block. |
| `settings` | After the `service` block and its `annotations`, not inside of the service. |
| `support null` | Allows `null` in `$filter`, which is an error otherwise. |
| `hints` | `[XSA]` only. Default `NO_CALC_VIEW_UNFOLDING`; any own hint, and `null`, replaces it. |
| `limits` | `[XSA]` only. Defaults: `max_records` 1000, `max_expanded_records` 10000. A larger result is an error (400). `max_body_size` (§5.2): a larger body of a request is an error (413). |

---

## 4. Embedded Language Injections

- `.xsodata` does not embed raw SQL blocks; SQLScript procedures (`"pkg.path::proc_name"`) and XSJS library functions (`"pkg.path:file.xsjslib::func_name"`) are referenced by qualified string literals after `using` or `before` / `after` / `precommit` / `postcommit`.

---

## 5. Complete EBNF / BNF Productions

> Source: SAP HANA Developer Guide, "Defining Web-based Data Access in XS Classic" … "SAP HANA REST Workspace API" (Section 8.1.7, Pages 508–511)
> Source: SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "Defining Web-based Data Access in XS Advanced" … "Information Access (InA) Queries" (Section 6.1.1.5, Pages 571–573)

```ebnf
(* ====================================================================== *)
(* OData Service Definition Language (OSDL) Complete EBNF [XSC, XSA]      *)
(* ====================================================================== *)
definition             := service [annotations] [settings] ;
service                := 'service' [namespace] body ;
namespace              := 'namespace' quotedstring ;
quotedstring           := quote string quote ;
string                 := UTF8 ;
quote                  := '"' ;

body                   := '{' content '}' ;
content                := entry [content] ;
entry                  := ( entity | association | metadataexit | servicescopes ) ';' ;

(* Entity Set Definition *)
entity                 := object [entityset] [with] [keys] [concurrencytoken] [retainorder]
                          [navigates] [globalexpand] [aggregates] [parameters] [modification]
                          [( entityscopes | admindata )] ;
object                 := ['entity'] ( repoobject | catalogobject ) ;
repoobject             := quote repopackage ( '/' reponame '.' repoextension | '::' reponame ) quote ;
repopackage            := string ;
reponame               := string ;
repoextension          := string ;
catalogobject          := [catalogobjectschema '.'] catalogobjectname ; (* [XSC] schema prefix; omitted in [XSA] *)
catalogobjectschema    := quotedstring ;
catalogobjectname      := quotedstring ;
entityset              := 'as' entitysetname ;
entitysetname          := quotedstring ;

(* Property Projection *)
with                   := ( 'with' | 'without' ) propertylist ;
propertylist           := '(' columnlist ')' ;
columnlist             := columnname [',' columnlist] ;
columnname             := quotedstring ;

(* Keys & Surrogate Key Generation *)
keys                   := ( 'key' | 'keys' ) ( keylist | keygenerated ) ;
keylist                := propertylist ;
keygenerated           := 'generate' keygenlocal ;
keygenlocal            := 'local' columnname ;

(* Optimistic Concurrency Control / ETag *)
concurrencytoken       := 'concurrencytoken' [propertylist] ;

(* Clauses that the guides do not describe, §5.2 *)
retainorder            := 'retain' 'order' ;
globalexpand           := 'expand' 'via' 'global' 'temporary' 'table' ; (* [XSA] *)
metadataexit           := 'metadata' 'using' action ;
servicescopes          := 'scopes' '(' scopelist ')' ; (* [XSA] create, read, update, delete, and optionally debug *)
entityscopes           := 'scopes' '(' scopelist ')' ; (* [XSA] some of create, read, update, delete *)
scopelist              := scope [',' scopelist] ;
scope                  := ( 'create' | 'read' | 'update' | 'delete' | 'debug' ) '(' quotedstring ')' ;
admindata              := 'admindata' admindatalist ; (* [XSA] *)
admindatalist          := ( 'add' | 'skip' ) ( 'created' | 'modified' ) ( 'by' | 'at' ) [',' admindatalist] ;

(* Navigation Properties *)
navigates              := 'navigates' '(' navlist ')' ;
navlist                := naventry [',' navlist] ;
naventry               := assocname 'as' navpropname [fromend] ;
assocname              := quotedstring ;
navpropname            := quotedstring ;
fromend                := 'from' ( 'principal' | 'dependent' ) ;

(* Aggregation *)
aggregates             := 'aggregates' 'always' [aggregatestuple] ;
aggregatestuple        := '(' aggregateslist ')' ;
aggregateslist         := aggregate [',' aggregateslist] ;
aggregate              := aggregatefunction 'of' columnname ;
aggregatefunction      := ( 'SUM' | 'AVG' | 'MIN' | 'MAX' | 'COUNT' ) ; (* COUNT: [XSA] *)

(* Calculation / Analytic View Input Parameters *)
parameters             := 'parameters' 'via' [parameterskeyand] 'entity'
                          [parameterentitysetname] [parametersresultsprop] ;
parameterskeyand       := 'key' 'and' ;
parameterentitysetname := quotedstring ;
parametersresultsprop  := 'results' 'property' quotedstring ;

(* Modification Exits & Restrictions *)
modification           := [create] [update] [delete] ;
create                 := 'create' modificationspec ;
update                 := 'update' modificationspec ;
delete                 := 'delete' modificationspec ;
modificationspec       := ( modificationaction [events] | events | 'forbidden' ) ;
modificationaction     := 'using' action ;
action                 := quotedstring ; (* "pkg::proc" or "pkg:file.xsjslib::func" *)
events                 := 'events' '(' eventlist ')' ;
eventlist              := eventtype action [',' eventlist] ;
eventtype              := ( 'before' | 'after' | 'precommit' | 'postcommit' ) ;

(* Associations *)
association            := associationdef [assocrefconstraint] principalend dependentend
                          [( assoctable | storage | modification )] ;
associationdef         := 'association' ['via' 'parameters'] assocname ;
assocrefconstraint     := 'with' 'referential' 'constraint' ;
principalend           := 'principal' end ;
dependentend           := 'dependent' end ;
end                    := endref multiplicity ;
endref                 := endtype [joinpropertieslist] ;
endtype                := entitysetname ;
joinpropertieslist     := '(' joinproperties ')' ;
joinproperties         := columnlist ;
multiplicity           := 'multiplicity' quote multiplicityvalue quote ;
multiplicityvalue      := ( '1' | '0..1' | '1..*' | '*' ) ;

(* M:N Link Table & Association Storage *)
assoctable             := 'over' repoobject overprincipalend overdependentend [modification] ;
overprincipalend       := 'principal' overend ;
overdependentend       := 'dependent' overend ;
overend                := propertylist ;
storage                := ( nostorage | storageend [modification] ) ;
nostorage              := 'no' 'storage' ;
storageend             := 'storage' 'on' ( 'principal' | 'dependent' ) ;

(* SAP OData Annotations *)
annotations            := 'annotations' annotationsbody ;
annotationsbody        := '{' annotationscontent '}' ;
annotationscontent     := annotationconfig [annotationscontent] ;
annotationconfig       := 'enable' annotation ';' ;
annotation             := 'OData4SAP' ;

(* Service Settings *)
settings               := 'settings' settingsbody ;
settingsbody           := '{' settingscontent '}' ;
settingscontent        := settingentry [settingscontent] ;
settingentry           := ( supportnull | cachecontrol | hints | limits | admindata | nodimension ) ';' ;
supportnull            := 'support' 'null' ;
cachecontrol           := ( 'content' | 'metadata' ) 'cache-control' quotedstring ;
hints                  := 'hints' ( hintlist | 'null' ) ; (* [XSA] *)
hintlist               := quotedstring [',' hintlist] ;
limits                 := 'limits' limitlist ; (* [XSA] *)
limitlist              := limitassignment [',' limitlist] ;
limitassignment        := ( 'max_records' | 'max_expanded_records' ) '=' integer_literal
                        | 'max_body_size' '=' size_literal ;
integer_literal        := digit { digit } ;
size_literal           := integer_literal [ '.' integer_literal ] [ 'kb' | 'mb' | 'gb' | 'tb' | 'pb' ] ;
nodimension            := 'noDimensionAnnoOnTextProperty' ( 'true' | 'false' ) ; (* [XSA] *)
```

### 5.1 Place of `annotations` and `settings`

> Source: SAP HANA Developer Guide, "OData Nullable Properties", "OData Configurable Cache Settings"
> Source: SAP HANA Developer Guide, "OData Service Definition Language Syntax (XS Advanced)"
> Source: @sap/xsodata@8.5.0 (npm): lib/grammars/xsodata.peg § definition, servicebody, entry, settings

A file is one `service` block, then at most one `annotations` block, then at most one `settings` block. No `;` follows the `}` of any of them.

| Form | `[XSA]` | `[XSC]` |
| :--- | :--- | :--- |
| `service { ... } settings { ... }` | valid | valid: the form of the guides |
| `service { ... } settings { ... };` | error: only blanks and comments can follow the block | error |
| `service { ... settings { ... } }`, with or without a `;` after the block | error: an entry of the service is an entity set or an association | error |
| `service { ... } settings { ... } annotations { ... }` | error: `annotations` stands before `settings` | error |
| `service { ... annotations { ... } }`, with or without a `;` after the block | error: as for `settings` | error |

- The syntax in the guides has `annotations`, but no `settings`. The place of `settings` comes from the examples of the guides and from the parser of `[XSA]`, which has the same rule in the versions 3.0.0, 4.7.0 and 8.5.0.
- `[XSC]`: SAP HANA 2.0 SPS 08 (2.00.089.06) rejects each error of the table with a syntax error when the file is activated, and a `;` after the `service` or `annotations` block too. It also rejects a block before the service, a second block of the same name, a block inside of `annotations` or `settings`, and a `;` without an entry before it. `service`, `annotations`, `settings` in this order is valid, also with comments between the blocks.
- Completion offers `settings` and its block only after the `service` block.
- `HANA-SYN-047` (`diagnostics/syntax-rules.md`) reports each error of this section, with QuickFixes that move the block and remove the `;`.
- A block inside of the service is not part of this grammar. Hover, completion inside of the block and the formatter still read it. The formatter keeps a `;` after such a block as it is written (§6 rule 1).

### 5.2 Clauses That the Guides Do Not Describe

> Source: @sap/xsodata@8.5.0 (npm): lib/grammars/xsodata.peg § entity, entry, scopes, aggregatefunction, settingsconfig, limits_nv; documentation/authorization.md, documentation/xsodataSettings.md; lib/model/entityType.js, lib/model/metadataReader.js, lib/sql/dataCollectorPost.js, lib/sql/dataCollectorPut.js; CHANGELOG.md § 7.3.0, 7.4.5

`[XSC]` is SAP HANA 2.0 SPS 08 (2.00.089.06), tested by activation. It answers a clause that it does not have with a syntax error at the first word (`limits` for `max_body_size`).

| Clause | Place | `[XSC]` | `[XSA]` | What it does |
| :--- | :--- | :--- | :--- | :--- |
| `retain order` | entity set, see below | valid | valid | Not known. The package reads it and does nothing with it. |
| `metadata using "<exit>";` | entry of the service, more than one is accepted | valid, also for an exit that does not exist | valid | Not known. The package reads it and does nothing with it. |
| `expand via global temporary table` | entity set, after `navigates` | error | valid, with exactly one blank between the words | Not known. The package reads it and does nothing with it. |
| `COUNT of "<column>"` | `aggregates always (...)` | error | valid from 7.3.0 | Counts the values of the column. |
| `scopes (...)` | entry of the service; last clause of an entity set | error | valid | The scopes that a user needs, below. |
| `admindata ...` | `settings`; last clause of an entity set | error | valid | The service fills `CREATED_BY`, `CREATED_AT`, `MODIFIED_BY` and `MODIFIED_AT`, below. |
| `max_body_size = <size>` | `limits` | error | valid | The largest body of a request, in bytes or with the unit `kb`, `mb`, `gb`, `tb` or `pb` directly after the number. Default `10mb`. |
| `noDimensionAnnoOnTextProperty true;` | `settings` | error | valid | A property of a calculation view that is the text of another one gets no `sap:aggregation-role="dimension"` in `$metadata`. Any other value than `true` has no effect. |

- **Place of `retain order`:** `[XSA]` has it before `navigates`, as §5 does. `[XSC]` has it after `navigates`, `aggregates` and `parameters`, and before `create`, `update` and `delete`. With one of the first three clauses, no order is valid on both platforms. The extension reads both and does not report the order.
- **`scopes`:** the entry of the service names `create`, `read`, `update` and `delete`, and can name `debug` (the view of `sap-ds-debug`, which is refused without it). An entity set names some of the first four, in addition to those of the service, which has to have the entry then. Each operation has one scope. `$metadata` and the service document need none.
- **`admindata`:** `add` fills a column and `skip` does not. An entity set overrides the `settings`. An insert sets all four columns; an update sets `MODIFIED_*` and keeps `CREATED_*`.
- **`scopes` or `admindata`:** an entity set can have one of them. The parser of `[XSA]` rejects both together in either order.
- `enable` in `settings` is in the grammar of the package, but its parser fails on it. It is not part of this grammar.
- `HANA-LINT-705` (`diagnostics/odata-rules.md` §3.5) reports the clauses that `[XSC]` rejects. The three without a known effect have no hover card and are not offered in completion.

### 5.3 Conditions of `concurrencytoken`

> Source: @sap/xsodata@8.5.0 (npm): lib/model/validator/xsoDataConcurrencyTokenValidator.js, lib/model/entityType.js § buildConcurrentPropertyList

`[XSC]` is SAP HANA 2.0 SPS 08 (2.00.089.06), tested by activation. `[XSA]` refuses the requests to a service with an error.

| Entity set | `[XSC]` | `[XSA]` |
| :--- | :--- | :--- |
| Generated key, with or without a list | error | valid |
| Generated key, and its column in the list | error | error |
| A key column in the list: of `key (...)`, or of the primary key of a table | valid | error |
| `aggregates` | valid, also with `AVG` | error |

- `[XSC]` activates `aggregates` without a generated key, which the guides ask for.
- The guides exclude a column with `AVG` from the token. Neither platform checks this condition by itself.
- `HANA-LINT-706` (`diagnostics/odata-rules.md` §3.6) reports the errors.

---

## 6. Canonical Formatting Rules (Phase 2)

> Source: SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "OData Service-Definition Examples (XS Advanced)" … "OData Service Definition: SQL-EDM Type Mapping (XS Advanced)"

1. **Block Openers & Closers:**
   - `service [namespace "..."] {`, `annotations {`, and `settings {` open an indentation block (`+1` indent) with `{` on the header line after a single space.
   - `}` closes the block (`-1` indent) on its own line. Empty blocks format as `{}` (`service {}`).
   - A `;` after the `}` of a top-level block is removed: no `;` can stand there (§5.1).
   - A `;` after the `}` of a block inside of the service stays, and a missing one is not added: the form is an error with and without it (§5.1). Comments between the two follow the `;`.
   - Separate consecutive top-level blocks (`service`, `annotations`, `settings`) with a blank line.
2. **`entity` Exposures & Line Wrapping:**
   - Each `entity` entry inside `service { ... }` starts at indent level `+1` and ends with `;`.
   - Catalog object qualifiers keep no spaces around `.` (`"MYSCHEMA"."MY_TABLE"`).
   - Short single-clause entries that fit within `maxLineLength` and contain no modification clauses or embedded comments stay on one line (`"sample.odata::order" as "Orders";`).
   - Multi-clause or long `entity` entries wrap major sub-clauses (`with (...)`, `without (...)`, `key (...)` / `keys generate local "..."`, `concurrencytoken`, `retain order`, `navigates (...)`, `expand via global temporary table`, `aggregates always (...)`, `parameters via ...`, `create ...`, `update ...`, `delete ...`, `scopes (...)`, `admindata ...`) onto continuation lines at indent level `+2`.
3. **`association` Blocks:**
   - Each `association [via parameters] "<Name>" [with referential constraint]` entry starts at indent level `+1` and ends with `;`.
   - Wrap `principal ... multiplicity "..."`, `dependent ... multiplicity "..."`, `over ...`, `principal (...)`, `dependent (...)`, `no storage` / `storage on ...`, and optional modification clauses onto continuation lines at indent level `+2` when multi-line or exceeding `maxLineLength`.
   - Keep entity-set join column parentheses attached without space (`"Customers"("ID")`), and space keyword-led lists (`navigates (...)`, `with (...)`, `events (...)`).
4. **`navigates` & `modification` Exit Specifications:**
   - `navigates (...)` stays single-line when fitting within `maxLineLength`; when exceeding `maxLineLength`, wrap comma-separated navigation entries onto `+1` indent lines (`+3` inside `service`) with closing `)` at `+2`.
   - Each `create` / `update` / `delete` modification clause (`using "..."`, `events (...)`, `forbidden`) starts on its own continuation line at indent level `+2` when multiple modification clauses or long exit paths are present; `events (...)` wraps comma-separated event handlers when exceeding `maxLineLength`.
5. **`annotations` & `settings` Entries:**
   - Place each entry (`enable OData4SAP;`, `support null;`, `content cache-control "...";`, `metadata cache-control "...";`, `hints ...;`, `limits max_records = ..., max_expanded_records = ...;`) at indent level `+1`, terminated with `;`.
   - Keep hyphenated `cache-control` intact without spaces around `-`, and use single spaces around `=` in `limits`. A size (`5mb`) stays one word.
   - Wrap the lists of `hints`, `limits` and `admindata` after their commas, and the list of a `scopes (...)` entry like `navigates (...)`, when they exceed `maxLineLength`.
6. **Comment Preservation, Pragmas & Recovery:**
   - Preserve `//` and `/* ... */` comments in relative position and emit `hanasql-format off ... on` regions verbatim.
   - Recover gracefully from missing `;` or unclosed parentheses/braces without dropping tokens.

---

## 7. Checks

`diagnostics/syntax-rules.md` (`HANA-SYN-047`): the order of the blocks and a `;` without an entry (§5.1). `HANA-SYN-021`: the letter case of the keywords, and `etag` (§3.2).

`diagnostics/odata-rules.md` (`HANA-LINT-701` – `706`): the columns of an entity set, an association and a link table against the workspace index, the lengths of the column lists that an association joins, key columns without a property, a second property list, clauses and settings that only `[XSA]` has, and `concurrencytoken` where the target platforms reject it.
