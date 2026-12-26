# Calculation View Graph

The graph draws a calculation view beside its XML: the data sources at the bottom, every node above what it reads, and the semantics node at the top. It reads the file and the [workspace index](intellisense.md#workspace-objects), needs no database connection and changes nothing.

![A calculation view with its XML on the left and its graph on the right. The path of the column REVENUE is highlighted from the aggregation down to the columns QUANTITY and PRICE of the table ORDER_ITEMS](../media/calculation-view-graph.png)

It works for `.calculationview` and `.hdbcalculationview` files. Attribute and analytic views have no graph.

## Open the graph

Run **SAP HANA: Open Calculation View Graph** from the title bar or the menu of the editor, or from the Explorer menu of the file.

### Read several views

One graph is enough. It follows the text editor and shows each calculation view that you open or go back to. Files of other languages and diff editors leave it as it is.

To compare two views, lock the graph with the lock in its title bar (**SAP HANA: Lock or Unlock Calculation View Graph**). It then stays on its file. The command on another view opens a second graph, which follows.

## Read the graph

- The nodes stand where the graphical modeler saved them. A file without saved places gets an automatic layout.
- A node with errors or warnings shows their number. Hover over it to read the messages.
- A dashed box is an input that the file doesn't define.
- Each shared dimension of a star join is a box beside the output node, with a dashed line to the semantics node. Hover over the line to see the join type, the cardinality and the join columns.

The graph follows your edits. While the XML has an error, it keeps the last graph, faded, and says in which line the error is.

## Move between graph and XML

| Action | Mouse | Key |
| :--- | :--- | :--- |
| Select the XML element, and stay in the graph | Click a node or a line | `Space` |
| Go to the XML element | Double-click | `Enter` |
| Go to the next node | | Arrow keys |
| Show the details | **Details** | `D` |
| Zoom | Mouse wheel | `+`, `-` |
| Fit the graph to the window | **Fit** | `0` |
| Pan | Drag | |

The node at the cursor of the text editor is marked in the graph.

## Details of a node

A panel beside the graph lists what the selected node contains. Click an entry to select its XML element.

| Selected | What is listed |
| :--- | :--- |
| A node | The join with its type, cardinality and columns, filters, columns with their expressions, and the mappings of each input |
| The semantics node | Attributes, measures, input parameters and variables |
| A data source | Its object, and the columns that the view reads |
| A shared dimension | The join, and the columns that it renames or hides |

## Follow a column

Click a column in the panel to see its lineage. The graph highlights the path, and the panel lists it step by step.

- **Comes from** shows the path down to the columns of the data sources, through renames, joins, unions and calculated columns.
- **Used by** shows the other direction: which columns are made from this one, up to the output of the view, and how many output columns that are. It also lists the filters, joins, rankings and restrictions that use the column on the way.

A column of a data source always shows **Used by**. Press `Escape` to close the lineage.

### Columns without a source

A column is marked with `!` and the reason when its path ends without a source, or at a column that the table in the workspace doesn't have. In a union, an input that doesn't map a column can be intended: it gives `NULL` there.

### What the lineage leaves out

- The columns that a shared dimension adds to the view. They are in the file of the dimension view.
- Uses in other files. **Find All References** [lists them](navigation-and-rename.md#rename-a-column).

## Themes

The graph follows the light, dark and high-contrast themes.

## Learn more

The [specification](../specs/diagnostics/calculation-view-graph.md) has the exact behavior. For errors in calculation views, see the [checks](checks.md#calculation-views).
