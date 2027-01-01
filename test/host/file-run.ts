/** Runs commands on the SQL of a new file, with the driver of the test, for the cases of the view SAP HANA Results. */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vscode from 'vscode';
import type { ResultsRequest, ToResults } from '../../src/connectivity/results-protocol';
import { onResultsMessage, resultsRequest } from '../../src/connectivity/vscode-run-sql';
import type { RunStandIn, SessionStandIn } from '../helpers/hdb-client';
import { withDriver, type Logins } from './driver';
import { answering, type Answer, type Prompts } from './prompts';

const root = vscode.workspace.workspaceFolders![0].uri;
const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql');
export const DEV = { name: 'DEV', host: 'run.test', port: 30015, user: 'TESTER', role: 'development' };
export const PRD = { ...DEV, name: 'PRD', host: 'prd-run.test', role: 'productive' };

export type State = Extract<ToResults, { type: 'state' }>;
export interface FileRun {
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
  /** Every session after its login. */
  readonly sessions: SessionStandIn[];
}

/** Runs \`body\` with the text in an editor of a new file, whose \`|\` is the cursor, and \`[[\` and \`]]\` the selection. */
export async function withFile(name: string, marked: string, answers: Answer[], runs: RunStandIn, body: (own: FileRun) => Promise<void>, connection: object = DEV): Promise<Prompts & Logins & { readonly sent: string[] }> {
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
  const sessions: SessionStandIn[] = [];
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
            sessions,
            request: resultsRequest,
            state: () => messages.filter((m) => m.type === 'state').at(-1) ?? assert.fail('no state'),
            rows: (result) => messages.flatMap((m) => (m.type === 'rows' && m.result === result ? m.rows : [])),
          }),
        ),
      undefined,
      undefined,
      undefined,
      counted,
      sessions,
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
