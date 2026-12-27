/** The Info API of the SAP HANA REST API of XS Classic (`docs/specs/connectivity/live-access.md` §3). */
import type { HttpClient, HttpResponse } from './http';

export const REST_INFO_PATH = '/sap/hana/xs/dt/base/info';
const DELIVERY_UNIT = 'HANA_DT_BASE';

export interface RestApiInfo {
  /** Version, support package and patch of the delivery unit, separated by dots. */
  readonly version: string;
  /** The paths of the APIs that the system has. */
  readonly commands: readonly string[];
}

export type RestInfoFailure = 'login' | 'privilege' | 'missing' | 'response';

export class RestInfoError extends Error {
  constructor(
    readonly reason: RestInfoFailure,
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'RestInfoError';
  }
}

export async function readRestApiInfo(client: HttpClient): Promise<RestApiInfo> {
  const response = await client.request({ method: 'GET', path: REST_INFO_PATH, headers: { 'Orion-Version': '1.0' } });
  const { status, headers } = response;
  if (status === 401 || (status >= 300 && status < 400) || headers['x-sap-login-page'] !== undefined) {
    throw new RestInfoError('login', status, `The SAP HANA REST API asks for a login (HTTP ${status}). Check the user and password.`);
  }
  if (status === 403) {
    throw new RestInfoError('privilege', status, 'The server refuses the user. The role for the SAP HANA REST API is sap.hana.xs.dt.base::restapi.');
  }
  if (status === 404) {
    throw new RestInfoError('missing', status, `The server has no SAP HANA REST API. Check the address and the delivery unit ${DELIVERY_UNIT}.`);
  }
  const info = status === 200 ? parseInfo(response) : undefined;
  if (!info) throw new RestInfoError('response', status, `The server did not answer like the SAP HANA REST API (HTTP ${status}).`);
  return info;
}

function parseInfo({ body }: HttpResponse): RestApiInfo | undefined {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (!isRecord(json) || !isRecord(json.DeliveryUnit) || json.DeliveryUnit.name !== DELIVERY_UNIT) return undefined;
  const { version, version_sp, version_patch } = json.DeliveryUnit;
  return {
    version: [version, version_sp, version_patch].filter((part) => part !== undefined && part !== '').join('.'),
    commands: Array.isArray(json.Commands) ? json.Commands.filter((c): c is string => typeof c === 'string') : [],
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
