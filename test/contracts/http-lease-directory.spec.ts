import { createServer, IncomingHttpHeaders, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CircuitState } from 'cockatiel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { contextFromHeaders, runInContext } from '../../src/context/request-context';
import { HttpLeaseDirectory, ResilienceSettings } from '../../src/contracts/http-lease-directory';
import { aLease } from '../support/fixtures';

type Answer = { status: number; body?: unknown; delayMs?: number };

const fast: ResilienceSettings = {
  timeoutMs: 100,
  maxRetries: 2,
  initialDelayMs: 1,
  maxDelayMs: 2,
  failuresToOpen: 5,
  halfOpenAfterMs: 60_000,
};
const page = (items: unknown[], total = items.length): Answer => ({ status: 200, body: { items, total } });

describe('cliente de contracts', () => {
  let server: Server;
  let baseUrl: string;
  let answers: Answer[];
  let requests: { url: string; headers: IncomingHttpHeaders }[];

  beforeAll(async () => {
    server = createServer((request, response) => {
      requests.push({ url: request.url!, headers: request.headers });
      const answer = answers.shift() ?? { status: 503 };
      setTimeout(() => {
        response.writeHead(answer.status, { 'Content-Type': 'application/json' });
        response.end(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? {}));
      }, answer.delayMs ?? 0);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  beforeEach(() => {
    answers = [];
    requests = [];
  });

  it('recorre las páginas de contratos activos y propaga las cabeceras de la petición', async () => {
    const [first, second] = [aLease(), aLease()];
    answers = [page([first], 2), page([second], 2)];
    const incoming: Record<string, string> = {
      'x-request-id': 'req-42',
      'x-client': 'admin',
      traceparent: `00-${'c'.repeat(32)}-${'d'.repeat(16)}-01`,
      tracestate: 'techo=1',
      'remote-user': 'admin.demo',
    };

    const leases = await runInContext(
      contextFromHeaders((name) => incoming[name]),
      () => new HttpLeaseDirectory(baseUrl, fast).listActiveLeases(),
    );

    expect(leases).toEqual([first, second]);
    expect(requests.map((request) => request.url)).toEqual([
      '/leases?status=ACTIVE&page=0&size=100',
      '/leases?status=ACTIVE&page=1&size=100',
    ]);
    expect(requests[0].headers).toMatchObject({
      'x-request-id': 'req-42',
      'x-client': 'admin',
      tracestate: 'techo=1',
      'remote-user': 'admin.demo',
    });
    expect(requests[0].headers['traceparent']).toMatch(new RegExp(`^00-${'c'.repeat(32)}-[0-9a-f]{16}-01$`));
    expect(requests[0].headers['traceparent']).not.toBe(incoming['traceparent']);
  });

  it('reintenta fallos transitorios, incluidos los lentos', async () => {
    answers = [{ status: 503 }, { ...page([]), delayMs: 300 }, page([])];

    await expect(new HttpLeaseDirectory(baseUrl, fast).listActiveLeases()).resolves.toEqual([]);
    expect(requests).toHaveLength(3);
  });

  it('no reintenta lo que un reintento no arregla', async () => {
    const directory = new HttpLeaseDirectory(baseUrl, fast);
    for (const answer of [{ status: 404 }, { status: 200, body: 'x' }, page([{ id: 'incompleto' }])]) {
      answers = [answer];
      requests = [];

      await expect(directory.listActiveLeases()).rejects.toMatchObject({ status: 502, code: 'UPSTREAM_ERROR' });
      expect(requests).toHaveLength(1);
    }
  });

  it('abre el circuito tras fallos seguidos y deja de llamar', async () => {
    const states: CircuitState[] = [];
    const directory = new HttpLeaseDirectory(baseUrl, fast, (state) => states.push(state));

    await expect(directory.listActiveLeases()).rejects.toMatchObject({ status: 502 });
    await expect(directory.listActiveLeases()).rejects.toMatchObject({ status: 503 });
    await expect(directory.listActiveLeases()).rejects.toMatchObject({ status: 503 });

    expect(requests).toHaveLength(5);
    expect(states).toEqual([CircuitState.Open]);
  });
});
