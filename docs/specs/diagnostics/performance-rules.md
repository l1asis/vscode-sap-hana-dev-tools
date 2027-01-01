# SAP HANA SQLScript Performance & Lint Diagnostics Specification

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespaces:** `HANA-PERF-001` – `HANA-PERF-030` (SQL and SQLScript), `HANA-PERF-101` – `HANA-PERF-108` (calculation views), `HANA-PERF-201` – `HANA-PERF-203` (XSJS, §10), `HANA-LINT-001` – `HANA-LINT-009`, `HANA-LINT-011`, `HANA-LINT-012` (`HANA-LINT-010`, XSJS `$.import`: `xsjs-language-service.md` §8.3)
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
>
> **Sources:**
> - SAP HANA SQLScript Reference for SAP HANA Platform, "Imperative SQLScript Logic" … "Recursive SQLScript Logic"
> - SAP HANA SQLScript Reference for SAP HANA Platform, "Calculation Engine Plan Operators" … "TRACE"
> - SAP HANA SQLScript Reference for SAP HANA Platform, "Supportability" … "Matchers for End-User Tests"
> - SAP HANA SQLScript Reference for SAP HANA Platform, "Best Practices for Using SQLScript" … "Avoid Using Dynamic SQL"
> - SAP HANA Performance Guide for Developers, "Schema Design" … "Additional Recommendations" (2.0 SPS 08, §3)
> - SAP HANA Performance Guide for Developers, "SQL Tuning Guidelines" … "Using ALTER SYSTEM to Pin Hints to Problematic Queries" (§5.5, §5.6)
> - SAP HANA Performance Guide for Developers, "Case-Study Conclusions" (`HANA-PERF-023`)
> - SAP HANA Performance Guide for Developers, "Absorption", "Pushdown Blocker" (`HANA-PERF-027`)
> - SAP HANA SQL Reference Guide for SAP HANA Platform and SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "SELECT Statement (Data Manipulation)" § `<joined_table>`, "CREATE TABLE Statement (Data Definition)" § `<unique_specification>` (`HANA-PERF-023`)
> - SAP HANA Performance Guide for Developers, "SQLScript Performance Guidelines" … "Avoiding the No Data Found Exception" (§6.4)
> - SAP HANA Performance Guide for Developers, "Optimization Features in Calculation Views" … "Avoid Long Build Times for Calculation Views" (chapter 7)
> - SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Schema Design" … "Avoiding Long Build Times for Calculation Views" (QRC 3/2026)
> - SAP HANA Troubleshooting and Performance Analysis Guide, "Analyzing Generic Symptoms" … "Alerts Reference" (2.0 SPS 08, §8.1)
> - SAP HANA Cloud, SAP HANA Database Troubleshooting Guide, "Analyzing Generic Symptoms" … "Available Services for SAP BTP" (QRC 3/2026, §8.1)
> - SAP HANA Cloud, Data Lake Performance and Tuning for Data Lake Relational Engine (Basics and Monitoring Views, QRC 3/2026): supporting evidence only (§8.1)
> - SAP HANA XS Advanced Migration Guide, "Migrating XS Advanced Applications with the SAP HANA Application Migration Assistant" … "Migrate an XS Advanced Application to SAP CAP and SAP HANA Cloud with the SAP HANA Application Migration Assistant"
> - `SAP-samples/hana-cloud-learning` @ `5777313d3045` and `SAP-samples/hana-shine-xsa` @ `0cfd539e629e`: calculation view XML attribute names (§6.1)
> - SAP HANA Client Interface Programming Reference, "Reducing the Number of Requests", "Node.js Application Programming"; SAP HANA XS JavaScript API Reference (`HANA-PERF-201` – `203`)
> - Tier 4 pages (supporting evidence only): the SQL standard's ordering rule and error 309 reports (`HANA-PERF-020`, `HANA-LINT-009`, `syntax-rules.md` `HANA-SYN-044`)

---

## 1. Rule Index

| Rule ID | Severity | Official SAP Rule ID | Platforms | Target Extensions | QuickFix | Summary |
| :--- | :--- | :--- | :--- | :--- | :---: | :--- |
| `HANA-PERF-001` | `Warning` | `USE_OF_CE_FUNCTIONS` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary` | Yes | Deprecated `CE_*` calculation engine plan operators instead of standard SQL. |
| `HANA-PERF-002` | `Warning` | `USE_OF_CE_FUNCTIONS` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction` | Yes | Mixing `CE_*` operators and plain SQL queries in the same procedure/block. |
| `HANA-PERF-003` | `Warning` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary` | No | A loop over the rows of a cursor (`FOR ... AS <cursor>`, `FETCH` in a loop) instead of set-based SQL. |
| `HANA-PERF-004` | `Warning` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdbview` | Yes | `SELECT *` on a table, view or table function inside stored logic disables column-store projection pushdown and risks schema drift. |
| `HANA-PERF-005` | `Warning` | `DML_STATEMENTS_IN_LOOPS` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdblibrary` | No | DML (`INSERT`/`UPDATE`/`UPSERT`/`DELETE`/`MERGE`) on a table inside a `FOR`, `WHILE` or `LOOP` loop. |
| `HANA-PERF-006` | `Information` | `USE_OF_DYNAMIC_SQL` / `USE_OF_DDL_STATEMENT` / `USE_OF_WITH_HINT_CLAUSE` / `COMMIT_OR_ROLLBACK_IN_DYNAMIC_SQL` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary` | Yes | Dynamic SQL, DDL or a `WITH HINT` clause disables static plan compilation and parallel optimization; `COMMIT` / `ROLLBACK` in dynamic SQL. |
| `HANA-PERF-007` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction` | Yes | Inefficient `SELECT COUNT(*)` / `CARDINALITY(:tab)` / `CARDINALITY(ARRAY_AGG(:tab.col))` or debug `TRACE(:tab)` in production logic. |
| `HANA-PERF-008` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files (§3) | No | `NOT IN (<subquery>)` instead of `NOT EXISTS`. |
| `HANA-PERF-009` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | No | `EXISTS` / `IN (<subquery>)` predicate connected to another predicate by `OR`. |
| `HANA-PERF-010` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | Yes | `UNION` (duplicate elimination) where `UNION ALL` may do. |
| `HANA-PERF-011` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | No | Non-equality join predicate or `OR` between join predicates in an outer join `ON`. |
| `HANA-PERF-012` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | No | Calculated join predicate, or a filter side computed from columns of several tables. |
| `HANA-PERF-013` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | No | Type conversion applied to the column side of a predicate instead of the value, unless the column is a LOB. Column types come from the workspace index. |
| `HANA-PERF-014` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | Yes | `CREATE TABLE` without `COLUMN` or `ROW`. |
| `HANA-PERF-015` | `Warning` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary` | Yes | Table variable accumulated with `UNION` inside a loop. |
| `HANA-PERF-016` | `Information` | — | `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary` | No | `ARRAY_AGG(:tab.col)` to reach single cells of a table variable. |
| `HANA-PERF-017` | `Warning` | — | `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdblibrary` | No | Busy waiting: `WHILE` condition polls the clock. |
| `HANA-PERF-018` | `Hint` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary` | Yes | `CALL` with two or more positional arguments inside a body. |
| `HANA-PERF-019` | `Information` | `USE_OF_SELECT_IN_SCALAR_UDF` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbfunction`, `.hdbscalarfunction` | No | `SELECT` inside a scalar user-defined function. |
| `HANA-PERF-020` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files, `.hdbdd`, `.hdbcds` | Yes | `ORDER BY` whose order SAP HANA does not keep: in a subquery, a view, `INSERT ... SELECT`, or a table variable that only later queries read; the sorted output of a called procedure (of another file with the workspace index) that only later queries read. |
| `HANA-PERF-021` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | Yes | `IMPORT FROM CSV FILE` without `THREADS` or `BATCH`. |
| `HANA-PERF-022` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` | SQL and SQLScript files | No | `ALTER SYSTEM ALTER CONFIGURATION` turns off the ESX or HEX execution engine. |
| `HANA-PERF-023` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | No | `FROM` items or a join whose sides no condition relates (cross product). The workspace index and the catalog of a connection decide unqualified columns and key lookups. |
| `HANA-PERF-024` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | Yes | String column compared with a number, a date or a time, so SAP HANA converts the column for every row. Column types come from the workspace index. |
| `HANA-PERF-025` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | No | Constant or `NULL`-replacing value, or a filter over several tables, in a subquery on the optional side of an outer join. |
| `HANA-PERF-026` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | No | Outer join that closes a cycle of join conditions. |
| `HANA-PERF-027` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | No | Tables that only a range or inequality comparison relates. |
| `HANA-PERF-028` | `Hint` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | Yes | `DISTINCT` in the subquery of `EXISTS` or `IN`. |
| `HANA-PERF-029` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | Yes | Row of a table variable written cell by cell instead of with one `UPDATE`. |
| `HANA-PERF-030` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary` | No | Query that reads a table on every iteration of a loop. |
| `HANA-PERF-101` | `Information` | `checkJoinCardinalityInfo` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.calculationview`, `.hdbcalculationview` | No | Join or star join without a cardinality. |
| `HANA-PERF-102` | `Hint` | `checkOptimizeJoinColumns` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.calculationview`, `.hdbcalculationview` | Yes | Prunable join (outer or referential, `..1` cardinality) without _Optimize Join Columns_. |
| `HANA-PERF-103` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.calculationview`, `.hdbcalculationview` | No | Calculated attribute or measure used as a join attribute. |
| `HANA-PERF-104` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.calculationview`, `.hdbcalculationview` | No | Calculated attribute or measure used in a node filter. |
| `HANA-PERF-105` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.calculationview`, `.hdbcalculationview` | No | Node filter converts a column with a conversion function. |
| `HANA-PERF-106` | `Information` | `checkFilterPushdownOnRankNode` | `[XSA]` `[HDI]` `[CLOUD]` | `.hdbcalculationview` | No | Rank or window function node below a filter without _Allow Filter Push Down_. |
| `HANA-PERF-107` | `Information` | — | `[XSA]` `[HDI]` `[CLOUD]` | `.hdbcalculationview` | No | Node with several consumers below a filter without _Ignore Multiple Outputs for Filter_. |
| `HANA-PERF-108` | `Information` | `checkExpressions` | `[XSA]` `[HDI]` `[CLOUD]` | `.hdbcalculationview` | No | Calculated column or node filter written in the column engine expression language. |
| `HANA-PERF-201` | `Information` | — | `[XSC]` `[XSA]` | `.xsjs`, `.xsjslib` | No | Statement prepared on every iteration of a loop with the same text. |
| `HANA-PERF-202` | `Warning` | — | `[XSC]` `[XSA]` | `.xsjs`, `.xsjslib` | No | `INSERT`, `UPDATE`, `UPSERT`, `DELETE` or `MERGE` run for every row instead of one batch. |
| `HANA-PERF-203` | `Information` | — | `[XSC]` `[XSA]` | `.xsjs`, `.xsjslib` | No | Query run on every iteration of a loop. |
| `HANA-LINT-001` | `Warning` / `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdblibrary` | Yes | Empty or non-rethrowing `DECLARE EXIT HANDLER FOR SQLEXCEPTION` silently swallows database errors. |
| `HANA-LINT-002` | `Information` | `ROW_COUNT_AFTER_SELECT` / `ROW_COUNT_AFTER_DYNAMIC_SQL` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure` | No | `COMMIT` between the changes of a procedure without a handler, or unreliable `::ROWCOUNT` usage. |
| `HANA-LINT-003` | `Information` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary` | Yes | `SELECT ... INTO <scalar>` that can raise _no data found_ (error 1299). |
| `HANA-LINT-004` | `Warning` | `USE_OF_UNASSIGNED_SCALAR_VARIABLE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary` | Yes | Declared scalar variable read but never assigned. |
| `HANA-LINT-005` | `Hint` | `UNNECESSARY_VARIABLE` (subset) | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary` | Yes | Declared variable never referenced. |
| `HANA-LINT-006` | `Hint` | `UNNECESSARY_VARIABLE` (subset) | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary` | No | `IN` / `INOUT` parameter never referenced in the body. |
| `HANA-LINT-007` | `Warning` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdblibrary` | No | `OUT` parameter never assigned in the body. |
| `HANA-LINT-008` | `Information` / `Warning` / `Hint` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdbtrigger`, `.hdblibrary` | Yes | Variable read without `:`: in SQL a bare name may read a column, after `FROM` a table (`hanasql.analyze.variableColon`). |
| `HANA-LINT-009` | `Warning` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | Yes | Code that depends on an order SAP HANA does not keep: a sorted table function result, or `TOP`, `LIMIT`, `STRING_AGG`, `ROW_NUMBER` over a sorted source without an `ORDER BY` of their own, or the first or last row of a table variable that such a source fills, read by index. The source may also be a called procedure's output, and with the workspace index a view or table function of another file. |
| `HANA-LINT-011` | `Warning` | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | Yes | Condition that a literal `NULL` keeps from ever being true: `= NULL`, `<> NULL`, `!= NULL`, `NOT IN` with `NULL` in the list, `IN (NULL)`, `WHEN NULL` of a simple `CASE`. |
| `HANA-LINT-012` | `Hint`, off by default | — | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL and SQLScript files | No | `UPDATE` or `DELETE` without a `WHERE` clause, which reaches every row of the table. |

**Target extensions.** "SQL and SQLScript files" are the languages `analyzeSqlScript` runs on: `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbscalarfunction`, `.hdblibrary`, `.hdbtrigger`, DDL-style `.hdbview`, and the embedded SQL of a Classic `.hdbview` / `.hdbsequence` `[XSC]`. `HANA-PERF-020` also checks the views of CDS sources (`.hdbdd` `[XSC]`, `.hdbcds` `[XSA]` `[HDI]`).

**Diagnostic code.** A diagnostic carries its rule ID as its code, followed by its SAP Code Analyzer ID in parentheses when it has one (`HANA-LINT-005 (SAP.UNNECESSARY_VARIABLE.CONSISTENCY)`). VS Code prints the code after the message, so a message never names the SAP ID itself. The SAP ID always ends in the rule's category from the table in §5.

**Settings.** Every rule of this spec runs only when `hanasql.analyze.performance` is on (`AnalyzerOptions.performance`). The calculation view rules (§6) also need `hanasql.analyze.calculationView`.

---

## 2. Suppression Pragma Compatibility

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Code Analyzer", "SQLScript Pragmas"

Every rule of this spec honors the native pragmas `@AnalyzerSuppress(...)`, `@pushscope(...)` / `@popscope()`, the comment directives `hanasql-analyze-disable-next-line`, `hanasql-analyze-disable` ... `hanasql-analyze-enable` and `hanasql-analyze-disable-file`, and the `hanasql.analyze.rules` setting. Their syntax, ranges, the SAP rule names each `HANA-*` rule answers to, and the suppression QuickFixes are specified in `rule-suppression.md`.

```sql
CREATE PROCEDURE "P" (@AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY') IN iv_x INT) AS
BEGIN
  @AnalyzerSuppress('SAP.USE_OF_CE_FUNCTIONS.PERFORMANCE')
  lt_a = CE_COLUMN_TABLE("USERS", ["ID"]);
  -- hanasql-analyze-disable-next-line HANA-PERF-004
  SELECT * FROM :lt_a;
END;
```

A calculation view takes the directives in XML comments (`<!-- hanasql-analyze-disable-next-line HANA-PERF-101 -->`).

---

## 3. Performance Rules (`HANA-PERF-001` – `HANA-PERF-030`)

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax Elements, "Conditionals", "Loop", "DECLARE EXIT HANDLER"

**Statements.** The rules of this file that name a statement, and `HANA-SEC-001`, `002` and `005` (`security-rules.md`), read a routine body one statement at a time, wherever the statement stands. A statement ends at its `;`. What only introduces another statement is read on its own:

- `IF ... THEN`, `ELSEIF ... THEN`, `ELSE`, `FOR ... DO`, `WHILE ... DO`, `LOOP` and `BEGIN`, with the modifier after it (`SEQUENTIAL EXECUTION`, `PARALLEL EXECUTION`, `AUTONOMOUS TRANSACTION`). The `THEN` and `ELSE` of a `CASE` expression or a `MERGE` introduce no statement;
- `DECLARE EXIT | CONTINUE HANDLER FOR <conditions>`: the block or the statement that handles the error follows it.

`END` closes an open `CASE` first, then the block. A statement is in a loop between `FOR`, `WHILE` or `LOOP` and its `END`.

### `HANA-PERF-001` Legacy Calculation Engine (`CE_*`) Plan Operators
- **Severity:** `Warning` (`Error` when the target platform set is `cloud` alone, `sql-intellisense.md` §11.4, as `CE_*` functions are removed in SAP HANA Cloud SQLScript; a mixed set such as `["hdi", "cloud"]` keeps `Warning`)
- **SAP Code Analyzer ID:** `SAP.USE_OF_CE_FUNCTIONS.PERFORMANCE`
- **Target Extensions:** `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary`
- **AST / Lexical Trigger:**
  Invocation of any Calculation Engine plan operator:
  `CE_COLUMN_TABLE`, `CE_JOIN_VIEW`, `CE_OLAP_VIEW`, `CE_CALC_VIEW`, `CE_JOIN`, `CE_LEFT_OUTER_JOIN`, `CE_RIGHT_OUTER_JOIN`, `CE_PROJECTION`, `CE_CALC`, `CE_AGGREGATION`, `CE_UNION_ALL`, `CE_VERTICAL_UNION`, `CE_CONVERSION`.
- **Diagnostic Message:** `Calculation Engine operator '<CE_FUNC>' prevents SQL Optimizer / L-native optimizations and is removed in SAP HANA Cloud. Rewrite using standard SQL.`
- **Auto-Fix / QuickFix Translation Matrix:**

| CE Operator | AST Signature | Standard SQL Conversion |
| :--- | :--- | :--- |
| `CE_COLUMN_TABLE` | `<out> = CE_COLUMN_TABLE(<table> [, [<cols>]])` | `<out> = SELECT <cols \| *> FROM <table>;` |
| `CE_JOIN_VIEW` | `<out> = CE_JOIN_VIEW(<view> [, [<cols>]])` | `<out> = SELECT <cols \| *> FROM <view>;` |
| `CE_CALC_VIEW` | `<out> = CE_CALC_VIEW(<view> [, [<cols>]])` | `<out> = SELECT <cols \| *> FROM <view>;` |
| `CE_OLAP_VIEW` | `<out> = CE_OLAP_VIEW(<view>, [<dims_and_aggs>])` | `<out> = SELECT <dims_and_aggs> FROM <view> [GROUP BY <non_agg_cols>];` |
| `CE_PROJECTION` | `<out> = CE_PROJECTION(:<var>, [<proj_list>], ['<filter>'])` | `<out> = SELECT <mapped_proj_list> FROM :<var> [WHERE <unescaped_filter>];` |
| `CE_JOIN` | `<out> = CE_JOIN(:<l>, :<r>, [<join_cols>] [, [<proj_list>]])` | `<out> = SELECT <cols \| *> FROM :<l> AS L INNER JOIN :<r> AS R ON <L.k = R.k ...>;` |
| `CE_LEFT_OUTER_JOIN` | `<out> = CE_LEFT_OUTER_JOIN(:<l>, :<r>, [<join_cols>] [, [<proj_list>]])` | `<out> = SELECT <cols \| *> FROM :<l> AS L LEFT OUTER JOIN :<r> AS R ON <L.k = R.k ...>;` |
| `CE_RIGHT_OUTER_JOIN` | `<out> = CE_RIGHT_OUTER_JOIN(:<l>, :<r>, [<join_cols>] [, [<proj_list>]])` | `<out> = SELECT <cols \| *> FROM :<l> AS L RIGHT OUTER JOIN :<r> AS R ON <L.k = R.k ...>;` |
| `CE_AGGREGATION` | `<out> = CE_AGGREGATION(:<var>, [<aggs>] [, [<groups>]])` | `<out> = SELECT <groups>, <aggs> FROM :<var> [GROUP BY <groups>];` |
| `CE_UNION_ALL` | `<out> = CE_UNION_ALL(:<v1>, :<v2>)` | `<out> = SELECT * FROM :<v1> UNION ALL SELECT * FROM :<v2>;` |

  *(Notes: In projection lists, `"COL" AS "ALIAS"` or `CE_CALC('<expr>', <type>) AS "ALIAS"` removes enclosing quotes on the `CE_CALC` formula string, converts `'<expr>' AS <col>` to `<expr> AS <col>`, unescapes doubled `''` in `CE_PROJECTION` filter strings into SQL `'...'` literals, and replaces `"COL"` in bracket lists with valid SQL column expressions. `CE_VERTICAL_UNION` and `CE_CONVERSION` have no 1:1 pure-SQL counterpart and emit a diagnostic without QuickFix.)*
- **Before:**
  ```sql
  lt_active = CE_COLUMN_TABLE("USERS", ["ID", "NAME", "STATUS"]);
  lt_out = CE_PROJECTION(:lt_active, ["ID", "NAME"], '"STATUS" = ''A''');
  ```
- **After:**
  ```sql
  lt_active = SELECT "ID", "NAME", "STATUS" FROM "USERS";
  lt_out = SELECT "ID", "NAME" FROM :lt_active WHERE "STATUS" = 'A';
  ```

---

### `HANA-PERF-002` Mixing `CE_*` Functions with Plain SQL
- **Severity:** `Warning`
- **Target Extensions:** `.sql`, `.hdbprocedure`, `.hdbfunction`
- **AST / Lexical Trigger:**
  - A single `CREATE PROCEDURE` / `CREATE FUNCTION` / `DO BEGIN ... END` block contains **both** at least one `CE_*` call AND at least one plain SQL query (`SELECT`, `INSERT`, `UPDATE`, `UPSERT`, `DELETE`, `MERGE INTO`) on table variables or catalog objects. The statements of an exception handler do not count: they run only after an error.
- **Diagnostic Message:** `Procedure mixes Calculation Engine (CE_*) operators with standard SQL. This forces intermediate materialization across engines and blocks query inlining.`
- **Auto-Fix / QuickFix:** Triggers `HANA-PERF-001` QuickFixes to convert `CE_*` statements in the block to plain SQL (plus batch QuickFix `"Convert all supported CE_* operators in block to SQL"`).

---

### `HANA-PERF-003` Imperative Cursor Loops Over Result Sets
- **Severity:** `Warning`
- **Target Extensions:** `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary`
- **AST / Lexical Trigger:** a loop that reads the rows of a cursor one by one, reported once:
  - `FOR <row> AS <cursor> [( ... )] DO`, at its first three tokens;
  - the first `FETCH <cursor> INTO ...` in the body of a `WHILE`, `FOR` or `LOOP`, at its first three tokens.
- **Not reported:** `DECLARE CURSOR`, `OPEN`, `CLOSE`, and a `FETCH` outside a loop. A cursor that is opened to read or lock one row (`FOR UPDATE`) iterates over nothing, and the declaration of a cursor that a loop reads would only repeat the finding on the loop.
- **Diagnostic Message:** `Cursor iteration processes rows sequentially on the SQLScript engine instead of using parallel set-based SQL operators.`
- **Auto-Fix / QuickFix:** None (semantic aggregation/update/insert rewrites depend on control flow; diagnostic message provides canonical set-based pattern hint).

---

### `HANA-PERF-004` `SELECT *` Inside Procedures, Functions, and Views
- **Severity:** `Warning`
- **Target Extensions:** `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdbview`
- **AST / Lexical Trigger:**
  - `SELECT` projection list contains `*` or `<alias>.*` at top level of a `SELECT` statement outside `COUNT(*)` and scalar `EXISTS (SELECT * ...)`, and the `*` stands for the columns of a table, view, synonym or function.
- **Not reported:** a `*` that only stands for the columns of table variables (`:lt`), subqueries in the `FROM` clause and `WITH` queries. The text itself, or the type of a parameter, lists these columns, so the `*` reads no column that nobody asked for, and a table that changes does not change it. `SELECT * FROM :lt_a UNION ALL SELECT * FROM :lt_b` is the usual way to combine table variables. A `*` in such a subquery is checked on its own. `<alias>.*` is judged by the source it names, `*` by all sources of its `FROM` clause; a `FROM` clause that does not read, and one that names a table variable without `:`, are reported as before.
- **Diagnostic Message:** `Avoid 'SELECT *' in stored procedures and views. Enumerate explicit columns to reduce column-store materialization and prevent schema-evolution breaks.`
- **Diagnostic Range:** from the `SELECT` to the first star item of its list, so the range ends at the `*` it reports. A list with several star items is reported once, at the first.
- **Auto-Fix / QuickFix:** preferred (`sql-intellisense.md` §12.2). On a list with several star items that can all be expanded, `Expand all * into columns` replaces every one of them, which clears the warning for the list. Otherwise `Expand * into columns` replaces the reported `*` or `<alias>.*` with the columns it stands for, with the edits of the refactor of the same name; a star item after it is reported by the next analysis. The columns come from the workspace schema index, table variables and table parameters, `WITH` queries and derived tables. It is offered from any position in the diagnostic's range, only when every column is known (`sql-intellisense.md` §12.3) and while `hanasql.sql.enableIntelliSense` is on. The analyzer reports the diagnostic without a fix; the code action provider of the expansion computes the fix when actions are requested. The suppression QuickFixes (`rule-suppression.md` §5) are offered as for every rule.

---

### `HANA-PERF-005` DML Statements Inside Loops

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Code Analyzer" § DML_STATEMENTS_IN_LOOPS; "SQL DML Statements on Table Variables"

- **Severity:** `Warning`
- **SAP Code Analyzer ID:** `SAP.DML_STATEMENTS_IN_LOOPS.PERFORMANCE`
- **Target Extensions:** `.sql`, `.hdbprocedure`, `.hdblibrary`
- **AST / Lexical Trigger:**
  - Any `INSERT`, `UPDATE`, `UPSERT`, `DELETE`, or `MERGE INTO` statement nested inside `FOR ... DO ... END FOR`, `WHILE ... DO ... END WHILE` or `LOOP ... END LOOP`.
  - Not reported when its target is a table variable (`INSERT INTO :lt ...`, `UPDATE :lt ...`, `DELETE FROM :lt ...`, `MERGE INTO :lt ...`): it changes no table. A local temporary table (`#t`) counts as a table.
- **Diagnostic Message:** `DML statement inside loop incurs per-iteration runtime stack transitions. Rewrite as bulk set-based DML.`
- **Auto-Fix / QuickFix:** None.

---

### `HANA-PERF-006` Optimization-Blocking Statements (`USE_OF_DYNAMIC_SQL`, `USE_OF_DDL_STATEMENT`, `USE_OF_WITH_HINT_CLAUSE`)
- **Severity:** `Information`
- **SAP Code Analyzer ID:** `SAP.USE_OF_DYNAMIC_SQL.PERFORMANCE`, `SAP.USE_OF_DDL_STATEMENT.INFORMATION`, `SAP.USE_OF_WITH_HINT_CLAUSE.INFORMATION`; `SAP.COMMIT_OR_ROLLBACK_IN_DYNAMIC_SQL.STYLE` when the dynamic SQL is a static SQL string (one literal, or a chain of literals only: `sql-intellisense.md` §10.5) holding `COMMIT` or `ROLLBACK`
- **Target Extensions:** `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary`
- **AST / Lexical Trigger:**
  - Presence of DDL statements (`CREATE`, `ALTER`, `DROP`, `TRUNCATE`) inside a stored procedure body (forces sequential execution & invalidates plan caches), OR `WITH HINT(...)` clauses (blocks automatic query optimization). *(Note: `EXEC`/`EXECUTE IMMEDIATE` already emits `HANA-SEC-001`/`002` when dynamic/unparameterized, or `Information` plan-cache note when parameterized.)*
- **Diagnostic Message:**
  - DDL in procedure: `DDL inside SQLScript procedure blocks parallel statement scheduling and plan caching.`
  - Dynamic SQL: `Dynamic SQL prevents static dependency analysis and statement inlining.`
  - `COMMIT` / `ROLLBACK` in dynamic SQL: `COMMIT or ROLLBACK in dynamic SQL leaves the transaction of the query execution open, so its memory is not freed. Write COMMIT or ROLLBACK as a SQLScript statement.`
  - `WITH HINT`: `WITH HINT clause overrides the SQL optimizer plan selection; verify necessity across HANA upgrades.`
  - `WITH HINT` whose list names `IGNORE_PLAN_CACHE`: `IGNORE_PLAN_CACHE compiles the statement on every execution and keeps it out of the plan cache. Remove the hint once the analysis is done.`
- **Settings:** like every rule of this spec, `HANA-PERF-006` is reported only when `hanasql.analyze.performance` is on. The security rules on the same `EXEC` (`HANA-SEC-001` / `002`) come with `hanasql.analyze.security`; with security off, a concatenated `EXEC` gets the dynamic SQL message.
- The hints a `WITH HINT` clause can carry, and what each changes in the plan, are listed in §7.

#### `COMMIT` / `ROLLBACK` in dynamic SQL

> Source: SAP HANA Troubleshooting and Performance Analysis Guide, "Out of Memory Caused by Continuously Increased Memory Usage"
> Source: SAP HANA Cloud, SAP HANA Database Troubleshooting Guide, "Out of Memory Caused by Continuously Increased Memory Usage" (the replacement table)
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "COMMIT and ROLLBACK"
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "COMMIT and ROLLBACK"

- **Facts:** both Troubleshooting Guides name `EXEC 'COMMIT'` / `EXEC 'ROLLBACK'` in a stored procedure as a cause of memory that grows until out-of-memory errors: the system cannot reclaim the memory of the query execution while its transaction stays open. The Cloud guide and both SQLScript References replace them with the SQLScript statements `COMMIT;` / `ROLLBACK;`. Those statements are not allowed in a function, a `READS SQL DATA` procedure, a trigger or `BEGIN PARALLEL EXECUTION` (`syntax-rules.md` `HANA-SYN-029`).
- **QuickFix:** `Replace with 'COMMIT;'` / `Replace with 'ROLLBACK;'` (preferred): replaces `EXEC <literal>` (or `EXECUTE IMMEDIATE <literal>`) with the word. Offered only when all of these hold:
  - the static SQL text is the single word `COMMIT` or `ROLLBACK` (any case, surrounding spaces allowed);
  - the statement has no `INTO`, `USING` or `READS SQL DATA` clause;
  - it is in the body of a `PROCEDURE` whose header has no `READS SQL DATA`, and that body has no `PARALLEL EXECUTION` block.
  - **Before:** `EXEC 'COMMIT';`
  - **After:** `COMMIT;`

  The native statements are SAP HANA 2.0 and SAP HANA Cloud SQLScript; an `[XSC]` system on SAP HANA 1.0 keeps the dynamic form.

#### `IGNORE_PLAN_CACHE`

> Source: SAP HANA Troubleshooting and Performance Analysis Guide, "A Statement is Sometimes Slow and Sometimes Fast"
> Source: SAP HANA Cloud, SAP HANA Database Troubleshooting Guide, "A Statement is Sometimes Slow and Sometimes Fast"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "HINT Details" § Hints for Controlling Cache Behaviors

The Troubleshooting Guides add the hint to measure how long a query takes to compile. The hint skips the plan cache entry and adds none, so every execution compiles the statement again. It is matched case-insensitively among the top-level entries of the hint list. A `DO ... END WITH HINT (IGNORE_PLAN_CACHE)` block gets the same message: the SQLScript Reference shows the hint on anonymous blocks, which still compile on every run.

---

### `HANA-PERF-007` Suboptimal Table Variable Checks & Leftover `TRACE()`

> Source: SAP HANA Performance Guide for Developers, "Checking Whether a Table or Table Variable is Empty Using IS_EMPTY()", "Determining the Size of a Table or Table Variable Using RECORD_COUNT()"

- **Severity:** `Information`
- **Target Extensions:** `.sql`, `.hdbprocedure`, `.hdbfunction`
- **AST / Lexical Trigger:**
  1. `SELECT COUNT(*) INTO <var> FROM :<tabvar>;` or `<var> = CARDINALITY(:<tabvar>);` -> recommend `RECORD_COUNT(:<tabvar>)` / `IS_EMPTY(:<tabvar>)`. The query counts all rows of the table variable: `COUNT(*)` is its only select item, `:<tabvar>`, with or without an alias, its only source, and no other clause follows. With a `WHERE`, a join or a `GROUP BY` it counts something that `RECORD_COUNT` does not. `CARDINALITY(:<v>)` is not reported when the document declares `<v>` as an `ARRAY`: `CARDINALITY` is the size function of arrays.
  2. `CARDINALITY(ARRAY_AGG(:<tabvar>.<col>))`: the guide ranks it between `COUNT(*)` (a query) and `RECORD_COUNT` (no copy), because it first copies a column into an array.
  3. `<out> = TRACE(:<tabvar>);` -> temporary trace operator has significant runtime overhead (SAP HANA SQLScript Reference for SAP HANA Platform, "TRACE").
- **Diagnostic Message:**
  - `COUNT(*)`/`CARDINALITY(:var)`: `Prefer IS_EMPTY(:var) for emptiness checks or RECORD_COUNT(:var) for row counts over COUNT(*)/CARDINALITY(:var).`
  - `TRACE(:var)`: `Remove debug TRACE() operator before production deployment (materializes rows to a temporary trace table).`
- **Auto-Fix / QuickFix:**
  - `CARDINALITY(:tab)` -> `RECORD_COUNT(:tab)`
  - `CARDINALITY(ARRAY_AGG(:tab.col))` -> `RECORD_COUNT(:tab)`
  - `lt_out = TRACE(:lt_in);` -> `lt_out = SELECT * FROM :lt_in;` or remove trace assignment.

---

### `HANA-PERF-008` `NOT IN` with a Subquery

> Source: SAP HANA Performance Guide for Developers, "NOT IN Predicates"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "NOT IN Predicates"

- **Severity:** `Information`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **AST / Lexical Trigger:** the words `NOT IN` followed by `(` and `SELECT` (more `(` may come between).
- **Diagnostic Span & Message:** `NOT` … `IN`. `NOT IN with a subquery costs more than NOT EXISTS. Use NOT EXISTS with a correlated condition when the compared columns cannot be NULL.`
- **QuickFix:** none. The two forms differ when the subquery returns `NULL`: the optimizer itself rewrites only when every compared column is declared `NOT NULL`.
  - **Before:**

    ```sql
    SELECT o.order_no FROM orders o WHERE o.cust_id NOT IN (SELECT b.cust_id FROM blocked b);
    ```

  - **After:**

    ```sql
    SELECT o.order_no FROM orders o WHERE NOT EXISTS (SELECT 1 FROM blocked b WHERE b.cust_id = o.cust_id);
    ```

---

### `HANA-PERF-009` Disjunctive `EXISTS` / `IN` Subquery Predicates

> Source: SAP HANA Performance Guide for Developers, "Disjunctive EXISTS and IN Predicates"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Disjunctive EXISTS and IN Predicates"

- **Severity:** `Information`
- **AST / Lexical Trigger:** a `[NOT] EXISTS (` predicate, or an `<operand> [NOT] IN ( SELECT` predicate, where the token right before the predicate (before `NOT`, and before the left operand of `IN`) or right after its closing `)` is `OR`. The left operand is a column reference (`a`, `t.a`, `"T"."A"`) or a parenthesized tuple.
- **Rationale:** the engine maps such a predicate to a left outer join, which costs more than the inner join used for a conjunctive `EXISTS`.
- **Diagnostic Span & Message:** the `EXISTS` / `IN` keyword (with a leading `NOT`). `EXISTS or IN subquery combined with OR runs as a left outer join. Merge the alternatives into one subquery, or combine their branches with UNION ALL inside it.`
- **QuickFix:** none.
  - **Before:**

    ```sql
    SELECT p.id FROM parts p
     WHERE EXISTS (SELECT 1 FROM stock s WHERE s.part_id = p.id AND s.site = 'N')
        OR EXISTS (SELECT 1 FROM stock s WHERE s.part_id = p.id AND s.site = 'S');
    ```

  - **After:**

    ```sql
    SELECT p.id FROM parts p
     WHERE EXISTS (SELECT 1 FROM stock s WHERE s.part_id = p.id AND s.site IN ('N', 'S'));
    ```

---

### `HANA-PERF-010` `UNION` Instead of `UNION ALL`

> Source: SAP HANA Performance Guide for Developers, "Avoiding Set Operations"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Avoiding Set Operations"

- **Severity:** `Information`
- **AST / Lexical Trigger:** the word `UNION` not followed by `ALL` or `DISTINCT`. A statement reported by `HANA-PERF-015` is not reported again.
- **Rationale:** the column engine supports none of the set operators natively; `UNION` also compares the rows to drop duplicates. The guide shows join rewrites for `UNION`, `INTERSECT` and `EXCEPT` that hold only without `NULL`s. Only `UNION` has a local rewrite, so `INTERSECT`, `EXCEPT` and `MINUS` are not reported.
- **Diagnostic Span & Message:** `UNION`. `UNION removes duplicate rows with an extra set comparison. Use UNION ALL when duplicates are acceptable or cannot occur.`
- **QuickFix:** `Replace UNION with UNION ALL (keeps duplicate rows)`: inserts ` ALL` after `UNION`. Not preferred: it changes the result when duplicates exist.

---

### `HANA-PERF-011` Non-Equijoin or `OR` Predicate in an Outer Join

> Source: SAP HANA Performance Guide for Developers, "Non-Equijoin Predicates in Outer Joins"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Non-Equijoin Predicates in Outer Joins"

- **Severity:** `Information`
- **AST / Lexical Trigger:** the `ON` condition of a `LEFT` / `RIGHT` / `FULL [OUTER] JOIN` is split at `AND` / `OR` (through parentheses; the `AND` of `BETWEEN` stays in its predicate). A _join predicate_ is a comparison whose two sides both contain a column reference (a word or quoted identifier not followed by `(`, not a reserved operand such as `NULL` or `CURRENT_DATE`). A subquery `(SELECT ...)` or `(WITH ...)` in a side is a query of its own: its columns do not count, so `b.x > (SELECT MAX(c.y) FROM c)` is no join predicate. Its own conditions are checked separately. The cardinality of the next join ends the condition: `ON a.x = b.x AND b.q > 5 MANY TO ONE JOIN c` has no column `MANY`. Reported when:
  - a join predicate compares with `<`, `>`, `<=`, `>=`, `<>`, `!=`, `BETWEEN` or `LIKE`; or
  - an `OR` has a join predicate among its operands.
  
  Filter predicates on one input (`b.flag = 'X'`) are ignored. An `=` join predicate joined by `AND` to a non-equijoin predicate is still reported: the engine treats the whole condition as non-equijoin.
- **Rationale:** the column engine executes only equality outer joins. Otherwise both inputs are materialized and the row engine joins them (nested loop or range join).
- **Diagnostic Span & Message:** the offending predicate (or the `OR`). `Outer join condition uses a non-equality comparison or OR between join predicates. Both inputs are materialized and the row engine runs the join; rewrite to equality predicates if possible.`
- **QuickFix:** none.
  - **Before:**

    ```sql
    SELECT r.slot, COUNT(e.id) FROM rate_bands r
      LEFT OUTER JOIN events e ON e.weight >= r.low_kg AND e.weight < r.high_kg
     GROUP BY r.slot;
    ```

  - **After:** (with a band column precomputed on `events`)

    ```sql
    SELECT r.slot, COUNT(e.id) FROM rate_bands r
      LEFT OUTER JOIN events e ON e.band_no = r.band_no
     GROUP BY r.slot;
    ```

---

### `HANA-PERF-012` Calculated Join Predicate or Multi-Table Filter Expression

> Source: SAP HANA Performance Guide for Developers, "Calculated Column Predicates", "Rearranging Join Predicates"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Calculated Column Predicates", "Rearranging Join Predicates"

- **Severity:** `Information`
- **AST / Lexical Trigger:**
  1. _Join:_ in the `ON` condition of any join, an `=` join predicate (§`HANA-PERF-011` definition) with a side that is calculated: it contains a function call (`<word>(`), an arithmetic or concatenation operator (`+`, `-`, `*`, `/`, `||`), or a parameter (`?`, `:<var>`) together with an operator. A conversion of one column (`TO_DATE(a.d) = b.d`) counts as calculated.
  2. _Filter:_ in a `WHERE` / `HAVING` condition, a comparison side that has an operator or a function call and references columns with two or more different qualifiers (`a.x - b.y = 1`). Unqualified column names are not attributed to a table and do not count.

  The columns, operators and calls of a subquery do not count for the side that holds it, as in `HANA-PERF-011`. `a.x IN (SELECT MAX(b.x) FROM b JOIN c ON b.y = c.y)` is not reported, correlated subqueries included; `a.x - b.y = (SELECT MAX(c.z) FROM c)` is, for its left side.
- **Rationale:** the column engine evaluates most calculations itself, but not calculations that involve several tables or parameters. It then materializes the inputs. A multi-table expression on one side of a filter leaves a post-join filter above a cross product. Moving terms across the comparison (`a.x = b.y + 1`), or a generated column, avoids this. The SQL optimizer does not move the terms itself because of overflow risks.
- **Diagnostic Span & Message:** the predicate.
  - Join: `Join predicate computes a value from columns. Intermediate results are materialized; compare plain columns, for example through a generated column.`
  - Filter: `Filter expression combines columns of several tables on one side of the comparison, which leaves a filter above a cross product. Move terms to the other side so that each side refers to one table.`
- **QuickFix:** none. Hints `CS_EXPR_JOIN` / `NO_CS_EXPR_JOIN` choose whether the column engine computes the expression (§7.2).
  - **Before:**

    ```sql
    SELECT s.id FROM shipments s JOIN calendar c ON ADD_DAYS(s.sent_on, 2) = c.day;
    SELECT * FROM batches a, batches b WHERE a.seq + 1 - b.seq = 0;
    ```

  - **After:**

    ```sql
    SELECT s.id FROM shipments s JOIN calendar c ON s.due_on = c.day; -- due_on: generated column
    SELECT * FROM batches a, batches b WHERE b.seq = a.seq + 1;
    ```

---

### `HANA-PERF-013` Conversion Applied to the Column Side of a Predicate

> Source: SAP HANA Performance Guide for Developers, "Avoiding Implicit Type Casting in Queries", "Additional Recommendations" § Type Columns Precisely
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Avoiding Implicit Type Casting in Queries"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform and SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Large Object (LOB) Data Types"

- **Severity:** `Information`
- **AST / Lexical Trigger:** in a `WHERE`, `ON` or `HAVING` condition, a comparison (`=`, `<>`, `!=`, `<`, `>`, `<=`, `>=`, `LIKE`, `BETWEEN`, `IN (<list>)`) where one side is exactly `CAST(<column> AS <type>)` or `<fn>(<column> [, <args>])` with `<fn>` a function of `builtin-functions.json` category `conversion` (generated set `CONVERSION_FUNCTIONS`), and the other side references no column (a literal, `?`, `:<var>`, a reserved operand, or a function of those).
- **Rationale:** a conversion of the column runs for every row and blocks index and dictionary use. Converting the single compared value is cheap. When neither is possible, compare a generated column of the needed type. A conversion that SAP HANA adds itself, because the two sides have different types, is `HANA-PERF-024`.
- **LOB columns:** not reported when the column certainly has a type of the family `lob` (`type-rules.md` §6.1): `BLOB`, `CLOB`, `NCLOB`, `TEXT` or `BINTEXT`. SAP HANA accepts a LOB column in a condition only for `LIKE`, `CONTAINS` and `IS NULL`, not in a comparison or a join, so the advice to convert the value cannot be followed. `LIKE` works on `CLOB` and `NCLOB` without the conversion; it is not reported for them either.
  - The tables are those that the condition may read: of the `FROM` clause, the table that `UPDATE`, `DELETE` or `MERGE INTO` changes, and for a subquery those of the statements around it. Their columns come from the workspace index, from the tables that the text creates itself (`type-rules.md` §6.4), from table variables with certain columns (§6.5 there), and through subqueries, `WITH` queries and views.
  - `<column>` is the column of the only table that has it; a table whose columns are not known does not have it, because SAP HANA rejects an ambiguous name. A table of a statement around the subquery counts only when all columns of the subquery's own tables are known. `<qualifier>.<column>` is a column of the one table with that name or alias.
  - Still reported: a column whose type or table is not certain, a name that may be a variable, a name in `HAVING` that the select list also gives an item, a column with more than one qualifier (`<schema>.<table>.<column>`), and a column of a joined table in the source of `MERGE INTO`, of which only the first table is read.
- **Diagnostic Span & Message:** the conversion call. `Conversion '<FN>' is applied to column '<column>' for every row. Convert the compared value to the column's type instead.`
- **QuickFix:** none (the value's target type and format depend on the column).
  - **Before:**

    ```sql
    SELECT * FROM invoices WHERE TO_VARCHAR(issued_on, 'YYYYMM') = '202611';
    ```

  - **After:**

    ```sql
    SELECT * FROM invoices WHERE issued_on BETWEEN '2026-11-01' AND '2026-11-30';
    ```

  - **Not reported:**

    ```sql
    -- invoices.remark is NCLOB
    SELECT * FROM invoices WHERE TO_NVARCHAR(remark) = 'paid in cash';
    ```

---

### `HANA-PERF-014` `CREATE TABLE` Without `COLUMN` or `ROW`

> Source: SAP HANA Performance Guide for Developers, "Choosing the Appropriate Table Type"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Choosing the Appropriate Table Type"

- **Severity:** `Information`
- **AST / Lexical Trigger:** the word `TABLE` directly after `CREATE` (so `CREATE COLUMN TABLE`, `CREATE ROW TABLE`, `CREATE VIRTUAL TABLE` and `CREATE ... TEMPORARY ... TABLE` are not reported).
- **Rationale:** a table created without the keyword is a column table from SAP HANA 2.0 SPS 03, and a row table up to SPS 02. Both guides advise to always write the keyword. Column store fits nearly all tables; row store suits only small, very frequently updated tables read by key.
- **Diagnostic Span & Message:** `CREATE TABLE`. `CREATE TABLE without COLUMN or ROW depends on the release default (row tables up to SAP HANA 2.0 SPS 02). Declare the table type explicitly.`
- **QuickFix:** `Create as COLUMN TABLE` (preferred): inserts `COLUMN ` before `TABLE`. This keeps the behavior of every release since SPS 03 and of SAP HANA Cloud.
- **Not covered:** HDI `.hdbtable` files (`[HDI]`) are not run through the SQL analyzer.

---

### `HANA-PERF-015` Table Variable Accumulated with `UNION` in a Loop

> Source: SAP HANA Performance Guide for Developers, "Inserting Table Variables into Other Table Variables", "Simplifying Application Coding with Parallel Operators", "Map Merge Operator"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Inserting Table Variables into Other Table Variables", "MAP_MERGE Operator"

- **Severity:** `Warning`
- **AST / Lexical Trigger:** inside `FOR ... DO` / `WHILE ... DO`, an assignment `<v> = <query>` whose query contains `UNION` (with or without `ALL`) at its top level, and one of whose branches is `SELECT [DISTINCT] <columns> FROM :<v>`, in parentheses or not, with `*` or a list of columns and without any other clause: the rows of `<v>` stay, and the other branches add to them. A branch that reads `:<v>` in a join, with a `WHERE` or in an expression computes rows from it, which `INSERT` cannot do.
- **Diagnostic Span & Message:** `<v> = … UNION`.
  - `UNION ALL`: `Table variable '<v>' is rebuilt with UNION on every iteration. Append the rows with :<v>.INSERT(:<rows>), or replace the loop with MAP_MERGE.`
  - with a `UNION` without `ALL`, or `DISTINCT` in that branch: `Table variable '<v>' is rebuilt with UNION on every iteration. Append the rows with :<v>.INSERT(:<rows>), or replace the loop with MAP_MERGE. Both keep duplicates: remove them once, after the loop.`
- **QuickFix:** `Replace with ':<v>.INSERT(:<rows>)'` (preferred), only for the exact forms `<v> = SELECT * FROM :<rows> UNION ALL SELECT * FROM :<v>` and `<v> = SELECT * FROM :<v> UNION ALL SELECT * FROM :<rows>`. A `UNION` without `ALL` also drops duplicates, so it gets no QuickFix. The `INSERT` table variable operator needs matching column types `[XSA]` `[HDI]` `[CLOUD]` (SAP HANA 2.0).
  - **Before:**

    ```sql
    DECLARE i INTEGER;
    FOR i IN 1 .. RECORD_COUNT(:lt_regions) DO
      CALL region_totals(:lt_regions.code[:i], lt_part);
      lt_all = SELECT * FROM :lt_part UNION ALL SELECT * FROM :lt_all;
    END FOR;
    ```

  - **After:**

    ```sql
    DECLARE i INTEGER;
    FOR i IN 1 .. RECORD_COUNT(:lt_regions) DO
      CALL region_totals(:lt_regions.code[:i], lt_part);
      :lt_all.INSERT(:lt_part);
    END FOR;
    ```

---

### `HANA-PERF-016` `ARRAY_AGG` to Access Table Variable Cells

> Source: SAP HANA Performance Guide for Developers, "Accessing a Specific Table Cell Using Index-Based Cell Access", "Inserting Records into Table Variables"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Accessing a Specific Table Cell Using Index-Based Cell Access"

- **Severity:** `Information`
- **Platform Scope:** `[XSA]` `[HDI]` `[CLOUD]` (index-based cell access is a SAP HANA 2.0 feature)
- **AST / Lexical Trigger:** `ARRAY_AGG(:<tab>.<col>)`: the only argument is a column of a table variable. Not reported inside `CARDINALITY(` (that is `HANA-PERF-007`).
- **Diagnostic Span & Message:** the `ARRAY_AGG(...)` call. `ARRAY_AGG(:<tab>.<col>) copies a table variable column into an array. Read or write cells directly with :<tab>.<col>[<i>] and append rows with :<tab>.INSERT(...).`
- **QuickFix:** none (the array's later uses decide the rewrite; `UNNEST` back into the table goes away too).
  - **Before:** `la_ids = ARRAY_AGG(:lt_items.id); lv_first = :la_ids[1];`
  - **After:** `lv_first = :lt_items.id[1];`

---

### `HANA-PERF-017` Busy Waiting

> Source: SAP HANA Performance Guide for Developers, "Avoiding Busy Waiting"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Built-in Library SQLSCRIPT_SYNC"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Avoiding Busy Waiting"

- **Severity:** `Warning`
- **Platform Scope:** `[XSA]` `[HDI]` `[CLOUD]` (`SQLSCRIPT_SYNC` is a SAP HANA 2.0 built-in library)
- **AST / Lexical Trigger:** the condition of a `WHILE <condition> DO` (tokens between `WHILE` and `DO`) reads the clock: a word of catalog role `clock-read` (`CURRENT_TIMESTAMP`, `CURRENT_UTCTIMESTAMP`, `CURRENT_TIME`, `CURRENT_UTCTIME`, `CURRENT_DATE`, `CURRENT_UTCDATE`, `NOW`).
- **Diagnostic Span & Message:** `WHILE` … condition. `WHILE loop waits by polling the clock and keeps a thread busy. Pause with SQLSCRIPT_SYNC:SLEEP_SECONDS instead.`
- **QuickFix:** none (the library must be bound with `USING SQLSCRIPT_SYNC AS <alias>`; `WAKEUP_CONNECTION` resumes a sleeping connection).
  - **Before:**

    ```sql
    WHILE SECONDS_BETWEEN(:lv_start, CURRENT_TIMESTAMP) < 30 DO
    END WHILE;
    ```

  - **After:**

    ```sql
    USING SQLSCRIPT_SYNC AS lib;
    CALL lib:SLEEP_SECONDS(30);
    ```

---

### `HANA-PERF-018` Positional Procedure Arguments

> Source: SAP HANA Performance Guide for Developers, "Calling Procedures", "Passing Named Parameters", "Changing the Container Signature", "Accessing and Assigning Variable Values"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Passing Named Parameters"

- **Severity:** `Hint`
- **AST / Lexical Trigger:** a `CALL <name>(<args>)` statement inside a procedure, function or `DO` body with two or more top-level arguments, none written `<param> => <value>`.
- **Rationale:** named arguments do not depend on the parameter order, and a call with named arguments can omit parameters that have a default, so it survives a signature change. Top-level `CALL` statements in a console script are not reported.
- **Diagnostic Span & Message:** the procedure name. `CALL passes <n> arguments by position. Name them ('<param> => <value>') so the call keeps working when the signature changes.`
- **QuickFix:** `Name the arguments`: `CALL p(1, :lv_id, ?)` becomes `CALL p(iv_count => 1, iv_id => :lv_id, ev_result => ?)`. Offered when the called procedure is certain (`type-rules.md` §11.2) and every parameter without an argument has a default. The editor computes it on request; the same action is a refactor for the calls this rule leaves out (`sql-intellisense.md` §16).
- The guide also asks to prefix read variables with `:` and leave written ones bare (`CALL p(:in_tab, out_tab)`); a bare input variable is not distinguishable from an output parameter without the signature, so this is not checked.

---

### `HANA-PERF-019` `SELECT` in a Scalar User-Defined Function

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Code Analyzer" § USE_OF_SELECT_IN_SCALAR_UDF

- **Severity:** `Information`
- **SAP Code Analyzer ID:** `SAP.USE_OF_SELECT_IN_SCALAR_UDF.PERFORMANCE`
- **AST / Lexical Trigger:** a `[CREATE] FUNCTION` whose `RETURNS` is followed by a named scalar output (`RETURNS <name> <type>`), and each statement of its body that has a `SELECT`: one finding, on the first `SELECT`, whatever subqueries and set operations the statement has. `RETURNS TABLE (...)` and `RETURNS <table_type>` (followed by `LANGUAGE`, `SQL`, `AS`, `READS`, `DETERMINISTIC`, `WITH`, `DEFAULT` or `BEGIN`) are table functions and not reported.
- **Diagnostic Span & Message:** `SELECT`.
  - `Scalar function runs a SELECT. Read tables in a table function or procedure instead.`
  - when every `FROM` of the statement reads `DUMMY`: `This SELECT reads no table, but runs as a query on every call of the function. Assign the value directly: <name> = <expression>;`
- **QuickFix:** none.

---

### `HANA-PERF-020` `ORDER BY` Whose Order Is Not Kept

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § `<subquery_clause>`, § `TOP`, § `LIMIT; "CREATE VIEW Statement (Data Definition)" § <as_subquery>`
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "SELECT Statement (Data Manipulation)", "CREATE VIEW Statement (Data Definition)"
> Source: SAP HANA Performance Guide for Developers, "SQLScript Optimizer" § Procedure flattening, "SQLScript Inlining Feature", "Inlining Process"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "SQLScript Optimizer", "SQLScript Inlining Feature", "Inlining Process"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Index-Based Cell Access to Table Variables", "Modifying the Content of Table Variables", "Search in Table Variables", "Sorted Table Variables"
> Source: SAP HANA Core Data Services (CDS) Reference, "CDS View Syntax Options" § ORDER BY, "CDS View Syntax Options in XS Advanced" § ORDER BY
> Source: <https://trino.io/blog/2019/06/03/redundant-order-by.html> (SQL standard): ordering holds only for the query expression that contains the `ORDER BY`

- **Severity:** `Information`
- **Rationale:**
  - SQL orders the rows of a result only for the query level that holds the `ORDER BY`. Derived tables, CTEs, views and tables are row sets without an order. The SQL Reference states only that rows come back in no guaranteed order without an `ORDER BY`. The `<subquery_clause>` grammar accepts an `ORDER BY` at every level.
  - The SQLScript optimizer merges dependent table variable assignments into one `WITH` statement (_inlining_). A variable read only by later queries becomes a CTE, and its sort becomes an inner sort.
  - The optimizer also unfolds the body of a called procedure into the caller (_procedure flattening_).
  - In the inlining example of the Performance Guide, the `ORDER BY` assigned to the `OUT` parameter is the outermost clause of the merged statement, so an outermost call returns those rows sorted.
  - A table variable keeps its rows at positions: index-based cell access, `SEARCH`, and positional `INSERT` / `UPDATE` / `DELETE`. The SQLScript Reference example for positional `INSERT` reads a table variable by index after assigning it a sorted query. A variable used this way is materialized in order, and is not reported.
  - Sorted table variables are re-sorted by their search key on assignment, and only outermost-call outputs of a sorted table type have a defined order.
  - No SAP Note, KBA or SAP Community answer was found that says when SAP HANA drops an inner sort (`EXTERNAL_SOURCES.md` S9). The rule rests on the guide facts above, and the SQL standard rule is supporting evidence.
- **Definitions** (also used by `HANA-LINT-009` and `syntax-rules.md` `HANA-SYN-044`):
  - **Query level:** the tokens directly inside one pair of parentheses, or outside all parentheses of a statement, when they contain a `SELECT`. The parentheses of a function call, `OVER (...)` and `WITHIN GROUP (...)` hold no `SELECT` at their own level, so they are no query level. An `ORDER BY` belongs to the query level that holds it directly. `SIBLING ORDER BY` of the hierarchy functions is no query `ORDER BY`.
  - **Outermost query of a statement:** the statement's own query level. When that level has no `SELECT`, it is the parenthesized query that is the whole operand of one of these: the statement start, `<var> =`, `RETURN`, `INSERT | UPSERT | REPLACE INTO <table> [(<columns>)]`, `EXPORT INTO ... FROM`, `CREATE ... AS`, `VIEW ... AS`, or `DECLARE CURSOR ... FOR`.
  - **Row-limiting level:** a query level with `TOP <n>` (after `SELECT [DISTINCT | ALL]`) or `LIMIT`. Its `ORDER BY` decides which rows come back, so this rule never reports it.
- **AST / Lexical Trigger:** an `ORDER BY` of a query level that does not limit rows, in one of these places:
  1. **Subquery:** a query level that is not the outermost query: a derived table, a CTE, an `IN`, `EXISTS` or scalar subquery, or a parenthesized set operation branch. Not reported when the level is correlated (`HANA-SYN-044` reports it), or when `HANA-LINT-009` reports a construct that reads its order.
  2. **View:** the outermost query of `CREATE [OR REPLACE] VIEW`, of a DDL-style `.hdbview` (`VIEW <name> AS`), and the `query` of a Classic `.hdbview` `[XSC]`. In CDS sources (`.hdbdd`, `.hdbcds`): the `ORDER BY` of a `VIEW <name> AS SELECT ...` at the view's own parenthesis depth, when no `LIMIT` follows it before the view's `;`.
  3. **Stored rows:** the outermost query of `INSERT | UPSERT | REPLACE ... SELECT` and of `CREATE TABLE ... AS (<query>)`.
  4. **Table variable:** `<t> = <query>;` inside a procedure, function or `DO` body, with the `ORDER BY` in the outermost query, when all of the following hold in the routine's scope:
     - `<t>` is not an `OUT` or `INOUT` parameter of the routine;
     - `<t>` is not written bare anywhere else, so it is not assigned again, used as an `INTO` target or `CALL` output, or written cell by cell;
     - every read `:<t>` outside the assignment is a SQL read, and there is at least one. A read is positional when `:<t>` is followed by `.` or `[` (cell access, `SEARCH`, table variable operators, `:<t>.<column>` arguments) or is a whole `CALL` argument. One positional read means the rule does not report `<t>`. Reads as the only argument of `RECORD_COUNT`, `IS_EMPTY` or `CARDINALITY` are ignored. `RETURN :<t>` in a table function is `HANA-LINT-009`.
  5. **Output of a called procedure:** a whole-name argument `<t>` of a `CALL` inside a procedure, function or `DO` body, bound by position or by `<param> =>` to a sorted `OUT` or `INOUT` parameter of the callee (`type-rules.md` §11.2), and `<t>` meets the conditions of trigger 4 with the `CALL` in place of the assignment. The parameter is sorted when the callee is a procedure or library member procedure of the same file whose body assigns it as `workspace-index.md` §2.7 describes, or, with the workspace index (`workspace-index.md` §4.4), one of another file whose parameter has `order` there. Procedure flattening unfolds the callee into this body, so the callee's sort becomes an inner sort. Not reported when `HANA-LINT-009` reports a construct that reads `<t>`, or when the outermost query of every statement that reads `<t>` has an `ORDER BY` of its own: the caller sorts the rows itself. The callee does not report its own `ORDER BY`: there it is an assignment to an `OUT` parameter.
- **Not reported:** the outermost `ORDER BY` of a plain query, a `SELECT ... INTO`, a cursor declaration, a `RETURN` (that is `HANA-LINT-009`), and an assignment to an `OUT` or `INOUT` parameter. For an outermost call that order is kept. A caller that only queries the output is trigger 5.
- **Hierarchy sources:** a query level written as `SOURCE (<query>)` in a hierarchy function is never reported. Its `ORDER BY` orders the sibling and root nodes, like `SIBLING ORDER BY`, and SAP HANA warns (654) when both are missing.

  > Source: SAP HANA Cloud, SAP HANA Database Hierarchy Developer Guide, "Separating Hierarchy Model From Navigation" (warning 654), "HIERARCHY Generator Function" § `<hierarchy_genfunc_source_spec>`
- **Diagnostic Span & Message:** `ORDER BY`; for trigger 5, the argument `<t>`.
  1. `ORDER BY in a subquery does not sort the outer result, and SAP HANA may skip it. Sort in the outermost query.`
  2. `ORDER BY in a view definition does not sort the queries that read the view. Sort in those queries.`
  3. `ORDER BY does not order the stored rows: a table keeps no row order. Sort when you read the table.`
  4. `'<t>' is only read by later queries, which SAP HANA merges into one statement, so this ORDER BY is not kept. Sort in the query that returns the rows.`
  5. `'<t>' receives the sorted output '<param>' of <callee>, but only later queries read it. SAP HANA merges the called procedure into this one, so that order is not kept. Sort in the query that returns the rows.` `<param>` is the parameter's name as its declaration writes it, `<callee>` the procedure's name as the `CALL` writes it.
- **QuickFix** (triggers 1 – 4; trigger 5 has none, since the clause is in the callee): `Remove ORDER BY`: deletes the clause, from the end of the token before `ORDER` to the clause's last token. The clause ends before `LIMIT`, `OFFSET`, `FOR`, `WITH`, `INTO`, the level's closing `)`, `;` or the end of the text. Not preferred: code that happens to depend on the order changes its observed result.
  - **Before:**

    ```sql
    lt_recent = SELECT order_id, placed_at FROM orders WHERE region = :iv_region ORDER BY placed_at DESC;
    et_report = SELECT r.order_id, c.name FROM :lt_recent AS r JOIN customers AS c ON c.id = r.order_id;
    ```

  - **After:**

    ```sql
    lt_recent = SELECT order_id, placed_at FROM orders WHERE region = :iv_region;
    et_report = SELECT r.order_id, c.name FROM :lt_recent AS r JOIN customers AS c ON c.id = r.order_id ORDER BY r.placed_at DESC;
    ```

    The fix removes the clause; moving the sort to `et_report` is the author's change.

---

### `HANA-PERF-021` CSV Import Without `THREADS` or `BATCH`

> Source: SAP HANA Troubleshooting and Performance Analysis Guide, "Further Recommendations"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "IMPORT FROM Statement (Data Import Export)" § `<import_from_option>`
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "IMPORT FROM Statement (Data Import Export)" § `<import_from_option>`

- **Severity:** `Information`
- **Facts:** `THREADS <n>` sets the number of threads of the import (default 1, at most 256); `BATCH <n>` sets the number of records per commit. Both SQL References and the Platform Troubleshooting Guide recommend both options together for parallel loading with few commits, and give 10 threads and at least 10,000 records per commit as a good setting for column tables. `BATCH` is not supported for Parquet files `[CLOUD]`. An extended table of the deprecated dynamic tiering option takes no `THREADS`; the target table's type is not known offline.
- **AST / Lexical Trigger:** a statement that starts with `IMPORT FROM CSV FILE`, has no top-level `INTO STATISTICS`, and has no top-level word `THREADS` or no top-level word `BATCH` after `FROM` (a column named in `COLUMN LIST (...)` is inside parentheses). Not reported: `IMPORT FROM CONTROL FILE` and `IMPORT FROM <path>` without a file type (the control file holds the load options), `PARQUET FILE` and `JSON FILE` `[CLOUD]`, and `IMPORT <objects> FROM` (catalog import).
- **Diagnostic Span & Message:** `IMPORT` … `FILE`. `CSV import without <missing> loads on one thread and commits by default. Set THREADS and BATCH; for a column table, start with THREADS 10 BATCH 10000.` `<missing>` is `THREADS and BATCH`, `THREADS` or `BATCH`.
- **QuickFix:** `Add '<options>'` (not preferred: the values are a starting point that depends on the file and the table), with `<options>` the missing ones of `THREADS 10` and `BATCH 10000`. After a top-level `WITH`, inserts a space and `<options>` after the `WITH`; without one, inserts a space and `WITH <options>` after the statement's last token before `;`.
  - **Before:**

    ```sql
    IMPORT FROM CSV FILE '/loads/parcels.csv' INTO logistics.parcels WITH FIELD DELIMITED BY ';';
    ```

  - **After:**

    ```sql
    IMPORT FROM CSV FILE '/loads/parcels.csv' INTO logistics.parcels WITH THREADS 10 BATCH 10000 FIELD DELIMITED BY ';';
    ```

---

### `HANA-PERF-022` Execution Engine Turned Off

> Source: SAP HANA Troubleshooting and Performance Analysis Guide, "Statement Performance Analysis" § Ongoing Development of SQL Query Processing Engines, § Query Hints

- **Severity:** `Information`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]`. Not reported when the target platform set is `cloud` alone (`sql-intellisense.md` §11.4 _cloud only_): only the Platform guide names the parameters.
- **Facts:** from SAP HANA 2.0 SPS 02 the optimizer can use the Extended SQL Executor (ESX) and the SAP HANA Execution Engine (HEX). `indexserver.ini` `[sql] esx_level` (default `1`) and `[sql] hex_enabled` (default `true`) turn them off with `0` / `false`. The guide allows this when SAP Support asks for it, and advises against leaving an engine off, because both engines get better with every release. The hints `NO_USE_ESX_PLAN` / `NO_USE_HEX_PLAN` avoid an engine for one query (§7.2). Neither key is in the Configuration Parameter Reference, so `HANA-LINT-201` does not report them (`configuration-rules.md`).
- **AST / Lexical Trigger:** an `ALTER SYSTEM ALTER CONFIGURATION` statement (`configuration-rules.md` §3) for file `indexserver.ini` with a `SET` entry `('sql', 'esx_level') = '0'` or `('sql', 'hex_enabled') = 'false'`. File, section and key compare case-insensitively, and the value after trimming spaces. `UNSET` restores the default and is not reported.
- **Diagnostic Span & Message:** the value literal. `[sql] <key> = '<value>' turns off the <engine> for every query. Turn it off only for a support case, and UNSET the parameter afterwards; NO_USE_<ESX|HEX>_PLAN avoids it for one query.` `<engine>` is `Extended SQL Executor (ESX)` or `SAP HANA Execution Engine (HEX)`.
- **QuickFix:** none (the setting may be a support instruction).

---

### `HANA-PERF-023` Cross Product Without a Relating Condition

> Source: SAP HANA Performance Guide for Developers, "Case-Study Conclusions", "Rearranging Join Predicates"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Rearranging Join Predicates"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § `<joined_table>`
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "SELECT Statement (Data Manipulation)" § `<joined_table>`
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform and SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE TABLE Statement (Data Definition)" § `<unique_specification>`, § `<unique_constraint_definition>`

- **Severity:** `Information`, also with the workspace index or a catalog: they say which columns and keys a table has, not how many rows it holds or whether the cross product is meant. `Warning` only when a plan confirms the finding with many rows (see _Plan_ below).
- **Facts:** a `,` between `FROM` items is a `CROSS JOIN`: each row of one side is paired with each row of the other. An inner join does not have to reduce rows, so even small inputs multiply, and in the worst case the intermediate result is the whole cross product. The case study of the Platform guide traces an out-of-memory error to such a result; its remedy is more filters and join conditions. A filter that relates two tables but cannot be evaluated on one of them runs as a filter above a `CROSS PRODUCT` operator (`HANA-PERF-012`). `CROSS JOIN` takes a table on each side (the Cloud reference also allows a joined table on the right).
- **Definitions** (per query level: the `FROM` clause and the `WHERE` clause after one `SELECT`; each operand of a set operation and each subquery is a level of its own):
  - A _source_ is a table expression of the `FROM` clause: a table or view name, a `:<table_variable>`, a function call, or a derived table `( <query> )`, with its alias. A source answers to its alias; without one, to its name and to its last name part.
  - A _reference_ is `<q>.<column>`, `<q>` being one or more name parts; it refers to the source that answers to `<q>`. A qualifier that names no source of the level (a correlation name of an outer query, a cursor row) refers to nothing. An _unqualified column_ is a word or quoted identifier that is not a qualifier, function name, keyword, type, reserved operand, operator word (`OR`, `NOT`, `BETWEEN`, `LIKE`) or `:<variable>`.
  - A _conjunct_ is an operand of a top-level `AND` of a `WHERE` or `ON` condition (the `AND` of `BETWEEN` excluded). Its references include those inside nested subqueries (`EXISTS (SELECT 1 FROM c WHERE c.k = a.k AND c.j = b.j)` relates `a` and `b`).
  - Two sources are _related_ when one conjunct of the level refers to both, when they are the two sides of a `CROSS JOIN`, `NATURAL JOIN` or `JOIN ... USING (...)` (each side being all sources it joins), when a derived table or function call refers to the other source in its own text (a correlated derived table), or when an `ON` conjunct of the join between them has an unqualified column. Relation is transitive: `a, b, c WHERE a.k = b.k AND b.j = c.j` relates all three.
  - A _one-row source_ is `DUMMY` (or `SYS.DUMMY`), a derived table whose query has no set operator and either has `TOP 1` or `LIMIT 1`, selects an aggregate function (not followed by `OVER`) without `GROUP BY`, or reads `DUMMY` alone. A _function source_ is a function call (a table function, `UNNEST`, a series generator): how many rows it returns is not known offline.
- **AST / Lexical Trigger:** the sources of the level fall into groups of related sources. The group of the first source that is neither a one-row nor a function source is the main group. Each other group that holds such a source is reported once, at its first source in text order:
  1. _Comma form:_ the source follows a `,` (or is the first source of a `,`-separated item). Span: the source with its alias.
  2. _Join form:_ the source is the right side of `[INNER | LEFT | RIGHT | FULL [OUTER]] JOIN ... ON <condition>`: the condition refers to no column (`ON 1 = 1`), or only to sources of one side (`ON a.x = 5`, `ON b.k = 'X'`). Span: `ON` through the end of the condition.
  
  Not reported (stays silent when in doubt):
  - a `CROSS JOIN`, which is written on purpose, and the sources it joins;
  - a group of one-row and function sources only;
  - a join with a cardinality of `ONE` or `EXACT ONE` on either side (`MANY TO ONE JOIN`): it declares at most one matching row;
  - the whole level when a `WHERE` conjunct has an unqualified column outside its nested subqueries, which may belong to any source (`FROM t1, t2 WHERE a1 = b1`, a SQLScript variable written without `:`);
  - the whole level when its `FROM` clause has a form the rule does not read: `LATERAL`, `CASE JOIN`, `APPLY`, a parenthesized join tree, nested joins whose `ON` conditions follow each other (`a JOIN b JOIN c ON ... ON ...`), `FOR SYSTEM_TIME` / `FOR APPLICATION_TIME`, a missing `)`, a join that ends before its `JOIN` or its right side (`FROM a, b LEFT OUTER`, while it is typed), or any other unexpected token.
  
  A filter on one key that leaves a single row (`FROM orders o, settings s WHERE s.key = 'X'`) is reported without the workspace index: the query alone does not tell a key from another column.
- **With the workspace index** (`workspace-index.md` §4.4) the rule also reads the columns and keys of the tables. Without it, and for tables it does not hold, everything above stays as it is. With the index, a table that the text itself creates is read from the text (`type-rules.md` §6.4).
  1. _Unqualified columns._ The columns of a source are those of `type-rules.md` §16.2: tables, views, table functions and CDS entities of other files, tables that the text creates, `WITH` queries, derived tables, and table variables. An unqualified column of a conjunct belongs to the one source that has it, and counts as a reference to it. The columns of the other sources need not be known: SAP HANA rejects an ambiguous name, so they do not have it (`workspace-index.md` §3.8). The column stays undecided, and the level silent (an `ON` condition relates its sides), when no source or several sources are known to have it, when it may be a variable or parameter, or when it is an alias of the select list for something else.
  2. _Nested queries._ An unqualified name inside a subquery of a conjunct refers to a source that has it, when the tables of the subquery are known and do not have it. In a level that has an unqualified column of its own, doubt counts as a reference too: a name of a subquery whose tables are not all known, and a source whose columns are not all known.
  3. _Keys._ A key is the column list of the primary key, of a unique constraint or of a unique index (`workspace-index.md` §3.9); of a table that the text creates, only of the constraints in its element list and of the changes that `type-rules.md` §6.4 applies to it. A table whose every column of one key is compared with `=` to a fixed value is a one-row source. The comparison is a conjunct of its own, of the `WHERE` clause or of an `ON` condition. A fixed value is a literal, a variable, a `?`, an expression over them without a subquery, a column of a query around this one, or a column of another one-row source. `OR`, `IN`, `LIKE` and a function on the column fix nothing. A conjunct of an `ON` condition counts only for the sources whose rows it filters: the right side of a `LEFT` join, the left side of a `RIGHT` join, both of an inner join, none of a `FULL` join.
  4. _Not a table for certain:_ a view, a derived table, a `WITH` query, a table variable, a name that stands for different objects, and a table that the text itself creates or changes and that `type-rules.md` §6.4 does not know have no key here.
  5. _Table functions_ stay function sources: their columns decide unqualified names, the number of their rows is not known.
- **Rationale:** a missing join condition multiplies the row counts of the sides. The result is rarely what was meant, and even small inputs produce large intermediate results that cost memory and time.
- **Diagnostic Span & Message:**
  - Comma form: `'<source>' is not related to the other FROM items by any WHERE condition, so every row is paired with every row of the others (cross product). Add the join condition, or write CROSS JOIN if the cross product is intended.`
  - Join form: `Join condition does not relate the joined sides, so every row is paired with every row of the other side (cross product). Compare columns of both sides, or write CROSS JOIN if the cross product is intended.`
  
  `<source>` is the alias, or the name as written. For a derived table, whose `CROSS JOIN` the Platform reference does not list, an intended cross product is suppressed with a directive (§2).
- **QuickFix:** none: the missing condition is not known.
  - **Before:**

    ```sql
    SELECT p.parcel_no, d.depot_name FROM parcels p, depots d WHERE p.weight_kg > 20;
    SELECT p.parcel_no, r.route_code FROM parcels p INNER JOIN routes r ON p.state = 'NEW';
    ```

  - **After:**

    ```sql
    SELECT p.parcel_no, d.depot_name FROM parcels p, depots d WHERE p.depot_id = d.depot_id AND p.weight_kg > 20;
    SELECT p.parcel_no, r.route_code FROM parcels p INNER JOIN routes r ON r.route_id = p.route_id AND p.state = 'NEW';
    ```

  - **Not reported:**

    ```sql
    SELECT p.parcel_no, w.week_no FROM parcels p CROSS JOIN calendar_weeks w;
    SELECT p.parcel_no, t.total FROM parcels p, (SELECT SUM(weight_kg) AS total FROM parcels) t;
    SELECT p.parcel_no, s.stop_no FROM parcels p, routes r, stops s WHERE p.route_id = r.route_id AND s.route_id = r.route_id;
    ```

  - **With the workspace index:**

    ```sql
    -- Other files: COLUMN TABLE parcels (parcel_no INTEGER PRIMARY KEY, route_id INTEGER, weight_kg INTEGER)
    --              COLUMN TABLE depots (depot_id INTEGER PRIMARY KEY, depot_name NVARCHAR(40))
    --              COLUMN TABLE limits (name NVARCHAR(20) PRIMARY KEY, max_kg INTEGER)
    SELECT parcel_no, depot_name FROM parcels, depots WHERE weight_kg > 20;                       -- reported: weight_kg is a column of parcels
    SELECT p.parcel_no FROM parcels p, limits l WHERE l.name = 'LIGHT' AND p.weight_kg < l.max_kg; -- related
    SELECT p.parcel_no, l.max_kg FROM parcels p, limits l WHERE l.name = 'LIGHT';                 -- not reported: one row of limits
    ```

- **With the catalog of the connected database** (`../connectivity/editor-catalog.md` §7), in an open file:
  1. The columns, primary keys, unique constraints and unique indexes of the tables that no file declares count as those of the workspace index above. A table that a file declares is the one of the file, also when the database has it with other keys.
  2. The result takes the place of the one without the catalog: a column adds a finding or relates two tables, and a key takes a finding away. Everything that the catalog does not know for certain stays as it is.
  3. The message of a finding that only the catalog gives ends with `The columns come from the database of the connection DEV.`

  ```sql
  -- No file declares these tables. The catalog: SALES (ID, REGION, AMOUNT), REGIONS (CODE, TITLE), SETTINGS (NAME primary key, VALUE)
  SELECT title FROM sales, regions WHERE amount > 0;                             -- reported: amount is a column of SALES
  SELECT title FROM sales, regions WHERE region = code AND amount > 0;           -- related
  SELECT s.id, t.value FROM sales s, settings t WHERE t.name = 'CURRENCY';       -- not reported: one row of SETTINGS
  ```

- **Plan:** on request, a plan (`../connectivity/query-plan.md` §6) says whether SAP HANA makes the cross product. The finding then ends with the answer:

  | Plan | End of the message | Severity |
  | :--- | :--- | :--- |
  | A cross product (`query-plan.md` §3.1) has a table of the reported group in one input, and a table of another group in another one | `The plan on DEV has this cross product, with about 8,991,000 rows.` | `Warning` from 1,000,000 rows on, else `Information` |
  | Only other cross products. The plan names the tables of a view, of a `WITH` query and behind a synonym, which the query does not name | `The plan on DEV has a cross product of A and B, with about 8,991,000 rows, which can be this one.` | `Information` |
  | No cross product | `The plan on DEV has no cross product, by the rows that SAP HANA expects there now.` | `Information` |

  - **The finding stays in every case.** The estimates are those of one system at one time. A development system often has few rows, and an empty table counts as 10,000. Who means the cross product writes `CROSS JOIN` or suppresses the finding.
  - With several cross products, the one with the most rows counts.
  - A severity in `hanasql.analyze.rules` wins over the `Warning`.

---

### `HANA-PERF-024` String Column Compared with a Number or a Date

> Source: SAP HANA Performance Guide for Developers, "Avoiding Implicit Type Casting in Queries"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Avoiding Implicit Type Casting in Queries"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform and SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Data Type Conversion"

- **Severity:** `Information`
- **Facts:** when the two sides of a comparison have different types, SAP HANA converts the side with the lower precedence. Date and time types come before numbers, and numbers before strings (`type-rules.md` §7.4), so a string column is the side that is converted, whatever stands next to it. A string literal next to a numeric or `DATE` column is converted once and costs nothing.
- **AST / Lexical Trigger:** in a condition as `HANA-PERF-013` reads it, a comparison (`=`, `<>`, `!=`, `<`, `>`, `<=`, `>=`, `BETWEEN`, `IN (<list>)`) where one side is exactly a column of type `VARCHAR` or `NVARCHAR`, and the other side, a bound or a list value has a numeric, date or time type.
- **Types:** those of `type-rules.md` §8 for literals, variables, functions and columns. In a query that joins tables, a column in an `ON` condition, and a column without a qualifier, also has the type that it has in the one source it belongs to (`HANA-PERF-023`, _With the workspace index_).
- **Not reported:** a side whose type is not certain, which includes every column of a table that neither the text nor the workspace index declares; `LIKE`; a subquery or a row value in `IN`; `SHORTTEXT`, `ALPHANUM` and LOB columns; the conversion function on a column (`HANA-PERF-013`).
- **Rationale:** the conversion runs for every row, and the filter can use neither the dictionary nor an index of the column. A value that is no number stops the query with a conversion error.
- **Diagnostic Span & Message:** the column. `Column '<column>' of type <type> is compared with a number, so SAP HANA converts the column for every row. Compare values of the column's type, or give both sides the same type.` In place of `a number`: `a value of type <type>` or `a column of type <type>`.
- **QuickFix** (not preferred), for unsigned integer literals after `=` or in an `IN` list: `Compare with the string '<n>' (matches this spelling only)`, for several numbers `Compare with strings (match this spelling only)`. It puts the numbers in quotes. The result can differ: `code = 5` also finds `'05'`, `code = '5'` does not. For other operators no fix is offered, because strings are ordered differently from numbers.
  - **Before:**

    ```sql
    -- parcels.locker_code is NVARCHAR(10)
    SELECT parcel_no FROM parcels WHERE locker_code = 417;
    ```

  - **After:**

    ```sql
    SELECT parcel_no FROM parcels WHERE locker_code = '417';
    ```

---

### `HANA-PERF-025` Subquery of an Outer Join That Is Materialized

> Source: SAP HANA Performance Guide for Developers, "Subquery Filter Predicates Over Multiple Tables Inside Outer Joins", "Subquery Projection of Constant or Calculated Values Below Outer Joins"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Subquery Filter Predicates Over Multiple Tables Inside Outer Joins", "Subquery Projection of Constant or Calculated Values Below Outer Joins"

- **Severity:** `Information`
- **Facts:** the _optional side_ of an outer join is the one whose rows may be missing: the right side of `LEFT`, the left side of `RIGHT`, both sides of `FULL`. The column engine merges a derived table of that side into the join only when the merge keeps the result. Two things prevent it, and the derived table is then calculated on its own and stored as an intermediate result:
  1. a column whose value does not become `NULL` for a missing row: a constant, or an expression that replaces `NULL`;
  2. a filter that compares columns of several tables of the derived table.
- **AST / Lexical Trigger:** a derived table `( SELECT ... FROM ... )` on the optional side of an outer join, and in its own query one of the following. Each is reported once per derived table.
  1. _Column:_ a select list item that reads no column and no `NULL` (`1 AS flag`, `CURRENT_DATE`, `:iv_day`), or that contains `CASE`, `COALESCE(` or `IFNULL(`. The span is the item.
  2. _Filter:_ an operand of a top-level `AND` of the `WHERE` clause whose columns belong to two or more sources, and which contains `OR` or is no equality. `a.k = b.k` is a join condition and not reported. The span is the operand, without parentheses around it.
- **Not reported:** a derived table whose rows SAP HANA collects anyway: with `GROUP BY`, `HAVING`, `DISTINCT`, `TOP`, `LIMIT`, a window function, a set operator, or an aggregate that leaves one row; an item with a subquery; a filter with a subquery or with a column whose table is not certain; a view, a `WITH` query or a table variable in place of the derived table.
- **Rationale:** the intermediate result holds every row of the derived table, not only those that the join needs, and costs memory and time.
- **Diagnostic Span & Message:**
  - Column: `'<name>' is a constant or calculated value in the subquery of an outer join, so the subquery is materialized before the join. Calculate it in the outer select list, for example with CASE WHEN <key of the subquery> IS NOT NULL.` An item without an alias is `This column`.
  - Filter: `This filter compares several tables in the subquery of an outer join, so the subquery is materialized before the join. Filter each table on its own columns, or keep the compared columns in one table.`
- **QuickFix:** none: moving the value changes every reference to it, and the filter needs a decision about the tables.
  - **Before:**

    ```sql
    SELECT p.parcel_no, x.is_late
      FROM parcels p
      LEFT OUTER JOIN (SELECT d.parcel_no, 1 AS is_late FROM delays d) x ON x.parcel_no = p.parcel_no;
    ```

  - **After:**

    ```sql
    SELECT p.parcel_no, CASE WHEN x.parcel_no IS NOT NULL THEN 1 END AS is_late
      FROM parcels p
      LEFT OUTER JOIN (SELECT d.parcel_no FROM delays d) x ON x.parcel_no = p.parcel_no;
    ```

---

### `HANA-PERF-026` Outer Join That Closes a Cycle

> Source: SAP HANA Performance Guide for Developers, "Cyclic Joins"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Cyclic Joins"

- **Severity:** `Information`
- **Facts:** tables and the conditions between them form a graph. The column engine runs a graph without cycles as one column search. It can also run a cycle of inner joins, and the optimizer chooses that by cost (`CYCLIC_JOIN`, §7.2). A cycle with an outer join it cannot run: one input is stored as an intermediate result to break the cycle.
- **AST / Lexical Trigger:** the `ON` condition of a `LEFT`, `RIGHT` or `FULL` join relates the right table to two different tables of the left side, each by a condition of its own, and these two tables are related to each other: by the `ON` conditions of the joins before it, by a `NATURAL JOIN` or `USING` of two tables, or by the `WHERE` clause. Relations and sources are those of `HANA-PERF-023`; relation is transitive.
- **Not reported:** a cycle of inner joins only (a decision of the optimizer); two tables of the left side that no condition relates; a condition with a subquery or with a column whose table is not certain.
- **Rationale:** the intermediate result costs memory, and the filters and joins above it cannot reduce it.
- **Diagnostic Span & Message:** `ON` through the end of the condition. `Outer join relates '<right>' to both '<a>' and '<b>', which are joined to each other (cyclic join). The column engine cannot run a cycle with an outer join, so an intermediate result is materialized. Take the compared columns from one table if possible.`
- **QuickFix:** none: whether one table has both columns is a schema decision.
  - **Before:**

    ```sql
    SELECT p.parcel_no, t.price
      FROM parcels p
      INNER JOIN routes r ON r.route_id = p.route_id
      LEFT OUTER JOIN tariffs t ON t.size_code = p.size_code AND t.zone_code = r.zone_code;
    ```

  - **After** (`parcels` stores the zone of its route):

    ```sql
    SELECT p.parcel_no, t.price
      FROM parcels p
      INNER JOIN routes r ON r.route_id = p.route_id
      LEFT OUTER JOIN tariffs t ON t.size_code = p.size_code AND t.zone_code = p.zone_code;
    ```

---

### `HANA-PERF-027` Tables Joined Only by a Range Comparison

> Source: SAP HANA Performance Guide for Developers, "Absorption", "Pushdown Blocker", "Choosing Preferred Algorithms", figure, loio6b7b4c385dd04b25a54faf2697761eda_LowRes.png (110 `RANGE_JOIN`)
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Choosing Preferred Algorithms"

- **Severity:** `Information`
- **Facts:** the column engine joins on equality. A join that has only `<`, `<=`, `>`, `>=`, `<>` or `BETWEEN` between its tables runs as a range join or nested loop of the row engine: the inputs are column searches of their own, whose results are stored first (§7.1, `RANGE_JOIN`). In an outer join any such comparison costs that much (`HANA-PERF-011`).
- **AST / Lexical Trigger:** two tables, views, table variables or derived tables of a `FROM` clause with an inner join or a `,` between them, where a conjunct of `ON` or `WHERE` compares columns of both with `<`, `<=`, `>`, `>=`, `<>`, `!=`, `BETWEEN` or `LIKE`, and no equality relates them, directly or through other tables. Two bounds of one range are one finding.
- **Not reported:** an outer join (`HANA-PERF-011`); a source with one row at most and a table function (`HANA-PERF-023`); a query where a condition has a subquery or a column whose table is not certain, because it may hold the equality.
- **Rationale:** without an equality each row is compared with a range of rows of the other side, and filters above the join do not reach its inputs. An added equality lets the column engine join and leaves the range as a filter.
- **Diagnostic Span & Message:** the comparison. `Only a range or inequality comparison relates '<a>' and '<b>'. The column engine joins on equality, so the inputs are materialized for a row engine join. Add an equality condition if possible, for example on a precomputed column.`
- **QuickFix:** none.
  - **Before:**

    ```sql
    SELECT s.scan_no, w.shift_name FROM scans s INNER JOIN shifts w ON s.scanned_at BETWEEN w.starts_at AND w.ends_at;
    ```

  - **After** (both tables store the day):

    ```sql
    SELECT s.scan_no, w.shift_name
      FROM scans s
      INNER JOIN shifts w ON w.shift_day = s.scan_day AND s.scanned_at BETWEEN w.starts_at AND w.ends_at;
    ```

---

### `HANA-PERF-028` `DISTINCT` in the Subquery of `EXISTS` or `IN`

> Source: SAP HANA Performance Guide for Developers, "Changing Query Transformation", figure, loio5c7d0b3607a940e4a069bf6a003cf061_LowRes.png (108 `GROUPING_REMOVAL`)
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Changing Query Transformation"

- **Severity:** `Hint`
- **Facts:** `EXISTS` and `IN` ask whether a row matches. How often it matches changes nothing. The optimizer can remove the duplicate elimination (`GROUPING_REMOVAL`), but decides so by cost.
- **AST / Lexical Trigger:** `[NOT] EXISTS (` or `[NOT] IN (`, more `(` allowed, followed by `SELECT DISTINCT`.
- **Not reported:** a subquery with `TOP` or `LIMIT`, which count the rows that are left, and one with a set operator.
- **Diagnostic Span & Message:** `DISTINCT`. `DISTINCT has no effect in the subquery of EXISTS or IN, which only tests whether a row matches. It can add a step that removes duplicates.`
- **QuickFix** (preferred): `Remove DISTINCT`. The result stays the same.
  - **Before:**

    ```sql
    SELECT route_id FROM routes WHERE route_id IN (SELECT DISTINCT route_id FROM parcels);
    ```

  - **After:**

    ```sql
    SELECT route_id FROM routes WHERE route_id IN (SELECT route_id FROM parcels);
    ```

---

### `HANA-PERF-029` Row of a Table Variable Written Cell by Cell

> Source: SAP HANA Performance Guide for Developers, "Updating Individual Records in Table Variables"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Updating Individual Records in Table Variables"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Modifying the Content of Table Variables"
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "Modifying the Content of Table Variables"

- **Severity:** `Information`
- **Target Extensions:** SQL and SQLScript files, inside a routine or `DO` body
- **AST / Lexical Trigger:** two or more statements `<table variable>.<column>[<index>] = <value>;` directly after each other that name the same table variable, the same index text and different columns.
- **Rows that follow each other** without another statement between them give one diagnostic, at the first row: a table that is filled with a hundred rows would otherwise report each of them.
- **Not reported:** a single cell; cells of the same column (`lt.a[1] = 1; lt.a[2] = 2;`).
- **Rationale:** each assignment finds and changes the row on its own. The operator `UPDATE` of the table variable writes all cells in one step.
- **Diagnostic Span & Message:** the statements of the first row. `<n> statements write single cells of the same row of '<table variable>'. Write the row in one step with :<table variable>.(<columns>).UPDATE((<values>), <index>).` For several rows: `<n> rows of '<table variable>' are written cell by cell. Write each row in one step with ...`
- **QuickFix** (preferred): `Write the cells with one UPDATE`; for several rows `Write each row with one UPDATE`. The fix leaves out a row when
  - a value or the index reads the same table variable (all values of one `UPDATE` are read before it writes, those of single statements are not) or contains a `SELECT`,
  - a comment stands inside the statements or between them, which would be lost.

  When it can write some of the rows only, the title is `Write <k> of the <n> rows with one UPDATE each`; when none, there is no fix.
  - **Before:**

    ```sql
    lt_stops.stop_no[:i] = :i;
    lt_stops.city[:i] = :lv_city;
    ```

  - **After:**

    ```sql
    :lt_stops.(stop_no, city).UPDATE((:i, :lv_city), :i);
    ```

---

### `HANA-PERF-030` Query on a Table Inside a Loop

> Source: SAP HANA Performance Guide for Developers, "Replacing Row-Based Calculations with Set-Based Calculations"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Replacing Row-Based Calculations with Set-Based Calculations"

- **Severity:** `Information`: a loop over a few rows, or one that works in batches on purpose, is fine.
- **Target Extensions:** `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary`
- **AST / Lexical Trigger:** a statement in a loop (§3, _Statements_) with a query whose `FROM` clause names a table, a view or a table function: `SELECT ... INTO`, a table variable assignment, a condition with a subquery (`IF EXISTS (SELECT ...)`). Reported once per statement.
- **Not reported:** DML (`HANA-PERF-005`); dynamic SQL (`HANA-PERF-006`); `DECLARE`; the code of an exception handler; a query that reads only table variables, `WITH` queries that read no table, or `DUMMY`; the query of a cursor loop, which runs once (`HANA-PERF-003`).
- **Rationale:** the query is started and its result passed to SQLScript on every iteration. One query over all rows leaves the work to the database engines, which run it in parallel.
- **Diagnostic Span & Message:** the `SELECT`. `This query reads a table on every iteration of the loop. Read the rows in one query before the loop, or replace the loop with a join.`
- **QuickFix:** none: the set-based form depends on what the loop does.
  - **Before:**

    ```sql
    DECLARE i INTEGER;
    FOR i IN 1 .. RECORD_COUNT(:it_parcels) DO
      SELECT price INTO lv_price DEFAULT 0 FROM tariffs WHERE size_code = :it_parcels.size_code[:i];
      lv_total = :lv_total + :lv_price;
    END FOR;
    ```

  - **After:**

    ```sql
    SELECT IFNULL(SUM(t.price), 0) INTO lv_total
      FROM :it_parcels p INNER JOIN tariffs t ON t.size_code = p.size_code;
    ```

---

## 4. SQLScript Error-Handling & Reliability Rules (`HANA-LINT-001` – `HANA-LINT-009`, `HANA-LINT-011`, `HANA-LINT-012`)

### `HANA-LINT-001` Swallowed Exception in `DECLARE EXIT HANDLER`

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "DECLARE EXIT HANDLER", "Exception Handling Examples", "SIGNAL and RESIGNAL"

- **Severity:** `Warning`; `Information` when the handler hands the error to the caller
- **Target Extensions:** `.sql`, `.hdbprocedure`, `.hdblibrary`
- **AST / Lexical Trigger:**
  - `DECLARE EXIT HANDLER FOR SQLEXCEPTION` whose handler body is:
    - An empty `BEGIN END;` block (optionally containing only comments), OR
    - A single `BEGIN ... END;` (or one statement, an `IF` or a loop up to its `END`) that performs logging/assignment (`::SQL_ERROR_CODE`, `::SQL_ERROR_MESSAGE`, `INSERT`) without containing `RESIGNAL;` or `SIGNAL ...;`.
  - **Handed to the caller:** the handler writes an `OUT` or `INOUT` parameter of the routine (`ov_code = ::SQL_ERROR_CODE;`, an `INTO` list), or returns a result set (a `SELECT` statement without `INTO`). The caller can see the error, as in the examples of the guide, but must look for it: the `CALL` itself succeeds.
- **Not reported:** a handler that names only certain errors, `SQL_ERROR_CODE <n>` or the conditions of a `DECLARE <name> CONDITION`. It expects these errors and handles them, and every other error still reaches the caller.
- **Diagnostic Message:**
  - `'DECLARE EXIT HANDLER' catches SQL exceptions without propagating them via RESIGNAL/SIGNAL, silently masking failures and partial commits.`
  - handed to the caller: `The caller gets this error only as a value: the CALL succeeds, and changes made before the error stay unless the handler rolls them back. Add RESIGNAL when the caller must not go on.`
- **Auto-Fix / QuickFix** (preferred only for the `Warning`, as an interface may rely on the returned value):
  Insert `RESIGNAL;` before `END;` inside `BEGIN ... END;` (or wrap a handler without a block, an `IF` or a loop as a whole, in `BEGIN ... RESIGNAL; END;`).
  - **Before:**
    ```sql
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
      INSERT INTO "ERR_LOG" VALUES (::SQL_ERROR_CODE, ::SQL_ERROR_MESSAGE);
    END;
    ```
  - **After:**
    ```sql
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
      INSERT INTO "ERR_LOG" VALUES (::SQL_ERROR_CODE, ::SQL_ERROR_MESSAGE);
      RESIGNAL;
    END;
    ```

---

### `HANA-LINT-002` `COMMIT` Between Changes Without a Handler, or Unreliable `::ROWCOUNT`

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "COMMIT and ROLLBACK", "DECLARE EXIT HANDLER", "Autonomous Transaction", "SQLScript Code Analyzer" § ROW_COUNT_AFTER_SELECT, § ROW_COUNT_AFTER_DYNAMIC_SQL; SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics

- **Severity:** `Information`
- **SAP Code Analyzer ID:** `SAP.ROW_COUNT_AFTER_SELECT.BEHAVIOR` after a `SELECT`, `SAP.ROW_COUNT_AFTER_DYNAMIC_SQL.BEHAVIOR` after `EXEC` / `EXECUTE IMMEDIATE`
- **Target Extensions:** `.sql`, `.hdbprocedure`
- **AST / Lexical Trigger:**
  1. A `COMMIT` of a `PROCEDURE` that declares no `EXIT HANDLER` or `CONTINUE HANDLER`, with a change of the same procedure that may run before it and one that may run after it. An unhandled exception rolls the transaction back, so a procedure without a handler is safe as long as all its work is in one transaction. The `COMMIT` ends that transaction: what came before it stays when a later statement fails.
     - **Change:** `INSERT`, `UPDATE`, `UPSERT`, `DELETE` or `MERGE INTO` on a table. A table variable (`INSERT INTO :lt`) and a local temporary table (`#t`) do not count.
     - **`COMMIT`:** the statement, or `EXEC` / `EXECUTE IMMEDIATE` with a string that starts with `COMMIT`.
     - **Before and after:** in the order of the text, or anywhere in a loop around both. Two branches of one `IF` do not follow each other, and nothing follows a `RETURN`, `SIGNAL` or `RESIGNAL` that the `COMMIT` or the change always leads to.
     - **Not read:** `BEGIN AUTONOMOUS TRANSACTION` blocks, which have a transaction of their own; the changes and commits of called procedures; and the members of a `.hdblibrary`.
     - At most one finding per procedure, on its first such `COMMIT`.
  2. `::ROWCOUNT` system variable read after a `SELECT` or `EXEC` / `EXECUTE IMMEDIATE` statement without a DML statement between them. An assignment between them does not change `::ROWCOUNT` (SAP Code Analyzer notes `::ROWCOUNT` after `SELECT` or dynamic SQL returns unreliable row counts across plans).
- **Diagnostic Message:**
  - `COMMIT` between changes: `An error after this COMMIT leaves the work of the procedure half done: the rollback does not undo what is committed. Declare an EXIT HANDLER FOR SQLEXCEPTION, or commit once at the end.`
  - `::ROWCOUNT` after a `SELECT`: `Use of ::ROWCOUNT after SELECT may yield unreliable counts.`
  - `::ROWCOUNT` after dynamic SQL: `Use of ::ROWCOUNT after dynamic SQL may yield unreliable counts.`

```sql
PROCEDURE "app::p_close" (IN iv_year INTEGER)
AS BEGIN
  INSERT INTO "app::CLOSED" SELECT * FROM "app::OPEN" WHERE year = :iv_year;
  COMMIT;                                               -- HANA-LINT-002: the rows stay in both tables when the DELETE fails
  DELETE FROM "app::OPEN" WHERE year = :iv_year;
END;
```

---

### `HANA-LINT-003` `SELECT INTO` Without Handling an Empty Result

> Source: SAP HANA Performance Guide for Developers, "Avoiding the No Data Found Exception"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SELECT INTO with DEFAULT Values"
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "SELECT INTO with DEFAULT Values"

- **Severity:** `Information`
- **AST / Lexical Trigger:** a statement that starts with `SELECT` inside a body and has `INTO` at its top level before `FROM` (the scalar form `SELECT <list> INTO <vars> [DEFAULT <exprs>] FROM ...`). It is **not** reported when:
  - `DEFAULT` follows the `INTO` targets;
  - `FROM` reads `DUMMY` (`DUMMY` or `SYS.DUMMY`);
  - a select-list item calls an aggregate function (`builtin-functions.json` category `aggregate`, generated set `AGGREGATE_FUNCTIONS`), alone or inside an expression (`IFNULL(MAX(pos), 0) + 1`), but not as a window function (`OVER`) or in a subquery, and there is no top-level `GROUP BY` or `HAVING`: such a query always returns one row;
  - the scope declares a handler or condition for `SQL_ERROR_CODE 1299`, or an `EXIT HANDLER` or `CONTINUE HANDLER` for `SQLEXCEPTION`;
  - the query reads `FROM :<t>` and the scope calls `IS_EMPTY(:<t>)`;
  - an `INTO` target is declared in the scope as a table, array or with `LIKE :<table>`.
- **Diagnostic Span & Message:** `SELECT` … `INTO`. `SELECT INTO raises 'no data found' (SQL error 1299) when the query returns no row. Add a DEFAULT clause, check the source with IS_EMPTY, or declare a handler for SQL_ERROR_CODE 1299.`
- **QuickFix:** `Add DEFAULT NULL for every INTO target` (not preferred: the variables become `NULL` instead of the error being raised). Inserts `DEFAULT NULL[, NULL ...] ` before `FROM`, one `NULL` per target. The `DEFAULT` clause exists in SAP HANA 2.0 and SAP HANA Cloud; an `[XSC]` system on SAP HANA 1.0 has no `DEFAULT` clause.
  - **Before:** `SELECT price INTO lv_price FROM :lt_offers WHERE sku = :iv_sku;`
  - **After:** `SELECT price INTO lv_price DEFAULT NULL FROM :lt_offers WHERE sku = :iv_sku;`

---

### `HANA-LINT-004` Scalar Variable Read but Never Assigned

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Code Analyzer" § USE_OF_UNASSIGNED_SCALAR_VARIABLE
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CALL: Internal Procedure Call", "Any Table Type Parameter" (an output argument written bare, and `:<name>` passed to an `OUT` parameter)

- **Severity:** `Warning`
- **SAP Code Analyzer ID:** `SAP.USE_OF_UNASSIGNED_SCALAR_VARIABLE.CONSISTENCY`
- **AST / Lexical Trigger:** inside one scope (the body of a `PROCEDURE` / `FUNCTION`, together with the declarations between its `AS` and `BEGIN`; a file without routine headers is one scope), a `DECLARE <name>[, <name> ...] <type>;` (between `AS` and `BEGIN` also without `DECLARE`) without `DEFAULT`, `=` or `:=`, and every later occurrence of `<name>` is a read: `:<name>`, or a bare argument bound to a known `IN` parameter. These count as a possible write and silence the rule:
  - a bare `<name>` anywhere else: an assignment target, an `INTO` target, a whole argument of `CALL`, `FOR <name> IN`, `FETCH ... INTO`. A whole `CALL` argument that binds a known `IN` parameter (the callee lookup below) is a read instead: the parameter only receives a value, and for a table parameter a bare name names a database table;
  - a whole argument `:<name>` of `CALL <proc>(...)`, positional or named (`=> :<name>`), unless it binds an `IN` parameter. The parameter comes from the callee lookup of `HANA-LINT-410` (`type-rules.md` §11.2: a procedure of the same file, then the workspace schema index). An `OUT` or `INOUT` parameter writes the variable; a callee or parameter that is not certain may write it.

  An argument that is an expression (`:<name> + 1`) stays a read. Whether the callee fills its `OUT` parameter is not checked at the call: `HANA-LINT-007` reports that in the callee. Declarations of `CURSOR`, `CONDITION`, handlers, `CONSTANT`, `TABLE`, `ARRAY`, `LIKE :<table>` and of a user-defined type (`lt_items "app::tt_items"`), which is a table type and starts empty, are skipped.
- **Names:** an unquoted name is stored in upper case, so `lv_day`, `:LV_DAY` and `"LV_DAY"` are the same variable, and `"lv_day"` is another one. `HANA-LINT-005`, `006` and `007` compare names the same way.
- **Rationale:** an unassigned variable keeps an undefined default. SAP's analyzer follows the control flow; this subset (never assigned at all) needs none and gives no false positives on branches.
- **Diagnostic Span & Message:** the variable name in its `DECLARE`. `Variable '<name>' is read but never assigned. Assign it, or declare it with a default value.`
- **QuickFix:** `Initialize '<name>' with NULL` (preferred, only for a single-name declaration): inserts ` = NULL` before the closing `;`.

---

### `HANA-LINT-005` Declared Variable Never Used

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Code Analyzer" § UNNECESSARY_VARIABLE

- **Severity:** `Hint`, tag `unnecessary` (rendered faded)
- **SAP Code Analyzer ID:** `SAP.UNNECESSARY_VARIABLE.CONSISTENCY` (subset)
- **AST / Lexical Trigger:** in one scope (as in `HANA-LINT-004`), a `DECLARE` of a variable (scalar, `TABLE`, `ARRAY`), or a declaration between `AS` and `BEGIN` without `DECLARE`, whose name never occurs again, neither bare nor as `:<name>`, and is not found as a whole word in any string literal of the scope (dynamic SQL). Cursors, conditions and handlers are skipped. A reserved word used as an unquoted name is skipped: `syntax-rules.md` `HANA-SYN-045` reports it.
- **Rationale:** SAP's rule also reports variables whose value never reaches an output, a DML statement, a result set or a control condition. That needs data-flow analysis; the never-referenced case is its certain subset.
- **Diagnostic Span & Message:** the variable name. `Variable '<name>' is declared but never used.`
- **QuickFix:** `Remove unused variable '<name>'` (preferred, only for a single-name declaration): deletes the `DECLARE` statement with its indentation and line break.

### `HANA-LINT-006` Parameter Never Used

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE", "Procedure Parameters", "CREATE FUNCTION", "SQLScript Code Analyzer" § UNNECESSARY_VARIABLE, "SQLScript Pragmas"
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "SQLScript Code Analyzer", "SQLScript Pragmas"

- **Severity:** `Hint`, tag `unnecessary` (rendered faded)
- **SAP Code Analyzer ID:** `SAP.UNNECESSARY_VARIABLE.CONSISTENCY` (subset). The pragma grammar allows a pragma in front of each parameter (`<parameter_with_pragma>`), and the pragma chapter's limitations name this rule inside a parameter list, so SAP's rule covers parameters as well as declared variables.
- **Routines checked:** every `PROCEDURE` / `FUNCTION` header with a `BEGIN ... END` body: `CREATE [OR REPLACE] PROCEDURE | FUNCTION`, a headerless HDI definition, and a `.hdblibrary` member (`PUBLIC | PRIVATE PROCEDURE | FUNCTION`; the header rules `HANA-SEC-003` / `004` and `HANA-MIG-010` still apply to the library, not to each member, and `HANA-LINT-002` to neither). Skipped: `HEADER ONLY` declarations, `VIRTUAL` routines, `AS BUILTIN` system interfaces, a `LANGUAGE` other than `SQLSCRIPT` (an `R` procedure body is not SQLScript), a body that contains a `...` / `…` placeholder (a documentation excerpt, not deployable code), `DO (...)` block parameters (bound by the caller of the block), and the `RETURNS` variables of a scalar function.
- **Scope end:** the `END` that closes the body's `BEGIN`. Each `END` closes the innermost open `BEGIN` or `CASE` (`CASE ... END` expressions, `CASE ... END CASE` statements); `END IF`, `END FOR`, `END WHILE` and `END LOOP` close neither.
- **Parameter list:** `( <parameter> {, <parameter>} )`, split at top-level commas. A parameter is `{@<pragma>(...)} [IN | OUT | INOUT] <name> <type> [DEFAULT <value> | DEFAULT EMPTY]`; leading pragmas are skipped and the mode defaults to `IN`. A function parameter is always `IN`. The any-table type `TABLE(...)` is a type, not a placeholder.
- **AST / Lexical Trigger:** an `IN` or `INOUT` parameter whose name never occurs in the routine's scope (as in `HANA-LINT-004`: the declarations between `AS` and `BEGIN` and the body), neither bare (a word not preceded by `.`) nor as `:<name>`, and is not found as a whole word in a string literal of the scope (dynamic SQL). Names compare as in `HANA-LINT-004`. A reserved word used as an unquoted parameter name is skipped: `syntax-rules.md` `HANA-SYN-045` reports it.
- **Rationale:** an unused input is usually left over from a refactoring, or a sign that the body ignores a filter the caller expects it to apply.
- **Diagnostic Span & Message:** the parameter name. `Parameter '<name>' is never used.`
- **QuickFix:** none. Removing a parameter changes the signature, and every caller (and positional `CALL` arguments, `HANA-PERF-018`) would break. A parameter that a fixed interface requires is suppressed with a pragma instead.

---

### `HANA-LINT-007` Output Parameter Never Assigned

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE", "Procedure Parameters", "DEFAULT EMPTY for Tabular Parameters", "Modifying the Content of Table Variables", "SQL DML Statements on Table Variables"
> Source: SAP HANA Performance Guide for Developers, "Pinning SQL Hints to SQLScript Procedures" (a table output passed on as `:<name>` in a nested `CALL`)

- **Severity:** `Warning`
- **SAP Code Analyzer ID:** none. `USE_OF_UNASSIGNED_SCALAR_VARIABLE` reports reads of unassigned variables; an output parameter that nothing writes is a different defect.
- **Routines checked:** as in `HANA-LINT-006`. Functions have no `OUT` parameters.
- **AST / Lexical Trigger:** an `OUT` parameter (scalar or table) without `DEFAULT EMPTY` that is never written in the routine's scope. These count as a possible write:
  - a bare occurrence, as in `HANA-LINT-004`: an assignment target (`ov_n = ...;`, `et_rows = SELECT ...;`), an `INTO` target, a whole argument of `CALL` that binds no known `IN` parameter, an element assignment (`ov_arr[1] = ...`);
  - a table modification through `:<name>`: `:<name>[.(<columns>)].INSERT | UPDATE | DELETE(...)`, and the target of `INSERT INTO :<name>`, `UPDATE :<name>`, `DELETE FROM :<name>`;
  - a whole argument `:<name>` of `CALL <proc>(...)`, positional or named (`=> :<name>`), unless it binds an `IN` parameter: a table output can be passed on to a nested procedure's output parameter this way. The parameter comes from the callee lookup, as in `HANA-LINT-004`; a callee or parameter that is not certain may write it. The procedure may be a member of a library, with a quoted name or not (`CALL app_lib:"read"(:iv_id, :et_rows)`).

  Other reads (`:<name>`) do not count, a `:<name>` argument bound to a known `IN` parameter included. Not reported when the name is found as a whole word in a string literal of the scope.
- **Rationale:** the caller binds an output that the body never fills, which is almost always a missing assignment in one of the code paths or a leftover from a signature change. For a table output SAP HANA rejects the `CREATE` with an error that the parameter is not assigned; `DEFAULT EMPTY` is the declared way to return an empty table, so such a parameter is not reported.
- **Diagnostic Span & Message:** the parameter name. `Output parameter '<name>' is never assigned. Assign it in the body, or remove it from the signature.`
- **QuickFix:** none (a value to assign cannot be derived; removal breaks callers).
- An `INOUT` parameter that is only read is not reported: it hands its input value back unchanged.

---

### `HANA-LINT-008` Variable Read Without `:`

> Source: SAP HANA Performance Guide for Developers, "Accessing and Assigning Variable Values"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Accessing and Assigning Variable Values" (QRC 3/2026, same rule)
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Scalar Variables", "Referencing Variables"
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "Scalar Variables"

- **Facts from the sources:** a read is written `:<name>` and a write `<name>`; quoted names read as `:"<name>"`. Inside a SQL statement, a bare name is taken for a column when the statement's tables have a column of that name. In a `CALL` argument list the `:` tells inputs (`:<name>`) from outputs (`<name>`). A table variable in `FROM` is `:<name>`.
- **Severity:** by context, below. **SAP Code Analyzer ID:** none.
- **Setting:** `hanasql.analyze.variableColon` (`AnalyzerOptions.variableColon`): `off`, `sql` (default), `all`. The rule runs with the performance rules (`hanasql.analyze.performance`).
- **Routines checked:** every routine the SQLScript resolver reads (`sql-intellisense.md` §8.1): procedures, functions, triggers, library members, `DO` blocks, and the block of an `SQL FUNCTION`, in a routine or in a query outside one. Symbols: parameters, header declarations, variables, cursor parameters, loop variables, implicit table variables, transition rows and tables, library variables. Cursors and conditions are named without `:` and never reported.
- **AST / Lexical Trigger:** the occurrences of `sql-intellisense.md` §8.3 that are written without `:`:

| Mode | Context | Severity | QuickFix preferred | Message |
| :--- | :--- | :--- | :---: | :--- |
| `sql` | a bare name inside a SQL statement (§8.3 row 10) | `Information` | no | `'<name>' in a SQL statement is read as a column when a column has that name. Write ':<name>' to read the variable.` |
| `sql` | a whole argument of `EXEC ... USING` (row 7) | `Information` | yes | `'<name>' in USING passes a value. Write ':<name>' to read the variable.` |
| `sql` | a whole argument of `CALL` for an `IN` parameter (row 7), when the callee is known (a procedure of the same file or of the workspace schema index, `type-rules.md` §11.2) and the parameter is found by position or by `<param> =>` | `Information` | yes | `'<name>' is passed to an IN parameter. Write ':<name>' to pass its value; a bare name marks an output.` |
| `sql` | a table variable, a transition table, or a parameter or variable of a `TABLE (...)`, `LIKE ...` or user-defined type, named after `FROM`, `JOIN`, `UPDATE`, `UPSERT` or `INSERT INTO` | `Warning` | no | `'<name>' after <keyword> names a database table, not the table variable. Write ':<name>' to use the variable.` |
| `all` | a bare read in an imperative expression (row 6): `IF` / `ELSEIF` / `WHILE` conditions, right-hand sides, `FOR` bounds, array indexes, `RETURN`, `SIGNAL ... SET` values | `Hint` | yes | `'<name>' is read here. Write ':<name>': a ':' marks a read, a bare name a write.` |

  `all` reports everything `sql` reports.

- **Not reported:**
  - declarations, write targets (`x = ...`, `x[i] = ...`, `r.c = ...`), `INTO` lists, the `FOR` variable, and outputs of `CALL`: these are writes (§8.3 rows 1, 4, 5);
  - a `CALL` argument whose callee is not in the file, or whose parameter is `OUT` / `INOUT`: an output cannot be told from an input without the signature;
  - names after `.`, `<param> =>` labels, aliases (`AS x`, `SELECT a x`, `FROM t x`), `SET <column> =`, column lists of `INSERT INTO t (...)`, `UPSERT t (...)` and `CREATE TABLE t (...)` (§8.3 never-occurrences);
  - a bare name in a SQL statement that also reads the variable as `:<name>` (`WHERE country = :country`), or that writes it with `SELECT ... INTO` (`SELECT name INTO name FROM t`): the bare name is the column;
  - a bare name in a SQL statement that is a library variable or a transition row or table (row 10): its declaration is away from the statement, and columns and aliases often share the name (`WHERE status = 1`, `SELECT n.id FROM orders n`);
  - the name of a common table expression, where `sql-intellisense.md` §8.3 sees one (`WITH it AS (...) SELECT it.id FROM it`): it names the query, not the variable. In its own query it still names a database table (`WITH it AS (SELECT * FROM it)`);
  - a bare name in a SQL statement that qualifies another name (`r.price`, with a variable `r` and a table `r` or a loop row `r`): it names a table, an alias or the row, never the value of the variable;
  - a bare name in a query, an `UPDATE` or a `DELETE` that is certainly a column: a table that the query reads, or one around a subquery, has a column of that name (`type-rules.md` §16.2, *Columns of a table*; with the workspace schema index also for the tables of other files). `SELECT id, status FROM orders` reads the column, whether or not a variable `status` exists. The name is still reported when it is compared with itself (`WHERE status = status`, `WHERE o.status = status`): the condition holds for every row that has a value, so one side was meant to be the variable;
  - a bare name in `ORDER BY`, `GROUP BY` or `PARTITION BY`, and inside the parentheses of `MAP_MERGE` / `MAP_REDUCE` (mapper outputs);
  - a table position in a statement that writes the same table variable (`lt = SELECT * FROM lt`): it fills the variable from the table of that name. A declaration is no such write: a table parameter or transition table named without `:` in the first statement of a body is reported (`CREATE FUNCTION f (IN it TABLE (id INT)) ... BEGIN RETURN SELECT id FROM it; END`).
- **Rationale:** in a SQL statement a column of the same name wins silently, and a table variable without `:` after `FROM` reads a table. Both compile and return other data than intended. In imperative code a bare read is unambiguous, so `all` is a style choice.
- **Diagnostic Span:** the name, quotes included.
- **QuickFix:** `Add ':' prefix` inserts `:` before the name (`:"My Var"` for a quoted name). Not preferred where it changes what the statement reads if a column or table of that name exists.
- **Suppression:** `-- hanasql-analyze-disable HANA-LINT-008` above a statement, a `hanasql-analyze-disable` / `hanasql-analyze-enable` pair around a block, or `-- hanasql-analyze-disable-file HANA-LINT-008` (§2). The rule has no SAP Code Analyzer ID, so `@AnalyzerSuppress` does not name it.

---

### `HANA-LINT-009` Code That Depends on an Order That Is Not Kept

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Sorted Table Variables" (a table function output cannot be a sorted table type)
> Source: SAP HANA Performance Guide for Developers, "SQLScript Inlining Feature", "Inlining Process"
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "SELECT Statement (Data Manipulation)" § `TOP`, § `LIMIT` (without `ORDER BY` the returned rows can change)
> Source: SAP HANA Performance Guide for Developers, "SQLScript Optimizer" § Procedure flattening (a called procedure unfolds into the caller)
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Index-Based Cell Access to Table Variables", "Modifying the Content of Table Variables", "Sorted Table Variables" § Variable Declaration, § Table Variable Assignments (trigger 3)

- **Severity:** `Warning`
- **Definitions:** query level, outermost query and row-limiting level as in `HANA-PERF-020`. An **ordered source** of a query level `P` is one of these, read in `P`'s `FROM` clause:
  - a derived table `(<query>)` after `FROM`, a join word, `,` or `LATERAL`, whose query level has an `ORDER BY`;
  - a CTE of `P`'s `WITH` clause whose query level has an `ORDER BY`, read by name;
  - `:<t>`, where `<t>` is a table variable that `HANA-PERF-020` trigger 4 accepts (assigned once, in the same scope, from a query with an `ORDER BY`, with no positional read). Unlike that trigger, `TOP` / `LIMIT` in the assignment is allowed here.
  - with the workspace index (`workspace-index.md` §4.4): a name `[<schema> .] <name>`, with or without an argument list, after `FROM`, a join word or a `,` of `P`'s `FROM` clause, that names no CTE of the statement, when the objects of other files that it matches (`workspace-index.md` §3.2) all resolve, through synonyms (`workspace-index.md` §3.3), to views or table functions, and all record the same `order` (`workspace-index.md` §2.7). A name that matches nothing, a synonym that stays unresolved, or an object of another kind or without `order` among the matches makes it no ordered source;
  - `:<t>`, where `<t>` is the output of a called procedure as in `HANA-PERF-020` trigger 5.
- **AST / Lexical Trigger:**
  1. **Sorted table function result:** in a `FUNCTION` that is not scalar (`RETURNS TABLE (...)` or `RETURNS <table_type>`, as in `HANA-PERF-019`), either of these, when the query does not limit rows:
     - `RETURN <query>` whose outermost query has an `ORDER BY`;
     - `RETURN :<t>` whose `<t>` is a table variable as in `HANA-PERF-020` trigger 4, apart from the `RETURN` read itself;
     - `RETURN :<t>` whose `<t>` is the output of a called procedure as in `HANA-PERF-020` trigger 5, apart from the `RETURN` read itself.
     Table function calls are merged into the calling statement, and the result cannot be declared sorted, so the caller never sees this order.
  2. **Order-dependent read:** a query level `P` without an `ORDER BY` of its own that reads an ordered source and has one of these, at `P`'s own level:
     - `TOP <n>` or `LIMIT`: which rows come back is arbitrary;
     - a call of catalog role `order-sensitive-call` without an order of its own: `STRING_AGG(...)` without `ORDER BY` inside its parentheses, or `ROW_NUMBER() OVER (...)` without `ORDER BY` in the window. `OVER <window_name>` is not checked.
     The source's `ORDER BY` is then not reported by `HANA-PERF-020`.
  3. **Positional read:** a statement `<t> = <query>;` of a routine body, whose outermost query `P` has no `ORDER BY`, does not limit rows and reads an ordered source, and after it a read of `<t>` by a _fixed index_: `:<t>.<column>[<index>]` or `:<t>[<index>]`, where `<index>` is an unsigned integer literal or `RECORD_COUNT(:<t>)` alone. The rows of `<t>` stand in no defined order, so the index picks an arbitrary one. `<t>` may be a local table variable or a parameter, and all of the following hold:
     - The assignment is the only write of `<t>` in the routine (`type-rules.md` §3). A `DECLARE` with an initial value, a `CALL` argument written without `:`, a cell assignment, a DML statement on `:<t>` and the operators `:<t>.INSERT`, `UPDATE` and `DELETE` are writes too.
     - `<t>` is certainly not a sorted table variable, whose rows SAP HANA sorts by the search key at every assignment. It is certain without a declared type, for `TABLE (<columns>)` without `SEARCH KEY`, and for `<name>` or `TABLE LIKE <name>` without `SEARCH KEY` when the name stands for one table, or for one table type without a search key, of the workspace index (`searchKey`, `workspace-index.md` §1.1) or of the text (`type-rules.md` §6.4).
     - `P` is not one that returns a single row: one with an aggregate function (not followed by `OVER`) in the select list and no `GROUP BY`, or one that reads `DUMMY` alone.
     - The routine does not check for a single row: no `RECORD_COUNT(:<t>)` is followed by `= 1`, `<> 1`, `!= 1` or `> 1`.

     Only the first such read of `<t>` is reported: the reads have one cause and one fix. The source's `ORDER BY` is then not reported by `HANA-PERF-020`. A `P` that limits rows is trigger 2, whose fix also orders `<t>`.
- **Diagnostic Span & Message:**
  1. `ORDER BY`. `A table function's rows reach the caller in no order, so this ORDER BY is lost. Sort in the query that reads the function.` For the output of a called procedure, the `CALL` argument `<t>`: `A table function's rows reach the caller in no order, so the order that '<t>' receives from <callee> is lost. Sort in the query that reads the function.` (`<callee>` as in `HANA-PERF-020` message 5).
  2. `TOP`, `LIMIT`, or the function name. `<construct> depends on row order, but the ORDER BY of <source> is not kept here. Add ORDER BY to this query.` `<construct>` is `TOP`, `LIMIT`, `STRING_AGG` or `ROW_NUMBER`. `<source>` is `the subquery`, the CTE or table variable name in quotes, or for an object of another file `the view <name>` or `the function <name>`, with `<name>` as the query writes it.
  3. The read, from `:` to `]`. `<read> picks a row by its position, but the query that fills '<t>' does not keep the ORDER BY of <source>. Add ORDER BY to that query.` `<read>` is the covered text, white space collapsed; `<source>` as in message 2.
- **QuickFix** (triggers 2 and 3): `Add 'ORDER BY <items>'`, when all of the following hold:
  - `P` reads exactly one `FROM` item and has no set operator;
  - for `TOP`, `LIMIT` and a positional read: `P` has no `DISTINCT`, no `GROUP BY` and no aggregate function (not followed by `OVER`) in its select list. Such a query can sort only by what it returns, and the source's column need not be part of that;
  - each `ORDER BY` item of the source is a column name, optionally qualified (the qualifier is dropped), optionally followed by `ASC` / `DESC` and `NULLS FIRST` / `NULLS LAST`;
  - the source's select list returns that column: `*`, the bare or qualified column, or an alias of that name.

  For a view or table function of another file and a called procedure's output, the `order` of `workspace-index.md` §2.7 takes the place of the last two conditions: its `items`, or its `positions` named by the columns of their table type. A procedure of the same file gets its `order` the same way, from the body. Without either there is no fix.

  The fix inserts a space and `ORDER BY <items>` in one of these places:
  - for `TOP`, `LIMIT` or a positional read: before `P`'s `LIMIT`; without `LIMIT`, before `P`'s first `FOR`, `WITH` or `INTO` after `FROM`; otherwise at the end of `P`;
  - for `STRING_AGG`: before its `)`;
  - for `ROW_NUMBER`: before the window's `)`.

  Not preferred: the source's order may not be the one the author wanted.
  - **Before:** `SELECT TOP 1 order_id FROM (SELECT order_id, placed_at FROM orders ORDER BY placed_at DESC) AS o;`
  - **After:** `SELECT TOP 1 order_id FROM (SELECT order_id, placed_at FROM orders ORDER BY placed_at DESC) AS o ORDER BY placed_at DESC;` (`HANA-PERF-020` then reports the inner `ORDER BY`).
- **Not reported:** a `RETURN` query that limits rows; a source without `ORDER BY`; a level `P` with its own `ORDER BY`; a read of a table variable by any other index, such as a loop variable or the result of `:<t>.SEARCH(...)`, which reads every row or finds its row by value. Without the workspace index, a view, table function or procedure of another file is never an ordered source; with it, an object of the analyzed file itself is read from the file, not from the index.
- **Example** (two files):

  ```sql
  -- File 1: VIEW "app::v_recent" AS SELECT order_id, placed_at FROM orders ORDER BY placed_at DESC
  -- File 2:
  SELECT TOP 1 order_id FROM "app::v_recent";
  -- HANA-LINT-009 at TOP; QuickFix: Add 'ORDER BY placed_at DESC'

  -- in a procedure of file 2:
  lt_recent = SELECT order_id, placed_at FROM "app::v_recent";
  lv_latest = :lt_recent.order_id[1];
  -- HANA-LINT-009 at :lt_recent.order_id[1]; the QuickFix adds 'ORDER BY placed_at DESC' to the query above
  ```

---

### `HANA-LINT-011` Condition That `NULL` Keeps from Being True

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Predicates", "Comparison Predicates (ANY, SOME, and ALL)", "IN Predicate", "NULL Predicate", "Expressions" § Case Expressions, "Operators" § Logical Operators, "NULLIF Function (Miscellaneous)"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Conditionals", "While Loop"

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| A comparison returns true, false or unknown | "Comparison Predicates (ANY, SOME, and ALL)" |
| `<expression> IS [NOT] NULL` tests for `NULL`; the expression may be a scalar subquery | "NULL Predicate" |
| `NOT` of an unknown condition is unknown; `AND` with an unknown condition is never true | "Operators" |
| `=` is equivalent to `IN`, `<>` to `NOT IN` | "IN Predicate" |
| A simple `CASE` returns the value of the `WHEN` whose expression equals that of the `CASE` | "Expressions" |
| `NULLIF(a, NULL)` returns `a`: nothing equals `NULL` | "NULLIF Function (Miscellaneous)" |
| A condition of `IF` and `WHILE` is a comparison or `IS [NOT] NULL` | "Conditionals", "While Loop" |

**Read with care:** no SAP HANA topic says in words that a comparison with a `NULL` operand is unknown. The facts above imply it, and the SQL reference of the Data Lake Relational Engine (another engine; supporting evidence only) states it.

- **Severity:** `Warning`. SAP HANA accepts the condition; the mistake shows only as missing rows or a branch that never runs.
- **Trigger:** a condition that can never be true because of a literal `NULL`, also in parentheses (`= (NULL)`):

  | Form | Example | Why |
  | :--- | :--- | :--- |
  | `NULL` as a whole operand of `=`, `<>` or `!=`, on either side | `status = NULL`, `NULL <> :lv_x` | unknown for every value |
  | `NOT IN` with `NULL` in the list | `status NOT IN ('A', NULL)` | false for a value of the list, else unknown |
  | `IN` with nothing but `NULL` in the list | `status IN (NULL)` | the same as `= NULL` |
  | `WHEN NULL` of a simple `CASE` | `CASE status WHEN NULL THEN ...` | the same as `= NULL` |

- **Places.** `=` also assigns, so the rule reports a comparison and an `IN` only where the source shows a condition. Read from the operator to the left, the operand must start right after `WHERE`, `ON`, `HAVING`, `WHEN`, `IF`, `ELSEIF`, `WHILE`, `AND` or `OR`, with only `NOT` and opening parentheses between them. An operand is one or more names, literals, variables, calls, subqueries, `CASE` expressions or parentheses, joined by arithmetic operators or `||`. Two operands side by side are not one: the statement before may lack its `;`. A simple `CASE` is checked wherever it stands.
- **Static dynamic SQL** (`sql-intellisense.md` §10.5): the string of `EXEC` and `EXECUTE IMMEDIATE` is checked as SQL of its own, and the finding stands inside the literal.
- **Diagnostic Span & Message:**

  | Form | Message | Span |
  | :--- | :--- | :--- |
  | `= NULL` | `A comparison with NULL by '=' is never true, not even for NULL. Use IS NULL.` | operator and `NULL` |
  | `<> NULL`, `!= NULL` | `A comparison with NULL by '<>' is never true, whatever the value. Use IS NOT NULL.` (the operator as written) | operator and `NULL` |
  | `NOT IN` | `NOT IN is never true when the list holds NULL. Remove NULL from the list.` | the first `NULL` |
  | `NOT IN` with only `NULL` | `NOT IN (NULL) is never true. Use IS NOT NULL.` | the first `NULL` |
  | `IN` | `IN (NULL) is never true, not even for NULL. Use IS NULL.` | the first `NULL` |
  | `WHEN NULL` | `WHEN NULL never matches: a simple CASE compares by '=', which is never true for NULL. Use CASE WHEN ... IS NULL.` | the `NULL` |

- **QuickFix** (preferred):

  | Form | Title | Edit |
  | :--- | :--- | :--- |
  | `=`, `<>`, `!=` | `Replace with IS NULL`, `Replace with IS NOT NULL` | `status = NULL` → `status IS NULL`; `NULL = status` → `status IS NULL` |
  | `IN`, `NOT IN` with only `NULL` | the same | `status NOT IN (NULL)` → `status IS NOT NULL` |
  | `NOT IN` | `Remove NULL from the list` | `status NOT IN ('A', NULL)` → `status NOT IN ('A')`, which leaves out the rows without a value too, since `NOT IN` is unknown for them |
  | `WHEN NULL` | `Rewrite as CASE WHEN ... IS NULL` | `CASE status WHEN NULL THEN 0 WHEN 'A' THEN 1 END` → `CASE WHEN status IS NULL THEN 0 WHEN status = 'A' THEN 1 END` |

  No fix when a comment stands in the text that the edit replaces. The `CASE` fix repeats the expression, so with more than one `WHEN` it is offered only for a name or a variable: a call could return another value each time.
- **Not reported:**
  - assignments and other uses of `=`: the `SET` list of `UPDATE`, `UPSERT` and `MERGE`, `lv = NULL` and `lv := NULL` in SQLScript, `DECLARE lv INTEGER = NULL`, `DEFAULT NULL`, named arguments (`=>`), `VALUES`, `SET <variable> = NULL`;
  - `DECLARE lv INTEGER NOT NULL = 5`: the `NOT NULL` belongs to the type;
  - `status IN ('A', NULL)`: the other values still match;
  - `NULL` as part of an operand (`= NULL || 'x'`, `= CAST(NULL AS DATE)`), in a row of values (`(a, b) = (1, NULL)`) or after `ANY`, `SOME` or `ALL`;
  - `<`, `>`, `<=`, `>=`, `LIKE` and `BETWEEN` with `NULL`: never true either, but `IS NULL` is not what they stand for;
  - `CHECK` constraints: the guides do not say what an unknown condition does to a row;
  - a variable that is always `NULL` (`= :lv_x`): `HANA-LINT-004`;
  - CDS views (`.hdbdd`, `.hdbcds`), and dynamic SQL that is no static string.

```sql
SELECT id FROM parcels WHERE delivered_on = NULL;             -- HANA-LINT-011, fix: IS NULL
SELECT id FROM parcels WHERE NOT (zone <> NULL);              -- HANA-LINT-011, fix: IS NOT NULL
SELECT id FROM parcels WHERE zone NOT IN ('N', NULL);         -- HANA-LINT-011, fix: NOT IN ('N')
SELECT CASE zone WHEN NULL THEN 'none' ELSE zone END FROM parcels;  -- HANA-LINT-011
UPDATE parcels SET zone = NULL WHERE id = 7;                  -- no finding: an assignment

IF :lv_zone = NULL THEN                                       -- HANA-LINT-011, fix: IS NULL
  lv_zone = NULL;                                             -- no finding: an assignment
END IF;
```

### `HANA-LINT-012` `UPDATE` or `DELETE` Without `WHERE`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "UPDATE Statement (Data Manipulation)", "DELETE Statement (Data Manipulation)", "TRUNCATE TABLE Statement (Data Manipulation)"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQL DML Statements on Table Variables"

An `UPDATE` or `DELETE` without `WHERE` reaches every row of its table. A staging table is emptied this way on purpose, but a condition that was forgotten or commented out looks the same.

- **Severity:** `Hint`. **Default:** off (`rule-suppression.md` §2): the statement is valid and often meant. `"hanasql.analyze.rules": { "HANA-LINT-012": "hint" }` (or any severity) turns it on.
- **Trigger:** one of these statements, in a script, a routine body or the action of an exception handler:

  | Statement | Reported when |
  | :--- | :--- |
  | `DELETE FROM <table> [[AS] <alias>]` | nothing follows, or only `WITH HINT (...)` |
  | `UPDATE <table> [[AS] <alias>] SET ...` | no `WHERE` of its own follows. A `WHERE` in a subquery of the `SET` list only chooses the value: the rows without a match are set to `NULL`. |
  | `UPDATE ... FROM <tables>` `[XSC]` `[XSA]` `[HDI]` | the same, and no join of the `FROM` clause has a condition (`ON`); that of an outer join counts, too |

- **Static dynamic SQL** (`sql-intellisense.md` §10.5): the string of `EXEC` and `EXECUTE IMMEDIATE` is checked as SQL of its own, and the finding stands inside the literal.
- **Diagnostic Span & Message:** from the keyword to the end of the table name.
  - `UPDATE without WHERE changes every row of the table. Add a WHERE clause unless this is intended.`
  - `DELETE without WHERE deletes every row of the table. Add a WHERE clause unless this is intended.`
- **QuickFix:** none. The missing condition is the author's to write. `TRUNCATE TABLE` is no replacement for a `DELETE`: it cannot be rolled back, and outside of SQLScript it usually commits the transaction. A comment (`rule-suppression.md` §3) keeps a single intended statement silent.
- **Not reported:**
  - a statement that another clause limits: `UPDATE TOP <n>`, `PARTITION (<n>)`, `FOR PORTION OF APPLICATION_TIME`;
  - local temporary tables (`#t`), also through an alias of the `FROM` clause: their rows belong to one session, which often empties them before it fills them again;
  - table variables: `UPDATE :lt`, `DELETE FROM :lt`, `:lt.DELETE()`;
  - `TRUNCATE TABLE`, which has no `WHERE`, and `DELETE HISTORY` `[XSC]` `[XSA]` `[HDI]`, which removes old versions of rows;
  - the `UPDATE` and `DELETE` of a `MERGE INTO`, whose `ON` chooses the rows;
  - `EXPLAIN PLAN FOR` a statement, which does not run it;
  - a statement that does not read: a misspelled `WHERE`, a parenthesis that is not closed, a missing `;` before the next statement, other words after the table of a `DELETE`;
  - dynamic SQL that is no static string, and SQL in XSJS strings.

```sql
DELETE FROM parcel_staging;                          -- HANA-LINT-012, when turned on
UPDATE parcels SET zone = 'N';                       -- HANA-LINT-012, when turned on
UPDATE parcels SET zone = (SELECT z.code FROM zones AS z WHERE z.id = parcels.zone_id);  -- HANA-LINT-012: every parcel gets a value
UPDATE parcels SET zone = 'N' WHERE id = 7;          -- no finding
UPDATE TOP 1000 parcels SET zone = 'N';              -- no finding: at most 1000 rows
DELETE FROM #parcels;                                -- no finding: a local temporary table
```

---

## 5. Official SAP SQLScript Code Analyzer Reference Mapping

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Code Analyzer", "Limitations in the SQLScript Code Analyzer"

| Official SAP Rule Name | Category | Coverage Status in Phase 3 |
| :--- | :--- | :--- |
| `UNCHECKED_SQL_INJECTION_SAFETY` | `SECURITY` | `HANA-SEC-001`, `HANA-SEC-002`, `HANA-SEC-005` |
| `USE_OF_DYNAMIC_SQL` | `PERFORMANCE` | `HANA-SEC-001`, `HANA-SEC-003`, `HANA-PERF-006` |
| `USE_OF_CE_FUNCTIONS` | `PERFORMANCE` | `HANA-PERF-001`, `HANA-PERF-002` (with QuickFix) |
| `DML_STATEMENTS_IN_LOOPS` | `PERFORMANCE` | `HANA-PERF-005` |
| `USE_OF_DDL_STATEMENT` | `INFORMATION` | `HANA-PERF-006` |
| `USE_OF_WITH_HINT_CLAUSE` | `INFORMATION` | `HANA-PERF-006` |
| `ROW_COUNT_AFTER_SELECT` | `BEHAVIOR` | `HANA-LINT-002` |
| `ROW_COUNT_AFTER_DYNAMIC_SQL` | `BEHAVIOR` | `HANA-LINT-002` |
| `USE_OF_SELECT_IN_SCALAR_UDF` | `PERFORMANCE` | `HANA-PERF-019` |
| `COMMIT_OR_ROLLBACK_IN_DYNAMIC_SQL` | `STYLE` | Covered if dynamic string matches `COMMIT`/`ROLLBACK` |
| `UNNECESSARY_VARIABLE` | `CONSISTENCY` | `HANA-LINT-005` (never-referenced variables), `HANA-LINT-006` (never-referenced parameters); the data-flow part is deferred to the Phase 3.2 dataflow analyzer |
| `UNUSED_VARIABLE_VALUE` | `CONSISTENCY` | Deferred to Phase 3.2 dataflow analyzer (an assigned value that no later statement reads) |
| `USE_OF_UNASSIGNED_SCALAR_VARIABLE` | `CONSISTENCY` | `HANA-LINT-004` (never-assigned subset); branch-sensitive cases deferred to Phase 3.2 |
| `SINGLE_SPACE_LITERAL` | `CONSISTENCY` | Covered by SQL literal checks |
| `USE_OF_SET_SESSION_VARIABLE` | `INFORMATION` | Deferred |
| `OUTPUT_LENGTH_VIOLATION` | `CONSISTENCY` | Deferred: needs the declared lengths of output columns and of nested procedures and functions, which the offline analyzer does not resolve |

The categories `USE_OF_DYNAMIC_SQL`, `USE_OF_SELECT_IN_SCALAR_UDF` and `COMMIT_OR_ROLLBACK_IN_DYNAMIC_SQL` follow the rule table of the SQLScript Reference; the `USE_OF_DDL_STATEMENT`, `USE_OF_WITH_HINT_CLAUSE`, `ROW_COUNT_AFTER_*` and `USE_OF_SET_SESSION_VARIABLE` rows followed later. Every SAP ID the analyzer reports ends in its category from this table. Suppressions match the rule name only, so a pragma that still names an earlier category (`SAP.USE_OF_DYNAMIC_SQL.SECURITY`) keeps working.

---

## 6. Calculation View Performance Rules (`HANA-PERF-101` – `HANA-PERF-108`)

> Source: SAP HANA Performance Guide for Developers, "Optimization Features in Calculation Views", "Condensed Performance Suggestions"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Analytical Model Health Check", "Condensed Performance Suggestions"

Target: `.hdbcalculationview` `[XSA]` `[HDI]` `[CLOUD]` and `.calculationview` `[XSC]`. The XS Advanced Migration Guide gives both suffixes the same XML (`artifacts/calculationview-schema.md` §6), so rules on shared XML (`HANA-PERF-101` – `105`) run on both. Rules on options that only the XS Advanced modelers offer (`106` – `108`) run on `.hdbcalculationview`, or on a `.calculationview` when the target platform set has no `xsc` (`sql-intellisense.md` §11.4).

The procedure `CHECK_ANALYTICAL_MODEL` checks a deployed view at run time. Its check names appear in the _Official SAP Rule ID_ column of §1. Its checks `checkJoinReferentialIntegrity` (could an inner join be referential), `checkDynamicJoin`, `checkEnforceSQLExecution` and `checkScenarioResultCacheability` depend on data or on the queries that reach the view, and have no offline rule (§8).

### 6.1 XML attribute names `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP-samples/hana-cloud-learning @ 5777313d3045 (GitHub): `calculationViewTraining/modellingExercises/db/src/optimizeJoinColumns/solution/optimizeJoinColumnExample.hdbcalculationview`; `CV_2026_QRC1_Selected_Calculation_View_Modeling_Features/db/src/visualizationOfFilterBlocker/vOFB_cv.hdbcalculationview`; `CV_2025_QRC3_Selected_Calculation_View_Modeling_Features/db/src/semijoin/sJ_cv.hdbcalculationview`; and the other 168 `.hdbcalculationview` files of that commit (values counted)
> Source: SAP-samples/hana-shine-xsa @ 0cfd539e629e (GitHub): `core-db/src/models/SALES_ORDER_RANKING.hdbcalculationview`

The guides name the modeler options but never print their XML. The SAP sample repositories (tier 3, `SPEC_RULES.md` §1 rule 8) do. All files use `schemaVersion="3.0"`.

<!-- wording: facts -->
| Modeler option | Element | Attribute | Values seen | Absent means |
| :--- | :--- | :--- | :--- | :--- |
| Join type | `calculationView xsi:type="Calculation:JoinView"` | `joinType` | `inner`, `leftOuter`, `rightOuter`, `referential`, `semi` | — |
| Cardinality | `calculationView xsi:type="Calculation:JoinView"` | `cardinality` | `C1_1`, `C1_N`, `CN_1`, `CN_N` | not set (a `referential` join without it is in the samples) |
| Optimize Join Columns | `calculationView xsi:type="Calculation:JoinView"` | `optimizeJoinColumns` | `true`, `false` | not set |
| Dynamic Join | `calculationView xsi:type="Calculation:JoinView"` | `dynamic` | `true`, `false` | not set |
| Join attributes | child `joinAttribute` of a join node | `name` | an output column id of the join node | — |
| Star join to a shared dimension | `logicalModel/sharedDimensions/logicalJoin/properties` | `cardinality`, `joinType`, `joinOperator` | `CN_1`, `CN_N`; `leftOuter`; `Equal` | — |
| Allow Filter Push Down | `calculationView xsi:type="Calculation:RankView"`, `calculationView xsi:type="Calculation:WindowFunctionView"` | `allowFilterPushdown` | `true`, `false` | not set (blocked) |
| Ignore Multiple Outputs for Filter | any `calculationView` | `ignoreMultipleOutputsForFilter` | `true`, `false` | not set |
| Node filter | child `filter` of a `calculationView` (text is the expression), language in the node's `filterExpressionLanguage` | — | `SQL`, `COLUMN_ENGINE` (hana-xsa-opensap-hana7) | — |
| Calculated column | `calculatedViewAttributes/calculatedViewAttribute` with child `formula` | `expressionLanguage` | `SQL`, `COLUMN_ENGINE` (hana-shine-xsa) | — |
| Measure in a node | `viewAttribute` | `aggregationType` | `sum`, `max`, … | the column is an attribute |
| Execute in SQL Engine | root `Calculation:scenario` | `enforceSqlExecution` | `true`, `false` | — |
| Execution hints | root child `executionHints` | `name`, `value` | for example `instantiate_rank_node_as_window_function` = `1` | — |

Cardinality `C<l>_<r>`: `<l>` is the number of matching rows each right row can have on the left, `<r>` the number each left row can have on the right, `N` meaning any number (Performance Guide §7.2 notation `1..n` = `C1_N`). `[XSC]` `.calculationview` files of the repository use the same names for the join attributes (`samples/xs-classic/CV_ORDER_STAR.calculationview`).

### `HANA-PERF-101` Join Without Cardinality

> Source: SAP HANA Performance Guide for Developers, "Setting Join Cardinality", "Join Cardinality", "Analytical Model Health Check"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Setting Join Cardinality"

- **Severity:** `Information`
- **AST / Lexical Trigger:** a `Calculation:JoinView` node without a non-empty `cardinality`, or a star join `logicalJoin/properties` element without one.
- **Rationale:** with a cardinality of `..1` toward an input that the query does not read, the optimizer can drop the join (join pruning). It trusts the setting without a run-time check, so a cardinality lower than the data's changes measures.
- **Diagnostic Span & Message:** the node `id` value (join node) or the `properties` tag (star join).
  - `Join node '<id>' has no cardinality. Set the cardinality that the data guarantees so the optimizer can prune the join.`
  - `Star join to '<associatedObjectUri>' has no cardinality. Set the cardinality that the data guarantees so the optimizer can prune the join.`
- **QuickFix:** none (only the data decides the value; the modeler proposes one from the current data).

### `HANA-PERF-102` Prunable Join Without _Optimize Join Columns_

> Source: SAP HANA Performance Guide for Developers, "Optimizing Join Columns", "Optimize Join Columns Option", "Prerequisites for Pruning Join Columns"

- **Severity:** `Hint`
- **AST / Lexical Trigger:** a `Calculation:JoinView` with `optimizeJoinColumns` not `true`, where a join partner can be pruned:

  | `joinType` | `cardinality` |
  | :--- | :--- |
  | `leftOuter` | `CN_1`, `C1_1` (right side `..1`) |
  | `rightOuter` | `C1_N`, `C1_1` (left side `1..`) |
  | `referential` | `CN_1`, `C1_N`, `C1_1` |

  `inner` joins and `CN_N` never qualify. Text joins are pruned like left outer joins, but their `joinType` value is not in the samples and is not checked.
- **Rationale:** by default every join column stays in the aggregation level even when the query does not request it. With the option set, the join column is dropped when only one partner's fields are requested, so rows aggregate earlier. A wrong cardinality then gives wrong results, and aggregations that depend on the level (such as `MAX`) can change with the requested fields.
- **Diagnostic Span & Message:** the node `id` value. `Join node '<id>' (<joinType>, <cardinality>) could prune its join columns, but Optimize Join Columns is not set.`
- **QuickFix:** `Set optimizeJoinColumns="true"` (not preferred, see the rationale): sets the attribute value, or inserts ` optimizeJoinColumns="true"` at the end of the start tag.

### `HANA-PERF-103` Calculated Attribute or Measure as Join Attribute

> Source: SAP HANA Performance Guide for Developers, "Condensed Performance Suggestions" § Calculated attributes in join conditions, § Measures in join conditions

- **Severity:** `Information`
- **AST / Lexical Trigger:** a `joinAttribute name="<c>"` of a `Calculation:JoinView` where `<c>`:
  - is a `calculatedViewAttribute` of the join node; or
  - is a `viewAttribute` of the join node with `aggregationType` (a measure); or
  - is mapped (`<mapping target="<c>" source="<s>"/>` in an `<input>`) from a column `<s>` that the input node defines as a `calculatedViewAttribute` or as a `viewAttribute` with `aggregationType`.
- **Diagnostic Span & Message:** the `name` value. `Join node '<id>' joins on <calculated attribute|measure> '<c>'. This blocks join optimizations; join on stored attribute columns.`
- **QuickFix:** none.

### `HANA-PERF-104` Calculated Attribute or Measure in a Node Filter

> Source: SAP HANA Performance Guide for Developers, "Condensed Performance Suggestions" § Calculated attributes in filter expressions, § Measures in filter expressions

- **Severity:** `Information`
- **AST / Lexical Trigger:** the text of a node's `<filter>` (XML entities decoded) names a quoted column `"<c>"` that the same node defines as a `calculatedViewAttribute`, or as a `viewAttribute` with `aggregationType`. One diagnostic per column.
- **Diagnostic Span & Message:** the `<filter>` element. `Filter of node '<id>' uses <calculated attribute|measure> '<c>', which keeps the filter from being pushed down.`
- **QuickFix:** none.

### `HANA-PERF-105` Column Conversion in a Node Filter

> Source: SAP HANA Performance Guide for Developers, "Condensed Performance Suggestions" § Data type conversion in filters

- **Severity:** `Information`
- **AST / Lexical Trigger:** the `<filter>` text contains `<fn>( "<c>"` (case-insensitive) with `<fn>` in `CONVERSION_FUNCTIONS` (catalog category `conversion`, including `CAST`).
- **Diagnostic Span & Message:** the `<filter>` element. `Filter of node '<id>' converts column '<c>' with <FN>. Convert the compared value instead of the column.`
- **QuickFix:** none.

### `HANA-PERF-106` Rank or Window Function Node Blocks a Filter Above It

> Source: SAP HANA Performance Guide for Developers, "Push Down Filters in Rank Nodes"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Pushing Down Filters", "Example: Push Down Filters in Rank or Window Function Nodes"

- **Severity:** `Information`
- **Platform Scope:** `[XSA]` `[HDI]` `[CLOUD]`
- **AST / Lexical Trigger:** a `Calculation:RankView` or `Calculation:WindowFunctionView` without `allowFilterPushdown="true"`, and a node that consumes it directly or through other nodes has a `<filter>`.
- **Rationale:** rank and window function nodes never push filters down by default, since filtering before or after them gives different rows or values. The option is correct only where both give the same result (for example a filter on a partition column).
- **Diagnostic Span & Message:** the `id` value of the node. `Rank node '<id>' does not pass the filter of node '<consumer>' down (Allow Filter Push Down is not set); the rank reads all rows below it.` For a window function node: `Window function node '<id>' … the window function reads all rows below it.`
- **QuickFix:** none (semantic decision).

### `HANA-PERF-107` Node With Several Consumers Blocks a Filter

> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Pushing Down Filters", "Example: Ignore Multiple Outputs"
> Source: SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, "Filter Output of View Nodes"

- **Severity:** `Information`
- **Platform Scope:** `[XSA]` `[HDI]` `[CLOUD]`
- **AST / Lexical Trigger:** a `calculationView` that two or more other nodes name in an `<input node>`, without `ignoreMultipleOutputsForFilter="true"`, where one of those consumers has a `<filter>`.
- **Rationale:** a filter of one consumer is not pushed into a shared node, since it would also remove rows from the other consumer. The option pushes it anyway and changes the other consumer's result.
- **Diagnostic Span & Message:** the shared node `id` value. `Node '<id>' feeds <n> nodes, so the filter of node '<consumer>' stays above it (Ignore Multiple Outputs for Filter is not set).`
- **QuickFix:** none (semantic decision).

### `HANA-PERF-108` Column Engine Expression Language

> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Analytical Model Health Check" § Listing the Checks (`checkExpressions`)
> Source: SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, "Filter Output of View Nodes"
> Source: SAP HANA Cloud Migration Guide, "Design-time Content Compatibility"

- **Severity:** `Information`
- **Platform Scope:** `[XSA]` `[HDI]` `[CLOUD]` (the check is in the CLOUD-ready category)
- **AST / Lexical Trigger:** an element with `expressionLanguage="COLUMN_ENGINE"`, or a `calculationView` with `filterExpressionLanguage="COLUMN_ENGINE"` and a `<filter>` child that has text. The modeler can leave the language on a node without a filter: no finding.
- **Diagnostic Span & Message:** the attribute value. `'<id>' uses the column engine expression language. SQL expressions (expressionLanguage="SQL") are optimized better and are the SAP HANA Cloud default.` For a filter: `Filter of node '<id>' uses the column engine expression language. SQL expressions (filterExpressionLanguage="SQL") are optimized better and are the SAP HANA Cloud default.`
- **QuickFix:** none (the expression has to be rewritten in SQL).

---

## 7. Optimizer Hints

> Source: SAP HANA Performance Guide for Developers, "Using Hints to Alter a Query Plan" … "Using ALTER SYSTEM to Pin Hints to Problematic Queries"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Using Hints to Alter a Query Plan" … "Using ALTER SYSTEM to Pin Hints to Problematic Queries"

A hint is written `WITH HINT (<hint> [, ...])` at the end of a query, or pinned with `ALTER SYSTEM ADD STATEMENT HINT (<hint>) FOR <statement>`. Each hint below has a `NO_<hint>` form that blocks the change. The analyzer reports every `WITH HINT` as `HANA-PERF-006` (`USE_OF_WITH_HINT_CLAUSE`); this table documents what each hint does for hover text and reviews.

### 7.1 Plan transformations (from the `Before` / `After` diagrams)

> Source: SAP HANA Performance Guide for Developers, "Changing Query Transformation", figure, loiof43b6ea271c54ae88887141783ff6dee_LowRes.png (108 `GROUPING_SIMPLIFICATION`)
> Source: SAP HANA Performance Guide for Developers, "Changing Query Transformation", figure, loio5c7d0b3607a940e4a069bf6a003cf061_LowRes.png (108 `GROUPING_REMOVAL`)
> Source: SAP HANA Performance Guide for Developers, "Changing Operator Order", figure, loio1dadd6b88a7d40a58197afc7bc928c66_LowRes.png (109 `AGGR_THRU_JOIN`)
> Source: SAP HANA Performance Guide for Developers, "Changing Operator Order", figure, loiobcfdcca213a54d07aebbf6b933111e7b_LowRes.png (109 `PREAGGR_BEFORE_JOIN`)
> Source: SAP HANA Performance Guide for Developers, "Changing Operator Order", figure, loio4fb7fc575c50447b848cc2ca4c7e6c74_LowRes.png (109 `FILTER_THRU_JOIN`)
> Source: SAP HANA Performance Guide for Developers, "Choosing Preferred Algorithms", figure, loio2cb801bcb0754774bf3d6ea1a498eaac_LowRes.png (110 `CS_JOIN`)
> Source: SAP HANA Performance Guide for Developers, "Choosing Preferred Algorithms", figure, loioa54b7c6724e345249b56408d081e8aa5_LowRes.png (110 `CS_ORDERBY`)
> Source: SAP HANA Performance Guide for Developers, "Choosing Preferred Algorithms", figure, loio6b7b4c385dd04b25a54faf2697761eda_LowRes.png (110 `RANGE_JOIN`)

The topics show each hint only as a pair of plan-graph screenshots. Read from the diagrams (operator names as the plan visualizer prints them):

| Hint | Group | Plan before | Plan after | Effect |
| :--- | :--- | :--- | :--- | :--- |
| `GROUPING_SIMPLIFICATION` | query transformation | `Aggregation` grouping by a key column and by further columns of the same table that the key determines (7 grouping columns) | `Aggregation` grouping only by the key column and the columns from other tables (2 grouping columns) | Drops grouping columns that a key functionally determines |
| `GROUPING_REMOVAL` | query transformation | `Filter` (join condition of a semi-join) above `Distinct` above `Filter` (`LIKE` on the input) | the same plan without the `Distinct` | Removes a duplicate elimination whose result is only probed for existence |
| `AGGR_THRU_JOIN` | operator order | `Aggregation` above an inner `Hash Join` | `Aggregation` below the `Hash Join`, on one input | Moves an aggregation through a join to its input |
| `PREAGGR_BEFORE_JOIN` | operator order | inner `Hash Join` reading both row tables directly | a `Distinct` (pre-aggregation) on one input before the `Hash Join`; that input shrinks (5 → 2 rows) | Adds a pre-aggregation under the join and keeps the aggregation above |
| `FILTER_THRU_JOIN` | operator order | `Filter` (comparison with a subquery minimum) above an inner `Hash Join` | the `Filter` below the `Hash Join`, on one input; the join input shrinks | Pushes a filter through a join |
| `CS_JOIN` | algorithm | row engine `Nested Loop Join (inner)` over two `Column Table` scans | one `Column Search` (join over 2 tables) | Runs the join in the column engine |
| `CS_ORDERBY` | algorithm | row engine `Order By` above a `Column Search` | the sort is part of the `Column Search`; no separate `Order By` | Runs the sort in the column engine |
| `RANGE_JOIN` | algorithm | a `Column Search` joining 2 tables on a `>` predicate | a row engine `Range Join (inner)` over two single-table `Column Search` inputs | Uses the range join algorithm for a non-equality join predicate |

**Rules from the diagrams.** A diagram becomes a rule when the statement itself shows the plan before the change and a better way to write it.

| Hint | Rule or reason |
| :--- | :--- |
| `GROUPING_REMOVAL` | `HANA-PERF-028`: the `DISTINCT` can be left out of the statement |
| `RANGE_JOIN` | `HANA-PERF-027`: no equality relates the tables |
| `GROUPING_SIMPLIFICATION` | None: SAP HANA rejects a selected column that is neither grouped nor aggregated (`HANA-LINT-419`), so the statement has to name the columns that the key determines |
| `AGGR_THRU_JOIN`, `PREAGGR_BEFORE_JOIN`, `FILTER_THRU_JOIN` | None: which order is faster depends on the row counts, and the optimizer chooses it for each statement |
| `CS_JOIN`, `CS_ORDERBY` | None: the statement does not show the engine of an operator. The conditions that keep a join out of the column engine are `HANA-PERF-011`, `012`, `025`, `026` and `027` |

### 7.2 Other hints the SQL tuning guidelines name

| Hint | Effect | Topic |
| :--- | :--- | :--- |
| `USE_OLAP_PLAN` / `NO_USE_OLAP_PLAN` (generally `USE_<engine>_PLAN` / `NO_USE_<engine>_PLAN`) | Prefer or avoid one execution engine (join, OLAP, HEX or ESX engine); without effect when the query cannot run in that engine | 107 |
| `CS_EXPR_JOIN` / `NO_CS_EXPR_JOIN` | Prefer or avoid computing a calculated join predicate in the column engine (`HANA-PERF-012`) | 096 |
| `CYCLIC_JOIN` / `NO_CYCLIC_JOIN` | Keep a cyclic inner join, or break it into two column searches | 098 |
| `OPTIMIZE_METAMODEL` / `NO_OPTIMIZE_METAMODEL` | Build, or avoid building, a concatenated attribute for a multi-column join at query time. In the Platform edition only (§9) | 105 |
| `NO_INLINE` | Keep a SQLScript statement out of the combined query the SQLScript optimizer builds | 134 |
| `NO_CALC_VIEW_UNFOLDING` | Do not unfold a calculation view into SQL (also an execution hint `no_calc_view_unfolding` = `1`, or the `indexserver.ini` parameter `[calcengine] no_calc_view_unfolding`) | 210 |
| `RESULT_CACHE_BEFORE_ANALYTIC_PRIVILEGE` | Build a view's static cache before analytic privileges of underlying views apply; the privilege is checked when the cache is read | 220 |
| `IGNORE_PLAN_CACHE` | Compile the statement although a plan cache entry exists, and add no entry; `HANA-PERF-006` gives it its own message | Troubleshooting Guide, "A Statement is Sometimes Slow and Sometimes Fast" |
| `RESULT_CACHE`, `RESULT_CACHE_MAX_LAG(<seconds>)`, `RESULT_CACHE_NON_TRANSACTIONAL`, `RESULT_CACHE_NO_REFRESH` | Read a view's static result cache (off without a hint), with a retention period, across joins and unions, or without a refresh | Troubleshooting Guide, "Static Result Cache" |

---

## 8. Guideline Coverage

Every guideline of the two Performance Guides that can be read from source text maps to a rule. The others need data, statistics, the deployed catalog, or the queries that reach a view, and are listed with the reason.

| Guideline (Platform topic / Cloud topic) | Rule or reason |
| :--- | :--- |
| Table type | `HANA-PERF-014` |
| Indexes, partitioning, delta and main storage, denormalization | Not checked: depend on data volume and access patterns |
| Typed columns; `NVARCHAR(<n>)` / `BINARY(<n>)` instead of `NCLOB` / `BLOB` up to 5000 | Not checked: whether a value fits needs the data. Conversions in predicates: `HANA-PERF-013` |
| Implicit type casting | Explicit conversion of the column: `HANA-PERF-013`. Conversion that the types of the two sides cause: `HANA-PERF-024` |
| Non-equijoin or `OR` in outer joins | `HANA-PERF-011` |
| Calculated join predicates, parameters, several tables | `HANA-PERF-012` |
| Rearranging join predicates | `HANA-PERF-012` (filter form, qualified columns); `HANA-PERF-023` when no condition relates the tables at all, `HANA-PERF-027` when only a range does |
| Cyclic joins | `HANA-PERF-026` with an outer join. A cycle of inner joins is a choice of the optimizer by cost |
| Multi-table filter or constant projection in a subquery below an outer join | `HANA-PERF-025` (derived tables) |
| Disjunctive `EXISTS` / `IN` | `HANA-PERF-009` |
| Duplicate elimination without effect | `HANA-PERF-028` (`EXISTS` / `IN`) |
| `NOT IN` | `HANA-PERF-008` |
| Set operations | `HANA-PERF-010` (`UNION` only) |
| Multiple-column joins | Not checked: the concatenated index is a schema decision |
| Hints | §7; `WITH HINT` reported by `HANA-PERF-006` |
| Case studies: inner joins that multiply small inputs into a large intermediate result | `HANA-PERF-023` (no condition relates the sides). Joins that relate the sides but still multiply rows need data. Platform guide only |
| HEX memory, read-enabled replicas | Not checked: system configuration (`[CLOUD]` only) |
| Reduce complexity and dependencies; `NO_INLINE` | Not checked: no static threshold |
| SQLScript optimizer: inlining and procedure flattening | `HANA-PERF-020`, `HANA-LINT-009`: an `ORDER BY` that merging turns into an inner sort |
| Cursors | `HANA-PERF-003` |
| `IS_EMPTY`, `RECORD_COUNT` | `HANA-PERF-007` |
| Index-based cell access | `HANA-PERF-016` |
| Row `UPDATE` operator of table variables | `HANA-PERF-029` |
| `SEARCH`, row `DELETE` operator of table variables | Not checked: the slower forms (a loop that compares cells, a `ROW_NUMBER` copy) have no reliable token pattern |
| `INSERT` of table variables | `HANA-PERF-015` |
| Skipping expensive queries | Not checked: needs to know which query is expensive |
| Dynamic SQL, `INTO` / `USING` | `HANA-PERF-006`, `HANA-SEC-001` / `002` |
| `MAP_MERGE` / `MAP_REDUCE` | `HANA-PERF-015` names `MAP_MERGE` |
| Row-based to set-based | `HANA-PERF-003`, `HANA-PERF-005`, `HANA-PERF-030`; in XSJS `HANA-PERF-202`, `HANA-PERF-203` |
| Busy waiting | `HANA-PERF-017` |
| Named parameters, container signature | `HANA-PERF-018` |
| Colon for reads | Not checked: output parameters need the callee's signature (`HANA-PERF-018`) |
| No data found | `HANA-LINT-003` |
| Join cardinality | `HANA-PERF-101` |
| Optimize join columns | `HANA-PERF-102` |
| Dynamic joins | Not checked (`checkDynamicJoin`): whether results may change with the requested fields is a modeling decision |
| Greedy join pruning | Not checked: `[CLOUD]` modeling option without a wrong default |
| Union pruning, parallelization, currency conversion | Not checked: need the pruning table, partitions or data |
| Execute in SQL engine, unfolding | Not checked (`checkEnforceSQLExecution`): useful mainly for the topmost views that MDS clients query, which the view file does not tell |
| Filter push-down in rank and window function nodes | `HANA-PERF-106` |
| Ignore multiple outputs | `HANA-PERF-107` (the option is also in the SPS 08 Web IDE modeler) |
| Filter mapping | Not checked: needs the columns the queries filter on |
| Static cache and its prerequisites | Not checked: cacheability (deterministic analytic privileges, privileges on underlying views, granularity tracking) needs the deployed views |
| Analytical model health check | §6 maps its checks |
| Condensed suggestions | `HANA-PERF-101` – `105`; partition criteria of joined tables need the table definitions |
| Long build times | Not checked: the `SQL ACCESS ONLY` advice depends on front ends (`artifacts/calculationview-schema.md` §6.3) |
| MDS query performance, cube cache | Not checked: run time only |

### 8.1 Troubleshooting and Data Lake guides

> Source: SAP HANA Troubleshooting and Performance Analysis Guide (2.0 SPS 08, build 1211)
> Source: SAP HANA Cloud, SAP HANA Database Troubleshooting Guide (QRC 3/2026)
> Source: SAP HANA Cloud, Data Lake Performance and Tuning for Data Lake Relational Engine (Basics), (Monitoring Views) (QRC 3/2026)

Every topic of the Platform guide was checked for advice on statements, procedures, views or models, and the topics with such advice were read in full; the Cloud guide was compared with it topic by topic. Most of both guides is run-time diagnosis: traces, the plan cache, monitoring views, alerts, memory, CPU, disk, locks and configuration. A source file cannot show any of that, so those chapters are summarized in single rows below. Outcomes: **rule** (new or refined), **covered** (an existing rule already checks it), **not checkable** (with the reason).

| Topic (Platform guide; Cloud differences in the last column) | Advice that concerns source code | Outcome |
| :--- | :--- | :--- |
| Optimization of Critical SQL Statements | Indexes on often-queried non-key columns, native models, procedures, AFL, scaling | Not checkable: needs the query workload, data volume and hardware |
| Outlier Queries | Load, delta merges, column unloads, savepoints | Not checkable: run time |
| Data Manipulation Language (DML) Statements | Lock waits in the plan cache | Not checkable: run time |
| Native HANA Models | Replace Analytic and Attribute Views with graphical calculation views; join cardinality, optimize join columns | Covered: `HANA-MIG-*` (`.analyticview` / `.attributeview` → `.hdbcalculationview`, `migration-xsc-to-hdi.md`), `HANA-PERF-101`, `HANA-PERF-102` |
| Developing Procedures | Use procedures for data-intensive logic; follow the SQLScript best practices | Covered by §3 and §4 as a whole; no single pattern of its own |
| Application Function Library (AFL), Aspects of Scalability | Installation, roles, partitioning, hardware | Not checkable: system setup |
| Further Recommendations | Version space reclaim for long transactions; dynamic joins for multi-column joins; delta merge after loading text-indexed tables; `IMPORT FROM` with `THREADS` and `BATCH`, `TABLE LOCK` for initial loads | **Rule** `HANA-PERF-021` for `THREADS` / `BATCH`. Dynamic joins: not checked, as in §8 (a modeling decision). `TABLE LOCK`: not checked, it suits initial loads only, which the file does not tell. The rest is administration |
| Statement Performance Analysis | Do not leave the ESX or HEX engine off; engine hints | **Rule** `HANA-PERF-022`. Hints: §7.2 (`USE_<engine>_PLAN`). Not in the Cloud guide |
| A Statement is Sometimes Slow and Sometimes Fast | `WITH HINT (IGNORE_PLAN_CACHE)` to measure compile time; plan stability | **Rule** (refined): `HANA-PERF-006` message for `IGNORE_PLAN_CACHE`. Plan stability: run time |
| Slow Select for all Entries (FAE) Query | No `<` / `>` filters in an FAE query; concatenated indexes | Not checkable: FAE is ABAP Open SQL, which the extension does not analyze |
| All Statements Accessing a Specific Table are Slow; MVCC; Blocked Transactions | Commit early, close cursors, avoid long transactions | Not checkable: transaction length is run time. `HANA-PERF-003` already reports cursor loops |
| Out of Memory Caused by Continuously Increased Memory Usage | No `EXEC 'COMMIT'` / `EXEC 'ROLLBACK'` in procedures | Covered and **refined**: `HANA-PERF-006` (`COMMIT_OR_ROLLBACK_IN_DYNAMIC_SQL`) now states the memory effect and offers the native statement. The Cloud guide adds the replacement table |
| Out of Memory Caused by Sudden Increased Memory Usage; Setting a Memory Limit for SQL Statements | Large intermediate results, statement memory limits | Not checkable: run time and configuration |
| Internal Columns, Large Memory LOBs, Large Delta Store, Delta Storage Optimization | Concatenated attributes, hybrid LOBs, partitioning large tables | Not checkable: data volume. LOB types in table definitions: as in §8 (_Typed columns_) |
| Controlling Parallel Execution of SQL Statements | Thread pool parameters | Not checkable: workload. `HANA-LINT-202` checks the values against the reference |
| Application Performance Analysis: SQL Trace Analysis, Data Analysis, Source Analysis | Too many calls, repeated identical selects, all columns selected; calculation view checks (cardinality, dynamic joins, execution hints, calculated join attributes, engine switches) | Covered: `SELECT *` by `HANA-PERF-004`; calculation view checks by `HANA-PERF-101` – `108`; calls and prepared statements in the loops of XSJS code by `HANA-PERF-201` – `203`. Other repeated calls and result sizes: run time. Calculation view execution hints: not checked, a hint may be a deliberate choice, as `WITH HINT` is (`HANA-PERF-006` reports SQL hints only) |
| Analyzing SQL Execution with the Plan Explanation | Avoid engine switches between row and column engine | Not checkable: the engine of each operator is known from the plan only |
| Static Result Cache, Dynamic Result Cache | Not for views that read the current time; dynamic cache only on aggregations of one column table; hints to read the cache | Not checked: the cache is added by `ALTER VIEW ... ADD CACHE` or a separate result cache artifact, usually not in the view's file. Hints: §7.2 |
| SAP HANA Dynamic Tiering: Statistics, Data Loading Performance | Statistics on extended tables; `IMPORT FROM` with several files, `INSERT ... SELECT`, array inserts | Not checked: dynamic tiering is deprecated, and an extended table is not known from the statement. `HANA-PERF-021` notes the `THREADS` restriction |
| Tools and Tracing, Alerts, SQLDBC errors, system replication, network, security, licenses, backup, BW, MDS | — | Not checkable: run time or administration |
| Cloud guide only: administration, sizing, topology, limits, support topics | Statement thread limits per workload class | Not checkable: run time or administration |

**Data Lake Relational Engine** (another engine; supporting evidence only, no rule rests on it):

| Topic | Use |
| :--- | :--- |
| Proper Data Type Sizing; LONG VARCHAR and LONG VARBINARY | Supports §8 _Typed columns_: size types as narrowly as the data allows |
| Null Values | Supports `HANA-PERF-008`: `NOT NULL` gives the optimizer information it uses for rewrites |
| Structuring Queries | Supports `HANA-PERF-012`: store a frequently calculated value in its own column. Its advice to write subqueries as joins and to order `GROUP BY` columns by distinct values is engine-specific and not applied |
| Indexing, Hash Partitioning, UNION ALL Views, Enhancing ORDER BY Query Performance, Zone Maps, Optimizing Delete Operations, Temporary Tables | Not applied: `HG` / `WD` indexes, `UNION ALL` view optimizations and `#` tables are Data Lake features |
| Tuning Options, Monitoring, Monitoring Views guide | Not checkable: server options and run time |

---

## 9. Edition Differences

> Source: SAP HANA Performance Guide for Developers (2.0 SPS 08, build 1277)
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers (QRC 3/2026, build 585)

The shared topics of chapters 5.5, 6.4 and 7 have identical text except for the rows below (compared topic by topic).

| Topic | SAP HANA Platform 2.0 SPS 08 | SAP HANA Cloud QRC 3/2026 | Effect on rules |
| :--- | :--- | :--- | :--- |
| Table type | Column store also for tables with a full-text index | row missing | none |
| Additional recommendations | — | HDI container design note | none |
| Implicit type casting | Examples with `VARCHAR` / `TO_VARCHAR` | Examples with `NVARCHAR` / `TO_NVARCHAR` | none (`HANA-PERF-013` covers all conversion functions) |
| Multiple-column joins | Hints `OPTIMIZE_METAMODEL` / `NO_OPTIMIZE_METAMODEL` | hints missing | §7.2 tags them Platform only |
| Filter push-down | Rank nodes only | Rank and window function nodes, multiple outputs, filter mapping | `HANA-PERF-107` cites the Cloud copy and the Web IDE Modeling Guide |
| Join pruning | — | Greedy join pruning | none |
| Health check | Two checks, `action` always empty | Check list (`list` action) with the check names of §6 | §6 uses the Cloud names |
| Condensed suggestions | badges as linked icons | same | `HANA-PERF-101` – `105` |

---

## 10. XSJS Performance Rules (`HANA-PERF-201` – `HANA-PERF-203`)

> Source: SAP HANA Client Interface Programming Reference, "Reducing the Number of Requests"; "Node.js Application Programming" § Prepared Statement Execution
> Source: SAP HANA Troubleshooting and Performance Analysis Guide, "SQL Trace Analysis"; "SQL Plan Cache Analysis"
> Source: SAP HANA XS JavaScript API Reference, `$.db.Connection`, `$.db.PreparedStatement`, `$.hdb.Connection`
> Source: SAP HANA XS JavaScript Reference, "Migrate SAP HANA XS JavaScript Applications to Asynchronous XS JavaScript" (`forEach` and `map` with SQL operations)

XSJS code `[XSC]` `[XSA]` that sends a request to the database for every row spends its time on the requests, not on the data. The facts behind the rules:

- A prepared statement can run many times, so a repeated statement is prepared once.
- A batch changes many rows with one request. With `$.db`, `setBatchSize(<rows>)` reserves the batch, `addBatch()` stores the parameters of one row, and `executeBatch()` sends them. With `$.hdb`, `executeUpdate(<statement>, <rows>)` takes an array of arrays, one for each row, and returns an array of row counts.
- Many calls in one step of an application, identical queries that run again and again, and statements that are not reused are signs of application logic that loads the database without need.

The rules read `.xsjs` and `.xsjslib` files in both dialects (`xsjs-language-service.md` §7). A call with `await` before it is read like one without. They run in every TypeScript mode, because TypeScript does not report such code.

### 10.1 What counts as a loop

| Reported | Not reported |
| :--- | :--- |
| The body of `for`, `for ... in`, `for ... of`, `for each`, `for await`, `while` and `do ... while`, with or without braces | The start value of a `for`, and the list of a `for ... in` or `for ... of`: they run once |
| The condition and the step of a loop | |
| A function written as the argument of `<list>.forEach(...)` or `<list>.map(...)` | Any other function inside a loop: nothing tells whether, or how often, it runs. A function passed by name, and a function that a loop calls |
| A function that is called where it is written, inside a loop | |

A call in a loop is **not reported** when:

1. **The loop is short by its own text:** it counts between two numbers that are at most 10 apart, its `while` condition compares with `<` or `<=` to a number up to 10 (attempts), or it runs over an array or object that the file writes out with at most 10 elements and never changes. A name counts as such a number or list when the file gives it one value.
2. **The loop ends right after the call:** a `return` or `throw` holds the call or follows it, or a `break` of this loop follows it, in the same block or a block around it. In a callback only `throw` counts, since `return` ends one call of the function.
3. **The text of the statement changes** (§10.2).

With nested loops, one loop around the call that none of these points excludes is enough. A call is reported once.

### 10.2 When a text stays the same

The first argument of the call has the same text on every iteration when each of its parts has the same value: literals, names, properties, and the text methods `concat`, `join`, `replace`, `trim`, `toUpperCase`, `toLowerCase`, `toString`, `substring`, `substr` and `slice`. The result of any other function call may change.

- A name keeps its value when no write to it is inside the loop. A write is an assignment, `++`, `--`, a changed property or element, or a method that changes an array, such as `push`. The variables of `for ... in` and `for ... of` and the parameters of a callback change.
- A name that is written inside the loop keeps its value when the last write before the call always runs, and its value stays the same: `var sql = 'INSERT ...'; sql += ' VALUES (?)';`. A write in a branch may give another text.

A statement whose text changes needs another repair. When values are part of the text, `HANA-SEC-010` reports it (`security-rules.md`); with parameters in their place, the rules below apply.

The kind of a statement is its first word, as far as the text is known. For `<statement>.executeUpdate()`, `.executeQuery()` and `.execute()` without arguments, it comes from the `prepareStatement` or `prepareCall` that gives `<statement>` its value.

---

### `HANA-PERF-201` Statement Prepared Inside a Loop

- **Severity:** `Information`
- **Trigger:** `<connection>.prepareStatement(<text>)` or `<connection>.prepareCall(<text>)` in a loop (§10.1) with a text that stays the same (§10.2).
- **Diagnostic Span & Message:** the call. `This statement is prepared again on every iteration, but its text stays the same. Prepare it once before the loop.`
- **QuickFix:** none. The declaration, the `close()` of the statement and often its connection move with it.
  - **Before:**

    ```js
    for (var i = 0; i < ids.length; i++) {
      var st = conn.prepareStatement("UPDATE parcels SET status = 'SENT' WHERE id = ?");
      st.setInteger(1, ids[i]);
      st.executeUpdate();
      st.close();
    }
    ```

  - **After** (also the repair of `HANA-PERF-202`):

    ```js
    var st = conn.prepareStatement("UPDATE parcels SET status = 'SENT' WHERE id = ?");
    st.setBatchSize(ids.length);
    for (var i = 0; i < ids.length; i++) {
      st.setInteger(1, ids[i]);
      st.addBatch();
    }
    st.executeBatch();
    st.close();
    ```

---

### `HANA-PERF-202` Rows Changed One by One

- **Severity:** `Warning`, as for the same code in SQLScript (`HANA-PERF-005`).
- **Trigger:** `executeUpdate` or `execute` in a loop, with a text that stays the same, that runs `INSERT`, `UPDATE`, `UPSERT`, `REPLACE`, `DELETE` or `MERGE`. An `executeUpdate` whose text is not known counts too, since it runs no query. An `execute` whose statement is not known is not reported: other objects have a method of this name.
- **Not reported:**
  - `addBatch()` and `executeBatch()`: a loop over parts of a large batch is fine.
  - An `executeUpdate` of `$.hdb` that passes rows: one argument after a text with several `?`, an array of arrays, a part of an array (`splice`, `slice`, `map`, `filter`), or a name that the file fills as an array.
  - A known text without `?`: there are no rows to collect.
  - Other statements, such as `CREATE`, `TRUNCATE` and `CALL`.
- **Diagnostic Span & Message:** the call. `This <verb> runs once for every iteration, each time with its own request to the database.`, followed by:
  - for a prepared statement: `Collect the rows with setBatchSize() and addBatch(), and run executeBatch() once after the loop.`
  - for a call with the text as argument: `Collect the rows in an array of arrays, and pass it to one executeUpdate() after the loop.`
  - `<verb>` is `statement` when the text is not known.
- **QuickFix:** none: the parameters and the uses of the row count change with it.
  - **Before:**

    ```js
    items.forEach(function (item) {
      conn.executeUpdate('INSERT INTO parcels (id, weight) VALUES (?, ?)', item.id, item.weight);
    });
    ```

  - **After:**

    ```js
    var rows = items.map(function (item) { return [item.id, item.weight]; });
    if (rows.length > 0) { conn.executeUpdate('INSERT INTO parcels (id, weight) VALUES (?, ?)', rows); }
    ```

---

### `HANA-PERF-203` Query Run for Every Iteration

- **Severity:** `Information`, as for `HANA-PERF-030`: a loop over a few rows is fine.
- **Trigger:** `executeQuery` or `execute` in a loop, with a text that stays the same, that runs `SELECT` or `WITH`. An `executeQuery` whose text is not known counts too.
- **Not reported:** reading the rows of a result (`rs.next()`, an iterator), and a `CALL`.
- **Diagnostic Span & Message:** the call. `This query runs once for every iteration, each time with its own request to the database. Read the rows with one query before the loop.`
- **QuickFix:** none: the one query depends on what the loop does. A join or an `IN` list reads the rows of all keys, and an object with the key as property finds a row in the loop.

---

### 10.3 Not checked

| Pattern | Reason |
| :--- | :--- |
| `SELECT *` in a statement string | In 840 XSJS files of public sample repositories, 263 of 1,050 `SELECT` strings in 133 files have a `*`. Many read one row by its key, test whether a row exists (`TOP 1 *`), or pass the whole row on as JSON. The code that reads the columns is often in another file, so the finding would be a guess in one query out of four. In views and procedures `HANA-PERF-004` reports it |
| Procedures called in a loop (`loadProcedure`, `XSProc`, `prepareCall` with `CALL`) | A procedure that takes one row cannot be called for many rows without a change of its own |
| Wrappers such as `query.statement(sql).execute(...)` of a library | Only the documented calls of `$.db` and `$.hdb` are known to send a request |
