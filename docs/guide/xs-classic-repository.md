# XS Classic Repository

Check, activate, save and delete the files of your workspace in the XS Classic repository of a SAP HANA system. The errors of the repository appear in the **Problems** view, on their lines.

The files of your workspace stay the source. Every command sends their content as it is on your disk, and saves open changes first.

## Before the first file

1. **Add the repository to a connection.** Create a [connection](connections.md) and choose [**XS Classic**](connections.md#xs-classic) in its list.
2. **Select the connection** for the file, or set a default one. Without one, the first command asks.
3. **Say where the packages start.** The extension finds it out from files that declare a namespace. Otherwise, the first command asks for the package of your file and writes the answer to [`hanasql.repositoryRoot`](settings.md#hanasqlrepositoryroot).

Your user needs these privileges on the packages: `REPO.READ`, `REPO.EDIT_NATIVE_OBJECTS` and `REPO.ACTIVATE_NATIVE_OBJECTS`, and `REPO.MAINTAIN_NATIVE_PACKAGES` to create packages. When one is missing, the message names it.

## Commands

Right-click a file, several files or a folder in the Explorer and open **SAP HANA Repository**. The same menu is in the editor, and the Command Palette lists the commands under **SAP HANA Repository**. They appear once a connection has XS Classic.

| Command | What it does | Who sees the change |
| :--- | :--- | :--- |
| **Check** | Checks whether the files can be activated | Nobody. Nothing stays in the repository |
| **Activate** | Activates the files together: all of them, or none | Everyone |
| **Save Without Activating** | Saves an inactive version | You alone. The active version stays as it is |
| **Regenerate** | Generates the runtime objects of the active version again, for example after a change of a table that a procedure reads | Everyone |
| **Activate Inactive Files…** | Activates what you saved without activating, in a package and the packages below it | Everyone |
| **Delete…** | Deletes one file in the repository after a confirmation. Your local file stays | Everyone. A deleted table loses its data |

For a folder, a list shows the files that differ from the repository, and you choose. Missing packages are created with the first file. **Check** asks before it creates one, because the package stays.

## Errors

- **They are the repository's own errors**, with the source `SAP HANA repository`. The [checks](checks.md) of the extension work without a connection and are shown next to them.
- **Several files report all of their errors at once.** When one file has an error, nothing is activated, and the active versions stay as they are.
- **An error can be in another file:** removing a column makes a view invalid that reads it. The error is then shown in the view, when it is in your workspace. **Check** doesn't look at such dependent files. Only **Activate** does.
- **Not every error has a position.** Without one, the name that the message mentions is marked, or the first line.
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
- The repository stores the line ends of text files as LF. A difference in line ends alone doesn't count as a change.
- Download of packages and a comparison of whole folders are planned.
- HDI containers have no repository. Deploying to them is planned as well.

## Learn more

The [specification](../specs/connectivity/xsc-repository.md) has every request, error code and rule.
