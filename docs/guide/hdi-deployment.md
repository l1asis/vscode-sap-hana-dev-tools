# Deploy to an HDI Container

Deploy a file or a folder from the editor, without building the whole module. The errors of the container appear in the **Problems** view, on their lines. You can also undeploy files, and compare a file with its deployed version.

Your workspace stays the source. Open changes are saved first.

## Before the first file

1. **Add a connection with the container.** The easiest way is [a service binding or a service key](connections.md#add-a-connection-from-a-service-binding).
2. **Select the connection** for the file, or set a default one. Without one, the command asks.

The files need a `.hdiconfig`, as for every deployment. The commands take it from your workspace, together with the `.hdinamespace` files that apply.

The HDI user of a service binding has all privileges. Another user needs the default privileges for the API of the container. When one is missing, the message says what an administrator of the container has to grant.

## Commands

Right-click a file, several files or a folder in the Explorer and open **SAP HANA HDI Container**. The same menu is in the editor, and the Command Palette lists the commands under **SAP HANA HDI**. They appear once a connection has an HDI container.

| Command | What it does |
| :--- | :--- |
| **Deploy** | Deploys the files together: all of them, or none |
| **Compare with Deployed Version** | Opens the deployed version next to your file |
| **Undeploy…** | Removes files and their database objects from the container, after a confirmation |
| **Deploy Module with @sap/hdi-deploy** | Runs the HDI Deployer of the module, see [Whole modules](#whole-modules) |

## Deploy

- **A file** is always deployed, also when it hasn't changed. **A folder** deploys only the files that differ from the container.
- **The [checks](checks.md) run first.** When they find errors, you choose whether to deploy anyway.
- **What the file depends on must be there.** When it needs another new file, select both, or their folder.
- **Nothing is undeployed.** When you delete a file in your workspace, its objects stay in the container until you choose **Undeploy…**, or [**Activate or Deploy Changed Files…**](git.md) for a Git repository.
- **Left out of a folder:** `node_modules`, the files of Git, and what `.hdiignore` names.

When a deployment fails, the container keeps its objects as they were.

### Errors

![Deploying a folder: the container doesn't know a column of a view, and the error is on its line. After the fix, both files are deployed](../media/deploy.gif)

- **They are the container's own errors**, with the source `SAP HANA HDI`.
- **An error can be in another file:** when you remove a column, a view that reads it becomes invalid. The error is shown in the view, when it is in your workspace.
- **Not every error has a position.** Without one, the name that the message mentions is marked, or the first line.
- **Show Log** opens the output channel **SAP HANA HDI** with every message of the deployment.
- The errors of a file go away with its next deployment, and when you close it.

### Wait and cancel

A container runs one deployment at a time. When someone else is deploying, the progress names the user, and yours starts afterwards.

**Cancel** stops a deployment, and nothing of it stays. SAP HANA can't always do that at once, for example when the deployment waits for a table that another session has locked. A message then says that it goes on in the database.

## Undeploy

> **The data of a table is lost** when you undeploy its file.

Before anything happens, a message lists:

- the tables whose data is lost
- the other files that depend on your selection and are undeployed as well
- all database objects that disappear

For a folder, you first choose from its deployed files. Those that are no longer in your workspace are selected already. For a file that you have deleted, use the folder that it was in.

Your local files stay.

## Whole modules

**Deploy** covers the files that you work on. The HDI Deployer of SAP, `@sap/hdi-deploy`, does more: it grants privileges from `.hdbgrants` files, reads `undeploy.json`, and includes reusable modules.

When a module has it in its `node_modules`, choose **Deploy Module with @sap/hdi-deploy**, or deploy the folder of the module and choose it there. It runs in a terminal and needs Node.js. Its errors appear in the **Problems** view too.

> The deployer takes the container from the `default-env.json` of the module, **not from the selected connection**. A message shows this container first. It is left out when one of your connections has the same container and the role `development` or `test`.

Some files need the deployer: a `.hdbsynonymtemplate`, and configuration files with keys such as `schema.configure`, whose values come from other services. **Deploy** refuses them.

## Productive systems

A connection with the role `productive` asks before every deployment.

## Limits

- SAP HANA Cloud has the same interface for HDI containers, but it has not been tested on a real system yet.
- **Compare** works with one file at a time.
- All files of a command must belong to the same module.

## Learn more

The [specification](../specs/connectivity/hdi-deployment.md) has every call, privilege and rule.
