/** A session of the SAP HANA REST API: the login, its cookie and the token for changes (`docs/specs/connectivity/xsc-repository.md` §1). */
import type { HttpClient, HttpRequest, HttpResponse } from './http';
import { asksForLogin, RestError, restErrorOf } from './rest-error';
import { restApiInfoOf, REST_INFO_PATH, type RestApiInfo } from './rest-info';

/** What one login gave. The token is only valid together with the cookies. */
interface Login {
  readonly info: RestApiInfo;
  readonly cookies: ReadonlyMap<string, string>;
  readonly token: string;
}

const SESSION_COOKIE = /^xs(?:Secure)?Id/i;

const listOf = (value: string | readonly string[] | undefined): readonly string[] => (value === undefined ? [] : typeof value === 'string' ? [value] : value);

/** The cookies that a response sets, without their attributes. */
function cookiesOf({ headers }: HttpResponse): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const line of listOf(headers['set-cookie'])) {
    const [, name, value] = /^\s*([^=;\s]+)=([^;]*)/.exec(line) ?? [];
    if (name) cookies.set(name, value.trim());
  }
  return cookies;
}

const needsToken = ({ status, headers }: HttpResponse): boolean => status === 403 && /^required$/i.test(listOf(headers['x-csrf-token'])[0] ?? '');

export class RestSession {
  /** The login in use or under way. Requests that need a new one share it. */
  private login: Promise<Login> | undefined;
  /** Set by a refused login: the credentials are not sent again. */
  private refused: RestError | undefined;

  constructor(private readonly http: HttpClient) {}

  /** Logs in, unless there is a session already. */
  async open(signal?: AbortSignal): Promise<RestApiInfo> {
    return (await this.current(signal)).info;
  }

  /** Sends a request in the session. A session that ended is opened again, once. Rejects with a `RestError` when the login is refused. */
  async request(request: HttpRequest): Promise<HttpResponse> {
    const response = await this.send(request);
    if (!needsToken(response)) return response;
    // nothing was changed, so the request can be sent again
    const again = await this.send(request);
    if (needsToken(again)) throw new RestError('response', 'The server does not accept the security token that it gave.', { status: again.status });
    return again;
  }

  private current(signal?: AbortSignal): Promise<Login> {
    if (this.refused) return Promise.reject(this.refused);
    if (this.login) return this.login;
    const login = this.logIn(signal);
    this.login = login;
    // the next request tries again, unless the login was refused
    login.catch(() => this.end(login));
    return login;
  }

  private async logIn(signal?: AbortSignal): Promise<Login> {
    const response = await this.http.request({ method: 'GET', path: REST_INFO_PATH, headers: { 'Orion-Version': '1.0', 'X-CSRF-Token': 'Fetch' }, signal });
    this.stopIfRefused(response);
    const info = restApiInfoOf(response);
    const [token] = listOf(response.headers['x-csrf-token']);
    if (!token) throw new RestError('response', 'The server gave no security token for changes.', { status: response.status });
    return { info, cookies: cookiesOf(response), token };
  }

  private async send(request: HttpRequest): Promise<HttpResponse> {
    const running = this.current();
    const { cookies, token } = await running;
    request.signal?.throwIfAborted();
    // another request may have been refused in the meantime
    if (this.refused) throw this.refused;
    const response = await this.http.request({
      ...request,
      headers: {
        'Orion-Version': '1.0',
        ...request.headers,
        ...(cookies.size ? { Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') } : {}),
        ...(request.method === 'GET' || request.method === 'HEAD' ? {} : { 'X-CSRF-Token': token }),
      },
    });
    this.stopIfRefused(response);
    const replaced = [...cookiesOf(response)].some(([name, value]) => SESSION_COOKIE.test(name) && cookies.get(name) !== value);
    if (replaced || needsToken(response)) this.end(running);
    return response;
  }

  /** The next request logs in, unless one after `login` did already. */
  private end(login: Promise<Login>): void {
    if (this.login === login) this.login = undefined;
  }

  private stopIfRefused(response: HttpResponse): void {
    if (asksForLogin(response)) throw (this.refused ??= restErrorOf(response));
  }
}
