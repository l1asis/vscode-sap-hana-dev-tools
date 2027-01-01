# Data export (`data-export.md`)

**Status:** Active
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** `src/connectivity/vscode-data-export.ts` (commands, tab, export), `src/connectivity/vscode-data-object.ts` (search for the object), `src/connectivity/vscode-export-file.ts` (choice and replacement of the file), `src/connectivity/export-progress.ts` (count, remaining time and disk space), `src/connectivity/data-preview.ts` (query), `src/connectivity/sql-run.ts` (rows), `src/connectivity/results-page.ts` and `src/connectivity/webview/results-view.ts` (page)
**Tests:** `test/data-preview.test.ts`, `test/export-progress.test.ts`, `test/sql-run.test.ts`, `test/results-view.test.ts`, `test/host/data-export.test.ts`, `test/live/live.test.ts` (`live-access.md` §6)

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
| Masks | Only when the user gets masks (`catalog.md` §6): the user and the columns. The line appears once they are known, and changes nothing that the user typed |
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
- **The rows are counted** once the export has written for 5 seconds (§3.1).
- **Before the query runs,** the chosen file is checked: a file that cannot be replaced ends the export.
- **Progress:** a notification with the number of rows, their share and the time that is left (§3.1), and a button that cancels. Cancelling ends the session, and with it a query that has not given a row yet.
- **A cancelled or failed export leaves an old file as it was.** A session that the database ends is a failure.
- **A lost connection ends the export,** and nothing continues it. Without a unique order, a second query can give the rows in another order, so nobody could say which ones are missing. An order would need the memory for all rows in the database.

| What happens | Message |
| :--- | :--- |
| All rows are written | Their number and the name of the file, with a button that opens or shows it, and with the differences of `run-sql.md` §4.3 and §4.4, and with the columns that have masks (`catalog.md` §6) |
| 258 | The user lacks the `SELECT` privilege on the object, as in `data-preview.md` §4 |
| An analytic view | The database refuses `*`. The message adds that each measure needs an aggregate function, and names the SQL console |
| Any other error | The message of the database |
| Cancelled, or the login was left | None |

A message about a failure also names the object and the file, and says that the file was not written.

### 3.1 Number of rows, remaining time and disk space

> Source: https://code.visualstudio.com/api/references/vscode-api § window.withProgress
> Source: https://nodejs.org/docs/latest-v18.x/api/fs.html § fsPromises.statfs

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

**The count** has a session of its own. In the session of the export, no row would arrive until the count is done. On SAP HANA 2.0 SPS 08, a table with five million rows and a view with a billion were counted within half a second, and a view with a `GROUP BY` took as long as its query, 14 seconds.

- It starts after 5 seconds of writing, so a short export never counts.
- It asks for nothing: without a stored password there is no count.
- It ends after one minute, with the login, or together with the export. Closing its session ends the statement in the database.
- Without a number, for any reason, the export goes on, and the notification shows only the rows so far.
- Other sessions can change the table meanwhile, so the number is not exact.

**The notification** shows `<rows> rows (<percent>%), <time> left`, and its bar the share, as soon as the number is known.

- The percentage is rounded down.
- The time follows the speed of the last 30 to 60 seconds, or of all seconds so far at the beginning.
- It is rounded up to minutes, and to ten minutes from one hour on. Below one minute it is `less than a minute`.
- When more rows arrive than were counted, only their number is shown.

**The disk** is checked when the number of rows is known: first when the file has 64 MB and 1,000 rows, then after every further 64 MB.

```text
rest  = <size> / <rows so far> × <rows to come>
fails = rest > <free space> × (2 − <rows so far> / <all rows>)
```

- The first rows say little about the others, so the export ends at first only when the rest needs twice the free space, and near the end when it needs all of it.
- The message names both sizes. The temporary file is deleted as after any failure.
- An old file keeps its space until the end, so it does not count as free.
- A file system that does not tell its free space is not checked. A full disk then ends the export.

---

## 4. Commands

| Command | Title | Where |
| :--- | :--- | :--- |
| `hanasql.exportData` | SAP HANA: Export Data… | Context menu of the Explorer, for the languages of files that define tables and views. Command Palette, for those of files that define or use them: the name at the cursor counts first |
| `hanasql.exportCatalogData` | Export Data… | Context menu of the tables, views, and synonyms for them in the catalog ([catalog.md](catalog.md) §5) |

Both need a connection in the settings. A file without a connection asks for one.
