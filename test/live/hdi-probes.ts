/**
 * Design-time files that show what the build plug-ins of SAP HANA 2.0 SPS 08 do where the guides say nothing, or two
 * things `[XSA]` `[HDI]`. How they run: `docs/specs/connectivity/live-access.md` §6.1.
 */
import type { Answer } from './sql-probes';

/** `$` stands for the namespace of the files, and for that of the objects in a query. */
export interface HdiProbe {
  readonly name: string;
  /** Where the specs state the answer. */
  readonly spec: string;
  /** Files that deploy together. */
  readonly files: readonly (readonly [name: string, content: string])[];
  /** Files that fail to deploy next to them, each alone, with the code of the first error. */
  readonly rejected?: readonly (readonly [name: string, content: string, code: string])[];
  /** Statements of the application user, in order. */
  readonly statements: readonly (readonly [sql: string, answer: Answer])[];
}

const cds = (name: string, ...lines: string[]): [string, string] => [`${name}.hdbcds`, `namespace $;\ncontext ${name} {\n${lines.join('\n')}\n};\n`];
const columns = (entity: string, ...names: string[]): [string, Answer] => [
  `SELECT COLUMN_NAME AS C FROM SYS.TABLE_COLUMNS WHERE SCHEMA_NAME = CURRENT_SCHEMA AND TABLE_NAME = '$::${entity}' ORDER BY POSITION`,
  names.map((C) => ({ C })),
];

interface View {
  readonly source: string;
  readonly columns: readonly string[];
  readonly hidden?: readonly string[];
  /** The children of `<localVariables>`. */
  readonly variables?: string;
  /** Calculated columns with their SQL expressions. */
  readonly calculated?: Readonly<Record<string, string>>;
  /** A measure and the join to a dimension view, for a star join. */
  readonly star?: { readonly measure: string; readonly key: string; readonly dimension: string; readonly dimensionKey: string; readonly features?: string };
  /** The variable that filters a column, by the column. */
  readonly filters?: Readonly<Record<string, string>>;
  readonly schemaVersion?: string;
  readonly reference?: string;
}

/** A calculation view with one projection. */
function calculationView(id: string, view: View): [string, string] {
  const calculated = Object.entries(view.calculated ?? {});
  const { star } = view;
  const attribute = (name: string, stored = name): string =>
    `<attribute id="${stored}"${view.hidden?.includes(name) ? ' hidden="true"' : ''}><descriptions/><keyMapping columnObjectName="P" columnName="${name}"/>${view.filters?.[name] ? `<localVariable>#${view.filters[name]}</localVariable>` : ''}</attribute>`;
  const attributes = [...view.columns.filter((name) => name !== star?.measure).map((name) => attribute(name, name === star?.key ? `${name}$local` : name)), ...calculated.map(([name]) => attribute(name))];
  const joined = star
    ? `<baseMeasures><measure id="${star.measure}" aggregationType="sum" measureType="simple"><descriptions/><measureMapping columnObjectName="P" columnName="${star.measure}"/></measure></baseMeasures><calculatedMeasures/><restrictedMeasures/>
<sharedDimensions><logicalJoin associatedObjectUri="$::${star.dimension}"><attributes><attributeRef>${star.key}$local</attributeRef></attributes><associatedAttributeNames><attributeName>${star.dimensionKey}</attributeName></associatedAttributeNames><properties joinOperator="Equal" joinType="inner"/><associatedAttributeFeatures>${star.features ?? ''}</associatedAttributeFeatures></logicalJoin></sharedDimensions>`
    : '';
  return [
    `${id}.hdbcalculationview`,
    `<?xml version="1.0" encoding="UTF-8"?>
<Calculation:scenario xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" schemaVersion="${view.schemaVersion ?? '3.0'}" id="$::${id}" applyPrivilegeType="NONE" dataCategory="${star ? 'CUBE' : 'DIMENSION'}" outputViewType="${star ? 'Aggregation' : 'Projection'}">
<descriptions defaultDescription="${id}"/>
<localVariables>${view.variables ?? ''}</localVariables>
<dataSources><DataSource id="SOURCE"><resourceUri>$::${view.source}</resourceUri></DataSource></dataSources>
<calculationViews><calculationView xsi:type="Calculation:ProjectionView" id="P">
<viewAttributes>${view.columns.map((name) => `<viewAttribute id="${name}"/>`).join('')}</viewAttributes>
<calculatedViewAttributes>${calculated.map(([name, formula]) => `<calculatedViewAttribute id="${name}" datatype="NVARCHAR" length="30" expressionLanguage="SQL"><formula>${formula}</formula></calculatedViewAttribute>`).join('')}</calculatedViewAttributes>
<input node="${view.reference ?? 'SOURCE'}">${view.columns.map((name) => `<mapping xsi:type="Calculation:AttributeMapping" target="${name}" source="${name}"/>`).join('')}</input>
</calculationView></calculationViews>
<logicalModel id="P"><descriptions/><attributes>${attributes.join('')}</attributes><calculatedAttributes/>${joined}</logicalModel>
</Calculation:scenario>
`,
  ];
}

const parameter = (id: string, attributes: string): string =>
  `<variable id="${id}" parameter="true"><descriptions/><variableProperties datatype="NVARCHAR" length="20" ${attributes}><valueDomain type="empty"/><selection multiLine="false"/></variableProperties></variable>`;
const TREES: [string, string] = ['TREES.hdbtable', 'COLUMN TABLE "$::TREES" ("ID" INTEGER, "NAME" NVARCHAR(10), "NOTE" NVARCHAR(10))'];
const PICKS: [string, string] = ['PICKS.hdbtable', 'COLUMN TABLE "$::PICKS" ("TREE_ID" INTEGER, "KILOS" INTEGER)'];
const ALL = ['ID', 'NAME', 'NOTE'];
const STAR = { measure: 'KILOS', key: 'TREE_ID', dimensionKey: 'ID' };
const total = (view: string, column: string): string => `SELECT ${column}, SUM(KILOS) AS K FROM "$::${view}" GROUP BY ${column}`;
const named = (name: string, value: string): string => `PLACEHOLDER."$$${name}$$" => '${value}'`;
const older = (name: string, value: string): string => `'PLACEHOLDER' = ('$$${name}$$', '${value}')`;
const passed = (view: string, ...values: string[]): string => `SELECT ID, A, B FROM "$::${view}"${values.length ? ` (${values.join(', ')})` : ''}`;

export const HDI_PROBES: readonly HdiProbe[] = [
  {
    name: 'the metadata of input parameters',
    spec: 'data-preview.md §3',
    files: [
      TREES,
      calculationView('CV_ASKED', {
        source: 'TREES',
        columns: ALL,
        variables: [
          parameter('IP_MUST', 'mandatory="true" defaultValue="oak"'),
          parameter('IP_MAY', 'mandatory="false"'),
          parameter('IP_YEAR', 'mandatory="true" defaultExpressionLanguage="SQL"').replace('<valueDomain', '<defaultExpression>1999 + 1</defaultExpression><valueDomain'),
          parameter('IP_MANY', 'mandatory="false"').replace('multiLine="false"', 'multiLine="true"'),
          parameter('IP_TWO', 'mandatory="false"').replace('multiLine="false"', 'multiLine="true"').replace('<valueDomain', '<defaultRange lowValue="oak"/><defaultRange lowValue="elm"/><valueDomain'),
          parameter('VAR_NAME', 'mandatory="false"').replace(' parameter="true"', ''),
        ].join(''),
        filters: { NAME: 'VAR_NAME' },
        calculated: { A: "'$$IP_MUST$$'", B: "'$$IP_MAY$$'" },
      }),
    ],
    statements: [
      [`SELECT VARIABLE_NAME AS V, VARIABLE_TYPE AS K, COLUMN_SQL_TYPE AS T, MULTILINE AS MANY, MANDATORY AS M, DEFAULT_VALUE AS D FROM _SYS_BI.BIMC_ALL_VARIABLES_VIEW WHERE SCHEMA_NAME = CURRENT_SCHEMA AND QUALIFIED_NAME = '$::CV_ASKED' ORDER BY "ORDER", VARIABLE_NAME`, [
        { V: 'IP_MUST', K: 'IP', T: 'NVARCHAR(20)', MANY: 0, M: 1, D: 'oak' },
        { V: 'IP_MAY', K: 'IP', T: 'NVARCHAR(20)', MANY: 0, M: 0, D: '' },
        { V: 'IP_YEAR', K: 'IP', T: 'NVARCHAR(20)', MANY: 0, M: 1, D: '2000' },
        { V: 'IP_MANY', K: 'IP', T: 'NVARCHAR(20)', MANY: 1, M: 0, D: '' },
        // long enough for the text of the whole list
        { V: 'IP_TWO', K: 'IP', T: 'NVARCHAR(51)', MANY: 1, M: 0, D: "'oak','elm'" },
        { V: 'VAR_NAME', K: 'VAR', T: 'NVARCHAR(20)', MANY: 0, M: 0, D: '' },
      ]],
      [`SELECT VARIABLE_NAME AS V, PLACEHOLDER_NAME AS P FROM _SYS_BI.BIMC_VARIABLE_VIEW WHERE SCHEMA_NAME = CURRENT_SCHEMA AND QUALIFIED_NAME = '$::CV_ASKED' ORDER BY VARIABLE_NAME`, [
        { V: 'IP_MAY', P: '$$IP_MAY$$' },
        { V: 'IP_MUST', P: '$$IP_MUST$$' },
      ]],
      ["SELECT COUNT(*) AS N FROM SYS.VIEW_PARAMETERS WHERE SCHEMA_NAME = CURRENT_SCHEMA AND VIEW_NAME = '$::CV_ASKED'", [{ N: 0 }]],
    ],
  },
  {
    name: 'the columns of managed associations and of elements with an enumeration',
    spec: 'workspace-index.md §2.4, §3.7',
    files: [
      cds(
        'Farm',
        'type Street { name : String(20); nr : Integer; };',
        'entity Region { key code : String(2); };',
        'entity Depot { key id : Integer; street : Street; region : Association to Region; };',
        'entity Van { key id : Integer; a : Association to Depot { street.name }; b : Association to Depot { street.nr as n }; c : Association to Depot { street }; d : Association to Depot { region.code }; e : Association to Depot; };',
        'entity Tour { key id : Integer; van : type of Van.e; depot : type of Van.e.id; };'
      ),
      cds('Paint', "type Color : String(1) enum { red = 'R'; blue = 'B'; };"),
    ],
    rejected: [
      [...cds('Wall', "type Color : String(1) enum { red = 'R'; };", 'entity E { key id : Integer; c : Color; };'), '1310151'],
      [...cds('Twice', 'type S { name : String(9); };', 'entity T { key id : Integer; x : S; y : S; };', 'entity E { key id : Integer; a : Association to T { x.name, y.name }; };'), '1310025'],
    ],
    statements: [columns('Farm.Van', 'id', 'a.name', 'b.n', 'c.street.name', 'c.street.nr', 'd.code', 'e.id'), columns('Farm.Tour', 'id', 'van.id', 'depot')],
  },
  {
    name: 'hidden columns of calculation views and star joins',
    spec: 'workspace-index.md §2.11',
    files: [
      TREES,
      PICKS,
      calculationView('CV_TREES', { source: 'TREES', columns: ALL }),
      calculationView('CV_SECRET', { source: 'TREES', columns: ALL, hidden: ['NOTE'] }),
      calculationView('CV_MARKED', { source: 'PICKS', columns: ['TREE_ID', 'KILOS'], star: { ...STAR, dimension: 'CV_TREES', features: '<attributeReference attributeName="NOTE" hidden="true"/>' } }),
      calculationView('CV_OVER_SECRET', { source: 'PICKS', columns: ['TREE_ID', 'KILOS'], star: { ...STAR, dimension: 'CV_SECRET', features: '<attributeReference attributeName="NOTE" alias="REMARK"/>' } }),
    ],
    statements: [
      [`INSERT INTO "$::TREES" VALUES (1, 'oak', 'old')`, 'ok'],
      ['INSERT INTO "$::PICKS" VALUES (1, 5)', 'ok'],
      ['SELECT * FROM "$::CV_SECRET"', [{ ID: 1, NAME: 'oak' }]],
      [`SELECT NOTE FROM "$::CV_SECRET" WHERE NOTE = 'old'`, [{ NOTE: 'old' }]],
      ['SELECT * FROM "$::CV_MARKED"', [{ ID: 1, NAME: 'oak', KILOS: 5 }]],
      [total('CV_MARKED', 'NOTE'), [{ NOTE: 'old', K: 5 }]],
      [total('CV_OVER_SECRET', 'NAME'), [{ NAME: 'oak', K: 5 }]],
      [total('CV_OVER_SECRET', 'NOTE'), 260],
      [total('CV_OVER_SECRET', 'REMARK'), 260],
    ],
  },
  {
    name: 'values for the parameters and variables of calculation views',
    spec: 'calculationview-schema.md §7',
    files: [
      TREES,
      calculationView('CV_VALUES', {
        source: 'TREES',
        columns: ALL,
        calculated: { A: "'$$IP_A$$'", B: "'$$IP_B$$'" },
        variables: `${parameter('IP_A', 'mandatory="false"')}${parameter('IP_B', 'defaultValue="b"')}<variable id="VAR_NAME"><descriptions/><variableProperties><valueDomain type="AttributeValue"><attribute name="NAME"/></valueDomain><selection multiLine="false" type="SingleValue"/></variableProperties></variable>`,
      }),
      calculationView('CV_MANDATORY', { source: 'TREES', columns: ALL, calculated: { A: "'$$IP_A$$'", B: "'b'" }, variables: parameter('IP_A', 'mandatory="true"') }),
    ],
    statements: [
      [`INSERT INTO "$::TREES" VALUES (1, 'oak', 'old')`, 'ok'],
      [passed('CV_VALUES'), [{ ID: 1, A: '', B: 'b' }]],
      [passed('CV_MANDATORY'), 2048],
      // neither a variable, nor a wrong name, nor another letter case
      ...['VAR_NAME', 'NOPE', 'ip_a'].flatMap((name) => [named, older].map((form) => [passed('CV_VALUES', form(name, 'x')), [{ ID: 1, A: '', B: 'b' }]] as const)),
      [passed('CV_VALUES', named('IP_A', 'x'), named('IP_B', 'y')), [{ ID: 1, A: 'x', B: 'y' }]],
      [passed('CV_VALUES', older('IP_A', 'x'), older('IP_B', 'y')), [{ ID: 1, A: 'x', B: 'y' }]],
      [passed('CV_VALUES', named('IP_A', 'x'), older('IP_B', 'y')), 257],
      [passed('CV_VALUES', older('IP_A', 'x'), named('IP_B', 'y')), 257],
      [passed('CV_VALUES', named('IP_A', 'x'), named('IP_A', 'y')), 293],
      [passed('CV_VALUES', older('IP_A', 'x'), older('IP_A', 'y')), [{ ID: 1, A: 'x', B: 'b' }]],
    ],
  },
  {
    name: 'references of a calculation view by its schema version',
    spec: 'calculationview-schema.md §2',
    files: [
      TREES,
      calculationView('CV_HASH_2', { source: 'TREES', columns: ALL, schemaVersion: '2.3', reference: '#SOURCE' }),
      calculationView('CV_PLAIN_2', { source: 'TREES', columns: ALL, schemaVersion: '2.3' }),
      calculationView('CV_PLAIN_3', { source: 'TREES', columns: ALL }),
    ],
    rejected: [[...calculationView('CV_HASH_3', { source: 'TREES', columns: ALL, reference: '#SOURCE' }), '8201003']],
    statements: [],
  },
  {
    name: 'the cardinality of an association that an SQL file writes without one',
    spec: 'database-diagram.md §2.5',
    files: [
      TREES,
      ['FRUITS.hdbtable', 'COLUMN TABLE "$::FRUITS" ("TREE_ID" INTEGER) WITH ASSOCIATIONS (JOIN "$::TREES" AS "TREE" ON "TREE"."ID" = "TREE_ID")'],
      ['LEAVES.hdbdropcreatetable', 'COLUMN TABLE "$::LEAVES" ("TREE_ID" INTEGER) WITH ASSOCIATIONS (JOIN "$::TREES" AS "TREE" ON "TREE"."ID" = "TREE_ID")'],
      ['ROOTS.hdbmigrationtable', '== version = 1\nCOLUMN TABLE "$::ROOTS" ("TREE_ID" INTEGER) WITH ASSOCIATIONS (JOIN "$::TREES" AS "TREE" ON "TREE"."ID" = "TREE_ID")'],
      ['RIPE.hdbview', 'VIEW "$::RIPE" AS SELECT "TREE_ID" FROM "$::FRUITS" WITH ASSOCIATIONS (JOIN "$::TREES" AS "TREE" ON "TREE"."ID" = "TREE_ID")'],
    ],
    statements: [
      [
        `SELECT SUBSTR_AFTER(OBJECT_NAME, '::') AS O, JOIN_CARDINALITY AS C FROM SYS.ASSOCIATIONS WHERE SCHEMA_NAME = CURRENT_SCHEMA AND SUBSTR_BEFORE(OBJECT_NAME, '::') || '::' = '$::' ORDER BY O`,
        ['FRUITS', 'LEAVES', 'RIPE', 'ROOTS'].map((O) => ({ O, C: 'MANY TO ONE' })),
      ],
    ],
  },
];
