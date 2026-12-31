# SAP HANA Artifact Suffix Registry (`artifact-registry.md`)

> Source: SAP HANA XS Advanced Migration Guide, "Migrated XS Database Objects"
> Source: SAP HANA XS Advanced Migration Guide, "hdbtable"
> Source: SAP HANA Cloud, SAP HANA Database Developer Guide for Cloud Foundry Multitarget Applications (SAP Business App Studio), "HDI Design-Time Resources and Build Plug-ins"
> Source: SAP HANA Developer Guide, "Maintaining Application Artifacts" … "Design-Time Application Artifacts"

The registry has one row per file suffix or file name the extension recognizes, plus the HANA suffixes it deliberately leaves alone. `test/artifact-registry.test.ts` parses the tables of §2 and §3. It fails when any of these disagree with them:

- `package.json`
- `src/formatter/dispatch.ts`
- `src/analyzer/dispatch.ts`
- `src/analyzer/suffix-migration.ts`
- the `.hdiconfig` plug-in catalogue (`HDI_PLUGIN_VALUES` in `src/sql/artifact-intellisense.ts`)

`test/hdi-config-rules.test.ts` compares the plug-in and platforms of each suffix with `HDI_SUFFIX_PLUGINS` in `src/analyzer/hdi-plugins.ts` in the same way.

A suffix can therefore not be added or dropped silently: change this file in the same commit.

---

## 1. Sources and Column Vocabulary

| Key | Source |
| :--- | :--- |
| S1 | SAP HANA Developer Guide, "Design-Time Application Artifacts" |
| S2 | SAP HANA Developer Guide, "Create Procedure Templates" |
| S3 | SAP HANA Developer Guide, "Migrating XS Classic Applications to XS Advanced" … "Legacy Object Types not Supported in XS Advanced" |
| M1 | SAP HANA XS Advanced Migration Guide, "Migrated XS Database Objects" and "hdbtable": _Migrated Database & HDI-Related Design-Time Object Types_ (Pages 65–68) |
| M2 | SAP HANA XS Advanced Migration Guide, "properties" … "Deprecated Object Types in XS Advanced" |
| M3 | SAP HANA XS Advanced Migration Guide, "Programming Models" … "Security Models: XS Classic & XS Advanced" |
| H1 | SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "M_ROLES" … "Projection Views (.hdbprojectionview and .hdbprojectionviewconfig)" – pp. 271–300 (Pages 211–300) |
| H2 | SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Application Time-Period Tables (.hdbapplicationtime)" – "Virtual Tables (.hdbvirtualtable and .hdbvirtualtableconfig)" (one topic per artifact type) |
| H3 | SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Content Development in SAP HDI" … "M_ROLES" |
| C1 | SAP HANA Cloud, SAP HANA Database Developer Guide for Cloud Foundry Multitarget Applications (SAP Business App Studio), "HDI Design-Time Resources and Build Plug-ins" (file suffix to build plug-in table) |
| MG | SAP HANA Modeling Guide for SAP HANA Studio, "Working with Decision Tables" … "Use Calculated Attributes in Decision Tables" (decision tables) |
| CM | SAP HANA Cloud Migration Guide, "Design-time Content Compatibility" § SAP HANA Repository, "Manually Migrate an SAP CAP Application to SAP HANA Cloud" § Prerequisites |
| X1 | SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "Integrate the HDI Deployer into an XS Advanced MTA Database Module" |
| G-SQL, G-XSODATA | `docs/specs/grammars/sql-sqlscript.md`, `docs/specs/grammars/xsodata.md` |
| E1 | `@sap/hdi-deploy@5.7.0` (npm): `README.md`, `lib/content.js`, `lib/zdm/` |
| E2 | https://help.sap.com/doc/28efe66a0e694712bd81994bcc49522c/2.0.2.0/en-US/Hadoop_Integration.pdf (SAP HANA Platform 2.0 SPS 02): § 1.5.1 _Create a Remote Source_ (Page 11) |
| E3 | Searched without a hit: SAP Help Portal, SAP Community, GitHub code search, the file trees of the archived SAP repositories (`EXTERNAL_SOURCES.md` §2), `SAP-archive/hana-shine`, `SAP-samples/xsc-xsa-migration`, `codbex/codbex-kronos`, `@sap/hdi-deploy@5.7.0` |
| A-HDICONFIG, A-FABRIC, A-VPKG, A-LEGACY, A-PROC, A-VIEWS, A-TARGET | `docs/specs/artifacts/hdiconfig.md`, `hdbfabricvirtualtable.md`, `hdbvirtualpackage.md`, `xsc-legacy-artifacts.md`, `xsc-xml-procedure.md`, `xsc-modeled-views.md`, `hdi-target-configs.md` |

| Column | Values |
| :--- | :--- |
| **Platform** | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` (`SPEC_RULES.md` §1.3) |
| **Status** | `current`; `alias of <suffix>` (still accepted, same content); `renamed → <suffix>` (`HANA-MIG-013` offers a file-rename QuickFix); `replaced → <suffix>` (the content must change); `unsupported` (no HDI equivalent); `deprecated` (still works, not migrated) |
| **HDI plug-in** | `com.sap.hana.di.*` id; `Repository` (XS Classic activation); `HDI Deployer` (read by `@sap/hdi-deploy`, no build plug-in); `—` (no plug-in in the SAP guides) |
| **Grammar** | TextMate `scopeName` of `package.json` `contributes.grammars`; `built-in` (a VS Code language this extension only adds file names to); `—` (a language of this extension with no grammar: binary content such as `.hdbmrjob`, or a format no source documents, such as `.hdbremotesource` and `.hdbvirtualpackagesparksql`) |
| **Formatter** | `sql`, `kv`, `kv / sql` (content-sniffed), `cds`, `role / json`, `xsodata`, `migration table`, `json`, `xsjs` (delegated), `—` (`src/formatter/dispatch.ts`) |
| **Analyzer** | Checks that run (`src/analyzer/dispatch.ts`): `syntax`, `security`, `performance`, `calcview`, `xsjs`, `migration only` (`HANA-MIG-013` only), `—` (not in `ANALYZER_LANGUAGES`) |
| **Migrator** | `HANA-MIG-*` rules that can fire (`docs/specs/diagnostics/migration-xsc-to-hdi.md`), `—` |
| **IntelliSense** | `sql` (SQL completion, hover, signature help), `artifact` (JSON / KV key completion and hover), `keywords` (completion and hover of keywords; a Classic `.hdbrole` has it, too), `objects` (only completion, hover and definition of the objects that the file names, `ARTIFACT_OBJECT_LANGUAGES`; rows with another value can have it, too), `xsjs`, `schema` (JSON schema via `contributes.jsonValidation`), `—` |

---

## 2. Registered Suffixes and File Names

| Suffix | Language ID | Platform | Status | HDI plug-in | Grammar | Formatter | Analyzer | Migrator | IntelliSense | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `.sql` | `hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | current | — | `source.hanasql` | sql | syntax, security, performance | `HANA-MIG-010`, `HANA-MIG-011` | sql | G-SQL |
| `.hdbprocedure` | `hdbprocedure` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.procedure` | `source.hanasql` | sql | syntax, security, performance | `HANA-MIG-010`, `HANA-MIG-011` | sql | S1, C1 |
| `.hdbfunction` | `hdbfunction` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.function` | `source.hanasql` | sql | syntax, security, performance | `HANA-MIG-010`, `HANA-MIG-011` | sql | C1 |
| `.hdbtablefunction` | `hdbtablefunction` | `[XSC]` | renamed → .hdbfunction | Repository | `source.hanasql` | sql | syntax, security, performance | `HANA-MIG-013`, `HANA-MIG-010`, `HANA-MIG-011` | sql | S1, M1 |
| `.hdbscalarfunction` | `hdbscalarfunction` | `[XSC]` | renamed → .hdbfunction | Repository | `source.hanasql` | sql | syntax, security, performance | `HANA-MIG-013`, `HANA-MIG-010`, `HANA-MIG-011` | sql | S1, M1 |
| `.hdbtrigger` | `hdbtrigger` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.trigger` | `source.hanasql` | sql | syntax, security, performance | `HANA-MIG-011` | sql | C1 |
| `.hdbindex` | `hdbindex` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.index` | `source.hanasql` | sql | syntax | — | sql | C1 |
| `.hdbfulltextindex` | `hdbfulltextindex` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.fulltextindex` | `source.hanasql` | sql | syntax | — | sql | H1 |
| `.hdbconstraint` | `hdbconstraint` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.constraint` | `source.hanasql` | sql | syntax | — | sql | C1 |
| `.hdbvirtualtable` | `hdbvirtualtable` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.virtualtable` | `source.hanasql` | sql | syntax | — | sql | H2 |
| `.hdbtabletype` | `hdbtabletype` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.tabletype` | `source.hanasql` | sql | syntax | — | sql | C1 |
| `.hdbprojectionview` | `hdbprojectionview` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.projectionview` | `source.hanasql` | sql | syntax | — | sql | C1 |
| `.hdbstructuredprivilege` | `hdbstructuredprivilege` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.structuredprivilege` | `source.hanasql` | sql | syntax | — | sql | C1 |
| `.hdbstructuredfilter` | `hdbstructuredfilter` | `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.structuredfilter` | `source.hanasql` | sql | syntax | — | sql | H2, G-SQL |
| `.hdbresultcache` | `hdbresultcache` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.resultcache` | `source.hanasql` | sql | syntax | — | sql | C1 |
| `.hdbstatistics` | `hdbstatistics` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.statistics` | `source.hanasql` | sql | syntax | — | sql | C1 |
| `.hdbsystemversioning` | `hdbsystemversioning` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.systemversioning` | `source.hanasql` | sql | syntax | — | sql | C1 |
| `.hdbschedulerjob` | `hdbschedulerjob` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.schedulerjob` | `source.hanasql` | sql | syntax | — | sql | C1 |
| `.hdbremotetablereplica` | `hdbremotetablereplica` | `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.remotetablereplica` | `source.hanasql` | sql | syntax | — | sql | H2, G-SQL |
| `.hdbcollection` | `hdbcollection` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.collection` | `source.hanasql` | sql | syntax | — | sql | C1 |
| `.hdbcollectionindex` | `hdbcollectionindex` | `[CLOUD]` | current | `com.sap.hana.di.collection.index` | `source.hanasql` | sql | syntax | — | sql | C1, A-HDICONFIG |
| `.hdbcollectionadjindex` | `hdbcollectionadjindex` | `[CLOUD]` | current | `com.sap.hana.di.collection.adjacency_index` | `source.hanasql` | sql | syntax | — | sql | H2, A-HDICONFIG |
| `.hdbfabricvirtualtable` | `hdbfabricvirtualtable` | `[CLOUD]` | current | `com.sap.hana.di.sharedreplica` | `source.hanasql` | sql | syntax | — | sql | A-FABRIC |
| `.hdblibrary` | `hdblibrary` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.library` | `source.hanasql` | sql | syntax, security, performance | `HANA-MIG-011` | sql | C1 |
| `.hdbdropcreatetable` | `hdbdropcreatetable` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.dropcreatetable` | `source.hanasql` | sql | syntax | — | sql | C1 |
| `.hdbapplicationtime` | `hdbapplicationtime` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.applicationtime` | `source.hanasql` | sql | syntax | — | sql | C1 |
| `.hdbgraphworkspace` | `hdbgraphworkspace` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.graphworkspace` | `source.hanasql` | sql | syntax | — | sql | C1 |
| `.hdbvirtualprocedure` | `hdbvirtualprocedure` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.virtualprocedure` | `source.hanasql` | sql | syntax | — | sql | H1 |
| `.hdbvirtualfunction` | `hdbvirtualfunction` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.virtualfunction` | `source.hanasql` | sql | syntax | — | sql | H1, M1 |
| `.proceduretemplate` | `proceduretemplate` | `[XSC]` | current | Repository | `source.proceduretemplate` | — | — | — | sql | S1, S2 |
| `.hdbtable` | `hdbtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.table` | `source.hdbtable` | kv / sql | syntax | `HANA-MIG-001` | sql | S1, C1, M1 |
| `.hdbstructure` | `hdbstructure` | `[XSC]` | replaced → .hdbtabletype | Repository | `source.hdbstructure` | kv / sql | syntax | `HANA-MIG-006` | sql | S1, M1 |
| `.hdbview` | `hdbview` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.view` | `source.hdbview` | kv / sql | syntax, security, performance | `HANA-MIG-002`, `HANA-MIG-011` | sql | S1, C1, M1 |
| `.hdbsequence` | `hdbsequence` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.sequence` | `source.hdbsequence` | kv / sql | syntax | `HANA-MIG-003` | sql | S1, C1, M1 |
| `.hdbschema` | `hdbschema` | `[XSC]` | unsupported | Repository | `source.hdbschema` | kv | syntax | `HANA-MIG-012` | artifact | S1, M1 |
| `.hdbti` | `hdbti` | `[XSC]` | replaced → .hdbtabledata | Repository | `source.hdbti` | kv | syntax | `HANA-MIG-012` | artifact | S1, M1 |
| `.hdbtid` | `hdbtid` | `[XSC]` | replaced → .hdbtabledata | Repository | `source.hdbtid` | kv | syntax | `HANA-MIG-013` | — | M1 |
| `.hdbtim` | `hdbtim` | `[XSC]` | replaced → .hdbtabledata | Repository | `source.hdbtim` | kv | syntax | `HANA-MIG-013` | — | M1 |
| `.xshttpdest` | `xshttpdest` | `[XSC]` | current | Repository | `source.xshttpdest` | kv | syntax | — | artifact | S1 |
| `.hdbdd` | `hdbdd` | `[XSC]` | replaced → .hdbcds | Repository | `source.hdbdd` | cds | syntax | `HANA-MIG-005` | keywords | S1, M1 |
| `.hdbcds` | `hdbcds` | `[XSA]` `[HDI]` | current | `com.sap.hana.di.cds` | `source.hdbcds` | cds | syntax | `HANA-MIG-005` | keywords | H1 |
| `.hdbrole` | `hdbrole` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.role` | `source.hdbrole` | role / json | syntax, security | `HANA-MIG-004` | artifact | S1, C1 |
| `.hdbroleconfig` | `hdbroleconfig` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.role.config` | `source.hdbroleconfig` | json | syntax | — | artifact | H1, C1 |
| `.hdbsynonym` | `hdbsynonym` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.synonym` | `source.hdbsynonym` | json | syntax | — | artifact | S1, C1, M1 |
| `.hdbsynonymconfig` | `hdbsynonymconfig` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.synonym.config` | `source.hdbsynonymconfig` | json | syntax | — | artifact | C1 |
| `.hdbsynonymtemplate` | `hdbsynonymconfig` | `[XSA]` `[HDI]` | alias of .hdbsynonymconfig | HDI Deployer | `source.hdbsynonymconfig` | json | syntax | — | artifact | X1 |
| `.hdbpublicsynonym` | `hdbpublicsynonym` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.publicsynonym` | `source.hdbpublicsynonym` | json | syntax | — | artifact | C1 |
| `.hdbsysbicsynonym` | `hdbsysbicsynonym` | `[XSA]` `[HDI]` | current | `com.sap.hana.di.sysbicsynonym` | `source.hdbsysbicsynonym` | json | syntax | — | artifact | H1 |
| `.hdbgrants` | `hdbgrants` | `[XSA]` `[HDI]` `[CLOUD]` | current | HDI Deployer | `source.hdbgrants` | json | syntax, security | — | artifact | X1 |
| `.hdbsynonymgrantor` | `hdbgrants` | `[XSA]` `[HDI]` | renamed → .hdbgrants | HDI Deployer | `source.hdbgrants` | json | syntax, security | `HANA-MIG-013` | artifact | X1 |
| `.hdbrevokes` | `hdbrevokes` | `[XSA]` `[HDI]` `[CLOUD]` | current | HDI Deployer | `source.hdbrevokes` | json | syntax, security | — | artifact | X1 |
| `.hdbvirtualtableconfig` | `hdbvirtualtableconfig` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.virtualtable.config` | `source.hdbvirtualtableconfig` | json | syntax | — | artifact | H2 |
| `.hdbvirtualprocedureconfig` | `hdbvirtualprocedureconfig` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.virtualprocedure.config` | `source.hdbvirtualprocedureconfig` | json | syntax | — | artifact | H1 |
| `.hdbvirtualfunctionconfig` | `hdbvirtualfunctionconfig` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.virtualfunction.config` | `source.hdbvirtualfunctionconfig` | json | syntax | — | artifact | H1 |
| `.hdblogicalschema` | `hdblogicalschema` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.logicalschema` | `source.hdblogicalschema` | json | syntax | — | artifact | C1 |
| `.hdblogicalschemaconfig` | `hdblogicalschemaconfig` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.logicalschema.config` | `source.hdblogicalschemaconfig` | json | syntax | — | artifact | H1 |
| `.hdbprojectionviewconfig` | `hdbprojectionviewconfig` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.projectionview.config` | `source.hdbprojectionviewconfig` | json | syntax | — | artifact | C1 |
| `.hdbfabricvirtualtableconfig` | `hdbfabricvirtualtableconfig` | `[CLOUD]` | current | — | `source.hdbfabricvirtualtableconfig` | json | syntax | — | — | A-FABRIC |
| `.hdbtabledata` | `hdbtabledata` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.tabledata` | `source.hdbtabledata` | json | syntax | — | artifact | C1 |
| `.hdbeshconfig` | `hdbeshconfig` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.eshconfig` | `source.hdbeshconfig` | json | syntax | — | artifact | C1 |
| `.hdbafllangprocedure` | `hdbafllangprocedure` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.afllangprocedure` | `source.hdbafllangprocedure` | json | syntax | — | artifact | H1, M1 |
| `.hdbvirtualpackagehadoop` | `hdbvirtualpackagehadoop` | `[XSA]` `[HDI]` | current | `com.sap.hana.di.virtualpackage.hadoop` | — | — | — | — | — | H1, E1, A-VPKG |
| `.hdbvirtualpackagesparksql` | `hdbvirtualpackagesparksql` | `[XSA]` `[HDI]` | current | `com.sap.hana.di.virtualpackage.sparksql` | — | — | — | — | — | H1, E1, A-VPKG |
| `.hdbmrjob` | `hdbmrjob` | `[XSA]` `[HDI]` | deprecated | `com.sap.hana.di.virtualfunctionpackage.hadoop` | — | — | migration only | — | — | H1, A-TARGET |
| `.hdbhadoopmrjob` | `hdbmrjob` | `[XSA]` `[HDI]` | replaced → .hdbvirtualpackagehadoop | `com.sap.hana.di.virtualfunctionpackage.hadoop` | — | — | migration only | `HANA-MIG-013` | — | H1, A-TARGET |
| `.hdbrmjob` | `hdbmrjob` | `[XSC]` | alias of .hdbmrjob | Repository | — | — | migration only | — | — | M1 |
| `.hdbremotesource` | `hdbremotesource` | `[XSC]` | unsupported | Repository | — | — | migration only | `HANA-MIG-013` | — | M1, E2, E3 |
| `.hdiconfig` | `hdiconfig` | `[XSA]` `[HDI]` `[CLOUD]` | current | — | `source.hdiconfig` | json | syntax | — | artifact | A-HDICONFIG |
| `.hdinamespace` | `hdinamespace` | `[XSA]` `[HDI]` `[CLOUD]` | current | — | `source.hdinamespace` | json | syntax | — | artifact | H1 |
| `.xsaccess` | `xsaccess` | `[XSC]` | current | Repository | `source.xsaccess` | json | syntax, security | — | artifact | S1 |
| `.xsapp` | `xsapp` | `[XSC]` | current | Repository | `source.xsapp` | json | syntax | — | — | S1, M2 |
| `.xsjob` | `xsjob` | `[XSC]` | current | Repository | `source.xsjob` | json | syntax | — | artifact | S1 |
| `.xssqlcc` | `xssqlcc` | `[XSC]` | current | Repository | `source.xssqlcc` | json | syntax | — | artifact | S1 |
| `.xsprivileges` | `xsprivileges` | `[XSC]` | current | Repository | `source.xsprivileges` | json | syntax | — | artifact | S1 |
| `.xssecurestore` | `xssecurestore` | `[XSC]` | current | Repository | `source.xssecurestore` | json | syntax | — | — | S1 |
| `.xsoauthappconfig` | `xsoauthappconfig` | `[XSC]` | current | Repository | `source.xsoauthappconfig` | json | syntax | — | artifact | S1 |
| `.xsoauthclientconfig` | `xsoauthclientconfig` | `[XSC]` | current | Repository | `source.xsoauthclientconfig` | json | syntax | — | artifact | S1 |
| `.xsoauthclientflavor` | `xsoauthclientflavor` | `[XSC]` | current | Repository | `source.xsoauthclientflavor` | json | syntax | — | artifact | S1 |
| `.xsappsite` | `xsappsite` | `[XSC]` | current | Repository | `source.xsappsite` | json | syntax | — | — | S1, A-LEGACY |
| `.xsodata` | `xsodata` | `[XSC]` `[XSA]` | current | Repository | `source.xsodata` | xsodata | syntax, security | `HANA-MIG-011` | keywords | S1, G-XSODATA |
| `.xsjs` | `xsjs` | `[XSC]` `[XSA]` | current | Repository | `source.xsjs` | xsjs | xsjs | `HANA-MIG-011`, `HANA-MIG-020` | xsjs | S1 |
| `.xsjslib` | `xsjslib` | `[XSC]` `[XSA]` | current | Repository | `source.xsjs` | xsjs | xsjs | `HANA-MIG-011`, `HANA-MIG-020` | xsjs | S1 |
| `.xsxmla` | `xsxmla` | `[XSC]` | unsupported | Repository | `source.xsxmla` | — | syntax | — | — | M3, A-LEGACY |
| `.hdbtextrule` | `hdbtextrule` | `[XSC]` `[XSA]` `[HDI]` | current | `com.sap.hana.di.textrule` | `source.hdbtextrule` | — | syntax | — | — | H1, M1 |
| `.hdbtextinclude` | `hdbtextinclude` | `[XSC]` `[XSA]` `[HDI]` | current | `com.sap.hana.di.textrule.include` | `source.hdbtextinclude` | — | syntax | — | — | H1, M1 |
| `.hdbtextlexicon` | `hdbtextlexicon` | `[XSC]` `[XSA]` `[HDI]` | current | `com.sap.hana.di.textrule.lexicon` | `source.hdbtextlexicon` | — | syntax | — | — | H1, M1 |
| `.calculationview` | `calculationview` | `[XSC]` | renamed → .hdbcalculationview | Repository | `text.xml.hana` | — | calcview | `HANA-MIG-013` | objects | S1, M1 |
| `.hdbcalculationview` | `hdbcalculationview` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.calculationview` | `text.xml.hana` | — | calcview | — | objects | C1 |
| `.attributeview` | `attributeview` | `[XSC]` | replaced → .hdbcalculationview | Repository | `text.xml.hana` | — | syntax | `HANA-MIG-013` | objects | S1, M1, A-VIEWS |
| `.analyticview` | `analyticview` | `[XSC]` | replaced → .hdbcalculationview | Repository | `text.xml.hana` | — | syntax | `HANA-MIG-013` | objects | S1, M1, A-VIEWS |
| `.analyticprivilege` | `analyticprivilege` | `[XSC]` | replaced → .hdbanalyticprivilege | Repository | `text.xml.hana` | — | syntax | `HANA-MIG-013` | objects | M1 |
| `.hdbanalyticprivilege` | `hdbanalyticprivilege` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.analyticprivilege` | `text.xml.hana` | — | syntax | — | objects | C1 |
| `.hdbflowgraph` | `hdbflowgraph` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.flowgraph` | `text.xml.hana` | — | syntax | — | objects | C1, M1 |
| `.hdbreptask` | `hdbreptask` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.reptask` | `text.xml.hana` | — | syntax | — | — | C1, M1 |
| `.hdbsearchruleset` | `hdbsearchruleset` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.searchruleset` | `text.xml.hana` | — | syntax | — | — | C1 |
| `.searchruleset` | `hdbsearchruleset` | `[XSC]` | renamed → .hdbsearchruleset | Repository | `text.xml.hana` | — | syntax | `HANA-MIG-013` | — | S1, M1 |
| `.hdbtextconfig` | `hdbtextconfig` | `[XSC]` `[XSA]` `[HDI]` | current | `com.sap.hana.di.textconfig` | `text.xml.hana` | — | syntax | — | — | H1, M1 |
| `.hdbtextdict` | `hdbtextdict` | `[XSC]` `[XSA]` `[HDI]` | current | `com.sap.hana.di.textdictionary` | `text.xml.hana` | — | syntax | — | — | H1, M1 |
| `.hdbtextminingconfig` | `hdbtextminingconfig` | `[XSA]` `[HDI]` | current | `com.sap.hana.di.textminingconfig` | `text.xml.hana` | — | syntax | — | — | H1 |
| `.textminingconfig` | `hdbtextminingconfig` | `[XSC]` | renamed → .hdbtextminingconfig | Repository | `text.xml.hana` | — | syntax | `HANA-MIG-013` | — | M1 |
| `.hdbdecisiontable` | `hdbdecisiontable` | `[XSC]` | unsupported | Repository | `text.xml.hana` | — | syntax | `HANA-MIG-013` | — | A-LEGACY |
| `.hdbruldec` | `hdbdecisiontable` | `[XSC]` | unsupported | Repository | `text.xml.hana` | — | syntax | `HANA-MIG-013` | — | M1, MG |
| `.decrule` | `hdbdecisiontable` | `[XSC]` | unsupported | Repository | `text.xml.hana` | — | syntax | `HANA-MIG-013` | — | S3 |
| `.xswidget` | `xswidget` | `[XSC]` | current | Repository | `text.xml.hana` | — | syntax | — | — | S1, A-LEGACY |
| `.procedure` | `xscprocedure` | `[XSC]` | replaced → .hdbprocedure | Repository | `text.xml.hana.procedure` | — | syntax | `HANA-MIG-013` | — | S1, S2, M1, A-PROC |
| `.hdbflowgraphtemplate` | `hdbflowgraphtemplate` | `[XSC]` | unsupported | Repository | `text.xml.hana` | — | syntax | `HANA-MIG-013` | — | M1 |
| `.aflpmml` | `aflpmml` | `[XSC]` | unsupported | Repository | `text.xml.hana` | — | syntax | `HANA-MIG-013` | — | S1, M1 |
| `.dqconfig` | `dqconfig` | `[XSC]` | replaced → .hdbflowgraph | Repository | `text.xml.hana` | — | syntax | `HANA-MIG-013` | — | M1 |
| `.dataflow` | `xscdataflow` | `[XSC]` | unsupported | Repository | `text.xml.hana` | — | syntax | `HANA-MIG-013` | — | M1 |
| `.epmmodel` | `epmmodel` | `[XSC]` | current | Repository | `text.xml.hana` | — | syntax | — | — | M1 |
| `.epmquerysource` | `epmquerysource` | `[XSC]` | current | Repository | `text.xml.hana` | — | syntax | — | — | M1 |
| `.halmscenario` | `halmscenario` | `[XSC]` | unsupported | Repository | `source.halmscenario` | json | syntax | `HANA-MIG-013` | — | M1, A-LEGACY |
| `.hdbviewcache` | `hdbviewcache` | `[XSC]` | replaced → .hdbresultcache | Repository | `source.hdbviewcache` | json | syntax | `HANA-MIG-013` | artifact | M1, CM, A-LEGACY |
| `.pvsscenario` | `pvsscenario` | `[XSC]` | current | Repository | `text.xml.hana` | — | syntax | — | — | M1 |
| `.hdbtextbundle` | `hdbtextbundle` | `[XSC]` | unsupported | Repository | `source.hdbtextbundle` | — | migration only | `HANA-MIG-013` | — | S1, M1 |
| `.hdbmigrationtable` | `hdbmigrationtable` | `[XSA]` `[HDI]` `[CLOUD]` | current | `com.sap.hana.di.table.migration` | `source.hdbmigrationtable` | migration table | syntax | — | sql | C1 |
| `.hdiignore` | `ignore` | `[XSA]` `[HDI]` `[CLOUD]` | current | HDI Deployer | built-in | — | — | — | — | X1 |
| `undeploy.json` | `json` | `[XSA]` `[HDI]` `[CLOUD]` | current | HDI Deployer | built-in | — | — | — | schema | X1 |
| `*.hanadiagram.json` | `json` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | current | — | built-in | — | — | — | schema | — |

**Notes:**

- C1 lists `com.sap.hana.di.roleconfig` for `.hdbroleconfig`, but every plug-in configuration example in H1 and C1 uses `com.sap.hana.di.role.config`. The registry and the `.hdiconfig` completion use `role.config`.
- `.hdbdecisiontable` is not in the SAP guides. The SAP guides name decision tables `*.hdbruldec` (M1, CM) and `*.decrule` (S3). The suffix stays registered for existing files and shares the language of the two documented suffixes. MG describes decision tables without naming the suffix of the file it creates, apart from the typo `.hdbruledec` (§3). Activation creates the procedure `"_SYS_BIC"."<package>/<decision table>"` and, when a parameter is an action, the table type `"<package>/<decision table>/TT"`. The Studio *Migrate* action (needed before a move to XS Advanced) replaces an active decision table with `<name>_MigratedProc.hdbprocedure`, plus `<name>_CV.attributeview` (table on several tables), `<name>_TT.hdbstructure` (parameter actions) and `<name>_RV.hdbtablefunction` (table function), all registered suffixes.
- `.xsxmla` is confirmed by M3 ("DXC (Direct Extractor Connection) and xsxmla are not supported" in XS Advanced). Its syntax is not printed (`xsc-legacy-artifacts.md`).
- `.hdiignore` is added as a file name to VS Code's built-in `ignore` language instead of a new language, so Git tooling keeps working on it.
- `undeploy.json` keeps VS Code's `json` language and gets `resources/schemas/undeploy.schema.json` (§4.3).
- `*.hanadiagram.json` is a file of the extension, not of an SAP tool: a saved database diagram (`diagnostics/database-diagram-file.md`). It keeps VS Code's `json` language, gets `resources/schemas/hanadiagram.schema.json`, and opens in the diagram editor. No build plug-in and no repository artifact type has its suffix.
- `.dataflow`, `.epmmodel`, `.epmquerysource`, `.halmscenario`, `.pvsscenario`, `.aflpmml`, `.dqconfig` and `.hdbflowgraphtemplate` each have their own language (the language ID is the suffix without the dot; `.dataflow` is `xscdataflow` because a bare `dataflow` ID could collide with other extensions). They used to share one language, `xscxmlmodel`; one language per suffix gives each its own icon, name and, should its format turn out not to be XML, its own grammar. Their formats are not printed in the SAP guides. `.halmscenario` is JSON (`xsc-legacy-artifacts.md`). The others are taken for model files of SAP HANA Studio editors and get XML highlighting and the XML well-formedness checks of `hana-xml.md` §5. A file without `<` produces no XML error.
- **What 2.0 SPS 08 says about the suffixes without a known format:** the repository stores `.decrule`, `.hdbdecisiontable`, `.hdbflowgraphtemplate`, `.dqconfig`, `.dataflow`, `.pvsscenario`, `.halmscenario` and `.aflpmml` with any content, as it does with a suffix that does not exist, so its errors tell nothing about the formats. `.epmmodel` and `.epmquerysource` need an EPM license: without one the activation fails (38503) before it reads the content. The release brings no file of `.decrule`, `.hdbflowgraphtemplate`, `.dqconfig`, `.dataflow`, `.epmmodel`, `.epmquerysource` or `.pvsscenario` along (`EXTERNAL_SOURCES.md` S26).
- M1 marks `.hdbviewcache` as supported in HDI. The container of 2.0 SPS 08 has no plug-in for it, and CM lists it as not supported in SAP HANA Cloud, so the registry says `[XSC]`.

---

## 3. Known Suffixes That Are Not Registered

| Suffix | Platform | HDI plug-in | Reason | Source |
| :--- | :--- | :--- | :--- | :--- |
| `.csv` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `com.sap.hana.di.tabledata.source` | Generic format, left to VS Code and CSV extensions. Read by `.hdbti` / `.hdbtabledata`. | C1 |
| `.properties` | `[XSA]` `[HDI]` `[CLOUD]` | `com.sap.hana.di.tabledata.properties` | Generic format (VS Code `properties`). Also the XS Advanced translation files. | A-HDICONFIG, M1 |
| `.tags` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `com.sap.hana.di.tabledata.properties` | Generic tag-style properties. | M1, A-HDICONFIG |
| `.txt` | `[XSA]` `[HDI]` `[CLOUD]` | `com.sap.hana.di.copyonly` | Any suffix mapped to the copy-only plug-in is deployed as a plain file. | C1 |
| `.jar` | `[XSA]` `[HDI]` | `com.sap.hana.di.virtualfunctionpackage.hadoop` | Binary Hadoop archive (deprecated plug-in). | C1 |
| `.hdbconfig` | — | — | Documentation typo of `.hdiconfig`: H3 introduces "the container-configuration file `.hdbconfig`" right after naming the mandatory suffix `.hdiconfig`. The HDI Deployer reads only `.hdiconfig`. | H3, E1 |
| `.hdbnamespace` | — | — | Documentation spelling of `.hdinamespace` (same description, same naming rules). The HDI Deployer reads only `.hdinamespace`. | H3, X1, E1 |
| `.hdbvirtualpackage` | — | — | Name of the virtual-package family in section titles and overview tables, not a file suffix: no plug-in or `.hdiconfig` key maps it, and the HDI Deployer knows only `.hdbvirtualpackagehadoop` and `.hdbvirtualpackagesparksql`. The XS Advanced zero-downtime table lists it anyway. | H1, X1, E1, A-VPKG |
| `.hdbroles` | — | — | Plural of `.hdbrole` in running text. | M1 |
| `.hdbruledec` | `[XSC]` | — | Typo of `.hdbruldec` in MG (_Migrate Decision Tables_, example file name). M1 and the SHINE object list of the XS Advanced Migration Guide spell `.hdbruldec`. GitHub code search (2026-11-26) finds 18 `.hdbruldec` files and no `.hdbruledec` file, and the archived SAP repositories have 3 and none (`EXTERNAL_SOURCES.md` S6). | MG, M1 |
| `.hdbdcs` | `[XSA]` `[HDI]` | — | Must be undeployed before migrating to SAP HANA Cloud. No syntax in the SAP guides. | CM |
| `.project`, `.jsdtscope` | `[XSC]` | — | Eclipse / SAP HANA Studio project descriptors (`.project`, `.settings/.jsdtscope`; M2 spells it `*.jdtscope`). No function in VS Code. | S1, M2 |
| `.regiignore` | `[XSC]` | — | Ignore list of the SAP HANA Studio Repository Team Provider. No function in VS Code. | M2 |
| `.classpath`, `.pyc`, `.bat`, `.DS_Store` | `[XSC]` | — | Generic files listed as not migrated. | M2 |

---

## 4. Grammars Added for the Registry

### 4.1 `.hdbtextbundle` (`source.hdbtextbundle`) `[XSC]`

> Source: SAP HANA Developer Guide, "Building User Interfaces with SAPUI5 for SAP HANA" … "Configuring the SAP HANA Home Page"

Java-properties-style UI texts for SAP UI5 (`messagebundle.hdbtextbundle`, loaded with `jQuery.sap.resources`).

- Line comments start with `#` or `!`.
- `# TRANSLATE` marks a bundle as translatable.
- Text-type comments (`#XTIT`, `#XFLD`, `#YMSG`, ...) can carry a maximum length: `#XFLD,20: label`.

| Token | Pattern | Scope |
| :--- | :--- | :--- |
| Comment | `^\s*[#!]` to end of line | `comment.line.number-sign.hdbtextbundle` |
| Directive | `TRANSLATE`, `NOTRANSLATE` inside a comment | `keyword.other.directive.hdbtextbundle` |
| Text type / length | `[XY][A-Z]{3}` [`,` digits] before `:` inside a comment | `storage.type.text-type.hdbtextbundle`, `constant.numeric.max-length.hdbtextbundle` |
| Key | `^\s*((?:\\.\|[^\s:=\\])+)` | `support.type.property-name.hdbtextbundle` |
| Separator | `=`, `:` or whitespace | `punctuation.separator.key-value.hdbtextbundle` |
| Value | rest of the line; an odd number of trailing `\` continues it on the next line, an even number (`\\`, an escaped backslash) does not | `string.unquoted.value.hdbtextbundle` |
| Escape | `\uXXXX`, `\<char>` | `constant.character.escape.hdbtextbundle` |
| Placeholder | `{0}`, `{1}`, ... | `variable.parameter.placeholder.hdbtextbundle` |

**End of a value.** The value region ends at `(?<![\\\n])(?:\\\\)*$`: from a position that does not follow `\`, zero or more escaped backslashes, then the end of the line. An end match wins over the escape rule at the same position, so `a\\` ends there, and its `\\` gets the value and escape scopes from the end captures. An odd number of trailing backslashes leaves a single `\` that no end match can take, so the next line continues the value. VS Code's TextMate engine matches every line with a trailing `\n`, and `$` also matches after it. Hence the `\n` in the lookbehind: without it, the region would end after that `\n` even when the line ends with a continuation `\`.

Not formatted, no syntax check. `HANA-MIG-013` notes that HDI replaces text bundles with `.properties` files.

### 4.2 `.proceduretemplate` (`source.proceduretemplate`) `[XSC]`

> Source: SAP HANA Developer Guide, "Create Procedure Templates" … "Delete Procedure Templates and Instances"

A SQLScript procedure body whose template parameters stand in for schema, table, column, view and procedure names. Parameters follow SQL identifier rules, are wrapped in `<` `>`, and are allowed only between `BEGIN` and `END`: `SELECT <My_Column> FROM <My_Table>;`.

- `source.proceduretemplate` includes `source.hanasql`.
- The injection grammar `proceduretemplate.injection` (`L:source.proceduretemplate -comment -string`) scopes `<[A-Za-z_][A-Za-z0-9_]*>` as `variable.parameter.placeholder.proceduretemplate` in every nested SQL region.
- Not formatted and not analyzed: placeholders are not valid SQL, so the SQL checks would report them.
- SQL IntelliSense applies: hover, completion and signature help work word by word, so they don't need the file to parse. Placeholders get no hover or completion (`sql-intellisense.md` §1.1).

### 4.3 `undeploy.json` (JSON schema) `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "Using Ignore Lists to Prevent Deployment" … "The Default Access Role for HDI Containers"

The HDI Deployer undeploy allowlist lives in the root of the `db/` module. It is a top-level array of design-time file paths, relative to the module root, with `/` delimiters. The extension validates it with `resources/schemas/undeploy.schema.json` (`contributes.jsonValidation`, `fileMatch: "undeploy.json"`):

```jsonc
{ "type": "array", "uniqueItems": true,
  "items": { "type": "string", "minLength": 1, "pattern": "^(?!/)[^\\\\]+$" } }
```

```json
[
  "src/Table.hdbcds",
  "src/Procedure.hdbprocedure"
]
```

Invalid: an object instead of an array; `"/src/Table.hdbcds"` (absolute path); `"src\\Table.hdbcds"` (backslash delimiter); the same path twice.

### 4.4 `.hdiignore` (VS Code `ignore`)

> Source: SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "Using Ignore Lists to Prevent Deployment" … "HDI Delta Deployment and Undeploy Allowlist"

- `.hdiignore` sits in the root of the application project, next to `undeploy.json`. It lists real paths or path patterns as in `.gitignore` (`src/table_1.hdbtable`, `src/*_2.hdbtable`) and works like the HDI Deployer's `--exclude-filter`.
- It reuses the built-in `ignore` grammar.
