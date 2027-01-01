# Plan of a Query (`query-plan.md`)

**Status:** Active
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** `src/connectivity/explain-statements.ts` (statements, variables), `src/connectivity/query-plan.ts` (the request, the tree, the text), `src/connectivity/sql-console.ts` (`forPlans`), `src/connectivity/vscode-run-sql.ts` (command), `src/connectivity/webview/plan-view.ts` (tree of the view), `src/connectivity/plan-check.ts` and `src/connectivity/vscode-plan-checks.ts` (§6)
**Tests:** `test/explain-statements.test.ts`, `test/query-plan.test.ts`, `test/plan-view.test.ts`, `test/sql-console.test.ts`, `test/plan-check.test.ts`, `test/host/sql-plan.test.ts`, `test/host/sql-plan-check.test.ts`, `test/host/sql-console.test.ts`, `test/live/live.test.ts` (`live-access.md` §6)

Shows the plan that SAP HANA has for a statement, with its estimates, and does not run the statement. It is a run of its own kind: connection, session, cancelling, errors and the view are those of [run-sql.md](run-sql.md), and this file has the differences. The answers of a system are those of SAP HANA 2.0 SPS 08 (2.00.089.06).

---

## 1. Statements

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "EXPLAIN PLAN Statement (Data Manipulation)" § Syntax, § Description
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "EXPLAIN PLAN Statement (Data Manipulation)" § Syntax, § Description

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

| Statement | Plan |
| :--- | :--- |
| `SELECT`, `WITH`, also in parentheses | Yes |
| `INSERT`, `UPDATE`, `DELETE`, `UPSERT`, `REPLACE`, `MERGE INTO` | Yes. Most operators that write have no estimates |
| `EXPLAIN [RECOMPILED] PLAN [SET STATEMENT_NAME = '…'] FOR <statement>` | The plan of `<statement>`, also of `SQL PLAN CACHE ENTRY <id>` |
| `CALL`, `DO` | No. SAP HANA accepts them, but writes the steps of SQLScript to `EXPLAIN_CALL_PLANS`, without estimates. The queries of a body can be explained one by one (§1.1) |
| Any other | No. SAP HANA refuses them (257) |

**Which statement:**

- **Cursor** in the language `hanasql`: the statement of `run-sql.md` §1. When that one has no plan, such as a `CREATE PROCEDURE`, the statement of its body at the cursor, by the same rules.
- **Cursor** in `hdbprocedure`, `hdbfunction`, `hdbtablefunction`, `hdbscalarfunction` and `hdblibrary`: the statement of the body.
- **Selection**, in the languages of `run-sql.md` §1: every statement in it that has a plan. A message names how many were left out. Only when none has a plan, nothing is sent.

Nothing is executed, so an unclear end of a statement (`run-sql.md` §1) does not stop the statements inside of a body, and a productive connection asks nothing.

### 1.1 Statements of SQLScript

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Referencing Variables", "Scalar Variables", "SELECT INTO with DEFAULT Values", "Table Variables"

Only the query of these statements is sent:

| Statement | Sent |
| :--- | :--- |
| `<variable> = <query>` | `<query>` |
| `RETURN <query>` | `<query>` |
| `DECLARE <name> <type> = <query>` | `<query>` |
| `DECLARE CURSOR <name> … FOR <query>` | `<query>` |

| In the statement | Sent |
| :--- | :--- |
| A scalar variable: `:x`, `:"x"`, `:row.field`, `:array[1]`, `::ROWCOUNT` | `?` |
| `INTO <variables> [DEFAULT <values>]` and `BULK COLLECT INTO` of a `SELECT` | Left out: SAP HANA refuses it there (337) |
| A table variable after `FROM`, `JOIN`, `INTO`, `UPDATE` or `USING`, also later in the list of a `FROM` | Nothing: it has its rows only while the routine runs. A message names it |

- **What is replaced keeps its length**, filled with spaces, so that the position of an error is the one in the file.
- **`?` needs no value.** SAP HANA gives a plan without one, and then estimates for any value. With a literal, it can estimate better. The view says so.
- SAP HANA has no plan for a `MERGE INTO` a local temporary column table (7).
- SAP HANA refuses `?` in a few places where a variable is possible, for example as an array (1291). The error is shown as it is.
- Names without a schema are looked up in the current schema of the session, not in the `DEFAULT SCHEMA` of the routine.

---

## 2. Request

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "EXPLAIN_PLAN_TABLE System View" § Structure
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "EXPLAIN_PLAN_TABLE System View" § Structure, § Permissions
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "EXPLAIN PLAN for Table User-Defined Functions" § Behavior, § Limitations

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

```sql
EXPLAIN PLAN SET STATEMENT_NAME = 'hanasql-<uuid>' FOR
<statement>;
SELECT OPERATOR_ID, PARENT_OPERATOR_ID, POSITION, OPERATOR_NAME, EXECUTION_ENGINE,
  NULLIF(DATABASE_NAME, (SELECT DATABASE_NAME FROM SYS.M_DATABASE)) AS DATABASE_NAME, SCHEMA_NAME, TABLE_NAME,
  TABLE_TYPE, TABLE_SIZE, OUTPUT_SIZE, SUBTREE_COST,
  TO_NVARCHAR(OPERATOR_DETAILS) AS OPERATOR_DETAILS, TO_NVARCHAR(OPERATOR_PROPERTIES) AS OPERATOR_PROPERTIES
FROM SYS.EXPLAIN_PLAN_TABLE WHERE STATEMENT_NAME = 'hanasql-<uuid>' ORDER BY OPERATOR_ID;
ROLLBACK;
```

- **The statement starts on a line of its own**, so a position in an error is one line too far, and its column is right. The message is shown with the line of the statement and without `(at pos <n>)`.
- `DATABASE_NAME` is the own database for every object of it, so only another one is read.
- `TO_NVARCHAR` gives a text of any length with its row (`run-sql.md` §4.1).
- **Privileges:** the guides ask for `OPTIMIZER ADMIN`. On 2.0 SPS 08, a user without it gets the plan of a statement, as long as the user may read its tables. The plan of a cache entry needs more (258).
- `RECOMPILED` is not sent. SAP HANA Cloud knows it. On 2.0 SPS 08, a statement with `?` then fails (340).

### 2.1 No rows are left behind

Both tables, `EXPLAIN_PLAN_TABLE` and `EXPLAIN_CALL_PLANS`, which a table function fills as well, keep their rows after the session has ended. Every session of the same user sees them, and no other user does. So the rows are **never committed**:

| Session | Around the request |
| :--- | :--- |
| Of its own, for a file | Auto-commit is off from the start. `ROLLBACK` after each plan |
| Console with auto-commit | Auto-commit is off for the request, then `ROLLBACK`, then on again |
| Console without auto-commit, nothing changed yet | `ROLLBACK` at the end |
| The same, with another isolation level than `READ COMMITTED` (`CURRENT_TRANSACTION_ISOLATION_LEVEL`) | No `ROLLBACK`, which would end the view of the data that the transaction has. The rows are deleted as below. The database then counts the transaction as one with changes, and so does the console |
| Console without auto-commit, with changes that are not committed | No `ROLLBACK`: the rows are deleted by their `STATEMENT_NAME` from both tables. They are never visible to another session |

- When the session ends at any point, also by **Cancel** of a file, the database rolls the rows back.
- An `EXPLAIN PLAN` that fails writes nothing, and keeps the changes before it.
- During the request, the console does not say that it has changes of its own (`sql-console.md` §3.1). **Commit**, **Roll Back** and another mode wait until the rows are gone.
- **Cancel** in a console works as in `sql-console.md` §2.2. `ROLLBACK` waits for the end of that request.
- A `ROLLBACK` keeps local temporary tables, session variables and the current schema.
- A plan does not go into the history of a console.

---

## 3. Tree

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "EXPLAIN_PLAN_TABLE System View" § Structure, § Additional Information
> Source: SAP HANA Performance Guide for Developers, "Analyzing the Explain Plan" § Hierarchy Information, § Size and Cost Information

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

`PARENT_OPERATOR_ID` gives the tree, `POSITION` and then `OPERATOR_ID` the order of siblings: on 2.0 SPS 08 two siblings can have the same `POSITION`. `OPERATOR_NAME` starts with spaces for its level, which are removed.

| Column | Value |
| :--- | :--- |
| Operator | `OPERATOR_NAME`, with a sign for a cross product (§3.1) |
| Object | `TABLE_NAME`. An intermediate result, whose name starts with `#_SYS_QO_` and has no schema, is shown only in the details |
| Rows | `OUTPUT_SIZE`, rounded. From 1,000,000 on, it stands out |
| Cost | `SUBTREE_COST` with three digits, for the operator with everything below it. It has no unit |
| Own cost | The part of the cost that is left without the operators below, in percent of the whole plan, with a bar |
| Engine | `EXECUTION_ENGINE`: `COLUMN`, `ROW`, `OLAP`, `HEX`, `ESX`, `SQLScript` |

- **An operator without a cost** counts with the sum of those below it. Column tables and operators that write have none.
- **`(SHARED SUBPLAN)`** repeats the cost of another operator, which its details name. It has no own cost.

### 3.1 Cross products

SAP HANA has no name for a cross product. On 2.0 SPS 08 an operator is one when both apply:

1. It joins without a condition that compares its inputs:

   | Operator | Details |
   | :--- | :--- |
   | `JOIN` of the engines `COLUMN` and `OLAP` | A join in `JOIN CONDITION:` has `<table> x <table>` instead of a comparison: `(INNER) T x U`. Or an outer join compares only one of them: `(LEFT OUTER) T.A = 3 [T x U]`, and the other joins of the operator are fewer than its inputs need: `n - 1` for `n` inputs |
   | `NESTED LOOP JOIN` and `NESTED LOOP JOIN (… OUTER)` of the engines `ROW`, `HEX` and `ESX` | No `CONDITION` at all, or a `JOIN CONDITION` with the columns of one table |

2. It multiplies rows: at least two operators below it give more than one row, and it gives more rows than each of them.

- A condition that SAP HANA checks only afterwards, such as `MOD(A.ID + B.ID, 5) = 1`, is a `FILTER` above the cross product. The join still makes all pairs, so it counts.
- A join with a table of one row, and the semi joins of `EXISTS` and `NOT IN`, multiply nothing.

---

## 4. View

> Source: Internal implementation plan

Each plan has a tab in **SAP HANA Results**: **Plan**, or **Plan 1**, **Plan 2** and so on. **Messages** lists the statements with the number of operators.

- Above the tree: the cost, the rows, the number of operators and of cross products, and a note when values of `?` are missing.
- The tree opens with every operator. A level is indented by 14 pixels, or by less in a plan with more than 30 levels, so that its deepest operators stay in sight. `Up`, `Down`, `Home` and `End` select one, `Left` closes it or goes to the one above, `Right` opens it or goes to the one below.
- **Details** of the selected operator are next to the tree, or below it in a narrow view: object, type of the table and its rows, estimates, `OPERATOR_DETAILS` and `OPERATOR_PROPERTIES` as SAP HANA gives them.
- **Copy Plan**, or `Ctrl+C` in the tree, copies the statement, the tree as a table and the details of every operator as text. The text does not name the connection.

Measured plans, which need the statement to run, are not part of this.

---

## 5. Command

| Command | Title | Where |
| :--- | :--- | :--- |
| `hanasql.explainStatement` | SAP HANA: Explain Plan of Statement or Selection | Context menu of the editor below **Run Statement or Selection**, and the menu of the run button for `hanasql`. In the languages with a body (§1) also without a selection |

Its entries need a connection in the settings, and nothing is sent in Restricted Mode.

---

## 6. Check of a finding

> Source: Internal implementation plan

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

A finding `HANA-PERF-023` has the code action **Look for this cross product in the plan of the query**. It explains the statement as the command of §5 does, with the same session, questions and view, so nothing is executed and no row is left (§2.1). Then the finding ends with the answer (`../diagnostics/performance-rules.md` §3), which a message also gives.

- **Offered** when the settings have a connection, outside Restricted Mode, in the languages with statements (§1), for a query: `SELECT` or `WITH`, also in the SQLScript statements of §1.1, whose variables are sent as `?`.
- **Not offered** in a statement that changes data, such as `INSERT … SELECT`, in the query of a view, and for a query that reads a table variable. The user can select the query of an `INSERT` or a view and explain it.
- **Every finding in the statement** gets the answer of one plan.
- **The answer counts** as long as the text of the statement is the same and the file has the same connection, and until the file is closed. It is not stored.
- A plan that the user asks for with the command of §5 changes no finding.
