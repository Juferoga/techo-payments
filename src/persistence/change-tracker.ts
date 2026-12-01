import type { SqlClient } from './sql-client';

export type Write = (client: SqlClient) => Promise<void>;

export class ChangeTracker {
  private readonly tracked = new Set<object>();
  private writes: Write[] = [];

  registerNew(target: object, write: Write): void {
    this.track(target, write);
  }

  registerDirty(target: object, write: Write): void {
    if (!this.tracked.has(target)) {
      this.track(target, write);
    }
  }

  async flush(client: SqlClient): Promise<void> {
    const pending = this.writes;
    this.writes = [];
    this.tracked.clear();
    for (const write of pending) {
      await write(client);
    }
  }

  private track(target: object, write: Write): void {
    this.tracked.add(target);
    this.writes.push(write);
  }
}
