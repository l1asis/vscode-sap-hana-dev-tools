# IntelliSense for SQL and SQLScript

Completion, hover, parameter hints and light bulb actions work offline. They know the SAP HANA language and system views, and the tables, views and code of your workspace.

Press `Ctrl+Space` for completion, `Ctrl+Shift+Space` for the parameters of a call, and `Ctrl+.` for the light bulb. On macOS, the light bulb is `Cmd+.` and the parameters are `Cmd+Shift+Space`.

For Go to Definition, references and renames, see [Navigation and renames](navigation-and-rename.md). For JavaScript files, see [XSJS](xsjs.md).

![Completing a JOIN with its whole condition, then a column of the joined table, and opening the card of the function ADD_DAYS](../media/completion.gif)

With a connection, completion, hover and parameter hints also know the [objects that only the database has](#objects-of-the-connected-database).

## Completion

### Keywords, types and functions

Completion offers the keywords, data types and built-in functions of your [target platforms](checks.md#target-platforms), in the letter case that your [format settings](formatting.md#settings) ask for. These places have a list of their own:

| Where you type | What is offered |
| :--- | :--- |
| After `:` | The parameters, variables, table variables, loop variables, trigger transition rows and library variables that are visible at the cursor, each with its declaration |
| After `::` | System variables, such as `::ROWCOUNT` |
| After `USING` | Built-in libraries (`SQLSCRIPT_STRING`, ...) and the libraries of the workspace |
| After `lib:` | The members of a library |
| In `WITH HINT (...)` | The hints of SAP HANA |
| In `ALTER SYSTEM ALTER CONFIGURATION` | Ini files, sections, keys and values |

### Blocks

In a procedure body, type `if` to get `IF … END IF`, `IF … ELSE` and the longer forms after the keywords. See [Blocks in SQL completion](new-artifacts.md#blocks-in-sql-completion).

### Tables and other objects

- After `FROM`, `JOIN`, `UPDATE`, `INTO`, `CALL` and `USING`, completion offers the matching [objects of the workspace](#workspace-objects). This also works inside a started `"...` name.
- After `JOIN`, the tables that are related to those of the query come first, each with its join condition.
- After the `ON` of a join, the whole condition is offered (`c.ID = o.CUSTOMER_ID`) when a foreign key or a CDS or SQL association connects the tables.

### Columns

- After an alias or a table name (`o.`), you get the columns of that table, also through a synonym.
- Without an alias, you get the columns of every table of the statement where it reads columns: the select list, `WHERE`, `ON`, `GROUP BY`, `ORDER BY`, `SET` and the column list of an `INSERT`. A name that several tables have is inserted with its alias.
- `WITH` queries, subqueries and SQLScript table variables (`FROM :lt`) count as tables.

### Sequences

Where a statement may take a value of a sequence, completion offers `<sequence>.NEXTVAL` after the columns, also for a synonym of a sequence. These places are the select list of a query that is no subquery, the `VALUES` of an `INSERT`, and the right side of `SET` in an `UPDATE`. After `<sequence>.`, it offers `NEXTVAL` and `CURRVAL`.

### Input parameters of a calculation view

In the parentheses after a calculation view, completion offers the input parameters that the query doesn't pass yet:

```sql
SELECT * FROM "_SYS_BIC"."demo.sales/CV_ORDERS" (PLACEHOLDER."$$IP_YEAR$$" => '2026');
```

## Hover

Rest the pointer on a word to see its card.

| Word | What the card shows |
| :--- | :--- |
| Built-in function | Syntax, parameters and description, for all 593 built-in functions, those of the `SQLSCRIPT_*` libraries and GraphScript included |
| Function call | Also the types of its arguments and its result, such as `ADD_DAYS(ORDER_DATE DATE, 5) -> DATE`, as far as the files tell them |
| Data type | Range, length or precision, and synonyms |
| Keyword, system variable | What it does and its usual syntax, in the form that fits the place: `ON` of a join, an index or a `GRANT`. A link shows the other uses of the word |
| `END`, `ELSE`, `THEN`, `WHEN` | The block that it belongs to and its line, such as `IF :lv_count > 0`, line 12 |
| Variable, parameter, cursor, condition | Type, `CONSTANT`, default or initial value, and the last assignment above. Works anywhere in the body and on the declaration |
| Word after `LANGUAGE`, such as `GRAPH` | The language of the routine and the platforms that support it |
| Table alias | The table, query or table variable that it stands for |
| Table, view, procedure and other workspace objects | Columns or parameters, with the comments of the object and its columns |
| Column | Type and comment |
| Calculation view | Its input parameters. On a parameter: type, default, and whether a value is mandatory |
| Configuration parameter | Type, default and allowed values |

Comments of objects come from `COMMENT` in DDL, `COMMENT ON` in scripts, descriptions in classic files and calculation views, and `@Comment` or `@EndUserText.label` in CDS.

## Parameters of a call

### While you type

Parameter hints (`Ctrl+Shift+Space`) work for all built-in functions, for the procedures, functions and library members of your workspace, and for [procedures of SAP libraries](#system-views-and-sap-procedures).

### Names in front of the arguments

In a `CALL` that passes its arguments by position, inlay hints show the name of each parameter:

```text
CALL p_load(id: 1, et_rows: lt_rows)
```

The procedure must be in the same file or in the workspace. Hover over a hint to see the parameter's direction and type. An argument that already has the parameter's name, such as `:id` for `id`, gets no hint.

`hanasql.sql.parameterNameHints` sets where they appear:

| Value | Hints |
| :--- | :--- |
| `call` (default) | In `CALL` statements |
| `all` | Also in calls of your own functions |
| `none` | Nowhere |

`editor.inlayHints.enabled` of VS Code turns all inlay hints on or off.

## System views and SAP procedures

Completion, hover and parameter hints also know objects that SAP HANA brings along:

- **System and monitoring views** of `SYS`, and the `DUMMY` table: after `SYS.` or `PUBLIC.`, and without a schema after `FROM` or `JOIN` once you typed two characters (`FROM M_TABLES`).
- **Views of `_SYS_STATISTICS`**, after the schema.
- **Procedures of PAL, APL and BFL**, after their schema (`_SYS_AFL.`, `"SAP_PA_APL".`), with the order of their parameters.

The columns of these views are completed like those of your own tables, and hover shows their type and unit. The list follows your target platforms. It also works through a `.hdbsynonym` whose target is in `SYS`, `PUBLIC` or `_SYS_STATISTICS`, the way HDI containers reach these views.

A project table with the same name comes first. A name without a schema could also be an object of the current schema that the workspace doesn't have, so its card says that such an object would come first. To keep system views to names with a schema (`SYS.`, `PUBLIC.`), set `hanasql.sql.systemObjects` to `qualified`. The default is `all`.

## Workspace objects

The extension reads the database objects of your files in the background, without a database connection. This **workspace index** feeds completion, hover, [navigation and renames](navigation-and-rename.md), many [checks](checks.md#when-a-check-stays-silent) and the [database diagram](database-diagram.md).

### What is indexed

Tables, views, table types, procedures, functions, libraries, synonyms, sequences, and CDS entities, views and structured types from these files:

| Files | Examples |
| :--- | :--- |
| HDI DDL | `.hdbtable`, `.hdbview`, `.hdbprocedure`, `.hdbmigrationtable`, `.hdbdropcreatetable`, `.hdbvirtualtable`, `.hdbprojectionview` |
| Classic files | `.hdbtable`, `.hdbview`, `.hdbstructure`, `.hdbsequence` |
| CDS | `.hdbcds`, `.hdbdd` |
| Modeled views | Calculation views, XS Classic `.attributeview` and `.analyticview` |
| Synonyms | `.hdbsynonym` with its `.hdbsynonymconfig` |
| Scripts | The `CREATE` statements of `.sql` files |

### What it knows about views

- The columns of a view have the types of the columns that they read, also from a system view and in a calculation view. An expression has the type that SAP HANA 2.0 gives it: `price * quantity AS total` is a `DECIMAL(20, 2)` when `price` is a `DECIMAL(10, 2)` and `quantity` an `INTEGER`.
- `SELECT *` lists the columns of its tables.
- A calculation view with a star join also has the columns of its dimension views, under their aliases. An analytic view has those of its attribute views.

### Objects in scripts

An artifact comes before a script that creates the same name. The checks don't rely on an object that a script changes or drops later on.

### Settings and commands

- `hanasql.sql.workspaceIndex` set to `false` turns the index off, with everything that needs it.
- The folders that `hanasql.analyze.workspace.exclude` names are [left out](workspace-analysis.md#leave-folders-out).
- **SAP HANA: Rebuild Workspace Index** reads all files again.

An open file is checked again when a procedure that it calls changes in another file.

## Objects of the connected database

Many names in your code stand for objects that no file of the workspace defines: tables of another schema or another HDI container, or what someone created by hand. With a [connection for the file](connections.md#select-a-connection-for-a-file), the extension reads them from the database:

- **Completion** offers the schemas, and the tables, views, routines, sequences and synonyms with their columns. An item from the database has the name of the connection at its end: `table · DEV`.
- **Hover** shows the columns or parameters of the object. The last line names the connection.
- **Parameter hints** work for the procedures and functions of the database.
- **Two checks** also use these tables: for [unknown columns](checks.md#unknown-columns), and for [cross products](checks.md#joins-and-conditions), which need to know the columns and keys.

**Your files always win.** When a file defines an object, the extension uses the file, even when the database has an older version of it.

### Turn it on

The editor never logs in by itself. It uses the database once you do one of these in the current window:

- **Select the connection** for the file in the status bar. This needs a stored password.
- Expand the **Catalog** of the connection in the **SAP HANA** view.
- Run **SAP HANA: Refresh Database Catalog in the Editor**. It asks for a password that is not stored.

Point at the connection in the status bar to see whether the editor uses its catalog.

### Which object a name means

A name without a schema is searched in the schema that your file names with `DEFAULT SCHEMA` or `SET SCHEMA`. Without one, a script starts in your current schema, and a file of an HDI project in the schema of the container. Public synonyms come last. To see an object of another schema, write the schema in front of its name.

### When the database changes

The extension keeps what it has read for 10 minutes. Run **SAP HANA: Refresh Database Catalog in the Editor** to see a change at once.

All queries run in the background, so typing never waits for the database. The first list may open without the names of the database. It opens again when they are there.

Set [`hanasql.sql.databaseCatalog`](settings.md#hanasqlsqldatabasecatalog) to `false` to work with your files alone. This is not tested on SAP HANA Cloud yet.

## Other file types

### CDS, OData services and classic roles

- **Hover** on a keyword or annotation of a CDS model, a keyword of an OData service, or a statement or privilege of a classic role shows its syntax and what it does. A primitive CDS type shows the SQL type of its column. A built-in SQL function in a CDS model has the card that it has in SQL.
- **Completion** offers the keywords, annotations, primitive types and privileges that can stand at the cursor. It offers none where a new name is expected.
- **Blocks:** after the keywords, completion lists [whole clauses](new-artifacts.md#blocks-in-cds-odata-services-and-classic-roles), such as an association with both of its ends.

### Classic files and JSON

Completion offers the keys and values, and hover explains them, in:

- classic `.hdbtable`-style files and table imports
- roles, grants and synonyms
- `.xsaccess`, `.xsjob`, `.xsprivileges`, `.xssqlcc` and `.hdbviewcache`
- the OAuth files and the `*config` files

The `undeploy.json` of the HDI Deployer is checked against a schema, and `.hdiignore` opens as an ignore file.

### Table data

In a `.hdbtabledata` file, completion offers the tables of the workspace for `target_table`, and the table's columns in `column_mappings`, `import_columns` and the filters. Hover shows the table and its columns.

### Object names in other files

Hover shows the card of an object, and completion offers the objects that fit the place, in its quoting, in:

- CDS models: `using`, association targets and view sources. Completion offers the entities and views of the file, the names that `using` brings in, and the full names after `using`.
- calculation views, analytic privileges and flowgraphs
- synonyms and their configurations, grants and roles
- OData services and table imports

## Light bulb actions

Put the cursor on the code and press `Ctrl+.`.

### Expand `*` into columns

On a `*` or `o.*` in a select list, **Expand \* into columns** writes out the columns:

```sql
SELECT * FROM "SALES"."ORDERS" o JOIN "SALES"."CUSTOMERS" c ON c."ID" = o."CUSTOMER_ID";
```

becomes

```sql
SELECT
    o."ID",
    o."CUSTOMER_ID",
    o."AMOUNT",
    c."ID",
    c."NAME"
FROM "SALES"."ORDERS" o JOIN "SALES"."CUSTOMERS" c ON c."ID" = o."CUSTOMER_ID";
```

![Using the QuickFix Expand * into columns on a view that joins two tables: the * becomes the list of their columns](../media/expand-columns.gif)

- **Sources:** tables, views, CDS entities and table functions of the workspace, `WITH` queries and subqueries, and SQLScript table variables and table parameters.
- **Names:** with several tables, every column takes its table's alias. A name gets quotes when it needs them or when the statement quotes its names.
- **Layout:** it follows your [format settings](formatting.md#settings), so formatting afterwards changes nothing. A list that doesn't fit on the line goes one column per line. When `hanasql.format.oneItemPerLine` leaves out `select`, it fills the lines instead.
- **Several `*`:** **Expand all \* into columns** writes out all of them at once.

The action is not offered when a column of the tables is unknown, so the list always returns the same columns. It is also not offered for system views and for calculation, attribute and analytic views.

On a `SELECT *` that `HANA-PERF-004` reports, the expansion is the preferred QuickFix, from anywhere on the squiggle. It expands every `*` of the list when it can.

### Name the arguments of a call

On a `CALL` that passes its arguments by position, **Name the arguments** turns

```sql
CALL p_load(1, lt_rows);
```

into

```sql
CALL p_load(id => 1, et_rows => lt_rows);
```

The procedure must be in the same file or in the workspace, and every parameter that the call leaves out must have a default. A line that gets too long is wrapped at `hanasql.format.maxLineLength`. This is also the QuickFix of `HANA-PERF-018`.

### Generate statements

On the name of a table, view, CDS entity, procedure, function, sequence or synonym of the workspace, **Generate SELECT for …** and its variants write a statement for it:

| Statement | Offered for |
| :--- | :--- |
| `SELECT` | Tables, views and table functions |
| `INSERT` | Tables |
| `UPDATE`, `DELETE` | Tables with a primary or unique key, so that they change a single row |
| `UPSERT … WITH PRIMARY KEY` | Tables with a primary key |
| `CALL` | Procedures. Every parameter is named |
| `GRANT`, `REVOKE` | Tables, views, sequences, procedures, functions and synonyms |
| `DROP` | Every object |

```sql
UPDATE SALES.ORDERS
SET
    CUSTOMER_ID = ?,
    AMOUNT = ?
WHERE ID = ?;
```

- The values, the grantee, the privilege and a schema that the files don't name are tab stops: press `Tab` to go to the next one.
- The layout follows your format settings.
- In a `.sql` script, the statement goes after the current statement. From any other file, it opens in a new SQL document.

**SAP HANA: Generate SQL Statement…** does the same for any object of the workspace. Run it from the Command Palette, or from the Explorer menu of a file that defines objects. For an object that is only in a database, use the [database catalog](catalog.md#work-with-an-object).

### Split and join strings

With the cursor inside a long string, the light bulb offers **Split string literal** and **Split string literal onto a new line**:

```sql
EXEC 'SELECT a, b FROM t1 '
    || 'WHERE a > 0';
```

On a chain of literals, **Join string literals** makes one of them.

- The actions appear only where the value stays the same: in dynamic SQL, assignments, declarations, `SIGNAL ... SET MESSAGE_TEXT` and existing `||` chains.
- The split falls at the cursor, but never cuts a `''` escape or a `:name` placeholder.
- A split `EXEC` string is still checked like a single literal.

## Folding and Expand Selection

**Folding** follows the structure of SQL and SQLScript, whatever the indentation. You can fold:

- routines, `BEGIN ... END` blocks, `IF` branches and loops
- statements, longer clauses and subqueries
- comments, and the code between `-- region` and `-- endregion`

**Expand Selection** (`Shift+Alt+→`, on macOS `Ctrl+Shift+Cmd+→`) grows from a name to the expression, the clause, the statement, the block and the routine.

## Turn features off

| Setting | What `false` turns off |
| :--- | :--- |
| `hanasql.sql.enableIntelliSense` | Completion, hover, parameter hints, navigation and renames of SQL, and completion and hover in classic files and JSON |
| `hanasql.sql.workspaceIndex` | Everything that needs the [objects of other files](#workspace-objects) |
| `hanasql.sql.databaseCatalog` | The [objects of the connected database](#objects-of-the-connected-database) |
| `hanasql.sql.blockSnippets` | The blocks in completion, in [SQL](new-artifacts.md#blocks-in-sql-completion) and in [other files](new-artifacts.md#blocks-in-cds-odata-services-and-classic-roles) |

## Learn more

The specifications have the exact behavior of the [language features](../specs/diagnostics/sql-intellisense.md), the [workspace index](../specs/diagnostics/workspace-index.md) and the [database catalog in the editor](../specs/connectivity/editor-catalog.md).
