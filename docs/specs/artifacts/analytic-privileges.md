# Analytic Privileges (`.analyticprivilege`, `.hdbanalyticprivilege`)

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Defining Data Access Privileges" … "Structure of SQL-Based Analytic Privileges"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Convert Classical XML-based Analytic Privileges to SQL-based Analytic Privileges"
> Source: SAP HANA Modeling Guide for SAP HANA Web Workbench, "Defining Data Access Privileges" … "Examples: Securing Views Using SQL-Based Analytic Privileges"
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Analytic Privileges (.hdbanalyticprivilege)"
> Source: SAP HANA XS Advanced Migration Guide, "Migrated XS Database Objects"
> Source: SAP HANA XS Advanced Migration Guide, "Modeler Artifacts (Attribute, Analytic, Calcview etc.)"
> Source: SAP HANA Cloud Migration Guide, "XML-BASED ANALYTIC PRIVILEGES"

An analytic privilege filters the rows a user may read from an information view or SQL view. It comes in two kinds: the classical **XML-based** privilege and the **SQL-based** privilege. The design-time file holds either kind. Activation turns it into a catalog structured privilege. Grammar: `docs/specs/grammars/hana-xml.md`. The view property that selects the kind: `artifacts/calculationview-schema.md` §6.4 (`applyPrivilegeType`).

**Provenance.** The SAP guides print no `[XSC]` `.analyticprivilege` file. They print:

1. the logical model of both kinds and the **catalog XML** of an XML-based privilege, the document passed to `CREATE STRUCTURED PRIVILEGE` (Studio Modeling Guide, Cloud Migration Guide): §3;
2. the SQL statement of a SQL-based privilege (Studio Modeling Guide): §4;
3. two **design-time** `.hdbanalyticprivilege` files of the HDI plug-in (HDI Reference): §5.

The XS Advanced Migration Guide says that `.analyticprivilege` and `.hdbanalyticprivilege` do **not** share the same syntax. The `[XSC]` file format in §5.2 comes from files and a schema in archived SAP repositories.

---

## 1. Metadata

| Attribute | `.analyticprivilege` | `.hdbanalyticprivilege` |
| :--- | :--- | :--- |
| **Language ID** | `analyticprivilege` | `hdbanalyticprivilege` |
| **TextMate `scopeName`** | `text.xml.hana` | `text.xml.hana` |
| **Runtime** | `[XSC]` repository; activated by `_SYS_REPO` | `[XSA]` `[HDI]` `[CLOUD]` |
| **`.hdiconfig` plug-in** | none | `com.sap.hana.di.analyticprivilege` |
| **Kinds** | XML-based (default of the Studio modeler) or SQL-based | SQL-based (`privilegeType="SQL_ANALYTIC_PRIVILEGE"`) |
| **Status** | XML-based privileges as repository objects are deprecated since SAP HANA 2.0 SPS 02 (SAP Note 2465027). SAP HANA Cloud has no XML-based privileges at all | current |
| **Migration table** | Repository Yes, HDI Yes, Same syntax No, Migratable Yes; suffix becomes `.hdbanalyticprivilege` | — |
| **Formatter / analyzer** | not formatted; XML well-formedness only (`hana-xml.md` §5) | same |

---

## 2. Kinds and View Registration

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Defining Data Access Privileges"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Create Classical XML-based Analytic Privileges" § Prerequisites
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Create SQL Analytic Privileges" § Prerequisites
> Source: SAP HANA Modeling Guide for SAP HANA Web Workbench, "Examples: Securing Views Using SQL-Based Analytic Privileges" § Example 1

| Feature | XML-based | SQL-based |
| :--- | :---: | :---: |
| Secures attribute, analytic and calculation views | yes | yes |
| Secures SQL views | no | yes |
| Secures tables | no | no |
| Modeled in SAP HANA Studio and in the Web Workbench | yes | yes |
| Transportable | yes | yes |
| Complex filters (subqueries) | no | yes |

**View side.** A view chooses one kind through _Apply Privileges_ (`applyPrivilegeType`): _Classical Analytic Privileges_ (`ANALYTIC_PRIVILEGE`), _SQL Analytic Privileges_ (`SQL_ANALYTIC_PRIVILEGE`), or none. A modeled column view checks analytic privileges automatically, XML-based by default. A column view created in SQL opts in with `REGISTERVIEWFORAPCHECK` (XML-based) or `STRUCTURED PRIVILEGE CHECK` (SQL-based); the Web Workbench example switches the XML-based check off with `'REGISTERVIEWFORAPCHECK'='0'` next to `STRUCTURED PRIVILEGE CHECK`. A SQL view always needs `STRUCTURED PRIVILEGE CHECK`. One view cannot use both kinds, but views of one kind can be built on views of the other.

**Grant side.** A user needs both `SELECT` on the generated column view (or its schema) and one applicable analytic privilege. Either alone gives `Not authorized`. Privileges granted to one user combine with OR. A modeled privilege is owned by `_SYS_REPO`. One created directly with `CREATE STRUCTURED PRIVILEGE` is owned, granted and revoked by its creating user.

**Dependent views.** A calculation view or SQL view on other secured views is filtered by its own privileges AND those of every secured view below it. An analytic view does not inherit the privileges of the attribute views it uses. An analytic view with currency or unit conversion, calculated attributes, or calculated measures over attributes or input parameters is activated with a calculation view on top, named `<view>/olap`.

**Lint.** `HANA-LINT-106` warns on `applyPrivilegeType="ANALYTIC_PRIVILEGE"` in both calculation view suffixes. For `[XSC]` this follows the SPS 02 deprecation above; for HDI the migration replaces the value (`artifacts/xsc-modeled-views.md` §5.2).

---

## 3. XML-Based Privileges `[XSC]`

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Analytic Privileges"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Structure of XML-Based Analytic Privileges"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Dynamic Value Filters in the Attribute Restriction of XML-Based Analytic Privileges"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Example: Using Analytic Privileges"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Example: Create an XML-Based Analytic Privilege with Dynamic Value Filter" § Procedure step 4
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Supported Restriction Types in Analytic Privileges"
> Source: SAP HANA Cloud Migration Guide, "XML-BASED ANALYTIC PRIVILEGES"

### 3.1 Restrictions

| Restriction | Catalog XML element | Cardinality | Content | Modeler behaviour |
| :--- | :--- | :---: | :--- | :--- |
| View (cube) | `cubes` | exactly 1 | `cube name="..."` per secured view, or `allCubes` | _Secured Models_ list, or _Apply to all information models_ |
| Activity | `activities` | exactly 1 | `activity activity="read"` (`edit` also exists) | always `read` only; not editable |
| Validity | `validity` | exactly 1 | a value filter on the date and time, or `anyTime` | _Privilege Validity_ section |
| Attribute | `dimensionAttributes` | 1 or more | `dimensionAttribute name="..."` with `restrictions` (value filters) or `all`; or `allDimensionAttributes` | _Associated Attributes Restrictions_. Activation needs at least one; the modeler writes `allDimensionAttributes` / `all` when nothing is selected |

The activity and validity restrictions accept only a subset of the operators of §3.3.

### 3.2 Catalog XML

Element tree (names from the guide examples; the XSD itself is not printed):

<!-- wording: facts -->
```text
analyticPrivilegeSchema @version
└── analyticPrivilege @name
    ├── cubes
    │   ├── allCubes
    │   └── cube @name                      (1..n, instead of allCubes)
    ├── validity
    │   └── anyTime | <value filter>
    ├── activities
    │   └── activity @activity               ("read")
    └── dimensionAttributes
        ├── allDimensionAttributes
        └── dimensionAttribute @name         (1..n, instead of allDimensionAttributes)
            ├── all
            └── restrictions
                └── valueFilter @operator    (1..n)
                    ├── value @value         (0..n: static operands)
                    └── procedureCall @schema @procedure   (dynamic operand)
```

| Name | Form | Example |
| :--- | :--- | :--- |
| `cube @name` | `_SYS_BIC:<package path>/<view>`; the generated `<view>/olap` view is listed too when it exists | `_SYS_BIC:acme.retail/AN_TILLS` |
| `dimensionAttribute @name`, attribute of an attribute view | `<package path>/<attribute view>$<attribute>` | `acme.retail/AT_STORE$STORE_ID` |
| `dimensionAttribute @name`, local attribute of an analytic or calculation view | the attribute name alone. It restricts the same-named local attribute of every secured analytic and calculation view | `STORE_ID` |
| Repository procedure in the modeler | `<package>::<procedure>` (catalog procedure: `<schema>::<procedure>`) | `acme.retail::STORES_OF_USER` |

The catalog XML is SQL text: it is the string literal of `CREATE STRUCTURED PRIVILEGE '<xml>'` and `ALTER STRUCTURED PRIVILEGE '<xml>'`. SAP HANA Cloud rejects both forms.

### 3.3 Value filter operators

<!-- wording: facts -->
| `operator` | Operands (static `value` elements) | Dynamic procedure output |
| :--- | :--- | :--- |
| `IN` | list of scalars | one table-typed parameter with one column |
| `CP` | one pattern, `*` as wildcard | one scalar |
| `EQ`, `LE`, `LT`, `GT`, `GE` | one scalar | one scalar |
| `BT` | two scalars: lower and upper bound | two scalars |
| `IS_NULL`, `NOT_NULL` | none | — |

- Every operator except `IS_NULL` and `NOT_NULL` takes the empty string as an operand. `CP ""` and `LE ""` mean `EQ ""`; `GT ""` means `NOT_NULL`; `LT ""` is always false. `CP "*"` also matches empty strings.
- A static filter cannot use NULL as an operand: use `IS_NULL` / `NOT_NULL`.
- Static filters accept every data type except the LOB types (`CLOB`, `BLOB`, `NCLOB`). Only attributes, never measures, can be restricted in an analytic view.
- Combination: value filters of one attribute restriction OR; attribute restrictions of one privilege AND; privileges of one user OR.

### 3.4 Dynamic value filters

| Constraint | Value |
| :--- | :--- |
| Security mode | `DEFINER` |
| Access | read-only |
| Input parameters | none |
| Output | §3.3 column _Dynamic procedure output_ |
| Scalar and column types | `DATE`, `TIME`, `SECONDDATE`, `TIMESTAMP`, `TINYINT`, `SMALLINT`, `INTEGER`, `BIGINT`, `DECIMAL`, `REAL`, `DOUBLE`, `VARCHAR`, `NVARCHAR`, `VARBINARY` |
| Executing user | `_SYS_REPO` (owner of modeled procedures; needs `EXECUTE` on procedures created in SQL) |
| User to filter on | the session user (`SESSION_USER`), never the application user |
| Grant all values | return `*` for `CP` or `''` for `GT` (the only two operators that can express "all") |

NULL results at run time: a condition with a NULL operand (`EQ NULL`, `BT NULL AND NULL`, ...) is dropped. When no condition is left the query is not authorized. `BT` with one NULL bound, or `IN` with a NULL in the list, makes the query not authorized even when other privileges would grant access. A failing procedure also gives `Not authorized`; the cause is in the index server trace. A procedure should not read views that are themselves checked by analytic privileges, which includes every modeled view.

### 3.5 Hierarchical restrictions

An attribute restriction can filter on the node column of a parent-child hierarchy (a subtree). This needs every secured model to be a shared dimension of a star-join calculation view with SQL access enabled.

---

## 4. SQL-Based Privileges

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Create SQL Analytic Privileges"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Static SQL Analytic Privileges"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Dynamic SQL Analytic Privileges"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Structure of SQL-Based Analytic Privileges"
> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Runtime Authorization Check of Analytic Privileges"

```ebnf
structured_privilege ::= CREATE STRUCTURED PRIVILEGE <privilege_name> FOR <action> ON <view_name> <filter_condition>
filter_condition     ::= WHERE <condition> | CONDITION PROVIDER <schema_name>.<procedure_name>
```

`FOR` takes only `SELECT`. `ON` lists one or more views that share the filter attributes. `grammars/sql-sqlscript.md` §1 covers `STRUCTURED PRIVILEGE` as the root of a headerless `.hdbstructuredprivilege`. A design-time analytic privilege file holds only the filter (§5); activation generates the statement.

| Filter | Modeler (Studio) | SQL statement |
| :--- | :--- | :--- |
| Static (`WHERE`) | `<attribute> <operator> <operands or subquery>` with `IN`, `LIKE`, `BETWEEN`, `<=`, `>=`, `<`, `>`, combined with `AND` / `OR`. The validity is a `CURRENT_DATE BETWEEN ...` term in the same condition | any SQL condition, subqueries included. The creating user needs privileges on the objects of a subquery |
| Dynamic (`CONDITION PROVIDER`) | simple conditions only, no subqueries | the procedure returns the condition string |

Conditions `1=1` and `1!=1` (or `1>1` from a procedure) grant all rows or none.

**Condition provider procedure:**

| Constraint | Value |
| :--- | :--- |
| Security mode | `DEFINER` |
| Access | read-only |
| Input parameters | none |
| Output | one parameter, the condition string |
| Output type | Studio _Dynamic SQL Analytic Privileges_: `VARCHAR` or `NVARCHAR`. _Structure of SQL-Based Analytic Privileges_: also `CLOB` / `NCLOB` for strings over the 5000-character limit of `VARCHAR` / `NVARCHAR`. The two topics of the same guide disagree; the wider list is the statement-level rule |
| Operators in the returned string | `=`, `<=`, `<`, `>`, `>=`, `!=`, `LIKE`, `BETWEEN`, `IN`, `NOT (...)`; no subquery |
| Executing user | `_SYS_REPO` (default) or the privilege owner, set by `[authorization] execute_dynamic_analytic_privilege_by_sys_repo_user` in `indexserver.ini`. That user owns the procedure, or has `EXECUTE` on it from an owner who holds the underlying privileges `WITH GRANT OPTION` |
| Result | a non-empty condition valid for the view. Otherwise the query is not authorized |

A calculation view cannot be secured by a SQL privilege with a complex (subquery) filter when the analytic or attribute views below it are secured that way too.

---

## 5. Design-Time File Format

### 5.1 `.hdbanalyticprivilege` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Analytic Privileges (.hdbanalyticprivilege)"
> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Analytic Privileges (.hdbanalyticprivilege)"

<!-- wording: facts -->
```text
Privilege:analyticPrivilege @schemaVersion @id @privilegeType   (xmlns:Privilege, xmlns:AccessControl, xmlns:xsi)
├── descriptions @defaultDescription
├── metadata @changedAt @createdAt
├── securedModels
│   └── modelUri @useWildCards @including      (text: pkg::VIEW, % and _ as wildcards)
├── restriction @logicalOperator               ("AND")
│   └── filter xsi:type="Privilege:AttributeFilter" @attributeName
│       └── valueFilter xsi:type="AccessControl:SingleValueFilter" @including @value
└── whereSql                                   (instead of restriction; text: a SQL condition)
```

| Attribute | Rule |
| :--- | :--- |
| `privilegeType` | `SQL_ANALYTIC_PRIVILEGE` in every printed example |
| `modelUri` | Without wildcards the model must exist, or the build fails. With `useWildCards="true"`, `including="true"` adds and `including="false"` removes matches. A wildcard privilege that matches nothing is still created (an _empty privilege_) |
| Secured views | defined `WITH STRUCTURED PRIVILEGE CHECK` |
| `whereSql` | The condition of the privilege as SQL text, with subqueries. Not printed in the guides; a sample of SAP has it (`EXTERNAL_SOURCES.md` X59) |

The plug-in turns the XML into the same SQL statement as a `.hdbstructuredprivilege`, deployed as an analytic privilege. `SESSION_CONTEXT('XS_<ATTRIBUTE>')` reads XS Advanced user attributes in a filter.

### 5.2 `.analyticprivilege` `[XSC]`

> Source: SAP HANA XS Advanced Migration Guide, "Migrated XS Database Objects"
> Source: SAP-archive/cloud-hana-shine-sp8 @ 1faebe9000f8dd532ceab0f619eedf56a484a2c2 and SAP-archive/cloud-hana-shine-opensap @ 4511e66d1e1dcceae7cfdd01ca057ca1f00bdf58 (GitHub): their `.analyticprivilege` files
> Source: SAP-archive/xsk @ d74d0127dafb038bbeebe20e870b2e6a0c2e919c (GitHub): the schema types of the package `com.sap.ndb.bimodelprivilege`, and the `.analyticprivilege` files of its tests
> Source: https://github.com/ikiw/cloud-hana-shine/blob/33c809c153a7/shine/models/AP_SALES_ORDER.analyticprivilege (third-party copy of SHINE)
> Source: https://github.com/codbex/codbex-kronos/blob/d533db3d4a12/samples/products/views/items_ordered_total_ap.analyticprivilege

Not printed in the SAP guides. The five files of the SHINE repositories (SPS 08 and openSAP) and the schema types agree on the format (tier 3). The third-party copy of SHINE (tier 4) has the same form. The other third-party file (tier 4) has a plain view name in `modelUri`: it is written for another runtime, which names a view without its package.

<!-- wording: facts -->
```text
Privilege:analyticPrivilege @schemaVersion @id @privilegeType
├── origin
├── descriptions @defaultDescription
├── metadata @activatedAt @changedAt @createdAt
├── securedModels @allInformationModels        ("true": every view, no modelUri needed)
│   └── modelUri                               (0..n, text: a view)
├── validity                                   (0..n: a value filter)
└── one of
    ├── restriction @logicalOperator           (0..n)
    │   ├── filter xsi:type="Privilege:AttributeFilter" @attributeName        (1..n)
    │   │   ├── valueFilter xsi:type="AccessControl:SingleValueFilter" @including @value
    │   │   ├── hierarchyFilter @hierarchyName
    │   │   └── procedureFilter @operator @procedureName
    │   └── dimensionUri                       (text: an attribute view)
    │       | attributeName, originInformationModelUri   (texts: an attribute, and the view that it is from)
    ├── conditionProcedureName                 (text: a procedure)
    └── whereSql                               (text: a SQL condition)
```

| Name | Form | Example |
| :--- | :--- | :--- |
| `modelUri`, `originInformationModelUri` | the repository path of a view, `/<package>/<folder>/<view>`. The folder is `calculationviews`, `attributeviews` or `analyticviews` | `/acme.retail/calculationviews/CV_TILL_SALES` |
| `dimensionUri` | the repository path of an attribute view | `/acme.retail/attributeviews/AT_STORE` |
| `id` | the name of the file, without a package | `AP_TILLS_EU` |
| `whereSql` | names a view as SQL does | `"_SYS_BIC"."acme.retail/CV_TILL_SALES"` |
| `procedureName`, `conditionProcedureName` | open: the schema calls the type a qualified name, and no SAP file shows one | — |

Differences from §5.1: a view is named by its repository path, not by `<package>::<view>`; `modelUri` has no wildcards; `privilegeType` is optional, and also `ANALYTIC_PRIVILEGE` (XML-based) or `NONE`. The root and its namespace are `Privilege:analyticPrivilege` and `http://www.sap.com/ndb/BiModelPrivilege.ecore`.

Used by: Find All References, Rename, Go to Definition, hover and completion of the views in these files (`diagnostics/sql-intellisense.md` §8.10); the same without completion for the columns that a restriction and `whereSql` name, in these files and in those of §5.1 (§8.10 there, columns). The file still gets only the XML well-formedness checks of `hana-xml.md` §5.

---

## 6. Migration

> Source: SAP HANA Modeling Guide for SAP HANA Studio, "Convert Classical XML-based Analytic Privileges to SQL-based Analytic Privileges"
> Source: SAP HANA XS Advanced Migration Guide, "Modeler Artifacts (Attribute, Analytic, Calcview etc.)"
> Source: SAP HANA Cloud Migration Guide, "XML-BASED ANALYTIC PRIVILEGES"

| Step | Rule |
| :--- | :--- |
| Studio _Migrate_ (SPS 11 and later), XML-based → SQL-based | One XML-based privilege can become several SQL-based ones; users and roles are reassigned by hand. Skipped: privileges with _Apply to all information models_, read-only privileges, privileges with procedure (dynamic) filters, and packages that already hold SQL-based privileges. Views that used _Classical Analytic Privileges_ switch to _SQL Analytic Privileges_ |
| XS Advanced Migration Assistant | `.analyticprivilege` → `.hdbanalyticprivilege`. A view keeps a privilege check only if an existing privilege lists it. `checkAnalyticPrivileges` is ignored. `/src/migration_all_priv.hdbanalyticprivilege` grants every migrated view for development and replaces `_SYS_BI_CP_ALL` of the `MODELING` role |
| SAP HANA Cloud | XML-based privileges do not exist; replace them with SQL-based ones |

The migrator does not convert analytic privileges yet. `HANA-MIG-013` offers only the rename of the suffix.

---

## 7. Examples

Our own examples of the formats in §3.2 and §5.1. Object names are invented.

### 7.1 Valid: catalog XML with a static and a dynamic filter `[XSC]`

```xml
<analyticPrivilegeSchema version="1">
  <analyticPrivilege name="AP_TILL_REGIONS">
    <cubes>
      <cube name="_SYS_BIC:acme.retail/CV_TILL_SALES"/>
    </cubes>
    <validity>
      <anyTime/>
    </validity>
    <activities>
      <activity activity="read"/>
    </activities>
    <dimensionAttributes>
      <dimensionAttribute name="REGION_CODE">
        <restrictions>
          <valueFilter operator="BT">
            <value value="R100"/>
            <value value="R199"/>
          </valueFilter>
          <valueFilter operator="IN">
            <procedureCall schema="RETAIL_AUTH" procedure="REGIONS_OF_SESSION_USER"/>
          </valueFilter>
        </restrictions>
      </dimensionAttribute>
    </dimensionAttributes>
  </analyticPrivilege>
</analyticPrivilegeSchema>
```

### 7.2 Valid: design-time HDI file with a wildcard `[HDI]`

```xml
<?xml version="1.0" encoding="UTF-8"?>
<Privilege:analyticPrivilege xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:AccessControl="http://www.acme.com/bla/SQLCoreModelAccessControl.ecore"
    xmlns:Privilege="http://www.acme.com/bla/BiModelPrivilege.ecore"
    schemaVersion="1.1" id="retail::AP_TILLS_EU" privilegeType="SQL_ANALYTIC_PRIVILEGE">
  <descriptions defaultDescription="Tills of European stores"/>
  <securedModels>
    <modelUri useWildCards="true" including="true">retail::CV_TILL%</modelUri>
  </securedModels>
  <restriction logicalOperator="AND">
    <filter xsi:type="Privilege:AttributeFilter" attributeName="CONTINENT">
      <valueFilter xsi:type="AccessControl:SingleValueFilter" including="true" value="EU"/>
    </filter>
  </restriction>
</Privilege:analyticPrivilege>
```

The namespace URIs are the ones both HDI references print (`http://www.acme.com/bla/...`). The files of §5.2 and the HDI samples of SAP use `http://www.sap.com/ndb/BiModelPrivilege.ecore` instead. No check reads the namespace URI.

### 7.3 Valid: design-time repository file `[XSC]`

```xml
<?xml version="1.0" encoding="UTF-8"?>
<Privilege:analyticPrivilege xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:AccessControl="http://www.sap.com/ndb/SQLCoreModelAccessControl.ecore"
    xmlns:Privilege="http://www.sap.com/ndb/BiModelPrivilege.ecore"
    schemaVersion="1.1" id="AP_TILLS_EU">
  <descriptions defaultDescription="Tills of European stores"/>
  <securedModels allInformationModels="false">
    <modelUri>/acme.retail/calculationviews/CV_TILL_SALES</modelUri>
  </securedModels>
  <restriction logicalOperator="AND">
    <filter xsi:type="Privilege:AttributeFilter" attributeName="CONTINENT">
      <valueFilter xsi:type="AccessControl:SingleValueFilter" including="true" value="EU"/>
    </filter>
    <attributeName>CONTINENT</attributeName>
    <originInformationModelUri>/acme.retail/calculationviews/CV_TILL_SALES</originInformationModelUri>
  </restriction>
</Privilege:analyticPrivilege>
```

### 7.4 Invalid

| Case | Violation | Detected by |
| :--- | :--- | :--- |
| `<valueFilter operator="BT">` with one `value` | §3.3: `BT` takes two operands | activation (no offline rule) |
| `<valueFilter operator="IS_NULL"><value value="X"/></valueFilter>` | §3.3: `IS_NULL` takes no operand | activation (no offline rule) |
| `dimensionAttributes` with no `dimensionAttribute` and no `allDimensionAttributes` | §3.1: at least one attribute restriction | activation (no offline rule) |
| Two `validity` elements | §3.1: exactly one validity restriction | activation (no offline rule) |
| Condition provider with an `IN` parameter | §4: no input parameters | activation / run time |
| `<securedModels>` without closing tag | XML well-formedness | `HANA-SYN-003` (`hana-xml.md` §5) |

The rows marked _no offline rule_ concern the catalog XML, which reaches the extension only as a SQL string literal.
