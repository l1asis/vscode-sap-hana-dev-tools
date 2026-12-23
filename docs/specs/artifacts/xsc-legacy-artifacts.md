# Legacy & UI Integration XS Classic Artifacts (`.xsappsite`, `.xswidget`, `.hdbdecisiontable`, `.xsxmla`, `.hdbtid`, `.hdbtim`)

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

---

## Grammar Conventions

- **`.xsappsite` (`source.xsappsite`):** Tolerant JSON (`comments`, double-quoted keys/strings, numbers, booleans/null, structural punctuation) highlighting common Fiori launchpad site properties (`id`, `title`, `description`, `theme`, `catalogs`, `groups`, `tiles`, `personalization`).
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

