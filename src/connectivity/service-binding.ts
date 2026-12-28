/** Reads service bindings and service keys (`docs/specs/connectivity/service-bindings.md` §1 to §4). */
import { isPort, type BindingValues } from './connection-settings';
import type { Credentials } from './credential-store';

/** A SAP HANA service of a file or a pasted text. */
export interface BoundService {
  /** The name of the service instance; missing for a service key, which does not have it. */
  readonly name?: string;
  /** What a connection takes from the service; missing with a `problem`. */
  readonly values?: BindingValues;
  /** The passwords of its users. They stay in the file, or go to the secret storage. */
  readonly credentials: Pick<Credentials, 'password' | 'hdiPassword'>;
  /** What the service turns off. It counts only once the user has agreed (§3.1). */
  readonly weak: { readonly encryption?: true; readonly certificate?: true };
  /** Why no connection can be made of it. */
  readonly problem?: string;
}

/** The services of a text, or the reason why it has none. No reason has a part of the text, which can be a password. */
export type Services = { readonly services: readonly BoundService[] } | { readonly problem: string; /** The text is no binding at all. */ readonly unrelated?: true };

type Raw = Readonly<Record<string, unknown>>;
interface RawService {
  readonly name?: string;
  readonly credentials: Raw;
}

const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
/** User-provided services are often filled by hand, with `"false"` for `false`. */
const isOff = (value: unknown): boolean => value === false || (typeof value === 'string' && value.trim().toLowerCase() === 'false');

/** Thrown inside of `readService` alone. */
class Problem extends Error {}

/** The services with these keys lead to the database that the others name by `host` and `port`. */
const TLS_KEYS = ['certificate', 'ca', 'encrypt', 'validate_certificate', 'hostname_in_certificate'];

const PEM = '-----BEGIN CERTIFICATE-----';

function certificateOf(credentials: Raw): string | undefined {
  // a file written by hand can have the line breaks escaped twice
  const text = (textOf(credentials.certificate) ?? textOf(credentials.ca))?.replace(/\\n/g, '\n').trim();
  if (text !== undefined && !text.includes(PEM)) throw new Problem('"certificate" has no certificate in PEM format');
  return text;
}

/** A password as it is, or put together from other services of the file (§2). */
function passwordOf(credentials: Raw, key: 'password' | 'hdi_password', all: readonly RawService[]): string {
  const value = credentials[key];
  if (value === undefined || value === null) throw new Problem(`"${key}" is missing`);
  if (typeof value === 'string') {
    if (value.includes(PEM)) throw new Problem('it logs in with a certificate of the user, which is not supported');
    if (value) return value;
  } else {
    if (!Array.isArray(value) || value.some((name) => typeof name !== 'string')) throw new Problem(`"${key}" must be a text or a list of services`);
    const parts = (value as string[]).map((name) => {
      const service = all.find((s) => s.name === name);
      if (!service) throw new Problem(`"${key}" needs the service ${name}, which is not there`);
      const part = service.credentials[key];
      if (typeof part !== 'string') throw new Problem(`"${key}" is missing in the service ${name}`);
      return part;
    });
    if (parts.join('')) return parts.join('');
  }
  throw new Problem(`"${key}" is empty`);
}

function readService({ name, credentials }: RawService, all: readonly RawService[], target: RawService | undefined): BoundService {
  try {
    // a service without an address belongs to the database of the container (§1.3)
    const from = textOf(credentials.host) === undefined && target ? target.credentials : credentials;
    const { host, port } = from;
    if (textOf(host) === undefined) throw new Problem('"host" is missing');
    const number = typeof port === 'string' && /^\d+$/.test(port.trim()) ? Number(port) : port;
    if (!isPort(number)) throw new Problem(port === undefined ? '"port" is missing' : '"port" must be a number from 1 to 65535');
    if (textOf(credentials.client_authentication_certificate)) throw new Problem('it logs in with a certificate of the user, which is not supported');

    const schema = textOf(credentials.schema);
    const [appUser, hdiUser] = [textOf(credentials.user), textOf(credentials.hdi_user)];
    if (hdiUser !== undefined && schema === undefined) throw new Problem('"schema" is missing, which names the container');
    const user = appUser ?? hdiUser;
    if (user === undefined) throw new Problem('"user" is missing');
    const tls: Raw = Object.fromEntries(TLS_KEYS.map((key) => [key, credentials[key] ?? from[key]]));
    const ownHdiUser = hdiUser !== undefined && hdiUser !== user;
    return {
      name,
      values: {
        host: textOf(host)!,
        port: number,
        user,
        schema,
        ca: certificateOf(tls),
        certificateHost: textOf(tls.hostname_in_certificate),
        hdi: hdiUser === undefined ? undefined : { container: schema!, user: ownHdiUser ? hdiUser : undefined },
      },
      credentials: {
        password: passwordOf(credentials, appUser === undefined ? 'hdi_password' : 'password', all),
        hdiPassword: ownHdiUser ? passwordOf(credentials, 'hdi_password', all) : undefined,
      },
      weak: {
        // the driver encrypts port 443 whatever its options say
        ...(isOff(tls.encrypt) && number !== 443 ? { encryption: true } : {}),
        ...(isOff(tls.validate_certificate) ? { certificate: true } : {}),
      },
    };
  } catch (error) {
    if (error instanceof Problem) return { name, credentials: {}, weak: {}, problem: error.message };
    throw error;
  }
}

const hasHanaTag = (tags: unknown): boolean => (Array.isArray(tags) ? tags : [tags]).some((tag) => tag === 'hana');

/** The services of the variable `VCAP_SERVICES`: lists by the label of the service. */
function readVcapServices(value: Raw, targetName: unknown): readonly BoundService[] {
  const all = Object.entries(value).flatMap(([label, list]) =>
    (Array.isArray(list) ? (list as unknown[]) : []).filter(isObject).map((service) => ({
      name: textOf(service.name) ?? textOf(service.instance_name),
      credentials: isObject(service.credentials) ? service.credentials : {},
      isHana: label === 'hana' || label === 'hanatrial' || hasHanaTag(service.tags) || (isObject(service.credentials) && hasHanaTag(service.credentials.tags)),
    })),
  );
  const hana = all.filter(({ isHana }) => isHana);
  const containers = hana.filter(({ credentials }) => textOf(credentials.hdi_user) !== undefined);
  const target = all.find(({ name }) => name !== undefined && name === targetName) ?? (containers.length === 1 ? containers[0] : undefined);
  return hana.map((service) => readService(service, all, target));
}

const isServiceMap = (value: Raw): boolean =>
  Object.values(value).some((list) => Array.isArray(list) && list.some((service) => isObject(service) && isObject(service.credentials)));

const UNREADABLE = { problem: 'it is not valid JSON' } as const;
const NO_SERVICE = { problem: 'it has no service for SAP HANA' } as const;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // the message of the error can have a part of the text
    return undefined;
  }
}

/** The services of an object with the variables of an environment. */
function readEnvironment(variables: Raw): Services {
  const value = variables.VCAP_SERVICES;
  if (value === undefined) return { problem: 'it has no VCAP_SERVICES', unrelated: true };
  const map = typeof value === 'string' ? parseJson(value) : value;
  if (!isObject(map)) return { problem: 'VCAP_SERVICES is not valid JSON' };
  const services = readVcapServices(map, variables.TARGET_CONTAINER);
  return services.length ? { services } : { ...NO_SERVICE, unrelated: true };
}

/** The first JSON object of a text, which the command-line tools print below a heading. */
function firstObject(text: string): string | undefined {
  const start = text.indexOf('{');
  if (start < 0) return undefined;
  let depth = 0;
  let quoted = false;
  for (let at = start; at < text.length; at++) {
    const char = text[at];
    if (quoted) {
      if (char === '\\') at++;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return text.slice(start, at + 1);
  }
  return undefined;
}

/** Reads a service key, a service or the variables of an environment as JSON. Text before and after it is ignored (§1.2). */
export function parseServiceKey(text: string): Services {
  const json = firstObject(text);
  const value = json === undefined ? undefined : parseJson(json);
  if (!isObject(value)) return UNREADABLE;
  if (value.VCAP_SERVICES !== undefined) return readEnvironment(value);
  if (isServiceMap(value)) return readEnvironment({ VCAP_SERVICES: value });
  const credentials = isObject(value.credentials) ? value.credentials : value;
  if (['host', 'port', 'user', 'hdi_user'].every((key) => credentials[key] === undefined)) return { problem: 'it has no service for SAP HANA', unrelated: true };
  const service = { name: textOf(value.name) ?? textOf(value.instance_name), credentials };
  return { services: [readService(service, [service], undefined)] };
}

const ASSIGNMENT = /^[ \t]*(?:export[ \t]+)?([\w.-]+)[ \t]*=[ \t]*/;

/** The variables of a `.env` file (§1.1). */
export function parseEnvFile(text: string): Record<string, string> {
  const variables: Record<string, string> = {};
  let at = 0;
  while (at < text.length) {
    const end = text.indexOf('\n', at);
    const lineEnd = end < 0 ? text.length : end;
    const line = text.slice(at, lineEnd);
    const assignment = ASSIGNMENT.exec(line);
    let next = lineEnd + 1;
    if (assignment) {
      const start = at + assignment[0].length;
      const quote = text[start];
      const close = quote === "'" || quote === '"' || quote === '`' ? closingQuote(text, start) : -1;
      if (close > 0 && /^[ \t\r]*(?:#[^\n]*)?$/.test(restOfLine(text, close + 1))) {
        const value = text.slice(start + 1, close);
        variables[assignment[1]] = quote === '"' ? value.replace(/\\n/g, '\n').replace(/\\r/g, '\r') : value;
        const after = text.indexOf('\n', close);
        next = after < 0 ? text.length : after + 1;
      } else variables[assignment[1]] = unquoted(text.slice(start, lineEnd));
    }
    at = next;
  }
  return variables;
}

const restOfLine = (text: string, at: number): string => text.slice(at).split('\n', 1)[0];

/** Where the quoted value that starts at `start` ends. A quote after a backslash belongs to the value. */
function closingQuote(text: string, start: number): number {
  for (let at = start + 1; at < text.length; at++) {
    if (text[at] === '\\') at++;
    else if (text[at] === text[start]) return at;
  }
  return -1;
}

/** A value without quotes ends at a `#`. In JSON, that character can be a part of a password. */
function unquoted(value: string): string {
  // JSON in double quotes, without a backslash before the ones inside
  const text = value.replace(/^(['"`])(\{.*\})\1\s*$/s, '$2');
  return (text.startsWith('{') ? firstObject(text) : undefined) ?? text.replace(/#.*$/s, '').trim();
}

/** Reads the content of a file: JSON, or the assignments of a `.env` file. */
export function parseBindingFile(content: string): Services {
  const text = content.replace(/^\uFEFF/, '');
  if (!text.trimStart().startsWith('{')) return readEnvironment(parseEnvFile(text));
  return isObject(parseJson(text)) ? parseServiceKey(text) : UNREADABLE;
}
