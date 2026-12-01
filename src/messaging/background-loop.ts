import { setTimeout as delay } from 'node:timers/promises';
import { describeError } from '../shared/errors';
import type { Logger } from '../shared/logger';

export class BackgroundLoop {
  private controller?: AbortController;
  private running?: Promise<void>;

  constructor(
    private readonly name: string,
    private readonly step: (signal: AbortSignal) => Promise<number>,
    private readonly logger: Logger,
    private readonly failurePauseMs = 2_000,
  ) {}

  start(): void {
    this.controller = new AbortController();
    this.running = this.run(this.controller.signal);
  }

  async stop(): Promise<void> {
    this.controller?.abort();
    await this.running;
  }

  private async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      let pauseMs: number;
      try {
        pauseMs = await this.step(signal);
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        this.logger.error(`Falló una vuelta de ${this.name}.`, { error: describeError(error) });
        pauseMs = this.failurePauseMs;
      }
      await delay(pauseMs, undefined, { signal }).catch(() => undefined);
    }
  }
}
