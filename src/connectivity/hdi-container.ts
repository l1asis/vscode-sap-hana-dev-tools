/** The API of an HDI container (`docs/specs/connectivity/live-access.md` §4). */
import { delimited, type SqlConnection, type SqlRow } from './sql';

export interface HdiMessage {
  readonly severity: string;
  readonly code: string;
  readonly message: string;
  /** The file that the message is about, `''` without one. */
  readonly path: string;
  /** `<line>:<column>` in the file, `''` without a position. */
  readonly location: string;
}

export interface HdiFileStatus {
  readonly path: string;
  /** `A` added, `M` modified, `D` deleted. */
  readonly status: string;
}

export interface HdiContainerStatus {
  readonly requestId: string;
  readonly messages: readonly HdiMessage[];
  /** The files whose work version differs from the deployed one. */
  readonly files: readonly HdiFileStatus[];
}

/** A call of the container API ended with a negative return code. */
export class HdiError extends Error {
  constructor(
    readonly returnCode: number,
    readonly requestId: string,
    readonly messages: readonly HdiMessage[],
  ) {
    super(messages.find((m) => /ERROR/i.test(m.severity))?.message ?? `The HDI call failed with return code ${returnCode}.`);
    this.name = 'HdiError';
  }
}

export async function readContainerStatus(connection: SqlConnection, container: string): Promise<HdiContainerStatus> {
  const { output, tables } = await connection.call(
    `CALL ${delimited(`${container}#DI`)}."STATUS"(_SYS_DI.T_NO_FILESFOLDERS, _SYS_DI.T_NO_PARAMETERS, ?, ?, ?, ?)`,
  );
  const returnCode = Number(output.RETURN_CODE);
  const requestId = text(output.REQUEST_ID);
  const messages = (tables[0] ?? []).map(toMessage);
  if (!(returnCode >= 0)) throw new HdiError(returnCode, requestId, messages);
  return { requestId, messages, files: (tables[1] ?? []).map((row) => ({ path: text(row.PATH), status: text(row.STATUS) })) };
}

const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value));

const toMessage = (row: SqlRow): HdiMessage => ({
  severity: text(row.SEVERITY),
  code: text(row.MESSAGE_CODE),
  message: text(row.MESSAGE),
  path: text(row.PATH),
  location: text(row.LOCATION),
});
