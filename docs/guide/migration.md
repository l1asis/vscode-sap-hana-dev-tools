# Migration Between XS Classic and HDI

The extension converts classic artifacts to HDI syntax and back, and shows the code that HDI, XS Advanced or SAP HANA Cloud rejects. Everything runs on your files, without a database connection.

## See what a migration needs

1. Set the platforms of the migration, so that the hints show:

   ```json
   "hanasql.targetPlatforms": ["xsc", "xsa"]
   ```

   Without this setting, a workspace with `.xsapp` or `.xsaccess` files and no HDI files counts as XS Classic only, and the hints are hidden. See [Target platforms](checks.md#target-platforms).
2. Run **SAP HANA: Analyze Workspace**. The **SAP HANA Analysis** output channel counts the `HANA-MIG-*` hints per rule and per file. See [Analyze a whole workspace](workspace-analysis.md).

## Convert a file

Put the cursor on the first line of a classic artifact and open the QuickFix menu (`Ctrl+.`), or run a command from the Command Palette:

- **SAP HANA: Convert Artifact from XSC to HDI / XSA Syntax**
- **SAP HANA: Convert Artifact from HDI to XSC Classic Syntax**

The QuickFix changes the file. The commands ask whether to replace the content of the editor or to open the result in a new one.

| From | To | Direction | Rule |
| :--- | :--- | :---: | :--- |
| Classic `.hdbtable` | HDI SQL | ⇄ | `HANA-MIG-001` |
| Classic `.hdbview` | HDI SQL | ⇄ | `HANA-MIG-002` |
| Classic `.hdbsequence` | HDI SQL | ⇄ | `HANA-MIG-003` |
| Classic `.hdbrole` | HDI JSON role | → | `HANA-MIG-004` |
| `.hdbdd` | `.hdbcds` | → | `HANA-MIG-005` |
| Classic `.hdbstructure` | HDI `.hdbtabletype` | → | `HANA-MIG-006` |

### Example

```hdbtable
// Orders of the shop
table.schemaName = "SHOP";
table.tableType = COLUMNSTORE;
table.columns = [
  {name = "ID"; sqlType = INTEGER; nullable = false;},
  {name = "NOTE"; sqlType = NVARCHAR; length = 100;}
];
table.primaryKey.pkcolumns = ["ID"];
table.indexes = [ {name = "I_NOTE"; unique = false; indexColumns = ["NOTE"];} ];
```

becomes

```sql
-- Orders of the shop
COLUMN TABLE "ORDERS" (
  "ID" INTEGER NOT NULL,
  "NOTE" NVARCHAR(100),
  PRIMARY KEY ("ID")
)

-- TODO(.hdbindex): INDEX "I_NOTE" ON "ORDERS" ("NOTE")
```

### After the conversion

- **File name:** the conversion changes the text, not the file name. Rename a `.hdbstructure` to `.hdbtabletype` and a `.hdbdd` to `.hdbcds` yourself.
- **Schema:** the schema name is dropped, because an HDI container has its own.
- **Indexes:** HDI wants every index in a file of its own. The conversion leaves a `TODO` comment for each, and the way back reads these comments.
- **Comments:** when a file becomes SQL, its comments move into a block at the top, and they come back when you convert it back. In a `.hdbdd`, they stay in place. The JSON of an HDI role can't hold them, so the message of the problem lists the comments that a role would lose.

## Rename files

HDI uses other suffixes for some files. `HANA-MIG-013` shows them on the first line. Where the content can stay as it is, a QuickFix renames the file:

| XS Classic | HDI |
| :--- | :--- |
| `.calculationview` | `.hdbcalculationview` |
| `.searchruleset` | `.hdbsearchruleset` |
| `.textminingconfig` | `.hdbtextminingconfig` |
| `.hdbsynonymgrantor` | `.hdbgrants` |
| `.hdbscalarfunction`, `.hdbtablefunction` | `.hdbfunction` |

The rule also reports files that need more than a new name, and files that HDI doesn't support. It names the replacement when there is one, such as calculation views for `.attributeview` and `.analyticview`. The [artifact registry](../specs/artifacts/artifact-registry.md) lists every suffix.

## Code that HDI rejects

| Rule | Reports | QuickFix |
| :--- | :--- | :--- |
| `HANA-MIG-010` | `DEFAULT SCHEMA` in a procedure or function | Removes the clause |
| `HANA-MIG-011` | A hardcoded `_SYS_BIC` schema in SQLScript, OData services and XSJS strings | Writes the HDI name: `"_SYS_BIC"."demo.sales/CV_ORDERS"` becomes `"demo.sales::CV_ORDERS"` |
| `HANA-MIG-012` | `.hdbschema`, which the container makes obsolete, and `.hdbti`, which `.hdbtabledata` replaces | |

## XSJS in XS Advanced

| Rule | Reports | QuickFix |
| :--- | :--- | :--- |
| `HANA-MIG-020` | APIs that `@sap/xsjs` doesn't support, such as `$.repo`, `$.config` and some members of `$.session`. Also privilege checks that need a scope name from `xs-security.json` | |
| `HANA-MIG-021` | The guarded `catch (e if ...)`, which Node.js rejects | Moves the condition into the `catch` block |
| `HANA-MIG-022` | `instanceof` with `Array`, `String`, `RegExp` or `Number`, which can be false because every file has its own built-in types | For `Array` and `String`, a check that works, such as `Array.isArray(a)` |

Hover over a `$` API to see how XS Advanced supports it. See [XSJS](xsjs.md#the--api).

## SAP HANA Cloud

`HANA-MIG-030` reports `LANGUAGE R` and `RLANG` procedures, because SAP HANA Cloud has no R integration. It is an error when `cloud` is the only target platform, and a warning when it is one of several.

`CE_*` functions, which SAP HANA Cloud doesn't have either, are part of the [performance checks](checks.md#performance).

## Turn the hints off

Set `hanasql.analyze.migration` to `false`, or make `xsc` the only target platform.

## Learn more

The [specification](../specs/diagnostics/migration-xsc-to-hdi.md) lists how each property is converted.
