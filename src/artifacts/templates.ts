/**
 * The skeletons of new artifacts (docs/specs/artifacts/artifact-templates.md): the one source of the New Artifact
 * command and of `snippets/artifacts.code-snippets`, which `npm run build:snippets` writes from it.
 * Pure TypeScript, no VS Code dependency.
 */
import { HDI_SUFFIX_PLUGINS } from '../analyzer/hdi-plugins';
import type { PlatformId } from '../analyzer/target-platforms';

/** The groups of the picker, in its order (§2). */
export const ARTIFACT_CATEGORIES = ['Tables, Views and Data', 'Routines', 'Security', 'XS Services', 'Configuration'] as const;
export type ArtifactCategory = (typeof ARTIFACT_CATEGORIES)[number];

/**
 * What the name of a new file stands for (§3.1): a database object, a CDS entity (whose names allow fewer characters),
 * the file alone, or nothing, because the file has a fixed name such as `.xsaccess`.
 */
export type ArtifactNaming = 'object' | 'cds' | 'file' | 'fixed';

/** The names in a skeleton (§3), as snippet source: a name that is not known yet is a tab stop. */
export interface TemplateNames {
  /** The object without its namespace; the base name of the file. */
  readonly object: string;
  /** The object with its namespace. */
  readonly full: string;
  /** The namespace or package as a CDS path; `''` without one. */
  readonly cdsNamespace: string;
  /** The file `name` of the same package, as the XS Classic repository writes it: `<package>:<name>` `[XSC]`. */
  repositoryFile(name: string): string;
  /** Another object of the same namespace: the tab stop `stop` with the default `name`. */
  other(stop: number, name: string): string;
}

export interface ArtifactFile {
  /** Without the dot. */
  readonly suffix: string;
  /** The content is JSON: names are escaped as JSON strings. */
  readonly json?: boolean;
  /** The lines of the skeleton in VS Code snippet syntax. Tab stops 1 and 2 are left to the names. */
  readonly body: (names: TemplateNames) => readonly string[];
}

/** The static snippet of a skeleton (§5). */
export interface ArtifactSnippet {
  readonly title: string;
  readonly prefix: string;
  readonly description: string;
  /** The default of the object name. */
  readonly name: string;
  /** Language IDs; the suffix of the file when absent. */
  readonly scope?: readonly string[];
  /** Only a part of the skeleton, for a file that has the rest. */
  readonly body?: ArtifactFile['body'];
}

export interface ArtifactTemplate {
  readonly id: string;
  readonly label: string;
  readonly category: ArtifactCategory;
  readonly platforms: readonly PlatformId[];
  readonly naming: ArtifactNaming;
  /** The file that opens. */
  readonly file: ArtifactFile;
  /** A second file with the same base name that the first one needs (§2.1). */
  readonly companion?: ArtifactFile;
  readonly snippet?: ArtifactSnippet;
}

const XSC: readonly PlatformId[] = ['xsc'];
const HDI: readonly PlatformId[] = ['hdi', 'cloud'];
/** SAP HANA Cloud has no build plug-in for HDI CDS. */
const HDI_ON_PREMISE: readonly PlatformId[] = ['hdi'];

const SQL_SCOPE = ['hanasql', 'sql'];

const procedureBody = (header: string, n: TemplateNames, source: string, end: string): string[] => [
  `PROCEDURE ${header} (`,
  '  IN ${4:iv_id} ${5:NVARCHAR(36)},',
  '  OUT ${6:et_result} TABLE ("ID" NVARCHAR(36))',
  ')',
  'LANGUAGE SQLSCRIPT',
  'SQL SECURITY INVOKER',
  'READS SQL DATA',
  'AS',
  'BEGIN',
  '  DECLARE EXIT HANDLER FOR SQLEXCEPTION',
  '  BEGIN',
  '    -- Record ::SQL_ERROR_CODE and ::SQL_ERROR_MESSAGE here',
  '    RESIGNAL;',
  '  END;',
  '',
  '  ${6:et_result} = SELECT "ID"',
  `    FROM ${source}"${n.other(7, 'MY_TABLE')}"`,
  '    WHERE "ID" = :${4:iv_id};',
  end,
];

const cdsEntity = (n: TemplateNames): string[] => [
  `entity ${n.object} {`,
  '  key ${4:ID} : String(36);',
  '  ${5:Amount} : Decimal(15, 2);',
  '  CreatedAt : UTCTimestamp;',
  '} technical configuration {',
  '  column store;',
  '};',
];

/** Every skeleton, in the order of the picker within its category. */
export const ARTIFACT_TEMPLATES: readonly ArtifactTemplate[] = [
  // ---- [XSA] [HDI] [CLOUD] ------------------------------------------------------------------------------------------
  {
    id: 'hdi-table',
    label: 'Table',
    category: 'Tables, Views and Data',
    platforms: HDI,
    naming: 'object',
    file: {
      suffix: 'hdbtable',
      body: (n) => [
        `COLUMN TABLE "${n.full}" (`,
        '  "${3:ID}" NVARCHAR(36) NOT NULL,',
        '  "${4:NAME}" NVARCHAR(128),',
        '  "CREATED_AT" TIMESTAMP DEFAULT CURRENT_UTCTIMESTAMP,',
        '  PRIMARY KEY ("${3:ID}")',
        ')',
      ],
    },
    snippet: {
      title: 'HDI Table Definition',
      prefix: 'hdi-table',
      description: 'Headerless HDI COLUMN TABLE artifact (.hdbtable)',
      name: 'MY_TABLE',
    },
  },
  {
    id: 'hdi-view',
    label: 'View',
    category: 'Tables, Views and Data',
    platforms: HDI,
    naming: 'object',
    file: {
      suffix: 'hdbview',
      body: (n) => [`VIEW "${n.full}" AS`, 'SELECT', '  "${3:ID}",', '  "${4:NAME}"', `FROM "${n.other(5, 'MY_TABLE')}"`],
    },
    snippet: {
      title: 'HDI View Definition',
      prefix: 'hdi-view',
      description: 'Headerless HDI VIEW artifact (.hdbview)',
      name: 'V_MY_VIEW',
    },
  },
  {
    id: 'hdi-table-type',
    label: 'Table Type',
    category: 'Tables, Views and Data',
    platforms: HDI,
    naming: 'object',
    file: {
      suffix: 'hdbtabletype',
      body: (n) => [`TYPE "${n.full}" AS TABLE (`, '  "${3:ID}" NVARCHAR(36),', '  "${4:NAME}" NVARCHAR(128)', ')'],
    },
    snippet: {
      title: 'HDI Table Type Definition',
      prefix: 'hdi-tabletype',
      description: 'Headerless HDI table TYPE artifact (.hdbtabletype)',
      name: 'TT_ITEMS',
    },
  },
  {
    id: 'hdi-cds',
    label: 'CDS Entity',
    category: 'Tables, Views and Data',
    platforms: HDI_ON_PREMISE,
    naming: 'cds',
    file: {
      suffix: 'hdbcds',
      body: (n) => [...(n.cdsNamespace ? [`namespace ${n.cdsNamespace};`] : []), ...cdsEntity(n)],
    },
    snippet: {
      title: 'HANA CDS Entity',
      prefix: 'cds-entity',
      description: 'SAP HANA CDS entity definition (.hdbdd / .hdbcds)',
      name: 'SalesOrder',
      scope: ['hdbdd', 'hdbcds'],
      body: cdsEntity,
    },
  },
  {
    id: 'hdi-index',
    label: 'Index',
    category: 'Tables, Views and Data',
    platforms: HDI,
    naming: 'object',
    file: { suffix: 'hdbindex', body: (n) => [`INDEX "${n.full}" ON "${n.other(3, 'MY_TABLE')}" ("\${4:NAME}")`] },
    snippet: {
      title: 'HDI Index Definition',
      prefix: 'hdi-index',
      description: 'Headerless HDI INDEX artifact (.hdbindex)',
      name: 'IDX_MY_TABLE_NAME',
    },
  },
  {
    id: 'hdi-sequence',
    label: 'Sequence',
    category: 'Tables, Views and Data',
    platforms: HDI,
    naming: 'object',
    file: { suffix: 'hdbsequence', body: (n) => [`SEQUENCE "${n.full}" START WITH \${3:1} INCREMENT BY \${4:1} NO CYCLE`] },
    snippet: {
      title: 'HDI Sequence Definition',
      prefix: 'hdi-sequence',
      description: 'Headerless HDI SEQUENCE artifact (.hdbsequence)',
      name: 'SEQ_ITEM_ID',
    },
  },
  {
    id: 'hdi-synonym',
    label: 'Synonym with Configuration',
    category: 'Tables, Views and Data',
    platforms: HDI,
    naming: 'object',
    file: {
      suffix: 'hdbsynonymconfig',
      json: true,
      body: (n) => [
        '{',
        `  "${n.full}": {`,
        '    "target": {',
        '      "schema": "${3:EXT_SCHEMA}",',
        '      "object": "${4:EXT_TABLE}"',
        '    }',
        '  }',
        '}',
      ],
    },
    companion: { suffix: 'hdbsynonym', json: true, body: (n) => ['{', `  "${n.full}": {}`, '}'] },
    snippet: {
      title: 'HDI Synonym Target',
      prefix: 'hdi-synonym',
      description: 'HDI synonym with its target (.hdbsynonym / .hdbsynonymconfig)',
      name: 'EXT_TABLE_SYN',
      scope: ['hdbsynonym', 'hdbsynonymconfig'],
    },
  },
  {
    id: 'hdi-table-data',
    label: 'Table Data with CSV File',
    category: 'Tables, Views and Data',
    platforms: HDI,
    naming: 'file',
    file: {
      suffix: 'hdbtabledata',
      json: true,
      body: (n) => [
        '{',
        '  "format_version": 1,',
        '  "imports": [',
        '    {',
        `      "target_table": "${n.other(3, 'MY_TABLE')}",`,
        '      "source_data": {',
        '        "data_type": "CSV",',
        `        "file_name": "${n.full}.csv",`,
        '        "has_header": true',
        '      },',
        '      "import_settings": {',
        '        "import_columns": ["${4:ID}", "${5:NAME}"]',
        '      },',
        '      "column_mappings": {',
        '        "${4:ID}": "ID",',
        '        "${5:NAME}": "NAME"',
        '      }',
        '    }',
        '  ]',
        '}',
      ],
    },
    companion: { suffix: 'csv', body: () => ['ID,NAME'] },
    snippet: {
      title: 'HDI Table Data Import',
      prefix: 'hdi-tabledata',
      description: 'HDI import of a CSV file into a table (.hdbtabledata)',
      name: 'my_data',
    },
  },
  {
    id: 'hdi-procedure',
    label: 'Procedure',
    category: 'Routines',
    platforms: HDI,
    naming: 'object',
    file: { suffix: 'hdbprocedure', body: (n) => procedureBody(`"${n.full}"`, n, '', 'END') },
    snippet: {
      title: 'SAP HANA SQLScript Procedure (HDI, Secure)',
      prefix: 'hana-proc',
      description: 'Headerless HDI SQLScript PROCEDURE with SQL SECURITY INVOKER and SQLEXCEPTION handler',
      name: 'PR_DO_WORK',
      scope: [...SQL_SCOPE, 'hdbprocedure'],
    },
  },
  {
    id: 'hdi-table-function',
    label: 'Table Function',
    category: 'Routines',
    platforms: HDI,
    naming: 'object',
    file: {
      suffix: 'hdbfunction',
      body: (n) => [
        `FUNCTION "${n.full}" (IN \${3:iv_filter} \${4:NVARCHAR(64)})`,
        'RETURNS TABLE (',
        '  "ID" NVARCHAR(36),',
        '  "AMOUNT" DECIMAL(15, 2)',
        ')',
        'LANGUAGE SQLSCRIPT',
        'SQL SECURITY INVOKER',
        'AS',
        'BEGIN',
        '  RETURN SELECT',
        '      "ID",',
        '      "AMOUNT"',
        `    FROM "${n.other(5, 'MY_TABLE')}"`,
        '    WHERE "CATEGORY" = :${3:iv_filter};',
        'END',
      ],
    },
    snippet: {
      title: 'SAP HANA HDI Table Function',
      prefix: 'hana-tfunc',
      description: 'Headerless HDI SQLScript TABLE FUNCTION with SQL SECURITY INVOKER',
      name: 'TF_GET_ITEMS',
      scope: [...SQL_SCOPE, 'hdbfunction', 'hdbtablefunction'],
    },
  },
  {
    id: 'hdi-scalar-function',
    label: 'Scalar Function',
    category: 'Routines',
    platforms: HDI,
    naming: 'object',
    file: {
      suffix: 'hdbfunction',
      body: (n) => [
        `FUNCTION "${n.full}" (`,
        '  IN ${3:iv_amount} DECIMAL(15, 2),',
        '  IN ${4:iv_rate} DECIMAL(5, 4)',
        ')',
        'RETURNS ${5:rv_net} DECIMAL(15, 2)',
        'LANGUAGE SQLSCRIPT',
        'SQL SECURITY INVOKER',
        'DETERMINISTIC',
        'AS',
        'BEGIN',
        '  ${5:rv_net} = :${3:iv_amount} * (1 - :${4:iv_rate});',
        'END',
      ],
    },
    snippet: {
      title: 'SAP HANA HDI Scalar Function',
      prefix: 'hana-sfunc',
      description: 'Headerless HDI SQLScript SCALAR FUNCTION with SQL SECURITY INVOKER',
      name: 'SF_CALC_DISCOUNT',
      scope: [...SQL_SCOPE, 'hdbfunction'],
    },
  },
  {
    id: 'hdi-library',
    label: 'SQLScript Library',
    category: 'Routines',
    platforms: HDI,
    naming: 'object',
    file: {
      suffix: 'hdblibrary',
      body: (n) => [
        `LIBRARY "${n.full}"`,
        'LANGUAGE SQLSCRIPT',
        'AS',
        'BEGIN',
        '  PUBLIC VARIABLE ${3:gc_default_limit} CONSTANT INTEGER := 100;',
        '',
        '  PUBLIC FUNCTION "${4:FN_NORMALIZE}" (IN iv_text NVARCHAR(256)) RETURNS rv_out NVARCHAR(256) AS',
        '  BEGIN',
        '    rv_out = UPPER(TRIM(:iv_text));',
        '  END;',
        'END',
      ],
    },
    snippet: {
      title: 'SAP HANA HDI SQLScript Library',
      prefix: 'hana-lib',
      description: 'Headerless HDI SQLScript LIBRARY with a public constant and a public function',
      name: 'LIB_UTILS',
      scope: [...SQL_SCOPE, 'hdblibrary'],
    },
  },
  {
    id: 'hdi-trigger',
    label: 'Trigger',
    category: 'Routines',
    platforms: HDI,
    naming: 'object',
    file: {
      suffix: 'hdbtrigger',
      body: (n) => [
        `TRIGGER "${n.full}" \${3|AFTER INSERT,AFTER UPDATE|} ON "${n.other(4, 'MY_TABLE')}" REFERENCING NEW TABLE \${5:lt_new} FOR EACH STATEMENT`,
        'BEGIN',
        `  INSERT INTO "${n.other(6, 'MY_TABLE_LOG')}" ("ID", "CHANGED_AT")`,
        '  SELECT',
        '    "ID",',
        '    CURRENT_UTCTIMESTAMP',
        '  FROM :${5:lt_new};',
        'END',
      ],
    },
    snippet: {
      title: 'HDI Trigger Definition',
      prefix: 'hdi-trigger',
      description: 'Headerless HDI statement TRIGGER that logs the changed rows (.hdbtrigger)',
      name: 'TR_MY_TABLE_LOG',
    },
  },
  {
    id: 'hdi-role',
    label: 'Role',
    category: 'Security',
    platforms: HDI,
    naming: 'object',
    file: {
      suffix: 'hdbrole',
      json: true,
      body: (n) => [
        '{',
        '  "role": {',
        `    "name": "${n.full}",`,
        '    "object_privileges": [',
        '      {',
        `        "name": "${n.other(3, 'MY_VIEW')}",`,
        '        "type": "${4|VIEW,TABLE,PROCEDURE|}",',
        '        "privileges": ["${5|SELECT,EXECUTE|}"]',
        '      }',
        '    ]',
        '  }',
        '}',
      ],
    },
    snippet: {
      title: 'HDI JSON Role (Least Privilege)',
      prefix: 'hdi-role',
      description: 'HDI JSON role granting object privileges (.hdbrole)',
      name: 'ReaderRole',
    },
  },
  {
    id: 'hdi-grants',
    label: 'Grants',
    category: 'Security',
    platforms: HDI,
    naming: 'file',
    file: {
      suffix: 'hdbgrants',
      json: true,
      body: () => [
        '{',
        '  "${3:my-grantor-service}": {',
        '    "object_owner": {',
        '      "object_privileges": [',
        '        {',
        '          "schema": "${4:EXT_SCHEMA}",',
        '          "name": "${5:EXT_TABLE}",',
        '          "privileges_with_grant_option": ["SELECT"]',
        '        }',
        '      ]',
        '    },',
        '    "application_user": {',
        '      "object_privileges": [',
        '        {',
        '          "schema": "${4:EXT_SCHEMA}",',
        '          "name": "${5:EXT_TABLE}",',
        '          "privileges": ["SELECT"]',
        '        }',
        '      ]',
        '    }',
        '  }',
        '}',
      ],
    },
    snippet: {
      title: 'HDI External Grants (.hdbgrants)',
      prefix: 'hdi-grants',
      description: 'HDI .hdbgrants separating #OO object_owner and least-privilege #RT application_user',
      name: '',
    },
  },
  {
    id: 'hdi-config',
    label: 'HDI Container Configuration',
    category: 'Configuration',
    platforms: HDI,
    naming: 'fixed',
    file: { suffix: 'hdiconfig', json: true, body: () => hdiConfigBody() },
    snippet: {
      title: 'HDI Container Config (.hdiconfig)',
      prefix: 'hdi-config',
      description: 'HDI .hdiconfig mapping the common file suffixes to their build plug-ins',
      name: '',
    },
  },

  // ---- [XSC] --------------------------------------------------------------------------------------------------------
  {
    id: 'xsc-table',
    label: 'Table',
    category: 'Tables, Views and Data',
    platforms: XSC,
    naming: 'object',
    file: {
      suffix: 'hdbtable',
      body: () => [
        'table.schemaName = "${3:MY_SCHEMA}";',
        'table.tableType = COLUMNSTORE;',
        'table.columns = [',
        '  { name = "${4:ID}"; sqlType = NVARCHAR; length = 36; nullable = false; },',
        '  { name = "${5:NAME}"; sqlType = NVARCHAR; length = 128; nullable = true; }',
        '];',
        'table.primaryKey.pkcolumns = ["${4:ID}"];',
      ],
    },
    snippet: {
      title: 'Classic XS Table Definition',
      prefix: 'xsc-table',
      description: 'XS Classic Key-Value .hdbtable definition',
      name: '',
    },
  },
  {
    id: 'xsc-view',
    label: 'View',
    category: 'Tables, Views and Data',
    platforms: XSC,
    naming: 'object',
    file: {
      suffix: 'hdbview',
      body: (n) => [
        'schema = "${3:MY_SCHEMA}";',
        'query = "',
        '  SELECT',
        '    \\"${4:ID}\\",',
        '    \\"${5:NAME}\\"',
        `  FROM \\"\${3:MY_SCHEMA}\\".\\"${n.other(6, 'MY_TABLE')}\\"`,
        '";',
        `depends_on = ["${n.other(6, 'MY_TABLE')}"];`,
      ],
    },
    snippet: {
      title: 'Classic XS View Definition',
      prefix: 'xsc-view',
      description: 'XS Classic Key-Value .hdbview definition',
      name: '',
    },
  },
  {
    id: 'xsc-cds',
    label: 'CDS Entity',
    category: 'Tables, Views and Data',
    platforms: XSC,
    naming: 'cds',
    file: { suffix: 'hdbdd', body: (n) => [`namespace ${n.cdsNamespace};`, '', "@Schema: '${3:MY_SCHEMA}'", ...cdsEntity(n)] },
  },
  {
    id: 'xsc-schema',
    label: 'Schema',
    category: 'Tables, Views and Data',
    platforms: XSC,
    naming: 'file',
    file: { suffix: 'hdbschema', body: (n) => [`schema_name = "${n.object}";`] },
    snippet: {
      title: 'Classic XS Schema Definition',
      prefix: 'xsc-schema',
      description: 'XS Classic .hdbschema definition; the schema has the name of the file',
      name: 'MY_SCHEMA',
    },
  },
  {
    id: 'xsc-table-import',
    label: 'Table Import',
    category: 'Tables, Views and Data',
    platforms: XSC,
    naming: 'file',
    file: {
      suffix: 'hdbti',
      body: (n) => [
        'import = [',
        '  {',
        `    hdbtable = "${n.other(3, 'MY_TABLE')}";`,
        `    file = "${n.repositoryFile(`${n.object}.csv`)}";`,
        '    header = true;',
        '    useHeaderNames = true;',
        '    delimField = ",";',
        '  }',
        '];',
      ],
    },
    snippet: {
      title: 'Classic XS Table Import',
      prefix: 'xsc-import',
      description: 'XS Classic import of a CSV file into a table (.hdbti)',
      name: 'my_data',
    },
  },
  {
    id: 'xsc-procedure',
    label: 'Procedure',
    category: 'Routines',
    platforms: XSC,
    naming: 'object',
    file: {
      suffix: 'hdbprocedure',
      body: (n) => procedureBody(`"\${3:MY_SCHEMA}"."${n.full}"`, n, '"${3:MY_SCHEMA}".', 'END;'),
    },
    snippet: {
      title: 'Classic XS SQLScript Procedure',
      prefix: 'xsc-proc',
      description: 'XS Classic SQLScript PROCEDURE with its schema, SQL SECURITY INVOKER and SQLEXCEPTION handler',
      name: 'PR_DO_WORK',
    },
  },
  {
    id: 'xsc-role',
    label: 'Role',
    category: 'Security',
    platforms: XSC,
    naming: 'object',
    file: {
      suffix: 'hdbrole',
      body: (n) => [`role ${n.full} {`, `  sql object ${n.repositoryFile('${3:MY_TABLE}.${4|hdbtable,hdbview|}')}: SELECT;`, '}'],
    },
    snippet: {
      title: 'Classic XS Role',
      prefix: 'xsc-role',
      description: 'XS Classic role granting SELECT on a design-time object (.hdbrole)',
      name: 'ReaderRole',
    },
  },
  {
    id: 'xsc-xsjs',
    label: 'Server-Side JavaScript Service',
    category: 'XS Services',
    platforms: XSC,
    naming: 'file',
    file: {
      suffix: 'xsjs',
      body: (n) => [
        'var conn = $.hdb.getConnection();',
        'try {',
        `  var rows = conn.executeQuery("SELECT \\"ID\\", \\"NAME\\" FROM \\"\${3:MY_SCHEMA}\\".\\"${n.other(4, 'MY_TABLE')}\\"");`,
        '  $.response.status = $.net.http.OK;',
        '  $.response.contentType = "application/json";',
        '  $.response.setBody(JSON.stringify(rows));',
        '} finally {',
        '  conn.close();',
        '}',
      ],
    },
    snippet: {
      title: 'XSJS Service',
      prefix: 'xsjs-service',
      description: 'XSJS service that returns the rows of a query as JSON (.xsjs)',
      name: '',
    },
  },
  {
    id: 'xsc-xsjslib',
    label: 'Server-Side JavaScript Library',
    category: 'XS Services',
    platforms: XSC,
    naming: 'file',
    file: {
      suffix: 'xsjslib',
      body: () => [
        '/** ${3:Returns the text in upper case, without spaces at its ends.} */',
        'function ${4:normalize}(${5:text}) {',
        '  return String(${5:text}).trim().toUpperCase();',
        '}',
      ],
    },
  },
  {
    id: 'xsc-xsodata',
    label: 'OData Service',
    category: 'XS Services',
    platforms: XSC,
    naming: 'file',
    file: { suffix: 'xsodata', body: (n) => ['service {', `  "${n.other(3, 'MY_TABLE')}" as "\${4:Items}";`, '}'] },
    snippet: {
      title: 'XS OData Service',
      prefix: 'xsodata-service',
      description: 'XS OData service exposing a table, view, or calculation view (.xsodata)',
      name: '',
    },
  },
  {
    id: 'xsc-xsaccess',
    label: 'Application Access',
    category: 'Configuration',
    platforms: XSC,
    naming: 'fixed',
    file: {
      suffix: 'xsaccess',
      json: true,
      body: () => [
        '{',
        '  "exposed": ${3|true,false|},',
        '  "authentication": { "method": "Form" },',
        '  "prevent_xsrf": true,',
        '  "force_ssl": true,',
        '  "headers": {',
        '    "enabled": true,',
        '    "customHeaders": [',
        '      {',
        '        "name": "X-Frame-Options",',
        '        "value": "SAMEORIGIN"',
        '      }',
        '    ]',
        '  }',
        '}',
      ],
    },
    snippet: {
      title: 'XS Access Security Config (.xsaccess)',
      prefix: 'xsc-xsaccess',
      description: 'Security-hardened .xsaccess configuration (authentication, XSRF protection, SSL)',
      name: '',
    },
  },
  {
    id: 'xsc-xsapp',
    label: 'Application Descriptor',
    category: 'Configuration',
    platforms: XSC,
    naming: 'fixed',
    file: { suffix: 'xsapp', json: true, body: () => ['{}'] },
  },
];

/** The suffixes that the skeletons of every HDI platform create, each with its build plug-in. */
function hdiConfigBody(): string[] {
  const suffixes = new Set<string>();
  for (const t of ARTIFACT_TEMPLATES) {
    if (t.platforms !== HDI) continue;
    for (const f of [t.companion, t.file]) if (f) suffixes.add(f.suffix);
  }
  const rows = [...suffixes].flatMap((suffix) => {
    const known = HDI_SUFFIX_PLUGINS.get(suffix);
    return known ? [`    "${suffix}": { "plugin_name": "${known.plugin}" }`] : [];
  });
  return ['{', '  "plugin_version": "${3:2.0.40.0}",', '  "file_suffixes": {', ...rows.join(',\n').split('\n'), '  }', '}'];
}
