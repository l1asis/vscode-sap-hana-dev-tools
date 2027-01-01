/** Reading a CSV file as a stream, and how its form is found. Spec: docs/specs/connectivity/data-import.md §2. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { gzipSync } from 'node:zlib';
import { CsvParser, formOf, isCsvForm, readRows, readSample, sampleRows, type CsvForm, type CsvRow } from '../src/connectivity/csv-file';
import { csvValue } from '../src/connectivity/sql-values';

const FORM: CsvForm = { encoding: 'utf-8', delimiter: ',', nullText: '' };

/** The rows of `text`, which arrives in these parts. */
function parsed(parts: readonly string[], delimiter = ',', nullText = ''): CsvRow[] {
  const parser = new CsvParser(delimiter, nullText);
  return [...parts.flatMap((part) => parser.push(part)), ...parser.end()];
}
const valuesOf = (rows: readonly CsvRow[]): unknown[] => rows.map(({ values }) => values);

async function withFile<T>(content: string | Buffer, run: (file: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hanasql-csv-'));
  try {
    const file = path.join(dir, 'rows.csv');
    fs.writeFileSync(file, content);
    return await run(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
async function rowsOf(file: string, form: Partial<CsvForm> = {}, signal?: AbortSignal, read?: (bytes: number) => void): Promise<CsvRow[]> {
  const all: CsvRow[] = [];
  for await (const rows of readRows(file, { ...FORM, ...form }, signal, read)) all.push(...rows);
  return all;
}

test('csv: quotes, line breaks and NULL, wherever the parts of the file are cut', () => {
  const text = 'ID,"NA""ME"\r\n1,"a, b"\r\n"2","two\r\nlines\nand \rmore"\r3,\n4,""\n,5" pipe\n"","""q"""\nlast,x';
  const expected = [
    [1, 'ID', 'NA"ME'],
    [2, '1', 'a, b'],
    [3, '2', 'two\r\nlines\nand \rmore'],
    [7, '3', null],
    [8, '4', ''],
    [9, null, '5" pipe'],
    [10, '', '"q"'],
    [11, 'last', 'x'],
  ];
  const short = (rows: readonly CsvRow[]): unknown[] => rows.map(({ line, values, problem }) => [line, ...values, ...(problem ? [problem] : [])]);
  assert.deepEqual(short(parsed([text])), expected);
  for (let i = 1; i < text.length; i++) assert.deepEqual(short(parsed([text.slice(0, i), text.slice(i)])), expected, `cut at ${i}`);
  assert.deepEqual(short(parsed([...text])), expected);
});

test('csv: the end of a file, and the text for NULL', () => {
  assert.deepEqual(valuesOf(parsed(['a,b\n'])), [['a', 'b']]);
  assert.deepEqual(valuesOf(parsed(['a,'])), [['a', null]]);
  assert.deepEqual(parsed(['']), []);
  assert.deepEqual(valuesOf(parsed(['a\n\n"x"\n'])), [['a'], [null], ['x']]);
  assert.deepEqual(valuesOf(parsed(['NULL;"NULL";;""'], ';', 'NULL')), [[null, 'NULL', '', '']]);
});

test('csv: wrong quotes are a problem of their row, and the next rows are read', () => {
  const rows = parsed(['"a"b,1\n"c" ,2\nd,3\n"e,4\n']);
  assert.deepEqual(rows.map(({ line, problem }) => [line, problem?.replace(/ a value.*/, '')]), [[1, 'There is text after the closing quote of'], [2, 'There is text after the closing quote of'], [3, undefined], [4, 'The quotes of']]);
  assert.deepEqual(rows[2].values, ['d', '3']);
});

test('csv: what an export writes is read as the same values', () => {
  const texts = ['', null, 'plain', ' spaced ', 'a;b', 'say "x"', 'two\r\nlines', 'NULL', '\u{1f600}'];
  for (const [delimiter, nullText] of [[',', ''], [';', 'NULL'], ['\t', '-'], ['|', '']] as const) {
    const line = texts.map((text) => (text === null ? nullText : csvValue(text, delimiter, nullText))).join(delimiter);
    assert.deepEqual(valuesOf(parsed([`${line}\r\n`], delimiter, nullText)), [texts]);
  }
});

test('csv file: encodings, with and without a byte order mark, and compressed', async () => {
  const text = 'N,V\nk\u00fchl,\u20ac5\n';
  const wide = Buffer.from(`\ufeff${text}`, 'utf16le');
  const big = Buffer.from(wide).swap16();
  const windows = Buffer.from(text.replace('\u00fc', '\u00fc').replace('\u20ac', '\u0080'), 'latin1');
  const files: [string, Buffer, CsvForm['encoding']][] = [
    ['plain', Buffer.from(text), 'utf-8'],
    ['mark', Buffer.from(`\ufeff${text}`), 'utf-8'],
    ['gzip', gzipSync(Buffer.from(`\ufeff${text}`)), 'utf-8'],
    ['utf-16le', wide, 'utf-16le'],
    ['utf-16be', big, 'utf-16be'],
    ['windows', windows, 'windows-1252'],
  ];
  for (const [name, content, encoding] of files) {
    await withFile(content, async (file) => {
      const sample = await readSample(file);
      const form = formOf(sample);
      assert.deepEqual(form, { encoding, delimiter: ',', nullText: '' }, name);
      const expected = [['N', 'V'], ['k\u00fchl', '\u20ac5']];
      assert.deepEqual(valuesOf(sampleRows(sample, form)), expected, name);
      assert.deepEqual(valuesOf(await rowsOf(file, form)), expected, name);
    });
  }
  await withFile(Buffer.from([0xc4, 0xe0, 0x2c, 0x31]), async (file) => assert.deepEqual(valuesOf(await rowsOf(file, { encoding: 'windows-1251' })), [['\u0414\u0430', '1']]));
});

test('csv file: bytes that are not UTF-8 are named with the line before them', async () => {
  const content = Buffer.concat([Buffer.from(`${'a,b\n'.repeat(200_000)}`), Buffer.from('k\u00fchl,1\n', 'latin1')]);
  await withFile(content, async (file) => {
    // the beginning does not tell
    assert.equal(formOf(await readSample(file)).encoding, 'utf-8');
    await assert.rejects(rowsOf(file), /^Error: After line \d+, the file has bytes that are not UTF-8\. Choose another encoding\.$/);
    assert.equal((await rowsOf(file, { encoding: 'windows-1252' })).at(-1)!.values[0], 'k\u00fchl');
  });
});

test('csv file: a large file is read part by part, and stops', async () => {
  const total = 120_000;
  const content = Array.from({ length: total }, (_, i) => `${i},"text \u00fc ${i}"`).join('\r\n');
  await withFile(content, async (file) => {
    const steps: number[] = [];
    const rows = await rowsOf(file, {}, undefined, (bytes) => steps.push(bytes));
    assert.deepEqual([rows.length, rows[77_777].values, rows[77_777].line], [total, ['77777', 'text \u00fc 77777'], 77_778]);
    assert.ok(steps.length > 5 && steps.at(-1) === Buffer.byteLength(content), String(steps));
    const sample = await readSample(file);
    assert.equal(sample.isWhole, false);
    // the cut row at its end is not there
    assert.ok(sampleRows(sample, FORM).every(({ values }, i) => values[1] === `text \u00fc ${i}`));
    const stop = new AbortController();
    const reading = readRows(file, FORM, stop.signal);
    await reading.next();
    stop.abort();
    await assert.rejects(async () => {
      for await (const _ of reading);
    }, { name: 'AbortError' });
  });
  await assert.rejects(rowsOf(path.join(os.tmpdir(), 'hanasql-no-such-file.csv')), { code: 'ENOENT' });
});

test('csv form: the delimiter that cuts the rows into the same number of values', () => {
  const delimiterOf = (text: string): string => formOf({ bytes: Buffer.from(text), isWhole: true }).delimiter;
  assert.equal(delimiterOf('a;b\n1,5;2,5\n3,5;4,5\n'), ';');
  assert.equal(delimiterOf('a,b,c\n"x;y",2,3\n'), ',');
  assert.equal(delimiterOf('a\tb\n1\t2, 3\n'), '\t');
  assert.equal(delimiterOf('a|b\n1|2\n'), '|');
  assert.equal(delimiterOf('name\nAlma\n'), ',');
  // blank lines at the start and in between do not count
  assert.equal(delimiterOf('\n\na;b\n\n1;2\n'), ';');
});

test('csv form: blank lines are left out, unless the file has one column', () => {
  const rows = (text: string): unknown[] => valuesOf(sampleRows({ bytes: Buffer.from(text), isWhole: true }, FORM));
  assert.deepEqual(rows('\na,b\n\n1,2\n\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(rows('N\n\nx\n'), [['N'], [null], ['x']]);
  assert.deepEqual([FORM, { ...FORM, encoding: 'toString' }, { ...FORM, delimiter: 'x' }, { ...FORM, nullText: 1 }].map(isCsvForm), [true, false, false, false]);
});
