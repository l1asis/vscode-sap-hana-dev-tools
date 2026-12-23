# HDI Build Plug-in Mapping Checks (`hdi-config-rules.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespace:** `HANA-LINT-601` – `HANA-LINT-603`
> **Platforms:** `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/analyzer/hdi-plugins.ts` (suffix → build plug-in table), `src/analyzer/hdi-config.ts` (reading a `.hdiconfig`, the rules, the QuickFix edits), `src/analyzer/schema-index.ts` (`.hdiconfig` files in the index, `workspace-index.md` §2.15)

The format of the file is `artifacts/hdiconfig.md`; the suffix → plug-in table is `artifacts/artifact-registry.md` §2 and §3.

---

## 1. Rules

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "SAP HANA Deployment Infrastructure in the Cloud", "SAP HDI Container Configuration File Syntax" § file_suffixes, § plugin_name, § plugin_version (optional)
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "SAP HANA Deployment Infrastructure", "SAP HDI Container Configuration File Syntax" § file_suffixes

| Rule ID | Severity | Reported in | Trigger |
| :--- | :--- | :--- | :--- |
| `HANA-LINT-601` | `Warning` | a design-time file | The governing `.hdiconfig` (§2.1) does not map the suffix of the file (§3.1). |
| `HANA-LINT-602` | `Warning` | `.hdiconfig` | An entry of `file_suffixes` maps a known suffix to a build plug-in that does not belong to it (§3.2). |
| `HANA-LINT-603` | `Warning` | `.hdiconfig` | An entry maps an `hdb*` suffix to its build plug-in, and no target platform has that plug-in (§3.3). |

**Common to all rules.** Category `lint`. Off with `hanasql.analyze.syntax` set to `false`, and when the target platform set (`sql-intellisense.md` §11) is `xsc` alone. They follow `hanasql.analyze.rules` and `rule-suppression.md`. They run on open documents and in workspace analysis. `HANA-LINT-602` and `603` read the file alone.

**Severity.** A warning, not an error: a suffix can be left out of a deployment on purpose.

---

## 2. Shared Definitions

### 2.1 Governing `.hdiconfig`

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "SAP HANA Deployment Infrastructure in the Cloud"

The rules of a `.hdiconfig` apply to its folder and everything below it, down to a subfolder with a `.hdiconfig` of its own. A nested file therefore replaces the mapping for its folder; the entries of the two files are not merged. It expands the mapping by listing more suffixes and restricts it by listing fewer.

The **governing file** of a design-time file is the nearest `.hdiconfig` in its folder or a folder above it, inside the same workspace folder. Only a file named exactly `.hdiconfig` (in any letter case) counts.

**Module root.** The topmost `.hdiconfig` marks the module: a file without one at or above it is in no known HDI module and is never reported. XS Classic packages, SQL scripts and modules without any `.hdiconfig` stay silent. `mta.yaml` is not read: a `db` module folder without a `.hdiconfig` has no mapping to compare with, and one with it needs no other marker.

### 2.2 Mapped suffixes

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "SAP HDI Container Configuration File Syntax" § file_suffixes

- The keys of `file_suffixes`, without a leading `.`, compared without letter case.
- The key `*` binds every suffix that the file does not list. A file with it leaves no suffix unmapped.
- A mapping is **unknown**, and `HANA-LINT-601` silent, when the governing file does not parse without errors, has no `file_suffixes` object, or was not read (binary or more than 5 MiB). `"file_suffixes": {}` is known and maps nothing.

### 2.3 Plug-in of a suffix

`HDI_SUFFIX_PLUGINS` holds every suffix of `artifact-registry.md` §2 and §3 whose plug-in is a `com.sap.hana.di.*` id, with the platforms `[XSA]` `[HDI]` `[CLOUD]` of its row. `test/hdi-config-rules.test.ts` compares the two. Other plug-ins accepted by `HANA-LINT-602`:

| Suffix | Also accepted | Source |
| :--- | :--- | :--- |
| every suffix | `com.sap.hana.di.copyonly` | SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "SAP HDI Container Configuration File Syntax" § file_suffixes |
| `hdbtabledata` | `com.sap.hana.di.tabledata.properties` (key-value table data) | SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Table Data (.hdbtabledata)" § Plug-in Configuration |
| `hdbroleconfig` | `com.sap.hana.di.roleconfig` | SAP HANA Cloud, SAP HANA Database Developer Guide for Cloud Foundry Multitarget Applications (SAP Business App Studio), "HDI Design-Time Resources and Build Plug-ins" |

---

## 3. Rule Details

### 3.1 `HANA-LINT-601` Suffix Without a Build Plug-in

- **Reported:** on the first line of the file, as `HANA-MIG-013`.
- **Suffix:** the last suffix of the file name. Only a suffix of §2.3 is checked. Files the HDI Deployer reads itself (`.hdbgrants`, `.hdbrevokes`, `.hdiignore`, ...), `.sql`, `.hdiconfig`, `.hdinamespace`, and XS Classic suffixes without a build plug-in (`HANA-MIG-*` rules) are not.
- **Languages:** the analyzer languages. `.csv`, `.properties`, `.tags`, `.txt` and `.jar` files get no diagnostics of this extension.
- **Index:** needs a complete workspace index (`workspace-index.md` §4.1), since a missing nested file would change the result. A file in a folder that the index leaves out (`node_modules`, `gen`, other exclusions) is not checked: its own `.hdiconfig` may be left out, too.
- **Message:** ``No build plug-in for '.hdbview': db/src/.hdiconfig does not map the suffix, so the file cannot be deployed.`` When no target platform has the plug-in, `` com.sap.hana.di.cds is not available on SAP HANA Cloud.`` (or `` ... is available on SAP HANA Cloud only.``) follows and there is no QuickFix.
- **QuickFix** (preferred): `Map "hdbview" to com.sap.hana.di.view in db/src/.hdiconfig`. It edits the governing file, not the reported one:

| Aspect | Rule |
| :--- | :--- |
| Place | After the last entry of `file_suffixes`, behind a comment on the same line. |
| Layout | An object with a line break: the entry on its own line, indented as the last entry. Otherwise ` ` on the same line. An empty object gets one line per brace. The line break is that of the file. |
| `plugin_version` | Left out when the root object has `plugin_version`, or when an entry has none. When there is no root version and every entry (at least one) has its own, the new entry gets the most frequent one; of several, the last. |

### 3.2 `HANA-LINT-602` Build Plug-in of Another Suffix

- **Reported:** on the value of `plugin_name`.
- **`hdb*` suffixes:** any name but those of §2.3.
- **`csv`, `properties`, `tags`, `txt`, `jar`:** projects bind generic suffixes to several plug-ins, so only a `com.sap.hana.di.*` name that no build plug-in has is reported.
- **Not checked:** suffixes outside §2.3, `*`, a value that is no string.
- **Message:** ``The build plug-in of "hdbview" is com.sap.hana.di.view, not com.sap.hana.di.table.``
- **QuickFix** (preferred): `Change to com.sap.hana.di.view`.

### 3.3 `HANA-LINT-603` Build Plug-in Missing on the Target Platforms

- **Reported:** on the value of `plugin_name`, when it is the plug-in of an `hdb*` suffix and no platform of the target set has it: `hdbcds` with `["cloud"]`, `hdbcollectionindex` with `["hdi"]`. A set with both platforms reports nothing.
- **Message:** ``com.sap.hana.di.cds is not available on SAP HANA Cloud.`` or ``com.sap.hana.di.collection.index is available on SAP HANA Cloud only.``
- **QuickFix:** none.

---

## 4. Updates

A change of a `.hdiconfig`, also an unsaved one, announces the name `.hdiconfig` (`workspace-index.md` §4.4). Every file with a suffix of §2.3 reads that name and `*` (the index becomes complete), so open documents and workspace results follow.

---

## 5. Out of Scope

- `cfg/` folders without a `.hdiconfig` next to a `src/` folder that has one.
- `.hdiignore` and the include and exclude filters of the HDI Deployer.
- The value of `plugin_version` and `minimum_feature_version`.

---

## 6. Tests

`test/hdi-config-rules.test.ts`: the table against the registry; root and nested files, expansion and restriction; `*`; files outside a module, a module without any `.hdiconfig`, excluded folders, an incomplete index; unknown mappings; the QuickFix with a root version, with entry versions, on one line, in an empty object, behind a comment and with `\r\n`; `602` and `603` with their exceptions; the names that a change announces. `test/host/workspace-index.test.ts`: the QuickFix edits the `.hdiconfig` and the diagnostic goes away.
