/** What the commands for changed files share for XS Classic and HDI: the files, and the question before something is lost (`docs/specs/connectivity/git-changes.md` §4, §5). */
import * as vscode from 'vscode';
import type { Connection } from './connection-settings';
import type { LostData } from './data-loss';
import { confirm } from './vscode-repository-access';

/** A file that changed in the workspace since a commit. */
export interface FileChange {
  readonly uri: vscode.Uri;
  readonly deleted: boolean;
  /** Its contents in the commits that the database can have. A version there that is one of them is known. */
  readonly known?: readonly Uint8Array[];
  /** The file on the disk has changes that are not in the commit that is to be activated or deployed. */
  readonly uncommitted?: boolean;
}

/** Reads a file as the next commit has it. */
export type ReadStaged = (uri: vscode.Uri) => Promise<Uint8Array>;

/** What a check says. */
export interface Checked {
  /** `false`: SAP HANA found an error. */
  readonly ok: boolean;
  /** The first line has the result. */
  readonly lines: readonly string[];
}

/** What the list of files says about one with {@link FileChange.uncommitted}. */
export const uncommittedText = ({ uncommitted }: FileChange): string => (uncommitted ? ', $(warning) has changes that are not committed' : '');

/** The most lines of a list in a message. */
const MOST = 10;

export const listed = (lines: readonly string[]): string => [...lines.slice(0, MOST), ...(lines.length > MOST ? [`and ${lines.length - MOST} more`] : [])].join('\n');

export const fileCount = (count: number): string => `${count} ${count === 1 ? 'file' : 'files'}`;

/** What a check found: the errors, each with its file, or that all is fine. */
export function checkedWith(errors: readonly string[], ok: boolean, where: string, success: string): Checked {
  if (ok) return { ok, lines: [`SAP HANA: ${success}`] };
  if (errors.length <= 1) return { ok, lines: [`SAP HANA: ${where} does not accept the files: ${errors[0] ?? 'no reason was given.'}`] };
  return { ok, lines: [`SAP HANA: ${where} does not accept the files: ${errors.length} errors, the first is ${errors[0]}`, ...errors.map((error) => `  ${error}`)] };
}

/** What a request takes away or replaces. */
export interface Consequences {
  readonly lost: LostData;
  /** The files that are removed in the database. */
  readonly removed: readonly string[];
  /** The files whose version in the database is not known here. */
  readonly replaced: readonly string[];
}

/** Asks before a request that takes something away, and always for a productive system. */
export async function confirmChange({ name, role }: Connection, title: string, button: string, { lost, removed, replaced }: Consequences): Promise<boolean> {
  const detail = [
    ...(role === 'productive' ? [`${name} is a productive system.`] : []),
    ...(lost.tables.length ? [`All data of ${lost.tables.length === 1 ? 'this table' : 'these tables'} is lost:\n${listed(lost.tables)}`] : []),
    ...(lost.columns.length ? [`The data of ${lost.columns.length === 1 ? 'this column' : 'these columns'} is lost:\n${listed(lost.columns)}`] : []),
    ...(removed.length ? [`These files are removed there, with their database objects:\n${listed(removed)}`] : []),
    ...(replaced.length ? [`These files have a version there that does not come from here, and it is replaced or removed:\n${listed(replaced)}`] : []),
  ];
  return detail.length === 0 || confirm(`${title}?`, detail.join('\n\n'), button);
}
