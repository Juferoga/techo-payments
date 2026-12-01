import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createEvent, parseEnvelope, PUBLISHED_EVENT_TYPES } from '../../src/messaging/domain-event';
import { SnsEventPublisher, SqsRoutesEventPublisher } from '../../src/messaging/event-publisher';
import { backgroundContext } from '../../src/context/request-context';

const routes = JSON.parse(readFileSync('config/event-routes.json', 'utf8'));
const queueUrls = ['techo-notification-events', 'techo-receipt-requests'].map(
  (name) => `http://queue:9324/000000000000/${name}`,
);
const recorder = () => {
  const inputs: any[] = [];
  return { inputs, send: async (command: { input: unknown }) => void inputs.push(command.input) };
};
const context = backgroundContext('req-7', `00-${'1'.repeat(32)}-${'2'.repeat(16)}-01`);

describe('publicadores de eventos', () => {
  it('con sqs-routes envía cada evento a la cola de la tabla de rutas', async () => {
    const client = recorder();
    const publisher = new SqsRoutesEventPublisher(client, routes, queueUrls);

    for (const eventType of PUBLISHED_EVENT_TYPES) {
      await publisher.publish(createEvent(eventType, { a: 1 }, context, new Date()));
    }

    expect(client.inputs.map((input) => input.QueueUrl.split('/').pop())).toEqual([
      'techo-notification-events',
      'techo-notification-events',
      'techo-notification-events',
      'techo-receipt-requests',
      'techo-notification-events',
    ]);
    expect(client.inputs[0].MessageAttributes).toEqual({
      eventType: { DataType: 'String', StringValue: 'invoice.issued' },
    });
  });

  it('el sobre publicado cumple el contrato y conserva la traza de la petición', async () => {
    const client = recorder();
    const event = createEvent('receipt.ready', { a: 1 }, context, new Date('2026-12-01T15:00:00Z'));

    await new SqsRoutesEventPublisher(client, routes, queueUrls).publish(event);
    const envelope = parseEnvelope(client.inputs[0].MessageBody);

    expect(envelope).toMatchObject({ source: 'payments', version: 1, requestId: 'req-7' });
    expect(envelope.occurredAt).toBe('2026-12-01T10:00:00.000-05:00');
    expect(envelope.traceparent).toMatch(new RegExp(`^00-${'1'.repeat(32)}-(?!${'2'.repeat(16)})[0-9a-f]{16}-01$`));
  });

  it('falla al arrancar si falta la URL de una cola enrutada', () => {
    expect(() => new SqsRoutesEventPublisher(recorder(), routes, [queueUrls[0]])).toThrow('techo-receipt-requests');
    expect(() => new SqsRoutesEventPublisher(recorder(), {}, queueUrls)).toThrow('invoice.issued');
  });

  it('con sns publica en el tema con el atributo eventType', async () => {
    const client = recorder();
    const event = createEvent('payment.registered', {}, context, new Date());

    await new SnsEventPublisher(client, 'arn:aws:sns:us-east-1:000000000000:techo-domain-events').publish(event);

    expect(client.inputs[0]).toEqual({
      TopicArn: 'arn:aws:sns:us-east-1:000000000000:techo-domain-events',
      Message: JSON.stringify(event),
      MessageAttributes: { eventType: { DataType: 'String', StringValue: 'payment.registered' } },
    });
  });
});
