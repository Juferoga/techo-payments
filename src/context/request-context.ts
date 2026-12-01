import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { childOf, formatTraceparent, generateTraceparent, parseTraceparent, Traceparent } from './traceparent';

export interface RequestContext {
  requestId: string;
  traceparent: Traceparent;
  tracestate?: string;
  client?: string;
  remoteUser?: string;
}

export type HeaderSource = (name: string) => string | undefined;

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const TRACESTATE_MEMBER = /^([a-z0-9][a-z0-9_\-*/@]{0,255})=[\x20-\x2b\x2d-\x3c\x3e-\x7e]{0,255}[\x21-\x2b\x2d-\x3c\x3e-\x7e]$/;
const CLIENTS = new Set(['web', 'admin', 'bot', 'job']);
const REMOTE_USER_PATTERN = /^[\x21-\x2b\x2d-\x7e]{1,128}$/;

export const isValidRequestId = (value: string | undefined): value is string =>
  value !== undefined && REQUEST_ID_PATTERN.test(value);

function validTracestate(value: string | undefined): string | undefined {
  if (!value || value.length > 512) {
    return undefined;
  }
  const members = value
    .split(',')
    .map((member) => member.trim())
    .filter((member) => member.length > 0);
  const keys = new Set(members.map((member) => TRACESTATE_MEMBER.exec(member)?.[1]));
  const allValid = members.every((member) => TRACESTATE_MEMBER.test(member));
  return allValid && keys.size === members.length && members.length > 0 && members.length <= 32
    ? members.join(',')
    : undefined;
}

export function contextFromHeaders(header: HeaderSource): RequestContext {
  const requestId = header('x-request-id');
  const traceparent = parseTraceparent(header('traceparent'));
  const client = header('x-client');
  const remoteUser = header('remote-user');
  return {
    requestId: isValidRequestId(requestId) ? requestId : randomUUID(),
    traceparent: traceparent ?? generateTraceparent(),
    tracestate: traceparent ? validTracestate(header('tracestate')) : undefined,
    client: client && CLIENTS.has(client) ? client : undefined,
    remoteUser: remoteUser && REMOTE_USER_PATTERN.test(remoteUser) ? remoteUser : undefined,
  };
}

export function backgroundContext(requestId?: string, traceparent?: string): RequestContext {
  return {
    requestId: isValidRequestId(requestId) ? requestId : randomUUID(),
    traceparent: parseTraceparent(traceparent) ?? generateTraceparent(),
    client: 'job',
  };
}

export function outboundHeaders(context: RequestContext): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Request-Id': context.requestId,
    traceparent: formatTraceparent(childOf(context.traceparent)),
  };
  if (context.tracestate) {
    headers['tracestate'] = context.tracestate;
  }
  if (context.client) {
    headers['X-Client'] = context.client;
  }
  if (context.remoteUser) {
    headers['Remote-User'] = context.remoteUser;
  }
  return headers;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const runInContext = <T>(context: RequestContext, work: () => T): T => storage.run(context, work);

export const activeContext = (): RequestContext | undefined => storage.getStore();

export const currentContext = (): RequestContext => storage.getStore() ?? backgroundContext();
