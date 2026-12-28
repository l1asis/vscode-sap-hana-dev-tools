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
- **No keywords either:** `omitting`, `omit`, `link`, `join`, `use`, `default`, `disable` and an event `for`. SAP HANA 2.0 SPS 08 `[XSC]` rejects each of them with a syntax error at the word in the places where a clause or an entry of §5 could have it, and the parser of `[XSA]` has none of them. Nothing in the extension reads them.

- **Service & Entity Declaration `[XSC]` `[XSA]`:**
  `service`, `namespace`, `entity`, `as`
- **Projection & Key Clauses `[XSC]` `[XSA]`:**
  `with`, `without`, `key`, `keys`, `generate`, `local`
- **Concurrency & ETag `[XSC]` `[XSA]`:**
  `concurrencytoken`
- **Navigation & Association Clauses `[XSC]` `[XSA]`:**
  `navigates`, `from`, `association`, `principal`, `dependent`, `multiplicity`, `over`, `referential`, `constraint`, `storage`, `no`, `on`
- **Aggregation Clauses `[XSC]` `[XSA]`:**
  `aggregates`, `always`, `of`
- **Input Parameters Clauses `[XSC]` `[XSA]`:**
  `parameters`, `via`, `and`, `results`, `property`
- **Modification & Custom Exits `[XSC]` `[XSA]`:**
  `create`, `update`, `delete`, `using`, `events`, `before`, `after`, `precommit`, `postcommit`, `forbidden`
- **Annotations & Settings Clauses `[XSC]` `[XSA]`:**
  `annotations`, `enable`, `settings`, `support`, `content`, `metadata`, `cache-control`
- **Settings Clauses `[XSA]`:**
  `hints`, `limits`, `max_records`, `max_expanded_records`
- **Scopes `[XSA]`:**
  `read` (a method in `scopes (...)`, a clause that §5 does not have; `[XSC]` rejects the word)

### 3.3 `support.function.aggregate.xsodata`
- `SUM`, `AVG`, `MIN`, `MAX` `[XSC]` `[XSA]` (when followed by `\s+of\b` inside `aggregates always (...)`)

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
| `concurrencytoken` | ETag of the listed properties, else of all without the key. Not with `AVG`. |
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
| `limits` | `[XSA]` only. Defaults: `max_records` 1000, `max_expanded_records` 10000. A larger result is an error (400). |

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
entry                  := ( entity | association ) ';' ;

(* Entity Set Definition *)
entity                 := object [entityset] [with] [keys] [concurrencytoken]
                          [navigates] [aggregates] [parameters] [modification] ;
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
aggregatefunction      := ( 'SUM' | 'AVG' | 'MIN' | 'MAX' ) ;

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
settingentry           := ( supportnull | cachecontrol | hints | limits ) ';' ;
supportnull            := 'support' 'null' ;
cachecontrol           := ( 'content' | 'metadata' ) 'cache-control' quotedstring ;
hints                  := 'hints' ( hintlist | 'null' ) ; (* [XSA] *)
hintlist               := quotedstring [',' hintlist] ;
limits                 := 'limits' limitlist ; (* [XSA] *)
limitlist              := limitassignment [',' limitlist] ;
limitassignment        := ( 'max_records' | 'max_expanded_records' ) '=' integer_literal ;
integer_literal        := digit { digit } ;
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
   - Multi-clause or long `entity` entries wrap major sub-clauses (`with (...)`, `without (...)`, `key (...)` / `keys generate local "..."`, `concurrencytoken`, `navigates (...)`, `aggregates always (...)`, `parameters via ...`, `create ...`, `update ...`, `delete ...`) onto continuation lines at indent level `+2`.
3. **`association` Blocks:**
   - Each `association [via parameters] "<Name>" [with referential constraint]` entry starts at indent level `+1` and ends with `;`.
   - Wrap `principal ... multiplicity "..."`, `dependent ... multiplicity "..."`, `over ...`, `principal (...)`, `dependent (...)`, `no storage` / `storage on ...`, and optional modification clauses onto continuation lines at indent level `+2` when multi-line or exceeding `maxLineLength`.
   - Keep entity-set join column parentheses attached without space (`"Customers"("ID")`), and space keyword-led lists (`navigates (...)`, `with (...)`, `events (...)`).
4. **`navigates` & `modification` Exit Specifications:**
   - `navigates (...)` stays single-line when fitting within `maxLineLength`; when exceeding `maxLineLength`, wrap comma-separated navigation entries onto `+1` indent lines (`+3` inside `service`) with closing `)` at `+2`.
   - Each `create` / `update` / `delete` modification clause (`using "..."`, `events (...)`, `forbidden`) starts on its own continuation line at indent level `+2` when multiple modification clauses or long exit paths are present; `events (...)` wraps comma-separated event handlers when exceeding `maxLineLength`.
5. **`annotations` & `settings` Entries:**
   - Place each entry (`enable OData4SAP;`, `support null;`, `content cache-control "...";`, `metadata cache-control "...";`, `hints ...;`, `limits max_records = ..., max_expanded_records = ...;`) at indent level `+1`, terminated with `;`.
   - Keep hyphenated `cache-control` intact without spaces around `-`, and use single spaces around `=` in `limits`.
6. **Comment Preservation, Pragmas & Recovery:**
   - Preserve `//` and `/* ... */` comments in relative position and emit `hanasql-format off ... on` regions verbatim.
   - Recover gracefully from missing `;` or unclosed parentheses/braces without dropping tokens.

---

## 7. Checks

`diagnostics/syntax-rules.md` (`HANA-SYN-047`): the order of the blocks and a `;` without an entry (§5.1). `HANA-SYN-021`: the letter case of the keywords, and `etag` (§3.2).

`diagnostics/odata-rules.md` (`HANA-LINT-701` – `705`): the columns of an entity set, an association and a link table against the workspace index, the lengths of the column lists that an association joins, key columns without a property, a second property list, and settings that only `[XSA]` has.
