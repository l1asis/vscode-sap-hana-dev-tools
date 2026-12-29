/**
 * The keys and fixed values of the JSON artifacts, for completion and hover: one tree of keys per language
 * (docs/specs/diagnostics/sql-intellisense.md §2.4). Pure TypeScript, no VS Code dependency.
 */

export interface ArtifactEnumValue {
  readonly value: string;
  readonly description: string;
  readonly deprecated?: string;
  /** Other spellings that the specs list: shown on hover, not offered in completion. */
  readonly aliases?: readonly string[];
}

export interface ArtifactFieldSpec {
  readonly name: string;
  readonly detail: string;
  readonly description: string;
  readonly defaultSnippet?: string;
  readonly enumValues?: readonly ArtifactEnumValue[];
  readonly deprecated?: string;
  /** As for a value. */
  readonly aliases?: readonly string[];
  /** JSON: the object that the key holds, itself or as the entries of a list. */
  readonly value?: JsonObjectShape;
}

/** What an object of a JSON artifact holds. */
export interface JsonObjectShape {
  readonly keys?: readonly ArtifactFieldSpec[];
  /** The object under any other key: such a key is a name (a synonym, a grantor service, a column), not a keyword. */
  readonly named?: JsonObjectShape;
}

/** Every `com.sap.hana.di.*` build plug-in in `docs/specs/artifacts/artifact-registry.md` (checked by `test/artifact-registry.test.ts`). */
export const HDI_PLUGIN_VALUES: readonly { readonly value: string; readonly description: string }[] = [
  { value: 'com.sap.hana.di.afllangprocedure', description: 'AFL language procedure plug-in (.hdbafllangprocedure)' },
  { value: 'com.sap.hana.di.analyticprivilege', description: 'XML analytic privilege plug-in (.hdbanalyticprivilege)' },
  { value: 'com.sap.hana.di.applicationtime', description: 'Application-time period table plug-in (.hdbapplicationtime)' },
  { value: 'com.sap.hana.di.calculationview', description: 'Calculation view plug-in (.hdbcalculationview)' },
  { value: 'com.sap.hana.di.cds', description: 'CDS artifact plug-in (.hdbcds)' },
  { value: 'com.sap.hana.di.collection', description: 'JSON document collection plug-in (.hdbcollection)' },
  { value: 'com.sap.hana.di.collection.adjacency_index', description: 'Document collection adjacency index plug-in (.hdbcollectionadjindex) [CLOUD]' },
  { value: 'com.sap.hana.di.collection.index', description: 'Document collection index plug-in (.hdbcollectionindex) [CLOUD]' },
  { value: 'com.sap.hana.di.constraint', description: 'Constraint plug-in (.hdbconstraint)' },
  { value: 'com.sap.hana.di.copyonly', description: 'Copy-only plug-in: deploys an arbitrary design-time resource (for example .txt) without a database object' },
  { value: 'com.sap.hana.di.dropcreatetable', description: 'Drop-and-create table plug-in (.hdbdropcreatetable)' },
  { value: 'com.sap.hana.di.eshconfig', description: 'Enterprise search configuration plug-in (.hdbeshconfig)' },
  { value: 'com.sap.hana.di.flowgraph', description: 'Flowgraph plug-in (.hdbflowgraph)' },
  { value: 'com.sap.hana.di.fulltextindex', description: 'Full-text index plug-in (.hdbfulltextindex)' },
  { value: 'com.sap.hana.di.function', description: 'SQLScript function plug-in (.hdbfunction)' },
  { value: 'com.sap.hana.di.graphworkspace', description: 'Graph workspace plug-in (.hdbgraphworkspace)' },
  { value: 'com.sap.hana.di.index', description: 'Index plug-in (.hdbindex)' },
  { value: 'com.sap.hana.di.library', description: 'SQLScript library plug-in (.hdblibrary)' },
  { value: 'com.sap.hana.di.logicalschema', description: 'Logical schema plug-in (.hdblogicalschema)' },
  { value: 'com.sap.hana.di.logicalschema.config', description: 'Logical schema configuration plug-in (.hdblogicalschemaconfig)' },
  { value: 'com.sap.hana.di.procedure', description: 'SQLScript procedure plug-in (.hdbprocedure)' },
  { value: 'com.sap.hana.di.projectionview', description: 'Projection view plug-in (.hdbprojectionview)' },
  { value: 'com.sap.hana.di.projectionview.config', description: 'Projection view configuration plug-in (.hdbprojectionviewconfig)' },
  { value: 'com.sap.hana.di.publicsynonym', description: 'Public synonym plug-in (.hdbpublicsynonym)' },
  { value: 'com.sap.hana.di.remotetablereplica', description: 'Remote table replication plug-in (.hdbremotetablereplica) [CLOUD]' },
  { value: 'com.sap.hana.di.reptask', description: 'Replication task plug-in (.hdbreptask)' },
  { value: 'com.sap.hana.di.resultcache', description: 'Result cache plug-in (.hdbresultcache)' },
  { value: 'com.sap.hana.di.role', description: 'Role plug-in (.hdbrole)' },
  { value: 'com.sap.hana.di.role.config', description: 'Role configuration plug-in (.hdbroleconfig)' },
  { value: 'com.sap.hana.di.schedulerjob', description: 'Scheduler job plug-in (.hdbschedulerjob)' },
  { value: 'com.sap.hana.di.searchruleset', description: 'Search rule set plug-in (.hdbsearchruleset)' },
  { value: 'com.sap.hana.di.sequence', description: 'Sequence plug-in (.hdbsequence)' },
  { value: 'com.sap.hana.di.sharedreplica', description: 'Fabric virtual table shared replica plug-in (.hdbfabricvirtualtable) [CLOUD]' },
  { value: 'com.sap.hana.di.statistics', description: 'Statistics plug-in (.hdbstatistics)' },
  { value: 'com.sap.hana.di.structuredfilter', description: 'Structured filter plug-in (.hdbstructuredfilter) [CLOUD]' },
  { value: 'com.sap.hana.di.structuredprivilege', description: 'Structured privilege plug-in (.hdbstructuredprivilege)' },
  { value: 'com.sap.hana.di.synonym', description: 'Synonym plug-in (.hdbsynonym)' },
  { value: 'com.sap.hana.di.synonym.config', description: 'Synonym configuration plug-in (.hdbsynonymconfig)' },
  { value: 'com.sap.hana.di.sysbicsynonym', description: '_SYS_BIC synonym plug-in (.hdbsysbicsynonym)' },
  { value: 'com.sap.hana.di.systemversioning', description: 'System-versioned table plug-in (.hdbsystemversioning)' },
  { value: 'com.sap.hana.di.table', description: 'Table plug-in (.hdbtable)' },
  { value: 'com.sap.hana.di.table.migration', description: 'Migration table plug-in (.hdbmigrationtable)' },
  { value: 'com.sap.hana.di.tabledata', description: 'Table data import plug-in (.hdbtabledata)' },
  { value: 'com.sap.hana.di.tabledata.properties', description: 'Table data properties plug-in (.properties, .tags)' },
  { value: 'com.sap.hana.di.tabledata.source', description: 'Table data source plug-in (.csv)' },
  { value: 'com.sap.hana.di.tabletype', description: 'Table type plug-in (.hdbtabletype)' },
  { value: 'com.sap.hana.di.textconfig', description: 'Text analysis configuration plug-in (.hdbtextconfig)' },
  { value: 'com.sap.hana.di.textdictionary', description: 'Text analysis dictionary plug-in (.hdbtextdict)' },
  { value: 'com.sap.hana.di.textminingconfig', description: 'Text mining configuration plug-in (.hdbtextminingconfig)' },
  { value: 'com.sap.hana.di.textrule', description: 'CGUL text analysis rule plug-in (.hdbtextrule)' },
  { value: 'com.sap.hana.di.textrule.include', description: 'CGUL text analysis rule include plug-in (.hdbtextinclude)' },
  { value: 'com.sap.hana.di.textrule.lexicon', description: 'CGUL text analysis rule lexicon plug-in (.hdbtextlexicon)' },
  { value: 'com.sap.hana.di.trigger', description: 'Trigger plug-in (.hdbtrigger)' },
  { value: 'com.sap.hana.di.view', description: 'SQL view plug-in (.hdbview)' },
  { value: 'com.sap.hana.di.virtualfunction', description: 'Virtual function plug-in (.hdbvirtualfunction)' },
  { value: 'com.sap.hana.di.virtualfunction.config', description: 'Virtual function configuration plug-in (.hdbvirtualfunctionconfig)' },
  { value: 'com.sap.hana.di.virtualfunctionpackage.hadoop', description: 'Deprecated Hadoop plug-in (.hdbmrjob, .hdbhadoopmrjob, .jar). Use com.sap.hana.di.virtualpackage.hadoop' },
  { value: 'com.sap.hana.di.virtualpackage.hadoop', description: 'Virtual package Hadoop plug-in (.hdbvirtualpackagehadoop)' },
  { value: 'com.sap.hana.di.virtualpackage.sparksql', description: 'Virtual package SparkSQL plug-in (.hdbvirtualpackagesparksql)' },
  { value: 'com.sap.hana.di.virtualprocedure', description: 'Virtual procedure plug-in (.hdbvirtualprocedure)' },
  { value: 'com.sap.hana.di.virtualprocedure.config', description: 'Virtual procedure configuration plug-in (.hdbvirtualprocedureconfig)' },
  { value: 'com.sap.hana.di.virtualtable', description: 'Virtual table plug-in (.hdbvirtualtable)' },
  { value: 'com.sap.hana.di.virtualtable.config', description: 'Virtual table configuration plug-in (.hdbvirtualtableconfig)' },
];

export const PRIVILEGE_ENUM_VALUES: readonly { readonly value: string; readonly description: string; readonly deprecated?: string }[] = [
  { value: 'SELECT', description: 'Read rows from tables, views, or calculation views.' },
  { value: 'INSERT', description: 'Insert rows into target tables.' },
  { value: 'UPDATE', description: 'Update rows in target tables.' },
  { value: 'DELETE', description: 'Delete rows from target tables.' },
  { value: 'EXECUTE', description: 'Execute stored procedures or functions.' },
  { value: 'SELECT METADATA', description: 'Read catalog metadata definitions.' },
  { value: 'REFERENCES', description: 'Create foreign key references to target tables.' },
  { value: 'TRIGGER', description: 'Define triggers on target tables.' },
  { value: 'CREATE ANY', description: 'High-privilege schema object creation right; apply least privilege.' },
  { value: 'ALL PRIVILEGES', description: 'Overly broad privilege bundle (flagged by HANA-SEC-031/041).', deprecated: 'Avoid ALL PRIVILEGES; enumerate only required permissions.' },
];

const XSACCESS_ROOT_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'exposed', detail: 'boolean', description: 'Exposes the package content over HTTP(S). Default `false`.', defaultSnippet: 'true' },
  {
    name: 'authentication',
    detail: 'object | null',
    description: 'Required. `{ "method": "Form" }`; other methods are configured in the XS Administration Tool. `null` allows unauthenticated access (HANA-SEC-020).',
    defaultSnippet: '{ "method": "Form" }',
  },
  { name: 'authorization', detail: 'string[] | null', description: 'Application privileges from `.xsprivileges` required for access. `null` disables inherited authorization.', defaultSnippet: '["$1"]' },
  { name: 'anonymous_connection', detail: 'string | null', description: '`.xssqlcc` used when no credentials are provided. Default `null`; not recommended (HANA-SEC-022).', defaultSnippet: 'null' },
  { name: 'default_connection', detail: 'string', description: '`.xssqlcc` used for every SQL execution in the package (HANA-SEC-022).', defaultSnippet: '"$1"' },
  { name: 'cache_control', detail: 'string | null', description: 'HTTP `Cache-Control` directives. Default `null`; `"no-cache, no-store"` recommended.', defaultSnippet: '"no-cache, no-store"' },
  { name: 'cors', detail: 'object', description: 'Cross-origin resource sharing (`enabled`, `allowMethods`, `allowOrigin`, `maxAge`, `allowHeaders`, `exposeHeaders`). Disabled by default.', defaultSnippet: '{ "enabled": true, "allowOrigin": ["https://$1"] }' },
  { name: 'default_file', detail: 'string', description: 'File served for the package URL. Default `"index.html"`.', defaultSnippet: '"index.html"' },
  { name: 'enable_etags', detail: 'boolean', description: 'Generates ETags. Default `true`.', defaultSnippet: 'true' },
  { name: 'force_ssl', detail: 'boolean', description: 'Requires HTTPS. Default `false` (HANA-SEC-024).', defaultSnippet: 'true' },
  { name: 'mime_mapping', detail: 'object[]', description: 'MIME type overrides `{ "extension", "mimetype" }`; the server defaults stay valid for other extensions.', defaultSnippet: '[{ "extension": "$1", "mimetype": "$2" }]' },
  { name: 'prevent_xsrf', detail: 'boolean', description: 'Enforces the `X-CSRF-Token` check. Default `false` (HANA-SEC-021).', defaultSnippet: 'true' },
  { name: 'rewrite_rules', detail: 'object[]', description: 'URL rewrite rules `{ "source": "<regex>", "target": "<path>" }`.', defaultSnippet: '[{ "source": "$1", "target": "$2" }]' },
  { name: 'headers', detail: 'object', description: 'Custom response headers (`enabled`, `customHeaders`), e.g. X-Frame-Options (HANA-SEC-025).', defaultSnippet: '{ "enabled": true, "customHeaders": [{ "name": "X-Frame-Options", "value": "SAMEORIGIN" }] }' },
];

const XSACCESS_AUTH_FIELDS: readonly ArtifactFieldSpec[] = [
  {
    name: 'method',
    detail: 'string',
    description: 'Authentication method. Only `Form` is evaluated from `.xsaccess`; configure other methods in the SAP HANA XS Administration Tool.',
    defaultSnippet: '"Form"',
    enumValues: [
      { value: 'Form', description: 'Form-based logon (the only method evaluated from `.xsaccess`).' },
      { value: 'Basic', description: 'HTTP Basic authentication.', deprecated: 'Configure Basic authentication in the SAP HANA XS Administration Tool.' },
      { value: 'SAML', description: 'SAML 2.0 single sign-on.', deprecated: 'Configure SAML in the SAP HANA XS Administration Tool.' },
      { value: 'LogonTicket', description: 'SAP logon ticket.', deprecated: 'Configure logon tickets in the SAP HANA XS Administration Tool.' },
      { value: 'X509', description: 'X.509 client certificate.', deprecated: 'Configure X.509 in the SAP HANA XS Administration Tool.' },
      { value: 'SPNEGO', description: 'Kerberos / SPNEGO single sign-on.', deprecated: 'Configure SPNEGO in the SAP HANA XS Administration Tool.' },
    ],
  },
];

const XSACCESS_CORS_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'enabled', detail: 'boolean', description: 'Enables CORS. Default `false`: no preflight answers and no CORS headers.', defaultSnippet: 'true' },
  { name: 'allowMethods', detail: 'string[]', description: 'Allowed methods. Default `["GET", "POST", "HEAD", "OPTIONS"]`.', defaultSnippet: '["GET", "POST"]' },
  { name: 'allowOrigin', detail: 'string[]', description: 'Allowed origins (`*.sap.com` wildcards). Default `["*"]` (HANA-SEC-023).', defaultSnippet: '["https://$1"]' },
  { name: 'maxAge', detail: 'string', description: 'Preflight cache time in seconds. Default `"3600"`.', defaultSnippet: '"3600"' },
  { name: 'allowHeaders', detail: 'string[]', description: 'Allowed request headers. No default.', defaultSnippet: '["X-CSRF-Token", "Content-Type"]' },
  { name: 'exposeHeaders', detail: 'string[]', description: 'Response headers exposed to the client. No default.' },
];

const XSACCESS_HEADERS_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'enabled', detail: 'boolean', description: 'Must be `true` for custom headers to apply. Runtime settings override design-time settings.', defaultSnippet: 'true' },
  {
    name: 'customHeaders',
    detail: 'object[]',
    description: '`{ "name", "value" }` headers, e.g. X-Frame-Options `DENY`, `SAMEORIGIN` or `ALLOW-FROM <URL>`.',
    defaultSnippet: '[{ "name": "X-Frame-Options", "value": "SAMEORIGIN" }]',
  },
];

const HDICONFIG_ROOT_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'plugin_version', detail: 'string', description: 'Minimum version of the build plug-ins, such as `"2.0.40.0"`. An entry of `file_suffixes` can set its own.', defaultSnippet: '"2.0.40.0"' },
  { name: 'minimum_feature_version', detail: 'string', description: 'Minimum HDI feature version that the build plug-ins need, such as `"1000"`.', defaultSnippet: '"1000"' },
  { name: 'file_suffixes', detail: 'object', description: 'Map of artifact file suffixes (`hdbtable`, `hdbprocedure`, ...) to HDI plug-in bindings.', defaultSnippet: '{\n  "$1": { "plugin_name": "com.sap.hana.di.$2" }\n}' },
];

const HDICONFIG_SUFFIX_FIELDS: readonly ArtifactFieldSpec[] = [
  {
    name: 'plugin_name',
    detail: 'string',
    description: 'Fully qualified `com.sap.hana.di.*` HDI build plug-in handling this file extension.',
    defaultSnippet: '"com.sap.hana.di.$1"',
    enumValues: HDI_PLUGIN_VALUES,
  },
  { name: 'plugin_version', detail: 'string', description: 'Minimum version of this plug-in; wins over the `plugin_version` of the file.', defaultSnippet: '"2.0.40.0"' },
];

const GRANTOR_OWNER_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'system_privileges', detail: 'object[]', description: 'System privileges: `{ "privileges", "privileges_with_admin_option" }`.' },
  { name: 'global_roles', detail: 'object[]', description: 'Roles without a schema: `{ "roles", "roles_with_admin_option" }`. Not supported with an HDI container grantor.' },
  { name: 'schema_privileges', detail: 'object[]', description: 'Schema privileges: `{ "schema"?, "privileges", "privileges_with_grant_option" }`.' },
  { name: 'schema_roles', detail: 'object[]', description: 'Schema-local roles: `{ "schema"?, "roles", "roles_with_admin_option" }`.' },
  { name: 'object_privileges', detail: 'object[]', description: 'Object privileges: `{ "schema"?, "name", "privileges", "privileges_with_grant_option" }`.' },
  { name: 'global_object_privileges', detail: 'object[]', description: 'Objects without a schema: `{ "name", "type", "privileges", "privileges_with_grant_option" }`.' },
  { name: 'roles', detail: 'string[]', description: 'Global roles (older form).', deprecated: 'Superseded by `global_roles`; still accepted for backward compatibility.' },
  { name: 'container_roles', detail: 'string[]', description: 'Container roles (older form).', deprecated: 'Superseded by `schema_roles`; still accepted for backward compatibility.' },
];

const HDBGRANTS_ROOT_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'object_owner', detail: 'object', description: 'Privileges granted to the container object owner `<container>#OO`.' },
  { name: 'application_user', detail: 'object', description: 'Privileges granted to the application users bound to the modules (least privilege; HANA-SEC-040).' },
];

/** Items of `.hdbgrants` / `.hdbrevokes` privilege sets (`hdi-grants-roles.md` §2.3). */
const GRANTS_PRIVILEGE_ITEM_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'schema', detail: 'string', description: 'Fixed schema; overrides the schema of the grantor service.' },
  { name: 'name', detail: 'string', description: 'Object name (`object_privileges`, `global_object_privileges`).' },
  { name: 'type', detail: 'string', description: 'Object type for `global_object_privileges` (`REMOTE SOURCE`, `USERGROUP`, ...).' },
  { name: 'privileges', detail: 'string[]', description: 'Privileges granted without grant or admin option.', defaultSnippet: '["SELECT"]', enumValues: PRIVILEGE_ENUM_VALUES },
  {
    name: 'privileges_with_grant_option',
    detail: 'string[]',
    description: 'Privileges granted `WITH GRANT OPTION` (needed by the object owner for exposed definer-mode objects; HANA-SEC-040 on `application_user`).',
    defaultSnippet: '["SELECT"]',
    enumValues: PRIVILEGE_ENUM_VALUES,
  },
  { name: 'privileges_with_admin_option', detail: 'string[]', description: 'System privileges granted `WITH ADMIN OPTION` (`system_privileges` only).' },
  { name: 'roles', detail: 'string[]', description: 'Role names (`global_roles`, `schema_roles`). A name ending in `#` is for the object owner only.' },
  { name: 'roles_with_admin_option', detail: 'string[]', description: 'Roles granted `WITH ADMIN OPTION` (not with an HDI container grantor).' },
];

/** Read in `schema_privileges` only (@sap/hdi-deploy >= 3.0.0, hdi-grants-roles.md §2.3). */
const GRANTS_REFERENCE_FIELD: ArtifactFieldSpec = {
  name: 'reference',
  detail: 'string',
  description: 'Schema name, read in `schema_privileges` only. `schema` wins when both are set; without either, the grantor service\'s schema is used.',
};

/** Read in `global_roles` only, the same as `roles` (backward compatibility, hdi-grants-roles.md §2.3). */
const GRANTS_NAMES_FIELD: ArtifactFieldSpec = {
  name: 'names',
  detail: 'string[]',
  description: 'Global role names; the same as `roles` (backward compatibility).',
  deprecated: 'Use `roles`.',
};

const HDBROLE_JSON_ROOT_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'role', detail: 'object', description: 'The role: its name, its privileges and the roles it includes.' },
];

const HDBROLE_JSON_BODY_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'name', detail: 'string', description: 'Run-time role name. A name ending in `#` may hold grant-option privileges (HANA-SEC-033).' },
  { name: 'pattern_escape_character', detail: 'string', description: 'Escape character for `%` / `_` in wildcard object names. Default `\\`.' },
  { name: 'global_roles', detail: 'string[]', description: 'Roles without a schema.' },
  { name: 'schema_roles', detail: 'object[]', description: 'Schema-local roles: `{ "schema_reference"?, "names" }`.' },
  { name: 'system_privileges', detail: 'string[]', description: 'System privileges (HANA-SEC-031 / -032 on administrative or broad privileges).' },
  { name: 'schema_privileges', detail: 'object[]', description: 'Schema privileges: `{ "reference"?, "privileges", "privileges_with_grant_option"? }`.' },
  { name: 'object_privileges', detail: 'object[]', description: 'Object privileges: `{ "name", "type", "privileges", "privileges_with_grant_option"?, "pattern_mode"? }`.' },
  { name: 'global_object_privileges', detail: 'object[]', description: 'Objects without a schema: `{ "name", "type", "privileges", "schema_reference"? }`.' },
  { name: 'schema_analytic_privileges', detail: 'object[]', description: 'Analytic privileges: `{ "schema_reference"?, "privileges", "privileges_with_grant_option"? }`.' },
];

/** Entries of `.hdbrole` privilege and role lists (`hdi-grants-roles.md` §3.2). */
const ROLE_PRIVILEGE_ITEM_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'name', detail: 'string', description: 'Object name or synonym, or a wildcard pattern (`TABLE%`) with `pattern_mode`.' },
  { name: 'type', detail: 'string', description: 'Object type (`TABLE`, `VIEW`, `PROCEDURE`, `FUNCTION`, `SEQUENCE`, `SYNONYM`, `INDEX`, `TRIGGER`, ...).' },
  { name: 'privileges', detail: 'string[]', description: 'Privileges without grant option (non-empty).', defaultSnippet: '["SELECT"]', enumValues: PRIVILEGE_ENUM_VALUES },
  {
    name: 'privileges_with_grant_option',
    detail: 'string[]',
    description: 'Privileges with grant option; only in roles whose name ends with `#` (HANA-SEC-030 / -033).',
    defaultSnippet: '["SELECT"]',
    enumValues: PRIVILEGE_ENUM_VALUES,
  },
  {
    name: 'pattern_mode',
    detail: 'string',
    description: 'Required with a wildcard `name`: `include` grants to matching objects, `exclude` revokes from them.',
    defaultSnippet: '"include"',
    enumValues: [
      { value: 'include', description: 'Grant the privileges to every matching object at deployment.' },
      { value: 'exclude', description: 'Revoke the privileges from every matching object at deployment.' },
    ],
  },
  { name: 'reference', detail: 'string', description: 'Schema reference of a `schema_privileges` entry, resolved by `.hdbroleconfig`.' },
  { name: 'schema_reference', detail: 'string', description: 'Schema reference resolved by `.hdbroleconfig`; omitted = the container schema.' },
  { name: 'names', detail: 'string[]', description: 'Role or analytic privilege names (`schema_roles`, `schema_analytic_privileges`).' },
];

/** The fields of `list` called `names`, in the order of `names`. */
function pick(list: readonly ArtifactFieldSpec[], ...names: readonly string[]): readonly ArtifactFieldSpec[] {
  return names.map((name) => {
    const field = list.find((f) => f.name === name);
    if (!field) throw new Error(`Unknown key: ${name}`);
    return field;
  });
}

/** `list` with the objects that its keys hold. */
const nest = (list: readonly ArtifactFieldSpec[], values: Readonly<Record<string, JsonObjectShape>>): readonly ArtifactFieldSpec[] =>
  list.map((f) => (values[f.name] ? { ...f, value: values[f.name] } : f));

/** The privilege and role lists of a grantee (`hdi-grants-roles.md` §2.2). */
const GRANTEE: JsonObjectShape = {
  keys: nest(GRANTOR_OWNER_FIELDS, {
    system_privileges: {
      keys: [
        { name: 'privileges', detail: 'string[]', description: 'System privileges granted without admin option.' },
        ...pick(GRANTS_PRIVILEGE_ITEM_FIELDS, 'privileges_with_admin_option'),
      ],
    },
    global_roles: { keys: [...pick(GRANTS_PRIVILEGE_ITEM_FIELDS, 'roles', 'roles_with_admin_option'), GRANTS_NAMES_FIELD] },
    schema_privileges: { keys: [...pick(GRANTS_PRIVILEGE_ITEM_FIELDS, 'schema', 'privileges', 'privileges_with_grant_option'), GRANTS_REFERENCE_FIELD] },
    schema_roles: { keys: pick(GRANTS_PRIVILEGE_ITEM_FIELDS, 'schema', 'roles', 'roles_with_admin_option') },
    object_privileges: { keys: pick(GRANTS_PRIVILEGE_ITEM_FIELDS, 'schema', 'name', 'privileges', 'privileges_with_grant_option') },
    global_object_privileges: { keys: pick(GRANTS_PRIVILEGE_ITEM_FIELDS, 'name', 'type', 'privileges', 'privileges_with_grant_option') },
  }),
};

/** An object with a `target`, under a key that is the name of the object it configures. */
const targets = (target: readonly ArtifactFieldSpec[], ...more: readonly ArtifactFieldSpec[]): JsonObjectShape => ({
  named: {
    keys: [
      {
        name: 'target',
        detail: 'object',
        description: 'The object that the name stands for.',
        defaultSnippet: '{ "$1": "$2" }',
        value: { keys: target },
      },
      ...more,
    ],
  },
});

const TARGET_OBJECT: ArtifactFieldSpec = { name: 'object', detail: 'string', description: 'Required. Name of the target object.' };
const TARGET_SCHEMA: ArtifactFieldSpec = {
  name: 'schema',
  detail: 'string',
  description: 'Schema of the target. The target is then outside the dependency management of HDI. Default: the schema of the container.',
};
const TARGET_LOGICAL_SCHEMA: ArtifactFieldSpec = {
  name: 'logical_schema',
  detail: 'string',
  description: 'Logical schema (`.hdblogicalschema`) that gives the real schema at deployment. Not together with `schema`.',
};
const TARGET_REVALIDATE: ArtifactFieldSpec = {
  name: 'revalidate',
  detail: 'boolean',
  description: '`false`: a target in the container is no deployment dependency. Only without `schema`. Default `true`.',
  defaultSnippet: 'false',
};
const TARGET_REMOTE: ArtifactFieldSpec = { name: 'remote', detail: 'string', description: 'Remote source of the target.' };
const TARGET_DATABASE: ArtifactFieldSpec = { name: 'database', detail: 'string', description: 'Remote database of the target.' };

/** Template keys in `cfg/`, which the HDI Deployer replaces (`hdi-target-configs.md` §2.3). */
const templateKeys = (...fields: readonly string[]): readonly ArtifactFieldSpec[] => [
  ...fields.map((field) => ({
    name: `${field}.configure`,
    detail: 'string',
    description: `Template key for files in \`cfg/\`: \`"<service>/<field>"\`. The HDI Deployer sets \`${field}\` to that field of the bound service, and drops it when the service has no such field.`,
    defaultSnippet: `"$1/${field}"`,
  })),
  {
    name: '*.configure',
    detail: 'string',
    description: 'Template key for files in `cfg/`: `"<service>"`. The HDI Deployer sets `remote`, `database` and `schema` to the fields that the bound service has.',
  },
];

const SYNONYM_TARGET: readonly ArtifactFieldSpec[] = [
  TARGET_OBJECT,
  TARGET_SCHEMA,
  { ...TARGET_LOGICAL_SCHEMA, description: `${TARGET_LOGICAL_SCHEMA.description.slice(0, -1)} or \`revalidate\`.` },
  TARGET_REVALIDATE,
  { ...TARGET_REMOTE, description: 'Remote source of the target. Not together with `database`.' },
  { ...TARGET_DATABASE, description: 'Remote database of the target, for access across databases. Not together with `remote`.' },
];

const OLD_GRANTOR: ArtifactFieldSpec = {
  name: 'grantor',
  detail: 'string',
  description: 'Service whose schema becomes the `schema` of the target. Read in `.hdbsynonymtemplate` files.',
  deprecated: 'Use `schema.configure`.',
};

const LOGICAL_SCHEMA_TARGET: readonly ArtifactFieldSpec[] = [
  { name: 'schema', detail: 'string', description: 'Required. The real schema. It must exist, and it cannot be the schema of the container.' },
  { ...TARGET_REMOTE, description: 'Remote source that holds the schema. Projection views do not support it.' },
  { ...TARGET_DATABASE, description: 'Remote database that holds the schema. Not together with `remote` when a synonym uses the logical schema.' },
];

const VIRTUAL_TABLE_TARGET: readonly ArtifactFieldSpec[] = [
  { ...TARGET_REMOTE, description: 'Remote source; replaces the one after `AT` in the `.hdbvirtualtable`. Required without `logical_schema`.' },
  { ...TARGET_DATABASE, description: 'Remote database of the table.' },
  { ...TARGET_SCHEMA, description: 'Remote schema of the table.' },
  { ...TARGET_OBJECT, description: 'Required. Name of the remote table or view.' },
  { ...TARGET_LOGICAL_SCHEMA, description: 'Logical schema (`.hdblogicalschema`) that gives `remote`, `database` and `schema`. Not together with these keys.' },
];

const PROJECTION_VIEW_TARGET: readonly ArtifactFieldSpec[] = [
  { ...TARGET_OBJECT, description: 'Required. Table or view that the projection view reads.' },
  { ...TARGET_SCHEMA, description: 'Schema of the table or view. Default: the schema of the container.' },
  TARGET_LOGICAL_SCHEMA,
  TARGET_REVALIDATE,
];

/** `.hdbvirtualfunctionconfig` and `.hdbvirtualprocedureconfig` (`hdi-target-configs.md` §5.1). */
const virtualRoutine = (suffix: string): JsonObjectShape =>
  targets([{ ...TARGET_REMOTE, description: `Required. Remote source; replaces the one after \`AT\` in the \`${suffix}\`.` }]);

const CONTAINER_OBJECT: readonly ArtifactFieldSpec[] = [
  { ...TARGET_OBJECT, description: 'Required. Object of the container. Objects of other schemas are not possible.' },
];

const TYPE_CONFIG_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'line_terminator', detail: 'string', description: 'End of a line. Default: found in the file (`\\n`, `\\r` or `\\r\\n`).', defaultSnippet: '"\\\\n"' },
  { name: 'delimiter', detail: 'string', description: 'Sign between two values. Default `,`. Nothing between two of them is `NULL`, a quoted empty string is an empty value.', defaultSnippet: '";"' },
  { name: 'do_quote', detail: 'boolean', description: 'Whether values can be in quotes. Default `true`.', defaultSnippet: 'true' },
  { name: 'quote_character', detail: 'string', description: 'Quote sign. Default `"`.', defaultSnippet: '"\\\\""' },
  { name: 'do_escape', detail: 'boolean', description: 'Whether the escape character is read. Default `false`.', defaultSnippet: 'true' },
  { name: 'escape_character', detail: 'string', description: 'Escape character. Default `\\`.', defaultSnippet: '"\\\\\\\\"' },
  { name: 'do_weak_escape', detail: 'boolean', description: 'Only the delimiter, the quote and the escape character can be escaped. Default `true`.', defaultSnippet: 'false' },
  { name: 'use_escape_sequences', detail: 'boolean', description: 'Reads `\\n`, `\\r` and `\\t` as control characters. Default `true`.', defaultSnippet: 'false' },
];

const SOURCE_DATA_FIELDS: readonly ArtifactFieldSpec[] = [
  {
    name: 'data_type',
    detail: 'string',
    description: 'Required. Format of the data file.',
    defaultSnippet: '"CSV"',
    enumValues: [
      { value: 'CSV', description: 'A `.csv` file.' },
      { value: 'PROPERTIES', description: 'A `.properties` file with translated texts.' },
    ],
  },
  { name: 'file_name', detail: 'string', description: 'Required. Run-time name of the data file, with its name space: `"<namespace>::<file>.csv"`.' },
  { name: 'has_header', detail: 'boolean', description: 'The first line holds the names of the columns. Default `false`.', defaultSnippet: 'true' },
  { name: 'no_data_import', detail: 'boolean', description: 'Reserves the keys and imports no data. Default `false`.', defaultSnippet: 'true' },
  { name: 'delete_existing_foreign_data', detail: 'boolean', description: 'Deletes the rows that match the `include_filter` at deployment, also rows that other sources wrote. Default `false`.', defaultSnippet: 'true' },
  {
    name: 'dialect',
    detail: 'string',
    description: 'Dialect of the data file. Default `HANA`.',
    defaultSnippet: '"HANA"',
    enumValues: [
      { value: 'HANA', description: 'Rows of a table (default).' },
      { value: 'HANA-JSON', description: 'JSON documents of a collection, with `is_collection_table`.' },
    ],
  },
  { name: 'type_config', detail: 'object', description: 'How a CSV file is read.', defaultSnippet: '{ "delimiter": "$1" }', value: { keys: TYPE_CONFIG_FIELDS } },
];

const MAPPING_PARAMETER_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'start_with', detail: 'number', description: '`range`: the first number.', defaultSnippet: '1' },
  { name: 'increment_by', detail: 'number', description: '`range`: the step to the next number.', defaultSnippet: '1' },
  { name: 'column_name', detail: 'string', description: '`decodeBase16`, `decodeBase64`: header name of the CSV column to decode.' },
  { name: 'column_number', detail: 'number', description: '`decodeBase16`, `decodeBase64`: number of the CSV column to decode. The first column is `1`.', defaultSnippet: '1' },
  { name: 'char62', detail: 'string', description: '`decodeBase64`: the character for the value 62.', defaultSnippet: '"+"' },
  { name: 'char63', detail: 'string', description: '`decodeBase64`: the character for the value 63.', defaultSnippet: '"/"' },
  { name: 'file_name', detail: 'string', description: '`extractLanguageCodeFromFileName`: the file name without the language code and the suffix.' },
];

const COLUMN_MAPPING_FIELDS: readonly ArtifactFieldSpec[] = [
  {
    name: 'type',
    detail: 'string',
    description: 'Whether the column gets a constant or the result of a function.',
    defaultSnippet: '"constant"',
    enumValues: [
      { value: 'constant', description: 'The same `value` in every row.' },
      { value: 'function', description: 'The result of the function `name` with its `parameters`.' },
    ],
  },
  { name: 'value', detail: 'string', description: 'The constant (`"type": "constant"`).' },
  {
    name: 'name',
    detail: 'string',
    description: 'The function (`"type": "function"`).',
    enumValues: [
      { value: 'range', description: 'Counts the rows, from `start_with` in steps of `increment_by`.' },
      { value: 'decodeBase16', description: 'Decodes the hexadecimal text of a CSV column.' },
      { value: 'decodeBase64', description: 'Decodes the Base64 text of a CSV column.' },
      { value: 'getCurrentSchemaName', description: 'Name of the run-time schema of the container.' },
      { value: 'extractLanguageCodeFromFileName', description: 'Language code at the end of a file name: `en_US` in `<file_name>_en_US.properties`.' },
    ],
  },
  { name: 'parameters', detail: 'object', description: 'Parameters of the function.', defaultSnippet: '{ "$1": $2 }', value: { keys: MAPPING_PARAMETER_FIELDS } },
];

const TABLE_DATA_IMPORT_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'target_table', detail: 'string', description: 'Required. Table of the container that gets the data.' },
  { name: 'source_data', detail: 'object', description: 'Required. The data file.', defaultSnippet: '{ "data_type": "CSV", "file_name": "$1", "has_header": true }', value: { keys: SOURCE_DATA_FIELDS } },
  {
    name: 'import_settings',
    detail: 'object',
    description: 'The columns to fill, and filters for the rows.',
    defaultSnippet: '{ "import_columns": ["$1"] }',
    value: {
      keys: [
        { name: 'import_columns', detail: 'string[]', description: 'Required. Columns of the target table that the import fills.', defaultSnippet: '["$1"]' },
        { name: 'include_filter', detail: 'object[]', description: 'Imports only rows that match one of the objects. A row matches an object when all its columns have these values.', defaultSnippet: '[{ "$1": "$2" }]' },
        { name: 'exclude_filter', detail: 'object[]', description: 'Leaves out rows that match one of the objects. A row matches an object when all its columns have these values.', defaultSnippet: '[{ "$1": "$2" }]' },
      ],
    },
  },
  {
    name: 'column_mappings',
    detail: 'object',
    description: 'Source of every target column: the number of a CSV column, its header name, a constant or a function. Not needed when the header has the names of the columns.',
    defaultSnippet: '{ "$1": 1 }',
    value: { named: { keys: COLUMN_MAPPING_FIELDS } },
  },
  { name: 'is_collection_table', detail: 'boolean', description: 'The target is a collection of the JSON Document Store. Default `false`.', defaultSnippet: 'true' },
];

const BOOLEAN_STRINGS = (yes: string, no: string): readonly ArtifactEnumValue[] => [
  { value: 'true', description: yes },
  { value: 'false', description: no },
];

const MODIFIES = (what: string): ArtifactFieldSpec => ({
  name: 'modifies',
  detail: 'string',
  description: `Extension files only: \`"<package>:<name>"\` of the ${what} that this file extends.`,
});

const JSON_SHAPES: Readonly<Record<string, JsonObjectShape>> = {
  xsaccess: {
    keys: nest(XSACCESS_ROOT_FIELDS, {
      authentication: { keys: XSACCESS_AUTH_FIELDS },
      cors: { keys: XSACCESS_CORS_FIELDS },
      headers: {
        keys: nest(XSACCESS_HEADERS_FIELDS, {
          customHeaders: {
            keys: [
              { name: 'name', detail: 'string', description: 'Name of the response header.' },
              { name: 'value', detail: 'string', description: 'Value of the response header.' },
            ],
          },
        }),
      },
      mime_mapping: {
        keys: [
          { name: 'extension', detail: 'string', description: 'File extension without the dot.' },
          { name: 'mimetype', detail: 'string', description: 'MIME type that the server sends for this extension.' },
        ],
      },
      rewrite_rules: {
        keys: [
          { name: 'source', detail: 'string', description: 'Regular expression for the path of the request.' },
          { name: 'target', detail: 'string', description: 'Path that replaces the match.' },
        ],
      },
    }),
  },
  xsprivileges: {
    keys: [
      {
        name: 'privileges',
        detail: 'object[]',
        description: 'Required. The application privileges of the package. Only `_SYS_REPO` holds them after the activation, until they are granted.',
        defaultSnippet: '[{ "name": "$1", "description": "$2" }]',
        value: {
          keys: [
            { name: 'name', detail: 'string', description: 'Required. Name without the package: the activation adds it (`<package>::<name>`).' },
            { name: 'description', detail: 'string', description: 'Free text.' },
          ],
        },
      },
    ],
  },
  xssqlcc: {
    keys: [
      { name: 'description', detail: 'string', description: 'Free text.' },
      {
        name: 'role_for_auto_user',
        detail: 'string',
        description: 'Repository role `"<package>::<role>"`. The technical user of the connection gets it when an administrator activates the configuration.',
      },
    ],
  },
  hdbviewcache: {
    keys: [
      { name: 'view_schema', detail: 'string', description: 'Schema of the view. A view of the repository is found without it.' },
      { name: 'view', detail: 'string', description: 'The view that gets the static result cache, `"<package>::<view>"` for one of the repository. Without it the activation creates nothing.' },
      { name: 'projection_list', detail: 'string[]', description: 'Columns to keep in the cache. All columns without it.', defaultSnippet: '["$1"]' },
      { name: 'filter', detail: 'string', description: 'SQL condition on the columns of the view. Only the rows that meet it are kept in the cache.' },
      { name: 'retention_period', detail: 'number', description: 'Minutes until the cache is refreshed. Default `60`.', defaultSnippet: '60' },
      {
        name: 'is_template',
        detail: 'boolean',
        description: 'The activation creates the cache only with `false`. Without the key it succeeds and creates nothing.',
        defaultSnippet: 'false',
        enumValues: [
          { value: 'false', description: 'The view gets the cache.' },
          { value: 'true', description: 'The file is activated and the view gets no cache.' },
        ],
      },
    ],
  },
  xsjob: {
    keys: [
      { name: 'description', detail: 'string', description: 'Text shown in the XS Administration Tool.' },
      { name: 'action', detail: 'string', description: 'Required. The function to run, `"<package>:<service>.xsjs::<function>"`, or a SQLScript procedure.' },
      {
        name: 'schedules',
        detail: 'object[]',
        description: 'Required. When the job runs.',
        defaultSnippet: '[{ "description": "$1", "xscron": "* * * * * 0 0" }]',
        value: {
          keys: [
            { name: 'description', detail: 'string', description: 'Free text.' },
            {
              name: 'xscron',
              detail: 'string',
              description:
                'Required. Seven fields: year (4 digits), month (`1` to `12`), day (`-31` to `31`), day of the week (`mon` to `sun`), hour (`0` to `23`), minute (`0` to `59`), second (`0` to `59`). `*` is any value, `*/n` every n-th one.',
              defaultSnippet: '"* * * * * 0 0"',
            },
            { name: 'parameter', detail: 'object', description: 'Input parameters of the function or procedure, by name.', defaultSnippet: '{ "$1": "$2" }' },
            {
              name: 'signature_version',
              detail: 'number',
              description: 'Whole number to raise when the parameters of the action change. Schedules created at run time are then deactivated. Default `0`.',
              defaultSnippet: '1',
            },
          ],
        },
      },
    ],
  },
  xsoauthappconfig: {
    keys: [
      { name: 'clientConfig', detail: 'string', description: 'Required. The client configuration (`.xsoauthclientconfig`): `"<package>:<name>"`.' },
      { name: 'description', detail: 'string', description: 'Free text.' },
      { name: 'mandatoryScopes', detail: 'string[]', description: 'OAuth scopes that are always requested.', defaultSnippet: '["$1"]' },
      { name: 'optionalScopes', detail: 'string[]', description: 'More OAuth scopes.', defaultSnippet: '["$1"]' },
      MODIFIES('application configuration'),
    ],
  },
  xsoauthclientconfig: {
    keys: [
      { name: 'clientFlavor', detail: 'string', description: 'Required. The client flavor (`.xsoauthclientflavor`): `"<package>:<name>"`.' },
      { name: 'clientID', detail: 'string', description: 'Required. ID of the client at the authorization server.' },
      {
        name: 'clientAuthType',
        detail: 'string',
        description: 'Required. How the client logs on to the authorization server.',
        defaultSnippet: '"basic"',
        enumValues: [
          { value: 'basic', description: 'User name and password.' },
          { value: 'cert', description: 'Client certificate.' },
        ],
      },
      { name: 'authorizationEndpointURL', detail: 'string', description: 'Required. Path of the authorization endpoint.', defaultSnippet: '"/sap/bc/sec/oauth2/authorize"' },
      { name: 'tokenEndpointURL', detail: 'string', description: 'Required. Path of the token endpoint.', defaultSnippet: '"/sap/bc/sec/oauth2/token"' },
      { name: 'revocationEndpointURL', detail: 'string', description: 'Required. Path of the revocation endpoint.', defaultSnippet: '"/sap/bc/sec/oauth2/revoke"' },
      {
        name: 'flow',
        detail: 'string',
        description: 'Required. The OAuth flow.',
        defaultSnippet: '"authCode"',
        enumValues: [
          { value: 'saml2Bearer', description: 'SAML 2.0 bearer assertion. Needs `samlIssuer`.' },
          { value: 'authCode', description: 'Authorization code. Needs `redirectURL`.' },
        ],
      },
      { name: 'description', detail: 'string', description: 'Free text.' },
      { name: 'samlIssuer', detail: 'string', description: 'Issuer ID of the SAML assertion. Required with `"flow": "saml2Bearer"`.' },
      { name: 'redirectURL', detail: 'string', description: 'URL that gets the authorization code. Required with `"flow": "authCode"`.', defaultSnippet: '"$1/sap/hana/xs/oAuth/lib/runtime/tokenRequest.xsjs"' },
      {
        name: 'scopeReq',
        detail: 'string',
        description: 'How the scopes are requested.',
        defaultSnippet: '"maxScopes"',
        enumValues: [
          { value: 'maxScopes', description: 'All scopes in one request. The only value that is implemented.' },
          { value: 'iterativeScopes', description: 'Not implemented.' },
        ],
      },
      {
        name: 'shared',
        detail: 'string',
        description: 'Whether several applications use the configuration.',
        defaultSnippet: '"true"',
        enumValues: BOOLEAN_STRINGS('Applications share the configuration. The only value that is implemented.', 'Not implemented.'),
      },
      MODIFIES('client configuration'),
    ],
  },
  xsoauthclientflavor: {
    keys: [
      {
        name: 'parameters',
        detail: 'object[]',
        description: 'Required. The parameters of the OAuth requests.',
        defaultSnippet: '[{ "flavorStep": "1Aut", "paramLocation": "uri", "paramName": "$1", "paramValue": "$2", "valueType": "litr", "paramMandatory": "true" }]',
        value: {
          keys: [
            {
              name: 'flavorStep',
              detail: 'string',
              description: 'Required. The step whose request gets the parameter.',
              defaultSnippet: '"1Aut"',
              enumValues: [
                { value: '1Aut', description: 'Authorization step.' },
                { value: '2Gra', description: 'Grant step, which gets the access token.' },
                { value: '3Prc', description: 'Step that calls the protected resource.' },
                { value: '4Ref', description: 'Refresh step.' },
                { value: '5Rev', description: 'Revocation step.' },
                { value: 'saml', description: 'SAML step.' },
              ],
            },
            {
              name: 'paramLocation',
              detail: 'string',
              description: 'Required. Part of the request that holds the parameter.',
              defaultSnippet: '"uri"',
              enumValues: [
                { value: 'uri', description: 'The URI.' },
                { value: 'head', description: 'A request header.' },
                { value: 'para', description: 'The request body.' },
              ],
            },
            { name: 'paramName', detail: 'string', description: 'Required. Name of the parameter.' },
            { name: 'paramValue', detail: 'string', description: 'Required. The value itself, or the name of the value to evaluate (see `valueType`).' },
            {
              name: 'valueType',
              detail: 'string',
              description: 'Required. How `paramValue` is read.',
              defaultSnippet: '"litr"',
              enumValues: [
                { value: 'litr', description: 'The value is sent as it is.' },
                { value: 'eval', description: 'The runtime evaluates the value.' },
                { value: 'sec', description: 'The runtime evaluates the value securely.' },
              ],
            },
            {
              name: 'paramMandatory',
              detail: 'string',
              description: 'Required. Whether the request needs the parameter. A string, not a boolean.',
              defaultSnippet: '"true"',
              enumValues: BOOLEAN_STRINGS('The request needs the parameter.', 'The request can leave out the parameter.'),
            },
          ],
        },
      },
    ],
  },
  hdiconfig: { keys: nest(HDICONFIG_ROOT_FIELDS, { file_suffixes: { named: { keys: HDICONFIG_SUFFIX_FIELDS } } }) },
  hdinamespace: {
    keys: [
      { name: 'name', detail: 'string', description: 'Required. Name space of the folder. `""` is no name space. No `/` and no `:`.' },
      {
        name: 'subfolder',
        detail: 'string',
        description: 'What the name of a sub-folder does to the name space.',
        defaultSnippet: '"append"',
        enumValues: [
          { value: 'append', description: 'A sub-folder adds its name to the name space.' },
          { value: 'ignore', description: 'A sub-folder has the same name space.' },
        ],
      },
    ],
  },
  hdbgrants: { named: { keys: nest(HDBGRANTS_ROOT_FIELDS, { object_owner: GRANTEE, application_user: GRANTEE }) } },
  hdbrole: {
    keys: nest(HDBROLE_JSON_ROOT_FIELDS, {
      role: {
        keys: nest(HDBROLE_JSON_BODY_FIELDS, {
          schema_roles: { keys: pick(ROLE_PRIVILEGE_ITEM_FIELDS, 'schema_reference', 'names') },
          schema_privileges: { keys: pick(ROLE_PRIVILEGE_ITEM_FIELDS, 'reference', 'privileges', 'privileges_with_grant_option') },
          object_privileges: { keys: pick(ROLE_PRIVILEGE_ITEM_FIELDS, 'name', 'type', 'privileges', 'privileges_with_grant_option', 'pattern_mode') },
          global_object_privileges: { keys: pick(ROLE_PRIVILEGE_ITEM_FIELDS, 'name', 'type', 'privileges', 'privileges_with_grant_option', 'schema_reference') },
          schema_analytic_privileges: { keys: pick(ROLE_PRIVILEGE_ITEM_FIELDS, 'schema_reference', 'privileges', 'privileges_with_grant_option', 'names') },
        }),
      },
    }),
  },
  hdbroleconfig: {
    named: {
      named: {
        keys: [
          { name: 'schema', detail: 'string', description: 'The real schema of the reference. Not together with `logical_schema`.' },
          { name: 'logical_schema', detail: 'string', description: 'Logical schema (`.hdblogicalschema`) that gives the real schema at deployment. Not together with `schema`.' },
        ],
      },
    },
  },
  hdbsynonym: targets(SYNONYM_TARGET, {
    name: 'schema',
    detail: 'string',
    description: '`[XSC]` Schema in which the synonym is created. An HDI synonym is always in the schema of the container.',
  }),
  hdbsynonymconfig: targets([...SYNONYM_TARGET, ...templateKeys('schema', 'remote', 'database'), OLD_GRANTOR]),
  hdbpublicsynonym: targets(CONTAINER_OBJECT),
  hdbsysbicsynonym: targets(CONTAINER_OBJECT),
  hdblogicalschema: targets(LOGICAL_SCHEMA_TARGET),
  hdblogicalschemaconfig: targets([...LOGICAL_SCHEMA_TARGET, ...templateKeys('schema', 'remote', 'database')]),
  hdbvirtualtableconfig: targets([...VIRTUAL_TABLE_TARGET, ...templateKeys('schema', 'remote', 'database')]),
  hdbvirtualfunctionconfig: virtualRoutine('.hdbvirtualfunction'),
  hdbvirtualprocedureconfig: virtualRoutine('.hdbvirtualprocedure'),
  hdbprojectionviewconfig: targets([...PROJECTION_VIEW_TARGET, ...templateKeys('schema')]),
  hdbtabledata: {
    keys: [
      { name: 'format_version', detail: 'number', description: 'Version of the file format: `1`.', defaultSnippet: '1' },
      { name: 'imports', detail: 'object[]', description: 'Required. The imports, each with one data file.', defaultSnippet: '[{ "target_table": "$1" }]', value: { keys: TABLE_DATA_IMPORT_FIELDS } },
    ],
  },
  hdbeshconfig: {
    keys: [
      { name: 'Fullname', detail: 'string', description: 'Required. Name of the view, with its name space.' },
      {
        name: 'EntityType',
        detail: 'object',
        description: 'Required. The annotations of the view, and its columns in `Properties`.',
        defaultSnippet: '{ "@EnterpriseSearch.enabled": true, "Properties": [{ "Name": "$1" }] }',
        value: {
          keys: [
            {
              name: 'Properties',
              detail: 'object[]',
              description: 'Required. The columns of the view with their annotations.',
              defaultSnippet: '[{ "Name": "$1" }]',
              value: { keys: [{ name: 'Name', detail: 'string', description: 'Name of the column.' }] },
            },
          ],
        },
      },
    ],
  },
  hdbafllangprocedure: {
    keys: [
      { name: 'procedure', detail: 'string', description: 'Name of the procedure. Default: the name of the file, with its name space.' },
      { name: 'area', detail: 'string', description: 'Function area of the AFL, such as `AFLPAL`. An administrator installs the library.' },
      { name: 'function', detail: 'string', description: 'Function of the area that the procedure calls.' },
      {
        name: 'parameters',
        detail: 'object[]',
        description: 'Parameters of the procedure, in the order of the function.',
        defaultSnippet: '[{ "type": "$1", "direction": "IN" }]',
        value: {
          keys: [
            { name: 'type', detail: 'string', description: 'Table type of the parameter.' },
            {
              name: 'direction',
              detail: 'string',
              description: 'Whether the procedure reads or fills the table.',
              defaultSnippet: '"IN"',
              enumValues: [
                { value: 'IN', description: 'Input table.' },
                { value: 'OUT', description: 'Result table.' },
              ],
            },
          ],
        },
      },
    ],
  },
};

/** Languages whose files hold JSON with known keys. A `.hdbrole` of XS Classic is no JSON. */
export const JSON_KEY_LANGUAGES: readonly string[] = [...Object.keys(JSON_SHAPES), 'hdbrevokes'];

/** The keys and the fixed values of the object at `path`: the keys around it, from the root, without the lists. */
export function jsonFieldsAt(languageId: string, path: readonly string[]): readonly ArtifactFieldSpec[] {
  let shape: JsonObjectShape | undefined = JSON_SHAPES[languageId === 'hdbrevokes' ? 'hdbgrants' : languageId];
  for (const key of path) shape = shape?.keys?.find((f) => f.name === key)?.value ?? shape?.named;
  return shape?.keys ?? [];
}

/** Every object of the known keys of a language, with its path (`*` for a key that is a name): for tests against the specs. */
export function jsonObjects(languageId: string): ReadonlyMap<string, readonly ArtifactFieldSpec[]> {
  const out = new Map<string, readonly ArtifactFieldSpec[]>();
  const visit = (shape: JsonObjectShape | undefined, path: readonly string[]): void => {
    if (!shape) return;
    if (shape.keys) out.set(path.join('.'), shape.keys);
    for (const f of shape.keys ?? []) visit(f.value, [...path, f.name]);
    visit(shape.named, [...path, '*']);
  };
  visit(JSON_SHAPES[languageId === 'hdbrevokes' ? 'hdbgrants' : languageId], []);
  return out;
}
