import type { SqlClient } from '../persistence/sql-client';
import type { ProcessedEventRepository } from './processed-event-repository';

export class PostgresProcessedEventRepository implements ProcessedEventRepository {
  constructor(private readonly client: SqlClient) {}

  async claim(eventId: string, processedAt: Date): Promise<boolean> {
    const { rowCount } = await this.client.query(
      `INSERT INTO processed_events (event_id, processed_at) VALUES ($1, $2)
       ON CONFLICT (event_id) DO NOTHING`,
      [eventId, processedAt],
    );
    return rowCount === 1;
  }
}
