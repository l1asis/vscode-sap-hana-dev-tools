# Developer Tools for SAP HANA

Developer Tools for SAP HANA is a free, open-source extension for Visual Studio Code. It adds highlighting, formatting, error checking, completion, diagrams and migration help for the development files of SAP HANA: SQLScript procedures, tables, views, CDS, XSJS, roles and more. It covers XS Classic, XS Advanced / HDI and SAP HANA Cloud.

![Formatting an untidy SQLScript procedure, fixing an SQL injection with a QuickFix, and converting an XS Classic table to HDI](../media/demo.gif)

## Why use it

This project began with the wish for a more flexible, modern way to work on SAP HANA files than the development tools for Eclipse offer. It brings that work to VS Code, next to your other code and extensions.

VS Code does not know these files on its own: a `.hdbprocedure` or `.hdbdd` opens as plain text, and many mistakes show up only when you deploy. This extension finds many of them while you type.

It works offline on the files of your workspace. A [connection](connections.md) to a database is optional. So it also suits an exported XS Classic repository that you want to read, clean up or migrate.

## Install

- **VS Code:** get it from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=l1asis.sap-hana-dev-tools), or search for `l1asis.sap-hana-dev-tools` in the Extensions view.
- **VSCodium and other editors that use Open VSX:** get it from [Open VSX](https://open-vsx.org/extension/l1asis/sap-hana-dev-tools).

Then open a folder with SAP HANA files. There is nothing to set up. If your files are only in an XS Classic system, [get them from there](from-system-to-git.md) first.

## About this guide

Each page below explains one feature: what it covers, when it stays silent, and which settings change it.

## Write and format code

| Page | What it covers |
| :--- | :--- |
| [Highlighting](highlighting.md) | Colors for tables, views and variables, SQL inside strings, R and GraphScript bodies, file icons |
| [Formatting](formatting.md) | Which files are formatted, the settings, and how to keep your own layout |
| [IntelliSense for SQL and SQLScript](intellisense.md) | Completion, hover, parameter hints and light bulb actions |
| [Navigation and renames](navigation-and-rename.md) | Go to Definition, finding objects by name, references, renames across files, call hierarchy |
| [XSJS](xsjs.md) | JavaScript features, dialects, libraries, XSDS entities and `jsconfig.json` |
| [New artifacts and snippets](new-artifacts.md) | Create files from templates, snippets and SQLScript blocks |

## Find problems

| Page | What it covers |
| :--- | :--- |
| [Checks and QuickFixes](checks.md) | Every family of rules, target platforms, turning rules off and suppressing findings |
| [Analyze a whole workspace](workspace-analysis.md) | Check every file of a project or folder at once |

## See the whole model

| Page | What it covers |
| :--- | :--- |
| [Database diagram](database-diagram.md) | Tables, views and code as a diagram that you can arrange, save and export |
| [Calculation view graph](calculation-view-graph.md) | The nodes of a calculation view and the lineage of its columns |

## Migrate

| Page | What it covers |
| :--- | :--- |
| [Migration between XS Classic and HDI](migration.md) | Conversions in both directions and hints for code that HDI or SAP HANA Cloud rejects |

## Connect to a database

| Page | What it covers |
| :--- | :--- |
| [Connections to SAP HANA](connections.md) | Add, test and select connections, service bindings of HDI containers, the view in the activity bar, passwords, encryption and error messages |
| [Database catalog](catalog.md) | Browse schemas and objects, open their definitions, go to the file of an object and back, generate SQL |
| [Data preview](data-preview.md) | See the rows of a table or view without writing SQL, filter and sort them, enter input parameters |
| [Export data](export-data.md) | Write all rows of a table or view to a CSV, Excel, JSON or SQL file |
| [Import data](import-data.md) | Write the rows of a CSV file into a table, after a check of all values |
| [Run SQL](run-sql.md) | Run a statement, a selection or a file, read, copy and export the results, enter values for placeholders, cancel |
| [Explain a query](query-plan.md) | See the plan of a statement as a tree with estimated rows and costs, find cross products, copy it as text |
| [SQL Console](sql-console.md) | Keep one session for temporary tables and variables, commit and roll back, run earlier statements again |
| [Debug SQLScript](debugger.md) | Breakpoints, steps and variables in procedures and functions, for an SQL console or another program |
| [XS Classic repository](xs-classic-repository.md) | Browse, download and compare packages, check and activate files with the errors on their lines, change lists |
| [From an XS Classic system to Git](from-system-to-git.md) | The way from an empty folder to the first commit, and what replaces the views of SAP HANA studio |
| [Deploy to an HDI container](hdi-deployment.md) | Deploy files and folders with the errors on their lines, compare and undeploy them, run the HDI Deployer |
| [Git and SAP HANA](git.md) | Activate or deploy the files that you changed in Git, check them before each commit, and after a branch switch |
| [Working in a team](team-workflow.md) | Branches, pull and merge requests, containers and shared systems, with sample pipelines for GitHub and GitLab |

## Look up settings and file types

| Page | What it covers |
| :--- | :--- |
| [Settings](settings.md) | Every setting with its values and examples, and how to share settings in a team |
| [File types and icons](file-types.md) | Every file type with its icon, what it is for, what you get, and the platforms that use it |

## Words used in this guide

- **XS Classic**, **XS Advanced**, **HDI** and **SAP HANA Cloud** are the platforms that the extension knows. XS Advanced deploys its database modules through HDI, so what the guide says about HDI holds for both.
- **Classic files** are XS Classic files with key-value syntax, such as a `.hdbtable` with `table.columns = [...]`. A `.hdbtable`, `.hdbview` or `.hdbsequence` can also hold HDI syntax. The extension detects which one a file has.
- The **workspace index** is the list of database objects that the extension reads from your files in the background. See [Workspace objects](intellisense.md#workspace-objects).
- The **light bulb** is the menu of QuickFixes and refactorings at the cursor. Open it with `Ctrl+.` (`Cmd+.` on macOS).

## Specifications

The guide is written for users. The exact rules behind each feature, with their sources, are in the [specifications](../specs/) for contributors.
