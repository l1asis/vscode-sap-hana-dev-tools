# Database Catalog

Browse the schemas and objects of a connected database: tables, views, procedures, functions, libraries, sequences, synonyms, table types and triggers. From an object you can open its definition, go to the file in your workspace that defines it, and generate SQL for it.

The catalog shows how the objects are built. It doesn't show their data, and it changes nothing. To read data, [preview it](data-preview.md) or [run a query](run-sql.md).

![Filtering a schema for the text order, opening the definition of a procedure, and going from a table to its file in the workspace](../media/catalog.gif)

## Open the catalog

1. [Add a connection](connections.md#add-a-connection), if you have none.
2. Open **SAP HANA** in the activity bar, and expand the connection and its **Catalog**. Only then does the extension log in.

The schema of the HDI container comes first, then your current schema, then the others by name. The last entry has the public synonyms.

Expand an object to see its columns with their types, its parameters, keys, indexes and triggers. Below a synonym is the object that it stands for. A column with a mask is marked as **masked** for everyone. [Data preview](data-preview.md#masked-columns) tells whether you see its real values.

**A connection from a service binding** reads the catalog with the application user, who sees the schema of the container.

**In `_SYS_BIC`** of XS Classic, a view has its package next to its name. Its tooltip also names the view that an object such as `CV_SALES/olap` belongs to.

## Find an object

- **Filter…** on a schema, on one of its folders or on **Catalog** shows only the names that contain your text. Upper and lower case don't matter, and `*` stands for any characters: `ORD*ITEM`. **Clear Filter** shows everything again.
- **Load More…** ends a long list. A list shows 500 names at a time, so a schema with thousands of tables opens quickly. The filter always searches the whole schema.
- **Refresh** reads a part of the catalog again. The view keeps what it has read, and doesn't notice changes in the database by itself.

## In the editor

Once you have opened the catalog, completion, hover and the checks for unknown columns and cross products also know [the objects of the database](intellisense.md#objects-of-the-connected-database), in the files that use this connection. **Refresh** in the view renews them too.

## Work with an object

Right-click an object, or press `Shift+F10`:

| Command | What it does |
| :--- | :--- |
| **Open Definition** | Opens the statement that creates the object, read-only, with highlighting and hover |
| **Go to Workspace File** | Opens the file that defines the object |
| **Preview Data** | Shows the rows of a table or view, which you can filter and sort. See [Data preview](data-preview.md) |
| **Export Data…** | Writes all rows of a table or view to a file. See [Export data](export-data.md) |
| **Import Data…** | Writes the rows of a CSV file into a table. See [Import data](import-data.md) |
| **Show in Database Diagram** | Draws the object with everything that it is related to. On a schema, it draws the whole schema. See [Database diagram](database-diagram.md#draw-a-connected-database) |
| **Generate SQL Statement…** | Writes a `SELECT`, `INSERT`, `CALL`, `GRANT` or another statement into a new file, as for [objects of the workspace](intellisense.md#generate-statements) |
| **Copy Name** | Copies the schema and the name, with quotes where SQL needs them |

SAP HANA keeps the text of procedures, functions and libraries as their author wrote it. It writes the statement of a table itself, with some words of its own, such as `CS_INT`. The extension lays such a statement out with your [formatting settings](formatting.md).

## From a file to the catalog

**SAP HANA: Show in Catalog** selects an object of your workspace in the view. Run it on a name in the editor, or on a file in the Explorer. It uses the [connection of the file](connections.md#select-a-connection-for-a-file), and asks when there is none.

This finds out whether an object is deployed, and how. When a file names no schema and several schemas have the object, the container and your current schema win. Otherwise you choose.

## When something is missing

- **An object or a schema is not in the list:** the database shows only what your user has a privilege for. Ask an administrator for the privilege, or for `CATALOG READ`, which shows everything.
- **The definition is not shown:** running a procedure or reading a view doesn't include the right to see its definition.
- **Not connected:** the login failed or was cancelled. Select the entry to try again. Nothing logs in again by itself after a failure.

The session closes after 5 minutes without use, and opens again when you need it.

The catalog is not tested on SAP HANA Cloud yet.

The [specification](../specs/connectivity/catalog.md) has every query and rule.
