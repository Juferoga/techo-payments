import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Api, startApi } from '../support/api';
import { anInvoice } from '../support/fixtures';

describe('API de pagos y recibos', () => {
  let api: Api;
  let invoiceId: string;
  const body = () => ({ invoiceId, amount: 400_000, method: 'SIMULATED_CARD', reference: 'REF-1' });
  const post = (payload: unknown, key?: string) =>
    api.call('POST', '/payments', payload, key === undefined ? {} : { 'Idempotency-Key': key });

  beforeAll(async () => {
    api = await startApi();
  });
  afterAll(() => api.close());
  beforeEach(() => {
    for (const collection of [api.store.invoices, api.store.payments, api.store.receipts]) {
      collection.clear();
    }
    api.store.outbox.length = 0;
    const invoice = anInvoice();
    api.store.invoices.set(invoice.id, invoice);
    invoiceId = invoice.id;
  });

  it('registra el pago, solicita el recibo y deja los dos eventos', async () => {
    const response = await post(body(), 'key-1');

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      payment: expect.objectContaining({ amount: 400_000, reference: 'REF-1', paidAt: '2026-12-01T10:00:00.000-05:00' }),
      invoice: { status: 'PARTIAL', pendingAmount: 500_000 },
      receipt: { id: expect.any(String), number: 'TECHO-2026-000001', status: 'REQUESTED' },
    });
    expect(api.store.outbox.map((record) => record.event.eventType)).toEqual([
      'payment.registered',
      'receipt.requested',
    ]);
    expect(api.store.events('receipt.requested')[0].data).toEqual({
      receiptId: response.body.receipt.id,
      receiptNumber: 'TECHO-2026-000001',
      paymentId: response.body.payment.id,
      invoiceId,
      tenantUserId: 'inquilino.demo',
      period: '2026-12',
      amount: 400_000,
      paidAt: response.body.payment.paidAt,
      objectKey: `receipts/${response.body.payment.id}.pdf`,
    });
  });

  it('devuelve la respuesta original al repetir la llave, con o sin comillas', async () => {
    const original = await post(body(), '"key-1"');
    const quoted = await post(body(), '"key-1"');
    const unquoted = await post(body(), 'key-1');

    expect(original.status).toBe(201);
    expect(quoted).toMatchObject({ status: 201, body: original.body });
    expect(unquoted).toMatchObject({ status: 201, body: original.body });
    expect([...api.store.payments.values()].map((payment) => payment.idempotencyKey)).toEqual(['key-1']);
    expect(api.store.outbox).toHaveLength(2);
  });

  it('exige la llave y rechaza reutilizarla con otros datos', async () => {
    const missing = await post(body());
    const empty = await post(body(), '""');
    const tooLong = await post(body(), 'k'.repeat(256));
    await post(body(), 'key-1');
    const reused = await post({ ...body(), amount: 1 }, 'key-1');

    expect(missing).toMatchObject({ status: 400, body: { code: 'IDEMPOTENCY_KEY_REQUIRED' } });
    expect(empty.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect(tooLong).toMatchObject({ status: 400, body: { code: 'VALIDATION_ERROR' } });
    expect(reused).toMatchObject({ status: 422, body: { code: 'IDEMPOTENCY_KEY_REUSED' } });
  });

  it('rechaza lo que supera el saldo, la cuenta inexistente y los datos no válidos', async () => {
    const over = await post({ ...body(), amount: 900_001 }, 'key-2');
    const unknown = await post({ ...body(), invoiceId: '00000000-0000-4000-8000-000000000000' }, 'key-3');
    const invalid = await post({ invoiceId, amount: 10.5, method: 'CASH' }, 'key-4');

    expect(over).toMatchObject({ status: 422, body: { code: 'PAYMENT_EXCEEDS_BALANCE' } });
    expect(unknown).toMatchObject({ status: 404, body: { code: 'INVOICE_NOT_FOUND' } });
    expect(invalid.body.errors.map((error: { field: string }) => error.field)).toEqual(['amount', 'method']);
    expect(api.store.payments.size).toBe(0);
    expect(api.store.outbox).toHaveLength(0);
  });

  it('consulta pagos por lista y por id, con inquilino y propietario', async () => {
    const { body: created } = await post({ ...body(), reference: undefined }, 'key-1');

    const list = await api.call('GET', `/payments?invoiceId=${invoiceId}&tenantUserId=inquilino.demo`);
    const other = await api.call('GET', '/payments?tenantUserId=otra.persona');
    const one = await api.call('GET', `/payments/${created.payment.id}`);

    expect(created.payment.reference).toMatch(/^SIM-[0-9A-F]{12}$/);
    expect(list.body).toMatchObject({ total: 1, items: [created.payment] });
    expect(other.body.total).toBe(0);
    expect(one.body).toEqual({ ...created.payment, tenantUserId: 'inquilino.demo', ownerUserId: 'propietario.demo' });
    expect((await api.call('GET', `/payments/${invoiceId}`)).status).toBe(404);
  });

  it('entrega la descarga solo con el recibo listo y reintenta solo el fallido', async () => {
    const { body: created } = await post(body(), 'key-1');
    const path = `/receipts/${created.payment.id}`;
    const stored = api.store.receipts.get(created.receipt.id)!;

    const requested = await api.call('GET', path);
    const early = await api.call('POST', `${path}/retry`);
    stored.status = 'FAILED';
    const retried = await api.call('POST', `${path}/retry`);
    api.store.receipts.get(created.receipt.id)!.status = 'READY';
    const ready = await api.call('GET', path);

    expect(requested.body).not.toHaveProperty('downloadUrl');
    expect(early).toMatchObject({ status: 409, body: { code: 'RECEIPT_NOT_FAILED' } });
    expect(retried).toMatchObject({ status: 202, body: { status: 'REQUESTED' } });
    expect(api.store.events('receipt.requested')).toHaveLength(2);
    expect(ready.body.downloadUrl).toBe(`https://files.techo.test/receipts/${created.payment.id}.pdf`);
    expect((await api.call('GET', `/receipts/${invoiceId}`)).status).toBe(404);
    expect((await api.call('POST', `/receipts/${invoiceId}/retry`)).status).toBe(404);
  });
});
