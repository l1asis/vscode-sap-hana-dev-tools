# SQLScript Type and Kind Rules (`type-rules.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespace:** `HANA-LINT-401` – `HANA-LINT-499`
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
>
> **Sources:**
> - SAP HANA SQLScript Reference for SAP HANA Platform (2.0 SPS 08), "Scalar Variables", "Table Variable Type Definition", "Sorted Table Variables", "Index-Based Cell Access to Table Variables", "SQLScript Pragmas", "Procedure Parameters", "Variable Scope Nesting", "DECLARE EXIT HANDLER", "DECLARE CONTINUE HANDLER", "DECLARE CONDITION", "SIGNAL and RESIGNAL", "Supported Error Codes"
> - SAP HANA Cloud, SAP HANA SQLScript Reference (QRC 3/2026), the same topics
> - SAP HANA Performance Guide for Developers (2.0 SPS 08), "Searching for Key-Value Pairs in Table Variables"
> - SAP HANA SQL Reference Guide for SAP HANA Platform (2.0 SPS 08), "Data Types", "Binary Data Types", "Boolean Data Type", "Character String Data Types", "Data Type Conversion", "Datetime Data Types", "Large Object (LOB) Data Types", "Multi-valued Data Types", "Numeric Data Types", "Spatial Data Types", "Operators", "Expressions", "CAST Function (Data Type Conversion)", "NULLIF Function (Miscellaneous)"
> - SAP HANA Cloud, SAP HANA Database SQL Reference Guide (QRC 3/2026), the same topics, and "Vector Data Types", "JSON as a SQL Data Type"
> - SAP HANA SQLScript Reference for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA SQLScript Reference (QRC 3/2026), "Scalar Data Types", "Row-Type Variable", "Declare a Variable of Type ARRAY", "Concatenate Two Arrays", "Auto Type Derivation" (Cloud)
>
> - SAP HANA SQLScript Reference for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA SQLScript Reference (QRC 3/2026), "Referencing Variables", "SQL in Scalar Expressions", "Modifying the Content of Table Variables", "UNNEST Function", "Emptiness Check for Tables and Table Variables", "Get Number of Records for Tables and Table Variables", "Set an Element of an Array", "Return an Element of an Array", "TRIM_ARRAY Function", "CARDINALITY Function", "Array Parameters for Procedures and Functions", "Open Cursor", "Close Cursor", "Fetch Query Results of a Cursor", "Attributes of a Cursor", "Looping Over Result Sets", "Updatable Cursor", "Anonymous Block"
> - SAP HANA SQL Reference Guide for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA Database SQL Reference Guide (QRC 3/2026), "TO_BOOLEAN Function (Data Type Conversion)"
> - SAP HANA SQL Reference Guide for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA Database SQL Reference Guide (QRC 3/2026), the function topics ("<NAME> Function (<category>)") § Syntax, § Syntax Elements; "Supported Error Codes" of the SQLScript References (`ERR_SQL_FEW_ARGUMENT` 292, `ERR_SQL_INV_ARGUMENT` 293, `ERR_SQL_INV_NUM_ARG_FUNC` 316)
> - SAP HANA SQLScript Reference for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA SQLScript Reference (QRC 3/2026), "CALL", "CALL: Internal Procedure Call", "CALL with Named Parameters", "Default Values for Parameters", "DEFAULT EMPTY for Tabular Parameters", "Any Table Type Parameter", "Library Members"
> - SAP HANA SQLScript Reference for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA SQLScript Reference (QRC 3/2026), "CREATE PROCEDURE" § Syntax Elements, "CREATE FUNCTION" § Syntax Elements, "CREATE TYPE", "Table Variable Type Definition", "Row-Type Variable"
> - SAP HANA Core Data Services (CDS) Reference for SAP HANA Platform (2.0 SPS 08), "CDS Primitive Data Types", "CDS Primitive Data Types in XS Advanced", "SAP HANA to CDS Data-Type Mapping", "CDS Annotations", "CDS Entity Syntax Options", "CDS Entity Syntax Options in XS Advanced", "CDS Structured Type Definition", "CDS Associations"
> - SAP HANA SQLScript Reference for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA SQLScript Reference (QRC 3/2026), "SQL DML Statements on Table Variables", "Modifying the Content of Table Variables", "Supported Error Codes" (`ERR_SQL_INV_COLUMN` 260, `ERR_SQL_MANY_VALUES` 269, `ERR_SQL_FEW_VALUES` 270, `ERR_SQL_DPLC_COLUMN` 272); SAP HANA SQL Reference Guide for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA Database SQL Reference Guide (QRC 3/2026), "INSERT Statement (Data Manipulation)"
> - SAP HANA SQL Reference Guide for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA Database SQL Reference Guide (QRC 3/2026), "CALL Statement (Procedural)", "DO BEGIN...END Statement (Procedural)"; SAP HANA Client Interface Programming Reference (2.30), "Substitution Variables"
> - SAP HANA SQL Reference Guide for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA Database SQL Reference Guide (QRC 3/2026), "INSERT Statement (Data Manipulation)", "UPDATE Statement (Data Manipulation)", "UPSERT Statement (Data Manipulation)", "REPLACE Statement (Data Manipulation)", "MERGE INTO Statement (Data Manipulation)", "DELETE Statement (Data Manipulation)"; SAP HANA SQLScript Reference for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA SQLScript Reference (QRC 3/2026), "SQL DML Statements on Table Variables"
> - SAP HANA SQLScript Reference for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA SQLScript Reference (QRC 3/2026), "CREATE FUNCTION" § Syntax Elements, "Function Parameters", "Default Values for Parameters" (User-Defined Functions), "DEFAULT EMPTY for Tabular Parameters", "Library Members" § Syntax, "Supported Error Codes" (`ERR_SQL_INV_ARGUMENT` 293, `ERR_SQL_INV_NUM_ARG_FUNC` 316); SAP HANA SQL Reference Guide for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA Database SQL Reference Guide (QRC 3/2026), "SELECT Statement (Data Manipulation)" § `<from_clause>`
> - SAP HANA SQLScript Reference for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA SQLScript Reference (QRC 3/2026), "Define Cursor", "Open Cursor", "Close Cursor", "Fetch Query Results of a Cursor", "Attributes of a Cursor", "Looping Over Result Sets", "Cursor Holdability", "Supported Error Codes" (`ERR_SQLSCRIPT_CURSOR_SELECT_STMT` 1286, `ERR_SQLSCRIPT_NOT_CURSOR` 1296, `ERR_SQLSCRIPT_NUM_FETCH_VALUES` 1297, `ERR_SQLSCRIPT_CURSOR_ALREADY_OPEN` 1304, `ERR_SQLSCRIPT_CURSOR_NOT_OPENED` 1354)
>
> **Code:** `src/analyzer/sqlscript-writes.ts` (`HANA-LINT-401` – `406`), `src/analyzer/sqlscript-kinds.ts` (`HANA-LINT-407`), `src/analyzer/sqlscript-literals.ts` (`HANA-LINT-408`, `409`), `src/analyzer/sqlscript-calls.ts` (`HANA-LINT-410`), `src/analyzer/sqlscript-functions.ts` (`HANA-LINT-411`), `src/analyzer/sqlscript-inserts.ts` and, for tables, `src/analyzer/table-inserts.ts` (`HANA-LINT-412`; the second is called by `sql-column-names.ts` and also has the values of `UPDATE` and `MERGE INTO`), `src/analyzer/sqlscript-type-names.ts` (`HANA-LINT-413`), `src/analyzer/sqlscript-results.ts` (`HANA-LINT-414`), `src/analyzer/sql-column-names.ts` (`HANA-LINT-415`), `src/analyzer/sqlscript-function-calls.ts` (`HANA-LINT-416`), `src/analyzer/type-sizes.ts` (`HANA-LINT-417`), `src/analyzer/duplicate-names.ts` (`HANA-LINT-418`), `src/analyzer/sql-grouping.ts` (`HANA-LINT-419` and the aggregate functions of `HANA-LINT-420`, called by `sql-column-names.ts`, which has the rest of `HANA-LINT-420`), `src/analyzer/ambiguous-columns.ts` (`HANA-LINT-421`, called by `sql-column-names.ts`), `src/analyzer/foreign-keys.ts` (`HANA-LINT-422`), `src/analyzer/table-limits.ts` (`HANA-LINT-423`), `src/analyzer/name-length.ts` (`HANA-LINT-424`), `src/analyzer/null-writes.ts` (`HANA-LINT-427`, called by `table-inserts.ts` and `sql-column-names.ts`), `src/analyzer/typed-literals.ts` (`HANA-LINT-428`), `src/analyzer/type-comparisons.ts` (`HANA-LINT-429`; the operands of a condition from `condition-operands.ts`, which `HANA-LINT-011` uses, too), `src/analyzer/type-calculations.ts` (`HANA-LINT-430`; both read their values with `src/analyzer/typed-operands.ts`), `src/analyzer/datetime-strings.ts` (the date strings of SQLScript, §10.2), on the symbol resolver `src/analyzer/sqlscript-symbols.ts` (`sql-intellisense.md` §8). The called procedure of a `CALL` (§11.2), for `HANA-LINT-401` – `403`, `407`, `410`, `HANA-LINT-004`, `007` and `008`, and the called function of `HANA-LINT-416` (§17.2): `src/analyzer/sqlscript-callees.ts`, on the workspace schema index (`workspace-index.md`). Cursors: `src/analyzer/sqlscript-cursors.ts` (`HANA-LINT-425`, `426`). Type model and expression typer: `src/analyzer/sqlscript-types.ts` (§6 – §8) and `src/analyzer/expression-types.ts` (the types that 2.0 SPS 08 gives to literals, calculations and choices, §6.3, §8.3, §8.5), on the catalog `docs/specs/catalogs/type-conversions.json` (generated `src/analyzer/type-catalog.ts`, `npm run build:reference-catalogs`); the types of other files from the workspace schema index: `src/analyzer/sqlscript-index-types.ts` (§6.4); the columns of table variables: `src/analyzer/table-variable-columns.ts` (§6.5).

The rules of this file check that a SQLScript value or variable is used as its declaration allows, that every variable a routine assigns or reads is declared once, and that every condition it signals or handles is declared. §6 – §8 define the types that the type checks compare: they report nothing by themselves. §9 checks the kind of a value (scalar, table, array, cursor) against its position, §10 a literal against the type of its target, §11 the arguments of a `CALL` against the parameters of the called procedure, §12 the arguments of a built-in function against its signatures and parameter types, §13 the values that an insert, an update or a merge writes against the columns they go into, §14 a table type name that the workspace schema index does not hold against the names it does, §15 the columns of a returned query against the declared table, §16 the column names of a query, and those of a statement that changes a table, against the tables they read, §17 the arguments of a user-defined function against its parameters, §18 the size of a declared type against the limits of the type. §19 checks that a statement does not give one name twice where names must differ, §20 that a query that groups reads no column that is neither grouped nor aggregated, §21 that a query has a shape that SAP HANA accepts, §22 that a column without a qualifier belongs to one table of the query, §23 that a foreign key fits a key of the table it references, §24 that a table or an index keeps to the limits of its definition, §25 that a name is not too long, §26 that a cursor is declared for a query, and that a cursor statement names a cursor and fetches into the right number of variables, §27 that a cursor is open where it is fetched and closed where it is opened, §28 that a statement writes no `NULL` to a column that takes none, §29 that an expression of SQLScript has no typed literal, §30 that a comparison is between types that SAP HANA compares, §31 that a calculation has numbers, and that the values of a `CASE` or `COALESCE` go together.

## 1. Principles

1. **Unknown is silent.** A rule reports only when everything it compares is known: a declaration, a parameter mode, the signature of a procedure of the same file or of the workspace schema index (§11.2), a type that the index or a statement of the text gives (§6.4). Dynamic SQL is unknown offline; a routine, table type, table or column of another file is unknown without the index, and when the index cannot settle it. `HANA-LINT-413` alone reports a name the index does not hold, and only when the index holds a name close to it (§14).
2. **Errors are certain.** A finding is an `error` only when SAP HANA rejects the code. Code that SAP HANA accepts but that looks unintended is at most a `Hint`, and off by default (rule-suppression.md §2). A finding that rests on what the workspace lacks is a `warning`: the database may hold the object (`HANA-LINT-413`). So is one that only some statements or releases reject (`HANA-LINT-418` on a name for two tables, §19.1; `HANA-LINT-424` on aliases and bytes, §25.1; `HANA-LINT-426` on a second `OPEN`, §27.1), and one that an object of the database may prevent (`HANA-LINT-427`, §28.1). `HANA-LINT-420` is a `warning` where a table that is not known could make the name valid (§21.2).
3. **Category and switch.** Every rule is category `lint` and runs with `hanasql.analyze.syntax`: the errors are ones SAP HANA reports when it creates the routine or, for some, when it runs (`HANA-LINT-428`). `hanasql.analyze.rules` re-grades or turns off a single rule, and turns on a rule that is off by default; `hanasql-analyze-disable[-next-line|-file] HANA-LINT-40x` comments suppress it locally (rule-suppression.md).
4. **Rule IDs.** Every rule of this file takes the next free ID of `HANA-LINT-401` – `HANA-LINT-499`, type checks on §6 – §8 included.
5. **Targets.** SQL and SQLScript files: `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbscalarfunction`, `.hdblibrary` (member routines), `.hdbtrigger`. Every routine the resolver reads: `CREATE PROCEDURE | FUNCTION | TRIGGER`, headerless HDI routines, library members and `DO` blocks (`sql-intellisense.md` §8.1), and the block of an `SQL FUNCTION` in any query (item 6). `HANA-LINT-410` also reads the top-level `CALL` statements of `.sql` scripts (§11.5). `HANA-LINT-415` also reads the queries and the statements that change a table outside of routines, and the queries of `.hdbview` files (§16.2). `HANA-LINT-416` reads the calls of user-defined functions in the same places (§17.2). `HANA-LINT-417` also reads table definitions, in scripts and in `.hdbtable`, `.hdbstructure`, `.hdbtabletype`, `.hdbdropcreatetable` and `.hdbmigrationtable` files (§18.2). `HANA-LINT-418` reads the same files, every query, and `.hdbview` and `.hdbprojectionview` files (§19.2). `HANA-LINT-419` and `HANA-LINT-420` read the queries that `HANA-LINT-415` reads (§20.2, §21.2). `HANA-LINT-422` reads the table definitions that `HANA-LINT-417` reads, and `.hdbconstraint` files (§23.2).
6. **SQL embedded functions.** The block of an `SQL FUNCTION` (`sql-intellisense.md` §8.2) is checked like the body of a function: in a routine, in a query outside routines, and in the block of another `SQL FUNCTION`. "Routine body" in this file includes it. Its parameters, its `RETURNS` and its declarations are those of a function; the value after the `=>` of a parameter belongs to the query around it. Three things come from the routine around the block: its `##IF` / `##ifdef` conditional compilation (§9.2), the aliases of its `USING` statements (§11.2), and that it is a member of a `LIBRARY` (§11.2, §17.2).

## 2. Rule Index

| Rule ID | Severity | Default | Platforms | QuickFix | Trigger |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `HANA-LINT-401` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A write to a `CONSTANT` variable. |
| `HANA-LINT-402` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A write to an `IN` table parameter declared with `SEARCH KEY` (a sorted table). |
| `HANA-LINT-403` | `Hint` | off | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A write to any other `IN` parameter. |
| `HANA-LINT-404` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A name declared twice in one block, declaration section or parameter list. |
| `HANA-LINT-405` | `Error`, `Warning` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Yes | A value that is no table, a call of a scalar function of the workspace schema index included, assigned to a name that no parameter or declaration in scope has, a read of such a name, and a `FOR` loop over a range whose variable is such a name (a `Warning` when SAP HANA Cloud is the only target platform). |
| `HANA-LINT-406` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Yes | A condition name in `SIGNAL`, `RESIGNAL` or a handler's condition list that no declaration in scope has. |
| `HANA-LINT-407` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A value of the wrong kind for its position: a table variable, array or cursor where a scalar is expected, a scalar where a table is expected, or an index on a value that takes none. |
| `HANA-LINT-408` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A literal default or assigned literal that the declared type cannot hold: no number, no valid date or time, outside the range, too long, or of a type that does not convert. Any other default or assigned value whose type does not convert. |
| `HANA-LINT-409` | `Hint` | off | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Yes | A literal that fits only through an implicit conversion: a quoted number for a numeric target, a number for a string target. |
| `HANA-LINT-410` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A `CALL` of a procedure of the same file or of the workspace schema index, a library member included, in a routine body or at the top level of a script (§11.5), whose arguments do not fit its parameters: too many or too few, a named argument the procedure does not have or that is given twice, a value that is no variable for an `OUT` or `INOUT` parameter, a table for a scalar parameter or the reverse, a scalar type that does not convert. |
| `HANA-LINT-411` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A call of a built-in function with a number of arguments that no signature takes, or with an argument whose type converts to none of the types its parameter accepts. |
| `HANA-LINT-412` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | An insert into a table variable or a table, the one of `MERGE INTO` included, that does not fit its columns: more or fewer values than columns, a query that returns another number of columns (tables), a column list that names one twice or, for a table variable, one it does not have, a value whose type does not convert to its column's. A value of `SET` whose type does not convert to its column's. A column that one `SET` clause sets twice. |
| `HANA-LINT-413` | `Warning` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Yes | A table type name of a parameter, variable or `RETURNS`, or the name after `TABLE LIKE` / `ROW LIKE`, that names no object of the workspace schema index, close to the name of a table type (or table or view) the index holds. |
| `HANA-LINT-414` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Yes | A query or table variable that a table function returns, or that is assigned to an `OUT` table parameter, whose columns do not have the declared names: another name or letter case, an expression without an alias, more or fewer columns. Also the declared names in another order. |
| `HANA-LINT-415` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Yes | A column name in the select list, the `WHERE` clause or an `ON` condition of a query, or a column that `INSERT`, `UPDATE`, `UPSERT`, `REPLACE`, `MERGE` or `DELETE` names in the table it changes (§16.2), that none of the tables it may read has, when the columns of all of them are known. |
| `HANA-LINT-416` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A call of a user-defined function of the same file or of the workspace schema index, a table function in a `FROM` clause or a scalar function in an expression, in a routine, view or script (§17.2), whose arguments do not fit its parameters: too many or too few, a named argument the function does not have or that is given twice, a table for a scalar parameter or the reverse, a scalar type that does not convert. |
| `HANA-LINT-417` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A data type with a length, precision or scale outside the limits of the type: in a column definition, a table type, the declaration of a routine or a `CAST`. |
| `HANA-LINT-418` | `Error`, `Warning` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A name that one statement gives twice: an alias of a `FROM` clause, a column of a table, table type or view, a constraint of a table, an association. A name that two tables of a `FROM` clause share is a `Warning` while no column carries it. |
| `HANA-LINT-419` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Yes | A column in the select list, `HAVING` or `ORDER BY` of a query with `GROUP BY` or an aggregate function that is neither grouped nor inside an aggregate function. |
| `HANA-LINT-420` | `Error`, `Warning` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Yes | A query that SAP HANA rejects by its shape: a qualifier that names no table of the query (a `Warning` when a table is not known), an aggregate function in `WHERE`, `ON`, `GROUP BY` or a value of `UPDATE ... SET` or inside another one, `ORDER BY <n>` past the select list, queries of a `UNION` or a view column list with different numbers of columns. |
| `HANA-LINT-421` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Yes | A column without a qualifier that several tables of the query have, in the select list, `ON`, `WHERE`, `GROUP BY`, `HAVING` or `ORDER BY` of a query, or in the `ON` condition of `MERGE INTO`. |
| `HANA-LINT-422` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Yes | A foreign key whose columns do not match the referenced ones in number, whose referenced columns are no primary key or unique key of the referenced table, or that names none for a table without a primary key. |
| `HANA-LINT-423` | `Error`, `Warning` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A second primary key of a table (a `Warning` when a later statement of a script adds it), a `UNIQUE` constraint on a temporary table that takes none, more than 16 columns in an index, a `UNIQUE` constraint or the primary key of a row table, more than 1,000 in those of any other table (§24.2: 16 in SAP HANA Cloud for an index and a `UNIQUE` constraint). |
| `HANA-LINT-424` | `Error`, `Warning` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A name with more than 127 characters, or an alias with more than 128. An alias, a variable, and a name with more than 127 bytes, but not more characters, are a `Warning`; the bytes count unless SAP HANA Cloud is the only target platform. |
| `HANA-LINT-425` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Yes | `OPEN`, `FETCH`, `CLOSE` or a `FOR` loop over a name that is no cursor or is not declared, a `FETCH` into another number of variables than the cursor's query has columns, and a `DECLARE CURSOR` for another statement than a query or for a name alone. |
| `HANA-LINT-426` | `Error`, `Warning` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | `FETCH` from a cursor that is open on no path to it. `OPEN` of one that is open on every path is a `Warning`. |
| `HANA-LINT-427` | `Warning` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | The literal `NULL` as the value of a `NOT NULL` column or a column of the primary key, in the `VALUES` of `INSERT`, `UPSERT` and `REPLACE` or in `UPDATE ... SET`. |

| `HANA-LINT-428` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` | Yes | A typed literal (`DATE'...'`, `TIME'...'`, `TIMESTAMP'...'`) in an expression of SQLScript. |
| `HANA-LINT-429` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` | No | A comparison of two values whose types SAP HANA does not compare, or of a LOB column of a SQL statement. |
| `HANA-LINT-430` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` | No | A calculation with a date, a time, a `BOOLEAN` or another value that is no number, and a `CASE`, `COALESCE`, `IFNULL`, `MAP`, `GREATEST` or `LEAST` with values of types that do not go together. |

## 3. Writes

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Scalar Variables", "Table Variable Type Definition", "Index-Based Cell Access to Table Variables"

`HANA-LINT-401` – `403` read the occurrences of the symbol resolver (`sql-intellisense.md` §8.3). An occurrence is a write when the table below says so; the declaration itself (row 1) never is.

| Write | Example | Occurrence (§8.3) | Reported |
| :--- | :--- | :--- | :--- |
| Assignment with `=` or `:=`, also to an array element, a row field or a table cell | `lv = 1;` `la[2] = 1;` `lr.c = 1;` `lt.c[2] = 1;` | row 4 | yes |
| Multiple assignment from a function | `(lv_a, lv_b) = f(:x);` | row 4 | yes |
| `INTO` target of `SELECT`, `FETCH` and `EXEC` / `EXECUTE IMMEDIATE` | `SELECT c INTO lv FROM t;` | row 5 | yes |
| Table variable operation | `:lt.INSERT((1, 'a'));` `:lt.DELETE(2);` `UPDATE :lt SET ...;` `DELETE FROM :lt;` `INSERT INTO :lt VALUES (...);` | row 3 | yes |
| Whole-name argument of `CALL` bound to an `OUT` or `INOUT` parameter of a known procedure (§11.2), by position or by `<param> =>` | `CALL p_load(:x, lv);` | row 7 | yes |
| Whole-name argument of `CALL` bound to an `IN` parameter, or of a call whose procedure is not known (§11.2) | `CALL p_other(lv);` | row 7 | no: not a write, or unknown |
| Argument of `EXEC ... USING` | `EXEC 'SELECT ...' USING lv;` | row 7 | no: `USING` passes a value |
| `FOR` loop variable with the name of a visible symbol | `FOR lv IN 1 .. 3 DO` | row 4, `FOR` | no: the loop writes the visible symbol (§8.2), but these rules do not check loops. SAP HANA rejects one whose variable is a `CONSTANT` (error 1288) |

Each finding spans the written name (without `:`). A symbol written several times gets one finding per write.

## 4. Rules

### `HANA-LINT-401` — Write to a Constant

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Scalar Variables" § Syntax, "Table Variable Type Definition" § Signature; SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics

- **Facts:** `DECLARE <name> [, <name>]... CONSTANT <type> <default>` declares a scalar, row, array or table variable whose value is the default. A `CONSTANT` table variable is read-only: it cannot be assigned again, and its declaration needs a default.
- **Trigger:** a write (§3) to a symbol declared with `CONSTANT`: a `DECLARE` in the body, a declaration in the routine header, or a `VARIABLE <name> CONSTANT` of the library that the routine is a member of.
- **Severity:** `error`.
- **Message:** `Cannot write to constant '<name>': a CONSTANT keeps the value of its declaration.`
- **Not reported:** a write to an inner variable of the same name that hides the constant (scopes: `sql-intellisense.md` §8.2); a read of the constant.
- **Out of scope:** a write from outside the library (`<library>:<name> = 1;`), which is no occurrence (`sql-intellisense.md` §8.7).

```sql
DO BEGIN
  DECLARE lc_rate CONSTANT DECIMAL(5, 2) = 0.19;
  DECLARE lc_codes CONSTANT TABLE (code NVARCHAR(3)) = SELECT 'A01' AS code FROM dummy;
  lc_rate = 0.2;                              -- HANA-LINT-401
  SELECT MAX(rate) INTO lc_rate FROM rates;   -- HANA-LINT-401
  :lc_codes.INSERT(('B02'));                  -- HANA-LINT-401
  BEGIN
    DECLARE lc_rate DECIMAL(5, 2);
    lc_rate = 0.2;                            -- no finding: the inner variable
  END;
END;
```

### `HANA-LINT-402` — Write to an Input Sorted Table

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Sorted Table Variables" § Procedure or Function Parameters; SAP HANA Cloud, SAP HANA SQLScript Reference, "Sorted Table Variables"

- **Facts:** a table parameter takes a search key with `IN <param> TABLE (<columns>) SEARCH KEY (<columns>)` or `IN <param> <table_type> SEARCH KEY (<columns>)`, which makes it a sorted table variable. An input sorted table variable cannot be modified in the procedure or function.
- **Trigger:** a write (§3) to an `IN` parameter whose declared type contains `SEARCH KEY`.
- **Severity:** `error`.
- **Message:** `Cannot modify '<name>': an IN parameter with a SEARCH KEY is a sorted table and is read-only in the routine.`
- **Out of scope:** a table type declared with a search key in its `CREATE TYPE` statement: the parameter's type is a name, and the type's definition is not read.

```sql
CREATE PROCEDURE p_rank (IN it_orders TABLE (id INT, amount DECIMAL(15, 2)) SEARCH KEY (id), OUT ev_count INT)
AS BEGIN
  :it_orders.DELETE(1);                       -- HANA-LINT-402
  ev_count = RECORD_COUNT(:it_orders);
END;
```

### `HANA-LINT-403` — Write to an Input Parameter

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Procedure Parameters", "Index-Based Cell Access to Table Variables", "SQLScript Pragmas" § Semantics; SAP HANA Performance Guide for Developers, "Searching for Key-Value Pairs in Table Variables"

- **Facts:** the reference's examples write to `IN` parameters of procedures and `DO` blocks: a scalar assignment, a table cell assignment, and `INSERT` / `DELETE` on an `IN` table parameter. SAP HANA accepts these writes; they change the routine's own copy. Only `OUT` and `INOUT` parameters return a value to the caller, and `INOUT` takes scalar values only.
- **Trigger:** a write (§3) to an `IN` parameter (also one declared without a mode) without `SEARCH KEY` (that one is `HANA-LINT-402`).
- **Severity:** `hint`. **Default:** off: the write is valid, and overwriting an input (`iv_date = COALESCE(:iv_date, CURRENT_DATE);`) is a common way to fill in a default. `"hanasql.analyze.rules": { "HANA-LINT-403": "hint" }` (or any severity) turns it on.
- **Message:** `'<name>' is an IN parameter: this write changes only the routine's copy, and the caller does not see it. Use a local variable, or an OUT parameter to return a value.`
- **Not reported:** `OUT` and `INOUT` parameters; the names of a scalar function's `RETURNS` list.

```sql
CREATE PROCEDURE p_total (IN iv_rate DECIMAL(5, 2), OUT ev_total DECIMAL(15, 2))
AS BEGIN
  iv_rate = 0.19;                             -- HANA-LINT-403, when turned on
  SELECT SUM(amount) * :iv_rate INTO ev_total FROM orders;
END;
```

## 5. Declarations

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Variable Scope Nesting", "Scalar Variables", "Table Variables", "Supported Error Codes" (`ERR_SQLSCRIPT_DUP_PARAMETERS` 1284, `ERR_SQLSCRIPT_DUP_DECL` 1285, `ERR_SQLSCRIPT_ID_NOT_DECLARED` 1287, `ERR_SQLSCRIPT_DUPLICATE_VARIABLE_NAME` 2821); SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics

`HANA-LINT-404` – `406` read the symbols and scopes of the resolver (`sql-intellisense.md` §8.2): a `BEGIN ... END` block, each branch of an `IF`, and the body of `LOOP`, `WHILE` and `FOR` open a scope; a `FOR` loop variable has a scope of its own around the body's.

### `HANA-LINT-404` — Duplicate Declaration

- **Facts:** a local variable is visible in the block that declares it and in the blocks nested in it, where an inner declaration of the same name hides it. SAP HANA rejects a parameter list that names a parameter twice (`ERR_SQLSCRIPT_DUP_PARAMETERS`), a declaration section that declares a name twice (`ERR_SQLSCRIPT_DUP_DECL`), and a block that declares a variable twice (`ERR_SQLSCRIPT_DUPLICATE_VARIABLE_NAME`).
- **Trigger:** a second declaration of a name in the same scope, by a declaration of the same group: two `DECLARE` variables of one block (also two names of one `DECLARE x, x INT`), two declarations between `AS` and `BEGIN`, two parameters of a routine, `DO` block or `SQL FUNCTION`, or two names of a scalar function's `RETURNS` list.
- **Severity:** `error`, on the later declaration's name, once per later declaration.
- **Message:** `Duplicate declaration of 'x': this block already declares it.` (a `DECLARE` variable), `Duplicate declaration of 'x': the declaration section already declares it.` (between `AS` and `BEGIN`), `Duplicate parameter 'a': the parameter list already has it.`, `Duplicate return value 'r': the RETURNS list already has it.`
- **Not reported:**
  - a declaration in a nested block, `IF` branch or loop body that hides an outer one, and a `DECLARE` in a `FOR` body with the loop variable's name;
  - the same name in two branches of one `IF`;
  - a name declared once by each of two groups: a `DECLARE` of the outermost block with a parameter's name or with the name of a declaration between `AS` and `BEGIN`, or a `RETURNS` name that is also a parameter's. The resolver puts them in one scope (`sql-intellisense.md` §8.2). See *On 2.0 SPS 08*;
  - cursors and conditions: a `DECLARE CURSOR` or `DECLARE ... CONDITION` with a name the block already has;
  - an implicit table variable assigned again (`lt = SELECT ...;` twice).
- **On 2.0 SPS 08**, when the routine is created. The guides give the codes and no statement for the pairs of two groups:

  | Two declarations of one name | Answer | Reported |
  | :--- | :--- | :--- |
  | two parameters; two names of `RETURNS` | 1284 | yes |
  | a `RETURNS` name and a parameter | 1284 | no |
  | two `DECLARE` variables of one block | 1285, not the documented 2821 | yes |
  | a `DECLARE` of the outermost block and a declaration between `AS` and `BEGIN` | 1285 | no |
  | a variable and a cursor or a condition of one block; two cursors; two conditions | 1285 | no |
  | a parameter or a `RETURNS` name, and a `DECLARE` of the outermost block | accepted: the declaration hides the parameter | no |
  | a parameter and a declaration between `AS` and `BEGIN` | accepted | no |

```sql
CREATE PROCEDURE p_dup (IN iv_id INT, IN iv_id INT)  -- HANA-LINT-404 on the second iv_id
AS BEGIN
  DECLARE lv_total INT;
  DECLARE lv_total DECIMAL(15, 2);           -- HANA-LINT-404
  BEGIN
    DECLARE lv_total INT;                    -- no finding: hides the outer variable
  END;
END;
```

### `HANA-LINT-405` — Undeclared Variable

- **Facts:** a scalar, array or row variable needs a `DECLARE` (or a parameter, a named return value of a scalar function, quoted or not, a declaration between `AS` and `BEGIN`, the row variable of a cursor loop `FOR <r> AS <cursor>`) before a routine assigns it; SAP HANA rejects an identifier that is not declared (`ERR_SQLSCRIPT_ID_NOT_DECLARED`). A table variable needs no declaration: its first assignment from a table declares it.
- **Trigger (assignment):** `<name> = <value>;` or `<name> := <value>;`, also to an array element (`<name>[<i>] = ...`), where no symbol of that name is visible (`sql-intellisense.md` §8.2: parameters, declarations of the enclosing blocks, loop variables, implicit table variables declared before), and the value cannot be a table: anything but
  - a query, a table expression (`CE_*`, `APPLY_FILTER`, `UNNEST`, `MAP_MERGE`) or a table function of the catalog (`builtin-functions.json` kind `table-function` or a `TABLE` return type, generated as `TABLE_FUNCTIONS`);
  - a single name, with or without `:` (`lt2 = :lt1;`, which may copy a table variable), and a qualified name alone (`s.x`);
  - a call alone of a user-defined function, of a library member (`lib:f(...)`, `SQLSCRIPT_STRING:SPLIT_TO_TABLE(...)`) or of a qualified name (`s.f(...)`), whose result may be a table; except a call of a function of another file that the workspace schema index resolves to a scalar function with one return value of a built-in scalar or array type (§6.4, §8.4): `"app::f_rate"(:x)`, `s.f_rate(:x)`, also through a synonym.

  A literal, an expression with an operator (also around a call: `f(:x) + 1`), `CASE`, `CAST`, an array element, and a call of a built-in function that is no table function give a scalar, array or row value.
- **Trigger (read):** a name that no symbol of the routine has at this place, read as
  - `:<name>`, in an expression, a query or an argument, also with an index or a field, and as the table variable that a statement changes (`INSERT INTO :<name>`, `:<name>.DELETE(...)`);
  - a bare `<name>` outside SQL, as a whole operand of a condition or expression (`IF n > 3`, `lv_x = n + 1`). Every parenthesis around it groups, is an `IN` list, or belongs to a built-in scalar function that takes no keyword at its place (`ROUND_HALF_UP`). The name is no reserved word, type or function, and stands alone between operators, commas, brackets and words such as `AND`. A bare name inside SQL may be a column (`HANA-LINT-008`).

  Every read of the name is reported, unless the list below names it.
- **Trigger (range loop):** `<name>` of `FOR <name> IN [REVERSE] <a> .. <b> DO`, where no symbol of that name is visible before the loop. The loop does not declare its variable, and neither does a declaration in its body, in a block that has ended or in a later block:

  | Loop | Platform (SAP HANA 2.0 SPS 08, 2.00.089.06) | Finding |
  | :--- | :--- | :--- |
  | `FOR i IN 1..3 DO`, `FOR i IN REVERSE 1..3 DO`, `i` not declared | error 1287 | yes |
  | the same, `i` declared in the body of the loop | error 1287 | yes |
  | `i` declared before, in the same block, a block around it or the declaration section | accepted | no |
  | `i` is a parameter or a named return value | accepted | no |
  | `FOR r AS c DO` over a cursor, `r` not declared | accepted | no |
  | `i` is a library variable, an array, a table variable or a cursor | rejected with another error (7, 1291) | no |

  SAP HANA Cloud is not confirmed on a system. The syntax and the example of its reference, which declares the variable, are the same as those of the Platform.
- **Severity:** `error`, on the name. The variable of a range loop is a `warning` when `[CLOUD]` is the only target platform.
- **Messages:** `'zz' is not declared: declare it with DECLARE before assigning a value to it.`, `'zz' is not declared: declare it, or add a parameter, before using it.` and `'i' is not declared: a FOR loop over a range does not declare its variable. Declare it with DECLARE before the loop.`
- **QuickFix (range loop):** `Add 'DECLARE i INTEGER;'` (preferred), with the name as written. The declaration goes into the innermost `BEGIN ... END` around the loop: after its last declaration, before its handlers (`HANA-SYN-028`), or as its first statement when it has none. It gets a line of its own, with the indentation of the line of the last declaration or of the first statement, unless code follows the `;` or `BEGIN` on the same line. There is no QuickFix when that block declares the name later, or when a declaration before the loop has no `;`. An assignment or a read has none: only the author knows the type.
- **Reads that are not reported:**
  - a name that the routine writes without a declaration (an assignment, an `INTO` list, a multiple assignment, a whole argument of a `CALL`): the write is the finding, or the name is a table variable. An argument written `:<name>` counts too: `CALL p(:lt_in, :lt_out)` binds the output table `lt_out`, and so do the arguments of the reducer of a `MAP_REDUCE` statement (`sql-intellisense.md` §8.3), but not its input table and the arguments of its mapper. The same holds for a table variable that a later statement declares;
  - a loop variable after its loop;
  - a bare name alone on the right side of an assignment, unless the target is declared with a built-in scalar type, and a bare name after `RETURN` or as an argument of a user-defined function or a `CALL`: it may name a table;
  - a name that a statement after a missing `;` declares or writes, since that statement is read as part of the one before it: a `DECLARE`, a `FOR` loop, an `INTO` list, a procedure call, or `<name> =` on a new line. The missing `;` is the finding (`syntax-rules.md` `HANA-SYN-025`);
  - a `:` that starts no variable: in a library member (`lib:f(...)`), in the braces of a JSON object;
  - in the block of an `SQL FUNCTION`, a name that only the text around the block declares; in one outside of routines, every name, which may be a parameter of the view;
  - every read of a routine with conditional compilation (`##IF`, `##ifdef`), or whose header has a syntax error, or whose body does not end.
- **Range loops that are not reported:** those of the routines in the last item, and one whose variable a `DECLARE` after a missing `;` declares. A read or an assignment of the variable in the loop is not reported either: the loop is the finding.
- **Assignments that are not reported:**
  - a table variable declared by its assignment (above), and a name that a `CALL` output binds first (`CALL p(lt_out)`);
  - a call alone of a user-defined function that the index does not settle (§6.4): a table function, a function with several return values, a function of the analyzed file (§8.4), a library member, a reference with no match or several, and every call without the index. A function's return type that changes in another file re-analyzes the callers (`workspace-index.md` §4.4);
  - a target with a field (`lr.c = 1;`, `lt.c[2] = 1;`): the name before the `.` may be a schema (`app.lib:v = 1;`);
  - a library variable in a member routine of its library (`sql-intellisense.md` §8.2);
  - a target in an `INTO` list, and a multiple assignment `(a, b) = f(...)`;
  - in the block of an `SQL FUNCTION`, a name that only the text around the block declares: a variable of the routine, a variable of its library, or a name of an outer `SQL FUNCTION`. The assignment does not write that variable (`sql-intellisense.md` §8.2), so no other rule reads it as a write. A name that is declared nowhere is reported.
- **`SQL FUNCTION` on 2.0 SPS 08:** the guides do not say what its block sees. It sees none of the names around it: a scalar, a parameter, a library variable and a name of an outer `SQL FUNCTION` are 1287, read or assigned, and a table variable is 1337. A value has to come in as an argument (`(IN w INTEGER => :v)`). The rule does not report these names.

```sql
CREATE PROCEDURE p_undeclared (OUT ev_total INT)
AS BEGIN
  DECLARE lv_n INT;
  DECLARE i INT;
  lt_rows = SELECT amount FROM orders;       -- no finding: declares a table variable
  lv_count = RECORD_COUNT(:lt_rows);         -- HANA-LINT-405
  lv_rate = "app::f_rate"(:lv_n);            -- HANA-LINT-405 when the index holds the scalar function "app::f_rate" of another file
  lv_more = f_other(:lv_n) + 1;              -- HANA-LINT-405: an operator gives a scalar
  lt_more = f_other(:lv_n);                  -- no finding: the function is not known, and may return a table
  BEGIN
    DECLARE lv_inner INT = 1;
  END;
  lv_inner = 2;                              -- HANA-LINT-405: declared in a block that has ended
  FOR i IN 1 .. 3 DO
    lv_n = :i;                               -- no finding: both are declared
  END FOR;
  FOR j IN 1 .. 3 DO                         -- HANA-LINT-405, QuickFix: Add 'DECLARE j INTEGER;'
    lv_n = :j;                               -- no finding: the loop has it
  END FOR;
  IF :lv_limit > 3 THEN                      -- HANA-LINT-405: read, and declared nowhere
    ev_total = lv_n + lv_step;               -- HANA-LINT-405 on lv_step
  END IF;
  SELECT COUNT(*) INTO lv_n FROM orders WHERE amount > lv_min;  -- no finding: lv_min may be a column
  ev_total = :lv_n;
END;
```

### `HANA-LINT-406` — Undeclared Condition

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "DECLARE CONDITION", "SIGNAL and RESIGNAL" § Syntax, "DECLARE EXIT HANDLER" § Syntax, "DECLARE CONTINUE HANDLER" § Syntax; SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics

- **Facts:** `DECLARE <name> CONDITION [FOR SQL_ERROR_CODE <n>]` declares a condition. A handler's condition list (`DECLARE EXIT | CONTINUE HANDLER FOR <value> [, <value>]...`) takes `SQLEXCEPTION`, `SQL_ERROR_CODE <n>` or a condition name; `SIGNAL` takes a user-defined condition or `SQL_ERROR_CODE <n>`, and `RESIGNAL` the same or nothing. A condition name must be declared before it is used, like any other identifier (`ERR_SQLSCRIPT_ID_NOT_DECLARED`); a condition is visible in its block and the blocks nested in it.
- **Trigger:** the condition name of `SIGNAL <name>`, `RESIGNAL <name>`, or a handler's condition list, where no symbol of that name is visible at the name (`sql-intellisense.md` §8.2: declarations of the enclosing blocks and of the declaration section, made before the name).
- **Severity:** `error`, on the name, once per name.
- **Message:** `Condition 'no_dat' is not declared: declare it with DECLARE no_dat CONDITION before signaling or handling it.`
- **QuickFix:** `Replace 'no_dat' with 'no_data'` (preferred), when one condition visible at the name is a likely typo of it: a name of four or more characters with the same first letter, at most one edit away (names of up to five characters) or two (longer names), and no other visible condition as close. The replacement is the condition's name as its declaration spells it.
- **Not reported:**
  - `SQLEXCEPTION`, `SQLWARNING`, `SQL_ERROR_CODE <n>`, and `RESIGNAL` without a name;
  - a word after `SIGNAL` or `RESIGNAL` that neither ends the statement nor comes before `SET`, and names no condition: it starts the next statement after a missing `;` (`RESIGNAL` / `CALL p();`, `HANA-SYN-025`);
  - a name that a variable, parameter or cursor in scope has: the resolver finds that symbol. The guides do not say how SAP HANA reads it there; 2.0 SPS 08 rejects it with 1293, in `SIGNAL`, `RESIGNAL` and a handler alike, and `SIGNAL :<name>` with 257;
  - in the block of an `SQL FUNCTION`, a condition that only the text around the block declares, as for `HANA-LINT-405`. It is no candidate of the QuickFix either;
  - a statement outside a routine body, where no scope is known;
  - a routine with `##IF` / `##ifdef` conditional compilation: the resolver reads the sections one after the other, so a section that closes a block of its own shifts the scopes it sees.

```sql
CREATE PROCEDURE p_signal (IN iv_qty INT)
AS BEGIN
  DECLARE no_data CONDITION FOR SQL_ERROR_CODE 10001;
  DECLARE EXIT HANDLER FOR no_data, SQLEXCEPTION RESIGNAL;  -- no finding
  DECLARE EXIT HANDLER FOR bad_qty RESIGNAL;                -- HANA-LINT-406
  BEGIN
    DECLARE too_large CONDITION;
    IF :iv_qty > 100 THEN
      SIGNAL too_large;                                     -- no finding
    END IF;
  END;
  IF :iv_qty IS NULL THEN
    SIGNAL no_dat;                                          -- HANA-LINT-406, QuickFix: Replace 'no_dat' with 'no_data'
  END IF;
  SIGNAL too_large;                                         -- HANA-LINT-406: declared in a block that has ended
END;
```

## 6. Type Model

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Data Types", "Numeric Data Types", "Character String Data Types", "Binary Data Types", "Datetime Data Types", "Boolean Data Type", "Large Object (LOB) Data Types", "Multi-valued Data Types", "Spatial Data Types"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics, "Vector Data Types", "JSON as a SQL Data Type"; SAP HANA SQLScript Reference for SAP HANA Platform, "Scalar Data Types", "Row-Type Variable", "Table Variable Type Definition", "Declare a Variable of Type ARRAY"; SAP HANA Cloud, SAP HANA SQLScript Reference, "Auto Type Derivation"

### 6.1 Kinds

Every value has one type of the kinds below (`SqlType` in `src/analyzer/sqlscript-types.ts`).

| Kind | Holds | Example declaration |
| :--- | :--- | :--- |
| `scalar` | a family; the catalog type name, when known; length (character and binary strings), precision and scale (fixed-point `DECIMAL` only), dimension (vectors); the literal, for a literal value (§6.3) | `INTEGER`, `NVARCHAR(20)`, `DECIMAL(15, 2)` |
| `table` | the columns of an inline definition or of an object of the index, when known; a list may be known in part (§6.4) | `TABLE (id INT, amount DECIMAL(15, 2))` |
| `row` | the columns of an inline definition, when known | `ROW (id INT, name NVARCHAR(40))` |
| `array` | the element type | `NVARCHAR(10) ARRAY` |
| `cursor` | nothing | `DECLARE CURSOR c FOR ...` |
| `null` | nothing: `NULL`, a value of every type | `NULL` |
| `unknown` | the type name, for a name that is no built-in type and that the index does not resolve to a table type (§6.4) | `my_order_type`, `app.order_type` |

**Families** of `scalar`, with their types (`types` of the catalog, §7):

<!-- wording: facts -->
| Family | Types | Platforms |
| :--- | :--- | :--- |
| `numeric` | `TINYINT`, `SMALLINT`, `INTEGER`, `BIGINT`, `DECIMAL`, `SMALLDECIMAL`, `REAL`, `DOUBLE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `character` | `NVARCHAR`, `CHAR`, `NCHAR` (legacy) | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `character` | `VARCHAR`, `ALPHANUM`, `SHORTTEXT` | `[XSC]` `[XSA]` `[HDI]`; in SAP HANA Cloud `VARCHAR` is a synonym of `NVARCHAR` |
| `binary` | `VARBINARY`; `BINARY` | all; `BINARY` `[CLOUD]` |
| `datetime` | `DATE`, `TIME`, `SECONDDATE`, `TIMESTAMP` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `boolean` | `BOOLEAN` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `lob` | `BLOB`, `NCLOB`; `CLOB`, `TEXT`, `BINTEXT` | all; `CLOB`, `TEXT`, `BINTEXT` `[XSC]` `[XSA]` `[HDI]` (in SAP HANA Cloud `CLOB` is a synonym of `NCLOB`) |
| `spatial` | `ST_GEOMETRY`, `ST_POINT` and the other `ST_` types of "Spatial Data Types" | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `vector` | `REAL_VECTOR`, `HALF_VECTOR` | `[CLOUD]` |
| `json` | `JSON` | `[CLOUD]` |

**Synonyms** read on every platform: `INT` is `INTEGER`, `DEC` is `DECIMAL`, `DAYDATE` is `DATE`, `LONGDATE` is `TIMESTAMP`, `FLOAT(<n>)` is `REAL` for `<n>` from 1 to 24 and `DOUBLE` for 25 to 53, and `FLOAT` without `<n>` is `DOUBLE`. The SAP HANA Cloud synonyms (`VARCHAR`, `CLOB`) are applied only where a platform is known: in conversion lookups (§7.3) and precedence (§7.4). A type keeps the name it was declared with otherwise, so a rule can still name it in a message.

`DECIMAL(<p>, <s>)` is a fixed-point number: `precision` is set, and `scale` is `<s>`, or 0 when only `<p>` is given. `DECIMAL` without arguments is a floating-point decimal: no precision is set. The two have different rows in the conversion tables (§7.2).

### 6.2 Declared Types

The typer reads the type text of a declaration (`SqlScriptSymbolDetail.type`, `sql-intellisense.md` §8.8) as follows; anything else, or text left over after the type, is `unknown`.

| Declaration text | Type |
| :--- | :--- |
| `<type> [( <n> [, <m>] )]`, a built-in type or synonym of §6.1 | `scalar`; for a spatial type the argument (an SRID) is ignored |
| `<type> [( <n> [, <m>] )] ARRAY` | `array` of that `scalar` |
| `TABLE ( <column> <type> {, ...} ) [SEARCH KEY ( ... )]` | `table` with the columns; a column's `NOT NULL` and `PRIMARY KEY` after its type are ignored, and a `PRIMARY KEY ( ... )` item is no column ("SQL DML Statements on Table Variables" § Constraints) |
| `ROW ( <column> <type> {, ...} )` | `row` with the columns |
| `TABLE LIKE ...`, `ROW LIKE ...`; `TABLE (...)`, the any table type of "Any Table Type Parameter" | `table` / `row`, columns not known; with the columns of a table or view of the index or a table of the text (§6.4), and for `TABLE LIKE :<name>` those of the table variable (§6.5) |
| `LIKE <table>.<column>` (the type of a column) | the column's type, for a table or view of the index or a table of the text (§6.4); else `unknown` |
| `<name>`, `<schema>.<name>` that is no built-in type, `SEARCH KEY (...)` allowed after it | the table type of the index or the text it names, a `table` with its columns (§6.4); else `unknown` with the type name |
| `AUTO` | the type of the default value (§8), without its literal. On 2.0 SPS 08 only the name of the type: a copy of a `DECIMAL(15, 2)` is the floating `DECIMAL`, and a string has no length |
| a trailing `NOT NULL` | ignored |

A symbol's type by its kind (`sql-intellisense.md` §8.1): a parameter, header declaration, `DECLARE` variable and cursor parameter take their declared type; a cursor is `cursor`; an implicit table variable is `table` with the columns of §6.5, and one that a `CALL` binds to an `OUT` table parameter of a known procedure (§11.2) takes that parameter's type, columns included; a transition row or table of a trigger is a `row` or `table` with the columns of the trigger's table or view (§6.4), as `ROW LIKE <table>` and `TABLE LIKE <table>` are; a library variable takes its declared type; a condition and a `FOR` loop variable are `unknown` (the guides give the loop variable no type).

### 6.3 Literals

A literal is a `scalar` whose `literal` records its form and value, so that a rule can check the value against a target type (range, length, a valid date).

<!-- wording: facts -->
| Written | Form | Type |
| :--- | :--- | :--- |
| `42`, `-42` | `integer` | `numeric`; the name by the table below |
| `4.2`, `.5` | `decimal` | the same |
| `4.2E1`, `1E-3` | `float` | the same |
| `0x2A` | `hex` | the same |
| `'abc'` | `string` | `VARCHAR(<characters>)` |
| `N'abc'` | `unicode` | `NVARCHAR(<characters>)` |
| `X'00FF'` | `binary` | `VARBINARY(<bytes>)` |
| `DATE'2024-01-31'`, `TIME'10:30:00'`, `TIMESTAMP'2024-01-31 10:30:00'` | `date`, `time`, `timestamp` | `DATE`, `TIME`, `TIMESTAMP` |
| `TRUE`, `FALSE`, `UNKNOWN` | `boolean` | `BOOLEAN` |
| `NULL` | — | `null` |

- The guides give no type to a number constant (the "Data Types" example only names its columns `integer`, `decimal1`, `decimal2`, `hexadecimal`).
- **On 2.0 SPS 08** a constant has these types, read from the column that `CREATE TABLE ... AS` makes of it:

  | Written | Type |
  | :--- | :--- |
  | an integer up to 2147483647; a larger one up to the limit of `BIGINT`; a longer one | `INTEGER`; `BIGINT`; `DECIMAL(<digits>, 0)` |
  | `4.2`, `1.10`, `.5`, `1.` | `DECIMAL(2, 1)`, `DECIMAL(3, 2)`, `DECIMAL(1, 1)`, `DECIMAL(1, 0)`: the digits as written, without a leading zero |
  | `4.2E1`, `1E-3` | `DECIMAL(2, 0)`, `DECIMAL(3, 3)`: no `DOUBLE` |
  | `0x2A`, `0xFFFFFFFFFF` | `INTEGER`, `BIGINT` |
  | `''`, `NULL` | `VARCHAR(1)` |
  | `TIMESTAMP'2024-01-31 10:30:00'` without a fraction | `SECONDDATE` |

  A sign does not change the type, only `-2147483648` and the smallest `BIGINT` are one step longer than the positive numbers. The other literals have the types of the table above.
- **Which platforms use them.** The typer reads these types, and those of §8.3 and §8.5, unless SAP HANA Cloud is the only target platform. There, a number literal has the family only, and the rest of the table does not apply. With both products as targets, the types of 2.0 SPS 08 count: a project for both has to work there, too, and one exact type helps more than a family.
- The value of a string is its characters with `''` read as one quote; its length counts characters. A binary string's value is its hexadecimal digits; its length is the number of bytes, rounded up.
- A sign before a number literal is part of its value (`-42`); parentheses keep the literal. Any operation, a variable and a function result drop it.

### 6.4 Types of Database Objects

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax Elements, "CREATE FUNCTION" § Syntax Elements, "CREATE TYPE", "Table Variable Type Definition", "Row-Type Variable"; SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics; SAP HANA Core Data Services (CDS) Reference, "CDS Primitive Data Types", "CDS Primitive Data Types in XS Advanced", "SAP HANA to CDS Data-Type Mapping", "CDS Annotations" § Overview, "CDS Entity Syntax Options", "CDS Entity Syntax Options in XS Advanced" § technical configuration, "CDS User-Defined Data Types", "CDS Structured Type Definition" § Generated Table Types, "CDS Structured Types", "CDS Associations" § Foreign Keys in Associations, "Modifications to CDS Artifacts" § Changing the Definition of an Artifact in a CDS Document

The workspace schema index (`workspace-index.md`) holds the table types, tables, views and routines that other files declare, with their columns and parameters. When the analysis has it (`workspace-index.md` §4.4), the typer reads these facts:

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| A parameter or table variable takes a table type by its name (`<table_type> ::= <identifier>`), a type that `CREATE TYPE` declares | "CREATE PROCEDURE", "CREATE FUNCTION", "Table Variable Type Definition" |
| `TABLE LIKE <table_name>` declares a table variable with the columns of a persistent table, a view or another table variable; `LIKE <table_name>.<column_name>` a variable of the column's type | "Table Variable Type Definition" |
| `ROW LIKE <table_name>` declares a row with the columns of a table | "Row-Type Variable" |
| A scalar function returns the values of its `<return_parameter_list>` (`<name> <sql_type> [ARRAY]`, one or more); a table function a table | "CREATE FUNCTION" |
| CDS names its element types apart from SQL (`String(n)`, `Integer`, `LocalDate`), and maps each to a SQL type; a SAP HANA type is written with the prefix `hana.` | "CDS Primitive Data Types", "CDS Primitive Data Types in XS Advanced", "SAP HANA to CDS Data-Type Mapping" |
| The primitive types are in the namespace `sap.cds` (`sap.cds::integer`) | "CDS Annotations" |
| An element of a structured type, or an inline structure (`s { m : Integer; }`), becomes one column per nested element, `<element>.<nested element>` | "CDS Structured Type Definition", "CDS Entity Syntax Options" |
| A `type` gives a name to another type or to a structure; `type of <element>` is the type of an element | "CDS User-Defined Data Types", "CDS Structured Types" |
| A structured type creates a table type with the same columns as such an element | "CDS Structured Type Definition" |
| A managed association stores the foreign key elements of its target in the source entity | "CDS Associations" |
| The columns of the table of an entity may stand in another order than the elements, once the definition was changed | "Modifications to CDS Artifacts" |

**Resolution.** A reference (`workspace-index.md` §3.2: `[<schema>.]<name>`, `<database>.` ignored) is used only when it names exactly one object, followed through synonyms (§3.3), the analyzed document's own objects not counted, and that object is of the kind asked for:

| Written | Kind asked for | Type |
| :--- | :--- | :--- |
| `<name>` as a declared type (§6.2) | `tableType` | `table` with its columns |
| `TABLE LIKE <name>`, `ROW LIKE <name>` | `table`, `view` | `table` / `row` with its columns |
| `LIKE <name>.<column>` | `table`, `view` | the column's type |
| a call `<name>(...)` (§8.4, `HANA-LINT-405`) | `function` | its one return value |
| a table of a query (§8.2) | `table`, `view` | its columns |

Where a `table` or `view` is asked for, a name that stands for a system view counts as well (*System views*, below).

An object of an `.sql` script counts when no artifact defines the name and no statement of a script may drop or change it (`workspace-index.md` §2.10, §3.2).

- A column's type is its type text read by §6.2 when that gives a built-in scalar or array type; else the column is `unknown`. A view column has the type of the column it reads (`workspace-index.md` §3.8); one without a type, such as an expression, is `unknown`.
- **Partial lists.** When the index does not hold every column (`workspace-index.md` §3.5), or a CDS element may stand for several columns (below), the list is known in part. A column of the list has its type: `LIKE <name>.<column>`, a column of a query, a cell `:<table>.<column>[<i>]`, a row field. Whatever needs the whole list treats it as not known: the number and names of the columns of an insert (§13.2), and a message that shows a type, which writes `TABLE` or `ROW` alone.
- **Lists without a certain order.** The columns of a CDS entity are known by name, but not by position (`columnsOrdered`, `workspace-index.md` §2.4); so are those of a table type with the foreign key of a managed association (§3.7 there). Their number and names are checked. Whatever goes by position is not: the column of a value in an insert without a column list (§13.2), and the columns of a sorted result (`workspace-index.md` §2.7).
- **CDS** `[XSC]` `[XSA]` `[HDI]`: a column of an `.hdbcds` or `.hdbdd` entity, or of the table type of a structured type (`workspace-index.md` §2.4), has the SQL type its element type is created as (`sqlType`, `workspace-index.md` §2.4), from `cdsTypes` of the conversion catalog (`SPEC_RULES.md` §C.5):

  <!-- wording: facts -->
  | CDS type | SQL type | | CDS type | SQL type |
  | :--- | :--- | :--- | :--- | :--- |
  | `String(n)`, `n` 1 – 5000; `String` | `NVARCHAR(n)`; `NVARCHAR` | | `UTCDateTime` | `SECONDDATE` |
  | `LargeString` | `NCLOB` | | `UTCTimestamp` | `TIMESTAMP` |
  | `Binary(n)`, `n` 1 – 4000 | `VARBINARY(n)` | | `Boolean` | `BOOLEAN` |
  | `LargeBinary` | `BLOB` | | `hana.ALPHANUM(n)` | `ALPHANUM(n)` |
  | `Integer` | `INTEGER` | | `hana.VARCHAR(n)` | `VARCHAR(n)` |
  | `Integer64` | `BIGINT` | | `hana.SMALLINT`, `hana.TINYINT` | `SMALLINT`, `TINYINT` |
  | `Decimal(p, s)`, `p` 1 – 34, `s` 0 – `p` | `DECIMAL(p, s)` | | `hana.SMALLDECIMAL`, `hana.REAL` | `SMALLDECIMAL`, `REAL` |
  | `DecimalFloat` | `DECIMAL` | | `hana.CLOB` | `CLOB` |
  | `BinaryFloat` | `DOUBLE` | | `hana.ST_POINT`, `hana.ST_GEOMETRY`, an SRID allowed | `ST_POINT`, `ST_GEOMETRY` |
  | `LocalDate`, `LocalTime` | `DATE`, `TIME` | | `hana.BINARY`, `hana.CHAR`, `hana.NCHAR`, `hana.SHORTTEXT`, `hana.TEXT`, `hana.BINTEXT`, `Integer32` | not certain |

  - **Names:** letter case is ignored (the guide also writes `integer`), and `sap.cds::` may stand before the name. A name that is a definition of the file where the element stands, or of a `using`, is that definition and no primitive type.
  - **Not certain, `unknown`:** the last cell. `hana.BINARY` is a fixed-length byte string, and `BINARY` is a `[CLOUD]` type of the catalog with other rules; the guide lists the other names in its storage tables but gives no SQL type. Also a type whose arguments are missing, too many, outside the bounds or no numbers: `Decimal(10)`, `Binary` without a length.
  - **`String` without a length:** the guide calls the length mandatory, but also gives a default, the maximum length, and writes such elements. The type is `NVARCHAR` without a length: conversions are checked, the length of a value is not.
  - **User-defined types:** an element of a `type` or of `type of <element>` has the columns that `workspace-index.md` §3.6 gives: one column with the SQL type of a derived type, or one column per element of a structured type, named `<element>.<nested element>` (`"address.zip"` in SQL). An inline structure is the same: `"s.m"`.
  - **Other types, `unknown`:** a type that the index does not know (`workspace-index.md` §3.6), and an enumeration. Such an element may be structured and stand for several columns, so the list of the entity is partial. Every other element is one column; a `virtual` element and an unmanaged association are none.
  - **Managed associations:** the columns of the foreign key, named `<association>.<element>` (`"customer.id"` in SQL), with the types of the target's elements (`workspace-index.md` §3.7). The list is partial when they are not known.
  - **Extensions** `[XSA]` `[HDI]`: the list of an entity or structured type that another file extends is partial, and so is that of every entity that uses the type (`workspace-index.md` §3.5). The elements that the extension adds are `unknown`.
  - **Views:** a column of a CDS view has the SQL type of the column it reads (`workspace-index.md` §3.8), and an expression is one column of type `unknown`. An item whose path leads to no known column may publish an association or a structured element, so it is `unknown` and makes the list partial.
  - **Letter case:** an element keeps its letter case as the column name (`workspace-index.md` §2.4), so SQL names the column of `created` as `"created"`. An unquoted `created` is `CREATED`, which the entity does not have: `unknown`.
- **Calculation views:** no column has a type, and the list is known in part (`workspace-index.md` §2.11).
- **System views:** the reference catalogs (`system-views.json`, `SPEC_RULES.md` §C.3) print the `SYS` and `_SYS_STATISTICS` views of one revision of each edition. Of the 4182 columns that both editions print for one view, 5 have another type and 16 another length, and 1221 columns of such views are in one edition only. The rules rely on what stays the same:
  - **Reference:** a name with the schema `SYS`, `PUBLIC` or `_SYS_STATISTICS`, or a synonym whose target has one (`workspace-index.md` §3.3). A bare `M_TABLES` is `unknown`: the current schema may have a table of that name that no file declares.
  - **Type:** that of the catalog without length, precision and scale, as for `String` above: conversions are checked, the length of a value is not. It is `unknown` when the editions print different types (`VARCHAR` and `NVARCHAR` count as one), and for an integer type smaller than `BIGINT`, which a revision may widen.
  - **List:** always partial. Neither the number of the columns nor a missing name is checked, and a `*` over a system view is not known in full.
  - The same holds for a column that a view of the index or a table variable takes from a system view (`certainType`, `columnsRevisable`, `workspace-index.md` §3.8). Under a bare name in such a view it is `unknown`.
- **Functions:** `RETURNS <type>` or `RETURNS <name> <type>`, one value of a built-in scalar or array type. Several return values, a table function (`RETURNS TABLE`, a returned table type) and any other text are `unknown`.
- Unknown, and silent: every reference to another file without the index (the command line and the tests, or `hanasql.sql.workspaceIndex` `false`); no match; two matches that end at different objects (one table type in two files); a match of another kind (a table named as a table type, a procedure called as a function); a synonym the index does not resolve and that names no system view; a name that the text itself creates, alters, renames or drops, unless the next paragraph makes it known: an object of another file with that name may have other columns.

**Objects that the text creates.** An SQL script may create the table type or table that its routines and queries use. The guides do so in their examples, and also name a table as the type of a parameter ("Modifying the Content of Table Variables" § Inserting Data Records into Table Variables). Such an object is read from the text, with and without the index, and the index is not asked for its name:

| Statement | Kind |
| :--- | :--- |
| `CREATE TYPE <name> AS TABLE (<elements>)`, with or without a `SEARCH KEY` | `tableType` |
| `CREATE [<table type>] TABLE <name> (<elements>)` | `table`; for `<name>` as a declared type also a `tableType`, when it has no `HIDDEN` column |

The elements are read as those of an `.hdbtable` or `.hdbtabletype` (`workspace-index.md` §2.1). The position of the statement does not matter: a script that uses a table before it creates it must drop or rename an earlier one in between. The object is known only when all of this holds, else the name is unknown:

- It is the only statement of the text that creates, alters or drops something of that name, in any schema, or that renames something from or to it, except the drops and the changes of a table below. A string literal with one of the words `CREATE`, `ALTER`, `RENAME` and `DROP` may be dynamic SQL, so it must not contain the name.
- It has no `IF NOT EXISTS`: the object that exists may have other columns.
- Each element is a constraint or a column with a name that is no reserved word, and a type; no name stands twice, and the list has its `)`. `CREATE TABLE ... AS`, `LIKE` and views have no such list.
- No `SET SCHEMA` follows it, and a reference with a schema does not name another schema than the statement.

**Drops.** A setup script often drops its tables first, so that it can be run again, or at its end. A top-level `DROP { TABLE | VIEW | TYPE } [IF EXISTS] <name> [CASCADE | RESTRICT]` leaves the name known when it names the schema that the `CREATE` names (or neither names one), and:

- it stands before the `CREATE`, and no statement before it names the object: such a statement saw the earlier one. Several drops may follow each other. The `CREATE` is then a top-level statement, too, or a `RENAME TABLE ... TO <name>` (below) gives the name to another table of the text;
- or it stands after the `CREATE`, drops an object of that kind, and no statement after it names the object.

A drop in a routine, a trigger, a `DO` block or a string leaves the name unknown, and so does a second `CREATE` of the name.

```sql
-- One .sql script
DROP TABLE stock;
CREATE COLUMN TABLE stock (id INTEGER, qty INTEGER);
SELECT amount FROM stock;                                   -- HANA-LINT-415: no column AMOUNT
DROP TABLE stock;
```

**Changes of a table.** The `ALTER TABLE` and `RENAME` statements of `workspace-index.md` §2.10 (*Changes in one script*) change a table that the text creates, as they change one of the index: in their order, read by the same code. A statement that changes no column, key or name (`ALTER TABLE <t> PRELOAD ALL`, `ADD FOREIGN KEY`) does not count. After `RENAME TABLE <t> TO <u>`, the table is known as `<u>`, and `<t>` is unknown. The name is unknown when a change:

- is no top-level statement of the text, or the `CREATE` is none: in a routine, a trigger or a `DO` block it runs at another time;
- comes before the `CREATE`, names another schema, does not read in full or does not fit the table (`workspace-index.md` §2.10);
- follows a statement that names the table after the `CREATE` or the change before. Such a statement saw the table as it was then, and a routine was compiled against it.

```sql
-- One .sql script
CREATE COLUMN TABLE stock (id INTEGER, qty INTEGER);
ALTER TABLE stock ADD (shelf NVARCHAR(4));
RENAME COLUMN stock.qty TO quantity;
CREATE PROCEDURE p_place (OUT ev_n INTEGER) LANGUAGE SQLSCRIPT AS
BEGIN
  DECLARE lv_shelf LIKE stock.shelf = 'aisle';             -- HANA-LINT-408: 5 characters for NVARCHAR(4)
  SELECT COUNT(*) INTO ev_n FROM stock WHERE qty > 0;      -- HANA-LINT-415: no column QTY
END;
```

```sql
-- Another file: TYPE "app::tt_orders" AS TABLE (id INTEGER, created TIME)
-- Another file: COLUMN TABLE "app::orders" (id INTEGER, created_at TIME)
-- Another file: FUNCTION "app::f_time" (IN iv_n INTEGER) RETURNS rv TIME AS BEGIN ... END
PROCEDURE "app::p_types" (IN it_orders "app::tt_orders", OUT ev_stamp TIMESTAMP)
AS BEGIN
  DECLARE lt_like TABLE LIKE "app::orders";                 -- TABLE (ID INTEGER, CREATED_AT TIME)
  DECLARE lv_time LIKE "app::orders".created_at;            -- TIME
  DECLARE lv_n INTEGER = :it_orders;                        -- HANA-LINT-407: a table variable assigned to a scalar
  ev_stamp = ADD_NANO100(:it_orders.created[1], 1);         -- HANA-LINT-411: TIME to TIMESTAMP
  ev_stamp = ADD_NANO100("app::f_time"(1), 1);              -- HANA-LINT-411: the function returns TIME
  SELECT ADD_NANO100(created_at, 1) INTO ev_stamp FROM "app::orders";  -- HANA-LINT-411: the column is TIME
END
```

```sql
-- Another file, src/shop.hdbcds: namespace app; context shop {
--   type Size { width : Integer; unit : String(2); };
--   entity Item { key id : Integer; label : String(10); created : LocalTime; size : Size; };
--   entity Offer { key id : Integer; state : StateType; };          -- StateType is in no file of the workspace
--   entity Pick { key no : Integer; item : Association to Item; at : LocalTime; };
-- };
PROCEDURE "app::p_items" (OUT ev_stamp TIMESTAMP)
AS BEGIN
  DECLARE lv_unit LIKE "app::shop.Item"."size.unit";        -- NVARCHAR(2)
  DECLARE lt_offers TABLE LIKE "app::shop.Offer";           -- a partial list: StateType may be structured
  DECLARE lv_label LIKE "app::shop.Item"."label";           -- NVARCHAR(10)
  DECLARE lt_items TABLE LIKE "app::shop.Item";             -- id, label, created, size.width, size.unit
  DECLARE lt_picks TABLE LIKE "app::shop.Pick";             -- no, item.id, at
  lv_label = 'a label too long';                            -- HANA-LINT-408: 16 characters for NVARCHAR(10)
  ev_stamp = ADD_NANO100(:lt_items."created"[1], 1);        -- HANA-LINT-411: LocalTime is TIME
  SELECT ADD_NANO100("created", 1) INTO ev_stamp FROM "app::shop.Item";  -- HANA-LINT-411
  lv_unit = 'inch';                                         -- HANA-LINT-408: 4 characters for NVARCHAR(2)
  INSERT INTO :lt_items VALUES (1, 'bolt');                 -- HANA-LINT-412: the table variable has 5 columns
  INSERT INTO :lt_offers VALUES (1);                        -- no finding: the columns are not all known
  INSERT INTO :lt_picks ("no", "item") VALUES (1, 2);       -- HANA-LINT-412: the column is "item.id"
  INSERT INTO :lt_picks VALUES (1, :lv_unit, 7);            -- no finding: three columns, in an order that is not certain
END
```

```sql
PROCEDURE "app::p_system" (OUT ev_stamp TIMESTAMP)
AS BEGIN
  DECLARE lv_created LIKE SYS.M_TABLES.RECORD_COUNT;        -- BIGINT
  DECLARE lv_name LIKE SYS.TABLES.TABLE_NAME = 'a name of any length';  -- NVARCHAR without a length: no finding
  DECLARE lt_tables TABLE LIKE SYS.TABLES;                  -- a partial list
  DECLARE lv_since LIKE SYS.TABLES.CREATE_TIME = 'never';   -- HANA-LINT-408: no date or time for TIMESTAMP
  INSERT INTO :lt_tables VALUES ('S', 'T');                 -- no finding: the columns are not all known
END
```

```sql
-- One .sql script, with or without the index
CREATE TYPE tt_stock AS TABLE (id INTEGER, qty INTEGER);
CREATE COLUMN TABLE stock (id INTEGER PRIMARY KEY, qty INTEGER);
CREATE PROCEDURE p_stock (OUT et_stock tt_stock) LANGUAGE SQLSCRIPT AS
BEGIN
  et_stock = SELECT id FROM stock WHERE quantity > 0;       -- HANA-LINT-414: no QTY; HANA-LINT-415: no column QUANTITY
  INSERT INTO :et_stock VALUES (1);                         -- HANA-LINT-412: the type has 2 columns
END;
```

### 6.5 Columns of Table Variables

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Table Variable Type Definition" § Description, "Referencing Variables", "Index-Based Cell Access to Table Variables"; SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics

A table variable with a declared type keeps it: SAP HANA checks every assignment against it. One without a declaration takes its type from what it is assigned, and is visible in the whole routine, whichever block assigns it first.

**On 2.0 SPS 08** the first assignment fixes that type. A second one with other names, another order, another number of columns or a type that does not convert is 1306 when the routine is created, as for a declared variable (§15.1). The first one in the text counts, also when it stands in a branch or an inner block, or in another branch of the same `IF`. The model below allows it and leaves the columns unknown.

| Table variable | Columns |
| :--- | :--- |
| declared, or a parameter, with `TABLE (...)` | the listed ones |
| ... with a table type, `TABLE LIKE <table>` | those of the object of the index or the text (§6.4) |
| ... with `TABLE LIKE :<name>` | those of the other variable at the declaration |
| a transition table of a trigger (`REFERENCING NEW TABLE <name>`) | those of the trigger's table or view (§6.4) |
| `<name> = <query>`, `DECLARE <name> AUTO = <query>` | those that the query returns, by the rules of `workspace-index.md` §3.8; `FROM :<other>` reads the columns of the other variable |
| `<name> = :<other>` | those of the other variable |
| an output argument of a `CALL` | those of the parameter, when the procedure is known (§11.2) |
| `UNNEST`, `CE_*`, `APPLY_FILTER`, `MAP_MERGE`, dynamic SQL, `TABLE (...)` as the any table type | not known |

- **Binding:** each statement of the last four rows binds the variable. A reference reads the last binding above it in the text. So `lt = SELECT * FROM :lt` reads what `lt` was bound to before.
- **Certain columns:** the type model has columns for a variable only when they do not depend on the way through the routine: every binding is known and gives the same names and types in the same order, and every variable that a binding reads has certain columns, too. Otherwise the variable is a `table` without columns. The columns stay unknown as well for the symbols that §9.2 does not trust: a name that two symbols of one scope share, a routine with conditional compilation.
- **The type of a calculated column** (`amount * 2 AS twice`) is that of its expression (§8), by the rules of `workspace-index.md` §3.8, and a declared scalar variable in it counts with its type. An `AUTO` variable leaves it unknown. It does not make the columns less certain: when two bindings give a calculated column different types, the variable keeps its columns, and only this type is unknown. So do the columns that are calculated from it.
- **In part:** the list is partial (§6.4) when the query has a `*` over a source that is not known in full, an item without a name, or a name twice. SAP HANA derives the name of such an item, or rejects the query.
- Completion, hover and definition (`workspace-index.md` §6.3) take the last binding above the cursor, also when the bindings differ.
- **Without the index**, declared columns and the queries over them are known; tables, views and table types of other files are not.

```sql
PROCEDURE "app::p_variables" (IN it_open TABLE (id INTEGER, due TIME), OUT ev_stamp TIMESTAMP)
AS BEGIN
  lt_due = SELECT id, due FROM :it_open;
  ev_stamp = ADD_NANO100(:lt_due.due[1], 1);       -- HANA-LINT-411: TIME, and the function takes TIMESTAMP
  INSERT INTO :lt_due VALUES (1);                  -- HANA-LINT-412: 2 columns, 1 value
  lt_next = SELECT id FROM :it_open;
  IF :ev_stamp IS NULL THEN
    lt_next = SELECT due FROM :it_open;            -- other columns: those of lt_next are not certain. 2.0 SPS 08: 1306
  END IF;
  INSERT INTO :lt_next VALUES (1, 2);              -- no finding
END;
```

## 7. Conversion Catalog

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Data Type Conversion", "Binary Data Types", "Large Object (LOB) Data Types", "Numeric Data Types", "Character String Data Types", "Datetime Data Types"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics, "Vector Data Types"; SAP HANA SQLScript Reference for SAP HANA Platform, "Scalar Data Types", "Declare a Variable of Type ARRAY"

`docs/specs/catalogs/type-conversions.json` (schema: `SPEC_RULES.md` §C.5) holds the facts the type checks compare: types and families, synonyms, value limits, array limits, data type precedence and conversions. Facts of the SAP HANA Platform guides carry `[XSC]` `[XSA]` `[HDI]`, those of the SAP HANA Cloud guides `[CLOUD]`. `npm run build:reference-catalogs` validates it and generates `src/analyzer/type-catalog.ts`.

### 7.1 Value Limits

| Type | Limits in the catalog | Platform difference |
| :--- | :--- | :--- |
| `TINYINT` … `BIGINT`, `DOUBLE` | smallest and largest value (`min`, `max`) | — |
| `DECIMAL(<p>, <s>)` | `<p>` from 1 to 38, `<s>` from 0 to `<p>`, `<s>` 0 when not given; floating `DECIMAL`: precision 1 to 34, scale -6111 to 6176 | — |
| `SMALLDECIMAL` | floating: precision 1 to 16, scale -369 to 368 | — |
| `VARCHAR`, `NVARCHAR` | length 1 to 5000; 1 when not given in DDL, 5000 when not given in DML; a SQLScript variable up to 8388607 | — |
| `ALPHANUM` | length 1 to 127 | `[XSC]` `[XSA]` `[HDI]` only |
| `VARBINARY` | length 1 to 5000, 1 when not given | — |
| `BINARY` | length 1 to 2000, 1 when not given | `[CLOUD]` only |
| `DATE`, `TIMESTAMP` | first and last value (`range`) | — |
| `SECONDDATE` | first and last value | last value `9999-12-31 24:00:00` in the Platform guide, `9999-12-31 23:59:59` in the Cloud guide (`cloud`) |
| `REAL_VECTOR`, `HALF_VECTOR` | dimension 1 to 65000 | `[CLOUD]` only |
| array | cardinality 1 to 2147483646; element types: the numeric, character (`VARCHAR`, `NVARCHAR`), datetime, `VARBINARY` and LOB types (`CLOB`, `NCLOB`, `BLOB`) | — |

`TIME` has no range in the catalog: the TIME topic allows hour 24, the table of TIME formats in the same topic hours 0 to 23. `REAL` has no limits in the guides.

`BOOLEAN` is in no conversion table. "TO_BOOLEAN Function (Data Type Conversion)" converts `0`, `1`, `'0'`, `'1'`, `'true'`, `'false'` and `'unknown'` (any case) and rejects every other value; whether SAP HANA converts a number or string to `BOOLEAN` implicitly is not stated. The pairs with `BOOLEAN` are those of §7.5, the answer of a system.

**On 2.0 SPS 08** the hour 24 is a valid `TIME` (`24:00:00`, with no minutes or seconds after it). In a `SECONDDATE` or `TIMESTAMP` it is the start of the next day, and 303 on the last day of the range. A `VARCHAR`, `NVARCHAR` or `VARBINARY` that is no column of a table takes other lengths than the table above says (`confirmedLengths`, §18.1).

### 7.2 Conversion Tables

The "Data Type Conversion" topic prints one table per group of types (numeric, datetime, character string; vector in SAP HANA Cloud). The catalog keeps every table cell as printed (`conversionTables`), one table per guide:

| Cell | Meaning | Mode |
| :--- | :--- | :--- |
| `OK` | converts, no check | `ok` |
| `CHK` | converts when the value is valid for the target | `check` |
| `-` on the diagonal (source = target) | one type, no conversion | — (`same`, §7.3) |
| `-` elsewhere | does not convert | `none` |
| the target's own name (`SECONDDATE` → `TIME` reads `TIME`) | converts and drops the parts the target has not ("Data Type Conversion" § Example: a larger datetime type is truncated) | `truncate` |

`DECIMAL(p,s)` names the fixed-point decimal in the tables; `DECIMAL` the floating one; `ARRAY` any array (vector tables). The tables apply to implicit and explicit conversion alike.

**Orientation.** Rows are the source type and columns the target. The Cloud guide labels its tables `Source (Rows) / Target (Columns)`; the Platform guide labels the same tables `Target/Source`, but its cells only make sense with rows as sources (`SMALLINT` → `TINYINT` is `CHK`, `TINYINT` → `SMALLINT` is `OK`), and its cells equal the Cloud guide's. The catalog reads both with rows as sources. The Cloud guide spells one row `HALF_VRCTOR`; the catalog writes `HALF_VECTOR`.

**Entries beyond the tables** (`conversions`), applied after the tables and replacing a cell of the same pair:

| From | To | Mode | Platforms | Source |
| :--- | :--- | :--- | :--- | :--- |
| `TIME` | `TIMESTAMP` | `explicit` (`CAST`, `TO_TIMESTAMP`) | `[CLOUD]` | "Data Type Conversion" § Implicit type conversion |
| `TIME` | `TIMESTAMP` | `none` | `[XSC]` `[XSA]` `[HDI]` | 2.0 SPS 08 (§7.5). The Platform guide says the same as the Cloud guide |
| a LOB type | another LOB type | `none` | all, but not for the next row | "Data Type Conversion" (note at the start) |
| `CLOB`, `NCLOB` | another LOB type | `variable` | `[XSC]` `[XSA]` `[HDI]` | 2.0 SPS 08 (§7.5) |
| `BLOB`, `CLOB`, `NCLOB` | `VARBINARY`, `VARCHAR`, `NVARCHAR` (in that order) | `check` | `CLOB` → `VARCHAR` `[XSC]` `[XSA]` `[HDI]`, the others all | "Large Object (LOB) Data Types" |
| `TEXT`, `BINTEXT` | `VARCHAR`, `NVARCHAR` | `explicit` | `[XSC]` `[XSA]` `[HDI]` | "Large Object (LOB) Data Types" |
| `VARBINARY` | `VARCHAR`, `NVARCHAR` | `check` (up to 8192 bytes) | all | "Binary Data Types" |
| a spatial type | `VARCHAR`, `NVARCHAR`, `CHAR`, `NCHAR`, `CLOB`, `NCLOB`, `VARBINARY` | `explicit` | `[XSC]` `[XSA]` `[HDI]` | "Data Type Conversion" § Spatial Data Type Conversion |
| `JSON` | `NVARCHAR`, `BIGINT`, `DECIMAL`, `BOOLEAN` | `check` | `[CLOUD]` | "Data Type Conversion" § Explicit type conversion |

**Conflicts**, recorded here and resolved in favour of no finding (§1 rule 2):

- `VARBINARY` → `VARCHAR` / `NVARCHAR`: `-` in the character string table, convertible up to 8192 bytes in "Binary Data Types" (both guides); "TO_NVARCHAR Function (Data Type Conversion)" lists `VARBINARY` among its input types. The catalog says `check`. Read with rows as targets (the Platform label), the table's `VARBINARY` row and column would agree with "Binary Data Types", and `NVARCHAR` → `VARBINARY` would be `-`; the Cloud table, labelled rows = sources, prints the same cells. The catalog keeps `NVARCHAR` → `VARBINARY` `ok` as printed: no rule reports an `ok` pair.
- `JSON` [CLOUD]: the topic allows conversions from `JSON` to four types only and says nothing converts to `JSON` but `PARSE_JSON`, and then that only implicit conversion to `JSON` is supported. The catalog holds the four conversions from `JSON` and nothing to `JSON`; every other pair with `JSON` is unknown.
- Spatial types: implicit conversion is not supported, and the listed conversion functions are the only way to a string or binary type. The catalog holds those as `explicit`; a pair between two spatial types, and a conversion to a spatial type, are unknown. The Cloud guide has no such section, so the entries are Platform only.
- **Searched without a hit** (`EXTERNAL_SOURCES.md` §2 S12): the SAP Help Portal and the SQL Reference PDFs of SAP HANA 2.0 SPS 03 and SPS 05 print the same tables and labels; web searches found no other SAP source for these three conflicts, the type of a number literal (§6.3), arithmetic result types beyond `DECIMAL(p, s)` (§8.3) or the type of a `CASE` with differing results (§8.5). A system of 2.0 SPS 08 answered all of them but `JSON`, which it does not have (§7.5).

### 7.3 Conversion Lookup

`conversionMode(from, to, platform)` in `sqlscript-types.ts` answers one of `same`, `ok`, `check`, `truncate`, `explicit`, `variable`, `none`, or `undefined`:

1. `NULL` converts to every known type: `ok`.
2. Each type becomes its catalog key on the platform: the name through the platform's synonyms (`VARCHAR` is `NVARCHAR` on `[CLOUD]`), `DECIMAL(p,s)` for a fixed-point decimal, `ARRAY` for an array. A type with no name (family only, `table`, `row`, `cursor`, `unknown`) has no key: `undefined`.
3. Two equal keys are `same` (`VARCHAR(3)` and `VARCHAR(10)` too: a length is checked by the rule, not here), except two fixed-point decimals, which the table gives as `check`.
4. Otherwise the mode of the pair on the platform: from the tables and entries of §7.2, else from the confirmed conversions of §7.5, or `undefined` when none of them has the pair.

A rule reports a conversion only for `none` (or `explicit`, where only an implicit conversion can happen), on every platform of the target platform set (`sql-intellisense.md` §11).

**No answer for SAP HANA Cloud.** The confirmed conversions are `[XSC]` `[XSA]` `[HDI]`, so a pair that the guides leave open stays `undefined` on `[CLOUD]`. That does not silence a rule while another platform is a target, too: code that fails on one of them cannot be meant for all. With SAP HANA Cloud as the only target the pair is silent, and so is every pair that is `undefined` on another platform.

**Values with a family only.** The typer knows `5` and `:n + 1` as numbers, but no type (§6.3). Such a value fails when every type of its family does; one type without an answer makes it silent.

`variable` fails like `none`, but not for a value that names a variable or parameter of the routine, alone or in an expression (`:c`, `:c || 'x'`, `IFNULL(:c, 'x')`), nor for what an `OUT` parameter returns. `TO_CLOB(:c)` and `CAST(:c AS CLOB)` fail too (§7.5), but are not reported: the value names a variable.

The reason at the end of a message (`conversionFailure`) is the first of these that a target platform gives:

| Mode | Reason |
| :--- | :--- |
| `none` | `SAP HANA does not convert TIME to DATE.` |
| `variable` | `SAP HANA converts CLOB to BLOB only from a variable.` |
| `explicit` | `SAP HANA converts INTEGER to BOOLEAN only with CAST or a conversion function.` |

A value with a family only is `a number`, `a string` or `a date or time`: `SAP HANA converts a number to BOOLEAN only with CAST or a conversion function.`

### 7.4 Data Type Precedence

In an operation on two types, the type of lower precedence converts to the one of higher precedence (`precedence` of the catalog, highest first):

<!-- wording: facts -->
```text
[XSC] [XSA] [HDI]: TIMESTAMP, SECONDDATE, DATE, TIME, DOUBLE, REAL, DECIMAL, SMALLDECIMAL, DECIMAL(p,s), BIGINT, INTEGER,
                   SMALLINT, TINYINT, NCLOB, NVARCHAR, CLOB, VARCHAR, BLOB, VARBINARY
[CLOUD]:           TIMESTAMP, SECONDDATE, DATE, TIME, DOUBLE, REAL, DECIMAL, DECIMAL(p,s), SMALLDECIMAL, BIGINT, INTEGER,
                   SMALLINT, TINYINT, NCLOB, NVARCHAR, BLOB, VARBINARY
```

The two lists differ in the order of `SMALLDECIMAL` and `DECIMAL(p,s)`. The typer (§8.3) uses the precedence only when every platform of the target platform set gives the same winner.

### 7.5 Confirmed Conversions

`confirmedTables` of the catalog (`SPEC_RULES.md` §C.5) has the answers of 2.0 SPS 08 for every pair of 21 types, `[XSC]` `[XSA]` `[HDI]`. A cell names the places where the pair converts:

| Letter | Place | Code where it does not |
| :--- | :--- | :--- |
| `A` | assignment to a variable in SQLScript | 1291 |
| `Q` | `INSERT ... SELECT` | 266; 303 between `DATE` and `TIME` |
| `C` | `CAST` | 266, or 339 from a datetime type to a number and from `BOOLEAN` to a decimal or floating-point type |

An argument of `CALL`, a value for a column of a table variable and one of `VALUES` or `SET` follow the assignment, with 266 in place of 1291. This was tried for every pair; the exceptions are below.

The probe of a pair uses a value that is valid for the target when there is one, since another value fails with its own code (303, 314, 339, 359).

**The rules read the table where the guides have no answer** (§7.3). `npm run build:reference-catalogs` adds a pair to `src/analyzer/type-catalog.ts` when neither a conversion table nor an entry of §7.2 has it:

| Cell | Mode |
| :--- | :--- |
| with a `Q` | `check` |
| with an `A`, without a `Q` | `variable` |
| `C` alone | `explicit` |
| `-` | `none` |

The guides and the system disagree for two groups of pairs, which are entries of §7.2: `TIME` to `TIMESTAMP`, and the LOB types. `test/sqlscript-types.test.ts` checks that the rules reject no pair with an `A`.

**Where the guides say nothing:**

- **Numbers and datetime types** convert only with `CAST`, from an integer or a decimal to a datetime type. No `REAL` or `DOUBLE` does, and nothing converts a datetime type to a number.
- **`BOOLEAN`:** no number and no string becomes one without `CAST`. The `CAST` takes 0, 1 and the strings of `TO_BOOLEAN`, and fails with 339 for another value. A `BOOLEAN` becomes a `VARCHAR` or `NVARCHAR` by itself (`true`, `false`; `UNKNOWN` is `NULL`), and an integer only with `CAST`. A comparison with a string works, one with a number is 266.
- **`ALPHANUM` and `VARBINARY`** become a number only with `CAST`.

**Where the guides say otherwise:**

- **`VARBINARY` and strings:** both directions convert by themselves, in every place. The readings of §7.2 (`check` and `ok`) are right.
- **`TIME` → `TIMESTAMP`, `SECONDDATE`:** neither `CAST` nor `TO_TIMESTAMP` does it (266). The guides call it an explicit conversion.
- **LOB types:** an assignment in SQLScript converts `CLOB` and `NCLOB` to each other, to `BLOB` and to most other types. A query converts a column only to `VARCHAR` and `NVARCHAR`. A `BLOB` becomes a `VARBINARY` and nothing else, and not with `CAST`. A LOB column of a query cannot be compared (266, _Comparisons_ below).

  Between LOB types, the value decides and not the statement. This holds for a value of `INSERT ... VALUES`, `UPDATE ... SET` and `MERGE INTO`, for an argument of a procedure or function, and in the select list of `INSERT ... SELECT`:

  | `CLOB` or `NCLOB` value | To another LOB type |
  | :--- | :--- |
  | a variable or parameter, also in `\|\|`, `IFNULL`, `COALESCE` and `CASE`; what an `OUT` parameter returns | converts |
  | a column, `TO_CLOB`, `CAST`, the result of a user-defined function | 266 |
  | an element of an array | converts as an argument, 266 in a SQL statement |
- **`TEXT`** becomes a string only with `CAST` or `TO_NVARCHAR`, as the guides say. `BINTEXT` does not even then (266).

**Places that convert more, or less, than an assignment:**

| Place | Value and target | On 2.0 SPS 08 |
| :--- | :--- | :--- |
| a user-defined function | a number for a `BOOLEAN` parameter; in an assignment, also a `BLOB` variable for an `NVARCHAR` one | converts |
| `VALUES`, `SET` | a `CLOB` or `NCLOB` variable for a `DECIMAL(p, s)` or a `BOOLEAN` column | converts; the assignment fails |
| `UPDATE ... SET` of a column table | a `DATE` column for a `TIME` column | converts to `00:00:00`. `CURRENT_DATE`, a row table and `MERGE INTO` fail (264, 303) |
| an `OUT` parameter | `BOOLEAN` to `NVARCHAR`, `NVARCHAR` to `BLOB`, `CLOB` to `INTEGER` or `DATE` | fails (266); the assignment converts |

No rule reports one of these values, the failures of the last row included.

**Comparisons.** `confirmedComparisons` of the catalog says which types 2.0 SPS 08 compares, in a condition of a SQL statement and of SQLScript:

| Type | Compares with |
| :--- | :--- |
| the numeric types | each other |
| `DATE`, `SECONDDATE`, `TIMESTAMP` | each other |
| `TIME`, `BOOLEAN`, `ALPHANUM`, `VARBINARY` | itself |
| `VARCHAR`, `NVARCHAR` | each other, and every type above |
| a column of type `CLOB`, `NCLOB` or `BLOB` in a SQL statement | nothing. `LIKE` and `IS NULL` work, and so does a comparison of `TO_NVARCHAR(<column>)` |

Another pair is 266, also over an empty table. Only `TIME` with `SECONDDATE` or `TIMESTAMP` is the general error 2. In an expression of SQLScript, a `CLOB` or `NCLOB` variable compares with a string, and a `BLOB` variable with a `VARBINARY`. The operators make no difference: `=`, `<>`, `<`, `BETWEEN`, `IN` and a simple `CASE` answer alike.

**Spatial types**, which the table leaves out:

| From | To | Place |
| :--- | :--- | :--- |
| `ST_POINT` | `ST_GEOMETRY`, and back | `INSERT ... SELECT`, comparison, `CAST` |
| a string | `ST_POINT`, `ST_GEOMETRY` | `CAST` only |
| `ST_POINT`, `ST_GEOMETRY` | `NVARCHAR`, `CLOB` | `CAST` only. The text has the spatial reference system before the shape |
| `ST_POINT`, `ST_GEOMETRY` | `VARBINARY` | none (266), though the guides list the `CAST` |
| a number | `ST_POINT`, `ST_GEOMETRY` | none: `CAST` is 669 |

A variable of SQLScript can only be an `ST_GEOMETRY` without an SRID. `ST_POINT` and `ST_GEOMETRY(<srid>)` are error 7, as is a constructor (`NEW ST_Point(...)`) in an expression outside a SQL statement.

**Values** that 2.0 SPS 08 accepts or rejects for a type are in §10.2.

## 8. Expression Typing

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Operators", "Expressions", "CAST Function (Data Type Conversion)", "Data Type Conversion" § Data Type Precedence; SAP HANA SQLScript Reference for SAP HANA Platform, "Concatenate Two Arrays", "Row-Type Variable", "Index-Based Cell Access to Table Variables"; SAP HANA Cloud, the same topics

`typeOfExpression(tokens, start, end, scope)` types the tokens of one expression; `createSqlScriptTyper(table, platforms)` binds it to the symbol resolver of a file (`typeOfSymbol`, `typeOfRange`). The typer never reports anything: whatever it cannot know is `unknown`, and an `unknown` operand makes the result `unknown` unless a row below says otherwise.

### 8.1 Structure

Operators bind as in "Operators" § Operator Precedence: unary `+` / `-`, then `*` `/`, then `+` `-`, then `||`, then comparison and the predicates, then `NOT`, `AND`, `OR`. Operators of one level group from the left. The typer splits the expression at the top-level operator of lowest precedence (outside parentheses, brackets and `CASE ... END`).

### 8.2 Operands

| Operand | Type |
| :--- | :--- |
| A literal | §6.3 |
| `:<name>`, or a bare name that the resolver links to a symbol (an occurrence of kind `definite`, `sql-intellisense.md` §8.3) | the symbol's type (§6.2) without a literal |
| A bare name that is no symbol (a column) | the column's type in a query, below; else `unknown` |
| `<qualifier>.<column>` | the same |
| `:<array>[<i>]` | the element type of an `array`; otherwise `unknown` |
| `:<row>.<field>` | the field's type of a `row` with known columns |
| `:<table>.<column>[<i>]` | the column's type of a `table` with known columns (§6.2, §6.5) |
| `( <expression> )` | the inner type, literal kept |
| `( <subquery> )` | `unknown` (column types are not known offline) |
| A system variable (`::ROWCOUNT`), a parameter marker `?` | `unknown`: the guides give no type |
| A comparison, a predicate (`IS NULL`, `BETWEEN`, `IN`, `LIKE`, `EXISTS`, `MEMBER OF`, ...), `NOT`, `AND`, `OR` | `unknown`: predicates are no `BOOLEAN` values ("Boolean Data Type") |

**Columns of a query.** A name in a query block (`SELECT` to the end of its level, a set operator or `;`) outside its `FROM` clause takes the type of a column of a table or view of the index (§6.4), or of a table variable with certain columns (§6.5), when the column is certain:

- a bare name: the `FROM` clause has one item, `[<schema>.]<name> [[AS] <alias>]` or `:<name> [[AS] <alias>]`, and no select list alias has the name;
- `<qualifier>.<column>`: exactly one item of the `FROM` clause has the qualifier as its alias, or as its name when it has no alias (items split at `,` and `JOIN`, a join's `ON` condition skipped).

The block is the one of the nearest `SELECT` of the name's level or a level outside it, so a name of a subquery reads only the subquery's `FROM` (a correlated name is `unknown`). Unknown, too: a name that the resolver links to a symbol, also as `ambiguous` (`sql-intellisense.md` §8.3 row 10); a table name that a symbol of the file or a `WITH` clause of the file also has; a subquery or table function as the item; a column written `:<table variable>.<column>` in a query; a name in `ORDER BY` or `LIMIT` of a block after `UNION`, `INTERSECT`, `EXCEPT` or `MINUS`, which apply to the whole result.

### 8.3 Operators

| Expression | Type |
| :--- | :--- |
| `+ <e>`, `- <e>` | the type of `<e>` when it is numeric (a literal takes the sign), else `unknown`. On 2.0 SPS 08, `-` makes an `INTEGER` of a `TINYINT` or `SMALLINT` and the floating `DECIMAL` of a string, and `+` changes nothing |
| `<e1> <op> <e2>`, `<op>` one of `+ - * /`, both fixed-point decimals `DECIMAL(p1, s1)`, `DECIMAL(p2, s2)` | `DECIMAL(p, s)` by "Operators" § Arithmetic Operators: `+` / `-`: `s = max(s1, s2)`, `p = s + max(p1 - s1, p2 - s2) + 1`; `*`: `p = p1 + p2`, `s = s1 + s2`; `/`: `s = max(6, s1 + p2 + 1)`, `p = p1 - s1 + s2 + s`. A precision above 38 gives the floating `DECIMAL` |
| the same, both numeric with a name | the type of higher precedence (§7.4), when every target platform agrees and the winner is no fixed-point decimal (its precision would not be known); else `numeric` without a name |
| the same, both numeric, one without a name (a number literal) | `numeric` without a name |
| the same, any other operands; `%` | `unknown` (datetime arithmetic and implicit conversions of strings are left to the rules) |
| `<e1> \|\| <e2>`, both character strings | `NVARCHAR` when either is `NVARCHAR`, `VARCHAR` when both are; else `character` without a name. No length: the guides give none |
| `<a1> \|\| <a2>`, both arrays | `array` of the common element type (§8.5) |
| `<e1> \|\| <e2>`, any other operands | `unknown` |

**On 2.0 SPS 08.** These types take the place of the table above for all but arrays, `%` and values without a type name, on the platforms of §6.3:

| Expression | Type |
| :--- | :--- |
| `+ - *` of two integers | `BIGINT` with a `BIGINT`, else `INTEGER`, also for two `TINYINT` |
| `+ - *` of two integer literals | `INTEGER` or `BIGINT`, whichever holds the result. A sum or difference of two `INTEGER` literals that leaves `INTEGER` is the floating `DECIMAL`, and so is every result beyond `BIGINT`. `CREATE TABLE ... AS` with such a result and other columns can fail with 314 |
| an integer with a `DECIMAL(p, s)` | the formulas of the table above, with the integer as `DECIMAL(d, 0)`, `d` its digits |
| `/` of two integers | `DECIMAL(d + 6, 6)`, `d` the digits of the one with more |
| a literal | its own type (§6.3) in the same formulas: `<INTEGER> + 1.5` is `DECIMAL(12, 1)` |
| other numbers | the type of higher precedence, by the list of SAP HANA Platform (§7.4) |
| `+ - *` of a string and an integer | `INTEGER`, or `BIGINT` with a `BIGINT` |
| a string with another number or another string, and `/` with a string | the string counts as the floating `DECIMAL`, and next to a `SMALLDECIMAL` as one. A constant counts with its digits: `DECIMAL(5, 2) + '1'` is `DECIMAL(6, 2)` |
| `MOD` | the type of `a - b`, a `DECIMAL` as the floating one |
| `+ - * /` with a datetime type, a `BOOLEAN`, an `ALPHANUM`, a `VARBINARY` or a spatial type, and `-` before one | error 266, also between two dates, and with `NULL` or `?` on the other side. The functions do it (`ADD_DAYS`, `DAYS_BETWEEN`). `HANA-LINT-430` (§31) |
| `\|\|`, `CONCAT` | `NVARCHAR` when either side is, else `VARCHAR`. The lengths add up, to 5000 at most |

**The digits of an integer** in the formulas are 3 for a `TINYINT`, 5 for a `SMALLINT`, 10 for an `INTEGER` and 19 for a `BIGINT`. A literal has those it is written with, without leading zeros. The result of a calculation with integers has as many as the formulas give it, up to those of its type: the product of two `TINYINT` columns is an `INTEGER` of 6 digits, and `1.5` times this product a `DECIMAL(8, 1)`.

**The length of a value as a string** (`confirmedSizes` of the catalog, `SPEC_RULES.md` §C.5):

| Value | Characters |
| :--- | :--- |
| `TINYINT`, `SMALLINT`, `INTEGER`, `BIGINT` | 3, 6, 11, 20. A literal has those it is written with |
| `DECIMAL(p, s)`; `DECIMAL`, `SMALLDECIMAL`, `REAL`, `DOUBLE` | `p + 2`, and `p + 3` when `p = s`; 42, 21, 14, 24 |
| `DATE`, `TIME`, `SECONDDATE`, `TIMESTAMP` | 10, 8, 19, 27 |
| `BOOLEAN`, `VARBINARY(n)` | 7, 2 × `n` |

A string without a known length gives a result without one. A typed literal of a date or time is no operand of an expression in SQLScript at all (§10.2).

### 8.4 Calls

| Expression | Type |
| :--- | :--- |
| `CAST( <e> AS <type> )` | the declared type `<type>` (§6.2) |
| `ARRAY( <e> {, <e>} )` | `array` of the common type of the elements (§8.5); `ARRAY( <subquery> )` an array of `unknown` |
| `NEW <spatial type>( ... )` | that spatial type |
| `CASE ... END` | §8.5 |
| `COALESCE`, `IFNULL`, `MAP`, `GREATEST`, `LEAST`, `NULLIF`; `CONCAT`, `CONCAT_NAZ`, `MOD`, `NDIV0`, on 2.0 SPS 08 | §8.5; §8.3, `NDIV0` as `/` |
| `TO_DECIMAL( <e>, <p>, <s> )` with two integer literals, on 2.0 SPS 08 | `DECIMAL(p, s)` |
| `<function>( <args> ) [OVER ( ... )]` with `confirmedReturnTypes`, on 2.0 SPS 08 | the entry `*`, or the one for the type of the argument in the place of the first parameter, as for `returnTypes` below; else `unknown`. It takes the place of `returnType` and `returnTypes` |
| `<function>( <args> ) [OVER ( ... )]`, a function of library `SYS` in `builtin-functions.json` | the catalog's `returnType` when it reads as a type of §6.2 (`INTEGER`, `NVARCHAR(5000) ARRAY`, `ST_Geometry`, `TABLE (RESULT NVARCHAR(5000))`); `TABLE`: a `table` without columns |
| the same, with `returnType` `type of <x>` | the type of the argument in the place of `<x>`, without a literal, a length or a dimension, under the conditions below |
| the same, with `returnType` `type of <x> or <y>` (`IFNULL`) | of the types of the two arguments, under the same conditions: their common type (§8.5); when both have a name and the names differ, the type of higher precedence (§7.4). A fixed-point decimal that wins gives `numeric` without a name (§8.3) |
| the same, with `returnTypes` (`SUM`, `AVG`, `STDDEV`, `STDDEV_POP`, `STDDEV_SAMP`, `VAR`, `VAR_POP`, `VAR_SAMP`) | the entry for the type of the argument in the place of the first parameter, under the same conditions; `unknown` for a type without an entry, such as a string or `SMALLDECIMAL`, and for an argument of which only the family is known |
| the same, with `returnType` `element type of <x>` | the element type of that argument, when it is an `array` |
| `CURRENT_DATE`, `CURRENT_TIMESTAMP` and the other functions called without parentheses | their `returnType` |
| `[<schema>.]<name>( <args> )`, `<name>` no function of library `SYS`, and no routine of the file has that name | the return type of the scalar function of the index (§6.4) |
| any other `returnType` (`type of the arguments`, `type of <x> / 2`, `VOID`, a name that is no SQL type), any other user-defined function, a library member (`lib:f(...)`) | `unknown` |

**An argument gives the type of the result** only when all of these hold; else the result is `unknown`:

- Every signature that names `<x>` puts it at the same position, with no alternative (`|`, `{`) before it. An optional group at the start of the parentheses does not count. When it has only single words, they may stand before the argument: `MAX(order_date)` and `MAX(DISTINCT order_date)` both have the type of `order_date`. `TRIM(LEADING '0' FROM name)` is `unknown`.
- No other argument can be the result as well: `MAP(a, 1, 'x')` is a string, `MAP(a, 1, 'x', 'y')` is `unknown`.
- The parameter accepts the type or its family (`accepts`, §12.1). SAP HANA converts any other argument first: `LEFT(CURRENT_DATE, 4)` is no `DATE`, and `ADD_DAYS('2024-01-31', 1)` no string.

The result has no length or dimension: `LPAD`, `REPLACE` and `SUBVECTOR` change it, and the guides do not give it.

**Aggregate functions by input type** ("Expressions" § Aggregate Expressions, and the topics of the functions, "SUM Function (Aggregate)" … "VAR_SAMP Function (Aggregate)" § Description):

| Input | `SUM` | `AVG` | `STDDEV`, `VAR` and their `_POP` and `_SAMP` forms |
| :--- | :--- | :--- | :--- |
| `TINYINT` | `INTEGER` | `DECIMAL(9,6)` | `DECIMAL(9,6)` |
| `SMALLINT` | `INTEGER` | `DECIMAL(11,6)` | `DECIMAL(11,6)` |
| `INTEGER` | `INTEGER` | `DECIMAL(16,6)` | `DECIMAL(16,6)` |
| `BIGINT` | `BIGINT` | `DECIMAL(25,6)` | `DECIMAL(25,6)` |
| `DECIMAL(p,s)` | `DECIMAL(p',s)` | `DECIMAL(p,s)` | `DECIMAL(p',s)` |
| `DECIMAL`, `REAL`, `DOUBLE` | the input type | the input type | the input type |

`p'` is 18 for `p` up to 18, 28 for `p` up to 28, else 38. The guides differ in one place: the "Expressions" topic for SAP HANA Platform keeps `p` for `STDDEV` and `VAR`. The typer takes `p'`, as the topics of the functions have it on both platforms and "Expressions" has it for SAP HANA Cloud.

`MEDIAN(x)` has the type of `x / 2` ("MEDIAN Function (Aggregate)" § Description), which depends on the type of the constant. 2.0 SPS 08 gives it the type of `x`.

**Confirmed result types** `[XSC]` `[XSA]` `[HDI]`. 2.0 SPS 08 gives some functions another type than their topic says, or a type where the topic says nothing. `confirmedReturnTypes` in `builtin-functions.json` has it, next to the type of the guides, and the typer takes it on the platforms of §6.3:

| Functions | On 2.0 SPS 08 |
| :--- | :--- |
| `ABAP_ALPHANUM`, `ABAP_NUMC`, `BINTOHEX`, `CURRENT_OBJECT_SCHEMA`, `DAYNAME`, `ESCAPE_DOUBLE_QUOTES`, `ESCAPE_SINGLE_QUOTES`, `GENERATE_PASSWORD`, `ISOWEEK`, `MONTHNAME`, `NUMTOHEX`, `QUARTER` | `VARCHAR`, and not `NVARCHAR` |
| `ASCII`, `HAMMING_DISTANCE`, `UNICODE`, `WIDTH_BUCKET` | `BIGINT`, and not `INTEGER` |
| `CEIL`, `FLOOR` | `BIGINT` for an integer, else the type of the number |
| `ABS` | `INTEGER` for a `TINYINT` or `SMALLINT`, else the type of the number |
| `SECOND` | `INTEGER` for a `TIME` or `SECONDDATE`, `DECIMAL(9, 7)` for a `TIMESTAMP` or `DATE` |
| `SQRT` | `DOUBLE`, and the input type for a floating `DECIMAL` and a `SMALLDECIMAL` |
| `INITCAP`, `SOUNDEX`, `STRING_AGG` | the string type of the argument, with 5000, 4 and 5000 characters |
| `TO_CHAR`, `TO_NCHAR`, `TO_DATS`, `TO_BINARY` | `VARCHAR`, `NVARCHAR`, `VARCHAR(8)`, `VARBINARY` |
| `ADD_WORKDAYS`, `SERIES_ROUND`, and `POWER` of other numbers than `REAL` and `DOUBLE` | more than the type of the argument decides: `unknown` |

### 8.5 Common Type

`CASE` takes the common type of its `THEN` and `ELSE` results, the array constructor that of its elements. `NULL` results are left out (a `CASE` without `ELSE` may be `NULL`, which every type holds), and literals are dropped. The common type of the rest is:

1. their type, when all are one type with the same arguments;
2. else the type name without arguments, when all have one name;
3. else the family, when all are scalars of one family;
4. else `unknown`. Only `NULL` results give `null`.

The guides give no rule for the type of a `CASE` whose results differ, so this goes no further than the family they share.

**On 2.0 SPS 08** `CASE`, `COALESCE`, `IFNULL`, `MAP`, `GREATEST` and `LEAST` agree. The typer takes these types, on the platforms of §6.3, when every result has a type name. They are also those of the array constructor, without a length and as the floating `DECIMAL`:

| Results | Type |
| :--- | :--- |
| integers | the wider one |
| `DECIMAL(p, s)` and an integer or another one | the most digits before the point and the most after it, with the digits of §8.3: `INTEGER` and `DECIMAL(5, 2)` give `DECIMAL(12, 2)`. Above 38 digits the floating `DECIMAL` |
| other numbers | the type of higher precedence (§7.4) |
| strings | `NVARCHAR` when one is, else `VARCHAR`, with the largest length |
| a string and numbers, or a string and datetime types | the type of the numbers or datetime types. A string that is none fails with 339 or 303. Next to a `DECIMAL(p, s)`, a string column or variable makes the floating `DECIMAL`, and a constant counts with its digits, but not in `COALESCE` |
| `DATE`, `SECONDDATE`, `TIMESTAMP` | the one with more parts |
| a string and a `BOOLEAN` or `VARBINARY` | the string, as long as the longest value (§8.3): 7 or more with a `BOOLEAN` |
| a string and an `ALPHANUM` | `ALPHANUM` |
| a string and types of two groups below | the string |
| types of two groups without a string | error 266. `HANA-LINT-430` (§31) |

- **The groups** are the numbers; `DATE`, `SECONDDATE` and `TIMESTAMP`; and each of `TIME`, `BOOLEAN`, `ALPHANUM`, `VARBINARY` and the spatial types alone. They are those that compare (§7.5).
- **`TIME` with `SECONDDATE` or `TIMESTAMP`** gives a `TIME` in `CASE` and `MAP`. The others reject it, each with its own code: 316 in `COALESCE`, 264 in `GREATEST` and `LEAST`, 266 in `IFNULL`.
- **`NULL` results** do not count, and neither does a missing `ELSE` or default of `MAP`. Only next to a `DECIMAL(p, s)` without a digit before the point, they make room for a zero there: `DECIMAL(2, 2)` becomes `DECIMAL(3, 2)`.
- **`NULLIF`** has the type of its first argument, and `INTEGER` for a `TINYINT` or `SMALLINT`.
- **Spatial types** that differ give `ST_GEOMETRY`.

### 8.6 Examples

```sql
DO BEGIN
  DECLARE lv_qty INT = 5;                        -- INTEGER, default 5 (integer literal)
  DECLARE lv_rate DECIMAL(5, 2) = 0.19;
  DECLARE lv_price DECIMAL(10, 2) = 25;
  DECLARE la_codes NVARCHAR(3) ARRAY;
  DECLARE lv_auto AUTO = :lv_rate * :lv_price;   -- DECIMAL(15, 4)
  DECLARE lv_total DOUBLE = :lv_qty * TO_DOUBLE(:lv_price);  -- DOUBLE: DOUBLE has higher precedence than INTEGER
  DECLARE lv_text NVARCHAR(50) = 'Qty ' || :la_codes[1];     -- NVARCHAR
  DECLARE lv_flag VARCHAR(1) = CASE WHEN :lv_qty > 3 THEN 'Y' ELSE 'N' END;  -- VARCHAR(1)
  DECLARE lv_day DATE = ADD_DAYS(CURRENT_DATE, :lv_qty);    -- DATE: type of <date>
  DECLARE lv_sum BIGINT = :lv_qty + 1;           -- INTEGER. SAP HANA Cloud alone: numeric, since the literal has no type name
  DECLARE lv_net DECIMAL(20, 4) = :lv_price * 0.81;          -- DECIMAL(12, 4)
  DECLARE lv_best DECIMAL(12, 2) = COALESCE(:lv_price, :lv_qty);   -- DECIMAL(12, 2)
  DECLARE lv_label VARCHAR(20) = 'No. ' || :lv_qty;          -- VARCHAR(15)
END;
```

## 9. Value Kinds

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Referencing Variables", "SQL in Scalar Expressions", "Index-Based Cell Access to Table Variables", "Modifying the Content of Table Variables", "UNNEST Function", "Emptiness Check for Tables and Table Variables", "Get Number of Records for Tables and Table Variables", "Set an Element of an Array", "Return an Element of an Array", "TRIM_ARRAY Function", "CARDINALITY Function", "Concatenate Two Arrays", "Array Parameters for Procedures and Functions", "Open Cursor", "Close Cursor", "Fetch Query Results of a Cursor", "Attributes of a Cursor", "Looping Over Result Sets", "Updatable Cursor", "Row-Type Variable", "Supported Error Codes" (`ERR_SQLSCRIPT_EXPR_WRONG_TYPE` 1291, `ERR_SQLSCRIPT_NOT_CURSOR` 1296, `ERR_SQLSCRIPT_INVALID_USE_OF_TABLE_VARIABLE` 1309, `ERR_SQLSCRIPT_NOT_ALLOWED_SCALAR_TYPE` 1310); SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics; SAP HANA SQL Reference Guide for SAP HANA Platform and SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Multi-valued Data Types" § Supported functions and expressions for the ARRAY type

A table variable, an array and a scalar are all read as `:<name>`, so a mix-up shows only when SAP HANA creates or runs the routine. `HANA-LINT-407` reports a name whose kind (§6.1) does not fit the place it stands in.

### 9.1 Where Each Kind Stands

| Kind | Positions the guides give it |
| :--- | :--- |
| table variable | a table of a query or DML statement (`FROM :lt`, `JOIN :lt`, `UPDATE :lt`, `DELETE FROM :lt`, `INSERT INTO :lt`); the value of a table assignment (`lt2 = :lt;`); an argument of a function that takes a table (§9.3), of a user-defined routine or of a library member; a cell (`:lt.<column>[<index>]`); a column for `ARRAY_AGG` (`:lt.<column>`); a table variable operation (`:lt.INSERT(...)`); a row written by position (`lt[<index>] = (<values>);`) |
| array | an element (`:la[<index>]`, `la[<index>] = <value>;`); the value of an array assignment; `\|\|` and `CONCAT` with another array; `CARDINALITY`, `MEMBER_AT`, `SUBARRAY`, `TRIM_ARRAY`, `UNNEST`, `[NOT] MEMBER OF`; an argument of a user-defined routine; a value of a query or DML statement (`SELECT :la FROM dummy`, `INSERT INTO t VALUES (1, :la)`) |
| cursor | `OPEN`, `FETCH`, `CLOSE`, `FOR <row> AS <cursor>`, its attributes (`<cursor>::ISCLOSED`, `::NOTFOUND`, `::ROWCOUNT`), `WHERE CURRENT OF <cursor>`, the row type of its query (`DECLARE <row> ROW LIKE :<cursor>`) |
| scalar | an operand of an expression or predicate, a condition, the value of a scalar assignment, an argument |

- The array row is a closed list: "Multi-valued Data Types" names every function and expression an array supports, and the array topics of the SQLScript Reference add `CONCAT`, routine arguments and values in queries. Arithmetic and comparison operators are not among them.
- An assignment whose whole value is a query binds a table variable, also when the query stands in parentheses. With a declared scalar as its target SAP HANA rejects it (`ERR_SQLSCRIPT_NOT_ALLOWED_SCALAR_TYPE`). A query that is one operand of a larger expression is a scalar subquery and valid.
- A table variable is read by position only with a column (`:lt.<column>[<index>]`). The guides give no read of a whole row by position, and 2.0 SPS 08 rejects it with 1291, also for a `ROW` variable or another table variable as the target.
- **One table variable assigned to another** (`lt2 = :lt;`). The guides give it, and 2.0 SPS 08 rejects it: 7 when `lt2` is declared or an `OUT` parameter, and 1337 when it is not declared and read later. `lt2 = SELECT * FROM :lt;` works. No rule reports it.
- **Two arrays.** The array row lists no comparison. In an expression of SQLScript, 2.0 SPS 08 rejects one (7, a feature that is not supported). In a SQL statement it compares two arrays, variables and columns alike, with every comparison operator. An array next to a scalar is 266 in both, and so is an array in `COALESCE`, `IFNULL` and `NULLIF`.

### 9.2 Known Kinds

The rule takes the kind of a symbol from its type (§6.2) and reports only a kind it is sure of:

| Symbol | Kind |
| :--- | :--- |
| A parameter, header declaration or `DECLARE` variable of a built-in type | `scalar` |
| The same with `<type> ARRAY` | `array` |
| The same with `TABLE (...)` or `TABLE LIKE ...` | `table` |
| The same with a named type that the index resolves to a table type (§6.4) | `table` |
| The same with `LIKE <table>.<column>` that the index resolves to a built-in type (§6.4) | `scalar` or `array` |
| A library variable of a built-in type | `scalar` |
| A transition table of a trigger | `table` |
| An implicit table variable bound to a query or a table expression (`UNNEST`, `APPLY_FILTER`, `CE_*`, `MAP_MERGE`) | `table` |
| A name that a `CALL` argument binds first (`CALL p(lt_out)`) | `table` when the procedure is not known (§11.2) or its parameter there is an `OUT` table parameter; else unknown: for an `IN` parameter the name is a table or view of the database, and a scalar output needs a declared variable |
| An implicit table variable bound to one name (`lt2 = :x;`) | `table` when `x` is one; else unknown |
| A cursor | `cursor` |
| A named type the index does not resolve (`tt_orders`, `app.tt_orders`), `ROW (...)`, `LIKE ...`, `AUTO` without a typed default, a `FOR` loop variable, a condition, a transition row | unknown |

Unknown and never reported, too:

- a name that two symbols of one scope share, such as a cursor and a variable;
- every symbol of a routine with `##IF` / `##ifdef` conditional compilation, where the scopes the resolver sees may be shifted (as for `HANA-LINT-406`).

A scalar of the families `vector`, `json`, `lob` and `spatial` is a scalar everywhere but in row 7 of §9.4: the guides do not say whether such a value takes an index. On 2.0 SPS 08 a LOB and an `ST_GEOMETRY` take none (1291, read and written), as every other scalar. A vector and a `JSON` value exist in SAP HANA Cloud only.

### 9.3 Function Parameters

Which built-in function takes a table or an array is a fact of `builtin-functions.json`, not of the code. The `accepts` of a parameter (§12.1) lists what its argument may be; a parameter without `accepts` is read from its free-text `type` (`sql-intellisense.md` §6), the alternatives separated by `,` or `or`:

| `type` alternative | The argument may be |
| :--- | :--- |
| `TABLE` | a table variable |
| `ARRAY` | an array |
| any other type (`INTEGER`, `REAL_VECTOR`) | a scalar; an array as well, when the conversion catalog (§7.3) converts `ARRAY` to that type on a target platform (`ARRAY` to `REAL_VECTOR` `[CLOUD]`) |
| no `type` | a scalar |

A parameter belongs to the argument position where its `<name>` stands in a signature. Several names at one position (`RECORD_COUNT(<table_name> | <table_variable>)`) are alternatives, and a repeated argument covers every later position, whether the repeat names it (`[{, <unnest_param>}...]`) or not (`HASH_MD5(<argument> [,...])`). An argument beyond the positions of every signature, and a function without typed parameters at a position, take a scalar. All entries of one function name in library `SYS` count together.

<!-- wording: facts -->
| Takes | Functions |
| :--- | :--- |
| `TABLE` | `RECORD_COUNT`, `IS_EMPTY`, `TRACE`, `RECORD_ID`; `APPLY_FILTER`, `MAP_MERGE`, `MAP_REDUCE` (first argument) |
| `ARRAY` | `TRIM_ARRAY`, `SUBARRAY` (first argument); `CONCAT` (both arguments, next to strings) |
| `ARRAY` or a scalar | `CARDINALITY`, `MEMBER_AT` (first argument: an array, or a vector `[CLOUD]`); `TO_REAL_VECTOR`, `TO_HALF_VECTOR` `[CLOUD]` (an array, a string, a binary string or the other vector type) |
| `ARRAY` or `TABLE` | `UNNEST` (every argument) |

Only a call of a `SYS` function written without a qualifier is checked. A user-defined function (its arguments are `HANA-LINT-416`'s, §17), a library member (`lib:f(...)`), a qualified name (`s.f(...)`), a method (`:lt.SEARCH(...)`), a constructor after `NEW` and a procedure after `CALL` are unknown: their arguments are silent. Row 3 of §9.4 reads only entries of the kinds `function`, `aggregate` and `window`. The calculation engine operators (`CE_*`) carry no parameter types, so a scalar passed to one is not reported.

### 9.4 `HANA-LINT-407` — Value of the Wrong Kind

- **Trigger:** one of the rows below, for a symbol of a known kind (§9.2) read as `:<name>` or as a bare name outside a SQL statement (`sql-intellisense.md` §8.3 rows 2 and 6), for the target and value of an assignment, or for the default of a `DECLARE`. A *whole* reference has neither `.` nor `[` after the name.
- **Severity:** `error`.
- **Span:** the name without `:`. In row 6, the value: its name when it is one name, the first word of a query, else the whole expression.

| # | Position | Reported |
| :--- | :--- | :--- |
| 1 | A whole reference next to an arithmetic operator (`+ - * / %`), `\|\|` or a comparison operator (`= <> != < > <= >=`) | a table variable; an array, but not next to `\|\|`, and next to `=` only in a condition (below) |
| 2 | A whole reference that is a condition by itself: after `IF`, `ELSEIF`, `WHILE`, `AND`, `OR` or `NOT`, and before `THEN`, `DO`, `AND` or `OR` | a table variable, an array |
| 3 | A whole argument of a built-in function whose parameter there takes no table, or no array (§9.3) | a table variable, an array |
| 4 | The name after `FROM` or `JOIN` of a query, or after `DELETE FROM` | a scalar, an array |
| 5 | A whole argument of a built-in function whose parameter there takes only a table or an array (§9.3) | a scalar |
| 6 | An assignment `<name> = <value>;` or a `DECLARE <name> <type> = <value>;` whose target and value have two different kinds of `scalar`, `table` and `array`; an assignment of a query to a scalar | the value |
| 7 | An index right after the name: `:<name>[<index>]`, or `<name>[<index>] = <value>;` | a scalar; a table variable that is read |
| 8 | A cursor read as `:<name>`, or as a bare name in an expression outside a SQL statement, but not after `LIKE` | a cursor |

**Row 1, `=`.** The `=` or `:=` of an assignment or of a `DECLARE` default is no comparison: row 6 checks the value. `=>` binds a named argument. For an array, `=` is also how `UPDATE ... SET <column> = :la` passes a value, so an array next to `=` is reported only when the comparison follows `IF`, `ELSEIF`, `WHILE`, `WHEN`, `WHERE`, `ON`, `HAVING`, `AND`, `OR` or `NOT` with nothing but its left operand in between.

**Row 1, arrays in a SQL statement.** There an array is reported next to a comparison operator only when the other operand is certainly a scalar: a literal, a scalar variable, a column of a known type. Another column may be an array (§9.1).

**Row 4, `FROM`.** `FROM` is a table position when the word before it at the same parenthesis level is reached from `SELECT` without another `FROM`, or is `DELETE`. `EXTRACT(YEAR FROM :lv)`, `TRIM(... FROM :lv)`, `SUBSTRING(:lv FROM 2)` and `IS [NOT] DISTINCT FROM :lv` are not. A name after a comma of the `FROM` list is not checked.

**Row 6.** The kind of a value is that of the one symbol it names (§9.2), `table` for a query, else the kind of its type (§8); `NULL` and an unknown type are silent. A scalar and an array are no mismatch when the conversion catalog converts one to the other on a target platform (`ARRAY` and the vector types `[CLOUD]`). A query is reported only as the value of an assignment statement, not as a `DECLARE` default, which the guides do not show. On 2.0 SPS 08 such a default is a syntax error (257), also in parentheses and for a constant, an array or a declaration between `AS` and `BEGIN`. As one operand of a larger expression (`= (SELECT ...) + 1`) and as the default of a table variable it works. A value that already holds a finding of rows 1 – 5, 7 or 8 gets no second one (`lv_count = ABS(:lt_orders);` reports the argument only).

**Messages:**

| Row | Message |
| :--- | :--- |
| 1, 2 | `'lt_orders' is a table variable and cannot be used as a scalar value. Read a cell with :lt_orders.<column>[<index>], or use RECORD_COUNT(:lt_orders) or IS_EMPTY(:lt_orders).` |
| 1, 2 | `'la_ids' is an array and cannot be used as a scalar value. Read an element with :la_ids[<index>], or use CARDINALITY(:la_ids).` |
| 3 | `ABS takes no table: 'lt_orders' is a table variable.` / `ABS takes no array: 'la_ids' is an array.` |
| 4 | `'lv_count' is declared as INTEGER and cannot be read as a table after FROM.` / `'la_ids' is an array and cannot be read as a table after FROM. UNNEST(:la_ids) turns it into a table.` |
| 5 | `RECORD_COUNT takes a table here: 'lv_count' is declared as INTEGER.` (`an array`, `an array or a table`) |
| 6 | `Cannot assign table variable 'lt_orders' to 'lv_count', which is declared as INTEGER. Read a cell with :lt_orders.<column>[<index>], or select one value INTO lv_count.` |
| 6 | `Cannot assign a query to 'lv_count', which is declared as INTEGER: such an assignment binds a table variable. Use SELECT ... INTO lv_count.` |
| 6 | `Cannot assign a table to 'lv_count', which is declared as INTEGER. Select one value INTO lv_count.` (a value that is no single name) |
| 6 | `Cannot assign an array to 'lv_count', which is declared as INTEGER. Read one element with an index.` |
| 6 | `Cannot assign a scalar value to table variable 'lt_orders': it takes a query, a table variable or a table function.` / `Cannot assign an array to table variable 'lt_orders': UNNEST turns an array into a table.` |
| 6 | `Cannot assign a scalar value to array 'la_ids': set one element with la_ids[<index>] = <value>, or build the array with ARRAY(...).` / `Cannot assign a table to array 'la_ids': ARRAY_AGG(:<table>.<column>) turns a column into an array.` |
| 7 | `'lv_count' is declared as INTEGER and takes no index: only an array element or a table cell is read by position.` |
| 7 | `Table variable 'lt_orders' takes no index without a column: read a cell with :lt_orders.<column>[<index>].` |
| 8 | `'c_orders' is a cursor and cannot be used as a value: use it in OPEN, FETCH, CLOSE or FOR ... AS c_orders, or read an attribute such as c_orders::NOTFOUND.` |

- **Not reported:**
  - a symbol of an unknown kind (§9.2), and a call the catalog does not know (§9.3);
  - a table variable or array with a member after it (`:lt.amount[1]`, `:lt.amount`, `:lt.INSERT(...)`, `:la[2]`), which is a cell, a column, an operation or an element;
  - an operand of a predicate that is no comparison operator (`:la IS NULL`, `:lv MEMBER OF :la`, `IN`, `BETWEEN`, `LIKE`), and an array next to `\|\|`: the other operand may be an array. On 2.0 SPS 08 a table variable is 266 in each of these predicates but `MEMBER OF`, and an array in `IN` and `BETWEEN`. `IS NULL` of an array works in a SQL statement and is an internal error (403) in an expression of SQLScript;
  - an array as a value of a query or DML statement (`SELECT :la FROM dummy`, `VALUES (1, :la)`, `SET ids = :la`), which the guides allow;
  - a row written by position (`lt[2] = (1, 'a');`), a row field or table cell as an assignment target, a multiple assignment `(a, b) = f(...)`, and a `ROW` variable anywhere;
  - a cursor as an argument of `CALL`, as an assignment target, and before `.`; a bare name inside a SQL statement, where a column of that name takes precedence (`sql-intellisense.md` §8.3 row 10);
  - parameter defaults.

```sql
CREATE PROCEDURE p_kinds (IN it_types tt_order_type, OUT ev_count INTEGER)
AS BEGIN
  DECLARE lt_orders TABLE (id INTEGER, amount DECIMAL(15, 2));
  DECLARE la_ids INTEGER ARRAY;
  DECLARE lv_count INTEGER;
  DECLARE CURSOR c_orders FOR SELECT id FROM orders;

  IF :lt_orders > 0 THEN                      -- HANA-LINT-407: a table variable in a comparison
    lv_count = :lt_orders;                    -- HANA-LINT-407: a table variable assigned to a scalar
  END IF;
  lv_count = :la_ids;                         -- HANA-LINT-407: an array without an index
  lv_count = ABS(:la_ids) + :lv_count[1];     -- HANA-LINT-407 twice: ABS takes no array, a scalar takes no index
  lv_count = (SELECT COUNT(*) FROM orders);   -- HANA-LINT-407: a query assigned to a scalar
  lt_orders = :lv_count;                      -- HANA-LINT-407: a scalar assigned to a table variable
  lt_ids = UNNEST(:lv_count);                 -- HANA-LINT-407: UNNEST takes an array or a table
  lt_copy = SELECT * FROM :lv_count;          -- HANA-LINT-407: a scalar after FROM
  lv_count = :c_orders;                       -- HANA-LINT-407: a cursor read as a value

  lv_count = RECORD_COUNT(:lt_orders) + CARDINALITY(:la_ids) + :la_ids[1];  -- no finding
  lv_count = (SELECT COUNT(*) FROM :lt_orders) + 1;                         -- no finding: a scalar subquery
  SELECT COUNT(*) INTO ev_count FROM :it_types;                             -- no finding: a named type is unknown without the index
END;
```

## 10. Literal Values

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Data Types" § Typed Constants, "Numeric Data Types", "Character String Data Types", "Binary Data Types", "Datetime Data Types" § Datetime Session Variables, Date Formats, Time Formats, Timestamp Formats, "Data Type Conversion" § Example, "Boolean Data Type", "TO_BOOLEAN Function (Data Type Conversion)"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics; SAP HANA SQLScript Reference for SAP HANA Platform, "Scalar Variables", "Procedure Parameters", "Anonymous Block", "Supported Error Codes" (`ERR_SQL_INS_LARGE_VALUE` 274, `ERR_SQL_INV_DATETIME_VAL` 303, `ERR_SQL_NUM_OUT_OF_RANGE` 307, `ERR_SQL_OVERFLOW_NUMERIC` 314, `ERR_SQL_INV_NUMBER` 339)

A literal that its target type cannot hold fails when the routine runs, often only on the path that reads the variable. `HANA-LINT-408` reports a literal that does not fit its target; `HANA-LINT-409` a literal that fits only through an implicit conversion nobody asked for.

### 10.1 Targets

A literal is the whole value: a literal of §6.3, also with a sign or in parentheses. Any operation, variable or function result is no literal: only its type is checked, by row 11 of §10.3 for a default or an assignment. The target is a `scalar` of a built-in type (§6.2):

| Value | Target type |
| :--- | :--- |
| The default of a `DECLARE` variable, of a header declaration or of a library variable, also `CONSTANT` (`DEFAULT`, `=`, `:=`) | the declared type; one finding for `DECLARE a, b <type> = <literal>` |
| The default of a routine parameter (`DEFAULT`), and the value bound to a parameter of an anonymous block (`=>`) | the parameter's type |
| The value of `<name> = <literal>;` or `<name> := <literal>;` | the type of the variable or parameter |
| The value of `<array>[<index>] = <literal>;` | the element type |
| The value of `<row>.<field> = <literal>;` and `<table>.<column>[<index>] = <literal>;` | the type of the field or column of an inline `ROW (...)` / `TABLE (...)`, or of a table type, table or view of the index (§6.4); for a transition row (`new_row.amount = ...`), the type of the column of the trigger's table |
| A value of an insert into a table variable (§13.2) or a table (§13.4), that of `MERGE INTO` included (§13.5), when every value has its column | the column's type |
| The value of `<column> = <literal>` in the `SET` clause of `UPDATE` or `MERGE INTO` (§13.5) | the column's type |

Not a target: an array, table or row as a whole, a named type, `LIKE` (unless the index gives the column's type, §6.4), `AUTO`, an `INTO` list, an argument of `CALL` (§11 checks its kind and type, not its value), a name that two symbols of one scope share, and every symbol of a routine with `##IF` / `##ifdef` conditional compilation (§9.2).

### 10.2 Facts

<!-- wording: facts -->
| Conversion | What the guides state | Topic |
| :--- | :--- | :--- |
| a number to an integer type, `REAL` or `DOUBLE` | digits after the decimal point are cut off toward 0; a value below the smallest or above the largest value of the type is a numeric overflow | "Data Type Conversion" § Example, "Numeric Data Types" |
| a number to `DECIMAL(p, s)` | digits after the decimal point beyond `s` are rounded; the digits before it cannot be cut | "Data Type Conversion" § Example, "Numeric Data Types" |
| a string to a numeric type | nothing is cut: a string that is no number, and one with decimal places for an integer type, is an invalid number; a number outside the range is an overflow | "Data Type Conversion" § Example |
| a string to a datetime type | parts the target has not are dropped; a value that is no date or time is an invalid `DATE`, `TIME` or `TIMESTAMP` value | "Data Type Conversion" § Example |
| `VARCHAR(n)`, `NVARCHAR(n)`, `ALPHANUM(n)` | `n` is the maximum length: bytes for `VARCHAR` in a declaration, characters for `NVARCHAR` | "Character String Data Types" |
| `VARBINARY(n)`, `BINARY(n)` `[CLOUD]` | `n` is the maximum length in bytes | "Binary Data Types" |
| date strings | `YYYY-MM-DD`, `YYYY/MM/DD`, `YYYY/MM-DD`, `YYYY-MM/DD`, `YYYYMMDD`; year 0001 to 9999, month 1 to 12, day 1 to 31; shorter parts are padded with zeros; `''`, `0000-00-00` and `00000000` are the empty date | "Datetime Data Types" § Date Formats |
| time strings | `HH24:MI:SS`, `HH:MI[:SS][AM\|PM]`, `HH24:MI[:SS]`; minute and second 0 to 59 | "Datetime Data Types" § Time Formats |
| timestamp strings | a date and a time, with up to seven digits of a second's fraction | "Datetime Data Types" § Timestamp Formats |
| session formats | `DATE_FORMAT`, `TIME_FORMAT`, `SECONDDATE_FORMAT` and `TIMESTAMP_FORMAT` replace the default format of a session | "Datetime Data Types" § Datetime Session Variables |

**Read with care**, each in favour of no finding (§1 rule 2):

- **Hour 24.** The `TIME` text allows hours 0 to 24, the table of time formats 0 to 23. Hour 24 is not reported. 2.0 SPS 08 accepts `24:00:00`, and rejects a later time of that hour (303, §7.1).
- **Session formats.** A session may put day and month, or the parts of a time, in another order. A date is reported only when it is none with its second and third part read either way (`'2024-13-45'`, `'2024-02-30'`), a time only when a part is above 59 or no part can be the hour. `'2024-13-12'` (13 December with the parts swapped) is not reported.

  On 2.0 SPS 08 the session format has less to say in SQLScript. A string constant for a datetime variable or parameter is read twice: in the default format when the routine is created, and in the format of the session when it runs. So `'2024-13-12'` always fails, with 303, or 336 as the default of a parameter, also in a branch that never runs. In a SQL statement, an argument and the `INSERT` of a table variable, and through a string variable, only the format of the session counts. Row 12 of §10.3 therefore reads the defaults and the assignments of SQLScript strictly.
- **Strings in SQLScript.** In the default format, 2.0 SPS 08 reads more strings as a date or time than the guides list, and no others than these:

  | Value | Strings |
  | :--- | :--- |
  | date | year, month and day with `-`, `/` or `.` between them, also two different ones, and without leading zeros; `31.01.2024`; `2024-01`; eight digits (`20240131`), six (`202401`) and up to four (`2024`), also with zeros for what is left out (`20240000`, `202400`) |
  | time | `10:30`, `10:30:00`, a fraction after the seconds, `AM` or `PM` after an hour from 1 to 12, `10 PM`; up to six digits |
  | date and time | a date of three parts, a space or `T`, and a time; an offset (`+01:00`), `Z` or spaces may follow |
  | the empty value | `''`, spaces, `0000-00-00` |

  Spaces before a value do not matter; after a date alone they are 303. A `DATE` and a `TIME` take a date with a time and keep their part. A `SECONDDATE` and a `TIMESTAMP` take a date alone, but not a time alone. The check of a time is a little wider than this table: `'10:30:00 '` and `'99'` are 303 and not reported.
- **Typed literals.** `DATE'...'`, `TIME'...'` and `TIMESTAMP'...'` follow the format of the session, too: with `DD.MM.YYYY`, `DATE'2024-02-03'` is 303 on 2.0 SPS 08.

  In an expression of SQLScript 2.0 SPS 08 does not support them at all (`HANA-LINT-428`, §29).
- **Other default formats.** In a SQL statement 2.0 SPS 08 reads the strings of _Strings in SQLScript_, too, while the session keeps the default format. It rejects `02/03/2024`, `03-02-2024` and `Jan 31, 2024` (303). Only a default or an assignment of SQLScript is reported for it, since another format of the session may allow the string in a statement.
- **Length.** The guides give `n` as the maximum length of a string or binary type, but no statement on a SQLScript variable that gets a longer value. On 2.0 SPS 08 the assignment fails with 359 when the routine runs, as a default, from a literal, a variable or `SELECT ... INTO`, spaces at the end included. The default of a parameter fails with 336 when the routine is created, a value for a column with 274. Only a string with more characters than `n` is reported, which is more bytes than `n` in every encoding. The length of a library variable is not checked (rows 6 and 7): its value is kept in a session variable, and "Limitations in the SQLScript Code Analyzer" § Library Variables Not Supported shows a library that assigns a longer string to a `VARCHAR` variable.
- **Scale.** A number with more decimal places than a `DECIMAL(p, s)` target is rounded, so it is not reported. For a string with too many decimal places the guides give one example, with an integer target; a `DECIMAL(p, s)` target is not reported. 2.0 SPS 08 does not round but cuts the digits off, for numbers and strings, in `CAST` and `TO_DECIMAL`, in SQLScript and in an insert: `1.239` gives 1.23, and `-1.235` gives -1.23.
- **Rounding up.** `999.995` for `DECIMAL(5, 2)` may round to a value with one digit more. Only the digits as written are counted. On 2.0 SPS 08 it is 999.99.
- **`BOOLEAN`.** "Boolean Data Type" names the values `TRUE`, `FALSE` and `UNKNOWN`, and says that a client without a boolean type gets 1 and 0. `TO_BOOLEAN` converts `0`, `1` and five strings. Neither SQL Reference says whether a number or a string becomes a `BOOLEAN` without that function, and no conversion table has the type (§7.1). 2.0 SPS 08 rejects `1`, `0` and `'true'` for a `BOOLEAN` variable (1291), column value (266) and default of a parameter or column (336), and `TRUE` for a number (1291); row 1 of §10.3 reports them. `TRUE` for a string works, and so does the odd `INTEGER DEFAULT TRUE` of a table column.
- **Other strings for a date or time.** In a SQL statement, a string with digits that has none of the default shapes (`'31.01.2024'`, `'Jan 31, 2024'`) may fit a session format and is not reported. Neither is a string with spaces around its value.
- **Strings for a number.** The guides do not say what an empty string becomes. On 2.0 SPS 08 spaces around a number do not matter (`' 12 '`), and an empty string, a blank one and `'0x1F'` are 339 for every numeric type. Only `UPDATE ... SET` of a column table takes `'0x1F'` for a `REAL` or `DOUBLE`, which is not reported.

### 10.3 `HANA-LINT-408` — Literal Does Not Fit the Declared Type

- **Trigger:** a literal for a target of §10.1 in one of the rows below, and any other value in row 11.
- **Severity:** `error`.
- **Span:** the literal or value.

| # | Target | Literal | Reported when | Message |
| :--- | :--- | :--- | :--- | :--- |
| 1 | any | any | the conversion catalog (§7.3) gives `none` or `explicit` for the literal's type and the target on every target platform | `Cannot assign TIME'10:30:00' to a DATE target: SAP HANA does not convert TIME to DATE.` / `Cannot assign 1 to a BOOLEAN target: SAP HANA converts a number to BOOLEAN only with CAST or a conversion function.` The reasons are those of §7.3. |
| 2 | numeric | a string | it is no number: not `[+-] <digits> [. <digits>] [E [+-] <digits>]`, with or without spaces around it. An empty or blank string and one that starts with `0x` count only while `[XSC]`, `[XSA]` or `[HDI]` is a target | `'many' is no number and cannot become INTEGER.` |
| 3 | `TINYINT`, `SMALLINT`, `INTEGER`, `BIGINT` | a string | it is a number with decimal places | `'12.5' has decimal places and cannot become INTEGER: a string converts to an integer type only as a whole number.` |
| 4 | `TINYINT`, `SMALLINT`, `INTEGER`, `BIGINT`, `DOUBLE` | a number, or a string that is one | its value without the decimal places is outside the limits of the type (§7.1) | `300 is outside the range of TINYINT (0 to 255).` |
| 5 | `DECIMAL(p, s)` | a number, or a string that is one | it has more than `p - s` digits before the decimal point | `12345.6 has 5 digits before the decimal point, and DECIMAL(5, 2) holds 3.` |
| 6 | a character type with a length | a string | it has more characters than the length | `'ABCD' has 4 characters, and VARCHAR(3) holds 3.` |
| 7 | a binary type with a length | a binary string | it has more bytes than the length | `X'0011223344' has 5 bytes, and VARBINARY(4) holds 4.` |
| 8 | `DATE`, `SECONDDATE`, `TIMESTAMP`; any target for `DATE'...'` and `TIMESTAMP'...'` | a string or typed literal in a date shape, alone or before a time | the date is none (§10.2) | `'2024-13-45' is no valid date and cannot become DATE.` / `DATE'2024-13-45' is no valid date.` |
| 9 | `TIME`, `SECONDDATE`, `TIMESTAMP`; any target for `TIME'...'` and `TIMESTAMP'...'` | a string or typed literal in a time shape, alone or after a date | the time is none (§10.2) | `'10:75:00' is no valid time and cannot become TIME.` |
| 10 | a datetime type | a string without a digit that is not empty | always | `'tomorrow' holds no date or time and cannot become DATE.` |
| 11 | any, of a default or an assignment of SQLScript | a value of a known type (§8) that is no literal | its type does not convert to that of the target (§7.3) | `Cannot assign a DATE value to an INTEGER target: SAP HANA does not convert DATE to INTEGER.` |
| 12 | a datetime type, of a default or an assignment of SQLScript, while `[XSC]`, `[XSA]` or `[HDI]` is a target | a string | it is none of _Strings in SQLScript_ (§10.2). A string in the shape of rows 8 – 10 gets their message | `'02/03/2024' is in no format that SQLScript reads as DATE. Write it as YYYY-MM-DD.` |

- A number is read exactly, without floating-point arithmetic: `9223372036854775808` is one above the largest `BIGINT`. A hexadecimal number (`0x1F`) is a whole number.
- Shapes of rows 8 and 9: a date is `<y>-<m>-<d>` with `-` or `/` and one to four, one to two and one to two digits, or eight digits; a time is `<h>:<m>[:<s>[.<fraction>]]` with an optional `AM` / `PM`; a timestamp is a date, a space or `T`, and a time.
- Row 11 is that of `HANA-LINT-412` for a column (§13.3) and of `HANA-LINT-410` for an argument (§11.4).
- **Not reported:** the cases of §10.2; decimal places that a `DECIMAL(p, s)` target cuts off, since `DECLARE rate DECIMAL(5, 2) = 1.005` is valid and common; a literal of the target's own family that fits; `NULL`; a number for a floating-point `DECIMAL`, `SMALLDECIMAL` or `REAL` target, whose limits the guides do not give as values; a string for a `VARCHAR` or `NVARCHAR` target without a length; a pair of types the catalog does not hold (`undefined`, §7.3).

### 10.4 `HANA-LINT-409` — Implicit Conversion of a Literal

- **Facts:** the conversion tables convert a character string to every numeric type when the value is valid, and every numeric type to a character string (§7.2). The conversion happens when the routine runs.
- **Trigger:** a literal for a target of §10.1 that `HANA-LINT-408` does not report, and that is
  1. a string that is a number, without spaces around it, for a numeric target; or
  2. a number for a character string target.
- **Severity:** `hint`. **Default:** off: the code is valid, and a quoted number or a bare number is sometimes written on purpose. `"hanasql.analyze.rules": { "HANA-LINT-409": "hint" }` (or any severity) turns it on.
- **Span:** the literal.
- **Message:** `'12' is a string: SAP HANA converts it to INTEGER when the routine runs. Write the number without quotes.` (1); `12 is a number: SAP HANA converts it to a string for NVARCHAR(10). Write it in quotes if a string is meant.` (2)
- **QuickFix:** `Remove the quotes: 12` (preferred), for case 1 when the value is one string token: the token, with an `N` prefix, is replaced by its number. Case 2 has no QuickFix: whether the string should read `12` or `12.0` is not certain.
- **Not reported:** a string for a datetime target, which is the usual way to write a date; a string that `HANA-LINT-408` reports.

```sql
CREATE PROCEDURE p_defaults (IN iv_limit TINYINT DEFAULT 300)  -- HANA-LINT-408: outside 0 to 255
AS BEGIN
  DECLARE lv_qty INTEGER DEFAULT 'many';            -- HANA-LINT-408: no number
  DECLARE lv_day DATE DEFAULT '2024-13-45';         -- HANA-LINT-408: no valid date
  DECLARE lv_rate DECIMAL(5, 2) DEFAULT 12345.6;    -- HANA-LINT-408: 5 digits before the decimal point
  DECLARE lv_code VARCHAR(3) DEFAULT 'ABCD';        -- HANA-LINT-408: 4 characters
  DECLARE lc_noon CONSTANT DATE = TIME'12:00:00';   -- HANA-LINT-408: TIME does not convert to DATE
  DECLARE lv_step INTEGER = '10';                   -- HANA-LINT-409, when turned on. QuickFix: Remove the quotes: 10
  DECLARE lv_label NVARCHAR(10) = 42;               -- HANA-LINT-409, when turned on
  DECLARE la_codes NVARCHAR(2) ARRAY;

  la_codes[1] = 'ABC';                              -- HANA-LINT-408: 3 characters for NVARCHAR(2)
  lv_qty = -2147483649;                             -- HANA-LINT-408: below the smallest INTEGER
  lv_rate = 999.994;                                -- no finding: the decimal places are cut off
  lv_day = '2024-02-29';                            -- no finding
  lv_qty = :lv_day;                                 -- HANA-LINT-408: DATE does not convert to INTEGER
  lv_day = '02/03/2024';                            -- HANA-LINT-408: no format that SQLScript reads
  lv_qty = '';                                      -- HANA-LINT-408: no number
END;
```

## 11. CALL Arguments

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CALL" § Syntax Elements, "CALL: Internal Procedure Call", "CALL with Named Parameters", "Procedure Parameters", "Default Values for Parameters", "DEFAULT EMPTY for Tabular Parameters", "Any Table Type Parameter", "Library Members" § Syntax, § Access Mode, § Resolving Unqualified Names, "Supported Error Codes" (`ERR_SQLSCRIPT_WRONG_PARAMS` 1281, `ERR_SQLSCRIPT_OUT_PARAM_VAR` 1282); SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics

A procedure that calls another one with arguments that do not fit fails when SAP HANA creates the caller; a script fails at that `CALL` when it runs. `HANA-LINT-410` compares a `CALL` with the parameter list of the called procedure when the same file declares it, or when the workspace schema index (`workspace-index.md`) holds it.

### 11.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| An argument binds to the parameter at its position, or to the parameter it names with `<parameter> => <value>`; named arguments may come in any order | "CALL with Named Parameters" |
| An `IN` parameter takes a variable of the caller, a literal or an expression; an `IN` table parameter also a table or view name | "CALL", "CALL: Internal Procedure Call" |
| An `OUT` or `INOUT` parameter takes a variable of the caller, which the call binds (a new name binds a new table variable); a client call passes `?` | "CALL: Internal Procedure Call", "CALL" |
| `INOUT` takes scalar values only | "Procedure Parameters" |
| A default (`DEFAULT <value>`) is allowed for `IN` parameters only; `DEFAULT EMPTY` for table `IN` and `OUT` parameters. A parameter with a default may be left out | "Default Values for Parameters", "DEFAULT EMPTY for Tabular Parameters" |
| SAP HANA rejects a call with the wrong number or types of parameters (`ERR_SQLSCRIPT_WRONG_PARAMS`) and an output that is no variable (`ERR_SQLSCRIPT_OUT_PARAM_VAR`) | "Supported Error Codes" |
| A library member is called as `[<schema>.]<library>:<member>(...)`, where `<library>` is the library or the alias of a `USING <library> AS <alias>;` at the start of the body; `CALL` calls a member procedure | "Library Members" § Syntax |
| A `PRIVATE` member cannot be called from outside its library | "Library Members" § Access Mode |
| An unqualified name in a library resolves to a member of the library first, then to an object of the library's schema | "Library Members" § Resolving Unqualified Names |

**Read with care**, each in favour of no finding (§1 rule 2):

- **Left out by position.** "Default Values for Parameters" uses the defaults through named arguments only. A positional call that leaves out trailing parameters which all have a default is not reported. 2.0 SPS 08 accepts it, for a procedure and a function, and rejects one that leaves out a parameter without a default (1281).
- **Positional and named in one call.** The guides show either form, never both. In a call that mixes them only the named arguments are bound (§11.2), and only rows 1, 3 and 4 of §11.4 apply. 2.0 SPS 08 accepts positional arguments before named ones and binds them from the left. A named argument for a parameter that is bound already is 1281, and a positional one after a named one 257. Functions do the same.
- **`:<name>` for an output.** "Any Table Type Parameter" passes `:ott` to an `OUT` table parameter. A `:<name>` is no finding of row 5 for any mode.

### 11.2 The Called Procedure

A `CALL <name>(...)`, and a call written without `CALL` (`app.p_load(:a, lt_out);`), in a routine body names its procedure by a reference (`workspace-index.md` §3.2) or as a library member (§11.1). One lookup serves every rule that reads the callee: `HANA-LINT-410`, the writes of `HANA-LINT-401` – `403` (§3), the kinds of `HANA-LINT-407` (§9.2), the `:<name>` arguments of `HANA-LINT-004` and `007` and row 7 of `HANA-LINT-008` (`performance-rules.md`).

**A procedure of the file comes first.** For a call that is no library member call: when a procedure of the file has the call's last name part (`p_load` matches `"P_LOAD"`, not `"p_load"`), the file decides, and the index is not read. In a library member, the member procedures of the file come before its other procedures. The callee is known when exactly one of them matches:

- a `CREATE PROCEDURE` or headerless HDI `PROCEDURE` with SQLScript body;
- with the same schema when both the call and the declaration name one; a call with a schema of a procedure declared without one, or the reverse, is unknown;
- whose parameter list the resolver reads in full, without a name given twice (`HANA-LINT-404`), and without `##IF` / `##ifdef` conditional compilation in the routine.

**Then the workspace schema index** (`workspace-index.md` §4.4), when the analysis has it. The reference is the call's last name part with the part before it as schema (`<database>.` ignored); a library member call names its library by the alias of a `USING` statement of the calling routine, else by the name before `:` with the schema written before it. In the block of an `SQL FUNCTION`, the `USING` statements of the routine around it count. The callee is known when:

- the reference matches at least one object of the index, the analyzed document's own objects not counted (the text itself is read first);
- every match, followed through synonyms (`workspace-index.md` §3.3), ends at a `procedure`; for a library member call, at a `library` with exactly one member of that name, a `PUBLIC` procedure or one without access mode;
- every such procedure has the same parameter list (names, modes, types as written, defaults), read in full (`workspace-index.md` §2.3, `parametersComplete`).

Unknown, and silent: a match that is a synonym the index does not resolve, a table, a function or another kind; two matches with different parameter lists; a `PRIVATE` member; a member of a library that the analyzed file declares itself (a `LIBRARY` of a script is not in the index); a library member call inside a library; and every call without the index (the command line and tests, or `hanasql.sql.workspaceIndex` `false`).

A parameter's kind and type are those of its declaration (§6.2, §9.2): a built-in scalar type, `<type> ARRAY`, `TABLE (...)`, `TABLE LIKE ...`, `TABLE (...)` with `...` (any table type), a named type that the index resolves to a table type (§6.4). Any other named type is unknown. A parameter of the index is typed from its type text by the same rules. A table variable that the call binds to an `OUT` table parameter takes the parameter's columns (§6.2).

`HANA-LINT-410` checks a call of a known procedure in a routine body, except a call in a member routine of a `LIBRARY` body and a call in a routine with `##IF` / `##ifdef` conditional compilation (§9.2). A top-level `CALL` of a script, which a client sends, follows §11.5. A call with an empty argument (`p(1, , 2)`) is left to the syntax check. A call of a function is not a `CALL`.

### 11.3 Arguments

| Argument | Form | Kind and type |
| :--- | :--- | :--- |
| `?` | a parameter marker | not checked |
| `lv_x`, `"lv_x"` | a bare name | the symbol the resolver links (§9.2); for an `IN` parameter not checked: the name may be a table or view |
| `:lv_x` | a reference | the symbol it names (§9.2) |
| anything else: a literal, an expression, a function call | a value | its kind and type by §8 |

### 11.4 `HANA-LINT-410` — Argument Does Not Fit the Parameter

- **Trigger:** a call of §11.2 in one of the rows below.
- **Severity:** `error`.

| # | Finding | Span | Message |
| :--- | :--- | :--- | :--- |
| 1 | More arguments than parameters | from the first argument too many (its name, for a named one) to the last argument | `p_load has 2 parameters, and this call passes 3 arguments.` |
| 2 | A parameter without a default that no argument binds: by position, one after the last argument; by name, one that no argument names | the procedure name | `p_load needs a value for 'ev_total': the parameter has no default.` / `... for 'iv_to' and 'ev_total': the parameters have no default.` |
| 3 | A named argument the procedure does not have | the name before `=>` | `p_load has no parameter 'iv_from'.` |
| 4 | A named argument given twice | the second name | `'iv_id' is given twice in this call of p_load.` |
| 5 | A value (§11.3) for an `OUT` or `INOUT` parameter | the value | `OUT parameter 'ev_total' of p_load needs a variable that receives its value, not 42.` |
| 6 | A kind that does not fit: a table variable or table value for a scalar or array parameter, a scalar or array for a table parameter, an array for a scalar parameter or the reverse (unless the conversion catalog converts one to the other on a target platform, §9.4 row 6) | the argument without `:` | `'lt_orders' is a table variable, and parameter 'iv_customer' of p_load takes a scalar value (INTEGER).` / `'lv_count' is declared as INTEGER, and parameter 'et_orders' of p_load takes a table.` / `This argument is a scalar value (DATE), and parameter 'it_dates' of p_load takes an array.` |
| 7 | A scalar type that does not convert: for an `IN` parameter from the argument's type to the parameter's, for an `OUT` parameter from the parameter's type to the variable's, for `INOUT` either way; the conversion catalog (§7.3) gives `none` or `explicit` on every target platform | the argument without `:` | `Cannot pass a TIME value to parameter 'iv_from' of p_load, which is declared as DATE: SAP HANA does not convert TIME to DATE.` / `OUT parameter 'ev_time' of p_load is declared as TIME, and 'lv_start' is declared as TIMESTAMP: SAP HANA does not convert TIME to TIMESTAMP.` The reasons are those of §7.3. |

The procedure name and an argument are shown as the call writes them (an argument cut after 40 characters), a parameter name as its declaration writes it. One argument gets at most one finding, the first of rows 5, 6 and 7. Row 5 for an `INOUT` parameter names `INOUT`. A value with a family only is named by it in row 7: `Cannot pass a numeric value to parameter 'iv_open' of p_load, ...`.

- **Not reported:** a call that §11.2 does not check; the cases of §11.1 *Read with care*; a symbol or value of an unknown kind or type, and a pair the conversion catalog does not hold (`undefined`, §7.3); a literal's value (a number outside the range of an `IN` parameter's type is not checked, nor a date string, which the format of the session decides); what an `OUT` parameter converts less than an assignment (§7.5); a cursor as an argument; an array parameter's element type.

```sql
CREATE PROCEDURE p_load (IN iv_customer INTEGER, IN iv_from DATE DEFAULT CURRENT_DATE,
                         OUT et_orders TABLE (id INTEGER, amount DECIMAL(15, 2)), OUT ev_total DECIMAL(15, 2))
AS BEGIN
  et_orders = SELECT id, amount FROM orders WHERE customer = :iv_customer AND created >= :iv_from;
  SELECT SUM(amount) INTO ev_total FROM :et_orders;
END;

CREATE PROCEDURE p_main (IN iv_customer INTEGER)
AS BEGIN
  DECLARE lv_count INTEGER;
  DECLARE lv_total DECIMAL(15, 2);
  DECLARE lv_day DATE = CURRENT_DATE;
  DECLARE lv_time TIME = CURRENT_TIME;
  CALL p_load(:iv_customer, :lv_day, lt_orders);                   -- HANA-LINT-410: ev_total needs a value
  CALL p_load(:iv_customer, :lv_day, lt_orders, lv_total, 1);      -- HANA-LINT-410: 5 arguments for 4 parameters
  CALL p_load(iv_customer => 1, iv_from => :lv_time, et_orders => lt_orders, ev_total => lv_total);  -- HANA-LINT-410: TIME to DATE
  CALL p_load(iv_customer => 1, iv_customer => 2, et_orders => lt_orders, ev_total => lv_total);  -- HANA-LINT-410: given twice
  CALL p_load(:iv_customer, :lv_day, lv_count, 0);                 -- HANA-LINT-410 twice: a scalar for et_orders, 0 for ev_total

  CALL p_load(iv_customer => :iv_customer, et_orders => lt_orders, ev_total => lv_total);  -- no finding: iv_from has a default
  CALL p_load(:iv_customer, '2024-01-31', lt_orders, lv_total);    -- no finding: a string converts to DATE
  CALL p_other(lv_count, 1);                                       -- no finding: no file of the workspace declares it
END;
```

### 11.5 Top-Level Calls of a Script

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CALL Statement (Procedural)" § Syntax, § Syntax Elements (`<proc_param>`, `WITH OVERVIEW`, `<sqlscript_lib_member>`); SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topic; SAP HANA Client Interface Programming Reference, "Substitution Variables"

A `CALL` that stands as a statement of its own in an `.sql` script is sent by a client (SQL console, SAP HANA HDBSQL, a program). SAP HANA rejects the same wrong arguments there as in a routine, when the statement runs.

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| A client's call: `CALL <name>(<arguments>) [WITH HINT (...)] [ASYNC \| WITH OVERVIEW]`, or `CALL [<schema>.]<library>:<member>(<arguments>)` for a library member procedure | "CALL Statement (Procedural)" § Syntax |
| An argument is a name, a literal or an expression. An `IN` table parameter takes a table or view; a table `OUT` parameter takes `?` | "CALL Statement (Procedural)" § `<proc_param>` |
| With `WITH OVERVIEW`, an output parameter takes an existing table, which receives the rows, or `NULL`, which makes a temporary table | "CALL Statement (Procedural)" § `WITH OVERVIEW` |
| SAP HANA HDBSQL replaces `&<name>` and `&&<name>` (also `&1`, `&2` by position) in a statement before it sends it | "Substitution Variables" |

**Statements.** The top-level statements of an `.sql` file (language `hanasql` or `sql`, not the SQL of a Classic view), split as the index splits a script (`workspace-index.md` §2.10): a routine, trigger or `DO` block is one statement, and so is a query with the blocks of its `SQL FUNCTION`s. The calls in them follow §11.2. A statement whose first word is `CALL` is a top-level call when it reads as `CALL <name>(...)` with the `)` that closes its `(` in the statement; what follows the `)` is not read, except `WITH OVERVIEW`. `<name>` is one to three name parts, the last one plain or `<library>:<member>` (a word, or a delimited library glued to `:<member>`).

**The called procedure.** The workspace schema index alone, by the lookup of §11.2 (no `USING` alias at the top level), with two additions:

- **The current schema.** After a top-level `SET SCHEMA <s>` before the call, a name without a schema stands for an object of `<s>`: it matches only objects of the index with schema `<s>`, `PUBLIC`, or none (an HDI object, whose container schema the index does not know). Before any `SET SCHEMA` the current schema is unknown, and the name matches every schema, as in §11.2.
- **Names the script changes.** A call stays silent when the script creates, alters, drops or renames an object of the callee's name, of any kind, whether before or after the call (a script may be run again from its start): a `CREATE`, `ALTER`, `DROP` or `RENAME` at the top level, in a routine body, or in a string that holds one (dynamic SQL). The name is compared by its last part after `::`, case ignored; for a library member call, the library's name. A procedure or library that the script creates is thus never the callee, unlike in a routine body (§11.2, *a procedure of the file comes first*).

Without the index every top-level call is unknown (the command line and tests, or `hanasql.sql.workspaceIndex` `false`).

**Not checked:** a call with an empty argument (`p(1, , 2)`), and a call with a client's placeholder: a token that starts with `&` or `$`, or a `{`, outside strings and delimited names (`&id`, `&&id`, `&1`, `${id}`). A placeholder may stand for several arguments.

**Arguments.** In place of §11.3:

| Argument | Form | Checked |
| :--- | :--- | :--- |
| `?` | a parameter marker | no |
| `orders`, `"ORDERS"`, `sales.orders`: one to three name parts, none a reserved word | a name: a table or view for an `IN` parameter, a target table with `WITH OVERVIEW` | no |
| `:id`, `:"ID"` | a named parameter that some clients bind | no |
| anything else: a literal, an expression, a function call | a value | its kind and type by §8 |

Rows 1 – 4 of §11.4 apply as in a routine. Rows 5 – 7 apply to values only; row 5 not to `NULL` for an `OUT` parameter of a call `WITH OVERVIEW`. Messages and spans are those of §11.4, except that row 5 names the parameter marker: `OUT parameter 'et_orders' of "app::get_orders" needs a parameter marker (?) that receives its value, not 0.`

```sql
-- get_orders.hdbprocedure, another file of the workspace
PROCEDURE "app::get_orders" (IN iv_id BIGINT, IN iv_from DATE DEFAULT CURRENT_DATE, OUT et_orders TABLE (id BIGINT))
AS BEGIN
  et_orders = SELECT id FROM orders WHERE id = :iv_id AND created >= :iv_from;
END

-- check.sql
CALL "app::get_orders"(iv_key => 7, et_orders => ?);    -- HANA-LINT-410 twice: no parameter iv_key; iv_id needs a value
CALL "app::get_orders"(7, CURRENT_DATE, ?, 1);          -- HANA-LINT-410: 4 arguments for 3 parameters
CALL "app::get_orders"(7, CURRENT_DATE, 0);             -- HANA-LINT-410: 0 for OUT parameter et_orders
CALL "app::get_orders"(7, CURRENT_TIME, ?);             -- HANA-LINT-410: TIME to DATE

CALL "app::get_orders"(iv_id => 7, et_orders => ?);     -- no finding: iv_from has a default
CALL "app::get_orders"(?, ?, ?);                        -- no finding: parameter markers
CALL "app::get_orders"(&id, ?);                         -- no finding: a substitution variable
CALL "app::get_orders"(7, '2024-01-31', NULL) WITH OVERVIEW;  -- no finding: NULL makes a temporary table
```

## 12. Function Arguments

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform and SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the topic of each function (§ Syntax, § Syntax Elements), "Data Type Conversion" § Implicit type conversion; SAP HANA SQLScript Reference for SAP HANA Platform, "Supported Error Codes" (`ERR_SQL_FEW_ARGUMENT` 292, `ERR_SQL_INV_ARGUMENT` 293, `ERR_SQL_INV_NUM_ARG_FUNC` 316); SAP HANA Cloud, the same topics

SAP HANA converts an argument to the type a function expects when a conversion exists, and rejects a call when none does or when the number of arguments is wrong. `HANA-LINT-411` compares a call of a built-in function with the signatures and parameter types of `builtin-functions.json`.

### 12.1 Parameter Types in the Catalog

Every argument `<name>` of a signature of a `SYS` entry of kind `function`, `aggregate` or `window` has a `params` entry with `accepts` (`SPEC_RULES.md` §C.1), a list of:

| Element | The argument may be |
| :--- | :--- |
| a type name or synonym of the conversion catalog (`INTEGER`, `TIMESTAMP`, `VARBINARY`, `ST_GEOMETRY`) | a value of that type |
| a family of §6.1 (`numeric`, `character`, `binary`, `datetime`, `lob`, `spatial`, `vector`, ...) | a value of any type of the family |
| `TABLE`, `ARRAY` | a table variable, an array (§9.3) |
| `any`, alone | a value of any type: the guide allows any type or does not say, or the argument is a clause (`<window_specification>`, `<order_by_clause>`). A table or an array is named as `TABLE` or `ARRAY` where a parameter takes one (§9.3) |

The list is taken from the function's topic: the types it names (`ADD_NANO100`: a `TIMESTAMP`; `BITAND`: an `INTEGER` or a `VARBINARY`), else the kind of value it names (a number, a string, a date), else `any`. A conversion function (`TO_DATE`, `TO_TIMESTAMP`, ...) takes `any` for the value it converts: `TO_TIMESTAMP(<time>)` is the guides' way to turn a `TIME` into a `TIMESTAMP`. The free-text `type` stays for hover and signature help; `HANA-LINT-407` reads `TABLE` and `ARRAY` from `accepts`, and from `type` where a parameter has no `accepts`. `test/function-rules.test.ts` fails when an argument has no `accepts`, or when an element is no type, synonym or family of `type-conversions.json`, `TABLE`, `ARRAY` or `any` (alone).

### 12.2 Signatures

A signature is **countable** when the text between its parentheses has only argument placeholders (`<name>`, `'<name>'`), `,`, optional brackets `[ ... ]`, and a repeat (`...`, `{, <name>}...`), with a `,` between any two placeholders. Its smallest number of arguments counts the placeholders outside brackets; its largest is unbounded with a repeat or a placeholder whose name ends in `_list` (`COALESCE(<expression_list>)`, one or more arguments), else all placeholders. Anything else (a keyword such as `FROM`, `AS`, `DISTINCT`, `ORDER BY`; `|`; `*`; two placeholders without a `,`) makes the signature not countable, and every signature of the name must be countable for a count or a position to be certain. Text after the closing parenthesis (`<window_specification>`) does not count.

### 12.3 Calls

A call `<NAME>(<args>)` in a routine body is checked when `<NAME>` is written without a qualifier, is the name of `SYS` entries of the kinds `function`, `aggregate` and `window` only, and no routine of the file has that name. Not a call: a name after `.`, `:`, `NEW`, `CALL` or `AS`, a table position (`INSERT INTO log (...)`, `sql-intellisense.md` §8.3), and a declared type (`DECLARE lv NCHAR(10)`). A call with an empty argument, or with a top-level word of the catalog's `reserved` role between its parentheses (`COUNT(DISTINCT x)`), is not counted. Arguments are split at top-level commas.

### 12.4 `HANA-LINT-411` — Function Argument Does Not Fit

- **Trigger:** a call of §12.3 in one of the rows below.
- **Severity:** `error`.

| # | Finding | Span | Message |
| :--- | :--- | :--- | :--- |
| 1 | A number of arguments that no signature of the name takes | the function name | `ROUND takes 1 to 3 arguments, and this call passes 4.` / `ADD_DAYS takes 2 arguments, ...` / `GREATEST takes at least 1 argument, ...` / `RANK takes no arguments, ...` |
| 2 | A scalar argument of a known type (§8) that converts to none of the types its parameter accepts: the conversion catalog (§7.3) gives `none` or `explicit` for every accepted type, on every target platform | the argument | `ADD_NANO100 takes TIMESTAMP as <time>, and this value is TIME: SAP HANA does not convert TIME to TIMESTAMP.` |

Row 2 reads the parameter at the argument's position in every signature (§9.3: alternatives at one position, a repeat covers every later position), and only when every signature is countable. A family stands for each of its types; a value with only a family (a number literal) is checked against each type of its family and reported only when every pair fails: `DAYS_BETWEEN takes TIMESTAMP as <date_1>, and this value is a number: SAP HANA converts a number to TIMESTAMP only with CAST or a conversion function.` Tables, arrays and cursors are `HANA-LINT-407`'s.

- **Not reported:** a parameter with `any`, `TABLE` or `ARRAY`; a pair the conversion catalog does not hold (`undefined`); `NULL`; an argument of unknown type (a column the index does not settle, §8.2; a subquery; a parameter marker); a call of §12.3 that is not checked; a literal's value (a string for a `DATE` parameter is not read as a date).

```sql
DO BEGIN
  DECLARE lv_time TIME = CURRENT_TIME;
  DECLARE lv_day DATE = CURRENT_DATE;
  DECLARE lv_n DECIMAL(10, 2) = 12.345;
  DECLARE lv_stamp TIMESTAMP;
  lv_n = ROUND(:lv_n, 2, ROUND_HALF_UP, 1);        -- HANA-LINT-411: 4 arguments, ROUND takes 1 to 3
  lv_stamp = ADD_NANO100(:lv_time, 10);            -- HANA-LINT-411: TIME does not convert to TIMESTAMP
  lv_n = LENGTH('abc', 2);                         -- HANA-LINT-411: LENGTH takes 1 argument
  lv_stamp = ADD_NANO100(:lv_day, 10);             -- no finding: DATE converts to TIMESTAMP
  lv_n = ABS(:lv_day);                             -- HANA-LINT-411: DATE converts to no numeric type
  lv_stamp = TO_TIMESTAMP(:lv_time);               -- no finding: a conversion function takes any value
END;
```

## 13. Inserts

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQL DML Statements on Table Variables", "Modifying the Content of Table Variables" § Inserting Data Records into Table Variables, "Supported Error Codes" (`ERR_SQL_INV_COLUMN` 260, `ERR_SQL_MANY_VALUES` 269, `ERR_SQL_FEW_VALUES` 270, `ERR_SQL_DPLC_COLUMN` 272, `ERR_SQL_INS_LARGE_VALUE` 274); SAP HANA SQL Reference Guide for SAP HANA Platform, "INSERT Statement (Data Manipulation)" § Syntax Elements, "UPSERT Statement (Data Manipulation)" § Syntax, § Description, "REPLACE Statement (Data Manipulation)", "UPDATE Statement (Data Manipulation)" § `<from_clause>`, § `<set_clause>`, § Examples, "MERGE INTO Statement (Data Manipulation)" § `<when_matched_clause>`, § `<when_not_matched_clause>`, "CREATE TABLE Statement (Data Definition)" § `<col_gen_as_ident>`, § `<col_calculated_field>`, § HIDDEN, "CREATE TRIGGER Statement (Data Definition)"; SAP HANA Cloud, the same topics

§13.1 – §13.3 are the inserts into table variables, §13.4 those into tables, §13.5 the values of `UPDATE` and `MERGE INTO`.

A row added to a table variable must match its columns, like a row added to a table. `HANA-LINT-412` compares the values of an insert with the columns of the table variable when the typer knows them (§6.2, §6.4, §6.5): from a `TABLE (...)` declaration, a table type or `TABLE LIKE`, or from what binds the variable: a query, another table variable, or a `CALL` with an `OUT` table parameter. A literal that the column's type cannot hold is `HANA-LINT-408`'s, a literal that needs an implicit conversion `HANA-LINT-409`'s (§10.1).

### 13.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| `INSERT`, `UPDATE` and `DELETE` take a table variable as their table, written with `:`; the statements have the syntax of the statements on tables | "SQL DML Statements on Table Variables" |
| `INSERT INTO <table> [( <column_list> )] VALUES ( <expression> [, ...] )` adds one row; a column list gives the columns in the order of the values, and without one the row has a value for every column in the table's order | "INSERT Statement (Data Manipulation)" |
| `:<table_variable>.INSERT(( <value> [, ...] ) [, <index>])` adds one row, at `<index>` or at the end | "Modifying the Content of Table Variables" |
| `:<table_variable>.( <column> [, ...] ).INSERT(( <value> [, ...] ) [, <index>])` gives values for the listed columns only; the other columns are `NULL` | "Modifying the Content of Table Variables" |
| SAP HANA rejects an invalid column name (`ERR_SQL_INV_COLUMN`), too many values (`ERR_SQL_MANY_VALUES`), not enough values (`ERR_SQL_FEW_VALUES`), a column named twice (`ERR_SQL_DPLC_COLUMN`) and a value too large for its column (`ERR_SQL_INS_LARGE_VALUE`) | "Supported Error Codes" |
| A table variable's declaration may carry `NOT NULL` and `PRIMARY KEY` constraints, which the DML statements check | "SQL DML Statements on Table Variables" § Constraints |

**Read with care**, in favour of no finding where the guides leave it open (§1 rule 2):

- **Operator without a column list.** The topic gives `:<table_variable>.INSERT((...))` one value per column, and leaves columns out only through a column list. A row with fewer values is reported as for `INSERT`.
- **Constraints.** A `NULL` for a `NOT NULL` column and a repeated primary key fail only when the routine runs, with the data; they are not checked.

### 13.2 Inserts

The resolver records an insert into a table variable (`SqlScriptTableInsert`) for:

| Written | Columns of the row |
| :--- | :--- |
| `INSERT INTO :<name> VALUES ( <values> )` | every column of the table variable, in its order |
| `INSERT INTO :<name> ( <columns> ) VALUES ( <values> )` | the listed columns |
| `:<name>.INSERT(( <values> ) [, <index>])` | every column |
| `:<name>.( <columns> ).INSERT(( <values> ) [, <index>])` | the listed columns |

The values are split at top-level commas. Each value goes into the column at its position, when the numbers agree and the column list names only columns of the table variable, each once. Without a column list, the order of the columns must be certain (§6.4): it is not for a CDS entity, so only the number of the values is checked there.

Not an insert of values, and not checked: `INSERT INTO :<name> <subquery>`, `:<name>.INSERT(:<other>)` (a table variable), `UPSERT`, `REPLACE` and `MERGE`, and a column list with an item that is no single name. An insert into a table is §13.4.

### 13.3 `HANA-LINT-412` — Insert Does Not Fit the Table

- **Trigger:** an insert of §13.2 into a table variable whose columns are known (§6.2, §6.4, §6.5), in one of the rows below.
- **Severity:** `error`; row 7 is a `warning`.

| # | Finding | Span | Message |
| :--- | :--- | :--- | :--- |
| 1 | A column of the column list that the table variable does not have | the column | `Table variable 'lt_orders' has no column amt.` |
| 2 | A column the column list names twice | the second name | `Column id is named twice in this insert into 'lt_orders'.` |
| 3 | More values than the table variable has columns, or than the column list names | from the first value too many to the last | `Table variable 'lt_orders' has 2 columns, and this insert gives 3 values.` / `The column list names 1 column, and this insert gives 2 values.` |
| 4 | Fewer values | the value list | the same |
| 5 | A value of a known scalar type (§8) that is no literal, where the conversion catalog (§7.3) gives `none` or `explicit` from its type to the column's on every target platform | the value | `Cannot insert a TIME value into column CREATED of 'lt_orders', which is declared as DATE: SAP HANA does not convert TIME to DATE.` The reasons are those of §7.3. Silent: a `CLOB` or `NCLOB` value that names a variable, which a statement converts to more types than an assignment (§7.5). |
| 6 | Tables only (§13.4): a query that returns more or fewer columns than the table has, or than the column list names | the first `SELECT` of the query | `"app::orders" has 3 columns, and this query returns 2.` / `The column list names 2 columns, and this query returns 3.` |
| 7 | `SET` only (§13.5): a column that one `SET` clause sets again | the second name | `Column weight is set twice in this SET clause.` |

A column is shown as the column list writes it, else by its normalized name (§6.4). An insert with a finding of row 1 or 2 gets none of rows 3 and 4, and an insert with a finding of rows 1 – 4 gets none of row 5, nor of `HANA-LINT-408` / `409`: its values have no certain columns.

- **Not reported:** the cases of §13.2; a table variable whose columns are not known: an implicit table variable whose columns are not certain (§6.5), a named type or a `TABLE LIKE` that neither the index nor the text resolves (§6.4), a list of columns known in part (§6.4: a view with a `*` over a source that is not known in full, a CDS view with an item that may be a structure or an association, a CDS entity with an extension, an element of a type that the index does not know or an association whose foreign key it does not know), the any table type `TABLE (...)`; a symbol that two symbols of one scope share, a routine with `##IF` / `##ifdef` conditional compilation (§9.2); a value of unknown type, `NULL`, a pair the conversion catalog does not hold (`undefined`); a column of unknown type (a view column without a type, §6.4); the type of a value without a column list when the order of the columns is not certain (§13.2); the constraints of §13.1.

```sql
-- Another file: TYPE "app::tt_orders" AS TABLE (id INTEGER, created TIME)
PROCEDURE "app::p_stage" (IN iv_id INTEGER)
AS BEGIN
  DECLARE lt_orders TABLE (id INTEGER, created_on DATE);
  DECLARE lt_typed "app::tt_orders";
  DECLARE lv_time TIME = CURRENT_TIME;
  INSERT INTO :lt_orders VALUES (:iv_id, CURRENT_DATE, 1);          -- HANA-LINT-412: 3 values for 2 columns
  INSERT INTO :lt_orders (id, amt) VALUES (:iv_id, 1);             -- HANA-LINT-412: no column amt
  INSERT INTO :lt_orders (id, id) VALUES (:iv_id, 1);              -- HANA-LINT-412: id named twice
  :lt_orders.INSERT((:iv_id, :lv_time));                           -- HANA-LINT-412: TIME does not convert to DATE
  :lt_orders.INSERT((:iv_id));                                     -- HANA-LINT-412: 1 value for 2 columns
  :lt_typed.INSERT((:iv_id, '10:75:00'));                          -- HANA-LINT-408 with the index: no valid time

  INSERT INTO :lt_orders VALUES (:iv_id, '2024-01-31');            -- no finding: a string converts to DATE
  :lt_orders.(id).INSERT((:iv_id), 1);                             -- no finding: created_on is NULL
  INSERT INTO :lt_orders SELECT id, CURRENT_DATE FROM orders;      -- no finding: a subquery is not checked
END
```

### 13.4 Inserts into Tables

An insert into a table has the rows of §13.3, with the table in place of the table variable. The statements are those of §16.2 with a column list or without one:

```text
INSERT INTO <table> [PARTITION <n>] [[AS] <alias>] [( <columns> )] { VALUES ( <values> ) | [OVERRIDING { SYSTEM | USER } VALUE] <query> }
UPSERT <table> [PARTITION ( <n> )] [( <columns> )] { VALUES ( <values> ) | <query> }
REPLACE <table> [( <columns> )] { VALUES ( <values> ) | <query> }
```

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| `UPSERT` and `REPLACE` are two names of one statement; their column list gives the columns in the order of the values or of the query, as that of `INSERT` | "UPSERT Statement (Data Manipulation)", "REPLACE Statement (Data Manipulation)" |
| Without a column list, `INSERT` fills all columns of the table. A column that the list leaves out gets its default | "INSERT Statement (Data Manipulation)" |
| `VALUES` without a column list leaves out a `HIDDEN` column | "CREATE TABLE Statement (Data Definition)" |
| A column may be filled by the database: `GENERATED { ALWAYS \| BY DEFAULT } AS IDENTITY`, `GENERATED ALWAYS AS <expression>`, `GENERATED ALWAYS AS ROW { START \| END }`, `AS <expression>` | "CREATE TABLE Statement (Data Definition)" |
| In examples, `INSERT INTO <table> VALUES` without a column list gives no value for a `GENERATED ALWAYS` column: an identity column (also "CREATE VIEW Statement (Data Definition)") or the column of a `VECTOR_EMBEDDING` expression | "Example (k-Anonymity)", "Example (l-Diversity)", "Example (Differential Privacy)" (SAP HANA Data Anonymization Guide), "CROSS_ENCODE Function" |
| `OVERRIDING { SYSTEM \| USER } VALUE` before a query says whether its value for the identity column counts | "INSERT Statement (Data Manipulation)" |
| A `BEFORE` trigger may change the values of the new row, but not those of a generated column | "CREATE TRIGGER Statement (Data Definition)" |

**What the statement must give:**

| Written | Expected number | Needs the table |
| :--- | :--- | :--- |
| With a column list | the columns of the list | no: rows 2, 3, 4 and 6 are also reported for a table that no file defines, and without the index |
| Without one | the columns of the table without the `HIDDEN` ones; columns that the database fills may be left out (below) | yes: a table (no view) that the name certainly stands for (§6.4), known in full and with a certain order |

- **Values** (rows 3 – 5, `HANA-LINT-408` / `409`): the column of a value is the one at its position. Its type is that of the table or view (§6.4), when all its columns are known.
- **Query** (row 6): its columns are counted as in §21.2, a `*` over known tables, `WITH` queries and set operations included; the first query counts for a set operation. The types of its columns are not compared.
- **Column names:** a column that the table does not have is `HANA-LINT-415`'s (§16.4), not row 1. As with rows 1 and 2, the values are not checked then.
- **`HANA-LINT-412` and no new rule:** the errors are those of the inserts into table variables (269, 270, 272, `error-codes.md` §5).

**Read with care**, in favour of no finding (§1 rule 2):

- **Generated columns.** The examples leave a `GENERATED ALWAYS` column out of `VALUES`. SAP HANA rejects a value for a `GENERATED ALWAYS` identity column (§28.1), but the guides name neither the error nor what holds for the other generated columns and for a query. So the number may be anything from the columns that are not `generated` (`workspace-index.md` §1.1) to all columns. The message then names both: `"app::log" has 2 columns, 1 of them generated, and this insert gives 3 values.` The values are checked against their columns when they are as many as either.
- **Hidden columns and queries.** The guide names only `VALUES`. A query without a column list may return a column for a `HIDDEN` one or none; the message then says `1 of them hidden`, or `generated or hidden` for a table with both.
- **CDS entities.** Their columns have no certain order (§6.4), so they are checked only with a column list.
- **Required columns.** A `NOT NULL` column without a default that the column list leaves out (287, `ERR_SQL_NOT_NULL`) is not reported: a `BEFORE INSERT` trigger may fill it, and the index holds no defaults. A `NULL` that the statement writes is `HANA-LINT-427`'s (§28).

**Not reported:** a view without a column list; a value list with a missing `,` (`HANA-SYN-023`), an empty item or a client's placeholder (§11.5), or with a row variable among its values, and the same for a select list; the literal of a string with a placeholder in it (`'&zone'`), which SAP HANA HDBSQL replaces too; a table whose name may be a table variable; routines with conditional compilation (§9.2), dynamic SQL.

```sql
-- Another file: COLUMN TABLE "app::orders" (id INTEGER, item NVARCHAR(3), created TIME)
-- Another file: COLUMN TABLE "app::log" (id BIGINT GENERATED ALWAYS AS IDENTITY, note NVARCHAR(100))
INSERT INTO "app::orders" VALUES (1, 'ab');                       -- HANA-LINT-412: 2 values for 3 columns
INSERT INTO "app::orders" (id, item, id) VALUES (1, 'ab', 2);     -- HANA-LINT-412: id named twice
UPSERT "app::orders" (id, created) VALUES (1, CURRENT_DATE)       -- HANA-LINT-412: DATE does not convert to TIME
  WITH PRIMARY KEY;
INSERT INTO "app::orders" (id, item) VALUES (1, 'bolts');         -- HANA-LINT-408: 5 characters for NVARCHAR(3)
INSERT INTO "app::orders" SELECT id, note FROM "app::log";        -- HANA-LINT-412: the query returns 2 columns
INSERT INTO "other::missing" (a, b) VALUES (1);                   -- HANA-LINT-412: 1 value for 2 listed columns
INSERT INTO "app::log" VALUES (1, 'started', 2);                  -- HANA-LINT-412: 3 values for 2 columns

INSERT INTO "app::log" VALUES ('started');                        -- no finding: the database fills id
INSERT INTO "other::missing" VALUES (1);                          -- no finding: the table is not known
```

### 13.5 Updates and Merges

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| `UPDATE` and the `WHEN MATCHED` branch of `MERGE INTO` set columns with `SET <column> = <expression>, ...` | "UPDATE Statement (Data Manipulation)", "MERGE INTO Statement (Data Manipulation)" |
| The `WHEN NOT MATCHED` branch of `MERGE INTO` inserts one row: `INSERT [( <columns> )] VALUES ( <values> )`. In the examples without a column list, the row has a value for every column | "MERGE INTO Statement (Data Manipulation)" |
| `UPDATE ... FROM` `[XSC]` `[XSA]` `[HDI]`: the `FROM` clause names the changed table too, by its name or by an alias, and `UPDATE` may name that alias | "UPDATE Statement (Data Manipulation)" |

| Written | Rows of §13.3 | Literals (`HANA-LINT-408` / `409`) |
| :--- | :--- | :--- |
| `INSERT [( <columns> )] VALUES ( <values> )` of `MERGE INTO` | 2 – 5, as for the `INSERT` of §13.4 | yes |
| `SET` of `MERGE INTO` | 5, 7 | yes |
| `SET` of `UPDATE`, also of a table variable | 5, 7 | yes |
| `SET` of `UPDATE ... FROM` | 5, 7, when the changed table is certain | yes, then |

- **Column of an assignment:** `c`, or `a.c` with the name or alias of the changed table. Its type is known when all columns of the table are (§16.2). Rows 2 – 4 with a column list and row 7 need no table.
- **Row 5 in `SET`:** `Cannot set column due of PARCELS to a TIME value: it is declared as DATE. SAP HANA does not convert TIME to DATE.` The conversions are those of an insert. Silent in `UPDATE`: a `DATE` value for a `TIME` column (§7.5).
- **Changed table of `UPDATE ... FROM`:** when the name after `UPDATE` has no schema and is the alias of exactly one item of the `FROM` clause, the table of that item; else the table of the name. Not certain when the alias belongs to several items or to a subquery, or when an item is not read. The columns may carry the alias that the `FROM` clause gives the changed table.
- **Aggregate functions** in a value of `UPDATE ... SET` are `HANA-LINT-420`'s (§21.2).

**Read with care:**

- **A column set twice.** The guides give 272 (`ERR_SQL_DPLC_COLUMN`) no statement (`EXTERNAL_SOURCES.md` S22). 2.0 SPS 08 raises it for `UPDATE`, with a `FROM` clause and of a table variable included, and for the `SET` of `MERGE INTO`, also when both values are equal.
- **Too large a value.** An SAP Community question shows 274 (`ERR_SQL_INS_LARGE_VALUE`) for an `UPDATE ... SET` (S22). No source shows the codes for `MERGE INTO`; the values must fit the same columns.

**Not reported:** `SET (<columns>) = (<query>)` and `SET (<query>)`; a column with more parts than `a.c` or another qualifier, also for row 7; the names of columns in the values, whose types are not compared; a column that is set by two branches of `MERGE INTO`; the cases that §13.4 does not check.

```sql
CREATE COLUMN TABLE parcels (id INTEGER PRIMARY KEY, zone NVARCHAR(2), weight TINYINT, due DATE);

UPDATE parcels SET zone = 'north' WHERE id = 1;           -- HANA-LINT-408: 5 characters for NVARCHAR(2)
UPDATE parcels SET due = CURRENT_TIME WHERE id = 1;       -- HANA-LINT-412: TIME does not convert to DATE
UPDATE parcels SET weight = 1, weight = 2 WHERE id = 1;   -- HANA-LINT-412: weight is set twice
UPDATE p SET p.weight = 300 FROM parcels AS p, arrivals AS a
  WHERE p.id = a.id;                                      -- HANA-LINT-408: outside 0 to 255
MERGE INTO parcels AS p USING arrivals AS a ON p.id = a.id
  WHEN MATCHED THEN UPDATE SET p.weight = 'heavy'         -- HANA-LINT-408: no number
  WHEN NOT MATCHED THEN INSERT (id, zone) VALUES (a.id);  -- HANA-LINT-412: 1 value for 2 columns

UPDATE parcels SET zone = NULL, weight = weight + 1;      -- no finding
UPDATE parcels SET (zone, weight) = (SELECT 'north', 1 FROM DUMMY);  -- no finding: a query is not compared
```

## 14. Table Type Names

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax Elements, "CREATE FUNCTION" § Syntax Elements, "Table Variable Type Definition", "Row-Type Variable"; SAP HANA SQL Reference Guide for SAP HANA Platform, "Introduction to SQL" § Identifiers and case sensitivity; SAP HANA Cloud, the same topics

A parameter, variable or table function result whose type is no built-in type names a table type (§6.4), and `TABLE LIKE` / `ROW LIKE` name a table or view. A misspelled name fails when SAP HANA creates the routine, but offline an unknown name is no error by itself: the object may be defined in another container or schema, or in a file outside the workspace. The misspelled built-in types are `HANA-SYN-021`'s (`syntax-rules.md` `HANA-SYN-021` item 8), which leaves these names alone. With the workspace schema index (`workspace-index.md`), `HANA-LINT-413` reports a name that the index does not hold when the index holds one close to it.

### 14.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| A parameter's type may be a table type, written as an identifier (`<table_type> ::= <identifier>`) | "CREATE PROCEDURE", "CREATE FUNCTION" |
| `TABLE LIKE <table_name>` and `ROW LIKE <table_name>` take the columns of a table or view | "Table Variable Type Definition", "Row-Type Variable" |
| An identifier without double quotes is upper-cased; a delimited identifier keeps its letter case, so `MyTab` and `"MyTab"` name different objects | "Introduction to SQL" § Identifiers and case sensitivity |

A table function may also name its result type after `RETURNS` (`sql-sqlscript.md` §4.1b).

### 14.2 Positions

| Position | Written | Kinds of the index |
| :--- | :--- | :--- |
| the type of a parameter (`IN`, `OUT`, `INOUT`) of a procedure, function, library member, `DO` block or `SQL FUNCTION` | `<name>` or `<schema>.<name>`, `SEARCH KEY (...)` allowed after it, `NOT NULL` ignored | `tableType` |
| the type of a variable of `DECLARE`, or of a declaration between `AS` and `BEGIN` | the same | `tableType` |
| `RETURNS <name>` of a table function or an `SQL FUNCTION` | `<name>` or `<schema>.<name>` | `tableType` |
| `TABLE LIKE <name>`, `ROW LIKE <name>` of a parameter or declaration | `<name>` or `<schema>.<name>` | `table`, `view` |

A name is a reference of the index (`workspace-index.md` §3.2): a quoted or unquoted last part (`<namespace>::<name>` or `<name>`) and an optional schema. Not checked: a name whose unquoted first word is a built-in type, a keyword of the catalog (`TABLE`, `ROW`, `LIKE`, `AUTO`, ...) or a word that `HANA-SYN-021` reports as a misspelled built-in type, a name of three parts, `LIKE <table>.<column>`, `LIKE :<table variable>`, the column types of an inline `TABLE (...)` / `ROW (...)`, cursor parameters, `CAST ... AS` and table DDL.

### 14.3 Close Names

A written name is checked when:

1. it matches no object of the index, of any kind, through `workspace-index.md` §3.2 (a synonym and the analyzed document's own objects count as a match);
2. the analyzed text does not create an object of that name: no `TYPE`, `TABLE` or `VIEW` of the text is followed by it (a `.sql` script that creates the type before the routine that uses it; scripts are not indexed);
3. for `TABLE LIKE` / `ROW LIKE` with a name of one part: no symbol of the routine has that name.

The **candidates** are the objects of the position's kinds (§14.2) in the other files of the index whose schema agrees: when the name has a schema, the objects of that schema; else every object. A synonym is no candidate. A candidate's name is `<namespace>::<name>`, or `<name>` without a namespace; for an object named by its file, the namespace is its package (`workspace-index.md` §3.2 package of a file).

The written name and the candidate's name are compared part by part, the namespace (`''` when there is none) and the name after the last `::`, letter case ignored. The candidate is **close** when:

| # | Namespaces | Names | Distance |
| :--- | :--- | :--- | :--- |
| 1 | equal | equal | 0: only the letter case differs (an unquoted `tt_orders` for a type created as `"tt_orders"`) |
| 2 | equal | close | the distance of the names |
| 3 | close | equal | the distance of the namespaces |

Two parts are close by the rule of `HANA-SYN-021` item 8: the written part has five characters or more; its first character is the candidate's, or its first two are the candidate's swapped; and the optimal string alignment distance (one edit: a character added, removed or replaced, or two neighbouring characters swapped) is at most 1 when the shorter part has up to five characters, else at most 2. A name that differs in both parts, or that has no namespace where the candidate has one (`tt_orders` for `"app::tt_orders"`), is not close.

The closest candidate is the suggestion. When two candidates with different names are equally close, there is none. Several objects of one name (one table type in two files) are one candidate.

### 14.4 `HANA-LINT-413` — Table Type Name Close to an Indexed One

- **Trigger:** a name of §14.2, checked by §14.3, with a suggestion.
- **Severity:** `warning`, on by default: the name may still exist in the database (§1 rule 2).
- **Span:** the last part of the name (the schema is not part of it).
- **Message:** `No table type of the workspace is named "app::tt_ordrs". Did you mean "app::tt_orders"?`; for `TABLE LIKE` / `ROW LIKE` `No table or view of the workspace is named "app::ordrs". Did you mean "app::orders"?`. The name is shown as written, schema included; the suggestion as the QuickFix writes it.
- **QuickFix:** `Replace '"app::tt_ordrs"' with '"app::tt_orders"'` (preferred), on the last part. The replacement is the candidate's name as a reference part: unquoted when the written part is unquoted and the name reads as an undelimited identifier (upper-case letters, digits, `_`, `#`, `$`, not starting with a digit, no reserved word), in the written part's letter case (`tt_ordrs` -> `tt_orders` for `TT_ORDERS`); otherwise quoted (`"tt_orders"`).
- **Not reported:** without the index (the command line and the tests, or `hanasql.sql.workspaceIndex` `false`); a name of §14.2's exclusions; a name that matches an object (§14.3 rule 1), that the text creates (rule 2) or that a symbol has (rule 3); a name with no close candidate (another container, another schema, a file outside the workspace); a tie; a candidate only in the analyzed document.
- **Updates:** an object added, changed or removed elsewhere announces its name (`workspace-index.md` §4.4). A document that writes that name, or a name close to it by §14.3 (letter case ignored), is analyzed again, so a finding appears, changes or goes away with the object it suggests, with a second candidate as close (a tie), and with an object created under the written name.

```sql
-- Another file: TYPE "app::tt_orders" AS TABLE (id INTEGER, amount DECIMAL(15, 2))
-- Another file: COLUMN TABLE "app::orders" (id INTEGER, amount DECIMAL(15, 2))
-- Another file: TYPE "tt_lines" AS TABLE (id INTEGER)
PROCEDURE "app::p_names" (
  IN it_orders "app::tt_ordrs",                   -- HANA-LINT-413: Did you mean "app::tt_orders"?
  IN it_other "app::tt_items",                    -- no finding: nothing close in the index
  IN it_remote other_schema."app::tt_ordrs",      -- no finding: no table type of OTHER_SCHEMA in the index
  OUT et_lines tt_lines)                          -- HANA-LINT-413: Did you mean "tt_lines"?
AS BEGIN
  DECLARE lt_copy TABLE LIKE "app::ordrs";        -- HANA-LINT-413: Did you mean "app::orders"?
  DECLARE lt_same "app::tt_orders";               -- no finding: the index holds it
END
```

## 15. Returned Columns

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE FUNCTION" § Syntax Elements, "CREATE PROCEDURE" § Syntax Elements, "Table Variable Type Definition" § Description, "Type and Length Check for Table Parameters", "SQL Embedded Function", "Supported Error Codes" (`ERR_SQLSCRIPT_RETURN_TYPE_MISMATCH` 1306); SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § `<select_item>`, § `<set_operator>`, "Introduction to SQL" § Identifiers and case sensitivity; SAP HANA Cloud, the same topics

A table function declares the table it returns, and a procedure the table of each `OUT` table parameter. `HANA-LINT-414` compares the columns of the query behind such a result with the declared ones.

### 15.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| A table function returns a table of the type after `RETURNS`; `RETURN` takes a table variable or a subquery | "CREATE FUNCTION" |
| A table assigned to a declared table variable is checked by column names and types | "Table Variable Type Definition" |
| The messages of the type check name a column by the declared attribute | "Type and Length Check for Table Parameters" |
| A different length or type that converts gives a warning by default | "Type and Length Check for Table Parameters" |
| A result that does not fit is error 1306, `ERR_SQLSCRIPT_RETURN_TYPE_MISMATCH` | "Supported Error Codes" |
| An unquoted name is stored in upper case, a quoted one as written | "Introduction to SQL" |

**Read with care:**

- **Order.** The guides do not say whether the declared names in another order are accepted. 2.0 SPS 08 rejects them with 1306 when it creates the routine: it compares the name at each position, for `RETURN`, for an `OUT` table parameter and for a declared table variable. In a set operation the first query gives the names.
- **Types** are not compared: the default for a different length is a warning of SAP HANA itself. On 2.0 SPS 08 a type that converts is accepted, and one that does not (`DATE` to `INTEGER`) is 1306.
- **Declared table variables.** 2.0 SPS 08 checks an assignment to one in the same way: other names, another order and another number of columns are 1306 when the routine is created. The rule compares `RETURN` and `OUT` parameters only (§15.2).
- **A column name twice** in a query that is assigned to a table variable is 1326 on 2.0 SPS 08, also through a `*` over a join.

### 15.2 Checked Results

| Written | Declared columns |
| :--- | :--- |
| `RETURN <query>;` of a table function | those after `RETURNS`: `TABLE (...)`, or a table type of the index or the text (§6.4) |
| `RETURN :<variable>;` of a table function | the same |
| `RETURN <query>;` and `RETURN :<variable>;` in the block of an `SQL FUNCTION` | those after its own `RETURNS`, never those of the function around it |
| `<parameter> = <query>;`, also `:=`, for an `OUT` table parameter | those of the parameter: `TABLE (...)`, a table type, `TABLE LIKE` (§6.5) |
| `<parameter> = :<variable>;`, also `:=`, for an `OUT` table parameter | the same |

A query may start with `WITH` and stand in parentheses. Member routines of a `LIBRARY` and `DO` blocks are read like other routines.

### 15.3 Columns of the Query

The **first `SELECT`** names the columns: the first query of a set operation, read through parentheses, and the query after a `WITH` clause. The other queries of a set operation are not compared.

| Select item | Name |
| :--- | :--- |
| `<expression> AS <alias>`, `<expression> <alias>` | the alias |
| `c`, `t.c`, `s.t.c` | the last part |
| `*`, `t.*` | the columns that it stands for (`workspace-index.md` §3.8), where those of a table variable must be certain (§6.5) |
| any other expression, a scalar subquery included | none |

SAP HANA names an expression without an alias itself. On 2.0 SPS 08 the name is

- the last part, for a column in parentheses (`(id)`, `(t.id)`) in a query that is assigned to a table variable or returned. In the result of a plain query and in a view it is `(ID)`;
- else the text of the expression in upper case without its spaces: `price * 2` is `PRICE*2`, `count(*)` is `COUNT(*)`, `(SELECT 5 AS x FROM dummy)` is `(SELECT5ASXFROMDUMMY)`. Quoted names keep their letters and lose the quotes. `CAST(n AS BIGINT)` keeps its spaces, and `DATE'2024-01-31'` is `2024-01-31`;
- none for a variable: `SELECT :v FROM ...` without an alias is error 7 in a table assignment and after `RETURN`.

The guides do not say this, and the rule takes less for certain. Such an item counts as the declared column when the two may be the same:

- the declared name is no ordinary identifier: it has a character other than letters, digits, `_`, `#`, `$`, `.` and space, or starts with a digit (`"SUM(AMOUNT)"`, `"1"`);
- the item is a single name in parentheses, a variable or a path (`(id)`, `:id`, `orders[status = 1].id`), or a subquery with such an item, and its last part is the declared name.

### 15.4 `HANA-LINT-414` — Returned Columns Differ from the Declared Table

- **Trigger:** a result of §15.2 whose columns (§15.3) and declared columns are both known in full, in one of the rows below.
- **Severity:** `error`.

| # | Finding | Span | Message |
| :--- | :--- | :--- | :--- |
| 1 | More or fewer columns than declared | the first item that is not declared; with fewer columns the `SELECT` | `This query returns 1 column, and the function declares 2. Not returned: NET_PRICE.` |
| 2 | A column under another name, where one declared column is left for it | its name | `This query returns column TITLE where the function declares "ItemName".` |
| 3 | An expression without an alias, where one declared column is left for it | the expression | `This expression has no alias, and the function declares column NET_PRICE here.` |
| 4 | A column of row 2 or 3 without a certain declared column | the same | `This query returns column TITLE, which the function does not declare. Not returned: ID, NAME.` / `This expression has no alias. Not returned: ID, NAME.` |
| 5 | Columns of a `*` that are not declared | the `*` with its qualifier | `This * returns columns that the function does not declare: TITLE. Not returned: "ItemName".` |
| 6 | The declared columns, all present, in another order | the first item out of its place | `This query returns the declared columns in another order: NAME, ID. The function declares ID, NAME.` |

- **Names** are compared as SAP HANA stores them. A message shows a name without quotes when it needs none. When only the letter case differs, row 2 adds `An unquoted name is stored in upper case.` for an unquoted name, else `Names in another letter case are different names.`
- **Parameter:** the messages write `parameter 'et_items' declares` for `the function declares`.
- **Which column is meant** (rows 2 and 3): columns with the same name belong together, whatever their position. A column that is left over belongs to the declared column that is left over, too, and differs in letter case only; else to the one at its position; else to the last one, when only one is left.
- **One finding per cause:** a result with row 1 gets none of rows 2 – 5, and row 6 stands alone.
- **Table variable**, returned or assigned to a parameter: one finding on the reference. `Table variable 'lt' has 1 column, and the function declares 2. Not returned: B.`, `The columns of table variable 'lt' are not those that the function declares. Not declared: X. Not returned: B.`, or row 6 with `Table variable 'lt' has the declared columns in another order: ...`.
- **QuickFix** (preferred, rows 2 and 3): `Return the column as "ItemName"`. It replaces the alias, or adds ` AS <name>` after an item without one. The name is written as the declaration of the file writes it; one from another file is quoted when it is no upper-case identifier or a reserved word. A variable and the columns of a `*` get none.
- **Not reported:** a `*` over a source that is not known in full, or that gives a column without a name; a list known in part or with a certain set of names but no certain order (§6.4) for row 6; a declared type that neither the index nor the text resolves to one object (§6.4), the any table type `TABLE(...)`, and a declaration that names a column twice; a variable whose columns are not certain (§6.5) or that has a column without a name; `FOR JSON` and `FOR XML`; a select list that is not complete (`a, , b`), a query with a bracket that does not close, and a `TABLE (...)` that does not read as a list of names with types; routines in another language than SQLScript, virtual functions, and routines with conditional compilation (§9.2); an assignment to or from a row, cell or field (`et[1] = ...`, `:lt.c[1]`); `CE_*`, `APPLY_FILTER` and other calls; an assignment to a table variable that is no `OUT` parameter.

```sql
FUNCTION "app::f_prices" ()
RETURNS TABLE (id INTEGER, "ItemName" NVARCHAR(100), net_price DECIMAL(15, 2))
LANGUAGE SQLSCRIPT SQL SECURITY INVOKER READS SQL DATA AS
BEGIN
  DECLARE lt_ids TABLE (id INTEGER);
  IF 1 = 2 THEN
    RETURN SELECT id, title AS ItemName,          -- HANA-LINT-414: ITEMNAME, declared as "ItemName"
                  price * 2                       -- HANA-LINT-414: no alias, NET_PRICE is declared
           FROM "app::items";
  ELSEIF 1 = 3 THEN
    RETURN SELECT id, title AS "ItemName" FROM "app::items";              -- HANA-LINT-414: 2 columns, 3 declared
  ELSEIF 1 = 4 THEN
    RETURN SELECT title AS "ItemName", id, price AS net_price FROM "app::items";  -- HANA-LINT-414: the order
  ELSEIF 1 = 5 THEN
    RETURN :lt_ids;                               -- HANA-LINT-414: 1 column, 3 declared
  END IF;
  RETURN SELECT i.id, i.title "ItemName", i.net_price FROM "app::items" AS i
         UNION ALL SELECT 0, 'none', 0 FROM dummy;  -- no finding: the first query names the columns
END;
```

```sql
PROCEDURE "app::p_prices" (OUT et_prices TABLE (id INTEGER, net_price DECIMAL(15, 2)), OUT et_free TABLE (id INTEGER))
LANGUAGE SQLSCRIPT SQL SECURITY INVOKER READS SQL DATA AS
BEGIN
  lt_prices = SELECT id, price AS net FROM "app::items";
  et_prices = :lt_prices;                         -- HANA-LINT-414: NET, declared as NET_PRICE
  lt_free = SELECT id FROM "app::items" WHERE price = 0;
  et_free = :lt_free;                             -- no finding
END;
```

---

## 16. Column Names of a Query

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Supported Error Codes" (`ERR_SQL_INV_COLUMN` 260), "CREATE FUNCTION" § Description; SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § `<select_list>`, § `<with_clause>`, § `<from_clause>`, "CREATE TABLE Statement (Data Definition)" § HIDDEN, "CREATE TRIGGER Statement (Data Definition)" § Description, "EXPRESSION_MACRO Function (Miscellaneous)", "ROUND Function (Numeric)", "Introduction to SQL" § Identifiers and case sensitivity, "Reserved Words", "INSERT Statement (Data Manipulation)" § `<column_list_clause>`, "UPDATE Statement (Data Manipulation)" § `<from_clause>`, § `<set_clause>`, "UPSERT Statement (Data Manipulation)", "REPLACE Statement (Data Manipulation)", "MERGE INTO Statement (Data Manipulation)", "DELETE Statement (Data Manipulation)"; SAP HANA SQLScript Reference for SAP HANA Platform, "SQL DML Statements on Table Variables"; SAP HANA Cloud, the same topics

`HANA-LINT-415` reports a column name that none of the tables has from which the query may read it, and a column that a statement names in the table it changes when that table does not have it.

### 16.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| A name that is no column of the tables read is error 260, `ERR_SQL_INV_COLUMN` | "Supported Error Codes" |
| A `HIDDEN` column is left out of a `*`; a query may name it | "CREATE TABLE Statement (Data Definition)" |
| A table has internal columns, such as `$rowid$`, that its definition does not list | "CREATE TRIGGER Statement (Data Definition)" |
| A scalar function may take a table: its argument is the bare name of the table | "CREATE FUNCTION" |
| The argument of `EXPRESSION_MACRO` is the name of a macro of the view | "EXPRESSION_MACRO Function (Miscellaneous)" |
| An unquoted name is stored in upper case, a quoted one as written | "Introduction to SQL" |
| The column list of `INSERT`, `UPSERT` and `REPLACE` names columns of the changed table; in `INSERT` a column may carry the table name or the alias as qualifier | "INSERT Statement (Data Manipulation)", "UPSERT Statement (Data Manipulation)", "REPLACE Statement (Data Manipulation)" |
| The left side of each assignment of `SET` is a column of the changed table | "UPDATE Statement (Data Manipulation)", "MERGE INTO Statement (Data Manipulation)" |
| `UPDATE` may have a `FROM` clause before `SET`, or after it as in the examples, which may name the changed table by an alias | "UPDATE Statement (Data Manipulation)" |
| `WHERE CURRENT OF <cursor>` of `UPDATE` and `DELETE` names a cursor | "UPDATE Statement (Data Manipulation)", "DELETE Statement (Data Manipulation)" |
| The `ON` condition of `MERGE INTO` matches the rows of the changed table with those after `USING` | "MERGE INTO Statement (Data Manipulation)" |
| `INSERT`, `UPDATE` and `DELETE` also change a table variable, written with `:` | "SQL DML Statements on Table Variables" |

**Read with care:**

- **Aliases.** The guides do not say which clauses may read an alias of the select list. On 2.0 SPS 08 only `ORDER BY` may, also inside an expression (`ORDER BY total + 1`). In the select list itself, `WHERE`, `ON`, a window, `GROUP BY`, `HAVING` and their subqueries it is 260. A name that is such an alias is not reported in any clause.
- **`LATERAL`.** The guides do not say whether a subquery in the `FROM` clause may read the tables next to it without `LATERAL`. On 2.0 SPS 08 it may not: 260, with and without a qualifier, after a comma and after `JOIN`. The tables of a query around the `FROM` clause can be read.
- **Where 260 is raised.** 2.0 SPS 08 raises it for a name in each clause of §16.2, in each statement that changes a table, and when it creates a routine, also in a branch that never runs.
- **`UPDATE ... FROM`.** The guides do not say which of the tables of the `FROM` clause a name of `SET` or `WHERE` may read. Such an `UPDATE` is not checked; its subqueries are. On 2.0 SPS 08 both read all tables of `FROM`: 260 for an unknown name, 268 for an ambiguous one. The target of `SET` can only be a column of the changed table (260), and that table has to be in `FROM` under the name after `UPDATE` (259).
- **`MERGE INTO` branches.** The guides do not say which of the two tables the condition after `WHEN [NOT] MATCHED AND`, the right side of `SET` and the `VALUES` of a branch may read. They are not checked; their subqueries are. On 2.0 SPS 08 `WHEN MATCHED` reads both tables, in its condition and in `SET` (260, 268). In `WHEN NOT MATCHED` the changed table with a qualifier is 383, in the condition and in `VALUES`; a name without one is looked up in both tables (268 when both have it).

### 16.2 Checked Queries and Names

Every query of the text: in a routine body, a view, a cursor, an `INSERT`, a subquery of any expression, a `WITH` query, and each query of a set operation. Besides the files of §1 item 5, the query of a `.hdbview` is checked, and for a Classic view the SQL in `query`.

Names are checked in the select list, in the `WHERE` clause and in the `ON` conditions of the `FROM` clause.

| Written | Checked against |
| :--- | :--- |
| `t.c` | the one table that the query calls `t` (`workspace-index.md` §3.8, *Source of a name*): of the innermost query that has a `t` |
| `:lt.c` | the table variable `lt` of the `FROM` clause |
| `c` | every table of the query, and of the queries around it |

**Queries around a query.** A subquery in an expression reads the tables of the query that holds it, and of those around that one. A subquery in the `FROM` clause reads them too, but the tables next to it only after `LATERAL`. A `WITH` query reads none of the query after it. The condition of a join in parentheses with an alias reads the tables in the parentheses.

**Columns of a table.** Those of `workspace-index.md` §3.8 and §6.4, when the list is known in full and every column has a name:

- tables, views, table functions and CDS entities of other files, through synonyms, when the name stands for exactly one object;
- tables that the text creates, when they are known (§6.4);
- `WITH` queries and derived tables, under the names of their column lists;
- table variables whose columns are certain (§6.5).

The last three are also known without the index, when everything they read is.

**Statements that change a table.** The table after `INSERT INTO`, `UPSERT`, `REPLACE`, `UPDATE [TOP <n>]`, `DELETE [HISTORY] FROM` and `MERGE INTO` is the *changed table*, with its alias. Its columns are known as those of a table of a query; a table variable (`:lt`) counts for `UPDATE` and `DELETE`. A statement word counts only where a statement starts: not after `CREATE OR`, `FOR`, `ON`, `OF`, `BEFORE`, `AFTER`, `INSTEAD OF`, `GRANT`, `REVOKE` or `,`, and not as a branch of `MERGE` (`THEN UPDATE SET`, `THEN DELETE`, `THEN INSERT`).

| Statement | Checked names | Checked against |
| :--- | :--- | :--- |
| `INSERT INTO t [PARTITION <n>] [[AS] a] (<columns>)`, `UPSERT t (<columns>)`, `REPLACE t (<columns>)` | each column of the list: `c`, or `a.c` / `t.c` | the changed table |
| `UPSERT` / `REPLACE ... VALUES (...) WHERE <condition>` | the condition, as a query's `WHERE` | the changed table |
| `UPDATE t [[AS] a] SET <column> = <expression>, ... [WHERE <condition>]` | the left side of each assignment (`c` or `a.c`) | the changed table |
| | the right sides and the `WHERE` condition, as a query's select list and `WHERE` | the changed table, as the one table of a query |
| `DELETE FROM t [WHERE <condition>]` | the condition, as a query's `WHERE` | the changed table, as the one table of a query |
| `MERGE INTO t [[AS] a] USING s [[AS] b] ON <condition> WHEN ...` | the `ON` condition, as a query's `ON` | `t` and `s`, as the two tables of a query. `s` may be a join (`USING s1 JOIN s2 ON <condition> ON <condition>`): the last `ON` before the branches is the one of `MERGE`, and it reads all joined tables |
| | the left side of each assignment of `UPDATE SET`, and the column list of `INSERT` | the changed table |

A column of a list and the left side of an assignment hold a column and nothing else: a variable or parameter of the same name does not keep them silent.

Not read: `PARTITION (<n>)`, `FOR PORTION OF APPLICATION_TIME FROM ... TO ...`, `WHERE CURRENT OF <cursor>`, `WITH HINT (...)`, `WITH PRIMARY KEY`, the `VALUES` of `INSERT`, `UPSERT` and `REPLACE`, and an assignment `SET (<query>)`. A query of these statements (`INSERT ... SELECT`, a subquery of a condition or a value) is a query of the text and is checked as such. A subquery of `UPDATE`, `DELETE`, `MERGE`, `UPSERT` or `REPLACE` reads the tables of the statement: a qualified name `a.c` there is checked against the changed table, a name without a qualifier is not (§16.4). The query after `USING` reads none of them.

### 16.3 Names That Are Columns

A name counts as a column when it stands where an operand does: at the start of an expression, after an operator, `,`, `(` or a word of the catalog role `column-slot-prev`, and before an operator, `,`, `)`, an alias, the end of the clause or a word that continues an expression. No column, and not checked:

- without double quotes: reserved words, also those of SAP HANA Cloud alone; functions without parentheses (`CURRENT_DATE`); `DATE`, `INTERVAL`, `NEW` and other words that start an operand; date parts (`YEAR`);
- a name with more parts than `t.c`, a method or sequence (`c.ST_X()`, `s.NEXTVAL`), a cell (`:lt.c[1]`), an association path (`orders:customer`, `orders[...]`), the name before `=>`;
- a name in the filter of an association path (`customer[status = 'A'].name`): it is a column of the entity that the association leads to. Subqueries in the filter are checked;
- an argument that may be a keyword: the second or a later one of a built-in function whose parameter is a mode, or that the function catalog leaves open next to a typed first argument (`ROUND(c, 2, ROUND_HALF_UP)`); the arguments of `CONTAINS` after the first one; those of a function with clause syntax that the function catalog does not hold. The later arguments of a function that repeats its first one are values, so a name there is a column (`GREATEST(a, b, c)`, `HASH_MD5(a, b)`);
- the whole argument of a function that is not built in, which may be a table; the argument of `EXPRESSION_MACRO`;
- the name of a window (`OVER w`, `OVER (w ...)`).

A table, an alias or a column may be named like a clause word that is not reserved (`offset`, `window`, `one`, `many`, `exact`): `FROM t one` gives `t` the alias `one`, and `one.zz` is a column of it, also in an `ON` condition (syntax-rules.md `HANA-SYN-024`, *Columns and aliases named like clause words*).

### 16.4 `HANA-LINT-415` — No Such Column

- **Trigger:** a name of §16.3 in a clause of §16.2, or a column that a statement names in the changed table (§16.2), when the columns of every table that it is checked against are known and none has the name.
- **Severity:** `error`.

| Case | Message |
| :--- | :--- |
| One table | `"app::items" has no column PRIZE.` |
| A table variable, a derived table, one without an alias | `Table variable 'lt' has no column PRIZE.` / `Subquery D has no column PRIZE.` / `The subquery has no column PRIZE.` |
| Several tables | `No table of this query has a column PRIZE.` |
| Both tables of `MERGE INTO` | `No table of this statement has a column PRIZE.` |

- **Span:** the name of the column, without its qualifier.
- **Names** are compared as SAP HANA stores them, and shown without quotes when they need none.
- **Close name:** a column whose name differs in letter case only, else one that is close by the rule of §14.3 for a name part. The message then ends with `Did you mean price?`. When only the letter case differs, the reason stands before it, as in §15.4: `An unquoted name is stored in upper case.` / `Names in another letter case are different names.` No suggestion when two columns are equally close, or when two tables have the column.
- **QuickFix** (preferred, with a close name): `Replace 'prize' with 'price'`. It keeps the quotes and the letter case of the written name where it can, and adds quotes where the column needs them (§14.4).
- **Not reported:**
  - a table that the index does not hold, holds twice or knows in part, and a name of a system view, whose columns differ between revisions (§6.4). For `t.c` only `t` counts, for `c` one such table in the query or around it is enough. In an open file, the catalog of the connected database gives the columns of a table that no file defines (`../connectivity/editor-catalog.md` §7);
  - a table, view or type that a statement of the text itself creates, alters, renames or drops, unless it is a table that §6.4 knows;
  - a name without a qualifier that is a variable or parameter in scope, a variable of the library, an alias of the select list, or the name of a table in the query; in a routine whose parameters do not read, every such name;
  - a name that starts with `$`;
  - in a subquery of `UPDATE`, `DELETE`, `MERGE`, `UPSERT` or `REPLACE`, a name without a qualifier that the tables of the subquery do not have: the changed table may have it. The query after `USING` reads no such table;
  - `GROUP BY`, `HAVING` and `ORDER BY` of the query; their subqueries are checked;
  - a name that two tables have, which `HANA-LINT-421` reports (§22);
  - `UPDATE ... FROM`, the branches of `MERGE INTO` but for the columns of the changed table, and the parts of a statement that §16.2 does not read;
  - the column list of an insert into a table variable, and a column that a list names twice, which `HANA-LINT-412` checks (§13), as it does one that a `SET` clause sets twice (§13.5);
  - a column of the changed table whose qualifier names neither the changed table nor its alias, or that has more parts than `a.c`;
  - a query with a bracket that does not close, a `WITH` clause that does not read, dynamic SQL, and routines with conditional compilation (§9.2).

```sql
-- Another file: COLUMN TABLE "app::items" (id INTEGER, title NVARCHAR(100), price DECIMAL(15, 2))
-- Another file: COLUMN TABLE "app::orders" (id INTEGER, item_id INTEGER, amount INTEGER)
FUNCTION "app::f_prices" (IN iv_min INTEGER)
RETURNS TABLE (id INTEGER, net_price DECIMAL(15, 2))
LANGUAGE SQLSCRIPT SQL SECURITY INVOKER READS SQL DATA AS
BEGIN
  lt_sold = SELECT item_id, SUM(amount) AS total FROM "app::orders"
            WHERE amout > :iv_min                    -- HANA-LINT-415: did you mean amount?
            GROUP BY item_id;
  lt_open = SELECT i.id FROM "app::items" AS i
            LEFT JOIN :lt_sold AS s ON s.item = i.id -- HANA-LINT-415: table variable 'lt_sold' has ITEM_ID and TOTAL
            WHERE total IS NULL
              AND stock > 0                          -- HANA-LINT-415: no table of the query has STOCK
              AND EXISTS (SELECT 1 FROM "app::other" WHERE item = i.id);  -- no finding: "app::other" is not known
  RETURN SELECT id, net_price FROM "app::items";     -- HANA-LINT-415: the column is PRICE
END;

PROCEDURE "app::p_book" (IN iv_id INTEGER, IN iv_item INTEGER, IN iv_amount INTEGER)
LANGUAGE SQLSCRIPT AS
BEGIN
  INSERT INTO "app::orders" (id, itm_id, amount)     -- HANA-LINT-415: did you mean item_id?
    VALUES (:iv_id, :iv_item, :iv_amount);
  UPDATE "app::orders" AS o SET o.amout = :iv_amount -- HANA-LINT-415: did you mean amount?
    WHERE itm_id = :iv_item;                         -- HANA-LINT-415: did you mean item_id?
  DELETE FROM "app::orders" WHERE amount < 0
    AND NOT EXISTS (SELECT 1 FROM "app::items" WHERE id = item_id);  -- no finding: ITEM_ID may be the changed table's
  MERGE INTO "app::orders" AS o USING "app::items" AS i ON o.item_id = i.id
    WHEN MATCHED THEN UPDATE SET o.amount = i.prize; -- no finding: the right side of a branch is not read
END;
```

## 17. User-Defined Function Arguments

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE FUNCTION" § Syntax Elements (`<parameter>`, `<param_type>`), "Function Parameters", "Default Values for Parameters" (User-Defined Functions), "DEFAULT EMPTY for Tabular Parameters", "Library Members" § Syntax, "Supported Error Codes" (`ERR_SQL_INV_ARGUMENT` 293, `ERR_SQL_INV_NUM_ARG_FUNC` 316); SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § `<from_clause>`; SAP HANA Cloud, the same topics

A routine or view that calls a user-defined function with arguments that do not fit fails when SAP HANA creates it; a script fails when the statement runs. `HANA-LINT-416` compares a call of a function of the same file or of the workspace schema index with its parameter list, as `HANA-LINT-410` does for a `CALL` (§11).

### 17.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| Every parameter of a function is an input: `[IN] <param_name> <param_type>`. Its type is a SQL type, `<sql_type> ARRAY`, a table type, `TABLE (...)` or any table type | "CREATE FUNCTION" § Syntax Elements |
| A table function is read in a `FROM` clause, `<name>(<arguments>)`; a scalar function in an expression, such as the select list or a `WHERE` condition | "CREATE FUNCTION", "SELECT Statement (Data Manipulation)" § `<from_clause>` |
| A table parameter of a scalar function takes a table variable, a table or a view; a table name stands without `:` | "CREATE FUNCTION" § Syntax Elements |
| An input parameter may have a default (`DEFAULT <value>`; a table name or `EMPTY` for a table parameter). A call may leave out the parameters with a default, by position at the end of the list (`f()`) or by naming the others (`<parameter> => <value>`), in a table function and in a scalar function | "Default Values for Parameters", "DEFAULT EMPTY for Tabular Parameters" |
| A library member function is called as `<library>:<member>(...)` | "Library Members" § Syntax |
| SAP HANA rejects a function call with the wrong number of arguments or an argument of the wrong type | "Supported Error Codes" |

**Read with care**, each in favour of no finding (§1 rule 2), as in §11.1: a call that mixes positional and named arguments binds only the named ones, and rows 1, 3 and 4 of §17.4 apply to it.

### 17.2 Calls

A call is `[<database>.][<schema>.]<name>(<arguments>)`, outside strings and comments, where `<name>` is no reserved word and, written without a qualifier and without double quotes, no function of library `SYS` (those are `HANA-LINT-411`'s, §12). Not a call, so not read:

- a name after `.`, `:`, `NEW`, `CALL`, `AS`, `FUNCTION`, `PROCEDURE`, `TABLE`, `VIEW`, `TYPE`, `CURSOR`, `INTO`, `UPSERT`, `REPLACE` or `REFERENCES`, after `IF NOT EXISTS`, after `INDEX [IF NOT EXISTS] [<schema>.]<name> ON`, or after `CREATE | ALTER | REFRESH | DROP STATISTICS [[<schema>.]<name>] ON` (SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE STATISTICS Statement (Data Definition)" § Syntax; without the verb, `STATISTICS` may be a table of a join; `IF NOT EXISTS` before a table or index name: data lake Relational Engine, SAP HANA Cloud, Data Lake SQL Reference for Data Lake Relational Engine, "CREATE TABLE Statement for Data Lake Relational Engine" and "CREATE INDEX Statement for Data Lake Relational Engine" § Syntax): the name of an object that a statement creates, of a table that it changes, or a method (`:lt.SEARCH(...)`, `shape.ST_X()`);
- a name whose `)` is followed by `AS (`: a `WITH` query with a column list;
- a name without a schema that the resolver gives the role of a column (`sql-intellisense.md` §8.3), and a declared type;
- a library member (`lib:f(...)`, `"lib":f(...)`), and a call with an empty argument (`f(1, , 2)`) or a trailing `,`.

A call with a schema is checked as one without, in every place below. A spatial method of a column (`shape.ST_X()`, `t.shape.ST_X()`) and a `SYS` function with its schema (`SYS.ABS(...)`) have the same form; they stay silent because the lookup finds no function of that name in the schema `SHAPE` or `SYS`.

**Where.** In a routine body (§1 items 5 and 6) except in a `LIBRARY` and in a routine with `##IF` / `##ifdef` conditional compilation (§9.2); in a routine header (a parameter default); and outside routines: the statements of an `.sql` script, the query of a view (`.hdbview`, the SQL in `query` of a Classic view, §16.2).

**The called function.** By the lookup of §11.2, with `function` in place of `procedure`:

- **In a routine** a function of the file comes first. When a routine of the file has the call's last name part, the file decides: the callee is known when exactly one of them is a function, of the same schema as the call (§11.2), whose parameter list the resolver reads in full, without a name given twice and without conditional compilation. A procedure of that name keeps the call silent.
- **Else, and outside routines,** the workspace schema index: every object the reference matches, the analyzed document's own objects not counted, ends at a `function` through synonyms, and all have the same parameter list, read in full (`parametersComplete`).
- **Outside routines** the call follows §11.5 as a top-level `CALL` does: the current schema of the last `SET SCHEMA` before it, and silence when the text creates, alters, drops or renames an object of the function's name anywhere (dynamic SQL included), or when the statement holds a client's placeholder (`&id`, `${id}`).

Without the index only the functions of the file are known, and only in routines.

### 17.3 Arguments

The arguments are split at the top-level commas; `<parameter> => <value>` names its parameter.

| Argument | Form | Checked |
| :--- | :--- | :--- |
| `?` | a parameter marker | no |
| `:id` outside routines | a named parameter that some clients bind | no |
| `lt`, `orders`, `sales.orders`, `"ORDERS"`: one to three name parts, none a reserved word, for a table parameter | a table variable, table or view name | no |
| the same for any other parameter | a variable or a column | its kind and type: of the symbol the resolver links, else of the column (§8.2) |
| anything else: `:lv_x`, a literal, an expression, a function call | a value | its kind and type by §8 |

### 17.4 `HANA-LINT-416` — Function Argument Does Not Fit the Parameter

- **Trigger:** a call of §17.2 in one of the rows below.
- **Severity:** `error`.

| # | Finding | Span | Message |
| :--- | :--- | :--- | :--- |
| 1 | More arguments than parameters | from the first argument too many (its name, for a named one) to the last argument | `"app::rate" has 1 parameter, and this call passes 2 arguments.` |
| 2 | A parameter without a default that no argument binds: by position, one after the last argument; by name, one that no argument names | the function name | `"app::open_days" needs a value for 'n': the parameter has no default.` / `... for 'iv_from' and 'n': the parameters have no default.` |
| 3 | A named argument the function does not have | the name before `=>` | `"app::rate" has no parameter 'iv_amt'.` |
| 4 | A named argument given twice | the second name | `'amount' is given twice in this call of "app::rate".` |
| 5 | A kind that does not fit, as row 6 of §11.4 | the argument without `:` | `'lt_orders' is a table variable, and parameter 'amount' of "app::rate" takes a scalar value (DECIMAL(15, 2)).` / `This argument is a scalar value (INTEGER), and parameter 'it_closed' of "app::open_days" takes a table.` |
| 6 | A scalar type that does not convert from the argument's type to the parameter's: the conversion catalog (§7.3) gives `none` or `explicit` on every target platform | the argument without `:` | `Cannot pass a TIME value to parameter 'from_day' of "app::open_days", which is declared as DATE: SAP HANA does not convert TIME to DATE.` |

The function name and the arguments are shown as the call writes them, a parameter name as its declaration writes it. One argument gets at most one finding, the first of rows 5 and 6. Row 6 is silent for a number that a `BOOLEAN` parameter gets, and for a `BLOB` that a string parameter gets: 2.0 SPS 08 converts the number for a function, and the `BLOB` in some calls (§7.5). A procedure takes neither.

- **Not reported:** a call that §17.2 does not read or whose function it does not know; the case of §17.1 *Read with care*; a symbol, column or value of an unknown kind or type, and a pair the conversion catalog does not hold (§7.3); a literal's value; a cursor as an argument; an array parameter's element type; the arguments of a function that `CALL` names, which is no procedure (`HANA-LINT-410` stays silent on it, §11.2).

```sql
-- open_days.hdbfunction, another file of the workspace
FUNCTION "app::open_days" (IN from_day DATE, IN n INTEGER, IN it_closed TABLE (day DATE) DEFAULT EMPTY)
RETURNS TABLE (day DATE, open INTEGER) AS BEGIN
  RETURN SELECT :from_day AS day, :n AS open FROM dummy;
END

-- rate.hdbfunction, another file of the workspace
FUNCTION "app::rate" (IN amount DECIMAL(15, 2)) RETURNS r DECIMAL(15, 2) AS BEGIN
  r = :amount * 2;
END

-- v_days.hdbview
VIEW "app::v_days" AS SELECT day FROM "app::open_days"(CURRENT_DATE);   -- HANA-LINT-416: n needs a value

-- p_price.hdbprocedure
PROCEDURE "app::p_price" (IN iv_amount DECIMAL(15, 2), IN iv_time TIME, OUT ev_net DECIMAL(15, 2)) AS BEGIN
  DECLARE lt_days TABLE (day DATE);
  ev_net = "app::rate"(:iv_amount, 2);                                     -- HANA-LINT-416: 2 arguments for 1 parameter
  ev_net = "app::rate"(amt => :iv_amount);                                 -- HANA-LINT-416 twice: no parameter amt; amount needs a value
  lt_days = SELECT day FROM "app::open_days"(:iv_time, 3);                 -- HANA-LINT-416: TIME to DATE
  lt_days = SELECT day FROM "app::open_days"(CURRENT_DATE, :lt_days);      -- HANA-LINT-416: a table for n

  ev_net = "app::rate"(:iv_amount);                                        -- no finding
  lt_days = SELECT day FROM "app::open_days"(CURRENT_DATE, 3);             -- no finding: it_closed has a default
  lt_days = SELECT day FROM "app::open_days"(n => 3, from_day => '2024-01-31', it_closed => :lt_days);  -- no finding
  lt_days = SELECT day FROM "app::open_days"(?, ?);                        -- no finding: parameter markers
END
```

## 18. Data Type Sizes

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Character String Data Types", "Binary Data Types", "Numeric Data Types", "SQL Error Codes"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics; SAP HANA SQLScript Reference for SAP HANA Platform and SAP HANA Cloud, SAP HANA SQLScript Reference, "Scalar Data Types", "Built-in Library: SQLSCRIPT_STRING"; SAP HANA HDBTable Syntax Reference, "Table Configuration Syntax"; SAP HANA Core Data Services (CDS) Reference, "CDS Primitive Data Types"

### 18.1 Facts

The limits are those of the catalog: `length`, `precision` and `scale` of a type (§7.1), and `confirmedLengths` for the lengths that a system accepts elsewhere than in the column of a table. A size outside them is one of these errors ("SQL Error Codes"):

<!-- wording: facts -->
| Code | Type name | Raised for |
| :--- | :--- | :--- |
| 267 | `ERR_SQL_LONG_LEN_TYPE` | a length above the largest one |
| 318 | `ERR_SQL_DECIMAL_PRECISION` | a `DECIMAL` precision out of range |
| 319 | `ERR_SQL_DECIMAL_SCALE` | a `DECIMAL` scale out of range |
| 338 | `ERR_SQL_ZERO_LEN_NOT_ALLOWED` | a length of zero |

**Read with care**, each in favour of no finding (§1 rule 2):

- **SQLScript.** A `VARCHAR` or `NVARCHAR` of a routine may have up to 8388607 characters ("Scalar Data Types"). The built-in library `SQLSCRIPT_STRING` returns a table with a column of that length, so the limit also holds for the columns of an inline `TABLE (...)` or `ROW (...)` of a routine. Whether it holds for a `CAST` in a routine is not stated; the larger limit is used. The guides extend no other type: `VARBINARY` and `ALPHANUM` keep theirs.
- **On 2.0 SPS 08** the limits of the guides hold for the columns of tables, table types and temporary tables. Elsewhere the largest length depends on the position:

  | Position (`confirmedLengths`) | `VARCHAR`, `NVARCHAR` | `VARBINARY` | `ALPHANUM` |
  | :--- | ---: | ---: | ---: |
  | a scalar parameter, variable or result of a routine, a cursor parameter (`variable`) | 2147483647 | 2147483647 | 127 |
  | a column of `TABLE (...)` or `ROW (...)`, also in `RETURNS` (`tableColumn`) | 1073741823 | 5000 | 127 |
  | the element of an array (`arrayElement`) | 1073741823 | 2147483647 | no array (7) |
  | a variable of a library (`libraryVariable`) | 5000 | no such variable (7) | not asked |
  | `CAST`, in a routine, a query and a view (`cast`) | 2147483647 | 2147483647 | 127 |

  A length of 0 is 338 in a declaration. `CAST` takes 0 and negative lengths. Above the limit the code is 267, 384 for an `ALPHANUM` in `CAST`, and 314 for a number above 2147483647. A view reports a column of a `CAST` over 5000 with 5000. `DECIMAL` is 318 and 319 in a declaration and in `CAST`.

  `INSERT INTO`, `UPDATE` and `DELETE` on a table variable are error 7 when it has a `VARCHAR` or `NVARCHAR` column longer than 65535. A `VARCHAR(65535)` gives the general error 2. A query, an assignment to a cell and the operators `.INSERT` and `.DELETE` work. Not reported.
- **SAP HANA Cloud** was not asked, so `[CLOUD]` keeps the limits of its guides. A length that 2.0 SPS 08 accepts is reported only when `[CLOUD]` is the one target platform.
- **Classic tables.** The examples of "Table Configuration Syntax" have a `DECIMAL` column with a precision of 2 and a scale of 3. In a key-value file a scale above the precision is therefore not reported, only one above the largest precision.
- **`JSON_TABLE`.** An example of the SAP HANA Cloud guides gives a column of `JSON_TABLE` an `NVARCHAR` length far above 5000. The column definitions of table functions in `FROM` are not checked.
- **CDS.** The CDS guide gives other limits than the SQL guides for the same types: `String` up to 1333 or 5000 depending on the use, `Binary` up to 4000, `Decimal` up to a precision of 34. The error codes above are those of SQL statements. Element types of `.hdbdd` and `.hdbcds` files are not checked.

### 18.2 Positions

| Position | Largest length on `[XSC]` `[XSA]` `[HDI]` | on `[CLOUD]` |
| :--- | :--- | :--- |
| The columns of `[CREATE] ... TABLE <name> ( ... )`, not of a virtual table, also inside a routine | `length.max` | `length.max` |
| The columns of `ALTER TABLE <name> { ADD \| ALTER } ( ... )` | `length.max` | `length.max` |
| The columns of `[CREATE] TYPE <name> AS TABLE ( ... )` | `length.max` | `length.max` |
| The columns of `table.columns` in a Classic `.hdbtable` or `.hdbstructure` `[XSC]`: `length`, `precision`, `scale` | `length.max` | — |
| The declared type of a routine or an `SQL FUNCTION`: parameters, scalar `RETURNS`, header declarations, `DECLARE`, cursor parameters | `variable` | `length.sqlscriptMax` |
| The columns of an inline `TABLE (...)` or `ROW (...)` of these | `tableColumn` | `length.sqlscriptMax` |
| The element type of an array | `arrayElement` | `length.sqlscriptMax` |
| The variables of a library | `libraryVariable` | `length.sqlscriptMax` |
| `CAST(... AS <type>)` in a routine | `cast` | `length.sqlscriptMax` |
| `CAST(... AS <type>)` anywhere else, views included | `cast` | `length.max` |

Without a value of its own, a position has `length.sqlscriptMax`, and a type without that `length.max`. The smallest length is `length.min`. `cast` has none.

A `.hdbmigrationtable` is read without its marker lines, every version and migration section included.

### 18.3 `HANA-LINT-417` — Data Type Size Outside Its Limits

- **Trigger:** a type at a position of §18.2 in one of the rows below, on every target platform that has the type. `BINARY` is checked only when `[CLOUD]` is a target, `ALPHANUM` only when another platform is; a Classic key-value file is checked with the limits of `[XSC]`.
- **Severity:** `error`.
- **Span:** the number.

| # | Type | Reported when | Code | Message |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `VARCHAR`, `NVARCHAR`, `ALPHANUM`, `VARBINARY`, `BINARY` | the length is 0 (not in `CAST` on `[XSC]` `[XSA]` `[HDI]`) or above the limit of its position | 338, 267, 384, 314 | `The length 6000 is outside the range of NVARCHAR (1 to 5000).` |
| 2 | `DECIMAL`, `DEC` | the precision is 0 or above 38 | 318 | `The precision 40 is outside the range of DECIMAL (1 to 38).` |
| 3 | `DECIMAL`, `DEC` | the scale is negative or above the precision | 319 | `The scale 6 is outside the range of DECIMAL with precision 5 (0 to 5).` |

One type gets at most one finding, the first of rows 2 and 3. In a key-value file the range of row 3 is `(0 to 38)` without the precision.

- **Not reported:** a type without a size; a size that is no whole number (a placeholder, a macro); a type whose size the catalog does not limit (`CHAR`, `NCHAR`, `SHORTTEXT`); `FLOAT(<n>)`, the dimension of a vector and the cardinality of an array; the parameters of a view; the columns of a virtual table, which come from the remote source; statements in a string of dynamic SQL.

```sql
CREATE COLUMN TABLE parcel_notes (
  id INTEGER,
  note NVARCHAR(6000),              -- HANA-LINT-417: 1 to 5000
  label VARCHAR(0),                 -- HANA-LINT-417
  weight DECIMAL(40, 2),            -- HANA-LINT-417: precision 1 to 38
  height DECIMAL(5, 6),             -- HANA-LINT-417: scale 0 to 5
  width DECIMAL(38, 38)             -- no finding
);
ALTER TABLE parcel_notes ADD (stamp VARBINARY(5001));      -- HANA-LINT-417
SELECT CAST(note AS NVARCHAR(9000)) FROM parcel_notes;     -- no finding: 5000 is the limit of a column

CREATE PROCEDURE p_notes (IN iv_note NVARCHAR(6000)) AS BEGIN   -- no finding: SQLScript
  DECLARE lv_none NVARCHAR(0);                                  -- HANA-LINT-417: 1 to 2147483647
  DECLARE lt_notes TABLE (note NVARCHAR(6000));                 -- no finding: SQLScript
  DECLARE lt_stamps TABLE (stamp VARBINARY(6000));              -- HANA-LINT-417: 1 to 5000
  lv_none = :iv_note;
END;
```

## 19. Names Given Twice

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SQL Error Codes", "SELECT Statement (Data Manipulation)" § `<from_clause>`, "CREATE TABLE Statement (Data Definition)" § `<table_contents_source>`, `<column_constraint>`, `<table_constraint>`, `<association_def>`, "CREATE VIEW Statement (Data Definition)" § `<column_list>`, `<parameterized_view_clause>`, `<with_association_clause>`; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics; SAP HANA Troubleshooting and Performance Analysis Guide, "SQL Error Reference"

### 19.1 Facts

<!-- wording: facts -->
| Code | Type name | Raised for |
| :--- | :--- | :--- |
| 271 | `ERR_SQL_DPLC_ALIAS` | an alias given twice |
| 272 | `ERR_SQL_DPLC_COLUMN` | a column name given twice |
| 457 | `ERR_SQL_DPLC_CONSTRAINT` | a constraint name given twice |
| 672 | `ERR_SQL_DPLC_ASSOCIATION` | an association name given twice |

SAP HANA stores an unquoted name in upper case and a quoted one as written, so `id`, `ID` and `"ID"` are one name and `"id"` is another. The names of a Classic key-value file keep their letter case.

**Read with care:**

- **One name for two tables.** The guides give only the names of 271 and 387 (`ERR_SQL_AMBG_TABLE`), and no source shows a statement (`EXTERNAL_SOURCES.md` S13). On 2.0 SPS 08:
  - `FROM t, t` and `FROM t AS x, u AS x` are accepted while no column carries the name: `SELECT COUNT(*)`, or a column that only one of the tables has. A column that both have is 268 (`ERR_SQL_AMBG_COLUMN`);
  - a column with the name (`x.id`) or `x.*` is 387, in every clause of the query;
  - 271 is raised when the later item is a subquery, and for an alias given twice in `UPDATE ... FROM`.

  So the finding is an `error` in the last two cases, else a `warning`.
- **The select list of a view.** 335 (`ERR_SQL_EXST_ALIAS`) reads like the error for an alias given twice there, and again no source shows a statement that raises it. A view needs a different name for each column, as a table does; SAP Community reports 272 for a view whose select list reads a column of the same name from two tables, and 2.0 SPS 08 raises it for a view and for `CREATE TABLE ... AS`. No tested statement raises 335. Items without an alias are therefore checked, too: `SELECT a.id, b.id`.
- **Other queries.** A query that defines no view or table may return two columns of one name. Whether a derived table, a `WITH` query or a table variable may have them is not stated, so none of them is checked. On 2.0 SPS 08:
  - a derived table, a `WITH` query, a cursor and `INSERT ... SELECT` may, until a query reads the name (268);
  - a table variable may not: 1326 (§15.1);
  - a second `WITH` query of one name is 290, also when nothing reads the queries; 268 when a query reads a column that both have.

### 19.2 Positions

| # | Names that must differ | Read in |
| ---: | :--- | :--- |
| 1 | the aliases of the items of a `FROM` clause: tables, functions, table variables, derived tables | every `SELECT`, and an `UPDATE` with a `FROM` clause |
| 2 | the tables, views, `WITH` queries and table variables of a `FROM` clause that have no alias; the schema is part of the name | the same |
| 3 | the columns of a list | `[CREATE] ... TABLE <name> ( ... )`, `ALTER TABLE <name> { ADD \| ALTER } ( ... )`, `[CREATE] TYPE <name> AS TABLE ( ... )`; an inline `TABLE ( ... )` of a variable, a parameter or `RETURNS`; the column list of a view; `table.columns` of a Classic `.hdbtable` or `.hdbstructure` `[XSC]` |
| 4 | the output names of a select list: the alias, or the name of the column that an item without one reads | `[CREATE] [PROJECTION] VIEW` and `ALTER VIEW` without a column list, `CREATE TABLE <name> AS ( ... )`, the `query` of a Classic `.hdbview` `[XSC]`; of a set operation, the first query |
| 5 | the names after `CONSTRAINT`, of columns and of the table | the lists of row 3 that may have constraints |
| 6 | the associations: the alias, or the name of the target | `WITH ASSOCIATIONS ( ... )` of a table or view |

**One `FROM` clause.** The tables of a join in parentheses belong to the clause around it. With an alias (`( a JOIN b ON ... ) AS j`) the join is one item, and the names in it are a clause of their own. A subquery, a `WITH` query and each query of a set operation has its own `FROM` clause.

### 19.3 `HANA-LINT-418` — Name Given Twice

- **Trigger:** a name at a position of §19.2 that an earlier name of the same row and statement has. A third one is reported, too.
- **Severity:** `error`. Rows 1 and 2 `warning`, but `error` when a column of the query carries the name (`x.id`, `x.*`), and in row 1 also when the later item is a subquery or the statement an `UPDATE` (§19.1). The subqueries of the query do not count for this.
- **Span:** the later name. In row 2 the name of the table with its schema.

| Row | Code | Message |
| ---: | :--- | :--- |
| 1 | 271, 387 | `Duplicate alias 'o': 'orders' in this FROM clause already has it.` For a derived table or join: `an item in parentheses` |
| 2 | 387 | `'orders' is named twice in this FROM clause without an alias, so its columns are ambiguous. Give one of the two an alias.` |
| 3 | 272 | `Duplicate column 'ID': column 1 of the list, 'id', has the same name.` In a key-value file without the name of the first column, which is the same |
| 4 | 272 | `Duplicate column 'id': 'c.id' in the select list of this view already gives the name. Give one of the two another alias.` |
| 5 | 457 | `Duplicate constraint name 'uq_code': an earlier constraint of this table, 'UQ_CODE', has the same name.` |
| 6 | 672 | `Duplicate association 'customer': an earlier association, 'CUSTOMER', has the same name.` |

- **QuickFix:** none. The new name is the author's choice, and the references to the old one have to follow it.
- **Not reported:** an alias that is the name of another table of the clause (`FROM orders, items AS orders`); tables of the same name in different schemas, or one with and one without its schema; a function called twice without an alias; the target of an `UPDATE` that its `FROM` clause names again; the columns that a `*` stands for; an item without an alias that is an expression, a constant or a function (`NULL`, `CURRENT_DATE`); the constraints of other tables; CDS files; statements in a string of dynamic SQL.

```sql
CREATE COLUMN TABLE couriers (
  id INTEGER,
  code NVARCHAR(10) CONSTRAINT uq_code UNIQUE,
  "ID" INTEGER,                                      -- HANA-LINT-418: 'id' is stored as ID
  "code" NVARCHAR(10),                               -- no finding: another letter case
  CONSTRAINT UQ_CODE CHECK (id > 0)                  -- HANA-LINT-418
);

SELECT c.id FROM couriers AS c JOIN stops AS C ON c.id = c.courier_id;   -- HANA-LINT-418 on the second alias
SELECT COUNT(*) FROM couriers, couriers;                                 -- HANA-LINT-418, a warning: no column carries the name
SELECT c.id FROM couriers AS c
  WHERE EXISTS (SELECT 1 FROM stops AS c WHERE c.day = CURRENT_DATE);    -- no finding: two FROM clauses

CREATE VIEW courier_stops AS
  SELECT c.id, s.id FROM couriers AS c JOIN stops AS s ON s.courier_id = c.id;         -- HANA-LINT-418 on s.id
CREATE VIEW courier_stop_ids (courier, stop) AS
  SELECT c.id, s.id FROM couriers AS c JOIN stops AS s ON s.courier_id = c.id;         -- no finding: the view names its columns
```

## 20. Grouped Queries

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SQL Error Codes", "SELECT Statement (Data Manipulation)" § `<group_by_clause>`, § `<having_clause>`, § `<order_by_clause>`, "Aggregate Functions", "Window Functions and the Window Specification", "GROUPING Function (Miscellaneous)", "GROUP_SCORE Function (Miscellaneous)"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics; SAP HANA Spatial Reference, "GROUP CLUSTER BY" and the topics of the `ST_...Aggr` functions

A query groups when it has a `GROUP BY` clause, or an aggregate function in its select list or `HAVING`. It then returns one row for each group, and a column that is neither grouped nor aggregated has no single value for that row.

### 20.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| 276, `ERR_SQL_NOT_SINGLE_GROUP`: an aggregation or a grouping is missing | "SQL Error Codes" |
| 277, `ERR_SQL_NOT_GROUP_EXP`: an expression is not one of `GROUP BY` | "SQL Error Codes" |
| An item of `GROUP BY` is an expression, a list in parentheses, or `GROUPING SETS`, `ROLLUP` or `CUBE` with options and a list; a list in parentheses may have an `ORDER BY` | "SELECT Statement (Data Manipulation)" |
| Items next to a grouping set belong to every set of it | "SELECT Statement (Data Manipulation)" |
| `ORDER BY` takes an expression or the position of a select item | "SELECT Statement (Data Manipulation)" |
| An aggregate function with a window specification (`OVER`) is a window function | "Window Functions and the Window Specification" |
| `GROUP_SCORE` reads the rows of a group, though the guides do not list it as an aggregate function | "GROUP_SCORE Function (Miscellaneous)" |
| `GROUP CLUSTER BY` groups the rows by the place of a geometry | "GROUP CLUSTER BY" |

**Read with care:**

- **276 and 277.** The guides give only the names. SAP Community questions show 277 for a selected column that `GROUP BY` leaves out; no source shows a statement that raises 276 (`EXTERNAL_SOURCES.md` S14). Its name fits a query without `GROUP BY`. The messages of the rule name no code. On 2.0 SPS 08 a query with `GROUP BY` gives 277, also in `HAVING` and `ORDER BY`. One without it gives 260, and 277 for a column in `HAVING`. `SELECT *` with a `GROUP BY` that leaves out one of its columns is 260, too, and `t.*` 277; both work when every column is grouped. No tested statement raises 276.
- **Aliases.** The guides do not say whether `GROUP BY` may name an alias of the select list. If a `GROUP BY` item has the name of an alias, both the column of that name and the expression with the alias count as grouped. An alias in `HAVING` is error 260 by a SAP Community answer, and is left to that error. On 2.0 SPS 08 the alias is 260 in both clauses, also in `ROLLUP`, and a name that is both means the column.
- **Positions.** The syntax of `ORDER BY` has a position, that of `GROUP BY` has none. A query with a number as a `GROUP BY` item is not checked. On 2.0 SPS 08 the number is a constant and no position, so the columns of the select list are 277.
- **Equal expressions.** The guides do not say when two expressions are the same. §20.3 compares their text, and stays silent where another spelling could be the same expression. 2.0 SPS 08 compares what the expressions consist of:
  - spaces, letter case, qualifiers and parentheses around the whole do not count, nor does the spelling of a synonym: `UCASE` is `UPPER`, and `CAST(n AS BIGINT)` is `TO_BIGINT(n)`;
  - a grouped expression may be a part of a larger one: `(n + 1) * 2` with `GROUP BY n + 1`;
  - the order of operands counts (`1 + n`), and so do another function or operator for the same result (`CONCAT` and `||`) and another number (`1.0`);
  - a column of a grouped expression alone or in another expression is 277, as is the equal column of a joined table.

### 20.2 Positions

Every query that §16.2 checks and that has a `FROM` clause, each `SELECT` of a set operation, `WITH` clause or subquery for itself.

| Place | Checked |
| :--- | :--- |
| Select list | every item |
| `HAVING` | the condition; not a name that is an alias of the select list |
| `ORDER BY` | every item; not a name that the select list gives a column, a position, or the `ORDER BY` after a set operation, which sorts the result of all its queries |

In these places a name counts as a column under the rules of §16.3. It is not checked in the arguments of

- an aggregate function: category `aggregate` of `builtin-functions.json`, and the spatial functions `ST_...Aggr`;
- a window function, `WITHIN GROUP ( ... )` and `OVER ( ... )` included;
- a function that reads the rows of a group: `GROUP_SCORE`, `ST_AsMVT` and the other functions with clause syntax (catalog role `clause-syntax-call`), and any call with an `ORDER BY` in its arguments.

A subquery in these places is a query of its own.

### 20.3 Grouped Columns and Expressions

The items of `GROUP BY` are read through parentheses and through the lists of `GROUPING SETS`, `ROLLUP` and `CUBE`. A column of any of the sets is grouped.

- **Column.** Names compare as SAP HANA stores them. A qualifier counts only when both names have one: `GROUP BY t.c` groups `c` and `t.c`, but not `u.c`, also when a join makes the two equal.
- **Expression.** An expression in the text that has the tokens of a grouped one is grouped. Letter case of unquoted names, white space, comments and qualifiers do not count: `UPPER(t.name)` and `upper("NAME")` are the same.
- **Column inside a grouped expression.** With `GROUP BY UPPER(name)`, the column `name` is reported where it is a whole select or `ORDER BY` item. In another expression (`LOWER(name)`, `SUBSTRING(name, 1, 3)`) it is not: SAP HANA may read a different spelling as the grouped expression.

### 20.4 `HANA-LINT-419` — Column Neither Grouped nor Aggregated

- **Trigger:** a column of the query at a position of §20.2 that is not grouped by §20.3; without `GROUP BY` also a `*` or `t.*` of the select list, since every table has a column.
- **Severity:** `error`.
- **Span:** the column with its qualifier.

| Query | Message |
| :--- | :--- |
| With `GROUP BY` | `'o.status' is neither in GROUP BY nor inside an aggregate function, so it has no single value for a group.` |
| Without | `'status' is not inside an aggregate function. The query has aggregate functions and no GROUP BY, so it returns one row for all rows.` |

- **QuickFix**, with a `GROUP BY` clause: `Add 'o.status' to GROUP BY`. It adds the column as written after the last item, also after a grouping set. It is not preferred: it can change the number of rows, and an aggregate function around the column may be what was meant. Without `GROUP BY` there is none.
- **Not reported:**
  - a column of a query around the subquery. In a subquery of an expression or after `LATERAL`, a name without a qualifier counts only when a table of the subquery is known to have it (§16.2); a qualified name always when its qualifier names a table of the subquery;
  - a name that no table of the query has when all are known, which `HANA-LINT-415` reports in the select list;
  - a variable or parameter, with or without `:`, literals, functions without parentheses, a name that starts with `$`;
  - a name with more than two parts, a method call or cell of a column (`shape.ST_X()`, `c[1]`), the sole argument of a function that is not built in, which may be a table;
  - `SELECT *` with `GROUP BY`: whether the clause names every column depends on the table. `HANA-PERF-004` reports the `*`;
  - a query with `GROUP CLUSTER BY`, an empty `GROUP BY` item, or one that is a number, a keyword or a column followed by a word (`GROUP BY c HAVNG ...`), and one with a `BY` that follows neither `GROUP` nor `ORDER` (`GROP BY c`);
  - a query whose only aggregate function stands in `ORDER BY`;
  - CDS views (`.hdbcds`, `.hdbdd`), whose `group by` has names of its own (`cds.md` §4), and dynamic SQL that is no static string.

```sql
SELECT o.region, o.status, SUM(o.amount) AS total       -- HANA-LINT-419 on o.status
  FROM orders AS o
  GROUP BY o.region
  HAVING SUM(o.amount) > 0 AND o.priority = 1           -- HANA-LINT-419 on o.priority
  ORDER BY total DESC, o.created_at;                    -- HANA-LINT-419 on o.created_at

SELECT region, COUNT(*) FROM orders;                    -- HANA-LINT-419: no GROUP BY
SELECT region, COUNT(*) OVER (PARTITION BY region) FROM orders;               -- no finding: a window function
SELECT UPPER(region), region, COUNT(*) FROM orders GROUP BY UPPER(region);    -- HANA-LINT-419 on the second item
SELECT region, status, COUNT(*) FROM orders GROUP BY ROLLUP(region, status);  -- no finding

SELECT c.id, (SELECT MAX(o.amount) + c.credit FROM orders AS o WHERE o.customer_id = c.id) AS best
  FROM customers AS c;                                  -- no finding: c belongs to the query around
```

## 21. Query Shapes

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SQL Error Codes", "SELECT Statement (Data Manipulation)" § `<select_list>`, § `<from_clause>`, § `<where_clause>`, § `<group_by_clause>`, § `<set_operator>`, § `<order_by_clause>`, "CREATE VIEW Statement (Data Definition)" § `<column_list>`, "ALTER VIEW Statement (Data Definition)" § `<column_list>`, "Aggregate Functions", "Window Functions and the Window Specification"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics; SAP HANA Core Data Services (CDS) Reference, "Create Unions for an SAP HANA CDS View in SAP Business Application Studio"; SAP HANA JSON Document Store Guide, "SELECT Statement"

`HANA-LINT-420` reports queries that SAP HANA rejects whatever the tables hold: a qualifier that no table has, an aggregate function where none may stand, a sort position past the select list, and lists of columns whose lengths differ.

### 21.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| 263, `ERR_SQL_INV_ALIAS`: a wrong alias name | "SQL Error Codes" |
| 275, `ERR_SQL_NOT_FUNCTION`: an aggregate function where none may stand | "SQL Error Codes" |
| 278, `ERR_SQL_NESTED_WO_GROUP`: nested aggregate functions, `GROUP BY` missing | "SQL Error Codes" |
| 279, `ERR_SQL_TOO_DEEP_NESTED`: an aggregate function in another one | "SQL Error Codes" |
| 280, `ERR_SQL_ORDER_EXCEED_NUM`: a number of `ORDER BY` that no select item has | "SQL Error Codes" |
| 426, `ERR_SQL_NUM_COLUMN_MISMATCH`: numbers of columns differ | "SQL Error Codes" |
| A position in `ORDER BY` is an unsigned integer that counts the entries of the select list | "SELECT Statement (Data Manipulation)" |
| The column list of a view has as many names as its query returns columns | "CREATE VIEW Statement", "ALTER VIEW Statement" |
| Every `SELECT` of a union returns the same number of columns | "Create Unions for an SAP HANA CDS View" (CDS Reference) |
| `a.b` may also be a path: from an association of the table to a column of its target, or into a document of a JSON collection | "SELECT Statement (Data Manipulation)", "SELECT Statement" (JSON Document Store) |
| An item of a grouping set may be a list with an `ORDER BY` of its own | "SELECT Statement (Data Manipulation)" |

**Read with care:**

- **Codes.** The guides give the names of the codes and no statement that raises them. The messages of the rule name no code. An unknown qualifier gives 260 on 2.0 SPS 08, as in an SAP Community question (`EXTERNAL_SOURCES.md` S15), so 263 stands for something else, and no tested statement raises it. The same release gives 275 for an aggregate function in `WHERE`, `ON`, `GROUP BY` and `SET`, 280 for a position, and 293 for a column list of a view with another length. In the column list of an insert and after `FOR UPDATE OF` an unknown qualifier is 383.
- **`SET`.** An SAP Community question shows 275 for a `SUM` in the `SET` of an `UPDATE ... FROM` (S22). `SET` computes one value for each changed row, so the rule takes it that no aggregate function may stand there. No source covers the branches of `MERGE INTO`, which are not checked. On 2.0 SPS 08 an aggregate function is 275 in each part of `MERGE INTO`, and in `SET` and `WHERE` of `UPDATE ... FROM`.
- **Nested aggregate functions.** 278 suggests that they need a `GROUP BY`, 279 that they are never allowed. An SAP Community question shows 279 for `SUM(COUNT(...))` without `GROUP BY`; no source shows a query with one. So one function inside another is reported only without `GROUP BY`; a third level is reported always, since both names rule it out. 2.0 SPS 08 raises 279 for one function inside another in every query, with `GROUP BY` and without, also in `HAVING` and `ORDER BY`.
- **Set operators.** The guides state the equal number of columns for unions. They say nothing about `INTERSECT` and `EXCEPT`, which are not checked. No source names the code. On 2.0 SPS 08 it is 426 for `UNION [ALL]`, `INTERSECT`, `EXCEPT` and `MINUS`; two columns whose types do not convert are 266.
- **`LATERAL`.** As in §16.1, a subquery in the `FROM` clause does not read the tables next to it without `LATERAL`.

### 21.2 Checks

The rule reads the queries and the statements that change a table as §16.2 does, each `SELECT` of a set operation, `WITH` clause or subquery for itself, and the view definitions of the text.

| Check | Place |
| :--- | :--- |
| Qualifier | `x.c` and `x.*` in the select list; `x.c` in `ON`, `WHERE`, `GROUP BY`, `HAVING`, `ORDER BY` (not after a set operation), and where §16.2 checks names in a statement that changes a table |
| Aggregate function | `WHERE` and `ON`, also of `UPDATE`, `DELETE`, `UPSERT`, `REPLACE` and `MERGE INTO`; `GROUP BY`; the values of `UPDATE ... SET`, also with a `FROM` clause |
| Nested aggregate function | select list, `HAVING`, `ORDER BY` |
| Position | each item of the query's `ORDER BY` that is an integer and nothing else but `COLLATE`, `ASC`, `DESC` or `NULLS` |
| Union | each query after `UNION [ALL]`, against the first query of the set operation |
| View | the column list of `CREATE VIEW`, `ALTER VIEW` and `VIEW` (HDI), against the query |

**Qualifiers.** A qualifier is known when it names a table of the query or of a query around it that the subquery reads (§16.2): by its alias, by its name, or by the name behind an alias. Otherwise `x.c` may still be a path. The severity follows what is known of the tables that the query reads:

| Tables | Result |
| :--- | :--- |
| All known in full (§16.2), none with a column or association `x` | `error` |
| One is not known, but it has an alias or stands next to another table | `warning`: the database may hold an association of that name |
| One is not known, and it is the only table of its query and has no alias (`SELECT "address"."city" FROM customers`) | no finding |

Table variables have neither associations nor documents and count as known.

**Aggregate functions** are those of §20.2. With `OVER` they are window functions and no aggregate functions. In a subquery, an aggregate function over a column of the query around it may belong to that query, so it is reported only when all its columns are certain to be the subquery's own (§20.4).

**Numbers of columns.** A select list without `*` returns one column for each item. A `*` counts when the columns of its tables are known in full (§16.2); hidden columns do not count. Otherwise the number is not known, and nothing that depends on it is reported.

### 21.3 `HANA-LINT-420` — Query That SAP HANA Rejects

- **Trigger:** a check of §21.2 that fails.
- **Severity:** `error`; `warning` for a qualifier when a table is not known.

| Case | Message | Span |
| :--- | :--- | :--- |
| Qualifier | `No table of this query is called C.` / `No table of this statement is called C.` | the qualifier |
| Qualifier of a table next to a subquery | `C stands next to this subquery in the FROM clause. A subquery reads the tables next to it only after LATERAL.` | the qualifier |
| `WHERE` of a query | `'SUM' cannot stand in WHERE, which picks the rows before they are grouped. A condition on a group belongs in HAVING.` | the function name |
| `WHERE` of a statement that changes a table | `'SUM' cannot stand in WHERE, which picks single rows. Compute the value in a subquery.` | the function name |
| `SET` of `UPDATE` | `'SUM' cannot stand in SET, which computes a value for each row. Compute the value in a subquery.` | the function name |
| `ON` | `'SUM' cannot stand in an ON condition, which matches single rows. Compute the value in a subquery.` | the function name |
| `GROUP BY` | `'SUM' cannot stand in GROUP BY, which forms the groups that aggregate functions read.` | the function name |
| Nested | `'SUM' stands inside the aggregate function 'MAX'. Compute the inner value in a subquery.` | the inner function name |
| Position | `ORDER BY 3 names no column: the query returns 2.` | the number |
| Union | `This query returns 3 columns, but the first query of the set operation returns 2. The queries of a UNION must return the same number.` | the `SELECT` |
| View, too many names | `The column list has 3 names, but the query of the view returns 2 columns.` | the names past the last column |
| View, too few names | the same | the names |

- **Close name:** a table of the query, or of one around it, whose name is close to the qualifier by the rule of §16.4. The message then ends with the reason and `Did you mean orders?` as in §16.4.
- **QuickFix** (preferred, with a close name): `Replace 'ordres' with 'orders'`.
- **Not reported:**
  - a qualifier that is the name of a variable or parameter of the text, that starts with `$`, or in a name with more than two parts; `s.t` as the whole argument of a function that is not built in, which may be a table;
  - the name of a table that has an alias (`SELECT orders.id FROM orders AS o`): the guides do not say whether it may still be used. 2.0 SPS 08 rejects it with 260;
  - names in a query whose `FROM` clause holds an item that is not read (`workspace-index.md` §3.8), and in a subquery of a statement whose tables are not read;
  - a `SELECT` whose clauses do not read: the next statement follows without a `;`, a `BY` follows neither `GROUP` nor `ORDER`, or the query groups by `GROUP CLUSTER BY`; a condition in which two operands follow each other without an operator (`WHERE a = 1 HAVNG SUM(b) > 1`);
  - window functions in `WHERE`, `ON`, `GROUP BY` or `SET`; aggregate functions in the branches of `MERGE INTO` and in the `WHERE` of `UPDATE ... FROM`;
  - a position in the `ORDER BY` of a window or an aggregate function, and a number in `GROUP BY` (§20.1);
  - the column list of a `WITH` query or of an alias, for whose length the guides state no rule;
  - a view with `WITH ASSOCIATIONS`, whose select list may name associations; CDS views; dynamic SQL that is no static string; routines with conditional compilation (§9.2).

```sql
SELECT o.id, c.name                              -- HANA-LINT-420 on c: the alias is cu
  FROM orders AS o JOIN customers AS cu ON cu.id = o.customer_id
  WHERE SUM(o.amount) > 100                      -- HANA-LINT-420: belongs in HAVING
  GROUP BY o.id, cu.name
  ORDER BY 3;                                    -- HANA-LINT-420: the select list has 2 columns

SELECT MAX(COUNT(*)) FROM orders;                -- HANA-LINT-420: nested
SELECT SUM(COUNT(*)) OVER () FROM orders;        -- no finding: the outer one is a window function

SELECT d.total FROM customers AS c,
  (SELECT SUM(amount) AS total FROM orders AS o WHERE o.customer_id = c.id) AS d;  -- HANA-LINT-420 on c: needs LATERAL

CREATE VIEW order_totals (id, total, currency)   -- HANA-LINT-420 on currency
  AS SELECT id, SUM(amount) FROM orders GROUP BY id;
```

## 22. Ambiguous Columns

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SQL Error Codes", "SELECT Statement (Data Manipulation)" § `<select_list>`, § `<from_clause>`, § `<group_by_clause>`, § `<order_by_clause>`, § `<for_update_clause>`, "MERGE INTO Statement (Data Manipulation)", "Reserved Words"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics; SAP HANA SQLScript Reference for SAP HANA Platform, "Supported Error Codes"; SAP HANA Troubleshooting and Performance Analysis Guide, "SQL Error Reference"

When two tables of a query have a column `id`, the name `id` without a qualifier may mean either, and SAP HANA rejects the query. `HANA-LINT-415` (§16) reports a name that no table has, `HANA-LINT-421` one that several have.

### 22.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| 268, `ERR_SQL_AMBG_COLUMN`: the definition of a column is ambiguous | "SQL Error Codes", "Supported Error Codes" |
| Where two tables of an example with `FOR UPDATE OF` have the same columns, the statement that is marked as valid names its column with the table | "SELECT Statement (Data Manipulation)" |
| A join has an `ON` condition, or is a `CROSS JOIN`. The syntax has neither `NATURAL JOIN` nor `JOIN ... USING (...)`, though `NATURAL` and `USING` are reserved words | "SELECT Statement (Data Manipulation)", "Reserved Words" |
| `ORDER BY` sorts by an expression or by the position of a select item | "SELECT Statement (Data Manipulation)" |

**Read with care:**

- **268.** The guides give only the name. SAP Community questions show it for a column that two joined tables have, with a qualifier as the answer (`EXTERNAL_SOURCES.md` S17).
- **Aliases.** The guides do not say which clauses may read an alias of the select list (§16.1, §20.1). A name that is one is not reported in any clause, also when the alias repeats the name of the column (`o.id AS id`). On 2.0 SPS 08 only `ORDER BY` reads aliases, so the name is ambiguous in every other clause (§16.1).
- **`ORDER BY`.** The guides do not say whether a name in it means a column of the result before it means one of the tables. The rule stays silent where the first reading gives one column, and reports a name that is ambiguous in both. 2.0 SPS 08 does the same: a column of the result comes first, also inside an expression, and two of that name are 268.
- **`ON`.** The guides do not say whether the condition of a join sees the tables that later joins of the clause add, or those before a comma. Only the tables that the join connects count. On 2.0 SPS 08 the condition sees no other table: a name of a later join or from the other side of a comma is 260, also with its qualifier.
- **Hidden columns.** A query may name a `HIDDEN` column (§16.1). Whether it makes a name ambiguous is not stated, so it does not count. On 2.0 SPS 08 it does (268).

### 22.2 Checked Names and Tables

The rule reads the queries and the `ON` condition of `MERGE INTO` as §16.2 does, and the names that count as columns by §16.3, without a qualifier:

| Place | Tables | Silent for |
| :--- | :--- | :--- |
| Select list, `WHERE`, `GROUP BY`, `HAVING` | those of the query | an alias of the select list |
| `ON` | those on both sides of the join, joins in them included | the same |
| `ORDER BY`, not after a set operation | those of the query | the same, and a name that the select list gives the column of one table: `o.id`, `o.*` |
| `ON` of `MERGE INTO` | the changed table and the one after `USING` | — |

**`ORDER BY` with the name in the select list.** The name is ambiguous in both readings, and reported, when the select list takes the column from two tables: `SELECT *`, or `SELECT o.id, c.id`. In `SELECT id ... ORDER BY id` only the select item is reported: with a qualifier there, the sort name is clear.

**A table has the column** when it is certain that the column exists. The list may miss others, unlike in §16.2:

| Table | Counts |
| :--- | :--- |
| Tables, views, table functions and CDS entities of other files, tables that the text creates, `WITH` queries, derived tables, table variables, as in §16.2 | yes, also when their columns are known in part |
| An object of a script that a later step may drop or change (`workspace-index.md` §2.10), or one that several files define differently | no |
| A system view, a calculation view, and a `*` over one: another revision may lack the column (§6.4) | no. A view that names the column (`SELECT schema_name FROM SYS.TABLES`) counts |
| A CDS element that may be structured (§6.4), a hidden column | no |
| A join in parentheses with an alias | one table |

**Two tables are enough.** Other tables of the query may be unknown: they cannot make the name clear. In a subquery the name belongs to the nearest query that has the column. A query around it counts only when no table of the queries inside has the column, and all of these are known in full.

### 22.3 `HANA-LINT-421` — Ambiguous Column

- **Trigger:** a name of §22.2 that at least two tables of the same query have.
- **Severity:** `error`.
- **Message:** `'id' is ambiguous: o and c have a column ID. Put the name of the table that is meant before it.` The tables are named as the query calls them: by alias, by name, as `:lt` for a table variable, or as `a subquery without an alias`.
- **Span:** the name.
- **QuickFix:** `Qualify with 'o'`, one for each table that has the column. None is preferred: only the author knows which table is meant. There is none for a subquery without an alias, nor for a table whose name means another one in the subquery where the name stands.
- **A rule of its own.** The error, its code and its fixes differ from those of `HANA-LINT-415`, and either can be turned off alone.
- **Not reported:**
  - a name that is a variable or parameter in scope, or the name of a table of the query, and one that starts with `$` (§16.4);
  - a query with `NATURAL JOIN` or `JOIN ... USING (...)`: other databases make one column of the two;
  - two tables of the same name without an alias, which `HANA-LINT-418` reports;
  - `UPDATE ... FROM`, the branches of `MERGE INTO`, and a name in a subquery of a statement that changes a table when only the tables of that statement have it;
  - a query whose clauses do not read (§21.3), dynamic SQL, routines with conditional compilation (§9.2), CDS views.

```sql
-- ORDERS (id, customer_id, amount, region) and CUSTOMERS (id, name, region)
SELECT id, name, amount                                   -- HANA-LINT-421 on id
  FROM orders AS o
  JOIN customers AS c ON c.id = customer_id               -- no finding: only ORDERS has CUSTOMER_ID
  WHERE region = 'N'                                      -- HANA-LINT-421
  ORDER BY amount;

SELECT o.region, COUNT(*) FROM orders AS o
  JOIN customers AS c ON c.id = o.customer_id
  GROUP BY region                                         -- HANA-LINT-421
  ORDER BY region;                                        -- no finding: the result has one column REGION

SELECT a.amount FROM orders AS a JOIN orders AS b
  ON a.id = b.id AND amount > 0;                          -- HANA-LINT-421: a self-join

SELECT name FROM customers AS c
  WHERE EXISTS (SELECT 1 FROM orders WHERE region = 'N'); -- no finding: the nearest query has REGION
```

## 23. Foreign Keys

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SQL Error Codes", "CREATE TABLE Statement (Data Definition)" § `<references_specification>`, § `<referential_constraint_definition>`, "ALTER TABLE Statement (Data Definition)" § `<add_constraint_clause>`; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics; SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Constraints (.hdbconstraint)"; SAP HANA Core Data Services (CDS) Reference, "CDS Associations" § Foreign Keys in Associations

A foreign key references a key of another table, one column for each of its own. `HANA-LINT-422` compares it with the keys of the referenced table.

### 23.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| 365, `ERR_SQL_NO_MATCHING_UNIQUE_OR_PRIMARY_KEY`: no key fits the column list. 366, `ERR_SQL_NO_PRIMARY_KEY`: the referenced table lacks a primary key. 367, `ERR_SQL_MISMATCH_OF_COLUMN_NUMBERS`: the numbers of referencing and referenced columns differ | "SQL Error Codes" |
| A foreign key targets a whole primary key or a unique column. It may reference its own table | "CREATE TABLE Statement (Data Definition)" |
| Each referencing column belongs to one referenced column; without a list, to one column of the primary key | "CREATE TABLE Statement (Data Definition)" |
| In HDI, a `.hdbconstraint` holds foreign keys, and a unique constraint is an `.hdbindex` | "Constraints (.hdbconstraint)" |
| The foreign key of a managed association may consist of elements that are no key of the target. The association then has the cardinality to-many | "CDS Associations" |

**Read with care:**

- **365.** The guides give only the name. An SAP Community question shows it for a foreign key that names one column of a primary key of three (`EXTERNAL_SOURCES.md` S18).
- **Unique keys of several columns.** The guides speak of a unique column. A unique constraint may have several columns, and each one counts as a key here.
- **Unique indexes.** For HDI they stand for unique constraints. An SAP Community answer says that an index made by `CREATE UNIQUE INDEX` is not enough. The guides do not say so, and a unique index counts as a key. 2.0 SPS 08 accepts such a foreign key, in column and row tables.
- **Order.** Whether a foreign key may name the columns of a key in another order is not stated. Such a list is not reported. 2.0 SPS 08 rejects it with 365, for a primary and a unique key. The order of the referencing columns is free: they take the order of the list, or of the primary key without one.
- **Column types.** The guides do not say which types may reference each other, and no source shows an error for two types that differ. The rule does not compare them. On 2.0 SPS 08 any two types that can be compared fit (`BIGINT`, `DECIMAL` or `NVARCHAR` with `INTEGER`, another length, `DATE` with `TIMESTAMP`); others are 266 (`DATE` with `INTEGER`).
- **Codes.** 2.0 SPS 08 raises 367 for a list of another length, and 365 for one column that references a primary key of several without a list. Without a list, a table that has no primary key is error 7, not 366. An unknown referenced column is 260.
- **CDS associations.** They have no such error: a foreign key that is no key of the target is allowed. Their columns are not checked.

### 23.2 Positions

| Foreign key | Read in |
| :--- | :--- |
| `<column> <type> ... REFERENCES <table> [( ... )]` | the element list of `CREATE TABLE` and of `ALTER TABLE <name> { ADD \| ALTER } ( ... )` |
| `[CONSTRAINT <name>] FOREIGN KEY ( ... ) REFERENCES <table> [( ... )]` | the element list of a table, `ALTER TABLE <name> ADD`, `.hdbconstraint` |

The files are the SQL files of §1 item 5, `.hdbtable`, `.hdbdropcreatetable`, `.hdbmigrationtable` and `.hdbconstraint`. Of a `.hdbmigrationtable` only the current version is read: its migration steps work on earlier versions of the tables.

**Keys of the referenced table.** The number of columns that a list names needs no other table. Everything else needs the one table that the name stands for (§6.4), and all of its keys:

- **A table that the text creates**, with the keys that later statements of the text add (§6.4).
- **The table that the HDI file defines itself**, with the unique indexes of the index (`workspace-index.md` §3.9).
- **A table of the index** whose keys are certain (`workspace-index.md` §3.9).

The keys are not certain, and the rule is silent, when the text or another script adds a key that the table read does not have (`CREATE UNIQUE INDEX`, `ALTER TABLE ... ADD PRIMARY KEY` for a table of another script), when not every column is known, and while the index is not complete.

### 23.3 `HANA-LINT-422` — Foreign Key That Fits No Key

- **Trigger:** the first row that applies.
- **Severity:** `error`.
- **Span:** the referenced columns; without a list, the name of the table; in row 3 the column.

| Row | Code | Reported | Message |
| ---: | ---: | :--- | :--- |
| 1 | 367 | a list with another number of columns than the foreign key | `This foreign key has 2 columns, but references 1. Each column needs one referenced column.` |
| 2 | 367, 366 | without a list: a primary key with another number of columns, or none | `This foreign key has 1 column, but the primary key of BAYS has 2: (DEPOT_ID, BAY).`; `BAY_NOTES has no primary key, which a foreign key without referenced columns needs.` |
| 3 | — | a referenced column that the table does not have | `DEPOTS has no column DEPOT_NR.` |
| 4 | 365 | a list that is neither the primary key nor a unique key, in any order | `(CITY) is no primary key or unique key of DEPOTS, so a foreign key cannot reference it. Its keys: (DEPOT_ID), (CODE).` For a table without keys: `It has neither.` |

- **QuickFix:** for a foreign key of one column, `Reference DEPOTS (CODE)` for each key of one column, never preferred: only the author knows which key the values belong to. None for more columns, since the pairs are not certain, and none for row 1.
- **Not reported:** a referenced view; a virtual table; a table outside the index, or one that several files define; the referencing columns; what a list with an item that is no plain name stands for, as while it is typed; the data lake's `FOREIGN KEY <name> ( ... )`; CDS files; statements in a string of dynamic SQL.

```sql
CREATE COLUMN TABLE bays (depot_id INTEGER, bay INTEGER, label NVARCHAR(9) UNIQUE, PRIMARY KEY (depot_id, bay));

CREATE COLUMN TABLE vans (
  depot_id INTEGER,
  bay INTEGER REFERENCES bays,                              -- HANA-LINT-422: the key has 2 columns
  label NVARCHAR(9) REFERENCES bays (label),                -- no finding: a unique column
  FOREIGN KEY (depot_id, bay) REFERENCES bays,              -- no finding
  FOREIGN KEY (bay, depot_id) REFERENCES bays (bay, depot_id),  -- no finding, but 365 on 2.0 SPS 08: the key in another order
  FOREIGN KEY (bay) REFERENCES bays (bay)                   -- HANA-LINT-422: a part of the key
);
```

## 24. Limits of Tables and Indexes

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SQL Error Codes", "System Limitations", "CREATE TABLE Statement (Data Definition)" § `<table_type>`, § `<unique_specification>`, "ALTER TABLE Statement (Data Definition)" § `<add_constraint_clause>`, § `<add_primary_key_clause>`, "CREATE INDEX Statement (Data Definition)"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics; SAP HANA HDBTable Syntax Reference, "Table Configuration Syntax"

### 24.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| 294, `ERR_SQL_MANY_PRIMARY_KEY`: a second primary key. 363, `ERR_SQL_MAX_NUM_INDEX_COLUMN`: too many index columns. 368, `ERR_SQL_TEMP_TABLE_WITH_UNIQUE`: a unique constraint on a temporary table | "SQL Error Codes" |
| At most 16 columns in an index, in a `UNIQUE` constraint and in a primary key; 1,000 in the primary key of a column table | "System Limitations" |
| Without `ROW` or `COLUMN`, a temporary table is a row table and any other one a column table | "CREATE TABLE Statement (Data Definition)" |
| The operations of a global temporary row table include adding and dropping a unique constraint; the lists of the other three temporary tables name none | "CREATE TABLE Statement (Data Definition)" |

**Read with care:**

- **368.** Its text speaks of any temporary table, but a global temporary row table supports unique constraints. The rule reports the other three kinds: local temporary tables, and global temporary column tables. No source shows a statement that raises the code (`EXTERNAL_SOURCES.md` S19).
- **Primary keys of temporary column tables.** The guides list only the creation without a primary key. They name no error for one with a key, so it is not reported.
- **Primary keys over 16 columns.** The limit depends on the store of the table. 16 applies where the text says that it is a row table, 1,000 everywhere else.
- **363.** The code names index columns. A `UNIQUE` constraint and a primary key have limits of their own in "System Limitations"; whether SAP HANA raises the same code for them is not stated. 2.0 SPS 08 raises it for all three, and its limit follows the store of the table:

  | Table | Index, `UNIQUE` constraint, primary key |
  | :--- | :--- |
  | row table | 16 columns |
  | column table | 1,000 columns |

  A global temporary table is a row table without `COLUMN`. `ALTER TABLE <name> [ALTER TYPE] { ROW | COLUMN }` changes the limit with the store. An index on a local temporary table is error 7, as are an index, a `UNIQUE` constraint and a primary key of a temporary column table.
- **SAP HANA Cloud** was not asked. When `[CLOUD]` is the one target platform, 16 stays the limit of an index and a `UNIQUE` constraint of any table.

### 24.2 Checks

| Row | Code | Reported | Read in | Span |
| ---: | ---: | :--- | :--- | :--- |
| 1 | 294 | each `PRIMARY KEY` after the first of one element list, of a column or of the table | `[CREATE] ... TABLE <name> ( ... )`, `ALTER TABLE <name> { ADD \| ALTER } ( ... )` | `PRIMARY KEY` |
| 2 | 294 | `ALTER TABLE <name> ADD [CONSTRAINT <name>] PRIMARY KEY ( ... )` for a table that has a primary key | a script that creates the table | `PRIMARY KEY` |
| 3 | 368 | `UNIQUE` of a column or of the table, for a local temporary table or a global temporary column table | the lists of row 1, `ALTER TABLE #<name> ADD`: a name with `#` is a local temporary table | `UNIQUE` |
| 4 | 363 | more columns in an index than its table takes (below) | `[CREATE] [UNIQUE] [<index type>] INDEX`, `table.indexes` of a Classic `.hdbtable` `[XSC]` | the columns past the limit |
| 5 | 363 | more columns in a `UNIQUE` constraint than its table takes | the lists of row 1, `ALTER TABLE <name> ADD` | the columns past the limit |
| 6 | 363 | more columns in a primary key than its table takes | the same, `table.primaryKey.pkcolumns` of a Classic `.hdbtable` `[XSC]` | the columns past the limit |

The files are the SQL files of §1 item 5, `.hdbtable`, `.hdbstructure`, `.hdbtabletype`, `.hdbdropcreatetable`, `.hdbmigrationtable` and `.hdbindex`.

**Rows 4 to 6:** a row table takes 16 columns, any other one 1,000, or 16 in rows 4 and 5 when `[CLOUD]` is the one target platform. A table is a row table when its definition says so, or when the statements of the same text before the index or `ALTER TABLE` leave it as one, under the name as written. The kind of a table that another file defines is not known, so it takes 1,000. A Classic `.hdbtable` has the limits of `[XSC]`.

**Row 2** reads the script as `HANA-LINT-802` does (`workspace-index.md` §4.5): the table as the statements before leave it. It is silent after `CREATE TABLE IF NOT EXISTS`, after a change that does not fit the table, and after a statement that may change the table unseen, such as `CALL`.

### 24.3 `HANA-LINT-423` — Definition over a Limit

- **Trigger:** a row of §24.2.
- **Severity:** `error`; row 2 `warning`, since a script may be run in parts.

| Row | Message |
| ---: | :--- |
| 1 | `This table already has a primary key: column 'id'. A key of several columns is written once, as PRIMARY KEY (<column>, <column>).` For a table constraint: `the PRIMARY KEY constraint` |
| 2 | `VANS already has a primary key, (ID), so this statement fails.` |
| 3 | `A local temporary table cannot have a UNIQUE constraint.`, `A global temporary column table cannot have a UNIQUE constraint.` |
| 4, 5 | `This index of a row table has 17 columns. SAP HANA allows at most 16.`, `This UNIQUE constraint has 1001 columns. SAP HANA allows at most 1000.` |
| 6 | `This primary key of a row table has 17 columns. SAP HANA allows at most 16.`, `This primary key has 1001 columns. SAP HANA allows at most 1000.` |

- **QuickFix:** none. Which columns form the key is the author's choice.
- **Not reported:** a primary key added to a table that another file defines; a unique index on a temporary table; the number of columns of a table; the size of a key in bytes; full-text, fuzzy search and vector indexes; a list with an item that is no plain name, as while it is typed; `table.temporary` of a Classic `.hdbtable`; CDS files; statements in a string of dynamic SQL.

```sql
CREATE COLUMN TABLE vans (
  id INTEGER PRIMARY KEY,
  depot INTEGER PRIMARY KEY                          -- HANA-LINT-423: write PRIMARY KEY (id, depot)
);
CREATE LOCAL TEMPORARY TABLE #picks (id INTEGER UNIQUE);         -- HANA-LINT-423
CREATE GLOBAL TEMPORARY ROW TABLE picks (id INTEGER UNIQUE);     -- no finding: this kind takes unique constraints
```

## 25. Length of Names

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SQL Error Codes", "System Limitations", "Introduction to SQL" § Identifiers; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics; SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Naming Conventions in SAP HDI"

### 25.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| 286, `ERR_SQL_LONG_IDENTIFIER`: an identifier that is too long | "SQL Error Codes" |
| An identifier has at most 127 bytes `[XSC]` `[XSA]` `[HDI]`, or 127 characters `[CLOUD]`; table and column names have the limit of an identifier | "System Limitations" of the two guides |
| An identifier has at most 127 characters, on every platform | "Introduction to SQL" |
| An alias has at most 128 characters | "System Limitations" |
| In HDI, the 127 characters include the namespace | "Naming Conventions in SAP HDI" |

**Read with care:**

- **Bytes or characters.** The guides of SAP HANA Platform contradict each other (`EXTERNAL_SOURCES.md` S19). 2.0 SPS 08 counts bytes for the names of tables and routines and for `CREATE TABLE ... AS` (286), for the columns of a view (8), and for those of `CREATE TABLE`, `CREATE TYPE` and `RETURNS` (129, an internal error). It accepts a longer name in `ALTER TABLE ... ADD` and for an index. So more than 127 characters are an `error`, and a name with more bytes only is a `warning`, and none when Cloud is the only target platform.
- **Counting.** A character is a Unicode code point, so an emoji counts as one. In bytes it counts six: SAP HANA stores it as two units of three bytes.
- **Aliases and variables.** 2.0 SPS 08 accepts an alias of any length for a column of a query, also one that a query around it reads. The alias of a table and the name of a `WITH` query have at most 127 characters, whatever their bytes. A scalar variable, a parameter and a cursor may be longer, too. An alias over the limit of the guides and a variable over 127 characters are therefore a `warning`.

### 25.2 Names

Every name that a statement defines or uses: a word without quotes, a quoted name without its delimiters and with `""` as one character, a variable without its `:`. `app.db::VANS` without quotes is one name.

- **Aliases.** A name is an alias when the text gives it after `AS`, or right after an expression or a table. All its uses then have the limit of an alias.
- **Variables.** A name is one of a variable when the text reads it as `:<name>` or declares it. All its uses count as such.
- **No names:** the parts of a remote object after `AT <remote source>`, whose limits are those of the remote database; the word after `PASSWORD`; the keys of a JSON object (`{"key": 1}`); a quoted name that is not closed or runs over several lines (`HANA-SYN-001`).

The files are all files with SQL: the SQL files of §1 item 5, every HDI file with a DDL statement, and the SQL of Classic `.hdbview` and `.hdbsequence` files. Of a Classic `.hdbtable` or `.hdbstructure`: the names of the schema, the columns and the indexes, and the columns of keys and indexes `[XSC]`.

### 25.3 `HANA-LINT-424` — Name Too Long

- **Trigger:** a name of §25.2 over its limit.
- **Severity:** `error`; `warning` for bytes, aliases and variables.
- **Span:** the name.
- **Message:** `This name has 131 characters. SAP HANA allows at most 127.`, `This alias has 130 characters. The limit is 128.`, for a variable `This name has 131 characters. The limit is 127.`, `This name has 70 characters, but 140 bytes. SAP HANA Platform allows at most 127 bytes in most names.`
- **QuickFix:** none. The new name is the author's choice.
- **Not reported:** an alias of 128 characters that becomes the column of a view or table; the catalog name that XS Classic builds from the package and the file name; CDS files; calculation views; statements in a string of dynamic SQL.

## 26. Cursors

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Define Cursor", "Open Cursor", "Close Cursor", "Fetch Query Results of a Cursor", "Attributes of a Cursor", "Looping Over Result Sets", "Cursor Holdability", "Row-Type Variable", "CREATE PROCEDURE" § Syntax (`<proc_cursor>`), "Supported Error Codes"; SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics

### 26.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| 1286, `ERR_SQLSCRIPT_CURSOR_SELECT_STMT`: a cursor that is declared for something else than a `SELECT` statement | "Supported Error Codes" |
| `DECLARE CURSOR <name> [(<parameters>)] [{ WITH \| WITHOUT } HOLD] FOR` takes a `SELECT` statement and has no other form | "Define Cursor", "CREATE PROCEDURE" § Syntax |
| 1296, `ERR_SQLSCRIPT_NOT_CURSOR`: the name is no cursor. 1297, `ERR_SQLSCRIPT_NUM_FETCH_VALUES`: a wrong number of values after the `INTO` of a `FETCH` | "Supported Error Codes" |
| `OPEN`, `FETCH`, `CLOSE` and `FOR <row> AS <name>` take the name of a cursor | "Open Cursor", "Fetch Query Results of a Cursor", "Close Cursor", "Looping Over Result Sets" |
| `FETCH ... INTO` takes a list of variables. A single row variable takes the whole row | "Fetch Query Results of a Cursor", "Row-Type Variable" |

A cursor is declared by `DECLARE CURSOR`, or by `CURSOR` between `AS` and `BEGIN`; its scope is that of `sql-intellisense.md` §8.2.

**Read with care: a name after `FOR`** (`FOR :lt_parcels`). No source shows the error that SAP HANA raises for it (`EXTERNAL_SOURCES.md` S23). It is an `error`, since a table variable alone is no `SELECT` statement and the syntax of both guides has no form with a name.

### 26.2 Checks

| Row | Code | Reported | Span |
| ---: | ---: | :--- | :--- |
| 1 | 1296 | `OPEN`, `FETCH`, `CLOSE` or `FOR ... AS` with the name of a variable, parameter, condition or loop variable | the name |
| 2 | 1287 | the same with a name that no visible declaration has | the name |
| 3 | 1297 | `FETCH ... INTO` with more or fewer variables than the cursor's query has columns | the variables past the last column, or all when there are too few |
| 4 | 1286 | `DECLARE CURSOR ... FOR` with the first word of a statement that is no query, also after `(` | the word |
| 5 | 1286 | the same with nothing but a name: a table, a table variable or a scalar variable, with or without `:` | the name |

**Row 3** counts the items of the select list, for a set operation those of its first query. Each variable must take one value for certain: a scalar variable, a field of a row variable or an element of an array.

**Row 4** reads the words that start a SQL or SQLScript statement (catalog roles `sql-statement-starter` and `sqlscript-statement-starter`) without `SELECT`, `WITH`, and `VALUES`, for which no guide has a statement. A word before `.` or `(` is a name or a function and not counted. The rows hold for every declared cursor, whether a statement uses it or not.

### 26.3 `HANA-LINT-425` — Not a Cursor, No Query, or a Wrong Number of Variables

- **Trigger:** a row of §26.2.
- **Severity:** `error`.

| Row | Message |
| ---: | :--- |
| 1 | `'lv_id' is not a cursor: OPEN needs a name that DECLARE CURSOR declares.` For a loop: `FOR ... AS needs` |
| 2 | `Cursor 'c_ordrs' is not declared: declare it with DECLARE CURSOR c_ordrs FOR <query>.` |
| 3 | `Cursor 'c_orders' returns 2 columns, and this FETCH has 3 variables.` |
| 4 | `Cursor 'c_old' needs a query after FOR, not a DELETE statement.` |
| 5 | `Cursor 'c_all' needs a query after FOR, not the name ':lt_parcels'.` |

- **QuickFix:** row 2 replaces the name with the one visible cursor that is close to it, as `HANA-LINT-406` does (§5): `Replace 'c_ordrs' with 'c_orders'`. The other rows have none: only the author knows the query that is meant.
- **Not reported:**
  - row 3 for a select list with `*`, for `FOR JSON` and `FOR XML`, for a row variable, and for a variable whose type is not known;
  - a variable of the form `DECLARE <name> CURSOR FOR <query>`, which other databases use, and their `FETCH NEXT <name>`;
  - row 2 when a block or a cursor statement of the routine does not read, or when a statement after a missing `;` may declare the name;
  - `UPDATE` and `DELETE ... WHERE CURRENT OF <name>`;
  - row 3 for a cursor of row 4 or 5;
  - rows 4 and 5 when the text after `FOR` has a syntax error (`HANA-SYN-*`), such as a missing `;`;
  - what follows a common table expression (`WITH q AS (...) DELETE ...`), and a function call, a string or an unknown word after `FOR` (a misspelled `SELECT` there is `HANA-SYN-021`);
  - names that two declarations of one scope share, and routines with `##IF` / `##ifdef`.

```sql
CREATE PROCEDURE first_stop (OUT ov_city NVARCHAR(40)) AS
BEGIN
  DECLARE lv_stop INTEGER;
  DECLARE CURSOR c_stops FOR SELECT stop_id, city FROM stops;
  DECLARE CURSOR c_old FOR DELETE FROM stops; -- HANA-LINT-425: no query
  OPEN lv_stop;                             -- HANA-LINT-425: a variable
  OPEN c_stop;                              -- HANA-LINT-425: not declared, c_stops is
  OPEN c_stops;
  FETCH c_stops INTO ov_city;               -- HANA-LINT-425: two columns
  FETCH c_stops INTO lv_stop, ov_city;      -- no finding
  CLOSE c_stops;
END;
```

## 27. Open Cursors

> Source: the topics of §26

### 27.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| 1304, `ERR_SQLSCRIPT_CURSOR_ALREADY_OPEN`: the cursor is open already. 1354, `ERR_SQLSCRIPT_CURSOR_NOT_OPENED`: a fetch from a cursor that is not open | "Supported Error Codes" |
| A `FOR` loop opens its cursor, and closes it after the last row | "Looping Over Result Sets" |
| `<cursor>::ISCLOSED` tells whether the cursor is closed; `::NOTFOUND` is true for a closed one, too | "Attributes of a Cursor" |
| `COMMIT` and `ROLLBACK` may invalidate a cursor, but do not close it | "Cursor Holdability" |

**Read with care:**

- **`CLOSE` of a cursor that is not open.** The text of 1354 names only the fetch (`EXTERNAL_SOURCES.md` S20), and 2.0 SPS 08 accepts the `CLOSE`. It is not reported.
- **`OPEN` of an open cursor.** The guides have 1304 for it, but 2.0 SPS 08 raises no error: the next `FETCH` reads the first row again. The finding is a `warning`.
- **A `FOR` loop over an open cursor.** 2.0 SPS 08 raises no error: the loop reads every row from the first one, and closes the cursor. It is not reported (§1 rule 2).

### 27.2 The State of a Cursor

A cursor is closed where its declaration ends. `OPEN` opens it, `CLOSE` closes it. A state counts only when it is the same on every path to a statement:

| Part of the body | State |
| :--- | :--- |
| `IF`, `ELSEIF`, `ELSE` | after `END IF`, what all branches agree on; without an `ELSE`, also the state before the `IF` |
| `RETURN`, `SIGNAL`, `RESIGNAL`, `BREAK`, `CONTINUE` | the path ends: its branch does not count after `END IF`, and the statements after it are not checked |
| `LOOP`, `WHILE`, `FOR` | a cursor that the loop opens or closes is unknown at its start and after it; any other one keeps its state |
| `FOR <row> AS <cursor>` | open in the loop, closed after it; unknown when the loop also opens or closes it, and after a loop with `BREAK` |
| body of a handler | unknown |
| block with an `EXIT` handler | after the block, a cursor that the block or its handler opens or closes is unknown |
| `CONTINUE` handler | a cursor that the handler opens or closes is unknown from there on. Below it in the block, `OPEN` and `CLOSE` leave the state unknown, since a failed one goes on, and `SIGNAL` ends no path |
| `<cursor>::ISCLOSED` | unknown from there on: the code tests the state. `::NOTFOUND` and `::ROWCOUNT` do the same for a closed cursor |

### 27.3 `HANA-LINT-426` — Cursor Opened Twice or Not Open

| Row | Code | Reported | Severity | Message |
| ---: | ---: | :--- | :--- | :--- |
| 1 | 1354 | `FETCH` from a closed cursor | `error` | `Cursor 'c_stops' is not open at this FETCH: open it first with OPEN c_stops.` |
| 2 | 1304 | `OPEN` of an open cursor | `warning` | `Cursor 'c_stops' is already open: this OPEN fails, or starts again at the first row. Close the cursor first with CLOSE c_stops.` |

- **Span:** the name of the cursor. After a finding of row 1 the state is unknown, so one missing `OPEN` gives one finding and not one for each `FETCH`.
- **QuickFix:** none. Where the `OPEN` or `CLOSE` belongs is the author's choice.
- **Not reported:**
  - `CLOSE` of a cursor that is not open, `FOR ... AS` over an open one, and a cursor that is never closed;
  - 1304 or 1354 in a routine that names the code after `SQL_ERROR_CODE`, since it expects the error;
  - a routine with a name of §26.2 rows 1 and 2, or with a block or cursor statement that does not read;
  - the cases of the last item of §26.3.

```sql
CREATE PROCEDURE count_stops (IN iv_mode INTEGER) AS
BEGIN
  DECLARE lv_stop INTEGER;
  DECLARE CURSOR c_stops FOR SELECT stop_id FROM stops;
  FETCH c_stops INTO lv_stop;               -- HANA-LINT-426: not open yet
  OPEN c_stops;
  OPEN c_stops;                             -- HANA-LINT-426, a warning: open already
  IF :iv_mode = 1 THEN
    CLOSE c_stops;
  END IF;
  OPEN c_stops;                             -- no finding: closed on one of the two paths
END;
```

## 28. NULL for a Required Column

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SQL Error Codes" (`ERR_SQL_NOT_NULL` 287), "CREATE TABLE Statement (Data Definition)", "ALTER TABLE Statement (Data Definition)" § `<col_gen_as_ident>`, "CREATE TRIGGER Statement (Data Definition)"; SAP HANA Troubleshooting and Performance Analysis Guide, "SQL Error Reference"; SAP HANA Cloud, the same topics

### 28.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| 287, `ERR_SQL_NOT_NULL`: a `NULL` that an insert or an update writes to a column with a `NOT NULL` or primary key constraint | "SQL Error Codes", "SQL Error Reference" |
| A primary key is a `NOT NULL` and a `UNIQUE` constraint in one | "CREATE TABLE Statement (Data Definition)" |
| A `BEFORE` trigger runs before the statement changes the table, and may change the values of the new row, but not those of a generated column | "CREATE TRIGGER Statement (Data Definition)" |
| SAP HANA rejects a value for a `GENERATED ALWAYS` identity column. A `GENERATED BY DEFAULT` one takes the value of the statement, and the next one of its sequence when the column list leaves it out | "ALTER TABLE Statement (Data Definition)" |

**Read with care:**

- **Triggers.** No guide says whether SAP HANA checks the constraint before or after a `BEFORE` trigger has run (`EXTERNAL_SOURCES.md` S21). 2.0 SPS 08 checks it afterwards, for inserts and updates: a trigger may replace the `NULL`, and it may exist only in the database. The rule is a `warning` (§1 rule 2).
- **Generated columns.** No guide says what a written `NULL` does in an identity column. It may stand for the next value, so it is not reported. On 2.0 SPS 08 it does not:

  | Column | Written `NULL` | Written value |
  | :--- | :--- | :--- |
  | `BY DEFAULT AS IDENTITY`, `NOT NULL` or key | 287 | stored |
  | `BY DEFAULT AS IDENTITY`, nullable | stored as `NULL` | stored |
  | `ALWAYS`, as identity or from an expression | 406 | 406 |

  An `INSERT` without a column list skips an `ALWAYS` column: a value for it is one too many (269).
- **Dropped keys.** No guide says whether the columns of a dropped primary key stay `NOT NULL`. They count as columns that take `NULL` (`workspace-index.md` §2.10). 2.0 SPS 08 agrees, for column and row tables; a column that was declared `NOT NULL` itself keeps that.

### 28.2 Statements

| Written | Column of the `NULL` |
| :--- | :--- |
| `INSERT`, `UPSERT`, `REPLACE` with a column list and `VALUES` | the listed one at its position |
| the same without a column list | the one at its position in the table, when the order of the columns is certain (§13.4) |
| `UPDATE <table> SET <column> = NULL` | the assigned one, with or without the name or alias of the table before it |

The table is certain and no view, and its columns are known in full, as for the inserts of §13.4: from the index, or from the text that creates it (§6.4). A column is required when it is `notNull` in the index (`workspace-index.md` §1.1), which a column of the primary key always is.

### 28.3 `HANA-LINT-427` — NULL for a Required Column

- **Trigger:** the literal `NULL` alone as the value of a required column of §28.2 that is not `generated`.
- **Severity:** `warning`.
- **Span:** the `NULL`; each one is reported.
- **Message:** `Column zone of PARCELS is NOT NULL: SAP HANA rejects this NULL, unless a BEFORE trigger replaces it.` For a column of the primary key: `Column id of PARCELS is part of the primary key: SAP HANA rejects this NULL, unless a BEFORE trigger replaces it.` The column is shown as the statement writes it, else by its normalized name.
- **QuickFix:** none. The right value is the author's choice.
- **`HANA-LINT-427` and no more rows of `HANA-LINT-412`:** every finding of that rule is an error about an insert. This one is a warning, also covers `UPDATE`, and can be turned off alone.
- **Not reported:**
  - an expression or a variable that may be `NULL`, `CAST(NULL AS ...)` and `(NULL)` included, and the columns of a query;
  - a required column that the column list leaves out (§13.4);
  - an insert with a finding of `HANA-LINT-412` rows 2 – 4 or of `HANA-LINT-415` in its column list, whose values have no certain columns;
  - table variables: whether the `NOT NULL` of their columns counts depends on the configuration of the database (1353, `error-codes.md` §5);
  - `MERGE INTO`, `UPDATE ... FROM`, `SET (<columns>) = (<query>)`;
  - a routine that names 287 after `SQL_ERROR_CODE`, since it expects the error;
  - the cases that §13.4 does not check: a client's placeholder in the value list, a table whose name may be a table variable, routines with conditional compilation, dynamic SQL.

```sql
CREATE COLUMN TABLE parcels (id INTEGER PRIMARY KEY, zone NVARCHAR(2) NOT NULL, note NVARCHAR(50));
CREATE COLUMN TABLE scans (nr BIGINT NOT NULL GENERATED BY DEFAULT AS IDENTITY, place NVARCHAR(20));

INSERT INTO parcels VALUES (1, NULL, 'fragile');            -- HANA-LINT-427: ZONE is NOT NULL
INSERT INTO parcels (id, zone) VALUES (NULL, 'N');          -- HANA-LINT-427: id is the primary key
UPDATE parcels SET zone = NULL WHERE id = 1;                -- HANA-LINT-427: zone is NOT NULL

INSERT INTO parcels VALUES (1, 'N', NULL);                  -- no finding: note takes NULL
INSERT INTO parcels (id) VALUES (2);                        -- no finding: a trigger may fill zone
INSERT INTO scans VALUES (NULL, 'dock');                    -- no finding, but 287 on 2.0 SPS 08: nr is an identity column
```

## 29. Typed Literals in SQLScript

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Data Types" § Typed Constants; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topic; SAP HANA SQLScript Reference for SAP HANA Platform, "Scalar Variables"

### 29.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| `DATE'2024-01-31'`, `TIME'10:30:00'` and `TIMESTAMP'2024-01-31 10:30:00'` are constants of these three types | "Data Types" § Typed Constants |
| The default of a variable and the value of an assignment are expressions | "Scalar Variables" |

**Read with care:**

- **SQLScript.** The guides name no place where a typed literal is not allowed. 2.0 SPS 08 creates a routine that has one in an expression, and the routine fails with error 7 when it runs, also when the literal stands in a branch that never runs.
- **SAP HANA Cloud.** The guides do not say whether it behaves alike, so the rule is `[XSC]` `[XSA]` `[HDI]`.

### 29.2 Places

On 2.0 SPS 08:

| A typed literal in | Runs |
| :--- | :--- |
| the default of a variable, in `DECLARE`, in the declarations before `BEGIN` and in a library | error 7 |
| an assignment, also to an element, a field or a cell | error 7 |
| a condition of `IF`, `ELSEIF` and `WHILE`, the range of a `FOR` loop | error 7 |
| an argument of a function, a `CALL`, a cursor (`OPEN c(...)`), and the values of `EXEC ... USING`; the message of `SIGNAL` | error 7 |
| `SELECT <list> INTO <variables> FROM DUMMY` without another clause, a subquery or an aggregate function | error 7 |
| every other SQL statement of a routine, the query of a cursor included | yes |
| the default of a parameter, the value bound to a parameter of an anonymous block, a `CALL` outside of routines, a view | yes |

The bodies of triggers, library members and `SQL FUNCTION` blocks behave like those of procedures and functions.

### 29.3 `HANA-LINT-428` — Typed Literal in an Expression of SQLScript

- **Trigger:** a typed literal in a place of §29.2 that gives error 7, while `[XSC]`, `[XSA]` or `[HDI]` is a target platform.
- **Severity:** `error`.
- **Span:** the literal; each one is reported.
- **Message:** `SQLScript does not support the literal DATE'2024-01-31' in an expression: the routine fails when it runs. Write '2024-01-31'.`
- **QuickFix:** `Replace with '2024-01-31'` (preferred), when the literal is the whole default or assigned value of a datetime type that reads the string (§10.2); else `Replace with TO_DATE('2024-01-31')`, `TO_TIME(...)` or `TO_TIMESTAMP(...)`. The message names the same text.
- **Not reported:** a literal in the span of a finding of `HANA-LINT-408`, `410`, `411`, `412`, `416` or `429`, whose type is wrong as well; a routine with `##IF` / `##ifdef` conditional compilation (§9.2); dynamic SQL.

```sql
CREATE PROCEDURE p_season (IN iv_day DATE, IN iv_from DATE DEFAULT DATE'2024-06-01', OUT ev_days INTEGER)
AS BEGIN
  DECLARE lv_end DATE = DATE'2024-08-31';                         -- HANA-LINT-428. QuickFix: '2024-08-31'
  IF :iv_day > DATE'2024-12-24' THEN                              -- HANA-LINT-428. QuickFix: TO_DATE('2024-12-24')
    lv_end = :iv_day;
  END IF;
  ev_days = DAYS_BETWEEN(DATE'2024-06-01', :lv_end);              -- HANA-LINT-428. QuickFix: TO_DATE('2024-06-01')

  lv_end = '2024-08-31';                                          -- no finding
  SELECT COUNT(*) INTO ev_days FROM orders WHERE created > DATE'2024-06-01';  -- no finding: a SQL statement
END;
```

## 30. Comparisons

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Comparison Predicates (ANY, SOME, and ALL)", "BETWEEN Predicate", "IN Predicate", "Expressions" § Case Expressions, "Data Type Conversion", "Large Object (LOB) Data Types", "SQL Error Codes" (`ERR_SQL_INCNST_DATATYPE` 266); SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics

### 30.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| When the two sides of an operation have different types, the one of lower precedence converts to the other (§7.4) | "Data Type Conversion" |
| 266, `ERR_SQL_INCNST_DATATYPE`: the types of the values do not fit together | "SQL Error Codes" |

**Read with care:** the guides give the order of the types, but not which of them convert for a comparison. By the order, `<date> = 5` converts the number to a `DATE`; 2.0 SPS 08 rejects it. §7.5 has the pairs that a system compares. The rule reads nothing else, so it is `[XSC]` `[XSA]` `[HDI]`.

### 30.2 `HANA-LINT-429` — Types That SAP HANA Does Not Compare

- **Trigger:** in a condition or a select list of a SQL statement or an expression of SQLScript, in routines, scripts and views, while `[XSC]`, `[XSA]` or `[HDI]` is a target platform:

| # | Written | Compared |
| :--- | :--- | :--- |
| 1 | `a = b`, also `<>`, `!=`, `<`, `>`, `<=`, `>=` | `a` with `b` |
| 2 | `a [NOT] BETWEEN b AND c` | `a` with `b`, `a` with `c` |
| 3 | `a [NOT] IN (b, c, ...)` | `a` with each value |
| 4 | `CASE a WHEN b THEN ... WHEN c THEN ...` | `a` with each `WHEN` value |

  The operands and the places where `=` is a comparison are those of `HANA-LINT-011` (`performance-rules.md` §4). Types are those of §8; a column has the type that the index or the text gives it (§6.4), when it is certain which table it belongs to (§16.2). A value with a family only fails when every type of its family does (§7.3).
- **Severity:** `error`.
- **Span:** the comparison in row 1, else the first value that does not compare. One predicate gets one finding.
- **Messages:**

| Case | Message |
| :--- | :--- |
| two types that do not compare (§7.5) | `SAP HANA does not compare DATE with a number. Compare values of one type, or convert one of the two.` |
| a `CLOB` or `NCLOB` column of a SQL statement | `SAP HANA does not compare a column of type NCLOB. Convert it first, for example with TO_NVARCHAR.` |
| a `BLOB` column of a SQL statement | `SAP HANA does not compare a column of type BLOB.` |

- **QuickFix:** none. Which side is wrong is the author's choice.
- **An own rule:** `HANA-LINT-412` and `HANA-LINT-408` are about a value and its target. This one needs no target, also reads queries, and can be turned off alone.
- **Not reported:**
  - `NULL` (`HANA-LINT-011`), a parameter marker, and a side of unknown type: a column whose table or type is not known, a calculation with a date, a subquery;
  - a subquery on the right (`IN (SELECT ...)`, `= ANY (SELECT ...)`), a row of values (`(a, b) = (1, 2)`), `LIKE`, the columns of `JOIN ... USING`, and the functions that compare (`NULLIF`, `MAP`);
  - a literal's value: `<date> = 'tomorrow'` fails with 303 when it runs;
  - a `CLOB`, `NCLOB` or `BLOB` variable in an expression of SQLScript;
  - a routine with `##IF` / `##ifdef` conditional compilation (§9.2); dynamic SQL.

```sql
CREATE COLUMN TABLE visits (id INTEGER, day DATE, starts TIME, seen TIMESTAMP, done BOOLEAN, note NCLOB);

SELECT id FROM visits WHERE day = 20240131;                       -- HANA-LINT-429: DATE with a number
SELECT id FROM visits WHERE day BETWEEN '2024-01-01' AND 2024-01-31;  -- HANA-LINT-429: 2024-01-31 is the number 1992
SELECT id FROM visits WHERE done IN (1, 0);                       -- HANA-LINT-429: BOOLEAN with a number
SELECT id FROM visits WHERE starts < seen;                        -- HANA-LINT-429: TIME with TIMESTAMP
SELECT id FROM visits WHERE note = 'late';                        -- HANA-LINT-429: an NCLOB column

SELECT id FROM visits WHERE day = '2024-01-31' AND done = TRUE;   -- no finding
SELECT id FROM visits WHERE id = '5' AND seen > day;              -- no finding: these types compare
SELECT id FROM visits WHERE TO_NVARCHAR(note) = 'late';           -- no finding
```

## 31. Calculations and Choices

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Operators" § Arithmetic Operators, "Expressions" § Case Expressions, "COALESCE Function (Miscellaneous)", "IFNULL Function (Miscellaneous)", "GREATEST Function (Miscellaneous)", "LEAST Function (Miscellaneous)", "MAP Function (Miscellaneous)", "ADD_DAYS Function (Datetime)", "DAYS_BETWEEN Function (Datetime)", "SQL Error Codes" (`ERR_SQL_INCNST_DATATYPE` 266); SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics

### 31.1 Facts

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| `+`, `-`, `*`, `/` and the minus sign are for numbers | "Operators" |
| `ADD_DAYS`, `ADD_SECONDS`, `DAYS_BETWEEN` and `SECONDS_BETWEEN` do the arithmetic of dates and times | the topics of the functions |
| 266, `ERR_SQL_INCNST_DATATYPE`: the types of the values do not fit together | "SQL Error Codes" |

**Read with care:** the guides do not say which types a `CASE` or `COALESCE` may mix, nor what a calculation does with a date. The answers of 2.0 SPS 08 are in §8.3 and §8.5. The rule reads nothing else, so it is `[XSC]` `[XSA]` `[HDI]`.

### 31.2 `HANA-LINT-430` — Values That Do Not Go Together in an Expression

- **Trigger:** in a SQL statement or an expression of SQLScript, in routines, scripts and views, while `[XSC]`, `[XSA]` or `[HDI]` is a target platform:

| # | Written | Reported when |
| :--- | :--- | :--- |
| 1 | `a + b`, `a - b`, `a * b`, `a / b`, `- a` | one value is a datetime type, `BOOLEAN`, `ALPHANUM`, `VARBINARY` or a spatial type, whatever the other one is |
| 2 | `CASE ... THEN a ... THEN b ... ELSE c END` | two values have types of two groups of §8.5, and no value is a string |
| 3 | `COALESCE`, `IFNULL`, `GREATEST`, `LEAST`; the results of `MAP` | the same |

  Types are those of §8; a column has the type that the index or the text gives it (§6.4), when it is certain which table it belongs to (§16.2). `TIME` with `SECONDDATE` or `TIMESTAMP` is no finding in `CASE` and `MAP` (§8.5).
- **Severity:** `error`.
- **Span:** row 1: the values next to the operator, with the operator. Rows 2 and 3: the first value whose type does not go together with one before it. A value between two operators gives one finding, and so does one `CASE` or call.
- **Messages:** `SAP HANA does not calculate with a value of type <type>.`, with the advice below; and for rows 2 and 3 `The values of a CASE need one type, and SAP HANA does not convert between DATE and a number here. Convert one of them, or convert all of them to a string.`, with `The values of COALESCE` for a call.

| Calculation | Advice |
| :--- | :--- |
| `+` or `-` with a `DATE` | `Use ADD_DAYS to add or subtract days.` |
| ... with a `SECONDDATE` or `TIMESTAMP` | `Use ADD_DAYS to add or subtract days, or ADD_SECONDS for seconds.` |
| ... with a `TIME` | `Use ADD_SECONDS to add or subtract seconds.` |
| one date or timestamp minus another | `Use DAYS_BETWEEN or SECONDS_BETWEEN for the time between two values.` |
| the same with a `TIME` | `Use SECONDS_BETWEEN for the seconds between two times.` |
| with a `BOOLEAN` | `Turn it into a number first, for example with CASE.` |
| with an `ALPHANUM` | `Convert it to a number first, for example with TO_DECIMAL.` |
| any other | none |

- **QuickFix:** none. What a number next to a date means, days or seconds, is not certain, and a choice has more than one way out.
- **An own rule:** `HANA-LINT-408`, `411` and `412` are about a value and its target, and `HANA-LINT-429` about two sides of a comparison. Here the expression has no type at all.
- **Not reported:**
  - a choice with a value of unknown type or a `?`: it may be a string, which goes together with every type;
  - a string that is no number or no date: `<date> + '1'` is a finding for the date, `<number> + 'x'` fails with 339 when it runs;
  - LOB values, arrays (§9), `%`, and the functions that compare their arguments (`NULLIF`, the first values of `MAP`);
  - `+` before a single value, which changes nothing and takes every type;
  - a routine with `##IF` / `##ifdef` conditional compilation (§9.2); dynamic SQL.

```sql
CREATE COLUMN TABLE loans (id INTEGER, lent DATE, due TIMESTAMP, fee DECIMAL(9, 2), paid BOOLEAN);

SELECT id, lent + 14 AS ends FROM loans;                            -- HANA-LINT-430: ADD_DAYS(lent, 14)
SELECT id FROM loans WHERE due - CURRENT_TIMESTAMP > 2;             -- HANA-LINT-430: DAYS_BETWEEN(CURRENT_TIMESTAMP, due)
SELECT SUM(paid * 1) AS number_paid FROM loans;                     -- HANA-LINT-430: CASE WHEN paid = TRUE THEN 1 ELSE 0 END
SELECT COALESCE(lent, 0) AS lent FROM loans;                        -- HANA-LINT-430: a date and a number
SELECT CASE WHEN paid = TRUE THEN fee ELSE lent END AS x FROM loans;  -- HANA-LINT-430: a number and a date

SELECT ADD_DAYS(lent, 14) AS ends, fee * 2 AS twice FROM loans;     -- no finding
SELECT COALESCE(lent, '1900-01-01') AS lent FROM loans;             -- no finding: the string becomes a date
SELECT CASE WHEN paid = TRUE THEN 'paid' ELSE TO_VARCHAR(fee) END AS fee FROM loans;  -- no finding
```
