# XS Classic Attribute & Analytic Views (`.attributeview`, `.analyticview`) `[XSC]`

> Source: SAP HANA Developer Guide, "Setting Up the Analytic Model" … "Generate Object Documentation"
> Source: SAP HANA XS Advanced Migration Guide, "Migrated XS Database Objects"
> Source: SAP HANA XS Advanced Migration Guide, "Modeler Artifacts (Attribute, Analytic, Calcview etc.)" (Pages 73–74)
> Source: SAP HANA XS Advanced Migration Guide, "Migrating SAP HANA XS Classic Applications to the XS Advanced Model" … "XS Migration: Moved Files"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Using Attribute Views" … "Native HANA Models"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Quick Reference: Information View Properties" § Analytic View Properties, § Attribute View Properties
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Migrating an Object Type to a Different Object Type" … "Best Practice: Migrating an Object Type to a Different Object Type"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Working with SAP BW Models" … "BW Analysis Authorizations as Analytic Privileges"
> Source: SAP-archive/cloud-hana-shine-sp8 @ 1faebe9000f8 (GitHub): its 9 `.attributeview` and 7 `.analyticview` files
> Source: SAP-archive/cloud-hana-shine-opensap @ 4511e66d1e1d (GitHub): its 12 `.attributeview` and 3 `.analyticview` files

In the citations below, *Developer Guide* is SAP HANA Developer Guide and *Modeling Guide* is SAP HANA Modeling Guide for SAP HANA Studio, both for SAP HANA Studio.

Attribute and analytic views are the XS Classic information views that HDI no longer supports. The XS Advanced Migration Assistant replaces both with graphical calculation views. Grammar: `docs/specs/grammars/hana-xml.md`. Target format: `docs/specs/artifacts/calculationview-schema.md`. Migration rules: `docs/specs/diagnostics/migration-xsc-to-hdi.md` §2.6.

**Provenance.** The SAP guides describe the model (elements, properties, constraints) but never print the XML. The XML element and attribute names in §2–§3 are the SAP HANA Studio export format (`BiModelDimension.ecore`, `BiModelCube.ecore`), tagged **Studio**. The names and values of §2 are those of the 21 attribute views and 10 analytic views of the two cited SAP repositories. Rows tagged **Guide** rest on the guides.

---

## 1. Metadata

| Attribute | `.attributeview` | `.analyticview` |
| :--- | :--- | :--- |
| **Language ID** | `attributeview` | `analyticview` |
| **TextMate `scopeName`** | `text.xml.hana` | `text.xml.hana` |
| **Runtime** | `[XSC]` repository (`_SYS_REPO` activation into a `_SYS_BIC` column view) | `[XSC]` repository (`_SYS_REPO` activation into a `_SYS_BIC` column view) |
| **`.hdiconfig` plug-in** | none: not supported in HDI | none: not supported in HDI |
| **Minimum version** | SAP HANA 1.0 (XS Classic) | SAP HANA 1.0 (XS Classic) |
| **Status** | Deprecated with XS Classic (SAP Note 2465027). Replaced by `.calculationview` / `.hdbcalculationview` with `dataCategory="DIMENSION"` | Deprecated with XS Classic. Replaced by `.calculationview` / `.hdbcalculationview` with `dataCategory="CUBE"` |
| **Migration table** (Guide) | Repository Yes, HDI No, Same syntax No, Migratable Yes | Repository Yes, HDI No, Same syntax No, Migratable Yes |
| **Formatter / analyzer** | not formatted; XML well-formedness checks (`hana-xml.md` §5) | as for `.attributeview` |
| **Workspace index** | one view (`diagnostics/workspace-index.md` §2.16) | one view (`diagnostics/workspace-index.md` §2.16) |

> **Guide** (Modeling Guide _Native HANA Models_): graphical calculation views supersede analytic and attribute views, and SAP asks to migrate the older two.

---

## 2. Structural Format (XML)

### 2.1 Attribute view (`Dimension:dimension`)

```xml
<?xml version="1.0" encoding="UTF-8"?>
<Dimension:dimension
    xmlns:Dimension="http://www.sap.com/ndb/BiModelDimension.ecore"
    schemaVersion="1.2"
    id="AT_PRODUCT"
    applyPrivilegeType="ANALYTIC_PRIVILEGE | SQL_ANALYTIC_PRIVILEGE | NONE"
    checkAnalyticPrivileges="true | false"
    defaultClient="$$client$$ | <client>"
    defaultLanguage="$$language$$"
    visibility="internal | reportingEnabled"
    dimensionType="Standard | Time">
  <descriptions defaultDescription="..."/>
  <defaultSchema schemaName="SALES"/>
  <attributes>
    <attribute id="PRODUCT_ID" key="true" order="1" hidden="false">
      <descriptions defaultDescription="..."/>
      <keyMapping schemaName="SALES" columnObjectName="PRODUCTS" columnName="PRODUCT_ID"/>
    </attribute>
    <attribute id="PARENT_CATEGORY" order="3">
      <keyMapping schemaName="SALES" columnObjectName="CATEGORIES" alias="PARENTS" columnName="NAME"/>
    </attribute>
  </attributes>
  <calculatedAttributes>
    <calculatedAttribute id="LABEL" order="2">
      <keyCalculation datatype="NVARCHAR" length="100">
        <formula>"PRODUCT_ID" + ' ' + "NAME"</formula>
      </keyCalculation>
    </calculatedAttribute>
  </calculatedAttributes>
  <privateDataFoundation>
    <tableProxies>
      <tableProxy centralTable="true">
        <table schemaName="SALES" columnObjectName="PRODUCTS"/>
      </tableProxy>
      <tableProxy>
        <table schemaName="SALES" columnObjectName="CATEGORIES" alias="PARENTS"/>
      </tableProxy>
    </tableProxies>
    <joins>
      <join>
        <leftTable schemaName="SALES" columnObjectName="PRODUCTS"/>
        <rightTable schemaName="SALES" columnObjectName="CATEGORIES"/>
        <leftColumns><columnName>CATEGORY_ID</columnName></leftColumns>
        <rightColumns><columnName>CATEGORY_ID</columnName></rightColumns>
        <properties joinOperator="Equal" joinType="leftOuter | inner | referential | rightOuter | textTable"/>
      </join>
    </joins>
    <layout>...</layout>
  </privateDataFoundation>
  <hierarchies>...</hierarchies>
</Dimension:dimension>
```

### 2.2 Analytic view (`Cube:cube`)

```xml
<?xml version="1.0" encoding="UTF-8"?>
<Cube:cube
    xmlns:Cube="http://www.sap.com/ndb/BiModelCube.ecore"
    xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    schemaVersion="1.5"
    id="AN_SALES"
    applyPrivilegeType="ANALYTIC_PRIVILEGE | SQL_ANALYTIC_PRIVILEGE | NONE"
    defaultClient="$$client$$"
    visibility="reportingEnabled">
  <descriptions defaultDescription="..."/>
  <localVariables>
    <variable id="IP_YEAR" parameter="true">...</variable>
  </localVariables>
  <privateMeasureGroup id="MeasureGroup">
    <attributes>
      <attribute id="ORDER_ID" order="1">
        <keyMapping schemaName="SALES" columnObjectName="ORDERS" columnName="ORDER_ID"/>
      </attribute>
    </attributes>
    <calculatedAttributes/>
    <privateDataFoundation>
      <tableProxies>
        <tableProxy><table schemaName="SALES" columnObjectName="ORDERS"/></tableProxy>
      </tableProxies>
      <joins/>
      <layout>...</layout>
    </privateDataFoundation>
    <baseMeasures>
      <measure id="AMOUNT" order="2" aggregationType="sum" measureType="simple">
        <measureMapping schemaName="SALES" columnObjectName="ORDERS" columnName="AMOUNT"/>
      </measure>
    </baseMeasures>
    <calculatedMeasures>
      <measure id="NET" order="3" aggregationType="sum" measureType="simple" datatype="DECIMAL">
        <formula>"AMOUNT" - "DISCOUNT"</formula>
      </measure>
    </calculatedMeasures>
    <restrictedMeasures>
      <measure id="AMOUNT_APJ" baseMeasure="#AMOUNT">
        <restriction logicalOperator="AND">
          <filter xsi:type="Privilege:AttributeFilter" attributeName="REGION">...</filter>
          <dimensionUri>/sales.models/attributeviews/AT_STORE</dimensionUri>
        </restriction>
      </measure>
    </restrictedMeasures>
    <sharedDimensions>
      <logicalJoin associatedObjectUri="/sales.models/attributeviews/AT_PRODUCT">
        <attributes><attributeRef>#PRODUCT_ID</attributeRef></attributes>
        <associatedAttributeNames><attributeName>PRODUCT_ID</attributeName></associatedAttributeNames>
        <properties joinOperator="Equal" joinType="referential | inner | leftOuter" cardinality="CN_1"/>
        <associatedAttributeFeatures>
          <attributeReference alias="PRODUCT_CITY" attributeName="CITY"/>
        </associatedAttributeFeatures>
      </logicalJoin>
    </sharedDimensions>
    <layout>...</layout>
  </privateMeasureGroup>
</Cube:cube>
```

### 2.3 Object names and columns

> **Code:** `src/analyzer/modeled-view-model.ts`, pure: `readModeledView(text, language)`.

The reader gives the root element of the language, the element with the columns (the root, or `<privateMeasureGroup>`), the tables of the data foundation, the joined attribute views, and every object name of the file:

| Name | Written in | Names |
| :--- | :--- | :--- |
| `columnObjectName` with `schemaName` | `table`, `leftTable`, `rightTable`, `keyMapping`, `measureMapping` | a table of the data foundation. The cited files always have a `schemaName` |
| `associatedObjectUri` | `logicalJoin` | the joined attribute view, `/<package>/attributeviews/<view>` |
| text | `dimensionUri` in a `restriction` | the attribute view whose attribute the filter restricts |
| text | `resourceUri` | the object that a parameter is derived from, as in a calculation view (`artifacts/calculationview-schema.md` §7.2). The cited files have none |

- **Every column names its table:** the mapping of a column repeats the name of the table, so a table has one name per column that is read from it.
- **An alias is no object name:** `alias` stands beside `columnObjectName`, which stays the name of the table. The mappings and joins of the table repeat the alias.
- **Names that match no form** of `artifacts/calculationview-schema.md` §8.3 give no object.

**Columns of an analytic view.** Its own are those of `<attributes>`, `<calculatedAttributes>` and the three groups of measures. It also has the attributes of each joined attribute view, which its file lists only when it renames them:

- `<associatedAttributeFeatures>` has an `attributeReference` per renamed attribute, with its `attributeName` in the attribute view and its `alias` in the analytic view. This is the XML of a star join (`artifacts/calculationview-schema.md` §12.1). The others keep their name: the calculation views of cloud-hana-shine-sp8 read such attributes from an analytic view by it.
- `attributeRef` is the local join column with a `#`, and `attributeName` that of the attribute view. No `$local` marks the local one, as in a star join.
- **One name twice:** the cited files leave the name of a join column to both sides, although names must be unique (C4). The local one is `hidden="true"` in some of them and visible in others.

**Tests:** `test/modeled-view-model.test.ts`: each element that names an object, with its range; aliases; the root and the body of each language; the root of the other language; XML cut at every offset.

---

## 3. Property & Key Schema

### 3.1 Root attributes

| Attribute | Type | Default | Allowed values / constraint | Applies to | Provenance |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `String` | required | View name, unique in the package. The runtime object is `"_SYS_BIC"."<package>/<id>"`. | both | Studio |
| `schemaVersion` | `String` | written by Studio | `1.x` | both | Studio |
| `applyPrivilegeType` | `Enum` | `ANALYTIC_PRIVILEGE` | `ANALYTIC_PRIVILEGE` (Classical Analytic Privileges), `SQL_ANALYTIC_PRIVILEGE`, `NONE` | both | Guide (Modeling Guide _Quick Reference: Information View Properties_, *Apply Privileges*; `artifacts/analytic-privileges.md` §2); attribute name Studio |
| `checkAnalyticPrivileges` | `Boolean` | `true` | Older switch for the privilege check. Ignored by the migration | both | Guide (Migration Guide pp. 73–74) |
| `defaultClient` | `String` | `$$client$$` | `$$client$$` (session client) or a fixed client | both | Guide (*Filter Data for Specific Clients*); attribute name Studio |
| `<defaultSchema schemaName="..."/>`, a child element | `String` | none | Default schema for unqualified tables. Removed on migration | both | Guide (Migration Guide pp. 73–74) |
| `dimensionType` | `Enum` | `Standard` | `Standard`, `Time`. Derived views reference a base attribute view and cannot be edited | attribute view | Guide (Modeling Guide _Attribute View Types_: *Standard*, *Time*, *Derived*); attribute name Studio |
| `visibility` | `Enum` | `internal` (attribute view), `reportingEnabled` (analytic view) | *MultiDimensional Reporting* property: `false` hides the view from multidimensional reporting | both | Guide (Modeling Guide _Using Analytic Views_); attribute name Studio |
| `translationRelevant` | `Boolean` | `true` | Removed on migration. Texts move to `.properties` | both | Guide (Migration Guide pp. 73–74) |
| Relational optimization flag | `Boolean` | `false` | *Allow Relational Optimization*: effective only when the view generates a catalog calculation view on top of the OLAP view. Removed on migration | analytic view | Guide (Modeling Guide _Using Analytic Views_, Migration Guide p. 73) |
| Execution semantic | `Enum` | none | Not supported since SP06. Removed on migration | both | Guide (Migration Guide pp. 73–74) |
| Generate concat attributes | `Boolean` | `false` | Removed on migration | both | Guide (Migration Guide pp. 73–74) |
| *Default Member* | `String` | none | Default member of every hierarchy of the view. Attribute name not printed | attribute view | Guide (Modeling Guide _Quick Reference: Information View Properties_) |
| *Base Attribute View* | `String` | none | Base view of a derived attribute view (C8). Attribute name not printed | attribute view | Guide (Modeling Guide _Quick Reference: Information View Properties_) |
| *Deprecate*, *Translate* | `Boolean` | `false` | As for calculation views (`calculationview-schema.md` §6.4). Attribute names not printed | both | Guide (Modeling Guide _Quick Reference: Information View Properties_) |
| *Enable History*, *History Input Parameter* | `Boolean`, `String` | `false`, none | Time travel queries. Attribute names not printed | both | Guide (Modeling Guide _Quick Reference: Information View Properties_) |
| *Cache*, *Cache Invalidation Period* | `Boolean`, `Enum` | `false`, none | Cache invalidation by time interval or on data change. Attribute names not printed | both | Guide (Modeling Guide _Quick Reference: Information View Properties_) |

### 3.2 Key nodes

| Element | Parent | Cardinality | Content | Applies to | Provenance |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `descriptions` | root, any column | `0..1` | `defaultDescription` label | both | Studio |
| `attributes` / `attribute` | root (attribute view), `privateMeasureGroup` (analytic view) | `0..N` | Simple attributes. `key="true"` marks a key attribute, `hidden="true"` hides it from reporting tools | both | Guide (Attributes table); element names Studio |
| `keyMapping` | `attribute` | `1` | `schemaName`, `columnObjectName`, `columnName` of the data-foundation column; `alias` of a table that has one | both | Studio |
| `calculatedAttributes` / `calculatedAttribute` | as `attributes` | `0..N` | Calculated columns of attribute type, with a `<formula>` expression | both | Guide (Calculated Attributes); element names Studio |
| `privateDataFoundation` | root (attribute view), `privateMeasureGroup` (analytic view) | `1` | `tableProxies` (data sources), `joins`, `layout` | both | Guide (*data foundation node*); element names Studio |
| `tableProxy` / `table` | `tableProxies` | `1..N` | One catalog table or alias. `centralTable="true"` marks the table that key attributes point to | both | Guide (central table); element names Studio |
| `join` | `joins` | `0..N` | `leftTable`, `rightTable`, column lists, `properties joinType` / `joinOperator` | both | Studio |
| `hierarchies` | root | `0..N` | Level and parent-child hierarchies | attribute view | Guide (§6.3.1, §6.3.2); element name Studio |
| `privateMeasureGroup` | root | `1` | Star schema: attributes, data foundation, measures, shared dimensions | analytic view | Studio |
| `baseMeasures` / `measure` | `privateMeasureGroup` | `1..N` | Simple measures with `aggregationType` (`sum`, `min`, `max`, `count`) and `measureMapping` | analytic view | Guide (Measures table); element names Studio |
| `calculatedMeasures` | `privateMeasureGroup` | `0..N` | Measures from a `<formula>` over other measures, attributes, constants and functions | analytic view | Guide (Calculated Measures); element name Studio |
| `restrictedMeasures` | `privateMeasureGroup` | `0..N` | A base measure, `baseMeasure="#<id>"`, filtered by attribute values (`REGION = APJ`) | analytic view | Guide (Restricted Measures); element name Studio |
| `sharedDimensions` / `logicalJoin` | `privateMeasureGroup` | `0..N` | Attribute views joined to the fact table (star join). `associatedObjectUri` is the repository path `/<package>/attributeviews/<id>`. Attributes inherited this way are *shared* attributes; `associatedAttributeFeatures` renames them (§2.3) | analytic view | Guide (*Shared attributes*, temporal joins: inner or referential only); element names Studio |
| `localVariables` / `variable` | root | `0..N` | Variables and input parameters (`parameter="true"`) | analytic view | Guide (Variables, Input parameters); element names Studio |

### 3.3 Constraints (Guide)

| ID | Constraint | Applies to | Source |
| :--- | :--- | :--- | :--- |
| C1 | At least one attribute is a key attribute. All key attributes point to the same (central) table of the data foundation. | attribute view | Modeling Guide _Create Attribute Views_ step 11; Developer Guide _Create Attribute Views_ |
| C2 | Column views cannot be added to the data foundation. | attribute view | Modeling Guide _Create Attribute Views_ step 8 |
| C3 | Measures come from only one data-foundation table. Measures from several tables need a calculation view. | analytic view | Developer Guide _Analytic Views_ |
| C4 | Names must be unique across local and shared attributes, calculated columns, restricted columns and measures; otherwise activation fails. Aliases resolve conflicts and must be unique too. | analytic view | Modeling Guide _Using Analytic Views_ |
| C5 | Hidden attributes and measures cannot be used by input parameters, variables, consumers or views built on top. | analytic view | Modeling Guide _Using Analytic Views_ |
| C6 | Temporal joins in the star join use join type inner or referential only (a calculation view allows inner only, `calculationview-schema.md` §6.5). | analytic view | Modeling Guide _Create Temporal Joins_; Developer Guide _Create Temporal Joins_ |
| C7 | Data category: Dimension only for attribute views. For analytic views the property reference allows Cube or blank, while *Using Analytic Views* allows Cube or Dimension (Dimension hides the view from multidimensional reporting). The two topics of the same guide disagree; no check depends on it. | both | Modeling Guide _Quick Reference: Information View Properties_ § Analytic View Properties, § Attribute View Properties; _Using Analytic Views_ |
| C8 | A derived attribute view is read-only apart from its description; it references its base attribute view (*Base Attribute View* property). | attribute view | Modeling Guide _Attribute View Types_, _Quick Reference: Information View Properties_ |
| C9 | Time attribute views read `M_TIME_DIMENSION`, `M_TIME_DIMENSION_YEAR`, `M_TIME_DIMENSION_MONTH`, `M_TIME_DIMENSION_WEEK` (Gregorian calendar) or `M_FISCAL_CALENDAR` (fiscal calendar). Auto-created time views get their attributes, keys and filters from the granularity. | attribute view | Modeling Guide _Attribute View Types_ |
| C10 | A table can be added twice to the data foundation under an alias. Aliases also resolve name clashes between shared and local attributes. | both | Modeling Guide _Create Attribute Views_ step 8, _Using Analytic Views_ |

---

## 4. Valid & Invalid Examples

### 4.1 Valid: minimal attribute view (Studio format)

```xml
<?xml version="1.0" encoding="UTF-8"?>
<Dimension:dimension xmlns:Dimension="http://www.sap.com/ndb/BiModelDimension.ecore"
    schemaVersion="1.2" id="AT_PRODUCT" applyPrivilegeType="NONE" dimensionType="Standard">
  <attributes>
    <attribute id="PRODUCT_ID" key="true" order="1">
      <keyMapping schemaName="SALES" columnObjectName="PRODUCTS" columnName="PRODUCT_ID"/>
    </attribute>
  </attributes>
  <privateDataFoundation>
    <tableProxies>
      <tableProxy centralTable="true"><table schemaName="SALES" columnObjectName="PRODUCTS"/></tableProxy>
    </tableProxies>
    <joins/>
  </privateDataFoundation>
</Dimension:dimension>
```

### 4.2 Valid: analytic view with a shared dimension (Studio format)

```xml
<?xml version="1.0" encoding="UTF-8"?>
<Cube:cube xmlns:Cube="http://www.sap.com/ndb/BiModelCube.ecore"
    schemaVersion="1.5" id="AN_SALES" applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE">
  <privateMeasureGroup id="MeasureGroup">
    <attributes>
      <attribute id="PRODUCT_ID" order="1">
        <keyMapping schemaName="SALES" columnObjectName="ORDERS" columnName="PRODUCT_ID"/>
      </attribute>
    </attributes>
    <privateDataFoundation>
      <tableProxies><tableProxy><table schemaName="SALES" columnObjectName="ORDERS"/></tableProxy></tableProxies>
      <joins/>
    </privateDataFoundation>
    <baseMeasures>
      <measure id="AMOUNT" order="2" aggregationType="sum">
        <measureMapping schemaName="SALES" columnObjectName="ORDERS" columnName="AMOUNT"/>
      </measure>
    </baseMeasures>
    <sharedDimensions>
      <logicalJoin associatedObjectUri="/sales.models/attributeviews/AT_PRODUCT">
        <attributes><attributeRef>#PRODUCT_ID</attributeRef></attributes>
        <associatedAttributeNames><attributeName>PRODUCT_ID</attributeName></associatedAttributeNames>
        <properties joinOperator="Equal" joinType="referential"/>
      </logicalJoin>
    </sharedDimensions>
  </privateMeasureGroup>
</Cube:cube>
```

### 4.3 Invalid

| Case | Violation | Detected by |
| :--- | :--- | :--- |
| `<attribute id="PRODUCT_ID">` (no `</attribute>`) | XML well-formedness (`hana-xml.md` §5) | `HANA-SYN` XML checks |
| Attribute view whose attributes all have `key="false"` | C1 | activation (no offline rule yet) |
| Two key attributes mapped to `PRODUCTS` and `CATEGORIES` | C1 (key attributes on different tables) | activation (no offline rule yet) |
| `baseMeasures` mapped to columns of `ORDERS` and `RETURNS` | C3 | activation (no offline rule yet) |
| Calculated measure `AMOUNT` next to base measure `AMOUNT` | C4 (name conflict) | activation (no offline rule yet) |
| Root `<Calculation:scenario>` in a `.analyticview` file | wrong root for the suffix | no offline rule yet |

---

## 5. Mapping to `.hdbcalculationview` (Migrator Contract)

> Source: SAP HANA XS Advanced Migration Guide, "Modeler Artifacts (Attribute, Analytic, Calcview etc.)" (Pages 73–74)
> Source: SAP HANA XS Advanced Migration Guide, "Migrating SAP HANA XS Classic Applications to the XS Advanced Model" … "XS Migration: Moved Files"

The migration runs in two steps (Guide): (1) convert to the "OneView" model, i.e. attribute and analytic views become graphical calculation views (Studio *Migrate* tool, or built into the XS Advanced Migration Assistant); (2) make the converted views HDI-compatible. The extension's migrator does not convert these views yet. This table is the contract for a future converter.

### 5.1 Structure

| XSC source | `.hdbcalculationview` target | Provenance |
| :--- | :--- | :--- |
| `.attributeview` root `Dimension:dimension` | `Calculation:scenario dataCategory="DIMENSION"` | Guide (view type); element names Studio |
| `.analyticview` root `Cube:cube` | `Calculation:scenario dataCategory="CUBE"` with a star join output node | Guide (view type); element names Studio |
| `dimensionType="Time"` | `DIMENSION` view of type time | Studio |
| `privateDataFoundation` tables and joins | `DataSource` entries plus `JoinView` / `ProjectionView` nodes | Studio |
| `<table schemaName="S" columnObjectName="T"/>` | `<resourceUri>T</resourceUri>` via a synonym (schema-agnostic, `HANA-LINT-107`) | Guide (Default Schema removed); Studio |
| `sharedDimensions/logicalJoin associatedObjectUri="/pkg/attributeviews/AT_X"` | `DataSource type="CALCULATION_VIEW"` with `<resourceUri>pkg::AT_X</resourceUri>` (the migrated dimension view) joined in the star join | Studio |
| `attribute` / `keyMapping` | `logicalModel/attributes/attribute` / `keyMapping` | Studio |
| `baseMeasures`, `calculatedMeasures`, `restrictedMeasures` | `logicalModel/baseMeasures`, `calculatedMeasures`, `restrictedMeasures` | Studio |
| `localVariables` | `localVariables` | Studio |
| `hierarchies` | `logicalModel` hierarchies | Studio |

### 5.2 Removed and adjusted features (Guide, Migration Guide pp. 73–74)

| Feature | Migration result |
| :--- | :--- |
| Translation relevance | Removed. `.properties` files are generated for configured translations |
| Relational optimization (analytic views) | Removed. Not supported by calculation views in HDI |
| Execution semantic | Removed (not supported since SP06) |
| Generate concat attributes | Removed |
| Default schema | Removed |
| `checkAnalyticPrivileges` | Ignored |
| Classical analytic privilege check | Becomes `applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE"` if a classic analytic privilege lists the view; otherwise no privilege check. `/src/migration_all_priv.hdbanalyticprivilege` grants access to all migrated views (development only) |
| Currency column `<base>.currency` | Name kept for migrated models |
| Currency conversion schema (`TCUR`, `T006`) | Explicit references to conversion tables, filled with synonym names |
| Pruning tables | Design-time links to tables that must exist |
| Repository references `"_SYS_BIC"."pkg/AT_X"` in SQL | `"pkg::AT_X"` (`HANA-MIG-011`) |

### 5.3 Studio _Migrate_ tool (SAP HANA Studio SPS 11 and later)

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Convert Attribute Views and Analytic Views to Graphical Calculation Views"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Migration Impact"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Simulate a Migration Activity" … "Best Practice: Migrating an Object Type to a Different Object Type"

Step (1) of §5 inside the XS Classic repository. Each attribute or analytic view is replaced by a graphical calculation view with the same name. References in the same package are adjusted; references in other packages are not (the migration log lists them). _Copy and migrate_ simulates the step without adjusting references.

| Source construct | Result in the calculation view |
| :--- | :--- |
| `row.count` column of an analytic view | View property _Count Star Column_ (`calculationview-schema.md` §6.4) set to `row.count`. Blank keeps the column internal |
| Referential join | Kept, except on the path between a filtered table and the fact table, where it becomes an inner join |
| Column filters | Filter expressions |
| Input parameters, translation texts | Kept |
| `.description` columns | Label columns |
| Derived attribute view | Two independent calculation views, one for the derived and one for the base view |
| Session client | Kept. A user whose session client is NULL saw all clients before and sees no data after |
| Hidden columns | Proxies, unless _Unhide Hidden Columns_ is chosen (then visible to client tools) |
| Relational optimization, Generate concat attributes, search attributes | Dropped: not supported in graphical calculation views |
| Temporal joins | The analytic view becomes a calculation view with a star join. From SPS 03, non-equi join nodes cover more cases (`[XSA]`) |
| Apply Privileges | Kept (Classical Analytic Privileges stays classical) |
| N:M joins of a converted analytic view | Pruned when one side requests no field and no filter is on the join path (_Analyticview Compatibility Mode_) |

The tool is optional in XS Classic and needed only before a move to XS Advanced.

---

## 6. Views Generated from SAP BW Models

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Working with SAP BW Models" … "BW Analysis Authorizations as Analytic Privileges"

The Studio import of SAP BW objects (SAP HANA 1.0 SPS 05 revision 50 and later) writes ordinary `.analyticview`, `.attributeview`, `.calculationview` and `.analyticprivilege` objects into a chosen package. It adds no suffix of its own; the registry needs no row (`artifact-registry.md` §3).

| BW object | Generated objects | Names |
| :--- | :--- | :--- |
| DataStore object (standard, SID generation during activation) | analytic view | name of the DataStore object |
| InfoCube (SAP HANA-optimized) | calculation view plus an internal analytic view | `<InfoCube>` and `<InfoCube>_INTERNAL` |
| Query snapshot InfoProvider | analytic view | name of the query |
| InfoObject (characteristic) | attribute view; time-dependent attributes or texts add `DATETO >= $$keydate$$` and `DATEFROM <= $$keydate$$` filters | name of the InfoObject. The input parameter of a consuming view is named `keydate` |
| InfoProvider analysis authorization | analytic privilege | name of the authorization object |
| Role-based analysis authorizations | analytic privileges | `<InfoProvider>_BWROLE_<n>` |

A re-import overwrites manual changes, except restricted and calculated measures and calculated attributes of generated analytic views. Not generated: calculated and restricted key figures, hierarchies, currency and unit conversion (only the currency mapping), non-cumulative key figures, conversion routines. Analysis authorizations lose the exclude operator, `#`, `:`, variables, user exits, key figure and hierarchy node authorizations, and objects without `0TCAIPROV` (the guide also spells it `0CTAIPROV` once).
