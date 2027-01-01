# Data export (`data-export.md`)

**Status:** Active
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** `src/connectivity/vscode-data-export.ts` (commands, tab, export), `src/connectivity/vscode-data-object.ts` (search for the object), `src/connectivity/vscode-export-file.ts` (choice and replacement of the file), `src/connectivity/data-preview.ts` (query), `src/connectivity/sql-run.ts` (rows), `src/connectivity/results-page.ts` and `src/connectivity/webview/results-view.ts` (page)
**Tests:** `test/data-preview.test.ts`, `test/sql-run.test.ts`, `test/results-view.test.ts`, `test/host/data-export.test.ts`, `test/live/live.test.ts` (`live-access.md` §6)

Writes all rows of a table or view to a file, without a query and without a grid. It only reads. The formats and their options are those of [run-sql.md](run-sql.md) §4.3 and §4.4.

---

## 1. Object

> Source: Internal implementation plan

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

Tables, views, and synonyms can be exported, one at a time. The object is found as for a preview, with the same messages when it is not there or the `SELECT` privilege is missing ([data-preview.md](data-preview.md) §1).

---

## 2. Form

> Source: https://code.visualstudio.com/api/extension-guides/webview § Lifecycle, § retainContextWhenHidden

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

Each object has a tab for its form. The command shows the tab that is there already. What the user typed stays in it, unless the view has other parameters now.

| Part | Content |
| :--- | :--- |
| Header | Connection with its role |
| Input parameters | Only for a view that has some: the fields of `data-preview.md` §3.1. They start with the values of the last export of the view in this window, or else with the defaults |
| Options | The format and, for CSV, its options. They start with those of the last export, in any window, also of a result (`run-sql.md` §4.2) |
| **Export…** | Asks for the file |
| **Cancel** | Closes the tab |

- The form takes the focus: the first field with a problem, or else the first field, or else the format.
- `Enter` in a field or an option is **Export…**, and `Escape` is **Cancel**. `Shift+Enter` starts a new line in a field. The space bar opens a list, in which `Enter` chooses.
- A value that does not fit its type is marked, and nothing else happens.
- For `INSERT` statements, an input box asks for the table. It starts with the name of the object.
- The dialog for the file starts with the name of the object. When the user leaves it or the input box, the form stays.
- Once the file is chosen, the tab closes.

---

## 3. Export

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)"

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

```ebnf
<export_query> ::= SELECT '*' FROM <object> [ '(' <arguments> ')' ]
<count_query>  ::= SELECT COUNT '(' '*' ')' AS N FROM <object> [ '(' <arguments> ')' ]
```

- **No limit and no order.** The setting `hanasql.preview.rowLimit` does not count. `*` leaves hidden columns out.
- **A session of its own** for each export, which starts with a login before the file is touched, and ends with the export. Several exports can run at the same time, also next to previews and SQL consoles.
- **The rows go to the file page by page** and are not kept. The size of a page, large values, and the temporary file that takes the place of the chosen one at the end are those of `run-sql.md` §2.1 and §4.2.
- **The rows are counted** only for a workbook that has grown to 64 MB (`run-sql.md` §4.4). The count runs in the same session while the query is open. When the database refuses it, the export goes on without it.
- **Before the query runs,** the chosen file is checked: a file that cannot be replaced ends the export.
- **Progress:** a notification with the number of rows, and a button that cancels. Cancelling ends the session, and with it a query that has not given a row yet.
- **A cancelled or failed export leaves an old file as it was.** A session that the database ends is a failure.

| What happens | Message |
| :--- | :--- |
| All rows are written | Their number and the name of the file, with a button that opens or shows it, and with the differences of `run-sql.md` §4.3 and §4.4 |
| 258 | The user lacks the `SELECT` privilege on the object, as in `data-preview.md` §4 |
| An analytic view | The database refuses `*`. The message adds that each measure needs an aggregate function, and names the SQL console |
| Any other error | The message of the database |
| Cancelled, or the login was left | None |

A message about a failure also names the object and the file, and says that the file was not written.

---

## 4. Commands

| Command | Title | Where |
| :--- | :--- | :--- |
| `hanasql.exportData` | SAP HANA: Export Data… | Context menu of the Explorer, for the languages of files that define tables and views. Command Palette, for those of files that define or use them: the name at the cursor counts first |
| `hanasql.exportCatalogData` | Export Data… | Context menu of the tables, views, and synonyms for them in the catalog ([catalog.md](catalog.md) §5) |

Both need a connection in the settings. A file without a connection asks for one.
