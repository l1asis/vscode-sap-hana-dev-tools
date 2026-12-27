/** An HTTP client on the modules of Node.js (`docs/specs/connectivity/live-access.md` §1.1). */
import * as http from 'node:http';
import * as https from 'node:https';
import * as tls from 'node:tls';
import { HttpTimeoutError, type HttpClient } from './http';

const TIMEOUT = 30_000;

export interface HttpClientOptions {
  /** Address of the server: `http:` or `https:`, with an optional base path. */
  readonly url: string;
  readonly user: string;
  readonly password: string;
  /** A certificate authority in PEM format, in addition to those of Node.js. */
  readonly ca?: string;
  /** `false` accepts any certificate. */
  readonly validateCertificate?: boolean;
  /** The host name that the certificate has to hold, when it is not the one of the address. */
  readonly certificateHost?: string;
  /** Milliseconds without data from the server before a request fails. */
  readonly timeout?: number;
}

export function createHttpClient(options: HttpClientOptions): HttpClient {
  const base = new URL(options.url);
  if (base.protocol !== 'http:' && base.protocol !== 'https:') throw new Error('The address must start with http:// or https://.');
  if (base.username || base.password) throw new Error('The address must not contain a user or password.');
  const secure = base.protocol === 'https:';
  const basePath = base.pathname.replace(/\/+$/, '');
  const authorization = `Basic ${Buffer.from(`${options.user}:${options.password}`, 'utf8').toString('base64')}`;
  const tlsOptions: https.RequestOptions = secure
    ? {
        rejectUnauthorized: options.validateCertificate !== false,
        ...(options.ca === undefined ? {} : { ca: [...tls.rootCertificates, options.ca] }),
        ...(options.certificateHost === undefined ? {} : { servername: options.certificateHost }),
      }
    : {};

  return {
    request: ({ method, path, headers, body, signal, timeout = options.timeout ?? TIMEOUT }) =>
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
              ...(body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) }),
            },
            signal,
            ...tlsOptions,
          },
          (response) => {
            const chunks: Buffer[] = [];
            response.on('data', (chunk: Buffer) => {
              timer.refresh();
              chunks.push(chunk);
            });
            response.on('error', fail);
            response.on('end', () => {
              clearTimeout(timer);
              resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) });
            });
          },
        );
        const timer = setTimeout(() => request.destroy(new HttpTimeoutError(timeout)), timeout);
        const fail = (error: Error): void => {
          clearTimeout(timer);
          reject(error);
        };
        request.on('error', fail);
        request.end(body);
      }),
  };
}
