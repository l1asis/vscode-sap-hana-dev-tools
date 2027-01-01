# Running SQL (`run-sql.md`)

**Status:** Active
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** `src/connectivity/run-statements.ts` (statements and their class), `src/connectivity/sql-values.ts` (types and values), `src/connectivity/sql-run.ts` (a run), `src/connectivity/export-formats.ts`, `src/connectivity/xlsx.ts` and `src/connectivity/zip.ts` (files of an export), `src/connectivity/finding-position.ts` (places of errors), `src/connectivity/hdb-driver.ts` (`execute`), `src/connectivity/vscode-run-sql.ts` (commands, view, errors), `src/connectivity/vscode-results.ts` (rows, copies and exports of a webview), `src/connectivity/vscode-export-file.ts` (choice and replacement of the file), `src/connectivity/export-progress.ts` (remaining time and disk space), `src/connectivity/results-page.ts`, `src/connectivity/results-protocol.ts` and `src/connectivity/webview/results-view.ts` (page of the view)
**Tests:** `test/run-statements.test.ts`, `test/sql-values.test.ts`, `test/sql-run.test.ts`, `test/export-formats.test.ts`, `test/results-view.test.ts`, `test/host/run-sql.test.ts`, `test/live/live.test.ts` (`live-access.md` §6)

Runs SQL of an editor on the connection of its file (`connections.md` §5). An SQL console runs its statements in the same way, in a session that stays: [sql-console.md](sql-console.md) has the differences. A data preview shows its rows in the grid of §4: [data-preview.md](data-preview.md). The export of a whole table or view writes the files of §4.3: [data-export.md](data-export.md). The plan of a statement is a run of its own kind: [query-plan.md](query-plan.md). The answers of a system in this file are those of SAP HANA 2.0 SPS 08 (2.00.089.06).

---

## 1. Statements

> Source: Internal implementation plan

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

The statement walker of the analyzer (`../grammars/sql-sqlscript.md` §4.1) gives the blocks and statements.

- **A statement ends at a `;` outside every block, or at the end of the text.** Where the walker sees a new statement without a `;` before it, both stay one: `DELETE FROM T`, a line break and a mistyped `WHERE` must never run as two.
- The text that is sent starts at the first token of the statement and ends before its `;`. Comments before it are left out. Empty statements are skipped: SAP HANA refuses them (257), and ends the session when the text has no character at all.
- **Unclear ends:** from the first statement on whose blocks do not close, whose string or quoted name does not close, that starts with `END`, or that the walker does not cover, no end is certain. A part of the body of a routine could run on its own. Nothing runs then, also not the statements before it, and the message names the line.

| What runs | Statements |
| :--- | :--- |
| Selection, or several of them in the order of the text | The statements in it. When their ends are unclear, the selection is sent as one statement |
| Cursor | The statement that has the cursor in it or at its end; else the last one that ends on the line of the cursor; else the one whose comment has the cursor, when no empty line is between them |
| File | All of them, in order |

The selection can be in a file of any language. The other two need the language `hanasql`: the other SQL files hold definitions for a deployment, which the database does not take as they are.

### 1.1 Classes

| Class | Statements | On a productive connection |
| :--- | :--- | :--- |
| `read` | `SELECT` and `WITH`, also in parentheses, without `FOR UPDATE`, `FOR SHARE` and `NEXTVAL` | Runs |
| `session` | `SET SCHEMA`, `SET TRANSACTION`, `SET '<variable>'`, `UNSET`, `COMMIT`, `ROLLBACK` | Runs: it changes only the session, and commits only what was asked about |
| `change` | Everything else, also what the extension does not know, `CALL`, `DO` and `EXPLAIN PLAN`, which writes rows | Asks first, for each statement |

The question is modal, names the connection and shows the statement. It is asked right before the statement is sent, after its values were entered. Without a clear yes, the run stops there.

---

## 2. A run

> Source: hdb@2.31.1 (npm): README.md § Query, § Prepare a Statement, § Execute a Statement, § Read Streams
> Source: hdb@2.31.1 (npm): lib/protocol/Result.js, lib/protocol/ResultSet.js, lib/protocol/Statement.js, lib/protocol/Lob.js, lib/protocol/PhysicalConnection.js

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

- **Each run has a session of its own.** Its statements share it, so a `SET SCHEMA` or a local temporary table of one counts for the next. Every statement is committed on its own.
- The statements run in order. The run stops at the first error, and the rest is marked as not run.
- **One run at a time** for all files, and one for each console. A new one during a run asks whether to cancel it, and during an export whether to stop the export. A new run replaces the results of the last one and ends its session.
- **Size of a statement:** up to 1 GB. By default, the driver refuses one with more than 128 KB, which an `INSERT` with a large value can have (`packetSizeLimit`).
- The session stays open only while a result has more rows, or a large value that is not read to its end. After 10 minutes without a request it is closed, but never during an export: an open cursor keeps old versions of rows alive in the database. The rows stay, and the view says that the rest needs another run.

`SqlSession.execute(sql, bind?)` (`live-access.md` §1) runs one statement and leaves its result sets open.

| Reply | Result |
| :--- | :--- |
| `INSERT`, `UPDATE`, `DELETE`, `UPSERT`, `REPLACE`, `MERGE INTO` | The number of affected rows |
| Query | One result set |
| `CALL`, `DO` | The scalar `OUT` parameters as a result with one row, the table outputs in the order of the signature, then the result sets of the body |
| `EXPLAIN PLAN` | Done. The driver knows no result for it and reports `Invalid or unsupported FunctionCode`, after the statement ran |
| Anything else | Done |

The time of a statement is the one from sending it to its reply, without the forms and questions before it, and without the first page.

### 2.1 Rows

| Limit | Value |
| :--- | :--- |
| Rows of a page | 1,000, or fewer once they have 8,000,000 characters |
| Rows of a reply of the database | As many as fill about 2 MB, by the size of the reply before |
| Rows kept for the grid | 100,000, or fewer: at most 2,000,000 values and about 50,000,000 characters |

- The first page is read when the statement ends, the next ones when the user scrolls to the end of the rows. The driver reads the reply after the current one ahead and then waits.
- **Size of a reply:** SAP HANA gives as many rows as the driver asks for, whatever their size: 1,000 rows with 50 full `NVARCHAR(5000)` columns are one reply of 240 MB. Narrow rows need the opposite: through a tunnel, 200,000 small rows take 7.8 s with 1,024 rows per reply, and 1.3 s with as many as fit. So the number of rows starts between 128 and 1,024, by the declared length of the columns, and grows at most fourfold from one reply to the next. It never exceeds what 128 MB hold when every column is full, except that 128 rows are always allowed. The first rows come with the reply to the statement itself, which the driver has no setting for.
- At the limit the grid says so. The export (§4.2) still gets every row: the rows of a page that the grid takes only in part wait for it.
- **The view gets the rows page by page**, when the user scrolls to them. An export can read many rows that the grid keeps, and one message with all of them can be too long for VS Code.
- Rows are arrays: with objects, a second column with the same name would replace the first.

### 2.2 Cancel

**Cancel** closes the session, except in a console (`sql-console.md` §2.2). SAP HANA ends the statement within about one second and rolls it back. This needs no second login. The statement counts as cancelled in the view, and what the earlier ones committed stays.

`destroy()` of the driver without an error forgets the statement that waits, whose callback then never runs. The driver file passes an error.

### 2.3 Errors

The message of the database has a position. Its number `at pos` counts from 1 for a syntax error (257) and from 0 for others, so only `line <l> col <c>` is read, which always counts from 1, in UTF-16 units, from the start of the text that was sent.

| Message | Place in the file |
| :--- | :--- |
| `line <l> col <c>` | The word or quoted name there |
| The same after `"<schema>"."<routine>":` | The first line of the statement: the position is in the routine |
| After `"<schema>"."(DO statement)":` | As in the first row: the text is the one in the file |
| Without a position | The first line of the statement |

The error is a diagnostic with the source `SAP HANA` and the code of the database. It goes away with the next run of the file, a change of its text, and when it is closed. When the text was changed during the run, only the view has the error.

---

## 3. Values for `?`

A statement with a `?` outside of strings and comments is prepared, and the database gives the type of each parameter. The view then shows a form with one field for each `IN` and `INOUT` parameter. A statement with `OUT` parameters alone needs none.

| Name of the field, first that fits | Example |
| :--- | :--- |
| Name from the database, for a `CALL` and the parameters of a `DO` | `CALL P(?, ?)` |
| Column in the list of an `INSERT`, `UPSERT` or `REPLACE` with `VALUES` | `INSERT INTO T (ID, NAME) VALUES (?, ?)` |
| Name before a comparison or an assignment | `WHERE ID = ?`, `SET NAME = ?` |
| `Parameter <n>` | |

- The database reports no table parameter. `CALL` returns the table `OUT` parameters as results.
- Each field has a check box for `NULL`. An empty field is an empty string for the types of text, and an error for others.
- `Enter` runs the statement, `Shift+Enter` starts a new line in a value, and `Escape` cancels the run. A value that does not fit its type is marked, and nothing is sent.
- The form takes the focus. It starts in the first field, or in the first one with a problem.
- The form remembers the values of the same statement until the window closes, and never writes them to disk.

| Type | Accepted | Sent as |
| :--- | :--- | :--- |
| `TINYINT`, `SMALLINT`, `INTEGER`, `BIGINT` | A whole number in the range of the type | Text of the number |
| `DECIMAL`, `REAL`, `DOUBLE` | A number with `.`, also with an exponent | Text of the number |
| `BOOLEAN` | `true`, `false`, `1`, `0` | `true` or `false` |
| `DATE` | `YYYY-MM-DD`, a day of the calendar from the year 1 | Text |
| `TIME` | `HH:MM:SS` | Text |
| `TIMESTAMP`, `SECONDDATE` | `YYYY-MM-DD HH:MM:SS`, with a fraction for the first; `T` instead of the space; a date alone means midnight | Text |
| `VARBINARY`, `BLOB`, `ST_GEOMETRY`, `ST_POINT` | Hexadecimal digits | Bytes |
| Any other | Any text | Text; for `NCLOB`, `CLOB` and `TEXT` its bytes in CESU-8, because SAP HANA refuses a character with four bytes there |

---

## 4. Results

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Data Types" § Datetime Data Types

The view **SAP HANA Results** (`hanasql.results`) is in the panel at the bottom. A run opens it and leaves the focus in the editor.

- **Before the first run**, the view is hidden.
- **Which run:** the last one of the active editor, when that is a console or the file that ran last. With any other editor, the view stays as it is.
- **Header:** the connection with its role, or the name of the console, what the run is doing and for how long, and **Cancel**.
- **Messages:** one row for each statement with its first line, the affected rows or the number of results, its time, or its error. It leads to the statement in the editor.
- **One tab for each result.** At the end, the run shows the first result, or the messages when there is none or a statement failed.
- The grid draws only the rows and columns in sight. The arrow keys, `Home`, `End`, `Page Up` and `Page Down` move the active cell, and `Shift` extends the selection.

### 4.1 Values

The driver is asked for its data format 8 (`dataFormatSupport`), only for these sessions. The default format cuts a `TIMESTAMP` to milliseconds and gives a `BOOLEAN` as a number.

| Value | Shown as |
| :--- | :--- |
| `NULL` | `NULL` in italics and another color, with its own label for screen readers. An empty string is an empty cell |
| `DECIMAL` | Without an exponent |
| `REAL` | The shortest number that is the same `REAL` |
| `BOOLEAN` | `TRUE`, `FALSE` |
| `TIMESTAMP` | `YYYY-MM-DD HH:MM:SS.FFFFFFF`, its precision |
| `VARBINARY`, `ST_GEOMETRY`, `ST_POINT` | Hexadecimal digits |
| `NCLOB`, `CLOB`, `BLOB`, `TEXT` | The beginning, which comes with the row (about 1,000 characters), with `…` when there is more |
| A text with more than 300 characters | Its first 300 and `…`. The view does not get the rest |
| A line break | `↵`: a cell has one line |

- **The rest of a large value** takes at least one request, so it is read only when the value is opened, copied or exported, and only while the session is open. It stays the value that the query found, also when another session changes or drops the table. The driver gives the bytes of a text as CESU-8, where a character outside the Basic Multilingual Plane has six bytes.
- **Size of a request:** 4,194,304 characters or bytes. The driver asks for 204,800 by default, and each request costs a round trip.
- **One value per request:** SAP HANA answers only one of several locators in a request, refuses the locator of another session (1033), and closes the session when a second request arrives before the first one is answered. It needs about 0.03 ms for a request, so the time is that of the network. The first 1,024 characters or bytes come with the row, and neither the data format nor the packet size changes that. Only the query can avoid the requests: `TO_NVARCHAR(<column>)` gives the whole text with the row, also with 320,000 characters.
- `Enter` or a double-click opens a value in a read-only editor (scheme `hanasql-value`), at most the first 48 MB of a text or 24 MB of binary data, which has two digits for each byte. VS Code opens no file over 50 MB for an extension. A message says when there is more. The export writes values of any size.
- The value of an `OUT` parameter is read with the reply, up to 50 MB: the driver can't start it again.

### 4.2 Copy and export

| Action | Format |
| :--- | :--- |
| Copy (`Ctrl+C`), Copy with Headers, also in the context menu of the grid | One cell goes as it is. Several have a tab between the columns. A value with a tab, a line break or `"` is in quotes. `NULL` is empty |
| Copy as Markdown, in the context menu of the grid | A table with a header, also for one cell. Numbers stand at the right. `NULL` is the word, a line break is `<br>`, and the characters that Markdown would read have a `\` before them |
| Export… | A file in a format of §4.3: all rows of the result, also those that are not in the grid yet, or the selected cells |

**Copying** stops at 50,000,000 characters, and with a value that is too large to be read as a whole. The clipboard then stays as it was, and the message leads to the export. It can be cancelled while it reads large values, and then ends at once.

**The form of the export** opens between the toolbar and the grid, so that the selection stays in sight and can still change.

- It starts with **All rows** each time: a selection that was forgotten must not leave rows out. **Selected cells** names their number.
- It starts with the format and the options of the last export, in any window. They are kept in the `globalState` of the extension.
- For `INSERT` statements, an input box asks for the table. It starts with the first name after the `FROM` of the query, if that is one, and takes only a name with up to three parts.
- `Escape` closes the form.

**The export is complete, or leaves the file as it was:**

- It writes text in parts of about 1,000,000 characters, and a large value part by part as it arrives (§4.1), so its memory depends neither on the number of rows nor on the size of a value.
- The rows go to a temporary file next to the chosen one, which takes its place at the end. An export that is cancelled or fails deletes the temporary file. A session that ends meanwhile is such a failure.
- **Progress and disk space** are those of `data-export.md` §3.1. Nothing is counted: a second run of the query can be expensive, or change something. The number of rows is known only for the selected cells, and for a result that was read to its end before the export.
- **Cancelling ends it at once**, also when the network is silent and the database never answers. A page of rows that is still on its way stays available for the next export.
- **Windows can refuse to replace the chosen file**, because another program has it open or it is read-only. This is checked before the first row is read: the rows that the grid does not keep can be read only once.
- **The selected cells** are all in the grid, so only the rest of a large value can be missing.
- **Something is missing before it starts:** the session has ended before the last row or before the end of a large value, an earlier export has read rows that the grid did not keep, or an `OUT` parameter is larger than what was read. A modal question says what is missing, and only a clear yes exports the rest. When more was lost by the time the export really starts, it fails: the dialog for the file can stay open for a long time, and a second export of a result waits for the first.
- The rows that it reads stay in the grid up to its limit, so that the user can still scroll.

**Nothing else writes results to disk.**

### 4.3 Formats of an export

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Data Types" § Typed Constants
> Source: SAP HANA Spatial Reference for SAP HANA Platform, "ST_GeomFromWKB Method"
> Source: SAP HANA Cloud, SAP HANA Database Vector Engine Guide, "Constructing and Serializing Vectors"

All files are in UTF-8. A value has the text of the grid (§4.1), and the type of its column decides how the file writes it.

| Format | File |
| :--- | :--- |
| CSV (`.csv`) | Lines end with CRLF. Options: the delimiter (`,`, `;`, a tab or `\|`), a header, a byte order mark, and the text for `NULL`. The default is `,` with a header and a mark, and nothing for `NULL` |
| Compressed CSV (`.csv.gz`) | The same file, compressed with gzip |
| Excel Workbook (`.xlsx`) | §4.4 |
| JSON (`.json`) | An array with one object for each row, on a line of its own |
| JSON Lines (`.jsonl`) | One object on each line |
| SQL INSERT Statements (`.sql`) | One statement for each row, with the names of the columns in quotes. SAP HANA takes only one row in `VALUES` |

| Value | CSV | JSON, JSON Lines | SQL |
| :--- | :--- | :--- | :--- |
| `NULL` | The text of the option | `null` | `NULL` |
| Empty string | `""` | `""` | `''` |
| Whole number, `DECIMAL` | As it is | A number with all digits | As it is |
| `REAL`, `DOUBLE` | As it is | A number with all digits | With an exponent when it is very large or small: `1e+300` |
| `BOOLEAN` | `TRUE`, `FALSE` | `true`, `false` | `TRUE`, `FALSE` |
| `DATE`, `TIME` | As it is | Text | `DATE'…'`, `TIME'…'` |
| `TIMESTAMP`, `SECONDDATE` | As it is | Text | `TIMESTAMP'…'` |
| `VARBINARY`, `BLOB` | Hexadecimal digits | Text with hexadecimal digits | `X'…'` |
| `ST_GEOMETRY`, `ST_POINT` | Hexadecimal digits | Text with hexadecimal digits | `ST_GeomFromWKB(X'…')` |
| `REAL_VECTOR` | As it is | An array | `TO_REAL_VECTOR('…')` |
| Any other, also `NCLOB`, `CLOB` and `TEXT` | As it is | Text | `'…'` with `''` for a quote |

- **CSV:** a value with the delimiter, `"`, a line break or a space at an end is in quotes, and so is a text that is the one for `NULL`. A large value that arrives in parts is always in quotes, because its rest is not known when it starts.
- **JSON** has each name once in an object: a second column `A` is `A_2`, or the next number that no column has. Many programs read a number as `DOUBLE`, and lose digits after the 15th.
- **SQL:** a NUL ends the text of a statement for SAP HANA (257), so it becomes `' || CHAR(0) || '`. The names of the columns are those of the result, which the table has to have.
- **Geometries in SQL:** the database gives them as well-known binary, which has no coordinate system. `ST_GeomFromWKB` then takes the system 0, also for a column with another one. The message after the export says so.

### 4.4 Excel workbooks

> Source: https://support.microsoft.com/en-us/office/excel-specifications-and-limits-1672b34d-7043-467e-8e27-269d656771c3 § Worksheet and workbook specifications and limits, § Calculation specifications and limits

A writer of our own gives the parts of the ZIP file one after the other, without a dependency. The texts stand in their cells and not in a shared table, which would need the memory for all of them.

| Value | Cell |
| :--- | :--- |
| `NULL` | No cell |
| Empty string | An empty text |
| Whole number, `DECIMAL` | A number with the digits of its type after the point. With more than 15 digits, a text: Excel would change the others to 0 |
| `REAL`, `DOUBLE` | A number. A text outside of `2.2250738585072014e-308` to `9.99999999999999e307` |
| `BOOLEAN` | A Boolean |
| `DATE`, `TIME`, `SECONDDATE` | A date or time. A text for what Excel does not have: days before 1 March 1900, because Excel counts a 29 February 1900, and the time `24:00:00` |
| `TIMESTAMP` | As above, to the millisecond |
| Any other | A text, never a formula. A character that XML does not have is written as `_x0001_`, which Excel reads |

- The first row has the names of the columns. It is bold and stays in sight. The first width of a column follows its type.
- **Rows:** a sheet has 1,048,576 rows with its header. More rows go on in a next sheet, which has the header again. The same happens after 1,000,000,000 characters, because the size of a part of a ZIP file is limited to 4 GB.
- **Columns:** with more than 16,384, the export fails before it writes anything.
- **Size:** the file has at most 4 GB, because it is written without the extension of the ZIP format for larger ones. An export that reaches this size fails.
- **A workbook that will not fit** ends early when the number of rows is known (`data-export.md` §3.1). From 64 MB on, its final size is estimated after each part, as `<size> × <all rows> / <rows so far>`. The export fails when the estimate is more than `2 − <size> / 4 GB` times the limit: twice the limit at first, when the first rows say little about the others, and the limit itself at the end.
- **Characters:** a text is cut after 32,767. Of a large value, only so much is read.
- The message after the export names the number of sheets, of values that were cut, and of numbers that are texts.

---

## 5. Commands

| Command | Title | Where |
| :--- | :--- | :--- |
| `hanasql.runStatement` | SAP HANA: Run Statement or Selection | `Ctrl+Alt+Enter` (`Cmd+Alt+Enter`) and the context menu, for the language `hanasql` and for a selection in the languages `hdb…`; the run button of the editor for `hanasql` |
| `hanasql.runFile` | SAP HANA: Run All Statements of File | Menu of the run button, for the language `hanasql` |
| `hanasql.cancelRun` | SAP HANA: Cancel Running SQL | Command Palette during a run. The view has a button of its own |
| `hanasql.copyCells`, `hanasql.copyCellsWithHeaders`, `hanasql.copyCellsAsMarkdown` | Copy, Copy with Headers, Copy as Markdown | Context menu of the grid, also of a data preview |

- The button, the key and the entries of the menus and of the Command Palette need a connection in the settings.
- A file without a connection asks for one, as the other features do.
- Nothing runs in Restricted Mode, and nothing runs without one of the first two commands.
