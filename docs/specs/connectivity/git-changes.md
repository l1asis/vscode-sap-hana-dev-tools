# Changed Files of a Git Repository (`git-changes.md`)

**Status:** Active
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** `src/connectivity/git.ts` (Git), `src/connectivity/git-state.ts` (moves of `HEAD`), `src/connectivity/commit-check.ts` (hook, pipe), `src/connectivity/commit-check-client.ts` (program of the hook), `src/connectivity/data-loss.ts` (lost data), `src/connectivity/vscode-git.ts` (commands, message), `src/connectivity/vscode-git-files.ts` (connection of each file), `src/connectivity/vscode-git-api.ts` (Git extension of VS Code), `src/connectivity/repository-sync.ts` and `src/connectivity/hdi-deployment.ts` (requests)
**Tests:** `test/git.test.ts`, `test/data-loss.test.ts`, `test/repository-sync.test.ts`, `test/hdi-deployment.test.ts`, `test/host/git-changes.test.ts`, `test/live/live.test.ts` (`live-access.md` §6)

The commands bring the files that Git calls changed into the database, in one request per connection. They build on `xsc-repository.md` §8 and `hdi-deployment.md` §4.

---

## 1. Decisions

| Question | Answer |
| :--- | :--- |
| How does a hook reach the connection that VS Code holds? | Through a pipe of the window (§5.3). The hook has no login of its own and reads no password |
| What does the hook do? | It checks. It never activates or deploys: another hook or an empty message can still stop the commit, and nothing takes an activation back |
| When does it stop a commit? | Only when SAP HANA finds an error in the staged files. Without a window, a connection or a login, the commit goes on with a note |
| Deleted and renamed files | A rename is a deletion and a new file. All changes of one connection are one request, so a dependent file can move to the new name in the same step (§4) |
| Table changes that lose data | They are named before the request, with their tables and columns (§4.3) |
| Development systems that several people share | The database is always asked, never assumed to be at the state of a branch. A file is chosen at first only when its version there is known (§3.2) |

---

## 2. Changed files

> Source: https://git-scm.com/docs (Git 2.56): git-diff § --name-status, git-ls-files § --others, git-cat-file § --batch, git-log § --walk-reflogs

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

The Git extension of VS Code (`vscode.git`, API version 1) gives the repositories, the path of Git and the event after each change of `HEAD`. The files come from Git itself: the lists of the extension have a limit, can hide untracked files, and do not know the index of a running commit.

| Files | Command |
| :--- | :--- |
| Changed since a commit | `git diff --name-status --no-renames --ignore-submodules -z <commit>`, and `git ls-files --others --exclude-standard -z` |
| Staged | `git diff --cached --name-status --no-renames --ignore-submodules -z HEAD`; before the first commit, against the empty tree |
| Between two commits | `git diff --name-status --no-renames --ignore-submodules -z <commit> <commit>` |
| Content of a commit or of the index | `git cat-file --batch` with `<commit>:<path>` or `:<path>` |

Git never gets a lock for these (`GIT_OPTIONAL_LOCKS=0`), and starts no file system monitor.

### 2.1 Base commit

The **base** of a repository is the commit whose files the user dealt with last. It is kept with the last seen `HEAD` in the state of the workspace.

| Move of `HEAD` | Base |
| :--- | :--- |
| First time that the repository is seen | `HEAD` |
| Only own commits: every entry of the reflog since the last seen `HEAD` starts with `commit:`, `commit (initial):` or `commit (amend):` | Follows when it was the last seen `HEAD`, else stays |
| Anything else: checkout, pull, merge, rebase, reset, cherry-pick, revert | Stays, and the message of §6 can appear |
| Back to the base | `HEAD` |
| The base does not exist any more | `HEAD` |

After `hanasql.deployChangedFiles`, the base is `HEAD` when no file differs from the database any more. So files that the user leaves out are in the next list again, also after a switch and further commits.

### 2.2 Files of a connection

Each file belongs to at most one target. Its connection is the one of `connections.md` §5.

| File | Target |
| :--- | :--- |
| In a module (`hdi-deployment.md` §3.1), and the connection has a container | The module. `.hdiconfig` and `.hdinamespace` count as files |
| Not in a module, the connection has `xsClassic`, and the file has a package (`xsc-repository.md` §7) | XS Classic |
| Any other, also one outside of the workspace, or left out by `hdi-deployment.md` §3.1 | None |

- A `.hdiconfig` that was deleted still counts for the module of the other deleted files.
- When no file has a connection, a command asks as the other commands do. The hook and the message do not ask.
- **Artifact:** a file with a language of the extension, or with a record (`xsc-repository.md` §8.1). The hook and the message look at artifacts alone, because the package of a `README.md` is only a guess. All files of a module are artifacts.

---

## 3. State in the database

### 3.1 Comparison

| Target | Version in the database |
| :--- | :--- |
| XS Classic | `xsc-repository.md` §8.2. A deleted file is compared with its content in the base commit |
| HDI | `LIST_DEPLOYED` with its column `SHA256`, against the SHA-256 of the local file. Nothing is written for it. The reference allows a missing hash for a file that is not in the work file system. The content is then read with `READ_DEPLOYED`. On 2.0 SPS 08, the hash is always there |

Files that are equal are not in the list. Neither is a deleted file that the database does not have.

### 3.2 Known versions

A version in the database is **known** when one of these holds:

| Target | Record | Base commit |
| :--- | :--- | :--- |
| XS Classic | Its ETag is the one of the record | Its content is the one of the file in the base commit |
| HDI | Its hash is the one of the last deployment from this workspace | The same, with LF or with CRLF |

Every other version came from someone else, or from another branch. The list shows such a file with a warning, and it is not chosen at first.

The record of the deployments is in the file of `xsc-repository.md` §8.1. The key of the container is `hdi:<host>:<port>/<container>`, `file` is the container path, and `etag` is the hash of the deployed bytes. A deployment writes it, also one with `hanasql.deployToHdi`.

---

## 4. Activate or deploy

`hanasql.deployChangedFiles` works on the files that changed since the base commit, staged or not, with the untracked ones. For each target:

1. Save open changes of the files. Git knows only the files on the disk, so all open files of the repository are saved before it is asked.
2. Open the connection and compare (§3).
3. Show the list. The user chooses.
4. Name what is lost, removed or replaced (§4.3), and a productive system. Without any of these, nothing is asked.
5. Send one request (§4.1, §4.2). Its errors are shown as by the other commands.

### 4.1 XS Classic

**Platforms:** `[XSC]`

The steps are those of `xsc-repository.md` §8.3 for **Activate**, with one more: the removed files get an inactive deletion in the same workspace. One `activate` then has all files.

On 2.0 SPS 08:

| Request | Answer |
| :--- | :--- |
| Delete a table, create another one, and move the view from one to the other | Works in one request |
| Delete a table that a view outside of the request reads | An error in the view, and nothing changes |
| Check of a deletion | No error, also with a dependent view. So the hook leaves deletions out |

### 4.2 HDI

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "MAKE ASYNC", "LIST_DEPLOYED", "SAP HDI Parameters"
> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "MAKE_ASYNC", "SAP HDI Parameters"

**Platforms:** `[XSA]` `[HDI]` `[CLOUD]`

The steps are those of `hdi-deployment.md` §4.1, with the removed files in the undeploy list of the same `MAKE_ASYNC`. After it, `DELETE` takes them out of the work file system. Dependent files are not added: the ones that still need a removed file are reported by the container.

On 2.0 SPS 08:

| Request | Answer |
| :--- | :--- |
| Undeploy a table, deploy another one, and the view that moves to it | Works in one request |
| Undeploy a table that a file outside of the request needs | An error in that file, without a position, and nothing changes |
| Undeploy a file, and deploy one with another name and the same table | The table keeps its data |
| Undeploy a file that is not deployed | An error |
| A `.hdbmigrationtable` with a lower version than the deployed one | An error. Going back to an older branch needs a new version of the table |

### 4.3 Lost data

SAP HANA gives no warning for these. On 2.0 SPS 08:

| Change | XS Classic | HDI |
| :--- | :--- | :--- |
| A table disappears | Its data is lost | Its data is lost |
| A column of a `.hdbtable` disappears, or gets another name | Its data is lost | Its data is lost |
| A type becomes too small for the values | An error, and nothing changes | An error, and nothing changes |
| A `.hdbdropcreatetable` changes, or takes the place of a `.hdbtable` | | All data is lost |

The tables and columns are read from the version in the database and from the new files, with the rules of `diagnostics/workspace-index.md` §2. A table counts as gone when no file of the request defines it any more. A file with tables that cannot be read is named itself. The columns of a `.hdbmigrationtable` count too: its migrations can keep the data of a renamed column, and the message does not know that.

---

## 5. Check before a commit

### 5.1 Check

| Target | Steps |
| :--- | :--- |
| XS Classic | The check of `xsc-repository.md` §8.3, without deletions. When the package of a file does not exist, the user is asked first, as there |
| HDI | `WRITE`, then `MAKE_ASYNC` with `simulate_make` = `true`, deletions included. On 2.0 SPS 08, it reports the same errors as a real make, also those of dependent files, and changes no object and no deployed file. The written files stay in the work file system, as after a failed make |

- The hook checks the staged content, which can differ from the file on the disk. The errors are shown in the file on the disk.
- `hanasql.checkChangedFiles` runs the same check on the staged files, or on all changes since `HEAD` when nothing is staged.
- What the files need has to be in the database already. A table that was committed but not activated is missing for a view of the next commit.
- Nothing is checked on a productive connection, because a check writes files too. A note says so.
- Warnings do not stop a commit.

### 5.2 Hook

> Source: https://git-scm.com/docs (Git 2.56): githooks § pre-commit, git-config § core.hooksPath

`hanasql.toggleCommitCheck` turns the check on or off for the repository of the active file. While it is on, the folder `hanasql` is in the Git folder of the working tree.

```text
<git-dir>/hanasql/window.sh     how to reach the window; missing while none is open
<hooks>/pre-commit              has the lines below
```

```sh
# >>> SAP HANA: VS Code checks the staged files
hanasql="$(git rev-parse --git-dir)/hanasql"
if [ -r "$hanasql/window.sh" ]; then
  sh "$hanasql/window.sh" || exit 1
elif [ -d "$hanasql" ]; then
  echo "SAP HANA: the staged files were not checked. Open the folder in VS Code for that." >&2
fi
# <<< SAP HANA
```

| Situation | Turning it on |
| :--- | :--- |
| No `pre-commit` | It is created |
| `pre-commit` has the lines already | It stays |
| Another `pre-commit`, or `core.hooksPath` is set | Nothing is written: the hook can be in another language, or shared by a team. The message offers to copy the lines |

Turning it off deletes the folder, and the hook when it is exactly the one that the extension created. Lines in any other hook stay: without the folder they do nothing. `git commit --no-verify` skips the hook for one commit.

### 5.3 Pipe

- The window opens one named pipe (Windows) or socket in a new folder of its own (Linux, macOS), with a random name, once a repository has the check turned on. The file `window.sh` starts the program of the hook with the Node.js of VS Code (`ELECTRON_RUN_AS_NODE=1`).
- With several windows on one repository, the one that had the focus last answers.
- The request and the answer are one line of JSON each:

```ts
interface CheckRequest { readonly root: string; readonly index?: string }  // working tree, GIT_INDEX_FILE
interface CheckAnswer { readonly ok: boolean; readonly lines: readonly string[] }
```

- `index` is needed for `git commit -a` and `git commit <path>`, which use an index of their own. Only a file in the Git folder of `root` is taken.
- The program writes `lines` to the standard error output. VS Code shows the first one when the commit fails, so it has the result.
- Exit code 10 stops the commit. Every other one, also of a program that could not start, lets it go on.
- When the program ends, because the user stops the commit, the check is cancelled.

---

## 6. After a switch or pull

1. The event of the Git extension is followed for one second without another one. Nothing happens during a rebase or while a merge has conflicts.
2. The base moves as in §2.1.
3. The artifacts (§2.2) between the base and `HEAD` are counted. No connection is opened for this.
4. When there are any, a message names their number and the connections. **Show Files** runs §4. **Don't Ask Again** turns off `hanasql.git.askAfterSwitch`.

A switch that happened while no window was open is noticed when the extension starts.

---

## 7. Commands and setting

| Command | Title | Where |
| :--- | :--- | :--- |
| `hanasql.deployChangedFiles` | Activate or Deploy Changed Files… | Menu **SAP HANA** of the Source Control view, Command Palette |
| `hanasql.checkChangedFiles` | Check Changed Files | The same |
| `hanasql.toggleCommitCheck` | Turn Check Before Commits On or Off | The same |

With several repositories, a command takes the one of the view that it was started in, else the one of the active file, else it asks. None of them runs in Restricted Mode.

`hanasql.git.askAfterSwitch` (boolean, default `true`) shows the message of §6.
