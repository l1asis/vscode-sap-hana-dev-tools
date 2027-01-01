# From an XS Classic System to Git

Your source files are only in the repository of an XS Classic system, and you want to have them in Git and work on them in VS Code. This page leads you from an empty folder to the first change that is active in the system and committed in Git.

You need the address of the system, a user with the [privileges for the packages](xs-classic-repository.md#before-the-first-file), and Git on your computer.

If you come from SAP HANA studio, look at [what is where](#what-is-where) first.

## 1. Open an empty folder and connect

1. Create an empty folder, and choose **File > Open Folder…** to open it. If VS Code opens it in Restricted Mode, choose **Manage** and trust the folder. Until then, the extension is off.
2. Open **SAP HANA** in the activity bar and [add a connection](connections.md#add-a-connection). If you have the system in SAP HANA studio, you can [import it](connections.md#import-connections-from-sap-hana-studio) from there.
3. Choose [**XS Classic**](connections.md#xs-classic) in the list of the connection, and enter the address of the XS Classic server.
4. Choose **Test Connection**, and then **Save**.

The steps below use a connection with the name `DEV`.

## 2. Download the packages

1. Expand the connection in the view, and choose **Download Packages…** in the menu of **Packages**.
2. Clear the packages that don't belong to your project, and confirm:
   - `sap` has the content that SAP delivers. It is not selected.
   - `system-local` has content that stays in this one system, such as generated files.
   - Packages of other vendors are not yours to change, and each update replaces them.
3. The extension asks where the packages start. Choose your folder. The package `shop.data` is then the folder `shop/data`.

If you saved files in the system without activating them, you get these versions and not the active ones. [Download packages](xs-classic-repository.md#download-packages) has all details.

## 3. Set the connection for the folder

The download has created the file `.vscode/settings.json` with your answer from the last step. Open it, and add the name of your connection:

```json
{
  "hanasql.repositoryRoot": ".",
  "hanasql.defaultConnection": "DEV"
}
```

Without the second line, the extension asks for a connection for each file that you activate.

**Commit this file.** It has no address, user or password: the connection is in your own settings, and its password in the secret storage of VS Code. When your colleagues name their connections `DEV` too, the file works for all of them. More settings that a team can share are in [Settings](settings.md#for-a-whole-team).

## 4. Create the Git repository

1. Open **Source Control** in the activity bar and choose **Initialize Repository**.
2. Enter a message such as `Add the packages of DEV`, and choose **Commit**. VS Code asks whether to stage all changes. Choose **Yes**.
3. Bring the repository to your server:
   - **GitHub:** choose **Publish Branch**, and then a private repository.
   - **GitLab and others:** create an empty repository there, run **Git: Add Remote…** with its address, and then choose **Publish Branch**.

> **Look through the files before you publish them.** Some developers write passwords or internal addresses into their code, and a commit keeps them for good.

Everyone else clones this repository and adds a connection `DEV` of their own. They don't download the packages again.

## 5. Change a file, activate it and commit it

1. Open the file in the Explorer. If you found it under **Packages**, choose **Edit in Workspace** in its menu: the files there are read-only.
2. Change it and save it. This changes only your local file.
3. Right-click in the editor and choose **SAP HANA Repository > Activate**. If SAP HANA finds an error, it is [on its line](xs-classic-repository.md#errors), and the active version stays as it is.
4. Commit the file in **Source Control**, and choose **Sync Changes** to push it.

You can also do steps 3 and 4 together: [**Commit & Activate**](git.md#commit-and-activate-in-one-step) is behind the arrow next to **Commit**.

**Colleagues who still change files in the system** don't change them in Git. Right-click the folder of a package and choose **SAP HANA Repository > Update from Repository…** to get their changes, and commit them.

## What is where

| SAP HANA studio | VS Code | What it has |
| :--- | :--- | :--- |
| **Repositories** | **Packages** below the connection | The source files in the system |
| **Systems > Content** | **Packages** too | The part of these files that is for modeling, such as calculation views |
| **Systems > Catalog** | **Catalog** below the connection | The objects of the database, such as tables and procedures |
| **Project Explorer** | **Explorer** | The files on your computer |

The extension has nothing for **Security** and **Provisioning** in the view **Systems**, and no SQLScript debugger. [Debug a procedure](sql-console.md#debug-a-procedure) says how to use one from SAP.

**Source file and object:** the repository has the file `ORDERS.hdbtable`. Its activation creates the table, which is in the catalog. To change the table, change the file and activate it again. Objects that someone created with an SQL statement have no file, so a download doesn't get them. **Open Definition** in the [catalog](catalog.md#work-with-an-object) shows how they are built.

**Saving is different:** in a shared project, studio brings each file that you save to the repository as an inactive version. VS Code saves only on your computer, unless you turn on [Activate on save](xs-classic-repository.md#activate-on-save). **Activate** or **Save Without Activating** brings the file to the system.

## What has to be local

**The source files that you work on.** Git, and everything that looks at several files at once, such as [navigation and renames](navigation-and-rename.md), need them on your computer. So download whole packages, not single files.

**Not the data.** The tables with their content stay in the database, and nothing of it gets into Git.

**For HDI, there is nothing to download.** The files of the project are the source already, and the container has only what was deployed from them. Clone the project, and go on with [Deploy to an HDI container](hdi-deployment.md).

## Where to go next

- [Git and SAP HANA](git.md): activate all changed files together, let SAP HANA check them before each commit, and get a reminder after a branch switch.
- [Working in a team](team-workflow.md#xs-classic): branches and requests, with a system for each developer or a shared one.
- [XS Classic repository](xs-classic-repository.md): every command, change lists and productive systems.
- [Migration between XS Classic and HDI](migration.md): when XS Classic is not where your project should stay.
