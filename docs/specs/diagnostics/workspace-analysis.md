# Workspace Analysis (`workspace-analysis.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Applies to:** every analyzer language of `src/analyzer/dispatch.ts` (`ANALYZER_LANGUAGES`)
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/analyzer/workspace-files.ts` (language mapping, exclusion globs, file discovery), `src/analyzer/workspace-analysis.ts` (one file, the options key, the names a file reads from the index), `src/analyzer/workspace-summary.ts` (positions, summary text), `src/analyzer/workspace-node-fs.ts` (Node.js directory reader), `src/analyzer/vscode-workspace.ts` (commands, workspace results, watcher, summary channel), `src/analyzer/vscode-provider.ts` (shared options and diagnostic collection)

The analyzer normally runs on open documents only (`rule-suppression.md` §1). Workspace analysis runs the same `analyzeDocument` over the files of the open folders and keeps the results in the Problems panel. The pure modules import no `vscode` API, so a command-line analyzer can reuse them.

---

## 1. Commands

| Command | Title | Argument | Effect |
| :--- | :--- | :--- | :--- |
| `hanasql.analyzeWorkspace` | `SAP HANA: Analyze Workspace` | — | Discovers the files of every workspace folder (§2), analyzes them (§3), replaces the previous workspace results (§4), writes the summary (§6). |
| `hanasql.analyzeFolder` | `SAP HANA: Analyze Folder` | folder `Uri` | The same for one folder. Explorer context menu of a folder (`explorerResourceIsFolder`) only; hidden from the Command Palette. Without a `Uri` it runs `hanasql.analyzeWorkspace`. |
| `hanasql.clearWorkspaceDiagnostics` | `SAP HANA: Clear Workspace Diagnostics` | — | Cancels a running analysis and drops every workspace result (§4). |

- **Roots:** Analyze Workspace walks every workspace folder, in the order of the folder list. Analyze Folder walks only its folder, which must lie inside a workspace folder; paths and exclusion globs (§2.3) stay relative to that workspace folder, and the chosen folder itself is read even when an exclusion matches it. A folder outside every workspace folder gives the message `Analyze Workspace works on folders of the open workspace.`
- **No folder open:** the message `Open a folder to analyze its SAP HANA files.` and nothing else.
- **`hanasql.analyze.enable` is `false`:** the message `SAP HANA analysis is turned off (hanasql.analyze.enable).` and nothing else.
- **Running again** while an analysis runs cancels the running one as its Cancel button does (§4), and the new run starts from discovery.

### 1.1 Files of another command

A command that deploys files analyzes them first (`connectivity/hdi-deployment.md` §4.1), with the rules of §3 and without a limit or a summary. An open document is analyzed at once, without the pause after a change. The result of a closed file is kept as a workspace result (§4) only when it has a finding of the severity `error`, or when there was one before. With `hanasql.analyze.enable` set to `false`, nothing is analyzed and the command goes on.

---

## 2. File Discovery

### 2.1 Walk

| Aspect | Rule |
| :--- | :--- |
| Order | Depth-first from each root, entries of one folder sorted by name (code point order) with files and folders interleaved. The order is the same on every platform, so the file limit (§2.4) keeps the same files. |
| Paths | Relative to the workspace folder, `/` separated, no leading `/`. The relative path of a URI (an Explorer folder, a watcher event, an open document) is found by comparing URI paths, with a Windows drive letter matching in either case: a folder opened as `C:\proj` has the URI path `/C:/proj`, while VS Code reports the files in it as `/c:/proj/...`. |
| Symbolic links | A link to a file is analyzed like a file. A link to a folder is not followed (no cycles, no files outside the folder). |
| Unreadable folder | Skipped without a message. |
| Cancellation | Checked before each folder is read. |

### 2.2 Language of a File

`createLanguageIndex(contributions, { analyzerLanguages, associations })` maps a relative path to a language ID, the way VS Code assigns a language when the file opens:

1. **`files.associations`** (user associations win over contributions). Keys that contain `/` are matched against the relative path, then keys without `/` against the base name, both ignoring case. In each group the longest matching key wins. The glob syntax is that of §2.3.
2. **Contributed `filenames`**: the base name equals the entry, ignoring case (`.xsaccess`, `.hdiconfig`).
3. **Contributed `extensions`**: the base name ends with the entry, ignoring case. The longest matching entry wins (`.hdbsynonymconfig` before `.hdbsynonym`); between equal lengths, the language contributed first.

The file is analyzed only when the language found is in `analyzerLanguages`. A file associated with another language (`"*.sql": "plsql"`) or with no language is skipped, as is every file that `analyzeDocument` has no rule for. `contributions` is `contributes.languages` of the extension's `package.json`; `.sql` therefore maps to `hanasql`.

### 2.3 Exclusions

The exclusion set merges three objects of the same shape (glob -> `true` | `false` | `{ "when": "<sibling>" }`), later keys replacing earlier equal keys:

1. `files.exclude` of the workspace folder;
2. `search.exclude` of the workspace folder;
3. `hanasql.analyze.workspace.exclude` (§7) of the workspace folder.

Entries with `false` are dropped after the merge, so `"**/gen": false` in step 3 brings back build output that an earlier step excludes.

**Glob syntax** (matched against the relative path, case-sensitive):

```ebnf
glob      ::= segment { "/" segment } ;
segment   ::= "**" | { part } ;
part      ::= "*" | "?" | char | class | group ;
class     ::= "[" [ "!" | "^" ] { char | char "-" char } "]" ;
group     ::= "{" glob { "," glob } "}" ;
```

- `**` matches zero or more whole segments; `*` and `?` never match `/`.
- A pattern that starts with `/` or a drive letter (an absolute path) is ignored.
- A trailing `/` or `/**` is dropped, so `gen`, `gen/` and `gen/**` all name the folder `gen`.
- **Folders:** a folder whose path matches is not read, so nothing below it is analyzed (`**/node_modules` excludes every file below any `node_modules`).
- **Files:** a file whose path matches is skipped.
- **`when`:** applies to files only. `$(basename)` in the value is replaced by the file name without its last extension; the file is skipped when a file of that name exists in the same folder (`{ "**/*.js": { "when": "$(basename).ts" } }`).
- **Defaults** of step 3: `**/node_modules`, `**/.git`, `**/gen` (CAP and HDI build output), `**/mta_archives` (MTA build output). `.gitignore` files are not read.

### 2.4 Limits

| Limit | Value | Effect |
| :--- | :--- | :--- |
| Files | `hanasql.analyze.workspace.maxFiles` (§7, default `5000`) | Discovery stops after that many analyzable files over all roots. The warning `Analyze Workspace stopped at <n> files (hanasql.analyze.workspace.maxFiles).` offers `Open Setting`; the summary says the same (§6). |
| Size | 5 MiB (`WORKSPACE_MAX_FILE_BYTES`) | A larger file is not analyzed and is listed as skipped. |
| Binary | a `NUL` character in the first 8 KiB | Not analyzed, listed as skipped. |

---

## 3. Analysis of One File

| Input | Value |
| :--- | :--- |
| `text` | The file decoded as UTF-8 (a byte order mark is removed). An open document uses its editor text instead (§4). |
| `languageId` | §2.2 |
| `filePath` | The file system path of the file (`HANA-LINT-301`, `HANA-LINT-302`, `HANA-LINT-601`, `HANA-MIG-013` read it). |
| `options` | The options of an open file: the `hanasql.analyze.*` categories, `rules`, `variableColon`, `fileNameConvention`, `styleConsistency`; the target platform set of `sql-intellisense.md` §11 (settings, then workspace markers); `hanasql.format.*` of the file's folder as `stylePreferences` (`style-rules.md` §2); the XSJS dialect of `xsjs-language-service.md` §7; `xsjsLexicalSyntax` from the current XSJS mode (§6.2 there). |
| `schemaIndex` | The workspace schema index, as an open file reads it, while `hanasql.sql.workspaceIndex` is `true` (`workspace-index.md` §4.4); `schemaIndexFile` is the file's URI. The `CALL` checks of `type-rules.md` §11.2 read the procedures of other files through it. A run waits for a running index build to end before it analyzes the first file (§5), so it never reads an index that a build has not finished. |

Because the options and the index are the same, opening an analyzed file gives the same diagnostics as its workspace result, as long as the text did not change and no procedure it calls, or other object of the index it reads, changed meanwhile.

The **options key** of a result is the options above as JSON, without the index, and with whether the index was read. The index is large and changes without any setting changing, so it is not compared; its changes reach the results through the signature changes of §4 instead.

The **reads** of a result are the names that a file of a SQLScript language (`SQLSCRIPT_ANALYZER_LANGUAGES`) may read from the index, as at its last analysis: every name of its text after the last `::`, normalized, and both parts of a library member call (`workspace-index.md` §4.4). A file with a suffix of `hdi-config-rules.md` §2.3, in any language, also reads `.hdiconfig` and `*`. An `.hdbtabledata` and an `.xsodata` read the names of `tabledata-rules.md` §5 and `odata-rules.md` §4, a calculation view those of its data sources (`artifacts/calculationview-schema.md` §5.1). A design-time file that defines objects of the index also reads their names (`workspace-index.md` §4.5). Other files have none. TypeScript diagnostics of XSJS files (`xsjs-language-service.md` §4, §5) are not part of a workspace result: the TypeScript service reports open files only.

Files are analyzed one after another, and the analysis yields to the event loop between files. An exception thrown by the analyzer for one file is caught; the file is listed as skipped with the reason `analyzer error`.

---

## 4. Workspace Results

A **workspace result** is the diagnostic list of one file that the last run of §1 analyzed. All results share the `hanasql` diagnostic collection with open documents: one URI has one entry, which the open document owns while it is open.

| Event | Effect |
| :--- | :--- |
| Analyze Workspace analyzes a file | The file's workspace result replaces its entry at once, so the Problems panel fills while the run goes on. |
| Analyze Workspace finishes | Every discovered file has a workspace result. An open file keeps its editor result, which counts as its workspace result in the summary. Results of the previous run whose files were not discovered again are removed, unless the file is open. |
| Analyze Workspace is cancelled | Results analyzed so far are kept; the summary says `cancelled`. Results of the previous run that this run did not reach yet are kept too. |
| A file with a workspace result opens | The document is analyzed as today (`onDidOpenTextDocument`); QuickFixes and suppression actions work. |
| Such a file closes | It is analyzed again from disk and keeps a workspace result, instead of losing its diagnostics. |
| Such a file changes on disk while it is not open | It is analyzed again from disk, 300 ms after the last change event of the file. |
| Such a file is deleted (or renamed) | Its result is removed. A renamed file gets no result under its new name until the next run. |
| A new file is created | Nothing; the next run finds it. |
| `hanasql.analyze.*`, `hanasql.format.*`, the target platform set, the XSJS mode or the XSJS dialect change | Every workspace result of a closed file whose options key (§3) differs from that of its last analysis is analyzed again from disk, in the background and without a notification, after the open documents. |
| `hanasql.sql.workspaceIndex` changes | The same: the options key holds whether the index is read. While the index is turned on, the pass waits for its build to end. |
| The index announces names whose signature changed (`workspace-index.md` §4.4) | Every workspace result of a closed file whose reads (§3) hold one of the names is marked out of date, and a background pass as above analyzes it again from disk. |
| `hanasql.analyze.enable` becomes `false` | Every workspace result is removed, as by Clear Workspace Diagnostics. |
| A workspace folder is removed | The results of its files are removed. |
| Clear Workspace Diagnostics | Every workspace result of a closed file is removed; open documents keep their diagnostics. The file watcher stops. |

**Background passes.** A pass walks every workspace result of a closed file and analyzes again those whose options key differs or that are marked out of date; any analysis from disk clears the mark. A newer pass cancels an older one and, because it checks every result, takes over the files the older pass did not reach. A change during a run of §1 starts its pass when the run ends; the run itself reads the current options and index for the files it has not reached yet.

The file watcher exists only while workspace results exist. It watches every path and ignores events of files without a workspace result. On Linux it also gets the events of folders created during the session, which VS Code may not report (`workspace-index.md` §4.2, New folders on Linux).

---

## 5. Progress

- A cancellable notification `SAP HANA: Analyzing workspace` (`ProgressLocation.Notification`).
- Message during discovery: `Finding files…`. While a workspace index build runs (§3): `Waiting for the workspace index…`; Cancel ends the wait and the run. During analysis: `<i>/<n> <relative path>`, with an increment of `100 / n` per file.
- **Finished:** the notification closes and the status bar shows `SAP HANA: <d> problems in <f> of <n> files` for 5 seconds. A run that finds no file gives the message `No SAP HANA files found in the workspace.` and no summary.

---

## 6. Summary

The output channel `SAP HANA Analysis` is cleared and filled at the end of each run (finished, cancelled or stopped at the limit). It is shown without taking focus (`preserveFocus`). `formatWorkspaceSummary(input)` builds the text; it is pure.

```text
SAP HANA workspace analysis, 2026-11-30 14:05:12
Roots: hana-app
Target platforms: xsc, hdi
Files: 7 analyzed, 6 with problems, 2 skipped
Problems: 13 (2 errors, 6 warnings, 5 information, 0 hints)

By rule:
  Rule           Severity     Count  Files
  HANA-SEC-001   warning          5      2
  HANA-MIG-001   information      2      2
  HANA-PERF-004  information      2      2
  HANA-SYN-001   error            2      1
  HANA-MIG-002   information      1      1
  HANA-SEC-024   warning          1      1

By file:
  Errors  Warnings  Info  Hints  File
       2         3     1      0  hana-app/src/procedures/LOAD_ORDERS.hdbprocedure
       0         2     1      0  hana-app/src/procedures/SYNC_STOCK.hdbprocedure
       0         1     0      0  hana-app/src/.xsaccess
       0         0     1      0  hana-app/src/tables/ITEMS.hdbtable
       0         0     1      0  hana-app/src/tables/ORDERS.hdbtable
       0         0     1      0  hana-app/src/views/ORDERS.hdbview

Skipped:
  hana-app/data/export.sql (larger than 5 MiB)
  hana-app/data/dictionary.hdbtextdict (binary)
```

| Part | Rule |
| :--- | :--- |
| Header | Local date and time of the end of the run, `YYYY-MM-DD HH:MM:SS`. |
| `Roots` | Workspace folder names, comma separated; for Analyze Folder the workspace folder name, `/` and the folder's relative path. |
| `Target platforms` | The resolved set (`sql-intellisense.md` §11). |
| `Files` | Analyzed files (open files included), files with at least one diagnostic, skipped files. |
| `Problems` | Total and per severity, severities with a count of 0 included. |
| Status line | After `Problems`, one of `Cancelled after <i> of <n> files.` or `Stopped at the file limit of <n> (hanasql.analyze.workspace.maxFiles).`, when it applies. |
| `By rule` | One row per rule ID and reported severity (a rule that `hanasql.analyze.rules` or the rule itself reports at two severities has two rows). Sorted by count descending, then rule ID, then severity. `Files` counts distinct files. |
| `By file` | One row per file with at least one diagnostic. Sorted by errors, warnings, information, hints (all descending), then path. The path is the root name, `/`, and the relative path. |
| `Skipped` | One row per skipped file with its reason: `larger than 5 MiB`, `binary`, `unreadable`, `analyzer error`. Omitted when empty. |
| Empty sections | `By rule` and `By file` print one row `(none)`, indented by two spaces, when there are no diagnostics. |

Column widths fit the longest value of each column; numbers are right-aligned, text left-aligned, separated by two spaces.

---

## 7. Settings

| Setting | Type | Default | Scope | Meaning |
| :--- | :--- | :--- | :--- | :--- |
| `hanasql.analyze.workspace.exclude` | `Object`: glob -> `Boolean` \| `{ when: String }` | `{ "**/node_modules": true, "**/.git": true, "**/gen": true, "**/mta_archives": true }` | resource | Folders and files Analyze Workspace skips, merged after `files.exclude` and `search.exclude` (§2.3). |
| `hanasql.analyze.workspace.maxFiles` | `Integer`, `1` .. `100000` | `5000` | window | The most files one run analyzes (§2.4). |

A change of either setting does not touch existing workspace results (§4); it applies to the next run.

---

## 8. Module Boundaries

| Module | Imports | Exports |
| :--- | :--- | :--- |
| `workspace-analysis.ts` | the analyzer, the SQLScript symbol table (pure) | `analyzeWorkspaceFile` (§3: the diagnostics of one text, with the index when given, and its reads), `analysisKey` (the options key of §3), `indexNames`, `readsAny` (the signature changes of §4) |
| `workspace-files.ts` | none (pure) | `createLanguageIndex`, `compileGlob`, `createExcludeMatcher`, `DEFAULT_WORKSPACE_EXCLUDE`, `discoverFiles` (takes a `DirectoryReader`), `relativeUriPath` (§2.1 paths), `WORKSPACE_MAX_FILE_BYTES`, `decodeFileText` (returns the text or a skip reason) |
| `workspace-summary.ts` | none (pure) | `createPositionMapper` (offset -> line and character, `\r\n`, `\r` and `\n` as line breaks, as VS Code counts them), `formatWorkspaceSummary` |
| `workspace-node-fs.ts` | `node:fs` | `nodeDirectoryReader(root)`: a `DirectoryReader` over a local folder |
| `vscode-workspace.ts` | `vscode` | The commands, progress, watcher, collection handling and summary channel of §1, §4, §5, §6; a `DirectoryReader` over `vscode.workspace.fs`, so remote and virtual folders work |
| `vscode-provider.ts` | `vscode` | `analyzerOptionsFor` (§3), shared by open documents and workspace analysis; the `hanasql` diagnostic collection; lends the workspace schema index, its build and its signature changes to `vscode-workspace.ts` |

---

## 9. Out of Scope

- Diagnostics of the TypeScript language service for XSJS files (§3).
- Applying QuickFixes to several files at once.
- Running the analysis when a workspace opens.
- Files outside the workspace folders, untitled documents, and files reached only through a folder link (§2.1).

---

## 10. Tests

`test/workspace-analysis.test.ts`, without VS Code:

- Language mapping: contributed extensions and file names, case, the longest extension, `files.associations` by base name and by path, an association to a non-analyzer language.
- Globs: `**`, `*`, `?`, classes, groups, trailing `/` and `/**`, absolute patterns ignored, `when` siblings, the merge order with `false`.
- Discovery: sort order, folder pruning, folder links not followed, the file limit, cancellation.
- Relative URI paths: the folder itself, a file below it, a sibling folder whose name starts with the folder's name, a trailing `/`, a Windows drive letter in either case on either side, other letters still case-sensitive.
- Decoding: byte order mark, binary, size limit. Positions: the three line breaks.
- Summary: totals, sort orders, column alignment, status lines, `(none)`, skipped rows.
- One file with the index (`analyzeWorkspaceFile`): a closed caller reports `HANA-LINT-410` against a procedure of another file only with the index; a signature change of the callee announces a name the caller reads, and the caller analyzed again reports the new signature; a change of the callee's body announces nothing. The options key is the same for two different indexes and differs between with and without the index.
- `samples/` without `samples/broken/` through `discoverFiles` and `nodeDirectoryReader`: every analyzable sample is found, and no file reports a `HANA-SYN-*` diagnostic (the sample contract of `AGENTS.md` §4). `samples/broken/` through the same path, with an index of `samples/`: each file reports exactly the rules of `samples/broken/README.md`.

`test/host/workspace-index.test.ts`, in a VS Code extension host (`workspace-index.md` §9): Analyze Workspace reports `HANA-LINT-410` for a closed caller of a procedure of another file; a change of that procedure on disk updates the closed caller's result; a caller edited and closed keeps the finding of its file on disk; `hanasql.sql.workspaceIndex` `false` removes the finding and `true` brings it back.
