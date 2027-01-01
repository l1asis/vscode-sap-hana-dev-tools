# Database Diagram

The database diagram draws the tables, views, table types and CDS entities of your workspace, with calculation, attribute and analytic views, as an entity-relationship diagram. It reads the [workspace index](intellisense.md#workspace-objects) and needs no database connection. With a connection, it also draws [what is really in the database](#draw-a-connected-database).

![Database diagram of a shop: five tables with their keys and column types, joined by foreign keys with crow's foot marks, and a view with lines to the tables that it reads](../media/database-diagram.png)

## Open a diagram

| Goal | How |
| :--- | :--- |
| The whole workspace | **SAP HANA: Open Database Diagram** in the Command Palette |
| One folder | The same command in the Explorer menu of the folder |
| One object and what it is related to | **SAP HANA: Show in Database Diagram** in the menu of the editor or of a file in the Explorer. In the editor, it takes the object at the cursor |

A window has one diagram panel. Opening another diagram replaces it, so [save](#save-a-diagram) an arrangement that you want to keep. The diagram follows your edits and keeps its zoom.

## Read a diagram

### Boxes

- Each box lists the columns with their types, marked `PK` (primary key), `FK` (foreign key) and `NN` (`NOT NULL`). A list folds after 10 columns.
- A gray box is a **system view** that a view reads, such as `SYS.TABLES` or `M_TABLES`, also through `PUBLIC` or a synonym. It has the columns of your target platforms. Click its header or its `▸` row to show them.
- A dashed box is a **name that the workspace doesn't define**, such as a table of another container, a synonym whose target is elsewhere or a `_SYS_BIC` view.

### Lines

Foreign keys, managed and unmanaged associations of CDS and SQL, and the objects that a view reads each have their own line style. Hover over a line to see its columns or its `ON` condition.

### Cardinality

The cardinality sits at both ends of a relation, as crow's foot marks or as text such as `0..1`. It shows only where the files declare it, or where CDS or SQL has a default: a foreign key column that can be `NULL` references zero or one row, a `NOT NULL` one exactly one. An SQL association without a cardinality is many to one.

## Move around

| Action | Mouse | Key |
| :--- | :--- | :--- |
| Show the definition, and stay in the diagram | Click a box, column or line | |
| Open the definition | Double-click | `Enter` |
| Go to the next box | | Arrow keys |
| Show all columns, or fold them | Click `▸` or `▴` | `Space` |
| Bring in the related objects | Click `+n` | `E` |
| Find an object by name | **Find** | `/` |
| Zoom | Mouse wheel | `+`, `-` |
| Fit the diagram to the window | **Fit** | `0` |
| Pan | Drag | |

A `+n` badge says how many related objects are hidden. A click brings them in, one step at a time. **Reset Expansion** takes them out again, and **Whole Workspace** leaves the diagram of a single object.

The diagram follows the light, dark and high-contrast themes.

## Filter

The toolbar filters by:

- **folder** and **name**
- **object kind:** tables, views, table types, table functions, routines, system views, and external names
- **relation kind:** foreign keys, managed and unmanaged associations, view sources, and the reads, writes, calls and parameter types of [code](#show-code)

### Many objects

`hanasql.diagram.maxNodes` (default 1000) limits how many objects one diagram draws. When more match, filter further or choose:

- **Show All** draws them all in this diagram.
- **Change the Limit** opens the setting. Up to about 2000 objects is practical. A larger diagram takes seconds to draw.

## Show code

Check **Routines** to add procedures, functions and libraries. Each has a line to every object that it reads, writes or calls, and to the types of its parameters.

- A thick red line marks what a routine writes. A routine that reads and writes a table has one line that says both.
- Point at a line to see the columns that the routine reads and writes in the table: in the tooltip, and marked in the box of the table. Columns that are written have a red bar on the left, columns that are read a dashed green one on the right. The tooltip says so when the list may miss columns.
- Point at a column of a table to highlight the lines of the routines that use it.
- The box of a routine lists its parameters, that of a library its public members. Click the header to unfold it, and double-click it to open the file.
- `dynamic SQL` says that the routine builds SQL at run time, so the diagram may miss objects that it uses.

**Routines** is unchecked by default, so a diagram shows the data model alone. **Show in Database Diagram** on a procedure, function or library checks it.

## Change the lines

The toolbar changes these for one diagram, the settings for new ones:

| Setting | Values (default first) | What it does |
| :--- | :--- | :--- |
| `hanasql.diagram.lines` | `stepped`, `curved`, `straight` | The shape of the lines |
| `hanasql.diagram.cardinality` | `symbols`, `text` | Crow's foot marks, or text such as `0..1` |
| `hanasql.diagram.lineEnds` | `box`, `column` | Lines meet the side of the box, or the rows of the columns that they join |

With `column`, the lines that end at one column share a trunk. It branches into a line per relation, each with its own cardinality. The objects that a view reads, and objects outside the workspace, have no such columns, so their lines meet the box.

## Arrange a diagram

Related objects are laid out from left to right. The parts that are not related to each other sit side by side in rows.

To arrange the boxes yourself, switch the toolbar from **View** to **Arrange**. A click then selects a box instead of showing its definition. A double-click still opens it.

| Action | Mouse | Key |
| :--- | :--- | :--- |
| Select more boxes | `Ctrl`+click | `Ctrl+Space` |
| Select an area | `Shift`+drag on the background, `Ctrl+Shift`+drag to add | |
| Select all | | `Ctrl+A` |
| Clear the selection | Click the background | `Escape` |
| Move | Drag a box or the title of a group | `Alt`+arrow keys, `Alt+Shift`+arrow keys for one pixel |
| Hide objects | **Hide** | `Delete` or `H` |
| Fold a box to its header | **Columns** | `C` |
| Put objects in a group with a name | **Group…** | `G` |
| Take objects out of their group | **Ungroup** | `Shift+G` |
| Rename a group | Double-click its title | `F2` |
| Undo, redo | **Undo**, **Redo** | `Ctrl+Z`, `Ctrl+Shift+Z` |

On macOS, use `Cmd` instead of `Ctrl`.

- **Show Hidden** brings hidden objects back.
- **Auto Layout** drops the positions that you set and lays the diagram out again. **Undo** brings them back.

## Save a diagram

**Save Diagram…** in the toolbar, or **SAP HANA: Save Database Diagram**, writes a `<name>.hanadiagram.json` file. It opens in a diagram editor, where every change is an edit of the file, with VS Code's undo, save and unsaved state.

- **What it holds:** the filters, positions, groups, hidden objects and folded columns. It names objects by their qualified names and never changes an artifact. The zoom and the style of the lines are not saved.
- **Where it goes:** by default in the workspace folder. The extension asks before it saves to the `src/` or `cfg/` folder of an HDI database module, because the HDI Deployer deploys the files there.
- **Version control:** you can commit and share it. Moving an object changes one line of a diff.
- **As text:** **Reopen Editor With… → Text Editor** shows the JSON, which a schema checks.

### When the workspace changes

- An object that no longer exists keeps a dashed box at its place, until **Remove Missing** drops it.
- A new object that matches the filters is placed next to the objects that it is related to.

## Export

**Export…** writes what the diagram shows. The file type that you choose picks the format:

| File type | Use |
| :--- | :--- |
| SVG | A picture that stays sharp at every size |
| PNG | Chats, tickets and slides that take images only. It has twice the size of the diagram, or less when the diagram is very large |
| Mermaid (`.mmd`) | An `erDiagram` for documentation |
| Markdown with Mermaid (`.md`) | The same in a `mermaid` code block, such as for pull requests |

## Draw a connected database

See what is really deployed, and how it hangs together. In **SAP HANA** in the activity bar, open the [catalog](catalog.md) of a connection, right-click a schema or an object, and choose **Show in Database Diagram**.

- **A schema** shows all its objects. A **Filter…** on the schema in the catalog also applies to the diagram.
- **A table, view, procedure or another object** shows what it is related to, also in other schemas. **Whole Schema** in the toolbar goes on to the rest.

It has a panel of its own, so you can compare it with the diagram of your workspace side by side. You read, filter, arrange and export it in the same way. What is different:

- The mark `workspace` says that a file of your workspace defines the object, too. A click then opens this file, otherwise the definition from the database.
- **Refresh** reads the database again and keeps your arrangement. The diagram doesn't notice changes in the database by itself.
- It can't be saved as a diagram file. Export it, or arrange a diagram of the workspace.
- A large schema is read in parts. `SYS`, with more than 600 views, takes about 10 seconds the first time.

The diagram only reads the catalog. It changes nothing, and it doesn't show data.

### What the database tells

- You see the objects that your user has a privilege for. `CATALOG READ` shows everything.
- A line **uses** from a procedure means that your user may not see its text. The database only says that the procedure uses the table, not whether it also writes.
- SAP HANA doesn't keep the associations of `.hdbdd` files of XS Classic, so these lines are missing. Those of HDI are there.

The diagram of a connected database is not tested on SAP HANA Cloud yet.

## Learn more

The specifications have the exact behavior of the [diagram](../specs/diagnostics/database-diagram.md), of [saved diagrams](../specs/diagnostics/database-diagram-file.md) and of the [diagram of a connected database](../specs/connectivity/catalog-diagram.md).
