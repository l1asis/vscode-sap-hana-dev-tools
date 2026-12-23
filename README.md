# Developer Tools for SAP HANA

[![Visual Studio Marketplace Version](https://vsmarketplacebadges.dev/version/l1asis.sap-hana-dev-tools.svg)](https://marketplace.visualstudio.com/items?itemName=l1asis.sap-hana-dev-tools)
[![Open VSX](https://img.shields.io/open-vsx/v/l1asis/sap-hana-dev-tools?label=Open%20VSX)](https://open-vsx.org/extension/l1asis/sap-hana-dev-tools)

Language support for **SAP HANA XS Classic (XSC)**, **XS Advanced (XSA) / HDI**, and **SAP HANA Cloud**, all in VS Code and without a database connection.

Open a `.hdbprocedure`, `.hdbtable`, `.hdbdd`, `.xsjs`, or `.hdbrole` file and you get highlighting, formatting, error checking, completion, and migration help right away. Nothing to set up and no server to run.

![Formatting an untidy SQLScript procedure, fixing an SQL injection with a QuickFix, and converting an XS Classic table to HDI](docs/media/demo.gif)

## What You Get

| Feature | What it does |
| :--- | :--- |
| **Highlighting** | 115 file extensions, from classic repository artifacts to HDI and HANA Cloud SQL. |
| **Formatting** | SQLScript, CDS, `.xsodata`, classic key-value files, JSON configs, and roles. It never breaks a design-time artifact. |
| **Error checking** | Finds syntax errors as you type, many with a QuickFix. Also flags security and performance problems in SQLScript and XSJS. |
| **IntelliSense** | Completion, hover docs, and signature help for 564 built-in SQL functions, `SQLSCRIPT_*` libraries, and the XSJS `$` API. Rename, references, and go to definition for SQLScript variables, and for tables, views, routines, CDS entities and their columns across the workspace. |
| **Database diagram** | Draws the tables, views, table types and CDS entities of the workspace with their columns, keys, foreign keys, associations and view sources, offline; on request also the procedures, functions and libraries with what they read, write and call. Arrange it and save it in a file of the workspace. Exports to SVG, PNG and Mermaid. |
| **Migration** | Converts classic `.hdbtable`, `.hdbview`, `.hdbsequence`, `.hdbstructure`, `.hdbrole`, and `.hdbdd` files to HDI syntax. Tables, views, and sequences also convert back. |
| **New artifacts** | Creates a table, view, procedure, role, OData service and more from a template, with the right file name and namespace. |
| **Snippets** | Starter templates for procedures, functions, tables, CDS entities, roles, and XSJS queries. |

## Highlighting

* **Classic and HDI in one place:** `.hdbtable`, `.hdbview`, and `.hdbsequence` can hold either classic key-value syntax (`table.columns = [...]`) or HDI SQL DDL. The extension detects which one you have.
* **SQL inside strings:** The SQL in a classic `.hdbview` `query = "..."` or a `.hdbsequence` `reset_by = "..."` is highlighted as SQL.
* **HANA-specific SQL:** `CE_*` functions, `MAP_MERGE`, `APPLY_FILTER`, `SQLSCRIPT_*` library calls (`USING SQLSCRIPT_STRING AS lib; lib:split_to_table(...)`), vector types (`REAL_VECTOR`, `HALF_VECTOR`), and system DDL such as `CREATE JWT PROVIDER`.
* **R and GraphScript routines:** The body of a `LANGUAGE R` / `RLANG` procedure is highlighted as R, and a `LANGUAGE GRAPH` body highlights the GraphScript types and built-ins. When an R line `end` inside the body would end the R highlighting early, semantic highlighting colors the rest of the body as R. It needs semantic highlighting, which the default themes turn on; with another theme, set `editor.semanticHighlighting.enabled` to `true` for the SQL languages.
* **Semantic highlighting:** In SQL and SQLScript, parameters, variables, constants, table variables, cursors and conditions each get their own color. A column named `type`, `date` or `key` looks like a column, and `NULLS` / `LAST` split over two lines still looks like a keyword. Tables, views, table types, functions, procedures, libraries and sequences of your workspace have a token type each, so you can tell them apart:

  ```json
  "editor.semanticTokenColorCustomizations": {
    "rules": { "sqlView": { "italic": true }, "sqlTableVariable": "#4EC9B0" }
  }
  ```

  The types are `parameter`, `variable`, `sqlTableVariable`, `sqlCursor`, `sqlCondition`, `sqlTable`, `sqlView`, `sqlTableType`, `sqlFunction`, `sqlProcedure`, `sqlLibrary` and `sqlSequence`, and `sqlObject` / `sqlRoutine` for names that are not in the workspace. VS Code shows them when the color theme turns semantic highlighting on, as the built-in themes do, or with `"editor.semanticHighlighting.enabled": true`.
* **XS JavaScript:** `.xsjs` and `.xsjslib` highlight the HANA globals (`$.import`, `$.hdb`, `$.db`, `$.request`, `$.response`, `$.session`, `$.net.http.*`).

## Formatting

Press `Shift+Alt+F` to format the file, or select some lines and run **Format Selection**.

| Files | Formatted as |
| :--- | :--- |
| `.sql`, `.hdbprocedure`, `.hdbfunction`, and other SQL artifacts | HANA SQL & SQLScript, with configurable rules |
| `.hdbtable`, `.hdbview`, `.hdbsequence`, `.hdbschema`, `.hdbti`, ... (classic) | Classic key-value syntax |
| `.hdbdd`, `.hdbcds` | CDS |
| `.xsodata` | OData service definitions |
| `.hdbgrants`, `.hdiconfig`, `.xsaccess`, `.xsapp`, HDI `.hdbrole`, ... | JSON / JSONC, comments kept |
| Classic `.hdbrole`, `.hdbmigrationtable` | Their own formats |
| `.xsjs`, `.xsjslib` | VS Code's JavaScript formatter |

### Safe for HANA Artifacts

* **No stray semicolons:** HDI artifacts such as `.hdbprocedure` must not end in `;`. With `trailingSemicolon: "add"`, the formatter still adds none after the root statement.
* **Your names stay as written:** Case rules change keywords, functions, data types, and unquoted names only. Quoted identifiers (`"MyColumn"`), strings (`'text'`, `N'text'`, `X'00'`), and comments keep their exact text.
* **Opt out where you need to:** Wrap code in pragma comments to keep your own alignment:

```sql
-- hanasql-format off
SELECT   MANDT,   BUKRS,   BELNR   FROM "BSEG";
-- hanasql-format on
```

### Formatter Settings

Run **SAP HANA SQL: Open Formatter Settings** to see every option in the Settings UI, or add them to `settings.json`:

```jsonc
{
  "[hanasql]": {
    "editor.defaultFormatter": "l1asis.sap-hana-dev-tools",
    "editor.formatOnSave": true,
    "editor.tabSize": 2
  },
  "hanasql.format.keywordCase": "upper",         // "upper" | "lower" | "preserve"
  "hanasql.format.functionCase": "upper",        // "upper" | "lower" | "preserve"
  "hanasql.format.dataTypeCase": "lower",        // "upper" | "lower" | "preserve"
  "hanasql.format.identifierCase": "preserve",   // Applies to unquoted identifiers only
  "hanasql.format.maxLineLength": 100,           // 0 = disable line wrapping
  "hanasql.format.commaPosition": "leading",     // "trailing" | "leading"
  "hanasql.format.oneItemPerLine": ["select", "set", "groupBy", "columnDefinitions", "parameters"],
  "hanasql.format.embeddedQueryLayout": "hanging", // Queries after lt = ..., := or RETURN: "hanging" | "aligned" | "newLine"
  "hanasql.format.trailingSemicolon": "add",     // "preserve" | "add" | "remove"
  "hanasql.format.identifierQuotes": "removeUnnecessary",
  "hanasql.format.notEqualOperator": "<>"        // "<>" | "!="
}
```

## Error Checking & QuickFixes

The checks run offline as you type. Problems appear in the editor and the **Problems** panel. Each one carries a rule ID (such as `HANA-SEC-001`) that you can look up in the specs.

| Area | Examples | Setting |
| :--- | :--- | :--- |
| **Syntax** (`HANA-SYN-*`) | Unclosed strings, comments, and brackets. Unmatched `BEGIN`/`END` and `IF`/`END IF`. Misspelled keywords, with a typo fix. Clauses in the wrong order. Trailing commas in JSON. Broken XML tags. Covers SQL, SQLScript, CDS, classic files, JSON, XSJS, XML, and text-analysis rules. | `hanasql.analyze.syntax` |
| **Security** (`HANA-SEC-*`) | Dynamic SQL built by string concatenation instead of `USING` bind variables. `SQL SECURITY DEFINER` combined with dynamic SQL. Risky `$.db` and `$.response.setBody` use in XSJS. Overly broad `.xsaccess`, `.hdbrole`, `.hdbgrants`, and `.hdbrevokes` settings. | `hanasql.analyze.security` |
| **Performance** (`HANA-PERF-*`, `HANA-LINT-*`) | Legacy `CE_*` functions, cursor loops, `SELECT *` (with a QuickFix that writes out the columns when they are all known), DML inside loops, empty `EXIT HANDLER`s, unreliable `::ROWCOUNT`, variables read without `:` (a bare name in SQL may read a column, after `FROM` a table), tables that no join condition relates (a cross product), and row order that SAP HANA does not keep: an `ORDER BY` in a subquery or view, and `TOP`, `LIMIT`, `STRING_AGG`, `ROW_NUMBER` or the first or last row of a table variable (`:lt.id[1]`) that rely on it. With the workspace index this includes a sorted view, table function or procedure output of another file, and the cross product check knows which table an unqualified column belongs to and leaves out a lookup by a full primary or unique key. | `hanasql.analyze.performance`, `hanasql.analyze.variableColon` (`off` / `sql` / `all`) |
| **Configuration** (`HANA-LINT-2xx`) | `ALTER SYSTEM ALTER CONFIGURATION` with an undocumented key (with a typo fix), a value outside the parameter's range or list, the `SYSTEM` layer on SAP HANA Cloud, or a layer the parameter does not allow. | `hanasql.analyze.syntax` |
| **Writes** (`HANA-LINT-401` – `403`) | SQLScript code that writes to a `CONSTANT`, or changes an `IN` table parameter declared with `SEARCH KEY`, through an assignment, `SELECT`/`FETCH`/`EXEC ... INTO`, a table variable operation or a `CALL` output. A write to any other `IN` parameter is valid, because it changes only the routine's own copy, so `HANA-LINT-403` stays off until `hanasql.analyze.rules` gives it a severity. | `hanasql.analyze.syntax` |
| **Declarations** (`HANA-LINT-404` – `406`) | A SQLScript name declared twice in one block, declaration section or parameter list, a value assigned to a variable that no parameter or `DECLARE` in scope declares, and a condition in `SIGNAL`, `RESIGNAL` or an exception handler that no `DECLARE ... CONDITION` in scope declares, with a QuickFix for a misspelled condition. An assignment from a query, a table function or another table variable still declares a table variable, and nested blocks may hide outer names. | `hanasql.analyze.syntax` |
| **Value kinds** (`HANA-LINT-407`) | A SQLScript table variable, array or cursor used where a scalar value is expected: next to an operator, as a condition, as the value of a scalar variable or as an argument of a scalar function. A scalar after `FROM` or `JOIN`, in a table assignment or passed to a function that takes a table or an array. An index on a scalar, and a query assigned to a scalar variable. Named table types and routines of other files are read from the workspace index; without it they stay silent. | `hanasql.analyze.syntax` |
| **Literals** (`HANA-LINT-408`, `409`) | A literal default or assigned literal that the declared type of a SQLScript variable or parameter cannot hold: a string that is no number, a date or time that is none, a number outside the range of its type or with too many digits for a `DECIMAL(p, s)`, a string longer than the declared length, and a typed literal that does not convert (`TIME'...'` for a `DATE`). A quoted number for a numeric variable and a number for a string variable are valid, so `HANA-LINT-409` stays off until `hanasql.analyze.rules` gives it a severity; it offers a QuickFix that removes the quotes. | `hanasql.analyze.syntax` |
| **Procedure calls** (`HANA-LINT-410`) | A SQLScript `CALL` of a procedure or library member, declared in the same file or in another file of the workspace, whose arguments do not fit its parameters: too many or too few, a named argument the procedure does not have or that is given twice, a literal or expression for an `OUT` or `INOUT` parameter, a table variable for a scalar parameter or the reverse, and a value whose type SAP HANA does not convert to the parameter's (`TIME` for a `DATE`). Parameters with a default may be left out. A procedure of another file is read from the workspace index; when its name matches procedures with different parameters, or a `PRIVATE` library member, the call stays silent. A `CALL` at the top level of an `.sql` script is checked against a procedure of the workspace index too, unless the script creates, alters or drops that procedure itself; `?` markers, table names and client substitution variables (`&id`) stay unchecked. | `hanasql.analyze.syntax` |
| **Function arguments** (`HANA-LINT-411`) | A call of a built-in SQL function inside a SQLScript routine with a number of arguments that none of its documented forms takes (`ROUND` with four), or with a variable, column or literal whose type SAP HANA converts to none of the types the parameter accepts (a `TIME` for a `TIMESTAMP`). A column is checked when its type is known: from a table, view or table type of the workspace index or of the same script, or from a table variable. Forms with keywords (`TRIM(... FROM ...)`, `CAST(... AS ...)`) and types the guides leave open stay silent. | `hanasql.analyze.syntax` |
| **Inserts into table variables** (`HANA-LINT-412`) | A row added to a SQLScript table variable with `INSERT INTO :lt ... VALUES (...)` or `:lt.INSERT((...))` that does not fit the variable's columns: more or fewer values than columns, a column list that names a column the variable does not have or names one twice, and a value whose type SAP HANA does not convert to its column's (a `TIME` for a `DATE`). A literal that its column cannot hold is reported as for a variable (`HANA-LINT-408`). Only table variables whose columns are known are checked: declared with `TABLE (...)`, a table type or `TABLE LIKE`, or filled by a query, another table variable or a `CALL`. Tables, views, table types and procedures of other files are read from the workspace index, tables and table types that the script creates from the script. A variable that gets different columns in different places stays silent. | `hanasql.analyze.syntax` |
| **Table type names** (`HANA-LINT-413`) | With the workspace index, a table type name of a SQLScript parameter, variable or `RETURNS`, or the table after `TABLE LIKE` / `ROW LIKE`, that no file of the workspace defines but that is close to one that does: `"app::tt_ordrs"` for `"app::tt_orders"`, or `tt_lines` for a type created as `"tt_lines"`. A warning, since the object may still exist in the database; a QuickFix writes the indexed name. A name with nothing close to it stays silent: it may live in another container or schema. | `hanasql.analyze.syntax` |
| **Returned columns** (`HANA-LINT-414`) | A query or table variable that a table function returns, or that is assigned to an `OUT` table parameter, whose columns do not fit the declared table: a column under another name or in another letter case (`title AS ItemName` for a declared `"ItemName"`), an expression without an alias, and more or fewer columns. A QuickFix writes the declared name as the alias of a query. The declared names in another order are a warning. A named table type and the columns behind a `SELECT *` are read from the workspace index, or from the script that creates the type or table; when one of them is not known, the query stays silent. | `hanasql.analyze.syntax` |
| **Column names** (`HANA-LINT-415`) | A column in the select list, the `WHERE` clause or a join condition of a query that the table does not have: `prize` for `price`, `note` for a column created as `"Note"`, or a name that only the declared result has. Also the columns that `INSERT`, `UPDATE`, `UPSERT`, `MERGE` and `DELETE` name in the table they change: the column list, the left side of `SET`, the `WHERE` condition. Covers routines, views and scripts, with subqueries and joins. Tables, views, table functions and CDS entities of other files are read from the workspace index; the columns of `WITH` queries, subqueries, table variables and tables that the script creates also from the file itself. A QuickFix writes a column with a close name. When the query reads a table whose columns are not all known, a name that this table may have stays silent. | `hanasql.analyze.syntax` |
| **User-defined function calls** (`HANA-LINT-416`) | A call of a user-defined function whose arguments do not fit its parameters: a table function in a `FROM` clause or a scalar function in an expression, in a SQLScript routine, a view or an `.sql` script. Too many or too few arguments, a named argument the function does not have or that is given twice, a table variable for a scalar parameter or the reverse, and a value or column whose type SAP HANA does not convert to the parameter's (a `TIME` for a `DATE`). Parameters with a default may be left out. In a routine a function of the same file comes first; otherwise the function is read from the workspace index, through synonyms. When its name matches functions with different parameters, or a script creates, alters or drops it, the call stays silent; `?` markers, table names for table parameters, library members and client substitution variables stay unchecked. | `hanasql.analyze.syntax` |
| **Data type sizes** (`HANA-LINT-417`) | A data type with a size that SAP HANA rejects: a `VARCHAR`, `NVARCHAR` or `VARBINARY` column longer than 5000 or of length 0, a `DECIMAL` precision above 38, a scale above the precision. Covers `CREATE TABLE`, `ALTER TABLE` and table types in scripts and HDI files, the columns of classic `.hdbtable` and `.hdbstructure` files, routine parameters, `RETURNS`, `DECLARE` and `CAST`. In SQLScript a string may have up to 8,388,607 characters. CDS element types are not checked. | `hanasql.analyze.syntax` |
| **Table data** (`HANA-LINT-501` – `507`) | `.hdbtabledata` imports checked against the workspace index: a `target_table` that is a view, a synonym or a table in another schema, with a QuickFix that writes the table a synonym points to; a `file_name` that no `.csv`, `.properties` or `.tags` file of the workspace folder has (a warning), with a fix for a name in another letter case; keys of `column_mappings`, entries of `import_columns` and keys of the include and exclude filters that are no columns of the table, with a QuickFix for a close name; a mapping by header name without `"has_header": true` or with a name that the CSV header lacks, and a column number past the last column of the file; an import without `column_mappings` whose file has no header or header names that are no columns; and `import_columns` outside `import_settings`. The CSV header is read with the delimiter and quote character of `type_config`. Names the index does not know, tables whose columns are known in part, and files before the index has read the whole workspace stay silent. | `hanasql.analyze.syntax` |
| **HDI build plug-ins** (`HANA-LINT-601` – `603`) | A design-time file whose suffix the nearest `.hdiconfig` in its folder or above does not map to a build plug-in, so that it cannot be deployed; a QuickFix adds the entry to that `.hdiconfig`. Files without a `.hdiconfig` at or above their folder, such as XS Classic packages, stay silent, and so do files in excluded folders. In `.hdiconfig` itself, a suffix that is mapped to the plug-in of another suffix or to a name that does not exist, with a QuickFix, and a plug-in that your target platforms do not have. The first check reads the workspace index. | `hanasql.analyze.syntax` |
| **OData services** (`HANA-LINT-701` – `704`) | Columns that an `.xsodata` service names and its table or view does not have: in the `key`, `with`, `without` and `concurrencytoken` lists, in `aggregates`, and at the ends of an association or its link table, with a QuickFix for a close name. The tables, views and CDS entities are read from the workspace index, through synonyms; an object that the index does not hold, or whose columns are not certain, such as a calculation view, stays silent. Also association ends with a different number of columns, a second `with` or `without` list, and, as a warning with a QuickFix, a key column that the property list leaves out. | `hanasql.analyze.syntax` |
| **Calculation views** (`HANA-LINT-1xx`) | XML schema and graph errors in `.calculationview` and `.hdbcalculationview`. | `hanasql.analyze.calculationView` |
| **Migration** (`HANA-MIG-*`) | Classic-only code that will not deploy to HDI: `DEFAULT SCHEMA`, hardcoded `_SYS_BIC` schemas, `$.repo` calls, and file suffixes HDI renamed. `LANGUAGE R` / `RLANG` procedures when SAP HANA Cloud is a target platform. | `hanasql.analyze.migration` |
| **Style** (`HANA-STYLE-*`, off by default) | Mixed spellings as hints: `<>` next to `!=`, keywords, function names or data types in another letter case, and commas at the start of some lines and the end of others. `inconsistent` compares with the form most of the file uses, `formatter` with your `hanasql.format.*` settings; `formatter` also checks unquoted identifiers against `identifierCase`. Covers SQL files, the SQL in Classic views (`query`) and sequences (`reset_by`), and each section of a `.hdbmigrationtable`. Each hint fixes one spot or the whole file, so files stay tidy without format on save. | `hanasql.analyze.styleConsistency` (`off` / `inconsistent` / `formatter`) |
| **Naming conventions** (`HANA-STYLE-101` – `103`, off by default) | SQLScript parameters, local variables, constants, cursors and table types without the prefix of your convention, as hints. `importExport` is the scheme of SAP's sample applications (`im_` / `ex_` parameters, `lv_` / `lt_` locals, `c_` cursors, `tt_` table types); `hanasql.analyze.namingPrefixes` sets your own prefix per kind, such as `iv_` / `it_`. Local names get a QuickFix that renames every use; parameters don't, because callers in other files would break. | `hanasql.analyze.namingConventions` (`off` / `importExport` / `custom`), `hanasql.analyze.namingPrefixes` |

**Target platforms:** set `hanasql.targetPlatforms` to the platforms your workspace deploys to, such as `["xsc", "xsa"]` during a migration or `["hdi", "cloud"]`. Completion then offers only the keywords, data types, functions, schema objects and configuration parameters documented for those platforms. Hover and signature help still explain the others and add a note. With `cloud` as the only platform, `CE_*` functions become errors. With `xsc` as the only platform, the HDI migration hints are hidden. `xsa` works the same as `hdi`, because XS Advanced database modules deploy through HDI. The single-value `hanasql.analyze.targetPlatform` still works and is used when the list is empty. When both are left at their defaults, the extension looks at the workspace: `.xsapp` and `.xsaccess` files mean XS Classic, and `.hdiconfig` and `mta.yaml` files mean HDI or SAP HANA Cloud. Without such files, every platform is on.

**Single rules:** `hanasql.analyze.rules` turns a rule off or changes its severity, such as `{ "HANA-PERF-004": "off", "HANA-SEC-001": "error" }`. To silence one finding, put a comment above it: `-- hanasql-analyze-disable-next-line HANA-PERF-004` (`//` in JavaScript, CDS and classic files, `<!-- ... -->` in XML). Use `hanasql-analyze-disable` and `hanasql-analyze-enable` around a block, or `hanasql-analyze-disable-file` for the whole file. Comments inside strings never count. SQLScript's own `@AnalyzerSuppress('SAP.<RULE>.<CATEGORY>')` and `@pushscope(...)` / `@popscope()` pragmas work as well. Every problem offers QuickFixes to suppress it on its line, in its file, or in the workspace settings. HDI JSON files such as `.hdbgrants` and `.hdbrole` cannot hold comments, so they get only the settings fix.

### Analyze a Whole Workspace

The checks above run on open files. To see the state of a whole project, such as an exported XS Classic repository before a migration, run **SAP HANA: Analyze Workspace** from the Command Palette, or **SAP HANA: Analyze Folder** from a folder's context menu in the Explorer.

* Every SAP HANA file of the open folders is checked with your current settings and target platforms. The results stay in the **Problems** panel without opening the files. Open a file to get its QuickFixes.
* The **SAP HANA Analysis** output channel lists the problems per rule and per file, so you can size a migration without scrolling through the Problems panel.
* Folders in `files.exclude` and `search.exclude` are skipped, as are those in `hanasql.analyze.workspace.exclude` (by default `node_modules`, `.git`, `gen` and `mta_archives`). Set a pattern there to `false`, such as `"**/gen": false`, to include build output. `files.associations` decides which files count as SAP HANA files, as in the editor.
* A run stops after `hanasql.analyze.workspace.maxFiles` files (default 5,000) and can be cancelled from its notification. Files larger than 5 MiB and binary files are skipped and listed in the summary.
* Results stay up to date when you edit, save or delete a file, or change the analyzer settings. New and renamed files are picked up by the next run. **SAP HANA: Clear Workspace Diagnostics** removes the results.
* XSJS files get the extension's own checks only. The TypeScript errors you see in an open `.xsjs` file are not part of the workspace results.

## IntelliSense

**SQL & SQLScript:** completion for keywords, data types, and built-in functions. Hover and signature help for all 564 built-in functions. Hover on a data type shows its range, length or precision and its synonyms; hover on a keyword or system variable shows what it does and its usual syntax. Members of `USING SQLSCRIPT_*` libraries (`lib:member`). After `:`, the parameters, variables, table variables, loop variables, trigger transition rows and library variables that are visible at the cursor, each with its declaration. Hover over a variable, parameter, cursor, condition, or table variable anywhere in a body, its declaration included, to see its type, `CONSTANT`, its default or initial value, and the last assignment above. Keys and values in JSON and classic config files. Ini files, sections, keys, and values inside `ALTER SYSTEM ALTER CONFIGURATION`, with type, default, and allowed values on hover. Views of `_SYS_STATISTICS` and the PAL, APL, and BFL procedures after their schema (`_SYS_AFL.`, `"SAP_PA_APL".`), with columns or the parameter order on hover and in signature help. The system and monitoring views of `SYS` and the `DUMMY` table, with their columns on hover, after `SYS.` or `PUBLIC.` and also without a schema after `FROM` or `JOIN` (`FROM M_TABLES`). Where a statement reads one of these views, its columns are completed like those of your own tables, and hover on a column shows its type and unit; the list follows your target platforms. This also works through a `.hdbsynonym` whose target is in `SYS`, `PUBLIC` or `_SYS_STATISTICS`, the way HDI containers reach them. A project table of the same name comes first, and `hanasql.sql.systemObjects` set to `qualified` keeps them to `SYS.` and `PUBLIC.`.

**Workspace objects:** the tables, views, table types, procedures, functions, libraries, CDS entities, views and structured types, synonyms and sequences defined in the workspace files (HDI DDL including `.hdbmigrationtable`, `.hdbdropcreatetable`, `.hdbvirtualtable` and `.hdbprojectionview`, classic `.hdbtable` / `.hdbview` / `.hdbstructure` / `.hdbsequence`, `.hdbcds`, `.hdbdd`, calculation views, `.hdbsynonym` with `.hdbsynonymconfig`, and the `CREATE` statements of `.sql` scripts) are indexed in the background, without a database connection. Completion offers them after `FROM`, `JOIN`, `UPDATE`, `INTO`, `CALL` and `USING`, including inside a started `"...` name, and their columns after an alias or table name (`o.`), also through a synonym. Where a statement reads columns (the select list, `WHERE`, `ON`, `GROUP BY`, `ORDER BY`, `SET`, the column list of an `INSERT`), it also offers the columns of the statement's tables, `WITH` queries, subqueries and SQLScript table variables (`FROM :lt`) without a qualifier; a name that several tables have is inserted with its alias. After the `ON` of a join it offers the whole condition (`c.ID = o.CUSTOMER_ID`) when a foreign key or a CDS or SQL association connects the tables, and after `JOIN` the connected tables come first, each with its condition. View columns have the types of the columns they read, also from a system view, and `SELECT *` lists the columns of its tables. Hover shows an object's columns or parameters and the type of a column, signature help shows the parameters of a called procedure, function or library member, and Go to Definition (F12) opens the file that defines an object or column. Both also work on a sequence in `<sequence>.NEXTVAL`. Where a statement may take a value of a sequence (the select list of a query that is no subquery, the `VALUES` of an `INSERT`, the right side of `SET` in an `UPDATE`), completion offers the sequences and their synonyms as `<sequence>.NEXTVAL`, after the columns. The outline of an artifact or script lists its objects with their columns and parameters. An artifact comes before a script that creates the same name, and the checks do not rely on an object that a script changes or drops later. The checks of procedure calls read the parameters of procedures and library members of other files from the index, and an open file is checked again when a procedure it calls changes. In `.hdbtabledata` files, completion offers the tables of the workspace for `target_table` and the table's columns in `column_mappings`, `import_columns` and the filters; hover shows the table and its columns, and Go to Definition opens them. The same works for the names of objects in CDS models (`using`, association targets, view sources), calculation views, synonyms and their configurations, grants, roles, OData services, table imports and analytic privileges: Go to Definition opens the object or column, hover shows its card, and completion offers the workspace objects that fit the place, in its quoting. In a CDS model it offers the file's own entities and views and the names that `using` brings in, and the full names after `using`. Turn it off with `hanasql.sql.workspaceIndex`; **SAP HANA: Rebuild Workspace Index** reads the files again. The exclusions of `hanasql.analyze.workspace.exclude` apply.

**Rename and references of database objects:** Rename Symbol (F2) and Find All References work on tables, views, table types, procedures, functions, libraries, synonyms, sequences and CDS entities in all files of the workspace: SQL and SQLScript, CDS, classic `query` and `depends_on` values, synonym configurations, roles, grants, the data sources of calculation views, OData services (`.xsodata`), table data (`.hdbtabledata`), table imports (`.hdbti`), the secured models of `.hdbanalyticprivilege` files, and XSJS code: the SQL in its strings and the objects that `$importEntity`, `$defineEntity`, `$getEntity` and `$entity` name. The file is renamed too when it is named after its object, and each place keeps its quotes, schema and namespace. References that only may be the object wait for confirmation in the Refactor Preview: a name that another object has too, and names in dynamic SQL, which includes the SQL strings of XSJS code. A new name that another object has, or that would change how a statement is read, is refused. Renaming a parameter also updates the callers that pass it by name (`CALL p(iv_id => 1)`). The procedures, functions and variables of a library are found and renamed in the library and wherever other code names them (`util:get_rows(...)`, or `u:get_rows(...)` after `USING util AS u`); the library name or alias stays. An OData entity set that is named after its object gets `as "<old name>"`, so the service keeps its entity set. In XSJS code, TypeScript still renames JavaScript variables; a name in a SQL string also shows its card on hover and opens its definition.

**Files renamed or moved in the Explorer:** An XS Classic table, structure, view or sequence takes its name from its file and its package from its folder. When you rename or move such a file, or a folder that holds some, the names in all other files follow: `"demo.sales::ORDERS"` becomes `"demo.archive::ORDERS"` when the file moves from `demo/sales` to `demo/archive`. The entries of classic roles (`sql object demo.sales:P_LOAD.hdbprocedure`) and OData services (`"demo.sales/ORDERS.hdbtable"`) follow any file that they name. VS Code asks first and can show a preview; names that only may be the object always open it. When the new name belongs to another object, or the new folder is no package, the file is renamed and a warning says which references keep the old name. Turn it off with `hanasql.sql.updateReferencesOnFileRename`.

**Rename and references of columns:** Rename Symbol (F2) and Find All References also work on the columns of tables, views and table types and on the elements of CDS entities and views, from their definition or from any place that reads them: SQL and SQLScript, qualified or not, also through `WITH` queries, derived tables and table variables; keys, constraints, indexes and foreign keys; `INSERT` column lists and `SET`; CDS associations, their keys and `type of`; the column lists of classic `.hdbtable` files; dynamic SQL and the SQL strings of XSJS code, where a string names the table itself (`EXEC 'SELECT status FROM orders'`); the mappings, import columns and filters of `.hdbtabledata` imports, the `keys` of `.hdbti` imports, and the keys, ETags, property lists, aggregates and association ends of OData services; and the header of a CSV data file that an import without `column_mappings` maps by name. A view keeps its column names: `SELECT a FROM t` becomes `SELECT a_new AS a FROM t`, so code that reads the view stays as it is. Names that only may be the column wait for confirmation: where a table of the statement has columns that are not all known, where a SQLScript variable has the same name, where a view passes the column on through `*`, in strings, and in the header of a data file and the header names that read it. A new name that the table already has, or that would change how a statement is read, is refused. OData services can't keep the name of a property, so a warning names the services whose clients see the new name. Calculation views, analytic privileges and flowgraphs are not read yet: when such files contain the old name, a warning lists them after the rename.

**Call hierarchy of database objects:** **Show Call Hierarchy** (Shift+Alt+H) on a table, view, table type, procedure, function, library, synonym, sequence, CDS entity or calculation view lists its users (the views, routines, synonyms and calculation views that read or call it, and in turn their users) and what it uses, one level at a time and across the files of the workspace. Synonyms are levels of their own. A script, a trigger or a role that uses an object outside any definition shows as its file. Names the workspace does not define show as such, and an `EXEC` or `EXECUTE IMMEDIATE` whose text is built at run time is marked, since the objects it uses are not known.

**Database diagram:** **SAP HANA: Open Database Diagram** draws the tables, views, table types, CDS entities and calculation views of the workspace as an entity-relationship diagram, read from the same index and without a database connection. In the Explorer menu of a folder it opens the diagram of that folder. **SAP HANA: Show in Database Diagram**, in the editor and Explorer menus, shows the object at the cursor and the objects it is related to. Each box lists the columns with their types, marked `PK`, `FK` and `NN` (`NOT NULL`); a long list folds after 10 columns. Foreign keys, managed and unmanaged CDS and SQL associations and the objects a view reads each have their own line style, and hovering a line shows its columns or `ON` condition. The cardinality sits at both ends of a relation, as crow's foot marks or as text such as `0..1` (`hanasql.diagram.cardinality`), and only where the files declare it: a nullable foreign key column references zero or one row, a `NOT NULL` one exactly one. Related objects are laid out from left to right, and the parts of the diagram that are not related to each other sit side by side in rows, so the whole diagram fits the screen. Lines run at right angles, curved or straight (`hanasql.diagram.lines`). They meet the side of a box, or, with `hanasql.diagram.lineEnds` set to `column`, the rows of the columns they join: the lines that end at one column share a trunk that branches into a line per relation, each with its own cardinality. The toolbar switches all three for a diagram. A system view that a view reads, such as `SYS.TABLES` or `M_TABLES`, also through `PUBLIC` or a synonym, has a gray box of its own with the columns of the target platforms, folded until you click its header or `▸` row; **System views** in the object filter hides them. Any other name that the workspace does not define, such as a table of another container, a synonym whose target is elsewhere or a `_SYS_BIC` view, is a dashed placeholder box. A `+n` badge on a box shows its related objects that are hidden, and clicking it brings them in, one step at a time. Filter by folder, name, object kind and relation kind, find an object by name, zoom, pan and fit. Clicking a box, a column or a line shows its definition in a preview editor while the diagram keeps the focus, as a click in the Explorer does; a double-click or `Enter` opens it. The diagram follows your edits while it keeps its zoom. The diagram can be used from the keyboard (arrow keys, Enter, Space, `E`) and follows the light, dark and high-contrast themes. **Export…** saves the picture as SVG, or as PNG at twice its size for chats, tickets and slides that take images only, or an `erDiagram` for documentation and pull requests as Mermaid or as Markdown with a `mermaid` code block: the file type you choose picks the format. `hanasql.diagram.maxNodes` (default 1000) limits how many objects one diagram draws; when more match, **Show All** draws them all in that diagram, and **Change the Limit** opens the setting.

**Code in the diagram:** check **Routines** to add procedures, functions and libraries, with a line to every object they read, write or call and to the types of their parameters. A thick red line marks what a routine writes, and a routine that reads and writes a table has one line that says both. The box of a routine lists its parameters, that of a library its public members, folded until you click its header; a double-click opens the file. The mark `dynamic SQL` says that the routine builds SQL at run time, so the diagram may miss objects that it uses. **Routines** is unchecked by default, so a diagram shows the data model alone and saved diagrams stay as they are. **Show in Database Diagram** on a procedure, function or library checks it and shows the routine with the objects it uses.

**Saved diagrams:** a diagram opens in **View** mode, where a click shows an object, a double-click opens it and a drag pans. In **Arrange** mode a click selects a box, `Ctrl`+click adds more, `Shift`+drag on the background selects the boxes inside a rectangle (`Ctrl`+`Shift`+drag adds them), and `Ctrl`+`A` selects them all. A double-click still opens a box, and dragging a box, or the title of a group, moves it; `Alt`+arrow keys move the selection. **Hide** (`Delete`) takes objects out of the diagram, **Columns** (`C`) folds a box to its header, and **Group…** (`G`) frames objects under a name. **Auto Layout** drops the positions you set and lays the diagram out again, and **Undo** and **Redo** (`Ctrl`+`Z`, `Ctrl`+`Shift`+`Z`) step through the changes. **Save Diagram…** (**SAP HANA: Save Database Diagram**) writes the diagram to a `<name>.hanadiagram.json` file, by default in the workspace folder, never in the `src/` or `cfg/` folder of an HDI database module without asking. The file names objects by their qualified names and never changes an artifact, so it can be committed and shared. It opens in a diagram editor, where every change is an edit of the file with VS Code's undo, save and dirty state; **Reopen Editor With… → Text Editor** shows the JSON, checked by a schema. The file is written with sorted keys and one line per object, so moving an object changes one line of a diff. When the workspace changes, an object that no longer exists keeps a dashed box at its place until **Remove Missing** drops it, and a new object that matches the diagram's filters is placed next to its neighbours.

**SQLScript symbols:** Rename Symbol (F2), Find All References, Go to Definition, and Document Highlight for parameters, variables, cursors, conditions, loop variables, and implicit table variables of a procedure, function, trigger, library member, or `DO` block, for the `REFERENCING` rows and tables of a trigger, and for the variables of a library. Go to Type Definition leads from a parameter, a variable or a `RETURNS` to the table type, table or view it is declared with, in the same file or in the workspace. Nested blocks are scoped, so an inner `DECLARE` keeps its own name. A rename that would make a name refer to a different variable is refused with the line it would change. Edits that might change behavior wait in the Refactor Preview: a bare name inside a SQL statement, which may be a column, a `:name` placeholder in dynamic SQL, and a public library variable that other code refers to by name.

**Parameter names:** inlay hints show the name of the parameter before each argument that a `CALL` passes by position (`CALL p_load(id: 1, et_rows: lt_rows)`), when the procedure is in the same file or in the workspace. Hover over a hint to see the parameter's direction and type. Set `hanasql.sql.parameterNameHints` to `all` to show them in calls of your own functions too, or to `none` to turn them off.

**Named arguments:** on a `CALL` that passes its arguments by position, the light bulb offers **Name the arguments**, which turns `CALL p_load(1, lt_rows)` into `CALL p_load(id => 1, et_rows => lt_rows)`. It is also the QuickFix of `HANA-PERF-018`. It appears when the procedure is in the same file or in the workspace and every parameter that the call leaves out has a default.

**Folding and Expand Selection:** SQL and SQLScript fold by structure, whatever the indentation: routines, `BEGIN ... END` blocks, `IF` branches, loops, statements, longer clauses and subqueries, comments, and `-- region` / `-- endregion`. **Expand Selection** (`Shift+Alt+→`) grows from a name to the expression, the clause, the statement, the block and the routine.

**String literals:** with the cursor inside a long string, the light bulb offers **Split string literal** (`'ab' || 'cd'`) and **Split string literal onto a new line**. On a chain of literals it offers **Join string literals**. Both appear only where the value stays the same: in dynamic SQL, assignments, declarations, `SIGNAL ... SET MESSAGE_TEXT` and existing `||` chains. The split falls at the cursor, except that it never cuts a `''` escape or a `:name` placeholder. A split `EXEC` string is still checked like a single literal.

**Expand `*` into columns:** on a `*` or `o.*` in a select list, the light bulb offers **Expand \* into columns**, which writes out the columns the `*` stands for: those of indexed tables, views, CDS entities and table functions, of `WITH` queries and subqueries, and of SQLScript table variables and table parameters. With several tables, every column takes its table's alias. A name gets quotes when it needs them or when the statement quotes its names, and the list follows your `hanasql.format` settings and the formatter's indentation. When it does not fit on the line, it goes one column per line, or, when `oneItemPerLine` leaves out `select`, it fills the lines as the formatter wraps them, so formatting afterwards changes nothing. The action is not offered when a column of the tables is unknown, so the expanded list always returns the same columns. On a list with several `*` items, **Expand all \* into columns** writes out all of them at once. On a `SELECT *` that `HANA-PERF-004` reports, the expansion is the preferred QuickFix of the warning, from anywhere on its squiggle: for a list with several `*` items, it expands all of them.

**Generate statements:** on the name of an indexed table, view, CDS entity, procedure, function, sequence or synonym, the light bulb offers **Generate SELECT for …**, and likewise `INSERT`, `UPDATE`, `DELETE`, `UPSERT … WITH PRIMARY KEY`, `CALL`, `GRANT`, `REVOKE` and `DROP`, each where it applies. The statement lists the columns, uses the key columns in `UPDATE` and `DELETE`, and names every parameter of a `CALL`. Its values, the grantee, the privilege and a schema the files do not name are tab stops, and it follows your `hanasql.format` settings. In a `.sql` script the statement goes after the current statement; from any other file it opens in a new SQL document. **SAP HANA: Generate SQL Statement…** in the Command Palette, and in the Explorer menu of a file that defines objects, does the same for any object of the index. `UPDATE` and `DELETE` need a primary or unique key, so that they change a single row.

**XSJS:** `.xsjs` and `.xsjslib` files are served as JavaScript by VS Code's own TypeScript service: completion for local variables and built-ins such as `Array` or `JSON`, hover with inferred types, go to definition, references, rename, and syntax errors. The `$` API, XSDS and XSUnit (`jasmine`, Mockstar) are typed without any setup, and hover shows their docs, deprecations, and which APIs XS Advanced (`@sap/xsjs`) does not support or runs differently.

* Works with the built-in TypeScript and with the TypeScript 7 extension (`js/ts.experimental.useTsgo`). Under TypeScript 7 the workspace must be trusted, and on the desktop `node` must be on `PATH`: TypeScript 7 runs this extension's XSJS converter with it. Without `node`, the extension's own XSJS features serve the files, and a warning says so.
* Every file has its own scope, as on the server, and no browser globals (`window`, `document`) are offered. A `jsconfig.json` / `tsconfig.json` that sets `lib` decides for itself.
* `hanasql.xsjs.dialect` tells XS Classic / `@sap/xsjs` scripts from `@sap/async-xsjs` ES modules; `auto` reads the nearest `package.json`. XS Classic's guarded `catch (e if ...)` is accepted. In `@sap/async-xsjs` files, the asynchronous XS API calls (`$.hdb.getConnection`, `executeQuery`, `commit`, `$.import`, ...) return Promises, so with `// @ts-check` a missing `await` shows up as a type error.
* Libraries loaded with `$.import("<package>", "<library>")` are found in the workspace (`<package as folders>/<library>.xsjslib`, nearest match first): completion and hover for their top-level functions and variables (a `var` inside a top-level `if` or `try` block counts too), and go to definition on the call, on `$.<package>.<library>` and on each member. A library that the workspace does not contain gets an information note (`HANA-LINT-010`); SAP-delivered `sap.*` packages are skipped.
* XS Data Services (XSDS) entities know your workspace: the strings of `$importEntity` complete its CDS namespaces, contexts and entities, and the table name of `$defineEntity` its tables and views. Hover shows the columns, and go to definition opens the file. The entity and its instances complete their fields, also through structures and associations (`order.customer.name`), and so do the keys of the objects you pass to `$get`, `$findAll`, `new Order({ … })` or `$project`. Associations added on import lead to the fields of their target, and the entity names of `$getEntity` and `$entity` complete and open like those of `$importEntity`.
* Run **SAP HANA XSJS: Configure jsconfig.json for Project-Wide XSJS Features** to include all `.xsjs` / `.xsjslib` files in a `jsconfig.json`, so references and rename reach files that are not open.
* Set `hanasql.xsjs.languageService` to `off` to keep TypeScript out of XSJS files. The extension's own completion, hover, signature help and lexical syntax checks then run instead, as they do when no TypeScript service is available.
* With TypeScript 7 enabled for all workspaces, its extension may warn once per session that our TypeScript server plugin will not load. That plugin serves only the built-in TypeScript; under TypeScript 7 the content mapper takes over, so the warning is harmless.

## Migrating Between XS Classic and HDI

Place the cursor in a classic artifact and open the QuickFix menu (`Ctrl+.`), or run a command from the Command Palette:

* **SAP HANA: Convert Artifact from XSC to HDI / XSA Syntax**
* **SAP HANA: Convert Artifact from HDI to XSC Classic Syntax**

| From | To | Direction |
| :--- | :--- | :---: |
| Classic `.hdbtable`, `.hdbview`, `.hdbsequence` | HDI SQL DDL | ⇄ |
| Classic `.hdbstructure` | HDI `.hdbtabletype` | → |
| Classic `.hdbrole` DSL | HDI JSON role | → |
| `.hdbdd` | `.hdbcds` | → |
| Renamed suffixes (`.calculationview`, ...) | HDI suffix (`.hdbcalculationview`, ...), when the content can stay as it is | → |

Comments are kept: they move into a header block when a file becomes SQL, and come back when you convert it back.

## Creating New Artifacts

Right-click a folder or an SAP HANA file in the Explorer and choose **New SAP HANA Artifact…**, or run **SAP HANA: New Artifact…** from the Command Palette or **File → New File…**. Pick the kind of artifact, type its name, and the file opens with a valid skeleton and the cursor on the first value to fill in. From a file, the new one is created in the same folder.

* **Kinds:** 16 for HDI, such as tables, views, procedures, functions, libraries, triggers, roles and grants, and 12 for XS Classic, from `.hdbtable` and `.hdbdd` to `.xsjs`, `.xsodata` and `.xsaccess`. The list follows `hanasql.targetPlatforms`, and the kinds for the platform of the folder come first.
* **Namespace:** in HDI from the nearest `.hdinamespace`, with its `append` or `ignore` rule. In XS Classic from the folder path; a file that declares its own namespace, such as an `.hdbdd`, shows where the packages start.
* **Pairs:** a synonym comes with its `.hdbsynonymconfig`, and a table data import with a CSV file. A CSV file that is there already is kept.
* **Build plug-in:** a warning tells you when the nearest `.hdiconfig` does not map the suffix, so that HDI could not deploy the file.

## Snippets

Type a prefix and pick the snippet: `hana-proc`, `hana-tfunc`, `hana-exit-handler`, `hdi-table`, `hdi-view`, `xsc-table`, `cds-entity`, `hdi-role`, `hdi-trigger`, `xsc-proc`, `xsodata-service`, `xsjs-hdb-query`, `xsunit-suite`, and more.

SQL completion also lists whole blocks right after the keywords: type `if` in a procedure body for `IF … END IF`, `IF … ELSE`, `IF … ELSEIF` and `IF … ELSEIF … ELSE`. There are blocks for loops, nested and autonomous blocks, cursor and condition declarations, handlers, `MERGE INTO`, `WITH`, `DO BEGIN … END` and `CASE` expressions. Each block is only offered where its code is valid, so declarations don't appear after the first statement and `DO` doesn't appear inside a body. Keywords follow `hanasql.format.keywordCase`. Set `hanasql.sql.blockSnippets` to `false` to turn them off.

## Supported File Types

The extension recognizes 115 file extensions across XS Classic, HDI, and SAP HANA Cloud.

<details>
<summary><strong>Show every file type and what it gets</strong></summary>

### 1. SQL, SQLScript & Procedural Artifacts

| Extensions | Support Details |
| :--- | :--- |
| `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbscalarfunction`, `.hdbtrigger` | Full HANA SQL & SQLScript grammar, procedural blocks, `CE_*` functions, and `SQLSCRIPT_*` library calls |
| `.hdbindex`, `.hdbfulltextindex`, `.hdbconstraint`, `.hdbvirtualtable`, `.hdbtabletype` | DDL highlighting and SQL formatting |
| `.hdbmigrationtable` | HDI migration table SQL plus `== version = N` / `== migration = N` header markers |
| `.hdbstructuredprivilege`, `.hdbstructuredfilter`, `.hdbresultcache`, `.hdbstatistics`, `.hdbsystemversioning`, `.hdbschedulerjob`, `.hdbremotetablereplica`, `.hdbcollection`, `.hdbcollectionindex`, `.hdbcollectionadjindex`, `.hdbfabricvirtualtable`, `.hdblibrary`, `.hdbprojectionview` | HDI headerless SQL artifacts (highlighted and formatted without requiring `CREATE`) |
| `.hdbapplicationtime`, `.hdbgraphworkspace`, `.hdbdropcreatetable`, `.hdbvirtualprocedure`, `.hdbvirtualfunction` | Specialized HDI SQL artifacts |

### 2. Data Modeling & CDS (Classic & XS Advanced)

| Extensions | Support Details |
| :--- | :--- |
| `.hdbtable`, `.hdbstructure` | Classic `table.columns = [...]` configuration syntax **and** HDI-style SQL DDL |
| `.hdbview`, `.hdbsequence` | Classic config syntax (with embedded SQL highlighting inside `query` and `reset_by` strings) **and** HDI SQL DDL |
| `.hdbdd` | XS Classic CDS (`namespace`, `context`, `entity`, `type`, `view`, associations, annotations, technical configuration) |
| `.hdbcds` | XS Advanced CDS (extends `.hdbdd` with `AccessPolicy`, `role`, `aspect`, `grant`, `extend`, `package ... depends on`, `$user`) |
| `.hdbschema`, `.hdbti`, `.hdbtid`, `.hdbtim` | Classic schema declarations (`schema_name = ...;`), Table Import (`import = [{ ... }];`), and legacy `.hdbtid` / `.hdbtim` definitions |

### 3. XS Classic Application Layer

| Extensions | Support Details |
| :--- | :--- |
| `.xsjs`, `.xsjslib` | Server-side JavaScript plus HANA `$` API globals (`$.import`, `$.db`, `$.hdb`, `$.request`, `$.response`, `$.net`, `$.session`) |
| `.xsodata`, `.xsxmla` | OData v2 (`service`, `navigates`, `aggregates always`, `concurrencytoken`, `cache-control`, exits) and XMLA service definitions |
| `.xsaccess`, `.xsapp`, `.xsappsite`, `.xsjob`, `.xssqlcc`, `.xsprivileges`, `.xssecurestore`, `.hdbsynonym` | Fault-tolerant XS JSON configuration (including `xscron` schedule expressions in `.xsjob` and Fiori launchpad `.xsappsite`) |
| `.xshttpdest`, `.xsoauthappconfig`, `.xsoauthclientconfig`, `.xsoauthclientflavor` | Outbound HTTP destination and OAuth configurations |

### 4. Security, Text Analysis & XML Models

| Extensions | Support Details |
| :--- | :--- |
| `.hdbrole` | Both XS Classic `role x::y { ... }` syntax and HDI JSON role definitions |
| `.hdbgrants` (also `.hdbsynonymgrantor`), `.hdbrevokes`, `.hdbroleconfig`, `.hdbsynonymconfig` (also `.hdbsynonymtemplate`), `.hdbpublicsynonym`, `.hdbvirtualtableconfig`, `.hdbfabricvirtualtableconfig`, `.hdblogicalschemaconfig`, `.hdbprojectionviewconfig`, `.hdbtabledata`, `.hdbeshconfig`, `.hdiconfig`, `.hdinamespace` | Schema-aware HDI JSON / JSONC configuration keys (with `//` comment support; `.hdiconfig` also highlights `"properties"` and `"tags"` plug-in keys) |
| `.hdbafllangprocedure`, `.hdblogicalschema`, `.hdbsysbicsynonym`, `.hdbvirtualprocedureconfig`, `.hdbvirtualfunctionconfig` | Specialized HDI JSON / JSONC configuration artifacts |
| `.hdbvirtualpackagehadoop`, `.hdbvirtualpackagesparksql`, `.hdbmrjob` (also `.hdbhadoopmrjob`, `.hdbrmjob`) | File icon only: Hadoop JARs and SparkSQL resources get no highlighting, formatting or syntax checks |
| `.hdbtextrule`, `.hdbtextinclude`, `.hdbtextlexicon` | Text analysis extraction rules (CGUL directives `#include`, `#lexicon`, `#define`, `#group`, `<STEM:x>`, `%(name)`) |
| `.calculationview`, `.hdbcalculationview`, `.attributeview`, `.analyticview`, `.analyticprivilege`, `.hdbanalyticprivilege`, `.hdbdecisiontable` (also `.hdbruldec`, `.decrule`), `.xswidget`, `.hdbtextconfig`, `.hdbtextdict`, `.hdbtextminingconfig` (also `.textminingconfig`), `.hdbsearchruleset` (also `.searchruleset`), `.hdbreptask`, `.hdbflowgraph` | Automatically associated with VS Code's XML grammar |
| `.procedure`, `.hdbflowgraphtemplate`, `.aflpmml`, `.dqconfig`, `.dataflow`, `.epmmodel`, `.epmquerysource`, `.halmscenario`, `.pvsscenario` | Older XS Classic XML models (XML highlighting) |
| `.proceduretemplate`, `.hdbtextbundle` | XS Classic procedure templates (SQLScript with `<Parameter>` placeholders) and UI text bundles |

### 5. Project Files

| Files | What You Get |
| :--- | :--- |
| `.hdiignore` | HDI Deployer ignore list opens as an ignore file |
| `undeploy.json` | HDI Deployer undeploy allowlist, validated against a JSON schema |

</details>

Renamed or HDI-unsupported XS Classic suffixes (`.searchruleset`, `.hdbtablefunction`, `.attributeview`, ...) show a `HANA-MIG-013` hint, with a QuickFix that renames the file where the content can stay as it is. The full list of suffixes and what each one gets is in [`docs/specs/artifacts/artifact-registry.md`](docs/specs/artifacts/artifact-registry.md).

## Roadmap & Feedback

Coming next: live connections to SAP HANA, `_SYS_REPO` / HDI activation from the editor, and a command-line analyzer for CI. See [ROADMAP.md](./ROADMAP.md) for the full plan.

Found a file that isn't highlighted, formatted, or checked correctly? Please [open an issue](https://github.com/l1asis/vscode-sap-hana-dev-tools/issues) and include a short snippet that shows the problem.

## License & Legal Notice

Distributed under the MIT License. See [LICENSE](./LICENSE) for more information.

The database diagram is laid out with the layered engine of [Mermaid](https://github.com/mermaid-js/mermaid) (MIT License), which the extension ships with its license notice.

The toolbar of the database diagram shows icons of [Codicons](https://github.com/microsoft/vscode-codicons) by Microsoft Corporation, licensed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/) (the icon font) and the MIT License (its style sheet). The extension ships them unchanged, with both licenses.

### Disclaimer & Trademark Notice

This extension is an independent, community-driven open-source project and is **not affiliated with, endorsed by, sponsored by, or supported by SAP SE** or any of its affiliates.

**SAP**, **SAP HANA**, **SAP HANA Cloud**, **XS Classic**, **XS Advanced**, and **SQLScript** are the trademarks or registered trademarks of **SAP SE** or its affiliates in Germany and in several other countries. Other product and service names belong to their owners. All of them are used in this project strictly for descriptive and nominative purposes to indicate compatibility and interoperability. The full list of names and owners is in [TRADEMARKS.md](./TRADEMARKS.md).
