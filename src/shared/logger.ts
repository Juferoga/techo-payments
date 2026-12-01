import { activeContext } from '../context/request-context';

export type LogLevel = 'info' | 'warn' | 'error';

export interface Logger {
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

export function createJsonLogger(
  write: (line: string) => void = (line) => void process.stdout.write(line),
): Logger {
  const log = (level: LogLevel) => (message: string, fields?: Record<string, unknown>) => {
    const context = activeContext();
    write(
      `${JSON.stringify({
        time: new Date().toISOString(),
        level,
        service: 'payments',
        message,
        requestId: context?.requestId,
        traceId: context?.traceparent.traceId,
        ...fields,
      })}\n`,
    );
  };
  return { info: log('info'), warn: log('warn'), error: log('error') };
}
