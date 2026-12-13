# SAP HANA Object and File Name Rules (`naming-rules.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespace:** `HANA-LINT-301` – `HANA-LINT-302`
> **Platforms:** `[XSC]` (`HANA-LINT-301`), `[HDI]` `[CLOUD]` (`HANA-LINT-302`)

## 1. Rules

| Rule ID | Severity | Platform | Target Extensions | Default | Trigger |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `HANA-LINT-301` | `Warning` | `[XSC]` | `.hdbprocedure`, `.hdbscalarfunction`, `.hdbtablefunction` | on | The routine's object name differs from the file name. |
| `HANA-LINT-302` | `Information` | `[HDI]` `[CLOUD]` | `.hdbprocedure`, `.hdbfunction`, `.hdbscalarfunction`, `.hdbtablefunction`, `.hdbtrigger`, `.hdblibrary`, `.hdbtable`, `.hdbview`, `.hdbsequence`, `.hdbtabletype` | off (`hanasql.analyze.fileNameConvention`) | The artifact's object name differs from the file name, ignoring case. |

Both rules are category `lint`, are skipped without a file path, and honour `hanasql-analyze-disable[-file] HANA-LINT-30x` comments.

## 2. Shared definitions

### 2.1 Object name

The analyzer reads the first statement of the file, skipping comments:

```ebnf
<root>        ::= [ CREATE [ OR REPLACE ] ] { <modifier> } <noun> <object_ref> ...
<object_ref>  ::= [ <part> . [ <part> . ] ] <part>
<part>        ::= <identifier> | <delimited_identifier>
```

| Language | `<noun>` | `<modifier>` words before it |
| :--- | :--- | :--- |
| `hdbprocedure` | `PROCEDURE` | — |
| `hdbfunction`, `hdbscalarfunction`, `hdbtablefunction` | `FUNCTION` | — |
| `hdbtrigger` | `TRIGGER` | — |
| `hdblibrary` | `LIBRARY` | — |
| `hdbtable` | `TABLE` | `COLUMN`, `ROW`, `GLOBAL`, `LOCAL`, `TEMPORARY`, `HISTORY`, `VIRTUAL` |
| `hdbview` | `VIEW` | `PROJECTION` |
| `hdbsequence` | `SEQUENCE` | — |
| `hdbtabletype` | `TYPE` | `COLUMN`, `ROW`, `TABLE` |

- The last `<part>` is the **name token**. A part before it makes the reference **schema-qualified** (`"SALES"."app::P"`).
- The name is normalized: a delimited identifier without its quotes (`""` read as `"`), an undelimited one upper-cased.
- The **object name** is the normalized name after its last `::` (the whole name when there is none). The part before it is the namespace or package.
- No rule applies when the root does not match: another statement, a Classic key-value `.hdbtable` / `.hdbview` / `.hdbsequence` (`isKeyValueArtifact`), or an empty file.

### 2.2 File name

The base name of `filePath` (after the last `/` or `\`) without its last suffix: `C:\ws\src\Load.Orders.hdbprocedure` → `Load.Orders`.

### 2.3 Platform

> Source: SAP HANA Developer Guide, "Define and Use Table Types in Procedures" (an XS Classic `.hdbprocedure` header with `DEFAULT SCHEMA`)
> Source: SAP HANA XS Advanced Migration Guide, "Modeler Artifacts (Attribute, Analytic, Calcview etc.)" § Default Schema (not supported in HDI; see also `migration-xsc-to-hdi.md` `HANA-MIG-010`)

A file has **XS Classic markers** when its name is schema-qualified, or when its header has a `DEFAULT SCHEMA <schema>` clause: `DEFAULT` followed by `SCHEMA` outside parentheses, between the name token and the `AS`, `BEGIN` or `;` that ends the header. A parameter's `DEFAULT <value>` sits inside the parameter parentheses and does not count.

The target platform set is the resolved set of `sql-intellisense.md` §11.

| Target platform set | XS Classic markers | Rule |
| :--- | :--- | :--- |
| `xsc` alone | any | `HANA-LINT-301` |
| `xsc` and another platform (the full set, a migration set such as `["xsc", "xsa"]`) | yes | `HANA-LINT-301` |
| `xsc` and another platform | no | `HANA-LINT-302` |
| no `xsc` | no | `HANA-LINT-302` |
| no `xsc` | yes | none (HDI rejects both markers; other rules report them, such as `HANA-MIG-010`) |

`HANA-LINT-301` applies only to its three extensions, and `HANA-LINT-302` only to its ten. A schema-qualified `.hdbtable` with `xsc` and another platform in the set therefore gets neither rule.

---

### `HANA-LINT-301` XS Classic Routine Name Differs from File Name

> Source: SAP HANA Developer Guide, "Create and Edit Procedures" (2.0 SPS 08)
> Source: SAP HANA Developer Guide, "Create and Edit Procedures"
> Source: SAP HANA Developer Guide, "Tutorial: Create a Scalar User-Defined Function", "Tutorial: Create a Table User-Defined Function" (examples)
> Source: SAP HANA Developer Guide, "CDS Naming Conventions" § CDS source-file name (why CDS is excluded)

- **Severity:** `Warning`
- **Platform Scope:** `[XSC]`
- **Target Extensions:** `.hdbprocedure`, `.hdbscalarfunction`, `.hdbtablefunction`
- **Evidence:** both XS Classic developer guides allow one procedure per `.hdbprocedure` file and require its name to equal the file name (_definition_). The scalar and table UDF tutorials name the file after the function (_example_); no topic states the rule for functions, so they share the procedure rule. Since SAP HANA 2.0 SPS 01 a CDS document may define several top-level artifacts under any file name, so `.hdbdd` is not checked.
- **AST / Lexical Trigger:** §2.3 selects this rule, and the object name (§2.1) is not exactly equal to the file name (§2.2). The comparison is case-sensitive: the repository keeps the case of delimited names.
- **Diagnostic Span & Message:** the name token. `Object name '<object>' differs from the file name '<file>'. XS Classic requires a routine to be named like its file.`
- **QuickFix / Refactoring Transformation:**
  1. `Rename object to '<file>'` (preferred): replaces the object name inside the name token and keeps the namespace, the schema and the quoting. An undelimited name token is rewritten unquoted only when `<file>` is an undelimited identifier in upper case; otherwise it is quoted. Not offered when `<file>` contains `"`.
  2. `Rename file to '<object><suffix>'`: a `WorkspaceEdit.renameFile` to the same folder (`overwrite: false`). Not offered when `<object>` is empty or contains a character that is invalid in a file name (`/ \ : * ? " < > |`, a control character), or ends with `.` or a space.

  With the workspace index, fix 1 also changes the references to the object in other files, as Rename Symbol does (`sql-intellisense.md` §8.10): a reference that only may be the object opens the Refactor Preview, and a rename that is refused shows its message instead. Fix 2 changes the references to the file (`sql object <package>:<file>.<suffix>` of a Classic `.hdbrole`); the object keeps its name. Without the index (`hanasql.sql.workspaceIndex` `false`) both change the file alone. The edits are worked out when the fix is applied.

  - **Before** (`orders_import.hdbprocedure`):

    ```sql
    PROCEDURE "SALES"."app.sales::IMPORT_ORDERS" (IN iv_day DATE)
      LANGUAGE SQLSCRIPT SQL SECURITY INVOKER READS SQL DATA AS
    BEGIN
      SELECT :iv_day AS run_day FROM DUMMY;
    END;
    ```

  - **After** fix 1:

    ```sql
    PROCEDURE "SALES"."app.sales::orders_import" (IN iv_day DATE)
    ```

  - **After** fix 2: the file is `IMPORT_ORDERS.hdbprocedure`; the text is unchanged.

---

### `HANA-LINT-302` HDI Object Name Differs from File Name (Convention)

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Content Development in SAP HDI", "Define Run-Time Name-Space Rules for SAP HDI" (2.0 SPS 08)
> Source: SAP HANA Cloud, SAP HANA Database Developer Guide for Cloud Foundry Multitarget Applications (SAP Web IDE Full-Stack), "Run-Time Name Spaces in SAP HDI", "The SAP HDI Name-space Configuration Syntax" (QRC 3/2026)

- **Severity:** `Information`
- **Platform Scope:** `[HDI]` `[CLOUD]`
- **Target Extensions:** see §1.
- **Setting:** `hanasql.analyze.fileNameConvention` (boolean, default `false`; `AnalyzerOptions.fileNameConvention`). HDI derives run-time names from the statement and `.hdinamespace`, not from the file structure, so a different file name is valid. The rule only serves teams that keep both names equal by convention.
- **AST / Lexical Trigger:** the setting is on, §2.3 selects this rule (no XS Classic markers), and the object name (§2.1) differs from the file name (§2.2) when both are upper-cased.
- **Diagnostic Span & Message:** the name token. `Object name '<object>' differs from the file name '<file>' (hanasql.analyze.fileNameConvention).`
- **QuickFix / Refactoring Transformation:** the two fixes of `HANA-LINT-301`, with the same conditions.

  - **Before** (`orders_import.hdbtable`, setting on):

    ```sql
    COLUMN TABLE "app.sales::ORDER_ITEMS" (ID INTEGER PRIMARY KEY)
    ```

  - **After** fix 1: `COLUMN TABLE "app.sales::orders_import" (ID INTEGER PRIMARY KEY)`; fix 2: the file is `ORDER_ITEMS.hdbtable`.

## 3. Not checked (follow-ups)

- **XS Classic package:** the part before `::` against the folder path. A local folder does not always mirror the repository package, so this needs a project root setting first.
- **HDI namespace:** the part before `::` against the nearest `.hdinamespace` (`name`, `subfolder: append | ignore`). The SAP guides describe how the namespace is derived but not whether a mismatch fails the deployment, so the severity needs an outside source (`SPEC_RULES.md` §1 rule 8).
