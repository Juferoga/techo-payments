import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { UpstreamError } from '../../src/shared/errors';
import { Api, startApi } from '../support/api';
import { aLease } from '../support/fixtures';

describe('API de cuentas de cobro, saldos y tasas', () => {
  let api: Api;

  beforeAll(async () => {
    api = await startApi();
  });
  afterAll(() => api.close());
  beforeEach(() => {
    api.store.invoices.clear();
    api.store.rates.clear();
    api.store.outbox.length = 0;
    api.directory.failure = undefined;
    api.directory.leases = [];
    api.clock.set('2026-12-01T15:00:00Z');
  });

  const generate = async (period = '2026-12') =>
    api.call('POST', '/invoices/generation', { period });

  it('genera una cuenta por contrato vigente y no duplica al repetir', async () => {
    api.directory.leases = [
      aLease(),
      aLease({ startDate: '2027-01-01' }),
      aLease({ endDate: '2026-11-30' }),
    ];

    const first = await generate();
    const second = await generate();

    expect(first).toMatchObject({ status: 200, body: { created: 1, skipped: 2 } });
    expect(second.body).toEqual({ created: 0, skipped: 3 });
    expect(api.store.events('invoice.issued')).toHaveLength(1);
    expect(api.store.events('invoice.issued')[0].data).toMatchObject({
      period: '2026-12',
      totalAmount: 900_000,
      dueDate: '2026-12-05',
      tenantUserId: 'inquilino.demo',
    });
  });

  it('responde el error de contracts sin crear nada', async () => {
    api.directory.failure = new UpstreamError(503, 'Sin contratos.');

    const response = await generate();

    expect(response).toMatchObject({ status: 503, body: { code: 'UPSTREAM_ERROR', title: 'Servicio no disponible' } });
    expect(api.store.invoices.size).toBe(0);
  });

  it('lista con filtros, paginación y cuentas por vencer', async () => {
    api.directory.leases = [aLease(), aLease({ paymentDay: 25, tenantUserId: 'otra.persona' })];
    await generate();

    const all = await api.call('GET', '/invoices?size=1&page=1');
    const mine = await api.call('GET', '/invoices?tenantUserId=otra.persona&status=PENDING&period=2026-12');
    const due = await api.call('GET', '/invoices?dueWithinDays=4');

    expect(all.body).toMatchObject({ page: 1, size: 1, total: 2 });
    expect(mine.body.items).toEqual([expect.objectContaining({ dueDate: '2026-12-25', pendingAmount: 900_000 })]);
    expect(due.body.items.map((invoice: { dueDate: string }) => invoice.dueDate)).toEqual(['2026-12-05']);
  });

  it('muestra el detalle con ítems y pagos', async () => {
    api.directory.leases = [aLease()];
    await generate();
    const [invoiceId] = api.store.invoices.keys();
    await api.pay(invoiceId, 400_000);

    const detail = await api.call('GET', `/invoices/${invoiceId}`);
    const missing = await api.call('GET', '/invoices/00000000-0000-4000-8000-000000000000');

    expect(detail.body).toMatchObject({
      paidAmount: 400_000,
      status: 'PARTIAL',
      items: [{ concept: 'RENT', amount: 900_000 }],
      payments: [{ invoiceId, amount: 400_000, method: 'SIMULATED_TRANSFER' }],
    });
    expect(missing).toMatchObject({ status: 404, body: { code: 'INVOICE_NOT_FOUND' } });
  });

  it('evalúa la mora con la tasa vigente en la fecha y emite el aviso una vez', async () => {
    api.directory.leases = [aLease(), aLease({ paymentDay: 28 })];
    await generate();
    await api.call('PUT', '/late-fee-rates/2026-01-01', { monthlyRate: 0.01 });
    await api.call('PUT', '/late-fee-rates/2026-12-10', { monthlyRate: 0.02 });
    await api.call('PUT', '/late-fee-rates/2027-01-01', { monthlyRate: 0.03 });

    const first = await api.call('POST', '/invoices/overdue-evaluation', { asOf: '2026-12-20' });
    const second = await api.call('POST', '/invoices/overdue-evaluation', { asOf: '2026-12-20' });
    api.clock.set('2026-12-02T04:59:00Z');
    const today = await api.call('POST', '/invoices/overdue-evaluation');

    expect(first).toMatchObject({ status: 200, body: { evaluated: 2, overdue: 1 } });
    expect(second.body).toEqual(first.body);
    expect(today.body).toEqual({ evaluated: 2, overdue: 0 });
    expect(api.store.events('invoice.overdue')).toHaveLength(1);
    expect(api.store.events('invoice.overdue')[0].data).toMatchObject({ totalAmount: 909_000 });
  });

  it('usa la fecha en Bogotá de cada pago registrado para partir la mora en tramos', async () => {
    api.directory.leases = [aLease()];
    await generate();
    const [invoiceId] = api.store.invoices.keys();
    await api.call('PUT', '/late-fee-rates/2026-01-01', { monthlyRate: 0.02 });
    api.clock.set('2026-12-16T04:00:00Z');
    await api.pay(invoiceId, 300_000);

    await api.call('POST', '/invoices/overdue-evaluation', { asOf: '2026-12-25' });
    const version = api.store.invoices.get(invoiceId)!.version;
    await api.call('POST', '/invoices/overdue-evaluation', { asOf: '2026-12-25' });
    const detail = await api.call('GET', `/invoices/${invoiceId}`);

    expect(detail.body).toMatchObject({ totalAmount: 910_000, pendingAmount: 610_000, status: 'OVERDUE' });
    expect(detail.body.items[1]).toMatchObject({ concept: 'LATE_INTEREST', amount: 10_000 });
    expect(api.store.invoices.get(invoiceId)!.version).toBe(version);
    expect(api.store.events('invoice.overdue')).toHaveLength(1);
  });

  it('resume el saldo del inquilino', async () => {
    api.directory.leases = [aLease(), aLease({ paymentDay: 28 })];
    await generate();
    await api.call('POST', '/invoices/overdue-evaluation', { asOf: '2026-12-10' });

    const balance = await api.call('GET', '/balances/inquilino.demo');
    const empty = await api.call('GET', '/balances/nadie');

    expect(balance.body).toEqual({
      tenantUserId: 'inquilino.demo',
      pendingAmount: 1_800_000,
      overdueAmount: 900_000,
      openInvoices: 2,
      nextDueDate: '2026-12-28',
    });
    expect(empty.body).toEqual({ tenantUserId: 'nadie', pendingAmount: 0, overdueAmount: 0, openInvoices: 0 });
  });

  it('crea o reemplaza tasas y valida su forma', async () => {
    await api.call('PUT', '/late-fee-rates/2026-02-01', { monthlyRate: 0.02 });
    const replaced = await api.call('PUT', '/late-fee-rates/2026-02-01', { monthlyRate: 0.0215 });
    const invalid = await api.call('PUT', '/late-fee-rates/2026-02-30', { monthlyRate: 0.02 });
    const tooPrecise = await api.call('PUT', '/late-fee-rates/2026-02-01', { monthlyRate: 0.00001 });

    expect(replaced).toMatchObject({ status: 200, body: { validFrom: '2026-02-01', monthlyRate: 0.0215 } });
    expect((await api.call('GET', '/late-fee-rates')).body).toEqual([replaced.body]);
    expect(invalid.status).toBe(400);
    expect(tooPrecise.body.errors).toEqual([expect.objectContaining({ field: 'monthlyRate' })]);
  });

  it('rechaza filtros y cuerpos no válidos campo por campo', async () => {
    const list = await api.call('GET', '/invoices?status=OTRA&size=101&leaseId=abc');
    const generation = await api.call('POST', '/invoices/generation', { period: '2026-13' });

    expect(list.status).toBe(400);
    expect(list.body.errors.map((error: { field: string }) => error.field)).toEqual(['leaseId', 'status', 'size']);
    expect(generation.body).toMatchObject({ code: 'VALIDATION_ERROR', errors: [{ field: 'period' }] });
  });
});
