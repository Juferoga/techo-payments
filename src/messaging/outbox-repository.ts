import type { EventEnvelope } from './domain-event';

export interface OutboxRepository {
  add(event: EventEnvelope): void;
  lockPending(limit: number): Promise<EventEnvelope[]>;
  markPublished(eventId: string, publishedAt: Date): Promise<void>;
  markFailed(eventId: string, reason: string): Promise<void>;
}
