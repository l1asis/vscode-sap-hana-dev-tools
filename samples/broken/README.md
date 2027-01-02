# Broken SAP HANA Sample Fixtures

These files are **intentionally invalid**, except for a few companion files that other samples refer to. Each invalid file triggers specific analyzer diagnostics, so you can try the Problems panel and the QuickFix menu (`Ctrl+.`) in the Extension Development Host, and so `npm test` can check them in `test/broken-samples.test.ts`.

Every other folder under `samples/` holds valid artifacts and must stay free of syntax diagnostics. The clean-sample sweeps skip this folder.

## How the table is checked

`test/broken-samples.test.ts` parses the tables below. For every file it runs all analyzers (default options, all categories on) with a workspace schema index of `samples/`, the file's own objects left out, and checks that:

- The set of reported `(rule, severity)` pairs is **exactly** the set of rows listed for that file, so new false positives and lost diagnostics both fail.
- The QuickFixes column lists **exactly** the fix titles offered for that rule and severity. `—` means no QuickFix is offered. The column holds the analyzer's own fixes: `Expand * into columns` and `Expand all * into columns`, which the editor offers for `HANA-PERF-004` when the columns are known, and `Name the arguments`, which it offers for `HANA-PERF-018` when the procedure is known, are not listed.
- Analyzing, formatting (where a headless formatter exists), and analyzing again after applying each QuickFix never throws.
- Every file in this folder has at least one row, and every row points to an existing file. A row with `—` in every column is a valid companion file: another sample refers to its object, and it reports nothing itself.
- The samples outside this folder report the same with the index as without it, so an object added here cannot cause a finding in a valid sample.

The Extension Development Host builds the same index while `hanasql.sql.workspaceIndex` is on (the default). Open the repository or `samples/` as a folder there: a sample that refers to an object of another file, such as `SUM_LINES.hdbprocedure`, reports nothing when it is opened without one.

When you change a rule's behavior, update the row in the same PR. Rows are grouped by domain folder and sorted by rule ID, then severity.

## Conventions

- One rule family per file where possible. An unterminated string or comment swallows the rest of a file, so `HANA-SYN-001`, `HANA-SYN-002` and `HANA-SYN-030` get files of their own.
- Some rows are cascades of the intended error, not separate mistakes. For example, `FUNC loadOrders(...)` also reports a missing operator before `loadOrders`. These rows document current behavior and are not extra mistakes in the sample.
- Object names are invented (`app.sales::...`, `orders`). No file is copied from SAP documentation.

## Expected diagnostics

### `calculationview/`

| File | Rule | Severity | QuickFixes |
| :--- | :--- | :--- | :--- |
| [`broken-graph.hdbcalculationview`](calculationview/broken-graph.hdbcalculationview) | `HANA-LINT-102` | error | — |
| [`broken-graph.hdbcalculationview`](calculationview/broken-graph.hdbcalculationview) | `HANA-LINT-103` | error | — |
| [`broken-graph.hdbcalculationview`](calculationview/broken-graph.hdbcalculationview) | `HANA-LINT-104` | error | — |
| [`broken-graph.hdbcalculationview`](calculationview/broken-graph.hdbcalculationview) | `HANA-LINT-104` | warning | — |
| [`broken-graph.hdbcalculationview`](calculationview/broken-graph.hdbcalculationview) | `HANA-LINT-105` | warning | — |
| [`join-tuning.hdbcalculationview`](calculationview/join-tuning.hdbcalculationview) | `HANA-PERF-101` | information | — |
| [`join-tuning.hdbcalculationview`](calculationview/join-tuning.hdbcalculationview) | `HANA-PERF-102` | hint | `Set optimizeJoinColumns="true"` |
| [`join-tuning.hdbcalculationview`](calculationview/join-tuning.hdbcalculationview) | `HANA-PERF-103` | information | — |
| [`join-tuning.hdbcalculationview`](calculationview/join-tuning.hdbcalculationview) | `HANA-PERF-104` | information | — |
| [`join-tuning.hdbcalculationview`](calculationview/join-tuning.hdbcalculationview) | `HANA-PERF-105` | information | — |
| [`join-tuning.hdbcalculationview`](calculationview/join-tuning.hdbcalculationview) | `HANA-PERF-106` | information | — |
| [`join-tuning.hdbcalculationview`](calculationview/join-tuning.hdbcalculationview) | `HANA-PERF-107` | information | — |
| [`join-tuning.hdbcalculationview`](calculationview/join-tuning.hdbcalculationview) | `HANA-PERF-108` | information | — |
| [`legacy-settings.hdbcalculationview`](calculationview/legacy-settings.hdbcalculationview) | `HANA-LINT-106` | warning | `Set applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE"` |
| [`legacy-settings.hdbcalculationview`](calculationview/legacy-settings.hdbcalculationview) | `HANA-LINT-107` | warning | `Remove 'schemaName' attribute from <columnObject>`<br>`Remove XSC-only 'defaultSchema' attribute` |
| [`malformed.hdbcalculationview`](calculationview/malformed.hdbcalculationview) | `HANA-LINT-101` | error | — |
| [`malformed.hdbcalculationview`](calculationview/malformed.hdbcalculationview) | `HANA-LINT-104` | error | — |
| [`SHIPMENTS.hdbtable`](calculationview/SHIPMENTS.hdbtable) | — | — | — |
| [`source-columns.hdbcalculationview`](calculationview/source-columns.hdbcalculationview) | `HANA-LINT-108` | error | `Change to "WEIGHT"`<br>`Map "CARIER" to "CARRIER"` |
| [`xsc-node-rules.calculationview`](calculationview/xsc-node-rules.calculationview) | `HANA-LINT-103` | error | — |
| [`xsc-node-rules.calculationview`](calculationview/xsc-node-rules.calculationview) | `HANA-LINT-104` | error | — |
| [`xsc-node-rules.calculationview`](calculationview/xsc-node-rules.calculationview) | `HANA-MIG-013` | information | `Rename to .hdbcalculationview` |

### `configuration/`

| File | Rule | Severity | QuickFixes |
| :--- | :--- | :--- | :--- |
| [`alter-configuration.sql`](configuration/alter-configuration.sql) | `HANA-LINT-201` | hint | `Change to 'capture_thread_count'` |
| [`alter-configuration.sql`](configuration/alter-configuration.sql) | `HANA-LINT-202` | warning | — |
| [`alter-configuration.sql`](configuration/alter-configuration.sql) | `HANA-LINT-203` | warning | — |
| [`alter-configuration.sql`](configuration/alter-configuration.sql) | `HANA-LINT-205` | warning | — |
| [`alter-configuration.sql`](configuration/alter-configuration.sql) | `HANA-LINT-206` | information | — |

### `hdi-module/`

| File | Rule | Severity | QuickFixes |
| :--- | :--- | :--- | :--- |
| [`.hdiconfig`](hdi-module/.hdiconfig) | `HANA-LINT-602` | warning | `Change to com.sap.hana.di.sequence` |
| [`PARCEL_WEIGHTS.hdbview`](hdi-module/views/PARCEL_WEIGHTS.hdbview) | `HANA-LINT-601` | warning | `Map "hdbview" to com.sap.hana.di.view in broken/hdi-module/.hdiconfig` |
| [`RETURN_BINS.hdbtable`](hdi-module/tables/RETURN_BINS.hdbtable) | `HANA-LINT-801` | error | — |
| [`RETURN_BINS_OLD.hdbtable`](hdi-module/archive/RETURN_BINS_OLD.hdbtable) | `HANA-LINT-801` | error | — |

### `migration/`

| File | Rule | Severity | QuickFixes |
| :--- | :--- | :--- | :--- |
| [`legacy-model.hdbdd`](migration/legacy-model.hdbdd) | `HANA-MIG-005` | warning | `Convert .hdbdd annotations to HDI .hdbcds syntax` |
| [`obsolete.hdbschema`](migration/obsolete.hdbschema) | `HANA-MIG-012` | information | — |
| [`renamed-suffix.searchruleset`](migration/renamed-suffix.searchruleset) | `HANA-MIG-013` | information | `Rename to .hdbsearchruleset` |
| [`REPORT_ORDERS.hdbprocedure`](migration/REPORT_ORDERS.hdbprocedure) | `HANA-MIG-010` | warning | `Remove DEFAULT SCHEMA clause for HDI compatibility` |
| [`REPORT_ORDERS.hdbprocedure`](migration/REPORT_ORDERS.hdbprocedure) | `HANA-MIG-011` | warning | `Replace '_SYS_BIC."app.sales/CV_ORDERS"' with '"app.sales::CV_ORDERS"'` |
| [`SCORE_ORDERS.hdbprocedure`](migration/SCORE_ORDERS.hdbprocedure) | `HANA-MIG-030` | warning | — |

### `naming/`

| File | Rule | Severity | QuickFixes |
| :--- | :--- | :--- | :--- |
| [`orders_import.hdbprocedure`](naming/orders_import.hdbprocedure) | `HANA-LINT-301` | warning | `Rename file to 'IMPORT_ORDERS.hdbprocedure'`<br>`Rename object to 'orders_import'` |

### `odata/`

| File | Rule | Severity | QuickFixes |
| :--- | :--- | :--- | :--- |
| [`PARCELS.hdbtable`](odata/PARCELS.hdbtable) | — | — | — |
| [`depot.xsodata`](odata/depot.xsodata) | `HANA-LINT-701` | error | `Change to "STATUS"` |
| [`depot.xsodata`](odata/depot.xsodata) | `HANA-LINT-702` | error | — |
| [`depot.xsodata`](odata/depot.xsodata) | `HANA-LINT-703` | warning | `Add "PARCEL_ID" to with` |
| [`depot.xsodata`](odata/depot.xsodata) | `HANA-LINT-704` | error | — |
| [`depot.xsodata`](odata/depot.xsodata) | `HANA-LINT-706` | error | — |
| [`parcel-tracking.xsodata`](odata/parcel-tracking.xsodata) | `HANA-SYN-021` | error | `Replace with 'concurrencytoken'` |
| [`parcel-tracking.xsodata`](odata/parcel-tracking.xsodata) | `HANA-SYN-047` | error | `Move 'settings' after the service`<br>`Remove ';'` |

### `performance/`

| File | Rule | Severity | QuickFixes |
| :--- | :--- | :--- | :--- |
| [`CARRIER.hdbtable`](performance/CARRIER.hdbtable) | — | — | — |
| [`CARRIER_CODE.hdbindex`](performance/CARRIER_CODE.hdbindex) | — | — | — |
| [`CARRIER_PICKS.hdbprocedure`](performance/CARRIER_PICKS.hdbprocedure) | `HANA-PERF-023` | information | — |
| [`commit-between-changes.hdbprocedure`](performance/commit-between-changes.hdbprocedure) | `HANA-LINT-002` | information | — |
| [`join-plans.sql`](performance/join-plans.sql) | `HANA-PERF-024` | information | `Compare with strings (match this spelling only)`<br>`Compare with the string '417' (matches this spelling only)` |
| [`join-plans.sql`](performance/join-plans.sql) | `HANA-PERF-025` | information | — |
| [`join-plans.sql`](performance/join-plans.sql) | `HANA-PERF-026` | information | — |
| [`join-plans.sql`](performance/join-plans.sql) | `HANA-PERF-027` | information | — |
| [`join-plans.sql`](performance/join-plans.sql) | `HANA-PERF-028` | hint | `Remove DISTINCT` |
| [`load-and-tuning.sql`](performance/load-and-tuning.sql) | `HANA-PERF-006` | information | `Replace with 'COMMIT;'` |
| [`load-and-tuning.sql`](performance/load-and-tuning.sql) | `HANA-PERF-021` | information | `Add 'THREADS 10 BATCH 10000'` |
| [`load-and-tuning.sql`](performance/load-and-tuning.sql) | `HANA-PERF-022` | information | — |
| [`null-comparisons.hdbprocedure`](performance/null-comparisons.hdbprocedure) | `HANA-LINT-011` | warning | `Remove NULL from the list`<br>`Replace with IS NOT NULL`<br>`Replace with IS NULL`<br>`Rewrite as CASE WHEN ... IS NULL` |
| [`query-tuning.sql`](performance/query-tuning.sql) | `HANA-PERF-008` | information | — |
| [`query-tuning.sql`](performance/query-tuning.sql) | `HANA-PERF-009` | information | — |
| [`query-tuning.sql`](performance/query-tuning.sql) | `HANA-PERF-010` | information | `Replace UNION with UNION ALL (keeps duplicate rows)` |
| [`query-tuning.sql`](performance/query-tuning.sql) | `HANA-PERF-011` | information | — |
| [`query-tuning.sql`](performance/query-tuning.sql) | `HANA-PERF-012` | information | — |
| [`query-tuning.sql`](performance/query-tuning.sql) | `HANA-PERF-013` | information | — |
| [`query-tuning.sql`](performance/query-tuning.sql) | `HANA-PERF-014` | information | `Create as COLUMN TABLE` |
| [`query-tuning.sql`](performance/query-tuning.sql) | `HANA-PERF-023` | information | — |
| [`routine-parameters.hdbprocedure`](performance/routine-parameters.hdbprocedure) | `HANA-LINT-006` | hint | — |
| [`routine-parameters.hdbprocedure`](performance/routine-parameters.hdbprocedure) | `HANA-LINT-007` | warning | — |
| [`row-by-row.hdbprocedure`](performance/row-by-row.hdbprocedure) | `HANA-PERF-029` | information | `Write the cells with one UPDATE` |
| [`row-by-row.hdbprocedure`](performance/row-by-row.hdbprocedure) | `HANA-PERF-030` | information | — |
| [`row-order.hdbprocedure`](performance/row-order.hdbprocedure) | `HANA-LINT-009` | warning | `Add 'ORDER BY due_on DESC'`<br>`Add 'ORDER BY shipped_on DESC'` |
| [`row-order.hdbprocedure`](performance/row-order.hdbprocedure) | `HANA-PERF-020` | information | `Remove ORDER BY` |
| [`row-order.sql`](performance/row-order.sql) | `HANA-LINT-009` | warning | `Add 'ORDER BY amount DESC'`<br>`Add 'ORDER BY placed_on'` |
| [`row-order.sql`](performance/row-order.sql) | `HANA-PERF-020` | information | `Remove ORDER BY` |
| [`scalar-lookup.hdbfunction`](performance/scalar-lookup.hdbfunction) | `HANA-LINT-003` | information | `Add DEFAULT NULL for every INTO target` |
| [`scalar-lookup.hdbfunction`](performance/scalar-lookup.hdbfunction) | `HANA-PERF-019` | information | — |
| [`set-based-violations.hdbprocedure`](performance/set-based-violations.hdbprocedure) | `HANA-LINT-001` | warning | `Add 'RESIGNAL;' to EXIT HANDLER so errors are not silently swallowed` |
| [`set-based-violations.hdbprocedure`](performance/set-based-violations.hdbprocedure) | `HANA-PERF-001` | warning | `Convert 'CE_PROJECTION' to standard SQL SELECT` |
| [`set-based-violations.hdbprocedure`](performance/set-based-violations.hdbprocedure) | `HANA-PERF-002` | warning | `Convert all supported CE_* operators in block to standard SQL` |
| [`set-based-violations.hdbprocedure`](performance/set-based-violations.hdbprocedure) | `HANA-PERF-003` | warning | — |
| [`set-based-violations.hdbprocedure`](performance/set-based-violations.hdbprocedure) | `HANA-PERF-004` | warning | — |
| [`set-based-violations.hdbprocedure`](performance/set-based-violations.hdbprocedure) | `HANA-PERF-005` | warning | — |
| [`set-based-violations.hdbprocedure`](performance/set-based-violations.hdbprocedure) | `HANA-PERF-006` | information | — |
| [`set-based-violations.hdbprocedure`](performance/set-based-violations.hdbprocedure) | `HANA-PERF-007` | information | — |
| [`sorted-result.hdbfunction`](performance/sorted-result.hdbfunction) | `HANA-LINT-009` | warning | — |
| [`sorted-view.hdbcds`](performance/sorted-view.hdbcds) | `HANA-PERF-020` | information | `Remove ORDER BY` |
| [`table-variables.hdbprocedure`](performance/table-variables.hdbprocedure) | `HANA-LINT-004` | warning | `Initialize 'lv_limit' with NULL` |
| [`table-variables.hdbprocedure`](performance/table-variables.hdbprocedure) | `HANA-LINT-005` | hint | `Remove unused variable 'lv_spare'` |
| [`table-variables.hdbprocedure`](performance/table-variables.hdbprocedure) | `HANA-PERF-007` | information | `Replace with 'RECORD_COUNT(:it_depots)'` |
| [`table-variables.hdbprocedure`](performance/table-variables.hdbprocedure) | `HANA-PERF-015` | warning | `Replace with ':et_routes.INSERT(:lt_part)'` |
| [`table-variables.hdbprocedure`](performance/table-variables.hdbprocedure) | `HANA-PERF-016` | information | — |
| [`table-variables.hdbprocedure`](performance/table-variables.hdbprocedure) | `HANA-PERF-017` | warning | — |
| [`table-variables.hdbprocedure`](performance/table-variables.hdbprocedure) | `HANA-PERF-018` | hint | — |

### `security/`

| File | Rule | Severity | QuickFixes |
| :--- | :--- | :--- | :--- |
| [`broad-grants.hdbrole`](security/broad-grants.hdbrole) | `HANA-SEC-030` | warning | `Convert 'privileges_with_grant_option' to standard 'privileges'` |
| [`broad-grants.hdbrole`](security/broad-grants.hdbrole) | `HANA-SEC-031` | warning | — |
| [`broad-grants.hdbrole`](security/broad-grants.hdbrole) | `HANA-SEC-032` | warning | — |
| [`broad-grants.hdbrole`](security/broad-grants.hdbrole) | `HANA-SEC-033` | error | `Append '#' suffix to role name ('app.sales::Reporting#')`<br>`Convert 'privileges_with_grant_option' to standard 'privileges'` |
| [`dynamic-sql-in-branch.hdbprocedure`](security/dynamic-sql-in-branch.hdbprocedure) | `HANA-PERF-005` | warning | — |
| [`dynamic-sql-in-branch.hdbprocedure`](security/dynamic-sql-in-branch.hdbprocedure) | `HANA-SEC-001` | error | `Wrap concatenated SQL identifier in ESCAPE_DOUBLE_QUOTES(...)` |
| [`dynamic-sql.hdbprocedure`](security/dynamic-sql.hdbprocedure) | `HANA-SEC-001` | error | `Refactor dynamic SQL to parameterized 'EXECUTE IMMEDIATE ... USING ...'` |
| [`dynamic-sql.hdbprocedure`](security/dynamic-sql.hdbprocedure) | `HANA-SEC-002` | warning | — |
| [`dynamic-sql.hdbprocedure`](security/dynamic-sql.hdbprocedure) | `HANA-SEC-003` | warning | `Switch to SQL SECURITY INVOKER` |
| [`dynamic-sql.hdbprocedure`](security/dynamic-sql.hdbprocedure) | `HANA-SEC-005` | warning | — |
| [`exposed-package.xsaccess`](security/exposed-package.xsaccess) | `HANA-SEC-020` | error | `Enable Form authentication in .xsaccess` |
| [`exposed-package.xsaccess`](security/exposed-package.xsaccess) | `HANA-SEC-021` | warning | `Set "prevent_xsrf": true` |
| [`exposed-package.xsaccess`](security/exposed-package.xsaccess) | `HANA-SEC-022` | warning | — |
| [`exposed-package.xsaccess`](security/exposed-package.xsaccess) | `HANA-SEC-023` | warning | `Replace wildcard "*" allowOrigin with explicit trusted origin` |
| [`exposed-package.xsaccess`](security/exposed-package.xsaccess) | `HANA-SEC-024` | warning | `Set "force_ssl": true` |
| [`exposed-package.xsaccess`](security/exposed-package.xsaccess) | `HANA-SEC-025` | information | `Add X-Frame-Options: SAMEORIGIN clickjacking header` |
| [`over-privileged.hdbgrants`](security/over-privileged.hdbgrants) | `HANA-SEC-040` | warning | `Convert 'privileges_with_grant_option' to standard 'privileges'` |
| [`over-privileged.hdbgrants`](security/over-privileged.hdbgrants) | `HANA-SEC-041` | warning | — |
| [`over-privileged.hdbgrants`](security/over-privileged.hdbgrants) | `HANA-SEC-042` | warning | — |
| [`over-privileged.hdbgrants`](security/over-privileged.hdbgrants) | `HANA-SEC-042` | information | — |

### `syntax/`

| File | Rule | Severity | QuickFixes |
| :--- | :--- | :--- | :--- |
| [`cds-lists.hdbcds`](syntax/cds-lists.hdbcds) | `HANA-SYN-023` | error | `Insert ','` |
| [`cds-lists.hdbcds`](syntax/cds-lists.hdbcds) | `HANA-SYN-023` | warning | `Insert ','`<br>`Insert 'as'` |
| [`cds-members.hdbcds`](syntax/cds-members.hdbcds) | `HANA-SYN-026` | error | `Insert ':'`<br>`Insert ';'` |
| [`cgul-rules.hdbtextrule`](syntax/cgul-rules.hdbtextrule) | `HANA-SYN-003` | error | — |
| [`cgul-rules.hdbtextrule`](syntax/cgul-rules.hdbtextrule) | `HANA-SYN-021` | error | `Replace with '#include'` |
| [`classic-kv.hdbtable`](syntax/classic-kv.hdbtable) | `HANA-MIG-001` | information | — |
| [`classic-kv.hdbtable`](syntax/classic-kv.hdbtable) | `HANA-SYN-022` | error | — |
| [`classic-view-sql.hdbview`](syntax/classic-view-sql.hdbview) | `HANA-MIG-002` | information | — |
| [`classic-view-sql.hdbview`](syntax/classic-view-sql.hdbview) | `HANA-SYN-022` | error | `Use double quotes` |
| [`classic-view-sql.hdbview`](syntax/classic-view-sql.hdbview) | `HANA-SYN-023` | error | `Insert ','` |
| [`classic-view-sql.hdbview`](syntax/classic-view-sql.hdbview) | `HANA-SYN-024` | error | — |
| [`clause-order.sql`](syntax/clause-order.sql) | `HANA-SYN-027` | error | — |
| [`correlated-top.sql`](syntax/correlated-top.sql) | `HANA-SYN-044` | warning | — |
| [`exec-clauses.hdbprocedure`](syntax/exec-clauses.hdbprocedure) | `HANA-PERF-006` | information | — |
| [`exec-clauses.hdbprocedure`](syntax/exec-clauses.hdbprocedure) | `HANA-SEC-003` | warning | `Switch to SQL SECURITY INVOKER` |
| [`exec-clauses.hdbprocedure`](syntax/exec-clauses.hdbprocedure) | `HANA-SYN-021` | error | `Replace 'SELCT' with 'SELECT'` |
| [`exec-clauses.hdbprocedure`](syntax/exec-clauses.hdbprocedure) | `HANA-SYN-042` | error | `Insert 'IMMEDIATE'` |
| [`exec-clauses.hdbprocedure`](syntax/exec-clauses.hdbprocedure) | `HANA-SYN-043` | error | — |
| [`handler-headers.sql`](syntax/handler-headers.sql) | `HANA-SYN-025` | error | `Insert 'CONTINUE'`<br>`Insert 'EXIT'` |
| [`handler-headers.sql`](syntax/handler-headers.sql) | `HANA-SYN-042` | error | — |
| [`incomplete-clauses.sql`](syntax/incomplete-clauses.sql) | `HANA-SYN-025` | error | `Insert 'JOIN'`<br>`Remove trailing ','` |
| [`incomplete-ddl.sql`](syntax/incomplete-ddl.sql) | `HANA-SYN-021` | error | `Replace 'INTEGR' with 'INTEGER'` |
| [`incomplete-ddl.sql`](syntax/incomplete-ddl.sql) | `HANA-SYN-025` | error | `Enclose the column definitions in parentheses`<br>`Insert 'AS'`<br>`Insert 'HIDDEN'`<br>`Insert 'KEY'`<br>`Insert 'NULL'`<br>`Insert 'ON'`<br>`Insert 'REFERENCES'`<br>`Insert 'TO'` |
| [`incomplete-dml.sql`](syntax/incomplete-dml.sql) | `HANA-SYN-025` | error | `Enclose the VALUES list in parentheses`<br>`Insert 'SET'`<br>`Insert 'VALUES'` |
| [`incomplete-sqlscript.sql`](syntax/incomplete-sqlscript.sql) | `HANA-LINT-005` | hint | `Remove unused variable 'v_total'` |
| [`incomplete-sqlscript.sql`](syntax/incomplete-sqlscript.sql) | `HANA-SYN-020` | error | `Remove label 'step_five'`<br>`Remove label 'step_four'`<br>`Remove label 'step_one'`<br>`Remove label 'step_two'` |
| [`incomplete-sqlscript.sql`](syntax/incomplete-sqlscript.sql) | `HANA-SYN-025` | error | `Insert 'FOR'`<br>`Insert 'IN'`<br>`Insert 'INTO'` |
| [`invalid-characters.sql`](syntax/invalid-characters.sql) | `HANA-SYN-005` | error | `Replace '//' with '--'` |
| [`json-config.hdblogicalschema`](syntax/json-config.hdblogicalschema) | `HANA-SYN-010` | error | — |
| [`json-errors.hdiconfig`](syntax/json-errors.hdiconfig) | `HANA-SYN-010` | error | — |
| [`json-errors.hdiconfig`](syntax/json-errors.hdiconfig) | `HANA-SYN-011` | error | `Remove trailing comma` |
| [`keyword-typos.sql`](syntax/keyword-typos.sql) | `HANA-SYN-021` | error | `Replace 'WHRE' with 'WHERE'` |
| [`missing-keyword.hdbsequence`](syntax/missing-keyword.hdbsequence) | `HANA-SYN-025` | error | `Insert 'BY'` |
| [`missing-whitespace.sql`](syntax/missing-whitespace.sql) | `HANA-SYN-006` | warning | `Insert space` |
| [`parcel-routines.sql`](syntax/parcel-routines.sql) | `HANA-SYN-028` | error | — |
| [`parcel-routines.sql`](syntax/parcel-routines.sql) | `HANA-SYN-029` | error | — |
| [`pragma-scopes.sql`](syntax/pragma-scopes.sql) | `HANA-SYN-005` | error | `Move single pragmas after the pragma scopes` |
| [`reserved-names.sql`](syntax/reserved-names.sql) | `HANA-SYN-045` | error | `Quote as "FROM"`<br>`Quote as "ORDER"`<br>`Quote as "WHERE"` |
| [`routine-header.sql`](syntax/routine-header.sql) | `HANA-SEC-004` | information | `Add SQL SECURITY DEFINER`<br>`Add SQL SECURITY INVOKER` |
| [`routine-header.sql`](syntax/routine-header.sql) | `HANA-SYN-040` | error | `Insert 'AS'` |
| [`routine-structure.sql`](syntax/routine-structure.sql) | `HANA-SEC-004` | information | `Add SQL SECURITY DEFINER`<br>`Add SQL SECURITY INVOKER` |
| [`routine-structure.sql`](syntax/routine-structure.sql) | `HANA-SYN-028` | error | `Move 'READS SQL DATA' before 'AS'` |
| [`separators.sql`](syntax/separators.sql) | `HANA-SYN-023` | error | `Insert ','` |
| [`separators.sql`](syntax/separators.sql) | `HANA-SYN-024` | error | `Remove trailing ','` |
| [`statement-context.sql`](syntax/statement-context.sql) | `HANA-SYN-029` | error | — |
| [`statement-start.sql`](syntax/statement-start.sql) | `HANA-SYN-041` | error | — |
| [`statement-operators.sql`](syntax/statement-operators.sql) | `HANA-SYN-021` | error | `Replace 'ANDD' with 'AND'` |
| [`statement-operators.sql`](syntax/statement-operators.sql) | `HANA-SYN-023` | error | `Insert ','` |
| [`statement-operators.sql`](syntax/statement-operators.sql) | `HANA-SYN-024` | error | `Remove '*'`<br>`Remove '/'`<br>`Remove duplicate '='`<br>`Remove trailing ','` |
| [`statement-operators.sql`](syntax/statement-operators.sql) | `HANA-SYN-025` | error | `Insert ';'` |
| [`table-ddl.sql`](syntax/table-ddl.sql) | `HANA-SYN-021` | error | `Replace 'DEFALT' with 'DEFAULT'`<br>`Replace 'PRIMARYKEY' with 'PRIMARY KEY'` |
| [`table-ddl.sql`](syntax/table-ddl.sql) | `HANA-SYN-023` | error | `Insert ','` |
| [`unbalanced-delimiters.sql`](syntax/unbalanced-delimiters.sql) | `HANA-SYN-003` | error | — |
| [`unclosed-blocks.sql`](syntax/unclosed-blocks.sql) | `HANA-SYN-020` | error | `Replace 'END LOOP' with 'END IF'` |
| [`unconsumed-tokens.sql`](syntax/unconsumed-tokens.sql) | `HANA-SYN-042` | error | — |
| [`unknown-types.sql`](syntax/unknown-types.sql) | `HANA-SYN-046` | error | `Replace 'IMAGE' with 'BLOB'`<br>`Replace 'INT8' with 'BIGINT'` |
| [`unterminated-comment.sql`](syntax/unterminated-comment.sql) | `HANA-SYN-002` | error | — |
| [`unterminated-string.sql`](syntax/unterminated-string.sql) | `HANA-SYN-001` | error | — |
| [`usergroup-explain.sql`](syntax/usergroup-explain.sql) | `HANA-SYN-021` | error | `Replace 'FRO' with 'FOR'`<br>`Replace 'PARAMETR' with 'PARAMETER'` |
| [`usergroup-explain.sql`](syntax/usergroup-explain.sql) | `HANA-SYN-023` | error | `Insert ','` |
| [`usergroup-explain.sql`](syntax/usergroup-explain.sql) | `HANA-SYN-042` | error | — |
| [`view-lists.hdbview`](syntax/view-lists.hdbview) | `HANA-SYN-023` | error | `Insert ','` |
| [`view-lists.hdbview`](syntax/view-lists.hdbview) | `HANA-SYN-023` | warning | `Insert ','`<br>`Insert 'AS'` |
| [`wrong-root.hdbprocedure`](syntax/wrong-root.hdbprocedure) | `HANA-SYN-004` | error | — |
| [`xml-attribute-value.hdbreptask`](syntax/xml-attribute-value.hdbreptask) | `HANA-SYN-001` | error | — |
| [`xml-comment.xswidget`](syntax/xml-comment.xswidget) | `HANA-SYN-002` | error | — |
| [`xml-tags.hdbflowgraph`](syntax/xml-tags.hdbflowgraph) | `HANA-SYN-003` | error | — |
| [`xml-tags.hdbflowgraph`](syntax/xml-tags.hdbflowgraph) | `HANA-SYN-012` | error | — |
| [`xmla-block.xsxmla`](syntax/xmla-block.xsxmla) | `HANA-SYN-003` | error | — |

### `tabledata/`

| File | Rule | Severity | QuickFixes |
| :--- | :--- | :--- | :--- |
| [`broken.hdbtabledata`](tabledata/broken.hdbtabledata) | `HANA-LINT-501` | error | — |
| [`broken.hdbtabledata`](tabledata/broken.hdbtabledata) | `HANA-LINT-502` | warning | — |
| [`broken.hdbtabledata`](tabledata/broken.hdbtabledata) | `HANA-LINT-503` | error | `Change to "CURRENCY"` |
| [`broken.hdbtabledata`](tabledata/broken.hdbtabledata) | `HANA-LINT-504` | error | `Change to "price"` |
| [`broken.hdbtabledata`](tabledata/broken.hdbtabledata) | `HANA-LINT-505` | error | — |
| [`broken.hdbtabledata`](tabledata/broken.hdbtabledata) | `HANA-LINT-506` | error | — |
| [`broken.hdbtabledata`](tabledata/broken.hdbtabledata) | `HANA-LINT-507` | error | `Put import_columns into import_settings` |

### `types/`

| File | Rule | Severity | QuickFixes |
| :--- | :--- | :--- | :--- |
| [`RATE_ORDERS.hdbprocedure`](types/RATE_ORDERS.hdbprocedure) | `HANA-LINT-401` | error | — |
| [`LOAD_TOTALS.hdbprocedure`](types/LOAD_TOTALS.hdbprocedure) | `HANA-LINT-404` | error | — |
| [`LOAD_TOTALS.hdbprocedure`](types/LOAD_TOTALS.hdbprocedure) | `HANA-LINT-405` | error | — |
| [`PLAN_PICKUP.hdbprocedure`](types/PLAN_PICKUP.hdbprocedure) | `HANA-LINT-405` | error | — |
| [`WEIGH_PARCELS.hdbprocedure`](types/WEIGH_PARCELS.hdbprocedure) | `HANA-LINT-405` | error | — |
| [`NUMBER_SHELVES.hdbprocedure`](types/NUMBER_SHELVES.hdbprocedure) | `HANA-LINT-405` | error | `Add 'DECLARE lv_shelf INTEGER;'` |
| [`RATE_ORDERS.hdbprocedure`](types/RATE_ORDERS.hdbprocedure) | `HANA-LINT-402` | error | — |
| [`CHECK_STOCK.hdbprocedure`](types/CHECK_STOCK.hdbprocedure) | `HANA-LINT-406` | error | `Replace 'out_of_stok' with 'out_of_stock'` |
| [`COUNT_ORDERS.hdbprocedure`](types/COUNT_ORDERS.hdbprocedure) | `HANA-LINT-407` | error | — |
| [`SET_DEFAULTS.hdbprocedure`](types/SET_DEFAULTS.hdbprocedure) | `HANA-LINT-408` | error | — |
| [`ADD_FEES.hdbprocedure`](types/ADD_FEES.hdbprocedure) | `HANA-LINT-408` | error | — |
| [`BOOK_COURIER.hdbprocedure`](types/BOOK_COURIER.hdbprocedure) | `HANA-LINT-408` | error | — |
| [`SEND_PARCELS.hdbprocedure`](types/SEND_PARCELS.hdbprocedure) | `HANA-LINT-408` | error | — |
| [`call-arguments.sql`](types/call-arguments.sql) | `HANA-LINT-410` | error | — |
| [`RESERVE_STOCK.hdbprocedure`](types/RESERVE_STOCK.hdbprocedure) | `HANA-LINT-410` | error | — |
| [`SHIFT_PICKUP.hdbprocedure`](types/SHIFT_PICKUP.hdbprocedure) | `HANA-LINT-411` | error | — |
| [`NEXT_PICK.hdbprocedure`](types/NEXT_PICK.hdbprocedure) | `HANA-LINT-411` | error | — |
| [`BOOK_COURIER.hdbprocedure`](types/BOOK_COURIER.hdbprocedure) | `HANA-LINT-411` | error | — |
| [`ADD_STOPS.hdbprocedure`](types/ADD_STOPS.hdbprocedure) | `HANA-LINT-411` | error | — |
| [`STAGE_ORDERS.hdbprocedure`](types/STAGE_ORDERS.hdbprocedure) | `HANA-LINT-412` | error | — |
| [`LOG_PICKS.hdbprocedure`](types/LOG_PICKS.hdbprocedure) | `HANA-LINT-412` | error | — |
| [`SEND_PARCELS.hdbprocedure`](types/SEND_PARCELS.hdbprocedure) | `HANA-LINT-412` | error | — |
| [`ADD_STOPS.hdbprocedure`](types/ADD_STOPS.hdbprocedure) | `HANA-LINT-412` | error | — |
| [`stock-count.sql`](types/stock-count.sql) | `HANA-LINT-412` | error | — |
| [`SUM_LINES.hdbprocedure`](types/SUM_LINES.hdbprocedure) | `HANA-LINT-413` | warning | `Replace '"app.sales::TT_ORDER_LINS"' with '"app.sales::TT_ORDER_LINES"'` |
| [`PRICE_LIST.hdbfunction`](types/PRICE_LIST.hdbfunction) | `HANA-LINT-414` | error | `Return the column as "ItemName"`<br>`Return the column as NET_PRICE` |
| [`SPLIT_LINES.hdbprocedure`](types/SPLIT_LINES.hdbprocedure) | `HANA-LINT-414` | error | — |
| [`OPEN_LINES.hdbprocedure`](types/OPEN_LINES.hdbprocedure) | `HANA-LINT-414` | error | — |
| [`stock-count.sql`](types/stock-count.sql) | `HANA-LINT-414` | error | `Return the column as COUNTED` |
| [`LATE_PICKS.hdbprocedure`](types/LATE_PICKS.hdbprocedure) | `HANA-LINT-415` | error | `Replace 'piked_at' with 'picked_at'` |
| [`stock-count.sql`](types/stock-count.sql) | `HANA-LINT-415` | error | `Replace 'quantty' with 'quantity'` |
| [`QUOTE_PICKUP.hdbprocedure`](types/QUOTE_PICKUP.hdbprocedure) | `HANA-LINT-416` | error | — |
| [`type-sizes.sql`](types/type-sizes.sql) | `HANA-LINT-417` | error | — |
| [`PALLET_LABELS.hdbtable`](types/PALLET_LABELS.hdbtable) | `HANA-LINT-417` | error | — |
| [`PALLET_LABELS.hdbtable`](types/PALLET_LABELS.hdbtable) | `HANA-MIG-001` | information | `Convert Classic .hdbtable to HDI DDL syntax` |
| [`given-twice.sql`](types/given-twice.sql) | `HANA-LINT-418` | error | — |
| [`given-twice.sql`](types/given-twice.sql) | `HANA-LINT-418` | warning | — |
| [`LOCKER_SLOTS.hdbtable`](types/LOCKER_SLOTS.hdbtable) | `HANA-LINT-418` | error | — |
| [`LOCKER_SLOTS.hdbtable`](types/LOCKER_SLOTS.hdbtable) | `HANA-MIG-001` | information | `Convert Classic .hdbtable to HDI DDL syntax` |
| [`ungrouped.sql`](types/ungrouped.sql) | `HANA-LINT-419` | error | `Add 'p.weight_g' to GROUP BY`<br>`Add 'p.shelf' to GROUP BY`<br>`Add 'station' to GROUP BY` |
| [`query-shapes.sql`](types/query-shapes.sql) | `HANA-LINT-420` | error | `Replace 'heavvy' with 'heavy'` |
| [`query-shapes.sql`](types/query-shapes.sql) | `HANA-LINT-420` | warning | — |
| [`ambiguous-columns.sql`](types/ambiguous-columns.sql) | `HANA-LINT-421` | error | `Qualify with 'l'`<br>`Qualify with 'd'`<br>`Qualify with 'loads'`<br>`Qualify with 'late'` |
| [`dock-visits.sql`](types/dock-visits.sql) | `HANA-LINT-408` | error | — |
| [`dock-visits.sql`](types/dock-visits.sql) | `HANA-LINT-412` | error | — |
| [`foreign-keys.sql`](types/foreign-keys.sql) | `HANA-LINT-422` | error | `Reference PARKING_HUBS (HUB_ID)`<br>`Reference PARKING_HUBS (CODE)` |
| [`table-limits.sql`](types/table-limits.sql) | `HANA-LINT-423` | error | — |
| [`table-limits.sql`](types/table-limits.sql) | `HANA-LINT-423` | warning | — |
| [`table-limits.sql`](types/table-limits.sql) | `HANA-LINT-424` | error | — |
| [`table-limits.sql`](types/table-limits.sql) | `HANA-LINT-424` | warning | — |
| [`REPORT_STOPS.hdbprocedure`](types/REPORT_STOPS.hdbprocedure) | `HANA-LINT-425` | error | `Replace 'c_stop' with 'c_stops'` |
| [`COLLECT_ROUTES.hdbprocedure`](types/COLLECT_ROUTES.hdbprocedure) | `HANA-PERF-003` | warning | — |
| [`COLLECT_ROUTES.hdbprocedure`](types/COLLECT_ROUTES.hdbprocedure) | `HANA-LINT-426` | error | — |
| [`COLLECT_ROUTES.hdbprocedure`](types/COLLECT_ROUTES.hdbprocedure) | `HANA-LINT-426` | warning | — |
| [`zone-labels.sql`](types/zone-labels.sql) | `HANA-LINT-427` | warning | — |
| [`CHECK_RETURNS.hdbprocedure`](types/CHECK_RETURNS.hdbprocedure) | `HANA-LINT-428` | error | `Replace with '2026-11-01'`<br>`Replace with TO_DATE('2026-12-24')` |
| [`gate-times.sql`](types/gate-times.sql) | `HANA-LINT-429` | error | — |
| [`storage-fees.sql`](types/storage-fees.sql) | `HANA-LINT-430` | error | — |
| [`pallet-moves.sql`](types/pallet-moves.sql) | `HANA-LINT-408` | error | — |
| [`pallet-moves.sql`](types/pallet-moves.sql) | `HANA-LINT-412` | error | — |
| [`pallet-moves.sql`](types/pallet-moves.sql) | `HANA-LINT-420` | error | — |
| [`defined-twice.sql`](types/defined-twice.sql) | `HANA-LINT-801` | warning | — |
| [`defined-twice.sql`](types/defined-twice.sql) | `HANA-LINT-802` | warning | — |
| [`PICK_LOG.hdbtable`](types/PICK_LOG.hdbtable) | — | — | — |
| [`PICKUP_TIME.hdbfunction`](types/PICKUP_TIME.hdbfunction) | — | — | — |
| [`PICKUP_SLOTS.hdbfunction`](types/PICKUP_SLOTS.hdbfunction) | — | — | — |
| [`TT_ORDER_LINES.hdbtabletype`](types/TT_ORDER_LINES.hdbtabletype) | — | — | — |
| [`logistics.hdbcds`](types/logistics.hdbcds) | — | — | — |
| [`postal.hdbcds`](types/postal.hdbcds) | — | — | — |

### `xsjs/`

The table lists the rules with VS Code's TypeScript service off or unavailable (`hanasql.xsjs.languageService: off`). While TypeScript serves XSJS files (`docs/specs/diagnostics/xsjs-language-service.md` §6), `HANA-SYN-030`..`034` step back and TypeScript reports the syntax errors instead: `syntax-errors.xsjs` gets TS1434, TS1005, TS1109 and TS1128, and `unterminated-string.xsjs` gets TS1002 (`test/xsjs-handover.test.ts`). The other rules run in both modes.

| File | Rule | Severity | QuickFixes |
| :--- | :--- | :--- | :--- |
| [`conditional-catch.xsjs`](xsjs/conditional-catch.xsjs) | `HANA-MIG-021` | warning | `Move the catch condition into the catch block` |
| [`conditional-catch.xsjs`](xsjs/conditional-catch.xsjs) | `HANA-MIG-022` | information | `Use 'Array.isArray(value)'` |
| [`deprecated-api.xsjslib`](xsjs/deprecated-api.xsjslib) | `HANA-MIG-020` | warning | — |
| [`injection.xsjs`](xsjs/injection.xsjs) | `HANA-SEC-010` | error | `Parameterize executeQuery() with '?' placeholders` |
| [`injection.xsjs`](xsjs/injection.xsjs) | `HANA-SEC-011` | warning | `Migrate $.db.getConnection() to $.hdb.getConnection()` |
| [`injection.xsjs`](xsjs/injection.xsjs) | `HANA-SEC-012` | warning | — |
| [`module-syntax.xsjslib`](xsjs/module-syntax.xsjslib) | `HANA-SYN-035` | error | — |
| [`row-by-row.xsjs`](xsjs/row-by-row.xsjs) | `HANA-PERF-201` | information | — |
| [`row-by-row.xsjs`](xsjs/row-by-row.xsjs) | `HANA-PERF-202` | warning | — |
| [`row-by-row.xsjs`](xsjs/row-by-row.xsjs) | `HANA-PERF-203` | information | — |
| [`syntax-errors.xsjs`](xsjs/syntax-errors.xsjs) | `HANA-SYN-031` | error | — |
| [`syntax-errors.xsjs`](xsjs/syntax-errors.xsjs) | `HANA-SYN-032` | error | `Replace 'FUNC' with 'function'` |
| [`syntax-errors.xsjs`](xsjs/syntax-errors.xsjs) | `HANA-SYN-033` | error | `Insert ','` |
| [`syntax-errors.xsjs`](xsjs/syntax-errors.xsjs) | `HANA-SYN-034` | error | — |
| [`unterminated-string.xsjs`](xsjs/unterminated-string.xsjs) | `HANA-SYN-030` | error | — |
