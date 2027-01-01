# SQL Console (`sql-console.md`)

**Status:** Active
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** `src/connectivity/sql-console.ts` (session, transactions, history), `src/connectivity/vscode-sql-consoles.ts` (editors, commands, status bar), `src/connectivity/hdb-driver.ts` (`LastingSession`), `src/connectivity/vscode-run-sql.ts` (runs)
**Tests:** `test/sql-console.test.ts`, `test/host/sql-console.test.ts`, `test/live/live.test.ts` (`live-access.md` §6)

An SQL editor that belongs to one connection and keeps its session. Statements, values, results and errors are those of [run-sql.md](run-sql.md); this file has the differences. The answers of a system are those of SAP HANA 2.0 SPS 08 (2.00.089.06).

---

## 1. Editor

> Source: Internal implementation plan

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

| Part | Value |
| :--- | :--- |
| URI | `hanasql-console:/<connection> <n>.sql?<connection>`; `/` and `\` of the name are `_` in the path. `<n>` counts up per connection and is not used twice in a window |
| Language | `hanasql`, so completion, checks, hover and formatting work as in a file |
| Connection | The one of the query, for as long as the console exists. It follows a new name of the connection until VS Code restarts, also while the console is closed. The commands that select a connection for a file refuse a console |
| Catalog of the editor | Used, as after selecting the connection for a file (`editor-catalog.md` §4.1) |
| Workspace index | As an unsaved document |
| XS Classic repository, HDI container | A console is not a file of either: their menus and "activate on save" leave it out |

Several consoles can be open for one connection. Each has its own session, results and history.

### 1.1 What is stored

Statements can contain passwords and personal data.

- **Nothing is written to disk by default.** The text is a file in the memory of the extension, and is gone after a restart of VS Code.
- `hanasql.console.keepText` (default `false`, only in the user settings) keeps the text of the open consoles in the storage of the workspace, unencrypted. Turning it off, and closing a console, deletes it.
- The history (§4), values of `?` and results are in memory only, also with the setting.
- VS Code writes a backup of an editor with unsaved changes one second after the last change (`files.hotExit`). A console is therefore saved to its file in memory 300 ms after the last change. Closing it asks nothing about unsaved text.
- **Saving a console must not save another file, and must not change its text while the user types.** VS Code has no way to save a given file without the actions on save: `TextDocument.save` runs them, and the command `saveWithoutFormatting` saves the active editor, whatever that is when the command arrives. So:
  - The console is saved with `TextDocument.save`. Meanwhile, the formatter of the extension gives no edits, so `editor.formatOnSave` changes nothing. `files.insertFinalNewline` can add a line at the end, which does not move the cursor. A formatter of another extension is not held back.
  - `files.trimTrailingWhitespace` and `files.trimFinalNewlines` apply as in every file, except when they would take away spaces or empty lines in front of the cursor. Then the console is saved 700 ms after the last change, when most users have typed on, and with the command. A switch to another editor within a few milliseconds of it can still save that one.
- An editor that VS Code restores without a text is closed.
- A console that was closed can be opened again in the same window (**Reopen Closed Editor**). It has its text, and no session. With the setting, its text is kept again from then on.

---

## 2. Session

> Source: hdb@2.31.1 (npm): lib/Client.js, lib/protocol/Connection.js, lib/protocol/Transaction.js, lib/protocol/ResultSet.js
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "ALTER SYSTEM CANCEL [WORK IN] SESSION Statement (System Management)" § Syntax, § Description
> Source: SAP HANA Configuration Parameter Reference, "session" `idle_connection_timeout`

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

| State | Meaning | Next run |
| :--- | :--- | :--- |
| New | Restored after a restart, or opened again after closing | Opens a session |
| Open | From the login, right after the console opens, until one of the ends below | Uses it |
| Lost | The session ended, and the user did not close the console | Asks whether to open a new session |

- Local temporary tables, session variables, the current schema and prepared statements last until the session ends.
- **One run at a time in each console.** A request for another one is ignored while the last run is being stopped, or while a login for a run is under way. Different consoles, and one file, can run at the same time. The view shows the last run of the console in the active editor.
- A new run closes the results of the last one (§2.1), as a run of a file does.
- A console that is closed during a login gets no session, and its statement does not run.
- The session stays on its system when the settings of the connection change. The questions on a productive system (`run-sql.md` §1.1) follow the role in the settings, as long as host, port, database and user are the same.
- The end of a session waits at most 5 seconds for the database, so that a network that is gone holds nothing up.

| End | Rule |
| :--- | :--- |
| The user closes the console | §3.2 |
| The database, an administrator or the network ends it | The driver reports it at once, also while nothing runs. Lost |
| 8 hours without use | Lost. Never while a statement runs or changes are not committed: only the user decides about those. The database has a limit of its own, 1,440 minutes by default |
| VS Code ends | The database rolls back what is not committed. An extension cannot ask at that point |

**A lost session is never replaced silently.** The status bar says so, and a message as well when it had changes that were not committed. The next run asks first, and says what is gone. Without a clear yes, nothing runs. The extension never repeats a statement. A new session keeps the mode of auto-commit.

### 2.1 Results

- The session stays open, so the results of a run are closed instead of it: by the next run of the console, and after 10 minutes without a request. An open cursor keeps old versions of rows alive in the database.
- A cursor stays open after a `COMMIT` and a `ROLLBACK`: more rows can still be read.
- A large value cannot be read any more once its result is closed.

### 2.2 Cancel

**Cancel** ends only the statement, and the session goes on:

```sql
ALTER SYSTEM CANCEL SESSION '<connection_id>'
```

- It is sent in a second session with the stored password. A user needs no privilege for an own session, and gets error 258 for one of another user. Temporary tables, session variables and the current schema stay.
- With another host, port, database or user in the settings, it is not sent: the number of the session would mean another one there.
- A statement that still waits for an earlier request is not sent any more.
- It has no effect on a session that does nothing. When the statement still runs 3 seconds later, it is sent again, up to 5 times.
- **A system that is fully busy can answer nobody for a while**, neither a login nor a session that is open already. The statement then goes on. When it is not cancelled after 5 seconds, a message offers **End Session**, and so does each further **Cancel**. The requests go on meanwhile.
- When the requests fail, for example without a stored password, a question offers to end the session instead.
- Ending the session frees the console at once. The database rolls back a statement that it finds without a session. Without its reply, this is not certain: a change can have ended just before.

What the statement replies, and what happens to earlier changes, differs with auto-commit:

| Auto-commit | Statement | Reply | Transaction |
| :--- | :--- | :--- | :--- |
| On | Any | Error 139 | The statement is rolled back, earlier ones are committed |
| Off | Query, change, block with either of them | Error 139 | **Rolled back as a whole**, with the earlier changes |
| Off | `DO` block that only waits (`SLEEP_SECONDS`) | Success | Goes on, with its changes |

- With auto-commit off and earlier changes, **Cancel** therefore asks first: **Cancel and Roll Back**. So do the questions of a new run and of closing the console.
- After a request to cancel, a `DO` or `CALL` that replies without an error counts as cancelled: the reply does not say whether all of its work is done. A query counts as cancelled as well, and its rows are thrown away. Any other statement is done when it replies without an error.
- **The console sends nothing until the request is answered.** A statement can end by itself at the same moment, and the request then ends the next one of the session.
- Without the answer to the question about the session, the statement goes on, and the statements after it do not run.

---

## 3. Transactions

> Source: hdb@2.31.1 (npm): README.md § Controlling Transactions; lib/protocol/Transaction.js
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SET TRANSACTION AUTOCOMMIT DDL Statement (Transaction Management)" § Description

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

| Mode | Behavior |
| :--- | :--- |
| Auto-commit on (default) | The database commits every statement on its own |
| Auto-commit off | Changes last until a `COMMIT` or `ROLLBACK`, by the buttons or as a statement |

**Whether there are changes** is what the database says: each reply has flags for the start of a transaction that writes and for its end (`writeTransactionStarted`, `committed`, `rolledBack`). The text of the statements says too little: a procedure can commit. The flag is also set by `SELECT … FOR UPDATE`, `SAVEPOINT`, `EXPLAIN PLAN`, an `UPDATE` of no row, and work on a local temporary table.

- **DDL commits**, also the changes before it, unless `SET TRANSACTION AUTOCOMMIT DDL OFF` ran.
- A statement that fails leaves the changes before it open.
- The command for a plan adds no changes of its own in either mode (`query-plan.md` §2.1).
- The driver sends the mode with each statement, so a `SELECT` after turning auto-commit on would commit earlier changes. Turning it on with changes therefore asks first: **Commit** or **Roll Back**.
- The question on a productive system (`run-sql.md` §1.1) comes for each statement, not for the commit.

### 3.1 What the console shows

The status bar has the connection with its role (`connections.md` §5), and next to it:

| State | Text | Background |
| :--- | :--- | :--- |
| New | `No Session` | |
| Open, auto-commit on | `<schema> · Auto-Commit` | |
| Open, auto-commit off | `<schema> · Manual Commit` | |
| Open, with changes | `<schema> · Not Committed` | `statusBarItem.warningBackground` |
| Lost | `Session Ended` | `statusBarItem.warningBackground` |

- A click lists the actions of §5 that fit the state.
- The current schema is read when the session opens, and after each run that did more than read.
- The view with the results names the console instead of the connection.

### 3.2 Closing

An extension cannot keep an editor from closing. The session therefore stays until these questions are answered, one after the other:

| State | Question | Without an answer |
| :--- | :--- | :--- |
| A statement runs, or an export | **Stop It and Close**, with a note when that rolls back changes (§2.2) | The console opens again |
| Changes are not committed | **Commit** or **Roll Back** | The console opens again |

A commit that fails opens the console again as well. The session ends after that. Moving an editor to another group does not close the console.

---

## 4. History

The last 200 statements that ran in the console, with their time of day, duration and outcome, the newest first. The same text is listed once.

Choosing one does not run it: it is selected in the console, or added at its end when no statement has exactly this text any more. The same text within a longer statement does not count. The usual key then runs it.

---

## 5. Commands

| Command | Title | Where |
| :--- | :--- | :--- |
| `hanasql.openConsole` | SAP HANA: Open SQL Console | Row and context menu of a connection; the Command Palette asks for the connection. **Open Query** of a data preview opens one with the query (`data-preview.md` §4) |
| `hanasql.commitConsole` | SAP HANA: Commit | Title of the editor while auto-commit is off |
| `hanasql.rollBackConsole` | SAP HANA: Roll Back | As above |
| `hanasql.toggleAutoCommit` | SAP HANA: Turn Auto-Commit On or Off | Menu of the title |
| `hanasql.showConsoleHistory` | SAP HANA: Show Console History | Title of the editor |
| `hanasql.renewConsoleSession` | SAP HANA: Open New Session for Console | Menu of the title. An open session ends as in §3.2 |
| `hanasql.debugConsole` | SAP HANA: Debug SQL Console | Title of the editor. Attaches the debugger to the session, and logs in first when there is none (`sqlscript-debugger.md` §2). The debugger ends with the session |
| `hanasql.showConsoleActions` | SAP HANA: Show Console Actions | Status bar |

All but the first work on the console in the active editor, and the Command Palette lists them only there. Commit, roll back and the mode need a console without a statement that runs.
