/** An HTTP client on the modules of Node.js (`docs/specs/connectivity/live-access.md` §1.1). */
import * as http from 'node:http';
import * as https from 'node:https';
import * as tls from 'node:tls';
import type { HttpClient } from './http';

const TIMEOUT = 30_000;

export interface HttpClientOptions {
  /** Address of the server: `http:` or `https:`, with an optional base path. */
  readonly url: string;
  readonly user: string;
  readonly password: string;
  /** A certificate authority in PEM format, in addition to those of Node.js. */
  readonly ca?: string;
  /** Milliseconds without a response before a request fails. */
  readonly timeout?: number;
}

export function createHttpClient(options: HttpClientOptions): HttpClient {
  const base = new URL(options.url);
  if (base.protocol !== 'http:' && base.protocol !== 'https:') throw new Error('The address must start with http:// or https://.');
  if (base.username || base.password) throw new Error('The address must not contain a user or password.');
  const secure = base.protocol === 'https:';
  const basePath = base.pathname.replace(/\/+$/, '');
  const authorization = `Basic ${Buffer.from(`${options.user}:${options.password}`, 'utf8').toString('base64')}`;
  const timeout = options.timeout ?? TIMEOUT;

  return {
    request: ({ method, path, headers, body }) =>
      new Promise((resolve, reject) => {
        // the host always comes from the address of the client, so the credentials reach no other server
        if (!path.startsWith('/')) throw new Error('The path must start with a slash.');
        const request = (secure ? https : http).request(
          {
            protocol: base.protocol,
            hostname: base.hostname.replace(/^\[|\]$/g, ''),
            port: base.port || undefined,
            method,
            path: basePath + path,
            headers: {
              ...headers,
              authorization,
              ...(body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body, 'utf8')) }),
            },
            ...(secure && options.ca !== undefined ? { ca: [...tls.rootCertificates, options.ca] } : {}),
          },
          (response) => {
            let text = '';
            response.setEncoding('utf8');
            response.on('data', (chunk: string) => (text += chunk));
            response.on('error', fail);
            response.on('end', () => {
              clearTimeout(timer);
              resolve({ status: response.statusCode ?? 0, headers: response.headers, body: text });
            });
          },
        );
        const timer = setTimeout(() => request.destroy(new Error(`No response within ${timeout / 1000} seconds.`)), timeout);
        const fail = (error: Error): void => {
          clearTimeout(timer);
          reject(error);
        };
        request.on('error', fail);
        request.end(body);
      }),
  };
}
