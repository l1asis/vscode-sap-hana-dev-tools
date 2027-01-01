# Export data

Write all rows of a table or view to a file, without writing SQL.

![Exporting a table from the catalog: the command in the menu, the form with the format, the message with the number of rows, and the CSV file](../media/export-data.gif)

## Export a table or view

1. [Add a connection](connections.md#add-a-connection), if you have none.
2. Start the export from one of these places:

| From | Do this |
| :--- | :--- |
| The [database catalog](catalog.md) | Choose **Export Data…** in the menu of a table, view or synonym |
| The Explorer | Choose **SAP HANA: Export Data…** in the context menu of a file that defines a table or view, such as `.hdbtable` |
| An editor | Put the cursor on the name of a table or view, and run **SAP HANA: Export Data…** from the Command Palette |

3. Choose the format and its options, and press `Enter` or click **Export…**. They start as in your last export.
4. Choose the file.

The extension [finds the name in the database](data-preview.md#open-a-preview) in the same way as for a preview.

**The formats** are those of [Run SQL](run-sql.md#export-a-result): CSV, compressed CSV, Excel, JSON, JSON Lines and `INSERT` statements. Their limits are described there too.

## Views with input parameters

For a view with input parameters, the form also has a field for each of them. They work as in the [data preview](data-preview.md#views-with-input-parameters). When you export the view again, they start with your last values, until you close the window.

## While it runs

A notification shows how many rows are written. After a few seconds it also shows their share and the time that is left. You can go on working, and start other exports.

To know the share, the extension counts the rows once in a second session. If that takes longer than a minute, as with some slow views, you see only the number of rows.

**Cancel** stops the export. If you cancel it, or if it fails, an old file stays as it was: the new one takes its place only when all rows are there. On Windows, close the old file in other programs first.

## Very large tables

A billion rows can take an hour or more, and tens of gigabytes as CSV. **Compressed CSV** is much smaller, but takes longer.

- **The disk:** when the rest of the file is clearly too large for the free space, the export ends early and says so. An old file with the same name keeps its space until the end.
- **The connection:** if it is lost, the export fails, and you have to start again. Keep the computer awake, and use a stable network.
- **In parts:** to lose less, export parts of the table. Run a query for each part in an [SQL console](sql-console.md), with a condition on the key or a date, such as `WHERE "YEAR" = 2026`, and [export its result](run-sql.md#export-a-result).

## Good to know

- **An export gets all rows,** also those beyond the limit of the preview. To export only some of them, [run a query](run-sql.md#export-a-result), or filter a [preview](data-preview.md) and export that.
- **An export only reads.** It is safe on productive systems, but a large table or a slow view keeps them busy for a while.
- **The order of the rows** is the one in which the database gives them. For a sorted file, run a query with `ORDER BY`.
- **Masked columns** have masks such as `XXXX` in the file if you may not see their real values. The form and the message at the end [name these columns](data-preview.md#masked-columns). Leave them out when you [import](import-data.md) the file again.
- **Hidden columns** are left out. An `ARRAY` column comes as its raw bytes.
- **Generated columns** are in the file. SAP HANA refuses them in an `INSERT`, so name the other columns in a query, and export its result.
- **Many large values are slow,** because each one takes a request of its own. [Run SQL](run-sql.md#good-to-know) explains how a query avoids that.

## If it fails

The message names the object, the file and the reason.

| Reason | What to do |
| :--- | :--- |
| **has no SELECT privilege** | Ask the owner of the object or an administrator for `SELECT` on it. A calculation view can also need an analytic privilege |
| **the file cannot be replaced** | Another program has it open, or it is read-only. Close it there, or choose another name |
| **4 GB is the most for this format** | The table is too large for an Excel workbook. The export usually says so soon after its start. Choose CSV, which has no limit |
| **the rest of the file needs about…**, or **no space left on device** | The disk is too small. Free some space, choose another disk, or export as compressed CSV |
| An analytic view | It gives rows only when its measures are added up. Write a query with `SUM` and `GROUP BY` in an [SQL console](sql-console.md), and export its result |

The export is not tested on SAP HANA Cloud yet.

## Learn more

The [specification](../specs/connectivity/data-export.md) has every rule.
