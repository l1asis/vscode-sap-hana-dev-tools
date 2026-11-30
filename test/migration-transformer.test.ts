import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import {
  convertArtifactDirection,
  convertClassicHdbroleToHdiJson,
  convertClassicHdbroleToHdiJsonWithNotes,
  convertHdbddToHdbcds,
  convertHdbsequenceHdiToKv,
  convertHdbsequenceKvToHdi,
  convertHdbstructureKvToTableType,
  convertHdbtableHdiToKv,
  convertHdbtableKvToHdi,
  convertHdbviewHdiToKv,
  convertHdbviewKvToHdi,
} from '../src/analyzer/migrator';
import { sysBicNameToHdi } from '../src/analyzer/sys-bic';
import { applyTextEdits, type AnalyzerOptions } from '../src/analyzer/types';

test('HANA-MIG-001: .hdbtable bidirectional Classic KV <-> HDI DDL conversion', () => {
  const classicTable = `table.schemaName = "APP_SCHEMA";
table.tableType = COLUMNSTORE;
table.description = "Sales orders";
table.columns = [
  {name = "ORDER_ID"; sqlType = BIGINT; nullable = false;},
  {name = "CUST_NAME"; sqlType = NVARCHAR; length = 120; nullable = true; defaultValue = "N/A"; comment = "Customer";},
  {name = "AMOUNT"; sqlType = DECIMAL; precision = 15; scale = 2; nullable = false;}
];
table.primaryKey.pkcolumns = ["ORDER_ID"];`;

  const hdiDdl = convertHdbtableKvToHdi(classicTable, 'app.data::ORDERS');
  assert.match(hdiDdl, /COLUMN TABLE "app\.data::ORDERS"/);
  assert.match(hdiDdl, /"ORDER_ID" BIGINT NOT NULL/);
  assert.match(hdiDdl, /"CUST_NAME" NVARCHAR\(120\) DEFAULT 'N\/A' COMMENT 'Customer'/);
  assert.match(hdiDdl, /"AMOUNT" DECIMAL\(15, 2\) NOT NULL/);
  assert.match(hdiDdl, /PRIMARY KEY \("ORDER_ID"\)/);
  assert.match(hdiDdl, /COMMENT 'Sales orders'/);

  // Reverse convert HDI DDL back to Classic KV
  const backToClassic = convertHdbtableHdiToKv(hdiDdl, 'APP_SCHEMA');
  assert.match(backToClassic, /table\.schemaName = "APP_SCHEMA";/);
  assert.match(backToClassic, /table\.tableType = COLUMNSTORE;/);
  assert.match(backToClassic, /name = "ORDER_ID"; sqlType = BIGINT; nullable = false;/);
  assert.match(backToClassic, /name = "AMOUNT"; sqlType = DECIMAL; nullable = false; precision = 15; scale = 2;/);
  assert.match(backToClassic, /table\.primaryKey\.pkcolumns = \["ORDER_ID"\];/);

  // Diagnostic + QuickFix offered when opening classic KV .hdbtable
  const diags = analyzeDocument({
    text: classicTable,
    languageId: 'hdbtable',
    filePath: '/repo/db/src/data/ORDERS.hdbtable',
  });
  const mig001 = diags.find((d) => d.ruleId === 'HANA-MIG-001');
  assert.ok(mig001);
  assert.match(applyTextEdits(classicTable, mig001.fixes[0].edits), /COLUMN TABLE "data::ORDERS"/);

  // Suppressed when the target platform set is xsc alone
  const xscMode = analyzeDocument({
    text: classicTable,
    languageId: 'hdbtable',
    options: { targetPlatforms: ['xsc'] },
  });
  assert.deepEqual(xscMode, []);
});

test('HANA-MIG-002 / 003: .hdbview and .hdbsequence bidirectional conversions', () => {
  const classicView = `schema = "APP_SCHEMA";
query = "SELECT A.\\"ID\\", A.\\"NAME\\" FROM \\"APP_SCHEMA\\".\\"ORDERS\\" A JOIN \\"_SYS_BIC\\".\\"pkg/CV_DIM\\" B ON A.ID = B.ID";`;
  const hdiView = convertHdbviewKvToHdi(classicView, 'app.views::V_ORDERS');
  assert.match(hdiView, /^VIEW "app\.views::V_ORDERS"\nAS SELECT A\."ID", A\."NAME" FROM "ORDERS" A JOIN "pkg::CV_DIM" B/);

  const backView = convertHdbviewHdiToKv(hdiView, 'APP_SCHEMA');
  assert.match(backView, /schema = "APP_SCHEMA";/);
  assert.match(backView, /query = "/);

  const classicSeq = `schema = "APP_SCHEMA";
increment_by = 1;
start_with = 1000;
nomaxvalue = true;
cycles = false;
reset_by = "SELECT IFNULL(MAX(\\"ORDER_ID\\"), 0) + 1 FROM \\"ORDERS\\"";`;
  const hdiSeq = convertHdbsequenceKvToHdi(classicSeq, 'app.data::SEQ_ID');
  assert.match(hdiSeq, /SEQUENCE "app\.data::SEQ_ID"/);
  assert.match(hdiSeq, /INCREMENT BY 1/);
  assert.match(hdiSeq, /START WITH 1000/);
  assert.match(hdiSeq, /^  NO MAXVALUE$/m);
  assert.match(hdiSeq, /NO CYCLE/);
  assert.match(hdiSeq, /RESET BY SELECT IFNULL\(MAX\("ORDER_ID"\), 0\) \+ 1 FROM "ORDERS"/);

  const backSeq = convertHdbsequenceHdiToKv(hdiSeq, 'APP_SCHEMA');
  assert.match(backSeq, /increment_by = 1;/);
  assert.match(backSeq, /start_with = 1000;/);
  assert.match(backSeq, /nomaxvalue = true;/);
  assert.match(backSeq, /cycles = false;/);
});

test('HANA-MIG-004 / 005 / 006: Classic .hdbrole, .hdbdd, and .hdbstructure conversions', () => {
  const classicRole = `role app.sec::AdminRole {
  extends role app.sec::BaseRole;
  system privilege: MONITOR ADMIN;
  catalog schema "LEGACY": SELECT;
  sql object app.data:ORDERS.hdbtable: SELECT, INSERT WITH GRANT OPTION;
}`;
  const hdiRoleJson = convertClassicHdbroleToHdiJson(classicRole);
  const parsed = JSON.parse(hdiRoleJson);
  assert.equal(parsed.role.name, 'app.sec::AdminRole#');
  assert.deepEqual(parsed.role.schema_roles, [{ names: ['app.sec::BaseRole'] }]);
  assert.deepEqual(parsed.role.system_privileges, ['MONITOR ADMIN']);
  assert.equal(parsed.role.object_privileges[0].type, 'TABLE');
  assert.deepEqual(parsed.role.object_privileges[0].privileges_with_grant_option, ['SELECT', 'INSERT']);

  const classicCds = `namespace app.data;
@Schema : 'APP_SCHEMA'
context Sales {
  @Catalog.tableType : #COLUMN
  entity Orders {
    key ID : Integer;
  };
};`;
  const hdbcds = convertHdbddToHdbcds(classicCds);
  assert.equal(/@Schema/.test(hdbcds), false);
  assert.match(hdbcds, /technical configuration \{\s*column store;\s*\};/);

  const classicStruct = `table.schemaName = "S";
table.columns = [
  {name = "KEY_ID"; sqlType = INTEGER; nullable = false;}
];`;
  const tableType = convertHdbstructureKvToTableType(classicStruct, 'app::TT_KEY');
  assert.match(tableType, /TYPE "app::TT_KEY" AS TABLE/);
  assert.match(tableType, /"KEY_ID" INTEGER NOT NULL/);
  assert.ok(convertArtifactDirection(classicStruct, 'hdbstructure', 'toHdi', 'app/src/TT_KEY.hdbstructure'));
});

test('HANA-MIG-010 / 011 / 012 / 020: DEFAULT SCHEMA, _SYS_BIC, .xsodata, .hdbschema, and XSJS $.repo', () => {
  const procWithDefSchema = `CREATE PROCEDURE "MY_PROC" ()
  LANGUAGE SQLSCRIPT
  SQL SECURITY INVOKER
  DEFAULT SCHEMA "APP_SCHEMA"
AS
BEGIN
  SELECT "ID" FROM "_SYS_BIC"."pkg.sub/CV_SALES";
END;`;
  const procDiags = analyzeDocument({ text: procWithDefSchema, languageId: 'hdbprocedure' });
  const mig010 = procDiags.find((d) => d.ruleId === 'HANA-MIG-010');
  const mig011 = procDiags.find((d) => d.ruleId === 'HANA-MIG-011');
  assert.ok(mig010);
  assert.ok(mig011);

  assert.equal(/DEFAULT SCHEMA/.test(applyTextEdits(procWithDefSchema, mig010.fixes[0].edits)), false);
  assert.match(applyTextEdits(procWithDefSchema, mig011.fixes[0].edits), /FROM "pkg\.sub::CV_SALES";/);

  const xsodata = `service {
  "app.views/CV_ORDERS.calculationview" as "Orders" keys ("ID");
}`;
  const odataDiags = analyzeDocument({ text: xsodata, languageId: 'xsodata' });
  assert.equal(odataDiags.length, 1);
  assert.equal(odataDiags[0].ruleId, 'HANA-MIG-011');
  assert.match(applyTextEdits(xsodata, odataDiags[0].fixes[0].edits), /"app\.views::CV_ORDERS"/);

  const schemaDiags = analyzeDocument({ text: 'schema_name = "MYSCHEMA";', languageId: 'hdbschema' });
  assert.equal(schemaDiags[0]?.ruleId, 'HANA-MIG-012');

  const xsjsLegacy = `$.repo.createActiveSession();
if ($.session.hasSystemPrivilege("USER ADMIN")) {}`;
  const xsjsDiags = analyzeDocument({ text: xsjsLegacy, languageId: 'xsjs' });
  assert.equal(xsjsDiags.filter((d) => d.ruleId === 'HANA-MIG-020').length, 2);
});

test('HANA-MIG-010 / 011 / 020: off when the target platform set is xsc alone', () => {
  const migIds = (text: string, languageId: string, options?: Partial<AnalyzerOptions>): string[] =>
    analyzeDocument({ text, languageId, options })
      .filter((d) => d.category === 'migration')
      .map((d) => d.ruleId)
      .sort();

  const routine = `PROCEDURE "shop.db::REFRESH_STOCK" ( IN iv_store INT )
  LANGUAGE SQLSCRIPT
  SQL SECURITY INVOKER
  DEFAULT SCHEMA "SHOP"
  READS SQL DATA AS
BEGIN
  SELECT "QTY" FROM "_SYS_BIC"."shop.views/CV_STOCK" WHERE "STORE" = :iv_store;
END;`;
  const fn = `FUNCTION "shop.db::STOCK_OF" ( iv_item INT ) RETURNS rv INT
  LANGUAGE SQLSCRIPT
  DEFAULT SCHEMA "SHOP" AS
BEGIN
  rv := 0;
END;`;
  const service = `var conn = $.db.getConnection();
var st = conn.prepareStatement('SELECT "QTY" FROM "_SYS_BIC"."shop.views/CV_STOCK"');
var active = $.repo.createActiveSession();`;

  // Positive: auto and hdi keep reporting
  assert.deepEqual(migIds(routine, 'hdbprocedure'), ['HANA-MIG-010', 'HANA-MIG-011']);
  assert.deepEqual(migIds(routine, 'hdbprocedure', { targetPlatforms: ['hdi'] }), ['HANA-MIG-010', 'HANA-MIG-011']);
  assert.deepEqual(migIds(fn, 'hdbfunction'), ['HANA-MIG-010']);
  assert.deepEqual(migIds(service, 'xsjs'), ['HANA-MIG-011', 'HANA-MIG-020']);

  // Negative: xsc reports none of them, in SQL or XSJS
  for (const [text, languageId] of [
    [routine, 'hdbprocedure'],
    [routine, 'hdbtablefunction'],
    [fn, 'hdbfunction'],
    [fn, 'hdbscalarfunction'],
    [service, 'xsjs'],
    [service, 'xsjslib'],
  ] as const) {
    assert.deepEqual(migIds(text, languageId, { targetPlatforms: ['xsc'] }), [], `${languageId} under xsc`);
  }
});

test('HANA-MIG-005: inline @Schema, single-line entity @Catalog.tableType / @Catalog.index, and comment safety', () => {
  const rootDir = fs.existsSync(path.join(__dirname, '..', 'samples'))
    ? path.join(__dirname, '..')
    : path.join(__dirname, '..', '..');
  const demoClassic = fs.readFileSync(
    path.join(rootDir, 'samples', 'format-demos', 'classic-model.hdbdd'),
    'utf8'
  );

  const diags = analyzeDocument({ text: demoClassic, languageId: 'hdbdd' });
  const mig005 = diags.filter((d) => d.ruleId === 'HANA-MIG-005');
  assert.equal(mig005.length, 2, 'should flag both @Schema and @Catalog.tableType in classic-model.hdbdd');
  assert.ok(mig005[0].fixes[0], 'should provide QuickFix on inline @Schema');

  const applied = applyTextEdits(demoClassic, mig005[0].fixes[0].edits);
  assert.equal(/@Schema/.test(applied), false, 'inline @Schema should be removed');
  assert.equal(/@Catalog\.tableType/.test(applied), false, '@Catalog.tableType should be removed');
  assert.match(applied, /^namespace demo\.classic;using demo\.common::Types as T;/);
  assert.match(applied, /entity Order\{[\s\S]*technical configuration \{ column store; \};/);
  assert.equal(analyzeDocument({ text: applied, languageId: 'hdbcds' }).filter((d) => d.ruleId === 'HANA-MIG-005').length, 0);

  // @Schema inline before code, plus @Catalog.index + @Catalog.tableType:#ROW + @WithStructuredPrivilegeCheck
  const inlineBefore = `namespace demo.app; @Schema:'DEMO' context C { @Catalog.tableType:#ROW @Catalog.index:[{name:'IDX_A',unique:true,elementNames:['a']}] entity E { key a : Integer; }; @WithStructuredPrivilegeCheck view V as select from E { a }; };`;
  const convertedInline = convertHdbddToHdbcds(inlineBefore);
  assert.equal(/@Schema|@Catalog|@WithStructuredPrivilegeCheck/.test(convertedInline), false);
  assert.match(convertedInline, /^namespace demo\.app; context C \{/);
  assert.match(convertedInline, /entity E \{ key a : Integer; \} technical configuration \{ row store; unique index IDX_A on \(a\) asc; \};/);

  // Negative case: commented / quoted annotations must NOT trigger HANA-MIG-005 or get mutated
  const commentedOnly = `namespace demo.hdi;
// @Schema : 'IGNORED'
/* @Catalog.tableType : #COLUMN */
context C {
  entity E { key note : String(40) default '@Schema'; };
};`;
  assert.equal(analyzeDocument({ text: commentedOnly, languageId: 'hdbdd' }).length, 0);
  assert.equal(convertHdbddToHdbcds(commentedOnly), commentedOnly);
});

// ---------------------------------------------------------------------------
// Sample-driven regression harness. Applies every migration QuickFix
// (HANA-MIG-001 … 006) to every classic sample and checks the output.
// ---------------------------------------------------------------------------

const STRUCTURAL_MIGRATION_RULES = new Set([
  'HANA-MIG-001',
  'HANA-MIG-002',
  'HANA-MIG-003',
  'HANA-MIG-004',
  'HANA-MIG-005',
  'HANA-MIG-006',
]);

/** Language of the converted artifact (some migrations change the extension). */
const MIGRATED_LANGUAGE: Record<string, string> = {
  hdbstructure: 'hdbtabletype',
  hdbdd: 'hdbcds',
};

/** Samples that must be offered a structural migration QuickFix (guards against a vacuous loop). */
const EXPECTED_MIGRATABLE_SAMPLES = [
  'format-demos/classic-model.hdbdd',
  'format-demos/classic-role.hdbrole',
  'format-demos/classic-sequence.hdbsequence',
  'format-demos/classic-table.hdbtable',
  'format-demos/classic-view.hdbview',
  'format-demos/hdi-model.hdbcds',
  'xs-classic/MYSEQ.hdbsequence',
  'xs-classic/MYTABLE.hdbtable',
  'xs-classic/MYVIEW.hdbview',
  'xs-classic/MyRole.hdbrole',
  'xs-classic/REGION_SALES.hdbview',
  'xs-classic/TableStructure.hdbstructure',
  'xs-classic/model.hdbdd',
];

function repoRoot(): string {
  return fs.existsSync(path.join(__dirname, '..', 'samples')) ? path.join(__dirname, '..') : path.join(__dirname, '..', '..');
}

interface MigrationCase {
  readonly rel: string;
  readonly languageId: string;
  readonly text: string;
  readonly ruleId: string;
  readonly message: string;
  readonly output: string;
}

function collectMigrationCases(): MigrationCase[] {
  const cases: MigrationCase[] = [];
  for (const dir of ['xs-classic', 'format-demos']) {
    const abs = path.join(repoRoot(), 'samples', dir);
    for (const name of fs.readdirSync(abs).sort()) {
      const ext = path.extname(name).slice(1);
      if (!ext) continue;
      const rel = `${dir}/${name}`;
      const text = fs.readFileSync(path.join(abs, name), 'utf8');
      const diags = analyzeDocument({ text, languageId: ext, filePath: `/repo/db/src/${rel}` });
      const mig = diags.find((d) => STRUCTURAL_MIGRATION_RULES.has(d.ruleId) && d.fixes.length > 0);
      if (!mig) continue;
      cases.push({
        rel,
        languageId: ext,
        text,
        ruleId: mig.ruleId,
        message: mig.message,
        output: applyTextEdits(text, mig.fixes[0].edits),
      });
    }
  }
  return cases;
}

/** Comment bodies in a sample (line and block comments), outside string literals. */
function extractComments(text: string): string[] {
  const out: string[] = [];
  const re = /"(?:[^"\]|\.)*"|'(?:[^']|'')*'|(--|\/\/)([^\n]*)|\/\*([\s\S]*?)\*\//g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const body = (m[2] ?? m[3])?.trim();
    if (body) out.push(body);
  }
  return out;
}

test('every classic sample is offered a structural migration QuickFix', () => {
  const covered = collectMigrationCases().map((c) => c.rel);
  for (const rel of EXPECTED_MIGRATABLE_SAMPLES) {
    assert.ok(covered.includes(rel), `${rel} should be offered a migration QuickFix`);
  }
});

for (const c of collectMigrationCases()) {
  test(`${c.ruleId} ${c.rel}: QuickFix output is valid, idempotent and keeps comments`, () => {
    assert.ok(c.output.trim().length > 0, 'output must be non-empty');

    const targetLang = MIGRATED_LANGUAGE[c.languageId] ?? c.languageId;
    const after = analyzeDocument({ text: c.output, languageId: targetLang, filePath: `/repo/db/src/${c.rel}` });

    const syntaxErrors = after.filter((d) => d.category === 'syntax' && d.severity === 'error');
    assert.deepEqual(
      syntaxErrors.map((d) => `${d.ruleId}: ${d.message}`),
      [],
      `output must have no syntax errors:\n${c.output}`
    );

    const remaining = after.filter((d) => STRUCTURAL_MIGRATION_RULES.has(d.ruleId));
    assert.deepEqual(
      remaining.map((d) => d.ruleId),
      [],
      `applying the fix again must not find more to migrate:\n${c.output}`
    );

    for (const comment of extractComments(c.text)) {
      assert.ok(
        c.output.includes(comment) || c.message.includes(comment),
        `comment "${comment}" must be preserved or reported as dropped:\n${c.output}`
      );
    }
  });
}

test('forward -> reverse -> forward round trip is stable for every bidirectional sample', () => {
  const pairs: Record<string, (s: string) => string> = {
    hdbtable: (s) => convertHdbtableHdiToKv(s),
    hdbview: (s) => convertHdbviewHdiToKv(s),
    hdbsequence: (s) => convertHdbsequenceHdiToKv(s),
  };
  for (const c of collectMigrationCases()) {
    const reverse = pairs[c.languageId];
    if (!reverse) continue;
    const back = reverse(c.output);
    const again = analyzeDocument({ text: back, languageId: c.languageId, filePath: `/repo/db/src/${c.rel}` }).find(
      (d) => d.ruleId === c.ruleId
    );
    assert.ok(again, `${c.rel}: reverse output should be classic again`);
    assert.equal(applyTextEdits(back, again.fixes[0].edits), c.output, `${c.rel}: round trip must be stable`);
  }
});

test('HANA-MIG-003: NO MAXVALUE / NO MINVALUE two-word form and RESET BY schema stripping', () => {
  const classic = `schema = "MYSCHEMA";
start_with = 10;
nomaxvalue = true;
nominvalue = true;
reset_by = "SELECT MAX(\\"ID\\") + 1 FROM \\"MYSCHEMA\\".\\"pkg::T\\" JOIN \\"OTHER\\".\\"X\\" ON 1 = 1";`;
  const hdi = convertHdbsequenceKvToHdi(classic, 'pkg::SEQ');
  assert.match(hdi, /^  NO MAXVALUE$/m);
  assert.match(hdi, /^  NO MINVALUE$/m);
  // Negative: the invalid single-word form must never be produced.
  assert.equal(/NOMAXVALUE|NOMINVALUE/.test(hdi), false);
  // The schema prefix matching `schema=` is stripped; other schemas are kept.
  assert.match(hdi, /RESET BY SELECT MAX\("ID"\) \+ 1 FROM "pkg::T" JOIN "OTHER"\."X" ON 1 = 1$/m);
  assert.equal(/"MYSCHEMA"/.test(hdi), false);

  const back = convertHdbsequenceHdiToKv(hdi, 'MYSCHEMA');
  assert.match(back, /^nomaxvalue = true;$/m);
  assert.match(back, /^nominvalue = true;$/m);
  assert.equal(/^(?:max|min)value = /m.test(back), false, 'NO MAXVALUE must not be read as MAXVALUE <n>');

  // Legacy single-word input (written by <= 0.10.1) still converts back.
  const legacy = convertHdbsequenceHdiToKv('SEQUENCE "S"\n  NOMAXVALUE\n  NOMINVALUE\n');
  assert.match(legacy, /^nomaxvalue = true;$/m);
  assert.match(legacy, /^nominvalue = true;$/m);
});

test('HANA-MIG-005: technical configuration goes after the entity brace, merged, never duplicated', () => {
  const countTc = (s: string): number => (s.match(/technical configuration/g) ?? []).length;
  const idempotent = (out: string): void => assert.equal(convertHdbddToHdbcds(out), out, 'fix on its own output must be a no-op');

  // Multi-line entity without a technical configuration: new block after `}` with element indentation.
  const plain = `context C {
    @Catalog.tableType: #COLUMN
    entity E {
        key id : Integer;
    };
};`;
  const plainOut = convertHdbddToHdbcds(plain);
  assert.equal(
    plainOut,
    `context C {
    entity E {
        key id : Integer;
    } technical configuration {
        column store;
    };
};`
  );
  idempotent(plainOut);

  // Existing post-brace block with a store clause: annotation removed, nothing added (the issue's repro).
  const withTc = `@Catalog.tableType: #COLUMN
entity Item {
    key id : Integer;
    price : Decimal(15, 2);
} technical configuration {
    column store;
    partition by hash(id) partitions 4;
};`;
  const withTcOut = convertHdbddToHdbcds(withTc);
  assert.equal(withTcOut, withTc.replace('@Catalog.tableType: #COLUMN\n', ''));
  assert.equal(countTc(withTcOut), 1);
  idempotent(withTcOut);

  // Existing block without a store clause: store + index merged into it.
  const merge = `@Catalog.tableType: #ROW
@Catalog.index: [ { name: 'IDX_AB', unique: false, order: #DESC, elementNames: ['a', 'b'] } ]
entity M {
  key a : Integer;
  b : Integer;
} technical configuration {
  partition by hash(a) partitions 2;
};`;
  const mergeOut = convertHdbddToHdbcds(merge);
  assert.equal(
    mergeOut,
    `entity M {
  key a : Integer;
  b : Integer;
} technical configuration {
  partition by hash(a) partitions 2;
  row store;
  index IDX_AB on (a, b) desc;
};`
  );
  idempotent(mergeOut);

  // Index already declared in the block: not duplicated.
  const dupIdx = `@Catalog.index: [ { name: 'IDX_A', elementNames: ['a'] } ]
entity D { key a : Integer; } technical configuration { index IDX_A on (a) asc; };`;
  const dupOut = convertHdbddToHdbcds(dupIdx);
  assert.equal(dupOut, `entity D { key a : Integer; } technical configuration { index IDX_A on (a) asc; };`);

  // Single-line entity without `;` after the brace gets one.
  const noSemi = `@Catalog.tableType: #ROW
entity S { key a : Integer; }`;
  assert.equal(convertHdbddToHdbcds(noSemi), `entity S { key a : Integer; } technical configuration { row store; };`);

  // CRLF files keep CRLF line endings.
  const crlfOut = convertHdbddToHdbcds(plain.replace(/\n/g, '\r\n'));
  assert.equal(crlfOut, plainOut.replace(/\n/g, '\r\n'));

  // Negative: the block is never placed inside the element list.
  for (const out of [plainOut, withTcOut, mergeOut]) {
    assert.equal(/;\s*technical configuration/.test(out), false, `technical configuration inside entity braces:\n${out}`);
  }
});

test('HANA-MIG-004: role header, extends lists, sql object lists and dropped-content notes', () => {
  const root = repoRoot();
  const demo = fs.readFileSync(path.join(root, 'samples', 'format-demos', 'classic-role.hdbrole'), 'utf8');
  const demoRole = JSON.parse(convertClassicHdbroleToHdiJson(demo)).role;
  assert.equal(demoRole.name, 'demo.roles::SalesViewer#');
  assert.deepEqual(demoRole.schema_roles, [{ names: ['demo.roles::BaseViewer'] }]);
  assert.deepEqual(demoRole.global_roles, ['PUBLIC_VIEWER']);
  assert.deepEqual(demoRole.object_privileges, [
    { name: 'ORDERS', type: 'TABLE', privileges_with_grant_option: ['SELECT'] },
    { name: 'demo.app::V_ORDERS', type: 'VIEW', privileges: ['SELECT', 'EXECUTE'] },
    { name: 'demo.app::P_INIT', type: 'PROCEDURE', privileges: ['SELECT', 'EXECUTE'] },
  ]);

  const job = fs.readFileSync(path.join(root, 'samples', 'xs-classic', 'MyRole.hdbrole'), 'utf8');
  const jobRole = JSON.parse(convertClassicHdbroleToHdiJson(job)).role;
  assert.equal(jobRole.name, 'acme.com.roles::JobAdministrator#');
  assert.deepEqual(jobRole.schema_roles, [{ names: ['acme.com.roles::Base'] }]);
  assert.deepEqual(jobRole.system_privileges, ['DATA ADMIN']);

  // Dropped constructs are reported in the HANA-MIG-004 message.
  const mig = analyzeDocument({ text: job, languageId: 'hdbrole' }).find((d) => d.ruleId === 'HANA-MIG-004');
  assert.ok(mig);
  assert.match(mig.message, /application privilege: acme\.com\.app1::Execute — dropped: .*xs-security\.json/);
  assert.match(mig.message, /package acme\.com\.app1: REPO\.READ — dropped/);
  assert.match(mig.message, /\.hdbsynonym for the external object MYSCHEMA\.MYTABLE/);

  // Multiple extends clauses with comma lists, and a multi-object sql object list.
  const multi = `role p::R extends role p::A, p::B extends catalog role "G1", "G2" {
  sql object p:T1.hdbtable, p:V1.calculationview, p::S1.hdbsequence, p:F1.hdbtablefunction: SELECT;
  sql object p:X1.weird: SELECT;
}`;
  const multiOut = convertClassicHdbroleToHdiJsonWithNotes(multi);
  const multiRole = JSON.parse(multiOut.content).role;
  assert.equal(multiRole.name, 'p::R', 'no # without grant options');
  assert.deepEqual(multiRole.schema_roles, [{ names: ['p::A', 'p::B'] }]);
  assert.deepEqual(multiRole.global_roles, ['G1', 'G2']);
  assert.deepEqual(
    multiRole.object_privileges.map((o: { name: string; type: string }) => `${o.type} ${o.name}`),
    ['TABLE p::T1', 'VIEW p::V1', 'SEQUENCE p::S1', 'FUNCTION p::F1', 'TABLE p::X1.weird']
  );
  assert.deepEqual(multiOut.notes, ['sql object p:X1.weird — unknown object type, TABLE assumed']);

  // Negative: header keywords never leak into the role name; a role with no grant option and nothing dropped has no notes.
  assert.equal(/extends|catalog/i.test(demoRole.name), false);
  const clean = convertClassicHdbroleToHdiJsonWithNotes('role p::C { sql object p:T.hdbtable: SELECT; }');
  assert.deepEqual(clean.notes, []);
  assert.equal(JSON.parse(clean.content).role.name, 'p::C');
});

test('migration QuickFixes keep source comments or report them as dropped', () => {
  // KV -> SQL: comments become a SQL header in source order (`//` -> `--`); comments in strings stay put.
  const kvTable = `// owner: sales team
table.schemaName = "S"; /* legacy */
table.columns = [{name = "A"; sqlType = INTEGER; comment = "not // a comment";}];
-- trailing note`;
  const table = convertHdbtableKvToHdi(kvTable, 'T');
  assert.match(table, /^-- owner: sales team\n\/\* legacy \*\/\n-- trailing note\nCOLUMN TABLE "T"/);
  assert.match(table, /COMMENT 'not \/\/ a comment'/);
  // ... and back: SQL header comments return as KV comments.
  const kvBack = convertHdbtableHdiToKv(table, 'S');
  assert.match(kvBack, /^\/\/ owner: sales team\n\/\* legacy \*\/\n\/\/ trailing note\ntable\.schemaName/);

  assert.match(convertHdbviewKvToHdi('// v\nschema="S";\nquery="select 1 from dummy";', 'V'), /^-- v\nVIEW "V"/);
  assert.match(convertHdbsequenceKvToHdi('/* s */\nschema="S";\nstart_with=1;', 'Q'), /^\/\* s \*\/\nSEQUENCE "Q"/);
  assert.match(
    convertHdbstructureKvToTableType('// tt\ntable.columns=[{name="A";sqlType=INTEGER;}];', 'TT'),
    /^-- tt\nTYPE "TT" AS TABLE/
  );

  // Reverse view/sequence: comments in the copied query stay in it and are not duplicated as KV comments.
  const viewBack = convertHdbviewHdiToKv('-- head\nVIEW "V"\nAS select 1 -- inner\nfrom dummy');
  assert.match(viewBack, /^\/\/ head\nschema = /);
  assert.equal((viewBack.match(/inner/g) ?? []).length, 1);
  const seqBack = convertHdbsequenceHdiToKv('-- head\nSEQUENCE "Q"\n  RESET BY select 1 -- inner\n from dummy');
  assert.match(seqBack, /^\/\/ head\nschema = /);
  assert.equal((seqBack.match(/inner/g) ?? []).length, 1);

  // .hdbindex TODO lines round-trip into table.indexes instead of becoming comments.
  const withIdx = convertHdbtableKvToHdi(
    'table.columns=[{name="A";sqlType=INTEGER;}];\ntable.indexes=[{name="I1";unique=true;indexType=B_TREE;indexColumns=["A"];}];',
    'T'
  );
  const idxBack = convertHdbtableHdiToKv(withIdx);
  assert.equal(/TODO/.test(idxBack), false);
  assert.match(idxBack, /table\.indexes = \[\n {2}\{name = "I1"; unique = true; indexType = B_TREE; indexColumns = \["A"\];\}\n\];/);
  assert.equal(convertHdbtableKvToHdi(idxBack, 'T'), withIdx);

  // Role -> JSON cannot hold comments: each is listed in the HANA-MIG-004 message.
  const role = `-- head\nrole p::R {\n  /* block\n  comment */\n  sql object p:T.hdbtable: SELECT; // tail\n}`;
  const { content, notes } = convertClassicHdbroleToHdiJsonWithNotes(role);
  assert.equal(/head|block|tail/.test(content), false);
  assert.deepEqual(notes, [
    '-- head — comment dropped: JSON .hdbrole cannot hold comments',
    '/* block comment */ — comment dropped: JSON .hdbrole cannot hold comments',
    '// tail — comment dropped: JSON .hdbrole cannot hold comments',
  ]);
  const roleDiag = analyzeDocument({ text: role, languageId: 'hdbrole' }).find((d) => d.ruleId === 'HANA-MIG-004');
  assert.ok(roleDiag?.message.includes('-- head — comment dropped'));

  // .hdbdd -> .hdbcds edits in place, so comments survive annotation removal.
  const cds = `// model\ncontext C {\n  @Catalog.tableType: #COLUMN // store\n  entity E { key a : Integer; }; /* end */\n};`;
  const cdsOut = convertHdbddToHdbcds(cds);
  for (const c of ['// model', '// store', '/* end */']) assert.ok(cdsOut.includes(c), `${c} lost:\n${cdsOut}`);

  // Negative: an artifact without comments gets no header.
  assert.match(convertHdbviewKvToHdi('schema="S";\nquery="select 1 from dummy";', 'V'), /^VIEW "V"/);
});

test('HANA-MIG-010: the QuickFix removes the clause without leaving an empty line or broken indentation', () => {
  const fix = (text: string, languageId = 'hdbprocedure'): string => {
    const d = analyzeDocument({ text, languageId }).find((x) => x.ruleId === 'HANA-MIG-010');
    assert.ok(d, `HANA-MIG-010 expected:\n${text}`);
    assert.match(text.slice(d.start, d.end), /^DEFAULT SCHEMA \S+$/, 'the diagnostic covers the clause only');
    return applyTextEdits(text, d.fixes[0].edits);
  };
  const body = 'AS\nBEGIN\n  SELECT 1 FROM DUMMY;\nEND';

  // Alone on its line: the line goes, LF and CRLF alike.
  assert.equal(
    fix(`PROCEDURE "p::A" ()\n  LANGUAGE SQLSCRIPT\n  DEFAULT SCHEMA "SHOP"\n  READS SQL DATA ${body}`),
    `PROCEDURE "p::A" ()\n  LANGUAGE SQLSCRIPT\n  READS SQL DATA ${body}`
  );
  assert.equal(
    fix(`PROCEDURE "p::A" ()\r\n  LANGUAGE SQLSCRIPT\r\n  DEFAULT SCHEMA SHOP   \r\n${body}`),
    `PROCEDURE "p::A" ()\r\n  LANGUAGE SQLSCRIPT\r\n${body}`
  );
  // First on its line: the rest of the line keeps its indentation.
  assert.equal(
    fix(`PROCEDURE "p::A" ()\n  LANGUAGE SQLSCRIPT\n  DEFAULT SCHEMA "SHOP" READS SQL DATA ${body}`),
    `PROCEDURE "p::A" ()\n  LANGUAGE SQLSCRIPT\n  READS SQL DATA ${body}`
  );
  // Inside a line, and at the end of a line with trailing spaces.
  assert.equal(
    fix(`PROCEDURE "p::A" () LANGUAGE SQLSCRIPT DEFAULT SCHEMA "SHOP" ${body}`),
    `PROCEDURE "p::A" () LANGUAGE SQLSCRIPT ${body}`
  );
  assert.equal(
    fix(`FUNCTION "p::F" () RETURNS r INT\n  LANGUAGE SQLSCRIPT DEFAULT SCHEMA "SHOP"  \n  AS\nBEGIN\n  r = 1;\nEND`, 'hdbfunction'),
    `FUNCTION "p::F" () RETURNS r INT\n  LANGUAGE SQLSCRIPT\n  AS\nBEGIN\n  r = 1;\nEND`
  );
});

test('HANA-MIG-011: only the package separator of a _SYS_BIC name becomes ::', () => {
  assert.equal(sysBicNameToHdi('sales.models/CV_STORES'), 'sales.models::CV_STORES');
  assert.equal(sysBicNameToHdi('sales.models/CV_STORES/REGION/hier/REGION'), 'sales.models::CV_STORES/REGION/hier/REGION');
  assert.equal(sysBicNameToHdi('sales.models::CV_STORES'), 'sales.models::CV_STORES');

  const hier = '"_SYS_BIC"."sales.models/CV_STORES/REGION/hier/REGION"';
  const expected = '"sales.models::CV_STORES/REGION/hier/REGION"';
  const fixed = (text: string, languageId: string): string => {
    const d = analyzeDocument({ text, languageId }).find((x) => x.ruleId === 'HANA-MIG-011');
    assert.ok(d?.fixes[0], `HANA-MIG-011 QuickFix expected in ${languageId}`);
    return applyTextEdits(text, d.fixes[0].edits);
  };

  const proc = `PROCEDURE "sales.db::REGIONS" () LANGUAGE SQLSCRIPT READS SQL DATA AS\nBEGIN\n  SELECT * FROM ${hier};\nEND`;
  assert.ok(fixed(proc, 'hdbprocedure').includes(`FROM ${expected};`));
  assert.ok(fixed(`service {\n  ${hier} as "Regions" keys ("REGION");\n}`, 'xsodata').includes(`${expected} as "Regions"`));
  assert.ok(fixed(`var q = 'SELECT * FROM ${hier}';`, 'xsjs').includes(`'SELECT * FROM ${expected}'`));

  const classic = `schema = "S";\nquery = "SELECT * FROM ${hier.replace(/"/g, '\\"')}";`;
  assert.match(convertHdbviewKvToHdi(classic, 'sales.db::V'), /FROM "sales\.models::CV_STORES\/REGION\/hier\/REGION"$/m);
});

test('HANA-MIG-002 / 003: the schema strip removes schema qualifiers only', () => {
  // Quoted identifiers and literals that only contain the schema name stay, in views and sequences.
  const view = convertHdbviewKvToHdi(
    `schema = "SALES";\nquery = "SELECT \\"Sales.Region\\", 'Sales. Total' AS LABEL FROM \\"sales.data::ORDERS\\"";`,
    'sales.db::V'
  );
  assert.match(view, /^AS SELECT "Sales\.Region", 'Sales\. Total' AS LABEL FROM "sales\.data::ORDERS"$/m);
  const seq = convertHdbsequenceKvToHdi(
    `schema = "SALES";\nstart_with = 1;\nreset_by = "SELECT MAX(\\"ID\\") + 1 FROM \\"sales.data::ORDERS\\"";`,
    'sales.db::SEQ'
  );
  assert.match(seq, /RESET BY SELECT MAX\("ID"\) \+ 1 FROM "sales\.data::ORDERS"$/m);

  // Positive: quoted, unquoted and lower-case unquoted qualifiers are stripped.
  const qualifiers = convertHdbviewKvToHdi(
    `schema = "SALES";\nquery = "SELECT * FROM \\"SALES\\".\\"A\\", SALES . \\"B\\", sales.C";`,
    'V'
  );
  assert.match(qualifiers, /^AS SELECT \* FROM "A", "B", C$/m);

  // Negative: a mixed-case schema is not named by an unquoted word; a later part of a dotted name is no
  // qualifier; comments stay as written.
  const mixed = convertHdbviewKvToHdi(
    `schema = "Sales";\nquery = "SELECT sales.X, \\"Sales\\".\\"Y\\", T.\\"Sales\\".Z FROM T /* \\"Sales\\".old */";`,
    'V'
  );
  assert.match(mixed, /^AS SELECT sales\.X, "Y", T\."Sales"\.Z FROM T \/\* "Sales"\.old \*\/$/m);
});

test('HANA-MIG-011: every _SYS_BIC reference in an XSJS string, plain or with escaped quotes', () => {
  const mig011 = (text: string, languageId = 'xsjs') =>
    analyzeDocument({ text, languageId }).filter((d) => d.ruleId === 'HANA-MIG-011');
  const fixAll = (text: string, languageId = 'xsjs'): string =>
    mig011(text, languageId)
      .sort((a, b) => b.start - a.start)
      .reduce((out, d) => applyTextEdits(out, d.fixes[0].edits), text);

  // Two references in one string: two diagnostics, and fixing both leaves none.
  const joined = `var sql = 'SELECT * FROM "_SYS_BIC"."sales.models/CV_A" a JOIN "_SYS_BIC"."sales.models/CV_B" b ON a.ID = b.ID';`;
  assert.deepEqual(
    mig011(joined).map((d) => d.message.match(/'("_SYS_BIC"[^']*)'/)?.[1]),
    ['"_SYS_BIC"."sales.models/CV_A"', '"_SYS_BIC"."sales.models/CV_B"']
  );
  assert.equal(
    fixAll(joined),
    `var sql = 'SELECT * FROM "sales.models::CV_A" a JOIN "sales.models::CV_B" b ON a.ID = b.ID';`
  );

  // Escaped quotes in a double-quoted string: reported, and the fix keeps the escapes (also in .xsjslib).
  const escaped = String.raw`var sql = "SELECT * FROM \"_SYS_BIC\".\"sales.models/CV_ORDERS\" o, _SYS_BIC.\"sales.models/CV_B\" b";`;
  for (const languageId of ['xsjs', 'xsjslib']) {
    const diags = mig011(escaped, languageId);
    assert.equal(diags.length, 2, languageId);
    assert.match(diags[0].message, /'"_SYS_BIC"\."sales\.models\/CV_ORDERS"'/);
    const out = fixAll(escaped, languageId);
    assert.equal(out, String.raw`var sql = "SELECT * FROM \"sales.models::CV_ORDERS\" o, \"sales.models::CV_B\" b";`);
    assert.deepEqual(
      analyzeDocument({ text: out, languageId }).filter((d) => d.category === 'syntax' || d.ruleId === 'HANA-MIG-011'),
      []
    );
  }

  // One reference per string, template literals and concatenated parts stay one diagnostic each.
  assert.equal(mig011(`var t = \`SELECT * FROM "_SYS_BIC"."p/CV" WHERE A = \${a}\`;`).length, 1);
  assert.equal(mig011(`var q = 'SELECT * FROM "_SYS_BIC"."p/A" ' +\n  'JOIN "_SYS_BIC"."p/B" ON 1 = 1';`).length, 2);

  // Negative: _SYS_BIC in a comment or as part of another name is not a reference.
  assert.deepEqual(mig011(`// "_SYS_BIC"."p/CV"\nvar q = 'SELECT * FROM "MY_SYS_BIC"."p/CV", X_SYS_BIC."p/CV"';`), []);
});
