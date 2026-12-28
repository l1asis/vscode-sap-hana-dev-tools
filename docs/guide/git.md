# Git and SAP HANA

Bring the files that you changed in Git to the database with one command, let SAP HANA check them before each commit, and get a reminder after a branch switch.

This works for the [XS Classic repository](xs-classic-repository.md) and for [HDI containers](hdi-deployment.md), also when one Git repository has files for both.

## Before the first file

1. **Set up the files** as described for [XS Classic](xs-classic-repository.md#before-the-first-file) or [HDI](hdi-deployment.md#before-the-first-file).
2. **Select a connection** for the folder, or set a [default one](settings.md#hanasqldefaultconnection).

The Git support of VS Code has to be turned on, which it is by default.

## Commands

Open the menu **…** of the repository in the **Source Control** view and choose **SAP HANA**. The Command Palette lists the commands under **SAP HANA Git**. They appear once a connection has XS Classic or an HDI container.

| Command | What it does |
| :--- | :--- |
| **Activate or Deploy Changed Files…** | Compares the changed files with the database and brings the ones that you choose there |
| **Check Changed Files** | Asks SAP HANA whether it accepts the changes, and changes no object |
| **Turn Check Before Commits On or Off** | Runs the same check before each commit of this repository |

## Activate or deploy changed files

The list has the files that you changed, added or deleted, staged or not, and that differ from the database. After a branch switch, it also has the files that the switch changed.

- **One request:** the files of an XS Classic repository or HDI module are activated or deployed together: all of them, or none. So a view can move from a table that you delete to a new one in the same step.
- **A deleted file** is deleted in the repository or undeployed from the container. **A renamed file** is a deleted and a new one: choose both.
- **Files with a warning** have a version in the database that doesn't come from your workspace. A colleague may have changed them. They are not selected at first.

### Before something is lost

A message asks you before the request when it would:

- delete a table, or a column with its data. SAP HANA itself gives no warning then
- remove files with their database objects
- replace a version that someone else activated or deployed
- change a productive system

> **A renamed column loses its data.** For SAP HANA, it is a removed column and a new, empty one. In HDI, a `.hdbmigrationtable` can keep the data.

## Check before each commit

Run **Turn Check Before Commits On or Off**. From then on, SAP HANA checks the staged files of each commit, also when you commit in a terminal or another program. An error stops the commit, and is shown in the terminal and in the **Problems** view.

- **Nothing is activated or deployed.** The commit can still fail or be undone, and the database can't follow that.
- **VS Code has to be open** with the repository. It asks for the password when it doesn't have it yet.
- **Only an error of SAP HANA stops a commit.** When the system can't be reached, you cancel the login, or VS Code is closed, the commit goes on with a note.
- **Productive systems are left out**, because a check writes temporary files.
- **What the files need must be in the database.** When you committed a new table without activating it, a view that reads it has an error.

To commit in spite of an error, run `git commit --no-verify`.

For XS Classic, the check doesn't find objects outside of the commit that a change breaks, and it leaves out deleted files. For HDI it does both.

### When the repository has its own hooks

The check is a Git hook with the name `pre-commit`. When there is one already, or a tool such as Husky manages the hooks, nothing is changed. A message then offers **Copy Lines**: add them to that hook, which has to be a shell script. In the repositories of colleagues who have not turned the check on, the lines do nothing.

## After a branch switch or pull

When Git changed files for a connection, a message names their number. **Show Files** compares them with the database and shows the list. Nothing is activated or deployed without you.

The message also appears after a merge, rebase or reset, and not after your own commits. Files that you leave out stay in the list of **Activate or Deploy Changed Files…**.

To turn the message off, choose **Don't Ask Again**, or set [`hanasql.git.askAfterSwitch`](settings.md#hanasqlgitaskafterswitch) to `false`.

## Several people on one system

The files of your branch and the state of a shared system are two different things. So the extension always compares with the database, and never assumes that it has the state of your last branch. When everyone works on the same tables, a system or container of your own saves you from replacing each other's versions.

## Limits

- Files in submodules are not included. Open the submodule as a repository of its own.
- Going back to an older branch can fail for a `.hdbmigrationtable`: SAP HANA refuses a lower version of the table.
- The files have to be in a folder that is open in VS Code.

## Learn more

The [specification](../specs/connectivity/git-changes.md) has every rule.
