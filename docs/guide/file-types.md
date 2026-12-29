# File types and icons

Every file type that the extension knows, with its icon, what the file is for, and the platforms that use it.

The icons show in the Explorer and on the tabs where your file icon theme has none for the file type. Objects in the [database catalog](catalog.md) have the icon of their file type, too: a table that of `.hdbtable`, a procedure that of `.hdbprocedure`.

**HDI** in the last column includes the database modules of XS Advanced. What the extension does with each file type is in the [README](../../README.md#supported-file-types).

## Colors

The color of an icon hints at the kind of file:

| Color | Files |
| :--- | :--- |
| Blue | SQL, tables and their data, views, indexes and collections |
| Violet | Code and what runs it: procedures, functions, triggers, CDS, XSJS, OData services and jobs. Also sequences, synonyms and migration tables |
| Teal | Calculation views and other models, flowgraphs and replication tasks |
| Sky blue | Remote and virtual tables, table history, statistics, public synonyms |
| Green | Roles, privileges and access rules |
| Orange | Configuration, namespaces and schemas |
| Amber | Configuration of virtual objects, OAuth and application sites |
| Red | Text analysis, text mining and search |
| Gray | Scenarios of other SAP HANA tools |

## SQL and SQLScript

| Icon | File type | What it is | Platforms |
| :---: | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/sql.svg"><img src="../../images/icons/sql.svg" alt="" width="24" height="24"></picture> | `.sql` | SQL statements and SQLScript blocks | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbprocedure.svg"><img src="../../images/icons/hdbprocedure.svg" alt="" width="24" height="24"></picture> | `.hdbprocedure` | Procedure | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbfunction.svg"><img src="../../images/icons/hdbfunction.svg" alt="" width="24" height="24"></picture> | `.hdbfunction` | Scalar or table function | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbfunction.svg"><img src="../../images/icons/hdbfunction.svg" alt="" width="24" height="24"></picture> | `.hdbscalarfunction` | Scalar function. HDI has `.hdbfunction` | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtablefunction.svg"><img src="../../images/icons/hdbtablefunction.svg" alt="" width="24" height="24"></picture> | `.hdbtablefunction` | Table function. HDI has `.hdbfunction` | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdblibrary.svg"><img src="../../images/icons/hdblibrary.svg" alt="" width="24" height="24"></picture> | `.hdblibrary` | SQLScript library with functions, procedures and variables | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtrigger.svg"><img src="../../images/icons/hdbtrigger.svg" alt="" width="24" height="24"></picture> | `.hdbtrigger` | Trigger of a table or view | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbschedulerjob.svg"><img src="../../images/icons/hdbschedulerjob.svg" alt="" width="24" height="24"></picture> | `.hdbschedulerjob` | Job that runs a procedure on a schedule | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbafllangprocedure.svg"><img src="../../images/icons/hdbafllangprocedure.svg" alt="" width="24" height="24"></picture> | `.hdbafllangprocedure` | Procedure that calls a function of the Application Function Library (AFL) | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbprocedure.svg"><img src="../../images/icons/hdbprocedure.svg" alt="" width="24" height="24"></picture> | `.procedure` | Procedure as XML, the older format of XS Classic | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbprocedure.svg"><img src="../../images/icons/hdbprocedure.svg" alt="" width="24" height="24"></picture> | `.proceduretemplate` | Template for procedures, with placeholders for tables, views and columns | XS Classic |

## Tables

| Icon | File type | What it is | Platforms |
| :---: | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtable.svg"><img src="../../images/icons/hdbtable.svg" alt="" width="24" height="24"></picture> | `.hdbtable` | Table, with classic or HDI syntax | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbmigrationtable.svg"><img src="../../images/icons/hdbmigrationtable.svg" alt="" width="24" height="24"></picture> | `.hdbmigrationtable` | Table with a version and the statements that lead to it from the one before | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbdropcreatetable.svg"><img src="../../images/icons/hdbdropcreatetable.svg" alt="" width="24" height="24"></picture> | `.hdbdropcreatetable` | Table that a changed definition drops and creates again, which works only while it is empty | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtabletype.svg"><img src="../../images/icons/hdbtabletype.svg" alt="" width="24" height="24"></picture> | `.hdbtabletype` | Table type | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbstructure.svg"><img src="../../images/icons/hdbstructure.svg" alt="" width="24" height="24"></picture> | `.hdbstructure` | Table type of XS Classic. HDI has `.hdbtabletype` | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbindex.svg"><img src="../../images/icons/hdbindex.svg" alt="" width="24" height="24"></picture> | `.hdbindex` | Index | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbfulltextindex.svg"><img src="../../images/icons/hdbfulltextindex.svg" alt="" width="24" height="24"></picture> | `.hdbfulltextindex` | Full-text index | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbconstraint.svg"><img src="../../images/icons/hdbconstraint.svg" alt="" width="24" height="24"></picture> | `.hdbconstraint` | Constraint of a table, such as a foreign key | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbstatistics.svg"><img src="../../images/icons/hdbstatistics.svg" alt="" width="24" height="24"></picture> | `.hdbstatistics` | Data statistics, which help SAP HANA to plan queries | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsystemversioning.svg"><img src="../../images/icons/hdbsystemversioning.svg" alt="" width="24" height="24"></picture> | `.hdbsystemversioning` | System versioning, which keeps the old rows of a table | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbapplicationtime.svg"><img src="../../images/icons/hdbapplicationtime.svg" alt="" width="24" height="24"></picture> | `.hdbapplicationtime` | Period in which each row of a table is valid | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbcollection.svg"><img src="../../images/icons/hdbcollection.svg" alt="" width="24" height="24"></picture> | `.hdbcollection` | Collection of JSON documents | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbcollectionindex.svg"><img src="../../images/icons/hdbcollectionindex.svg" alt="" width="24" height="24"></picture> | `.hdbcollectionindex` | Index of a collection | SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbcollectionadjindex.svg"><img src="../../images/icons/hdbcollectionadjindex.svg" alt="" width="24" height="24"></picture> | `.hdbcollectionadjindex` | Adjacency index of a collection | SAP HANA Cloud |

## Table data

| Icon | File type | What it is | Platforms |
| :---: | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtabledata.svg"><img src="../../images/icons/hdbtabledata.svg" alt="" width="24" height="24"></picture> | `.hdbtabledata` | Import of CSV files into tables | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbti.svg"><img src="../../images/icons/hdbti.svg" alt="" width="24" height="24"></picture> | `.hdbti` | Import of CSV files into tables. HDI has `.hdbtabledata` | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtid.svg"><img src="../../images/icons/hdbtid.svg" alt="" width="24" height="24"></picture> | `.hdbtid` | Table import data, older than `.hdbti` | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtim.svg"><img src="../../images/icons/hdbtim.svg" alt="" width="24" height="24"></picture> | `.hdbtim` | Table import schema, older than `.hdbti` | XS Classic |

## Views and sequences

| Icon | File type | What it is | Platforms |
| :---: | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbview.svg"><img src="../../images/icons/hdbview.svg" alt="" width="24" height="24"></picture> | `.hdbview` | View, with classic or HDI syntax | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbprojectionview.svg"><img src="../../images/icons/hdbprojectionview.svg" alt="" width="24" height="24"></picture> | `.hdbprojectionview` | View of the columns of one object, also in another schema | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbprojectionviewconfig.svg"><img src="../../images/icons/hdbprojectionviewconfig.svg" alt="" width="24" height="24"></picture> | `.hdbprojectionviewconfig` | The object that a projection view reads | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbresultcache.svg"><img src="../../images/icons/hdbresultcache.svg" alt="" width="24" height="24"></picture> | `.hdbresultcache` | Cache for the result of a view or function | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbresultcache.svg"><img src="../../images/icons/hdbresultcache.svg" alt="" width="24" height="24"></picture> | `.hdbviewcache` | Cache for the result of a view. HDI has `.hdbresultcache` | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsequence.svg"><img src="../../images/icons/hdbsequence.svg" alt="" width="24" height="24"></picture> | `.hdbsequence` | Sequence, with classic or HDI syntax | XS Classic, HDI, SAP HANA Cloud |

## CDS

| Icon | File type | What it is | Platforms |
| :---: | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbdd.svg"><img src="../../images/icons/hdbdd.svg" alt="" width="24" height="24"></picture> | `.hdbdd` | CDS document of XS Classic: entities, types, views and associations | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbcds.svg"><img src="../../images/icons/hdbcds.svg" alt="" width="24" height="24"></picture> | `.hdbcds` | CDS document of XS Advanced | HDI |

## Modeling

| Icon | File type | What it is | Platforms |
| :---: | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbcalculationview.svg"><img src="../../images/icons/hdbcalculationview.svg" alt="" width="24" height="24"></picture> | `.hdbcalculationview` | Calculation view | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/calculationview.svg"><img src="../../images/icons/calculationview.svg" alt="" width="24" height="24"></picture> | `.calculationview` | Calculation view of XS Classic. HDI has `.hdbcalculationview` | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/attributeview.svg"><img src="../../images/icons/attributeview.svg" alt="" width="24" height="24"></picture> | `.attributeview` | Attribute view. HDI has calculation views | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/analyticview.svg"><img src="../../images/icons/analyticview.svg" alt="" width="24" height="24"></picture> | `.analyticview` | Analytic view. HDI has calculation views | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbgraphworkspace.svg"><img src="../../images/icons/hdbgraphworkspace.svg" alt="" width="24" height="24"></picture> | `.hdbgraphworkspace` | Graph workspace: the tables with the vertices and edges of a graph | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbflowgraph.svg"><img src="../../images/icons/hdbflowgraph.svg" alt="" width="24" height="24"></picture> | `.hdbflowgraph` | Flowgraph: steps that read, change and write data | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbflowgraphtemplate.svg"><img src="../../images/icons/hdbflowgraphtemplate.svg" alt="" width="24" height="24"></picture> | `.hdbflowgraphtemplate` | Palette of own nodes for flowgraphs | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbreptask.svg"><img src="../../images/icons/hdbreptask.svg" alt="" width="24" height="24"></picture> | `.hdbreptask` | Replication task: copies tables from a remote source | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xscdataflow.svg"><img src="../../images/icons/xscdataflow.svg" alt="" width="24" height="24"></picture> | `.dataflow` | Flow of data provisioning | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/dqconfig.svg"><img src="../../images/icons/dqconfig.svg" alt="" width="24" height="24"></picture> | `.dqconfig` | Data quality configuration. HDI has `.hdbflowgraph` | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/aflpmml.svg"><img src="../../images/icons/aflpmml.svg" alt="" width="24" height="24"></picture> | `.aflpmml` | Model of the Application Function Library (AFL), older than `.hdbflowgraph` | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbdecisiontable.svg"><img src="../../images/icons/hdbdecisiontable.svg" alt="" width="24" height="24"></picture> | `.hdbruldec` | Decision table | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbdecisiontable.svg"><img src="../../images/icons/hdbdecisiontable.svg" alt="" width="24" height="24"></picture> | `.decrule` | Decision table, another suffix | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbdecisiontable.svg"><img src="../../images/icons/hdbdecisiontable.svg" alt="" width="24" height="24"></picture> | `.hdbdecisiontable` | Decision table, another suffix | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/epmmodel.svg"><img src="../../images/icons/epmmodel.svg" alt="" width="24" height="24"></picture> | `.epmmodel` | EPM model | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/epmquerysource.svg"><img src="../../images/icons/epmquerysource.svg" alt="" width="24" height="24"></picture> | `.epmquerysource` | Query source of an EPM model | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/halmscenario.svg"><img src="../../images/icons/halmscenario.svg" alt="" width="24" height="24"></picture> | `.halmscenario` | Scenario of application lifecycle management | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/pvsscenario.svg"><img src="../../images/icons/pvsscenario.svg" alt="" width="24" height="24"></picture> | `.pvsscenario` | Scenario of Operational Process Intelligence | XS Classic |

## Synonyms and schemas

| Icon | File type | What it is | Platforms |
| :---: | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsynonym.svg"><img src="../../images/icons/hdbsynonym.svg" alt="" width="24" height="24"></picture> | `.hdbsynonym` | Synonym for an object, often in another schema | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsynonymconfig.svg"><img src="../../images/icons/hdbsynonymconfig.svg" alt="" width="24" height="24"></picture> | `.hdbsynonymconfig` | The objects that synonyms stand for | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsynonymconfig.svg"><img src="../../images/icons/hdbsynonymconfig.svg" alt="" width="24" height="24"></picture> | `.hdbsynonymtemplate` | Template of a `.hdbsynonymconfig` file | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbpublicsynonym.svg"><img src="../../images/icons/hdbpublicsynonym.svg" alt="" width="24" height="24"></picture> | `.hdbpublicsynonym` | Public synonym | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsysbicsynonym.svg"><img src="../../images/icons/hdbsysbicsynonym.svg" alt="" width="24" height="24"></picture> | `.hdbsysbicsynonym` | Synonym in the schema `_SYS_BIC`, for applications that still read it | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdblogicalschema.svg"><img src="../../images/icons/hdblogicalschema.svg" alt="" width="24" height="24"></picture> | `.hdblogicalschema` | Name that stands for a schema, for example in synonyms | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdblogicalschemaconfig.svg"><img src="../../images/icons/hdblogicalschemaconfig.svg" alt="" width="24" height="24"></picture> | `.hdblogicalschemaconfig` | The schema that a logical schema stands for | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbschema.svg"><img src="../../images/icons/hdbschema.svg" alt="" width="24" height="24"></picture> | `.hdbschema` | Schema | XS Classic |

## Remote and virtual objects

| Icon | File type | What it is | Platforms |
| :---: | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualtable.svg"><img src="../../images/icons/hdbvirtualtable.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualtable` | Virtual table for a table of a remote source | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualtableconfig.svg"><img src="../../images/icons/hdbvirtualtableconfig.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualtableconfig` | The remote table of a virtual table | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbremotetablereplica.svg"><img src="../../images/icons/hdbremotetablereplica.svg" alt="" width="24" height="24"></picture> | `.hdbremotetablereplica` | Replica of the remote table of a virtual table | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbfabricvirtualtable.svg"><img src="../../images/icons/hdbfabricvirtualtable.svg" alt="" width="24" height="24"></picture> | `.hdbfabricvirtualtable` | Replica that SAP HANA Cloud manages, for a virtual table | SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbfabricvirtualtableconfig.svg"><img src="../../images/icons/hdbfabricvirtualtableconfig.svg" alt="" width="24" height="24"></picture> | `.hdbfabricvirtualtableconfig` | Configuration of a `.hdbfabricvirtualtable` file | SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualfunction.svg"><img src="../../images/icons/hdbvirtualfunction.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualfunction` | Virtual function, which runs in a remote source | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualfunctionconfig.svg"><img src="../../images/icons/hdbvirtualfunctionconfig.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualfunctionconfig` | The remote source of a virtual function | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualprocedure.svg"><img src="../../images/icons/hdbvirtualprocedure.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualprocedure` | Virtual procedure, which runs in a remote source | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualprocedureconfig.svg"><img src="../../images/icons/hdbvirtualprocedureconfig.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualprocedureconfig` | The remote source of a virtual procedure | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbremotesource.svg"><img src="../../images/icons/hdbremotesource.svg" alt="" width="24" height="24"></picture> | `.hdbremotesource` | Remote source for Hadoop | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualpackagehadoop.svg"><img src="../../images/icons/hdbvirtualpackagehadoop.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualpackagehadoop` | Virtual package for Hadoop | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualpackagesparksql.svg"><img src="../../images/icons/hdbvirtualpackagesparksql.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualpackagesparksql` | Virtual package for SparkSQL | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbmrjob.svg"><img src="../../images/icons/hdbmrjob.svg" alt="" width="24" height="24"></picture> | `.hdbmrjob` | MapReduce job for Hadoop. New files are `.hdbvirtualpackagehadoop` | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbmrjob.svg"><img src="../../images/icons/hdbmrjob.svg" alt="" width="24" height="24"></picture> | `.hdbhadoopmrjob` | MapReduce job for Hadoop, another suffix | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbmrjob.svg"><img src="../../images/icons/hdbmrjob.svg" alt="" width="24" height="24"></picture> | `.hdbrmjob` | MapReduce job for Hadoop, another suffix | XS Classic |

## Roles and privileges

| Icon | File type | What it is | Platforms |
| :---: | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbrole.svg"><img src="../../images/icons/hdbrole.svg" alt="" width="24" height="24"></picture> | `.hdbrole` | Role, with classic syntax or as JSON for HDI | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbroleconfig.svg"><img src="../../images/icons/hdbroleconfig.svg" alt="" width="24" height="24"></picture> | `.hdbroleconfig` | The schemas that a role refers to | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbgrants.svg"><img src="../../images/icons/hdbgrants.svg" alt="" width="24" height="24"></picture> | `.hdbgrants` | Privileges that the HDI Deployer grants to the users of a container | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbgrants.svg"><img src="../../images/icons/hdbgrants.svg" alt="" width="24" height="24"></picture> | `.hdbsynonymgrantor` | Older name of `.hdbgrants` | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbrevokes.svg"><img src="../../images/icons/hdbrevokes.svg" alt="" width="24" height="24"></picture> | `.hdbrevokes` | Privileges that the HDI Deployer revokes, before it reads `.hdbgrants` | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbanalyticprivilege.svg"><img src="../../images/icons/hdbanalyticprivilege.svg" alt="" width="24" height="24"></picture> | `.hdbanalyticprivilege` | Analytic privilege: the rows of calculation views that a user may see | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/analyticprivilege.svg"><img src="../../images/icons/analyticprivilege.svg" alt="" width="24" height="24"></picture> | `.analyticprivilege` | Analytic privilege of XS Classic. HDI has `.hdbanalyticprivilege` | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbstructuredprivilege.svg"><img src="../../images/icons/hdbstructuredprivilege.svg" alt="" width="24" height="24"></picture> | `.hdbstructuredprivilege` | Analytic privilege as SQL | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbstructuredfilter.svg"><img src="../../images/icons/hdbstructuredfilter.svg" alt="" width="24" height="24"></picture> | `.hdbstructuredfilter` | Structured filter: a condition for the rows of views, as SQL | HDI, SAP HANA Cloud |

## Text and search

| Icon | File type | What it is | Platforms |
| :---: | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextconfig.svg"><img src="../../images/icons/hdbtextconfig.svg" alt="" width="24" height="24"></picture> | `.hdbtextconfig` | Configuration of the text analysis | XS Classic, HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextdict.svg"><img src="../../images/icons/hdbtextdict.svg" alt="" width="24" height="24"></picture> | `.hdbtextdict` | Dictionary of the text analysis | XS Classic, HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextrule.svg"><img src="../../images/icons/hdbtextrule.svg" alt="" width="24" height="24"></picture> | `.hdbtextrule` | Extraction rules of the text analysis | XS Classic, HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextinclude.svg"><img src="../../images/icons/hdbtextinclude.svg" alt="" width="24" height="24"></picture> | `.hdbtextinclude` | Part of extraction rules that several files share | XS Classic, HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextlexicon.svg"><img src="../../images/icons/hdbtextlexicon.svg" alt="" width="24" height="24"></picture> | `.hdbtextlexicon` | Word list for extraction rules | XS Classic, HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextminingconfig.svg"><img src="../../images/icons/hdbtextminingconfig.svg" alt="" width="24" height="24"></picture> | `.hdbtextminingconfig` | Configuration of the text mining | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextminingconfig.svg"><img src="../../images/icons/hdbtextminingconfig.svg" alt="" width="24" height="24"></picture> | `.textminingconfig` | Configuration of the text mining. HDI has `.hdbtextminingconfig` | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsearchruleset.svg"><img src="../../images/icons/hdbsearchruleset.svg" alt="" width="24" height="24"></picture> | `.hdbsearchruleset` | Rules of a search, for the procedure `EXECUTE_SEARCH_RULE_SET` | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsearchruleset.svg"><img src="../../images/icons/hdbsearchruleset.svg" alt="" width="24" height="24"></picture> | `.searchruleset` | Rules of a search. HDI has `.hdbsearchruleset` | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbeshconfig.svg"><img src="../../images/icons/hdbeshconfig.svg" alt="" width="24" height="24"></picture> | `.hdbeshconfig` | Configuration of the enterprise search | HDI, SAP HANA Cloud |

## XS applications

| Icon | File type | What it is | Platforms |
| :---: | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsjs.svg"><img src="../../images/icons/xsjs.svg" alt="" width="24" height="24"></picture> | `.xsjs` | Server-side JavaScript that answers HTTP requests | XS Classic, XS Advanced |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsjslib.svg"><img src="../../images/icons/xsjslib.svg" alt="" width="24" height="24"></picture> | `.xsjslib` | Library of server-side JavaScript | XS Classic, XS Advanced |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsodata.svg"><img src="../../images/icons/xsodata.svg" alt="" width="24" height="24"></picture> | `.xsodata` | OData service | XS Classic, XS Advanced |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsxmla.svg"><img src="../../images/icons/xsxmla.svg" alt="" width="24" height="24"></picture> | `.xsxmla` | XMLA service | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsapp.svg"><img src="../../images/icons/xsapp.svg" alt="" width="24" height="24"></picture> | `.xsapp` | Marks the root folder of an application | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsaccess.svg"><img src="../../images/icons/xsaccess.svg" alt="" width="24" height="24"></picture> | `.xsaccess` | Who can reach the application, and how users log in | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsprivileges.svg"><img src="../../images/icons/xsprivileges.svg" alt="" width="24" height="24"></picture> | `.xsprivileges` | Privileges of the application | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsjob.svg"><img src="../../images/icons/xsjob.svg" alt="" width="24" height="24"></picture> | `.xsjob` | Schedule for an XSJS function or a procedure | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xssqlcc.svg"><img src="../../images/icons/xssqlcc.svg" alt="" width="24" height="24"></picture> | `.xssqlcc` | SQL connection with a user of its own | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xshttpdest.svg"><img src="../../images/icons/xshttpdest.svg" alt="" width="24" height="24"></picture> | `.xshttpdest` | HTTP destination for outgoing requests | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xssecurestore.svg"><img src="../../images/icons/xssecurestore.svg" alt="" width="24" height="24"></picture> | `.xssecurestore` | Secure store of the application for confidential values | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsoauthappconfig.svg"><img src="../../images/icons/xsoauthappconfig.svg" alt="" width="24" height="24"></picture> | `.xsoauthappconfig` | OAuth application that an XS application calls | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsoauthclientconfig.svg"><img src="../../images/icons/xsoauthclientconfig.svg" alt="" width="24" height="24"></picture> | `.xsoauthclientconfig` | OAuth client of the application | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsoauthclientflavor.svg"><img src="../../images/icons/xsoauthclientflavor.svg" alt="" width="24" height="24"></picture> | `.xsoauthclientflavor` | Steps of the OAuth protocol for a client | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsappsite.svg"><img src="../../images/icons/xsappsite.svg" alt="" width="24" height="24"></picture> | `.xsappsite` | Application site, such as a launchpad | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xswidget.svg"><img src="../../images/icons/xswidget.svg" alt="" width="24" height="24"></picture> | `.xswidget` | Catalog of widgets for application sites | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextbundle.svg"><img src="../../images/icons/hdbtextbundle.svg" alt="" width="24" height="24"></picture> | `.hdbtextbundle` | Texts of the user interface, for translation | XS Classic |

## Project files

Files without an icon in this table have that of your file icon theme.

| Icon | File type | What it is | Platforms |
| :---: | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdiconfig.svg"><img src="../../images/icons/hdiconfig.svg" alt="" width="24" height="24"></picture> | `.hdiconfig` | The build plug-in for each file type of an HDI container | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdinamespace.svg"><img src="../../images/icons/hdinamespace.svg" alt="" width="24" height="24"></picture> | `.hdinamespace` | Rules for the namespace of the objects in a folder | HDI, SAP HANA Cloud |
|  | `.hdiignore` | Files that the HDI Deployer leaves out | HDI, SAP HANA Cloud |
|  | `undeploy.json` | Deleted files whose objects the HDI Deployer may remove | HDI, SAP HANA Cloud |
|  | `*.hanadiagram.json` | [Database diagram](database-diagram.md) of this extension | XS Classic, HDI, SAP HANA Cloud |
