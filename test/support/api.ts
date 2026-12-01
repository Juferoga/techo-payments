import { randomUUID } from 'node:crypto';
import { createApplication } from '../../src/application';
import type { Lease } from '../../src/contracts/lease-directory';
import type { Logger } from '../../src/shared/logger';
import { Metrics } from '../../src/shared/metrics';
import { MutableClock, silentLogger } from './fixtures';
import { InMemoryStore } from './in-memory';

export async function startApi(logger: Logger = silentLogger) {
  const store = new InMemoryStore();
  const clock = new MutableClock();
  const directory: { leases: Lease[]; failure?: Error } = { leases: [] };
  const application = await createApplication({
    transactions: store,
    clock,
    logger,
    metrics: new Metrics(),
    leases: {
      listActiveLeases: async () => {
        if (directory.failure) {
          throw directory.failure;
        }
        return directory.leases;
      },
    },
    receiptLinks: { downloadUrl: async (receipt) => `https://files.techo.test/${receipt.objectKey}` },
  });
  await application.listen(0, '127.0.0.1');
  const baseUrl = await application.getUrl();

  const call = async (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
    });
    const raw = await response.text();
    const isJson = response.headers.get('content-type')?.includes('json');
    return { status: response.status, headers: response.headers, body: isJson ? JSON.parse(raw) : raw };
  };

  const pay = (invoiceId: string, amount: number, key: string = randomUUID()) =>
    call(
      'POST',
      '/payments',
      { invoiceId, amount, method: 'SIMULATED_TRANSFER' },
      { 'Idempotency-Key': key },
    );

  return { store, clock, directory, call, pay, close: () => application.close() };
}

export type Api = Awaited<ReturnType<typeof startApi>>;
