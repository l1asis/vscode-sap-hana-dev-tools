/**
 * Running SQL (docs/specs/connectivity/run-sql.md) in a running extension host: the commands, the messages to the view,
 * the errors in the file, the question on a productive system, and copies and exports. The driver gives a client of the
 * test, so no case needs a system.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { Readable } from 'node:stream';
import * as vscode from 'vscode';
import type { ExportOptions } from '../../src/connectivity/export-formats';
import type { ResultsRequest, ToResults } from '../../src/connectivity/results-protocol';
import { onResultsMessage, resultsRequest } from '../../src/connectivity/vscode-run-sql';
import { fakeResult, type RunStandIn } from '../helpers/hdb-client';
import { withDriver, type Logins } from './driver';
import { eventually, remove, test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';

const root = vscode.workspace.workspaceFolders![0].uri;
const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql');
const DEV = { name: 'DEV', host: 'run.test', port: 30015, user: 'TESTER', role: 'development' };
const PRD = { ...DEV, name: 'PRD', host: 'prd-run.test', role: 'productive' };
const CSV: ExportOptions = { format: 'csv', delimiter: ',', mark: true, header: true, nullText: '' };
const PASSWORD = 'Correct-Horse-9';

type State = Extract<ToResults, { type: 'state' }>;
interface Own {
  readonly editor: vscode.TextEditor;
  readonly messages: ToResults[];
  readonly prompts: Prompts;
  /** The last state that the view got. */
  readonly state: () => State;
  /** The rows that the view got of a result. */
  readonly rows: (result: number) => (readonly unknown[])[];
  readonly request: (request: ResultsRequest) => Promise<void>;
  /** What was sent, with the values in brackets. */
  readonly sent: string[];
}

/** Runs \`body\` with the text in an editor of a new file, whose \`|\` is the cursor, and \`[[\` and \`]]\` the selection. */
async function withFile(name: string, marked: string, answers: Answer[], runs: RunStandIn, body: (own: Own) => Promise<void>, connection: object = DEV): Promise<Prompts & Logins & { readonly sent: string[] }> {
  const file = vscode.Uri.joinPath(root, name);
  const text = marked.replace(/\||\[\[|\]\]/g, '');
  fs.writeFileSync(file.fsPath, text);
  await settings().update('connections', [connection], vscode.ConfigurationTarget.Global);
  await settings().update('defaultConnection', (connection as { name: string }).name, vscode.ConfigurationTarget.Global);
  const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
  const [from, to] = marked.includes('[[') ? [marked.indexOf('[['), marked.indexOf(']]') - 2] : [marked.indexOf('|'), marked.indexOf('|')];
  editor.selection = new vscode.Selection(editor.document.positionAt(Math.max(from, 0)), editor.document.positionAt(Math.max(to, 0)));
  const messages: ToResults[] = [];
  const listener = onResultsMessage((message) => messages.push(message));
  const sent: string[] = [];
  const counted: RunStandIn = { ...runs, execute: (sql, values) => (sent.push(values ? `${sql} [${values.join(', ')}]` : sql), runs.execute(sql, values)) };
  try {
    const seen = await withDriver(
      () =>
        answering(answers, (prompts) =>
          body({
            editor,
            messages,
            prompts,
            sent,
            request: resultsRequest,
            state: () => messages.filter((m) => m.type === 'state').at(-1) ?? assert.fail('no state'),
            rows: (result) => messages.flatMap((m) => (m.type === 'rows' && m.result === result ? m.rows : [])),
          }),
        ),
      undefined,
      undefined,
      undefined,
      counted,
    );
    return { ...seen, sent };
  } finally {
    listener.dispose();
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Global);
    await settings().update('defaultConnection', undefined, vscode.ConfigurationTarget.Global);
    const edit = new vscode.WorkspaceEdit();
    edit.deleteFile(file);
    await vscode.workspace.applyEdit(edit);
  }
}
const command = (name: string): Promise<void> => (async () => void (await vscode.commands.executeCommand(`hanasql.${name}`)))();
const states = ({ statements }: State): string[] => statements.map(({ state }) => state);
const never = (): Promise<never> => new Promise(() => undefined);
const nothing: RunStandIn = { execute: async (sql) => assert.fail(`sent: ${sql}`) };
const refused = (code: number, message: string): Error => Object.assign(new Error(message), { code });

test('run SQL: the statement at the cursor, with its result in the view and the focus in the editor', async () => {
  const seen = await withFile('run.sql', 'DELETE FROM T;\nSELECT A,| B FROM T;\nCOMMIT;', [PASSWORD], { execute: async () => [fakeResult(['A', 'B'], 2, (i) => (i ? ['', 'x'.repeat(500)] : [null, 'b']))] }, async ({ messages, state, rows }) => {
    await command('runStatement');
    assert.deepEqual(messages.find(({ type }) => type === 'run'), { ...messages[0], connection: 'DEV', role: 'development', file: 'run.sql', options: messages[0].type === 'run' && messages[0].options });
    const { running, open, statements, results } = state();
    assert.deepEqual([running, open, statements.map(({ title, line, state: s }) => [title, line, s])], [false, false, [['SELECT A, B FROM T', 2, 'done']]]);
    assert.deepEqual(results.map(({ title, columns, more }) => [title, columns, more]), [['Result 1', [{ name: 'A', type: 'NVARCHAR(10)', numeric: false }, { name: 'B', type: 'NVARCHAR(10)', numeric: false }], false]]);
    // NULL, an empty string and the beginning of a long one
    assert.deepEqual(rows(0), [[null, 'b'], ['', ['x'.repeat(300)]]]);
    assert.equal(vscode.window.activeTextEditor?.document.uri.path.endsWith('run.sql'), true);
    // the page of the view has loaded its script, and asked for the run
    await eventually(() => assert.equal(messages.filter(({ type }) => type === 'run').length, 2));
  });
  assert.deepEqual([seen.sent, seen.logins.length], [['SELECT A, B FROM T'], 1]);
});

test('run SQL: a file runs until its first error, which is marked until the text changes', async () => {
  const text = 'DELETE FROM T;\n-- why\n  SELECT A,\n    NOPE FROM T;\nCOMMIT;';
  const seen = await withFile('error.sql', text, [], { execute: async (sql) => (sql.startsWith('DELETE') ? [4] : Promise.reject(refused(260, 'invalid column name: NOPE: line 2 col 5 (at pos 14)'))) }, async ({ editor, state }) => {
    await command('runFile');
    assert.deepEqual([states(state()), state().statements[0].affected, state().statements[1].error], [['done', 'failed', 'skipped'], 4, { code: 260, message: 'invalid column name: NOPE: line 2 col 5 (at pos 14)' }]);
    const errors = (): vscode.Diagnostic[] => vscode.languages.getDiagnostics(editor.document.uri).filter(({ source }) => source === 'SAP HANA');
    const [error, ...others] = await eventually(() => (assert.ok(errors().length), errors()));
    assert.deepEqual([editor.document.getText(error.range), error.code, error.severity, others.length], ['NOPE', 260, vscode.DiagnosticSeverity.Error, 0]);
    await editor.edit((edit) => edit.insert(new vscode.Position(0, 0), '\n'));
    await eventually(() => assert.equal(errors().length, 0));
    await resultsRequest({ type: 'reveal', statement: 1 });
    assert.equal(editor.document.getText(editor.selection), 'SELECT A,\n    NOPE FROM T');
    await editor.document.save();
  });
  assert.equal(seen.sent.length, 2);
});

test('run SQL: on a productive system each change is asked for first, and a no ends the run', async () => {
  const run: RunStandIn = { execute: async (sql) => (sql.startsWith('SELECT') ? [fakeResult(['A'], 1, () => ['1'])] : [1]) };
  const text = 'SELECT A FROM T;\nUPDATE T SET A = 1;\nSET SCHEMA S;\nDROP TABLE T;\nCOMMIT;';
  const seen = await withFile('productive.sql', text, [PASSWORD, 'Run', undefined], run, async ({ state }) => {
    await command('runFile');
    assert.deepEqual(states(state()), ['done', 'done', 'done', 'skipped', 'skipped']);
  }, PRD);
  assert.deepEqual(seen.sent, ['SELECT A FROM T', 'UPDATE T SET A = 1', 'SET SCHEMA S']);
  assert.deepEqual(seen.messages, Array(2).fill('Run this statement on the productive system PRD?'));
  assert.deepEqual(seen.details, ['Statement 2 of 5 in productive.sql:\n\nUPDATE T SET A = 1', 'Statement 4 of 5 in productive.sql:\n\nDROP TABLE T']);
});

test('run SQL: a statement with ? shows a form with the types, and remembers its values', async () => {
  const run: RunStandIn = { execute: async () => [1], parameters: () => [{ dataType: 3, length: 10, fraction: 0 }, { dataType: 11, length: 20, fraction: 0 }] };
  const seen = await withFile('values.sql', '|INSERT INTO T (ID, NAME) VALUES (?, ?)', [], run, async ({ messages, state, request }) => {
    const form = () => messages.filter((m) => m.type === 'form').at(-1)?.form;
    const running = command('runStatement');
    await eventually(() => assert.ok(form()));
    assert.deepEqual(form(), { statement: 'INSERT INTO T (ID, NAME) VALUES (?, ?)', line: 1, fields: [{ name: 'ID', type: 'INTEGER', value: '' }, { name: 'NAME', type: 'NVARCHAR(20)', value: '' }] });
    await request({ type: 'values', values: ['x', null] });
    assert.deepEqual(form()?.fields.map(({ value, problem }) => [value, problem]), [['x', 'Enter a whole number for INTEGER.'], [null, undefined]]);
    await request({ type: 'values', values: ['7', null] });
    await running;
    assert.deepEqual([form(), states(state()), state().statements[0].affected], [undefined, ['done'], 1]);
    const again = command('runStatement');
    await eventually(() => assert.deepEqual(form()?.fields.map(({ value }) => value), ['7', null]));
    await command('cancelRun');
    await again;
    assert.deepEqual([form(), states(state())], [undefined, ['cancelled']]);
  });
  assert.deepEqual(seen.sent, ['INSERT INTO T (ID, NAME) VALUES (?, ?) [7, ]']);
});

test('run SQL: a run can be cancelled, also by the next one', async () => {
  const seen = await withFile('cancel.sql', '|CALL SLOW()', [undefined, 'Stop It and Run'], { execute: never }, async ({ messages, state }) => {
    const first = command('runStatement');
    await eventually(() => assert.deepEqual(states(state()), ['running']));
    // the first question leaves the run alone
    await command('runStatement');
    assert.deepEqual(states(state()), ['running']);
    const second = command('runStatement');
    await first;
    await eventually(() => assert.equal(messages.filter(({ type }) => type === 'run').length, 2));
    assert.ok(messages.some((m) => m.type === 'state' && m.statements[0].state === 'cancelled'));
    await command('cancelRun');
    await second;
    assert.deepEqual([states(state()), state().running, state().open], [['cancelled'], false, false]);
  });
  assert.equal(seen.sent.length, 2);
});

test('run SQL: a million rows give one page, and copies, values and exports have the rest', async () => {
  const run: RunStandIn = { execute: async () => [fakeResult(['A', 'B/C'], 1_000_000, (i) => [String(i), i % 2 ? null : `two\n${'x'.repeat(400)}`])] };
  await withFile('million.sql', '|SELECT * FROM T', [], run, async ({ state, rows, request, editor }) => {
    await command('runStatement');
    assert.deepEqual([rows(0).length, state().results[0].more, state().open], [1000, true, true]);
    await request({ type: 'more', result: 0 });
    assert.deepEqual([rows(0).length, rows(0)[1999][0]], [2000, '1999']);
    const before = await vscode.env.clipboard.readText();
    try {
      await request({ type: 'copy', result: 0, range: { top: 0, bottom: 1, left: 0, right: 1 }, form: 'headers' });
      assert.equal(await vscode.env.clipboard.readText(), `A\tB/C\n0\t"two\n${'x'.repeat(400)}"\n1\t`);
    } finally {
      await vscode.env.clipboard.writeText(before);
    }
    await request({ type: 'open', result: 0, row: 2, column: 1 });
    const shown = vscode.window.activeTextEditor!.document;
    assert.deepEqual([shown.uri.scheme, shown.uri.path, shown.getText().length], ['hanasql-value', '/Result 1, row 3, B_C.txt', 404]);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await vscode.window.showTextDocument(editor.document);
    // the session ends with the next run
    await command('cancelRun');
  });
});

test('run SQL: an export writes all rows, and a cancelled one leaves the file as it was', async () => {
  const target = vscode.Uri.joinPath(root, 'export.csv');
  const window = vscode.window as unknown as Record<string, unknown>;
  const { showSaveDialog, withProgress } = window;
  const cancelled = new vscode.CancellationTokenSource();
  cancelled.cancel();
  window.showSaveDialog = async () => target;
  try {
    const run: RunStandIn = { execute: async () => [fakeResult(['A'], 25_000, (i) => [String(i)])] };
    const seen = await withFile('export.sql', '|SELECT * FROM T', [undefined], run, async ({ request }) => {
      await command('runStatement');
      await request({ type: 'export', result: 0, options: CSV });
      const lines = fs.readFileSync(target.fsPath, 'utf8').split('\r\n');
      assert.deepEqual([lines.length, lines[0], lines[1], lines[25_000]], [25_002, '\ufeffA', '0', '24999']);
      fs.writeFileSync(target.fsPath, 'mine');
      window.withProgress = async (_: unknown, task: (progress: object, token: object) => Promise<unknown>) => task({ report: () => undefined }, cancelled.token);
      await request({ type: 'export', result: 0, options: CSV });
      assert.equal(fs.readFileSync(target.fsPath, 'utf8'), 'mine');
      assert.deepEqual(fs.readdirSync(root.fsPath).filter((name) => name.endsWith('.part')), []);
    });
    assert.deepEqual(seen.messages, ['SAP HANA: 25,000 rows were exported to export.csv.']);
  } finally {
    Object.assign(window, { showSaveDialog, withProgress });
    remove(target.fsPath, { force: true });
  }
});

test('run SQL: an export in another format asks for the table, and its options are the next ones', async () => {
  const window = vscode.window as unknown as Record<string, unknown>;
  const { showSaveDialog, showInputBox } = window;
  const dialogs: vscode.SaveDialogOptions[] = [];
  const boxes: vscode.InputBoxOptions[] = [];
  const files: string[] = [];
  let table: string | undefined = ' "S"."Copy" ';
  window.showSaveDialog = async (options: vscode.SaveDialogOptions) => {
    dialogs.push(options);
    files.push(options.defaultUri!.fsPath);
    return options.defaultUri;
  };
  try {
    const run: RunStandIn = { execute: async () => [fakeResult(['A', 'B'], 1500, (i) => [String(i), i ? 'x' : "it's"])] };
    const seen = await withFile('formats.sql', '|SELECT * FROM "S"."Source" S', [undefined, undefined], run, async ({ request, messages }) => {
      await command('runStatement');
      window.showInputBox = async (options: vscode.InputBoxOptions) => (boxes.push(options), table);
      const options: ExportOptions = { ...CSV, format: 'sql', nullText: '-' };
      await request({ type: 'export', result: 0, options, range: { top: 0, bottom: 1, left: 1, right: 1 } });
      assert.equal(fs.readFileSync(files[0], 'utf8'), `INSERT INTO "S"."Copy" ("B") VALUES ('it''s');\nINSERT INTO "S"."Copy" ("B") VALUES ('x');\n`);
      assert.deepEqual([boxes[0].value, boxes[0].validateInput!('A B') !== undefined, boxes[0].validateInput!(' A.B ')], ['"S"."Source"', true, undefined]);
      // without a table, nothing is written
      table = undefined;
      await request({ type: 'export', result: 0, options });
      assert.equal(dialogs.length, 1);
      await command('runStatement');
      assert.deepEqual(messages.filter((m) => m.type === 'run').at(-1)!.options, options);
      await request({ type: 'export', result: 0, options: { ...CSV, format: 'xlsx' } });
      assert.equal(fs.readFileSync(files[1]).subarray(0, 2).toString(), 'PK');
      assert.deepEqual(dialogs.map(({ title, filters }) => [title, filters]), [['SAP HANA: Export as SQL INSERT Statements', { 'SQL INSERT Statements': ['sql'] }], ['SAP HANA: Export as Excel Workbook', { 'Excel Workbook': ['xlsx'] }]]);
    });
    assert.deepEqual(seen.messages, ['SAP HANA: 2 rows were exported to formats Result 1.sql.', 'SAP HANA: 1,500 rows were exported to formats Result 1.xlsx.']);
  } finally {
    Object.assign(window, { showSaveDialog, showInputBox });
    for (const file of files) remove(file, { force: true });
  }
});

/** An open result whose rows come from `batches`, 100 at once. */
const slowResult = (batches: () => AsyncGenerator<unknown[][]>): object => ({ ...fakeResult(['A'], 1_000_000, () => []), createArrayStream: () => Readable.from(batches(), { highWaterMark: 1 }) });
const batch = (value: string): unknown[][] => Array.from({ length: 100 }, () => [value]);

/** Runs `body` with a file that is there already, which every export takes as its target. */
async function withTarget(body: (target: vscode.Uri, written: () => string) => Promise<void>): Promise<void> {
  const target = vscode.Uri.joinPath(root, 'old.csv');
  const window = vscode.window as unknown as Record<string, unknown>;
  const { showSaveDialog } = window;
  window.showSaveDialog = async () => target;
  fs.writeFileSync(target.fsPath, 'old');
  try {
    await body(target, () => fs.readFileSync(target.fsPath, 'utf8'));
    assert.deepEqual(fs.readdirSync(root.fsPath).filter((name) => name.endsWith('.part')), []);
  } finally {
    window.showSaveDialog = showSaveDialog;
    remove(target.fsPath, { force: true });
  }
}

test('run SQL: the view gets the rows that an export has read page by page', async () => {
  const run: RunStandIn = { execute: async () => [fakeResult(['A'], 5000, (i) => [String(i)])] };
  await withTarget(async () => {
    await withFile('pages.sql', '|SELECT * FROM T', [undefined], run, async ({ request, rows, state, messages }) => {
      await command('runStatement');
      await request({ type: 'export', result: 0, options: CSV });
      assert.deepEqual([rows(0).length, state().results[0].more, state().results[0].waiting], [1000, false, true]);
      const before = messages.length;
      await request({ type: 'more', result: 0 });
      // the rows come before the state, which lets the view ask again
      assert.deepEqual(messages.slice(before).map(({ type }) => type), ['rows', 'state']);
      assert.deepEqual([rows(0).length, rows(0)[1999][0]], [2000, '1999']);
      for (let i = 0; i < 4; i++) await request({ type: 'more', result: 0 });
      assert.deepEqual([rows(0).length, state().results[0].waiting], [5000, false]);
    });
  });
});

test('run SQL: an export that fails leaves the old file, and the rest is exported only after a question', async () => {
  const run: RunStandIn = {
    execute: async () => [
      slowResult(async function* () {
        for (let i = 0; i < 25; i++) yield batch('x');
        throw new Error('Connection closed');
      }),
    ],
  };
  await withTarget(async (_, written) => {
    const seen = await withFile('fails.sql', '|SELECT * FROM T', [undefined, 'Export Anyway', undefined], run, async ({ request }) => {
      await command('runStatement');
      await assert.rejects(request({ type: 'export', result: 0, options: CSV }), /^Error: the export of Result 1 failed, and old\.csv was not written: Connection closed$/);
      assert.equal(written(), 'old');
      await request({ type: 'export', result: 0, options: CSV });
      assert.equal(written(), 'old');
      await request({ type: 'export', result: 0, options: CSV });
      assert.equal(written().split('\r\n').length, 2002);
    });
    assert.deepEqual(seen.messages, ['Result 1 is not complete.', 'Result 1 is not complete.', 'SAP HANA: 2,000 rows were exported to old.csv. Rows are missing: the result is closed, or an earlier export has read them.']);
  });
});

test('run SQL: an export can be cancelled while the database does not answer', async () => {
  const window = vscode.window as unknown as Record<string, unknown>;
  const { withProgress } = window;
  const user = new vscode.CancellationTokenSource();
  const run: RunStandIn = {
    execute: async () => [
      slowResult(async function* () {
        for (let i = 0; i < 15; i++) yield batch('x');
        await never();
      }),
    ],
  };
  await withTarget(async (_, written) => {
    const seen = await withFile('silent.sql', '|SELECT * FROM T', [], run, async ({ request }) => {
      await command('runStatement');
      window.withProgress = async (_options: unknown, task: (progress: object, token: vscode.CancellationToken) => Promise<unknown>) => task({ report: () => undefined }, user.token);
      try {
        const exporting = request({ type: 'export', result: 0, options: CSV });
        await eventually(() => assert.equal(fs.readdirSync(root.fsPath).some((name) => name.endsWith('.part')), true));
        user.cancel();
        await exporting;
      } finally {
        window.withProgress = withProgress;
      }
      assert.equal(written(), 'old');
    });
    assert.deepEqual(seen.messages, []);
  });
});

test('run SQL: an export fails before it reads anything when another program has the file open', async () => {
  // other systems replace a file that is open
  if (process.platform !== 'win32') return;
  let read = 0;
  const run: RunStandIn = {
    execute: async () => [
      slowResult(async function* () {
        for (;;) yield (read++, batch('x'));
      }),
    ],
  };
  await withTarget(async (target, written) => {
    // spreadsheets let others read the file, and other programs also let them write
    for (const share of ['Read', 'ReadWrite']) {
      const script = `$file = [IO.File]::Open('${target.fsPath.replace(/'/g, "''")}', 'Open', 'Read', '${share}'); 'open'; [Console]::In.ReadLine()`;
      const other = spawn('powershell', ['-NoProfile', '-Command', script], { windowsHide: true });
      const closed = new Promise((resolve) => other.once('close', resolve));
      try {
        await new Promise((resolve) => other.stdout.once('data', resolve));
        await withFile('open.sql', '|SELECT * FROM T', [], run, async ({ request }) => {
          await command('runStatement');
          const before = read;
          await assert.rejects(request({ type: 'export', result: 0, options: CSV }), /old\.csv was not written: the file cannot be replaced\. Close it in other programs, or choose another name\.$/);
          assert.equal(read, before);
        });
      } finally {
        other.stdin.end('\n');
        await closed;
      }
      assert.equal(written(), 'old');
    }
  });
});

test('run SQL: another run asks before it stops an export', async () => {
  let end = (_: Error): void => undefined;
  const ended = new Promise<never>((_, reject) => (end = reject));
  ended.catch(() => undefined);
  let runs = 0;
  const run: RunStandIn = {
    execute: async () => [
      runs++
        ? fakeResult(['A'], 1, () => ['second'])
        : slowResult(async function* () {
            for (let i = 0; i < 15; i++) yield batch('x');
            await ended;
          }),
    ],
  };
  await withTarget(async (_, written) => {
    const seen = await withFile('exporting.sql', '|SELECT * FROM T', [undefined, 'Stop It and Run'], run, async ({ request, messages }) => {
      await command('runStatement');
      const exporting = request({ type: 'export', result: 0, options: CSV });
      await eventually(() => assert.equal(fs.readdirSync(root.fsPath).some((name) => name.endsWith('.part')), true));
      await command('runStatement');
      assert.equal(runs, 1);
      await command('runStatement');
      end(new Error('Connection closed'));
      await exporting;
      assert.equal(written(), 'old');
      assert.deepEqual(messages.filter((m) => m.type === 'rows').at(-1)!.rows, [['second']]);
    });
    assert.deepEqual(seen.messages, Array(2).fill('A result of DEV is still being exported.'));
  });
});

test('run SQL: what has no certain end, no statement or another language does not run, and needs no login', async () => {
  const cases: [string, string, string, RegExp][] = [
    ['open.sql', 'COMMIT;\nDO BEGIN\n  DELETE FROM |T;', 'runStatement', /nothing was run\. From line 2 on/],
    ['open.sql', 'COMMIT;\nDO BEGIN\n  DELETE FROM |T;', 'runFile', /nothing was run\. From line 2 on/],
    ['empty.sql', '-- |nothing\n', 'runStatement', /no statement at the cursor/],
    ['empty.sql', '-- |nothing\n', 'runFile', /the file has no statement/],
    ['table.hdbtable', '|COLUMN TABLE "T" ("A" INTEGER)', 'runStatement', /select the SQL to run/],
  ];
  for (const [name, text, name2, message] of cases) {
    const seen = await withFile(name, text, [], nothing, () => command(name2));
    assert.equal(seen.logins.length, 0, name);
    assert.match(seen.messages.join('\n'), message);
  }
});

test('run SQL: a selection runs in a file of any language, and is sent as it is when its ends are not certain', async () => {
  const run: RunStandIn = { execute: async () => [1] };
  const own = async (text: string): Promise<string[]> => (await withFile('select.hdbprocedure', text, [], run, () => command('runStatement'))).sent;
  assert.deepEqual(await own('PROCEDURE P AS BEGIN\n[[DELETE FROM T; COMMIT]];\nEND'), ['DELETE FROM T', 'COMMIT']);
  assert.deepEqual(await own('PROCEDURE P AS [[BEGIN DELETE FROM T; ]]END'), ['BEGIN DELETE FROM T;']);
});
