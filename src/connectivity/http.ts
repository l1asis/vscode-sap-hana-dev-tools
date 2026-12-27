/** The HTTP access that the live features share (`docs/specs/connectivity/live-access.md` §1). */

export interface HttpRequest {
  readonly method: 'GET' | 'HEAD' | 'PUT' | 'POST' | 'DELETE';
  /** Path and query on the server of the client, with a leading `/`. */
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface HttpResponse {
  readonly status: number;
  /** The names are in lower case. */
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly body: string;
}

export interface HttpClient {
  /** Sends one request. Every status is a result; only a request without a response rejects. */
  request(request: HttpRequest): Promise<HttpResponse>;
}
