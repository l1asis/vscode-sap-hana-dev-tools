# Catalog of the Connected Database (`catalog.md`)

**Status:** Active
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** `src/connectivity/catalog.ts` (queries), `src/connectivity/catalog-objects.ts` (mapping), `src/connectivity/vscode-catalog-access.ts` (sessions), `src/connectivity/vscode-catalog-tree.ts` (nodes), `src/connectivity/vscode-catalog.ts` (commands)
**Tests:** `test/catalog.test.ts`, `test/host/database-catalog.test.ts` (with `test/helpers/catalog-stand-in.ts` and `test/host/catalog-view.ts`), `test/live/live.test.ts` (`live-access.md` §6)

The nodes with the schemas and objects of a database below its connection (`connections.md` §6.3). Only metadata is read, and nothing is changed. The editor reads the same catalog for completion, hover and checks (`editor-catalog.md`).

---

## 1. Queries

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SCHEMAS System View", "TABLES System View", "VIEWS System View", "PROCEDURES System View", "FUNCTIONS System View", "LIBRARIES System View", "SEQUENCES System View", "SYNONYMS System View", "TRIGGERS System View" § Structure
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the topics with the same titles § Structure, § Permissions

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`. Both guides have every view and column of this file.

| Kind | View in `SYS` | Name column | Condition | Also read |
| :--- | :--- | :--- | :--- | :--- |
| Schema | `SCHEMAS` | `SCHEMA_NAME` | | |
| `table` | `TABLES` | `TABLE_NAME` | `IS_USER_DEFINED_TYPE = 'FALSE'` | `COMMENTS`, `TABLE_TYPE` |
| `tableType` | `TABLES` | `TABLE_NAME` | `IS_USER_DEFINED_TYPE = 'TRUE'` | `COMMENTS` |
| `view` | `VIEWS` | `VIEW_NAME` | | `COMMENTS`, `VIEW_TYPE` |
| `procedure` | `PROCEDURES` | `PROCEDURE_NAME` | | |
| `function` | `FUNCTIONS` | `FUNCTION_NAME` | | `FUNCTION_USAGE_TYPE` |
| `library` | `LIBRARIES` | `LIBRARY_NAME` | | |
| `sequence` | `SEQUENCES` | `SEQUENCE_NAME` | | |
| `synonym` | `SYNONYMS` | `SYNONYM_NAME` | | `OBJECT_DATABASE`, `OBJECT_SCHEMA`, `OBJECT_NAME`, `OBJECT_TYPE` |
| `trigger` | `TRIGGERS` | `TRIGGER_NAME` | `TRIGGER_NAME NOT LIKE '_SYS_TRIGGER_%'`: on SAP HANA 2.0 SPS 08 the others belong to foreign keys | `SUBJECT_TABLE_NAME` |

`OBJECTS` is not used: it does not tell a table type from a table, and it lists the name of every schema.

### 1.1 Privileges

> Source: SAP HANA Security Guide for SAP HANA Platform, "System Privileges (Reference)"

Every user may read these views. The database leaves out what the user has no privilege for, so **a missing object is never an error**. `CATALOG READ` shows everything.

| On SAP HANA 2.0 SPS 08 (2.00.089.06), a user with | Sees |
| :--- | :--- |
| `SELECT` on one table of a schema | The schema, this table with its columns and keys, and nothing else of the schema |
| `EXECUTE` on a procedure | The procedure and its parameters. `DEFINITION` is `NULL` |

### 1.2 Pages

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "LIKE Predicate"

```sql
SELECT TABLE_NAME AS NAME, COMMENTS, TABLE_TYPE FROM SYS.TABLES
WHERE SCHEMA_NAME = ? AND IS_USER_DEFINED_TYPE = 'FALSE'
  AND UPPER(TABLE_NAME) LIKE UPPER(?) ESCAPE '\'  -- with a filter
  AND TABLE_NAME > ?                              -- from the second page on
ORDER BY TABLE_NAME LIMIT 501
```

- A page has 500 rows. The row after them says that there are more. The next page starts after the last name and not at an offset, so that a new object shifts no page.
- **Filter:** a part of the name, whatever its letter case. `*` stands for any characters. `%`, `_` and `\` stand for themselves.
- On a schema with 10,000 tables, each page takes as long as the first one.

### 1.3 Schemas

| Order | Schema |
| ---: | :--- |
| 1 | The one of the HDI container (`connections.md` §1.3) |
| 2 | `CURRENT_SCHEMA` of the session |
| 3 | The others by name, in pages |
| 4 | **Public Synonyms**: the synonyms of the schema `PUBLIC`, which `SCHEMAS` does not have |

The first two are left out when the user does not see them, or when the filter does not fit.

---

## 2. Objects

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "TABLE_COLUMNS System View", "VIEW_COLUMNS System View", "VIEW_PARAMETERS System View", "PROCEDURE_PARAMETERS System View", "PROCEDURE_PARAMETER_COLUMNS System View", "FUNCTION_PARAMETERS System View", "FUNCTION_PARAMETER_COLUMNS System View", "LIBRARY_MEMBERS System View", "INDEX_COLUMNS System View", "REFERENTIAL_CONSTRAINTS System View" § Structure
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the topics with the same titles § Structure

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

An object of the catalog becomes an `IndexedObject` (`../diagnostics/workspace-index.md` §1.1), so that every feature that reads the index can read it too. Its positions are 0 and its `language` is `hanasql`.

| Field | From |
| :--- | :--- |
| `schema`, `namespace`, `name` | The schema, and the name split at its last `::`. The name of an object in `_SYS_BIC` stays whole (`<package>/<view>`) |
| `comment` | `COMMENTS` |
| `columns` of a table, table type or view | `TABLE_COLUMNS`, `VIEW_COLUMNS` by `POSITION`. `notNull`: `IS_NULLABLE` is `FALSE`. `hidden`: `IS_HIDDEN` is `TRUE`. `generated`: `GENERATION_TYPE` is set |
| `primaryKey`, `uniqueKeys` | `INDEX_COLUMNS` by `POSITION`, with `CONSTRAINT` as in §2.2 |
| `relations` | A `foreign-key` for each constraint in `REFERENTIAL_CONSTRAINTS` |
| `parameters` | `VIEW_PARAMETERS`, `PROCEDURE_PARAMETERS`, `FUNCTION_PARAMETERS` by `POSITION` |
| `returns`, `returnTableType`, `columns` of a function | The parameters with the type `RETURN`, whose `POSITION` is 0, and their columns |
| `members`, `variables` of a library | `LIBRARY_MEMBERS` |
| `target` of a synonym | `OBJECT_SCHEMA`, `OBJECT_NAME`, and `OBJECT_DATABASE` when it differs from `M_DATABASE.DATABASE_NAME`. The database is set for a target in the same database too |

An object without visible columns has no `columns`, which means that they are not known.

### 2.1 Types

| Catalog | Type |
| :--- | :--- |
| `CHAR`, `NCHAR`, `VARCHAR`, `NVARCHAR`, `ALPHANUM`, `SHORTTEXT`, `BINARY`, `VARBINARY` | `<name>(<LENGTH>)` |
| `DECIMAL` | `DECIMAL(<LENGTH>,<SCALE>)`. `DECIMAL` alone when `SCALE` is `NULL` (columns) or `LENGTH` is over 38 (parameters) |
| `TABLE_TYPE` of a parameter with `TABLE_TYPE_NAME` | `"<TABLE_TYPE_SCHEMA>"."<TABLE_TYPE_NAME>"` |
| `TABLE_TYPE` without a name (`NULL` or empty) | `TABLE (<column> <type>, ...)` from the columns of the parameter |
| Any other | The name. `LENGTH` is then the size of the value and no part of the type |

The columns of a named table type come with the parameters, and give the type as a second object.

### 2.2 Indexes

`CONSTRAINT` of `INDEX_COLUMNS` is `PRIMARY KEY`, `UNIQUE` or `NOT NULL UNIQUE`. The guide writes them with `_`, SAP HANA 2.0 SPS 08 with spaces, and both are read. Other values are no key. Names that start with `_SYS_` are made up by the database and are not shown.

---

## 3. Definitions

> Source: SAP HANA XS Advanced Migration Guide, "Prepare the Source System for the XS Application Migration" § Object privileges, ".hdbtable", ".hdbview", ".hdbsequence", ".hdbstructure"

**Platforms:** `[XSC]` `[XSA]` `[HDI]`; `[CLOUD]` with the second way

The guides name the procedure and what it gives, and not its signature. On SAP HANA 2.0 SPS 08:

```sql
CALL SYS.GET_OBJECT_DEFINITION(<schema>, <object>)
```

| Point | Behavior |
| :--- | :--- |
| Names | Upper case, unless they are in double quotes. A `"` inside is **not** doubled |
| Result | One row with `OBJECT_TYPE` and `OBJECT_CREATION_STATEMENT` (`NCLOB`) |
| Table | The statement, and after it those of its keys, indexes and triggers |
| Routine, trigger, library | The text of the author, with comments and layout |
| Table, table type, sequence, synonym | Written by the database on one line, with keywords of its own, such as `CS_INT` |
| Error 397 | The object does not exist |
| Error 258 | The user may not see the definition. `SELECT` on a table is enough for a table. `SELECT` on a view and `EXECUTE` on a procedure are not |

**Second way:** after error 258 or 328 (no such procedure), the column `DEFINITION` of `VIEWS`, `PROCEDURES`, `FUNCTIONS`, `LIBRARIES` or `TRIGGERS`. The one of a view has only the query, so `CREATE VIEW <name> AS` comes before it. When it is empty as well, a message says what is missing.

The text is shown read-only as `<name>.sql` with the scheme `hanasql-catalog`, without diagnostics. One that the database wrote on one line is formatted first (`hanasql.format.*`).

---

## 4. Nodes

A connection has the node **Catalog**. Only expanding it logs in.

```text
<connection>
  Catalog
    <schema>
      Tables | Views | Procedures | Functions | Libraries | Sequences | Synonyms | Table Types | Triggers
        <object>
          Columns | Parameters | Returns | Members | Keys | Indexes | Triggers
    Public Synonyms
```

| Node | Description after the name |
| :--- | :--- |
| Schema | `HDI container`, `current schema`, and the filter |
| Object | Its comment. A synonym: its target. A trigger: its table |
| Object of `_SYS_BIC` `[XSC]` | The package. The label is the rest of the name. The tooltip has the package and the view, also for objects that belong to a view, as `<package>/<view>/olap` |
| Column | Type, `primary key`, `not null`, `hidden`, `generated`, `masked` (§6) |
| Parameter | Mode and type, `optional` with a default |

**Icons:** an object has the icon of its file type (`contributes.languages` in `package.json`), for light and dark themes, so that it looks the same here, in the Explorer and on a tab. A file icon theme with an icon of its own for the file type changes only the files.

| Node | Icon |
| :--- | :--- |
| Table, view, table type | `hdbtable`, `hdbview`, `hdbtabletype` |
| Procedure, function, library | `hdbprocedure`, `hdbfunction`, `hdblibrary` |
| Sequence, synonym, trigger | `hdbsequence`, `hdbsynonym`, `hdbtrigger` |
| **Catalog**, schema, **Public Synonyms** | Codicons `book`, `symbol-namespace`, `references` |
| Part of an object, also a member of a library | A Codicon, because it has no file of its own |
| **Load More…**, a failure | Codicons `ellipsis`, `warning` |

- Parts of one sort alone stand directly below the object. Below a synonym is its target.
- An empty folder says so with a node, as does a filter without a hit.
- **Load More…** follows the last row of a page.
- What was read is kept until **Refresh**, which also empties the cache of the editor (`editor-catalog.md` §4). After a failure or a cancelled login, one node has the reason, and selecting it tries again.

### 4.1 Session

One session per connection serves all nodes and the editor (`editor-catalog.md` §4.1), with the user of the connection. For an HDI container that is the application user, which sees the schema of the container (`service-bindings.md` §3).

| Event | Effect |
| :--- | :--- |
| 5 minutes without a statement, or the connection changed or was removed | The session is closed |
| The connection was lost since the last statement | One new login with the stored password, and the statement runs again |
| No answer for 60 seconds | The session is closed, and the node has the reason |

---

## 5. Commands

| Command | Title | On |
| :--- | :--- | :--- |
| `hanasql.openCatalogDefinition` | Open Definition | An object. A click does the same for one without parts |
| `hanasql.openCatalogSource` | Go to Workspace File | An object (§5.1) |
| `hanasql.previewCatalogData` | Preview Data | A table, a view, and a synonym for one ([data-preview.md](data-preview.md)) |
| `hanasql.exportCatalogData` | Export Data… | The same objects ([data-export.md](data-export.md)) |
| `hanasql.importCatalogData` | Import Data… | A table, and a synonym for one ([data-import.md](data-import.md)) |
| `hanasql.showCatalogInDiagram` | Show in Database Diagram | A schema, and an object but for a sequence and a trigger ([catalog-diagram.md](catalog-diagram.md)) |
| `hanasql.generateCatalogStatement` | Generate SQL Statement… | An object. The statements of `../diagnostics/sql-intellisense.md` §13, in a new document |
| `hanasql.copyCatalogName` | Copy Name | A schema, an object as `<schema>.<name>` with quotes where SQL needs them, a column or another part |
| `hanasql.filterCatalog`, `hanasql.clearCatalogFilter` | Filter…, Clear Filter | **Catalog**: the schemas. A schema, a folder: the objects of the schema |
| `hanasql.refreshCatalog` | Refresh | **Catalog**, a schema, a folder, an object |
| `hanasql.loadMoreCatalog` | Load More | The node after a page |
| `hanasql.showInCatalog` | SAP HANA: Show in Catalog | A file (§5.2) |

### 5.1 From the catalog to the file

The objects of the workspace index with the same kind and full name (`../diagnostics/workspace-index.md` §3.2): those with the same schema, or else those whose file names no schema. The view of an object in `_SYS_BIC` is `<package>/<view>`. With several files, the user picks one. The index has no triggers.

### 5.2 From the file to the catalog

1. **Object:** in the editor, the one at the cursor, as in `../diagnostics/sql-intellisense.md` §13.6. Otherwise one that the file defines, and the user picks when there are several.
2. **Connection:** the one of the file (`connections.md` §5). Without one, the user picks it.
3. **Search:** by kind and full name (`<namespace>::<name>`, `<package>/<view>`), in the schema that the file names. Without one, the schema of the container wins, then the current one. With several others, the user picks.
4. The node is selected. When its page is not loaded, or the filter hides it, it follows the loaded rows.

---

## 6. Masked columns

> Source: SAP HANA Security Guide for SAP HANA Platform, "SAP HANA Data Masking", "Authorization in Masked Tables and Views", "Analysis of Effective Mask Expressions"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "TABLE_COLUMNS System View", "VIEW_COLUMNS System View", "EFFECTIVE_MASK_EXPRESSIONS System View", "EFFECTIVE_PRIVILEGES System View", "OWNERSHIP System View", "OBJECT_DEPENDENCIES System View" § Structure
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the topics with the same titles § Structure

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

A table or view can have a mask for a column. A user who may not see its values gets the masks, and no error. The answers of a system in this section are those of SAP HANA 2.0 SPS 08 (2.00.089.06).

| Where | Which columns | Spec |
| :--- | :--- | :--- |
| Catalog | Those with a mask, for every user | §4 |
| Data preview, export, import | Those that show the user masks | [data-preview.md](data-preview.md) §4, [data-export.md](data-export.md) §2 and §3, [data-import.md](data-import.md) §1, §3.3 and §5 |

**Which columns show the user masks:**

1. A synonym is followed to its table or view. Hidden columns are left out.
2. **A mask of the object itself:** `IS_MASKED` in `TABLE_COLUMNS` or `VIEW_COLUMNS`. Every user who sees the column can read it. The user gets the values, and not the masks, in one of these cases:

| Case | From |
| :--- | :--- |
| The user owns the object | `OWNERSHIP` |
| The user owns the schema | `SCHEMAS.SCHEMA_OWNER` |
| The user has `UNMASKED` on the object or its schema, also by a role or `PUBLIC` | `EFFECTIVE_PRIVILEGES` |

3. **A mask below a view**, in a table or view that it reads: `EFFECTIVE_MASK_EXPRESSIONS` has a row with the status `APPLIED` or `SESSION USER APPLIED` for the column. The view follows the mask mode and the owners of the objects in between, which decide whose privilege counts.

**Limits of `EFFECTIVE_MASK_EXPRESSIONS`:**

- **Only a user with `CATALOG READ` gets rows**, also about themselves. Everybody else gets none and no error, and the masks below a view stay unknown.
- Each query has to name the columns, and each column costs time, the more the wider the view is. In a view with 1,000 columns, 5 took 0.4 s and 20 took 1.5 s. All of them would take more than a minute.
- It does not follow a column through a `UNION`. A row proves a mask, and no row proves nothing.

So it is asked only for a view, and only when `TABLE_COLUMNS` or `VIEW_COLUMNS` have a column with `IS_MASKED` for an object in its `OBJECT_DEPENDENCIES`. Columns that are known to show masks by point 2 above are left out. The others are asked for in this order, each group as the view has them:

1. Those with the name of a masked column below.
2. Those with the type of a masked column below, with its length and scale.
3. All others.

It is asked for 5 columns at a time, so that another query of the catalog waits only for one such group. It ends with a first answer without rows, and no new group starts after 10 seconds. What was found until then counts, and the log says how many columns were asked for. A mask can stay unknown then, for example when a very wide view gives the column another name and another type.

- **The answer comes in the background.** No query, form or export waits for its start, and nothing asks for a login.
- **A system that refuses one of these queries**, because of a missing privilege or an older release without the columns, counts as one without masks for it. Everything else goes on.
- **Results of queries** (`run-sql.md`) have no note: a query can change a value and its name, and nothing tells where it came from.
- **Anonymization views** are not marked. All their readers get the anonymized values, also their owner and, on this release, a user with `UNMASKED`.
