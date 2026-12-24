# Calculation View Graph (`calculation-view-graph.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Applies to:** `.calculationview` `[XSC]`, `.hdbcalculationview` `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/diagram/calculation-view-graph.ts` (graph), `src/diagram/calculation-view-details.ts` (details), `src/diagram/calculation-view-uses.ts` (what else names a column), `src/diagram/lineage.ts` (path of a column), `src/diagram/upward.ts` (layout), `src/diagram/drawing.ts` (geometry shared with the database diagram), `src/diagram/graph-page.ts`, `src/diagram/graph-protocol.ts`, `src/diagram/webview/graph-view.ts` (webview), `src/diagram/vscode-calculation-view-graph.ts` (commands, panels)

A read-only drawing of one calculation view next to its XML: data sources at the bottom, view nodes above what they read, the semantics node at the top, with the shared dimensions of a star join below it. A panel lists what a part contains, and shows where a column comes from and where it is used. Both read the models of `artifacts/calculationview-schema.md` §8, §9, §11, §12 and §13 and parse no XML of their own. The workspace index says which columns the objects of the data sources have (§9.4). It needs no database connection and never changes the file. The look is that of the database diagram (`database-diagram.md` §4), not of an SAP modeler.

---

## 1. Command

| Aspect | Rule |
| :--- | :--- |
| Command | `hanasql.openCalculationViewGraph`, **SAP HANA: Open Calculation View Graph**, icon `type-hierarchy` |
| Where | the editor title bar, the editor menu, the Explorer menu and the Command Palette, each for the languages `calculationview` and `hdbcalculationview` only |
| File | the argument (title bar, Explorer), else the active text editor. Another language or no editor: an information message |
| Panel | it follows the active text editor (§1.1), titled `Graph: <file name>`, with the icon of a calculation view. It opens beside the text editor, which keeps the focus. A file without a visible editor gets one first |
| Again | the command on a file that a panel shows brings that panel to the front and gives it the focus, a locked one (§1.2) first. On another file, the panel that follows shows it, and the text editor keeps the focus. Without a panel that follows, a new one opens. A panel in the group of the text editor would cover the text: it moves to the next group |

### 1.1 The panel that follows

At most one panel follows. The graph opens on request alone; from then on the panel shows the calculation view that is being read.

| Active tab | Panel |
| :--- | :--- |
| a text editor with another calculation view | shows its graph and takes its name, also when a locked panel shows that file |
| a text editor with a file of another language, another kind of editor, the graph itself, or none | keeps the last graph |
| a diff editor | keeps the last graph: two versions of a file are no single view |

The active tab decides, not the active text editor of the VS Code API: that one can be a side of a diff editor or the editor of a peek view, and it stays while the graph has the focus.

With another file the panel starts afresh: the whole graph in view, no lineage, the details of the part at the cursor or else of the semantics node, and no faded graph of the file before (§3.3). What the user chose for the panel itself stays: whether the details show, and the direction of the lineage (§10.4).

### 1.2 The lock

| Aspect | Rule |
| :--- | :--- |
| Command | `hanasql.toggleCalculationViewGraphLock`, **SAP HANA: Lock or Unlock Calculation View Graph**, icon `lock` |
| Where | the title bar of the panel, and the Command Palette while the panel is active |
| Panel | the active one; without one, the only one that is visible. Otherwise an information message |
| Locked | the panel stays with its file, titled `Graph: <file name> (locked)`. The command of §1 on another file then opens a new panel, which follows |
| Unlocked | the panel follows again, from the next calculation view that becomes active, also when the user goes back to its text editor. One that followed until then is locked to its file, so that its graph stays on the screen |

A file has one locked panel at most: when a panel is locked to a file that has one, the older one closes. The panel that follows can show the same file as a locked one.

---

## 2. Graph

`calculationViewGraph(view)` turns the model into parts and lines. Without a `<Calculation:scenario>` it is empty.

### 2.1 Parts

| Kind | From | `label` | `detail` |
| :--- | :--- | :--- | :--- |
| `source` | each data source | its `id` | the words of `DataSource@type`: `table` (`DATA_BASE_TABLE`), `calculation view` (`CALCULATION_VIEW`), `analytic view` (`ANALYTIC_VIEW`), `table function` (`TABLE_FUNCTION`), else `data source`; then ` · ` and the name of its first object when that is not the `id` |
| `rows` | a node that changes the rows of its input | its `id` | `projection`, `aggregation`, `rank`, `window function`, `anonymization`, `hierarchy` |
| `combine` | a node that brings inputs together | its `id` | `join`, `non-equi join`, `star join`, `union`, `intersect`, `minus` |
| `code` | a node whose rows come from code | its `id` | `table function`, `graph`, `script` |
| `semantics` | `<logicalModel>` | `Semantics` | `output`, then ` · ` and `dataCategory` when the root has one |
| `dimension` | each `<logicalJoin>` of `<sharedDimensions>` (`artifacts/calculationview-schema.md` §12) | the name of the dimension view without its namespace or package, `(no view)` without an `associatedObjectUri` | `shared dimension`. The tooltip has the `associatedObjectUri` as written |
| `missing` | an `id` that an input or the semantics node names and the file does not have | that `id` | `not in the file` |

- **Node types:** those of `artifacts/calculationview-schema.md` §3, and two that §3 does not list and files have: `Calculation:WindowFunctionView` (`window function`) and `Calculation:SqlScriptView` (`script`). `Calculation:AnonymizeView` is `anonymization`. Another type is a `rows` part with its own name after `Calculation:`; no type gives `node without a type`.
- **Names:** a part without an `id` is labelled `(no id)`.
- **Range:** a part has the offsets of its XML element; a `missing` part those of the first element that names it.
- **Identity:** `source:<id>`, `node:<id>`, `dimension:<associatedObjectUri>`, `missing:<id>`, `semantics`. A repeated `id`, and one view as two dimensions, gets `#2`, `#3`, … in file order. The identity stays while the text around a part changes, so an update keeps the focus and the mark of the cursor.

### 2.2 Lines

A line runs the way the data does: from what is read up to its reader, with the arrowhead at the reader.

| Case | Lines |
| :--- | :--- |
| an input with one target | one |
| an input whose `id` several parts have (`HANA-LINT-105`) | one from each, dashed and faded; the tooltip says why |
| an input whose `id` nothing has (`HANA-LINT-102`) | one from a `missing` part. All inputs with that `id` share the part |
| an input that names nothing | none: there is no other end. The finding is on the node |
| the semantics node | one from each part with its `id`. In a view without nodes that is a data source |
| a shared dimension | one to the semantics node, in a style of its own (§6.1). The file declares the join in `<logicalModel>`, not in the output node, which gives the fact data alone |
| a node that reads itself, and other cycles (`HANA-LINT-101`) | drawn like any other line |

A line has the range of its `<input>`, that of a shared dimension the range of its `<logicalJoin>`, and any other at the semantics node that of the start tag of `<logicalModel>`.

The tooltip of a line says what reads what. That of a shared dimension has the join type, the cardinality or `cardinality not set`, and the joined columns, that of the fact data first (`DEPOT_ID = CV_DEPOT.ID`).

---

## 3. Text, Findings and Damaged XML

### 3.1 Part at an offset

`partAt(graph, offset)` gives the part whose element holds the offset. It is the smallest one when they are nested: a `<logicalJoin>` in `<logicalModel>`, and the elements of damaged XML. Outside every data source, node and `<logicalModel>` there is none. A `missing` part is never the answer, as the offset belongs to its reader.

### 3.2 Findings

The graph shows the diagnostics that the analyzer published for the file: `HANA-LINT-101` – `108`, `HANA-PERF-101` – `108` and every other one with the extension's source. It runs no rule itself, so rule settings and suppressions hold.

`findingsByPart` gives each finding to the part at its start (§3.1). One outside every part, such as a finding on an attribute of the root, concerns the whole view and goes to the semantics node. Without a semantics node it is counted in the status line alone, whose tooltip has the text.

The text of a finding is `<rule>: <message>`.

### 3.3 Damaged XML

| Text | Drawn | Status line starts with |
| :--- | :--- | :--- |
| well-formed, with a data source or a node | its graph | — |
| well-formed, without one | nothing | `The file has no calculation scenario with a data source or a node` |
| with XML errors, after a graph without them | the last graph without XML errors, faded and without color | `XML error in line <n>: this is the last graph before it` |
| with XML errors from the start | what the parser recovers | `XML error in line <n>: parts of the graph may be missing`, or `… there is no graph to show` |
| the file cannot be read | the last graph, faded | `The file cannot be read` |

A faded graph still works: clicks and the cursor use the parts that the parser recovers from the current text, by their identity (§2.1). A part that the text no longer has selects nothing.

---

## 4. Layout

The graph runs from the bottom to the top: every line goes up, except in a cycle and between saved places that say otherwise. Modelers save their places in this direction too (`artifacts/calculationview-schema.md` §10).

`layoutUpward` reuses the layout and the routing of the database diagram (`database-diagram.md` §4.2, `database-diagram-file.md` §6), which run from left to right. It turns the boxes by a quarter, lays them out and turns the result back, so that all rules for spacing, routes and packing hold.

| Setting | Value |
| :--- | :--- |
| Between two layers | 64 pixels (`rankGap`) |
| Line ends on one side of a box | 18 pixels apart; the first bend 20 pixels from the box |
| Routing | `stepped` |
| Several graphs that no line joins | packed for a 16:10 screen |

### 4.1 Which layout

| File | Layout |
| :--- | :--- |
| at least one data source or node has a saved place | the saved places (§4.2). The rest is placed below its reader, a shared dimension beside the output node |
| none has one: no `<layout>`, or one that places the output alone | automatic, in layers |
| the saved places need too much room (§4.2) | automatic |

In each case, parts without a line and without a saved place stand in rows under the rest. Most are data sources that nothing reads.

### 4.2 Saved places

Saved places are made for the smaller boxes of a modeler. They are stretched along each axis by the least factor that gives the boxes of the graph room, so that the picture keeps its shape:

- **Down:** 44 pixels between two boxes that a line joins or that are above each other. Places less than 30 pixels apart are one row, and set no factor.
- **Across:** 28 pixels between the boxes of a row. What goes below a box without a place of its own counts with it, unless that makes the factor too large.
- **Limit:** a factor over 4, as for two boxes at one place, gives the automatic layout.

A shared dimension has no saved place: the shapes `StarJoinViewNodeSharedCV` belong to the join editor (`artifacts/calculationview-schema.md` §10). It goes into the row of the output node, to its right, past the boxes that stand there, so that the line of the output node stays straight. This needs a place of the output node below that of the semantics node.

Another part without a saved place, usually every data source, goes below the first part that reads it, into the free place next to it.

---

## 5. Webview

The page follows `database-diagram.md` §4.1: the same strict Content Security Policy, scripts with a nonce, no remote resource, and the layout in a worker started from the bundled script, or on the page when no worker starts. It loads `diagram.css` and `calculation-view-graph.css`, the layout bundle and `graph-view.js`.

| Message | Direction | Content |
| :--- | :--- | :--- |
| `ready` | from the webview | the page has loaded, also when a hidden panel shows again |
| `graph` | to the webview | `file`, `graph`, `details` (§9), `findings` by part, `stale` (§3.3), `note`. `file` is a number that changes when the panel shows another file, and not when its file is renamed. The page keeps it with its view, so that one that was hidden also starts afresh (§1.1) |
| `current` | to the webview | the `id` of the part at the cursor, or none (§7.2) |
| `open` | from the webview | the `id` of a part, a line or an entry of the details, and `preview`: whether the graph keeps the focus (§7.1) |

---

## 6. Drawing

### 6.1 Boxes and lines

- A box has a stripe in the color of its kind, the label and the detail. It is 120 – 320 pixels wide; a longer text ends with `…`, and the tooltip has all of it.
- A `missing` part has a dashed border and its label in the error color.
- The line of a shared dimension is dashed, in the color of its box, with an arrowhead of that color.
- All colors are theme colors of VS Code. High-contrast themes get the borders and widths of `database-diagram.md` §4.7. Every kind is also named in words, so the color is never the only sign.

### 6.2 Findings

A box with findings has a mark at its top right: a sign for the most severe one and the number of findings, in the color of that severity.

| Severity | Sign |
| :--- | :---: |
| error | `×` |
| warning | `!` |
| information | `i` |
| hint | `?` |

The tooltip of the box lists the findings, each with its sign, after the lines about the part.

### 6.3 View

The toolbar has **Fit**, **Zoom in**, **Zoom out** and **Details** (§9.1). The mouse wheel zooms at the pointer, and dragging pans. The graph stays fitted to the panel, also after an update or a change of the panel's size, until the user zooms or pans; **Fit** starts that again.

### 6.4 Status line

`<note> · <n> nodes, <m> data sources · <e> errors, <w> warnings, <i> notes, <h> hints`, without the parts that do not apply. The semantics node, shared dimensions and `missing` parts are not counted as nodes.

---

## 7. Interaction

### 7.1 From the graph to the text

| Action | Effect |
| :--- | :--- |
| click on a box or a line | selects its XML element in the text editor and shows its start. The graph keeps the focus |
| double-click | the same, and the text editor takes the focus |

The cursor is at the start of the selection. The file shows in the editor that has it, else in the group next to the graph. A click that ends a pan selects nothing.

### 7.2 From the text to the graph

The part at the cursor (§3.1) is marked, and its box has `aria-current`. When it is outside the panel, the view pans just far enough to show it. The mark follows the cursor of any editor of the file; it goes when the cursor is in no part.

### 7.3 Keyboard

| Key | Effect |
| :--- | :--- |
| `Tab`, `Shift`+`Tab` | next and previous box |
| arrow keys | the nearest box in that direction. Without a focused box: the one at the cursor of the text, else the semantics node |
| `Space` | as a click |
| `Enter` | as a double-click |
| `+`, `-`, `0` | zoom in, zoom out, fit |

A focused box comes into view. Its accessible name has the label, the detail, what it reads, the shared dimensions that it joins, and its findings.

---

## 8. Updates

- A change of the text or of the file's diagnostics draws the graph again 300 milliseconds after the last one. The analyzer waits 200, so its findings arrive with the graph.
- A file that no editor has open is also read again when it changes on the disk.
- The graph is also drawn again when the workspace index announces the name of a data source (`workspace-index.md` §4.4), so that the marks of §9.4 follow the table.
- Another file in the panel that follows (§1.1) is drawn at once.
- A hidden panel waits until it is shown. One that follows takes the name of each calculation view that becomes active, and draws the last of them when it is shown.
- When VS Code renames or moves the file, or a folder around it, the panel goes on with the new file and takes its name, whether it is locked or follows. It keeps its view, its details and its lineage. When the new name is that of a file with a locked panel, that panel stays, and a locked one of the renamed file closes.

---

## 9. Details Panel

The panel beside the graph lists what one part contains. `calculationViewDetails(text, view, graph, certain)` builds the lists of all parts from the models of `artifacts/calculationview-schema.md` §8, §9 and §11, and `certain`, the columns of the data sources in the workspace index, and the message `graph` carries them, so the panel needs no answer from the extension.

### 9.1 Which part

The panel shows one part at a time:

- the semantics node when the graph opens or the panel goes to another file (§1.1), or the first part without one;
- then the part that the user clicks, or shows with `Space` or `Enter`;
- and the part at the cursor of the text editor, when it changes (§7.2). A cursor outside every part changes nothing.

An update keeps the part by its identity (§2.1). When it is gone, the panel starts again with the semantics node.

**Details** in the toolbar hides the panel and shows it again. In a narrow panel, below 640 pixels, the details are under the graph.

### 9.2 Sections

A section without entries is left out.

| Part | Sections, in this order |
| :--- | :--- |
| data source | **Object**: its objects. **Columns that the view reads**: each column that a mapping, a column of the same name, or another use (§10.3) names, with its readers |
| node | **Join**, **Rank** or **Window**, **Filter**, **Columns**, and one **Input** per input |
| semantics node | **Filter**, **Attributes**, **Measures**, **Input parameters**, **Variables** |
| shared dimension | **Object**: the dimension view. **Join**. **Columns** |
| `missing` part | **Named by**: the parts that name its `id` |

| Section | Entries |
| :--- | :--- |
| **Join** | the type in words (`left outer`), the cardinality (`n..1`), or `not set` for a `Calculation:JoinView` without one; the language column, _Optimize Join Columns_ and _Dynamic Join_ when they are written; each join column with the columns that it joins (`ORDERS.ID = ITEMS.ORDER_ID`); the condition of a non-equi join |
| **Rank**, **Window** | the partition and order columns, the order with `descending` where it applies; the threshold |
| **Filter** | the expression; the filter of a column, with the column |
| **Columns**, **Attributes**, **Measures** | each column of `artifacts/calculationview-schema.md` §9.1: its type when the file states one, its aggregation, `calculated`, `restricted` with the base column, `counter` with the counted columns, `hidden`, and its expression. In the semantics node also the column that it reads, when that has another name |
| **Join** of a shared dimension | the type, the cardinality or `not set`, and each join column of the fact data with that of the dimension |
| **Columns** of a shared dimension | those that the file names: `CITY → DEPOT_CITY`, or `hidden`. A note says that the others, or all, keep their name: the file does not list them |
| **Input** | each mapping, `source → target`, a constant as `'value' → target` or `null → target`. A note says how many columns have no mapping and take the column of the same name |
| **Input parameters**, **Variables** | the type; for a parameter `mandatory`, its default, what it is derived from, `multiple values`; for a variable the attributes that it filters; `session variable` `[CLOUD]` |

### 9.3 Entries and the text

Every entry has the range of the XML element, or of the attribute, that states it. A click selects it in the text editor as a click on a box does (§7.1), and a double-click goes there. A column of a data source has no element of its own: its range is that of the first element that names it.

An entry has an identity made of its part, its section and its name, so it is found again in a faded graph (§3.3).

### 9.4 Columns that end in nothing

A column is marked with `!` when one of its paths ends without a source: the reasons of `artifacts/calculationview-schema.md` §9.5 except `code`, or a column that the object of its data source does not have. The text under it says where and why:

| Reason | Text |
| :--- | :--- |
| `unmapped` | `the input <id> does not map it`, `no mapping`, `no base column`, `no expression` |
| `missing-input` | `nothing in the file has the id "<id>"`, `its input has no id` |
| `missing-column` | `<part> has no column "<name>"`; `the view has no column "<name>"` for an expression of the semantics node, which also names the columns of the output node |
| `ambiguous` | `"<name>" is used more than once` |
| `cycle` | `its path comes back to itself` |
| no column of the object | `Table "<object>" has no column "<name>"`, also `View` and `Table function` |

When the path ends in another column, the text starts with that column: `<part>.<column>: `.

The last reason is that of `HANA-LINT-108`, by the same lookup, and as silent when the object or its columns are not certain (`artifacts/calculationview-schema.md` §5.1). The column of the data source has the mark, the column that reads it, and every column above. It does not depend on the settings of the rule. A faded graph (§3.3) keeps the marks that it had.

- The mark is no finding: it adds none, and does not change the counts of §6.2 and §6.4. A missing input and a cycle of nodes are also findings (`HANA-LINT-102`), a `columnObjectName` that names nothing is `HANA-LINT-105`, a column that the object does not have is `HANA-LINT-108`. The other reasons have no rule.
- An input of a union that does not map a column gives null values, which can be intended. The mark only says that no source is behind it.
- `code` is no mistake: the script or table function makes the column. The lineage says so (§10.2).

---

## 10. Column Lineage

Selecting a column in the panel shows its path, besides selecting its XML element: down to the columns of the data sources that it comes from, or up to the columns that are made from it. One direction shows at a time (§10.4).

### 10.1 Path down

`traceColumn(columns, id, 'down')` follows what each column reads (`artifacts/calculationview-schema.md` §9.2):

| Case | Path |
| :--- | :--- |
| mapping, rename | to the column of the input, along the line of that input |
| calculated column, window function, rank column, counter | first to the columns of its own node that its expression names, then on from them |
| restricted column | to its base column. The columns of the restriction are not on the path |
| join, star join | to each input that maps the column: a join column has several paths. The columns of shared dimensions are not in the model, and their lines are on no path |
| union, intersect, minus | to each input that maps it. A constant ends the path in that input |
| the same column by two ways | once |

The path also takes the line of an input where it ends without a source: down to a script, a `missing` part, or a node that does not have the column. An input that does not map the column is not on it.

### 10.2 Path up

`traceColumn(columns, id, 'up')` follows the same reads the other way round: from a column to each column that reads it, up to the semantics node. The message `graph` has every column with what it reads, so the page needs nothing more.

- It is the exact reverse of §10.1: a column is on the path up of another one when that one is on its path down, over the same lines.
- A column that is used twice, as by two inputs or in two expressions, has a path for each use. The columns in which they meet are on it once.
- An output column can have a path up too: to the calculated measures, restricted measures and counters of the semantics node that read it.
- A read that does not say which column it means (`ambiguous`, §9.4) is on no path up.
- The path up also takes the line along which another use (§10.3) reads the column from another part.

### 10.3 Other uses

What decides on rows or on the display of a column is no read of a column (`artifacts/calculationview-schema.md` §9.6). These uses make no output column, but a change of the column affects them. `columnUsesOf` takes them from the names of `artifacts/calculationview-schema.md` §13 that no read of §9.2 states, and from the filters of single columns:

| The column is named by | Entry |
| :--- | :--- |
| a filter of a node or of the view; the filter of the column itself | `Filter`, with the expression or the condition |
| a join column; the language column of a text join | `Join column`, `Language column` |
| the condition of a non-equi join | `Join condition`, with the expression |
| the join with a shared dimension | `Join with <dimension>` |
| the partition or the order of a rank node, also when a rank column reads them | `Rank partition`, `Rank order` |
| a restriction, a masking expression | `Restriction of <column>`, `Masking of <column>`, with the expression |
| a mapping whose target the node does not list, as for the parameter of a table function | `Mapping to <target>` |
| the filter mapping, the pruning and the anonymization of a node | `Filter mapping`, `Column pruning`, `Anonymization` |
| the label column, the unit or currency, the exception aggregation of a column | `Label of <column>`, `Unit or currency of <column>`, `Exception aggregation of <column>` |
| a hierarchy; a local dimension; a cube; the sort order of the view | `Hierarchy <id>`, `Dimension <id>`, `Cube`, `Sort order` |
| a variable that filters the column, or that lists its values | `Variable <id>` |
| anything else | `Named in <element>` |

- A use in another part than that of the column has `in <part>` after it, and the lines from the part of the column to it: a join condition, and a filter over a column of the input that the node does not list. The join with a shared dimension has the line of that dimension.
- The path does not go on from a use. A restricted column is made from its base column alone, so the columns of its restriction show the restriction as a use, and not the restricted column in the path.
- The uses of every column on the path up show, not only those of the selected one.
- A name that several parts or columns can have is no use of any of them.

### 10.4 What shows

- **In the graph:** the lines of the path are thicker and in a color of their own, everything beside it is faded. The boxes on the path show the names of the columns in place of their detail; their accessible name has them too.
- **In the panel:** **Lineage of `<column>`**, below the details of the part, says how many columns of how many data sources the column comes from, without those that their object does not have (§9.4). Then come the parts of the path from the top down, each with its columns and their expressions, and with the ends that are no source: constants (`'<value>' for the input <id>`), `made by the code of <part>`, and the reasons of §9.4 with their mark. An entry selects its XML element. The details follow, as the cursor is in another part then; the lineage stays.
- **In the panel, for the path up:** **Uses of `<column>`**, with the parts from that of the column up to the semantics node, each with its columns, their expressions, and under each column its other uses (§10.3), which are entries as well.

The line under the title of the path up counts the output columns of the view that are made from the column, and the other uses on the path:

| Column | Text |
| :--- | :--- |
| of a data source or a node | `3 of 9 output columns are made from it`, or `No output column is made from it` |
| of the semantics node | `2 other output columns are made from it`, or `No other output column is made from it` |
| with other uses on the path | the same, then ` · 1 other use` |

So a column that only a filter reads does not look unused. The columns that shared dimensions add are not counted (§12).

**Comes from** and **Used by**, two buttons above the path, switch the direction. The selected one stays for the next column, and in a panel that shows again; the first is **Comes from**. A column of a data source has the path up alone, without the buttons, and does not change the direction for the next column. One direction at a time keeps the graph readable: both together would highlight most of a small view.

The lineage stays until the user closes it (`Escape`, or the button next to its title) or selects another column. An update keeps it while the column has its identity. A join column, a mapping, a parameter and the other entries select their element and show no lineage.

### 10.5 Keyboard

| Key | Effect |
| :--- | :--- |
| `D`, on a box | shows the details of the box and moves the focus there |
| up, down, `Home`, `End`, in the panel | the previous, next, first and last entry, also from the details to the lineage |
| `Space`, `Enter`, on an entry | as a click, as a double-click |
| `Escape` | closes the lineage; without one, in the panel, goes back to the box |

The entries are one stop of the `Tab` key. The buttons of the lineage are stops of their own.

---

## 11. Module Boundaries

| Module | Imports | Exports |
| :--- | :--- | :--- |
| `calculation-view-graph.ts` | the model of `artifacts/calculationview-schema.md` §8 and §12, types (pure) | `calculationViewGraph`, `partAt`, `findingsByPart`, `uniqueIds`, `joinTypeWords`, `cardinalityWords` |
| `calculation-view-details.ts` | the models of `artifacts/calculationview-schema.md` §8, §9, §11, the lookup of its §5.1, `calculation-view-graph.ts` (pure) | `calculationViewDetails` |
| `calculation-view-uses.ts` | the models of `artifacts/calculationview-schema.md` §8, §9, §11, §13 (pure) | `columnUsesOf` |
| `lineage.ts` | types only (pure) | `traceColumn`; the webview gets it from the layout bundle |
| `upward.ts` | types of `layout.ts` (pure) | `stretchPlaces`, `layoutUpward`; `computeLayout` calls it for `direction: 'BT'` |
| `drawing.ts` | types of `layout.ts` (pure) | `corners`, `legsPath`, `fittedView`, `zoomedView`, `nearestBox`; both webview scripts get them from the layout bundle |
| `graph-page.ts` | `page.ts` (pure) | `graphPage`, `GRAPH_VIEW_PATH`, `GRAPH_ICON` |
| `graph-protocol.ts` | types only | `ToGraphView`, `FromGraphView` |
| `webview/graph-view.ts` | types only; runs in the webview | — |
| `vscode-calculation-view-graph.ts` | `vscode` | `registerCalculationViewGraph`, the command IDs; `graphMessage` and `onGraphMessage` for the host tests |

---

## 12. Out of Scope

- Readers outside the file, such as SQL, other calculation views and OData services: Find All References has them (`sql-intellisense.md` §8.10).
- The columns that filters, join conditions and restrictions read, on the path down.
- The entry of the panel at the cursor of the text editor: the cursor marks its part alone.
- Changing the view, or its saved places, in the graph.
- The columns that a shared dimension adds to the view, as a list and in a lineage: they are in the file of the dimension view. The workspace index has them (`workspace-index.md` §2.11).
- The graphs of other views that a data source names.
- Attribute views and analytic views `[XSC]`.
- Export.

---

## 13. Tests

- `test/calculation-view-graph.test.ts`, without VS Code, on the files of `test/fixtures/calculation-view-graph/` and small texts: every node type, names, identities; shared dimensions: one and several, one without a view, a repository path, one view used twice, with and without saved places, and their findings; missing, repeated, nameless and circular inputs; `partAt` and `findingsByPart`; the layout with and without saved places: shared dimensions in the row of the output node, no box over another, no line through a box, every line up, the shape of the saved places kept, the automatic layout when they cannot be; the page with its policy and files.
- `test/calculation-view-details.test.ts`, without VS Code: the sections of every part, the entries with their ranges, the marks of §9.4, also those of columns that a table does not have, and `traceColumn` for each case of §10.1 and §10.2, also that each direction is the reverse of the other; each use of §10.3; every column of a view cut at every offset has an entry.
- `test/graph-view.test.ts` runs the compiled webview script on a stand-in for its page: what it draws, the marks of findings, clicks, drags, keys, the cursor, a faded graph, the view across updates, another file in the same page, also after it was hidden, the details panel, and the lineage in both directions.
- `test/host/calculation-view-graph.test.ts`, in a VS Code extension host: the command, the selection both ways, also from an entry of the details, an edit, damaged XML and its repair, findings, a column that leaves its table and comes back, and renames of the file and of its folder. The panel that follows: two views, a file of another language, a diff editor, the focus in the graph, a hidden panel, locking and unlocking, the command with and without a locked panel, and renames of the shown file with a locked panel and one that follows.
