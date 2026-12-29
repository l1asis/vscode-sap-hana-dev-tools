# XML Procedures (`.procedure`) `[XSC]`

> Source: SAP HANA XS Advanced Migration Guide, "hdbtable"
> Source: https://github.com/SAP-archive/hana-shine/blob/main/Tutorials/SHINE-Procedures/README.md (SAP SHINE tutorial): § Procedures (the format is XML, `.hdbprocedure` replaced it in SPS 07)

No SAP guide prints the format. Everything below was asked on 2.0 SPS 08 (`connectivity/live-access.md` §6.2), and agrees with the `.procedure` files that this release brings along.

## 1. Metadata

| Attribute | Value |
| :--- | :--- |
| Suffix, language | `.procedure`, `xscprocedure` |
| Runtime | `[XSC]`, SAP HANA repository. `.hdbprocedure` replaces it from SPS 07 on, and in HDI (`HANA-MIG-013`) |
| HDI plug-in | none |
| Runtime objects | The procedure `"<schema>"."<package>/<name>"` in the schema of `<schema id>`, and the public synonym `"<package>::<name>"`. For a table type of a parameter the table type `"<schema>"."<package>/<name>/tabletype/<id>"`, and the public synonym `"<package>::<name>.<id>"` |
| Scope, checks | `text.xml.hana.procedure`; the checks of `grammars/hana-xml.md` §5 |

## 2. Structure

```ebnf
procedure    ::= "<UDE:Procedure" { attribute } ">"
                 { descriptions | metadata | origin | schema | definition | default_schema | parameter }
                 "</UDE:Procedure>" ;
schema       ::= "<schema" "id=" string "/>" ;
definition   ::= "<definition>" ( sqlscript_with_entities | "<![CDATA[" sqlscript "]]>" ) "</definition>" ;
default_schema ::= "<defaultSchema" "schemaName=" string "/>" ;
parameter    ::= "<parameters" "id=" string [ "paramType=" ( '"IN"' | '"OUT"' | '"INOUT"' ) ] ">" type "</parameters>" ;
type         ::= "<type" "xsi:type=" data_type "id=" sql_type [ "length=" integer ] "/>"
               | '<type xsi:type="DataTypes:TableDataType"' "id=" string ">" { column } [ schema ] "</type>" ;
column       ::= "<columns" "id=" string ">" "<datatypeSQL" "xsi:type=" data_type "id=" sql_type [ "length=" integer ] "/>" "</columns>" ;
```

| Prefix | Namespace |
| :--- | :--- |
| `UDE` | `http://www.sap.com/ndb/SQLCoreModelUDE.ecore` |
| `DataTypes` | `http://www.sap.com/ndb/SQLCoreModelDataTypes.ecore` |
| `xsi` | `http://www.w3.org/2001/XMLSchema-instance` |

| Attribute of the root | Values |
| :--- | :--- |
| `id` | Required. The name of the file without its suffix |
| `schemaVersion` | `1`. May be left out |
| `runWithInvokerPrivileges` | `true` (default): `SQL SECURITY INVOKER`. `false`: `DEFINER` |
| `accessMode` | `ReadOnly` (default), `ReadWrite` |
| `language` | The language of the body. SQLScript without it |

| Element | Content |
| :--- | :--- |
| `descriptions` | `defaultDescription` |
| `schema` | Required. `id` is the schema of the procedure |
| `definition` | The body (§3) |
| `defaultSchema` | `schemaName`, for names of the body without a schema |
| `parameters` | One element per parameter, before or after `definition`. `IN` without `paramType` |
| `type` of a table | `id` is its name, `columns` its columns, `schema` its schema |

`metadata` and `origin` are accepted, and an unknown attribute or an unknown value of an attribute is ignored. An unknown element is an error.

**Data types.** `xsi:type` is the family, `id` the SQL type. On 2.0 SPS 08 these work:

<!-- wording: facts -->
| `xsi:type` (with the prefix `DataTypes:`) | `id` |
| :--- | :--- |
| `IntegerSQLDataType` | `TINYINT`, `SMALLINT`, `INTEGER`, `BIGINT` |
| `CharacterStringSQLDataType`, with `length` | `CHAR`, `VARCHAR`, `NCHAR`, `NVARCHAR`, `ALPHANUM` |
| `BinaryStringSQLDataType`, with `length` | `BINARY`, `VARBINARY` |
| `BLOBSQLDataType`, `CLOBSQLDataType`, `NCLOBSQLDataType` | `BLOB`, `CLOB`, `NCLOB` |
| `TimeDateSQLDataType` | `DATE`, `TIME`, `TIMESTAMP` |

A character or binary type without `length` is refused, and so are `SECONDDATE` and `SHORTTEXT` with these families. The families of `DECIMAL`, `REAL` and `DOUBLE` are not known: `DecimalSQLDataType` and `ApproximateNumericSQLDataType` do not exist. No check reads the types.

## 3. Body

- The body is SQLScript from the declarations to `END`, without a header. `BEGIN` is required, the last `;` is not.
- Declarations may stand before `BEGIN`, and then have no `DECLARE`. With `DECLARE` they belong after `BEGIN`.
- As text, `<`, `>` and `&` are written as entities. In a CDATA section they stand for themselves.
- In a `ReadOnly` procedure a statement that changes data or objects is an error.
- The grammar highlights the body as SQLScript (`grammars/hana-xml.md` §4). The SQL checks do not read it.

## 4. Errors of the activation

| Code | Cause |
| :--- | :--- |
| 8100101 | No XML, or an unknown element |
| 8100102 | `id` is not the name of the file |
| 8100106 | No body |
| 8100112 | Unknown data type, or one without its `length` |
| 8100013 | The procedure cannot be created. The SQL error follows, e.g. 71000257 for a syntax error and 71000007 for a change in a `ReadOnly` procedure |

## 5. Examples

`COUNT_SHELVES.procedure`, valid:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<UDE:Procedure xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:DataTypes="http://www.sap.com/ndb/SQLCoreModelDataTypes.ecore" xmlns:UDE="http://www.sap.com/ndb/SQLCoreModelUDE.ecore" schemaVersion="1" id="COUNT_SHELVES" accessMode="ReadOnly">
  <descriptions defaultDescription="Shelves with room"/>
  <schema id="MYSCHEMA"/>
  <definition><![CDATA[BEGIN
  SELECT COUNT(*) INTO free_shelves FROM DUMMY WHERE 1 < :min_room; -- a comment
END;]]></definition>
  <parameters id="min_room">
    <type xsi:type="DataTypes:IntegerSQLDataType" id="INTEGER"/>
  </parameters>
  <parameters id="free_shelves" paramType="OUT">
    <type xsi:type="DataTypes:IntegerSQLDataType" id="INTEGER"/>
  </parameters>
</UDE:Procedure>
```

Not valid: the same content in `SHELVES.procedure` (8100102), or with an empty `<definition/>` (8100106).
