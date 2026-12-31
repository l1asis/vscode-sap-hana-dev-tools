# Developer Tools for SAP HANA

[![Visual Studio Marketplace Version](https://vsmarketplacebadges.dev/version/l1asis.sap-hana-dev-tools.svg)](https://marketplace.visualstudio.com/items?itemName=l1asis.sap-hana-dev-tools)
[![Open VSX](https://img.shields.io/open-vsx/v/l1asis/sap-hana-dev-tools?label=Open%20VSX)](https://open-vsx.org/extension/l1asis/sap-hana-dev-tools)

Language support for **SAP HANA XS Classic (XSC)**, **XS Advanced (XSA) / HDI**, and **SAP HANA Cloud**, all in VS Code and without a database connection.

Open a `.hdbprocedure`, `.hdbtable`, `.hdbdd`, `.xsjs`, or `.hdbrole` file and you get highlighting, formatting, error checking, completion, and migration help right away. Nothing to set up and no server to run.

![Formatting an untidy SQLScript procedure, fixing an SQL injection with a QuickFix, and converting an XS Classic table to HDI](docs/media/demo.gif)

## What You Get

| Feature | What it does |
| :--- | :--- |
| **Highlighting** | 116 file extensions, from classic repository artifacts to HDI and HANA Cloud SQL. |
| **Formatting** | SQLScript, CDS, `.xsodata`, classic key-value files, JSON configs, and roles. It never breaks a design-time artifact. |
| **Error checking** | Finds syntax errors as you type, many with a QuickFix. Also flags security and performance problems in SQLScript and XSJS. |
| **IntelliSense** | Completion, hover docs, and signature help for 593 built-in functions, those of the `SQLSCRIPT_*` libraries and GraphScript included, and for the XSJS `$` API. Rename, references, and go to definition for SQLScript variables, and for tables, views, routines, CDS entities and their columns across the workspace. |
| **Database diagram** | Draws the tables, views, table types and CDS entities of the workspace with their columns, keys, foreign keys, associations and view sources, offline; on request also the procedures, functions and libraries with what they read, write and call. Arrange it and save it in a file of the workspace. Exports to SVG, PNG and Mermaid. |
| **Calculation view graph** | Draws the nodes of a `.calculationview` or `.hdbcalculationview` file next to its XML, offline and read-only: data sources at the bottom, the semantics node at the top, with the problems and the contents of each node, and the path of a column down to its data sources. |
| **Migration** | Converts classic `.hdbtable`, `.hdbview`, `.hdbsequence`, `.hdbstructure`, `.hdbrole`, and `.hdbdd` files to HDI syntax. Tables, views, and sequences also convert back. |
| **New artifacts** | Creates a table, view, procedure, role, OData service and more from a template, with the right file name and namespace. |
| **Snippets** | Starter templates for procedures, functions, tables, CDS entities, roles, and XSJS queries. |

The [user guide](https://l1asis.github.io/vscode-sap-hana-dev-tools/) explains each feature and [every setting](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/settings), with limits and examples.

## Highlighting

* **Classic and HDI in one place:** `.hdbtable`, `.hdbview`, and `.hdbsequence` can hold either classic key-value syntax (`table.columns = [...]`) or HDI SQL DDL. The extension detects which one you have.
* **Embedded code:** SQL in the strings of classic `.hdbview` and `.hdbsequence` files, R and GraphScript in the bodies of procedures, and the `$` API in XSJS.
* **Colors by meaning:** parameters, variables, table variables and cursors look different, and so do the tables, views and routines of your workspace. A column named `date` looks like a column.

More in the guide: [Highlighting](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/highlighting)

## Formatting

Press `Shift+Alt+F` to format a file. In SQL and XSJS files, **Format Selection** formats only the selected lines.

* **Files:** SQL and SQLScript, CDS, `.xsodata`, classic key-value files, JSON, roles and migration tables. XSJS uses VS Code's JavaScript formatter.
* **No stray semicolons:** HDI artifacts such as `.hdbprocedure` must not end in `;`, so the formatter never adds one there.
* **Your names stay as written:** quoted names, strings and comments keep their text.
* **Opt out where you need to:** code between `-- hanasql-format off` and `-- hanasql-format on` keeps your own layout.

Run **SAP HANA SQL: Open Formatter Settings** to see every option, or add them to `settings.json`:

```jsonc
{
  "[hanasql]": { "editor.formatOnSave": true, "editor.tabSize": 2 },
  "hanasql.format.keywordCase": "upper",       // "upper" | "lower" | "preserve"
  "hanasql.format.maxLineLength": 100,         // 0 = no line wrapping
  "hanasql.format.commaPosition": "leading",   // "trailing" | "leading"
  "hanasql.format.trailingSemicolon": "add"    // "preserve" | "add" | "remove"
}
```

More in the guide: [Formatting](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/formatting)

## Error Checking & QuickFixes

The checks run offline as you type. Each problem has a rule ID, such as `HANA-SEC-001`, and many have a QuickFix (`Ctrl+.`). A check that needs other files reads them from your workspace, and stays silent when they don't show the problem for certain.

| Rules | What they find |
| :--- | :--- |
| **Syntax** | Unclosed strings and brackets, `BEGIN` without `END`, misspelled keywords, clauses in the wrong order, and SQLScript that SAP HANA rejects. Covers SQL, CDS, classic files, JSON, XML and XSJS |
| **Security** | SQL built by joining strings, `SQL SECURITY DEFINER` with dynamic SQL, risky XSJS calls, and overly broad `.xsaccess`, roles and grants |
| **Performance** | `CE_*` functions, `SELECT *`, cursor loops, statements inside loops, cross products, and conversions for every row |
| **Reliability** | Swallowed errors, unused variables, a missing `:`, comparisons with `NULL`, and code that relies on a row order |
| **Names, types and values** | Undeclared or repeated names, writes to constants, and literals that a type cannot hold |
| **Calls** | Arguments that don't fit a procedure, a built-in function or your own function |
| **Queries** | Unknown or ambiguous columns, columns missing in `GROUP BY`, and results that don't fit the declared table |
| **Inserts, updates and merges** | Values that don't fit the columns, and `NULL` for required ones |
| **Table definitions** | Invalid data type sizes, names given twice, foreign keys without a matching key, and exceeded limits |
| **Cursors** | Undeclared cursors, `FETCH` from a closed cursor, and a wrong number of variables |
| **Objects defined twice** | Two files that define the same object, and repeated `CREATE` statements in a script |
| **Configuration** | Unknown keys, values and layers in `ALTER SYSTEM ALTER CONFIGURATION` |
| **Artifacts** | Errors in `.hdbtabledata` imports, OData services, calculation views and `.hdiconfig` files |
| **Migration** | Classic code and file suffixes that will not deploy to HDI, XS Advanced or SAP HANA Cloud |
| **Style and naming** (off by default) | Mixed spellings, and SQLScript names without the prefix of your convention |

* **Target platforms:** set `hanasql.targetPlatforms` to the platforms you deploy to, such as `["xsc", "xsa"]`, and checks and completion follow. By default, the files of the workspace decide.
* **Suppression:** `hanasql.analyze.rules` turns a rule off or changes its severity, and the light bulb of a problem silences it on its line, in its file or in the workspace.

More in the guide: [Checks and QuickFixes](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/checks)

### Analyze a Whole Workspace

The checks run on open files. To check a whole project, such as an exported XS Classic repository before a migration, run **SAP HANA: Analyze Workspace**, or **SAP HANA: Analyze Folder** from the Explorer menu of a folder. The **Problems** panel lists every finding, and the **SAP HANA Analysis** output channel counts them per rule and file.

More in the guide: [Analyze a whole workspace](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/workspace-analysis)

## IntelliSense

The extension reads the database objects of your files in the background, without a database connection. Completion, hover, navigation and the diagrams use them.

* **Completion:** keywords, data types, functions, system views, the tables and columns of your workspace, and whole join conditions.
* **Hover and parameter hints:** all 593 built-in functions, keywords, data types and variables, and your own tables, columns and routines with their comments.
* **Navigation:** Go to Definition, Find All References, symbol search and call hierarchy across all files.
* **Rename:** variables in a routine, and tables, views, routines and columns in every file that names them. Uncertain places wait for you in the Refactor Preview.
* **Light bulb:** expand `*` into columns, name the arguments of a `CALL`, generate statements for a table or routine, and split or join strings.
* **Folding and Expand Selection:** by the structure of the code, whatever the indentation.
* **XSJS:** JavaScript features from VS Code's own TypeScript service, with types for the `$` API, XSDS and XSUnit, and with your libraries and CDS entities.
* **Database diagram:** **SAP HANA: Open Database Diagram** draws the workspace or a folder. Arrange, save and export it.
* **Calculation view graph:** **SAP HANA: Open Calculation View Graph** draws a view beside its XML and follows a column to its sources.

![Database diagram of a shop: five tables with their keys and column types, joined by foreign keys with crow's foot marks, and a view with lines to the tables that it reads](docs/media/database-diagram.png)

More in the guide: [IntelliSense for SQL and SQLScript](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/intellisense), [Navigation and renames](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/navigation-and-rename), [XSJS](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/xsjs), [Database diagram](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/database-diagram), [Calculation view graph](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/calculation-view-graph)

## Migrating Between XS Classic and HDI

Place the cursor in a classic artifact and open the QuickFix menu (`Ctrl+.`), or run a command from the Command Palette:

* **SAP HANA: Convert Artifact from XSC to HDI / XSA Syntax**
* **SAP HANA: Convert Artifact from HDI to XSC Classic Syntax**

| From | To | Direction |
| :--- | :--- | :---: |
| Classic `.hdbtable`, `.hdbview`, `.hdbsequence` | HDI SQL DDL | ⇄ |
| Classic `.hdbstructure` | HDI `.hdbtabletype` | → |
| Classic `.hdbrole` DSL | HDI JSON role | → |
| `.hdbdd` | `.hdbcds` | → |
| Renamed suffixes (`.calculationview`, ...) | HDI suffix (`.hdbcalculationview`, ...), when the content can stay as it is | → |

More in the guide: [Migration between XS Classic and HDI](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/migration)

## New Artifacts and Snippets

* **New artifacts:** right-click a folder in the Explorer and choose **New SAP HANA Artifact…**, or run **SAP HANA: New Artifact…**. Pick one of 16 kinds for HDI or 12 for XS Classic, and the file opens with a valid skeleton, the right name and its namespace.
* **Snippets:** type a prefix such as `hana-proc`, `hdi-table`, `xsc-table`, `cds-entity` or `xsjs-hdb-query`.
* **Blocks:** in a procedure body, completion offers whole blocks, such as `IF … END IF`, loops and handlers, where they are valid.

More in the guide: [New artifacts and snippets](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/new-artifacts)

## Browsing a Database

Save a [connection to SAP HANA](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/connections) and expand it in the **SAP HANA** view to see the schemas and objects of the database. Open their definitions, go to the files that define them, or generate SQL. Completion and hover then also know the [objects that only the database has](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/intellisense#objects-of-the-connected-database).

More in the guide: [Database catalog](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/catalog)

## Working with the XS Classic Repository

Browse the packages below a connection and download them into your workspace. A comparison shows which files changed on which side.

Right-click a file or folder and open **SAP HANA Repository** to check, activate, save or delete it. The errors of the system appear on their lines. A newer version of a colleague is never overwritten without asking, and a productive system asks before every change.

More in the guide: [XS Classic repository](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/xs-classic-repository), [From a system to Git](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/from-system-to-git)

## Deploying to an HDI Container

Add a connection from the service binding of your container. Then right-click a file or folder and open **SAP HANA HDI Container** to deploy it, compare it with the deployed version, or undeploy it. The errors of the container appear on their lines, also in files that depend on yours.

More in the guide: [Deploy to an HDI container](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/hdi-deployment)

## Keeping Git and SAP HANA in Step

Activate or deploy the files that you changed in Git with one command from the **Source Control** view, deleted ones included. You can also let SAP HANA check the staged files before each commit. After a branch switch, the extension offers to bring its files to the database.

More in the guide: [Git and SAP HANA](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/git), [Working in a team](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/team-workflow)

## Supported File Types

The extension recognizes 116 file extensions across XS Classic, HDI, and SAP HANA Cloud. The guide shows [each one with its icon](https://l1asis.github.io/vscode-sap-hana-dev-tools/guide/file-types).

<details>
<summary><strong>Show every file type and what it gets</strong></summary>

### 1. SQL, SQLScript & Procedural Artifacts

| Extensions | Support Details |
| :--- | :--- |
| `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbscalarfunction`, `.hdbtrigger` | Full HANA SQL & SQLScript grammar, procedural blocks, `CE_*` functions, and `SQLSCRIPT_*` library calls |
| `.hdbindex`, `.hdbfulltextindex`, `.hdbconstraint`, `.hdbvirtualtable`, `.hdbtabletype` | DDL highlighting and SQL formatting |
| `.hdbmigrationtable` | HDI migration table SQL plus `== version = N` / `== migration = N` header markers |
| `.hdbstructuredprivilege`, `.hdbstructuredfilter`, `.hdbresultcache`, `.hdbstatistics`, `.hdbsystemversioning`, `.hdbschedulerjob`, `.hdbremotetablereplica`, `.hdbcollection`, `.hdbcollectionindex`, `.hdbcollectionadjindex`, `.hdbfabricvirtualtable`, `.hdblibrary`, `.hdbprojectionview` | HDI headerless SQL artifacts (highlighted and formatted without requiring `CREATE`) |
| `.hdbapplicationtime`, `.hdbgraphworkspace`, `.hdbdropcreatetable`, `.hdbvirtualprocedure`, `.hdbvirtualfunction` | Specialized HDI SQL artifacts |

### 2. Data Modeling & CDS (Classic & XS Advanced)

| Extensions | Support Details |
| :--- | :--- |
| `.hdbtable`, `.hdbstructure` | Classic `table.columns = [...]` configuration syntax **and** HDI-style SQL DDL |
| `.hdbview`, `.hdbsequence` | Classic config syntax (with embedded SQL highlighting inside `query` and `reset_by` strings) **and** HDI SQL DDL |
| `.hdbdd` | XS Classic CDS (`namespace`, `context`, `entity`, `type`, `view`, associations, annotations, technical configuration) |
| `.hdbcds` | XS Advanced CDS (extends `.hdbdd` with `AccessPolicy`, `role`, `aspect`, `grant`, `extend`, `package ... depends on`, `$user`) |
| `.hdbschema`, `.hdbti`, `.hdbtid`, `.hdbtim` | Classic schema declarations (`schema_name = ...;`), Table Import (`import = [{ ... }];`), and legacy `.hdbtid` / `.hdbtim` definitions |

### 3. XS Classic Application Layer

| Extensions | Support Details |
| :--- | :--- |
| `.xsjs`, `.xsjslib` | Server-side JavaScript plus HANA `$` API globals (`$.import`, `$.db`, `$.hdb`, `$.request`, `$.response`, `$.net`, `$.session`) |
| `.xsodata`, `.xsxmla` | OData v2 (`service`, `navigates`, `aggregates always`, `concurrencytoken`, `cache-control`, exits) and XMLA service definitions |
| `.xsaccess`, `.xsapp`, `.xsappsite`, `.xsjob`, `.xssqlcc`, `.xsprivileges`, `.xssecurestore`, `.hdbsynonym`, `.hdbviewcache`, `.halmscenario` | Fault-tolerant XS JSON configuration (including `xscron` schedule expressions in `.xsjob` and Fiori launchpad `.xsappsite`) |
| `.xshttpdest`, `.xsoauthappconfig`, `.xsoauthclientconfig`, `.xsoauthclientflavor` | Outbound HTTP destination and OAuth configurations |

### 4. Security, Text Analysis & XML Models

| Extensions | Support Details |
| :--- | :--- |
| `.hdbrole` | Both XS Classic `role x::y { ... }` syntax and HDI JSON role definitions |
| `.hdbgrants` (also `.hdbsynonymgrantor`), `.hdbrevokes`, `.hdbroleconfig`, `.hdbsynonymconfig` (also `.hdbsynonymtemplate`), `.hdbpublicsynonym`, `.hdbvirtualtableconfig`, `.hdbfabricvirtualtableconfig`, `.hdblogicalschemaconfig`, `.hdbprojectionviewconfig`, `.hdbtabledata`, `.hdbeshconfig`, `.hdiconfig`, `.hdinamespace` | Schema-aware HDI JSON / JSONC configuration keys (with `//` comment support; `.hdiconfig` also highlights `"properties"` and `"tags"` plug-in keys) |
| `.hdbafllangprocedure`, `.hdblogicalschema`, `.hdbsysbicsynonym`, `.hdbvirtualprocedureconfig`, `.hdbvirtualfunctionconfig` | Specialized HDI JSON / JSONC configuration artifacts |
| `.hdbvirtualpackagehadoop`, `.hdbvirtualpackagesparksql`, `.hdbmrjob` (also `.hdbhadoopmrjob`, `.hdbrmjob`) | File icon only: Hadoop JARs and SparkSQL resources get no highlighting, formatting or syntax checks |
| `.hdbtextrule`, `.hdbtextinclude`, `.hdbtextlexicon` | Text analysis extraction rules (CGUL directives `#include`, `#lexicon`, `#define`, `#group`, `<STEM:x>`, `%(name)`) |
| `.calculationview`, `.hdbcalculationview`, `.attributeview`, `.analyticview`, `.analyticprivilege`, `.hdbanalyticprivilege`, `.hdbdecisiontable` (also `.hdbruldec`, `.decrule`), `.xswidget`, `.hdbtextconfig`, `.hdbtextdict`, `.hdbtextminingconfig` (also `.textminingconfig`), `.hdbsearchruleset` (also `.searchruleset`), `.hdbreptask`, `.hdbflowgraph` | Automatically associated with VS Code's XML grammar |
| `.procedure`, `.hdbflowgraphtemplate`, `.aflpmml`, `.dqconfig`, `.dataflow`, `.epmmodel`, `.epmquerysource`, `.pvsscenario` | Older XS Classic XML models (XML highlighting, with SQLScript in the body of a `.procedure`) |
| `.proceduretemplate`, `.hdbtextbundle` | XS Classic procedure templates (SQLScript with `<Parameter>` placeholders) and UI text bundles |

### 5. Project Files

| Files | What You Get |
| :--- | :--- |
| `.hdiignore` | HDI Deployer ignore list opens as an ignore file |
| `undeploy.json` | HDI Deployer undeploy allowlist, validated against a JSON schema |

</details>

Renamed or HDI-unsupported XS Classic suffixes (`.searchruleset`, `.hdbtablefunction`, `.attributeview`, ...) show a `HANA-MIG-013` hint, with a QuickFix that renames the file where the content can stay as it is. The full list of suffixes and what each one gets is in [`docs/specs/artifacts/artifact-registry.md`](docs/specs/artifacts/artifact-registry.md).

## Roadmap & Feedback

Coming next: run SQL and preview the data of a table. See the [roadmap](./ROADMAP.md) for all plans.

Found a file that isn't highlighted, formatted, or checked correctly? Please [open an issue](https://github.com/l1asis/vscode-sap-hana-dev-tools/issues) and include a short snippet that shows the problem.

## License & Legal Notice

Distributed under the MIT License. See [LICENSE](./LICENSE) for more information.

The database diagram and the calculation view graph are laid out with the layered engine of [Mermaid](https://github.com/mermaid-js/mermaid) (MIT License), which the extension ships with its license notice.

The toolbars of both show icons of [Codicons](https://github.com/microsoft/vscode-codicons) by Microsoft Corporation, licensed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/) (the icon font) and the MIT License (its style sheet). The extension ships them unchanged, with both licenses.

Connections use the [SAP HANA Database Client for Node](https://github.com/SAP/node-hdb) (Apache License 2.0), which the extension ships unchanged with its dependencies `iconv-lite`, `safer-buffer` and `lz4-wasm-nodejs`, all with their licenses.

### Disclaimer & Trademark Notice

This extension is an independent, community-driven open-source project and is **not affiliated with, endorsed by, sponsored by, or supported by SAP SE** or any of its affiliates.

**SAP**, **SAP HANA**, **SAP HANA Cloud**, **XS Classic**, **XS Advanced**, and **SQLScript** are the trademarks or registered trademarks of **SAP SE** or its affiliates in Germany and in several other countries. Other product and service names belong to their owners. All of them are used in this project strictly for descriptive and nominative purposes to indicate compatibility and interoperability. The full list of names and owners is in [TRADEMARKS.md](./TRADEMARKS.md).
