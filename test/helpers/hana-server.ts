/**
 * A server on this computer that speaks as much of the SQL protocol as a refused login needs, to test the real driver
 * without a system (`docs/specs/connectivity/connections.md` §3.4).
 */
import * as net from 'node:net';
import * as tls from 'node:tls';
import type { TestCertificate } from './certificates';

export interface HanaServer {
  readonly port: number;
  /** The number of login requests of all connections. */
  readonly logins: number;
  /** Resolves when no connection is open. */
  idle(): Promise<void>;
  close(): Promise<void>;
}

/** The packet of a database error. */
function errorPacket(code: number, message: string): Buffer {
  const text = Buffer.from(message);
  const error = Buffer.alloc(18 + Math.ceil(text.length / 8) * 8);
  error.writeInt32LE(code, 0);
  error.writeInt32LE(text.length, 8);
  error.writeInt8(1, 12); // an error, not a warning
  error.write('HY000', 13, 'ascii');
  text.copy(error, 18);
  const part = Buffer.alloc(16);
  part.writeInt8(6, 0); // the kind "error"
  part.writeInt16LE(1, 2);
  part.writeInt32LE(error.length, 8);
  const segment = Buffer.alloc(24);
  segment.writeInt32LE(24 + 16 + error.length, 0);
  segment.writeInt16LE(1, 8);
  segment.writeInt16LE(1, 10);
  segment.writeInt8(5, 12); // the kind "error"
  const payload = Buffer.concat([segment, part, error]);
  const header = Buffer.alloc(32);
  header.writeUInt32LE(payload.length, 12);
  header.writeUInt32LE(payload.length, 16);
  header.writeUInt16LE(1, 20);
  return Buffer.concat([header, payload]);
}

export interface HanaServerOptions {
  /** With TLS and this certificate. */
  readonly certificate?: TestCertificate;
  /** The answer to a login; without it the server stays silent after the first packet. */
  readonly refusal?: { readonly code: number; readonly message: string };
  /** Accepts the connection and never answers. */
  readonly silent?: boolean;
}

export async function hanaServer({ certificate, refusal, silent }: HanaServerOptions): Promise<HanaServer> {
  let logins = 0;
  const open = new Set<net.Socket>();
  const waiting: (() => void)[] = [];
  const speak = (socket: net.Socket): void => {
    let greeted = false;
    socket.on('error', () => undefined);
    socket.on('data', () => {
      if (silent) return;
      if (!greeted) {
        greeted = true;
        socket.write(Buffer.from([2, 0, 0, 4, 1, 0, 0, 0]));
        return;
      }
      logins++;
      if (refusal) socket.write(errorPacket(refusal.code, refusal.message));
    });
  };
  const server = certificate ? tls.createServer(certificate, speak) : net.createServer(speak);
  server.on('tlsClientError', () => undefined);
  server.on('connection', (socket: net.Socket) => {
    open.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => {
      open.delete(socket);
      if (open.size === 0) waiting.splice(0).forEach((done) => done());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as net.AddressInfo).port,
    get logins() {
      return logins;
    },
    idle: () => (open.size === 0 ? Promise.resolve() : new Promise((resolve) => waiting.push(resolve))),
    close: () => {
      for (const socket of open) socket.destroy();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
