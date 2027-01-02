# Workspace Schema Index (`workspace-index.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Applies to:** the SQL IntelliSense languages of `sql-intellisense.md` §1.1 (completion, hover, signature help, definition), the artifact files that name objects (§6.12: completion, hover, definition), the indexed languages of §2 (document symbols), the workspace (workspace symbols), the SQLScript diagnostics that read a called procedure (`type-rules.md` §11.2) or a type or table of another file (`type-rules.md` §6.4, §14, §16), the row order rules that read the order of a source in another file (`performance-rules.md` `HANA-PERF-020`, `HANA-LINT-009`), and the join and comparison rules (`HANA-PERF-023` – `HANA-PERF-027` there), and the table data checks of `.hdbtabledata` files (`tabledata-rules.md`), and the objects that two files define (§4.5)
> **Rule Namespace:** `HANA-LINT-801` – `HANA-LINT-802` (§4.5)
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/analyzer/schema-extract.ts` (objects of one file), `src/analyzer/schema-relations.ts` (relations of one file), `src/analyzer/routine-relations.ts` (relations of the routines of one file, §2.14), `src/analyzer/schema-script.ts` (the statements of a script, §2.10), `src/analyzer/table-changes.ts` (the changes of a table in one script, §2.10), `src/analyzer/schema-calculationview.ts` (calculation views, §2.11, over the models of `src/analyzer/calculationview-model.ts` and `src/analyzer/calculationview-columns.ts`), `src/analyzer/schema-modeled-view.ts` (attribute and analytic views, §2.16, over the model of `src/analyzer/modeled-view-model.ts`), `src/analyzer/schema-tokens.ts` (the token readers they share), `src/analyzer/cds-types.ts` (SQL types of CDS elements), `src/analyzer/cds-columns.ts` (the columns that user-defined CDS types and managed associations stand for, §3.6, §3.7), `src/analyzer/query-shape.ts` and `src/analyzer/cds-query-shape.ts` (the items and sources of a query), `src/analyzer/query-columns.ts` (the columns a query returns, §3.8), `src/analyzer/schema-index.ts` (store, name lookup, synonyms, resolved relations, signature changes), `src/analyzer/document-cache.ts` (per-document cache), `src/sql/workspace-intellisense.ts` (features), `src/sql/artifact-objects.ts` (the features in artifact files, §6.12), `src/sql/column-scope.ts` (the tables whose columns a position reads, §6.3), `src/sql/join-conditions.ts` (the conditions of a join, §6.8), `src/sql/input-parameters.ts` (the input parameters of calculation views in SQL, §6.13), `src/sql/vscode-schema-index.ts` (discovery, watcher, open documents), `src/analyzer/sqlscript-callees.ts`, `src/analyzer/sqlscript-index-types.ts`, `src/analyzer/sql-order-by.ts` and `src/analyzer/vscode-provider.ts` (diagnostics, §4.4), `src/analyzer/duplicate-objects.ts` (§4.5)

The index holds the database objects that the files of the workspace define: tables, views, table types, routines, libraries, synonyms and sequences, with their columns and parameters, and the relations between them: foreign keys, associations and the sources of views, and what routines read, write and call. The database diagram draws them (`database-diagram.md`). It is built offline from the design-time files, without a database connection. The catalog of a connected database can stand behind it for the names that no file defines (`../connectivity/editor-catalog.md`), and is never part of it. The pure modules import no `vscode` API, so a command-line analyzer can reuse them.

---

## 1. Model

### 1.1 Objects

| Field | Type | Meaning |
| :--- | :--- | :--- |
| `kind` | `table` \| `view` \| `tableType` \| `procedure` \| `function` \| `library` \| `synonym` \| `sequence` | What the object is in the catalog (§2). |
| `namespace` | `String` \| `null` | The part of the name before the last `::`; `''` when the name has no `::`; `null` when the file does not write it (§3.2). |
| `name` | `String` | The normalized part after the last `::` (§3.1). For CDS, `<context>.<entity>`. |
| `schema` | `String` \| `null` | The schema the file names for the object, `null` when it names none. |
| `columns` | `Column[]` | Tables, views, table types and table functions. Absent when the columns are not known (`AS SELECT`, `LIKE`). |
| `query` | `QueryShape` | Views: the items and the sources of the query (§2.1). Only in what a file contributes (§1.2): the views that the index gives have the types and columns that the query reads (§3.8). |
| `columnsComplete` | `Boolean` | `false` when the list misses columns: a `*` in a select list whose source is not known in full (§3.8), a select item without a name, a managed association whose foreign key is not known (§3.7). An object that another file extends misses columns too (§3.5). |
| `columnsOrdered` | `false` | Set when the order of `columns` may differ from the order in the catalog: a CDS entity, the table type of a structured type with a managed association (§3.7), a calculation view (§2.11), an attribute or analytic view (§2.16), and a view with a `*` over one of them. Absent otherwise. |
| `columnsRevisable` | `true` | Views: the database may have other columns than the list. A `*` of the query reads a system view, so the list holds what the catalog of the extension has (§3.8), or the object is a calculation view (§2.11) or an attribute or analytic view (§2.16). Absent otherwise. |
| `sharedDimensions` | `{ target?, columns: { name, alias?, hidden? }[] }[]` | Views: the dimension views of a star join, with the columns that it renames (§2.11). Only in what a file contributes: the index gives the view with their columns, and the `columnsComplete` that follows. |
| `parameters` | `Parameter[]` | Procedures and functions, in declaration order. |
| `parametersComplete` | `Boolean` | `false` when the parameter list could not be read in full (§2.3); absent when it was. Also on library members. |
| `inputParameters` | `InputParameter[]` | Views: the input parameters of a calculation or analytic view, in file order (§2.11, §2.16). Absent without one. |
| `returns` | `String` | A scalar function's return type as written; `TABLE` for a table function. |
| `returnTableType` | `{ schema?, name }` | The table type a table function names after `RETURNS` (§2.3), as a reference (§3.2); also on library members. |
| `primaryKey` | `String[]` | Tables: the key columns in the order of the key constraint, when the file lists them (`PRIMARY KEY (<columns>)`, Classic `pkcolumns`). Otherwise the key is the columns with `key`, in declaration order. |
| `uniqueKeys` | `String[][]` | Tables: the columns of each unique constraint and unique index that the file declares (§2.9); of a CDS entity the paths of the indexed elements, which §3.9 turns into columns. Absent without one. |
| `searchKey` | `true` | Table types: the definition has a `SEARCH KEY` (§2.1), so a variable of the type keeps its rows sorted by it. Absent otherwise. |
| `comment` | `String` | Tables, views and table types: what the file says about the object (§2.17). Absent without a comment. |
| `columnComments` | `Map<String, String>` | SQL and CDS views: the comments of columns, by the name of the column (§2.17). Absent without one. |
| `relations` | `Relation[]` | Tables and views: the relations the object declares (§1.3, §2.8), in file order. Procedures, functions and libraries: what the routine reads, writes and calls (§2.14). Absent when there are none. |
| `dynamicSql` | `true` | Procedures, functions and libraries: the body runs SQL that it builds at run time, so `relations` may miss objects (§2.14). Absent otherwise. |
| `order` | `{ items?, positions? }` | Views and table functions whose result comes from a sorting query (§2.7). |
| `members` | `Member[]` | The procedures and functions of a library, with their access mode and the position of their name. |
| `variables` | `{ name, access, nameStart, nameEnd }[]` | The variables of a library (§2.3). |
| `target` | `{ schema?, object, database?, logicalSchema?, remote? }` | The target of a synonym (§2.6). |
| `certain` | `false` | An object of a script that a statement may drop or change (§2.10). Absent otherwise. |
| `file`, `root`, `path` | `String` | The file's URI, its workspace folder's URI (`''` outside the workspace), and its path relative to the workspace folder, `/` separated (the file name alone outside the workspace). |
| `language` | `String` | The language ID the object was read as. |
| `start`, `end` | offsets | The definition: the whole statement, CDS definition or JSON property. |
| `nameStart`, `nameEnd` | offsets | The name as written (quotes included); the name of an object named by its file is offset `0` – `0`. |

| `Column` field | Meaning |
| :--- | :--- |
| `name` | Normalized column name. |
| `type` | The declared type as written, inner white space collapsed to one space (`DECIMAL(15, 2)`, `String(100)`); `''` when unknown. A view column has the type of the column it reads (§3.8), a column of a calculation, attribute or analytic view that of its sources (§2.11, §2.16). |
| `sqlType` | Elements of CDS entities, structured types and views: the SQL type of the column (`NVARCHAR(100)` for `String(100)`), `''` when the element is one column whose SQL type is not certain. Absent on an element whose type may stand for several columns, and outside CDS (§2.4). |
| `certainType` | A view column that comes from a system view: the part of its type that the diagnostics rely on, `''` when there is none (`type-rules.md` §6.4). `''` for a column of a calculation view. Absent otherwise. |
| `typeRef` | `{ name, of? }`: the user-defined type of a CDS element, as `<namespace>::<path>`. With `of`, the path is that of an element (`type of <element>`). Only in what a file contributes (§1.2): the objects that the index gives have the columns that the type stands for (§3.6). |
| `association` | `{ target, elements? }`: the column stands for the foreign key of a managed association. `target` is the entity as `<namespace>::<path>`, `elements` the listed elements as `{ path, as? }`. Only in what a file contributes, like `typeRef`: the index gives the columns of the foreign key (§3.7). |
| `typeSources` | `({ type } \| { object, column })[]`, each with `summed?`: where a column of a calculation view gets its type from (§2.11). Only in what a file contributes, like `typeRef`: the index gives the column with the type. |
| `key` | Part of the primary key (`PRIMARY KEY` on the column or in the table constraint, CDS `key`, Classic `pkcolumns`). |
| `notNull` | `NOT NULL`, `PRIMARY KEY`, CDS `not null`, Classic `nullable = false`. |
| `hidden` | `true` for a column of a SQL table declared with `HIDDEN`: a `*` does not give it (§3.8). Absent otherwise. |
| `generated` | `true` for a column of a SQL table or a CDS entity that the database fills: `GENERATED ...` or `AS <expression>` in its definition (§2.1), `generated ...` or `= <expression>` in CDS (§2.4). Absent otherwise. |
| `comment` | What the file says about the column (§2.17). Absent without a comment. |
| `nameStart`, `nameEnd` | The column's name in the file, the `*` for a column that a `*` gives; absent when it comes from a string (Classic `query`). |

| `Parameter` field | Meaning |
| :--- | :--- |
| `name` | Normalized name. |
| `written` | The name as written, without the double quotes of a delimited name (for messages). |
| `mode` | `IN` (also when not written), `OUT`, `INOUT`. |
| `type` | As written, collapsed like `Column.type`; `TABLE (...)` keeps its column list. |
| `hasDefault` | The parameter has a `DEFAULT` value (it may be left out of a call). |
| `order` | `{ items?, positions? }`: an `OUT` or `INOUT` parameter of a procedure that its body assigns once from a sorting query (§2.7). |

| `InputParameter` field | Meaning |
| :--- | :--- |
| `name` | The name as the file writes it, case-sensitive and without `$$`. |
| `type` | The SQL type (`NVARCHAR(4)`, `DECIMAL(15, 2)`); `''` when the file states none. |
| `mandatory` | A query must pass a value when there is no default. |
| `multiple` | `true`: one string holds several values. Absent otherwise. |
| `defaultValue` | `{ text, expression? }`: the default as the file writes it. `expression` is set for an expression: its language, `''` when the file names none. Absent without a default. |
| `derivedFrom` | The table, procedure or function that gives the value, as written. Absent otherwise. |
| `nameStart`, `nameEnd` | The value of `id`. |

### 1.2 Store

`SchemaIndex` holds the contents per file: the objects, and what §1.3, §1.4, §2.6, §2.9, §2.10, §2.17 and §3.5 add. `set(file, content)` replaces the content of a file, `delete(file)` removes it, `objects()` lists the objects of all files in file order, those of scripts after all others. A file is read again whole; the index never patches part of a file.

### 1.3 Relations

A relation leads from its source object to a target object. An object holds the relations it declares; a `.hdbconstraint` file holds relations of a table that another file defines, so it gives them apart from the objects, with the source as a reference (`FileSchemaContent.relations`).

| `Relation` field | Type | Meaning |
| :--- | :--- | :--- |
| `kind` | `foreign-key` \| `managed-association` \| `unmanaged-association` \| `view-source` | What declares the relation (§2.8). `view-source` is a dependency: the view reads the target. |
| | `reads` \| `writes` \| `calls` \| `parameter-type` \| `uses-sequence` | What a routine does with the target (§2.14). Such a relation has only `target`, `written`, `start` and `end`. |
| `name` | `String` | The constraint's or the association's name, normalized; absent when the file gives none, and for `view-source`. |
| `target` | `{ schema?, name }` | The target as a reference (§3.2). |
| `written` | `String` | The target as the file writes it, for a target the index does not hold. |
| `sourceColumns`, `targetColumns` | `String[]` | The columns that the relation matches, normalized. With both, the columns at one position belong together. Absent when the file does not write them (§3.4) or they are not plain columns. |
| `cardinality` | `{ sourceMax?, targetMin?, targetMax }` | Only when declared; a number, or `*` for no limit. |
| `condition` | `String` | The `ON` condition of an `unmanaged-association`, as written, on one line. |
| `pairsComplete` | `false` | Set on an `unmanaged-association` with `sourceColumns` when these pairs are only a part of what selects the target rows: `condition` has more than them, or the association has a default filter (§2.8). Absent otherwise. |
| `onUpdate`, `onDelete` | `CASCADE` \| `RESTRICT` \| `SET NULL` \| `SET DEFAULT` | The referential actions of a `foreign-key`, when written. |
| `composition` | `true` | A CDS `composition`. |
| `key` | `true` | A CDS `managed-association` declared with `key`: the columns it generates are part of the entity's key. |
| `named`, `unclear` | `{ schema?, name }`, `true` | Only for a relation of a database catalog (`../connectivity/catalog-diagram.md` §3.3): the name that the routine gives the target, and a `reads` that may also be a write. |
| `source` | `{ schema?, name }` | Only for a relation of a `.hdbconstraint` file, with `file`, `root`, `path` and `language` (§1.1): the table after `ON`. |
| `start`, `end` | offsets | The declaration: the constraint, the association, or the name of a view's source or of an object in a routine. For a Classic `query`, which is a string value, the whole file. |

### 1.4 CDS types

A CDS `type` is no object of the catalog, so a CDS file gives its types apart from the objects (`FileSchemaContent.types`), for §3.6. A structured type that also creates a table type (§2.4) is in both lists.

| `IndexedCdsType` field | Type | Meaning |
| :--- | :--- | :--- |
| `namespace`, `name` | `String` | As §1.1: `<context>.<type>`. |
| `columns`, `columnsComplete` | `Column[]`, `Boolean` | A structured type: its elements, read as those of an entity. |
| `derived` | `Column` | Any other type (`type StateType : String(1);`): its type, as `type` with `sqlType` or `typeRef`, without a name. |
| `file`, `root` | `String` | As §1.1. |
| `start`, `end` | offsets | The definition, from `type` (`table type`) to its closing `;` or `}`. |
| `nameStart`, `nameEnd` | offsets | The name as written, without the names of the contexts around it. |

---

## 2. Indexed Files

> Source: SAP HANA Developer Guide, "SAP HANA Repository Packages and Namespaces" § Package Naming Conventions
> Source: SAP HANA HDBTable Syntax Reference, "Table Configuration Syntax", "Reusable Table Structures", "SQL View Configuration Syntax", "Synonym Configuration Syntax" § Synonym Location, § target, § schema
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Synonyms (.hdbsynonym and .hdbsynonymconfig)" § Example Artifact Code
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "Library Members" § Access Mode
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Migration Tables (.hdbmigrationtable)", "Tables (.hdbtable and .hdbdropcreatetable)", "Virtual Tables (.hdbvirtualtable .hdbvirtualtableconfig)", "Projection Views (.hdbprojectionview and .hdbprojectionviewconfig)"

| Language | Form | Objects |
| :--- | :--- | :--- |
| `hdbtable` | DDL `[XSA]` `[HDI]` `[CLOUD]` (also `[XSC]` 2.0 DDL tables) | one `table` |
| `hdbtable` | Classic key-value `[XSC]` (`isKeyValueArtifact`) | one `table`, named by its file (§3.2) |
| `hdbmigrationtable` `[XSA]` `[HDI]` `[CLOUD]` | DDL after `== version = <n>` | one `table` (§2.1) |
| `hdbdropcreatetable` `[XSA]` `[HDI]` `[CLOUD]` | DDL | one `table` (§2.1) |
| `hdbvirtualtable` `[XSA]` `[HDI]` `[CLOUD]` | DDL | one `table` (§2.1) |
| `hdbview` | DDL | one `view` |
| `hdbview` | Classic key-value `[XSC]` | one `view`, named by its file |
| `hdbprojectionview` `[XSA]` `[HDI]` `[CLOUD]` | DDL | one `view` (§2.1) |
| `hdbprojectionviewconfig` `[XSA]` `[HDI]` `[CLOUD]` | JSON | no object; the table that a projection view reads (§2.1) |
| `calculationview` `[XSC]` `[XSA]` `[HDI]`, `hdbcalculationview` `[XSA]` `[HDI]` `[CLOUD]` | XML | one `view` (§2.11) |
| `attributeview`, `analyticview` `[XSC]` | XML | one `view`, named by its file (§2.16) |
| `hdbtabletype` | DDL `TYPE <name> AS TABLE (...)` | one `tableType` |
| `hdbstructure` | Classic key-value `[XSC]` | one `tableType`, named by its file |
| `hdbprocedure` | routine header | one `procedure` |
| `hdbfunction`, `hdbtablefunction`, `hdbscalarfunction` | routine header | one `function` |
| `hdblibrary` | `LIBRARY <name> ... BEGIN <members> END` | one `library` |
| `hdbsequence` | DDL `[XSA]` `[HDI]` `[CLOUD]` | one `sequence` (§2.12) |
| `hdbsequence` | Classic key-value `[XSC]` | one `sequence`, named by its file |
| `hanasql` (`.sql`) | top-level `CREATE` statements | one object each (§2.10) |
| `hdbcds` `[XSA]` `[HDI]`, `hdbdd` `[XSC]` | CDS | one `table` per `entity`, one `view` per `view`, one `tableType` per structured type that creates one (§2.4) |
| `hdbsynonym` | JSON | one `synonym` per top-level property |
| `hdbsynonymconfig` (also `.hdbsynonymtemplate`) | JSON | no object; the targets of §2.6 |
| `hdbconstraint` `[XSA]` `[HDI]` `[CLOUD]` | DDL | no object; a relation (§2.8) |
| `hdbindex` `[XSA]` `[HDI]` `[CLOUD]` | DDL | no object; the key of a unique index (§2.9) |
| data files `[XSA]` `[HDI]` `[CLOUD]`: `.csv`, `.properties`, `.tags`, in any language | text | no object; the first line (§2.13) |
| `.hdiconfig` `[XSA]` `[HDI]` `[CLOUD]`, in any language | text | no object; the text (§2.15) |

A file whose text does not start the expected way gives no object. An extractor never throws; a file it cannot read gives no object.

### 2.1 DDL tables, table types and views

```ebnf
table      ::= [ "CREATE" ] { table_mod } "TABLE" name ( "(" element { "," element } ")" | "AS" "(" query ")" | "LIKE" name ) ... ;
table_type ::= [ "CREATE" ] "TYPE" name "AS" "TABLE" "(" element { "," element } ")" [ "SQLSCRIPT" ] [ "SEARCH" "KEY" "(" column_name { "," column_name } ")" ] ... ;
view       ::= [ "CREATE" ] [ "PROJECTION" ] "VIEW" name [ "COMMENT" string ] [ "(" column_name { "," column_name } ")" ] [ "(" "IN" parameter { "," "IN" parameter } ")" ] "AS" query ... ;
element    ::= column_name type_text { column_constraint } | [ "CONSTRAINT" name ] table_constraint ;
```

- `table_mod` is any of `COLUMN`, `ROW`, `GLOBAL`, `LOCAL`, `TEMPORARY`, `VIRTUAL`, `HISTORY`, `FUZZY`... as `HDI_ROOT_TARGETS` lists them for the language.
- **Column type:** the tokens after the name up to the first column constraint word at depth 0: `NOT`, `NULL`, `DEFAULT`, `PRIMARY`, `UNIQUE`, `REFERENCES`, `GENERATED`, `COMMENT`, `CONSTRAINT`, `CHECK`, `CS_*`, `AS` (a calculated column), `WITH`, `HIDDEN`, `CLIENTSIDE`, `MEMORY`, `PAGE`, `NO`, `FUZZY`, `SCHEMA`, `UNLOAD`, `NUMA`.
- **Unclosed list:** an element list without its `)` sets `columnsComplete` to `false`.
- **Flexible tables:** `WITH SCHEMA FLEXIBILITY` after the element list lets an insert add columns, so it sets `columnsComplete` to `false` (SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement (Data Definition)" § Schema flexibility).
- **Hidden columns:** `HIDDEN` after a column without `NOT` before it sets `hidden`.
- **Generated columns:** `GENERATED` (an identity column, an expression, a period of a system-versioned table) or `AS <expression>` at depth 0 of a column sets `generated` (SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement (Data Definition)" § `<col_gen_as_expression>`, § `<col_gen_as_ident>`, § `<col_calculated_field>`).
- **Keys:** `PRIMARY KEY` after a column; `[CONSTRAINT <n>] PRIMARY KEY [<index_type>] (<columns>)` as an element. Unique constraints: §2.9.
- **Search key:** `SEARCH KEY (` after the column list of a table type sets `searchKey` (SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TYPE Statement (Procedural)" § Syntax).
- **View columns:** the column list after the name when written; otherwise the select list of the outermost query (the first query of a `UNION`): an item's `[AS] <alias>`, else the last name part of an item that is a plain name (`t.c` gives `C`). `*`, `t.*` and an expression without alias set `columnsComplete` to `false`; the index replaces a `*` by the columns it stands for (§3.8). `FOR JSON` and `FOR XML` return one document, so such a query gives no columns.
- **Comments:** §2.17.
- **View query:** `query` holds what §3.8 reads: the select items (`*` with its qualifier; the name of an item, and the column it reads when the item is a plain name) and the sources (reference, alias, column list, derived table) of each `SELECT` of the query, with its `WITH` queries and the queries joined by set operators.
- **Migration tables** `[XSA]` `[HDI]` `[CLOUD]`: a new container gets the table after `== version = <n>`, so this is the one the file defines. The table after `== dev-version = <n>` and the statements after `== migration = <n>` are not read. A file without a `== version` line gives no object.
- **Drop-create tables** `[XSA]` `[HDI]` `[CLOUD]`: as `.hdbtable`, also `GLOBAL TEMPORARY`. A `DROP ...;` before the table is skipped.
- **Virtual tables** `[XSA]` `[HDI]` `[CLOUD]`: the columns come from the remote object after `AT`, so the object has no `columns`, unless the statement lists them (`WITH REMOTE`, not in an `.hdbvirtualtable`).
- **Projection views** `[XSA]` `[HDI]` `[CLOUD]`: read as a view. The object after `FROM` is only a default: the `target` of an entry in a `.hdbprojectionviewconfig` with the name of the view takes its place, in `query` and in the `view-source` relation. A target with `database`, `logical_schema` or `remote` is not known, as for a synonym (§3.3). The first configuration in file order wins.

### 2.2 Classic key-value artifacts `[XSC]`

| Language | Keys read |
| :--- | :--- |
| `hdbtable`, `hdbstructure` | `table.schemaName`; `table.description`; `table.columns` (`name`, `sqlType`, `length`, `precision`, `scale`, `nullable`, `unique`, `comment`); `table.primaryKey.pkcolumns`; `table.indexes` (`unique`, `indexColumns`) |
| `hdbview` | `schema`; `query` (the string value, read as a view's query, §2.1) |

The type is `sqlType`, followed by `(<length>)` or `(<precision>, <scale>)` / `(<precision>)` when given. Column names of `table.columns` are taken as written (they are created quoted); the names of a `query` are SQL and normalize as §3.1. `columnsComplete` is `false` when `table.columns` has no `]` or has an item without a readable `name`: a file that is being typed may miss columns.

### 2.3 Routines and libraries

- The header is read by `parseRoutineHeader` (`sql-header.ts`). The name is the object reference after the kind word; a schema part sets `schema`. `DEFAULT SCHEMA` does not set `schema`.
- **Parameters:** each top-level comma-separated item of the parameter list is `[IN | OUT | INOUT] <name> <type> [DEFAULT <value>]`. An item that does not read so is left out, and `parametersComplete` is `false`; so it is for a name given twice, a list with `##` conditional compilation, a list without its `)`, and a `VIRTUAL` routine without a list (`CREATE VIRTUAL FUNCTION f AT <remote function>`), whose parameters are those of the remote function (SAP HANA Administration Guide for SAP HANA Platform, "Create a Virtual Table User-Defined Function").
- **Functions:** `RETURNS TABLE (<columns>)` gives `returns: 'TABLE'` and `columns`; `RETURNS <table type>` (`sql-sqlscript.md` §4.1b) gives `returns: 'TABLE'` and `returnTableType`, without `columns`; `RETURNS <name> <type> {, ...}` or `RETURNS <type>` gives `returns` as written.
- **Libraries:** each member header in the body (`[PUBLIC | PRIVATE] PROCEDURE | FUNCTION <name> (...)`) gives a member with its parameters and access mode (`PUBLIC`, `PRIVATE`, or `null` when not written). Each `[PUBLIC | PRIVATE] VARIABLE <name> ...` of the body gives a variable with its normalized name, access mode and the position of its name as written. No diagnostic reads the variables, so they are no part of the signature of §4.4.
- **Relations:** §2.14.

### 2.4 CDS `[XSC]` `[XSA]` `[HDI]`

> Source: SAP HANA Core Data Services (CDS) Reference, "CDS User-Defined Data Types" § Restrictions, "CDS Structured Type Definition" § Generated Table Types, "CDS Structured Types" § type, § type of, "CDS Annotations" § @GenerateTableType, "CDS Entity Syntax Options" § Key Definition, "CDS Documents in XS Advanced" § Structured Types, and the XS Advanced versions of these topics
> Source: SAP HANA Core Data Services (CDS) Reference, "Modifications to CDS Artifacts" § Changing the Definition of an Artifact in a CDS Document, "CDS Catalog Reader API for HDI" § CDS_ARTIFACT_DEFINITION
> Source: SAP HANA Core Data Services (CDS) Reference, "User-Defined CDS Annotations" § Scalar Annotations

```ebnf
cds_file   ::= [ "namespace" path ";" ] { "using" ... ";" } definition ;
definition ::= { annotation } [ "define" ] [ "temporary" ]
                              ( "context" id "{" { definition } "}" [ ";" ]
                              | "entity" id "{" { element } "}" [ technical_config ] [ ";" ]
                              | "view" id "as" "select" "from" ... "{" select_item { "," select_item } "}" ... ";"
                              | "type" id ( "{" { element } "}" [ ";" ] | ":" type_text ";" )
                              | "table" "type" id "{" { element } "}" [ ";" ]                     (* [XSA] [HDI] *)
                              | other ... ";" ) ;
element    ::= { annotation } [ "key" ] [ "virtual" ] [ "masked" ] id ":" type_text { element_option } ";" ;
```

- **Name:** `<namespace>::<context>.<...>.<entity>` (`namespace` `''` when the file declares none). The catalog writes CDS names this way: `sap.test.hana.db::myContext.myEntity`.
- **Schema:** `@Schema: '<name>'` before the outermost definition `[XSC]`.
- **Columns:** each element except `virtual` elements and unmanaged associations (`Association`, `Composition`). A managed association is one entry with `association`, which stands for the columns of its foreign key (§3.7). The type is written up to the first of `not`, `null`, `default`, `generated`, `=`, `;` at depth 0. CDS types are kept as written (`String(100)`). A user-defined type keeps its name there (`Address`), also where the index gives the columns that it stands for (§3.6). An element with `generated ...` or `= <expression>` after its type is `generated` ("Entity Element Modifiers"); a column that another entity or type gets from it (§3.6, §3.7) is not.
- **SQL types:** `sqlType` maps the written type to the SQL type the column is created with, from `cdsTypes` of the type conversion catalog (`SPEC_RULES.md` §C.5, the table of `type-rules.md` §6.4). `''` for a primitive type without a certain SQL type, or with arguments that do not fit it. Absent for every other type: a user-defined type, `type of`, an enumeration, and a name that is a definition of the file or of a `using` where the element stands (§ Names in CDS).
- **User-defined types:** an element whose type is a name, or `type of` and a path, has a `typeRef` when the first step of the path is known where the element stands:
  - `<type>`: a definition of the file or of a `using`, as § Names in CDS (§2.8) looks it up. A name that is an element of the same entity or type is not a type: CDS searches elements and types together, and the innermost name wins.
  - `type of <path>`: first an element of the same structure, then of the structures around it up to the entity or type; then a definition as above.
  - Any other name has none: the type stays unknown.
- **Enumerations** (`String(10) enum { ... }`): unknown. The guides write them only as the type of an annotation, and do not say which column an element of such a type has. It has none: the CDS compilers of 2.0 SPS 08, XS Classic and HDI, reject an entity with such an element (1310151). The type alone is accepted, also in an annotation.
- **Table types:** a structured type creates a table type in the catalog, named like an entity. `[XSC]` (`hdbdd`): every `type <name> { ... }`, except after `@GenerateTableType : false`. `[XSA]` `[HDI]` (`hdbcds`): only `table type <name> { ... }`. Never a type without elements, and never a derived type (`type MyS : MyStruct;`).
- **Column order:** `columnsOrdered` is `false` for every entity. A change of the definition leaves the columns of an existing table where they are, and SAP HANA does not say where it puts a new one, so the order of the elements is not that of the table. A table type has the columns in the order of the elements.
- **Missed columns:** `columnsComplete` is `false` for an element or an association that could not be read.
- **Inline structures:** `s { m : Integer; n : Integer; }` becomes one column per nested element, `s.m` and `s.n`, at the place of the structure, also through further structures. `key` before the structure makes them key columns, `virtual` leaves them out. An association inside a structure is not recorded as a relation; a managed one gives the columns `<structure>.<association>.<element>`.
- **Extensions** `[XSA]` `[HDI]`: `extend [entity | view | type] <path> with { ... }` names an object or a type of the index when it adds columns (§3.5). Not counted: an extension that only annotates (`extend entity E;`, `extend <element>;` inside the braces) or adds `technical configuration`, `virtual` elements or unmanaged associations; `extend context`, whose contents are not read.
- **View columns:** the items of the projection list in braces (after `into` in a view with `mixin`), named as in §2.1 (`as <alias>`, else the last path step). An item that publishes an association of the `mixin` is no column. `<expression> as <alias> : <type>` `[XSA]` `[HDI]` is one column. `query` is read as in §2.1, from every `select` of a `union`; the sources are the entities and views after `from` and `join`, looked up as in § Names in CDS (§2.8).
- `annotation`, `AccessPolicy` and other definitions are skipped.

### 2.5 Names from the file `[XSC]`

> Source: SAP HANA Developer Guide, "SAP HANA Repository Packages and Namespaces" § Package Naming Conventions

A Classic key-value table, structure, view or sequence does not write its name: the catalog name is `<package>::<file base name>`, and the package is the dotted path of the repository folder. The index sets `namespace` to `null`, `name` to the base name (as written, not upper-cased), and keeps `path`. §3.2 resolves the package.

### 2.6 Synonyms

| JSON | Field |
| :--- | :--- |
| top-level property name | the synonym's full name (`<namespace>::<name>` or a plain name) |
| `target.object` | `target.object` |
| `target.schema` | `target.schema` (absent: the object is in the container, §3.3) |
| `target.database` | `target.database` |
| `target.logical_schema` | `target.logicalSchema` |
| `target.remote` | `target.remote` |
| `schema` (property of the synonym) `[XSC]` | `schema`: the schema the synonym is created in |

A target in a `.hdbsynonymconfig` replaces the target that the `.hdbsynonym` declares for the same name. The first configuration in file order wins when several configure one name.

### 2.7 Sorted results

> Source: SAP HANA Performance Guide for Developers, "SQLScript Optimizer" § Procedure flattening, "SQLScript Inlining Feature"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Sorted Table Variables"

`order` records that an object's result comes from a query with an `ORDER BY` at its own level. SAP HANA does not keep that order for a query that reads the object (`performance-rules.md` `HANA-PERF-020`), so the row order rules of another file read it (`HANA-LINT-009` ordered sources, `HANA-PERF-020` trigger 5). Query level, outermost query and the table variable conditions are those of `HANA-PERF-020`. A `TOP` or `LIMIT` in the sorting query does not matter here.

| Object | `order` is set when |
| :--- | :--- |
| `view` (DDL, Classic `query`) | the outermost query of the view has an `ORDER BY`. |
| `view` (CDS) | the view has an `order by` at its own bracket depth, after the projection list. |
| `function` with `returns: 'TABLE'` | the body has exactly one `RETURN`, and it is `RETURN <query>` whose outermost query has an `ORDER BY`, or `RETURN :<t>` where `<t>` is a table variable as in `HANA-PERF-020` trigger 4: assigned once, in the routine's scope, from such a query, with no positional read. |
| `OUT` or `INOUT` parameter of a procedure or a library member procedure | the body assigns it with `<p> = <query>` whose outermost query has an `ORDER BY`, and does not write it anywhere else (another assignment, an `INTO` target, a `CALL` output, a cell) or read it positionally. |

`items` is the text that a query reading the object writes after `ORDER BY` to get the same order: the source's `ORDER BY` items, separated by a comma and a space. It is set only when every item is a column name (a qualifier is dropped), optionally followed by `ASC` / `DESC` and `NULLS FIRST` / `NULLS LAST`, and the column is a result column of the object:

- **Without a column list** (a view without `(<columns>)`, a Classic `query`, a CDS view): the select list returns the column, as an output name (`[AS] <alias>`, or the last part of a plain name) or through a `*`. The item keeps its written text. In a CDS view the column must be a name of the projection list; it is written as an SQL name of the same letters (`"orderId"` for `orderId`, §3.1).
- **With a column list** (a view's `(<columns>)`, `RETURNS TABLE (...)`, a `TABLE (...)` parameter type): the select list has no `*` and as many items as the list, and exactly one select item has the column as its output name. The list's column at that position is written, as the list writes it.

A table function that returns a table type and an `OUT` parameter of a table type have no column list in the file, so `items` is absent. `positions` records instead `{ type, width, items }`: the table type as a reference (§3.2), the number of select items, and for each `ORDER BY` item the position of the one select item whose output name it is, with its `ASC` / `DESC` and `NULLS` text. It is absent when the select list has a `*` or an item names no select item, or more than one. A reader names the positions by the columns of the table type: every object of another file that the reference matches resolves, through synonyms (§3.3), to a table type whose columns are read in full and in a certain order (`columnsOrdered`), all with the same column names, as many as `width`. Each column is written as §3.1 reads it (`PLACED`, `"placedAt"`). Otherwise there are no items. The extractor reads a body for `order` only when the file's text has `ORDER BY`.

### 2.8 Relations

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement (Data Definition)" § `<references_specification>`, § `<association_def>`; "CREATE VIEW Statement (Data Definition)" § `<with_association_clause>`
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Constraints (.hdbconstraint)"
> Source: SAP HANA Core Data Services (CDS) Reference, "CDS Association Syntax Options in XS Advanced", "CDS Associations in XS Advanced", "CDS View Syntax Options in XS Advanced" § FROM, § UNION, § JOIN, § Associations, Filters, and Prefixes, "External CDS Artifacts in XS Advanced", "CDS Structured Type Definition in XS Advanced"
> Source: SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "Create a Database Constraint with SQL Data Definition Language"

| File | Declaration | `kind` |
| :--- | :--- | :--- |
| `hdbtable` DDL | `REFERENCES` of a column, `FOREIGN KEY ... REFERENCES` of the element list | `foreign-key` |
| `hdbconstraint` | `CONSTRAINT <name> ON <table> FOREIGN KEY ... REFERENCES ...` | `foreign-key` |
| `hdbtable`, `hdbview` DDL | an item of `WITH ASSOCIATIONS (...)` with `JOIN` | `unmanaged-association` |
| `hdbview` DDL, Classic `query`, `hdbprojectionview` | an object that the query reads | `view-source` |
| `calculationview`, `hdbcalculationview` | a `<DataSource>`; a shared dimension of a star join (§2.11) | `view-source` |
| `attributeview`, `analyticview` | a table of the data foundation; an attribute view that an analytic view joins (§2.16) | `view-source` |
| `hdbcds`, `hdbdd` entity | an association element without `on` and `via` | `managed-association` |
| `hdbcds`, `hdbdd` entity | an association element with `on` or `via entity` | `unmanaged-association` |
| `hdbcds`, `hdbdd` view | an association of `mixin { ... } into` | `unmanaged-association` |
| `hdbcds`, `hdbdd` view | an entity or view after `from` or `join`, in every `select` of a `union` | `view-source` |

A Classic key-value `hdbtable` `[XSC]` has no foreign key syntax: it gives no relation, and none is inferred from its column names. The readers are the token readers of the sections above, not the validating clause parser of `syntax-rules.md`: that parser stops at the first construct it does not model, and the relations after it would be lost.

#### Foreign keys `[XSA]` `[HDI]` `[CLOUD]`

```ebnf
column_fk    ::= [ "CONSTRAINT" name ] references ;                          (* after the column's type *)
table_fk     ::= [ "CONSTRAINT" name ] "FOREIGN" "KEY" "(" column { "," column } ")" references ;
constraint   ::= "CONSTRAINT" name "ON" table_name "FOREIGN" "KEY" "(" column { "," column } ")" references ;   (* .hdbconstraint *)
references   ::= "REFERENCES" table_name [ "(" column { "," column } ")" ] { "ON" ( "UPDATE" | "DELETE" ) action }
                 { [ "NOT" ] "ENFORCED" | [ "NOT" ] "VALIDATED" | "INITIALLY" ( "IMMEDIATE" | "DEFERRED" ) } ;
action       ::= "CASCADE" | "RESTRICT" | "SET" "NULL" | "SET" "DEFAULT" ;
```

`sourceColumns` are the columns after `FOREIGN KEY`, or the column that holds `REFERENCES`. `targetColumns` are the columns after the table name; without them the constraint refers to the target's primary key (§3.4). An action that the file does not write is absent, not `RESTRICT`.

#### `WITH ASSOCIATIONS` `[XSA]` `[HDI]` `[CLOUD]`

```ebnf
associations ::= "WITH" "ASSOCIATIONS" "(" association { "," association } ")" ;
association  ::= [ ( "MANY" | "ONE" ) "TO" ( "MANY" | "ONE" ) ] "JOIN" object_name [ [ "AS" ] alias ] "ON" condition [ "WITH" "DEFAULT" "FILTER" condition ]
               | [ [ schema "." ] table "." ] association_name [ "AS" name ] ;
```

- `name` is the alias, else the target's name after `::`.
- `cardinality`: the first word gives `sourceMax`, the second `targetMax` (`ONE` is `1`, `MANY` is `*`); `targetMin` is absent.
- **Columns:** `<alias>.<column>` (`<target name>.<column>` without an alias) is a column of the target; a column without a qualifier, or with the name of the table or view itself, is a column of the source. `<column> = <column>` with the same name twice and no qualifier matches the columns of that name in both objects; two different names without a qualifier give no pair.
- The second form passes on an association of an object that the query reads. It names no target and gives no relation.

#### Columns of an `ON` condition

Each `=` between a source column and a target column gives one pair of `sourceColumns` and `targetColumns`, when the condition is one such comparison or joins it to others by `AND`; parentheses around the condition or a part of it do not matter. The other comparisons give no pair, and a condition with `OR` outside parentheses gives none at all. `condition` always holds the whole text.

`pairsComplete` is `false` when a part of the condition gives no pair (`c.id = customerId and c.kind = 'A'`), and when the association has a `WITH DEFAULT FILTER`: a path through the association applies the filter unless it names another one, so the pairs alone select more rows.

#### Objects that a SQL view reads

- Every name after `FROM`, `JOIN` and a `,` of a `FROM` list, at every query level: the branches of a `UNION`, derived tables, `WITH` queries and subqueries of any clause; also the name after `SOURCE` of a hierarchy function. `FROM` inside the parentheses of a function call (`EXTRACT(YEAR FROM d)`) starts no list.
- The name of a `WITH` query is not an object, where that query is visible. Inside its own definition the name is an object.
- A built-in table function (`JSON_TABLE(...)`, `SERIES_GENERATE_DATE(...)`) is not an object. A name with arguments that is no built-in function is a table function or a view with parameters.
- An object read several times gives one relation, at its first place.

#### CDS associations `[XSC]` `[XSA]` `[HDI]`

```ebnf
association  ::= ( "association" | "composition" ) [ cardinality ] "to" path [ "{" fk_element { "," fk_element } "}" | "on" condition | "via" "entity" path ] ;
cardinality  ::= "[" [ [ source_max "," ] [ min ".." ] max ] "]" ;
fk_element   ::= path [ "as" id ] ;
```

- `name` is the element's name. `[]` is `[0..*]`; `min` is `0` when not written. Without brackets `cardinality` is absent (the compiler takes `[0..1]`).
- **Managed:** the association generates one column in the source entity for each element of the target that it uses, named `<association>.<element>`, or `<association>.<alias>`. `sourceColumns` are these columns and `targetColumns` the elements. A path into a structured element is the column `<element>.<sub-element>` here. 2.0 SPS 08 names it after the last step alone (§3.7). Without a list the key of the target is used (§3.4).
- **Unmanaged:** `<association>.<path>` in the condition is the column `<path>` of the target, any other path a column of the source. In a `mixin`, only a path after `$projection.` is a column of the view; the other paths name elements of the entity after `from` and give no pair. `via entity` gives no columns and no `condition`.
- The elements of `type` definitions give no relation; a managed association among them gives columns to the entities that use the type (§3.7).

#### Names in CDS `[XSC]` `[XSA]` `[HDI]`

The target path `<first>{.<step>}` is looked up by `<first>`, in this order:

1. a context, entity, view or type of the file, from the innermost context around the reference outwards: the target is `<namespace>::<contexts>.<path>`;
2. the alias of a `using` declaration (`using <namespace>::<path> [as <alias>];`, the last step of the path without `as`): the target is the declared name with the remaining steps;
3. anything else is the name of a table or view of the catalog as it is written there (`FOO`), in the schema of `@Schema` when the file has one.

`select from <entity>.<association>` reads the entity through its association; the target is the entity.

### 2.9 Unique keys

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement (Data Definition)" § `<unique_specification>`, § `<unique_constraint_definition>`, "CREATE INDEX Statement (Data Definition)" § UNIQUE
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Constraints (.hdbconstraint)", "Indexes (.hdbindex)"
> Source: SAP HANA HDBTable Syntax Reference, "Table Configuration Syntax"
> Source: SAP HANA Core Data Services (CDS) Reference, "CDS Entity Syntax Options" § Index Definition, § technical configuration, "CDS Entity Syntax Options in XS Advanced" § technical configuration, "CDS Documents in XS Advanced"

```ebnf
column_unique ::= "UNIQUE" [ index_type ] ;                                                         (* after the column's type *)
table_unique  ::= [ "CONSTRAINT" name ] "UNIQUE" [ index_type ] "(" column { "," column } ")" ;
unique_index  ::= [ "CREATE" ] "UNIQUE" [ index_type ] "INDEX" name "ON" table_name "(" column [ "ASC" | "DESC" ] { "," column [ "ASC" | "DESC" ] } ")" ... ;   (* .hdbindex *)
index_type    ::= "BTREE" | "CPBTREE" | "INVERTED" ( "HASH" | "VALUE" | "INDIVIDUAL" ) ;
cds_index     ::= "unique" "index" id "on" "(" path [ "asc" | "desc" ] { "," path [ "asc" | "desc" ] } ")" [ "asc" | "desc" ] ";" ;   (* a clause of technical_config *)
cds_annotation ::= "@Catalog.index" ":" index_list | "@Catalog" ":" "{" ... "index" ":" index_list ... "}" ;   (* [XSC], before the entity *)
index_list    ::= "[" "{" index_field { "," index_field } "}" { "," "{" ... "}" } "]" ;
index_field   ::= "unique" ":" ( "true" | "false" ) | "elementNames" ":" "[" string { "," string } "]" | ( "name" | "order" ) ":" ... ;
```

No two rows of a table have the same values in all columns of a unique constraint or unique index; rows with `NULL` are the exception, and no comparison with `=` finds them.

- **DDL tables:** one list per `UNIQUE` of a column or of the element list, in `uniqueKeys` of the table.
- **`.hdbindex`** `[XSA]` `[HDI]` `[CLOUD]`: the HDI plug-in of `.hdbconstraint` takes foreign keys alone, and a unique constraint on an existing table is an index of its own. The file gives its table as a reference and the columns (`FileSchemaContent.uniqueKeys`, with `file` and `root`). An index without `UNIQUE`, and one over something else than plain columns, gives nothing.
- **Classic tables** `[XSC]`: a column with `unique = true`, and each entry of `table.indexes` with `unique = true`.
- **CDS entities:** each `cds_index` of the technical configuration, also behind a `series (...)` clause, `[XSC]` `[XSA]` `[HDI]`, and each entry of the annotation with `unique : true` in `hdbdd` `[XSC]`. XS advanced does not support `@Catalog`, so `hdbcds` creates no index from it. An annotation belongs to the next definition alone: before a context, it says nothing about the entities inside.
  - An element is given by its path (`s.u`), in the case of the definition. It may be a structure or an association, also of another file, so the file keeps the paths and §3.9 gives the columns.
  - An index whose element list has anything else gives nothing.

### 2.10 Scripts `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement (Data Definition)", "CREATE VIEW Statement (Data Definition)", "CREATE PROJECTION VIEW Statement (Data Definition)", "CREATE VIRTUAL TABLE Statement (Data Definition)", "CREATE SYNONYM Statement (Data Definition)" § `<synonym_source_object_name>`, "CREATE SEQUENCE Statement (Data Definition)", "ALTER TABLE Statement (Data Definition)" § `<column_clauses>`, `<add_constraint_clause>`, `<unique_specification>`, `<add_primary_key_clause>`, `<drop_primary_key_clause>`, `<schema_flexibility_option>`, "RENAME COLUMN Statement (Data Definition)", "RENAME TABLE Statement (Data Definition)", "SET SCHEMA Statement (Session Management)"

```ebnf
script     ::= { statement ";" } ;
statement  ::= "CREATE" { modifier } kind [ "IF" "NOT" "EXISTS" ] name ... | other ;
kind       ::= "TABLE" | "VIEW" | "TYPE" | "PROCEDURE" | "FUNCTION" | "LIBRARY" | "SYNONYM" | "SEQUENCE" ;
modifier   ::= "OR" | "REPLACE" | "GLOBAL" | "TEMPORARY" | "HISTORY" | "COLUMN" | "ROW" | "VIRTUAL" | "PROJECTION" | "PUBLIC" ;
synonym    ::= "CREATE" [ "OR" "REPLACE" ] [ "PUBLIC" ] "SYNONYM" name "FOR" [ [ database "." ] schema "." ] object ;
```

An `.sql` script gives one object for each top-level `CREATE` of a `kind`, read as the artifact of that kind (§2.1, §2.3, §2.12), with offsets in the whole script. The statements inside a routine, a trigger or a `DO` block, and those in strings, are not read. A `;` in the block of an `SQL FUNCTION` does not end the statement that holds the query (`sql-intellisense.md` §8.2).

- **Not an object:** a `LOCAL TEMPORARY` table and a name that starts with `#`, which exist in one session only; indexes, triggers, schemas and every other kind.
- **Schema:** a name without a schema gets that of the last `SET SCHEMA` before the statement. A public synonym has the schema `PUBLIC`. A synonym target without a schema gets that of the last `SET SCHEMA`, too. Three name parts after `FOR` set `target.database`.

**Certainty.** A script is a list of steps, not a definition: a later step may take back or change what an earlier one creates. Completion, hover, definition and the outline show such an object. No diagnostic relies on it, nor a view or synonym over it (`follow` gives `complete` `false`).

| Statement | Effect |
| :--- | :--- |
| `DROP <kind> <name>`, `DROP SCHEMA` after the `CREATE` in the same script | `certain` is `false`. A `DROP` before the `CREATE` does not count, nor one in another script: that one undoes the whole setup. |
| `CREATE TABLE IF NOT EXISTS` | `certain` is `false`: another table of the name may stay. Only the SQL references of the data lake print this clause. |
| `ALTER TABLE <name> ADD`, `ALTER` or `DROP`, except `ADD` of a constraint or key, that the next table does not apply | The name is in `FileSchemaContent.changed`. |
| `RENAME COLUMN <table>.<column>`, `RENAME TABLE <name> TO <name>` (both names), not applied either | the same |
| `CREATE UNIQUE INDEX ... ON <name>`; `ALTER TABLE <name> ADD` of a primary key or unique constraint that the next table does not apply | The name is in `FileSchemaContent.keyed`: the table stays certain, but not its keys (§3.9). |
| `ALTER VIEW <name> ... AS`; `ALTER PROCEDURE`, `FUNCTION` or `LIBRARY` with a new definition | the same |

A name in `changed` counts for the objects of **all** scripts, whatever their schema, since migrations are often one script per step: `certain` is `false`, and `columnsComplete` too. It does not count for an object that an artifact defines: a deployment restores its definition. The files do not say in which order the scripts run, so a change in another script than the `CREATE` is never applied.

**Changes in one script.** In one script the order of the statements is known. A top-level statement after a `CREATE TABLE` of the same script, for the same name and schema (the written one, else that of the last `SET SCHEMA`), changes the table that the index holds. The statements are read as those of the shared reader `table-changes.ts`, which the type rules use for the analyzed text too (`type-rules.md` §6.4):

| Statement | Effect on the table |
| :--- | :--- |
| `ALTER TABLE <t> ADD (<column>, ...)` | adds the columns at the end, read as the elements of §2.1; a `PRIMARY KEY` of a column becomes the key |
| `ALTER TABLE <t> ALTER (<column>, ...)` | replaces the type, `NOT NULL` and `HIDDEN` of each column; a key column stays in the key, and a `generated` one stays generated. `<column> ALTER <load unit>` changes nothing. A `COMMENT` replaces that of the column, and without one the column keeps its own; `<column> COMMENT <string>` changes the comment only. |
| `ALTER TABLE <t> DROP (<column>, ...)` | removes the columns |
| `ALTER TABLE <t> ADD [CONSTRAINT <n>] PRIMARY KEY [<index type>] (<column>, ...)` | the primary key, its columns `NOT NULL` |
| `ALTER TABLE <t> ADD [CONSTRAINT <n>] UNIQUE [<index type>] (<column>, ...)` | one more unique key (§2.9) |
| `ALTER TABLE <t> DROP PRIMARY KEY` | removes the primary key; its columns are no longer `NOT NULL`, since no guide says that they stay so |
| `RENAME COLUMN [<schema>.]<t>.<a> TO <b>` | renames the column, also in the keys and foreign keys; the name of the column is then `<b>` of this statement |
| `RENAME TABLE <t> TO [<schema>.]<u>` | the name of the table is `<u>` of this statement, its schema the written one or the one it had |
| `COMMENT ON` a table, view or column | sets or removes the comment (§2.17) |

A list may end with `ONLINE [PREFERRED]`. Anything else leaves the table uncertain (`changed`), as before:

- A statement that does not read in full: an item that is no column with a type, a reserved word as a name, a constraint in a column list, `PRIMARY KEY`, `UNIQUE` or `REFERENCES` in an `ALTER` list, `ADD PRIMARY KEY USING INDEX`.
- A statement that does not fit the table as it stands: a column added twice or that it has, a column that it does not have, a second primary key, `DROP PRIMARY KEY` without one, a table without a column list (`AS SELECT`, `LIKE`), every column dropped.
- A dropped column of a key or a foreign key, and a dropped or renamed column of a table with an association (`WITH ASSOCIATIONS`), whose condition the index does not rewrite.
- `ENABLE SCHEMA FLEXIBILITY` and `ALTER SCHEMA FLEXIBILITY`: an `INSERT`, `UPDATE`, `UPSERT` or `REPLACE` may then add columns to the table, as to one created `WITH SCHEMA FLEXIBILITY` (§2.1).
- A statement before the `CREATE`, one in another script, one with another schema, and a `RENAME TABLE` to a name that the script already keeps.

A key that the script cannot read (`ADD CONSTRAINT ... FOREIGN KEY`, `CHECK`, an unreadable `UNIQUE`) changes nothing, as before; so does an `ADD PRIMARY KEY` or `UNIQUE` in another script. The keys of the table are then not certain (`keyed`). A view of the same script created between the `CREATE` and a change, and that names the table, is uncertain: its `*` and its columns were read at its creation.

```sql
-- One script
CREATE COLUMN TABLE stock (id INTEGER, qty INTEGER, note NVARCHAR(10));
ALTER TABLE stock ADD (place NVARCHAR(20) NOT NULL);
ALTER TABLE stock ALTER (qty DECIMAL(9, 2));
ALTER TABLE stock DROP (note);
ALTER TABLE stock ADD PRIMARY KEY (id);
RENAME COLUMN stock.place TO shelf;
RENAME TABLE stock TO goods;     -- GOODS (ID INTEGER key, QTY DECIMAL(9, 2), SHELF NVARCHAR(20) NOT NULL), certain
ALTER TABLE goods PRELOAD ALL;   -- no change of columns or keys
```

### 2.11 Calculation Views

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Calculation Views (.hdbcalculationview)" § Example Artifact Code
> Source: SAP HANA Analytics Catalog (BIMC Views) Reference, "View BIMC_HIERARCHIES"
> Source: SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, "Query Shared Hierarchies", "Create Calculated Columns"
> Source: SAP HANA Analytics Catalog (BIMC Views) Reference, "SAP HANA SQL Syntax for Passing Parameters and Variables"
> Source: SAP HANA Cloud, SAP HANA Database Modeling Guide for SAP Business Application Studio, "Create Unions", "Create Restricted Columns", "Calculation Views Migrated from an XS Classic Repository"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SUM Function (Aggregate)", "MIN Function (Aggregate)", "MAX Function (Aggregate)", "AVG Function (Aggregate)", "COUNT Function (Aggregate)"
> Source: SAP-samples/hana-cloud-learning @ 5777313d3045 (GitHub): the restricted measures of its `.hdbcalculationview` files, whose type is stated

The XML is that of `artifacts/calculationview-schema.md` §2. The object is one `view`:

| Field | From |
| :--- | :--- |
| name `[XSA]` `[HDI]` `[CLOUD]` | `id` of `<Calculation:scenario>`, `<namespace>::<name>` as written: of a `.hdbcalculationview`, and of a `.calculationview` whose `id` has a `::` |
| name `[XSC]` | any other `.calculationview`: the repository creates `"_SYS_BIC"."<package>/<view>"`. `schema` is `_SYS_BIC`, `namespace` `null`, `name` the base name of the file (§2.5) |
| `columns` | the `id` of each child of `<attributes>`, `<calculatedAttributes>`, `<measures>`, `<baseMeasures>`, `<calculatedMeasures>` and `<restrictedMeasures>` of `<logicalModel>`, case-sensitive; then those of the shared dimensions (below) |
| `type` of a column | `datatype` with `length` and `scale`, of the element or its `<keyCalculation>`; without one, that of its sources (below). A `length` that is no number above 0 is left out, and one of a type that takes none (the modelers write `datatype="INTEGER" length="5"`). So is a `scale` that is no number or belongs to another type than `DECIMAL` |
| `inputParameters` | each `<variable parameter="true">` with an `id` in `<localVariables>`, the first of several with one `id`; the fields from `artifacts/calculationview-schema.md` §7.2, `type` as for a column |
| `relations` | a `view-source` per `<DataSource>`: `<columnObject>` with `schemaName` and `columnObjectName`, or `<resourceUri>`, where `/<package>/calculationviews/<view>` (also `attributeviews`, `analyticviews`) is a view of `_SYS_BIC` `[XSC]`. XML entities are decoded: `app::R&amp;D` names `app::R&D` (`artifacts/calculationview-schema.md` §8.3). Then one per shared dimension (below) |
| `nameStart`, `nameEnd` | the value of `id` |

- **In part:** `columnsComplete` is `false` when the output node is not found, or the data source that a view without nodes reads, when it is a `Calculation:StarJoinView` in a file without shared dimensions, when the columns of a shared dimension are not all known (below), and for a column with `hidden="true"`. Such a column is left out: the guides hide it in reporting tools and do not say whether a query may read it (see *Hidden columns*). Without `<logicalModel>` the object has no `columns`.
- **Hidden columns:** on 2.0 SPS 08 (HDI) a query may read one by its name, in the select list and in `WHERE`, and `SELECT *` leaves it out. `SYS.VIEW_COLUMNS` does not list it.
- **Variables are no input parameters:** a `<variable>` without `parameter="true"` is not in `inputParameters`. The engine does not know it, and a query filters its column in `WHERE` instead (`artifacts/calculationview-schema.md` §7.1).
- **Damaged XML:** a `<variable>` whose tag is not closed keeps what was read, and the variables after it are still found.
- **Not relied on:** the plug-in creates a set of objects from the file, and a view property can add columns (the node column of a shared hierarchy). The guides describe the modeler, not the columns of the created view. So `columnsRevisable` is `true`, `columnsOrdered` is `false` and every `certainType` is `''`: completion and hover show the list, and no diagnostic reports a column by it.

**Shared dimensions.** A star join also returns the columns of its dimension views, and its file lists only those that it renames (`artifacts/calculationview-schema.md` §12). The index adds them after the columns of the view, in the order of the dimensions:

| Point | Rule |
| :--- | :--- |
| The dimension view | `associatedObjectUri`, looked up as the object of a data source (below), synonyms included |
| Name | the `alias` of the column, else its name in the dimension view |
| `type` | that of the column in the dimension view |
| `nameStart`, `nameEnd` | none: the file does not have the name. Go to Definition goes to the view (§6.6) |
| A name that the view or an earlier dimension has | listed once. Its type is unknown when the columns do not have the same one |
| `<column>$local` that an `attributeRef` names | not listed: it is the modeler's copy of a join column, whose value the join column of the dimension gives |
| `hidden="true"` on the `attributeReference` | left out, and the list is in part, as for a hidden column of the view. The build plug-in of 2.0 SPS 08 accepts the mark, and a query may read the column by its name |
| A column that the dimension view hides itself | left out, and the list is in part. On 2.0 SPS 08 the star join does not have it, under its name or an `alias` (260) |
| A dimension that names no view, that the index does not hold, or that several files define with different columns | no columns, and the list is in part |
| A dimension whose own list is in part | the columns that are known, and the list is in part |
| Views that are dimensions of each other | the columns that their files declare, and the list is in part |

Each dimension is also a `view-source` of the star join, after those of its data sources. Its range is the `<logicalJoin>`, and `written` the `associatedObjectUri`.

- **A dependency, not a join:** the output of the star join already has the columns of the dimension, so no query joins the two (§6.8). The relation has no join type, cardinality or columns. The graph of the view shows them (`calculation-view-graph.md` §2.2).
- **Each view once:** a dimension that an earlier data source or dimension of the file names too gives no second relation, as in a SQL or CDS view: it would say the same again. The graph of the view shows every use. Two synonyms of one view are two names and give two relations, each through its synonym.
- **No relation:** a `<logicalJoin>` without a name, with a path that names no view, or outside `<sharedDimensions>` of the `<logicalModel>`.

The columns are worked out when the index is read (§3.8), so a change in a dimension view shows in every star join over it. As for the types, no name is announced for that.

**Types from the sources.** Most columns state no type. The column model (`artifacts/calculationview-schema.md` §9) gives what such a column reads, and the index follows it from the semantics node down until every path ends at a type:

| The path comes to | Type |
| :--- | :--- |
| a column that states a type, also in a node below (a calculated column, a constant column of a union) | the stated one; what the column reads does not matter |
| a column of a data source | that of the column in the object that the data source names |
| a null constant | none of its own: the other paths decide |
| a calculated column, a rank or a window function without a stated type, a constant with a value, a path without a source (`unknown`) | unknown |

- **Several paths**, as of a union column and of a join column that several inputs map, must all give the same type, else it is unknown. Letter case and spaces do not count: `decimal(15,2)` is `DECIMAL(15, 2)`. The type is shown as the first path writes it. An input of a union that does not map the column is a path without a source.
- **Restricted columns** have the type of their base column: they aggregate a part of its rows the same way.
- **Aggregation**, by `aggregationType` and `engineAggregation` of each column on the path, in any letter case:

| Aggregation | Type |
| :--- | :--- |
| none, `none`, `min`, `max` | that of the column below |
| `sum` | that of the column below when it is `INTEGER`, `BIGINT`, `DECIMAL`, `REAL` or `DOUBLE`, or a synonym of one, else unknown: SQL sums the smaller integers as `INTEGER` |
| any other: `count`, `avg`, `median`, `var`, `stddev` | unknown: the result has another type |

  A `sum` of `DECIMAL(p, s)` keeps its precision, as in the SQL Reference Guide for SAP HANA Platform. The one for SAP HANA Cloud widens it to 18, 28 or 38 digits, but the modeler of SAP HANA Cloud states the type of the source column for the restricted measures that it sums.
- **The object of a data source** is looked up as the source of a SQL view (§3.8, *Reference*): the matches of the file's workspace folder first, through synonyms, all with the same columns. It can be a table, a view, a table function or another calculation view, whose types are worked out first. A calculation view that reads itself through others takes the types that the files state.
- **System views:** a data source that names one with its schema (`SYS.M_TABLES`), or through a synonym (§3.3), gives the types of the catalog, as in a SQL view. A name without a schema is an object of the container, never a system view.
- **Unknown:** a data source or column that neither the index nor the catalog holds (the time tables of `_SYS_BI` are in neither), and what this section does not name. The type is `''` then.
- **When:** the types are worked out from the index as it is, so a change of a table changes the columns of every view over it. No name is announced for that (§4.4): no diagnostic reads the types.

### 2.12 Sequences

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE SEQUENCE Statement (Data Definition)" § Syntax, § Description
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Sequences (.hdbsequence)"

```ebnf
sequence ::= [ "CREATE" ] "SEQUENCE" name ... ;
```

The object has its name and `schema` alone. A Classic `.hdbsequence` `[XSC]` is named by its file (§2.5), and `schema` is its key `schema`. A query reads a sequence as `<sequence>.NEXTVAL` and `<sequence>.CURRVAL` (§6.9), never after `FROM`.

### 2.13 Data files `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Table Data (.hdbtabledata)" § source_data, § Simplified Key-Value Table Data (.properties and .tags)

The files that an `.hdbtabledata` file imports, for `tabledata-rules.md`. A file is a data file by its name, ending in `.csv`, `.properties` or `.tags` in any letter case, whatever language `files.associations` or another extension gives it. It gives no object; `FileSchemaContent.dataFile` holds:

| Field | Meaning |
| :--- | :--- |
| `firstLine` | The text up to the first `\r` or `\n`, without a leading byte order mark. Absent when the first 65,536 characters hold no line end and the file goes on, and for a file of more than 5 MiB. `''` for an empty file. |
| `multiKey` | `true` when a line of the file that starts with `#` holds `multi_key_separator` (the `!tabledata` header of a `.properties` file). Absent otherwise. |

A data file of more than 5 MiB, or a binary one, is still held, without `firstLine`: it exists. Open documents of data files count with their text, as other indexed documents.

`SchemaIndex.dataFiles()` lists them in file order as `{ file, root, path, firstLine?, multiKey? }`.

### 2.14 Relations of routines `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "INSERT Statement (Data Manipulation)", "UPDATE Statement (Data Manipulation)", "DELETE Statement (Data Manipulation)", "MERGE INTO Statement (Data Manipulation)", "UPSERT Statement (Data Manipulation)", "REPLACE Statement (Data Manipulation)", "TRUNCATE TABLE Statement (Data Manipulation)", "SELECT Statement (Data Manipulation)"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CALL", "EXEC", "EXECUTE IMMEDIATE", "User-Defined Libraries", "DECLARE EXIT HANDLER", "Autonomous Transaction"

A procedure, function or library, of its own file or of a script (§2.10), gives a relation for each object that it uses:

| `kind` | Target |
| :--- | :--- |
| `reads` | An object after `FROM` or `JOIN` of any query in the body, found as in § Objects that a SQL view reads: subqueries, `INSERT ... SELECT` and cursors too. The source after `USING` of a `MERGE`. |
| `writes` | The table that `INSERT INTO`, `UPDATE`, `DELETE`, `MERGE INTO`, `UPSERT`, `REPLACE` or `TRUNCATE TABLE` changes. An `UPDATE` may name its table by the alias of the `FROM` clause (`UPDATE o SET ... FROM orders AS o`): the target is that table. |
| `calls` | The procedure of a `CALL`, a function with its arguments (in an expression, or after `FROM`), and the library of `<library>:<member>(...)`, also through the alias of `USING <library> AS <alias>`. |
| `parameter-type` | The table type or table that the type of a parameter names, or the one after `RETURNS`: `<name>`, `TABLE LIKE <name>`. |
| `uses-sequence` | The sequence of `<sequence>.NEXTVAL` and `<sequence>.CURRVAL`. |

- The positions are those of `grammars/sql-sqlscript.md` §3.4.6 and §3.4.7, from the same reader of names as Find All References (`sql-intellisense.md` §8.10) and the Call Hierarchy (§14 there). The variables are not resolved: a `:` or the position tells them apart, and the index reads every routine of the workspace.
- **Body:** the statements from `BEGIN` to its `END`, and the declarations before `BEGIN`. A body in another language (`R`, `GRAPH`, `LLANG`) gives no relation, only its header does.
- **One per kind:** an object that the routine uses several times in the same way gives one relation, at the first place. One that it reads and writes gives both kinds. The relations are in the order of their places.
- **`written`** is the name as written. `start` and `end` enclose it; where an alias stands for the object they enclose the alias.
- **Function after `FROM`:** `FROM f(1)` gives `reads` and `calls`. Arguments that start with `PLACEHOLDER` belong to a view, which is only read. Without them the file does not tell a function from a view with parameters, so §3.4 decides.
- **Function in an expression:** a name before a `(` where an operand or a statement can start: after an operator, `(`, `,` or `;`, or after a word that takes an operand (`SELECT`, `WHEN`, `RETURN`). After any other word, and after an operand, the name is a word of the grammar (`GROUPING SETS (...)`, `TABLESAMPLE SYSTEM (10)`, `USING DEFAULT STORAGE (...)`). The arguments of `CONTAINS` after the second are search options (`FUZZY(0.8)`), not calls (SAP HANA Cloud, SAP HANA Database Search Developer Guide, "Search Queries with CONTAINS").
- **Library:** the relations of its members, with their parameters, are relations of the library. A call of a member of its own is none.

These give no relation:

- A table variable (`:lt`), the name of a `WITH` query where it is visible, a temporary table (`#name`), a parameter or a variable. A name after `FROM` without `:` is a database object, whatever a variable is named (`sql-intellisense.md` §8.3).
- A built-in function or procedure, the `SQLSCRIPT_*` libraries, types and views, a hint, an annotation (`@AnalyzerSuppress('...')`), and a spatial function or method (`ST_GeomFromText('...')`, `shape.ST_Area()`).
- The type of a variable, and the default value of a parameter.
- A table that a statement names without reading or changing its rows: `LOCK TABLE`, DDL.

**Columns.** A `reads` or `writes` has no columns: a name without a qualifier belongs to a table whose columns another file may define. §3.10 works them out from the file of the routine when a feature asks for them.

**Dynamic SQL.** The argument of `EXEC` and `EXECUTE IMMEDIATE` is a string literal, or literals joined by `||`: the text is known, and it is read as a part of the body, with offsets in the literal. Any other argument is built at run time (`sql-intellisense.md` §14.3): it gives no relation and sets `dynamicSql`.

```sql
PROCEDURE close_month (IN it_lines tt_lines, IN p_month INTEGER) AS   -- parameter-type tt_lines
BEGIN
  USING month_tools AS tools;
  lt_open = SELECT o.id, rate_of(o.currency) AS rate                  -- calls rate_of
              FROM orders AS o JOIN customers AS c ON c.id = o.customer_id   -- reads orders, customers
             WHERE o.month = :p_month;
  INSERT INTO closings (id, order_id)                                 -- writes closings
    SELECT closing_ids.NEXTVAL, id FROM :lt_open;                     -- uses-sequence closing_ids
  UPDATE orders SET closed = 1 WHERE month = :p_month;                -- writes orders
  CALL notify(:p_month);                                              -- calls notify
  tools:log(:p_month);                                                -- calls month_tools
  EXEC 'TRUNCATE TABLE open_items';                                   -- writes open_items
  EXEC 'DROP TABLE items_' || :p_month;                               -- dynamicSql
END
```

### 2.15 `.hdiconfig` files `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "SAP HANA Deployment Infrastructure in the Cloud"

The build plug-in configurations, for `hdi-config-rules.md`. A file is one by its name, `.hdiconfig` in any letter case, whatever language `files.associations` gives it. It gives no object; `FileSchemaContent.hdiConfig` holds `{ file, root, path, text? }`, without `text` for a file of more than 5 MiB or a binary one. Open documents count with their text, as other indexed documents.

`SchemaIndex.hdiConfigs()` gives those of the workspace folders by the key of their folder.

### 2.16 Attribute and Analytic Views `[XSC]`

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Create Attribute Views", "Using Analytic Views", "Migration Impact", "Runtime Authorization Check of Analytic Privileges"
> Source: SAP HANA Developer Guide, "Attribute Views", "Analytic Views"
> Source: SAP-archive/cloud-hana-shine-sp8 @ 1faebe9000f8, SAP-archive/cloud-hana-shine-opensap @ 4511e66d1e1d (GitHub): the columns that calculation views read from attribute and analytic views, and the join columns of both sides

The XML is that of `artifacts/xsc-modeled-views.md` §2. The object is one `view`, which a query reads like a calculation view, as `"_SYS_BIC"."<package>/<view>"`:

| Field | From |
| :--- | :--- |
| name | the repository creates `"_SYS_BIC"."<package>/<view>"`: `schema` is `_SYS_BIC`, `namespace` `null`, `name` the base name of the file (§2.5) |
| `columns` | the `id` of each child of `<attributes>` and `<calculatedAttributes>`, in an analytic view also of `<baseMeasures>`, `<calculatedMeasures>` and `<restrictedMeasures>`, in the order of the file; then those of the joined attribute views |
| `type` of a column | the stated one, as in §2.11; else that of the column that `<keyMapping>` or `<measureMapping>` names, by the table of the aggregations of §2.11. A restricted measure has the type of its `baseMeasure` |
| `inputParameters` | as in §2.11 |
| `relations` | a `view-source` per table of the data foundation, its range the `<table>`; then one per joined attribute view, its range the `<logicalJoin>`. An object that has one gives no second: a table with two aliases is one source |
| `nameStart`, `nameEnd` | the value of `id` |

- **Joined attribute views** (`<sharedDimensions>`) follow the table of the shared dimensions of §2.11: the `alias` or the name in the attribute view, the type of the column there, a list in part when the view is missing. A name that the analytic view has too is listed once.
- **Hidden columns** are left out. Consumers cannot use a hidden attribute or measure of an analytic view, so its list stays complete. The guides do not say so for an attribute view, whose list is then in part, as that of a calculation view.
- **A converted measure**, with a `<currencyConversion>` and no stated type, has an unknown type: the guides do not say that a conversion keeps the type.
- **In part:** also without `<attributes>`, and for a column without an `id`. A file without `<privateMeasureGroup>` has no `columns`. The guides do not describe the file of a derived attribute view (`artifacts/xsc-modeled-views.md` C8): its columns are those that it lists.
- **Not relied on:** `columnsRevisable` is `true`, `columnsOrdered` is `false` and every `certainType` is `''`, as in §2.11. An analytic view has a column `row.count` that its file does not name, and that SQL may read. No diagnostic reports a column by the list.
- **Not offered:** `"<package>/<view>/olap"`. The repository creates it only for an analytic view with conversions, calculated attributes, or calculated measures over attributes or input parameters. Which files have one is not certain from their XML alone, and no cited file reads one.
- **The root decides:** a file whose root is not that of its language gives no object.

### 2.17 Comments and descriptions `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement (Data Definition)" § `<column_definition>`, "CREATE VIEW Statement (Data Definition)" § Syntax, "ALTER TABLE Statement (Data Definition)" § `<alter_columns_clause>`, "COMMENT ON Statement (Data Definition)", "TABLES System View" § COMMENTS, "VIEW_COLUMNS System View" § COMMENTS
> Source: SAP HANA HDBTable Syntax Reference, "Table Configuration Syntax" § Table-Definition Configuration Schema, § Table Column Definition
> Source: SAP HANA Core Data Services (CDS) Reference, "Migrate an Entity from hdbtable to CDS (hdbdd)", "User-Defined CDS Annotations"
> Source: SAP-samples/hana-shine-xsa @ 0cfd539e629e (GitHub): the annotations `@Comment` and `@EndUserText.label` of its `.hdbcds` files

`comment` is the text that tells what a table, view or column holds. It is for the reader of a card (§6.4), and no diagnostic reads it.

| File | Table or view | Column |
| :--- | :--- | :--- |
| DDL table, migration, drop-create and virtual table | `COMMENT <string>` at depth 0 after the name and the element list | `COMMENT <string>` after the type |
| DDL view, projection view | `COMMENT <string>` after the name | none: the column list takes names only |
| `.hdbtable`, `.hdbstructure` in the Classic format `[XSC]` | `table.description` | `comment` of the item in `table.columns` |
| `.hdbdd`, `.hdbcds` | an annotation before the entity, view or structured type | an annotation before the element, or before the item of the projection list |
| calculation, attribute and analytic view | `defaultDescription` of `<descriptions>` below the root | the same below the column |
| `.sql` | as in the DDL files, and `COMMENT ON` (below) | the same |

- **Text:** `''` in a SQL or CDS string is one `'`. White space, line breaks and control characters, those that change the direction of text included, become one space each run. The text ends after 5,000 characters, the most that the catalog keeps (`COMMENTS` is an `NVARCHAR(5000)`).
- **No comment:** an empty text, and one that only repeats the name, in any letter case. The modelers fill in the name of the column as its description.
- **CDS annotations:** `@Comment` and `@Comments` with a string, else `@EndUserText.label` with a string or with a list of `{ language, text }`, whose first entry counts. CDS has no way to give a column a comment in the catalog, so these texts are in the file only. Source comments (`//`, `/* */`) are not read.
- **CDS columns that stand for others** (§3.6, §3.7): the column of a structured type or of a foreign key has the comment of the element it comes from, else that of the structure or association around it.
- **A view column** has the comment that its own file or a `COMMENT ON COLUMN` gives, never that of the column it reads: the two may mean different things, and the catalog keeps a comment for each.
- **Views without their columns:** the comments of the columns of a SQL or CDS view are in `columnComments`, by name, since the column list may come from a `*` (§3.8).

**`COMMENT ON`.** A top-level statement of an `.sql` script:

```ebnf
comment_on ::= "COMMENT" "ON" ( "TABLE" name | "VIEW" name | "COLUMN" [ schema "." ] object "." column ) "IS" ( string | "NULL" ) ;
```

- **In the script of the `CREATE`:** it sets the comment of the table or view that the script has created before, by the name and schema that the object has then (§2.10, *Changes in one script*). `NULL` removes the comment. A later `RENAME` keeps it.
- **For any other object:** the statement is in `FileSchemaContent.comments`. It gives a comment to the objects that the reference matches (§3.2), those of its workspace folder first, when their own file gives none. Of several such statements the first in file order counts. `NULL` does nothing here.
- The other kinds of object (`USER`, `ROLE`, ...) are not in the index, and a routine has no comment. A `COMMENT ON` makes no object uncertain.

---

## 3. Names

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Introduction to SQL" § Identifiers and case sensitivity

### 3.1 Normalization

A name part written without quotes is upper-cased; a quoted part is taken as written, with `""` unescaped. `orders`, `ORDERS` and `"ORDERS"` are one name; `"orders"` is another.

### 3.2 References

A reference is `[<schema> .] <name>` in the source (a third part, `<database> .`, is ignored). It matches an object when:

1. the reference's name, split at its last `::`, has the object's `name` after the `::` (compared exactly, after §3.1);
2. the namespaces agree:
   - the object has a `namespace`: it equals the reference's part before `::` (`''` when the reference has no `::`);
   - the object's `namespace` is `null` (§2.5): the reference has a `::`, and the dot-separated parts of its namespace equal the last folders of the object's `path` (`demo.sales::ORDERS` matches `.../demo/sales/ORDERS.hdbtable`, and `sales::ORDERS` too);
3. the schemas agree: the reference has no schema, or the object's `schema` equals it.

**Views of the repository** `[XSC]`: a calculation, attribute or analytic view with the schema `_SYS_BIC` (§2.11, §2.16) also matches `_SYS_BIC."<package>/<name>"`, the name in the catalog: the part before the first `/` is the package, compared with the folders as above. Its reference text is this form, with the schema.

**Scripts:** an object of a script matches only when no artifact does. A script may hold an older copy, a test or an example of a table whose artifact the workspace has.

A reference can match several objects (the same name in two folders of an HDI project, or two files for one object). Features use the first in file order, and the definition lists all.

**Package of a file:** to write the name of an object named by its file (completion, hover), the index takes the package from the namespaces that files of the same workspace folder declare for their own folder: a CDS `namespace`, a routine or synonym name with `::`. A declared namespace whose parts are the last folders of its file's folder fixes the root: the folders above them are not in the package. Without such a file, the package is the whole folder path. The first declaring file in file order wins. The setting `hanasql.repositoryRoot` comes before all of this (`connectivity/xsc-repository.md` §7). The names of new XS Classic files use the same rule (`artifacts/artifact-templates.md` §3.2).

### 3.3 Synonyms

A reference that matches a synonym resolves to the synonym's target when it is in the index: `target.object` as a name, `target.schema` as a schema (absent: no schema). A synonym with `database`, `logicalSchema` or `remote`, or a target the index does not hold, stays unresolved: features show the synonym itself and its target as written. A synonym often has the name of its target, as in a container that reads a table of another one, and several containers may have the same one. So a synonym is never its own target, nor is another one with the same target: they are left out where the target is looked up, whatever the order of the files. A chain stops after 4 synonyms or at a synonym seen before. A chain with an object that is not certain (§2.10) is not certain either.

A synonym that stays unresolved may name a system view: completion and hover (`sql-intellisense.md` §7.3), the columns of workspace views (§3.8) and the type model (`type-rules.md` §6.4) then read the view. Definition does not.

Where the columns of a qualifier are read (§6.2 `<qualifier>.`, §6.4 column hover, §6.6 column definition), a table function with `returnTableType` and no `columns` stands for that table type when the reference resolves (through synonyms as above): its columns, column cards and column definitions are the table type's.

### 3.4 Resolved relations

`SchemaIndex.relations()` gives every relation of the index in file order, as `{ relation, source, target, via, sourceColumns, targetColumns, uncertain }`:

- `source` is the object that declares the relation. For a `.hdbconstraint` it is the object that the table after `ON` resolves to; absent when the index does not hold it (`relation.source` keeps the name).
- `target` is the object that `relation.target` resolves to (§3.2), through the synonyms in `via` (§3.3). It is absent when the index does not hold the name: `relation.written` shows it as an external object. A synonym that stays unresolved is itself the target.
- **Candidates:** tables, views and synonyms; for `view-source` and `reads` also table functions. For `calls` procedures, functions, libraries and synonyms, for `parameter-type` table types, tables, views and synonyms, for `uses-sequence` sequences and synonyms. Of several matches, one of the relation's file comes first, then one of its workspace folder, then the first in file order: two copies of a project in one workspace keep their relations apart.
- `uncertain` is `true` when one of these steps leaves several matches for an end of a relation other than a `view-source`, they stand for different objects after synonyms, and these do not have the same columns (§3.8). The first one is still given.
- **A call that is none:** a `calls` whose name resolves to a table or view (§2.14, function after `FROM`) is left out; its `reads` stays.
- **System views:** a `target` stays absent for a view of the system catalog (`SYS.TABLES`, `DUMMY`), and `SchemaIndex.systemView(relation.target)` gives the view.
- A `view-source` of a CDS view that matches nothing is tried again without its last step, while it has one: `using` hides whether `c.Customer.orders` ends in an association.
- **Columns the file leaves out:** a `foreign-key` without `targetColumns` gets the target's primary key, in key order (`primaryKey`), when it has as many columns as `sourceColumns`. A `managed-association` without columns gets the target's key elements, and the columns `<association>.<element>` in the source. A key element, or a listed element, that is itself a managed association stands for the columns it generates, also through further associations; one that is a structure stands for its columns. The columns stay absent when the target or its key is not known, or when the associations form a cycle. A relation names the target that fits best, so it can have columns where §3.7, which gives only certain ones, has none.

`relations(kinds)` gives only those of the `kinds`.

`SchemaIndex.relationsOf(object)` gives the foreign keys and associations that the object declares or that lead to it. They are worked out once per state of the index.

### 3.5 Extended objects `[XSA]` `[HDI]`

> Source: SAP HANA Core Data Services (CDS) Reference, "CDS Extensions Artifacts", "The CDS Extension Descriptor Syntax" § Extending Elements in CDS Entities or Structured Types, § Extending SELECT Items in a CDS View

An extension in another file adds elements to an entity or a structured type, or items to a view, and the table, table type or view in the catalog has all of them. The files keep their own contents: the object lists the columns its file declares, and `SchemaIndex.hasAllColumns(object)` is `false` when `columnsComplete` is `false` or an extension of the index names the object (§2.4; the path is looked up as in § Names in CDS, then by §3.2). Completion, hover (§6.2, §6.4) and the type model (`type-rules.md` §6.4) ask it instead of reading `columnsComplete`. When a reference matches several objects, the extension applies to all of them. An extended structured type also leaves the list of every object that uses it without columns (§3.6); an element that such an object takes from it with `type of` keeps its type.

### 3.6 User-defined CDS types `[XSC]` `[XSA]` `[HDI]`

> Source: SAP HANA Core Data Services (CDS) Reference, "CDS User-Defined Data Types", "CDS Structured Type Definition" § Nested Structured Types, § Generated Table Types, "CDS Structured Types" § type, § type of, "CDS Contexts" § Name Resolution Rules, "External Artifacts in CDS", "CDS Entity Syntax Options" § Key Definition, and the XS Advanced versions of these topics
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "System Limitations"

A type may be in another file, so a file gives its elements with a `typeRef` (§2.4), and the index works out their columns when an object is read from it: `objects`, `objectsOf`, `lookup`, `resolve` and `relations` give objects whose columns are those of the catalog.

| The type of element `e` | Columns |
| :--- | :--- |
| a derived type (`type StateType : String(1);`), also through further types | `e`, with the `sqlType` of the type |
| a structured type | one column `e.<column>` per column of the type, at the place of `e`, also through further structures; none when the type has no elements |
| `type of <element>` | those of the element it names: an element of a type or entity, a step into a structure (`type of Order.address.zip`), or an inline structure as a whole |

- **Fields of a nested column:** `type` is the type as the structured type writes it, `sqlType` the type it is created as. `key` is that of `e`; `notNull` is set when `e` or the nested element has it. `nameStart` and `nameEnd` are those of `e`: the definition of `"address.zip"` opens the element `address` of the entity.
- **Lookup:** `typeRef.name` is compared with `<namespace>::<name>` of the types, with `of` also of the CDS entities, by the longest part of the path that has a definition; the steps after it name the element. The schema does not count. Of several definitions, those of the file that writes the reference come first, then those of its workspace folder, then all. Those that are left must give the same columns.
- **Unknown:** the element stays one entry without `sqlType`, as §2.4 gives it, when no definition or element is found, when the definitions differ, when the type leads to a cycle of types, and when an object would have more than 64,000 columns, the most that SAP HANA allows in a table.
- **In part:** `columnsComplete` is `false` when a structured type that is used misses columns, or an extension adds some to it (§3.5).
- `type of` names the type of an element: `key`, `not null` and a default of that element do not carry over.

### 3.7 Foreign keys of managed associations `[XSC]` `[XSA]` `[HDI]`

> Source: SAP HANA Core Data Services (CDS) Reference, "CDS Associations" § Foreign Keys in Associations, "CDS Association Syntax Options" § Association Keys, "CDS Entity Syntax Options" § Key Definition, "Entity Element Modifiers" § key, "CDS Catalog Reader API for HDI" § CDS_ASSOCIATIONS, and the XS Advanced versions of these topics

A managed association stores elements of its target in the source table. The target may be in another file, so the index works out the columns as in §3.6, in place of the entry with `association` (§2.4):

| Association `a` | Columns |
| :--- | :--- |
| `Association to T` | `a.<column>` per key column of `T` |
| `Association to T { e, f as g }` | `a.e` and `a.g` |

- **Elements that stand for several columns:** a key or listed element of a structured type gives `a.<element>.<column>` per column of the type. One that is itself a managed association gives the columns of that foreign key, `a.<association>.<element>`. A path may step into either: `{ street.name as s }`, `{ toCountry.code as c }`. An alias takes the place of the whole path: `{ street as s }` gives `a.s.name`.
- **A path without an alias:** `{ street.name }` is the column `a.name` on 2.0 SPS 08, and `{ toCountry.code }` is `a.code`, in XS Classic and in HDI. Two paths with the same last step are rejected (1310025). The guides ask for an alias there and do not say what the column is called, so the index leaves the list in part.
- **A path without an alias** (`{ street.name }`): the column is not certain, so it is left out and the list is in part. The guides do not give its name. They ask for an alias when two paths end in the same step, which fits `a.name` and not the `a.street.name` of §2.8.
- **Fields:** `type` and `sqlType` are those of the target's element. `key` is that of `a`, and `notNull` is set only with it: the modifiers of the target's element do not carry over. `nameStart` and `nameEnd` are those of `a`.
- **Target:** a CDS entity, looked up like a type (§3.6): the file of the association, its workspace folder, then all; several entities of the name must give the same columns. Only an entity can be the target of an association, so any other object of the name does not count.
- **In part:** `columnsComplete` is `false`, and `a` gives no column, when the target is not known or not certain, when it has no key and the association lists no elements, and when the key leads to a cycle of associations. Also when a listed element is not found; the other listed elements keep their columns. Without a list, an extension of the target (§3.5) leaves the list in part too, since it may add a key element.
- **Order:** the guides do not give the place of the columns in a table or table type. An entity has no certain order anyway (§2.4); a table type with such a column has `columnsOrdered` `false`.
- **Origin:** each step of a generated column is the name of an element, unless an alias gives it: the steps of `customer.id` are the association `customer` and `id` of its target, those of `customer.region.code` are `customer`, `region` of its target and `code` of the entity that `region` leads to. The steps of a structured type are its elements in the same way. The rename of an element follows them (`sql-intellisense.md` §8.10, columns that CDS generates). Several definitions of one name give a step several origins.
- `type of <entity>.<association>.<element>` is the type of that column. `type of <entity>.<association>` stays unknown: the guides do not describe it. On 2.0 SPS 08 an element `x` of this type has the columns of the foreign key, as an association `x` to the same target would: `x.id`. This holds in XS Classic and in HDI, also through a `type`.

### 3.8 Columns of views `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § `<select_list>`, § `<with_clause>`, § `<from_clause>`, § `<for_json_clause>`; "CREATE TABLE Statement (Data Definition)" § HIDDEN; "CREATE VIEW Statement (Data Definition)" § `<column_list>`
> Source: SAP HANA Core Data Services (CDS) Reference, "CDS View Syntax Options in XS Advanced" § Type Definition, § UNION, § JOIN, § Associations, Filters, and Prefixes

The objects that a view reads may be in other files, so the index works out the columns of a view from its `query` (§2.1) when an object is read from it, after §3.6 and §3.7:

| Select item | Columns |
| :--- | :--- |
| `c`, `t.c`, also with an alias | one column with the type of the column `c` that the query reads |
| `*` | the columns of every source, in the order of the `FROM` clause, without the `hidden` ones of a table |
| `t.*` | the columns of the source `t`, likewise |
| an expression with a name (`price * 2 AS twice`) | one column with the type of the expression (`type-rules.md` §8) |

- **Source of a name:** `t.c` reads the source whose alias, or name without an alias, is `t`. A bare `c` reads the one source that has a column `c`: SAP HANA rejects an ambiguous name, so a source whose columns are not known does not have it. Two sources with a column `c`, or none, leave the type unknown.
- **Sources:** tables, views, table functions (§3.3) and synonyms of the index, `WITH` queries, and derived tables, the last two read by the same rules. A `WITH` name hides an object of the same name, from the query after it on. A column list (`WITH q (a, b) AS`, `AS d (a, b)`, `VIEW v (a, b) AS`) names the columns by position. Not known: table variables, built-in table functions, the target of an association (`t:a`, `E.a`), a case join, and a query with `FOR JSON` or `FOR XML`.
- **System views:** a source that the index does not hold is the system view that it names, by the rules of `sql-intellisense.md` §7.3: with a schema, through a synonym (§3.3), or as a bare name. The columns and types are those of §7.3 there, for the target platform set. They are known in full for completion, hover and the outline. The diagnostics rely on less (`type-rules.md` §6.4), so each such column keeps a second type, `certainType`, and a view with a `*` over a system view has `columnsRevisable`. A column that a query takes from a system view in one branch of a set operation has a `certainType` only when every branch agrees on it.
- **Reference:** the matches of §3.2 are taken as in §3.6: those of the view's file come first, then those of its workspace folder, then all. Those that are left, after synonyms, must give the same columns. A type with a `certainType` of `''` may differ, since no diagnostic reads it: it is unknown then.
- **Expressions:** the typer of `type-rules.md` §8 reads the text of the item, and its columns have the types of this section. So do table variables (`type-rules.md` §6.5), derived tables and `WITH` queries. `NULL AS c` is a `VARCHAR(1)`. The type is unknown for a subquery, a function of the workspace, a name of which the type is not known, and a text of more than 2,000 characters, which the index does not keep.
- **Platforms:** these types are those of 2.0 SPS 08 (`type-rules.md` §6.3). They follow `hanasql.targetPlatforms` like the system views do, and a change of the setting gives the columns anew. With SAP HANA Cloud as the only target platform, an expression has no type here.
- **Limit:** the columns of a query with more than 64,000 are not known (§3.6).
- **Set operators:** the first query names the columns. A type is kept when every query has the same SQL type at the position, else it is unknown. When every query reads the same column of an object at the position, the column shows that one: hover and Go to Definition give it (§6.4, §6.6).
- **In part:** `columnsComplete` stays `false` when a source of a `*` is not known or misses columns (`knowsEveryColumn`, §3.5, §3.6); the columns that are known are in the list. A type by position needs a list that is known up to that position and has a certain order (`columnsOrdered`).
- **Fields:** in a SQL view `type` is the SQL type, also of a column of a CDS entity. In a CDS view `type` is the type as the source writes it and `sqlType` the SQL type. `key` and `notNull` are not set. A CDS item whose path leads to no known column has no `sqlType`, since it may be a structure or an association; any other item is one column.
- **Cycles:** a view that reads itself through others reads the columns that their files declare.

### 3.9 Keys of a table

`SchemaIndex.uniqueKeys(table)` gives the column lists that tell the rows of a table apart: the primary key, then the `uniqueKeys` of the table (§2.9), then the unique indexes of `.hdbindex` files that name it. The primary key is `primaryKey`, else the columns with `key`; a key element of a CDS entity that is an association or a structure stands for its columns, as in §3.4. `SchemaIndex.primaryKeyOf(table)` gives the primary key alone, under the same conditions.

The `uniqueKeys` of a CDS entity are paths of elements, each of which stands for its columns in the list that the index gives (§3.6, §3.7): the column of the name, else every column `<path>.<...>`. The index is no key when a path has no column, as a `virtual` element or a name that is not found.

Neither the primary key nor a unique index is a key when one of its elements is a structure or an association that is known in part (§3.6, §3.7), as a structured type that an extension adds elements to: with a column missing, the list would promise one row where the table may have more. The other elements of the entity do not count, nor does an extension of the entity itself: the guides describe no key elements in one. An element of an unknown type keeps its own name (§3.6): a query can compare it only when it is one column.

Of several tables that an `.hdbindex` may name, those of its file's workspace folder come first (§3.4).

**Certain keys.** `uniqueKeys` may miss a key, which only makes a rule that looks for one silent. A rule that reports a missing key (`type-rules.md` §23) reads `SchemaIndex.certainKeys(table)`: the columns, the primary key and all keys, or `undefined` when a key may be missing:

- the index is not complete (§4.1): a file that it does not hold may be an `.hdbindex`;
- not every column of the table is known, or a key of a CDS entity is not known in full;
- the table is one of a script, and a script adds a key that it does not hold (`keyed`, §2.10);
- it is a virtual table.

### 3.10 Columns that a routine uses `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "INSERT Statement (Data Manipulation)", "UPDATE Statement (Data Manipulation)", "DELETE Statement (Data Manipulation)", "MERGE INTO Statement (Data Manipulation)", "UPSERT Statement (Data Manipulation)", "REPLACE Statement (Data Manipulation)", "SELECT Statement (Data Manipulation)"

`routineColumns(text, start, end, index)` (`routine-columns.ts`) gives the columns that the routine between two offsets of a text reads and writes in the objects of its `reads` and `writes` relations (§2.14). The result is by the name that the routine gives the object: `referenceKey(relation.target)`. For each, `reads` and `writes` have:

| Field | Value |
| :--- | :--- |
| `names` | The columns, normalized, in the order of their first places. With `every`, those of the object that the index knows, and the ones named elsewhere. |
| `every` | `true` when the routine uses every column without naming it. |
| `unsure` | `true` when the routine has a name that may be a column of the object, too: `names` may miss it. |

**Which table a name belongs to** is decided as for completion and hover (§6.3): `columnPlaceAt`, `visibleSources`, `qualifiedSource` and `unqualifiedColumn` of `column-scope.ts`. The columns of the tables are those of the index (§3.8), through synonyms, and of the system catalog.

| Place | Use |
| :--- | :--- |
| The select list, `WHERE`, `ON`, `GROUP BY`, `HAVING`, `ORDER BY` of a query, also in a subquery, a cursor, a derived table and a `WITH` query | `reads` |
| `*` and `<qualifier>.*` in a select list | `reads`, with `every`, for each table that it stands for. Not in `EXISTS (SELECT * ...)`, which asks for rows alone. |
| The column list of `INSERT INTO`, `UPSERT`, `REPLACE` and of the `INSERT` of a `MERGE INTO`; the left side of `SET` in `UPDATE` and `MERGE INTO` | `writes` |
| `INSERT INTO`, `UPSERT`, `REPLACE` and the `INSERT` of a `MERGE INTO` without a column list | `writes`, with `every` |
| `DELETE`, `TRUNCATE TABLE`, `WHEN MATCHED THEN DELETE` | no column: they remove rows |
| `WHERE`, `ON`, `WHEN` and the right side of `SET` in a statement that changes a table | `reads`, of the changed table too. Such a statement gives no `reads` relation to that table (§2.14), so its columns stand with the `writes` one. |

- **Direct uses only:** a column counts for the table that the name reads from. A name that reads a table variable, a `WITH` query or a derived table counts for none: the query behind it has its own names.
- **Known SQL:** the string literals of `EXEC` and `EXECUTE IMMEDIATE` are read as a part of the body (§2.14). SQL built at run time is not read, and the routine has `dynamicSql`.
- **`unsure`:** a name is certain to be a column by its position (`grammars/sql-sqlscript.md` §3.4.7), but no single table has it. It sets `unsure` on every table in reach that may have it: one that has the column where several do, and one whose columns are not all known. A table with known columns and without the name is not concerned. Where the position leaves open whether the name is a variable, and no table has it, it sets nothing.
- **A column of an outer query** found behind a subquery's table with unknown columns counts for the outer table, and sets `unsure` on the other one.
- **`DUMMY`** has the one column `DUMMY`, whatever the catalog lists.

```sql
PROCEDURE close_orders (IN p_month INTEGER) AS
BEGIN
  SELECT o.id, name FROM orders AS o JOIN customers ON customers.id = o.customer_id;
    -- orders: reads ID, CUSTOMER_ID; customers: reads NAME, ID
  UPDATE orders SET closed = 1 WHERE month = :p_month;   -- orders: writes CLOSED, reads MONTH
  INSERT INTO archive SELECT * FROM orders;              -- archive: writes every column; orders: reads every column
  DELETE FROM archive WHERE year < 2020;                 -- archive: reads YEAR
END
```

**When:** the index keeps no text, and the columns of one routine need the whole index, so they are not a part of it. The caller reads the file when it shows them. Measured on an AMD Ryzen 7 7840HS, in a generated workspace of 2,000 tables and 2,000 routines with 15 statements each: 1.2 milliseconds a routine, 2.4 seconds for all of them, beside 0.17 seconds for the whole graph of a diagram. A routine of 3,000 statements (316 KB) takes 0.2 seconds, a query with 1,000 items 0.7 seconds. `StatementReads` (`column-scope.ts`) keeps what it read of a statement, so that the names of a wide query do not read it again each time.

---

## 4. Building the Index

### 4.1 Discovery

- **Files:** every workspace folder, walked as `workspace-analysis.md` §2.1, with its exclusions (§2.3: `files.exclude`, `search.exclude`, `hanasql.analyze.workspace.exclude`) and the language mapping of §2.2 with `files.associations`. Only the languages of §2 are read.
- **Limits:** at most 20000 files over all folders; a larger file than 5 MiB, or a binary one, is skipped (`workspace-analysis.md` §2.4). No message: the index is silent.
- **When:** at activation, when `hanasql.sql.workspaceIndex` becomes `true`, when workspace folders change, when `files.associations`, `files.exclude`, `search.exclude` or `hanasql.analyze.workspace.exclude` change, and on `SAP HANA: Rebuild Workspace Index` (`hanasql.rebuildWorkspaceIndex`). A new build cancels the running one and replaces the whole index when it ends. Until then the previous index serves the features. An open document without unsaved changes whose file is gone is left out.
- **Pace:** up to 16 files are read from disk at once, in discovery order, ahead of the one being indexed: a read can take milliseconds whatever the size of the file (about 6 ms on Windows), and one read at a time made the build wait for each. Their objects are taken one file after another, in discovery order, and the build yields to the event loop after each file, so the index and the file limit are those of one read at a time. A folder created on disk and the walks of §4.2 (Missed changes) read their files the same way.
- **Watcher:** a build creates the watcher of §4.2 when none exists, before it walks the folders. A file that arrives after the walk is left to the watcher, which may miss it in its first seconds: the walks of §4.2 (Missed changes) find it.
- **Complete:** an index whose build ended without reaching the file limit is complete (`SchemaIndex.complete`). Updates keep it so. The index before the first build ends is not, nor one whose build reached the limit: a rule that reports what the workspace lacks (`tabledata-rules.md` `HANA-LINT-502`, `hdi-config-rules.md` `HANA-LINT-601`) reads only a complete index. When the index becomes complete or stops being so, the name `*` is announced (§4.4).

### 4.2 Updates

| Event | Effect |
| :--- | :--- |
| An indexed file is created or changed on disk, and is not open | Read again 300 ms after its last event. |
| A folder is created on disk (made, moved or renamed into the workspace) | 300 ms after its last event, the folder is walked as §4.1 and its indexed files that are not open are read; of the open ones, those that the index does not hold. A folder that arrives whole may report no event for the files in it: a renamed folder reports only itself, and on Linux the files written right after the folder is made can precede the folder's watch. |
| An indexed file is deleted | Its objects are removed. A deleted folder removes the objects of every file below it. A change of an open document that still waits for its 300 ms is dropped: the document may stay open after its file. The next change of its text indexes it again. The event may arrive when the file is already back, as after a rename there and back: a file that the folder lists by exactly this name is read again instead, and a folder is walked again. |
| A file that is open is deleted on disk and then created again (another branch is checked out and back), by itself or with its folder | The text of the open document is indexed again. Without unsaved changes it counts only while the folder lists the file: the event of a file made or changed may come when it is gone again, and VS Code keeps a document for a while after its tab closes. When the folder does not list the file at such an event, its objects are removed: no other event may follow, since VS Code reports nothing for a folder that is made and moved away within a moment, only the files made in it. |
| A file or folder is renamed in VS Code | The objects below the old name are removed and the files below the new one read at once, before the watcher reports them: the next rename may follow right away, and waits for the reads. |
| A file or folder is deleted in VS Code | As a deleted file or folder above, at once, and the next rename waits for it too: a change that still waits for its 300 ms would bring the deleted file back when a rename reads the open documents. |
| A document of an indexed language opens or changes | Its text replaces the objects of its URI 300 ms after the last change, read through the per-document cache (§5). Documents outside the workspace folders and untitled documents are indexed while they are open. Copies of a file are not indexed (below). |
| Such a document closes | A file of the workspace is read again from disk, also one that was created or renamed while it was open; any other document's objects are removed. |
| `hanasql.sql.workspaceIndex` becomes `false` | The index is emptied and the watcher stops. |

**Copies of a file.** VS Code also opens documents that only show a file again, with its path and therefore its language: the sides of a diff (`git:`), the files of the Refactor Preview with their edits applied, the code of a chat answer. An object in such a copy would be a second one of its name. VS Code may keep the copies of a Refactor Preview until it restarts, after the preview is gone. So a document counts only when its URI has the scheme `file`, `untitled` or `vscode-notebook-cell`, or that of a workspace folder.

**Deleted folders.** Windows reports a deleted folder as one path, Linux may report every file and folder in it, thousands of them. So the time for a deleted path depends on what lies below it and not on how many files the workspace has: the index, the changes that wait, the results of Analyze Workspace and the watchers of new folders keep their files by folder (`PathMap`).

The watcher exists while the index is on, and ignores events for paths that discovery excludes, and for files that discovery maps to no indexed language.

**Missed changes.** VS Code may report the changes of a new watcher only some time after the watcher is created, and a change before then has no event. So 2, 5 and 10 seconds after the watcher is created, the folders are walked again as §4.1, and every file that is not open is read again when it is one that the index has not read, one changed since 2 seconds before the watcher was created (by its modification time: the margin allows for coarse or skewed clocks), or, in a folder walked without reaching the file limit, one that the index read and that is gone. A walk that falls due while a build runs is made when the build ends. A change after the last walk has its event, apart from those below.

**New folders on Linux.** When nested folders are created in one go, as by `mkdir -p`, a checkout or an unpacked archive, VS Code on Linux reports the top one and stays blind below it until it restarts: no later change there has an event. Windows reports them. So on Linux the extension watches such folders itself, for files on disk:

- **Which:** every folder that VS Code reports as created, and every folder below it, now and later. Folders that discovery excludes (§4.1) or that `files.watcherExclude` names are left out with everything below them, and so are links to folders. A folder below an excluded one can be reported by itself, as when a package is installed into a `node_modules` that is there already: the folders above it count too.
- **Order:** the watchers start first. Then the folder counts as created once more and is walked as in the table above, so no change falls between the walk and the watchers.
- **Events:** those of 50 ms are read together from the disk. A name that is gone counts as deleted, a new or replaced file as created and changed, a new folder is watched as well. The index, the results of Analyze Workspace (`workspace-analysis.md` §4) and the platform markers (`sql-intellisense.md` §11.3) get them like the events of VS Code. A change that VS Code reports too has the same effect as one event, since each user waits 300 ms for more.
- **Limit:** 2,000 folders, or fewer when the system allows no more watchers. Folders beyond it are not watched, and one line in the `SAP HANA SQL` output channel names Rebuild Workspace Index. Linux also drops events when more than 16,384 wait (its default), which takes about 8,000 new files at once while the extension is busy. The watcher of VS Code has the same limit, and Rebuild Workspace Index helps there too.
- **End:** a watcher ends when its folder is deleted, moved away or leaves the workspace, and with the extension.

What these updates change in the index is announced as §4.4 (Changes together).

### 4.4 Diagnostics

The SQLScript rules that read the procedure a `CALL` calls (`HANA-LINT-401` – `403`, `407`, `410`, `HANA-LINT-004`, `007`, `008`; `type-rules.md` §11.2), and the type model with the rules built on it (`HANA-LINT-407`, `408`, `410`, `411`): table types, `TABLE LIKE`, `ROW LIKE`, `LIKE <table>.<column>`, scalar functions and the columns of a query (`type-rules.md` §6.4, §8.2, §8.4), view columns included (§3.8), `HANA-LINT-414`, which compares the columns of a returned query with the declared table type (`type-rules.md` §15), `HANA-LINT-415`, which compares the column names of a query with the columns of the tables it reads (`type-rules.md` §16), `HANA-LINT-416`, which compares the arguments of a call of a user-defined function with the parameters of the function (`type-rules.md` §17), `HANA-LINT-413`, which compares a table type name that the index does not hold with the names it holds (`type-rules.md` §14), and the row order rules that read a sorted view, table function or called procedure output of another file (`performance-rules.md` `HANA-LINT-009` ordered sources, `HANA-PERF-020` trigger 5; §2.7), and the cross product rule, which reads the columns and keys of tables (`performance-rules.md` `HANA-PERF-023`; §3.9), the rules that read which table a column of a join belongs to and its type (`HANA-PERF-024` – `HANA-PERF-027` there), `HANA-PERF-013`, which leaves out the conversions of LOB columns, and `HANA-LINT-422`, which compares a foreign key with the keys of the referenced table (`type-rules.md` §23; §3.9), and the table data checks (`tabledata-rules.md`), and the column checks of OData services (`odata-rules.md`), and the check of the columns that a calculation view reads from its data sources (`HANA-LINT-108`, `artifacts/calculationview-schema.md` §5.1), and the check of a file's suffix against its `.hdiconfig` (`hdi-config-rules.md` `HANA-LINT-601`), and the checks of objects defined twice and of added columns (§4.5), take the index as an optional input of the analyzer (`AnalyzerOptions.schemaIndex`, with `schemaIndexFile`, the key of the analyzed document, whose own objects the rules skip). Without it they read the file alone: the command line and the tests stay usable without VS Code.

| Event | Effect |
| :--- | :--- |
| An open document of a SQLScript language, a `.hdbview`, a table or constraint file with a foreign key (`type-rules.md` §23.2), a `.hdbtabledata` (`tabledata-rules.md`), an `.xsodata` (`odata-rules.md`) or a calculation view (`artifacts/calculationview-schema.md` §5.1), a file that defines an object (§4.5), or a file with a suffix of `hdi-config-rules.md` §2.3, is analyzed | The analysis reads the current index while `hanasql.sql.workspaceIndex` is `true`. |
| Workspace analysis analyzes a closed file (`workspace-analysis.md` §3) | The same, with the file's URI as `schemaIndexFile`. Analyze Workspace first waits for a running build to end. |
| The index changes: a file read again, a file or folder deleted, an open document's objects replaced, a build ending, the index emptied | The names whose signature changed are announced: a procedure or function whose kind, namespace, schema, parameters (name, mode, type, default, `order`, read in full), return type (`returns`), returned columns or table type, or `order` differ; a library whose members differ, with the names of those members; a table, view or table type whose kind, namespace, schema, columns (names, types, SQL types, `hidden` and `generated`, read in full) or `order` differ, or that an extension starts or stops adding columns to (§3.5), or that moves between a CDS and a SQL file; a table type whose `searchKey` differs; a table whose key columns, `NOT NULL` columns or unique keys differ, and the table of an `.hdbindex` whose unique index differs (§2.9); a table that a script starts or stops adding such a key to (`keyed`, §2.10); a CDS type whose definition differs, by the same fields, or that an extension starts or stops adding columns to; the other CDS objects whose columns differ with that change, through types or foreign keys at any depth (§3.6, §3.7); a view whose query differs, and every view that reads one of these names, at any depth (§3.8); a synonym, or a configuration of a synonym or projection view, whose target differs; a sequence that appears or disappears, or whose namespace or schema differs; an object of a script that becomes certain or uncertain, and a name that a script starts or stops changing (§2.10); and the synonyms, also through a chain, that lead to one of these names; a data file that appears or goes, or whose `firstLine` or `multiKey` differs, by the last part of its path (§2.13); a `.hdiconfig` that appears or goes, or whose text differs, by the name `.hdiconfig` (§2.15). Offsets, `NOT NULL`, comments (§2.17), relations (§2.8, §2.14), `dynamicSql` and the types and columns that a calculation view takes from its sources and shared dimensions (§2.11) do not count: no diagnostic reads them, and an edit that moves a declaration is no change. |
| Names are announced | Every open document of a SQLScript language, every `.hdbview`, every table or constraint file with a foreign key, every `.hdbtabledata` (the names of `tabledata-rules.md` §5), every `.xsodata` (those of `odata-rules.md` §4) and every calculation view (those of its data sources), that names one of them, and every one with a suffix of `hdi-config-rules.md` §2.3 for the names `.hdiconfig` and `*`, and every one with the word `REFERENCES` for the name `*`, and every file of §2 for the names of the objects that it defines (§4.5), (for a Classic view, in the SQL of its `query`) is analyzed again, 200 ms later as after typing: a name of its text, after the last `::`, else after the first `/`, and normalized (§3.1), or either part of a library member call (`lib:member`); or a name of its text that is close to one of them by the rule of `type-rules.md` §14.3, the same letters in another case included, since an object of a close name may give, change or take away a `HANA-LINT-413` suggestion. Every workspace result of a closed file that names one, or a close one, is analyzed again from disk, in the background (`workspace-analysis.md` §4). A name the text uses for something else (a variable, a column) only costs one more analysis. |

**Changes together.** The changes of files that arrive close together, as when a checkout writes many files, are announced together: 50 ms after the last of them, and at most 500 ms after the first (`SignatureChanges`). Each change is in the index at once, so the features read it before it is announced. The announcement holds the names that any of the changes changed, and the names that depend on them (`dependentsOf`) in the index after the last change, with the CDS types of the index before the first. After more than one change, every CDS object that uses a changed name counts, also one whose columns are the same in the end: a file analyzed between two of the changes may have read other columns. Working out the dependents reads every object of the index, so one announcement for each file would make a burst of n files cost n times the whole index. A build that ends first announces the changes that wait, then its own.

### 4.3 Settings

| Setting | Type | Default | Meaning |
| :--- | :--- | :--- | :--- |
| `hanasql.sql.workspaceIndex` | `Boolean` | `true` | Build the workspace schema index and use it in completion, hover, signature help, definition, references and rename (`sql-intellisense.md` §8.10), document symbols, and the `CALL` checks and the types of other files in the diagnostics of open documents and of workspace analysis (§4.4). |

`hanasql.sql.enableIntelliSense` `false` turns the features off but keeps the index and its use in diagnostics.

### 4.5 Objects defined twice

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SQL Error Codes"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topic
> Source: SAP HANA Text Analysis Developer Guide, "Managing Custom Text Analysis Configurations with XS Advanced", "Managing Custom Text Analysis Configurations with Stored Procedures"
> Source: SAP HANA Cloud, SAP HANA Database Developer Guide for Cloud Foundry Multitarget Applications (SAP Business App Studio), "Configuring the HDI Deployer", "Reusable Database Modules in Multitarget Applications"
> Source: SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "Zero-Downtime Maintenance with Multi-Target Applications"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "ALTER TABLE Statement (Data Definition)" § `<column_clauses>`

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| 288, 322, 324, 329, 330, 396, 651, 671: the name of a new table, view, sequence, function or procedure, synonym, user-defined type, object or library is in use. 308: so is the name of a new column | "SQL Error Codes" |
| No two artifacts of an HDI container, or of a schema, have one name, also when their suffixes differ | "Managing Custom Text Analysis Configurations ...", both topics |
| One deployer fills a container, from the folders `src/`, `cfg/` and `lib/` of its database module | "Configuring the HDI Deployer" |
| For zero-downtime maintenance, `data/` and `access/` below `src/` and `cfg/` go to two schemas | "Zero-Downtime Maintenance with Multi-Target Applications" |

| Rule ID | Severity | Default | Platforms | QuickFix | Trigger |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `HANA-LINT-801` | `Error`, `Warning` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | An object of a design-time file whose name an object of another file of the same place has (`Error`). A `CREATE` in a script of a name that the script has created already (`Warning`). |
| `HANA-LINT-802` | `Warning` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | `ALTER TABLE ... ADD (<column>)` in a script, of a column that the table has. |

Both have the category `lint` and run with `hanasql.analyze.syntax`. `HANA-LINT-801` has no QuickFix: only the author knows which definition stays.

**Two files.** Two objects are one name twice when they have the same `name`, `namespace` and `schema` (§1.1), whatever their kinds, in files of one place. No kind may share a name with another one. The place of a file:

| File | Place |
| :--- | :--- |
| A suffix with a build plug-in (`hdi-config-rules.md` §2.3), below a `.hdiconfig` `[XSA]` `[HDI]` `[CLOUD]` | The container that its module fills: the folder above the topmost `src`, `cfg` or `lib` folder with a `.hdiconfig`, at or above the file; without such a folder, the folder of the topmost `.hdiconfig`. |
| Any other file of a workspace folder `[XSC]` | Its package, which is its folder, when the file names the schema of the object. An object that writes its namespace counts only when the namespace is the package of the folder (§3.2). |

- **Not deployed:** a file whose governing `.hdiconfig` does not map its suffix, maps it to `com.sap.hana.di.copyonly`, or cannot be read (`hdi-config-rules.md` §2.2) has no place.
- **`data/` and `access/`:** a file below `src/data/` or `cfg/data/` and one below `src/access/` or `cfg/access/` are not compared.
- **No place:** a file outside the workspace folders, an HDI file without a `.hdiconfig` at or above it, a Classic object without a schema, a file in a folder that the index leaves out. `mta.yaml` is not read: two modules never fill one container.
- **Not counted:** the objects of scripts, since a script may hold an older copy, a test or an example (§3.2), and names that one file defines twice.
- **Reported** in each of the files, on the name; for an object named by its file, on the first line.
- **Message:** `ORDERS is also defined in db/src/OPEN.hdbview, as a view. An HDI container has one object of a name, whatever its kind.` For a package: `A schema has one object of a name, whatever its kind.` With more files: `... as a view, and in 2 more files.`

**One script.** The top-level statements are read in their order (§2.10). A `CREATE` of a `kind` of §2.10 is reported on its name when an earlier one of the script has the same name and schema: the written one, else that of the last `SET SCHEMA`, `PUBLIC` for a public synonym. `ORDERS is created in line 1 of this script already, so this statement fails when the script runs as a whole.` It is a warning, since a script may be run in parts. Silent:

- `OR REPLACE` or `IF NOT EXISTS` in the later statement;
- in between, a `DROP` of the name in any schema, a `RENAME TABLE` from or to it, `DROP SCHEMA` or `DROP USER`;
- in between, a statement that may do so unseen: `DO`, `CALL`, `EXEC`, `EXECUTE`, `IMPORT`, `CONNECT`, `ROLLBACK`, a `SET SCHEMA` without a plain name, or one that starts with no word, as a command of a client;
- a name that two scripts create, or a script and an artifact: the files do not say which of them run on one database, nor in which order.

**Added columns.** `HANA-LINT-802` is reported on the column. The table is

- one that the script creates, as the statements before leave it (§2.10, changes in one script). A statement that adds a column twice fails, so it adds none of its columns. Silent after `CREATE TABLE IF NOT EXISTS`, after a change that does not fit the table, and after a statement that may change it unseen (above). `ORDERS has the column STATUS already (line 1), so this statement fails.`
- else a table of the index that an artifact defines, when no statement before is about the name, and none may change it unseen: every match of §3.2 must be a table with the column, in the schema of the last `SET SCHEMA` when both are known. `ORDERS has the column STATUS already (db/src/ORDERS.hdbtable), so this statement fails.` A virtual table does not count, nor a CDS element that may stand for several columns.

A table that another script creates does not count: its `CREATE` may already hold what later scripts add for older databases. Nor do the steps of a `.hdbmigrationtable`: its version has the columns that they add.

```sql
CREATE COLUMN TABLE pallets (id INTEGER, height INTEGER);
ALTER TABLE pallets ADD (height DECIMAL(5, 2));    -- HANA-LINT-802
ALTER TABLE pallets DROP (height);
ALTER TABLE pallets ADD (height DECIMAL(5, 2));    -- no finding
CREATE VIEW pallets AS SELECT 1 AS n FROM dummy;   -- HANA-LINT-801: a table has the name
DROP TABLE pallets;
CREATE VIEW pallets AS SELECT 1 AS n FROM dummy;   -- no finding
```

---

## 5. Per-Document Cache

`DocumentCache` keeps values derived from one version of an open document, so the providers parse a document once per version.

- **Key:** the document's URI and version. A value of another version of the same URI is dropped when the new version is read.
- **Slots:** a slot is a named function of `(text, languageId, uri)`. `get(document, slot)` computes the slot once per version and returns the stored value afterwards. Slot in use: the objects of §2, read by index updates of open documents and by document symbols.
- **Size:** the 32 documents used last; closing a document drops its entry.
- **Cancellation:** a provider checks its cancellation token before it reads the cache and before it searches the index; a request cancelled by typing returns nothing. Index updates of open documents wait 300 ms after the last change (§4.2), so typing in a long procedure parses only after a pause.

The SQLScript symbol table (`sqlscript-symbols.ts`) is kept by a memo of the last four texts (`sqlScriptSymbolsOf`), so diagnostics, hover, definition, rename, references, highlight and the semantic tokens share one table per text.

---

## 6. Features

All features are gated by `hanasql.sql.enableIntelliSense` and `hanasql.sql.workspaceIndex`. Without the index, completion, hover and definition still know the columns that the text itself gives: of `WITH` queries, derived tables and table variables (§6.3). Completion and hover also know those of system views (`sql-intellisense.md` §7.3), but the diagnostics and the workspace views read these through the index alone. Comments and strings suppress them as `sql-intellisense.md` §2.1. Local SQLScript symbols (`sql-intellisense.md` §8) and the schema-qualified names of the reference catalogs (§7 there: `_SYS_STATISTICS.`, `_SYS_AFL.`, `SAP_PA_APL.`, `SYS.`, `PUBLIC.`) come first: such a name is not looked up in the index. A bare name works the other way round: an index object hides the `SYS` view of the same name (§7.3, §7.4 there).

### 6.1 Object positions

A name is in an **object position** when the word before it (the reference's first part) is one of these, outside parentheses of a function call:

| Word | Kinds offered |
| :--- | :--- |
| `FROM`, `JOIN`, `UPDATE`, `INTO`, `UPSERT`, `TABLE` (`TRUNCATE TABLE`, `LOCK TABLE`), `USING` of `MERGE INTO ... USING` | `table`, `view`, `synonym`, table `function` |
| `,` inside the `FROM` list of the same query level (walking back at the same depth reaches `FROM` before `SELECT`, `WHERE`, `GROUP`, `ORDER`, `HAVING`, `SET`, `VALUES`, `BEGIN`, `BY`, `INTO`, `LIMIT`, `RETURNS` or `;`) | the same |
| `CALL` | `procedure`, `synonym` |
| `USING` at the start of a statement or after `BEGIN` (`USING <lib> AS <alias>;`) | `library` |
| `LIKE` | `tableType`, `table` |

`FROM`, `JOIN` and `LIKE` inside the parentheses of a function call (`EXTRACT(YEAR FROM d)`: a word before the `(`, and no `SELECT` or `WITH` after it) are no object position.

### 6.2 Completion

| Trigger | Candidates | Insert text |
| :--- | :--- | :--- |
| an object position (§6.1), the word typed so far as prefix | objects of the kinds of §6.1, before the keywords (sort group `0`) | the name as a reference (below) |
| an object position, inside an open `"` | the same objects, matched against the text after `"` case-sensitively; nothing else | the name as a reference, replacing the `"` and a closing `"` right after the cursor |
| `<schema>.` where `<schema>` is the `schema` of an indexed object | the objects of that schema of the kinds of the position (any kind outside an object position, but a sequence in a query or DML statement only where §6.9 allows its value) | the name; `<name>.NEXTVAL` for a sequence at a position of §6.9 |
| `<qualifier>.` where the qualifier is an alias or an object name of the statement (§6.3) | the columns of the resolved object (§3.3), `WITH` query or derived table | the column name |
| the start of an operand in an expression of a query or DML statement (§6.3), the word typed so far as prefix, also inside an open `"` | the columns of the table references that the position reads, before the keywords (sort group `0`) | the column name; `<qualifier>.<column>` when several of these references have or may have the name |
| a position that takes a sequence value (§6.9), the word typed so far as prefix, also inside an open `"` | the sequences and the synonyms of one, after the columns and before the keywords (sort group `0~`) | `<name>.NEXTVAL`; the name alone when a `.` follows the cursor |
| `<sequence>.` | `NEXTVAL`, `CURRVAL` (§6.9) | the word, in the letter case of `hanasql.format.keywordCase` |
| `:<table variable>.` (SQLScript), also a transition row or table of a trigger, not at the start of a statement | the columns of the table variable (§6.3), or of the trigger's table | the column name |
| right after the `ON` of a join, the word typed so far as prefix, also inside an open `"` | the conditions of the relations between the joined tables (§6.8), before all other candidates (sort group `00`) | the condition |
| right after `JOIN`, also after `JOIN <schema>.` and inside an open `"` | the objects with a relation to a table of the join (§6.8), before all other candidates (sort group `00`) | the name and the condition, `<name> ON <condition>` |
| the argument list of a calculation view (§6.13) | its input parameters | `PLACEHOLDER."$$<name>$$" => `, or the name alone |
| the column list of `INSERT INTO <table> (...)`, `UPSERT`, `REPLACE` and the `INSERT` of a `MERGE`; the left side of `SET` | the columns of the changed table | the column name |

- **Reference text:** `<namespace>::<name>` when the namespace is not `''`, else `<name>`; written without quotes only when it is an undelimited identifier in upper case (`ORDERS`), otherwise in double quotes (`"demo.app::Orders"`). An object named by its file (§2.5) uses the package of §3.2. A view of the repository is `_SYS_BIC."<package>/<name>"` (§3.2), without the schema after `_SYS_BIC.`.
- **Item:** label the reference text without quotes; kind `Struct` for tables, views, table types and synonyms, `Function` for routines, `Module` for libraries, `Field` for columns, `Variable` for sequences; detail `<kind> · <n> columns` (`<n>+` when the object misses columns, §3.5, `<n> parameters` for routines) and the path; documentation the card of §6.4; filter text the name after `::` and the full name (inside a quote: `"` and the full name).
- **Prefix:** a typed word matches the start of the name after `::` or of the full name, ignoring case; a quoted prefix matches the start of the full name exactly.
- **Columns without a qualifier:** a name that several references have is offered once for each, with its alias (its name without an alias, `:lt` for a table variable) as the query writes it. So is a name that another reference may have: one of the same query, or of a query inside it that the position is in, whose columns are not all known. A name without a qualifier is therefore never ambiguous, as far as the references have a name. The detail is the type and that alias or name; after `<qualifier>.` it is the type and the object. The label of a column is its name, with the qualifier when the item inserts one; the filter text is the name alone. Keywords, functions and the other suggestions of the position stay in the list.
- An object of a kind not allowed at the position is not offered. Objects with the same reference text are offered once. Workspace libraries come before the built-in libraries after `USING`.

### 6.3 Qualifiers and aliases

The statement around the cursor runs from the `;` (or `BEGIN`, or the start of the text) before it to the `;` after it, at any parenthesis depth. In it, each table reference in an object position of §6.1 (`FROM`, `JOIN`, `UPDATE`, `INTO`, `USING`, and the `,` of a `FROM` list) defines:

- its **alias**: `[AS] <alias>` right after the reference (after the argument list of a table function), where `<alias>` is an identifier that is not a word of the catalog roles `reserved` or `non-alias` (`sql-keywords.json`). A word that is also of the role `clause-or-column` is an alias where `syntax-rules.md` reads it as one (`HANA-SYN-024`, *Columns and aliases named like clause words*: `FROM t one JOIN u offset ON ...`);
- its **name**: the last part of the reference, normalized.

A qualifier matches an alias first, then a name. The qualifier is normalized (§3.1) before the comparison. The references that a position reads (below) come first; the others of the statement count only when none of these matches.

**References that a position reads.** Columns without a qualifier (§6.2, §6.4) come from the table references of the innermost statement around the position, those after the cursor included:

| Statement | Position | References |
| :--- | :--- | :--- |
| `SELECT` | select list, `WHERE`, `GROUP BY`, `HAVING`, `ORDER BY`, the `ON` of a join | the `FROM` clause |
| `UPDATE` | right side of `SET`, `WHERE` | the changed table and the `FROM` clause; a changed table that names an alias of that clause is that item |
| | left side of `SET` | the changed table |
| `DELETE`, `UPSERT`, `REPLACE` | `WHERE` | the changed table |
| `INSERT`, `UPSERT`, `REPLACE` | column list | the changed table |
| `MERGE` | `ON`, the condition of `WHEN [NOT] MATCHED`, right side of `SET` | the changed table and the one after `USING` |
| | left side of `SET`, column list | the changed table |
| | `VALUES` | the one after `USING` |

- **Subqueries:** a subquery in an expression also reads the references of the queries around it. One in a `FROM` clause, in a `WITH` clause or after the `AS` of a view does not. The references of a subquery never count outside it.
- **`WITH` queries and derived tables** have the columns of §3.8, types included, with the objects of the index that §3.2 matches first. A `WITH` name hides an object of the same name.
- **System views** of the reference catalogs count in completion and hover, not in definition. A bare name stands for one when the index has no object for it, or a synonym that names one (§3.3); the rules are in `sql-intellisense.md` §7.3.
- **Table variables** (`FROM :lt`) have the columns of `type-rules.md` §6.5 at the cursor: those of the declared type, or of the last assignment above. Without an alias their columns are written `:lt.<column>` in a query. A name without `:` is a table of the database.
- **Operand:** a column may start after an operator, a `,`, a `(` that holds an expression, and a word of the catalog role `column-slot-prev` (`sql-keywords.json`): `SELECT`, `WHERE`, `AND`, `BY`, `DISTINCT`, ... `WHEN`, `THEN` and `ELSE` count only inside `CASE`. After a complete operand, after `AS`, `FROM`, `INTO` and `LIMIT`, in the `VALUES` of an `INSERT` (which takes sequences, §6.9), in the arguments of a type (`DECIMAL(|`), and in the `ORDER BY` after a set operator, which sorts the whole result, no column is offered.
- `LIKE` in a condition starts an operand; elsewhere it names a type (§6.1).

### 6.4 Hover

On a reference in an object position, on a function that an expression calls (below), or on any reference whose name holds `::`, that resolves (§3.2), on `<qualifier>.<column>` (§6.3) with a known column, on a column without a qualifier, and on an alias or a qualifier (below):

````text
Sales orders of the shop

```hanasql
TABLE "demo.app::Orders" (
  ID INTEGER NOT NULL,  -- key · Order number
  STATUS NVARCHAR(10),  -- OP = open, CL = closed
  ...
)
```

_Workspace table_ · `src/Orders.hdbtable`
````

- Views and table types use `VIEW` / `TYPE ... AS TABLE`; `-- more columns not listed` closes a list that misses columns (§3.5); a view column without type has no type.
- Routines: `PROCEDURE <name>(<mode> <param> <type>, ...)`, functions with `RETURNS <returns>`, the `TABLE (...)` columns or the name of the returned table type. On a call of a function, the types of the call come first (`sql-intellisense.md` §6.6).
- **Function in an expression:** `net_price(amount)`, `"net_price"(amount)` and `shop.net_price(amount)`, where the name is a call by the rule of § 2.14 (*Function in an expression*) and names a function, or a synonym of one. A plain name that is also a built-in function is the built-in one, as in §6.5. The same name without a `(` after it is a column, an alias or a variable.
- Libraries: `LIBRARY <name>` and one line per member that is not `PRIVATE`.
- Calculation views: after the columns, the input parameters (§6.13).
- Synonyms: `SYNONYM <name> FOR [<schema>.]<object>`, then the card of the target when it resolves, also that of a system view (`sql-intellisense.md` §7.4).
- Sequences: `SEQUENCE <name>`.
- Columns: `<column> <type>` with `key` / `not null`, and `_Column of <reference>_`.
- **Comment** (§2.17): of a table, view or table type as a paragraph above the code block, where a long column list does not hide it; of a column as a paragraph below its code block. Both are whole. In the column list of an object, the comment ends the line of the column, after the notes (`-- key, NVARCHAR(3) · Order unit`), and only its first 60 characters: a longer one ends at a space with `…`.
- **A comment is text:** in a paragraph, every ASCII punctuation character has a `\` before it, so that Markdown, HTML, links and entities show as they are written. In a code block nothing can end the block, since a comment is one line (§2.17) and stands after `--`.
- **SQL type of a CDS type** (`sqlType`, §2.4), as a comment after the type: `"id" String(10)  -- NVARCHAR(10)` on the card of a column, when it is not the same word (`Integer`). In the list of an object only for a type that the application defines (`QUANTITYUNIT EPM.UnitT,  -- NVARCHAR(3)`; after `key`: `-- key, NVARCHAR(3)`), as the names of the primitive types say enough. A type whose SQL type is not certain has no comment.
- **Column without a qualifier:** a name where an operand may start (§6.3) that is no reserved word and no call. The references of the innermost query that has the name count, and exactly one of them must have it. In `ORDER BY`, `GROUP BY` and `HAVING` a name that the select list gives to another expression is that item, and has no card.
- A column of a `WITH` query, a derived table or a table variable (also in `:lt.<column>` and `lt.<column>[<i>]`) that shows a column of an object has the card of that column; any other has its name, its type when known, and `_Column of <query>_`.
- **Alias:** where it is declared (`[AS] <alias>`, §6.3), where it qualifies (`<alias>.<column>`, `<alias>.*`), and as the changed table of `UPDATE <alias> SET ... FROM <table> <alias>`. The qualifier stands for what §6.3 gives for a column after it. The card starts with a line that names what the alias stands for, then the card of that:

| Reference | First line | Card |
| :--- | :--- | :--- |
| an object of the index | `_Alias of <reference>_`, the reference normalized (§3.1): `_Alias of CUSTOMERS_` | the card of the object, as on the reference itself |
| a system view (`sql-intellisense.md` §7.3) | the same | its card (§7.4 there) |
| a `WITH` query | the same | `WITH <name> (<columns>)` |
| a derived table | `_Alias of a derived table_` | `TABLE (<columns>)` |
| a table variable | `` _Alias of `:<name>`_ `` | `TABLE (<columns>)`, those at the cursor |
| anything else with a name: an object outside the index, a built-in table function | the same as for an object | none |

- **Table name as a qualifier** (`customers.name`, `shop.customers.name` on the table name), without an alias or in place of one: the card of the object, without the first line. A `WITH` query has its columns and `_Query of the WITH clause_`; an unknown object has no card.
- An alias comes before a SQLScript variable of the same name that is only an ambiguous occurrence (`sql-intellisense.md` §8.3 row 10): `lt.id` after `FROM :lt AS lt`. A column list without a known column is left out. The name of a schema, a library or a called function (`<schema>.<function>(`) is no qualifier here, and `<sequence>.NEXTVAL` stays the sequence.
- **No alias:** a word after a table name outside a query and a DML statement (`ALTER TABLE t ADD`, `CREATE TRIGGER ... AFTER UPDATE ON t BEGIN`, `CREATE OR REPLACE PUBLIC SYNONYM`), and one after the changed table that no `SET`, `WHERE`, `FROM`, `USING`, `VALUES`, `SELECT`, `WITH`, parenthesis or end of the statement follows (`UPDATE t RENAME ...`). `AS OF UTCTIMESTAMP` and `AS OF COMMIT` after a table read an earlier state of it: `OF` is no alias, here and in §6.3.

### 6.5 Signature help

Inside the parentheses of `<reference>(` where the reference resolves to a procedure or function of the index (through synonyms), or of `<library>:<member>(` / `<alias>:<member>(` where the library resolves through `USING <library> AS <alias>` or by name:

- one signature, labelled `<reference>(<mode> <name> <type>, ...)` (`<library>:<member>(...)` for a member, `PRIVATE` members excluded); each parameter labelled `<mode> <name> <type>`, documented `Has a default value` when it has one;
- the active parameter is the parameter named by `<name> =>` at the start of the current argument, otherwise the top-level comma count;
- a plain unquoted, unqualified name without `::` that is not after `CALL` yields to a built-in function of the same name; the reference catalogs (`sql-intellisense.md` §7.5) come first.

### 6.6 Go to Definition

On the positions of §6.4: the locations of every object the reference matches (§3.2), at their name (`nameStart` – `nameEnd`; an object named by its file opens at the start of the file). A synonym goes to the synonym and, when it resolves, its target. A column, with or without a qualifier, goes to the column's name when its offsets are known, else to the object; a column that a `*` of a view gives goes to the `*`. A column of a `WITH` query, a derived table or a table variable goes to the column of the object that it shows, else to its name in the query or the declaration. An alias goes from its use to its declaration in the statement, and from the declaration to what it stands for: the objects of the reference, or the name of the `WITH` query; the declaration itself when neither is known. A table name used as a qualifier goes to the object or the `WITH` query. The name of an input parameter goes to its `id` in the XML (§6.13). Local SQLScript symbols keep their own definition (`sql-intellisense.md` §8).

### 6.7 Document symbols

The outline of a file of an indexed language lists its objects (§2): the object at `start` – `end` with its name as selection, children its columns (`Field`) or parameters (`Variable`), and the members of a library (`Method`). Kinds: `Class` for tables and views, `Struct` for table types, `Function` for routines, `Module` for libraries, `Interface` for synonyms, `Variable` for sequences. A file without objects has no symbols.

### 6.8 Join conditions

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § `<from_clause>`, § `<joined_table>`, § `<case_join>`; "CREATE TABLE Statement (Data Definition)" § `<association_def>`

```ebnf
from_clause ::= "FROM" operand { "," operand } ;
operand     ::= table | operand [ join_type ] [ cardinality ] "JOIN" operand "ON" condition | table "CROSS" "JOIN" table | "(" operand ")" ;
```

Completion offers the conditions that foreign keys and associations of the index declare. A `view-source` says what a view reads, not how to join it, and gives none.

**The tables of a join.** A condition names the tables of the two operands of its join only:

- An `ON` belongs to the nearest `JOIN` before it, at the same parenthesis depth, that has no `ON` yet. `CROSS JOIN` and `NATURAL JOIN` take none.
- The right operand is what stands between that `JOIN` and the `ON`, also a join (`a JOIN b JOIN c ON ... ON |`: `b` and `c`). The left one goes back to the `FROM`, the `,`, the `(` or the `JOIN` without an `ON` before it: in `FROM x, a JOIN b ON |` the condition cannot name `x`.
- After `JOIN` the right operand is the object to insert.
- No other `ON` is one of a join: `ON UPDATE`, `CREATE INDEX ... ON`, `MERGE INTO ... ON`, the `JOIN` of `WITH ASSOCIATIONS`, and the branches of a case join.

**The tables that count.** A table, view or synonym of the index, also under an alias. Not a `WITH` query of that name, a derived table, a table variable, a table function, the target of an association, a table whose alias has a column list, or one that shares its alias or name with another item of the `FROM` clause, since no qualifier tells the two apart.

- **Several matches:** a reference that matches several objects (§3.2) counts when all of them, after synonyms, have the same columns (§3.8).
- **Both directions:** the relation may be declared by the object of either operand.

**The condition.** `<target>.<column> = <source>.<column>` for each pair of the relation, joined with `AND`. The referenced object stands first, whichever operand it is. A table is called by its alias, else by its name as the query writes it; a column is written as a reference part (§6.2). `AND` and `ON` follow `hanasql.format.keywordCase`.

- **Self-joins:** a relation of a table to itself gives both readings: `p.ID = c.PARENT_ID` and `c.ID = p.PARENT_ID`.
- **One condition once:** relations that match the same columns give one item. A foreign key comes before a managed and an unmanaged association, then the file order counts.

A relation gives no condition when

- its columns are not known (§3.4), or `pairsComplete` is `false` (§1.3);
- it is `uncertain` (§3.4);
- one of its columns is not certain to exist. A column of a CDS object must be in its list with `sqlType` (§2.4): an element of an unknown type, or the path of a foreign key without an alias (§3.7), may have another name in the catalog. A column of another object must be in its list when the index knows the whole list.

**After `JOIN`** each object of the positions of §6.1 that has a relation to a table of the left operand, also a synonym of one, is offered once per condition as `<name> ON <condition>`. Left out is an object whose name is the alias or name of another item of the `FROM` clause, or of a `WITH` query. The plain names stay in the list.

**Text after the cursor.** Nothing is offered when the cursor is inside a word, or when the rest of the line goes on with an operand or operator after `ON`, or with an alias or `ON` after `JOIN` (an `ON` on the next line counts, too): the join already has a condition.

**Item:** kind `Reference`; label and insert text as above; detail `foreign key <name>` or `association <name>` (`foreign key` without a name) and the path of its file; documentation the condition, each relation that gives it, and after `JOIN` the card of the object (§6.4). A typed word matches the start of any table or column name of the condition; after `JOIN` it matches as for the plain name.

### 6.9 Sequences

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE SEQUENCE Statement (Data Definition)" § Description

`[<schema> .] <name> . ( NEXTVAL | CURRVAL )` names a sequence when the reference resolves to one (§3.3), also in the `VALUES` of an `INSERT`. Hover and definition work on `<name>` as on an object (§6.4, §6.6). After `<name>.` completion offers the two words.

**Where completion offers the names.** At the start of an operand (§6.3) in one of these, also in the arguments of a function and in a `CASE`:

| Position | Condition |
| :--- | :--- |
| the select list of a `SELECT` | the query is a statement of its own, the query of an `INSERT INTO <table> [(<columns>)]`, or the last query of a `WITH` clause of either |
| `VALUES (...)` | of an `INSERT INTO` |
| the right side of `SET` | of an `UPDATE` |

- **A statement of its own** starts the text, or follows `;`, `BEGIN` (also with `SEQUENTIAL EXECUTION`, `PARALLEL EXECUTION` or `AUTONOMOUS TRANSACTION`), `THEN`, `ELSE`, `DO` or `LOOP`, the `=` of an assignment to a table variable, or the `FOR` of a cursor. Parentheses around the whole query do not count.
- **Ruled out:** a `SELECT` with `DISTINCT`, `GROUP BY` or a set operator before or after it; every other clause of a query; a subquery in an expression, in `FROM` or in a `WITH` clause, also inside an `INSERT` or `UPDATE`; the query of a view; `UPSERT`, `REPLACE`, `DELETE` and `MERGE`; the `DEFAULT` of a column.
- **Not offered either**, since the guide does not list them: the query after the `RETURN` of a function, the query of `CREATE TABLE ... AS` and of `RESET BY`, an expression of SQLScript outside a SQL statement, and the arguments of a window (`OVER (...)`) or of an `ORDER BY` in a function.
- **Insert text:** a name alone is no expression, and `NEXTVAL` is the usual one, so the item inserts `<name>.NEXTVAL`, the word in the letter case of `hanasql.format.keywordCase`. `CURRVAL` is offered after `<name>.`. Before a `.` (`ord|.CURRVAL`) the item is the name alone. Inside a word nothing is offered.
- **Item:** the label is the inserted text without quotes; the rest as for an object (§6.2).

### 6.10 XSDS entities `[XSC]` `[XSA]`

In `.xsjs` and `.xsjslib`, the strings of `$importEntity`, `$defineEntity` and the other XSDS calls that name an entity complete the CDS entities, tables and views of the index, and have the card of §6.4 and the definition of §6.6. The columns of the object are the fields of the entity, with the associations of §2.8, and those that the import adds, as steps to the target; the keys of the object arguments of the entity are fields too. The rules are in `xsjs-language-service.md` §9. Hover and definition also work on the names of the strings that read as SQL (`xsjs-language-service.md` §9.5). Find All References and Rename read both (`sql-intellisense.md` §8.10). These files define no objects, so the index does not read them.

### 6.11 Workspace symbols

Go to Symbol in Workspace lists the objects of the index, of every file of §2, whether open or not. The list comes from the index alone: no file is read to build it.

| Item | Symbol kind | Container |
| :--- | :--- | :--- |
| table | `Class` | `table`; `CDS entity` in a CDS file (§2.4) |
| view | `Class` | `view`; `CDS view` in a CDS file; `calculation view` (§2.11); `attribute view`, `analytic view` (§2.16) |
| table type | `Struct` | `table type`; `CDS table type` in a CDS file |
| CDS type that creates no table type (§1.4) | `Struct` | `CDS type` |
| procedure, function | `Function` | `procedure`, `function` |
| library | `Module` | `library` |
| member of a library | `Method` | `library procedure`, `library function` |
| synonym | `Interface` | `synonym` |
| sequence | `Variable` | `sequence` |

- **Name:** the qualified name without quotes, `[<schema>.]<namespace>::<name>`: `SALES.ORDERS`, `acme.sales::ORDERS`, `acme.sales::Model.Orders` for a CDS entity in a context. An object named by its file (§2.5) has its package as namespace (§3.2); a view of the repository is `_SYS_BIC.<package>/<name>`. A member of a library is `<library>:<member>`, with the library's name as above.
- **Why the name is qualified:** VS Code scores the first word of the query against the name alone, and the other words against the container and the file's path. A qualifier outside the name could not be typed in front of it. With it, `ORDERS`, `ordr`, `SALES.ORDERS` and `acme.sales::ORDERS` all find the object, since VS Code's fuzzy match may start anywhere in the name.
- **Container:** the kind, as the table says. `Class` has one icon for tables and views, and `Struct` one for table types and CDS types. VS Code shows the file's path after the container, and `ORDERS view` keeps the views among the matches.
- **Query:** an item is returned when the first word of the query is in its name as a subsequence, ignoring case: VS Code drops every other item. An empty query returns every item. VS Code scores and sorts the items.
- **Location:** the file. The range is filled in when an item is picked, from the document as it is then: the name (`nameStart` – `nameEnd`), the start of the file for an object named by its file. A file that is gone opens without a range.
- **Every object counts:** an object of a script that an artifact hides (§3.2), one that is not `certain` (§2.10), and a CDS type that is not a table type. A structured CDS type that creates a table type is one item.
- **Not listed:** columns, parameters and local SQLScript symbols. A workspace has too many for a search, and the outline of a file (§6.7) lists them.

### 6.12 Artifact files `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Core Data Services (CDS) Reference, "External Artifacts in CDS", "CDS Contexts" § Name Resolution Rules, "CDS Namespaces"
> Source: SAP HANA Developer Guide, "OData Service Definition Language Syntax (XS Advanced)" § Syntax; "Table-Import Configuration-File Syntax" § table, § schema, § hdbtable, § cdstable

Go to Definition, hover and completion of the objects that artifact files name, in the places that Find All References and Rename read (`sql-intellisense.md` §8.10, the rows of these languages in its language table):

| Language | Places |
| :--- | :--- |
| `hdbcds`, `hdbdd` `[XSC]` `[XSA]` `[HDI]` | `using`, the target of an association, `via entity`, the sources of a view, `extend`, the types of elements and `type of`; the name of a source before an element |
| `calculationview`, `hdbcalculationview` | `resourceUri` and `columnObjectName` of a data source, `associatedObjectUri` of a shared dimension, `resourceUri` of a passed parameter; without completion, the names in the SQL of the file (`artifacts/calculationview-schema.md` §8.6) |
| `attributeview`, `analyticview` `[XSC]` | `columnObjectName` of a table, a join and a mapping; `associatedObjectUri` and `dimensionUri` of an attribute view |
| `hdbsynonym`, `hdbpublicsynonym`, `hdbsynonymconfig`, `hdbprojectionviewconfig`, `hdbvirtualtableconfig`, `hdbvirtualfunctionconfig`, `hdbvirtualprocedureconfig` `[XSA]` `[HDI]` `[CLOUD]` | `target.object`; the keys of the configurations |
| `hdbgrants`, `hdbrevokes`, `hdbrole` | `name` of `object_privileges`; `catalog sql object` and `sql object <package>:<file>.<suffix>` of a Classic role `[XSC]` |
| `xsodata` `[XSC]` `[XSA]` | the object of an entity set, the link table after `over`, the procedure after `using` and after an event type, `"<package>/<file>.<suffix>"` |
| `hdbti` `[XSC]` | `table` with the `schema` of its entry, `hdbtable`, `cdstable` |
| `hdbanalyticprivilege` `[XSA]` `[HDI]` `[CLOUD]` | `modelUri` without `useWildCards="true"`; without completion, the names in `whereSql` |
| `analyticprivilege` `[XSC]` | `modelUri`, `originInformationModelUri`, `dimensionUri`; without completion, the names in `whereSql` |
| `hdbflowgraph` | `catalogObjectName` and `procedureName` of a node without `authoringSchemaName` |

The name of an object in the file that defines it counts as well (`entity Orders`, the key of a `.hdbsynonym`). `.hdbtabledata` has its own features (`tabledata-rules.md` §4), XSJS code too (§6.10), and the SQL languages those of §6.1 – §6.6. All are gated as §6. They read the index as it is: a running build is not awaited, as in SQL.

**Go to Definition.** A name goes to the objects that it refers to by the matching of `sql-intellisense.md` §8.10, the code that Find All References runs (`ObjectReferences.targetAt`): the objects of the file itself first, otherwise every object of §3.2, each at its name as §6.6, and the target of a synonym after it. An entry that names a file (`"<package>/<file>.<suffix>"`, `sql object <package>:<file>.<suffix>`) goes to the objects that the file is named after. A name that matches several objects goes to each; a name that no object has, a name in a place that may hold another element (`position` of `sql-intellisense.md` §8.10), and a damaged file whose reader finds no place go nowhere.

**Columns.** The column places of `sql-intellisense.md` §8.10 (columns) in these languages, which column rename reads, get both features too: in CDS the foreign keys of a managed association, the names of an `on` condition, `type of`, the columns of an index and the elements of a view; in `.hdbti` the left side of `keys`; in an OData service the lists of `with`, `without`, `key`, `concurrencytoken`, `aggregates` and of the ends of an association; in a calculation view the places of `artifacts/calculationview-schema.md` §13; in an analytic privilege the restrictions and `whereSql`. A column goes to its name in the object of each match, or to the object when its file has no place for it, as §6.6; a column that the object shows of another one goes to that one, as in SQL. A column of a node of a calculation view goes to its definition in the node, and has no hover.

**Hover.** The card of §6.4 at the range of the name, for an object or a column. The card is that of the object in the index, also on the name in its own file: a view has the types that its data sources give. A name that matches several objects shows the card of each, separated by a rule (`---`). Cards that differ only in the path, as those of a copied project, are one card with the paths after each other: `` _Workspace table_ · `a/T.hdbtable`, `b/T.hdbtable` ``; after five of them, `and <n> more`. A synonym shows its target as §6.4 does, also a system view.

**Completion.** A place takes a name when the reader of `sql-intellisense.md` §8.10 finds one there with the cursor in it. To find a place that is empty or ends at the cursor (`""`, `<resourceUri></resourceUri>`, right after `association to`), the text is read with a marker word inserted at the cursor: a name that holds the marker is the place. So completion offers names exactly where Find All References would read one.

| Place | Candidates | Text |
| :--- | :--- | :--- |
| CDS `using` | the entities, views and structured types of the CDS files other than this one | `<namespace>::<path>` |
| CDS association target, `via entity`, source of a view | the entities and views that this file defines; the names that its `using` declarations bring in (the alias, or the last step), and the entities and views in a context that one brings in (`<alias>.<path>`) | `<path>` from the top of the file; the name that `using` gives |
| CDS type of an element, a parameter or a `cast` | the types that this file defines, without the one around the cursor; the types that its `using` declarations bring in, also those in a context; next to the primitive types of `sql-intellisense.md` §2.16 | as for an association target |
| `resourceUri` of a `.hdbcalculationview` | tables, views, functions, synonyms | the name |
| `resourceUri` of a `.calculationview` `[XSC]` | views of `_SYS_BIC` (§2.11, §2.16) | `/<package>/calculationviews/<name>`, of an attribute or analytic view `/<package>/attributeviews/<name>` or `/<package>/analyticviews/<name>` |
| `associatedObjectUri` of a `.hdbcalculationview` | calculation views, as a dimension is one (`artifacts/calculationview-schema.md` §6.2), and synonyms | the name |
| `associatedObjectUri` of a `.calculationview` `[XSC]` | calculation views of `_SYS_BIC`: a star join takes no other view (`artifacts/calculationview-schema.md` §6.2) | `/<package>/calculationviews/<name>` |
| `associatedObjectUri` and `dimensionUri` of an `.analyticview` `[XSC]` | attribute views | `/<package>/attributeviews/<name>` |
| `columnObjectName` | tables, views, synonyms | the name |
| `target.object` | tables, views, procedures, functions, sequences, synonyms | the name |
| the key of a configuration | the objects that files of the configured language define: `.hdbsynonym` for `.hdbsynonymconfig`, `.hdbprojectionview`, `.hdbvirtualtable`, `.hdbvirtualfunction`, `.hdbvirtualprocedure` | the name |
| `name` of `object_privileges`, `catalog sql object` | tables, views, procedures, functions, sequences, synonyms, libraries | the name |
| OData entity set, link table after `over` | tables, views, synonyms | the name |
| OData procedure after `using` or an event type | procedures, synonyms | the name |
| `.hdbti` `table` | tables | the name |
| `.hdbti` `hdbtable` | tables of Classic `.hdbtable` files, named by their file (§2.5) | the name |
| `.hdbti` `cdstable` | tables of CDS files | the name |
| `modelUri` of an `.hdbanalyticprivilege` | calculation views | the name |
| `modelUri` and `originInformationModelUri` of an `.analyticprivilege` `[XSC]` | views of `_SYS_BIC` (§2.11, §2.16) | as in `resourceUri` of a `.calculationview` |
| `dimensionUri` of an `.analyticprivilege` `[XSC]` | attribute views | `/<package>/attributeviews/<name>` |
| `catalogObjectName` of a flowgraph | tables, views, synonyms | the name |
| `procedureName` of a flowgraph | procedures, synonyms | the name |

- **The name:** `<namespace>::<name>` when the namespace is not `''`, else `<name>` (`fullNameOf`, an object named by its file with the package of §3.2), written in the form of the place: the escapes of a JSON string, a Classic value, an OData string or XML text and attributes; a SQL identifier in a Classic role, with double quotes when it needs them (§6.2 reference text). A CDS step that is no CDS identifier gets double quotes.
- **Why CDS names stay local:** CDS reads `<namespace>::<path>` only in `using`; any other place names an artifact of another file through a `using` declaration. A table, view or synonym that is not defined in CDS is not offered in CDS: the guides do not say how a CDS model of these platforms names one.
- **Schema:** where the place gives one (the `schema` of a grant, `target.schema`, `schemaName`, `"<schema>".` of an OData service, `"<schema>".` of a Classic role, `schema` of a table import), only objects of that schema are offered.
- **Item:** label the name; kind, detail and documentation as §6.2 (item); it replaces the whole name of the place up to its quotes, namespace and contexts included. Objects of the workspace folder of the file come first. A name is offered once, also when several objects have it.
- **Not offered:** the entries that name a file, CDS contexts, the CDS types that create no table type outside of the type of an element, objects of another database or remote source (a `target` with `database`, `logical_schema` or `remote`), a privilege with `pattern_mode`, a `modelUri` with wildcards. Those places name no object of the index.

### 6.13 Input parameters of calculation and analytic views `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Column View Parameter Binding"
> Source: SAP HANA Analytics Catalog (BIMC Views) Reference, "SAP HANA SQL Syntax for Passing Parameters and Variables"

**Place:** the argument list right after a table reference that a query or a `MERGE` source reads (`grammars/sql-sqlscript.md` §3.4.7) and that resolves to a calculation or analytic view with input parameters (§3.2), also through a synonym and as `_SYS_BIC."<package>/<view>"`. A list whose `)` is missing ends at the `;`. The syntax is in `artifacts/calculationview-schema.md` §7.3.

**Completion:** the parameters that the list does not pass yet, before or after the cursor and in either form, before the keywords (sort group `0`):

| Cursor | Insert text |
| :--- | :--- |
| at the start of an argument, also in a typed word | `PLACEHOLDER."$$<name>$$" => `, the word in the letter case of `hanasql.format.keywordCase`; without the arrow when one follows |
| after `PLACEHOLDER.`, also inside an open `"` | `"$$<name>$$"` |
| in the first string of `'PLACEHOLDER' = ('...', ...)` | `'$$<name>$$'` |

- **Prefix:** a typed word matches the start of the name, of `$$<name>` or of the insert text, ignoring case.
- **Replaced:** the typed word with its opening quote, and the rest of the name up to a closing quote. At the start of an argument, nothing is offered with the cursor inside a word or before a `.`.
- **Older form:** a list that already has a `'PLACEHOLDER' = (...)` gets no arguments of the first form. The guides show no list that mixes the two, and 2.0 SPS 08 rejects one as a syntax error (257), in either order.
- **Item:** label the insert text without the arrow; kind `Variable`; detail the type and the facts of the card; documentation the card.
- With every parameter passed, for a view without parameters, a table and a table function, the position has the candidates of §6.2 as before.

**Hover** on `"$$<name>$$"` and `'$$<name>$$'` of such a list, with the letter case of the file:

````text
```hanasql
PLACEHOLDER."$$IP_YEAR$$" NVARCHAR(4)  -- mandatory, default 2026
```

_Input parameter of "demo.app::CV_SALES"_ · `src/CV_SALES.hdbcalculationview`
````

The comment has the facts that the file states, in this order:

| Fact | Text |
| :--- | :--- |
| `mandatory` | `mandatory` |
| a constant default | `default <value>` |
| an expression as the default | `default <expression> (SQL expression)`, `(column engine expression)` for `COLUMN_ENGINE`, `(expression)` without a language |
| `derivedFrom` | `derived from <object>` |
| `multiple` | `multiple values` |

The expression is shown as it is written, white space collapsed. It is not evaluated: its value depends on the time and the session.

**The card of the view** (§6.4) has a second code block after the columns, with this line for each parameter.

**Go to Definition** on the same names opens the `id` of the `<variable>`.

**Not covered:** the value of a parameter, a name that the view does not declare (no diagnostic), `HINT.<name>`, `WITH PARAMETERS`, and the parameters that a view passes to its data sources.

---

## 7. Module Boundaries

| Module | Imports | Exports |
| :--- | :--- | :--- |
| `schema-extract.ts` | analyzer and formatter parsers (pure) | `INDEX_LANGUAGES`, `extractSchemaContent({ text, languageId, file, root, path })` (objects, synonym configurations, relations of `.hdbconstraint`, unique keys of `.hdbindex`, the declared namespace), `extractSchemaObjects` |
| `schema-relations.ts` | the tokenizers, the keyword sets, `schema-tokens.ts` (pure) | the readers of §2.8: foreign keys, `WITH ASSOCIATIONS`, the sources of a query, CDS associations and view sources |
| `routine-relations.ts` | the tokenizers, the keyword sets, `schema-tokens.ts`, `sql-names.ts`, `string-literals.ts` (pure) | `routineUses`: the relations of a routine and its `dynamicSql` (§2.14), for the extractor |
| `schema-script.ts` | the tokenizers, `sql-header.ts`, `schema-tokens.ts`, `table-changes.ts` (pure) | `readScript`: the `CREATE` statements of a script, the changes that apply to them, the names that it changes otherwise, and those it gives a key that the changes do not hold (§2.10), the names that it creates twice and the columns that it adds to tables of other files (§4.5); `scriptStatements`: the top-level statements of a text |
| `table-changes.ts` | `schema-tokens.ts`, `table-elements.ts` (pure) | `tableStatement`: what an `ALTER TABLE` or `RENAME` does to a table; `applyTableChange`: the table after it (§2.10), for `schema-script.ts` and `text-objects.ts`; `keyStatements`: the tables that a text gives a key, for `schema-script.ts` and `sqlscript-index-types.ts` (§3.9) |
| `schema-calculationview.ts` | `calculationview-model.ts`, `calculationview-columns.ts` (`artifacts/calculationview-schema.md` §8, §9), the XML parser (pure) | `calculationView`: the view of a calculation view file (§2.11); `sourceOf`: the object of a data source; what `schema-modeled-view.ts` shares with it |
| `schema-modeled-view.ts` | `modeled-view-model.ts` (`artifacts/xsc-modeled-views.md` §2.3), `schema-calculationview.ts` (pure) | `modeledView`: the view of an attribute or analytic view file (§2.16) |
| `calculationview-sources.ts` | the index, `schema-calculationview.ts`, the models of `artifacts/calculationview-schema.md` §8, §9 (pure) | `certainSources`: the certain columns of the data sources of a view; `analyzeSourceColumns`: `HANA-LINT-108`; `calculationViewNames`: the names that a view reads (§4.4) |
| `schema-tokens.ts` | the tokenizers (pure) | names, types, library members, lists and brackets in SQL and CDS tokens |
| `schema-comments.ts` | `schema-tokens.ts` (pure) | the readers of §2.17: `commentText`, `sqlComment`, `commentAt`, `cdsComment`, `commentStatement` |
| `card-text.ts` (`src/sql/`) | none (pure) | `plainText`, `shortComment`: a comment as text on a card (§6.4) |
| `cds-types.ts` | the generated type catalog (pure) | `cdsSqlType`: the SQL type of a CDS element type (§2.4) |
| `cds-columns.ts` | none (pure) | `CdsTypeTable`: the types and entities of a set of file contents; `expand` gives an object with the columns of §3.6 and §3.7, `changedSince` the names of the objects whose columns differ from those of an earlier table |
| `query-shape.ts`, `cds-query-shape.ts` | the tokenizers, the keyword sets, `schema-tokens.ts`, `schema-relations.ts` (pure) | `readQuery`, `readSelect`, `readCtes`, `isQuery`, `fromSources`, `readSource`; `cdsViewQuery`: the items and sources of a query (§2.1, §2.4) |
| `query-columns.ts` | none (pure) | the model of a query (`QueryShape`), `queryColumns`, `cteColumns`, `sourceColumns`: the columns a query returns, given those of the objects it reads (§3.8); `SystemViewReader`, `SystemView`; `reliableColumns`: what the diagnostics rely on of such columns (`type-rules.md` §6.4) |
| `schema-index.ts` | `cds-columns.ts`, `query-columns.ts` (pure) | the model types, `SchemaIndex` (`set`, `delete`, `deleteUnder`, `keys`, `keysUnder`, `contentOf`, `version`, `objects`, `objectsOf`, `relations`, `relationsOf`, `lookup`, `matches` (as `lookup`, with the objects of scripts that an artifact hides), `named` (every object of a name), `resolve`, `resolveAll`, `follow`, `synonymTarget`, `localTarget`, `useSystemViews`, `systemView`, `synonymView`, `namespaceOf`, `hasAllColumns`, `knowsEveryColumn`, `resultOf`, `uniqueKeys`, `primaryKeyOf`, `columnOwner`, `cdsTypes`, `withSynonymsOf`, `dependentsOf`, `dataFiles` (§2.13), `complete` and `markComplete` (§4.1)), `SignatureChanges` (§4.4), `changedSignatureNames`, `normalizeNamePart`, `quoteNamePart`, `referenceText` |
| `duplicate-objects.ts` | the index, `schema-extract.ts`, `schema-script.ts`, `hdi-config.ts` (pure) | `analyzeDuplicateObjects`: `HANA-LINT-801` and `802` (§4.5) |
| `document-cache.ts` | none (pure) | `DocumentCache`, `defineSlot` |
| `read-ahead.ts` | none (pure) | `readAhead`: several reads under way at once, their results taken one after another in order (§4.1 Pace) |
| `object-sites.ts`, `object-references.ts` | the index, the readers of SQL, CDS, JSON, Classic and XML files (pure) | `readObjectSites`: the names of objects in one file, with the place of each name for completion (`SitePlace`, §6.12); `ObjectReferences`: the references to an object and its rename (`sql-intellisense.md` §8.10) |
| `vscode-object-references.ts` | `vscode` | `ObjectReferenceHost`: reads the files that mention a name, and builds the locations and edits for the providers and the QuickFixes |
| `artifact-objects.ts` | the index, `object-sites.ts`, `object-references.ts`, `workspace-intellisense.ts` (pure) | `ARTIFACT_OBJECT_LANGUAGES`, `artifactDefinitions`, `artifactHover`, `artifactCompletions`: the features of §6.12 |
| `workspace-intellisense.ts` | the index, the SQL tokenizer, the keyword sets (pure) | `getWorkspaceCompletions`, `getWorkspaceHover`, `getAliasHover` (§6.4 alias), `getWorkspaceSignatures`, `activeWorkspaceParameter`, `findWorkspaceDefinitions`, `workspaceDocumentSymbols`, `workspaceSymbols` (§6.11); the cards and item details of §6.4 and §6.2 for `src/xsjs/` and §6.12 |
| `type-definition.ts` | the index, `schema-extract.ts`, the SQLScript symbol table (pure) | `findTypeDefinitions`: the object that the declaration of a parameter or variable names (`sql-intellisense.md` §8.11) |
| `parameter-hints.ts` | the index, the SQLScript symbol table, `sqlscript-callees.ts` (pure) | `parameterHints`: the parameter names of positional arguments (`sql-intellisense.md` §15) |
| `named-arguments.ts` | the index, the SQLScript symbol table, `sqlscript-callees.ts` (pure) | `nameArgumentsActions`: the code action that names the arguments of a positional `CALL` (`sql-intellisense.md` §16) |
| `vscode-parameter-hints.ts` | `vscode` | registers the inlay hints provider, which reads the index and asks for new hints on `onDidChangeSignatures` |
| `column-scope.ts` | the index, the query readers, the keyword sets (pure) | `columnPlaceAt`: the references that a position reads (§6.3); `takesSequenceValue`: whether a position takes a sequence (§6.9); `visibleSources`, `qualifiedSource`, `unqualifiedColumn`; `databaseObject`: the index object or system view of a reference. The system views come from the caller as a `SystemViewReader` (`src/sql/object-intellisense.ts`) |
| `routine-columns.ts` (`src/sql/`) | the index, `column-scope.ts`, `workspace-intellisense.ts`, the query readers, `sql-names.ts`, `string-literals.ts` (pure) | `routineColumns`, `referenceKey`: the columns that a routine reads and writes (§3.10), for the database diagram |
| `join-conditions.ts` | the index, the query readers, the keyword sets (pure) | `joinAt`: the tables that the condition of a join names; `conditionsBetween`, `relatedObjects`: the conditions of §6.8 |
| `input-parameters.ts` | the index, the SQL tokenizer, `sql-names.ts` (pure) | `inputParameterCompletions`, `inputParameterHover`, `inputParameterAt`, `inputParameterBlock`: the features of §6.13 |
| `vscode-schema-index.ts` | `vscode` | the system views of the index for the target platforms and `hanasql.sql.systemObjects` now, discovery (the data files of §2.13 and the `.hdiconfig` files of §2.15 by their name, and whether a build is complete, §4.1), watcher, open-document updates, the rebuild command, the providers' access to the index, `onDidChangeSignatures` (§4.4), `onDidChange` (any change of the index, for the database diagram of `database-diagram.md` §4.5), `whenBuilt` (resolves once no build runs) |
| `path-map.ts` | none (pure) | `PathMap`: a map by path or URI that finds the keys below a folder (§4.2, Deleted folders) |
| `src/analyzer/new-folder-watch.ts` | Node.js | `NewFolderWatch`: the watchers of new folders (§4.2, New folders on Linux) |
| `src/analyzer/vscode-file-events.ts` | `vscode` | `watchWorkspaceFiles`: the events of VS Code and of `NewFolderWatch` in one, for the index, the workspace results, the platform markers and the lookups of XSJS (`xsjs-language-service.md` §5.4, §8.2); `registerNewFolderWatch` |
| `sqlscript-callees.ts` | the index types, the SQLScript symbol table (pure) | `Callees`, `calleesOf`: the procedure a call calls (`type-rules.md` §11.2), and the index types of the table (`Callees.types`) |
| `sql-order-by.ts` | the index, the SQLScript symbol table and callees (pure) | `findSortedResults`, `sortedItemsText`: the facts of §2.7 for the extractor; `analyzeRowOrder` reads `order` of the sources of a query and of called procedures |
| `table-variable-columns.ts` | the query readers, the SQLScript symbol table and callees (pure) | `TableVariableColumns`: the columns of a table variable at an offset, and the certain ones (`type-rules.md` §6.5) |
| `sqlscript-index-types.ts` | the index types, the SQLScript symbol table and typer (pure) | `IndexTypes`: table types, tables, views, scalar functions and the columns of a query for the typer (`type-rules.md` §6.4, §8.2) |
| `table-elements.ts` | `schema-tokens.ts`, `schema-relations.ts` (pure) | `elementList`: the columns, keys and foreign keys of a table element list (§2.1), for the extractor and `text-objects.ts`; `isFlexible` |
| `text-objects.ts` | `table-elements.ts`, `schema-script.ts`, `table-changes.ts` (pure) | `textObjects`: the table types and tables that a text creates itself, and the names it creates or changes without a certain definition (`type-rules.md` §6.4) |
| `sqlscript-queries.ts` | the query readers, the SQLScript symbol table and callees (pure) | `SqlScriptQueries`: the certain columns and the keys of what a query of the text names, and whether a bare name may be a variable |
| `sql-joins.ts` | the query readers, `sqlscript-queries.ts` (pure) | `joinQueries`: the sources, joins and conditions of each query of a text, read once for all rules; `SourceNames`, `LevelColumns`: the source and the type of a column in a condition, and the keys of a source (§3.9) |
| `sql-join-plan.ts` | `sql-joins.ts` (pure) | `analyzeJoinPlans`: `HANA-PERF-025` – `HANA-PERF-027` (`performance-rules.md`) |
| `implicit-conversion.ts` | `sql-joins.ts`, the SQLScript typer (pure) | `checkImplicitConversions`: `HANA-PERF-024` (`performance-rules.md`) |
| `column-types.ts` | `column-scope.ts`, the query readers, `sqlscript-queries.ts` (pure) | `columnTypeReader`: the type of a column in a condition of a query, `UPDATE`, `DELETE` or `MERGE INTO`, for `HANA-PERF-013` (`performance-rules.md`) |
| `sql-cross-product.ts` | `sql-joins.ts` (pure) | `analyzeCrossProducts`: `HANA-PERF-023`, with the columns and keys of §3.9 (`performance-rules.md`). `checkDatabaseCrossProducts`: the same with the catalog of a connection (`../connectivity/editor-catalog.md` §7) |
| `sql-names.ts`, `column-slots.ts` | the tokenizers, the keyword sets, `query-shape.ts`, `schema-tokens.ts` (pure) | `readSqlNames`: the words of a text that are names, and its references to database objects (`grammars/sql-sqlscript.md` §3.4.6, §3.4.7); `isColumnName`: where an operand is certain to be a column, also for `sql-column-names.ts` |
| `sql-tokens.ts` | the index, the SQLScript symbol table, `sql-names.ts` (pure) | `sqlSemanticTokens`, and `indexResolver`: the kind of the object that a reference names, for the semantic tokens (`grammars/sql-sqlscript.md` §3.4.5 – §3.4.7) |
| `semantic-tokens.ts` | `vscode` | registers the semantic tokens provider, which reads the index and asks for new tokens on `onDidChangeSignatures` |
| `sql-column-names.ts` | the query readers, the SQLScript symbol table and callees (pure) | `checkColumnNames`: the column names of the queries of a text (`type-rules.md` §16) |
| `vscode-provider.ts` | `vscode` | passes the index to the analysis of open documents and analyzes them again on `onDidChangeSignatures` (§4.4); lends the index, `whenBuilt` and `onDidChangeSignatures` to workspace analysis (`vscode-workspace.ts`) |
| `src/xsjs/entity-intellisense.ts` | the index, `workspace-intellisense.ts`, the XSJS token reader (pure) | `entityCompletions`, `entityTargetAt`: the features of §6.10 |
| `intellisense-core.ts`, `providers.ts` | — | `SqlIntelliSenseOptions.schemaIndex` carries the index into completion, hover and signature help; `providers.ts` registers the definition, document symbol and workspace symbol providers, and the completion, hover and definition providers of §6.12 |

---

## 8. Out of Scope

- Join conditions (§6.8) guessed from column names without a declared relation, and association paths in CDS views and in SQL (`orders:customer`).
- Relations of objects the index does not hold (next item), the foreign keys of `ALTER TABLE ... ADD [CONSTRAINT <n>] FOREIGN KEY`, the elements, types and associations that a CDS extension adds (§3.5 only notes that there are some), and the relations of triggers and of Classic `.procedure` files.
- In routines (§2.14): the objects of SQL built at run time, association paths (`orders:customer`), the variables of a library (`<library>:<variable>`), and the objects that a built-in function takes by name (`CE_COLUMN_TABLE("ORDERS")`).
- The columns that a routine uses through a table variable, a `WITH` query or a derived table, and the lineage from one column to another (§3.10).
- Unique indexes that a CDS extension adds (`extend entity E with technical configuration { ... }`), and those that a `.sql` script creates.
- An order of several scripts, guessed from their file names (`001_create.sql`, `002_alter.sql`): a change in another script leaves the object uncertain (§2.10). The new definition of `ALTER VIEW`, `ALTER PROCEDURE`, `FUNCTION` and `LIBRARY`: the object is uncertain.
- The types of the columns that a calculation view calculates without stating one, and those of `count`, `avg` and the other aggregations that change the type (§2.11). The further objects that a calculation or analytic view creates (`<view>/<column>/hier/<column>`, `<view>/olap`). `.procedure` files.
- The columns of a virtual table in the remote source.
- The settings of a sequence in its card.
- The comments of routines, sequences and the parameters of a calculation view. A comment that a view column could take from the column it reads (§2.17). The languages of a CDS label after the first.
- Rename, Find All References and Document Highlight of a table alias. The card of an alias of an association path (`orders[...]:customer AS c`).
- Names that a query reads from a system view and that the catalog does not have: the columns differ between platforms and revisions.
- The operators of a table variable (`:lt.INSERT(...)`), and the references of a hierarchical query (`START WITH`, `CONNECT BY`).
- Types of the other columns of a view: expressions, calls, `CAST`, and a CDS path through an association (`e.assoc.element`) that is no foreign key column. The columns of `TABLE ... AS (SELECT ...)`.
- Cross-file diagnostics beyond the procedure a `CALL` calls, the types of `type-rules.md` §6.4, the sorted results of §2.7, the table data checks (§4.4) and the objects of §4.5.
- Objects defined twice (§4.5) by files that a `.hdiignore` or a filter of the HDI Deployer leaves out, which count as deployed; in the `node_modules` of a module; by triggers, indexes, constraints and the other artifacts that the index does not hold; and in the strings of dynamic SQL.

---

## 9. Tests

`test/workspace-index.test.ts`, without VS Code:

- Extraction, positive and negative per language of §2: names, schema, namespace, columns with types, keys and `NOT NULL`, `AS SELECT` / `LIKE` tables without columns, view columns with aliases, `*` and expressions, Classic key-value columns and keys, routine parameters with modes and defaults, table and scalar function returns, library members and access modes, CDS contexts, entities, views, `@Schema`, virtual elements and associations skipped, synonyms with every target field and the configuration override; broken files give no objects and do not throw.
- Names: normalization, `::` split, namespace and schema matching, file-named objects by folder suffix, the package from a declaring file, synonym resolution, chains and cycles.
- Store: `set` replaces, `delete` removes, the order of `objects()`.
- Cache: one computation per version, recomputed on a new version, the size limit, `delete`.
- Features: completion after each trigger of §6.1 and §6.2 (bare prefix, open quote with closing quote, schema, alias and table qualifiers, columns through a synonym), nothing in comments and strings, no workspace object outside object positions; hover cards; signature help with positional and named arguments and library members; definitions for objects, synonyms and columns; document symbols.
- The objects of `samples/` (without `samples/broken/`) are read without exceptions, and the samples' tables, views and CDS entities are found.

`test/index-artifacts.test.ts`, without VS Code: §2.10 – §2.12 and the DDL artifacts of §2.1 that are not plain tables and views. Migration tables with a development version, without a version; drop-create, virtual and projection views, a configuration with a known and an unknown target. Scripts: each kind with its offsets, statements that create no object, bodies of routines, triggers and `DO` blocks, `SET SCHEMA`, public synonyms, each statement of §2.10 that makes an object uncertain and those that do not, an artifact of the same name. Changes in one script: each row of their table, several in a row, keys and foreign keys after a rename, a statement before the `CREATE`, with another schema, in another script, one that does not read in full and one that does not fit the table, a view created in between, the names a change announces. Calculation views: both names, columns with and without a type, a star join, a hidden column, sources, the dimension views of a star join as sources (each form of the name, one twice, one that is a data source too, one without a name, a misplaced one, synonyms, a missing view), damaged XML; `_SYS_BIC` in lookup, completion, hover and definition. Sequences: both formats, `NEXTVAL` and `CURRVAL`. The findings that a script gives to another file, and the silent cases.

`test/calculationview-types.test.ts`, without VS Code: the types from the sources of §2.11. A projection with and without mappings, a renamed column, a join column with equal and different types, a union with equal and different types, a null constant, a constant with a value and an input that maps nothing; stated types in the semantics node and below; each aggregation, also `engineAggregation`; calculated, restricted and rank columns. Sources: a table, a CDS entity, a SQL view, a table function, a view over a view in any file order, a cycle, synonyms, `_SYS_BIC`, a system view with and without its schema, two objects of one name, a missing object and a missing column. A changed, deleted and added table. The types in completion, hover and the outline, and in a SQL view over the view. Shared dimensions: two of them, a repository path, a synonym, aliases, one name in two dimensions and in the view, a renamed join column, a hidden column, a missing dimension and one in part, one without a name, one view used twice, a cycle, and a dimension that changes, goes and comes back. Negative: no finding in any check, and no announced name. XML cut at every offset.

`test/modeled-view-index.test.ts`, without VS Code: §2.16 and the features that read it. Both languages with the name, columns, types, relations and input parameters; joined attribute views with and without an alias, a missing one, one name on both sides; hidden columns of both languages and of a joined view; restricted, counted, converted and calculated measures; a table with two aliases; the lookup by `_SYS_BIC`; damaged XML, the root of the other language. In SQL and in files: completion, hover, Go to Symbol, the call hierarchy, the diagram, the paths of `resourceUri` and `associatedObjectUri`, references, the rename of a table and each refusal.

`test/input-parameters.test.ts`, without VS Code: §6.13 and the input parameters of §2.11. Extraction: each row of `artifacts/calculationview-schema.md` §7.2, variables and session variables, a repeated and a missing `id`, damaged XML. Completion at each cursor of the table: every parameter, those that the call has before and after the cursor in both forms, a typed prefix, a started and a closed quote, an arrow that follows, `_SYS_BIC` names, synonyms, joins, subqueries, procedures and `MERGE`. Negative: a view without parameters, a table, a table function, `INSERT INTO`, `CREATE VIEW` and `WITH` lists, the value of an argument, comments and strings, no index. Hover and definition of both forms, the card of the view, SQL in XSJS strings.

`test/workspace-symbols.test.ts`, without VS Code: §6.11. Each row of its table with its name, symbol kind, container, file and name offsets. Queries without a qualifier, with a schema, a namespace and a package, a subsequence in another letter case, a query with a second word, and the empty query; a query that matches nothing. The objects of a `.sql` script with and without `SET SCHEMA`, also one that an artifact hides and one that is not certain; CDS entities, views and types in nested contexts, a structured type that is a table type listed once, `@Schema`, offsets of CDS types; members of a library with its namespace; a Classic object named by its file and a calculation view of the repository. An empty index, and a cancelled request.

`test/artifact-objects.test.ts`, without VS Code: §6.12. Per language of its table, positive and negative: Go to Definition and hover of each form of a name (quoted, namespaced, schema-qualified, an object named by its file, a repository view of `_SYS_BIC`, a CDS path through contexts and `using`), a synonym and its target, a name that several objects have, a name of another schema or package, an unknown name, a place that names no object (wildcards, `pattern_mode`, an XSJS exit, `database` of a target), the name of an object in its own file, a file entry, the column places, and damaged files. Completion in each place of its table: an empty name, a typed prefix, a name with the cursor inside, the candidates of the place and the kinds it leaves out, the schema of the place, the escapes of the form, the CDS names of the file, of `using` and of a context that `using` brings in, no completion outside a place, and no index.

`test/object-comments.test.ts`, without VS Code: §2.17 and the cards of §6.4. Each row of its table with and without a comment, an empty one and one that repeats the name; quotes, line breaks and control characters in a text; annotations in both forms, on views and through structured types and associations; `COMMENT ON` in the script of the `CREATE`, after a rename, with `NULL`, for an artifact, for a view with `*`, in two workspace folders, and those that name nothing; `ALTER TABLE` with and without a comment. Cards: a long comment in the list and in full, Markdown, HTML, links and code fences in a comment. A changed comment announces no name (§4.4).

`test/alias-hover.test.ts`, without VS Code: the aliases of §6.4 and §6.6. Each row of the table, declared and used, with and without `AS`, quoted, before `.*`; joins, a self-join, set operations, the same alias at two query levels, an alias with the name of another table or of a variable; `UPDATE`, `DELETE`, `MERGE` and `UPDATE ... FROM`; a table name as a qualifier; SQL in XSJS strings. Negative: `non-alias` words, column aliases, schemas, calls, sequences, comments and strings, unknown qualifiers; and the cards without the index.

`test/tabledata-rules.test.ts`, without VS Code: the data files of §2.13 (the first line with each line end, a byte order mark, an empty file, a first line that is too long, `multiKey`), the names their changes announce, `complete` (`tabledata-rules.md` §7).

`test/hdi-config-rules.test.ts`, without VS Code: the `.hdiconfig` files of §2.15 and the name their changes announce (`hdi-config-rules.md` §6).

`test/sequence-completion.test.ts`, without VS Code: §6.9. Each position with a typed word, an open `"`, a namespaced name, a Classic `.hdbsequence`, a sequence of a script and a synonym; after a schema; a `.` after the cursor; the keyword case; the place in the list. Negative: each clause, statement and query that the section rules out, a synonym of a table, a cursor inside a word, comments and strings, and no index.

`test/relation-index.test.ts`, without VS Code: each declaration of §2.8, positive and negative. Foreign keys of a column and of the table, with and without a name, columns and actions, quoted and schema-qualified; `UNIQUE`, `CHECK` and `PRIMARY KEY` constraints and Classic tables give none. `.hdbconstraint`, and other statements in one. `WITH ASSOCIATIONS` of a table and a view: cardinality, alias, default filter, pairs of a condition with constants, parentheses and `OR`, conditions matched in part (`pairsComplete`), a passed-on association. View sources: joins, lists, unions, derived tables, subqueries, `WITH` names, functions with `FROM` in their arguments, built-in and other table functions, hierarchy functions, a Classic `query`. CDS: managed and unmanaged associations, every cardinality form, aliases, paths, `composition`, `mixin`, `via entity`, names of the file, of outer contexts, of `using` and of the catalog, `join` and `union`. Resolution (§3.4): the file, the folder and the first match, synonyms, external names, a routine of the same name, the key order of a composite key, the columns of nested key associations, a cycle, several matches with the same and with different columns (`uncertain`).

`test/routine-relations.test.ts`, without VS Code: §2.14, positive and negative. Each statement that reads or changes a table, nested queries, cursors, handlers and blocks, an `UPDATE` by alias; calls in statements and expressions, library members by name and alias, own members; parameter types, sequences; static and built dynamic SQL; the declarations before `BEGIN`, bodies in other languages, scripts with their offsets, incomplete bodies. No relation for table variables, `WITH` names, temporary tables, built-in objects, hints and annotations. The resolution of §3.4: synonyms, system views, unknown names, views with parameters, several objects of one name; no change of a signature, no edge of a join.

`test/routine-columns.test.ts`, without VS Code: §3.10, positive and negative. Each row of its table of places; names with and without a qualifier, aliases, a schema as qualifier, joins, subqueries, `WITH`, cursors, a table of another file, a synonym, a table function, a system view, two names of one object; `EXISTS (SELECT * ...)`, static dynamic SQL, one routine of several in a file. Names that count for no table: variables, table variables, `WITH` queries, derived tables, aliases of the select list, functions. `unsure`: a name that two tables have, an unknown table, a table with unknown columns, a subquery's table in front of an outer column; and a table that is not concerned. A query with 1,000 items stays fast.

`test/call-index.test.ts`, without VS Code: the rules of §4.4 with the caller and the callee in separate files (procedures, synonyms, library members by alias and by name, `PRIVATE` members, functions, matches with one and with different signatures, lists not read in full, a procedure of the file first, the analyzed file's own objects skipped, no index); `parametersComplete` and `written`; the names `changedSignatureNames` and `withSynonymsOf` announce.

`test/read-ahead.test.ts`, without VS Code: `readAhead` (§4.1 Pace). The results are taken in the order of the items, one after another, whatever order the reads end in; no more reads than the width are under way at once; a `false` from `take` stops it, and no further read starts; a read that fails fails it at its turn; no items, and a width below 1.

`test/index-announce.test.ts`, without VS Code: `SignatureChanges` (§4.4). The names announced for several files changed together are those of one announcement for each file: new tables with a view and a synonym that read one of them, a CDS type and the entity that uses it changed in turn, and files deleted. The dependents are worked out once for a group. A change that alters no signature is still a change, with no name; nothing recorded is no change.

`test/cds-types.test.ts`, without VS Code: the SQL type of every CDS type of the catalog, letter case, the `sap.cds` namespace, arguments that do not fit, and names the file declares; the catalog build; inline structures; extensions of an entity or view from another file, and the ones that add no column; `sqlType` and `columnsComplete` of entities with each kind of element; the announced names; the `HANA-LINT-408`, `411` and `412` findings with an entity in another file, its columns known in full and in part.

`test/cds-type-definitions.test.ts`, without VS Code: §3.6 with the definition in the same file and in another one. Derived types, chains, structured types at several depths, empty types, `type of` an element of the same entity, of a structure, of a type, of another entity and of a nested context; names hidden by an inner context, by an element and by `using ... as`; key and `not null` elements. Unknown: a missing type, two different types of one name, cycles, an enumeration, too many columns. The preference for the file and the workspace folder. Table types of `hdbdd` and `hdbcds`, `@GenerateTableType`, derived and empty types. `extend type`. Foreign keys over structured keys. The names that a changed type announces, and the outline of a document that is ahead of the index. Completion, hover and definition of a nested column. The `HANA-LINT-408`, `411` and `412` findings over such columns and over a parameter of a CDS table type, and the order of a table function that returns one.

`test/cds-associations.test.ts`, without VS Code: §3.7 with and without a list, aliases, composite keys, keys that are a structure or an association, paths into both, `key` associations, an association in a structure and in a type, `composition`, a target in another file. In part: a missing target, two different targets of one name, a target without a key, cycles, an extended target, a missing listed element. The same names as the relations of §3.4. The names that a change of a target announces: a key, the type of a key element, a listed element, and nothing for a change of another element. The `HANA-LINT-408`, `411` and `412` findings over the columns, and none that relies on the order of the columns of an entity. Completion, hover, definition and outline.

`test/view-columns.test.ts`, without VS Code: §3.8 with the view and its sources in separate files. Plain names, aliases, qualifiers, joins, a name in two sources and in none, expressions, `*` and `<qualifier>.*` alone and between other items, column lists, `WITH` queries with and without a column list, derived tables, parenthesized joins, set operators with equal and different types, views over views, table functions, synonyms, Classic views, CDS entities and views, `FOR JSON`, a case join. In part: an unknown source, a source known in part, a cycle, two different tables of one name; the preference for the file and the workspace folder. The outline of a document that is ahead of the index. The names that a change of a table, a synonym or an inner view announces. The `HANA-LINT-411` and `412` findings over a view.

`test/column-completion.test.ts`, without VS Code: §6.2 – §6.4 and §6.6 for columns without a qualifier: every row of the table of §6.3, a name in two references, an open `"`, references after the cursor, subqueries in an expression and in `FROM`, `WITH` queries and derived tables, a `WITH` name that hides a table, views with `*`, SQLScript bodies, the positions without a column, and keywords that stay in the list. Hover and definition with one, two and no table that has the name, aliases in `ORDER BY`, calls and reserved words.

`test/join-conditions.test.ts`, without VS Code: §6.8. Each relation kind, both directions, aliases and plain names, composite and structured keys, self-joins, synonyms, quoted columns, a third table, nested and parenthesized joins, one condition from two relations, the keyword case, a typed word and an open `"`, the order of the list. After `JOIN`: the related objects, also after a schema, and the plain names. Negative: no relation, unknown columns, a condition only partly matched, a default filter, a structured element, several different objects of one name, a `WITH` query named like a table, two items of one name, a table before a `,`, other query levels, comments and strings, `ON` outside a join, joins without a condition, text after the cursor, and no index.

`test/table-variable-columns.test.ts`, without VS Code: `type-rules.md` §6.5. Each row of its table, with and without the index; chains, joins, a variable that reads itself, branches and loops that bind other columns, conditional compilation, a `CALL` of an unknown procedure, long chains and queries that double their columns. Completion, hover and definition of `FROM :lt`, with an alias and as `:lt.<column>`, of cells and column lists, of nested blocks, and without the index. The `HANA-LINT-408`, `411` and `412` findings over derived variables, positive and negative.

`test/system-view-types.test.ts`, without VS Code: workspace views over a system view (§3.8), by name, with a `*`, a column list and a set operation, through a synonym, with a schema and under a bare name; the target platforms, `qualified`, and no system views; a name of the container, a view of its own name and a call. What the diagnostics rely on (`type-rules.md` §6.4): the findings for a query, `LIKE`, `TABLE LIKE` and a table variable, and the silent cases: lengths, small integer types, the list of columns, bare names, and no index.

`test/index-types.test.ts`, without VS Code: the types of `type-rules.md` §6.4 with the declaring artifact in another file, positive and negative: a parameter and a variable of a table type (also through a synonym and with `SEARCH KEY`), a table type of two files, a table named as a type; `TABLE LIKE`, `ROW LIKE` and `LIKE <table>.<column>` of a table, a view without column types, and CDS entities whose columns are known in full and in part; a table variable bound to an `OUT` table parameter of another file and of the same file; scalar functions with one return value, with several, a table function and a routine of the file of the same name; columns of a query, bare and qualified, and the uncertain ones of §8.2; the analyzed file's own objects; without the index. The `HANA-LINT-407`, `408`, `410` and `411` findings these types make possible. The names `changedSignatureNames` announces for column and return type changes, and the names a file reads (`indexNames`).

`test/text-objects.test.ts`, without VS Code: the objects that the text creates (`type-rules.md` §6.4). `HANA-LINT-407`, `408`, `411`, `412`, `414`, `415` and `009` with a table type or table of the same script, without the index and with one that holds another object of the name, and `HANA-PERF-023` with such an index; each condition that makes the name unknown. The drops before the `CREATE` and at the end of the text, and those that leave the name unknown. The changes of a table that the text creates: each statement, several in a row, a key added and dropped, and the ones that leave the name unknown (inside a routine, before the `CREATE`, not read in full, the table named in between).

`test/result-rules.test.ts`, without VS Code: `HANA-LINT-414` (`type-rules.md` §15). Each row of its table with the QuickFix text, for `RETURN` and an `OUT` parameter; set operations, `WITH`, subqueries, table variables that are returned or assigned to a parameter, a table type of another file, a `*` over each kind of source, and the silent cases. The `hidden` columns of a table: read from the file, left out of a `*`, named by a query, and announced when they change.

`test/column-name-rules.test.ts`, without VS Code: `HANA-LINT-415` (`type-rules.md` §16). Each message with its QuickFix; names in each checked clause, in calls, `CASE` and windows; each kind of source, with and without the index; subqueries, `LATERAL`, `WITH`, set operations, joins in parentheses, DML, cursors and views, a Classic view included; the changed table of `INSERT`, `UPSERT`, `REPLACE`, `UPDATE`, `DELETE` and `MERGE INTO`, each with its QuickFix, quoted names, views, CDS entities, synonyms, table variables, aliases, subqueries and its silent cases, a flexible table included; every silent case of §16.3 and §16.4; incomplete text. The announced name of a table function whose columns change, and the names that a view reads.

`test/cross-product-index.test.ts`, without VS Code: `HANA-PERF-023` with the index (`performance-rules.md`). Unqualified columns that one source has, that several, none or a variable may have, in `WHERE`, `ON` and nested queries, over each kind of source; keys of one and of several columns, unique constraints and unique indexes, also of CDS entities, fixed values and the comparisons that fix nothing, each kind of join, tables that are not certain; every case against the result without the index. The unique keys of each declaration of §2.9, the columns of indexed structures and associations and the indexes that are no key, the order of §3.9 and the preference for the workspace folder, and the announced names.

`test/lob-conversions.test.ts`, without VS Code: `HANA-PERF-013` (`performance-rules.md`) on LOB columns, other columns and unknown columns, with and without the index: each LOB type, each statement and condition, subqueries, `WITH` queries, views and table variables.

`test/join-plan-rules.test.ts`, without VS Code: `HANA-PERF-024` – `HANA-PERF-027` (`performance-rules.md`) with and without the index: columns with and without a qualifier, each kind of join, the types of each kind of value, and the silent cases of each rule.

`test/function-call-rules.test.ts`, without VS Code: `HANA-LINT-416` (`type-rules.md` §17). Each row of §17.4 for a table function in a `FROM` clause and a scalar function in an expression, in a routine, a view and a script; defaults by position and by name, named arguments, table parameters, columns as arguments, synonyms, a function of the same file before the index, `SET SCHEMA`, and every silent case of §17.2 – §17.4; the `SELECT` that Generate SQL Statement writes for a table function.

`test/table-insert-rules.test.ts`, without VS Code: `HANA-LINT-412` and `HANA-LINT-408` for inserts into tables (`type-rules.md` §13.4). `INSERT`, `UPSERT` and `REPLACE` with values and with a query, with and without a column list and the index; Classic and HDI tables, CDS entities, synonyms, views, tables that the script creates and tables outside the index; the numbers that hidden and generated columns allow, and every silent case of §13.4. The `generated` columns of §2.1 and §2.10.

`test/table-update-rules.test.ts`, without VS Code: `HANA-LINT-412`, `HANA-LINT-408` and the aggregate functions of `HANA-LINT-420` for `UPDATE` and `MERGE INTO` (`type-rules.md` §13.5, §21.2). `SET` with and without aliases, `UPDATE ... FROM` with the changed table before and after `SET`, the insert of `MERGE INTO` with and without a column list; Classic and HDI tables, CDS entities, views, table variables, tables of the script and tables outside the index, with and without the index; every silent case of §13.5.

`test/null-write-rules.test.ts`, without VS Code: `HANA-LINT-427` (`type-rules.md` §28). Each statement with and without a column list; `NOT NULL` and key columns of Classic and HDI tables, CDS entities, migration tables and tables of the script; generated columns of SQL and CDS; every silent case of §28.3, with and without the index. The `generated` elements of §2.4, the columns of a dropped key (§2.10), and the names that a changed `NOT NULL` announces (§4.2).

`test/type-comparison-rules.test.ts`, without VS Code: `HANA-LINT-429` (`type-rules.md` §30). Each form of a comparison in queries, statements, views and SQLScript; the types of columns from the index, from tables of the script and from table variables; LOB columns and variables; every silent case of §30.2.

`test/expression-types.test.ts` and `test/type-calculation-rules.test.ts`, without VS Code: each row of `type-rules.md` §6.3, §8.3 and §8.5, the confirmed result types of functions, the same with SAP HANA Cloud alone; `HANA-LINT-430` (§31 there) with each message, in queries, statements, views and SQLScript, with columns of the index, of the script and of table variables, and every silent case. The types of expressions in the columns of §3.8 are in `test/view-columns.test.ts`, those of table variables in `test/table-variable-columns.test.ts`.

`test/foreign-key-rules.test.ts`, without VS Code: `HANA-LINT-422` (`type-rules.md` §23) and the certain keys of §3.9. Column and table constraints, `ALTER TABLE` and each HDI file; the numbers of columns with and without the index; a key in another order, unique constraints and indexes, Classic tables, CDS entities, synonyms, tables that the script creates, self-references; every silent case, a key that another script adds and an index that is not complete among them; the QuickFixes; the announced and read names of §4.4.

`test/duplicate-objects.test.ts`, without VS Code: §4.5, positive and negative. Two files of one container, of two containers, in `src/` and `cfg/`, below a nested `.hdiconfig`, in `data/` and `access/`, with a suffix that is not mapped or only copied, without a `.hdiconfig`; each kind against another one, namespaces, CDS entities, synonyms, more than two files. Classic objects named by their file and by their text, with other schemas, packages and folders, and views of `_SYS_BIC`. Scripts with and without `DROP`, `OR REPLACE`, `IF NOT EXISTS`, schemas, renames and statements that hide a change; two scripts; a script and an artifact. Added columns of a table of the script after each kind of change, and of a table of the index. The names that a file reads, and a rename, a deletion and a `.hdiconfig` that end the duplicate.

`test/type-name-rules.test.ts`, without VS Code: `HANA-LINT-413` (`type-rules.md` §14) in each position, positive and negative: a close name, an exact match, a name with nothing close, a name of another schema, namespaced, quoted and case-only names, a close namespace, a tie, a synonym and an object of another kind of the written name, a name the text creates, a table variable after `LIKE`, a candidate only in the analyzed file; the QuickFix text; without the index. The names a close object announces when it is added, removed or joined by a second as close, a name in another letter case, and an unrelated or short name, against the names the document reads (`readsAny`).

`test/broken-samples.test.ts`, without VS Code: an index of `samples/`, broken samples included, as a workspace with that folder open has it. Each file of `samples/broken/`, analyzed with the index, reports exactly the rules, severities and QuickFixes of `samples/broken/README.md`; every other sample reports the same with the index as without it.

`test/row-order-index.test.ts`, without VS Code: `order` and `items` of §2.7 for each object kind, positive and negative: a `TOP` source, a second `RETURN`, a second write or a positional read of an `OUT` parameter, a column list, an item that is no result column, a table type and its `positions`. `HANA-LINT-009` and `HANA-PERF-020` trigger 5 with the consumer and the source in separate files: a view, a CDS view, a table function and a synonym read under `TOP`, `LIMIT`, `STRING_AGG` and `ROW_NUMBER`, with the QuickFix text, also through the columns of a table type; a called procedure's output of another file and of the same file, read by queries, by an order-dependent query, returned by a table function, read positionally and passed whole to another `CALL`; a table variable that a view or a called procedure's output fills, read by a fixed index, and the `searchKey` of its declared table type. Silent with an `ORDER BY` of the consumer, a CTE of the same name, two sources of different order, a source in the analyzed file, and without the index. The names `changedSignatureNames` announces when `order` or `searchKey` changes.

`test/path-map.test.ts`, without VS Code: the keys below a folder, names that only start alike, a key that is a folder of others, and the same keys as a look through all of them after thousands of random changes.

`test/new-folder-watch.test.ts`, on folders of the disk with watchers that the test drives: a new tree and the folders added to it later; changed, new, replaced and deleted files; a folder that is moved or replaced; excluded folders and links; the limit and a system without free watchers, said once; the watchers that end with their folder and at the end.

`test/host/workspace-index.test.ts`, in a VS Code extension host (`npm run test:host`), on a copy of the fixture workspace `test/fixtures/host-workspace/`. It covers the VS Code side of §4 through the registered providers:

- After activation the build fills the index: completion after `FROM` lists the tables and views of files that were never opened, read through `vscode.workspace.fs`, a table of an `.sql` script among them.
- Completion after `ON` and `JOIN` puts the condition of a foreign key before every other item.
- Go to Definition on a reference opens the defining file at the object's name; the outline of a `.hdbtable` lists the table and its columns; Go to Symbol in Workspace finds the table of a closed `.sql` script by a part of its name, with its kind and file.
- Artifact files (§6.12): Go to Definition from an OData service opens the table of a file that was never opened, at its name, and hover there shows its card; completion in the `name` of a role's object privileges offers it.
- Attribute and analytic views `[XSC]` created on disk are in Go to Symbol in Workspace; in an analytic view, Go to Definition on `associatedObjectUri` opens the attribute view of a closed file, and completion offers its path.
- Editing an open document replaces its objects without saving; reverting and closing it restores the objects of the file on disk.
- A copy of a file, opened under another scheme, adds no object; a rename from a reference works while it is open and does not edit it.
- A file created and one renamed while open stay indexed when their tab closes; a file deleted and created again on disk while open, by itself or with its folder, is indexed again.
- A folder deleted right after a rename in it leaves no object, also while its files are open, and a build does not bring them back; a rename does not write a deleted file again.
- A closed file changed, created or deleted on disk updates completion through the watcher; so do a folder created with files in it, a renamed folder, and a deleted folder.
- Many files created on disk at once are indexed, and deleted at once are removed.
- A file created, one changed and one deleted on disk right after the build ends update completion through the walks of §4.2 (Missed changes) alone, with the watcher made to drop its events (`dropWatcherEvents`), as one that does not report yet.
- Nested folders created in one go (`test/host/workspace-new-folders.test.ts`, §4.2 New folders on Linux): closed files in them are changed, added and deleted on disk later, and Go to Symbol in Workspace, the results of Analyze Workspace and the target platforms follow. On Linux, folders added to a `node_modules` that is there already get no watcher.
- A file that is changed and then deleted in VS Code leaves the index at once and stays out of it, with the events of the watcher dropped and its document still open.
- A created and a changed event that the watcher reports late, for a file that is gone while its document is open, do not bring the file back into the index, and remove it when the index still holds it; the same events index the file when it is there again (`reportWatcherEvent`).
- An open caller gets `HANA-LINT-410` for a procedure of a file it never opened, and is analyzed again when that file changes on disk, is edited without saving, and is reverted and closed.
- An open file that reads a CDS entity is analyzed again when the file of a type that the entity uses changes on disk.
- Analyze Workspace reports `HANA-LINT-410` for a closed caller; a change of its callee on disk updates the closed caller's result; a caller edited and closed keeps the finding of its file on disk (`workspace-analysis.md` §4).
- Two closed files of one container that define the same object are both reported by Analyze Workspace, and a rename of the object in one of them ends both findings (§4.5).
- `hanasql.sql.workspaceIndex` `false` empties the index and removes the closed caller's finding; `true` builds the index again and brings the finding back. Go to Symbol in Workspace finds no object while the index is off.

The test changes files and settings of its copy only. It is a separate run from `npm test` because it starts VS Code; CI runs it in its own job under a virtual display.
