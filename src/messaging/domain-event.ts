import { randomUUID } from 'node:crypto';
import { isValidRequestId, RequestContext } from '../context/request-context';
import { childOf, formatTraceparent, parseTraceparent } from '../context/traceparent';
import { toBogotaDateTime } from '../shared/bogota-time';
import { uuid } from '../shared/validation';

export const EVENT_SOURCE = 'payments';

export const PUBLISHED_EVENT_TYPES = [
  'invoice.issued',
  'invoice.overdue',
  'payment.registered',
  'receipt.requested',
  'receipt.ready',
] as const;

export type PublishedEventType = (typeof PUBLISHED_EVENT_TYPES)[number];

export interface EventEnvelope {
  eventId: string;
  eventType: string;
  version: number;
  occurredAt: string;
  requestId: string;
  traceparent: string;
  source: string;
  data: Record<string, unknown>;
}

export class InvalidMessageError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'InvalidMessageError';
  }
}

export function createEvent(
  eventType: PublishedEventType,
  data: Record<string, unknown>,
  context: RequestContext,
  occurredAt: Date,
): EventEnvelope {
  return {
    eventId: randomUUID(),
    eventType,
    version: 1,
    occurredAt: toBogotaDateTime(occurredAt),
    requestId: context.requestId,
    traceparent: formatTraceparent(childOf(context.traceparent)),
    source: EVENT_SOURCE,
    data,
  };
}

const EVENT_TYPE_PATTERN = /^[a-z]+(-[a-z]+)*(\.[a-z]+(-[a-z]+)*)+$/;
const ZONED_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export function parseEnvelope(body: string | undefined): EventEnvelope {
  let candidate: Partial<Record<keyof EventEnvelope, unknown>>;
  try {
    candidate = JSON.parse(body ?? '') ?? {};
  } catch {
    throw new InvalidMessageError('El mensaje no es JSON.');
  }
  const { eventId, eventType, version, occurredAt, requestId, traceparent, source, data } = candidate;
  const checks: Record<keyof EventEnvelope, boolean> = {
    eventId: 'value' in uuid(eventId),
    eventType: typeof eventType === 'string' && EVENT_TYPE_PATTERN.test(eventType),
    version: version === 1,
    occurredAt: typeof occurredAt === 'string' && ZONED_DATE_TIME.test(occurredAt),
    requestId: typeof requestId === 'string' && isValidRequestId(requestId),
    traceparent: typeof traceparent === 'string' && parseTraceparent(traceparent) !== undefined,
    source: typeof source === 'string' && source.length > 0,
    data: typeof data === 'object' && data !== null && !Array.isArray(data),
  };
  const wrong = Object.entries(checks)
    .filter(([, ok]) => !ok)
    .map(([field]) => field);
  if (wrong.length > 0) {
    throw new InvalidMessageError(`El sobre tiene campos no válidos: ${wrong.join(', ')}.`);
  }
  return candidate as EventEnvelope;
}
