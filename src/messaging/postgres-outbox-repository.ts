import type { ChangeTracker } from '../persistence/change-tracker';
import { placeholders, SqlClient } from '../persistence/sql-client';
import { toBogotaDateTime } from '../shared/bogota-time';
import { EVENT_SOURCE, EventEnvelope } from './domain-event';
import type { OutboxRepository } from './outbox-repository';

const toEnvelope = (row: any): EventEnvelope => ({
  eventId: row.event_id,
  eventType: row.event_type,
  version: row.version,
  occurredAt: toBogotaDateTime(row.occurred_at),
  requestId: row.request_id,
  traceparent: row.traceparent,
  source: EVENT_SOURCE,
  data: row.payload,
});

export class PostgresOutboxRepository implements OutboxRepository {
  constructor(
    private readonly client: SqlClient,
    private readonly changes: ChangeTracker,
  ) {}

  add(event: EventEnvelope): void {
    this.changes.registerNew(event, async (client) => {
      await client.query(
        `INSERT INTO outbox_events (event_id, event_type, version, occurred_at, request_id, traceparent,
         payload) VALUES (${placeholders(7)})`,
        [
          event.eventId,
          event.eventType,
          event.version,
          event.occurredAt,
          event.requestId,
          event.traceparent,
          JSON.stringify(event.data),
        ],
      );
    });
  }

  async lockPending(limit: number): Promise<EventEnvelope[]> {
    const { rows } = await this.client.query(
      `SELECT event_id, event_type, version, occurred_at, request_id, traceparent, payload
       FROM outbox_events WHERE published_at IS NULL ORDER BY occurred_at
       LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    return rows.map(toEnvelope);
  }

  async markPublished(eventId: string, publishedAt: Date): Promise<void> {
    await this.client.query(
      `UPDATE outbox_events SET published_at = $2, attempts = attempts + 1, last_error = NULL
       WHERE event_id = $1`,
      [eventId, publishedAt],
    );
  }

  async markFailed(eventId: string, reason: string): Promise<void> {
    await this.client.query(
      'UPDATE outbox_events SET attempts = attempts + 1, last_error = $2 WHERE event_id = $1',
      [eventId, reason.slice(0, 500)],
    );
  }
}
