# Database Diagram (`database-diagram.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Applies to:** the tables, views, table types, CDS entities, calculation, attribute and analytic views, procedures, functions and libraries of the workspace schema index (`workspace-index.md` §1), the relations between them (`workspace-index.md` §1.3, §2.8, §2.14, §3.4), and the system views of the reference catalogs that they read (`sql-intellisense.md` §7)
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/diagram/database-diagram.ts` (graph, selection, Mermaid text), `src/diagram/line-columns.ts` (columns of the lines), `src/diagram/layout.ts` (layout), `scripts/build-diagram-layout.js` (the layout bundle), `src/diagram/page.ts` (the page), `src/diagram/protocol.ts` (messages), `src/diagram/webview/diagram-view.ts` (webview), `resources/diagram/diagram.css` (styles), `resources/diagram/database-diagram*.svg` (tab icon), `src/diagram/vscode-diagram.ts` (commands, panel, exports)

A read-only entity-relationship diagram of the workspace, drawn from the offline workspace schema index: it needs no database connection. The graph, the selection and the Mermaid text import no `vscode` API, so a command-line tool can export the same diagram.

The diagram has two pictures of the workspace. The **data model** is the default: tables, views and table types, with their keys, associations and view sources. With **Routines** checked (§3.2) it also shows the **code**: procedures, functions and libraries, and what they read, write and call. A large project has many routines, so the code is a choice of the user.

---

## 1. Commands

| Command | Title | Argument | Effect |
| :--- | :--- | :--- | :--- |
| `hanasql.openDatabaseDiagram` | `SAP HANA: Open Database Diagram` | folder `Uri`, optional | Shows the objects of every workspace folder (§3.1). From the Explorer context menu of a folder (`explorerResourceIsFolder`), the folder filter (§3.2) is that folder. |
| `hanasql.showInDatabaseDiagram` | `SAP HANA: Show in Database Diagram` | file `Uri`, optional | Shows an object of a file and its direct neighbours (§3.1). Without a `Uri`, the file of the active editor. Editor context menu, Explorer context menu of a file, and the Command Palette, for the languages of the table below. |

| Languages of Show in Database Diagram |
| :--- |
| `hanasql`, `hdbtable`, `hdbmigrationtable`, `hdbdropcreatetable`, `hdbvirtualtable`, `hdbview`, `hdbprojectionview`, `calculationview`, `hdbcalculationview`, `attributeview`, `analyticview`, `hdbtabletype`, `hdbstructure`, `hdbcds`, `hdbdd`, `hdbprocedure`, `hdbfunction`, `hdbtablefunction`, `hdbscalarfunction`, `hdblibrary` |

- **The object of Show in Database Diagram:** of the nodes whose file is the file (§2.1), the one whose definition (`start` – `end`) holds the cursor of the active editor, the innermost when several do. When the file is not the active editor's, all its nodes. When the cursor is in none of several, a Quick Pick lists them; cancelling it shows nothing. A file with no node gives the message `The file defines no table, view, table type or routine of the workspace schema index.`
- **Show in Database Diagram on a routine:** when one of the objects is a procedure, function or library, the command checks **Routines** (§3.2), and **Table functions** for a table function: else the filters would hide the object and its relations. The checkboxes stay checked, as every filter of the panel does (below).
- **Index state:** the open documents are indexed as they are now (`workspace-index.md` §4.2 without the pause), and the commands wait for a running build to end (`whenBuilt`). Until then the panel shows `Reading the workspace…`.
- **Index off:** when `hanasql.sql.workspaceIndex` is `false`, both commands give the message `The database diagram reads the workspace schema index, which is turned off (hanasql.sql.workspaceIndex).` and open nothing.
- **One panel:** a window has one diagram panel. A command reveals it and replaces what it shows; the name and folder filters start empty (the folder of the Explorer command excepted), and the kind and relation filters stay. Open Database Diagram opens it in the active editor group, Show in Database Diagram beside it. The panel title is `Database Diagram`, followed by `: <folder>` or `: <object>` (`: <object> and <n> more` for several objects).
- **Tab icon:** the panel's tab shows the diagram icon of the extension (`iconPath`): `resources/diagram/database-diagram.svg` in light and high-contrast light themes, `database-diagram-dark.svg` in dark and high-contrast dark ones. Two boxes joined by a stepped line, in the blue of the extension's table icons; the dark icon is the light one with the dark colors of the file icons (`scripts/build-icons.js`).
- **Return value:** each command returns the diagram it shows (§3), or `undefined`.

---

## 2. Graph

`schemaGraph(index, { displayPath })` turns the index into nodes and edges. `displayPath(object)` gives the path a node shows; VS Code passes the path relative to the workspace folder, prefixed with the folder's name when the workspace has several folders.

### 2.1 Nodes

The nodes of the data model come first: every object of the index of kind `table`, `view` or `tableType`, in file order, then the other ends of their relations (§2.4), such as a table function that a view reads. The nodes of the code follow: every other procedure, function and library in file order, then the other ends of their relations. The order decides the layout (§4.2), so the data model looks the same with and without the code.

A script object that an artifact of the same name hides (`workspace-index.md` §3.2 *Scripts*) is no node, and its relations are no edges. An unresolved end of a relation is a system view node (§2.6) or an external node (§2.3).

| Node `kind` | Object | `detail` |
| :--- | :--- | :--- |
| `table` | `table` of `hdbcds`, `hdbdd` | `CDS entity` |
| | `table` of `hdbvirtualtable` | `virtual table` |
| | `table` of a `.sql` script | `table of a script` |
| | any other `table` | `table` |
| `view` | `view` of `hdbcds`, `hdbdd` | `CDS view` |
| | `view` of `calculationview`, `hdbcalculationview` | `calculation view` |
| | `view` of `attributeview` `[XSC]`, of `analyticview` `[XSC]` | `attribute view`, `analytic view` |
| | `view` of `hdbprojectionview` | `projection view` |
| | `view` of a `.sql` script | `view of a script` |
| | any other `view` | `view` |
| `tableType` | `tableType` of `hdbcds`, `hdbdd` | `CDS structured type` |
| | any other `tableType` | `table type` |
| `function` | a `function` that returns a table | `table function` |
| `routine` | `procedure` | `procedure` |
| | `library` | `library` |
| | any other `function` | `scalar function`; `function` when the file does not give its return type |
| `systemView` | §2.6 | `system view` |
| `external` | §2.3 | §2.3 |

| Field | Value |
| :--- | :--- |
| `id` | `<file URI>#<full name>`, with `#<n>` from the second node of the same key on. It stays while the object keeps its file and name. |
| `label` | The name after the namespace (`name` of the index object; `<context>.<entity>` for CDS). |
| `fullName` | The name with its namespace, as `fullNameOf` with the namespace the index gives (`workspace-index.md` §3.2 *Package of a file*): `shop::Orders`, `sales.data::Product` for a Classic table named by its file. |
| `schema`, `namespace` | When the object has them. |
| `location` | `displayPath(object)`. |
| `uncertain` | The object is not certain (`workspace-index.md` §2.10). |
| `codeOnly` | `true` for a table function that no view reads: it belongs to the code, so it needs **Routines** as well (§3.2). |
| `dynamicSql` | `true` for a routine whose body builds SQL at run time (`dynamicSql`, `workspace-index.md` §2.14). |
| `rows` | What the rows of a `routine` box are: `parameter`, or `member` for a library (§2.2). Absent for columns. |
| `title` | Tooltip lines: the full name with the schema, `detail`, `location`; `The columns are not known.` or `The list misses columns of the object.` when §2.2 says so (`parameters` in place of `columns` for a routine); `Builds SQL at run time: the objects it uses are not all known.` when `dynamicSql`; `A statement of the script may drop or change the object.` when `uncertain`. |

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

**Routines** list other rows in place of columns, in the order of the file, with the position of the name:

| Object | Row | `name` | `type` | `mode` |
| :--- | :--- | :--- | :--- | :--- |
| Procedure, scalar function | each parameter | the normalized name | the type as written | `IN`, `OUT`, `INOUT` |
| Library | each member that is not `PRIVATE` | the normalized name | `procedure` or `function` | — |

`columnsComplete` is then `false` when `parametersComplete` is (`workspace-index.md` §2.3). A table function keeps the columns of its returned table.

### 2.3 External objects `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

An end of a relation that the index does not resolve to a table, view or table function (`workspace-index.md` §3.4), and that names no system view (§2.6), is an external node, one per name.

| End | `id` | `label`, `fullName` | `detail` | `title` note |
| :--- | :--- | :--- | :--- | :--- |
| A synonym that stays unresolved (`workspace-index.md` §3.3) | `external:<synonym file>#<full name>` | the synonym's names | `synonym` | `Its target <database.schema.object> is not in the workspace.` |
| A name with the schema `_SYS_BIC` `[XSC]` | `external:<schema>.<name>` | the name; with the schema | `repository view` | `No calculation, attribute or analytic view of the workspace has this name.` |
| Any other name: another container, the table of an `.hdbconstraint` that no file defines | as above | as above | `not in the workspace` | `The workspace defines no table or view <written>.` |
| The target of a `calls`, whatever its schema | as above | as above | `not in the workspace` | `The workspace defines no procedure or function <written>.` |
| The target of a `parameter-type` | as above | as above | `not in the workspace` | `The workspace defines no table type or table <written>.` |

A name that several relations use has the note of the first.

An external node has no columns. A synonym's node opens the synonym (§4.6); the others open nothing.

### 2.4 Edges

Every relation of `relations()` (`workspace-index.md` §3.4) but `uses-sequence` is an edge, as sequences are no nodes: those of the data model (foreign keys, associations and view sources) in file order, then those of the code (`reads`, `writes`, `calls` and `parameter-type`, §2.14 there) in file order. An edge leads from the node of its source to the node of its target, after synonyms. A synonym passed on the way is no node: the tooltip names it.

| Field | Value |
| :--- | :--- |
| `kind` | The relation's `kind`. |
| `name`, `cardinality`, `composition` | The relation's. |
| `sourceColumns`, `targetColumns` | Those of the resolved relation. |
| `pairsComplete` | `false` for an unmanaged association whose condition selects rows by more than pairs of equal columns (`workspace-index.md` §2.8): its columns are only a part of the condition. Absent otherwise. |
| `label` | Associations: their `name`. Relations of the code: `reads`, `writes`, `calls`, `parameter type`. Other kinds: none; a foreign key's name is in its tooltip. The cardinality is at the ends (§2.5, §4.4). |
| `ends`, `identifying` | §2.5. |
| `uncertain` | The resolved relation is `uncertain`. |
| `file`, `start`, `end` | The declaration: the file of the source object (of the `.hdbconstraint` for its relations) and the relation's offsets. For the code, the first place where the routine names the object. |

**Relations of the code:**

- A routine has at most one edge of a kind to an object, the first one, also when it names the object in two ways, such as directly and through a synonym.
- A `calls` whose name is a system view (§2.6), such as `FROM SYS.<view>(...)`, is left out, as for a view of the workspace (`workspace-index.md` §3.4): its `reads` stays.
- **One line per object:** the diagram joins the edges of the code that it shows (§3.2) from one routine to one object: a procedure that reads and writes a table has one line, `reads, writes`. The joined edge has the `id`, `kind` and declaration of the first of `writes`, `reads`, `calls`, `parameter-type` among them. Its `label` lists the labels in the order of the toolbar (§3.2), and its tooltip has the lines of each. It is `uncertain` when all of them are.

**Cardinality text** of the first tooltip line: `[<sourceMax>, <targetMin>..<targetMax>]`, each part only when declared (`[0..1]`, `[*, 1]`, `[1]`), as CDS writes it.

**Tooltip** (`title`), one fact per line, `<columns>` being the known columns in parentheses after a space (`shop::Orders (CUSTOMER_ID)`):

| `kind` | Lines |
| :--- | :--- |
| `foreign-key` | `Foreign key [<name>]`; `<source><columns> → <target><columns>`; `ON DELETE <action>`, `ON UPDATE <action>` when written |
| `managed-association` | `Managed association <name> [<cardinality>]` (`Composition` for a composition); `<source><columns> → <target><columns>` |
| `unmanaged-association` | `Unmanaged association <name> [<cardinality>]` (`Composition` for a composition); `<source> → <target> ON <condition>`; `The condition selects rows by more than equal columns.` when `pairsComplete` is `false` |
| `view-source` | `<view> reads <source>` |
| `reads`, `writes`, `calls` | `<routine> reads <object>`, `<routine> writes <object>`, `<routine> calls <object>` |
| `parameter-type` | `<routine> uses <object> as the type of a parameter or result` |
| `foreign-key`, `managed-association`, `unmanaged-association` | `Cardinality: <source end> to <target end>`, an end of §2.5 as text or `not declared`; `Identifying: its columns are part of the key.` when `identifying` |
| `reads`, `writes`, in the webview | the columns of §2.7 |
| any, through synonyms | `Through the synonym[s] <names>`; the names end with the synonym whose target is a system view (§2.6) |
| any, `uncertain` | `Several objects of the name have different columns; the line leads to the first.` |

`<source>` and `<target>` are the nodes' `fullName`.

### 2.5 Cardinality at the ends

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement (Data Definition)" § `<references_specification>`, § `<association_def>`; "CREATE VIEW Statement (Data Definition)" § `<with_association_clause>`; "ASSOCIATIONS System View"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform and SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "SELECT Statement (Data Manipulation)" § `<join_cardinality>`
> Source: SAP HANA Core Data Services (CDS) Reference, "CDS Association Syntax Options in XS Advanced", "Entity Element Modifiers" § key

`ends` gives, for each end of a foreign key or association, how many rows of that end one row of the other end has: `{ min?, max, text }`, `max` a number or `*`. It holds what the files declare and the defaults of the languages in the table: any other end or minimum is absent, and the diagram shows nothing for it. A view source and the relations of the code are dependencies, not relationships: they have no ends.

| Relation | Source end | Target end |
| :--- | :--- | :--- |
| `foreign-key` | `0..*`; `0..1` when the source columns hold a key of the source: its primary key or a unique key (`workspace-index.md` §3.9) | `1` when every source column is known and `NOT NULL` or a key column, else `0..1`: a row with a null in a source column references no row |
| association with a cardinality | `sourceMax`, without a minimum (SQL `ONE` / `MANY`, CDS `[<max>, …]`) | `targetMin`..`targetMax`. Without `targetMin`: `0` for CDS, which writes no minimum as `0` (§2.8 of `workspace-index.md`), none for SQL |
| CDS association without one | — | `0..1`, the default of the compiler |
| SQL association without one | `*` | `1` |
| `key` association `[XSC]` `[XSA]` `[HDI]` | as above | minimum `1`: a key element is never null |

**SQL default** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: an association without a `<join_cardinality>` is `MANY TO ONE`. The guides give no default: the element is optional in `CREATE TABLE`, and the syntax of `CREATE VIEW` requires it. SAP HANA 2.0 SPS 08 accepts both statements without it, and `JOIN_CARDINALITY` of `SYS.ASSOCIATIONS` is then `MANY TO ONE`: for column and row tables, `ALTER TABLE ... ADD ASSOCIATION`, views, and the `.hdbtable`, `.hdbdropcreatetable`, `.hdbmigrationtable` and `.hdbview` files of HDI. SAP HANA Cloud was not asked; the diagram takes the same default there. A join of a `SELECT` has another default, `MANY TO MANY`, which does not hold for associations. The ends are those of a written `MANY TO ONE`, without a minimum. The relation's `cardinality` stays absent, so the first tooltip line has no brackets (§2.4), as for a CDS association without them.

`text` is `<min>..<max>`, or `<max>` alone when the minimum is absent or equal to it: `0..1`, `1`, `0..*`, `1..*`, `*`.

`identifying` is set on a foreign key whose source columns are all key columns of the source, and on a `key` association: the relation is part of how the source's rows are told apart.

### 2.6 System views `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

An end of a relation that the index does not resolve, and that names a view of the reference catalogs as the columns of completion read it (`sql-intellisense.md` §7.3 *Columns*), is a system view node: one per view of the catalogs, however the files name it. The graph asks the index (`systemView`, `synonymView`, `workspace-index.md` §3.8 *System views*), which holds the catalog lookup of the target platform set and of `hanasql.sql.systemObjects`, so the graph imports no `vscode` API.

| End | Example |
| :--- | :--- |
| A name with the schema of a cataloged view: `SYS`, `_SYS_STATISTICS` | `SYS.TABLES` |
| A name with the schema `PUBLIC`: the public synonym of a `SYS` view | `PUBLIC.M_TABLES` is `SYS.M_TABLES` |
| A name without a schema, when `hanasql.sql.systemObjects` is `all` | `TABLES` is `SYS.TABLES` |
| A synonym of the workspace whose target is a cataloged view (`workspace-index.md` §3.3) | the edge's tooltip names the synonym (§2.4) |

| Field | Value |
| :--- | :--- |
| `id` | `system:<schema>.<name>`, the schema and name of the catalog entry |
| `label` | The view's name. |
| `fullName` | `<schema>.<name>`: `SYS.TABLES`. |
| `schema` | The view's schema; the header's line reads `system view · SYS` (§4.3). |
| `detail` | `system view` |
| `columns` | The columns of the catalog for the target platform set, in the order completion lists them (`sql-intellisense.md` §7.3 *Platforms*): `name` and `type`, without key, `NOT NULL` or foreign key marks. None when the catalog lists no columns for the view, or no target platform has it. |
| `columnsComplete` | `true` when the catalog gives the columns, else `false`: the box shows `columns not known` (§4.3). |
| `title` | Tooltip lines: `fullName`; `system view`; `<n> column[s]`, or `The columns are not known.`; `A view of the database catalog.` |

A system view has no file: its header opens nothing and shows or hides its columns instead (§4.6). A view of `_SYS_BIC`, an unresolved synonym and a name that no catalog has stay external (§2.3). A workspace object of the name comes first, as in completion: the end is then that object.

### 2.7 Columns that a routine uses `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

A line with the kind `reads` or `writes` has the columns that the routine uses in the object (`workspace-index.md` §3.10), of all names by which the routine reads or writes it (`SchemaGraph.usedNames`). `lineColumns` (`line-columns.ts`) gives them as `{ title, reads, writes }`: the names for the marks of §4.4, and the tooltip, which is that of §2.4 and, below it, the lines of this table that apply:

| Line | When |
| :--- | :--- |
| `Reads the column[s] <names>` | The routine reads columns by name. |
| `Reads every column (*)` | In place of the above, when it reads them all with `*`. |
| `Reads rows, and no column by its name` | The label has `reads`, and no column is known: `SELECT COUNT(*)`, `EXISTS (SELECT 1 ...)`. Not when columns may be missing. |
| `Writes the column[s] <names>` | The line has the kind `writes`, and the routine writes columns by name. |
| `Writes every column (rows without a column list)` | In place of the above, for an `INSERT INTO`, `UPSERT`, `REPLACE` or `MERGE` without one. |
| `Deletes rows, and writes no column by its name` | The line has the kind `writes`, and no column is written. |
| `Columns may be missing: some names could not be matched to an object.` | `unsure` of `workspace-index.md` §3.10. |
| `Columns may be missing: the routine also builds SQL at run time.` | `dynamicSql` of the routine. |

- `<names>` are joined by commas, in the order of their first places. Of more than 13 the line has the first 12 and `and <n> more`.
- A line with the kind `writes` also lists the columns that the routine reads, as in the `WHERE` of its `UPDATE`, whether or not its label has `reads`. With **Writes** unchecked (§3.2) a line that stays shows what the routine reads alone.
- A `calls` or a `parameter-type` has no columns: they are of parameters, not of a table.
- Exports have the lines alone, without these columns.

**On demand.** The extension works the columns out when the webview asks for a line, not with the graph: for a large workspace that would take more than ten times as long as the graph itself (`workspace-index.md` §3.10), for lines that nobody looks at. Opening a diagram takes as long as it did without the columns: 0.27 seconds for 400 tables and 600 procedures with 1,580 lines, in the browser and on the machine of §6. The extension reads the routine's file (the open document, else from disk) and keeps the columns of a routine as long as the graph. One message `columns` with the `ids` of the lines gets one answer `columns` a line, as soon as it is known, and other work of the extension gets its turn between two of them. After a change of the index the answers that are under way are dropped, and the webview asks again for the new drawing.

---

## 3. Selection

`selectDiagram(graph, scope, limit)` gives the nodes and edges a diagram shows.

### 3.1 Scope

| Scope | Objects |
| :--- | :--- |
| Workspace (Open Database Diagram) | Every node of the workspace (not a system view or external node) that passes the filters of §3.2. |
| Focus (Show in Database Diagram, `focus`) | The focus nodes and their neighbours (§3.3), whatever the folder and name filters say. A focus node has `focus`. |

### 3.2 Filters

| Filter | Default | Rule |
| :--- | :--- | :--- |
| Folder | `''` | A node whose `location` is the folder or below it (`db/src` takes `db/src/Orders.hdbtable`, not `db/srcx/...`). `''` takes every node. The toolbar offers every folder of the shown paths (`diagramFolders`). Workspace scope only. |
| Name | `''` | A node whose `fullName` contains the text, in any letter case. Workspace scope only. |
| Object kinds | `table`, `view`, `tableType`, `function`, `systemView`, `external`; not `routine` | A node of an unchecked kind is not shown, also as a neighbour, and its edges are not either. The toolbar's checkboxes under **Objects**, in this order: Tables, Views, Table types, Table functions, Routines, System views, External, each with a swatch of the stripe and border of its boxes (§4.3). |
| Relation kinds | all of `foreign-key`, `managed-association`, `unmanaged-association`, `view-source`, `reads`, `writes`, `calls`, `parameter-type` | An edge of an unchecked kind is not shown, and does not make its ends neighbours. The checkboxes under **Relations**, in this order: Foreign keys, Managed associations, Unmanaged associations, View sources, Reads, Writes, Calls, Parameter types. |

**Routines** turns the whole code on and off. While it is unchecked, the diagram also shows no table function that only the code uses (`codeOnly`, §2.1) and no relation of the code, those of a table function that a view reads included. The diagram is then the data model alone, as in a diagram file saved before the code was drawn. The four checkboxes of the code's relations keep their state, but are disabled, with the tooltip `Shown while Routines is checked`.

Changing a filter keeps the expansions (§3.3).

### 3.3 Neighbours and expansion

Two nodes are neighbours when a shown edge (§3.2) joins them, in either direction.

- **Expanding** a node adds its neighbours to the diagram. The expanded nodes are kept in the order the user expanded them; a node that an expansion brought in can be expanded in turn. An expanded node that the filters no longer show adds nothing.
- In workspace scope, a node shown only because of an expansion has `context`: it is outside the filters.
- **Neighbours outside the workspace:** the system view and external nodes next to a shown node are always shown with it, while their kind is checked; they are never counted as hidden, and never `context`.
- `hidden` of a node is the number of its neighbours that the diagram does not show. A node with `hidden > 0` can be expanded.
- **Reset Expansion** empties the list.
- **Hidden objects** (`hidden` of the scope, `database-diagram-file.md` §3.3): never shown, never counted in `hidden` of a neighbour, and never a way to a neighbour of their own.

### 3.4 Limit

When more nodes than `limit` (`hanasql.diagram.maxNodes`, default `1000`) would be shown, system view and external nodes not counted, the diagram shows none and gives `tooMany: { count, limit }`. The panel then shows `<count> objects match, more than the <limit> that a diagram shows (hanasql.diagram.maxNodes). Narrow the diagram with a folder, a name or the object kinds.`

Two buttons follow the message in the status line (§4.8), in the panel and in the editor of a diagram file, also a read-only one:

| Button | Message | Effect |
| :--- | :--- | :--- |
| **Show All `<count>`** | `showAll` | The view ignores the limit from then on, and draws every match, fitted to the window. This holds until the panel or the file's editor closes: through filters, index changes, a change of the setting, and another command that shows its diagram in the same panel. The extension keeps it, so a webview hidden and shown again has it too. It is no edit: Undo does not take it back, and a diagram file does not hold it, so a saved diagram over the limit opens with the message and its buttons. |
| **Change the Limit** | `changeLimit` | Opens the Settings editor at `hanasql.diagram.maxNodes`. A changed limit draws the diagram again (§4.5). |

The edges shown are those whose two ends are shown. Nodes keep the order of the graph.

The status line under the toolbar reads `<n> object[s], <m> relation[s]`; for an empty diagram `No object matches the filter.` when a name or folder filter is set, else `No table, view or table type to show.`; while a large diagram is laid out, the text of §4.2 *Large diagrams*.

---

## 4. View

### 4.1 Webview

- **Page:** Content Security Policy `default-src 'none'`; styles, fonts and images from the extension only (`font-src` for the icon font of §4.8), and images from `data:` URLs (the PNG of §5.3 draws the SVG from one); scripts only with the page's nonce; `connect-src` the extension's resources (to read the layout bundle for the worker); `worker-src blob:`. No remote resource.
- **Resources:** `localResourceRoots` are `resources/diagram/`, `out/src/diagram/webview/` and `node_modules/@vscode/codicons/dist/`. The page loads `codicon.css` of the icon font, which loads `codicon.ttf`, then `diagram.css`; the layout bundle (§4.2), a classic script, and `diagram-view.js`, a CommonJS module that imports types only; the page defines `exports` before it.
- **State:** the webview is not kept while hidden. It saves its zoom, pan and mode (`setState`), and asks for the diagram again when it is shown (`ready`). The column lists, positions, hidden objects and groups are the arrangement of the diagram, which the extension keeps (`database-diagram-file.md` §4).

### 4.2 Layout

| Aspect | Rule |
| :--- | :--- |
| Engine | `layered` of `@mermaid-js/core` 13.0.0 (`@mermaid-js/core/layout`), MIT license, with no dependencies and no DOM use. A development dependency pinned to its exact version, since its package warns that its interface may change between builds. |
| Bundle | The package ships ES modules only. `scripts/build-diagram-layout.js` (part of `npm run compile`) bundles `layout.ts` with the engine into `out/src/diagram/webview/layout-bundle.js` with esbuild: one minified classic script (about 120 KB) that sets `globalThis.databaseDiagramLayout` (`layout`, `startWorker`, the geometry of `drawing.ts`, and `traceColumn` of `calculation-view-graph.md` §10.1), headed by the engine's license notice. |
| Algorithm | Layered, direction `LR` (a relation's source left of its target): spacing 28 between boxes of a layer, 90 between layers, 16 between lines; margin 24; head room for the marks at the ends: 22 pixels with crow's feet, 10 otherwise, at both ends of a foreign key or association with crow's feet (`heads`); routing `stepped`, `curved` or `straight` (§4.4). With cardinality as text, the engine places the text of each end beside it, clear of the boxes (`startLabel`, `endLabel`). Two relations between the same objects are two lines, and a self-reference is a loop. Labels take room on their line. The engine routes the lines around the boxes. |
| Parts | The diagram is split into its connected parts: two boxes joined by a shown relation are in one part, and so are the boxes of one group, with everything related to them (`database-diagram-file.md` §6.4). A part with a relation or a group gets the layered layout on its own. A box with neither is a part of its own, at its size. A diagram of one part is the layered layout of the whole diagram. |
| Packing | Each part takes the rectangle of its layout, with its margin of 24, so the boxes of two parts are at least 48 pixels apart. The rectangles are packed in rows: tallest first, then widest, then in graph order. The first rectangle of a row sets the row's height. Each next one goes under the last one of its column while it fits in that height, else at the top of a new column to the right. A row ends when its next column would make it wider than the row width. The row width is chosen among those that change the packing, from the widest part's width up to the width of a single row: the packing that a 16:10 screen shows largest wins (the 16:10 rectangle around it is the smallest), the narrowest one on a tie. The size of the window plays no part, so a diagram always gets the same layout. |
| Room at the ends | With the engine's own metrics (`pxProfile.engine`), the room between two line ends on one side of a box (`portPitch`) and between a box and the first bend of a line (`trackMargin`) grow to what the ends show: 20 and 30 pixels with crow's feet, 24 and 34 with texts. |
| Crowded sides | The engine spreads the ends on a side the end room apart while they fit between its corners. When more reach the side, it gives them all one place, which is then a shared end (below), with both line ends of §4.4. A box without column rows, such as an external object, is about 60 pixels tall, so a few lines fill its side. |
| Column ends | With line ends at the columns (§4.4), each end at a column is a port of the engine (`ports`): its place on the side, measured from the top of the box (`columnPort`), and the side `facing`, which the engine picks after placement: right when the other box's center is at or right of the box's center, else left. The engine orders the boxes of a layer by the places of their ports, which keeps the lines from crossing, and leaves each port square to its side. The track margin grows by the trunk length (§4.4), so that a branch runs on past the trunk with room for its mark. A self-reference and an end without columns have no port. |
| Steps at the ends | `stepped`: where a line leaves or enters a box, runs one leg, steps across by at most 10 pixels and runs on in the same direction, its end moves along the side of the box to where the line runs on, so the step goes. It moves only when it stays 12 pixels from the corners and 8 from the other ends of that side. A self-reference keeps its route, and so does an end at a column, which stays at its row. |
| Shared ends | After the steps at the ends, the ends of the lines at one place of one box are a shared end (§4.4). Each of its routes that does not leave the place along the side's normal for the trunk length gets a bend at that length (`curved` and `straight` routes, which run straight from the place), so that the routes run together there. A route that leaves along the normal but turns sooner, between close boxes of an arranged diagram (`database-diagram-file.md` §6.3), keeps its turn: the trunk is shorter there. A route leaves the trunk where it stops running with the last of the other routes of the shared end; the trunk is the routes up to where they leave it. The mark of a branch starts at the first place along it, in steps of 2 pixels from where it leaves the trunk, where the mark (the head room long and 12 pixels wide, a composition's diamond in front of it; for a view source, its arrowhead) lies on one leg, keeps 2 pixels from the other routes of the shared end and 2 pixels from the marks placed before it, the lines taken in their order: branches that run close together get their marks one after the other. With no such place, the mark starts where the branch leaves the trunk. Lines whose routes are the same from end to end (straight lines between the same two boxes) share no end: none of them leaves the others. `layout.ts` does this for both layouts, before the end texts. |
| End texts | After the packing, each text of §4.4 takes a place beside the last leg of its line, at a shared end beside the leg of its branch where its mark would start: on either side, 4 pixels from the line and from the box, moved out along the line by up to 40 pixels. Of these places it takes the one that touches the fewest boxes, then the fewest middle labels and texts placed before it, then the fewest lines (with 2 pixels of room around each), then the one closest to the box, the side the line does not turn to first winning a tie. The engine's own place keeps clear of boxes and texts but not of lines. |
| Choice | Mermaid's own engine since its version 13, which replaced the dagre and elkjs layouts of version 12. It was chosen over dagre (MIT, 51 KB): on schemas of 100 and 300 tables it routed 2 and 15 lines through other boxes where dagre routed 165 and 849, about as many crossings, 4 – 7 times as fast, in a larger area, and it draws self-references as loops. elkjs is EPL-2.0 and several times larger. |
| Thread | The page runs the bundle and creates a Web Worker from a `blob:` URL of the same text, which calls `startWorker`. When the worker cannot start or fails, the layout runs on the page. Only the result of the last request is drawn. |
| Large diagrams | For a diagram of more than 1,000 boxes (the default limit, §6), the status line reads `Laying out <n> objects…` after a turning icon (`loading`, still with `prefers-reduced-motion`), and the diagram has `aria-busy`, from the request until the diagram is drawn or the layout fails; then the status line has its usual text. A request that comes while the worker lays such a diagram out does not wait for it: that worker is ended and a new one takes the request. |
| Sizes | The page measures the texts of each box with the fonts of its styles (§4.3) before the layout. |

### 4.3 Boxes

- **Header:** a stripe in the color of the kind (§4.7), the `label` in bold, and a line of `detail`, `schema` and `namespace`, joined by ` · `. The header's tooltip is `title`.
- **Rows:** one per column: markers, name, type at the right. Markers: `PK` (`key`), `FK` (`foreignKey`), `NN` (`notNull` of a column that is no key). A key column's name is bold. The row's tooltip names the column, its type and its markers in words.
- **Rows on demand:** the rows of a box, its `▸`, `▴` and `columns not known` rows among them, are in the page only while they can be read: at a zoom of 30 % or more, and while the box is in the panel or near it. They come when the box is within half a panel of the panel's edges, and go when it is more than one and a half panels away, so that panning back and forth draws nothing again. Pan, zoom, a panel of another size and dragging boxes all count. Below 30 % (a column name is then under 4 pixels tall) a box shows its header and its empty body. The box under the pointer has its rows at every zoom, so their tooltips, hover color and clicks work everywhere. The size of a box, its `aria-label` and the ends of its lines do not depend on whether its rows are drawn.
- **Long lists:** a box with more than 12 columns shows the first 10 and a row `▸ <n> more columns`; opening it shows all and a row `▴ fewer columns`. A box whose columns are collapsed (`database-diagram-file.md` §4.1) shows its header alone.
- **System views:** many have dozens of columns, and they are what the workspace reads rather than what it defines, so a system view with columns starts with its header and a row `▸ <n> column[s]`, whatever the number. Opening it shows all and a row `▴ fewer columns`, as a long list does; closing it shows the `▸` row again.
- **Routines:** the box of a `routine` with rows (§2.2) starts closed like a system view, as a diagram of the code is about its lines: `▸ <n> parameter[s]`, `▴ fewer parameters`, for a library `▸ <n> member[s]`, `▴ fewer members`. A parameter's marker is its mode. A type wider than its row shows its end after `…`, where the name of a table type stands, and `TABLE (…)` stands for a column list; the row's tooltip has the whole type.
- **SQL built at run time:** a routine with `dynamicSql` has the mark `dynamic SQL` at the right of the detail line, a text in an outline, with the tooltip `Builds SQL at run time: the objects it uses are not all known.` An export keeps it.
- **Objects of a connected database** (`../connectivity/catalog-diagram.md` §5) that the workspace defines too have the mark `workspace` in the same place and form, after that of SQL built at run time. Its tooltip is `Defined in the workspace by <path>`.
- **Incomplete lists:** a node that is not external, with `columnsComplete` `false`, ends with `… columns not known` (`columns not known` without columns): also a system view that the catalog lists without columns. For a routine it reads `parameters` in place of `columns`.
- **Badge:** a node with `hidden > 0` shows `+<hidden>` at the right of its header; its tooltip is `Show <n> more related object[s] (E)`.
- **Marks:** external nodes have a dashed border and no stripe; system view nodes a stripe and a solid border of their own (§4.7) on the editor background, told apart from the boxes of the workspace and from external ones; `uncertain` nodes a dotted border; `context` nodes are faded; `focus` nodes have the focus border color; search matches (§4.6) the find match colors.
- Width 150 – 460 pixels, from the widest text.

### 4.4 Lines

**Style:** `hanasql.diagram.lines`, `hanasql.diagram.cardinality` and `hanasql.diagram.lineEnds` (§6) set it. The toolbar's **Lines**, **Cardinality** and **Line ends** choose another for the panel; the choice stays while the panel lives (also hidden and shown again) and gives way when the settings change.

| Lines | Drawing |
| :--- | :--- |
| `stepped` (default) | The engine's routes at right angles, on tracks of their own; straight legs, each bend rounded by up to 5 pixels. |
| `curved` | The engine's curved routes, drawn as quadratic curves through the midpoints of their legs. |
| `straight` | Straight lines from box to box, the bends of a route around a box rounded as for `stepped`. |

| `kind` | Line | Ends |
| :--- | :--- | :--- |
| `foreign-key` | solid, chart blue | the cardinality of §2.5 |
| `managed-association` | dashed `7 3`, chart purple | the cardinality of §2.5 |
| `unmanaged-association` | dotted `2 3`, chart orange | the cardinality of §2.5 |
| `view-source` | dash-dot `9 3 2 3`, thin, description color | an open chevron at the source a view reads: a dependency, not a relationship |
| `reads` | long dashes `12 4`, thin, chart green | an open chevron at the object |
| `writes` | solid, 2.5 pixels wide (3 in high-contrast themes), chart red | a filled arrowhead at the object: what changes a table stands out from what reads it |
| `calls` | dashed `4 4`, thin, `foreground` | an open chevron at the object |
| `parameter-type` | dotted `1 3`, chart yellow | an open chevron at the object |

What the rest of this section, §4.2 and `database-diagram-file.md` §6 say of a view source holds for the relations of the code too: an arrowhead, no cardinality, and both ends at the box.

**Cardinality as symbols** (`symbols`, default): a crow's foot mark in the color of the line at each end where the line meets the box, as entity-relationship diagrams draw them. A fork for a `max` over one, a bar for a `max` of one, a bar behind the fork or a second bar for a minimum of one, a circle for a minimum of zero. An absent end, or an absent minimum, draws nothing (`*`: a fork alone; `1`: a bar alone).

**Cardinality as text** (`text`): the `text` of each end, in the color of the line, beside the end.

A composition also has a filled diamond at its source, and a mark of its source end comes after it. An `uncertain` line is faded. The toolbar's relation filters show the same line samples, so a kind is told apart by its pattern, not only by its color. Hovering a line thickens it and shows its tooltip (§2.4); the hover area is 10 pixels wide and covers the whole route, its part of a trunk included. The `label` of an association or of a relation of the code sits in the middle of its line.

**Columns of a routine's lines** (§2.7), while the pointer is on one of them or on a column row:

| Pointer on | Shown |
| :--- | :--- |
| A `reads` or `writes` line | The rows of its columns in the box of the object get the hover background and a bar in the color and pattern of the kind: for the columns read a dashed one at the right edge, for those written a solid one at the left edge; both for a column that is read and written. The `▸` row of a list stands for the columns that it hides. A box without rows, as at a small zoom (§4.3), has no marks. |
| A column row | The lines of the routines that use the column, as if the pointer were on them. A line with the kind `writes` whose routine only reads this column looks like a `reads` line meanwhile, with its color, pattern and arrowhead. |

The webview asks for the columns of a line when the pointer first comes to it, and of every `reads` and `writes` line of a box when it first comes to one of its rows; the marks appear with the answer. The lines keep their ends at the box, whatever **Line ends** says: a routine may use dozens of columns of one table. An export has no marks.

**Patterns at small zooms:** below a zoom of 30 % every line and trunk is drawn solid. The gaps of a pattern are then under a pixel wide, while drawing them is most of the cost of a pan; the colors still tell the kinds apart. High-contrast themes keep the patterns at every zoom.

**Line ends:**

| Line ends | Drawing |
| :--- | :--- |
| `box` (default) | A line joins the boxes: its ends are spread along the facing sides (§4.2), and the columns it joins are in its tooltip (§2.4). When more ends reach a side than it has room for, they share one place (§4.2 Crowded sides). |
| `column` | An end with columns meets the row of its column; the ends at one row share a trunk. An end without columns meets the box as with `box`. |

With `column`:

- **Columns of an end:** `sourceColumns` at the source and `targetColumns` at the target (§2.4), those that the end's node has. A `managed-association` meets the rows of the columns it generates (`partner.ID`). Without columns, and so at the box: both ends of a `view-source` and of an `unmanaged-association` with `pairsComplete` `false`; an end whose columns the index does not know, or that its node does not have; an end at an external node, which has no columns.
- **The row:** the end meets the side of its box that faces the other box (§4.2; `database-diagram-file.md` §6.3), at the middle of the row of the first of its columns that the box shows. A composite key thus meets the row of its first shown column; its tooltip names them all. When the box shows none of them, the end meets the `▸` row of a long list or of a system view (§4.3), which stands for the columns it hides, and in a box that shows its header alone (`database-diagram-file.md` §4.1 Columns) the middle of the header. `columnPort` (`layout.ts`, pure) gives the place, measured from the top of the box.
- **Room:** a row (18 pixels) is lower than the end room that a mark takes on a side (`portPitch`, §4.2), so the ends of neighbouring rows stay at their rows, and the marks of a shared end sit on its branches.
- **Shared ends:** the ends of several lines at one place of one box share it. One trunk leaves the place along the side's normal, at least the end room long (the trunk length: 20 pixels with crow's feet, 24 with texts), and splits into a branch per relation (§4.2 Shared ends). The trunk is drawn once, each line from where its branch leaves it.
- **Branches:** each keeps the color and pattern of its kind. Its mark or text sits just after the split, on the branch, instead of at the box: the branches of one column may have different cardinalities. A view source's arrowhead sits there too, pointing to the box. The end of a line that shares its place with no other has its mark at the box.
- **Trunk:** the color and pattern of its branches when they are all of one kind, else a solid line in `foreground`, the neutral line color; faded when all its lines are `uncertain`.
- A self-reference keeps its loop at the box (§4.2).

With either line end, the ends that share one place of a crowded side (§4.2 Crowded sides) are a shared end too, drawn with the trunk, branches and marks above.

### 4.5 Updates

- The panel listens to every change of the index (`onDidChange` of the index host: a file read or removed, a build ending, the index emptied) and draws the diagram again 400 ms after the last one. A hidden panel draws it when it is shown again. A change of `hanasql.diagram.maxNodes` or of the workspace folders also draws it again.
- **View after a drawing:**

| Cause | View |
| :--- | :--- |
| A command, Whole Workspace, a filter, Reset Expansion | Fit the whole diagram. |
| Expanding a node | Center that node, keeping the zoom. |
| Showing or hiding columns: the `▸` and `▴` rows, the header of a system view, `Space`, `C` and **Columns** | Keep the toggled box where it was on the screen (below), keeping the zoom. |
| The first drawing after a diagram over its limit (§3.4), whatever the cause | Fit the whole diagram: there was no view to keep. |
| An index change, the webview shown again, any other edit of the arrangement (`database-diagram-file.md` §4) | Keep the zoom and pan. |

- **A toggled box stays in place.** A box that changes height can move when the diagram is laid out again: without positions the layout of §4.2 runs again for the whole diagram. So the webview sends, with the edit, where the top left corner of the box should be on the panel after it (`anchor` of the `edit` message), for the focused box when the edit has several, else the first: where the corner is now; but when `▴ fewer columns` closes the list, where the corner of the closed box puts its `▸` row at the place of the clicked `▴` row, so that the box stays under the pointer even when its header is above the panel, as it is after panning down a list taller than the panel. The extension sends it back as the view of the next drawing, and the webview pans so that the corner is at that point. Then, along each axis, a box that fits the panel with 8 pixels before it comes wholly into view, by the least pan; a box that does not fit, such as an opened list taller than the panel, gets its corner 8 pixels from that edge when the corner was farther in, and keeps it when the corner was nearer or outside: the opened list shows as far as the panel allows, from its header. `anchoredView` (`layout.ts`, pure) gives this view; the bundle hands it to the webview. A box that the new drawing does not show keeps the view.
- The graph is built once per state of the index (its object and `version`) and number of workspace folders.

### 4.6 Interaction

| Action | Effect |
| :--- | :--- |
| Click a header (View mode, `database-diagram-file.md` §4.1) | Shows the object's file at its name (below). A Classic object named by its file shows the start of the file. A system view, which has no file, shows all its columns or the `▸` row again, as its `▸` and `▴` rows do. So does a routine with parameters or members, 300 ms after the click: a double-click, which opens the routine, changes no rows and so adds no edit. |
| Click a column row (View mode) | Shows the file at the column's name; at the object's name when the column has no position. |
| Click a line (both modes) | Shows the declaration of the relation. |
| Double-click a box, a column row or a line (both modes) | Opens what a click shows; a double-click on a box outside its rows opens the object. |
| Click `+<n>` | Expands the node (§3.3). |
| Click `▸ … more columns` / `▸ <n> columns` / `▴ fewer columns` | Shows all columns, or the first 10 (none for a system view or a routine), and lays the diagram out again. |
| Drag | Pans; in Arrange mode a drag on a box or a group title moves it, and `Shift`+drag elsewhere draws a selection rectangle (`database-diagram-file.md` §4.1). A drag of more than 4 pixels shows and opens nothing, also when it is one press of a double-click. |
| View, Arrange, Hide, Columns, Group…, Ungroup, Auto Layout, Show Hidden, Remove Missing, Undo, Redo, Save Diagram… | `database-diagram-file.md` §4, §5. |
| Wheel | Zooms around the pointer, 5 % – 400 %. |
| Fit, `+`, `−` buttons | Fit (at most 125 %), zoom in and out by 20 %. |
| Find (`/`) | Marks the nodes whose `fullName` contains the text and centers the first; `Enter` and `Shift+Enter` go to the next and previous, `Alt+Enter` focuses the current one, `Escape` clears. The count shows `<i> of <n>` or `No match`. |
| Whole Workspace | In focus scope: shows the workspace scope. |
| Reset Expansion | Shown when some node is expanded (§3.3). |
| Lines, Cardinality, Line ends | The style of the lines (§4.4). |
| Export… | §5. |

**Show and open**, as the Explorer does with a single and a double click. Both use the other editor group than the panel's.

| | Editor | Focus |
| :--- | :--- | :--- |
| Show: a click | A preview editor when `workbench.editor.enablePreview` is on (VS Code's default), which the next one shown replaces; a kept editor when it is off. | Stays in the diagram, so the keys and the next click go on there. |
| Open: a double-click, `Enter` on a box | A kept editor: an editor shown in preview before is kept. | Moves to the editor. |

The second click of a double-click shows nothing again. The `open` and `openEdge` messages of the webview carry `preview`: `true` to show, `false` to open.

**Text selection.** A press on a text selection starts the browser's drag of that text, which cancels the pointer (`pointercancel`) and with it the drag of the diagram. So no text selection of the page takes part in a drag:

- A press of the main button on the diagram clears the page's text selection, and the diagram cancels `dragstart`. A drag then pans, moves boxes or draws the rectangle, whatever was selected before.
- The page's text (the toolbar's labels, the diagram) is not selectable, except the status line, whose messages and setting names can be copied, and the text fields of the toolbar: `Ctrl`/`Cmd`+`A` in one selects its text.
- `Ctrl`/`Cmd`+`A` selects text only in a text field of the toolbar. On the diagram it does nothing in View mode and selects the boxes in Arrange mode (`database-diagram-file.md` §4.1); with the focus elsewhere, such as on a button, it does nothing. The page cancels the key press and also stops its propagation: VS Code listens for keys on the webview's window and runs its own Select All on the page, whether or not the event was cancelled.
- A pan that the browser cancels all the same stays where it got to; a cancelled move is undone (`database-diagram-file.md` §4.1).

**Keyboard**, in the diagram: every box takes focus (`Tab`). `Arrow` keys move the focus to the nearest box in that direction (the box ahead with the least distance along plus twice the distance across), and pan it into view. `Enter` opens the object and focuses its editor, `Space` shows all columns of a long list or of a system view, or the rows of §4.3 again, `E` expands the node. `+` or `=`, `-` and `0` zoom and fit. A box has an `aria-label` with its full name, details, column count and hidden neighbours; the diagram describes these keys to screen readers.

### 4.7 Themes

Only VS Code theme colors: `editor-background`, `foreground`, `descriptionForeground`, `editorWidget-background` and `-border`, `focusBorder`, the `charts-*` colors (kinds: table blue, view green, table type yellow, table function purple, routine orange), `descriptionForeground` for the stripe and border of a system view (in high-contrast themes its border is `contrastBorder`, as every border), `badge-*`, `list-hoverBackground`, `editor-findMatch*`, `editorWarning-foreground` (missing objects of a diagram file), and the `input-*`, `button-*` and `checkbox-*` colors of the toolbar. The icons of the toolbar (§4.8) are drawn in the text color of their button. High-contrast themes (`vscode-high-contrast`, `vscode-high-contrast-light`) draw borders in `contrastBorder` and lines 2 pixels wide, the focused box in `contrastActiveBorder`, and the toolbar's buttons with a `contrastBorder` border and a `contrastActiveBorder` outline on hover and on the pressed mode. A disabled button of the toolbar is drawn at 40 % opacity, with no hover background or outline. The diagram's look is the extension's own: no shape, icon or color scheme of another diagram tool; the toolbar's icons are those of VS Code (§4.8).

### 4.8 Toolbar

> Source: `@vscode/codicons@0.0.46-24` (npm): `dist/codicon.css`, `dist/codicon.ttf`, `LICENSE`, `LICENSE-CODE`

**Icons:** the Codicons of `@vscode/codicons`, the icon font of VS Code, pinned to its exact version: a dependency of the extension whose `dist/codicon.css`, `dist/codicon.ttf`, `LICENSE` (CC BY 4.0, the icons) and `LICENSE-CODE` (MIT, the style sheet) ship in the package, unchanged. The README credits them. An icon is a `<span class="codicon codicon-<name>" aria-hidden="true">` inside its button.

**Buttons:** an action that an icon names without doubt shows its icon alone; its `aria-label` is its name, and its tooltip (`title`) says what it does, with its key when it has one. The other buttons show an icon and their words, which are their name.

| Button | Icon | Shows | `aria-label` | Tooltip |
| :--- | :--- | :--- | :--- | :--- |
| Whole Workspace; for a connected database Whole Schema | `root-folder` | icon and words | — | — |
| Reset Expansion | `collapse-all` | icon and words | — | — |
| Refresh, only for a connected database | `refresh` | icon | `Refresh` | `Read the catalog of the database again` |
| Fit | `screen-full` | icon | `Fit` | `Fit the diagram to the window (0)` |
| Zoom In | `zoom-in` | icon | `Zoom in` | `Zoom in (+)` |
| Zoom Out | `zoom-out` | icon | `Zoom out` | `Zoom out (-)` |
| Export… | `export` | icon | `Export…` | `Export the diagram as SVG, PNG, Mermaid or Markdown` |
| View, Arrange | `inspect`, `move` | icon and words | — | what the mouse does in the mode (`database-diagram-file.md` §4.1) |
| Undo, Redo | `discard`, `redo` | icon; disabled while it cannot act (`database-diagram-file.md` §4.4) | `Undo`, `Redo` | `Undo (Ctrl+Z)`, `Redo (Ctrl+Shift+Z)` |
| Save Diagram… | `save` | icon | `Save Diagram…` | `Save the diagram in a file of the workspace` |
| Auto Layout | `type-hierarchy-sub` | icon; disabled while no box has a position (`database-diagram-file.md` §4.1) | `Auto Layout` | that the positions are dropped and Undo brings them back; while disabled, `No box has a position: the automatic layout already places them all.` |
| Show Hidden (n) | `eye` | icon and words | — | — |
| Remove Missing (n) | `clear-all` | icon and words | — | `Remove the saved objects that the workspace no longer has` |
| Hide | `eye-closed` | icon | `Hide` | `Hide the selected objects (Delete)` |
| Columns | `fold` | icon and words | — | `Collapse or show the columns (C)` |
| Group…, Ungroup | `group-by-ref-type`, `ungroup-by-ref-type` | icon and words | — | `Put the selected objects in a group (G)`, `Take the selected objects out of their groups (Shift+G)` |
| Show All `<count>` | `expand-all` | icon and words, in the status line (§3.4) | — | that it shows every match until the diagram is closed, and that a large diagram takes longer |
| Change the Limit | `settings-gear` | icon and words, in the status line (§3.4) | — | `Open the setting hanasql.diagram.maxNodes` |

The two buttons of the status line show only while the diagram is over its limit. **Show All** gives the focus to the diagram, as its button goes. An icon button is square, as tall as the buttons with words. A word button's count (`(n)`) changes its words, not its icon.

**Narrow panels:** the groups of the toolbar wrap into more rows, and a group that is wider than the panel, such as the checkboxes under **Relations**, wraps its own content. No filter or button leaves the panel at its right edge.

---

## 5. Export

The toolbar's **Export…** asks for a file with a save dialog (default `database-diagram.svg` in the first workspace folder, `saveLabel` `Export`) that offers one file type per format, and the extension of the chosen file picks the format. A new format is one more file type, not another button. The export writes the file and reports `Exported the diagram to <file name>.`. It holds what the diagram shows (§3), not the whole index.

| File type of the dialog | Extensions | Format |
| :--- | :--- | :--- |
| `SVG` | `.svg` | §5.1 |
| `PNG` | `.png` | §5.3 |
| `Mermaid` | `.mmd` | §5.2 |
| `Markdown with Mermaid` | `.md`, `.markdown` | §5.2, in a `mermaid` code fence |

`exportFormat(path)` gives the format of a chosen path by its extension, in any letter case. A path with none of these extensions, which a dialog without file types may give, gets `.svg` and the SVG: `diagram` → `diagram.svg`, `diagram.txt` → `diagram.txt.svg`.

The webview sends the SVG with the request (`export`), with its width and height, as only it can draw it; the extension writes the Mermaid text from the diagram it holds. For a PNG the extension sends the SVG back with the size of the image (`png`), and the webview answers with the image's bytes (`png`), as only it has a canvas.

JPEG, WebP and PDF are not offered: JPEG blurs text and thin lines, and none of them shows a diagram better than PNG.

### 5.1 SVG

A standalone SVG document of the whole diagram, whatever the zoom and pan: `viewBox` the layout's size, a background rectangle in the editor background color, and the computed colors, line patterns and fonts of the current theme as presentation attributes: on the root all of them, on any other element those that differ from what it inherits from its parent (`opacity`, which is not inherited, when it is not `1`). Every box has its rows and every line its pattern, also those that the panel does not draw at its zoom and pan (§4.3, §4.4). Tooltips (`title`) keep their text and get none. Hit areas, expand badges, search marks, classes, `tabindex` and ARIA attributes are left out. Markers stay.

### 5.2 Mermaid

> Source: mermaid@13.0.0 (npm): `dist/chunks/diagram-er-language.mjs` and `dist/chunks/chunk-U5SHPE4T.mjs` § `erDiagram` tokens (entity names, `[` alias `]`, attribute words, keys, comments, cardinalities, lines)

`diagramToMermaid(diagram, columns)` writes Mermaid `erDiagram` text; `columns` is the choice of each box (`database-diagram-file.md` §2.1 `columns`). A Markdown file gets the text in a `mermaid` code fence. The text keeps to syntax that older Mermaid releases read too: no subgraphs, styles or direction.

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
| Entity | One per node, in the order of the diagram. A node without columns is the bare `id` with its alias, and so is a system view whose box does not show all its columns (§4.3): the text holds the columns the picture shows. |
| `type` | The column type without white space, every character outside `A-Z a-z 0-9 _ ( ) [ ] -` as `_` (`DECIMAL(15, 2)` → `DECIMAL(15_2)`); `unknown` for `''`; `_` in front when it starts with no letter or `_`. |
| `name` | The column name likewise, outside `A-Z a-z 0-9 _ -` (`partner.ID` → `partner_ID`). |
| Routines | The rows of §2.2 are the attributes, whether the box shows them or not, as for a table with a long list. |
| Keys | `PK` for `key`, `FK` for `foreignKey`, both as `PK, FK`. |
| `comment` | Joined by a semicolon and a space: the name as written when `name` differs, the type as written when `type` differs, `NOT NULL` for `notNull` without `key`, the `mode` of a parameter. Absent when empty. |
| Text | In aliases, comments and labels `"` becomes `'` and line breaks a space. |

| Edge `kind` | `left` | `line` | `right` | `label` |
| :--- | :--- | :--- | :--- | :--- |
| `foreign-key`, `managed-association`, `unmanaged-association` | the source end of §2.5: `\|o` (max 1), `\|\|` (1..1), `}o` (many), `}\|` (1..many); an absent end `}o` | `--` (identifying, Mermaid's solid line) for an `identifying` relation or a composition, else `..` | the target end, mirrored: `o\|`, `\|\|`, `o{`, `\|{`; an absent end `o{` | `name`, else `foreign key` or `association` |
| `view-source` | `}o` | `..` | `o{` | `reads` |
| `reads`, `writes`, `calls`, `parameter-type` | `}o` | `..` | `o{` | the `label` of the line: `reads, writes` |

Mermaid needs a mark at each end, so an end or a minimum that §2.5 leaves absent is written as zero or more, and a missing minimum as `0`.

A relationship leads from the source's `id` to the target's. Mermaid cannot place a line end at a column, so the text is the same for both line ends of §4.4.

### 5.3 PNG

The SVG of §5.1, drawn on a canvas, for the places that take images only: chats, tickets, slides, wikis.

| Aspect | Rule |
| :--- | :--- |
| Scale | Twice the size of the SVG (`PNG_SCALE`), for sharp text on high-density screens and when zoomed. |
| Limits | At most 16384 pixels a side (`PNG_MAX_SIDE`) and 32 megapixels in all, 2²⁵ (`PNG_MAX_PIXELS`): a canvas much larger fails to draw or to encode, and the image takes 4 bytes a pixel while it is drawn. A diagram that would exceed them is drawn at the largest scale that fits, below 2 and, for a very large diagram, below 1. |
| Size | `pngSize(width, height)` gives the scale and the image's width and height: each the SVG's times the scale, rounded down, at least 1. |
| Background | The editor background color of the current theme: the background rectangle of the SVG, and the canvas filled with it first. |
| Drawing | The webview loads the SVG into an image from a `data:` URL, draws it on a canvas of the image's size and encodes it with `toBlob('image/png')`. An SVG without `foreignObject` leaves the canvas readable; the texts keep the fonts the SVG names, which are those of the system. |
| Message | `Exported the diagram to <file name>.`; below scale 1 `Exported the diagram to <file name> at <n> % of its size, the largest image that a canvas holds.`, `<n>` the scale in percent, rounded down. |
| Failure | When the webview is not drawn yet, cannot draw the image or does not answer within 30 seconds, the export writes nothing and warns `The diagram could not be drawn as PNG.` |

---

## 6. Settings

| Setting | Type | Default | Meaning |
| :--- | :--- | :--- | :--- |
| `hanasql.diagram.lines` | `stepped` \| `curved` \| `straight` | `stepped` | How the lines run (§4.4). |
| `hanasql.diagram.cardinality` | `symbols` \| `text` | `symbols` | Crow's foot marks or texts at the ends of foreign keys and associations (§2.5, §4.4). |
| `hanasql.diagram.lineEnds` | `box` \| `column` | `box` | Where the lines meet their boxes: anywhere on the facing side, or at the rows of the columns they join (§4.4). |
| `hanasql.diagram.maxNodes` | `Number` (≥ 1) | `1000` | The most nodes one diagram shows (§3.4). Up to about 2,000 is practical (below). |

**Measured** for the default and the practical size: the time from the diagram's message to its first painting, in the page of §4.1 in headless Microsoft Edge 159 on an AMD Ryzen 7 7840HS, stepped lines with symbols and box ends. The workspaces are generated: four tables to each view, 3 to 19 columns a table, foreign keys to earlier tables, a few of which most of them reference, 1.3 relations an object; in modules of 40 objects that are not related to each other, or with relations across the whole workspace. Median of three runs, one run from 5,000 objects on; the zoom and pan steps with the whole diagram, or as much of it as the smallest zoom of Fit shows, in view. The zoom steps at 100 % take as long.

| Objects | Modules: layout | Modules: in all | Connected: layout | Connected: in all | Each zoom step | Each pan step |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 300 | 0.06 s | 0.1 s | 0.1 s | 0.1 s | 0.02 s | 0.01 s |
| 1,000 | 0.1 s | 0.3 s | 0.3 s | 0.5 s | 0.05 s | 0.01 s |
| 2,000 | 0.3 s | 0.5 s | 0.6 s | 0.9 s | 0.1 s | 0.01 s |
| 5,000 | 0.7 s | 1.5 s | 2.6 s | 3.3 s | 0.2 s | 0.03 s |

- **Default 1,000:** drawn in half a second, with a twentieth of a second for each zoom step; arranged (`database-diagram-file.md` §6) in 0.7 seconds. Beyond it the busy state of §4.2 shows, and a larger diagram is a choice of the user.
- **Practical size 2,000:** drawn in under a second, with a tenth of a second for each zoom step; arranged in 2.3 seconds. Beyond it a zoom step lags.

The diagram also needs `hanasql.sql.workspaceIndex` (`workspace-index.md` §4.3); `hanasql.sql.enableIntelliSense` does not matter.

---

## 7. Module Boundaries

| Module | Imports | Exports |
| :--- | :--- | :--- |
| `database-diagram.ts` | the index (pure) | `schemaGraph` (its option `catalog` gives the objects of a connected database their `detail` and the path of their workspace file), `selectDiagram`, `diagramFolders`, `nodesOfFile`, `diagramToMermaid`, `exportFormat`, `pngSize`, `cardinalityText`, `outsideWorkspace` (a system view or external node), `isCodeRelation`, `kindsForFocus` (the object kinds of Show in Database Diagram, §1); the model types; `NODE_KINDS`, `DEFAULT_NODE_KINDS`, `RELATION_KINDS`, `DEFAULT_MAX_NODES`, `PNG_SCALE`, `PNG_MAX_SIDE`, `PNG_MAX_PIXELS` |
| `line-columns.ts` | `src/sql/routine-columns.ts` (pure) | `lineColumns`, `LineColumns` (§2.7) |
| `layout.ts` | `route.ts`, `upward.ts` (pure) | `computeLayout(engine, input)`, `startLayoutWorker`, `boxFrames`, `pickBoxes` (`database-diagram-file.md` §4.1), `anchoredView` (§4.5), `columnPort` (§4.4), the types of `LayoutModule`; the engine comes from the caller: the bundle, or the tests. `direction`, `rankGap` and `screen` of its input are for `calculation-view-graph.md` §4 |
| `drawing.ts` | types only (pure) | `corners`, `legsPath` (§4.4), `fittedView`, `zoomedView` (§4.5), `nearestBox` (§4.6): the geometry that this webview shares with that of `calculation-view-graph.md`. The bundle hands it to both |
| `scripts/build-diagram-layout.js` | esbuild, `@mermaid-js/core` (development) | `out/src/diagram/webview/layout-bundle.js` |
| `page.ts` | `database-diagram.ts` (pure) | `diagramPage({ cspSource, nonce, resource, connection? })`: the HTML of §4.1 and the toolbar of §4.8; `pageHead`, `pageNonce`, `iconButton`, also for `calculation-view-graph.md` §5; `LAYOUT_PATH`, `CODICONS_PATH`, `DIAGRAM_ICON` (the light and dark tab icons) |
| `protocol.ts` | types only | `ToWebview`, `FromWebview`, `DiagramFilter` |
| `webview/diagram-view.ts` | types only; runs in the webview | — |
| `vscode-diagram.ts` | `vscode`, the index host | `registerDatabaseDiagram`, the command IDs; `DiagramView` and `MemoryDiagramView`, which the panel of `../connectivity/catalog-diagram.md` extends; `panelMessage`, which hands the panel a message as its webview sends it, with the file an export writes in place of the save dialog, and `onDiagramMessage`, which reports every message a diagram view sends its webview, with the view's mode (the host tests) |
| `src/sql/vscode-schema-index.ts` | `vscode` | `onDidChange` (§4.5), besides `workspace-index.md` §7 |

---

## 8. Out of Scope

- Arranging a diagram and saving it in a file: `database-diagram-file.md`.
- Diagrams of a connected database: `../connectivity/catalog-diagram.md`.
- Editing database objects from the diagram.
- A bracket along the rows of a composite key: its end meets the row of its first shown column (§4.4).
- A choice of direction, such as top to bottom. With the parts packed (§4.2) it would matter only for long chains of views, and it would need its own room at the line ends and its own placing of new boxes (`database-diagram-file.md` §6.2).
- Wrapping a layer of many boxes, such as the tables that all reference one table: it stays one tall layer.
- The relations that the index does not hold (`workspace-index.md` §8): `ALTER TABLE ... ADD FOREIGN KEY`, those of CDS extensions, the objects that a calculation view names beyond its data sources and shared dimensions, the objects of SQL that a routine builds at run time.
- Triggers, sequences and synonyms as boxes, and the sequences that a routine uses.
- The lineage of a column through the body of a routine: which column of one table ends up in which of another. Line ends at the rows of the columns that a routine uses, of its parameters, or of a library's members.

---

## 9. Tests

`test/database-diagram.test.ts`, without VS Code, on the projects of `test/fixtures/database-diagram/`:

- **Graph:** the nodes of each kind and `detail` of §2.1, a script copy of an artifact left out, a table of a script, a table function only as the source of a view; columns with types, `PK`, `FK`, `NN` and incomplete lists; every external case of §2.3 (another container, the table of a constraint, an unresolved synonym, `_SYS_BIC`, a system view's name while the index has no catalog lookup); system views (§2.6): a view over a `SYS` view, a bare name, a name through `PUBLIC` and through a synonym give one system view node with the catalog's columns and the synonym in the edge's tooltip, a bare name with `hanasql.sql.systemObjects` `qualified` stays external, target platform sets with different columns, a view that the catalog lists without columns, a workspace object of the name first; one edge per relation of each kind with its label, columns, cardinality and tooltip, through a synonym, and an uncertain one; the dimension views of a star join, one used twice, one through a synonym and one that is external; `pairsComplete` of an unmanaged association whose condition is more than equal columns; the ends of §2.5 for each row of its table (nullable and `NOT NULL` columns, a unique and a primary key, an identifying key, SQL of a table and a view with `ONE` / `MANY` and without, which gives `*` and `1` in the tooltip, too, CDS without brackets, with a minimum, a `key` association and a source maximum) and the end texts. XS Classic: key-value tables without foreign keys, a Classic view's sources, an `.hdbdd` association.
- **Graph of the code:** a procedure, a library, a scalar and a table function with their `detail`; a table function that no view reads is `codeOnly`; parameters and public members as rows, an incomplete parameter list; the mark of SQL built at run time; one edge per relation kind with its label, tooltip and place, none for a sequence; an edge through a synonym, to a system view, and to an external object of each note; one edge for an object named in two ways; the nodes and edges of the data model come first, unchanged; no node and no edge for a script copy that an artifact hides.
- **Columns of the lines** (§2.7): each line of its table; one and several columns, a list of 13 and a longer one; a routine that names a table directly and through a synonym; the reads of a line that only writes; a line with **Writes** unchecked.
- **Selection of the code:** **Routines** unchecked by default, with no table function of the code and no relation of the code; the relation filters with **Routines** checked; one line for an object that a routine reads and writes, and what it is with one of the two unchecked; routines counted in the limit; focus on a routine and the kinds that Show in Database Diagram checks; expanding a table with **Routines** unchecked and checked.
- **Selection:** the folder, name, kind and relation filters; focus with its neighbours; expansion in focus and workspace scope, expansions of expanded neighbours, `context`, `hidden`; external and system view neighbours; the System views filter alone, with expansion and in focus scope; the limit with and without external and system view nodes, and none (`database-diagram-file.md` §9); edges whose end is hidden.
- **Layout:** `computeLayout` with the engine places every box without overlap, left to right along each relation, and routes every line, also a self-reference and two relations between the same objects, with each routing; places the texts of both ends beside their ends, outside the boxes, and leaves room for marks at both ends. Parts (§4.2): boxes without relations fill rows rather than one column, about as wide as tall; unrelated parts sit side by side, 48 pixels apart or more, with their lines inside their own rectangle; a group and the boxes related to it stay one part inside its frame; a diagram of one part gets the engine's layout unchanged; the same input gives the same layout. On both fixture projects together, with the room of texts: no end text touches a line, a box or another text, with each routing; the ends on one side of a box are as far apart as the room asks; no stepped line keeps a step of up to 10 pixels next to an end, and every end stays clear of the corners of its box. Line ends at the columns (§4.4), with each routing: an end of each relation kind meets its column's row at both the source and the target, on the side that faces the other box; three relations at one column share one trunk at least the end room long, drawn once, and split into branches whose marks keep apart from each other and clear of the other lines; with forty lines at one column, each mark takes the first place along its branch that is clear; two relations between the same columns split at both ends; a view source and an external node stay at the box; a self-reference keeps its loop; without column ends the layout is what it was. Crowded sides, with each routing and both line ends: six lines into a box 60 pixels tall share one trunk, with their marks and a view source's arrowhead apart and clear of the other lines; three lines into it keep their own places. `columnPort`: the row of the first shown column of a composite key, the `▸` row for a column that a long list or a system view hides, the header of a box that shows its header alone, none for a column the box does not have. The shipped bundle starts with the engine's license notice, holds no module syntax, and lays a diagram out in a context of its own.
- **View after a column toggle** (§4.5): `anchoredView` puts the corner back at its point when the box moved, at the same zoom; pans up by what an opened box lacks below, and left by what it lacks on the right; brings a box that fits but whose corner is outside the panel wholly into view; puts the corner of a box that does not fit 8 pixels from the edge, or leaves it when it is nearer or outside; and keeps a box that fits where it is. The bundle hands it over.
- **Mermaid:** the whole text of a small diagram; ids, aliases and repeated ids; types, names, keys and comments; every row of the relationship table, an identifying one-to-one foreign key included; a system view bare until its box shows all its columns; a procedure with its parameters and modes, and the lines of the code with their labels.
- **Export:** `exportFormat` for each extension of §5 in any letter case, and for a path without one or with another. `pngSize` (§5.3): twice the size of a small diagram; a wide, a tall and a large one scaled down within the limits; an empty one 1 by 1. A diagram of 300 related objects laid out by the engine exports within the limits: 30 packed parts larger than the SVG, a tree with one tall layer smaller.
- **Page:** the CSP of §4.1, the style sheets and scripts in order with the nonce, the Lines, Cardinality and Line ends choices, a checkbox per kind in the order of §3.2 with the swatch of its boxes (System views among them), the style sheet's own stripe and border for system views, **Routines** alone unchecked, a swatch of its own per relation kind, and every file the page loads present and in the package allow list, with the library's license. The toolbar of §4.8: every button has its icon; an icon button has an `aria-label` and a tooltip and no words; a word button's icon is `aria-hidden`; the icon font, its two licenses and the package's `package.json` are present and in the allow list, at the version `package.json` pins. The style sheet lets the toolbar and its groups wrap. The tab icons: both present and in the allow list, the dark one the light one with the dark colors of `scripts/build-icons.js`.
- **Webview script:** the compiled scripts contain no `require`.
- **Text selection** (§4.6): the style sheet makes the page's text not selectable, and the status line and the text fields selectable. `test/diagram-view.test.ts` runs the compiled webview script on a small stand-in for the page: a press of the main button clears the text selection, `dragstart` is cancelled, `Ctrl`/`Cmd`+`A` is cancelled and does not reach the window in both modes, selects the boxes in Arrange mode alone, and is left to a focused text field, and a cancelled pan stays.
- **Rows and patterns on demand** (§4.3, §4.4, §5.1), in the same file: a box gets its rows when it comes near the panel, also in a panel made larger and when it is dragged there, and loses them when it is far off; none has them below the zoom limit but the box under the pointer, whose rows have their tooltips and clicks; the lines lose their patterns below the limit and get them back above it, and the style sheet excepts high-contrast themes; an export at a small and a large zoom has every row and pattern, and the drawing is afterwards as it was.
- **Routines** (§3.2, §4.3, §4.6), in the same file: a closed box with its `▸` row, opened by its header after the time of a double-click, and left alone by a double-click, which opens the file; the words of its rows, the modes, a long type and the mark of SQL built at run time; the arrowheads and labels of the lines; the checkboxes of the code's relations disabled while **Routines** is unchecked, and sent all the same.
- **Columns of a routine's lines** (§4.4), in the same file: a line asks for its columns once, and again after another diagram; the marks of the rows read, written and both, and of the `▸` row; none at a small zoom, until the box gets its rows; the tooltip with the columns; a column row with the lines that read and write it, and the look of a writing line that only reads it; nothing stays when the pointer leaves, and an export has no marks.
- **Limit and busy state** (§3.4, §4.2), in the same file: the two buttons show only while the diagram is over its limit, with the count, and post `showAll` and `changeLimit`; a diagram of 1,001 objects has the busy state until it is drawn or its layout fails, one of 1,000 has none; a diagram that comes meanwhile ends the running layout of a large one, but not of a small one.

`test/host/database-diagram.test.ts`, in a VS Code extension host: Open Database Diagram returns the fixture workspace's tables, views and relations, and files added to the index are in the next diagram (the case builds the index again: the watcher is the index's to test); the Explorer folder argument sets the folder filter; Show in Database Diagram returns the object at the cursor of an editor with its neighbours, and every object of an Explorer file; on a procedure it checks **Routines** and returns the procedure with the objects it uses, and the message `columns` for its lines is answered with their columns, also of a file that is not saved; the index setting turned off gives no diagram. Show and open (§4.6), on two tables of its own: `open` and `openEdge` with `preview` `true` show the file in a preview editor of the other group, at the column or the declaration, while the panel stays active; `open` with `preview` `false` keeps that editor, at the name, and focuses it. The case deletes its tables through a workspace edit, which closes their documents at once. Export (§5): the panel writes the SVG it is sent to a `.svg` file, the Mermaid text to a `.mmd` file, and the text in a `mermaid` code fence to a `.md` file; the webview of the panel draws a `.png` file that starts with the PNG signature and is twice the size of the SVG, or within the limits for an SVG too wide for that. A column edit with an `anchor` gives the next diagram that view, and the drawing after it keeps the view (§4.5). The limit (§3.4), set to 2: `showAll` gives every match, fitted, also after a filter change and an index change; the saved file does not hold it, and its editor and the next panel are over the limit again; a higher limit gives the diagram, fitted; `changeLimit` opens the Settings editor. The cases create their own files and leave no workspace file open: the other host tests list the objects and open documents of the workspace.
