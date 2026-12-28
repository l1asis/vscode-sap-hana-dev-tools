# Working in a Team

Work on one SAP HANA project with several people, using branches and pull requests on GitHub or merge requests on GitLab. This page calls both of them requests.

Three rules carry the whole workflow:

1. **Git has the truth.** The database follows the files, never the other way round.
2. **Each branch has its own place in the database**, so that nobody overwrites the work of others.
3. **Only `main` goes to shared systems.**

For HDI, all three are easy to keep. For XS Classic, the second one needs a system for each developer, because a system has only one active version of each file. See [XS Classic](#xs-classic).

The commands that this page names are explained in [Git and SAP HANA](git.md).

## HDI

### Containers

| Container | Who deploys to it | What it has |
| :--- | :--- | :--- |
| One for each developer | The developer, from VS Code | The current branch |
| One for the checks of requests | Only the pipeline | The request that is being checked. It is emptied before each check |
| One for tests | Only the pipeline | `main` |
| Production | The release of your application | A released version |

In SAP HANA Cloud and XS Advanced, a container is a service instance of the service `hana` with the plan `hdi-shared`. On a system without them, an HDI administrator creates it. Give each developer a [connection](connections.md) with their own container.

### The way of a change

1. **Create a branch** from the latest `main`. Keep it short: a few days, not weeks.
2. **Work and deploy** to your own container as often as you like, also before you commit.
3. **Commit** with [**Commit & Deploy**](git.md#commit-and-activate-in-one-step), or turn on the [check before each commit](git.md#check-before-each-commit).
4. **Open a request.** The pipeline deploys the branch to the empty container for checks. That finds files that you forgot to commit, and those that only work because of something old in your container.
5. **Review.** To try the change, the reviewer switches to the branch and chooses **Show Files** in the [message](git.md#after-a-branch-switch-or-pull). The files then go to the container of the reviewer.
6. **Merge.** The pipeline deploys `main` to the container for tests.
7. **Pull `main`.** The same message offers what the others changed.

## XS Classic

**With a system for each developer**, for example SAP HANA, express edition, the steps are the same as for HDI, with **Commit & Activate**. Only the pipeline is different, see [Limits](#limits).

**On a shared system**, a branch separates the files in Git but not in the database: what you activate is there for everyone. These habits help:

- **Split the work by package**, so that two people rarely change the same file.
- **Keep branches very short**, and pull before you activate.
- **Take the warning about another version seriously.** Someone else activated the file. Talk to them before you replace it.
- **Check more, activate less.** **Check Changed Files** shows the errors and changes no object.
- **After a merge, one person activates `main`** on the shared system. Then its state is that of `main` again.

Bring the packages to test and productive systems as you did before, for example with delivery units.

## Reviews

What SAP HANA does not tell you, a reviewer should look for:

- **Removed or renamed columns and tables.** Their data is lost with the deployment, and SAP HANA gives no warning. In HDI, a `.hdbmigrationtable` can keep the data.
- **Deleted HDI files.** The HDI Deployer leaves them in the container unless `undeploy.json` names them, and the pipeline still passes. So a request that deletes or renames a file also adds the old path to `undeploy.json`. **Activate or Deploy Changed Files…** undeploys deleted files without it, so your own container doesn't show that the entry is missing.
- **Versions of a `.hdbmigrationtable`.** When two branches both add version 5, the second one to merge needs version 6. With the same number and other columns, the check in the empty container passes, but the deployment of `main` to the container for tests fails.

## Settings on GitHub and GitLab

- **Protect `main`:** changes only through requests, with a review and a passed pipeline.
- **Check requests in the state after the merge.** Two requests can pass alone and fail together: one removes a column, and the other adds a view that reads it. A merge queue on GitHub or a merge train on GitLab finds that before the merge.
- **Name owners** for the packages or modules in a `CODEOWNERS` file, so that the right people are asked for a review.

## Sample pipelines

Both samples deploy the HDI module in the folder `db` with SAP's `@sap/hdi-deploy`. Requests go to the container for checks, and `main` goes to the one for tests.

> **The first command removes everything from the container for checks, with all data.** Use a container that nothing else needs.

### Prepare the module

The `package.json` of the module needs the deployer, a database driver and a start script. Commit the `package-lock.json` too.

```json
{
  "name": "db",
  "private": true,
  "scripts": { "start": "node node_modules/@sap/hdi-deploy/" },
  "dependencies": { "@sap/hdi-deploy": "^5.7.0", "hdb": "^2.26.4" }
}
```

### Prepare the credentials

Create a service key for each of the two containers, and put it into this frame, in place of `{ … }`:

```json
{ "hana": [{ "name": "db", "tags": ["hana"], "credentials": { … } }] }
```

Without a service key, the credentials need `host`, `port`, `schema` (the name of the container), `hdi_user` and `hdi_password`, and `"encrypt": true` for an encrypted connection.

Save the results in the settings of the repository, never in a file of it:

| | GitHub | GitLab |
| :--- | :--- | :--- |
| Where | Secrets of GitHub Actions | CI/CD variables of the type **File** |
| Container for checks | `HDI_CHECK` | `HDI_CHECK`, not protected, so that branches can use it |
| Container for tests | `HDI_TEST` | `HDI_TEST`, protected |

Everyone who can push a branch can use the credentials for checks. So they must not open anything else, and production doesn't belong into this pipeline.

### GitHub Actions

`.github/workflows/database.yml`:

```yaml
name: Database
on:
  pull_request:
  merge_group:
  push:
    branches: [main]
permissions:
  contents: read
defaults:
  run:
    shell: bash
    working-directory: db
jobs:
  check:
    if: github.event_name != 'push'
    runs-on: ubuntu-latest
    # one request at a time, and the others wait
    concurrency:
      group: hdi-check
      queue: max
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci
      - name: Empty the container, then deploy
        env:
          VCAP_SERVICES: ${{ secrets.HDI_CHECK }}
        run: |
          mkdir -p empty/src
          npm start -- --exit --root empty --auto-undeploy
          npm start -- --exit
  deploy:
    if: github.event_name == 'push'
    runs-on: ubuntu-latest
    concurrency: hdi-test
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci
      - name: Deploy
        env:
          VCAP_SERVICES: ${{ secrets.HDI_TEST }}
        run: npm start -- --exit
```

GitHub gives no secrets to requests from forks, so their check fails.

### GitLab CI/CD

`.gitlab-ci.yml`:

```yaml
.database:
  image: node:24
  before_script:
    - cd db
    - npm ci

check-database:
  extends: .database
  stage: test
  # one request at a time, and the others wait
  resource_group: hdi-check
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
  script:
    - export VCAP_SERVICES_FILE_PATH="$HDI_CHECK"
    - mkdir -p empty/src
    - npm start -- --exit --root empty --auto-undeploy
    - npm start -- --exit

deploy-database:
  extends: .database
  stage: deploy
  resource_group: hdi-test
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
  script:
    - export VCAP_SERVICES_FILE_PATH="$HDI_TEST"
    - npm start -- --exit
```

### Adapt them

- **A database in your own network** needs a runner that reaches it. Set `runs-on: self-hosted` on GitHub, or the `tags` of your runner on GitLab. Don't use such a runner for a public repository: a request could run any program on it.
- **SAP HANA Cloud** accepts connections only from allowed IP addresses. Those of the runner have to be among them.
- **Files that need other services**, such as `.hdbgrants` or a `.hdbsynonymconfig` with `schema.configure`, need the credentials of these services in the same frame. Set the variable `TARGET_CONTAINER` to the name of the container then, here `db`.
- **Tests** of your procedures and views fit after the last command of the check.
- **Node.js:** `@sap/hdi-deploy` 5.7 supports the versions 20, 22 and 24.

## Limits

- **The extension works only in VS Code.** It has no program for a pipeline.
- **The check before a commit doesn't replace a pipeline.** Each developer turns it on for themselves, can skip it, and checks against their own database.
- **The samples are for HDI.** `@sap/hdi-deploy` doesn't cover XS Classic, where a pipeline needs scripts of your own.
- **The commands of the samples were tested** with a container on SAP HANA 2.0 SPS 08, but not yet on SAP HANA Cloud. The two files themselves have not run on GitHub or GitLab. Try them with a container for checks first.
