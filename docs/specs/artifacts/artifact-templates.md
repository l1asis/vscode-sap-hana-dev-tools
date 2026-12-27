# Templates and Names of New Artifacts (`artifact-templates.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/artifacts/templates.ts` (the skeletons), `src/artifacts/naming.ts` (folder, names, picker, snippets), `src/artifacts/vscode-new-artifact.ts` (the commands), `scripts/build-snippets.js`

The **New Artifact** command creates a design-time file with a skeleton that is valid from the start. The file name follows from the object name, and the object gets the namespace (HDI) or package (XS Classic) of its folder.

---

## 1. Entry Points

| Entry | Command | Folder of the new file |
| :--- | :--- | :--- |
| Command Palette: **SAP HANA: New Artifact…** | `hanasql.newArtifact` | asked for |
| **File → New File…** (menu `file/newFile`): **SAP HANA Artifact** | `hanasql.newArtifact` | asked for |
| Explorer, on a folder: **New SAP HANA Artifact…** | `hanasql.newArtifactHere` | the folder |
| Explorer, on a file: **New SAP HANA Artifact…** | `hanasql.newArtifactHere` | the folder of the file |

- `hanasql.newArtifactHere` is the same command under the title of a menu entry. The Command Palette hides it.
- The entry on a file appears for the languages of this extension only (`resourceLangId`), in the menu group of the entry on a folder (`navigation`). A test compares the pattern of its `when` clause with `contributes.languages`; `ignore`, a language of VS Code, is not among them.
- **Asked for:** a list with the folder of the active file (when it is in the workspace), every workspace folder, and **Other Folder…**. Without the first two, the folder dialog opens at once.

The steps are: folder, kind (§2), name (§3.1). A kind with a fixed file name asks for no name.

---

## 2. Kinds

| Kind | File | Category | Platforms | Name (§3.1) | Snippet (§5) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Table | `.hdbtable` | Tables, Views and Data | `[XSA]` `[HDI]` `[CLOUD]` | object | `hdi-table` |
| View | `.hdbview` | Tables, Views and Data | `[XSA]` `[HDI]` `[CLOUD]` | object | `hdi-view` |
| Table Type | `.hdbtabletype` | Tables, Views and Data | `[XSA]` `[HDI]` `[CLOUD]` | object | `hdi-tabletype` |
| CDS Entity | `.hdbcds` | Tables, Views and Data | `[XSA]` `[HDI]` | CDS | `cds-entity` |
| Index | `.hdbindex` | Tables, Views and Data | `[XSA]` `[HDI]` `[CLOUD]` | object | `hdi-index` |
| Sequence | `.hdbsequence` | Tables, Views and Data | `[XSA]` `[HDI]` `[CLOUD]` | object | `hdi-sequence` |
| Synonym with Configuration | `.hdbsynonymconfig`, `.hdbsynonym` | Tables, Views and Data | `[XSA]` `[HDI]` `[CLOUD]` | object | `hdi-synonym` |
| Table Data with CSV File | `.hdbtabledata`, `.csv` | Tables, Views and Data | `[XSA]` `[HDI]` `[CLOUD]` | file | `hdi-tabledata` |
| Procedure | `.hdbprocedure` | Routines | `[XSA]` `[HDI]` `[CLOUD]` | object | `hana-proc` |
| Table Function | `.hdbfunction` | Routines | `[XSA]` `[HDI]` `[CLOUD]` | object | `hana-tfunc` |
| Scalar Function | `.hdbfunction` | Routines | `[XSA]` `[HDI]` `[CLOUD]` | object | `hana-sfunc` |
| SQLScript Library | `.hdblibrary` | Routines | `[XSA]` `[HDI]` `[CLOUD]` | object | `hana-lib` |
| Trigger | `.hdbtrigger` | Routines | `[XSA]` `[HDI]` `[CLOUD]` | object | `hdi-trigger` |
| Role | `.hdbrole` (JSON) | Security | `[XSA]` `[HDI]` `[CLOUD]` | object | `hdi-role` |
| Grants | `.hdbgrants` | Security | `[XSA]` `[HDI]` `[CLOUD]` | file | `hdi-grants` |
| HDI Container Configuration | `.hdiconfig` | Configuration | `[XSA]` `[HDI]` `[CLOUD]` | fixed | `hdi-config` |
| Table | `.hdbtable` (key-value) | Tables, Views and Data | `[XSC]` | object | `xsc-table` |
| View | `.hdbview` (key-value) | Tables, Views and Data | `[XSC]` | object | `xsc-view` |
| CDS Entity | `.hdbdd` | Tables, Views and Data | `[XSC]` | CDS | — (`cds-entity`) |
| Schema | `.hdbschema` | Tables, Views and Data | `[XSC]` | file | `xsc-schema` |
| Table Import | `.hdbti` | Tables, Views and Data | `[XSC]` | file | `xsc-import` |
| Procedure | `.hdbprocedure` | Routines | `[XSC]` | object | `xsc-proc` |
| Role | `.hdbrole` (DSL) | Security | `[XSC]` | object | `xsc-role` |
| Server-Side JavaScript Service | `.xsjs` | XS Services | `[XSC]` | file | `xsjs-service` |
| Server-Side JavaScript Library | `.xsjslib` | XS Services | `[XSC]` | file | — |
| OData Service | `.xsodata` | XS Services | `[XSC]` | file | `xsodata-service` |
| Application Access | `.xsaccess` | Configuration | `[XSC]` | fixed | `xsc-xsaccess` |
| Application Descriptor | `.xsapp` | Configuration | `[XSC]` | fixed | — |

**Filter.** The list has the kinds with a platform of the target platform set (`diagnostics/sql-intellisense.md` §11). While the settings leave that set to the marker files of the workspace, the platforms of the folder (below) are part of it. The command waits for a marker search that runs.

**Order.** The platforms of a folder are those of its marker files (`diagnostics/sql-intellisense.md` §11.3), or those of the nearest folder above it that has one, up to the workspace folder. The kinds for a platform of the folder come first, by category. Those for the other target platforms follow in categories marked `(other platform)`. A folder without a marker, or with the markers of a platform that is no target, has one list.

### 2.1 Pairs

The first file of the table opens; the second is its **companion**, with the same base name.

- **Synonym:** `.hdbsynonym` declares the synonym (`{}`), and `.hdbsynonymconfig` holds its target (`hdi-target-configs.md` §2).
- **Table data:** the `.csv` file has the header line that the mapping of the import names. Without the file, the import would name a data file that does not exist (`HANA-LINT-502`).

A companion that exists already is kept as it is.

---

## 3. Names

### 3.1 Object and file name

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Naming Conventions in SAP HDI"
> Source: SAP HANA Developer Guide, "CDS Naming Conventions", "Create and Edit Procedures", "Schema", "SAP HANA Repository Packages and Namespaces" § Package Naming Conventions

The file is `<name>.<suffix>`. XS Classic requires this for a procedure (`HANA-LINT-301`) and a schema, and names a key-value table or view by its file. In HDI it is a convention (`HANA-LINT-302`). Spaces around the name and the suffix of the file, when typed, are dropped.

| Name | Meaning |
| :--- | :--- |
| object | The name of the database object, without its namespace. |
| CDS | The name of the entity. |
| file | The name of the file. No object has it, except the schema of an `.hdbschema`. |
| fixed | The file is `.<suffix>`; nothing is asked. |

A name is refused, with the reason under the input box, when:

| Condition | Applies to |
| :--- | :--- |
| it is empty, or has a `::` | every kind |
| it has a character that a file system refuses, or ends in a space or a period | every kind |
| it has a character that HDI does not allow in a file name: other than ASCII letters, digits and `` ! # % & ' ( ) + , - . ; = @ [ ] ^ _ ` { } ~ `` | HDI kinds |
| it is not `[A-Za-z_][A-Za-z0-9_]*` | CDS kinds |
| it is not `[A-Za-z_][A-Za-z0-9_-]*` (the name is not quoted in the role DSL) | `.hdbrole` `[XSC]` |
| it has more than 127 characters together with the namespace and `::` | object and CDS kinds |
| the file exists in the folder | every kind |

### 3.2 Namespace

> Source: SAP HANA Cloud, SAP HANA Database Developer Guide for Cloud Foundry Multitarget Applications (SAP Business App Studio), "The SAP HDI Name-space Configuration Syntax" § name, § subfolder, "The HDI Name-Space Configuration File"
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Naming Conventions in SAP HDI"

**`[XSA]` `[HDI]` `[CLOUD]`** The nearest `.hdinamespace` (`hdi-target-configs.md` §8) in the folder or above it, up to the workspace folder:

| `subfolder` | Namespace of a folder |
| :--- | :--- |
| `append` | `name`, then the names of the folders below that of the `.hdinamespace`, joined with `.` |
| `ignore`, or absent | `name` |

- `"name": ""` gives no prefix and no `::`. With `append`, the folders below still count: `data::ORDERS` in `src/data` for a file in `src`. The guides describe `append` for a name that is not empty; this reads the rule in the same way.
- Without a `.hdinamespace`, the object has no namespace.
- A `.hdinamespace` that is no valid JSON object with a string `name` gives no namespace, and the command says so.

**`[XSC]`** The package of the folder: the folder path from the workspace folder, joined with `.`, starting at the package root that the setting `hanasql.repositoryRoot` names (`connectivity/xsc-repository.md` §7) or the namespaces of other files show (`diagnostics/workspace-index.md` §3.2, *Package of a file*). Without the index it starts at the root of the setting, or is the whole path. In the workspace folder itself, and outside a workspace, the package is not known: it becomes the first tab stop (`my.pkg`).

A file that is open in an editor is read with its unsaved changes.

### 3.3 Names in a skeleton

- The name and the namespace are fixed text. Other objects of the skeleton (`MY_TABLE`) are tab stops with the same namespace, since most stand in the same folder.
- Names are escaped for the file: `""` for a quote in SQL, JSON string escapes in JSON, and quotes around a namespace part that is no CDS name (`namespace acme."my-app";`).
- `file_name` of an `.hdbtabledata` is the run-time name of the CSV file and has the namespace: `"acme.app::orders.csv"`.
- A schema (`MY_SCHEMA`) is a tab stop: an XS Classic file does not say which one the application uses.

---

## 4. Creating the Files

1. The files are created with the default text of their tab stops, so they are valid on disk even when the editor is closed at once. The line ends follow `files.eol`. Nothing is overwritten.
2. The first file opens in an editor of its own with its tab stops active and the cursor on the first one, and is saved.
3. **Build plug-in** `[XSA]` `[HDI]` `[CLOUD]`: when the nearest `.hdiconfig` maps no build plug-in to the suffix of a new file (`diagnostics/hdi-config-rules.md` §2), a warning names the `.hdiconfig` and the suffix. The file is still created. The warning needs no workspace index and covers the `.csv` file, which gets no diagnostics. A mapping that cannot be read, and a folder without a `.hdiconfig`, give no warning.

---

## 5. Static Snippets

`snippets/artifacts.code-snippets` is generated from the skeletons with `npm run build:snippets`; never edit it by hand. A test fails when it is stale. A snippet has the same lines as the new file, with a tab stop for the object name and, for XS Classic, for the package:

| Tab stop | In a snippet | In a new file |
| :--- | :--- | :--- |
| `1` | the package `my.pkg` `[XSC]` | only when the package is not known |
| `2` | the object name | never |
| `3` … | the values of the skeleton | the same |

- `cds-entity` is the entity alone, for a file that has its `namespace` already.
- `hana-proc`, `hana-tfunc`, `hana-sfunc` and `hana-lib` are also offered in `.sql` files.

---

## 6. Quality of the Skeletons

- **Diagnostics:** a new file has none, with every rule group of the defaults, `hanasql.analyze.fileNameConvention` and `hanasql.analyze.variableColon` `all`, with a complete workspace index, on each platform of its kind and on all of them together.
- **Exception:** with HDI or SAP HANA Cloud as a further target platform, an XS Classic file gets the hints that every such file gets (`HANA-MIG-001`, `-002`, `-004`, `-005`, `-012`): it can be converted.
- **Layout:** the formatter with its default settings changes nothing. `.xsjs` and `.xsjslib` are formatted by VS Code and are not part of this rule.
- **Security:** routines run with `SQL SECURITY INVOKER`, roles and grants name single objects, and `.xsaccess` requires a logon, SSL and the XSRF token.

---

## 7. Out of Scope

- Calculation views, analytic privileges and other graphical XML artifacts: a minimal valid model is large, and these files are not edited by hand.
- Project scaffolding: `mta.yaml`, `package.json`, a whole HDI module.
- `.xsjs`, `.xsodata` and other XS services in an XS Advanced project: they are offered for `[XSC]` only.

---

## 8. Tests

- `test/new-artifact.test.ts`: the set of kinds; §6 for every kind; unusual names, escaping, refused names; `append`, `ignore`, nested, empty and broken `.hdinamespace` files; the package with and without a declaring file; the platforms of a folder; the filter and order of the list; suffixes that a `.hdiconfig` leaves out; the generated snippets; the menu entries.
- `test/host/new-artifact.test.ts`: the Explorer entry of a file and of a folder, the active tab stops, the saved file, the warnings, files that exist already, a pair, a fixed name, the package, the folder list of the palette.
