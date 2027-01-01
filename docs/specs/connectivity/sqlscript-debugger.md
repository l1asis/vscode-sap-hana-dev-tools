# SQLScript Debugger (`sqlscript-debugger.md`)

**Status:** Active
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`. Checked on SAP HANA 2.0 SPS 08 only
**Implementation:** `src/connectivity/debug-client.ts` (the protocol of the database), `src/connectivity/debug-sources.ts` (files and objects), `src/connectivity/debug-adapter.ts` (the Debug Adapter Protocol), `src/connectivity/vscode-debugger.ts` (commands, configurations)
**Tests:** `test/debug-client.test.ts`, `test/debug-sources.test.ts`, `test/debug-adapter.test.ts`, `test/host/debugger.test.ts`, `test/live/live.test.ts` (`live-access.md` §6)

Debugs procedures, functions and libraries that a session of the database runs. The answers of a system are those of SAP HANA 2.0 SPS 08 (2.00.089.06).

---

## 1. Interface of the database

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "M_DEBUG_SESSIONS System View", "M_DEBUG_CONNECTIONS System View"
> Source: https://help.sap.com/doc/63cef00e229b4010be06cfa01e1d338b/2.0.03/en-US/SAP_HANA_SQL_Command_Network_Protocol_Reference_en.pdf (SAP HANA Platform 2.0 SPS 03) § Message Type, § Part Kind
> Source: https://help.sap.com/doc/sap-api-policy/latest/en-US/API_Policy_latest.pdf (v.4.2026a) § 1.1 Published APIs, § 1.2 Non-Published APIs

**No guide describes this interface**, and the network protocol has no messages for debugging. SAP gives no support for it, and a revision can change it. So:

- The client asks for the version that it was written for (§1.2), and ends with a message when the server refuses it.
- An answer that it does not know is reported, never guessed.
- It only debugs. It changes no object and no variable. §4.3 has the one table that it creates for a moment.

`SYS.DEBUG(IN INPUT NCLOB, OUT OUTPUT NCLOB)` takes one request in JSON or a list of them, and gives a list of answers. `EXECUTE` on it belongs to `PUBLIC`.

```jsonc
// request
{ "type": "request", "seq": 1, "command": "<command>", "arguments": {}, "contextId": "<context>" }
// answer
{ "type": "response", "command": "<command>", "requestSeq": 1, "seq": 1, "body": {}, "status": { "code": 0, "running": false, "message": "", "internalCode": 0, "internalMessage": "" } }
// event
{ "type": "event", "event": "<event>", "contextId": "<context>", "seq": 1, "body": {} }
```

- `arguments` is always needed. A member that the command does not know is an error.
- `status.code` is 0 when it worked. 1: a part of the body has a status with the reason.
- Before `init`, a wrong request fails the `CALL` with the SQL error 403.

### 1.1 Commands

| Command | Arguments | `contextId` | Use |
| :--- | :--- | :--- | :--- |
| `init` | `clientVersion`, `timeout` (seconds, 3600 without it), `connectionType` (`main`, `event`, `general`), `sessionId` (for all but `main`) | No | Starts a debug session, or joins it. `body.sessionId` |
| `attach` | `connections`: list of `{ type, values }` with texts, `maxConcurrentDebugContexts` | No | `type`: `CONNECTION_ID`, `USER_NAME`, `APPLICATION_USER_NAME`, `DEBUG_TOKEN`. `body.contexts` has those of connection IDs |
| `setBreakpoints` | `breakpoints`: list of `{ handle, language: "sql", type: "line", location: { line, resourceIdentifier: { namespace, name } }, attributes: { condition, conditionType: "isTrue" } }` | No | `handle` is a number that the client chooses. Adds to those that exist |
| `deleteBreakpoints` | `handles` | No | |
| `backtrace` | | Yes | The frames, the outermost first |
| `continue` | `stepAction`: `next`, `in`, `out`, `finishFrame`, or none | Yes | |
| `saveTable` | `handle`, `target: { schema, table }` | No | Writes a table variable or an array to a new column table. An array gets the one column `column`. 405 for a name that exists or that is a temporary table |
| `ping` | `resetTimeout` | No | |
| `term` | | No | Ends the debug session. Calls that wait go on |
| `getPendingEvents` | | No | Only on the connection of the type `event`. Waits until there is an event |

### 1.2 Sessions

| Connection | Use |
| :--- | :--- |
| `main` | All commands |
| `event` | `getPendingEvents`, one call after another |

- The server accepts the client versions 1 to 11. Conditions need 5, and the frames of `backtrace` need 6. The client asks for 11, and for less down to 6 when the server refuses a version.
- When the connection `main` ends without `term`, the calls that wait go on by themselves.
- The client sends `ping` with `resetTimeout` every 5 minutes, so that the session does not end while the user looks at a variable.

### 1.3 Events

| Event | Body | Meaning |
| :--- | :--- | :--- |
| `onToggleBreakpoints` | `breakpoints`: `handle`, `line`, `status`, `code`, `message` | The final line of each breakpoint. One on a line without code moves to the next line with code, and one after the end to the last |
| `onAttach`, `onDetach` | `connectionId` | A session that fits the filter runs something, or has ended |
| `onBreak` | `cause`, `handle`, `location` | The context waits |
| `onExecutionStart`, `onExecutionEnd` | `location` | The outermost procedure. `(DO statement)` for a block. A call that is cancelled while it waits has only `onExecutionEnd`: then it waits no more |
| `onWarning` | `value`: `code`, `message` | 220: the procedure changed after the debug session began, and is not debugged. 9: a scalar function stops only when a procedure or table function that has a breakpoint itself assigns its result to a variable. In a `SELECT`, it does not stop |
| `onCompileForDebugStart`, `onCompileForDebugEnd` | | Not used |
| `onTerm`, `onSessionEnd` | | The debug session is over |

---

## 2. Attaching

A debugger attaches to sessions. It does not start the procedure: another session calls it.

| Configuration | Attaches to |
| :--- | :--- |
| `"console"`: the name of an SQL console, such as `DEV 1`. Default: the active one, or the one that the user picks | `CONNECTION_ID` of the session of the console. It is opened when it has none |
| `"connectionId"` | `CONNECTION_ID` |
| `"debugToken"` | `DEBUG_TOKEN`, a session variable of up to 32 characters |
| `"user"`, with an optional `"applicationUser"` | `USER_NAME`, or `APPLICATION_USER_NAME` |

- At most one of them. `"connection"` names the connection of the settings for all but a console, which has its own.
- **`user` catches every session of the user**, also those of other programs. It is never a default, and the extension asks before it attaches.
- On a productive connection, the extension asks before it attaches: a session that waits keeps its locks.
- The filter is sent after the breakpoints, at `configurationDone`, so that the first call stops already.
- `maxConcurrentDebugContexts` is 1 for a console or a connection ID, and 10 for the others.

### 2.1 Privileges

> Source: SAP HANA Security Guide for SAP HANA Platform, "Privileges", "Object Privileges (Reference)"

| Privilege | Needed for | Without it |
| :--- | :--- | :--- |
| `EXECUTE`, `DEBUG` on the procedure or its schema | Breakpoints. The owner has both. Objects of the repository `[XSC]` belong to `_SYS_REPO` | The breakpoint has the code 108 |
| `ATTACH DEBUGGER` on the user | The sessions of another user. Only that user can grant it | `attach` has the code 55 |

The message of the database is shown with the breakpoint, or ends the start.

---

## 3. Files and objects

A breakpoint of the database has an object and a line of its definition. The lines of a file can be others: a `.sql` file has several statements, and a deployment can change the header.

| Step | Rule |
| :--- | :--- |
| 1 | The routine of a line in a file is the last one whose `PROCEDURE`, `FUNCTION` or `LIBRARY` starts at or before the line, with or without `CREATE [OR REPLACE]` or `ALTER`. Before the first one, it is the first. The members of a library belong to the library |
| 2 | The object is the one of `SYS.PROCEDURES`, `SYS.FUNCTIONS` or `SYS.LIBRARIES` with its name, in its schema when the file names one. Without a schema, the current schema of the connection, then the schema of its HDI container, then the only one that has the name |
| 3 | The lines fit by their text, without the blanks around it and without a `;` at the end: in a script, the last `END;` is `END` in the definition. The offset between file and definition is the one at which most lines fit. A text that the definition has more than 20 times counts only when no other line fits |
| 4 | A breakpoint is set when its line has the same text at this offset. Otherwise it stays unverified, and its message says that the file differs from the database |

- The definition is read once per debug session, since the session debugs that version.
- The same offset leads from a frame back to the file. It is computed again when the text of the file has changed. A frame whose object no file has is shown with its definition from the database, read-only, and takes breakpoints there.
- Such a definition has the path `<schema>.<name>.sql`. VS Code keeps its breakpoints for later debug sessions, whose references are others, so the path names the object there.
- Without the right to read a definition, the lines are taken as they are, and the message of the breakpoint says so. A frame of such an object without a breakpoint has no source.

---

## 4. Debug Adapter Protocol

The adapter runs inside the extension and has the type `hanasql`, with the request `attach`. It reads the text of the editors, so "Debug SQL Console" starts it without saving them. For a start with F5, the SQL and SQLScript languages have the default `nonUntitledEditorsInActiveGroup` for `debug.saveBeforeStart`: with the default of VS Code, an unsaved script opens a "Save As" window. It also keeps the Debug Console closed, since the panel shows the results of the console. Warnings, and an end that the user did not ask for, are outputs of the category `important`, which VS Code shows as notifications. When the user answers a question before the start with no, `attach` fails with `showUser: false`, and VS Code shows no error.

| Request | Answer |
| :--- | :--- |
| `setBreakpoints` | Replaces those of the source. With a `condition`, the database checks it: an SQLScript expression with the names of variables, without a colon. A colon in front of a name is removed |
| `threads` | One per context, named after its connection |
| `stackTrace` | The frames, the innermost first. A procedure that was not compiled for debugging has no line. A frame in a library is named `<library>:<member>` |
| `scopes` | §4.1, for the innermost frame. The database gives no variables for the others |
| `continue`, `next`, `stepIn`, `stepOut` | `continue` with no action, `next`, `in`, `out` |
| `evaluate` | The value of a variable of the innermost frame, by its name |
| `disconnect`, `terminate` | `term`. The calls go on |
| `pause`, `setVariable`, `restart` | Not supported |

### 4.1 Scopes

| Scope | `category` |
| :--- | :--- |
| Variables | `input`, `output`, `local` |
| System | `system`, without the `::` in front |

### 4.2 Values

- Texts, dates and times are shown in quotes, binary values as `X'…'`, and other values without quotes. Cells of a table variable look the same, by the type of their column.
- The database has no value for a variable of a row type (`<STRUCTURED TYPE>`), which says so.
- A scalar value comes as a text, and `null` is `NULL`.
- `trimmed`: the database cuts a long value, which ends with `…` then. The limit is a setting of the server (1,024 characters by default).

### 4.3 Table variables and arrays

A table variable shows its number of rows, and an array its number of elements. Its content is read only when the user opens it: `saveTable` into a table `VSCODE_DEBUG_<random>` in the current schema, `SELECT TOP 100`, and `DROP TABLE`, also when the `SELECT` fails. Opening it needs the right to create a table in that schema.

---

## 5. Limits

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Debugger", "Conditional Breakpoints"

| Topic | Fact |
| :--- | :--- |
| Anonymous blocks | They have no name, so no breakpoint. A procedure that one calls is debugged |
| Encrypted routines | The database does not stop in them. Their breakpoints say so (`IS_ENCRYPTED`) |
| Calls that run already | A breakpoint counts for the calls that start after it. A call that began while its procedure had none does not stop |
| A procedure that changes | It is not debugged until the debugger starts again (`onWarning` 220) |
| Execution | Serial, without the usual optimization, so the times say nothing about performance |
| `[CLOUD]` | The interface was not tried there |
| `[HDI]` | The objects of a container belong to another user, so they need `DEBUG` on its schema, which `GRANT_CONTAINER_SCHEMA_PRIVILEGES` of the container gives. Without it, `setBreakpoints` is refused |
| Two debuggers | A session has one. `attach` of the second one is refused |
| Watchpoints, break on error, code coverage | Not built |

---

## 6. Another debugger on an SQL console

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Session Variables" `DEBUG_TOKEN`
> Source: SAP HANA Cloud, SAP HANA Database Developer Guide for Cloud Foundry Multitarget Applications (SAP Business App Studio), "Connect the Debugger to a Database"
> Source: https://marketplace.visualstudio.com/items?itemName=SAPSE.hana-database-explorer (1.40.0): change log § 1.39.0

| Statement | Platforms | Effect |
| :--- | :--- | :--- |
| `SET 'DEBUG_TOKEN' = '<token>'` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | A debugger that attaches by this token takes the session, and ignores those without it |
| `SELECT SESSION_CONTEXT('CONN_ID') FROM DUMMY` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | The ID for a debugger that attaches by connection |
| `CALL <procedure>(…) WITH DEBUG TOKEN '<token>'` | `[CLOUD]` | The token for one call. On 2.0 SPS 08, a syntax error (257) |

Only an SQL console works for this (`sql-console.md` §2). A `.sql` file has a new session with each run.
