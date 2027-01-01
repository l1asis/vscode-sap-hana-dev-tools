# SQL Console

An SQL console is an editor that belongs to one connection and keeps its session. Temporary tables, session variables and the current schema last from one run to the next, until you close it. A `.sql` file starts a new session with [each run](run-sql.md#good-to-know).

## Open a console

Click **Open SQL Console** next to a connection in the **SAP HANA** view, or run **SAP HANA: Open SQL Console** in the Command Palette. You can open several consoles for one connection. Each has its own session.

Write SQL as in a `.sql` file, with completion and checks. [Running statements](run-sql.md) works the same way: `Ctrl+Alt+Enter` (`Cmd+Alt+Enter` on macOS) runs the statement at the cursor or the selection. The results, the form for `?` and the questions on productive systems are the same too, and so are the [plans](query-plan.md).

The status bar shows the connection with its role. Next to it are the current schema and the state of the console. Click it for the actions that are possible.

| Status bar | Meaning |
| :--- | :--- |
| **SALES · Auto-Commit** | The database commits each statement |
| **SALES · Manual Commit** | You commit, and nothing is waiting |
| **SALES · Not Committed** | There are changes that you haven't committed |
| **Session Ended** | The session was lost, see [below](#when-the-session-ends) |
| **No Session** | The next run opens one |

Consoles can run at the same time, with one run in each. The results in the panel are those of the console in the active editor.

## Commit and roll back

A new console commits each statement right away. Turn this off with **Turn Auto-Commit On or Off** in the menu of the editor title or in the status bar. **Commit** and **Roll Back** then appear in the editor title. You can also run `COMMIT` and `ROLLBACK` as statements.

- **Statements such as `CREATE TABLE` commit** the changes before them as well. The statement `SET TRANSACTION AUTOCOMMIT DDL OFF` changes that for the session.
- **The database decides what is waiting.** `SELECT … FOR UPDATE`, or an `UPDATE` that changes no row, also counts as a change.
- **Uncommitted changes lock their rows** for everybody else.

If you close a console with uncommitted changes, it asks whether to commit them or roll them back. Without an answer, it opens again. When you close VS Code, nothing can ask, and the database rolls the changes back.

## Cancel

**Cancel** stops the statement and keeps the session with its temporary tables. With auto-commit off, the database also rolls back your earlier uncommitted changes, so the console asks first.

For this, the extension opens a second session for a moment. If that isn't possible, for example because the password isn't stored, it offers to end the session of the console instead.

A system that is fully busy can take a while to react, and the statement goes on until then. After 5 seconds, a message offers **End Session**, so that you can go on in a new session. Temporary tables and uncommitted changes are lost then. Check whether a change was done before you repeat it.

## Run a statement again

**Show Console History** in the editor title lists the last 200 statements that ran in this console, with their time and outcome. Choose one to select it in the editor. It doesn't run until you run it.

## When the session ends

A session can end without you: the network fails, an administrator ends it, or you don't use the console for 8 hours. It never ends by itself while a statement runs or changes are waiting.

The status bar then shows **Session Ended**. Temporary tables and session variables are gone, and the database has rolled back what wasn't committed. The next run asks whether to open a new session. The extension never repeats a statement by itself.

**Open New Session for Console** in the menu of the editor title starts with a clean session whenever you want one.

## Debug a procedure

This extension has no SQLScript debugger, because SAP has not published the interface for one. You can use a debugger from SAP next to it:

- **SAP HANA Database Explorer**, an extension for VS Code, has one from version 1.39. It needs a license or a trial of SAP HANA Cloud, and SAP describes its debugger for SAP HANA Cloud only.
- **For XS Classic**, use SAP HANA studio or the SAP HANA Web-based Development Workbench.

The debugger can attach to the session of a console:

1. Run `SET 'DEBUG_TOKEN' = 'my-token';` in the console. Choose any token of up to 32 characters.
2. In the debugger, attach to connections with this debug token, and set breakpoints in the procedure.
3. Run the `CALL` in the console. It waits at the breakpoint until you go on in the debugger.

You need the privileges `EXECUTE` and `DEBUG` for the procedure. To debug in the session of another user, that user must also grant you `ATTACH DEBUGGER`.

If the debugger takes a connection ID instead, as in studio, run `SELECT SESSION_CONTEXT('CONN_ID') FROM DUMMY;` in the console. After a [new session](#when-the-session-ends), set the token again. In a `.sql` file, this doesn't work, because each run has its own session.

The steps follow the documentation of SAP. They are not tested with a debugger from SAP yet.

## What is stored

Statements can contain passwords and personal data, so a console writes nothing to disk. Its text and its history are gone when you close VS Code. To keep SQL, save it in a `.sql` file.

With [`hanasql.console.keepText`](settings.md#hanasqlconsolekeeptext), the text of open consoles is there again after a restart. It is stored without encryption. The history and the results are never stored.

While VS Code is open, **View: Reopen Closed Editor** brings a closed console back with its text and a new session.

SQL consoles are not tested on SAP HANA Cloud yet.

## Learn more

The [specification](../specs/connectivity/sql-console.md) has every rule.
