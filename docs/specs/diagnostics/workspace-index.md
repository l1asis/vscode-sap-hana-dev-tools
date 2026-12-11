# Workspace Schema Index (`workspace-index.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Applies to:** the SQL IntelliSense languages of `sql-intellisense.md` §1.1 (completion, hover, signature help, definition), the indexed languages of §2 (document symbols), the SQLScript diagnostics that read a called procedure (`type-rules.md` §11.2) or a type of another file (`type-rules.md` §6.4, §14), and the row order rules that read the order of a source in another file (`performance-rules.md` `HANA-PERF-020`, `HANA-LINT-009`)
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/analyzer/schema-extract.ts` (objects of one file), `src/analyzer/schema-index.ts` (store, name lookup, synonyms, signature changes), `src/analyzer/document-cache.ts` (per-document cache), `src/sql/workspace-intellisense.ts` (features), `src/sql/vscode-schema-index.ts` (discovery, watcher, open documents), `src/analyzer/sqlscript-callees.ts`, `src/analyzer/sqlscript-index-types.ts`, `src/analyzer/sql-order-by.ts` and `src/analyzer/vscode-provider.ts` (diagnostics, §4.4)

The index holds the database objects that the files of the workspace define: tables, views, table types, routines, libraries and synonyms, with their columns and parameters. It is built offline from the design-time files, without a database connection. The pure modules import no `vscode` API, so a command-line analyzer can reuse them.

---

## 1. Model

### 1.1 Objects

| Field | Type | Meaning |
| :--- | :--- | :--- |
| `kind` | `table` \| `view` \| `tableType` \| `procedure` \| `function` \| `library` \| `synonym` | What the object is in the catalog (§2). |
| `namespace` | `String` \| `null` | The part of the name before the last `::`; `''` when the name has no `::`; `null` when the file does not write it (§3.2). |
| `name` | `String` | The normalized part after the last `::` (§3.1). For CDS, `<context>.<entity>`. |
| `schema` | `String` \| `null` | The schema the file names for the object, `null` when it names none. |
| `columns` | `Column[]` | Tables, views, table types and table functions. Absent when the columns are not known (`AS SELECT`, `LIKE`). |
| `columnsComplete` | `Boolean` | `false` when the list misses columns: a `*` in a select list, a select item without a name. |
| `parameters` | `Parameter[]` | Procedures and functions, in declaration order. |
| `parametersComplete` | `Boolean` | `false` when the parameter list could not be read in full (§2.3); absent when it was. Also on library members. |
| `returns` | `String` | A scalar function's return type as written; `TABLE` for a table function. |
| `returnTableType` | `{ schema?, name }` | The table type a table function names after `RETURNS` (§2.3), as a reference (§3.2); also on library members. |
| `order` | `{ items?, positions? }` | Views and table functions whose result comes from a sorting query (§2.7). |
| `members` | `Member[]` | The procedures and functions of a library, with their access mode. |
| `target` | `{ schema?, object, database?, logicalSchema? }` | The target of a synonym (§2.6). |
| `file`, `root`, `path` | `String` | The file's URI, its workspace folder's URI (`''` outside the workspace), and its path relative to the workspace folder, `/` separated (the file name alone outside the workspace). |
| `language` | `String` | The language ID the object was read as. |
| `start`, `end` | offsets | The definition: the whole statement, CDS definition or JSON property. |
| `nameStart`, `nameEnd` | offsets | The name as written (quotes included); the name of an object named by its file is offset `0` – `0`. |

| `Column` field | Meaning |
| :--- | :--- |
| `name` | Normalized column name. |
| `type` | The declared type as written, inner white space collapsed to one space (`DECIMAL(15, 2)`, `String(100)`); `''` when unknown (view columns). |
| `key` | Part of the primary key (`PRIMARY KEY` on the column or in the table constraint, CDS `key`, Classic `pkcolumns`). |
| `notNull` | `NOT NULL`, `PRIMARY KEY`, CDS `not null`, Classic `nullable = false`. |
| `nameStart`, `nameEnd` | The column's name in the file; absent when it comes from a string (Classic `query`). |

| `Parameter` field | Meaning |
| :--- | :--- |
| `name` | Normalized name. |
| `written` | The name as written, without the double quotes of a delimited name (for messages). |
| `mode` | `IN` (also when not written), `OUT`, `INOUT`. |
| `type` | As written, collapsed like `Column.type`; `TABLE (...)` keeps its column list. |
| `hasDefault` | The parameter has a `DEFAULT` value (it may be left out of a call). |
| `order` | `{ items?, positions? }`: an `OUT` or `INOUT` parameter of a procedure that its body assigns once from a sorting query (§2.7). |

### 1.2 Store

`SchemaIndex` holds the objects per file. `set(file, objects)` replaces the objects of a file, `delete(file)` removes them, `objects()` lists them all in file order. A file is read again whole; the index never patches part of a file.

---

## 2. Indexed Files

> Source: SAP HANA Developer Guide, "SAP HANA Repository Packages and Namespaces" § Package Naming Conventions
> Source: SAP HANA HDBTable Syntax Reference, "Table Configuration Syntax", "Reusable Table Structures", "SQL View Configuration Syntax", "Synonym Configuration Syntax" § Synonym Location, § target, § schema
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Synonyms (.hdbsynonym and .hdbsynonymconfig)" § Example Artifact Code
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "Library Members" § Access Mode

| Language | Form | Objects |
| :--- | :--- | :--- |
| `hdbtable` | DDL `[XSA]` `[HDI]` `[CLOUD]` (also `[XSC]` 2.0 DDL tables) | one `table` |
| `hdbtable` | Classic key-value `[XSC]` (`isKeyValueArtifact`) | one `table`, named by its file (§3.2) |
| `hdbview` | DDL | one `view` |
| `hdbview` | Classic key-value `[XSC]` | one `view`, named by its file |
| `hdbtabletype` | DDL `TYPE <name> AS TABLE (...)` | one `tableType` |
| `hdbstructure` | Classic key-value `[XSC]` | one `tableType`, named by its file |
| `hdbprocedure` | routine header | one `procedure` |
| `hdbfunction`, `hdbtablefunction`, `hdbscalarfunction` | routine header | one `function` |
| `hdblibrary` | `LIBRARY <name> ... BEGIN <members> END` | one `library` |
| `hdbcds` `[XSA]` `[HDI]`, `hdbdd` `[XSC]` | CDS | one `table` per `entity`, one `view` per `view` |
| `hdbsynonym` | JSON | one `synonym` per top-level property |
| `hdbsynonymconfig` (also `.hdbsynonymtemplate`) | JSON | no object; the targets of §2.6 |

A file whose text does not start the expected way gives no object. An extractor never throws; a file it cannot read gives no object.

### 2.1 DDL tables, table types and views

```ebnf
table      ::= [ "CREATE" ] { table_mod } "TABLE" name ( "(" element { "," element } ")" | "AS" "(" query ")" | "LIKE" name ) ... ;
table_type ::= [ "CREATE" ] "TYPE" name "AS" "TABLE" "(" element { "," element } ")" ... ;
view       ::= [ "CREATE" ] "VIEW" name [ "(" column_name { "," column_name } ")" ] "AS" query ... ;
element    ::= column_name type_text { column_constraint } | [ "CONSTRAINT" name ] table_constraint ;
```

- `table_mod` is any of `COLUMN`, `ROW`, `GLOBAL`, `LOCAL`, `TEMPORARY`, `VIRTUAL`, `HISTORY`, `FUZZY`... as `HDI_ROOT_TARGETS` lists them for the language.
- **Column type:** the tokens after the name up to the first column constraint word at depth 0: `NOT`, `NULL`, `DEFAULT`, `PRIMARY`, `UNIQUE`, `REFERENCES`, `GENERATED`, `COMMENT`, `CONSTRAINT`, `CHECK`, `CS_*`, `AS` (a calculated column), `WITH`, `HIDDEN`, `CLIENTSIDE`, `MEMORY`, `PAGE`, `NO`, `FUZZY`, `SCHEMA`, `UNLOAD`, `NUMA`.
- **Keys:** `PRIMARY KEY` after a column; `[CONSTRAINT <n>] PRIMARY KEY [<index_type>] (<columns>)` as an element.
- **View columns:** the column list after the name when written; otherwise the select list of the outermost query (the first query of a `UNION`): an item's `[AS] <alias>`, else the last name part of an item that is a plain name (`t.c` gives `C`). `*`, `t.*` and an expression without alias set `columnsComplete` to `false`. A `WITH` clause before the query is skipped.

### 2.2 Classic key-value artifacts `[XSC]`

| Language | Keys read |
| :--- | :--- |
| `hdbtable`, `hdbstructure` | `table.schemaName`; `table.columns` (`name`, `sqlType`, `length`, `precision`, `scale`, `nullable`); `table.primaryKey.pkcolumns` |
| `hdbview` | `schema`; `query` (the string value, read as a view's query, §2.1) |

The type is `sqlType`, followed by `(<length>)` or `(<precision>, <scale>)` / `(<precision>)` when given. Column names of `table.columns` are taken as written (they are created quoted); the names of a `query` are SQL and normalize as §3.1.

### 2.3 Routines and libraries

- The header is read by `parseRoutineHeader` (`sql-header.ts`). The name is the object reference after the kind word; a schema part sets `schema`. `DEFAULT SCHEMA` does not set `schema`.
- **Parameters:** each top-level comma-separated item of the parameter list is `[IN | OUT | INOUT] <name> <type> [DEFAULT <value>]`. An item that does not read so is left out, and `parametersComplete` is `false`; so it is for a name given twice, a list with `##` conditional compilation, and a list without its `)`.
- **Functions:** `RETURNS TABLE (<columns>)` gives `returns: 'TABLE'` and `columns`; `RETURNS <table type>` (`sql-sqlscript.md` §4.1b) gives `returns: 'TABLE'` and `returnTableType`, without `columns`; `RETURNS <name> <type> {, ...}` or `RETURNS <type>` gives `returns` as written.
- **Libraries:** each member header in the body (`[PUBLIC | PRIVATE] PROCEDURE | FUNCTION <name> (...)`) gives a member with its parameters and access mode (`PUBLIC`, `PRIVATE`, or `null` when not written). Member variables are not recorded.

### 2.4 CDS `[XSC]` `[XSA]` `[HDI]`

```ebnf
cds_file   ::= [ "namespace" path ";" ] { "using" ... ";" } definition ;
definition ::= { annotation } ( "context" id "{" { definition } "}" [ ";" ]
                              | "entity" id "{" { element } "}" [ technical_config ] [ ";" ]
                              | "view" id "as" "select" "from" ... "{" select_item { "," select_item } "}" ... ";"
                              | other ... ";" ) ;
element    ::= { annotation } [ "key" ] [ "virtual" ] [ "masked" ] id ":" type_text { element_option } ";" ;
```

- **Name:** `<namespace>::<context>.<...>.<entity>` (`namespace` `''` when the file declares none). The catalog writes CDS names this way: `sap.test.hana.db::myContext.myEntity`.
- **Schema:** `@Schema: '<name>'` before the outermost definition `[XSC]`.
- **Columns:** each element except `virtual` elements and associations (`Association`, `Composition`). The type is written up to the first of `not`, `null`, `default`, `generated`, `=`, `;` at depth 0. CDS types are kept as written (`String(100)`); structured element types are not expanded.
- **View columns:** the items of the projection list in braces, named as in §2.1 (`as <alias>`, else the last path step).
- `type`, `table type`, `AccessPolicy` and other definitions are skipped.

### 2.5 Names from the file `[XSC]`

> Source: SAP HANA Developer Guide, "SAP HANA Repository Packages and Namespaces" § Package Naming Conventions

A Classic key-value table, structure or view does not write its name: the catalog name is `<package>::<file base name>`, and the package is the dotted path of the repository folder. The index sets `namespace` to `null`, `name` to the base name (as written, not upper-cased), and keeps `path`. §3.2 resolves the package.

### 2.6 Synonyms

| JSON | Field |
| :--- | :--- |
| top-level property name | the synonym's full name (`<namespace>::<name>` or a plain name) |
| `target.object` | `target.object` |
| `target.schema` | `target.schema` (absent: the object is in the container, §3.3) |
| `target.database` | `target.database` |
| `target.logical_schema` | `target.logicalSchema` |
| `schema` (property of the synonym) `[XSC]` | `schema`: the schema the synonym is created in |

A target in a `.hdbsynonymconfig` replaces the target that the `.hdbsynonym` declares for the same name. The first configuration in file order wins when several configure one name.

### 2.7 Sorted results

> Source: SAP HANA Performance Guide for Developers, "SQLScript Optimizer" § Procedure flattening, "SQLScript Inlining Feature"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Sorted Table Variables"

`order` records that an object's result comes from a query with an `ORDER BY` at its own level. SAP HANA does not keep that order for a query that reads the object (`performance-rules.md` `HANA-PERF-020`), so the row order rules of another file read it (`HANA-LINT-009` ordered sources, `HANA-PERF-020` trigger 5). Query level, outermost query, statement prefix and the table variable conditions are those of `HANA-PERF-020`. A `TOP` or `LIMIT` in the sorting query does not matter here.

| Object | `order` is set when |
| :--- | :--- |
| `view` (DDL, Classic `query`) | the outermost query of the view has an `ORDER BY`. |
| `view` (CDS) | the view has an `order by` at its own bracket depth, after the projection list. |
| `function` with `returns: 'TABLE'` | the body has exactly one `RETURN`, and it is `RETURN <query>` whose outermost query has an `ORDER BY`, or `RETURN :<t>` where `<t>` is a table variable as in `HANA-PERF-020` trigger 4: assigned once, in the routine's scope, from such a query, with no positional read. |
| `OUT` or `INOUT` parameter of a procedure or a library member procedure | the body assigns it with `<p> = <query>` whose outermost query has an `ORDER BY`, and does not write it anywhere else (another assignment, an `INTO` target, a `CALL` output, a cell) or read it positionally. |

`items` is the text that a query reading the object writes after `ORDER BY` to get the same order: the source's `ORDER BY` items, separated by a comma and a space. It is set only when every item is a column name (a qualifier is dropped), optionally followed by `ASC` / `DESC` and `NULLS FIRST` / `NULLS LAST`, and the column is a result column of the object:

- **Without a column list** (a view without `(<columns>)`, a Classic `query`, a CDS view): the select list returns the column, as an output name (`[AS] <alias>`, or the last part of a plain name) or through a `*`. The item keeps its written text. In a CDS view the column must be a name of the projection list; it is written as an SQL name of the same letters (`"orderId"` for `orderId`, §3.1).
- **With a column list** (a view's `(<columns>)`, `RETURNS TABLE (...)`, a `TABLE (...)` parameter type): the select list has no `*` and as many items as the list, and exactly one select item has the column as its output name. The list's column at that position is written, as the list writes it.

A table function that returns a table type and an `OUT` parameter of a table type have no column list in the file, so `items` is absent. `positions` records instead `{ type, width, items }`: the table type as a reference (§3.2), the number of select items, and for each `ORDER BY` item the position of the one select item whose output name it is, with its `ASC` / `DESC` and `NULLS` text. It is absent when the select list has a `*` or an item names no select item, or more than one. A reader names the positions by the columns of the table type: every object of another file that the reference matches resolves, through synonyms (§3.3), to a table type whose columns are read in full, all with the same column names, as many as `width`. Each column is written as §3.1 reads it (`PLACED`, `"placedAt"`). Otherwise there are no items. The extractor reads a body for `order` only when the file's text has `ORDER BY`.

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

A reference can match several objects (the same name in two folders of an HDI project, or two files for one object). Features use the first in file order, and the definition lists all.

**Package of a file:** to write the name of an object named by its file (completion, hover), the index takes the package from the namespaces that files of the same workspace folder declare for their own folder: a CDS `namespace`, a routine or synonym name with `::`. A declared namespace whose parts are the last folders of its file's folder fixes the root: the folders above them are not in the package. Without such a file, the package is the whole folder path. The first declaring file in file order wins.

### 3.3 Synonyms

A reference that matches a synonym resolves to the synonym's target when it is in the index: `target.object` as a name, `target.schema` as a schema (absent: no schema). A synonym with `database` or `logicalSchema`, or a target the index does not hold, stays unresolved: features show the synonym itself and its target as written. A chain stops after 4 synonyms or at a synonym seen before.

Where the columns of a qualifier are read (§6.2 `<qualifier>.`, §6.4 column hover, §6.6 column definition), a table function with `returnTableType` and no `columns` stands for that table type when the reference resolves (through synonyms as above): its columns, column cards and column definitions are the table type's.

---

## 4. Building the Index

### 4.1 Discovery

- **Files:** every workspace folder, walked as `workspace-analysis.md` §2.1, with its exclusions (§2.3: `files.exclude`, `search.exclude`, `hanasql.analyze.workspace.exclude`) and the language mapping of §2.2 with `files.associations`. Only the languages of §2 are read.
- **Limits:** at most 20000 files over all folders; a larger file than 5 MiB, or a binary one, is skipped (`workspace-analysis.md` §2.4). No message: the index is silent.
- **When:** at activation, when `hanasql.sql.workspaceIndex` becomes `true`, when workspace folders change, when `files.associations`, `files.exclude`, `search.exclude` or `hanasql.analyze.workspace.exclude` change, and on `SAP HANA: Rebuild Workspace Index` (`hanasql.rebuildWorkspaceIndex`). A new build cancels the running one and replaces the whole index when it ends. Until then the previous index serves the features.
- **Pace:** files are read one after another, and the build yields to the event loop after each file.

### 4.2 Updates

| Event | Effect |
| :--- | :--- |
| An indexed file is created or changed on disk, and is not open | Read again 300 ms after its last event. |
| A folder is created on disk (made, moved or renamed into the workspace) | 300 ms after its last event, the folder is walked as §4.1 and its indexed files that are not open are read. A folder that arrives whole may report no event for the files in it: a renamed folder reports only itself, and on Linux the files written right after the folder is made can precede the folder's watch. |
| An indexed file is deleted | Its objects are removed. A deleted folder removes the objects of every file below it. |
| A document of an indexed language opens or changes | Its text replaces the objects of its URI 300 ms after the last change, read through the per-document cache (§5). Documents outside the workspace folders and untitled documents are indexed while they are open. |
| Such a document closes | A file of the workspace is read again from disk; any other document's objects are removed. |
| `hanasql.sql.workspaceIndex` becomes `false` | The index is emptied and the watcher stops. |

The watcher exists while the index is on, and ignores events for paths that discovery excludes, and for files that discovery maps to no indexed language.

### 4.4 Diagnostics

The SQLScript rules that read the procedure a `CALL` calls (`HANA-LINT-401` – `403`, `407`, `410`, `HANA-LINT-008`; `type-rules.md` §11.2), and the type model with the rules built on it (`HANA-LINT-407`, `408`, `410`, `411`): table types, `TABLE LIKE`, `ROW LIKE`, `LIKE <table>.<column>`, scalar functions and the columns of a query (`type-rules.md` §6.4, §8.2, §8.4), `HANA-LINT-413`, which compares a table type name that the index does not hold with the names it holds (`type-rules.md` §14), and the row order rules that read a sorted view, table function or called procedure output of another file (`performance-rules.md` `HANA-LINT-009` ordered sources, `HANA-PERF-020` trigger 5; §2.7), take the index as an optional input of the analyzer (`AnalyzerOptions.schemaIndex`, with `schemaIndexFile`, the key of the analyzed document, whose own objects the rules skip). Without it they read the file alone: the command line and the tests stay usable without VS Code.

| Event | Effect |
| :--- | :--- |
| An open document of a SQLScript language is analyzed | The analysis reads the current index while `hanasql.sql.workspaceIndex` is `true`. |
| Workspace analysis analyzes a closed file (`workspace-analysis.md` §3) | The same, with the file's URI as `schemaIndexFile`. Analyze Workspace first waits for a running build to end. |
| The index changes: a file read again, a file or folder deleted, an open document's objects replaced, a build ending, the index emptied | The names whose signature changed are announced: a procedure or function whose kind, namespace, schema, parameters (name, mode, type, default, `order`, read in full), return type (`returns`) or `order` differ; a library whose members differ, with the names of those members; a table, view or table type whose kind, namespace, schema, columns (names and types, read in full) or `order` differ, or that moves between a CDS and a SQL file; a synonym or synonym configuration whose target differs; and the synonyms, also through a chain, that lead to one of these names. Offsets, keys and `NOT NULL` do not count: an edit that moves a declaration is no change. |
| Names are announced | Every open document of a SQLScript language that names one of them is analyzed again, 200 ms later as after typing: a name of its text, after the last `::` and normalized (§3.1), or either part of a library member call (`lib:member`); or a name of its text that is close to one of them by the rule of `type-rules.md` §14.3, the same letters in another case included, since an object of a close name may give, change or take away a `HANA-LINT-413` suggestion. Every workspace result of a closed file that names one, or a close one, is analyzed again from disk, in the background (`workspace-analysis.md` §4). A name the text uses for something else (a variable, a column) only costs one more analysis. |

### 4.3 Settings

| Setting | Type | Default | Meaning |
| :--- | :--- | :--- | :--- |
| `hanasql.sql.workspaceIndex` | `Boolean` | `true` | Build the workspace schema index and use it in completion, hover, signature help, definition, document symbols, and the `CALL` checks and the types of other files in the diagnostics of open documents and of workspace analysis (§4.4). |

`hanasql.sql.enableIntelliSense` `false` turns the features off but keeps the index and its use in diagnostics.

---

## 5. Per-Document Cache

`DocumentCache` keeps values derived from one version of an open document, so the providers parse a document once per version.

- **Key:** the document's URI and version. A value of another version of the same URI is dropped when the new version is read.
- **Slots:** a slot is a named function of `(text, languageId, uri)`. `get(document, slot)` computes the slot once per version and returns the stored value afterwards. Slot in use: the objects of §2, read by index updates of open documents and by document symbols.
- **Size:** the 32 documents used last; closing a document drops its entry.
- **Cancellation:** a provider checks its cancellation token before it reads the cache and before it searches the index; a request cancelled by typing returns nothing. Index updates of open documents wait 300 ms after the last change (§4.2), so typing in a long procedure parses only after a pause.

The SQLScript symbol table (`sqlscript-symbols.ts`) is kept by a memo of the last four texts (`sqlScriptSymbolsOf`), so diagnostics, hover, definition, rename, references and highlight share one table per text.

---

## 6. Features

All features are gated by `hanasql.sql.enableIntelliSense` and `hanasql.sql.workspaceIndex`. Comments and strings suppress them as `sql-intellisense.md` §2.1. Local SQLScript symbols (`sql-intellisense.md` §8) and the schema-qualified names of the reference catalogs (§7 there: `_SYS_STATISTICS.`, `_SYS_AFL.`, `SAP_PA_APL.`, `SYS.`, `PUBLIC.`) come first: such a name is not looked up in the index. A bare name works the other way round: an index object hides the `SYS` view of the same name (§7.3, §7.4 there).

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
| `<schema>.` where `<schema>` is the `schema` of an indexed object | the objects of that schema of the kinds of the position (any kind outside an object position) | the name |
| `<qualifier>.` where the qualifier is an alias or an object name of the statement (§6.3) | the columns of the resolved object (§3.3) | the column name |

- **Reference text:** `<namespace>::<name>` when the namespace is not `''`, else `<name>`; written without quotes only when it is an undelimited identifier in upper case (`ORDERS`), otherwise in double quotes (`"demo.app::Orders"`). An object named by its file (§2.5) uses the package of §3.2.
- **Item:** label the reference text without quotes; kind `Struct` for tables, views, table types and synonyms, `Function` for routines, `Module` for libraries, `Field` for columns; detail `<kind> · <n> columns` (`<n>+` when `columnsComplete` is `false`, `<n> parameters` for routines) and the path; documentation the card of §6.4; filter text the name after `::` and the full name (inside a quote: `"` and the full name).
- **Prefix:** a typed word matches the start of the name after `::` or of the full name, ignoring case; a quoted prefix matches the start of the full name exactly.
- An object of a kind not allowed at the position is not offered. Objects with the same reference text are offered once. Workspace libraries come before the built-in libraries after `USING`.

### 6.3 Qualifiers and aliases

The statement around the cursor runs from the `;` (or `BEGIN`, or the start of the text) before it to the `;` after it, at any parenthesis depth. In it, each table reference in an object position of §6.1 (`FROM`, `JOIN`, `UPDATE`, `INTO`, `USING`, and the `,` of a `FROM` list) defines:

- its **alias**: `[AS] <alias>` right after the reference (after the argument list of a table function), where `<alias>` is an identifier that is not a word of the catalog roles `reserved` or `non-alias` (`sql-keywords.json`);
- its **name**: the last part of the reference, normalized.

A qualifier matches an alias first, then a name. The qualifier is normalized (§3.1) before the comparison.

### 6.4 Hover

On a reference in an object position, or on any reference whose name holds `::`, that resolves (§3.2), and on `<qualifier>.<column>` (§6.3) with a known column:

````text
```sql
TABLE "demo.app::Orders" (
  ID INTEGER NOT NULL,  -- key
  STATUS NVARCHAR(10),
  ...
)
```

_Workspace table_ · `src/Orders.hdbtable`
````

- Views and table types use `VIEW` / `TYPE ... AS TABLE`; `-- more columns not listed` closes a list with `columnsComplete` `false`; a view column without type has no type.
- Routines: `PROCEDURE <name>(<mode> <param> <type>, ...)`, functions with `RETURNS <returns>`, the `TABLE (...)` columns or the name of the returned table type.
- Libraries: `LIBRARY <name>` and one line per member that is not `PRIVATE`.
- Synonyms: `SYNONYM <name> FOR [<schema>.]<object>`, then the card of the target when it resolves.
- Columns: `<column> <type>` with `key` / `not null`, and `_Column of <reference>_`.

### 6.5 Signature help

Inside the parentheses of `<reference>(` where the reference resolves to a procedure or function of the index (through synonyms), or of `<library>:<member>(` / `<alias>:<member>(` where the library resolves through `USING <library> AS <alias>` or by name:

- one signature, labelled `<reference>(<mode> <name> <type>, ...)` (`<library>:<member>(...)` for a member, `PRIVATE` members excluded); each parameter labelled `<mode> <name> <type>`, documented `Has a default value` when it has one;
- the active parameter is the parameter named by `<name> =>` at the start of the current argument, otherwise the top-level comma count;
- a plain unquoted, unqualified name without `::` that is not after `CALL` yields to a built-in function of the same name; the reference catalogs (`sql-intellisense.md` §7.5) come first.

### 6.6 Go to Definition

On the positions of §6.4: the locations of every object the reference matches (§3.2), at their name (`nameStart` – `nameEnd`; an object named by its file opens at the start of the file). A synonym goes to the synonym and, when it resolves, its target. A qualified column goes to the column's name when its offsets are known, else to the object. Local SQLScript symbols keep their own definition (`sql-intellisense.md` §8).

### 6.7 Document symbols

The outline of a file of an indexed language lists its objects (§2): the object at `start` – `end` with its name as selection, children its columns (`Field`) or parameters (`Variable`), and the members of a library (`Method`). Kinds: `Class` for tables and views, `Struct` for table types, `Function` for routines, `Module` for libraries, `Interface` for synonyms. A file without objects has no symbols.

---

## 7. Module Boundaries

| Module | Imports | Exports |
| :--- | :--- | :--- |
| `schema-extract.ts` | analyzer and formatter parsers (pure) | `INDEX_LANGUAGES`, `extractSchemaContent({ text, languageId, file, root, path })` (objects, synonym configurations, the declared namespace), `extractSchemaObjects` |
| `schema-index.ts` | none (pure) | the model types, `SchemaIndex` (`set`, `delete`, `deleteUnder`, `keys`, `keysUnder`, `contentOf`, `version`, `objects`, `lookup`, `resolve`, `follow`, `synonymTarget`, `namespaceOf`, `withSynonymsOf`), `changedSignatureNames`, `normalizeNamePart`, `quoteNamePart`, `referenceText` |
| `document-cache.ts` | none (pure) | `DocumentCache`, `defineSlot` |
| `workspace-intellisense.ts` | the index, the SQL tokenizer, the keyword sets (pure) | `getWorkspaceCompletions`, `getWorkspaceHover`, `getWorkspaceSignatures`, `activeWorkspaceParameter`, `findWorkspaceDefinitions`, `workspaceDocumentSymbols` |
| `vscode-schema-index.ts` | `vscode` | discovery, watcher, open-document updates, the rebuild command, the providers' access to the index, `onDidChangeSignatures` (§4.4), `whenBuilt` (resolves once no build runs) |
| `sqlscript-callees.ts` | the index types, the SQLScript symbol table (pure) | `Callees`, `calleesOf`: the procedure a call calls (`type-rules.md` §11.2), and the index types of the table (`Callees.types`) |
| `sql-order-by.ts` | the index, the SQLScript symbol table and callees (pure) | `findSortedResults`, `sortedItemsText`: the facts of §2.7 for the extractor; `analyzeRowOrder` reads `order` of the sources of a query and of called procedures |
| `sqlscript-index-types.ts` | the index types, the SQLScript symbol table and typer (pure) | `IndexTypes`: table types, tables, views, scalar functions and the columns of a query for the typer (`type-rules.md` §6.4, §8.2) |
| `vscode-provider.ts` | `vscode` | passes the index to the analysis of open documents and analyzes them again on `onDidChangeSignatures` (§4.4); lends the index, `whenBuilt` and `onDidChangeSignatures` to workspace analysis (`vscode-workspace.ts`) |
| `intellisense-core.ts`, `providers.ts` | — | `SqlIntelliSenseOptions.schemaIndex` carries the index into completion, hover and signature help; `providers.ts` registers the definition and document symbol providers |

---

## 8. Out of Scope

- Relations (foreign keys, associations, view sources); a separate addition to this spec.
- Objects of `.sql` scripts (`CREATE TABLE` in a script), `.hdbmigrationtable`, `.hdbdropcreatetable`, calculation views, virtual tables, projection views, CDS `type` definitions and expanded structured CDS types.
- Columns without a qualifier (`SELECT | FROM t`), and column types of view columns.
- Cross-file diagnostics beyond the procedure a `CALL` calls, the types of `type-rules.md` §6.4 and the sorted results of §2.7 (§4.4).
- Rename of database objects (`sql-intellisense.md` §8.4 keeps its message).
- XSJS and XSDS completion of database objects.

---

## 9. Tests

`test/workspace-index.test.ts`, without VS Code:

- Extraction, positive and negative per language of §2: names, schema, namespace, columns with types, keys and `NOT NULL`, `AS SELECT` / `LIKE` tables without columns, view columns with aliases, `*` and expressions, Classic key-value columns and keys, routine parameters with modes and defaults, table and scalar function returns, library members and access modes, CDS contexts, entities, views, `@Schema`, virtual elements and associations skipped, synonyms with every target field and the configuration override; broken files give no objects and do not throw.
- Names: normalization, `::` split, namespace and schema matching, file-named objects by folder suffix, the package from a declaring file, synonym resolution, chains and cycles.
- Store: `set` replaces, `delete` removes, the order of `objects()`.
- Cache: one computation per version, recomputed on a new version, the size limit, `delete`.
- Features: completion after each trigger of §6.1 and §6.2 (bare prefix, open quote with closing quote, schema, alias and table qualifiers, columns through a synonym), nothing in comments and strings, no workspace object outside object positions; hover cards; signature help with positional and named arguments and library members; definitions for objects, synonyms and columns; document symbols.
- The objects of `samples/` (without `samples/broken/`) are read without exceptions, and the samples' tables, views and CDS entities are found.

`test/call-index.test.ts`, without VS Code: the rules of §4.4 with the caller and the callee in separate files (procedures, synonyms, library members by alias and by name, `PRIVATE` members, functions, matches with one and with different signatures, lists not read in full, a procedure of the file first, the analyzed file's own objects skipped, no index); `parametersComplete` and `written`; the names `changedSignatureNames` and `withSynonymsOf` announce.

`test/index-types.test.ts`, without VS Code: the types of `type-rules.md` §6.4 with the declaring artifact in another file, positive and negative: a parameter and a variable of a table type (also through a synonym and with `SEARCH KEY`), a table type of two files, a table named as a type; `TABLE LIKE`, `ROW LIKE` and `LIKE <table>.<column>` of a table, a view without column types and a CDS entity; a table variable bound to an `OUT` table parameter of another file and of the same file; scalar functions with one return value, with several, a table function and a routine of the file of the same name; columns of a query, bare and qualified, and the uncertain ones of §8.2; the analyzed file's own objects; without the index. The `HANA-LINT-407`, `408`, `410` and `411` findings these types make possible. The names `changedSignatureNames` announces for column and return type changes, and the names a file reads (`indexNames`).

`test/type-name-rules.test.ts`, without VS Code: `HANA-LINT-413` (`type-rules.md` §14) in each position, positive and negative: a close name, an exact match, a name with nothing close, a name of another schema, namespaced, quoted and case-only names, a close namespace, a tie, a synonym and an object of another kind of the written name, a name the text creates, a table variable after `LIKE`, a candidate only in the analyzed file; the QuickFix text; without the index. The names a close object announces when it is added, removed or joined by a second as close, a name in another letter case, and an unrelated or short name, against the names the document reads (`readsAny`).

`test/row-order-index.test.ts`, without VS Code: `order` and `items` of §2.7 for each object kind, positive and negative: a `TOP` source, a second `RETURN`, a second write or a positional read of an `OUT` parameter, a column list, an item that is no result column, a table type and its `positions`. `HANA-LINT-009` and `HANA-PERF-020` trigger 5 with the consumer and the source in separate files: a view, a CDS view, a table function and a synonym read under `TOP`, `LIMIT`, `STRING_AGG` and `ROW_NUMBER`, with the QuickFix text, also through the columns of a table type; a called procedure's output of another file and of the same file, read by queries, by an order-dependent query, returned by a table function, read positionally and passed whole to another `CALL`. Silent with an `ORDER BY` of the consumer, a CTE of the same name, two sources of different order, a source in the analyzed file, and without the index. The names `changedSignatureNames` announces when `order` changes.

`test/host/workspace-index.test.ts`, in a VS Code extension host (`npm run test:host`), on a copy of the fixture workspace `test/fixtures/host-workspace/`. It covers the VS Code side of §4 through the registered providers:

- After activation the build fills the index: completion after `FROM` lists the tables and views of files that were never opened, read through `vscode.workspace.fs`.
- Go to Definition on a reference opens the defining file at the object's name; the outline of a `.hdbtable` lists the table and its columns.
- Editing an open document replaces its objects without saving; reverting and closing it restores the objects of the file on disk.
- A closed file changed, created or deleted on disk updates completion through the watcher; so do a folder created with files in it, a renamed folder, and a deleted folder.
- An open caller gets `HANA-LINT-410` for a procedure of a file it never opened, and is analyzed again when that file changes on disk, is edited without saving, and is reverted and closed.
- Analyze Workspace reports `HANA-LINT-410` for a closed caller; a change of its callee on disk updates the closed caller's result; a caller edited and closed keeps the finding of its file on disk (`workspace-analysis.md` §4).
- `hanasql.sql.workspaceIndex` `false` empties the index and removes the closed caller's finding; `true` builds the index again and brings the finding back.

The test changes files and settings of its copy only. It is a separate run from `npm test` because it starts VS Code; CI runs it in its own job under a virtual display.
