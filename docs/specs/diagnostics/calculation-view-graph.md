# Calculation View Graph (`calculation-view-graph.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Applies to:** `.calculationview` `[XSC]`, `.hdbcalculationview` `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/diagram/calculation-view-graph.ts` (graph), `src/diagram/upward.ts` (layout), `src/diagram/drawing.ts` (geometry shared with the database diagram), `src/diagram/graph-page.ts`, `src/diagram/graph-protocol.ts`, `src/diagram/webview/graph-view.ts` (webview), `src/diagram/vscode-calculation-view-graph.ts` (command, panel)

A read-only drawing of one calculation view next to its XML: data sources at the bottom, view nodes above what they read, the semantics node at the top. It reads the node and edge model of `artifacts/calculationview-schema.md` §8 and parses no XML of its own. It needs no database connection and never changes the file. The look is that of the database diagram (`database-diagram.md` §4), not of an SAP modeler.

---

## 1. Command

| Aspect | Rule |
| :--- | :--- |
| Command | `hanasql.openCalculationViewGraph`, **SAP HANA: Open Calculation View Graph**, icon `type-hierarchy` |
| Where | the editor title bar, the editor menu, the Explorer menu and the Command Palette, each for the languages `calculationview` and `hdbcalculationview` only |
| File | the argument (title bar, Explorer), else the active text editor. Another language or no editor: an information message |
| Panel | one per file, titled `Graph: <file name>`, with the icon of a calculation view. It opens beside the text editor, which keeps the focus. A file without a visible editor gets one first. The command on a file whose panel is open shows that panel and gives it the focus |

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
| `missing` | an `id` that an input or the semantics node names and the file does not have | that `id` | `not in the file` |

- **Node types:** those of `artifacts/calculationview-schema.md` §3, and two that §3 does not list and files have: `Calculation:WindowFunctionView` (`window function`) and `Calculation:SqlScriptView` (`script`). Another type is a `rows` part with its own name after `Calculation:`; no type gives `node without a type`.
- **Names:** a part without an `id` is labelled `(no id)`.
- **Range:** a part has the offsets of its XML element; a `missing` part those of the first element that names it.
- **Identity:** `source:<id>`, `node:<id>`, `missing:<id>`, `semantics`. A repeated `id` gets `#2`, `#3`, … in file order. The identity stays while the text around a part changes, so an update keeps the focus and the mark of the cursor.

### 2.2 Lines

A line runs the way the data does: from what is read up to its reader, with the arrowhead at the reader.

| Case | Lines |
| :--- | :--- |
| an input with one target | one |
| an input whose `id` several parts have (`HANA-LINT-105`) | one from each, dashed and faded; the tooltip says why |
| an input whose `id` nothing has (`HANA-LINT-102`) | one from a `missing` part. All inputs with that `id` share the part |
| an input that names nothing | none: there is no other end. The finding is on the node |
| the semantics node | one from each part with its `id`. In a view without nodes that is a data source |
| a node that reads itself, and other cycles (`HANA-LINT-101`) | drawn like any other line |

A line has the range of its `<input>`, and one at the semantics node that of the start tag of `<logicalModel>`.

---

## 3. Text, Findings and Damaged XML

### 3.1 Part at an offset

`partAt(graph, offset)` gives the part whose element holds the offset. When damaged XML nests elements, it is the smallest one. Outside every data source, node and `<logicalModel>` there is none. A `missing` part is never the answer, as the offset belongs to its reader.

### 3.2 Findings

The graph shows the diagnostics that the analyzer published for the file: `HANA-LINT-101` – `107`, `HANA-PERF-101` – `108` and every other one with the extension's source. It runs no rule itself, so rule settings and suppressions hold.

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
| at least one data source or node has a saved place | the saved places (§4.2). The rest is placed below its reader |
| none has one: no `<layout>`, or one that places the output alone | automatic, in layers |
| the saved places need too much room (§4.2) | automatic |

In each case, parts without a line and without a saved place stand in rows under the rest. Most are data sources that nothing reads.

### 4.2 Saved places

Saved places are made for the smaller boxes of a modeler. They are stretched along each axis by the least factor that gives the boxes of the graph room, so that the picture keeps its shape:

- **Down:** 44 pixels between two boxes that a line joins or that are above each other. Places less than 30 pixels apart are one row, and set no factor.
- **Across:** 28 pixels between the boxes of a row. What goes below a box without a place of its own counts with it, unless that makes the factor too large.
- **Limit:** a factor over 4, as for two boxes at one place, gives the automatic layout.

A part without a saved place, usually every data source, goes below the first part that reads it, into the free place next to it.

---

## 5. Webview

The page follows `database-diagram.md` §4.1: the same strict Content Security Policy, scripts with a nonce, no remote resource, and the layout in a worker started from the bundled script, or on the page when no worker starts. It loads `diagram.css` and `calculation-view-graph.css`, the layout bundle and `graph-view.js`.

| Message | Direction | Content |
| :--- | :--- | :--- |
| `ready` | from the webview | the page has loaded, also when a hidden panel shows again |
| `graph` | to the webview | `graph`, `findings` by part, `stale` (§3.3), `note` |
| `current` | to the webview | the `id` of the part at the cursor, or none (§7.2) |
| `open` | from the webview | the `id` of a part or a line, and `preview`: whether the graph keeps the focus (§7.1) |

---

## 6. Drawing

### 6.1 Boxes and lines

- A box has a stripe in the color of its kind, the label and the detail. It is 120 – 320 pixels wide; a longer text ends with `…`, and the tooltip has all of it.
- A `missing` part has a dashed border and its label in the error color.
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

The toolbar has **Fit**, **Zoom in** and **Zoom out**. The mouse wheel zooms at the pointer, and dragging pans. The graph stays fitted to the panel, also after an update or a change of the panel's size, until the user zooms or pans; **Fit** starts that again.

### 6.4 Status line

`<note> · <n> nodes, <m> data sources · <d> shared dimensions not shown · <e> errors, <w> warnings, <i> notes, <h> hints`, without the parts that do not apply. The semantics node and `missing` parts are not counted as nodes.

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

A focused box comes into view. Its accessible name has the label, the detail, what it reads and its findings.

---

## 8. Updates

- A change of the text or of the file's diagnostics draws the graph again 300 milliseconds after the last one. The analyzer waits 200, so its findings arrive with the graph.
- A file that no editor has open is also read again when it changes on the disk.
- A hidden panel waits until it is shown.
- When VS Code renames or moves the file, or a folder around it, the panel goes on with the new file and takes its name. When the new name is that of a file whose graph is open, that graph stays and this one closes.

---

## 9. Module Boundaries

| Module | Imports | Exports |
| :--- | :--- | :--- |
| `calculation-view-graph.ts` | the model of `artifacts/calculationview-schema.md` §8, types (pure) | `calculationViewGraph`, `partAt`, `findingsByPart` |
| `upward.ts` | types of `layout.ts` (pure) | `stretchPlaces`, `layoutUpward`; `computeLayout` calls it for `direction: 'BT'` |
| `drawing.ts` | types of `layout.ts` (pure) | `corners`, `legsPath`, `fittedView`, `zoomedView`, `nearestBox`; both webview scripts get them from the layout bundle |
| `graph-page.ts` | `page.ts` (pure) | `graphPage`, `GRAPH_VIEW_PATH`, `GRAPH_ICON` |
| `graph-protocol.ts` | types only | `ToGraphView`, `FromGraphView` |
| `webview/graph-view.ts` | types only; runs in the webview | — |
| `vscode-calculation-view-graph.ts` | `vscode` | `registerCalculationViewGraph`, the command ID; `graphMessage` and `onGraphMessage` for the host tests |

---

## 10. Out of Scope

- Columns, mappings, join conditions, and the lineage of a column.
- Changing the view, or its saved places, in the graph.
- The shared dimensions of a star join in `<logicalModel>`: they are no edges of the model (`artifacts/calculationview-schema.md` §8.2). The status line says how many the graph leaves out (§6.4).
- The graphs of other views that a data source names.
- Attribute views and analytic views `[XSC]`.
- Export.

---

## 11. Tests

- `test/calculation-view-graph.test.ts`, without VS Code, on the files of `test/fixtures/calculation-view-graph/` and small texts: every node type, names, identities; missing, repeated, nameless and circular inputs; `partAt` and `findingsByPart`; the layout with and without saved places: no box over another, no line through a box, every line up, the shape of the saved places kept, the automatic layout when they cannot be; the page with its policy and files.
- `test/graph-view.test.ts` runs the compiled webview script on a stand-in for its page: what it draws, the marks of findings, clicks, drags, keys, the cursor, a faded graph, and the view across updates.
- `test/host/calculation-view-graph.test.ts`, in a VS Code extension host: the command, the selection both ways, an edit, damaged XML and its repair, findings, and renames of the file and of its folder.
