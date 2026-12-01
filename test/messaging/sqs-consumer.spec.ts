import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { currentContext } from '../../src/context/request-context';
import { SqsConsumer } from '../../src/messaging/sqs-consumer';
import { Metrics } from '../../src/shared/metrics';
import { silentLogger } from '../support/fixtures';

const envelope = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    eventId: randomUUID(),
    eventType: 'receipt.generated',
    version: 1,
    occurredAt: '2026-12-01T10:00:00-05:00',
    requestId: 'req-consumer',
    traceparent: `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`,
    source: 'receipts',
    data: {},
    ...overrides,
  });

describe('consumidor de la cola', () => {
  it('borra solo lo que procesa bien y deja el resto para reintento y DLQ', async () => {
    const deleted: string[] = [];
    const handled: string[] = [];
    const messages = [
      { ReceiptHandle: 'ok', Body: envelope() },
      { ReceiptHandle: 'falla', Body: envelope({ data: { fail: true } }) },
      { ReceiptHandle: 'sin-json', Body: 'no es json' },
      { ReceiptHandle: 'sin-sobre', Body: envelope({ eventId: 'no', version: 2 }) },
    ];
    const consumer = new SqsConsumer(
      {
        send: async (command: any) => {
          if (command.input.ReceiptHandle) {
            deleted.push(command.input.ReceiptHandle);
            return {};
          }
          return { Messages: messages };
        },
      },
      'http://queue:9324/000000000000/techo-receipt-results',
      async (event) => {
        if (event.data['fail']) {
          throw new Error('falló');
        }
        const context = currentContext();
        handled.push(`${context.requestId} ${context.traceparent.traceId} ${context.client}`);
        return 'ready';
      },
      silentLogger,
      new Metrics(),
    );

    await consumer.poll();

    expect(deleted).toEqual(['ok']);
    expect(handled).toEqual([`req-consumer ${'a'.repeat(32)} job`]);
  });
});
