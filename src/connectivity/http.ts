/** The HTTP access that the live features share (`docs/specs/connectivity/live-access.md` §1). */

export interface HttpRequest {
  readonly method: 'GET' | 'HEAD' | 'PUT' | 'POST' | 'DELETE';
  /** Path and query on the server of the client, with a leading `/`. */
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** A text is sent as UTF-8. */
  readonly body?: string | Uint8Array;
  readonly signal?: AbortSignal;
  /** Milliseconds without data from the server before the request fails, instead of those of the client. */
  readonly timeout?: number;
}

export interface HttpResponse {
  readonly status: number;
  /** The names are in lower case. */
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly body: Buffer;
}

export interface HttpClient {
  /** Sends one request. Every status is a result; only a request without a response rejects. */
  request(request: HttpRequest): Promise<HttpResponse>;
}

/** The server sent nothing in time. */
export class HttpTimeoutError extends Error {
  constructor(milliseconds: number) {
    super(`No response within ${milliseconds / 1000} seconds.`);
    this.name = 'HttpTimeoutError';
  }
}
