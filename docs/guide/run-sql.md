# Run SQL

Run a statement, a selection or a whole file on a connected database, and read the results in a grid.

![Running a query from the editor, moving through its result, and entering the values of a statement with placeholders](../media/run-sql.gif)

To see the rows of one table or view, you don't need SQL: use the [data preview](data-preview.md). To write all of them to a file, [export them](export-data.md). To fill a table from a CSV file, [import it](import-data.md). To see how the database would run a query, [explain it](query-plan.md).

## Run a statement

1. [Add a connection](connections.md#add-a-connection), if you have none, and [select it for the file](connections.md#select-a-connection-for-a-file). If the file has none, the command asks.
2. Put the cursor into a statement of a `.sql` file and press `Ctrl+Alt+Enter` (`Cmd+Alt+Enter` on macOS), or click the run button at the top right.

| To run | Do this |
| :--- | :--- |
| One statement | Put the cursor into it, at its end, or into the comment right above it |
| Several statements | Select them. This works in files of any language, for example for a query inside a procedure |
| The whole file | **Run All Statements of File** in the menu of the run button |

The statements run in order until the first error. The error is marked on its line, and it stays in the view when you change the text.

**Statements end with a semicolon.** Semicolons inside a procedure or a `DO` block don't split it. Without a semicolon between them, two statements are sent as one, so that a mistyped `WHERE` never turns a `DELETE` into two statements. If a block, a string or a quoted name isn't closed, nothing runs, and the message names the line.

## Read the results

The view **SAP HANA Results** opens in the panel at the bottom. **Messages** lists the statements with their affected rows, their time and their error. A click on one goes to it in the editor. Each result has its own tab, also the tables and the output parameters of a procedure.

- **Large results:** you see the first 1,000 rows at once, and more when you scroll to the end. The grid keeps up to 100,000 rows, fewer for tables with many columns or long texts.
- **`NULL`** is in italics. An empty string is an empty cell.
- **Long values** end with `…`. Double-click one, or press `Enter`, to open it in an editor, which shows up to 48 MB of text or 24 MB of binary data.
- **Copy** the selected cells with `Ctrl+C` (`Cmd+C`), and paste them into a spreadsheet. The context menu also copies them with the names of the columns, or as a Markdown table. The clipboard takes up to 50 million characters.

## Export a result

**Export…** writes all rows to a file, also those that the grid doesn't show, or only the selected cells. Choose a format and its options. The next export starts with them.

| Format | Good to know |
| :--- | :--- |
| CSV, Compressed CSV | You choose the delimiter, the header, the byte order mark and the text for `NULL`. An empty string is `""` |
| Excel Workbook | Numbers, dates and times are real ones, so you can calculate with them |
| JSON, JSON Lines | An array of objects, or one object on each line. Numbers keep all digits, but the program that reads them may not |
| SQL INSERT Statements | You enter the table. The columns have the names of the result, so give them the names of the table in your query (`AS`) |

**If Excel shows a CSV file in one column**, export with the delimiter **Semicolon**, or as a workbook. In many countries, Excel expects a semicolon.

Excel has limits, and the message after the export says when a result goes beyond them:

- A sheet has at most 1,048,576 rows. More rows go on in the next sheet.
- A workbook has at most 4 GB, and the export fails beyond that. For very large results, choose CSV.
- A cell has at most 32,767 characters. Longer values are cut. Every other format has all of them.
- A number has at most 15 digits. A `BIGINT` or `DECIMAL` with more becomes text, so that no digit is lost. `SUM` leaves it out.
- Times have milliseconds. Dates before March 1900 are text.

In `INSERT` statements, geometries lose their coordinate system (SRID). Add it as the second argument of `ST_GeomFromWKB`.

An export that you cancel, or that fails, leaves an old file as it was. On Windows, close the old file in other programs first. If rows or values are missing before it starts, for example because the result is closed, the extension asks first.

The notification shows the share of the rows and the time that is left only if the grid has all rows, or for selected cells. The extension does not run your query again to count them.

Your results are written to disk only when you export them.

## Statements with placeholders

For a statement with `?`, the view shows a form with a field for each value. It has the type from the database, and a name if the statement gives one, such as the column in `WHERE ID = ?` or the parameter of a procedure. Check **NULL** to send `NULL`. An empty field is an empty string.

`Enter` runs the statement, and `Shift+Enter` starts a new line. The form remembers your values until you close the window.

## Cancel

**Cancel** in the view, or **SAP HANA: Cancel Running SQL** in the Command Palette, stops the statement. The database rolls it back. Every statement is committed on its own, so what the earlier ones changed stays.

## Productive systems

On a connection with the role `productive`, the extension asks before each statement that can change something. It shows the statement and the name of the connection. Queries run without a question. So do statements that only change the session, such as `SET SCHEMA`.

A `CALL`, a `DO` block, and everything that the extension doesn't know count as changes.

## Good to know

- **Each run has its own session.** Its statements share it, so a local temporary table (`#NAME`) works within one run and is gone in the next. An [SQL console](sql-console.md) keeps its session, and can also commit and roll back.
- **The session stays open while there is more to read**, for 10 minutes without use at most, and as long as an export takes. After that, run the statement again for the rest.
- **Many large values are slow to export or copy.** SAP HANA gives each `NCLOB`, `CLOB` or `BLOB` with more than 1,024 characters or bytes in a request of its own. For text, write `TO_NVARCHAR(<column>)` in the query, and the whole text comes with the row.
- **One run at a time** for all files. A second one asks whether to stop the first, or an export that is still reading.
- **Only `.sql` files run without a selection.** A `.hdbprocedure` or `.hdbtable` file holds a definition: [activate](xs-classic-repository.md) or [deploy](hdi-deployment.md) it.
- An HDI container runs SQL with its application user, who sees the data of the container.

Running SQL is not tested on SAP HANA Cloud yet.

## Learn more

The [specification](../specs/connectivity/run-sql.md) has every rule, type and limit.
