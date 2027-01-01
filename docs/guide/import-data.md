# Import data

Write the rows of a CSV file into a table that is there already, without writing SQL.

![Importing a CSV file from the catalog: the command in the menu of a table, the form with the columns and the first rows, and the imported rows in the preview](../media/import-data.gif)

## Import a CSV file

1. [Add a connection](connections.md#add-a-connection), if you have none.
2. Start the import from one of these places:

| From | Do this |
| :--- | :--- |
| The [database catalog](catalog.md) | Choose **Import Data…** in the menu of a table |
| The Explorer | Choose **SAP HANA: Import Data…** in the context menu of a file that defines a table, such as `.hdbtable` |
| An editor | Put the cursor on the name of a table, and run **SAP HANA: Import Data…** from the Command Palette |

3. Choose the file. Compressed files (`.csv.gz`) work too.
4. Look at the first rows, and change what does not fit.
5. Press `Enter` or click **Import**.

The form closes when all rows are in the table. **Preview Data** in the message shows them.

## Check how the file is read

The form finds out how the file is written. You can change all of it:

| Option | Meaning |
| :--- | :--- |
| **Delimiter** | The character between two values |
| **Encoding** | Change it if letters such as `ü` or `é` look wrong |
| **Header** | The first row has the names of the columns |
| **NULL as** | The text that stands for `NULL`. Without one, an empty value is `NULL`, and `""` is an empty text |
| **Rows** | **Add all**, or **Replace those with the same key** |

Below, each column of the table has a list with the columns of the file. They are matched by name, or by their order in a file without a header. Upper and lower case, spaces and underscores make no difference: `Order ID` goes to `ORDER_ID`.

Choose **(leave out)** for a column that gets nothing. The database then uses its default value, or `NULL`.

To replace rows, the table needs a primary key, and the file all of its columns. Columns that you leave out keep their old values in the replaced rows.

## What the values look like

| Type | In the file |
| :--- | :--- |
| Numbers | With a point for the decimals, and nothing between thousands: `1234.50` |
| `DATE` | `2026-01-31` |
| `TIME` | `08:30:00` |
| `TIMESTAMP`, `SECONDDATE` | `2026-01-31 08:30:00` |
| `BOOLEAN` | `true`, `false`, `1` or `0` |
| `VARBINARY`, `BLOB`, spatial types | Hexadecimal digits |

A CSV file from [an export](export-data.md) of this extension has this form. In Excel, change the format of the cells first, and save the sheet as **CSV UTF-8**.

## All rows or none

Before anything is sent, the extension checks the whole file. If values don't fit, the form lists them with their lines, and the table stays as it is.

The rows then go to the table in one transaction. If the database refuses one, or if you cancel, it takes all of them back. The message names the line.

Some things are asked first:

- **On a productive system,** whether the number of rows should go into this table.
- **When numbers have more digits than their column keeps,** whether the database may cut them. It does so without an error.
- **When you replace rows and see only masks in a column that gets values,** whether the import should go on. Masks in the file would overwrite the real values.

You can go on working while an import runs, also with its tab closed.

If an import stands still, another session may have changed the same rows or locked the table. The database then waits for that session, by default for up to 30 minutes. You can wait as well, or click **Cancel**.

## Data that belongs to your project

An import is for data in one database: test data, or a list that somebody sent you. For data that has to be in every system, such as codes and their texts, keep the CSV file in the project with a `.hdbtabledata` file. Git then knows its versions, and each [deployment](hdi-deployment.md) writes the rows. The extension [checks these files](checks.md) against the table.

Don't import into a table that a `.hdbtabledata` file fills: a later deployment can change or remove your rows.

The tables of an **HDI container** take rows from its application user. Use a [connection from its service binding](connections.md).

## Good to know

- **Only CSV files** can be imported. Save an Excel sheet as CSV first.
- **Generated columns** (`GENERATED ALWAYS`), `ARRAY` columns and vectors cannot be filled. The form names them.
- **There is no limit** for the size of a file. 100,000 rows took about 15 seconds on a test system. Large texts and files in a column take much longer.
- **Very wide tables:** an import can fill at most 32,767 columns. With more than 10,000, it can take up to a minute before the first row is sent.
- **Triggers** of the table run for each row.
- **Masked columns:** if you may not see the real values of a column, an export has masks such as `XXXX` instead. The form marks such a column as **masked**. Leave it out when you import such a file and replace rows: the real values then stay.

## If it fails

| Reason | What to do |
| :--- | :--- |
| **unique constraint violated** | The table has a row with the same key already, or the file has it twice. To change the old rows, choose **Replace those with the same key**. If the table has a unique index, its values count too |
| **needs the INSERT privilege** | Ask the owner of the table or an administrator for it. To replace rows, you also need `UPDATE` |
| **inserted value too large** | On SAP HANA 2.0, a `VARCHAR` column counts bytes, and `ü` has two. Use `NVARCHAR` for such texts |
| **lock wait timeout** or **deadlock** | Another session works on the same rows. Import the file again once it is done |
| **bytes that are not UTF-8** | Choose another encoding |
| **The connection was lost during the commit** | Look into the table: all rows are there, or none |

The import is not tested on SAP HANA Cloud yet.

## Learn more

The [specification](../specs/connectivity/data-import.md) has every rule.
