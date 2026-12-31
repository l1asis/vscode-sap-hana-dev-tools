# Run SQL

Run a statement, a selection or a whole file on a connected database, and read the results in a grid.

![Running a query from the editor, moving through its result, and entering the values of a statement with placeholders](../media/run-sql.gif)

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
- **Copy** the selected cells with `Ctrl+C` (`Cmd+C`), also with the names of the columns. You can paste them into a spreadsheet. The clipboard takes up to 50 million characters.
- **Export to CSV…** writes all rows to a file, also those that the grid doesn't show, with large values of any size. An empty string is `""` there, and `NULL` is nothing.

An export that you cancel, or that fails, leaves an old file as it was. On Windows, close the old file in other programs first. If rows or values are missing before it starts, for example because the result is closed, the extension asks first.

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
