/**
 * The texts of the development tools: the samples, the test fixtures, the files of another folder and generated files.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');

// ---- generated files -------------------------------------------------------------------------------------------------

/** `n` units with the numbers from 0, so that every unit has names of its own. */
const units = (n, separator, unit) => Array.from({ length: n }, (_, i) => unit(i)).join(separator);

const procedure = (i) => `CREATE OR REPLACE PROCEDURE app.load_orders_${i} (IN iv_region NVARCHAR(10), IN iv_from DATE, OUT ov_count INTEGER, OUT et_rows TABLE (id INTEGER, amount DECIMAL(15,2)))
LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS
BEGIN
  DECLARE lv_total DECIMAL(15,2) = 0;
  DECLARE lv_name NVARCHAR(100);
  DECLARE CURSOR c_rows FOR SELECT id, amount FROM app.orders_${i} WHERE region = :iv_region;
  -- sum the open orders of the region
  lt_open = SELECT o.id, o.amount, c.name FROM app.orders_${i} AS o INNER JOIN app.customers_${i} AS c ON c.id = o.customer_id
            WHERE o.status = 'OPEN' AND o.created_at >= :iv_from AND c.region = :iv_region;
  FOR r AS c_rows DO
    IF r.amount > 100 THEN
      lv_total = :lv_total + r.amount;
    ELSEIF r.amount < 0 THEN
      lv_name = 'neg ' || TO_NVARCHAR(r.id);
    END IF;
  END FOR;
  et_rows = SELECT id, SUM(amount) AS amount FROM :lt_open GROUP BY id HAVING SUM(amount) > 10 ORDER BY id;
  SELECT COUNT(*) INTO ov_count FROM :et_rows;
  UPDATE app.orders_${i} SET total = :lv_total WHERE region = :iv_region;
END;
`;

const script = (i) => `CREATE COLUMN TABLE customers_${i} (id INTEGER NOT NULL PRIMARY KEY, name NVARCHAR(100));
CREATE COLUMN TABLE orders_${i} (id INTEGER NOT NULL, customer_id INTEGER, amount DECIMAL(15,2), note NVARCHAR(200) DEFAULT 'x', PRIMARY KEY (id), FOREIGN KEY (customer_id) REFERENCES customers_${i} (id));
ALTER TABLE orders_${i} ADD (region NVARCHAR(10));
INSERT INTO orders_${i} (id, customer_id, amount, note) VALUES (${i}, 2, 3.5, 'it''s one');
CREATE VIEW v_orders_${i} AS SELECT o.id, o.amount, o.region FROM orders_${i} o WHERE o.amount > 0;
SELECT v.id, SUM(v.amount) AS total FROM v_orders_${i} v GROUP BY v.id;
`;

const assignment = (i) => `  lt_step_${i + 1} = SELECT a.id, b.amount FROM orders AS a INNER JOIN :lt_step_${i} AS b ON a.id = b.id WHERE a.status = 'X${i}';
  IF :lv_count > ${i} THEN lv_count = :lv_count + 1; END IF;
`;

const calls = (i) => `  lt_due_${i} = SELECT id, ADD_DAYS(order_date, :lv_days) AS due FROM orders WHERE region = UPPER(:lv_region);
  lv_day_${i} = ADD_DAYS(:lv_day, :lv_days);
`;

const cdsEntities = (i) => `  entity Order_${i} {
    key id : Integer;
    customer : Association to Customer_${i};
    amount : Decimal(15,2);
    note : String(200) null;
  };
  entity Customer_${i} { key id : Integer; name : String(100); };
  define view V_${i} as select from Order_${i} as o { o.id, o.amount } where o.amount > 0;
`;

const dataSource = (i) => `    <DataSource id="DS_${i}" type="DATA_BASE_TABLE"><columnObject schemaName="APP" columnObjectName="T_${i}"/></DataSource>
`;

const projection = (i) => `    <calculationView xsi:type="Calculation:ProjectionView" id="P_${i}"><viewAttributes><viewAttribute id="ID"/><viewAttribute id="AMOUNT"/></viewAttributes><calculatedViewAttributes/><input node="#DS_${i}"><mapping xsi:type="Calculation:AttributeMapping" target="ID" source="ID"/><mapping xsi:type="Calculation:AttributeMapping" target="AMOUNT" source="AMOUNT"/></input></calculationView>
`;

const jsFunction = (i) => `function load_${i}(conn, region) {
  var sql = "SELECT id, amount FROM orders_${i} WHERE region = ?";
  var ps = conn.prepareStatement(sql);
  ps.setNString(1, region);
  var rs = ps.executeQuery();
  var out = [];
  while (rs.next()) { out.push({ id: rs.getInteger(1), amount: rs.getDecimal(2) }); }
  rs.close(); ps.close();
  for (var i = 0; i < out.length; i++) { conn.prepareStatement("UPDATE orders_${i} SET seen = ? WHERE id = ?").executeUpdate(); }
  if (out.length === 0) { $.response.status = $.net.http.NOT_FOUND; }
  return out;
}
`;

/**
 * The kinds of generated files: the language, the text of `n` units, the largest size in KB where it is limited, and the
 * text that the cursor stands in, where it matters.
 */
const KINDS = {
  procedures: { languageId: 'hanasql', text: (n) => units(n, '\n', procedure) },
  script: { languageId: 'hanasql', text: (n) => units(n, '\n', script) },
  inserts: {
    languageId: 'hanasql',
    text: (n) => units(n, '', (i) => `INSERT INTO "APP"."orders" (id, customer_id, amount, note) VALUES (${i}, 2, 3.5, 'line ${i}');\n`),
  },
  body: {
    languageId: 'hdbprocedure',
    text: (n) =>
      `PROCEDURE "app::big" (OUT ov INTEGER) LANGUAGE SQLSCRIPT AS\nBEGIN\n  DECLARE lv_count INTEGER = 0;\n  lt_step_0 = SELECT id, amount FROM orders;\n${units(n, '', assignment)}  ov = :lv_count;\nEND`,
  },
  calls: {
    languageId: 'hanasql',
    cursor: 'ADD_DAYS(',
    text: (n) =>
      `CREATE COLUMN TABLE orders (id INTEGER, region NVARCHAR(10), order_date DATE);\nCREATE PROCEDURE due_dates (IN lv_days INTEGER, IN lv_region NVARCHAR(10)) AS\nBEGIN\n  DECLARE lv_day DATE = CURRENT_DATE;\n${units(n, '', (i) => `  DECLARE lv_day_${i} DATE;\n`)}${units(n, '', calls)}END;\n`,
  },
  columns: {
    languageId: 'hanasql',
    text: (n) => `SELECT\n${units(n, ',\n', (i) => `  CASE WHEN t.col_${i} IS NULL THEN 0 ELSE t.col_${i} * 2 END AS out_${i}`)}\nFROM big_table AS t WHERE t.col_1 > 0;\n`,
  },
  values: { languageId: 'hanasql', text: (n) => `SELECT * FROM t WHERE k IN (${units(n, ', ', (i) => `'KEY_${i}'`)});\n` },
  // deeper expressions than these are not written by hand or by a generator
  nested: { languageId: 'hanasql', maxKb: 2, text: (n) => `SELECT ${'('.repeat(n)}1${' + 1)'.repeat(n)} AS x FROM DUMMY;\n` },
  comments: {
    languageId: 'hanasql',
    text: (n) => units(n, '', (i) => `-- line ${i} with some words 'and a quote\n/* block ${i}\n * more */ SELECT ${i} FROM DUMMY;\n`),
  },
  cds: { languageId: 'hdbcds', text: (n) => `namespace app;\n@Schema: 'APP'\ncontext model {\n${units(n, '', cdsEntities)}};\n` },
  calculationview: {
    languageId: 'hdbcalculationview',
    text: (n) => `<?xml version="1.0" encoding="UTF-8"?>
<Calculation:scenario xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" id="CV" applyPrivilegeType="NONE" dataCategory="DEFAULT" outputViewType="Projection">
  <localVariables/>
  <dataSources>
${units(n, '', dataSource)}  </dataSources>
  <calculationViews>
${units(n, '', projection)}  </calculationViews>
  <logicalModel id="P_0"><attributes><attribute id="ID" order="1"><keyMapping columnObjectName="P_0" columnName="ID"/></attribute></attributes></logicalModel>
</Calculation:scenario>
`,
  },
  xsjs: { languageId: 'xsjs', text: (n) => units(n, '\n', jsFunction) },
  xsodata: {
    languageId: 'xsodata',
    text: (n) => `service namespace "app" {\n${units(n, '', (i) => `  "app"."orders_${i}" as "Orders_${i}" with ("ID", "AMOUNT") keys ("ID");\n`)}}\n`,
  },
  synonyms: {
    languageId: 'hdbsynonym',
    text: (n) => `{\n${units(n, ',\n', (i) => `  "app::ORDERS_${i}": { "target": { "object": "ORDERS_${i}", "schema": "APP" } }`)}\n}\n`,
  },
  classictable: {
    languageId: 'hdbtable',
    text: (n) =>
      `table.schemaName = "APP";\ntable.tableType = COLUMNSTORE;\ntable.columns = [\n${units(n, ',\n', (i) => `  { name = "COL_${i}"; sqlType = NVARCHAR; nullable = ${i > 0}; length = 20; comment = "column ${i}"; }`)}\n];\ntable.primaryKey.pkcolumns = ["COL_0"];\n`,
  },
  tabledata: {
    languageId: 'hdbtabledata',
    text: (n) =>
      `{\n  "format_version": 1,\n  "imports": [\n${units(n, ',\n', (i) => `    { "target_table": "app::orders_${i}", "source_data": { "data_type": "CSV", "file_name": "app::o_${i}.csv", "has_header": true }, "import_settings": { "import_columns": ["ID", "AMOUNT"] } }`)}\n  ]\n}\n`,
  },
};

/** A generated file of about `kb` KB. */
function generate(kind, kb) {
  const { text } = KINDS[kind];
  const unit = (text(1200).length - text(200).length) / 1000;
  return text(Math.max(1, Math.round((kb * 1024) / unit)));
}

/** The cursor position in the middle of a generated file: in the next `cursor` of its kind, when it has one. */
function middleOf(kind, text) {
  const middle = text.length >> 1;
  const { cursor } = KINDS[kind];
  const next = cursor ? text.indexOf(cursor, middle) : -1;
  return next < 0 ? middle : next + 1;
}

// ---- files -----------------------------------------------------------------------------------------------------------

/**
 * A text of the tools.
 * @typedef {{ name: string, languageId: string, text: string }} Source
 */

/** The files below `dir`, sorted. */
function walk(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === '.git' ? [] : walk(full);
      return entry.isFile() ? [full] : [];
    });
}

/**
 * The samples and test fixtures, the files of `folder` and a generated file of each kind, all up to `maxKb` KB.
 * `only` keeps the ones whose name contains it.
 * @returns {Source[]}
 */
function readSources({ folder, maxKb, only = '' }) {
  const { sampleLanguageId } = require(path.join(ROOT, 'out', 'test', 'helpers', 'samples.js'));
  const { languages } = require('./operations').operationsOf(ROOT);
  const dirs = [path.join(ROOT, 'samples'), path.join(ROOT, 'test', 'fixtures'), ...(folder ? [path.resolve(folder)] : [])];
  const sources = [];
  for (const file of new Set(dirs.flatMap(walk))) {
    const languageId = sampleLanguageId(file);
    if (!languages.has(languageId) || fs.statSync(file).size > maxKb * 1024) continue;
    sources.push({ name: path.relative(ROOT, file).split(path.sep).join('/'), languageId, text: fs.readFileSync(file, 'utf8') });
  }
  for (const [kind, { languageId, maxKb: limit = Infinity }] of Object.entries(KINDS)) {
    const text = generate(kind, Math.min(4, maxKb, limit / 2));
    sources.push({ name: `generated/${kind}.${languageId}`, languageId, text });
  }
  return sources.filter((s) => s.name.includes(only));
}

// ---- edits -----------------------------------------------------------------------------------------------------------

/**
 * One change of a text: `length` characters at `at` are removed or doubled, or the text ends after them.
 * @typedef {{ kind: 'remove' | 'double' | 'cut', at: number, length: number }} Edit
 */

/** The text of `source` after `edit`, or as it is. */
function editedText({ text }, edit) {
  if (!edit) return text;
  const end = edit.at + edit.length;
  if (edit.kind === 'cut') return text.slice(0, end);
  return edit.kind === 'remove' ? text.slice(0, edit.at) + text.slice(end) : text.slice(0, end) + text.slice(edit.at);
}

/** `samples/a.sql, "(" removed at 3:14`. */
function describe({ name, text }, edit) {
  if (!edit) return name;
  const lines = text.slice(0, edit.at).split('\n');
  const at = `${lines.length}:${lines[lines.length - 1].length + 1}`;
  const token = JSON.stringify(text.slice(edit.at, edit.at + edit.length));
  return `${name}, ${edit.kind === 'cut' ? `cut off after ${token}` : `${token} ${edit.kind}d`} at ${at}`;
}

module.exports = { ROOT, KINDS, generate, middleOf, readSources, editedText, describe };
