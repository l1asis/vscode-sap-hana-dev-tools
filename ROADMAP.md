# Project Roadmap

The goal is a complete, modern replacement for SAP HANA Studio (Eclipse) inside VS Code, for **XS Classic** as well as **XS Advanced / HDI** and **SAP HANA Cloud**.

This page shows what comes next. The [user guide](https://l1asis.github.io/vscode-sap-hana-dev-tools/) explains what the extension does today and [every setting](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/settings), the [changelog](./CHANGELOG.md) lists what each release brought, and the [open issues](https://github.com/l1asis/vscode-sap-hana-dev-tools/issues) hold the details of the plans.

## Plans

### Documentation (in progress)

* **User guide:** a getting started page, every rule explained, troubleshooting, and the migration of an example project from XS Classic to HDI.
* **Tutorial:** learn SQLScript and SAP HANA in chapters with exercises and solutions. It starts once the extension can run SQL.

### Phase 4: Live Connection to SAP HANA (in progress)

Everything that works offline today keeps working without a connection.

* **Connections to HDI containers:** read the login from a service binding or a service key.
* **XS Classic packages:** download packages of the repository and compare them with your workspace.
* **HDI deployment:** deploy a file or folder to an HDI container from the editor, with the build messages on the files.
* **Catalog explorer:** browse the schemas and objects of the connected database.
* **Database objects in the editor:** completion, hover and checks also know the objects that exist only in the database.
* **Run SQL:** run a statement or file and read the results in a grid, preview the data of a table, and see the plan of a query.
* **Live database diagram:** draw the diagram from the connected database, to see what is really deployed.
* **Git and SAP HANA in step:** activate or deploy the changed files before a commit and after a branch switch.

### Phase 3: Offline Features (ongoing)

* **More performance checks:** find assigned values that are never read, `HAVING` conditions that belong in `WHERE`, and more slow patterns in loops and joins.
* **Columns in the database diagram:** see which columns a procedure or function reads and writes.
* **Command-line analyzer for CI:** check SAP HANA files in a pipeline without VS Code. On hold until a team needs it. A standalone language server for other editors is not planned.

### Under Consideration

These ideas are looked into first and may not be built:

* **SQLScript debugger:** breakpoints, stepping and variables in the debug views of VS Code.
* **Editing in the diagrams:** change calculation views in their graph, and tables in the database diagram.

## Feature Progress Matrix

* 🟢 **Complete:** shipped and covered by tests
* 🟡 **Partial:** the basics are shipped
* 🔵 **Planned:** part of a phase above
* ⚪ **None:** not planned yet, or not applicable (N/A)

| Artifact Family | Highlighting | Formatter | Offline Checks & IntelliSense | Migration | Activate / Deploy |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **SQL & SQLScript** (`.sql`, `.hdbprocedure`, `.hdbfunction`) | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟡 QuickFixes | 🟡 XS Classic |
| **HDI Headerless SQL** (`.hdbtabletype`, `.hdbprojectionview`, etc.) | 🟢 Complete | 🟢 Complete | 🟢 Complete | ⚪ N/A | 🔵 Phase 4 |
| **Classic & HDI Tables/Views** (`.hdbtable`, `.hdbview`, `.hdbsequence`) | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟡 XS Classic |
| **CDS Models** (`.hdbdd`, `.hdbcds`) | 🟢 Complete | 🟢 Complete | 🟡 Syntax & IntelliSense | 🟢 Complete | 🟡 XS Classic |
| **XS JavaScript** (`.xsjs`, `.xsjslib`) | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟡 Hints & QuickFixes | 🟡 XS Classic |
| **XS OData** (`.xsodata`) | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟡 QuickFixes | 🟡 XS Classic |
| **Roles, Grants & JSON Configs** (`.hdbrole`, `.hdbgrants`, `.xsaccess`, `.hdiconfig`, etc.) | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟢 Complete | 🟡 XS Classic |
| **Text Analysis** (`.hdbtextrule`, `.hdbtextlexicon`) | 🟢 Complete | ⚪ None | 🟡 Syntax | ⚪ N/A | 🟡 XS Classic |
| **Calculation Views & XML** (`.calculationview`, `.hdbcalculationview`) | 🟢 Complete | ⚪ None | 🟢 Complete | 🟡 QuickFixes | 🟡 XS Classic |

## Shipped

### Phase 1: Highlighting

* [Highlighting](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/highlighting) of every documented file type of XS Classic, HDI and SAP HANA Cloud.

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

* [Connections](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/connections) to SAP HANA databases, with a role, encryption and the password in the secret storage of VS Code.
* [XS Classic repository](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/xs-classic-repository): check, activate, save and delete files from the editor, with the errors on their lines.
