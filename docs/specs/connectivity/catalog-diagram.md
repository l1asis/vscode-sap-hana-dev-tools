# Database Diagram of the Connected Database (`catalog-diagram.md`)

**Status:** Active
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** `src/connectivity/catalog.ts` (queries), `src/connectivity/catalog-diagram.ts` (graph), `src/connectivity/vscode-catalog-diagram.ts` (command, panel)
**Tests:** `test/catalog-diagram.test.ts`, `test/host/catalog-diagram.test.ts`, `test/live/live.test.ts` (`live-access.md` §6)

The database diagram (`../diagnostics/database-diagram.md`) of the objects that a database has, drawn from its catalog (`catalog.md`) instead of the files of the workspace. Nodes, lines, filters, arrangement and exports are the same. This file has what differs. Only metadata is read, and nothing is changed.

---

## 1. Command

| Command | Title | On |
| :--- | :--- | :--- |
| `hanasql.showCatalogInDiagram` | Show in Database Diagram | In **Catalog**: a schema, a table, a view, a table type, a procedure, a function, a library, a synonym |

| On | The diagram shows |
| :--- | :--- |
| A schema | Its objects. The filter of the schema in the view (`catalog.md` §1.2) becomes the name filter of the toolbar |
| An object | The object and its neighbours, as Show in Database Diagram of the workspace (`../diagnostics/database-diagram.md` §1, §3.1). A routine checks **Routines** |
| A synonym | The object that it stands for, also over other synonyms. When it is a sequence, is in another database, or the user does not see it, a message says so, and no panel opens |

- **Panel:** one for each window, next to the one of the workspace, so that both can be compared. The command replaces what it shows and keeps the kind and relation filters. Its title is `Database Diagram: <schema or object> · <connection>`.
- It works without the workspace index (`hanasql.sql.workspaceIndex`). Only the marks of §5 are then missing.

---

## 2. Queries

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "OBJECT_DEPENDENCIES System View", "REFERENTIAL_CONSTRAINTS System View", "ASSOCIATIONS System View", "PROCEDURES System View", "FUNCTIONS System View", "LIBRARIES System View" § Structure
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the topics with the same titles § Structure

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`. Both guides have every view and column of this section.

| Read | From | When |
| :--- | :--- | :--- |
| The number of objects, then the objects | The views of `catalog.md` §1, with the conditions below | A schema |
| What uses what | `OBJECT_DEPENDENCIES` with `DEPENDENCY_TYPE = 1` (direct), by the base and by the dependent object | For each object that the diagram shows |
| Foreign keys | `REFERENTIAL_CONSTRAINTS`, by the table and by the referenced table | as above |
| Associations | `ASSOCIATIONS`, by the object and by the target | as above |
| The neighbours that these name | The views of `catalog.md` §1, by schema and name | as above |
| Columns, keys, parameters, members | The views of `editor-catalog.md` §3 | as above, at the end |
| The text of a routine, `DEFAULT_SCHEMA_NAME`, `READ_ONLY` | `PROCEDURES`, `FUNCTIONS`, `LIBRARIES`. Only `PROCEDURES` has `READ_ONLY` | For each routine that the diagram shows, and for its neighbours when **Reads** or **Writes** alone is checked |

**Objects of a schema:** those of the checked kinds (§3.1) whose name fits the name filter, which is that of `catalog.md` §1.2: `*` stands for any characters. Left out are the helper views of a modeled view: `VIEW_TYPE = 'HIERARCHY'`, and in `_SYS_BIC` a name with more parts than `<package>/<view>`, such as `<package>/<view>/olap`. Without **Routines**, table functions do not count, because only the views tell which of them belong to the data model.

**Large schemas:** when the number of objects is over the limit (`hanasql.diagram.maxNodes`), nothing else is read, and the diagram offers **Show All** and **Change the Limit** (`../diagnostics/database-diagram.md` §3.4). Otherwise the names go to the database in parts of 500, those of the texts in parts of 100. Each part is a use of its own of the session (`catalog.md` §4.1), so that the limit of 60 seconds counts for each, and other features get their turn.

**When it is read:** what was read is kept until **Refresh**, another command, or the end of the panel. A filter, an expansion or Undo reads only what is missing. A newer request ends an older one after its current part. The status line says what is read: `Reading the catalog of <connection>…`, later with the number of objects.

**Lengths of lists:** the database compiles a statement again for each new number of parameters, which takes over a second for the query that looks names up. A list therefore has 1, 5, 25, 100 or 500 values, and repeats its last one to fill up.

On SAP HANA 2.0 SPS 08 with 50 milliseconds for a round trip, a small schema took 1 to 3 seconds. `SYS`, with 614 views and 9,343 columns, took 6 seconds, and 10 to 15 the first time.

### 2.1 Privileges

As in `catalog.md` §1.1: every user may read these views, and the database leaves out what the user may not see. On SAP HANA 2.0 SPS 08 (2.00.089.06):

| A user | Gets |
| :--- | :--- |
| With `CATALOG READ` | Everything |
| With privileges for some objects | The dependencies between objects that the user sees. A foreign key to a table that the user does not see is missing. An association has the name of its target all the same |
| With `EXECUTE` alone on a routine, or the application user of an HDI container | No text of the routine (§3.3) |

### 2.2 What the views have

On SAP HANA 2.0 SPS 08:

- **`OBJECT_DEPENDENCIES`** lists a synonym and the object behind it, both as direct. It does not say whether a routine reads, writes or only names an object. The targets of associations are missing, as are the objects of a static `EXEC '<sql>'` and those of the body of a library for the procedure that calls it. Dependents can also be triggers, synonyms and internal objects, which are left out. The type of a table type is `TABLE`.
- **`ASSOCIATIONS`** has those of SQL and those of CDS in HDI, managed ones included. **CDS in XS Classic leaves no row**, so its associations are not in the diagram; the views over its entities are.
- **`JOIN_CARDINALITY`** is always set. An association that was written without one has `MANY TO ONE`, the default of the workspace diagram, too (`../diagnostics/database-diagram.md` §2.5).

---

## 3. Graph

`CatalogGraph` puts the objects into a `SchemaIndex`, with the mapping of `catalog.md` §2, and gives them relations. `schemaGraph` and `selectDiagram` then work as for the workspace. The objects and their relations are in the order of schemas and names, so that the layout does not depend on the order in which they were read.

### 3.1 Nodes

| Node `kind` | Catalog | `detail` |
| :--- | :--- | :--- |
| `table` | `TABLE_TYPE` `VIRTUAL` | `virtual table` |
| | any other | `table` |
| `view` | `VIEW_TYPE` `CALC` | `calculation view` |
| | `JOIN`, `OLAP` `[XSC]` | `attribute view`, `analytic view` |
| | any other | `view` |
| `tableType` | | `table type` |
| `function` | `FUNCTION_USAGE_TYPE` `TABLE` | `table function` |
| `routine` | procedure, library, any other function | `procedure`, `library`, `scalar function` |
| `systemView` | A table or view of `SYS` and `_SYS_STATISTICS` next to another object. Its columns come from the reference catalogs (`../diagnostics/sql-intellisense.md` §7.3), when they have it | `system view` |
| `external` | A name that the catalog does not have for the user: in another database, or not visible | `not in the catalog`, or `synonym` |

- A diagram of an object or schema of `SYS` has its views as ordinary nodes.
- A `systemView` node next to other objects is not asked for the objects that use it, which can be thousands.
- A dependency on a helper view (§2) is one on its modeled view.
- The tooltip of a box has the connection in place of the path.
- A table that takes new columns (`HAS_SCHEMA_FLEXIBILITY`) has `columnsComplete` `false`.

### 3.2 Relations of the data model

| `kind` | From |
| :--- | :--- |
| `foreign-key` | `REFERENTIAL_CONSTRAINTS` (`catalog.md` §2) |
| `unmanaged-association` | `ASSOCIATIONS`. `JOIN_CONDITION` and `DEFAULT_FILTER` are read as those of `WITH ASSOCIATIONS` in SQL (`../diagnostics/workspace-index.md` §2.8), and `JOIN_CARDINALITY` gives both ends |
| `managed-association` | The same, when each source column of the condition is `<association>.<target column>`: the columns that CDS generates |
| `view-source` | A dependency of a view on a table, view or table function. Those on routines and types are left out, as in the workspace |

**Synonyms:** a relation leads to the synonym, and the object behind it in the same dependencies is left out. The line then goes to that object, and its tooltip names the synonym.

### 3.3 Relations of the code

**With the text of the routine**, the relations are those that `../diagnostics/workspace-index.md` §2.14 reads from it, with their places. Each name is matched to an object:

1. A name with a schema: this object.
2. A name without one: the dependency with this name, first in `DEFAULT_SCHEMA_NAME`, then in the schema of the routine, then in any other.
3. Without such a dependency, as in a static `EXEC`: the object in `DEFAULT_SCHEMA_NAME`, then the public synonym, when the catalog has it. Otherwise the name gives no relation.

A dependency that the text does not explain gives a relation as without a text, but for table types (the type of a variable) and objects of `SYS`.

**Without the text**, the dependencies give them:

| Dependency on | `kind` and label |
| :--- | :--- |
| A table, view or table function, of a function or a procedure with `READ_ONLY` `TRUE` | `reads` |
| The same, of any other routine | `reads` with the label `uses`. The tooltip says `<routine> uses <object>` and `The database does not say whether it also writes.` The filter **Reads** has it |
| A procedure, scalar function or library, but those of `SYS` | `calls` |
| A table type that a parameter names | `parameter-type` |
| Any other table type, a sequence | none |

**Columns of a line** (`../diagnostics/database-diagram.md` §2.7) come from the text of the routine and the columns of the objects that it uses, which are read when the line is looked at. Without a text there are none.

---

## 4. Panel

| Part | Differs from the diagram of the workspace |
| :--- | :--- |
| Folder filter | Missing: an object has no folder |
| Name filter | The filter of §2, which the database applies |
| **Whole Schema** | In place of **Whole Workspace**: the objects of the schema of the object that the diagram was opened for. Undo goes back |
| **Refresh** | Reads everything again and keeps the arrangement. **Refresh** in the catalog of the same connection does the same |
| **Save Diagram…** | Missing. The arrangement lasts as long as the panel |
| Missing objects | Not drawn. An object that is gone leaves the diagram |
| Undo, Redo | As in the panel of the workspace, with the same keys |
| Messages | `The diagram cannot be read: <reason>`, with the drawing of before, or an empty one. Only **Refresh**, another command or a change of the diagram tries again: nothing logs in by itself |

---

## 5. Definitions

An object that a file of the workspace defines too (`catalog.md` §5.1) has the mark `workspace` at the right of its detail line, as `dynamic SQL` (`../diagnostics/database-diagram.md` §4.3), and the path of the file in its tooltip. The marks follow the workspace index without reading the catalog again.

| Click or double-click on | Opens |
| :--- | :--- |
| A box | The file of the workspace at the object. Without one the definition from the database (`catalog.md` §3) |
| A column | The same, at the column when the file has its name |
| A line | The object that declares it. The text of a routine from the database is shown at the place where it names the object |

Show and open, a preview and a kept editor, are those of `../diagnostics/database-diagram.md` §4.6. The definition is searched as a file is: a relation by its name, and else by the name of its target or of the synonym for it. When the database does not show a definition, the status line has the reason. With several files, the first one is opened.

---

## 6. Out of Scope

- A diagram of several schemas or connections. **Expand** leads from one schema to another.
- A comparison of the workspace with the database in one diagram.
- Saving a diagram of a connection in a file.
- Triggers, sequences and synonyms as boxes, as in the workspace.
- The objects of SQL that a routine builds at run time. The mark `dynamic SQL` needs the text of the routine.
