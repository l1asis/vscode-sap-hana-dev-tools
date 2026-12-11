# Extension host fixture workspace

`npm run test:host` copies this folder to a temporary directory and opens the copy in VS Code (`test/host/`). The tests edit, create and delete files of the copy, never of this folder.

- `db/src/` — tables and a view the workspace index reads.
- `db/gen/` — excluded by the default `hanasql.analyze.workspace.exclude`; its table is never indexed.
