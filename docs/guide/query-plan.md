# Explain a query

See how SAP HANA plans to run a statement, without running it: which tables it reads, how it joins them, and which step it expects to be expensive.

![Explaining a query: the tree of its plan, a join without a condition that stands out, and its details](../media/query-plan.gif)

## Show a plan

1. [Add a connection](connections.md#add-a-connection), if you have none.
2. Put the cursor into a statement, or select one or more.
3. Choose **Explain Plan of Statement or Selection** in the context menu of the editor, in the menu of the run button, or in the Command Palette.

The plan opens in the view **SAP HANA Results**, in a tab of its own for each statement.

The statement is never executed, so this is safe for a slow query, for a `DELETE`, and on a productive system.

| In | Without a selection | With a selection |
| :--- | :--- | :--- |
| `.sql` files and [SQL consoles](sql-console.md) | The statement at the cursor, also one inside a `DO` block | Every statement in it |
| Procedures, functions and libraries | The statement of the body at the cursor | Every statement in it |
| Other files | | Every statement in it |

Queries, `INSERT`, `UPDATE`, `DELETE`, `UPSERT`, `REPLACE` and `MERGE INTO` have a plan. For a `CALL`, explain the queries of the procedure one by one.

## Read the tree

The step at the top gives the result. Each step gets its rows from the steps below it, so read from the bottom to the top.

| Column | What it says |
| :--- | :--- |
| Operator | What the step does, such as a join or reading a table |
| Object | The table or view that it reads |
| Rows | How many rows SAP HANA expects from the step |
| Cost | The estimated cost of the step with everything below it. It has no unit: compare it only within a plan, or between two versions of a query |
| Own cost | The part of the whole cost that the step has itself. The longest bar is the place to look first |
| Engine | The engine of SAP HANA that runs the step |

Two things stand out:

- **Cross product:** every row of one input is joined with every row of the other. Often a join condition is missing.
- **Many rows:** the step is expected to give a million rows or more.

Select a step to see its details, such as the filter and the join condition, as SAP HANA gives them. In the tree, `Up` and `Down` select a step, and `Left` and `Right` close and open it.

**Copy Plan**, or `Ctrl+C` (`Cmd+C` on macOS) in the tree, copies the statement, the tree and all details as text, for a ticket or a review. The names of schemas and tables are in it, and so are the values that your statement contains.

## Queries of a procedure

Put the cursor into a query of a procedure or function. You don't have to change it first:

- `lt_orders = SELECT …`, `RETURN SELECT …` and cursors: only the query is explained.
- `SELECT … INTO`: the query is explained without its `INTO`.
- A variable such as `:iv_year` counts as a value that isn't known yet, like a `?`. You don't have to enter one.

A query that reads a table variable, such as `FROM :lt_orders`, has no plan, because its rows exist only while the procedure runs. Explain the query that fills the variable instead.

Names without a schema are looked up in the current schema of the connection. If the procedure has another `DEFAULT SCHEMA`, run `SET SCHEMA` in an [SQL console](sql-console.md) and explain the query there.

## Check a cross product

The extension marks tables that no condition relates as a [cross product](checks.md#joins-and-conditions) (`HANA-PERF-023`). It reads only the text of the query. The plan shows what SAP HANA makes of it:

1. Put the cursor on the marked table and open the Quick Fix menu with `Ctrl+.` (`Cmd+.` on macOS).
2. Choose **Look for this cross product in the plan of the query**.

The plan opens as above, and the answer is added to the message of the finding:

- **The plan has this cross product:** with the expected rows. From a million rows on, the finding becomes a warning.
- **The plan has another cross product:** it names the tables. SAP HANA replaces a view or a synonym by its tables, so it can be the same one.
- **The plan has no cross product:** for example, because SAP HANA expects only one row from a table.

The finding stays in every case, because another system can have many more rows. SAP HANA also counts an empty table as 10,000 rows. If you want the cross product, write `CROSS JOIN`.

The answer is gone when you change the query, select another connection or close the file. The action is there for queries, also those of a procedure. It is not there for an `INSERT … SELECT` or a view: select the query in it and explain it.

## Good to know

- **Everything is an estimate.** It comes from the statistics of the tables, and the real numbers can differ a lot. This is not a measurement.
- **A value can change the plan.** For `?` and variables, SAP HANA plans for any value. To see the plan for one value, write it into the query.
- **Nothing stays in the database.** SAP HANA writes a plan into a table first. The extension rolls that back.
- **In an SQL console**, your open changes, temporary tables and variables stay as they are. A plan is not in the history.
- You need the privileges that the statement itself needs, for example `SELECT` on its tables.

Explaining is not tested on SAP HANA Cloud yet.

## Learn more

The [specification](../specs/connectivity/query-plan.md) has every rule and limit.
