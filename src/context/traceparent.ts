import { randomBytes } from 'node:crypto';

export interface Traceparent {
  traceId: string;
  parentId: string;
  flags: number;
}

const PATTERN = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})(-.*)?$/;
const SAMPLED_FLAG = 0x01;

export function parseTraceparent(value: string | undefined): Traceparent | undefined {
  const match = value ? PATTERN.exec(value) : null;
  if (!match) {
    return undefined;
  }
  const [, version, traceId, parentId, flags, rest] = match;
  const isZero = (id: string) => /^0+$/.test(id);
  if (version === 'ff' || (version === '00' && rest !== undefined) || isZero(traceId) || isZero(parentId)) {
    return undefined;
  }
  return { traceId, parentId, flags: Number.parseInt(flags, 16) & SAMPLED_FLAG };
}

export function generateTraceparent(): Traceparent {
  return { traceId: randomBytes(16).toString('hex'), parentId: randomBytes(8).toString('hex'), flags: 0 };
}

export function childOf(parent: Traceparent): Traceparent {
  return { ...parent, parentId: randomBytes(8).toString('hex') };
}

export function formatTraceparent({ traceId, parentId, flags }: Traceparent): string {
  return `00-${traceId}-${parentId}-${flags.toString(16).padStart(2, '0')}`;
}
