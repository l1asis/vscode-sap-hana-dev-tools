# `.hdiconfig` HDI Container Configuration Specification

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Table Data Properties (.properties)" … "Virtual Packages (.hdbvirtualpackage)"
> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "SAP HDI Artifact Types and Build Plug-ins Reference"
> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Application Time-Period Tables (.hdbapplicationtime)" … "Virtual Tables (.hdbvirtualtable and .hdbvirtualtableconfig)" (one topic per artifact type, each names its build plug-in)
> Source: SAP HANA Cloud Migration Guide, "HDI BUILD PLUG-IN", "Manually Migrate an SAP CAP Application to SAP HANA Cloud" § Procedure

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "SAP HANA Deployment Infrastructure in the Cloud", "SAP HDI Container Configuration File Syntax" § file_suffixes, § plugin_version (optional)

---

## Metadata

| Attribute | Value |
| :--- | :--- |
| **File Extension / Name** | `.hdiconfig` |
| **TextMate `scopeName`** | `source.hdiconfig` |
| **Grammar File** | `syntaxes/hdiconfig.tmLanguage.json` |
| **Target Platforms** | `[XSA]` `[HDI]` `[CLOUD]` |

---

## Structural Format

- **JSON / JSONC object** containing container-wide HDI build plug-in mappings (`file_suffixes`) keyed by design-time file suffix (without leading `.`).

```ebnf
hdiconfig       ::= "{" [ ConfigProps ] "}" ;
ConfigProps     ::= ConfigProp { "," ConfigProp } ;
ConfigProp      ::= ( '"plugin_version"' ":" StringLiteral )
                  | ( '"minimum_feature_version"' ":" StringLiteral )
                  | ( '"file_suffixes"' ":" "{" [ SuffixEntries ] "}" ) ;
SuffixEntries   ::= SuffixEntry { "," SuffixEntry } ;
SuffixEntry     ::= StringLiteral ":" "{"
                      '"plugin_name"' ":" StringLiteral
                      { "," ( '"plugin_version"' ":" StringLiteral ) }
                    "}" ;
```

---

## Property & Suffix Key Schema

### Container Properties (`support.type.property-name.json.hdiconfig`)

| Key | Type | Platform | Description |
| :--- | :--- | :--- | :--- |
| `plugin_version` | `string` | `[XSA]` `[HDI]` `[CLOUD]` | Minimum version of the build plug-ins (e.g. `"2.0.30.0"`, `"4.0.0.0"`): in the root object for all of them, in an entry of `file_suffixes` for that one. The entry wins. Optional in both. |
| `minimum_feature_version` | `string` | `[CLOUD]` | Minimum SAP HDI feature version required for build plug-ins. |
| `file_suffixes` | `object` | `[XSA]` `[HDI]` `[CLOUD]` | Map of file extension suffix (without `.`) to `{ "plugin_name": ... }`. |
| `plugin_name` | `string` | `[XSA]` `[HDI]` `[CLOUD]` | Fully-qualified HDI build plug-in identifier (e.g. `"com.sap.hana.di.table"`). |

### Scope and Mapping Rules

| Aspect | Rule |
| :--- | :--- |
| Default | None: HDI deploys a file only when a `.hdiconfig` maps its suffix. |
| Folder | The file applies to its folder and all subfolders, down to a subfolder with a `.hdiconfig` of its own, which replaces the mapping there (no merge). |
| `"*"` | A key of `file_suffixes` that binds every suffix the file does not list, for example to `com.sap.hana.di.copyonly`. |
| `hdi*` suffixes | Reserved (`.hdiconfig`, `.hdinamespace`); they cannot be mapped. |

**Checks:** `diagnostics/hdi-config-rules.md`: a design-time file whose suffix is not mapped (`HANA-LINT-601`), a build plug-in of another suffix (`HANA-LINT-602`), a build plug-in that the target platforms do not have (`HANA-LINT-603`).

### Non-`hdb*` Suffix Keys in `file_suffixes` (`entity.name.type.hdiconfig`)

> Note: Generic extensions `.properties`, `.csv`, `.txt`, `.jar`, `.hdbtabledataprops`, and `.hdbtabledatatags` are **not** registered as global VS Code file associations to avoid hijacking standard non-HANA files; inside `.hdiconfig`, `"properties"` and `"tags"` (along with `"csv"`, `"txt"`, `"jar"`, and `"hdb[a-z]+"`) are highlighted as valid HDI plug-in suffix keys (`entity.name.type.hdiconfig`).

| Suffix Key | Build Plug-in (`plugin_name`) | Platform | Notes |
| :--- | :--- | :--- | :--- |
| `"properties"` | `com.sap.hana.di.tabledata.properties` | `[XSA]` `[HDI]` `[CLOUD]` | Key-value language/translatable properties companion to `.hdbtabledata` |
| `"tags"` | `com.sap.hana.di.tabledata.properties` | `[XSA]` `[HDI]` `[CLOUD]` | Tag-style metadata companion to `.hdbtabledata` |
| `"csv"` | `com.sap.hana.di.tabledata.source` | `[XSA]` `[HDI]` `[CLOUD]` | CSV source payload imported by `.hdbtabledata` |
| `"txt"` | `com.sap.hana.di.copyonly` | `[XSA]` `[HDI]` `[CLOUD]` | Arbitrary design-time resource, deployed as a plain file without a database object (C1 in `artifact-registry.md`) |
| `"jar"` | `com.sap.hana.di.virtualfunctionpackage.hadoop` | `[XSA]` | Deprecated Hadoop JAR plug-in suffix |
| `"hdbcollectionindex"` | `com.sap.hana.di.collection.index` | `[CLOUD]` | Document Store collection hash index (HDI Cloud 1006+) |
| `"hdbcollectionadjindex"` | `com.sap.hana.di.collection.adjacency_index` | `[CLOUD]` | Document Store collection adjacency index (HDI Cloud 1006+) |
| `"hdbfabricvirtualtable"` | `com.sap.hana.di.sharedreplica` | `[CLOUD]` | Fabric virtual table shared replica (`plugin_version`: `"4.0.0.0"`) |
| `"hdbvirtualpackagehadoop"` | `com.sap.hana.di.virtualpackage.hadoop` | `[XSA]` | Virtual package Hadoop JAR resource |
| `"hdbvirtualpackagesparksql"` | `com.sap.hana.di.virtualpackage.sparksql` | `[XSA]` | Virtual package SparkSQL resource |
| `"hdbmrjob"` | `com.sap.hana.di.virtualfunctionpackage.hadoop` | `[XSA]` | Deprecated Hadoop MapReduce job (also `"hdbhadoopmrjob"`) |
| `"hdbmigrationtable"` | `com.sap.hana.di.table.migration` | `[XSA]` `[HDI]` `[CLOUD]` | Migration table (`.hdbmigrationtable`). Not `com.sap.hana.di.migrationtable`. |

The complete suffix → plug-in list, including every `hdb*` suffix, is `docs/specs/artifacts/artifact-registry.md` §2 and §3. `.hdiconfig` completion offers exactly the plug-ins listed there (`HDI_PLUGIN_VALUES`).

---

## Valid Example

```jsonc
{
  "plugin_version": "4.0.0.0",
  "file_suffixes": {
    "tags": { "plugin_name": "com.sap.hana.di.tabledata.properties" },
    "hdbcollectionadjindex": { "plugin_name": "com.sap.hana.di.collection.adjacency_index" },
    "properties": { "plugin_name": "com.sap.hana.di.tabledata.properties" },
    "hdbfabricvirtualtable": {
      "plugin_name": "com.sap.hana.di.sharedreplica",
      "plugin_version": "4.0.0.0"
    },
    "hdbcollectionindex": { "plugin_name": "com.sap.hana.di.collection.index" },
    "hdbcollection": { "plugin_name": "com.sap.hana.di.collection" }
  }
}
```
