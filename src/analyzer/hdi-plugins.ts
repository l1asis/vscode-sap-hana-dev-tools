/**
 * The build plug-in of each HDI design-time suffix `[XSA]` `[HDI]` `[CLOUD]` (docs/specs/diagnostics/hdi-config-rules.md
 * §2.3). The rows are those of docs/specs/artifacts/artifact-registry.md §2 and §3 with a `com.sap.hana.di.*` plug-in;
 * `test/hdi-config-rules.test.ts` compares them.
 */

export interface HdiPlugin {
  readonly plugin: string;
  /** Platform tags of the registry row, without `XSC`. */
  readonly platforms: readonly string[];
}

const EVERY = ['XSA', 'HDI', 'CLOUD'];
const ON_PREMISE = ['XSA', 'HDI'];
const HDI_CLOUD = ['HDI', 'CLOUD'];
const CLOUD = ['CLOUD'];

/** Deploys a file of any suffix without a database object. */
export const COPY_ONLY_PLUGIN = 'com.sap.hana.di.copyonly';

const TABLE: Readonly<Record<string, HdiPlugin>> = {
  hdbprocedure: { plugin: 'com.sap.hana.di.procedure', platforms: EVERY },
  hdbfunction: { plugin: 'com.sap.hana.di.function', platforms: EVERY },
  hdbtrigger: { plugin: 'com.sap.hana.di.trigger', platforms: EVERY },
  hdbindex: { plugin: 'com.sap.hana.di.index', platforms: EVERY },
  hdbfulltextindex: { plugin: 'com.sap.hana.di.fulltextindex', platforms: EVERY },
  hdbconstraint: { plugin: 'com.sap.hana.di.constraint', platforms: EVERY },
  hdbvirtualtable: { plugin: 'com.sap.hana.di.virtualtable', platforms: EVERY },
  hdbtabletype: { plugin: 'com.sap.hana.di.tabletype', platforms: EVERY },
  hdbprojectionview: { plugin: 'com.sap.hana.di.projectionview', platforms: EVERY },
  hdbstructuredprivilege: { plugin: 'com.sap.hana.di.structuredprivilege', platforms: EVERY },
  hdbstructuredfilter: { plugin: 'com.sap.hana.di.structuredfilter', platforms: HDI_CLOUD },
  hdbresultcache: { plugin: 'com.sap.hana.di.resultcache', platforms: EVERY },
  hdbstatistics: { plugin: 'com.sap.hana.di.statistics', platforms: EVERY },
  hdbsystemversioning: { plugin: 'com.sap.hana.di.systemversioning', platforms: EVERY },
  hdbschedulerjob: { plugin: 'com.sap.hana.di.schedulerjob', platforms: EVERY },
  hdbremotetablereplica: { plugin: 'com.sap.hana.di.remotetablereplica', platforms: HDI_CLOUD },
  hdbcollection: { plugin: 'com.sap.hana.di.collection', platforms: EVERY },
  hdbcollectionindex: { plugin: 'com.sap.hana.di.collection.index', platforms: CLOUD },
  hdbcollectionadjindex: { plugin: 'com.sap.hana.di.collection.adjacency_index', platforms: CLOUD },
  hdbfabricvirtualtable: { plugin: 'com.sap.hana.di.sharedreplica', platforms: CLOUD },
  hdblibrary: { plugin: 'com.sap.hana.di.library', platforms: EVERY },
  hdbdropcreatetable: { plugin: 'com.sap.hana.di.dropcreatetable', platforms: EVERY },
  hdbapplicationtime: { plugin: 'com.sap.hana.di.applicationtime', platforms: EVERY },
  hdbgraphworkspace: { plugin: 'com.sap.hana.di.graphworkspace', platforms: EVERY },
  hdbvirtualprocedure: { plugin: 'com.sap.hana.di.virtualprocedure', platforms: EVERY },
  hdbvirtualfunction: { plugin: 'com.sap.hana.di.virtualfunction', platforms: EVERY },
  hdbtable: { plugin: 'com.sap.hana.di.table', platforms: EVERY },
  hdbview: { plugin: 'com.sap.hana.di.view', platforms: EVERY },
  hdbsequence: { plugin: 'com.sap.hana.di.sequence', platforms: EVERY },
  hdbcds: { plugin: 'com.sap.hana.di.cds', platforms: ON_PREMISE },
  hdbrole: { plugin: 'com.sap.hana.di.role', platforms: EVERY },
  hdbroleconfig: { plugin: 'com.sap.hana.di.role.config', platforms: EVERY },
  hdbsynonym: { plugin: 'com.sap.hana.di.synonym', platforms: EVERY },
  hdbsynonymconfig: { plugin: 'com.sap.hana.di.synonym.config', platforms: EVERY },
  hdbpublicsynonym: { plugin: 'com.sap.hana.di.publicsynonym', platforms: EVERY },
  hdbsysbicsynonym: { plugin: 'com.sap.hana.di.sysbicsynonym', platforms: ON_PREMISE },
  hdbvirtualtableconfig: { plugin: 'com.sap.hana.di.virtualtable.config', platforms: EVERY },
  hdbvirtualprocedureconfig: { plugin: 'com.sap.hana.di.virtualprocedure.config', platforms: EVERY },
  hdbvirtualfunctionconfig: { plugin: 'com.sap.hana.di.virtualfunction.config', platforms: EVERY },
  hdblogicalschema: { plugin: 'com.sap.hana.di.logicalschema', platforms: EVERY },
  hdblogicalschemaconfig: { plugin: 'com.sap.hana.di.logicalschema.config', platforms: EVERY },
  hdbprojectionviewconfig: { plugin: 'com.sap.hana.di.projectionview.config', platforms: EVERY },
  hdbtabledata: { plugin: 'com.sap.hana.di.tabledata', platforms: EVERY },
  hdbeshconfig: { plugin: 'com.sap.hana.di.eshconfig', platforms: EVERY },
  hdbafllangprocedure: { plugin: 'com.sap.hana.di.afllangprocedure', platforms: EVERY },
  hdbvirtualpackagehadoop: { plugin: 'com.sap.hana.di.virtualpackage.hadoop', platforms: ON_PREMISE },
  hdbvirtualpackagesparksql: { plugin: 'com.sap.hana.di.virtualpackage.sparksql', platforms: ON_PREMISE },
  hdbmrjob: { plugin: 'com.sap.hana.di.virtualfunctionpackage.hadoop', platforms: ON_PREMISE },
  hdbhadoopmrjob: { plugin: 'com.sap.hana.di.virtualfunctionpackage.hadoop', platforms: ON_PREMISE },
  hdbtextrule: { plugin: 'com.sap.hana.di.textrule', platforms: ON_PREMISE },
  hdbtextinclude: { plugin: 'com.sap.hana.di.textrule.include', platforms: ON_PREMISE },
  hdbtextlexicon: { plugin: 'com.sap.hana.di.textrule.lexicon', platforms: ON_PREMISE },
  hdbcalculationview: { plugin: 'com.sap.hana.di.calculationview', platforms: EVERY },
  hdbanalyticprivilege: { plugin: 'com.sap.hana.di.analyticprivilege', platforms: EVERY },
  hdbflowgraph: { plugin: 'com.sap.hana.di.flowgraph', platforms: EVERY },
  hdbreptask: { plugin: 'com.sap.hana.di.reptask', platforms: EVERY },
  hdbsearchruleset: { plugin: 'com.sap.hana.di.searchruleset', platforms: EVERY },
  hdbtextconfig: { plugin: 'com.sap.hana.di.textconfig', platforms: ON_PREMISE },
  hdbtextdict: { plugin: 'com.sap.hana.di.textdictionary', platforms: ON_PREMISE },
  hdbtextminingconfig: { plugin: 'com.sap.hana.di.textminingconfig', platforms: ON_PREMISE },
  hdbmigrationtable: { plugin: 'com.sap.hana.di.table.migration', platforms: EVERY },
  csv: { plugin: 'com.sap.hana.di.tabledata.source', platforms: EVERY },
  properties: { plugin: 'com.sap.hana.di.tabledata.properties', platforms: EVERY },
  tags: { plugin: 'com.sap.hana.di.tabledata.properties', platforms: EVERY },
  txt: { plugin: 'com.sap.hana.di.copyonly', platforms: EVERY },
  jar: { plugin: 'com.sap.hana.di.virtualfunctionpackage.hadoop', platforms: ON_PREMISE },
};

/** Keyed by the lower-case suffix without the dot, as in `file_suffixes`. */
export const HDI_SUFFIX_PLUGINS: ReadonlyMap<string, HdiPlugin> = new Map(Object.entries(TABLE));

/** Further plug-ins that the SAP guides map a suffix to. */
export const OTHER_SUFFIX_PLUGINS: ReadonlyMap<string, string> = new Map([
  ['hdbtabledata', 'com.sap.hana.di.tabledata.properties'],
  ['hdbroleconfig', 'com.sap.hana.di.roleconfig'],
]);

/** The name of every build plug-in. */
export const HDI_PLUGIN_NAMES: ReadonlySet<string> = new Set([
  COPY_ONLY_PLUGIN,
  ...[...HDI_SUFFIX_PLUGINS.values()].map((p) => p.plugin),
  ...OTHER_SUFFIX_PLUGINS.values(),
]);
