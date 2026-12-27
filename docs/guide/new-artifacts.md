# New Artifacts and Snippets

Create files that are valid from the start, or insert common code by its prefix.

## Create an artifact

| Start from | How |
| :--- | :--- |
| A folder or an SAP HANA file in the Explorer | Right-click it and choose **New SAP HANA Artifact…**. From a file, the new one is created in the same folder |
| The Command Palette | **SAP HANA: New Artifact…** |
| The menu | **File → New File…**, then **SAP HANA Artifact** |

Pick the kind and type the name. The file opens with a skeleton and the cursor on the first value to fill in. Press `Tab` to go to the next one.

A file that exists is never overwritten.

### Kinds

| Platform | Kinds |
| :--- | :--- |
| HDI | Table, view, table type, CDS entity, index, sequence, synonym with configuration, table data with CSV file, procedure, table function, scalar function, SQLScript library, trigger, role, grants, HDI container configuration |
| XS Classic | Table, view, CDS entity, schema, table import, procedure, role, XSJS service, XSJS library, OData service, application access (`.xsaccess`), application descriptor (`.xsapp`) |

The list follows your [target platforms](checks.md#target-platforms). The kinds for the platform of the folder come first.

### Namespace

- **HDI:** from the nearest `.hdinamespace`, with its `append` or `ignore` rule for subfolders.
- **XS Classic:** from the folder path. A file that declares its own namespace, such as a `.hdbdd`, shows where the packages start, or you name that folder in [`hanasql.repositoryRoot`](settings.md#hanasqlrepositoryroot). When the package is not known, you fill it in.

### Pairs

- A synonym comes with its `.hdbsynonymconfig`.
- A table data import comes with a CSV file. A CSV file that exists is kept.

### Missing build plug-in

A warning tells you when the nearest `.hdiconfig` doesn't map the suffix, because HDI could not deploy the file. The file is still created.

## Snippets

Type a prefix and pick the snippet from the list.

| For | Prefixes |
| :--- | :--- |
| Procedures, functions and libraries | `hana-proc`, `hana-tfunc`, `hana-sfunc`, `hana-lib` |
| SQLScript | `hana-exec-using` (dynamic SQL with bind variables), `hana-exit-handler`, `hana-using-lib` |
| HDI | `hdi-table`, `hdi-view`, `hdi-tabletype`, `hdi-index`, `hdi-sequence`, `hdi-synonym`, `hdi-tabledata`, `hdi-trigger`, `hdi-role`, `hdi-grants`, `hdi-config` |
| CDS | `cds-entity` |
| XS Classic | `xsc-table`, `xsc-view`, `xsc-schema`, `xsc-import`, `xsc-proc`, `xsc-role`, `xsc-xsaccess`, `xsodata-service` |
| XSJS | `xsjs-service`, `xsjs-hdb-query`, `xsjs-xsds`, `xsjs-xsproc` |
| XSUnit | `xsunit-suite`, `xsunit-mockstar` |

## Blocks in SQL completion

SQL completion also lists whole blocks, right after the keywords. Type `if` in a procedure body for `IF … END IF`, `IF … ELSE`, `IF … ELSEIF` and `IF … ELSEIF … ELSE`.

There are blocks for:

- loops: `WHILE`, `FOR` over a range or a cursor, and `LOOP`. The one over a range comes with the declaration of its variable
- nested blocks, autonomous transactions and parallel execution
- cursor and condition declarations, handlers and `SIGNAL`
- `MERGE INTO`, `WITH`, `DO BEGIN … END` and `CASE` expressions

Each block is only offered where its code is valid. Declarations don't appear after the first statement, and `DO` doesn't appear inside a body. Keywords follow `hanasql.format.keywordCase`.

Set `hanasql.sql.blockSnippets` to `false` to turn all blocks off, also those of the next section.

## Blocks in CDS, OData services and classic roles

These files have blocks, too. Type the first word, such as `asso` in a service, and pick the block after the keyword:

```xsodata
association "OrderItems"
    principal "Orders"("ID") multiplicity "1"
    dependent "Items"("ORDER_ID") multiplicity "*";
```

`Tab` goes from name to name. Where only a few values are possible, such as `"1"` or `"*"`, a list opens.

| File | Blocks |
| :--- | :--- |
| CDS models | `view … as select from`, `Association to … on`, `mixin { } into { }`, `technical configuration { }` |
| `.hdbcds` only | `generated … as identity`, `AccessPolicy` with a role |
| OData services | `association`, `navigates`, `settings { }`, and `create`, `update` and `delete` with `using` or `events` |
| Classic roles | `catalog sql object`, `package` |

A block appears only where its first keyword can stand: `settings { }`, for example, only after the `service` block. A `;` that already follows the cursor is not added again.

## Learn more

The [specification](../specs/artifacts/artifact-templates.md) has the exact rules for names and namespaces.
