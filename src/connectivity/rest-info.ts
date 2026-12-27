/** The Info API of the SAP HANA REST API of XS Classic (`docs/specs/connectivity/live-access.md` §3). */
import type { HttpResponse } from './http';
import { asksForLogin, isRecord, jsonOf, RestError, restErrorOf } from './rest-error';

export const REST_API = '/sap/hana/xs/dt/base';
export const REST_INFO_PATH = `${REST_API}/info`;
const DELIVERY_UNIT = 'HANA_DT_BASE';

export interface RestApiInfo {
  /** Version, support package and patch of the delivery unit, separated by dots. */
  readonly version: string;
  /** The paths of the APIs that the system has. */
  readonly commands: readonly string[];
}

/** What the response to a `GET` of `REST_INFO_PATH` says. Throws a `RestError` for any other response. */
export function restApiInfoOf(response: HttpResponse): RestApiInfo {
  const { status, body } = response;
  if (status !== 200 || asksForLogin(response)) {
    const error = restErrorOf(response);
    // this path has no file that could be missing
    throw error.reason === 'not-found' ? restErrorOf({ ...response, body: Buffer.alloc(0) }) : error;
  }
  const json = jsonOf(body);
  if (!isRecord(json) || !isRecord(json.DeliveryUnit) || json.DeliveryUnit.name !== DELIVERY_UNIT) {
    throw new RestError('response', `The server did not answer like the SAP HANA REST API (HTTP ${status}).`, { status });
  }
  const { version, version_sp, version_patch } = json.DeliveryUnit;
  return {
    version: [version, version_sp, version_patch].filter((part) => part !== undefined && part !== '').join('.'),
    commands: Array.isArray(json.Commands) ? json.Commands.filter((c): c is string => typeof c === 'string') : [],
  };
}
