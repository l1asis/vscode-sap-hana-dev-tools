# Debug SQLScript

Stop in a procedure, function or library while it runs on SAP HANA, go on step by step, and look at its variables and table variables.

![Debugging a procedure: a breakpoint in its file, the call from an SQL console that waits there, the rows of a table variable, a step to the next line, and the result](../media/debugger.gif)

SAP doesn't document the interface for this. It works on SAP HANA 2.0 SPS 08, for procedures of the XS Classic repository, of an HDI container and of SQL scripts. It has not been tried on other versions or on SAP HANA Cloud. An update of the database can change it.

## Start

1. [Open an SQL console](sql-console.md#open-a-console) for the connection.
2. Open the file of the procedure, and click left of a line number to set a breakpoint. It counts for the calls that you start after that.
3. In the console, choose **Debug SQL Console** in the editor title.
4. Run the `CALL` in the console. It waits at the breakpoint, and VS Code shows the line.

The file can be unsaved, but the procedure has to be in the database: the debugger runs the version there. Without a file, choose [**Open Definition**](catalog.md#work-with-an-object) in the catalog and set the breakpoint there. A procedure that you step into opens from the database when your workspace has no file for it.

To end, click **Disconnect**. A call that waits goes on to its end. To stop the call itself, use [**Cancel**](sql-console.md#cancel) in the console.

## While a call waits

| You want to | Use |
| :--- | :--- |
| Go on to the next breakpoint | **Continue** |
| Run one statement | **Step Over** |
| Go into the procedure that is called | **Step Into** |
| Run the rest of the procedure | **Step Out** |
| See a value | The view **Variables**, or the mouse over a name in the code |
| Follow a value | The view **Watch**, with the name of a variable |

- **Table variables and arrays** show their size. Expand one to see its first 100 rows or elements. For this, the extension writes the rows into a table in your current schema and drops it right away, so you need the right to create tables there.
- **Variables are those of the procedure that waits.** The database has none for its callers in the **Call Stack**.
- **You can't change a value**, and variables of a row type (`ROW`) show none.

## Conditional breakpoints

Right-click a breakpoint and choose **Edit Breakpoint…** to stop only when a condition is true, such as `amount > 100`. Write the variables without a colon.

## When a breakpoint stays gray

Move the mouse over it to see the reason.

| Reason | What to do |
| :--- | :--- |
| The file differs from the database | Activate, deploy or run the file, then start the debugger again |
| The object is not in the database | Check the schema and the connection |
| A privilege is missing | You need `EXECUTE` and `DEBUG` for the procedure or its schema. You have both for your own procedures. For an HDI container, its administrator grants them on the schema of the container |
| The object is encrypted | The database doesn't debug it |

**Scalar functions** stop only when a procedure or table function assigns their result to a variable and has a breakpoint itself. In a `SELECT`, they never stop.

If you change a procedure while you debug, start the debugger again.

## Debug another program

The debugger can also stop in the calls of an application. Choose **Run > Add Configuration…** and **SAP HANA SQLScript**, or write the configuration into `.vscode/launch.json`:

```json
{
  "type": "hanasql",
  "request": "attach",
  "name": "Debug the web application",
  "connection": "SALES",
  "applicationUser": "JANE"
}
```

`connection` is the name of a [connection](connections.md). Add one of these to say which sessions stop:

| Property | Sessions |
| :--- | :--- |
| `connectionId` | One session, by its number: `SELECT SESSION_CONTEXT('CONN_ID') FROM DUMMY;` |
| `debugToken` | Those that ran `SET 'DEBUG_TOKEN' = '<token>';` |
| `applicationUser` | Those with this application user |
| `user` | All sessions of this database user |

To debug the sessions of another database user, that user must grant you `ATTACH DEBUGGER`.

**Sessions that wait keep their locks.** With `user` and `applicationUser`, other programs can wait at your breakpoints as well. The extension asks before it starts with them, and on each productive system.

## Use a debugger from SAP

An SQL console also works with another debugger. Run `SET 'DEBUG_TOKEN' = 'my-token';` in the console, let the debugger attach to connections with this token, and run the `CALL`. After a [new session](sql-console.md#when-the-session-ends), set the token again. These steps follow the documentation of SAP and are not tested.

- **SAP HANA Database Explorer**, an extension for VS Code, has a debugger from version 1.39. It needs a license or a trial of SAP HANA Cloud, and SAP describes its debugger for SAP HANA Cloud only.
- **For XS Classic**, there are SAP HANA studio and the SAP HANA Web-based Development Workbench.
