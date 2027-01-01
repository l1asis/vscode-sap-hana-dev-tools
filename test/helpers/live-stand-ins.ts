/**
 * Stand-ins for the access to a SAP HANA system (`docs/specs/connectivity/live-access.md` §7).
 *
 * The replies are written for this project: no text, host or user of a real system.
 */
import assert from 'node:assert/strict';
import type { HttpClient, HttpRequest, HttpResponse } from '../../src/connectivity/http';
import type { LastingSession, SqlCallResult, SqlRow } from '../../src/connectivity/sql';

export interface SqlReply {
  readonly match: RegExp;
  readonly rows?: readonly SqlRow[];
  readonly result?: SqlCallResult;
  readonly error?: Error;
}

export interface StandInSql extends LastingSession {
  /** Every statement in the order of the calls. */
  readonly statements: readonly string[];
  readonly closed: boolean;
}

/** Answers a statement with the first reply whose pattern fits. A statement without a reply rejects. */
export function standInSql(replies: readonly SqlReply[]): StandInSql {
  const statements: string[] = [];
  let closed = false;
  const reply = async <K extends 'rows' | 'result'>(sql: string, kind: K): Promise<NonNullable<SqlReply[K]>> => {
    if (closed) throw new Error('The connection is closed.');
    statements.push(sql);
    const found = replies.find((r) => r.match.test(sql));
    if (found?.error) throw found.error;
    const value = found?.[kind];
    if (value === undefined) throw new Error(`The stand-in has no ${kind} for: ${sql}`);
    return value as NonNullable<SqlReply[K]>;
  };
  return {
    statements,
    get closed() {
      return closed;
    },
    query: (sql) => reply(sql, 'rows'),
    call: (sql) => reply(sql, 'result'),
    execute: async (sql) => assert.fail(`the readers leave no result open: ${sql}`),
    prepare: async (sql) => assert.fail(`the readers send no batch: ${sql}`),
    setAutoCommit: () => assert.fail('the readers change nothing'),
    hasChanges: false,
    busy: false,
    onEnd: () => undefined,
    close: async () => {
      closed = true;
    },
  };
}

export interface HttpReply extends Partial<Omit<HttpResponse, 'body'>> {
  readonly body?: string;
  readonly method?: HttpRequest['method'];
  readonly path: string;
}

export interface StandInHttp extends HttpClient {
  readonly requests: readonly HttpRequest[];
}

/** Answers a request with the first reply for its method (`GET` by default) and path. A request without a reply rejects. */
export function standInHttp(replies: readonly HttpReply[]): StandInHttp {
  const requests: HttpRequest[] = [];
  return {
    requests,
    request: async (request) => {
      requests.push(request);
      const found = replies.find((r) => (r.method ?? 'GET') === request.method && r.path === request.path);
      if (!found) throw new Error(`The stand-in has no reply for: ${request.method} ${request.path}`);
      return { status: found.status ?? 200, headers: found.headers ?? {}, body: Buffer.from(found.body ?? '') };
    },
  };
}
