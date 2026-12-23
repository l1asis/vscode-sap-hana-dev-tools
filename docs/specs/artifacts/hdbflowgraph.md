# Flowgraphs (`.hdbflowgraph`)

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Flowgraph (.hdbflowgraph)" § Example Artifact Code
> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Flowgraphs (.hdbflowgraph)"
> Source: SAP HANA Smart Data Integration, Modeling Guide for SAP Web IDE and SAP Business Application Studio, "Data Source", "Data Target Options", "Procedure", "Lookup", "Table Comparison", "History Preserving"
> Source: SAP-archive/hana-xsa-live-reporting @ 36ab11604c83de20e87fd205149228422b066a35 (GitHub): its 35 `.hdbflowgraph` files

A flowgraph is an XML file that the graphical editors write. It moves and changes data between the objects of a schema. This spec covers the places that name objects. Grammar and well-formedness: `grammars/hana-xml.md`.

---

## 1. Metadata

| Attribute | Value |
| :--- | :--- |
| **Language ID** | `hdbflowgraph` |
| **Platforms** | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| **`.hdiconfig` plug-in** | `com.sap.hana.di.flowgraph` |
| **Root** | `flowgraph:ContainerNode`, namespace `http://www.sap.com/ndb/flowgraph/1.0` |

## 2. Nodes

<!-- wording: facts -->
```text
flowgraph:ContainerNode @xmi:id @name @runtimeBehavior
├── annotations @key @value                     (nested; layout, texts and options of the editor)
├── tableMappings @source @target               (xmi:id of an output and an input)
└── nodes @xmi:id @name @xsi:type               (0..n)
    ├── annotations @key @value
    ├── inputs @name                            (0..n)
    │   └── attributes @name @type              (a column)
    └── outputs @name                           (0..n)
        └── attributes @name @type
```

| `xsi:type` | Names an object in | Sources |
| :--- | :--- | :--- |
| `flowgraph:DataNode` | `catalogObjectName`: the name as it stands in the catalog, `<namespace>::<name>` or `<name>`, a CDS entity with its contexts (`<namespace>::<context>.<entity>`). `type` gives the kind: `DATABASE_TABLE`, `VIRTUAL_TABLE`, `TEMPLATE_TABLE` | both HDI References; 69 nodes of the SAP files |
| `flowgraph:ProcedureNode` | `procedureName`: a name without a namespace in the one SAP file that has a node | one node of the SAP files |
| `flowgraph:FilterNode` | none | SAP files |

- **Template table:** a flowgraph creates the table when it is deployed. The workspace may define it, too: each of the 35 template tables of the SAP files has an `.hdbtable`.
- **Names of the editor:** `name` of a node, an input or an output often repeats the name of the object. It is local to the file: the mappings use the `xmi:id`, and an expression names the input (`"Filter1_Input"."STATUS"`).

## 3. Places without a sure format

The rename leaves these as they are and names the file in a warning (`diagnostics/sql-intellisense.md` §8.10):

| Place | What is known |
| :--- | :--- |
| `value` of the annotations `__DP_READER_OPTIONS__` and `__DP_CDC_READER_OPTIONS__` of a virtual table | Escaped XML, whose `PropertyGroup` may have the name of the virtual table (7 of the 35 SAP files). No source says whether it has to match |
| Lookup node: `lookupTableName`, and the table again as a qualifier in `lookupCondition` | Third-party files only (tier 4). The guide describes the node, not its XML. An edit of one place alone breaks the condition |
| A node with `authoringSchemaName` `[XSC]`: `catalogObjectName` in that schema, or `procedureName` | Third-party files only (tier 4) |
| `resourceURI` `[XSC]`: the repository path of a view or a procedure | Third-party files only (tier 4) |
| The comparison table of a Table Comparison node, the history table and the key sequence of a data target | The guide describes them. No file with one was found |

## 4. Example

Our own example. Object names are invented.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<flowgraph:ContainerNode xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:flowgraph="http://www.sap.com/ndb/flowgraph/1.0" xmi:version="2.0" xmi:id="c0" name="FG_TILLS">
  <tableMappings xmi:id="m0" source="o0" target="i0"/>
  <nodes xmi:id="n0" name="VT_TILLS" xsi:type="flowgraph:DataNode" type="VIRTUAL_TABLE" catalogObjectName="retail::VT_TILLS">
    <outputs xmi:id="o0" name="VT_TILLS"/>
  </nodes>
  <nodes xmi:id="n1" name="TILLS" xsi:type="flowgraph:DataNode" type="DATABASE_TABLE" catalogObjectName="retail::TILLS">
    <inputs xmi:id="i0" name="TILLS"/>
  </nodes>
</flowgraph:ContainerNode>
```

After a rename of `retail::TILLS` to `retail::COUNTERS`, the second node has `name="TILLS"` and `catalogObjectName="retail::COUNTERS"`.
