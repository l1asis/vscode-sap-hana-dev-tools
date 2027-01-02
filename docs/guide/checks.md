# Checks and QuickFixes

The extension checks your files as you type, without a database connection. Problems appear in the editor and in the **Problems** panel. Each one has a rule ID, such as `HANA-SEC-001`.

Many problems have a QuickFix. Put the cursor on the problem and press `Ctrl+.` (`Cmd+.` on macOS), or click the light bulb.

The checks run on open files. To check a whole project, see [Analyze a whole workspace](workspace-analysis.md).

## Overview

| Family | Rules | Setting |
| :--- | :--- | :--- |
| [Syntax](#syntax) | `HANA-SYN-*` | `hanasql.analyze.syntax` |
| [Security](#security) | `HANA-SEC-*` | `hanasql.analyze.security` |
| [Performance](#performance) | `HANA-PERF-*` | `hanasql.analyze.performance` |
| [Reliability of SQLScript](#reliability-of-sqlscript) | `HANA-LINT-001` – `009`, `011`, `012` | `hanasql.analyze.performance` |
| [Names, types and values in SQLScript](#names-types-and-values-in-sqlscript) | `HANA-LINT-401` – `409`, `413`, `428` | `hanasql.analyze.syntax` |
| [Calls](#calls) | `HANA-LINT-410`, `411`, `416` | `hanasql.analyze.syntax` |
| [Queries](#queries) | `HANA-LINT-414`, `415`, `419` – `421`, `429`, `430` | `hanasql.analyze.syntax` |
| [Inserts, updates and merges](#inserts-updates-and-merges) | `HANA-LINT-412`, `427` | `hanasql.analyze.syntax` |
| [Table definitions](#table-definitions) | `HANA-LINT-417`, `418`, `422` – `424` | `hanasql.analyze.syntax` |
| [Cursors](#cursors) | `HANA-LINT-425`, `426` | `hanasql.analyze.syntax` |
| [Objects defined twice](#objects-defined-twice) | `HANA-LINT-801`, `802` | `hanasql.analyze.syntax` |
| [Configuration parameters](#configuration-parameters) | `HANA-LINT-201` – `206` | `hanasql.analyze.syntax` |
| [Table data](#table-data) | `HANA-LINT-501` – `507` | `hanasql.analyze.syntax` |
| [HDI build plug-ins](#hdi-build-plug-ins) | `HANA-LINT-601` – `603` | `hanasql.analyze.syntax` |
| [OData services](#odata-services) | `HANA-LINT-701` – `706`, `HANA-SYN-021`, `HANA-SYN-047` | `hanasql.analyze.syntax` |
| [Calculation views](#calculation-views) | `HANA-LINT-101` – `108` | `hanasql.analyze.calculationView` |
| [File names](#file-names) | `HANA-LINT-301`, `302` | `hanasql.analyze.fileNameConvention` for `302` |
| [XSJS libraries](#xsjs-libraries) | `HANA-LINT-010` | none of its own |
| [Migration](#migration) | `HANA-MIG-*` | `hanasql.analyze.migration` |
| [Style](#style) (off by default) | `HANA-STYLE-001` – `006` | `hanasql.analyze.styleConsistency` |
| [Naming conventions](#naming-conventions) (off by default) | `HANA-STYLE-101` – `103` | `hanasql.analyze.namingConventions` |

`hanasql.analyze.enable` turns all of them off at once.

## When a check stays silent

A wrong warning costs more time than a missing one. So a check reports a problem only when the files show it for certain:

- **Other files:** many checks read the tables, views and routines of other files from the [workspace index](intellisense.md#workspace-objects). An object that the index doesn't have, or whose columns are not all known, is not checked against. Without the index (`hanasql.sql.workspaceIndex` set to `false`), these checks only see the file itself.
- **Tables that only the database has:** with a [connection](intellisense.md#objects-of-the-connected-database), the checks for [unknown columns](#unknown-columns) and [cross products](#joins-and-conditions) also know them. All other checks read your files alone.
- **Several objects with one name:** when a name fits objects with different parameters or columns, the check stays silent.
- **Scripts:** a check doesn't rely on an object that the script creates, changes or drops itself later on.

The sections below name the other cases.

## Syntax

`HANA-SYN-*` · `hanasql.analyze.syntax`

These checks cover SQL, SQLScript, CDS, classic key-value files, JSON, XML, XSJS and text analysis rules. They report, for example:

- strings, comments and brackets that are not closed
- `BEGIN` without `END`, or `IF` without `END IF`
- misspelled keywords, with a QuickFix for the typo
- missing commas, keywords and operators, and clauses in the wrong order
- reserved words used as names without quotes, and data types that SAP HANA doesn't have
- trailing commas in JSON, and broken XML tags

They also report SQLScript that SAP HANA rejects when it creates the routine:

- a default value for an `OUT` or `INOUT` parameter
- a label of a block, loop or any other statement (`l: LOOP ... END LOOP l;`, `l: SELECT ...`), with a QuickFix that removes it. `lib: v = 1` has none: it writes a variable of the library `lib`. This is a warning when SAP HANA Cloud is the only [target platform](settings.md#hanasqltargetplatforms)
- a `CONSTANT` table variable without rows
- two statements of a `BEGIN PARALLEL EXECUTION` block that change the same table, or where one changes a table that the other reads
- a trigger that changes its own table

In XSJS files, VS Code's TypeScript service reports the syntax errors. The extension's own XSJS syntax rules (`HANA-SYN-030` – `034`) run only when that service is [turned off or not available](xsjs.md#turn-typescript-off).

## Security

`HANA-SEC-*` · `hanasql.analyze.security`

| Files | What is reported |
| :--- | :--- |
| SQLScript | Dynamic SQL that is built by joining strings instead of `USING` with bind variables. Dynamic SQL from input that nothing checks. `SQL SECURITY DEFINER` together with dynamic SQL, or no `SQL SECURITY` at all. Unchecked filters in `APPLY_FILTER` |
| XSJS | SQL that is built by joining strings. The old `$.db` API. Request input that goes straight into `$.response.setBody` |
| `.xsaccess` | A package that is exposed without authentication, without protection against cross-site request forgery or without SSL. Shared database connections. A `*` as allowed origin. A missing `X-Frame-Options` header |
| `.hdbrole` | Privileges that can be passed on, critical system privileges and roles, and grants on whole schemas |
| `.hdbgrants`, `.hdbrevokes` | An `application_user` with more than it needs, `ALL PRIVILEGES`, broad schema privileges, and grants on `SYS` |

```sql
-- reported: the value becomes part of the statement
EXEC 'DELETE FROM orders WHERE region = ''' || :iv_region || '''';

-- better: the value is passed separately
EXEC 'DELETE FROM orders WHERE region = ?' USING :iv_region;
```

Many of these problems have a QuickFix, such as one that adds bind variables, switches to `SQL SECURITY INVOKER`, or turns the protection in `.xsaccess` on.

## Performance

`HANA-PERF-*` · `hanasql.analyze.performance`

### Old or slow constructs

- `CE_*` functions, alone or mixed with SQL (`HANA-PERF-001`, `002`). A QuickFix converts them to SQL.
- `SELECT *` in queries, routines and views (`HANA-PERF-004`). A `*` that only stands for a table variable is fine. When all columns are known, a QuickFix [writes them out](intellisense.md#expand--into-columns).
- Dynamic SQL, DDL and `WITH HINT` in routines, which SAP HANA cannot optimize as well as static SQL (`HANA-PERF-006`).
- Costly ways to count rows, and `TRACE` calls that were left in the code (`HANA-PERF-007`).
- `CREATE TABLE` without `COLUMN` or `ROW` (`HANA-PERF-014`), and a CSV import without `THREADS` or `BATCH` (`HANA-PERF-021`).
- A `WHILE` loop that waits by reading the clock (`HANA-PERF-017`), a `SELECT` in a scalar function (`HANA-PERF-019`), and a turned-off execution engine (`HANA-PERF-022`).
- A `CALL` that passes several arguments by position (`HANA-PERF-018`). A QuickFix [names the arguments](intellisense.md#name-the-arguments-of-a-call).

### Row by row instead of sets

- Loops over the rows of a cursor (`HANA-PERF-003`).
- Statements inside loops that change a table (`HANA-PERF-005`) or read one (`HANA-PERF-030`).
- A table variable that grows with `UNION` in a loop (`HANA-PERF-015`), or whose rows are written cell by cell (`HANA-PERF-029`). Arrays that are built only to read single cells (`HANA-PERF-016`).
- XSJS code that prepares or runs a statement for every row (`HANA-PERF-201` – `203`).

### Joins and conditions

- Tables that no join condition relates, which gives a cross product (`HANA-PERF-023`), or that only a range comparison relates (`HANA-PERF-027`). A lookup by a full primary or unique key is not reported. With a connection, the [plan of the query](query-plan.md#check-a-cross-product) shows whether the cross product is real.
- Outer joins that need an intermediate result (`HANA-PERF-011`, `025`, `026`), and join conditions that are calculated (`HANA-PERF-012`).
- A column that is converted for every row: by a function around it (`HANA-PERF-013`), or because a string column is compared with a number or a date (`HANA-PERF-024`).
- `NOT IN` with a subquery (`HANA-PERF-008`), `EXISTS` or `IN` next to an `OR` (`HANA-PERF-009`), `UNION` where `UNION ALL` may do (`HANA-PERF-010`), and a `DISTINCT` in `EXISTS` or `IN`, which has no effect (`HANA-PERF-028`).

With the workspace index, these checks know which table a column without an alias belongs to.

### Row order

SAP HANA doesn't keep the order of a subquery, a view or a table variable for the query that reads it. An `ORDER BY` there costs time without a use (`HANA-PERF-020`). With the workspace index, this includes a sorted view, table function or procedure output of another file. Code that relies on such an order is reported as [unreliable](#reliability-of-sqlscript).

### Joins and filters of calculation views

`HANA-PERF-101` – `108` report joins without a cardinality, joins that could drop columns, calculated columns in joins and filters, and nodes that block a filter. They need both `hanasql.analyze.performance` and `hanasql.analyze.calculationView`.

## Reliability of SQLScript

`HANA-LINT-001` – `009`, `011`, `012` · `hanasql.analyze.performance`

- **Lost errors:** an `EXIT HANDLER` that is empty or doesn't pass the error on (`HANA-LINT-001`). A `COMMIT` between the changes of a procedure without a handler, and `::ROWCOUNT` where its value is not reliable (`HANA-LINT-002`). A `SELECT ... INTO` that fails when no row is found (`HANA-LINT-003`).
- **Unused or unset names:** a variable that is read but never set (`HANA-LINT-004`) or never used (`HANA-LINT-005`), a parameter that is never used (`HANA-LINT-006`), and an `OUT` parameter that is never set (`HANA-LINT-007`).
- **Variables without `:`** (`HANA-LINT-008`): see below.
- **Code that relies on a row order** that SAP HANA doesn't keep (`HANA-LINT-009`): `TOP`, `LIMIT`, `STRING_AGG`, `ROW_NUMBER`, or the first or last row (`:lt.id[1]`) of a table variable that is filled from a sorted one without its own `ORDER BY`.
- **Conditions that are never true** because of a literal `NULL` (`HANA-LINT-011`): `= NULL`, `<> NULL`, `NOT IN (..., NULL)` and `CASE x WHEN NULL`. A QuickFix writes `IS NULL` instead.
- **`UPDATE` or `DELETE` without `WHERE`** (`HANA-LINT-012`): valid and often meant, so this rule is [off by default](#rules-that-are-off-by-default).

### Variables without a colon

In SQLScript, `:lv_id` reads the variable. Inside a SQL statement, a bare `lv_id` is read as a column when there is one of that name, and after `FROM` a bare name is a table. `hanasql.analyze.variableColon` says where a missing `:` is reported:

| Value | Reported |
| :--- | :--- |
| `sql` (default) | In SQL statements, after `FROM`, `JOIN`, `UPDATE` and `INTO`, and in the `IN` arguments of a call and `USING` |
| `all` | Also in other code: conditions of `IF` and `WHILE`, the right side of assignments, bounds of `FOR`, indexes and `RETURN` |
| `off` | Nowhere |

A QuickFix adds the `:`.

## Names, types and values in SQLScript

`HANA-LINT-401` – `409`, `413`, `428` · `hanasql.analyze.syntax`

### Writes

- A write to a `CONSTANT` (`HANA-LINT-401`), or to an `IN` table parameter that is declared with `SEARCH KEY` (`HANA-LINT-402`). Writes are assignments, `INTO` of `SELECT`, `FETCH` and `EXEC`, table variable operations and outputs of a `CALL`.
- A write to any other `IN` parameter (`HANA-LINT-403`). It is valid, because it changes only the routine's own copy, so this rule is [off by default](#rules-that-are-off-by-default).

### Declarations

- A name that is declared twice in one block, declaration section or parameter list (`HANA-LINT-404`). A nested block may hide a name of the block around it.
- A value for a variable that nothing declares, or a read of one (`HANA-LINT-405`). An assignment from a query, a table function or another table variable is a declaration of its own. The variable of a loop over a range (`FOR i IN 1..3 DO`) needs a declaration too, and a QuickFix adds it.
- A condition in `SIGNAL`, `RESIGNAL` or a handler that nothing declares (`HANA-LINT-406`), with a QuickFix for a misspelled one.

### Values in the wrong place

`HANA-LINT-407` reports:

- a table variable, array or cursor where a single value is expected: next to an operator, as a condition, as the value of a scalar variable, or as an argument of a scalar function. A SQL statement may compare two arrays
- a single value where a table is expected: after `FROM` or `JOIN`, in a table assignment, or as an argument of a function that takes a table or an array
- an index on a scalar variable
- a query that is assigned to a scalar variable

### Literals

`HANA-LINT-408` reports a literal that the declared type cannot hold:

- a string that is no number, date or time. An empty string is no number
- a date in a format that SQLScript doesn't read, such as `'02/03/2024'`
- any value of a type that doesn't convert, such as `1` for a `BOOLEAN` or `CURRENT_DATE` for an `INTEGER`. This is also checked for variables and expressions
- a number outside the range of its type, or with too many digits for a `DECIMAL(p, s)`
- a string that is longer than the variable
- a typed literal that doesn't convert, such as `TIME'...'` for a `DATE`

```sql
DECLARE lv_code NVARCHAR(3) = 'ABCD';       -- reported: 4 characters
DECLARE lv_day DATE = '2026-02-30';         -- reported: no such day
DECLARE lv_open BOOLEAN = 1;                -- reported: write TRUE
```

In a SQL statement, such as `INSERT`, a date in an unusual format is not reported: the session may have another date format.

`HANA-LINT-428` reports `DATE'...'`, `TIME'...'` and `TIMESTAMP'...'` in an expression of SQLScript: a default, an assignment, a condition or an argument. SAP HANA 2.0 creates the routine, but it fails when it runs. A QuickFix writes a string or `TO_DATE('...')` instead. In SQL statements these literals are fine.

A quoted number for a numeric variable, and a number for a string variable, are valid. `HANA-LINT-409` can report them, with a QuickFix that removes the quotes, but it is [off by default](#rules-that-are-off-by-default).

### Misspelled table types

`HANA-LINT-413` reports the name of a table type that no file defines, but that is close to one that does: `"app::tt_ordrs"` for `"app::tt_orders"`, or `tt_lines` for a type that was created as `"tt_lines"`. It covers parameters, variables, `RETURNS`, and the table after `TABLE LIKE` or `ROW LIKE`.

It is a warning, because the type may still exist in the database. A QuickFix writes the known name. A name with nothing close to it is not reported: it may live in another container or schema.

## Calls

`HANA-LINT-410`, `411`, `416` · `hanasql.analyze.syntax`

| Rule | Checks |
| :--- | :--- |
| `HANA-LINT-410` | `CALL` of a procedure or library member |
| `HANA-LINT-411` | Built-in SQL functions inside SQLScript routines |
| `HANA-LINT-416` | User-defined functions, in routines, views and scripts |

For procedures and user-defined functions, they report:

- too many or too few arguments. Parameters with a default may be left out
- a named argument that the routine doesn't have, or that is given twice
- a literal or expression for an `OUT` or `INOUT` parameter
- a table variable for a scalar parameter, or the reverse
- a value whose type SAP HANA doesn't convert, such as a `TIME` for a `DATE`

For built-in functions, the number of arguments must fit one of the documented forms (`ROUND` takes no four), and the type of a variable, column or literal must fit the parameter.

They stay silent:

- when the name fits several routines with different parameters, or when a script creates, changes or drops the routine itself
- for a `PRIVATE` library member of another file, and for library members that are used as functions
- for `?` markers, table names as arguments, and client variables such as `&id`
- for built-in functions with keywords inside, such as `TRIM(... FROM ...)` and `CAST(... AS ...)`

A function of the same file comes before one of another file. Functions are also found through synonyms.

## Queries

`HANA-LINT-414`, `415`, `419` – `421`, `429`, `430` · `hanasql.analyze.syntax`

### Columns that a routine returns

`HANA-LINT-414` compares the query or table variable that a table function returns, or that is assigned to an `OUT` table parameter, with the declared table. It reports:

- a column with another name or letter case, such as `title AS ItemName` for a declared `"ItemName"`
- an expression without an alias
- more or fewer columns
- the declared names in another order

A QuickFix writes the declared name as the alias. The check stays silent when a named table type or the columns of a `SELECT *` are not known.

### Unknown columns

`HANA-LINT-415` reports a column that none of the tables has, such as `prize` for `price`, or `note` for a column that was created as `"Note"`. In routines, views and scripts, it reads:

- the select list, `WHERE` and join conditions of queries, with subqueries and joins
- the columns that `INSERT`, `UPDATE`, `UPSERT`, `MERGE` and `DELETE` name in the table they change

A QuickFix writes a column with a close name. The check stays silent when the query also reads a table whose columns are not all known, because the name may belong to that one.

**With a connection**, the check also covers tables that [only the database has](intellisense.md#objects-of-the-connected-database), in open files. The message then ends with `The columns come from the database of the connection DEV.` It stays silent when it is not certain which schema a name stands for, such as after `SET SCHEMA`. A difference between a file and the database is not reported. **Analyze Workspace** gives the same results with and without a connection.

### Grouped queries

`HANA-LINT-419` reports a column in the select list, `HAVING` or `ORDER BY` that is neither in `GROUP BY` nor inside an aggregate function:

```sql
SELECT region, status, COUNT(*) FROM orders GROUP BY region;   -- reported: status
```

It understands grouping sets, `ROLLUP`, `CUBE` and grouped expressions such as `UPPER(name)`. A QuickFix adds the column to `GROUP BY`. The arguments of window functions, columns of a query around a subquery, `SELECT *` with `GROUP BY` and CDS views are not checked.

### Queries that SAP HANA rejects by their shape

`HANA-LINT-420` reports:

- a qualifier that no table of the query has, such as `c.name` when the alias is `cu`. A QuickFix corrects a misspelled one
- an aggregate function in `WHERE`, `ON`, `GROUP BY` or a value of `UPDATE ... SET`, or inside another aggregate function
- `ORDER BY 3` in a query with two columns
- queries of a `UNION` with different numbers of columns
- a view whose column list has more or fewer names than its query has columns

An unknown qualifier is only a warning when a table of the query is not in the workspace, because `a.b` may also be a path through an association. A query of one such table without an alias, such as a JSON collection, is not reported.

### Ambiguous columns

`HANA-LINT-421` reports a column without a qualifier that several tables of the query have:

```sql
SELECT id FROM orders AS o JOIN customers AS c ON c.id = o.customer_id;   -- reported when both have id
```

It checks every clause of a query, and the `ON` condition of `MERGE INTO`. There is a QuickFix for each table, which puts its alias or name before the column. It stays silent for an `ORDER BY` name that the select list gives to a column, for hidden columns and for the columns of system views.

### Comparisons

`HANA-LINT-429` reports a comparison of two types that SAP HANA doesn't compare, in queries and in SQLScript:

```sql
SELECT id FROM visits WHERE day = 20260131;       -- reported: a DATE and a number
SELECT id FROM visits WHERE done = 1;             -- reported: a BOOLEAN and a number, write done = TRUE
SELECT id FROM visits WHERE note = 'late';        -- reported when note is a CLOB, NCLOB or BLOB column
```

Strings compare with every type, except in a LOB column. It covers the comparison operators, `BETWEEN`, a list after `IN`, and `CASE ... WHEN`. The types of the columns come from the workspace index or the script.

### Calculations and CASE

`HANA-LINT-430` reports expressions whose values have types that don't go together, in queries and in SQLScript. SAP HANA doesn't calculate with dates, times and `BOOLEAN` values. It has functions for that, and the message names the one to use:

```sql
SELECT lent + 14 FROM loans;                  -- reported: write ADD_DAYS(lent, 14)
SELECT CURRENT_DATE - lent FROM loans;        -- reported: write DAYS_BETWEEN(lent, CURRENT_DATE)
```

The values of a `CASE` need one type, and so do those of `COALESCE`, `IFNULL`, `MAP`, `GREATEST` and `LEAST`:

```sql
SELECT COALESCE(lent, 0) FROM loans;          -- reported: a DATE and a number
SELECT COALESCE(lent, '1900-01-01') FROM loans;  -- fine: the string becomes a date
```

This check and the one for comparisons are for SAP HANA 2.0. They are off when SAP HANA Cloud is the only [target platform](#target-platforms).

## Inserts, updates and merges

`HANA-LINT-412`, `427` · `hanasql.analyze.syntax`

`HANA-LINT-412` compares the values of `INSERT`, `UPSERT` and `REPLACE` with the columns of the table. It reports:

- more or fewer values than columns, or a query with another number of columns
- a column list or a `SET` that names a column twice
- a value whose type SAP HANA doesn't convert to that of the column

It also checks the types of the values in `UPDATE ... SET` and in both branches of `MERGE INTO`. A literal that a column cannot hold is reported as [for a variable](#literals) (`HANA-LINT-408`).

- **Where the columns come from:** a statement with a column list is checked against the list, even when the table is not in the workspace. Without a list, the columns come from the workspace index or the script. Identity and other generated columns may be left out. A CDS entity is checked only with a column list.
- **Table variables:** rows that are added with `INSERT INTO :lt ... VALUES (...)` or `:lt.INSERT((...))` are checked too, also for a column that the variable doesn't have. The columns must be known, from a declaration or from the query, table variable or `CALL` that fills the variable. A variable that gets different columns in different places is not checked.

`HANA-LINT-427` warns about a literal `NULL` for a `NOT NULL` column or a column of the primary key, in `VALUES` and in `UPDATE ... SET`. It is a warning, because a `BEFORE` trigger may replace the value. It doesn't report identity and calculated columns, a required column that the column list leaves out, or a routine that handles error 287.

## Table definitions

`HANA-LINT-417`, `418`, `422` – `424` · `hanasql.analyze.syntax`

These rules cover scripts, HDI files and classic `.hdbtable` files. CDS files are not checked.

### Data type sizes

`HANA-LINT-417` reports a size that SAP HANA rejects: a `VARCHAR`, `NVARCHAR` or `VARBINARY` column longer than 5000 or of length 0, a `DECIMAL` precision above 38, or a scale above the precision. It also checks routine parameters, `RETURNS`, `DECLARE`, `CAST` and classic `.hdbstructure` files.

Variables and `CAST` may be longer than a column: up to 2,147,483,647 on SAP HANA 2.0. A `VARBINARY` column of an inline `TABLE (...)` and a string variable of a library are limited to 5000. When SAP HANA Cloud is your only target platform, the limits of its guides apply: 8,388,607 characters for a string in SQLScript, and 5000 for a `CAST` outside.

### Names given twice

`HANA-LINT-418` reports two equal names in one statement: two aliases in a `FROM` clause, two columns of a table, table type or view (`SELECT a.id, b.id` without aliases), two constraints, or two associations. It also reads `TABLE (...)` types in SQLScript. Names are compared as SAP HANA stores them, so `id` and `"ID"` are the same.

Two tables of a `FROM` clause with the same name or alias are a warning, and an error when a column is read with that name. Columns behind a `SELECT *` are not checked.

### Foreign keys

`HANA-LINT-422` reports a foreign key that references columns that are no primary or unique key, has more or fewer columns than it references, or names no columns for a table without a primary key.

It reads `CREATE TABLE`, `ALTER TABLE`, `.hdbtable`, `.hdbdropcreatetable`, `.hdbmigrationtable` and `.hdbconstraint` files. A unique `.hdbindex` counts as a key. A QuickFix references a key of one column instead. Column types, the order of the columns and CDS associations are not checked.

### Limits

`HANA-LINT-423` reports:

- a second primary key. A key that a later `ALTER TABLE` of a script adds is a warning
- a `UNIQUE` constraint on a local temporary table, or on a global temporary column table
- more than 16 columns in an index, a `UNIQUE` constraint or the primary key of a row table, or more than 1,000 for another table. When SAP HANA Cloud is your only target platform, an index and a `UNIQUE` constraint may have 16 columns in every table

A table counts as a row table only when the same file shows it.

`HANA-LINT-424` reports a name longer than 127 characters. An alias longer than 128 characters, a longer variable, and a name with up to 127 characters but more than 127 bytes are warnings. Bytes are not counted when SAP HANA Cloud is your only target platform.

## Cursors

`HANA-LINT-425`, `426` · `hanasql.analyze.syntax`

`HANA-LINT-425` reports:

- `OPEN`, `FETCH`, `CLOSE` or a `FOR` loop with a name that is not declared or is no cursor, with a QuickFix for a misspelled one
- a `FETCH` into more or fewer variables than the query has columns
- a cursor that is declared for something other than a query, such as `FOR DELETE ...` or a name alone

`HANA-LINT-426` reports a `FETCH` from a cursor that is not open. An `OPEN` of one that is open already is a warning: depending on the release, SAP HANA raises an error or starts again at the first row. The rule follows the branches of the routine and reports only what holds on every path. A loop or handler that opens or closes the cursor, or a test of `::ISCLOSED`, keeps it silent.

The columns of a query with `*` are not counted, and a `CLOSE` of a closed cursor is not reported.

## Objects defined twice

`HANA-LINT-801`, `802` · `hanasql.analyze.syntax`

`HANA-LINT-801` reports an object that two files of one HDI container define, or two files of one XS Classic package, even as different kinds: a table and a view cannot share a name. The `.hdiconfig` files tell which files belong to one container, so two modules may use the same names. Files that no build plug-in deploys don't count.

In a script, it warns about a `CREATE` of a name that the script has already created. `HANA-LINT-802` warns about an `ALTER TABLE ... ADD` of a column that the table has.

A script is not reported when a `DROP` or `RENAME` comes in between, with `OR REPLACE` or `IF NOT EXISTS`, or after a statement that may change objects unseen, such as `CALL`. Two scripts are not compared with each other.

## Configuration parameters

`HANA-LINT-201` – `206` · `hanasql.analyze.syntax`

These rules check `ALTER SYSTEM ALTER CONFIGURATION`. They report:

- a key that is not documented, with a QuickFix for a typo
- a value outside the range or list of the parameter
- the `SYSTEM` layer when SAP HANA Cloud is the only target platform, or a layer that the parameter doesn't allow
- a parameter that your target platforms don't document, or that the system sets itself

## Table data

`HANA-LINT-501` – `507` · `hanasql.analyze.syntax`

These rules check `.hdbtabledata` imports against the tables and data files of the workspace:

| Rule | Reports |
| :--- | :--- |
| `HANA-LINT-501` | A `target_table` that is a view, a synonym or a table of another schema. A QuickFix writes the table that a synonym points to |
| `HANA-LINT-502` | A `file_name` that no `.csv`, `.properties` or `.tags` file of the workspace folder has (a warning). A QuickFix corrects the letter case |
| `HANA-LINT-503` | A column in `column_mappings`, `import_columns` or a filter that the table doesn't have. A QuickFix writes a close name |
| `HANA-LINT-504` | A mapping by header name without `"has_header": true`, or with a name that the CSV header lacks |
| `HANA-LINT-505` | A column number below 1 or past the last column of the file |
| `HANA-LINT-506` | An import without `column_mappings` whose file has no header, or header names that are no columns |
| `HANA-LINT-507` | `import_columns` outside `import_settings`, with a QuickFix that moves it, or `import_settings` without `import_columns` |

The header is read with the delimiter and quote character of `type_config`. The rules stay silent for names that the index doesn't know, for tables whose columns are known only in part, and until the index has read the whole workspace.

## HDI build plug-ins

`HANA-LINT-601` – `603` · `hanasql.analyze.syntax`

- **In a design-time file:** its suffix has no build plug-in in the nearest `.hdiconfig`, in its folder or above, so HDI cannot deploy it (`HANA-LINT-601`). A QuickFix adds the entry to that `.hdiconfig`. The check needs the workspace index.
- **In a `.hdiconfig`:** a suffix that is mapped to the plug-in of another suffix or to one that doesn't exist, with a QuickFix (`HANA-LINT-602`), and a plug-in that your target platforms don't have (`HANA-LINT-603`).

Files without a `.hdiconfig` at or above their folder, such as XS Classic packages, are not reported. Neither are files in excluded folders.

## OData services

`HANA-LINT-701` – `706`, `HANA-SYN-021`, `HANA-SYN-047` · `hanasql.analyze.syntax`

In an `.xsodata` service, these rules report:

- a column that the table or view doesn't have (`HANA-LINT-701`), in the `key`, `with`, `without` and `concurrencytoken` lists, in `aggregates`, and at the ends of an association or its link table. A QuickFix writes a close name
- association ends with a different number of columns (`HANA-LINT-702`)
- a key column that the property list leaves out (`HANA-LINT-703`, a warning with a QuickFix)
- a second `with` or `without` list (`HANA-LINT-704`)
- what only XS Advanced has, such as `hints`, `limits` and `scopes`, when XS Classic is a [target platform](#target-platforms) and XS Advanced is not (`HANA-LINT-705`)
- `concurrencytoken` where the target platforms reject it (`HANA-LINT-706`): XS Classic with a generated key, XS Advanced with `aggregates` or with a key column in the list. A QuickFix removes the key column
- a `settings` or `annotations` block in the wrong place or given twice, and a `;` after a block or without an entry (`HANA-SYN-047`). QuickFixes move the block to its place and remove the `;`
- a keyword in the wrong letter case, such as `SERVICE`, and `etag`, whose keyword is `concurrencytoken` (`HANA-SYN-021`), with a QuickFix

Tables, views and CDS entities are found through synonyms too. An object that is not in the workspace, or whose columns are not certain, such as a calculation view, is not checked.

## Calculation views

`HANA-LINT-101` – `108` · `hanasql.analyze.calculationView`

These rules cover `.calculationview` and `.hdbcalculationview` files:

- broken XML, and nodes, inputs and mappings that lead nowhere or are missing (`HANA-LINT-101` – `105`)
- old privilege settings and schema names that HDI doesn't take, with QuickFixes (`HANA-LINT-106`, `107`)
- a column that the view reads and that its table, view, CDS entity or table function doesn't have (`HANA-LINT-108`), with a QuickFix for a close name

`HANA-LINT-108` finds the objects through synonyms too. It stays silent when the workspace doesn't have the object or its columns are not certain, as for another calculation view.

The [calculation view graph](calculation-view-graph.md) shows these problems on the nodes. See also the [performance rules for calculation views](#joins-and-filters-of-calculation-views).

## File names

- **XS Classic** (`HANA-LINT-301`): a procedure or function whose name differs from its file name. XS Classic requires them to be equal. A QuickFix renames the file or the object.
- **HDI and SAP HANA Cloud** (`HANA-LINT-302`): HDI allows different names, so this rule is off by default. Teams that keep them equal can turn it on with `hanasql.analyze.fileNameConvention`.

## XSJS libraries

`HANA-LINT-010` is an information note for a library that `$.import` names and that no file of the workspace has. Libraries in `sap.*` packages are delivered by SAP and are not reported. See [Libraries](xsjs.md#libraries).

## Migration

`HANA-MIG-*` · `hanasql.analyze.migration`

These rules show classic code that will not deploy to HDI, such as `DEFAULT SCHEMA`, a hardcoded `_SYS_BIC` schema, `$.repo` calls and renamed file suffixes. They also report `LANGUAGE R` and `RLANG` procedures when SAP HANA Cloud is a target platform. [Migration between XS Classic and HDI](migration.md) explains them.

They are hidden when XS Classic is the only [target platform](#target-platforms).

## Style

`HANA-STYLE-001` – `006` · off by default · `hanasql.analyze.styleConsistency`

These hints point out mixed spellings:

- `<>` next to `!=`
- keywords, function names or data types in another letter case
- commas at the start of some lines and at the end of others

| Value | Compares with |
| :--- | :--- |
| `off` (default) | Nothing is reported |
| `inconsistent` | The form that most of the file uses |
| `formatter` | Your `hanasql.format.*` settings. One that is `preserve` counts as `inconsistent`. Only this value checks unquoted names, when `hanasql.format.identifierCase` is `upper` or `lower` |

The checks cover SQL files, the SQL in classic views (`query`) and sequences (`reset_by`), and each section of a `.hdbmigrationtable`. Every hint has a fix for the spot and one for the whole file, so files stay tidy without format on save.

![Changing every keyword of a script to upper case with the QuickFix of one style hint](../media/fix-style.gif)

## Naming conventions

`HANA-STYLE-101` – `103` · off by default · `hanasql.analyze.namingConventions`

These hints show SQLScript names without the prefix of your convention: parameters and return values (`HANA-STYLE-101`), local variables, constants and cursors (`HANA-STYLE-102`), and table types (`HANA-STYLE-103`).

| Value | Convention |
| :--- | :--- |
| `off` (default) | None |
| `importExport` | The scheme of SAP's sample applications: `im_` and `ex_` for parameters, `lv_` and `lt_` for local variables, `c_` for cursors, `tt_` for table types |
| `custom` | Only the prefixes that you set in `hanasql.analyze.namingPrefixes` |

`hanasql.analyze.namingPrefixes` sets a prefix for each kind of name. With `importExport`, it replaces single prefixes of the scheme:

```json
"hanasql.analyze.namingConventions": "importExport",
"hanasql.analyze.namingPrefixes": {
  "inScalarParameter": "iv_",
  "inTableParameter": "it_",
  "outScalarParameter": "ev_",
  "outTableParameter": "et_"
}
```

An empty prefix (`""`) stops the check for that kind. Letter case doesn't matter. A QuickFix renames every use of a local name. Parameters have none, because callers in other files would break. To rename a parameter with its callers, use [Rename Symbol](navigation-and-rename.md#rename-a-database-object).

## Target platforms

Tell the extension which platforms you deploy to with `hanasql.targetPlatforms`:

```json
"hanasql.targetPlatforms": ["xsc", "xsa"]
```

The values are `xsc`, `xsa`, `hdi` and `cloud`. `["xsc", "xsa"]` suits a migration, `["hdi", "cloud"]` a project that runs on both. `xsa` works the same as `hdi`, because XS Advanced database modules deploy through HDI.

- **Completion** offers only the keywords, data types, functions, system views and configuration parameters of these platforms. Hover and parameter hints still explain the others and add a note.
- **`cloud` as the only platform** turns the warnings about `CE_*` functions into errors.
- **`xsc` as the only platform** hides the HDI migration hints.

When the list is empty, `hanasql.analyze.targetPlatform` counts, which takes a single platform. When that is `auto`, as by default, the files of the workspace decide:

| File in the workspace | Platforms |
| :--- | :--- |
| `.xsapp`, `.xsaccess` | XS Classic |
| `.hdiconfig`, `mta.yaml` | HDI and SAP HANA Cloud |
| none of them | All |

## Turn rules off or change their severity

`hanasql.analyze.rules` takes rule IDs:

```json
"hanasql.analyze.rules": {
  "HANA-PERF-004": "off",
  "HANA-SEC-001": "error"
}
```

The values are `off`, `error`, `warning`, `information` and `hint`. A rule whose family is turned off stays off.

### Rules that are off by default

Three rules report code that is valid and often meant. They run once this setting gives them a severity:

| Rule | Reports |
| :--- | :--- |
| `HANA-LINT-012` | `UPDATE` or `DELETE` without `WHERE` |
| `HANA-LINT-403` | A write to an `IN` parameter |
| `HANA-LINT-409` | A literal that needs a conversion, such as a quoted number for a number |

## Suppress a finding

Every problem has light bulb actions that suppress its rule on the line, in the file or in the workspace settings. You can also write the comments yourself:

```sql
-- hanasql-analyze-disable-next-line HANA-PERF-004
SELECT * FROM staging_orders;

-- hanasql-analyze-disable HANA-SEC-001, HANA-SEC-003
EXEC 'TRUNCATE TABLE "' || :lv_table || '"';
-- hanasql-analyze-enable
```

| Comment | Applies to |
| :--- | :--- |
| `hanasql-analyze-disable-next-line` | The next line of code |
| `hanasql-analyze-disable` … `hanasql-analyze-enable` | The code between the two |
| `hanasql-analyze-disable-file` | The whole file |

- **Several rules:** separate them with commas. Without a rule, the comment applies to all.
- **A reason:** write it after `--`, as in `-- hanasql-analyze-disable-next-line HANA-PERF-004 -- all columns are needed`. XML comments cannot hold one.
- **Comment syntax:** use the comments of the file: `--` in SQL, `//` in JavaScript, CDS and classic files, and `<!-- ... -->` in XML. The same text inside a string has no effect.
- **HDI JSON files** such as `.hdbgrants` and `.hdbrole` are deployed as JSON, so the light bulb offers only the settings for them.

### Pragmas of SAP HANA

The pragmas of the SQLScript code analyzer work as well, so code that uses them needs no second comment:

```sql
@AnalyzerSuppress('SAP.USE_OF_CE_FUNCTIONS.PERFORMANCE')
lt_orders = CE_COLUMN_TABLE("ORDERS", ["ID", "TOTAL"]);
```

`@pushscope(...)` and `@popscope()` around a block of statements are read too.

## Learn more

The specifications hold the exact conditions of each rule: [syntax](../specs/diagnostics/syntax-rules.md), [security](../specs/diagnostics/security-rules.md), [performance and reliability](../specs/diagnostics/performance-rules.md), [names, types, queries and tables](../specs/diagnostics/type-rules.md), [migration](../specs/diagnostics/migration-xsc-to-hdi.md) and [suppression](../specs/diagnostics/rule-suppression.md).
