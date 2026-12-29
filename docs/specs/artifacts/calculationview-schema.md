# SAP HANA Calculation View XML Schema & Validation Specification

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespace:** `HANA-LINT-101` – `HANA-LINT-108`
> **Target Extensions:** `.calculationview` `[XSC]`, `.hdbcalculationview` `[XSA]` `[HDI]` `[CLOUD]`
>
> **Sources:**
> - SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Calculation Views (.hdbcalculationview)" … "Copy Only (.txt)"
> - SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, "Authorizations for Calculation Views" … "Consume Objects That are not Included in Your Development Project"
> - SAP HANA XS Advanced Migration Guide, "hdbtextbundle" … "Migrated XS JavaScript (JS) Objects"
> - SAP HANA Modeling Guide for SAP HANA Studio, "Using Calculation Views" … "Quick Reference: Information View Properties" (`[XSC]`, §6)
> - SAP HANA Modeling Guide for SAP HANA Web Workbench, "Create Graphical Calculation Views" … "Quick Reference: Calculation View Properties" (`[XSC]`, §6)

---

## 1. Platform & Plug-in Overview

| Variant | Extension | HDI Plug-in | Data Source Reference Style | Privilege Property |
| :--- | :--- | :--- | :--- | :--- |
| `[XSC]` | `.calculationview` | Repository (`_SYS_BIC`) | `<columnObject schemaName="..." columnObjectName="..."/>` or `<resourceUri>` | `checkAnalyticPrivileges`, `ANALYTIC_PRIVILEGE` / `SQL_ANALYTIC_PRIVILEGE` |
| `[XSA]` `[HDI]` `[CLOUD]` | `.hdbcalculationview` | `com.sap.hana.di.calculationview` | `<resourceUri>pkg::OBJECT</resourceUri>` | `applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE"` \| `"NONE"` |

---

## 2. Canonical XML Structural Schema

```xml
<?xml version="1.0" encoding="UTF-8"?>
<Calculation:scenario
    xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore"
    schemaVersion="2.3"
    id="<package::ViewName>"
    outputViewType="Projection | Aggregation | Join | Union | StarJoin"
    dataCategory="CUBE | DIMENSION | DEFAULT | SQL_ACCESS_ONLY"
    applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE | ANALYTIC_PRIVILEGE | NONE"
    defaultClient="$$client$$ | <fixed_client>">

  <descriptions defaultDescription="..."/>
  <localVariables>
    <variable id="..." parameter="true">...</variable> <!-- §7 -->
  </localVariables>

  <dataSources>
    <DataSource id="DS_1" type="DATA_BASE_TABLE | CALCULATION_VIEW | TABLE_FUNCTION">
      <!-- [HDI] -->
      <resourceUri>pkg::TABLE_OR_SYNONYM</resourceUri>
      <!-- [XSC legacy] -->
      <columnObject schemaName="SCHEMA" columnObjectName="TABLE"/>
    </DataSource>
  </dataSources>

  <calculationViews>
    <calculationView xsi:type="Calculation:ProjectionView" id="Projection_1">
      <viewAttributes>
        <viewAttribute id="COL1"/>
      </viewAttributes>
      <calculatedViewAttributes>
        <calculatedViewAttribute id="CALC_COL" datatype="INTEGER">
          <formula>...</formula>
        </calculatedViewAttribute>
      </calculatedViewAttributes>
      <input node="#DS_1">
        <mapping xsi:type="Calculation:AttributeMapping" target="COL1" source="COL1"/>
      </input>
    </calculationView>
  </calculationViews>

  <logicalModel id="Projection_1">
    <attributes>
      <attribute id="COL1">
        <keyMapping columnObjectName="Projection_1" columnName="COL1"/>
      </attribute>
    </attributes>
    <calculatedAttributes>...</calculatedAttributes>
    <baseMeasures> <!-- or <measures> -->
      <measure id="AMT" aggregationType="sum">
        <measureMapping columnObjectName="Projection_1" columnName="AMT"/>
      </measure>
    </baseMeasures>
  </logicalModel>

</Calculation:scenario>
```

**References and `schemaVersion`.** The example has version 2.3, where a reference starts with `#` (`node="#DS_1"`). Files of version 3.0 write the name alone (`node="DS_1"`, `<attributeRef>COL1$local</attributeRef>`). The build plug-in of 2.0 SPS 08 accepts both forms for 2.x. In a file of version 3.0 it takes the `#` as a part of the name, and the deployment fails (8201003). `HANA-LINT-102` accepts both forms in every version.

---

## 3. Supported View Node Types & Cardinality Constraints

> Source: SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, "Anonymize Data Using Calculation Views"
> Source: SAP HANA Cloud Migration Guide, "Design-time Content Compatibility"
> Source: SAP-archive/hana-data-anonymization-vldb-demo @ 8841f9900d6c (GitHub): `db/src/HRDB_VIEW_DIFF_PRIV.hdbcalculationview`, `db/src/HRDB_VIEW_K_ANON.hdbcalculationview`
> Source: SAP-archive/hana-xsa-calculation-view-anonymity @ f88e595badfd (GitHub): `db/src/models/K_ANONYMITY.hdbcalculationview`

| `xsi:type` Value | Required `<input>` Count | Notes / Constraints |
| :--- | :---: | :--- |
| `Calculation:ProjectionView` | `= 1` | Default leaf/output node for `DIMENSION` and `SQL Access Only`. |
| `Calculation:AggregationView` | `= 1` | Default output node for `CUBE`; measures use `SUM`, `MIN`, `MAX`, `COUNT`, `AVG`, `VAR`, `STDDEV`, `MEDIAN`. |
| `Calculation:RankView` | `= 1` | Partitions and ranks rows (`partitionAttributes`, `orderByElements`). |
| `Calculation:JoinView` | `>= 2` `[XSA]` `[HDI]`; `= 2` `[XSC]` | Equi-join / temporal join; defines `<joinAttribute>` keys. More than two inputs (multi join) only in the XS Advanced modelers (§6.2). |
| `Calculation:NonEquiJoinView` | `>= 2` | Non-equi comparisons (`<`, `>=`, `!=`). |
| `Calculation:StarJoinView` | `>= 1` (1 fact + dims) | The modelers write a star join without this node, with shared dimensions: §12. The data categories of both forms: §6.3. |
| `Calculation:UnionView` | `>= 2` | Combines result sets via column mappings. |
| `Calculation:IntersectView` | `= 2` | Set intersection across two sources. |
| `Calculation:MinusView` | `= 2` | Set difference across two sources. |
| `Calculation:HierarchyView` | `>= 1` | SAP HANA hierarchy functions node. |
| `Calculation:TableFunctionView` | `0..N` | Invokes tabular/scalar `.hdbfunction` as source node. |
| `Calculation:GraphView` | `0..1` | Leaf node referencing graph workspace. |
| `Calculation:AnonymizeView` | `= 1` | Anonymization node `[XSA]` `[HDI]`; SAP HANA Cloud has none. Its input is a table, a view or another node. `method` is `kAnonymity` or `differentialPrivacy`, with the settings in `<anonymizeParameterization>`. Every column has a mapping. |
| `Calculation:ScriptView` *(Legacy)* | `0` | **Deprecated in HDI / unsupported in HANA Cloud**; convert to Table Function (`.hdbfunction`). `[XSC]`: the only node of a script-based view; `dataCategory` `CUBE` or none (§6.1). |

---

## 4. Semantic & Security Properties

- **Data Category Constraints (`dataCategory`):**
  - `CUBE`: Must define at least one measure under `<baseMeasures>` / `<measures>` for multidimensional reporting (SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, "Supported Data Categories for Calculation Views"). Supports Star Join.
  - `DIMENSION`: Outputs attributes only; cannot define measures or Star Join root (SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, "Supported Data Categories for Calculation Views").
  - `SQL_ACCESS_ONLY` / blank: Not exposed to BI reporting tools; discouraged in SAP HANA Cloud (prefer `DIMENSION`/`CUBE` without MDX technical hierarchies: SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, "Supported Data Categories for Calculation Views").
- **Privilege Mode (`applyPrivilegeType`):**
  - `SQL_ANALYTIC_PRIVILEGE`: Recommended for HDI and SAP HANA Cloud (SAP HANA XS Advanced Migration Guide, "Modeler Artifacts (Attribute, Analytic, Calcview etc.)").
  - `ANALYTIC_PRIVILEGE`: Classical XML analytic privilege (`[XSC]` only; convert to `.hdbanalyticprivilege` SQL privileges).
  - `NONE`: Unprotected analytical view output (no row-level analytic privilege filtering).
  - `checkAnalyticPrivileges`: Legacy XSC boolean attribute ignored in HDI (SAP HANA XS Advanced Migration Guide, "Modeler Artifacts (Attribute, Analytic, Calcview etc.)").

---

## 5. Static Validation Rules (`HANA-LINT-101` – `HANA-LINT-108`)

| Rule ID | Severity | QuickFix | Trigger Condition | Message |
| :--- | :--- | :---: | :--- | :--- |
| `HANA-LINT-101` | `Error` | No | XML syntax error (unclosed/mismatched tag), missing `<Calculation:scenario>` root, or missing root `id` attribute. | `Malformed calculation view XML: <detail>.` |
| `HANA-LINT-102` | `Error` | No | `<input node="#X">` points to undefined DataSource/calculationView ID, missing `node` attribute, or cyclic/self input reference. | `Unresolved or cyclic node input '#<X>' in calculationView '<id>'.` |
| `HANA-LINT-103` | `Error` | No | Node `<input>` count violates arity rules (e.g., `ProjectionView`/`AggregationView`/`RankView`/`AnonymizeView` != 1 input; `JoinView`/`IntersectView`/`MinusView` < 2 inputs, `UnionView` without input). `[XSC]` `.calculationview`: `JoinView` != 2 inputs (§6.2). | `Node '<id>' of type '<xsi:type>' requires <expected> <input> elements (found <actual>).` |
| `HANA-LINT-104` | `Error` / `Warning` | No | Missing `<logicalModel>` or `logicalModel@id` does not match any `<calculationView id>`; OR `dataCategory="CUBE"` defines 0 measures; OR `dataCategory="DIMENSION"` defines measures; OR the data category does not allow what the view has (§6.3: a star join with `DIMENSION`, and in `[XSC]` with anything but `CUBE`; `[XSC]` `ScriptView` with `DIMENSION`). | `LogicalModel validation error: <detail>.` |
| `HANA-LINT-105` | `Warning` | No | Duplicate `id` across `<DataSource>`/`<calculationView>`/`<attribute>`/`<measure>`, OR `<keyMapping>`/`<measureMapping>` `columnObjectName` names neither a view node nor a data source (§5.2). | `Duplicate ID '<id>' across DataSource/calculationView nodes.`, `Duplicate ID '<id>' in logicalModel attributes/measures.`, `This mapping reads from '<name>', but the view has no node or data source of that name.` |
| `HANA-LINT-106` | `Warning` | Yes | `applyPrivilegeType="ANALYTIC_PRIVILEGE"` or `checkAnalyticPrivileges="true"`. QuickFix updates to `applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE"`. | `Calculation view uses legacy analytic privilege setting ('<val>'). Prefer 'applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE"'.` |
| `HANA-LINT-106` | `Information` | Yes | `applyPrivilegeType="NONE"` on `CUBE`/`DIMENSION` view. It is a valid choice for data that everyone may see, so the QuickFix is not preferred: with `SQL_ANALYTIC_PRIVILEGE`, a user without an analytic privilege for the view sees no rows. | `The view checks no analytic privilege: whoever may select from it sees all rows. To restrict rows, set applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE" and grant analytic privileges.` |
| `HANA-LINT-107` | `Warning` | Yes | `.hdbcalculationview` contains XSC `<columnObject schemaName="..."/>`, `defaultSchema="..."`, or deprecated `Calculation:ScriptView`. QuickFix strips `schemaName`/`defaultSchema` where applicable. | `XSC-only construct ('<attr>') found in HDI .hdbcalculationview. Use schema-agnostic <resourceUri> and Table Functions.` |
| `HANA-LINT-108` | `Error` | Yes | A node or the semantics node reads a column from a data source whose object does not have it (§5.1). Needs the workspace index. | `Table "<object>" has no column "<name>".` |

All rules are off with `hanasql.analyze.calculationView` set to `false`. `HANA-LINT-101` – `107` read the file alone.

### 5.1 `HANA-LINT-108` – no column of the data source

> Source: SAP-samples/hana-cloud-learning @ 5777313d3045 (GitHub): the data sources and mappings of its `.hdbcalculationview` files, with the tables and functions beside them
> Source: SAP-samples/hana-shine-xsa @ 0cfd539e629e (GitHub): the same, with its CDS entities
>
> **Code:** `src/analyzer/calculationview-sources.ts`, pure, built on the models of §8 and §9 and the workspace index.

A view names the columns of its data sources, or takes them under the same name (§9.3). When such a column is renamed or dropped in its table, the view fails only when it is deployed or activated.

- **Columns that are checked:** every read of the column model whose kind is `source` (§9.2): the `source` of a mapping, a column without a mapping in a projection, aggregation or rank node, and the `columnName` of a `keyMapping` or `measureMapping` in a view without nodes. A table function node reads no data source by name (§9.3).
- **The object** is that of the first `<columnObject>` of the data source, else of its first `<resourceUri>` (§8.3). Of the objects that the name matches in the index (`diagnostics/workspace-index.md` §3.2), those of the workspace folder of the view count; when it has none, all of them. Synonyms are followed under the same conditions, at most 4 times.
- **Trigger:** the object and its columns are certain (below), and none of them has the name. Names are compared exactly, letter case included: every name that the cited samples read from a certain object is written as its column.
- **Structured CDS elements** have the name of their column, with a dot (`HISTORY.CREATEDAT`), as the index gives it (`diagnostics/workspace-index.md` §3.6).
- **Span:** the value of `source` or `columnName`, or of the `id` of a column without a mapping, quotes included. Each place is a finding.
- **Message:** `Table "<object>" has no column "<name>".`, or `View`, or `Table function`, then `Did you mean "<column>"?` when one column is close, after a space. `<object>` is the object after synonyms. Close is defined in `diagnostics/tabledata-rules.md` §3.3.
- **QuickFix**, for a close column, preferred: `Change to "<column>"` in a mapping. A column without a mapping keeps its name, as other columns read it by that name, and gets a mapping: `Map "<name>" to "<column>"`.

| Not certain, so no finding | Why |
| :--- | :--- |
| XML with an error | a read can be cut off. `HANA-LINT-101` reports the error |
| the index does not hold the object, or the target of a synonym | it can be in the database |
| the columns are not all known: `SELECT *` over an unknown object, a table `WITH SCHEMA FLEXIBILITY`, a virtual table, a CDS element of an unknown type, a CDS extension | `SchemaIndex.knowsEveryColumn` |
| the database can have other columns (`columnsRevisable`): another calculation view, a SQL view that takes `*` from one or from a system view | `diagnostics/workspace-index.md` §2.11, §3.8 |
| a script can drop or change the object | `diagnostics/workspace-index.md` §2.10 |
| several objects match, and their column names are not the same | it is open which one is meant |

**Table functions** count as certain: their file declares the result columns, after `RETURNS TABLE` or in a table type.

| Point | Decision |
| :--- | :--- |
| Severity | An error, as `HANA-LINT-701` is for OData services: the mistake is the same, and what is not certain stays silent |
| Another calculation view as a data source | Silent. The index does not rely on the columns of a calculation view |

**Re-analysis.** An open calculation view, and the workspace result of a closed one, is analyzed again when the index announces the name of one of its data sources (`diagnostics/workspace-index.md` §4.4): the name after the last `::`, else after the first `/`. The graph marks the same columns (`diagnostics/calculation-view-graph.md` §9.4).

Before (`app::ORDERS` has `ORDER_ID`, `AMOUNT`):

```xml
<viewAttributes><viewAttribute id="ORDER_ID"/><viewAttribute id="TOTAL"/></viewAttributes>
<input node="#ORDERS">
  <mapping xsi:type="Calculation:AttributeMapping" target="TOTAL" source="AMOUNTS"/>
</input>
```

After:

```xml
<viewAttributes><viewAttribute id="ORDER_ID"/><viewAttribute id="TOTAL"/></viewAttributes>
<input node="#ORDERS">
  <mapping xsi:type="Calculation:AttributeMapping" target="TOTAL" source="AMOUNT"/>
</input>
```

**Tests:** `test/calculationview-sources.test.ts`: a mapping, a column without a mapping, a join, a union, a view without nodes; tables, CDS entities with structured elements, SQL views, table functions, repository tables `[XSC]`; synonyms; each row of the table above; two objects of one name with equal and different columns; both QuickFixes; settings and suppression; the names that a view reads; a changed table; XML cut at every offset.

### 5.2 `HANA-LINT-105` – what a mapping of the logical model names

> Source: SAP-samples/hana-cloud-learning @ 5777313d3045 (GitHub): the mappings of its `.hdbcalculationview` files without nodes

The `columnObjectName` of a `<keyMapping>` or `<measureMapping>` names what the column comes from:

- the `id` of a view node or of a data source, or the `id` of the view;
- in a view without nodes, also the object of a data source: the `columnObjectName` of its `<columnObject>`, or its `<resourceUri>`. The name counts in full and without its namespace (the part after the last `::`): a view over the entity `app.db::Orders.Header` maps `columnObjectName="Orders.Header"` or `"app.db::Orders.Header"`.

---

## 6. XS Classic `.calculationview` (SAP HANA Studio and Web Workbench) `[XSC]`

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Using Calculation Views" … "Supported Data Categories for Information Views"
> Source: SAP HANA Modeling Guide for SAP HANA Web Workbench, "Create Graphical Calculation Views" … "Supported Data Categories for Information Views"
> Source: SAP HANA XS Advanced Migration Guide, "Migrated XS Database Objects"

The XS Advanced Migration Guide marks `.calculationview` as supported in the repository and in HDI with the same syntax, so the XML of §2 covers both suffixes. The two XS Classic modelers (SAP HANA Studio, SAP HANA Web Workbench) offer fewer node types than the XS Advanced modelers, and their data-category rules are stricter. The Studio and Web Workbench guides agree on every rule below. Neither prints the XML: the guides describe modeler concepts, and the XML names come from §2 and §3.

### 6.1 View types

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Create Script-Based Calculation Views"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Use Script-based Calculation Views as Table Functions"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Create Graphical Calculation Views"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Quick Reference: Information View Properties" § Script-based Calculation View Properties
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Convert Script-based Calculation Views to Graphical Calculation Views"

| View type | Modeler _Type_ | Nodes | Data categories | Properties only this type has |
| :--- | :--- | :--- | :--- | :--- |
| Graphical | Graphical | §6.2 | Cube, Dimension, blank | §6.4 |
| Script-based | SQL Script | exactly one script node (`Calculation:ScriptView`) | Cube or blank | _Run With_ (definer's or invoker's rights), _Parameter Case Sensitive_ (set at creation), _Default Schema_ for unqualified names in the script |

Script-based views:

- The output structure is a list of columns with type and length. The script fills it by assigning a query to `var_out`, which must return the declared columns in the declared order and types.
- Two output columns with the same name are an error.
- `IN` cannot filter on a dynamic value list inside the script; the guide names `APPLY_FILTER` instead.
- Without a default schema, every object in the script is schema-qualified.
- The Studio modeler can save the script as a table function and keep the view (_Save_), or replace the view (_Migrate_): the table function becomes the data source of the default node of a new graphical view with the same name. The bulk migration (SPS 11 and later) names the table function `TABLE_FUNCTION_<view>`. The new graphical view always runs with security mode `DEFINER`, even when the script view used `INVOKER`.
- HDI and SAP HANA Cloud do not support script views (`HANA-LINT-107`, §3).

### 6.2 View nodes and data sources

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Supported View Nodes for Modeling Graphical Calculation Views"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Create Graphical Calculation Views With Star Joins"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Use Table Functions as a Data Source" … "Modeling Graphical Calculation Views With Tenant Databases"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Create Joins", "Create Unions"
> Source: SAP HANA Modeling Guide for SAP HANA Web Workbench, "Supported View Nodes for Modeling Graphical Calculation Views"
> Source: SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, "Supported View Nodes for Modeling Calculation Views", "Create Joins" § multi join

| Modeler node | `xsi:type` | Inputs `[XSC]` | Inputs `[XSA]` `[HDI]` | `[XSC]` notes |
| :--- | :--- | :---: | :---: | :--- |
| Projection | `Calculation:ProjectionView` | 1 | 1 | Default node of Dimension and blank views |
| Aggregation | `Calculation:AggregationView` | 1 | 1 | Default node of Cube views. The node table names `sum`, `min`, `max` as aggregation types |
| Rank | `Calculation:RankView` | 1 | 1 | |
| Join | `Calculation:JoinView` | **exactly 2** | 2 or more (multi join) | The first source added is the left table. _Swap Left and Right Tables_ exchanges them |
| Union | `Calculation:UnionView` | 1 or more | 1 or more | An unmapped target column can take a constant; a new constant column is null by default. A union with one input is valid: a node that splits the data for parallel processing has only one data source (SAP HANA Cloud, SAP HANA Database Modeling Guide for SAP Web IDE Full-Stack, "Control Parallelization") |
| Star join | that of its output node, with shared dimensions (§12). `Calculation:StarJoinView` is read too | those of the output node; `StarJoinView`: 1 or more | same | Chosen at creation (_With Star Join_), only for data category Cube (§6.3) |
| Script | `Calculation:ScriptView` | 0 | not supported | Only node of a script-based view (§6.1) |

The node types the XS Advanced modelers add (`NonEquiJoinView`, `IntersectView`, `MinusView`, `HierarchyView`, `GraphView`, `AnonymizeView`, the table function node) are missing from the XS Classic modelers. They are not reported in a `.calculationview`: the guides list what a modeler offers, not what activation rejects.

**Data sources** of a graphical XS Classic view:

| Source | Constraint |
| :--- | :--- |
| Catalog tables, column views, attribute, analytic and calculation views | — |
| Table functions | Repository or catalog table functions. They are edited in the SAP HANA Development perspective, not in the Modeler perspective |
| SAP HANA CDS entities and views | From SAP HANA 1.0 SPS 10. Names are case-sensitive. Added through _Add Objects_ only |
| Objects of another tenant database | Catalog tables, SQL views and graphical calculation views, active before use. The local `_SYS_REPO` needs a remote identity in the remote database. Remote sources cannot use the session client: model cross-client views |
| Star join dimension sources | Calculation views with data category Dimension or blank only. The star join node's input supplies the central fact table. The bottom data source runs first |

**Validation:** `HANA-LINT-103` requires 2 join inputs in a `.calculationview`. A `.hdbcalculationview`, or a `.calculationview` checked with a target platform set without `xsc` (`diagnostics/sql-intellisense.md` §11.4), keeps the XS Advanced rule of 2 or more. The star-join source categories need the referenced views and are not checked offline.

### 6.3 Data categories

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Supported Data Categories for Information Views"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Create Graphical Calculation Views With Star Joins"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Quick Reference: Information View Properties"
> Source: SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, "Supported Data Categories for Calculation Views", "Create Calculation Views with Star Joins"
> Source: SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Avoiding Long Build Times for Calculation Views"

| Data category | `dataCategory` | Default node | Measures | Star join `[XSC]` | Star join `[XSA]` `[HDI]` | Visible to reporting tools |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: |
| Cube | `CUBE` | Aggregation | at least one, or activation fails | yes | yes | yes |
| Dimension | `DIMENSION` | Projection | none (numeric columns stay attributes) | no | no | only through Cube views that use it |
| blank `[XSC]` / SQL Access Only `[XSA]` | not printed for `[XSC]`. The Cloud Performance Guide writes the XS Advanced value as `SQL ACCESS ONLY`, formerly `DEFAULT` | Projection | allowed | no | yes | no |

Allowed data categories per view type `[XSC]`: graphical calculation view Cube, Dimension or blank; script-based calculation view Cube or blank. Analytic and attribute views: `artifacts/xsc-modeled-views.md` §3.3. SAP HANA Cloud has no SQL Access Only category.

**Validation (`HANA-LINT-104`, `Error`).** Runs only when the root has a `dataCategory` attribute, because the XML spelling of the blank category is not printed. The span is the attribute value.

A view is a **star join** when one of these is true. A view with both gets one finding:

- `<logicalModel>` has at least one `<logicalJoin>` in `<sharedDimensions>`, as the modelers write it (§12). An empty `<sharedDimensions>` is no star join.
- It has a `Calculation:StarJoinView` node. The files cited in §12 have none, and the guides name a star join node without printing its XML, so the node type stays supported.

| Condition | Platform | Message detail |
| :--- | :--- | :--- |
| A star join and `dataCategory` other than `CUBE` | `.calculationview` `[XSC]` | `a star join requires dataCategory="CUBE" in an XS Classic calculation view (found '<value>')` |
| A star join and `dataCategory="DIMENSION"` | `.hdbcalculationview` `[XSA]` `[HDI]` | `a star join cannot be used in a view with dataCategory="DIMENSION"` |
| A `Calculation:ScriptView` node and `dataCategory="DIMENSION"` | `.calculationview` `[XSC]` | `a script-based XS Classic calculation view allows dataCategory="CUBE" or no data category, not "DIMENSION"` |

A `.calculationview` checked with a target platform set without `xsc` follows the `[XSA]` `[HDI]` row, as in §6.2.

Before (a finding on both platforms):

```xml
<Calculation:scenario id="CV_TRIPS" dataCategory="DIMENSION">
  ...
  <logicalModel id="Trips_1">
    ...
    <sharedDimensions>
      <logicalJoin associatedObjectUri="fleet::CV_DEPOT">...</logicalJoin>
    </sharedDimensions>
  </logicalModel>
</Calculation:scenario>
```

After: `dataCategory="CUBE"`, with at least one measure.

**Tests:** `test/calculationview-validator.test.ts`: both forms of a star join with each data category and without one, for `[XSC]` and `[XSA]` `[HDI]`; both forms in one view; an empty and a misplaced `<sharedDimensions>`; script views.

### 6.4 View properties

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Quick Reference: Information View Properties"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Working With Information View Properties" … "Maintain Modeler Object Labels in Multiple Languages"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Create Graphical Calculation Views" § Procedure steps 11–12
> Source: SAP HANA Modeling Guide for SAP HANA Web Workbench, "Quick Reference: Calculation View Properties"
> Source: SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, "Quick Reference: Calculation View Properties"

Properties of the _View Properties_ tab. The guides do not print their XML attribute names; only those already in §2 (`dataCategory`, `applyPrivilegeType`, `defaultClient`, `defaultSchema`) are known. The last column compares with the Web IDE quick reference.

| Property | Graphical | Script-based | Values / effect | In the `[XSA]` quick reference |
| :--- | :---: | :---: | :--- | :---: |
| Data Category | ✔ | ✔ | §6.3 | ✔ |
| Default Client | ✔ | ✔ | blank: no client filter (cross client); _Session Client_: client of the user profile; _Fixed Client_: one client value such as `001` | ✔ |
| Apply Privileges | ✔ | ✔ | Classical Analytic Privileges, SQL Analytic Privileges, or none (`artifacts/analytic-privileges.md` §2) | ✔ |
| Default Schema | ✔ | ✔ | Graphical: schema of the currency and unit conversion tables. Script-based: schema for unqualified names. Removed by the HDI migration (`HANA-LINT-107`) | — |
| Default Member | ✔ | — | Default member of every hierarchy of the view | — |
| Enable History, History Input Parameter | ✔ | ✔ | Time travel queries; the input parameter carries the timestamp | — |
| Deprecate | ✔ | ✔ | Boolean. The editor warns on views and analytic privileges that use a deprecated view | — |
| Translate | ✔ | ✔ | Boolean: object labels kept in several languages | — |
| Execute In | ✔ | — | SQL engine or column engine | ✔ |
| Cache, Cache Invalidation Period | ✔ | ✔ | Cache invalidation support; invalidation by time interval or on data change | ✔ |
| Pruning Configuration Table | ✔ | — | Table that drives union pruning | ✔ |
| Propagate Instantiation to SQL | ✔ | — | Boolean: unrequested attributes are pruned also for SQL and CDS views on top | ✔ |
| Analyticview Compatibility Mode | ✔ | — | Boolean: the join engine drops an N:M join of the star join when neither side is requested and no filter applies | ✔ |
| Count Star Column | ✔ | — | Column that stores `COUNT(*)` results. Set to `row.count` in views migrated from analytic views | ✔ |
| Run With | — | ✔ | Definer's rights or invoker's rights | — |
| Execution Hints | Web Workbench only | — | | ✔ |
| Static Cache, Snapshots | — | — | XS Advanced only | ✔ |

Graphical views also have _Always Aggregate Results_ on the default aggregation node and _Keep Flag_ on output columns (the column stays in the `GROUP BY` when the query does not request it).

### 6.5 Joins

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Join Properties", "Supported Join Types"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Create Graphical Calculation Views With Star Joins" § Procedure step 13
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Migration Impact" § Temporal Joins

| Join type | Notes |
| :--- | :--- |
| Inner, Left Outer, Right Outer | |
| Referential | Inner join that assumes referential integrity |
| Text Join | Needs a language column |
| Full Outer | Only in calculation views created with SPS 11 or later |

Join properties: _Join Type_, _Cardinality_ (empty by default: determined at run time), _Language Column_, _Dynamic Join_, _Optimize Join Columns_. In a star join, Right Outer and Full Outer are allowed only on the last (bottom) data source. Temporal joins exist only in star joins.

Their XML attributes (`joinType`, `cardinality`, `optimizeJoinColumns`, `dynamic` on the join node; `logicalJoin/properties` for a star join) are not printed in the SAP guides. `diagnostics/performance-rules.md` §6.1 lists them from SAP sample repositories, with the performance rules `HANA-PERF-101` – `108` that read them.

### 6.6 Columns, filters and parameters

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Attributes and Measures"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Supported Operators for Filters", "Empty Union Behavior"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Counter Properties", "Calculated Column Properties", "Restricted Column Properties"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Supported Variable Types", "Create Input Parameters", "Input Parameters", "Input Parameter Properties"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Node Style", "Supported Drilldown Types for Attributes", "Default Client Values"

<!-- wording: facts -->
| Item | Values |
| :--- | :--- |
| Attribute kinds | simple, calculated, local |
| Measure kinds | simple, calculated, restricted, counter |
| Counter exception aggregation | `COUNT_DISTINCT` only |
| Filter operators | Equal, Not Equal, Between, List of Values, Not in list, Is NULL, Is not NULL, Less than, Less than or Equal to, Greater than, Greater than or Equal to, Contains Pattern (`?` one character, `*` any number) |
| Variable types | Single Value, Interval, Range |
| Input parameter types | Column, Derived from table, Direct, Static List, Derived from Procedure/Scalar functions |
| Input parameter properties | Default Value (Constant or Expression), Parameter Type, Multiple Entries, Is Mandatory |
| Empty Union Behavior | No Row, Row with Constant |
| Drilldown types | blank, Drill Down, Drill Down with flat hierarchy (MDX) |
| Level hierarchy node style | Level Name, Name Only, Name Path |

Constraints:

- Expressions write an input parameter as `$$<name>$$`; the query passes the value in the `PLACEHOLDER` clause (§7.3). What a query without a value gets: §7.2.
- Input parameters of type _Derived from table_ and _Derived from Procedure/Scalar functions_ can be neither mandatory nor multi-valued.
- _Drill Down with flat hierarchy (MDX)_ exists only for attributes of Dimension calculation views and of attribute views.

### 6.7 Differences from the XS Advanced variant

| Topic | `.calculationview` `[XSC]` | `.hdbcalculationview` `[XSA]` `[HDI]` | Checked by |
| :--- | :--- | :--- | :--- |
| Join inputs | exactly 2 | 2 or more | `HANA-LINT-103` |
| Star join data category | Cube | Cube or SQL Access Only | `HANA-LINT-104` |
| Blank data category | blank | SQL Access Only (not in SAP HANA Cloud) | — |
| Script-based views | supported (Cube or blank) | not supported | `HANA-LINT-104`, `HANA-LINT-107` |
| Further node types (§6.2) | not offered | offered | — |
| Default Schema, `schemaName` | allowed | removed by migration | `HANA-LINT-107` |
| Default of Apply Privileges | Classical Analytic Privileges (XML-based) | SQL Analytic Privileges | `HANA-LINT-106` |
| Data source reference | repository path `/<package>/calculationviews/<view>`, `columnObject schemaName` | `pkg::OBJECT` | `HANA-LINT-107` |

---

## 7. Variables and Input Parameters `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Analytics Catalog (BIMC Views) Reference, "Main Variable and Parameter Types", "SAP HANA SQL Syntax for Passing Parameters and Variables", "Default Values", "Expressions as Special Default Values"
> Source: SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, "Create Input Parameters", "Input Parameters"
> Source: SAP HANA Cloud, SAP HANA Database Modeling Guide for SAP Business Application Studio, "Input Parameter Syntax", "Working with Input Parameters, Variables, and Session Variables", "Reference Session Variables"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Column View Parameter Binding"
> Source: SAP-samples/hana-cloud-learning @ 5777313d3045 (GitHub): the `<localVariables>` of its `.hdbcalculationview` files
> Source: SAP-samples/hana-shine-xsa @ 0cfd539e629e (GitHub): the `<localVariables>` of its `.hdbcalculationview` files
> Source: SAP-archive/cloud-hana-shine-sp8 @ 1faebe9000f8 (GitHub): the `<localVariables>` of its `.calculationview` files

### 7.1 Kinds

Every kind is a `<variable>` of `<localVariables>`, a child of the root:

| Kind | Mark | Known to the engine | How a query gives the value |
| :--- | :--- | :---: | :--- |
| Input parameter | `parameter="true"` | yes | the `PLACEHOLDER` clause (§7.3) |
| Variable | neither attribute | no | a condition in `WHERE` on the column that the variable filters; the reporting tool writes it |
| Session variable `[CLOUD]` | `type="session"` | yes | not in the query: the view reads it from the session. Expressions write it as `??<name>??` |

A `PLACEHOLDER` with a name that the view does not declare is ignored without an error. The guides say so for SAP HANA Cloud, and 2.0 SPS 08 does the same, for both forms of §7.3 and for a view without parameters. So a value that is passed to a variable, or to a misspelled parameter, has no effect. The name counts with its letter case: a value for `ip_year` does not reach `IP_YEAR`.

### 7.2 XML of an input parameter

The guides name the modeler options and do not print their XML. The sample repositories do:

<!-- wording: facts -->
| Modeler option | Element | Attribute or text | Values seen |
| :--- | :--- | :--- | :--- |
| Name | `variable` | `id` | `IP_YEAR_1`, `StartYear`: case-sensitive, without `$$` |
| Data type | `variable/variableProperties` | `datatype` | `NVARCHAR`, `VARCHAR`, `INTEGER`, `DATE`, `TIMESTAMP`; absent on a derived parameter |
| Length, scale | `variable/variableProperties` | `length`, `scale` | a number; also `length="0"`, `scale="0"` on a `VARCHAR`, `scale="NaN"` and `scale="null"`, which state nothing |
| Is Mandatory | `variable/variableProperties` | `mandatory` | `true`, `false`; absent means `false` |
| Default value, constant | `variable/variableProperties` | `defaultValue` | the value; `""` is no default |
| | `variable/variableProperties/defaultRange` | `lowValue` | the value `[XSA]`; an element without the attribute is no default |
| Default value, expression | `variable/variableProperties/defaultExpression` | text | `current_date`, `year(now())` |
| Language of the expression | `variable/variableProperties` | `defaultExpressionLanguage` | `SQL`. Also present beside a constant `defaultValue`, where it means nothing |
| Multiple Entries | `variable/variableProperties/selection` | `multiLine` | `true`, `false` |
| Derived from a table `[XSC]` | `variable/variableProperties/derivationRule/resultColumn` | `schemaName`, `columnObjectName`, `columnName` | the table and its column |
| Derived from a table, procedure or function `[XSA]` `[HDI]` `[CLOUD]` | `variable/variableProperties/derivationRule/resourceUri` | text | the name of the object |

- **Precedence:** a constant default wins over an expression when a file has both.
- **No value in the query:** the default counts. Without a default, a mandatory parameter is an error, and any other is the empty string. The Modeling Guide for SAP Web IDE says that a parameter without a default always fails; the BIMC Views Reference and the SAP HANA Cloud guide make it depend on _Is Mandatory_. 2.0 SPS 08 does the latter: a mandatory parameter without a value is error 2048, any other the empty string. The empty string can still break an expression that needs a number (`"ID" = $$IP_ID$$`), which is 2048, too.
- **Derived parameter:** the view takes the value from the table, procedure or function. A query needs to pass none.

### 7.3 Passing a value in SQL

```ebnf
<view_reference> ::= <view_name> '(' <argument> { ',' <argument> } ')'
<argument>       ::= PLACEHOLDER '.' '"$$' <name> '$$"' '=>' <expression>
                   | '''PLACEHOLDER''' '=' '(' '''$$' <name> '$$''' ',' <string_literal> ')'
```

- The first form is the one of the SQLScript Reference. Its value is an expression, so a procedure can pass `:variable`. The second is the older form, whose value is a string.
- `PLACEHOLDER` is written in any letter case. The name is case-sensitive.
- A parameter with _Multiple Entries_ takes all values in one string: `'1, 2'` for numbers, `'''A'', ''B'''` for strings, a single string value included (`'''A'''`).
- The value of one parameter is given once in a view reference. 2.0 SPS 08 rejects a second one in the first form (293), and takes the first of two in the older form.
- **One form per list:** 2.0 SPS 08 rejects a list that mixes the two (257).
- The same argument list also takes `HINT.<name> => <expression>` and `<name> => <expression>` (the parameters of a hierarchy view).

The workspace index reads §7.2, and completion, hover and Go to Definition use it in §7.3 (`diagnostics/workspace-index.md` §2.11, §6.13).

---

## 8. Node and Edge Model `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> **Code:** `src/analyzer/calculationview-model.ts`, pure: it imports the XML parser and types of the index, no `vscode`.

`readCalculationView(text)` reads the XML of §2 for every feature that needs the data sources or the nodes. No other module looks for data sources, nodes or inputs on its own. The model adds no fact about the format: the elements are those of §2, §3 and §7.2.

| Reader | Takes from the model |
| :--- | :--- |
| `HANA-LINT-101` – `107` (§5) | the XML errors, the root, data sources, nodes, inputs, the semantics node |
| `HANA-LINT-108` (§5.1) | the XML errors, the data sources with their object names |
| `HANA-PERF-101` – `108` (`diagnostics/performance-rules.md` §6) | the root, nodes and inputs |
| the workspace index (`diagnostics/workspace-index.md` §2.11) | the root, the names of the data sources, the nodes (§8.4), the shared dimensions (§12) |
| Find All References and Rename Symbol (`diagnostics/sql-intellisense.md` §8.10), and Go to Definition, hover and completion in the file (`diagnostics/workspace-index.md` §6.12) | the object names, the SQL of the file (§8.6) |
| the column model (§9) | the data sources, nodes, inputs, the semantics node and the output node |
| the graph (`diagnostics/calculation-view-graph.md`) | the XML errors, the root, data sources, nodes, inputs, the semantics node with its shared dimensions (§12), and the saved places (§10) |

### 8.1 Parts

Every part keeps its XML element, whose offsets are its source range.

| Part | Read from | Fields |
| :--- | :--- | :--- |
| `root` | the first top-level `<Calculation:scenario>`, or `<scenario>` | the element. Absent without one: there are no data sources, nodes and semantics node then |
| `errors`, `roots` | the XML parser | the well-formedness errors and all top-level elements |
| `dataSources` | `<DataSource>`, `<Calculation:DataSource>` | `id`; `objects`, the object names in it, in file order; `place`, when the modeler saved one (§10) |
| `nodes` | `<calculationView>` | `id`; `type`, the `xsi:type` as written; `inputs`, in file order; `place` (§10) |
| input: an edge | `<input>`, a child of the node | `targetId`: `node` without surrounding spaces and without its `#`, `''` when it is missing or empty; `targets` |
| `semantics` | the first `<logicalModel>` | `id`; `sharedDimensions`, one per `<logicalJoin>` of its `<sharedDimensions>`, in file order (§12.2); `place` (§10) |
| `output` | the first node whose `id` is that of `semantics` | the node. Absent when there is none, or when `semantics` has no `id` |
| `objectNames` | every `<columnObject>` with a `columnObjectName`, every `<resourceUri>` with a text and every `<logicalJoin>` with an `associatedObjectUri` (§12), in the whole file | §8.3 |

An `id` that is missing is `''`. It never matches an input or the semantics node.

### 8.2 Nodes and edges

`targets` of an input are the data sources and nodes with its `targetId`: data sources first, each in file order.

| `targets` | Meaning |
| :--- | :--- |
| empty | the input names nothing that the file has. The edge stays, with its `targetId` |
| one | the usual case |
| several | the `id` is used more than once (`HANA-LINT-105`). The model does not choose |

- **Cycles:** the model holds the edges as written, also one from a node to itself. A reader that follows edges has to stop at a node it has seen.
- **Node types:** every `<calculationView>` is a node, also one with a type that §3 does not list or with no type (`''`). The model does not count inputs; `HANA-LINT-103` does.

| Node type (§3) | Edges |
| :--- | :--- |
| `Calculation:ProjectionView`, `Calculation:AggregationView`, `Calculation:RankView`, `Calculation:AnonymizeView` | one |
| `Calculation:JoinView`, `Calculation:NonEquiJoinView`, `Calculation:UnionView` | one per input, two or more |
| `Calculation:IntersectView`, `Calculation:MinusView` | two |
| `Calculation:StarJoinView` | one for the fact input and one per dimension that is an input. The shared dimensions of `<logicalModel>` are no edges: `semantics` has them |
| `Calculation:HierarchyView` | one or more |
| `Calculation:TableFunctionView` | none or more |
| `Calculation:GraphView` | none or one |
| `Calculation:ScriptView` `[XSC]` | none: what the script reads is in its text |

### 8.3 Object names

| Field | `<columnObject>` | `<resourceUri>` | `<logicalJoin>` |
| :--- | :--- | :--- | :--- |
| `name` | `columnObjectName`, entities decoded | the text up to the first child, trimmed, entities decoded | `associatedObjectUri`, trimmed, entities decoded |
| `target` | `schemaName`, when it has a value, and `columnObjectName` | `/<package>/calculationviews/<view>` (also `attributeviews`, `analyticviews`): `<package>/<view>` in `_SYS_BIC` `[XSC]`, or `<view>` alone when it has a `::`, as in the `/undefined/calculationviews/<package>::<name>` that a modeler wrote; another text without a leading `/`: the name. Absent for any other path | as for `<resourceUri>` |
| `start`, `end` | the value without its quotes | the trimmed text | the value without its quotes and the spaces around the name |

`objectNames` also holds the names outside the data sources: the `<resourceUri>` of a parameter that is derived from an object (§7.2), the dimension views of a star join, and the `resourceUri` of a `<targetVariable>`, read like the `associatedObjectUri` of a `<logicalJoin>`. The last two are never among the `objects` of a data source. A `<targetVariable>` stands in a `<mapping>` that passes a parameter on: its `name` is the parameter of the view that `resourceUri` names. Find All References reads them too. The table of a `<resultColumn>` is not in it.

### 8.4 Damaged XML

The parser goes on after an error (`grammars/hana-xml.md` §5). An element that is not closed holds the elements after it, so data sources, nodes and the semantics node are found at any depth below the root. An object name belongs to the innermost data source around it. An element whose tag name is damaged (`<DataSorce>`) is none of the parts, for no reader.

The workspace index takes only what is in its place: data sources in `<dataSources>`, nodes in `<calculationViews>`, and the `<logicalModel>` right below the root, which need not be the first one. The output node is the node in its place that has the `id` of this `<logicalModel>`. Other files are checked against the index, so it leaves out what it can't be sure of.

### 8.5 Not covered

Columns and their mappings (§9), and the shapes of the modeler that are no places in the graph (§10).

### 8.6 SQL in the file

> Source: SAP HANA Cloud, SAP HANA Database Modeling Guide for SAP Business Application Studio, "Create Snapshots"
> Source: SAP-samples/hana-cloud-learning @ 5777313d3045 (GitHub): the `<query>` elements of its `.hdbcalculationview` files
> Source: SAP-archive/cloud-hana-shine-sp8 @ 1faebe9000f8 (GitHub): the `<definition>` of its script-based views

`sqlTexts` has the range of each SQL text of the file, entities as written:

| Place | Text |
| :--- | :--- |
| `<queryString>` of a `<query>` | the query of a snapshot `[XSA]` `[HDI]` `[CLOUD]`: a `SELECT` that reads the view itself by its name |
| the attribute `queryString` of a `<query>` | the same, as other versions of the modeler write it |
| `<definition>` of a `<calculationView>` | the script of a script-based view `[XSC]` |

XML entities and character references (`&quot;`, `&#10;`) are decoded before the text is read as SQL.

**Tests:** `test/calculationview-model.test.ts`: every node type of §3, one without a type and one that is not listed; several inputs, a missing input, an input without `node`, a cycle, two nodes with one `id`, a data source and a node with one `id`; the output node; a script-based view; each form of an object name with its range; each place of SQL; XML cut at every offset, an element left open, and text that is no calculation view.

---

## 9. Column Model `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database Modeling Guide for SAP Business Application Studio, "Trace Objects with Data Lineage", "Define Output Columns", "Create Unions", "Create Calculated Columns", "Create Restricted Columns", "Create Counters", "Create Window Function Nodes", "Create Rank Nodes", "User-Defined Functions"
> Source: SAP-samples/hana-cloud-learning @ 5777313d3045 (GitHub): the columns, mappings and expressions of its `.hdbcalculationview` files
> Source: SAP-samples/hana-shine-xsa @ 0cfd539e629e (GitHub): the columns, mappings and expressions of its `.hdbcalculationview` files
> Source: SAP-archive/cloud-hana-shine-sp8 @ 1faebe9000f8 (GitHub): the columns, mappings and expressions of its `.calculationview` files
>
> **Code:** `src/analyzer/calculationview-columns.ts`, pure, built on the model of §8.

`readCalculationViewColumns(text, view)` gives the columns of every node and of the semantics node, each with what it reads one step below. `originsOf(column)` follows these reads down to the data sources. The workspace index takes the types of the columns from it (`diagnostics/workspace-index.md` §2.11), `HANA-LINT-108` the columns that the view reads from its data sources (§5.1), and the graph its details and lineage (`diagnostics/calculation-view-graph.md` §9, §10).

### 9.1 Columns

| Column | Element | Name | Kind |
| :--- | :--- | :--- | :--- |
| Column of a node | `viewAttributes/viewAttribute` | `id` | `mapped` |
| Calculated column of a node | `calculatedViewAttributes/calculatedViewAttribute` | `id` | `calculated` |
| Restricted column of a node | `restrictedViewAttributes/restrictedViewAttribute` | `id` | `restricted` |
| Rank column | `rankingFilter/rankViewAttributeName` | text | `calculated` |
| Result of a window function | `functions/function/resultColumn`, or `windowFunctionResultColumn` beside a single `function` | text | `calculated` |
| Attribute or measure of the view | child of `attributes`, `baseMeasures` or `measures` in `<logicalModel>` | `id` | `mapped` |
| Calculated attribute, calculated measure, counter | child of `calculatedAttributes` or `calculatedMeasures` in `<logicalModel>` | `id` | `calculated` |
| Restricted measure | child of `restrictedMeasures` in `<logicalModel>` | `id` | `restricted` |

- Only elements in their place count: an element left open (§8.4) hides those that it holds.
- An element without a name is no column. `hidden="true"` changes nothing here: other columns can read a hidden one.
- `aggregation` is the `aggregationType` as written, on a measure and on a `viewAttribute`. Absent without one.

### 9.2 What a column reads

| Kind | Reads |
| :--- | :--- |
| `mapped`, in a node | per input, each `<mapping>` whose `target` is the column: the column `source` of the input (§9.3) |
| `mapped`, in the semantics node | `keyMapping` or `measureMapping`: the column `columnName` of the node or data source with the `id` in `columnObjectName`. It is a data source in a view without nodes |
| `calculated` | the columns that its expression names (§9.4) |
| rank column, window function | the arguments of the function (§9.4), then the columns of `partitionViewAttributeName` or `partitionAttribute`, and of `order` (`byViewAttributeName`) or `orderAttribute` |
| counter | the columns of `exceptionAggregation/attribute` (`attributeName`), beside its expression, which is `1` |
| `restricted` | the column in `baseViewAttribute` or `baseMeasure`. The columns of the restriction are not read: SAP's lineage view shows the base measure only |

A `calculated` or `restricted` column reads columns of its own node, also calculated ones. In the semantics node, a name is one of its own columns first, then a column of the output node.

A read is one of:

| Read | Meaning |
| :--- | :--- |
| `column` | a column of the model |
| `source` | a column of a data source, by name. Whether the object has it is a question for the workspace index (§5.1) |
| `constant` | the value of a constant mapping, `null` for a null value |
| `unknown` | the path ends here, with a `reason` (§9.5), and the `name` of the column that was looked for, if there is one |

Every read has the element that states it: the mapping, the expression, or the column itself when nothing is written.

### 9.3 Mappings by node type

| Node type (§3) | A column reads |
| :--- | :--- |
| `Calculation:ProjectionView`, `Calculation:AggregationView`, `Calculation:RankView` | one column. **Without a mapping, the column with the same name in the input:** the modelers write a mapping only for some columns, often for none |
| `Calculation:JoinView`, `Calculation:NonEquiJoinView`, `Calculation:StarJoinView` | the column of each input that maps it. A join column (`joinAttribute`) is mapped by several inputs |
| `Calculation:UnionView`, `Calculation:IntersectView`, `Calculation:MinusView` | one read per input. An input that does not map the column gives `unknown` |
| `Calculation:ScriptView`, `Calculation:SqlScriptView`, `Calculation:TableFunctionView` | `unknown`: the code of the script or function makes the columns. A table function node does not list them, and its mappings fill the table parameter of the function |
| any other type, or none | the column of each input that maps it |

- The rule for the same name needs exactly one input. No other node type of the samples leaves a mapping out, so without one the column is `unknown`.
- `Calculation:ConstantAttributeMapping` is a constant: `value`, or null with `null="true"` or without a `value`.
- The columns that the shared dimensions of a star join add to the view (§12) are not in the model: the file does not list them.

### 9.4 Expressions

An expression is the text of `formula` (of the column or its `keyCalculation`), `functionArgument` or `argument`, with entities decoded. It is split into SQL tokens, not parsed. **A column is a name in double quotes**, except:

- a name before `(`: a user-defined function, `"app::toCountry"("ID")`;
- a name before or after a `.`: part of a qualified name, or a result column of such a function.

Text in single quotes, comments, and `$$<parameter>$$` hold no columns. The rule is the same for both expression languages (`SQL`, `COLUMN_ENGINE`). The expressions of the samples write every column in double quotes, and every other word is a keyword or a function. So a column without quotes is not found: in `EXTRACT(YEAR FROM "D")` it could not be told from a keyword.

An expression without a column (`'A' || 'B'`) reads nothing.

### 9.5 Where a path ends

| `reason` | When |
| :--- | :--- |
| `unmapped` | no mapping, a mapping without `source`, no base column, or no expression |
| `missing-input` | the input or `columnObjectName` names nothing that the file has |
| `missing-column` | the node has no column with this name |
| `ambiguous` | an `id` or a column name that is used more than once. The model does not choose |
| `code` | a script or table function node (§9.3) |
| `cycle` | only in `originsOf`: the path comes back to a column that it went through |

`originsOf(column)` gives each data source column, constant and unknown end once, in the order of the file. `calculated` is `true` when a `calculated` column is on the path, the column itself included. An origin that is reached both ways is in the list twice, once with each value. A cycle ends only its own path: the other origins stay.

### 9.6 Not covered

The columns of shared dimensions (§9.3), the extra currency column of a currency conversion, and columns inside the data sources. The columns that filters, restrictions, join conditions and masking expressions name are no reads of a column; their places are in §13, and the graph lists them as other uses (`diagnostics/calculation-view-graph.md` §10.3).

**Tests:** `test/calculationview-columns.test.ts`: each node type of §3; rename chains; the same name without a mapping, and where that rule does not apply; joins of two and more inputs; unions with constants and with an input that maps nothing; calculated, restricted, rank and window function columns; measures and counters; expressions with strings, comments, functions and parameters; every reason of §9.5; paths that meet again; XML cut at every offset.

---

## 10. Saved Places of the Modeler `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: `SAP-archive/cloud-hana-shine-opensap` @ `4511e66d1e1dcceae7cfdd01ca057ca1f00bdf58`: `shineopensap/models/` (`[XSC]`)
> Source: `SAP-archive/cloud-hana-shine-sp8` @ `1faebe9000f8dd532ceab0f619eedf56a484a2c2`: `shinesp8/models/` (`[XSC]`)
> Source: `SAP-archive/xsk` @ `d74d0127dafb038bbeebe20e870b2e6a0c2e919c`: its `.calculationview` and `.hdbcalculationview` files (`[XSC]`, `[HDI]`)
> Source: `SAP-samples/hana-shine-xsa` @ `0cfd539e629edee37942ee3acc54de25f811c9d3`: `core-db/src/models/` (`[XSA]` `[HDI]`)
> Source: `SAP-samples/hana-cloud-learning` @ `5777313d3045448569c9faaa695b3d67cdbe4655`: its `.hdbcalculationview` files (`[HDI]` `[CLOUD]`)

A graphical modeler keeps where it drew the parts of a view in the file. The SAP HANA guides do not describe the block: a search for `upperLeftCorner`, `modelObjectNameSpace` and `rectangleSize` finds no topic. The rules below are those that the cited files follow, the same in each variant.

```xml
<Calculation:scenario ...>
  ...
  <logicalModel id="..."> ... </logicalModel>
  <layout>
    <shapes>
      <shape expanded="true" modelObjectName="Output" modelObjectNameSpace="MeasureGroup">
        <upperLeftCorner x="40" y="85"/>
        <rectangleSize height="0" width="0"/>
      </shape>
      <shape expanded="true" modelObjectName="Join_1" modelObjectNameSpace="CalculationView">
        <upperLeftCorner x="40" y="200"/>
        <rectangleSize height="-1" width="-1"/>
      </shape>
    </shapes>
  </layout>
</Calculation:scenario>
```

| Element or attribute | Meaning |
| :--- | :--- |
| `<layout>` | child of the root after `<logicalModel>`, without attributes, at most once. Optional: some files have none |
| `<shapes>`, `<shape>` | one `<shape>` per drawn box |
| `modelObjectNameSpace`, `modelObjectName` | which box it is (below) |
| `modelObjectType`, `expanded` | optional; how the modeler shows the box |
| `<upperLeftCorner x y>` | the top left corner in pixels; `x` grows to the right, `y` down. Values can be negative or have decimals |
| `<rectangleSize height width>` | the size of the box; both optional, and `-1` or `0` when the modeler sizes the box itself |

| `modelObjectNameSpace` | `modelObjectName` | Box |
| :--- | :--- | :--- |
| `CalculationView` | the `id` of a view node | the node in the graph |
| `MeasureGroup` | `Output` | the semantics node in the graph |
| `DataSource` | the `id` of a data source | the data source in the graph. Rare: most files have no place for a data source, as the modelers list it inside the node that reads it |
| the `id` of a view node | an input of that node | a table in the join editor of that node: no place in the graph |
| `StarJoinViewNodeSharedCV`, `StarJoinViewNodeInput` | a shared dimension, an input | a table in the editor of a star join: no place in the graph |

- **Direction:** an input is nearly always below its reader, and the output is always above the output node.
- **Views without a graph:** a view that has a script, or whose semantics node reads its data source directly, has a place for the output alone.

The model (§8) reads the first three rows into `place` of a data source, a node and the semantics node. The first shape of a box counts; one without two finite numbers gives no place. It keeps no size.

**Tests:** `test/calculationview-model.test.ts`: places of nodes, the semantics node and a data source; shapes of a join editor with the names of nodes; a repeated shape, and one with a missing or invalid number; a file without the block.

---

## 11. Settings of Nodes, Filters and Variables `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database Modeling Guide for SAP Business Application Studio, "Create Rank Nodes", "Create Window Function Nodes", "Create Counters", "Create Restricted Columns"
> Source: SAP-samples/hana-cloud-learning @ 5777313d3045 (GitHub): the join, rank, window function and filter elements of its `.hdbcalculationview` files
> Source: SAP-samples/hana-shine-xsa @ 0cfd539e629e (GitHub): the counters and variables of its `.hdbcalculationview` files
> Source: SAP-archive/cloud-hana-shine-sp8 @ 1faebe9000f8 (GitHub): the filter of a column in its `.calculationview` files
> Source: SAP-archive/xsk @ d74d0127dafb (GitHub): the text joins of its `.hdbcalculationview` and `.calculationview` files
>
> **Code:** `src/analyzer/calculationview-settings.ts`, pure, built on the models of §8 and §9.

What a node, a column or the view states beside columns and inputs. The reader is for display: it gives each setting as the file writes it, with its range, and decides nothing. The performance rules keep their own reading (`diagnostics/performance-rules.md` §6.1, which has the attributes of a join).

### 11.1 Node

`settingsOf(text, element)` reads a `<calculationView>`, or `<logicalModel>` for its filter.

<!-- wording: facts -->
| Setting | Read from | Values seen |
| :--- | :--- | :--- |
| `joinType` | attribute of the node | `inner`, `leftOuter`, `rightOuter`, `referential`, `semi`, `textTable` (text join); `fullOuter` in `logicalJoin/properties` |
| `cardinality` | attribute | `C1_1`, `C1_N`, `CN_1`, `CN_N` |
| `languageColumn` | attribute, of a text join | `LANGUAGE` |
| `optimizeJoinColumns`, `dynamic` | attributes | `true`, `false` |
| `joinAttributes` | `joinAttribute/@name`, in file order | columns of the node |
| `joinExpression` | text of `joinExpression`, in `Calculation:NonEquiJoinView` | `"P"."LOW" <= "Q"."VALUE"`: the inputs qualify the columns |
| `filters` | text of `filter`; `viewAttributes/viewAttribute/filter` | an expression over the columns of the node; for one column, a value (below) |
| `partitionBy` | `rankingFilter/partitionViewAttributeName/@id`, `partitionAttributes/partitionAttribute` | columns of the node |
| `orderBy` | `rankingFilter/order/@byViewAttributeName`, `orderAttributes/orderAttribute`, each with `direction` | `ASC`, `DESC` |
| `threshold` | `rankingFilter/rankThreshold`: `value`, or `allValues="true"` | a number |

- **Filter of a column:** a `filter` with `xsi:type="AccessControl:SingleValueFilter"`, `including="true"` and a `value`, which can be a parameter: `$$IP_YEAR$$`. `including="false"` excludes the value. No other type is in the samples, so one is given as its type and attributes.
- **Empty text:** an element without a text, and an attribute without a value, state nothing.

### 11.2 Expression of a column

`expressionOf(text, column)` gives the text behind a `calculated` or `restricted` column of §9:

| Column | Text |
| :--- | :--- |
| Calculated column, calculated measure | `formula` |
| Counter: `calculatedMeasureType="counter"` | none: its `formula` is `1`. `countedBy` gives the columns of `exceptionAggregation/attribute` |
| Window function | the function with its arguments: `LAG("AMOUNT", 1)` |
| Rank column | none |
| Restricted column or measure | `restrictionExpression`; without one, each `restriction/filter` as a column filter (§11.1) with its `attributeName`, joined by `logicalOperator` |

### 11.3 Variables

`variablesOf(text, root)` gives every `<variable>` of `<localVariables>` with its kind (§7.1) and what §7.2 states about it. A variable that is no parameter also has the attributes that it filters: those of `<logicalModel>` with its `id` in `attribute/localVariable`, which is written with or without a leading `#`.

**Tests:** `test/calculationview-settings.test.ts`: each setting and its range; a text join; both kinds of filter, and an unknown type; both forms of window functions; counters; restrictions by expression and by filter; the three kinds of variables; empty and missing values; XML cut at every offset.

---

## 12. Shared Dimensions of a Star Join `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database Modeling Guide for SAP Business Application Studio, "Create Calculation Views with Star Joins", "Define Output Columns", "Assign Labels to Local and Shared Columns"
> Source: SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, "Query Shared Hierarchies"
> Source: SAP-samples/hana-cloud-learning @ 5777313d3045 (GitHub): the 2 star joins of its `.hdbcalculationview` files
> Source: SAP-samples/hana-shine-xsa @ 0cfd539e629e (GitHub): the 6 star joins of its `.hdbcalculationview` files
> Source: SAP-archive/xsk @ d74d0127dafb (GitHub): both versions of `testCalculationView.calculationview`, one with repository paths `[XSC]`

### 12.1 XML

The guides describe a star join node and do not print its XML. In the cited files it is no element of its own: the output node is a projection or a join that gives the fact data, and `<logicalModel>` joins the dimension views to it. None of the 232 calculation view files of the rows X19, X20 and X56 – X58 in `EXTERNAL_SOURCES.md` has a `Calculation:StarJoinView` (§3).

```xml
<logicalModel id="Fact_1">
  <attributes>
    <attribute id="ORDER_ID"><keyMapping columnObjectName="Fact_1" columnName="ORDER_ID"/></attribute>
    <attribute id="DEPOT_ID$local"><keyMapping columnObjectName="Fact_1" columnName="DEPOT_ID"/></attribute>
  </attributes>
  ...
  <sharedDimensions>
    <logicalJoin associatedObjectUri="fleet::CV_DEPOT">
      <attributes>
        <attributeRef>DEPOT_ID$local</attributeRef>
      </attributes>
      <associatedAttributeNames>
        <attributeName>DEPOT_ID</attributeName>
      </associatedAttributeNames>
      <properties cardinality="CN_1" joinType="leftOuter" joinOperator="Equal"/>
      <associatedAttributeFeatures>
        <attributeReference alias="DEPOT_CITY" attributeName="CITY"/>
      </associatedAttributeFeatures>
    </logicalJoin>
  </sharedDimensions>
</logicalModel>
```

<!-- wording: facts -->
| Element or attribute | Meaning | Values seen |
| :--- | :--- | :--- |
| `sharedDimensions` | child of `<logicalModel>`; empty in a view without a star join | |
| `logicalJoin` | one per dimension | 1 to 4 |
| `logicalJoin/@associatedObjectUri` | the dimension view, or a synonym of it | `<namespace>::<view>`, `<name>`; `/<package>/calculationviews/<view>` `[XSC]` |
| `logicalJoin/attributes/attributeRef` | text: the join column of the fact data, an `attribute` of `<logicalModel>` | `<column>$local`, also with a leading `#` |
| `logicalJoin/associatedAttributeNames/attributeName` | text: the join column of the dimension | one per join |
| `logicalJoin/properties` | `joinType`, `cardinality`, `joinOperator` (`diagnostics/performance-rules.md` §6.1) | `leftOuter`, `referential`, `fullOuter`; `CN_1`, `CN_N` or none; `Equal` |
| `logicalJoin/associatedAttributeFeatures/attributeReference` | renames a column of the dimension: `attributeName` in the dimension, `alias` in the star join | all columns of a dimension, one, or none |

- **Which columns:** the output of the star join has every attribute of each dimension view. The file lists only those with an alias. Every other one keeps its name.
- **Unique names:** the modeler asks for an alias when a column of a dimension has the name of another output column. In the cited files whose dimensions are beside them, no name is left twice. Three views of hana-shine-xsa read 24 columns of dimensions from a star join, each by the name that this rule gives.
- **Join columns:** `<column>$local` is the name that the modelers give the join column of the fact data, which has no position (`order`) among the output columns. The output has the join column of the dimension: the views over the cited star joins read `PRODUCTID`, none reads `PRODUCTID$local`. In an outer join its values come from the fact data.
- **Several join columns** of one dimension: the cited files have none. The two lists are read as pairs, in their order.
- **The name of an object:** none of the 22 dimensions of the cited files is a data source of its star join too. `associatedObjectUri` alone says that the view reads them, so it is an object name (§8.3) and gives a relation (`diagnostics/workspace-index.md` §2.11).
- **`hidden="true"`** on an `attributeReference` is in none of the cited files. The build plug-in of 2.0 SPS 08 accepts it, and the column stays readable by its name. It is read as a column that may not be in the output (`diagnostics/workspace-index.md` §2.11).

### 12.2 Model

`semantics.sharedDimensions` of §8.1 has one entry per `<logicalJoin>`:

| Field | From |
| :--- | :--- |
| `element` | the `<logicalJoin>` |
| `uri`, `target` | `associatedObjectUri`, `''` without one; the object that it names, as for a `<resourceUri>` (§8.3). No `target` for a path that names no view |
| `joins` | the pairs of join columns: `column` in the fact data, without the `#` and `$local`, and `dimensionColumn`; `''` for the end that one of the lists lacks; `element`, the `<attributeRef>`, else the `<attributeName>` |
| `columns` | each `attributeReference` with an `attributeName`: `name`, `alias` when it has one, `hidden` |

**Tests:** `test/calculationview-model.test.ts`: each field, a repository path, a dimension without a name, two dimensions over one view, join columns in pairs and with an end missing, an empty and a misplaced `<sharedDimensions>`; the dimension views as object names, with their ranges.

---

## 13. Names of Columns `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database Modeling Guide for SAP Business Application Studio, "Rename Columns and Input Parameters in Calculation Views", "Where-Used Functionality", "Text Joins"
> Source: SAP-samples/hana-cloud-learning @ 5777313d3045 (GitHub): the places of column names in its `.hdbcalculationview` files
> Source: SAP-samples/hana-shine-xsa @ 0cfd539e629e (GitHub): the places of column names in its `.hdbcalculationview` files
> Source: SAP-archive/cloud-hana-shine-sp8 @ 1faebe9000f8 (GitHub): the places of column names in its `.calculationview` files

> **Code:** `src/sql/calculationview-names.ts`, pure, on the models of §8 and §9.

Every place of a view that writes the name of a column, and whose column it is. Find All References and Rename read them (`diagnostics/sql-intellisense.md` §8.10, columns), and so do Go to Definition and hover (`diagnostics/workspace-index.md` §6.12), and the graph for the uses of a column (`diagnostics/calculation-view-graph.md` §10.3).

### 13.1 Whose column a name is

| Owner | The name is a column of |
| :--- | :--- |
| data source | the object of the data source (§8.3) |
| node | one node of the view |
| view | the view: an output column |
| object | the table, view or procedure that is named beside the column |

- **A name in a node** is a column of the node when it has one of the name, or a mapping with that `target`. Otherwise, with one input, it is a column of the input.
- **A name in the semantics node** is an output column first, also one that an `attributeReference` names, then a column of the output node (§9.2), or of the data source in a view without nodes. Any other name is an output column that a dimension of a star join gives (§12), and so is `<column>` beside a copy `<column>$local`.
- **An `id` that several parts have** gives several owners: which one is meant is not known (`ambiguous`, §9.5).

### 13.2 Places

`#`: the name may start with a `#`, which is not part of it. An expression names its columns as in §9.4.

<!-- wording: facts -->
| Element | Name | Owner |
| :--- | :--- | :--- |
| `DataSource` | `clientColumn` | data source |
| `input/mapping` | `source` | the input: a data source or a node |
| `input/mapping` | `target` | node |
| `viewAttribute`, `calculatedViewAttribute`, `restrictedViewAttribute` | `id`, the definition | node |
| `viewAttribute` without a mapping, in a node where it reads the same name (§9.3) | `id`, a second time | the input |
| `rankViewAttributeName`, `resultColumn` and `windowFunctionResultColumn` of a node | text, the definition | node |
| `restrictedViewAttribute` | `baseViewAttribute` | node |
| `joinAttribute` | `name` | node |
| `joinExpression` | `"<id>"."<column>"` | the input with that `id`. The node need not map the column |
| `calculationView` of a text join | `languageColumn` | the second input: the text table is the right one |
| `partitionViewAttributeName`, `order` | `id`, `byViewAttributeName` | node |
| `partitionAttribute`, `orderAttribute` | text | node |
| `semanticAttributeMapping` | `attribute1`, `attribute2` | node |
| `columnBasedPruningAttribute` | `id` | node |
| `qidColumn`, `qidColumnHierarchy`; `seqColumn`, `noisedColumn` | `id`; text | node |
| `formula`, `filter`, `restrictionExpression`, `argument`, `functionArgument` in a node | expression | node |
| `restriction/filter`, `restriction/attributeName` | `attributeName`; text | node or view |
| the children of the output groups of `<logicalModel>` (§9.1) | `id`, the definition | view |
| `keyMapping`, `measureMapping` | `columnName` | the part with the `id` in `columnObjectName` |
| `attribute`, `calculatedAttribute` | `descriptionColumnName` | view |
| `measure` of `restrictedMeasures` | `baseMeasure` | view |
| `attribute` of a counter or a currency conversion, `unitCurrencyAttribute` | `attributeName` | view |
| `formula`, `filter`, `restrictionExpression`, `maskingExpression` in `<logicalModel>` | expression | view |
| `sortAttribute` | `id` | view |
| `localDimension/attributeRef` | text, `#` | view |
| `level`; `attributeParentPair` | `levelAttribute`, `orderAttribute`; `attribute`, `parentAttribute`; `#` | view |
| `validFromElement`, `validToElement` | text, `#` | view |
| `valueDomain/attribute` of a variable | `name`, `#` | view |
| `mdsCubeDimension`, `mdsCubeMeasure` | `id` | view |
| `logicalJoin/attributes/attributeRef` | text, `#` | view |
| `associatedAttributeNames/attributeName` | text | the dimension view |
| `associatedAttributeFeatures/attributeReference` | `attributeName` | the dimension view |
| the same | `alias`, the definition | view |
| `externalLikeElementName` | text | the object in `externalLikeStructureName` beside it |
| `derivationRule/resultColumn`, `columnFilter` | `columnName` | the table of the `resultColumn` (§7.2) |
| `derivationRule/resultElementName` | text | the object in `resourceUri` beside it |

- **Not a name of a column:** labels (`defaultDescription`), the `id` of a part, and the shapes of the saved layout (§10).
- **Text joins:** in the cited files the language column of the text table is often not mapped by the join.

### 13.3 Edits

| Case | Edit |
| :--- | :--- |
| an attribute or a text | the new name, with `&`, `<`, `>` and `"` as entities, and `'` in an attribute that has single quotes |
| an expression | a `"` of the name is doubled, then escaped as XML text; in a CDATA section it is not escaped |
| a column without a mapping | a new `<mapping xsi:type="Calculation:AttributeMapping">` in front of the first one of the input, as the QuickFix of §5.1 writes it |
| a dimension's column that the file does not write | a new `<attributeReference>` after the last one, in `<associatedAttributeFeatures>`, which comes after `<properties>` |

Damaged XML gives the names of what the parser recovers (§8.4).

**Tests:** `test/calculationview-column-references.test.ts`.
