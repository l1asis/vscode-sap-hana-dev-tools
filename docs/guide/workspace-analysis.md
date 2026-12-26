# Analyze a Whole Workspace

The [checks](checks.md) run on open files. To see the state of a whole project, such as an exported XS Classic repository before a migration, check all of its files at once.

## Run an analysis

- **Every open folder:** run **SAP HANA: Analyze Workspace** from the Command Palette.
- **One folder:** right-click it in the Explorer and choose **SAP HANA: Analyze Folder**.

![Running Analyze Workspace with no file open: a summary counts the problems per rule and file, and the Problems panel lists them for a procedure, an XSJS file, a view and a table](../media/analyze-workspace.gif)

Every SAP HANA file is checked with your current settings and [target platforms](checks.md#target-platforms). The run waits until the [workspace index](intellisense.md#workspace-objects) is complete, so checks that need other files see all of them.

You can cancel a run from its notification. The results so far stay.

## Read the results

- The **Problems** panel lists every problem without opening the files. Open a file to get its QuickFixes.
- The **SAP HANA Analysis** output channel counts the problems per rule and per file, so you can size a migration without scrolling through the panel.

XSJS files get the extension's own checks only. The TypeScript errors that you see in an open `.xsjs` file are not part of the results.

### Results over time

- The results follow when you edit, save or delete a file, or change the analyzer settings.
- New and renamed files are picked up by the next run.
- **SAP HANA: Clear Workspace Diagnostics** removes the results. Open files keep their problems.

## Which files are checked

`files.associations` decides which files count as SAP HANA files, as in the editor.

### Leave folders out

A run skips what these settings exclude:

- `files.exclude` and `search.exclude` of VS Code
- `hanasql.analyze.workspace.exclude`, by default `node_modules`, `.git`, `gen` and `mta_archives`

The last one takes glob patterns relative to the workspace folder. Set a pattern to `false` to check the folder after all, such as build output:

```json
"hanasql.analyze.workspace.exclude": {
  "**/gen": false,
  "**/legacy": true
}
```

The workspace index follows the same exclusions. `.gitignore` files are not read, and links to other folders are not followed.

### Limits

- A run stops after `hanasql.analyze.workspace.maxFiles` files (default 5,000). A warning says so and offers to open the setting.
- Files larger than 5 MiB and binary files are skipped. The summary lists them.

## Learn more

The [specification](../specs/diagnostics/workspace-analysis.md) has the exact behavior.
