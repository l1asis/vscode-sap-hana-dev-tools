/** The files of an export: each format with each type. Spec: docs/specs/connectivity/run-sql.md §4.3, §4.4. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as zlib from 'node:zlib';
import { exportWriter, isTableName, readOptions, uniqueNames, type ExportOptions, type ExportWriter } from '../src/connectivity/export-formats';
import { findStatements, sourceOf } from '../src/connectivity/run-statements';
import type { SqlColumn } from '../src/connectivity/sql';
import { XlsxWriter } from '../src/connectivity/xlsx';
import { readZip } from './helpers/zip';

const column = (name: string, code: number, length = 0, fraction = 0): SqlColumn => ({ name, type: { code, length, fraction } });
const TEXT = column('T', 11, 20);

/** A column for each kind of type, with a value as the grid shows it. */
const KINDS: readonly (readonly [SqlColumn, string])[] = [
  [column('BIG', 4), '9007199254740993'],
  [column('DEC', 5, 10, 2), '-1.50'],
  [column('REAL', 6), '1.1'],
  [column('DBL', 7), `1${'0'.repeat(300)}`],
  [column('OK', 28), 'TRUE'],
  [column('DAY', 63), '2024-02-03'],
  [column('TIME', 64), '04:05:06'],
  [column('AT', 61), '2024-02-03 04:05:06.1234567'],
  [column('SEC', 62), '2024-02-03 04:05:06'],
  [column('BIN', 13, 4), '00FF'],
  [column('GEO', 75), '0101'],
  [column('VEC', 96), '[1,2.5]'],
  [column('TXT', 26), 'it\'s "a"\n\u{1f600}\0'],
];
const COLUMNS = KINDS.map(([c]) => c);
const ROW = KINDS.map(([, text]) => text);

async function written(writer: (sink: (part: string | Buffer) => Promise<void>) => ExportWriter, rows: readonly (readonly (string | null)[])[]): Promise<{ readonly bytes: Buffer; readonly notes: readonly string[] }> {
  const parts: Buffer[] = [];
  const own = writer(async (part) => void parts.push(Buffer.from(part as string)));
  for (const row of rows) {
    own.startRow();
    for (const value of row) own.value(value);
    own.endRow();
    await own.flush();
  }
  await own.end();
  return { bytes: Buffer.concat(parts), notes: own.notes() };
}
const file = async (options: Partial<ExportOptions>, columns: readonly SqlColumn[], rows: readonly (readonly (string | null)[])[], table?: string) =>
  written((sink) => exportWriter({ ...readOptions(undefined), ...options }, { title: 'Result 1', columns, table }, sink), rows);
const text = async (...own: Parameters<typeof file>): Promise<string> => (await file(...own)).bytes.toString();

test('CSV: quotes where they are needed, and NULL differs from an empty string', async () => {
  const columns = Array.from({ length: 8 }, (_, i) => column(`C,${i}`.replace(/,(?=[1-7])/, ''), 11));
  const row = ['a', null, '', 'b,c;d', 'say "x"', 'two\nlines', ' space', '1.5'];
  assert.equal(await text({}, columns, [row]), '\ufeff"C,0",C1,C2,C3,C4,C5,C6,C7\r\na,,"","b,c;d","say ""x""","two\nlines"," space",1.5\r\n');
  assert.equal(await text({ delimiter: ';', mark: false, header: false }, columns, [['a,b', 'c;d', ...Array<null>(6).fill(null)]]), 'a,b;"c;d";;;;;;\r\n');
  // a text that looks like the one for NULL is in quotes
  assert.equal(await text({ delimiter: '\t', mark: false, header: false, nullText: 'NULL' }, columns.slice(0, 4), [['NULL', null, '', 'a\tb']]), '"NULL"\tNULL\t""\t"a\tb"\r\n');
  assert.equal(await text({ mark: false, nullText: 'n,a' }, [TEXT], [[null]]), 'T\r\n"n,a"\r\n');
});

test('CSV: compressed, it is the same file', async () => {
  const rows = Array.from({ length: 5000 }, (_, i) => [`row ${i}`]);
  const { bytes } = await file({ format: 'csv.gz' }, [TEXT], rows);
  assert.equal(zlib.gunzipSync(bytes).toString(), await text({}, [TEXT], rows));
  assert.ok(bytes.length < 20_000);
});

test('JSON: numbers keep their digits, and each name is there once', async () => {
  const line = `{"BIG":9007199254740993,"DEC":-1.50,"REAL":1.1,"DBL":1${'0'.repeat(300)},"OK":true,"DAY":"2024-02-03","TIME":"04:05:06","AT":"2024-02-03 04:05:06.1234567","SEC":"2024-02-03 04:05:06","BIN":"00FF","GEO":"0101","VEC":[1,2.5],"TXT":"it's \\"a\\"\\n\u{1f600}\\u0000"}`;
  const nothing = `{${COLUMNS.map(({ name }) => `"${name}":null`).join(',')}}`;
  const nulls = COLUMNS.map(() => null);
  assert.equal(await text({ format: 'json' }, COLUMNS, [ROW, nulls]), `[\n${line},\n${nothing}\n]\n`);
  assert.equal(await text({ format: 'jsonl' }, COLUMNS, [ROW, nulls]), `${line}\n${nothing}\n`);
  assert.deepEqual([JSON.parse(await text({ format: 'json' }, COLUMNS, [])), await text({ format: 'jsonl' }, COLUMNS, []), JSON.parse(await text({ format: 'json' }, [TEXT], [['']]))], [[], '', [{ T: '' }]]);
  assert.deepEqual(uniqueNames(['A', 'A', 'A_2', 'A', 'a'].map((name) => column(name, 3))), ['A', 'A_3', 'A_2', 'A_4', 'a']);
});

test('SQL: a literal for each type', async () => {
  const { bytes, notes } = await file({ format: 'sql' }, COLUMNS, [ROW, COLUMNS.map(() => null)], 'S."T"');
  const into = `INSERT INTO S."T" (${COLUMNS.map(({ name }) => `"${name}"`).join(', ')}) VALUES (`;
  const literals = `9007199254740993, -1.50, 1.1, 1e+300, TRUE, DATE'2024-02-03', TIME'04:05:06', TIMESTAMP'2024-02-03 04:05:06.1234567', TIMESTAMP'2024-02-03 04:05:06', X'00FF', ST_GeomFromWKB(X'0101'), TO_REAL_VECTOR('[1,2.5]'), 'it''s "a"\n\u{1f600}' || CHAR(0) || ''`;
  assert.equal(bytes.toString(), `${into}${literals});\n${into}${COLUMNS.map(() => 'NULL').join(', ')});\n`);
  assert.match(notes.join(), /^The geometries have no coordinate system/);
  // the extension finds the same statements in the file
  assert.equal(findStatements(bytes.toString()).statements.length, 2);
  assert.deepEqual([await text({ format: 'sql' }, [{ ...TEXT, name: 'a"b' }], [['']], 'T'), (await file({ format: 'sql' }, [TEXT], [])).notes], [`INSERT INTO T ("a""b") VALUES ('');\n`, []]);
});

test('SQL: the name of a table, and the one that a query reads', () => {
  for (const name of ['T', '#T', 'S.T', '"my S"."a.b""c"', 'DB . S . T', 'GRÜN', '"_SYS_BIC"."shop/ORDERS"']) assert.equal(isTableName(name), true, name);
  for (const name of ['', ' ', 'A B', 'T;', 'T (A)', '1T', '"T', '""', 'A.B.C.D', "T' --"]) assert.equal(isTableName(name), false, name);
  const source = (sql: string): string | undefined => sourceOf(findStatements(sql).statements[0]);
  assert.deepEqual(
    ['SELECT * FROM T', 'SELECT (SELECT MAX(A) FROM X) FROM "S" . "My T" AS A JOIN B ON 1 = 1', 'SELECT * FROM (SELECT * FROM T)', 'SELECT * FROM F(1)', 'SELECT 1', 'CALL P()', 'DELETE FROM T'].map(source),
    ['T', '"S" . "My T"', undefined, undefined, undefined, undefined, undefined],
  );
});

test('options: what was stored, with a default for what does not fit', () => {
  const defaults: ExportOptions = { format: 'csv', delimiter: ',', mark: true, header: true, nullText: '' };
  assert.deepEqual([readOptions(undefined), readOptions(null), readOptions({ format: 'toString', delimiter: 'x', mark: 1, nullText: 5 })], [defaults, defaults, defaults]);
  const own: ExportOptions = { format: 'csv.gz', delimiter: '\t', mark: false, header: false, nullText: 'NULL' };
  assert.deepEqual(readOptions({ ...own, other: 1 }), own);
});

/** The cells of a sheet by their place, as `<type or style>:<content>`. */
const cellsOf = (xml: string): Record<string, string> =>
  Object.fromEntries([...xml.matchAll(/<c r="([A-Z]+\d+)"(?: s="(\d+)")?(?: t="(\w+)")?>(?:<v>(.*?)<\/v>|<is><t xml:space="preserve">([^<]*)<\/t><\/is>)<\/c>/g)].map(([, place, style, type, value, content]) => [place, `${type ?? style ?? ''}:${value ?? content}`]));

test('Excel: numbers, dates and booleans are values, and NULL is no cell', async () => {
  const { bytes, notes } = await file({ format: 'xlsx' }, COLUMNS, [ROW, COLUMNS.map(() => null), COLUMNS.map(({ type }) => (type.code === 26 ? '' : null))]);
  const files = readZip(bytes);
  assert.deepEqual([...files.keys()].sort(), ['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
  const sheet = files.get('xl/worksheets/sheet1.xml')!;
  const { A1, ...cells } = cellsOf(sheet);
  assert.equal(A1, 'inlineStr:BIG');
  const data = Object.fromEntries(Object.entries(cells).filter(([place]) => !/^[A-Z]+1$/.test(place)));
  assert.deepEqual(data, {
    // a number with more digits than Excel keeps
    A2: 'inlineStr:9007199254740993', B2: '3:-1.50', C2: ':1.1', D2: ':1e+300', E2: 'b:1', F2: '4:45325', G2: `5:${14706 / 86400}`, H2: `6:${45325 + 14706.123 / 86400}`, I2: `7:${45325 + 14706 / 86400}`,
    J2: 'inlineStr:00FF', K2: 'inlineStr:0101', L2: 'inlineStr:[1,2.5]', M2: 'inlineStr:it\'s &quot;a&quot;\n\u{1f600}_x0000_', M4: 'inlineStr:',
  });
  assert.equal((sheet.match(/<row /g) ?? []).length, 4);
  assert.match(files.get('xl/styles.xml')!, /formatCode="0"\/><numFmt numFmtId="165" formatCode="0\.00"\/><numFmt numFmtId="166" formatCode="yyyy-mm-dd"/);
  assert.deepEqual(notes, ['One number is a text, because Excel keeps only 15 digits. A sum in Excel leaves texts out.']);
});

test('Excel: what it cannot hold is a text', async () => {
  const cases: [SqlColumn, string, string][] = [
    [column('N', 4), '123456789012345', 'number'], [column('N', 4), '1234567890123456', 'text'], [column('N', 4), '-9000000000000000000', 'number'], [column('N', 4), '0', 'number'],
    [column('N', 5, 34, 20), '0.00000123456789012345', 'number'], [column('N', 5, 34, 20), '1.00000000000000000001', 'text'],
    [column('N', 7), '0.30000000000000004', 'number'], [column('N', 7), '1.7976931348623157e+308', 'text'],
    [column('D', 63), '1900-03-01', 'number'], [column('D', 63), '1900-02-28', 'text'], [column('D', 63), '0001-01-01', 'text'], [column('D', 63), '9999-12-31', 'number'],
    [column('H', 64), '23:59:59', 'number'], [column('H', 64), '24:00:00', 'text'], [column('S', 61), '1899-12-31 00:00:00.0000000', 'text'],
  ];
  for (const [own, value, kind] of cases) {
    const cell = cellsOf(readZip((await file({ format: 'xlsx' }, [own], [[value]])).bytes).get('xl/worksheets/sheet1.xml')!).A2;
    assert.equal(cell.startsWith('inlineStr:') ? 'text' : 'number', kind, value);
  }
  const long = `${'x'.repeat(32_766)}\u{1f600}`;
  const { bytes, notes } = await file({ format: 'xlsx' }, [TEXT], [['x'.repeat(32_767)], [long], ['a\r_x0041_ _X000d_<&>\u0001']]);
  const cells = cellsOf(readZip(bytes).get('xl/worksheets/sheet1.xml')!);
  // not half of a character
  assert.deepEqual([cells.A2.length, cells.A3.length, cells.A4], [10 + 32_767, 10 + 32_766, 'inlineStr:a_x000D__x005F_x0041_ _x005F_X000d_&lt;&amp;&gt;_x0001_']);
  assert.deepEqual(notes, ['One value was cut after 32,767 characters, the most that a cell of Excel holds.']);
  await assert.rejects(async () => file({ format: 'xlsx' }, Array<SqlColumn>(16_385).fill(TEXT), []), /at most 16,384 columns/);
});

test('Excel: more rows than a sheet has go on in the next one', async () => {
  const rows = Array.from({ length: 7 }, (_, i) => [String(i)]);
  // all at once, and with a part after each row
  for (const atOnce of [true, false]) {
    const { bytes, notes } = await written((sink) => {
      const own = new XlsxWriter('A & B', [column('N', 3)], sink, undefined, { rows: 4 });
      return atOnce ? Object.assign(own, { flush: async () => undefined, end: () => (Reflect.deleteProperty(own, 'flush'), XlsxWriter.prototype.end.call(own)) }) : own;
    }, rows);
    const files = readZip(bytes);
    const sheets = [1, 2, 3].map((n) => cellsOf(files.get(`xl/worksheets/sheet${n}.xml`)!));
    assert.deepEqual(sheets.map((s) => Object.values(s).map((c) => c.split(':')[1])), [['N', '0', '1', '2'], ['N', '3', '4', '5'], ['N', '6']]);
    assert.match(files.get('xl/workbook.xml')!, /name="A &amp; B" sheetId="1".*name="A &amp; B \(3\)" sheetId="3"/);
    assert.match(notes.join(), /^The rows are on 3 sheets/);
  }
});

test('Excel: a workbook that will be too large ends early, when somebody knows the number of its rows', async () => {
  /** The number of rows that were written, and how often their number was asked for. The file takes about 15,000 bytes for 1,000 rows. */
  const writing = async (rows: number, total: number | undefined): Promise<{ readonly done: number; readonly asked: number; readonly problem?: string }> => {
    let [done, asked] = [0, 0];
    const writer = new XlsxWriter('R', [TEXT], async () => undefined, async () => (asked++, total), { size: 1_000_000, large: 20_000 });
    try {
      for (; done < rows; done++) {
        writer.startRow();
        writer.value(createHash('md5').update(String(done)).digest('hex').slice(0, 12));
        writer.endRow();
        if (done % 100 === 99) await writer.flush();
      }
      await writer.end();
      return { done, asked };
    } catch (error) {
      return { done, asked, problem: (error as Error).message };
    }
  };
  const far = await writing(1_000_000, 1_000_000);
  assert.match(far.problem!, /^a workbook with all 1,000,000 rows would have about [\d.]+ GB, and 4 GB is the most for this format\. Export them as CSV instead\.$/);
  assert.ok(far.done < 5_000, String(far.done));
  assert.equal(far.asked, 1);
  // a small file costs no question, and one that fits goes on
  assert.deepEqual(await writing(500, 500), { done: 500, asked: 0 });
  assert.deepEqual(await writing(30_000, 30_000), { done: 30_000, asked: 1 });
  // a little too large: it ends before the limit
  const near = await writing(1_000_000, 100_000);
  assert.match(near.problem!, /^a workbook with all/);
  assert.ok(near.done > far.done && near.done < 90_000, String(near.done));
  // nobody knows the number
  assert.deepEqual(await writing(30_000, undefined), { done: 30_000, asked: 1 });
});

test('Excel: the names of the columns go on after Z', async () => {
  const columns = Array.from({ length: 704 }, (_, i) => column(`C${i}`, 3));
  const cells = Object.keys(cellsOf(readZip((await file({ format: 'xlsx' }, columns, [])).bytes).get('xl/worksheets/sheet1.xml')!));
  assert.deepEqual([cells[25], cells[26], cells[701], cells[702]], ['Z1', 'AA1', 'ZZ1', 'AAA1']);
});

test('a file fails when its target does', async () => {
  for (const format of ['csv', 'csv.gz', 'xlsx'] as const) {
    const writer = exportWriter({ ...readOptions(undefined), format }, { title: 'R', columns: [TEXT] }, async () => assert.fail('disk full'));
    writer.startRow();
    writer.value('x');
    writer.endRow();
    await assert.rejects(writer.flush().then(() => writer.end()), /disk full/, format);
  }
});
