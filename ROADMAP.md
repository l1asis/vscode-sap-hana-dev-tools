# Project Roadmap

The goal is a complete, modern replacement for SAP HANA Studio (Eclipse) inside VS Code, for **XS Classic** as well as **XS Advanced / HDI** and **SAP HANA Cloud**.

This page shows what comes next. The [user guide](https://l1asis.github.io/vscode-sap-hana-dev-tools/) explains what the extension does today and [every setting](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/settings), the [changelog](./CHANGELOG.md) lists what each release brought, and the [open issues](https://github.com/l1asis/vscode-sap-hana-dev-tools/issues) hold the details of the plans.

## Plans

### Documentation (in progress)

* **User guide:** a getting started page, every rule explained, troubleshooting, and the migration of an example project from XS Classic to HDI.
* **Tutorial:** learn SQLScript and SAP HANA in chapters with exercises and solutions. It uses the extension to run them.

### Phase 4: Live Connection to SAP HANA (in progress)

Everything that works offline today keeps working without a connection.

* **Live database diagram:** draw the diagram from the connected database, to see what is really deployed.

### Phase 3: Offline Features (ongoing)

* **More performance checks:** find assigned values that are never read, `HAVING` conditions that belong in `WHERE`, and more slow patterns in loops and joins.
* **Columns in the database diagram:** see which columns a procedure or function reads and writes.
* **Command-line analyzer for CI:** check SAP HANA files in a pipeline without VS Code. On hold until a team needs it. A standalone language server for other editors is not planned.

### Under Consideration

These ideas are looked into first and may not be built:

* **SQLScript debugger:** breakpoints, stepping and variables in the debug views of VS Code. It waits until SAP publishes the interface of the database debugger.
* **Editing in the diagrams:** change calculation views in their graph, and tables in the database diagram.

## Feature Progress Matrix

* 🟢 **Complete:** shipped and covered by tests
* 🟡 **Partial:** the basics are shipped
* 🔵 **Planned:** part of a phase above
* ⚪ **None:** not planned yet, or not applicable (N/A)

| Artifact Family | Highlighting | Formatter | Offline Checks & IntelliSense | Migration | Activate / Deploy |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **SQL & SQLScript** (`.sql`, `.hdbprocedure`, `.hdbfunction`) | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟡 QuickFixes | 🟢 Complete |
| **HDI Headerless SQL** (`.hdbtabletype`, `.hdbprojectionview`, etc.) | 🟢 Complete | 🟢 Complete | 🟢 Complete | ⚪ N/A | 🟢 Complete |
| **Classic & HDI Tables/Views** (`.hdbtable`, `.hdbview`, `.hdbsequence`) | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟢 Complete |
| **CDS Models** (`.hdbdd`, `.hdbcds`) | 🟢 Complete | 🟢 Complete | 🟡 Syntax & IntelliSense | 🟢 Complete | 🟢 Complete |
| **XS JavaScript** (`.xsjs`, `.xsjslib`) | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟡 Hints & QuickFixes | 🟢 Complete |
| **XS OData** (`.xsodata`) | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟡 QuickFixes | 🟢 Complete |
| **Roles, Grants & JSON Configs** (`.hdbrole`, `.hdbgrants`, `.xsaccess`, `.hdiconfig`, etc.) | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟢 Complete |
| **Text Analysis** (`.hdbtextrule`, `.hdbtextlexicon`) | 🟢 Complete | ⚪ None | 🟡 Syntax | ⚪ N/A | 🟢 Complete |
| **Calculation Views & XML** (`.calculationview`, `.hdbcalculationview`) | 🟢 Complete | ⚪ None | 🟢 Complete | 🟡 QuickFixes | 🟢 Complete |

## Shipped

### Phase 1: Highlighting

* [Highlighting](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/highlighting) of every documented [file type](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/file-types) of XS Classic, HDI and SAP HANA Cloud.

### Phase 2: Formatting

* [Formatting](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/formatting) of SQL, SQLScript, CDS, XSJS, OData services, classic files, roles and JSON.

### Phase 3: Offline Features

* [Checks and QuickFixes](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/checks) for syntax, security, performance, names and types, also across files, and for [a whole workspace](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/workspace-analysis) at once.
* [IntelliSense](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/intellisense) for SQL and SQLScript, CDS, OData services and classic roles, and for the objects of your workspace.
* [Navigation and renames](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/navigation-and-rename) of variables, database objects, columns and files, with a call hierarchy.
* [XSJS](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/xsjs) with the JavaScript features of VS Code and types for the `$` API.
* [Database diagram](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/database-diagram) of tables, views and code, to arrange, save and export.
* [Calculation view graph](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/calculation-view-graph) with the path of each column.
* [Migration](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/migration) between XS Classic and HDI, and hints for SAP HANA Cloud.
* [New artifacts and snippets](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/new-artifacts) from templates.

### Phase 4: Live Connection to SAP HANA

* [Connections](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/connections) to SAP HANA databases and HDI containers, also from service bindings and service keys, with a role, encryption and the password in the secret storage of VS Code.
* [Database catalog](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/catalog): browse schemas and objects, open definitions, generate SQL, and go from an object to its file and back.
* [Database objects in the editor](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/intellisense#objects-of-the-connected-database): completion, hover, parameter hints and the check for unknown columns also know the objects that exist only in the database.
* [Data preview](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/data-preview): see the rows of a table or view, filter and sort them in the database, and enter input parameters. [Export](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/export-data) all of them to a file, or [import](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/import-data) a CSV file.
* [Running SQL](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/run-sql): run a statement, selection or file, read the results in a grid, export them, and see the [plan of a query](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/query-plan). An [SQL console](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/sql-console) keeps its session.
* [XS Classic repository](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/xs-classic-repository): download and compare packages, and check, activate, save and delete files from the editor, with the errors on their lines. [From a system to Git](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/from-system-to-git) shows the first steps.
* [HDI deployment](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/hdi-deployment): deploy, compare and undeploy files of an HDI container from the editor, with the errors on their lines.
* [Git](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/git): activate or deploy the changed files together, check them before each commit, and after a branch switch. [Working in a team](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/team-workflow) has a workflow and sample pipelines.
