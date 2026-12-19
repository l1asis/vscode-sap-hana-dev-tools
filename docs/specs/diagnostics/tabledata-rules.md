# Table Data Checks (`tabledata-rules.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespace:** `HANA-LINT-501` – `HANA-LINT-507`
> **Platforms:** `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/analyzer/tabledata.ts` (reading the imports, the rules), `src/analyzer/tabledata-source.ts` (data files: the first line, the header and the columns of a file, finding the file of a name), `src/sql/tabledata-intellisense.ts` (completion, hover, definition), `src/analyzer/schema-index.ts` (data files in the index, `workspace-index.md` §2.13)

The checks of an `.hdbtabledata` file against the workspace index (`workspace-index.md`). The format of the file is `artifacts/hdi-target-configs.md` §7. Each rule needs the index: without it (command line, tests without an index) none of them reports, except `HANA-LINT-507`, which reads the file alone.

---

## 1. Rules

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Table Data (.hdbtabledata)" § Imports, § source_data, § Import-Column Scenario, § import_settings, § column_mappings
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Table Data (.hdbtabledata)" § Imports, § column_mappings

| Rule ID | Severity | Trigger |
| :--- | :--- | :--- |
| `HANA-LINT-501` | `Error` | `target_table` names a synonym, a view or another object that is no table, or a table in another schema (§3.1). |
| `HANA-LINT-502` | `Warning` | No data file of the workspace folder has the name of `file_name` (§3.2). |
| `HANA-LINT-503` | `Error` | A key of `column_mappings`, an entry of `import_columns`, or a key of an `include_filter` or `exclude_filter` object is no column of the target table (§3.3). |
| `HANA-LINT-504` | `Error` | A mapping by header name without `"has_header": true`, or a name that the header of the data file does not have (§3.4). |
| `HANA-LINT-505` | `Error` | A mapping by column number below `1`, not a whole number, or past the last column of the data file (§3.5). |
| `HANA-LINT-506` | `Error` | An import without `column_mappings` whose data file has no header, or whose header has names that are no columns of the target table (§3.6). |
| `HANA-LINT-507` | `Error` | `import_settings` without `import_columns`, or `import_columns` outside `import_settings` (§3.7). |

**Common to all rules.** Target extension `.hdbtabledata` (language `hdbtabledata`). Category `lint`. Off with `hanasql.analyze.syntax` set to `false`, as the other `HANA-LINT` rules that read the index. They follow `hanasql.analyze.rules` and the suppression of an HDI JSON file (`rule-suppression.md`). They run on open documents and in workspace analysis, with the index of `workspace-index.md` §4.4. A file whose JSON does not parse gives what its recovered tree holds (`json-parser.ts`); the syntax rules report the rest (`HANA-SYN-010`, `011`).

**Unknown stays silent.** A rule reports only what the index makes certain. A target that the index does not hold, a table whose columns are not all known (`SchemaIndex.knowsEveryColumn`), a data file whose header is not known (§2.4): the rules that need them say nothing.

---

## 2. Shared Definitions

### 2.1 Imports

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Table Data (.hdbtabledata)" § Example Artifact Code, § is_collection_table

The root object's `imports` array; each object in it is one import. A value of another JSON type than the format gives (`artifacts/hdi-target-configs.md` §7) is ignored by these rules, as an absent key.

| Read | From |
| :--- | :--- |
| target | `target_table`, a string |
| data type | `source_data.data_type`: `CSV` (also when absent) or `PROPERTIES`, compared without letter case; any other value skips §3.2 – §3.6 for the import |
| file name | `source_data.file_name`, a string |
| header | `source_data.has_header` is `true` |
| dialect | `source_data.type_config`: `delimiter` (default `,`), `do_quote` (default `true`), `quote_character` (default `"`), `line_terminator` |
| mappings | `column_mappings`, an object |
| import columns | `import_settings.import_columns`, an array |
| filters | the objects of `import_settings.include_filter` and `import_settings.exclude_filter` |

An import with `"is_collection_table": true` fills a JSON collection: its mapping names the collection, not a column. §3.3 – §3.6 skip it.

### 2.2 Target table

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Table Data (.hdbtabledata)" § Imports, § Simplified Key-Value Table Data (.properties and .tags)

The value of `target_table` is a run-time name, as the catalog writes it: `<namespace>::<name>` or `<name>`, case-sensitive, without quotes (`demo.sales::ORDERS`, `PurchaseOrder.Header` for a CDS entity). It is looked up as the reference `{ name: <value> }` (`workspace-index.md` §3.2), without synonyms.

- **Schema.** A value that holds a `"` is read as a SQL reference (`"SALES"."demo::ORDERS"`, `"SALES".ORDERS`): quoted parts as written, bare ones upper-cased. With two parts or more, the part before the last names a schema (a third part, the database, is ignored as in `workspace-index.md` §3.2).
- **Matches.** Of the objects that the reference matches, those of the workspace folder of the `.hdbtabledata` file count; when it has none, all of them. The target is a table when one of them is a `table`. It is the first such table in file order.
- **Not looked up:** an empty value, and one that starts with `#` (`#BIMC_DESCRIPTIONS` of a `.properties` file names an internal table).

### 2.3 Data file

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Table Data (.hdbtabledata)" § source_data, § Plug-in Configuration

`file_name` is the run-time name of a deployed data file, `[<namespace>::]<path>`: `demo.sales.data::orders.csv`, `orders.csv`, `loads/orders.csv`. The name space comes from the `.hdinamespace` files of the container, which the index does not read. So the name is matched against the files that the index holds by their path:

1. **Data files** are the files of the workspace whose name ends in `.csv`, `.properties` or `.tags`, in any letter case (`workspace-index.md` §2.13).
2. **Candidates:** the data files of the workspace folder of the `.hdbtabledata` file whose path ends with `<path>`, part by part (`loads/orders.csv` is the end of `db/src/loads/orders.csv`, not of `db/src/myloads/orders.csv`). Letter case counts.
3. **The file of the name** (for §2.4) is the first that fits, in this order:
   - the candidate at `<path>` from the folder of the `.hdbtabledata` file;
   - when the name has a namespace: the one candidate whose folders, before `<path>`, end with the most of the namespace's last dot-separated parts (`demo.sales.data::orders.csv` and `db/src/data/orders.csv`: one part). Two candidates with the same count, or none with a part, give no file;
   - the one candidate, when there is one.

   Several candidates without a winner give no file of the name: §3.2 is content, and the rules that read the header stay silent.

A `.hdbtabledata` file outside the workspace folders, or in one that the index holds no file of, has no candidates. It is not checked by §3.2.

### 2.4 Header and columns of a data file

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Table Data (.hdbtabledata)" § source_data (Configuration Type Attributes for the Data Type CSV), § Simplified Key-Value Table Data (.properties and .tags)

The index keeps the **first line** of a data file: the text up to the first `\r` or `\n`, without a leading UTF-8 byte order mark, at most 65,536 characters. A file without a line end in its first 65,536 characters has no known first line, and neither does a file of more than 5 MiB, which the index does not read (`workspace-index.md` §2.13).

**CSV.** The first line splits into fields at the delimiter. With `do_quote`, a field that starts with the quote character runs to the next quote character that is not doubled, and a doubled one stands for one; the text up to the next delimiter after it belongs to the field. Field names are compared with the white space at their ends removed. The line is not known, and the rules that read it stay silent, when:

- the delimiter or the quote character is not one character, or they are the same;
- `line_terminator` is set and is none of `\n`, `\r`, `\r\n`: the first record may end before the first line does;
- a quoted field is not closed on the line: the record goes on.

| What | Value |
| :--- | :--- |
| the **columns** of the file | the number of fields of the first line, header or data; `0` for an empty file |
| the **header** | with `"has_header": true`: the fields of the first line; without it there is none |

**PROPERTIES.** A `.properties` or `.tags` file maps one entry, `<key>=<value>`, to two columns: `1` is the key and `2` the value. It has no header. When the import or the file has a `multi_key_separator`, the key splits into a number of parts that the rules do not know, and the number of columns is not known.

---

## 3. Rule Details

### 3.1 `HANA-LINT-501` – target is no table of the container

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Table Data (.hdbtabledata)" § Imports

- **Trigger:** the value names a schema (§2.2), or the index holds objects of the name and none of the counted ones is a `table`.
- **Span:** the string value of `target_table`, quotes included.
- **Messages:**

| Case | Message |
| :--- | :--- |
| schema | `Table data goes into a table of its own container: "<value>" names the schema "<schema>".` |
| synonym | `"<value>" is a synonym. Table data needs the table of the container itself.` With a target that the index holds: `"<value>" is a synonym of "<target>". Table data needs the table of the container itself.` |
| view, table type, procedure, function, library, sequence | `"<value>" is a <kind>, not a table. Table data goes into a table of the container.` (`view`, `table type`, `procedure`, `function`, `library`, `sequence`) |

- **QuickFix:** a synonym whose target is a table of the index without a schema: `Use the table "<target>"`, which writes the target's run-time name as the value.

Before:

```jsonc
{ "format_version": 1, "imports": [{ "target_table": "shop::PRODUCTS_SYN", "source_data": { "data_type": "CSV", "file_name": "products.csv" } }] }
```

After:

```jsonc
{ "format_version": 1, "imports": [{ "target_table": "shop::PRODUCTS", "source_data": { "data_type": "CSV", "file_name": "products.csv" } }] }
```

### 3.2 `HANA-LINT-502` – data file not found

- **Trigger:** `file_name` is a string that is not empty, §2.3 finds no candidate, and the index is **complete**: its last build read every file of the workspace (`workspace-index.md` §4.1). Before a build ends, and after one that reached the file limit, the rule is silent: a file that the index has not read yet is no missing file.
- **Span:** the string value of `file_name`, quotes included.
- **Message:** `No data file "<path>" in the workspace folder. The file must be deployed with the container.` When a data file of the workspace folder has the path in another letter case: `No data file "<path>" in the workspace folder; "<found>" differs in letter case.`, with `<found>` its path from the folder of the `.hdbtabledata` file when it is below it, else its path in the workspace folder.
- **QuickFix:** with one data file of another letter case, `Change to "<name>"`, which writes the file name with the letter case of the file into the value; the namespace stays.

Before (`db/src/data/Orders.csv` exists):

```jsonc
{ "format_version": 1, "imports": [{ "target_table": "ORDERS", "source_data": { "data_type": "CSV", "file_name": "orders.csv" } }] }
```

After:

```jsonc
{ "format_version": 1, "imports": [{ "target_table": "ORDERS", "source_data": { "data_type": "CSV", "file_name": "Orders.csv" } }] }
```

### 3.3 `HANA-LINT-503` – no column of the target table

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Table Data (.hdbtabledata)" § import_settings, § [in|ex]clude_filter, § column_mappings, § Key-Reservation Import Scenario

- **Trigger:** the target is a table of the index (§2.2) whose columns are all known, and one of these names is none of its columns (compared exactly; a column of a CDS entity has its name as the index gives it, `workspace-index.md` §3.7):
  - a key of `column_mappings`;
  - a string of `import_columns`;
  - a key of an object of `include_filter` or `exclude_filter`. These are the key columns of the key-reservation scenario: the deployer deletes and reserves rows by them.
- **Span:** the key or the string, quotes included.
- **Message:** `Table "<target>" has no column "<name>".`, then `Did you mean "<column>"?` when one column is close (below), after a space.
- **QuickFix:** `Change to "<column>"` for the close column, preferred. A column is close when it is the same name in another letter case, or when the names are close by the distance of the type name rule (`type-rules.md` §14.3: names of 5 characters or more, the same first character or the first two swapped, at most `1` edit when the shorter has up to 5 characters and `2` otherwise, letter case ignored). With several close columns, the nearest; a tie gives none.

Before (`ORDERS` has `ORDER_ID`, `AMOUNT`):

```jsonc
"column_mappings": { "ORDER_ID": 1, "AMOUNTS": 2 }
```

After:

```jsonc
"column_mappings": { "ORDER_ID": 1, "AMOUNT": 2 }
```

### 3.4 `HANA-LINT-504` – mapping by header name

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Table Data (.hdbtabledata)" § column_mappings (Supported Table-Import Column Mappings, Supported Column Mappings Functions)

A **header name** is the string value of a `column_mappings` entry, and the string `column_name` parameter of a function mapping (`decodeBase16`, `decodeBase64`, and any other function).

- **Trigger:**
  - the import has no `"has_header": true`; for a `PROPERTIES` source, which has no header, always;
  - otherwise, the header of the file of the name is known (§2.3, §2.4) and has no field of this name, without white space at its ends.
- **Span:** the string, quotes included.
- **Messages:** `"<name>" maps a column by its header name, but the data file has no header. Set "has_header": true or map by column number.`; for `PROPERTIES`: `"<name>" maps a column by its header name, but a properties file has no header. Map by column number: 1 is the key, 2 the value.`; for a missing name: `The header of "<path>" has no column "<name>".`, then `Did you mean "<field>"?` for a close field (§3.3), after a space.
- **QuickFix:** `Change to "<field>"` for a close field, preferred.

### 3.5 `HANA-LINT-505` – mapping by column number

- **Trigger:** a number value of a `column_mappings` entry, or the number `column_number` parameter of a function mapping, that is:
  - below `1` or not a whole number;
  - greater than the columns of the file of the name (§2.4), when they are known and not `0`.
- **Span:** the number.
- **Messages:** `Column numbers of a data file start at 1.`; `Column <n> is past the last column of "<path>", which has <count> columns.` (`1 column` for one).

Before (`orders.csv` has three columns):

```jsonc
"column_mappings": { "ORDER_ID": 1, "AMOUNT": 4 }
```

### 3.6 `HANA-LINT-506` – import without `column_mappings`

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Table Data (.hdbtabledata)" § column_mappings (the note on leaving the object out)

Without `column_mappings`, the deployer maps the header fields to the columns of the same name, which only works with a header whose names are columns of the table.

- **Trigger:** the import has a `source_data` object and no `column_mappings` key, and:
  - it has no `"has_header": true`, or its source is `PROPERTIES`; or
  - the target is a table whose columns are all known, the header of the file of the name is known, and fields of it, without white space at their ends, are no columns of the table.
- **Span:** the `has_header` entry when there is one, else the `source_data` key.
- **Messages:** `Without column_mappings, the data file needs a header whose names are columns of the table. Set "has_header": true or add column_mappings.`; for `PROPERTIES`: `A properties file has no header: add column_mappings.`; for fields: `Without column_mappings, every header field must be a column of "<target>": "<field>", "<field>" are not.` (`"<field>" is not.` for one, at most 5 names, then `and <n> more`).

### 3.7 `HANA-LINT-507` – `import_settings` without `import_columns`

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Table Data (.hdbtabledata)" § Import-Column Scenario, § import_settings, § import_columns

The import-column scenario needs both: `import_settings` and the `import_columns` list inside it. This rule reads the file alone.

- **Trigger:** an import with an `import_settings` object without an `import_columns` key; an `import_columns` key in the import object itself, next to `import_settings` rather than inside it.
- **Span:** the `import_settings` key; the misplaced `import_columns` key.
- **Messages:** `import_settings needs import_columns: the columns of the target table that the import fills.`; `import_columns belongs inside import_settings.`
- **QuickFix:** for a misplaced `import_columns` and an `import_settings` object without one: `Move import_columns into import_settings`, which removes the entry and adds it to the object (`buildJsonInsertPropertyEdit`). Without an `import_settings` object, `Put import_columns into import_settings`, which wraps the entry: `"import_settings": { "import_columns": [...] }`.

Before:

```jsonc
{ "target_table": "ORDERS", "import_columns": ["ORDER_ID", "AMOUNT"], "import_settings": { "include_filter": [] } }
```

After:

```jsonc
{ "target_table": "ORDERS", "import_settings": { "include_filter": [], "import_columns": ["ORDER_ID", "AMOUNT"] } }
```

---

## 4. IntelliSense

Gated by `hanasql.sql.enableIntelliSense` and `hanasql.sql.workspaceIndex` (`workspace-index.md` §6), in `.hdbtabledata` documents. A position is inside a string of the JSON tree, between its quotes, or on a key.

| Place | Completion | Hover | Go to Definition |
| :--- | :--- | :--- | :--- |
| the value of `target_table` | the tables of the index, as run-time names (`fullNameOf`), those of the workspace folder first | the object card of the object it names (`workspace-index.md` §6.4) | the objects it names, as §6.6 |
| a key of `column_mappings` | the columns of the target (below) that no other key of the object names | the column card | the column, or the object when the column has no place in its file |
| a string of `import_columns` | the columns that no other string of the list names | the same | the same |
| a key of an object of `include_filter` or `exclude_filter` | the columns that no other key of the object names | the same | the same |

**Columns of the target.** The target of §2.2, also when it is a synonym that the index resolves (`SchemaIndex.resolve`) or a view, so that the cards help to find the table. A completion item has the column's name as label and insert text, its type as detail and the column card as documentation; it replaces the text between the quotes. A key is offered only while the cursor is in a string: an object key needs its quotes, and VS Code adds the closing one.

Find All References and Rename of a column read these places, and the header of a data file that an import without `column_mappings` maps by name: `sql-intellisense.md` §8.10 (columns).

---

## 5. Re-analysis

An open `.hdbtabledata` document is analyzed again when the index announces a name it reads (`workspace-index.md` §4.4): the name of `target_table` after its last `::`, and the last path part of each `file_name` after its last `::`. A data file announces its file name when it appears, goes or its first line changes (`workspace-index.md` §2.13). When the index becomes complete or stops being complete, it announces the name `*` (§3.2), which every `.hdbtabledata` document reads.

---

## 6. Out of Scope

- Data values against the types of the columns: a CSV reader for the dialects and delimiters of the file, and the records after the first line.
- The run-time names of data files from `.hdinamespace` (§2.3), and whether `.hdiconfig` maps the suffix of the data file to a table data plug-in.
- The `!tabledata` header of a `.properties` or `.tags` file, which names its own target and mappings.
- `.hdbti` of XS Classic, with other keys.
- Function names and their parameters other than `column_name` and `column_number`; `include_filter` values; `type_config` values.
- Whether every column without a default is filled; whether the key columns of the table are filled.

---

## 7. Tests

`test/tabledata-rules.test.ts`, without VS Code, with a `SchemaIndex` built from file contents:

- `HANA-LINT-501`: a table (silent), a view, a synonym with and without a known target and its QuickFix, a table type, a schema in the value, an unknown name (silent), a name that a table of the workspace folder and a view of another folder have (silent), `#BIMC_DESCRIPTIONS` (silent).
- `HANA-LINT-502`: next to the file, in a sub-folder, with a namespace, in another folder of the workspace folder, another letter case with its QuickFix, a missing file, a file in another workspace folder, an index that is not complete (a file that the index has not read yet), an index that holds no file of the workspace folder.
- `HANA-LINT-503`: each place, a CDS entity with association columns, a table known in part (silent), an unknown target (silent), a collection table (silent), the close-name QuickFix.
- `HANA-LINT-504`: without `has_header`, with a header that has and lacks the name, a quoted header, another delimiter, a `PROPERTIES` source, a `column_name` parameter, two candidates (silent), a first line that is not known (silent).
- `HANA-LINT-505`: `0`, `1.5`, past the end with a header and without, a `PROPERTIES` source with and without `multi_key_separator`, an empty file (silent).
- `HANA-LINT-506`: without `has_header`, a `PROPERTIES` source, a header with names that are columns (silent) and with names that are not, more than 5 names.
- `HANA-LINT-507`: each trigger, the QuickFixes, a file without an index.
- The first line, header and columns of §2.4 for each dialect setting and the cases that are not known; the data file content of the index and the names it announces; `indexNames` of an `.hdbtabledata` document.
- §4: completion, hover and definition in each place, the target through a synonym, no index, a position outside the places.
- The samples: `samples/` holds an `.hdbtabledata` with its table and CSV file, and no finding.

`test/host/workspace-index.test.ts`, in VS Code: an open `.hdbtabledata` whose data file is created, changed and deleted on disk, with its folder.

`samples/broken/tabledata/`: one finding of each rule, with its QuickFixes (`samples/broken/README.md`).
