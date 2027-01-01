# Data preview

See the rows of a table or view without writing SQL, and filter and sort them in the database.

![Opening the rows of a table from the catalog, filtering them by the value of a cell, sorting them, and opening the query in an SQL console](../media/data-preview.gif)

## Open a preview

1. [Add a connection](connections.md#add-a-connection), if you have none.
2. Open the preview from one of these places:

| From | Do this |
| :--- | :--- |
| The [database catalog](catalog.md) | Click the table icon next to a table, view or synonym, or choose **Preview Data** in its menu |
| An editor | Put the cursor on the name of a table or view, and choose **SAP HANA: Preview Data** in the context menu. This works in SQL, in procedures and functions, and in the files that define tables and views |
| The Explorer | Choose **SAP HANA: Preview Data** in the context menu of a file |
| The outline | Select the element. The cursor is then on its name, and you can run the command from the editor or the Command Palette |

With the cursor elsewhere in a CDS file or a table definition, you get the entity or table around it. If a file defines several objects, you choose one.

Each object opens in a tab of its own. Another preview of the same object shows this tab again with new rows.

**The extension finds the name in the database for you.** It adds the namespace or package, and takes the schema from the file. If the file names none, it looks in the schema of the HDI container and in your own.

## Filter

Click **Filter**, or press `F` in the grid. The first condition starts with the value of the selected cell, or with **is not NULL** if the value can't be compared or is too long. Choose a column, a comparison and a value, and press `Enter`.

- A row has to fit all conditions.
- **contains** and **starts with** ignore upper and lower case. The other comparisons don't.
- Write dates as `2026-01-31`, and times as `08:30:00`.
- A large text (`NCLOB`) can only be searched for a part of it. Columns with large binary data (`BLOB`) or geometries only tell whether they are `NULL`.
- An `ARRAY` column shows its raw bytes. **is NULL** and **is not NULL** work on it, and the other comparisons end with an error of the database.
- SAP HANA can store an empty date or time, which is not `NULL`. The grid shows it as `NULL`, but **is NULL** doesn't find it. Use **Open Query** and compare the column with `''`.

`Escape` closes the form without applying it.

## Sort

Click the arrow in the header of a column, or press `S` for the column of the selected cell. The first click sorts ascending, the second descending, and the third ends it. Hold `Shift` to sort by several columns.

## How many rows you see

A preview reads the first 1,000 rows. The setting [`hanasql.preview.rowLimit`](settings.md#hanasqlpreviewrowlimit) changes that. The database filters and sorts **before** it cuts the result, so both always work on all rows.

Without a sort order, the database decides which rows come first. They can be others after a refresh.

## Views with input parameters

For a view with input parameters, a form asks for the values first. Its fields start with the defaults of the view.

- **Default** is checked when the database has a default but doesn't tell it. Uncheck the box to enter your own value.
- **Several values:** write each on a line of its own, with `Shift+Enter` between them.
- **Parameters** in the tab opens the form again. It remembers your values until you close the tab.

Filter variables of a calculation view are not asked for. Use **Filter** for them.

## Masked columns

A table or view can hide the values of a column behind a mask, such as `XXXX`. Only its owner, the owner of its schema and users with the `UNMASKED` privilege see the real values.

If you get masks, the tab names the columns, and their headers have a closed eye. If you see the real values, nothing is marked.

- **Filters and the order** use the masks, not the real values. A filter by a real value finds nothing.
- **Exports** have the masks too.
- **A view over a table with masks** can also show them. The database tells this only to users with the `CATALOG READ` privilege. Without it, the extension knows only the masks of the view itself. In a view with hundreds of columns, it checks the most likely ones first and stops after about 10 seconds, so a mask can be missed.
- **Queries that you write yourself** have no such marks, in an SQL console or elsewhere.

Anonymized views are not marked. They give changed values to everyone, also to their owner.

## Go on in SQL

**Open Query** opens the query of the preview in a new [SQL console](sql-console.md), with your conditions, sort order and parameters. With **contains** or **starts with** on a table, the query has a hint (`NO_USE_HEX_PLAN`) that makes such a search faster. Change the query there, and run it with `Ctrl+Alt+Enter` (`Cmd+Alt+Enter` on macOS).

## Copy and export

The grid is the one of [Run SQL](run-sql.md#read-the-results): copy cells, open long values, and export the rows as Excel, CSV, JSON or SQL. An export has the rows of the preview. For all rows of the table or view, use [**Export Data…**](export-data.md).

## If no rows come

| Message | What to do |
| :--- | :--- |
| **has no SELECT privilege** | The object is there, but your user may not read it. Ask its owner or an administrator for `SELECT` on it. A calculation view can also need an analytic privilege |
| **there is no table or view** | The message says what was searched for. [Activate](xs-classic-repository.md) or [deploy](hdi-deployment.md) the file first, or check the connection |
| An analytic view | It gives rows only when its measures are added up. **Open Query** is the start for it: name the columns, and use `SUM` and `GROUP BY` |

## Good to know

- **A preview only reads.** It is safe on productive systems, but a view over much data can be slow there. **Cancel** stops the query.
- Table functions have no preview. Call them in an SQL console.
- Each tab has its own session, which ends with the tab, or after 10 minutes without use.

The preview is not tested on SAP HANA Cloud yet.

## Learn more

The [specification](../specs/connectivity/data-preview.md) has every rule and type.
