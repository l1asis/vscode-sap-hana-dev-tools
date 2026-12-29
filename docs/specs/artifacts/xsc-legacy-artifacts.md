# Legacy & UI Integration XS Classic Artifacts (`.xsappsite`, `.xswidget`, `.hdbdecisiontable`, `.xsxmla`, `.hdbtid`, `.hdbtim`, `.hdbviewcache`, `.halmscenario`)

> Source: SAP HANA Developer Guide, "Create a Tile Catalog" … "Create and Import Custom Themes"
> Source: SAP HANA Developer Guide, "Changing the Layout of a Decision Table" … "Using Parameters in a Decision Table"
> Source: SAP HANA XS Advanced Migration Guide, "Programming Models"
> Source: SAP HANA XS Advanced Migration Guide, "hdbtable"
> Source: SAP HANA Cloud Migration Guide, "Design-time Content Compatibility" § SAP HANA Repository

---

## Artifact Overview `[XSC]`

| Extension | Language ID | TextMate Scope | Format Category | Status & Source Notes |
| :--- | :--- | :--- | :--- | :--- |
| `.xsappsite` | `xsappsite` | `source.xsappsite` | XS Classic JSON | `[XSC]` Fiori Launchpad Application Site. Edited visually in SAP HANA Studio embedded browser editor (`Runtime Version` JSON). Raw JSON key schema is not printed in the SAP guides. |
| `.xswidget` | `xswidget` | `text.xml.hana` | XML Model | `[XSC]` UI Integration Services Tile Catalog / Widget. Edited visually in SAP HANA Studio embedded browser editor. Raw XML schema is not printed in the SAP guides. |
| `.hdbdecisiontable` | `hdbdecisiontable` | `text.xml.hana` | XML Model | `[XSC]` Tabular Business Rule Decision Table (`SAP_HANA_Developer_Guide` describes Studio graphical editor; XSA migration guide cites `*.hdbruldec` / `*.decrule` equivalents). Exact `.hdbdecisiontable` extension is not printed in the SAP guides. |
| `.xsxmla` | `xsxmla` | `source.xsxmla` | Service Definition / KV | `[XSC]` XS Classic XML for Analysis (XMLA) service definition. Unsupported in XSA (XS Advanced Migration Guide, _Programming Models_). Exact `.xsxmla` syntax listing is not printed in the SAP guides. |
| `.hdbtid` | `hdbtid` | `source.hdbtid` | Classic KV | `[XSC]` Deprecated Table Import Data definition (XS Advanced Migration Guide, _hdbtable_), superseded by `.hdbti` (`[XSC]`) and `.hdbtabledata` (`[HDI]`). Raw `.hdbtid` syntax is not printed in the SAP guides. |
| `.hdbtim` | `hdbtim` | `source.hdbtim` | Classic KV | `[XSC]` Deprecated Table Import Schema definition (XS Advanced Migration Guide, _hdbtable_), superseded by `.hdbti` (`[XSC]`) and `.hdbtabledata` (`[HDI]`). Raw `.hdbtim` syntax is not printed in the SAP guides. |
| `.hdbviewcache` | `hdbviewcache` | `source.hdbviewcache` | JSON | `[XSC]` Static result cache of a view (§ View Caches). |
| `.halmscenario` | `halmscenario` | `source.halmscenario` | JSON | `[XSC]` Scenario of application lifecycle management (§ Lifecycle Management Scenarios). |

---

## Grammar Conventions

- **`.xsappsite` (`source.xsappsite`):** Tolerant JSON (`comments`, double-quoted keys/strings, numbers, booleans/null, structural punctuation) highlighting common Fiori launchpad site properties (`id`, `title`, `description`, `theme`, `catalogs`, `groups`, `tiles`, `personalization`).
- **`.hdbviewcache` (`source.hdbviewcache`), `.halmscenario` (`source.halmscenario`):** JSON with the keys of their sections below.
- **`.xswidget`, `.hdbdecisiontable` (`text.xml.hana`):** Delegates to SAP HANA XML (`syntaxes/hanaxml.tmLanguage.json`, spec `docs/specs/grammars/hana-xml.md`).
- **`.xsxmla` (`source.xsxmla`):** Highlights XS Classic service block structure (`service { ... }`, `namespace`), repository object references (`"pkg::VIEW"`), XMLA terms (`analytic`, `calculation`, `cube`, `dimension`, `measure`, `metadata`), classic `key = value;` assignments, `//` / `/* */` comments, and strings.
- **`.hdbtid`, `.hdbtim` (`source.hdbtid`, `source.hdbtim`):** Classic XS key-value syntax (`key = value;`, `//` / `/* */` comments, double-quoted strings, numbers, booleans, braces/brackets, semicolons).

---

## Decision Tables (`.hdbruldec`, `.decrule`, `.hdbdecisiontable`) `[XSC]`

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Working with Decision Tables" … "Use Calculated Attributes in Decision Tables"
> Source: SAP HANA XS Advanced Migration Guide, "Prepare XS Classic Artifacts for Migration"
> Source: SAP-archive/cloud-hana-shine-sp8 @ 1faebe9000f8 (GitHub): `shinesp8/models/DT_CUSTOMER_DISCOUNT_CALCULATION.hdbruldec`, `DT_TAX_CALCULATION.hdbruldec`
> Source: SAP-archive/hana-dynamic-deploy @ c7d429bf5751 (GitHub): `xist/DT00.hdbruldec`

The Studio Modeling Guide describes the decision table editor, not the file. Suffixes: `artifact-registry.md` §2 (`.hdbruldec`, `.decrule`, `.hdbdecisiontable`) and §3 (`.hdbruledec`, a typo). The guides do not print the XML. The structure below comes from three SAP files, which is too few for a content check, so the file gets only the well-formedness checks of `grammars/hana-xml.md` §5. The other facts describe the model that such a check would need.

The root is `dtmodel:decisionTableModel` with the `id` of the table and `schemaVersion="1.0"`. Namespaces:

| Prefix | Namespace |
| :--- | :--- |
| `dtmodel` | `http://www.sap.com/ndb/DecisionTableModel1.ecore` |
| `core` | `http://www.sap.com/ndb/Rules/Core` |
| `alias` | `http://www.sap.com/ndb/Rules/Alias` |
| `table` | `http://www.sap.com/ndb/Rules/DecisionTable` |

| Part | XML |
| :--- | :--- |
| Data foundation | `privateDataFoundation/tableProxies/tableProxy/table` with `schemaName` and `columnObjectName`. A table type of the repository is in the schema `_SYS_BIC` |
| Parameter | `dtmodel:variables/core:variable` with `core:name`, `core:type`, `core:length` and `core:scale`; `core:valueDomain core:type="empty"` for the type _Empty_ |
| Names in the editor | `alias:aliasset/alias:basealias`: `alias:TableAlias` for a column, `alias:Alias` for a parameter |
| Condition column | `table:decisiontable/table:conditionstub`. Its `core:TableReference` names the column (`core:columnName`) and the table (`core:schemaName`, `core:columnObjectName`, `core:modelType` `table` or `tabletype`) |
| Condition value | `table:cv` in its condition column, with `core:comparator` (`Equals`, `Greater Than`, `Greater Than Equals`, `Less Than`, `Less Than Equals`) and the value in `core:primitive` |
| Action column | `table:decisiontable/table:actionstub` with `core:abstractaction`: `core:Action` for a parameter (`core:varname`), `core:TableAction` for a table column |
| Action value | `table:av` in its action column; `table:ce-id-refs` lists the condition values of its row by `table:id` |
| Layout | `table:decisiontable/table:tablelayout`: the cells of each condition column with their row span |

Rules of the model:

| Part | Rule |
| :--- | :--- |
| Data foundation | One table type, one information view, or one or more physical tables. An analytic view qualifies only with a calculated attribute |
| Conditions | Columns of the data foundation, parameters or calculated attributes |
| Actions | Columns of physical tables, or parameters. Table type and information view columns can only be conditions |
| Parameters | Type _Static List_ (values with optional aliases) or _Empty_ (any value of the data type). A parameter condition becomes an `IN` parameter of the generated procedure, a parameter action an `OUT` parameter |
| Calculated attributes | Arithmetic operators and SQL functions only. String expressions are not dynamic: a string formula without a string function is taken as a literal |
| _Mutually Exclusive_ | Boolean, `true` by default. `true`: evaluation stops at the first row that matches partly. `false`: rows are checked top-down and the first full match sets the action |
| Activation | Needs `SELECT`, `EXECUTE` and `UPDATE` on the schema for `_SYS_REPO`. Creates the procedure `"_SYS_BIC"."<package>/<name>"` and, with parameter actions, the table type `"_SYS_BIC"."<package>/<name>/TT"` |
| Execution | `CALL` of the generated procedure; `IN` values first, then `?` for the output when a parameter is an action. Parameters follow the order of the Output pane. Without parameter actions the call updates the physical table |
| Migration | Required before a move to XS Advanced: the Studio _Migrate_ action turns an active decision table into a procedure, plus an attribute view, structure and table function where needed (`artifact-registry.md` §2 notes) |

Condition value syntax:

<!-- wording: facts -->
| Operator | Data types | Cell syntax |
| :--- | :--- | :--- |
| Not Equal To | number, character | `!= <value>` |
| In, Not In | number, character | `In <v>;<v>`, `Not In <v>;<v>`; a character value that starts with `IN` is quoted |
| Like, Not Like | character | `Like <pattern>`, `Not Like <pattern>` with `*` and `?`; without the operator a pattern is a literal |
| Greater / Less Than (or Equals) | number, character | `>n`, `>=n`, `<n`, `<=n` |
| Between | number | `Between <a> and <b>` (bounds included) |
| Before Date, After Date, Between Date | date | `Before <date>` or `< <date>`, `After <date>` or `> <date>`, `Between <date> and <date>` |

`And` / `Or` combine conditions of every data type except strings. A dynamic value is an expression of attributes, parameters and calculated attributes of the cell's data type, with `+ - * /` and balanced parentheses.


---

## View Caches (`.hdbviewcache`) `[XSC]`

> Source: SAP HANA XS Advanced Migration Guide, "hdbtable"
> Source: SAP HANA Cloud Migration Guide, "Design-time Content Compatibility" § SAP HANA Repository

The guides only name the suffix. The format was asked on 2.0 SPS 08 (`connectivity/live-access.md` §6.2). The file is one JSON object, and its activation creates a static result cache for a view: `SYS.VIEWS.HAS_CACHE` becomes `STATIC`, and `SYS.RESULT_CACHE` gets a row with the cache `_SYS_CACHE#<view>`.

| Key | Type | Meaning |
| :--- | :--- | :--- |
| `view` | String | The view, `<package>::<name>` for one of the repository. Without it nothing is created |
| `view_schema` | String | Schema of the view. A view of the repository is found without it, and also with a wrong one |
| `projection_list` | Array of strings | Columns to keep in the cache. Empty, left out or no array: all columns |
| `filter` | String | SQL condition for the rows to keep. Empty or left out: all rows |
| `retention_period` | Number | Minutes until the cache is refreshed. Default 60 |
| `is_template` | Boolean | Only `false` creates the cache |

- **Without `view`, without `is_template`, or with `"is_template": true`, the activation succeeds and creates nothing.** `{}` is activated, too.
- Unknown keys are ignored, and so is `view_name`, which the editor of the SAP HANA Web-based Development Workbench highlights like a key of the format.
- **Strict JSON:** a comment, a trailing or missing comma, a single-quoted string, an array as the root and an empty file are errors (`HANA-SYN-010`, `HANA-SYN-011`). The extension writes no comment into the file. Text after the object is ignored by the activation, so `HANA-SYN-010` is a warning there.

| Code of the activation | Cause |
| :--- | :--- |
| 8103801 | No JSON object, or a `retention_period` that is no number |
| 8103805 | A `view` without a package that is no view of the catalog |
| 8103806 | A `view` with a package that does not exist |
| 71000257, 71000260 | `filter` is no SQL condition, or a column does not exist |

**HDI:** the XS Advanced Migration Guide marks the suffix as supported in HDI. The container of 2.0 SPS 08 has no build plug-in for it, and SAP HANA Cloud does not support it. The design-time file for a cache of a view in HDI is `.hdbresultcache` (`HANA-MIG-013`).

```json
{
  "view_schema": "MYSCHEMA",
  "view": "shop.model::STOCK_BY_SHELF",
  "projection_list": ["SHELF", "PIECES"],
  "filter": "\"PIECES\" > 0",
  "retention_period": 30,
  "is_template": false
}
```

Not valid: the same object with `"retention_period": "30"` (8103801).

---

## Lifecycle Management Scenarios (`.halmscenario`) `[XSC]`

> Source: SAP HANA XS Advanced Migration Guide, "hdbtable"

The guides only name the suffix. The files that 2.0 SPS 08 brings along are JSON objects, not XML. The repository activates any content, so no error of the activation says which keys are required.

| Key | Type | Content in these files |
| :--- | :--- | :--- |
| `ID` | String | Identifier of the scenario |
| `APPLICATION_COMPONENT` | String | Component for support messages |
| `SCOPE` | String | Where the scenario applies |
| `TEXTBUNDLE` | Object | `PACKAGE` and `FILE` of the `.hdbtextbundle` with the texts |
| `DISPLAYNAME`, `DESCRIPTION` | Object | `TEXT`, and `TEXT_ID` with its key in the text bundle |

The keys are highlighted. They get no completion and no hover, because no reference describes them. The file gets the JSON checks (`HANA-SYN-010`, `HANA-SYN-011`).
