/**
 * Files that show what the repository of SAP HANA 2.0 SPS 08 activates where the guides print no format `[XSC]`.
 * How they run: `docs/specs/connectivity/live-access.md` §6.2.
 */
import type { Answer } from './sql-probes';

/** `$` stands for the package of the files, and `@SCHEMA` for the schema of the user. */
export interface RepositoryProbe {
  readonly name: string;
  /** Where the specs state the answer. */
  readonly spec: string;
  /** Files that are activated, each alone and in order. */
  readonly files: readonly (readonly [name: string, content: string])[];
  /** Files whose activation fails, each alone, with a code of its errors. */
  readonly rejected: readonly (readonly [name: string, content: string, code: number])[];
  /** Statements of the user after the activation of `files`. */
  readonly statements: readonly (readonly [sql: string, answer: Answer])[];
}

interface Procedure {
  readonly attributes?: string;
  readonly schema?: string;
  readonly body?: string;
  /** Elements after the body. */
  readonly rest?: string;
}
const xmlProcedure = (id: string, { attributes = '', schema = '<schema id="@SCHEMA"/>', body = '<definition>BEGIN END;</definition>', rest = '' }: Procedure): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<UDE:Procedure xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:DataTypes="http://www.sap.com/ndb/SQLCoreModelDataTypes.ecore" xmlns:UDE="http://www.sap.com/ndb/SQLCoreModelUDE.ecore" id="${id}"${attributes}>
${schema}${body}${rest}
</UDE:Procedure>
`;
/** A file of a procedure with its own name as `id`. */
const procedure = (id: string, parts: Procedure): [string, string] => [`${id}.procedure`, xmlProcedure(id, parts)];
const body = (sql: string): string => `<definition><![CDATA[${sql}]]></definition>`;
const parameter = (id: string, direction: string, family: string, type: string, length = false): string =>
  `<parameters id="${id}"${direction && ` paramType="${direction}"`}><type xsi:type="DataTypes:${family}" id="${type}"${length ? ' length="10"' : ''}/></parameters>`;
const FAMILIES: Readonly<Record<string, readonly string[]>> = {
  IntegerSQLDataType: ['TINYINT', 'SMALLINT', 'INTEGER', 'BIGINT'],
  CharacterStringSQLDataType: ['CHAR', 'VARCHAR', 'NCHAR', 'NVARCHAR', 'ALPHANUM'],
  BinaryStringSQLDataType: ['BINARY', 'VARBINARY'],
  BLOBSQLDataType: ['BLOB'],
  CLOBSQLDataType: ['CLOB'],
  NCLOBSQLDataType: ['NCLOB'],
  TimeDateSQLDataType: ['DATE', 'TIME', 'TIMESTAMP'],
};
const typed = (family: string, type: string, length = false): Procedure => ({ rest: parameter('p', '', family, type, length) });

const viewCache = (keys: Readonly<Record<string, unknown>>): string => JSON.stringify(keys);
const cacheOf = (view: string, more: Readonly<Record<string, unknown>> = {}): string => viewCache({ view_schema: '@SCHEMA', view: `$::${view}`, is_template: false, ...more });
const view = (name: string): [string, string] => [`${name}.hdbview`, 'schema="@SCHEMA";\nquery="SELECT 1 AS SHELF, 5 AS PIECES FROM DUMMY";\n'];

const miningConfig = (content: string, root = 'textmining-configuration', space = 'http://www.sap.com/textmining/config/1.0'): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="${space}">${content}</${root}>\n`;
const property = (name: string, value: string): string => `<property name="${name}">${value}</property>`;
const MINING_PROPERTIES = [
  'tfWeighting', 'idfWeighting', 'minDocFrequency', 'maxDocFrequency', 'minTermFrequency', 'maxTermFrequency', 'maxTokensPhrase', 'maxThreads', 'checkDuplicates',
  'similarityFunction', 'cacheSize', 'hashMapSize', 'lockTimeout', 'language', 'mimeType', 'top', 'forceInitialize', 'threshold', 'kNN', 'documentRestriction',
  'termTypeRestriction', 'termColumn',
];

const parameterOf = (id: string, attributes: string, multiLine = false): string =>
  `<variable id="${id}" parameter="true"><descriptions defaultDescription="${id}"/><variableProperties datatype="NVARCHAR" length="10" ${attributes}><valueDomain type="empty"/><selection multiLine="${multiLine}" type="SingleValue"/></variableProperties></variable>`;
/** Two input parameters, of which the view uses one, and a variable that filters an attribute. */
const PARAMETERS = `<variable id="VAR_KIND"><descriptions defaultDescription="VAR_KIND"/><variableProperties datatype="NVARCHAR" length="10" mandatory="false"><valueDomain type="empty"/><selection multiLine="false" type="SingleValue"/></variableProperties></variable>${parameterOf('IP_KIND', 'mandatory="true" defaultValue="oak"')}${parameterOf('IP_MANY', 'mandatory="false"', true)}`;
const calculationView = (id: string): [string, string] => [
  `${id}.calculationview`,
  `<?xml version="1.0" encoding="UTF-8"?>
<Calculation:scenario xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" schemaVersion="2.3" id="${id}" applyPrivilegeType="NONE" checkAnalyticPrivileges="false" dataCategory="CUBE" visibility="reportingEnabled" calculationScenarioType="TREE_BASED">
<descriptions defaultDescription="${id}"/>
<localVariables>${PARAMETERS}</localVariables>
<dataSources><DataSource id="CRATES" type="DATA_BASE_TABLE"><viewAttributes allViewAttributes="true"/><columnObject schemaName="@SCHEMA" columnObjectName="$::CRATES"/></DataSource></dataSources>
<calculationViews><calculationView xsi:type="Calculation:AggregationView" id="P">
<viewAttributes><viewAttribute id="ID"/><viewAttribute id="KIND"/><viewAttribute id="KILOS" aggregationType="sum"/></viewAttributes>
<calculatedViewAttributes><calculatedViewAttribute id="ASKED" datatype="NVARCHAR" length="10" expressionLanguage="SQL"><formula>'$$IP_KIND$$'</formula></calculatedViewAttribute></calculatedViewAttributes>
<input node="#CRATES"><mapping xsi:type="Calculation:AttributeMapping" target="ID" source="ID"/><mapping xsi:type="Calculation:AttributeMapping" target="KIND" source="KIND"/><mapping xsi:type="Calculation:AttributeMapping" target="KILOS" source="KILOS"/></input>
</calculationView></calculationViews>
<logicalModel id="P"><attributes>${['ID', 'KIND', 'ASKED'].map((name, i) => `<attribute id="${name}" order="${i + 1}"><descriptions/><keyMapping columnObjectName="P" columnName="${name}"/>${name === 'KIND' ? '<localVariable>#VAR_KIND</localVariable>' : ''}</attribute>`).join('')}</attributes><calculatedAttributes/><baseMeasures><measure id="KILOS" order="4" aggregationType="sum" measureType="simple"><descriptions/><measureMapping columnObjectName="P" columnName="KILOS"/></measure></baseMeasures><calculatedMeasures/><restrictedMeasures/></logicalModel>
</Calculation:scenario>
`,
];
const analyticView = (id: string): [string, string] => [
  `${id}.analyticview`,
  `<?xml version="1.0" encoding="UTF-8"?>
<Cube:cube xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:Cube="http://www.sap.com/ndb/BiModelCube.ecore" schemaVersion="1.5" id="${id}" applyPrivilegeType="NONE" checkAnalyticPrivileges="false" visibility="reportingEnabled">
<descriptions defaultDescription="${id}"/>
<localVariables/>
<privateMeasureGroup id="MeasureGroup">
<attributes><attribute id="KIND" order="1"><descriptions/><keyMapping schemaName="@SCHEMA" columnObjectName="$::CRATES" columnName="KIND"/></attribute></attributes>
<calculatedAttributes/>
<privateDataFoundation><tableProxies><tableProxy centralTable="true"><table schemaName="@SCHEMA" columnObjectName="$::CRATES"/></tableProxy></tableProxies><joins/></privateDataFoundation>
<baseMeasures><measure id="KILOS" order="2" aggregationType="sum" measureType="simple"><descriptions/><measureMapping schemaName="@SCHEMA" columnObjectName="$::CRATES" columnName="KILOS"/></measure></baseMeasures>
<calculatedMeasures/><restrictedMeasures/><sharedDimensions/>
</privateMeasureGroup>
</Cube:cube>
`,
];
/** A view in the schema of the user, who has no privilege for `_SYS_BIC` and reads through it with those of the repository. */
const reading = (name: string, query: string): [string, string] => [`${name}.hdbview`, `schema="@SCHEMA";\nquery="${query.replace(/"/g, '\\"')}";\n`];

export const REPOSITORY_PROBES: readonly RepositoryProbe[] = [
  {
    name: 'the metadata and the rows of calculation and analytic views',
    spec: 'data-preview.md §2, §3',
    files: [
      ['CRATES.hdbtable', 'table.schemaName = "@SCHEMA";\ntable.tableType = COLUMNSTORE;\ntable.columns = [{name = "ID"; sqlType = INTEGER;}, {name = "KIND"; sqlType = NVARCHAR; length = 10;}, {name = "KILOS"; sqlType = INTEGER;}];\n'],
      calculationView('CV_CRATES'),
      analyticView('AN_CRATES'),
      reading('PARAMETERS', `SELECT SCHEMA_NAME, QUALIFIED_NAME, VARIABLE_NAME, VARIABLE_TYPE, COLUMN_SQL_TYPE, MULTILINE, MANDATORY, DEFAULT_VALUE FROM "_SYS_BI"."BIMC_ALL_VARIABLES"`),
      reading('ASSIGNMENTS', 'SELECT QUALIFIED_NAME, VARIABLE_NAME, PLACEHOLDER_NAME FROM "_SYS_BI"."BIMC_VARIABLE_ASSIGNMENT"'),
      reading('ROWS_OF_CV', `SELECT * FROM "_SYS_BIC"."$/CV_CRATES" (PLACEHOLDER."$$IP_KIND$$" => 'elm')`),
      reading('ROWS_OF_AN', `SELECT "KIND", SUM("KILOS") AS "KILOS" FROM "_SYS_BIC"."$/AN_CRATES" GROUP BY "KIND"`),
    ],
    rejected: [[...reading('ALL_OF_AN', `SELECT * FROM "_SYS_BIC"."$/AN_CRATES"`), 8100603]],
    statements: [
      ["SELECT VIEW_NAME AS V, VIEW_TYPE AS T FROM SYS.VIEWS WHERE VIEW_NAME LIKE '$/%' ORDER BY VIEW_NAME", []],
      ["SELECT VARIABLE_NAME AS V, SCHEMA_NAME AS S, VARIABLE_TYPE AS K, COLUMN_SQL_TYPE AS T, MULTILINE AS MANY, MANDATORY AS M, DEFAULT_VALUE AS D FROM \"$::PARAMETERS\" WHERE QUALIFIED_NAME = '$::CV_CRATES' ORDER BY VARIABLE_NAME", [
        { V: 'IP_KIND', S: '_SYS_BIC', K: null, T: 'NVARCHAR(10)', MANY: 0, M: 1, D: 'oak' },
        { V: 'IP_MANY', S: '_SYS_BIC', K: null, T: 'NVARCHAR(10)', MANY: 1, M: 0, D: '' },
        { V: 'VAR_KIND', S: '_SYS_BIC', K: null, T: 'NVARCHAR(10)', MANY: 0, M: 0, D: '' },
      ]],
      ["SELECT VARIABLE_NAME AS V, PLACEHOLDER_NAME AS P FROM \"$::ASSIGNMENTS\" WHERE QUALIFIED_NAME = '$::CV_CRATES' ORDER BY VARIABLE_NAME", [{ V: 'IP_KIND', P: '$$IP_KIND$$' }, { V: 'VAR_KIND', P: null }]],
      ['SELECT * FROM "_SYS_BIC"."$/CV_CRATES"', 258],
      [`INSERT INTO "$::CRATES" VALUES (1, 'oak', 5)`, 'ok'],
      ['SELECT * FROM "$::ROWS_OF_CV"', [{ ID: 1, KIND: 'oak', ASKED: 'elm', KILOS: 5 }]],
      ['SELECT * FROM "$::ROWS_OF_AN"', [{ KIND: 'oak', KILOS: 5 }]],
    ],
  },
  {
    name: 'the format of a .procedure',
    spec: 'xsc-xml-procedure.md §2 – §4',
    files: [
      procedure('CDATA', {
        attributes: ' schemaVersion="1" runWithInvokerPrivileges="true" accessMode="ReadOnly" colour="green"',
        body: body('n INTEGER;\nBEGIN\n  n := 2; -- a comment\n  SELECT COUNT(*) + :n INTO total FROM DUMMY WHERE 1 < :least;\nEND'),
        rest: parameter('least', '', 'IntegerSQLDataType', 'INTEGER') + parameter('total', 'OUT', 'IntegerSQLDataType', 'INTEGER'),
      }),
      procedure('ENTITIES', { attributes: ' runWithInvokerPrivileges="false" accessMode="ReadWrite"', schema: `${parameter('n', 'INOUT', 'IntegerSQLDataType', 'INTEGER')}<schema id="@SCHEMA"/>`, body: '<definition>BEGIN IF :n &lt; 5 THEN n := 5; END IF; END;</definition>' }),
      procedure('ROWS_OUT', {
        body: body('BEGIN lt = SELECT 1 AS N FROM DUMMY; END;'),
        rest: '<parameters id="lt" paramType="OUT"><type xsi:type="DataTypes:TableDataType" id="LT_ROWS"><columns id="N"><datatypeSQL xsi:type="DataTypes:IntegerSQLDataType" id="INTEGER"/></columns><schema id="@SCHEMA"/></type></parameters>',
      }),
      procedure('TYPES', { rest: Object.entries(FAMILIES).flatMap(([family, types]) => types.map((type) => parameter(`p_${type.toLowerCase()}`, '', family, type, family.endsWith('StringSQLDataType')))).join('') }),
    ],
    rejected: [
      ['NAMED.procedure', xmlProcedure('OTHER', {}), 8100102],
      procedureError('NO_BODY', { body: '<definition/>' }, 8100106),
      procedureError('NO_BLOCK', { body: body('SELECT 1 FROM DUMMY;') }, 71000257),
      procedureError('DECLARED', { body: body('DECLARE n INTEGER; BEGIN END;') }, 71000257),
      procedureError('WRITES', { attributes: ' accessMode="ReadOnly"', body: body('BEGIN CREATE TABLE T (N INTEGER); END;') }, 71000007),
      procedureError('ELEMENT', { rest: '<colour/>' }, 8100101),
      ['TEXT.procedure', 'BEGIN END;', 8100101],
      procedureError('DECIMALS', typed('DecimalSQLDataType', 'DECIMAL'), 8100112),
      procedureError('SECONDS', typed('TimeDateSQLDataType', 'SECONDDATE'), 8100112),
      procedureError('SHORT_TEXT', typed('CharacterStringSQLDataType', 'SHORTTEXT', true), 8100112),
      procedureError('NO_LENGTH', typed('CharacterStringSQLDataType', 'NVARCHAR'), 8100112),
    ],
    statements: [
      [
        "SELECT PROCEDURE_NAME AS P, SQL_SECURITY AS S, READ_ONLY AS R FROM SYS.PROCEDURES WHERE SCHEMA_NAME = CURRENT_SCHEMA AND PROCEDURE_NAME IN ('$/CDATA', '$/ENTITIES', '$/ROWS_OUT') ORDER BY PROCEDURE_NAME",
        [
          { P: '$/CDATA', S: 'INVOKER', R: 'TRUE' },
          { P: '$/ENTITIES', S: 'DEFINER', R: 'FALSE' },
          { P: '$/ROWS_OUT', S: 'INVOKER', R: 'TRUE' },
        ],
      ],
      [
        "SELECT PROCEDURE_NAME AS P, PARAMETER_NAME AS N, PARAMETER_TYPE AS D, DATA_TYPE_NAME AS T, TABLE_TYPE_NAME AS TT FROM SYS.PROCEDURE_PARAMETERS WHERE SCHEMA_NAME = CURRENT_SCHEMA AND PROCEDURE_NAME IN ('$/CDATA', '$/ENTITIES', '$/ROWS_OUT') ORDER BY PROCEDURE_NAME, POSITION",
        [
          { P: '$/CDATA', N: 'LEAST', D: 'IN', T: 'INTEGER', TT: '' },
          { P: '$/CDATA', N: 'TOTAL', D: 'OUT', T: 'INTEGER', TT: '' },
          { P: '$/ENTITIES', N: 'N', D: 'INOUT', T: 'INTEGER', TT: '' },
          { P: '$/ROWS_OUT', N: 'LT', D: 'OUT', T: 'TABLE_TYPE', TT: '$/ROWS_OUT/tabletype/LT_ROWS' },
        ],
      ],
      [
        "SELECT SYNONYM_NAME AS S, OBJECT_NAME AS O FROM SYS.SYNONYMS WHERE SCHEMA_NAME = 'PUBLIC' AND SYNONYM_NAME LIKE '$::ROWS_OUT%' ORDER BY SYNONYM_NAME",
        [
          { S: '$::ROWS_OUT', O: '$/ROWS_OUT' },
          { S: '$::ROWS_OUT.LT_ROWS', O: '$/ROWS_OUT/tabletype/LT_ROWS' },
        ],
      ],
    ],
  },
  {
    name: 'the format of a .hdbviewcache',
    spec: 'xsc-legacy-artifacts.md, View Caches',
    files: [
      ...['ALL_ROWS', 'SOME_ROWS', 'TEMPLATE', 'NO_KEY', 'LOOSE'].map(view),
      ['c1.hdbviewcache', viewCache({ view: '$::ALL_ROWS', is_template: false, projection_list: [], filter: '', colour: 'green' })],
      ['c2.hdbviewcache', `${cacheOf('SOME_ROWS', { projection_list: ['SHELF', 'PIECES'], filter: '"PIECES" > 0', retention_period: 30 })}\nmore text`],
      ['c3.hdbviewcache', cacheOf('TEMPLATE', { is_template: true })],
      ['c4.hdbviewcache', viewCache({ view_schema: '@SCHEMA', view: '$::NO_KEY' })],
      ['c5.hdbviewcache', '{}'],
      ['c6.hdbviewcache', cacheOf('LOOSE', { view_schema: 'NO_SUCH_SCHEMA', projection_list: 'SHELF' })],
      ['c7.hdbviewcache', viewCache({ view_schema: '@SCHEMA', view_name: '$::NO_KEY', is_template: false })],
    ],
    rejected: [
      ['r1.hdbviewcache', '{ // a comment\n}', 8103801],
      ['r2.hdbviewcache', '{ "is_template": true, }', 8103801],
      ['r3.hdbviewcache', '{ "is_template": true "filter": "" }', 8103801],
      ['r4.hdbviewcache', "{ 'is_template': true }", 8103801],
      ['r5.hdbviewcache', '[]', 8103801],
      ['r6.hdbviewcache', '', 8103801],
      ['r7.hdbviewcache', cacheOf('TEMPLATE', { retention_period: '30' }), 8103801],
      ['r8.hdbviewcache', cacheOf('NO_SUCH_VIEW'), 8103806],
      ['r9.hdbviewcache', viewCache({ view: 'NO_SUCH_VIEW', is_template: false }), 8103805],
      ['r10.hdbviewcache', cacheOf('TEMPLATE', { filter: 'PIECES >' }), 71000257],
      ['r11.hdbviewcache', cacheOf('TEMPLATE', { projection_list: ['COLOUR'] }), 71000260],
    ],
    statements: [
      [
        "SELECT VIEW_NAME AS V, HAS_CACHE AS C FROM SYS.VIEWS WHERE SCHEMA_NAME = CURRENT_SCHEMA AND VIEW_NAME LIKE '$::%' ORDER BY VIEW_NAME",
        [
          { V: '$::ALL_ROWS', C: 'STATIC' },
          { V: '$::LOOSE', C: 'STATIC' },
          { V: '$::NO_KEY', C: 'NONE' },
          { V: '$::SOME_ROWS', C: 'STATIC' },
          { V: '$::TEMPLATE', C: 'NONE' },
        ],
      ],
      [
        "SELECT OBJECT_NAME AS V, CACHE_NAME AS N, CACHE_TYPE AS T, CACHE_RETENTION AS M FROM SYS.RESULT_CACHE WHERE SCHEMA_NAME = CURRENT_SCHEMA AND OBJECT_NAME IN ('$::ALL_ROWS', '$::SOME_ROWS') ORDER BY OBJECT_NAME",
        [
          { V: '$::ALL_ROWS', N: '_SYS_CACHE#$::ALL_ROWS', T: 'STATIC, FULL', M: 60 },
          { V: '$::SOME_ROWS', N: '_SYS_CACHE#$::SOME_ROWS', T: 'STATIC, PARTIAL (SELECTED COLUMNS, FILTERED)', M: 30 },
        ],
      ],
    ],
  },
  {
    name: 'the format of a .textminingconfig',
    spec: 'cgul-text-analysis.md §5.4',
    files: [
      ['m1.textminingconfig', miningConfig('')],
      ['m2.textminingconfig', miningConfig(`<properties>${MINING_PROPERTIES.map((name) => property(name, 'x')).join('')}</properties><stopwords><generic><stopword>shelf</stopword></generic><en><stopword>the</stopword></en></stopwords>`)],
    ],
    rejected: [
      ['m3.textminingconfig', 'top = 5', 8100492],
      ['m4.textminingconfig', miningConfig('', 'mining'), 8100494],
      ['m5.textminingconfig', miningConfig('', undefined, 'urn:other'), 8100494],
      ['m6.textminingconfig', miningConfig(`<properties>${property('colour', 'green')}</properties>`), 8100494],
      ['m7.textminingconfig', miningConfig('<stopwords/><properties/>'), 8100494],
    ],
    statements: [],
  },
  {
    name: 'suffixes whose content the repository does not check',
    spec: 'artifact-registry.md §2',
    files: ['decrule', 'hdbdecisiontable', 'hdbflowgraphtemplate', 'dqconfig', 'dataflow', 'pvsscenario', 'halmscenario', 'aflpmml', 'nosuchsuffix'].map((suffix) => [`n_${suffix}.${suffix}`, 'no { format']),
    rejected: [
      ['model.epmmodel', 'no { format', 38503],
      ['source.epmquerysource', 'no { format', 38503],
    ],
    statements: [],
  },
];

function procedureError(id: string, parts: Procedure, code: number): [string, string, number] {
  return [...procedure(id, parts), code];
}
