/** The failures of the SAP HANA REST API of XS Classic (`docs/specs/connectivity/xsc-repository.md` §5). */
import type { HttpResponse } from './http';

export type RestFailure = 'login' | 'privilege' | 'missing' | 'not-found' | 'changed' | 'refused' | 'response';

export interface RestErrorDetails {
  /** HTTP status of the response. */
  readonly status: number;
  /** Error code of the repository. */
  readonly code?: number;
  /** The missing privilege, and the package that it is missing on. */
  readonly privilege?: string;
  readonly package?: string;
}

export class RestError extends Error {
  readonly status: number;
  readonly code?: number;
  readonly privilege?: string;
  readonly package?: string;

  constructor(
    readonly reason: RestFailure,
    message: string,
    details: RestErrorDetails,
  ) {
    super(message);
    this.name = 'RestError';
    this.status = details.status;
    this.code = details.code;
    this.privilege = details.privilege;
    this.package = details.package;
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The JSON value of a body, or `undefined` for anything else. */
export function jsonOf(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    return undefined;
  }
}

/** The server asks for a login: the credentials are wrong, or it does not accept them in this way. */
export const asksForLogin = ({ status, headers }: HttpResponse): boolean =>
  status === 401 || (status >= 300 && status < 400) || headers['x-sap-login-page'] !== undefined;

const NO_PRIVILEGE = 40156;
const ROOT_PACKAGE = '.REPO_PACKAGE_ROOT';

/** The error of a response without success. */
export function restErrorOf(response: HttpResponse): RestError {
  const { status, body } = response;
  if (asksForLogin(response)) return new RestError('login', `The SAP HANA REST API asks for a login (HTTP ${status}). Check the user and password.`, { status });
  const json = jsonOf(body);
  if (!isRecord(json)) {
    if (status === 403) return new RestError('privilege', 'The server refuses the user. The role for the SAP HANA REST API is sap.hana.xs.dt.base::restapi.', { status });
    if (status === 404) return new RestError('missing', 'The server has no SAP HANA REST API. Check the address and the delivery unit HANA_DT_BASE.', { status });
    return new RestError('response', `The server did not answer like the SAP HANA REST API (HTTP ${status}).`, { status });
  }
  const result = isRecord(json.CheckResult) ? json.CheckResult : {};
  const code = typeof result.error_code === 'number' ? result.error_code : undefined;
  const message = [result.error_msg, json.Message].find((text): text is string => typeof text === 'string' && text !== '');
  const details = { status, code };
  const named = /has no authorization, privilege: '([^']+)'(?:, package: '([^']+)')?/.exec(message ?? '');
  if (code === NO_PRIVILEGE || named) {
    if (!named) return new RestError('privilege', message ?? 'A privilege is missing.', details);
    const [, privilege, name] = named;
    const where = name === undefined ? '' : name === ROOT_PACKAGE ? ' on the root of the repository' : ` on the package ${name}`;
    return new RestError('privilege', `You need the privilege ${privilege}${where}. Ask an administrator of the database.`, { ...details, privilege, package: name });
  }
  if (status === 403) return new RestError('privilege', message ?? 'The server refuses the user.', details);
  if (status === 404) return new RestError('not-found', `${message ?? 'Not found'}. It does not exist, or you need the privilege REPO.READ on its package.`, details);
  if (status === 412) return new RestError('changed', 'The repository has another version of the file.', details);
  if (message === undefined) return new RestError('response', `The server did not answer like the SAP HANA REST API (HTTP ${status}).`, details);
  return new RestError('refused', message, details);
}
