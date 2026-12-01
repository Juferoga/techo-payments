import { describe, expect, it } from 'vitest';
import { backgroundContext, currentContext } from '../../src/context/request-context';
import { createEvent } from '../../src/messaging/domain-event';
import { OutboxRelay } from '../../src/messaging/outbox-relay';
import { Metrics } from '../../src/shared/metrics';
import { MutableClock, silentLogger } from '../support/fixtures';
import { InMemoryStore } from '../support/in-memory';

const context = backgroundContext('req-outbox');
const store = async (count: number) => {
  const memory = new InMemoryStore();
  await memory.run(async (unit) => {
    for (let index = 0; index < count; index += 1) {
      unit.outbox.add(createEvent('invoice.issued', { index }, context, new Date()));
    }
  });
  return memory;
};

describe('relevo del outbox', () => {
  it('publica lo pendiente una vez, por lotes, dentro del contexto del evento', async () => {
    const memory = await store(11);
    const seen: string[] = [];
    const relay = new OutboxRelay(
      memory,
      { publish: async () => void seen.push(currentContext().requestId) },
      new MutableClock(),
      silentLogger,
      new Metrics(),
    );

    expect(await relay.step()).toBe(0);
    expect(await relay.step()).toBe(1_000);
    expect(await relay.flush()).toEqual({ published: 0, failed: 0 });
    expect(seen).toEqual(Array(11).fill('req-outbox'));
  });

  it('conserva pendiente lo que falla, lo reintenta con pausa y cuenta ambos resultados', async () => {
    const memory = await store(2);
    const metrics = new Metrics();
    const total = async (name: string) =>
      [...(await metrics.render()).matchAll(new RegExp(`^${name}\\{[^}]*\\} (\\d+)$`, 'gm'))].reduce(
        (sum, [, value]) => sum + Number(value),
        0,
      );
    expect(await metrics.render()).toMatch(/^outbox_published_total\{.*\} 0$/m);
    expect(await metrics.render()).toMatch(/^outbox_failed_total\{.*\} 0$/m);
    let healthy = false;
    const relay = new OutboxRelay(
      memory,
      {
        publish: async (event) => {
          if (!healthy && event.data['index'] === 0) {
            throw new Error('cola caída');
          }
        },
      },
      new MutableClock(),
      silentLogger,
      metrics,
    );

    expect(await relay.step()).toBe(5_000);
    expect(memory.outbox[0]).toMatchObject({ attempts: 1, lastError: 'Error: cola caída' });
    expect(memory.outbox[0].publishedAt).toBeUndefined();
    expect(memory.outbox[1].publishedAt).toBeDefined();
    healthy = true;
    expect(await relay.flush()).toEqual({ published: 1, failed: 0 });
    expect(memory.outbox[0].attempts).toBe(2);
    expect([await total('outbox_published_total'), await total('outbox_failed_total')]).toEqual([2, 1]);
  });
});
