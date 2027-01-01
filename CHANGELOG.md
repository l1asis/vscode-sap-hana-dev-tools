# Changelog

All notable changes to the **Developer Tools for SAP HANA** extension will be documented in this file.

## [0.52.0] - 2027-01-01

The database diagram can now show what is really in a connected database, not only what your files define. It also tells which columns a procedure or function reads and writes.

The diagram of a connected database was tried on SAP HANA 2.0 SPS 08, not yet on SAP HANA Cloud.

**Open VSX:** 0.50.0, 0.51.0 and this version come there later, because Open VSX has a problem with its publisher agreements at the moment. Until that is fixed, you can install the VSIX file from the [release on GitHub](https://github.com/l1asis/vscode-sap-hana-dev-tools/releases/tag/v0.52.0).

### Added

- **Diagram of a Connected Database:** right-click a schema or an object in the catalog and choose **Show in Database Diagram**. It [draws what is deployed](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/database-diagram#draw-a-connected-database), also objects that none of your files define. Only the catalog is read, and nothing in the database is changed.
  - **Schema or object:** a schema shows all its objects. A table, view or procedure shows what it is related to, also in other schemas, and **Whole Schema** goes on to the rest.
  - **Beside your files:** it has a panel of its own, so you can compare it with the diagram of your workspace. The mark `workspace` shows which objects your files define, too. A click on them opens the file.
  - **Same tools:** filter, arrange and export it as usual. **Refresh** reads the database again and keeps your arrangement. It can't be saved as a diagram file.
- **Columns of Procedures and Functions in the Database Diagram:** check **Routines** and point at a line to see [which columns](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/database-diagram#show-code) the code reads and writes in a table. Point at a column to highlight the lines of the code that uses it. The tooltip says so when the list may miss columns, such as with dynamic SQL.

### Fixed

- **Menu of Tables in the Catalog:** **Open Definition** and **Copy Name** were missing for tables since 0.51.0. They are back.
- **Database Diagram:**
  - **Narrow panels:** the last filters and buttons of the toolbar were cut off. They now move to the next line.
  - **SQL associations without a cardinality:** they were drawn as many to many. They are now many to one, as SAP HANA treats them.
- **Completion After `INSERT INTO`:** in a query in parentheses, such as `INSERT INTO t (SELECT … FROM a JOIN b …)`, a column that several tables have was inserted without its table, so its name was ambiguous. It now comes with the table or alias.

## [0.51.0] - 2027-01-01

You can now debug SQLScript: stop in a procedure, go on step by step and look at its variables. The plan of a query shows what makes it slow, without running it. All rows of a table or view can be written to a file, and a CSV file fills a table.

The new features were tried on SAP HANA 2.0 SPS 08, not yet on SAP HANA Cloud.

**Open VSX:** 0.50.0 and this version come there later, because Open VSX has a problem with its publisher agreements at the moment. Until that is fixed, you can install the VSIX file from the [release on GitHub](https://github.com/l1asis/vscode-sap-hana-dev-tools/releases/tag/v0.51.0).

### Added

- **SQLScript Debugger:** set a breakpoint in a procedure, function or library, choose **Debug SQL Console** in an SQL console, and run the `CALL`. It [waits at the breakpoint](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/debugger), and VS Code shows the line.
  - **Code:** breakpoints work in your files and in definitions from the catalog, also with a condition. Step over, into and out of procedures.
  - **Values:** see the variables, and the first 100 rows of a table variable.
  - **Other programs:** with a configuration in `launch.json`, the debugger also stops in the calls of an application.
  - **Undocumented interface:** SAP does not document how to debug SQLScript from other tools, so an update of the database can change it.
- **Plan of a Query:** **Explain Plan of Statement or Selection** shows [how SAP HANA would run a statement](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/query-plan), as a tree with the estimated rows and costs. The statement is never executed.
  - **What stands out:** cross products, and steps with a million rows or more.
  - **Queries of a procedure:** they can be explained in its file, without changing them first.
  - **Copy Plan:** copies the plan as text, for a ticket or a review.
- **Export of Tables and Views:** **Export Data…** writes [all rows](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/export-data) to a CSV, Excel, JSON or SQL file. Start it from the catalog, from a file in the Explorer or from a name in the editor.
- **Import of CSV Files:** **Import Data…** writes the [rows of a CSV file into a table](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/import-data), or replaces those with the same key.
  - **Before the import:** the form matches the columns, and lists the values that don't fit with their lines.
  - **All rows or none:** when the database refuses a row or you cancel, the table stays as it was.
- **Masked Columns:** when you see only masks such as `XXXX` in a column, the [data preview](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/data-preview#masked-columns) and the forms for export and import say so. An import asks before it replaces rows with values in such a column. The catalog marks every column that has a mask.
- **Cross Products and the Database (`HANA-PERF-023`):** with a connection, the check also knows the columns and keys of tables that only the database has, so findings can appear or go away. A QuickFix [looks for the cross product](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/query-plan#check-a-cross-product) in the plan of the query.

### Changed

- **Progress of Exports:** a longer export shows its share of the rows and the time that is left, when the number of rows is known. It ends early when the rest clearly does not fit on the disk.
- **Unsaved Files and Debuggers:** when a debugger starts while an SQL or SQLScript file is active, VS Code no longer asks you to save scripts that have no file yet. Your own value of `debug.saveBeforeStart` still counts.

### Fixed

- **Filters of the Data Preview:**
  - **Filter of a cell:** it did not find the row when the value was very long, a `BLOB` or a geometry. It now starts with **is not NULL** for such cells.
  - **Large tables:** **contains** and **starts with** could take many seconds on a table with millions of rows. They are now much faster.
  - **`24:00:00`:** this time is now accepted, also in the parameters of views.
- **Lost Connections:** a query or export could wait forever when the connection was lost. It now ends with a message.
- **Dates in the Form for `?`:** a day that does not exist, such as `2026-02-30`, now gets a clear message before the statement is sent.

## [0.50.0] - 2027-01-01

You can now run SQL on a connected database and read the results in a grid. An SQL console keeps its session for transactions and temporary tables, and a preview shows the rows of a table or view without any SQL. For XS Classic, you can download all packages at once, and a new guide page leads from an existing system to Git.

The new features were tried on SAP HANA 2.0 SPS 08, not yet on SAP HANA Cloud.

### Added

- **Run SQL:** `Ctrl+Alt+Enter` (`Cmd+Alt+Enter` on macOS) [runs](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/run-sql) the statement at the cursor or the selection in a `.sql` file. The menu of the run button runs the whole file.
  - **Results:** they open in a grid in the panel, which loads more rows when you scroll. A selection of cells can be copied, also as a Markdown table.
  - **Placeholders:** a form asks for the values of `?`, with the types from the database.
  - **Errors:** they are marked on their line, and the statements after them don't run.
  - **Safety:** a productive system asks before each statement that can change something. **Cancel** stops a statement, and the database rolls it back.
- **Export of Results:** save all rows or the selected cells as an [Excel workbook, CSV, JSON or SQL `INSERT` statements](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/run-sql#export-a-result). An export that fails or is cancelled leaves the old file as it was.
- **SQL Console:** an [editor for one connection](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/sql-console) that keeps its session, so temporary tables, session variables and the current schema last until you close it.
  - **Transactions:** each statement is committed by default. Turn auto-commit off to commit or roll back yourself. The status bar shows whether changes are waiting.
  - **History:** choose one of the last 200 statements to select it again.
  - **Privacy:** the text is not written to disk. `hanasql.console.keepText` keeps it after a restart, without encryption.
- **Data Preview:** **Preview Data** shows the [rows of a table, view or synonym](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/data-preview) in a tab. Open it from the catalog, from a name in the editor or from a file in the Explorer.
  - **Filter and sort:** the database does both, so they work on all rows and not only on those in the tab.
  - **Input parameters:** a form asks for the values of views that have them, also of calculation views.
  - **Open Query:** continues with the same query in an SQL console.
  - **Number of rows:** 1,000, or the value of `hanasql.preview.rowLimit`.
- **Download of Several or All Packages:** select [packages and files](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/xs-classic-repository#download-packages) of an XS Classic system in the **SAP HANA** view, or choose **Download Packages…** for all of them. Without an open folder, the extension asks for one.
- **Edit in Workspace:** opens a file of the XS Classic repository as a [local file](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/xs-classic-repository#edit-a-file) that you can change. It is downloaded if you don't have it yet, and a file that you have is never overwritten.
- **User Guide:** a new page leads [from an XS Classic system to Git](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/from-system-to-git), step by step. The page about [file types](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/file-types) now also says what you get for each one.

### Fixed

- **Missing Files of XS Classic Packages:** when you may not read a package but may read packages below it, **Download**, **Compare**, **Update** and **Activate Inactive Files** left those out without a word. They are now included, and a download names the packages that you may not read.
- **Slow Connections:** a login failed when the database took more than 5 seconds for its first answer, for example through a busy tunnel. The limit is now 15 seconds.

## [0.49.0] - 2026-12-29

The checks no longer report several lengths, index sizes and `CLOB` values that SAP HANA accepts. Three file types of XS Classic also get better support: `.hdbviewcache`, `.procedure` and `.halmscenario`.

The new limits were confirmed on SAP HANA 2.0 SPS 08. When SAP HANA Cloud is your only target platform, the limits of its guides still apply.

### Added

- **View Caches of XS Classic:** `.hdbviewcache` files have an icon, highlighting, Format Document, checks, completion and hover.
  - **Caches that are never created:** SAP HANA activates a file without `view` or without `"is_template": false`, but creates no cache. The hover cards explain this.
  - **Comments:** they are an error, because SAP HANA rejects them in these files.
  - **Migration:** `HANA-MIG-013` names `.hdbresultcache` as the replacement in HDI.
- **SQL in `.procedure` Files:** the SQLScript in the body of these XML files is now [highlighted](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/highlighting#sql-inside-strings-and-xml). The SQL checks do not read it yet.

### Changed

- **String Variables of Libraries (`HANA-LINT-417`):** one that is longer than 5000 is now an error when SAP HANA Cloud is not among your target platforms, because SAP HANA 2.0 rejects it.

### Fixed

- **False Errors in SQL and SQLScript:** these are no longer reported:
  - **Long types (`HANA-LINT-417`):** variables, parameters and `CAST` may have a length of up to 2,147,483,647. A `CAST` may also have the length 0.
  - **Indexes and `UNIQUE` constraints with many columns (`HANA-LINT-423`):** up to 1,000 are allowed. For a row table, the limit is still 16.
  - **`CLOB` and `NCLOB` variables (`HANA-LINT-410`, `412`, `416`):** they can be used where another LOB type is expected, such as `BLOB`.
- **`TIME` for a `TIMESTAMP`:** the message recommended `CAST`, which SAP HANA rejects as well. It now says that there is no conversion.
- **`.halmscenario` Files:** they contain JSON, but were highlighted and checked as XML. Format Document now works in them, too.
- **`CHR`:** highlighting, completion and hover no longer offer this function, because SAP HANA does not have it. `CHAR` returns the character of a code.

## [0.48.0] - 2026-12-28

A connection now does much more. Browse the schemas and objects of the database, use them in completion and hover, and deploy files to an HDI container. From the **Source Control** view, you can activate or deploy the files that you changed in Git. This version also fixes a crash of the JavaScript and TypeScript support of VS Code.

The new features for connections were tried on SAP HANA Platform only, not yet on SAP HANA Cloud.

### Added

- **Database Catalog:** expand a connection in the **SAP HANA** view to see the [schemas and objects](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/catalog) of the database, with their columns, parameters, keys and indexes.
  - **Work with an object:** open its definition, go to the file that defines it, or generate a SQL statement for it.
  - **Show in Catalog:** goes from a file or a name in the editor to the object in the database.
- **Database Objects in the Editor:** completion, hover and parameter hints also know the [objects that only the database has](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/intellisense#objects-of-the-connected-database), and so does the check for unknown columns (`HANA-LINT-415`). Your files always win, and the editor never logs in by itself. `hanasql.sql.databaseCatalog` turns this off.
- **HDI Containers:** the menu **SAP HANA HDI Container** of files and folders [deploys, compares and undeploys](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/hdi-deployment) them.
  - **Errors:** those of the container appear on their lines, also in other files that depend on yours. When a deployment fails, the container stays as it was.
  - **Undeploy:** a message first lists the tables whose data is lost and the other files that are undeployed as well.
  - **Whole modules:** when a module has `@sap/hdi-deploy` installed, you can run it from the same menu.
- **Git and SAP HANA:** the menu **SAP HANA** in the **Source Control** view keeps [Git and the database in step](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/git), for XS Classic and HDI.
  - **Activate or Deploy Changed Files…** compares the changed files with the database and sends the ones that you choose together, deleted files included. It asks before a table or column with its data is lost.
  - **Commit & Activate** and **Commit & Deploy** in the list of the **Commit** button do both in one step.
  - **Check before commits:** SAP HANA can check the staged files before each commit, also in a terminal. This is off until you turn it on.
  - **After a branch switch or pull,** a message offers the files that Git changed. `hanasql.git.askAfterSwitch` turns it off.
- **More Ways to Add Connections:**
  - **Service bindings and service keys:** **Add Connection from Service Binding…** reads a `default-env.json`, a `.env` or a service key. The passwords in a file stay there.
  - **SAP HANA studio:** **Import Connections…** takes over the systems of an exported landscape, without passwords.
- **Clauses for the Wrong Platform in OData Services:** an error for what only XS Advanced has, such as `limits` and `hints`, in a service for XS Classic (`HANA-LINT-705`), and for a `concurrencytoken` that the target platform rejects (`HANA-LINT-706`).
- **More Clauses of OData Services:** highlighting, checks and Format Document know `scopes`, `admindata`, `max_body_size`, `retain order` and others.
- **User Guide:** new pages about [working in a team](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/team-workflow), with sample pipelines, and about all [file types and their icons](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/file-types). The recordings are smoother, and four new ones show the features that need a connection.

### Changed

- **Labels of All Statements (`HANA-SYN-020`):** a label before any SQLScript statement is now an error, such as `l: SELECT ...` or `l: IF ... END IF l;`. Before, only those of blocks and loops were.
- **`etag` in OData Services (`HANA-SYN-021`):** now an error, because SAP HANA rejects it. A QuickFix writes `concurrencytoken`.
- **Faster Colors:** the first SQL file that you open gets its colors in about half the time.
- **Earlier Start:** the extension now starts when a folder with a `.hdiconfig`, `.xsaccess` or `.xsapp` file opens, so that the **Commit** button has its new entry. Before, it started with the first SAP HANA file.

### Fixed

- **Crash of the JavaScript and TypeScript Support:** VS Code could report that the JS/TS language service crashed 5 times, and turn it off for the window. This also happened in workspaces without XSJS files.
- **Members of Libraries:** SAP HANA accepts blanks around the `:`, as in `x = lib: v;` or `lib :v = 1;`. They are no longer reported as errors, and Rename and highlighting read them correctly.
- **Missing Objects in XS Classic:** when a file reads a table that does not exist, **Check** and **Activate** now mark its name instead of the first line.
- **OData Services:** Format Document wrote `5 mb` for `5mb`, which XS Advanced rejects. The `settings` block in completion offered `limits`, which XS Classic rejects.
- **Unreachable Tenant Databases:** the message now names the address that failed. Before, it could name the wrong port.

## [0.47.0] - 2026-12-27

The extension can now connect to SAP HANA. Save your databases as connections, then browse, download and compare the packages of the XS Classic repository, and check and activate files from the editor. A connection is optional: everything else still works offline. Many checks were also compared with a running SAP HANA 2.0 SPS 08 system and corrected, so files that have not changed can get new errors.

This version needs VS Code 1.82 or later. Before, it was 1.75.

### Added

- **Connections to SAP HANA:** add, test and edit [connections](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/connections) to SAP HANA Platform and SAP HANA Cloud, and select one for each file. So far, they were tried on SAP HANA Platform only.
  - **SAP HANA view:** a new view in the activity bar lists the connections. The status bar shows the one of the active file, in red when the system is productive.
  - **Passwords:** they are kept in the secret storage of VS Code, never in the settings. A refused login is not repeated by itself, because SAP HANA locks a user after several failures.
  - **Encryption:** TLS with a check of the certificate is on by default.
  - **Settings:** `hanasql.connections` holds the connections, and `hanasql.defaultConnection` names the one for files without a choice of their own.
- **XS Classic Repository:** work with the [repository](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/xs-classic-repository) of a system that has the SAP HANA REST API (`HANA_DT_BASE`).
  - **Browse and download:** the packages appear below their connection. A download lists the local files that it would overwrite and asks first.
  - **Compare and update:** a view shows which files changed in the workspace, in the repository or on both sides. **Update from Repository…** gets those that changed only in the repository.
  - **Check, activate, save and delete:** in the menu **SAP HANA Repository** of files and folders. The errors of the system appear on their lines, and when one file has an error, none is activated.
  - **Safety:** a newer version of someone else is not overwritten without asking, and a productive system asks before every change. Activate on save is off by default.
  - **Change lists:** when the system tracks changes, you choose the change list.
- **Folder of the Packages:** the setting `hanasql.repositoryRoot` names the folder where the packages of XS Classic start. New artifacts, completion and hover use it, too. Set it when the extension writes wrong package names.
- **Blocks in CDS, OData Services and Classic Roles:** completion offers whole blocks in these files, as it does in SQL. Examples are an association with both of its ends, a CDS view and a `catalog sql object` with its privileges. `hanasql.sql.blockSnippets` turns them off.
- **Structure of OData Services (`HANA-SYN-047`):** an error for a `settings` or `annotations` block in the wrong place, a second block of the same name, and a `;` where none can stand, such as after the `service` block. QuickFixes move the block or remove the `;`. A keyword in the wrong letter case, such as `SERVICE`, is an error, too (`HANA-SYN-021`).
- **Labels of Blocks and Loops (`HANA-SYN-020`):** an error for `l: LOOP ... END LOOP l;` and for a name after the last `END`, as in `END my_proc;`. SAP HANA rejects both. A QuickFix removes the label.
- **Undeclared Loop Variables (`HANA-LINT-405`):** an error for `FOR i IN 1..3 DO` when `i` is not declared, with a QuickFix that adds the declaration.

### Changed

- **Severity of Checks:** some findings now match what SAP HANA does:
  - **Errors instead of warnings:** a query that returns the declared columns in another order (`HANA-LINT-414`), and a column that one `SET` sets twice (`HANA-LINT-412`).
  - **Warnings instead of errors:** `OPEN` of a cursor that is open already (`HANA-LINT-426`), and an alias or variable that is too long (`HANA-LINT-424`).
  - **The same table or alias twice in `FROM` (`HANA-LINT-418`):** an error when a column is read with that name, otherwise usually a warning.
- **Loop Block in Completion:** the block for `FOR` over a range adds the declaration of its variable when it is missing.

### Fixed

- **Decimal Numbers:** numbers that start with the point, as in `SELECT .5` or `BETWEEN .5 AND .7`, were reported as an error, and Format Document wrote `THEN.5`. A word right after a decimal number, as in `1.5AS price`, is valid and now only a warning.
- **False Errors and Warnings in SQLScript:** two arrays compared in a SQL statement (`HANA-LINT-407`) and a `FOR` loop over an open cursor (`HANA-LINT-426`) are no longer reported.
- **Objects of Moved Folders:** when a folder was created and moved away at once, completion could go on offering the objects of a file that was open in the editor.

## [0.46.0] - 2026-12-26

Completion and hover cards now cover the keywords of CDS models, OData services and XS Classic roles, and the keys of many more JSON files. The extension also has a user guide, published as a website, and its settings are grouped by topic.

### Added

- **Keywords on Hover in CDS, OData Services and Classic Roles:** a card with the syntax and meaning of keywords in `.hdbcds`, `.hdbdd`, `.xsodata` and classic `.hdbrole` files. A name that looks like a keyword, such as the second word of `key key : Integer;`, does not get the card.
  - **CDS types:** the card shows the SQL type of the column, such as `NVARCHAR(100)` for `String(100)`, and its limits.
  - **CDS annotations:** cards for the annotation, the keys of its value and symbols such as `#ROW`.
  - **SQL functions in CDS:** a call such as `upper(name)` has the same card as in SQL.
  - **Privileges:** cards for the object and package privileges of a role.
- **Keyword Completion in the Same Files:** completion offers the keywords that can stand at the cursor, each with its card, and none where a new name is expected.
  - **CDS:** after the `:` of an element, the primitive types, the types of the file and those that `using` brings in. After `@`, the annotations, and after their `:`, the fixed values.
  - **Classic roles:** after the `:`, the privileges that fit the statement, such as `REPO.READ` for a package.
- **Keys of More JSON Files:** completion and hover of the keys and fixed values in `.xsjob`, `.xsprivileges`, `.xssqlcc`, the OAuth files of XS Classic, `.hdbsynonym`, `.hdblogicalschema`, `.hdbroleconfig`, `.hdbtabledata`, `.hdinamespace` and the `*config` files of HDI, among others.
- **User Guide:** a [website](https://l1asis.github.io/vscode-sap-hana-dev-tools/) with a page for each feature, short recordings, and an explanation of every check family and setting. The README is now a short overview that links to it.

### Changed

- **Settings by Topic:** the Settings editor shows the settings in seven groups, such as *Formatter*, *Checks* and *Database Diagram*, instead of one long list. The descriptions are shorter, and many link to the guide. Names, defaults and values are the same.
- **Language List:** *Change Language Mode* has a new entry, "SAP HANA Artifact Syntax Notation". It colors the syntax on the new hover cards.

### Fixed

- **Keys of Other Objects in Completion:** in `.xsaccess`, `.hdbgrants` and JSON `.hdbrole` files, some lists offered keys that belong to a different object, such as `pattern_mode` in `schema_privileges`. Now a key is offered only where it is allowed.

## [0.45.1] - 2026-12-26

Hover cards for keywords show the syntax that fits the place of the word, no longer that of another statement, and the syntax on all cards is fully colored. A link on the card leads to all other uses of the word.

### Added

- **All Uses of a Keyword on Hover:** when a word has several uses, its card has a link such as "Show all 22 uses", which adds the syntax of all of them to the card. Before VS Code 1.86, the card shows the list from the start.
- **More Hover Cards:** `INSERT`, `UPDATE`, `DELETE` and `SEARCH` of table variables, as in `:lt.INSERT(...)`, `NEXTVAL` and `CURRVAL` of sequences, and cursor attributes such as `cur::NOTFOUND`.

### Changed

- **GraphScript on Hover:** in the body of a GraphScript procedure or function, keywords such as `IF` and `WHILE` show their GraphScript syntax instead of the SQLScript one. Keywords in the body of an R procedure no longer have a card.
- **Places Without a Known Use:** when no known use of a keyword fits, as in unfinished code, the card says so and lists the uses of the word.

### Fixed

- **Syntax of Another Statement on Hover:** `UNLOAD` and `AUTO` in a table definition, `RESET` in a sequence and `SQL_ERROR_CODE` after `SIGNAL` are examples of words that showed the syntax of a different statement.
- **Names on Hover:** a column, alias or user named like a keyword, as in `SELECT type FROM t`, no longer shows the card of the keyword, data type or function.
- **Colors on Hover Cards:** optional parts such as `[WHERE <condition>]` and placeholders such as `<table>` were colored wrongly or not at all. The colors also apply to completion and signature help. For this, *Change Language Mode* has a new entry, "SAP HANA SQL Syntax Notation".
- **Function Signatures:** the signatures of 18 functions had misplaced brackets, a duplicate or descriptive text in them.
- **Colors in the Editor:** `ALTER SYSTEM STOP DATABASE` is colored to its end, `TO` in `GRANT CREATE SCHEMA TO u` no longer has the color of a name, and `TARGET TABLE` after a graph workspace has the color of a keyword.
- **Format Document:** `DATABASE` in `ALTER SYSTEM` statements gets the same letter case as the other keywords.

## [0.45.0] - 2026-12-26

Correct code gets far fewer false errors and warnings: valid clauses that were reported as syntax errors are now accepted, and many lint and performance rules leave alone code that they were wrong about. Hover cards say more: the types of a function call, the comments of tables and columns, the block that an `END` closes. New checks find data types that SAP HANA does not have, `NULL` for required columns, unfinished joins, and queries and loops that run slower than they need to. Files that have not changed can therefore get new errors and warnings.

### Added

- **Unknown Data Types (`HANA-SYN-046`):** an error for a data type that SAP HANA does not have, such as `MONEY` or `UUID` in a table definition or a `CAST`. For types with one clear counterpart, such as `INT8`, a QuickFix writes it. In a script for the data lake Relational Engine, which has some of these types, turn the rule off with `-- hanasql-analyze-disable-file HANA-SYN-046`.
- **`NULL` for Required Columns (`HANA-LINT-427`):** a warning for a literal `NULL` that `INSERT`, `UPSERT`, `REPLACE` or `UPDATE` writes to a `NOT NULL` column or a column of the primary key.
- **Slow Joins and Conversions:** new hints and information messages for queries, part of `hanasql.analyze.performance`:
  - **`HANA-PERF-024`:** a string column that is compared with a number, a date or a time, so that SAP HANA converts it for every row.
  - **`HANA-PERF-025`, `026`:** an outer join over a subquery with constants or calculated values, and an outer join that closes a cycle of join conditions.
  - **`HANA-PERF-027`:** tables that only a range or inequality comparison relates.
  - **`HANA-PERF-028`:** a `DISTINCT` without effect in the subquery of `EXISTS` or `IN`, with a QuickFix that removes it.
- **Row-by-Row SQLScript (`HANA-PERF-029`, `030`):** information about a row of a table variable that is written cell by cell, with a QuickFix that writes it in one step, and about a query that reads a table on every iteration of a loop.
- **Row-by-Row XSJS (`HANA-PERF-201` – `203`):** findings for loops that prepare the same statement again, change one row at a time or run a query on every iteration. The message for changes names the batch form of the API that the code uses.
- **Types of a Function Call on Hover:** the card of a function starts with the types of the call under the cursor, such as `ADD_DAYS(ORDER_DATE DATE, 5) -> DATE` or `SUM(AMOUNT DECIMAL(15, 2)) -> DECIMAL(18, 2)`. Types that the files do not tell are left out.
- **Comments of Tables and Columns on Hover:** cards show the comment of a table, view or column. It comes from `COMMENT` and `COMMENT ON`, descriptions in XS Classic files and modeled views, and `@Comment` or `@EndUserText.label` in CDS.
- **Your Own Functions in Expressions:** hover and Go to Definition work on a call such as `NET_PRICE(AMOUNT)` in a query. Before, the name needed a `::`.
- **Blocks on Hover:** on `END`, `ELSE`, `THEN` and `WHEN`, the card names the block that the word belongs to and its line, such as `IF :lv_count > 0`, line 12.

### Changed

- **Hover Cards:**
  - **Keywords:** a word with several uses shows the one at the cursor. `ON` in a `GRANT` no longer shows the syntax of a join.
  - **Functions:** the parameters say which types they accept.
  - **Columns with a CDS type:** the card adds the SQL type, as in `UnitT,  -- NVARCHAR(3)`.
  - **Artifact files:** the place of a key decides which text it shows, and more keys and values have a card.
  - **XSJS:** more variables have a type, such as the result of `$.request.parameters.get('id')` and every name in `var a = 1, b = 2;`.
- **`UPDATE` and `MERGE INTO`:** the values that they write are checked like those of `INSERT`: literals that do not fit the column (`HANA-LINT-408`, `409`), and types and numbers of values that do not match (`HANA-LINT-412`). A column that one `SET` sets twice is a warning. An aggregate function in the `SET` of an `UPDATE` is an error (`HANA-LINT-420`).
- **More Syntax Errors Found:**
  - **Joins:** a missing table, `JOIN` or part of a cardinality, as in `a LEFT OUTER MANY TO`, and a missing condition before a cardinality.
  - **`MERGE INTO`:** mistakes in the source, the `ON` condition and the branches. Before, the check stopped at `USING`.
  - **Missing `;`:** before `BREAK`, `CONTINUE`, a nested `BEGIN` or a library call such as `lib:print_line('x')`.
  - **Cursors:** a misspelled `SELECT`, and mistakes in a query after `WITH HOLD` or `WITHOUT HOLD`.
- **Cursors Without a Query (`HANA-LINT-425`):** the rule also reports a cursor for another statement, such as `FOR DELETE FROM orders`, or for a name alone.
- **Fewer False and Repeated Findings:** the most visible changes are:
  - **`SELECT *` (`HANA-PERF-004`):** table variables, subqueries and `WITH` queries are no longer reported, since their columns are already listed.
  - **Missing `:` (`HANA-LINT-008`):** a column of a known table is no longer reported, except when it is compared with itself, as in `status = status`.
  - **`SELECT ... INTO` (`HANA-LINT-003`):** aggregates inside an expression, as in `IFNULL(MAX(id), 0) + 1`, and `CONTINUE` handlers are accepted.
  - **Exception handlers (`HANA-LINT-001`):** handlers for certain errors are no longer reported. A handler that returns the error to the caller is only information.
  - **Cursor loops (`HANA-PERF-003`):** one finding for each loop, and none for a cursor without a loop.
  - **Analytic privileges (`HANA-LINT-106`):** a calculation view that sets them to `NONE` gets only information.
  - **Conversions in filters (`HANA-PERF-013`):** LOB columns are no longer reported, because they have to be converted.
  - **Joins and filters (`HANA-PERF-011`, `012`):** a subquery no longer counts as part of the comparison around it.

### Fixed

- **False Syntax Errors:** valid code that was reported as an error, among others:
  - **Queries:** `CASE JOIN`, `ORDER BY` after a `UNION` that ends with a query in parentheses, `FOR UPDATE` after a `CASE`, and numbers such as `1.`.
  - **Names:** tables, columns and aliases called `offset`, `window`, `one`, `many` or `exact`.
  - **SQLScript:** labeled loops and blocks, a loop or `IF` right after `SEQUENTIAL EXECUTION`, `MAP_REDUCE` as a statement, and code after a `SIGNAL` that a `CONTINUE` handler catches.
  - **Administration and DDL:** `EXPORT` with a `WHERE` clause, the options of `RECOVER DATABASE`, `WITH ANNOTATIONS`, and table constraints with a quoted name.
  - **Other files:** CDS elements named `type` or `entity`, `\'` in the query of a classic `.hdbview`, and `++i` and jump labels in XSJS.
- **`HANA_CLOUD` Macro:** code with `##ifdef HANA_CLOUD` is checked once for each platform instead of being reported as an error. Format Document keeps the lines of the macro. Before, it joined them with the code around them.
- **Format Document:**
  - **Classic `.hdbview` files:** `\'` in a query became `\\'`, which broke the query. It is now written as `'`.
  - **Joins:** a cardinality stays on the line of its `JOIN`, and `CASE JOIN` has a layout of its own.
  - **Labels:** `l: LOOP` and `l: BEGIN` stay on one line, with their body indented below.
  - **Spaces:** `lib:"f"(1)` and the hint placeholder `$$?$$` no longer get spaces inside.
- **Holes in Hover Cards:** placeholders such as `<json_path>` were missing from the descriptions of many functions, and from completion and signature help.
- **Colors of Names:** a role, user group, provider or table named like a keyword, as in `GRANT type TO report_user`, has the color of a name in administration and DDL statements.

## [0.44.0] - 2026-12-25

More mistakes that SAP HANA reports only when an object is created or a procedure runs now show up in the editor: objects that two files define, tables and names over a limit, and cursors that are misspelled, not open or read into the wrong number of variables. Files that have not changed can therefore get new errors and warnings. A hint for `UPDATE` and `DELETE` without `WHERE` can be turned on. The extension also keeps up when whole folders are created, moved or deleted, as by `git checkout`.

### Added

- **Objects Defined Twice (`HANA-LINT-801`):** an error for an object that two files of one HDI container or one XS Classic package define, even as different kinds, such as a table and a view with the same name. Modules with their own containers may use the same names. In an `.sql` script, a second `CREATE` of a name is a warning, unless a `DROP` or `RENAME` comes in between.
- **Columns Added Twice (`HANA-LINT-802`):** a warning for an `ALTER TABLE ... ADD` in an `.sql` script when the table already has the column.
- **Limits of Tables and Indexes (`HANA-LINT-423`):** errors for table and index definitions that SAP HANA does not allow. Classic `.hdbtable` files are covered too.
  - **Primary keys:** a second primary key in one table. It is a warning when a later `ALTER TABLE` of a script adds it.
  - **Numbers of columns:** more than 16 columns in an index, a `UNIQUE` constraint or the primary key of a row table, or more than 1,000 in any other primary key.
  - **Temporary tables:** `UNIQUE` on a local temporary table or a global temporary column table.
- **Names That Are Too Long (`HANA-LINT-424`):** an error for a name longer than 127 characters or an alias longer than 128. A shorter name that takes more than 127 bytes, for example because of umlauts, is a warning, unless SAP HANA Cloud is the only target platform.
- **Cursor Names and Variables (`HANA-LINT-425`):** an error for `OPEN`, `FETCH`, `CLOSE` or a `FOR` loop with a name that is not declared or is not a cursor, and for a `FETCH` into more or fewer variables than the cursor's query has columns. A QuickFix corrects a misspelled cursor name.
- **Open and Closed Cursors (`HANA-LINT-426`):** an error for a `FETCH` from a cursor that is not open and for an `OPEN` of a cursor that is already open. A `FOR` loop over an open cursor is a warning. The rule follows the branches of the routine and reports only what holds on every path.
- **`UPDATE` and `DELETE` Without `WHERE` (`HANA-LINT-012`):** a hint for statements that change or delete every row of a table, also inside the string of an `EXEC`. It is off by default, because such statements are often meant. To turn it on, set `"hanasql.analyze.rules": { "HANA-LINT-012": "hint" }`. Local temporary tables are not reported.

### Fixed

- **Folders That Come and Go:** when a folder was created, moved, renamed or deleted as a whole, some results stayed on the old state. They now follow:
  - **Target platforms:** the platforms that the extension detects from files such as `.hdiconfig`, `.xsapp` and `mta.yaml`.
  - **XSJS libraries:** the check of `$.import` (`HANA-LINT-010`), and completion, hover and Go to Definition for the library.
  - **XSJS projects:** a `tsconfig.json` or `jsconfig.json` in such a folder, which decides whether completion offers browser globals.
- **New Folders on Linux:** changes to files in nested folders that were created in one go, as by `mkdir -p` or `git checkout`, went unnoticed. Navigation, the checks that read other files and the results of **Analyze Workspace** now follow them. This covers up to 2,000 new folders per session. Beyond that, a line in the output channel points to **Rebuild Workspace Index**.

## [0.43.0] - 2026-12-24

Many mistakes that SAP HANA reports only when a view, procedure or table is created now show up in the editor: ambiguous columns, columns missing from `GROUP BY`, names given twice, inserts that do not fit their table, and foreign keys that fit no key. A new warning finds comparisons with `NULL` that are never true. Files that have not changed can therefore get new errors and warnings. Format Document no longer deletes comments in XS Classic files, and an unfinished column list in such a file no longer sends the extension into an endless loop.

### Added

- **Grouped Queries (`HANA-LINT-419`):** an error for a column in the select list, `HAVING` or `ORDER BY` that is neither in `GROUP BY` nor inside an aggregate function, such as `status` in `SELECT region, status, COUNT(*) FROM orders GROUP BY region`. When the query has a `GROUP BY`, a QuickFix adds the column to it.
- **Ambiguous Columns (`HANA-LINT-421`):** an error for a column without a qualifier that several tables of the query have. A QuickFix for each table puts its alias or name before the column.
- **Query Shapes (`HANA-LINT-420`):** errors for queries that SAP HANA rejects whatever the tables hold:
  - **Unknown qualifier:** `c.name` when the alias is `cu`, with a QuickFix for a close name. It is a warning when a table of the query is not known.
  - **Aggregate functions:** in `WHERE`, `ON` or `GROUP BY`, or inside another aggregate function.
  - **Numbers of columns:** `ORDER BY 3` in a query with two columns, queries of a `UNION` with different numbers of columns, and a view whose column list does not match its query.
- **Names Given Twice (`HANA-LINT-418`):** an error for two equal aliases in a `FROM` clause, two equal columns of a table, table type or view, and two equal constraints or associations. A table that a `FROM` clause names twice without an alias is a warning.
- **Foreign Keys (`HANA-LINT-422`):** an error for a foreign key that references columns that are no primary or unique key, that has more or fewer columns than it references, or that names no columns for a table without a primary key. It covers `CREATE TABLE`, `ALTER TABLE` and the HDI files for tables and constraints. For a foreign key of one column, QuickFixes name the keys that it can reference.
- **Comparisons With `NULL` (`HANA-LINT-011`):** a warning for conditions that a literal `NULL` keeps from being true: `= NULL`, `<> NULL`, `IN (NULL)`, `NOT IN (..., NULL)` and `CASE x WHEN NULL`. A QuickFix writes `IS NULL` or `IS NOT NULL`, or removes `NULL` from the list. The rule belongs to `hanasql.analyze.performance`.
- **Rejected SQLScript (`HANA-SYN-028`, `HANA-SYN-029`):** errors for a default value of an `OUT` or `INOUT` parameter, a `CONSTANT` table variable without a value, two statements of a `BEGIN PARALLEL EXECUTION` block that change the same table or change and read it, and a trigger that changes its own table.

### Changed

- **Inserts Into Tables (`HANA-LINT-412`):** `INSERT`, `UPSERT` and `REPLACE` are now checked for tables too, not only for table variables: the number of values or of columns that a query returns, a column named twice, and values whose type does not convert. A literal that does not fit its column, such as `'bolts'` for an `NVARCHAR(3)`, is reported by `HANA-LINT-408` and `409`.
- **Reads of Undeclared Names (`HANA-LINT-405`):** the rule now also reports a variable that is read but not declared: `:lv_count`, or a bare name outside SQL. Before, it reported only assignments.
- **Scripts That Drop and Create Again:** after `DROP TABLE stock; CREATE TABLE stock (...)`, the checks now know the columns of `stock`. Before, the `DROP` turned the type and column checks off for that table. The same goes for views and types, and for a `DROP` at the end of the script.
- **Conversion of Incomplete Classic Files:** the QuickFixes of `HANA-MIG-001`, `002`, `003` and `006` are no longer offered while the file has an assignment that cannot be read, because the conversion would leave it out. The conversion command still runs and tells you so.
- **Speed:** results do not change. The times are from generated files of about 130 KB on Windows.
  - **Analysis:** a file of procedures takes about 210 ms instead of 510.
  - **Format Document:** a long list of values takes 7 ms instead of 143.
  - **Naming conventions:** with `hanasql.analyze.namingConventions` on, a 26 KB script with 119 rename QuickFixes takes 40 ms instead of 460.

### Fixed

- **Comments in XS Classic Files:** Format Document deleted comments at some places of `.hdbtable`, `.hdbstructure` and other key-value files, for example between `=` and the value. All comments now stay.
- **XS Classic Files With Mistakes:**
  - **Endless loop:** a list without its `]` or a struct without its `{` could keep the extension busy until it ran out of memory, just by typing in the file.
  - **Formatted as SQL:** a file whose first assignment is broken, such as `table.schemaName "S";`, was formatted as SQL. It is now read as what it is.
- **Unfinished Joins:** while you typed a join at the end of a file, as in `SELECT * FROM a, b LEFT OUTER`, the analysis could fail and the Problems panel kept its old results.
- **False Error in `UPDATE ... FROM` (`HANA-LINT-415`):** `UPDATE t SET c = d FROM t, u` no longer reports `d`, a column of `u`, as missing.
- **Lists of Associations:** in `WITH ASSOCIATIONS (...)`, the `MANY` or `ONE` of every association after the first was colored as a table and listed by Find All References. Cardinalities such as `MANY TO ONE` before `JOIN` are now colored as keywords.

## [0.42.0] - 2026-12-24

Calculation views can now be renamed, and so can their columns, from any file that names them. Rename Symbol and Find All References also read analytic privileges and flowgraphs, and in CDS models they cover associations, structures and the columns that SAP HANA generates from them. The calculation view graph follows the active editor and shows where a column is used. Two performance checks of calculation views find more cases, so files that have not changed can get new findings.

### Added

- **Rename Calculation Views:** Rename Symbol now works on a calculation view and changes its `id`, its file and the references in all other files.
  - **References:** SQL and SQLScript, other calculation views, synonyms, roles, grants, analytic privileges, OData services and CDS. Names in strings wait for confirmation.
  - **Generated objects:** the names of the objects that the view creates for its hierarchies and snapshots, such as `"CV_ORDERS/REGION/hier/REGION"`, change with it.
  - **In the Explorer:** renaming the file does the same. When the file of an XS Classic view moves, the references get the new package. A view of an HDI container keeps its namespace. The setting `hanasql.sql.updateReferencesOnFileRename` covers this too.
- **Columns of Calculation Views:** Find All References and Rename Symbol work on them, from the XML and from the files that read them.
  - **Output column:** the formulas, filters, hierarchies and variables of the view change with it, and so do its readers in SQL, other calculation views, OData services and analytic privileges.
  - **Column of a data source:** when you rename a column of a table or view, the calculation views that read it follow and keep their own output columns.
  - **Column of a node:** can be renamed on its own, within the file.
- **CDS Associations, Structures and Generated Columns:**
  - **New rename targets:** associations, structures and the elements of structured types, from the definition or from any step of a path such as `customer.region.name`.
  - **Generated columns:** a column such as `"customer.id"` changes in all files when you rename the association or the key of its target. Before, it kept the old name.
- **Analytic Privileges:** Find All References and Rename Symbol read the views that XS Classic `.analyticprivilege` files name. In these files and in `.hdbanalyticprivilege` files they also read the attributes and the SQL conditions. Go to Definition, hover and completion work on the view names of the classic files.
- **Flowgraphs:** Find All References, Rename Symbol, Go to Definition, hover and completion work on the tables, views and procedures that `.hdbflowgraph` files name. A warning lists the flowgraphs that still have the old name in a place that the rename does not change. Columns in flowgraphs are not covered.
- **Where a Column Is Used:** in the calculation view graph, **Used by** highlights the columns that are made from the selected one, up to the output of the view. The panel lists them step by step, counts the output columns and shows the filters, joins and restrictions that use the column. A column of a data source now has a lineage as well.
- **Lock the Calculation View Graph:** the lock in the title bar of the graph, or **SAP HANA: Lock or Unlock Calculation View Graph**, keeps it on its file. The command on another view then opens a second graph, for example to compare the two.

### Changed

- **The Graph Follows the Editor:** one calculation view graph now shows the calculation view that you are editing, instead of one graph for each file. Lock it to keep it on one file.
- **Column Engine Filters (`HANA-PERF-108`):** a node whose filter is written in the column engine language is now reported too.
- **Filters Above Window Functions (`HANA-PERF-106`):** a window function node that blocks a filter above it is now reported too.

### Fixed

- **Synonyms Named Like Their Target:** when a synonym has the name of its table, as when one HDI container reads a table of another, the table could stay hidden behind it. Go to Definition did not find its columns, a rename missed their readers, and the column checks of calculation views and OData services did not reach the table.
- **Rename in CDS Models:**
  - **Views with several queries:** in a view with `union` or a subquery, a rename could change the wrong query. Each query is now read with its own sources.
  - **Views with a `mixin`:** a renamed element gets an alias there, so the view keeps its column. `$projection.<element>` changes with the column of the view.
  - **Places that kept the old name:** `partition by`, the `elementNames` of `@Catalog.index`, calculated elements and `series` clauses.
  - **View parameters:** a parameter such as `:status` is no longer renamed with an element of the same name.
- **Indexes of Series Entities:** the unique indexes in a `technical configuration` after a `series` clause are now read.
- **Anonymization Nodes:** the calculation view graph now labels them, and `HANA-LINT-103` checks that such a node has exactly one input.
- **Deleted Files:** a file that was changed and then deleted could come back into the workspace index for a moment, so that Rename Symbol refused a name that was free.

## [0.41.0] - 2026-12-23

A calculation view now opens as a graph beside its XML, with the contents of each node and the path of every column down to its data source. Queries on calculation views get column types and completion of input parameters. A new command creates HDI and XS Classic artifacts from templates, references follow a file that you rename or move in the Explorer, and the database diagram can show procedures, functions and libraries. New checks cover the columns of calculation views and OData services and the build plug-ins of HDI files, so files that have not changed can get new errors and warnings.

### Added

- **Calculation View Graph:** **SAP HANA: Open Calculation View Graph** draws a `.calculationview` or `.hdbcalculationview` file beside its XML, with the data sources at the bottom and the semantics node at the top. It is in the title bar and the menu of the editor and in the Explorer menu. It needs no database connection and changes nothing in the file.
  - **Places:** nodes stand where the graphical modeler saved them, or in an automatic layout.
  - **Selection both ways:** a click on a node or line selects its XML element, a double-click goes there, and the node at the text cursor is marked in the graph.
  - **Problems:** a node shows the number of its errors and warnings, and hovering it shows the messages. While the XML has an error, the last good graph stays, faded.
  - **Details:** a panel lists what the selected node contains: its join, filters, columns with their expressions, and the mappings of each input. For the semantics node it lists attributes, measures, input parameters and variables.
  - **Column lineage:** a click on a column highlights its path down to the data sources and lists it step by step. A column whose path ends without a source is marked with the reason.
  - **Star joins:** each shared dimension has its own box. Its line shows the join type, the cardinality and the join columns.
- **Calculation Views in SQL:**
  - **Input parameters:** in the parentheses after a calculation view, completion offers the parameters that the query does not pass yet, as `PLACEHOLDER."$$IP_YEAR$$" =>`. Hover shows the type, the default and whether a value is mandatory. Go to Definition opens the parameter in the XML. This also works in the SQL strings of XSJS code.
  - **Column types:** completion, hover, the outline and the database diagram show the type of a column that comes from a data source, also through several views.
  - **Star joins:** the columns of the dimension views now belong to the view, under the aliases that the star join gives them.
- **Attribute and Analytic Views `[XSC]`:** `.attributeview` and `.analyticview` files are now part of the workspace index as `"_SYS_BIC"."<package>/<view>"`. SQL gets completion, hover and Go to Definition for them, and their columns and input parameters. Go to Symbol, Show Call Hierarchy and the database diagram show them. Rename Symbol and Find All References of a table include the places where these files name it.
- **New Artifact:** **SAP HANA: New Artifact…** creates a file with a valid skeleton and the right file name. It is also in **File → New File…** and, as **New SAP HANA Artifact…**, in the Explorer menu.
  - **Kinds:** 16 for HDI and 12 for XS Classic. The list follows `hanasql.targetPlatforms`, and the kinds for the platform of the folder come first.
  - **Namespace:** taken from the nearest `.hdinamespace`, or from the folder path in XS Classic.
  - **Pairs:** a synonym comes with its `.hdbsynonymconfig`, a table data import with its CSV file.
- **References Follow Renamed Files:** when you rename or move the file of an XS Classic table, structure, view or sequence in the Explorer, or a folder that holds some, the references in all other files change with it. Entries of classic roles and OData services that name a file follow any file. VS Code asks first and can show a preview. The new setting `hanasql.sql.updateReferencesOnFileRename` turns this off.
- **Procedures, Functions and Libraries in the Database Diagram:** check **Routines** to see them with a line to every object they read, write or call and to the types of their parameters. **Show in Database Diagram** now works on them too. The mark `dynamic SQL` says that a routine builds SQL at run time, so the diagram may miss objects that it uses. **Routines** is unchecked by default, and saved diagrams do not change.
- **Columns of Calculation Views (`HANA-LINT-108`):** an error for a column that a calculation view reads and its table, view, CDS entity or table function does not have, with a QuickFix for a close name. The calculation view graph marks the column as well.
- **OData Services (`HANA-LINT-701` – `704`):** the columns that an `.xsodata` service names are checked against the workspace.
  - **Errors:** a column that the table or view does not have, association ends with a different number of columns, and a second `with` or `without` list.
  - **Warning:** a key column that the property list leaves out.
  - **QuickFixes:** for a column with a close name and for the missing key column.
- **HDI Build Plug-ins (`HANA-LINT-601` – `603`):** a warning for a file whose suffix the nearest `.hdiconfig` does not map to a build plug-in, with a QuickFix that adds the entry. In `.hdiconfig` itself, warnings for a suffix mapped to the wrong plug-in, a plug-in that does not exist, and one that your target platforms do not have.
- **Shared Dimensions of Star Joins:** the dimension views that a star join names now have Go to Definition, hover and completion. Find All References, Show Call Hierarchy and the database diagram connect the star join with them.
- **New Snippets:** `hdi-tabletype`, `hdi-index`, `hdi-sequence`, `hdi-synonym`, `hdi-tabledata`, `hdi-trigger`, `xsc-view`, `xsc-schema`, `xsc-import`, `xsc-proc`, `xsc-role` and `xsjs-service`.

### Changed

- **Snippets:** the snippets for artifacts now insert the skeletons of **New Artifact**. Every prefix still works, but some insert different text: `hana-proc` no longer has a `DEFAULT SCHEMA`, `hdi-config` no longer has a `minimum_feature_version`, and `hdi-grants` and `xsc-xsaccess` use corrected keys.

### Fixed

- **Star Joins in Dimension Views (`HANA-LINT-104`):** the check of the data category now recognizes star joins in the form that the graphical modelers write. Before, such a star join in a `DIMENSION` view was not reported.
- **Arguments of Function Calls (`HANA-LINT-416`):**
  - **Calls with a schema:** a call such as `s.uf(1, 2)` in a routine is now checked like one without a schema.
  - **False errors:** the column list after the table of a `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX` or `STATISTICS` statement is no longer taken for the arguments of a function.
- **Tables After Block Options:** the table of an `UPDATE`, `UPSERT` or `REPLACE` directly after `BEGIN PARALLEL EXECUTION`, `BEGIN AUTONOMOUS TRANSACTION`, an exception handler or an annotation is now colored as a table and found by Find All References.
- **Data Sources With `&`:** a calculation view that reads an object with `&` in its name is now connected with it in Show Call Hierarchy and the database diagram.
- **Types in Calculation Views:** a length or scale that does not belong to the type, such as the length of an `INTEGER`, no longer shows up in it.
- **Second Box in the Database Diagram:** when a script and a design-time file define the same table, the script's copy no longer appears as a box of its own because it declares a foreign key.

## [0.40.0] - 2026-12-22

Calls now show the names of their parameters, and one click turns the arguments of a positional `CALL` into named ones. Go to Type Definition, hover cards for table aliases, folding by structure and Expand Selection make SQL and SQLScript easier to read. A new check reports data type sizes that SAP HANA rejects, and the formatter places wrapped lines, `CASE` expressions and nested blocks by one set of rules.

### Added

- **Parameter Names in Calls:** inlay hints show the parameter name before each argument that a `CALL` passes by position: `CALL p_load(id: 1, et_rows: lt_rows)`. The procedure must be in the same file or in the workspace. The tooltip of a hint shows the parameter's direction and type. The new setting `hanasql.sql.parameterNameHints` also shows hints in calls of your own functions (`all`) or turns them off (`none`).
- **Name the Arguments:** the light bulb on a positional `CALL` turns `CALL p_load(1, lt_rows)` into `CALL p_load(id => 1, et_rows => lt_rows)`. It is also the QuickFix of `HANA-PERF-018`. It is offered when the procedure is known and every parameter that the call leaves out has a default.
- **Go to Type Definition:** leads from a SQLScript parameter, variable or `RETURNS` to the table type, table or view it is declared with, in the same file or in the workspace. `LIKE <table>.<column>` leads to the column, and `LIKE :<variable>` to the type of that variable.
- **Table Aliases:** hovering an alias, where it is declared or before a column, shows the table, query or table variable it stands for. Go to Definition leads from a use of the alias to its declaration, and from the declaration to the table.
- **Folding by Structure:** SQL and SQLScript now fold routines, blocks, branches, loops, statements, longer clauses, subqueries, comments and `-- region` / `-- endregion`, whatever the indentation. The `END` or `)` that closes a block stays visible.
- **Expand Selection:** `Shift+Alt+→` in SQL and SQLScript grows from a name to the expression, the clause, the statement, the block and the routine, and follows operator precedence.
- **Data Type Sizes (`HANA-LINT-417`):** an error for a length, precision or scale that SAP HANA rejects, such as `NVARCHAR(6000)` for a column, `DECIMAL(40, 2)`, `DECIMAL(5, 6)` or `VARCHAR(0)`. It covers table definitions and table types in scripts and HDI files, classic `.hdbtable` and `.hdbstructure` files, routine parameters, `RETURNS`, `DECLARE` and `CAST`. CDS element types are not checked.

### Changed

The formatter changes below only move line breaks and indentation. Files formatted with an earlier version can show white space changes the next time you format them.

- **Indent of Wrapped Lines:** a line that is wrapped inside parentheses is now indented by the depth of the parentheses, and always deeper than the line that holds its `(`. Subqueries, lists and `CASE` expressions that start on a wrapped line are placed from that line. **Expand \* into columns**, **Name the arguments** and **Split string literal onto a new line** follow the same rule.
- **Short Groups Stay Whole:** when a long line has to break, a short group in parentheses, such as `IN ('EU', 'US')` or `DECIMAL(15, 2)`, is no longer split if the line can break before it.
- **Long `WHEN` Lines:** a `WHEN ... THEN ...` line of a `CASE` expression that is too long now breaks before its `THEN` first. With `hanasql.format.caseLayout` set to `inline`, a long `CASE` also breaks before `WHEN`, `ELSE` and `END`.
- **`CASE` After a Clause Keyword:** the `WHEN`, `ELSE` and `END` of a `CASE` on the line of a `WHERE`, `ORDER BY`, `IF` or `WHILE` are now one level deeper, so `END` no longer falls back to the column of the keyword.
- **Block Comments in Long Lines:** a block comment with code after it on the same line now counts toward `hanasql.format.maxLineLength`.

### Fixed

- **Formatter:**
  - **Handlers and annotations:** `IF`, `WHILE`, `FOR`, `LOOP` and `CASE` statements as the action of an exception handler, or after an annotation such as `@AnalyzerSuppress(...)`, no longer move everything after them too far left.
  - **Lines after a comment:** a comment inside parentheses, or before the `SELECT` that follows a `WITH` list or a set operator, no longer changes the indent of the next line.
  - **`SQL FUNCTION` blocks:** the block of an `SQL FUNCTION` in a query is laid out like any other block, also inside parentheses, and joins after its `END` get their own lines.
  - **Semicolons:** `hanasql.format.trailingSemicolon` set to `add` no longer puts a `;` before the clauses that follow an `SQL FUNCTION` block, where it cut the query in two. It also adds none after annotations that no statement follows, or into an unclosed string or comment at the end of the text.
  - **Unclosed text:** an unclosed block comment at the end of a file no longer grows by an empty line on every format, and removing unnecessary quotes no longer drops the last character of an unclosed quoted name.
  - **`CASE` in a `MERGE`:** its `WHEN` is no longer laid out as a `WHEN MATCHED` branch.
  - **`CASE` statements:** `hanasql.format.blankLinesBetweenStatements` no longer adds a blank line before the first `WHEN`.
  - **`CREATE AUDIT POLICY`:** `SELECT` and `EXCEPT` in it no longer start new lines.
  - **`AS HEADER ONLY ON INVALID`:** the clause stays on one line, the body after it is indented correctly, and `HEADER` and `INVALID` follow `hanasql.format.keywordCase`.
- **Queries With an `SQL FUNCTION`:**
  - **False errors:** a block inside parentheses, before `FOR UPDATE`, or with `IF` or loops in a query outside a routine is no longer reported.
  - **Checks:** the clauses after the `END` are now checked like those after a table name, including their order, and the block itself is checked like the body of a function. DDL in the block is reported.
  - **Names:** Rename Symbol, Find All References, Go to Definition, hover and completion know the parameters and variables of the block. A name declared in it no longer refers to a variable of the same name outside it.
- **Mistakes That Were Not Reported:**
  - A missing `;` before an assignment to a name that is not declared, for example after a `DECLARE`, now with a QuickFix.
  - `EXISTS` or `NOT` without an operand directly after `IF`, `ELSEIF` or `WHILE`.
  - Mistakes in the bounds of a `FOR` range, such as `1..n +`.
  - A missing `WHEN` or `THEN` of a `CASE` expression in a `MERGE`.
- **Wrong Errors Around `CASE`:** a column named `matched` inside a `CASE` of a `MERGE` is no longer reported, and a missing `;` before a loop with a `CASE` in its header is reported at its place instead of at the `END` of the loop.
- **Columns in `GREATEST`, `HASH_MD5` and `HASH_SHA256`:** from the second argument on, columns are now colored and checked as columns, so a misspelled one is reported by `HANA-LINT-415`.

## [0.39.0] - 2026-12-22

Large database diagrams draw, zoom and pan several times as fast, and a diagram now shows up to 1000 objects by default instead of 300. Above the limit, one button shows them all. In arranged diagrams, lines keep apart from each other and out of the boxes, and a text selection no longer breaks dragging.

### Added

- **Show All and Change the Limit:** when more objects match than `hanasql.diagram.maxNodes` allows, the database diagram now offers two buttons next to its message. **Show All** draws every match until the diagram is closed, also after a filter changes; a diagram file does not store this choice. **Change the Limit** opens the setting.
- **Progress of Large Diagrams:** a diagram of more than 1000 objects shows `Laying out <n> objects…` until it is drawn. Changing a filter in the meantime starts the new layout at once.
- **Default Cardinality of SQL Associations:** a SQL association written without a cardinality now shows `MANY TO MANY` in the database diagram, the default that SQL gives a join cardinality: a crow's foot or `*` at both ends. Before, its ends showed nothing and its tooltip read `not declared`.

### Changed

- **Speed of Large Database Diagrams:** in our measurements, a diagram of 1000 connected objects is drawn in about half a second instead of two, and each zoom step takes about 45 ms instead of 310. The layout is the same. Diagrams arranged by hand gain less: 1000 objects take 0.7 seconds instead of 2.
  - **Small zooms:** below a zoom of 30 %, where column names are too small to read, boxes show only their header, and lines are solid instead of dashed or dotted. The box under the pointer still shows its columns, and high-contrast themes keep the line patterns. SVG and PNG exports always show everything.
- **Default Limit of Objects:** `hanasql.diagram.maxNodes` is now 1000 by default instead of 300. A value that you set yourself stays. Up to about 2000 objects is practical.
- **Spacing of Lines in Arranged Diagrams:** lines that run side by side now keep at least 16 pixels apart or share one track, where the boxes leave room. Before, lines beside boxes of slightly different widths could run 4 to 8 pixels apart, too close to tell apart. No box moves, so diagram files do not change.

### Fixed

- **Lines Through Boxes:** in an arranged diagram, a line between two boxes that stand close together could run straight through one of them. It now steps across the gap between them, or runs around the boxes when the gap is too narrow. A box placed next to its neighbour no longer gets a line that loops around it.
- **Dragging After a Text Selection:** after `Ctrl`+`A` or a mouse selection had marked the text of a database diagram, every drag stopped after its first step. In Arrange mode a dragged box also jumped away, and that move was saved. Drags now work whatever was selected before, and a move that is interrupted puts the boxes back.
- **`Ctrl`+`A` in Database Diagrams:** it no longer highlights the text of the toolbar and the status line. It selects the boxes in Arrange mode, does nothing in View mode, and still selects the text of a field that you are typing in.
- **Auto Layout Without Positions:** the button is now disabled while no box has a position of its own. Before, a click then added an Undo step that changed nothing and cleared Redo.

## [0.38.1] - 2026-12-21

The workspace schema index now keeps up with large workspaces. A branch checkout that changes thousands of files no longer stops the extension host, and the first build reads several files at once, which makes it three to six times faster on Windows. Files created in the first seconds after the index starts watching are no longer missed.

### Changed

- **Many Files Changed at Once:** when a checkout or a script creates, changes or deletes many indexed files at once, the index now announces their changes together instead of one file at a time. With 20000 indexed files, 2000 changed files used to stop the extension host, and every extension in it, for 11 to 20 seconds. They are now indexed in about a second, with no pause over 50 ms. A single edit or save is announced at most 50 ms later than before.
- **Faster Index Builds:** the workspace index reads up to 16 files at once while it builds, instead of one after another. On Windows, where each read takes a few milliseconds, a workspace of 2000 indexed files is ready in about 3 seconds instead of 20, and one of 20000 in about 40 seconds instead of 120. The index and its limit of 20000 files are unchanged.

### Fixed

- **Files Created Right After the Index Starts:** a file created, changed or deleted on disk in the first seconds after the workspace index started watching could be missed, because VS Code may report the changes of a new watcher only some time later. Such a file stayed out of completion, Go to Symbol and the diagnostics of other files until it was edited or saved, or the index was rebuilt. The index now looks through the workspace folders again 2, 5 and 10 seconds after it starts watching.

## [0.38.0] - 2026-12-20

Database diagrams now export to PNG, show the system views that views read as boxes with their columns, and can end their lines at the columns they join. In Arrange mode, a rectangle or `Ctrl`+`A` selects many boxes at once, and the lines of an arranged diagram run straight between boxes that are nearly in line.

### Added

- **PNG Export of Database Diagrams:** **Export…** also saves a PNG, for chats, tickets and slides that take images only. The picture is drawn at twice its size on the editor background, at most 16384 pixels a side. A larger diagram is drawn at the largest scale that fits, and the message names that scale.
- **System Views in Database Diagrams:** a system view that a view reads, such as `SYS.TABLES` or `M_TABLES`, is now a gray box of its own instead of a dashed placeholder, whether the view names it with its schema, without one, through `PUBLIC` or through a synonym. A line through a synonym names the synonym in its tooltip.
  - **Columns:** the box has the columns that completion knows for the target platforms (`hanasql.targetPlatforms`). They start folded to `▸ <n> columns`; a click on that row or on the header, or `Space`, shows them all, and `▴ fewer columns` folds them again.
  - **Filter and expand:** **System views** in the object filter hides them, and every kind in the filter now shows a swatch of its boxes. Clicking the `+n` badge of a system view brings in the other objects that read it.
  - **Saved diagrams and exports:** a diagram file saved by 0.37.0 shows system views and keeps the position and column choice of a view such as `SYS.TABLES`. Mermaid exports list a system view's columns only when its box shows them all.
  - `_SYS_BIC` views and synonyms whose target is outside the workspace stay dashed placeholders.
- **Line Ends at Columns:** with `hanasql.diagram.lineEnds` set to `column`, or **Line ends** in the toolbar, a foreign key or association line meets the row of the column it joins, on the side that faces the other box. A managed association meets the rows of its generated columns. The default, `box`, keeps the lines at the side of the box.
  - **Shared ends:** the lines that end at one column share a trunk that branches into a line per relation. The trunk takes the color of its relations, or the neutral foreground color when their kinds differ, and each branch keeps its own color and its own crow's foot or text, placed clear of the other branches.
  - **Ends at the box:** the lines of a view's sources, an unmanaged association whose condition is more than pairs of equal columns, a placeholder box and a self-reference still meet the box. A composite key meets the row of its first shown column; a folded column meets the `▸` row, or the header of a box that shows only its header.
  - **Arranged diagrams:** these lines use the left and right sides of a box, and two lines between the same two columns run on parallel tracks. SVG and PNG exports show the drawing; Mermaid exports are unchanged.
- **Selecting in Arrange Mode:** `Shift`+drag on the background draws a rectangle and selects the boxes that lie wholly inside it; `Ctrl`+`Shift`+drag adds them to the selection, and `Escape` cancels the rectangle. `Ctrl`+`A` selects every shown box, including the dashed boxes of missing objects. A plain drag still pans, and in View mode `Shift`+drag pans as before.

### Changed

- **Undo and Redo in Database Diagrams:** the toolbar buttons are now disabled when there is nothing to undo or redo. In the diagram editor of a `.hanadiagram.json` file they stay enabled, since there they run VS Code's undo and redo of the file.
- **Folding Columns:** a box now stays in place on the screen when its columns open or close, instead of moving with the new layout. A box that fits the panel comes wholly into view, and a long list that does not fit shows from its header. Closing a long list with `▴ fewer columns` keeps the box under the pointer.
- **Lines of Arranged Diagrams:** a line between two boxes that are nearly in line, or between facing boxes of different heights, now runs straight where nothing is in its way, instead of taking a detour with four bends. Between facing sides that do not overlap, it steps across the gap with two bends. No box moves, so the file does not change.

### Fixed

- **Crowded Sides of Diagram Boxes:** when more lines reached one side of a box than it had room for, as on the short box of an object outside the workspace, their crow's feet and arrowheads fell on top of each other. These lines now share one trunk, and each mark sits on its own branch, apart from the others. Sides with room keep their separate ends.

## [0.37.0] - 2026-12-20

Database diagrams can now be arranged by hand and saved in a `.hanadiagram.json` file of the workspace, which opens in a diagram editor and can be committed and shared. The parts of a diagram that are not related to each other now sit side by side, a click on a box shows its definition in a preview editor, and the toolbar shows icons and exports every format from one button.

### Added

- **Saved Database Diagrams:** **Save Diagram…** in the toolbar, or **SAP HANA: Save Database Diagram**, writes the diagram to a `<name>.hanadiagram.json` file, by default in the workspace folder. It asks first before it saves into the `src/` or `cfg/` folder of an HDI database module, which the HDI Deployer deploys.
  - **Modes:** a diagram opens in **View** mode, where a click shows an object, a double-click opens it and a drag pans. In **Arrange** mode a click selects a box, `Ctrl`+click adds more, and dragging a box or the title of a group moves it; `Alt`+arrow keys move the selection.
  - **Arranging:** **Hide** (`Delete`) takes objects out of the diagram, **Columns** (`C`) folds a box to its header, and **Group…** (`G`) frames objects under a name (**Ungroup** is `Shift`+`G`). **Auto Layout** drops the positions you set and lays the diagram out again. **Undo** and **Redo** (`Ctrl`+`Z`, `Ctrl`+`Shift`+`Z`) step through the changes.
  - **Diagram editor:** a `.hanadiagram.json` file opens in a diagram editor, where every change is an edit of the file with VS Code's undo, save and dirty state. **Reopen Editor With… → Text Editor** shows the JSON, checked by a schema. The tab shows the diagram icon, so the two editors of one file are told apart.
  - **File:** objects are named by their qualified names, and the file never changes an artifact. Its keys are sorted and each object takes one line, so moving an object changes one line of a diff. A file written by a newer version of the extension opens read-only.
  - **Workspace changes:** an object that no longer exists keeps a dashed box at its place until **Remove Missing** drops it. A new object that matches the diagram's filters is placed next to its neighbours.

### Changed

- **Layout of Database Diagrams:** the parts of a diagram that are not related to each other now sit side by side in rows, at least 48 pixels apart, instead of in one long column, so the whole diagram fits the screen. Boxes without relations fill rows too. The size of the window plays no part, so a diagram always gets the same layout.
- **Click in Database Diagrams:** clicking a box, a column or a line now shows its definition in a preview editor while the diagram keeps the focus, as a click in the Explorer does. A double-click or `Enter` opens it.
- **Toolbar of Database Diagrams:** the buttons now show the icons of VS Code, alone or with their words, and the icon buttons say what they do and their key in a tooltip. The diagram's tab shows a diagram icon. The icon font ships with the extension and its licenses.
- **Export of Database Diagrams:** one **Export…** button replaces **Export SVG** and **Export Mermaid**. The file type chosen in the save dialog picks the format: SVG, Mermaid (`.mmd`), or Markdown with a `mermaid` code block (`.md`). A file name without one of these extensions gets `.svg`.

## [0.36.0] - 2026-12-20

The new database diagram draws the tables, views, table types, CDS entities and calculation views of the workspace with their columns, keys and relations. It reads the workspace index, so it needs no database connection, and exports to SVG and Mermaid.

### Added

- **Database Diagram:** **SAP HANA: Open Database Diagram** draws the workspace as a read-only entity-relationship diagram. In the Explorer menu of a folder, it draws that folder. **SAP HANA: Show in Database Diagram**, in the editor and Explorer menus and the Command Palette, shows the object at the cursor and the objects it is related to.
  - **Boxes:** each box shows the object's name, kind and schema or namespace, and its columns with their types, marked `PK`, `FK` and `NN` (`NOT NULL`). A list of more than 12 columns folds after 10. A `+n` badge shows related objects that are hidden, and clicking it brings them in, one step at a time.
  - **Lines:** foreign keys, managed and unmanaged associations, compositions and the objects a view reads each have their own line style and color. Hovering a line shows its columns or `ON` condition, its cardinality and the synonyms it goes through.
  - **Cardinality:** both ends of a foreign key or association show it, as crow's foot marks or as text such as `0..1` (`hanasql.diagram.cardinality`). It shows only what the files declare: a nullable foreign key column references zero or one row, a `NOT NULL` one exactly one, and a foreign key over a primary or unique key of its table is one-to-one. CDS associations use the defaults of CDS. An end that the files do not declare gets no mark.
  - **Line styles:** lines run at right angles, curved or straight (`hanasql.diagram.lines`). The toolbar changes both settings for one diagram. The texts at the ends of lines stay clear of other lines, boxes and texts.
  - **Placeholders:** a name that the workspace does not define, such as a table of another container, the table of an `.hdbconstraint`, a synonym whose target is elsewhere, a system view or a `_SYS_BIC` view, is a dashed box.
  - **Navigation:** filter by folder, name, object kind and relation kind, find an object by name, zoom, pan and fit. Clicking a box, a column or a line opens its definition. The diagram can be used from the keyboard, uses the colors of the theme, high contrast included, and follows your edits while it keeps its zoom.
  - **Export:** **Export SVG** saves the picture with the theme's colors. **Export Mermaid** saves an `erDiagram`, inside a `mermaid` code block when the file is `.md`, with the same cardinality as the diagram.
  - **Size:** `hanasql.diagram.maxNodes` (default 300) limits how many objects one diagram draws. When more match, the diagram asks for a narrower filter.
  - The layout uses the layered engine of Mermaid, shipped with the extension and its license notice. Nothing is loaded from the network.

## [0.35.0] - 2026-12-20

The new rule `HANA-LINT-416` checks the arguments of calls of user-defined functions. It reports errors, so files that have not changed can get new errors. Rename and Find All References of columns now also read SQL strings, table data, table imports and OData services. Go to Definition, hover and completion now work on the database object names in CDS models, calculation views, synonyms, grants, roles, OData services, table imports and analytic privileges.

### Added

- **Arguments of Function Calls (`HANA-LINT-416`):** Calls of user-defined functions are now checked against the function's parameters: table functions in a `FROM` clause and scalar functions in an expression, in routine bodies, views and `.sql` scripts. The messages are those of procedure calls (`HANA-LINT-410`).
  - **Reported:** more arguments than parameters; a parameter without a default that gets no value, by position or by name; a named argument that the function does not have or that is given twice; a table variable for a scalar parameter or the reverse, and an array for a scalar; and a value or column whose type SAP HANA does not convert to the parameter's type, such as a `TIME` for a `DATE`.
  - **Callee:** in a routine, a function of the same file comes first. Otherwise the function is read from the workspace index, also through synonyms. In a script, after `SET SCHEMA <s>`, a name without a schema matches only objects of `<s>`, of `PUBLIC`, or without a schema.
  - **Arguments:** a name without a colon for a scalar parameter gets the type of the variable or indexed column it names. `?` markers, a `:name` outside routines and a table name for a table parameter are not checked.
  - **Silent:** a function that the index does not know or knows with different parameters, a virtual function without a parameter list, whose parameters are those of the remote function, a function that the script creates, alters, drops or renames, a call with a client placeholder such as `&id` or `${id}`, library members, methods such as `:lt.SEARCH(…)`, built-in functions (still checked by `HANA-LINT-411`), calls with an empty argument, and calls in a library or in a routine with `##IF`.
- **Column Rename in Strings:** Find All References and Rename of columns now read the dynamic SQL of SQLScript (`EXEC`, `EXECUTE IMMEDIATE` and strings that read as SQL) and the SQL strings of XSJS code. Before, a renamed column kept its old name there.
  - **Each string is read alone:** a name is a column only of the tables that its own string names. `'SELECT status FROM orders WHERE '` names the column, while the fragment `' AND status = 2'` does not. The variables of the routine do not count in strings.
  - **Confirmation:** each edit in a string waits for confirmation in the Refactor Preview (`Dynamic SQL string`) and keeps the escapes of its literal: `''` in SQL, the quote character and `\` in JavaScript.
  - Both features also start on a column name in a string.
- **Column Rename in Table Data, Table Imports and OData Services:** Find All References and Rename of columns now read these files, and both can start there. Before, a renamed column kept its old name in them.
  - **`.hdbtabledata`:** the keys of `column_mappings`, the entries of `import_columns` and the keys of `include_filter` and `exclude_filter`, for the import's `target_table`. Imports into a collection table are not read.
  - **`.hdbti`:** the column side of `keys`, for the entry's `table`, `hdbtable` or `cdstable`.
  - **`.xsodata`:** `with` and `without`, `key` and `keys`, `concurrencytoken` and `etag`, `aggregates … of`, the `principal` and `dependent` lists of an association, and the lists after `over` for the link table.
  - **Header of a data file:** an `.hdbtabledata` import without `column_mappings` fills the table from the header of its CSV file by name. Find All References lists the matching header field, and Rename edits it after confirmation, together with the header names that other imports of the same file map. The field gets the import's quote character when the new name needs one; with `"do_quote": false`, such a name is refused.
  - **OData properties:** a service cannot give a property another name, so its clients see the new name. A warning names the services that expose the column.
  - **Still not read:** calculation views, analytic privileges and flowgraphs. When a rename leaves the old name in such files, a warning lists them.
- **Definition, Hover and Completion in Artifact Files:** Go to Definition, hover and completion now work on the database object names in CDS models, calculation views, synonyms and their configurations, grants, roles, OData services, table imports and analytic privileges, at the places that Rename and Find All References read. Before, F12 and hover did nothing there.
  - **Go to Definition** opens the object, and for a synonym also its target. An entry that names a repository file, such as `"demo.sales/SALES.hdbtable"`, opens the objects that the file is named after. A name that several objects have opens each of them.
  - **Hover** shows the object's card, one card per object when several match, and for a synonym also its target, including a system view.
  - **Columns:** the foreign keys, `on` conditions, `type of`, index columns and view elements of CDS, the `keys` of `.hdbti` imports, and the column lists and association ends of OData services get definition and hover too.
  - **Completion** offers the workspace objects of the kinds that fit the place, written in its quoting and escapes: JSON, XML, a Classic value, an OData string, or a SQL name in a Classic role. Where the place names a schema, it offers only objects of that schema.
  - **CDS:** association targets, `via entity` and view sources offer the file's own entities and views and the names that `using` brings in. Full names are offered after `using`. Tables that are not CDS entities are not offered.
  - **Table imports and calculation views:** `hdbtable =` offers XS Classic tables. The `resourceUri` of a `.calculationview` offers the repository views as `/<package>/calculationviews/<name>`.

## [0.34.0] - 2026-12-19

Find All References and Rename now work on the columns of tables, views, table types and CDS entities. `HANA-LINT-415` now checks the columns that `INSERT`, `UPDATE`, `UPSERT`, `MERGE` and `DELETE` name, `HANA-LINT-410` checks the `CALL` statements at the top level of scripts, and a table that a script creates and then alters is now known as the script leaves it. Files that have not changed can therefore get new findings, including errors.

### Added

- **Rename and References for Columns:** Find All References and Rename (F2) now work on the columns of tables, views and table types and on the elements of CDS entities and views, in all files of the workspace. Both start on the definition or on any place that reads the column. Before, F2 on a column refused.
  - **SQL and SQLScript:** qualified and unqualified names, also through `WITH` queries, derived tables and table variables; the select list, conditions, `SET` and `INSERT` column lists; the keys, constraints, partitions and foreign keys of a table; `INDEX … ON`, `COMMENT ON COLUMN` and `RENAME COLUMN`.
  - **CDS:** elements, the keys and `on` conditions of associations, `type of`, the indexes of the technical configuration, and the items and conditions of views.
  - **XS Classic:** the columns, `pkcolumns` and `indexColumns` of `.hdbtable` and `.hdbstructure` files, and the SQL of `query` strings.
  - **Views keep their column names:** renaming `a` of `t` to `a_new` turns `SELECT a FROM t` into `SELECT a_new AS a FROM t`. A column that a view takes through `*` takes the new name, and the places that read it change after you confirm them.
  - **Confirmation in the Refactor Preview:** a table name that another object of the workspace also has, a name without a qualifier that another table of the statement or a SQLScript variable may also stand for, and a name read through the `*` of a view.
  - **Refused:** a new name that the table already has, and a rename that would change how a statement reads the old or the new name. Columns of calculation views, columns that come from a `*` or stand for a CDS structure or association, and columns of a table name that several objects have cannot be renamed. Renaming a column needs the workspace index.
  - **Not read:** dynamic SQL strings, XSJS strings, the column mappings of `.hdbtabledata` and `.hdbti` files, OData services, calculation views and analytic privileges. Names there keep the old name.
- **XSDS Fields in Object Literals:** The keys of the object passed to `new Order({ … })`, `$get`, `$find`, `$findAll`, `$build`, `$select`, `$delete` and `$upsert`, and to `$project`, `$matching` and `$aggregate` of a query, now complete from the fields of the entity, with hover and Go to Definition. Nested objects follow structures and associations, and an object in an array is an element of a to-many association. Keys the object already has are not offered again.
- **XSDS Associations and Entity Names:** An association added on import (a field whose value holds `$association`) is now a field of the entity and leads to the fields of its `$entity`. An association through `$viaBacklink`, `$viaEntity`, `$viaTable` or `$on` has several instances, so its fields complete after an index, as in `order.items[0].`.
  - The entity names of `$getEntity`, `$entity` and `$viaEntity` now complete, show hover and go to definition like the path of `$importEntity`, and `$getEntity` gives its variable the fields of the entity. The value of `$viaTable` works like the table name of `$defineEntity`.
  - Rename and Find All References of a CDS entity now include these strings. They are no longer read as SQL strings.

### Changed

- **`CALL` Statements of Scripts (`HANA-LINT-410`):** A `CALL` at the top level of an `.sql` script is now checked against the procedure it calls, like a call in a routine body. That includes the `CALL` statements that **Generate SQL Statement** writes.
  - **Callee:** procedures and library members (`<library>:<member>`) of the workspace index, also through synonyms. After `SET SCHEMA <s>`, a name without a schema matches only objects of `<s>`, of `PUBLIC`, or without a schema.
  - **Arguments:** literals, expressions and function calls are checked against their parameters. A value for an output asks for a parameter marker (`?`). `?` markers themselves are not checked.
  - **Silent:** a call with a client placeholder such as `&id`, `&1` or `${id}`, a call of a procedure that the script creates, alters, drops or renames anywhere, and a procedure that the index does not know or knows with several signatures. Without the index, top-level calls are not checked.
- **Columns of Changed Tables (`HANA-LINT-415`):** The rule now also checks the columns that `INSERT`, `UPDATE`, `UPSERT`, `REPLACE`, `MERGE` and `DELETE` name in the table they change: the column list, the left side of `SET` and the `WHERE` condition. The message, the close-name suggestion and the QuickFix are those of queries.
  - **`MERGE`:** the `ON` condition is checked against both tables, and the `SET` columns and `INSERT` column list of its branches against the changed table.
  - **Table variables:** `UPDATE :lt` and `DELETE FROM :lt` are checked too.
  - **Silent:** `UPDATE … FROM`; the `WHEN … AND` conditions, `SET` right sides and `VALUES` of `MERGE` branches; `WHERE CURRENT OF` and `FOR PORTION OF`; a column qualified by another table; and a name without a qualifier in a subquery, which may be a column of the changed table.
- **Tables Changed in the Same Script:** A table that an `.sql` script creates and then changes is now known as the script leaves it. Before, such a change made the table one whose columns are not all known, so the column checks stayed silent on it. Completion, hover, Go to Definition and every check, including the keys of `HANA-PERF-023`, now see the changes.
  - **Changes read:** `ALTER TABLE` with `ADD (…)`, `ALTER (…)` and `DROP (…)`, adding or dropping a primary key or a unique key, `RENAME COLUMN` and `RENAME TABLE`. A renamed column is renamed in the keys too, and Go to Definition of a renamed table opens the `RENAME` statement.
  - **Still not known in full:** a table changed in another script or before its `CREATE`, or by a change that does not fit it, such as a column that is already there or missing, or a second primary key. A view of the script created between the `CREATE` and a change, and that reads the table, keeps the columns it had at its creation and so is not known in full either.
  - **In the analyzed file**, a statement between the `CREATE` and a change that names the table leaves the table unknown to the checks of that file. Other files still get the final table from the workspace index.
- **Columns of `UNION` Queries:** When every branch of a `UNION`, `INTERSECT` or `EXCEPT` reads the same column at a position, a derived table or `WITH` query over it now passes that column on, so hover and Go to Definition show it.

### Fixed

- **Schema Flexibility Enabled by `ALTER TABLE`:** After `ALTER TABLE t ENABLE SCHEMA FLEXIBILITY`, an insert may add columns to `t`, but the table still counted as one whose columns are all known, so `HANA-LINT-415` could report a column added that way. The table now counts as one whose columns are not all known, as after `CREATE … WITH SCHEMA FLEXIBILITY` or `ALTER SCHEMA FLEXIBILITY`.

## [0.33.0] - 2026-12-19

Rename and Find All References for database objects now also work in XSJS code, OData services, table data and table imports, and on the members of SQLScript libraries across files. **Expand `*` into columns** becomes the QuickFix of `HANA-PERF-004`, can expand every `*` of a list at once, and wraps long lists the way the formatter does.

### Added

- **Rename and References in XSJS Code:** Find All References and Rename for database objects now read `.xsjs` and `.xsjslib` files, and both can start there.
  - **SQL strings:** strings that read as SQL, also when `+` joins them into a statement, and the first argument of `prepareStatement`, `prepareCall`, `executeQuery`, `executeUpdate` and the XSUnit `SqlExecutor` methods. Like other dynamic SQL, the names in these strings change only after you confirm them in the Refactor Preview. Each edit keeps the quotes and escapes of its string.
  - **XSDS:** the objects that `$importEntity` and `$defineEntity` name change with the rename.
  - **Hover and Go to Definition** now also work on the objects and columns in SQL strings.
  - JavaScript variables are still renamed by VS Code's own JavaScript support.
  - **Not read:** `loadProcedure` of `$.hdb`, and a statement that starts with a variable, such as `prefix + ' FROM t'`.
- **Rename and References in OData Services, Table Data and Table Imports:** Find All References and Rename for database objects now read `.xsodata` services, the `target_table` of `.hdbtabledata`, the `table`, `hdbtable` and `cdstable` of `.hdbti`, and the secured models of `.hdbanalyticprivilege` files. Both can start there, too.
  - **OData entity sets:** an entity without `as` takes the name of its entity set from its object. A rename of the object adds `as "<old name>"`, so the service keeps its entity set.
  - **File entries:** an entry that names a repository file, such as `"demo.sales/SALES.hdbtable"` in an OData service or a classic role, now counts as a reference of the objects of that file. Find All References lists it, and Show Call Hierarchy shows it as a user.
  - **Not read:** a model URI with wildcards, XS Classic `.analyticprivilege` files and flowgraphs. Calculation views still cannot be renamed, so an analytic privilege that secures one is found but not changed.
- **Library Members Across Files:** Find All References and Rename now work on the procedures, functions and variables of a SQLScript library in all files. They start on a member's header, on a variable in its library, on `lib:member` or `alias:member` in any file, and on a call by another member of the library.
  - A rename changes only the member name. The library name or alias stays.
  - Renaming a `PUBLIC` library variable now updates the other files, without asking for confirmation, while the workspace index is on.
  - Inside a library, a call without the library name counts as a member call only when the member is defined before the caller, as SAP HANA resolves such names. A call of a later member stays a call of a procedure or function of the schema.
  - **Refused names:** a new name that another member or variable of the library has, or that a later member calls without the library name.
- **Expand `*` into Columns as a QuickFix:** `HANA-PERF-004` (`SELECT *` in stored logic) now offers **Expand \* into columns** as its preferred QuickFix, from anywhere on the warning. Before, Ctrl+. on the warning offered only the suppression actions. The result is the same as that of the refactor, and the QuickFix is offered when the refactor is.
- **Expand all `*` into Columns:** On a select list with several `*` items, such as `SELECT o.*, c.*`, the light bulb offers **Expand all \* into columns**, which writes out all of them in one edit. It is also the QuickFix of `HANA-PERF-004` for such a list, so the warning goes away for the whole list. `*` items of subqueries and of other `UNION` branches stay.

### Changed

- **Layout of Long Expanded Lists:** With `hanasql.format.oneItemPerLine` without `select`, **Expand \* into columns** now fills the lines of a list that does not fit, the way the formatter wraps a long line. Before, it put one column per line, and formatting the result changed it.

### Fixed

- **Procedures Named Like a Built-In Function:** Find All References and Rename missed `CALL log(1)` when `log` is a procedure or library member of the workspace that has the name of a built-in function, such as `LOG`, `UPPER` or `ROUND`. Neither started on such a call, and parameter names in it (`CALL log(a => 1)`) were not updated. Such a call is now also colored as a procedure. A built-in function in an expression, such as `x = log(2, 8)`, stays a built-in function.
- **`lib:variable` in Local Renames:** Renaming a local variable `maxval` also changed the `maxval` of `u:maxval`, which names a variable of a library. Inside a library, `other:maxval` was read as the library's own variable `maxval`. Neither part of `lib:member` now counts as a local name.

## [0.32.0] - 2026-12-18

This release adds new ways to work with the database objects of the workspace: a call hierarchy, Go to Symbol in Workspace, generated statements and a refactoring that expands `*` into columns. `.hdbtabledata` files are now checked against the workspace index, so files that have not changed can get new findings, including errors.

### Added

- **Call Hierarchy for Database Objects:** **Show Call Hierarchy** (Shift+Alt+H) now works on tables, views, table types, procedures, functions, libraries, synonyms, sequences, CDS entities and calculation views. It shows who uses an object and what the object uses, one level at a time and across all files of the workspace, also files that are not open.
  - **Uses:** the same names that Find All References finds, in SQL, SQLScript, CDS, XS Classic artifacts, synonyms, roles, grants and the data sources of calculation views.
  - **Users:** a routine, view, table or synonym is the user of the names in its definition. A script, a trigger or a role that uses an object outside any definition shows as its file.
  - **Synonyms** are levels of their own: their users come in, their target goes out.
  - **Unknown names:** objects the workspace does not define are marked as such. An `EXEC` or `EXECUTE IMMEDIATE` whose text is built at run time is marked, because the objects it uses are not known.
- **Go to Symbol in Workspace:** Ctrl+T now finds the tables, views, table types, procedures, functions, libraries and their members, synonyms, sequences, CDS entities, views and types, and calculation views of the workspace, also in files that are not open. Each object is listed with its full name, such as `SALES.ORDERS` or `acme.sales::ORDERS`, so `ORDERS`, `ordr` and the qualified name all find it. Its kind is shown next to it, and a second word such as `ORDERS view` narrows the list by kind.
- **Generate Statements:** On the name of a table, view, CDS entity, procedure, function, sequence or synonym of the workspace, the light bulb offers **Generate SELECT for …**, and likewise `INSERT`, `UPDATE`, `DELETE`, `UPSERT … WITH PRIMARY KEY`, `CALL`, `GRANT`, `REVOKE` and `DROP`, each where it applies.
  - **Content:** the statement lists the columns, uses the primary or unique key in the `WHERE` of `UPDATE` and `DELETE`, and names every parameter of a `CALL`. Tables without a key get no `UPDATE` or `DELETE`, because these would change every row. A synonym gets the statements of its target, under its own name.
  - **Tab stops:** the values, the grantee, the privilege and a schema that the files do not name.
  - **Placement:** in a `.sql` script the statement goes after the current statement. From any other file it opens in a new SQL document, so artifacts stay deployable.
  - **Layout:** the statement follows your `hanasql.format` settings.
  - **SAP HANA: Generate SQL Statement…** in the Command Palette, and in the Explorer menu of a file that defines objects, does the same for any object of the workspace.
- **Expand `*` into Columns:** On a `*` or `o.*` in a select list, the light bulb offers **Expand \* into columns**, which writes out the columns the `*` stands for.
  - **Sources:** tables, views, synonyms, CDS entities and table functions of the workspace, `WITH` queries, subqueries, and SQLScript table variables and table parameters. Hidden columns are left out.
  - **Names:** with several sources, every column takes its source's alias. A name gets quotes when it needs them, or when the statement quotes its names.
  - **Layout:** the list follows your `hanasql.format` settings and the indentation of the formatter, with one column per line when it does not fit on the line. Formatting the result changes nothing.
  - The action is not offered when a column of a source is unknown, for system views and calculation views, or when two columns or sources have the same name, so the expanded list always returns the same columns as the `*`.
- **Table Data Checks (`HANA-LINT-501` – `507`):** `.hdbtabledata` files are now checked against the workspace index and the data files of the workspace:
  - **`501` (error):** `target_table` names a view, a synonym or a table in another schema. For a synonym of a table, a QuickFix writes the table.
  - **`502` (warning):** no `.csv`, `.properties` or `.tags` file of the workspace folder matches `file_name`. A QuickFix corrects a name that differs only in letter case.
  - **`503` (error):** a key of `column_mappings`, an entry of `import_columns` or a key of an include or exclude filter is not a column of the table. A QuickFix offers a close column name.
  - **`504` (error):** a mapping by header name without `"has_header": true`, from a `.properties` file, or with a name that the CSV header lacks. A QuickFix offers a close header name.
  - **`505` (error):** a column number below 1, a fraction, or a number past the last column of the file.
  - **`506` (error):** an import without `column_mappings` whose file has no header, or whose header has names that are not columns.
  - **`507` (error):** `import_settings` without `import_columns`, or `import_columns` outside `import_settings`, with a QuickFix that moves it.
  - The CSV header is read with the delimiter and quote character of `type_config`. Targets the index does not know, tables whose columns are known only in part, headers that cannot be read with certainty and files the index has not read yet are not reported. The rules are off when `hanasql.analyze.syntax` is `false`.
- **IntelliSense in `.hdbtabledata`:** Completion offers the tables of the workspace for `target_table`, those of the same workspace folder first, and the table's columns in `column_mappings`, `import_columns` and the filters, without those already named. Hover shows the table and its columns, and Go to Definition opens them.

### Changed

- **Variables and Outputs Passed to a `CALL` (`HANA-LINT-004`, `007`):** An argument of a `CALL` is now judged by the parameter it is passed to, when the procedure is in the same file or in the workspace index.
  - A variable passed as `:lv_count` to an `OUT` or `INOUT` parameter is filled by the call, so `HANA-LINT-004` no longer reports it as never assigned.
  - A variable or output parameter passed only to an `IN` parameter, with or without `:`, is read, not filled. `HANA-LINT-004` and `HANA-LINT-007` now report it when nothing else assigns it.
  - Calls of procedures that are not known stay silent, as before.

### Fixed

- **Rename Symbol on Names That Cannot Be Renamed:** F2 on a column, a keyword, a property of an XS Classic artifact or a comment no longer opens the rename box and then ends in "No result". It now says at once why the name cannot be renamed. On an object name, it says that renaming database objects needs the workspace index when `hanasql.sql.workspaceIndex` is off.
- **`GRANT` and `REVOKE` Layout:** The formatter now keeps the privileges of `GRANT SELECT, INSERT ON t TO r` on the statement line. Before, it broke the privilege list over several lines, as if each privilege started a clause. The same applied to `REVOKE … FROM`.
- **`GRANT` and `REVOKE` Letter Case:** With `keywordCase: lower`, privilege words such as `ADMIN`, `METADATA` and `DEBUG`, object kinds after `ON` such as `PSE`, and `WITH ADMIN OPTION` stayed in upper case. They now follow `keywordCase`. The object, the grantees and columns of the same names in other statements keep their case.

## [0.31.1] - 2026-12-14

This release fixes Rename for database objects when you rename several times, use the Refactor Preview, or delete files in between. Some of these problems also removed tables from completion and hover.

### Fixed

- **Renaming an Object Again:** After a rename with the Refactor Preview, the next rename of the same object could be refused with "may be one of several objects" until VS Code was restarted. An open diff of the file had the same effect. Previews and diffs no longer count as files of the workspace.
- **Tables Missing After Closing a Tab:** A file that was created or renamed in VS Code was forgotten when its tab was closed, so Rename, completion, hover and Go to Definition no longer knew its objects. The same happened to an open file that was deleted and created again on disk, until it was edited.
- **Renames in Quick Succession:** A rename right after another one no longer works with the old names.
- **Deleted Files:** A rename no longer writes back a file that was deleted on disk while its tab was open. Open tabs with unsaved changes are still updated. The objects of a folder that is deleted right after a rename no longer stay in completion.
- **Names That Differ Only in Letter Case:** Where the file system ignores letter case, as on Windows, renaming an XS Classic table from `CARTS` to `carts` changed the references but not the file that gives the table its name. Such a rename is now refused with a message. Objects whose name is written in the file can still be renamed this way; only the file keeps its name.

## [0.31.0] - 2026-12-13

Find All References and Rename now work on tables, views, procedures and other database objects in all files of the workspace. The analyzer checks more code in libraries and triggers, so code that has not changed can get new findings, including errors.

### Added

- **Rename and Find All References for Database Objects:** Both now work on tables, views, table types, procedures, functions, libraries, synonyms, sequences and CDS entities, also in files that are not open. Before, Rename refused these names.
  - **Where it looks:** SQL and SQLScript, CDS, XS Classic `query` and `depends_on` values, synonym configurations, roles, grants and the data sources of calculation views. Each place keeps its quotes, schema and namespace.
  - **File names:** a file that is named after its object is renamed, too. `.sql` scripts keep their names.
  - **Uncertain places:** a name that another object has, too, and a name in dynamic SQL are changed only after you confirm them in the Refactor Preview.
  - **Refused names:** a new name that another object already has, or that would change the meaning of a statement, is refused with a message.
  - **Not included:** XSJS code, `.xsodata`, `.hdbtabledata` and `.hdbti` files are not searched, so check them yourself after a rename. Columns, calculation views and library members cannot be renamed yet.
- **Callers of a Renamed Parameter:** Renaming a parameter of a procedure or function now also updates the callers that pass it by name, such as `CALL p(iv_id => 1)`, in all files. Rename also works on the name in such a call.
- **Trigger Rows and Library Variables:** Rename, Find All References, Go to Definition and hover now work on the `REFERENCING` rows and tables of a trigger and on the variables of a library. After `:new_row.`, completion offers the columns of the trigger's table. Renaming a `PUBLIC` library variable does not update other files.
- **XS Data Services (XSDS) Entities in XSJS:** The strings of `$importEntity` now complete the CDS namespaces, contexts and entities of the workspace, and the table name of `$defineEntity` its tables and views.
  - The entity and its instances complete their fields, also through structures and associations, such as `order.customer.name`.
  - Hover and Go to Definition work on the strings and the fields.
  - No fields are offered when the options of the call rename or ignore some.

### Changed

- **Variables After `:`:** Completion now offers exactly the variables that are visible at the cursor, each with its declaration. New in the list are table variables without a `DECLARE`, parameters without `IN` or `OUT`, declarations between `AS` and `BEGIN`, quoted names, trigger rows and library variables. Variables of a block that has ended or of another routine are no longer offered.
- **Checks in Libraries:** The procedures and functions of a library now get the checks for undeclared names (`HANA-LINT-405`, `406`), table variables used as single values (`407`) and inserts into table variables (`412`), as other routines do. A write to a library constant is an error (`401`), and so is a value that does not fit the type of a library variable, such as `'abc'` for an `INT` (`408`).
- **Checks in Triggers:** With the workspace index, a value that does not fit the column of a trigger row, such as `new_row.due = 'soon'` for a `DATE`, is now an error (`HANA-LINT-408`). A transition table after `FROM` without `:` is a warning (`HANA-LINT-008`).
- **Quick Fixes for File and Object Names (`HANA-LINT-301`, `302`):** "Rename object" now also changes the references in other files, and "Rename file" the XS Classic roles that name the file.

### Fixed

- **Table Parameters Without `:` (`HANA-LINT-008`):** `SELECT id FROM it` in the first statement of a body is now a warning when `it` is a table parameter, because it reads a database table of that name. Before, only later statements were checked.
- **`WITH` Queries Named Like a Table Variable (`HANA-LINT-008`):** `WITH it AS (SELECT id FROM :it) SELECT id FROM it` is no longer reported.
- **Code After an Incomplete Loop:** After a `FOR` loop with an error in its first line, such as a missing `IN`, variables now work in the rest of the body. Before, Rename changed only some of the uses, completion and hover missed names, and `HANA-LINT-008` could report a correct name.

## [0.30.0] - 2026-12-13

SQL and SQLScript now have semantic highlighting, and the workspace index also reads `.sql` scripts and calculation views. The analyzer uses the new objects, so code that has not changed can get new findings, including errors.

### Added

- **Semantic Highlighting for SQL and SQLScript:** Names are now colored by what they mean, not only by how they are spelled.
  - **SQLScript names:** parameters, variables, constants, table variables, cursors and conditions each have a token type, also where they are written without `:`.
  - **Names that look like keywords:** a column or alias called `type`, `date` or `key` no longer has the color of a keyword. A keyword of a clause that continues on the next line, such as `NULLS` and `LAST`, keeps it. In some statements, mostly for administration, such a name can still look like a keyword.
  - **Workspace objects:** tables, views, table types, functions, procedures, libraries and sequences have a token type each. They keep their colors until you set your own in `editor.semanticTokenColorCustomizations`. The README lists the types and has an example.
  - It needs a theme with semantic highlighting, such as the built-in ones, or `"editor.semanticHighlighting.enabled": true`.
- **More Files in the Workspace Index:** Completion, hover, Go to Definition and the checks now also know the objects of these files:
  - **`.sql` scripts:** tables, views, table types, procedures, functions, libraries, synonyms and sequences that a script creates. An artifact file with the same name comes first. The checks ignore an object that the script drops later or that any script alters or renames.
  - **HDI tables and views:** `.hdbmigrationtable`, `.hdbdropcreatetable`, `.hdbprojectionview` and `.hdbvirtualtable`. A virtual table has no columns in the index, because they come from the remote source.
  - **Calculation views:** `.calculationview` and `.hdbcalculationview` with their output columns, in XS Classic as `_SYS_BIC."<package>/<view>"`. No check relies on these columns.
  - **Sequences:** `.hdbsequence`, with hover and Go to Definition in `<sequence>.NEXTVAL`.
- **Sequence Names in Completion:** Where a statement can take a new sequence value, completion now offers the sequences of the workspace and inserts `ORDER_NO.NEXTVAL`. This covers the select list of a query, `INSERT INTO ... VALUES (...)`, `INSERT ... SELECT` and the right side of `SET` in an `UPDATE`.
- **First or Last Row of an Unsorted Table Variable (`HANA-LINT-009`):** `:lt.id[1]` and `:lt.id[RECORD_COUNT(:lt)]` are now a warning when the query that fills `lt` reads a sorted source, such as a subquery or a view with `ORDER BY`, but does not sort its own result. A QuickFix adds the `ORDER BY`. Table variables with a `SEARCH KEY` and queries that return one row are not reported.

### Changed

- **Tables and Types That a Script Creates:** When a script creates a table or table type and then uses it, the checks now read its columns from the script, also without the workspace index. This covers `HANA-LINT-009`, `407`, `408`, `411`, `412`, `414` and `415`. For example, `SELECT quantity FROM stock;` is an error after `CREATE TABLE stock (id INTEGER, qty INTEGER);`. Nothing is reported when the script also alters, renames or drops the object.
- **Cross Products (`HANA-PERF-023`):** With the workspace index, the rule now knows which table a column without a qualifier belongs to, so it checks queries such as `SELECT * FROM sales, regions WHERE amount > 0`. It no longer reports a table that the query reads by its full primary or unique key, such as `settings` in `WHERE t.name = 'CURRENCY'`, because that is at most one row. Unique indexes of `.hdbindex` files and CDS entities count, too.

### Fixed

- **Columns Named Like Clause Words:** `OFFSET`, `WINDOW`, `OPTION`, `BULK`, `RETURNING` and `NULLS` are now accepted as column names. Before, `ORDER BY page, offset` was an error (`HANA-SYN-024`), and its QuickFix removed the comma. The columns after such a name were also missing from completion and checks. When SAP HANA Cloud is your only target platform, `WINDOW` stays a clause word, because it is reserved there.
- **Rename and Find All References in SQLScript:** Names used after a labeled block (`load: BEGIN ... END load;`) are now found. Before, Rename changed the declaration and left these uses behind. The first declaration after `BEGIN SEQUENTIAL EXECUTION` and the cursor in `WHERE CURRENT OF` are found, too.
- **Cross Products Next to `OR`, `NOT`, `BETWEEN` and `CASE` (`HANA-PERF-023`):** These words in the `WHERE` clause no longer turn the rule off.
- **Missing Problems While Typing:** A `FROM` list with a subquery that is not closed yet, such as `FROM a, b, (SELECT ...`, no longer makes all SQL problems of the file disappear.
- **Tables With Flexible Schema (`HANA-LINT-415`):** A column that is not in the definition of a table `WITH SCHEMA FLEXIBILITY` is no longer reported, because an insert can add it.
- **Quick Fix for `TOP` and `LIMIT` (`HANA-LINT-009`):** Adding an `ORDER BY` is no longer offered for a query with `DISTINCT`, `GROUP BY` or an aggregate, where the result could be invalid SQL.
- **Views With a Comment:** A view with `COMMENT '...'` before its column list now has the right column names in completion, hover and checks.

## [0.29.0] - 2026-12-12

The analyzer now reports column names that a query's tables do not have. Code that has not changed can get new errors.

### Added

- **Column Names (`HANA-LINT-415`):** A column that none of the tables of a query has is now an error, in the select list, the `WHERE` clause and join conditions. Procedures, functions, SQL scripts and views are checked, including subqueries and the SQL in XS Classic views.
  - **Close names:** for `prize`, the message asks `Did you mean price?` and a QuickFix writes the name. It also finds names that differ only in letter case, such as `note` for a column created as `"Note"`, and adds the quotes.
  - **Known columns:** the columns of tables, views, table functions and CDS entities come from the workspace index. Those of `WITH` queries, subqueries and table variables can also come from the file itself.
  - **Not reported:** a name that may belong to a table whose columns are not all known, such as one outside the workspace or a system view. `GROUP BY`, `HAVING`, `ORDER BY` and the columns that `INSERT`, `UPDATE`, `MERGE` and `DELETE` name are not checked.
  - To turn the rule off, set `"HANA-LINT-415": "off"` in `hanasql.analyze.rules`.

### Fixed

- **Tables That a Script Creates or Changes:** When a file creates, alters, renames or drops a table, view or type, the checks no longer use the columns of an object with the same name in another file. Before, `HANA-LINT-408` and `412` could report a correct insert into a table variable.
- **Changed Table Functions:** When the columns that a table function returns change, open files and **Analyze Workspace** results that use the function are now analyzed again.

## [0.28.0] - 2026-12-12

Completion now knows the columns of the tables, views and table variables that a query reads. The analyzer uses them, too, so code that has not changed can get new findings.

### Added

- **Columns Without a Qualifier:** Where a statement reads columns, such as in the select list, `WHERE`, `ON`, `GROUP BY`, `ORDER BY`, `SET`, `MERGE` or the column list of an `INSERT`, completion now offers the columns of its tables, also when `FROM` comes after the cursor. Hover and Go to Definition work on these names, too.
  - A name that several tables have is inserted with its alias, such as `o.ID` and `c.ID`.
  - `WITH` queries, derived tables and subqueries offer their own columns.
- **Join Conditions:** After the `ON` of a join, completion offers the whole condition, such as `c.ID = o.CUSTOMER_ID`, when a foreign key or an association in the workspace connects the tables. After `JOIN`, the connected tables come first, each with its condition.
- **Columns of Table Variables:** SQLScript table variables now have columns in completion, hover and Go to Definition, in `FROM :lt` and in `:lt.`. The columns come from the declared type, the assigned query, another variable or the output of a `CALL`. What the file itself defines works without the workspace index.
- **Columns of System Views:** The columns of the `SYS` views, `DUMMY` and the `_SYS_STATISTICS` views are now completed like those of your own tables, and hover shows their type and unit. Completion offers only the columns that your target platforms have.
  - It also works through a `.hdbsynonym` whose target is in `SYS`, `PUBLIC` or `_SYS_STATISTICS`, as HDI containers reach these views. Hover on the synonym shows the columns of the view.
  - With `hanasql.sql.systemObjects` set to `qualified`, a system view written without a schema gives no columns.
- **Returned Columns (`HANA-LINT-414`):** A query or table variable that a table function returns, or that is assigned to an `OUT` table parameter, is now checked against the declared columns. `title AS ItemName` for a declared `"ItemName"`, an expression without an alias, another name, and too many or too few columns are errors. The declared names in another order are a warning. For a query, a QuickFix writes the declared name as the alias. Nothing is reported when the columns are not known for certain, such as for `SELECT *` from a table that is not in the workspace.
- **Hover on Data Types and Keywords:** Hover on a data type now shows its range, length or precision and its synonyms. Hover on a keyword, `@` annotation or system variable such as `::ROWCOUNT` shows what it does, usually with its syntax. Before, it showed only the kind of word and its platforms. Completion shows the same text.

### Changed

- **Types of View Columns:** A column of a view now has the type of the column it reads, through joins, `WITH`, set operators, synonyms and other views, and `SELECT *` lists the columns of its tables. This covers SQL, XS Classic and CDS views, also when they read a system view. Completion, hover and the outline show the types. Expressions and function calls still have no type.
- **More Code Checked (`HANA-LINT-408`, `411`, `412`):** These rules now also check values that come from a view or a system view, and inserts into a table variable that gets its columns from a query. For example, `INSERT INTO :lt VALUES (1);` is an error after `lt = SELECT ID, NAME FROM CUSTOMERS;`. When a table changes, files that use a view on it are checked again.

### Fixed

- **Synonyms of Remote Sources:** A synonym whose target has a `remote` source no longer takes the columns of a workspace object with the same name. Before, completion and checks such as `HANA-LINT-412` used the wrong columns.
- **One Alias in Two Queries:** When a query and its subquery use the same alias, completion after `x.` now offers the columns of the table that the alias means at the cursor.
- **Hover on `CHAR(10)` and `NCHAR(10)`:** Where they are data types, as in `c CHAR(10)` or `CAST(a AS CHAR(10))`, hover now shows the type instead of the function of the same name.
- **Platforms of Words:** `DAYDATE` and `LONGDATE` are now offered for SAP HANA Cloud, and `MASK`, `USERGROUP`, `CLIENTSIDE` and `KEYPAIR` for the other platforms.

## [0.27.0] - 2026-12-12

The analyzer now reads statements it used to skip, such as the one after `IF ... THEN`. Code that has not changed can get new findings, including errors for SQL injection.

### Added

- **Columns of CDS Entities:** The columns of `.hdbcds` and `.hdbdd` entities now have the names and SQL types that SAP HANA creates them with, also when a type or an associated entity is in another file. Completion, hover, the outline and Go to Definition show them, and `HANA-LINT-408`, `411` and `412` check code that uses the entities.
  - **Types:** CDS types are read as SQL types, such as `String(10)` as `NVARCHAR(10)` and `LocalTime` as `TIME`. A `type` of your own and `type of <element>` are followed to the type behind them.
  - **Structures:** an element of a structured type, or an inline structure, is one column per nested element, such as `"address.zip"` and `"address.city"`.
  - **Associations:** a managed association gives its foreign key columns, such as `"customer.id"` for `customer : Association to Customer`.
  - Where the index does not know every column, such as for an entity that another file extends, hover and completion say so and inserts are not checked. The place of a value is never checked for a CDS entity, because its table can have the columns in another order.
- **CDS Table Types:** A structured type that creates a table type can now be used as the type of a parameter or variable, with completion and checks. These are every structured `type` in `.hdbdd`, except after `@GenerateTableType : false`, and `table type` in `.hdbcds`.
- **Files Checked Again When a CDS Type Changes:** When a type or the key of an entity changes, open files and **Analyze Workspace** results that read an entity built on it are analyzed again.

### Changed

- **Missing Exception Handler (`HANA-LINT-002`):** The hint no longer asks for a handler in every procedure that changes data, since SAP HANA rolls back the transaction after an unhandled error. It now marks a `COMMIT` between two changes of a procedure without a handler, or in a loop with a change, because an error after it leaves the work half done. Each procedure of a file is checked on its own.
- **Changes in Loops (`HANA-PERF-005`):** `INSERT`, `UPDATE`, `DELETE` and `MERGE` on a table variable (`INSERT INTO :lt ...`) are no longer reported, since they change no table.

### Fixed

- **Statements That Rules Skipped:** The security, performance and lint rules for SQLScript now check the first statement after `THEN`, `ELSE`, `LOOP`, `BEGIN SEQUENTIAL EXECUTION` and the header of an exception handler. Before, `IF :a = 1 THEN EXEC 'DROP TABLE ' || :name; END IF;` got no `HANA-SEC-001`. Some rules also stopped after a `x = CASE ... END;`, and `LOOP ... END LOOP` did not count as a loop for `HANA-PERF-005` and `HANA-PERF-015`.
- **Exception Handlers Without a Block (`HANA-LINT-001`):** For a handler that is an `IF` or a loop, the QuickFix now wraps the whole statement. Before, it cut the `IF` apart. A `RESIGNAL` in its `ELSE` branch is now seen.
- **Queries in Exception Handlers (`HANA-PERF-002`):** A query in an exception handler no longer counts as mixing SQL with `CE_*` functions.
- **CDS Definitions That Start With `define` or `temporary`:** `define view`, `define entity` and `temporary entity` are now in the workspace index.

## [0.26.0] - 2026-12-11

### Added

- **Checks Across Files:** The analyzer now reads the workspace index, so code that uses procedures, functions, table types, tables and views of other files is checked as if they were in the same file. Without the index, every rule reads the file alone, as before.
  - **`CALL` arguments (`HANA-LINT-410`):** calls of procedures of other files and of library members (`lib:member(...)`, `alias:member(...)` after `USING ... AS alias;`, `"app::lib":member(...)`) are now checked against their parameters, also through synonyms.
  - **Writes and reads through `CALL` (`HANA-LINT-401` – `403`, `HANA-LINT-008`, `HANA-LINT-407`):** an argument bound to an `OUT` or `INOUT` parameter of a procedure of another file counts as a write, and a bare name passed to an `IN` parameter is read as a database table.
  - **Types of other files:** a variable or parameter of a table type of another file (`IN it "app::tt_orders"`), `TABLE LIKE` and `ROW LIKE` a table or view, `LIKE <table>.<column>`, a table variable bound to an `OUT` table parameter of a called procedure, a scalar function of another file, and a column in a query now have known types and columns. `HANA-LINT-407`, `408`, `410` and `411` report on them as on types declared in the file.
  - **Callers analyzed again:** when a procedure, function or synonym changes its signature, the open documents that call it are analyzed again, as are closed files with results from **Analyze Workspace**.
- **Analyze Workspace With the Index:** Closed files are now analyzed with the workspace index, so they get the same findings as when they are open in an editor. A caller that is closed keeps its `CALL` findings. When `hanasql.sql.workspaceIndex` is turned on or off, the results are analyzed again, after a running index build ends.
- **Inserts Into Table Variables (`HANA-LINT-412`):** `INSERT INTO :lt [(<columns>)] VALUES (...)`, `:lt.INSERT((...))` and `:lt.(<columns>).INSERT((...))` are now checked against the columns of the table variable: too many or too few values, a column it does not have or that is named twice, and a value of known type that does not convert to its column. A literal that does not fit its column is reported by `HANA-LINT-408` and `409`, as for a variable. `INSERT ... SELECT`, `UPSERT`, `REPLACE`, `MERGE` and table variables whose columns are not known are not checked.
- **Misspelled Table Type Names (`HANA-LINT-413`):** A parameter, variable or `RETURNS` type that names no object of the workspace index is now a warning when the index holds a name close to it, such as `IN it_orders "app::tt_ordrs"`, with the QuickFix `Did you mean "app::tt_orders"?`. A name that differs only in letter case is reported too. After `TABLE LIKE` and `ROW LIKE`, tables and views are suggested.
- **Row Order of Sources in Other Files (`HANA-LINT-009`, `HANA-PERF-020`):** The workspace index now records which views, table functions and procedure outputs return sorted rows.
  - **`HANA-LINT-009`:** `TOP`, `LIMIT`, `STRING_AGG` and `ROW_NUMBER` over a sorted view or table function of another file, or over a table variable bound to a sorted output of a called procedure, are reported, with a QuickFix that adds the matching `ORDER BY`.
  - **`HANA-PERF-020`:** a sorted output of a called procedure that only later queries read is reported, since its sort is lost. It is not reported when the output is read by position, passed whole to another `CALL`, bound to the caller's own `OUT` parameter, or when every query that reads it has its own `ORDER BY`.

### Fixed

- **Scalar Function Calls Assigned to Undeclared Names (`HANA-LINT-405`):** `zz = "app::f_rate"(:x);` is now reported when the index resolves the call to a scalar function of another file. A call followed by an operator, such as `zz = f(:x) + 1;` or `zz = s.c - 1;`, is now reported with or without the index, since its value cannot be a table.
- **Workspace Index on Windows:** A workspace opened with an upper-case drive letter, such as `C:\proj`, now gets index updates from disk, keeps the folder path in completion details, and lets **Analyze Folder** run on its folders.
- **Folders Created or Renamed on Disk:** The files of a folder created, copied in or renamed on disk are now indexed. Before, the objects of a renamed folder disappeared until the index was rebuilt.

## [0.25.0] - 2026-12-11

### Added

- **Workspace Objects in IntelliSense:** The tables, views, table types, procedures, functions, libraries, CDS entities and views, and synonyms defined in the workspace files are now indexed in the background, without a database connection. HDI DDL, classic `.hdbtable`, `.hdbview` and `.hdbstructure`, `.hdbcds`, `.hdbdd`, and `.hdbsynonym` with `.hdbsynonymconfig` are read.
  - **Completion:** objects after `FROM`, `JOIN`, `UPDATE`, `INTO`, `CALL` and `USING`, also inside a started `"...` name, and their columns after an alias or a table name (`o.`), also through a synonym.
  - **Hover and Signature Help:** hover shows an object's columns or parameters, and signature help shows the parameters of a called procedure, function or library member.
  - **Go to Definition (F12):** opens the file that defines an object or a column.
  - **Outline:** an artifact lists its objects with their columns and parameters.
  - Turn it off with `hanasql.sql.workspaceIndex`. **SAP HANA: Rebuild Workspace Index** reads the files again. The exclusions of `hanasql.analyze.workspace.exclude` apply.
- **`SYS` System Views and `DUMMY`:** Hover and completion now know the 631 system and monitoring views of `SYS` and the `DUMMY` table, with their columns for SAP HANA Platform and SAP HANA Cloud. They work after `SYS.` or `PUBLIC.` and also without a schema after `FROM`, `JOIN` or a `FROM` list `,` (`FROM M_TABLES`), where a workspace object of the same name comes first. Set `hanasql.sql.systemObjects` to `qualified` to keep them to `SYS.` and `PUBLIC.` when your own tables share names with system views.
- **Highlighted Object References:** The name a statement refers to is now highlighted like the name a `CREATE` statement defines, whether it is written `orders`, `s.orders` or `"S"."app::orders"`. This covers names after `FROM` and each `,` of a `FROM` list, `JOIN`, `INSERT INTO`, `UPSERT`, `REPLACE`, `MERGE INTO ... USING`, `UPDATE`, `TRUNCATE TABLE`, `REFERENCES` and `CALL`, table functions, and named table types after `RETURNS`, `DECLARE` and `IN`, `OUT` or `INOUT` parameters. References get the scopes `entity.name.type.object` and `entity.name.function.object`, so a theme can colour them apart from definitions. Keywords, built-in functions, `SQLSCRIPT_*` objects, table variables and the `FROM` of `EXTRACT`, `TRIM` or `REVOKE` keep their own colours.

### Fixed

- **Table Functions That Return a Named Table Type (`HANA-SYN-029`):** A function with `RETURNS tt_order` or `RETURNS "SALES"."acme.sales::tt_order"` is now a table function, so `RETURN SELECT ...` in its body is no longer reported as only allowed in a table function. A missing `RETURN` or a bare `RETURN;` in such a body is reported as in a `RETURNS TABLE (...)` function.
- **Quoted CDS Element Names (`HANA-SYN-026`):** Double-quoted element names in `.hdbdd` and `.hdbcds` entities and types, such as `"COST CENTER" : String(10);` or `key "ID" : Integer;`, are now read as element names. A missing `:`, type or `;` next to a quoted name is now reported, with the name quoted as written.

## [0.24.0] - 2026-12-10

### Added

- **Values of the Wrong Kind (`HANA-LINT-407`):** A table variable, an array or a scalar used where SQLScript expects another kind of value is now an error. All three are read as `:<name>`, so the mix-up otherwise shows only when SAP HANA creates or runs the routine:
  - **Tables and arrays as scalars:** next to an arithmetic or comparison operator (`IF :lt_orders > 0 THEN`), as a condition by itself, as an argument of a built-in function that takes neither (`ABS(:lt_orders)`), or assigned to a scalar (`lv_count = :lt_orders;`).
  - **Scalars as tables or arrays:** after `FROM`, `JOIN` or `DELETE FROM` (`SELECT * FROM :lv_count`), as the argument of a function that takes only a table or an array (`UNNEST(:lv_count)`, `RECORD_COUNT(:lv_name)`), or assigned to a table variable.
  - **Other mix-ups:** a query assigned to a declared scalar (`lv_count = (SELECT COUNT(*) FROM orders);`), an index on a scalar or on a table variable that is read (`:lv_count[1]`), and a cursor read as a value.
  - What arrays support stays valid, such as `:la || :lb`, `SELECT :la FROM dummy` and `lt[2] = (1, 'a');`. A variable whose kind is not certain, such as a parameter of a named table type, a `ROW` variable or a loop variable, is never reported.
- **Literals That Do Not Fit the Declared Type (`HANA-LINT-408`, `HANA-LINT-409`):** A literal given as a `DECLARE` or parameter default, bound with `=>` to a `DO` parameter, or assigned to a variable, array element, row field or table cell is now checked against the declared type:
  - **Errors (`HANA-LINT-408`):** a string that is no number for a numeric type (`INTEGER DEFAULT 'many'`), decimal places for an integer type, a value outside the range of an integer type or `DOUBLE` (`TINYINT DEFAULT 300`), more digits before the decimal point than `DECIMAL(p, s)` holds, a string or binary string longer than the declared length (`VARCHAR(3) DEFAULT 'ABCD'`), a date or time that does not exist (`DATE DEFAULT '2024-13-45'`, `TIME'10:30:99'`), and a typed literal that does not convert to the target (`DATE = TIME'12:00:00'`).
  - **Hints (`HANA-LINT-409`, off by default):** a quoted number for a numeric type (`INTEGER = '10'`), with the QuickFix `Remove the quotes: 10`, and a number for a string type (`NVARCHAR(10) = 42`). Turn it on with `hanasql.analyze.rules`.
  - Extra decimal places are rounded, not reported, and dates written in another session date format stay valid. `BOOLEAN` targets are not checked.
- **`CALL` Arguments That Do Not Fit (`HANA-LINT-410`):** A `CALL` of a procedure created in the same file is now checked against its parameters: too many arguments, a parameter without a default that no argument binds, a named argument the procedure does not have or that is given twice, a literal or expression for an `OUT` or `INOUT` parameter, a table, array or scalar for a parameter of another kind, and a type that does not convert, such as a `TIME` variable for an `IN` parameter of type `DATE`. Procedures of other files, library members, functions and calls that mix positional and named arguments are not checked beyond their named arguments.
- **Built-in Function Arguments That Do Not Fit (`HANA-LINT-411`):** In a routine body, a built-in function call is now an error when no signature of the function takes its number of arguments, such as `ROUND takes 1 to 3 arguments, and this call passes 4.`, or when an argument of known type does not convert to any type the function accepts, such as a `TIME` variable for `ADD_NANO100`. Functions with keyword forms, such as `TRIM`, `EXTRACT`, `CAST` and `COUNT(DISTINCT ...)`, are not counted, and conversion functions such as `TO_TIMESTAMP` accept any input.

### Fixed

- **Function Hover and Signature Help:** `NULLIF` now shows the type of its first argument as its result instead of `INTEGER`. `TO_CHAR` shows its optional format argument again, and `CONCAT` shows its form for two arrays.

## [0.23.0] - 2026-12-06

### Added

- **Undeclared Condition Names (`HANA-LINT-406`):** A condition name in `SIGNAL`, `RESIGNAL` or a handler's condition list that no declaration in scope has is now an error, such as `SIGNAL no_dat;` or `DECLARE EXIT HANDLER FOR no_data RESIGNAL;` without `DECLARE no_data CONDITION`. When one declared condition is a likely typo, the QuickFix `Replace 'no_dat' with 'no_data'` is offered. Conditions declared in an outer block or between `AS` and `BEGIN` count. `SQLEXCEPTION`, `SQLWARNING`, `SQL_ERROR_CODE <n>`, a bare `RESIGNAL`, routines with `##IF` conditional compilation and `LIBRARY` members stay silent.
- **Misplaced Pragma Scopes (`HANA-SYN-005`):** `@pushscope(...)` and `@popscope()` are now reported where SAP HANA does not allow them, with one diagnostic each instead of follow-on errors:
  - **In a parameter list**, including `DO (...)`, and **between `AS` and `BEGIN`:** use single pragmas there instead.
  - **After a single pragma of the same run:** the QuickFix `Move single pragmas after the pragma scopes` puts the scopes first.

### Fixed

- **Missing `)` (`HANA-SYN-003`):** One unclosed `(` is now reported where the group must end, such as `Missing ')' before 'LANGUAGE' to close '('.`, instead of a missing `,` on every following line. The rest of the statement is still checked. The group end follows what the group is: a parameter list ends at the routine header words, a call at `AS`, `FROM` or a clause word, a subquery at a second `SELECT`, a table element list at a table option such as `PARTITION BY`, the lower bound of `BETWEEN` at its `AND`, a hierarchy source query at a hierarchy clause word, and any group at an `AND` or `OR` that starts a line left of its `(`. `SUM(a AS total FROM t GROUP BY b)` now blames `SUM(`.
- **Missing Words Named:** `SIGNAL ... MESSAGE_TEXT = '...'` without `SET` and a simple `CASE grade 'A' THEN ...` without its first `WHEN` now report the missing word. `END FOR` or `END LOOP` without `;` before the next statement reports a missing `;`, as `END IF` does, and `CREATE VIEW v` followed by `SELECT` on the next line reports a missing `AS`.
- **Cursors Declared Between `AS` and `BEGIN`:** The query of such a cursor is now checked like a cursor in a block, so `ORDER BY;` there is reported.
- **Statements After a Pragma:** A pragma such as `@AnalyzerSuppress('X')` before `IF`, `WHILE` or `BEGIN` no longer reports their `END` as unexpected, and one before `DECLARE` no longer makes the next declaration misplaced. A pragma right before `END` or `ELSE` no longer derails the rest of the file. Single pragmas before a declaration between `AS` and `BEGIN` are now valid. A statement without its `;` before a line starting with a pragma is reported as a missing `;`.

## [0.22.0] - 2026-12-05

### Added

- **Cross Products Without a Relating Condition (`HANA-PERF-023`):** A query that multiplies two row sources because nothing relates them is now reported as information, with `hanasql.analyze.performance`:
  - **`FROM` lists:** `FROM parcels p, depots d WHERE p.weight_kg > 20` is reported on `depots d`, and `FROM a, b, c WHERE a.k = b.k` on `c`.
  - **Joins:** a join condition that does not relate the joined sides, such as `ON 1 = 1`, `ON p.state = 'NEW'` or `LEFT JOIN s ON s.name = 'X'`, is reported on the condition.
  - Sources related through another table, an `EXISTS` subquery or the `WHERE` clause stay silent, and so do `CROSS JOIN`, `NATURAL`, `USING`, `DUMMY`, one-row sources such as `TOP 1` or an aggregate without `GROUP BY`, table functions, `LATERAL` and correlated derived tables, and a `ONE` join cardinality. A condition with an unqualified column may belong to either table, so it silences the query.
- **Duplicate Declarations (`HANA-LINT-404`):** A name declared twice in one block (`DECLARE x INT;` twice, or `DECLARE v, v INT`), a repeated routine or `DO` parameter, a repeated declaration between `AS` and `BEGIN`, and a repeated `RETURNS` name are now errors. Inner blocks that hide an outer name stay valid.
- **Assignments to Undeclared Variables (`HANA-LINT-405`):** `zz = 1;` or `arr[1] = 5;` without a declaration, or an assignment to a variable after its block or `FOR` loop has ended, is now an error. Assignments that may declare a table variable, such as `lt = SELECT ...`, `lt2 = :lt1` or a table function call, stay valid, and so do row fields, `INTO` targets and `LIBRARY` members.
- **Misspelled Data Types Everywhere (`HANA-SYN-021`):** A misspelled built-in type is now reported in routine parameters, `RETURNS`, `DECLARE` (also `TABLE (...)`, `ROW (...)` and cursor parameters), the declarations between `AS` and `BEGIN`, view and `DO` parameters and `CAST`, not only in column definitions, with the same `Replace` QuickFix. A short name such as `CHR(10)` counts as a typo when `(` follows. User-defined, quoted and qualified type names stay valid.

### Fixed

- **Missing `THEN`, `DO` or `WHEN` (`HANA-SYN-020`, `HANA-SYN-025`):** `IF :n > 10` without `THEN` is now reported where `THEN` is missing, instead of an unexpected `END IF` further down or a missing `;`. The same holds for `ELSEIF`, `WHILE` and `FOR` without `DO`, `CASE WHEN a > 1 'x'` without `THEN`, `CASE a > 1 THEN ...` without `WHEN`, and a `MERGE` branch without `WHEN` or `THEN`. Each gets an `Insert` QuickFix.
- **Missing `,` (`HANA-SYN-023`):** A missing `,` before `CASE` in a select list or a function call, between the precision and scale of `DECIMAL(15 2)`, and between two `SET` assignments of an `UPDATE` is now reported.
- **`FROM` Without Its Source (`HANA-SYN-025`):** `FROM` followed by `JOIN`, `,`, `WHERE`, `WITH HINT`, `FOR UPDATE` or the next statement in a block is reported as a missing table reference. The same holds for `EXPORT ... FROM` without a table, view or query.
- **`GRANT` and `REVOKE`:** A missing `ON` (`GRANT SELECT, INSERT t TO r`), a missing `,` between privileges, a missing grantee after `TO` or `FROM`, and `REVOKE ... ON t r` without `FROM` are now reported, with `Insert` QuickFixes. Valid privileges such as `SELECT ANY TABLE`, `SELECT CDS METADATA` and `SELECT (c1) ON t` no longer report a missing `,` in a select list.
- **Regular Expression Functions:** Valid calls of `LOCATE_REGEXPR`, `OCCURRENCES_REGEXPR`, `REPLACE_REGEXPR`, `SUBSTRING_REGEXPR` and `SUBSTR_REGEXPR` with `FLAG`, `IN`, `WITH`, `FROM`, `OCCURRENCE` and `GROUP` no longer report a missing `,` for each clause. Mistakes in their clause list are now reported: a misspelled clause word with a `Replace` QuickFix, a clause out of order, repeated or not valid for the function, a missing pattern, `IN` or value, and a stray operand. `AFTER` before the pattern of `LOCATE_REGEXPR` is highlighted as a keyword.

## [0.21.5] - 2026-12-05

### Fixed

- **Incomplete DML Statements Are Reported (`HANA-SYN-025`):** An `INSERT`, `UPSERT`, `REPLACE`, `UPDATE`, `DELETE` or `MERGE INTO` statement that lacks a required part no longer passes silently, at the top level or inside `BEGIN ... END`:
  - **`UPDATE`:** `UPDATE t SET;` reports a missing assignment. `UPDATE t a = 1` reports a missing `SET`, with the QuickFix `Insert 'SET'`.
  - **`VALUES`:** `VALUES 1, 2` gets the QuickFix `Enclose the VALUES list in parentheses`, and `VALUES` without a list is reported. A value list right after the table or its column list, as in `INSERT INTO t (a) (1)`, gets `Insert 'VALUES'`.
  - **Missing table or source:** `DELETE FROM WHERE ...`, `INSERT INTO VALUES (...)` and `MERGE INTO t ON ...` without `USING` are reported. The data lake form `DELETE WHERE CURRENT OF c` stays valid.
- **Incomplete SQLScript Statements and Parameters (`HANA-SYN-025`):**
  - **Conditions and loops:** `IF`, `ELSEIF` or `WHILE` without a condition, and a `FOR` loop without its variable, range, `..`, bound or cursor. `FOR i 1..3` gets `Insert 'IN'`, and `FOR r c DO` gets `Insert 'AS'`.
  - **Declarations and cursors:** a `DEFAULT` without a value, a condition without its error code, and a cursor declaration without `FOR` or its query. `DECLARE CURSOR c SELECT ...` gets `Insert 'FOR'`. `OPEN`, `FETCH` and `CLOSE` without a cursor are reported, and `FETCH c v` gets `Insert 'INTO'`. The data lake forms `FETCH c;` and `FETCH NEXT c INTO ...` stay valid.
  - **Routine parameters:** a parameter without a data type (`IN a, ...`) and a table type without columns (`TABLE ()`, `RETURNS TABLE ()`).
- **Mismatched End Labels (`HANA-SYN-020`):** `lbl: BEGIN ... END other;` gets `Replace 'other' with 'lbl'`. A block without a label that ends with `END lbl;` gets `Remove label 'lbl'`. A labeled block also no longer makes a later `IF` look like it is outside the routine.
- **Incomplete DDL Statements Are Reported (`HANA-SYN-025`):**
  - **Missing name:** `CREATE TABLE (a INT)`, `CREATE VIEW AS ...`, `CREATE INDEX ON t (a)`, `CREATE SEQUENCE;`, `ALTER TABLE;` and `DROP TABLE;`.
  - **Empty lists:** `CREATE TABLE t ()`, `ALTER TABLE t ADD ()`, an empty column list of an index, key or partition, and a data type without its size, such as `VARCHAR()`.
  - **Missing keywords, with an `Insert` QuickFix:** `PRIMARY` without `KEY`, a column's `NOT` without `NULL` (or `HIDDEN`), `FOREIGN KEY (...)` without `REFERENCES`, `CREATE VIEW v SELECT ...` without `AS`, `CREATE INDEX i t (a)` without `ON`, and `GRANT SELECT ON t r` without `TO`.
  - **Other missing parts:** a column `DEFAULT` without a value, a view without its query, and an index without its column list.
  - **`ALTER TABLE t ADD c INT`:** SAP HANA requires the parentheses, and the QuickFix `Enclose the column definitions in parentheses` adds them.
  - **Misspelled data types (`HANA-SYN-021`):** a column type such as `INTEGR`, `NVARCHR` or `TIMESTAP` gets `Replace` with the built-in type. User-defined types are not affected.
  - Table groups (`CREATE`, `ALTER` and `DROP TABLE GROUP`), `NOT HIDDEN`, `DEFAULT 0 NOT NULL` and statistics without a name stay valid.
- **Any Table Type Parameters:** `IN it TABLE(...)` and `OUT et TABLE (...)` in a procedure, function or library member no longer report `Unexpected '...'`.
- **`CREATE TABLE IF NOT EXISTS`:** This data lake form no longer reports a missing `,` on almost every column. A real mistake in its column list is reported once.
- **Missing `;` Before a Table Group Statement:** After an `ALTER` statement, a `DROP`, `CREATE` or `ALTER TABLE GROUP` statement on the next line without a `;` before it is now reported, with `Insert ';'`.
- **Highlighting:** `ON USERGROUP`, `ON PSE`, `ON JWT | SAML | X509 PROVIDER` and `STRUCTURED PRIVILEGE` in `GRANT` and `REVOKE`, and `IF NOT EXISTS` in `CREATE` statements, are now highlighted as keywords.

## [0.21.4] - 2026-12-05

### Fixed

- **Words Reserved Only on SAP HANA Cloud:** SAP HANA Cloud reserves 20 words that SAP HANA Platform does not: `ARRAY`, `AT`, `AUTHORIZATION`, `BETWEEN`, `BY`, `COLLATE`, `EMPTY`, `FILTER`, `GROUPING`, `NO`, `NOT`, `OF`, `OVER`, `RECURSIVE`, `ROW`, `TABLE`, `TO`, `UNNEST`, `WINDOW` and `WITHIN`. When `hanasql.targetPlatforms` is `["cloud"]` alone, they now count as reserved:
  - **Declared names (`HANA-SYN-045`):** `CREATE COLUMN TABLE t (no INT, row NVARCHAR(10))` or `DECLARE window INT` reports the unquoted name, with the QuickFix `Quote as "NO"`, `Quote as "ROW"` or `Quote as "WINDOW"`.
  - **`NOT` and `OVER` (`HANA-SYN-025`):** `SELECT NOT FROM t` reports a missing operand after `NOT`, and `SELECT SUM(a) over FROM t` a missing window specification after `OVER`, since neither can be a column name or alias on SAP HANA Cloud.
  - Any other platform set, including the default, `["hdi"]` and `["hdi", "cloud"]`, keeps the words both platforms reserve. Quoted names such as `"ROW"` stay valid everywhere.

## [0.21.3] - 2026-12-05

### Fixed

- **Incomplete Queries Are Reported (`HANA-SYN-025`):** A query that lacks a required part no longer passes silently, at the top level or inside `BEGIN ... END`:
  - **Joins:** a join without `ON` (`FROM t JOIN u WHERE ...`) reports `missing 'ON' after 'u'`, with the QuickFix `Insert 'ON'`. `ON` without a condition is reported too.
  - **Missing parts:** `NOT` or `EXISTS` without an operand in a condition; `LIMIT` or `OFFSET` without a value; `ORDER BY`, `GROUP BY` or a window's `PARTITION BY` without an item; `UNION`, `INTERSECT`, `EXCEPT` or `MINUS` without a query; empty parentheses `()` as an operand or `IN` list; a subquery that starts with `FROM`; and `OVER` without a window after a window function such as `ROW_NUMBER()`.
  - **Missing `AS`:** a common table expression without `AS` (`WITH c (SELECT ...)`) and a `CAST` without `AS` (`CAST(a INT)`) get the QuickFix `Insert 'AS'`.
- **`IN` Lists and Repeated Modifiers (`HANA-SYN-024`):**
  - An `IN` list without parentheses (`a IN 1, 2`) is reported. When the list ends at a clause word or `;`, the QuickFix `Enclose the IN list in parentheses` adds them.
  - `DISTINCT DISTINCT`, `DISTINCT ALL`, `ASC DESC` and the like are reported, with a QuickFix that removes the second word.
- **Valid Forms Stay Valid:** These keep working without errors:
  - `CROSS JOIN`, `NATURAL JOIN` and `USING (...)`.
  - Nested joins such as `t JOIN u JOIN v ON ... ON ...`. These used to report two missing operators.
  - `IN (SELECT ...)`, `IN (:lt)`, and `IN` inside regular expression functions.
  - `NOT`, `EXISTS` and `OVER` used as column names or aliases, such as `SELECT SUM(x) over FROM t`.

## [0.21.2] - 2026-12-04

### Fixed

- **Missing `;` Between Top-Level Statements (`HANA-SYN-025`):** In a `.sql` file, a missing `;` between two complete statements is now reported on the first word of the second one, with the QuickFix `Insert ';'`. This covers any statement after the `END` of a routine or `DO` body, on the next line or the same one, and a statement on a new line after another one when it starts with a query, `INSERT INTO`, `UPDATE`, `DELETE`, `UPSERT`, `MERGE INTO`, `CALL`, `COMMIT`, `ROLLBACK`, `DO BEGIN`, `GRANT`, `REVOKE`, `IMPORT`, `EXPORT`, `COMMENT ON`, `EXPLAIN PLAN`, `ALTER SYSTEM` or a DDL verb with an object, such as `DROP TABLE`. Clauses that start with such a verb stay valid, as in `ALTER TABLE t DROP CONSTRAINT c`, `ALTER SYSTEM ALTER CONFIGURATION`, `GRANT CREATE SCHEMA TO u` or `MERGE PARTITIONS`. The `;` after a file's last statement and after a routine's final `END` stays optional, and `END WITH HINT (...)` and headerless HDI artifacts are unchanged.
- **One Error Instead of Several:** `UPDATE t SET a = 1` followed by `DELETE FROM u;` on the next line reported a missing operator, often several times. It is now one missing `;`. A missing `;` no longer hides the next statement's own error, so `SELECT a FROM t` followed by `SELECT FROM u;` reports both.
- **Statements After `WITH` Clauses and `END`:** A `WITH` clause such as `WITH SYSTEM VERSIONING ...` or `WITH HINT (...)` no longer hides a missing `;` before a following `SELECT`. `END` followed by a statement such as `COMMIT;` on the next line is no longer read as a block label. Both also apply inside `BEGIN ... END`.
- **Code After a Routine's `END`:** A `DO BEGIN` block after a routine whose `END` has no `;` no longer reports its `DECLARE`s as misplaced (`HANA-SYN-029`). The missing `;` check now also continues after an R or GraphScript routine.

## [0.21.1] - 2026-12-04

### Added

- **Reserved Words as Declared Names (`HANA-SYN-045`):** A reserved word used as an unquoted name is now an error, with the QuickFix `Quote as "<WORD>"`. This covers `DECLARE` names (variables, constants, table variables, cursors, conditions), routine and cursor parameters, `FOR` loop variables, and the columns of `CREATE TABLE`, `ALTER TABLE ... ADD | ALTER`, `TYPE ... AS TABLE` and `TABLE (...)` types. Before, `CREATE COLUMN TABLE t (where INT)` passed, and `FOR where IN 1..3` reported a missing operator. Quoted names such as `"WHERE"` and non-reserved keywords such as `name` or `type` stay valid.

### Fixed

- **Missing Keywords Are Reported (`HANA-SYN-025`):** When a word allows only one continuation and it is missing, the check no longer stops silently. It reports the missing word on the word before the gap, such as `missing 'BY' after 'RESET'`, with an `Insert` QuickFix. Where several words are possible, as after `NO` in a sequence or `NULLS` in `ORDER BY`, each is offered. A misspelled keyword is still a typo (`HANA-SYN-021`). This applies to sequences, `GROUP BY` and `ORDER BY`, joins, `IS [NOT] DISTINCT FROM`, `CREATE OR REPLACE`, table constraints and options, user groups, `EXEC ... READS SQL DATA`, anonymized views and `EXPLAIN PLAN`.
- **Sequences:** `,` between sequence options (`START WITH 1, INCREMENT BY 1`) is no longer reported as unexpected. A missing option value after `START WITH`, `INCREMENT BY`, `MAXVALUE` and the like is reported, and so are mistakes inside the `RESET BY` query.
- **Missing `;` Between Statements (`HANA-SYN-025`):** In a `BEGIN ... END` body, a missing `;` is now reported between a statement and a following DDL statement (`DECLARE`, a query, an assignment, DML or `CALL` before `CREATE`, `ALTER`, `DROP`, `RENAME` or `TRUNCATE`), and between `CREATE` or `ALTER` and a following query. When a missing `;` let the next statement read as a clause, as in `CREATE USERGROUP g` followed by `DROP USERGROUP g;`, the missing `;` is now reported instead of a missing keyword with a QuickFix that made it worse.
- **Exception Handlers and Declarations:** A handler header without `EXIT` or `CONTINUE`, `HANDLER` or `FOR`, without a condition or without a handler statement is now reported with an `Insert` QuickFix, and so is a token that cannot be a condition. A `DECLARE` without a data type, an unexpected word after the type and a missing `,` in `DECLARE i j INTEGER` are reported too. `DECLARE r ROW (a INT, b NVARCHAR(5))` no longer reports a missing comma.
- **`SIGNAL` Statements:** `SIGNAL` without a condition name or `SQL_ERROR_CODE`, `SQL_ERROR_CODE` without an integer code, and `SET` without `MESSAGE_TEXT` are now reported. `RESIGNAL;` stays valid.
- **One Error for an Incomplete Statement Before `END`:** An incomplete statement directly before `END` no longer also gets a missing `;` error. A complete statement there still does.
- **Misspelled Clause Words Before `(` (`HANA-SYN-021`):** `WITH ANONYMISATION (...)`, `WITH ASSOCIATONS (...)` and `CONNECT RESTRICTON (...)` are reported as typos with a `Replace` QuickFix, instead of as missing commas inside the parentheses. Calls and CTEs with similar names keep their comma check.
- **Pragmas Before Routine Parameters (`HANA-SYN-023`):** A pragma such as `@AnalyzerSuppress('...')` in front of a parameter is no longer reported as a missing comma. A pragma that follows a parameter without a `,` still is.

## [0.21.0] - 2026-12-04

### Added

- **Writes to Constants and Input Parameters (`HANA-LINT-401` – `403`):** SQLScript code that writes to a `CONSTANT` is reported as an error (`HANA-LINT-401`), and so is a write to an `IN` table parameter declared with `SEARCH KEY`, which SAP HANA does not allow to change (`HANA-LINT-402`). Writes are assignments (also to an array element, a row field or a table cell), `SELECT`, `FETCH` and `EXEC ... INTO`, table variable operations such as `:t.INSERT` or `DELETE FROM :t`, and a `CALL` argument bound to an `OUT` or `INOUT` parameter of a routine in the same file. A write to any other `IN` parameter is valid, because it changes only the routine's copy, so `HANA-LINT-403` is off until `hanasql.analyze.rules` gives it a severity. The rules run with `hanasql.analyze.syntax`.
- **SQL Hints:** Hover and completion now know all 305 documented hints, not only 5. Inside `WITH HINT (...)`, completion offers only hints, and a hint's card shows its syntax, a description, its category and platforms, and whether it is deprecated. Hint names are highlighted only in a hint list, so a table named `RESULT_CACHE` or a column `hash_join` stays a name, and so do hint arguments such as `ROUTE_BY(t)`.
- **`TEXT_FILTER` Function:** `TEXT_FILTER(<grouping_column>)` is a new built-in function, with highlighting, hover and completion.

### Changed

- **Administration, Security and Import/Export Keywords:** About 90 phrases now highlight words that are keywords only next to a certain neighbour, such as `THREADS`, `CREDENTIAL`, `REPLICA`, `MASK`, `RETENTION`, `SERIES` and `PROVIDER`, in import and export, backup and recovery, users and providers, PSEs, result caches, replicas, tenant databases, `ALTER SYSTEM`, grants and table clauses. Inside a `TM_*` text-mining call, `SEARCH`, `TERM` and `DOCUMENT` are highlighted when each clause is on its own line. The same words used as column, table or CTE names stay identifiers.
- **List Clause Words:** The words that open a list are highlighted: `GROUPING SETS`, `BEST`, `TEXT_FILTER`, `FILL UP`, `WITH OVERVIEW`, `PREFIX` and `MULTIPLE RESULTSETS` in grouping sets; `WITH EXPRESSION MACROS`, `ANNOTATIONS` and `ASSOCIATIONS`, `PRELOAD`, `PARTITION WITH NAME`, `EXTENDED STORAGE`, `DEFAULT STORAGE` and `PARTITIONING ON ANY COLUMNS` in views and tables; `FOR XML` and `FOR JSON` in queries; and `COLUMNS`, `NESTED`, `PASSING` and `XMLNAMESPACE` inside `JSON_TABLE` and `XMLTABLE`. A CTE or loop variable with such a name stays a name.
- **`SEARCH KEY`:** `SEARCH` in `SEARCH KEY` of a sorted table variable or table parameter is now highlighted as a keyword. A column named `search` and the table variable method `:lt.SEARCH(...)` are not.

### Fixed

- **`SEARCH KEY` Table Parameters (`HANA-SYN-023`):** `IN it TABLE (...) SEARCH KEY (id)` no longer reports a missing `,` before `SEARCH`. A real missing comma is still reported.
- **System-Versioned Tables (`HANA-SYN-020`):** The `END` of `GENERATED ALWAYS AS ROW END` no longer counts as a block closer. Before, a system-versioned table reported a stray `END` on valid SQL. Inside a routine or a `DO` block, it also ended the body early, so variables and parameters were reported unused and an exception handler's `RESIGNAL` was missed.

## [0.20.0] - 2026-12-03

### Added

- **R Highlighting:** The body of a `LANGUAGE R` or `LANGUAGE RLANG` routine is now highlighted as R, with the R grammar that VS Code ships. R names are no longer colored as SQL keywords, and a quote in an R comment no longer starts a SQL string. A body line that holds only `end` (R prints the variable `end`) ends the grammar's R region early. The extension's semantic tokens color the rest of the body as R, where `editor.semanticHighlighting.enabled` allows it. The default themes allow it.
- **R Procedures in SAP HANA Cloud (`HANA-MIG-030`):** SAP HANA Cloud has no R integration, so a `LANGUAGE R` or `LANGUAGE RLANG` procedure cannot be deployed there. It is reported as an error when `cloud` is the only target platform, and as a warning when `cloud` is one of several. There is no QuickFix, because the logic has to be written another way.
- **Routine Language Hover:** Hovering the word after `LANGUAGE` shows a card for the routine language: `SQLSCRIPT`, `R` / `RLANG`, `GRAPH` or `AFLLANG`, with the platforms that support it and a note when your target platforms don't.

### Changed

- **Routine Language Case:** `hanasql.format.keywordCase` now also applies to `R`, `RLANG` and `AFLLANG` after `LANGUAGE`, as it already did to `SQLSCRIPT` and `GRAPH`. A column named `r` elsewhere keeps its case.

### Fixed

- **R and GraphScript Bodies Kept as Written:** The formatter treated the bodies of `LANGUAGE R`, `RLANG` and `GRAPH` routines as SQLScript and broke them: `<-` became `< -`, R comments were cut at `;`, R names were upper-cased, lines were joined, and `;` was added after GraphScript's `}`. These bodies now stay exactly as written, also when they share a line with `BEGIN` or `END`. The header, `BEGIN`, `END` and the statements after the routine are formatted as before. A format range that covers only part of such a body leaves it unchanged.
- **One-Line R Routines:** In a routine written on one line, such as `LANGUAGE RLANG AS BEGIN r <- t; END;`, the `END;` now closes the R body. Before, the formatter left every later statement unformatted, and the following statements were highlighted as R.
- **Code After R and GraphScript Routines Is Checked:** The syntax and style checks stopped at the first R or GraphScript routine of a file, so a misspelled `SELEC` after it went unreported. An apostrophe in an R comment (`# it's`) also hid security findings in later statements and caused false ones. Every rule now checks the code after such a routine. `DO ... LANGUAGE GRAPH BEGIN ... END` blocks are now parsed too.
- **Continued `.hdbtextbundle` Values:** A value continued with a trailing `\` keeps its highlighting on the next line, which was colored as a property key. A value that ends in an escaped backslash (`\\`) ends on its own line.

## [0.19.0] - 2026-11-30

### Added

- **Dark-Theme File Icons:** Every SAP HANA file type now has its own icon for dark themes. Each color is a lighter shade of the light-theme color and reaches a contrast of 5.6:1 to 8.3:1 on the default dark sidebars.

### Changed

- **File Icon Colors in Light Themes:** The amber, green and orange file icons are one shade darker, so they reach a contrast of at least 4.5:1 on light sidebars.

### Fixed

- **Schema Names in Classic View and Sequence Conversions (`HANA-MIG-002`, `HANA-MIG-003`):** Converting a Classic `.hdbview` or `.hdbsequence` to HDI removed the schema name wherever its text appeared, in any letter case. When a package shared the schema's name, `"sales.data::ORDERS"` became `"data::ORDERS"` and `'Sales. Total'` became `'Total'`. Now only a schema qualifier (`"SALES".`, `SALES.` or `sales.`) is removed. Quoted names, strings and comments stay as written.
- **Hierarchy Views in `_SYS_BIC` References (`HANA-MIG-011`):** Only the `/` after the package now becomes `::`. Views generated for a calculation view's hierarchies keep the rest of their name: `"_SYS_BIC"."pkg/CV/REGION/hier/REGION"` becomes `"pkg::CV/REGION/hier/REGION"`. This applies to SQLScript files, Classic view and sequence conversions, `.xsodata` and XSJS.
- **`_SYS_BIC` in XSJS Strings (`HANA-MIG-011`):** Every `_SYS_BIC` reference in a string is reported, not only the first. References in double-quoted strings, written as `\"_SYS_BIC\".\"pkg/CV\"`, are found too, and their QuickFix keeps the escapes.
- **`DEFAULT SCHEMA` QuickFix (`HANA-MIG-010`):** Removing a `DEFAULT SCHEMA` clause that stands on its own line no longer leaves an empty line, and a line that starts with the clause keeps its indentation.

## [0.18.0] - 2026-11-30

### Added

- **Analyze Workspace:** **SAP HANA: Analyze Workspace** (Command Palette) and **SAP HANA: Analyze Folder** (Explorer context menu) check every SAP HANA file of the open folders with your current settings and target platforms. The results stay in the Problems panel without opening the files; open a file to get its QuickFixes. The **SAP HANA Analysis** output channel lists the problems per rule and per file, which helps to size a migration. Folders in `files.exclude`, `search.exclude` and `hanasql.analyze.workspace.exclude` are skipped (by default `node_modules`, `.git`, `gen` and `mta_archives`; set a pattern to `false` to include it), and `files.associations` decides which files count. A run stops after `hanasql.analyze.workspace.maxFiles` files (default 5,000) and can be cancelled. Files over 5 MiB and binary files are skipped and listed. Results follow edits, saves, deletes and setting changes. **SAP HANA: Clear Workspace Diagnostics** removes them.
- **Naming Conventions:** `hanasql.analyze.namingConventions` (off by default) reports SQLScript names without the prefix of your convention as hints: parameters and the return value of a scalar function (`HANA-STYLE-101`), local variables, constants and cursors (`HANA-STYLE-102`), and table type names (`HANA-STYLE-103`). `importExport` follows SAP's sample applications: `im_` for IN and `ex_` for OUT parameters, `lv_` for local scalars, `lt_` for local tables, `c_` for cursors and `tt_` for table types. `hanasql.analyze.namingPrefixes` sets your own prefix per kind, such as `iv_` / `it_` / `ev_` / `et_`, and `custom` checks only the kinds you list. A parameter of a named table type counts as a table parameter, and prefixes match regardless of letter case. Local names get a QuickFix that renames the declaration and every use, offered only when the rename is safe. Parameters get no QuickFix, because callers in other files pass them by name.
- **Identifier Case:** With `hanasql.analyze.styleConsistency` set to `formatter` and `hanasql.format.identifierCase` set to `upper` or `lower`, unquoted identifiers and `:variable` names in the other case are reported as hints (`HANA-STYLE-006`), with a QuickFix for the spot and one for the whole file. Quoted names are never changed.

### Changed

- **Style Hints in Classic Views, Sequences and Migration Tables:** The style consistency hints now also check the SQL in the `query` of Classic `.hdbview` files and the `reset_by` of Classic `.hdbsequence` files. Their fixes stay inside the string, also across line breaks written as `\n`. In `.hdbmigrationtable` files, each `== version` and `== migration` section is checked on its own, and one form is chosen for the whole file.

## [0.17.0] - 2026-11-30

### Added

- **Target Platform Sets:** `hanasql.targetPlatforms` lists every platform a workspace deploys to, such as `["xsc", "xsa"]` during a migration or `["hdi", "cloud"]`. Completion offers only the keywords, data types, functions, built-in libraries, schema objects and configuration parameters documented for those platforms. Hover and signature help still explain the others and note that they are not documented for the target platforms. In a mixed set, no rule is stricter than another platform of the set allows: `CE_*` functions become errors only when `cloud` is the only platform, and the HDI migration hints are hidden only when `xsc` is.
- **Workspace Detection:** When neither `hanasql.targetPlatforms` nor `hanasql.analyze.targetPlatform` is set, the extension reads the workspace. `.xsapp` and `.xsaccess` files mean XS Classic, and `.hdiconfig` and `mta.yaml` files mean HDI or SAP HANA Cloud. The set is updated when such a file is added or removed. Without these files, every platform stays on.
- **Style Consistency Hints:** `hanasql.analyze.styleConsistency` (off by default) reports mixed spellings in SQL and SQLScript files as hints: `<>` next to `!=` (`HANA-STYLE-001`), the letter case of keywords, function names and data types (`HANA-STYLE-002` – `004`), and commas at the start of some lines and the end of others (`HANA-STYLE-005`). `inconsistent` compares with the form most of the file uses, and `formatter` compares with your `hanasql.format.*` settings. Each hint fixes one spot, or every reported spot of its rule in the file. Comments, strings, quoted names and `hanasql-format off` regions are never changed.
- **CSV Imports Without Load Options:** `IMPORT FROM CSV FILE` without `THREADS` or `BATCH` loads on one thread with default commits (`HANA-PERF-021`). A QuickFix adds `THREADS 10 BATCH 10000`, a starting point for column tables.
- **Execution Engine Turned Off:** An `ALTER SYSTEM ALTER CONFIGURATION` that sets `indexserver.ini` `[sql] esx_level` to `'0'` or `hex_enabled` to `'false'` is reported, because it turns the ESX or HEX engine off for every query (`HANA-PERF-022`). The message names the hint that avoids an engine for one query instead.

### Changed

- **`COMMIT` / `ROLLBACK` in Dynamic SQL:** `EXEC 'COMMIT'` and `EXEC 'ROLLBACK'` now explain that the memory of the open transaction is not freed. A QuickFix replaces them with the SQLScript `COMMIT;` or `ROLLBACK;` in procedures where that statement is allowed.
- **`IGNORE_PLAN_CACHE`:** A `WITH HINT (IGNORE_PLAN_CACHE)` gets its own message: the statement is compiled again on every execution.
- **Engine Parameters Are Known:** `esx_level` and `hex_enabled` in the `[sql]` section of `indexserver.ini` are no longer reported as undocumented parameters.

### Fixed

- **Performance Setting for Dynamic SQL:** With `hanasql.analyze.performance` off, dynamic SQL is no longer reported as a performance note. With `hanasql.analyze.security` off, `EXEC 'COMMIT'` / `'ROLLBACK'` keeps its own message.

## [0.16.1] - 2026-11-30

### Fixed

- **One Error for One Missing Semicolon:** When the `;` is missing before an `IF`, `WHILE`, `FOR` or `LOOP` on the next line, only the missing `;` is reported, with `Insert ';'`. The `END IF`, `END WHILE`, `END FOR` or `END LOOP` is no longer also reported as unmatched, with a QuickFix that would have replaced it by `END`. `BREAK` and `CONTINUE` inside the loop are no longer reported as misplaced, and the rest of the block is checked as usual.
- **Compound Statements as Handler Actions:** A handler whose action is an `IF`, `WHILE`, `FOR` or `LOOP` (`DECLARE EXIT HANDLER FOR SQLEXCEPTION`, then `IF ... END IF;`) no longer reports a missing `;` or an unmatched `END IF`, on the same line or the next.
- **`FOR UPDATE` Is No Loop:** A cursor query whose `FOR UPDATE` clause stands on a line of its own is no longer mistaken for a `FOR` loop.
- **Missing Semicolon after `SIGNAL` / `RESIGNAL`:** A statement on the line after `SIGNAL` or `RESIGNAL` without a `;` in between is now reported, with `Insert ';'`.
- **`SET MESSAGE_TEXT` without `=`:** `SIGNAL ... SET MESSAGE_TEXT 'text'` is now reported, with `Insert '='`.

## [0.16.0] - 2026-11-29

### Added

- **Per-Rule Settings:** `hanasql.analyze.rules` turns single rules off or changes their severity (`error`, `warning`, `information`, `hint`), for example `{ "HANA-PERF-003": "off" }`. A rule whose category is switched off stays off.
- **Suppression Comments:** `hanasql-analyze-disable-next-line`, `hanasql-analyze-disable` … `hanasql-analyze-enable` and `hanasql-analyze-disable-file`, each with an optional list of rules and a reason. They work in the comments of every supported language and never inside strings.
- **SQLScript Pragmas:** The native `@AnalyzerSuppress('SAP.<RULE>.<CATEGORY>')` pragma suppresses the matching diagnostics for its next statement, and `@pushscope(@AnalyzerSuppress(...))` … `@popscope()` for everything in between.
- **Suppression QuickFixes:** suppress a rule on the line, in the file, or turn it off in the workspace settings.
- **Split and Join String Literals:** Refactors split a SQL string literal at the cursor into a `||` chain, inline or onto a new line, and join a chain of literals back into one. They are offered only where the value stays the same, such as the SQL of `EXEC` / `EXECUTE IMMEDIATE`, assignments, variable defaults and `SET MESSAGE_TEXT`.

### Changed

- **Precise Syntax Messages:** In queries, DML, `DECLARE`, assignments, `RETURN`, `CALL`, `SIGNAL`, conditions, views, tables and sequences, mistakes are reported with a specific message instead of a generic "Unexpected token": a missing operator or comma, a dangling or doubled operator, a trailing comma, an empty `SELECT` / `FROM` / `WHERE` / `HAVING`, or a missing `;`. More of them come with a QuickFix, such as `Remove duplicate '='`, `Insert ','` and `Remove trailing ','`.
- **More Mistakes Found:** Doubled or dangling operators in `SET` assignments and variable initializers, `SELECT TOP n FROM` without a select list, trailing commas in `GROUP BY`, `ORDER BY` and `SET` lists, and missing commas in `VALUES` and argument lists are now reported.
- **Static Dynamic SQL:** A chain of string literals in `EXEC` / `EXECUTE IMMEDIATE` (`'SELECT a ' || 'FROM t'`) is checked as static SQL, like a single literal.

### Fixed

- **False Errors on Valid SQL:**
  - A handler whose action starts on the next line (`DECLARE EXIT HANDLER FOR SQLEXCEPTION`, then `RESIGNAL;`) no longer reports a missing `;`.
  - `LOCALTOUTC` and `UTCTOLOCAL` with `NULL ON ERROR` or `DEFAULT '<value>' ON ERROR` (SAP HANA Cloud) no longer report missing commas.
  - A keyword is no longer suggested as a typo of another keyword (`WHERE a = 1 of b = 2` is not offered `OR`).
- **Missing Semicolons in SQLScript Blocks:** A missing `;` inside `BEGIN ... END` used to go unnoticed in several places. The two statements were read as one, so the diagnostics of the second statement disappeared as well. A missing `;` is now reported, with `Insert ';'`:
  - between a query and the next `SELECT` or `WITH`, also when the query has column aliases (`... ORDER BY amount DESC`, then `SELECT COUNT(*) ...`);
  - before the `END`, `ELSE`, `ELSEIF` or `WHEN` of the block, also on the same line (`IF :n > 0 THEN x = 1 END IF;`);
  - after `END IF`, `END FOR`, `END WHILE`, `END LOOP`, `END CASE`, a nested `BEGIN ... END` and a library member;
  - before an `=` assignment to a declared variable, parameter or loop variable (`DECLARE v INT`, then `v = 1;`), which used to get a generic "Unexpected" message without a QuickFix.
- **Dynamic SQL Security Rule:** `HANA-SEC-001` no longer fires on a concatenation of string literals only, such as `EXEC 'SELECT 1 ' || 'FROM DUMMY'`.
- **Rename and References:** `:name` placeholders after a nested quoted value that spans several literals of an `EXEC` string are found again.
- **Suppression Coverage:** Suppression comments now also cover the `ALTER SYSTEM ALTER CONFIGURATION` checks (`HANA-LINT-201` – `206`).

## [0.15.0] - 2026-11-29

### Added

- **GraphScript Built-Ins:** Inside `LANGUAGE GRAPH` procedures, functions and `DO` blocks, `SOURCE(...)`, `TARGET(...)`, the `GRAPH(...)` constructor and the type casts are highlighted, with hover and signature help. The casts are `INTEGER`, `BIGINT`, `DOUBLE`, `VARCHAR`, `NVARCHAR`, `DATE` and `TIMESTAMP`, and on SAP HANA Cloud also `TO_INTEGER`, `TO_BIGINT` and the other `TO_*` casts with a default value. Outside these bodies nothing changes: `HIERARCHY(SOURCE (...))`, `NVARCHAR(10)` column types and the SQL `TO_*` functions keep their usual highlighting and hover.
- **GraphScript Declarations:** `GRAPH`, `VERTEX`, `EDGE`, `WEIGHTEDPATH`, `MULTISET`, `SEQUENCE`, `MAP` and `PRIORITYQUEUE` are highlighted as types in declarations and type arguments, such as `VERTEX v(:g, 1);` or `MAP<VERTEX, DOUBLE> m(:g, 1024L);`. Traversal hooks (`ON VISIT VERTEX (VERTEX v) { ... }`) and `BIGINT` literals such as `123L` are highlighted too, and so is the language name in `LANGUAGE GRAPH`.

## [0.14.0] - 2026-11-29

### Added

- **XSJS through TypeScript:** `.xsjs` and `.xsjslib` files are served as JavaScript by VS Code's TypeScript service: completion for locals and built-ins, hover with inferred types, go to definition, references, rename and syntax errors. Works with the built-in TypeScript (a TypeScript server plugin) and with TypeScript 7 (a content mapper; the workspace must be trusted and `node` must be on `PATH`). The `$` API, XSDS and XSUnit are typed without setup. `hanasql.xsjs.languageService: "off"` keeps TypeScript out, and the extension's own XSJS features serve the files instead.
- **XSJS Dialects:** `hanasql.xsjs.dialect` tells XS Classic / `@sap/xsjs` scripts from `@sap/async-xsjs` ES modules (`auto` reads the nearest `package.json`). XS Classic's guarded `catch (e if ...)` is accepted. In `@sap/async-xsjs` files the asynchronous XS API calls return Promises, so a missing `await` shows up as a type error under `// @ts-check`.
- **`$.import` Across Files:** Libraries loaded with `$.import("<package>", "<library>")` are found in the workspace, with completion, hover and go to definition for their members. A library the workspace does not contain gets an information note (`HANA-LINT-010`). A command writes a `jsconfig.json` that includes all XSJS files, so references and rename reach files that are not open.
- **SQLScript Rename & References:** Rename Symbol, Find All References, Go to Definition and Document Highlight for parameters, variables, cursors, conditions, loop variables and implicit table variables, with nested block scopes, conflict checks and a Refactor Preview for edits that might change behavior. Hover shows a variable's type, `CONSTANT`, default and last assignment.
- **Block Completion:** SQL completion offers whole `IF`, loop, handler, cursor, `MERGE INTO`, `WITH`, `DO BEGIN … END` and `CASE` blocks where they are valid (`hanasql.sql.blockSnippets`).
- **Configuration Parameters:** Completion, hover and checks (`HANA-LINT-201` – `206`) for the ini files, sections, keys, values and layers of `ALTER SYSTEM ALTER CONFIGURATION`, from the public parameters of the Platform and Cloud configuration references.
- **System Views and AFL Procedures:** Completion, hover and signature help for the `_SYS_STATISTICS` views and the PAL, APL and BFL procedures after their schema.
- **Performance Rules:** SQL tuning, SQLScript and calculation view rules from the SAP HANA performance guides (`HANA-PERF-008` – `020`, `HANA-PERF-101` – `108`), including `ORDER BY` whose order SAP HANA does not keep.
- **More Checks:** a colon hint on SQLScript variable reads (`HANA-LINT-008`, `hanasql.analyze.variableColon`), unused and never-assigned routine parameters, routines named unlike their file, XS Classic join inputs and star join data categories, and deterministic QuickFixes for more SQL syntax diagnostics.
- **SQL Syntax:** full-text search and text mining clauses, anonymization view clauses, SQL on Files paths and remote hints, and the SAP HANA Cloud data access built-ins.
- **Target Platform `xsa`:** `hanasql.analyze.targetPlatform` accepts `xsa`, resolved to `hdi`.
- **Trademark List:** `TRADEMARKS.md` lists every product and brand name the extension uses, with its owner.

### Changed

- **SQLScript Code Analyzer IDs:** The SAP rule ID is shown once, not repeated in the message, and SAP's rule categories are used.
- **Packaging:** The VSIX contains only the files the extension needs at run time.

### Fixed

- **False Errors on Valid SQL:** valid cursor, table variable, library and end-user test constructs; variable and cursor declarations between `AS` and `BEGIN`; quoted variable references such as `:"Name"`; one CDS select-list alias without `as`; a routine scope no longer ends at a `CASE` expression's `END`.
- **CGUL:** highlighting and checks follow the directives of the Text Analysis Extraction Customization Guide.
- **Migration Hints:** `HANA-MIG-010`, `-011` and `-020` are hidden on the `xsc` target; XS Classic routines that set `DEFAULT SCHEMA` without a schema prefix are checked.
- **IntelliSense:** SQL hover and completion in `.proceduretemplate` and `.hdbmigrationtable`; XSJS completions no longer offer browser globals.

## [0.13.1] - 2026-11-22

### Added

- **Open VSX:** Releases are now also published to [Open VSX](https://open-vsx.org/extension/l1asis/sap-hana-dev-tools), so VSCodium, Cursor and other VS Code forks can install the extension from their built-in marketplace.

### Changed

- **Missing Commas in Table DDL:** A missing `,` in table, index, statistics, partition, window (`OVER (PARTITION BY ...)`) and graph workspace definitions is now reported with an `Insert ','` QuickFix. This covers `.hdbtable`, `.hdbtabletype`, `.hdbmigrationtable`, `.hdbindex`, `.hdbstatistics`, `.hdbcollectionindex` and `.hdbgraphworkspace` files. Typos such as `DEFALT`, `PRIMARYKEY` and `NOTNULL` get a Replace QuickFix.
- **Context Keyword Highlighting:** Column attributes (`FUZZY SEARCH INDEX`, `AUDIT READ`, `DEFAULT LOADABLE`, `SCHEMA FLEXIBILITY`, ...), fulltext options, index types, constraint states (`ENFORCED`, `VALIDATED`, ...), user group clauses, `EXPLAIN PLAN` and graph workspace clauses (`SOURCE`, `TARGET`, `KEY`, `LABEL`) are highlighted as keywords. They are highlighted only inside those clauses, so columns named `source`, `target` or `validated` still look like columns.
- **Function Hovers and Completion:** Every built-in function in the catalog now cites its SAP documentation chapter, and signatures were checked against it. Corrected signatures include `RDF_GRAPH_FROM_GRAPH_WORKSPACE` / `RDF_GRAPH_TO_GRAPH_WORKSPACE`, `MAP_MERGE` / `MAP_REDUCE`, `SPARQL_EXECUTE`, `CROSS_ENCODE`, `CREATE_VECTOR_EMBEDDINGS`, `GET_REMOTE_SOURCE_AI_MODELS` and `TO_CHAR` / `TO_NCHAR`. `HIGHLIGHTED` now returns `NCLOB`, and functions without a documented return type say so instead of guessing.
- **Marketplace Listing:** The description, README and categories (now also *Linters* and *Snippets*) describe the checks, IntelliSense and migration features.

### Fixed

- **False Errors on Valid SQL:** These valid statements no longer report syntax errors:
  - Column attributes such as `HIDDEN`, `GENERATED ...`, `FUZZY SEARCH INDEX ON` or fulltext options were read as a missing comma.
  - `CREATE` / `ALTER USERGROUP` with `CONNECT RESTRICTION`, `SET PARAMETER` or `ENABLE PARAMETER SET`, and `EXPLAIN PLAN SET STATEMENT_NAME = '...' FOR ...`. Only `UPDATE`, `MERGE ... THEN UPDATE` and `SIGNAL` / `RESIGNAL` treat `SET` as a column assignment now.
  - `SERIES_GENERATE(SERIES TABLE ...)` and the other series functions with a `SERIES TABLE` argument.
  - A statement right after `BEGIN AUTONOMOUS TRANSACTION`, `BEGIN SEQUENTIAL EXECUTION` or `BEGIN PARALLEL EXECUTION`.
  - `SELECT` as a privilege name, as in `GRANT INSERT, SELECT ON t` or `AUDITING ALL SELECT ON t`.
- **Specs & Tests:** Specs for table DDL, user group DDL, `EXPLAIN PLAN`, series arguments and context keyword scopes, plus the recorded function catalog decisions. The suite grew to `534` passing tests, and no `@todo` cases are left.

## [0.13.0] - 2026-11-21

### Added

- **Every SAP HANA Artifact Suffix Registered:** The extension now recognizes the remaining documented suffixes:
  - `.hdbscalarfunction` gets SQL highlighting, formatting and checks.
  - `.proceduretemplate` gets SQLScript highlighting, including its `<Parameter>` placeholders.
  - `.hdbtextbundle` gets a properties grammar.
  - `.procedure`, `.hdbflowgraphtemplate`, `.aflpmml`, `.dqconfig`, `.dataflow`, `.epmmodel`, `.epmquerysource`, `.halmscenario` and `.pvsscenario` get XML highlighting and checks, each as its own language with its own file icon.
  - `.searchruleset`, `.textminingconfig`, `.hdbruldec`, `.decrule`, `.hdbsynonymgrantor` and `.hdbsynonymtemplate` reuse their existing languages.
  - `.hdiignore` opens as an ignore file, and `undeploy.json` gets JSON validation.

  `docs/specs/artifacts/artifact-registry.md` lists every suffix, and a test keeps it in sync with the extension.
- **Renamed Suffixes in HDI (`HANA-MIG-013`):** An information hint marks XS Classic suffixes that HDI renamed, replaced or no longer supports, such as `.calculationview`, `.attributeview`, `.hdbtablefunction` and `.hdbremotesource`. Where the content can stay the same, a QuickFix renames the file (`.calculationview` -> `.hdbcalculationview`). Turn it off with `hanasql.analyze.targetPlatform: "xsc"` or `hanasql.analyze.migration: false`.
- **Syntax Checks for 21 More Languages:** Files that had no checks before are now checked:
  - XML artifacts report unclosed tags, attribute values, comments and CDATA, plus malformed attributes (new rule `HANA-SYN-012`), with exact positions. Calculation views get the same, more precise messages.
  - CGUL rule files report unclosed strings and comments, unbalanced brackets and misspelled `#` directives, with a typo QuickFix.
  - `.xsxmla` gets the same checks as `.xsodata`, and five more JSON artifacts (`.hdblogicalschema`, `.hdbsysbicsynonym`, `.hdbvirtualprocedureconfig`, `.hdbvirtualfunctionconfig`, `.hdbafllangprocedure`) get JSON checks and formatting.
- **Structured Filters and Remote Table Replicas `[HDI]` `[CLOUD]`:** `.hdbstructuredfilter` and `.hdbremotetablereplica` are checked for missing clauses (`FOR SELECT`, `ON`, `WHERE` / `CONDITION PROVIDER`, ...), misplaced `NOT LIKE` lists and misspelled keywords, with a typo QuickFix. `CONDITION PROVIDER` is highlighted as a keyword phrase.
- **Query Layout After Assignments (`hanasql.format.embeddedQueryLayout`):** Queries after `lt = ...`, `:=` or `RETURN` are now indented under the assignment, so their clauses no longer look like separate statements. Choose `hanging` (default), `aligned` (under `SELECT`) or `newLine` (`SELECT` on its own line).

### Changed

- **Key Completion Matches the SAP Documentation:** Completion in `.xsaccess`, `.xshttpdest`, `.hdbgrants` and `.hdbrole` now offers the documented keys and values. Wrong ones like `mime_types` and `clientCertificate` are gone, and missing ones like `mime_mapping`, `customHeaders`, `global_roles`, `system_privileges` and `pattern_mode` are added. `.hdbgrants` also offers `reference` and `names` again, as the HDI Deployer accepts them.
- **`.hdiconfig` Plug-in Completion:** All 63 documented plug-ins are offered, including `copyonly` and `table.migration`. The non-existent `com.sap.hana.di.migrationtable` is gone.
- **Structured Filter Formatting:** `FOR SELECT` stays on the header line, and `ON`, `ESCAPE`, `LIKE`, `NOT LIKE`, `WHERE` and `CONDITION PROVIDER` each start their own line.
- **One Language per XS Classic Model:** The shared `xscxmlmodel` language is split into eight languages, one per suffix. If you set `files.associations` or `[xscxmlmodel]` settings for these files, switch to the new language IDs.
- **SAP HANA Studio Files:** `.project`, `.jsdtscope` and `.regiignore` are no longer associated with the extension.

### Fixed

- **Binary Files Treated as JSON:** `.hdbmrjob` (also `.hdbhadoopmrjob` and `.hdbrmjob`), `.hdbvirtualpackagehadoop` and `.hdbvirtualpackagesparksql` hold JAR or SparkSQL content, not JSON. They are no longer highlighted, formatted or checked as JSON and keep only their file icons. `.hdbvirtualpackage` is not a real suffix and is no longer registered.
- **False Error on `CONDITION PROVIDER` Filters:** A structured filter using `CONDITION PROVIDER` no longer reports a bogus `HANA-SYN-023`.
- **Formatter Not Stable on Unclosed Strings:** An unclosed `'...` or `"..."` no longer absorbs the trailing newline, so formatting twice gives the same result even at the line-length limit.
- **Classic `.hdbrole` Quotes `[XSC]`:** `""` inside a catalog name is read as an escaped quote, and a backslash no longer escapes.
- **Specs & Tests:** New specs for the SQL formatter, HANA XML, XS Classic modeled views, structured filters and replicas, JSON artifact properties and the artifact registry, plus rules for citing sources outside the SAP HANA guides. The suite grew to `497` passing tests (`8` tracked `@todo` cases).

## [0.12.0] - 2026-11-19

### Added

- **Embedded SQL in Classic `.hdbview` / `.hdbsequence` `[XSC]`:** The SQL inside `query = "..."` and `reset_by = "..."` is now checked by every SQL syntax rule, plus the security and performance rules. Problems and QuickFixes point at the exact spot in the KV file, outside the `\"` escapes. An unescaped `"` that ends the SQL early is reported, with a QuickFix that escapes the inner quotes.
- **Hierarchy Function Clauses:** Inside the nine clause-syntax `HIERARCHY*( ... )` functions, every misspelled clause or option keyword gets its own diagnostic with a typo QuickFix (`SORCE` -> `SOURCE`, `CYCLE BRKUP` -> `BREAKUP`, `DISTNCE FRM 1 TOO 3`), even several in one call. `DEPTH` without an integer (`DEPTH FIRST`) and `LOAD` without `BULK`, `INCREMENTAL` or a string (`LOAD BY ...`) are reported too, since neither form is documented syntax.
- **Hierarchy Formatting:** The formatter puts each clause of a `HIERARCHY*( ... )` call on its own indented line and cases clause keywords only where they act as keywords, so `START WHERE depth = 1` keeps `depth` as an identifier.
- **Dynamic SQL (`EXEC` / `EXECUTE IMMEDIATE`):**
  - Clause errors: `EXECUTE` without `IMMEDIATE` (QuickFix `Insert 'IMMEDIATE'`), a missing SQL string, `INTO` after `USING`, duplicate clauses, `DEFAULT` without `INTO` or with a different number of values, empty lists, and `READS SQL DATA` typos.
  - New rule `HANA-SYN-043` for binding errors from the SQLScript Reference: mixed `?` and `:<variable>` parameters, a `?` count that differs from the `USING` values, unbound `:<variable>` parameters, and a table variable in both `INTO` and `USING`.
  - A single static SQL literal is checked like any other SQL, with positions mapped through the `''` escapes (`EXEC 'SELCT ...'` -> `SELECT`). Concatenated and variable SQL is never inspected.
- **CDS Lists:** Missing commas are reported, with an `Insert ','` QuickFix, in view select lists, `group by` / `order by` lists, `with parameters` declarations and `technical configuration` index element lists.

### Changed

- **Column on Its Own Line:** `SELECT\n  "ID"\n  "NAME"` is valid SQL, but `"NAME"` most likely needs a comma before it. When a bare column reference is followed by a name on the next line, a warning offers `Insert ','` and `Insert 'AS'`. Wrapped long expressions are not affected.
- **Dynamic SQL in Read-Only Routines (`HANA-SYN-029`):** `EXEC` / `EXECUTE IMMEDIATE` is now allowed in table functions and `READS SQL DATA` procedures, where SAP HANA runs it read-only. It is reported there only when a static SQL string changes data or the catalog (`EXEC 'DELETE FROM t'`), and scalar functions still reject it.
- **Classic KV Values `[XSC]`:** Single-quoted strings (QuickFix `Use double quotes`), parenthesized values, missing commas in value lists (`depends_on = "a" "b"`) and numeric arrays (`[1 2]`) are reported. A value that loses its closing quote no longer swallows the next `key =` line, and an unclosed `[` stops at its `;` instead of misreporting the following entries.
- **Word Operators:** `AND`, `OR`, `NOT`, `IN`, `IS`, `LIKE`, `BETWEEN`, `EXISTS` and the other word operators now use `keyword.other.logical.hanasql`, which gets the keyword colour in all ten default VS Code themes.
- **Context-Aware Keyword Highlighting:** Non-reserved words are highlighted only where they act as keywords:
  - `TO`, `AT` and `OF` everywhere;
  - hierarchy clause and option words only inside `HIERARCHY*( ... )`;
  - fixed phrases such as window frames, `NULLS FIRST`, `WITH HINT`, `WHEN [NOT] MATCHED`, `EXECUTE IMMEDIATE`, `READS SQL DATA` and `WITH [NO] DATA`.

  The same words used as column names (`source`, `depth`, `data`, `no`) stay plain.

### Fixed

- **`WITH ASSOCIATIONS` False Positives:** Views, projection views and tables with `WITH ASSOCIATIONS (...)` no longer report bogus missing commas or operators. A missing comma between two associations and an `ONN` typo are reported instead.
- **Parameterized Views:** `VIEW v (IN p INT, IN q NVARCHAR(10) DEFAULT 'x') AS ...` no longer reports missing commas between parameter names and types.
- **`IN (1 2)`:** One missing comma is reported once, not also as a missing operator.
- **Misleading Hierarchy Errors:** Misspelled hierarchy keywords no longer show up as `Missing operator between 'CACHEE' and 'FORCEE'`.
- **Unclosed Strings in CDS and `.xsodata`:** An unclosed `'` no longer adds a cascading unclosed-`{` error for the enclosing braces.
- **Classic KV Detection:** A broken HDI `.hdbview` that merely mentions a KV key name (`SELECT public FROM ...`) is no longer treated as a Classic KV file.
- **Embedded SQL Highlighting in `.hdbview` / `.hdbsequence`:** SQL comments, clause keywords and escaped identifiers spanning lines are highlighted inside `query` / `reset_by`, keywords after `\n` escapes are recognized, and an unclosed `(` or `HIERARCHY(` no longer swallows the following `key = value;` lines.
- **Specs & Tests:** Spec updates in `docs/specs/diagnostics/syntax-rules.md` (including a table of parser-backed statement families), `sql-sqlscript.md` §4.5, `hdb-classic-kv.md` §4.3 and `cds.md`, plus new broken samples and conformance fixtures, bringing the suite to `429` passing tests (`8` tracked `@todo` cases). Known `@todo` failures in the conformance suite no longer print stack traces.

## [0.11.0] - 2026-11-19

### Added

- **Function Hover Cards (`src/sql/intellisense-core.ts`):** Hover over a built-in function now shows:
  - every documented signature with its return type;
  - a line with the category and the platform tags `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`;
  - a description, a **Parameters** list (type, optional, meaning) and a **Returns** line with the output columns of table functions or the input-to-result type mapping of aggregates (`SUM`, `AVG`, ...).
- **Context-Aware Hover:**
  - `LEFT JOIN` shows the keyword, while `LEFT(` shows the string function.
  - Spatial methods get their card after `.` (`p1.ST_Distance(p2)`, `geom.ST_Area()`).
  - `NEW ST_POINT(1, 2)` shows the constructor overloads, while a column type `ST_POINT(4326)` shows the data type.
  - Niladic values render without parentheses (`CURRENT_DATE -> DATE`).
- **Signature Help:** Every parameter is documented, and optional arguments are separate parameters (`ROUND(<number> [, <position> [, <rounding_mode>]])`). For clause syntax, the active parameter follows the clause keyword you typed last:
  - `HIERARCHY` `SOURCE` / `START WHERE` / `SIBLING ORDER BY` / `DEPTH` / ...
  - `CAST ... AS`, `TRIM ... FROM`, `EXTRACT ... FROM`
  - `JSON_VALUE ... RETURNING` / `ON EMPTY` / `ON ERROR`
  - `OPENCYPHER_TABLE ... QUERY`

  Niladic values and library constants get no signature help, and completion inserts them without parentheses (`CURRENT_TIMESTAMP`).
- **Built-in Functions (`docs/specs/catalogs/builtin-functions.json`):** All 564 entries now have real signatures, descriptions, return types, a kind and platform tags taken from the SAP reference that documents them, and 291 have parameter documentation. No `NAME(...)` placeholders or guessed return types such as `NVARCHAR | INTEGER` remain. Newly documented and highlighted:
  - `SNIPPETS`, `HIGHLIGHTED`, `TRACE`, `SUBSTR`, `ARRAY`
  - `ENCRYPTION_ROOT_KEYS_EXTRACT_ALL_KEYS_FOR_DATABASE`, `ENCRYPTION_ROOT_KEYS_VALIDATE_BACKUP`
  - the typed `SERIES_GENERATE_<type>` / `SERIES_DISAGGREGATE_<type>` variants
  - spatial constructors and methods (`ST_Point` ... `ST_Polygon`, `ST_3DLength`, `ST_AddMeasure`, `ST_InvalidReason`, `ST_GeomFromGeoHash`, ...)
  - GraphScript built-ins (`VERTICES`, `EDGES`, `IN_DEGREE`, `REACHABLE_VERTICES`, `MAX_FLOW`, `VERTEX_EXISTS`, ...)

  The function entries hold facts from the SAP HANA references; curated entries are kept.

### Changed

- **One SQL Word Catalog (`docs/specs/catalogs/sql-keywords.json`, `scripts/lib/sql-catalog.js`):** Every SQL / SQLScript word list is now generated from one catalog that records each word's roles and where each role applies. For example, `LEFT` is a join starter but `LEFT(` is a string function, and `SOURCE` is a clause keyword only inside `HIERARCHY*( ... )`. The generated lists are:
  - the `hanasql` grammar's keyword and function alternations;
  - the formatter's word classes (`src/formatter/keywords.ts`);
  - about 95 analyzer and formatter word sets (now in `src/analyzer/keyword-sets.ts`);
  - hover and completion data.

  A test fails if a hand-written keyword set reappears in the analyzer or the SQL formatter, or if a generated file is out of date. The schema is in `docs/specs/SPEC_RULES.md` §C.1.
- **Formatter:** The 18 SQLScript and GraphScript built-ins that are already highlighted as functions (`RECORD_COUNT`, `IS_EMPTY`, `IS_REACHABLE`, `VERTICES`, ...) now follow `hanasql.format.functionCase` when called.
- **Function Highlighting:** The SAP HANA references document none of these names, so they are no longer highlighted as functions:
  - 23 `ST_*` names (`ST_SetSRID`, `ST_MakeEnvelope`, `ST_LineMerge`, ...);
  - `BITAT`, `RECORD_LOCK_STATE`, `ROW_LOCK_WAIT_STATISTICS`, `TO_TIMS`.

  Spatial constructors keep the data type scope in column definitions such as `geom ST_POINT(4326)`.

### Fixed

- **`ALTER SYSTEM SAVEPOINT` Highlighting:** The statement keyword no longer stops at `SAVE`. Generated word alternations now list longer words before their prefixes, as in `PROFILER` before `PROFILE`.
- **GraphScript Hover:** `VERTICES`, `EDGES`, `IN_DEGREE`, `OUT_DEGREE`, `DEGREE`, `IN_EDGES` and `OUT_EDGES` used to show "non-reserved keyword" on hover. They now show their function signature.
- **Platform Tags:** On-premise-only functions (`PLAINTEXT`, `MIMETYPE`, `TO_ALPHANUM`, ...) are no longer tagged `[CLOUD]`. Cloud-only functions (`AI_TEXT_COMPLETION`, `GET_DELTA_LAKE_TABLE_CHANGES`, ...) are no longer tagged `[XSC]` / `[XSA]` / `[HDI]`.
- **Specs & Tests:** Added `docs/specs/SPEC_RULES.md` §C.1 and `docs/specs/diagnostics/sql-intellisense.md` §6, plus catalog, guard, hover and signature help tests, bringing the test suite to `381` passing tests (`33` tracked `@todo` cases).

## [0.10.3] - 2026-11-18

### Added

- **SQL / SQLScript Conformance Harness (`test/conformance.test.ts`, `docs/specs/diagnostics/conformance-harness.md`):** A repeatable check of the analyzer, formatter, grammar, and function catalog against valid SQL. It reports false `HANA-SYN-*` diagnostics and formatter output that throws, is not idempotent, or changes the word or comment sequence. It also reports changed `-- hanasql-format off` regions, catalog keywords the grammar leaves unscoped, and unknown function calls. `npm test` runs 91 committed fixture cases in 7 statement families (`test/fixtures/conformance/*.sql`). Known failures carry a per-check `-- @todo` marker, and the suite fails once a marked check starts passing..
- **Broken Samples Suite (`samples/broken/`, `test/broken-samples.test.ts`):** 34 intentionally invalid artifacts covering 69 rule IDs across the `SYN`, `SEC`, `PERF`, `LINT`, and `MIG` rule families. `samples/broken/README.md` lists each file's expected rule IDs, severities, and QuickFix titles, and the test checks that the reported diagnostics match that table exactly. All other samples must stay free of syntax diagnostics.

### Changed

- **VSIX Packaging (`.vscodeignore`):** The packaged extension no longer ships the compiled test suite (`out/test/**`, ~300 KB).

### Fixed

- **Hexadecimal Numeric Literals (`src/formatter/tokenizer.ts`, `src/analyzer/sql-lexical.ts`):** `0x0abc` / `0X1F` now lex as one number token. The formatter no longer splits `SELECT 0x0abc "hex_value"` into `SELECT 0 x0abc "hex_value"`, which changed the query's meaning, and the analyzer no longer reports a false `HANA-SYN-023` there. A word glued to a hex literal (`0x1Fzz`) is still reported as `HANA-SYN-006`.
- **Specs & Tests:** Added `docs/specs/diagnostics/conformance-harness.md` and positive and negative tests for the hex literal fix, bringing the test suite to `355` passing tests (`33` tracked `@todo` cases).

## [0.10.2] - 2026-11-18

### Fixed

- **`.hdbsequence` Migration QuickFix (`src/analyzer/migrator.ts`, `HANA-MIG-003`):** The Classic KV -> HDI DDL conversion now emits the valid `NO MAXVALUE` / `NO MINVALUE` form, and the reverse conversion reads it while still accepting the legacy single-word form. `RESET BY` now strips the `"<schema>".` prefix that matches `schema=`, as `.hdbview` already did.
- **`.hdbdd` -> `.hdbcds` Migration QuickFix (`HANA-MIG-005`):** The `technical configuration` block is now placed after the entity's closing brace (`} technical configuration { ... };`). An existing block is merged into instead of duplicated, and store clauses or index names it already has are not added again. Indentation follows the entity's elements, CRLF / LF line endings are kept, and index clauses use the documented `[unique] index I on (a, b) asc;` form.
- **Classic `.hdbrole` -> JSON Migration QuickFix (`HANA-MIG-004`):** The role header is split at each `extends` into `name`, `schema_roles`, and `global_roles`, including comma lists. A `sql object` list becomes one entry per object (`pkg::OBJ`, with its type taken from its own suffix). Content the QuickFix cannot carry over (`package` and `application privilege` lines, the `catalog sql object` synonym reminder, unknown object types, a system-privilege grant option) is listed in the diagnostic message under "Not carried over by the QuickFix".
- **Comments in Migration QuickFixes:** Classic KV -> SQL conversions (table, view, sequence, structure) move source comments into a SQL header block in source order, with `//` turned into `--`. Reverse conversions bring them back as `//` without duplicating comments inside copied SQL, `-- TODO(.hdbindex)` lines convert back into `table.indexes`, and `.hdbrole` -> JSON lists each dropped comment in the diagnostic message.
- **Duplicated XSJS Hover Cards (`src/xsjs/intellisense-core.ts`):**
  - Inherited methods are deduplicated by overload signature, keeping the most-derived override. `$.response.setBody`, `$.request.setBody`, and `new $.net.http.Request(...).setBody` no longer show the same hover card 2–3 times, and signature help and completion `(+N overloads)` counts no longer include the duplicates.
  - An overloaded method now gets one hover card: its signatures stacked in one block (the overload matching the call-site argument count first), a description shared by all overloads shown once (`$.import`), per-overload deprecation notes (`$.db.getConnection`), and a merged parameter list, which hover previously left out.
  - Member hover now filters `static` vs. instance members the same way completions do, so `Order.$save` on an XSDS entity class and `item.$find` on an instance no longer show a card.
- **Specs & Tests:** Updated `docs/specs/diagnostics/migration-xsc-to-hdi.md` and `docs/specs/diagnostics/sql-intellisense.md` (new §2.5). Added a sample-driven regression harness that applies every structural migration QuickFix to the files in `samples/`, plus positive and negative XSJS IntelliSense tests, bringing the test suite to `185/185` passing.

## [0.10.1] - 2026-11-18

### Added

- **Built-in Functions (`syntaxes/hanasql.tmLanguage.json`, `docs/specs/catalogs/builtin-functions.json`, `src/sql/sql-catalog.ts`):** Added `TO_CHAR` / `TO_NCHAR` (conversion), `CHR` (string), `GET_NUM_SERVERS` (misc), and the SQLScript table variable built-ins `RECORD_COUNT` / `IS_EMPTY`, which the SQL / SQLScript references use without giving them a chapter. They are now highlighted (only when followed by `(`) and have hover and completion with real signatures, e.g. `TO_CHAR(<value> [, <format>])` and `RECORD_COUNT(<table_variable>)`.

### Fixed

- **`IF [NOT] EXISTS` / `IF NOT` Conditions (`src/analyzer/syntax.ts`, `HANA-SYN-020`):** An SQLScript `IF` whose condition starts with `EXISTS`, `NOT EXISTS`, or any `NOT` (`IF NOT :flag THEN`) now opens an `IF` block instead of reporting a false `Unexpected 'END IF'`. Errors inside such conditions and bodies (`AND AND`, a missing `;`) are now reported too. DDL `DROP ... IF EXISTS` is unaffected.
- **`LEFT(` / `RIGHT(` in Conditions (`HANA-SYN-024`):** The `LEFT` / `RIGHT` string functions no longer end a `WHERE` / `ON` / `HAVING` condition, which caused false `Dangling operator 'AND' before 'LEFT'` errors. `LEFT [OUTER] JOIN` / `RIGHT [OUTER] JOIN` still end it.
- **Missing-Operator and Missing-Comma False Positives (`HANA-SYN-023`, `HANA-SYN-024`):** `[NOT] LIKE_REGEXPR <pattern> [FLAG <flags>]`, `MERGE INTO ... WHEN MATCHED ... WHEN NOT MATCHED ...` branches, `ALTER SYSTEM ALTER CONFIGURATION ... SET (...) = <value> WITH RECONFIGURE`, and typed cursor parameters (`DECLARE CURSOR c (p NVARCHAR(10)) FOR ...`) no longer produce false diagnostics. Genuine errors in these constructs are still reported.
- **Specs & Tests:** Updated `docs/specs/diagnostics/syntax-rules.md` and `docs/specs/grammars/sql-sqlscript.md` and added positive and negative tests for each fix, bringing the test suite to `161/161` passing.

## [0.10.0] - 2026-11-17

### Added

- **SQL & SQLScript Lexical Integrity (`src/analyzer/sql-lexical.ts`, `HANA-SYN-005`, `HANA-SYN-006`, `HANA-SYN-024`):**
  - **Invalid Characters, `//` Comments & Pragmas (`HANA-SYN-005`):** Reports `//` line comments (SQL / SQLScript only support `--` and `/* ... */`), characters outside the SQL lexical grammar (`&`, single `|`, `\`, backtick, single `!`, `~`, `^`, typographic quotes, dashes, arrows, ellipsis), and unknown `@` pragmas (anything other than `@AnalyzerSuppress`, `@pushscope` / `@popscope`, and the `SQLSCRIPT_TEST` annotations), with `Replace '//' with '--'` and `Remove '<char>'` QuickFixes. `//` is still scanned to end of line, so a stray quote inside it cannot swallow the rest of the file.
  - **Token Boundaries (`HANA-SYN-006`):** Reports glued tokens with an `Insert space` QuickFix: `error` for numeric literals (`123abc`), `warning` for string literals and quoted identifiers (`'s'abc`, `"T"alias`), with hexadecimal literals (`0x1F`) excluded. Also reports undelimited object names containing `::` (`com.acme::tbl`) with a `Quote as "..."` QuickFix, excluding cursor attributes (`c::ISCLOSED`, `::NOTFOUND`, `::ROWCOUNT`).
  - **Punctuation Hygiene (`HANA-SYN-024`):** Reports consecutive commas (`,,,,`, one diagnostic per run), leading commas after `(`, trailing commas before `;`, and stray or repeated `.` separators (`,.`, `...`, `t. FROM`). Follow-up diagnostics from other rules inside or directly after a lexical span are dropped to avoid cascades.
- **Consuming Routine Header Parser (`src/analyzer/sql-header.ts`, `HANA-SYN-040`, `HANA-SYN-021`):**
  - Parses `[CREATE [OR REPLACE] | ALTER] [VIRTUAL] PROCEDURE | FUNCTION | LIBRARY` headers, `.hdblibrary` member headers, `TRIGGER` headers (action time, event list, `ON`, `REFERENCING`, `FOR EACH`, `FOLLOWS` / `PRECEDES`, `ONLINE`), and `DO [(...)] BEGIN` blocks. Every token through `AS` -> `{ USING ...; }` -> `BEGIN` / `HEADER ONLY [ON INVALID]` must be consumed by a header production.
  - Reports unconsumed tokens (one per contiguous run), malformed clause arguments, and a missing mandatory `AS` before `BEGIN` / `HEADER ONLY` (`Insert 'AS'` QuickFix). Option-only and management `ALTER` forms, virtual-routine adapter options, and `AS BUILTIN` signatures are accepted.
  - Matches unconsumed words against the follow-set of their exact header slot, including 2–3 letter keywords (`ASd` -> `AS`, `LANUAGE` -> `LANGUAGE`, `INVOKR` -> `INVOKER`, `AFTR` -> `AFTER`, `OM` -> `ON`), with a `HANA-SYN-021` QuickFix; parsing then continues as if the keyword had been written.
- **Statement-Starter Validation (`src/analyzer/sql-statements.ts`, `HANA-SYN-041`, `HANA-SYN-021`):**
  - Adds a statement walker that follows routine, library, and trigger bodies, `BEGIN ... END`, `IF` / `ELSEIF` / `ELSE`, `WHILE`, `FOR`, `LOOP`, statement-level `CASE ... END CASE`, `DECLARE ... HANDLER`, and `BEGIN ... END` nested inside statements, keeping expression-level `CASE ... END` out of statement boundaries.
  - Rejects invalid statement starters (`foobar;`, `'Active';`, `123;`, stray operators) at top level and inside blocks. Valid starters are the documented SQL statement verbs, SQLScript imperative keywords, parenthesized queries, and imperative targets: `x = ..`, `x := ..`, `arr[i] = ..`, `tv.col[i] = ..`, `:tv.INSERT(..)`, `(i, j) = SUDF(..)`, and `LIB:member(..)`. `@pragma(...)`, `#[INLINE]`, and `label:` prefixes are skipped.
  - Suggests the intended starter for typos (`SELECTT`, `DECLRE`, `UPSRT`, `PUBLC` in library scope) with a `HANA-SYN-021` QuickFix.
- **Consuming Clause & Pratt Expression Parsers (`src/analyzer/sql-clauses.ts`, `HANA-SYN-042`, `HANA-SYN-021`):**
  - Adds a zero-dependency Pratt expression parser and consuming parsers for queries (`WITH`, set operations, select lists, `FROM` items with joins, join cardinality, and association navigation, `WHERE`, `GROUP BY`, `HAVING`, `ORDER BY`, `LIMIT`), `INSERT`, `UPDATE`, `UPSERT` / `REPLACE`, `DELETE`, `DECLARE`, `RETURN`, assignments, `CALL`, `SIGNAL` / `RESIGNAL`, `IF` / `ELSEIF` / `WHILE` conditions, and `VIEW` / `COLUMN | ROW TABLE` / `SEQUENCE` DDL.
  - Reports tokens left over at a clause boundary (`FROM t a b`, `SELECT a b c`, `WHERE a = 1 foo`, `ORDER BY x y`, `DECLARE v INT = 1 junk;`) and clause-keyword typos (`WHEREE`, `GROUPP BY`, `ORDR`, `ANDD`, `DSC`) with a `HANA-SYN-021` QuickFix. Unmodelled keywords, special-syntax function arguments, and long-tail column attributes end validation silently, and existing rules keep precedence (one diagnostic per statement).
- **Specs & Tests:**
  - Documented `HANA-SYN-005`, `HANA-SYN-006`, and `HANA-SYN-040` – `HANA-SYN-042` in `docs/specs/diagnostics/syntax-rules.md`, and added the character set / token separation rules and the corrected header, trigger, and `DO` productions to `docs/specs/grammars/sql-sqlscript.md`.
  - Added `test/sql-lexical.test.ts`, `test/sql-header-parser.test.ts`, `test/sql-statement-starters.test.ts`, and `test/sql-clause-parser.test.ts` (positive, negative, and QuickFix round-trip coverage), plus a sweep asserting every SQL sample in `samples/` analyzes with zero syntax diagnostics, bringing the test suite to `156/156` passing.

### Changed

- **Routine Header Checks (`src/analyzer/sql-context.ts`, `src/analyzer/syntax.ts`, `HANA-SYN-021`, `HANA-SYN-028`):** Replaced the skip-loops in `tryParseRoutineHeader` and the `inRoutineHeader` typo scan with the consuming header parser; `HANA-SYN-028` placement and compatibility checks are now derived from the parsed clause list (messages unchanged). Skips virtual routines in the missing-`RETURNS` check.
- **Shared Typo Matching (`src/analyzer/typo.ts`):** Moved `damerauLevenshtein` and `matchKeywordTypo` into a shared module (still re-exported from `syntax.ts`) and added `suggestSlotKeyword` for follow-set matching of short keywords.
- **Grammar Spec Corrections (`docs/specs/grammars/sql-sqlscript.md`):** Removed `//` line comments and the unsupported `~=` / `^=` operators from the SQL / SQLScript lexical tokens (the SQL Reference defines only `--` / `/* */` comments and `=`, `>`, `<`, `>=`, `<=`, `!=`, `<>`). Moved block modifiers (`SEQUENTIAL EXECUTION`, ...) after `BEGIN` and the table-UDF result cache after `END`.
- **Repository Line Endings (`.gitattributes`, `.vscode/settings.json`):** Enforced LF line endings and renormalized existing CRLF files.

### Fixed

- **Silently Accepted Broken SQL / SQLScript (`src/analyzer/syntax.ts`):** Corrupted artifacts such as an `.hdbfunction` header ending in `SQL SECURITY INVOKER,,,,.//asd/.AWlpqwkr` followed by `ASd` previously produced zero diagnostics; stray punctuation, `//` text, misspelled header keywords, missing `AS`, bogus statements, and trailing garbage inside clauses are now reported.

## [0.9.0] - 2026-11-17

### Changed

- **Specs & Roadmap (`docs/specs/SPEC_RULES.md`, `docs/specs/diagnostics/syntax-rules.md`, `ROADMAP.md`):**
  - Documented `HANA-SYN-023` clause-syntax exclusions (`HIERARCHY*`, `OPENCYPHER_TABLE`, `JSON_VALUE` / `JSON_QUERY`), `JSON_TABLE` entry-level column list checking, and scoped `HANA-SYN-024` hierarchy clause terminators with platform tags in `docs/specs/diagnostics/syntax-rules.md`.
  - Upgraded `docs/specs/SPEC_RULES.md` with rules for diagrams (stated as text, never copied), Custom-PDF `<pre>` clipping cross-checks, `HANA-SYN-XXX` diagnostic template fields (`Platform Scope`, `Diagnostic Span & Message`, multi-language fences), and aligned `system-views.json` / `xsjs-api.json` schemas; synced `ROADMAP.md` with v0.8.0 support (95 extensions, `HANA-SYN-001` – `HANA-SYN-034`, remaining Phase 3 tasks, and Phase 4 spec foundations).
- **Contributor Rules & Packaging (`AGENTS.md`, `GEMINI.md`, `.vscodeignore`):**
  - Split OS-scoped Antigravity / Gemini terminal execution rules from `AGENTS.md` into `GEMINI.md` and excluded both `AGENTS.md` and `GEMINI.md` from `.vsix` packaging in `.vscodeignore`.

### Fixed

- **Clause-Syntax SQL Function False Positives (`src/analyzer/syntax.ts`, `HANA-SYN-023`, `HANA-SYN-024`):**
  - **`HIERARCHY*` Generators & Navigators & `OPENCYPHER_TABLE`:** Added the 9 clause-syntax `HIERARCHY*` functions (`HIERARCHY`, `HIERARCHY_LEVELED`, `HIERARCHY_SPANTREE`, `HIERARCHY_TEMPORAL`, `HIERARCHY_ANCESTORS`, `HIERARCHY_ANCESTORS_AGGREGATE`, `HIERARCHY_DESCENDANTS`, `HIERARCHY_DESCENDANTS_AGGREGATE`, `HIERARCHY_SIBLINGS`) and `OPENCYPHER_TABLE` to `SPECIAL_CALL_NAMES` while keeping `HIERARCHY_COMPOSITE_ID` comma-checked alongside nested `LEVELS (...)`, `MEASURES (...)`, `PARAMETERS (...)`, `IN (...)`, function calls, and `SOURCE` / `START` subqueries. Scoped `HIERARCHY_CLAUSE_TERMINATORS` (`SOURCE`, `START`, `JOIN`, `MEASURES`, `DISTANCE`, `LEVELS`, `SIBLING`, `VALID`, `DEPTH`, `MULTIPARENT`, `ORPHAN`, `CYCLE`, `CACHE`, `NO`, `LOAD`, `RETAIN`) to `START WHERE` / `WHERE` / `JOIN ... ON` conditions inside top-level `HIERARCHY*` call frames after complete operands, and prevented `UNTIL` inside `HIERARCHY_TEMPORAL` `VALID FROM ... UNTIL ...` from opening a loop condition while preserving `depth` / `valid` as plain SQL column names.
  - **`JSON_VALUE` & `JSON_QUERY`:** Stopped top-level argument comma checking at the first trailing clause keyword (`RETURNING`, `WITH`, `WITHOUT`, `ERROR`, `NULL`, `DEFAULT`, `EMPTY`, `ON`, `KEEP`, `OMIT`) while keeping `<ctx>, <path>` and nested type arguments (`RETURNING DECIMAL(10, 2)`) validated.
  - **`JSON_TABLE` `COLUMNS (...)` Lists:** Added entry-level `json_columns` paren-frame validation (including `NESTED [PATH] '...' COLUMNS (...)`) accepting space-separated clauses (`FOR ORDINALITY`, `FORMAT JSON`, `PATH '...'`, `ON EMPTY` / `ON ERROR`, wrapper clauses) while flagging missing commas between complete column entries with the `Insert ','` QuickFix.
  - **Tests (`test/syntax-analyzer.test.ts`):** Added positive, negative, and regression tests covering all 9 `HIERARCHY*` functions (across `.sql`, `.hdbprocedure`, `.hdbfunction`, and `.hdbview`), `HIERARCHY_COMPOSITE_ID`, `OPENCYPHER_TABLE`, `JSON_VALUE`, `JSON_QUERY`, and `JSON_TABLE`.

## [0.8.0] - 2026-11-15

### Added

- **Syntax QuickFixes & Refactors (`HANA-SYN-004`, `HANA-SYN-028`, `HANA-SYN-029`):**
  - **Redundant HDI `CREATE` Detection & QuickFix (`src/analyzer/syntax.ts`, `HANA-SYN-004`):** Emits a `warning` diagnostic when a headerless HDI DDL artifact begins with a redundant `CREATE` or `CREATE OR REPLACE` prefix in front of an expected root keyword, paired with a preferred `Remove leading 'CREATE'` / `Remove leading 'CREATE OR REPLACE'` QuickFix.
  - **`.hdblibrary` Visibility, `CONSTANT` & Relocation Actions (`src/analyzer/sql-context.ts`, `HANA-SYN-028`, `HANA-SYN-029`):** Adds preferred `Add 'PRIVATE'` and alternative `Add 'PUBLIC'` QuickFixes for library members missing visibility modifiers, a preferred `Add 'CONSTANT'` QuickFix for initialized non-constant `VARIABLE` declarations (supporting `DEFAULT`, `=`, and `:=` initializers), and a non-preferred `refactor` action (`Move declaration before first member`) that relocates out-of-order library variables ahead of the first member procedure or function.
- **Specs & Tests:**
  - Updated `docs/specs/diagnostics/syntax-rules.md` for `HANA-SYN-004`, `HANA-SYN-028`, and `HANA-SYN-029` QuickFixes and refactors, and expanded `test/syntax-analyzer.test.ts` with positive, negative, multi-edit replacement, and library variable coverage.

### Changed

- **Aggregated Single-Object HDI Trailing Diagnostics (`src/analyzer/syntax.ts`, `HANA-SYN-004`):** Aggregates multiple trailing top-level statements after the single root HDI object completes into one diagnostic spanning from the first trailing token through the last non-comment trailing token (reporting the trailing statement count when multiple trailing statements are present), paired with a preferred `Remove trailing statement` / `Remove trailing statements` QuickFix that preserves comments after the final trailing token.

### Fixed

- **`.hdblibrary` Variable Name Parsing & Trigger Block Precedence (`src/analyzer/sql-context.ts`, `HANA-SYN-028`, `HANA-SYN-029`):** Parsed qualified and quoted `.hdblibrary` `VARIABLE` identifiers accurately via `skipQualifiedName` before initializers so `Add 'CONSTANT'` offsets remain accurate, and suppressed secondary `autonomous` / `parallel` body diagnostics inside `TRIGGER` blocks where `BEGIN AUTONOMOUS TRANSACTION` or `BEGIN PARALLEL EXECUTION` is already rejected at the block header while preserving direct `TRIGGER` restrictions.

## [0.7.0] - 2026-11-15

### Added

- **SQL & SQLScript Order, Context & HDI Root Diagnostics (`HANA-SYN-004`, `HANA-SYN-027` – `HANA-SYN-029`):**
  - **`SELECT` Clause Ordering & Duplicates (`src/analyzer/sql-order.ts`, `HANA-SYN-027`):** Pure-TypeScript query analyzer tracking `(parenDepth, bracketDepth)` nesting levels to enforce canonical SAP HANA clause precedence (`SELECT` [pre-`FROM` `INTO`] -> `FROM` -> `WHERE` -> `GROUP BY` -> `HAVING` -> `WINDOW` -> `UNION`/`INTERSECT`/`EXCEPT`/`MINUS` -> `ORDER BY` -> `LIMIT` -> `OFFSET` -> `FOR UPDATE`/`FOR SHARE LOCK`/`FOR XML`/`FOR JSON` -> post-`FROM` `INTO` -> `WITH HINT`) and detect duplicate non-repeatable clauses, isolating subqueries, `CASE ... END`, `OVER`/`WITHIN GROUP`, temporal `FROM`, `IS DISTINCT FROM`, `FOR ... DO` cursor loops, and privilege/audit statements.
  - **SQLScript Routine Header, Block Declaration & `.hdblibrary` Ordering (`src/analyzer/sql-context.ts`, `HANA-SYN-028`):** Validates routine header clause placement before `AS` without duplicates (`RETURNS`, `LANGUAGE`, `SQL SECURITY`, `DEFAULT SCHEMA`, `READS SQL DATA` [permitted optionally in `FUNCTION` headers], `DETERMINISTIC`, `WITH ENCRYPTION`, `AUTOCOMMIT DDL`, `[NO] STRUCTURED FILTER CHECK`), rejects incompatible header options and `OUT`/`INOUT` modes on `FUNCTION`, restricts `USING` library imports to routine root level, enforces compound block declaration ordering (`BEGIN` modifier -> `DECLARE` variables/cursors/conditions -> `DECLARE EXIT|CONTINUE HANDLER` -> executable statements), detects `EXIT`/`CONTINUE` handler scope conflicts and duplicate condition handlers, flags unreachable statements after `RETURN`/`SIGNAL`/`RESIGNAL`/`BREAK`/`CONTINUE` (`warning` with `unnecessary` tag), and validates `.hdblibrary` member ordering (`USING` -> `VARIABLE` -> `PROCEDURE`/`FUNCTION`) and `CONSTANT` initializers.
  - **Context-Sensitive SQL & SQLScript Legality (`src/analyzer/sql-context.ts`, `HANA-SYN-029`):** Enforces read-only restrictions inside `FUNCTION` and `READS SQL DATA` `PROCEDURE` bodies (disallowing persistent DML writes while permitting `:table_var` mutations, DDL, transaction control, dynamic SQL, `BEGIN AUTONOMOUS TRANSACTION`, plus `CALL` and `BEGIN PARALLEL EXECUTION` inside `FUNCTION`), warns on non-deterministic built-ins and `.NEXTVAL`/`.CURRVAL` inside `DETERMINISTIC` routines, checks `RETURN` / `RETURN <expr>` semantics across Table UDFs vs Scalar UDFs / procedures / triggers / `DO`, validates `BREAK`/`CONTINUE` loop nesting, `RESIGNAL` handler scope, `SIGNAL SQL_ERROR_CODE` (`10000..19999`), nested `DO BEGIN`, `BEGIN PARALLEL EXECUTION` / `BEGIN AUTONOMOUS TRANSACTION` restrictions, top-level imperative statements, `.hdblibrary` `PUBLIC`/`PRIVATE` member visibility and direct-statement prohibitions, and `.hdbtrigger` body restrictions.
  - **Strict HDI Artifact Root & Single-Object Enforcement (`src/analyzer/syntax.ts`, `HANA-SYN-004`):** Flags unexpected non-typo root keywords and mismatched `CREATE [OR REPLACE] <object>` targets in headerless HDI SQL DDL artifacts (preserving `HANA-SYN-021` typo QuickFixes), and adds `checkSingleObjectHdiTrailing` to reject trailing top-level statements after the single object completes (allowing `USING ...;` headers before root `BEGIN` and excluding `.hdbdropcreatetable`, `.sql`/`.hanasql`, and `.hdbmigrationtable`).
- **Specs & Tests:**
  - Documented `HANA-SYN-004` and `HANA-SYN-027` – `HANA-SYN-029` in `docs/specs/diagnostics/syntax-rules.md` and expanded `test/syntax-analyzer.test.ts` (positive, negative, edge-case, multi-violation, and QuickFix coverage), bringing the test suite to `122/122` passing.

### Changed

- **HDI Syntax Analyzer Coverage (`src/analyzer/syntax.ts`):** Expanded `SQLSCRIPT_BLOCK_LANGUAGES` with `hdbscalarfunction`, `hdblibrary`, `hdbvirtualprocedure`, and `hdbvirtualfunction`, and updated `HDI_ROOT_TARGETS` (`hdbscalarfunction`, `HASH`/`BLOCK` for `hdbcollectionindex`, and `SHARED` for `hdbfabricvirtualtable`).

## [0.6.0] - 2026-11-15

### Added

- **Offline Lexical & Structural Syntax Error Diagnostics (`HANA-SYN-*`):**
  - **Shared Delimiter & Recovery Engine (`src/analyzer/delimiters.ts`):** Pure-TypeScript bracket matcher (`()`, `[]`, `{}`) with statement/type-dimension boundary fencing and indentation- and nesting-aware minimum-cost alignment to pinpoint inner unbalanced delimiters without cascading false positives (`HANA-SYN-003`, `HANA-SYN-010`, `HANA-SYN-031`).
  - **SQL, SQLScript, CDS, Classic KV, `.xsodata`, `.hdbrole` & `.hdbmigrationtable` (`src/analyzer/syntax.ts`, `HANA-SYN-001` – `HANA-SYN-003`, `HANA-SYN-020` – `HANA-SYN-026`):**
    - Lexical checks for unterminated strings (preserving valid multiline SQL `'...'` and `''` / backslash escapes), single-line quoted identifiers with same-line quote-chain localization, CDS `![...]` expressions, and unterminated `/* ... */` block comments (`HANA-SYN-001` – `HANA-SYN-002`), scanning `-- hanasql-format off` regions and isolating `.hdbmigrationtable` `== version` / `== dev-version` / `== migration` sections.
    - SQLScript compound block matching (`BEGIN..END`, `IF..END IF`, `FOR..END FOR`, `LOOP..END LOOP`, `WHILE..END WHILE`, `CASE..END`) skipping `LANGUAGE R` / `RLANG` / `GRAPH` bodies and DDL `IF EXISTS` (`HANA-SYN-020`).
    - Anchored header, signature, SQL clause, and CDS keyword typo detection with QuickFixes (`HANA-SYN-021`), Classic Key-Value validation preserving `.hdbview` and `.hdbti` tolerances (`HANA-SYN-022`), missing comma checks with QuickFixes (`HANA-SYN-023`), missing/dangling/consecutive SQL operators and trailing commas with QuickFixes (`HANA-SYN-024`), incomplete SQL clauses and missing `;` between statements inside `BEGIN..END` with QuickFixes (`HANA-SYN-025`), and CDS `.hdbdd` / `.hdbcds` missing `:`, type, and `;` checks (`HANA-SYN-026`).
  - **Strict JSON / JSONC Parser with Recovery AST (`src/analyzer/json-parser.ts`, `HANA-SYN-010` – `HANA-SYN-011`):** Added `parseJsonAstWithErrors` across JSON/JSONC artifacts and HDI JSON `.hdbrole` to preserve partial ASTs for downstream security checks (`HANA-SEC-*`) while diagnosing syntax errors (`HANA-SYN-010`, honoring `.xssqlcc` omitted commas and `.xsapp` empty marker files) and trailing commas with a 1-click QuickFix (`HANA-SYN-011`).
  - **XSJS / XSJSLIB Regex-Aware Syntax Diagnostics (`src/analyzer/xsjs.ts`, `HANA-SYN-030` – `HANA-SYN-034`):** Detects unterminated strings, regex literals (disambiguated from division `/`), template literals with nested `${...}` expressions, and block comments (`HANA-SYN-030`), unmatched/unclosed JS delimiters and `${...}` interpolations (`HANA-SYN-031`), anchored JS keyword typos with QuickFixes (`HANA-SYN-032`), missing commas in call/array lists with QuickFixes (`HANA-SYN-033`), and missing, dangling, or consecutive binary operators (`HANA-SYN-034`).
- **Analyzer Settings, Spec & Tests:**
  - Added `hanasql.analyze.syntax` setting (`package.json`, `src/analyzer/types.ts`, `src/analyzer/vscode-provider.ts`) and expanded `ANALYZER_LANGUAGES` in `src/analyzer/dispatch.ts` across all SQL, JSON, dedicated DDL/KV, and XSJS language IDs, honoring `@AnalyzerSuppress` / `hanasql-analyze-disable` pragmas.
  - Added `docs/specs/diagnostics/syntax-rules.md` and `test/syntax-analyzer.test.ts` (positive, negative, QuickFix, quote/delimiter localization, and zero-false-positive sample audit across `samples/`), bringing the test suite to `116/116` passing.

### Changed

- **SQL Tokenizer Options (`src/formatter/tokenizer.ts`):** Extended `tokenize` with `TokenizeOptions` (`collapseFormatOff`, `slashComments`, `singleLineQident`) so syntax analysis inspects `-- hanasql-format off` regions verbatim, recognizes `//` comments in Classic KV / CDS / `.xsodata` / `.hdbrole`, and stops runaway double-quoted identifiers at line breaks without changing formatter behavior.

## [0.5.0] - 2026-11-15

### Added

- **Phase 3 Offline Static Analyzers & QuickFixes (`src/analyzer/`):**
  - **Security Diagnostics (`HANA-SEC-001` – `HANA-SEC-042`):** Detects SQLScript dynamic SQL concatenation and unsanitized `EXEC` / `EXECUTE IMMEDIATE` / `APPLY_FILTER` inputs, `SQL SECURITY DEFINER` privilege risks, XSJS SQL injection, legacy `$.db` usage, reflected XSS (`$.response.setBody`), `.xsaccess` misconfigurations (`authentication`, `prevent_xsrf`, `anonymous_connection`, `cors`, `force_ssl`, `X-Frame-Options`), and `.hdbrole` / `.hdbgrants` / `.hdbrevokes` over-privileged grants (`WITH GRANT OPTION`, `#` role suffix rules, `ALL PRIVILEGES`, `application_user` DDL/write grants), with automated QuickFixes.
  - **SQLScript Performance & Lint Rules (`HANA-PERF-001` – `HANA-PERF-007`, `HANA-LINT-001` – `HANA-LINT-002`):** Flags legacy `CE_*` plan operators (escalated to `Error` when `hanasql.analyze.targetPlatform` is `cloud`), mixed `CE_*` and SQL blocks, imperative cursor loops, `SELECT *`, DML inside loops, dynamic SQL/DDL, `CARDINALITY` / `TRACE`, empty `DECLARE EXIT HANDLER` blocks, and unreliable `::ROWCOUNT` usage, with `CE_*` -> SQL and `EXIT HANDLER` QuickFixes plus `@AnalyzerSuppress(...)` and `-- hanasql-analyze-disable` suppression support.
  - **Calculation View XML Schema & Graph Validation (`HANA-LINT-101` – `HANA-LINT-107`):** Validates `.calculationview` and `.hdbcalculationview` XML structure, `<input node="#...">` resolution and cycle detection, node arity constraints, `<logicalModel>` and `CUBE`/`DIMENSION` measure rules, duplicate IDs, legacy `ANALYTIC_PRIVILEGE` / `NONE` privilege settings, and XSC-only constructs (`columnObject@schemaName`, `defaultSchema`, deprecated `Calculation:ScriptView`) with QuickFixes.
- **Bidirectional XSC <-> HDI / XSA Migration & Refactoring (`src/analyzer/migrator.ts`):**
  - **Rules & CodeActions (`HANA-MIG-001` – `HANA-MIG-020`):** Supports bidirectional AST conversion between Classic KV and HDI DDL for `.hdbtable`, `.hdbview`, and `.hdbsequence`, plus XSC -> HDI conversion for classic `.hdbrole`, `.hdbdd` (including inline `@Schema` and single-line entities) -> `.hdbcds`, and `.hdbstructure` -> `.hdbtabletype`, alongside cleanup diagnostics/QuickFixes for `DEFAULT SCHEMA`, `_SYS_BIC`, `.hdbschema` / `.hdbti` / `.xsodata`, and deprecated XSJS `$.repo` APIs.
  - **Commands & Settings (`package.json`, `src/analyzer/vscode-provider.ts`):** Added `hanasql.migrateArtifactToHdi`, `hanasql.convertArtifactToXsc`, and `hanasql.analyze.*` (`enable`, `security`, `performance`, `migration`, `calculationView`, `targetPlatform`) settings.
- **Zero-Config Offline IntelliSense & Code Snippets (`src/xsjs/`, `src/sql/`, `snippets/`):**
  - **XSJS, XSDS & XSUnit IntelliSense:** Added `resources/xsjs.d.ts` generator (`scripts/build-xsjs-dts.js`), `src/xsjs/xsjs-catalog.ts`, and Completion, Hover, and SignatureHelp providers covering `$.*`, `$.import(...)` package/library string completions, `sap.hana.xs.libs.dbutils` (`xsds`, `procedures`), `sap.hana.testtools` (`mockstar`, `unit.util`), and `jasmine` / XSUnit BDD globals, plus `hanasql.installXsjsTypes` and `hanasql.xsjs.enableIntelliSense`.
  - **SQL, SQLScript & Design-Time Artifact IntelliSense:** Added `src/sql/sql-catalog.ts` (`scripts/build-sql-catalog.js`, `scripts/build-catalogs.js`) and providers for case-adapted SQL keywords/types/functions, `::` SQLScript system variables, `USING [SYS.]SQLSCRIPT_*` library members (`alias:member`), local `:var` parameters/declarations, `.xsaccess` / `.hdiconfig` / `.hdbgrants` / `.hdbrevokes` / JSON `.hdbrole` properties, Classic KV artifact keys, and `hanasql.sql.enableIntelliSense`.
  - **VS Code Snippets (`snippets/`):** Contributed `sqlscript.code-snippets`, `artifacts.code-snippets`, and `xsjs.code-snippets`.
- **Phase 3 Specs, Catalogs, Samples & Tests:**
  - Added specs in `docs/specs/diagnostics/` (`security-rules.md`, `performance-rules.md`, `migration-xsc-to-hdi.md`, `sql-intellisense.md`) and `docs/specs/artifacts/calculationview-schema.md`, plus `docs/specs/catalogs/xsjs-api.json` and expanded `builtin-functions.json`.
  - Added sample `samples/hdi/CV_SALES_PROJECTION.hdbcalculationview` and 6 new test suites (`security-analyzer`, `performance-analyzer`, `calculationview-validator`, `migration-transformer`, `xsjs-intellisense`, `sql-intellisense`) bringing the test suite to `103/103` passing.

### Changed

- **Build Scripts & Roadmap (`package.json`, `ROADMAP.md`):** Added `build:sql-catalog` and `build:xsjs-dts` scripts, chained `build:sql-catalog` into `build:keywords`, and marked Phase 3 complete in `ROADMAP.md`.

### Fixed

- **XSJS Nested Block Highlighting (`syntaxes/xsjs-injection.tmLanguage.json`, `syntaxes/xsjs.tmLanguage.json`, `scripts/build-grammars.js`, `package.json`):** Registered a `xsjs.injection` grammar targeting `source.xsjs` so `$.*` API property and method scopes highlight reliably inside nested JS blocks, verified with nested API highlighting assertions in `test/grammar.test.ts`.

## [0.4.1] - 2026-11-15

### Fixed

- **XSJS Grammar (`syntaxes/xsjs.tmLanguage.json`, `scripts/build-grammars.js`):** Added `$.application` (`$.Application`) to the highlighted XS JavaScript API root namespaces, alongside positive and negative grammar test coverage (`samples/xs-classic/lib.xsjs`, `test/grammar.test.ts`).

## [0.4.0] - 2026-11-15

### Added

- **Phase 2 AST Formatters Across Design-Time Artifacts:**
  - **Classic Key-Value (`src/formatter/classic-kv.ts`):** Pure-TypeScript AST formatter for `.hdbtable`, `.hdbstructure`, `.hdbview`, `.hdbsequence`, `.hdbschema`, `.hdbti`, `.xshttpdest`, `.hdbtid`, and `.hdbtim`, including comment preservation, `-- hanasql-format off` pragmas, semicolon recovery, and embedded SQL formatting inside `query` and `reset_by` string literals.
  - **CDS Models (`src/formatter/cds.ts`):** AST formatter for `.hdbdd` and `.hdbcds` (`namespace`, `using`, `@Annotation` placement, `context`, `entity`, `type`, `view`, `select from`, `mixin`/`into`, `where`/`group by`/`order by`, CAP identifiers, and `technical configuration`).
  - **XS OData (`src/formatter/xsodata.ts`):** AST formatter for `.xsodata` (`service`, short and multi-clause entity exposures, `association`, `navigates`, modification exits, `settings`, and annotations).
  - **Tolerant JSON / JSONC (`src/formatter/json.ts`):** AST formatter for 28 JSON-based SAP HANA design-time artifacts (`.hdiconfig`, `.hdbgrants`, `.hdbrevokes`, `.hdbtabledata`, `.hdbsynonym`, `.xsaccess`, `.xsapp`, `.xsjob`, `.xssqlcc`, etc.) plus HDI JSON `.hdbrole`, preserving comments, `hanasql-format off` pragmas, and tolerating malformed inputs (such as `.xssqlcc` missing commas).
  - **Classic & HDI Roles (`src/formatter/hdbrole.ts`):** Content sniffer (`isClassicHdbrole`) and AST formatter supporting both classic XSC `.hdbrole` DSL and HDI JSON `.hdbrole`.
  - **HDI Migration Tables (`src/formatter/migration-table.ts`):** Section-aware formatter for `== version`, `== dev-version`, and `== migration` blocks with SQL body formatting and `--` / `/* ... */` pragma preservation.
  - **XS JavaScript Delegation (`src/formatter/xsjs.ts`, `src/extension.ts`):** Formats `.xsjs` and `.xsjslib` via a virtual document (`hanasql-xsjs-format:/delegate.js`) delegated to VS Code's built-in JS/TS formatter while masking `hanasql-format off`/`on` pragma regions.
- **Formatting Specs, Demos & Tests:**
  - Added canonical formatting specifications in `docs/specs/artifacts/` (`classic-kv-formatting.md`, `hdbrole-formatting.md`, `json-formatting.md`, `xsjs-formatting.md`) and updated `docs/specs/grammars/` (`cds.md`, `sql-sqlscript.md`, `xsodata.md`), and `ROADMAP.md`.
  - Added 16 unformatted demonstration fixtures under `samples/format-demos/` and comprehensive unit/integration tests in `test/artifact-format.test.ts` (`73/73` total tests passing).
- **CI/CD Workflows (`.github/workflows/`):**
  - Added `ci.yml` (Node `lts/*` and `current` build, generated grammar/keyword sync verification, unit tests, and VSIX dry-run packaging) and `release.yml` (automated VSIX GitHub Releases and VS Code Marketplace publishing via `--oidc`).

### Changed

- **Manifest Formatter Bindings (`package.json`, `src/formatter/dispatch.ts`):** Bound `editor.defaultFormatter` (`l1asis.sap-hana-dev-tools`) and `activationEvents` for all 72 registered formatter languages (`ALL_FORMATTER_LANGUAGES`), and routed dual-syntax XSC KV / HDI DDL extensions (`.hdbtable`, `.hdbstructure`, `.hdbview`, `.hdbsequence`) via content inspection.
- **HDI Headerless SQL Safety (`src/formatter/formatter.ts`):** Preserved omitted trailing semicolons on headerless HDI root statements including `.hdbprocedure` / `.hdbfunction` with `USING` library clauses, `.hdblibrary`, `.hdbtabletype`, and `.hdbprojectionview`.
- **Contributor Documentation (`AGENTS.md`):** Updated workflow, issue/PR automation, and Windows PowerShell rules.

## [0.3.0] - 2026-11-15

### Added

- **13 New Design-Time File Extensions (95 Total Supported Extensions):**
  - **HDI Headerless SQL DDL (`source.hanasql`):** `.hdbcollectionadjindex` (`ADJACENCY INDEX`) and `.hdbfabricvirtualtable` (`SHARED [SNAPSHOT] REPLICA [PAGE|COLUMN LOADABLE] ON`), alongside dedicated language registration for `.hdbcollectionindex`.
  - **HDI JSON / JSONC Configuration:** `.hdbfabricvirtualtableconfig`, `.hdbvirtualpackage`, `.hdbvirtualpackagehadoop`, `.hdbvirtualpackagesparksql`, and `.hdbmrjob`.
  - **XS Classic JSON & XML Models:** `.xsappsite` (tolerant JSON), `.hdbdecisiontable`, and `.xswidget` (SAP HANA XML).
  - **Classic Service & Table Import Definitions:** `.xsxmla` (`service { ... }` blocks and repository object refs), `.hdbtid`, and `.hdbtim`.
- **14 Custom File Icons (`images/icons/`):** Dedicated SVG icons bound for `.hdbcollectionindex`, `.hdbcollectionadjindex`, `.hdbfabricvirtualtable`, `.hdbfabricvirtualtableconfig`, `.hdbvirtualpackage`, `.hdbvirtualpackagehadoop`, `.hdbvirtualpackagesparksql`, `.hdbmrjob`, `.xsappsite`, `.hdbdecisiontable`, `.xswidget`, `.xsxmla`, `.hdbtid`, and `.hdbtim`.
- **Artifact Specifications (`docs/specs/artifacts/`):** Added specs for `.hdiconfig`, `.hdbcollectionindex` / `.hdbcollectionadjindex`, `.hdbfabricvirtualtable` / `.hdbfabricvirtualtableconfig`, `.hdbvirtualpackage*` / `.hdbmrjob`, and legacy XS Classic artifacts, plus updated `sql-sqlscript.md` and `README.md`.
- **Samples & Tests:** Added HDI and XS Classic sample files in `samples/` and expanded `test/grammar.test.ts` and `test/format.test.ts` (`52/52` passing, including icon file existence validation).

### Changed

- **`.hdiconfig` Grammar:** Recognized `"properties"`, `"tags"`, `"csv"`, `"txt"`, and `"jar"` as valid `entity.name.type.hdiconfig` plug-in suffix keys without registering generic extensions globally.
- **SQL Grammar & Formatter (`hanasql`):** Added headerless `ADJACENCY INDEX`, `BLOCK RANGE INDEX`, and `SHARED [SNAPSHOT] REPLICA [PAGE|COLUMN LOADABLE] ON` rules, updated `HDI_FIRST` root detection and `STATEMENT_NOUNS` casing so headerless collection indexes and fabric virtual tables format cleanly without trailing semicolons, and wired `SQL_LANGUAGES` for the new SQL artifact IDs.

## [0.2.0] - 2026-11-14

### Added

- **Grammar Specifications & Lexical Catalogs (`docs/specs/`):**
  - Added compiler-grade grammar specs for CDS (`cds.md`), CGUL Text Analysis (`cgul-text-analysis.md`), Classic Key-Value & Embedded SQL (`hdb-classic-kv.md`), XS OData (`xsodata.md`), and SQL/SQLScript (`sql-sqlscript.md`).
  - Added machine-readable SQL keyword (`sql-keywords.json`, 471 entries) and built-in function/library (`builtin-functions.json`, 538 entries) catalogs covering HANA 2.0 SPS 08 and SAP HANA Cloud.
- **HANA Cloud & Multi-Engine SQL Highlighting:** Added `ST_*` spatial functions, `REAL_VECTOR`/`HALF_VECTOR` & `HNSW` vector index clauses, Property Graph / OpenCypher (`OPENCYPHER_TABLE`), Knowledge Graph (`SPARQL_TABLE`, `SPARQL_EXECUTE`), Hierarchy generators/navigators, JSON Document Store (`JSON_TABLE`, `PARSE_JSON`), and `SYS.SQLSCRIPT_*` library members/pragmas.
- **Unit Tests:** Added positive and negative TextMate grammar test suites for CGUL, XS OData, Classic Key-Value, CDS, and HANA Cloud SQL/SQLScript (`50/50` passing).

### Changed

- **Text Analysis (CGUL) Grammar:** Refined `.hdbtextrule`, `.hdbtextinclude`, and `.hdbtextlexicon` highlighting for `--` comments, `#include`/`#lexicon` quoted paths, all `#` directives, token specifiers (`STEM`, `POS`, `ORTH`, `REGEXP`, etc.), POS tags, slot bindings (`[label]:`), character classes, group references (`%(...)`), slot variables (`$slot`), and action blocks (`=>`, `->`).
- **XS OData Grammar:** Added `SUM`/`AVG`/`MIN`/`MAX` aggregate highlighting, multiplicity literals (`"1"`, `"0..1"`, `"1..*"`, `"*"`), `precommit`/`postcommit` exits, `storage`/`no storage`, and `OData4SAP` annotations.
- **Classic Key-Value & CDS Grammars:** Added `SchemaName`, struct-form `table.primaryKey`, `package` in `.hdbsynonym`, `table type`, `temporary entity`, `via entity`, `mixin`, `$projection`/`$parameters`, and `technical configuration` clauses.

## [0.1.1] - 2026-11-13

### Changed

- Renamed extension display name and documentation references from **SAP HANA Developer Tools** to **Developer Tools for SAP HANA**.
- Added legal disclaimer and trademark notice to `README.md`.

## [0.1.0] - 2026-11-13

### Added

- **Syntax Highlighting** for 60+ SAP HANA XS Classic (XSC), XS Advanced (XSA), and SAP HANA Cloud (HDI) file extensions.
- **Embedded SQL Highlighting** inside classic `.hdbview` (`query`) and `.hdbsequence` (`reset_by`) string literals.
- **XS JavaScript (`$`) Support** for `.xsjs` and `.xsjslib` files (`$.import`, `$.hdb`, `$.db`, `$.request`, `$.response`, `$.net`, `$.session`).
- **CDS Highlighting** for both XS Classic (`.hdbdd`) and XS Advanced (`.hdbcds`).
- **Configurable HANA SQL & SQLScript Formatter** (`hanasql.format.*`) supporting keyword/function/type casing, leading/trailing commas, line wrapping, and `-- hanasql-format off` regions.
- **HDI & Classic Formatter Safety:** Automatically skips `key = value;` classic configuration files and prevents unwanted trailing semicolons on root HDI design-time statements.
