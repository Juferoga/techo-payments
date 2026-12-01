import { backgroundContext, runInContext } from '../context/request-context';
import type { TransactionRunner } from '../persistence/unit-of-work';
import type { Clock } from '../shared/clock';
import { describeError } from '../shared/errors';
import type { Logger } from '../shared/logger';
import type { Metrics } from '../shared/metrics';
import type { EventPublisher } from './event-publisher';

export const OUTBOX_BATCH_SIZE = 10;
const IDLE_PAUSE_MS = 1_000;
const FAILURE_PAUSE_MS = 5_000;

export class OutboxRelay {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly publisher: EventPublisher,
    private readonly clock: Clock,
    private readonly logger: Logger,
    private readonly metrics: Metrics,
  ) {}

  flush(): Promise<{ published: number; failed: number }> {
    return this.transactions.run(async (unit) => {
      const result = { published: 0, failed: 0 };
      for (const event of await unit.outbox.lockPending(OUTBOX_BATCH_SIZE)) {
        const context = backgroundContext(event.requestId, event.traceparent);
        await runInContext(context, async () => {
          try {
            await this.publisher.publish(event);
          } catch (error) {
            this.logger.warn('No se pudo publicar un evento.', {
              eventId: event.eventId,
              eventType: event.eventType,
              error: describeError(error),
            });
            this.metrics.outboxFailed(event.eventType);
            result.failed += 1;
            await unit.outbox.markFailed(event.eventId, describeError(error));
            return;
          }
          this.metrics.outboxPublished(event.eventType);
          result.published += 1;
          await unit.outbox.markPublished(event.eventId, this.clock.now());
        });
      }
      return result;
    });
  }

  async step(): Promise<number> {
    const { published, failed } = await this.flush();
    if (failed > 0) {
      return FAILURE_PAUSE_MS;
    }
    return published === OUTBOX_BATCH_SIZE ? 0 : IDLE_PAUSE_MS;
  }
}
