import { describe, expect, it } from 'vitest';
import { BackgroundLoop } from '../../src/messaging/background-loop';
import { silentLogger } from '../support/fixtures';

describe('tarea en segundo plano', () => {
  it('sigue después de un fallo y se detiene aunque esté esperando', async () => {
    let runs = 0;
    let reached!: () => void;
    const thirdRun = new Promise<void>((resolve) => (reached = resolve));
    const loop = new BackgroundLoop(
      'prueba',
      async () => {
        runs += 1;
        if (runs === 1) {
          throw new Error('primera vuelta');
        }
        if (runs === 3) {
          reached();
          return 60_000;
        }
        return 0;
      },
      silentLogger,
      1,
    );

    loop.start();
    await thirdRun;
    await loop.stop();

    expect(runs).toBe(3);
  });
});
