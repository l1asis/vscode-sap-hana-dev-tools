# Extension host fixture workspace

`npm run test:host` copies this folder to a temporary directory and opens the copy in VS Code (`test/host/`). The tests edit, create and delete files of the copy, never of this folder.

- `db/src/` — tables, a view, a procedure and a script that creates a table, which the workspace index reads; the procedure is the callee of the `CALL` checks.
- `db/gen/` — excluded by the default `hanasql.analyze.workspace.exclude`; its table is never indexed.
- `twice/src/` — empty; a test fills it. It exists from the start, so that VS Code watches it on Linux.
