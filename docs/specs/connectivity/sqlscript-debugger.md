# SQLScript Debugger (`sqlscript-debugger.md`)

**Status:** Not supported
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** None. The debugger of another tool can attach to an SQL console (§3)
**Tests:** `test/live/sql-probes.ts` (`live-access.md` §6.1)

Whether a debug adapter of this extension can debug procedures and functions in the database. The answers of a system are those of SAP HANA 2.0 SPS 08 (2.00.089.06).

---

## 1. Decision

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "M_DEBUG_SESSIONS System View", "M_DEBUG_CONNECTIONS System View"
> Source: https://help.sap.com/doc/63cef00e229b4010be06cfa01e1d338b/2.0.03/en-US/SAP_HANA_SQL_Command_Network_Protocol_Reference_en.pdf (SAP HANA Platform 2.0 SPS 03) § Message Type, § Part Kind
> Source: https://help.sap.com/doc/sap-api-policy/latest/en-US/API_Policy_latest.pdf (v.4.2026a) § 1.1 Published APIs, § 1.2 Non-Published APIs

**A debug adapter is not built, because the interface of the database debugger is not public.** The extension uses documented interfaces only (`xsc-repository.md` §6.1).

| Question | Answer |
| :--- | :--- |
| How does a tool talk to the debugger? | With SQL. The catalog of SAP HANA has a built-in procedure `SYS.DEBUG`, with one `NCLOB` in (`INPUT`) and one out (`OUTPUT`). The reference of the network protocol lists no message of its own for debugging |
| Can the driver `hdb` reach it? | Yes, as far as its signature shows: a `CALL` with two `NCLOB` parameters. It was not called |
| Is the interface documented? | No. No guide names the procedure or describes the two texts. The guides describe the tools, the privileges, and two views that list debug sessions |
| Does the API policy of SAP allow it? | No, as we read it. Other tools may use the interfaces that SAP publishes or that its documentation identifies, and this one is neither |
| What do users have instead? | The debuggers of SAP. SAP HANA Database Explorer for VS Code has one since version 1.39.0, which is no replacement for `[XSC]` (§2) |

The decision is open again when SAP documents the two texts.

---

## 2. What the debuggers of SAP need and do

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Debugger", "Conditional Breakpoints", "Watchpoints", "Break on Error", "Save Table"
> Source: SAP HANA Database Explorer, "Debug Procedures in the SAP HANA Database Explorer", "Tutorial: Connecting the Debugger", "Tutorial: Working with Variables in the Debugger"
> Source: SAP HANA Cloud, SAP HANA Database Developer Guide for Cloud Foundry Multitarget Applications (SAP Business App Studio), "Debugging SQLScript in the Database Explorer", "Connect the Debugger to a Database"
> Source: SAP HANA Developer Guide for SAP HANA Web Workbench, "Debug Privileges for Procedures"
> Source: SAP HANA Security Guide for SAP HANA Platform, "Privileges", "Object Privileges (Reference)"
> Source: SAP HANA Configuration Parameter Reference, "debugging_backend" `max_scalar_value_len`
> Source: https://marketplace.visualstudio.com/items?itemName=SAPSE.hana-database-explorer (1.40.0): change log § 1.39.0

| Topic | Fact |
| :--- | :--- |
| Way of working | A debugger attaches to sessions. It does not start the procedure: another session calls it |
| Sessions to attach to | Chosen by connection ID, by user with an optional application user, by debug token, or those of the SQL consoles of the same tool |
| `EXECUTE`, `DEBUG` | On the procedure or its schema. The owner needs no `DEBUG`. Procedures of `_SYS_REPO` `[XSC]` belong to another user, so they need it |
| `ATTACH DEBUGGER` | To debug in the session of another user. Only that user can grant it, on their own user |
| `DEBUG MODIFY` | Internal to SAP |
| Code | A session debugs the procedures as they were when it began. After a change, attach again |
| Execution | Serial, without the usual optimization, so the times say nothing about performance |
| Scalar functions | Only when a procedure or table function with a breakpoint assigns the result to a variable |
| Anonymous blocks | The SQLScript References list them as not supported. Database Explorer debugs them when it stops at the start of the execution |
| Table variables | Shown with their number of rows, and their content only on request. A debugger can also save one to a table |
| Scalar values | Cut at 1,024 characters by default |
| Platforms | The debugger in VS Code is documented for `[CLOUD]` only. Its extension asks for a license or a trial of SAP HANA Cloud. It also connects to SAP HANA on-premise, where its debugger was not tried, and names no support for the files of the repository `[XSC]`. SAP HANA studio, the Web-based Development Workbench and Database Explorer debug on SAP HANA Platform |

**Lines of a file and of its object:** not looked into. The answer depends on how the debugger names a position, which is part of the interface that is not public.

---

## 3. Another debugger on an SQL console

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Session Variables" `DEBUG_TOKEN`
> Source: SAP HANA Cloud, SAP HANA Database Developer Guide for Cloud Foundry Multitarget Applications (SAP Business App Studio), "Connect the Debugger to a Database"

| Statement | Platforms | Effect |
| :--- | :--- | :--- |
| `SET 'DEBUG_TOKEN' = '<token>'` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | A session variable of up to 32 characters. A debugger that attaches by this token takes the session, and ignores those without it |
| `SELECT SESSION_CONTEXT('CONN_ID') FROM DUMMY` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | The ID for a debugger that attaches by connection |
| `CALL <procedure>(…) WITH DEBUG TOKEN '<token>'` | `[CLOUD]` | The token for one call. On 2.0 SPS 08, a syntax error (257) |

- Only an SQL console works for this (`sql-console.md` §2). A `.sql` file has a new session with each run, so the token and the ID are gone in the next one.
- The extension sends no token by itself.
- A session that waits at a breakpoint looks like a long statement. There is no time limit for one.
