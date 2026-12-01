import { describe, expect, it } from 'vitest';
import { contextFromHeaders, outboundHeaders } from '../../src/context/request-context';
import { formatTraceparent, parseTraceparent } from '../../src/context/traceparent';

const traceId = 'a'.repeat(32);
const parentId = 'b'.repeat(16);
const from = (headers: Record<string, string>) => contextFromHeaders((name) => headers[name]);

describe('contexto de la petición', () => {
  it.each([
    undefined,
    'basura',
    `ff-${traceId}-${parentId}-01`,
    `00-${'0'.repeat(32)}-${parentId}-01`,
    `00-${traceId}-${'0'.repeat(16)}-01`,
    `00-${traceId}-${parentId}-01-extra`,
    `00-${traceId.toUpperCase()}-${parentId}-01`,
  ])('descarta el traceparent %s', (value) => {
    expect(parseTraceparent(value)).toBeUndefined();
  });

  it('lee una versión futura y la reescribe como 00 dejando solo el muestreo', () => {
    expect(formatTraceparent(parseTraceparent(`01-${traceId}-${parentId}-ff-mas`)!)).toBe(
      `00-${traceId}-${parentId}-01`,
    );
  });

  it('genera lo que falta o no cumple', () => {
    const context = from({ 'x-request-id': 'con espacios', 'x-client': 'otro', tracestate: 'a=1' });

    expect(context.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(context.traceparent.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect([context.client, context.tracestate, context.remoteUser]).toEqual([undefined, undefined, undefined]);
    expect(Object.keys(outboundHeaders(context))).toEqual(['X-Request-Id', 'traceparent']);
  });

  it.each(['a=1,a=2', 'sin-valor', `a=${'x'.repeat(600)}`])('descarta entero el tracestate no válido %#', (value) => {
    expect(from({ traceparent: `00-${traceId}-${parentId}-00`, tracestate: value }).tracestate).toBeUndefined();
  });
});
