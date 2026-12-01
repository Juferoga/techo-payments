import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createJsonLogger } from '../../src/shared/logger';
import { Api, startApi } from '../support/api';

describe('capa HTTP', () => {
  let api: Api;
  const lines: string[] = [];
  const requestLines = () =>
    lines.map((line) => JSON.parse(line)).filter((line) => line.message === 'Petición atendida.');

  beforeAll(async () => {
    api = await startApi(createJsonLogger((line) => lines.push(line)));
  });
  afterAll(() => api.close());

  it('expone salud y métricas en formato Prometheus', async () => {
    const health = await api.call('GET', '/health');
    await api.call('GET', '/invoices');
    const metrics = await api.call('GET', '/metrics');

    expect(health).toMatchObject({ status: 200, body: { status: 'UP' } });
    expect(metrics.headers.get('content-type')).toContain('text/plain');
    expect(metrics.body).toMatch(/http_server_requests_seconds_count\{[^}]*route="\/invoices",status="200"\} \d/);
  });

  it('registra una línea JSON por petición, con la plantilla de la ruta y sin datos personales', async () => {
    await vi.waitFor(() => expect(requestLines().length).toBeGreaterThan(0));
    lines.length = 0;
    const headers = { 'X-Request-Id': 'req-line', 'Remote-User': 'admin.demo', 'X-Client': 'admin' };

    await api.call('GET', '/health');
    await api.call('GET', '/health/', undefined, headers);
    await api.call('GET', '/metrics');
    await api.call('GET', '/balances/inquilino.demo?x=secreto', undefined, headers);

    await vi.waitFor(() => expect(requestLines()).toHaveLength(1));
    expect(lines).toHaveLength(1);
    expect(requestLines()[0]).toEqual({
      time: expect.any(String),
      level: 'info',
      service: 'payments',
      message: 'Petición atendida.',
      requestId: 'req-line',
      traceId: expect.stringMatching(/^[0-9a-f]{32}$/),
      method: 'GET',
      route: '/balances/:tenantUserId',
      status: 200,
      durationMs: expect.any(Number),
    });
    expect(lines[0]).not.toMatch(/inquilino|admin|secreto/);
  });

  it.each(['GET', 'POST', 'PUT', 'DELETE'])('responde 404 problem+json a %s /error', async (method) => {
    lines.length = 0;

    const response = await api.call(method, '/error');

    expect(response).toMatchObject({ status: 404, body: { code: 'NOT_FOUND', instance: '/error' } });
    expect(response.headers.get('content-type')).toContain('application/problem+json');
    await vi.waitFor(() => expect(requestLines()).toHaveLength(1));
    expect(requestLines()[0]).toMatchObject({ method, route: 'unmatched', status: 404 });
  });

  it('devuelve X-Request-Id y reemplaza el que no cumple', async () => {
    const kept = await api.call('GET', '/health', undefined, { 'X-Request-Id': 'abc-123' });
    const replaced = await api.call('GET', '/health', undefined, { 'X-Request-Id': 'a b' });

    expect(kept.headers.get('x-request-id')).toBe('abc-123');
    expect(replaced.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each([
    ['GET', '/no-existe', undefined, 404, 'NOT_FOUND'],
    ['POST', '/invoices/generation', '{"period":', 400, 'VALIDATION_ERROR'],
    ['POST', '/invoices/generation', '[]', 400, 'VALIDATION_ERROR'],
    ['POST', '/invoices/generation', `{"period":"${'x'.repeat(200_000)}"}`, 413, 'PAYLOAD_TOO_LARGE'],
    ['GET', '/invoices/abc', undefined, 400, 'VALIDATION_ERROR'],
  ])('responde problem+json en %s %s (%#)', async (method, path, body, status, code) => {
    const response = await api.call(method, path, body, { 'X-Request-Id': 'req-problem' });

    expect(response.status).toBe(status);
    expect(response.headers.get('content-type')).toContain('application/problem+json');
    expect(response.body).toEqual({
      type: 'about:blank',
      title: expect.any(String),
      status,
      detail: expect.any(String),
      instance: path,
      code,
      requestId: 'req-problem',
      errors: expect.any(Array),
    });
  });

  it('no filtra detalles de un fallo inesperado', async () => {
    api.directory.failure = new Error('clave secreta en la base');

    const response = await api.call('POST', '/invoices/generation', { period: '2026-12' });

    expect(response).toMatchObject({ status: 500, body: { code: 'INTERNAL_ERROR' } });
    expect(JSON.stringify(response.body)).not.toContain('secreta');
  });
});
