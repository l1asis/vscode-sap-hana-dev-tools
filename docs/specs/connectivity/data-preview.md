# Data preview (`data-preview.md`)

**Status:** Active
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** `src/connectivity/vscode-data-object.ts` (search for the object), `src/connectivity/data-preview.ts` (query, filters, session), `src/connectivity/view-parameters.ts` (input parameters), `src/connectivity/catalog.ts` (`previewParameters`, `accessTo`), `src/connectivity/vscode-data-preview.ts` (commands), `src/connectivity/vscode-preview-tab.ts` (tab), `src/connectivity/vscode-results.ts` (results in a webview), `src/connectivity/results-page.ts` and `src/connectivity/webview/results-view.ts` (page)
**Tests:** `test/data-preview.test.ts`, `test/results-view.test.ts`, `test/host/data-preview.test.ts`, `test/live/live.test.ts` and its probes (`live-access.md` §6)

Shows the rows of a table or view without writing SQL. It only reads. The grid, the copies and the exports are those of [run-sql.md](run-sql.md) §4. The answers of a system in this file are those of SAP HANA 2.0 SPS 08 (2.00.089.06).

---

## 1. Object

> Source: Internal implementation plan

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

Tables, views, and synonyms can be previewed. Table functions, table types and other objects cannot.

### 1.1 From a file

| Order | The object |
| :--- | :--- |
| 1 | The table, view or synonym of the workspace index whose name is at the cursor (`../diagnostics/sql-intellisense.md` §13.6) |
| 2 | In a file with SQL: the name at the cursor, when the database has a table, view or synonym with it (§1.3) |
| 3 | The one that the file defines. With several, the innermost one around the cursor, or else the one that the user picks |

When the database does not know the name of row 2, the definition around the cursor counts. In a file that only defines objects, that is any of row 3. In an SQL script it is not: the message of §1.4 then names what is at the cursor.

From the Explorer, only the third row counts. Nothing is found in a file without such an object and with no name at the cursor: a message says so.

### 1.2 From a definition to the object in the database

The full name of a definition is `<namespace>::<name>` or, for a view of the repository, `<package>/<view>` in `_SYS_BIC` (`../diagnostics/workspace-index.md` §3.2). The catalog is asked for an object of the same kind with exactly this name.

| The definition | Schema |
| :--- | :--- |
| Names its schema (`[XSC]`: `.hdbtable`, `.hdbview`, `.hdbdd` with `@Schema`, and the views of the repository) | That one |
| Names none (`[HDI]`, and SQL without a schema) | The schema of the HDI container of the connection, or else the current one. When neither has the object, the user picks among the others |

### 1.3 Names that no file defines

A name with a schema is looked up there. One without is looked up in the current schema of the console, in the schema of the container, in the current schema of the connection, and then among the public synonyms.

### 1.4 The object is not there

`SYS.TABLES` and `SYS.VIEWS` show an object only to a user who has a privilege on it (`catalog.md` §1.1). One query on the name tells the reasons apart:

| Answer | Message |
| :--- | :--- |
| 258 | The user lacks the `SELECT` privilege on the object. Both are named, with the connection |
| 259, 362, or anything else | The object is not in the database. The message names what was searched for and where, and that the object may not be deployed or activated yet |

The query needs a schema: the one of the definition, or else the first one of §1.2.

---

## 2. Query

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § `<limit_clause>`
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "LIKE Predicate"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "HINT Details" § Hints for HEX Engine Selection
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Data Types" § Typed Constants

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

```ebnf
<preview> ::= SELECT '*' FROM <object> [ '(' <arguments> ')' ] [ WHERE <condition> { AND <condition> } ]
              [ ORDER BY <column> [ DESC ] { ',' <column> [ DESC ] } ] LIMIT <rows>
              [ WITH HINT '(' NO_USE_HEX_PLAN ')' ]
```

- **The text that the user can see is the text that runs.** The values are literals, not placeholders.
- Names are in double quotes where SQL needs them, with `""` for a quote in them (`catalog.md` §5). A public synonym has no schema.
- `*` leaves hidden columns out.
- The database filters and sorts, so both work on all rows, and only then the limit cuts the result.
- **Limit:** `hanasql.preview.rowLimit`, 1000 by default. When the result has that many rows, the view says that there can be more.
- **An analytic view** (`VIEW_TYPE` `OLAP`) refuses `*`: each measure needs an aggregate function. The message of the database is shown with this reason.

### 2.1 Conditions

Each condition has a column, an operator and a value. They are combined with `AND`.

| Operator | SQL | For |
| :--- | :--- | :--- |
| equals, does not equal, is less than, is at most, is greater than, is at least | `=`, `<>`, `<`, `<=`, `>`, `>=` | Numbers, texts, dates and times, `BOOLEAN` (the first two), `VARBINARY` |
| contains, starts with | `UPPER(<column>) LIKE UPPER('%…%') ESCAPE '\'` | Texts, also `NCLOB` and `CLOB`. Letter case does not count. `%`, `_` and `\` of the value have a `\` before them |
| is NULL, is not NULL | `IS NULL`, `IS NOT NULL` | Every type |

SAP HANA refuses the other combinations:

| Type | Comparison | `LIKE` | `ORDER BY` |
| :--- | :---: | :---: | :---: |
| `CLOB`, `NCLOB` | 266 | yes | 264 |
| `TEXT`, `BINTEXT` | 266 | 266 | 264 |
| `BLOB`, `ST_GEOMETRY`, `ST_POINT` | 266 | | 264 |

`REAL_VECTOR` counts as the last row. The type of a column is the one that the result has. Two things are lost in it:

- **`ARRAY`** comes as `VARBINARY` with the bytes of the protocol, and nothing tells it from a real one. So the comparisons are offered, and the database refuses them. `IS NULL` and `ORDER BY` work.
- **An empty date or time**, which the database makes of `''`, comes as `NULL`. `IS NULL` does not find it, and `= ''` does.

### 2.2 Text conditions on large tables

The HEX engine tests the condition of **contains** and **starts with** on each row, after it has read the row. Without the engine, the database tests the values of the column instead. So the query gets the hint `NO_USE_HEX_PLAN` when both are true:

- The object is a table, or a synonym for one.
- At least one condition is **contains** or **starts with**.

Times for a query without a match, and for the cases that get no hint:

| Query | Without the hint | With it |
| :--- | ---: | ---: |
| **contains**, 160,000,000 rows, 50 different values | 14.5 s | 0.1 s |
| **contains**, 6,000,000 rows, all values different | 1.1 s | 0.25 s |
| **starts with**, the same table | 0.7 s | 0.05 s |
| Order without a condition, the same table | 0.2 s | 0.5 s |
| **contains** on a view with `GROUP BY` | 0.15 s | 0.4 s |

- The other operators are as fast with the engine.
- **A system that does not know the hint** refuses the query with 468. It then runs once more without the hint, and so do the next queries of the tab and **Open Query**.

### 2.3 Values

A value is checked as the one for a `?` (`run-sql.md` §3) before anything is sent. A wrong one is marked in its row. A `TIME` can also be `24:00:00`: the database has this value and takes it in a literal, and only the driver refuses it for a `?`.

| Type | Literal |
| :--- | :--- |
| Numbers | The number without a `+`, and with a digit on both sides of the point |
| `REAL`, `DOUBLE` | The same, with an exponent when it is very large or small. `R = 0.1` finds the `REAL` that is shown as `0.1` |
| `BOOLEAN` | `TRUE`, `FALSE` |
| `DATE`, `TIME` | `DATE'…'`, `TIME'…'` |
| `TIMESTAMP`, `SECONDDATE` | `TIMESTAMP'…'` |
| `VARBINARY` | `X'…'` |
| Any other | `'…'` with `''` for a quote |

---

## 3. Input parameters

> Source: SAP HANA Analytics Catalog (BIMC Views) Reference, "View BIMC_VARIABLE", "View BIMC_VARIABLE_VIEW", "View BIMC_ALL_VARIABLES_VIEW", "Table BIMC_VARIABLE_ASSIGNMENT"
> Source: SAP HANA Analytics Catalog (BIMC Views) Reference, "SAP HANA SQL Syntax for Passing Parameters and Variables"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "VIEW_PARAMETERS System View"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE VIEW Statement (Data Definition)" § `<parameterized_view_clause>`

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

A view with parameters is asked for its rows only after a form with their values. The database knows two kinds of parameters, and describes them in different places:

| | SQL view, CDS view | Calculation view |
| :--- | :--- | :--- |
| Described in | `SYS.VIEW_PARAMETERS` | `_SYS_BI.BIMC_ALL_VARIABLES_VIEW`. `SYS.VIEW_PARAMETERS` has no row for it |
| Found by | `SCHEMA_NAME`, `VIEW_NAME` | `SCHEMA_NAME`, `QUALIFIED_NAME`: `<namespace>::<view>` `[XSA]` `[HDI]` `[CLOUD]`, `<package>::<view>` with the schema `_SYS_BIC` `[XSC]` |
| Type | `DATA_TYPE_NAME`, `LENGTH`, `SCALE` | `COLUMN_SQL_TYPE`, as `DECIMAL(10,2)` |
| Needs a value | `HAS_DEFAULT_VALUE` is `FALSE`: 292 without one | `MANDATORY` is 1 and there is no default: 2048 without one |
| Default | Only whether there is one | `DEFAULT_VALUE`. An expression is evaluated already |
| Argument | `<name> => <literal>` | `PLACEHOLDER."$$<name>$$" => '<text>'` (`../artifacts/calculationview-schema.md` §7.3) |

- **A synonym** has the parameters of its target.
- **A view below another one**, `<package>/<view>/<part>`, has the parameters of the view.
- **Filter variables are no parameters.** `BIMC_ALL_VARIABLES_VIEW` has them as well, and the database ignores a `PLACEHOLDER` for one. They are left out: those with the `VARIABLE_TYPE` `VAR` `[XSA]` `[HDI]`, and those that `BIMC_VARIABLE_VIEW` lists without a `PLACEHOLDER_NAME` `[XSC]`, where `VARIABLE_TYPE` is `NULL`. The guides only name the second rule. It is not enough: `BIMC_VARIABLE_VIEW` lacks each parameter that the view does not use, also one that needs a value.
- **The views in `_SYS_BI` check the privileges of the user.** Without `SELECT` on the view they have no rows. The query then ends with 258 (§4).
- A system that refuses these views counts as one without parameters for the calculation view. The query then says what is missing.

### 3.1 Form

The form is the one for `?` (`run-sql.md` §3), with these differences:

- **Each field starts with the default**, or with the value that the user entered last in this tab.
- **A default that the database does not tell** has a box **Default** instead of the one for `NULL`. It is checked at first, and the parameter is then left out of the query.
- **An optional parameter** of a calculation view that is left empty is left out. An empty one that needs a value is marked.
- **Several values** (`MULTILINE` is 1): each line of the field is one value. All go in one text, `'''oak'', ''elm'''` for texts and dates, `'1, 2'` for numbers. The default is such a text too, and is shown line by line.
- The values are checked by their type. A parameter of a calculation view gets the text of the value, never a typed literal.
- The button **Parameters** opens the form again. `Escape` then returns to the rows. Without rows yet, it closes the tab.

---

## 4. Tab

> Source: https://code.visualstudio.com/api/extension-guides/webview § Lifecycle, § retainContextWhenHidden

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

Each object has a tab of its own in the editor area, named after it. A second preview of the same object on the same connection shows that tab and reads the rows again. A tab does not come back after a restart of VS Code.

| Part | Content |
| :--- | :--- |
| Header | Connection with its role, object, state and time, **Cancel** |
| **Refresh** | The same query again |
| **Filter** | The form with the conditions, and their number when some apply |
| **Parameters** | Only for a view with parameters (§3.1) |
| **Open Query** | The query in a new SQL console of the connection (`sql-console.md` §1), formatted. Nothing runs |
| **Change the Limit** | Next to the number of rows, when the limit cut them. It opens the setting |
| Grid, Copy, Export | `run-sql.md` §4 |
| Masks | Only when the user gets masks (`catalog.md` §6): a line with the user and the columns above the grid, and a mark in the headers of these columns |

- **Filter:** a new condition starts with the column of the active cell, and fits its row, except for the two cases of §2.1: `equals` with the whole value, `starts with` with the first line or the beginning of a longer text, `is NULL`, and `is not NULL` for a value that neither of the first two can find. That is one that the database does not compare, a long number or `VARBINARY` of which the view has only the beginning, an empty large text, and a text that starts with a line break. **Apply** or `Enter` sends them, **Clear** removes them all, and `Escape` closes the form and drops what was not applied. In the grid, `F` opens it.
- **Sort:** a click on the arrow in a header sorts ascending, then descending, then not at all. With `Shift`, the column is added to those before it. In the grid, `S` does it for the column of the active cell. A condition that is not applied yet is applied with it.
- **Focus:** when the rows arrive and nothing in the tab has the focus, the grid gets it, so that its keys work without a click.
- **The rows stay until the next ones are there**, also when the query fails or is cancelled. The error then stands above them, and says that the rows are those of the query before. The widths of the columns stay, as long as the columns are the same.
- **Masks** are looked for when the tab opens and with **Refresh**, next to the query. The database compares a condition with the mask, not with the value. The message after an export names the columns with masks that are in the file.
- **258** is shown as the missing privilege: the user, `SELECT` and the object. A calculation view can also need an analytic privilege, for which the database gives the same code.

### 4.1 Session

- Each tab has a session of its own, so a long query blocks nothing else. It opens with the first query.
- **One query at a time.** Further ones are ignored until it ends or is cancelled.
- A new query frees the result of the last one. While that one is exported, a question comes first.
- **Cancel** ends the session, and the next query opens another one.
- The session is closed with the tab, or after 10 minutes without a query. An export that runs is finished first. When the database has ended the session in the meantime, the query runs once more in a new one: it changes nothing.

---

## 5. Commands

| Command | Title | Where |
| :--- | :--- | :--- |
| `hanasql.previewData` | SAP HANA: Preview Data | Context menu of the editor and Command Palette, for the languages of files that define or use tables and views. Context menu of the Explorer, for those that define them |
| `hanasql.previewCatalogData` | Preview Data | The tables, views, and synonyms for them in the catalog (`catalog.md` §5) |

- Both need a connection in the settings. A file without a connection asks for one.
- **Outline:** VS Code gives extensions no menu there. Selecting an element puts the cursor on its name, and the command then takes it.
