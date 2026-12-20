# Database Diagram (`database-diagram.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Applies to:** the tables, views, table types, CDS entities and calculation views of the workspace schema index (`workspace-index.md` §1), and the relations between them (`workspace-index.md` §1.3, §2.8, §3.4)
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/diagram/database-diagram.ts` (graph, selection, Mermaid text), `src/diagram/layout.ts` (layout), `scripts/build-diagram-layout.js` (the layout bundle), `src/diagram/page.ts` (the page), `src/diagram/protocol.ts` (messages), `src/diagram/webview/diagram-view.ts` (webview), `resources/diagram/diagram.css` (styles), `src/diagram/vscode-diagram.ts` (commands, panel, exports)

A read-only entity-relationship diagram of the workspace, drawn from the offline workspace schema index: it needs no database connection. The graph, the selection and the Mermaid text import no `vscode` API, so a command-line tool can export the same diagram.

---

## 1. Commands

| Command | Title | Argument | Effect |
| :--- | :--- | :--- | :--- |
| `hanasql.openDatabaseDiagram` | `SAP HANA: Open Database Diagram` | folder `Uri`, optional | Shows the objects of every workspace folder (§3.1). From the Explorer context menu of a folder (`explorerResourceIsFolder`), the folder filter (§3.2) is that folder. |
| `hanasql.showInDatabaseDiagram` | `SAP HANA: Show in Database Diagram` | file `Uri`, optional | Shows an object of a file and its direct neighbours (§3.1). Without a `Uri`, the file of the active editor. Editor context menu, Explorer context menu of a file, and the Command Palette, for the languages of the table below. |

| Languages of Show in Database Diagram |
| :--- |
| `hanasql`, `hdbtable`, `hdbmigrationtable`, `hdbdropcreatetable`, `hdbvirtualtable`, `hdbview`, `hdbprojectionview`, `calculationview`, `hdbcalculationview`, `hdbtabletype`, `hdbstructure`, `hdbcds`, `hdbdd` |

- **The object of Show in Database Diagram:** of the nodes whose file is the file (§2.1), the one whose definition (`start` – `end`) holds the cursor of the active editor, the innermost when several do. When the file is not the active editor's, all its nodes. When the cursor is in none of several, a Quick Pick lists them; cancelling it shows nothing. A file with no node gives the message `The file defines no table, view or table type of the workspace schema index.`
- **Index state:** the open documents are indexed as they are now (`workspace-index.md` §4.2 without the pause), and the commands wait for a running build to end (`whenBuilt`). Until then the panel shows `Reading the workspace…`.
- **Index off:** when `hanasql.sql.workspaceIndex` is `false`, both commands give the message `The database diagram reads the workspace schema index, which is turned off (hanasql.sql.workspaceIndex).` and open nothing.
- **One panel:** a window has one diagram panel. A command reveals it and replaces what it shows; the name and folder filters start empty (the folder of the Explorer command excepted), and the kind and relation filters stay. Open Database Diagram opens it in the active editor group, Show in Database Diagram beside it. The panel title is `Database Diagram`, followed by `: <folder>` or `: <object>` (`: <object> and <n> more` for several objects).
- **Return value:** each command returns the diagram it shows (§3), or `undefined`.

---

## 2. Graph

`schemaGraph(index, { displayPath })` turns the index into nodes and edges. `displayPath(object)` gives the path a node shows; VS Code passes the path relative to the workspace folder, prefixed with the folder's name when the workspace has several folders.

### 2.1 Nodes

Every object of the index of kind `table`, `view` or `tableType`, in file order, is a node. A script object that an artifact of the same name hides (`workspace-index.md` §3.2 *Scripts*) is not. A table function is a node only when a view reads it (§2.4); an unresolved end of a relation is an external node (§2.3).

| Node `kind` | Object | `detail` |
| :--- | :--- | :--- |
| `table` | `table` of `hdbcds`, `hdbdd` | `CDS entity` |
| | `table` of `hdbvirtualtable` | `virtual table` |
| | `table` of a `.sql` script | `table of a script` |
| | any other `table` | `table` |
| `view` | `view` of `hdbcds`, `hdbdd` | `CDS view` |
| | `view` of `calculationview`, `hdbcalculationview` | `calculation view` |
| | `view` of `hdbprojectionview` | `projection view` |
| | `view` of a `.sql` script | `view of a script` |
| | any other `view` | `view` |
| `tableType` | `tableType` of `hdbcds`, `hdbdd` | `CDS structured type` |
| | any other `tableType` | `table type` |
| `function` | a table function that a view reads | `table function` |
| `external` | §2.3 | §2.3 |

| Field | Value |
| :--- | :--- |
| `id` | `<file URI>#<full name>`, with `#<n>` from the second node of the same key on. It stays while the object keeps its file and name. |
| `label` | The name after the namespace (`name` of the index object; `<context>.<entity>` for CDS). |
| `fullName` | The name with its namespace, as `fullNameOf` with the namespace the index gives (`workspace-index.md` §3.2 *Package of a file*): `shop::Orders`, `sales.data::Product` for a Classic table named by its file. |
| `schema`, `namespace` | When the object has them. |
| `location` | `displayPath(object)`. |
| `uncertain` | The object is not certain (`workspace-index.md` §2.10). |
| `title` | Tooltip lines: the full name with the schema, `detail`, `location`; `The columns are not known.` or `The list misses columns of the object.` when §2.2 says so; `A statement of the script may drop or change the object.` when `uncertain`. |

### 2.2 Columns

The columns are those the index gives (`workspace-index.md` §3.6 – §3.8), in their order; for a table function, those of its returned table type (`columnOwner`).

| Field | Value |
| :--- | :--- |
| `name` | The normalized column name. |
| `type` | The type as written, else the SQL type, else `''`. |
| `key` | `key` of the column, or the column is in `primaryKeyOf`. |
| `notNull` | `notNull` of the column. |
| `foreignKey` | The column is a source column of a `foreign-key` or a `managed-association` that the object declares, as `relations()` resolves them (`workspace-index.md` §3.4). |
| `nameStart`, `nameEnd` | Those of the index column; absent for the columns that a table function takes from the table type it returns. |

`columnsComplete` is `false` when the object has no column list or `hasAllColumns` is `false` (`workspace-index.md` §3.5).

### 2.3 External objects `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

An end of a relation that the index does not resolve to a table, view or table function (`workspace-index.md` §3.4) is an external node, one per name.

| End | `id` | `label`, `fullName` | `detail` | `title` note |
| :--- | :--- | :--- | :--- | :--- |
| A synonym that stays unresolved (`workspace-index.md` §3.3) | `external:<synonym file>#<full name>` | the synonym's names | `synonym` | `Its target <database.schema.object> is not in the workspace.` |
| A name that a system view of the platforms has (`workspace-index.md` §3.8 *System views*) | `external:<schema>.<name>` | the name; with the schema | `system view` | `A view of the database catalog.` |
| A name with the schema `_SYS_BIC` `[XSC]` | as above | as above | `repository view` | `No calculation view of the workspace has this name.` |
| Any other name: another container, the table of an `.hdbconstraint` that no file defines | as above | as above | `not in the workspace` | `The workspace defines no table or view <written>.` |

An external node has no columns. A synonym's node opens the synonym (§4.6); the others open nothing.

### 2.4 Edges

Every relation of `relations()` (`workspace-index.md` §3.4) is an edge, in file order, from the node of its source to the node of its target, after synonyms. A synonym passed on the way is no node: the tooltip names it.

| Field | Value |
| :--- | :--- |
| `kind` | The relation's `kind`. |
| `name`, `cardinality`, `composition` | The relation's. |
| `sourceColumns`, `targetColumns` | Those of the resolved relation. |
| `label` | Associations with a name: `<name>`, followed by a space and the cardinality when it is declared (`items [0..*]`). Other kinds: none. |
| `uncertain` | The resolved relation is `uncertain`. |
| `file`, `start`, `end` | The declaration: the file of the source object (of the `.hdbconstraint` for its relations) and the relation's offsets. |

**Cardinality text:** `[<sourceMax>, <targetMin>..<targetMax>]`, each part only when declared (`[0..1]`, `[*, 1]`, `[1]`).

**Tooltip** (`title`), one fact per line, `<columns>` being the known columns in parentheses after a space (`shop::Orders (CUSTOMER_ID)`):

| `kind` | Lines |
| :--- | :--- |
| `foreign-key` | `Foreign key [<name>]`; `<source><columns> → <target><columns>`; `ON DELETE <action>`, `ON UPDATE <action>` when written |
| `managed-association` | `Managed association <name> [<cardinality>]` (`Composition` for a composition); `<source><columns> → <target><columns>`; `Its columns are part of the key.` for a `key` association |
| `unmanaged-association` | `Unmanaged association <name> [<cardinality>]` (`Composition` for a composition); `<source> → <target> ON <condition>`; `The condition selects rows by more than equal columns.` when `pairsComplete` is `false` |
| `view-source` | `<view> reads <source>` |
| any, through synonyms | `Through the synonym[s] <names>` |
| any, `uncertain` | `Several objects of the name have different columns; the line leads to the first.` |

`<source>` and `<target>` are the nodes' `fullName`.

---

## 3. Selection

`selectDiagram(graph, scope, limit)` gives the nodes and edges a diagram shows.

### 3.1 Scope

| Scope | Objects |
| :--- | :--- |
| Workspace (Open Database Diagram) | Every node that is not external and passes the filters of §3.2. |
| Focus (Show in Database Diagram, `focus`) | The focus nodes and their neighbours (§3.3), whatever the folder and name filters say. A focus node has `focus`. |

### 3.2 Filters

| Filter | Default | Rule |
| :--- | :--- | :--- |
| Folder | `''` | A node whose `location` is the folder or below it (`db/src` takes `db/src/Orders.hdbtable`, not `db/srcx/...`). `''` takes every node. The toolbar offers every folder of the shown paths (`diagramFolders`). Workspace scope only. |
| Name | `''` | A node whose `fullName` contains the text, in any letter case. Workspace scope only. |
| Object kinds | all of `table`, `view`, `tableType`, `function`, `external` | A node of an unchecked kind is not shown, also as a neighbour, and its edges are not either. |
| Relation kinds | all of `foreign-key`, `managed-association`, `unmanaged-association`, `view-source` | An edge of an unchecked kind is not shown, and does not make its ends neighbours. |

Changing a filter keeps the expansions (§3.3).

### 3.3 Neighbours and expansion

Two nodes are neighbours when a shown edge (§3.2) joins them, in either direction.

- **Expanding** a node adds its neighbours to the diagram. The expanded nodes are kept in the order the user expanded them; a node that an expansion brought in can be expanded in turn. An expanded node that the filters no longer show adds nothing.
- In workspace scope, a node shown only because of an expansion has `context`: it is outside the filters.
- **External neighbours:** the external nodes next to a shown node are always shown with it; they are never counted as hidden.
- `hidden` of a node is the number of its neighbours that the diagram does not show. A node with `hidden > 0` can be expanded.
- **Reset Expansion** empties the list.

### 3.4 Limit

When more nodes than `limit` (`hanasql.diagram.maxNodes`, default `300`) would be shown, external nodes not counted, the diagram shows none and gives `tooMany: { count, limit }`. The panel then shows `<count> objects match, more than the <limit> that a diagram shows (hanasql.diagram.maxNodes). Narrow the diagram with a folder, a name or the object kinds.`

The edges shown are those whose two ends are shown. Nodes keep the order of the graph.

The status line under the toolbar reads `<n> object[s], <m> relation[s]`; for an empty diagram `No object matches the filter.` when a name or folder filter is set, else `No table, view or table type to show.`

---

## 4. View

### 4.1 Webview

- **Page:** Content Security Policy `default-src 'none'`; styles, fonts and images from the extension only; scripts only with the page's nonce; `connect-src` the extension's resources (to read the layout bundle for the worker); `worker-src blob:`. No remote resource.
- **Resources:** `localResourceRoots` are `resources/diagram/` and `out/src/diagram/webview/`. The page loads the layout bundle (§4.2), a classic script, and `diagram-view.js`, a CommonJS module that imports types only; the page defines `exports` before it.
- **State:** the webview is not kept while hidden. It saves its zoom, pan and the boxes that show all columns (`setState`), and asks for the diagram again when it is shown (`ready`).

### 4.2 Layout

| Aspect | Rule |
| :--- | :--- |
| Engine | `layered` of `@mermaid-js/core` 13.0.0 (`@mermaid-js/core/layout`), MIT license, with no dependencies and no DOM use. A development dependency pinned to its exact version, since its package warns that its interface may change between builds. |
| Bundle | The package ships ES modules only. `scripts/build-diagram-layout.js` (part of `npm run compile`) bundles `layout.ts` with the engine into `out/src/diagram/webview/layout-bundle.js` with esbuild: one minified classic script (about 83 KB) that sets `globalThis.databaseDiagramLayout` (`layout`, `startWorker`), headed by the engine's license notice. |
| Algorithm | Layered, direction `LR` (a relation's source left of its target): spacing 28 between boxes of a layer, 90 between layers, 16 between lines; margin 24; 10 pixels of head room for the arrowheads; routing `curved`. Two relations between the same objects are two lines, and a self-reference is a loop. Labels take room on their line. The engine routes the lines around the boxes. |
| Choice | Mermaid's own engine since its version 13, which replaced the dagre and elkjs layouts of version 12. It was chosen over dagre (MIT, 51 KB): on schemas of 100 and 300 tables it routed 2 and 15 lines through other boxes where dagre routed 165 and 849, about as many crossings, 4 – 7 times as fast, in a larger area, and it draws self-references as loops. elkjs is EPL-2.0 and several times larger. |
| Thread | The page runs the bundle and creates a Web Worker from a `blob:` URL of the same text, which calls `startWorker`. When the worker cannot start or fails, the layout runs on the page. Only the result of the last request is drawn. |
| Sizes | The page measures the texts of each box with the fonts of its styles (§4.3) before the layout. |

### 4.3 Boxes

- **Header:** a stripe in the color of the kind (§4.7), the `label` in bold, and a line of `detail`, `schema` and `namespace`, joined by ` · `. The header's tooltip is `title`.
- **Rows:** one per column: markers, name, type at the right. Markers: `PK` (`key`), `FK` (`foreignKey`), `NN` (`notNull` of a column that is no key). A key column's name is bold. The row's tooltip names the column, its type and its markers in words.
- **Long lists:** a box with more than 12 columns shows the first 10 and a row `▸ <n> more columns`; opening it shows all and a row `▴ fewer columns`.
- **Incomplete lists:** a non-external node with `columnsComplete` `false` ends with `… columns not known` (`columns not known` without columns).
- **Badge:** a node with `hidden > 0` shows `+<hidden>` at the right of its header; its tooltip is `Show <n> more related object[s] (E)`.
- **Marks:** external nodes have a dashed border and no stripe; `uncertain` nodes a dotted border; `context` nodes are faded; `focus` nodes have the focus border color; search matches (§4.6) the find match colors.
- Width 150 – 460 pixels, from the widest text.

### 4.4 Lines

| `kind` | Line | End at the target |
| :--- | :--- | :--- |
| `foreign-key` | solid, chart blue | filled arrow |
| `managed-association` | dashed `7 3`, chart purple | open arrow |
| `unmanaged-association` | dotted `2 3`, chart orange | closed hollow arrow |
| `view-source` | dash-dot `9 3 2 3`, thin, description color | open chevron |

A composition also has a filled diamond at its source. An `uncertain` line is faded. The toolbar's relation filters show the same line samples, so a kind is told apart by its pattern, not only by its color. Hovering a line thickens it and shows its tooltip (§2.4); the hover area is 10 pixels wide. An association's `label` sits on its line.

### 4.5 Updates

- The panel listens to every change of the index (`onDidChange` of the index host: a file read or removed, a build ending, the index emptied) and draws the diagram again 400 ms after the last one. A hidden panel draws it when it is shown again. A change of `hanasql.diagram.maxNodes` or of the workspace folders also draws it again.
- **View after a drawing:**

| Cause | View |
| :--- | :--- |
| A command, Whole Workspace, a filter, Reset Expansion | Fit the whole diagram. |
| Expanding a node | Center that node, keeping the zoom. |
| An index change, the webview shown again | Keep the zoom and pan. |

- The graph is built once per state of the index (its object and `version`) and number of workspace folders.

### 4.6 Interaction

| Action | Effect |
| :--- | :--- |
| Click a header | Opens the object's file at its name, in the other editor group than the panel's. A Classic object named by its file opens at the start of the file. |
| Click a column row | Opens the file at the column's name; at the object's name when the column has no position. |
| Click a line | Opens the declaration of the relation. |
| Click `+<n>` | Expands the node (§3.3). |
| Click `▸ … more columns` / `▴ fewer columns` | Shows all columns or the first 10, and lays the diagram out again. |
| Drag | Pans. A drag of more than 4 pixels opens nothing. |
| Wheel | Zooms around the pointer, 5 % – 400 %. |
| Fit, `+`, `−` buttons | Fit (at most 125 %), zoom in and out by 20 %. |
| Find (`/`) | Marks the nodes whose `fullName` contains the text and centers the first; `Enter` and `Shift+Enter` go to the next and previous, `Alt+Enter` focuses the current one, `Escape` clears. The count shows `<i> of <n>` or `No match`. |
| Whole Workspace | In focus scope: shows the workspace scope. |
| Reset Expansion | Shown when some node is expanded (§3.3). |
| Export SVG, Export Mermaid | §5. |

**Keyboard**, in the diagram: every box takes focus (`Tab`). `Arrow` keys move the focus to the nearest box in that direction (the box ahead with the least distance along plus twice the distance across), and pan it into view. `Enter` opens the object, `Space` shows all columns of a long list or the first 10, `E` expands the node. `+` or `=`, `-` and `0` zoom and fit. A box has an `aria-label` with its full name, details, column count and hidden neighbours; the diagram describes these keys to screen readers.

### 4.7 Themes

Only VS Code theme colors: `editor-background`, `foreground`, `descriptionForeground`, `editorWidget-background` and `-border`, `focusBorder`, the `charts-*` colors (kinds: table blue, view green, table type yellow, table function purple), `badge-*`, `list-hoverBackground`, `editor-findMatch*`, and the `input-*`, `button-*` and `checkbox-*` colors of the toolbar. High-contrast themes (`vscode-high-contrast`, `vscode-high-contrast-light`) draw borders in `contrastBorder` and lines 2 pixels wide, and the focused box in `contrastActiveBorder`. The look is the extension's own: no shape, icon or color scheme of another tool.

---

## 5. Export

Both exports ask for a file with a save dialog (default `database-diagram.svg` or `.mmd` in the first workspace folder), write it, and report `Exported the diagram to <file name>.`. They hold what the diagram shows (§3), not the whole index.

### 5.1 SVG

A standalone SVG document of the whole diagram, whatever the zoom and pan: `viewBox` the layout's size, a background rectangle in the editor background color, and the computed colors, line patterns and fonts of the current theme written into each element. Hit areas, expand badges, search marks, classes, `tabindex` and ARIA attributes are left out. Markers stay.

### 5.2 Mermaid

> Source: mermaid@13.0.0 (npm): `dist/chunks/diagram-er-language.mjs` and `dist/chunks/chunk-U5SHPE4T.mjs` § `erDiagram` tokens (entity names, `[` alias `]`, attribute words, keys, comments, cardinalities, lines)

`diagramToMermaid(diagram)` writes Mermaid `erDiagram` text. A file chosen with `.md` gets the text in a `mermaid` code fence. The text keeps to syntax that older Mermaid releases read too: no subgraphs, styles or direction.

```ebnf
diagram      ::= "erDiagram" { entity } { relationship } ;
entity       ::= id [ "[" '"' full_name '"' "]" ] [ "{" { attribute } "}" ] ;
attribute    ::= type name [ key { "," key } ] [ '"' comment '"' ] ;
key          ::= "PK" | "FK" ;
relationship ::= id left line right id ":" '"' label '"' ;
left         ::= "|o" | "}o" ;
right        ::= "||" | "o|" | "|{" | "o{" ;
line         ::= "--" | ".." ;
```

| Part | Rule |
| :--- | :--- |
| `id` | `fullName` with every character outside `A-Z a-z 0-9 _` as `_` (`shop::Orders` → `shop__Orders`). A leading `_` becomes `E_` (`_SYS_BIC...` → `E_SYS_BIC...`), and an id that starts with a digit gets `E_` in front. `_2`, `_3`, ... follow a repeated id. |
| Alias | `["<fullName>"]` when the id differs from the full name. |
| Entity | One per node, in the order of the diagram. A node without columns is the bare `id` with its alias. |
| `type` | The column type without white space, every character outside `A-Z a-z 0-9 _ ( ) [ ] -` as `_` (`DECIMAL(15, 2)` → `DECIMAL(15_2)`); `unknown` for `''`; `_` in front when it starts with no letter or `_`. |
| `name` | The column name likewise, outside `A-Z a-z 0-9 _ -` (`partner.ID` → `partner_ID`). |
| Keys | `PK` for `key`, `FK` for `foreignKey`, both as `PK, FK`. |
| `comment` | Joined by a semicolon and a space: the name as written when `name` differs, the type as written when `type` differs, `NOT NULL` for `notNull` without `key`. Absent when empty. |
| Text | In aliases, comments and labels `"` becomes `'` and line breaks a space. |

| Edge `kind` | `left` | `line` | `right` | `label` |
| :--- | :--- | :--- | :--- | :--- |
| `foreign-key` | `}o` | `--` | `\|\|` when every source column is known and `NOT NULL` or a key, else `o\|` | `name`, else `foreign key` |
| `managed-association`, `unmanaged-association` | `\|o` for `sourceMax` `1`, else `}o` | `--` for a composition, else `..` | from `targetMin` (absent: `0`) and `targetMax`: `\|\|` (1..1), `o\|` (0..1), `\|{` (1..many), `o{` (0..many); without a cardinality `o\|` for a CDS source (the CDS default `[0..1]`), else `o{` | `name`, else `association` |
| `view-source` | `}o` | `..` | `o{` | `reads` |

A relationship leads from the source's `id` to the target's.

---

## 6. Settings

| Setting | Type | Default | Meaning |
| :--- | :--- | :--- | :--- |
| `hanasql.diagram.maxNodes` | `Number` (≥ 1) | `300` | The most nodes one diagram shows (§3.4). |

The diagram also needs `hanasql.sql.workspaceIndex` (`workspace-index.md` §4.3); `hanasql.sql.enableIntelliSense` does not matter.

---

## 7. Module Boundaries

| Module | Imports | Exports |
| :--- | :--- | :--- |
| `database-diagram.ts` | the index (pure) | `schemaGraph`, `selectDiagram`, `diagramFolders`, `nodesOfFile`, `diagramToMermaid`, `cardinalityText`; the model types; `NODE_KINDS`, `RELATION_KINDS`, `DEFAULT_MAX_NODES` |
| `layout.ts` | none (pure) | `computeLayout(engine, input)`, `startLayoutWorker`, the types of `LayoutModule`; the engine comes from the caller: the bundle, or the tests |
| `scripts/build-diagram-layout.js` | esbuild, `@mermaid-js/core` (development) | `out/src/diagram/webview/layout-bundle.js` |
| `page.ts` | `database-diagram.ts` (pure) | `diagramPage({ cspSource, nonce, resource })`: the HTML of §4.1; `DAGRE_PATH` |
| `protocol.ts` | types only | `ToWebview`, `FromWebview`, `DiagramFilter` |
| `webview/diagram-view.ts` | types only; runs in the webview | — |
| `vscode-diagram.ts` | `vscode`, the index host | `registerDatabaseDiagram`, the command IDs |
| `src/sql/vscode-schema-index.ts` | `vscode` | `onDidChange` (§4.5), besides `workspace-index.md` §7 |

---

## 8. Out of Scope

- Saving a layout that the user arranges, and moving boxes by hand.
- Diagrams of a live database connection.
- Editing database objects from the diagram.
- Lines that end at the column rows of a box: a line joins the boxes.
- The relations that the index does not hold (`workspace-index.md` §8): `ALTER TABLE ... ADD FOREIGN KEY`, those of CDS extensions, the sources of table functions and procedures, the inputs of calculation views beyond their data sources.

---

## 9. Tests

`test/database-diagram.test.ts`, without VS Code, on the projects of `test/fixtures/database-diagram/`:

- **Graph:** the nodes of each kind and `detail` of §2.1, a script copy of an artifact left out, a table of a script, a table function only as the source of a view; columns with types, `PK`, `FK`, `NN` and incomplete lists; every external case of §2.3 (another container, the table of a constraint, an unresolved synonym, a system view with and without system views, `_SYS_BIC`); one edge per relation of each kind with its label, columns, cardinality and tooltip, through a synonym, and an uncertain one. XS Classic: key-value tables without foreign keys, a Classic view's sources, an `.hdbdd` association.
- **Selection:** the folder, name, kind and relation filters; focus with its neighbours; expansion in focus and workspace scope, expansions of expanded neighbours, `context`, `hidden`; external neighbours; the limit with and without external nodes; edges whose end is hidden.
- **Layout:** `computeLayout` with the engine places every box without overlap, left to right along each relation, and routes every line, also a self-reference and two relations between the same objects, with each routing. The shipped bundle starts with the engine's license notice, holds no module syntax, and lays a diagram out in a context of its own.
- **Mermaid:** the whole text of a small diagram; ids, aliases and repeated ids; types, names, keys and comments; every row of the relationship table.
- **Page:** the CSP of §4.1, the scripts in order with the nonce, a checkbox per kind, and every file the page loads present and in the package allow list, with the library's license.
- **Webview script:** the compiled scripts contain no `require`.

`test/host/database-diagram.test.ts`, in a VS Code extension host: Open Database Diagram returns the fixture workspace's tables, views and relations, and files added to the index are in the next diagram (the case builds the index again: the watcher is the index's to test); the Explorer folder argument sets the folder filter; Show in Database Diagram returns the object at the cursor of an editor with its neighbours, and every object of an Explorer file; the index setting turned off gives no diagram. The cases create their own files and leave no workspace file open: the other host tests list the objects and open documents of the workspace.
