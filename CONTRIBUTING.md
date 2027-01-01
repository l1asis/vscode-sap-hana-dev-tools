# Contributing to Developer Tools for SAP HANA

Thank you for helping improve SAP HANA language support in VS Code! This document covers how to build grammars, update keyword dictionaries, run tests, and debug the extension locally.

## Prerequisites

* **Node.js** (LTS recommended)
* **VS Code** (for launching the Extension Development Host)

> **Note:** `npm test` and CI run completely offline. Only the optional [live tests](#live-tests-against-sap-hana) need a SAP HANA system.

## Local Development Workflow

1. **Install dependencies:**

   ```bash
   npm install
   ```

2. **Generate XS grammars & keyword tables:**
   * Grammars for the XS artifacts are generated from `scripts/build-grammars.js`. After editing grammar rules, run:

     ```bash
     npm run build:grammars
     ```

   * Every SQL / SQLScript word list (the `hanasql` grammar alternations, the formatter's keyword, function and data type tables, the analyzer's word sets in `src/analyzer/keyword-sets.ts`, and hover / completion data) is generated from the catalog in `docs/specs/catalogs/sql-keywords.json` and `builtin-functions.json` (schema: `docs/specs/SPEC_RULES.md` §C.1). After editing the catalog, run:

     ```bash
     npm run build:keywords
     ```

   * File icons are drawn by hand in `images/icons/*.svg` for light themes, using only the colors listed in `PALETTE` in `scripts/build-icons.js`. The dark-theme set in `images/icons/dark/` is generated from them with lighter shades of the same hues. After adding or editing an icon, run:

     ```bash
     npm run build:icons
     ```

     `npm test` fails when the dark set is stale, when an icon uses a color outside the palette, or when a palette color drops below its contrast bound on the default light or dark theme backgrounds.

   * The skeletons of new artifacts live in `src/artifacts/templates.ts` (`docs/specs/artifacts/artifact-templates.md`). `snippets/artifacts.code-snippets` is generated from them. After editing a skeleton, run:

     ```bash
     npm run build:snippets
     ```

3. **Run unit tests (headless, no VS Code instance needed):**

   ```bash
   npm test
   ```

   **Extension host tests** run inside a real VS Code instance and cover what the unit tests cannot reach: the workspace schema index's discovery through `vscode.workspace.fs`, the file watcher, open-document updates, the `hanasql.sql.workspaceIndex` setting, and the completion, definition and document symbol providers. Run them separately:

   ```bash
   npm run test:host
   ```

   * The first run downloads VS Code into `.vscode-test/` (git-ignored). `VSCODE_TEST_VERSION` picks another build: `minimum` for the oldest version that `engines.vscode` in `package.json` allows, `insiders`, or a version such as `1.100.0`.
   * `test/host/run.ts` copies the fixture workspace `test/fixtures/host-workspace/` to a temporary folder and opens VS Code on the copy, with other extensions disabled and a fresh user data folder, so it runs next to an open VS Code window. The tests change files and settings of the copy only.
   * Tests live in `test/host/*.test.ts` and use the small sequential harness in `test/host/harness.ts` (`test`, `eventually`): cases share one window and run in order. Wait for index updates with `eventually`, never with fixed sleeps.
   * CI runs them in the `Extension Host Tests` jobs, on the current VS Code and on the minimum version, on Linux under `xvfb-run`. A headless Linux machine needs the same: `xvfb-run -a npm run test:host`.

4. **Add conformance fixtures for grammar, formatter, or analyzer changes:**
   * `npm test` runs the committed fixture suite in `test/fixtures/conformance/`. Each case is valid SQL / SQLScript and must produce no syntax diagnostics, survive formatting unchanged in meaning, and leave no keyword unscoped. Known gaps are marked `-- @todo <syntax|formatter|grammar> <reason>`. A marked case that starts passing fails the suite, so remove the marker in the PR that fixes it. The format and invariants are specified in `docs/specs/diagnostics/conformance-harness.md`.
   * The layout drill (`test/layout-drill.test.ts`, same spec, §5) formats every fixture and SQLScript sample with other white space and inside blocks, and puts generated expressions into every slot of a statement. For a formatter change, also compare the layout report before and after it. The report never fails; `--show "<input>"` prints one input with its output:

     ```bash
     npm run drill:layout
     ```
   * The statement drill (`test/statement-drill.test.ts`, same spec, §6) puts each valid clause, value, statement and name into every place that allows it, and expects no syntax diagnostic. For a change of the syntax analyzer, also run it with a few other seeds:

     ```bash
     npm run drill:statements -- --seed 2
     ```

5. **Use the broken samples for diagnostics and QuickFixes:**
   * `samples/broken/` holds intentionally invalid artifacts, one per rule family. `samples/broken/README.md` lists the expected rule IDs, severities, and QuickFixes for each file, and `npm test` checks that table. Open a file in the Extension Development Host to try the Problems panel and the QuickFix menu (`Ctrl+.`).

6. **Launch the Extension Development Host:**
   * Open this repository in VS Code and press `F5` to launch a new Extension Development Host window with the extension loaded.

## Performance and Robustness Tools

Five tools in `scripts/perf/` find hangs, changed outputs and slow operations. They read the samples, the test fixtures and generated files. Compile first; each run then ends in about a minute:

```bash
npm run compile
npm run perf -- fuzz
```

| Tool | Use it | What it does |
| :--- | :--- | :--- |
| `fuzz` | after a change to a parser, tokenizer or analyzer | Removes, doubles and cuts off tokens, and reports each operation that hangs, runs out of memory, fails or takes over a second. The text of each finding is saved in `out/perf/fuzz/`. |
| `compare` | after a refactoring or a speedup | Runs the same operations in two builds, `main` and your checkout by default, and lists each output that differs. The first 20 pairs are saved in `out/perf/compare/`. |
| `scale` | after a change that searches or loops over a file | Times each operation on files of growing size, and marks those whose time grows faster than the file. |
| `profile <kind> <operation>` | when an operation is slow | Lists the functions that take the most time, on a generated file or on `--file <file>`. |
| `colors` | after a change to the SQL grammar | Times how long the grammar takes for the first SQL file of a session, when VS Code compiles its regular expressions. Compare with `--build main`. |

* `npm run perf -- --help` lists the options, the kinds of generated files and the operations.
* `--build` and `--base` take a git revision or a folder with a compiled `out/`. A revision is compiled into `out/perf/builds/` once; delete that folder to free the space.
* `--files <folder>` adds your own files to `fuzz` and `compare`, and `--only <text>` keeps the files whose path contains the text.
* The last line of `fuzz` says how many of the variants ran before the time was up. To run all of them, give it more `--seconds`, or split it into parts such as `--part 1/3` to `--part 3/3`, which can run at the same time. A worker that meets an endless loop takes up to 500 MB, so lower `--workers` when several parts run at once.
* Close other programs for `scale`, `profile` and `colors`, and run them alone: load on the computer changes the times. No tool runs in CI for the same reason.

## Live Tests Against SAP HANA

The features that connect to SAP HANA are tested twice. `npm test` uses stand-ins and needs no connection. The live tests check the same code against a real system:

```bash
npm run test:live
```

Without a connection every live test is skipped, and the output names the missing variables. The tests only read, with three exceptions. Those of the XS Classic repository create packages in its test package, with a table and a view in the schema of their user, and delete them at the end. One test deploys files to the HDI container, in a folder with a random name, and undeploys them. The probes, which run only with `HANA_TEST_PROBES=true`, check how SAP HANA treats statements that the guides don't settle: they create tables and routines in the developer's schema and drop them again, and a few deploy files to the HDI container and undeploy them. The calls, the variables and what each test expects are in `docs/specs/connectivity/live-access.md`.

### Test system

| Tests | System |
| :--- | :--- |
| Database, HDI, XS Classic | **SAP HANA, express edition 2.0**, installed on Linux with the binary installer (server only). It has XS Classic with the delivery unit `HANA_DT_BASE`, the SAP HANA REST API. The Docker image has no XS Classic. SAP asks for at least 16 GB of memory and recommends 24 GB. |
| Database, HDI | **SAP HANA Cloud**, which has no XS Classic repository |

XS Advanced is not needed. Use a tenant database, not the system database.

Use a system without real data, and don't open its ports to the internet: reach it through an SSH tunnel.

### Users

Create users for the tests only, with these privileges and no others:

| User | Privileges |
| :--- | :--- |
| Developer, database | None beyond the role `PUBLIC` |
| Developer, REST API | The repository role `sap.hana.xs.dt.base::restapi`. SAP documents it for the API, but 2.0 SPS 08 does not check it for the calls of the live tests |
| Developer, repository | `REPO.READ`, `REPO.EDIT_NATIVE_OBJECTS`, `REPO.ACTIVATE_NATIVE_OBJECTS` and `REPO.MAINTAIN_NATIVE_PACKAGES` on one package that nothing else uses. When change tracking is on in the system, also the system privileges `REPO.MODIFY_CHANGE` and `REPO.MODIFY_OWN_CONTRIBUTION` |
| Developer, HDI | The privileges in `_SYS_DI.T_DEFAULT_CONTAINER_USER_PRIVILEGES` for one container, granted with `GRANT_CONTAINER_API_PRIVILEGES` |
| User without privileges | None. This user checks what is refused |

One developer can have all three sets, or the REST API and the container can each have a user of their own.

### Set up SAP HANA, express edition

These steps worked with version 2.00.089.06 on Red Hat Enterprise Linux 9.4 for SAP, on a cloud machine with 4 cores, 32 GB of memory and a disk of 128 GB. The only open port was SSH. When idle, the system uses 5 to 6 GB of memory.

1. **Prepare Linux.** `hostname -f` has to print a full name with a domain.

   ```bash
   sudo dnf install -y compat-sap-c++-13 libatomic libtool-ltdl zip unzip curl numactl \
     compat-openssl11 libxcrypt-compat expect krb5-workstation tuned-profiles-sap-hana
   sudo tuned-adm profile sap-hana
   sudo grubby --args="selinux=0" --update-kernel=ALL
   sudo reboot
   ```

2. **Install SAP HANA.** Register for the [express edition](https://www.sap.com/products/technology-platform/hana/express-trial.html) and download the "Server only installer" (`hxe.tgz`, 2.6 GB) with SAP's download manager. The defaults of the setup are fine: system ID `HXE`, instance number `90`. The password that you choose is the one of the users `hxeadm` and `SYSTEM`. It takes about 15 minutes.

   ```bash
   sudo mkdir /opt/hxe && sudo tar -xzf hxe.tgz -C /opt/hxe
   cd /opt/hxe && sudo ./setup_hxe.sh
   ```

3. **Prepare the tenant database `HXE`** as `SYSTEM` in the system database (`hdbsql -i 90 -d SYSTEMDB -u SYSTEM` as the Linux user `hxeadm`). The first statement adds HDI, which is ready when `SYS.M_SERVICES` of the tenant shows the `diserver` as active. The second one leads HTTP requests for the host name `hana.test` to the tenant; all others go to the system database.

   ```sql
   ALTER DATABASE HXE ADD 'diserver';
   ALTER SYSTEM ALTER CONFIGURATION ('xsengine.ini', 'database', 'HXE')
     SET ('public_urls', 'http_url') = 'http://hana.test:8090' WITH RECONFIGURE;
   ```

4. **Create the users** as `SYSTEM` in the tenant. To run a file with statements, use `hdbsql -i 90 -d HXE -u SYSTEM -m -c ";" -I <file>`.

   ```sql
   CREATE USER DEVELOPER PASSWORD "<password>" NO FORCE_FIRST_PASSWORD_CHANGE;
   CREATE USER NO_RIGHTS PASSWORD "<password>" NO FORCE_FIRST_PASSWORD_CHANGE;
   CREATE USER HDI_OWNER PASSWORD "<password>" NO FORCE_FIRST_PASSWORD_CHANGE;
   CALL _SYS_REPO.GRANT_ACTIVATED_ROLE('sap.hana.xs.dt.base::restapi', 'DEVELOPER');

   -- HDI_OWNER may create container groups
   CREATE LOCAL TEMPORARY TABLE #ADMIN LIKE _SYS_DI.TT_API_PRIVILEGES;
   INSERT INTO #ADMIN (PRINCIPAL_NAME, PRIVILEGE_NAME, OBJECT_NAME)
     SELECT 'HDI_OWNER', PRIVILEGE_NAME, OBJECT_NAME FROM _SYS_DI.T_DEFAULT_DI_ADMIN_PRIVILEGES;
   CALL _SYS_DI.GRANT_CONTAINER_GROUP_API_PRIVILEGES('_SYS_DI', #ADMIN, _SYS_DI.T_NO_PARAMETERS, ?, ?, ?);
   ```

5. **Create the container** `LIVE_TEST` as `HDI_OWNER` in the tenant, in one session. `hdbsql` lists the messages of each call: the severity `ERROR` in one of them means that the call failed.

   ```sql
   CALL _SYS_DI.CREATE_CONTAINER_GROUP('LIVE', _SYS_DI.T_NO_PARAMETERS, ?, ?, ?);
   CREATE LOCAL TEMPORARY TABLE #OWNER LIKE _SYS_DI.TT_API_PRIVILEGES;
   INSERT INTO #OWNER (PRINCIPAL_NAME, PRIVILEGE_NAME, OBJECT_NAME)
     SELECT 'HDI_OWNER', PRIVILEGE_NAME, OBJECT_NAME FROM _SYS_DI.T_DEFAULT_CONTAINER_GROUP_ADMIN_PRIVILEGES;
   CALL _SYS_DI.GRANT_CONTAINER_GROUP_API_PRIVILEGES('LIVE', #OWNER, _SYS_DI.T_NO_PARAMETERS, ?, ?, ?);

   CALL _SYS_DI#LIVE.CREATE_CONTAINER('LIVE_TEST', _SYS_DI.T_NO_PARAMETERS, ?, ?, ?);
   CREATE LOCAL TEMPORARY TABLE #DEVELOPER LIKE _SYS_DI.TT_API_PRIVILEGES;
   INSERT INTO #DEVELOPER (PRINCIPAL_NAME, PRIVILEGE_NAME, OBJECT_NAME)
     SELECT 'DEVELOPER', PRIVILEGE_NAME, OBJECT_NAME FROM _SYS_DI.T_DEFAULT_CONTAINER_USER_PRIVILEGES;
   CALL _SYS_DI#LIVE.GRANT_CONTAINER_API_PRIVILEGES('LIVE_TEST', #DEVELOPER, _SYS_DI.T_NO_PARAMETERS, ?, ?, ?);
   ```

6. **Open the tunnel** on your computer. Add the line `127.0.0.1 hana.test` to its hosts file first, and leave the tunnel open during the tests.

   ```bash
   ssh -N -L 39015:localhost:39015 -L 8090:localhost:8090 <user>@<server>
   ```

7. **Create the package** `live_test` for the test of the repository. As `SYSTEM` in the tenant, let the developer create packages for a moment:

   ```sql
   GRANT REPO.READ, REPO.MAINTAIN_NATIVE_PACKAGES ON ".REPO_PACKAGE_ROOT" TO DEVELOPER;
   ```

   Create it with the REST API. `curl` asks for the password:

   ```bash
   API=http://hana.test:8090/sap/hana/xs/dt/base
   TOKEN=$(curl -s -u DEVELOPER -c cookies.txt -D - -o /dev/null -H "X-CSRF-Token: Fetch" $API/info | sed -n 's/^x-csrf-token: *//Ip' | tr -d '\r')
   curl -b cookies.txt -H "X-CSRF-Token: $TOKEN" -H "Content-Type: application/json" -H "Slug: live_test" \
     -d '{"Name": "live_test", "Directory": "true"}' $API/file/
   rm cookies.txt
   ```

   Then leave the developer the privileges for this package only:

   ```sql
   REVOKE REPO.READ, REPO.MAINTAIN_NATIVE_PACKAGES ON ".REPO_PACKAGE_ROOT" FROM DEVELOPER;
   GRANT REPO.READ, REPO.EDIT_NATIVE_OBJECTS, REPO.ACTIVATE_NATIVE_OBJECTS, REPO.MAINTAIN_NATIVE_PACKAGES
     ON "live_test" TO DEVELOPER;
   ```

   One test needs change tracking and is skipped without it. An administrator turns it on under **Settings** of SAP HANA Application Lifecycle Management (`/sap/hana/xs/lm`). The test leaves an empty open change list behind, so turn it off again.

SAP HANA starts with the machine. Give it about seven minutes: on the test system, one service waited for five minutes at each start and then went on by itself.

### Connection

Put the connection into `.env.live` in the root of the repository. Git ignores the file. Never commit it, and never paste its values into an issue. A connection error names the address of the system, so remove that before you post one.

```ini
HANA_TEST_HOST=localhost
HANA_TEST_PORT=39015
HANA_TEST_USER=DEVELOPER
HANA_TEST_PASSWORD=
# TLS is on by default. Turn it off only inside of an encrypted tunnel,
# or name the certificate authority of the system in HANA_TEST_CA.
HANA_TEST_TLS=false

# XS Classic, with its own user if it is not the developer above
HANA_TEST_XSC_URL=http://hana.test:8090
HANA_TEST_XSC_USER=
HANA_TEST_XSC_PASSWORD=
# A package for the test that writes. Leave it out to only read
HANA_TEST_XSC_PACKAGE=live_test

# HDI, with its own user if it is not the developer above
HANA_TEST_HDI_CONTAINER=LIVE_TEST
HANA_TEST_HDI_USER=
HANA_TEST_HDI_PASSWORD=
# The application user of the container, for the test of a service binding:
# the default privileges for the schema, and none for the API of the container
HANA_TEST_HDI_APP_USER=
HANA_TEST_HDI_APP_PASSWORD=

HANA_TEST_NOPRIV_USER=NO_RIGHTS
HANA_TEST_NOPRIV_PASSWORD=

# The probes, which create tables and routines in the developer's schema, and files in the container
HANA_TEST_PROBES=
```

* Connect to the SQL port of the tenant itself. The system database would send the driver to an address that a tunnel does not reach.
* Each user logs in once per run and interface, because repeated failures lock a user. Correct a wrong password before you run the tests again.

### Stand-ins

A live feature gets its access as a parameter: `SqlConnection` (`src/connectivity/sql.ts`) or `HttpClient` (`src/connectivity/http.ts`). Its unit tests pass `standInSql` or `standInHttp` from `test/helpers/live-stand-ins.ts` with small replies. Write these replies yourself: never copy a response, host or user of a real system.

## Packaging

* `.vscodeignore` is an allow list: the VSIX holds only the files it names (`out/src/`, `syntaxes/`, `resources/`, `snippets/`, `images/`, the language configurations and the TypeScript server plugin). A new runtime file ships only once it is listed there.

## README, Roadmap and User Guide

* The README says what the extension does, and `docs/guide/` how it behaves in detail. A change that users notice updates the guide in the same pull request.
* The README changes only for a new capability that a user would look for, or when its text becomes wrong. The roadmap changes only when a plan is added, dropped or shipped.
* Change the sentence that covers the topic instead of adding one after it.
* `npm test` fails when the README or the roadmap gets too long (`test/document-length.test.ts`). Move details to the guide first. If a new capability or plan still doesn't fit, propose a higher limit for the file in your pull request and say why.

## User Guide Website

The [website of the user guide](https://l1asis.github.io/vscode-sap-hana-dev-tools/) is built from `docs/guide/` with VitePress. Its setup and dependencies are in `site/` and are not part of the extension. To preview it:

```bash
cd site
npm ci
npm run dev
```

* `npm run dev` shows your edits at once. Its warnings about `optimizeDeps` and `@localSearchIndex` are harmless. `npm run build` builds the site as it is published and fails on links that lead to no page or heading. `npm run preview` then serves the result.
* The Markdown files are the only source, and they must read the same on GitHub. Write relative links and no components of VitePress. Links to other files of the repository, such as the specs, lead to GitHub on the site.
* The sidebar is read from the tables in `docs/guide/README.md`: each heading is a group, and each row a page. A new page appears in the sidebar once it has a row there.
* `docs/guide/settings.md` has every setting of `package.json`, in the same groups. After a change there, run `npm run build:settings-guide`: it writes the type, default and values of each setting, and adds a heading for a new one. Write the text and the examples by hand. `test/settings-guide.test.ts` checks the facts and formats every example. The line above an example says what it shows: `Before:`, or a value such as ``With `"upper"` (default):``.
* `docs/guide/file-types.md` has every file type of `docs/specs/artifacts/artifact-registry.md`. For a new one, add a row such as ``| | `.suffix` | Description | | |`` to its group and run `npm run build:file-types-guide`, which writes the icon, what the extension does with it, and the platforms. `test/file-types-guide.test.ts` checks the page.
* Code blocks take the colors of the grammars in `syntaxes/`. Use `sql` for SQL and SQLScript, and the language of the file type for other artifacts, such as `hdbtable`.
* A pull request that changes the guide or the site builds it (`.github/workflows/site.yml`). A release publishes it. To publish corrections in between, run the workflow **User Guide Website** on `main`.

## Pictures of the README and the Guide

The recordings and images in `docs/media` are made by a script, so make one again when a change alters what it shows. The script needs x64 Linux or WSL and a packaged extension:

```bash
npx @vscode/vsce package -o demo.vsix
bash scripts/demo/record.sh demo.vsix rename          # one scene, or several names
bash scripts/demo/record.sh demo.vsix                 # all scenes
```

* Each folder in `scripts/demo/scenes/` is a scene, and `docs/media` has its result under the same name. `scene.mjs` says what happens, `workspace/` holds the files shown, with the settings of the scene in `.vscode/settings.json`. A scene with one frame becomes a PNG, any other a GIF.
* `scripts/demo/record.mjs` has the tools for the scenes. It drives VS Code in a headless browser (code-server and Playwright) and takes one screenshot per settled state, so the speed of your machine does not change the timing. `type`, `typeCommand` and `typeAnswer` show each character, and `clickOn` shows the way of the mouse: use them for what the viewer should follow, and the others for the steps between. `settings.json` holds the editor settings of all scenes.
* A new recording shows one feature in 5 to 15 seconds and stays under 3.5 MB. Most need less than 2 MB. It stands in the section of its feature in the guide, with an alt text that says what happens. `test/media.test.ts` checks the files.
* A scene with a connection needs no SAP HANA system. Its `database.cjs` replaces the database driver of the extension with the stand-ins of the tests, and the `prepare` of its `scene.mjs` can start the one for the XS Classic repository with `scripts/demo/repository.mjs`. Packaging the extension compiles these too. Use only made-up hosts, users and errors, and check on a system that it reports such an error at the same place.
* Pinned tools are downloaded into `~/.cache/sap-hana-demo` (`DEMO_CACHE` picks another folder). Delete the folder to remove them.
* `DEMO_OUT=<folder>` writes the results there instead of `docs/media`, and `DEMO_JOBS` says how many scenes run at a time (default 3).
* `DEMO_DEBUG=<existing folder>` keeps every distinct frame there, and a screenshot of the window when a scene fails.

## Specs, Facts and Citations

* Specs live in `docs/specs/` and follow `docs/specs/SPEC_RULES.md`. Read a feature's spec before changing its code.
* SAP documentation may be read, not republished. Take facts from it (names, syntax, keys, types, values) and write descriptions, samples and fixtures in your own words. Never copy SAP's sentences or examples.
* When a source helps, cite the SAP guide by name, with its topic and section or pages: `> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement" § Syntax`. Comments, specs and tests state the fact itself and never point to local paths, issue numbers, pull requests or commits. `test/provenance.test.ts` checks every tracked file.
* Sources outside the SAP HANA guides (npm packages, SAP sample repositories, Help Portal pages) get a row in `docs/specs/EXTERNAL_SOURCES.md`.
* A new product or brand name in shipped text goes into `TRADEMARKS.md` in the same PR (`test/trademarks.test.ts`).

## Commit Message Convention

We follow **Conventional Commits** (`<type>(<optional scope>): <description>`) for clean changelog generation. Emojis are completely optional, but welcome—if you use them, place them after the colon so automated changelog parsers can still read the commit type.

**Allowed Commit Types:**

* `feat`: ✨ A new feature
* `fix`: 🐛 A bug fix
* `docs`: 📝 Documentation-only changes
* `style`: 🎨 Formatting, missing semi-colons, whitespace, etc. (no code logic changes)
* `refactor`: ♻️ A code change that neither fixes a bug nor adds a feature
* `perf`: ⚡ A code change that improves performance
* `test`: ✅ Adding missing tests or correcting existing tests
* `build`: 📦 Changes that affect the build system or external dependencies
* `ci`: 👷 Changes to CI configuration files and scripts
* `chore`: 🔧 Other changes that don't modify `src` or `test` files
* `revert`: ⏪ Reverts a previous commit

**Examples:**

* `feat(grammar): ✨ add highlighting for ...`
* `feat(formatter): support ...`
* `fix(formatter): 🐛 preserve trailing semicolon behavior in ...`
* `docs(specs): 📝 specify ...`
* `test(formatter): ✅ add regression fixture for ...`
