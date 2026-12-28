/** The system of the live tests, from environment variables (`docs/specs/connectivity/live-access.md` §6). */

export interface Login {
  readonly user: string;
  readonly password: string;
}

export interface LiveSettings {
  readonly sql?: { readonly host: string; readonly port: number; readonly tls: boolean };
  readonly xscUrl?: string;
  /** A package that the tests may write below. */
  readonly xscPackage?: string;
  readonly container?: string;
  /** Path of a PEM file. */
  readonly caFile?: string;
  readonly developer?: Login;
  readonly xscUser?: Login;
  readonly hdiUser?: Login;
  /** The application user of the container, which reads its schema and does not deploy. */
  readonly hdiApp?: Login;
  readonly unprivileged?: Login;
  /** Whether the probes may create objects in the schema of the developer. */
  readonly probes?: true;
}

export function readLiveSettings(env: Readonly<Record<string, string | undefined>>): LiveSettings {
  const get = (name: string): string | undefined => env[`HANA_TEST_${name}`] || undefined;
  const login = (prefix: string): Login | undefined => {
    const user = get(`${prefix}USER`);
    const password = get(`${prefix}PASSWORD`);
    if (user && password) return { user, password };
    if (user || password) throw new Error(`Set both HANA_TEST_${prefix}USER and HANA_TEST_${prefix}PASSWORD, or neither.`);
    return undefined;
  };
  const host = get('HOST');
  const port = get('PORT');
  if (port && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535)) throw new Error('HANA_TEST_PORT must be a port number.');
  const developer = login('');
  return {
    sql: host && port ? { host, port: Number(port), tls: get('TLS')?.toLowerCase() !== 'false' } : undefined,
    xscUrl: get('XSC_URL'),
    xscPackage: get('XSC_PACKAGE'),
    container: get('HDI_CONTAINER'),
    caFile: get('CA'),
    developer,
    xscUser: login('XSC_') ?? developer,
    hdiUser: login('HDI_') ?? developer,
    hdiApp: login('HDI_APP_'),
    unprivileged: login('NOPRIV_'),
    probes: get('PROBES')?.toLowerCase() === 'true' ? true : undefined,
  };
}
