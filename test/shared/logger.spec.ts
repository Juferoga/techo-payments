import { describe, expect, it } from 'vitest';
import { backgroundContext, runInContext } from '../../src/context/request-context';
import { createJsonLogger } from '../../src/shared/logger';

describe('registros', () => {
  it('escribe una línea JSON con la correlación de la petición', () => {
    const lines: string[] = [];
    const logger = createJsonLogger((line) => lines.push(line));

    runInContext(backgroundContext('req-log'), () => logger.warn('Algo pasó.', { eventId: '1' }));

    expect(JSON.parse(lines[0])).toMatchObject({
      level: 'warn',
      service: 'payments',
      message: 'Algo pasó.',
      requestId: 'req-log',
      eventId: '1',
    });
  });
});
