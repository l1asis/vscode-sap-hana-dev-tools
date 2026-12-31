# File types and icons

Every file type that the extension knows, with its icon, what the file is for, what the extension does with it, and the platforms that use it.

The icons show in the Explorer and on the tabs where your file icon theme has none for the file type. Objects in the [database catalog](catalog.md) have the icon of their file type, too: a table that of `.hdbtable`, a procedure that of `.hdbprocedure`.

**HDI** in the last column includes the database modules of XS Advanced.

## What you get

| In the tables | What it means |
| :--- | :--- |
| Colors | [Highlighting](highlighting.md) |
| Formatting | **Format Document** and format on save. See [Formatting](formatting.md) |
| Checks | At least the [syntax](checks.md#syntax). SQL, SQLScript, XSJS, calculation views and others have [more checks](checks.md) |
| Completion | Completion and hover: everything of [SQL and SQLScript](intellisense.md), or the keywords, keys and object names of [other file types](intellisense.md#other-file-types) |

XS Classic files that HDI doesn't have, or that have another suffix there, also show a [migration hint](migration.md#rename-files).

## Colors of the icons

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

| Icon | File type | What it is | What you get | Platforms |
| :---: | :--- | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/sql.svg"><img src="../../images/icons/sql.svg" alt="" width="24" height="24"></picture> | `.sql` | SQL statements and SQLScript blocks | Colors, formatting, checks, completion | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbprocedure.svg"><img src="../../images/icons/hdbprocedure.svg" alt="" width="24" height="24"></picture> | `.hdbprocedure` | Procedure | Colors, formatting, checks, completion | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbfunction.svg"><img src="../../images/icons/hdbfunction.svg" alt="" width="24" height="24"></picture> | `.hdbfunction` | Scalar or table function | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbfunction.svg"><img src="../../images/icons/hdbfunction.svg" alt="" width="24" height="24"></picture> | `.hdbscalarfunction` | Scalar function. HDI has `.hdbfunction` | Colors, formatting, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtablefunction.svg"><img src="../../images/icons/hdbtablefunction.svg" alt="" width="24" height="24"></picture> | `.hdbtablefunction` | Table function. HDI has `.hdbfunction` | Colors, formatting, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdblibrary.svg"><img src="../../images/icons/hdblibrary.svg" alt="" width="24" height="24"></picture> | `.hdblibrary` | SQLScript library with functions, procedures and variables | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtrigger.svg"><img src="../../images/icons/hdbtrigger.svg" alt="" width="24" height="24"></picture> | `.hdbtrigger` | Trigger of a table or view | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbschedulerjob.svg"><img src="../../images/icons/hdbschedulerjob.svg" alt="" width="24" height="24"></picture> | `.hdbschedulerjob` | Job that runs a procedure on a schedule | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbafllangprocedure.svg"><img src="../../images/icons/hdbafllangprocedure.svg" alt="" width="24" height="24"></picture> | `.hdbafllangprocedure` | Procedure that calls a function of the Application Function Library (AFL) | Colors, formatting, checks, completion | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbprocedure.svg"><img src="../../images/icons/hdbprocedure.svg" alt="" width="24" height="24"></picture> | `.procedure` | Procedure as XML, the older format of XS Classic | Colors, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbprocedure.svg"><img src="../../images/icons/hdbprocedure.svg" alt="" width="24" height="24"></picture> | `.proceduretemplate` | Template for procedures, with placeholders for tables, views and columns | Colors, completion | XS Classic |

## Tables

| Icon | File type | What it is | What you get | Platforms |
| :---: | :--- | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtable.svg"><img src="../../images/icons/hdbtable.svg" alt="" width="24" height="24"></picture> | `.hdbtable` | Table, with classic or HDI syntax | Colors, formatting, checks, completion | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbmigrationtable.svg"><img src="../../images/icons/hdbmigrationtable.svg" alt="" width="24" height="24"></picture> | `.hdbmigrationtable` | Table with a version and the statements that lead to it from the one before | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbdropcreatetable.svg"><img src="../../images/icons/hdbdropcreatetable.svg" alt="" width="24" height="24"></picture> | `.hdbdropcreatetable` | Table that a changed definition drops and creates again, which works only while it is empty | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtabletype.svg"><img src="../../images/icons/hdbtabletype.svg" alt="" width="24" height="24"></picture> | `.hdbtabletype` | Table type | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbstructure.svg"><img src="../../images/icons/hdbstructure.svg" alt="" width="24" height="24"></picture> | `.hdbstructure` | Table type of XS Classic. HDI has `.hdbtabletype` | Colors, formatting, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbindex.svg"><img src="../../images/icons/hdbindex.svg" alt="" width="24" height="24"></picture> | `.hdbindex` | Index | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbfulltextindex.svg"><img src="../../images/icons/hdbfulltextindex.svg" alt="" width="24" height="24"></picture> | `.hdbfulltextindex` | Full-text index | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbconstraint.svg"><img src="../../images/icons/hdbconstraint.svg" alt="" width="24" height="24"></picture> | `.hdbconstraint` | Constraint of a table, such as a foreign key | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbstatistics.svg"><img src="../../images/icons/hdbstatistics.svg" alt="" width="24" height="24"></picture> | `.hdbstatistics` | Data statistics, which help SAP HANA to plan queries | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsystemversioning.svg"><img src="../../images/icons/hdbsystemversioning.svg" alt="" width="24" height="24"></picture> | `.hdbsystemversioning` | System versioning, which keeps the old rows of a table | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbapplicationtime.svg"><img src="../../images/icons/hdbapplicationtime.svg" alt="" width="24" height="24"></picture> | `.hdbapplicationtime` | Period in which each row of a table is valid | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbcollection.svg"><img src="../../images/icons/hdbcollection.svg" alt="" width="24" height="24"></picture> | `.hdbcollection` | Collection of JSON documents | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbcollectionindex.svg"><img src="../../images/icons/hdbcollectionindex.svg" alt="" width="24" height="24"></picture> | `.hdbcollectionindex` | Index of a collection | Colors, formatting, checks, completion | SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbcollectionadjindex.svg"><img src="../../images/icons/hdbcollectionadjindex.svg" alt="" width="24" height="24"></picture> | `.hdbcollectionadjindex` | Adjacency index of a collection | Colors, formatting, checks, completion | SAP HANA Cloud |

## Table data

| Icon | File type | What it is | What you get | Platforms |
| :---: | :--- | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtabledata.svg"><img src="../../images/icons/hdbtabledata.svg" alt="" width="24" height="24"></picture> | `.hdbtabledata` | Import of CSV files into tables | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbti.svg"><img src="../../images/icons/hdbti.svg" alt="" width="24" height="24"></picture> | `.hdbti` | Import of CSV files into tables. HDI has `.hdbtabledata` | Colors, formatting, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtid.svg"><img src="../../images/icons/hdbtid.svg" alt="" width="24" height="24"></picture> | `.hdbtid` | Table import data, older than `.hdbti` | Colors, formatting, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtim.svg"><img src="../../images/icons/hdbtim.svg" alt="" width="24" height="24"></picture> | `.hdbtim` | Table import schema, older than `.hdbti` | Colors, formatting, checks | XS Classic |

## Views and sequences

| Icon | File type | What it is | What you get | Platforms |
| :---: | :--- | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbview.svg"><img src="../../images/icons/hdbview.svg" alt="" width="24" height="24"></picture> | `.hdbview` | View, with classic or HDI syntax | Colors, formatting, checks, completion | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbprojectionview.svg"><img src="../../images/icons/hdbprojectionview.svg" alt="" width="24" height="24"></picture> | `.hdbprojectionview` | View of the columns of one object, also in another schema | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbprojectionviewconfig.svg"><img src="../../images/icons/hdbprojectionviewconfig.svg" alt="" width="24" height="24"></picture> | `.hdbprojectionviewconfig` | The object that a projection view reads | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbresultcache.svg"><img src="../../images/icons/hdbresultcache.svg" alt="" width="24" height="24"></picture> | `.hdbresultcache` | Cache for the result of a view or function | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbviewcache.svg"><img src="../../images/icons/hdbviewcache.svg" alt="" width="24" height="24"></picture> | `.hdbviewcache` | Cache for the result of a view. HDI has `.hdbresultcache` | Colors, formatting, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsequence.svg"><img src="../../images/icons/hdbsequence.svg" alt="" width="24" height="24"></picture> | `.hdbsequence` | Sequence, with classic or HDI syntax | Colors, formatting, checks, completion | XS Classic, HDI, SAP HANA Cloud |

## CDS

| Icon | File type | What it is | What you get | Platforms |
| :---: | :--- | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbdd.svg"><img src="../../images/icons/hdbdd.svg" alt="" width="24" height="24"></picture> | `.hdbdd` | CDS document of XS Classic: entities, types, views and associations | Colors, formatting, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbcds.svg"><img src="../../images/icons/hdbcds.svg" alt="" width="24" height="24"></picture> | `.hdbcds` | CDS document of XS Advanced | Colors, formatting, checks, completion | HDI |

## Modeling

| Icon | File type | What it is | What you get | Platforms |
| :---: | :--- | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbcalculationview.svg"><img src="../../images/icons/hdbcalculationview.svg" alt="" width="24" height="24"></picture> | `.hdbcalculationview` | Calculation view | Colors, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/calculationview.svg"><img src="../../images/icons/calculationview.svg" alt="" width="24" height="24"></picture> | `.calculationview` | Calculation view of XS Classic. HDI has `.hdbcalculationview` | Colors, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/attributeview.svg"><img src="../../images/icons/attributeview.svg" alt="" width="24" height="24"></picture> | `.attributeview` | Attribute view. HDI has calculation views | Colors, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/analyticview.svg"><img src="../../images/icons/analyticview.svg" alt="" width="24" height="24"></picture> | `.analyticview` | Analytic view. HDI has calculation views | Colors, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbgraphworkspace.svg"><img src="../../images/icons/hdbgraphworkspace.svg" alt="" width="24" height="24"></picture> | `.hdbgraphworkspace` | Graph workspace: the tables with the vertices and edges of a graph | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbflowgraph.svg"><img src="../../images/icons/hdbflowgraph.svg" alt="" width="24" height="24"></picture> | `.hdbflowgraph` | Flowgraph: steps that read, change and write data | Colors, checks, completion | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbflowgraphtemplate.svg"><img src="../../images/icons/hdbflowgraphtemplate.svg" alt="" width="24" height="24"></picture> | `.hdbflowgraphtemplate` | Palette of own nodes for flowgraphs | Colors, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbreptask.svg"><img src="../../images/icons/hdbreptask.svg" alt="" width="24" height="24"></picture> | `.hdbreptask` | Replication task: copies tables from a remote source | Colors, checks | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xscdataflow.svg"><img src="../../images/icons/xscdataflow.svg" alt="" width="24" height="24"></picture> | `.dataflow` | Flow of data provisioning | Colors, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/dqconfig.svg"><img src="../../images/icons/dqconfig.svg" alt="" width="24" height="24"></picture> | `.dqconfig` | Data quality configuration. HDI has `.hdbflowgraph` | Colors, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/aflpmml.svg"><img src="../../images/icons/aflpmml.svg" alt="" width="24" height="24"></picture> | `.aflpmml` | Model of the Application Function Library (AFL), older than `.hdbflowgraph` | Colors, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbdecisiontable.svg"><img src="../../images/icons/hdbdecisiontable.svg" alt="" width="24" height="24"></picture> | `.hdbruldec` | Decision table | Colors, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbdecisiontable.svg"><img src="../../images/icons/hdbdecisiontable.svg" alt="" width="24" height="24"></picture> | `.decrule` | Decision table, another suffix | Colors, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbdecisiontable.svg"><img src="../../images/icons/hdbdecisiontable.svg" alt="" width="24" height="24"></picture> | `.hdbdecisiontable` | Decision table, another suffix | Colors, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/epmmodel.svg"><img src="../../images/icons/epmmodel.svg" alt="" width="24" height="24"></picture> | `.epmmodel` | EPM model | Colors, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/epmquerysource.svg"><img src="../../images/icons/epmquerysource.svg" alt="" width="24" height="24"></picture> | `.epmquerysource` | Query source of an EPM model | Colors, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/halmscenario.svg"><img src="../../images/icons/halmscenario.svg" alt="" width="24" height="24"></picture> | `.halmscenario` | Scenario of application lifecycle management | Colors, formatting, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/pvsscenario.svg"><img src="../../images/icons/pvsscenario.svg" alt="" width="24" height="24"></picture> | `.pvsscenario` | Scenario of Operational Process Intelligence | Colors, checks | XS Classic |

## Synonyms and schemas

| Icon | File type | What it is | What you get | Platforms |
| :---: | :--- | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsynonym.svg"><img src="../../images/icons/hdbsynonym.svg" alt="" width="24" height="24"></picture> | `.hdbsynonym` | Synonym for an object, often in another schema | Colors, formatting, checks, completion | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsynonymconfig.svg"><img src="../../images/icons/hdbsynonymconfig.svg" alt="" width="24" height="24"></picture> | `.hdbsynonymconfig` | The objects that synonyms stand for | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsynonymconfig.svg"><img src="../../images/icons/hdbsynonymconfig.svg" alt="" width="24" height="24"></picture> | `.hdbsynonymtemplate` | Template of a `.hdbsynonymconfig` file | Colors, formatting, checks, completion | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbpublicsynonym.svg"><img src="../../images/icons/hdbpublicsynonym.svg" alt="" width="24" height="24"></picture> | `.hdbpublicsynonym` | Public synonym | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsysbicsynonym.svg"><img src="../../images/icons/hdbsysbicsynonym.svg" alt="" width="24" height="24"></picture> | `.hdbsysbicsynonym` | Synonym in the schema `_SYS_BIC`, for applications that still read it | Colors, formatting, checks, completion | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdblogicalschema.svg"><img src="../../images/icons/hdblogicalschema.svg" alt="" width="24" height="24"></picture> | `.hdblogicalschema` | Name that stands for a schema, for example in synonyms | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdblogicalschemaconfig.svg"><img src="../../images/icons/hdblogicalschemaconfig.svg" alt="" width="24" height="24"></picture> | `.hdblogicalschemaconfig` | The schema that a logical schema stands for | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbschema.svg"><img src="../../images/icons/hdbschema.svg" alt="" width="24" height="24"></picture> | `.hdbschema` | Schema | Colors, formatting, checks, completion | XS Classic |

## Remote and virtual objects

| Icon | File type | What it is | What you get | Platforms |
| :---: | :--- | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualtable.svg"><img src="../../images/icons/hdbvirtualtable.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualtable` | Virtual table for a table of a remote source | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualtableconfig.svg"><img src="../../images/icons/hdbvirtualtableconfig.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualtableconfig` | The remote table of a virtual table | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbremotetablereplica.svg"><img src="../../images/icons/hdbremotetablereplica.svg" alt="" width="24" height="24"></picture> | `.hdbremotetablereplica` | Replica of the remote table of a virtual table | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbfabricvirtualtable.svg"><img src="../../images/icons/hdbfabricvirtualtable.svg" alt="" width="24" height="24"></picture> | `.hdbfabricvirtualtable` | Replica that SAP HANA Cloud manages, for a virtual table | Colors, formatting, checks, completion | SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbfabricvirtualtableconfig.svg"><img src="../../images/icons/hdbfabricvirtualtableconfig.svg" alt="" width="24" height="24"></picture> | `.hdbfabricvirtualtableconfig` | Configuration of a `.hdbfabricvirtualtable` file | Colors, formatting, checks | SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualfunction.svg"><img src="../../images/icons/hdbvirtualfunction.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualfunction` | Virtual function, which runs in a remote source | Colors, formatting, checks, completion | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualfunctionconfig.svg"><img src="../../images/icons/hdbvirtualfunctionconfig.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualfunctionconfig` | The remote source of a virtual function | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualprocedure.svg"><img src="../../images/icons/hdbvirtualprocedure.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualprocedure` | Virtual procedure, which runs in a remote source | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualprocedureconfig.svg"><img src="../../images/icons/hdbvirtualprocedureconfig.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualprocedureconfig` | The remote source of a virtual procedure | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbremotesource.svg"><img src="../../images/icons/hdbremotesource.svg" alt="" width="24" height="24"></picture> | `.hdbremotesource` | Remote source for Hadoop | Icon only | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualpackagehadoop.svg"><img src="../../images/icons/hdbvirtualpackagehadoop.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualpackagehadoop` | Virtual package for Hadoop | Icon only | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbvirtualpackagesparksql.svg"><img src="../../images/icons/hdbvirtualpackagesparksql.svg" alt="" width="24" height="24"></picture> | `.hdbvirtualpackagesparksql` | Virtual package for SparkSQL | Icon only | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbmrjob.svg"><img src="../../images/icons/hdbmrjob.svg" alt="" width="24" height="24"></picture> | `.hdbmrjob` | MapReduce job for Hadoop. New files are `.hdbvirtualpackagehadoop` | Icon only | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbmrjob.svg"><img src="../../images/icons/hdbmrjob.svg" alt="" width="24" height="24"></picture> | `.hdbhadoopmrjob` | MapReduce job for Hadoop, another suffix | Icon only | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbmrjob.svg"><img src="../../images/icons/hdbmrjob.svg" alt="" width="24" height="24"></picture> | `.hdbrmjob` | MapReduce job for Hadoop, another suffix | Icon only | XS Classic |

## Roles and privileges

| Icon | File type | What it is | What you get | Platforms |
| :---: | :--- | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbrole.svg"><img src="../../images/icons/hdbrole.svg" alt="" width="24" height="24"></picture> | `.hdbrole` | Role, with classic syntax or as JSON for HDI | Colors, formatting, checks, completion | XS Classic, HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbroleconfig.svg"><img src="../../images/icons/hdbroleconfig.svg" alt="" width="24" height="24"></picture> | `.hdbroleconfig` | The schemas that a role refers to | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbgrants.svg"><img src="../../images/icons/hdbgrants.svg" alt="" width="24" height="24"></picture> | `.hdbgrants` | Privileges that the HDI Deployer grants to the users of a container | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbgrants.svg"><img src="../../images/icons/hdbgrants.svg" alt="" width="24" height="24"></picture> | `.hdbsynonymgrantor` | Older name of `.hdbgrants` | Colors, formatting, checks, completion | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbrevokes.svg"><img src="../../images/icons/hdbrevokes.svg" alt="" width="24" height="24"></picture> | `.hdbrevokes` | Privileges that the HDI Deployer revokes, before it reads `.hdbgrants` | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbanalyticprivilege.svg"><img src="../../images/icons/hdbanalyticprivilege.svg" alt="" width="24" height="24"></picture> | `.hdbanalyticprivilege` | Analytic privilege: the rows of calculation views that a user may see | Colors, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/analyticprivilege.svg"><img src="../../images/icons/analyticprivilege.svg" alt="" width="24" height="24"></picture> | `.analyticprivilege` | Analytic privilege of XS Classic. HDI has `.hdbanalyticprivilege` | Colors, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbstructuredprivilege.svg"><img src="../../images/icons/hdbstructuredprivilege.svg" alt="" width="24" height="24"></picture> | `.hdbstructuredprivilege` | Analytic privilege as SQL | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbstructuredfilter.svg"><img src="../../images/icons/hdbstructuredfilter.svg" alt="" width="24" height="24"></picture> | `.hdbstructuredfilter` | Structured filter: a condition for the rows of views, as SQL | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |

## Text and search

| Icon | File type | What it is | What you get | Platforms |
| :---: | :--- | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextconfig.svg"><img src="../../images/icons/hdbtextconfig.svg" alt="" width="24" height="24"></picture> | `.hdbtextconfig` | Configuration of the text analysis | Colors, checks | XS Classic, HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextdict.svg"><img src="../../images/icons/hdbtextdict.svg" alt="" width="24" height="24"></picture> | `.hdbtextdict` | Dictionary of the text analysis | Colors, checks | XS Classic, HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextrule.svg"><img src="../../images/icons/hdbtextrule.svg" alt="" width="24" height="24"></picture> | `.hdbtextrule` | Extraction rules of the text analysis | Colors, checks | XS Classic, HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextinclude.svg"><img src="../../images/icons/hdbtextinclude.svg" alt="" width="24" height="24"></picture> | `.hdbtextinclude` | Part of extraction rules that several files share | Colors, checks | XS Classic, HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextlexicon.svg"><img src="../../images/icons/hdbtextlexicon.svg" alt="" width="24" height="24"></picture> | `.hdbtextlexicon` | Word list for extraction rules | Colors, checks | XS Classic, HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextminingconfig.svg"><img src="../../images/icons/hdbtextminingconfig.svg" alt="" width="24" height="24"></picture> | `.hdbtextminingconfig` | Configuration of the text mining | Colors, checks | HDI |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextminingconfig.svg"><img src="../../images/icons/hdbtextminingconfig.svg" alt="" width="24" height="24"></picture> | `.textminingconfig` | Configuration of the text mining. HDI has `.hdbtextminingconfig` | Colors, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsearchruleset.svg"><img src="../../images/icons/hdbsearchruleset.svg" alt="" width="24" height="24"></picture> | `.hdbsearchruleset` | Rules of a search, for the procedure `EXECUTE_SEARCH_RULE_SET` | Colors, checks | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbsearchruleset.svg"><img src="../../images/icons/hdbsearchruleset.svg" alt="" width="24" height="24"></picture> | `.searchruleset` | Rules of a search. HDI has `.hdbsearchruleset` | Colors, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbeshconfig.svg"><img src="../../images/icons/hdbeshconfig.svg" alt="" width="24" height="24"></picture> | `.hdbeshconfig` | Configuration of the enterprise search | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |

## XS applications

| Icon | File type | What it is | What you get | Platforms |
| :---: | :--- | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsjs.svg"><img src="../../images/icons/xsjs.svg" alt="" width="24" height="24"></picture> | `.xsjs` | Server-side JavaScript that answers HTTP requests | Colors, formatting, checks, completion | XS Classic, XS Advanced |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsjslib.svg"><img src="../../images/icons/xsjslib.svg" alt="" width="24" height="24"></picture> | `.xsjslib` | Library of server-side JavaScript | Colors, formatting, checks, completion | XS Classic, XS Advanced |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsodata.svg"><img src="../../images/icons/xsodata.svg" alt="" width="24" height="24"></picture> | `.xsodata` | OData service | Colors, formatting, checks, completion | XS Classic, XS Advanced |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsxmla.svg"><img src="../../images/icons/xsxmla.svg" alt="" width="24" height="24"></picture> | `.xsxmla` | XMLA service | Colors, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsapp.svg"><img src="../../images/icons/xsapp.svg" alt="" width="24" height="24"></picture> | `.xsapp` | Marks the root folder of an application | Colors, formatting, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsaccess.svg"><img src="../../images/icons/xsaccess.svg" alt="" width="24" height="24"></picture> | `.xsaccess` | Who can reach the application, and how users log in | Colors, formatting, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsprivileges.svg"><img src="../../images/icons/xsprivileges.svg" alt="" width="24" height="24"></picture> | `.xsprivileges` | Privileges of the application | Colors, formatting, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsjob.svg"><img src="../../images/icons/xsjob.svg" alt="" width="24" height="24"></picture> | `.xsjob` | Schedule for an XSJS function or a procedure | Colors, formatting, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xssqlcc.svg"><img src="../../images/icons/xssqlcc.svg" alt="" width="24" height="24"></picture> | `.xssqlcc` | SQL connection with a user of its own | Colors, formatting, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xshttpdest.svg"><img src="../../images/icons/xshttpdest.svg" alt="" width="24" height="24"></picture> | `.xshttpdest` | HTTP destination for outgoing requests | Colors, formatting, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xssecurestore.svg"><img src="../../images/icons/xssecurestore.svg" alt="" width="24" height="24"></picture> | `.xssecurestore` | Secure store of the application for confidential values | Colors, formatting, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsoauthappconfig.svg"><img src="../../images/icons/xsoauthappconfig.svg" alt="" width="24" height="24"></picture> | `.xsoauthappconfig` | OAuth application that an XS application calls | Colors, formatting, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsoauthclientconfig.svg"><img src="../../images/icons/xsoauthclientconfig.svg" alt="" width="24" height="24"></picture> | `.xsoauthclientconfig` | OAuth client of the application | Colors, formatting, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsoauthclientflavor.svg"><img src="../../images/icons/xsoauthclientflavor.svg" alt="" width="24" height="24"></picture> | `.xsoauthclientflavor` | Steps of the OAuth protocol for a client | Colors, formatting, checks, completion | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xsappsite.svg"><img src="../../images/icons/xsappsite.svg" alt="" width="24" height="24"></picture> | `.xsappsite` | Application site, such as a launchpad | Colors, formatting, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/xswidget.svg"><img src="../../images/icons/xswidget.svg" alt="" width="24" height="24"></picture> | `.xswidget` | Catalog of widgets for application sites | Colors, checks | XS Classic |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdbtextbundle.svg"><img src="../../images/icons/hdbtextbundle.svg" alt="" width="24" height="24"></picture> | `.hdbtextbundle` | Texts of the user interface, for translation | Colors | XS Classic |

## Project files

Files without an icon in this table have that of your file icon theme.

| Icon | File type | What it is | What you get | Platforms |
| :---: | :--- | :--- | :--- | :--- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdiconfig.svg"><img src="../../images/icons/hdiconfig.svg" alt="" width="24" height="24"></picture> | `.hdiconfig` | The build plug-in for each file type of an HDI container | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
| <picture><source media="(prefers-color-scheme: dark)" srcset="../../images/icons/dark/hdinamespace.svg"><img src="../../images/icons/hdinamespace.svg" alt="" width="24" height="24"></picture> | `.hdinamespace` | Rules for the namespace of the objects in a folder | Colors, formatting, checks, completion | HDI, SAP HANA Cloud |
|  | `.hdiignore` | Files that the HDI Deployer leaves out | Colors | HDI, SAP HANA Cloud |
|  | `undeploy.json` | Deleted files whose objects the HDI Deployer may remove | Colors, checks, completion | HDI, SAP HANA Cloud |
|  | `*.hanadiagram.json` | [Database diagram](database-diagram.md) of this extension | Colors, checks, completion | XS Classic, HDI, SAP HANA Cloud |
