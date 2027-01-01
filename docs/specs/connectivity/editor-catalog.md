# Database Catalog in the Editor (`editor-catalog.md`)

**Status:** Active
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** `src/analyzer/schema-index.ts` (`withCatalog`), `src/connectivity/catalog.ts` (queries), `src/connectivity/editor-catalog.ts` (cache, names), `src/connectivity/vscode-editor-catalog.ts` (session, events, command), `src/sql/workspace-intellisense.ts` (completion, cards), `src/analyzer/sql-column-names.ts`, `src/analyzer/sql-cross-product.ts` (checks)
**Tests:** `test/editor-catalog.test.ts`, `test/host/editor-catalog.test.ts` (with `test/helpers/catalog-stand-in.ts`), `test/live/live.test.ts` (`live-access.md` §6)

The catalog of the connection of a file (`connections.md` §5) as the second source of database objects, after the workspace index (`../diagnostics/workspace-index.md`).

---

## 1. Two sources

> Source: Internal implementation plan

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

| Order | Source of the object that a name stands for |
| ---: | :--- |
| 1 | The files of the workspace (`../diagnostics/workspace-index.md` §3.2), also when the database has the object with other columns |
| 2 | The system views that the extension knows (`../diagnostics/sql-intellisense.md` §7), for a name with their schema |
| 3 | The catalog of the connection |

- **A difference between 1 and 3 is no finding.**
- **Synonyms:** the target of a synonym is looked up in the same order, so a `.hdbsynonym` leads to a table of another schema. A synonym whose file does not say the target (`logicalSchema`, no target) stands for what the deployed synonym of the same name stands for.
- An object of the catalog is an `IndexedObject` (`catalog.md` §2) with `connection`, the name of its connection.
- **Not part of the index:** the objects of the catalog are read through the index and never added to it. The columns that the index works out for views, relations, and the workspace results of closed files stay as they are without a connection.

| Feature | Reads the catalog |
| :--- | :--- |
| Completion, hover, signature help in the languages of `../diagnostics/sql-intellisense.md` §1 | Yes (§5, §6) |
| `HANA-LINT-415` and `HANA-PERF-023` in an open file | Yes (§7) |
| Every other rule, **Analyze Workspace** | No |
| Rename, references, Go to Definition, symbols, diagrams, code actions, semantic tokens | No. They work on files |
| Documents of the schemes `hanasql-catalog` and `hanasql-repository` | No. They come from a system that may not be the one of the file |

---

## 2. Names without a schema

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE PROCEDURE Statement (Procedural)" § Syntax Elements (`DEFAULT SCHEMA`), "SET SCHEMA Statement (Session Management)", "CREATE SYNONYM Statement (Data Definition)" § Syntax Elements

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

On SAP HANA 2.0 SPS 08:

| Case | Result |
| :--- | :--- |
| The current schema has an object with the name of a public synonym | The object of the current schema |
| A procedure with `DEFAULT SCHEMA S`, and a table that only the current schema has | Error 259: the current schema does not count |
| The same procedure, and a name that only a public synonym has | The public synonym |

**Completion and hover** take the first schema that has the name:

| Order | Schema |
| ---: | :--- |
| 1 | Those that `DEFAULT SCHEMA` or `SET SCHEMA` name anywhere in the text. With one of them, rows 2 and 3 do not count |
| 2 | In a design-time file: the schema of the HDI container, then the current schema |
| 3 | In a script (`hanasql`, `sql`): the current schema, then the schema of the HDI container |
| 4 | `PUBLIC`, unless the extension knows the name as that of a system view |

**A check** takes a name only when its schema is certain, and otherwise reads nothing:

| File | Schema |
| :--- | :--- |
| A script without `SET SCHEMA`, `DEFAULT SCHEMA` and `CONNECT` | The current schema |
| A design-time file with one `DEFAULT SCHEMA` | This one |
| A design-time file of HDI without `DEFAULT SCHEMA`, on a connection with an HDI container | The schema of the container |
| Any other, such as a file of XS Classic without `DEFAULT SCHEMA`, or XSJS | None |

A name with a schema is certain, unless a file defines an object of the same name without a schema: that object may be the newer version of this one.

---

## 3. Queries

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "TABLES System View" § Structure, "CREATE TABLE Statement (Data Definition)" § Syntax Elements (`WITH SCHEMA FLEXIBILITY`), "SQL Error Codes"
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "TABLES System View" § Structure

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

The views, conditions and mapping are those of `catalog.md` §1 and §2, without triggers. All kinds are read in one statement:

```sql
SELECT 'table' AS KIND, SCHEMA_NAME, TABLE_NAME AS NAME, ... FROM SYS.TABLES
  WHERE SCHEMA_NAME IN (?, ...) AND TABLE_NAME IN (?, ...) AND IS_USER_DEFINED_TYPE = 'FALSE'
UNION ALL SELECT 'view' AS KIND, ... FROM SYS.VIEWS WHERE ...
```

| Query | For |
| :--- | :--- |
| Objects by schema and name | Hover, columns, signatures, checks. The parts of all objects found follow in one statement for each view |
| Objects of a schema whose name, or its part after the last `::` (in `_SYS_BIC`: after the package), starts with the typed text, whatever the letter case. At most 500 of each kind, in the order of their names | Completion |
| Synonyms of `PUBLIC`, in the same way, without those for `SYS` | Completion |
| Schemas, at most 5000 | Completion |

A list of schemas or names has one of a few lengths, so that the database compiles few statements ([catalog-diagram.md](catalog-diagram.md) §2).

**Flexible tables:** a table `WITH SCHEMA FLEXIBILITY` `[XSC]` `[XSA]` `[HDI]` gets a column when a statement writes to one that it does not have. On SAP HANA 2.0 SPS 08, reading such a column is no error either. Its columns count as incomplete (`columnsComplete: false`), so that no check relies on them. `TABLES.HAS_SCHEMA_FLEXIBILITY` says so. SAP HANA Cloud has neither such tables nor the column, so a statement of its own reads it, and error 260 (no such column) means that there are none.

---

## 4. Cache

> Source: Internal implementation plan

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

One cache for each connection. **A lookup never waits:** it gives what is known now, and asks for the rest in the background.

| Point | Behavior |
| :--- | :--- |
| Together | Names that are asked for within 50 ms go into one query. One query runs at a time, and what it reads is not asked for again. Of the lists that wait, the last one of each schema counts |
| Not there | The answer that the database has no such object is kept as well |
| Lists | A list with fewer names than its limit serves every longer text. Until a longer list is there, the names of the shorter one that fit are offered |
| Time limit | After 10 minutes, an entry is read again when it is used. Until then its old value counts |
| Refresh | The command of §8 and **Refresh** in the view empty the cache |
| A new answer | The open files of the connection are checked again when an object changed |
| Error of a statement | It goes to the output channel, and the names count as unknown until the time limit |
| Lost connection, no answer for 60 seconds, refused login | The catalog is off for this connection until the user opens it again (§4.1) |

### 4.1 Session

**The editor never logs in without the user.** It uses the session of `catalog.md` §4.1, from the first of these in the window on:

| Event | Login |
| :--- | :--- |
| **Catalog** is expanded in the view, or one of its commands reads from the database | That of the view |
| **SAP HANA: Refresh Database Catalog in the Editor** | Asks for a missing password |
| The connection is selected for the file (`connections.md` §4 `hanasql.selectConnection`, `hanasql.useConnection`) | With the stored password only. Without one, nothing happens |

After the session was closed because nobody used it, the next lookup logs in with the stored password. A background login asks for nothing and shows its progress in the status bar. The connection of `hanasql.defaultConnection` alone opens nothing.

The tooltip of the connection in the status bar says whether the editor uses the catalog.

---

## 5. Completion

> Source: Internal implementation plan

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

At the positions of `../diagnostics/workspace-index.md` §6.1 and §6.2, after the items of the files:

| Position | Items of the database |
| :--- | :--- |
| An object, without a schema | The objects that §2 finds, by the kinds of the position. The schemas |
| After `<schema>.` | The objects of the schema, by the kinds of the position. A synonym counts as the kind of its target |
| A column | The columns of the tables that the statement reads, wherever they come from |

- **Detail:** ends with the name of the connection instead of a path: `table · DEV`.
- **Left out:** a name that a file or an earlier schema already gave.
- **Documentation:** the card of §6. It is read when the item is selected.
- While a query runs, the list is marked as incomplete. When the answer gives other items, and the cursor and the text are still the same, the list opens again. After 5 seconds it does not.

---

## 6. Hover and signature help

> Source: Internal implementation plan

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

| Card | Text |
| :--- | :--- |
| Object | As in `../diagnostics/workspace-index.md` §6.4, with the schema before the name. The last line is `Database table · connection DEV` instead of `Workspace table · <path>` |
| Column | `Column of SHOP.ORDERS · connection DEV` |
| Library | The catalog has no parameters of members, so they are listed without parentheses, and there is no signature help for them |

Both wait up to 1.5 seconds for a query that they started, and then show what is known.

---

## 7. Checks

> Source: Internal implementation plan

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

A rule reads the catalog only when this table names it. The rules run without the catalog first. Then the rules of the table run with it.

| Rule | Reads | Result |
| :--- | :--- | :--- |
| `HANA-LINT-415` (`../diagnostics/type-rules.md` §16.4) | The columns of tables, views, table functions and table types that no file defines | Findings are added |
| `HANA-PERF-023` (`../diagnostics/performance-rules.md` §3) | The same, with the primary keys, unique constraints and unique indexes of tables | Findings are added, and a key or a column that relates two tables takes one away |

- The message of an added finding ends with `The columns come from the database of the connection DEV.`
- **The catalog does not count:** when the workspace index is not complete, for a name that is not certain (§2), for an object that the text itself creates, alters, renames or drops, for an unknown column of a flexible table (§3), and for an object whose columns the user does not see.
- **Open files only.** **Analyze Workspace** gives the same results with and without a connection.

---

## 8. Setting and command

| Name | Meaning |
| :--- | :--- |
| `hanasql.sql.databaseCatalog` | `false`: the editor does not use the catalog. Default `true`. Needs `hanasql.sql.enableIntelliSense` |
| `hanasql.refreshEditorCatalog` | **SAP HANA: Refresh Database Catalog in the Editor**: empties the cache of the connection of the active file, logs in when needed, and reads the schemas. Without a connection for the file, the user picks one |
