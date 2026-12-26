# Navigation and Renames

Jump between the objects of your workspace, see what uses them, and rename them in every file at once. These features read the [workspace index](intellisense.md#workspace-objects) and need no database connection.

| Action | Keys |
| :--- | :--- |
| Go to Definition | `F12` |
| Find All References | `Shift+F12` |
| Rename Symbol | `F2` |
| Show Call Hierarchy | `Shift+Alt+H` |
| Go to Symbol in Workspace | `Ctrl+T` |
| Go to Symbol in Editor | `Ctrl+Shift+O` |

## Go to Definition

`F12` opens the file that defines an object or a column. It works on:

- tables, views, routines, library members, synonyms and the other workspace objects, also on a sequence in `<sequence>.NEXTVAL`
- columns, and the input parameters of a calculation view, which open in its XML
- variables and parameters inside a routine
- table aliases: from a use to the declaration, and from there to the table
- object names in CDS models, calculation views, synonyms and their configurations, grants, roles, OData services, `.hdbtabledata` and table imports, analytic privileges and flowgraphs
- object names in the SQL strings of XSJS code

**Go to Type Definition**, in the context menu, leads from a parameter, a variable or a `RETURNS` to the table type, table or view that it is declared with, in the same file or in the workspace.

## Find an object by name

**Go to Symbol in Workspace** (`Ctrl+T`) finds the objects of all files, also of those that are not open: tables, views, table types, procedures, functions, libraries and their members, synonyms, sequences, and CDS entities, views and types.

Each object is listed with its full name, such as `SALES.ORDERS` or `acme.sales::ORDERS`. A part of the name is enough. A second word narrows the list by kind, such as `ORDERS view`.

## Outline

The outline of an artifact or script lists its objects with their columns and parameters.

## Call hierarchy

**Show Call Hierarchy** shows one level at a time, across all files:

- **who uses an object:** the views, routines, synonyms and calculation views that read or call it, and in turn their users
- **what an object uses**

It works on tables, views, table types, procedures, functions, libraries, synonyms, sequences, CDS entities, and calculation, attribute and analytic views.

| Entry | Meaning |
| :--- | :--- |
| A synonym | Has a level of its own, between the user and the target |
| A file | A script, trigger or role that uses the object outside any definition |
| `not in the workspace` | No file of the workspace defines the name |
| `dynamic SQL` | An `EXEC` or `EXECUTE IMMEDIATE` whose text is built at run time, so the objects that it uses are not known |

## Before you rename

Press `F2` on a name and type the new one. The rules below hold for every rename.

- **Uncertain places wait for you.** A place that only may be the object or column opens the Refactor Preview, where you confirm or skip it. Examples are a name in dynamic SQL, or a name that another object has too.
- **Unsafe renames are refused.** This is the case when something else already has the new name, or when the new name would change how a statement is read.
- **Notation stays.** Each place keeps its quotes, schema and namespace.

## Rename variables in a routine

Rename Symbol, Find All References and the highlighting of all uses work for:

- parameters, variables, cursors, conditions, loop variables and implicit table variables of a procedure, function, trigger, library member or `DO` block
- the rows and tables that a trigger names in `REFERENCING`
- the variables of a library

Nested blocks have their own names: when an inner block declares a variable of the same name, that one stays as it is. A rename that would make a name refer to a different variable is refused with the line that it would change.

These places wait in the Refactor Preview:

- a bare name inside a SQL statement, which may be a column
- a `:name` placeholder in dynamic SQL
- a public library variable that other code refers to by name, when the workspace index is off

## Rename a database object

Rename Symbol and Find All References work on tables, views, calculation views, table types, procedures, functions, libraries, synonyms, sequences and CDS entities. XS Classic attribute and analytic views can't be renamed yet.

![Renaming the table ORDERS to SALES_ORDERS in a procedure: the procedure, a view and the file of the table all get the new name](../media/rename.gif)

### Where names are found

| Files | Places |
| :--- | :--- |
| SQL, SQLScript, CDS | Every reference |
| Classic files | `query` and `depends_on` |
| Synonyms, roles, grants | Their targets and entries |
| Calculation views | Data sources, shared dimensions, snapshot queries and scripts |
| `.attributeview`, `.analyticview` | The tables and attribute views that they name |
| `.xsodata`, `.hdbtabledata`, `.hdbti` | The tables and views that they name |
| `.hdbanalyticprivilege`, `.analyticprivilege` | The secured views, and the SQL of the conditions |
| `.hdbflowgraph` | Tables, views and procedures |
| XSJS code | The SQL in strings, and the names in `$importEntity`, `$defineEntity`, `$getEntity` and `$entity` |

### What else changes

- **The file** is renamed too when it is named after its object.
- **A calculation view** takes along the names of the objects that it creates for its hierarchies and snapshots, such as `"CV_ORDERS/REGION/hier/REGION"`.
- **An OData entity set** that is named after its object gets `as "<old name>"`, so the service keeps its entity set.

### What waits for confirmation

- a name that another object has too
- names in dynamic SQL, which includes the SQL strings of XSJS code
- grants that don't name the schema, and procedure names in flowgraphs

A flowgraph can also hold a name where the rename doesn't change it, such as in a lookup node or in reader options. A warning lists these files.

### Parameters of a routine

Renaming a parameter also updates the callers that pass it by name, such as `CALL p(iv_id => 1)`.

### Library members

The procedures, functions and variables of a library are found and renamed in the library and wherever other code names them: `util:get_rows(...)`, or `u:get_rows(...)` after `USING util AS u`. The library name or alias stays.

## Rename a column

Rename Symbol and Find All References also work on the columns of tables, views, table types and calculation views, and on the elements of CDS entities, types and views, with associations and structures. Start at the definition or at any place that reads the column.

### Where columns are found

- **SQL and SQLScript:** with and without an alias, also through `WITH` queries, derived tables and table variables. Keys, constraints, indexes and foreign keys. `INSERT` column lists and `SET`.
- **CDS:** associations, their keys, `type of`, and paths through associations (`customer.region.name`). The columns that CDS generates from an element follow as well, such as `"customer.id"` in the table of an entity with the association `customer`.
- **Classic `.hdbtable` files:** the column lists.
- **Strings:** dynamic SQL and the SQL strings of XSJS code, where the string names the table itself (`EXEC 'SELECT status FROM orders'`).
- **Imports:** mappings, import columns and filters of `.hdbtabledata`, and the `keys` of `.hdbti`. When an import without `column_mappings` maps a CSV file by name, the header of the CSV file, too.
- **OData services:** keys, ETags, property lists, aggregates and association ends.
- **Calculation views:** mappings, joins, expressions, filters, hierarchies and variables.
- **Analytic privileges:** restrictions and conditions.

### Views keep their column names

A rename stops at the next view, so code that reads the view stays as it is:

| Place | Before | After renaming `a` to `a_new` |
| :--- | :--- | :--- |
| View | `SELECT a FROM t` | `SELECT a_new AS a FROM t` |
| Element that a CDS association lists | `{ a }` | `{ a_new as a }` |
| Calculation view | Mapping of the input column `a` to `a` | Only the source of the mapping changes |

In a calculation view, a column without a mapping gets one. A star join gives a renamed column of its dimension the old name as alias. You can also rename a column of a single node on its own.

A view column that comes from a `*` has no name of its own to change. Rename it in the table instead.

### What waits for confirmation

- a statement that reads a table whose columns are not all known
- a place where a SQLScript variable has the same name
- a view that passes the column on through `*`
- an analytic privilege that secures several views
- names in strings, in the header of a data file, and the header names that read it

### Limits

- **OData services** can't keep the old name of a property. A warning names the services whose clients see the new name.
- **Attribute views, analytic views and flowgraphs** are not read for column renames yet. When such files contain the old name, a warning lists them after the rename.

## Rename or move files in the Explorer

Some objects take their name from their file. When you rename or move such a file, or a folder that holds some, the names in all other files follow.

| File | What follows |
| :--- | :--- |
| XS Classic table, structure, view, sequence | The name comes from the file and the package from the folder. Moving `ORDERS.hdbtable` from `demo/sales` to `demo/archive` turns `"demo.sales::ORDERS"` into `"demo.archive::ORDERS"` |
| Calculation view | Its `id` and all references. An XS Classic view also gets the new package (`"_SYS_BIC"."demo.archive/CV_ORDERS"`). A view of an HDI container follows when its file is named after it, and keeps its namespace when the file moves |
| Any file that a classic role or an OData service names | The entry, such as `sql object demo.sales:P_LOAD.hdbprocedure` or `"demo.sales/ORDERS.hdbtable"` |

VS Code asks first and can show a preview. Names that only may be the object always open it.

When the new name belongs to another object or is not allowed, or when the new folder is no package, only the file is renamed. A warning says which views and references keep the old name.

Set `hanasql.sql.updateReferencesOnFileRename` to `false` to turn this off.

## XSJS code

TypeScript renames JavaScript variables and functions. Database objects and columns in XSJS strings follow the rules above. A name in a SQL string also shows its card on hover and opens its definition. To reach files that are not open, see [Project-wide references and renames](xsjs.md#project-wide-references-and-renames).

## Learn more

The [specification](../specs/diagnostics/sql-intellisense.md) has the exact rules for renames and the call hierarchy.
