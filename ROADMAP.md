# Project Roadmap

Our goal is to provide a complete, modern replacement for SAP HANA Studio (Eclipse) inside VS Code—supporting both **XS Classic (XSC)** and **XS Advanced / HDI (XSA)** workflows.

## Feature Progress Matrix

**Legend:**

* 🟢 **Complete** — Shipped and covered by unit tests
* 🟡 **In Progress / Partial** — Basic support shipped; expanding edge cases
* 🔵 **Planned (Next Up)** — Scheduled for upcoming milestones
* ⚪ **Backlog / N/A** — Future phase or not applicable to this artifact

| Artifact Family | Syntax Highlighting | AST Formatter | Offline LSP, Linter & Suggestions | XSC <-> XSA Migrator | Live DB Activate / Deploy |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **SQL & SQLScript** (`.sql`, `.hdbprocedure`, `.hdbfunction`) | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟡 QuickFixes | ⚪ Phase 4 |
| **HDI Headerless SQL** (`.hdbtabletype`, `.hdbprojectionview`, etc.) | 🟢 Complete | 🟢 Complete | 🟢 Complete | ⚪ N/A | ⚪ Phase 4 |
| **Classic & HDI Tables/Views** (`.hdbtable`, `.hdbview`, `.hdbsequence`) | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟢 Complete | ⚪ Phase 4 |
| **CDS Models** (`.hdbdd`, `.hdbcds`) | 🟢 Complete | 🟢 Complete | 🟡 Syntax & Hints | 🟢 Complete | ⚪ Phase 4 |
| **XS JavaScript** (`.xsjs`, `.xsjslib`) | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟡 `$.db`/`$.repo` | ⚪ Phase 4 |
| **XS OData** (`.xsodata`) | 🟢 Complete | 🟢 Complete | 🟡 Syntax & Hints | 🟡 Guidance | ⚪ Phase 4 |
| **Roles, Grants & JSON Configs** (`.hdbrole`, `.hdbgrants`, `.xsaccess`, `.hdiconfig`, etc.) | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟢 Complete | ⚪ Phase 4 |
| **Text Analysis (CGUL)** (`.hdbtextrule`, `.hdbtextlexicon`) | 🟢 Complete | ⚪ Backlog | 🟡 Syntax Checks | ⚪ N/A | ⚪ Phase 4 |
| **Calculation Views & XML** (`.calculationview`, `.hdbcalculationview`) | 🟢 Complete | ⚪ Backlog | 🟢 Schema & Graph | 🟡 Suffix Rename | ⚪ Phase 4 |

---

## Engineering Phases

### Phase 1: Universal Syntax Highlighting (Completed)

* [x] Every documented XS Classic, XS Advanced / HDI, and SAP HANA Cloud file suffix registered (115 extensions), listed in `docs/specs/artifacts/artifact-registry.md` and kept in sync by a test.
* [x] Embedded SQL highlighting inside classic `.hdbview` and `.hdbsequence` files.
* [x] HANA Cloud SQL keywords, vector types (`REAL_VECTOR`, `HALF_VECTOR`), and `SQLSCRIPT_*` libraries.
* [x] Refine edge-case grammar rules for CGUL rule bodies (`.hdbtextrule`) and complex `.xsodata` annotations.

### Phase 2: Formatters Across All Design-Time Artifacts (Completed)

* [x] Configurable HANA SQL & SQLScript formatter (`hanasql.format.*`) with HDI procedure semicolon safety and `-- hanasql-format off` pragmas.
* [x] Dedicated formatter for classic key-value artifacts (`.hdbtable`, `.hdbstructure`, `.hdbview`, `.hdbsequence`, `.hdbschema`, `.hdbti`, `.hdbtid`, `.hdbtim`, `.xshttpdest`).
* [x] AST formatter for `.hdbdd` / `.hdbcds` and `.xsodata` service definitions.
* [x] Tolerant JSON/JSONC formatter covering 29 JSON-based design-time artifacts (`.hdiconfig`, `.hdbgrants`, `.xsaccess`, `.xsapp`, `.hdbrole` HDI, etc.), classic `.hdbrole` DSL formatter, and `.hdbmigrationtable` section formatter.
* [x] XSJS / `.xsjslib` formatting via virtual-document delegation to VS Code's built-in JS/TS formatter with `hanasql-format off` pragma masking, plus `package.json` `defaultFormatter` bindings across all formatted languages.

### Phase 3: Offline Language Server (LSP), Static Analyzers & Migration Assistant (Core Shipped — Expanding Rules)

* [x] **XSJS, XSDS & XSUnit IntelliSense:** Inject generated `xsjs.d.ts` definitions (`$.*`, `sap.hana.xs.libs.dbutils.*`, `sap.hana.testtools.*`, `jasmine.*`, XSUnit BDD globals) and register zero-config Completion, Hover, and SignatureHelp plus `$.import(...)` module resolution for `.xsjs` and `.xsjslib`.
* [x] **SQL, SQLScript & Artifact Suggestions:** Keyword/type/function/system-variable completions, hover docs, signature help, `USING [SYS.]SQLSCRIPT_*` library member resolution (`alias:member`), local `DECLARE`/parameter `:var` completions, JSON/Classic KV property suggestions, and native SAP HANA code snippets.
* [x] **Offline Syntax Error Diagnostics & QuickFixes (`HANA-SYN-001` – `HANA-SYN-046`):**
  * Indentation- and nesting-aware delimiter recovery (`()`, `[]`, `{}`), lexical quote/comment validation (including same-line quote-chain localization), compound block matching (`BEGIN..END`, `IF..END IF`, `FOR..END FOR`), and anchored keyword typo QuickFixes across SQL, SQLScript, Classic KV, CDS, `.xsodata`, `.hdbrole`, and `.hdbmigrationtable`.
  * Strict `SELECT` clause ordering (`HANA-SYN-027`), routine header / compound block / `.hdblibrary` declaration ordering and QuickFixes (`HANA-SYN-028`), read-only `FUNCTION` / `READS SQL DATA` and `.hdbtrigger` legality (`HANA-SYN-029`), strict headerless HDI root & aggregated trailing-statement QuickFixes (`HANA-SYN-004`).
  * Recovery JSON/JSONC parser across 29 JSON artifacts with trailing-comma QuickFixes (`HANA-SYN-010` – `HANA-SYN-011`), plus regex- and template-aware `.xsjs`/`.xsjslib` syntax diagnostics (`HANA-SYN-030` – `HANA-SYN-034`).
  * XML well-formedness checks with exact positions for calculation views and the other XML artifacts (`HANA-SYN-012`), and CGUL rule-file checks for unclosed strings, unbalanced brackets, and misspelled `#` directives.
  * Consuming parsers for routine headers (`HANA-SYN-040`), statement starters (`HANA-SYN-041`), clauses and Pratt expressions (`HANA-SYN-042`), and dynamic SQL (`HANA-SYN-043`), validated against the SQL / SQLScript conformance harness (`npm run conformance`).
  * `TOP` or `ORDER BY` in a correlated subquery, which SAP HANA rejects with error 309 (`HANA-SYN-044`).
  * Data types that SAP HANA does not have, such as `MONEY` or `UUID`, in columns and `CAST`: SQL error 264 (`HANA-SYN-046`).
* [x] **New Artifacts from Templates:** `SAP HANA: New Artifact…` creates design-time files with a valid skeleton, the right file name and the HDI namespace or XS Classic package of their folder.
* [x] **SQLScript Performance & Security Static Analyzers:**
  * Flag performance anti-patterns (`HANA-PERF-001` – `HANA-PERF-007`: legacy `CE_*` functions, mixing `CE_*` with SQL, cursor loops, `SELECT *`, DML in loops, dynamic SQL/DDL, `CARDINALITY`/`TRACE`) and error-handling gaps (`HANA-LINT-001` – `HANA-LINT-002`: empty `EXIT HANDLER`, unreliable `::ROWCOUNT`).
  * Performance Guide rules: SQL tuning (`HANA-PERF-008` – `HANA-PERF-014`: `NOT IN` subqueries, disjunctive `EXISTS`, `UNION`, outer join and calculated join predicates, column-side conversions, `CREATE TABLE` without `COLUMN`; `HANA-PERF-023`: `FROM` items or joined sides that no condition relates, a cross product, with the columns and keys of the workspace index), SQLScript guidelines (`HANA-PERF-015` – `HANA-PERF-019`, `HANA-LINT-003` – `HANA-LINT-005`: `UNION` accumulation in loops, `ARRAY_AGG` cell access, busy waiting, positional `CALL`, `SELECT` in scalar UDFs, `SELECT INTO` without empty-result handling, unassigned and unused variables), and calculation view tuning (`HANA-PERF-101` – `HANA-PERF-108`: join cardinality, Optimize Join Columns, calculated attributes and measures in joins and filters, filter push-down blockers, column engine expressions).
  * Troubleshooting Guide rules: CSV imports without `THREADS` / `BATCH` (`HANA-PERF-021`), the ESX or HEX engine turned off (`HANA-PERF-022`), `EXEC 'COMMIT'` / `'ROLLBACK'` replaced with the SQLScript statement and a leftover `IGNORE_PLAN_CACHE` hint (`HANA-PERF-006`).
  * Row order: `ORDER BY` that SAP HANA does not keep, in subqueries, views, CDS views, `INSERT ... SELECT` and table variables that only later queries read (`HANA-PERF-020`). Also code that depends on such an order: sorted table function results, and `TOP`, `LIMIT`, `STRING_AGG` or `ROW_NUMBER` over a sorted source (`HANA-LINT-009`).
  * Conditions that a literal `NULL` keeps from being true: `= NULL`, `<> NULL`, `NOT IN` with `NULL` in the list, `WHEN NULL` of a simple `CASE` (`HANA-LINT-011`).
  * `UPDATE` and `DELETE` without `WHERE`, as an optional hint that is off by default (`HANA-LINT-012`).
  * Flag security risks (`HANA-SEC-001` – `HANA-SEC-042`: dynamic SQL string concatenation without `USING` bind variables, `SQL SECURITY DEFINER` escalation, XSJS `$.db`/`$.response.setBody`, `.xsaccess`, `.hdbrole`, `.hdbgrants`, and `.hdbrevokes` least-privilege rules) and Calculation View XML schema/graph errors (`HANA-LINT-101` – `HANA-LINT-107`), and the columns that a calculation view reads from its data sources against the workspace index (`HANA-LINT-108`).
* [x] **Interactive XSC <-> XSA Migration CodeActions (`HANA-MIG-001` – `HANA-MIG-020`):**
  * Bidirectional AST conversion between classic `.hdbtable`/`.hdbview`/`.hdbsequence` and HDI DDL, plus `.hdbrole` -> JSON, `.hdbdd` -> `.hdbcds`, and `.hdbstructure` -> `.hdbtabletype` CodeActions and Command Palette commands, with source comments preserved.
  * Hints for XS Classic suffixes that HDI renamed, replaced, or dropped, with a file-rename QuickFix where the content stays valid (`HANA-MIG-013`).
  * Inline deprecation hints and AST QuickFixes for legacy `$.db` / `$.repo` calls and `CE_*` functions.
* [x] **Function Catalog:** All 564 entries in `builtin-functions.json` carry real signatures, descriptions, return types, and platform tags from the SAP references, feeding Hover, Signature Help, and Completion.
* [x] **Configuration Parameter Catalog:** The 1,243 public parameters of the Platform and Cloud Configuration Parameter References (`configuration-parameters.json`, facts only) drive completion and hover inside `ALTER SYSTEM ALTER CONFIGURATION` literals, and `HANA-LINT-201` – `HANA-LINT-206` (unknown keys with a typo QuickFix, values outside their restrictions, the `SYSTEM` layer on Cloud, keys missing from the target's reference, layer restrictions, system-managed parameters).
* [x] **System View & AFL Procedure Catalogs:** The 93 `_SYS_STATISTICS` views, tables and procedures (Platform and Cloud columns) and 430 PAL, APL and BFL procedures (`system-views.json`, `afl-procedures.json`, facts only) drive completion after their schema, hover cards and procedure signature help. The 631 `SYS` system and monitoring views and `DUMMY` add bare names after `FROM` and `JOIN` through their public synonyms (`hanasql.sql.systemObjects`). The XS JavaScript Reference's `@sap/xsjs` differences tag 53 XSJS APIs for hover, `xsjs.d.ts` and `HANA-MIG-020`.
* [x] **SQLScript Rename & References:** One token-based resolver for the local symbols of SQLScript bodies, with nested block scopes, drives Rename Symbol (conflict checks, Refactor Preview for column-like and dynamic SQL edits), Find All References, Go to Definition, and Document Highlight. Variable hover reads the same resolver: type, `CONSTANT`, defaults and values, and the last write above; XSJS bindings show `var` / `let` / `const` with literal types and values.
* [x] **Semantic Highlighting for SQL and SQLScript:** Parameters, variables, constants, table variables, cursors and conditions by their declarations; columns and aliases named like keywords; keywords of a clause that a line break splits; and tables, views, table types, functions, procedures, libraries and sequences by their kind in the workspace index. The grammar stays the base layer.
* [x] **String Literal Refactors:** Split a SQL string literal at the cursor into a `||` chain (inline or onto a new line), and join a chain of literals back into one, only where the value stays the same. A chain of literals in `EXEC` / `EXECUTE IMMEDIATE` is static SQL for the dynamic SQL checks, like a single literal.
* [x] **Target Platform Setting:** `hanasql.analyze.targetPlatform` (`auto` | `xsc` | `xsa` | `hdi` | `cloud`) escalates `CE_*` operators to errors on `cloud` and hides HDI migration hints on `xsc`. `xsa` is an alias of `hdi`.
* [x] **Finish the Consuming Parser:** Inside every statement it parses (queries, DML, `DECLARE`, assignments, `RETURN`, `CALL`, `SIGNAL`, conditions, views, tables, sequences), the consuming clause parser reports the comma, operator and clause mistakes of `HANA-SYN-023` – `HANA-SYN-025` with their QuickFixes, including missing commas in table, index, statistics, and partition DDL. The token heuristics only cover what the parser does not model.
* [x] **Platform-Aware Filtering:** `hanasql.targetPlatforms` names several platforms (`["xsc", "xsa"]`, `["hdi", "cloud"]`). When it and the single value are left at their defaults, `.xsapp`, `.xsaccess`, `.hdiconfig` and `mta.yaml` files choose the platforms. Completion offers only catalog entries of those platforms, and hover and signature help mark the others. Platform rules follow the set: `CE_*` errors for Cloud alone, migration hints off for XS Classic alone.
* [x] **Analyzer Configuration:** `hanasql.analyze.rules` turns single rules off or changes their severity. `hanasql-analyze-disable-next-line`, `-disable` / `-enable` and `-disable-file` comments work in every language that has comments, never inside strings. Native `@AnalyzerSuppress`, `@pushscope` and `@popscope` pragmas are honored. QuickFixes suppress a rule on the line, in the file, or in the workspace settings.
* [x] **Analyze Workspace:** **SAP HANA: Analyze Workspace** and **Analyze Folder** check every SAP HANA file of the open folders, honoring `files.exclude`, `search.exclude`, `files.associations` and `hanasql.analyze.workspace.exclude`, with a file limit and cancellation. The results stay in the Problems panel and are checked again when a file closes, changes on disk or the settings change. A per-rule and per-file summary sizes a migration. File discovery and language mapping have no VS Code dependency, ready for the command-line analyzer.
* [x] **Optional Style Diagnostics:** Off-by-default style rules that use the same per-rule settings: mixed operators, letter case and comma positions against the file's dominant form or the formatter settings (`hanasql.analyze.styleConsistency`), and the prefixes of SQLScript parameters, locals, cursors and table types (`hanasql.analyze.namingConventions`, an `importExport` preset or your own prefixes per kind).
* [ ] **Visual Performance Rules:** Turn the PlanViz `Before` -> `After` optimizer and execution-engine diagrams of the SAP HANA Performance & Troubleshooting guides into additional `HANA-PERF-*` diagnostics and QuickFixes.
* [ ] **Command-Line Analyzer for CI:** Run the offline analyzer over files and folders from the command line, with a severity threshold for the exit code and text or JSON output, so CI can check HANA artifacts without VS Code. A standalone language server for other editors is not planned.
* [x] **Offline Workspace Schema Index:** Per-document parse cache and a cross-file index of tables, views, table types, routines, libraries, CDS entities, calculation views, synonyms and sequences, from artifacts and `.sql` scripts, for table and column completion, hover, signature help, Go to Definition and the outline in SQL and SQLScript (`docs/specs/diagnostics/workspace-index.md`).
* [x] **Cross-File Checks:** `CALL` statements and calls of user-defined functions against the parameters of routines of other files (`HANA-LINT-410`, `HANA-LINT-416`), the columns that queries, `INSERT`, `UPDATE`, `UPSERT`, `MERGE` and `DELETE` name (`HANA-LINT-415`), indexed table types of parameters and variables (`HANA-LINT-413`, `HANA-LINT-414`), and the targets, data files and column mappings of table data (`HANA-LINT-501` – `HANA-LINT-507`), read from the workspace index. Design-time files whose suffix no `.hdiconfig` maps to a build plug-in (`HANA-LINT-601`), objects that two files of one container or package define (`HANA-LINT-801`), and added columns that a table has (`HANA-LINT-802`).
* [x] **Database Object References & Rename:** Find All References and Rename for tables, views, routines, synonyms and CDS entities across the workspace, including file names, grants, roles, named-argument callers, library members and variables, the SQL strings and XSDS calls of XSJS code, OData services, table data, table imports and analytic privileges.
* [x] **Column References & Rename:** Find All References and Rename for the columns of tables, views and table types and the elements of CDS entities and types with their associations and structures, through `WITH` queries, derived tables and table variables, in keys, constraints, indexes, foreign keys, CDS associations with the columns generated from them, Classic `.hdbtable` files, dynamic SQL and the SQL strings of XSJS code, table data with the header of its data files, table imports, OData services, calculation views with their nodes, and analytic privileges; views keep their columns with an alias.
* [x] **Call Hierarchy of Database Objects:** Incoming and outgoing calls of routines, and the views, routines, synonyms and calculation views that read tables, views and CDS entities, over several levels, in VS Code's Call Hierarchy view.
* [x] **Column Completion Without a Qualifier:** Columns of the statement's tables in select lists and conditions, and typed view columns.
* [x] **Workspace Index Relations:** Foreign keys, CDS associations and view sources in the index, for join condition completion and the call hierarchy.
* [x] **Database Diagram:** A read-only diagram of the tables, views, table types and CDS entities of the workspace index, with their columns, keys, foreign keys, associations and view sources, the system views they read with the columns of the catalog, and placeholders for other objects outside the workspace (`docs/specs/diagnostics/database-diagram.md`). Cardinality at both ends as crow's foot marks or text, from what the files declare; stepped, curved or straight lines. Workspace, folder and per-object views that expand step by step, filters, search, keyboard navigation, theme colors, and export to SVG, PNG and Mermaid `erDiagram` text.
* [x] **Procedures and Functions in the Database Diagram:** Procedures, functions and libraries as an option of the diagram, with their parameters or public members, a line for what they read, write, call and take as a parameter type, and a mark for SQL built at run time (`docs/specs/diagnostics/database-diagram.md`).
* [x] **Saved Database Diagrams:** Move, hide and group the objects of a diagram and collapse their columns, with undo, and save the arrangement in a `.hanadiagram.json` file of the workspace that opens in a diagram editor (`docs/specs/diagnostics/database-diagram-file.md`). Objects are named by their qualified names in a stable, sorted file: objects that no longer exist are reported in the diagram, and new ones that match its filters are placed next to their neighbours.
* [x] **Calculation View Graph:** A read-only graph of a calculation view beside its XML, with its data sources, nodes and semantics node, at the places the modeler saved or in an automatic layout. The graph follows the active text editor or is locked to its file, both share the selection, and each node shows its `HANA-LINT-1xx` and `HANA-PERF-1xx` findings. A panel lists the contents of a node, and the lineage of a column is highlighted, down to the data sources or up to the output columns that are made from it (`docs/specs/diagnostics/calculation-view-graph.md`).
* [x] **XSDS Object Completion:** Database objects of the workspace index in XSDS (`$.import("sap.hana.xs.libs.dbutils", "xsds")`) entity imports, and the fields of the imported entities.
* [x] **Cross-File Row Order Check:** Report callers that depend on the sort of a table function, view or called procedure, using the workspace index.
* [x] **Database Objects in Artifact Files:** Go to Definition, hover and completion of indexed objects in CDS models, calculation views, synonyms, grants, roles, OData services, table imports and analytic privileges, where Find All References and Rename already read them.
* [x] **Input Parameters of Calculation Views:** Completion, hover and Go to Definition of `PLACEHOLDER."$$<name>$$"` in queries, with the type, the default and whether a value is mandatory, from the XML of the view.
* [ ] **File Renames in the Explorer:** Update the references to an object that its file names, and the entries that name the file, when the file is renamed or moved.
* [x] **Parameter Name Hints:** Inlay hints with the parameter names of positional arguments in `CALL` statements and, as an option, in calls of user-defined functions.
* [x] **OData Column Checks:** The columns that OData services name in keys, property lists, ETags, aggregates and associations against the workspace index, the lengths of association lists, and key columns without a property (`HANA-LINT-701` – `HANA-LINT-704`).
* [ ] **SQL Statement Checks:** Report what SAP HANA rejects, such as inserts that leave out a required column.
* [x] **Named Arguments QuickFix:** Name the arguments of positional `CALL` statements (`HANA-PERF-018`) from the parameters of the called procedure.
* [x] **Structural Folding & Expand Selection:** Fold blocks, branches, loops, statements, clauses, subqueries and comments by the parsed structure, and expand a selection from a token to an expression, clause, statement and block.
* [x] **Go to Type Definition:** Jump from a variable, parameter or `RETURNS` to the table type, table or view it is declared with, in the same file or through the workspace index.

### Phase 4: Live HANA Connectivity, `_SYS_REPO` & Git Integration

* [ ] **Connectivity & System View Specs:** Specify the `_SYS_REPO` / `SYS.REPOSITORY_REST` (`SapBackPack`), `_SYS_DI`, and `@sap/hana-client` wire/SQL contracts in `docs/specs/connectivity/` and `docs/specs/catalogs/system-views.json`.
* [ ] Secure connection manager powered by `@sap/hana-client` and VS Code `SecretStorage`.
* [ ] Live catalog explorer and schema-aware SQL autocomplete (`SYS.TABLES`, `SYS.VIEWS`, `SYS.PROCEDURES`).
* [ ] **XS Classic Repository Engine:** Check, Save Inactive, and Activate directly against `_SYS_REPO` / `SYS.REPOSITORY_REST` with line-level error diagnostics.
* [ ] **Git + HANA Sync Workflow:** Transactional "Activate-before-Commit" guard and branch-switch batch activation.
