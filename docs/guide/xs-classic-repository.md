# XS Classic Repository

Download one, several or all packages of an XS Classic repository into your workspace, see what differs, and check, activate, save and delete files in it. The errors of the repository appear in the **Problems** view, on their lines.

The files of your workspace stay the source. Every command works with their content as it is on your disk, and saves open changes first.

Are your files only in the system so far? [From an XS Classic system to Git](from-system-to-git.md) leads you through the first steps.

## Before the first file

1. **Add the repository to a connection.** Create a [connection](connections.md) and choose [**XS Classic**](connections.md#xs-classic) in its list.
2. **Select the connection** for the file, or set a default one. Without one, the first command asks.
3. **Say where the packages start.** The extension finds it out from files that declare a namespace. Otherwise, the first command asks and writes the answer to [`hanasql.repositoryRoot`](settings.md#hanasqlrepositoryroot). The package `a.b` is always the folder `a/b` below that place.

Your user needs these privileges on the packages: `REPO.READ`, `REPO.EDIT_NATIVE_OBJECTS` and `REPO.ACTIVATE_NATIVE_OBJECTS`, and `REPO.MAINTAIN_NATIVE_PACKAGES` to create packages. When one is missing, the message names it.

## Browse the packages

Open the **SAP HANA** view in the activity bar and expand a connection with XS Classic, then **Packages**. This logs in, and shows the packages and files that you may read. Files that you saved without activating are marked as inactive.

![Browsing the packages of a connection: opening a procedure from the repository, selecting two packages, and downloading them together into folders of the workspace](../media/packages.gif)

- Select a file to read it. It opens read-only. To change it, [edit it in the workspace](#edit-a-file).
- The context menu of a package or file has the commands below. The arrow with the cloud downloads.
- Hold `Ctrl` (`Cmd` on macOS) or `Shift` to select several. **Download** gets all of them. The other commands use the one that you clicked.
- A package is read once. **Refresh** reads it again.

## Download packages

| What | How |
| :--- | :--- |
| **One package** | **Download Package…** in the menu of a package in the view or of a folder in the Explorer. From the Command Palette, you type its name |
| **Several packages and files** | Select them in the view, and choose **Download** in their menu |
| **All packages** | **Download Packages…** in the menu of **Packages** or from the Command Palette. Clear those that you don't need. `sap` has the content that SAP delivers and is not selected: it can hold tens of thousands of files |

The packages below a package are always included.

- New files are written at once.
- When local files would be overwritten, a list shows them first. Only the selected ones are replaced. Those with your own changes are marked and not selected.
- You get what you see in the repository: your inactive version of a file if you have one, else the active version.
- You can cancel. The files that are there by then are complete.
- When you may not read a package, the message at the end names it. The others are downloaded.

A file that changes while the list is open is kept, and a message names it.

**Without an open folder,** you choose one, and VS Code opens it. If it opens in Restricted Mode, trust the folder: until then, the extension is off. Then open the **SAP HANA** view, and the download continues. After an hour, or when the connection is not in your user settings, start it again.

## Edit a file

Choose **Edit in Workspace** in the menu of a file under **Packages**. It is also the pencil in the title of the read-only editor, and in the Command Palette while that editor is active.

- **The file is not in your workspace yet:** it is downloaded into the folder of its package and opened.
- **It is there:** your file is opened and never overwritten. When it is not the same as in the repository, a message says why, and **Compare** shows the difference.

[**Activate** or **Save Without Activating**](#commands) brings your change to the repository. Without an open folder, you choose one first, as for a [download](#download-packages).

## Compare with the repository

**A file:** right-click it and choose **SAP HANA Repository > Compare with Repository**. When there are several versions, choose one: your inactive version, the active one, or an older one with its time and user.

**A folder or package:** the same command shows the files that differ in the view **Compare with Repository**. Without a difference, a message says so.

| Group | Meaning |
| :--- | :--- |
| **Changed on Both Sides** | You and someone else changed the file. Also a file with other content whose origin the extension doesn't know, for example after a fresh checkout |
| **Changed in the Repository** | Someone else activated or deleted it, and yours is unchanged |
| **Changed in the Workspace** | You changed it |
| **Only in the Repository** | New there, or deleted in your workspace |
| **Only in the Workspace** | New in your workspace |
| **Saved, Not Active** | Your file is the same as your inactive version |

Select a file to see the difference. The menu of a file, or of several selected ones, downloads, checks or activates them. They leave the list when they are the same as in the repository. For changes that you make elsewhere, choose **Refresh**.

**Update from Repository…** gets the files that changed only in the repository, new ones included. A list shows them before anything changes. A file that was deleted there is deleted in your workspace only if you select it.

## Commands

Right-click a file, several files or a folder in the Explorer and open **SAP HANA Repository**. The same menu is in the editor, and the Command Palette lists the commands under **SAP HANA Repository**. They appear once a connection has XS Classic.

These commands change the repository, except for **Check**:

| Command | What it does | Who sees the change |
| :--- | :--- | :--- |
| **Check** | Checks whether the files can be activated | Nobody. Nothing stays in the repository |
| **Activate** | Activates the files together: all of them, or none | Everyone |
| **Save Without Activating** | Saves an inactive version | You alone. The active version stays as it is |
| **Regenerate** | Generates the runtime objects of the active version again, for example after a change of a table that a procedure reads | Everyone |
| **Activate Inactive Files…** | Activates what you saved without activating, in a package and the packages below it | Everyone |
| **Delete…** | Deletes one file in the repository after a confirmation. Your local file stays | Everyone. A deleted table loses its data |

For a folder, a list shows the files that differ from the repository, and you choose. Missing packages are created with the first file. **Check** asks before it creates one, because the package stays.

For the files that you changed or deleted in Git, see [Git and SAP HANA](git.md).

## Errors

![Activating a procedure: SAP HANA doesn't know a column, and the error is on its line. After the fix, the procedure is active](../media/activate.gif)

- **They are the repository's own errors**, with the source `SAP HANA repository`. The [checks](checks.md) of the extension work without a connection and are shown next to them.
- **Several files report all of their errors at once.** When one file has an error, nothing is activated, and the active versions stay as they are.
- **An error can be in another file:** removing a column makes a view invalid that reads it. The error is then shown in the view, when it is in your workspace. **Check** doesn't look at such dependent files. Only **Activate** does.
- **Not every error has a position.** Without one, the name that the message mentions is marked, for example that of a missing table. When the file doesn't show clearly which name it is, the first line is marked.
- The errors of a file go away with its next check or activation, and when you close it.

## When the repository has another version

The extension remembers which version of the repository each local file had last. When someone else activated a newer one, nothing is written, and a message asks you:

- **Compare** opens both versions side by side.
- **Overwrite** replaces the version that you saw. If yet another one has appeared since, the extension asks again.
- Closing the message changes nothing.

You are asked too when a file has other content than the repository and the extension has never seen it before, for example after a fresh checkout. When both are equal, it just continues.

> **An old inactive version:** when you saved a file without activating it and someone else activates the same file, SAP HANA doesn't activate your inactive version any more. Your local file is not affected. Activate it with **Activate**.

## Change lists

When change tracking is on in the system, **Activate** and **Delete…** ask for a change list:

- one of your open change lists
- a new open change list, with a description
- a new change list that is released at once

A file in an open change list stays in it until the list is released in SAP HANA Application Lifecycle Management, so you are not asked for it again. If the list belongs to another user, a confirmation shows it.

With change tracking, your user also needs the system privileges `REPO.MODIFY_CHANGE` and `REPO.MODIFY_OWN_CONTRIBUTION`.

## Activate on save

Nothing is activated on save by default. To turn it on for a connection, open **SAP HANA: Edit Connection…** and choose **Activate on save**.

- Only a save that you start counts, not an automatic one.
- Files that belong together are better activated with **Activate**: each on its own could fail.
- After a refused or cancelled login it pauses, until one of the commands works again.

## Productive systems

A connection with the role `productive` asks before every activation, deletion or other change, also on save.

## Limits

- Files need a suffix and a package. The repository doesn't take names with characters such as `&`, `?` or `:`, and package names have only letters, digits, hyphens and underscores.
- The repository stores the line ends of text files as LF, so new files have LF. A file that is overwritten keeps the CRLF that it had. A difference in line ends alone doesn't count as a change.
- A workspace folder can't stand for a package such as `a.b`. Open the folder above `a`.
- Windows doesn't allow some names, such as `con.txt`, and Windows and macOS take `A.txt` and `a.txt` for the same file. Such files are left out of a download, and a message names them.
- HDI containers have no repository. See [Deploy to an HDI container](hdi-deployment.md).

## Learn more

The [specification](../specs/connectivity/xsc-repository.md) has every request, error code and rule.
